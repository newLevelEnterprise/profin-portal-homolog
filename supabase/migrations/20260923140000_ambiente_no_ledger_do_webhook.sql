-- De qual ambiente do Asaas cada evento veio.
--
-- Sandbox e produção são contas separadas no Asaas, e as duas podem apontar o
-- webhook para a mesma URL. O corpo do evento não diz de onde veio — quem diz
-- é o token no header `asaas-access-token`, que é diferente em cada conta.
--
-- Guardar isso importa por dois motivos:
--
-- 1. Auditoria. Com as duas contas registradas, ver o que chegou de cada uma
--    é a única forma de conferir um teste de sandbox sem confundir com
--    cobrança real.
--
-- 2. Segurança. No sandbox o pagamento é com cartão de teste e sai de graça.
--    O webhook só muda estado para eventos do ambiente ativo (`ASAAS_ENV`);
--    os do outro ficam registrados aqui e não provisionam nada. Sem essa
--    separação, quem descobrisse a URL abriria uma organização com acesso
--    real pagando com cartão falso.
--
-- Nulo nas linhas antigas de propósito: não dá para inventar a origem de um
-- evento que chegou antes de a coluna existir. Na prática a tabela está vazia
-- (nenhum evento real foi processado até aqui), mas a regra vale de qualquer
-- forma.

alter table public.asaas_webhook_events
  add column if not exists environment text
  check (environment in ('production', 'sandbox'));

create index if not exists asaas_webhook_events_env_idx
  on public.asaas_webhook_events (environment, received_at desc);

comment on column public.asaas_webhook_events.environment is
  'Ambiente do Asaas que enviou o evento, deduzido do token do header. '
  'Só o ambiente ativo muda estado. Ver 20260923140000.';
