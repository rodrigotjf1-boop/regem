import { Module } from '@nestjs/common';
import { AtendimentoModule } from '../atendimento/atendimento.module';
import { ConferenciaModule } from '../conferencia/conferencia.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { EscalaModule } from '../escala/escala.module';
import { EstoqueModule } from '../estoque/estoque.module';
import { FinanceiroModule } from '../financeiro/financeiro.module';
import { MidiaModule } from '../midia/midia.module';
import { FiscalModule } from '../fiscal/fiscal.module';
import { IbptModule } from '../fiscal/ibpt/ibpt.module';
import { IaModule } from '../ia/ia.module';
import { IntegracoesModule } from '../integracoes/integracoes.module';
import { KdsModule } from '../kds/kds.module';
import { LicencaModule } from '../licenca/licenca.module';
import { ModuloModule } from '../modulo/modulo.module';
import { PontoModule } from '../ponto/ponto.module';
import { ProducaoPedidoModule } from '../producao-pedido/producao-pedido.module';
import { RecebimentoModule } from '../recebimento/recebimento.module';
import { RelatoriosModule } from '../relatorios/relatorios.module';
import { VendasModule } from '../vendas/vendas.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { MisterAgenteService } from './mister-agente.service';
import { MisterAnexosService } from './mister-anexos.service';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterDocumentosController } from './mister-documentos.controller';
import { MisterDocumentosService } from './mister-documentos.service';
import { MisterFotosParadasService } from './mister-fotos-paradas.service';
import { MisterNotasService } from './mister-notas.service';
import { MisterFerramentasService } from './mister-ferramentas.service';
import { MisterTelasService } from './mister-telas.service';
import { MisterTarefasService } from './mister-tarefas.service';
import { MisterEscalaService } from './mister-escala.service';
import { MisterContasService } from './mister-contas.service';
import { MisterAgendaConsultaService } from './mister-agenda-consulta.service';
import { MisterAgendaService } from './mister-agenda.service';
import { MisterPinFaladoService } from './mister-pin-falado.service';
import { MisterAprendizadoService } from './mister-aprendizado.service';
import { MisterAprendizadoController } from './mister-aprendizado.controller';
import { MisterLinkController } from './mister-link.controller';
import { MisterLinkPublicoController } from './mister-link-publico.controller';
import { MisterLinkPublicoService } from './mister-link-publico.service';
import { MisterPontoDoMesService } from './mister-ponto-do-mes.service';
import { MisterVigiaService } from './mister-vigia.service';
import { MisterRegrasService } from './mister-regras.service';
import { MisterCompraModelosController } from './mister-compra-modelos.controller';
import { MisterCompraModelosService } from './mister-compra-modelos.service';
import { MisterRegrasController } from './mister-regras.controller';
import { MisterListaService } from './mister-lista.service';
import { MisterPadroesService } from './mister-padroes.service';
import { MisterAcoesService } from './mister-acoes.service';
import { MisterPlanosService } from './mister-planos.service';
import { ComprasModule } from '../compras/compras.module';
import { FornecedorModule } from '../fornecedor/fornecedor.module';
import { TarefaModule } from '../tarefa/tarefa.module';
import { ProdutoModule } from '../produto/produto.module';
import { MisterPropostasService } from './mister-propostas.service';
import { MisterRecadosService } from './mister-recados.service';
import { MisterRelatoriosService } from './mister-relatorios.service';
import { MuralModule } from '../mural/mural.module';
import { GraphModule } from '../graph/graph.module';
import { PerfilClienteModule } from '../perfil-cliente/perfil-cliente.module';
import { MisterMidiaService } from './mister-midia.service';
import { MisterResumoArquivoService } from './mister-resumo-arquivo.service';
import { MisterRelatorioController } from './mister-relatorio.controller';
import { MisterMarketingController } from './mister-marketing.controller';
import { MisterParaVoceController } from './mister-para-voce.controller';
import { MisterParaVoceService } from './mister-para-voce.service';
import { MisterPerfilController } from './perfil/perfil.controller';
import { AutorizacoesController } from './autorizacoes/autorizacoes.controller';
import { AutorizacoesPinService } from './autorizacoes/pin.service';
import { AutorizacoesService } from './autorizacoes/autorizacoes.service';
import { AutorizacoesSozinhoService } from './autorizacoes/sozinho.service';
import { AutorizacoesTelaService } from './autorizacoes/tela.service';
import { AutorizacoesBoletoService } from './autorizacoes/boleto.service';
import { AutorizacoesPeloMisterService } from './autorizacoes/pelo-mister.service';
import { AutorizacoesConversaService } from './autorizacoes/conversa.service';
import { AutorizacoesToquesService } from './autorizacoes/toques.service';
import { AutorizacoesUsoService } from './autorizacoes/uso.service';
import { MisterPerfilConversaService } from './perfil/perfil.conversa.service';
import { MisterPerfilNoiteService } from './perfil/perfil.noite.service';
import { MisterPerfilTelaService } from './perfil/perfil.tela.service';
import { MisterQuadroService } from './quadro/quadro.service';
import { MisterPedidoPlanoService } from './mister-pedido-plano.service';
import { MisterConversaTelaController } from './mister-conversa-tela.controller';
import { MisterConversaTelaService } from './mister-conversa-tela.service';
import { MisterDecisaoService } from './mister-decisao.service';
import { MisterGuardadosService } from './mister-guardados.service';
import { MisterMeusAvisosService } from './mister-meus-avisos.service';
import { MisterVencimentosService } from './mister-vencimentos.service';
import { MisterLeitorService } from './mister-leitor.service';
import { MisterLeitorCaixaService } from './mister-leitor-caixa.service';
import { MisterLeitorConsultaService } from './mister-leitor-consulta.service';
import { MisterNotasCompraService } from './mister-notas-compra.service';
import { MisterFiscalAvisosService } from './mister-fiscal-avisos.service';
import { MisterFiscalService } from './mister-fiscal.service';
import { MisterRecebiveisAvisosService } from './mister-recebiveis-avisos.service';
import { MisterRecebiveisService } from './mister-recebiveis.service';
import { MisterGovernoAvisosService } from './mister-governo-avisos.service';
import { MisterGovernoPapelService } from './mister-governo-papel.service';
import { MisterGovernoService } from './mister-governo.service';
import { MisterDadosService } from './mister-dados.service';
import { MisterManutencaoAvisosService } from './mister-manutencao-avisos.service';
import { MisterContratosService } from './mister-contratos.service';
import { MisterPrevisaoDoCaixaService } from './mister-previsao-do-caixa.service';
import { MisterCampanhasService } from './mister-campanhas.service';
import { MisterVagasService } from './mister-vagas.service';
import { MisterCampanhasVagasToquesService } from './mister-campanhas-vagas-toques.service';
import { MisterAplicativosService } from './mister-aplicativos.service';
import { MisterAplicativosAvisosService } from './mister-aplicativos-avisos.service';
import { MisterAplicativosToquesService } from './mister-aplicativos-toques.service';
import { MisterReputacaoAvisosService } from './mister-reputacao-avisos.service';
import { MisterReputacaoToquesService } from './mister-reputacao-toques.service';
import { MisterReputacaoService } from './mister-reputacao.service';
import { MisterPacoteAvisosService } from './mister-pacote-avisos.service';
import { MisterCentralService } from './mister-central.service';
import { MisterPacoteToquesService } from './mister-pacote-toques.service';
import { MisterPacoteService } from './mister-pacote.service';
import { MisterPrazosAvisosService } from './mister-prazos-avisos.service';
import { MisterPrazosToquesService } from './mister-prazos-toques.service';
import { MisterPrazosService } from './mister-prazos.service';
import { MisterSaudeService } from './mister-saude.service';
import { MisterSaudeClinicaService } from './mister-saude-clinica.service';
import { MisterSaudeToquesService } from './mister-saude-toques.service';
import { MisterFiscalizacaoService } from './mister-fiscalizacao.service';
import { MisterCozinhaService } from './mister-cozinha.service';
import { MisterCozinhaAvisosService } from './mister-cozinha-avisos.service';
import { MisterManutencaoFotosService } from './mister-manutencao-fotos.service';
import { MisterManutencaoService } from './mister-manutencao.service';
import { MisterOrcamentosService } from './mister-orcamentos.service';
import { MisterLucroToquesService } from './mister-lucro-toques.service';
import { MisterLucroService } from './mister-lucro.service';
import { MisterSaudeFotoService } from './mister-saude-foto.service';
import { VencimentosModule } from '../vencimentos/vencimentos.module';
import { AgendaObrigacoesModule } from '../agenda-obrigacoes/agenda-obrigacoes.module';
import { Caixa90DiasModule } from '../caixa-90-dias/caixa-90-dias.module';
import { ContratosDaLojaModule } from '../contratos-da-loja/contratos-da-loja.module';
import { TreinoEquipeModule } from '../treino-equipe/treino-equipe.module';
import { MisterSalaoService } from './mister-salao.service';
import { MisterPecasService } from './pecas/mister-pecas.service';
import { MisterPecasAvisosService } from './pecas/mister-pecas-avisos.service';
import { ManutencaoModule } from '../manutencao/manutencao.module';
import { ComprasProntasModule } from '../compras-prontas/compras-prontas.module';
import { LucroDoPratoModule } from '../lucro-do-prato/lucro-do-prato.module';
import { MisterComprasService } from './mister-compras.service';
import { MisterModule } from './mister.module';

// O AGENTE DE IA DO MISTER (mig 418; `docs/plano-mister.md`, F2): responde às perguntas da fila.
//  • À parte do `MisterModule` de propósito: as ferramentas de leitura usam os serviços das telas (Painel, Relatórios,
//    Estoque, Delivery, cozinha, Servidor local), e o módulo do Delivery importa o do WhatsApp, que importa o
//    `MisterModule`. O agente dentro dele fecharia um ciclo; aqui a seta tem um sentido só.
//  • A ligação com a entrada é pela fila: a entrada grava a pergunta (`MisterFilaService`, no `MisterModule`) e a fila
//    acorda o agente, que se apresenta a ela ao subir.
//  • A rotina dos AVISOS (`MisterAvisosService`, mig 419) mora aqui também: entrega no KDS (`KdsModule`) e no
//    Atendimento, e só roda na nuvem.
//  • Só sobe na nuvem (lista dos módulos só-nuvem do `app.module.ts`).
@Module({
  imports: [
    MisterModule,
    IaModule,
    ModuloModule,
    DashboardModule,
    RelatoriosModule,
    EstoqueModule,
    DeliveryModule,
    ProducaoPedidoModule,
    LicencaModule,
    VendasModule,
    EscalaModule,
    PontoModule,
    // F3 (os canais e as integrações): o login da 99 e o WhatsApp da loja. A pausa vem do DeliveryModule.
    IntegracoesModule,
    WhatsappModule,
    // F3, parte 2: a conferência do catálogo (a leitura guardada).
    ConferenciaModule,
    // A fila do Atendimento (a 14ª consulta).
    AtendimentoModule,
    KdsModule,
    // F3, vencimentos: a tabela do IBPT da loja (a mesma da Configuração fiscal).
    IbptModule,
    // F4.1 (as propostas): a consulta da nota na SEFAZ é a mesma do botão da tela.
    FiscalModule,
    // 27/11/2026: a foto do boleto, da conta ou da nota vai para a conta a pagar (o MESMO upload da tela).
    MidiaModule,
    // M3a (documentos por foto): a conta a pagar sai pelo MESMO serviço da tela do Financeiro.
    FinanceiroModule,
    // M3b (a nota do fornecedor por foto): a entrada no estoque sai pelo MESMO recebimento da tela.
    RecebimentoModule,
    // M3g parte 2 (o recado no mural): o "Publicar" sai pelo MESMO serviço da tela do Mural & clima.
    MuralModule,
    // Versão 5, M5a: a foto que a equipe manda é lida pelo DMS Graph (a ligação da empresa), como a do cliente.
    GraphModule,
    // Versão 6, M6g: a lista de compras cria o pedido pelo MESMO serviço da tela de Pedidos.
    ComprasModule,
    // Versão 9, O3: o cadastro do fornecedor pela conversa.
    FornecedorModule,
    // Versão 6, M6j (lote 2): a tarefa e a pausa do produto pelos MESMOS serviços das telas.
    TarefaModule,
    ProdutoModule,
    // Versão 6, M6j lote 6: os números dos clientes (o resumo de Delivery › Clientes).
    PerfilClienteModule,
    // Vencimentos, fase V2: guardar o papel pela foto, consultar e o "Estou resolvendo" pelo MESMO serviço da tela.
    VencimentosModule,
    // Agenda de impostos e obrigações, fase O3: os avisos, a guia pela foto e as perguntas, pelos MESMOS serviços da tela.
    AgendaObrigacoesModule,
    // Caixa dos próximos dias, fase CX2: o aperto que vem, o juro do limite e o Registrato, pela mesma conta da tela. Só lê.
    Caixa90DiasModule,
    // Contratos da loja, fase CX5: os avisos das datas, a consulta e o recado com "enviar" e o número, pelos MESMOS serviços da tela. Só da nuvem, como este.
    ContratosDaLojaModule,
    // Regras do salão e treino da equipe, fase ST5: os fatos dos avisos, pelas mesmas contas das telas. Só da nuvem, como este.
    TreinoEquipeModule,
    // Manutenção preventiva, fase M1: o que chegou à hora, pela mesma conta da tela. A área é dos dois lados; quem avisa é só daqui (V42).
    ManutencaoModule,
    // Compras e fornecedores, fase F5: a consulta, a mensagem ao fornecedor e os avisos, pelos MESMOS serviços das telas. Só da nuvem, como este.
    ComprasProntasModule,
    // Lucro de cada prato (LP-7): os pratos que uma nota de compra apertou, pela mesma conta da tela. Só da nuvem, como este.
    LucroDoPratoModule,
  ],
  // Os relatórios (mig 420) moram aqui: escrevem pelo mesmo agente das perguntas. As propostas (F4.1, mig 428) também:
  // os avisos as criam e elas executam pelos serviços das telas.
  // M3a (mig 439): os documentos por foto lançam a conta a pagar pelo serviço do Financeiro. M3b (mig 441): a nota do
  // fornecedor, pelo recebimento do Estoque.
  providers: [
    MisterFerramentasService,
    // Versão 10, C3: procurar no mapa e ler a tela como a pessoa (o bilhete de uma chamada, pela própria API).
    MisterTelasService,
    // Versão 10, C4: fazer uma tarefa pelo mapa (a escrita pela própria API, com o bilhete preso ao método e ao corpo).
    MisterTarefasService,
    // A escala pela conversa (fase E5): ler o período, guardar regras, montar a prévia e publicar com o PIN.
    MisterEscalaService,
    // As contas a pagar conferidas (fase C3): a cobrança, o PIN, o golpe do Pix e os botões das contas, pelos serviços da tela.
    MisterContasService,
    // A agenda de impostos (fase O3): a guia pela foto, o PIN, a pergunta ao contador e os botões dela, pelos serviços da tela.
    MisterAgendaService,
    MisterAgendaConsultaService,
    // Versão 10, C5: falar o PIN (ligar pela página do PIN; o áudio conferido pelo código, antes da fila e da IA).
    MisterPinFaladoService,
    // Versão 10, C7: aprender pela tarefa feita (os exemplos da empresa; Mister › O que aprendi).
    MisterAprendizadoService,
    MisterAgenteService,
    MisterAvisosService,
    MisterRelatoriosService,
    MisterPropostasService,
    MisterDocumentosService,
    MisterNotasService,
    // Fase 3 dos agentes: o leitor de fotos parado — a frase uma vez por parada, e o aviso de que voltou.
    MisterFotosParadasService,
    // M3c.2: o PDF do relatório por insumo (o toque em "PDF" e o "manda em PDF").
    MisterAnexosService,
    // M3c (mig 443): o link para encaminhar a quem não tem usuário (a foto do relatório, só leitura, 7 dias).
    MisterLinkPublicoService,
    // M3g parte 2 (mig 444): o rascunho do recado no mural e o toque em "Publicar" / "Mudar o texto".
    MisterRecadosService,
    // M3e parte 2: os botões do arquivo do ponto do mês ("Enviar ao contador" e "Ver antes").
    MisterPontoDoMesService,
    // Versão 4, M4d (mig 452): o "fica de olho" e o lembrete — a volta de cada minuto e o toque fora das 24 horas.
    MisterVigiaService,
    // Versão 6, M6e (mig 472): as regras de aviso de cada pessoa — a ferramenta, os botões e o motor de cada minuto.
    MisterRegrasService,
    // Versão 6, M6g (mig 475): a lista de compras pela conversa e pela planilha, até o pedido em Estoque › Pedidos.
    MisterListaService,
    // Versão 6, M6f parte 2 (mig 478): os padrões que o Mister percebe e as sugestões (nasce desligada: MISTER_PADROES).
    MisterPadroesService,
    // Versão 6, M6j: as ações pela porta `propor_acao` (lote 1, o Delivery), pelo botão de quem pediu.
    MisterAcoesService,
    // Versão 7, V7c: várias ações num pedido, com um botão só (cada passo pelo mesmo caminho de `propor_acao`).
    MisterPlanosService,
    // Versão 5, M5a: a foto (e o PDF) que a equipe manda — o DMS Graph lê, a IA da empresa de reserva; vira a pergunta.
    MisterMidiaService,
    // Versão 5, M5e (mig 461): o resumo com "📄 PDF" e "📊 Ver gráficos" e o toque nesses botões.
    MisterResumoArquivoService,
    // Versão 9, O2 (mig 503): os modelos de compra e os apelidos — a tela, o "Mudou:" da nota e os apelidos da lista.
    MisterCompraModelosService,
    // AG2 (mig 595): a tela "Para você" e o que ficou guardado e volta (o fim do horário de ficar quieto, o "agora não", a semana).
    MisterParaVoceService,
    // PV2a: as 17 áreas da loja. Cada área pergunta ao serviço da tela dela, achado na hora (`ModuleRef`).
    MisterQuadroService,
    // "O que ele aprendeu de mim" na tela (PV2b, mig 657).
    MisterPerfilTelaService,
    // E na conversa: o bloco, a ferramenta `lembrar` com assunto, a pergunta no fim da resposta e os botões.
    MisterPerfilConversaService,
    // "Perceber o meu jeito": a madrugada com IA (nasce desligada) e a limpeza do dia.
    MisterPerfilNoiteService,
    MisterGuardadosService,
    // AG2, passo 5: "por que você me mandou isso?", "não me mande isso" e o horário de ficar quieto, pela conversa.
    MisterMeusAvisosService,
    // AG2: a conversa com o Mister na tela (a mesma fila e a mesma memória do WhatsApp; a resposta volta para a tela).
    MisterConversaTelaService,
    // AG2, passo 3 (mig 595): a IA que escolhe o que vira mensagem, em teste — lê o diário, anota o que faria e não manda nada.
    MisterDecisaoService,
    // P55 (mig 603): o pedido do próximo plano de conteúdo ao Liame pelo Mister — o botão, o desfecho a quem pediu e os lembretes.
    MisterPedidoPlanoService,
    // Vencimentos, fase V2: o papel da foto (a proposta "Guardar"), os botões do aviso do último dia seguro e a consulta.
    MisterVencimentosService,
    // Leitor de documentos, fase LD3: o papel lido na conversa, o que espera na caixa do presidente e a pergunta sobre o que está escrito.
    // Só com `LEITOR_DE_PAPEIS` ligada.
    MisterLeitorService,
    MisterLeitorCaixaService,
    MisterLeitorConsultaService,
    // Notas de compra pela SEFAZ, fase N3: a consulta, as duas ações com o PIN (confirmar e "não conheço") e os botões dos avisos.
    // O serviço da tela é achado na hora pelo ModuleRef (o módulo das notas é só da nuvem — ERR-321).
    MisterNotasCompraService,
    // Fiscal do restaurante, fase FR4: a consulta, as três ações com os botões, e os avisos. Os dois acham a conferência na hora
    // (`ModuleRef`): o módulo dela é só da nuvem e não entra aqui.
    MisterFiscalService,
    MisterFiscalAvisosService,
    // Conciliação, fase CN5: a consulta, as duas ações com os botões, e os avisos. O módulo dela também é só da nuvem e é achado na hora.
    MisterRecebiveisService,
    MisterRecebiveisAvisosService,
    // Certidões e caixas do governo, fase G3: a consulta, o que a pessoa anota, o arquivo que chega e os avisos. O módulo é só da nuvem.
    MisterGovernoService,
    MisterGovernoPapelService,
    MisterGovernoAvisosService,
    // Dados pessoais e câmeras da loja, fase CD4: a consulta, o pedido e o caso que a pessoa dita. O módulo da área é só da nuvem e é achado na hora.
    MisterDadosService,
    // Prazos das pessoas e gorjeta do mês, fase D5: a consulta e o que se anota, os botões dos avisos e o comprovante que chega, e os
    // avisos. O módulo também é só da nuvem e é achado na hora.
    MisterPrazosService,
    MisterPrazosToquesService,
    MisterPrazosAvisosService,
    // Saúde e segurança do trabalho, fase SS4: a consulta, a ficha de quem se machucou e a tarefa da máquina, o pedido à clínica, os botões dos avisos e a foto
    // do lugar. O módulo da área é só da nuvem e é achado na hora.
    MisterSaudeService,
    MisterSaudeClinicaService,
    MisterSaudeToquesService,
    MisterSaudeFotoService,
    // Quando o fiscal chega, fase QF4: a consulta, a visita, o que a loja arruma e a pergunta a quem responde. O módulo da área é só da nuvem e é achado na hora.
    MisterFiscalizacaoService,
    // Compras e fornecedores, fase F5: as duas ferramentas, o "enviar" com o número e os botões dos avisos.
    MisterComprasService,
    // Segurança dos alimentos, fase S5: a consulta, as seis ações e os botões da comida. O módulo é só da nuvem, e a porta dele é achada na hora.
    MisterCozinhaService,
    MisterCozinhaAvisosService,
    // Manutenção preventiva, fase M4: a consulta da agenda, dos aparelhos, da conta e do caso da luz. O módulo da área é só da nuvem e é achado na hora.
    MisterManutencaoFotosService,
    MisterManutencaoService,
    // E o pedido de orçamento: a mensagem mostrada, o "enviar" digitado e o que deu.
    MisterOrcamentosService,
    // Contratos da loja, fase CX5: a consulta, o recado mostrado, o "enviar" digitado e o que deu. O módulo da área é só da nuvem e é achado na hora.
    MisterContratosService,
    // Caixa dos próximos dias, fase CX5: a consulta e a anotação do que foi uma retirada de sócio. O módulo da área, igual.
    MisterPrevisaoDoCaixaService,
    // Campanhas com teto e vagas em ordem, fase CV5: as consultas, a campanha mostrada, o "enviar" digitado, o que se faz com um toque e os botões dos avisos.
    // Os módulos das áreas são só da nuvem e são achados na hora.
    MisterCampanhasService,
    MisterVagasService,
    MisterCampanhasVagasToquesService,
    // Regras do salão e treino da equipe, fase ST5: as consultas, a lista da noite com o "enviar" digitado, a aula e o que se anota. As áreas são achadas na hora.
    MisterSalaoService,
    // As peças da pasta `pecas` (QP4, OL4, VI4 e EF4): a consulta, o que se faz com um toque ou com o PIN, e os avisos. As áreas são achadas na hora.
    MisterPecasService,
    MisterPecasAvisosService,
    // E o toque nos avisos dela: a pergunta da queda de luz e a visita da distribuidora.
    MisterManutencaoAvisosService,
    // Pacote do contador, fase P5: a consulta e as ações, os botões dos avisos e os avisos. O módulo dele é só da nuvem e é achado na hora.
    MisterPacoteService,
    MisterPacoteToquesService,
    MisterPacoteAvisosService,
    // Lucro de cada prato, fase LP5: a consulta, a pergunta à operadora do vale e o "enviar" digitado; e os botões dos avisos.
    MisterLucroService,
    MisterLucroToquesService,
    // A loja certa em todos os aplicativos, fase AP5: a consulta e as ações. O módulo delas é só da nuvem e é achado na hora.
    MisterAplicativosService,
    // E os botões dos avisos, e os avisos.
    MisterAplicativosToquesService,
    MisterAplicativosAvisosService,
    // Avaliações com resposta e quem teve problema, fase RC5: os avisos. O módulo delas é só da nuvem e é achado na hora.
    MisterReputacaoAvisosService,
    // E a consulta, as ações e os botões dos avisos delas.
    MisterReputacaoService,
    MisterReputacaoToquesService,
    // Uma voz só (PV2c): os casos da Central de Atendimento pelo Mister, quando a empresa liga.
    MisterCentralService,
    // O que o Mister pode fazer sem perguntar (AG12, mig 651): dar e parar, o PIN, o que a tela lê e o uso de cada uma.
    AutorizacoesService,
    AutorizacoesPinService,
    AutorizacoesSozinhoService,
    AutorizacoesTelaService,
    AutorizacoesUsoService,
    AutorizacoesBoletoService,
    // E a conversa delas (SQ3): a frase para a página do PIN, e os botões de cada mensagem.
    AutorizacoesPeloMisterService,
    AutorizacoesToquesService,
    AutorizacoesConversaService,
  ],
  // F4.2a (mig 433): as rotas públicas da página do link com PIN (`/m/<código>`), que respondem pelo serviço das propostas.
  // M3a parte 3: a parte "Documentos" do Mister na loja (a lista e o "Desfazer o lançamento").
  // M3c.4: a página do relatório por insumo ("Ver no Regem") e o PDF dela.
  // M3c (mig 443): as rotas públicas da página do link para encaminhar (`/m/r/<código>`).
  // Versão 6, M6f: a parte "Regras" do Mister na loja (a lista, pausar, retomar e apagar).
  // Versão 9, O2: a parte "Modelos de compra" do Mister na loja.
  controllers: [MisterLinkController, MisterDocumentosController, MisterRelatorioController, MisterMarketingController, MisterLinkPublicoController, MisterRegrasController, MisterCompraModelosController, MisterAprendizadoController, MisterParaVoceController, MisterConversaTelaController, MisterPerfilController, AutorizacoesController],
  // O aplicativo do Mister (App F1, `app/app-mister.module.ts`) usa a mesma conversa, a mesma caixa e o mesmo quadro da tela.
  exports: [MisterAgenteService, MisterAvisosService, MisterFerramentasService, MisterParaVoceService, MisterQuadroService, MisterConversaTelaService],
})
export class MisterAgenteModule {}
