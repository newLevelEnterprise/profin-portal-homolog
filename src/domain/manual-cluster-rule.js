/**
 * Liga uma classificação manual ao DE/PARA (transaction_cluster_rules).
 *
 * A regra só nasce quando a Pluggy trouxe CPF ou CNPJ da contraparte, e esse
 * documento não é de uma empresa da própria organização. Sem documento, a
 * classificação fica na transação. Lançamentos já classificados não entram
 * neste plano: ele só descreve a regra a inserir ou atualizar.
 */

/**
 * @param {unknown} value
 * @returns {string | null}
 */
export function counterpartyDocument(value) {
  if (value == null) return null;
  const digits = String(value).replace(/\D/g, "");
  if (digits.length !== 11 && digits.length !== 14) return null;
  if (/^0+$/.test(digits)) return null;
  return digits;
}

/**
 * @param {object} input
 * @param {string} input.orgId
 * @param {unknown} input.document
 * @param {string | null | undefined} input.supplierName
 * @param {string} input.clusterCategoryId
 * @param {string} input.clusterLabel
 * @param {Set<string> | string[] | null | undefined} input.ownDocuments
 * @param {Array<{ id: string, org_id?: string | null, cnpj?: string | null, supplier_name?: string | null }> | null | undefined} input.existingRules
 * @returns {{
 *   action: "insert" | "update" | "skip",
 *   reason: "no_document" | "own_document" | null,
 *   insert: { org_id: string, supplier_name: string, cnpj: string, cluster_label: string, cluster_category_id: string } | null,
 *   updates: Array<{ id: string, org_id: string, supplier_name: string, cnpj: string, cluster_label: string, cluster_category_id: string }>,
 * }}
 */
export function planManualClusterRule(input) {
  const normalized = counterpartyDocument(input.document);
  if (!normalized) {
    return { action: "skip", reason: "no_document", insert: null, updates: [] };
  }
  const own = input.ownDocuments instanceof Set ? input.ownDocuments : new Set(input.ownDocuments || []);
  if (own.has(normalized)) {
    return { action: "skip", reason: "own_document", insert: null, updates: [] };
  }

  const matches = (input.existingRules || []).filter((rule) => {
    if (rule.org_id && rule.org_id !== input.orgId) return false;
    return counterpartyDocument(rule.cnpj) === normalized;
  });
  const typedName = String(input.supplierName || "").trim();
  const supplier = typedName || String(matches[0]?.supplier_name || "").trim() || "Sem identificação";
  if (matches.length === 0) {
    return {
      action: "insert",
      reason: null,
      insert: {
        org_id: input.orgId,
        supplier_name: supplier,
        cnpj: normalized,
        cluster_label: input.clusterLabel,
        cluster_category_id: input.clusterCategoryId,
      },
      updates: [],
    };
  }
  return {
    action: "update",
    reason: null,
    insert: null,
    updates: matches.map((rule) => ({
      id: rule.id,
      org_id: input.orgId,
      supplier_name: typedName || String(rule.supplier_name || "").trim() || supplier,
      cnpj: normalized,
      cluster_label: input.clusterLabel,
      cluster_category_id: input.clusterCategoryId,
    })),
  };
}
