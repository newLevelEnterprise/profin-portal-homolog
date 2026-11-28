import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { extractCounterparty, isOwnDocument, normalizeCnpj, normalizeSupplierName, ownDocuments } from "../_shared/nature-clustering.ts";

// Espelha src/domain/manual-cluster-rule.js, que é onde esta decisão tem teste.
function counterpartyDocument(value) {
  if (value == null) return null;
  const digits = String(value).replace(/\D/g, "");
  if (digits.length !== 11 && digits.length !== 14) return null;
  if (/^0+$/.test(digits)) return null;
  return digits;
}

function planManualClusterRule(input) {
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

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("Unauthorized");
    const { data: { user }, error: authErr } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));
    if (authErr || !user) throw new Error("Unauthorized");

    const body = await req.json();
    const { transaction_id, nature_category_id, cluster_category_id, supplier_rule_id } = body as {
      transaction_id: string;
      nature_category_id?: string | null;
      cluster_category_id?: string | null;
      // Set when the user picked a known supplier from the org's list instead
      // of (or in addition to) a cluster directly — used below as a fallback
      // identity for the correction log when this transaction's own raw
      // payload has no CNPJ/name to extract (e.g. Itaú PIX credits that
      // arrive with paymentData: null).
      supplier_rule_id?: string | null;
    };
    if (!transaction_id) throw new Error("transaction_id is required");
    if (!nature_category_id && !cluster_category_id) {
      throw new Error("Informe ao menos natureza ou cluster");
    }

    const { data: tx, error: txErr } = await supabase
      .from("pluggy_transactions").select("*").eq("id", transaction_id).single();
    if (txErr || !tx) throw new Error("Transaction not found");

    const { data: callerProfile } = await supabase
      .from("profiles").select("org_id, is_profix_admin, role").eq("id", user.id).single();
    if (!callerProfile || (callerProfile.org_id !== tx.org_id && !callerProfile.is_profix_admin)) {
      throw new Error("Forbidden");
    }

    let supplierRule: { cnpj: string | null; supplier_name: string } | null = null;
    if (supplier_rule_id) {
      const { data: rule } = await supabase
        .from("transaction_cluster_rules")
        .select("cnpj, supplier_name")
        .eq("id", supplier_rule_id)
        .eq("org_id", tx.org_id)
        .single();
      if (!rule) throw new Error("Fornecedor não encontrado");
      supplierRule = rule;
    }

    const patch: Record<string, unknown> = {};
    let natureCat: { id: string; name: string; code: string | null } | null = null;
    let clusterCat: { id: string; name: string } | null = null;

    if (nature_category_id) {
      const { data: cat } = await supabase
        .from("nature_position_categories").select("id, name, code").eq("id", nature_category_id).single();
      if (!cat) throw new Error("Categoria de natureza não encontrada");
      natureCat = cat;
      patch.nature_category_id = cat.id;
      patch.nature_category_name = cat.name;
      patch.ai_cashflow_type = cat.code ?? null;
      patch.nature_source = "manual";
      patch.nature_classified_at = new Date().toISOString();
    }

    if (cluster_category_id) {
      const { data: cat } = await supabase
        .from("cluster_categories").select("id, name").eq("id", cluster_category_id).eq("org_id", tx.org_id).single();
      if (!cat) throw new Error("Cluster não encontrado");
      clusterCat = cat;
      patch.cluster_category_id = cat.id;
      patch.cluster_label = cat.name;
      patch.cluster_source = "manual";
      patch.cluster_classified_at = new Date().toISOString();
    }

    const { error: updateErr } = await supabase.from("pluggy_transactions").update(patch).eq("id", transaction_id);
    if (updateErr) throw new Error("Falha ao salvar: " + updateErr.message);

    // A correção fica nesta transação (cluster_source/nature_source = manual).
    // O DE/PARA recebe só o CPF/CNPJ da Pluggy, para lançamentos futuros.
    // Nenhuma outra transação é atualizada aqui.
    const { name, cnpj } = extractCounterparty(tx);
    const supplierCnpj = normalizeCnpj(supplierRule?.cnpj ?? null);
    const supplierName = normalizeSupplierName(supplierRule?.supplier_name ?? null);
    const normalizedName = normalizeSupplierName(name);

    // Prefer whatever identity the transaction's own raw payload actually
    // has; fall back to the manually-selected supplier only when the raw
    // payload has nothing (that's the whole point of letting the user pick
    // a supplier — the CNPJ was never in the data to begin with).
    let matchType: "cnpj" | "supplier_name" | null = null;
    let matchValue: string | null = null;
    if (cnpj) {
      matchType = "cnpj"; matchValue = cnpj;
    } else if (supplierCnpj) {
      matchType = "cnpj"; matchValue = supplierCnpj;
    } else if (normalizedName) {
      matchType = "supplier_name"; matchValue = normalizedName;
    } else if (supplierName) {
      matchType = "supplier_name"; matchValue = supplierName;
    }

    // Documento da própria organização não vira regra nem correção espalhada.
    const { data: companyRows } = await supabase.from("companies").select("cnpj").eq("org_id", tx.org_id);
    const orgDocuments = ownDocuments(companyRows);
    if (clusterCat) {
      const { data: ruleRows, error: ruleErr } = await supabase
        .from("transaction_cluster_rules")
        .select("id, org_id, cnpj, supplier_name")
        .eq("org_id", tx.org_id);
      if (ruleErr) throw new Error("Falha ao ler o DE/PARA: " + ruleErr.message);
      const depara = planManualClusterRule({
        orgId: tx.org_id,
        document: cnpj,
        supplierName: name,
        clusterCategoryId: clusterCat.id,
        clusterLabel: clusterCat.name,
        ownDocuments: orgDocuments,
        existingRules: ruleRows || [],
      });
      if (depara.insert) {
        const { error: insertRuleErr } = await supabase.from("transaction_cluster_rules").insert(depara.insert);
        if (insertRuleErr) throw new Error("Falha ao cadastrar o DE/PARA: " + insertRuleErr.message);
      }
      for (const row of depara.updates) {
        const { error: updateRuleErr } = await supabase
          .from("transaction_cluster_rules")
          .update({
            supplier_name: row.supplier_name,
            cnpj: row.cnpj,
            cluster_label: row.cluster_label,
            cluster_category_id: row.cluster_category_id,
            updated_at: new Date().toISOString(),
          })
          .eq("id", row.id)
          .eq("org_id", tx.org_id);
        if (updateRuleErr) throw new Error("Falha ao atualizar o DE/PARA: " + updateRuleErr.message);
      }
    }
    if (isOwnDocument(cnpj, orgDocuments) || (!cnpj && isOwnDocument(supplierCnpj, orgDocuments))) {
      matchType = null;
      matchValue = null;
    }

    // Sem CPF/CNPJ válido, o cluster fica só nesta transação: não grava
    // correção por nome. Com documento, o cluster vai para o DE/PARA e sai
    // da correção, senão o classificador reaplicaria nos lançamentos antigos.
    const hasCounterpartyDocument = !!counterpartyDocument(cnpj);
    if (clusterCat && !hasCounterpartyDocument && !natureCat) {
      matchType = null;
      matchValue = null;
    }

    if (matchType && matchValue) {
      const { data: existing } = await supabase
        .from("transaction_classification_corrections")
        .select("*")
        .eq("org_id", tx.org_id)
        .eq("match_type", matchType)
        .eq("match_value", matchValue)
        .maybeSingle();

      const clearClusterPropagation = !!clusterCat && hasCounterpartyDocument;
      if (existing || natureCat || !clearClusterPropagation) {
        const correctionRow = {
          org_id: tx.org_id,
          match_type: matchType,
          match_value: matchValue,
          sample_description: tx.description ?? existing?.sample_description ?? null,
          nature_category_id: natureCat?.id ?? existing?.nature_category_id ?? null,
          nature_category_name: natureCat?.name ?? existing?.nature_category_name ?? null,
          ai_cashflow_type: natureCat?.code ?? existing?.ai_cashflow_type ?? null,
          cluster_category_id: clearClusterPropagation ? null : (existing?.cluster_category_id ?? null),
          cluster_label: clearClusterPropagation ? null : (existing?.cluster_label ?? null),
          corrected_by: user.id,
          updated_at: new Date().toISOString(),
        };

        const { error: upsertErr } = await supabase
          .from("transaction_classification_corrections")
          .upsert(correctionRow, { onConflict: "org_id,match_type,match_value" });
        if (upsertErr) throw new Error("Falha ao salvar log de correção: " + upsertErr.message);
      }
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("correct-transaction-classification error:", msg);
    const isAuthError = msg === "Unauthorized" || msg === "Forbidden";
    return new Response(JSON.stringify({ error: msg }), {
      status: isAuthError ? 403 : 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
