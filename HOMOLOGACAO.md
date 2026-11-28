# Homologação do Nexus

Este repositório publica somente o ambiente de homologação. Ele não contém credencial de produção e o deploy recusa o projeto `xsdsfgvwwotxwibrsmnt`.

## Publicar em homologação

1. Confirme que os secrets do repositório são `HOMOLOG_SUPABASE_ACCESS_TOKEN`, `HOMOLOG_SUPABASE_PROJECT_REF` e `HOMOLOG_SUPABASE_DB_PASSWORD`, gerados no projeto `nexus-homolog`.
2. O identificador em `HOMOLOG_SUPABASE_PROJECT_REF` não pode ser `xsdsfgvwwotxwibrsmnt`. O workflow para se for.
3. No GitHub, dispare à mão o workflow **Deploy Supabase**. Ele aplica as migrations, grava `HOMOLOG_DISABLE_EXTERNAL=1` e publica as Edge Functions neste projeto.
4. No banco novo, execute `scripts/homolog-lockdown.sql` para remover os crons. Esse arquivo não fica em `supabase/migrations`.
5. Coloque a URL e a chave anon do projeto novo em `supabase-client.js`. Não reutilize a chave de produção.
6. Dispare à mão o workflow **Deploy to GitHub Pages**.

Não cadastre `PLUGGY_*`, `ASAAS_*`, `RESEND_API_KEY`, `ANTHROPIC_API_KEY` nem `SYNC_CRON_SECRET` neste projeto. As funções recusam subir se algum desses nomes existir.

## Publicar em produção

Produção continua no repositório do portal e no projeto Supabase de produção. Uma alteração só vai para produção depois de passar por homologação, por um commit no repositório de produção e pelo workflow de produção disparado à mão. Não copie os secrets deste repositório para lá, e não dispare o workflow daqui com o identificador de produção.

## Endereço

O domínio pretendido é `https://homolog.profinlab.com.br`. O DNS está no Registro.br. Falta o registro:

`homolog.profinlab.com.br` CNAME `newlevelenterprise.github.io`

O HTTPS do GitHub Pages só fica ativo depois que esse registro existir.
