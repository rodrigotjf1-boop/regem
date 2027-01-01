import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash, randomBytes } from 'crypto';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { horaNoFuso } from '../../common/data';
import { enfileirarComandoEdge } from '../../common/edge-comando';
import { PIN_INVALIDO } from '../../common/autorizacao-gestor';
import { uuidDeChave } from '../../common/id-deterministico';
import { pagoNoPixOnline } from '../../common/prazo-estorno-pix';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DeliveryService } from '../delivery/delivery.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ModuloService } from '../modulo/modulo.service';
import { CANAL_NA_TELA, pedidoComoNoQuadro, semValoresNoTexto } from './mister-agente.regras';
import { MisterEntradaService, QuemTocou } from './mister-entrada.service';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import type { Resposta } from './mister.regras';
import { pessoaVale } from './mister-vinculo.service';
import {
  CANAIS_DE_FORA,
  EstadoDoLink,
  PIN_TENTATIVAS,
  PREFIXO_DO_BOTAO,
  PROCEDIMENTOS,
  PROVEDOR_NA_TELA,
  PedidoDoCancelamento,
  ProcedimentoDoMister,
  TEXTOS_DA_PROPOSTA,
  TEXTOS_DO_CANCELAMENTO,
  TEXTOS_DO_LINK,
  TEXTOS_DO_REINICIO,
  apresentacaoDaProposta,
  apresentacaoDoCancelamento,
  nomeCurtoDoCliente,
  botoesDaProposta,
  caminhoDoLink,
  desfechoDoTeste,
  ehCodigoDoLink,
  ehPinValido,
  estadoDoLink,
  lerBotao,
  perguntaDaProposta,
  propostaDoAviso,
  reinicioServe,
  resultadoDaConsulta,
  servidorDoAviso,
  tentativasQueRestam,
  textoDoDesfecho,
  TEXTOS_DA_SESSAO,
} from './mister-procedimentos';
import { estadoDaSessao } from './mister-sessao';
import { PinDaPagina, TEXTOS_DA_APROVACAO, ehPinDeAprovacao } from './mister-aprovacao';
import { conferirPinDoMister, pinDaPagina, pinTravadoNoDia, type PorOndeConfirma } from './mister-aprovacao.service';
import { oQueFoiAutorizado } from './mister-pin-falado';
import { apresentacaoDaConta, apresentacaoDoCupom } from './mister-acoes-loja';
import { apresentacaoDaClassificacao } from './mister-acoes-banco';
import { apresentacaoDoCaixa } from './mister-acoes-caixa';
import { apresentacaoDoEntregador } from './mister-acoes-entregador';
import { apresentacaoDoPonto } from './mister-acoes-ponto';
import { apresentacaoDaPromocao } from './mister-acoes-cardapio';
import { apresentacaoDaCampanha } from './mister-acoes-campanha';
import { apresentacaoDoFiscal, BOTOES_DO_CONTADOR, ehAcaoFiscal, TEXTOS_DO_FISCAL_NO_MISTER } from './mister-acoes-fiscal';
import { ONDE_FICA_A_CONFERENCIA } from './mister-avisos-fiscal';
import { ONDE_FICA_A_CONCILIACAO } from './mister-avisos-recebiveis';
import { ACOES_DE_PIN, BOTOES_DA_IMAGEM, BOTOES_DO_DADO, TEXTOS_DAS_ACOES, apresentacaoDaBaixa, apresentacaoDoHorario, apresentacaoDoPreco, ehAcaoDoMister, ehDadoInformado } from './mister-acoes';
import { BOTOES_DO_PAPEL, TEXTOS_DO_VENCIMENTO } from './mister-acoes-vencimentos';
import { botoesGuardados, recusaDoPapel } from './mister-leitor';
import { PROCEDIMENTO_DO_PLANO, RESULTADO_DO_PLANO_TROCADO, TEXTOS_DO_PLANO, botoesDoPlano, textoDoPlano } from './mister-plano';
import { BOTOES_DO_PEDIDO, PROCEDIMENTO_DO_PEDIDO, TEXTOS_DO_PEDIDO, quemPediu, resumoGuardado } from './mister-pedido';
import { PROCEDIMENTO_DA_TAREFA, apresentacaoDaTarefa } from './mister-tarefas';
import { PROCEDIMENTO_DE_PUBLICAR, PROCEDIMENTOS_DA_ESCALA, apresentacaoDaEscala, ehDaEscala } from './mister-escala';
import { ehDaAgenda } from './mister-agenda';
import { PROCEDIMENTO_DE_LANCAR, apresentacaoDasContas, ehDasContas, nomeDoPedido } from './mister-contas';
import { PROCEDIMENTO_DO_CASO, TEXTOS_DO_CASO, apresentacaoDoCaso, ehDoCaso } from './mister-avisos-da-central';
import { PROCEDIMENTO_DE_MANDAR, TEXTOS_DAS_COMPRAS, apresentacaoDeMandar, ehDasCompras, esperaAFrase, nomeDoPedidoDeMandar } from './mister-compras';
import { apresentacaoDaNota, ehAcaoDaNota } from './mister-acoes-notas-compra';
import { apresentacaoDaConciliacao, ehAcaoDaConciliacao } from './mister-acoes-recebiveis';
import { apresentacaoDoGoverno, ehAcaoDoGoverno, NA_AUDITORIA, ondeConferir, recusadaNoGoverno } from './mister-acoes-governo';
import { apresentacaoDosDados, BOTOES_DOS_DADOS, ehAcaoDosDados, NA_AUDITORIA_DOS_DADOS, oQueFicaDosDados, recusadaNosDados } from './mister-acoes-dados';
import { ONDE_FICAM as ONDE_FICAM_OS_DADOS } from '../dados-da-loja/dados.regras';
import { apresentacaoDaManutencao, BOTOES_DA_MANUTENCAO, ehAcaoDaManutencao, oQueFicaDaManutencao, recusadaNaManutencao } from './mister-acoes-manutencao';
import { ONDE_FICA as ONDE_FICA_A_MANUTENCAO } from '../manutencao-nuvem/mister/na-conversa';
import { ehDoOrcamento, PROCEDIMENTO_DO_ORCAMENTO } from '../manutencao-nuvem/orcamentos/proposta-do-orcamento';
import { apresentacaoDoOrcamento, nomeDoOrcamento, TEXTOS_DO_ORCAMENTO } from './mister-orcamentos';
import { ONDE_FICAM_AS_RETIRADAS } from '../caixa-90-dias/listas-da-conversa';
import { ehDoRecado, PROCEDIMENTO_DO_RECADO } from '../contratos-da-loja/proposta-do-recado';
import { apresentacaoDoSalao, BOTOES_DO_SALAO, ehAcaoDoSalao, naAuditoriaDoSalao, ondeConferirNoSalao, recusadaNoSalao } from './mister-acoes-salao';
import { apresentacaoDaRetirada, BOTOES_DA_RETIRADA, ehAcaoDaRetirada, NA_AUDITORIA_DA_RETIRADA, TEXTOS_DA_RETIRADA } from './mister-acoes-retirada';
import { apresentacaoDoRecado, NA_AUDITORIA_DO_RECADO, nomeDoRecadoVencido, TEXTOS_DO_RECADO_DO_CONTRATO } from './mister-contratos';
import { acaoReservada, apresentacaoDaPeca, assinaNaPagina, botoesDaPeca, ehAcaoDaPeca, naAuditoriaDaPeca, ondeConferirNaPeca, recusadaNaPeca } from './pecas/pecas';
import { apresentacaoDaAssinatura, ehDaAssinatura, nomeDaAssinaturaVencida, TEXTOS_DE_ASSINAR } from './autorizacoes/proposta';
import { ehDaCampanha, PROCEDIMENTO_DA_CAMPANHA } from '../campanhas-com-teto/proposta-da-campanha';
import { apresentacaoDeMandarCampanha, NA_AUDITORIA_DA_CAMPANHA, nomeDaCampanhaVencida, TEXTOS_DA_CAMPANHA } from './mister-campanhas';
import { apresentacaoDeCampanhaOuVaga, botoesDeCampanhaOuVaga, ehDeCampanhaOuVaga, naAuditoriaDeCampanhaOuVaga, ondeFica, TEXTOS_DE_CAMPANHA_E_VAGA } from './mister-acoes-campanhas-vagas';
import { ehDaPergunta } from '../lucro-do-prato/taxas/proposta-da-pergunta';
import { apresentacaoDaPergunta, nomeDaPergunta, TEXTOS_DA_PERGUNTA } from './mister-lucro';
import { botoesDoPedidoDoGoverno } from './mister-governo-conversa';
import { apresentacaoDosPrazos, ehAcaoDosPrazos, NA_AUDITORIA_DOS_PRAZOS, ondeConferirOsPrazos, recusadaNosPrazos, soDoPresidenteNosPrazos } from './mister-acoes-prazos';
import { botoesDoPedidoDosPrazos } from './mister-prazos-conversa';
import { apresentacaoDoPacote, BOTOES_DO_PACOTE, ehAcaoDoPacote, ehDoEnvio, naAuditoriaDoPacote, ondeConferirOPacote, recusadaNoPacote } from './mister-acoes-pacote';
import { ACOES_DOS_APLICATIVOS, apresentacaoDosAplicativos, BOTOES_DOS_APLICATIVOS, ehAcaoDosAplicativos, ondeConferirOsAplicativos, recusadaNosAplicativos } from './mister-acoes-aplicativos';
import { apresentacaoDaReputacao, BOTOES_DA_REPUTACAO, ehAcaoDaReputacao, ondeConferirAReputacao, recusadaNaReputacao, soNaPagina } from './mister-acoes-reputacao';
import { apresentacaoDaSaude, BOTOES_DA_SAUDE, ehAcaoDaSaude, naAuditoriaDaSaude, ondeConferirASaude, oQueFicaDaSaude, recusadaNaSaude } from './mister-acoes-saude';
import { apresentacaoDaFiscalizacao, BOTOES_DA_FISCALIZACAO, ehAcaoDaFiscalizacao, NA_AUDITORIA_DA_FISCALIZACAO, ONDE_CONFERIR_A_FISCALIZACAO, oQueFicaDaFiscalizacao, recusadaNaFiscalizacao } from './mister-acoes-fiscalizacao';
import { ehDoExame, esperaAFraseDoExame, TEXTOS_DO_EXAME } from './mister-saude-clinica';
import { apresentacaoDaCozinha, ehAcaoDaCozinha, NA_AUDITORIA_DA_COZINHA, ondeConferirNaCozinha, recusadaNaCozinha } from './mister-acoes-cozinha';
import { botoesDoPedidoDaCozinha } from './mister-cozinha-conversa';
import { TEXTOS_DO_PIN_FALADO, pinFaladoLigado } from './mister-pin-falado';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import { MisterConversaConfigService } from './mister-conversa-config.service';
import { AgentesService } from '../agentes/agentes.service';
import { AGENTE_MISTER, FRASE_DO_MISTER_PARADO } from '../agentes/agentes.regras';
import { linhasDoJeito } from './mister-agente.regras';
import { modeloDasPerguntas } from './mister-laco';
import { PRAZO_DA_RESPOSTA_ESCRITA_MS, RECURSO_DA_RESPOSTA_ESCRITA, SAIDA_DA_RESPOSTA_ESCRITA, conferirRespostaEscrita, instrucoesDaRespostaEscrita } from './mister-resposta-escrita';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';
/** O comando do servidor da loja de cada procedimento da impressora. */
const COMANDO_DA_IMPRESSORA = { imprimir_teste: 'testar_impressora', reiniciar_impressao: 'reiniciar_impressao' } as const;

/** A proposta pendente de um aviso, pronta para ir com ele: a pergunta e os botões. */
export interface PropostaPendente {
  id: string;
  procedimento: ProcedimentoDoMister;
  /** botao: vai com "Autorizar" e "Não agora"; pin (F4.2): vai com o link "Abrir no Regem" (`enviarLink`), sem botões. */
  nivel: 'botao' | 'pin';
  pergunta: string;
  botoes: { id: string; titulo: string }[];
}

/** Uma proposta como a tela "Para você" a mostra a quem pode responder (ou já respondeu). */
export interface PropostaDaPessoa {
  id: string;
  avisoId: string;
  unidadeId: string | null;
  procedimento: string;
  nivel: 'botao' | 'pin';
  situacao: string;
  parametros: any;
  /** O que vai ser feito, em texto: a primeira linha é o título. */
  titulo: string;
  botoes: { id: string; titulo: string }[];
  criadaEm: string;
  venceEm: string;
  concluidaEm: string | null;
  resultado: string | null;
}

/** O pedido que a proposta de cancelamento quer cancelar, como o banco o tem agora (F4.2b). */
interface PedidoLido extends PedidoDoCancelamento {
  id: string;
  status: string;
  /** A linha do estorno do Pix (só nuvem), quando já existe: pendente | processando | feito | falhou. */
  estorno: string | null;
  estornoErro: string | null;
}

/** O que a página do link (`/m/<código>`, F4.2a) mostra — decidido no servidor; a página nunca sabe o PIN certo. */
export interface VistaDoLink {
  estado: EstadoDoLink;
  empresa: string;
  titulo: string;
  itens: string[];
  detalhe: string | null;
  valor: number | null;
  /** O rótulo do botão de autorizar ("Autorizar o cancelamento"). */
  botao: string;
  /** "Pedido pelo Mister às 21:02, para Ana (presidente)." */
  pedidoPor: string;
  valeAte: string;
  valeAteHora: string;
  /** As tentativas de PIN que ainda restam neste link. */
  restam: number;
  /** Só enquanto espera: qual PIN vale aqui e, no de aprovação, a frase secreta da pessoa (D-AG-63). */
  pin: PinDaPagina | null;
  resultado: string | null;
  /** A hora em que a proposta terminou (feita, não deu, recusada, bloqueada). */
  concluidaHora: string | null;
  /** Quem respondeu e quando (os 4 últimos dígitos do telefone, nunca o número inteiro). */
  respondida: { hora: string; nome: string; final: string | null } | null;
  /** A frase do PIN errado, na resposta de "Autorizar". */
  erro: string | null;
}

/** O resumo do código do link: o banco guarda só ele (o código inteiro nunca fica guardado). */
const resumoDoCodigo = (codigo: string) => createHash('sha256').update(codigo).digest('hex');
const baseDoApp = () => String(process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/+$/, '');
const primeiroNome = (nome: unknown) => String(nome ?? '').trim().split(/\s+/)[0] || 'quem recebeu';

/**
 * AS PROPOSTAS DO MISTER (F4.1, mig 428). Nasce com o aviso que um procedimento do catálogo resolve; vai ao presidente com
 * "Autorizar" e "Não agora"; o toque autoriza UMA vez dentro do prazo (gravação condicional); a execução passa pelo serviço
 * da tela; a conferência diz "feito" só com o efeito visto. Tudo da nuvem.
 */
@Injectable()
export class MisterPropostasService implements OnModuleInit {
  private readonly logger = new Logger('MisterPropostas');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
    // O tipo é a classe (o Nest injeta pelo tipo refletido; um `Pick` viraria `Object` e nada seria injetado).
    @Optional() private readonly fiscal?: FiscalService,
    @Optional() private readonly auditoria?: AuditoriaService,
    // F4.2a: o link só vale com o módulo Mister ligado na loja da proposta (desligar corta na hora).
    @Optional() private readonly modulos?: ModuloService,
    // F4.2b: o cancelamento é o MESMO do botão "Cancelar" do painel do Delivery.
    @Optional() private readonly delivery?: DeliveryService,
    // Versão 10, C9: o "feito" e o "não deu" escritos pela IA (com "A IA escreve as respostas" ligado pela empresa, mig 506).
    @Optional() private readonly ia?: IaEmpresaService,
    @Optional() private readonly conversa?: MisterConversaConfigService,
    // A parada do Mister (fase 3 dos agentes). Sem ele (os testes antigos), nunca parado.
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  // Versão 6, M6j: as ações da porta `propor_acao` moram no `MisterAcoesService`, que se apresenta (nenhum injeta o outro
  // nos dois sentidos). Ele executa pelo serviço da tela, confere o efeito e devolve o desfecho — o "feito" sai daqui.
  // `mais`: o link ou os botões que vão na mesma mensagem do desfecho. `esperar`: já foi pedido lá fora, e a resposta ainda não veio: quem
  // conclui é a volta de `conferir`, que pergunta de novo.
  private acao: ((p: { id: string; tenantId: string; unidadeId: string | null; procedimento: string; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string; mais?: Partial<Resposta>; esperar?: boolean }>) | null = null;
  registrarAcao(f: (p: { id: string; tenantId: string; unidadeId: string | null; procedimento: string; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string; mais?: Partial<Resposta>; esperar?: boolean }>): void {
    this.acao = f;
  }

  // Versão 7, V7c: o plano (várias ações num botão) mora no `MisterPlanosService`, que se apresenta como as ações. Aqui passam
  // o toque no plano e o fim de cada passo; a execução de cada passo continua sendo o `executar` daqui.
  private plano: ((id: string) => Promise<void>) | null = null;
  registrarPlano(f: (id: string) => Promise<void>): void {
    this.plano = f;
  }
  // Versão 10, C6b: o pedido do gerente ao presidente mora no `MisterAcoesService` (ele confere a ação como o presidente, grava a
  // proposta para ele e a manda ao WhatsApp dele). Aqui passa o toque do gerente em "Pedir ao presidente".
  private pedido: ((p: { id: string; tenantId: string; unidadeId: string | null; procedimento: string; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarPedido(f: (p: { id: string; tenantId: string; unidadeId: string | null; procedimento: string; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.pedido = f;
  }

  // Versão 10, C7: aprender pela tarefa feita mora no `MisterAprendizadoService`; aqui passa a proposta que terminou "feita".
  private aprender: ((p: { tenantId: string; procedimento?: string; parametros?: any; autorizadaPor: string | null }) => Promise<void>) | null = null;
  registrarAprender(f: (p: { tenantId: string; procedimento?: string; parametros?: any; autorizadaPor: string | null }) => Promise<void>): void {
    this.aprender = f;
  }

  // Versão 10, C4: a tarefa pelo mapa (`fazer_no_regem`) mora no `MisterTarefasService`; aqui passa o "Autorizar" de quem pediu.
  private tarefa: ((p: { id: string; tenantId: string; unidadeId: string | null; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarTarefa(f: (p: { id: string; tenantId: string; unidadeId: string | null; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.tarefa = f;
  }

  // A escala pela conversa (fase E5): guardar regras (o botão) e publicar (o PIN) moram no `MisterEscalaService`.
  private escala: ((p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarEscala(f: (p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.escala = f;
  }

  // Manutenção preventiva, fase M4: mandar o pedido de orçamento que a pessoa viu e confirmou digitando "enviar" e o número mora no `MisterOrcamentosService`.
  private orcamentos: ((p: { id: string; tenantId: string; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarOrcamentos(f: (p: { id: string; tenantId: string; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.orcamentos = f;
  }

  // Contratos da loja, fase CX5: mandar o recado que a pessoa viu e confirmou digitando "enviar" e o número mora no `MisterContratosService`.
  private recados: ((p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarRecadosDosContratos(f: (p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.recados = f;
  }

  // Campanhas com teto, fase CV5: marcar a campanha que o presidente viu na página e confirmou com o PIN mora no `MisterCampanhasService`.
  private campanhasComTeto: ((p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarCampanhas(f: (p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.campanhasComTeto = f;
  }

  // Lucro de cada prato, fase LP5: mandar a pergunta à operadora do vale que o presidente viu e confirmou digitando "enviar" e o número mora no `MisterLucroService`.
  private pergunta: ((p: { id: string; tenantId: string; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarPergunta(f: (p: { id: string; tenantId: string; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.pergunta = f;
  }

  // O que o Mister pode fazer sem perguntar (AG12, fase SQ1): a proposta que uma frase assinada aprovou anda pela mesma porta daqui; quem
  // confere a frase logo antes do efeito, e quem fecha o uso dela, é o `AutorizacoesUsoService`. Sem ele, nada sai.
  private frase: PelaFrase | null = null;
  registrarPelaFrase(f: PelaFrase): void {
    this.frase = f;
  }
  // E a própria frase, que o presidente leu na página e assinou com o PIN (SQ3): quem a grava é o `AutorizacoesPeloMisterService`.
  private assinatura: ((p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarAssinatura(f: (p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.assinatura = f;
  }

  // As contas a pagar conferidas (fase C3): lançar, liberar e dar baixa, sempre com o PIN, moram no `MisterContasService`.
  private contas: ((p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarContas(f: (p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.contas = f;
  }

  // Uma voz só (PV2c): a resposta a um caso da Central, sempre com o PIN de quem tocou, mora no `MisterCentralService`.
  private casos: ((p: { id: string; tenantId: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarCasos(f: (p: { id: string; tenantId: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.casos = f;
  }

  // A agenda de impostos (fase O3): lançar a guia, sempre com o PIN, mora no `MisterAgendaService`.
  private agenda: ((p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarAgenda(f: (p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.agenda = f;
  }

  // As compras (fase F5): mandar ao fornecedor a mensagem que a pessoa viu e confirmou digitando "enviar" e o número mora no `MisterComprasService`.
  private compras: ((p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>) | null = null;
  registrarCompras(f: (p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }) => Promise<{ feita: boolean; texto: string }>): void {
    this.compras = f;
  }

  /**
   * A gravação de uma proposta da conversa (a ação, o pedido ao presidente, a tarefa pelo mapa): uma por "aviso" (a chave) e
   * procedimento, renovando a que acabou; a autorizada e a executando não renovam (null).
   */
  async gravarDaConversa(
    tenantId: string,
    unidadeId: string | null,
    avisoId: string,
    procedimento: string,
    nivel: 'botao' | 'pin',
    parametros: Record<string, unknown>,
    prazoMin: number,
  ): Promise<{ id: string; venceEm: string | Date } | null> {
    const params = JSON.stringify(parametros);
    await this.db.transaction(async (tx) => {
      // Rodada 7, MIS-D-01 (ERR-655): o botão leva só o id da proposta. Pedido NOVO com outros parâmetros (pausar outros canais,
      // o pedido do gerente que mudou) regravava a MESMA linha — e o "Autorizar" de uma mensagem anterior fazia o pedido novo.
      // Agora a linha antiga sai do caminho (a pendente vira "substituída"; a terminada fica como foi, no histórico) e o pedido
      // novo nasce com outro id: cada botão só faz o que a mensagem dele mostrou. O mesmo pedido (os mesmos parâmetros) renova
      // a linha, como antes.
      await tx.execute(sql`
        update mister_proposta
           set aviso_id = gen_random_uuid(),
               situacao = case when situacao = 'proposta' then 'vencida' else situacao end,
               concluida_em = case when situacao = 'proposta' then clock_timestamp() else concluida_em end,
               resultado = case when situacao = 'proposta' then 'substituída por um pedido novo' else resultado end
         where aviso_id = ${avisoId}::uuid and procedimento = ${procedimento}
           and situacao in ('vencida', 'recusada', 'nao_deu', 'feita', 'proposta')
           and parametros is distinct from ${params}::jsonb`);
      await tx.execute(sql`
        insert into mister_proposta (tenant_id, unidade_id, aviso_id, procedimento, parametros, nivel, vence_em)
        values (${tenantId}::uuid, ${unidadeId}::uuid, ${avisoId}::uuid, ${procedimento}, ${params}::jsonb, ${nivel},
                clock_timestamp() + make_interval(mins => ${prazoMin}::int))
        on conflict (aviso_id, procedimento) do update
          set situacao = 'proposta', criada_em = clock_timestamp(), vence_em = excluded.vence_em, parametros = excluded.parametros, nivel = excluded.nivel,
              unidade_id = excluded.unidade_id, respondida_em = null, autorizada_por = null, telefone_final = null, executada_em = null,
              conferir_ate = null, concluida_em = null, resultado = null,
              link_hash = null, link_para = null, link_criado_em = null, link_aberto_em = null, pin_erros = 0, bloqueada_em = null
          where mister_proposta.situacao in ('vencida', 'recusada', 'nao_deu', 'feita', 'proposta')`);
    });
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, vence_em as "venceEm" from mister_proposta
         where aviso_id = ${avisoId}::uuid and procedimento = ${procedimento} and situacao = 'proposta' and vence_em > now()`),
    );
    return p ? { id: p.id, venceEm: p.venceEm } : null;
  }

  /** Um passo do plano terminou (feito, não deu, recusado ou vencido): o plano segue. Não segura quem chamou. */
  private planoAndou(planoId: unknown): void {
    if (typeof planoId !== 'string' || !this.plano) return;
    void this.plano(planoId).catch((e) => this.logger.error(`o plano ${planoId} não andou — ${e?.message ?? e}`));
  }

  /** O toque num botão de proposta chega pela entrada do WhatsApp, que mora no módulo de baixo. */
  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DO_BOTAO, (botaoId, quem) => this.responder(botaoId, quem));
  }

  // ───────────────────────────── propor ─────────────────────────────

  /**
   * A proposta de um aviso aberto, se um procedimento do catálogo o resolve. Uma por aviso e procedimento (índice único):
   * a volta repetida devolve a mesma. A que VENCEU sem resposta renova quando o aviso vai de novo a quem autoriza (o
   * toque no modelo horas depois, a escalada) — a respondida nunca renova. Só devolve a que espera resposta.
   */
  async propor(a: { id: string; tenantId: string; unidadeId: string | null; tipo: string; chave: string }): Promise<PropostaPendente | null> {
    const p = propostaDoAviso(a, { reinicioServe: await this.reinicioServe(a) });
    if (!p) return null;
    // Uma autorização assinada já está fazendo isto agora: não se pergunta de novo.
    if (await this.frase?.cuidando(a)) return null;
    const proc = PROCEDIMENTOS[p.procedimento];
    try {
      await this.db.execute(sql`
        insert into mister_proposta (tenant_id, unidade_id, aviso_id, procedimento, parametros, nivel, vence_em)
        values (${a.tenantId}::uuid, ${a.unidadeId}::uuid, ${a.id}::uuid, ${p.procedimento}, ${JSON.stringify(p.parametros)}::jsonb, ${proc.nivel},
                clock_timestamp() + make_interval(mins => ${proc.prazoMin}::int))
        on conflict (aviso_id, procedimento) do update
          set situacao = 'proposta', vence_em = excluded.vence_em, concluida_em = null, resultado = null, nivel = excluded.nivel
          where mister_proposta.situacao = 'vencida' or (mister_proposta.situacao = 'proposta' and mister_proposta.vence_em <= now())`);
      return await this.pendenteDoAviso(a.id);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a proposta do aviso ${a.id} não foi criada — ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * F4.4: o aviso da impressora pede o reinício do serviço de impressão? Pelo motivo do vigia (a que parou de responder)
   * e pela versão que o servidor da loja do aviso informou por último (`edge_status`). Sem a tabela (o banco do servidor
   * da loja) ou sem a versão, não: fica a via de teste.
   */
  private async reinicioServe(a: { id: string; tenantId: string; tipo: string; chave: string }): Promise<boolean> {
    const servidor = servidorDoAviso(a);
    if (!servidor) return false;
    try {
      const [l] = linhas(
        await this.db.execute(sql`
          select (select dados ->> 'motivo' from mister_aviso where id = ${a.id}::uuid) as motivo,
                 (select versao from edge_status where equipamento_id = ${servidor}::uuid and tenant_id = ${a.tenantId}::uuid) as versao`),
      );
      return reinicioServe({ motivo: l?.motivo, versao: l?.versao });
    } catch (e: any) {
      if (!semTabela(e) && e?.code !== '42703') this.logger.warn(`a versão do servidor do aviso ${a.id} não foi lida — ${e?.message ?? e}`);
      return false;
    }
  }

  /** A proposta do aviso que ainda espera resposta (no prazo); null quando não há. */
  async pendenteDoAviso(avisoId: string): Promise<PropostaPendente | null> {
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, procedimento from mister_proposta
         where aviso_id = ${avisoId}::uuid and situacao = 'proposta' and vence_em > now() and nivel = 'botao'
         order by criada_em limit 1`),
    );
    if (!p || !(p.procedimento in PROCEDIMENTOS)) return null;
    return { id: p.id, procedimento: p.procedimento, nivel: 'botao', pergunta: perguntaDaProposta(p.procedimento), botoes: botoesDaProposta(p.id) };
  }

  /**
   * F4.2b: a proposta de cancelar um pedido (nasce da pergunta, F4.3 — não de aviso). Uma por pedido: o "aviso" da linha é
   * um id fixo do pedido (`uuidDeChave`), e o índice único da 428 não deixa duas. Renova a que acabou sem cancelar
   * (vencida, não autorizada, bloqueada, não deu) e devolve a que ainda espera — a autorizada, a executando e a feita
   * nunca renovam. A mensagem vai com o link (`enviarLink`), nunca com botões.
   */
  async proporCancelamento(a: { tenantId: string; unidadeId: string | null; pedidoId: string }, pedido: PedidoDoCancelamento): Promise<PropostaPendente | null> {
    const proc = PROCEDIMENTOS.cancelar_pedido;
    const avisoId = uuidDeChave('mister:cancelar_pedido:', a.tenantId, ':', a.pedidoId);
    try {
      await this.db.execute(sql`
        insert into mister_proposta (tenant_id, unidade_id, aviso_id, procedimento, parametros, nivel, vence_em)
        values (${a.tenantId}::uuid, ${a.unidadeId}::uuid, ${avisoId}::uuid, 'cancelar_pedido', ${JSON.stringify({ pedidoId: a.pedidoId })}::jsonb, ${proc.nivel},
                clock_timestamp() + make_interval(mins => ${proc.prazoMin}::int))
        on conflict (aviso_id, procedimento) do update
          set situacao = 'proposta', criada_em = clock_timestamp(), vence_em = excluded.vence_em, respondida_em = null, autorizada_por = null,
              telefone_final = null, executada_em = null, conferir_ate = null, concluida_em = null, resultado = null,
              link_hash = null, link_para = null, link_criado_em = null, link_aberto_em = null, pin_erros = 0, bloqueada_em = null
          where mister_proposta.situacao in ('vencida', 'recusada', 'nao_deu')
             or (mister_proposta.situacao = 'proposta' and mister_proposta.vence_em <= now())`);
      const [p] = linhas(
        await this.db.execute(sql`
          select id::text as id, vence_em as "venceEm" from mister_proposta
           where aviso_id = ${avisoId}::uuid and procedimento = 'cancelar_pedido' and situacao = 'proposta' and vence_em > now()`),
      );
      if (!p) return null;
      return { id: p.id, procedimento: 'cancelar_pedido', nivel: 'pin', pergunta: TEXTOS_DO_CANCELAMENTO.link(pedido, horaNoFuso(new Date(p.venceEm))), botoes: [] };
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a proposta de cancelar o pedido ${a.pedidoId} não foi criada — ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * Versão 6, M6d (mig 476): a proposta da SESSÃO COM PIN de uma pessoa (presidente ou gerente) — uma por pessoa (o id fixo
   * pela chave), renovada quando acabou (vencida, não autorizada, bloqueada, não deu ou já feita — a sessão anterior passou).
   * `nova` = criada ou renovada agora (quem chama manda o link só então: a pergunta seguinte, com o link ainda valendo, não
   * manda outro). A mensagem vai com o link (`enviarLink`), nunca com botões.
   */
  async proporSessao(tenantId: string, colaboradorId: string, horas: number): Promise<{ p: PropostaPendente; nova: boolean } | null> {
    const proc = PROCEDIMENTOS.abrir_sessao;
    const avisoId = uuidDeChave('mister:abrir_sessao:', tenantId, ':', colaboradorId);
    try {
      const mudou = linhas(
        await this.db.execute(sql`
          insert into mister_proposta (tenant_id, unidade_id, aviso_id, procedimento, parametros, nivel, vence_em)
          values (${tenantId}::uuid, null, ${avisoId}::uuid, 'abrir_sessao', ${JSON.stringify({ colaboradorId, horas })}::jsonb, ${proc.nivel},
                  clock_timestamp() + make_interval(mins => ${proc.prazoMin}::int))
          on conflict (aviso_id, procedimento) do update
            set situacao = 'proposta', criada_em = clock_timestamp(), vence_em = excluded.vence_em, parametros = excluded.parametros,
                respondida_em = null, autorizada_por = null, telefone_final = null, executada_em = null, conferir_ate = null,
                concluida_em = null, resultado = null, link_hash = null, link_para = null, link_criado_em = null, link_aberto_em = null,
                pin_erros = 0, bloqueada_em = null
            where mister_proposta.situacao in ('vencida', 'recusada', 'nao_deu', 'feita')
               or (mister_proposta.situacao = 'proposta' and mister_proposta.vence_em <= now())
               -- ERR-642: o link da ligação anterior não vale mais — a sessão renova e o link novo sai.
               or (mister_proposta.situacao = 'proposta' and mister_proposta.link_criado_em < (
                     select ligado_em from mister_vinculo where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid))
          returning id`),
      );
      const [p] = linhas(
        await this.db.execute(sql`
          select id::text as id, vence_em as "venceEm" from mister_proposta
           where aviso_id = ${avisoId}::uuid and procedimento = 'abrir_sessao' and situacao = 'proposta' and vence_em > now()`),
      );
      if (!p) return null;
      return { p: { id: p.id, procedimento: 'abrir_sessao', nivel: 'pin', pergunta: TEXTOS_DA_SESSAO.link(horas, horaNoFuso(new Date(p.venceEm))), botoes: [] }, nova: mudou.length > 0 };
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a proposta da sessão com PIN não foi criada — ${e?.message ?? e}`);
      return null;
    }
  }

  /** O pedido como o banco o tem agora, com o estorno do Pix quando já existe (a tabela é só da nuvem). */
  async lerPedido(tenantId: string, pedidoId: unknown): Promise<PedidoLido | null> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(pedidoId ?? ''))) return null;
    const [pe] = linhas(
      await this.db.execute(sql`
        select pe.id::text as id, pe.canal, pe.numero, pe.display_id as "displayId", pe.cliente_nome as cliente, pe.total, pe.status, pe.pago,
               pe.status_pagamento as "statusPagamento", pe.gateway_payment_id as "gatewayPaymentId", pe.gateway_provider as "gatewayProvider",
               pe.sinal_status as "sinalStatus"
          from pedido_externo pe
         where pe.tenant_id = ${tenantId}::uuid and pe.id = ${String(pedidoId)}::uuid`),
    );
    if (!pe) return null;
    let estorno: { situacao: string | null; erro: string | null } = { situacao: null, erro: null };
    try {
      const [e] = linhas(await this.db.execute(sql`select situacao, erro from pedido_estorno where pedido_id = ${pe.id}::uuid`));
      if (e) estorno = { situacao: e.situacao ?? null, erro: e.erro ?? null };
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    return {
      id: pe.id,
      status: String(pe.status ?? ''),
      nome: pedidoComoNoQuadro(pe),
      canal: CANAL_NA_TELA[String(pe.canal ?? '')] ?? String(pe.canal ?? ''),
      canalExterno: CANAIS_DE_FORA.includes(String(pe.canal ?? '')),
      cliente: nomeCurtoDoCliente(pe.cliente),
      total: Number(pe.total) || 0,
      pagoNoPix: pagoNoPixOnline(pe),
      provedor: PROVEDOR_NA_TELA[String(pe.gatewayProvider ?? '')] ?? null,
      estorno: estorno.situacao,
      estornoErro: estorno.erro,
    };
  }

  // ───────────────────────────── a resposta ─────────────────────────────

  /**
   * O toque em "Autorizar" ou "Não agora". Devolve false só quando a proposta não é de nenhuma empresa deste telefone (a
   * entrada responde "não achei"). Gerente não autoriza (até o perfil de permissões); vencida e já respondida têm a frase.
   */
  async responder(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotao(botaoId);
    const empresas = quem.vinculos.map((v) => v.tenantId);
    if (!b || !empresas.length) return false;
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", procedimento, situacao, vence_em as "venceEm", nivel, parametros, resultado
          from mister_proposta
         where id = ${b.propostaId}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`),
    );
    if (!p) return false;
    const v = quem.vinculos.find((x) => x.tenantId === p.tenantId)!;
    // A proposta de PIN (F4.2a) nunca se autoriza por botão — nem com o id montado à mão: só pela página do link.
    if (p.nivel === 'pin') {
      const [c] = linhas(await this.db.execute(sql`select nome from colaborador where id = ${v.colaboradorId}::uuid and tenant_id = ${p.tenantId}::uuid`));
      await this.falar(quem.telefone, TEXTOS_DO_LINK.soPeloLink(primeiroNome(c?.nome)));
      return true;
    }
    // M4 e LP5: o pedido de orçamento e a pergunta à operadora não saem por botão, nem com o id montado à mão: só com a frase digitada por quem pediu.
    if (ehDoOrcamento(p.procedimento) || ehDaPergunta(p.procedimento)) {
      const dele = v.colaboradorId === String(p.parametros?.colaboradorId ?? '');
      const { digite } = ehDaPergunta(p.procedimento) ? TEXTOS_DA_PERGUNTA : TEXTOS_DO_ORCAMENTO;
      await this.falar(quem.telefone, dele ? digite(String(p.parametros?.frase ?? 'enviar')) : TEXTOS_DAS_ACOES.naoDisponivel);
      return true;
    }
    // CX5: o recado de um contrato, igual.
    if (ehDoRecado(p.procedimento)) {
      const dele = v.colaboradorId === String(p.parametros?.colaboradorId ?? '');
      await this.falar(quem.telefone, dele ? TEXTOS_DO_RECADO_DO_CONTRATO.digite(Number(p.parametros?.numero ?? 0), String(p.parametros?.frase ?? 'enviar')) : TEXTOS_DAS_ACOES.naoDisponivel);
      return true;
    }
    // Versão 6, M6j: a ação da porta `propor_acao` é de QUEM pediu — só essa pessoa autoriza (o presidente ou o gerente com
    // a permissão do perfil, conferida ao propor e de novo ao executar). As outras propostas seguem só do presidente.
    // V7c: o plano é, como a ação, de quem pediu.
    const plano = p.procedimento === PROCEDIMENTO_DO_PLANO;
    // Versão 10, C6b: o "Pedir ao presidente" também é de quem pediu (o gerente).
    const doPedido = p.procedimento === PROCEDIMENTO_DO_PEDIDO;
    // C4: a tarefa pelo mapa também é de quem pediu.
    // E5: a escala também — as regras e a publicação são de quem pediu. As contas a pagar, igual.
    const acao =
      ehAcaoDoMister(p.procedimento) || plano || doPedido || p.procedimento === PROCEDIMENTO_DA_TAREFA || ehDaEscala(p.procedimento) || ehDasContas(p.procedimento) || ehDaAgenda(p.procedimento) ||
      ehDasCompras(p.procedimento) || ehDoExame(p.procedimento) || ehDoCaso(p.procedimento);
    if (acao && v.colaboradorId !== String(p.parametros?.colaboradorId ?? '')) {
      await this.falar(quem.telefone, TEXTOS_DAS_ACOES.naoDisponivel);
      return true;
    }
    if (!acao && v.nivel !== 'presidente') {
      await this.falar(quem.telefone, TEXTOS_DA_PROPOSTA.soPresidente);
      return true;
    }
    // A mensagem ao fornecedor não sai por botão, nem com o id montado à mão: só `autorizarPelaFrase`, ou o PIN.
    if (b.autorizar && ehDasCompras(p.procedimento)) {
      await this.falar(quem.telefone, TEXTOS_DAS_COMPRAS.digite(String(p.parametros?.frase ?? 'enviar')));
      return true;
    }
    // A mensagem à clínica, igual: quem a trata é o `MisterSaudeClinicaService`, pela frase.
    if (b.autorizar && ehDoExame(p.procedimento)) {
      await this.falar(quem.telefone, TEXTOS_DO_EXAME.digite(String(p.parametros?.frase ?? 'enviar')));
      return true;
    }
    // Versão 6, M6d: com a sessão com PIN ligada e o PIN desta pessoa vencido, a ação de botão espera o PIN — a proposta
    // continua pendente (no prazo dela) e o link da sessão vai agora.
    if (b.autorizar && (await this.sessaoPendente(p.tenantId, v.colaboradorId, quem.telefone))) return true;
    const final = quem.telefone.slice(-4);
    // A gravação condicional: só a proposta ainda pendente e no prazo muda (o segundo toque e o de outro aparelho não).
    const [mudou] = linhas(
      await this.db.execute(sql`
        update mister_proposta
           set situacao = ${b.autorizar ? 'autorizada' : 'recusada'}, respondida_em = now(), autorizada_por = ${v.colaboradorId}::uuid,
               telefone_final = ${final}, concluida_em = case when ${b.autorizar} then null else now() end,
               resultado = case when ${b.autorizar} then null else ${acao ? 'não autorizada por quem pediu' : 'recusada pelo presidente'} end
         where id = ${p.id}::uuid and situacao = 'proposta' and vence_em > now() and nivel = 'botao'
        returning id`),
    );
    if (!mudou) {
      if (plano && p.situacao === 'recusada' && p.resultado === RESULTADO_DO_PLANO_TROCADO) {
        await this.falar(quem.telefone, TEXTOS_DO_PLANO.trocado);
        return true;
      }
      const vencida = p.situacao === 'vencida' || (p.situacao === 'proposta' && new Date(p.venceEm).getTime() <= Date.now());
      await this.falar(quem.telefone, vencida ? TEXTOS_DA_PROPOSTA.vencida(horaNoFuso(new Date(p.venceEm))) : TEXTOS_DA_PROPOSTA.jaRespondida);
      return true;
    }
    await this.auditar(p.tenantId, v.colaboradorId, b.autorizar ? 'mister_proposta_autorizada' : 'mister_proposta_recusada', p.id, { procedimento: p.procedimento, final }, 'whatsapp', v.nivel);
    // C6b: o presidente não autorizou o pedido do gerente — o gerente fica sabendo.
    if (!b.autorizar) await this.avisarQuemPediu(p.tenantId, p.parametros, (nome) => TEXTOS_DO_PEDIDO.presidenteRecusou(nome, resumoGuardado(p.parametros)), v.colaboradorId);
    const resposta = doPedido
      ? b.autorizar
        ? TEXTOS_DO_PEDIDO.pedindo
        : TEXTOS_DO_PEDIDO.naoPediu
      : p.procedimento === PROCEDIMENTO_DA_TAREFA || ehDaEscala(p.procedimento)
        ? b.autorizar
          ? 'Autorizado. Fazendo agora…'
          : TEXTOS_DA_PROPOSTA.recusadaAcao
      : plano
      ? b.autorizar
        ? TEXTOS_DO_PLANO.autorizado
        : TEXTOS_DO_PLANO.mudar
      : b.autorizar
        ? TEXTOS_DA_PROPOSTA.autorizada(p.procedimento)
        : p.procedimento === 'mandar_ao_contador'
          ? TEXTOS_DO_FISCAL_NO_MISTER.mudarOTexto
        : ehAcaoDoGoverno(p.procedimento)
          ? recusadaNoGoverno(p.procedimento)
        : ehAcaoDosDados(p.procedimento)
          ? recusadaNosDados(p.procedimento)
        : ehAcaoDosPrazos(p.procedimento)
          ? recusadaNosPrazos(p.procedimento, p.parametros)
        : ehAcaoDaSaude(p.procedimento)
          ? recusadaNaSaude(p.procedimento)
        : ehAcaoDaFiscalizacao(p.procedimento)
          ? recusadaNaFiscalizacao(p.procedimento)
        : ehAcaoDaCozinha(p.procedimento)
          ? recusadaNaCozinha(p.procedimento)
        : ehAcaoDaManutencao(p.procedimento)
          ? recusadaNaManutencao(p.procedimento)
        : ehAcaoDoPacote(p.procedimento)
          ? recusadaNoPacote(p.procedimento)
        : ehAcaoDaRetirada(p.procedimento)
          ? TEXTOS_DA_RETIRADA.recusada
        : ehDeCampanhaOuVaga(p.procedimento)
          ? TEXTOS_DE_CAMPANHA_E_VAGA.recusada[p.procedimento]
        : ehDaCampanha(p.procedimento)
          ? TEXTOS_DA_CAMPANHA.recusada
        : ehDaAssinatura(p.procedimento)
          ? TEXTOS_DE_ASSINAR.recusada
        : ehAcaoDoSalao(p.procedimento)
          ? recusadaNoSalao(p.procedimento)
        : ehAcaoDaPeca(p.procedimento)
          ? recusadaNaPeca(p.procedimento)
        : ehAcaoDosAplicativos(p.procedimento)
          ? recusadaNosAplicativos(p.procedimento)
        : ehAcaoDaReputacao(p.procedimento)
          ? recusadaNaReputacao(p.procedimento)
        : p.procedimento === 'criar_imagem'
          ? TEXTOS_DAS_ACOES.imagemMudar
          : p.procedimento === 'guardar_papel'
          ? (recusaDoPapel(p.parametros) ?? TEXTOS_DO_VENCIMENTO.corrigir)
          : ehDadoInformado(p.procedimento)
          ? TEXTOS_DAS_ACOES.dadoCorrigir
          : acao
            ? TEXTOS_DA_PROPOSTA.recusadaAcao
            : TEXTOS_DA_PROPOSTA.recusada;
    await this.falar(quem.telefone, resposta);
    // A execução não segura a resposta ao WhatsApp: segue sozinha (e a rotina pega a que ficar para trás).
    if (b.autorizar) void this.executar(p.id).catch((e) => this.logger.error(`a proposta ${p.id} não executou — ${e?.message ?? e}`));
    return true;
  }

  /**
   * A mensagem ao fornecedor sai com a frase que a pessoa DIGITOU ("enviar 4"), e não com um botão. Quem chama leu a frase e conferiu que a
   * mensagem é a que ela viu; aqui, a mesma gravação condicional do botão: de quem pediu, no prazo e uma vez só. Na tela, espera a resposta.
   */
  async autorizarPelaFrase(propostaId: string, q: { tenantId: string; colaboradorId: string; nivel: string; telefone: string; naTela: boolean }): Promise<boolean> {
    const final = q.telefone.slice(-4);
    const [mudou] = linhas(
      await this.db.execute(sql`
        update mister_proposta
           set situacao = 'autorizada', respondida_em = now(), autorizada_por = ${q.colaboradorId}::uuid, telefone_final = ${final}
         where id = ${propostaId}::uuid and tenant_id = ${q.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DE_MANDAR} and nivel = 'botao'
           and parametros ->> 'colaboradorId' = ${q.colaboradorId} and situacao = 'proposta' and vence_em > now()
        returning id`),
    );
    if (!mudou) return false;
    await this.auditar(q.tenantId, q.colaboradorId, 'mister_proposta_autorizada', propostaId, { procedimento: PROCEDIMENTO_DE_MANDAR, final, pela: 'frase' }, q.naTela ? 'tela' : 'whatsapp', q.nivel);
    if (!q.naTela) await this.falar(q.telefone, TEXTOS_DAS_COMPRAS.mandando);
    const vai = this.executar(propostaId).catch((e) => this.logger.error(`a proposta ${propostaId} não executou: ${e?.code ?? e?.name ?? 'erro'}`));
    if (q.naTela) await vai;
    return true;
  }

  /**
   * A sessão com PIN desta pessoa está vencida? Então o toque espera: o link da sessão vai agora e a proposta continua
   * pendente. A mesma régua para o "Autorizar", o "Tentar de novo" do plano e os documentos (a foto e os botões — ERR-641);
   * `texto` = o que a pessoa lê antes do link.
   */
  async sessaoPendente(tenantId: string, colaboradorId: string, telefone: string, texto: string = TEXTOS_DA_SESSAO.botaoPedePin): Promise<boolean> {
    const s = await estadoDaSessao(this.db, tenantId, colaboradorId);
    if (!s.exigida || s.valida) return false;
    const sessao = await this.proporSessao(tenantId, colaboradorId, s.horas!);
    await this.falar(telefone, texto);
    // Rodada 7, MIS-D-04 (ERR-655): o link sai só quando a sessão é NOVA. Antes, cada toque mandava outro link — e cada link novo
    // zerava as 5 tentativas do PIN. Com o link ainda valendo, a pessoa usa o que já recebeu.
    if (sessao?.nova) await this.enviarLink(sessao.p.id, colaboradorId, telefone, sessao.p.pergunta);
    return true;
  }

  // ───────────────────────────── executar e conferir ─────────────────────────────

  /**
   * ERR-644 (rodada 7, MIS-A-03): a régua comum de "acesso vale" logo ANTES do efeito. A autorização pode ter sido há minutos (a
   * rotina retoma a que ficou para trás — reinício, deploy) e o acesso mudou: a chave geral do Mister, quem autorizou (o
   * WhatsApp ainda ligado, a pessoa ativa, a empresa viva, o nível de agora) e o módulo na loja da proposta. A autorização
   * parada há mais de 10 minutos também não executa. Devolve a frase do "não deu", ou null quando vale.
   */
  private async acessoNaExecucao(p: { tenantId: string; unidadeId: string | null; procedimento: string; autorizadaPor: string | null; respondidaEm: unknown }): Promise<string | null> {
    // Toda autorização grava a hora da resposta (o botão, o link, a voz, o passo do plano); sem ela, as outras conferências decidem.
    const respondida = p.respondidaEm ? new Date(p.respondidaEm as any).getTime() : NaN;
    if (Number.isFinite(respondida) && Date.now() - respondida > EXECUCAO_PARADA_MAX_MIN * 60_000)
      return `a autorização ficou parada por mais de ${EXECUCAO_PARADA_MAX_MIN} minutos. Nada foi feito: peça de novo, se ainda quiser.`;
    if (!(await this.numero.ler()).ligado) return 'o Mister está desligado agora. Nada foi feito.';
    if (!p.autorizadaPor) return 'não sei quem autorizou. Nada foi feito.';
    const [v] = linhas(
      await this.db.execute(sql`
        select coalesce(p.nivel, f.categoria::text) as nivel
          from mister_vinculo v
          join colaborador c on c.id = v.colaborador_id and c.tenant_id = v.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = v.tenant_id
         where v.tenant_id = ${p.tenantId}::uuid and v.colaborador_id = ${p.autorizadaPor}::uuid
           and v.ligado_em is not null and v.telefone is not null and ${pessoaVale()}`),
    );
    if (!v) return 'quem autorizou não fala mais com o Mister. Nada foi feito.';
    // O gerente decide só o que é dele (a ação, o plano, o pedido, a tarefa, a sessão, o PIN falado); o resto é do presidente —
    // e as ações de `ehSoDoPresidente` também, mesmo sendo ações.
    const doGerente =
      !ehSoDoPresidente(p.procedimento) &&
      (ehAcaoDoMister(p.procedimento) ||
        ([PROCEDIMENTO_DO_PLANO, PROCEDIMENTO_DO_PEDIDO, PROCEDIMENTO_DA_TAREFA, ...PROCEDIMENTOS_DA_ESCALA] as readonly string[]).includes(p.procedimento) ||
        PROCEDIMENTOS_DO_GERENTE.includes(p.procedimento));
    if (v.nivel !== 'presidente' && !(v.nivel === 'gerente' && doGerente)) return 'quem autorizou não pode mais fazer isto pelo Mister. Nada foi feito.';
    if (this.modulos && !(await this.modulos.ativo(p.tenantId, p.unidadeId ?? null, 'mister'))) return 'o Mister foi desligado nesta loja. Nada foi feito.';
    return null;
  }

  /**
   * Executa a proposta autorizada pelo serviço da tela. Uma vez só: a passagem de "autorizada" para "executando" é
   * condicional (a resposta e a rotina podem chegar juntas). A consulta da nota confere na hora; a via de teste confere
   * depois, na rotina. Devolve a situação em que a proposta ficou (ou null se outra execução já a pegou).
   */
  async executar(id: string): Promise<string | null> {
    const [p] = linhas(
      await this.db.execute(sql`
        update mister_proposta p
           set situacao = 'executando', executada_em = now(),
               conferir_ate = now() + make_interval(mins => case p.procedimento
                 when 'imprimir_teste' then ${PROCEDIMENTOS.imprimir_teste.conferirMin}::int
                 when 'reiniciar_impressao' then ${PROCEDIMENTOS.reiniciar_impressao.conferirMin}::int
                 when 'cancelar_pedido' then ${PROCEDIMENTOS.cancelar_pedido.conferirMin}::int
                 when 'abrir_sessao' then ${PROCEDIMENTOS.abrir_sessao.conferirMin}::int
                 else ${PROCEDIMENTOS.consultar_nota.conferirMin}::int end)
         where id = ${id}::uuid and situacao = 'autorizada'
        returning id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", procedimento, parametros,
                  autorizada_por::text as "autorizadaPor", respondida_em as "respondidaEm", nivel`),
    );
    if (!p) return null;
    const daFrase = pelaFrase(p);
    await this.auditar(p.tenantId, p.autorizadaPor, 'mister_proposta_executada', p.id, { procedimento: p.procedimento, ...daFrase }, daFrase ? 'mister' : 'whatsapp', perfilDe(p));
    // ERR-644 (rodada 7, MIS-A-03): a régua comum de "acesso vale" logo ANTES de qualquer efeito. A da frase é outra: a autorização assinada
    // ainda vale agora, com a linha dela travada (quem assinou pode nem ter o WhatsApp ligado).
    const semAcesso = daFrase ? (this.frase ? await this.frase.antes(p) : 'As autorizações não estão disponíveis agora. Nada foi feito.') : await this.acessoNaExecucao(p);
    if (semAcesso) return this.concluir(p, false, semAcesso);
    // Em nome do Mister: a recusa da porta de outro produto vai para a conta dele (fase 3 dos agentes).
    return this.agentes ? this.agentes.emNome(AGENTE_MISTER, p, () => this.executarAPega(p)) : this.executarAPega(p);
  }

  /** O efeito da proposta que já é desta execução, pelo procedimento dela. */
  private async executarAPega(p: any): Promise<string | null> {
    // V7c: o plano anda passo a passo no serviço dele; cada passo volta a este `executar`, como uma proposta qualquer.
    if (p.procedimento === PROCEDIMENTO_DO_PLANO) {
      if (!this.plano) return this.concluir(p, false, 'os planos não estão disponíveis agora. Nada foi feito.');
      await this.plano(p.id);
      return 'executando';
    }
    // Versão 10, C4: a tarefa pelo mapa — pela própria API, como a pessoa (o bilhete preso ao método, ao caminho e ao corpo).
    if (p.procedimento === PROCEDIMENTO_DA_TAREFA) {
      if (!this.tarefa) return this.concluir(p, false, 'as tarefas do Mister não estão disponíveis agora. Nada foi feito.');
      try {
        const r = await this.tarefa(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`a tarefa da proposta ${p.id} falhou — ${e?.message ?? e}`, e?.stack);
        return this.concluir(p, false, 'a tarefa falhou no Regem. Nada foi confirmado: confira na tela.');
      }
    }
    // M4: o pedido de orçamento da manutenção, pela porta do envio da tela, como a pessoa.
    if (ehDoOrcamento(p.procedimento)) {
      if (!this.orcamentos) return this.concluir(p, false, TEXTOS_DO_ORCAMENTO.indisponivel);
      try {
        const r = await this.orcamentos(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`o pedido de orçamento da proposta ${p.id} falhou (${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'})`);
        return this.concluir(p, false, TEXTOS_DO_ORCAMENTO.naoConfirmado);
      }
    }
    // LP5: a pergunta à operadora do vale, pela porta do envio da tela, como a pessoa.
    if (ehDaPergunta(p.procedimento)) {
      if (!this.pergunta) return this.concluir(p, false, TEXTOS_DA_PERGUNTA.indisponivel);
      try {
        const r = await this.pergunta(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`a pergunta à operadora da proposta ${p.id} falhou (${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'})`);
        return this.concluir(p, false, TEXTOS_DA_PERGUNTA.naoConfirmado);
      }
    }
    // CV5: a campanha que a página do PIN mostrou, pela porta do envio da tela, como a pessoa.
    if (ehDaCampanha(p.procedimento)) {
      if (!this.campanhasComTeto) return this.concluir(p, false, TEXTOS_DA_CAMPANHA.indisponivel);
      try {
        const r = await this.campanhasComTeto(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`a campanha da proposta ${p.id} falhou (${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'})`);
        return this.concluir(p, false, TEXTOS_DA_CAMPANHA.naoConfirmado);
      }
    }
    // SQ3: a frase que a página do PIN mostrou, pela porta da tela das autorizações, como a pessoa.
    if (ehDaAssinatura(p.procedimento)) {
      if (!this.assinatura) return this.concluir(p, false, TEXTOS_DE_ASSINAR.indisponivel);
      try {
        const r = await this.assinatura(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`a autorização da proposta ${p.id} falhou (${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'})`);
        return this.concluir(p, false, TEXTOS_DE_ASSINAR.naoConfirmado);
      }
    }
    // CX5: o recado de um contrato, pela porta do envio da tela, como a pessoa.
    if (ehDoRecado(p.procedimento)) {
      if (!this.recados) return this.concluir(p, false, TEXTOS_DO_RECADO_DO_CONTRATO.indisponivel);
      try {
        const r = await this.recados(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`o recado da proposta ${p.id} falhou (${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'})`);
        return this.concluir(p, false, TEXTOS_DO_RECADO_DO_CONTRATO.naoConfirmado);
      }
    }
    // E5: as regras da escala e a publicação, pelos serviços da tela, como a pessoa.
    if (ehDaEscala(p.procedimento)) {
      if (!this.escala) return this.concluir(p, false, 'a escala pelo Mister não está disponível agora. Nada foi feito.');
      try {
        const r = await this.escala(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`a escala da proposta ${p.id} falhou — ${e?.message ?? e}`, e?.stack);
        return this.concluir(p, false, 'não deu agora no Regem. Nada foi confirmado: confira em Escalas.');
      }
    }
    // C3: lançar, liberar e dar baixa numa conta a pagar, pelos serviços da tela, como a pessoa.
    if (ehDasContas(p.procedimento)) {
      if (!this.contas) return this.concluir(p, false, 'as contas a pagar pelo Mister não estão disponíveis agora. Nada foi feito.');
      try {
        const r = await this.contas(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        // Sem a mensagem do erro: a do banco traz a consulta e os dados da conta.
        this.logger.error(`a conta da proposta ${p.id} falhou — ${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'}`);
        return this.concluir(p, false, 'não deu agora no Regem. Nada foi confirmado: confira em Financeiro › Contas a pagar.');
      }
    }
    // PV2c: a resposta a um caso da Central, pelo mesmo núcleo do número da loja, que confere o caso, o valor e o limite de novo.
    if (ehDoCaso(p.procedimento)) {
      if (!this.casos) return this.concluir(p, false, TEXTOS_DO_CASO.indisponivel);
      try {
        const r = await this.casos(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        // Sem a mensagem do erro: ela pode trazer o que o cliente escreveu.
        this.logger.error(`o caso da proposta ${p.id} falhou: ${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'}`);
        return this.concluir(p, false, TEXTOS_DO_CASO.naoConfirmado);
      }
    }
    // O3: lançar a guia da agenda de impostos, pelo serviço da tela, como a pessoa.
    if (ehDaAgenda(p.procedimento)) {
      if (!this.agenda) return this.concluir(p, false, 'a agenda de impostos pelo Mister não está disponível agora. Nada foi feito.');
      try {
        const r = await this.agenda(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`a guia da proposta ${p.id} falhou: ${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'}`);
        return this.concluir(p, false, 'não deu agora no Regem. Nada foi confirmado: confira em Financeiro › Impostos e obrigações.');
      }
    }
    // F5: a mensagem ao fornecedor, pelo serviço da tela, como a pessoa.
    if (ehDasCompras(p.procedimento)) {
      if (!this.compras) return this.concluir(p, false, 'as compras pelo Mister não estão disponíveis agora. Nada foi mandado.');
      try {
        const r = await this.compras(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`a mensagem ao fornecedor da proposta ${p.id} falhou: ${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'}`);
        return this.concluir(p, false, TEXTOS_DAS_COMPRAS.naoConfirmado);
      }
    }
    // Versão 10, C6b: o toque do gerente em "Pedir ao presidente" — a proposta da ação nasce para o presidente e vai a ele.
    if (p.procedimento === PROCEDIMENTO_DO_PEDIDO) {
      if (!this.pedido) return this.concluir(p, false, 'o pedido ao presidente não está disponível agora. Nada foi pedido.');
      try {
        const r = await this.pedido(p);
        return this.concluir(p, r.feita, r.texto);
      } catch (e: any) {
        this.logger.error(`o pedido da proposta ${p.id} falhou — ${e?.message ?? e}`, e?.stack);
        return this.concluir(p, false, TEXTOS_DO_PEDIDO.pedidoNaoSaiu);
      }
    }
    if (ehAcaoDoMister(p.procedimento)) {
      // M6j: pelo serviço da tela, com a permissão conferida de novo; a frase diz o que foi FEITO (o efeito conferido).
      if (!this.acao) return this.concluir(p, false, 'as ações do Mister não estão disponíveis agora. Nada foi feito.');
      try {
        const r = await this.acao(p);
        return r.esperar ? await this.esperarOAplicativo(p) : this.concluir(p, r.feita, r.texto, r.mais);
      } catch (e: any) {
        // A do governo, a dos dados da loja, a dos prazos da equipe, a da saúde, a da fiscalização, a da cozinha, a da manutenção, a do pacote do contador, a da retirada de um sócio e as do salão e dos treinos, sem a mensagem do erro: a do banco traz a consulta e o que ia ser gravado.
        if (ehAcaoDoGoverno(p.procedimento) || ehAcaoDosDados(p.procedimento) || ehAcaoDosPrazos(p.procedimento) || ehAcaoDaSaude(p.procedimento) || ehAcaoDaFiscalizacao(p.procedimento) || ehAcaoDaCozinha(p.procedimento) || ehAcaoDaManutencao(p.procedimento) || ehAcaoDoPacote(p.procedimento) || ehAcaoDaRetirada(p.procedimento) || ehDeCampanhaOuVaga(p.procedimento) || ehAcaoDoSalao(p.procedimento) || ehAcaoDosAplicativos(p.procedimento) || ehAcaoDaReputacao(p.procedimento) || ehAcaoDaPeca(p.procedimento)) this.logger.error(`a ação ${p.procedimento} da proposta ${p.id} falhou — ${e?.code ?? e?.cause?.code ?? e?.name ?? 'erro'}`);
        else this.logger.error(`a ação ${p.procedimento} da proposta ${p.id} falhou — ${e?.message ?? e}`, e?.stack);
        return this.concluir(p, false, `a ação falhou no Regem. Confira ${ehAcaoFiscal(p.procedimento) ? `em ${ONDE_FICA_A_CONFERENCIA}` : ehAcaoDaConciliacao(p.procedimento) ? `em ${ONDE_FICA_A_CONCILIACAO}` : ehAcaoDoGoverno(p.procedimento) ? `em ${ondeConferir(p.procedimento)}` : ehAcaoDosDados(p.procedimento) ? `em ${ONDE_FICAM_OS_DADOS}` : ehAcaoDosPrazos(p.procedimento) ? `em ${ondeConferirOsPrazos(p.procedimento)}` : ehAcaoDaSaude(p.procedimento) ? `em ${ondeConferirASaude(p.procedimento)}` : ehAcaoDaFiscalizacao(p.procedimento) ? `em ${ONDE_CONFERIR_A_FISCALIZACAO}` : ehAcaoDaCozinha(p.procedimento) ? `em ${ondeConferirNaCozinha(p.procedimento)}` : ehAcaoDaManutencao(p.procedimento) ? `em ${ONDE_FICA_A_MANUTENCAO}` : ehAcaoDoPacote(p.procedimento) ? `em ${ondeConferirOPacote(p.procedimento)}` : ehAcaoDaRetirada(p.procedimento) ? `em ${ONDE_FICAM_AS_RETIRADAS}` : ehDeCampanhaOuVaga(p.procedimento) ? `em ${ondeFica(p.procedimento)}` : ehAcaoDoSalao(p.procedimento) ? `em ${ondeConferirNoSalao(p.procedimento)}` : ehAcaoDaPeca(p.procedimento) ? `em ${ondeConferirNaPeca(p.procedimento)}` : ehAcaoDosAplicativos(p.procedimento) ? `em ${ondeConferirOsAplicativos(p.procedimento)}` : ehAcaoDaReputacao(p.procedimento) ? `em ${ondeConferirAReputacao(p.procedimento)}` : 'no painel do Delivery'}.`);
      }
    }
    if (p.procedimento === 'consultar_nota') {
      if (!this.fiscal) return this.concluir(p, false, 'a consulta à SEFAZ não está disponível agora. Consulte pelo Regem.');
      try {
        const r: any = await this.fiscal.consultarNota(p.tenantId, String(p.parametros?.notaId ?? ''), p.autorizadaPor);
        const res = resultadoDaConsulta(r ?? {});
        return this.concluir(p, res.feita, res.texto);
      } catch (e: any) {
        // As recusas da consulta (a espera da SEFAZ entre consultas da mesma nota, nota sem chave, SEFAZ fora do ar) vêm
        // com a frase pronta para a pessoa.
        const motivo = String(e?.response?.message ?? e?.message ?? 'a consulta falhou').slice(0, 300);
        return this.concluir(p, false, motivo.charAt(0).toLowerCase() + motivo.slice(1));
      }
    }
    if (p.procedimento === 'imprimir_teste') {
      // O "Imprimir teste" da tela com a loja que tem servidor: o comando vai para o servidor da loja da impressora.
      await enfileirarComandoEdge(this.db, p.tenantId, 'testar_impressora', {
        unidadeId: p.unidadeId,
        solicitadoPor: 'mister',
        dados: { equipamentoId: String(p.parametros?.impressoraId ?? ''), propostaId: p.id },
      });
      return 'executando';
    }
    if (p.procedimento === 'reiniciar_impressao') {
      // F4.4: o comando vai SÓ ao servidor do aviso (se ele saiu da empresa, aos da loja); quem reinicia é o `sync-daemon`.
      await enfileirarComandoEdge(this.db, p.tenantId, 'reiniciar_impressao', {
        unidadeId: p.unidadeId,
        equipamentoId: String(p.parametros?.servidorId ?? ''),
        solicitadoPor: 'mister',
        dados: { propostaId: p.id },
      });
      return 'executando';
    }
    if (p.procedimento === 'cancelar_pedido') {
      // F4.2b: o MESMO cancelamento do botão "Cancelar" do painel do Delivery (o canal, a venda, o estoque como "devolvido"
      // — o padrão do painel —, os benefícios, a cozinha e o estorno do Pix pela rotina da nuvem), com o presidente que
      // conferiu o PIN no lugar da senha (como o gerente no WhatsApp).
      const ped = await this.lerPedido(p.tenantId, p.parametros?.pedidoId);
      if (!ped) return this.concluir(p, false, 'o pedido não foi encontrado. Nada foi feito.');
      if (!this.delivery) return this.concluir(p, false, 'o cancelamento não está disponível agora. Nada foi feito: cancele em Delivery › Painel.');
      const [quem] = linhas(await this.db.execute(sql`select nome from colaborador where id = ${p.autorizadaPor}::uuid and tenant_id = ${p.tenantId}::uuid`));
      try {
        await this.delivery.cancelar(p.tenantId, p.autorizadaPor, 'presidente', ped.id, 'Cancelado pelo Mister, autorizado com o PIN', undefined, true, null, null, {
          id: p.autorizadaPor,
          nome: String(quem?.nome ?? 'o presidente'),
        });
      } catch (e: any) {
        // A recusa do serviço (já cancelado, concluído, o prazo do Pix) vem antes de mudar qualquer coisa. Se o pedido ficou
        // cancelado mesmo assim, segue para a conferência — a frase diz o que foi FEITO, não o que se supõe.
        const depois = await this.lerPedido(p.tenantId, ped.id);
        if (depois?.status !== 'cancelado') {
          const motivo = String(e?.response?.message ?? e?.message ?? 'o cancelamento falhou.').slice(0, 300);
          return this.concluir(p, false, TEXTOS_DO_CANCELAMENTO.recusado(motivo));
        }
        this.logger.warn(`o cancelamento do pedido ${ped.id} pela proposta ${p.id} reclamou, mas o pedido ficou cancelado — ${e?.message ?? e}`);
      }
      return (await this.conferirCancelamento(p, false)) ?? 'executando';
    }
    if (p.procedimento === 'abrir_sessao') {
      // M6d: o PIN de QUEM pediu (a própria pessoa — o link vai só a ela) libera a sessão pelas horas da empresa.
      const horas = [6, 12, 24].includes(Number(p.parametros?.horas)) ? Number(p.parametros.horas) : 12;
      if (!p.autorizadaPor || p.autorizadaPor !== String(p.parametros?.colaboradorId ?? '')) return this.concluir(p, false, 'o PIN não é de quem pediu. Nada foi liberado.');
      const [v] = linhas(
        await this.db.execute(sql`
          update mister_vinculo set pin_ate = clock_timestamp() + make_interval(hours => ${horas}::int), atualizado_em = now()
           where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.autorizadaPor}::uuid and ligado_em is not null
          returning pin_ate as "pinAte"`),
      );
      if (!v) return this.concluir(p, false, 'o WhatsApp desta pessoa não está mais ligado ao Mister. Nada foi liberado.');
      return this.concluir(p, true, TEXTOS_DA_SESSAO.liberada(horaNoFuso(new Date(v.pinAte))));
    }
    if (p.procedimento === 'ligar_pin_falado') {
      // Versão 10, C5: o PIN de QUEM pediu (o link vai só a ela) liga o PIN falado para ela.
      if (!p.autorizadaPor || p.autorizadaPor !== String(p.parametros?.colaboradorId ?? '')) return this.concluir(p, false, 'o PIN não é de quem pediu. Nada foi ligado.');
      const [v] = linhas(
        await this.db.execute(sql`
          update mister_vinculo set pin_falado_em = clock_timestamp(), atualizado_em = now()
           where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.autorizadaPor}::uuid and ligado_em is not null
          returning id`),
      );
      if (!v) return this.concluir(p, false, 'o WhatsApp desta pessoa não está mais ligado ao Mister. Nada foi ligado.');
      return this.concluir(p, true, 'o PIN falado está ligado para você. Quando eu pedir o PIN, você pode mandar um áudio falando os números; depois, apague o áudio. Digitar continua valendo.');
    }
    return this.concluir(p, false, 'esse procedimento não existe mais.');
  }

  /**
   * A conferência do cancelamento (F4.2b): "feito" só com o pedido cancelado e, se foi pago no Pix pelo Regem, com o
   * estorno feito no gateway (`pedido_estorno`). O estorno que falhou na 3ª tentativa já abriu um caso urgente em
   * Atendimento: "não deu", dizendo isso. Antes do prazo, espera (null); passado, "não deu" com o que falta.
   */
  private async conferirCancelamento(p: { id: string; tenantId: string; autorizadaPor: string | null; parametros: any }, prazoPassou: boolean): Promise<string | null> {
    const ped = await this.lerPedido(p.tenantId, p.parametros?.pedidoId);
    if (!ped) return this.concluir(p, false, 'o pedido não foi encontrado.');
    if (ped.status !== 'cancelado') return prazoPassou ? this.concluir(p, false, TEXTOS_DO_CANCELAMENTO.naoCancelou(ped)) : null;
    // Depois do estorno, o pedido pode deixar de parecer "pago no Pix": a linha do estorno também conta.
    const comPix = { ...ped, pagoNoPix: ped.pagoNoPix || !!ped.estorno };
    if (!comPix.pagoNoPix || ped.estorno === 'feito') return this.concluir(p, true, TEXTOS_DO_CANCELAMENTO.feito(comPix));
    if (ped.estorno === 'falhou') return this.concluir(p, false, TEXTOS_DO_CANCELAMENTO.estornoFalhou(comPix, ped.estornoErro));
    return prazoPassou ? this.concluir(p, false, TEXTOS_DO_CANCELAMENTO.estornoNaFila(comPix)) : null;
  }

  /**
   * A conferência da via de teste: feita quando o servidor da loja pegou o pedido E o aviso da impressora fechou (ela
   * voltou a responder). Passado o prazo, "não deu" com o que faltou. Devolve quantas concluiu.
   */
  async conferir(): Promise<number> {
    const abertas = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.tenant_id::text as "tenantId", p.procedimento, p.autorizada_por::text as "autorizadaPor", p.parametros,
               p.conferir_ate as "conferirAte", a.situacao as aviso,
               exists (select 1 from edge_comando c
                        where c.tenant_id = p.tenant_id and c.comando = ${COMANDO_DA_IMPRESSORA.imprimir_teste} and c.status = 'executado'
                          and c.dados ->> 'propostaId' = p.id::text) as executado,
               -- Rodada 4 da Impressão (IMP-R4-09): o servidor da loja agora devolve ERRO com o motivo quando não há destino
               -- (impressora desativada, de outra loja, nenhuma ativa) — antes dizia "executado" com zero vias.
               (select c.resultado from edge_comando c
                 where c.tenant_id = p.tenant_id and c.comando = ${COMANDO_DA_IMPRESSORA.imprimir_teste} and c.status = 'erro'
                   and c.dados ->> 'propostaId' = p.id::text
                 order by c.executado_em desc nulls last limit 1) as "erroDoTeste",
               -- F4.4: o retorno do reinício (o do servidor que respondeu por último).
               r.status as "statusDoReinicio", r.resultado as "retornoDoReinicio"
          from mister_proposta p
          left join mister_aviso a on a.id = p.aviso_id
          left join lateral (
            select c.status, c.resultado from edge_comando c
             where c.tenant_id = p.tenant_id and c.comando = ${COMANDO_DA_IMPRESSORA.reiniciar_impressao}
               and c.dados ->> 'propostaId' = p.id::text and c.status <> 'pendente'
             order by c.executado_em desc nulls last limit 1
          ) r on p.procedimento = 'reiniciar_impressao'
         where p.situacao = 'executando' and p.procedimento in ('imprimir_teste', 'reiniciar_impressao')`),
    );
    let n = 0;
    for (const p of abertas) {
      // A da frase não nasceu de um aviso: a impressora voltou quando o episódio dela fechou.
      if (pelaFrase(p)) p.aviso = (await this.frase?.voltou(p)) ? 'resolvido' : null;
      if (p.procedimento === 'reiniciar_impressao') {
        if (await this.conferirReinicio(p)) n++;
        continue;
      }
      const desfecho = desfechoDoTeste(p);
      if (desfecho && (await this.concluir(p, desfecho.feita, desfecho.texto))) n++;
    }
    // F4.2b: os cancelamentos que esperam o estorno do Pix.
    const cancelamentos = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", autorizada_por::text as "autorizadaPor", parametros, conferir_ate as "conferirAte"
          from mister_proposta where situacao = 'executando' and procedimento = 'cancelar_pedido'`),
    );
    for (const p of cancelamentos) if (await this.conferirCancelamento(p, new Date(p.conferirAte).getTime() <= Date.now())) n++;
    // As lojas nos aplicativos (AP5): o que já foi pedido ao aplicativo e espera a confirmação dele. A mesma função pergunta de novo, sem pedir de
    // novo; quem desiste é ela, no limite do aplicativo (ou a volta de baixo, se ela parar).
    const esperando = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", procedimento, autorizada_por::text as "autorizadaPor", parametros
          from mister_proposta
         where situacao = 'executando' and procedimento in (${sql.join(ACOES_DOS_APLICATIVOS.map((a) => sql`${a}`), sql`, `)}) and parametros ->> 'esperandoOAplicativo' = 'true'
         order by executada_em, id limit 100`),
    );
    for (const p of esperando) if ((await this.executarAPega(p)) !== 'executando') n++;
    // Rodada 7, MIS-D-05 (ERR-655): a execução que PAROU no meio (o processo reiniciou — há deploy a cada merge — depois de
    // pegar a execução) ficava em "executando" para sempre: sem resposta à pessoa, a página do link em "Fazendo agora…" e o
    // mesmo pedido travado ("já autorizada e em andamento"; a sessão com PIN presa deixava a pessoa sem os valores). Passados 15
    // minutos, fecha como "não deu" — nunca refaz (o efeito pode ter entrado). As que têm conferência própria (impressão,
    // cancelamento) e o plano (que espera o PIN dos passos e trata os dele) ficam de fora.
    const paradas = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", autorizada_por::text as "autorizadaPor", parametros
          from mister_proposta
         where situacao = 'executando' and executada_em < now() - make_interval(mins => ${EXECUCAO_PRESA_MIN}::int)
           and procedimento not in ('imprimir_teste', 'reiniciar_impressao', 'cancelar_pedido', ${PROCEDIMENTO_DO_PLANO})
           and (parametros ->> 'planoId') is null
         limit 100`),
    );
    for (const p of paradas) if (await this.concluir(p, false, TEXTOS_DA_PROPOSTA.naoConfirmou)) n++;
    return n;
  }

  /** O aplicativo recebeu e ainda não confirmou: a proposta continua em andamento, marcada. Sem a marca, a volta seguinte não pergunta (e não pede de novo). */
  private async esperarOAplicativo(p: { id: string }): Promise<string> {
    await this.db.execute(sql`
      update mister_proposta set parametros = parametros || '{"esperandoOAplicativo": true}'::jsonb
       where id = ${p.id}::uuid and situacao = 'executando' and parametros ->> 'esperandoOAplicativo' is distinct from 'true'`);
    return 'executando';
  }

  /**
   * F4.4: a conferência do reinício do serviço de impressão. O servidor que não conseguiu (o retorno "erro") e o que ainda
   * não conhece o comando ("ignorado", sem a versão nova) dizem "não deu" na hora; "feito" só com o reinício confirmado E
   * a impressora respondendo (o aviso fechou). Passado o prazo, "não deu" com o que faltou. Devolve a situação final, ou
   * null enquanto espera.
   */
  private async conferirReinicio(p: {
    id: string;
    tenantId: string;
    autorizadaPor: string | null;
    conferirAte: string | Date;
    aviso: string | null;
    statusDoReinicio: string | null;
    retornoDoReinicio: string | null;
  }): Promise<string | null> {
    const retorno = String(p.retornoDoReinicio ?? '').trim();
    if (p.statusDoReinicio === 'erro') return this.concluir(p, false, TEXTOS_DO_REINICIO.naoReiniciou(retorno || 'sem detalhe'));
    const reiniciou = p.statusDoReinicio === 'executado' && retorno !== 'ignorado';
    if (p.statusDoReinicio === 'executado' && !reiniciou) return this.concluir(p, false, TEXTOS_DO_REINICIO.semVersao);
    if (reiniciou && p.aviso === 'resolvido') return this.concluir(p, true, TEXTOS_DO_REINICIO.feito);
    if (new Date(p.conferirAte).getTime() > Date.now()) return null;
    return this.concluir(p, false, reiniciou ? TEXTOS_DO_REINICIO.impressoraNaoVoltou : TEXTOS_DO_REINICIO.servidorNaoPegou);
  }

  /**
   * Fecha a proposta que está executando (condicional: uma vez só) e avisa quem autorizou. Devolve a situação final, ou
   * null quando outra volta já fechou. `mais`: o link, ou a pergunta que o que foi feito abriu (a comida que estava na geladeira fora da faixa).
   */
  private async concluir(p: { id: string; tenantId: string; unidadeId?: string | null; autorizadaPor: string | null; parametros?: any; procedimento?: string }, feita: boolean, resultado: string, mais?: Partial<Resposta>): Promise<string | null> {
    const situacao = feita ? 'feita' : 'nao_deu';
    const oQueFica = ehAcaoDosDados(p.procedimento)
      ? oQueFicaDosDados(resultado)
      : ehAcaoDaManutencao(p.procedimento)
        ? oQueFicaDaManutencao(resultado)
        : ehAcaoDaSaude(p.procedimento)
          ? oQueFicaDaSaude(resultado)
          : ehAcaoDaFiscalizacao(p.procedimento)
            ? oQueFicaDaFiscalizacao(resultado)
            : resultado;
    const [fechou] = linhas(
      await this.db.execute(sql`
        update mister_proposta set situacao = ${situacao}, resultado = ${oQueFica.slice(0, 400)}, concluida_em = now()
         where id = ${p.id}::uuid and situacao = 'executando'
        returning concluida_em as "concluidaEm"`),
    );
    if (!fechou) return null;
    await this.auditar(p.tenantId, p.autorizadaPor, feita ? 'mister_proposta_feita' : 'mister_proposta_nao_deu', p.id, { resultado: ehAcaoDoGoverno(p.procedimento) ? NA_AUDITORIA : ehAcaoDosDados(p.procedimento) ? NA_AUDITORIA_DOS_DADOS : ehAcaoDosPrazos(p.procedimento) ? NA_AUDITORIA_DOS_PRAZOS : ehAcaoDaSaude(p.procedimento) ? naAuditoriaDaSaude(p.procedimento) : ehAcaoDaFiscalizacao(p.procedimento) ? NA_AUDITORIA_DA_FISCALIZACAO : ehAcaoDoPacote(p.procedimento) ? naAuditoriaDoPacote(p.procedimento) : ehAcaoDaRetirada(p.procedimento) ? NA_AUDITORIA_DA_RETIRADA : ehAcaoDoSalao(p.procedimento) ? naAuditoriaDoSalao(p.procedimento) : ehAcaoDaPeca(p.procedimento) ? naAuditoriaDaPeca(p.procedimento) : ehDoRecado(p.procedimento) ? NA_AUDITORIA_DO_RECADO : ehDaCampanha(p.procedimento) ? NA_AUDITORIA_DA_CAMPANHA : ehDeCampanhaOuVaga(p.procedimento) ? naAuditoriaDeCampanhaOuVaga(p.procedimento) : p.procedimento === 'comida_da_medida' ? NA_AUDITORIA_DA_COZINHA : oQueFica.slice(0, 200) }, 'whatsapp', perfilDe(p));
    // Ninguém tocou em nada: quem conta o que a frase fez é a tela e o resumo do dia. Na hora, só com o ajuste da empresa.
    if (pelaFrase(p)) {
      // Não fechou agora: a rotina das autorizações lê esta proposta e fecha.
      await this.frase?.depois(p, feita, resultado).catch((e) => this.logger.warn(`o uso da autorização da proposta ${p.id} não fechou agora — ${e?.code ?? e?.name ?? 'erro'}`));
      return situacao;
    }
    // Versão 10, C7: a tarefa que deu certo pode virar exemplo da empresa (com o ajuste ligado). Não segura a resposta e não lança.
    if (feita && this.aprender) void this.aprender(p).catch((e) => this.logger.warn(`o aprendizado da proposta ${p.id} não foi gravado — ${e?.message ?? e}`));
    // V7c: o passo de um plano não fala sozinho: o plano diz tudo numa mensagem só, no fim.
    if (p.parametros?.planoId) {
      this.planoAndou(p.parametros.planoId);
      return situacao;
    }
    const [quem] = p.autorizadaPor
      ? linhas(
          await this.db.execute(sql`
            select telefone from mister_vinculo
             where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.autorizadaPor}::uuid and ligado_em is not null and telefone is not null`),
        )
      : [];
    if (quem?.telefone) {
      const fixo = textoDoDesfecho(feita, resultado, horaNoFuso(new Date(fechou.concluidaEm)));
      // A resposta à SEFAZ, as do fiscal, as da conciliação, as do governo e a conta a pagar conferida saem sempre com a frase do Regem: elas trazem o nome
      // que o fornecedor escreveu na nota, o do produto no cadastro, o endereço da contabilidade ou o de quem cobra, e esse texto não vai à
      // IA que reescreve. O papel que o leitor leu, igual. Os passos de quem perdeu um aparelho, o prazo da lei e os dias da distribuidora também vão como o
      // Regem os escreveu, e o que se anota de alguém da equipe, que leva o nome e as datas da lei. O acidente, igual: o prazo de comunicar é da lei, e o
      // que houve não vai à IA. E a cozinha: a medida, a hora e o "não deu" são registro da segurança dos alimentos. A visita do fiscal, igual: o que fazer com
      // ele ao lado são as frases da tela, e o nome dele não vai à IA. O pacote do contador, também: quem recebeu e quem ficou fora. E as lojas nos
      // aplicativos: "feito" é o que o aplicativo confirmou, com a hora dele. E o caso da Central:
      // o que foi respondido à plataforma é o que o Regem mandou, letra por letra. As avaliações e a desculpa: "publicada" e "mandada" são o que o lugar confirmou. O recado de um contrato, também; e a retirada, que leva o nome do sócio. O do salão e o da aula levam o nome de colegas e o que cada
      // um vai receber: saem como o Regem escreveu.
      // O convite para a entrevista leva o nome de quem mandou a ficha, e quem ficou de fora. O das peças da pasta `pecas` diz o que a área fez, com os números dela.
      const semIa =
        ehSoDoPresidente(p.procedimento) || ehContaConferida(String(p.procedimento ?? '')) || ehAcaoDosDados(p.procedimento) || ehAcaoDaManutencao(p.procedimento) || ehDoOrcamento(p.procedimento) || ehDoRecado(p.procedimento) || ehAcaoDaRetirada(p.procedimento) || ehDeCampanhaOuVaga(p.procedimento) || ehAcaoDoSalao(p.procedimento) || ehAcaoDaPeca(p.procedimento) || ehAcaoDosPrazos(p.procedimento) || ehAcaoDaSaude(p.procedimento) || ehAcaoDaFiscalizacao(p.procedimento) || ehDoExame(p.procedimento) || ehDasCompras(p.procedimento) || !!p.parametros?.lido || ehAcaoDaCozinha(p.procedimento) || ehAcaoDoPacote(p.procedimento) || ehAcaoDosAplicativos(p.procedimento) || ehAcaoDaReputacao(p.procedimento) || ehDoCaso(p.procedimento);
      await this.falar(quem.telefone, semIa ? fixo : await this.escreverDesfecho(p, fixo), mais);
    }
    // C6b: a ação era um pedido do gerente — ele recebe o desfecho também.
    const negou = !!p.parametros?.pedidoNegado;
    await this.avisarQuemPediu(
      p.tenantId, p.parametros,
      (nome) => (!feita ? TEXTOS_DO_PEDIDO.presidenteNaoDeu(nome, resultado) : negou ? TEXTOS_DO_PEDIDO.presidenteRecusou(nome, resumoGuardado(p.parametros)) : TEXTOS_DO_PEDIDO.presidenteFez(nome, resultado)),
      p.autorizadaPor, feita,
    );
    return situacao;
  }

  /**
   * Versão 10, C9: o "feito" e o "não deu" escritos pela IA, no jeito da empresa, variando as palavras — só com o grupo
   * "A IA escreve as respostas" ligado (Mister › Jeito e memória › Avisos, mig 506; nasce desligado). O que aconteceu continua sendo a frase do Regem: a IA
   * só reescreve, e a conferência exige todos os números dela, nenhum novo, o caminho do menu e o que está entre aspas. Sem IA,
   * passou de 5 segundos ou não passou: a frase fixa. Nunca lança.
   */
  private async escreverDesfecho({ tenantId, unidadeId }: { tenantId: string; unidadeId?: string | null }, fixo: string): Promise<string> {
    if (!this.ia || !this.conversa) return fixo;
    try {
      const c = await this.conversa.daEmpresa(tenantId);
      if (!c.respostasEscritas) return fixo;
      const r = await this.ia.pedir(tenantId, {
        recurso: RECURSO_DA_RESPOSTA_ESCRITA,
        unidadeId,
        modelo: modeloDasPerguntas(),
        maxTokens: SAIDA_DA_RESPOSTA_ESCRITA,
        system: instrucoesDaRespostaEscrita(linhasDoJeito(c.perfil, c.jeito)),
        messages: [{ role: 'user', content: `A mensagem do Regem:\n${fixo}` }],
        prazoMs: PRAZO_DA_RESPOSTA_ESCRITA_MS,
      });
      if (r.recusou || r.parou === 'max_tokens') return fixo;
      const conferido = conferirRespostaEscrita(r.texto, fixo);
      if ('motivo' in conferido) {
        this.logger.warn(`a resposta escrita não passou na conferência (${conferido.motivo}) — foi a frase fixa`);
        return fixo;
      }
      return conferido.texto;
    } catch (e: any) {
      this.logger.warn(`a resposta escrita falhou — foi a frase fixa (${String(e?.motivo ?? e?.message ?? e).slice(0, 160)})`);
      return fixo;
    }
  }

  /**
   * As propostas sem resposta no prazo vencem. A de PIN cujo link saiu avisa quem o recebeu (a conversa 6, parte 4: "venceu
   * sem resposta, nada foi feito"); a de botão vence calada, como na F4.1. Devolve quantas venceram.
   */
  async vencer(): Promise<number> {
    const vencidas = linhas(
      await this.db.execute(sql`
        update mister_proposta set situacao = 'vencida', concluida_em = now(), resultado = 'ninguém respondeu no prazo'
         where situacao = 'proposta' and vence_em <= now()
        returning id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", nivel, procedimento, parametros,
                  link_para::text as "linkPara", vence_em as "venceEm"`),
    );
    for (const v of vencidas) {
      // V7c: o PIN de um passo venceu: o plano fecha dizendo o que entrou.
      this.planoAndou(v.parametros?.planoId);
      // Com o Mister parado, ele não fala: a tela mostra a vencida em "Sem resposta".
      if (await this.agentes?.parado(AGENTE_MISTER, v)) continue;
      // C6b: o pedido do gerente venceu sem resposta do presidente — o gerente fica sabendo.
      await this.avisarQuemPediu(v.tenantId, v.parametros, () => TEXTOS_DO_PEDIDO.presidenteNaoRespondeu(resumoGuardado(v.parametros)), null);
      if (v.nivel !== 'pin' || !v.linkPara) continue;
      const [quem] = linhas(
        await this.db.execute(sql`
          select telefone from mister_vinculo
           where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${v.linkPara}::uuid and ligado_em is not null and telefone is not null`),
      );
      if (!quem?.telefone) continue;
      if (ehDoCaso(v.procedimento)) {
        await this.falar(quem.telefone, TEXTOS_DO_CASO.venceu(v.parametros?.resumo, horaNoFuso(new Date(v.venceEm))));
        continue;
      }
      let oQue = `para ${(PROCEDIMENTOS as Record<string, { nome: string } | undefined>)[v.procedimento]?.nome ?? 'um procedimento'}`;
      if (ehDoOrcamento(v.procedimento)) oQue = nomeDoOrcamento(v.parametros);
      if (ehDoRecado(v.procedimento)) oQue = nomeDoRecadoVencido(v.parametros);
      if (ehDaCampanha(v.procedimento)) oQue = nomeDaCampanhaVencida(v.parametros);
      if (ehDaAssinatura(v.procedimento)) oQue = nomeDaAssinaturaVencida(v.parametros);
      if (ehDaPergunta(v.procedimento)) oQue = nomeDaPergunta(v.parametros);
      if (v.procedimento === 'cancelar_pedido') oQue = TEXTOS_DO_CANCELAMENTO.doCancelamento((await this.lerPedido(v.tenantId, v.parametros?.pedidoId))?.nome ?? '');
      if (ehDasContas(v.procedimento) || ehDaAgenda(v.procedimento)) oQue = nomeDoPedido(v.parametros ?? {});
      if (ehDasCompras(v.procedimento)) oQue = nomeDoPedidoDeMandar(v.parametros);
      await this.falar(quem.telefone, TEXTOS_DO_LINK.vencida(oQue.trim(), horaNoFuso(new Date(v.venceEm))));
    }
    return vencidas.length;
  }

  /**
   * A rotina: vence as sem resposta, executa as autorizadas que ficaram para trás (a execução logo depois do toque é o
   * caminho de sempre) e confere as que esperam o efeito. Só na nuvem.
   */
  @Cron('*/30 * * * * *')
  async rotina(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.vencer();
      const paraTras = linhas(
        await this.db.execute(sql`
          select id::text as id from mister_proposta where situacao = 'autorizada' and respondida_em < now() - interval '20 seconds'
           order by respondida_em limit 20`),
      );
      for (const p of paraTras) await this.executar(p.id).catch((e) => this.logger.warn(`a proposta ${p.id} não executou — ${e?.message ?? e}`));
      await this.conferir();
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a rotina das propostas falhou — ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  // ───────────────────────────── o link com PIN (F4.2a, mig 433) ─────────────────────────────

  /**
   * Manda a proposta de PIN a quem autoriza, com o botão "Abrir no Regem". Um código NOVO a cada envio (o anterior para de
   * valer: só o resumo do novo fica no banco) e as tentativas recomeçam. Só a proposta de PIN ainda pendente e no prazo.
   * Devolve o endereço (para o teste), ou null quando a proposta não aceita link. O endereço nunca vai para log nem trilha.
   */
  async enviarLink(propostaId: string, colaboradorId: string, telefone: string, texto: string): Promise<string | null> {
    const codigo = randomBytes(24).toString('base64url');
    const [p] = linhas(
      await this.db.execute(sql`
        update mister_proposta
           set link_hash = ${resumoDoCodigo(codigo)}, link_para = ${colaboradorId}::uuid, link_criado_em = now(), link_aberto_em = null, pin_erros = 0
         where id = ${propostaId}::uuid and nivel = 'pin' and situacao = 'proposta' and vence_em > now()
        returning tenant_id::text as "tenantId", procedimento`),
    );
    if (!p) return null;
    const url = `${baseDoApp()}${caminhoDoLink(codigo)}`;
    await this.auditar(p.tenantId, colaboradorId, 'mister_proposta_link_enviado', propostaId, {}, 'whatsapp');
    // Versão 10, C5: quem ligou o PIN falado lê que pode mandar um áudio com o PIN (a página continua valendo). O que se assina só na página, não.
    const comVoz = pinFaladoLigado() && !seAssinaNaPagina(p.procedimento) && (await this.pinFaladoDe(p.tenantId, colaboradorId));
    try {
      await this.numero.enviar(telefone, { texto: comVoz ? `${texto}\n\n${TEXTOS_DO_PIN_FALADO.noLink}` : texto, link: { titulo: TEXTOS_DO_LINK.botao, url }, proposta: propostaId });
    } catch (e: any) {
      this.logger.warn(`o link da proposta ${propostaId} não saiu — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
    }
    return url;
  }

  /**
   * A proposta do link, com a régua de "acesso vale" da conversa (V75): a empresa viva, quem recebeu ainda presidente e
   * ativo, o telefone dele ainda ligado ao Mister e o módulo ligado na loja da proposta. Código que não é de link, que não
   * existe (ou foi trocado por um novo envio) ou acesso que não vale: 404 com a mesma frase — a página não diz qual.
   */
  private linhaDoLink(codigo: unknown): Promise<any> {
    if (!ehCodigoDoLink(codigo)) return Promise.reject(new NotFoundException(TEXTOS_DO_LINK.naoVale));
    return this.linhaPeloHash(resumoDoCodigo(codigo as string));
  }

  private async linhaPeloHash(hash: string): Promise<any> {
    let p: any;
    try {
      [p] = linhas(
        await this.db.execute(sql`
          select mp.id::text as id, mp.tenant_id::text as "tenantId", mp.unidade_id::text as "unidadeId", mp.procedimento, mp.parametros,
                 mp.situacao, mp.criada_em as "criadaEm", mp.vence_em as "venceEm", mp.respondida_em as "respondidaEm",
                 mp.telefone_final as "telefoneFinal", mp.resultado, mp.concluida_em as "concluidaEm", mp.link_para::text as "linkPara",
                 mp.link_aberto_em as "linkAbertoEm",
                 mp.pin_erros as "pinErros", mp.bloqueada_em as "bloqueadaEm", c.nome as "paraNome", emp.nome as empresa, v.telefone,
                 coalesce(p.nivel, f.categoria::text) as "paraNivel"
            from mister_proposta mp
            join empresa emp on emp.id = mp.tenant_id
            join colaborador c on c.id = mp.link_para and c.tenant_id = mp.tenant_id
            left join funcao f on f.id = c.funcao_id
            left join perfil_acesso p on p.id = c.perfil_acesso_id
            join mister_vinculo v on v.tenant_id = mp.tenant_id and v.colaborador_id = mp.link_para and v.ligado_em is not null and v.telefone is not null
                 -- ERR-642 (rodada 7, MIS-A-10): o link vale para a ligação em que saiu — desligou e ligou de novo, o antigo não vale.
                 and mp.link_criado_em >= v.ligado_em
           where mp.link_hash = ${hash} and mp.nivel = 'pin'
             and ${pessoaVale()}
             -- M6d e M6j: a sessão com PIN e as ações de PIN são da própria pessoa (o gerente também); o resto, só o presidente.
             and (coalesce(p.nivel, f.categoria::text) = 'presidente'
                  or (coalesce(p.nivel, f.categoria::text) = 'gerente'
                      and mp.procedimento in (${sql.join(PROCEDIMENTOS_DO_GERENTE.map((x) => sql`${x}`), sql`, `)})))`),
      );
    } catch (e: any) {
      if (semTabela(e) || e?.code === '42703' || e?.cause?.code === '42703') throw new NotFoundException(TEXTOS_DO_LINK.naoVale);
      throw e;
    }
    if (!p) throw new NotFoundException(TEXTOS_DO_LINK.naoVale);
    if (this.modulos && !(await this.modulos.ativo(p.tenantId, p.unidadeId ?? null, 'mister'))) throw new NotFoundException(TEXTOS_DO_LINK.naoVale);
    // ERR-644 (rodada 7, MIS-A-03): a chave geral do Mister (o console da DMS) vale também para o link — desligada, nada se autoriza.
    if (!(await this.numero.ler()).ligado) throw new NotFoundException(TEXTOS_DO_LINK.naoVale);
    return p;
  }

  /**
   * O que a página do link mostra do pedido (o título, as linhas, o detalhe e o valor), pelo procedimento. Rodada 7, MIS-D-11
   * (ERR-655): a MESMA montagem dá o "PIN conferido: …" da voz.
   */
  private async apresentacaoDe(p: any): Promise<ReturnType<typeof apresentacaoDaProposta>> {
    // F4.2b: o cancelamento mostra o pedido como o banco o tem AGORA (o canal, o cliente curto, o valor, o Pix).
    let apresentacao = apresentacaoDaProposta(p.procedimento);
    if (p.procedimento === 'cancelar_pedido') {
      const ped = await this.lerPedido(p.tenantId, p.parametros?.pedidoId);
      if (ped) apresentacao = apresentacaoDoCancelamento(ped);
    }
    if (p.procedimento === 'mudar_preco' && p.parametros?.mudanca) apresentacao = apresentacaoDoPreco(p.parametros.mudanca);
    if (p.procedimento === 'mudar_horario' && p.parametros?.mudancaDeHorario) apresentacao = apresentacaoDoHorario(p.parametros.mudancaDeHorario);
    if (p.procedimento === 'pagar_conta' && p.parametros?.baixa) apresentacao = apresentacaoDaBaixa(p.parametros.baixa);
    // Versão 9, O5: o cupom e a conta a pagar.
    if (p.procedimento === 'criar_cupom' && p.parametros?.codigo) apresentacao = apresentacaoDoCupom(p.parametros);
    if (p.procedimento === 'lancar_conta' && p.parametros?.descricao) apresentacao = apresentacaoDaConta(p.parametros);
    if (p.procedimento === 'classificar_banco' && p.parametros?.lancamentoId) apresentacao = apresentacaoDaClassificacao(p.parametros);
    if ((p.procedimento === 'fechar_caixa' || p.procedimento === 'sangria') && p.parametros?.sessaoId) apresentacao = apresentacaoDoCaixa(p.parametros);
    if (p.procedimento === 'pagar_entregador' && p.parametros?.entregadorId) apresentacao = apresentacaoDoEntregador(p.parametros);
    if ((p.procedimento === 'incluir_marcacao' || p.procedimento === 'desconsiderar_marcacao') && p.parametros?.colaboradorAlvo) apresentacao = apresentacaoDoPonto(p.parametros);
    if (p.procedimento === 'promocao_do_produto' && p.parametros?.produtoId) apresentacao = apresentacaoDaPromocao(p.parametros);
    if (p.procedimento === 'repetir_campanha' && p.parametros?.campanhaId) apresentacao = apresentacaoDaCampanha(p.parametros);
    apresentacao = apresentacaoDoFiscal(p) ?? apresentacao;
    // C4 Onda 1: a tarefa de PIN pelo mapa mostra o "Vou fazer" montado pelo Regem.
    if (p.procedimento === PROCEDIMENTO_DA_TAREFA && p.parametros?.resumo) apresentacao = apresentacaoDaTarefa(p.parametros);
    apresentacao = apresentacaoDoOrcamento(p, 'pin') ?? apresentacaoDoRecado(p, 'pin') ?? apresentacaoDeMandarCampanha(p) ?? apresentacaoDaAssinatura(p) ?? apresentacaoDaPergunta(p, 'pin') ?? apresentacao;
    if (p.procedimento === PROCEDIMENTO_DE_PUBLICAR) apresentacao = apresentacaoDaEscala(p.parametros ?? {});
    if (ehDasContas(p.procedimento) || ehDaAgenda(p.procedimento)) apresentacao = apresentacaoDasContas(p.procedimento, p.parametros ?? {});
    if (ehDasCompras(p.procedimento)) apresentacao = apresentacaoDeMandar(p.parametros ?? {});
    if (ehDoCaso(p.procedimento)) apresentacao = apresentacaoDoCaso(p.parametros ?? {});
    // Notas de compra (N3): as notas e o motivo como a mensagem mostrou (guardados na proposta, nunca relidos de fora).
    apresentacao = apresentacaoDaNota(p) ?? apresentacao;
    apresentacao = apresentacaoDaConciliacao(p) ?? apresentacao;
    return apresentacaoDosPrazos(p) ?? apresentacaoDoPacote(p) ?? apresentacaoDosAplicativos(p) ?? apresentacaoDaReputacao(p) ?? apresentacao;
  }

  private async vistaDoLink(p: any, por: 'link' | 'tela', erro: string | null = null): Promise<VistaDoLink> {
    const nome = primeiroNome(p.paraNome);
    const estado = estadoDoLink(p);
    // Rodada 7, MIS-D-02 (ERR-655): o pedido (o que vai ser feito, o valor, o pedido do cliente relido do banco) só sai ENQUANTO
    // espera o PIN — o protótipo: "depois do prazo, o link só mostra isto: nem a proposta nem o campo do PIN". Vencido, feito,
    // recusado ou bloqueado, a resposta pública leva só o desfecho (a página já não desenhava o resto, mas o JSON levava).
    if (estado !== 'proposta') {
      return {
        estado,
        empresa: String(p.empresa ?? ''),
        titulo: '',
        itens: [],
        detalhe: null,
        valor: null,
        botao: '',
        pin: null,
        pedidoPor: '',
        valeAte: new Date(p.venceEm).toISOString(),
        valeAteHora: horaNoFuso(new Date(p.venceEm)),
        restam: tentativasQueRestam(p.pinErros),
        resultado: p.resultado ?? null,
        concluidaHora: p.concluidaEm ? horaNoFuso(new Date(p.concluidaEm)) : null,
        respondida: p.respondidaEm ? { hora: horaNoFuso(new Date(p.respondidaEm)), nome, final: p.telefoneFinal ?? null } : null,
        erro,
      };
    }
    const apresentacao = await this.apresentacaoDe(p);
    return {
      estado,
      empresa: String(p.empresa ?? ''),
      ...apresentacao,
      pin: await pinDaPagina(this.db, p.tenantId, p.linkPara, porDoPin(p.procedimento, por)),
      pedidoPor: `Pedido pelo Mister às ${horaNoFuso(new Date(p.criadaEm))}, para ${nome}${p.procedimento === 'abrir_sessao' || p.procedimento === PROCEDIMENTO_DA_TAREFA || p.procedimento === PROCEDIMENTO_DE_LANCAR || ehDaEscala(p.procedimento) || ehDasCompras(p.procedimento) || ehDoOrcamento(p.procedimento) || ehDoRecado(p.procedimento) || ehDaCampanha(p.procedimento) || ehDaAssinatura(p.procedimento) || ehDoCaso(p.procedimento) || ehAcaoDoMister(p.procedimento) ? '' : ' (presidente)'}.`,
      valeAte: new Date(p.venceEm).toISOString(),
      valeAteHora: horaNoFuso(new Date(p.venceEm)),
      restam: tentativasQueRestam(p.pinErros),
      resultado: p.resultado ?? null,
      concluidaHora: p.concluidaEm ? horaNoFuso(new Date(p.concluidaEm)) : null,
      respondida: p.respondidaEm ? { hora: horaNoFuso(new Date(p.respondidaEm)), nome, final: p.telefoneFinal ?? null } : null,
      erro,
    };
  }

  /** A página abriu: a proposta como está. A primeira abertura deste link fica na auditoria. */
  async verPeloLink(codigo: unknown): Promise<VistaDoLink> {
    const p = await this.linhaDoLink(codigo);
    if (!p.linkAbertoEm) {
      const [primeira] = linhas(
        await this.db.execute(sql`update mister_proposta set link_aberto_em = now() where id = ${p.id}::uuid and link_aberto_em is null returning id`),
      );
      if (primeira) await this.auditar(p.tenantId, p.linkPara, 'mister_proposta_link_aberto', p.id, { procedimento: p.procedimento }, 'link', p.paraNivel);
    }
    return this.vistaDoLink(p, 'link');
  }

  /**
   * "Autorizar" com o PIN. A tentativa é RESERVADA antes de conferir (gravação condicional com `pin_erros < 5`): nem
   * toques em paralelo conferem mais de 5 PIN por link. PIN errado gasta a tentativa (a quinta bloqueia o link e fecha a
   * proposta); PIN certo devolve a reservada e autoriza UMA vez, e a execução segue sozinha pelo serviço da tela.
   * O PIN nunca vai para a auditoria nem para log.
   */
  async autorizarPeloLink(codigo: unknown, pin: unknown): Promise<VistaDoLink> {
    if (!ehCodigoDoLink(codigo)) throw new NotFoundException(TEXTOS_DO_LINK.naoVale);
    return this.autorizarPeloHash(resumoDoCodigo(codigo as string), pin, 'link');
  }

  private async autorizarPeloHash(hashDoLink: string, pin: unknown, por: 'link' | 'tela'): Promise<VistaDoLink> {
    // A proposta de preço pode ser trocada por um pedido novo: o resumo do código na gravação garante que este PIN vale só
    // para o que ESTA emissão mostrou (na página do link ou na tela).
    const p = await this.linhaPeloHash(hashDoLink);
    // Os agentes (fase 3): com o Mister parado, nada novo é autorizado — antes de reservar a tentativa. O que já foi autorizado
    // termina (`executar`), e "Não autorizar" continua valendo: ele não faz nada.
    if (p.situacao === 'proposta' && (await this.agentes?.parado(AGENTE_MISTER, p))) return this.vistaDoLink(p, por, FRASE_DO_MISTER_PARADO);
    // D-AG-63: quem criou o PIN de aprovação só passa com ele. O do dia a dia digitado aqui (a página aberta antes de a pessoa
    // criar o dela) volta com a frase na tela e sem gastar a tentativa: o formato já diz que é outro número.
    const porOnde = porDoPin(p.procedimento, por);
    const qual = await pinDaPagina(this.db, p.tenantId, p.linkPara, porOnde);
    if (qual.tipo === 'criar') throw new ConflictException(TEXTOS_DA_APROVACAO.crieAntes);
    if (qual.tipo === 'aprovacao' && !ehPinDeAprovacao(pin)) return this.vistaDoLink(p, por, TEXTOS_DA_APROVACAO.digite);
    if (qual.tipo === 'dia_a_dia' && !ehPinValido(pin)) throw new BadRequestException(TEXTOS_DO_LINK.pinFormato);
    // MIS-D-04 (ERR-655): o teto da pessoa no dia vale antes do de cada emissão.
    if (await this.pinTravadoNoDia(p.tenantId, p.linkPara)) return this.vistaDoLink(p, por, TEXTOS_DO_LINK.travadoNoDia);
    const [reservada] = linhas(
      await this.db.execute(sql`
        update mister_proposta set pin_erros = pin_erros + 1
         where id = ${p.id}::uuid and link_hash = ${hashDoLink} and situacao = 'proposta' and vence_em > now() and bloqueada_em is null and pin_erros < ${PIN_TENTATIVAS}
        returning pin_erros as "pinErros"`),
    );
    // Vencida, já respondida ou bloqueada: a página mostra o estado.
    if (!reservada) return this.vistaDoLink(await this.linhaPeloHash(hashDoLink), por);
    try {
      // M6d e M6j: a sessão e as ações de PIN são da própria pessoa — o gerente também confirma as dele.
      await conferirPinDoMister(this.db, p.tenantId, p.linkPara, pin as string, PROCEDIMENTOS_DO_GERENTE.includes(p.procedimento) ? ['presidente', 'gerente'] : ['presidente'], porOnde);
    } catch (e: any) {
      if (e?.message !== PIN_INVALIDO) {
        // Não foi o PIN (o acesso mudou entre a leitura e a conferência): a tentativa volta — só para ESTA emissão (MIS-D-04) —
        // e o link não vale.
        await this.db.execute(sql`update mister_proposta set pin_erros = greatest(pin_erros - 1, 0) where id = ${p.id}::uuid and link_hash = ${hashDoLink}`);
        throw new NotFoundException(TEXTOS_DO_LINK.naoVale);
      }
      const restam = tentativasQueRestam(reservada.pinErros);
      await this.auditar(p.tenantId, p.linkPara, 'mister_proposta_pin_errado', p.id, { restam }, por, p.paraNivel);
      if (restam > 0) return this.vistaDoLink(await this.linhaPeloHash(hashDoLink), por, TEXTOS_DO_LINK.pinErrado(restam));
      const [bloqueou] = linhas(
        await this.db.execute(sql`
          update mister_proposta
             set situacao = 'recusada', bloqueada_em = now(), concluida_em = now(), resultado = ${`link bloqueado: o PIN errado ${PIN_TENTATIVAS} vezes`}
           where id = ${p.id}::uuid and link_hash = ${hashDoLink} and situacao = 'proposta' and bloqueada_em is null
          returning id`),
      );
      if (bloqueou) {
        await this.auditar(p.tenantId, p.linkPara, 'mister_proposta_bloqueada', p.id, { procedimento: p.procedimento }, por, p.paraNivel);
        await this.falar(p.telefone, TEXTOS_DO_LINK.bloqueada);
        this.planoAndou(p.parametros?.planoId);
        await this.avisarQuemPediu(p.tenantId, p.parametros, (nome) => TEXTOS_DO_PEDIDO.presidenteRecusou(nome, resumoGuardado(p.parametros)), p.linkPara);
      }
      return this.vistaDoLink(await this.linhaPeloHash(hashDoLink), por);
    }
    const final = String(p.telefone ?? '').slice(-4);
    const [mudou] = linhas(
      await this.db.execute(sql`
        update mister_proposta
           set situacao = 'autorizada', respondida_em = now(), autorizada_por = link_para, telefone_final = ${final},
               pin_erros = greatest(pin_erros - 1, 0)
         where id = ${p.id}::uuid and link_hash = ${hashDoLink} and situacao = 'proposta' and vence_em > now() and bloqueada_em is null
        returning id`),
    );
    if (mudou) {
      await this.auditar(p.tenantId, p.linkPara, 'mister_proposta_autorizada', p.id, { procedimento: p.procedimento, final }, por, p.paraNivel);
      await this.falar(p.telefone, TEXTOS_DO_LINK.autorizada);
      void this.executar(p.id).catch((e) => this.logger.error(`a proposta ${p.id} não executou — ${e?.message ?? e}`));
    }
    return this.vistaDoLink(await this.linhaPeloHash(hashDoLink), por);
  }

  /** "Não autorizar": fecha a proposta (o link não serve mais) e avisa na conversa. Não pede o PIN: não faz nada. */
  async naoAutorizarPeloLink(codigo: unknown): Promise<VistaDoLink> {
    if (!ehCodigoDoLink(codigo)) throw new NotFoundException(TEXTOS_DO_LINK.naoVale);
    return this.naoAutorizarPeloHash(resumoDoCodigo(codigo as string), 'link');
  }

  private async naoAutorizarPeloHash(hashDoLink: string, por: 'link' | 'tela'): Promise<VistaDoLink> {
    const p = await this.linhaPeloHash(hashDoLink);
    const final = String(p.telefone ?? '').slice(-4);
    const [mudou] = linhas(
      await this.db.execute(sql`
        update mister_proposta
           set situacao = 'recusada', respondida_em = now(), autorizada_por = link_para, telefone_final = ${final},
               concluida_em = now(), resultado = ${por === 'tela' ? 'não autorizada pela tela do Regem' : 'não autorizada pela página do link (sem PIN)'}
         where id = ${p.id}::uuid and link_hash = ${hashDoLink} and situacao = 'proposta' and vence_em > now() and bloqueada_em is null
        returning id`),
    );
    if (mudou) {
      // Rodada 7, MIS-D-03 (ERR-655): "Não autorizar" não pede o PIN (o protótipo aprovado: só "Autorizar" depende dele) — quem
      // tem o link recusa. A trilha diz isso (`semPin`), em vez de atribuir a recusa à pessoa como se ela tivesse se identificado,
      // e a mensagem dela traz o "se não foi você".
      await this.auditar(p.tenantId, p.linkPara, 'mister_proposta_recusada', p.id, { procedimento: p.procedimento, final, semPin: true }, por, p.paraNivel);
      // Pela tela, a pessoa está logada e vê o desfecho ali: o "se não foi você" é só do link.
      await this.falar(p.telefone, por === 'tela' ? TEXTOS_DA_PROPOSTA.recusadaAcao : TEXTOS_DO_LINK.recusadaSemPin);
      this.planoAndou(p.parametros?.planoId);
      await this.avisarQuemPediu(p.tenantId, p.parametros, (nome) => TEXTOS_DO_PEDIDO.presidenteRecusou(nome, resumoGuardado(p.parametros)), p.linkPara);
    }
    return this.vistaDoLink(await this.linhaPeloHash(hashDoLink), por);
  }

  // ───────────────────────────── a mesma proposta de PIN, pela tela "Para você" (AG2) ─────────────────────────────

  /**
   * A emissão da proposta de PIN mandada a ESTA pessoa (quem está logado na tela), e a versão do que ela mostra. A tela nunca
   * recebe o resumo do código do link; devolve a `versao`, e autorizar confere a mesma: o PIN vale só para o que foi mostrado.
   */
  private async emissaoDaPessoa(propostaId: string, tenantId: string, colaboradorId: string): Promise<{ hash: string; versao: string }> {
    const [p] = linhas(
      await this.db.execute(sql`
        select link_hash as hash, procedimento, parametros::text as parametros from mister_proposta
         where id = ${propostaId}::uuid and tenant_id = ${tenantId}::uuid and link_para = ${colaboradorId}::uuid and nivel = 'pin' and link_hash is not null`),
    );
    if (!p) throw new NotFoundException('Este pedido não está mais esperando por você.');
    return { hash: p.hash, versao: createHash('sha256').update(`${p.hash}|${p.procedimento}|${p.parametros}`).digest('hex').slice(0, 24) };
  }

  async verPelaTela(propostaId: string, tenantId: string, colaboradorId: string): Promise<VistaDoLink & { versao: string }> {
    const { hash, versao } = await this.emissaoDaPessoa(propostaId, tenantId, colaboradorId);
    return { ...(await this.vistaDoLink(await this.linhaPeloHash(hash), 'tela')), versao };
  }

  async autorizarPelaTela(propostaId: string, tenantId: string, colaboradorId: string, versaoVista: unknown, pin: unknown): Promise<VistaDoLink & { versao: string }> {
    const { hash, versao } = await this.emissaoDaPessoa(propostaId, tenantId, colaboradorId);
    if (versaoVista !== versao) throw new ConflictException('O pedido mudou desde que você abriu. Confira de novo antes de confirmar.');
    return { ...(await this.autorizarPeloHash(hash, pin, 'tela')), versao };
  }

  async naoAutorizarPelaTela(propostaId: string, tenantId: string, colaboradorId: string): Promise<VistaDoLink & { versao: string }> {
    const { hash, versao } = await this.emissaoDaPessoa(propostaId, tenantId, colaboradorId);
    return { ...(await this.naoAutorizarPeloHash(hash, 'tela')), versao };
  }

  /**
   * As propostas que ESTA pessoa responde (ou respondeu), para a tela "Para você" — a mesma régua do `responder`: a ação, o
   * plano, a tarefa e o "pedir ao presidente" são de quem pediu; a de PIN, de quem recebeu o link; as que nascem de aviso, do
   * presidente. O passo de botão de um plano não aparece (o plano já diz), nem a que um pedido mais novo substituiu.
   */
  async daPessoa(q: { tenantId: string; colaboradorId: string; nivel: string; lojas: string[]; dias: number; limite: number }): Promise<PropostaDaPessoa[]> {
    const deAviso = Object.values(PROCEDIMENTOS).filter((x) => x.tipoDoAviso).map((x) => x.id);
    const lojas = q.lojas.length ? sql`or unidade_id in (${sql.join(q.lojas.map((l) => sql`${l}::uuid`), sql`, `)})` : sql``;
    const instante = (c: string) => sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
    let achadas: any[];
    try {
      achadas = linhas(
        await this.db.execute(sql`
          select id::text as id, tenant_id::text as "tenantId", aviso_id::text as "avisoId", unidade_id::text as "unidadeId", procedimento, nivel, situacao, parametros, resultado,
                 ${instante('criada_em')} as "criadaEm", ${instante('vence_em')} as "venceEm", ${instante('concluida_em')} as "concluidaEm"
            from mister_proposta
           where tenant_id = ${q.tenantId}::uuid and (unidade_id is null ${lojas})
             and criada_em > clock_timestamp() - make_interval(days => ${q.dias}::int)
             and case when nivel = 'pin' then link_para = ${q.colaboradorId}::uuid
                      when procedimento in (${sql.join(deAviso.map((x) => sql`${x}`), sql`, `)}) then ${q.nivel === 'presidente'}
                      else parametros ->> 'colaboradorId' = ${q.colaboradorId} end
             and (parametros ->> 'planoId' is null or (nivel = 'pin' and situacao = 'proposta'))
             -- A que uma autorização assinada aprovou aparece em Mister › Autorizações.
             and not parametros ? 'autorizacaoId'
             and situacao <> 'recusada' and resultado is distinct from 'substituída por um pedido novo'
             -- O papel da caixa do presidente tem o cartão do aviso dele, com os mesmos botões, até ser guardado.
             and (situacao not in ('proposta', 'vencida') or parametros #>> '{lido,fonte,de}' is distinct from 'caixa')
             -- A pergunta de um aviso que já se resolveu não espera mais ninguém (nem conta como "sem resposta").
             and not (situacao in ('proposta', 'vencida') and procedimento in (${sql.join(deAviso.map((x) => sql`${x}`), sql`, `)})
                      and not exists (select 1 from mister_aviso a where a.id = aviso_id and a.tenant_id = ${q.tenantId}::uuid and a.situacao = 'aberto'))
           order by criada_em desc, id limit ${q.limite}`),
      );
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
    return Promise.all(achadas.map(async (p) => ({ ...p, titulo: await this.textoNaTela(p), botoes: this.botoesNaTela(p) })));
  }

  /** O que vai ser feito, como a mensagem disse: o resumo que a pessoa viu ou a apresentação da página do PIN. */
  private async textoNaTela(p: any): Promise<string> {
    if (p.nivel === 'pin') {
      const a = await this.apresentacaoDe(p);
      return [a.titulo, ...a.itens, a.detalhe].filter(Boolean).join('\n');
    }
    const pronta = apresentacaoDoFiscal(p) ?? apresentacaoDoGoverno(p) ?? apresentacaoDosDados(p) ?? apresentacaoDosPrazos(p) ?? apresentacaoDaSaude(p) ?? apresentacaoDaFiscalizacao(p) ?? apresentacaoDaCozinha(p) ?? apresentacaoDaManutencao(p) ?? apresentacaoDoPacote(p) ?? apresentacaoDaRetirada(p) ?? apresentacaoDeCampanhaOuVaga(p) ?? apresentacaoDoSalao(p) ?? apresentacaoDaPeca(p) ?? apresentacaoDosAplicativos(p) ?? apresentacaoDaReputacao(p) ?? apresentacaoDoOrcamento(p, 'frase') ?? apresentacaoDoRecado(p, 'frase') ?? apresentacaoDaPergunta(p, 'frase');
    if (pronta) return [pronta.titulo, ...pronta.itens, pronta.detalhe].filter(Boolean).join('\n');
    const par = p.parametros ?? {};
    if (p.procedimento === PROCEDIMENTO_DO_PLANO) return textoDoPlano(Array.isArray(par.passos) ? par.passos : []);
    if (p.procedimento === PROCEDIMENTO_DO_PEDIDO) return `Pedir ao presidente: ${resumoGuardado(par)}`;
    if (ehDasCompras(p.procedimento)) return esperaAFrase(par);
    if (ehDoExame(p.procedimento)) return esperaAFraseDoExame(par);
    const resumo = par.resumoDaAcao ?? par.resumo;
    if (typeof resumo === 'string' && resumo.trim()) return resumo.trim();
    return p.procedimento in PROCEDIMENTOS ? perguntaDaProposta(p.procedimento) : 'Um pedido feito pela conversa.';
  }

  private botoesNaTela(p: any): { id: string; titulo: string }[] {
    if (p.nivel === 'pin' || ehDasCompras(p.procedimento) || ehDoExame(p.procedimento)) return [];
    if (p.procedimento === PROCEDIMENTO_DO_PLANO) return botoesDoPlano(p.id, Array.isArray(p.parametros?.passos) ? p.parametros.passos.length : 0);
    if (p.procedimento === PROCEDIMENTO_DO_PEDIDO) return botoesDaProposta(p.id, BOTOES_DO_PEDIDO);
    if (p.procedimento === 'criar_imagem') return botoesDaProposta(p.id, BOTOES_DA_IMAGEM);
    if (p.procedimento === 'mandar_ao_contador') return botoesDaProposta(p.id, BOTOES_DO_CONTADOR);
    if (ehAcaoDoGoverno(p.procedimento)) return botoesDoPedidoDoGoverno(p);
    if (ehAcaoDosDados(p.procedimento)) return botoesDaProposta(p.id, BOTOES_DOS_DADOS[p.procedimento]);
    if (ehAcaoDosPrazos(p.procedimento)) return botoesDoPedidoDosPrazos(p);
    if (ehAcaoDaSaude(p.procedimento)) return botoesDaProposta(p.id, BOTOES_DA_SAUDE[p.procedimento]);
    if (ehAcaoDaFiscalizacao(p.procedimento)) return botoesDaProposta(p.id, BOTOES_DA_FISCALIZACAO[p.procedimento]);
    if (ehAcaoDaCozinha(p.procedimento)) return botoesDoPedidoDaCozinha(p);
    if (ehAcaoDaManutencao(p.procedimento)) return botoesDaProposta(p.id, BOTOES_DA_MANUTENCAO[p.procedimento]);
    if (ehAcaoDoPacote(p.procedimento)) return botoesDaProposta(p.id, BOTOES_DO_PACOTE[p.procedimento]);
    if (ehAcaoDaRetirada(p.procedimento)) return botoesDaProposta(p.id, BOTOES_DA_RETIRADA);
    if (ehDeCampanhaOuVaga(p.procedimento)) return botoesDaProposta(p.id, botoesDeCampanhaOuVaga(p.procedimento));
    if (ehAcaoDoSalao(p.procedimento)) return botoesDaProposta(p.id, BOTOES_DO_SALAO[p.procedimento]);
    if (ehAcaoDaPeca(p.procedimento)) return botoesDaProposta(p.id, botoesDaPeca(p.procedimento));
    if (ehAcaoDosAplicativos(p.procedimento)) return botoesDaProposta(p.id, BOTOES_DOS_APLICATIVOS[p.procedimento]);
    if (ehAcaoDaReputacao(p.procedimento)) return botoesDaProposta(p.id, BOTOES_DA_REPUTACAO[p.procedimento]);
    if (ehDoOrcamento(p.procedimento) || ehDoRecado(p.procedimento) || ehDaPergunta(p.procedimento)) return [];
    // Vencimentos (fase V2): o papel lido da foto. Sem a loja, ainda não dá para guardar: a pessoa responde na conversa.
    // O do leitor de documentos traz os botões do cartão, os mesmos da conversa.
    if (p.procedimento === 'guardar_papel') return botoesGuardados(p.parametros, p.id) ?? (p.parametros?.lojaId ? botoesDaProposta(p.id, BOTOES_DO_PAPEL) : []);
    return ehDadoInformado(p.procedimento) ? botoesDaProposta(p.id, BOTOES_DO_DADO) : botoesDaProposta(p.id);
  }

  // ───────────────────────────── C5: o PIN falado (mig 507) ─────────────────────────────

  /** A pessoa ligou o PIN falado? A leitura que falha vale como não (o PIN segue pelo link). */
  async pinFaladoDe(tenantId: string, colaboradorId: string): Promise<boolean> {
    try {
      const [v] = linhas(
        await this.db.execute(sql`
          select pin_falado_em is not null as ligado from mister_vinculo
           where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and ligado_em is not null`),
      );
      return v?.ligado === true;
    } catch {
      return false;
    }
  }

  /**
   * A proposta de PIN para LIGAR o PIN falado (como a da sessão com PIN): da própria pessoa, pelo link de sempre — o PIN digitado
   * uma vez é a prova de quem liga. Devolve a proposta pendente (o agente manda o link), ou null.
   */
  async proporPinFalado(tenantId: string, colaboradorId: string): Promise<PropostaPendente | null> {
    const proc = PROCEDIMENTOS.ligar_pin_falado;
    const avisoId = uuidDeChave('mister:ligar_pin_falado:', tenantId, ':', colaboradorId);
    const p = await this.gravarDaConversa(tenantId, null, avisoId, 'ligar_pin_falado', proc.nivel, { colaboradorId }, proc.prazoMin);
    if (!p) return null;
    return { id: p.id, procedimento: 'ligar_pin_falado', nivel: 'pin', pergunta: `Para ligar o PIN falado, confirme o seu PIN uma vez pelo link (vale até ${horaNoFuso(new Date(p.venceEm))}).`, botoes: [] };
  }

  /**
   * As propostas de PIN esperando ESTA pessoa (o link mandado a ela, no prazo, sem bloqueio), com a emissão do link de cada uma.
   * Rodada 7, MIS-D-11 (ERR-655): o áudio do PIN falado autoriza UMA delas, escolhida antes de transcrever (com mais de uma,
   * nenhuma) — antes, a escolha era "a de link mais novo" DEPOIS da transcrição, e um pedido que chegava no meio levava o PIN.
   */
  async pinsEsperando(tenantId: string, colaboradorId: string): Promise<Array<{ id: string; linkHash: string; soNaPagina?: true; frase?: true }>> {
    return linhas(
      await this.db.execute(sql`
        select id::text as id, link_hash as "linkHash", procedimento from mister_proposta
         where tenant_id = ${tenantId}::uuid and link_para = ${colaboradorId}::uuid and nivel = 'pin' and situacao = 'proposta'
           and vence_em > now() and bloqueada_em is null and link_hash is not null
           and link_criado_em >= (select ligado_em from mister_vinculo where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid)
         order by link_criado_em desc
         limit 3`),
    ).map((l) => ({ id: String(l.id), linkHash: String(l.linkHash), ...(seAssinaNaPagina(l.procedimento) ? { soNaPagina: true as const } : {}), ...(ehDaAssinatura(l.procedimento) ? { frase: true as const } : {}) }));
  }

  /** MIS-D-04 (ERR-655): o teto de PIN errado da pessoa no dia, entre emissões e canais — a conta é uma só com a da escala. */
  private pinTravadoNoDia(tenantId: string, colaboradorId: string): Promise<boolean> {
    return pinTravadoNoDia(this.db, tenantId, colaboradorId);
  }

  /** Desliga o PIN falado da pessoa (ela mesma, pela conversa, ou o presidente, em Mister › Pessoas). Devolve se estava ligado. */
  async desligarPinFalado(tenantId: string, colaboradorId: string): Promise<boolean> {
    const mudou = linhas(
      await this.db.execute(sql`
        update mister_vinculo set pin_falado_em = null, atualizado_em = now()
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and pin_falado_em is not null
        returning id`),
    );
    return mudou.length > 0;
  }

  /**
   * O PIN dito num áudio, para a proposta de PIN que espera ESTA pessoa (o link mandado a ela, a mais nova). A mesma régua da
   * página: a tentativa reservada na MESMA instrução que confere o teto (V98), o PIN conferido pelo código, os erros somando no
   * mesmo bloqueio de 5, a autorização uma vez só e a execução pelo caminho de sempre. 'sem_proposta' = não há o que autorizar
   * (o áudio segue como uma pergunta). O PIN nunca vai para a auditoria nem para log.
   */
  async autorizarPelaVoz(
    tenantId: string,
    colaboradorId: string,
    telefone: string,
    pin: string,
    alvo: { id: string; linkHash: string },
  ): Promise<{ r: 'sem_proposta' | 'feito' | 'errado' | 'bloqueado' | 'travado_no_dia' | 'outro_tamanho'; restam?: number; oQue?: string }> {
    // MIS-D-11 (ERR-655): a proposta e a emissão do link são as escolhidas ANTES da transcrição (`pinsEsperando`); renovada ou
    // trocada no meio, o áudio não vale para a nova. Toda gravação abaixo leva o `link_hash` dela.
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", procedimento, parametros, link_hash as "linkHash"
          from mister_proposta
         where id = ${alvo.id}::uuid and link_hash = ${alvo.linkHash}
           and tenant_id = ${tenantId}::uuid and link_para = ${colaboradorId}::uuid and nivel = 'pin' and situacao = 'proposta'
           and vence_em > now() and bloqueada_em is null
           -- ERR-642: só o link da ligação de agora (o da ligação anterior não vale, nem falado).
           and link_criado_em >= (select ligado_em from mister_vinculo where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid)`),
    );
    // A resposta pública (RC5) e a autorização (SQ3) se leem inteiras antes: o PIN falado não assina nenhuma, nem por engano de quem chamou.
    if (!p || seAssinaNaPagina(p.procedimento)) return { r: 'sem_proposta' };
    if (await this.pinTravadoNoDia(tenantId, colaboradorId)) return { r: 'travado_no_dia' };
    // D-AG-63: o áudio com números demais ou de menos para o PIN desta pessoa não é um PIN errado: não gasta a tentativa.
    const porOnde = porDoPin(p.procedimento, 'voz');
    const qual = await pinDaPagina(this.db, tenantId, colaboradorId, porOnde);
    // A resposta à SEFAZ e a correção fiscal, sem o PIN de aprovação criado: o do dia a dia, falado, não responde.
    if (qual.tipo === 'criar') return { r: 'sem_proposta' };
    if (qual.tipo === 'aprovacao' ? !ehPinDeAprovacao(pin) : !ehPinValido(pin)) return { r: 'outro_tamanho' };
    const [nivel] = linhas(
      await this.db.execute(sql`
        select coalesce(pa.nivel, f.categoria::text) as nivel from colaborador c
          left join funcao f on f.id = c.funcao_id left join perfil_acesso pa on pa.id = c.perfil_acesso_id
         where c.id = ${colaboradorId}::uuid and c.tenant_id = ${tenantId}::uuid`),
    );
    const [reservada] = linhas(
      await this.db.execute(sql`
        update mister_proposta set pin_erros = pin_erros + 1
         where id = ${p.id}::uuid and link_hash = ${p.linkHash} and situacao = 'proposta' and vence_em > now() and bloqueada_em is null and pin_erros < ${PIN_TENTATIVAS}
        returning pin_erros as "pinErros"`),
    );
    if (!reservada) return { r: 'sem_proposta' };
    try {
      await conferirPinDoMister(this.db, tenantId, colaboradorId, pin, PROCEDIMENTOS_DO_GERENTE.includes(p.procedimento) ? ['presidente', 'gerente'] : ['presidente'], porOnde);
    } catch (e: any) {
      if (e?.message !== PIN_INVALIDO) {
        // A tentativa volta só para a emissão que a reservou (MIS-D-04).
        await this.db.execute(sql`update mister_proposta set pin_erros = greatest(pin_erros - 1, 0) where id = ${p.id}::uuid and link_hash = ${p.linkHash}`);
        return { r: 'sem_proposta' };
      }
      const restam = tentativasQueRestam(reservada.pinErros);
      await this.auditar(tenantId, colaboradorId, 'mister_proposta_pin_errado', p.id, { restam, pela: 'voz' }, 'whatsapp', nivel?.nivel);
      if (restam > 0) return { r: 'errado', restam };
      const [bloqueou] = linhas(
        await this.db.execute(sql`
          update mister_proposta
             set situacao = 'recusada', bloqueada_em = now(), concluida_em = now(), resultado = ${`link bloqueado: o PIN errado ${PIN_TENTATIVAS} vezes`}
           where id = ${p.id}::uuid and link_hash = ${p.linkHash} and situacao = 'proposta' and bloqueada_em is null
          returning id`),
      );
      if (bloqueou) {
        await this.auditar(tenantId, colaboradorId, 'mister_proposta_bloqueada', p.id, { procedimento: p.procedimento, pela: 'voz' }, 'whatsapp', nivel?.nivel);
        this.planoAndou(p.parametros?.planoId);
        await this.avisarQuemPediu(tenantId, p.parametros, (nome) => TEXTOS_DO_PEDIDO.presidenteRecusou(nome, resumoGuardado(p.parametros)), colaboradorId);
      }
      return { r: 'bloqueado' };
    }
    const final = telefone.slice(-4);
    const [mudou] = linhas(
      await this.db.execute(sql`
        update mister_proposta
           set situacao = 'autorizada', respondida_em = now(), autorizada_por = link_para, telefone_final = ${final},
               pin_erros = greatest(pin_erros - 1, 0)
         where id = ${p.id}::uuid and link_hash = ${p.linkHash} and situacao = 'proposta' and vence_em > now() and bloqueada_em is null
        returning id`),
    );
    if (!mudou) return { r: 'sem_proposta' };
    await this.auditar(tenantId, colaboradorId, 'mister_proposta_autorizada', p.id, { procedimento: p.procedimento, final, pela: 'voz' }, 'whatsapp', nivel?.nivel);
    void this.executar(p.id).catch((e) => this.logger.error(`a proposta ${p.id} não executou — ${e?.message ?? e}`));
    // MIS-D-11: o "conferido" diz o que foi autorizado (o título da página do link, sem o "Autorizar:").
    const oQue = oQueFoiAutorizado((await this.apresentacaoDe(p)).titulo);
    return { r: 'feito', ...(oQue ? { oQue } : {}) };
  }

  /**
   * C6b: quem pediu (o gerente) recebe o que aconteceu com o pedido — pelo WhatsApp ligado dele. A proposta que não é um pedido
   * não faz nada. `presidenteId` dá o nome de quem respondeu (null: ninguém respondeu). Nunca lança.
   */
  private async avisarQuemPediu(tenantId: string, parametros: unknown, texto: (nomeDoPresidente: string) => string, presidenteId: string | null, feita = false): Promise<void> {
    const qp = quemPediu(parametros);
    // A proposta pode ser o próprio "não" ao pedido (EF4): só o que foi feito é resposta. Deixada de lado, o pedido continua de pé.
    if (!qp || (!feita && (parametros as { pedidoNegado?: unknown } | null)?.pedidoNegado)) return;
    try {
      const [l] = linhas(
        await this.db.execute(sql`
          select g.telefone, (select nome from colaborador where id = ${presidenteId}::uuid and tenant_id = ${tenantId}::uuid) as presidente
            from mister_vinculo g
           where g.tenant_id = ${tenantId}::uuid and g.colaborador_id = ${qp.pedidaPor}::uuid and g.ligado_em is not null and g.telefone is not null`),
      );
      // Rodada 7, MIS-D-10 (ERR-655): o resumo e o resultado são os do presidente; o gerente que não vê valores recebe o "R$"
      // oculto (o pedido antigo, sem a marca, também — na dúvida, oculto).
      const t = texto(String(l?.presidente ?? 'o presidente'));
      const veValores = (parametros as Record<string, unknown> | null)?.pedidaPorVeValores === true;
      if (l?.telefone) await this.falar(l.telefone, veValores ? t : semValoresNoTexto(t));
    } catch (e: any) {
      this.logger.warn(`o aviso a quem pediu não saiu — ${e?.message ?? e}`);
    }
  }

  // ───────────────────────────── apoio ─────────────────────────────

  private async falar(telefone: string, texto: string, mais?: Partial<Resposta>): Promise<void> {
    try {
      await this.numero.enviar(telefone, { texto, ...mais });
    } catch (e: any) {
      this.logger.warn(`a resposta da proposta não saiu — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
    }
  }

  private async auditar(
    tenantId: string,
    atorId: string | null,
    acao: string,
    propostaId: string,
    detalhe: Record<string, unknown>,
    // F4.2a: 'link' = pela página `/m/<código>` com o PIN.
    origem: 'whatsapp' | 'link' | 'tela' | 'mister' = 'whatsapp',
    // M6j: o perfil de quem autorizou (o gerente nas ações dele); as outras propostas são do presidente.
    atorPerfil: string = 'presidente',
  ): Promise<void> {
    await this.auditoria
      ?.registrar({ tenantId, atorId, atorPerfil, tipo: 'mister', acao, entidadeTipo: 'mister_proposta', entidadeId: propostaId, detalhe, origem } as any)
      .catch((e: any) => this.logger.warn(`a auditoria da proposta ${propostaId} falhou — ${e?.message ?? e}`));
  }
}

/**
 * A resposta a uma nota de compra à SEFAZ (NS-5), as ações do fiscal (FR-3), as da conciliação (CN-13), as do governo (CG-12), o envio do pacote à contabilidade (P5), o preço e a foto num aplicativo (AP5), a pergunta à
 * operadora do vale (LP5) e, nos prazos das pessoas, decidir, pagar, falar com a contabilidade e fechar a gorjeta (DP-14), e a retirada de um sócio (CX-9): nenhum perfil de gerente libera.
 * E mandar uma campanha (CV-5): o teto é do presidente, e a frase e o PIN são dele. Dar uma autorização (SQ3), também, e o que as peças reservam a ele.
 */
const ehSoDoPresidente = (procedimento: unknown): boolean =>
  ehAcaoDaNota(procedimento) || ehAcaoFiscal(procedimento) || ehAcaoDaConciliacao(procedimento) || ehAcaoDoGoverno(procedimento) || ehDoEnvio(procedimento) || ehAcaoDaRetirada(procedimento) || ehDaPergunta(procedimento) || ehDaCampanha(procedimento) || ehDaAssinatura(procedimento) || acaoReservada(procedimento) || procedimento === 'aplicativo_acertar' || soDoPresidenteNosPrazos(procedimento) !== null;

/** O que fica público com o nome da loja (RC5), a autorização (SQ3) e o PIN das peças: a pessoa lê inteiro e assina na página. Áudio não vale. */
const seAssinaNaPagina = (procedimento: unknown): boolean => soNaPagina(procedimento) || ehDaAssinatura(procedimento) || assinaNaPagina(procedimento);

/** Os procedimentos de PIN que o gerente autoriza, com o PIN dele: a sessão e as ações de PIN que ele mesmo pediu. */
// C4 Onda 1: a tarefa de PIN pelo mapa (o gerente pode pedir; a API confere o perfil dele de novo na escrita).
// E5: publicar a escala, com o PIN do gerente (EC-8), só na loja dele — a execução confere a loja de novo.
// C3: lançar uma conta que o Regem conferiu, na loja dele (CB-4); liberar e dar baixa são só do presidente.
// F5: a mensagem ao fornecedor da loja dele; o que ele não manda (o teto, a cobrança), a porta das compras recusa.
// M4: o pedido de orçamento da loja dele; com "Quem manda" só para o presidente, a porta do envio recusa.
// CX5: o recado do que é da loja dele (a internet, a segurança, o aparelho emprestado); a porta do envio confere o contrato e a loja de novo.
// PV2c: a resposta a um caso da loja dele, com o mesmo limite de valor do número da loja.
const PROCEDIMENTOS_DO_GERENTE: readonly string[] = [
  'abrir_sessao', 'ligar_pin_falado', PROCEDIMENTO_DA_TAREFA, PROCEDIMENTO_DE_PUBLICAR, PROCEDIMENTO_DE_LANCAR, PROCEDIMENTO_DE_MANDAR,
  PROCEDIMENTO_DO_ORCAMENTO, PROCEDIMENTO_DO_RECADO, PROCEDIMENTO_DO_CASO, ...ACOES_DE_PIN.filter((a) => !ehSoDoPresidente(a)),
];

/**
 * A conta a pagar com a conferência ligada (CB-3 a CB-5): lançar, liberar e dar baixa — também a ação de sempre ("lança uma conta de
 * R$ …", "dá baixa na conta …"), que passa pela mesma porta.
 */
const ehContaConferida = (procedimento: string): boolean => ehDasContas(procedimento) || ehDaAgenda(procedimento) || (contasConferidasLigada() && (procedimento === 'lancar_conta' || procedimento === 'pagar_conta'));

/**
 * A resposta à SEFAZ, a correção do código fiscal, a conciliação, a conta a pagar conferida, a mensagem ao fornecedor, o pedido de orçamento, a resposta a uma avaliação, o brinde a um cliente e o recado de
 * um contrato saem só com o PIN de APROVAÇÃO, em qualquer lugar em que a pessoa confirme (NS-2, V169, CN-12, CB-4, CF-3, MT-6 e CX-9; a mesma régua das telas delas): no link e
 * na voz, quem ainda não criou o dele não passa com o do dia a dia.
 */
const porDoPin = (procedimento: string, por: PorOndeConfirma): PorOndeConfirma =>
  ehSoDoPresidente(procedimento) || ehContaConferida(procedimento) || ehDasCompras(procedimento) || ehDoOrcamento(procedimento) || ehAcaoDaReputacao(procedimento) || ehDoRecado(procedimento) ? 'tela' : por;
/** ERR-644: a autorização que ficou parada (reinício, deploy) além disto não executa — a pessoa pede de novo. */
const EXECUCAO_PARADA_MAX_MIN = 10;
/** MIS-D-05 (ERR-655): a execução parada há mais que isto (acima dos 10 min da régua e de qualquer chamada normal) fecha como "não deu". */
const EXECUCAO_PRESA_MIN = 15;

/** Quem confere, fecha e conhece o uso de uma autorização assinada (AG12): `mister/autorizacoes/uso.service.ts`. */
export interface PelaFrase {
  /** Logo antes do efeito: o que dizer quando a frase não vale mais; null = vale, e o uso está saindo. */
  antes(p: { id: string; tenantId: string; parametros?: any }): Promise<string | null>;
  /** O desfecho: fecha o uso, e conta na hora a quem assinou, se a empresa escolheu assim. */
  depois(p: { id: string; tenantId: string; parametros?: any }, feita: boolean, resultado: string): Promise<void>;
  /** A impressora do episódio voltou a responder? */
  voltou(p: { id: string; tenantId: string; parametros?: any }): Promise<boolean>;
  /** Uma frase está resolvendo este aviso agora? */
  cuidando(a: { tenantId: string; unidadeId: string | null; tipo: string; chave: string }): Promise<boolean>;
}
/** A proposta que uma frase assinada aprovou, com a autorização e o uso dela. */
const pelaFrase = (p: { parametros?: any }): { autorizacaoId: string; usoId: string } | null =>
  p.parametros?.autorizacaoId ? { autorizacaoId: String(p.parametros.autorizacaoId), usoId: String(p.parametros.usoId ?? '') } : null;

/** M6j: o perfil gravado com a ação (quem pediu); as outras propostas são do presidente. */
const perfilDe = (p: { parametros?: any }): string => (p.parametros?.nivel === 'gerente' ? 'gerente' : 'presidente');
