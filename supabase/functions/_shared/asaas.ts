/**
 * Cliente da API do Asaas.
 *
 * Existe uma vez só, e as três funções que falam com o Asaas (`signup`,
 * `billing`, `asaas-webhook`) importam daqui. Espalhar `fetch` com header
 * `access_token` por três arquivos é como a URL de sandbox acaba em produção.
 *
 * Postura de PCI: **nenhum dado de cartão passa por este código**. O cliente
 * digita o cartão na página do próprio Asaas (`invoiceUrl`), o Asaas tokeniza,
 * e as cobranças seguintes da assinatura rodam lá. O portal só conhece
 * identificadores e valores.
 *
 * ── Os dois ambientes ──────────────────────────────────────────────────────
 *
 * Sandbox e produção são contas separadas no Asaas, cada uma com a própria
 * chave de API e o próprio token de webhook. As duas ficam registradas no
 * ambiente das funções; `ASAAS_ENV` escolhe qual está ativa.
 *
 * A chave **nunca** é lida sozinha: ela sai do mesmo lugar que a URL base, no
 * mesmo par. Isso é o que torna impossível repetir o erro que travou o
 * primeiro teste — chave de produção enviada para o host de sandbox, que o
 * Asaas recusa com uma mensagem que não diz de que lado está o desencontro.
 */

const PRODUCTION_BASE = "https://api.asaas.com/v3";
const SANDBOX_BASE = "https://sandbox.asaas.com/api/v3";

export type AsaasEnv = "production" | "sandbox";

/**
 * O ambiente ativo. Só `production` liga a produção; qualquer outra coisa,
 * inclusive a variável ausente, fica no sandbox — o default seguro é o que
 * não cobra cartão de cliente de verdade.
 */
export function asaasEnv(): AsaasEnv {
  return Deno.env.get("ASAAS_ENV") === "production" ? "production" : "sandbox";
}

/**
 * Credenciais de um ambiente. `ASAAS_API_KEY` sem sufixo continua sendo aceita
 * como fallback para não quebrar um ambiente já configurado no formato antigo,
 * mas o par com sufixo é o que permite manter os dois registrados ao mesmo
 * tempo.
 *
 * @param env ambiente cujas credenciais se quer
 */
function credentials(env: AsaasEnv): { baseUrl: string; apiKey: string | null; webhookToken: string | null } {
  const suffix = env === "production" ? "PRODUCTION" : "SANDBOX";
  return {
    baseUrl: env === "production" ? PRODUCTION_BASE : SANDBOX_BASE,
    apiKey: Deno.env.get(`ASAAS_API_KEY_${suffix}`) ?? Deno.env.get("ASAAS_API_KEY") ?? null,
    webhookToken:
      Deno.env.get(`ASAAS_WEBHOOK_TOKEN_${suffix}`) ?? Deno.env.get("ASAAS_WEBHOOK_TOKEN") ?? null,
  };
}

/**
 * O token de webhook de cada ambiente, para o receptor descobrir de onde o
 * evento veio. Devolve só o que está configurado.
 */
export function webhookTokensByEnv(): Array<{ env: AsaasEnv; token: string }> {
  const pairs: Array<{ env: AsaasEnv; token: string }> = [];
  for (const env of ["production", "sandbox"] as const) {
    const token = credentials(env).webhookToken;
    if (token) pairs.push({ env, token });
  }
  return pairs;
}

export { cardReference } from "./card-reference.ts";

export type AsaasBillingType = "BOLETO" | "CREDIT_CARD" | "PIX" | "UNDEFINED";
export type AsaasCycle = "MONTHLY" | "QUARTERLY" | "SEMIANNUALLY" | "YEARLY";

export interface AsaasCustomer {
  id: string;
  name?: string;
  email?: string;
  cpfCnpj?: string;
}

export interface AsaasSubscription {
  id: string;
  customer: string;
  value: number;
  cycle: AsaasCycle;
  nextDueDate: string;
  status?: string;
  externalReference?: string | null;
}

export interface AsaasPayment {
  id: string;
  customer: string;
  subscription?: string | null;
  value: number;
  netValue?: number | null;
  status: string;
  dueDate?: string | null;
  billingType?: string | null;
  invoiceUrl?: string | null;
  transactionReceiptUrl?: string | null;
  externalReference?: string | null;
  paymentDate?: string | null;
  confirmedDate?: string | null;
  /**
   * O que o Asaas devolve do cartão usado. **Só** bandeira e os quatro
   * últimos dígitos são lidos deste objeto (ver `cardReference`); o resto,
   * se vier, é ignorado e não é persistido em lugar nenhum.
   */
  creditCard?: { creditCardBrand?: string | null; creditCardNumber?: string | null } | null;
}

export interface AsaasList<T> {
  object: "list";
  hasMore: boolean;
  totalCount: number;
  data: T[];
}

/** Erro com o texto que o Asaas devolveu, não um "500" genérico. */
export class AsaasError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "AsaasError";
    this.status = status;
    this.code = code;
  }
}

interface AsaasErrorBody {
  errors?: Array<{ code?: string; description?: string }>;
}

export function asaasBaseUrl(): string {
  return credentials(asaasEnv()).baseUrl;
}

/** Nome do ambiente para mensagem de erro. */
function asaasEnvLabel(): string {
  return asaasEnv() === "production" ? "produção" : "sandbox";
}

function apiKey(): string {
  const env = asaasEnv();
  const key = credentials(env).apiKey;
  if (!key) {
    const suffix = env === "production" ? "PRODUCTION" : "SANDBOX";
    throw new Error(`ASAAS_API_KEY_${suffix} não configurada (ambiente ativo: ${asaasEnvLabel()})`);
  }
  return key;
}

async function request<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  query?: Record<string, string>,
): Promise<T> {
  const url = new URL(`${asaasBaseUrl()}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);

  const response = await fetch(url, {
    method,
    headers: {
      "content-type": "application/json",
      access_token: apiKey(),
      // O Asaas usa isso para identificar a origem das chamadas no suporte.
      "User-Agent": "portal-profinlab",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const first = (parsed as AsaasErrorBody | null)?.errors?.[0];
    // O ambiente entra na mensagem porque o erro mais comum de configuração é
    // chave de um ambiente apontada para o outro, e a resposta do Asaas
    // ("a chave não pertence a este ambiente") não diz qual lado somos nós.
    throw new AsaasError(
      `${first?.description ?? `Asaas respondeu ${response.status}`} [ambiente: ${asaasEnvLabel()}]`,
      response.status,
      first?.code ?? null,
    );
  }

  return parsed as T;
}

/**
 * Cria o cliente, ou devolve o que já existe para aquele CPF/CNPJ.
 *
 * Um cadastro abandonado e retomado passa por aqui duas vezes; criar dois
 * clientes para o mesmo CNPJ deixaria duas assinaturas cobrando em paralelo.
 */
export async function upsertCustomer(input: {
  name: string;
  email: string;
  cpfCnpj: string;
  mobilePhone?: string;
  externalReference?: string;
}): Promise<AsaasCustomer> {
  const existing = await request<AsaasList<AsaasCustomer>>("GET", "/customers", undefined, {
    cpfCnpj: input.cpfCnpj,
    limit: "1",
  });

  if (existing?.data?.length) {
    const found = existing.data[0];
    await request<AsaasCustomer>("POST", `/customers/${found.id}`, {
      name: input.name,
      email: input.email,
      mobilePhone: input.mobilePhone,
      externalReference: input.externalReference,
    });
    return found;
  }

  return await request<AsaasCustomer>("POST", "/customers", input);
}

/**
 * Cria a assinatura sem tocar em dado de cartão.
 *
 * `billingType: CREDIT_CARD` sem `creditCard` no corpo faz o Asaas gerar a
 * primeira cobrança com uma `invoiceUrl`: é lá que o cliente digita o cartão.
 * A partir do pagamento, o Asaas guarda o token e cobra sozinho todo mês.
 *
 * `callback` diz para onde o Asaas manda o cliente depois que ele paga. Sem
 * ele o checkout é porta de mão única — ver `signup-return.ts`. Se o Asaas
 * recusar o campo, a assinatura é criada sem ele: ficar sem a volta automática
 * é o comportamento que já existia; não conseguir pagar, não.
 */
export async function createSubscription(input: {
  customer: string;
  value: number;
  nextDueDate: string;
  description: string;
  externalReference: string;
  cycle?: AsaasCycle;
  billingType?: AsaasBillingType;
  callback?: { successUrl: string; autoRedirect?: boolean };
}): Promise<AsaasSubscription> {
  const body: Record<string, unknown> = {
    customer: input.customer,
    billingType: input.billingType ?? "CREDIT_CARD",
    cycle: input.cycle ?? "MONTHLY",
    value: input.value,
    nextDueDate: input.nextDueDate,
    description: input.description,
    externalReference: input.externalReference,
  };

  if (!input.callback) {
    return await request<AsaasSubscription>("POST", "/subscriptions", body);
  }

  try {
    return await request<AsaasSubscription>("POST", "/subscriptions", {
      ...body,
      callback: {
        successUrl: input.callback.successUrl,
        autoRedirect: input.callback.autoRedirect ?? true,
      },
    });
  } catch (error) {
    // Qualquer 400 na tentativa que leva `callback` pode ser sobre ele, e a
    // mensagem do Asaas nem sempre nomeia o campo: a recusa por domínio de
    // retorno não cadastrado fala de "Minha Conta", sem dizer `callback`.
    // Casar por texto já falhou uma vez aqui e derrubou o checkout.
    //
    // Então repete sem o campo. Se o 400 não era sobre o retorno, a segunda
    // tentativa falha igual e é o erro dela que sobe — que é o honesto, porque
    // veio da chamada sem o confundidor.
    if (!(error instanceof AsaasError) || error.status !== 400) throw error;
    console.warn(`asaas: assinatura recusada com callback (${error.message}); criando sem retorno automático`);
    return await request<AsaasSubscription>("POST", "/subscriptions", body);
  }
}

export async function listSubscriptionPayments(subscriptionId: string): Promise<AsaasPayment[]> {
  const list = await request<AsaasList<AsaasPayment>>(
    "GET",
    `/subscriptions/${subscriptionId}/payments`,
    undefined,
    { limit: "20" },
  );
  return list?.data ?? [];
}

export async function getPayment(paymentId: string): Promise<AsaasPayment> {
  return await request<AsaasPayment>("GET", `/payments/${paymentId}`);
}

export async function updateSubscriptionValue(
  subscriptionId: string,
  value: number,
  description: string,
): Promise<AsaasSubscription> {
  return await request<AsaasSubscription>("POST", `/subscriptions/${subscriptionId}`, {
    value,
    description,
    updatePendingPayments: true,
  });
}

export async function cancelSubscription(subscriptionId: string): Promise<void> {
  await request<unknown>("DELETE", `/subscriptions/${subscriptionId}`);
}

/**
 * A `invoiceUrl` da cobrança em aberto mais próxima.
 *
 * Serve tanto para o checkout do cadastro quanto para "atualizar forma de
 * pagamento": nos dois casos o destino é a mesma página hospedada do Asaas.
 */
export async function openInvoiceUrl(subscriptionId: string): Promise<{ url: string; paymentId: string } | null> {
  const payments = await listSubscriptionPayments(subscriptionId);
  const open = payments
    .filter((p) => p.status === "PENDING" || p.status === "OVERDUE" || p.status === "AWAITING_RISK_ANALYSIS")
    .sort((a, b) => String(a.dueDate ?? "").localeCompare(String(b.dueDate ?? "")));

  const chosen = open[0] ?? payments[0];
  if (!chosen?.invoiceUrl) return null;
  return { url: chosen.invoiceUrl, paymentId: chosen.id };
}
