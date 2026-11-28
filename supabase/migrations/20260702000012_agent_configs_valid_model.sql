-- agent_configs.model held a free-text label ("Claude Sonnet") that was
-- never actually used by any edge function — the chat model was hardcoded.
-- Now that cfo-chat reads this column to pick the real Anthropic model id,
-- normalize existing rows and the default to a valid id.
update public.agent_configs
  set model = 'claude-sonnet-5'
  where model is null or model not in ('claude-sonnet-5', 'claude-opus-4-8', 'claude-haiku-4-5-20251001');

alter table public.agent_configs
  alter column model set default 'claude-sonnet-5';
