import { ehServidorLocal } from './common/modo';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { CorpoVazioMiddleware } from './common/corpo-vazio.middleware';
import { RequestIdMiddleware } from './common/request-id.middleware';
import { CloudOnlyGuard } from './common/cloud-only.guard';
import { LicenseInterceptor } from './modules/licenca/license.interceptor';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { rotinasDesligadas } from './common/rotinas';
import { ThrottlerModule } from '@nestjs/throttler';
import { CfThrottlerGuard } from './common/cf-throttler.guard';
import { DrizzleModule } from './db/drizzle.module';
import { AppController } from './app.controller';
import { EmpresaModule } from './modules/empresa/empresa.module';
import { UnidadeModule } from './modules/unidade/unidade.module';
import { SetorModule } from './modules/setor/setor.module';
import { FuncaoModule } from './modules/funcao/funcao.module';
import { ColaboradorModule } from './modules/colaborador/colaborador.module';
import { PerfilModule } from './modules/perfil/perfil.module';
import { ModuloModule } from './modules/modulo/modulo.module';
import { TurnoModule } from './modules/turno/turno.module';
import { EtiquetaModule } from './modules/etiqueta/etiqueta.module';
import { EscalaModule } from './modules/escala/escala.module';
import { DiaEspecialModule } from './modules/dia-especial/dia-especial.module';
import { ContagemModule } from './modules/contagem/contagem.module';
import { ComprasModule } from './modules/compras/compras.module';
import { TarefaModule } from './modules/tarefa/tarefa.module';
import { ChecklistModule } from './modules/checklist/checklist.module';
import { DocumentoModule } from './modules/documento/documento.module';
import { DesperdicioModule } from './modules/desperdicio/desperdicio.module';
import { VistoriaModule } from './modules/vistoria/vistoria.module';
import { EstoqueModule } from './modules/estoque/estoque.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { OcorrenciaModule } from './modules/ocorrencia/ocorrencia.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { FichasModule } from './modules/fichas/fichas.module';
import { DiretoriaModule } from './modules/diretoria/diretoria.module';
import { GuiasModule } from './modules/guias/guias.module';
import { AuditoriaModule } from './modules/auditoria/auditoria.module';
import { AgentesModule } from './modules/agentes/agentes.module';
import { MidiaModule } from './modules/midia/midia.module';
import { PicoModule } from './modules/pico/pico.module';
import { FornecedorModule } from './modules/fornecedor/fornecedor.module';
import { RecebimentoModule } from './modules/recebimento/recebimento.module';
import { PontoModule } from './modules/ponto/ponto.module';
import { EquipamentoModule } from './modules/equipamento/equipamento.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { FinanceiroModule } from './modules/financeiro/financeiro.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { ProdutoModule } from './modules/produto/produto.module';
import { TotemModule } from './modules/totem/totem.module';
import { VendasModule } from './modules/vendas/vendas.module';
import { AvisoDaContaModule } from './modules/aviso-da-conta/aviso-da-conta.module';
import { ProducaoModule } from './modules/producao/producao.module';
import { KdsModule } from './modules/kds/kds.module';
import { OrdemProducaoModule } from './modules/ordem-producao/ordem-producao.module';
import { PedidoManutencaoModule } from './modules/pedido-manutencao/pedido-manutencao.module';
import { ManutencaoModule } from './modules/manutencao/manutencao.module';
import { DesligamentoModule } from './modules/desligamento/desligamento.module';
import { EtiquetaValidadeModule } from './modules/etiqueta-validade/etiqueta-validade.module';
import { ProducaoPedidoModule } from './modules/producao-pedido/producao-pedido.module';
import { TelaSenhasModule } from './modules/tela-senhas/tela-senhas.module';
import { CozinhaModule } from './modules/cozinha/cozinha.module';
import { RotuloModule } from './modules/rotulo/rotulo.module';
import { ImpressaoModule } from './modules/impressao/impressao.module';
import { FiscalModule } from './modules/fiscal/fiscal.module';
import { IbptModule } from './modules/fiscal/ibpt/ibpt.module';
import { FiscalConferenciaModule } from './modules/fiscal-conferencia/fiscal-conferencia.module';
import { PrazosPessoasModule } from './modules/prazos-pessoas/prazos-pessoas.module';
import { SaudeTrabalhoModule } from './modules/saude-trabalho/saude-trabalho.module';
import { SegurancaAlimentosModule } from './modules/seguranca-alimentos/seguranca-alimentos.module';
import { AvaliacoesRespostaModule } from './modules/avaliacoes-resposta/avaliacoes-resposta.module';
import { CampanhasComTetoModule } from './modules/campanhas-com-teto/campanhas-com-teto.module';
import { VagasEmOrdemModule } from './modules/vagas-em-ordem/vagas-em-ordem.module';
import { AssistentesDeIaModule } from './modules/assistentes-de-ia/assistentes-de-ia.module';
import { IaDoDonoModule } from './modules/ia-do-dono/ia-do-dono.module';
import { SugestoesDeForaModule } from './modules/mister/de-fora/de-fora.module';
import { DeliveryModule } from './modules/delivery/delivery.module';
import { TefModule } from './modules/tef/tef.module';
import { CardapioModule } from './modules/cardapio/cardapio.module';
import { ClienteModule } from './modules/cliente/cliente.module';
import { CampanhaModule } from './modules/campanha/campanha.module';
import { RelacionamentoModule } from './modules/relacionamento/relacionamento.module';
import { VagasModule } from './modules/vagas/vagas.module';
import { VagaCltModule } from './modules/vaga-clt/vaga-clt.module';
import { ContratacaoModule } from './modules/contratacao/contratacao.module';
import { VencimentosModule } from './modules/vencimentos/vencimentos.module';
import { GovernoModule } from './modules/governo/governo.module';
import { CardapioPapelModule } from './modules/cardapio-papel/cardapio-papel.module';
import { NotasCompraModule } from './modules/notas-compra/notas-compra.module';
import { ComprasProntasModule } from './modules/compras-prontas/compras-prontas.module';
import { LucroDoPratoModule } from './modules/lucro-do-prato/lucro-do-prato.module';
import { LojasNosAplicativosModule } from './modules/lojas-nos-aplicativos/lojas-nos-aplicativos.module';
import { RegrasDoSalaoModule } from './modules/regras-do-salao/regras-do-salao.module';
import { TreinoEquipeModule } from './modules/treino-equipe/treino-equipe.module';
import { QuantoPrepararModule } from './modules/quanto-preparar/quanto-preparar.module';
import { LixoModule } from './modules/lixo/lixo.module';
import { SobraDoDiaModule } from './modules/sobra-do-dia/sobra-do-dia.module';
import { EntregadorDeForaModule } from './modules/entregador-de-fora/entregador-de-fora.module';
import { CameraEFotoModule } from './modules/camera-e-foto/camera-e-foto.module';
import { AdmissaoModule } from './modules/admissao/admissao.module';
import { ContratoModule } from './modules/contrato/contrato.module';
import { EsocialModule } from './modules/esocial/esocial.module';
import { ConvocacaoModule } from './modules/convocacao/convocacao.module';
import { ContaDoDiaModule } from './modules/conta-do-dia/conta-do-dia.module';
import { PontoOficialModule } from './modules/ponto-oficial/ponto-oficial.module';
import { PerfilClienteModule } from './modules/perfil-cliente/perfil-cliente.module';
import { PulsoModule } from './modules/pulso/pulso.module';
import { ClubeModule } from './modules/clube/clube.module';
import { EntregadorModule } from './modules/entregador/entregador.module';
import { AtendimentoModule } from './modules/atendimento/atendimento.module';
import { PonteChatModule } from './modules/ponte-chat/ponte-chat.module';
import { ChegadaModule } from './modules/chegada/chegada.module';
import { RetiradaNaoBuscadaModule } from './modules/retirada-nao-buscada/retirada-nao-buscada.module';
import { FidelidadeModule } from './modules/fidelidade/fidelidade.module';
import { CashbackModule } from './modules/cashback/cashback.module';
import { IntegracoesModule } from './modules/integracoes/integracoes.module';
import { WhatsappModule } from './modules/whatsapp/whatsapp.module';
import { RelatoriosModule } from './modules/relatorios/relatorios.module';
import { MuralModule } from './modules/mural/mural.module';
import { BotModule } from './modules/bot/bot.module';
import { SyncModule } from './modules/sync/sync.module';
import { EdgeFlashSyncModule } from './modules/sync/edge-flash-sync.service';
import { GogemModule } from './modules/gogem/gogem.module';
import { PublicarIntegracoesModule } from './modules/publicar-integracoes/publicar-integracoes.module';
import { EdgeModule } from './modules/edge/edge.module';
import { BandejaModule } from './modules/bandeja/bandeja.module';
import { TelemetriaInterceptor } from './modules/edge/telemetria.interceptor';
import { UnidadeUnicaInterceptor } from './auth/unidade-unica.interceptor';
import { RlsInterceptor } from './auth/rls.interceptor';
import { TerminalSegredoInterceptor } from './auth/terminal-segredo.interceptor';
import { DistribuicaoModule } from './modules/distribuicao/distribuicao.module';
import { OrzuniModule } from './modules/orzuni/orzuni.module';
import { GraphModule } from './modules/graph/graph.module';
import { ConferenciaModule } from './modules/conferencia/conferencia.module';
import { SuporteModule } from './modules/suporte/suporte.module';
import { IntegracaoApiModule } from './modules/integracao-api/integracao-api.module';
import { AutorizacaoLojaModule } from './modules/integracao-api/autorizacao-loja.module';
import { LicencaModule } from './modules/licenca/licenca.module';
import { VigiaModule } from './modules/vigia/vigia.module';
import { AppMisterModule } from './modules/mister/app/app-mister.module';
import { MisterAgenteModule } from './modules/mister/mister-agente.module';
import { AvisosNaTelaModule } from './modules/mister/avisos-na-tela.module';
import { TempoAgoraModule } from './modules/tempo-estimado/tempo-agora.module';
import { NoticiasRamoModule } from './modules/noticias-ramo/noticias-ramo.module';
import { BancoRepassesModule } from './modules/banco-repasses/banco-repasses.module';
import { ContasAPagarModule } from './modules/contas-a-pagar/contas-a-pagar.module';
import { DadosDaLojaModule } from './modules/dados-da-loja/dados-da-loja.module';
import { FiscalizacaoModule } from './modules/fiscalizacao/fiscalizacao.module';
import { ManutencaoNuvemModule } from './modules/manutencao-nuvem/manutencao-nuvem.module';
import { AgendaObrigacoesModule } from './modules/agenda-obrigacoes/agenda-obrigacoes.module';
import { Caixa90DiasModule } from './modules/caixa-90-dias/caixa-90-dias.module';
import { ContratosDaLojaModule } from './modules/contratos-da-loja/contratos-da-loja.module';
import { PacoteContadorModule } from './modules/pacote-contador/pacote-contador.module';
import { AvaliacaoPedidoModule } from './modules/avaliacao-pedido/avaliacao-pedido.module';
import { AtendenteModule } from './modules/atendente/atendente.module';
import { TempoEstimadoModule } from './modules/tempo-estimado/tempo-estimado.module';
import { RelatoDaTelaModule } from './modules/relato-da-tela/relato-da-tela.module';
import { ConciliacaoModule } from './modules/conciliacao/conciliacao.module';
import { AuthModule } from './auth/auth.module';

// Split de build (Fase 1.4): no EDGE_MODE, os módulos CLOUD_ONLY não são
// instanciados (o processo do edge não roda distribuição/bot/whatsapp/diretoria/
// onboarding/cardápio-online/cliente). Licença e Integrações ficam sempre (ver
// comentário no array). Fonte da classificação: src/edge-manifest.ts.
const IS_EDGE = ehServidorLocal();
const CLOUD_ONLY_IMPORTS = IS_EDGE
  ? []
  : [
      OnboardingModule,
      DiretoriaModule,
      CardapioModule,
      WhatsappModule,
      ClienteModule,
      CampanhaModule,
      EntregadorModule,
      BotModule,
      DistribuicaoModule,
      // iFood pelo Orzuni (mig 370): a fila do envio e a ligação da loja — só nuvem (o console também o importa).
      OrzuniModule,
      // O DMS Graph (mig 450): a ligação da EMPRESA pelo clique e a leitura da foto do cliente pelo Graph — só nuvem.
      GraphModule,
      SuporteModule,
      // API de integração por token de loja (trilha C) — a tabela é só da nuvem (mig 295).
      IntegracaoApiModule,
      // Autorização pela loja (trilha C, C1b): página "Autorizar o Liame", troca do código e
      // "Aplicativos conectados" — tabela só da nuvem (mig 303).
      AutorizacaoLojaModule,
      // As automáticas de Delivery › Marketing (Onda 3, mig 356): WhatsApp e cardápio moram na nuvem.
      RelacionamentoModule,
      // Vagas e candidatos (mig 389): a página pública de vagas e as fichas — tabelas só da nuvem.
      VagasModule,
      // A vaga CLT que nasce do turno em aberto na Escala e Pessoas › Contratação › Ajustes (frente 1 da contratação, migs 580 e 581) — tabelas só da nuvem.
      VagaCltModule,
      ContratacaoModule,
      // A conferência fiscal dos produtos (Financeiro › Notas fiscais › Conferência, fase FR1, mig 614) — tabelas só da nuvem.
      FiscalConferenciaModule,
      // Pessoas › Prazos e sindicato (fase D1, mig 625): os prazos de cada pessoa, a convenção e o recado à contabilidade — tabelas só da nuvem;
      // nasce desligado (`PRAZOS_DAS_PESSOAS=1`).
      PrazosPessoasModule,
      // Pessoas › Saúde e segurança (fase SS1, mig 632): o exame, os treinos e o equipamento de cada pessoa, só as datas — tabelas só da nuvem;
      // nasce desligada (`SAUDE_E_SEGURANCA=1`).
      SaudeTrabalhoModule,
      // Segurança dos alimentos, fases S3 a S5 (mig 637): a equipe e os procedimentos, os recolhidos da Anvisa, o caso do "passei mal" e o prato
      // tirado de venda — tabelas só da nuvem; nasce desligada (`SEGURANCA_DOS_ALIMENTOS=1`).
      SegurancaAlimentosModule,
      // As avaliações do cardápio, do iFood e do Google na mesma lista, com a resposta publicada com o PIN (fases RC1 e RC2, mig 647) —
      // tabelas só da nuvem; nasce desligada (`AVALIACOES_COM_RESPOSTA=1`), e o Google tem a chave dele (`GOOGLE_AVALIACOES=1`).
      AvaliacoesRespostaModule,
      // O teto do mês das campanhas, a proposta da semana mandada com o PIN e quem recebeu × quem não recebeu (fases CV1 a CV3, mig 650) —
      // tabelas só da nuvem; nasce desligado (`CAMPANHAS_COM_TETO=1`), e sem teto escolhido nada muda.
      CampanhasComTetoModule,
      VagasEmOrdemModule,
      // O que os assistentes de IA encontram da loja e quantos chegaram por um deles (fase VI1, mig 655) — tabelas só da nuvem; sem chave.
      AssistentesDeIaModule,
      // O Regem na IA que o dono já usa, só para ler (fase VI3, mig 655) — tabelas só da nuvem; nasce fechado (`IA_DO_DONO=1`), e fechado é 404 em toda
      // rota dele. Só abre depois do teste de segurança feito por gente de fora.
      IaDoDonoModule,
      // O que o Orzuni, o GoGeM, o RegeMBoard e o RegemCast viram na loja, para o Mister contar (mig 671) — tabelas só da nuvem; nasce desligado
      // (`SUGESTOES_DE_FORA=1`), e desligado a porta responde 404.
      SugestoesDeForaModule,
      // Vencimentos e cofre de documentos (fase V1, mig 602): os papéis da loja com o último dia seguro — tabelas só da nuvem.
      VencimentosModule,
      // As certidões, as caixas do governo e o Diário da Justiça (fase G1, mig 621) — tabelas só da nuvem; nasce desligado
      // (`CERTIDOES_E_CAIXAS=1`), e a leitura do Diário também.
      GovernoModule,
      // O cardápio de papel (mig 616): a folha da mesa, a lista da porta e o texto da gráfica de braile — tabela só da nuvem.
      CardapioPapelModule,
      // As notas de compra pela SEFAZ (fase N1, mig 612): a busca no Ambiente Nacional e as respostas — tabelas só da nuvem;
      // a rotina nasce desligada (`NOTAS_SEFAZ=1`).
      NotasCompraModule,
      // O pedido pronto por fornecedor e o preço de cada insumo (fase F1, mig 623) — tabelas só da nuvem; nasce desligado
      // (`COMPRAS_PRONTAS=1`).
      ComprasProntasModule,
      // Delivery › Gestão do catálogo › Lucro de cada prato (fases LP1 e LP2, mig 645): a conta, o preço novo com o PIN e a volta por 30 dias —
      // tabelas só da nuvem; nasce desligado (`LUCRO_DO_PRATO=1`).
      LucroDoPratoModule,
      // Delivery › Gestão do catálogo › Arrumar nos aplicativos (fases AP1 e AP2, mig 646): o que está diferente do cadastro no iFood, na 99, no
      // totem e na TV, e como arrumar — tabelas só da nuvem; nasce desligado (`LOJAS_NOS_APLICATIVOS=1`).
      LojasNosAplicativosModule,
      // Checklist & registros › Salão (fases ST1 e ST2, migs 649 e 658): as placas da cidade, a noite de show e as cobranças que a regra não deixa —
      // tabelas só da nuvem; nasce desligado (`REGRAS_DO_SALAO=1`). O aviso na comanda é o AvisoDaContaModule, que sobe nos dois lados.
      RegrasDoSalaoModule,
      // Checklist & registros › Treinos (fase ST3, mig 663): as aulas de 2 minutos tiradas dos procedimentos da casa — tabelas só da nuvem;
      // nasce desligado (`TREINO_DA_EQUIPE=1`).
      TreinoEquipeModule,
      // Tarefas › Pedidos de produção › Preparo de hoje (fases QP1 e QP2, mig 653): quanto fazer de cada item, a prova da conta e as ordens abertas com
      // um toque — tabelas só da nuvem; nasce desligado (`QUANTO_PREPARAR=1`).
      QuantoPrepararModule,
      // Estoque › Desperdício › O que vai para o lixo (fase QP3, mig 673): o que se repete, a mudança em teste e o que vence antes de ser usado — só na
      // nuvem, com a mesma chave. A pergunta do fim do dia e a doação são o SobraDoDiaModule, que sobe nos dois lados.
      LixoModule,
      // Delivery › Painel › Quem leva? › Chamar de fora (fases EF1 e EF2, mig 656): quem da casa chega a tempo, o preço do iFood Sob Demanda, o chamado
      // com o PIN do presidente e as corridas — tabelas só da nuvem; nasce desligado (`ENTREGADOR_DE_FORA=1`).
      EntregadorDeForaModule,
      // Checklist & registros › Fotos (fase OL1) e Cancelamentos de itens › Caixa e câmera (fase OL2), mig 654: a foto da tarefa ao lado da certa da
      // casa e o turno que fugiu do comum — tabelas só da nuvem; nasce desligado (`PADRAO_POR_FOTO=1` e `CAIXA_CONFERIDO=1`). A foto repetida é
      // conferida na porta das tarefas, nos dois lados.
      CameraEFotoModule,
      // A admissão, o contrato e o registro no eSocial (frente 2 da contratação, migs 582 a 585) — tabelas só da nuvem.
      AdmissaoModule,
      ContratoModule,
      EsocialModule,
      // O turno oferecido aos intermitentes e a página do trabalhador (frente 3 da contratação, migs 589 e 590) — a oferta e os
      // avisos são só da nuvem; as contagens de `turno_oferecido` descem à loja pela sincronização.
      ConvocacaoModule,
      ContaDoDiaModule,
      // O ponto oficial pela Secullum (fase P1 do Jeito A, mig 588): o Regem só lê a Secullum — tabelas só da nuvem. Global:
      // a contratação lê pelo símbolo PONTO_OFICIAL_LEITURA.
      PontoOficialModule,
      // O perfil do cliente (mig 459): o cálculo e a ficha — tabelas só da nuvem; nasce desligado (módulo ativável).
      PerfilClienteModule,
      PulsoModule,
      // O Clube de recompra (mig 471): a configuração e os prêmios — tabelas só da nuvem; tudo nasce desligado.
      ClubeModule,
      // Financeiro › Banco e repasses (mig 499): o extrato do banco, só do presidente — tabelas só da nuvem.
      BancoRepassesModule,
      // Financeiro › Contas a pagar com a conferência de quem recebe (fase C1, mig 613): tabelas só da nuvem; nasce desligada
      // (`CONTAS_CONFERIDAS`). Global: o Recebimento e os Pedidos leem pelo símbolo PORTA_DAS_CONTAS.
      ContasAPagarModule,
      // Configurações › Dados e câmeras (fase CD1, mig 624): o pedido de quem quer ver, apagar ou corrigir os dados, a gravação da câmera e a
      // página da cópia (`/d/`). Tabelas só da nuvem. Global: o Mister e o atendente recebem os mesmos serviços da tela.
      DadosDaLojaModule,
      // Vencimentos › Fiscalização (fase QF1, mig 633): o papel que o fiscal deixou, com o último dia e o dia seguro, o que a loja arruma e o protocolo.
      // Tabelas só da nuvem; nasce desligada (`FISCALIZACAO`). Nenhum outro módulo o importa.
      FiscalizacaoModule,
      // Tarefas › Manutenção, as fases M2 e M3 (mig 641): a conta "consertar ou trocar?", os orçamentos e o caso do aparelho que queimou com a luz.
      // Tabelas só da nuvem; a pergunta da queda nasce desligada na loja. O ManutencaoModule (a agenda e a ficha) segue nos dois lados e não o importa.
      ManutencaoNuvemModule,
      // Financeiro › Impostos e obrigações (fase O1, mig 620): o que a empresa deve e quando, a guia e o mês que o contador confere —
      // tabelas só da nuvem; nasce desligada (`AGENDA_OBRIGACOES`).
      AgendaObrigacoesModule,
      // Financeiro › Contas a pagar › Caixa dos próximos dias (fases CX1 e CX2, mig 648): o caixa de 90 dias, o "E se…", as propostas de crédito e as
      // retiradas dos sócios — tabelas só da nuvem; nasce desligado (`CAIXA_90_DIAS`).
      Caixa90DiasModule,
      // Vencimentos › Contratos (fases CX3 e CX4, mig 660): o aluguel, o seguro, os serviços e a marca, com a data que ainda dá para decidir —
      // tabelas só da nuvem; nasce desligado (`CONTRATOS_DA_LOJA`).
      ContratosDaLojaModule,
      // Financeiro › Pacote do contador (fase P1, mig 631): o mês em 11 partes, o envio com o PIN e a página do escritório (`/k/`) —
      // tabelas só da nuvem; nasce desligado (`PACOTE_DO_CONTADOR`).
      PacoteContadorModule,
      // O vigia do servidor da loja (mig 414): a nuvem recebe o sinal de todos os servidores; nasce desligado.
      VigiaModule,
      // O agente de IA do Mister (mig 418): responde às perguntas que chegam pelo número da distribuição. Só na nuvem.
      MisterAgenteModule,
      // O aplicativo do Mister (App F1, mig 674): a entrada pelo WhatsApp, os celulares de cada pessoa e a tela inicial — tabelas só da nuvem;
      // nasce desligado (`APP_DO_MISTER=1` e a liberação de cada empresa no console).
      AppMisterModule,
      // O atendente virtual dentro do Regem (mig 519, `docs/plano-atendente-no-regem.md`): sai do n8n, liga por empresa em
      // `ATENDENTE_NO_REGEM` (vazia = tudo no n8n, como antes). Só na nuvem.
      AtendenteModule,
      // O tempo estimado automático (mig 560, `docs/plano-tempo-estimado.md`): a rotina mede cada loja de 5 em 5 min, em modo
      // sombra (não publica nada). Tabelas só da nuvem.
      TempoEstimadoModule,
      // Os relatos da política de segurança da tela (A33, mig 587): o navegador manda sozinho; só a contagem. Tabela só da nuvem.
      RelatoDaTelaModule,
      // Financeiro › Banco e repasses › Conciliação (fase CN1, mig 619): a venda, a taxa e o banco, só do presidente — tabelas só da nuvem.
      ConciliacaoModule,
    ];

@Module({
  imports: [
    // .env.local (servidor edge/dev, gitignored) tem prioridade; cai no .env (nuvem).
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env.local', '.env'] }),
    EventEmitterModule.forRoot(),
    // A troca da VPS (`common/rotinas.ts`): com `ROTINAS_DESLIGADAS=1` a API sobe sem o agendador — nenhum @Cron/@Interval roda.
    ...(rotinasDesligadas() ? [] : [ScheduleModule.forRoot()]),
    // Rate limit global (120 req/min por IP). Rotas sensíveis apertam com @Throttle.
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]),
    DrizzleModule,
    AuthModule,
    EmpresaModule,
    UnidadeModule,
    SetorModule,
    FuncaoModule,
    ColaboradorModule,
    PerfilModule,
    ModuloModule,
    TurnoModule,
    EtiquetaModule,
    EscalaModule,
    DiaEspecialModule,
    ContagemModule,
    ComprasModule,
    TarefaModule,
    ChecklistModule,
    DocumentoModule,
    DesperdicioModule,
    VistoriaModule,
    EstoqueModule,
    DashboardModule,
    OcorrenciaModule,
    FichasModule,
    GuiasModule,
    AuditoriaModule,
    AgentesModule, // as contas dos agentes de IA (o Mister, o leitor de fotos e o atendente): um serviço para todo o app
    MidiaModule,
    PicoModule,
    FornecedorModule,
    RecebimentoModule,
    PontoModule,
    EquipamentoModule,
    RealtimeModule,
    FinanceiroModule,
    JobsModule,
    ProdutoModule,
    TotemModule,
    VendasModule,
    AvisoDaContaModule, // o aviso na hora de lançar (regras do salão, mig 658): lê a linha que a nuvem deriva, nos dois lados
    ProducaoModule,
    KdsModule,
    OrdemProducaoModule,
    PedidoManutencaoModule,
    ManutencaoModule, // Tarefas › Manutenção: a agenda e os aparelhos (mig 627), nos dois lados — a loja anota sem internet
    DesligamentoModule,
    EtiquetaValidadeModule,
    ProducaoPedidoModule,
    TelaSenhasModule, // a TV de senhas (Cozinha em estações, entrega 4; mig 337)
    SobraDoDiaModule, // Estoque › Desperdício: o que sobrou no fim do dia e a doação (mig 673), nos dois lados — a loja responde sem internet
    CozinhaModule, // Checklist & registros › Cozinha: as medidas dos equipamentos (mig 622), nos dois lados — a cozinha mede sem internet
    RotuloModule, // a foto do rótulo do insumo (Avisos ao cliente): nos dois lados — no servidor da loja, pede à nuvem
    AvisosNaTelaModule, // os avisos do Mister na tela da loja (F1.4): nos dois lados — no servidor da loja, pede à nuvem
    NoticiasRamoModule, // Relatórios › Notícias do ramo (mig 494): nos dois lados — no servidor da loja, pede à nuvem
    AvaliacaoPedidoModule, // a nota do pedido (mig 453): a página do pedido só na nuvem; Delivery › Avaliações pede à nuvem
    // O "tempo agora" do painel do Delivery e o "Está chovendo" (tempo estimado, F2b, mig 561): nos dois lados — no servidor da
    // loja, pede à nuvem (as tabelas são de lá). A rotina e os ajustes ficam no TempoEstimadoModule, só na nuvem.
    TempoAgoraModule,
    ImpressaoModule,
    FiscalModule,
    // Tabela do IBPT (Lei 12.741): nos dois lados — a nuvem recebe e verifica, a loja baixa.
    IbptModule,
    DeliveryModule,
    // "Cheguei" na retirada (mig 354): nos dois lados — a nuvem escreve a chegada, a loja lê (e pede à nuvem a mais nova).
    ChegadaModule,
    RetiradaNaoBuscadaModule,
    TefModule,
    FidelidadeModule,
    CashbackModule,
    IntegracoesModule,
    AtendimentoModule,
    // A ponte do chat do iFood e da 99 (mig 366): o programa da ponte no PC da loja fala com a nuvem por aqui.
    PonteChatModule,
    RelatoriosModule,
    MuralModule,
    SyncModule,
    EdgeFlashSyncModule,
    GogemModule,
    // "Publicar nas integrações" (Cadastros › Cardápio): no servidor da loja, repassa à nuvem.
    PublicarIntegracoesModule,
    // "Conferir com os apps" (R3 F4a; mig 405): no servidor da loja, repassa à nuvem.
    ConferenciaModule,
    EdgeModule,
    BandejaModule, // o ícone do servidor da loja (só responde no servidor da loja)
    LicencaModule,
    // CLOUD_ONLY não instanciados no edge (ver edge-manifest.ts). Licença e
    // Integrações ficam sempre (interceptor global de licença / acoplamento do
    // Delivery) — inertes no edge via @CloudOnly + EDGE_MODE.
    ...CLOUD_ONLY_IMPORTS,
  ],
  controllers: [AppController],
  providers: [
    // A separação por empresa dentro do banco (AG0, A18) — MAIS EXTERNO: guarda a empresa do
    // token no contexto do pedido, e cada consulta dele sai pelo caminho sem bypass numa
    // transação curta com `app.tenant` (nada de transação no pedido inteiro). Só liga com
    // a empresa em RLS_EMPRESAS, na nuvem; sem ela, passa direto. Ver docs/rls-multitenant.md.
    { provide: APP_INTERCEPTOR, useClass: RlsInterceptor },
    // Conta o rate limit pelo IP real do cliente atrás da Cloudflare (ver guard).
    { provide: APP_GUARD, useClass: CfThrottlerGuard },
    // Barra endpoints @CloudOnly quando EDGE_MODE=true (defesa em profundidade
    // da fronteira cloud-only×edge — ver edge-manifest.ts).
    { provide: APP_GUARD, useClass: CloudOnlyGuard },
    // Bloqueio duro por licença/trial (G-1) — só na nuvem, só escrita.
    { provide: APP_INTERCEPTOR, useClass: LicenseInterceptor },
    // Telemetria de erro (Frente A) — só no edge; na nuvem é passthrough.
    { provide: APP_INTERCEPTOR, useClass: TelemetriaInterceptor },
    // Loja única: desliga o filtro por unidade quando a rede tem só uma.
    { provide: APP_INTERCEPTOR, useClass: UnidadeUnicaInterceptor },
    // Prova de identidade do PC pareado (X-Terminal-Id + X-Terminal-Secret).
    { provide: APP_INTERCEPTOR, useClass: TerminalSegredoInterceptor },
  ],
})
export class AppModule implements NestModule {
  // Request/Correlation ID em toda rota (aceita X-Request-ID ou gera) — o mais cedo possível
  // no pipeline, para logs e envelope de erro correlacionarem. O pedido sem corpo chega como `{}`.
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware, CorpoVazioMiddleware).forRoutes('{*splat}');
  }
}
