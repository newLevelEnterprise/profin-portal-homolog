-- Corrects a mismodeling in 20260703000001: "Posição por Natureza" is the
-- existing FCO/FCI/FCF cash-flow classification already computed client-side
-- in openfinance-dashboard.js (OF_CASHFLOW_TYPES) — not a client-specific
-- chart of accounts. The granular client-specific chart of accounts (the
-- "Histórico" codes from the client's spreadsheet, e.g. "005031-ALUGUEIS")
-- is actually what "clusterização de fornecedores" should assign transactions
-- to. This migration re-seeds nature defaults to the 3 real buckets and
-- introduces a separate, dedicated table for the granular cluster list that
-- transaction_cluster_rules should reference instead.

-- ── nature_position_categories: fix defaults to the real FCO/FCI/FCF axis ───
ALTER TABLE nature_position_categories
  ADD COLUMN IF NOT EXISTS code text CHECK (code IS NULL OR code IN ('FCO','FCI','FCF'));

-- Wrong 23-item chart-of-accounts defaults were seeded by the previous
-- migration; this feature has no real org usage yet, so it's safe to clear
-- and let orgs lazily reseed from the corrected default list below.
-- (plain DELETE, not TRUNCATE — pluggy_transactions.nature_category_id has a
-- live FK into this table, which blocks TRUNCATE even on an empty table;
-- DELETE respects the FK's ON DELETE SET NULL instead of erroring.)
DELETE FROM nature_position_categories;

CREATE OR REPLACE FUNCTION public.get_default_nature_categories()
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('name','Operacional (FCO)','code','FCO','description','Receitas e despesas do dia a dia da operação: vendas, fornecedores, folha, impostos correntes, tarifas bancárias','sort_order',1),
    jsonb_build_object('name','Investimento (FCI)','code','FCI','description','Compra/venda de ativos fixos, aplicações financeiras, aquisições e imobilizado','sort_order',2),
    jsonb_build_object('name','Financiamento (FCF)','code','FCF','description','Captação/pagamento de empréstimos e financiamentos, aportes de sócios, distribuição de lucros/dividendos','sort_order',3)
  );
$$;

-- pluggy_transactions: the code (FCO/FCI/FCF) is what the client's existing
-- cashflow classification pipeline (ofClassifyTransactionByKeywords) should
-- prefer over its own keyword heuristics when present.
ALTER TABLE IF EXISTS pluggy_transactions
  ADD COLUMN IF NOT EXISTS ai_cashflow_type text CHECK (ai_cashflow_type IS NULL OR ai_cashflow_type IN ('FCO','FCI','FCF'));

-- ── cluster_categories: the client-specific granular account list ──────────
-- (imported from the client's own spreadsheet "Histórico" column — e.g.
-- "005031-ALUGUEIS" — one per accounting sub-account they already track).
CREATE TABLE IF NOT EXISTS cluster_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code        text,
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cluster_categories_org ON cluster_categories (org_id);

ALTER TABLE cluster_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org members can read cluster categories" ON cluster_categories;
CREATE POLICY "org members can read cluster categories"
  ON cluster_categories FOR SELECT
  USING (org_id IN (SELECT org_id FROM profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "org admins can manage cluster categories" ON cluster_categories;
CREATE POLICY "org admins can manage cluster categories"
  ON cluster_categories FOR ALL
  USING (
    org_id IN (
      SELECT org_id FROM profiles WHERE id = auth.uid() AND role IN ('Admin','Financeiro')
    )
  );

CREATE OR REPLACE FUNCTION public.get_default_cluster_categories()
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('code','000001','name','JUROS PAGOS','sort_order',1),
    jsonb_build_object('code','000004','name','JUROS BANCARIOS','sort_order',2),
    jsonb_build_object('code','001001','name','LIQUIDO DE ADIANTAMENTO - TEMPORARIOS','sort_order',3),
    jsonb_build_object('code','001002','name','LIQUIDO DE PAGAMENTO - TEMPORARIOS','sort_order',4),
    jsonb_build_object('code','001004','name','LIQUIDO DE RESCISAO - TEMPORARIOS','sort_order',5),
    jsonb_build_object('code','002004','name','VALE REFEICAO - TEMPORARIOS','sort_order',6),
    jsonb_build_object('code','002010','name','SEGURO DE VIDA - TEMPORÁRIOS','sort_order',7),
    jsonb_build_object('code','003003','name','INSS - TEMPORARIOS','sort_order',8),
    jsonb_build_object('code','003009','name','PARCELAMENTO REFIS - TEMPORARIOS','sort_order',9),
    jsonb_build_object('code','004006','name','IMPOSTOS E TAXAS DIVERSAS - TEMPORARIOS','sort_order',10),
    jsonb_build_object('code','004014','name','ISS - SOBRE NOTAS FISCAIS','sort_order',11),
    jsonb_build_object('code','005002','name','ESTACIONAMENTO','sort_order',12),
    jsonb_build_object('code','005004','name','COMBUSTIVEIS E LUBRIFICANTES','sort_order',13),
    jsonb_build_object('code','005005','name','TELEFONIA','sort_order',14),
    jsonb_build_object('code','005006','name','CONTRIBUICAO ASSOCIATIVA','sort_order',15),
    jsonb_build_object('code','005007','name','CORREIOS','sort_order',16),
    jsonb_build_object('code','005008','name','DESPESAS ALIMENTACAO','sort_order',17),
    jsonb_build_object('code','005011','name','DESPESAS DIVERSAS','sort_order',18),
    jsonb_build_object('code','005015','name','UNIFORMES E EPI´S','sort_order',19),
    jsonb_build_object('code','005022','name','MANUTENCOES INFORMATICA','sort_order',20),
    jsonb_build_object('code','005025','name','MANUTENCOES PREDIAL','sort_order',21),
    jsonb_build_object('code','005026','name','MANUTENCOES DE SOFTWARES','sort_order',22),
    jsonb_build_object('code','005031','name','ALUGUEIS','sort_order',23),
    jsonb_build_object('code','005035','name','HONORARIOS CONTABEIS','sort_order',24),
    jsonb_build_object('code','005039','name','FRETES / MOTOBOY','sort_order',25),
    jsonb_build_object('code','005040','name','CONSUMO ENERGIA ELETRICA','sort_order',26),
    jsonb_build_object('code','005041','name','CONSUMO AGUA - SABESP','sort_order',27),
    jsonb_build_object('code','005043','name','LOCACAO DE EQUIPAMENTOS','sort_order',28),
    jsonb_build_object('code','005047','name','CONTRIBUIÇÃO ASSISTENCIAL / NEGOCIAL','sort_order',29),
    jsonb_build_object('code','005054','name','TELEFONIA  MOVEL','sort_order',30),
    jsonb_build_object('code','005058','name','PIS','sort_order',31),
    jsonb_build_object('code','005059','name','COFINS','sort_order',32),
    jsonb_build_object('code','005060','name','PIS/COFINS/CSLL -  S/NF FORNECEDOR','sort_order',33),
    jsonb_build_object('code','005063','name','TRANSPORTE/TAXI','sort_order',34),
    jsonb_build_object('code','005067','name','MENOR APRENDIZ','sort_order',35),
    jsonb_build_object('code','005068','name','PRESTACAO DE SERVICOS','sort_order',36),
    jsonb_build_object('code','005070','name','PRESTAÇÃO DE SERVIÇOS PJ','sort_order',37),
    jsonb_build_object('code','005071','name','INSUMOS','sort_order',38),
    jsonb_build_object('code','005073','name','DESPESAS DE REEMBOLSO VISITA / KM / PEDAGIO','sort_order',39),
    jsonb_build_object('code','005074','name','LOCAÇÃO DE VEICULOS','sort_order',40),
    jsonb_build_object('code','006005','name','JUROS BANCARIOS','sort_order',41),
    jsonb_build_object('code','006011','name','CAPITAL DE GIRO SANTANDER','sort_order',42),
    jsonb_build_object('code','006034','name','CAPITAL DE GIRO - SAFRA','sort_order',43),
    jsonb_build_object('code','006035','name','DESCONTO EMPRESTIMO E CONSIGNADO FGTS','sort_order',44),
    jsonb_build_object('code','006036','name','CAPITAL DE GIRO - BANCO BS2','sort_order',45),
    jsonb_build_object('code','007003','name','PALESTRAS / CURSOS','sort_order',46),
    jsonb_build_object('code','007004','name','BRINDES','sort_order',47),
    jsonb_build_object('code','008004','name','SOFTWARE (CESSÃO DE USO)','sort_order',48),
    jsonb_build_object('code','010007','name','IPVA - PRO LABORE','sort_order',49),
    jsonb_build_object('code','010021','name','CARTAO DE CREDITO - PRO LABORE','sort_order',50),
    jsonb_build_object('code','010036','name','IRRF - PRO LABORE','sort_order',51),
    jsonb_build_object('code','011002','name','LIQUIDO DE PAGAMENTO - INTERNOS','sort_order',52),
    jsonb_build_object('code','011005','name','LIQUIDO SALARIOS AUTONOMOS','sort_order',53),
    jsonb_build_object('code','011006','name','FERIAS - INTERNOS','sort_order',54),
    jsonb_build_object('code','011009','name','AJUDA DE CUSTOS - INTERNOS','sort_order',55),
    jsonb_build_object('code','013001','name','ASSISTENCIA MEDICA - INTERNOS','sort_order',56),
    jsonb_build_object('code','014005','name','MATERIAL LIMPEZA E COPA','sort_order',57),
    jsonb_build_object('code','014006','name','SEGUROS','sort_order',58),
    jsonb_build_object('code','014008','name','EXAMES ADMISSIONAIS','sort_order',59),
    jsonb_build_object('code','014009','name','INFORMACOES CADASTRAIS','sort_order',60),
    jsonb_build_object('code','014010','name','COMISSAO UNIDADES DE APOIO','sort_order',61),
    jsonb_build_object('code','014012','name','MANUTENÇÃO / CONSERVAÇÃO','sort_order',62),
    jsonb_build_object('code','014015','name','CONSORCIO ITAU','sort_order',63),
    jsonb_build_object('code','016001','name','LIQUIDO DE ADIANTAMENTO - CLT / TERCEIROS','sort_order',64),
    jsonb_build_object('code','016002','name','LIQUIDO DE PAGAMENTO - CLT / TERCEIROS','sort_order',65),
    jsonb_build_object('code','017002','name','ASSISTENCIA ODONTOLOGICA - CLT / TERCEIROS','sort_order',66),
    jsonb_build_object('code','017004','name','VALE REFEICAO - CLT / TERCEIROS','sort_order',67),
    jsonb_build_object('code','018007','name','CONTRIBUICAO SINDICAL - CLT / TERCEIROS','sort_order',68),
    jsonb_build_object('code','018009','name','PARCELAMENTO REFIS - CLT / TERCEIROS','sort_order',69),
    jsonb_build_object('code','060004','name','ACORDO - PENSÃO TRABALHISTA VITALICIA','sort_order',70),
    jsonb_build_object('code','070001','name','RETIRADAS - SORAIA','sort_order',71),
    jsonb_build_object('code','070002','name','RETIRADA - VIVIANE','sort_order',72),
    jsonb_build_object('code','400010','name','CAP.GIRO ITAU (102024)','sort_order',73),
    jsonb_build_object('code','400017','name','PERT - PARCELA - PREVIDENCIARIO','sort_order',74),
    jsonb_build_object('code','400019','name','CAPITAL DE GIRO ITAÚ - 30/07/2025','sort_order',75),
    jsonb_build_object('code','999996','name','ACORDOS PROCESSOS TRABALHISTAS','sort_order',76),
    jsonb_build_object('code','999998','name','TRANSFERENCIA ENTRE CONTAS','sort_order',77)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_default_cluster_categories() TO authenticated;

-- ── transaction_cluster_rules: repoint category FK from nature to cluster ──
-- (table has no real rows yet — this feature shipped minutes ago — so a
-- straight column rename + FK swap is safe.)
ALTER TABLE transaction_cluster_rules DROP CONSTRAINT IF EXISTS transaction_cluster_rules_category_id_fkey;
ALTER TABLE transaction_cluster_rules RENAME COLUMN category_id TO cluster_category_id;
ALTER TABLE transaction_cluster_rules
  ADD CONSTRAINT transaction_cluster_rules_cluster_category_id_fkey
  FOREIGN KEY (cluster_category_id) REFERENCES cluster_categories(id) ON DELETE SET NULL;

-- ── pluggy_transactions: decouple nature vs. cluster classification tracking
-- so both axes can be (re)computed independently instead of sharing one
-- classification_source/classified_at pair.
ALTER TABLE IF EXISTS pluggy_transactions
  DROP COLUMN IF EXISTS classification_source,
  DROP COLUMN IF EXISTS classified_at,
  ADD COLUMN IF NOT EXISTS cluster_category_id uuid REFERENCES cluster_categories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS nature_source text CHECK (nature_source IS NULL OR nature_source = 'ai'),
  ADD COLUMN IF NOT EXISTS nature_classified_at timestamptz,
  ADD COLUMN IF NOT EXISTS cluster_source text CHECK (cluster_source IS NULL OR cluster_source = 'rule'),
  ADD COLUMN IF NOT EXISTS cluster_classified_at timestamptz;
