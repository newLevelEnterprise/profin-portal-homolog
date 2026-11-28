-- Aba "Fluxo de caixa" na Visão Financeira.
--
-- Pedido do Fábio (Timbre, 17/10/2026): uma tela só com saldo inicial,
-- entradas, saídas e saldo final; gráfico de saldo em linha com entradas e
-- saídas em barras por dia, semana, mês ou ano; posição por banco e conta;
-- natureza; e recebimentos e pagamentos por contraparte, do maior para o
-- menor. Clicar numa barra detalha aquele intervalo.
--
-- A aba é nova e só aparece onde a coluna abaixo estiver ligada. As abas que
-- já existem não mudam para ninguém. A coluna é lida pela própria aba, e não
-- por requireOrgSession: se o site for ao ar antes desta migration, quem
-- falha é só a aba nova, nunca o login.

alter table public.organizations
  add column if not exists cash_view_enabled boolean not null default false;

comment on column public.organizations.cash_view_enabled is
  'Mostra a aba "Fluxo de caixa" na Visão Financeira (cashflow-view.js). '
  'Desligada por padrão. Ver 20261019120000.';

-- Casada por nome, como nas migrations anteriores da Timbre. Se a organização
-- não existir (banco local, staging), não faz nada.
update public.organizations
   set cash_view_enabled = true
 where name = 'Timbre';
