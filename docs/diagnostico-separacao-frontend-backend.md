# Diagnóstico: separar frontend e backend (FastAPI)

Documento de análise para planejamento. Nenhum código foi alterado para produzir este diagnóstico. Fatos vêm do repositório; o que não foi confirmado no código está marcado como hipótese.

Data da análise: 2 de novembro de 2026.  
Raiz da aplicação: `profin-timbre/`.

## Conclusão

O código já é um portal estático e um backend Supabase separados na publicação. O que falta para o desenho pedido não é extrair um servidor Node: é substituir o PostgREST, o Auth, o Storage e as Edge Functions por uma API FastAPI, sem perder o Postgres nem as regras que hoje estão no banco, no Deno e no navegador.

Dificuldade geral da migração: **8/10**. Viável, com o banco preservável. O custo está na autorização e no volume de acesso direto às tabelas, não na troca de framework de tela.

Premissa corrigida pelo código: não há monolito TypeScript com rotas de servidor, Server Actions ou loaders. TypeScript entra de duas formas:

- checagem JSDoc (`tsc --noEmit`, `checkJs`) em `src/`, `tests/` e `scripts/`;
- Edge Functions Deno em `supabase/functions/`.

Os scripts da raiz que o navegador executa estão fora do `include` de `tsconfig.json`.

Arquitetura desejada, contra a qual este diagnóstico foi escrito:

- frontend independente, mantendo o modelo atual de páginas HTML/JS;
- backend independente em Python com FastAPI;
- comunicação por API REST, com WebSocket só onde o comportamento atual depender disso;
- preservar banco, autenticação, regras de negócio e funcionalidades.

---

## 1. Estrutura do projeto

### Tecnologias encontradas

| Camada | O que o repositório usa |
|---|---|
| Portal | HTML, CSS e JavaScript clássico, sem bundler e sem React, Vue, Next ou similar |
| Tipos | JSDoc + TypeScript 5.6 só para checagem; `noEmit: true` |
| Testes | Vitest, Playwright, ESLint 9 |
| Dados | Postgres 17 via Supabase (`supabase/config.toml`, `major_version = 17`) |
| Acesso a dados | PostgREST pelo cliente `supabase-js` vendorizado (`vendor/supabase.umd.js`, versão referenciada `2.112.4`) |
| Auth | Supabase Auth (GoTrue): e-mail e senha, sessão persistida no navegador |
| Arquivos | Supabase Storage, bucket `documents` |
| Serviços de servidor | 24 Edge Functions Deno/TypeScript |
| Jobs | `pg_cron` + `pg_net` + segredos no Vault |
| Gráficos e planilha | Chart.js 4.4.1 e SheetJS 0.18.5, em `vendor/` |
| Open Finance | API Pluggy + widget `https://cdn.pluggy.ai/pluggy-connect/latest/pluggy-connect.js` |
| IA | API Anthropic (`https://api.anthropic.com/v1/messages`) |
| Cobrança | Asaas (`supabase/functions/_shared/asaas.ts`) |
| E-mail | Resend ou SMTP (`supabase/functions/_shared/email.ts`); convites também passam pelo SMTP do Auth |
| Publicação | GitHub Pages do HTML estático (`.github/workflows/deploy-pages.yml`) e deploy separado do Supabase (`.github/workflows/deploy-supabase.yml`) |

O `package.json` (`portal-cfo`) só declara dependências de desenvolvimento. Não há framework de UI nem servidor HTTP de aplicação nas dependências de runtime.

### Diretórios relevantes

- Raiz: páginas `*.html`, scripts de tela `*.js`, `style.css`, `supabase-client.js`
- `src/domain/`: regras puras com teste
- `src/contracts/`: validação de sessão, empresa, cobrança e resposta de IA
- `supabase/functions/`: serviços HTTP
- `supabase/functions/_shared/`: regras compartilhadas entre funções
- `supabase/migrations/`: 59 migrations SQL
- `supabase/schema.sql` e `supabase/002_content_and_admin.sql`: bootstrap antigo; o próprio baseline diz que `supabase db push` não os aplica
- `supabase/tests/`: testes SQL de empresas, visões e permissão
- `tests/`, `e2e/`, `scripts/`, `docs/plans/`, `.github/workflows/`
- `vendor/`: bibliotecas de terceiros servidas como estão

### Pontos de entrada

- Navegador: `index.html` (login). O shell autenticado é `app-shell.html`. `scripts/serve.mjs` serve a raiz em `http://localhost:4173`, o mesmo contrato do GitHub Pages.
- Cada Edge Function: `Deno.serve` ou `serve` em `supabase/functions/<nome>/index.ts`.
- Agendamento: `public.trigger_scheduled_refresh()` chama a função `scheduled-refresh`. A migration `supabase/migrations/20260727000005_hourly_classification.sql` registra o job `dashboard-refresh-hourly` (`10 * * * 1-5`).
- Banco: trigger `on_auth_user_created` → `public.handle_new_user()` em `supabase/migrations/20260101000000_baseline_tabelas_nao_versionadas.sql`.

### Configuração

- `package.json`, `tsconfig.json`, `eslint.config.js`, `vitest.config.js`, `playwright.config.js`
- `supabase/config.toml`, `supabase/deployed-functions.txt`
- `supabase-client.js`: URL do projeto e chave publicável hardcoded. A chave não deve ser tratada como segredo de serviço; o controle de acesso real está na RLS. O valor não é reproduzido neste documento.
- Segredos de função (Anthropic, Pluggy, Asaas, Resend, SMTP, cron, service role) vêm de ambiente Deno e do Vault. Não estão no git.

### Como frontend e backend estão organizados

São dois artefatos de deploy no mesmo repositório.

O portal não tem build. `scripts/stage-site.mjs` copia HTML, CSS, JS e `vendor/` para `_site/`. O navegador cria o cliente em `supabase-client.js` e fala com o Supabase de dois jeitos:

1. Leitura e escrita direta de tabelas (PostgREST) e Storage, autorizadas por RLS.
2. `POST` nas Edge Functions, com o JWT do usuário (`functions.invoke` ou `fetch` em `invokeEdgeFunctionDetailed`, `settings.js`).

Não existe camada de API da aplicação entre a tela e o banco. O schema público é o contrato.

---

## 2. Frontend

### Framework

JavaScript de página, tags `<script>` clássicas, escopo global compartilhado. `eslint.config.js` desliga `no-undef` nesses arquivos de propósito. `scripts/check-collisions.mjs` impede duas páginas de carregarem o mesmo símbolo global com corpos diferentes.

Não há gerenciador de estado. O estado é variável global no topo de `openfinance-dashboard.js` e `cashflow-view.js`, mais a sessão do Supabase no `localStorage`.

### Páginas e rotas

Não há roteador. Cada HTML é uma rota.

| Página | Scripts próprios | Função |
|---|---|---|
| `index.html` | `script.js` | Login `signInWithPassword` |
| `admin-login.html` | script inline | Login do backoffice |
| `cadastro.html` | `cadastro.js` | Autoatendimento, função `signup` |
| `app-shell.html` | `platform.js`, `chat-widget.js` | Moldura, menu, iframe |
| `dashboard.html` | `openfinance-dashboard.js`, `cashflow-view.js`, `xlsx-writer.js` | Visão financeira e fluxo de caixa |
| `resultados.html` | `resultados.js` | DRE, balanço, projeção |
| `documents.html` | `documents.js` | Upload e análise |
| `knowledge.html` | `knowledge.js` | Tutorial |
| `logs.html` | `logs.js` | Logs, só admin ProFix na navegação |
| `settings.html` | `settings.js` | Integrações, classificação, ERP, usuários, cobrança |
| `backoffice.html` | `backoffice.js` | Operação interna ProFix |
| `termos.html`, `privacidade.html` | nenhum | Texto legal |

O menu está em `NAV_ITEMS` dentro de `platform.js`: `dashboard`, `resultados`, `documentos`, `conhecimento`, mais `logs` com `adminOnly`. Configurações dependem da permissão `configuracoes` ou de `isProFixAdmin`.

### Componentes principais

Não há componentes. Os blocos grandes, em linhas não vazias:

- `platform.js` (~588): sessão, menu, bloqueio de cobrança, visões de empresa
- `openfinance-dashboard.js` (~4.822): painel, transações, classificação sob demanda
- `cashflow-view.js` (~816): aba de fluxo de caixa
- `settings.js` (~2.934): o maior conjunto de escritas
- `backoffice.js` (~1.186)
- `documents.js` (~776), `resultados.js` (~838), `cadastro.js` (~598), `chat-widget.js`

### Requisições HTTP

- Auth: `supabaseClient.auth.getSession`, `onAuthStateChange`, `signInWithPassword`, `signOut` em `script.js`, `platform.js`, `backoffice.js`.
- Dados: cerca de 126 chamadas `.from(...)` nos scripts de tela. Concentração: `settings.js` 45, `backoffice.js` 33, `documents.js` 16, `openfinance-dashboard.js` 14, `platform.js` 7, `resultados.js` 5, `cashflow-view.js` 3, e uma em `script.js`, `knowledge.js` e `logs.js`.
- Funções: `functions.invoke` e, em `settings.js`, `fetch` direto para `/functions/v1/<nome>`.
- Upload: `supabaseClient.storage.from("documents").upload` e `.remove` em `documents.js`.
- Widget Pluggy carregado por CDN em `settings.html`.

### Chamadas diretas ao servidor

O navegador é cliente do Postgres e das funções. Tabelas lidas ou gravadas na tela:

`profiles`, `organizations`, `pluggy_items`, `pluggy_accounts`, `pluggy_transactions`, `companies`, `views`, `view_companies`, `documents`, `document_analyses`, `document_classifications`, `financial_projections`, `financial_schema_nodes`, `knowledge_items`, `logs`, `integrations`, `classification_jobs`, `erp_payment_imports`, `erp_payment_titles`, `cluster_categories`, `nature_position_categories`, `transaction_cluster_rules`, `org_subscriptions`, `billing_settings`, `document_type_agents`.

RPCs chamadas pelo browser, todas em `settings.js`: `get_default_schema_nodes`, `get_default_nature_categories`, `get_default_cluster_categories`.

### Dependência de código compartilhado com o backend

Os arquivos da raiz não importam `src/`. Eles espelham funções à mão. O teste compara o corpo, como em `tests/domain/access-link.test.js` e `tests/domain/account-kinds.test.js`.

Espelhos confirmados por comentário no código:

- `script.js` ↔ `src/domain/access-link.js`
- `openfinance-dashboard.js` ↔ `account-kinds.js`, `intragroup.js`, `bank-position.js`, `pagination.js`, `inflow-breakdown.js`, `dashboard-layout.js`
- `cashflow-view.js` ↔ `src/domain/cashflow-view.js`
- `platform.js` ↔ `billing.js`, `view.js`
- `settings.js` ↔ `erp-payment-import.js`, `billing.js`
- `resultados.js` ↔ `period.js`
- `cadastro.js` e `backoffice.js` ↔ `company.js`
- `src/contracts/llm-response.js` é porte de `analyze-document`
- `src/domain/cashflow.js` só lê colunas já gravadas por `supabase/functions/_shared/cashflow-classification.ts`. O comentário dos dois arquivos proíbe uma segunda implementação da regra.

### O que pode permanecer intacto

- HTML, `style.css`, Chart.js, SheetJS e o widget Pluggy, enquanto o contrato de dados que a tela consome não mudar.
- Cálculo de apresentação que já está em `src/domain/` (paginação, layout, rótulos, agregação do fluxo a partir de colunas persistidas), se a API devolver as mesmas linhas.
- Páginas legais.
- A publicação estática. O frontend já é independente no deploy.

O que não permanece se a meta for “o browser não fala com o banco”: `supabase-client.js` e todas as chamadas `.from`, `.rpc`, `.storage` e `.functions`.

---

## 3. Backend

Não há Server Actions, loaders nem middleware de aplicação. O equivalente é:

- verificação de JWT na borda (`verify_jwt` em `supabase/config.toml`);
- checagem manual de usuário dentro da função;
- RLS no Postgres.

`match-erp-payments` está em `supabase/deployed-functions.txt` e não tem bloco em `config.toml`. Hipótese, não fato verificado neste repositório: o padrão do CLI é `verify_jwt = true`.

### Auth, usuários e organizações

| Função | Arquivo | Auth | O que faz |
|---|---|---|---|
| `signup` | `supabase/functions/signup/index.ts` | `verify_jwt = false` | Ações `plans`, `start`, `verify`, `checkout`, `status`. Grava `signup_requests`. Não cria acesso sozinha |
| `invite-user` | `supabase/functions/invite-user/index.ts` | JWT | Convite; grava `pending_invites` |
| `user-access-links` | `supabase/functions/user-access-links/index.ts` | JWT | `status`, `resend_confirmation`, `copy_confirmation_link`, `send_password_reset`, `copy_password_reset_link` |
| `delete-user` | `supabase/functions/delete-user/index.ts` | JWT | Apaga perfil e usuário |
| `delete-organization` | `supabase/functions/delete-organization/index.ts` | JWT | Apaga organização |
| `impersonate-user` | `supabase/functions/impersonate-user/index.ts` | JWT, só `is_profix_admin` | Magic link para entrar como outro usuário; grava `logs` |

Regras de sessão no cliente, que não são barreira de segurança: `requireOrgSession` e `requireAdminSession` em `platform.js`. O contrato testado está em `src/contracts/session.js`.

Papéis vistos no SQL e no cliente:

- `profiles.role` com `Admin` e `Financeiro`;
- `profiles.permissions`: `dashboard`, `documentos`, `configuracoes`, `chat`, `conhecimento`, `resultados`;
- `profiles.is_profix_admin`.

Helpers: `current_org_id()`, `is_profix_admin()`, `can_access_company()`, `has_unrestricted_company_access()`, `can_access_item_company()`, `is_valid_cnpj()`.

O trigger `handle_new_user` liga `auth.users` a `profiles`. A migration `supabase/migrations/20260705000001_close_signup_privilege_escalation.sql` existe porque metadados de cadastro já permitiram escalar privilégio. Qualquer reimplementação de signup precisa tratar isso como requisito.

### Open Finance (Pluggy)

| Função | Arquivo | Quem chama |
|---|---|---|
| `pluggy-connect-token` | `supabase/functions/pluggy-connect-token/index.ts` | `settings.js` |
| `pluggy-sync-item` | `supabase/functions/pluggy-sync-item/index.ts` | `settings.js` e `sync-integrations` |
| `pluggy-disconnect-item` | `supabase/functions/pluggy-disconnect-item/index.ts` | `settings.js` |
| `pluggy-webhook` | `supabase/functions/pluggy-webhook/index.ts` (~1.035 linhas) | Pluggy, `verify_jwt = false`, header `x-pluggy-webhook-secret` |
| `sync-integrations` | `supabase/functions/sync-integrations/index.ts` | `settings.js`; também previsto para cron |

Cliente HTTP da Pluggy repetido dentro de sync, disconnect e webhook. Não há um único módulo de cliente. Segredos: `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`. `pluggy-connect-token` também lê cofre via RPC `get_pluggy_vault_secret`.

### Classificação, caixa e ERP

| Função | Arquivo | Papel |
|---|---|---|
| `classify-transactions` | `supabase/functions/classify-transactions/index.ts` | Lote de 100; IA em blocos de 40; modelo `claude-sonnet-5`; ações `classify` e `cancel` |
| `correct-transaction-classification` | `supabase/functions/correct-transaction-classification/index.ts` | Correção manual |
| `group-transactions` | `supabase/functions/group-transactions/index.ts` | `group` / `ungroup` |
| `match-erp-payments` | `supabase/functions/match-erp-payments/index.ts` | Três níveis de casamento; persiste com RPC `apply_erp_matches` |
| `scheduled-refresh` | `supabase/functions/scheduled-refresh/index.ts` | Varre organizações, chama classificação e `apply_cashflow_classification`. Orçamento de 120 s por causa do limite de ~150 s da Edge Function |

Regras puras:

- `supabase/functions/_shared/cashflow-classification.ts` (~624 linhas)
- `supabase/functions/_shared/nature-clustering.ts`
- `supabase/functions/_shared/erp-payment-match.ts`
- `src/domain/erp-payment-import.js`: leitura da planilha, executada no browser e espelhada em `settings.js`. A gravação de `erp_payment_titles` é `.upsert` direto do browser, não da função.

`classification_jobs` é tabela de controle de cursor, não fila de mensagens.

### Documentos, resultados e chat

| Função | Arquivo | Integração |
|---|---|---|
| `analyze-document` | `supabase/functions/analyze-document/index.ts` | Anthropic; em seguida dispara `classify-document` |
| `classify-document` | `supabase/functions/classify-document/index.ts` | Anthropic; usa `_shared/financial-schema.ts` |
| `project-financial` | `supabase/functions/project-financial/index.ts` | Anthropic; chamado por `resultados.js` |
| `cfo-chat` | `supabase/functions/cfo-chat/index.ts` | Anthropic; lê `agent_configs`; chamado por `chat-widget.js` |

O browser faz upload no Storage e só então chama a função (`documents.js`). O acompanhamento é `setInterval` de 5 s, não WebSocket. `cadastro.js` também faz polling de 5 s.

### Cobrança

| Função | Arquivo | Auth |
|---|---|---|
| `billing` | `supabase/functions/billing/index.ts` | JWT. Ações `summary`, `payment-link`, `change-plan`, `start-card`, `cancel`. Não grava assinatura; quem muda estado é o webhook |
| `asaas-webhook` | `supabase/functions/asaas-webhook/index.ts` | Sem JWT; header `asaas-access-token`. Ledger em `asaas_webhook_events`; provisiona com `provision_org_from_signup` |

Cliente único: `supabase/functions/_shared/asaas.ts`. Sandbox é o padrão se `ASAAS_ENV` não for `production`. Cartão não passa pelo portal: a tela recebe a URL hospedada do Asaas. E-mail de verificação do cadastro: `supabase/functions/_shared/email.ts` e `supabase/functions/_shared/signup-return.ts`. Há também `supabase/functions/_shared/card-reference.ts` e `access-link.ts`.

### Middlewares

Não há pipeline único. Cada função repete CORS (`Access-Control-Allow-Origin: *`), leitura do header `authorization` e criação de dois clientes Supabase: anon com o JWT do usuário e service role, que ignora RLS. A autorização fina está espalhada em `if` dentro de cada função e nas policies SQL.

### WebSockets, filas e tarefas

Fato: nenhum script de aplicação abre canal Realtime nem `WebSocket`. A biblioteca em `vendor/supabase.umd.js` contém o transporte, e as páginas não o usam.

Tarefas em segundo plano:

- Job versionado `dashboard-refresh-hourly` → `trigger_scheduled_refresh()` → HTTP para `scheduled-refresh` com `x-cron-secret` (`supabase/migrations/20260727000004_align_scheduled_refresh_auth.sql`).
- Comentários citam o job `cfo4u-sync-integrations-hourly-weekdays`. Esse `cron.schedule` não está nas migrations. A criação desse cron não é reproduzível só com o SQL versionado. Confirmar no `cron.job` de produção antes de desligar o Supabase.

Não há Redis, SQS nem worker próprio.

### Validações

- Browser e `src/domain`: CNPJ, período, plano, link de acesso, planilha ERP.
- Banco: `is_valid_cnpj`, profundidade de `cluster_categories`, constraints e RLS.
- Contratos: `src/contracts/`.
- Funções: checagem manual de body. Não há schema único tipo Zod/OpenAPI.

Funções publicadas, conforme `supabase/deployed-functions.txt`:

`analyze-document`, `cfo-chat`, `classify-document`, `classify-transactions`, `correct-transaction-classification`, `delete-organization`, `delete-user`, `group-transactions`, `impersonate-user`, `invite-user`, `project-financial`, `scheduled-refresh`, `user-access-links`, `asaas-webhook`, `billing`, `signup`, `match-erp-payments`, `pluggy-connect-token`, `pluggy-sync-item`, `pluggy-disconnect-item`, `pluggy-webhook`, `sync-integrations`.

---

## 4. Banco de dados

### Banco e acesso

Postgres 17 no Supabase. Não há Prisma, Drizzle nem SQLAlchemy. O cliente é PostgREST. Funções usam `@supabase/supabase-js` com a service role. Há SQL de negócio em funções `security definer`.

### Modelos

Tabelas criadas nas migrations e no baseline:

- Identidade: `organizations`, `profiles`, `pending_invites`, `logs`
- Empresas: `companies`, `views`, `view_companies`, `profile_companies`
- Open Finance: `integrations`, `integration_sync_runs`, `pluggy_items`, `pluggy_accounts`, `pluggy_transactions`
- Classificação: `nature_position_categories`, `cluster_categories`, `transaction_cluster_rules`, `transaction_classification_corrections`, `classification_jobs`
- ERP: `erp_payment_imports`, `erp_payment_titles`, `erp_payment_matches`
- Documentos: `documents`, `document_analyses`, `document_classifications`, `document_type_agents`, `financial_schema_nodes`, `financial_projections`
- Conteúdo: `knowledge_items`, `agent_configs`
- Cobrança: `billing_plans`, `billing_settings`, `org_subscriptions`, `org_invoices`, `signup_requests`, `asaas_webhook_events`

Colunas relevantes adicionadas depois, não tabelas novas: `organizations.dashboard_layout`, `organizations.cash_view_enabled`, campos de caixa e contraparte em `pluggy_transactions`, `deleted_at`.

`pluggy_items` ainda tem colunas legadas `organization_id` e `item_id`, duplicando `org_id` e `pluggy_item_id`. O baseline manda conferir uso antes de removê-las.

### Relacionamentos principais

- `profiles.id` = `auth.users.id`; `profiles.org_id` → `organizations`
- `companies.org_id` → organização; `pluggy_items.company_id` → empresa
- `view_companies` liga visão e empresa; `profile_companies` restringe o que o usuário vê
- `pluggy_accounts` e `pluggy_transactions` ligam-se ao item Pluggy por `pluggy_item_id` e à organização por `org_id`
- `erp_payment_titles.matched_transaction_id` aponta para a transação casada
- `document_analyses` e `document_classifications` apontam para `documents`
- `org_subscriptions.org_id` e `org_invoices` formam o faturamento
- Regras de cluster apontam para `cluster_categories`

O desenho multi-CNPJ está em `docs/plans/0001-multi-cnpj-por-organizacao.md` e na migration `supabase/migrations/20260827000002_companies_and_views.sql`. A permissão por empresa vale no banco, não só na tela.

### Onde as consultas rodam

- Navegador: a maior parte das leituras do painel e quase todo o CRUD de configuração.
- Edge Functions com service role: sync Pluggy, classificação, webhooks, cobrança, convites, análises.
- SQL: `apply_cashflow_classification`, `apply_erp_matches`, `provision_org_from_signup`, `seed_org_defaults`, `get_default_*`.

Há consulta de banco misturada com tela. Isso é o desenho atual. A RLS é a fronteira. Exemplo: `openfinance-dashboard.js` lê `pluggy_transactions` e agrega no cliente; `settings.js` faz upsert de títulos do ERP.

### O banco pode ser preservado

Sim. FastAPI pode conectar no mesmo Postgres e manter tabelas, dados, funções SQL e migrations já aplicadas.

Condições que não são automáticas:

- `auth.uid()` e as policies dependem do JWT do GoTrue. Uma conexão com usuário dono do schema ignora RLS. Para preservar a autorização sem reescrevê-la, a API precisa abrir a sessão como role `authenticated` e preencher o claim que `auth.uid()` lê. Isso é desenho novo; o repositório não faz isso.
- `handle_new_user` depende de `auth.users`. Trocar o provedor de identidade exige reimplementar o trigger ou substituí-lo.
- `pg_cron`, `pg_net` e Vault são recursos do Supabase. O schema de negócio sobrevive fora deles; o agendamento não, a menos que o cron continue apontando para a API nova ou seja refeito com um worker.
- Storage de documentos é do Supabase, não uma tabela. Os arquivos precisam de um destino (o bucket atual ou outro) e as policies de `supabase/migrations/20260619000001_document_analyses.sql` precisam de equivalente.

Recomendação prática: manter este Postgres e estas migrations como fonte do schema. Não gerar outro modelo com ORM por cima. Alembic só entraria para mudanças posteriores à migração.

---

## 5. Acoplamento entre frontend e backend

| Problema | Onde | Dificuldade |
|---|---|---|
| O contrato do produto é o schema. A tela seleciona colunas e grava linhas | `settings.js`, `backoffice.js`, `documents.js`, `openfinance-dashboard.js`, `platform.js`, `resultados.js`, `cashflow-view.js` | **ALTA** |
| Autorização é RLS + `auth.uid()`, invisível para quem só lê o JS | `supabase/migrations/*.sql`, helpers no baseline | **ALTA** |
| Service role nas funções ignora RLS; a checagem é manual e desigual entre funções | todos os `index.ts` de `supabase/functions/` | **ALTA** |
| Sessão, convite, reset e impersonação são APIs do GoTrue | `script.js`, `invite-user`, `user-access-links`, `impersonate-user`, trigger `handle_new_user` | **ALTA** |
| Regra de caixa existe só no servidor e a tela depende das colunas persistidas | `_shared/cashflow-classification.ts`, `src/domain/cashflow.js` | **ALTA** |
| A mesma regra de apresentação existe duas vezes, sem import | raiz `*.js` e `src/domain/*` | **ALTA** |
| Sync Pluggy duplicado entre webhook e sync-item | `pluggy-webhook/index.ts`, `pluggy-sync-item/index.ts` | **ALTA** |
| Agregação do painel e do fluxo de caixa roda no browser sobre os lançamentos | `openfinance-dashboard.js`, `cashflow-view.js` | **ALTA** |
| Planilha ERP é interpretada no browser e gravada direto em `erp_payment_titles` | `settings.js`, `src/domain/erp-payment-import.js` | **MÉDIA** |
| Upload e análise são dois sistemas: Storage e função | `documents.js`, `analyze-document` | **MÉDIA** |
| Jobs vivem no banco (`pg_cron`, `classification_jobs`) e chamam HTTP com segredo | migrations `20260727000001` e `20260727000004` | **MÉDIA** |
| CORS `*` e JWT no header, sem cookie de API | todas as funções | **MÉDIA** |
| `match-erp-payments` publicada sem bloco `verify_jwt` no toml | `config.toml`, `deployed-functions.txt` | **MÉDIA** |
| Cron de sync citado e não versionado | comentários em `scheduled-refresh` e na migration horária | **MÉDIA** |
| HTML, CSS, Chart.js e páginas legais não conhecem tabela | `style.css`, `termos.html`, `privacidade.html` | **BAIXA** |
| Módulos `src/domain` e `src/contracts` já são funções puras testáveis | `src/`, `tests/domain/` | **BAIXA** no reaproveitamento conceitual |
| Não há WebSocket de aplicação para desmontar | páginas; só a lib vendorizada | **BAIXA** |

Recurso preso à plataforma atual, além do Postgres: GoTrue, PostgREST, Storage, Edge Functions com teto de ~150 s, Vault, `pg_net`, `pg_cron`, e o cliente UMD global `window.supabase`. Não há acoplamento a Next.js ou Server Actions porque isso não existe aqui.

---

## 6. Migração para Python + FastAPI

### O que precisa ser reescrito

Todo endpoint HTTP que hoje é Edge Function, mais uma API de leitura e escrita para cada uso de `.from()` que sair do browser. A lógica dentro das funções não se move para Python: ela é portada.

Serviços a reescrever, na ordem do código atual:

1. Identidade e acesso: signup, invite, links, delete user, delete org, impersonate.
2. Pluggy: connect token, sync, disconnect, webhook, orquestração `sync-integrations`.
3. Classificação, correção, agrupamento, casamento ERP, refresh agendado.
4. Documentos: análise, classificação, projeção, chat.
5. Cobrança: `billing` e `asaas-webhook`.
6. CRUD hoje feito pelo browser: empresas, visões, categorias, regras, schema financeiro, integrações, conhecimento, logs, layout, títulos ERP, documentos.

SQL já existente (`apply_cashflow_classification`, `apply_erp_matches`, `is_valid_cnpj`, policies) pode continuar sendo chamado pelo FastAPI. Reimplementar essas funções em Python na primeira entrega cria uma terceira cópia da regra.

### O que se reaproveita conceitualmente

- `src/domain/*` e `tests/domain/*`: especificação executável. Os testes dizem o resultado esperado; o Python precisa produzir o mesmo.
- `src/contracts/*`: formato de sessão, empresa, cobrança e resposta da IA. Vira Pydantic.
- `_shared/cashflow-classification.ts`, `nature-clustering.ts`, `erp-payment-match.ts`, `financial-schema.ts`, `asaas.ts`: algoritmos já isolados.
- Migrations e dados.
- HTML, CSS e o fluxo das telas.
- `supabase/tests/*.sql`: continuam válidos enquanto a RLS continuar valendo.

### Integrações que exigem atenção

- Pluggy: webhook sem JWT, segredo próprio, sync longo, paginação `/v2/transactions`, widget no browser. O webhook e o sync não podem ficar fora do ar durante o corte.
- Anthropic: cinco chamadas (chat, análise, classificação de documento, projeção, classificação de transação). Limite de tempo da função hoje fatia o trabalho; o worker Python precisa do mesmo fatiamento ou de fila.
- Asaas: dois ambientes, webhook com token, provisão de organização, nenhum PAN de cartão no servidor.
- E-mail: Resend, SMTP e os templates do Auth são três caminhos. Convite e reset hoje nascem no GoTrue.
- Vault e `x-cron-secret`: o job horário deixa de achar a função se a URL mudar sem atualizar o Vault.
- Impersonação: é magic link do Auth. Trocar o Auth muda o backoffice.

### Bibliotecas Python equivalentes

| Hoje | Substituição adequada |
|---|---|
| Edge Function Deno | FastAPI + Uvicorn |
| Checagem manual de body | Pydantic v2 |
| supabase-js no servidor | `psycopg` 3 ou asyncpg, chamando o SQL atual. ORM só depois, se a RLS sair |
| JWT GoTrue | PyJWT contra o JWKS do projeto, na fase em que o Auth permanece |
| `fetch` Pluggy / Anthropic / Asaas / Resend | `httpx` |
| SheetJS no browser | pode ficar no browser; se for para o servidor, `openpyxl` |
| denomailer | `aiosmtplib` |
| `pg_cron` + `pg_net` | manter o cron chamando FastAPI, ou APScheduler / arq / Celery |
| Storage | cliente do Storage atual ou S3 compatível |
| Vitest das regras puras | pytest com os mesmos casos, gerados a partir dos testes JS |

Não há fila para substituir. `classification_jobs` continua tabela.

### Endpoints que precisam existir

Hoje eles não existem como API de aplicação. Grupos mínimos, espelhando o uso real:

- `POST /auth/login`, `POST /auth/logout`, `GET /session`
- `POST /signup/{plans|start|verify|checkout|status}`
- `POST /users/invite`, `POST /users/access-links`, `DELETE /users/{id}`, `DELETE /organizations/{id}`, `POST /admin/impersonate`
- `GET/PUT /organizations/current`, empresas, visões, permissões por empresa
- `GET /dashboard/transactions`, contas, itens, sync runs, posição, fluxo de caixa
- `POST /classification/run|cancel`, `POST /classification/corrections`, `POST /transactions/groups`
- `POST /erp/imports`, `POST /erp/match`
- `POST /integrations/pluggy/connect-token|sync|disconnect`, `POST /webhooks/pluggy`
- `POST /documents`, `POST /documents/{id}/analyze|classify`, `GET /documents`
- `POST /projections`, `POST /chat`
- `GET/POST /billing/*`, `POST /webhooks/asaas`
- `GET /knowledge`, `GET /logs`
- `POST /jobs/scheduled-refresh` protegido pelo segredo de cron

Enquanto o painel agregar no cliente, os GET de transação precisam devolver as mesmas colunas que `openfinance-dashboard.js` e `cashflow-view.js` leem, com paginação. O PostgREST hoje limita `max_rows = 1000` (`config.toml`). A tela já pagina de 50 em 50 e também faz leituras em range.

### Mudanças no frontend

- Trocar `supabase-client.js` por um cliente `fetch` com o JWT ou cookie.
- Remover `vendor/supabase.umd.js` quando não houver chamada Supabase.
- Reapontar as ~126 consultas e todas as `invoke`.
- Upload passa a ir para a API, ou continua no Storage com URL assinada emitida pela API.
- Polling de 5 s pode permanecer. WebSocket novo só se a meta for push; o comportamento atual não depende disso.
- Manter os arquivos HTML. Introduzir bundler é opcional e aumenta o escopo.
- O widget Pluggy continua no browser; só o connect token muda de origem.

### Como preservar autenticação, sessão e permissão

Fase que menos muda comportamento:

1. O GoTrue continua emitindo o JWT.
2. O FastAPI valida a assinatura.
3. Cada request de dados abre transação com role `authenticated` e o `sub` do token, de forma que `current_org_id()`, `is_profix_admin()` e as policies atuais continuem sendo a autorização.
4. A service role fica restrita a webhook, cron e sync, como hoje, com as mesmas checagens explícitas.
5. Login, refresh, convite e reset continuam no Auth até uma fase posterior.

Reescrever permissão só em Python, com conexão privilegiada, obriga a portar todas as policies antes de desligar o PostgREST. Esse é o maior risco de vazamento entre organizações. O histórico em `supabase/migrations/20260705000001_close_signup_privilege_escalation.sql` mostra que esse vazamento já aconteceu uma vez.

Impersonação, se o Auth for mantido, continua sendo magic link. Se o Auth for substituído, vira um token de suporte com auditoria em `logs`, com o mesmo recorte de `is_profix_admin`.

---

## 7. Arquitetura recomendada

Duas aplicações, um Postgres existente. O frontend não recebe a service role.

```text
/frontend
  index.html
  admin-login.html
  cadastro.html
  app-shell.html
  dashboard.html
  resultados.html
  documents.html
  knowledge.html
  logs.html
  settings.html
  backoffice.html
  termos.html
  privacidade.html
  style.css
  js/
    api-client.js          # único lugar que conhece a URL da API
    session.js
    platform.js
    openfinance-dashboard.js
    cashflow-view.js
    settings.js
    documents.js
    resultados.js
    backoffice.js
    cadastro.js
    chat-widget.js
    knowledge.js
    logs.js
    xlsx-writer.js
  vendor/                  # chart, xlsx; supabase sai quando a troca acabar
  src/domain/              # regras de apresentação, até serem portadas ou bundladas
  src/contracts/

/backend
  app/
    main.py
    api/
      auth.py
      signup.py
      users.py
      organizations.py
      companies.py
      dashboard.py
      cashflow.py
      classification.py
      erp.py
      documents.py
      projections.py
      chat.py
      billing.py
      knowledge.py
      logs.py
      jobs.py
    webhooks/
      pluggy.py
      asaas.py
    domain/                # porte de _shared e de src/domain
    integrations/
      pluggy.py
      anthropic.py
      asaas.py
      email.py
      storage.py
    db/
      session.py           # conexão que respeita RLS
      sql/                 # as migrations atuais, não um schema novo
    workers/
      scheduled_refresh.py
  tests/
    domain/                # paridade com tests/domain
    api/
  pyproject.toml
```

O navegador chama só `/backend`. Webhook da Pluggy e do Asaas também. O cron chama `POST /jobs/scheduled-refresh`.

O domínio de apresentação pode ficar no frontend na primeira entrega, desde que a API devolva a linha já classificada. A regra que decide se o dinheiro conta fica só no backend, como `cashflow-classification.ts` já exige.

---

## 8. Complexidade e estimativa

Premissas:

- um desenvolvedor sênior que já conhece este domínio;
- Postgres e dados permanecem;
- GoTrue permanece na primeira fase;
- HTML permanece;
- estimativa é implementação mais teste de paridade, não redesenho visual.

Incerteza alta no painel (volume de consultas e paridade numérica) e na RLS. Não inclui cortar o projeto Supabase de produção nem reescrever o widget Pluggy.

Horas são de desenvolvimento focado, não calendário. Intervalo total: **1.050 a 1.550 horas**.

| Módulo | Arquivos envolvidos | Dependências | Dificuldade | Riscos | Estimativa |
|---|---|---|---|---|---|
| Sessão e ponte de JWT, com RLS ainda ativa | `supabase-client.js`, `platform.js`, `script.js`, `src/contracts/session.js`, baseline SQL | GoTrue, `auth.uid()` | Alta | Conexão privilegiada furar a policy; refresh de sessão | 80–120 h |
| Empresas, visões e permissão por CNPJ | `platform.js`, `settings.js`, `backoffice.js`, `src/domain/view.js`, `company.js`, migration `20260827000002` | RLS `can_access_company` | Alta | Usuário ver lançamento de outra empresa | 70–110 h |
| Leitura do painel e paginação | `openfinance-dashboard.js`, `src/domain/cashflow.js`, `pagination.js`, `bank-position.js` | Colunas persistidas de caixa | Alta | Totais diferentes dos atuais; timeout com histórico grande | 120–180 h |
| Aba fluxo de caixa | `cashflow-view.js`, `src/domain/cashflow-view.js`, migration `20261019120000` | ERP casado, contraparte | Alta | Saldo não fechar com “Transferências e outros” | 60–90 h |
| Classificação, correção, grupos, job horário | `classify-transactions`, `correct-transaction-classification`, `group-transactions`, `scheduled-refresh`, `_shared/cashflow-classification.ts`, `_shared/nature-clustering.ts` | Anthropic, `pg_cron`, teto de tempo | Alta | Duas regras de caixa ao mesmo tempo; lote interrompido | 120–160 h |
| ERP: parse, gravação e casamento | `settings.js`, `src/domain/erp-payment-import.js`, `match-erp-payments`, `_shared/erp-payment-match.ts`, migration `20261015150000` | SheetJS, RPC `apply_erp_matches` | Alta | Casamento em lote alterar natureza já corrigida à mão | 70–100 h |
| Pluggy: token, sync, webhook, disconnect | `pluggy-*`, `sync-integrations`, `settings.js` | API Pluggy, segredo de webhook, cron não versionado | Alta | Webhook duplicado com sync; item órfão | 110–150 h |
| Documentos, Storage, análise e classificação | `documents.js`, `analyze-document`, `classify-document`, `_shared/financial-schema.ts` | Storage, Anthropic | Média | Arquivo órfão; análise sem o JWT do chamador | 80–110 h |
| Resultados e projeção | `resultados.js`, `project-financial`, `src/domain/period.js` | Documentos classificados | Média | Período divergente do que a IA recebeu | 40–60 h |
| Chat CFO | `chat-widget.js`, `cfo-chat` | `agent_configs`, Anthropic | Média | Prompt com dado de outra organização | 30–40 h |
| Cadastro, cobrança, webhook Asaas, e-mail | `cadastro.js`, `billing`, `asaas-webhook`, `_shared/asaas.ts`, `_shared/email.ts`, migrations de faturamento | Asaas sandbox/produção, Resend/SMTP | Alta | Cobrança no ambiente errado; provisão duplicada | 90–130 h |
| Convite, links, exclusão, impersonação, backoffice | `backoffice.js`, `invite-user`, `user-access-links`, `delete-*`, `impersonate-user` | Admin API do Auth | Alta | Escalada de privilégio no cadastro; impersonação sem auditoria | 70–100 h |
| Configuração de categorias, schema, conhecimento, logs | `settings.js`, `knowledge.js`, `logs.js` | RPCs `get_default_*` | Média | CRUD direto deixar de respeitar papel Financeiro/Admin | 50–70 h |
| Cliente HTTP no frontend, no lugar do supabase-js | todos os `*.js` de tela | API estável | Alta | Troca big-bang quebrar todas as telas | 120–160 h |
| Paridade de testes e operação (cron, segredos, rollback) | `tests/`, `e2e/`, workflows, migrations de cron | Ambiente com dados reais anonimizados | Média | E2E hoje já é `continue-on-error` no CI | 80–120 h |

---

## 9. Estratégia de migração

Corte por página, com o Supabase ainda no ar. O portal estático e as funções atuais continuam servindo o que ainda não foi movido.

### Ordem

1. **Contrato e harness.** Inventariar as queries de uma organização real (sem copiar segredo) e gravar respostas esperadas do painel, do fluxo de caixa e de um casamento ERP. Os testes em `tests/domain/` são o oráculo das regras puras.
2. **FastAPI com o JWT atual e RLS ativa.** Só `GET /session`. Nenhuma tela muda.
3. **Leituras pequenas.** Tutorial (`knowledge.js`) e logs (`logs.js`). São poucas queries e servem para provar auth, org e CORS.
4. **Cadastros de configuração** em `settings.js`: categorias, regras, empresas e visões. Escritas ainda passam pela mesma RLS.
5. **Documentos.** Upload, análise e o polling. A função Deno pode continuar sendo chamada pela API até o porte da Anthropic ficar pronto.
6. **Painel e fluxo de caixa em modo somente leitura.** Maior risco numérico. Comparar totais com a tela antiga na mesma organização antes de trocar o script.
7. **Classificação e ERP.** Portar `_shared` com os testes existentes como especificação. Manter `apply_cashflow_classification` e `apply_erp_matches` no Postgres.
8. **Pluggy.** Primeiro sync manual, depois disconnect, por último o webhook. Durante a transição, só um dos dois lados processa o mesmo `pluggy_item_id`.
9. **Cobrança e cadastro.** Webhook Asaas por último entre as integrações de dinheiro. Sandbox primeiro; produção com `ASAAS_ENV` explícito.
10. **Cron.** Apontar `trigger_scheduled_refresh` para a URL nova. Confirmar no banco de produção o job `cfo4u-sync-integrations-hourly-weekdays`, que não está nas migrations.
11. **Desligar o PostgREST para o browser** só quando nenhuma página chamar `supabaseClient.from`. Auth e Storage podem ficar mais uma fase.

### O que continua funcionando no meio do caminho

- Páginas ainda não migradas seguem com `supabase-client.js`.
- Edge Functions já migradas podem permanecer publicadas e sem tráfego.
- O Postgres não é copiado. Não há migração de dados.
- HTML, CSS e gráficos não mudam de framework.
- Jobs atuais seguem até o passo 10.

### Dependências entre etapas

- Nada de escrita privilegiada antes da ponte de RLS do passo 2.
- Painel depende das colunas que classificação e ERP gravam. Não portar a tela sem essas colunas estáveis.
- Análise de documento depende do arquivo já estar no Storage.
- Provisionamento de organização depende do webhook Asaas e de `provision_org_from_signup`.
- Impersonação depende do Auth continuar emitindo sessão.

### Validação

- Regras puras: pytest com os mesmos casos de `tests/domain/` e `tests/contracts/`.
- SQL: manter `supabase/tests/`.
- API: para cada grupo, comparar JSON da API nova com o JSON que o PostgREST devolve hoje, mesma sessão e mesma organização.
- Números: saldo, entradas, saídas e “Transferências e outros” de um período conhecido.
- Playwright atual (`e2e/`) contra o frontend apontando para a API.
- Webhooks: reenvio de um evento já gravado em `asaas_webhook_events` e de um evento Pluggy de teste, verificando idempotência.

### Rollback

Cada página escolhe a base da API por configuração (`supabase` ou `fastapi`). Rollback é voltar essa página para o cliente Supabase. O banco não muda de forma destrutiva nessa estratégia, então restore não é o plano principal.

Rollback de webhook é recolocar a URL antiga na Pluggy e no Asaas. Rollback de cron é a função `trigger_scheduled_refresh` voltar a chamar a Edge Function. As duas URLs precisam coexistir até o fim da comparação numérica.

Não apagar funções nem policies na mesma entrega em que o frontend muda. O código antigo é o plano de volta.
