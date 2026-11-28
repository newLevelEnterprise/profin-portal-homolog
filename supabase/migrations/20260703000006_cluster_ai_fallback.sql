-- Allows cluster_source to record an AI-driven classification, not just a
-- supplier-rule match. Previously a transaction from an unknown supplier
-- was left unclustered forever (no AI fallback, "by design"); now
-- classify-transactions falls back to AI against the org's cluster_categories
-- list when no rule matches, and auto-creates a rule for that supplier so
-- future transactions from the same counterparty hit the deterministic path.
ALTER TABLE IF EXISTS pluggy_transactions
  DROP CONSTRAINT IF EXISTS pluggy_transactions_cluster_source_check;

ALTER TABLE IF EXISTS pluggy_transactions
  ADD CONSTRAINT pluggy_transactions_cluster_source_check
  CHECK (cluster_source IS NULL OR cluster_source IN ('rule', 'ai'));
