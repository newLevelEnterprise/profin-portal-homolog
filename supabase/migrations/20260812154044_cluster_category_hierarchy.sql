-- Cluster / sub-cluster hierarchy: lets an org group related clusters under a
-- parent (e.g. "Pessoal" grouping "Pessoal interno", "Pessoal temporário",
-- "Pessoal autônomos"), so "Distribuição por cluster" can show the parent-level
-- bars and drill into the children on click, instead of every fine-grained
-- cluster competing for its own bar.
--
-- Deliberately capped at two levels (parent -> children, no grandchildren):
-- the ask was a single grouping layer, and a trigger below rejects anything
-- that would create a third level rather than silently allowing it and
-- leaving the UI to guess how deep to render.

ALTER TABLE IF EXISTS cluster_categories
  ADD COLUMN IF NOT EXISTS parent_cluster_id uuid REFERENCES cluster_categories(id) ON DELETE SET NULL;

ALTER TABLE cluster_categories
  DROP CONSTRAINT IF EXISTS cluster_categories_no_self_parent;
ALTER TABLE cluster_categories
  ADD CONSTRAINT cluster_categories_no_self_parent CHECK (parent_cluster_id IS NULL OR parent_cluster_id <> id);

CREATE INDEX IF NOT EXISTS idx_cluster_categories_parent ON cluster_categories (parent_cluster_id);

CREATE OR REPLACE FUNCTION public.enforce_cluster_category_two_level_depth()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_has_parent boolean;
  row_has_children boolean;
BEGIN
  IF NEW.parent_cluster_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT parent_cluster_id IS NOT NULL INTO parent_has_parent
  FROM cluster_categories WHERE id = NEW.parent_cluster_id;

  IF parent_has_parent THEN
    RAISE EXCEPTION 'cluster_categories: parent cluster % is itself a child — only two levels are supported', NEW.parent_cluster_id;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM cluster_categories WHERE parent_cluster_id = NEW.id
  ) INTO row_has_children;

  IF row_has_children THEN
    RAISE EXCEPTION 'cluster_categories: % already has children of its own and cannot become a child cluster', NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cluster_categories_two_level_depth ON cluster_categories;
CREATE TRIGGER cluster_categories_two_level_depth
  BEFORE INSERT OR UPDATE OF parent_cluster_id ON cluster_categories
  FOR EACH ROW EXECUTE FUNCTION public.enforce_cluster_category_two_level_depth();
