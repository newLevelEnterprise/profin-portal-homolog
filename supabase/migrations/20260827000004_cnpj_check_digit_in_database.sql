-- Dígito verificador do CNPJ conferido pelo banco.
--
-- A regra também existe em src/domain/company.js, com teste, porque o
-- formulário precisa dar retorno imediato ao usuário. Ter a mesma regra em
-- dois lugares é exatamente o que este repositório evita — então aqui a
-- divergência é tornada inofensiva: o banco é a autoridade, e a cópia do
-- navegador só decide quando mostrar a mensagem. Se as duas discordarem, o
-- pior que acontece é uma mensagem imprecisa; dado inválido não entra.

create or replace function public.is_valid_cnpj(value text)
returns boolean
language plpgsql immutable
as $$
declare
  digits text;
  soma int;
  resto int;
  dv1 int;
  dv2 int;
  pesos1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2];
  pesos2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  i int;
begin
  if value is null then return false; end if;

  digits := regexp_replace(value, '\D', '', 'g');
  if digits !~ '^\d{14}$' then return false; end if;

  -- Sequências de dígito repetido fecham a conta do DV mas não pertencem a
  -- ninguém, e são o que alguém digita para "preencher depois".
  if digits ~ '^(\d)\1{13}$' then return false; end if;

  soma := 0;
  for i in 1..12 loop
    soma := soma + substr(digits, i, 1)::int * pesos1[i];
  end loop;
  resto := soma % 11;
  dv1 := case when resto < 2 then 0 else 11 - resto end;
  if dv1 <> substr(digits, 13, 1)::int then return false; end if;

  soma := 0;
  for i in 1..13 loop
    soma := soma + substr(digits, i, 1)::int * pesos2[i];
  end loop;
  resto := soma % 11;
  dv2 := case when resto < 2 then 0 else 11 - resto end;

  return dv2 = substr(digits, 14, 1)::int;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'companies_cnpj_valido') then
    alter table public.companies
      add constraint companies_cnpj_valido check (public.is_valid_cnpj(cnpj));
  end if;
end;
$$;
