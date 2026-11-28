-- Update handle_new_user to accept org_id, role and permissions from invite metadata.
-- Invite flow passes org_id directly; signup flow uses org_name (unchanged).

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_org_id     uuid;
  v_org_name   text;
  v_role       text;
  v_permissions text[];
BEGIN
  -- Invite flow: org_id is passed directly in metadata
  v_org_id := (new.raw_user_meta_data->>'org_id')::uuid;

  IF v_org_id IS NULL THEN
    -- Signup flow: look up or create org by name
    v_org_name := coalesce(new.raw_user_meta_data->>'org_name', 'Teste');
    SELECT id INTO v_org_id FROM organizations WHERE name = v_org_name;
    IF v_org_id IS NULL THEN
      INSERT INTO organizations (name) VALUES (v_org_name) RETURNING id INTO v_org_id;
    END IF;
  END IF;

  v_role := coalesce(new.raw_user_meta_data->>'role', 'Admin');

  SELECT ARRAY(
    SELECT jsonb_array_elements_text(
      coalesce(new.raw_user_meta_data->'permissions', '["dashboard","documentos","configuracoes"]'::jsonb)
    )
  ) INTO v_permissions;

  IF v_permissions IS NULL OR array_length(v_permissions, 1) IS NULL THEN
    v_permissions := ARRAY['dashboard', 'documentos', 'configuracoes'];
  END IF;

  INSERT INTO profiles (id, org_id, name, email, role, permissions)
  VALUES (
    new.id,
    v_org_id,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    new.email,
    v_role,
    v_permissions
  );

  RETURN new;
END;
$$;
