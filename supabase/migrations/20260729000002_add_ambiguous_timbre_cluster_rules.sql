-- Adds the 44 previously-ambiguous CNPJs (from 20260729000001) as
-- deterministic transaction_cluster_rules rows, per explicit client
-- follow-up: since a flat CNPJ->cluster rule can only carry one value,
-- resolve each of the 44 to the Conta it appears under FIRST in the source
-- spreadsheet (top-to-bottom row order), rather than leaving them to the AI
-- fallback as 20260729000001 did.
--
-- This is a real precision trade-off, not a free fix: for several of these
-- CNPJs the first-seen Conta is only one of 2-4 genuinely different
-- sub-accounts sharing that CNPJ (see the detail comment in
-- 20260729000001 for the full breakdown), so some transactions from these
-- counterparties will now be labeled with whichever Conta happened to be
-- listed first in the client's sheet, not necessarily the one that actually
-- matches a given transaction. The correction UI (Settings > Clusterização
-- de Fornecedores > Editar) is the way to fix an individual mismatch once
-- it shows up in the data.
--
-- One entry, '00.000.000/0000-00', is a blank/placeholder document shared
-- by two unrelated suppliers in the source sheet rather than a real repeated
-- CNPJ — it is included here because it was explicitly part of the 44, but
-- it's worth a second look: any real transaction with a missing/zeroed
-- counterparty document would now also match this rule.
--
-- Only inserts where the CNPJ doesn't already have a rule (WHERE NOT EXISTS
-- below), so this is safe to run even if a rule was since added by hand for
-- one of these in the Settings UI.

DO $$
DECLARE
  v_org_id uuid;
BEGIN
  SELECT id INTO v_org_id FROM organizations WHERE name = 'Timbre' LIMIT 1;
  IF v_org_id IS NULL THEN
    RAISE NOTICE 'Org "Timbre" not found — skipping ambiguous CNPJ rule insert.';
    RETURN;
  END IF;

  INSERT INTO transaction_cluster_rules (org_id, supplier_name, cnpj, cluster_label, cluster_category_id)
  SELECT
    v_org_id,
    v.supplier_name,
    v.cnpj,
    cc.name,
    cc.id
  FROM (VALUES
    ('BANCO SAFRA - JUROS A TRANSCORRER', '58.160.789/0001-28', 'Despesas financeiras'),
    ('BANCO BS2 - JUROS A TRANSCORRER', '71.027.866/0001-34', 'Despesas financeiras'),
    ('JUROS A TRANSCORRER - ITAU 30/07/25', '60.701.190/0001-04', 'Despesas financeiras'),
    ('OLAM AGRICOLA LTDA - SANTOS', '07.028.528/0054-20', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0001-93', 'Pessoal temporário'),
    ('OLAM BRASIL LTDA - MARINGA', '03.902.252/0016-80', 'Pessoal temporário'),
    ('COOPERATIVA CENTRAL AURORA ALIMENTO', '83.310.441/0054-29', 'Pessoal temporário'),
    ('DUFRY DO BRASIL DUTY FREE SHOP LTDA', '27.197.888/0003-12', 'Pessoal temporário'),
    ('DUFRY DO BRASIL DUTY FREE SHOP LTDA', '27.197.888/0075-97', 'Pessoal temporário'),
    ('DUFRY LOJAS FRANCAS LTDA - AISP', '17.625.216/0001-45', 'Pessoal temporário'),
    ('IFOOD.COM AGENCIA DE RESTAURANTES O', '14.380.200/0001-21', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BCA 303', '45.242.914/0192-05', 'Pessoal temporário'),
    ('TRANSPORTADORA TURISTICA SUZANO LTD', '52.406.329/0009-08', 'Pessoal temporário'),
    ('COOPERATIVA CENTRAL AURORA ALIMENTO', '83.310.441/0075-53', 'Pessoal temporário'),
    ('COOPERATIVA CENTRAL AURORA ALIMENTO', '83.310.441/0089-59', 'Pessoal temporário'),
    ('COOPERATIVA CENTRAL AURORA ALIMENTO', '83.310.441/0031-32', 'Pessoal temporário'),
    ('COOPERATIVA CENTRAL AURORA ALIMENTO', '83.310.441/0048-80', 'Pessoal temporário'),
    ('COOPERATIVA CENTRAL AURORA ALIMENTO', '83.310.441/0032-13', 'Pessoal temporário'),
    ('COOPERATIVA CENTRAL AURORA ALIMENTO', '83.310.441/0071-20', 'Pessoal temporário'),
    ('ALVOAR LACTEOS NORDESTE S/A', '10.483.444/0001-89', 'Pessoal temporário'),
    ('VILA GALE BRASIL - ATIVIDADES HOTEL', '04.027.102/0016-38', 'Pessoal temporário'),
    ('TBRH RECURSOS HUMANOS LTDA', '04.159.780/0001-78', 'Pessoal temporário'),
    ('COOPERATIVA CENTRAL AURORA ALIMENTO', '83.310.441/0062-39', 'Pessoal temporário'),
    ('OLAM BRASIL LTDA - SANTOS', '03.902.252/0014-19', 'Pessoal temporário'),
    ('MAM BABY BRASIL LTDA', '02.729.687/0001-26', 'Pessoal temporário'),
    ('PORTO SEGURO COMPANHIA DE SEGUROS G', '61.198.164/0001-60', 'Pessoal temporário'),
    ('MINISTERIO DA PREVIDENCIA E ASSISTE', '00.394.528/0011-64', 'Pessoal temporário'),
    ('MINISTERIO DA FAZENDA - SEC RECEITA', '00.394.460/0117-71', 'Impostos e taxas'),
    ('MILTON CESAR PEREIRA DE SOUZA', '***.694.***-**', 'Gastos gerais'),
    ('SELMA MARIA BENTEMULLER BENATTI', '***.514.***-**', 'Demais gastos com pessoal'),
    ('ALESSANDRA SILVA DOS SANTOS', '65.048.113/0001-02', 'Demais gastos com pessoal'),
    ('KIM NETO IND.E COM.DE PANIFIC L', '02.867.469/0001-58', 'Demais gastos com pessoal'),
    ('BRASCOD COMERCIO, IMPORTACAO E EXPO', '05.399.489/0001-30', 'Demais gastos com pessoal'),
    ('LIGHTSWEET INDUSTRIA E COMERCIO DE', '82.015.652/0001-64', 'Demais gastos com pessoal'),
    ('MERCADOLIVRE.COM ATIVIDADES DE INTE', '03.361.252/0001-34', 'Demais gastos com pessoal'),
    ('COOPERATIVA CENTRAL AURORA ALIMENTO', '83.310.441/0061-58', 'Demais gastos com pessoal'),
    ('TARKETT BRASIL REVESTIMENTOS LTDA', '61.452.199/0003-45', 'Demais gastos com pessoal'),
    ('MINISTERIO DA FAZENDA -SEC RECEITA', '00.394.460/0117-71', 'Impostos e taxas'),
    ('ANTECIPAÇÃO DE FORNECEDOR', '00.000.000/0000-00', 'Impostos e taxas'),
    ('TIMBRE TECNOLOGIA EM SERVIÇOS LTDA', '01.315.540/0001-27', 'Serviços de terceiros'),
    ('PALOMA DE FREITAS', '***.970.***-**', 'Serviços de terceiros'),
    ('EDMARA VIEIRA CAMILO FRIGO', '***.983.***-**', 'Serviços de terceiros'),
    ('BANCO INTAU - JUROS A TRANSCORRER', '60.701.190/0001-04', 'Despesas financeiras'),
    ('SANTANDER - CAPITAL GIRO', '90.400.888/0001-42', 'Despesas financeiras'),
    ('BANCO SAFRA S.A', '58.160.789/0001-28', 'Despesas financeiras'),
    ('BANCO BS2 - EMPREST. CAP. GIRO', '71.027.866/0001-34', 'Despesas financeiras'),
    ('TIMBRE TECNOLOGIA EM SERVICOS LTDA', '01.315.540/0001-27', 'Serviços de terceiros'),
    ('ITAMBE ALIMENTOS LTDA', '16.849.231/0001-04', 'Pessoal autônomos'),
    ('FLASH TECNOLOGIA E INSTITUIÇÃO DE P', '32.223.020/0001-18', 'Pessoal interno'),
    ('BANCO ITAU UNIBANCO S.A.', '60.701.190/0001-04', 'Despesas financeiras'),
    ('BANCO ITAU - CAP.GIRO (102024)', '60.701.190/0001-04', 'Despesas financeiras'),
    ('BANCO ITAUN CAPITAL DE GIRO - 30/07', '60.701.190/0001-04', 'Despesas financeiras'),
    ('PAULO CEZAR PEREIRA DOS SANTOS', '00.000.000/0000-00', 'Impostos e taxas')
  ) AS v(supplier_name, cnpj, cluster_label)
  JOIN cluster_categories cc ON cc.org_id = v_org_id AND cc.name = v.cluster_label
  WHERE NOT EXISTS (
    SELECT 1 FROM transaction_cluster_rules existing
    WHERE existing.org_id = v_org_id AND existing.cnpj = v.cnpj
  );

  -- Un-classify any pluggy_transactions rows from these 44 CNPJs that were
  -- already tagged by the AI fallback in the meantime (since
  -- 20260729000001 deliberately left them without a rule), so the next
  -- "Classificar tudo" run picks up the deterministic rule just added above
  -- instead of keeping the earlier AI guess. Manual corrections are left
  -- alone, same as 20260729000001.
  UPDATE pluggy_transactions t
  SET cluster_category_id = NULL,
      cluster_label = NULL,
      cluster_source = NULL,
      cluster_classified_at = NULL
  WHERE t.org_id = v_org_id
    AND t.cluster_source IN ('rule', 'ai')
    AND regexp_replace(coalesce(t.counterparty_document, ''), '\D', '', 'g') = ANY (ARRAY[
    '00000000000000',
    '00394460011771',
    '00394528001164',
    '01315540000127',
    '02729687000126',
    '02867469000158',
    '03361252000134',
    '03902252001419',
    '03902252001680',
    '04027102001638',
    '04159780000178',
    '05399489000130',
    '05451460892',
    '07028528005420',
    '10483444000189',
    '12769488830',
    '14380200000121',
    '14498386850',
    '16849231000104',
    '17625216000145',
    '21597018821',
    '27197888000312',
    '27197888007597',
    '32223020000118',
    '45242914019205',
    '52406329000908',
    '58160789000128',
    '60701190000104',
    '61186888000193',
    '61198164000160',
    '61452199000345',
    '65048113000102',
    '71027866000134',
    '82015652000164',
    '83310441003132',
    '83310441003213',
    '83310441004880',
    '83310441005429',
    '83310441006158',
    '83310441006239',
    '83310441007120',
    '83310441007553',
    '83310441008959',
    '90400888000142'
    ]);
END $$;
