-- A aba Integrações abria em branco. A tabela tem RLS ligada e, ao contrário
-- de documents e logs, nenhuma policy: com RLS sem policy o Postgres nega
-- toda leitura, então o navegador recebe zero linhas mesmo com a Pluggy
-- já cadastrada para a organização.
--
-- O script supabase/002_content_and_admin.sql criava essas policies, mas ele
-- fica fora de supabase/migrations e o db push nunca o aplica.

alter table public.integrations enable row level security;

drop policy if exists "org members can view integrations" on public.integrations;
create policy "org members can view integrations"
  on public.integrations
  for select
  using (
    org_id = (select public.current_org_id())
    or (select public.is_profix_admin())
  );

-- O portal grava status ao conectar (settings.js) e o backoffice liga ou
-- desliga a integração de qualquer organização. O admin da plataforma entra
-- no with check por causa desse segundo caso.
drop policy if exists "org members can update integrations" on public.integrations;
create policy "org members can update integrations"
  on public.integrations
  for update
  using (
    org_id = (select public.current_org_id())
    or (select public.is_profix_admin())
  )
  with check (
    org_id = (select public.current_org_id())
    or (select public.is_profix_admin())
  );
