-- Empresas (CNPJ) e visões: a estrutura que permite recortar uma organização
-- por um ou mais CNPJs.
--
-- Contexto: uma organização pode ter contas de mais de um CNPJ, e isso já
-- acontece em produção (a Timbre tem duas). Isso não é defeito — a apuração
-- sobre o conjunto foi validada. O que falta é poder olhar um subconjunto.
--
-- Esta migration é puramente estrutural: cria tabelas e colunas, não altera
-- nenhum dado existente e não muda o que qualquer tela mostra hoje. O backfill
-- vem na migration seguinte.
--
-- Ver docs/plans/0001-multi-cnpj-por-organizacao.md.

-- ── Empresas ────────────────────────────────────────────────────────────────

create table if not exists public.companies (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  name       text not null,
  cnpj       text not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

do $$
begin
  -- O formato é garantido aqui; o dígito verificador é validado na fronteira
  -- do cliente (src/domain/company.js), onde tem teste.
  if not exists (select 1 from pg_constraint where conname = 'companies_cnpj_digitos') then
    alter table public.companies
      add constraint companies_cnpj_digitos check (cnpj ~ '^\d{14}$');
  end if;

  if not exists (select 1 from pg_constraint where conname = 'companies_cnpj_unico') then
    alter table public.companies
      add constraint companies_cnpj_unico unique (org_id, cnpj);
  end if;

  -- Redundante com a primary key, mas é o que permite a chave estrangeira
  -- composta lá embaixo, que torna impossível vincular uma conexão a empresa
  -- de fora da organização.
  if not exists (select 1 from pg_constraint where conname = 'companies_org_id_id_key') then
    alter table public.companies
      add constraint companies_org_id_id_key unique (org_id, id);
  end if;
end;
$$;

create index if not exists idx_companies_org on public.companies (org_id);

-- ── Visões ──────────────────────────────────────────────────────────────────

create table if not exists public.views (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  name       text not null,
  -- Recorte da organização inteira: não filtra por empresa nenhuma. É a visão
  -- padrão da organização, e é o que garante que os totais de
  -- hoje continuem idênticos mesmo antes de qualquer conexão ser vinculada.
  is_all     boolean not null default false,
  is_default boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'views_nome_unico') then
    alter table public.views add constraint views_nome_unico unique (org_id, name);
  end if;
end;
$$;

create index if not exists idx_views_org on public.views (org_id);

-- Uma visão padrão por organização.
create unique index if not exists idx_views_uma_padrao_por_org
  on public.views (org_id) where is_default;

create table if not exists public.view_companies (
  view_id    uuid not null references public.views (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  primary key (view_id, company_id)
);

create index if not exists idx_view_companies_company on public.view_companies (company_id);

-- ── Acesso por empresa ──────────────────────────────────────────────────────

create table if not exists public.profile_companies (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  primary key (profile_id, company_id)
);

-- Admin da organização e admin ProFix veem todas as empresas.
--
-- Usuário SEM nenhuma linha em profile_companies também vê todas: é o que
-- mantém os usuários atuais funcionando sem nenhum cadastro novo. A restrição
-- é opt-in, por usuário.
--
-- company_id nulo devolve true de propósito — uma conexão ainda não vinculada
-- a empresa continua visível para quem tem acesso à organização, que é o
-- comportamento de hoje.
create or replace function public.can_access_company(target uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select
    target is null
    or public.is_profix_admin()
    or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'Admin')
    or not exists (select 1 from profile_companies pc where pc.profile_id = auth.uid())
    or exists (
      select 1 from profile_companies pc
      where pc.profile_id = auth.uid() and pc.company_id = target
    );
$$;

-- ── Vínculo das conexões e documentos ───────────────────────────────────────
--
-- Nullable de propósito: o backfill roda na migration seguinte, e uma coluna
-- not null sem default numa tabela com dados falharia na hora. O aperto para
-- not null é uma decisão posterior, depois de conferir que não sobrou órfã.

alter table public.pluggy_items add column if not exists company_id uuid;
alter table public.documents    add column if not exists company_id uuid;

do $$
begin
  -- Chave estrangeira composta: o banco recusa vincular uma conexão a empresa
  -- de fora da organização. É o erro mais grave que esta mudança poderia
  -- cometer, e aqui ele deixa de ser possível em vez de ser detectado depois.
  if not exists (select 1 from pg_constraint where conname = 'pluggy_items_company_fk') then
    alter table public.pluggy_items
      add constraint pluggy_items_company_fk
      foreign key (org_id, company_id) references public.companies (org_id, id);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'documents_company_fk') then
    alter table public.documents
      add constraint documents_company_fk
      foreign key (org_id, company_id) references public.companies (org_id, id);
  end if;
end;
$$;

create index if not exists idx_pluggy_items_company on public.pluggy_items (org_id, company_id);
create index if not exists idx_documents_company    on public.documents (org_id, company_id);

-- ── RLS ─────────────────────────────────────────────────────────────────────

alter table public.companies         enable row level security;
alter table public.views             enable row level security;
alter table public.view_companies    enable row level security;
alter table public.profile_companies enable row level security;

-- Cadastro de empresa é exclusivo do backoffice: o usuário da organização lê e
-- escolhe entre as já cadastradas, mas não cria CNPJ.
drop policy if exists "org members can view companies" on public.companies;
create policy "org members can view companies" on public.companies
  for select using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_company(id)
  );

drop policy if exists "profix admin manage companies" on public.companies;
create policy "profix admin manage companies" on public.companies
  for all using (public.is_profix_admin()) with check (public.is_profix_admin());

-- Visão é visualização, não dado mestre: o Admin da organização cria as suas.
drop policy if exists "org members can view views" on public.views;
create policy "org members can view views" on public.views
  for select using (org_id = public.current_org_id() or public.is_profix_admin());

drop policy if exists "org admin manage views" on public.views;
create policy "org admin manage views" on public.views
  for all using (
    public.is_profix_admin()
    or (org_id = public.current_org_id()
        and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'Admin'))
  )
  with check (
    public.is_profix_admin()
    or (org_id = public.current_org_id()
        and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'Admin'))
  );

drop policy if exists "org members can view view_companies" on public.view_companies;
create policy "org members can view view_companies" on public.view_companies
  for select using (
    exists (select 1 from public.views v
             where v.id = view_id
               and (v.org_id = public.current_org_id() or public.is_profix_admin()))
  );

drop policy if exists "org admin manage view_companies" on public.view_companies;
create policy "org admin manage view_companies" on public.view_companies
  for all using (
    exists (select 1 from public.views v where v.id = view_id and (
      public.is_profix_admin()
      or (v.org_id = public.current_org_id()
          and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'Admin'))))
  )
  with check (
    exists (select 1 from public.views v where v.id = view_id and (
      public.is_profix_admin()
      or (v.org_id = public.current_org_id()
          and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'Admin'))))
  );

-- Quem pode ver quais empresas é decisão da ProFix.
drop policy if exists "profix admin manage profile_companies" on public.profile_companies;
create policy "profix admin manage profile_companies" on public.profile_companies
  for all using (public.is_profix_admin()) with check (public.is_profix_admin());

drop policy if exists "users can view own company access" on public.profile_companies;
create policy "users can view own company access" on public.profile_companies
  for select using (profile_id = auth.uid() or public.is_profix_admin());
