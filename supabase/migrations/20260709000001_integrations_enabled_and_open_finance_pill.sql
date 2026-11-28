-- Feature: per-org enable/disable toggle for non-Pluggy integrations
-- (Contabilidade Domínio, ERP, Google Sheets), plus an Open Finance
-- explainer knowledge pill seeded into every organization.

-- `integrations.provider` has been relied on by settings.js since before
-- this migration (isPluggyIntegration() checks it.provider === 'pluggy')
-- but was never added by a tracked migration — only the legacy, untracked
-- 002_content_and_admin.sql referenced it in an INSERT, so it must have
-- been added by hand outside version control. Pin it here so the schema
-- history is self-consistent.
alter table public.integrations add column if not exists provider text;

-- Whether this integration is offered/toggled on for the org at all —
-- distinct from `status` ('conectado'/'desconectado'), which tracks
-- whether an *enabled* integration has actually been connected. Pluggy is
-- always enabled; Contabilidade Domínio/ERP/Google Sheets default to
-- disabled until a Profix admin turns them on for a given organization.
alter table public.integrations add column if not exists enabled boolean not null default true;

-- The ADD COLUMN above defaults every existing row (including the 3
-- non-Pluggy rows hand-seeded for the legacy "Teste" org) to enabled=true.
-- Only Pluggy should stay enabled by default; explicitly turn the others
-- off so "Teste" starts from the same disabled-until-toggled state as
-- every other organization.
update public.integrations
set enabled = false
where name in ('Contabilidade Domínio', 'ERP TOTVS Protheus', 'Google Sheets');

create or replace function public.seed_org_defaults()
returns trigger
language plpgsql security definer set search_path = public
as $$
BEGIN
  INSERT INTO knowledge_items (org_id, title, category, body, created_by_name) VALUES
    (NEW.id,
     'Como ler o Fluxo de Caixa',
     'Treinamento',
     'O fluxo de caixa mostra todas as entradas e saídas de dinheiro da empresa em um período. Entradas positivas (verde) são receitas; saídas negativas (vermelho) são despesas. O saldo acumulado indica a posição de caixa atual da empresa.',
     'Profix'),
    (NEW.id,
     'Entendendo os KPIs Financeiros',
     'Treinamento',
     'Os indicadores financeiros (KPIs) permitem acompanhar a saúde financeira da empresa. Os principais são: Margem Bruta, Margem Líquida, EBITDA, Burn Rate e Runway. Cada um indica um aspecto diferente da performance financeira.',
     'Profix'),
    (NEW.id,
     'Projeção de 13 Semanas',
     'Treinamento',
     'A projeção de 13 semanas é uma ferramenta de gestão de caixa de curto prazo. Ela mapeia todas as entradas e saídas esperadas nas próximas 13 semanas, permitindo antecipar problemas de liquidez e tomar decisões proativas.',
     'Profix'),
    (NEW.id,
     'Como conectar sua conta bancária',
     'FAQ',
     'Acesse Configurações > Integrações e clique em "Conectar conta" no card da Pluggy. Você será direcionado ao ambiente seguro da Pluggy para selecionar seu banco e autenticar. Os dados são sincronizados automaticamente após a conexão.',
     'Profix'),
    (NEW.id,
     'Periodicidade dos relatórios',
     'FAQ',
     'Os relatórios são atualizados diariamente com sincronização automática das contas bancárias conectadas. Para dados mais recentes, use o botão "Sincronizar" na tela de Configurações > Integrações.',
     'Profix'),
    (NEW.id,
     'Confidencialidade dos dados',
     'FAQ',
     'Todos os dados financeiros são armazenados com criptografia em repouso e em trânsito. O acesso é controlado por perfis e permissões definidos pelo administrador da sua organização. A Profix não acessa seus dados sem autorização.',
     'Profix'),
    (NEW.id,
     'O que é Open Finance',
     'FAQ',
     E'Open Finance (antigo Open Banking) é uma iniciativa regulada pelo Banco Central do Brasil que permite compartilhar dados financeiros entre instituições de forma segura e mediante consentimento explícito: você decide quais dados compartilhar, com quem e por quanto tempo, e pode revogar esse acesso a qualquer momento.\n\nNa prática, é isso que permite que a plataforma importe automaticamente extratos, saldos e transações das suas contas bancárias, sem senhas compartilhadas e sem qualquer intervenção manual.\n\nSegurança: todo o fluxo segue os padrões técnicos e regulatórios definidos pelo Banco Central, com dados trafegando de forma criptografada e autenticação feita diretamente com o seu banco — a plataforma nunca vê nem armazena sua senha bancária. A integração é feita através da Pluggy, uma agregadora de Open Finance certificada e regulamentada pelo Banco Central.\n\nSaiba mais nas fontes oficiais:\nBanco Central — Open Finance: https://www.bcb.gov.br/estabilidadefinanceira/openfinance\nPluggy: https://pluggy.ai',
     'Profix');

  INSERT INTO integrations (org_id, name, category, description, status, provider, enabled) VALUES
    (NEW.id,
     'Pluggy — Open Finance',
     'Bancária',
     'Open Finance é uma iniciativa regulada pelo Banco Central do Brasil que permite compartilhar os dados financeiros da sua empresa entre instituições de forma segura e mediante consentimento explícito — você decide o que compartilhar, com quem e por quanto tempo, podendo revogar o acesso quando quiser. É isso que permite importar automaticamente extratos, saldos e transações das contas conectadas, sem senhas compartilhadas: a autenticação acontece direto com o seu banco. A integração é feita através da Pluggy, agregadora de Open Finance certificada e regulamentada pelo Banco Central. Veja a Pílula de Conhecimento "O que é Open Finance" para mais detalhes e links oficiais.',
     'desconectado',
     'pluggy',
     true),
    (NEW.id,
     'Contabilidade Domínio',
     'Contábil',
     'Sincronização de lançamentos contábeis com o sistema Domínio.',
     'desconectado',
     'dominio',
     false),
    (NEW.id,
     'ERP TOTVS Protheus',
     'ERP',
     'Sincronização de fornecedores e tipos de despesa com o ERP TOTVS Protheus.',
     'desconectado',
     'erp',
     false),
    (NEW.id,
     'Google Sheets',
     'Planilhas',
     'Exportação automática de relatórios financeiros para o Google Sheets.',
     'desconectado',
     'google_sheets',
     false);

  RETURN NEW;
END;
$$;

-- Backfill every existing organization with any of the 4 canonical
-- integration rows it's missing (matched by name — orgs invited before
-- this migration only have Pluggy; the legacy "Teste" org already has all
-- 4 by name and is skipped by the NOT EXISTS check).
insert into integrations (org_id, name, category, description, status, provider, enabled)
select o.id, v.name, v.category, v.description, 'desconectado', v.provider, v.enabled
from organizations o
cross join (values
  ('Pluggy — Open Finance', 'Bancária',
   'Open Finance é uma iniciativa regulada pelo Banco Central do Brasil que permite compartilhar os dados financeiros da sua empresa entre instituições de forma segura e mediante consentimento explícito — você decide o que compartilhar, com quem e por quanto tempo, podendo revogar o acesso quando quiser. É isso que permite importar automaticamente extratos, saldos e transações das contas conectadas, sem senhas compartilhadas: a autenticação acontece direto com o seu banco. A integração é feita através da Pluggy, agregadora de Open Finance certificada e regulamentada pelo Banco Central. Veja a Pílula de Conhecimento "O que é Open Finance" para mais detalhes e links oficiais.',
   'pluggy', true),
  ('Contabilidade Domínio', 'Contábil', 'Sincronização de lançamentos contábeis com o sistema Domínio.', 'dominio', false),
  ('ERP TOTVS Protheus', 'ERP', 'Sincronização de fornecedores e tipos de despesa com o ERP TOTVS Protheus.', 'erp', false),
  ('Google Sheets', 'Planilhas', 'Exportação automática de relatórios financeiros para o Google Sheets.', 'google_sheets', false)
) as v(name, category, description, provider, enabled)
where not exists (
  select 1 from integrations i where i.org_id = o.id and i.name = v.name
);

-- Give every existing Pluggy row the fuller description too, and make sure
-- it's marked enabled regardless of when it was created.
update integrations
set enabled = true,
    description = 'Open Finance é uma iniciativa regulada pelo Banco Central do Brasil que permite compartilhar os dados financeiros da sua empresa entre instituições de forma segura e mediante consentimento explícito — você decide o que compartilhar, com quem e por quanto tempo, podendo revogar o acesso quando quiser. É isso que permite importar automaticamente extratos, saldos e transações das contas conectadas, sem senhas compartilhadas: a autenticação acontece direto com o seu banco. A integração é feita através da Pluggy, agregadora de Open Finance certificada e regulamentada pelo Banco Central. Veja a Pílula de Conhecimento "O que é Open Finance" para mais detalhes e links oficiais.'
where provider = 'pluggy' or name ilike '%pluggy%';

-- Backfill the Open Finance knowledge pill into every existing org that
-- doesn't already have one (matched by title).
insert into knowledge_items (org_id, title, category, body, created_by_name)
select o.id,
       'O que é Open Finance',
       'FAQ',
       E'Open Finance (antigo Open Banking) é uma iniciativa regulada pelo Banco Central do Brasil que permite compartilhar dados financeiros entre instituições de forma segura e mediante consentimento explícito: você decide quais dados compartilhar, com quem e por quanto tempo, e pode revogar esse acesso a qualquer momento.\n\nNa prática, é isso que permite que a plataforma importe automaticamente extratos, saldos e transações das suas contas bancárias, sem senhas compartilhadas e sem qualquer intervenção manual.\n\nSegurança: todo o fluxo segue os padrões técnicos e regulatórios definidos pelo Banco Central, com dados trafegando de forma criptografada e autenticação feita diretamente com o seu banco — a plataforma nunca vê nem armazena sua senha bancária. A integração é feita através da Pluggy, uma agregadora de Open Finance certificada e regulamentada pelo Banco Central.\n\nSaiba mais nas fontes oficiais:\nBanco Central — Open Finance: https://www.bcb.gov.br/estabilidadefinanceira/openfinance\nPluggy: https://pluggy.ai',
       'Profix'
from organizations o
where not exists (
  select 1 from knowledge_items k where k.org_id = o.id and k.title = 'O que é Open Finance'
);
