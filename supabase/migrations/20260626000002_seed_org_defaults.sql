-- Trigger function: seeds default knowledge items and integrations for every new org.
CREATE OR REPLACE FUNCTION public.seed_org_defaults()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO knowledge_items (org_id, title, category, body, created_by_name) VALUES
    (NEW.id,
     'Como ler o Fluxo de Caixa',
     'Treinamento',
     'O fluxo de caixa mostra todas as entradas e saídas de dinheiro da empresa em um período. Entradas positivas (verde) são receitas; saídas negativas (vermelho) são despesas. O saldo acumulado indica a posição de caixa atual da empresa.',
     'Profix'),
    (NEW.id,
     'Entendendo os KPIs Financeiros',
     'Treinamento',
     'Os indicadores financeiros (KPIs) permitem acompanhar a saúde financeira da empresa. Os principais são: Margem Bruta, Margem Líquida, EBITDA, Burn Rate e Runway. Cada um indica um aspecto diferente da performance financeira.',
     'Profix'),
    (NEW.id,
     'Projeção de 13 Semanas',
     'Treinamento',
     'A projeção de 13 semanas é uma ferramenta de gestão de caixa de curto prazo. Ela mapeia todas as entradas e saídas esperadas nas próximas 13 semanas, permitindo antecipar problemas de liquidez e tomar decisões proativas.',
     'Profix'),
    (NEW.id,
     'Como conectar sua conta bancária',
     'FAQ',
     'Acesse Configurações > Integrações e clique em "Conectar conta" no card da Pluggy. Você será direcionado ao ambiente seguro da Pluggy para selecionar seu banco e autenticar. Os dados são sincronizados automaticamente após a conexão.',
     'Profix'),
    (NEW.id,
     'Periodicidade dos relatórios',
     'FAQ',
     'Os relatórios são atualizados diariamente com sincronização automática das contas bancárias conectadas. Para dados mais recentes, use o botão "Sincronizar" na tela de Configurações > Integrações.',
     'Profix'),
    (NEW.id,
     'Confidencialidade dos dados',
     'FAQ',
     'Todos os dados financeiros são armazenados com criptografia em repouso e em trânsito. O acesso é controlado por perfis e permissões definidos pelo administrador da sua organização. A Profix não acessa seus dados sem autorização.',
     'Profix');

  INSERT INTO integrations (org_id, name, category, description, status, provider) VALUES
    (NEW.id,
     'Pluggy — Open Finance',
     'Bancária',
     'Conecte suas contas bancárias e cartões via Open Finance para importação automática de transações e saldos.',
     'desconectado',
     'pluggy');

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_org_created ON organizations;
CREATE TRIGGER on_org_created
  AFTER INSERT ON organizations
  FOR EACH ROW EXECUTE FUNCTION public.seed_org_defaults();
