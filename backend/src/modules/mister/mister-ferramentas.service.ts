import { Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { diaComSemana } from './mister-acoes-loja';
import { nomeDaCampanha, type LinhaDaCampanha } from './mister-acoes-campanha';
import { MODELO_DO_ENTREGADOR, periodoDoAcerto, type LinhaDoAcerto } from './mister-acoes-entregador';
import { ModuleRef } from '@nestjs/core';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { Permissoes, perfilPadrao, podeAcessar } from '../../auth/permissoes';
import { FUSO_OPERACAO, hojeISO, horaAgora, horaNoFuso, somarDias } from '../../common/data';
import { recebedorDoPix } from '../../common/documento-por-foto';
import { brutoPedido, comandaEhDeCanal, pedidoVale } from '../../common/faturamento';
import { sqlUnidade, sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { colunasDoApelido, numeroProcurado, procurarPeloNumero } from '../../common/pedido-pelo-numero';
import { lerEstacoes } from '../../common/fluxo-kds';
import { FUSO_SQL, noFuso, noPeriodo, noPeriodoAte } from '../../common/fuso-sql';
import { idadeDoTurno } from '../../common/turno';
import { DashboardService } from '../dashboard/dashboard.service';
import { CANAIS_DA_PAUSA, canalSeguePausado, NOME_DO_CANAL } from '../../common/pausa-do-canal';
import { AtendimentoService } from '../atendimento/atendimento.service';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { DeliveryService } from '../delivery/delivery.service';
import { PausaDoCanalService } from '../delivery/pausa-do-canal.service';
import { Food99Service } from '../integracoes/food99/food99.service';
import { WhatsappProvedorService } from '../whatsapp/whatsapp-provedor.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { EscalaService } from '../escala/escala.service';
import { EstoqueService } from '../estoque/estoque.service';
import { LicencaService } from '../licenca/licenca.service';
import { copiaDeSegurancaParaOMister } from '../licenca/saude-do-servidor';
import { IbptService } from '../fiscal/ibpt/ibpt.service';
import { hojeNaUf, statusIbpt } from '../fiscal/ibpt/ibpt-tabela';
import { ModuloService } from '../modulo/modulo.service';
import { PontoService } from '../ponto/ponto.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { VendasService } from '../vendas/vendas.service';
import { pessoaVale } from './mister-vinculo.service';
import { DIAS_DAS_NOTICIAS_MAX, boletinsDaEmpresa, consultarNoticias } from './mister-noticias';
import { LinkParaAbrir, montarLinks, pedidoDoLink } from './mister-abrir';
import { estadoDaSessao } from './mister-sessao';
import {
  PedidoDoRelatorio,
  RelatorioDoInsumo,
  acharInsumo,
  comparacaoComAsSemanas,
  dadosDoRelatorio,
  deOndeSairam,
  emQuilos,
  seriePorDia,
  seriePorHora,
} from './insumo-vendido';
import { PlanoDoPdfDoInsumo, gerarPdfDoInsumo, nomeDoPdfDoInsumo, planoDoPdfDoInsumo } from './relatorio-insumo-pdf';
import { GraficoDaConversa, valeAImagem } from './grafico/grafico-do-insumo';
import { PlanoDoGrafico, nomeDoCanal, planoCanais, planoMaisVendidos, planoVendasPorDia, planoVendasPorHora, reaisCurtos, valeOPlano } from './grafico/plano-do-grafico';
import { GRAFICO_GUARDADO_MIN, refazerPlano } from './grafico/refazer-do-grafico';
import { lerGraficoLivre, planoLivre, valoresSemOrigem } from './grafico/plano-livre';
import { numerosSemOrigem, origemDe } from './mister-imagem-numeros';
import { FERRAMENTA_DA_COZINHA } from './mister-cozinha-ferramentas';
import { FERRAMENTA_DO_QUADRO } from './quadro/quadro-ferramenta';
import { FERRAMENTA_DO_PACOTE } from './mister-pacote-ferramentas';
import { TEXTOS_DO_PACOTE_NO_MISTER } from './mister-acoes-pacote';
import { FERRAMENTA_DA_PERGUNTA, FERRAMENTA_DO_LUCRO } from './mister-lucro-ferramentas';
import { TEXTOS_DO_LUCRO } from './mister-lucro';
import { TEXTOS_DO_SALAO_NO_MISTER } from './mister-acoes-salao';
import { ehFerramentaDaPeca, PECAS, pecaDaFerramenta, type FerramentaDaPeca } from './pecas/pecas';
import { FERRAMENTA_DOS_APLICATIVOS } from './mister-aplicativos-ferramentas';
import { TEXTOS_DOS_APLICATIVOS_NO_MISTER } from './mister-acoes-aplicativos';
import { FERRAMENTA_DA_REPUTACAO } from './mister-reputacao-ferramentas';
import { TEXTOS_DA_REPUTACAO_NO_MISTER } from './mister-acoes-reputacao';
import { TIPOS_DE_GRAFICO_DA_ANALISE, TipoDeGraficoDaAnalise, planoDaMercadoria, planoDasFases, planoDoPico, planoDosCancelamentos } from './grafico/plano-da-analise';
import {
  FOCOS_DA_ANALISE,
  FocoDaAnalise,
  MAX_DIAS_DA_ANALISE,
  SEMANAS_DO_PICO,
  analiseDaMercadoria,
  analiseDaSemana,
  analiseDasFases,
  analiseDoPico,
  analiseDosCancelamentos,
  itensDaFaixa,
  lerDiaDaSemana,
  lerLinhasOficiais,
  mesesCompletos,
  nomeDoDia,
  ultimosDiasDaSemana,
  VIRADA_DO_DIA,
} from './mister-analises';
import { comoContaODia, hojeDaLoja, naOrdemDaNoite, recorteDosDias, type DiasDaLoja } from './mister-expediente';
import { lerLojasDeMadrugada, type LojasDeMadrugada } from './mister-expediente.leitura';
import { lerCancelamentos, lerContagem, lerDesperdicio, lerItensDaFaixa } from './mister-analises.leitura';
import {
  DIAS_PADRAO_DO_PRAZO,
  FOCOS_DOS_INDICADORES,
  MAX_DIAS_DOS_INDICADORES,
  contaVazia,
  contarCusto,
  indicadorDeCaixa,
  indicadorDeInadimplencia,
  indicadorDeMargem,
  indicadorDePrazo,
  indicadorDeRoi,
  indicadorSemDado,
  mesAnteriorInteiro,
  ONDE_CAMPANHAS,
} from './mister-indicadores';
import {
  acharCampanha,
  lerCadastroDeCusto,
  lerCustoDaCampanha,
  lerPrazo,
  lerReceber,
  lerSaidas,
  lerSaldoEFolha,
  lerTotalDeProduto,
  lerVendaPorProduto,
  lerVendasDaCampanha,
  listarCampanhasComCupom,
} from './mister-indicadores.leitura';
import { LEITURA_VAZIA, MESES_DA_CONTA, caixaPeloBanco, indicadorDeCaixaPeloBanco, oQueFaltaNoBanco } from './mister-caixa-banco';
import { lerCaixaDoBanco } from './mister-caixa-banco.leitura';
import {
  AtencaoDoResumo,
  DadosDoResumo,
  PlanoDoResumo,
  TipoDoGrafico,
  TipoDoResumo,
  botaoDoGrafico,
  contraDoResumo,
  montarPlanoDoResumo,
  resumoTemConteudo,
} from './grafico/plano-do-resumo';
import { midiaNaInstalacao } from './mister-midia.regras';
import { MisterNumeroService } from './mister-numero.service';
import { MisterDocumentosService } from './mister-documentos.service';
import { MisterLinkPublicoService } from './mister-link-publico.service';
import { TEXTOS_DO_LINK_PUBLICO, VALIDADE_DO_LINK_DIAS, diaMesDe } from './mister-link-publico';
import { MisterRecadosService } from './mister-recados.service';
import { NAO_ESTA_ANOTADO } from './mister-memoria';
import { MisterMemoriaService } from './mister-memoria.service';
import { MisterVigiaService } from './mister-vigia.service';
import { MODULO_PERFIL, PerfilClienteService } from '../perfil-cliente/perfil-cliente.service';
import { canalDito, referenciaDaImpressora, referenciaDoCaixa, referenciaDoCanal } from './mister-vigia';
import { TEXTOS_DO_RECADO, VALIDADE_DO_RECADO_MIN, botaoDoRecado, ondeVai, textoDoRecado } from './mister-recado';
import { contaAcidente } from './mister-acidente-nao-fica';
import { contaDoFiscal } from './mister-fiscal-nao-fica';
import { ONDE_VER_O_GASTO, TIPOS_DO_MARKETING, dentroDaJanelaDoWhatsapp, nomeDoMesDoGasto } from './mister-avisos.regras';
import { WhatsappGastoService } from '../whatsapp/whatsapp-gasto.service';
import { FRANQUIA_DO_ATENDIMENTO, FRASE_DO_ESTIMADO, LinhaSomada, mesesAntes, primeiroDoMes, projecaoDoMes, resumoDasLinhas, ultimoDoMes } from '../whatsapp/whatsapp-gasto';
import { ASSUNTOS_DO_LINK, AssuntoDoLink, TELA_DO_ASSUNTO, acharPessoa, enderecoDoApp, mensagemDoLink, resumoDaContagem } from './link-de-conferencia';
import { FERRAMENTAS_DA_ESCALA, type FerramentaDaEscala } from './mister-escala';
import type { FerramentaDasContas } from './mister-contas';
import type { FerramentaDoLeitor } from './mister-leitor-ferramentas';
import type { FerramentaDasCompras } from './mister-compras-ferramentas';
import { MisterPropostasService, PropostaPendente } from './mister-propostas.service';
import { MisterTelasService } from './mister-telas.service';
import { MOTIVO_NAO_TEM, SIGA_DO_QUE_FALTA, comMotivo, motivoDoPerfil } from './mister-motivo';
import { algumSemNome, ehDoCaixa, foraDosSemNome, PORQUE_SEM_NOME, semNomeNaHora, semNomeNoTurno, type TurnosSemNome } from './mister-sem-nome';
import { PROCEDIMENTOS, propostaDoAviso } from './mister-procedimentos';
import {
  PROCEDIMENTOS_QUE_A_IA_PROPOE,
  CANAL_NA_TELA,
  ConversaDoMister,
  EtapaDoPedido,
  LimitesDoKds,
  PREPARO_DA_ENCOMENDA_MIN,
  atrasoNaCozinha,
  FERRAMENTA_DE_LEMBRAR,
  FERRAMENTA_DO_QUE_FALTA,
  FERRAMENTA_DE_ABRIR,
  linksNoMister,
  marketingNoMister,
  noticiasNoMister,
  NivelDoMister,
  NomeDaFerramenta,
  diaDaFerramenta,
  diaMes,
  ehFerramenta,
  lojaPedida,
  numeroDoPedido,
  ondeDemorou,
  pausaDoCanalNaResposta,
  pedidoComoNoQuadro,
  periodoAnterior,
  periodoDaFerramenta,
  diferencaEmReais,
  semAcento,
  ASSUNTO_DO_CASO,
  SITUACAO_DO_CASO,
  situacaoDoCertificado,
  variacaoPct,
  CONVERSAS_ACHADAS_MAX,
  PERGUNTA_ACHADA_MAX,
  RESPOSTA_ACHADA_MAX,
  cortarTexto,
  diasDaBusca,
  ehConsulta,
  nomeDaConsulta,
  valoresEmReais,
  padraoDaPalavra,
  palavrasDaBusca,
  semValoresNoTexto,
  entradaDoGraficoPorHora,
} from './mister-agente.regras';
import { SecaoDoGuia, buscarNoGuia, guiaDeUso, quemAbre } from './mister-guia-de-uso';
import { canceladoComVendaDePe, concluidoSemPagamento, pixSemEstorno, vendaComNotaComProblema, vendaDesfeitaComNota } from './mister-conciliacao';
import { primeiroNome } from './mister.regras';
import { diaCurto, montarAgenda, periodoDaAgenda } from './mister-clima-eventos';
import { lerCalendarioDaLoja, lerChuvaNaVespera, lerCidadeDaLoja, lerClimaDaCidade, lerEventosDaBase } from './mister-clima-eventos.leitura';
import { type CartaoDoMarketing, type RespostaDoMarketing, cartaoDoMarketing, montarMarketing, situacaoDaLoja } from './mister-marketing';
import { lerAjustesDoMarketing, lerMarketingDasLojas, semTabelaDoMarketing } from './mister-marketing.leitura';
import { SALDO_DEVIDO, SALDO_DO_TITULO } from '../../common/saldo-do-titulo';
import { sqlLeituraComDiferenca } from '../contagem/diferenca-da-leitura';
import { lerRetiradas, resumirRetiradas, type SomaDaRetirada } from '../financeiro/sangrias.leitura';
import { JANELA_DA_COMPARACAO, TIPOS_DE_COMPARACAO, type TipoDeComparacao, compararDias, diasDeChuva, diasDoTipo, nomeDaComparacao } from './mister-comparacao-dias';
import {
  ParteDoVencimento,
  ServidorLido,
  certificadoParaOMister,
  ibptParaOMister,
  instagramParaOMister,
  servidorParaOMister,
} from './mister-vencimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS FERRAMENTAS DO MISTER (mig 418): o que o agente consegue LER, e de quem.
//
//  • Cada ferramenta chama o serviço que já alimenta uma tela do Regem (o Painel, Relatórios de vendas, o quadro do
//    Delivery, a fila da cozinha, o Estoque, o Servidor local). O número do Mister é o da tela — nenhuma conta nova aqui.
//  • O ESCOPO vem do servidor, nunca do modelo: a empresa e a pessoa são as do telefone ligado; a loja segue a MESMA
//    régua do `@UnidadeAtual()` das rotas (empresa de uma loja só = sem filtro; pessoa de uma loja = só a dela;
//    presidente = a loja que ele nomear ou todas; qualquer outro sem loja = nada). O modelo só consegue NOMEAR uma loja,
//    e o nome é procurado entre as lojas que a pessoa consulta.
//  • As PERMISSÕES são as do perfil da pessoa, as mesmas das rotas: quem não abre a tela não recebe o dado pelo Mister,
//    e quem não vê valores em reais recebe os valores nulos, com o aviso.
//  • Só leitura. Uma ferramenta que falha devolve "não consegui ler" (com o motivo no log) — nunca um dado pela metade.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.code === '42703';
/**
 * O número do pedido que o Mister leu (`numeroDoPedido`: maiúsculo, sem "#") nas formas da busca: o código como veio e sem a
 * letra da frente ("B12" procura "B12" e "12"), sem diferença de caixa; o número do Regem só quando é só número.
 */
const numeroDoPedidoDoMister = (n: string) => numeroProcurado(n, { outrosCodigos: [n.replace(/^[A-Z]/, '')], semCaixa: true });
const MODULO = 'mister';
const SEM_VALORES = 'O perfil desta pessoa no Regem não mostra valores em reais: os valores vêm vazios.';
const SEM_PERMISSAO = 'O perfil desta pessoa no Regem não dá acesso a esta informação. Quem muda o perfil é o presidente.';
const SEM_LOJA = 'O cadastro desta pessoa não está ligado a uma loja. Ela precisa pedir ao presidente para acertar o cadastro no Regem.';
/** Texto sem acento e em minúsculas, com os espaços apertados (para achar "a impressora da cozinha" por "Cozinha"). */
const semAcentoMin = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** M4d: o ajuste da empresa desligado (nasce assim) — o caminho do menu da tela (V65). */
const VIGIA_DESLIGADO = 'O "fica de olho" e os lembretes estão desligados nesta empresa: o presidente liga em Mister › Jeito e memória.';

/** De quem é a conversa — resolvido no servidor a cada pergunta. O modelo nunca escreve nada disto. */
export interface EscopoDoMister {
  tenantId: string;
  colaboradorId: string;
  empresa: string;
  nome: string;
  nivel: NivelDoMister;
  /** As lojas que a pessoa consulta: as da empresa (presidente) ou só a dela. */
  lojas: { id: string; nome: string }[];
  /** A empresa tem uma loja só: nenhum filtro de loja, como nas rotas. */
  lojaUnica: boolean;
  /** A loja a que a pessoa está presa — ou null. */
  presa: string | null;
  /** Não é presidente e não tem loja, numa empresa de várias: não enxerga nada. */
  semLoja: boolean;
  permissoes: Permissoes;
  verValores: boolean;
  /** Versão 6, M6d: a sessão com PIN está ligada e o PIN desta pessoa venceu (valores e dados de pessoas esperam o PIN). */
  pinPendente?: boolean;
  /** As horas que o PIN vale nesta empresa (para o link da sessão). */
  horasDoPin?: number | null;
  /** AG2: a pessoa está falando pela tela do Regem (o sinal do que ela fez diz por onde). */
  naTela?: boolean;
}

/** O que o `MisterContasService` oferece aqui. `resumo` nulo = a conferência está desligada: a consulta das contas é a de sempre. */
interface PortaDasContas {
  atender(nome: FerramentaDasContas, e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta>;
  resumo(e: EscopoDoMister, lojaId: string | null, busca: string): Promise<Record<string, unknown> | null>;
}
/** O que o `MisterContratosService` oferece aqui (CX5). */
interface PortaDosContratos {
  consultar(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta>;
  recado(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta>;
}
/** O que o `MisterCampanhasService` oferece aqui (CV5). */
interface PortaDasCampanhas {
  consultar(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta>;
  mostrar(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta>;
}
/** O que o `MisterSalaoService` oferece aqui (ST5): as duas ferramentas do salão e as duas dos treinos. */
type DaLoja = (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>;
/** O que o `AutorizacoesConversaService` oferece aqui (AG12, SQ3). */
interface PortaDasAutorizacoes { ver: DaLoja; mexer: DaLoja }
interface PortaDoSalao { salao: DaLoja; recado: DaLoja; treinos: DaLoja; aula: DaLoja }
/** O que o `MisterLeitorConsultaService` oferece aqui (LD3): as duas ferramentas e o papel que espera, para o "TRABALHO EM ANDAMENTO". */
interface PortaDoLeitor {
  atender(nome: FerramentaDoLeitor, e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta>;
  emAndamento(e: EscopoDoMister): Promise<string[]>;
}

/** Versão 6, M6d: as consultas que trazem dados de pessoas — esperam o PIN quando a sessão está pendente. */
/** Versão 6, M6j lote 6: os grupos de clientes, com os nomes de Delivery › Clientes. */
const GRUPOS_DE_CLIENTES: ReadonlyArray<[string, string]> = [
  ['campeoes', 'Campeões'],
  ['leais', 'Leais'],
  ['recentes', 'Recentes'],
  ['atencao', 'Precisam de atenção'],
  ['em_risco', 'Em risco'],
  ['inativos', 'Inativos'],
];

export const FERRAMENTAS_DE_PESSOAS: readonly string[] = ['equipe_do_dia', 'faltas_e_horas', ...FERRAMENTAS_DA_ESCALA];
export const SESSAO_PEDE_PIN = 'Os dados das pessoas esperam o PIN: o link para confirmar vai logo depois desta resposta. Diga isso em uma frase.';
/** ERR-641: a correção do boleto lançado com a sessão com PIN vencida. */
export const DOCUMENTO_PEDE_PIN = 'O documento espera o PIN: o link para confirmar vai logo depois desta resposta. Diga isso em uma frase.';

/** PV2b: a parte de `lembrar` que é do perfil da pessoa. Nulo: segue para a memória da conversa. */
export interface PerfilNaConversa {
  lembrar(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta | null>;
  peloTrecho(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta | null>;
}

export interface ResultadoDaFerramenta {
  ok: boolean;
  /** O que volta para o modelo (vira JSON). Com `ok: false`, `{ erro }`. */
  dados: Record<string, unknown>;
  /** F4.3: a proposta criada (ou ainda pendente) — NÃO vai ao modelo; o agente manda os botões depois da resposta. */
  proposta?: PropostaPendente;
  /**
   * M3c.2: o relatório que a resposta pode levar — NÃO vai ao modelo. `enviarPdf` (a pessoa pediu "em PDF"): o agente
   * manda o PDF depois da resposta; senão, o botão "PDF" no balão da resposta (só pela API oficial, que tem botão).
   */
  anexo?: { pedido: PedidoDoRelatorio; enviarPdf: boolean; grafico?: GraficoDaConversa };
  /** Versão 5, M5d.2: o gráfico que a consulta montou (`mostrar_grafico`) — NÃO vai ao modelo; a imagem vai antes do texto. */
  graficos?: PlanoDoGrafico[];
  /** M3g: os botões que a resposta leva (o "Desfazer" da correção) — NÃO vão ao modelo; só pela API oficial. */
  botoes?: { id: string; titulo: string }[];
  /**
   * Versão 6, M6g: as mensagens que a ação manda DEPOIS da resposta (a primeira pergunta da lista de compras, com os
   * botões) — NÃO vão ao modelo; o agente as manda na ordem, como a proposta.
   */
  mensagens?: {
    texto: string;
    botoes?: { id: string; titulo: string }[];
    /** Com a mesma chave, só a última sai (ERR-594). */
    chave?: string;
    /** O que fica na memória da conversa no lugar do texto (LD3: o que está escrito num papel não volta à IA pela citação). */
    memoria?: string;
    /** O arquivo que vai com o texto na legenda (a planilha da cozinha, S5). */
    documento?: { pdf: Buffer; nome: string };
  }[];
  /** M3d: a imagem da tela do "como faço" (o endereço público do PNG dos roteiros) — NÃO vai ao modelo; vai antes do texto. */
  imagens?: { url: string; legenda: string }[];
  /**
   * Os links para abrir (`abrir_no_regem`): a tela do Regem ou a matéria da notícia — NÃO vão ao modelo; o agente os
   * escreve no fim da resposta, depois do filtro de saída.
   */
  abrir?: LinkParaAbrir[];
  /**
   * M3c (mig 443): o link para encaminhar a quem não tem usuário — NÃO vai ao modelo (o endereço leva o código que abre
   * o relatório sem login): o agente o escreve no fim da resposta.
   */
  linkPublico?: { url: string; vence: Date };
}

const reais = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
const inteiro = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};
const quantidade = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
};
const minutosDesde = (quando: unknown, agora: number): number | null => {
  const t = quando instanceof Date ? quando.getTime() : Date.parse(String(quando ?? ''));
  return Number.isFinite(t) ? Math.max(0, Math.floor((agora - t) / 60_000)) : null;
};
/** Um instante como "13/11 23:37", no relógio da loja — ou null quando não há. */
/** Na loja que fecha de madrugada, de que horas a que horas vai cada dia: a IA diz, e não acusa o Painel de estar errado. */
const comoContei = (p: { de: string; ate: string }, conta: DiasDaLoja): { comoContaODia?: string } => (conta.madrugada ? { comoContaODia: comoContaODia(p) } : {});
const dataHoraCurta = (v: unknown): string | null => {
  const d = v instanceof Date ? v : new Date(String(v ?? ''));
  if (Number.isNaN(d.getTime())) return null;
  // A hora sai pelo ajudante da casa: pedir hora e data juntas com `hour12: false` escreve "24:10" à meia-noite em algumas versões.
  return `${d.toLocaleDateString('pt-BR', { timeZone: FUSO_OPERACAO, day: '2-digit', month: '2-digit' })} ${horaNoFuso(d)}`;
};
/** Minutos como "7h 30min". */
const duracao = (minutos: unknown): string => {
  const m = Math.max(0, inteiro(minutos));
  return m < 60 ? `${m}min` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}min`;
};
/** O motivo do cancelamento, curto; vazio vira "sem motivo anotado". `a` é o apelido da tabela na consulta (fixo no código). */
const motivoDe = (a: 'pe' | 'c') => sql.raw(`coalesce(nullif(left(trim(${a}.motivo_cancelamento), 80), ''), 'sem motivo anotado')`);
const FALTA: Record<string, string> = { falta_justificada: 'falta justificada', falta_injustificada: 'falta sem justificativa' };
const PRESENCA: Record<string, string> = { prevista: 'prevista', presente: 'presente', ...FALTA };
/** Uma coluna `date` chega como Date (meia-noite do servidor) ou como texto: nos dois casos, dd/mm. */
const diaDaLinha = (v: unknown): string => {
  if (v instanceof Date) return `${String(v.getDate()).padStart(2, '0')}/${String(v.getMonth() + 1).padStart(2, '0')}`;
  const t = String(v ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? diaMes(t) : t;
};
// Versão 10, C6: a consulta que o perfil não abre volta com o motivo e os caminhos (`mister-motivo.ts`).
const recusa = (erro: string): ResultadoDaFerramenta => (erro === SEM_PERMISSAO ? comMotivo(erro, motivoDoPerfil('o presidente, ou quem tem essa tela no perfil')) : { ok: false, dados: { erro } });
/** As conversas antigas se leem a mais: a que conta um acidente ou fala do fiscal sai, e as outras ainda enchem a resposta. */
const FOLGA_DA_BUSCA = 4;

// ─── versão 5, M5d.2: o gráfico na conversa ───
const TIPOS_DE_GRAFICO = ['vendas_por_dia', 'vendas_por_hora', 'canais', 'mais_vendidos'];
/** Os dias de `de` a `ate` (AAAA-MM-DD), inclusive. */
const diasEntre = (de: string, ate: string): string[] => {
  const dias: string[] = [];
  for (let d = de; d <= ate && dias.length <= 400; d = somarDias(d, 1)) dias.push(d);
  return dias;
};
/** Uma coluna `date` (Date à meia-noite do servidor, ou texto) → AAAA-MM-DD, como `diaDaLinha` lê. */
const isoDoDia = (v: unknown): string => {
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  return String(v ?? '').slice(0, 10);
};
/** "19/11 às 08:30" na hora da loja. */
const lidoAgora = (): string => {
  const p = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO_OPERACAO, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${v('day')}/${v('month')} às ${v('hour')}:${v('minute')}`;
};

/** Os canais da pausa e o nome do canal no pedido (a 99 é `food99` na pausa e `99food` no pedido). */
const CANAL_DO_PEDIDO: Record<(typeof CANAIS_DA_PAUSA)[number], string> = { cardapio: 'cardapio', ifood: 'ifood', food99: '99food' };
/** No máximo estas lojas na resposta dos canais sem loja escolhida (uma leitura da pausa por loja). */
const MAX_LOJAS_NOS_CANAIS = 10;
/** No máximo estes casos do Atendimento na resposta (as contagens são de todos). */
const CASOS_DO_ATENDIMENTO = 10;
/** A situação e o porquê de uma linha da conferência do cardápio, em português (os códigos são os da tela). */
const SITUACAO_DO_ESTORNO: Record<string, string> = {
  sem_pedido_de_estorno: 'o estorno ainda não foi pedido ao gateway',
  estorno_falhou: 'o estorno falhou (devolver à mão)',
  estorno_parado: 'o estorno está parado',
  estorno_a_confirmar: 'o gateway não respondeu se o estorno saiu — conferir no app do gateway ANTES de devolver à mão',
  aguardando_banco: 'o estorno foi pedido e está aguardando o banco confirmar a devolução',
};
const SITUACAO_DA_NOTA: Record<string, string> = { rejeitada: 'recusada pela SEFAZ', denegada: 'denegada pela SEFAZ', pendente: 'sem resposta da SEFAZ' };
const SITUACAO_NA_CONFERENCIA: Record<string, string> = {
  soApp: 'só no app',
  semMarca: 'bate pelo código PDV, mas o produto não está marcado "Está no" app (o preço e a pausa do Regem não chegam lá)',
  soRegem: 'só no Regem',
  preco: 'preço diferente',
  naoLiga: 'não liga pelo código PDV',
};
const MOTIVO_NA_CONFERENCIA: Record<string, string> = {
  semCodigo: 'sem código PDV no app',
  repetidoNoApp: 'código repetido no app',
  repetidoNoRegem: 'código repetido no Regem',
  semCodigoNoRegem: 'sem código no Regem',
  semPrecoNoRegem: 'sem o preço deste app no Regem',
  precoDiferente: 'preço diferente',
  precosDiferentesNosGrupos: 'preços diferentes entre os grupos do app',
  semPrecoNoApp: 'o app não informou o preço',
  publicadoPeloId: 'na 99 com o id do produto, sem código PDV (preço e pausa não chegam lá)',
  inativoNoRegem: 'o produto está inativo no Regem',
};
/** O estado da conexão do Evolution, em português (o `open` é o conectado). */
const SITUACAO_DO_WHATSAPP: Record<string, string> = {
  close: 'O WhatsApp da loja está desconectado: é preciso ler o QR de novo.',
  connecting: 'O WhatsApp da loja está reconectando.',
  nao_criada: 'A loja ainda não ligou o WhatsApp.',
};

const SITUACAO_DO_DELIVERY: Record<string, string> = { novo: 'aguardando aceite', confirmado: 'em preparo', pronto: 'pronto', despachado: 'a caminho' };
const SITUACAO_DA_COZINHA: Record<string, string> = { recebido: 'na fila', preparo: 'em preparo', pronto: 'pronto' };
const SITUACAO_DO_PEDIDO: Record<string, string> = {
  novo: 'aguardando aceite',
  confirmado: 'em preparo',
  pronto: 'pronto',
  despachado: 'a caminho',
  entregue: 'entregue',
  concluido: 'concluído',
  cancelado: 'cancelado',
};
const PROBLEMA_DO_VIGIA: Record<string, string> = {
  servidor_sem_sinal: 'computador do Regem na loja sem sinal',
  servico_parado: 'serviço do servidor parado',
  disco_baixo: 'pouco espaço em disco no servidor',
  backup_atrasado: 'cópia de segurança atrasada',
  banco_em_risco: 'banco de dados do servidor pede manutenção',
  relogio_desviado: 'relógio do servidor desviado',
  sync_falhando: 'sincronização com a nuvem falhando',
  impressora_parada: 'impressora parada',
  rede_instavel: 'internet da loja perdendo conexões',
};

@Injectable()
export class MisterFerramentasService {
  private readonly logger = new Logger(MisterFerramentasService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly modulos: ModuloService,
    private readonly dashboard: DashboardService,
    private readonly relatorios: RelatoriosService,
    private readonly estoque: EstoqueService,
    private readonly delivery: DeliveryService,
    private readonly producao: ProducaoPedidoService,
    private readonly licenca: LicencaService,
    private readonly vendas: VendasService,
    private readonly escala: EscalaService,
    private readonly ponto: PontoService,
    // F3 (os canais e as integrações): opcionais — sem eles, o pedaço da resposta diz "não li" (os testes antigos não os montam).
    @Optional() private readonly pausa?: PausaDoCanalService,
    @Optional() private readonly food99?: Food99Service,
    @Optional() private readonly whatsapp?: WhatsappService,
    @Optional() private readonly whatsappProvedor?: WhatsappProvedorService,
    // F3, parte 2: a conferência do catálogo com os apps (a última leitura guardada).
    @Optional() private readonly conferencia?: ConferenciaService,
    // A fila do Atendimento (a mesma da tela).
    @Optional() private readonly atendimento?: AtendimentoService,
    // F3, vencimentos: a tabela do IBPT da loja (a mesma da Configuração fiscal).
    @Optional() private readonly ibpt?: IbptService,
    // F4.3: a proposta que nasce de uma pergunta (o mesmo serviço da F4.1). Sem ele, "não consigo propor agora".
    @Optional() private readonly propostas?: MisterPropostasService,
    // M3c.5: o link de conferência sai pelo número do Mister. Sem ele, "não consigo mandar agora".
    @Optional() private readonly numero?: MisterNumeroService,
    // M3g: corrigir o que o Mister lançou (o vencimento do boleto) é do serviço dos documentos.
    @Optional() private readonly documentos?: MisterDocumentosService,
    // M3c (mig 443): o link para encaminhar a quem não tem usuário. Sem ele (ou desligado), o Mister oferece o PDF.
    @Optional() private readonly linksPublicos?: MisterLinkPublicoService,
    // M3g parte 2 (mig 444): o rascunho do recado no mural (o "Publicar" é dele também).
    @Optional() private readonly recados?: MisterRecadosService,
    // Versão 4, M4b (mig 449): a memória do Mister (a ferramenta `lembrar`).
    @Optional() private readonly memoria?: MisterMemoriaService,
    // Versão 4, M4d (mig 452): o "fica de olho" e o lembrete.
    @Optional() private readonly vigia?: MisterVigiaService,
    // Versão 6, M6j lote 6: os números dos clientes. Sem ele, "não li".
    @Optional() private readonly perfisDeClientes?: PerfilClienteService,
    // Etapa 2 de 24/11: o acerto dos entregadores (o módulo deles não exporta o serviço).
    @Optional() private readonly moduleRef?: ModuleRef,
    // Versão 10, C3: procurar no mapa e ler a tela como a pessoa. Sem ele, "não consegui ler esta tela agora".
    @Optional() private readonly telas?: MisterTelasService,
  ) {
    // Rodada 7, MIS-F-10 (ERR-658): o link público confere, a cada abertura, o acesso de AGORA de quem o emitiu (a loja e os
    // valores) — pela mesma régua das telas, sem o serviço dos links depender deste (que já depende dele).
    this.linksPublicos?.registrarEscopo((tenantId, colaboradorId) => this.escopoDaTela(tenantId, colaboradorId));
    // Rodada 7, MIS-I-07 (ERR-661): o "fica de olho" reconfere, a cada volta, o acesso de agora de quem pediu (a mesma régua).
    this.vigia?.registrarEscopo((tenantId, colaboradorId) => this.escopoDaTela(tenantId, colaboradorId));
  }

  // ───────────────────────────── de quem é a conversa ─────────────────────────────

  /**
   * O escopo da pessoa AGORA — ou null quando ela não fala mais com o Mister por este telefone (desligou, saiu, foi
   * rebaixada, a empresa saiu ou o módulo foi desligado). É a mesma régua da entrada, conferida de novo na hora de
   * responder: entre a pergunta e a resposta o acesso pode ter mudado (V75).
   */
  async escopo(tenantId: string, colaboradorId: string, telefone: string): Promise<EscopoDoMister | null> {
    const [p] = linhas(
      await this.db.execute(sql`
        select c.nome, emp.nome as empresa, coalesce(p.nivel, f.categoria::text) as nivel, c.unidade_id as "unidadeId", p.permissoes
          from mister_vinculo g
          join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = g.tenant_id
         where g.tenant_id = ${tenantId}::uuid and g.colaborador_id = ${colaboradorId}::uuid
           and g.telefone = ${telefone} and g.ligado_em is not null and ${pessoaVale()}`),
    );
    const e = await this.escopoDaPessoa(tenantId, colaboradorId, p);
    // Versão 6, M6d (mig 476): a sessão com PIN — com o ajuste ligado e o PIN desta pessoa vencido, os valores em reais e os
    // dados de pessoas ficam escondidos até o PIN (só na conversa: a tela já entrou com a senha).
    if (!e) return e;
    const s = await estadoDaSessao(this.db, tenantId, colaboradorId);
    return s.exigida && !s.valida ? { ...e, verValores: false, pinPendente: true, horasDoPin: s.horas } : e;
  }

  /**
   * M3c.4: o MESMO escopo para quem abre a página do relatório no Regem (logado, sem telefone): a pessoa ativa, presidente
   * ou gerente, com o módulo ligado; as lojas, a loja presa e as permissões pela mesma régua da conversa.
   */
  async escopoDaTela(tenantId: string, colaboradorId: string): Promise<EscopoDoMister | null> {
    const [p] = linhas(
      await this.db.execute(sql`
        select c.nome, emp.nome as empresa, coalesce(p.nivel, f.categoria::text) as nivel, c.unidade_id as "unidadeId", p.permissoes
          from colaborador c
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.id = ${colaboradorId}::uuid and ${pessoaVale()}`),
    );
    return this.escopoDaPessoa(tenantId, colaboradorId, p);
  }

  /**
   * O escopo de quem está logado. Na tela do Regem, ela entrou com a senha. No aplicativo do Mister (mig 674), ela entrou pelo WhatsApp:
   * vale a mesma régua da conversa de lá, com o PIN da sessão quando a empresa o pede.
   */
  async escopoDeQuemEntrou(user: { tenantId: string; colaboradorId: string; celularDoMister?: string | null }): Promise<EscopoDoMister | null> {
    if (!user.celularDoMister) return this.escopoDaTela(user.tenantId, user.colaboradorId);
    const [v] = linhas(
      await this.db.execute(sql`select telefone from mister_vinculo where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${user.colaboradorId}::uuid and ligado_em is not null and telefone is not null`),
    );
    return v ? this.escopo(user.tenantId, user.colaboradorId, String(v.telefone)) : null;
  }

  private async escopoDaPessoa(tenantId: string, colaboradorId: string, p: any): Promise<EscopoDoMister | null> {
    if (!p || (p.nivel !== 'presidente' && p.nivel !== 'gerente')) return null;
    const unidadeId: string | null = p.unidadeId ?? null;
    if (!(await this.modulos.ativo(tenantId, unidadeId, MODULO))) return null;

    const todas = linhas(await this.db.execute(sql`select id, nome from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by nome, id`)) as {
      id: string;
      nome: string;
    }[];
    const nivel = p.nivel as NivelDoMister;
    const lojaUnica = todas.length <= 1;
    const minha = unidadeId ? todas.find((l) => l.id === unidadeId) : undefined;
    // A régua do `@UnidadeAtual()`: uma loja só = sem filtro; com loja = presa a ela; presidente = todas; o resto = nada.
    const presa = !lojaUnica && minha ? minha.id : null;
    const semLoja = !lojaUnica && !presa && (nivel !== 'presidente' || !!unidadeId);
    const permissoes = (p.permissoes ?? perfilPadrao(nivel).permissoes) as Permissoes;
    return {
      tenantId,
      colaboradorId,
      empresa: String(p.empresa ?? ''),
      nome: String(p.nome ?? ''),
      nivel,
      lojas: semLoja ? [] : presa ? [minha!] : todas,
      lojaUnica,
      presa,
      semLoja,
      permissoes,
      // Presidente tem tudo por padrão (como no guarda das permissões); os outros, o que o perfil diz.
      verValores: nivel === 'presidente' || !!permissoes?.ver_financeiro,
    };
  }

  /** O bloco "Esta conversa" que vai ao modelo. `conta`: como a loja conta os dias (`diasDaLoja`); sem ela, só o aviso da madrugada. */
  conversa(e: EscopoDoMister, conta: DiasDaLoja | null = null): ConversaDoMister {
    const dia = new Date().toLocaleDateString('pt-BR', { timeZone: FUSO_OPERACAO, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    return {
      empresa: e.empresa,
      nome: primeiroNome(e.nome),
      nivel: e.nivel,
      lojas: e.lojas.length ? e.lojas.map((l) => l.nome) : [e.empresa],
      presaAUmaLoja: !!e.presa,
      semLoja: e.semLoja,
      verValores: e.verValores,
      ...(e.pinPendente ? { pinPendente: true } : {}),
      agora: `${dia}, ${horaAgora()}`,
      noiteDe: Number(horaAgora().slice(0, 2)) < VIRADA_DO_DIA ? diaMes(somarDias(hojeISO(), -1)) : null,
      expediente: conta?.madrugada ? { hoje: diaMes(conta.hoje), ontem: diaMes(somarDias(conta.hoje, -1)) } : null,
    };
  }

  private pode(e: EscopoDoMister, chave: keyof Permissoes): boolean {
    return e.nivel === 'presidente' || podeAcessar(e.permissoes, chave);
  }

  /** A loja da consulta: o filtro que vai ao serviço (`null` = sem filtro) e o nome para a resposta. */
  private loja(e: EscopoDoMister, pedida: unknown): { atual: string | null; nome: string } | { erro: string } {
    const pediu = pedida !== undefined && pedida !== null && String(pedida).trim() !== '';
    if (e.lojaUnica) return { atual: null, nome: e.lojas[0]?.nome ?? e.empresa };
    if (e.presa) {
      const minha = e.lojas[0];
      if (pediu && lojaPedida(pedida, [minha.nome]) === null) return { erro: `Esta pessoa só consulta a loja ${minha.nome}.` };
      return { atual: e.presa, nome: minha.nome };
    }
    if (!pediu) return { atual: null, nome: 'todas as lojas' };
    const i = lojaPedida(
      pedida,
      e.lojas.map((l) => l.nome),
    );
    if (i === null) return { erro: `Não achei essa loja. As lojas são: ${e.lojas.map((l, n) => `${n + 1}. ${l.nome}`).join('; ')}.` };
    return { atual: e.lojas[i].id, nome: e.lojas[i].nome };
  }

  // ───────────────────────────── a porta das ferramentas ─────────────────────────────

  /** Executa uma ferramenta pedida pelo modelo, dentro do escopo da pessoa. Nunca lança. */
  async executar(e: EscopoDoMister, nome: unknown, entrada: unknown): Promise<ResultadoDaFerramenta> {
    if (!ehFerramenta(nome)) return recusa('Essa consulta não existe.');
    // O guia de uso não lê dado de loja nenhuma: responde também a quem ainda está sem loja.
    if (nome === 'como_usar_o_regem') return this.comoUsarORegem(e, entrada);
    // O link para abrir uma tela também não depende de loja (a notícia é da empresa, pelo ramo).
    if (nome === FERRAMENTA_DE_ABRIR) return this.abrirNoRegem(e, entrada);
    // A anotação do que falta (F5.2) também não lê dado: o tema fica na trilha da pergunta (quem grava é o agente).
    // Versão 10, C6: o motivo é "o Regem ainda não tem"; o caminho, o mais parecido que existe hoje e o pedido anotado.
    if (nome === FERRAMENTA_DO_QUE_FALTA) return { ok: true, dados: { anotado: true, motivo: MOTIVO_NAO_TEM.motivo, siga: SIGA_DO_QUE_FALTA } };
    // Versão 4: as conversas anteriores são da própria pessoa, não de uma loja — respondem também a quem está sem loja.
    // Rodada 7, MIS-E-07 (ERR-656): com a sessão com PIN pendente, o que já foi conversado também espera o PIN (pode ter nomes).
    if (nome === 'conversas_anteriores') return e.pinPendente ? recusa(SESSAO_PEDE_PIN) : this.conversasAnteriores(e, entrada);
    // Versão 4, M4b: a memória também não depende de loja.
    if (nome === FERRAMENTA_DE_LEMBRAR) return this.lembrar(e, entrada);
    // Versão 4, M4d: o lembrete é da pessoa, não de uma loja.
    if (nome === 'lembrete') return this.lembrete(e, entrada);
    // AG2, passo 5: os avisos da própria pessoa (por que mandou, parar de mandar, o horário de ficar quieto) não são de uma loja.
    if (nome === 'meus_avisos') {
      const en0 = (entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
      return this.meusAvisos ? this.meusAvisos(e, en0) : recusa('Isto ainda não está disponível neste servidor.');
    }
    // Versão 10, C5: o PIN falado é da pessoa, não de uma loja.
    if (nome === 'pin_falado') {
      const en0 = (entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
      return this.pinFalado ? this.pinFalado(e, en0) : recusa('O PIN falado ainda não está disponível neste servidor.');
    }
    // Versão 10, C3: a busca no mapa não lê dado de loja nenhuma (é o mapa revisado pela DMS).
    if (nome === 'procurar_no_regem') return this.telas ? this.telas.procurar(entrada) : recusa('Não consegui ler esta tela agora.');
    if (e.semLoja) return recusa(SEM_LOJA);
    // Versão 6, M6d: com a sessão com PIN pendente, os dados de pessoas esperam o PIN (os valores já saem escondidos pelo
    // `verValores` do escopo). O link vai depois da resposta (o agente).
    if (e.pinPendente && FERRAMENTAS_DE_PESSOAS.includes(nome)) return recusa(SESSAO_PEDE_PIN);
    const en = (entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
    const loja = this.loja(e, en.loja);
    if ('erro' in loja) return recusa(loja.erro);
    try {
      return await this.rodar(nome, e, en, loja);
    } catch (err: any) {
      // V11: o motivo fica no log deste servidor; para o modelo vai só "não li" (nunca o texto do erro).
      this.logger.error(`ferramenta ${nome} falhou: ${String(err?.message ?? err).slice(0, 300)}`, err?.stack);
      return recusa('Não consegui ler este dado agora.');
    }
  }

  private rodar(nome: NomeDaFerramenta, e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (ehFerramentaDaPeca(nome)) return this.pecas ? this.pecas(nome, e, en, loja) : Promise.resolve(recusa(PECAS[pecaDaFerramenta(nome)].indisponivel));
    switch (nome) {
      case 'resumo_do_dia':
        return this.resumoDoDia(e, en, loja);
      case 'mostrar_grafico':
        return this.mostrarGrafico(e, en, loja);
      case 'vendas_do_periodo':
        return this.vendasDoPeriodo(e, en, loja);
      case 'produtos_mais_vendidos':
        return this.produtosMaisVendidos(e, en, loja);
      case 'analisar_vendas':
        return this.analisarVendas(e, en, loja);
      case 'indicadores_financeiros':
        return this.indicadoresFinanceiros(e, en, loja);
      case 'clima_e_eventos':
        return this.climaEEventos(en, e, loja);
      case 'noticias_do_ramo':
        return consultarNoticias(this.db, e, en);
      case 'pedidos_em_andamento':
        return this.pedidosEmAndamento(e, loja);
      case 'estoque_em_alerta':
        return this.estoqueEmAlerta(e, en, loja);
      case 'servidor_e_incidentes':
        return this.servidorEIncidentes(e, loja);
      case 'cancelamentos':
        return this.cancelamentos(e, en, loja);
      case 'caixas_e_sangrias':
        return this.caixasESangrias(e, en, loja);
      case 'mesas_e_comandas':
        return this.mesasEComandas(e, loja);
      case 'acerto_dos_entregadores':
        return this.acertoDosEntregadores(e);
      case 'agenda_de_encomendas':
        return this.agendaDeEncomendas(e, en, loja);
      case 'avaliacoes_dos_clientes':
        return this.avaliacoesDosClientes(e, en, loja);
      case 'campanhas_de_marketing':
        return this.campanhasDeMarketing(e);
      case 'marketing_da_loja':
        return this.marketingDaLoja(e, loja);
      case 'quem_mudou_o_que':
        return this.quemMudouOQue(e, en);
      case 'pedidos_de_manutencao':
        return this.pedidosDeManutencao(e, loja);
      case 'ordens_de_producao':
        return this.ordensDeProducao(e, en, loja);
      case 'candidatos_das_vagas':
        return this.candidatosDasVagas(e, loja);
      case 'fidelidade_e_cashback':
        return this.fidelidadeECashback(e, en);
      case 'equipe_do_dia':
        return this.equipeDoDia(e, en, loja);
      case 'historia_do_pedido':
        return this.historiaDoPedido(e, en, loja);
      case 'tempos_dos_pedidos':
        return this.temposDosPedidos(e, en, loja);
      case 'canais_e_integracoes':
        return this.canaisEIntegracoes(e, loja);
      case 'conferencia_do_catalogo':
        return this.conferenciaDoCatalogo(e, loja);
      case 'atendimento_agora':
        return this.atendimentoAgora(e, loja);
      case 'vencimentos_e_versoes':
        return this.vencimentosEVersoes(e, loja);
      case 'conferencia_fiscal':
        return this.conferenciaFiscal ? this.conferenciaFiscal(e, en, loja) : Promise.resolve(recusa('A conferência fiscal ainda não está disponível neste servidor.'));
      case 'conciliacao_do_banco':
        return this.conciliacaoDoBanco ? this.conciliacaoDoBanco(e, en, loja) : Promise.resolve(recusa('A conciliação ainda não está disponível neste servidor.'));
      case 'consultar_agenda':
        return this.agenda ? this.agenda(e, en, loja) : Promise.resolve(recusa('A agenda de impostos ainda não está disponível neste servidor.'));
      case 'certidoes_e_caixas':
        return this.certidoesECaixas ? this.certidoesECaixas(e, en, loja) : Promise.resolve(recusa('As certidões e as caixas do governo ainda não estão disponíveis neste servidor.'));
      case 'dados_e_cameras':
        return this.dadosECameras ? this.dadosECameras(e, en, loja) : Promise.resolve(recusa('Os dados e as câmeras da loja ainda não estão disponíveis neste servidor.'));
      case 'prazos_das_pessoas':
        return this.prazosDasPessoas ? this.prazosDasPessoas(e, en, loja) : Promise.resolve(recusa('Os prazos da equipe ainda não estão disponíveis neste servidor.'));
      case 'saude_e_seguranca':
        return this.saudeESeguranca ? this.saudeESeguranca(e, en, loja) : Promise.resolve(recusa('A saúde e segurança ainda não está disponível neste servidor.'));
      case 'fiscalizacao_da_loja':
        return this.fiscalizacao ? this.fiscalizacao(e, en, loja) : Promise.resolve(recusa('A Fiscalização ainda não está disponível neste servidor.'));
      case 'pedir_exame_a_clinica':
        return this.exameNaClinica ? this.exameNaClinica(e, en, loja) : Promise.resolve(recusa('Pedir o exame à clínica pela conversa ainda não está disponível neste servidor.'));
      case FERRAMENTA_DO_QUADRO:
        return this.quadro ? this.quadro(e, en, loja) : Promise.resolve(recusa('O quadro das áreas ainda não está disponível neste servidor.'));
      case FERRAMENTA_DA_COZINHA:
        return this.cozinha ? this.cozinha(e, en, loja) : Promise.resolve(recusa('A segurança dos alimentos ainda não está disponível neste servidor.'));
      case FERRAMENTA_DO_PACOTE:
        return this.pacoteDoContador ? this.pacoteDoContador(e, en, loja) : Promise.resolve(recusa(TEXTOS_DO_PACOTE_NO_MISTER.indisponivel));
      case FERRAMENTA_DO_LUCRO:
        return this.lucro ? this.lucro.consulta(e, en, loja) : Promise.resolve(recusa(TEXTOS_DO_LUCRO.indisponivel));
      case FERRAMENTA_DA_PERGUNTA:
        return this.lucro ? this.lucro.pergunta(e, en, loja) : Promise.resolve(recusa(TEXTOS_DO_LUCRO.indisponivel));
      case FERRAMENTA_DOS_APLICATIVOS:
        return this.aplicativos ? this.aplicativos(e, en, loja) : Promise.resolve(recusa(TEXTOS_DOS_APLICATIVOS_NO_MISTER.indisponivel));
      case FERRAMENTA_DA_REPUTACAO:
        return this.reputacao ? this.reputacao(e, en, loja) : Promise.resolve(recusa(TEXTOS_DA_REPUTACAO_NO_MISTER.indisponivel));
      case 'manutencao_da_loja':
        return this.manutencao ? this.manutencao(e, en, loja) : Promise.resolve(recusa('A manutenção da loja ainda não está disponível neste servidor.'));
      case 'pedir_orcamento_da_manutencao':
        return this.orcamentos ? this.orcamentos(e, en, loja) : Promise.resolve(recusa('A manutenção da loja ainda não está disponível neste servidor.'));
      case 'contratos_da_loja':
        return this.contratos ? this.contratos.consultar(e, en, loja) : Promise.resolve(recusa('Os contratos da loja ainda não estão disponíveis neste servidor.'));
      case 'recado_do_contrato':
        return this.contratos ? this.contratos.recado(e, en, loja) : Promise.resolve(recusa('Os contratos da loja ainda não estão disponíveis neste servidor.'));
      case 'campanhas_da_loja':
        return this.campanhasComTeto ? this.campanhasComTeto.consultar(e, en, loja) : Promise.resolve(recusa('As campanhas com teto ainda não estão disponíveis neste servidor.'));
      case 'campanha_para_mandar':
        return this.campanhasComTeto ? this.campanhasComTeto.mostrar(e, en, loja) : Promise.resolve(recusa('As campanhas com teto ainda não estão disponíveis neste servidor.'));
      case 'ver_autorizacoes':
        return this.autorizacoes ? this.autorizacoes.ver(e, en, loja) : Promise.resolve(recusa('As autorizações ainda não estão disponíveis neste servidor.'));
      case 'mexer_na_autorizacao':
        return this.autorizacoes ? this.autorizacoes.mexer(e, en, loja) : Promise.resolve(recusa('As autorizações ainda não estão disponíveis neste servidor.'));
      case 'vagas_em_ordem':
        return this.vagasEmOrdem ? this.vagasEmOrdem(e, en, loja) : Promise.resolve(recusa('As vagas em ordem ainda não estão disponíveis neste servidor.'));
      case 'salao_da_loja':
        return this.salao ? this.salao.salao(e, en, loja) : Promise.resolve(recusa(TEXTOS_DO_SALAO_NO_MISTER.salaoIndisponivel));
      case 'recado_do_salao':
        return this.salao ? this.salao.recado(e, en, loja) : Promise.resolve(recusa(TEXTOS_DO_SALAO_NO_MISTER.salaoIndisponivel));
      case 'treinos_da_equipe':
        return this.salao ? this.salao.treinos(e, en, loja) : Promise.resolve(recusa(TEXTOS_DO_SALAO_NO_MISTER.treinosIndisponivel));
      case 'preparar_aula':
        return this.salao ? this.salao.aula(e, en, loja) : Promise.resolve(recusa(TEXTOS_DO_SALAO_NO_MISTER.treinosIndisponivel));
      case 'previsao_do_caixa':
        return this.previsao ? this.previsao(e, en) : Promise.resolve(recusa('O caixa dos próximos dias ainda não está disponível neste servidor.'));
      case 'conciliacao_do_periodo':
        return this.conciliacao(e, en, loja);
      case 'contas_a_pagar_e_receber':
        return this.contasAPagarEReceber(e, en, loja);
      case 'faltas_e_horas':
        return this.faltasEHoras(e, en, loja);
      case 'clientes_em_numeros':
        return this.clientesEmNumeros(e, loja);
      case 'como_usar_o_regem':
        return this.comoUsarORegem(e, en);
      case 'abrir_no_regem':
        return this.abrirNoRegem(e, en);
      case 'conversas_anteriores':
        return this.conversasAnteriores(e, en);
      case 'anotar_o_que_falta':
        return this.executar(e, nome, en);
      case 'propor_procedimento':
        return this.proporProcedimento(e, en, loja);
      case 'insumo_vendido':
        return this.insumoVendido(e, en, loja);
      case 'mandar_link':
        return this.mandarLink(e, en, loja);
      case 'corrigir_documento':
        return this.corrigirDocumento(e, en);
      case 'link_para_encaminhar':
        return this.linkParaEncaminhar(e, en, loja);
      case 'cancelar_links':
        return this.cancelarLinks(e);
      case 'escrever_recado':
        return this.escreverRecado(e, en, loja);
      case 'gasto_do_whatsapp':
        return this.gastoDoWhatsapp(e);
      case 'lembrar':
        return this.lembrar(e, en);
      case 'ficar_de_olho':
        return this.ficarDeOlho(e, en, loja);
      case 'lembrete':
        return this.lembrete(e, en);
      case 'regras':
        return this.regras ? this.regras(e, en) : Promise.resolve(recusa('As regras de aviso ainda não estão disponíveis neste servidor.'));
      case 'meus_avisos':
        return this.meusAvisos ? this.meusAvisos(e, en) : Promise.resolve(recusa('Isto ainda não está disponível neste servidor.'));
      case 'lista_de_compras':
        return this.lista ? this.lista(e, en) : Promise.resolve(recusa('A lista de compras ainda não está disponível neste servidor.'));
      case 'pedidos_de_compra':
        return this.pedidosDeCompra(e, en, loja);
      case 'notas_de_compra':
        // N3: a lista e a nota aberta de Estoque › Notas de compra, pelo `MisterNotasCompraService` (a MESMA régua da tela).
        if (e.nivel !== 'presidente' && e.nivel !== 'gerente') return Promise.resolve(recusa(SEM_PERMISSAO));
        return this.notasDeCompra ? this.notasDeCompra(e, en, loja) : Promise.resolve(recusa('As notas de compra ainda não estão disponíveis neste servidor.'));
      case 'documento_em_andamento':
        return this.documento ? this.documento(e, en) : Promise.resolve(recusa('O cupom pela conversa ainda não está disponível neste servidor.'));
      case 'refazer_grafico':
        return Promise.resolve(this.refazerGrafico(e, en));
      case 'grafico_livre':
        return Promise.resolve(this.graficoLivre(e, en, loja));
      case 'procurar_no_regem':
        return Promise.resolve(this.telas ? this.telas.procurar(en) : recusa('Não consegui ler esta tela agora.'));
      case 'ler_no_regem':
        return this.telas ? this.telas.ler(e, en, loja) : Promise.resolve(recusa('Não consegui ler esta tela agora.'));
      case 'propor_acao':
        return this.acoes ? this.acoes(e, en, loja) : Promise.resolve(recusa('As ações do Mister ainda não estão disponíveis neste servidor.'));
      case 'propor_plano':
        return this.planos ? this.planos(e, en, loja) : Promise.resolve(recusa('As ações do Mister ainda não estão disponíveis neste servidor.'));
      case 'pin_falado':
        return this.pinFalado ? this.pinFalado(e, en) : Promise.resolve(recusa('O PIN falado ainda não está disponível neste servidor.'));
      case 'fazer_no_regem':
        return this.tarefas ? this.tarefas(e, en, loja) : Promise.resolve(recusa('As tarefas do Mister ainda não estão disponíveis neste servidor.'));
      case 'escala_do_periodo':
      case 'regras_da_escala':
      case 'montar_escala':
        return this.escalaDaLoja ? this.escalaDaLoja(nome, e, en, loja) : Promise.resolve(recusa('A escala pela conversa ainda não está disponível neste servidor.'));
      case 'conferir_cobranca':
      case 'golpe_na_cobranca':
      case 'conta_do_fornecedor_mudou':
        return this.contas ? this.contas.atender(nome, e, en) : Promise.resolve(recusa('A conferência das contas a pagar ainda não está disponível neste servidor.'));
      case 'ficha_do_papel':
      case 'mexer_no_papel':
        return this.leitorDePapeis ? this.leitorDePapeis.atender(nome, e, en, loja) : Promise.resolve(recusa('A leitura de papéis ainda não está disponível neste servidor.'));
      case 'compras_e_fornecedores':
      case 'mensagem_ao_fornecedor':
        return this.compras ? this.compras(nome, e, en, loja) : Promise.resolve(recusa('As compras ainda não estão disponíveis neste servidor.'));
    }
  }

  // Versão 6, M6e: as regras de cada pessoa moram no `MisterRegrasService`, que precisa do escopo daqui — ele se apresenta
  // (como os botões na entrada), e nenhum dos dois injeta o outro nos dois sentidos.
  private regras: ((e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarRegras(f: (e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>): void {
    this.regras = f;
  }
  // AG2, passo 5: "por que você me mandou isso?", "não me mande isso" e o horário de ficar quieto (`mister-meus-avisos.service.ts`).
  private meusAvisos: ((e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarMeusAvisos(f: (e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>): void {
    this.meusAvisos = f;
  }
  // ───────────────────────────── versão 6, M6i: o "refazer" do gráfico ─────────────────────────────
  // O último gráfico de cada pessoa (o plano, já com os números) fica na memória deste processo por 30 minutos — o Regem
  // roda a API num processo só; num reinício, o "refazer" pede para pedir o gráfico de novo. Nada de dado vai à IA além do
  // que o gráfico já mostra.
  // Rodada 7, MIS-E-12 (ERR-656): o gráfico guardado leva o acesso com que foi feito (ver valores, a loja).
  private readonly graficos = new Map<string, { plano: PlanoDoGrafico; ate: number; verValores: boolean; presa: string | null }>();
  private guardarGrafico(e: EscopoDoMister, plano: PlanoDoGrafico): void {
    const agora = Date.now();
    if (this.graficos.size > 2000) for (const [k, v] of this.graficos) if (v.ate <= agora) this.graficos.delete(k);
    this.graficos.set(`${e.tenantId}:${e.colaboradorId}`, { plano, ate: agora + GRAFICO_GUARDADO_MIN * 60_000, verValores: e.verValores, presa: e.presa ?? null });
  }

  /** "Não entendi", "não gostei", "em barras deitadas", "destaca o sábado": o último gráfico com outra apresentação. */
  private refazerGrafico(e: EscopoDoMister, en: Record<string, unknown>): ResultadoDaFerramenta {
    const g = this.graficos.get(`${e.tenantId}:${e.colaboradorId}`);
    if (!g || g.ate <= Date.now()) return recusa(`Não tenho um gráfico desta conversa nos últimos ${GRAFICO_GUARDADO_MIN} minutos: peça o gráfico de novo (mostrar_grafico).`);
    // MIS-E-12: o acesso de AGORA — quem perdeu "ver valores", está com a sessão com PIN pendente ou mudou de loja não recebe o
    // gráfico guardado (com os números de antes): consulta de novo, com o acesso que tem.
    if (e.pinPendente || (g.verValores && !e.verValores) || (g.presa ?? null) !== (e.presa ?? null)) {
      this.graficos.delete(`${e.tenantId}:${e.colaboradorId}`);
      return recusa('O acesso desta pessoa mudou desde aquele gráfico: peça o gráfico de novo (mostrar_grafico), com o que ela pode ver agora.');
    }
    const r = refazerPlano(g.plano, { forma: en.forma, titulo: en.titulo, destaque: en.destaque, ordem: en.ordem, mostrarValores: en.mostrarValores });
    if ('erro' in r) return recusa(r.erro);
    if (!midiaNaInstalacao()) return recusa('O gráfico na conversa ainda não está ligado nesta instalação.');
    this.guardarGrafico(e, r.plano);
    return {
      ok: true,
      dados: {
        refeito: true,
        forma: r.plano.forma,
        titulo: r.plano.titulo,
        siga: 'A imagem refeita vai antes da sua resposta, com os MESMOS números: diga em uma frase o que mudou na apresentação e o que ela mostra de principal. Não consulte de novo.',
      },
      graficos: [r.plano],
    };
  }

  /**
   * Versão 10, C10b: o gráfico de qualquer consulta desta pergunta, desenhado pelo Regem. A IA manda a forma, o título e os itens;
   * o código confere cada número contra o que as consultas desta pergunta trouxeram (a origem que o laço passa, como na imagem
   * da C10a) e monta o plano — o desenho e o "refazer" são os de sempre. Valor em reais só para quem vê valores.
   */
  private graficoLivre(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): ResultadoDaFerramenta {
    const g = lerGraficoLivre(en);
    if ('erro' in g) return recusa(g.erro);
    if (g.unidade === 'reais' && !e.verValores) return recusa('O perfil desta pessoa no Regem não mostra valores em reais: o gráfico em reais não sai. Responda sem valores.');
    const sem = valoresSemOrigem(g, origemDe(en.__origem));
    if (sem.length)
      return recusa(`Estes valores não vieram de uma consulta desta pergunta: ${sem.slice(0, 3).join('; ')}. Consulte agora e mande os números exatos que vieram (o gráfico só leva o que o Regem trouxe).`);
    // Rodada 7, MIS-E-11 (ERR-656): o TÍTULO também vai desenhado no PNG — o número dele precisa ter vindo de uma consulta, e quem
    // não vê valores não recebe R$ nele (antes, só os valores dos itens eram conferidos).
    const doTitulo = numerosSemOrigem(String(g.titulo ?? ''), origemDe(en.__origem));
    if (doTitulo.length) return recusa(`O título traz um número que não veio de uma consulta desta pergunta (${doTitulo.slice(0, 2).join('; ')}). Tire o número do título ou use o que a consulta trouxe.`);
    if (!e.verValores && /R\$\s*\d/.test(String(g.titulo ?? ''))) return recusa('O título não pode ter valor em reais para esta pessoa (o perfil não mostra valores). Tire o valor do título.');
    if (!midiaNaInstalacao()) return recusa('O gráfico na conversa ainda não está ligado nesta instalação: responda com os números em texto.');
    const plano = planoLivre(g, { loja: loja.nome, lidoEm: lidoAgora() });
    this.guardarGrafico(e, plano);
    return {
      ok: true,
      dados: {
        desenhado: true,
        forma: plano.forma,
        titulo: plano.titulo,
        itens: g.itens.length,
        siga: 'A imagem do gráfico vai antes da sua resposta, desenhada pelo Regem com estes números: diga em 2 ou 3 frases o que importa (o total, a comparação, o destaque), sem descrever as barras uma a uma.',
      },
      graficos: [plano],
    };
  }

  // Versão 6, M6g: a lista de compras mora no `MisterListaService` (o mesmo jeito das regras).
  private lista: ((e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarLista(f: (e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>): void {
    this.lista = f;
  }

  // ERR-594: o cupom e a nota em aberto moram no `MisterNotasService` (o mesmo jeito da lista).
  private documento: ((e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarDocumento(f: (e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>): void {
    this.documento = f;
  }

  /**
   * ERR-594: os pedidos de compra, com quem criou. O Mister disse "não fui eu" sobre um pedido que ele mesmo montou de manhã: a
   * memória da conversa não alcança outro dia. Só lê, com a permissão do Estoque e a loja da conversa (ou o pedido sem loja).
   */
  private async pedidosDeCompra(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'estoque')) return recusa(SEM_PERMISSAO);
    const termo = semAcentoMin(en.fornecedor).slice(0, 60);
    const semAcentoSql = (coluna: any) => sql`translate(lower(${coluna}), 'áàâãéêíóôõúç', 'aaaaeeiooouc')`;
    const rows = linhas(
      await this.db.execute(sql`
        select c.nome, c.status, f.nome as fornecedor, to_char(c.created_at at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as criado,
               (select count(*)::int from compra_item i where i.lista_id = c.id and i.tenant_id = c.tenant_id) as itens,
               (select coalesce(array_agg(x.nome), '{}') from (
                  select ie.nome from compra_item i join item_estoque ie on ie.id = i.item_id and ie.tenant_id = i.tenant_id
                   where i.lista_id = c.id and i.tenant_id = c.tenant_id order by ie.nome limit 30) x) as produtos,
               m.id is not null as "doMister", col.nome as "quemPediu"
          from compra_lista c
          left join fornecedor f on f.id = c.fornecedor_id and f.tenant_id = c.tenant_id
          left join lateral (select ml.id, ml.colaborador_id from mister_lista_compra ml where ml.tenant_id = c.tenant_id and ml.compra_lista_id = c.id limit 1) m on true
          left join colaborador col on col.id = m.colaborador_id and col.tenant_id = c.tenant_id
         where c.tenant_id = ${e.tenantId}::uuid and c.deleted_at is null and c.created_at > clock_timestamp() - interval '30 days'
           ${loja.atual ? sql`and (c.unidade_id = ${loja.atual}::uuid or c.unidade_id is null)` : sql``}
           ${termo ? sql`and (${semAcentoSql(sql`f.nome`)} like ${`%${termo}%`} or ${semAcentoSql(sql`c.nome`)} like ${`%${termo}%`})` : sql``}
         order by (c.status = 'aberta') desc, c.created_at desc
         limit 8`),
    );
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        pedidos: rows.map((p) => ({
          nome: p.nome,
          fornecedor: p.fornecedor ?? null,
          situacao: p.status === 'aberta' ? 'aguardando recebimento' : p.status === 'recebida' ? 'recebido' : p.status,
          criado: p.criado,
          itens: Number(p.itens),
          produtos: p.produtos ?? [],
          quemCriou: p.doMister ? `você (o Mister), a pedido de ${p.quemPediu ?? 'alguém da loja'}` : 'pela tela do Regem',
        })),
        ...(rows.length ? {} : { vazio: 'Nenhum pedido de compra assim nos últimos 30 dias.' }),
      },
    };
  }

  // Versão 6, M6j: as ações (a porta `propor_acao`) moram no `MisterAcoesService` (o mesmo jeito das regras e da lista).
  private acoes: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarAcoes(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.acoes = f;
  }
  // Versão 7, V7c: várias ações num pedido, pelo `MisterPlanosService`.
  private planos: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarPlano(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.planos = f;
  }
  // Versão 10, C5: ligar e desligar o PIN falado (a porta `pin_falado`), pelo `MisterPinFaladoService`.
  private pinFalado: ((e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarPinFalado(f: (e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>): void {
    this.pinFalado = f;
  }
  // Fiscal do restaurante, fase FR4: a consulta `conferencia_fiscal`, pelo `MisterFiscalService`.
  private conferenciaFiscal: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarConferenciaFiscal(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.conferenciaFiscal = f;
  }
  // Conciliação, fase CN5: a consulta `conciliacao_do_banco`, pelo `MisterRecebiveisService`.
  private conciliacaoDoBanco: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarConciliacaoDoBanco(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.conciliacaoDoBanco = f;
  }
  // Agenda de impostos, fase O3: a consulta `consultar_agenda`, pelo `MisterAgendaConsultaService`.
  private agenda: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarAgenda(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.agenda = f;
  }
  // Certidões e caixas do governo, fase G3: a consulta `certidoes_e_caixas`, pelo `MisterGovernoService`.
  private certidoesECaixas: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarCertidoesECaixas(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.certidoesECaixas = f;
  }
  // Dados pessoais e câmeras da loja, fase CD4: a consulta `dados_e_cameras`, pelo `MisterDadosService`.
  private dadosECameras: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarDadosECameras(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.dadosECameras = f;
  }
  // Prazos das pessoas e gorjeta do mês, fase D5: a consulta `prazos_das_pessoas`, pelo `MisterPrazosService`.
  private prazosDasPessoas: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarPrazosDasPessoas(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.prazosDasPessoas = f;
  }
  // Saúde e segurança do trabalho, fase SS4: a consulta `saude_e_seguranca`, pelo `MisterSaudeService`, e a mensagem à clínica, pelo `MisterSaudeClinicaService`.
  private saudeESeguranca: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarSaudeESeguranca(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.saudeESeguranca = f;
  }
  // Quando o fiscal chega, fase QF4: a consulta `fiscalizacao_da_loja`, pelo `MisterFiscalizacaoService`.
  private fiscalizacao: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarFiscalizacao(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.fiscalizacao = f;
  }
  private exameNaClinica: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarExameNaClinica(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.exameNaClinica = f;
  }
  // PV2a: a consulta `quadro_das_areas`, pelo `MisterQuadroService`.
  private quadro: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarQuadro(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.quadro = f;
  }
  // PV2b: o que a pessoa diz com assunto ("marketing, só no domingo"), o "é isso" e o "desfaz", pelo `MisterPerfilConversaService`. Nulo: não é dele.
  private perfil: PerfilNaConversa | null = null;
  registrarPerfil(f: PerfilNaConversa): void {
    this.perfil = f;
  }
  // Segurança dos alimentos, fase S5: a consulta `cozinha_e_alimentos`, pelo `MisterCozinhaService`.
  private cozinha: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarCozinha(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.cozinha = f;
  }
  // Pacote do contador, fase P5: a consulta `pacote_do_contador`, pelo `MisterPacoteService`.
  private pacoteDoContador: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarPacoteDoContador(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.pacoteDoContador = f;
  }
  // As avaliações com resposta e quem teve problema, fase RC5: a consulta `clientes_e_avaliacoes`, pelo `MisterReputacaoService`.
  private reputacao: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarReputacao(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.reputacao = f;
  }
  // Lucro de cada prato, fase LP5: a consulta `lucro_e_taxas` e a pergunta à operadora do vale (o Regem mostra, e quem manda é a pessoa), pelo `MisterLucroService`.
  private lucro: Record<'consulta' | 'pergunta', (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>> | null = null;
  registrarLucro(f: Record<'consulta' | 'pergunta', (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>>): void {
    this.lucro = f;
  }
  // A loja certa em todos os aplicativos, fase AP5: a consulta `aplicativos_da_loja`, pelo `MisterAplicativosService`.
  private aplicativos: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarAplicativos(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.aplicativos = f;
  }
  // Manutenção preventiva, fase M4: a consulta `manutencao_da_loja`, pelo `MisterManutencaoService`.
  private manutencao: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarManutencao(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.manutencao = f;
  }
  // E o pedido de orçamento (`pedir_orcamento_da_manutencao`), pelo `MisterOrcamentosService`: ele mostra a mensagem, e quem manda é a pessoa.
  private orcamentos: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarOrcamentos(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.orcamentos = f;
  }
  // Contratos da loja, CX5: a consulta e o recado que a pessoa confere antes de mandar, pelo `MisterContratosService`.
  private contratos: PortaDosContratos | null = null;
  registrarContratos(f: PortaDosContratos): void {
    this.contratos = f;
  }
  // Campanhas com teto, CV5: a consulta e a campanha que o presidente confere antes de mandar, pelo `MisterCampanhasService`.
  private campanhasComTeto: PortaDasCampanhas | null = null;
  registrarCampanhas(f: PortaDasCampanhas): void {
    this.campanhasComTeto = f;
  }
  // O que ele faz sem perguntar, SQ3: a consulta e o que a pessoa manda fazer com as autorizações, pelo `AutorizacoesConversaService`. Nenhuma das duas usa uma.
  private autorizacoes: PortaDasAutorizacoes | null = null;
  registrarAutorizacoes(f: PortaDasAutorizacoes): void {
    this.autorizacoes = f;
  }
  // Vagas em ordem, CV5: `vagas_em_ordem`, pelo `MisterVagasService`.
  private vagasEmOrdem: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarVagas(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.vagasEmOrdem = f;
  }
  // As peças da pasta `pecas`: a consulta de cada uma, pelo `MisterPecasService`.
  private pecas: ((nome: FerramentaDaPeca, e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarPecas(f: NonNullable<MisterFerramentasService['pecas']>): void {
    this.pecas = f;
  }
  // OL4: os turnos em que quem estava no caixa não vai à IA. Sem a conferência do caixa ligada, nenhum.
  private semNome: ((e: EscopoDoMister) => Promise<TurnosSemNome>) | null = null;
  registrarSemNome(f: (e: EscopoDoMister) => Promise<TurnosSemNome>): void {
    this.semNome = f;
  }
  private turnosSemNome(e: EscopoDoMister): Promise<TurnosSemNome> {
    return this.semNome?.(e) ?? Promise.resolve([]);
  }
  // Regras do salão e treino da equipe, ST5: as consultas, o recado que a pessoa confere e a aula escrita, pelo `MisterSalaoService`.
  private salao: PortaDoSalao | null = null;
  registrarSalao(f: PortaDoSalao): void {
    this.salao = f;
  }
  // O caixa dos próximos 90 dias, CX5: `previsao_do_caixa`, pelo `MisterPrevisaoDoCaixaService`. É da empresa inteira, e só do presidente.
  private previsao: ((e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarPrevisaoDoCaixa(f: (e: EscopoDoMister, en: Record<string, unknown>) => Promise<ResultadoDaFerramenta>): void {
    this.previsao = f;
  }
  // Vencimentos, fase V2: os papéis da loja na consulta `vencimentos_e_versoes`, pelo `MisterVencimentosService`.
  private papeis:
    | ((e: EscopoDoMister, loja: { atual: string | null; nome: string }) => Promise<{ dados: Record<string, unknown>; atencao: string[] } | null>)
    | null = null;
  registrarPapeis(f: (e: EscopoDoMister, loja: { atual: string | null; nome: string }) => Promise<{ dados: Record<string, unknown>; atencao: string[] } | null>): void {
    this.papeis = f;
  }
  // Notas de compra, fase N3: a consulta `notas_de_compra`, pelo `MisterNotasCompraService` (o serviço da tela por `ModuleRef`).
  private notasDeCompra: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarNotasDeCompra(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.notasDeCompra = f;
  }
  // Versão 10, C4: a tarefa pelo mapa (a porta `fazer_no_regem`), pelo `MisterTarefasService`.
  private tarefas: ((e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarTarefas(f: (e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.tarefas = f;
  }
  // A escala pela conversa (fase E5: ler o período, as regras da loja, montar e publicar), pelo `MisterEscalaService`.
  private escalaDaLoja: ((nome: FerramentaDaEscala, e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarEscala(f: (nome: FerramentaDaEscala, e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.escalaDaLoja = f;
  }
  // As contas a pagar conferidas (fase C3), pelo `MisterContasService`: as três ferramentas e o que a consulta das contas ganha com elas.
  private contas: PortaDasContas | null = null;
  registrarContas(f: PortaDasContas): void {
    this.contas = f;
  }
  // O leitor de papéis (fase LD3), pelo `MisterLeitorConsultaService`: o que está escrito nos papéis da loja e o que a pessoa pede sobre eles.
  private leitorDePapeis: PortaDoLeitor | null = null;
  registrarLeitorDePapeis(f: PortaDoLeitor): void {
    this.leitorDePapeis = f;
  }
  // Compras e fornecedores (fase F5), pelo `MisterComprasService`: a consulta e a mensagem que a pessoa confere antes de mandar.
  private compras: ((nome: FerramentaDasCompras, e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>) | null = null;
  registrarCompras(f: (nome: FerramentaDasCompras, e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }) => Promise<ResultadoDaFerramenta>): void {
    this.compras = f;
  }
  // O que mais espera uma palavra da pessoa (as certidões e as caixas do governo, G3): uma linha por pedido.
  private readonly andamentos: ((e: EscopoDoMister) => Promise<string[]>)[] = [];
  registrarAndamento(f: (e: EscopoDoMister) => Promise<string[]>): void {
    this.andamentos.push(f);
  }
  /** O papel da loja que espera esta pessoa, em uma linha cada. Nunca lança. */
  async papeisEmAndamento(e: EscopoDoMister): Promise<string[]> {
    const doLeitor = this.leitorDePapeis ? this.leitorDePapeis.emAndamento(e) : [];
    return (await Promise.all([doLeitor, ...this.andamentos.map((f) => f(e))])).flat();
  }

  /**
   * "Quanto gastei de WhatsApp?" (G3 do protótipo `mockups/regem-whatsapp-gasto.html`, conversa 4): o gasto do mês na Meta,
   * do que a nuvem guardou lendo a Meta (mig 445) — os mesmos números de WhatsApp › Uso e gasto. Só o presidente (decisão 2:
   * é o dinheiro da empresa). Banco sem a 445: "não li".
   */
  private async gastoDoWhatsapp(e: EscopoDoMister): Promise<ResultadoDaFerramenta> {
    if (e.nivel !== 'presidente') return recusa('O gasto do WhatsApp oficial é do presidente: só ele vê.');
    const agora = new Date();
    const hoje = hojeISO();
    try {
      // Quem tem leitura do gasto usa a API oficial (a nuvem só lê as contas oficiais). Sem nenhuma leitura: a conexão por
      // QR Code, ou a primeira leitura que ainda não aconteceu (os números da API oficial dizem qual).
      const [lei] = linhas(
        await this.db.execute(sql`
          select count(*)::int as contas, to_char(max(lido_em) at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as lido, max(moeda) as moeda,
                 bool_or(fonte_do_custo = 'tabela') as estimado, max(erro) as erro
            from whatsapp_gasto_leitura where tenant_id = ${e.tenantId}::uuid`),
      );
      if (!Number(lei?.contas)) {
        let oficial = false;
        try {
          oficial = linhas(await this.db.execute(sql`select 1 as tem from (${WhatsappGastoService.sqlContas(e.tenantId)}) x limit 1`)).length > 0;
        } catch (err: any) {
          if (!semTabela(err)) throw err;
        }
        return oficial
          ? { ok: true, dados: { oficial: true, lido: false, explica: 'A primeira leitura do gasto na Meta ainda não aconteceu: o Regem lê a cada 30 minutos.' } }
          : { ok: true, dados: { oficial: false, explica: 'A loja usa a conexão por QR Code: a Meta não cobra por mensagem, então não há gasto para mostrar.' } };
      }
      if (!lei.lido)
        return { ok: true, dados: { oficial: true, lido: false, explica: 'A leitura do gasto na Meta ainda não deu certo: o Regem tenta de novo a cada 30 minutos.' } };
      const doMes = linhas(
        await this.db.execute(sql`
          select numero, ${hoje}::text as dia, categoria, tipo, sum(mensagens)::int as mensagens, sum(custo)::float8 as custo
            from whatsapp_gasto
           where tenant_id = ${e.tenantId}::uuid and dia >= ${primeiroDoMes(hoje)}::date and dia <= ${hoje}::date
           group by 1, 3, 4`),
      ) as LinhaSomada[];
      // O mesmo dia do mês passado (o dia 31 vira o último dia de um mês mais curto).
      const anterior = mesesAntes(hoje, 1);
      const mesmoDia = [somarDias(anterior, Number(hoje.slice(8, 10)) - 1), ultimoDoMes(anterior)].sort()[0];
      const [passado] = linhas(
        await this.db.execute(sql`
          select coalesce(sum(custo), 0)::float8 as custo from whatsapp_gasto
           where tenant_id = ${e.tenantId}::uuid and dia >= ${anterior}::date and dia <= ${mesmoDia}::date`),
      );
      const r = resumoDasLinhas(doMes, { tipo: 'mes', de: primeiroDoMes(hoje), ate: hoje, mesCorrente: true });
      // Valor em NÚMERO, não em texto: o filtro de saída só reconhece como origem o valor em número (as outras consultas
      // devolvem assim, e o modelo escreve o "R$"). Texto pronto marcava "valor sem origem" em toda resposta do gasto.
      const reais = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
      const NOME: Record<string, string> = { marketing: 'marketing', utilidade: 'avisos do pedido (utilidade)', atendimento: 'atendimento', autenticacao: 'autenticação', outros: 'outros' };
      const porNumero = new Map<string, number>();
      for (const l of doMes) if (l.categoria === 'SERVICE') porNumero.set(String(l.numero).slice(-4), (porNumero.get(String(l.numero).slice(-4)) ?? 0) + (Number(l.mensagens) || 0));
      const projecao = projecaoDoMes(r.total.custo, agora);
      return {
        ok: true,
        dados: {
          oficial: true,
          mes: `${nomeDoMesDoGasto(hoje.slice(0, 7))} de ${hoje.slice(0, 4)}`,
          moeda: lei.moeda ?? 'BRL',
          ateAgora: reais(r.total.custo),
          lidoAs: String(lei.lido),
          mensagensEntregues: r.total.mensagens,
          mensagensCobradas: r.total.cobradas,
          porTipo: r.tipos.filter((t) => t.mensagens > 0).map((t) => ({ tipo: NOME[t.grupo], gasto: reais(t.custo), mensagens: t.mensagens, gratis: t.gratis })),
          atendimentoGratis: [...porNumero].map(([final, usadas]) => ({ numeroFinal: final, usadas, de: FRANQUIA_DO_ATENDIMENTO, acabou: usadas >= FRANQUIA_DO_ATENDIMENTO })),
          projecaoDoMes: projecao !== null ? reais(Math.round(projecao)) : null,
          ateOMesmoDiaDoMesPassado: reais(Number(passado?.custo) || 0),
          onde: ONDE_VER_O_GASTO,
          aviso: lei.estimado ? FRASE_DO_ESTIMADO : 'Valores aproximados que a Meta informa; a fatura oficial é a da Meta.',
        },
      };
    } catch (err: any) {
      if (semTabela(err)) return recusa('Não consegui ler este dado agora.');
      throw err;
    }
  }

  /**
   * Versão 4, M4b — a memória pela conversa (a ferramenta `lembrar`; o padrão do Hermes). "sobre" mim = a pessoa da conversa
   * (o servidor decide quem é, nunca o modelo); empresa = vale para todos. Trocar e esquecer acham a anotação pelo trecho.
   * A conferência do texto, o limite e a permissão são do serviço (a mesma régua da tela). Nunca lança.
   */
  private async lembrar(e: EscopoDoMister, entrada: unknown): Promise<ResultadoDaFerramenta> {
    const en = (entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
    const doPerfil = await this.perfil?.lembrar(e, en);
    if (doPerfil) return doPerfil;
    if (!this.memoria) return recusa('A memória do Mister ainda não está disponível.');
    const acao = en.acao;
    if (acao !== 'anotar' && acao !== 'trocar' && acao !== 'esquecer') return recusa('Diga se é para anotar, trocar ou esquecer.');
    if (en.sobre !== 'mim' && en.sobre !== 'empresa') return recusa('Diga se a anotação é sobre a pessoa ("mim") ou sobre a empresa.');
    const sobre = en.sobre === 'mim' ? e.colaboradorId : null;
    const quem = { tenantId: e.tenantId, colaboradorId: e.colaboradorId, presidente: e.nivel === 'presidente', origem: 'conversa' as const };
    try {
      const r =
        acao === 'anotar'
          ? await this.memoria.anotar(quem, sobre, en.texto)
          : acao === 'trocar'
            ? await this.memoria.trocar(quem, { sobre, trecho: en.trecho }, en.texto)
            : await this.memoria.esquecer(quem, { sobre, trecho: en.trecho });
      // "Esquece aquilo do estoque" pode ser do que ela disse por assunto, que mora em outro lugar.
      if (!r.ok && r.erro === NAO_ESTA_ANOTADO && sobre && acao !== 'anotar') {
        const pelo = await this.perfil?.peloTrecho(e, en);
        if (pelo) return pelo;
      }
      if (!r.ok) return recusa(r.anotadas?.length ? `${r.erro} O que está anotado: ${r.anotadas.map((t) => `"${t}"`).join('; ')}.` : r.erro);
      const feito = acao === 'anotar' ? 'anotado' : acao === 'trocar' ? 'trocado' : 'esquecido';
      return {
        ok: true,
        dados: {
          [feito]: true,
          texto: r.item.texto,
          sobre: sobre ? 'esta pessoa' : 'a empresa',
          uso: r.uso,
          siga: acao === 'esquecer' ? 'Diga em uma frase o que esqueceu ("Esqueci ✅ …").' : 'Diga em uma frase o que ficou anotado ("Anotado ✅ …").',
        },
      };
    } catch (err: any) {
      this.logger.error(`ferramenta lembrar falhou: ${String(err?.message ?? err).slice(0, 300)}`, err?.stack);
      return recusa('Não consegui mexer na memória agora.');
    }
  }

  /**
   * Versão 4, M4d — "fica de olho" num pedido dos canais (mig 452). Acha o pedido como a história do pedido acha (o
   * número do canal ou do dia, 3 dias, a loja da pessoa) e com a mesma permissão (Delivery); quem olha a cada minuto e
   * fala quando muda é o `MisterVigiaService`. "mim" é sempre a pessoa da conversa (o servidor decide).
   */
  private async ficarDeOlho(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.vigia) return recusa('O "fica de olho" ainda não está disponível.');
    const q = { tenantId: e.tenantId, colaboradorId: e.colaboradorId };
    if (!(await this.vigia.ligado(e.tenantId))) return recusa(VIGIA_DESLIGADO);
    if (en.acao === 'listar') {
      const marcados = await this.vigia.listar(q, 'olho');
      return { ok: true, dados: { marcados, ...(marcados.length ? {} : { observacao: 'Nenhum "fica de olho" ativo.' }) } };
    }
    if (en.acao === 'parar') {
      const r = await this.vigia.cancelar(q, 'olho', en.trecho);
      return r.ok ? { ok: true, dados: { parou: true, pedido: r.rotulo, siga: 'Diga em uma frase que parou de olhar.' } } : recusa(r.erro);
    }
    if (en.acao !== 'comecar') return recusa('Diga se é para começar, parar ou listar.');
    // M4d parte 2: o caixa, a impressora e o canal (cada um com a permissão da consulta onde o dado aparece).
    if (en.alvo === 'caixa') return this.olharCaixa(e, en, loja);
    if (en.alvo === 'impressora') return this.olharImpressora(e, en, loja);
    if (en.alvo === 'canal') return this.olharCanal(e, en, loja);
    if (en.alvo !== undefined && en.alvo !== 'pedido') return recusa('Diga o que olhar: um pedido, um caixa, uma impressora ou um canal.');
    if (!this.pode(e, 'delivery')) return recusa(SEM_PERMISSAO);
    const n = numeroDoPedido(en.numero);
    if (!n) return recusa('Diga o número do pedido (o do canal ou o número do dia).');
    // Na ordem do dono (22/12/2026, `common/pedido-pelo-numero.ts`): a numeração do Regem; sem nada dela, o código de outra plataforma.
    const { linhas: achados } = await procurarPeloNumero(numeroDoPedidoDoMister(n), colunasDoApelido('pe'), async (onde) =>
      linhas(
        await this.db.execute(sql`
          select pe.id::text as id, pe.canal, pe.display_id as "displayId", pe.numero, pe.status, pe.criado_em as "criadoEm"
            from pedido_externo pe
           where pe.tenant_id = ${e.tenantId}::uuid and pe.deleted_at is null ${sqlUnidadeOuRede('pe.unidade_id', loja.atual)}
             and pe.criado_em > now() - interval '3 days'
             and ${onde}
           order by pe.criado_em desc
           limit 6`),
      ),
    );
    if (!achados.length) return recusa(`Não achei pedido dos canais com o número ${n} nos últimos 3 dias em ${loja.nome}.`);
    if (achados.length > 1)
      return {
        ok: true,
        dados: {
          maisDeUmPedido: achados.map((p) => ({ comoAparece: pedidoComoNoQuadro(p), chegou: dataHoraCurta(p.criadoEm), situacao: SITUACAO_DO_PEDIDO[String(p.status)] ?? String(p.status) })),
          observacao: 'Pergunte qual deles, pelo horário em que chegou.',
        },
      };
    const pe = achados[0];
    const r = await this.vigia.olharPedido(q, { id: String(pe.id), rotulo: pedidoComoNoQuadro(pe), status: String(pe.status) });
    if (!r.ok) return recusa(r.erro);
    return {
      ok: true,
      dados: {
        combinado: true,
        pedido: r.rotulo,
        situacaoAgora: SITUACAO_DO_PEDIDO[String(pe.status)] ?? String(pe.status),
        ate: 'as 06:00',
        ...(r.jaEstava ? { observacao: 'Já estava de olho neste pedido.' } : {}),
        siga: 'Diga em uma frase que vai ficar de olho no pedido e avisar quando ele mudar.',
      },
    };
  }

  /** O que o "fica de olho" devolve ao modelo depois de marcar (o caixa, a impressora, o canal). */
  private combinado(r: { ok: true; rotulo: string; jaEstava?: true }, quando: string): ResultadoDaFerramenta {
    return {
      ok: true,
      dados: {
        combinado: true,
        oQue: r.rotulo,
        avisaQuando: quando,
        ate: 'as 06:00',
        ...(r.jaEstava ? { observacao: 'Já estava de olho nisso.' } : {}),
        siga: `Diga em uma frase que vai ficar de olho e avisar quando ${quando}.`,
      },
    };
  }

  /** M4d parte 2: o caixa aberto da loja (a permissão do relatório de turnos, como em caixas_e_sangrias), até fechar. */
  private async olharCaixa(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'relatorios_vendas')) return recusa(SEM_PERMISSAO);
    const qual = semAcentoMin(en.qual);
    const origem = /deliv|entreg/.test(qual) ? 'delivery' : /balc|pdv|loja|salao/.test(qual) ? 'pdv' : null;
    const abertos = linhas(
      await this.db.execute(sql`
        select s.id::text as id, s.origem, col.nome as "abertoPor", to_char(s.aberta_em at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as desde
          from caixa_sessao s
          left join colaborador col on col.id = s.aberta_por_id and col.tenant_id = s.tenant_id
         where s.tenant_id = ${e.tenantId}::uuid and s.status = 'aberta' ${sqlUnidade('s.unidade_id', loja.atual)}
           ${origem ? sql`and s.origem = ${origem}` : sql``}
         order by s.aberta_em
         limit 6`),
    );
    const nome = (c: any) => `caixa ${c.origem === 'delivery' ? 'do delivery' : 'do balcão'}${c.abertoPor ? ` (aberto por ${primeiroNome(String(c.abertoPor))})` : ''}`;
    if (!abertos.length) return recusa(`Nenhum caixa ${origem === 'delivery' ? 'do delivery ' : origem === 'pdv' ? 'do balcão ' : ''}aberto agora em ${loja.nome}: não há o que olhar.`);
    if (abertos.length > 1) return { ok: true, dados: { maisDeUmCaixa: abertos.map((c) => ({ caixa: nome(c), abertoDesde: String(c.desde) })), observacao: 'Pergunte qual deles.' } };
    const r = await this.vigia!.olhar({ tenantId: e.tenantId, colaboradorId: e.colaboradorId }, { alvo: 'caixa', referencia: referenciaDoCaixa(String(abertos[0].id)), rotulo: nome(abertos[0]), estado: 'aberta' });
    return r.ok ? this.combinado(r, 'ele fechar') : recusa(r.erro);
  }

  /** M4d parte 2: a impressora parada da loja (o incidente do vigia que a loja vê), até voltar a responder. */
  private async olharImpressora(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const daLoja = loja.atual ? sql`and (i.unidade_id = ${loja.atual}::uuid or i.unidade_id is null)` : sql``;
    let paradas = linhas(
      await this.db.execute(sql`
        select i.id::text as id, coalesce(i.evidencia ->> 'impressora', '') as nome, to_char(i.primeira_em at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as desde
          from vigia_incidente i
         where i.tenant_id = ${e.tenantId}::uuid and i.situacao = 'aberto' and i.regra = 'impressora_parada' and i.publico in ('loja', 'ambos') ${daLoja}
         order by i.primeira_em
         limit 10`),
    );
    const qual = semAcentoMin(en.qual).replace(/^impressora( da| do)?\s*/, '').trim();
    if (qual) paradas = paradas.filter((p) => semAcentoMin(p.nome).includes(qual) || qual.includes(semAcentoMin(p.nome)));
    if (!paradas.length) return recusa(`Nenhuma impressora${qual ? ` "${String(en.qual ?? '').trim()}"` : ''} parada agora em ${loja.nome}: não há o que olhar.`);
    if (paradas.length > 1) return { ok: true, dados: { maisDeUmaImpressora: paradas.map((p) => ({ impressora: p.nome || 'sem nome', paradaDesde: String(p.desde) })), observacao: 'Pergunte qual delas.' } };
    const p = paradas[0];
    const r = await this.vigia!.olhar({ tenantId: e.tenantId, colaboradorId: e.colaboradorId }, { alvo: 'impressora', referencia: referenciaDaImpressora(String(p.id)), rotulo: `impressora ${p.nome || 'parada'}`.trim(), estado: 'aberto' });
    return r.ok ? this.combinado(r, 'ela voltar a responder') : recusa(r.erro);
  }

  /** M4d parte 2: o canal pausado da loja, pela MESMA regra do "Pausar" do Delivery, até reabrir. */
  private async olharCanal(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'delivery')) return recusa(SEM_PERMISSAO);
    const canal = canalDito(en.qual);
    if (!canal) return recusa('Diga qual canal: iFood, 99 ou cardápio.');
    if (!this.pausa) return recusa('Não consigo ler a pausa dos canais agora.');
    const estado: any = await this.pausa.estado(e.tenantId, loja.atual);
    const nome = NOME_DO_CANAL[canal as keyof typeof NOME_DO_CANAL] ?? canal;
    if (!canalSeguePausado(estado?.canais?.find((c: any) => c.canal === canal)?.pausa)) return recusa(`O ${nome} não está pausado agora em ${loja.nome}: não há o que olhar.`);
    const r = await this.vigia!.olhar({ tenantId: e.tenantId, colaboradorId: e.colaboradorId }, { alvo: 'canal', referencia: referenciaDoCanal(canal, loja.atual), rotulo: nome, estado: 'pausado' });
    return r.ok ? this.combinado(r, 'ele reabrir') : recusa(r.erro);
  }

  /** Versão 4, M4d — o lembrete na hora marcada (mig 452). O "quando" vem na hora da loja; o serviço confere. */
  private async lembrete(e: EscopoDoMister, entrada: unknown): Promise<ResultadoDaFerramenta> {
    if (!this.vigia) return recusa('O lembrete ainda não está disponível.');
    const en = (entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
    const q = { tenantId: e.tenantId, colaboradorId: e.colaboradorId };
    try {
      if (!(await this.vigia.ligado(e.tenantId))) return recusa(VIGIA_DESLIGADO);
      if (en.acao === 'listar') {
        const marcados = await this.vigia.listar(q, 'lembrete');
        return { ok: true, dados: { marcados, ...(marcados.length ? {} : { observacao: 'Nenhum lembrete marcado.' }) } };
      }
      if (en.acao === 'cancelar') {
        const r = await this.vigia.cancelar(q, 'lembrete', en.trecho);
        return r.ok ? { ok: true, dados: { cancelado: true, lembrete: r.rotulo, siga: 'Diga em uma frase que cancelou.' } } : recusa(r.erro);
      }
      if (en.acao !== 'criar') return recusa('Diga se é para criar, listar ou cancelar.');
      const r = await this.vigia.lembrar(q, en.texto, en.quando);
      if (!r.ok) return recusa(r.erro);
      return { ok: true, dados: { marcado: true, lembrete: r.texto, quando: r.quando, siga: `Repita em uma frase o dia e a hora ("Combinado: ${r.quando}").` } };
    } catch (err: any) {
      this.logger.error(`ferramenta lembrete falhou: ${String(err?.message ?? err).slice(0, 300)}`, err?.stack);
      return recusa('Não consegui marcar o lembrete agora.');
    }
  }

  /**
   * M3g parte 2 (mig 444) — o recado no mural (conversa 22): o Mister escreve e PERGUNTA antes; quem publica é a pessoa,
   * pelo botão "Publicar" da resposta (só a API oficial tem botão). Presidente e gerente, com o Mural & clima no perfil;
   * o gerente, na loja dele. A loja do mural: a da conversa; na empresa de uma loja, ela; sem loja, todas as lojas.
   */
  private async escreverRecado(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (e.nivel !== 'presidente' && e.nivel !== 'gerente') return recusa(TEXTOS_DO_RECADO.soGestor);
    if (!this.pode(e, 'mural')) return recusa(TEXTOS_DO_RECADO.semPermissao);
    if (!this.recados) return recusa(TEXTOS_DO_RECADO.naoDa);
    if (this.numero && (await this.numero.ler()).provedor === 'evolution') return recusa(TEXTOS_DO_RECADO.semBotao);
    const t = textoDoRecado(en.texto);
    if ('erro' in t) return recusa(t.erro);
    if (contaAcidente(t.texto)) return recusa(TEXTOS_DO_RECADO.acidente);
    const unidadeId = e.lojaUnica ? (e.lojas[0]?.id ?? null) : loja.atual;
    const lojaNome = unidadeId ? loja.nome : 'todas as lojas';
    const r = await this.recados.criar(e, { unidadeId, lojaNome, texto: t.texto });
    if ('erro' in r) return recusa(r.erro);
    return {
      ok: true,
      dados: {
        comoFicou: t.texto,
        ondeVai: `Mural & clima ${ondeVai(lojaNome)}`,
        siga: `Mostre o texto de "comoFicou" entre aspas, exatamente como veio, e pergunte se publica no Mural & clima ${ondeVai(lojaNome)}. Os botões "Publicar" e "Mudar o texto" vão junto da sua resposta, pelo Regem, e valem ${VALIDADE_DO_RECADO_MIN} minutos. Não diga que publicou.`,
      },
      botoes: [botaoDoRecado('pub', r.id), botaoDoRecado('mudar', r.id)],
    };
  }

  /**
   * M3c (mig 443) — o link para encaminhar a quem NÃO tem usuário (decisão 7 da versão 3 do protótipo): só o presidente,
   * só quando ele pede. O relatório é lido no escopo dele, pela MESMA leitura da consulta, e vira uma FOTO (o plano do
   * PDF) que abre sem login por 7 dias. O endereço não volta ao modelo: o agente o escreve no fim da resposta.
   */
  private async linkParaEncaminhar(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (e.nivel !== 'presidente') return recusa(TEXTOS_DO_LINK_PUBLICO.soPresidente);
    if (!this.linksPublicos?.ligado()) return recusa(TEXTOS_DO_LINK_PUBLICO.desligado);
    const lido = await this.relatorioDaConversa(e, en, loja);
    if ('parou' in lido) return lido.parou;
    if (lido.r.total <= 0) return recusa(TEXTOS_DO_LINK_PUBLICO.semVenda);
    const plano = planoDoPdfDoInsumo(lido.r, { empresa: e.empresa, pedidoPor: e.nome, geradoEm: new Date().toISOString() });
    const criado = await this.linksPublicos.criar(e, { unidadeId: loja.atual, titulo: plano.titulo, nomeDoPdf: nomeDoPdfDoInsumo(lido.r, lido.p.de, lido.p.ate), plano });
    if ('erro' in criado) return recusa(criado.erro);
    return {
      ok: true,
      dados: {
        relatorio: plano.titulo,
        loja: lido.r.loja,
        valeAte: diaMesDe(criado.vence),
        siga: `O link vai sozinho no fim da sua resposta, pelo Regem: não escreva link. Diga em poucas linhas de que é o relatório, que o link é só para ler, que vale ${VALIDADE_DO_LINK_DIAS} dias (até a data de "valeAte"), que quem tiver o link vê o relatório como está agora (ele não atualiza) e que dá para cancelar pedindo a você.`,
      },
      linkPublico: criado,
    };
  }

  /** M3c (mig 443) — o presidente cancela os links para encaminhar que ainda valem na empresa. */
  private async cancelarLinks(e: EscopoDoMister): Promise<ResultadoDaFerramenta> {
    if (e.nivel !== 'presidente') return recusa(TEXTOS_DO_LINK_PUBLICO.soPresidente);
    if (!this.linksPublicos) return recusa('Não consigo cancelar agora.');
    const cancelados = await this.linksPublicos.cancelarTodos(e);
    return { ok: true, dados: { cancelados, siga: cancelados ? 'Diga quantos links foram cancelados e que eles já não abrem.' : 'Diga que não havia link para encaminhar valendo nesta empresa.' } };
  }

  /**
   * Versão 4 — as conversas anteriores (o padrão do Hermes de procurar nas conversas antigas): a pergunta e a resposta
   * desta pessoa, NESTA empresa, dos últimos 30 dias (o texto que `mister_pergunta` guarda), pelas palavras do assunto —
   * as que acertam mais palavras primeiro e, empatadas, as mais novas. Nunca a conversa de outra pessoa nem a de outra
   * empresa (a trava é o escopo do servidor, não o modelo). Quem não vê valores hoje recebe o texto sem os valores em reais.
   * Os valores ditos naquela resposta voltam em `valoresDitos` (o filtro de saída não acusa de "sem origem" a lembrança).
   */
  private async conversasAnteriores(e: EscopoDoMister, entrada: unknown): Promise<ResultadoDaFerramenta> {
    const en = (entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
    const palavras = palavrasDaBusca(en.busca);
    const dias = diasDaBusca(en.dias);
    if (!palavras.length) return recusa('Diga as palavras do assunto (por exemplo: iFood, caixa, carne).');
    try {
      const acertos = sql.join(
        palavras.map((p) => sql`(case when coalesce(pergunta, '') ilike ${padraoDaPalavra(p)} or coalesce(resposta, '') ilike ${padraoDaPalavra(p)} then 1 else 0 end)`),
        sql` + `,
      );
      const achadas = linhas(
        await this.db.execute(sql`
          select criado_em as "criadoEm", pergunta, resposta, ferramentas
            from (select criado_em, pergunta, resposta, ferramentas, ${acertos} as acertos
                    from mister_pergunta
                   where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid
                     and situacao = 'respondida' and resposta is not null
                     and criado_em > now() - make_interval(days => ${dias})) c
           where acertos > 0
           order by acertos desc, criado_em desc
           limit ${CONVERSAS_ACHADAS_MAX * FOLGA_DA_BUSCA}`),
      )
        // SS4: a conversa em que alguém contou um acidente não volta como lembrança. O caso se lê na ficha dele.
        // QF4: a que falou do fiscal ou do papel dele, igual. Quem era presidente e virou gerente ouviria de volta o valor da multa.
        .filter((l) => ![contaAcidente, contaDoFiscal].some((conta) => conta(`${l.pergunta ?? ''}\n${l.resposta}`)))
        .slice(0, CONVERSAS_ACHADAS_MAX);
      const conversas = achadas.map((l) => {
        const quando = new Date(l.criadoEm);
        const consultas = [...new Set((Array.isArray(l.ferramentas) ? l.ferramentas : []).filter((f: any) => f?.ok && ehConsulta(f?.nome)).map((f: any) => nomeDaConsulta(f.nome)))];
        const resposta = cortarTexto(l.resposta, RESPOSTA_ACHADA_MAX);
        const valores = e.verValores ? valoresEmReais(resposta).map((c) => c / 100) : [];
        return {
          quando: `${diaMesDe(quando)} às ${horaNoFuso(quando)}`,
          pergunta: cortarTexto(l.pergunta, PERGUNTA_ACHADA_MAX),
          resposta: e.verValores ? resposta : semValoresNoTexto(resposta),
          ...(consultas.length ? { consultasNaquelaHora: consultas } : {}),
          ...(valores.length ? { valoresDitos: valores } : {}),
        };
      });
      return {
        ok: true,
        dados: {
          busca: palavras.join(' '),
          dias,
          achadas: conversas.length,
          conversas,
          comoUsar: conversas.length
            ? 'É o que foi dito naquele dia. Diga o dia; para o número de agora, consulte de novo.'
            : `Nada com essas palavras nos últimos ${dias} dias. Diga isso à pessoa; não invente lembrança.`,
        },
      };
    } catch (err: any) {
      // V11: o motivo fica no log deste servidor; para o modelo vai só "não li".
      this.logger.error(`ferramenta conversas_anteriores falhou: ${String(err?.message ?? err).slice(0, 300)}`, err?.stack);
      return recusa('Não consegui ler as conversas anteriores agora.');
    }
  }

  /** M3g — corrigir o vencimento do boleto que o Mister lançou (conversa 22). O "Desfazer" vai como botão na resposta. */
  private async corrigirDocumento(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    if (!this.documentos) return recusa('Não consigo corrigir agora.');
    // ERR-641: mudar a conta a pagar é como a ação de botão — com a sessão com PIN vencida, espera o PIN (o link vai depois da
    // resposta, pelo agente), como o documento em aberto (`ferramentaDoDocumento`).
    if (e.pinPendente) return recusa(DOCUMENTO_PEDE_PIN);
    const r = await this.documentos.corrigirVencimento(e, en.boleto, en.vencimento);
    if ('erro' in r) return recusa(r.erro);
    return { ok: true, dados: r.dados, ...(r.botoes.length ? { botoes: r.botoes } : {}) };
  }

  /**
   * M3c.5 — o link de conferência (conversa 18): o presidente pede, e o Mister manda a outra pessoa da empresa, ligada a
   * ele, o resumo e o botão "Abrir no Regem" (abre com o usuário dela). Só o presidente; só a quem ligou o WhatsApp ao
   * Mister, não pausou as mensagens e pode ver a tela; a loja é a de quem recebe (a presa) ou a da conversa. Fora da janela
   * de 24 horas da Meta não há mensagem livre: o Mister diz isso ao presidente (nenhum modelo novo).
   */
  private async mandarLink(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (e.nivel !== 'presidente') return recusa('Só o presidente manda link de conferência pelo Mister.');
    if (!this.numero) return recusa('Não consigo mandar agora.');
    const assunto = String(en.assunto ?? '') as AssuntoDoLink;
    if (!(ASSUNTOS_DO_LINK as readonly string[]).includes(assunto)) return recusa('Esse link não está no catálogo. Hoje dá para mandar: a contagem de estoque de hoje.');
    const ligados = linhas(
      await this.db.execute(sql`
        select g.colaborador_id::text as "colaboradorId", g.telefone, g.ultima_entrada_em as "ultimaEntrada", g.pausado_em as "pausadoEm", c.nome
          from mister_vinculo g
          join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = g.tenant_id
         where g.tenant_id = ${e.tenantId}::uuid and g.ligado_em is not null and g.telefone is not null
           and g.colaborador_id <> ${e.colaboradorId}::uuid and ${pessoaVale()}
         order by c.nome`),
    );
    const achado = acharPessoa(en.para, ligados);
    if (achado.tipo === 'nenhum')
      return recusa(
        ligados.length
          ? `Não achei essa pessoa entre quem ligou o WhatsApp ao Mister nesta empresa: ${ligados.map((l) => primeiroNome(String(l.nome))).join(', ')}.`
          : 'Ninguém mais desta empresa ligou o WhatsApp ao Mister. Cada um liga o seu em Mister › Pessoas.',
      );
    if (achado.tipo === 'escolher') return { ok: true, dados: { precisaEscolher: achado.opcoes, siga: 'Pergunte para qual destas pessoas, com os nomes como vieram.' } };
    const alvo = achado.pessoa;
    const nome = primeiroNome(String(alvo.nome));
    if (alvo.pausadoEm) return recusa(`${nome} pausou as mensagens do Mister (respondeu PARAR AVISOS). Peça a ${nome} para reativar em Mister › Pessoas.`);
    const deles = await this.escopo(e.tenantId, alvo.colaboradorId, alvo.telefone);
    if (!deles || deles.semLoja) return recusa(`${nome} não tem mais acesso ao Mister.`);
    const tela = TELA_DO_ASSUNTO[assunto];
    if (!this.pode(deles, tela.permissao)) return recusa(`O perfil de ${nome} no Regem não abre ${tela.onde}.`);
    // A loja do link: a de quem recebe, quando ela é presa a uma loja; senão, a da conversa.
    const lojaDoLink = deles.presa ? { atual: deles.presa, nome: deles.lojas[0]?.nome ?? loja.nome } : loja;
    const hoje = hojeISO();
    // "Com diferença" pela base que o fechamento usou (H3 da auditoria do Estoque, rodada 2 de 07/12/2026 — EST-R1-92, V74): o saldo
    // no instante da leitura (`saldo_esperado`), não o da abertura — 10 kg abertos, saída de 2 kg, 8 contados não é diferença. A
    // MESMA régua do histórico da contagem (`sqlLeituraComDiferenca`, com a tolerância do fechamento). E o item só da mesma empresa.
    const [c] = linhas(
      await this.db.execute(sql`
        select count(ci.*)::int as itens,
               (count(*) filter (where ci.contado is not null))::int as contados,
               (count(*) filter (where ${sqlLeituraComDiferenca('ci')}))::int as "comDiferenca"
          from contagem_execucao x
          join contagem_lista l on l.id = x.lista_id and l.tenant_id = x.tenant_id
          join contagem_item ci on ci.execucao_id = x.id and ci.tenant_id = x.tenant_id
         where x.tenant_id = ${e.tenantId}::uuid and x.data = ${hoje}::date ${sqlUnidade('l.unidade_id', lojaDoLink.atual)}`),
    );
    const naLoja = lojaDoLink.nome === 'todas as lojas' ? 'em nenhuma loja' : `na ${lojaDoLink.nome}`;
    if (!c || !Number(c.itens)) return recusa(`Ainda não tem contagem de estoque de hoje ${naLoja}. O link vai quando a contagem começar.`);
    const resumo = resumoDaContagem({ itens: Number(c.itens), contados: Number(c.contados), comDiferenca: Number(c.comDiferenca) });
    // Fora da janela de 24 horas da Meta só sai modelo aprovado: o Mister não manda e diz por quê.
    if (!(await this.numero.semJanela()) && !dentroDaJanelaDoWhatsapp(alvo.ultimaEntrada ? new Date(alvo.ultimaEntrada) : null, Date.now()))
      return recusa(
        `${nome} não escreve ao Mister há mais de 24 horas, e o WhatsApp só deixa o Mister mandar mensagem livre depois que a pessoa escreve. Peça a ${nome} para mandar um "oi" ao Mister e peça o link de novo.`,
      );
    const dia = `${hoje.slice(8, 10)}/${hoje.slice(5, 7)}`;
    try {
      await this.numero.enviar(alvo.telefone, {
        texto: mensagemDoLink({ quemPediu: e.nome, assunto, dia, loja: lojaDoLink.nome, resumo }),
        link: { titulo: 'Abrir no Regem', url: `${enderecoDoApp()}${tela.caminho}` },
      });
    } catch (err: any) {
      this.logger.warn(`mister: o link de conferência não saiu (${err?.motivo ?? err?.message ?? err})`);
      return recusa(`Não consegui mandar o link para ${nome} agora. Tente de novo em instantes.`);
    }
    return { ok: true, dados: { enviadoPara: nome, loja: lojaDoLink.nome, dia, resumo, abreEm: `${tela.onde}, com o usuário de ${nome}` } };
  }

  /**
   * F4.3 — a IA propõe um procedimento do catálogo para um aviso ABERTO que ele resolve. O servidor acha o aviso no escopo
   * da pessoa (a loja da conversa; o presidente na rede, todas), o mais recente cujo procedimento é o pedido, e cria (ou
   * renova a vencida, ou devolve a ainda pendente) pelo MESMO `propor` da F4.1. Só o presidente autoriza: para os outros,
   * a recusa diz isso (o presidente já recebe a proposta junto do aviso). Nada executa aqui.
   */
  private async proporProcedimento(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (e.nivel !== 'presidente') return recusa('Só o presidente autoriza um procedimento do Mister. Ele recebe a proposta junto do aviso.');
    if (!this.propostas) return recusa('Não consigo propor agora.');
    const procedimento = String(en.procedimento ?? '');
    if (!(PROCEDIMENTOS_QUE_A_IA_PROPOE as readonly string[]).includes(procedimento)) return recusa('Esse procedimento não está no catálogo.');
    const lojas = loja.atual ? [loja.atual] : e.lojas.map((l) => l.id);
    if (!lojas.length && !e.lojaUnica) return recusa(SEM_PERMISSAO);
    if (procedimento === 'cancelar_pedido') return this.proporCancelamento(e, en, e.lojaUnica && !loja.atual ? null : lojas);
    if (!lojas.length) return recusa(SEM_PERMISSAO);
    const avisos = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo
          from mister_aviso
         where tenant_id = ${e.tenantId}::uuid and situacao = 'aberto'
           and (unidade_id is null or unidade_id in (${sql.join(
             lojas.map((l) => sql`${l}::uuid`),
             sql`, `,
           )}))
         order by aberto_em desc
         limit 50`),
    ) as Array<{ id: string; tenantId: string; unidadeId: string | null; tipo: string; chave: string; titulo: string }>;
    const alvo = avisos.find((a) => propostaDoAviso(a)?.procedimento === procedimento);
    if (!alvo) return { ok: true, dados: { proposta: null, motivo: 'Não há aviso aberto que este procedimento resolva nesta loja.' } };
    const p = await this.propostas.propor(alvo);
    if (!p)
      return {
        ok: true,
        dados: { proposta: null, aviso: alvo.titulo, motivo: 'A proposta desse aviso já foi respondida (autorizada ou recusada); o andamento sai no próprio aviso.' },
      };
    // F4.4: o aviso da impressora pode virar a via de teste ou o reinício do serviço — "oQue" diz qual, para a IA contar.
    return { ok: true, dados: { proposta: 'vai em seguida, com os botões Autorizar e Não agora', aviso: alvo.titulo, oQue: PROCEDIMENTOS[p.procedimento]?.nome ?? null }, proposta: p };
  }

  /**
   * F4.2b: a proposta de cancelar o pedido que a pessoa disse. O servidor acha o pedido ABERTO (nem cancelado nem
   * concluído) das últimas 24 horas, pelo número do dia ("#284") ou pelo número do canal, na loja da conversa (ou sem
   * loja, V4); `lojas` null = a empresa tem uma loja só. Nenhum ou mais de um: a frase para pedir o número como no painel.
   * A proposta (de PIN) vai depois da resposta, com o link — a IA não vê o pedido além do nome do quadro.
   */
  private async proporCancelamento(e: EscopoDoMister, en: Record<string, unknown>, lojas: string[] | null): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'delivery')) return recusa(SEM_PERMISSAO);
    const dito = String(en.pedido ?? '').trim().replace(/^#/, '');
    if (!/^[A-Za-z0-9-]{1,40}$/.test(dito)) return recusa('Diga o número do pedido como aparece no painel do Delivery.');
    // Na ordem do dono (22/12/2026, `common/pedido-pelo-numero.ts`): a numeração do Regem; sem nada dela, o código de outra plataforma.
    const { linhas: achados } = await procurarPeloNumero(numeroProcurado(dito), colunasDoApelido('pe'), async (onde) =>
      linhas(
        await this.db.execute(sql`
          select pe.id::text as id, pe.unidade_id::text as "unidadeId", pe.canal, pe.numero, pe.display_id as "displayId"
            from pedido_externo pe
           where pe.tenant_id = ${e.tenantId}::uuid
             ${lojas ? sql`and (pe.unidade_id is null or pe.unidade_id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)}))` : sql``}
             and pe.status not in ('cancelado', 'concluido')
             and pe.criado_em > now() - interval '24 hours'
             and ${onde}
           order by pe.criado_em desc
           limit 6`),
      ),
    );
    if (!achados.length) return { ok: true, dados: { proposta: null, motivo: 'Não achei pedido aberto com esse número nas últimas 24 horas nesta loja.' } };
    if (achados.length > 1) return { ok: true, dados: { proposta: null, motivo: 'Achei mais de um pedido aberto com esse número.', pedidos: achados.map(pedidoComoNoQuadro) } };
    if (!this.propostas) return recusa('Não consigo propor agora.');
    const ped = await this.propostas.lerPedido(e.tenantId, achados[0].id);
    if (!ped) return { ok: true, dados: { proposta: null, motivo: 'Não achei pedido aberto com esse número nas últimas 24 horas nesta loja.' } };
    const p = await this.propostas.proporCancelamento({ tenantId: e.tenantId, unidadeId: achados[0].unidadeId ?? null, pedidoId: ped.id }, ped);
    if (!p)
      return {
        ok: true,
        dados: { proposta: null, pedido: ped.nome, motivo: 'O cancelamento desse pedido já foi autorizado e está em andamento; o resultado chega na conversa.' },
      };
    return { ok: true, dados: { proposta: 'vai em seguida, com o link "Abrir no Regem", que pede o PIN', pedido: ped.nome }, proposta: p };
  }

  /** F4.2: a proposta de PIN sai com o link (um código novo a cada envio), para quem está na conversa. */
  async enviarLinkDaProposta(e: EscopoDoMister, p: PropostaPendente, telefone: string): Promise<boolean> {
    if (!this.propostas || p.nivel !== 'pin') return false;
    return !!(await this.propostas.enviarLink(p.id, e.colaboradorId, telefone, p.pergunta));
  }

  /**
   * Versão 6, M6d: com a sessão com PIN pendente, o link para confirmar (depois da resposta). Só quando a proposta da sessão
   * nasce ou renova agora — a pergunta seguinte, com o link ainda valendo, não manda outro. Devolve se mandou.
   */
  async linkDaSessao(e: EscopoDoMister, telefone: string): Promise<boolean> {
    if (!e.pinPendente || !e.horasDoPin || !this.propostas) return false;
    const s = await this.propostas.proporSessao(e.tenantId, e.colaboradorId, e.horasDoPin);
    if (!s?.nova) return false;
    return !!(await this.propostas.enviarLink(s.p.id, e.colaboradorId, telefone, s.p.pergunta));
  }

  /**
   * A conciliação (F3.5): o que não fecha entre a venda, o dinheiro e a nota fiscal (`mister-conciliacao.ts`). Cada
   * parte segue a permissão da tela onde o dado aparece: os pedidos (o Pix, o cancelado com a venda de pé, o concluído
   * sem pagamento) a do Delivery; as notas, a de Notas fiscais. Os valores, só para quem vê valores. A parte que não pôde
   * ser lida (a tabela do estorno só existe na nuvem) diz "não li" — nunca vira zero.
   */
  private async conciliacao(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const verPedidos = this.pode(e, 'delivery');
    const verNotas = this.pode(e, 'fiscal');
    if (!verPedidos && !verNotas) return recusa(SEM_PERMISSAO);
    const p = periodoDaFerramenta(en, hojeISO(), 'hoje');
    if ('erro' in p) return recusa(p.erro);
    const escopo = { tenantId: e.tenantId, unidade: loja.atual, ini: `${p.de} 00:00:00`, fim: `${p.ate} 23:59:59` };
    const dinheiro = (v: unknown) => (e.verValores ? reais(v) : null);
    const comoPedido = (x: any) => (x?.canal || x?.numero || x?.displayId ? pedidoComoNoQuadro(x) : null);
    const ler = async <T,>(f: () => Promise<T>, mostrar: (r: T) => Record<string, unknown>): Promise<Record<string, unknown>> => {
      try {
        return mostrar(await f());
      } catch (err: any) {
        this.logger.warn(`conciliação: uma parte não foi lida — ${String(err?.message ?? err).slice(0, 200)}`);
        return { erro: 'Não consegui ler esta parte agora.' };
      }
    };
    const exemplosDePedido = (lista: any[]) =>
      lista.map((x) => ({ comoAparece: comoPedido(x), quando: String(x.quando ?? ''), valor: dinheiro(x.valor), ...(x.forma ? { forma: String(x.forma).slice(0, 40) } : {}) }));
    const ambiente = (a: unknown) => (String(a) === '1' ? 'produção' : 'homologação (teste)');
    const dados: Record<string, unknown> = { loja: loja.nome, periodo: p.rotulo, ...(e.verValores ? {} : { aviso: SEM_VALORES }) };

    if (verPedidos) {
      dados.pixPagoEmPedidoCanceladoSemEstorno = await ler(
        () => pixSemEstorno(this.db, escopo),
        (r) => ({
          quantos: r.quantos,
          valor: dinheiro(r.valor),
          casos: r.exemplos.map((x) => ({
            comoAparece: comoPedido(x),
            canceladoEm: String(x.quando ?? ''),
            valor: dinheiro(x.valor),
            situacao: SITUACAO_DO_ESTORNO[String(x.situacao)] ?? String(x.situacao),
            ...(x.protocolo ? { protocoloDaDevolucao: String(x.protocolo).slice(0, 64) } : {}),
          })),
          ...(r.adicionaisQueFalharam ? { pixDeItemPostoDepoisQueFalhou: r.adicionaisQueFalharam, valorDesses: dinheiro(r.valorDosAdicionais) } : {}),
          ...(r.adicionaisAConfirmar ? { pixDeItemPostoDepoisAConfirmar: r.adicionaisAConfirmar, valorDosAConfirmar: dinheiro(r.valorDosAConfirmar) } : {}),
          ...(r.quantos || r.adicionaisQueFalharam ? { oQueFazer: 'Devolva o valor ao cliente pelo app do gateway (o Atendimento tem um caso urgente para cada estorno que falhou).' } : {}),
          // FIN-R5-04 (rodada 6): o estorno sem resposta do gateway pode já ter saído — a orientação muda.
          ...(r.adicionaisAConfirmar || r.exemplos.some((x: any) => x.situacao === 'estorno_a_confirmar')
            ? { antesDeDevolver: 'Os estornos "a confirmar" podem já ter saído: confira no app do gateway se a devolução aparece ANTES de devolver à mão — se aparece, não devolva de novo.' }
            : {}),
        }),
      );
      dados.pedidoCanceladoComAVendaDePe = await ler(
        () => canceladoComVendaDePe(this.db, escopo),
        (r) => ({ quantos: r.quantos, valor: dinheiro(r.valor), casos: exemplosDePedido(r.exemplos) }),
      );
      dados.pedidoConcluidoSemPagamentoRegistrado = await ler(
        () => concluidoSemPagamento(this.db, escopo),
        (r) => ({
          quantos: r.quantos,
          valor: dinheiro(r.valor),
          porCanal: Object.fromEntries(Object.entries(r.porCanal).map(([c, n]) => [CANAL_NA_TELA[c] ?? c, n])),
          casos: exemplosDePedido(r.exemplos),
          ...(r.quantos
            ? { comoLer: 'O recebimento não foi registrado no caixa do Regem (em geral o pago na entrega que não passou por "FINALIZAR"). O dinheiro pode ter sido recebido fora do Regem: não diga que o cliente não pagou.' }
            : {}),
        }),
      );
    } else {
      dados.pixPagoEmPedidoCanceladoSemEstorno = { aviso: SEM_PERMISSAO };
      dados.pedidoCanceladoComAVendaDePe = { aviso: SEM_PERMISSAO };
      dados.pedidoConcluidoSemPagamentoRegistrado = { aviso: SEM_PERMISSAO };
    }

    if (verNotas) {
      dados.vendaDesfeitaComNotaAutorizada = await ler(
        () => vendaDesfeitaComNota(this.db, escopo),
        (r) => ({
          quantos: r.quantos,
          valor: dinheiro(r.valor),
          casos: r.exemplos.map((x) => ({ nota: `nº ${x.notaNumero} (série ${x.notaSerie})`, ambiente: ambiente(x.ambiente), pedido: comoPedido(x), desfeitaEm: String(x.quando ?? ''), valor: dinheiro(x.valor) })),
          ...(r.quantos ? { oQueFazer: 'Cancele a nota em Notas fiscais (o prazo do cancelamento é curto) ou fale com o contador.' } : {}),
        }),
      );
      dados.vendaComNotaComProblema = await ler(
        () => vendaComNotaComProblema(this.db, escopo),
        (r) => ({
          quantos: r.quantos,
          valor: dinheiro(r.valor),
          casos: r.exemplos.map((x) => ({
            nota: x.notaNumero ? `nº ${x.notaNumero} (série ${x.notaSerie})` : null,
            situacao: SITUACAO_DA_NOTA[String(x.situacaoDaNota)] ?? String(x.situacaoDaNota),
            motivoDaSefaz: x.motivo ? String(x.motivo) : null,
            ambiente: ambiente(x.ambiente),
            pedido: comoPedido(x),
            vendaEm: String(x.quando ?? ''),
            valor: dinheiro(x.valor),
          })),
        }),
      );
    } else {
      dados.vendaDesfeitaComNotaAutorizada = { aviso: SEM_PERMISSAO };
      dados.vendaComNotaComProblema = { aviso: SEM_PERMISSAO };
    }
    return { ok: true, dados };
  }

  /**
   * O que vence ou está desatualizado (F3, vigilância de dependências — parte 1, as da loja; `mister-vencimentos.ts`):
   *  • o certificado digital da nota, cada um cadastrado (o da loja e o da empresa), MESMO com a nota desligada — o aviso
   *    só olha onde ela está ligada; aqui a pessoa pergunta. Permissão da nota fiscal (`fiscal` ou `fiscal_config`).
   *  • a tabela do IBPT do estado da loja: qual vale hoje (a da Configuração fiscal — `IbptService.situacaoDaLoja`) e a
   *    situação da tabela da DMS pela régua do verificador da distribuição (`statusIbpt`). Mesma permissão.
   *  • o servidor da loja: a licença (a MESMA regra da renovação, ERR-466) e a versão instalada × a que esta loja já
   *    poderia ter (`LicencaService.vencimentoDoServidor`). Só o presidente, como a situação do servidor.
   *  • o acesso do Instagram (presidente e gerente, como a tela).
   * Nada de segredo: só datas e situação. A parte que não pôde ser lida diz "não li" — nunca vira "em dia".
   */
  private async contasAPagarEReceber(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    // Versão 6, M6j lote 4: só leitura, com a permissão das rotas de `financeiro/titulos` e o filtro de loja delas. A
    // conta a receber vai só em totais: a descrição dela pode trazer o nome de um cliente, que não vai à IA.
    if (!this.pode(e, 'financeiro')) return recusa(SEM_PERMISSAO);
    const hoje = hojeISO();
    const em7 = somarDias(hoje, 7);
    const fim = ultimoDoMes(hoje);
    const depoisDe = fim > em7 ? fim : em7;
    const busca = (typeof en.busca === 'string' ? en.busca : '').replace(/[%_\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const padrao = `%${busca}%`;
    const filtro = busca ? sql`and t.tipo = 'pagar' and (t.descricao ilike ${padrao} or f.nome ilike ${padrao})` : sql``;
    const faixas: Array<[string, ReturnType<typeof sql>]> = [
      ['vencidas', sql`t.vencimento < ${hoje}::date`],
      ['venceHoje', sql`t.vencimento = ${hoje}::date`],
      ['proximos7Dias', sql`t.vencimento > ${hoje}::date and t.vencimento <= ${em7}::date`],
      ['restoDoMes', sql`t.vencimento > ${em7}::date and t.vencimento <= ${fim}::date`],
      ['depois', sql`t.vencimento > ${depoisDe}::date`],
      ['semData', sql`t.vencimento is null`],
      // Não é mais uma faixa: junta as vencidas e as que vencem até o fim do mês ("quanto devo neste mês").
      ['ateOFimDoMes', sql`t.vencimento <= ${fim}::date`],
    ];
    // O SALDO em aberto, não o valor cheio (rodada 6 da auditoria do Financeiro): depois de baixar R$ 400 de um boleto de
    // R$ 1.284,90, a tela mostrava R$ 884,90 e o Mister ainda R$ 1.284,90. A mesma regra do Financeiro (`common/saldo-do-titulo`);
    // a conta já coberta pelas baixas (saldo ≤ 0) não entra.
    const colunas = sql.join(
      faixas.map(([k, c]) => sql`count(*) filter (where ${c})::int as ${sql.raw(`"n_${k}"`)}, coalesce(sum(${SALDO_DEVIDO}) filter (where ${c}), 0) as ${sql.raw(`"v_${k}"`)}`),
      sql`, `,
    );
    const de = sql`
      from titulo_financeiro t
      left join fornecedor f on f.id = t.fornecedor_id and f.tenant_id = t.tenant_id
      where t.tenant_id = ${e.tenantId} and t.status = 'aberto' and ${SALDO_DO_TITULO} > 0 ${sqlUnidade('t.unidade_id', loja.atual)} ${filtro}`;
    const totais = linhas(await this.db.execute(sql`select t.tipo, count(*)::int as n, coalesce(sum(${SALDO_DEVIDO}), 0) as v, ${colunas} ${de} and t.tipo in ('pagar', 'receber') group by t.tipo`));
    // O código do boleto lançado por foto (o documento do Mister que virou esta conta): a linha digitável e o Pix copia e cola
    // lidos e conferidos na foto — para a pessoa pedir "me manda o código do boleto da JFC" e pagar.
    const proximas = linhas(
      await this.db.execute(sql`
        select t.descricao, f.nome as fornecedor, ${SALDO_DEVIDO} as valor, t.valor as "valorDaConta", t.vencimento::text as vencimento, t.foto_ref is not null as "temFoto",
               (select d.linha_digitavel from mister_documento d where d.titulo_id = t.id and d.tenant_id = t.tenant_id order by d.criado_em desc limit 1) as "linhaDigitavel",
               (select d.dados ->> 'pix' from mister_documento d where d.titulo_id = t.id and d.tenant_id = t.tenant_id order by d.criado_em desc limit 1) as pix
        ${de} and t.tipo = 'pagar'
        order by t.vencimento asc nulls last, t.created_at desc, t.id
        limit 12`),
    );
    const dinheiro = (v: unknown) => (e.verValores ? reais(v) : null);
    const doTipo = (tipo: string) => {
      const l = totais.find((x) => x.tipo === tipo);
      const faixa = (k: string) => ({ quantas: inteiro(l?.[`n_${k}`]), valor: dinheiro(l?.[`v_${k}`] ?? 0) });
      return { quantas: inteiro(l?.n), valor: dinheiro(l?.v ?? 0), ...Object.fromEntries(faixas.map(([k]) => [k, faixa(k)])) };
    };
    const situacao = (v: string | null) => (!v ? 'sem data' : v < hoje ? 'vencida' : v === hoje ? 'vence hoje' : 'a vencer');
    const aPagar = doTipo('pagar');
    // C3: o que está segurado, o que falta conferir e o que não chegou. Se essa parte falhar, a consulta responde sem ela.
    const conferencia = this.contas
      ? await this.contas.resumo(e, loja.atual, busca).catch((err: any) => {
          this.logger.warn(`a conferência das contas não entrou na consulta: ${err?.code ?? err?.cause?.code ?? err?.name ?? 'erro'}`);
          return { erro: 'Não li agora o que está segurado nem o que falta conferir: veja em Financeiro › Contas a pagar.' };
        })
      : null;
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        hoje: diaMes(hoje),
        ...(busca ? { busca } : {}),
        aPagar,
        // A lista é das mais próximas: com mais contas, os totais de cada faixa é que valem (a IA não soma a lista).
        ...(aPagar.quantas > proximas.length ? { observacao: `A lista traz as ${proximas.length} mais próximas de ${aPagar.quantas} contas a pagar: para somar, use os totais de cada faixa.` } : {}),
        ...(busca ? {} : { aReceber: doTipo('receber') }),
        proximasAPagar: proximas.map((p) => ({
          descricao: String(p.descricao ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
          fornecedor: p.fornecedor ? String(p.fornecedor).slice(0, 60) : null,
          // O que falta pagar; com baixa parcial, o valor cheio da conta ao lado (a origem do número — V105/V132).
          valor: dinheiro(p.valor),
          ...(Math.round(Number(p.valor) * 100) !== Math.round(Number(p.valorDaConta) * 100)
            ? { valorDaConta: dinheiro(p.valorDaConta), jaPago: dinheiro(Number(p.valorDaConta) - Number(p.valor)) }
            : {}),
          vencimento: p.vencimento ? diaMes(String(p.vencimento)) : null,
          situacao: situacao(p.vencimento ? String(p.vencimento) : null),
          // O código para pagar: só com os valores liberados (o mesmo de quem vê a conta na tela).
          ...(e.verValores && p.linhaDigitavel ? { linhaDigitavel: String(p.linhaDigitavel).slice(0, 60) } : {}),
          ...(e.verValores && p.pix ? { pixCopiaECola: String(p.pix).slice(0, 512), pixPara: recebedorDoPix(p.pix) } : {}),
          ...(p.temFoto ? { fotoGuardada: true } : {}),
        })),
        ...(conferencia ? { conferencia } : {}),
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
      },
    };
  }

  private async faltasEHoras(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    // Versão 6, M6j lote 5: só leitura, pelos MESMOS serviços da tela (o relatório de faltas e o espelho do ponto), com a
    // loja em uso. O motivo da falta, a justificativa e o atestado NÃO saem daqui: são dado de saúde ou da vida da pessoa.
    const verEscala = this.pode(e, 'escalas');
    const verPonto = this.pode(e, 'ponto_gerencial');
    if (!verEscala && !verPonto) return recusa(SEM_PERMISSAO);
    const p = periodoDaFerramenta(en, hojeISO(), 'este_mes');
    if ('erro' in p) return recusa(p.erro);
    const dito = (typeof en.pessoa === 'string' ? en.pessoa : '').replace(/[%_\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const dados: Record<string, unknown> = { loja: loja.nome, periodo: p.rotulo };
    const lerFaltas = async () => (await this.escala.faltas(e.tenantId, p.de, p.ate, loja.atual)) as { faltas: any[]; resumo: any[] };
    const diasDe = (faltas: any[], id: unknown) => faltas.filter((f) => f.colaboradorId === id).map((f) => diaDaLinha(f.data));

    if (!dito) {
      if (!verEscala) return recusa(SEM_PERMISSAO);
      const r = await lerFaltas();
      const pessoas = r.resumo.filter((x) => x.colaboradorId);
      dados.totalDeFaltas = r.faltas.length;
      dados.justificadas = pessoas.reduce((s, x) => s + inteiro(x.justificadas), 0);
      dados.injustificadas = pessoas.reduce((s, x) => s + inteiro(x.injustificadas), 0);
      dados.pessoas = pessoas.slice(0, 20).map((x) => ({
        nome: String(x.nome ?? ''),
        justificadas: inteiro(x.justificadas),
        injustificadas: inteiro(x.injustificadas),
        dias: diasDe(r.faltas, x.colaboradorId).slice(0, 10),
      }));
      if (pessoas.length > 20) dados.observacao = `Lista com 20 de ${pessoas.length} pessoas.`;
      return { ok: true, dados };
    }

    const achados = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome from colaborador c
         where c.tenant_id = ${e.tenantId}::uuid and c.deleted_at is null
           ${loja.atual ? sql`and (c.unidade_id is null or c.unidade_id = ${loja.atual}::uuid)` : sql``}
           and c.nome ilike ${`%${dito}%`}
         order by c.nome
         limit 6`),
    );
    if (!achados.length) return recusa(`Não achei ninguém com o nome "${dito}" nesta loja.`);
    if (achados.length > 1) return recusa(`Tem mais de uma pessoa com esse nome: ${achados.map((a) => String(a.nome)).join(', ')}. Pergunte qual.`);
    const pessoa = achados[0];
    dados.pessoa = String(pessoa.nome);
    if (verEscala) {
      const r = await lerFaltas();
      const dela = r.faltas.filter((f) => f.colaboradorId === pessoa.id);
      dados.faltas = {
        justificadas: dela.filter((f) => f.presenca === 'falta_justificada').length,
        injustificadas: dela.filter((f) => f.presenca === 'falta_injustificada').length,
        dias: diasDe(r.faltas, pessoa.id).slice(0, 15),
      };
    } else dados.faltas = { aviso: SEM_PERMISSAO };
    if (verPonto) {
      const m: any = await this.ponto.espelho(e.tenantId, pessoa.id, p.de, p.ate, loja.atual);
      const somar = (k: string) => (m.dias as any[]).reduce((s, d) => s + inteiro(d[k]), 0);
      const saldo = inteiro(m.saldoMin);
      dados.horas = {
        trabalhado: duracao(somar('trabalhadoMin')),
        abonos: duracao(somar('abonoMin')),
        previsto: duracao(m.totalEsperadoMin),
        extra: duracao(m.totalExtraMin),
        noturno: duracao(m.totalNoturnoMin),
        saldo: `${saldo < 0 ? '-' : '+'}${duracao(Math.abs(saldo))}`,
        diasComPonto: (m.dias as any[]).filter((d) => inteiro(d.trabalhadoMin) > 0).length,
        observacao: 'Prévia gerencial: a conta oficial é a do fechamento do ponto.',
      };
    } else dados.horas = { aviso: SEM_PERMISSAO };
    return { ok: true, dados };
  }

  private async clientesEmNumeros(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    // Versão 6, M6j lote 6: só os NÚMEROS somados, pelo MESMO resumo de Delivery › Clientes (a permissão e o módulo da
    // rota). Nome, telefone e endereço de cliente nunca passam por aqui.
    if (!this.pode(e, 'delivery')) return recusa(SEM_PERMISSAO);
    if (!this.perfisDeClientes) return recusa('Não consegui ler este dado agora.');
    if (!(await this.modulos.ativo(e.tenantId, loja.atual, MODULO_PERFIL)))
      return { ok: true, dados: { ligado: false, mensagem: 'O perfil de clientes não está ligado nesta empresa: ainda não há os grupos de clientes para contar.' } };
    const r: any = await this.perfisDeClientes.resumo(e.tenantId);
    const quando = r?.ultimaVolta?.rodou_em ? new Date(r.ultimaVolta.rodou_em) : null;
    return {
      ok: true,
      dados: {
        ligado: true,
        abrangencia: 'a empresa inteira',
        total: inteiro(r?.total),
        grupos: GRUPOS_DE_CLIENTES.map(([k, grupo]) => ({ grupo, clientes: inteiro(r?.segmentos?.[k]) })),
        olharamENaoPediram: inteiro(r?.olharam),
        atualizadoEm: quando && !Number.isNaN(quando.getTime())
          ? quando.toLocaleString('pt-BR', { timeZone: FUSO_OPERACAO, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
          : null,
      },
    };
  }

  private async vencimentosEVersoes(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const verFiscal = this.pode(e, 'fiscal') || this.pode(e, 'fiscal_config');
    const verServidor = e.nivel === 'presidente';
    const verInstagram = e.nivel === 'presidente' || e.nivel === 'gerente';
    if (!verFiscal && !verServidor && !verInstagram) return recusa(SEM_PERMISSAO);
    const agora = new Date();
    const dados: Record<string, unknown> = { loja: loja.nome, lidoAs: horaAgora() };
    const atencao: string[] = [];
    const juntar = (p: ParteDoVencimento | null) => {
      if (p?.atencao) atencao.push(p.atencao);
      return p?.dados;
    };

    if (verFiscal) {
      const ligadas = linhas(
        await this.db.execute(sql`
          select coalesce(bool_or(ativo), false) as ligada from fiscal_config
           where tenant_id = ${e.tenantId}::uuid ${sqlUnidadeOuRede('unidade_id', loja.atual)}`),
      );
      const notaLigada = ligadas[0]?.ligada === true;
      // 1) Cada certificado: o da loja (ou da empresa toda) com o ajuste da nota que vale para ele (o da loja, senão o da
      //    empresa — a mesma régua do fiscal).
      const certificados = linhas(
        await this.db.execute(sql`
          select u.nome as loja, c.cert_valido_ate as "validoAte", cfg.ativo as ligada, cfg.ambiente
            from fiscal_credencial c
            left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
            left join lateral (
              select f.ativo, f.ambiente from fiscal_config f
               where f.tenant_id = c.tenant_id and (f.unidade_id is not distinct from c.unidade_id or f.unidade_id is null)
               order by (f.unidade_id is null) limit 1) cfg on true
           where c.tenant_id = ${e.tenantId}::uuid and c.cert_valido_ate is not null ${sqlUnidadeOuRede('c.unidade_id', loja.atual)}
           order by (c.unidade_id is null) desc, u.nome
           limit 10`),
      );
      dados.certificadoDigital = certificados.length
        ? certificados.map((c) => juntar(certificadoParaOMister({ loja: c.loja ?? null, validoAte: c.validoAte, ligada: c.ligada === true, ambiente: c.ambiente }, agora)))
        : { cadastrado: false, observacao: 'Nenhum certificado digital cadastrado (ele só faz falta para emitir a nota fiscal).' };

      // 2) A tabela do IBPT do estado da loja.
      if (!this.ibpt) dados.tabelaDoIbpt = { aviso: 'Não consegui ler a tabela do IBPT agora.' };
      else {
        try {
          const s: any = await this.ibpt.situacaoDaLoja(e.tenantId, loja.atual);
          const uf = s?.uf ? String(s.uf).toUpperCase() : null;
          let daDms: any = null;
          let ultimaAte: string | null = null;
          if (uf) {
            [daDms] = await statusIbpt(this.db, hojeNaUf(uf), [uf]);
            const [u] = linhas(
              await this.db.execute(sql`
                select max(vigencia_fim)::text as ate from ibpt_versao
                 where upper(uf) = ${uf} and (tenant_id is null or tenant_id = ${e.tenantId}::uuid)`),
            );
            ultimaAte = u?.ate ?? null;
          }
          dados.tabelaDoIbpt = juntar(
            ibptParaOMister({
              uf,
              emUso: s?.emUso === 'propria' || s?.emUso === 'regem' ? s.emUso : null,
              propriaAte: s?.tabelaPropria?.vigenciaFim ?? null,
              regemAte: s?.tabelaRegem?.vigenciaFim ?? null,
              situacaoDaDms: daDms?.situacao ?? null,
              diasParaVencerDaDms: daDms?.diasParaVencer ?? null,
              ultimaAte,
              notaLigada,
            }),
          );
        } catch (err: any) {
          this.logger.warn(`a tabela do IBPT não foi lida: ${String(err?.message ?? err).slice(0, 200)}`);
          dados.tabelaDoIbpt = { aviso: 'Não consegui ler a tabela do IBPT agora.' };
        }
      }
    } else {
      dados.certificadoDigital = { aviso: SEM_PERMISSAO };
      dados.tabelaDoIbpt = { aviso: SEM_PERMISSAO };
    }

    // 3) O servidor da loja: a licença e a versão (só o presidente).
    if (verServidor) {
      const partes = servidorParaOMister((await this.licenca.vencimentoDoServidor(e.tenantId)) as ServidorLido, agora);
      dados.servidorDaLoja = Object.assign({}, ...partes.map((p) => juntar(p)));
      if (!e.lojaUnica) (dados.servidorDaLoja as Record<string, unknown>).observacaoDaRede = 'A empresa tem mais de uma loja: esta é a licença da empresa e a versão do servidor que falou por último.';
    } else dados.servidorDaLoja = { aviso: 'A licença e a versão do servidor são mostradas só ao presidente.' };

    // 4) O Instagram da loja (só com a conta conectada).
    if (verInstagram) {
      try {
        const [c] = linhas(
          await this.db.execute(sql`
            select usuario, token_vence_em as "venceEm", erro from instagram_conta where tenant_id = ${e.tenantId}::uuid limit 1`),
        );
        const ig = instagramParaOMister(c ? { usuario: c.usuario ?? null, venceEm: c.venceEm ?? null, erro: c.erro ?? null } : null, agora);
        if (ig) dados.instagram = juntar(ig);
      } catch (err: any) {
        if (!semTabela(err)) throw err;
      }
    }

    // 5) Os papéis da loja em Vencimentos (fase V2): a lista da tela, pela régua do VD-2 (o gerente sem os reservados).
    if (this.papeis) {
      try {
        const p = await this.papeis(e, loja);
        if (p) {
          dados.papeisDaLoja = p.dados;
          atencao.push(...p.atencao);
        }
      } catch (err: any) {
        if (!semTabela(err)) this.logger.warn(`os papéis de Vencimentos não foram lidos: ${String(err?.message ?? err).slice(0, 200)}`);
        dados.papeisDaLoja = { aviso: 'Não consegui ler os papéis de Vencimentos agora.' };
      }
    }

    dados.pedeAtencao = atencao.length ? atencao : 'Nada vencido nem para vencer logo, e o servidor está na versão que a loja pode ter.';
    return { ok: true, dados };
  }

  /**
   * O guia de uso (F2.5): as seções do guia da distribuição que respondem ao assunto, com o caminho do menu, quem abre e
   * se ESTA pessoa abre (a mesma régua do menu: o presidente abre tudo; o gerente, pela permissão do perfil — a tela só do
   * presidente, nunca). Não lê banco: o guia é igual para toda empresa. Sem nada que responda, devolve os assuntos que o
   * guia tem, para o Mister dizer o que sabe explicar.
   */
  private async comoUsarORegem(e: EscopoDoMister, entrada: unknown): Promise<ResultadoDaFerramenta> {
    const en = (entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
    const assunto = typeof en.assunto === 'string' ? en.assunto.trim().slice(0, 200) : '';
    if (!assunto) return recusa('Diga o assunto: o que a pessoa quer fazer ou achar no Regem.');
    const guia = guiaDeUso();
    const achadas = buscarNoGuia(assunto, guia);
    if (!achadas.length) {
      return { ok: true, dados: { encontrado: false, assunto, assuntosDoGuia: guia.map((s) => s.titulo) } };
    }
    const abre = (s: SecaoDoGuia): boolean => this.abreATela(e, s);
    // M3d: a imagem da tela (o primeiro assunto que tem e que a pessoa abre) vai antes do texto, pelo endereço público.
    const comImagem = achadas.find((s) => s.imagem && abre(s));
    return {
      ok: true,
      ...(comImagem ? { imagens: [{ url: `${enderecoDoApp()}/como-faco/${comImagem.id}.png`, legenda: comImagem.titulo }] } : {}),
      dados: {
        encontrado: true,
        assunto,
        ...(comImagem
          ? {
              imagem: `A imagem da tela vai junto da sua resposta, com os lugares numerados: ${comImagem.imagem!.map((m, i) => `${i + 1} = ${m}`).join('; ')}. Cite os números nos passos.`,
            }
          : {}),
        secoes: achadas.map((s) => ({
          assunto: s.titulo,
          ondeFica: s.caminho.join(' › '),
          quemAbre: quemAbre(s),
          estaPessoaAbre: abre(s),
          passos: s.passos,
          ...(s.notas?.length ? { observacoes: s.notas } : {}),
          ...(s.veja?.length
            ? {
                vejaTambem: s.veja
                  .map((id) => guia.find((x) => x.id === id))
                  .filter((x): x is SecaoDoGuia => !!x)
                  .map((x) => ({ assunto: x.titulo, ondeFica: x.caminho.join(' › ') })),
              }
            : {}),
        })),
      },
    };
  }

  /** A régua do menu: o presidente abre tudo; o gerente, pela permissão do perfil — a tela só do presidente, nunca. */
  private abreATela(e: EscopoDoMister, s: SecaoDoGuia): boolean {
    if (e.nivel === 'presidente') return true;
    if (s.soPresidente) return false;
    return s.perm ? this.pode(e, s.perm) : true;
  }

  /**
   * `abrir_no_regem`: o link da tela (pelo guia, se esta pessoa abre) ou da matéria (pelo id, das cópias do boletim dos
   * últimos 30 dias). Nasce desligado (`MISTER_LINKS=1`); a notícia também pede a consulta das notícias ligada.
   */
  private async abrirNoRegem(e: EscopoDoMister, entrada: unknown): Promise<ResultadoDaFerramenta> {
    if (!linksNoMister()) return recusa('Esta função ainda não está ligada no Regem.');
    const en = (entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
    const pedido = pedidoDoLink(en);
    if ('erro' in pedido) return recusa(pedido.erro);
    const veNoticias = noticiasNoMister() && this.pode(e, 'noticias_ramo');
    const hoje = hojeISO();
    const copias = pedido.noticias.length && veNoticias ? await boletinsDaEmpresa(this.db, e.tenantId, somarDias(hoje, 1 - DIAS_DAS_NOTICIAS_MAX), hoje) : null;
    return montarLinks(pedido, { abre: (s) => this.abreATela(e, s), veNoticias }, enderecoDoApp(), copias);
  }

  // ───────────────────────────── cada ferramenta ─────────────────────────────

  /**
   * Os canais de venda e as integrações AGORA (F3, a vigilância das integrações). Cada pedaço vem da regra da sua tela: a
   * pausa do "Pausar" do Delivery (`PausaDoCanalService.estado`), o login da 99 (`Food99Service.status`), o WhatsApp da
   * loja (`WhatsappProvedorService.estado` e, no Evolution, a conexão de agora por `WhatsappService.status`) e a nota
   * fiscal (o ajuste, o certificado pela conta da tela — `diasParaVencer`, aviso com 60 dias — e as notas das últimas 24
   * horas). O último pedido de cada canal sai do próprio pedido. Fica de fora a fila de avisos a outros sistemas
   * (`aviso_integracao`): ela não sincroniza, e a nuvem não veria as falhas que saíram do servidor da loja (V37).
   */
  private async canaisEIntegracoes(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const verCanais = this.pode(e, 'delivery');
    const verFiscal = this.pode(e, 'fiscal');
    if (!verCanais && !verFiscal) return recusa(SEM_PERMISSAO);
    const dados: Record<string, unknown> = { loja: loja.nome, lidoAs: horaAgora() };
    if (verCanais) {
      // Sem loja escolhida numa empresa de várias: cada loja com os seus canais (a pausa e o pedido são de uma loja).
      const lojas: { id: string | null; nome: string }[] =
        loja.atual || e.lojaUnica ? [{ id: loja.atual, nome: loja.nome }] : e.lojas.slice(0, MAX_LOJAS_NOS_CANAIS).map((l) => ({ id: l.id, nome: l.nome }));
      const porLoja: Record<string, unknown>[] = [];
      for (const l of lojas) porLoja.push({ loja: l.nome, ...(await this.canaisDaLoja(e, l.id)) });
      if (porLoja.length === 1) {
        dados.canais = porLoja[0].canais;
        if (porLoja[0].outrosCanais) dados.outrosCanais = porLoja[0].outrosCanais;
      } else dados.porLoja = porLoja;
      const da99 = await this.loginDa99(e);
      if (da99) dados.loginDa99 = da99;
      dados.whatsappDaLoja = await this.whatsappDaLoja(e);
    } else dados.canais = { aviso: SEM_PERMISSAO };
    dados.notaFiscal = verFiscal ? await this.notaFiscal(e, loja.atual) : { aviso: SEM_PERMISSAO };
    return { ok: true, dados };
  }

  /**
   * A conferência do cardápio com o iFood e a 99 (F3, parte 2): a ÚLTIMA leitura guardada pela tela "Conferir com os
   * apps", pela mesma conta dela (`ConferenciaService.resumoGuardado` — nunca lê o app daqui). A permissão é a da tela
   * (`loja`). É por loja: sem loja escolhida numa empresa de várias, pede a loja.
   */
  private async conferenciaDoCatalogo(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'loja')) return recusa(SEM_PERMISSAO);
    const lojaId = loja.atual ?? (e.lojaUnica ? (e.lojas[0]?.id ?? null) : null);
    if (!lojaId) return recusa(`A conferência do cardápio é por loja. As lojas são: ${e.lojas.map((l, n) => `${n + 1}. ${l.nome}`).join('; ')}.`);
    if (!this.conferencia) return recusa('Não consegui ler a conferência do cardápio agora.');
    const r = await this.conferencia.resumoGuardado(e.tenantId, lojaId);
    if (!r.ligada) return { ok: true, dados: { loja: loja.nome, ligada: false, observacao: 'A conferência do cardápio com os apps não está ligada nesta empresa.' } };
    if (!r.canais) return recusa('Não achei essa loja.');
    const app = (c: any, nome: string) => ({
      app: nome,
      ...(c.ligado ? {} : { ligado: false, motivo: c.motivo }),
      lidoEm: c.lidoEm ? dataHoraCurta(c.lidoEm) : null,
      ...(c.lidoEm ? {} : { observacao: 'Nunca foi lido pela tela "Conferir com os apps".' }),
      ...(c.ultimaLeituraFalhou ? { ultimaLeituraFalhou: true } : {}),
      ...(c.aResolver === null ? {} : { aResolver: c.aResolver, porSituacao: c.porSituacao }),
      ...(c.exemplos?.length
        ? {
            exemplos: c.exemplos.map((x: any) => ({
              tipo: x.tipo,
              nome: x.nome,
              codigoPdv: x.codigoPdv,
              situacao: SITUACAO_NA_CONFERENCIA[x.situacao] ?? x.situacao,
              ...(x.motivo && MOTIVO_NA_CONFERENCIA[x.motivo] ? { porque: MOTIVO_NA_CONFERENCIA[x.motivo] } : {}),
              ...(e.verValores ? { precoNoApp: x.precoNoApp, precoNoRegem: x.precoNoRegem } : {}),
            })),
          }
        : {}),
    });
    return {
      ok: true,
      dados: {
        loja: r.loja?.nome ?? loja.nome,
        apps: [app(r.canais.ifood, 'iFood'), app(r.canais['99food'], '99')],
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
      },
    };
  }

  /**
   * O Atendimento AGORA: a MESMA fila da tela (`AtendimentoService.fila` — a ordem prazo → urgente → espera, a situação de
   * cada caso, as contagens, a régua do perfil e os recados para o responsável, que só a gestão vê). Para a IA vão o
   * assunto, a situação, a espera, o prazo, o pedido e o primeiro nome de quem está com o caso — nunca o nome, o telefone
   * nem a mensagem do cliente: a pergunta de gestão não precisa deles (LGPD, o mínimo). A permissão é a da tela (`pedidos`).
   */
  private async atendimentoAgora(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'pedidos')) return recusa(SEM_PERMISSAO);
    if (!this.atendimento) return recusa('Não consegui ler o Atendimento agora.');
    const quem = { tenantId: e.tenantId, colaboradorId: e.colaboradorId, categoria: e.nivel, unidadeId: e.presa } as any;
    const f: any = await this.atendimento.fila(quem, loja.atual, { comRecados: true });
    const agora = Date.now();
    const todos: any[] = f?.casos ?? [];
    const c = f?.contagens ?? {};
    const casos = todos.slice(0, CASOS_DO_ATENDIMENTO).map((x) => {
      const prazo = x.prazoEm ? new Date(x.prazoEm) : null;
      const pedido = x.pedidoId || x.pedidoNaPlataforma ? pedidoComoNoQuadro({ canal: x.pedidoCanal, numero: null, displayId: x.pedidoNaPlataforma }) : x.pedidoNumero ? `pedido ${String(x.pedidoNumero).slice(0, 20)}` : null;
      return {
        assunto: ASSUNTO_DO_CASO[String(x.tipo)] ?? 'Atendimento',
        situacao: SITUACAO_DO_CASO[String(x.situacao)] ?? String(x.situacao ?? ''),
        ...(x.prioridade === 'urgente' ? { urgente: true } : {}),
        esperaHaMinutos: minutosDesde(x.criadoEm, agora),
        ...(prazo && !Number.isNaN(prazo.getTime()) ? { prazoAs: horaNoFuso(prazo), prazoEmMinutos: Math.round((prazo.getTime() - agora) / 60_000) } : {}),
        ...(pedido ? { pedido } : {}),
        ...(x.responsavelNome ? { comQuem: primeiroNome(String(x.responsavelNome)) } : {}),
      };
    });
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        lidoAs: horaAgora(),
        emAberto: inteiro(c.abertos),
        naFilaSemNinguem: inteiro(c.naFila),
        comPrazo: inteiro(c.comPrazo),
        aguardandoOCliente: inteiro(c.aguardando),
        resolvidosHoje: inteiro(c.resolvidosHoje),
        ...(inteiro(c.paraAbertura) ? { recadosParaAAbertura: inteiro(c.paraAbertura) } : {}),
        ...(inteiro(c.paraOResponsavel) ? { recadosParaOResponsavel: inteiro(c.paraOResponsavel) } : {}),
        casos,
        ...(todos.length > CASOS_DO_ATENDIMENTO ? { observacao: `Os ${CASOS_DO_ATENDIMENTO} primeiros de ${todos.length} na ordem da fila.` } : {}),
        ...(f?.equipe && f.equipe.atendendo === false ? { equipeForaDoHorario: true, ...(f.equipe.voltaTexto ? { equipeVolta: String(f.equipe.voltaTexto) } : {}) } : {}),
      },
    };
  }

  /** Os três canais da pausa numa loja (a pausa de agora e o último pedido) e os outros canais com pedido hoje. */
  private async canaisDaLoja(e: EscopoDoMister, unidadeId: string | null): Promise<Record<string, unknown>> {
    let estado: any = null;
    if (this.pausa) {
      try {
        estado = await this.pausa.estado(e.tenantId, unidadeId);
      } catch (err: any) {
        this.logger.warn(`a pausa dos canais não foi lida: ${String(err?.message ?? err).slice(0, 200)}`);
      }
    }
    const pedidos = linhas(
      await this.db.execute(sql`
        select coalesce(canal, 'outro') as canal,
               count(*) filter (where ${noPeriodo('criado_em', `${hojeISO()} 00:00:00`, `${hojeISO()} 23:59:59`)})::int as hoje,
               to_char(max(criado_em) at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as ultimo,
               floor(extract(epoch from (now() - max(criado_em))) / 60)::int as ha_min
          from pedido_externo
         where tenant_id = ${e.tenantId}::uuid and deleted_at is null and criado_em > now() - interval '30 days'
           ${sqlUnidadeOuRede('unidade_id', unidadeId)}
         group by 1`),
    );
    const doPedido = (canal: string) => pedidos.find((p) => p.canal === canal);
    const canais = CANAIS_DA_PAUSA.map((c) => {
      const noPainel = estado?.canais?.find((x: any) => x.canal === c);
      const p = doPedido(CANAL_DO_PEDIDO[c]);
      return {
        canal: NOME_DO_CANAL[c],
        pausa: !estado ? { aviso: 'Não consegui ler a pausa agora.' } : pausaDoCanalNaResposta(noPainel?.pausa),
        ultimoPedido: p ? String(p.ultimo) : null,
        ultimoPedidoHaMinutos: p ? inteiro(p.ha_min) : null,
        pedidosHoje: p ? inteiro(p.hoje) : 0,
      };
    });
    const daPausa = new Set(Object.values(CANAL_DO_PEDIDO));
    const outros = pedidos
      .filter((p) => !daPausa.has(String(p.canal)) && inteiro(p.hoje) > 0)
      .map((p) => ({ canal: CANAL_NA_TELA[String(p.canal)] ?? String(p.canal), pedidosHoje: inteiro(p.hoje), ultimoPedido: String(p.ultimo) }));
    return { canais, ...(outros.length ? { outrosCanais: outros } : {}) };
  }

  /** O login da 99 (a mesma saúde da tela: o token vigente, não só a ligação) — ou null quando a empresa não usa a 99. */
  private async loginDa99(e: EscopoDoMister): Promise<Record<string, unknown> | null> {
    if (!this.food99) return { aviso: 'Não consegui ler o login da 99 agora.' };
    try {
      const s: any = await this.food99.status(e.tenantId);
      if (!s?.conectado) return null;
      return s.autenticado
        ? { emDia: true }
        : { emDia: false, observacao: 'O login da 99 venceu ou foi recusado: os pedidos da 99 podem não chegar até a conexão ser refeita.' };
    } catch (err: any) {
      this.logger.warn(`o login da 99 não foi lido: ${String(err?.message ?? err).slice(0, 200)}`);
      return { aviso: 'Não consegui ler o login da 99 agora.' };
    }
  }

  /** O WhatsApp da loja (o dos clientes, não o do Mister): o provedor e, no Evolution, se está conectado agora. */
  private async whatsappDaLoja(e: EscopoDoMister): Promise<Record<string, unknown>> {
    if (!this.whatsappProvedor) return { aviso: 'Não consegui ler o WhatsApp da loja agora.' };
    try {
      const est: any = await this.whatsappProvedor.estado(e.tenantId);
      if (est?.provedor === 'cloud') {
        return { conexao: 'número oficial, direto com a Meta', ligado: !!est.cloud?.vinculado, ...(est.cloud?.vinculado ? {} : { observacao: 'O número oficial não está ligado.' }) };
      }
      if (!est?.evolution?.vinculado) return { conexao: 'WhatsApp pelo QR', ligado: false, observacao: 'A loja ainda não ligou o WhatsApp.' };
      if (!this.whatsapp) return { conexao: 'WhatsApp pelo QR', ligado: true, conectadoAgora: null, observacao: 'Não consegui confirmar a conexão agora.' };
      const s: any = await this.whatsapp.status(e.tenantId);
      const situacao = SITUACAO_DO_WHATSAPP[String(s?.estado ?? '')] ?? null;
      return {
        conexao: 'WhatsApp pelo QR',
        ligado: true,
        conectadoAgora: s?.estado === 'open' ? true : situacao ? false : null,
        ...(s?.estado === 'open' ? {} : { observacao: situacao ?? 'Não consegui confirmar a conexão agora.' }),
      };
    } catch (err: any) {
      if (err instanceof NotFoundException) return { ligado: false, observacao: 'A loja ainda não configurou o WhatsApp.' };
      this.logger.warn(`o WhatsApp da loja não foi lido: ${String(err?.message ?? err).slice(0, 200)}`);
      return { aviso: 'Não consegui ler o WhatsApp da loja agora.' };
    }
  }

  /**
   * A nota fiscal: o ajuste de cada loja (ligada, em teste ou valendo), o certificado digital (o da loja, senão o da empresa)
   * e as notas das últimas 24 horas — recusadas (com o motivo da SEFAZ), sem resposta há mais de 10 minutos e em
   * contingência. Nota simulada (o teste da tela) fica de fora.
   */
  private async notaFiscal(e: EscopoDoMister, unidadeId: string | null): Promise<Record<string, unknown>> {
    const ajustes = linhas(
      await this.db.execute(sql`
        select fc.unidade_id, u.nome as loja, fc.ativo, fc.ambiente,
               (select c.cert_valido_ate from fiscal_credencial c
                 where c.tenant_id = fc.tenant_id and (c.unidade_id = fc.unidade_id or c.unidade_id is null) and c.cert_valido_ate is not null
                 order by (c.unidade_id is null), c.updated_at desc limit 1) as cert_ate
          from fiscal_config fc
          left join unidade u on u.id = fc.unidade_id
         where fc.tenant_id = ${e.tenantId}::uuid ${sqlUnidadeOuRede('fc.unidade_id', unidadeId)}
         order by (fc.unidade_id is null) desc, u.nome`),
    );
    if (!ajustes.some((a) => a.ativo)) return { ligada: false, observacao: 'A nota fiscal não está ligada no Regem.' };
    const agora = new Date();
    const lojas = ajustes
      .filter((a) => a.ativo)
      .map((a) => ({
        ...(a.unidade_id ? { loja: String(a.loja ?? '') } : { loja: 'a empresa toda' }),
        ambiente: String(a.ambiente) === '1' ? 'valendo (produção)' : 'em teste (homologação)',
        certificado: situacaoDoCertificado(a.cert_ate, agora) ?? { aviso: 'Sem certificado digital cadastrado.' },
      }));
    const vale = sql`tenant_id = ${e.tenantId}::uuid and simulada = false and created_at > now() - interval '24 hours' ${sqlUnidadeOuRede('unidade_id', unidadeId)}`;
    const [cont] = linhas(
      await this.db.execute(sql`
        select count(*) filter (where status = 'autorizada')::int as autorizadas,
               count(*) filter (where status = 'rejeitada')::int as recusadas,
               count(*) filter (where status = 'pendente' and created_at < now() - interval '10 minutes')::int as sem_resposta,
               count(*) filter (where status = 'contingencia')::int as em_contingencia
          from nota_fiscal where ${vale}`),
    );
    const recusadas = linhas(
      await this.db.execute(sql`
        select numero, serie, coalesce(nullif(motivo, ''), 'sem motivo informado') as motivo, to_char(created_at at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as quando
          from nota_fiscal where ${vale} and status = 'rejeitada'
         order by created_at desc limit 5`),
    );
    return {
      ligada: true,
      lojas,
      ultimas24h: {
        autorizadas: inteiro(cont?.autorizadas),
        recusadas: inteiro(cont?.recusadas),
        semRespostaDaSefaz: inteiro(cont?.sem_resposta),
        emContingencia: inteiro(cont?.em_contingencia),
      },
      ...(recusadas.length
        ? { ultimasRecusadas: recusadas.map((n) => ({ numero: `${inteiro(n.serie)}-${inteiro(n.numero)}`, motivo: String(n.motivo).slice(0, 200), quando: String(n.quando) })) }
        : {}),
    };
  }

  /** O Painel (`GET /dashboard`): um dia. */
  private async resumoDoDia(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'dashboard')) return recusa(SEM_PERMISSAO);
    const conta = await this.diasDaLoja(e, loja.atual);
    const hoje = conta.hoje;
    const d = diaDaFerramenta(en.dia, hoje);
    if ('erro' in d) return recusa(d.erro);
    const noite = conta.madrugada ? recorteDosDias({ de: d.dia, ate: d.dia }, true) : null;
    const r: any = await (noite ? this.dashboard.resumo(e.tenantId, d.dia, e.verValores, loja.atual, noite) : this.dashboard.resumo(e.tenantId, d.dia, e.verValores, loja.atual));
    const caixas = await this.caixasDoDia(e, loja.atual, d.dia, conta);
    const c = r?.comercial ?? null;
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        dia: d.rotulo,
        ...(d.dia === hoje ? { lidoAs: horaAgora() } : {}),
        ...comoContei({ de: d.dia, ate: d.dia }, conta),
        numeroDeVendas: inteiro(r?.vendas?.total),
        faturamento: c ? reais(c.faturado) : null,
        faturamentoDoBalcao: c ? reais(c.balcaoFaturado) : null,
        faturamentoDoDelivery: c ? reais(c.deliveryFaturado) : null,
        ticketMedio: c ? reais(c.ticketMedio) : null,
        gorjeta: c ? reais(c.gorjeta) : null,
        ...(e.verValores ? { observacao: 'A gorjeta não entra no faturamento.' } : { aviso: SEM_VALORES }),
        // Como o Painel separa (a consulta do `DashboardService.resumo`): pelo pedido ter chegado por um canal.
        comoOPainelSepara: 'Delivery = os pedidos que chegaram pelos canais (cardápio online, iFood, 99 e outros), inclusive os de retirada pedidos por eles. Balcão = as vendas lançadas na própria loja (balcão e mesas).',
        ...(caixas ? { caixasDoDia: caixas } : {}),
        pedidosDeDeliveryEmAberto: inteiro(r?.deliveryPendentes),
        itensDeEstoqueAbaixoDoMinimo: inteiro(r?.estoqueAbaixoMinimo),
        tarefas: { total: inteiro(r?.tarefas?.total), feitas: inteiro(r?.tarefas?.feitas), pendentes: inteiro(r?.tarefas?.pendentes), naoFeitas: inteiro(r?.tarefas?.naoFeitas) },
        escala: { vagas: inteiro(r?.escala?.vagas), preenchidas: inteiro(r?.escala?.preenchidas) },
      },
    };
  }

  // ───────────────────────────── o dia de quem fecha de madrugada (`mister-expediente.ts`) ─────────────────────────────

  /** As lojas que atravessam a meia-noite, lidas uma vez por conversa: o escopo nasce a cada mensagem. */
  private readonly madrugadas = new WeakMap<EscopoDoMister, Promise<LojasDeMadrugada>>();

  /** Como contar os dias da loja em uso. Sem conseguir ler, a consulta falha: chutar o dia do calendário partiria a noite em duas, calado. */
  async diasDaLoja(e: EscopoDoMister, atual: string | null = e.presa ?? null): Promise<DiasDaLoja> {
    let lidas = this.madrugadas.get(e);
    if (!lidas) {
      lidas = lerLojasDeMadrugada(this.db, e.tenantId);
      this.madrugadas.set(e, lidas);
      lidas.catch(() => this.madrugadas.delete(e));
    }
    const madrugada = (await lidas).vale(atual);
    return { madrugada, hoje: hojeDaLoja(new Date(), madrugada) };
  }

  /** As vendas oficiais dos dias, com cada dia contado como a loja conta. */
  private vendasDosDias(e: EscopoDoMister, p: { de: string; ate: string }, conta: DiasDaLoja, atual: string | null): Promise<any> {
    if (!conta.madrugada) return this.relatorios.vendasOficiais(e.tenantId, p.de, p.ate, e.verValores, atual);
    const r = recorteDosDias(p, true);
    return this.relatorios.vendasOficiais(e.tenantId, r.de, r.ate, e.verValores, atual, r.viradaH);
  }

  /** As linhas da venda oficial (canal, dia e hora), idem. */
  private async linhasDosDias(e: EscopoDoMister, p: { de: string; ate: string }, conta: DiasDaLoja, atual: string | null) {
    if (!conta.madrugada) return lerLinhasOficiais(await this.relatorios.linhasDaVendaOficial(e.tenantId, p.de, p.ate, atual));
    const r = recorteDosDias(p, true);
    return lerLinhasOficiais(await this.relatorios.linhasDaVendaOficial(e.tenantId, r.de, r.ate, atual, r.viradaH));
  }

  /**
   * Os caixas do dia, um a um, para o resumo dizer quando a loja abriu, quando fechou e quanto cada turno fez (Relatórios › Turnos). Sem o
   * nome de ninguém, e sem dia de caixa nenhum quando a loja não abriu. Só para quem abre os relatórios de vendas.
   */
  private async caixasDoDia(e: EscopoDoMister, atual: string | null, dia: string, conta: DiasDaLoja): Promise<Record<string, unknown> | null> {
    if (!this.pode(e, 'relatorios_vendas')) return null;
    const r = recorteDosDias({ de: dia, ate: dia }, conta.madrugada);
    const lidos: any = await this.relatorios.turnos(e.tenantId, r.de, r.ate, e.verValores, atual);
    const turnos = ([...((lidos?.turnos ?? []) as any[])] as any[]).sort((a, b) => new Date(a.abertaEm).getTime() - new Date(b.abertaEm).getTime());
    if (!turnos.length) return { turnos: 0, observacao: 'Nenhum caixa foi aberto neste dia.' };
    const abertos = turnos.filter((t) => t.status === 'aberta');
    const ultimo = turnos.reduce((m, t) => Math.max(m, t.fechadaEm ? new Date(t.fechadaEm).getTime() : 0), 0);
    return {
      turnos: turnos.length,
      primeiroAbriu: dataHoraCurta(turnos[0].abertaEm),
      ...(abertos.length ? { aindaAbertos: abertos.length } : { ultimoFechou: dataHoraCurta(new Date(ultimo)) }),
      cadaUm: turnos.slice(0, 12).map((t) => ({
        caixa: t.origem === 'delivery' ? 'delivery' : 'balcão',
        abriu: dataHoraCurta(t.abertaEm),
        fechou: t.status === 'aberta' ? 'ainda aberto' : dataHoraCurta(t.fechadaEm),
        entrouNoCaixa: reais(t.vendas),
      })),
      ...(turnos.length > 12 ? { lista: `Lista com 12 de ${turnos.length} turnos.` } : {}),
      comoLer: 'O que passou por cada caixa. A soma dos caixas pode não ser igual ao faturamento: a entrega paga no aplicativo não passa pelo caixa, e a gorjeta passa.',
    };
  }

  /** As vendas do período pela conta oficial, a mesma do Painel (`RelatoriosService.vendasOficiais`). */
  private async vendasDoPeriodo(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'relatorios_vendas')) return recusa(SEM_PERMISSAO);
    const conta = await this.diasDaLoja(e, loja.atual);
    const p = periodoDaFerramenta(en, conta.hoje);
    if ('erro' in p) return recusa(p.erro);
    const r: any = await this.vendasDosDias(e, p, conta, loja.atual);
    const porDia = (r?.porDia ?? []) as any[];
    // O relatório de Delivery (`GET /relatorios/faturamento-delivery`): só para quem vê valores em reais, como a rota.
    const doDelivery = (q: { de: string; ate: string }) => {
      const pontas = recorteDosDias(q, conta.madrugada);
      return this.relatorios.faturamentoDelivery(e.tenantId, pontas.de, pontas.ate, loja.atual);
    };
    const dl: any = e.verValores ? await doDelivery(p) : null;
    const porHora = naOrdemDaNoite((r?.porHora ?? []) as any[], conta.madrugada).map((h) => ({ hora: `${String(inteiro(h.hora)).padStart(2, '0')}h`, vendas: inteiro(h.qtd), total: reais(h.total) }));
    const pico = porHora.reduce<{ hora: string; vendas: number } | null>((m, h) => (!m || h.vendas > m.vendas ? h : m), null);
    // A comparação: o período anterior de mesmo tamanho, pelos mesmos relatórios.
    let comparacao: Record<string, unknown> | undefined;
    if (en.comparar === true) {
      const ant = periodoAnterior(p);
      const ra: any = await this.vendasDosDias(e, ant, conta, loja.atual);
      const da: any = e.verValores ? await doDelivery(ant) : null;
      const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
      comparacao = {
        periodo: ant.rotulo,
        numeroDeVendas: inteiro(ra?.resumo?.vendas),
        faturamento: reais(ra?.resumo?.faturado),
        ticketMedio: reais(ra?.resumo?.ticketMedio),
        ...(da ? { delivery: { pedidos: inteiro(da.pedidos), faturamento: reais(da.total), ticketMedio: reais(da.ticketMedio) } } : {}),
        variacaoPct: {
          vendas: variacaoPct(inteiro(r?.resumo?.vendas), inteiro(ra?.resumo?.vendas)),
          faturamento: variacaoPct(n(r?.resumo?.faturado), n(ra?.resumo?.faturado)),
          ticketMedio: variacaoPct(n(r?.resumo?.ticketMedio), n(ra?.resumo?.ticketMedio)),
          ...(dl && da ? { pedidosDoDelivery: variacaoPct(inteiro(dl.pedidos), inteiro(da.pedidos)), faturamentoDoDelivery: variacaoPct(n(dl.total), n(da.total)) } : {}),
        },
        diferencaDeVendas: inteiro(r?.resumo?.vendas) - inteiro(ra?.resumo?.vendas),
        diferencaDeFaturamento: e.verValores ? diferencaEmReais(r?.resumo?.faturado, ra?.resumo?.faturado) : null,
        comoComparar: 'O período anterior tem o mesmo número de dias (a semana até hoje contra a semana passada até o mesmo dia). Variação nula = o período anterior não teve nada para comparar. Para dizer quanto mudou em reais, use diferencaDeFaturamento (valor e sentido); não faça a conta.',
      };
    }
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        periodo: p.rotulo,
        ...comoContei(p, conta),
        numeroDeVendas: inteiro(r?.resumo?.vendas),
        faturamento: reais(r?.resumo?.faturado),
        ticketMedio: reais(r?.resumo?.ticketMedio),
        gorjeta: reais(r?.resumo?.gorjeta),
        vendasCanceladas: inteiro(r?.resumo?.canceladas),
        ...(e.verValores ? { observacao: 'A gorjeta não entra no faturamento.' } : { aviso: SEM_VALORES }),
        // Como `RelatoriosService.vendasOficiais` separa: pelo pedido ter chegado por um canal, como o Painel.
        comoORelatorioSeparaOsCanais: 'O faturamento é a mesma conta do Painel. Mesa = venda de mesa. Balcão = as outras vendas lançadas na própria loja. Delivery/app = os pedidos que chegaram pelos canais (cardápio online, iFood, 99 e outros), inclusive os de retirada.',
        comoAFormaDePagamentoConta: 'Soma das comandas fechadas, sem a taxa de entrega: mostra como a venda foi paga e pode não bater com o faturamento. Não some uma com a outra.',
        porFormaDePagamento: ((r?.porForma ?? []) as any[]).map((f) => ({ forma: String(f.forma ?? ''), vendas: inteiro(f.qtd), total: reais(f.total) })),
        porCanal: ((r?.porCanal ?? []) as any[]).map((c) => ({ canal: String(c.canal ?? ''), vendas: inteiro(c.qtd), total: reais(c.total) })),
        // Por dia só em período curto: num ano inteiro seriam centenas de linhas para o modelo ler.
        ...(porDia.length <= 31 ? { porDia: porDia.map((d) => ({ dia: diaDaLinha(d.dia), vendas: inteiro(d.qtd), total: reais(d.total) })) } : {}),
        porHora,
        horarioDePico: pico && pico.vendas > 0 ? pico.hora : null,
        ...(comparacao ? { comparacao } : {}),
        delivery: dl
          ? {
              comoORelatorioDeDeliveryConta: 'Os pedidos que chegaram pelos canais (cardápio online, iFood, 99 e outros) e foram aceitos, sem os cancelados, pela hora em que chegaram. É o número certo para o ticket do delivery.',
              pedidos: inteiro(dl.pedidos),
              faturamento: reais(dl.total),
              ticketMedio: reais(dl.ticketMedio),
              porPlataforma: ((dl.porPlataforma ?? []) as any[]).map((x) => ({ plataforma: String(x.plataforma ?? ''), pedidos: inteiro(x.pedidos), faturamento: reais(x.total), ticketMedio: reais(x.ticketMedio) })),
            }
          : { aviso: SEM_VALORES },
      },
    };
  }

  /**
   * Versão 5, M5d.2 — o GRÁFICO na conversa (`mostrar_grafico`; protótipo v5, conversas 6 e 9). Os números vêm dos MESMOS
   * relatórios das outras consultas (vendas, delivery, ranking), com as mesmas permissões; o plano da imagem sai do código
   * (`grafico/plano-do-grafico.ts`) e NÃO vai ao modelo — ao modelo vão os números, para ele escrever 2 ou 3 frases. Sem
   * valores em reais (gerente sem `ver_financeiro`): as quantidades; o gráfico por canal é de faturamento e recusa.
   */
  private async mostrarGrafico(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const tipo = String(en.tipo ?? '').trim();
    // Versão 7, V7e: os gráficos das análises saem da MESMA leitura de `analisar_vendas`, com a permissão de cada parte.
    if ((TIPOS_DE_GRAFICO_DA_ANALISE as readonly string[]).includes(tipo)) return this.graficoDaAnalise(e, en, loja, tipo as TipoDeGraficoDaAnalise);
    if (!TIPOS_DE_GRAFICO.includes(tipo)) return recusa(`Diga qual gráfico: ${[...TIPOS_DE_GRAFICO, ...TIPOS_DE_GRAFICO_DA_ANALISE].map((t) => `"${t}"`).join(', ')}.`);
    if (!this.pode(e, 'relatorios_vendas')) return recusa(SEM_PERMISSAO);
    const conta = await this.diasDaLoja(e, loja.atual);
    const p = tipo === 'vendas_por_hora' ? periodoDaFerramenta(entradaDoGraficoPorHora(en), conta.hoje, 'hoje') : periodoDaFerramenta(en, conta.hoje);
    if ('erro' in p) return recusa(p.erro);
    const pontas = recorteDosDias(p, conta.madrugada);
    const lidoEm = lidoAgora();
    let plano: PlanoDoGrafico;
    let pontos: Array<Record<string, unknown>>;
    if (tipo === 'vendas_por_dia') {
      const dias = diasEntre(p.de, p.ate);
      if (dias.length > 31) return recusa('Para o gráfico por dia, escolha até 31 dias.');
      const ant = periodoAnterior(p);
      const [r, ra]: any[] = await Promise.all([
        this.vendasDosDias(e, p, conta, loja.atual),
        this.vendasDosDias(e, ant, conta, loja.atual),
      ]);
      const conv = (rows: any[]) => (rows ?? []).map((d) => ({ dia: isoDoDia(d.dia), total: reais(d.total), vendas: inteiro(d.qtd) }));
      plano = planoVendasPorDia({
        loja: loja.nome,
        rotuloDoPeriodo: p.rotulo,
        dias,
        porDia: conv(r?.porDia),
        anteriores: conv(ra?.porDia),
        diasAnteriores: diasEntre(ant.de, ant.ate),
        verValores: e.verValores,
        lidoEm,
        contra: dias.length === 7 ? 'a semana anterior' : 'o período anterior',
      });
      pontos = (plano.barras ?? []).map((b, i) => ({ dia: `${b.rotulo} ${b.rotulo2 ?? ''}`.trim(), [e.verValores ? 'faturamento' : 'vendas']: b.valor, [e.verValores ? 'faturamentoNoPeriodoAnterior' : 'vendasNoPeriodoAnterior']: b.anterior ?? 0, posicao: i + 1 }));
    } else if (tipo === 'vendas_por_hora') {
      const r: any = await this.vendasDosDias(e, p, conta, loja.atual);
      const porHora = naOrdemDaNoite((r?.porHora ?? []) as any[], conta.madrugada).map((h) => ({ hora: `${String(inteiro(h.hora)).padStart(2, '0')}h`, total: reais(h.total), vendas: inteiro(h.qtd) }));
      plano = planoVendasPorHora({ loja: loja.nome, rotuloDoPeriodo: p.rotulo, porHora, verValores: e.verValores, lidoEm });
      pontos = (plano.barras ?? []).map((b) => ({ hora: b.rotulo, [e.verValores ? 'faturamento' : 'vendas']: b.valor }));
    } else if (tipo === 'canais') {
      if (!e.verValores) return recusa('O gráfico por canal é do faturamento, e o perfil desta pessoa no Regem não mostra valores em reais.');
      const dl: any = await this.relatorios.faturamentoDelivery(e.tenantId, pontas.de, pontas.ate, loja.atual);
      const porPlataforma = ((dl?.porPlataforma ?? []) as any[]).map((x) => ({ plataforma: String(x.plataforma ?? ''), total: reais(x.total), pedidos: inteiro(x.pedidos) }));
      plano = planoCanais({ loja: loja.nome, rotuloDoPeriodo: p.rotulo, porPlataforma, lidoEm });
      const soma = (plano.partes ?? []).reduce((s, x) => s + x.valor, 0) || 1;
      pontos = (plano.partes ?? []).map((x) => ({ canal: x.nome, faturamento: x.valor, participacaoPct: Math.round((x.valor / soma) * 100) }));
    } else {
      const r: any = await this.relatorios.rankingProdutos(e.tenantId, pontas.de, pontas.ate, e.verValores, loja.atual);
      const itens = ((r?.itens ?? []) as any[]).map((i) => ({ nome: String(i.descricao ?? ''), quantidade: quantidade(i.qtd) ?? 0, total: e.verValores ? reais(i.faturamento) : null }));
      plano = planoMaisVendidos({ loja: loja.nome, rotuloDoPeriodo: p.rotulo, itens, verValores: e.verValores, lidoEm });
      pontos = itens.slice(0, 6).map((i, n) => ({ posicao: n + 1, produto: i.nome, quantidade: i.quantidade, ...(e.verValores ? { faturamento: i.total } : {}) }));
    }
    // A imagem nasce DESLIGADA, na mesma chave da foto e do áudio (`MISTER_MIDIA`, o dono liga): desligada, os números
    // seguem para o texto e nenhuma imagem sai.
    const temOQueMostrar = valeOPlano(plano);
    const vale = temOQueMostrar && midiaNaInstalacao();
    // Versão 6, M6i: o plano que saiu fica guardado 30 minutos para o "refazer" (os mesmos números, outra apresentação).
    if (vale) this.guardarGrafico(e, plano);
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        periodo: p.rotulo,
        grafico: vale
          ? 'A imagem do gráfico vai antes da sua resposta, pelo Regem: diga em 2 ou 3 frases o que importa (o total, a comparação, o destaque), sem descrever as barras uma a uma.'
          : temOQueMostrar
            ? 'O gráfico na conversa ainda não está ligado nesta instalação: responda sem gráfico, com os números.'
            : 'Não há o que mostrar em gráfico neste período (sem venda, ou um ponto só): responda sem gráfico, com os números.',
        titulo: plano.titulo,
        numeroPrincipal: plano.kpi,
        comparacao: plano.delta?.texto ?? null,
        pontos,
        ...comoContei(p, conta),
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
      },
      ...(vale
        ? {
            graficos: [plano],
            // M5e: o "📄 PDF" e o "🔗 Ver no link" do gráfico (conversa 6 do protótipo) no balão da resposta. O botão leva só o
            // que refaz o gráfico; o toque refaz tudo no escopo de quem tocou. O link só com a chave dele ligada.
            botoes: [
              { id: botaoDoGrafico('pdf', { tenantId: e.tenantId, tipo: tipo as TipoDoGrafico, de: p.de, ate: p.ate, loja: loja.atual }), titulo: '📄 PDF' },
              ...(process.env.MISTER_LINK_PUBLICO === '1'
                ? [{ id: botaoDoGrafico('link', { tenantId: e.tenantId, tipo: tipo as TipoDoGrafico, de: p.de, ate: p.ate, loja: loja.atual }), titulo: '🔗 Ver no link' }]
                : []),
            ],
          }
        : {}),
    };
  }

  // ───────────────────────────── versão 7, V7e: as análises de venda ─────────────────────────────

  /**
   * `analisar_vendas`: semana, pico, fases do mês e perdas. A venda vem SEMPRE da conta oficial (`linhasDaVendaOficial`, as
   * mesmas linhas de `vendas_do_periodo`); as contas e a classificação são as de `mister-analises.ts`. Ao modelo vão números e
   * nomes de produto: o texto livre do motivo de cancelamento e do registro de desperdício fica aqui dentro.
   */
  private async analisarVendas(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const foco = String(en.foco ?? '').trim();
    if (!(FOCOS_DA_ANALISE as readonly string[]).includes(foco)) return recusa(`Diga o foco da análise: ${FOCOS_DA_ANALISE.map((f) => `"${f}"`).join(', ')}.`);
    const r = await this.lerAnalise(e, foco as FocoDaAnalise, en, loja);
    return 'erro' in r ? recusa(r.erro) : { ok: true, dados: r.dados };
  }

  private async lerAnalise(
    e: EscopoDoMister,
    foco: FocoDaAnalise,
    en: Record<string, unknown>,
    loja: { atual: string | null; nome: string },
  ): Promise<{ dados: Record<string, unknown>; horasDaFaixa?: number[]; rotulo: string } | { erro: string }> {
    const conta = await this.diasDaLoja(e, loja.atual);
    const hoje = conta.hoje;
    if (foco === 'perdas') return this.analiseDasPerdas(e, en, loja, conta);
    if (!this.pode(e, 'relatorios_vendas')) return { erro: SEM_PERMISSAO };
    const v = e.verValores;
    const semVenda = (o: string) => ({ semDados: true, oQueFalta: [`Não há venda registrada ${o}: não dá para analisar.`] });
    const comAviso = v ? {} : { aviso: SEM_VALORES };

    if (foco === 'semana') {
      const p = periodoDaFerramenta(en, hoje, 'semana_passada');
      if ('erro' in p) return { erro: p.erro };
      if (diasEntre(p.de, p.ate).length > MAX_DIAS_DA_ANALISE) return { erro: `Para esta análise, escolha até ${MAX_DIAS_DA_ANALISE} dias.` };
      const ant = periodoAnterior(p);
      // Uma depois da outra: uma análise segura no máximo uma conexão do pool da API.
      const atuais = await this.linhasDosDias(e, p, conta, loja.atual);
      const anteriores = await this.linhasDosDias(e, ant, conta, loja.atual);
      const { temDados, ...a } = analiseDaSemana({ linhas: atuais, anteriores, de: p.de, ate: p.ate, deAnterior: ant.de, ateAnterior: ant.ate, hoje, verValores: v });
      return { rotulo: p.rotulo, dados: { loja: loja.nome, foco, periodo: p.rotulo, comparadoCom: ant.rotulo, ...comoContei(p, conta), ...a, ...comAviso, ...(temDados ? {} : semVenda(`em ${p.rotulo}`)) } };
    }

    if (foco === 'fases_do_mes') {
      const meses = mesesCompletos(hoje);
      const linhasDosMeses = await this.linhasDosDias(e, { de: meses[0].de, ate: meses[meses.length - 1].ate }, conta, loja.atual);
      const { temDados, ...a } = analiseDasFases(linhasDosMeses, meses, v);
      return {
        rotulo: a.mesesOlhados,
        dados: { loja: loja.nome, foco, periodo: `${diaMes(meses[0].de)} a ${diaMes(meses[meses.length - 1].ate)}`, ...a, ...comAviso, ...(temDados ? {} : semVenda(`em ${a.mesesOlhados}`)) },
      };
    }

    // O pico: de um dia, ou de um dia da semana ao longo de algumas semanas.
    const pediuDiaDaSemana = en.diaDaSemana !== undefined && en.diaDaSemana !== null && String(en.diaDaSemana).trim() !== '';
    let dias: string[];
    let rotulo: string;
    if (pediuDiaDaSemana) {
      const d = lerDiaDaSemana(en.diaDaSemana);
      if (d === null) return { erro: 'O dia da semana é segunda, terça, quarta, quinta, sexta, sábado ou domingo.' };
      const semanas = Math.min(SEMANAS_DO_PICO.maximo, Math.max(SEMANAS_DO_PICO.minimo, inteiro(en.semanas) || SEMANAS_DO_PICO.padrao));
      dias = ultimosDiasDaSemana(d, semanas, hoje);
      const plural = d === 0 ? 'domingos' : d === 6 ? 'sábados' : `${nomeDoDia(d)}s`;
      rotulo = `${d === 0 || d === 6 ? 'os últimos' : 'as últimas'} ${semanas} ${plural} (de ${diaMes(dias[0])} a ${diaMes(dias[dias.length - 1])})`;
    } else {
      const d = diaDaFerramenta(en.dia ?? 'ontem', hoje);
      if ('erro' in d) return { erro: d.erro };
      dias = [d.dia];
      rotulo = d.rotulo;
    }
    const ate = somarDias(dias[dias.length - 1], 1); // a noite do último dia passa da meia-noite
    const linhasDoPico = lerLinhasOficiais(await this.relatorios.linhasDaVendaOficial(e.tenantId, dias[0], ate, loja.atual));
    const { temDados, horasDaFaixa, ...a } = analiseDoPico({ linhas: linhasDoPico, dias, porSemanas: pediuDiaDaSemana, hoje, verValores: v });
    const itens = a.faixaDePico ? await lerItensDaFaixa(this.db, { tenantId: e.tenantId, atual: loja.atual, de: dias[0], ate, dias, horas: horasDaFaixa }) : null;
    return {
      rotulo,
      horasDaFaixa,
      dados: {
        loja: loja.nome,
        foco,
        periodo: rotulo,
        ...a,
        ...(itens && a.faixaDePico ? itensDaFaixa(itens.itens, itens.pares, itens.pedidosComItens, a.faixaDePico.pedidos) : {}),
        ...comAviso,
        ...(temDados ? {} : semVenda(`em ${rotulo}`)),
      },
    };
  }

  /** As perdas: o que não entrou (cancelamentos) e a mercadoria perdida, separados, cada parte com a permissão da tela dela. */
  private async analiseDasPerdas(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }, conta: DiasDaLoja): Promise<{ dados: Record<string, unknown>; rotulo: string } | { erro: string }> {
    const verPedidos = this.pode(e, 'delivery');
    const verVendas = this.pode(e, 'cupons') || this.pode(e, 'relatorios_vendas');
    const verEstoque = this.pode(e, 'estoque');
    if (!verPedidos && !verVendas && !verEstoque) return { erro: SEM_PERMISSAO };
    const p = periodoDaFerramenta(en, conta.hoje, 'ultimos_30_dias');
    if ('erro' in p) return { erro: p.erro };
    if (diasEntre(p.de, p.ate).length > MAX_DIAS_DA_ANALISE) return { erro: `Para esta análise, escolha até ${MAX_DIAS_DA_ANALISE} dias.` };
    const onde = { tenantId: e.tenantId, atual: loja.atual, de: p.de, ate: p.ate };
    let cancelamentos: Record<string, unknown> = { aviso: SEM_PERMISSAO };
    let temCancelamento = false;
    if (verPedidos || verVendas) {
      const c = await lerCancelamentos(this.db, { ...onde, verPedidos, verVendas, madrugada: conta.madrugada });
      const { temDados, ...a } = analiseDosCancelamentos(c.grupos, c.total, e.verValores);
      temCancelamento = temDados;
      cancelamentos = {
        ...a,
        ...(verPedidos && verVendas ? {} : { observacaoDoPerfil: verPedidos ? 'O perfil desta pessoa vê só os pedidos dos canais.' : 'O perfil desta pessoa vê só as vendas lançadas na loja.' }),
        ...(temDados ? {} : { semCancelamento: 'Nenhum cancelamento neste período.' }),
      };
    }
    let mercadoria: Record<string, unknown> = { aviso: SEM_PERMISSAO };
    let temMercadoria = false;
    if (verEstoque) {
      const desperdicio = await lerDesperdicio(this.db, onde);
      const contagem = await lerContagem(this.db, onde);
      const { temDados, ...a } = analiseDaMercadoria(desperdicio, contagem.linhas, contagem.itensContados, e.verValores);
      temMercadoria = temDados;
      mercadoria = a;
    }
    return {
      rotulo: p.rotulo,
      dados: {
        loja: loja.nome,
        foco: 'perdas',
        periodo: p.rotulo,
        ...comoContei(p, conta),
        comoSeparar: 'Cancelamento é venda que não entrou. Mercadoria perdida é custo que saiu do estoque. Fale dos dois separados e não some um com o outro.',
        cancelamentos,
        mercadoriaPerdida: mercadoria,
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
        ...(temCancelamento || temMercadoria ? {} : { semDados: true }),
      },
    };
  }

  // ───────────────────────────── versão 8, E1: clima e eventos ─────────────────────────────

  /** `clima_e_eventos`: o calendário da loja, a base de eventos e as duas previsões da cidade. Fatos públicos: sem valor da loja. */
  private async climaEEventos(en: Record<string, unknown>, e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (en.comparar !== undefined && en.comparar !== null && en.comparar !== '') return this.vendaEmDiasAssim(en, e, loja);
    const hoje = hojeISO();
    const p = periodoDaAgenda(en as { dia?: unknown; dias?: unknown }, hoje);
    if ('erro' in p) return recusa(p.erro);
    const cidade = await lerCidadeDaLoja(this.db, e.tenantId, loja.atual);
    const [daBase, daLoja, clima] = await Promise.all([
      lerEventosDaBase(this.db, p.de, p.ate),
      lerCalendarioDaLoja(this.db, e.tenantId, loja.atual, p.de, p.ate),
      lerClimaDaCidade(this.db, cidade.municipio, p.de, p.ate),
    ]);
    return { ok: true, dados: montarAgenda({ ...p, hoje, loja: loja.nome, cidade, daBase, daLoja, clima }) };
  }

  /** Versão 8, E2: a venda em dias de jogo, feriado, data forte ou chuva, contra os mesmos dias da semana sem evento. */
  private async vendaEmDiasAssim(en: Record<string, unknown>, e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const tipo = String(en.comparar) as TipoDeComparacao;
    if (!TIPOS_DE_COMPARACAO.includes(tipo)) return recusa(`Diga o que comparar: ${TIPOS_DE_COMPARACAO.map((t) => `"${t}"`).join(', ')}.`);
    if (!this.pode(e, 'relatorios_vendas')) return recusa(SEM_PERMISSAO);
    const conta = await this.diasDaLoja(e, loja.atual);
    const hoje = conta.hoje;
    const ate = somarDias(hoje, -1);
    const de = somarDias(hoje, -JANELA_DA_COMPARACAO);
    const base = { loja: loja.nome, comparando: nomeDaComparacao(tipo), periodo: `de ${diaCurto(de)} a ${diaCurto(ate)}` };
    const cidade = await lerCidadeDaLoja(this.db, e.tenantId, loja.atual);
    if ((tipo === 'chuva' || tipo === 'jogo') && cidade.situacao !== 'ok') {
      return {
        ok: true,
        dados: {
          ...base,
          semDados: true,
          oQueFalta: [cidade.situacao === 'sem_cidade' ? 'Falta o município da loja: preencha o "Código IBGE do município" em Financeiro › Configuração.' : 'As lojas ficam em cidades diferentes: pergunte de qual loja é a comparação.'],
        },
      };
    }
    let foraDaReferencia = new Set<string>();
    let diasDaChuva: Set<string> | null = null;
    if (tipo === 'chuva') {
      const c = diasDeChuva(await lerChuvaNaVespera(this.db, cidade.municipio, de, ate), de, ate, hoje);
      if ('ainda' in c) return { ok: true, dados: { ...base, ...c.ainda } };
      diasDaChuva = c.dias;
      foraDaReferencia = c.foraDaReferencia;
    }
    // A referência olha até 8 semanas antes de cada dia. Uma leitura depois da outra: a consulta segura uma conexão só.
    const inicio = somarDias(de, -56);
    const daBase = await lerEventosDaBase(this.db, inicio, ate);
    const daLoja = await lerCalendarioDaLoja(this.db, e.tenantId, loja.atual, inicio, ate);
    const linhas = await this.linhasDosDias(e, { de: inicio, ate: hoje }, conta, loja.atual);
    const doTipo = diasDoTipo({ tipo, nome: en.nome, daBase, daLoja, cidade, de: inicio, ate });
    const dias = [...(diasDaChuva ?? doTipo.dias)].filter((d) => d >= de && d <= ate);
    const r = compararDias({ dias, linhas, comEvento: new Set([...doTipo.comEvento, ...foraDaReferencia]), verValores: e.verValores });
    return { ok: true, dados: { ...base, ...r, ...(e.verValores ? {} : { aviso: SEM_VALORES }) } };
  }

  // ───────────────────────────── versão 7, V7f: os indicadores financeiros ─────────────────────────────

  /**
   * `indicadores_financeiros`: margem, CMV, inadimplência, prazo, caixa e ROI. A venda vem da conta oficial; as contas são as de
   * `mister-indicadores.ts`. Cada foco tem a permissão da tela dele. Saldo e folha só o presidente da empresa inteira recebe, e
   * sem PIN em dia (`verValores`) nada do que deriva deles sai. Sem dado, volta o que falta.
   */
  private async indicadoresFinanceiros(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const foco = String(en.foco ?? '').trim();
    if (!(FOCOS_DOS_INDICADORES as readonly string[]).includes(foco)) return recusa(`Diga o indicador: ${FOCOS_DOS_INDICADORES.map((f) => `"${f}"`).join(', ')}.`);
    const hoje = hojeISO();
    const base = { loja: loja.nome, foco };
    const pronto = (dados: Record<string, unknown>): ResultadoDaFerramenta => ({ ok: true, dados: { ...base, ...dados } });
    const comAviso = e.verValores ? {} : { aviso: SEM_VALORES };

    if (foco === 'margem_liquida' || foco === 'giro_de_recebiveis') {
      if (!this.pode(e, 'financeiro')) return recusa(SEM_PERMISSAO);
      return pronto(indicadorSemDado(foco));
    }
    if (foco === 'inadimplencia') {
      if (!this.pode(e, 'financeiro')) return recusa(SEM_PERMISSAO);
      const l = await lerReceber(this.db, { tenantId: e.tenantId, atual: loja.atual, hoje });
      return pronto({ ...indicadorDeInadimplencia(l, hoje, e.verValores), ...comAviso });
    }
    if (foco === 'prazo_pagamento') {
      if (!this.pode(e, 'financeiro')) return recusa(SEM_PERMISSAO);
      const semPeriodo = en.periodo === undefined && en.de === undefined && en.ate === undefined;
      const p = semPeriodo ? { de: somarDias(hoje, 1 - DIAS_PADRAO_DO_PRAZO), ate: hoje, rotulo: `últimos ${DIAS_PADRAO_DO_PRAZO} dias` } : periodoDaFerramenta(en, hoje);
      if ('erro' in p) return recusa(p.erro);
      if (diasEntre(p.de, p.ate).length > MAX_DIAS_DOS_INDICADORES) return recusa(`Para este indicador, escolha até ${MAX_DIAS_DOS_INDICADORES} dias.`);
      const ant = periodoAnterior(p);
      const onde = { tenantId: e.tenantId, atual: loja.atual };
      const atual = await lerPrazo(this.db, { ...onde, de: p.de, ate: p.ate });
      const anterior = await lerPrazo(this.db, { ...onde, de: ant.de, ate: ant.ate });
      return pronto({ periodo: p.rotulo, ...indicadorDePrazo(atual, { ...anterior, rotulo: ant.rotulo }) });
    }
    if (foco === 'caixa') {
      // Saldo e folha são da empresa inteira: nem o gerente nem quem está preso a uma loja recebem, nem o que deriva deles.
      if (e.nivel !== 'presidente') return recusa('O caixa, com o saldo e a folha informados, é só do presidente.');
      if (e.presa) return recusa('O saldo e a folha são da empresa inteira, e o acesso desta pessoa é só a uma loja.');
      if (!e.verValores) return pronto({ semDados: true, aviso: SEM_VALORES });
      const mes = mesesCompletos(hoje, 1)[0];
      let informados: Awaited<ReturnType<typeof lerSaldoEFolha>>;
      try {
        informados = await lerSaldoEFolha(this.db, e.tenantId);
      } catch (err: any) {
        if (!semTabela(err) && !semTabela(err?.cause)) throw err;
        informados = { saldo: null, folha: null };
      }
      // R2 da versão 8: com os 3 meses fechados completos no extrato, o caixa é o do banco.
      const mesesDoBanco = mesesCompletos(hoje, MESES_DA_CONTA);
      let doExtrato = LEITURA_VAZIA;
      try {
        doExtrato = await lerCaixaDoBanco(this.db, e.tenantId, mesesDoBanco[0].de, mesesDoBanco[mesesDoBanco.length - 1].ate);
      } catch (err: any) {
        if (!semTabela(err) && !semTabela(err?.cause)) throw err;
      }
      const doBanco = caixaPeloBanco(doExtrato, mesesDoBanco, hoje);
      if (doBanco.pronto) return { ok: true, dados: { foco, ...indicadorDeCaixaPeloBanco(doBanco, informados.saldo, hoje) } };
      const saidas = await lerSaidas(this.db, { tenantId: e.tenantId, de: mes.de, ate: mes.ate });
      return { ok: true, dados: { foco, ...indicadorDeCaixa({ ...informados, saidas, mes, hoje }), ...oQueFaltaNoBanco(doBanco) } };
    }
    if (foco === 'roi_campanha') return this.roiDaCampanha(e, en, loja, pronto);

    // A margem bruta e o CMV.
    if (!this.pode(e, 'relatorios_vendas') || !this.pode(e, 'fichas')) return recusa(SEM_PERMISSAO);
    if (!e.verValores) return pronto({ semDados: true, aviso: SEM_VALORES });
    const p = periodoDaFerramenta(en, hoje, 'mes_passado');
    if ('erro' in p) return recusa(p.erro);
    if (diasEntre(p.de, p.ate).length > MAX_DIAS_DOS_INDICADORES) return recusa(`Para este indicador, escolha até ${MAX_DIAS_DOS_INDICADORES} dias.`);
    const somar = (rows: any[]) => lerLinhasOficiais(rows).reduce((s, l) => ({ centavos: s.centavos + l.centavos, pedidos: s.pedidos + l.pedidos }), { centavos: 0, pedidos: 0 });
    const onde = { tenantId: e.tenantId, atual: loja.atual };
    // Uma depois da outra: um indicador segura no máximo uma conexão do pool da API.
    const oficial = somar(await this.relatorios.linhasDaVendaOficial(e.tenantId, p.de, p.ate, loja.atual));
    if (oficial.centavos <= 0) return pronto({ periodo: p.rotulo, ...indicadorDeMargem({ vendaOficialCentavos: 0, pedidos: 0, conta: contaVazia() }) });
    const cadastro = await lerCadastroDeCusto(this.db, e.tenantId);
    const conta = contarCusto(await lerVendaPorProduto(this.db, { ...onde, de: p.de, ate: p.ate }), cadastro);
    const vendaDeProdutoCentavos = await lerTotalDeProduto(this.db, { ...onde, de: p.de, ate: p.ate });
    const mesAntes = mesAnteriorInteiro(p.de, p.ate);
    const antes = mesAntes ? { ...mesAntes, rotulo: `de ${diaMes(mesAntes.de)} a ${diaMes(mesAntes.ate)}` } : periodoAnterior(p);
    const oficialAntes = somar(await this.relatorios.linhasDaVendaOficial(e.tenantId, antes.de, antes.ate, loja.atual));
    const contaAntes = oficialAntes.centavos > 0 ? contarCusto(await lerVendaPorProduto(this.db, { ...onde, de: antes.de, ate: antes.ate }), cadastro) : null;
    const produtoAntes = contaAntes ? await lerTotalDeProduto(this.db, { ...onde, de: antes.de, ate: antes.ate }) : 0;
    return pronto({
      periodo: p.rotulo,
      ...indicadorDeMargem({
        vendaOficialCentavos: oficial.centavos,
        vendaDeProdutoCentavos,
        pedidos: oficial.pedidos,
        conta,
        anterior: contaAntes ? { rotulo: antes.rotulo, vendaOficialCentavos: oficialAntes.centavos, vendaDeProdutoCentavos: produtoAntes, conta: contaAntes } : null,
      }),
    });
  }

  /** O ROI de uma campanha, pelo cupom dela. Sem campanha dita, as campanhas que têm cupom, para a pessoa escolher. */
  private async roiDaCampanha(
    e: EscopoDoMister,
    en: Record<string, unknown>,
    loja: { atual: string | null; nome: string },
    pronto: (dados: Record<string, unknown>) => ResultadoDaFerramenta,
  ): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'delivery')) return recusa(SEM_PERMISSAO);
    const cupom = typeof en.campanha === 'string' ? en.campanha.trim().slice(0, 40) : '';
    if (!cupom) {
      const lista = await listarCampanhasComCupom(this.db, e.tenantId);
      return pronto({
        semDados: true,
        campanhas: lista.map((c) => ({ cupom: c.cupom, desde: diaMes(c.desde) })),
        oQueFalta: [lista.length ? 'Diga de qual campanha: o código do cupom dela.' : `Não há campanha com cupom. Sem cupom não dá para saber quais vendas vieram dela. As campanhas ficam em ${ONDE_CAMPANHAS}.`],
      });
    }
    const c = await acharCampanha(this.db, e.tenantId, cupom);
    if (!c) return recusa(`Não achei campanha com esse cupom. Confira o código em ${ONDE_CAMPANHAS}.`);
    const v = await lerVendasDaCampanha(this.db, { tenantId: e.tenantId, atual: loja.atual, campanhaId: c.id });
    // O ROI mostra custo: precisa dos valores e das fichas, como a margem.
    const verCusto = e.verValores && this.pode(e, 'fichas');
    const cadastro = verCusto && v.pedidos ? await lerCadastroDeCusto(this.db, e.tenantId) : null;
    const conta = cadastro ? contarCusto(v.grupos, cadastro) : contaVazia();
    let custoCentavos: number | null = null;
    if (verCusto) {
      try {
        custoCentavos = await lerCustoDaCampanha(this.db, e.tenantId, c.id);
      } catch (err: any) {
        if (!semTabela(err) && !semTabela(err?.cause)) throw err;
      }
    }
    return pronto({
      ...indicadorDeRoi({ campanha: c.cupom, desde: c.desde, pedidos: v.pedidos, faturamentoCentavos: v.faturamentoCentavos, baseCentavos: v.baseCentavos, conta, custoCentavos, verValores: verCusto }),
      ...(verCusto ? {} : { aviso: e.verValores ? SEM_PERMISSAO : SEM_VALORES }),
    });
  }

  /** Os gráficos das análises: a mesma leitura, o mesmo desenho (`grafico/plano-da-analise.ts`). Sem PDF nem link por enquanto. */
  private async graficoDaAnalise(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }, tipo: TipoDeGraficoDaAnalise): Promise<ResultadoDaFerramenta> {
    if (tipo === 'mercadoria_perdida' && !e.verValores) return recusa('O gráfico da mercadoria perdida é em reais, e o perfil desta pessoa no Regem não mostra valores em reais.');
    const foco: FocoDaAnalise = tipo === 'pico' ? 'pico' : tipo === 'fases_do_mes' ? 'fases_do_mes' : 'perdas';
    const lida = await this.lerAnalise(e, foco, en, loja);
    if ('erro' in lida) return recusa(lida.erro);
    const d = lida.dados as any;
    const lidoEm = lidoAgora();
    let plano: PlanoDoGrafico;
    if (tipo === 'pico') {
      plano = planoDoPico({
        loja: loja.nome,
        rotulo: lida.rotulo,
        verValores: e.verValores,
        lidoEm,
        diasComVenda: inteiro(d.diasComVenda),
        porHora: d.porHora ?? [],
        faixa: d.faixaDePico ?? null,
        horasDaFaixa: (lida.horasDaFaixa ?? []).map((h) => `${String(h).padStart(2, '0')}h`),
      });
    } else if (tipo === 'fases_do_mes') {
      plano = planoDasFases({ loja: loja.nome, meses: lida.rotulo, verValores: e.verValores, lidoEm, fases: d.fases ?? [], doComecoParaOFim: d.doComecoParaOFim ?? null });
    } else if (tipo === 'cancelamentos_por_causa') {
      const c = d.cancelamentos;
      if (c?.aviso) return recusa(String(c.aviso));
      plano = planoDosCancelamentos({ loja: loja.nome, rotulo: lida.rotulo, verValores: e.verValores, lidoEm, naoEntrou: c?.naoEntrou ?? { pedidos: 0, valor: null }, porCausa: c?.porCausa ?? [] });
    } else {
      const m = d.mercadoriaPerdida;
      if (m?.aviso) return recusa(String(m.aviso));
      plano = planoDaMercadoria({ loja: loja.nome, rotulo: lida.rotulo, lidoEm, valorPerdido: m?.valorPerdido ?? null, desperdicio: m?.desperdicio?.itens ?? [], faltou: m?.contagem?.faltou ?? [] });
    }
    const temOQueMostrar = valeOPlano(plano);
    const vale = temOQueMostrar && midiaNaInstalacao();
    if (vale) this.guardarGrafico(e, plano);
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        periodo: lida.rotulo,
        grafico: vale
          ? 'A imagem do gráfico vai antes da sua resposta, pelo Regem: diga o resultado e o que importa, sem descrever as barras uma a uma.'
          : temOQueMostrar
            ? 'O gráfico na conversa ainda não está ligado nesta instalação: responda sem gráfico, com os números.'
            : 'Não há o que mostrar em gráfico neste período: responda sem gráfico e diga o que falta.',
        titulo: plano.titulo,
        numeroPrincipal: plano.kpi,
        pontos: plano.barras?.map((b) => ({ ponto: b.rotulo, valor: b.valor })) ?? plano.partes?.map((x) => ({ ponto: x.nome, valor: x.valor })) ?? [],
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
      },
      ...(vale ? { graficos: [plano] } : {}),
    };
  }

  /**
   * Versão 5, M5e: o plano do resumo do dia ou da semana em ARQUIVO e no LINK (decisão 8), no escopo de quem recebe — a
   * loja dela, os valores só se o perfil mostra. Os números saem dos MESMOS relatórios das consultas, e os gráficos dos
   * mesmos planos do `mostrar_grafico` (o mesmo desenho). Só com a permissão dos relatórios de vendas (a do gráfico):
   * sem ela, ou num dia sem nada a mostrar, null — o resumo vai só por escrito. Cada parte que não lê fica de fora sem
   * derrubar as outras (o motivo vai ao log).
   */
  async planoDoResumo(e: EscopoDoMister, tipo: TipoDoResumo, referencia: string, ate: string): Promise<PlanoDoResumo | null> {
    if (e.semLoja || !this.pode(e, 'relatorios_vendas')) return null;
    const loja = this.loja(e, undefined);
    if ('erro' in loja) return null;
    const lidoEm = lidoAgora();
    const deAte = tipo === 'resumo_dia' ? { de: referencia, ate: referencia } : { de: referencia, ate };
    const rotulo = tipo === 'resumo_dia' ? `${referencia.slice(8, 10)}/${referencia.slice(5, 7)}` : `${referencia.slice(8, 10)}/${referencia.slice(5, 7)} a ${ate.slice(8, 10)}/${ate.slice(5, 7)}`;
    const parte = async <T>(nome: string, ler: () => Promise<T>): Promise<T | null> => {
      try {
        return await ler();
      } catch (err: any) {
        this.logger.warn(`o resumo em arquivo ficou sem "${nome}" (empresa ${e.tenantId}) — ${String(err?.message ?? err).slice(0, 200)}`);
        return null;
      }
    };
    const conv = (rows: any[]) => (rows ?? []).map((d) => ({ dia: isoDoDia(d.dia), total: reais(d.total), vendas: inteiro(d.qtd) }));
    const conta = await this.diasDaLoja(e, loja.atual);
    const pontas = recorteDosDias(deAte, conta.madrugada);
    const vendas = (de: string, fim: string) => this.vendasDosDias(e, { de, ate: fim }, conta, loja.atual);
    const r: any = await vendas(deAte.de, deAte.ate);
    const ra: any = await parte('a comparação', () => vendas(somarDias(deAte.de, -7), somarDias(deAte.ate, -7)));
    const porHora = naOrdemDaNoite((r?.porHora ?? []) as any[], conta.madrugada).map((h) => ({ hora: `${String(inteiro(h.hora)).padStart(2, '0')}h`, total: reais(h.total), vendas: inteiro(h.qtd) }));
    const pico = tipo === 'resumo_dia' ? porHora.reduce<(typeof porHora)[number] | null>((m, h) => (!m || h.vendas > m.vendas ? h : m), null) : null;

    const graficos: DadosDoResumo['graficos'] = {};
    graficos.hora = planoVendasPorHora({ loja: loja.nome, rotuloDoPeriodo: rotulo, porHora, verValores: e.verValores, lidoEm });
    // Por dia: o resumo do dia mostra os 7 dias até ele; o da semana, a própria semana. Os dois contra os 7 anteriores.
    const sete = tipo === 'resumo_dia' ? { de: somarDias(referencia, -6), ate: referencia } : deAte;
    const [rs, rsa]: any[] = await Promise.all([
      tipo === 'resumo_dia' ? parte('os 7 dias', () => vendas(sete.de, sete.ate)) : Promise.resolve(r),
      tipo === 'resumo_dia' ? parte('os 7 dias anteriores', () => vendas(somarDias(sete.de, -7), somarDias(sete.ate, -7))) : Promise.resolve(ra),
    ]);
    if (rs)
      graficos.dias = planoVendasPorDia({
        loja: loja.nome,
        rotuloDoPeriodo: `${sete.de.slice(8, 10)}/${sete.de.slice(5, 7)} a ${sete.ate.slice(8, 10)}/${sete.ate.slice(5, 7)}`,
        dias: diasEntre(sete.de, sete.ate),
        porDia: conv(rs?.porDia),
        anteriores: rsa ? conv(rsa?.porDia) : null,
        diasAnteriores: diasEntre(somarDias(sete.de, -7), somarDias(sete.ate, -7)),
        verValores: e.verValores,
        lidoEm,
        contra: 'a semana anterior',
      });
    if (e.verValores) {
      const dl: any = await parte('os canais', () => this.relatorios.faturamentoDelivery(e.tenantId, pontas.de, pontas.ate, loja.atual));
      if (dl)
        graficos.canais = planoCanais({
          loja: loja.nome,
          rotuloDoPeriodo: rotulo,
          porPlataforma: ((dl?.porPlataforma ?? []) as any[]).map((x) => ({ plataforma: String(x.plataforma ?? ''), total: reais(x.total), pedidos: inteiro(x.pedidos) })),
          lidoEm,
        });
    }
    const rk: any = await parte('os mais vendidos', () => this.relatorios.rankingProdutos(e.tenantId, pontas.de, pontas.ate, e.verValores, loja.atual));
    if (rk)
      graficos.produtos = planoMaisVendidos({
        loja: loja.nome,
        rotuloDoPeriodo: rotulo,
        itens: ((rk?.itens ?? []) as any[]).map((i) => ({ nome: String(i.descricao ?? ''), quantidade: quantidade(i.qtd) ?? 0, total: e.verValores ? reais(i.faturamento) : null })),
        verValores: e.verValores,
        lidoEm,
      });

    // Os cancelamentos do período (pela consulta, com as permissões dela). Sem nome de cliente nem de quem cancelou: o
    // link do resumo pode ser aberto por quem tem o endereço.
    const dinheiro = (v: unknown) => (e.verValores && v != null ? reaisCurtos(Number(v) || 0) : '—');
    let cancelamentos: DadosDoResumo['cancelamentos'] = null;
    const cc = await parte('os cancelamentos', () => this.cancelamentos(e, deAte, loja));
    if (cc?.ok) {
      const pc: any = cc.dados.pedidosDosCanais;
      const vc: any = cc.dados.vendasCanceladasNaLoja;
      const linhasDoPedido: AtencaoDoResumo[] = (Array.isArray(pc?.ultimos) ? pc.ultimos : []).map((u: any) => ({
        oque: 'Cancelamento',
        detalhe: [u.numero ? `#${u.numero}` : null, nomeDoCanal(u.canal), String(u.motivo ?? '').slice(0, 80)].filter(Boolean).join(' · '),
        valor: dinheiro(u.valor),
      }));
      const linhasDaLoja: AtencaoDoResumo[] = (Array.isArray(vc?.ultimas) ? vc.ultimas : []).map((u: any) => ({
        oque: 'Venda cancelada',
        detalhe: [String(u.quando ?? ''), String(u.motivo ?? '').slice(0, 80)].filter(Boolean).join(' · '),
        valor: dinheiro(u.valor),
      }));
      const quantos = (typeof pc?.cancelados === 'number' ? pc.cancelados : 0) + (typeof vc?.canceladas === 'number' ? vc.canceladas : 0);
      const valor = e.verValores ? (Number(pc?.valor) || 0) + (Number(vc?.valor) || 0) : null;
      cancelamentos = { quantos, valor, linhas: [...linhasDoPedido, ...linhasDaLoja].slice(0, 8) };
    }
    // O estoque abaixo do mínimo (AGORA: o estoque não guarda o saldo de cada dia).
    const est = await parte('o estoque', () => this.estoqueEmAlerta(e, {}, loja));
    const estoque: AtencaoDoResumo[] = est?.ok
      ? (((est.dados.abaixoDoMinimo as any)?.itens ?? []) as any[]).slice(0, 6).map((i) => ({
          oque: 'Estoque (agora)',
          detalhe: `${i.item}: ${i.saldo ?? 0}${i.unidade ? ` ${i.unidade}` : ''} (mínimo ${i.minimo ?? 0})`,
          valor: '—',
        }))
      : [];

    const plano = montarPlanoDoResumo({
      tipo,
      empresa: e.empresa,
      loja: loja.nome,
      referencia,
      ate: tipo === 'resumo_dia' ? referencia : ate,
      lidoEm,
      verValores: e.verValores,
      atual: { vendas: inteiro(r?.resumo?.vendas), faturado: e.verValores ? reais(r?.resumo?.faturado) : null, ticket: e.verValores ? reais(r?.resumo?.ticketMedio) : null },
      anterior: ra ? { vendas: inteiro(ra?.resumo?.vendas), faturado: e.verValores ? reais(ra?.resumo?.faturado) : null } : null,
      contra: contraDoResumo(tipo, referencia),
      pico: pico && pico.vendas > 0 ? pico : null,
      cancelamentos,
      estoque,
      graficos,
    });
    return resumoTemConteudo(plano) ? plano : null;
  }

  /** O ranking de produtos (`GET /relatorios/ranking-produtos`). */
  private async produtosMaisVendidos(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'relatorios_vendas')) return recusa(SEM_PERMISSAO);
    const conta = await this.diasDaLoja(e, loja.atual);
    const p = periodoDaFerramenta(en, conta.hoje);
    if ('erro' in p) return recusa(p.erro);
    const pontas = recorteDosDias(p, conta.madrugada);
    const quantos = Math.min(15, Math.max(1, inteiro(en.quantos) || 5));
    const ordem = en.ordem === undefined || en.ordem === null || en.ordem === '' ? 'quantidade' : String(en.ordem).trim().toLowerCase();
    if (ordem !== 'quantidade' && ordem !== 'faturamento' && ordem !== 'lucro') return recusa('A ordem é "quantidade", "faturamento" ou "lucro".');
    if (ordem === 'faturamento' || ordem === 'lucro') {
      // Por faturamento a lista é a da curva de produtos dos relatórios (`GET /relatorios/produtos`): TODOS os produtos
      // do período, já na ordem do faturamento. Reordenar os mais vendidos por quantidade deixaria de fora o produto
      // caro que vendeu pouco.
      if (!e.verValores) return recusa(`O perfil desta pessoa no Regem não mostra valores em reais: não dá para ordenar por ${ordem}.`);
      const curva: any = await this.relatorios.produtos(e.tenantId, pontas.de, pontas.ate, true, loja.atual);
      const daCurva = (curva?.itens ?? []) as any[];
      // Por lucro: o produto sem custo (sem ficha técnica) vai para o fim — não dá para saber o lucro dele.
      const todos = ordem === 'lucro' ? [...daCurva].sort((a, b) => (b.lucro ?? -Infinity) - (a.lucro ?? -Infinity)) : daCurva;
      const semCusto = daCurva.filter((i) => i.lucro === null || i.lucro === undefined).length;
      return {
        ok: true,
        dados: {
          loja: loja.nome,
          periodo: p.rotulo,
          ...comoContei(p, conta),
          ordenadoPor: ordem,
          produtosVendidosNoPeriodo: todos.length,
          ...(semCusto ? { semCusto: `${semCusto} produto(s) sem custo cadastrado (sem ficha técnica): ficam sem lucro e margem${ordem === 'lucro' ? ', no fim da lista' : ''}.` } : {}),
          comoLerAClasse: 'Classe A = os produtos que somam os primeiros 80% do faturamento; B = até 95%; C = o resto.',
          produtos: todos.slice(0, quantos).map((i, n) => ({
            posicao: n + 1,
            produto: String(i.descricao ?? ''),
            quantidade: quantidade(i.qtd),
            faturamento: reais(i.faturamento),
            custo: reais(i.custo),
            lucro: reais(i.lucro),
            margemPct: i.margemPct ?? null,
            classe: i.classe ?? null,
          })),
        },
      };
    }
    const r: any = await this.relatorios.rankingProdutos(e.tenantId, pontas.de, pontas.ate, e.verValores, loja.atual);
    const itens = ((r?.itens ?? []) as any[]).slice(0, quantos);
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        periodo: p.rotulo,
        ...comoContei(p, conta),
        ordenadoPor: 'quantidade',
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
        produtos: itens.map((i, n) => ({
          posicao: n + 1,
          produto: String(i.descricao ?? ''),
          quantidade: quantidade(i.qtd),
          faturamento: reais(i.faturamento),
          noDelivery: quantidade(i.qtdDelivery),
          noBalcao: quantidade(i.qtdBalcao),
        })),
      },
    };
  }

  /**
   * M3c — o que a venda baixou de UM insumo no período (conversas 15 e 16 da versão 3 do protótipo; decisão 10). O total
   * é o que a venda REALMENTE baixou: a saída de venda de cada comanda fechada no período, menos o que voltou no estorno —
   * a MESMA definição de venda dos relatórios (comanda fechada, pela hora do fechamento, no fuso da loja). "De onde saiu"
   * é a ficha de cada produto vendido, explodida pela mesma conta da baixa (`VendasService.consumoPorUnidade`); o que a
   * ficha não explica fica em "outros". Um dia → por hora (e, sendo hoje, a comparação com o mesmo dia das 4 semanas
   * anteriores até a mesma hora); mais de um → por dia.
   */
  private async insumoVendido(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const lido = await this.relatorioDaConversa(e, en, loja);
    if ('parou' in lido) return lido.parou;
    const { r, insumo, p, p2 } = lido;
    const querPdf = en.pdf === true || en.pdf === 'true';
    // M3c.3: a imagem do gráfico vai na conversa junto da resposta (o MESMO plano do PDF), quando há o que mostrar.
    const plano = planoDoPdfDoInsumo(r, { empresa: e.empresa, pedidoPor: e.nome, geradoEm: new Date().toISOString() });
    const grafico: GraficoDaConversa = { titulo: plano.titulo, numeros: plano.numeros, grafico: plano.grafico, cabecalho: plano.cabecalho };
    const comImagem = valeAImagem(grafico);
    return {
      ok: true,
      dados: {
        ...dadosDoRelatorio(r),
        ...(comImagem ? { grafico: 'A imagem do gráfico vai junto da sua resposta, pelo Regem: não descreva as barras uma a uma, diga só o que importa.' } : {}),
        ...(querPdf ? { pdf: 'O PDF deste relatório vai logo depois da sua resposta, pelo Regem: diga que ele vai em seguida.' } : {}),
      },
      anexo: {
        pedido: { insumoId: insumo.id, de: p.de, ate: p.ate, loja: loja.atual, compararDe: p2?.de ?? null, compararAte: p2?.ate ?? null },
        enviarPdf: querPdf,
        ...(comImagem ? { grafico } : {}),
      },
    };
  }

  /**
   * O relatório de um insumo como a CONVERSA o pede (o insumo pelo nome que a pessoa disse, o período e a comparação): a
   * permissão, as datas e o insumo conferidos no escopo de quem pergunta. A consulta (`insumo_vendido`) e o link para
   * encaminhar leem por aqui — os dois mostram os mesmos números. `parou` = a recusa ou a pergunta de volta ("qual insumo?").
   */
  private async relatorioDaConversa(
    e: EscopoDoMister,
    en: Record<string, unknown>,
    loja: { atual: string | null; nome: string },
  ): Promise<
    | { r: RelatorioDoInsumo; insumo: { id: string; nome: string; unidade: string }; p: { de: string; ate: string; rotulo: string }; p2: { de: string; ate: string; rotulo: string } | null }
    | { parou: ResultadoDaFerramenta }
  > {
    if (!this.pode(e, 'estoque') && !this.pode(e, 'relatorios_vendas')) return { parou: recusa(SEM_PERMISSAO) };
    const { hoje } = await this.diasDaLoja(e, loja.atual);
    const p = periodoDaFerramenta(en, hoje, 'hoje');
    if ('erro' in p) return { parou: recusa(p.erro) };
    // M3c.2: "compara com outubro" — o outro período, pelas duas datas.
    let p2: { de: string; ate: string; rotulo: string } | null = null;
    if (en.compararDe !== undefined || en.compararAte !== undefined) {
      const c = periodoDaFerramenta({ de: en.compararDe, ate: en.compararAte ?? en.compararDe }, hoje);
      if ('erro' in c) return { parou: recusa(`O período da comparação: ${c.erro}`) };
      p2 = c;
    }
    const insumos = linhas(
      await this.db.execute(sql`
        select id::text as id, nome, nome_comercial as "nomeComercial", unidade_medida as "unidade" from item_estoque
         where tenant_id = ${e.tenantId}::uuid and deleted_at is null
         order by nome limit 2000`),
    );
    const achado = acharInsumo(en.insumo, insumos);
    if (achado.tipo === 'nenhum') return { parou: recusa(`Não achei esse insumo no estoque. Pergunte o nome como está em Estoque › Produtos.`) };
    if (achado.tipo === 'escolher')
      return { parou: { ok: true, dados: { precisaEscolher: achado.opcoes, siga: 'Pergunte qual destes insumos a pessoa quis dizer, com os nomes como vieram, e consulte de novo com o escolhido.' } } };
    const achadoNoEstoque = insumos.find((i) => i.id === achado.id)!;
    // Como vieram do cadastro (a mesma leitura de antes de a consulta e o link dividirem este caminho).
    const insumo: { id: string; nome: string; unidade: string } = { id: achadoNoEstoque.id, nome: achadoNoEstoque.nome, unidade: achadoNoEstoque.unidade };
    return { r: await this.lerRelatorioDoInsumo(e, insumo, p, loja, p2), insumo, p, p2 };
  }

  /**
   * A leitura do relatório de um insumo (M3c): a MESMA para a resposta da conversa, o PDF e o toque em "PDF". O total é o
   * que a venda REALMENTE baixou (a saída de venda de cada comanda fechada no período, menos o estorno — a definição de
   * venda dos relatórios: comanda fechada, pela hora do fechamento, no fuso da loja). "De onde saiu" é a ficha de cada
   * produto vendido, pela mesma conta da baixa (`VendasService.consumoPorUnidade`); o resto vai em "outros".
   */
  private async lerRelatorioDoInsumo(
    e: EscopoDoMister,
    insumo: { id: string; nome: string; unidade: string },
    p: { de: string; ate: string; rotulo: string },
    loja: { atual: string | null; nome: string },
    p2: { de: string; ate: string; rotulo: string } | null,
  ): Promise<RelatorioDoInsumo> {
    const conta = await this.diasDaLoja(e, loja.atual);
    const umDia = p.de === p.ate;
    const ehHoje = umDia && p.de === conta.hoje;
    const agora = horaAgora();
    // As pontas do período, com o dia contado como a loja conta; hoje, até agora — que, depois da meia-noite, já é o dia seguinte do calendário.
    const passouDaMeiaNoite = conta.hoje !== hojeISO();
    const pontas = (q: { de: string; ate: string }) => {
      const r = recorteDosDias(q, conta.madrugada);
      return ehHoje && q.de === q.ate ? { de: r.de, ate: `${passouDaMeiaNoite ? somarDias(q.de, 1) : q.de} ${agora}:59` } : { de: r.de, ate: r.ate.length === 10 ? `${r.ate} 23:59:59` : r.ate };
    };
    const doPeriodo = pontas(p);
    const diaDaVenda = conta.madrugada ? sql`c.fechada_em at time zone ${FUSO_SQL} - make_interval(hours => ${VIRADA_DO_DIA}::int)` : sql`c.fechada_em at time zone ${FUSO_SQL}`;

    // O consumo líquido do insumo por comanda fechada (a saída da venda menos o estorno), agrupado.
    const consumo = (de: string, fim: string, grupo: 'hora' | 'dia' | 'total') =>
      this.db.execute(sql`
        select ${grupo === 'hora' ? sql`extract(hour from c.fechada_em at time zone ${FUSO_SQL})::int` : grupo === 'dia' ? sql`to_char(${diaDaVenda}, 'YYYY-MM-DD')` : sql`0`} as g,
               coalesce(sum(s.quantidade::numeric - coalesce(est.q, 0)), 0)::float as q
          from comanda c
          join movimento_estoque s
            on s.tenant_id = c.tenant_id and s.ref_tipo = 'venda' and s.ref_id = c.id and s.item_id = ${insumo.id}::uuid and s.tipo = 'saida'
          left join lateral (
            select sum(x.quantidade::numeric) as q from movimento_estoque x
             where x.tenant_id = c.tenant_id and x.ref_tipo = 'estorno' and x.ref_id = c.id and x.item_id = ${insumo.id}::uuid and x.tipo = 'entrada'
          ) est on true
         where c.tenant_id = ${e.tenantId}::uuid and c.status = 'fechada' ${sqlUnidade('c.unidade_id', loja.atual)}
           and ${noPeriodo('c.fechada_em', de, fim)}
         group by 1 order by 1`);
    const grupos = linhas(await consumo(doPeriodo.de, doPeriodo.ate, umDia ? 'hora' : 'dia'));
    const total = quantidade(grupos.reduce((a, l) => a + Number(l.q || 0), 0));

    // Os produtos vendidos no período (produto e variação) e o consumo de uma unidade de cada, pela ficha.
    const vendidos = linhas(
      await this.db.execute(sql`
        select ci.produto_id::text as "produtoId", ci.variacao_id::text as "variacaoId",
               coalesce(p.nome, min(ci.descricao)) || coalesce(' · ' || v.nome, '') as nome, sum(ci.quantidade::numeric)::float as q
          from comanda_item ci
          join comanda c on c.id = ci.comanda_id
          left join produto p on p.id = ci.produto_id and p.tenant_id = c.tenant_id
          left join produto_variacao v on v.id = ci.variacao_id and v.tenant_id = c.tenant_id
         where c.tenant_id = ${e.tenantId}::uuid and c.status = 'fechada' ${sqlUnidade('c.unidade_id', loja.atual)}
           and ${noPeriodo('c.fechada_em', doPeriodo.de, doPeriodo.ate)} and ci.produto_id is not null
         group by ci.produto_id, ci.variacao_id, p.nome, v.nome
         order by q desc limit 80`),
    );
    const porUnidade = total > 0 ? await this.vendas.consumoPorUnidade(e.tenantId, vendidos.map((v) => ({ produtoId: v.produtoId, variacaoId: v.variacaoId ?? null }))) : new Map();
    const origem = deOndeSairam(
      total,
      vendidos.map((v) => ({ produto: String(v.nome ?? ''), vendidos: Number(v.q) || 0, porUnidade: porUnidade.get(`${v.produtoId}|${v.variacaoId ?? ''}`)?.get(insumo.id) ?? 0 })),
    );

    // O total em quilos (pela conversão do cadastro) e, num dia, o mesmo dia das 4 semanas anteriores (até a mesma hora, hoje).
    const conversoes = linhas(
      await this.db.execute(sql`
        select unidade_de as "unidadeDe", fator, unidade_para as "unidadePara" from item_conversao
         where tenant_id = ${e.tenantId}::uuid and item_id = ${insumo.id}::uuid`),
    );
    const quilos = emQuilos(total, insumo.unidade, conversoes, insumo.nome);
    let semanas: RelatorioDoInsumo['semanas'] = null;
    if (umDia) {
      const anteriores: number[] = [];
      for (const k of [1, 2, 3, 4]) {
        const dia = somarDias(p.de, -7 * k);
        const deste = pontas({ de: dia, ate: dia });
        const [l] = linhas(await consumo(deste.de, deste.ate, 'total'));
        anteriores.push(Number(l?.q ?? 0));
      }
      const c = comparacaoComAsSemanas(total, anteriores);
      const nomeDoDia = ['domingos', 'segundas', 'terças', 'quartas', 'quintas', 'sextas', 'sábados'][new Date(`${p.de}T12:00:00Z`).getUTCDay()];
      if (c) semanas = { media: c.media, diferencaPct: c.diferencaPct, contra: `${nomeDoDia} anteriores${ehHoje ? ', até a mesma hora' : ''}` };
    }
    // "compara com outubro": o total do outro período (inteiro: um período fechado no passado).
    let comparado: RelatorioDoInsumo['comparado'] = null;
    if (p2) {
      const outro = recorteDosDias(p2, conta.madrugada);
      const [l] = linhas(await consumo(outro.de, conta.madrugada ? outro.ate : `${p2.ate} 23:59:59`, 'total'));
      const total2 = quantidade(Number(l?.q ?? 0));
      const dias = Math.round((Date.parse(`${p2.ate}T12:00:00Z`) - Date.parse(`${p2.de}T12:00:00Z`)) / 86_400_000) + 1;
      comparado = { periodo: p2.rotulo, total: total2, dias, diferencaPct: total2 > 0 ? Math.round(((total - total2) / total2) * 100) : null };
    }
    return {
      loja: loja.nome,
      periodo: p.rotulo,
      ateAs: ehHoje ? agora : null,
      insumo,
      total,
      kg: quilos.kg,
      cercaDeUnidades: quilos.cercaDeUnidades,
      serie: umDia
        ? { por: 'hora', pontos: seriePorHora(grupos.map((l) => ({ hora: Number(l.g), quantidade: Number(l.q) || 0 })), conta.madrugada) }
        : { por: 'dia', pontos: seriePorDia(grupos.map((l) => ({ dia: String(l.g), quantidade: Number(l.q) || 0 })), p.de, p.ate) },
      deOndeSaiu: origem.produtos,
      outros: origem.outros,
      semanas,
      comparado,
    };
  }

  /**
   * M3c.2 — o PDF do relatório de um insumo, refeito NO ESCOPO de quem pede (o toque em "PDF" ou o "manda em PDF"): a
   * permissão, a loja e as datas são conferidas de novo; o insumo tem de ser da empresa da pessoa. Nunca lança por dado
   * torto: devolve a frase para a conversa.
   */
  async pdfDoInsumo(e: EscopoDoMister, pedido: PedidoDoRelatorio): Promise<{ pdf: Buffer; nome: string; legenda: string } | { erro: string }> {
    const r = await this.relatorioDoPedido(e, pedido);
    if ('erro' in r) return r;
    return { pdf: await gerarPdfDoInsumo(r.plano, r.nome), nome: r.nome, legenda: r.plano.titulo };
  }

  /**
   * M3c.4 — a página do relatório no Regem ("Ver no Regem"): o MESMO plano do PDF (os textos, os números e as barras),
   * refeito no escopo de quem abre, com as mesmas conferências do PDF.
   */
  async relatorioDoPedido(e: EscopoDoMister, pedido: PedidoDoRelatorio): Promise<{ plano: PlanoDoPdfDoInsumo; nome: string; relatorio: RelatorioDoInsumo } | { erro: string }> {
    if (e.semLoja) return { erro: SEM_LOJA };
    if (!this.pode(e, 'estoque') && !this.pode(e, 'relatorios_vendas')) return { erro: SEM_PERMISSAO };
    // A loja do pedido tem de ser uma que a pessoa consulta (a presa, ou uma das lojas dela; a loja única = sem filtro).
    let loja: { atual: string | null; nome: string };
    if (e.lojaUnica) loja = { atual: null, nome: e.lojas[0]?.nome ?? e.empresa };
    else if (e.presa) {
      if (pedido.loja && pedido.loja !== e.presa) return { erro: 'Este relatório é de uma loja que você não consulta.' };
      loja = { atual: e.presa, nome: e.lojas[0]?.nome ?? e.empresa };
    } else if (!pedido.loja) loja = { atual: null, nome: 'todas as lojas' };
    else {
      const l = e.lojas.find((x) => x.id === pedido.loja);
      if (!l) return { erro: 'Este relatório é de uma loja que você não consulta.' };
      loja = { atual: l.id, nome: l.nome };
    }
    const { hoje } = await this.diasDaLoja(e, loja.atual);
    const p = periodoDaFerramenta({ de: pedido.de, ate: pedido.ate }, hoje);
    if ('erro' in p) return { erro: p.erro };
    let p2: { de: string; ate: string; rotulo: string } | null = null;
    if (pedido.compararDe) {
      const c = periodoDaFerramenta({ de: pedido.compararDe, ate: pedido.compararAte ?? pedido.compararDe }, hoje);
      if ('erro' in c) return { erro: c.erro };
      p2 = c;
    }
    const [insumo] = linhas(
      await this.db.execute(sql`
        select id::text as id, nome, unidade_medida as "unidade" from item_estoque
         where id = ${pedido.insumoId}::uuid and tenant_id = ${e.tenantId}::uuid and deleted_at is null`),
    );
    if (!insumo) return { erro: 'Este insumo não está mais no estoque.' };
    const r = await this.lerRelatorioDoInsumo(e, insumo, p, loja, p2);
    const plano = planoDoPdfDoInsumo(r, { empresa: e.empresa, pedidoPor: e.nome, geradoEm: new Date().toISOString() });
    return { plano, nome: nomeDoPdfDoInsumo(r, p.de, p.ate), relatorio: r };
  }

  /** O quadro do Delivery (`GET /delivery/pedidos`) e a fila da cozinha (`GET /producao-pedido/fila`), agora. */
  private async pedidosEmAndamento(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const agora = Date.now();
    const dados: Record<string, unknown> = { loja: loja.nome, lidoAs: horaAgora() };

    if (this.pode(e, 'delivery')) {
      // O QUADRO do Delivery (`paraOPainel`, 07/12/2026): o pedido que ainda espera o Pix não chegou à loja, e o código de
      // entrega do cliente não vem.
      const pedidos = ((await this.delivery.listar(e.tenantId, loja.atual, { paraOPainel: true })) as any[]).filter(
        (p) => SITUACAO_DO_DELIVERY[String(p.status)],
      );
      // Encomenda marcada para depois não é pedido parado: conta à parte e não entra no "espera há mais tempo".
      const marcado = (p: any) => {
        const t = p.agendamento instanceof Date ? p.agendamento.getTime() : Date.parse(String(p.agendamento ?? ''));
        return Number.isFinite(t) && t > agora;
      };
      const deAgora = pedidos.filter((p) => !marcado(p));
      const porSituacao: Record<string, number> = {};
      const porPlataforma: Record<string, number> = {};
      for (const p of deAgora) {
        const s = SITUACAO_DO_DELIVERY[String(p.status)];
        porSituacao[s] = (porSituacao[s] ?? 0) + 1;
        const canal = String(p.canal ?? 'outro');
        porPlataforma[canal] = (porPlataforma[canal] ?? 0) + 1;
      }
      // Quem ainda está NA LOJA (não saiu para entrega), o mais antigo primeiro.
      const naLoja = deAgora.filter((p) => p.status !== 'despachado').sort((a, b) => new Date(a.criadoEm).getTime() - new Date(b.criadoEm).getTime());
      const antigo = naLoja[0];
      dados.delivery = {
        emAndamento: deAgora.length,
        porSituacao,
        porPlataforma,
        marcadosParaDepois: pedidos.length - deAgora.length,
        esperaHaMaisTempo: antigo
          ? { comoAparece: pedidoComoNoQuadro(antigo), plataforma: String(antigo.canal ?? ''), numero: antigo.displayId ? String(antigo.displayId) : null, situacao: SITUACAO_DO_DELIVERY[String(antigo.status)], haMinutos: minutosDesde(antigo.criadoEm, agora) }
          : null,
      };
    } else dados.delivery = { aviso: SEM_PERMISSAO };

    const fila: any = await this.producao.filaKds(e.tenantId, { unidadeId: loja.atual ?? undefined, canal: 'todos' });
    const cartoes = ((fila?.pedidos ?? []) as any[]).filter((c) => SITUACAO_DA_COZINHA[String(c.status)]);
    // Um pedido pode ter um cartão por estação: conta-se o PEDIDO, na situação mais atrasada dele.
    const ORDEM = ['recebido', 'preparo', 'pronto'];
    const porPedido = new Map<string, any>();
    for (const c of cartoes) {
      const chave = String(c.comandaId ?? c.id);
      const visto = porPedido.get(chave);
      if (!visto || ORDEM.indexOf(String(c.status)) < ORDEM.indexOf(String(visto.status))) porPedido.set(chave, c);
    }
    const naCozinha: Record<string, number> = {};
    for (const c of porPedido.values()) {
      const s = SITUACAO_DA_COZINHA[String(c.status)];
      naCozinha[s] = (naCozinha[s] ?? 0) + 1;
    }
    const fazendo = [...porPedido.values()].filter((c) => c.status !== 'pronto').sort((a, b) => new Date(a.criadoEm).getTime() - new Date(b.criadoEm).getTime())[0];
    // Atrasados pela MESMA regra do KDS (o vermelho ou o tempo de preparo do próprio pedido), um por pedido.
    const limitesDoKds: LimitesDoKds = { verdeAteMin: Number(fila?.cores?.verdeAteMin) || 5, amareloAteMin: Number(fila?.cores?.amareloAteMin) || 10 };
    const atrasados = [...porPedido.values()]
      .map((c) => ({ c, atraso: c.status === 'pronto' ? null : atrasoNaCozinha(c, agora, limitesDoKds) }))
      .filter((x) => x.atraso)
      .sort((a, b) => b.atraso!.minutos - a.atraso!.minutos);
    const senhaDe = (c: any) => (c.senha != null ? `${c.senhaPrefixo ?? ''}${c.senha}` : c.senhaPlataforma ? String(c.senhaPlataforma) : null);
    // O pedido do canal ligado a cada cartão (pela comanda), para citar como o quadro do Delivery mostra. Venda do balcão
    // não tem pedido de canal: fica a senha.
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const comandas = [...new Set([fazendo, ...atrasados.slice(0, 5).map((x) => x.c)].map((c) => c?.comandaId).filter((id) => typeof id === 'string' && UUID.test(id)))];
    const doQuadro = new Map<string, string>(
      comandas.length
        ? linhas(
            await this.db.execute(sql`
              select distinct on (comanda_id) comanda_id::text as comanda, canal, numero, display_id as "displayId"
                from pedido_externo
               where tenant_id = ${e.tenantId}::uuid and comanda_id in (${sql.join(
                 comandas.map((id) => sql`${id}::uuid`),
                 sql`, `,
               )})
               order by comanda_id, criado_em desc`),
          ).map((x) => [String(x.comanda), pedidoComoNoQuadro(x)])
        : [],
    );
    const comoAparece = (c: any) => (c?.comandaId && doQuadro.get(String(c.comandaId))) || (c?.origem === 'delivery' ? null : `venda do balcão, senha ${senhaDe(c) ?? '—'}`);
    dados.cozinha = {
      pedidos: porPedido.size,
      porSituacao: naCozinha,
      maisAntigoSemFicarPronto: fazendo
        ? {
            comoAparece: comoAparece(fazendo),
            origem: String(fazendo.plataforma || fazendo.origem || ''),
            senhaNaCozinha: senhaDe(fazendo),
            situacao: SITUACAO_DA_COZINHA[String(fazendo.status)],
            haMinutos: minutosDesde(fazendo.criadoEm, agora),
          }
        : null,
      atrasadosAgora: {
        total: atrasados.length,
        regra: `Pela regra do KDS desta loja: verde até ${limitesDoKds.verdeAteMin} min, amarelo até ${limitesDoKds.amareloAteMin} min, depois vermelho; ou passou do tempo de preparo do próprio pedido.`,
        pedidos: atrasados.slice(0, 5).map(({ c, atraso }) => ({
          comoAparece: comoAparece(c),
          origem: String(c.plataforma || c.origem || ''),
          senhaNaCozinha: senhaDe(c),
          situacao: SITUACAO_DA_COZINHA[String(c.status)],
          haMinutos: atraso!.minutos,
          porque: atraso!.motivo === 'passou_do_preparo' ? `passou do tempo de preparo (${atraso!.limiteMin} min)` : `passou do vermelho do KDS (${atraso!.limiteMin} min)`,
        })),
      },
      ...(fila?.nuvemComServidor ? { observacao: 'A fila da cozinha vem do computador do Regem na loja e pode ter alguns segundos de atraso.' } : {}),
    };
    return { ok: true, dados };
  }

  /** O Estoque: abaixo do mínimo (`GET /estoque/itens`) e validades (`GET /estoque/validades`). */
  private async estoqueEmAlerta(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'estoque')) return recusa(SEM_PERMISSAO);
    // Sem valores em R$: aqui só interessam o saldo e o mínimo.
    const itens = ((await this.estoque.listItens(e.tenantId, false, loja.atual)) as any[]).filter((i) => i.abaixoMinimo);
    // A lista inteira não cabe numa mensagem: sai em páginas de 15, e dá para procurar pelo nome.
    const busca = semAcento(en.busca);
    const achados = busca ? itens.filter((i) => semAcento(i.nome).includes(busca)) : itens;
    const paginas = Math.max(1, Math.ceil(achados.length / 15));
    const pagina = Math.min(paginas, Math.max(1, inteiro(en.pagina) || 1));
    const lotes = ((await this.estoque.validades(e.tenantId, loja.atual)) as any[]).filter((l) => l.status === 'vencido' || l.status === 'critico' || l.status === 'atencao');
    const conta = (s: string) => lotes.filter((l) => l.status === s).length;
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        abaixoDoMinimo: {
          total: itens.length,
          ...(busca ? { comOQueFoiProcurado: achados.length } : {}),
          pagina,
          paginas,
          itens: achados.slice((pagina - 1) * 15, pagina * 15).map((i) => ({ item: String(i.nome ?? ''), saldo: quantidade(i.saldo), minimo: quantidade(i.estoqueMinimo), unidade: String(i.unidadeMedida ?? '') })),
          ...(paginas > 1 ? { observacao: `Em ordem alfabética, 15 por página: esta é a página ${pagina} de ${paginas}.` } : {}),
        },
        validades: {
          vencidos: conta('vencido'),
          vencemEmAte2Dias: conta('critico'),
          vencemEmAte5Dias: conta('atencao'),
          lotes: lotes.slice(0, 12).map((l) => ({
            item: String(l.itemNome ?? ''),
            validade: diaDaLinha(l.validade),
            diasParaVencer: inteiro(l.diasParaVencer),
            quantidade: quantidade(l.quantidade),
            unidade: String(l.unidadeMedida ?? ''),
          })),
          ...(lotes.length > 12 ? { observacao: `Lista com os 12 lotes que vencem primeiro, de ${lotes.length}.` } : {}),
        },
      },
    };
  }

  /** O Servidor local (só o presidente, como a rota) e os problemas em aberto do vigia que são da loja. */
  private async servidorEIncidentes(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const dados: Record<string, unknown> = { loja: loja.nome, lidoAs: horaAgora() };
    if (e.nivel === 'presidente') {
      const s: any = await this.licenca.minhaLojaServidor(e.tenantId);
      dados.servidor = !s?.instalado
        ? { instalado: false, observacao: 'A empresa não tem servidor instalado na loja: o Regem roda só na nuvem.' }
        : {
            instalado: true,
            comSinalAgora: !!s.online,
            versao: s.versao ? String(s.versao) : null,
            ultimaSincronizacaoHaMinutos: minutosDesde(s.ultimoSync, Date.now()),
            // Z-L5 (auditoria do Edge 345cb252): pela régua da tela (V74) — a cópia velha, o servidor sem notícia e a cópia sem a
            // soma de integridade não saem "em dia".
            copiaDeSeguranca: copiaDeSegurancaParaOMister(s, Date.now()),
            precisaDeManutencao: !!s.precisaManutencao,
            ...(e.lojaUnica ? {} : { observacao: 'A empresa tem mais de uma loja: esta é a situação do servidor instalado mais recente.' }),
          };
    } else dados.servidor = { aviso: 'A situação do servidor é mostrada só ao presidente.' };

    try {
      // Só o que é da loja resolver (o que é da distribuição não aparece para a loja). Loja escolhida: a dela e o que
      // não tem loja marcada (V4).
      const daLoja = loja.atual ? sql`and (unidade_id = ${loja.atual}::uuid or unidade_id is null)` : sql``;
      const abertos = linhas(
        await this.db.execute(sql`
          select regra, gravidade, vezes, to_char(primeira_em at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as desde, count(*) over ()::int as total
            from vigia_incidente
           where tenant_id = ${e.tenantId}::uuid and situacao = 'aberto' and publico in ('loja', 'ambos') ${daLoja}
           order by case gravidade when 'critico' then 0 else 1 end, primeira_em
           limit 20`),
      );
      dados.problemasEmAberto = {
        total: abertos.length ? inteiro(abertos[0].total) : 0,
        lista: abertos.map((i) => ({ problema: PROBLEMA_DO_VIGIA[String(i.regra)] ?? String(i.regra), gravidade: i.gravidade === 'critico' ? 'crítico' : 'atenção', desde: String(i.desde), vezesVisto: inteiro(i.vezes) })),
      };
    } catch (err: any) {
      if (!semTabela(err)) throw err;
      // Vazio é diferente de "não li" (V37): banco sem a tabela do vigia não é "nenhum problema".
      dados.problemasEmAberto = { aviso: 'Não consegui ler os problemas em aberto agora.' };
    }
    return { ok: true, dados };
  }

  /**
   * Os tempos dos pedidos de um período, para "o delivery está demorando?" e "quanto tempo leva a cozinha?": do aceite,
   * até ficar pronto, até sair e até entregar (os pedidos dos canais) e a fila e o preparo na cozinha — a média e o tempo
   * dos 10% mais lentos. Não há tela com isto: a consulta é do Mister, sobre os horários que o pedido e o cartão já
   * guardam. Encomenda fica de fora (o tempo dela não é espera); tempo negativo ou acima de 12 horas é dado torto.
   */
  private async temposDosPedidos(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const conta = await this.diasDaLoja(e, loja.atual);
    const p = periodoDaFerramenta(en, conta.hoje, 'hoje');
    if ('erro' in p) return recusa(p.erro);
    const { de: ini, fimExclusivo: fim } = recorteDosDias(p, conta.madrugada);
    /** As três colunas de uma medida (média, os 10% mais lentos, quantos) sobre a coluna de minutos `m` e a de válido `v`. */
    const medida = (nome: string) =>
      sql.raw(`round((avg(m_${nome}) filter (where v_${nome}))::numeric, 1)::float8 as "${nome}Media",
        round((percentile_cont(0.9) within group (order by m_${nome}) filter (where v_${nome}))::numeric, 1)::float8 as "${nome}Lentos",
        (count(*) filter (where v_${nome}))::int as "${nome}N"`);
    const entre = (nome: string, de: string, ate: string, onde = 'true') =>
      sql.raw(`extract(epoch from (${ate} - ${de})) / 60.0 as m_${nome},
        (${ate} is not null and ${ate} >= ${de} and ${ate} - ${de} < interval '12 hours' and ${onde}) as v_${nome}`);
    const tres = (l: any, nome: string) => ({ mediaMin: l?.[`${nome}Media`] ?? null, osMaisLentosMin: l?.[`${nome}Lentos`] ?? null, pedidos: Number(l?.[`${nome}N`]) || 0 });
    const dados: Record<string, unknown> = {
      loja: loja.nome,
      periodo: p.rotulo,
      comoLer: '"osMaisLentosMin" é o tempo a partir do qual estão os 10% de pedidos mais lentos; "pedidos" é quantos entraram na conta. Encomendas ficam de fora.',
    };

    if (this.pode(e, 'delivery')) {
      const porCanal = linhas(
        await this.db.execute(sql`
          select canal, count(*)::int as pedidos, ${medida('aceite')}, ${medida('pronto')}, ${medida('saiu')}, ${medida('entregue')}
            from (
              select coalesce(pe.canal, 'outro') as canal,
                     ${entre('aceite', 'pe.criado_em', 'pe.confirmado_em')},
                     ${entre('pronto', 'pe.criado_em', 'pe.pronto_em')},
                     ${entre('saiu', 'pe.criado_em', 'pe.despachado_em', "pe.tipo <> 'retirada'")},
                     ${entre('entregue', 'pe.criado_em', 'coalesce(pe.entregue_em, pe.concluido_em)', "pe.tipo <> 'retirada'")}
                from pedido_externo pe
               where pe.tenant_id = ${e.tenantId}::uuid and pe.deleted_at is null and pe.agendamento is null and ${pedidoVale('pe')}
                 ${sqlUnidadeOuRede('pe.unidade_id', loja.atual)} and ${noPeriodoAte('pe.criado_em', ini, fim)}
            ) x
           group by grouping sets ((canal), ())
           order by canal nulls first`),
      );
      const total = porCanal.find((l) => l.canal === null);
      dados.pedidosDosCanais = {
        pedidos: Number(total?.pedidos) || 0,
        doAceite: tres(total, 'aceite'),
        ateFicarPronto: tres(total, 'pronto'),
        ateSairParaEntrega: tres(total, 'saiu'),
        ateEntregar: tres(total, 'entregue'),
        porCanal: porCanal
          .filter((l) => l.canal !== null)
          .map((l) => ({ canal: CANAL_NA_TELA[String(l.canal)] ?? String(l.canal), pedidos: Number(l.pedidos) || 0, ateFicarPronto: tres(l, 'pronto'), ateEntregar: tres(l, 'entregue') })),
      };
    } else dados.pedidosDosCanais = { aviso: SEM_PERMISSAO };

    // A cozinha: o tempo na fila (até começar) e o preparo (até ficar pronto), pelo cartão de cada estação.
    const cozinha = linhas(
      await this.db.execute(sql`
        select onde, count(*)::int as cartoes, ${medida('fila')}, ${medida('preparo')}, ${medida('total')}
          from (
            select case when pp.origem = 'delivery' then 'delivery' else 'balcão e mesas' end as onde,
                   ${entre('fila', 'pp.criado_em', 'pp.iniciado_em')},
                   ${entre('preparo', 'pp.iniciado_em', 'pp.pronto_em')},
                   ${entre('total', 'pp.criado_em', 'pp.pronto_em')}
              from producao_pedido pp
             where pp.tenant_id = ${e.tenantId}::uuid and pp.destino_tipo = 'kds' and pp.status <> 'cancelado'
               ${sqlUnidade('pp.unidade_id', loja.atual)} and ${noPeriodoAte('pp.criado_em', ini, fim)}
               and not exists (select 1 from pedido_externo ag where ag.tenant_id = pp.tenant_id and ag.comanda_id = pp.comanda_id and ag.agendamento is not null)
          ) x
         group by grouping sets ((onde), ())
         order by onde nulls first`),
    );
    const daCozinha = cozinha.find((l) => l.onde === null);
    dados.cozinha = {
      cartoes: Number(daCozinha?.cartoes) || 0,
      naFilaAteComecar: tres(daCozinha, 'fila'),
      preparando: tres(daCozinha, 'preparo'),
      daEntradaAtePronto: tres(daCozinha, 'total'),
      porOrigem: cozinha.filter((l) => l.onde !== null).map((l) => ({ origem: String(l.onde), cartoes: Number(l.cartoes) || 0, daEntradaAtePronto: tres(l, 'total') })),
      ...(daCozinha && Number(daCozinha.cartoes) > 0 ? {} : { observacao: 'Nenhum cartão no KDS neste período: a cozinha não usa o KDS ou não houve pedido.' }),
    };
    return { ok: true, dados };
  }

  /**
   * A história de um pedido, para "por que o pedido X atrasou": os horários de cada etapa (chegou, aceito, entrou na
   * cozinha, começou, pronto, saiu, entregue), as estações da cozinha por onde passou e onde demorou. Procura nos
   * últimos 3 dias da loja, pelo número do canal, pelo número do dia ou pela senha da cozinha (B12, D12).
   */
  private async historiaDoPedido(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const n = numeroDoPedido(en.numero);
    if (!n) return recusa('Diga o número do pedido (o do canal, o número do dia ou a senha da cozinha, como D12).');
    const recentes = sql`> now() - interval '3 days'`;
    // 1) O pedido dos canais, na ordem do dono (22/12/2026, `common/pedido-pelo-numero.ts`): a numeração do Regem (o número do
    //    dia, ou o código do pedido feito no Regem); sem nada dela, o código de outra plataforma (display_id).
    const { linhas: doCanal } = await procurarPeloNumero(numeroDoPedidoDoMister(n), colunasDoApelido('pe'), async (onde) =>
      linhas(
        await this.db.execute(sql`
          select pe.id, pe.canal, pe.display_id as "displayId", pe.numero, pe.tipo, pe.status, pe.comanda_id as "comandaId",
                 pe.criado_em as "criadoEm", pe.confirmado_em as "confirmadoEm", pe.pronto_em as "prontoEm",
                 pe.despachado_em as "despachadoEm", pe.entregue_em as "entregueEm", pe.concluido_em as "concluidoEm",
                 pe.cancelado_em as "canceladoEm", pe.agendamento, left(pe.motivo_cancelamento, 120) as motivo
            from pedido_externo pe
           where pe.tenant_id = ${e.tenantId}::uuid and pe.deleted_at is null ${sqlUnidadeOuRede('pe.unidade_id', loja.atual)}
             and pe.criado_em ${recentes}
             and ${onde}
           order by pe.criado_em desc
           limit 6`),
      ),
    );
    // 2) Sem pedido de canal: o cartão da cozinha pela senha (a venda do balcão e da mesa não tem pedido de canal).
    const cartoesPelaSenha = doCanal.length
      ? []
      : linhas(
          await this.db.execute(sql`
            select distinct on (coalesce(pp.comanda_id, pp.id)) pp.comanda_id as "comandaId", pp.id, pp.origem, pp.plataforma, pp.criado_em as "criadoEm",
                   coalesce(pp.senha_prefixo, '') || coalesce(pp.senha::text, '') as senha
              from producao_pedido pp
             where pp.tenant_id = ${e.tenantId}::uuid ${sqlUnidade('pp.unidade_id', loja.atual)} and pp.criado_em ${recentes}
               and (upper(coalesce(pp.senha_prefixo, '') || coalesce(pp.senha::text, '')) = ${n} or pp.senha::text = ${n} or upper(pp.senha_plataforma) = ${n})
             order by coalesce(pp.comanda_id, pp.id), pp.criado_em desc
             limit 6`),
        );
    const achados = doCanal.length || cartoesPelaSenha.length;
    if (!achados) return recusa(`Não achei pedido com o número ${n} nos últimos 3 dias em ${loja.nome}.`);
    if (achados > 1) {
      // Mais de um com o mesmo número (o número do dia volta a 1 todo dia): a pessoa escolhe.
      const lista = doCanal.length
        ? doCanal.map((p) => ({ comoAparece: pedidoComoNoQuadro(p), canal: String(p.canal ?? ''), numero: String(p.displayId ?? p.numero ?? ''), chegou: dataHoraCurta(p.criadoEm), situacao: SITUACAO_DO_PEDIDO[String(p.status)] ?? String(p.status) }))
        : cartoesPelaSenha.map((c) => ({ origem: String(c.plataforma || c.origem || ''), senha: String(c.senha ?? ''), chegou: dataHoraCurta(c.criadoEm) }));
      return { ok: true, dados: { loja: loja.nome, maisDeUmPedido: lista, observacao: 'Pergunte qual deles, pelo horário em que chegou.' } };
    }

    const pe = doCanal[0] ?? null;
    if (pe && !this.pode(e, 'delivery')) return recusa(SEM_PERMISSAO);
    const comandaId: string | null = pe ? (pe.comandaId ?? null) : (cartoesPelaSenha[0].comandaId ?? null);
    const cartaoSolto: string | null = pe ? null : comandaId ? null : String(cartoesPelaSenha[0].id);

    // Os cartões da cozinha do pedido (um por estação), com o nome da estação em que está e das que já passou.
    const cartoes =
      comandaId || cartaoSolto
        ? linhas(
            await this.db.execute(sql`
              select pp.id, pp.status, pp.criado_em as "criadoEm", pp.iniciado_em as "iniciadoEm", pp.pronto_em as "prontoEm",
                     pp.entregue_em as "entregueEm", pp.tempo_preparo_min as "tempoPreparoMin", pp.estacoes,
                     coalesce(pp.senha_prefixo, '') || coalesce(pp.senha::text, '') as senha,
                     eq.nome as estacao, st.nome as setor
                from producao_pedido pp
                left join equipamento eq on eq.id = pp.destino_equipamento_id and eq.tenant_id = pp.tenant_id
                left join setor st on st.id = pp.setor_id and st.tenant_id = pp.tenant_id
               where pp.tenant_id = ${e.tenantId}::uuid and pp.destino_tipo = 'kds'
                 and ${comandaId ? sql`pp.comanda_id = ${comandaId}::uuid` : sql`pp.id = ${cartaoSolto}::uuid`}
               order by pp.criado_em`),
          )
        : [];
    const idsDasEstacoes = [...new Set(cartoes.flatMap((c) => lerEstacoes(c.estacoes).map((x) => x.kds)))];
    const nomes = idsDasEstacoes.length
      ? new Map(
          linhas(
            await this.db.execute(sql`select id::text as id, nome from equipamento where tenant_id = ${e.tenantId}::uuid and id in (${sql.join(
              idsDasEstacoes.map((i) => sql`${i}::uuid`),
              sql`, `,
            )})`),
          ).map((x) => [String(x.id), String(x.nome)]),
        )
      : new Map<string, string>();
    const limites = (await this.producao.getCores(e.tenantId, loja.atual)) as LimitesDoKds;
    const agora = Date.now();
    const encomendaPara = pe?.agendamento ?? null;
    const quando = (v: unknown) => (v ? dataHoraCurta(v) : null);
    const data = (v: unknown): Date | null => (v ? new Date(v as any) : null);
    const minimo = (campo: string) => cartoes.map((c) => data(c[campo])).filter((d): d is Date => !!d && !Number.isNaN(d.getTime())).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const maximo = (campo: string) => cartoes.map((c) => data(c[campo])).filter((d): d is Date => !!d && !Number.isNaN(d.getTime())).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    const etapas: EtapaDoPedido[] = [
      { etapa: 'chegou', em: data(pe?.criadoEm) ?? minimo('criadoEm') },
      ...(pe ? [{ etapa: 'aceito', em: data(pe.confirmadoEm) }] : []),
      { etapa: 'entrou na cozinha', em: minimo('criadoEm') },
      { etapa: 'começou a ser feito', em: minimo('iniciadoEm') },
      { etapa: 'ficou pronto', em: data(pe?.prontoEm) ?? (cartoes.length && cartoes.every((c) => c.prontoEm || c.status === 'entregue') ? maximo('prontoEm') : null) },
      ...(pe ? [{ etapa: 'saiu para entrega', em: data(pe.despachadoEm) }, { etapa: 'entregue', em: data(pe.entregueEm) ?? data(pe.concluidoEm) }] : []),
    ];
    const conta = ondeDemorou(etapas);
    const naCozinhaAgora = cartoes.filter((c) => c.status === 'recebido' || c.status === 'preparo');

    return {
      ok: true,
      dados: {
        loja: loja.nome,
        pedido: pe
          ? {
              comoAparece: pedidoComoNoQuadro(pe),
              ...(cartoes.length && cartoes[0].senha ? { senhaNaCozinha: String(cartoes[0].senha) } : {}),
              canal: String(pe.canal ?? ''),
              numero: String(pe.displayId ?? pe.numero ?? ''),
              tipo: pe.tipo === 'retirada' ? 'retirada' : 'entrega',
              situacao: SITUACAO_DO_PEDIDO[String(pe.status)] ?? String(pe.status),
              ...(pe.status === 'cancelado' ? { cancelado: quando(pe.canceladoEm), motivo: pe.motivo ? String(pe.motivo) : 'sem motivo anotado' } : {}),
            }
          : { comoAparece: `venda do balcão, senha ${String(cartoesPelaSenha[0].senha ?? '')}`, origem: String(cartoesPelaSenha[0].plataforma || cartoesPelaSenha[0].origem || 'balcão'), senha: String(cartoesPelaSenha[0].senha ?? '') },
        ...(encomendaPara ? { encomendaPara: quando(encomendaPara), observacao: `É encomenda: na cozinha o tempo só começa ${PREPARO_DA_ENCOMENDA_MIN} minutos antes do horário marcado.` } : {}),
        horarios: etapas.map((x) => ({ etapa: x.etapa, hora: quando(x.em) })),
        tempoEntreAsEtapas: conta.trechos.map((t) => ({ de: t.de, ate: t.ate, minutos: t.minutos })),
        ondeDemorouMais: conta.maior,
        cozinha: cartoes.map((c) => {
          const atraso = c.status === 'recebido' || c.status === 'preparo' ? atrasoNaCozinha({ ...c, encomendaPara }, agora, limites) : null;
          return {
            estacao: String(c.estacao || c.setor || 'cozinha'),
            situacao: SITUACAO_DA_COZINHA[String(c.status)] ?? (c.status === 'entregue' ? 'entregue' : String(c.status)),
            entrou: quando(c.criadoEm),
            comecou: quando(c.iniciadoEm),
            pronto: quando(c.prontoEm),
            tempoDePreparoPrevistoMin: Number(c.tempoPreparoMin) > 0 ? Number(c.tempoPreparoMin) : null,
            passouAntesPor: lerEstacoes(c.estacoes).map((x) => ({ estacao: nomes.get(x.kds) ?? 'outra estação', prontoAs: quando(x.pronto), ...(x.forcado ? { encerradoNaMao: true } : {}) })),
            ...(atraso ? { atrasadoAgora: { haMinutos: atraso.minutos, porque: atraso.motivo === 'passou_do_preparo' ? `passou do tempo de preparo (${atraso.limiteMin} min)` : `passou do vermelho do KDS (${atraso.limiteMin} min)` } } : {}),
          };
        }),
        ...(cartoes.length ? {} : { semCozinha: 'Este pedido não passou por nenhum KDS (foi só impresso, ou a cozinha não usa o KDS).' }),
        limitesDoKds: { verdeAteMin: limites.verdeAteMin, amareloAteMin: limites.amareloAteMin },
        ...(naCozinhaAgora.length ? { aindaNaCozinha: true } : {}),
      },
    };
  }

  /**
   * Os cancelamentos de um período, com o motivo. Não há uma tela só com isto, então cada parte segue a permissão da
   * tela onde o dado aparece: os pedidos dos canais cancelados (o quadro do Delivery só mostra as últimas horas), as
   * vendas canceladas na loja (a lista de cupons) e os itens removidos de comandas ("Cancelamentos de itens",
   * `GET /vendas/remocoes`). O período é o da OPERAÇÃO (`noPeriodo`), pelo momento do cancelamento.
   */
  private async cancelamentos(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const verPedidos = this.pode(e, 'delivery');
    const verVendas = this.pode(e, 'cupons') || this.pode(e, 'relatorios_vendas');
    const verItens = this.pode(e, 'cancelamentos');
    if (!verPedidos && !verVendas && !verItens) return recusa(SEM_PERMISSAO);
    const conta = await this.diasDaLoja(e, loja.atual);
    const p = periodoDaFerramenta(en, conta.hoje, 'hoje');
    if ('erro' in p) return recusa(p.erro);
    const pontas = recorteDosDias(p, conta.madrugada);
    const { de: ini, fimExclusivo: fim } = pontas;
    const dinheiro = (v: unknown) => (e.verValores ? reais(v) : null);
    const dados: Record<string, unknown> = { loja: loja.nome, periodo: p.rotulo, ...comoContei(p, conta), ...(e.verValores ? {} : { aviso: SEM_VALORES }) };
    const semNome = await this.turnosSemNome(e);
    if (algumSemNome(semNome, p.de, p.ate)) dados.semNome = PORQUE_SEM_NOME;

    if (verPedidos) {
      const quando = 'coalesce(pe.cancelado_em, pe.criado_em)';
      const base = sql`from pedido_externo pe
        where pe.tenant_id = ${e.tenantId}::uuid and pe.status = 'cancelado' and pe.deleted_at is null
          ${sqlUnidadeOuRede('pe.unidade_id', loja.atual)} and ${noPeriodoAte(quando, ini, fim)}`;
      const [total] = linhas(await this.db.execute(sql`select count(*)::int as qtd, coalesce(sum(${brutoPedido('pe')}), 0) as valor ${base}`));
      const porCanal = linhas(await this.db.execute(sql`select pe.canal, count(*)::int as qtd ${base} group by 1 order by 2 desc, 1`));
      const porMotivo = linhas(await this.db.execute(sql`select ${motivoDe('pe')} as motivo, count(*)::int as qtd ${base} group by 1 order by 2 desc, 1 limit 8`));
      const ultimos = linhas(
        await this.db.execute(sql`
          select pe.canal, pe.display_id as numero, ${motivoDe('pe')} as motivo, ${brutoPedido('pe')} as valor,
                 to_char(${sql.raw(quando)} at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as quando
            ${base}
           order by ${sql.raw(quando)} desc
           limit 10`),
      );
      dados.pedidosDosCanais = {
        cancelados: inteiro(total?.qtd),
        valor: dinheiro(total?.valor),
        porCanal: Object.fromEntries(porCanal.map((c) => [String(c.canal ?? 'outro'), inteiro(c.qtd)])),
        porMotivo: porMotivo.map((m) => ({ motivo: String(m.motivo), pedidos: inteiro(m.qtd) })),
        ultimos: ultimos.map((u) => ({ canal: String(u.canal ?? ''), numero: u.numero ? String(u.numero) : null, quando: String(u.quando), motivo: String(u.motivo), valor: dinheiro(u.valor) })),
      };
    } else dados.pedidosDosCanais = { aviso: SEM_PERMISSAO };

    if (verVendas) {
      // Só a venda lançada na loja: a do pedido de canal já está na parte de cima.
      const quando = 'coalesce(c.cancelada_em, c.created_at)';
      const onde = sql`c.tenant_id = ${e.tenantId}::uuid and c.status = 'cancelada' ${sqlUnidade('c.unidade_id', loja.atual)}
          and ${noPeriodoAte(quando, ini, fim)} and not ${comandaEhDeCanal('c')}`;
      const [total] = linhas(await this.db.execute(sql`select count(*)::int as qtd, coalesce(sum(c.total), 0) as valor from comanda c where ${onde}`));
      const porMotivo = linhas(await this.db.execute(sql`select ${motivoDe('c')} as motivo, count(*)::int as qtd from comanda c where ${onde} ${foraDosSemNome(semNome, quando)} group by 1 order by 2 desc, 1 limit 8`));
      const ultimas = linhas(
        await this.db.execute(sql`
          select ${motivoDe('c')} as motivo, c.total as valor, col.nome as quem, ${sql.raw(quando)} as em,
                 to_char(${sql.raw(quando)} at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as quando
            from comanda c
            left join colaborador col on col.id = c.cancelada_por_id and col.tenant_id = c.tenant_id
           where ${onde}
           order by ${sql.raw(quando)} desc
           limit 10`),
      );
      dados.vendasCanceladasNaLoja = {
        canceladas: inteiro(total?.qtd),
        valor: dinheiro(total?.valor),
        porMotivo: porMotivo.map((m) => ({ motivo: String(m.motivo), vendas: inteiro(m.qtd) })),
        ultimas: ultimas.map((u) => ({ quando: String(u.quando), ...(semNomeNaHora(semNome, u.em) ? {} : { quemCancelou: u.quem ? String(u.quem) : null, motivo: String(u.motivo) }), valor: dinheiro(u.valor) })),
      };
    } else dados.vendasCanceladasNaLoja = { aviso: SEM_PERMISSAO };

    if (verItens) {
      const itens = ((await this.vendas.remocoesItens(e.tenantId, pontas.de, pontas.ate, loja.atual)) as any[]).sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());
      dados.itensRemovidosDeComandas = {
        removidos: itens.length,
        ...(itens.length >= 300 ? { observacao: 'A lista do Regem para em 300 itens: pode haver mais no período.' } : {}),
        ultimos: itens.slice(0, 10).map((i) => ({
          quando: dataHoraCurta(i.data),
          item: String(i.descricao ?? '').slice(0, 80),
          ...(semNomeNaHora(semNome, i.data) ? {} : { quemRemoveu: String(i.ator ?? ''), justificativa: String(i.justificativa ?? '').trim().slice(0, 120) || 'sem justificativa' }),
        })),
      };
    } else dados.itensRemovidosDeComandas = { aviso: SEM_PERMISSAO };
    return { ok: true, dados };
  }

  /** Os caixas: Relatórios › Turnos (`GET /relatorios/turnos`) e as operações de caixa (`GET /relatorios/operacoes-caixa`). */
  private async caixasESangrias(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'relatorios_vendas')) return recusa(SEM_PERMISSAO);
    const conta = await this.diasDaLoja(e, loja.atual);
    const hoje = hojeISO();
    const p = periodoDaFerramenta(en, conta.hoje, 'hoje');
    if ('erro' in p) return recusa(p.erro);
    const pontas = recorteDosDias(p, conta.madrugada);
    const agora = Date.now();
    const semNome = await this.turnosSemNome(e);
    const algum = algumSemNome(semNome, p.de, p.ate);
    const turno = (t: any) => {
      const aberto = t.status === 'aberta';
      const minutos = minutosDesde(t.abertaEm, agora);
      const comNome = !semNomeNoTurno(semNome, t.id);
      return {
        caixa: t.origem === 'delivery' ? 'delivery' : 'balcão',
        ...(comNome ? { abertoPor: String(t.abertaPor ?? '') } : {}),
        abertoEm: dataHoraCurta(t.abertaEm),
        ...(aberto
          ? {
              abertoHaHoras: minutos === null ? null : Math.round(minutos / 6) / 10,
              ...(minutos !== null && minutos >= 48 * 60 ? { abertoHaDias: Math.floor(minutos / 1440) } : {}),
              // A regra do caixa (`common/turno.ts`): passou de 24 h, o Regem pede o fechamento (não trava a venda).
              passouDe24Horas: idadeDoTurno(t.abertaEm, agora).passouDoLimite,
            }
          : { ...(comNome ? { fechadoPor: String(t.fechadaPor ?? '') } : {}), fechadoEm: dataHoraCurta(t.fechadaEm) }),
        abertura: reais(t.abertura),
        // A venda e o estorno do turno lado a lado (REL-R1-02): o Pix estornado no mesmo turno não fica como venda.
        vendas: reais(t.vendas),
        estornos: reais(t.estornos),
        sangrias: reais(t.sangrias),
        suprimentos: reais(t.suprimentos),
        ...(aberto ? {} : { esperado: reais(t.esperado), informado: reais(t.informado), diferenca: reais(t.diferenca) }),
      };
    };
    // Abertos AGORA, de qualquer idade: o relatório lista o turno pelo dia em que ABRIU, então a janela começa no dia do
    // caixa aberto mais antigo da loja (um caixa esquecido há meses tem de aparecer — ERR-462).
    const [maisAntigo] = linhas(
      await this.db.execute(sql`
        select to_char(min(aberta_em) at time zone ${FUSO_SQL}, 'YYYY-MM-DD') as dia
          from caixa_sessao where tenant_id = ${e.tenantId}::uuid and status = 'aberta' ${sqlUnidade('unidade_id', loja.atual)}`),
    );
    const desde = maisAntigo?.dia ? String(maisAntigo.dia) : null;
    const recentes: any = desde ? await this.relatorios.turnos(e.tenantId, desde < hoje ? desde : hoje, hoje, e.verValores, loja.atual) : { turnos: [] };
    const abertos = ((recentes?.turnos ?? []) as any[]).filter((t) => t.status === 'aberta');
    const doPeriodo: any = await this.relatorios.turnos(e.tenantId, pontas.de, pontas.ate, e.verValores, loja.atual);
    const turnos = (doPeriodo?.turnos ?? []) as any[];
    const fechados = turnos.filter((t) => t.status !== 'aberta');
    const operacoes: any = await this.relatorios.operacoesCaixa(e.tenantId, pontas.de, pontas.ate, e.verValores, loja.atual);
    const gastos = resumirRetiradas(await lerRetiradas(this.db, { tenantId: e.tenantId, inicio: pontas.de, fim: pontas.ate, unidade: loja.atual }), e.verValores);
    const parte = (s: SomaDaRetirada) => ({ valor: e.verValores ? s.centavos / 100 : null, retiradas: s.n });
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        periodo: p.rotulo,
        lidoAs: horaAgora(),
        ...comoContei(p, conta),
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
        ...(algum ? { semNome: PORQUE_SEM_NOME } : {}),
        abertosAgora: abertos.map(turno),
        turnosAbertosNoPeriodo: {
          total: turnos.length,
          fechados: fechados.length,
          fechadosComDiferenca: e.verValores ? fechados.filter((t) => Math.abs(Number(t.diferenca) || 0) >= 0.01).length : null,
          lista: turnos.slice(0, 10).map(turno),
          ...(turnos.length > 10 ? { observacao: `Lista com 10 de ${turnos.length} turnos.` } : {}),
        },
        sangriasESuprimentos: {
          sangrias: reais(operacoes?.movimentosTotal?.sangrias),
          suprimentos: reais(operacoes?.movimentosTotal?.suprimentos),
          porOperador: algum ? undefined : ((operacoes?.movimentos ?? []) as any[]).map((m) => ({
            operador: String(m.operador ?? ''),
            sangrias: reais(m.sangrias),
            quantasSangrias: inteiro(m.qtdSangrias),
            suprimentos: reais(m.suprimentos),
            quantosSuprimentos: inteiro(m.qtdSuprimentos),
          })),
        },
        // Financeiro › Sangrias e gastos: a mesma leitura da tela (`sangrias.leitura.ts`).
        gastosPeloCaixa: {
          ...parte(gastos.gastos),
          porGrupo: gastos.grupos.map((g) => ({ grupo: g.grupo, ...parte(g), tipos: g.tipos.map((t) => ({ tipo: t.nome, ...parte(t) })) })),
          guardado: parte(gastos.guardado),
          semTipo: parte(gastos.semTipo),
          comoContei: 'Gasto: a sangria com um tipo que a loja marcou como gasto e o "Pagar entregador" do Delivery. Guardado não é gasto. Sem tipo fica fora dos gastos até alguém dizer o tipo em Financeiro › Sangrias e gastos.',
        },
      },
    };
  }

  /**
   * Etapa 3 de 24/11 (o dono): a agenda das encomendas — os pedidos com dia e hora marcados (os de Delivery › Encomendas) e as
   * encomendas de atacado (as ordens de produção da venda), por dia da LOJA, com o que produzir. O nome e o telefone do cliente
   * nunca vão ao modelo.
   */
  private async agendaDeEncomendas(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'delivery')) return recusa(SEM_PERMISSAO);
    const hoje = hojeISO();
    const lerDia = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);
    const de = lerDia(en.de) ?? hoje;
    const ate = lerDia(en.ate) ?? somarDias(de, 6);
    if (ate < de) return recusa('O fim do período vem antes do início.');
    if (diasEntre(de, ate).length > 31) return recusa('Peça no máximo 31 dias de cada vez.');
    const LIMITE = 150;
    const pedidos = linhas(
      await this.db.execute(sql`
        select pe.canal, pe.display_id as "displayId", pe.numero, pe.status, pe.tipo,
               to_char(${noFuso('pe.agendamento')}, 'YYYY-MM-DD') as dia, to_char(${noFuso('pe.agendamento')}, 'HH24:MI') as hora,
               pe.total::float8 as total, (pe.pago or pe.pago_online) as pago,
               (select coalesce(jsonb_agg(jsonb_build_object('nome', coalesce(nullif(btrim(i->>'descricao'), ''), nullif(btrim(i->>'nome'), ''), 'item'), 'quantidade', i->>'quantidade')), '[]'::jsonb)
                  from jsonb_array_elements(case when jsonb_typeof(pe.itens) = 'array' then pe.itens else '[]'::jsonb end) i) as itens
          from pedido_externo pe
         where pe.tenant_id = ${e.tenantId}::uuid and pe.deleted_at is null and pe.agendamento is not null and pe.status <> 'cancelado'
           and ${noPeriodo('pe.agendamento', `${de} 00:00:00`, `${ate} 23:59:59.999`)}
           ${sqlUnidadeOuRede('pe.unidade_id', loja.atual)}
         order by pe.agendamento
         limit ${LIMITE + 1}`),
    );
    const atacado = linhas(
      await this.db.execute(sql`
        select op.data_entrega::text as dia, f.nome as produto, op.quantidade_planejada::float8 as quantidade, op.unidade, op.status
          from ordem_producao op
          join ficha_tecnica f on f.id = op.ficha_id
         where op.tenant_id = ${e.tenantId}::uuid and op.origem = 'encomenda_atacado' and op.status <> 'cancelada'
           and op.data_entrega between ${de}::date and ${ate}::date ${sqlUnidade('op.unidade_id', loja.atual)}
         order by op.data_entrega, f.nome
         limit 200`),
    );
    const qtd = (v: unknown) => {
      const n = Number(String(v ?? '').replace(',', '.'));
      return Number.isFinite(n) && n > 0 ? n : 1;
    };
    const mostrar = pedidos.slice(0, LIMITE);
    const dias = diasEntre(de, ate)
      .map((d) => {
        const doDia = mostrar.filter((p) => p.dia === d);
        const deAtacado = atacado.filter((o) => String(o.dia).slice(0, 10) === d);
        const produzir = new Map<string, number>();
        for (const p of doDia) for (const i of (p.itens as any[]) ?? []) produzir.set(String(i.nome), (produzir.get(String(i.nome)) ?? 0) + qtd(i.quantidade));
        return {
          dia: diaComSemana(d),
          pedidos: doDia.length,
          ...(doDia.length
            ? {
                produzir: [...produzir.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([item, quantidade]) => ({ item, quantidade })),
                lista: doDia.map((p) => ({
                  hora: String(p.hora),
                  pedido: pedidoComoNoQuadro(p),
                  como: p.tipo === 'retirada' ? 'retirada' : p.tipo === 'local' ? 'no local' : 'entrega',
                  situacao: SITUACAO_DO_PEDIDO[String(p.status)] ?? String(p.status),
                  pago: !!p.pago,
                  ...(e.verValores ? { total: reais(p.total) } : {}),
                  itens: ((p.itens as any[]) ?? []).map((i) => `${qtd(i.quantidade)}× ${i.nome}`).join('; '),
                })),
              }
            : {}),
          ...(deAtacado.length
            ? { atacado: deAtacado.map((o) => ({ produto: String(o.produto), quantidade: `${Number(o.quantidade)} ${o.unidade ?? 'un'}`, situacao: String(o.status).replace(/_/g, ' ') })) }
            : {}),
        };
      })
      .filter((d) => d.pedidos > 0 || d.atacado);
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        de: diaComSemana(de),
        ate: diaComSemana(ate),
        encomendas: mostrar.length,
        encomendasDeAtacado: atacado.length,
        ...(e.verValores ? { valorDasEncomendas: reais(mostrar.reduce((s, p) => s + Number(p.total ?? 0), 0)), aReceber: reais(mostrar.filter((p) => !p.pago).reduce((s, p) => s + Number(p.total ?? 0), 0)) } : { aviso: SEM_VALORES }),
        ...(pedidos.length > LIMITE ? { maisDe: LIMITE, observacao: `Há mais de ${LIMITE} encomendas no período: peça menos dias.` } : {}),
        dias,
        comoLer: 'Cada dia traz o que produzir (a soma dos itens das encomendas) e a lista na ordem da hora. "atacado" são as ordens de produção das vendas de atacado. O nome do cliente não vem.',
      },
    };
  }

  // ───────────────────────────── etapa 9 de 24/11: auditoria, manutenção, produção, candidatos e fidelidade ─────────────

  /**
   * Quem mudou o quê (Configurações › Auditoria) — SÓ o presidente pela conversa (a tela também deixa o gerente com a permissão;
   * aqui fica mais estreito). Os eventos do período (padrão 7 dias), com a busca no que foi feito, em quem fez e no detalhe; do
   * detalhe só vão os campos que dizem O QUE mudou (nome, de, para, valor…), nunca texto livre nem telefone.
   */
  private async quemMudouOQue(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    if (e.nivel !== 'presidente' || !this.pode(e, 'auditoria')) return recusa('Quem mudou o quê pela conversa é só do presidente.');
    const hoje = hojeISO();
    const lerDia = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);
    const de = lerDia(en.de) ?? somarDias(hoje, -6);
    const ate = lerDia(en.ate) ?? hoje;
    if (ate < de) return recusa('O fim do período vem antes do início.');
    if (diasEntre(de, ate).length > 92) return recusa('Peça no máximo 92 dias de cada vez.');
    const busca = String(en.busca ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60);
    const q = `%${busca.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
    const eventos = linhas(
      await this.db.execute(sql`
        select a.tipo, a.acao, a.detalhe, a.actor_perfil as perfil, a.origem, a.created_at as em, c.nome as quem
          from audit_log a
          left join colaborador c on c.id = a.actor_id
         where a.tenant_id = ${e.tenantId}::uuid and ${noPeriodo('a.created_at', `${de} 00:00:00`, `${ate} 23:59:59.999`)}
           ${busca ? sql`and (lower(a.acao) like ${q} or lower(coalesce(a.detalhe::text, '')) like ${q} or lower(coalesce(c.nome, '')) like ${q})` : sql``}
         order by a.created_at desc
         limit 41`),
    );
    const CAMPOS = new Set(['nome', 'produto', 'produtoNome', 'item', 'insumo', 'campo', 'de', 'para', 'antes', 'depois', 'canal', 'canais', 'valor', 'preco', 'precoNovo', 'precoAntigo', 'status', 'situacao', 'tipo', 'quantidade', 'categoria', 'lista', 'pedido', 'numero', 'dia', 'data']);
    const pareceContato = (s: string) => /\d{8,}|@|\(\d{2}\)/.test(s.replace(/[\s.-]/g, ''));
    const doDetalhe = (d: unknown): Record<string, unknown> | undefined => {
      if (!d || typeof d !== 'object' || Array.isArray(d)) return undefined;
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(d as Record<string, unknown>)) {
        if (!CAMPOS.has(k)) continue;
        if (typeof v === 'number' || typeof v === 'boolean') o[k] = v;
        else if (typeof v === 'string' && v.length <= 60 && !pareceContato(v)) o[k] = v;
      }
      return Object.keys(o).length ? o : undefined;
    };
    // OL4: o que foi do caixa num turno fora do comum vai sem quem fez. A busca que só casou pelo nome, ou pelo que foi escrito ali, não traz a linha: ela
    // diria de quem é.
    const semNome = await this.turnosSemNome(e);
    const calado = (a: any): boolean => ehDoCaixa(a.tipo, a.acao) && semNomeNaHora(semNome, a.em);
    const semONome = (a: any): Record<string, unknown> => {
      const { nome, ...resto } = doDetalhe(a.detalhe) ?? {};
      return calado(a) || nome === undefined ? resto : { nome, ...resto };
    };
    const ditos = eventos.filter((a) => !calado(a) || !busca || `${a.acao ?? ''} ${JSON.stringify(semONome(a))}`.toLowerCase().includes(busca));
    return {
      ok: true,
      dados: {
        de: diaMes(de),
        ate: diaMes(ate),
        ...(busca ? { busca } : {}),
        ...(ditos.some(calado) ? { semNome: PORQUE_SEM_NOME } : {}),
        eventos: ditos.slice(0, 40).map((a) => {
          const detalhe = semONome(a);
          return {
            quando: dataHoraCurta(a.em),
            ...(calado(a) ? {} : { quem: a.quem ? String(a.quem) : a.origem === 'sistema' ? 'o sistema' : 'alguém sem cadastro', perfil: a.perfil ? String(a.perfil) : null }),
            area: String(a.tipo ?? ''),
            oQueFez: String(a.acao ?? '').replace(/_/g, ' '),
            ...(Object.keys(detalhe).length ? { detalhe } : {}),
            ...(a.origem && a.origem !== 'web' ? { por: String(a.origem) } : {}),
          };
        }),
        ...(eventos.length > 40 ? { observacao: 'Há mais de 40 eventos: peça um período menor ou uma busca.' } : {}),
        comoLer: 'O registro é imutável (append-only). Do detalhe só vem o que diz o que mudou; o resto fica em Configurações › Auditoria.',
      },
    };
  }

  /** Os pedidos de manutenção abertos (a lista de Manutenção), do mais urgente ao mais velho. */
  private async pedidosDeManutencao(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'manutencao')) return recusa(SEM_PERMISSAO);
    const agora = Date.now();
    const ps = linhas(
      await this.db.execute(sql`
        select pm.titulo, pm.equipamento_ref as equipamento, pm.prioridade, pm.status, c.nome as responsavel, pm.prazo_15d as prazo, pm.created_at as "abertoEm"
          from pedido_manutencao pm
          left join colaborador c on c.id = pm.responsavel_id
         where pm.tenant_id = ${e.tenantId}::uuid and pm.deleted_at is null and pm.status in ('aberto', 'em_andamento', 'concluido_parcial')
           ${sqlUnidade('pm.unidade_id', loja.atual)}
         order by case pm.prioridade when 'critica' then 0 when 'alta' then 1 when 'normal' then 2 else 3 end, pm.created_at
         limit 30`),
    );
    const SIT: Record<string, string> = { aberto: 'aberto', em_andamento: 'em andamento', concluido_parcial: 'concluído em parte' };
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        abertos: ps.length,
        pedidos: ps.map((p) => ({
          titulo: String(p.titulo ?? ''),
          ...(p.equipamento ? { equipamento: String(p.equipamento) } : {}),
          prioridade: p.prioridade ? String(p.prioridade) : null,
          situacao: SIT[String(p.status)] ?? String(p.status),
          responsavel: p.responsavel ? String(p.responsavel) : null,
          abertoHaDias: Math.floor((minutosDesde(p.abertoEm, agora) ?? 0) / 1440),
          ...(p.prazo ? { prazo: dataHoraCurta(p.prazo) } : {}),
        })),
      },
    };
  }

  /** As ordens de produção de um dia (padrão hoje): o que produzir, quanto, em que setor e em que pé está. */
  private async ordensDeProducao(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'producao_kds')) return recusa(SEM_PERMISSAO);
    const dia = typeof en.dia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(en.dia.trim()) ? en.dia.trim() : hojeISO();
    const os = linhas(
      await this.db.execute(sql`
        select f.nome as produto, op.quantidade_planejada::float8 as planejada, op.quantidade_produzida::float8 as produzida, op.unidade, op.status,
               to_char(op.hora_inicio, 'HH24:MI') as hora, s.nome as setor, c.nome as quem, op.origem
          from ordem_producao op
          left join ficha_tecnica f on f.id = op.ficha_id
          left join setor s on s.id = op.setor_id
          left join colaborador c on c.id = op.colaborador_id
         where op.tenant_id = ${e.tenantId}::uuid and op.deleted_at is null and op.data_producao = ${dia}::date
           ${sqlUnidade('op.unidade_id', loja.atual)}
         order by op.hora_inicio nulls last, f.nome
         limit 101`),
    );
    const porSituacao: Record<string, number> = {};
    for (const o of os.slice(0, 100)) porSituacao[String(o.status).replace(/_/g, ' ')] = (porSituacao[String(o.status).replace(/_/g, ' ')] ?? 0) + 1;
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        dia: diaComSemana(dia),
        ordens: Math.min(os.length, 100),
        porSituacao,
        lista: os.slice(0, 100).map((o) => ({
          produto: String(o.produto ?? 'produto'),
          quantidade: `${Number(o.planejada)} ${o.unidade ?? 'un'}`,
          ...(o.produzida != null ? { produzido: `${Number(o.produzida)} ${o.unidade ?? 'un'}` } : {}),
          situacao: String(o.status).replace(/_/g, ' '),
          ...(o.hora ? { hora: String(o.hora) } : {}),
          ...(o.setor ? { setor: String(o.setor) } : {}),
          ...(o.quem ? { quem: String(o.quem) } : {}),
          ...(o.origem === 'encomenda_atacado' ? { origem: 'encomenda de atacado' } : {}),
        })),
        ...(os.length > 100 ? { observacao: 'Há mais de 100 ordens no dia: a lista traz as 100 primeiras.' } : {}),
      },
    };
  }

  /** O serviço das vagas (a tabela das fichas é só da nuvem: o Mister lê pelo serviço). Os testes usam `vagasDeTeste`. */
  vagasDeTeste: { lista: (t: string, u: string | null) => Promise<any[]> } | null = null;
  private async servicoDasVagas(): Promise<{ lista: (t: string, u: string | null) => Promise<any[]> } | null> {
    if (this.vagasDeTeste) return this.vagasDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { VagasService } = await import('../vagas/vagas.service');
      return this.moduleRef.get(VagasService, { strict: false }) as any;
    } catch {
      return null;
    }
  }

  /**
   * As fichas de candidatos (Pessoas › Candidatos): quantas em cada situação e as 10 mais novas pelo número da ficha, a função,
   * o tipo de vaga e há quantos dias chegou. O nome, o telefone, o endereço e a idade NÃO vão ao modelo (é dado pessoal).
   */
  private async candidatosDasVagas(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'candidatos')) return recusa(SEM_PERMISSAO);
    const servico = await this.servicoDasVagas();
    if (!servico) return { ok: false, dados: { erro: 'As fichas de candidatos não estão disponíveis agora.' } };
    const fichas = (await servico.lista(e.tenantId, loja.atual)) as any[];
    const agora = Date.now();
    const porSituacao: Record<string, number> = {};
    for (const f of fichas) porSituacao[String(f.situacao ?? 'nova').replace(/_/g, ' ')] = (porSituacao[String(f.situacao ?? 'nova').replace(/_/g, ' ')] ?? 0) + 1;
    const lista = (v: unknown) => (Array.isArray(v) ? v.map(String).join(', ') : v ? String(v) : null);
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        fichas: fichas.length,
        porSituacao,
        maisNovas: fichas.slice(0, 10).map((f) => ({
          ficha: f.protocolo != null ? String(f.protocolo) : 'sem número',
          situacao: String(f.situacao ?? 'nova').replace(/_/g, ' '),
          funcoes: lista(f.funcoes),
          ...(f.tipoVaga ? { tipoDeVaga: String(f.tipoVaga) } : {}),
          ...(f.escala ? { escala: String(f.escala) } : {}),
          chegouHaDias: f.recebidoEm ? Math.floor((minutosDesde(f.recebidoEm, agora) ?? 0) / 1440) : null,
          // CI-14 (frente 1 da contratação): a distância até a loja, a idade e o sexo não vão ao modelo — nem a lista os traz.
          ...(f.loja && !loja.atual ? { loja: String(f.loja) } : {}),
        })),
        comoLer: 'O nome, o telefone e o endereço de quem mandou a ficha não vêm aqui (dado pessoal): abra a ficha pelo número em Pessoas › Candidatos.',
      },
    };
  }

  /**
   * O cashback e a fidelidade (Delivery › Cashback): os planos ativos, quanto os clientes têm a resgatar (e quanto vence em 7 dias)
   * e o que entrou, saiu e venceu no período (padrão 30 dias). Só números da empresa: nenhum telefone.
   */
  private async fidelidadeECashback(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'cashback')) return recusa(SEM_PERMISSAO);
    const dias = en.periodo === '7_dias' ? 7 : en.periodo === 'este_mes' ? null : 30;
    const hoje = hojeISO();
    const inicio = dias ? somarDias(hoje, -(dias - 1)) : `${hoje.slice(0, 8)}01`;
    const planos = linhas(
      await this.db.execute(sql`select tipo, percentual::float8 as percentual, base, prazo_resgate_dias as prazo, regras from cashback_plano where tenant_id = ${e.tenantId}::uuid and ativo and status = 'ativo' order by criado_em limit 10`),
    );
    const saldos = linhas(
      await this.db.execute(sql`
        select tipo, count(*) filter (where saldo > 0)::int as clientes, coalesce(sum(saldo) filter (where saldo > 0), 0)::float8 as total,
               count(*) filter (where saldo > 0 and expira_em between now() and now() + interval '7 days')::int as "clientesVencendo",
               coalesce(sum(saldo) filter (where saldo > 0 and expira_em between now() and now() + interval '7 days'), 0)::float8 as vencendo
          from cashback_saldo where tenant_id = ${e.tenantId}::uuid group by tipo`),
    );
    const movs = linhas(
      await this.db.execute(sql`
        select tipo, origem, count(*)::int as vezes, coalesce(sum(abs(delta)), 0)::float8 as soma
          from cashback_movimento
         where tenant_id = ${e.tenantId}::uuid and ${noPeriodo('criado_em', `${inicio} 00:00:00`, `${hoje} 23:59:59.999`)}
         group by tipo, origem`),
    );
    const emReais = (tipo: string, v: number) => (tipo === 'valor' ? (e.verValores ? reais(v) : undefined) : Math.round(v));
    const ORIGEM: Record<string, string> = {
      credito: 'ganho',
      resgate: 'resgatado',
      estorno: 'estornado',
      expiracao: 'vencido',
      estorno_devolucao: 'devolvido no cancelamento',
      // A soma negativa do extrato zerada (o saldo nunca fica devendo — regra do dono, 07/12/2026; ERR-1546).
      zerado: 'zerado (o saldo nunca fica negativo)',
      // O saldo que a loja mandou zerar (regra do dono, 21/12/2026: migration 608).
      zerado_pela_loja: 'zerado pela loja',
    };
    return {
      ok: true,
      dados: {
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
        planos: planos.map((p) => (p.tipo === 'valor' ? { tipo: 'cashback em R$', percentual: Number(p.percentual ?? 0), sobre: p.base === 'sem_frete' ? 'o pedido sem a entrega' : 'o total do pedido', prazoDias: p.prazo ?? null } : { tipo: 'pontos', regras: Array.isArray(p.regras) ? p.regras.length : 0, prazoDias: p.prazo ?? null })),
        aResgatar: saldos.map((s) => ({
          tipo: s.tipo === 'valor' ? 'R$' : 'pontos',
          clientes: Number(s.clientes),
          ...(emReais(String(s.tipo), Number(s.total)) !== undefined ? { total: emReais(String(s.tipo), Number(s.total)) } : {}),
          clientesVencendoEm7Dias: Number(s.clientesVencendo),
          ...(emReais(String(s.tipo), Number(s.vencendo)) !== undefined ? { vencendoEm7Dias: emReais(String(s.tipo), Number(s.vencendo)) } : {}),
        })),
        periodo: dias ? `últimos ${dias} dias` : 'este mês',
        movimentos: movs.map((m) => ({
          tipo: m.tipo === 'valor' ? 'R$' : 'pontos',
          oQue: ORIGEM[String(m.origem)] ?? String(m.origem),
          vezes: Number(m.vezes),
          ...(emReais(String(m.tipo), Number(m.soma)) !== undefined ? { soma: emReais(String(m.tipo), Number(m.soma)) } : {}),
        })),
        comoLer: 'Só os números da empresa: quem tem saldo fica na tela (Delivery › Cashback). "vencido" é o saldo que expirou sem uso.',
      },
    };
  }

  /** O serviço de Delivery › Marketing, achado na hora. Os testes usam `campanhaDeTeste`. */
  campanhaDeTeste: { listar: (t: string) => Promise<any[]>; metricas: (t: string, id: string) => Promise<any> } | null = null;
  private async servicoDaCampanha(): Promise<{ listar: (t: string) => Promise<any[]>; metricas: (t: string, id: string) => Promise<any> } | null> {
    if (this.campanhaDeTeste) return this.campanhaDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { CampanhaService } = await import('../campanha/campanha.service');
      return this.moduleRef.get(CampanhaService, { strict: false }) as any;
    } catch {
      return null;
    }
  }

  /**
   * PC11b (`docs/plano-mister-marketing.md`, protótipo P49): o marketing do Liame — o resumo GUARDADO (nunca chama o Liame), com a
   * data de cada resumo, pela régua de AGORA (o acesso do Liame vivo com a permissão, o ajuste do gerente lido a cada uso — V130).
   * O presidente vê as lojas somadas; o gerente, só a dele, e sem os blocos C e D (cortados em `montarMarketing`, no servidor).
   */
  private async lerMarketing(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<RespostaDoMarketing> {
    const gerenteLiberado = e.nivel === 'presidente' || (await lerAjustesDoMarketing(this.db, e.tenantId)).gerente;
    const daConsulta = loja.atual ? e.lojas.filter((l) => l.id === loja.atual) : e.lojas;
    const lojas = gerenteLiberado ? await lerMarketingDasLojas(this.db, e.tenantId, daConsulta) : [];
    return montarMarketing({ agora: new Date(), escopo: e, gerenteLiberado, lojas, lojaNomeada: !!loja.atual && !e.presa });
  }

  private async marketingDaLoja(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const r = await this.lerMarketing(e, loja);
    // Os links do Liame NÃO vão à IA: o agente os escreve no fim da resposta, depois do filtro de saída (D-PC-47).
    return { ok: true, dados: r.dados, ...(r.abrir.length ? { abrir: r.abrir } : {}) };
  }

  /**
   * A rota de leitura `GET /marketing/liame` (a linha do mapa do Regem; a tela é da PC11c): a MESMA régua e o MESMO corte da
   * consulta, no escopo de quem abre. A loja pedida pelo nome segue a régua das consultas (o gerente, só a dele).
   */
  async marketingParaATela(e: EscopoDoMister, pedida: unknown): Promise<{ erro: string } | (RespostaDoMarketing['dados'] & { abrir: RespostaDoMarketing['abrir'] })> {
    if (e.semLoja) return { erro: SEM_LOJA };
    const loja = this.loja(e, pedida);
    if ('erro' in loja) return loja;
    const r = await this.lerMarketing(e, loja);
    return { ...r.dados, abrir: r.abrir };
  }

  /**
   * PC11c — o cartão "Marketing (Liame)" do Resumo do Mister (`GET /marketing/liame/cartao`; protótipo P49): a MESMA régua da
   * consulta (o acesso vivo com a permissão, o ajuste do gerente lido agora — V130) e o MESMO corte (o gerente sem o ajuste não
   * recebe nada da loja; com ele, sem os pedidos — D-PC-43, no servidor). Os avisos abertos contam só as lojas do escopo.
   */
  async cartaoParaATela(e: EscopoDoMister, agora: Date = new Date()): Promise<{ erro: string } | CartaoDoMarketing> {
    if (e.semLoja) return { erro: SEM_LOJA };
    const gerenteVe = (await lerAjustesDoMarketing(this.db, e.tenantId)).gerente;
    const base = { agora, escopo: e, gerenteVe, ligadoNaInstalacao: marketingNoMister() };
    if (e.nivel !== 'presidente' && !gerenteVe) return cartaoDoMarketing({ ...base, lojas: [], avisosAbertos: null });
    const lojas = await lerMarketingDasLojas(this.db, e.tenantId, e.lojas);
    let avisosAbertos: number | null = null;
    try {
      const ids = e.lojas.map((l) => l.id);
      const [c] = linhas(
        await this.db.execute(sql`
          select count(*)::int as n from mister_aviso
           where tenant_id = ${e.tenantId}::uuid and situacao = 'aberto' and tipo = any(${sql.param([...TIPOS_DO_MARKETING])}::text[])
             and unidade_id = any(${sql.param(ids)}::uuid[])`),
      );
      avisosAbertos = Number(c?.n ?? 0);
    } catch (err: any) {
      // "Não li" nunca é zero (V37): sem a tabela dos avisos (mig 419) ou com erro, o cartão mostra sem a contagem.
      if (!semTabelaDoMarketing(err)) this.logger.warn(`os avisos do marketing não foram contados (empresa ${e.tenantId}): ${String(err?.message ?? err).slice(0, 200)}`);
    }
    return cartaoDoMarketing({ ...base, lojas, avisosAbertos });
  }

  /**
   * D-PC-45: o resumo da SEMANA leva o bloco do marketing? A consulta ligada nesta instalação (`MISTER_MARKETING=1`), o ajuste
   * "Marketing no resumo da semana" da empresa (nasce ligado), o gerente só com o ajuste dele, e um resumo para mostrar a esta
   * pessoa agora. Nunca lança: na dúvida, o resumo sai sem o bloco (e o motivo fica no log).
   */
  async marketingNoResumo(e: EscopoDoMister): Promise<boolean> {
    if (!marketingNoMister() || e.semLoja) return false;
    try {
      const ajustes = await lerAjustesDoMarketing(this.db, e.tenantId);
      if (!ajustes.noResumo || (e.nivel !== 'presidente' && !ajustes.gerente)) return false;
      return (await lerMarketingDasLojas(this.db, e.tenantId, e.lojas)).some((l) => situacaoDaLoja(l) === 'recebendo');
    } catch (err: any) {
      if (!semTabelaDoMarketing(err)) this.logger.warn(`o marketing do resumo da semana não foi lido (empresa ${e.tenantId}): ${String(err?.message ?? err).slice(0, 200)}`);
      return false;
    }
  }

  /**
   * Etapa 8 de 24/11 (o dono): as campanhas de Delivery › Marketing — a situação de cada uma e, nas 5 mais novas, os números da
   * tela (enviadas, falhas, cliques, pedidos em 7 dias e, com "Ver valores", o quanto venderam). A rota é do gerente e do presidente.
   */
  private async campanhasDeMarketing(e: EscopoDoMister): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'delivery') || (e.nivel !== 'presidente' && e.nivel !== 'gerente')) return recusa(SEM_PERMISSAO);
    const servico = await this.servicoDaCampanha();
    if (!servico) return { ok: false, dados: { erro: 'As campanhas não estão disponíveis agora.' } };
    const lista = ((await servico.listar(e.tenantId)) as LinhaDaCampanha[]).slice(0, 8);
    const numeros = await Promise.all(lista.slice(0, 5).map((c) => servico.metricas(e.tenantId, c.id).catch(() => null)));
    const SITUACAO: Record<string, string> = { ativa: 'mandando agora', enviando: 'mandando agora', aguardando: 'esperando a janela de horário', pausada: 'pausada', concluida: 'concluída' };
    return {
      ok: true,
      dados: {
        lidoAs: horaAgora(),
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
        campanhas: lista.map((c, i) => {
          const m = numeros[i];
          return {
            campanha: nomeDaCampanha(c, dataHoraCurta(c.criado_em) ?? ''),
            situacao: SITUACAO[String(c.estado ?? c.status)] ?? String(c.estado ?? c.status),
            publico: Number(c.total ?? 0),
            enviadas: Number(c.enviados ?? 0),
            ...(m
              ? {
                  falhas: Number(m.falhas ?? 0),
                  cliques: Number(m.cliques ?? 0),
                  pedidosEm7Dias: Number(m.pedidos ?? 0),
                  ...(e.verValores ? { vendasEm7Dias: reais(m.valor) } : {}),
                  ...(m.cupomCodigo ? { cupomUsado: Number(m.cupomResgates ?? 0) } : {}),
                }
              : {}),
          };
        }),
        comoLer: 'As 5 mais novas trazem os números de Delivery › Marketing ("pedidosEm7Dias": quem recebeu e pediu até 7 dias depois). Pausar, retomar e repetir saem pela conversa; mensagem nova, só na tela.',
      },
    };
  }

  /** O serviço das notas dos pedidos (Delivery › Avaliações), achado na hora. Os testes usam `notasDeTeste`. */
  notasDeTeste: { lista: (t: string, u: string | null, p: unknown) => Promise<any> } | null = null;
  private async servicoDasNotas(): Promise<{ lista: (t: string, u: string | null, p: unknown) => Promise<any> } | null> {
    if (this.notasDeTeste) return this.notasDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { NotaDoPedidoService } = await import('../avaliacao-pedido/nota-do-pedido.service');
      return this.moduleRef.get(NotaDoPedidoService, { strict: false }) as any;
    } catch {
      return null;
    }
  }

  /**
   * Etapa 4 de 24/11 (o dono): as avaliações dos clientes — a MESMA lista de Delivery › Avaliações (`NotaDoPedidoService.lista`):
   * a média, quantos avaliaram e de quantos entregues, as notas, o que pesou (no geral e nas notas baixas) e as notas baixas com o
   * caso do Atendimento. O comentário e o nome do cliente NÃO vão ao modelo (é texto do cliente): ficam na tela.
   */
  private async avaliacoesDosClientes(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'delivery')) return recusa(SEM_PERMISSAO);
    const servico = await this.servicoDasNotas();
    if (!servico) return { ok: false, dados: { erro: 'As avaliações não estão disponíveis agora.' } };
    const periodo = en.periodo === 'hoje' ? 'hoje' : en.periodo === '30_dias' ? '30' : '7';
    let r: any;
    try {
      r = await servico.lista(e.tenantId, loja.atual, periodo);
    } catch (err: any) {
      return { ok: false, dados: { erro: `Não consegui ler as avaliações agora (${String(err?.response?.message ?? err?.message ?? 'erro').slice(0, 120)}).` } };
    }
    const lista: any[] = Array.isArray(r?.lista) ? r.lista : [];
    const k = r?.kpis ?? {};
    const pesos = new Map<string, { vezes: number; emNotaBaixa: number }>();
    for (const a of lista)
      for (const p of a.pesou ?? []) {
        const x = pesos.get(String(p)) ?? { vezes: 0, emNotaBaixa: 0 };
        x.vezes += 1;
        if (Number(a.nota) <= 2) x.emNotaBaixa += 1;
        pesos.set(String(p), x);
      }
    const baixas = lista.filter((a) => Number(a.nota) <= 2);
    const SITUACAO_DO_CASO: Record<string, string> = { aberto: 'aberto', em_atendimento: 'em atendimento', aguardando: 'aguardando', resolvido: 'resolvido' };
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        periodo: periodo === 'hoje' ? 'hoje' : `últimos ${periodo} dias (contando hoje)`,
        avaliacoes: Number(k.avaliacoes ?? 0),
        media: k.media ?? null,
        pedidosEntreguesDoRegem: Number(k.entregues ?? 0),
        notas: k.notas ?? {},
        oQuePesou: [...pesos.entries()].sort((a, b) => b[1].vezes - a[1].vezes).map(([motivo, x]) => ({ motivo, ...x })),
        comComentario: lista.filter((a) => a.comentario).length,
        notasBaixas: baixas.slice(0, 15).map((a) => ({
          pedido: a.pedido?.numero ? `pedido ${a.pedido.numero}` : 'pedido sem número',
          nota: Number(a.nota),
          quando: dataHoraCurta(a.em),
          pesou: (a.pesou ?? []).join(', ') || null,
          pelo: a.origem === 'whatsapp' ? 'WhatsApp' : 'página do pedido',
          ...(a.pedido?.minutos != null ? { entregueEmMin: a.pedido.minutos } : {}),
          casoNoAtendimento: a.caso ? SITUACAO_DO_CASO[String(a.caso.status)] ?? String(a.caso.status ?? 'aberto') : null,
        })),
        ...(r?.mais ? { observacao: 'O período tem mais de 1.000 avaliações: os números de cima contam todas; o que pesou conta as 1.000 mais novas.' } : {}),
        comoLer: 'Os comentários e o nome do cliente não vêm aqui (são do cliente): leia em Delivery › Avaliações. "emNotaBaixa" conta as notas 1 e 2.',
      },
    };
  }

  /** O serviço dos entregadores, achado na hora. Os testes usam `entregadorDeTeste`. */
  entregadorDeTeste: { fechamentoEntregadores: (t: string) => Promise<any[]> } | null = null;
  private async servicoDoEntregador(): Promise<{ fechamentoEntregadores: (t: string) => Promise<any[]> } | null> {
    if (this.entregadorDeTeste) return this.entregadorDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { EntregadorService } = await import('../entregador/entregador.service');
      return this.moduleRef.get(EntregadorService, { strict: false }) as any;
    } catch {
      return null;
    }
  }

  /**
   * Etapa 2 de 24/11 (o dono): o acerto de cada entregador — o MESMO cálculo de Delivery › Entregadores › Pagamento (o período
   * de cada um, as entregas concluídas sem acerto, a diária e as taxas) e se já foi pago neste turno do caixa de entregas.
   */
  private async acertoDosEntregadores(e: EscopoDoMister): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'delivery')) return recusa(SEM_PERMISSAO);
    const servico = await this.servicoDoEntregador();
    if (!servico) return { ok: false, dados: { erro: 'O acerto dos entregadores não está disponível agora.' } };
    const ls = (await servico.fechamentoEntregadores(e.tenantId)) as LinhaDoAcerto[];
    const r = (centavos: number) => reais(Number(centavos) / 100);
    const aPagar = ls.filter((l) => !l.pagoNoTurno && l.total > 0);
    return {
      ok: true,
      dados: {
        lidoAs: horaAgora(),
        caixaDeEntregas: ls[0]?.turnoAberto ? 'aberto' : 'fechado',
        ...(e.verValores ? { totalAPagar: r(aPagar.reduce((s, l) => s + l.total, 0)) } : { aviso: SEM_VALORES }),
        entregadores: ls.map((l) => ({
          entregador: l.nome,
          modelo: MODELO_DO_ENTREGADOR[l.modelo] ?? l.modelo,
          periodo: periodoDoAcerto(l),
          entregasSemAcerto: Number(l.entregas),
          situacao: l.pagoNoTurno ? 'pago neste turno' : l.total > 0 ? 'a pagar' : 'nada a pagar',
          ...(e.verValores ? { aPagar: r(l.total), diaria: r(l.diaria), taxas: r(l.taxas), ...(l.pagoNoTurno ? { pagoNesteTurno: r(l.pagoCentavos) } : {}) } : {}),
        })),
        comoLer: 'Pagar sai como sangria do caixa de entregas (aberto). Quem já foi pago neste turno só recebe de novo no próximo turno.',
      },
    };
  }

  /**
   * Etapa 1 de 24/11 (o dono): as mesas e as comandas abertas AGORA — quantas, desde quando, o valor em aberto e há quanto tempo
   * nada é lançado nela (a mesa "parada"). O mesmo dado de PDV · Mesas; o nome do cliente da comanda nunca vai ao modelo.
   */
  private async mesasEComandas(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    if (!this.pode(e, 'mesas') && !this.pode(e, 'pdv')) return recusa(SEM_PERMISSAO);
    const agora = Date.now();
    const mesas = linhas(
      await this.db.execute(sql`
        select m.numero, m.nome, m.aberta_em as "abertaEm", count(distinct c.id)::int as comandas, count(ci.id)::int as itens,
               coalesce(sum(ci.quantidade * ci.preco_unitario), 0)::float8 as total, max(ci.created_at) as "ultimoItem", d.nome as dono
          from mesa m
          left join comanda c on c.mesa_id = m.id and c.status = 'aberta'
          left join comanda_item ci on ci.comanda_id = c.id
          left join colaborador d on d.id = m.dono_id
         where m.tenant_id = ${e.tenantId}::uuid and m.status = 'aberta' ${sqlUnidade('m.unidade_id', loja.atual)}
         group by m.id, d.nome
         order by m.aberta_em
         limit 60`),
    );
    const comandas = linhas(
      await this.db.execute(sql`
        select c.mesa as rotulo, c.senha, c.aberta_em as "abertaEm", count(ci.id)::int as itens,
               coalesce(sum(ci.quantidade * ci.preco_unitario), 0)::float8 as total, max(ci.created_at) as "ultimoItem"
          from comanda c
          left join comanda_item ci on ci.comanda_id = c.id
         where c.tenant_id = ${e.tenantId}::uuid and c.status = 'aberta' and c.mesa_id is null ${sqlUnidade('c.unidade_id', loja.atual)}
         group by c.id
         order by c.aberta_em
         limit 60`),
    );
    const parada = (x: any) => minutosDesde(x.ultimoItem ?? x.abertaEm, agora);
    const valor = (v: unknown) => (e.verValores ? reais(v) : undefined);
    const totalMesas = mesas.reduce((s, m) => s + Number(m.total ?? 0), 0);
    const totalComandas = comandas.reduce((s, c) => s + Number(c.total ?? 0), 0);
    return {
      ok: true,
      dados: {
        loja: loja.nome,
        lidoAs: horaAgora(),
        ...(e.verValores ? {} : { aviso: SEM_VALORES }),
        mesasAbertas: mesas.length,
        ...(e.verValores ? { emAbertoNasMesas: reais(totalMesas), emAbertoNasComandas: reais(totalComandas) } : {}),
        mesas: mesas.map((m) => ({
          mesa: String(m.nome || m.numero),
          abertaHaMin: minutosDesde(m.abertaEm, agora),
          semLancarHaMin: parada(m),
          comandas: Number(m.comandas),
          itens: Number(m.itens),
          ...(valor(m.total) !== undefined ? { total: valor(m.total) } : {}),
          abertaPor: m.dono ? String(m.dono) : null,
        })),
        comandasAvulsas: comandas.map((c) => ({
          comanda: c.rotulo ? String(c.rotulo) : c.senha != null ? `senha ${c.senha}` : 'sem nome',
          abertaHaMin: minutosDesde(c.abertaEm, agora),
          semLancarHaMin: parada(c),
          itens: Number(c.itens),
          ...(valor(c.total) !== undefined ? { total: valor(c.total) } : {}),
        })),
        comoLer: '"semLancarHaMin" é há quantos minutos nada é lançado na mesa (a mesa parada). O nome do cliente da comanda não vem.',
      },
    };
  }

  /**
   * A equipe de um dia: a escala (`GET /escala`) e o ponto gerencial (`GET /ponto/pessoas`). Vai ao modelo só o que a
   * tela mostra ao gestor para esta conta: o nome, o setor, o horário e a presença — nunca CPF, telefone, foto ou salário.
   */
  private async equipeDoDia(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const verEscala = this.pode(e, 'escalas');
    const verPonto = this.pode(e, 'ponto_gerencial');
    if (!verEscala && !verPonto) return recusa(SEM_PERMISSAO);
    // À 01:30 de uma loja que fecha às 3h, "quem está hoje" é a equipe da noite que começou ontem.
    const { hoje } = await this.diasDaLoja(e, loja.atual);
    const d = diaDaFerramenta(en.dia, hoje);
    if ('erro' in d) return recusa(d.erro);
    const dados: Record<string, unknown> = { loja: loja.nome, dia: d.rotulo, ...(d.dia === hoje ? { lidoAs: horaAgora() } : {}) };
    const hhmm = (v: unknown) => String(v ?? '').slice(0, 5);
    let escalados: any[] = [];

    if (verEscala) {
      const todas = (await this.escala.findAll(e.tenantId, d.dia, loja.atual ?? undefined)) as any[];
      escalados = todas.filter((l) => l.colaboradorId).sort((a, b) => hhmm(a.turnoInicio).localeCompare(hhmm(b.turnoInicio)) || String(a.colaboradorNome).localeCompare(String(b.colaboradorNome)));
      const porSetor: Record<string, number> = {};
      for (const l of escalados) {
        const setor = String(l.setorNome ?? 'sem setor');
        porSetor[setor] = (porSetor[setor] ?? 0) + 1;
      }
      dados.escala = {
        escalados: escalados.length,
        vagasSemPessoa: todas.length - escalados.length,
        porSetor,
        faltasAnotadas: escalados.filter((l) => FALTA[String(l.presenca)]).map((l) => ({ nome: String(l.colaboradorNome ?? ''), setor: String(l.setorNome ?? ''), falta: FALTA[String(l.presenca)] })),
        pessoas: escalados.slice(0, 40).map((l) => ({
          nome: String(l.colaboradorNome ?? ''),
          setor: String(l.setorNome ?? ''),
          horario: hhmm(l.turnoInicio) && hhmm(l.turnoFim) ? `${hhmm(l.turnoInicio)} às ${hhmm(l.turnoFim)}` : null,
          presenca: PRESENCA[String(l.presenca)] ?? String(l.presenca ?? ''),
        })),
        ...(escalados.length > 40 ? { observacao: `Lista com 40 de ${escalados.length} pessoas.` } : {}),
      };
    } else dados.escala = { aviso: SEM_PERMISSAO };

    if (verPonto) {
      const pessoas = (await this.ponto.pessoas(e.tenantId, d.dia, loja.atual)) as any[];
      dados.ponto = {
        bateramPonto: pessoas.length,
        trabalhandoAgora: pessoas.filter((p) => p.status === 'trabalhando').length,
        pessoas: pessoas.slice(0, 40).map((p) => ({
          nome: String(p.nome ?? ''),
          entrada: p.primeiraEntrada ? horaNoFuso(new Date(p.primeiraEntrada)) : null,
          situacao: p.status === 'trabalhando' ? 'trabalhando' : 'fora',
          trabalhado: duracao(p.trabalhadoMin),
        })),
        ...(pessoas.length > 40 ? { observacao: `Lista com 40 de ${pessoas.length} pessoas.` } : {}),
      };
      // Escalado para um horário que já começou, sem falta anotada e sem ponto no dia. Só para hoje, e só com as duas telas.
      if (verEscala && d.dia === hoje) {
        const comPonto = new Set(pessoas.map((p) => String(p.colaboradorId)));
        const agoraHHMM = horaAgora();
        dados.escaladosSemPontoAteAgora = escalados
          .filter((l) => hhmm(l.turnoInicio) && hhmm(l.turnoInicio) <= agoraHHMM && !FALTA[String(l.presenca)] && !comPonto.has(String(l.colaboradorId)))
          .map((l) => ({ nome: String(l.colaboradorNome ?? ''), setor: String(l.setorNome ?? ''), horarioComecouAs: hhmm(l.turnoInicio) }));
      }
    } else dados.ponto = { aviso: SEM_PERMISSAO };
    return { ok: true, dados };
  }
}
