// Manifesto do edge-core (Fase 1) — classificação autoritativa dos módulos por
// onde podem rodar. Fonte: docs/roadmap-seguranca-migracao.md §8. Usado como
// referência para o SPLIT DE BUILD (o bundle do edge inclui só EDGE_CORE + SYNC +
// INFRA; nunca CLOUD_ONLY) e para conferir o @CloudOnly nos controllers.
//
// ⚠️ Isto é o CONTRATO. Módulo novo deve ser classificado aqui. O corte real é por
// build; o @CloudOnly/CloudOnlyGuard é a blindagem em runtime (defesa em profundidade).

// Só na NUVEM — segredos de terceiros, cross-tenant, licença, integrações,
// consolidação, identidade/onboarding, cardápio ONLINE. Marcar os controllers com
// @CloudOnly() (o edge nem os serve).
export const CLOUD_ONLY_MODULES = [
  'DistribuicaoModule', // console cross-tenant (frota, licenças, telemetria)
  'LicencaModule', // autoridade de licença/lease
  'IntegracoesModule', // iFood/Anota/99food/Cardápio Web + segredos
  'BotModule', // bot de suporte (segredos n8n/IA)
  'WhatsappModule', // inbox/onboarding do bot (Evolution/n8n)
  'DiretoriaModule', // Visão C&O (consolidação multiunidade)
  'CardapioModule', // cardápio ONLINE (/c/:token) — cardapioBaseUrl é sempre nuvem
  'ClienteModule', // identidade do cliente do cardápio (link mágico/OTP)
  'OnboardingModule', // wizard/onboarding da empresa (nasce na nuvem)
  'IntegracaoApiModule', // API de integração por token de loja (trilha C; tabela só-nuvem, mig 295)
  'AssistentesDeIaModule', // o que os assistentes de IA encontram da loja (tabelas só-nuvem, mig 655)
  'IaDoDonoModule', // o Regem na IA do dono, só leitura; fechado até `IA_DO_DONO=1` (tabelas só-nuvem, mig 655)
  'SugestoesDeForaModule', // o que os outros sistemas da DMS viram na loja, para o Mister contar; desligado até `SUGESTOES_DE_FORA=1` (tabelas só-nuvem, mig 671)
  'AutorizacaoLojaModule', // autorização pela loja + aplicativos conectados (trilha C, C1b; mig 303)
  'RelacionamentoModule', // automáticas de Delivery › Marketing (Onda 3; tabelas só-nuvem, mig 356)
  'OrzuniModule', // iFood pelo Orzuni: a ligação da loja (segredo cifrado) e a fila do envio (tabelas só-nuvem, mig 370)
  'VagasModule', // página pública de vagas + Pessoas › Candidatos (tabelas só-nuvem, mig 389)
  'VagaCltModule', // a vaga CLT que nasce do turno em aberto na Escala (tabelas só-nuvem, mig 581)
  'ContratacaoModule', // Pessoas › Contratação › Ajustes: pré-entrevista, piso da função e acordo coletivo (tabelas só-nuvem, migs 580 e 581)
  'AdmissaoModule', // Pessoas › Contratação › Admissões e a página do link `/a/` (tabelas só-nuvem, mig 583; só a marca da 582 desce)
  'ContratoModule', // o envelope do contrato, no papel ou pela ZapSign na conta da DMS (tabela só-nuvem, mig 584)
  'EsocialModule', // o S-2190 e o S-2200 pelo e-CNPJ da DMS por procuração, e a aba do console (tabelas só-nuvem, mig 585)
  'ConvocacaoModule', // o turno oferecido aos intermitentes e a página `/t/` do trabalhador (avisos e links só-nuvem, mig 590; as contagens da 589 descem)
  'ContaDoDiaModule', // a conta do dia, o pagamento lançado, o recibo e o vale do turno do intermitente (tabelas só-nuvem, mig 591)
  'NotasCompraModule', // as notas de compra pela SEFAZ: a busca no Ambiente Nacional, as respostas e o uso do certificado (tabelas só-nuvem, mig 612)
  'ComprasProntasModule', // o pedido pronto por fornecedor, o preço de cada insumo e a leitura diária da Conab (tabelas só-nuvem, mig 623)
  'LucroDoPratoModule', // Delivery › Gestão do catálogo › Lucro de cada prato: a conta, o preço novo com o PIN e a volta (tabelas só-nuvem, mig 645)
  'RegrasDoSalaoModule', // Checklist & registros › Salão: as placas da cidade, a noite de show e as cobranças que a regra não deixa (tabelas só-nuvem, mig 649)
  'TreinoEquipeModule', // Checklist & registros › Treinos: a aula de 2 minutos, do procedimento da casa ao turno de cada pessoa (tabelas só-nuvem, mig 663)
  'QuantoPrepararModule', // Tarefas › Pedidos de produção › Preparo de hoje: quanto fazer de cada item, a prova e o previsto ao lado do que saiu (tabelas só-nuvem, mig 653)
  'LixoModule', // Estoque › Desperdício › O que vai para o lixo: o que se repete, a mudança em teste e o que vence antes de ser usado (mig 673); a pergunta do fim do dia e a doação sobem na loja (SobraDoDiaModule)
  'EntregadorDeForaModule', // Delivery › Painel › Quem leva? › Chamar de fora: a conta dos da casa, o preço do iFood Sob Demanda e as corridas (tabelas só-nuvem, mig 656)
  'LojasNosAplicativosModule', // Delivery › Gestão do catálogo › Arrumar nos aplicativos: o que está diferente do cadastro e como se arruma (tabelas só-nuvem, mig 646)
  'PerfilClienteModule', // o perfil do cliente: cálculo, ficha e o calendário da loja (tabelas só-nuvem, mig 459 e 461)
  'ClubeModule', // o Clube de recompra: a configuração e o catálogo de prêmios (tabelas só-nuvem, mig 471)
  'FiscalConferenciaModule', // Financeiro › Notas fiscais › Conferência: os códigos dos produtos, o contador e o PIN (tabelas só-nuvem, mig 614)
  'PrazosPessoasModule', // Pessoas › Prazos e sindicato: os prazos de cada pessoa, a convenção e o recado à contabilidade (tabelas só-nuvem, mig 625)
  'SaudeTrabalhoModule', // Pessoas › Saúde e segurança: o exame, os treinos e o equipamento de cada pessoa, só as datas (tabelas só-nuvem, mig 632)
  'GovernoModule', // as certidões, as caixas do governo e o Diário da Justiça (tabelas só-nuvem, mig 621)
  'VigiaModule', // vigia do servidor da loja: episódios de incidente a partir do sinal dos servidores (tabela só-nuvem, mig 414)
  'VigiaCodigoModule', // vigia de código: a entrega da rotina na nuvem e a aba do console (tabelas só-nuvem, mig 572)
  'MisterAgenteModule', // o agente de IA do Mister: responde às perguntas da fila (tabela só-nuvem, mig 418)
  'AppMisterModule', // o aplicativo do Mister: a entrada pelo WhatsApp, os celulares de cada pessoa e a tela inicial (tabelas só-nuvem, mig 674)
  'AtendenteModule', // o atendente virtual no Regem: a IA dos clientes no WhatsApp (memória só-nuvem, mig 519)
  'GraphModule', // o DMS Graph: a ligação da empresa (segredo cifrado) e a leitura da foto do cliente (tabelas só-nuvem, mig 450)
  'PulsoModule', // a base de eventos e o clima: só a nuvem lê o Pulso (tabelas só-nuvem, mig 470)
  'BancoRepassesModule', // Financeiro › Banco e repasses: o extrato do banco, só do presidente (tabelas só-nuvem, mig 499)
  'ContasAPagarModule', // Financeiro › Contas a pagar com a conferência de quem recebe, e como cada fornecedor recebe (tabelas só-nuvem, mig 613)
  'DadosDaLojaModule', // Configurações › Dados e câmeras: os pedidos de dados, a gravação entregue e a página `/d/` da cópia (tabelas só-nuvem, mig 624)
  'FiscalizacaoModule', // Vencimentos › Fiscalização: a visita do fiscal, o papel com as duas datas e o que a loja arruma (tabelas só-nuvem, mig 633)
  'ManutencaoNuvemModule', // Tarefas › Manutenção: quanto cada aparelho custou, os orçamentos e "Queimou com a luz" (tabelas só-nuvem, mig 641); a agenda e a ficha são do ManutencaoModule
  'AgendaObrigacoesModule', // Financeiro › Impostos e obrigações: as datas, a guia, o contador, o 13º e o caixa (tabelas só-nuvem, mig 620)
  'Caixa90DiasModule', // Financeiro › Contas a pagar › Caixa dos próximos dias e o custo do dinheiro, só do presidente (tabelas só-nuvem, mig 648)
  'ContratosDaLojaModule', // Vencimentos › Contratos: as datas do aluguel, do seguro, dos serviços e da marca (tabelas só-nuvem, mig 660)
  'PacoteContadorModule', // Financeiro › Pacote do contador: o mês em 11 partes, o envio e a página `/k/` do escritório (tabelas só-nuvem, mig 631)
  'TempoEstimadoModule', // o tempo estimado automático: a rotina que mede cada loja em modo sombra (tabelas só-nuvem, mig 560)
  'CardapioPapelModule', // o cardápio de papel: a folha da mesa, a lista da porta e o texto da gráfica de braile (tabela só-nuvem, mig 616)
  'RelatoDaTelaModule', // os relatos da política de segurança da tela: só a contagem do que sairia dela (tabela só-nuvem, mig 587)
  'ConciliacaoModule', // Financeiro › Banco e repasses › Conciliação: a venda, a taxa e o banco, e as taxas combinadas (tabelas só-nuvem, mig 619)
] as const;

// Operacional — roda LOCAL (fonte da verdade da loja). Entra no bundle do edge.
export const EDGE_CORE_MODULES = [
  'VendasModule', 'ProducaoModule', 'ProducaoPedidoModule', 'OrdemProducaoModule',
  'ImpressaoModule', 'EstoqueModule', 'ContagemModule', 'DesperdicioModule',
  'RecebimentoModule', 'ComprasModule', 'PontoModule', 'EscalaModule',
  'DiaEspecialModule', 'ChecklistModule', 'TarefaModule', 'DocumentoModule',
  'GuiasModule', 'VistoriaModule', 'OcorrenciaModule', 'PicoModule', 'TurnoModule',
  'EquipamentoModule', 'DashboardModule', 'MuralModule', 'PedidoManutencaoModule',
  'DesligamentoModule', 'EtiquetaModule', 'EtiquetaValidadeModule',
  'TelaSenhasModule', // a TV de senhas (mig 337): mostra a cozinha do servidor da loja, na hora
  'AvisoDaContaModule', // o aviso na hora de lançar (regras do salão, mig 658): a comanda, a mesa e o PDV leem a linha que desceu, também sem internet
  'CozinhaModule', // as medidas da cozinha (mig 622): anotadas na loja, também sem internet; só a leitura da foto do visor vai à nuvem
  'ManutencaoModule', // a agenda da manutenção e os aparelhos (mig 627): anotados na loja, também sem internet; a foto da etiqueta se lê na nuvem
  'AvisosNaTelaModule', // os avisos do Mister na tela da loja (F1.4): no servidor da loja, pede à nuvem (a tabela é de lá)
  'NoticiasRamoModule', // Relatórios › Notícias do ramo (mig 494): no servidor da loja, pede à nuvem (a cópia é de lá)
  'AvaliacaoPedidoModule', // Delivery › Avaliações (mig 453): no servidor da loja, pede à nuvem; a página do pedido é @CloudOnly
  'TempoAgoraModule', // o "tempo agora" do painel e o "Está chovendo" (tempo estimado, F2b, mig 561): no servidor da loja, pede à nuvem
  'DeliveryModule', // PAINEL de delivery (aceitar/pronto/despachar) roda no edge;
                    // a INGESTÃO de integração é da nuvem → endpoints @CloudOnly pontuais.
  'ChegadaModule', // "Cheguei" na retirada (mig 354): a Retirada, o KDS e o aviso leem no edge; o botão do cliente
                   // e a rota que o servidor da loja chama são @CloudOnly (só a nuvem escreve a chegada).
  'RetiradaNaoBuscadaModule', // a retirada que ninguém busca (mig 629): o contador e a lista leem no edge; o "Esperar mais" pede
                              // à nuvem (só ela escreve a espera)
] as const;

// Existem nos DOIS; a nuvem é master e replica pro edge (PULL). Entram no bundle,
// mas a escrita canônica é na nuvem (ou reconciliada).
export const SYNC_MODULES = [
  'ProdutoModule', 'FichasModule', // catálogo (master nuvem → PULL)
  // Totem GoGeM pela LAN (R3): serve o contrato do totem traduzindo o catálogo do
  // Regem. Só responde no servidor local — o tipo 'totem' não vale na nuvem.
  'TotemModule',
  'SetorModule', 'FuncaoModule', 'ColaboradorModule', 'PerfilModule', // cadastros/RBAC
  'EmpresaModule', 'UnidadeModule', // identidade/rede (master nuvem)
  'ModuloModule', // ativação de módulos (presidente edita; edge LÊ o estado)
  'MidiaModule', // storage canônico nuvem; edge tem fallback em disco + serve local
  'FidelidadeModule', 'CashbackModule', // ⚠️ saldo = master nuvem + cache (decidir §8.4)
  'FinanceiroModule', 'FiscalModule', 'TefModule', 'RelatoriosModule', // financeiro/fiscal: leitura/emissão cloud-assisted
  // Tabela do IBPT (Lei 12.741, mig 291): a distribuição envia na nuvem; o servidor da loja baixa a
  // da UF dele (não é sync de tenant — é dado da distribuição, sem empresa).
  'IbptModule',
  // "Publicar nas integrações" (Cardápio): a situação e o envio são da nuvem; no servidor da loja só repassa à nuvem.
  'PublicarIntegracoesModule',
  // "Conferir com os apps" (R3 F4a; mig 405): a leitura dos apps e a conferência são da nuvem; no servidor da loja só
  // repassa à nuvem (rota do token de sync).
  'ConferenciaModule',
] as const;

// Infra sempre presente (auth, orm, agendador, sync, edge, realtime).
export const INFRA_MODULES = [
  'AuthModule', 'DrizzleModule', 'ConfigModule', 'ScheduleModule', 'ThrottlerModule',
  'EventEmitterModule', 'RealtimeModule', 'JobsModule', 'SyncModule', 'EdgeModule',
  'EdgeFlashSyncModule',
  'BandejaModule', // o ícone do servidor da loja na bandeja do Windows (só responde no servidor da loja)
] as const;
