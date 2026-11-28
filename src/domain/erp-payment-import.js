/**
 * Leitura da base de pagamentos que o cliente exporta do ERP.
 *
 * A planilha não tem formato fixo — é o relatório de títulos baixados do ERP,
 * colado numa aba pelo controller —, então o cabeçalho é achado pelo nome das
 * colunas, não pela posição. A natureza de cada título (o que a ProFin chama de
 * cluster) não vem do ERP: o ERP traz a despesa ("001002-LIQUIDO DE PAGAMENTO -
 * TEMPORARIOS") e a própria aba carrega, ao lado, a tabela que traduz despesa
 * em natureza ("Pessoal temporário"). Essa tabela é lida da planilha, e não
 * mantida aqui, porque é do cliente e muda quando ele muda o plano de contas.
 *
 * Espelhado em settings.js (`erpParsePaymentRows`), que é o que o navegador
 * carrega; este arquivo é onde a regra tem teste.
 */

/**
 * @typedef {object} ErpColumns
 * @property {number} paidOn
 * @property {number} bank
 * @property {number} amount
 * @property {number} expense
 * @property {number} title
 * @property {number} supplier
 * @property {number} document
 * @property {number} history
 * @property {number} category  coluna explícita de natureza, quando houver
 */

/**
 * @typedef {object} ErpTitleRow
 * @property {number | null} bank_code
 * @property {string} paid_on  AAAA-MM-DD
 * @property {number} amount  positivo
 * @property {string | null} supplier
 * @property {string | null} supplier_document
 * @property {string | null} expense
 * @property {string | null} category
 * @property {string | null} history
 * @property {string | null} title_ref
 * @property {string} row_key
 */

/**
 * @typedef {object} ErpParseResult
 * @property {ErpTitleRow[]} titles
 * @property {{ rows: number, skipped: number, withoutCategory: number, categoryMapSize: number }} stats
 */

const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const HEADER_SCAN_ROWS = 30;
const EXPENSE_CODE_RE = /^\d{6}-/;

/** @param {unknown} value */
const text = (value) => (value == null ? "" : String(value).replace(/\s+/g, " ").trim());

/** @param {unknown} value */
const normalizeHeader = (value) =>
  text(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Data do Excel (número de série), Date ou "dd/mm/aaaa" → "AAAA-MM-DD".
 * O número de série é convertido em UTC de propósito: a data de baixa é um dia
 * de calendário, e passar pelo fuso local a empurraria para o dia anterior.
 * @param {unknown} value
 * @returns {string | null}
 */
export function erpDateToIso(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 20000 && value < 80000) {
    // floor, not round: an ERP export may carry the time of day (46299.6 is
    // still the 5th), but SheetJS writes a local-midnight date a few seconds
    // short of the day (46299.9997), hence the small tolerance.
    return new Date(EXCEL_EPOCH_MS + Math.floor(value + 0.001) * 86_400_000).toISOString().slice(0, 10);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const match = text(value).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;
  return null;
}

/**
 * Valor monetário: número, ou texto em formato brasileiro ("1.234,56").
 * @param {unknown} value
 * @returns {number | null}
 */
export function erpAmount(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = text(value).replace(/[R$\s]/g, "");
  if (!raw) return null;
  const parsed = Number(raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * @param {ReadonlyArray<unknown>} headerRow
 * @returns {ErpColumns | null}
 */
export function detectErpColumns(headerRow) {
  /** @type {ErpColumns} */
  const cols = { paidOn: -1, bank: -1, amount: -1, expense: -1, title: -1, supplier: -1, document: -1, history: -1, category: -1 };
  headerRow.forEach((cell, idx) => {
    const h = normalizeHeader(cell);
    if (!h) return;
    if (cols.paidOn === -1 && h.includes("baixa")) cols.paidOn = idx;
    else if (cols.bank === -1 && h === "banco") cols.bank = idx;
    else if (cols.amount === -1 && (h === "valor" || h === "valor pago")) cols.amount = idx;
    else if (cols.expense === -1 && h.startsWith("despesa")) cols.expense = idx;
    else if (cols.title === -1 && h.startsWith("titulo")) cols.title = idx;
    else if (cols.supplier === -1 && (h.includes("fornecedor") || h.includes("cliente"))) cols.supplier = idx;
    else if (cols.document === -1 && (h.includes("cnpj") || h.includes("cpf"))) cols.document = idx;
    else if (cols.history === -1 && h.startsWith("historico")) cols.history = idx;
    else if (cols.category === -1 && (h === "natureza" || h === "categoria" || h === "cluster")) cols.category = idx;
  });
  const found = cols.paidOn !== -1 && cols.bank !== -1 && cols.amount !== -1 && (cols.expense !== -1 || cols.category !== -1);
  return found ? cols : null;
}

/**
 * A tabela despesa → natureza que a aba carrega ao lado dos títulos: qualquer
 * célula com código de despesa ("001002-...") à direita da última coluna do
 * relatório, seguida de um texto. A chave também é guardada pelo código de
 * seis dígitos, porque a descrição da despesa às vezes muda de grafia entre o
 * relatório e a tabela.
 * @param {ReadonlyArray<ReadonlyArray<unknown> | null | undefined>} rows
 * @param {number} firstColumn
 * @returns {Map<string, string>}
 */
export function readExpenseCategoryMap(rows, firstColumn) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const row of rows) {
    if (!row) continue;
    for (let c = firstColumn; c < row.length - 1; c++) {
      const key = text(row[c]);
      const label = text(row[c + 1]);
      if (!EXPENSE_CODE_RE.test(key) || !label || EXPENSE_CODE_RE.test(label) || /^-?\d/.test(label)) continue;
      map.set(key, label);
      map.set(key.slice(0, 6), label);
    }
  }
  return map;
}

/**
 * @param {ReadonlyArray<ReadonlyArray<unknown> | null | undefined>} rows  linhas cruas da aba
 * @returns {ErpParseResult | null}  null quando a aba não tem o relatório de títulos
 */
export function erpParsePaymentRows(rows) {
  let headerIdx = -1;
  /** @type {ErpColumns | null} */
  let cols = null;
  for (let i = 0; i < Math.min(rows.length, HEADER_SCAN_ROWS); i++) {
    const detected = detectErpColumns(rows[i] ?? []);
    if (detected) {
      headerIdx = i;
      cols = detected;
      break;
    }
  }
  if (!cols) return null;

  const lastReportColumn = Math.max(...Object.values(cols));
  const categoryByExpense = readExpenseCategoryMap(rows, lastReportColumn + 1);

  /** @type {ErpTitleRow[]} */
  const titles = [];
  /** @type {Map<string, number>} */
  const seen = new Map();
  let skipped = 0;
  let withoutCategory = 0;

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const paidOn = erpDateToIso(row[cols.paidOn]);
    const amount = erpAmount(row[cols.amount]);
    if (!paidOn || amount == null || amount === 0) {
      if (text(row[cols.amount]) || text(row[cols.paidOn])) skipped++;
      continue;
    }
    const bankValue = erpAmount(row[cols.bank]);
    const expense = cols.expense !== -1 ? text(row[cols.expense]) || null : null;
    const explicit = cols.category !== -1 ? text(row[cols.category]) : "";
    const category =
      explicit || (expense ? categoryByExpense.get(expense) ?? categoryByExpense.get(expense.slice(0, 6)) ?? null : null);
    if (!category) withoutCategory++;

    const titleRef = cols.title !== -1 ? text(row[cols.title]) || null : null;
    const supplier = cols.supplier !== -1 ? text(row[cols.supplier]) || null : null;
    const absAmount = Math.round(Math.abs(amount) * 100) / 100;
    const bank = bankValue != null && Number.isInteger(bankValue) ? bankValue : null;
    // O mesmo título pode aparecer duas vezes com tudo igual (duas parcelas
    // baixadas no mesmo dia); a ocorrência entra na chave para que as duas
    // sobrevivam e uma reimportação continue reconhecendo cada uma.
    const base = [titleRef, supplier, expense, paidOn, bank, absAmount.toFixed(2)].join("|");
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);

    titles.push({
      bank_code: bank,
      paid_on: paidOn,
      amount: absAmount,
      supplier,
      supplier_document: cols.document !== -1 ? text(row[cols.document]) || null : null,
      expense,
      category,
      history: cols.history !== -1 ? text(row[cols.history]) || null : null,
      title_ref: titleRef,
      row_key: `${base}#${occurrence}`,
    });
  }

  return {
    titles,
    stats: { rows: titles.length, skipped, withoutCategory, categoryMapSize: new Set(categoryByExpense.values()).size },
  };
}

/**
 * Planilha-modelo da base de pagamentos, para o cliente saber o que precisa
 * vir no arquivo. Ela é lida pelo próprio `erpParsePaymentRows` — o teste
 * garante que o modelo que a tela entrega é aceito pela importação.
 *
 * A natureza pode vir de dois jeitos, e o modelo mostra os dois: direto na
 * coluna "Natureza" do título, ou pela tabela despesa × natureza à direita
 * (o jeito da Timbre, que já tem essa tabela no fluxo de caixa).
 *
 * @param {ReadonlyArray<string>} categoryNames  naturezas (clusters) da organização
 * @returns {{ pagamentos: unknown[][], instrucoes: string[][], naturezas: string[][] }}
 */
export function erpTemplateRows(categoryNames) {
  const pick = (/** @type {string} */ wanted, /** @type {number} */ fallback) =>
    categoryNames.find((n) => n === wanted) ?? categoryNames[fallback] ?? wanted;
  const assessorias = pick("Assessorias", 0);
  const temporario = pick("Pessoal temporário", 1);
  const financeiras = pick("Despesas financeiras", 2);
  const day = (/** @type {number} */ d) => new Date(2026, 9, d);

  const header = ["Título", "Cliente/Fornecedor", "Despesa", "Dt.Baixa", "Banco", "Valor", "CNPJ", "Histórico Título", "Natureza", "", "Despesa (de-para)", "Natureza (de-para)"];
  const pagamentos = [
    header,
    ["000123 - 001", "ESCRITORIO CONTABIL EXEMPLO LTDA", "005035-HONORARIOS CONTABEIS", day(5), 341, 1500, "00.000.000/0001-00", "Honorários 09/2026", "", "", "005035-HONORARIOS CONTABEIS", assessorias],
    ["000124 - 001", "CLIENTE TOMADOR EXEMPLO S.A.", "001002-LIQUIDO DE PAGAMENTO - TEMPORARIOS", day(6), 33, 2350.75, "11.111.111/0001-11", "Salário temporário", "", "", "001002-LIQUIDO DE PAGAMENTO - TEMPORARIOS", temporario],
    ["000125 - 001", "BANCO EXEMPLO S.A.", "", day(7), 237, 980.4, "", "Juros de conta garantida", financeiras, "", "", ""],
  ];

  const instrucoes = [
    ["Coluna", "Obrigatória", "O que colocar"],
    ["Dt.Baixa", "Sim", "Data em que o título foi pago (baixado), em formato de data. É ela que casa com a data do extrato."],
    ["Banco", "Sim", "Código do banco de onde saiu o pagamento: 341 Itaú, 237 Bradesco, 104 Caixa, 33 Santander, 422 Safra, 218 BS2, 1 Banco do Brasil."],
    ["Valor", "Sim", "Valor pago, positivo, com centavos (ex.: 1500,00)."],
    ["Despesa", "Sim, se não houver Natureza", "Código e nome da despesa no ERP (ex.: 005035-HONORARIOS CONTABEIS). A natureza vem da tabela de-para."],
    ["Natureza", "Sim, se não houver Despesa", "Natureza do pagamento, igual a uma da aba Naturezas. Quando preenchida, vale mais que a tabela de-para."],
    ["Título", "Não", "Número do título no ERP. Ajuda a reconhecer o mesmo título quando a base é enviada de novo."],
    ["Cliente/Fornecedor", "Não", "Quem recebeu o pagamento."],
    ["CNPJ", "Não", "CNPJ ou CPF de quem recebeu."],
    ["Histórico Título", "Não", "Descrição livre do título."],
    ["Despesa (de-para) / Natureza (de-para)", "Não", "Tabela ao lado dos títulos que traduz cada despesa em natureza. Uma linha por despesa; pode ficar em qualquer coluna à direita dos títulos."],
    ["", "", ""],
    ["Dicas", "", "O cabeçalho pode estar em qualquer linha entre as 30 primeiras, e as colunas podem estar em qualquer ordem: a importação acha cada uma pelo nome."],
    ["", "", "Pode enviar a base completa todo mês: títulos já enviados são reconhecidos e não duplicam."],
    ["", "", "Apague as linhas de exemplo antes de enviar."],
  ];

  const naturezas = [["Natureza"], ...categoryNames.map((n) => [n])];

  return { pagamentos, instrucoes, naturezas };
}
