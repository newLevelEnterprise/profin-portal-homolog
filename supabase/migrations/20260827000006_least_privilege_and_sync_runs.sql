-- Duas correções apontadas na auditoria de 2026-08-27.
--
-- 1. integration_sync_runs tinha RLS habilitada e ZERO policies, o que em
--    Postgres nega tudo. A tabela é gravada pela sincronização (service role,
--    que ignora RLS) e tinha ~1.000 linhas que ninguém conseguia ler. A
--    leitura em openfinance-dashboard.js nunca retornou nada desde sempre — o
--    erro é engolido por um try/catch, então a tela só mostrava uma "última
--    sincronização" menos precisa. Não era falha de segurança: era
--    funcionalidade morta.
--
-- 2. pluggy_accounts e pluggy_transactions tinham policy `for all`, ou seja,
--    o cliente podia inserir, alterar e apagar linhas da própria organização
--    com a chave anônima pública. Nada no repositório escreve nessas tabelas:
--    todas as chamadas são .select(). Quem grava é a sincronização, e foi
--    verificado no código publicado de pluggy-sync-item e sync-integrations
--    que ambas usam service role — que ignora RLS e não depende de policy.
--
--    Num produto cuja saída é demonstração contábil, permitir que um usuário
--    comum apague ou forje as próprias transações bancárias pela API REST é
--    um problema de integridade e de auditoria. A escrita sai.

-- ── 1. A sincronização volta a ser legível pela organização ─────────────────

do $$
begin
  if to_regclass('public.integration_sync_runs') is null then return; end if;

  execute 'alter table public.integration_sync_runs enable row level security';

  execute 'drop policy if exists "org members can view integration_sync_runs" on public.integration_sync_runs';
  execute $p$
    create policy "org members can view integration_sync_runs"
      on public.integration_sync_runs
      for select
      using (org_id = public.current_org_id() or public.is_profix_admin())
  $p$;

  -- Sem policy de escrita de propósito: quem grava é a sincronização, com
  -- service role. O cliente só lê.
end;
$$;

-- ── 2. Cliente perde a escrita nas tabelas que nunca escreveu ───────────────

do $$
begin
  if to_regclass('public.pluggy_accounts') is not null then
    execute 'drop policy if exists "org members can write pluggy_accounts" on public.pluggy_accounts';
  end if;

  if to_regclass('public.pluggy_transactions') is not null then
    execute 'drop policy if exists "org members can write pluggy_transactions" on public.pluggy_transactions';
  end if;
end;
$$;

-- pluggy_items mantém a escrita: o navegador grava o item recém-conectado no
-- onSuccess do Pluggy Connect (settings.js), e agora também o vínculo com a
-- empresa a partir do backoffice.
