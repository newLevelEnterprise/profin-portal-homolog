# Validação local das migrations

As migrations de empresas e visões
(`20260827000002_companies_and_views.sql` e
`20260827000003_backfill_companies_from_taxnumber.sql`) foram aplicadas e
verificadas num Postgres local antes de qualquer merge. Este diretório guarda
o que foi usado, para que a verificação seja reproduzível e não uma afirmação.

Não roda no CI — exigiria um serviço Postgres no workflow, o que é uma decisão
à parte. É verificação manual, feita antes de mergear alteração de schema.

## Como rodar

```bash
# Postgres local, como usuário sem privilégio de root
initdb -D /var/tmp/pgtest -U postgres --auth=trust
pg_ctl -D /var/tmp/pgtest -o '-p 55432 -k /var/tmp' start

PG="psql -h /var/tmp -p 55432 -U postgres -v ON_ERROR_STOP=1"

$PG -f supabase/tests/fixture.sql
$PG -f supabase/migrations/20260827000002_companies_and_views.sql
$PG -f supabase/migrations/20260827000003_backfill_companies_from_taxnumber.sql
$PG -f supabase/tests/assert_companies_and_views.sql   # toda linha tem que ser `t`

# Idempotência: reaplicar não pode mudar nada
$PG -f supabase/migrations/20260827000002_companies_and_views.sql
$PG -f supabase/migrations/20260827000003_backfill_companies_from_taxnumber.sql
$PG -f supabase/tests/assert_companies_and_views.sql
```

## O que a validação pegou

`min(uuid)` não existe no Postgres. O backfill de documentos usava
`min(id)` sobre um `group by`, e teria falhado no `supabase db push` do CI —
depois de a migration de estrutura já ter sido aplicada.
