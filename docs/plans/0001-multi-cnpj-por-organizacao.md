# Plano — Visões por CNPJ dentro da organização

**Status:** as cinco fatias entregues em `claude/multi-cnpj-views`, prontas
para revisão. Nenhuma migration foi aplicada em produção — elas rodam quando o
branch for para `main`.
**Fase:** 1 de 4 (plano e impacto).

---

## 1. O que estamos construindo

Uma organização pode ter contas bancárias de mais de um CNPJ. **Isso já
acontece hoje e está correto** — nunca foi especificado que organização
equivale a um CNPJ, e a apuração contábil sobre o conjunto foi analisada e
aprovada.

O que falta é **visualização**:

1. Saber a qual CNPJ cada conta e cada documento pertence.
2. Poder montar **visões** — recortes nomeados de um ou mais CNPJs. Uma
   organização com três empresas pode ter uma visão de uma só, outra de duas,
   outra das três.
3. Deixar visível na tela quando há mais de um CNPJ envolvido, o que hoje não
   aparece em lugar nenhum.

> **Correção de premissa.** A versão anterior deste plano tratava a situação da
> Timbre — dois CNPJs somados numa organização — como defeito a corrigir, e
> previa eliminação automática das transferências entre eles. Isso estava
> errado: a lógica contábil atual foi validada e não deve mudar. O que se
> constrói aqui é recorte e rotulagem, não correção.

### O que explicitamente NÃO muda

- **A classificação de fluxo de caixa continua exatamente como está.**
  `cashflow-classification.ts` não é tocado.
- **Nenhuma transação é reprocessada.**
- **Os números que a Timbre vê hoje continuam idênticos** — a visão padrão da
  organização é o conjunto de todas as suas empresas, que é literalmente
  o recorte de hoje.
- Não há eliminação automática de transferências entre empresas do grupo.

Isso elimina do escopo a parte mais arriscada do plano anterior.

---

## 2. A decisão de modelagem

**Empresa é uma dimensão dentro da organização; visão é um recorte sobre
essa dimensão.**

`org_id` continua sendo a fronteira de segurança que a RLS aplica via
`current_org_id()`. A empresa identifica de quem é cada conta; a visão define
quais empresas entram no cálculo da tela.

Transformar cada CNPJ numa organização com um “grupo” acima foi descartado:
mudaria o significado de `current_org_id()`, base de todas as policies do
banco, para entregar uma tela.

---

## 3. Modelo de dados

### Tabelas novas

```
companies                       views                    view_companies
  id         uuid pk              id       uuid pk         view_id    uuid → views
  org_id     uuid → organizations org_id   uuid → orgs     company_id uuid → companies
  name       text                 name     text            pk (view_id, company_id)
  cnpj       text  (14 dígitos)   is_default boolean
  is_active  boolean              created_by uuid
  unique (org_id, cnpj)           unique (org_id, name)
  unique (org_id, id)
```

`unique (org_id, id)` em `companies` existe para permitir a chave estrangeira
composta da seção 5.

### Onde o vínculo é gravado — e onde é derivado

| Tabela | Ganha `company_id`? | Quem grava |
|---|---|---|
| `pluggy_items` | **sim** | `settings.js`, no `onSuccess` do Pluggy Connect |
| `documents` | **sim** | `documents.js`, no upload do balancete |
| `pluggy_accounts` | não — derivado | sincronização server-side |
| `pluggy_transactions` | não — derivado | sincronização server-side |

A empresa de uma transação vem de
`pluggy_transactions.pluggy_item_id → pluggy_items.company_id`, preenchido em
100% das 21.294 linhas.

**Isso mantém as quatro Edge Functions da Pluggy fora do escopo.** Elas não têm
código-fonte neste repositório;
denormalizar exigiria alterar código que não controlamos.

### De onde vem o CNPJ de cada conta

`pluggy_accounts.raw.taxNumber` traz o CNPJ do titular, preenchido em 11 das 13
contas. O vínculo conexão→empresa é **sugerido automaticamente** e apenas
revisado. As duas contas sem o campo são cartões de crédito, que herdam a
empresa da conexão.

### O que continua no nível da organização

`financial_schema_nodes`, `cluster_categories`, `nature_position_categories`,
`agent_configs`, `knowledge_items`, `logs`, `profiles`. Plano de contas e
taxonomias precisam ser comuns para que os recortes sejam comparáveis.

---

## 4. Como a visão funciona

Uma visão é um conjunto de empresas. A tela filtra as transações e documentos
cujas empresas estão nesse conjunto, e agrega normalmente.

```
Visão “TBRH”            → {04.159.780/0001-78}
Visão “Timbre Tec.”     → {01.315.540/0001-27}
Visão “Grupo” (padrão)  → {ambas}   ← idêntica ao que a tela mostra hoje
```

Como não há eliminação, as visões são **aditivas**: a soma dos recortes
individuais é igual ao recorte do conjunto. É uma propriedade útil — permite
conferir uma visão contra as outras — e vem de graça justamente por não
eliminar nada.

### Migração sem mudança de número

A organização nasce com uma visão padrão contendo **todas** as
suas empresas. Para a Timbre isso é `{TBRH, 01.315.540}`, que produz
exatamente os mesmos totais de hoje. A feature entra invisível e o usuário
passa a poder criar recortes quando quiser.

---

## 5. Segurança

### Cadastro de empresa é exclusivo do backoffice

```sql
create policy "org members can view companies" on companies
  for select using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_company(id)
  );

create policy "profix admin manage companies" on companies
  for all using (public.is_profix_admin()) with check (public.is_profix_admin());
```

O CRUD fica em `backoffice.js`. O usuário da organização escolhe entre as
empresas já cadastradas ao conectar um banco ou enviar balancete — não cria
CNPJ.

### Acesso por empresa

Admin da organização e admin ProFix veem todas. Os demais podem ser limitados
via `profile_companies`; **usuário sem nenhuma linha vê todas**, o que mantém
os 22 usuários atuais funcionando sem cadastro nenhum.

Isso é controle de acesso, não filtro de tela: sem servidor de aplicação, quem
aplica é a RLS.
Cinco policies ganham o predicado de empresa. O custo foi medido na maior
organização — **27 ms** sobre 20.438 transações, usando o índice único
`(org_id, pluggy_item_id)` que já existe.

### Uma trava que o banco dá de graça

```sql
alter table pluggy_items
  add constraint pluggy_items_company_fk
  foreign key (org_id, company_id) references companies (org_id, id);
```

Torna **impossível** vincular uma conexão a uma empresa de fora da organização — o
erro mais grave que essa mudança poderia cometer.

---

## 6. Tornar visível que há mais de um CNPJ

Hoje nada na tela indica que a Timbre opera dois CNPJs. A rotulagem resolve
isso **sem tocar na classificação**.

`counterparty_document` já está persistido na linha e preenchido em 98,1% das
transações da Timbre. No momento de renderizar:

| Situação | Rótulo |
|---|---|
| Contraparte é a **mesma** empresa da conta | Transferência entre contas da mesma empresa |
| Contraparte é **outra empresa da organização** | **Transferência entre empresas do grupo** |
| Contraparte é externa | rótulo atual |

É derivação em tempo de renderização, a partir de dado que já existe. Não há
coluna nova, não há reprocessamento, e `cashflow_ignore` não muda para
nenhuma linha. O que muda é só o que o usuário lê.

Na Timbre isso torna visíveis 12 transações somando R$ 260.260,63 que hoje
aparecem como movimento comum.

---

## 7. Arquivos afetados

### Banco — 5 migrations

`companies` com RLS · `views` + `view_companies` com RLS · `company_id` em
`pluggy_items` e `documents` com FK composta · backfill via `taxNumber` ·
`profile_companies` + `can_access_company()`.

**Nenhuma migration toca `pluggy_transactions`.**

### Lógica de domínio — nova, testável

| Arquivo | Responsabilidade |
|---|---|
| `src/domain/company.js` | Normalização e validação de CNPJ (dígito verificador) |
| `src/contracts/company.js` | Validador de fronteira de `companies` e `views` |
| `src/domain/view.js` | Recorte ativo, empresas que o compõem, visão padrão |
| `src/domain/intragroup.js` | Rotulagem: contraparte é empresa do grupo? |
| `src/domain/period.js` | **Alterar** — `checkPeriodIssues` agrupa por empresa |

### Frontend

| Arquivo | Alteração | Tamanho |
|---|---|---|
| `platform.js` | Seletor de visão na sidebar, `getActiveView()` — definido uma vez só | médio |
| `app-shell.html` | Propaga `?view=` para o iframe | pequeno |
| `openfinance-dashboard.js` | Filtro pela visão ativa na agregação; rótulo intragrupo | **grande** |
| `backoffice.js` | CRUD de empresas (exclusivo ProFix) | grande |
| `settings.js` | Gestão de visões + vincular conexão a empresa | médio |
| `resultados.js` | DRE/Balanço/DFC pelo recorte da visão | médio |
| `documents.js` | Seletor de empresa no upload | pequeno |

### Edge Functions

**Nenhuma.** `cashflow-classification.ts`, `classify-transactions` e
`project-financial` continuam como estão.

---

## 8. Entrega em fatias

Cada fatia é mergeável sozinha. Nenhuma altera número existente.

**Fatia 1 — Fundação. ✅ entregue.** `companies`, RLS, `company_id` nas duas tabelas com FK
composta, backfill sugerido por `taxNumber`, `profile_companies` e
`can_access_company()`. Invisível ao usuário.

**Fatia 2 — Cadastro e vínculo. ✅ entregue.** CRUD de empresas no backoffice; revisão do
vínculo sugerido de cada conexão e documento.

**Fatia 3 — Visões. ✅ entregue.** `views` e `view_companies`, CRUD, seletor na sidebar,
`?view=` propagado. Visão padrão = todas as empresas = números de hoje.

**Fatia 4 — Recorte nas telas. ✅ entregue.** Dashboard e Resultados passam a respeitar a
visão ativa.

**Fatia 5 — Rotulagem intragrupo. ✅ entregue.** Transferência entre empresas do grupo
ganha rótulo próprio, derivado em renderização.

---

## 9. Decisões tomadas

| # | Pergunta | Decisão |
|---|---|---|
| 1 | Nomenclatura das transferências | “Transferência entre contas da mesma empresa” e “Transferência entre empresas do grupo”. **Rótulo apenas** — `cashflow_ignore` não muda |
| 2 | Permissão por empresa | Admin vê todas; demais podem ser limitados. Exige predicado de empresa na RLS |
| 3 | Consolidado no DRE/Balanço | Sem eliminação contábil; as visões são aditivas |
| 4 | CNPJ | Obrigatório |
| 5 | Migração | Backfill a partir do titular de cada conta (`taxNumber`), sem reprocessar transações |
| 6 | Quem cadastra CNPJ | Exclusivo do backoffice |
| 7 | Comportamento atual | **Preservado.** Sem reprocessamento, sem mudança na classificação |
