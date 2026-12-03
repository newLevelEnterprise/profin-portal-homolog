-- Conciliação por classificação financeira (cluster_categories.conciliacao).
--
-- Quando true, a consolidação por classificação soma os cashflow_effective_amount
-- do mesmo id e exibe só o líquido (positivo → entradas, negativo → saídas,
-- zero → oculta). Não altera transações nem cashflow_effective_amount.
-- Default false: comportamento atual (entradas e saídas separadas).

ALTER TABLE public.cluster_categories
  ADD COLUMN IF NOT EXISTS conciliacao boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.cluster_categories.conciliacao IS
  'Quando true, compensa positivos e negativos desta classificação na consolidação, exibindo apenas o saldo líquido.';
