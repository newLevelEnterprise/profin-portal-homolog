/**
 * Ordem do cluster de um lançamento bancário: manual, DE/PARA por CPF/CNPJ,
 * ERP e, sem correspondência, pendente. Não escolhe regra por nome e não
 * devolve alteração de valor.
 */

/**
 * @param {unknown} value
 * @returns {string | null}
 */
export function clusterDocument(value) {
  if (value == null) return null;
  const raw = typeof value === "object" && value && "value" in value ? value.value : value;
  if (raw == null) return null;
  const digits = String(raw).replace(/\D/g, "");
  if (digits.length !== 11 && digits.length !== 14) return null;
  if (/^0+$/.test(digits)) return null;
  return digits;
}

/**
 * Saída: quem recebeu. Entrada: quem pagou. Cartão, sem paymentData, usa o
 * estabelecimento. O outro lado do pagamento não entra como substituto.
 *
 * @param {{ paymentData?: { receiver?: { name?: string | null, documentNumber?: unknown } | null, payer?: { name?: string | null, documentNumber?: unknown } | null } | null, merchant?: { cnpj?: unknown, businessName?: string | null, name?: string | null } | null } | null | undefined} raw
 * @param {"entrada" | "saida"} direction
 * @returns {{ document: string | null, name: string | null }}
 */
export function counterpartyFromRaw(raw, direction) {
  const payload = raw || {};
  const payment = payload.paymentData || {};
  const side = direction === "saida" ? payment.receiver : payment.payer;
  if (side) {
    return { document: clusterDocument(side.documentNumber), name: side.name || null };
  }
  const merchant = payload.merchant;
  if (merchant) {
    return {
      document: clusterDocument(merchant.cnpj),
      name: merchant.businessName || merchant.name || null,
    };
  }
  return { document: null, name: null };
}

/**
 * @param {Array<{ cnpj?: string | null, cluster_label?: string | null, cluster_category_id?: string | null, applies_to?: string | null, supplier_name?: string | null }>} rules
 * @param {string} document
 * @param {"entrada" | "saida"} direction
 * @returns {{ conflict: boolean, rule: { cluster_label: string, cluster_category_id: string | null } | null }}
 */
export function lookupDepara(rules, document, direction) {
  /** @type {Map<string, { cluster_label: string, cluster_category_id: string | null }>} */
  const byLabel = new Map();
  for (const rule of rules || []) {
    if ((rule.applies_to || "saida") !== direction) continue;
    if (clusterDocument(rule.cnpj) !== document) continue;
    const label = String(rule.cluster_label || "").trim();
    const key = label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
    if (!key || byLabel.has(key)) continue;
    byLabel.set(key, { cluster_label: label, cluster_category_id: rule.cluster_category_id || null });
  }
  if (byLabel.size > 1) return { conflict: true, rule: null };
  const rule = [...byLabel.values()][0] || null;
  return { conflict: false, rule };
}

/**
 * @param {object} input
 * @param {string | null | undefined} input.clusterSource
 * @param {{ paymentData?: { receiver?: { name?: string | null, documentNumber?: unknown } | null, payer?: { name?: string | null, documentNumber?: unknown } | null } | null, merchant?: { cnpj?: unknown, businessName?: string | null, name?: string | null } | null } | null | undefined} input.raw
 * @param {"entrada" | "saida"} input.direction
 * @param {Array<{ cnpj?: string | null, cluster_label?: string | null, cluster_category_id?: string | null, applies_to?: string | null, supplier_name?: string | null }>} input.rules
 * @param {Set<string> | string[] | null | undefined} input.ownDocuments
 * @param {boolean} input.erpEnabled
 * @param {string | null | undefined} input.erpCategory
 * @param {string | null | undefined} input.erpCategoryId
 * @returns {{
 *   action: "keep" | "rule" | "erp" | "pending",
 *   reason: string,
 *   cluster_label: string | null,
 *   cluster_category_id: string | null,
 *   cluster_source: "rule" | "erp" | null,
 * }}
 */
export function decideCluster(input) {
  const source = input.clusterSource || null;
  if (source === "manual") {
    return { action: "keep", reason: "manual", cluster_label: null, cluster_category_id: null, cluster_source: null };
  }
  if (source) {
    return { action: "keep", reason: "historical", cluster_label: null, cluster_category_id: null, cluster_source: null };
  }

  const own = input.ownDocuments instanceof Set ? input.ownDocuments : new Set(input.ownDocuments || []);
  const party = counterpartyFromRaw(input.raw, input.direction);
  if (party.document && own.has(party.document)) {
    return pending("own_document", input);
  }
  if (!party.document) {
    return pending("no_document", input);
  }
  const found = lookupDepara(input.rules, party.document, input.direction);
  if (found.conflict) {
    return { action: "pending", reason: "conflict", cluster_label: null, cluster_category_id: null, cluster_source: null };
  }
  if (found.rule) {
    return {
      action: "rule",
      reason: "depara",
      cluster_label: found.rule.cluster_label,
      cluster_category_id: found.rule.cluster_category_id,
      cluster_source: "rule",
    };
  }
  return pending("no_match", input);
}

/**
 * O ERP só é consultado depois do DE/PARA, em saída com valor negativo, e
 * nunca quando o documento tem classificações conflitantes.
 *
 * @param {{ action: string, reason: string }} decision
 * @param {"entrada" | "saida"} direction
 * @param {unknown} amount
 * @param {unknown} date
 * @param {boolean} erpEnabled
 */
export function shouldConsultErp(decision, direction, amount, date, erpEnabled) {
  return erpEnabled === true
    && decision.action === "pending"
    && decision.reason !== "conflict"
    && direction === "saida"
    && Number(amount) < 0
    && !!date;
}

/**
 * @param {string} reason
 * @param {{ erpEnabled?: boolean, erpCategory?: string | null, erpCategoryId?: string | null }} input
 * @returns {{ action: "erp" | "pending", reason: string, cluster_label: string | null, cluster_category_id: string | null, cluster_source: "erp" | null }}
 */
function pending(reason, input) {
  if (input.erpEnabled && input.erpCategory) {
    return {
      action: "erp",
      reason: "erp",
      cluster_label: input.erpCategory,
      cluster_category_id: input.erpCategoryId || null,
      cluster_source: "erp",
    };
  }
  return { action: "pending", reason, cluster_label: null, cluster_category_id: null, cluster_source: null };
}
