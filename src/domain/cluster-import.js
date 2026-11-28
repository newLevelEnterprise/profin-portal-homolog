/**
 * Leitura da planilha DE/PARA de fornecedores.
 *
 * A planilha de referência traz Cliente/Fornecedor, CNPJ/CPF e Natureza despesa.
 * O destino continua sendo transaction_cluster_rules: uma regra por documento,
 * dentro da organização que chamou a importação. Esta função só decide o que
 * inserir, atualizar ou recusar. Quem grava é settings.js, e só nessa tabela.
 * Lançamento bancário, classificação manual e histórico não entram aqui.
 */

/**
 * @typedef {object} ClusterColumns
 * @property {number} supplier
 * @property {number} document
 * @property {number} classification
 */

/**
 * @typedef {object} ClusterSheetEntry
 * @property {number} line
 * @property {string} supplier
 * @property {string} document  só dígitos, 11 (CPF) ou 14 (CNPJ)
 * @property {string} classification
 */

/**
 * @typedef {object} ClusterSheetInvalid
 * @property {number} line
 * @property {string | null} document
 * @property {string} reason
 */

/**
 * @typedef {object} ClusterSheetParse
 * @property {boolean} ok
 * @property {string | null} error
 * @property {ClusterSheetEntry[]} entries
 * @property {ClusterSheetInvalid[]} invalid
 */

/**
 * @typedef {object} ClusterRuleRef
 * @property {string} id
 * @property {string | null | undefined} cnpj
 * @property {string | null | undefined} cluster_label
 */

/**
 * @typedef {object} ClusterImportInsert
 * @property {string} supplier_name
 * @property {string} cnpj
 * @property {string} cluster_label
 */

/**
 * @typedef {object} ClusterImportUpdate
 * @property {string} id
 * @property {string} supplier_name
 * @property {string} cnpj
 * @property {string} cluster_label
 */

/**
 * @typedef {object} ClusterImportConflict
 * @property {string} document
 * @property {number[]} lines
 * @property {string[]} classifications
 * @property {string} reason
 */

/**
 * @typedef {object} ClusterImportPlan
 * @property {ClusterImportInsert[]} inserts
 * @property {ClusterImportUpdate[]} updates
 * @property {{ document: string, cluster_label: string }[]} unchanged
 * @property {ClusterImportConflict[]} conflicts
 */

/**
 * @param {unknown} value
 * @returns {string}
 */
export function clusterCellText(value) {
  if (value == null) return "";
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(Math.abs(value)));
  return String(value).replace(/\s+/g, " ").trim();
}

/**
 * CPF com 11 dígitos ou CNPJ com 14. Pontuação sai. Qualquer outro tamanho,
 * vazio ou só zeros, não serve de chave do DE/PARA.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function normalizeClusterDocument(value) {
  const raw = clusterCellText(value);
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 11 && digits.length !== 14) return null;
  if (/^0+$/.test(digits)) return null;
  return digits;
}

/**
 * @param {string} value
 * @returns {string}
 */
export function clusterClassificationKey(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Acha as três colunas pelo nome, não pela posição.
 * Natureza tem prioridade sobre Histórico quando as duas existem: a planilha
 * de referência chama a classificação de "Natureza despesa".
 *
 * @param {unknown[] | null | undefined} headerRow
 * @returns {ClusterColumns}
 */
export function detectClusterColumns(headerRow) {
  /** @param {unknown} value */
  const norm = (value) => clusterCellText(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const headers = (headerRow || []).map((cell) => norm(cell));
  const cols = { supplier: -1, document: -1, classification: -1 };
  headers.forEach((header, idx) => {
    if (!header) return;
    if (cols.supplier === -1 && (header.includes("fornecedor") || header.includes("cliente"))) cols.supplier = idx;
    if (cols.document === -1 && (header.includes("cnpj") || header.includes("cpf"))) cols.document = idx;
  });
  headers.forEach((header, idx) => {
    if (cols.classification === -1 && header.includes("natureza")) cols.classification = idx;
  });
  if (cols.classification === -1) {
    headers.forEach((header, idx) => {
      if (cols.classification === -1 && header.includes("histor")) cols.classification = idx;
    });
  }
  if (cols.classification === -1) {
    headers.forEach((header, idx) => {
      if (cols.classification === -1 && (header.includes("conta") || header.includes("cluster") || header.includes("categoria"))) {
        cols.classification = idx;
      }
    });
  }
  return cols;
}

/**
 * @param {unknown[][] | null | undefined} rows
 * @returns {ClusterSheetParse}
 */
export function parseClusterSheet(rows) {
  const sheet = Array.isArray(rows) ? rows : [];
  let headerIdx = -1;
  let cols = null;
  for (let i = 0; i < Math.min(sheet.length, 20); i += 1) {
    const detected = detectClusterColumns(sheet[i] || []);
    if (detected.supplier !== -1 && detected.document !== -1 && detected.classification !== -1) {
      headerIdx = i;
      cols = detected;
      break;
    }
  }
  if (!cols) {
    return {
      ok: false,
      error: "Não foi possível identificar as colunas Cliente/Fornecedor, CNPJ/CPF e Natureza despesa.",
      entries: [],
      invalid: [],
    };
  }

  const entries = [];
  const invalid = [];
  for (let i = headerIdx + 1; i < sheet.length; i += 1) {
    const row = sheet[i] || [];
    const supplier = clusterCellText(row[cols.supplier]);
    const classification = clusterCellText(row[cols.classification]);
    const documentText = clusterCellText(row[cols.document]);
    if (!supplier && !classification && !documentText) continue;
    const line = i + 1;
    if (!supplier || !classification) {
      invalid.push({ line, document: documentText || null, reason: "Informe fornecedor e classificação." });
      continue;
    }
    const document = normalizeClusterDocument(row[cols.document]);
    if (!document) {
      invalid.push({
        line,
        document: documentText || null,
        reason: "CPF/CNPJ ausente ou com quantidade de dígitos diferente de 11 ou 14.",
      });
      continue;
    }
    entries.push({ line, supplier, document, classification });
  }
  return { ok: true, error: null, entries, invalid };
}

/**
 * Uma chave por documento. Classificações diferentes no mesmo arquivo, ou
 * mais de uma classificação já gravada para o mesmo documento, não são
 * substituídas. Documento já gravado com uma classificação só é atualizado.
 * Repetir o arquivo não cria outra regra.
 *
 * @param {ClusterSheetEntry[]} entries
 * @param {ClusterRuleRef[] | null | undefined} existingRules  só da organização atual
 * @returns {ClusterImportPlan}
 */
export function planClusterImport(entries, existingRules) {
  /** @type {Map<string, { document: string, lines: number[], suppliers: string[], labels: { key: string, label: string }[] }>} */
  const byDocument = new Map();
  for (const entry of entries) {
    const group = byDocument.get(entry.document) || { document: entry.document, lines: [], suppliers: [], labels: [] };
    group.lines.push(entry.line);
    group.suppliers.push(entry.supplier);
    const key = clusterClassificationKey(entry.classification);
    if (key && !group.labels.some((item) => item.key === key)) {
      group.labels.push({ key, label: entry.classification.trim() });
    }
    byDocument.set(entry.document, group);
  }

  /** @type {Map<string, ClusterRuleRef[]>} */
  const rulesByDocument = new Map();
  for (const rule of existingRules || []) {
    const document = normalizeClusterDocument(rule.cnpj);
    if (!document) continue;
    const list = rulesByDocument.get(document) || [];
    list.push(rule);
    rulesByDocument.set(document, list);
  }

  const inserts = [];
  const updates = [];
  const unchanged = [];
  const conflicts = [];

  for (const group of byDocument.values()) {
    const sheetLabels = group.labels;
    if (sheetLabels.length !== 1) {
      conflicts.push({
        document: group.document,
        lines: group.lines,
        classifications: sheetLabels.map((item) => item.label),
        reason: "O mesmo documento aparece com classificações diferentes na planilha.",
      });
      continue;
    }
    const chosen = sheetLabels[0];
    const supplier = group.suppliers[0] || "";
    if (!chosen || !supplier) continue;
    const current = rulesByDocument.get(group.document) || [];
    /** @type {{ key: string, label: string }[]} */
    const distinct = [];
    for (const rule of current) {
      const key = clusterClassificationKey(rule.cluster_label || "");
      if (!key || distinct.some((item) => item.key === key)) continue;
      distinct.push({ key, label: rule.cluster_label || "" });
    }
    if (distinct.length > 1) {
      conflicts.push({
        document: group.document,
        lines: group.lines,
        classifications: distinct.map((item) => item.label),
        reason: "O cadastro já tem mais de uma classificação para este documento. Nada foi substituído.",
      });
      continue;
    }
    if (current.length === 0) {
      inserts.push({ supplier_name: supplier, cnpj: group.document, cluster_label: chosen.label });
      continue;
    }
    const stored = distinct[0];
    if (stored && stored.key === chosen.key) {
      unchanged.push({ document: group.document, cluster_label: chosen.label });
      continue;
    }
    for (const rule of current) {
      updates.push({
        id: rule.id,
        supplier_name: supplier,
        cnpj: group.document,
        cluster_label: chosen.label,
      });
    }
  }

  return { inserts, updates, unchanged, conflicts };
}

/**
 * @param {string} digits
 * @returns {string}
 */
function formatClusterDocument(digits) {
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return digits;
}

/**
 * @param {ClusterImportPlan} plan
 * @param {ClusterSheetInvalid[]} invalid
 * @returns {string}
 */
export function describeClusterImport(plan, invalid) {
  const updatedDocs = new Set(plan.updates.map((item) => item.cnpj));
  const parts = [
    `Importação concluída: ${plan.inserts.length} regra(s) nova(s), ${updatedDocs.size} classificação(ões) atualizada(s), ${plan.unchanged.length} já cadastrada(s) com a mesma classificação.`,
  ];
  if (invalid.length) {
    const sample = invalid.slice(0, 8).map((item) => `linha ${item.line} (${item.document || "sem documento"})`).join("; ");
    const extra = invalid.length > 8 ? ` e mais ${invalid.length - 8}` : "";
    parts.push(`Documentos inválidos, não importados (${invalid.length}): ${sample}${extra}.`);
  }
  if (plan.conflicts.length) {
    const sample = plan.conflicts.slice(0, 8).map((item) => `${formatClusterDocument(item.document)}: ${item.classifications.join(" / ")}`).join("; ");
    const extra = plan.conflicts.length > 8 ? ` e mais ${plan.conflicts.length - 8}` : "";
    parts.push(`Conflitos, nenhuma classificação foi substituída (${plan.conflicts.length}): ${sample}${extra}.`);
  }
  return parts.join(" ");
}
