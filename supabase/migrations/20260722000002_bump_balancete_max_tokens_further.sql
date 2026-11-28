-- 16000 (previous bump) still wasn't enough — a real balancete's chart of
-- accounts can run six levels deep with a lot of near-duplicate
-- intermediate "sintética" rows (the prompt asks to extract every line,
-- maintaining hierarchy), and confirmed truncation was still happening at
-- that ceiling. Push it much higher; if this model's actual limit is lower
-- than 32000, the Claude API call fails loudly (caught, document_analyses
-- status becomes 'erro' with a clear error_message) instead of silently
-- truncating mid-JSON, so there's no downside to being generous here.
update public.document_type_agents
set max_tokens = 32000
where doc_type = 'Balancete' and max_tokens < 32000;
