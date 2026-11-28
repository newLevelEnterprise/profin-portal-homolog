-- Open Finance transaction classification: two independent, configurable
-- classification axes every synced transaction should carry.
--
-- 1) "Posição por Natureza" — a flat, org-configurable category list (like
--    financial_schema_nodes but with no analytic/synthetic/formula split).
--    An AI agent reads the transaction description and picks one of these.
-- 2) Cluster rules — a per-supplier (name + CNPJ) mapping to a desired
--    display label, imported from the client's own spreadsheet. When a
--    transaction's counterparty matches a rule, that rule wins over the AI
--    guess (deterministic, no LLM call needed).

-- ── nature_position_categories ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS nature_position_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        text NOT NULL,
  description text,
  examples    text,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE nature_position_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org members can read nature categories" ON nature_position_categories;
CREATE POLICY "org members can read nature categories"
  ON nature_position_categories FOR SELECT
  USING (org_id IN (SELECT org_id FROM profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "org admins can manage nature categories" ON nature_position_categories;
CREATE POLICY "org admins can manage nature categories"
  ON nature_position_categories FOR ALL
  USING (
    org_id IN (
      SELECT org_id FROM profiles WHERE id = auth.uid() AND role IN ('Admin','Financeiro')
    )
  );

-- Single source of truth for the default category list, mirroring the
-- get_default_schema_nodes() pattern — settings.js and classify-transactions
-- both seed from here instead of duplicating the list.
CREATE OR REPLACE FUNCTION public.get_default_nature_categories()
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('name','Pessoal interno','description','Pagamentos de folha, retiradas e adiantamentos a funcionários próprios (CLT)','sort_order',1),
    jsonb_build_object('name','Pessoal temporário','description','Pagamentos a empresas de mão de obra temporária ou trabalhadores temporários','sort_order',2),
    jsonb_build_object('name','Pessoal terceiros','description','Pagamentos a prestadores de serviço terceirizados que atuam como mão de obra','sort_order',3),
    jsonb_build_object('name','Pessoal autônomos','description','Pagamentos a profissionais autônomos (RPA, recibo de autônomo)','sort_order',4),
    jsonb_build_object('name','Demais gastos com pessoal','description','Benefícios, exames admissionais, acordos trabalhistas e outros custos de pessoal não classificados acima','sort_order',5),
    jsonb_build_object('name','Gastos diretoria','description','Retiradas, reembolsos e despesas de sócios e diretores','sort_order',6),
    jsonb_build_object('name','Comissões','description','Comissões pagas a vendedores, representantes ou parceiros comerciais','sort_order',7),
    jsonb_build_object('name','Assessorias','description','Honorários de assessorias jurídicas, contábeis, financeiras ou de consultoria','sort_order',8),
    jsonb_build_object('name','Serviços de terceiros','description','Prestação de serviços gerais de terceiros não ligados a mão de obra ou assessoria','sort_order',9),
    jsonb_build_object('name','Alugueis','description','Pagamento de aluguel de imóveis, salas, galpões ou boxes','sort_order',10),
    jsonb_build_object('name','Locações de veículos e equipamentos','description','Locação de veículos, máquinas e equipamentos','sort_order',11),
    jsonb_build_object('name','Energia elétrica','description','Contas de energia elétrica','sort_order',12),
    jsonb_build_object('name','Telefonia e informática','description','Telefonia, internet, softwares e serviços de TI','sort_order',13),
    jsonb_build_object('name','Combustíveis e lubrificantes','description','Combustível e lubrificantes de veículos da frota','sort_order',14),
    jsonb_build_object('name','Manutenções gerais','description','Manutenção predial, de equipamentos e de veículos','sort_order',15),
    jsonb_build_object('name','Gastos gerais','description','Despesas administrativas gerais não classificadas nas demais categorias (água, condomínio, material de escritório etc.)','sort_order',16),
    jsonb_build_object('name','Imobilizado e consórcios','description','Compra de ativo imobilizado e parcelas de consórcio','sort_order',17),
    jsonb_build_object('name','Despesas de viagens','description','Passagens, hospedagem e despesas de viagens a trabalho','sort_order',18),
    jsonb_build_object('name','Despesas financeiras','description','Juros, tarifas bancárias, IOF e demais encargos financeiros','sort_order',19),
    jsonb_build_object('name','Empréstimos','description','Captação ou pagamento de empréstimos e financiamentos','sort_order',20),
    jsonb_build_object('name','Impostos e taxas','description','Impostos e taxas correntes (ISS, PIS, COFINS, taxas municipais etc.)','sort_order',21),
    jsonb_build_object('name','Parcelamentos tributários','description','Parcelas de parcelamentos tributários (REFIS e similares)','sort_order',22),
    jsonb_build_object('name','Transferências entre contas','description','Transferências entre contas bancárias da própria empresa — não representam receita nem despesa','sort_order',23)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_default_nature_categories() TO authenticated;

-- ── transaction_cluster_rules ──────────────────────────────────────────────
-- One row per known supplier/client, imported from the org's own spreadsheet.
-- cluster_label is denormalized (kept even if category_id is later deleted)
-- so display never breaks on a category rename/removal.
CREATE TABLE IF NOT EXISTS transaction_cluster_rules (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  supplier_name   text NOT NULL,
  cnpj            text,
  historico_hint  text,
  category_id     uuid REFERENCES nature_position_categories(id) ON DELETE SET NULL,
  cluster_label   text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cluster_rules_org_cnpj ON transaction_cluster_rules (org_id, cnpj);
CREATE INDEX IF NOT EXISTS idx_cluster_rules_org_supplier ON transaction_cluster_rules (org_id, lower(supplier_name));

ALTER TABLE transaction_cluster_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org members can read cluster rules" ON transaction_cluster_rules;
CREATE POLICY "org members can read cluster rules"
  ON transaction_cluster_rules FOR SELECT
  USING (org_id IN (SELECT org_id FROM profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "org admins can manage cluster rules" ON transaction_cluster_rules;
CREATE POLICY "org admins can manage cluster rules"
  ON transaction_cluster_rules FOR ALL
  USING (
    org_id IN (
      SELECT org_id FROM profiles WHERE id = auth.uid() AND role IN ('Admin','Financeiro')
    )
  );

-- ── pluggy_transactions: classification result columns ─────────────────────
-- The pluggy_transactions table itself isn't defined in this repo's migration
-- history (provisioned outside it), so guard with IF EXISTS/IF NOT EXISTS.
ALTER TABLE IF EXISTS pluggy_transactions
  ADD COLUMN IF NOT EXISTS nature_category_id   uuid REFERENCES nature_position_categories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS nature_category_name text,
  ADD COLUMN IF NOT EXISTS cluster_label        text,
  ADD COLUMN IF NOT EXISTS classification_source text CHECK (classification_source IN ('cluster_rule','ai','manual')),
  ADD COLUMN IF NOT EXISTS classified_at         timestamptz;
