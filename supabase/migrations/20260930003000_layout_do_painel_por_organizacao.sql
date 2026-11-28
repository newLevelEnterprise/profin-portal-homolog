-- Qual ordem de cards a tela principal usa nesta organização.
--
-- A ordem mudou: posição por banco sobe para logo abaixo dos números grandes,
-- antes de natureza e cluster. O motivo não é estético — para quem liga os
-- bancos, a primeira pergunta é *quanto eu tenho e onde está*, e só depois vem
-- análise. Quem já tem rotina de fechamento mensal não precisa de mais um
-- gráfico; precisa de saldo consolidado confiável.
--
-- Mas uma organização já aprovou a tela como ela estava, e mexer nela agora
-- seria trocar o que ela validou sem pedido. Daí a coluna.
--
-- Por que dado e não condição no código: a alternativa seria um `if` com nome
-- de cliente no meio do render, e o segundo cliente que pedisse layout
-- congelado exigiria outro `if`. Assim, congelar ou soltar é um `update`.
--
-- O default é o layout atual de propósito. Organização nova nasce com a tela
-- nova, e errar para esse lado mostra a ordem nova a quem não pediu — visível,
-- e alguém reclama. O erro contrário congelaria a tela de todo mundo em
-- silêncio, e ninguém descobre uma tela que simplesmente não mudou.

alter table public.organizations
  add column if not exists dashboard_layout text not null default 'v2'
  check (dashboard_layout in ('v1', 'v2'));

comment on column public.organizations.dashboard_layout is
  'Ordem dos cards do topo da tela principal: `v2` (banco, natureza, cluster) '
  'ou `v1` (a ordem anterior, para quem já aprovou a tela como estava). '
  'Lida por src/domain/dashboard-layout.js. Ver 20260930003000.';

-- A Timbre fica na ordem anterior por decisão de produto: ela já validou a
-- tela entregue e não pediu mudança. Casada por nome porque é o que identifica
-- a organização hoje; se não existir, não faz nada — a migration continua
-- correta num banco onde ela não exista.
update public.organizations
   set dashboard_layout = 'v1'
 where name = 'Timbre'
   and dashboard_layout <> 'v1';

-- ── Quem pode trocar ───────────────────────────────────────────────────────
--
-- Ninguém pelo navegador. `organizations` já não é escrita por `authenticated`
-- (as telas leem, o backoffice escreve pela service role), e esta coluna nasce
-- fora de qualquer grant de escrita — de propósito: layout de cliente é decisão
-- comercial da ProFix, não preferência que o próprio usuário vira.
