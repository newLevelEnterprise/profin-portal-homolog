-- Add file storage columns to documents
alter table public.documents
  add column if not exists file_path text,
  add column if not exists file_size bigint,
  add column if not exists file_type text;

-- Widen the status constraint to include 'concluido'
alter table public.documents drop constraint if exists documents_status_check;
alter table public.documents
  add constraint documents_status_check
  check (status in ('processando', 'concluido', 'pronto', 'erro'));

-- Document analyses table: stores structured Claude output per document
create table if not exists public.document_analyses (
  id             uuid primary key default gen_random_uuid(),
  document_id    uuid not null references public.documents(id) on delete cascade,
  org_id         uuid not null references public.organizations(id) on delete cascade,
  status         text not null default 'processando'
                   check (status in ('processando', 'concluido', 'erro')),
  tipo           text,

  -- Financial statement data (Balanço/DRE type only)
  periodo        text,
  periodo_anterior text,
  moeda          text default 'BRL',
  balanco        jsonb,   -- { "Ativo Total": { atual: 13474704, anterior: 11856903 }, ... }
  dre            jsonb,   -- same shape
  indicadores    jsonb,   -- { liquidez_corrente: 1.82, margem_liquida: 0.12, ... }
  observacoes    jsonb,   -- string[]
  limitacoes     jsonb,   -- string[]
  assinatura     text,

  -- Always stored
  raw_text       text,
  error_message  text,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

alter table public.document_analyses enable row level security;

drop policy if exists "org members read analyses" on public.document_analyses;
create policy "org members read analyses"
  on public.document_analyses for select
  using (org_id = current_org_id());

drop policy if exists "org members insert analyses" on public.document_analyses;
create policy "org members insert analyses"
  on public.document_analyses for insert
  with check (org_id = current_org_id());

drop policy if exists "org members update analyses" on public.document_analyses;
create policy "org members update analyses"
  on public.document_analyses for update
  using (org_id = current_org_id());

drop policy if exists "org members delete analyses" on public.document_analyses;
create policy "org members delete analyses"
  on public.document_analyses for delete
  using (org_id = current_org_id());

-- Storage bucket for document files (run in Storage section or via API if this SQL is rejected)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values (
    'documents',
    'documents',
    false,
    52428800,  -- 50 MB
    array['application/pdf','image/png','image/jpeg','application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'text/csv']
  )
  on conflict (id) do nothing;

-- Storage RLS: org-scoped by folder prefix {org_id}/...
drop policy if exists "org members upload to own folder" on storage.objects;
create policy "org members upload to own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (
      select org_id::text from public.profiles where id = auth.uid()
    )
  );

drop policy if exists "org members read own folder" on storage.objects;
create policy "org members read own folder"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (
      select org_id::text from public.profiles where id = auth.uid()
    )
  );

drop policy if exists "org members delete own folder" on storage.objects;
create policy "org members delete own folder"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (
      select org_id::text from public.profiles where id = auth.uid()
    )
  );
