-- Add period columns to documents (MM/YYYY stored as text)
ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS periodo_inicio text,
  ADD COLUMN IF NOT EXISTS periodo_fim text;
