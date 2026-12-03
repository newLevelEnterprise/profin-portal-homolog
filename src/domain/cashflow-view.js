/**
 * Visão "Fluxo de caixa" (aba própria da Visão Financeira, ligada por
 * `organizations.cash_view_enabled`).
 *
 * Tudo aqui é cálculo puro sobre as linhas que o painel já carregou. A tela
 * fica em cashflow-view.js, na raiz, que espelha estas funções com o prefixo
 * `cv` — os arquivos da raiz não fazem `import`.
 *
 * Duas grandezas convivem e não podem ser confundidas:
 *
 * - Entradas e saídas são o valor EFETIVO (`amountOf`): sem transferência
 *   entre contas próprias, com a compra no cartão contando como saída. É o que
 *   as outras abas mostram.
 * - O saldo é o do BANCO: o saldo atual de cada conta corrente/poupança
 *   andando para trás pelo valor BRUTO das transações dela. Transferência
 *   entre contas próprias muda o saldo de cada conta, mesmo não sendo
 *   entrada nem saída.
 *
 * A diferença entre as duas (`outros`) é mostrada na tela em vez de escondida:
 * sem ela, "saldo inicial + entradas − saídas" não fecha com o saldo final e
 * parece erro de conta.
 *
 * Datas são sempre "YYYY-MM-DD", comparadas como texto.
 */

import {
  natureBreakdown as natureBreakdownWithConciliation,
  summarizeWithConciliation,
  signedContributions,
} from "./cluster-conciliation.js";

/** @typedef {"day" | "week" | "month" | "year"} Granularity */

export const GRANULARITIES = /** @type {const} */ (["day", "week", "month", "year"]);
export { summarizeWithConciliation, signedContributions };

/** Teto de barras no gráfico: um ano em dias ainda cabe, dez anos não. */
export const MAX_BUCKETS = 400;

/** @param {string} iso */
function toUtc(iso) {
  const [y = 1970, m = 1, d = 1] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** @param {Date} date */
function toIso(date) {
  return date.toISOString().slice(0, 10);
}

/** @param {string} iso @param {number} days */
export function addDays(iso, days) {
  const date = toUtc(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}

/**
 * Granularidade que cabe no período quando ninguém escolheu uma.
 * @param {string} from @param {string} to
 * @returns {Granularity}
 */
export function defaultGranularity(from, to) {
  const days = Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86400000) + 1;
  if (days <= 31) return "day";
  if (days <= 120) return "week";
  if (days <= 731) return "month";
  return "year";
}

/**
 * Chave do intervalo que contém a data. Semana começa na segunda e a chave é
 * a própria segunda-feira, como no resto do painel.
 * @param {string} iso @param {Granularity} granularity
 */
export function bucketKeyFor(iso, granularity) {
  const day = iso.slice(0, 10);
  if (granularity === "day") return day;
  if (granularity === "month") return day.slice(0, 7);
  if (granularity === "year") return day.slice(0, 4);
  const date = toUtc(day);
  const weekday = date.getUTCDay();
  return addDays(day, weekday === 0 ? -6 : 1 - weekday);
}

/**
 * Primeiro e último dia do intervalo, sem recorte pelo período.
 * @param {string} key @param {Granularity} granularity
 */
export function bucketBounds(key, granularity) {
  if (granularity === "day") return { from: key, to: key };
  if (granularity === "week") return { from: key, to: addDays(key, 6) };
  if (granularity === "year") return { from: `${key}-01-01`, to: `${key}-12-31` };
  const [y = 1970, m = 1] = key.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${key}-01`, to: `${key}-${String(last).padStart(2, "0")}` };
}

/**
 * Intervalos do período, cada um recortado para não passar das bordas: a
 * semana que começa antes do dia 1º só conta a partir do dia 1º.
 * @param {string} from @param {string} to @param {Granularity} granularity
 * @returns {Array<{ key: string, from: string, to: string }>}
 */
export function bucketsBetween(from, to, granularity) {
  /** @type {Array<{ key: string, from: string, to: string }>} */
  const buckets = [];
  if (!from || !to || from > to) return buckets;
  let key = bucketKeyFor(from, granularity);
  while (buckets.length < MAX_BUCKETS) {
    const bounds = bucketBounds(key, granularity);
    if (bounds.from > to) break;
    buckets.push({
      key,
      from: bounds.from < from ? from : bounds.from,
      to: bounds.to > to ? to : bounds.to,
    });
    key = bucketKeyFor(addDays(bounds.to, 1), granularity);
  }
  return buckets;
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/**
 * @param {{ key: string, from: string, to: string }} bucket
 * @param {Granularity} granularity
 */
export function bucketLabel(bucket, granularity) {
  const dm = (/** @type {string} */ iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  if (granularity === "day") return dm(bucket.from);
  if (granularity === "week") return `${dm(bucket.from)}–${dm(bucket.to)}`;
  if (granularity === "year") return bucket.key;
  return `${MONTHS[Number(bucket.key.slice(5, 7)) - 1]}/${bucket.key.slice(2, 4)}`;
}

/**
 * @typedef {{ id: string, balance: number | string | null, isCash: boolean }} CashAccount
 * @typedef {{ accountId: string | null, date: string, amount: number | string | null }} RawMovement
 */

/**
 * Saldo de cada conta de caixa no FIM do dia `asOf`: saldo atual menos tudo o
 * que entrou ou saiu depois. Conta de cartão fica de fora (a Pluggy devolve a
 * fatura positiva; ela não é caixa).
 * @param {ReadonlyArray<CashAccount>} accounts
 * @param {ReadonlyArray<RawMovement>} movements valor BRUTO, com sinal do banco
 * @param {string} asOf
 * @returns {Map<string, number>}
 */
export function balancesAt(accounts, movements, asOf) {
  /** @type {Map<string, number>} */
  const balances = new Map();
  for (const account of accounts) {
    if (!account.isCash) continue;
    const value = Number(account.balance);
    balances.set(account.id, Number.isFinite(value) ? value : 0);
  }
  for (const movement of movements) {
    if (!movement.accountId || movement.date <= asOf) continue;
    const current = balances.get(movement.accountId);
    if (current === undefined) continue;
    balances.set(movement.accountId, current - (Number(movement.amount) || 0));
  }
  return balances;
}

/** @param {Map<string, number>} balances */
export function sumBalances(balances) {
  let total = 0;
  for (const value of balances.values()) total += value;
  return total;
}

/**
 * Entradas, saídas e quantidade de cada, pelo valor efetivo.
 * Com `categoriesById`, as classificações com conciliação entram pelo líquido.
 *
 * @template {{ cluster_label?: string | null, cluster_category_id?: string | null }} T
 * @param {ReadonlyArray<T>} transactions
 * @param {(t: T) => number} amountOf
 * @param {ReadonlyMap<string, { name?: string | null, conciliacao?: boolean | null }> | Record<string, { name?: string | null, conciliacao?: boolean | null }> | null | undefined} [categoriesById]
 */
export function summarize(transactions, amountOf, categoriesById) {
  if (categoriesById) {
    return summarizeWithConciliation(transactions, amountOf, categoriesById);
  }
  let entradas = 0;
  let saidas = 0;
  let recebimentos = 0;
  let pagamentos = 0;
  for (const t of transactions) {
    const amount = amountOf(t);
    if (amount > 0) {
      entradas += amount;
      recebimentos += 1;
    } else if (amount < 0) {
      saidas += -amount;
      pagamentos += 1;
    }
  }
  return { entradas, saidas, recebimentos, pagamentos };
}

/**
 * Uma linha por intervalo: entradas e saídas efetivas e o saldo do banco no
 * fim do intervalo.
 *
 * @template {{ date: string, cluster_category_id?: string | null, cluster_label?: string | null }} T
 * @param {{
 *   transactions: ReadonlyArray<T>,
 *   accounts: ReadonlyArray<CashAccount>,
 *   movements: ReadonlyArray<RawMovement>,
 *   from: string, to: string, granularity: Granularity,
 *   amountOf: (t: T) => number,
 *   categoriesById?: ReadonlyMap<string, { name?: string | null, conciliacao?: boolean | null }> | Record<string, { name?: string | null, conciliacao?: boolean | null }> | null,
 * }} input
 */
export function buildSeries({ transactions, accounts, movements, from, to, granularity, amountOf, categoriesById = null }) {
  const buckets = bucketsBetween(from, to, granularity);
  const balances = balancesAt(accounts, movements, to);
  const cashIds = new Set(balances.keys());

  /** @type {Map<string, { entradas: number, saidas: number, bankNet: number }>} */
  const byKey = new Map(buckets.map((b) => [b.key, { entradas: 0, saidas: 0, bankNet: 0 }]));

  /** @type {Map<string, T[]>} */
  const txsByBucket = new Map(buckets.map((b) => [b.key, []]));
  for (const t of transactions) {
    if (t.date < from || t.date > to) continue;
    const key = bucketKeyFor(t.date, granularity);
    const list = txsByBucket.get(key);
    if (list) list.push(t);
  }
  for (const [key, list] of txsByBucket) {
    const row = byKey.get(key);
    if (!row) continue;
    for (const contribution of signedContributions(list, amountOf, categoriesById)) {
      if (contribution.amount > 0) row.entradas += contribution.amount;
      else if (contribution.amount < 0) row.saidas += -contribution.amount;
    }
  }
  for (const m of movements) {
    if (!m.accountId || !cashIds.has(m.accountId) || m.date < from || m.date > to) continue;
    const row = byKey.get(bucketKeyFor(m.date, granularity));
    if (row) row.bankNet += Number(m.amount) || 0;
  }

  // Do fim para o começo: o saldo final de um intervalo é o saldo do fim do
  // período menos o que se moveu nos intervalos seguintes.
  let running = sumBalances(balances);
  const rows = new Array(buckets.length);
  for (let i = buckets.length - 1; i >= 0; i -= 1) {
    const bucket = /** @type {{ key: string, from: string, to: string }} */ (buckets[i]);
    const totals = /** @type {{ entradas: number, saidas: number, bankNet: number }} */ (byKey.get(bucket.key));
    rows[i] = {
      ...bucket,
      label: bucketLabel(bucket, granularity),
      entradas: totals.entradas,
      saidas: totals.saidas,
      saldo: running,
    };
    running -= totals.bankNet;
  }
  return rows;
}

/**
 * Natureza em dois níveis: Entradas/Saídas → cluster.
 * Com `categoriesById`, aplica conciliação por classificação quando a flag
 * `conciliacao` está ligada (ver cluster-conciliation.js).
 *
 * @template {{ cluster_label?: string | null, cluster_category_id?: string | null }} T
 * @param {ReadonlyArray<T>} transactions
 * @param {(t: T) => number} amountOf
 * @param {ReadonlyMap<string, { name?: string | null, conciliacao?: boolean | null }> | Record<string, { name?: string | null, conciliacao?: boolean | null }> | null | undefined} [categoriesById]
 */
export function natureBreakdown(transactions, amountOf, categoriesById) {
  return natureBreakdownWithConciliation(transactions, amountOf, categoriesById);
}

/**
 * Nome do ERP sem o código do cadastro: "FLASH TECNOLOGIA 002258-F" → "FLASH TECNOLOGIA".
 * @param {string | null | undefined} name
 */
export function cleanErpName(name) {
  return String(name ?? "").replace(/\s+\d{3,}-[A-Z]\s*$/, "").replace(/\s+/g, " ").trim();
}

/**
 * CPF no meio de uma descrição de banco vira asteriscos. CNPJ fica.
 * @param {string | null | undefined} text
 */
export function maskCpf(text) {
  return String(text ?? "").replace(/(^|\D)(\d{3}\.?\d{3}\.?\d{3}-?\d{2})(?!\d|\.\d|\/)/g, "$1***");
}

/**
 * Folha que o banco descreve sem o "SISPAG SALARIOS" do Itaú: a do Bradesco
 * vem como "Debito Pagamento De Salario PAGSAL: 18". Entra no grupo da folha
 * junto com a que o painel já mascara.
 */
export const PAYROLL_DESCRIPTION = /SISPAG SALARIOS|PAGAMENTO DE SALARIO|\bPAGSAL\b|\bFOLHA DE PAGAMENTO\b/i;

/**
 * Descrição do banco usada como nome quando a transação não traz contraparte.
 * Tira número de documento, data e código ("DESC DP BAIXA 00043567",
 * "MOV TIT COB DISP 18/09S"), senão cada lançamento vira um grupo. CNPJ
 * identifica quem pagou e fica, formatado; CPF some.
 * @param {string | null | undefined} text
 */
export function cleanBankDescription(text) {
  let cnpj = "";
  const withoutCnpj = maskCpf(text).replace(/(^|\D)(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})(?!\d)/, (_m, lead, doc) => {
    const d = doc.replace(/\D/g, "");
    cnpj = `CNPJ ${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
    return lead;
  });
  const name = withoutCnpj
    .split(/\s+/)
    .filter((token) => token && !/\d/.test(token) && !/^DOCTO:?$/i.test(token))
    .join(" ")
    .replace(/[\s:\-–·/]+$/, "")
    .trim();
  return [name, cnpj].filter(Boolean).join(" · ");
}

export const PAYROLL_GROUP = "Folha de pagamento";
export const UNKNOWN_GROUP = "Sem identificação";

/**
 * @typedef {{ supplier: string | null, amount: number | string }} ErpTitle
 */

/**
 * Recebimentos ou pagamentos agrupados por contraparte, do maior para o menor.
 *
 * A contraparte é, nesta ordem:
 * 1. "Folha de pagamento", quando a linha é folha (`isPayroll`) — o nome ali
 *    é de um funcionário, e o valor dele não pode aparecer;
 * 2. o fornecedor/cliente dos títulos do ERP casados com a transação. Um lote
 *    com vários fornecedores é repartido entre eles pelo valor dos títulos;
 * 3. o nome que o banco informa (`nameOf`).
 *
 * @template T
 * @param {ReadonlyArray<T>} transactions
 * @param {{
 *   side: "entrada" | "saida",
 *   amountOf: (t: T) => number,
 *   nameOf: (t: T) => string | null | undefined,
 *   isPayroll: (t: T) => boolean,
 *   titlesOf?: (t: T) => ReadonlyArray<ErpTitle> | undefined,
 * }} options
 */
export function counterpartyGroups(transactions, { side, amountOf, nameOf, isPayroll, titlesOf }) {
  /** @type {Map<string, { name: string, source: "payroll" | "erp" | "bank", total: number, count: number, items: Array<{ transaction: T, amount: number, partial: boolean }> }>} */
  const groups = new Map();
  let grandTotal = 0;

  /** @param {string} name @param {"payroll" | "erp" | "bank"} source @param {T} t @param {number} amount @param {boolean} partial */
  const add = (name, source, t, amount, partial) => {
    const key = `${source === "erp" ? "bank" : source}|${name.toLocaleLowerCase("pt-BR")}`;
    const group = groups.get(key) ?? { name, source, total: 0, count: 0, items: [] };
    if (source === "erp") group.source = "erp";
    group.total += amount;
    group.count += 1;
    group.items.push({ transaction: t, amount, partial });
    groups.set(key, group);
  };

  for (const t of transactions) {
    const signed = amountOf(t);
    if (side === "entrada" ? signed <= 0 : signed >= 0) continue;
    const amount = Math.abs(signed);
    grandTotal += amount;

    if (isPayroll(t)) {
      add(PAYROLL_GROUP, "payroll", t, amount, false);
      continue;
    }

    const titles = titlesOf?.(t) ?? [];
    if (titles.length) {
      /** @type {Map<string, { name: string, value: number }>} */
      const bySupplier = new Map();
      let titlesTotal = 0;
      for (const title of titles) {
        const name = cleanErpName(title.supplier) || UNKNOWN_GROUP;
        const value = Math.abs(Number(title.amount) || 0);
        const entry = bySupplier.get(name.toLocaleLowerCase("pt-BR")) ?? { name, value: 0 };
        entry.value += value;
        bySupplier.set(name.toLocaleLowerCase("pt-BR"), entry);
        titlesTotal += value;
      }
      if (titlesTotal > 0) {
        const parts = [...bySupplier.values()];
        const partial = parts.length > 1;
        let assigned = 0;
        parts.forEach((part, index) => {
          // O último fica com o resto, para os centavos fecharem com o banco.
          const share = index === parts.length - 1
            ? Math.round((amount - assigned) * 100) / 100
            : Math.round((amount * part.value / titlesTotal) * 100) / 100;
          assigned += share;
          add(part.name, "erp", t, share, partial);
        });
        continue;
      }
    }

    add(maskCpf(nameOf(t)).trim() || UNKNOWN_GROUP, "bank", t, amount, false);
  }

  const list = [...groups.values()].sort((a, b) => b.total - a.total);
  for (const group of list) group.items.sort((a, b) => b.amount - a.amount);
  const top3 = list.slice(0, 3).reduce((sum, g) => sum + g.total, 0);
  return {
    groups: list,
    total: grandTotal,
    top3Share: grandTotal > 0 ? top3 / grandTotal : 0,
  };
}
