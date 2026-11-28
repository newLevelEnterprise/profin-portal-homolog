-- financial_schema_nodes: configurable account structure per org
CREATE TABLE IF NOT EXISTS financial_schema_nodes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  parent_id   uuid REFERENCES financial_schema_nodes(id) ON DELETE SET NULL,
  name        text NOT NULL,
  statement   text NOT NULL CHECK (statement IN ('dre','balanco','dfc')),
  node_type   text NOT NULL DEFAULT 'analytic' CHECK (node_type IN ('analytic','synthetic')),
  description text,
  examples    text,
  formula     text,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE financial_schema_nodes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org members can read schema nodes" ON financial_schema_nodes;
CREATE POLICY "org members can read schema nodes"
  ON financial_schema_nodes FOR SELECT
  USING (org_id IN (SELECT org_id FROM profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "org admins can manage schema nodes" ON financial_schema_nodes;
CREATE POLICY "org admins can manage schema nodes"
  ON financial_schema_nodes FOR ALL
  USING (
    org_id IN (
      SELECT org_id FROM profiles WHERE id = auth.uid() AND role IN ('Admin','Financeiro')
    )
  );

-- document_classifications: AI classification output per document
CREATE TABLE IF NOT EXISTS document_classifications (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id       uuid NOT NULL UNIQUE REFERENCES documents(id) ON DELETE CASCADE,
  org_id            uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  classified_values jsonb,
  status            text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','processando','concluido','erro')),
  error_message     text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE document_classifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org members can read classifications" ON document_classifications;
CREATE POLICY "org members can read classifications"
  ON document_classifications FOR SELECT
  USING (org_id IN (SELECT org_id FROM profiles WHERE id = auth.uid()));

DROP POLICY IF EXISTS "org members can manage classifications" ON document_classifications;
CREATE POLICY "org members can manage classifications"
  ON document_classifications FOR ALL
  USING (
    org_id IN (
      SELECT org_id FROM profiles WHERE id = auth.uid() AND role IN ('Admin','Financeiro')
    )
  );
