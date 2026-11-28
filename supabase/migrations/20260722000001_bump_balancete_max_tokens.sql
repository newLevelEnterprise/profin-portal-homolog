-- Balancete's response is a JSON array with one entry per conta (line item),
-- and the prompt asks the agent to extract EVERY line — a real chart of
-- accounts with a few hundred analytic accounts can plausibly exceed the
-- original 8192-token ceiling, truncating the JSON response mid-way and
-- making it unparseable (indistinguishable, from the UI's point of view,
-- from the markdown-fencing failure mode already fixed in analyze-document).
-- Bump the ceiling so that's less likely to happen.
update public.document_type_agents
set max_tokens = 16000
where doc_type = 'Balancete' and max_tokens < 16000;
