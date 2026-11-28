-- Client-directed reconciliation of Timbre's supplier cluster taxonomy
-- against their own spreadsheet (Cliente/Fornecedor + CNPJ + Conta), which
-- reduces cluster classification to a fixed 23-value "Conta" vocabulary
-- instead of the granular ~77-code chart-of-accounts seeded in
-- 20260703000002/20260703000004. That granular seed predates this
-- spreadsheet; the client has now explicitly said only these 23 values
-- should exist as clusters, matched against the CNPJ table first.
--
-- Scope: Timbre only (explicitly named by the client).
--
-- 44 of the 321 unique CNPJs in the source spreadsheet map to more than one
-- Conta (e.g. Banco Safra's CNPJ covers both a "JUROS A TRANSCORRER" line
-- mapped to Despesas financeiras and a "BANCO SAFRA S.A" line mapped to
-- Empréstimos — two different sub-accounts sharing one CNPJ, which a flat
-- CNPJ->cluster rule can't represent). A majority-vote resolution was tried
-- and rejected: for every one of those 44 CNPJs, Despesas financeiras/
-- Pessoal temporário-type entries outnumber Empréstimos/Transferências entre
-- contas, so voting would make those two categories permanently
-- unreachable via rule matching even though the client's own sheet lists
-- them explicitly. Instead, this migration loads only the 277 CNPJs that
-- map unambiguously; the other 44 are deliberately left without a rule row,
-- so their transactions fall through to the existing per-org AI
-- classification pass (constrained to this same 23-value list via
-- cluster_categories), which reads the actual bank transaction description
-- rather than the client's internal ERP naming this spreadsheet uses.
--
-- ── Detalhe dos 44 CNPJs ambíguos (repetidos em mais de uma Conta) ──────
-- Formato: CNPJ (nome(s) de fornecedor/cliente vinculados): Conta(s) em que
-- aparece na planilha original, com o número de linhas de cada uma.
-- Nenhum destes 44 recebeu regra em transaction_cluster_rules acima —
-- cluster_category_id fica sem valor e a IA decide por transação, lendo a
-- descrição bancária real (ver justificativa acima).
-- 00.000.000/0000-00 (ANTECIPAÇÃO DE FORNECEDOR; PAULO CEZAR PEREIRA DOS SANTOS): Impostos e taxas (1x), Demais gastos com pessoal (1x)
-- 00.394.460/0117-71 (MINISTERIO DA FAZENDA - SEC RECEITA; MINISTERIO DA FAZENDA -SEC RECEITA): Impostos e taxas (3x), Gastos diretoria (1x), Parcelamentos tributários (1x)
-- 00.394.528/0011-64 (MINISTERIO DA PREVIDENCIA E ASSISTE): Pessoal temporário (1x), Parcelamentos tributários (1x)
-- 01.315.540/0001-27 (TIMBRE TECNOLOGIA EM SERVICOS LTDA; TIMBRE TECNOLOGIA EM SERVIÇOS LTDA): Serviços de terceiros (1x), Pessoal interno (1x)
-- 02.729.687/0001-26 (MAM BABY BRASIL LTDA): Pessoal temporário (1x), Pessoal terceiros (1x)
-- 02.867.469/0001-58 (KIM NETO IND.E COM.DE PANIFIC L): Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 03.361.252/0001-34 (MERCADOLIVRE.COM ATIVIDADES DE INTE): Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 03.902.252/0014-19 (OLAM BRASIL LTDA - SANTOS): Pessoal temporário (1x), Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 03.902.252/0016-80 (OLAM BRASIL LTDA - MARINGA): Pessoal temporário (1x), Pessoal terceiros (1x)
-- 04.027.102/0016-38 (VILA GALE BRASIL - ATIVIDADES HOTEL): Pessoal temporário (1x), Pessoal autônomos (1x)
-- 04.159.780/0001-78 (TBRH RECURSOS HUMANOS LTDA): Combustíveis e lubrificantes (2x), Pessoal temporário (1x), Gastos gerais (1x), Demais gastos com pessoal (1x), Gastos diretoria (1x), Pessoal interno (1x), Pessoal terceiros (1x), Transferências entre contas (1x)
-- 05.399.489/0001-30 (BRASCOD COMERCIO, IMPORTACAO E EXPO): Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- ***.514.***-** (SELMA MARIA BENTEMULLER BENATTI): Demais gastos com pessoal (1x), Gastos gerais (1x), Gastos diretoria (1x), Pessoal interno (1x)
-- 07.028.528/0054-20 (OLAM AGRICOLA LTDA - SANTOS): Pessoal temporário (1x), Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 10.483.444/0001-89 (ALVOAR LACTEOS NORDESTE S/A): Pessoal temporário (1x), Demais gastos com pessoal (1x), Pessoal autônomos (1x), Pessoal terceiros (1x)
-- ***.694.***-** (MILTON CESAR PEREIRA DE SOUZA): Gastos gerais (1x), Combustíveis e lubrificantes (1x)
-- 14.380.200/0001-21 (IFOOD.COM AGENCIA DE RESTAURANTES O): Pessoal temporário (1x), Demais gastos com pessoal (1x), Empréstimos (1x), Pessoal interno (1x), Pessoal autônomos (1x), Pessoal terceiros (1x)
-- ***.983.***-** (EDMARA VIEIRA CAMILO FRIGO): Serviços de terceiros (1x), Despesas de viagens (1x)
-- 16.849.231/0001-04 (ITAMBE ALIMENTOS LTDA): Pessoal autônomos (1x), Pessoal terceiros (1x)
-- 17.625.216/0001-45 (DUFRY LOJAS FRANCAS LTDA - AISP): Pessoal temporário (1x), Demais gastos com pessoal (1x), Empréstimos (1x), Pessoal terceiros (1x)
-- ***.970.***-** (PALOMA DE FREITAS): Serviços de terceiros (1x), Gastos gerais (1x)
-- 27.197.888/0003-12 (DUFRY DO BRASIL DUTY FREE SHOP LTDA): Pessoal temporário (1x), Pessoal terceiros (1x)
-- 27.197.888/0075-97 (DUFRY DO BRASIL DUTY FREE SHOP LTDA): Pessoal temporário (1x), Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 32.223.020/0001-18 (FLASH TECNOLOGIA E INSTITUIÇÃO DE P): Pessoal interno (1x), Pessoal terceiros (1x)
-- 45.242.914/0192-05 (C&A MODAS S.A. - BCA 303): Pessoal temporário (1x), Pessoal terceiros (1x)
-- 52.406.329/0009-08 (TRANSPORTADORA TURISTICA SUZANO LTD): Pessoal temporário (1x), Pessoal terceiros (1x)
-- 58.160.789/0001-28 (BANCO SAFRA - JUROS A TRANSCORRER; BANCO SAFRA S.A): Despesas financeiras (1x), Empréstimos (1x)
-- 60.701.190/0001-04 (BANCO INTAU - JUROS A TRANSCORRER; BANCO ITAU - CAP.GIRO (102024); BANCO ITAU UNIBANCO S.A.; BANCO ITAUN CAPITAL DE GIRO - 30/07; JUROS A TRANSCORRER - ITAU 30/07/25): Despesas financeiras (2x), Empréstimos (2x), Gastos gerais (1x)
-- 61.186.888/0001-93 (SPAL INDUSTRIA BRASILEIRA DE BEBIDA): Pessoal temporário (1x), Pessoal terceiros (1x)
-- 61.198.164/0001-60 (PORTO SEGURO COMPANHIA DE SEGUROS G): Pessoal temporário (1x), Demais gastos com pessoal (1x)
-- 61.452.199/0003-45 (TARKETT BRASIL REVESTIMENTOS LTDA): Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 65.048.113/0001-02 (ALESSANDRA SILVA DOS SANTOS): Demais gastos com pessoal (1x), Serviços de terceiros (1x)
-- 71.027.866/0001-34 (BANCO BS2 - EMPREST. CAP. GIRO; BANCO BS2 - JUROS A TRANSCORRER): Despesas financeiras (1x), Empréstimos (1x)
-- 82.015.652/0001-64 (LIGHTSWEET INDUSTRIA E COMERCIO DE): Demais gastos com pessoal (1x), Pessoal autônomos (1x), Pessoal terceiros (1x)
-- 83.310.441/0031-32 (COOPERATIVA CENTRAL AURORA ALIMENTO): Pessoal temporário (1x), Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 83.310.441/0032-13 (COOPERATIVA CENTRAL AURORA ALIMENTO): Pessoal temporário (1x), Pessoal terceiros (1x)
-- 83.310.441/0048-80 (COOPERATIVA CENTRAL AURORA ALIMENTO): Pessoal temporário (1x), Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 83.310.441/0054-29 (COOPERATIVA CENTRAL AURORA ALIMENTO): Pessoal temporário (1x), Demais gastos com pessoal (1x), Empréstimos (1x), Pessoal terceiros (1x)
-- 83.310.441/0061-58 (COOPERATIVA CENTRAL AURORA ALIMENTO): Demais gastos com pessoal (1x), Pessoal autônomos (1x), Pessoal terceiros (1x)
-- 83.310.441/0062-39 (COOPERATIVA CENTRAL AURORA ALIMENTO): Pessoal temporário (1x), Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 83.310.441/0071-20 (COOPERATIVA CENTRAL AURORA ALIMENTO): Pessoal temporário (2x), Demais gastos com pessoal (2x), Pessoal terceiros (2x)
-- 83.310.441/0075-53 (COOPERATIVA CENTRAL AURORA ALIMENTO): Pessoal temporário (1x), Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 83.310.441/0089-59 (COOPERATIVA CENTRAL AURORA ALIMENTO): Pessoal temporário (1x), Demais gastos com pessoal (1x), Pessoal terceiros (1x)
-- 90.400.888/0001-42 (SANTANDER - CAPITAL GIRO): Despesas financeiras (1x), Empréstimos (1x)
-- ── fim do detalhe dos CNPJs ambíguos ──────────────────────────────────

DO $$
DECLARE
  v_org_id uuid;
BEGIN
  SELECT id INTO v_org_id FROM organizations WHERE name = 'Timbre' LIMIT 1;
  IF v_org_id IS NULL THEN
    RAISE NOTICE 'Org "Timbre" not found — skipping cluster taxonomy reconciliation.';
    RETURN;
  END IF;

  -- ── Replace the cluster vocabulary ──────────────────────────────────────
  -- ON DELETE SET NULL on transaction_cluster_rules.cluster_category_id and
  -- pluggy_transactions.cluster_category_id means this is safe: old rows lose
  -- their category FK (their cluster_label text is untouched by this step),
  -- and both tables get explicitly re-pointed by the steps below anyway.
  DELETE FROM cluster_categories WHERE org_id = v_org_id;

  INSERT INTO cluster_categories (org_id, name, sort_order)
  SELECT v_org_id, x.name, x.sort_order
  FROM (VALUES
    ('Pessoal interno', 1),
    ('Pessoal temporário', 2),
    ('Pessoal terceiros', 3),
    ('Pessoal autônomos', 4),
    ('Demais gastos com pessoal', 5),
    ('Gastos diretoria', 6),
    ('Comissões', 7),
    ('Assessorias', 8),
    ('Serviços de terceiros', 9),
    ('Alugueis', 10),
    ('Locações de veículos e equipamentos', 11),
    ('Energia elétrica', 12),
    ('Telefonia e informática', 13),
    ('Combustíveis e lubrificantes', 14),
    ('Manutenções gerais', 15),
    ('Gastos gerais', 16),
    ('Imobilizado e consórcios', 17),
    ('Despesas de viagens', 18),
    ('Despesas financeiras', 19),
    ('Empréstimos', 20),
    ('Impostos e taxas', 21),
    ('Parcelamentos tributários', 22),
    ('Transferências entre contas', 23)
  ) AS x(name, sort_order);

  -- ── Replace the supplier/CNPJ -> cluster rule set ───────────────────────
  DELETE FROM transaction_cluster_rules WHERE org_id = v_org_id;

  INSERT INTO transaction_cluster_rules (org_id, supplier_name, cnpj, cluster_label, cluster_category_id)
  SELECT
    v_org_id,
    v.supplier_name,
    v.cnpj,
    cc.name,
    cc.id
  FROM (VALUES
    ('ASSOCIACAO BRASILEIRA DE CIMENTO PO', '60.950.433/0001-30', 'Pessoal temporário'),
    ('NITTO DENKO AMERICA LATINA LTDA', '04.140.522/0001-40', 'Pessoal temporário'),
    ('OLAM AGRICOLA LTDA - MUNIZ FREIRE', '07.028.528/0010-09', 'Pessoal temporário'),
    ('OLAM AGRICOLA LTDA - ESPIRITO SANTO', '07.028.528/0028-38', 'Pessoal temporário'),
    ('ID DO BRASIL LOGISTICA LTDA - RIO D', '04.416.849/0003-63', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0102-37', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0092-20', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0021-37', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0070-15', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0133-33', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0002-74', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0075-20', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0132-52', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0202-08', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0200-38', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0156-20', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0065-58', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0101-56', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0201-19', 'Pessoal temporário'),
    ('CEVA LOGISTICS LTDA - BRASILIA', '43.854.116/0096-61', 'Pessoal temporário'),
    ('NIBS PARTICIPACOES S.A.', '35.539.362/0003-00', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0024-80', 'Pessoal temporário'),
    ('C&A MODAS S.A. - FLS 775', '45.242.914/0182-25', 'Pessoal temporário'),
    ('C&A MODAS S.A. - FOS 380', '45.242.914/0070-29', 'Pessoal temporário'),
    ('ESPN DO BRASIL EVENTOS ESPORTIVOS L', '00.637.277/0001-20', 'Pessoal temporário'),
    ('OLAM AGRICOLA LTDA - SAO PAULO', '07.028.528/0046-10', 'Pessoal temporário'),
    ('THE WALT DISNEY COMPANY BRASIL LTDA', '73.042.962/0001-87', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BSC 700', '45.242.914/0025-74', 'Pessoal temporário'),
    ('C&A MODAS S.A. - IPS 645', '45.242.914/0100-89', 'Pessoal temporário'),
    ('OLAM AGRICOLA LTDA - EUNAPOLIS', '07.028.528/0058-53', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BEC 425', '45.242.914/0134-28', 'Pessoal temporário'),
    ('C&A MODAS S.A. - RES 470', '45.242.914/0039-70', 'Pessoal temporário'),
    ('C&A MODAS S.A. - PAC 300', '45.242.914/0008-73', 'Pessoal temporário'),
    ('C&A MODAS S.A - GRU 265', '45.242.914/0087-77', 'Pessoal temporário'),
    ('C&A MODAS S.A. - OSA 365', '45.242.914/0133-47', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SJC 230', '45.242.914/0044-37', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0016-70', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0074-49', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SPM 155', '45.242.914/0171-72', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0003-55', 'Pessoal temporário'),
    ('C&A MODAS S.A. - ANF 179', '45.242.914/0417-15', 'Pessoal temporário'),
    ('C&A MODAS S.A.- RSS 546', '45.242.914/0423-63', 'Pessoal temporário'),
    ('C&A MODAS S.A. - PAS 320', '45.242.914/0026-55', 'Pessoal temporário'),
    ('DIA BRASIL SOCIEDADE LIMITADA - MAT', '03.476.811/0001-51', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SPI 395', '45.242.914/0149-04', 'Pessoal temporário'),
    ('C&A MODAS S.A. - OSH 613', '45.242.914/0200-41', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SVS 253', '45.242.914/0184-97', 'Pessoal temporário'),
    ('TARANTO COMERCIAL IMPORTADORA E EXP', '02.156.423/0001-20', 'Pessoal temporário'),
    ('COMPANHIA DE CANETAS COMPACTOR', '30.742.555/0001-70', 'Pessoal temporário'),
    ('ASSB COMERCIO VAREJISTA DE DOCES LT', '17.611.014/0001-44', 'Pessoal temporário'),
    ('BRIGADERIA COMERCIO DE ALIMENTOS LT', '11.359.425/0001-08', 'Pessoal temporário'),
    ('C&A MODAS S.A. - FLI 195', '45.242.914/0145-80', 'Pessoal temporário'),
    ('C&A MODAS S.A. - JND 240', '45.242.914/0054-09', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SCS 197', '45.242.914/0254-34', 'Pessoal temporário'),
    ('C&A MODAS S.A. - MAT 709', '45.242.914/0324-81', 'Pessoal temporário'),
    ('C&A MODAS S.A. - TAM 330', '45.242.914/0079-67', 'Pessoal temporário'),
    ('C&A MODAS S.A. - NIT 560', '45.242.914/0040-03', 'Pessoal temporário'),
    ('WMB SUPERMERCADOS DO BRASIL LTDA -', '00.063.960/0122-98', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SBG 114', '45.242.914/0398-18', 'Pessoal temporário'),
    ('C&A MODAS S.A. - TJS 263', '45.242.914/0177-68', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CRP 479', '45.242.914/0425-25', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CBC 400', '45.242.914/0007-92', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BAU 383', '45.242.914/0190-35', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BAN 273', '45.242.914/0194-69', 'Pessoal temporário'),
    ('C&A MODAS S.A. - PLS 746', '45.242.914/0365-50', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CTL 601', '45.242.914/0469-46', 'Pessoal temporário'),
    ('C&A MODAS S.A. - STL 684', '45.242.914/0439-20', 'Pessoal temporário'),
    ('C&A MODAS S.A. - DQS 773', '45.242.914/0214-47', 'Pessoal temporário'),
    ('C&A MODAS S.A. - TRL 364', '45.242.914/0456-21', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CPW 585', '45.242.914/0125-37', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BHC 620', '45.242.914/0023-02', 'Pessoal temporário'),
    ('C&A MODAS S.A. - PAB 310', '45.242.914/0063-08', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SBC 190', '45.242.914/0050-85', 'Pessoal temporário'),
    ('C&A MODAS S.A. - GPA 723', '45.242.914/0312-48', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BAR 530', '45.242.914/0018-45', 'Pessoal temporário'),
    ('C&A MODAS S.A. - MAS 690', '45.242.914/0099-00', 'Pessoal temporário'),
    ('C&A MODAS S.A. - COP 500', '45.242.914/0005-20', 'Pessoal temporário'),
    ('C&A MODAS S.A.- JFC 615', '45.242.914/0169-58', 'Pessoal temporário'),
    ('C&A MODAS S.A.- MAV 696', '45.242.914/0347-78', 'Pessoal temporário'),
    ('C&A MODAS S.A.- SPE 735', '45.242.914/0178-49', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CPP 588', '45.242.914/0285-30', 'Pessoal temporário'),
    ('C&A MODAS S.A. - MAC 695', '45.242.914/0027-36', 'Pessoal temporário'),
    ('C&A MODAS S.A. - MAN 693', '45.242.914/0220-95', 'Pessoal temporário'),
    ('C&A MODAS S.A. - RAO 220', '45.242.914/0015-00', 'Pessoal temporário'),
    ('C&A MODAS S.A. - VVE 656', '45.242.914/0327-24', 'Pessoal temporário'),
    ('C&A MODAS S.A. - AJU 660', '45.242.914/0086-96', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BHZ 625', '45.242.914/0128-80', 'Pessoal temporário'),
    ('C&A MODAS S.A. - AJR 327', '45.242.914/0269-10', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BAS 311', '45.242.914/0451-17', 'Pessoal temporário'),
    ('C&A MODAS S.A. - REC 480', '45.242.914/0046-07', 'Pessoal temporário'),
    ('C&A MODAS S.A. - REM 753', '45.242.914/0274-88', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CPK 215', '45.242.914/0108-36', 'Pessoal temporário'),
    ('C&A MODAS S.A. - RET 750', '45.242.914/0078-86', 'Pessoal temporário'),
    ('C&A MODAS S.A. - NPA 466', '45.242.914/0362-07', 'Pessoal temporário'),
    ('C&A MODAS S.A. - ITJ 301', '45.242.914/0464-31', 'Pessoal temporário'),
    ('C&A MODAS S.A. - JOI 247', '45.242.914/0234-90', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SIS 186', '45.242.914/0303-57', 'Pessoal temporário'),
    ('C&A MODAS S.A. - PSB 187', '45.242.914/0248-96', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BVA 796', '45.242.914/0349-30', 'Pessoal temporário'),
    ('C&A MODAS S.A. - LIM 503', '45.242.914/0205-56', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CGE 225', '45.242.914/0129-60', 'Pessoal temporário'),
    ('C&A MODAS S.A. - OSU 611', '45.242.914/0403-10', 'Pessoal temporário'),
    ('C&A MODAS S.A. - STA 120', '45.242.914/0004-40', 'Pessoal temporário'),
    ('C&A MODAS S.A. - STS 150', '45.242.914/0022-21', 'Pessoal temporário'),
    ('C&A MODAS S.A - BON 393', '45.242.914/0191-16', 'Pessoal temporário'),
    ('C&A MODAS S.A. - LAG 774', '45.242.914/0432-54', 'Pessoal temporário'),
    ('C&A MODAS S.A. - IBI 100', '45.242.914/0002-88', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SJO 204', '45.242.914/0408-24', 'Pessoal temporário'),
    ('C&A MODAS S.A.- NIG 780', '45.242.914/0067-23', 'Pessoal temporário'),
    ('C&A MODAS S.A - IGT 180', '45.242.914/0049-41', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CFP 514', '45.242.914/0394-94', 'Pessoal temporário'),
    ('C&A MODAS S.A. - TTE 107', '45.242.914/0302-76', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SMO 153', '45.242.914/0245-43', 'Pessoal temporário'),
    ('C&A MODAS S.A. - JFS 603', '45.242.914/0187-30', 'Pessoal temporário'),
    ('C&A MODAS S.A. BHE 763', '45.242.914/0266-78', 'Pessoal temporário'),
    ('C&A LOJAS S.A. - VSE 658', '45.242.914/0258-68', 'Pessoal temporário'),
    ('ALVOAR LACTEOS NORDESTE S/A - FORTA', '10.483.444/0002-60', 'Pessoal temporário'),
    ('C&A MODAS S.A. - 607 BVB', '45.242.914/0227-61', 'Pessoal temporário'),
    ('C&A MODAS S.A. - RIB 436', '45.242.914/0368-00', 'Pessoal temporário'),
    ('C&A MODAS S.A. VGS 224', '45.242.914/0418-04', 'Pessoal temporário'),
    ('C&A MODAS S.A. - PAN 223', '45.242.914/0197-01', 'Pessoal temporário'),
    ('C&A MODAS S.A. - PTS 473', '45.242.914/0215-28', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CXS 563', '45.242.914/0224-19', 'Pessoal temporário'),
    ('C&A MODAS S.A. - MAU 135', '45.242.914/0119-99', 'Pessoal temporário'),
    ('C&A MODAS S.A. - MRB 140', '45.242.914/0021-40', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BUG 213', '45.242.914/0189-00', 'Pessoal temporário'),
    ('C&A MODAS S.A.- MUR 614', '45.242.914/0446-50', 'Pessoal temporário'),
    ('C&A MODAS S.A. - MTS 221', '45.242.914/0401-58', 'Pessoal temporário'),
    ('CIA BRASILEIRA DE DISTRIBUICAO - LJ', '47.508.411/1584-50', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BLK', '45.242.914/0488-09', 'Pessoal temporário'),
    ('C&A MODAS S.A. - JZN 683', '45.242.914/0267-59', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CAC 200', '45.242.914/0010-98', 'Pessoal temporário'),
    ('C&A MODAS S.A. - TAS 745', '45.242.914/0104-02', 'Pessoal temporário'),
    ('C&A MODAS S.A. - DIA 137', '45.242.914/0225-08', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CPC 665', '45.242.914/0175-04', 'Pessoal temporário'),
    ('C&A MODAS S.A. - AGT 129', '45.242.914/0345-06', 'Pessoal temporário'),
    ('C&A MODAS S.A. - IPT 659', '45.242.914/0351-54', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CBS 410', '45.242.914/0075-33', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CBG 415', '45.242.914/0135-09', 'Pessoal temporário'),
    ('C&A MODAS S.A. - GVS 177', '45.242.914/0237-33', 'Pessoal temporário'),
    ('C&A MODAS S.A. - TAB 145', '45.242.914/0092-34', 'Pessoal temporário'),
    ('C&A MODAS S.A. - NAM 765', '45.242.914/0148-23', 'Pessoal temporário'),
    ('C&A MODAS S.A. - MGG 397', '45.242.914/0282-98', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CBM 405', '45.242.914/0105-93', 'Pessoal temporário'),
    ('C&A MODAS S.A. - LOR 368', '45.242.914/0293-40', 'Pessoal temporário'),
    ('C&A MODAS S.A. - PRU 593', '45.242.914/0222-57', 'Pessoal temporário'),
    ('C&A MODAS SA. - SOR 175', '45.242.914/0155-52', 'Pessoal temporário'),
    ('C&A MODAS S.A. - TET 458', '45.242.914/0325-62', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CBJ 418', '45.242.914/0391-41', 'Pessoal temporário'),
    ('C&A MODAS S.A.- TIV 183', '45.242.914/0168-77', 'Pessoal temporário'),
    ('C&A MODAS S.A. - TER 448', '45.242.914/0358-20', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SCP 431', '45.242.914/0410-49', 'Pessoal temporário'),
    ('C&A MODAS S.A. - GOV 725', '45.242.914/0170-91', 'Pessoal temporário'),
    ('C&A MODAS S.A. - JSU 105', '45.242.914/0159-86', 'Pessoal temporário'),
    ('C&A MODAS S.A. - PGC 481', '45.242.914/0490-23', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SPS 250', '45.242.914/0065-61', 'Pessoal temporário'),
    ('C&A MODAS S.A. - NBM 313', '45.242.914/0199-73', 'Pessoal temporário'),
    ('C&A MODAS S.A. -  PWA 307', '45.242.914/0244-62', 'Pessoal temporário'),
    ('C&A MODAS S.A. - VSH 650', '45.242.914/0062-19', 'Pessoal temporário'),
    ('C&A MODAS S.A. - JRG', '45.242.914/0482-13', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SMI 281', '45.242.914/0453-89', 'Pessoal temporário'),
    ('OLAM AGRICOLA LTDA - SANTOS', '07.028.528/0057-72', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0182-11', 'Pessoal temporário'),
    ('C&A MODAS S.A. - FLC 777', '45.242.914/0284-50', 'Pessoal temporário'),
    ('SPAL INDUSTRIA BRASILEIRA DE BEBIDA', '61.186.888/0040-08', 'Pessoal temporário'),
    ('C&A MODAS S.A. - BLN', '45.242.914/0487-28', 'Pessoal temporário'),
    ('C&A MODAS S.A. - CNP 316', '45.242.914/0441-45', 'Pessoal temporário'),
    ('C&A MODAS S.A. - GYN 710', '45.242.914/0016-83', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SBO 453', '45.242.914/0172-53', 'Pessoal temporário'),
    ('C&A MODAS S.A. - RCF 413', '45.242.914/0196-20', 'Pessoal temporário'),
    ('C&A MODAS S.A. - NAS 575', '45.242.914/0147-42', 'Pessoal temporário'),
    ('C&A MODAS S.A. - RBV 477', '45.242.914/0279-92', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SVV 467', '45.242.914/0283-79', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SPB 794', '45.242.914/0395-75', 'Pessoal temporário'),
    ('C&A MODAS S.A. - RBS 784', '45.242.914/0343-44', 'Pessoal temporário'),
    ('C&A MODAS S.A. - SVN 793', '45.242.914/0243-81', 'Pessoal temporário'),
    ('RECEITA FEDERAL DO BRASIL - PARCELA', '00.394.460/0058-87', 'Parcelamentos tributários'),
    ('INST DE ESTUDOS DE PROTESTO', '45.876.117/0001-71', 'Impostos e taxas'),
    ('SAO PAULO TRIBUNAL DE JUSTICA', '51.174.001/0001-93', 'Impostos e taxas'),
    ('PREFEITURA DO MUNIC DE SAO PAULO', '46.395.000/0001-39', 'Impostos e taxas'),
    ('CENTRO AUTOMOTIVO TAPAJOS LTDA - PO', '61.585.519/0001-73', 'Combustíveis e lubrificantes'),
    ('EMBRATEL EMPRESA BRASILEIRA DE TELE', '33.530.486/0001-29', 'Telefonia e informática'),
    ('VIVO TELESP CELULAR', '02.558.157/0001-62', 'Telefonia e informática'),
    ('ZVOX TECNOLOGIA EM TELECOMUNICAÇÃO', '18.502.610/0001-59', 'Telefonia e informática'),
    ('ASSERTTEM ASSOCIAÇAO BRAS EMPRE', '62.804.661/0001-27', 'Demais gastos com pessoal'),
    ('EMPRESA BRASILEIRA DE CORREIOS E TE', '34.028.316/0031-29', 'Gastos gerais'),
    ('DAMA PAULISTA PANIFICADORA', '18.352.959/0001-51', 'Demais gastos com pessoal'),
    ('RESTAURANTE DUTRA', '27.751.075/0001-60', 'Demais gastos com pessoal'),
    ('ROMILSON JOSE DA SILVA', '***.295.***-**', 'Gastos gerais'),
    ('FERNANDO NAGAO ADVOGADOS ASSOCIADOS', '09.338.857/0001-90', 'Gastos gerais'),
    ('CALACATTA REVESTIMENTOS', '57.966.946/0001-24', 'Gastos gerais'),
    ('LILIAN GABRIELA PEREIRA', '***.745.***-**', 'Gastos gerais'),
    ('BLU''MUND CONFECCOES LTDA - EPP', '46.888.483/0001-03', 'Demais gastos com pessoal'),
    ('CONCEITO COMERCIO E ACESSÓRIOS LTDA', '48.003.262/0001-36', 'Demais gastos com pessoal'),
    ('SPLAV LAVANDERIA LTDA', '10.207.137/0001-75', 'Demais gastos com pessoal'),
    ('LOCAWEB LTDA', '02.351.877/0001-52', 'Manutenções gerais'),
    ('ASSISNET COM E SERV DE INFO', '73.558.934/0001-17', 'Manutenções gerais'),
    ('BELINI GLASS COMERCIO VAREJISTA DE', '19.632.837/0001-81', 'Manutenções gerais'),
    ('LUCIANO SANT''ANGELO', '***.550.***-**', 'Manutenções gerais'),
    ('CLIDINEI MENDES', '***.719.***-**', 'Manutenções gerais'),
    ('AO3 TECNOLOGIA LTDA (SAGE)', '64.555.626/0001-47', 'Manutenções gerais'),
    ('MULTI ESPAÇO SLF STORAGE', '16.953.917/0001-40', 'Alugueis'),
    ('RAMOS ADMINISTRACAO DE IMOVEIS E CO', '47.886.320/0001-54', 'Alugueis'),
    ('MARIO IZAIAS DE OLIVEIRA CONTABILID', '07.747.022/0001-69', 'Assessorias'),
    ('LOGGI TECNOLOGIA LTDA', '18.277.493/0001-77', 'Gastos gerais'),
    ('MARCOS VINICIUS PACIFICA SOUZA', '52.776.727/0001-69', 'Gastos gerais'),
    ('MARIA ELIANE DE SOUZA', '***.952.***-**', 'Gastos gerais'),
    ('ELETROPAULO METROPOLITANA ELETRICID', '61.695.227/0001-93', 'Energia elétrica'),
    ('COMPANHIA DE SANEAMENTO BÁSICO DO E', '43.776.517/0001-80', 'Gastos gerais'),
    ('LEAPFONE', '13.403.189/0007-09', 'Locações de veículos e equipamentos'),
    ('BR. MOBILE', '13.492.207/0001-72', 'Locações de veículos e equipamentos'),
    ('EDVALDO CARDOSO BRITO FILHO ME', '28.318.086/0001-14', 'Locações de veículos e equipamentos'),
    ('SINDEPRESTEM', '66.662.974/0001-49', 'Demais gastos com pessoal'),
    ('CLARO', '40.432.544/0001-47', 'Telefonia e informática'),
    ('UBER DO BRASIL TECNOLOGIA LTDA', '17.895.646/0001-87', 'Gastos gerais'),
    ('NUBE NUCLEO BRASILEIRO DE ESTAGIOS', '02.704.396/0001-83', 'Demais gastos com pessoal'),
    ('SABER INST BRASILEIRO DE APRENDIZAG', '18.065.564/0001-78', 'Demais gastos com pessoal'),
    ('DANIELA OLIVEIRA BORGES', '59.418.270/0001-60', 'Serviços de terceiros'),
    ('VIVIANE DOS SANTOS', '46.055.813/0001-80', 'Serviços de terceiros'),
    ('ED CARLOS DE OLIVEIRA BORGES', '47.152.460/0001-07', 'Serviços de terceiros'),
    ('DIJANILSON BITENCUR CONCEIÇÃO', '***.000.***-**', 'Serviços de terceiros'),
    ('ANA CAROLINA BALMANT', '***.187.***-**', 'Serviços de terceiros'),
    ('DANUBIO GARRIDO OLIVEIRA - MITZVAH', '***.006.***-**', 'Serviços de terceiros'),
    ('ESCOLHA CERTA ESPECIALISTA EM FOLHA', '22.243.929/0001-84', 'Serviços de terceiros'),
    ('MERCADOPAGO.COM REPRESENTAÇÕES LTDA', '10.573.521/0001-91', 'Gastos gerais'),
    ('LUCIANO PEREIRA', '***.975.***-**', 'Despesas de viagens'),
    ('LOCALIZA FLEET SA', '02.286.479/0001-08', 'Locações de veículos e equipamentos'),
    ('CONCESSIONARIA AEROPORTO INT. DE GU', '15.578.569/0001-06', 'Demais gastos com pessoal'),
    ('THALYA GONZAGA DOS SANTOS - IPRESEN', '54.850.504/0001-20', 'Gastos gerais'),
    ('MARIA RAFAELA CAMPOS DA SILVA', '***.018.***-**', 'Gastos gerais'),
    ('PIX MIDIA SOLUCOES EM TECNOLOGIA LT', '18.945.393/0001-71', 'Imobilizado e consórcios'),
    ('AGENDOR SERVIÇOS DE INTERNET LTDA', '15.515.900/0001-49', 'Imobilizado e consórcios'),
    ('MOB2CON SOLUÇÕES TECNOLOGICAS LTDA', '22.311.442/0001-91', 'Imobilizado e consórcios'),
    ('SAILE SOFTWARE SOLUÇÕES LTDA', '56.391.595/0001-08', 'Imobilizado e consórcios'),
    ('PONTO ICARUS - PSAINFO PRESTAÇÃO DE', '21.935.427/0001-51', 'Imobilizado e consórcios'),
    ('HOSTGATOR BRASIL LTDA', '15.754.475/0001-40', 'Imobilizado e consórcios'),
    ('LOW COST GERENCIAMENTO DE SERVIÇO L', '01.482.939/0002-83', 'Imobilizado e consórcios'),
    ('MIBIA DIGITAL LTDA', '37.617.938/0001-65', 'Imobilizado e consórcios'),
    ('SPEEDIO IO SERVIÇOS ESPECIALIZADOS', '21.071.712/0001-71', 'Imobilizado e consórcios'),
    ('UMBERTO BENATTI NETO', '***.160.***-**', 'Gastos diretoria'),
    ('JUSCELIA SOUZA DA SILVA', '***.030.***-**', 'Pessoal interno'),
    ('SONIA MARIA MENEZES', '***.965.***-**', 'Pessoal interno'),
    ('NOVA EMPREENDIMENTOS HOTELEIROS LTD', '08.364.485/0002-95', 'Pessoal autônomos'),
    ('VILA GALE BRASIL - ATIVIDADES HOTEL', '04.027.102/0003-13', 'Pessoal autônomos'),
    ('IBR HOTELARIA LTDA - IBIS STYLE', '21.222.685/0001-90', 'Pessoal autônomos'),
    ('BRAF EMPREENDIMENTOS HOTELEIROS LTD', '12.020.066/0001-22', 'Pessoal autônomos'),
    ('CONDOMINIO NAVEGANTES RESIDENCE HOT', '02.950.254/0001-04', 'Pessoal autônomos'),
    ('LUANA LEAL DE ALMEIDA', '***.663.***-**', 'Pessoal interno'),
    ('AMIL ASSISTENCIA MEDICA INTERNACION', '29.309.127/0026-27', 'Pessoal interno'),
    ('TALIMPO COMERCIO PRODUTOS DE LIMPEZ', '11.831.930/0003-75', 'Gastos gerais'),
    ('EXAMED MEDICINA OCUPACIONAL', '24.842.753/0002-93', 'Demais gastos com pessoal'),
    ('MED PREV MEDICINA PREVENTIVA', '01.053.751/0001-39', 'Demais gastos com pessoal'),
    ('J GONCALVES NETO SERVICOS OCUPACION', '30.152.437/0001-01', 'Demais gastos com pessoal'),
    ('FX CONSULTORIA EM MEDICINA OCUPACIO', '29.947.287/0001-43', 'Demais gastos com pessoal'),
    ('CASSIS SAÚDE OCUPACIONAL S/C LTDA.', '02.327.325/0001-09', 'Demais gastos com pessoal'),
    ('PETRA MEDICINA DO TRABALHO LTDA', '13.909.994/0001-05', 'Demais gastos com pessoal'),
    ('BRK GERENCIAMENTO DE RISCOS LTDA', '06.888.683/0001-41', 'Demais gastos com pessoal'),
    ('FLAVIO BEZERRA DOS SANTOS', '***.364.***-**', 'Comissões'),
    ('KFK COMERCIO DE TINTAS E FERRAGENS', '96.418.587/0001-22', 'Manutenções gerais'),
    ('BANCO ITAU S/A. - CONSORCIO', '00.000.776/0001-01', 'Imobilizado e consórcios'),
    ('DAHUA TECHNOLOGY BRASIL COM. E SERV', '22.980.836/0001-32', 'Pessoal terceiros'),
    ('ALVOAR LACTEOS S/A', '21.992.946/0006-66', 'Pessoal terceiros'),
    ('CAFE FAZENDA SERTAOZINHO LTDA', '07.187.796/0004-25', 'Pessoal terceiros'),
    ('DENTALPAR ASSISTENCIA ODONTOLOGICA', '02.156.150/0001-14', 'Pessoal terceiros'),
    ('BEM MAIS GESTORA DE PLANOS DE BENEF', '19.161.341/0001-77', 'Pessoal terceiros'),
    ('AQUARIUS SBC EDITORA GRAFICA LTDA', '00.618.809/0001-81', 'Demais gastos com pessoal'),
    ('SORAIA CRISTINA BARBOSA', '***.247.***-**', 'Gastos diretoria'),
    ('VIVIANE CASTILHO COELHO', '***.885.***-**', 'Gastos diretoria'),
    ('FETT ADVOGADOS ASSOCIADOS', '21.859.431/0001-88', 'Demais gastos com pessoal'),
    ('MINISTERIO DA FAZENDA  - SECR. DO T', '00.394.460/0409-50', 'Demais gastos com pessoal'),
    ('AKAD SEGUROS S.A', '14.868.712/0001-31', 'Demais gastos com pessoal'),
    ('LEONARDO JOSE RIO', '***.948.***-**', 'Demais gastos com pessoal'),
    ('ELISANGELA DE ANDRADE PRADO', '***.002.***-**', 'Demais gastos com pessoal'),
    ('ARGENTON E QUEIROZ ADVOGADOS ASSOCI', '07.959.358/0001-95', 'Demais gastos com pessoal'),
    ('POTTENCIAL SEGURADORA S/A', '11.699.534/0001-74', 'Demais gastos com pessoal'),
    ('ROQUE LEÃO SOCIEDADE DE ADVOGADOS', '11.150.017/0001-41', 'Demais gastos com pessoal'),
    ('DEVITO E SILVA SOCIEDADE DE ADVOGAD', '14.742.842/0001-23', 'Demais gastos com pessoal')
  ) AS v(supplier_name, cnpj, cluster_label)
  JOIN cluster_categories cc ON cc.org_id = v_org_id AND cc.name = v.cluster_label;

  -- ── Un-classify existing rows on the old taxonomy ───────────────────────
  -- Rows already tagged by the old rule/AI passes point at cluster labels
  -- that mostly no longer exist as categories; clearing them lets the next
  -- "Classificar tudo" run reclassify against the new rules/vocabulary above.
  -- Manual corrections (cluster_source = 'manual') are left alone — those are
  -- explicit user overrides, not guesses this migration should discard.
  UPDATE pluggy_transactions
  SET cluster_category_id = NULL,
      cluster_label = NULL,
      cluster_source = NULL,
      cluster_classified_at = NULL
  WHERE org_id = v_org_id
    AND cluster_source IN ('rule', 'ai');
END $$;
