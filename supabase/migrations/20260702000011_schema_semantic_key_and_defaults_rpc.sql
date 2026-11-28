-- 1) semantic_key survives renaming a node in Configurações → Estrutura de
--    Resultados. Charts/legacy mappers should look up nodes by semantic_key
--    first (falling back to the historical literal Portuguese name for rows
--    saved before this column existed).
alter table public.financial_schema_nodes
  add column if not exists semantic_key text;

-- 2) Single source of truth for the default schema. Previously this same
--    28-node list was hand-copied in classify-document, project-financial
--    AND settings.js — any edit to the defaults had to be repeated three
--    times or they'd silently drift apart. Now all three read from here.
create or replace function public.get_default_schema_nodes()
returns jsonb
language sql
stable
as $$
  select jsonb_build_array(
    -- DRE
    jsonb_build_object('name','Receita Bruta','statement','dre','node_type','analytic','semantic_key','revenue','description','Total de receitas de vendas e/ou serviços antes de deduções','sort_order',1),
    jsonb_build_object('name','Deduções da Receita','statement','dre','node_type','analytic','semantic_key','revenue_deductions','description','Impostos sobre vendas, devoluções, descontos','examples','ISS, PIS, COFINS, ICMS, Simples s/Fat','sort_order',2),
    jsonb_build_object('name','Receita Líquida','statement','dre','node_type','synthetic','semantic_key','net_revenue','formula','[Receita Bruta]-[Deduções da Receita]','sort_order',3),
    jsonb_build_object('name','CMV / CPV','statement','dre','node_type','analytic','semantic_key','cogs','description','Custo das mercadorias vendidas ou custo dos serviços prestados','sort_order',4),
    jsonb_build_object('name','Lucro Bruto','statement','dre','node_type','synthetic','semantic_key','gross_profit','formula','[Receita Líquida]-[CMV / CPV]','sort_order',5),
    jsonb_build_object('name','Despesas com Pessoal','statement','dre','node_type','analytic','semantic_key','personnel_expenses','description','Salários, encargos, benefícios, pró-labore','sort_order',6),
    jsonb_build_object('name','Despesas Administrativas','statement','dre','node_type','analytic','semantic_key','admin_expenses','description','Aluguel, utilities, serviços profissionais, seguros','sort_order',7),
    jsonb_build_object('name','Despesas Comerciais','statement','dre','node_type','analytic','semantic_key','commercial_expenses','description','Marketing, comissões, propaganda','sort_order',8),
    jsonb_build_object('name','EBITDA','statement','dre','node_type','synthetic','semantic_key','ebitda','formula','[Lucro Bruto]-[Despesas com Pessoal]-[Despesas Administrativas]-[Despesas Comerciais]','sort_order',9),
    jsonb_build_object('name','Depreciação e Amortização','statement','dre','node_type','analytic','semantic_key','depreciation','description','Depreciação de ativos fixos e amortização de intangíveis','sort_order',10),
    jsonb_build_object('name','EBIT','statement','dre','node_type','synthetic','semantic_key','ebit','formula','[EBITDA]-[Depreciação e Amortização]','sort_order',11),
    jsonb_build_object('name','Resultado Financeiro','statement','dre','node_type','analytic','semantic_key','financial_result','description','Receitas e despesas financeiras, juros, variação cambial (pode ser negativo)','sort_order',12),
    jsonb_build_object('name','IR e CSLL','statement','dre','node_type','analytic','semantic_key','income_tax','description','Imposto de renda e contribuição social sobre o lucro','sort_order',13),
    jsonb_build_object('name','Lucro Líquido','statement','dre','node_type','synthetic','semantic_key','net_income','formula','[EBIT]+[Resultado Financeiro]-[IR e CSLL]','sort_order',14),

    -- Balanço
    jsonb_build_object('name','Caixa e Equivalentes','statement','balanco','node_type','analytic','semantic_key','cash','description','Caixa, bancos, aplicações de curtíssimo prazo','sort_order',1),
    jsonb_build_object('name','Contas a Receber','statement','balanco','node_type','analytic','semantic_key','accounts_receivable','description','Valores a receber de clientes, duplicatas a receber','sort_order',2),
    jsonb_build_object('name','Estoques','statement','balanco','node_type','analytic','semantic_key','inventory','description','Mercadorias, matérias-primas, produtos acabados','sort_order',3),
    jsonb_build_object('name','Outros Ativo Circulante','statement','balanco','node_type','analytic','semantic_key','other_current_assets','description','Adiantamentos, impostos a recuperar, outros realizáveis de curto prazo','sort_order',4),
    jsonb_build_object('name','Ativo Circulante','statement','balanco','node_type','synthetic','semantic_key','current_assets','formula','[Caixa e Equivalentes]+[Contas a Receber]+[Estoques]+[Outros Ativo Circulante]','sort_order',5),
    jsonb_build_object('name','Ativo Não Circulante','statement','balanco','node_type','analytic','semantic_key','non_current_assets','description','Imobilizado, intangível, investimentos de longo prazo','sort_order',6),
    jsonb_build_object('name','Ativo Total','statement','balanco','node_type','synthetic','semantic_key','total_assets','formula','[Ativo Circulante]+[Ativo Não Circulante]','sort_order',7),
    jsonb_build_object('name','Fornecedores','statement','balanco','node_type','analytic','semantic_key','accounts_payable','description','Contas a pagar a fornecedores de bens e serviços','sort_order',8),
    jsonb_build_object('name','Obrigações Financeiras CP','statement','balanco','node_type','analytic','semantic_key','short_term_debt','description','Empréstimos e financiamentos de curto prazo','sort_order',9),
    jsonb_build_object('name','Obrigações Fiscais','statement','balanco','node_type','analytic','semantic_key','tax_liabilities','description','Impostos a pagar, contribuições sociais a recolher','sort_order',10),
    jsonb_build_object('name','Outros Passivo Circulante','statement','balanco','node_type','analytic','semantic_key','other_current_liabilities','description','Salários a pagar, outras obrigações de curto prazo','sort_order',11),
    jsonb_build_object('name','Passivo Circulante','statement','balanco','node_type','synthetic','semantic_key','current_liabilities','formula','[Fornecedores]+[Obrigações Financeiras CP]+[Obrigações Fiscais]+[Outros Passivo Circulante]','sort_order',12),
    jsonb_build_object('name','Passivo Não Circulante','statement','balanco','node_type','analytic','semantic_key','non_current_liabilities','description','Dívidas de longo prazo, financiamentos LP','sort_order',13),
    jsonb_build_object('name','Patrimônio Líquido','statement','balanco','node_type','analytic','semantic_key','equity','description','Capital social, reservas, lucros/prejuízos acumulados','sort_order',14),
    jsonb_build_object('name','Passivo Total','statement','balanco','node_type','synthetic','semantic_key','total_liabilities','formula','[Passivo Circulante]+[Passivo Não Circulante]+[Patrimônio Líquido]','sort_order',15),

    -- DFC
    jsonb_build_object('name','Ajustes Não-Caixa','statement','dfc','node_type','analytic','semantic_key','non_cash_adjustments','description','Depreciação, amortização e outros ajustes não-caixa','sort_order',1),
    jsonb_build_object('name','Variação Capital de Giro','statement','dfc','node_type','analytic','semantic_key','working_capital_change','description','Variação em contas a receber, estoques, fornecedores e outras contas de capital de giro','sort_order',2),
    jsonb_build_object('name','Geração de Caixa Operacional','statement','dfc','node_type','synthetic','semantic_key','operating_cash_flow','formula','[Lucro Líquido]+[Ajustes Não-Caixa]+[Variação Capital de Giro]','sort_order',3),
    jsonb_build_object('name','Caixa de Investimentos','statement','dfc','node_type','analytic','semantic_key','investing_cash_flow','description','Compra/venda de ativos fixos, aquisições','sort_order',4),
    jsonb_build_object('name','Caixa de Financiamentos','statement','dfc','node_type','analytic','semantic_key','financing_cash_flow','description','Captação/pagamento de dívidas, dividendos, aumento de capital','sort_order',5),
    jsonb_build_object('name','Variação de Caixa','statement','dfc','node_type','synthetic','semantic_key','cash_change','formula','[Geração de Caixa Operacional]+[Caixa de Investimentos]+[Caixa de Financiamentos]','sort_order',6),
    jsonb_build_object('name','Caixa Inicial','statement','dfc','node_type','analytic','semantic_key','cash_beginning','description','Saldo de caixa e equivalentes no início do período','sort_order',7),
    jsonb_build_object('name','Caixa Final','statement','dfc','node_type','synthetic','semantic_key','cash_ending','formula','[Caixa Inicial]+[Variação de Caixa]','sort_order',8)
  );
$$;

grant execute on function public.get_default_schema_nodes() to authenticated;
