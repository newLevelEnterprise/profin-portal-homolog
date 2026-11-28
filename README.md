# ProFin · Solução Timbre

Código-fonte da ProFin na versão em uso pela Timbre: portal, serviços do servidor, banco de dados e testes. As credenciais de acesso (endereço e chave do banco, segredos de publicação) não fazem parte do repositório; nos arquivos de configuração elas aparecem como marcadores (`seu-projeto`, `chave-publica-do-projeto`).

## Como rodar

```bash
npm ci
npm run verify      # lint, tipos, checagens de integridade e testes de unidade
npm run test:e2e    # testes de tela (Playwright)
npm run serve       # serve o portal em http://localhost:4173
```

O portal não tem etapa de build: os arquivos `.html`, `.js` e `.css` da raiz são servidos como estão. A lógica com teste fica em `src/`, e os arquivos da raiz a espelham. Sem um projeto Supabase configurado, as telas abrem mas não carregam dados.

## O que a solução faz

```
 Bancos (Open Finance)            ERP da Timbre
 Itaú · Bradesco · Caixa ·        relatório de títulos pagos
 Safra · Santander                 + de-para despesa → natureza
        │                                   │
        ▼                                   ▼
 transações do banco              base de pagamentos do ERP
        │                                   │
        └──────────────┬────────────────────┘
                       ▼
          1. Casamento banco × ERP
             (exato → lote → mesmo banco/dia)
                       ▼
          2. Classificação das que sobram
             (regra → IA)
                       ▼
          3. Aba "Fluxo de caixa"
             saldos · gráfico · bancos · natureza ·
             recebimentos e pagamentos
```

### 1. Base de pagamentos do ERP

O extrato do banco diz quanto saiu, quando e para quem, mas não diz **por quê**. O ERP da Timbre diz: cada título pago tem a despesa (ex.: "LIQUIDO DE PAGAMENTO - TEMPORARIOS"), e a própria planilha traduz a despesa em natureza (ex.: "Pessoal temporário").

**Importação.** O usuário sobe pelo portal o relatório de títulos do ERP. A leitura identifica as colunas pelo cabeçalho e usa a tabela despesa → natureza que vem na mesma aba. As datas do Excel são convertidas sem deslocar o dia.

**Casamento.** Cada saída do banco é comparada com os títulos, em três níveis:

| Nível | Quando casa | Resultado |
|---|---|---|
| Exato | Mesmo banco, mesmo valor, data até 3 dias de distância | A saída recebe a natureza do título |
| Lote | Uma saída do banco é a soma exata de vários títulos do mesmo banco, com até 1 dia de distância (ex.: "PAG FORNEC") | A saída recebe a natureza de maior valor entre os títulos |
| Mesmo banco/dia | Não fechou título a título | A saída recebe a natureza de maior valor entre os títulos ainda livres do mesmo banco, com até 2 dias de distância (aproximação) |

O lote é uma busca de "subconjunto que soma o valor". Ela tem limite de esforço, para não travar quando há milhares de títulos no mesmo dia.

**Precedência.** A natureza vinda do ERP tem prioridade sobre regra e IA. Nunca sobrescreve uma correção feita à mão por um usuário.

**Operações do próprio banco.** Tarifas, juros, IOF, parcelas de giro e afins nunca entram em lote. Elas são classificadas por regra própria (ex.: "PARCELA GIRO" → Empréstimos; "TARIFA", "IOF", "JUROS" → Despesas financeiras).

### 2. Classificação

**Regras de categoria da Timbre.** Desde jul/26 a Timbre tem um conjunto próprio de regras fornecedor/CNPJ → categoria (migrations de 2026-07). Elas incluem as categorias definidas pela própria Timbre e os fornecedores que aparecem em mais de uma categoria. Os CPFs de pessoas físicas nessas regras aparecem mascarados.

O que o ERP não cobre passa pela classificação, nesta ordem:

1. Correção manual de um usuário.
2. Regra (primeiro por CNPJ, depois por nome).
3. IA.

Ajustes feitos para a Timbre nessa etapa:

- **Entradas por natureza.** As entradas deixaram de ser todas "Entrada": por padrão viram "Clientes diversos", e "CREDITO EMPRESTIMO" vira "Captações".
- **Regras que valem para entradas.** Uma regra pode valer para saídas, para entradas ou para as duas.
- **Compra no cartão** conta como saída no fluxo de caixa.
- **CNPJ da própria empresa** não gera regra automática. Uma regra assim pegaria toda operação daquele banco, inclusive tarifas e folha.
- **Categorias** não duplicam por diferença de maiúscula ou espaço.

### 3. Duas empresas na mesma organização

A Timbre opera dois CNPJs (TBRH, 04.159.780/0001-78, e 01.315.540/0001-27). A ProFin trata isso assim:

- **Empresas e conexões:** cada conexão bancária pertence a uma empresa.
- **Visões:** recortes do painel que podem ser só uma empresa, um grupo de empresas ou o grupo inteiro. O padrão é o grupo inteiro, que mostra os mesmos números de antes.
- **Permissão por empresa:** um usuário pode ver só as empresas que lhe foram liberadas. A regra vale no banco de dados, não só na tela.
- **Transferências dentro do grupo:** quando a contraparte de um lançamento é a outra empresa do grupo, a tela marca "Entre empresas do grupo"; quando é a mesma empresa, "Mesma empresa". É só rótulo: nenhum valor muda.

O desenho completo está em `docs/plans/0001-multi-cnpj-por-organizacao.md`.

### 4. O que conta como caixa

- **Cartão de crédito** não entra no saldo, porque a fatura em aberto é dívida, não caixa. As compras no cartão contam como saída.
- **Transferências entre contas próprias** e **pagamento de fatura** com o cartão também conectado não contam como entrada nem saída, para não duplicar.
- **Posição por banco:** ordenada pelo saldo, com corrente, poupança e cartão separados.

### 5. Painel

- **Layout próprio:** a ordem dos blocos da Visão Geral é guardada na organização (layout "v1" da Timbre).
- **Lista de transações** paginada de 50 em 50.
- **Entradas por natureza** no gráfico de distribuição (clicar em "Entradas" abre Clientes diversos, Captações etc.).

### 6. Aba "Fluxo de caixa"

É a visão pedida pelo Fábio, numa aba própria da Visão Financeira:

1. **Cards:** saldo inicial + entradas − saídas = saldo final, com a quantidade de recebimentos e pagamentos.
2. **Gráfico:** saldo dos bancos em linha e entradas/saídas em barras, por dia, semana, mês ou ano. Clicar numa barra filtra todos os blocos abaixo para aquele intervalo.
3. **Posição por banco e conta:** saldo inicial, entradas, saídas, transferências e saldo final de cada conta.
4. **Natureza:** entradas e saídas abertas por natureza, com percentual e lançamentos.
5. **Recebimentos e pagamentos:** por contraparte, do maior para o menor, com os lançamentos de cada uma. A contraparte é definida nesta ordem:
   1. a folha aparece agrupada como "Folha de pagamento", sem o nome do funcionário;
   2. o fornecedor ou cliente do título do ERP casado com a saída (um lote é dividido entre os fornecedores dele);
   3. o nome que o banco informa, sem CPF e sem número de documento.

**Saldo e entradas/saídas.** O **saldo** é o dos bancos: o saldo atual de cada conta, voltando no tempo pelas transações. **Entradas e saídas** desconsideram transferências entre contas da própria empresa. A diferença entre os dois aparece na tela como "Transferências e outros", para que a conta sempre feche.

---

## Estrutura

| Pasta / arquivo | O que é |
|---|---|
| `*.html`, `*.js`, `style.css` (raiz) | Portal: login e cadastro, moldura com menu, Visão Financeira (com a aba Fluxo de caixa), Configurações, Documentos, Base de conhecimento, Logs, Resultados, chat do CFO, backoffice, termos e privacidade |
| `vendor/` | Bibliotecas de terceiros (Supabase, Chart.js, SheetJS) |
| `src/domain/` | Regras de negócio com teste: classificação de caixa, tipos de conta, posição por banco, empresas e visões, transferências no grupo, períodos, layout, paginação, cobrança, links de acesso, saúde das conexões, base do ERP, aba Fluxo de caixa |
| `src/contracts/` | Formatos validados dos dados que o portal lê (sessão, empresa, cobrança, respostas da IA) |
| `supabase/functions/` | Serviços do servidor (Edge Functions): conexão e sincronização com os bancos via Open Finance (Pluggy), sincronização agendada, classificação de transações e correções, casamento com o ERP, agrupamento, projeção, documentos, chat do CFO, cadastro, convites, acesso, exclusão e cobrança |
| `supabase/migrations/` | Estrutura do banco em ordem: tabelas, políticas de acesso, categorias, empresas e visões, cobrança, regras de categoria da Timbre, base do ERP, aba Fluxo de caixa |
| `supabase/schema.sql`, `supabase/002_content_and_admin.sql` | Esquema base do banco |
| `supabase/tests/` | Testes do banco (empresas, visões e permissão por empresa) |
| `supabase/config.toml`, `supabase/deployed-functions.txt` | Configuração do Supabase e lista de serviços publicados |
| `tests/` | Testes de unidade: regras (`domain`), formatos (`contracts`), formatação, scripts e integração |
| `e2e/` | Testes de tela (Playwright) |
| `scripts/` | Servidor local, preparação do site para publicação e checagens de integridade |
| `.github/workflows/` | Verificação (CI) e publicação do portal e do Supabase. Os gatilhos automáticos estão desligados neste repositório |
| `docs/plans/0001-multi-cnpj-por-organizacao.md` | Desenho da solução de duas empresas |
| `package.json`, `tsconfig.json`, `eslint.config.js`, `vitest.config.js`, `playwright.config.js` | Dependências e configuração de testes e checagens |

Os testes são a forma mais direta de entender uma regra: cada caso diz, em português, o que deve acontecer.
