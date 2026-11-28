import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return json({ ok: true });
  }

  if (req.method !== "POST") {
    return json({ error: "Método não permitido." }, 405);
  }

  try {
    const authHeader = req.headers.get("Authorization");

    if (!authHeader) {
      return json({ error: "Usuário não autenticado." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseAnonKey = getEnvKey([
      "SUPABASE_ANON_KEY",
      "SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_PUBLISHABLE_KEYS",
    ]);

    const supabaseServiceRoleKey = getEnvKey([
      "SUPABASE_SERVICE_ROLE_KEY",
      "SUPABASE_SECRET_KEY",
      "SUPABASE_SECRET_KEYS",
    ]);

    const pluggyClientId = Deno.env.get("PLUGGY_CLIENT_ID");
    const pluggyClientSecret = Deno.env.get("PLUGGY_CLIENT_SECRET");

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
      return json({ error: "Variáveis padrão do Supabase não encontradas." }, 500);
    }

    if (!pluggyClientId || !pluggyClientSecret) {
      return json({ error: "Credenciais Pluggy não configuradas nos Secrets." }, 500);
    }

    const body = await readJson(req);
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey);

    const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
    const isServiceRoleRequest = bearerToken === supabaseServiceRoleKey;

    let orgId: string | null = getBodyOrgId(body);
    let profileId: string | null = null;

    if (!isServiceRoleRequest) {
      const supabaseUser = createClient(supabaseUrl, supabaseAnonKey, {
        global: {
          headers: {
            Authorization: authHeader,
          },
        },
      });

      const {
        data: { user },
        error: userError,
      } = await supabaseUser.auth.getUser();

      if (userError || !user) {
        return json({ error: "Sessão inválida." }, 401);
      }

      const { data: profile, error: profileError } = await supabaseAdmin
        .from("profiles")
        .select("id, org_id, email")
        .eq("id", user.id)
        .single();

      if (profileError || !profile?.org_id) {
        return json({ error: "Perfil ou organização não encontrados." }, 403);
      }

      profileId = profile.id;
      orgId = profile.org_id;

      const requestedOrgId = getBodyOrgId(body);

      if (requestedOrgId && requestedOrgId !== orgId) {
        return json({ error: "Organização informada não pertence ao usuário autenticado." }, 403);
      }
    }

    let pluggyItemId = getBodyPluggyItemId(body);

    if (!orgId && pluggyItemId) {
      const { data: itemById, error: itemByIdError } = await supabaseAdmin
        .from("pluggy_items")
        .select("org_id")
        .eq("pluggy_item_id", pluggyItemId)
        .limit(1)
        .maybeSingle();

      if (itemByIdError) {
        return json(
          {
            error: "Erro ao identificar organização pelo item Pluggy.",
            details: itemByIdError.message,
          },
          500
        );
      }

      orgId = itemById?.org_id || null;
    }

    if (!orgId) {
      return json({
        error:
          "Organização não informada. Envie orgId/org_id no body ou chame a função com sessão de usuário.",
      }, 400);
    }

    if (!pluggyItemId) {
      const { data: latestItem, error: latestItemError } = await supabaseAdmin
        .from("pluggy_items")
        .select("pluggy_item_id")
        .eq("org_id", orgId)
        .is("disconnected_at", null)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestItemError) {
        return json(
          {
            error: "Erro ao buscar item Pluggy no Supabase.",
            details: latestItemError.message,
          },
          500
        );
      }

      pluggyItemId = latestItem?.pluggy_item_id || null;
    }

    if (!pluggyItemId) {
      return json({ error: "Nenhum pluggyItemId encontrado para sincronizar." }, 400);
    }

    const { data: savedItem, error: savedItemError } = await supabaseAdmin
      .from("pluggy_items")
      .select("id, org_id, integration_id, pluggy_item_id")
      .eq("org_id", orgId)
      .eq("pluggy_item_id", pluggyItemId)
      .maybeSingle();

    if (savedItemError) {
      return json(
        {
          error: "Erro ao validar item Pluggy.",
          details: savedItemError.message,
        },
        500
      );
    }

    if (!savedItem) {
      return json({ error: "Item Pluggy não pertence à organização informada." }, 403);
    }

    const apiKey = await createPluggyApiKey(pluggyClientId, pluggyClientSecret);

    let itemUpdateStarted = false;
    let itemUpdateError: string | null = null;

    try {
      await pluggyPatch(apiKey, `/items/${pluggyItemId}`, {});
      itemUpdateStarted = true;
    } catch (err) {
      itemUpdateError = String(err);
      console.warn("Não foi possível disparar update do item Pluggy:", err);
    }

    let itemData = await waitForPluggyItemUpdate(apiKey, pluggyItemId, 12, 3000);

    const startedAt = new Date().toISOString();

    await supabaseAdmin
      .from("pluggy_items")
      .update({
        status: itemData?.status || null,
        execution_status: itemData?.executionStatus || null,
        connector_name: itemData?.connector?.name || itemData?.connectorName || null,
        raw: itemData || {},
        updated_at: startedAt,
        last_error: itemUpdateError,
      })
      .eq("org_id", orgId)
      .eq("pluggy_item_id", pluggyItemId);

    const accountsResponse = await pluggyGet(
      apiKey,
      `/accounts?itemId=${encodeURIComponent(pluggyItemId)}`
    );

    const accounts = Array.isArray(accountsResponse?.results)
      ? accountsResponse.results
      : Array.isArray(accountsResponse)
        ? accountsResponse
        : [];

    const now = new Date().toISOString();

    const accountRows = accounts.map((account: Record<string, unknown>) => ({
      org_id: orgId,
      pluggy_item_id: pluggyItemId,
      pluggy_account_id: String(account.id),

      type: stringOrNull(account.type),
      subtype: stringOrNull(account.subtype),
      name: stringOrNull(account.name),
      marketing_name: stringOrNull(account.marketingName),
      number: stringOrNull(account.number),
      owner: extractOwner(account.owner),

      balance: extractBalance(account),
      currency_code: stringOrNull(account.currencyCode),

      raw: account,
      updated_at: now,
    }));

    if (accountRows.length > 0) {
      const { error: accountsError } = await supabaseAdmin
        .from("pluggy_accounts")
        .upsert(accountRows, {
          onConflict: "org_id,pluggy_account_id",
        });

      if (accountsError) {
        return json(
          {
            error: "Erro ao salvar contas Pluggy.",
            details: accountsError.message,
          },
          500
        );
      }
    }

    let totalTransactions = 0;
    const transactionErrors: Array<Record<string, unknown>> = [];

    for (const account of accounts) {
      const accountId = String(account.id);

      const result = await syncTransactionsForAccount({
        apiKey,
        supabaseAdmin,
        orgId,
        pluggyItemId,
        accountId,
        dateFrom: getBodyDateFrom(body),
        dateTo: getBodyDateTo(body),
      });

      totalTransactions += result.totalTransactions;

      if (result.error) {
        transactionErrors.push({
          accountId,
          error: result.error,
        });
      }
    }

    const finishedAt = new Date().toISOString();
    const hasTransactionErrors = transactionErrors.length > 0;

    await supabaseAdmin
      .from("pluggy_items")
      .update({
        status: itemData?.status || null,
        execution_status: itemData?.executionStatus || null,
        connector_name: itemData?.connector?.name || itemData?.connectorName || null,
        raw: itemData || {},
        last_sync_at: finishedAt,
        updated_at: finishedAt,
        last_error: hasTransactionErrors
          ? JSON.stringify(transactionErrors.slice(0, 3))
          : null,
      })
      .eq("org_id", orgId)
      .eq("pluggy_item_id", pluggyItemId);

    if (savedItem.integration_id) {
      await supabaseAdmin
        .from("integrations")
        .update({
          status: "conectado",
          connected_at: finishedAt,
        })
        .eq("id", savedItem.integration_id);
    } else {
      await supabaseAdmin
        .from("integrations")
        .update({
          status: "conectado",
          connected_at: finishedAt,
        })
        .eq("org_id", orgId)
        .eq("provider", "pluggy");
    }

    const warnings: string[] = [];

if (hasTransactionErrors) {
  warnings.push("Uma ou mais contas tiveram erro ao sincronizar transações.");
}

if (itemUpdateError) {
  warnings.push("Sincronização local concluída, mas não foi possível disparar atualização remota do item Pluggy.");
}

const syncStatus = hasTransactionErrors
  ? "partial_success"
  : itemUpdateError
    ? "warning"
    : "success";

return json({
  ok: true,
  success: true,
  status: syncStatus,
  source: isServiceRoleRequest ? "service_role" : "user_session",
  orgId,
  userId: profileId,
  pluggyItemId,
  itemUpdateStarted,
  itemUpdateError,
  itemStatus: itemData?.status || null,
  itemExecutionStatus: itemData?.executionStatus || null,
  accountsSynced: accountRows.length,
  transactionsSynced: totalTransactions,
  transactionErrors,
  warnings,
  message:
    syncStatus === "success"
      ? "Item Pluggy sincronizado com sucesso."
      : syncStatus === "partial_success"
        ? "Item Pluggy sincronizado parcialmente."
        : "Item Pluggy sincronizado com aviso.",
  syncedAt: finishedAt,
});
  } catch (err) {
    console.error(err);

    return json(
      {
        ok: false,
        success: false,
        error: "Erro inesperado ao sincronizar item Pluggy.",
        details: String(err),
      },
      500
    );
  }
});

function getBodyOrgId(body: Record<string, unknown>): string | null {
  return (
    stringOrNull(body.orgId) ||
    stringOrNull(body.org_id) ||
    stringOrNull(body.organizationId) ||
    null
  );
}

function getBodyPluggyItemId(body: Record<string, unknown>): string | null {
  return (
    stringOrNull(body.pluggyItemId) ||
    stringOrNull(body.pluggy_item_id) ||
    stringOrNull(body.itemId) ||
    stringOrNull(body.item_id) ||
    null
  );
}

function getBodyDateFrom(body: Record<string, unknown>): string | undefined {
  return (
    stringOrNull(body.dateFrom) ||
    stringOrNull(body.from) ||
    stringOrNull(body.from_date) ||
    undefined
  );
}

function getBodyDateTo(body: Record<string, unknown>): string | undefined {
  return (
    stringOrNull(body.dateTo) ||
    stringOrNull(body.to) ||
    stringOrNull(body.to_date) ||
    undefined
  );
}

async function createPluggyApiKey(clientId: string, clientSecret: string): Promise<string> {
  const res = await fetch("https://api.pluggy.ai/auth", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      clientId,
      clientSecret,
    }),
  });

  if (!res.ok) {
    throw new Error(`Falha ao autenticar na Pluggy: ${await res.text()}`);
  }

  const data = await res.json();

  if (!data?.apiKey) {
    throw new Error("Pluggy não retornou apiKey.");
  }

  return data.apiKey;
}

async function pluggyGet(apiKey: string, path: string): Promise<any> {
  const url = path.startsWith("http") ? path : `https://api.pluggy.ai${path}`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "X-API-KEY": apiKey,
    },
  });

  if (!res.ok) {
    throw new Error(`Erro Pluggy GET ${path}: ${await res.text()}`);
  }

  return await res.json();
}

async function syncTransactionsForAccount(args: {
  apiKey: string;
  supabaseAdmin: ReturnType<typeof createClient>;
  orgId: string;
  pluggyItemId: string;
  accountId: string;
  dateFrom?: string;
  dateTo?: string;
}): Promise<{ totalTransactions: number; error?: string }> {
  try {
    let after: string | null = null;
    let totalTransactions = 0;
    let page = 0;
    const maxPages = 20;

    do {
      page += 1;

      const url = new URL("https://api.pluggy.ai/v2/transactions");
      url.searchParams.set("accountId", args.accountId);

      if (args.dateFrom) {
        url.searchParams.set("dateFrom", args.dateFrom);
      }

      if (args.dateTo) {
        url.searchParams.set("dateTo", args.dateTo);
      }

      if (after) {
        url.searchParams.set("after", after);
      }

      const data = await pluggyGet(args.apiKey, url.toString());
      const transactions = Array.isArray(data?.results) ? data.results : [];

      const rows = transactions.map((tx: Record<string, unknown>) => ({
        org_id: args.orgId,
        pluggy_item_id: args.pluggyItemId,
        pluggy_account_id: args.accountId,
        pluggy_transaction_id: String(tx.id),

        date: stringOrNull(tx.date)?.slice(0, 10) || null,
        description: stringOrNull(tx.description),
        amount: numberOrNull(tx.amount),
        currency_code: stringOrNull(tx.currencyCode),

        type: stringOrNull(tx.type),
        status: stringOrNull(tx.status),
        category: stringOrNull(tx.category),
        category_id: stringOrNull(tx.categoryId),

        raw: tx,
        updated_at: new Date().toISOString(),
      }));

      if (rows.length > 0) {
        const { error } = await args.supabaseAdmin
          .from("pluggy_transactions")
          .upsert(rows, {
            onConflict: "org_id,pluggy_transaction_id",
          });

        if (error) {
          throw new Error(error.message);
        }
      }

      totalTransactions += rows.length;

      if (data?.next) {
        const nextUrl = new URL(data.next, "https://api.pluggy.ai");
        after = nextUrl.searchParams.get("after");
      } else {
        after = null;
      }
    } while (after && page < maxPages);

    return { totalTransactions };
  } catch (err) {
    return {
      totalTransactions: 0,
      error: String(err),
    };
  }
}
async function pluggyPatch(
  apiKey: string,
  path: string,
  body: Record<string, unknown>
): Promise<any> {
  const url = path.startsWith("http") ? path : `https://api.pluggy.ai${path}`;

  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-API-KEY": apiKey,
    },
    body: JSON.stringify(body || {}),
  });

  if (!res.ok) {
    throw new Error(`Erro Pluggy PATCH ${path}: ${await res.text()}`);
  }

  const text = await res.text();

  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { raw: text };
  }
}

async function waitForPluggyItemUpdate(
  apiKey: string,
  pluggyItemId: string,
  maxAttempts = 12,
  delayMs = 3000
): Promise<any> {
  let latestItem: any = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    latestItem = await pluggyGet(apiKey, `/items/${pluggyItemId}`);

    const status = String(latestItem?.status || "").toUpperCase();
    const executionStatus = String(latestItem?.executionStatus || "").toUpperCase();

    const stillUpdating =
      status === "UPDATING" ||
      status === "CREATING" ||
      status === "LOGIN_IN_PROGRESS" ||
      executionStatus === "UPDATING" ||
      executionStatus === "CREATING" ||
      executionStatus === "RUNNING" ||
      executionStatus === "LOGIN_IN_PROGRESS";

    if (!stillUpdating) {
      return latestItem;
    }

    await sleep(delayMs);
  }

  return latestItem;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function getEnvKey(names: string[]): string | undefined {
  for (const name of names) {
    const raw = Deno.env.get(name);

    if (!raw) continue;

    try {
      const parsed = JSON.parse(raw);

      if (typeof parsed === "string") return parsed;

      if (parsed?.default && typeof parsed.default === "string") {
        return parsed.default;
      }

      const firstStringValue = Object.values(parsed).find(
        (value) => typeof value === "string"
      );

      if (typeof firstStringValue === "string") {
        return firstStringValue;
      }
    } catch {
      return raw;
    }
  }

  return undefined;
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

function stringOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  const text = String(value).trim();

  return text ? text : null;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number") return value;

  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function extractBalance(account: Record<string, unknown>): number | null {
  const directBalance = numberOrNull(account.balance);

  if (directBalance !== null) {
    return directBalance;
  }

  const balance = account.balance as Record<string, unknown> | undefined;

  if (balance && typeof balance === "object") {
    return (
      numberOrNull(balance.current) ??
      numberOrNull(balance.amount) ??
      numberOrNull(balance.available) ??
      null
    );
  }

  return null;
}

function extractOwner(owner: unknown): string | null {
  if (!owner) return null;

  if (typeof owner === "string") {
    return owner;
  }

  if (typeof owner === "object") {
    const ownerObj = owner as Record<string, unknown>;

    return stringOrNull(ownerObj.name) || stringOrNull(ownerObj.fullName);
  }

  return null;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}