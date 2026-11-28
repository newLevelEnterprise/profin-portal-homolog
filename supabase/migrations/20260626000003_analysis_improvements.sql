-- Add Claude API message ID to document_analyses
ALTER TABLE public.document_analyses
  ADD COLUMN IF NOT EXISTS claude_session_id text;

-- Trigger: overwrite uploaded_by_name with the real name from profiles on INSERT
-- so the client can never send a wrong/spoofed name.
CREATE OR REPLACE FUNCTION public.sync_document_uploader_name()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_name text;
BEGIN
  IF NEW.uploaded_by IS NOT NULL THEN
    SELECT COALESCE(name, email) INTO v_name
    FROM profiles WHERE id = NEW.uploaded_by;
    IF v_name IS NOT NULL THEN
      NEW.uploaded_by_name := v_name;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_document_inserted ON documents;
CREATE TRIGGER on_document_inserted
  BEFORE INSERT ON documents
  FOR EACH ROW EXECUTE FUNCTION public.sync_document_uploader_name();
