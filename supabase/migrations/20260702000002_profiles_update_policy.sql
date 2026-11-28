-- Allow profix admins to update any profile, and org Admins to update
-- profiles within their own organization.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'profiles'
      AND policyname = 'profix admin or org admin can update profiles'
  ) THEN
    CREATE POLICY "profix admin or org admin can update profiles"
      ON public.profiles FOR UPDATE
      USING (
        public.is_profix_admin()
        OR (
          org_id = public.current_org_id()
          AND EXISTS (
            SELECT 1 FROM public.profiles me
            WHERE me.id = auth.uid() AND me.role = 'Admin'
          )
        )
      )
      WITH CHECK (
        public.is_profix_admin()
        OR org_id = public.current_org_id()
      );
  END IF;
END $$;
