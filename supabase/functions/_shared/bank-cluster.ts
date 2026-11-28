// Espelha src/domain/bank-cluster.js, que é onde a ordem do cluster tem teste.

export function clusterDocument(value) {
  if (value == null) return null;
  const raw = typeof value === "object" && value && "value" in value ? value.value : value;
  if (raw == null) return null;
  const digits = String(raw).replace(/\D/g, "");
  if (digits.length !== 11 && digits.length !== 14) return null;
  if (/^0+$/.test(digits)) return null;
  return digits;
}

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

export function shouldConsultErp(decision, direction, amount, date, erpEnabled) {
  return erpEnabled === true
    && decision.action === "pending"
    && decision.reason !== "conflict"
    && direction === "saida"
    && Number(amount) < 0
    && !!date;
}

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
