import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { aHora, diaComSemana, diaCurto, naLoja, oQueFalta, type OQueFaltaSaber } from '../dados-da-loja/dados.frases';
import { diaSeguro, parteDaLoja, semMaisPrazo, ultimoDia } from '../dados-da-loja/dados.regras';
import { paraAConta, type PedidoLido } from '../dados-da-loja/pedido-lido';
import { daLoja } from '../vencimentos/leitor/ao-guardar';
import { HORA_DO_AVISO_DO_VENCIMENTO, diaDoAvisoDaLoja } from './mister-avisos-vencimentos';
import type { Situacao } from './mister-avisos.regras';

// OS AVISOS DO PEDIDO DE DADOS (CD1; protótipo `mockups/regem-dados-da-loja.html`, CD-5, CD-12 e CD-13). As regras puras: quem lê o banco é o
// `mister-avisos-dados-da-loja.leitura.ts`, e quem entrega é a volta dos avisos.
//
//  • O último dia seguro é prazo de lei: vai no aviso OBRIGATÓRIO que já existe (`vencimento_da_lei`), só ao presidente, a partir das 9h da
//    loja, e lembra uma vez no último dia. A chave começa com "dados:", e ele não tem botão: o que falta se faz na tela. A gravação que a
//    loja já separou não tem mais prazo: o aviso fecha.
//  • `dados_parte_da_loja`: o documento a ver, ou a gravação a separar. Vai à gerência quando quem anotou o pedido não foi ela, e de novo
//    quando o presidente toca em "Lembrar".
//  • `dados_pedido_pronto`: a loja fez a parte dela, e o que falta é do presidente. Quem fez a parte já sabe: não recebe.
//
// Nenhum diz o nome de quem pediu, nem o que alguém escreveu no pedido. O texto é sempre o daqui, nunca escrito pela IA. O caso de vazamento, as câmeras
// a conferir e a folha estão em `mister-avisos-dos-casos.ts`.

export const AVISOS_DOS_DADOS = ['dados_parte_da_loja', 'dados_pedido_pronto', 'dados_caso', 'dados_cameras', 'dados_folha'] as const;
export type TipoDosDados = (typeof AVISOS_DOS_DADOS)[number];
export const ehAvisoDosDados = (t: unknown): t is TipoDosDados => (AVISOS_DOS_DADOS as readonly unknown[]).includes(t);
/** Os que só o presidente recebe: entregar, apagar, decidir se avisa e conferir a folha são dele (CD-13). */
export const soDoPresidenteNosDados = (t: string): boolean => t === 'dados_pedido_pronto' || t === 'dados_caso' || t === 'dados_folha';

/** A chave de todo aviso dos dados começa assim: separa o prazo de um pedido do prazo dos papéis, que usa o mesmo tipo. */
export const CHAVE_DOS_DADOS = 'dados:';

/** O aviso é dos dados pessoais da loja? O do prazo de um pedido tem o tipo dos papéis. */
export const ehDosDados = (a: { tipo: string; dados?: unknown }): boolean =>
  ehAvisoDosDados(a.tipo) || (a.tipo === 'vencimento_da_lei' && typeof (a.dados as any)?.pedidoId === 'string');

export interface PedidoParaAvisar extends OQueFaltaSaber, Pick<PedidoLido, 'tenantId' | 'id' | 'numero' | 'lojaId' | 'loja' | 'fuso' | 'gravadoDe' | 'gravadoAte' | 'lembrarEm'> {
  /** Os dias de folga da empresa, e os feriados que a loja marcou perto do prazo. */
  folga: number;
  feriados: readonly string[];
  criadoEm: Date;
  /** O nível de quem anotou. `null` = ninguém da equipe (o pedido que veio por uma conversa). */
  criadoPorNivel: string | null;
  /** Quem terminou a parte da loja (viu o documento, conferiu o código ou separou a gravação), e quando. */
  terminouEm: Date | null;
  terminouNivel: string | null;
}

const ONDE = 'Abra em Configurações › Dados e câmeras.';
/** O aviso comum sai das 9h às 20h da loja: de noite ninguém precisa saber que chegou um pedido. */
const DAS = `${String(HORA_DO_AVISO_DO_VENCIMENTO).padStart(2, '0')}:00`;
const ATE_AS = '20:00';

/** Já pode sair o aviso do que aconteceu em `desde`? Na hora, das 9h às 20h; fora disso, às 9h seguintes. Aberto, ele fica. */
export function jaPodeSair(desde: Date, agora: Date, fuso: string | null): boolean {
  const [inicio, este] = [naLoja(desde, fuso), naLoja(agora, fuso)];
  const abre = inicio.hora < DAS ? `${inicio.dia} ${DAS}` : inicio.hora >= ATE_AS ? `${somarDias(inicio.dia, 1)} ${DAS}` : `${inicio.dia} ${inicio.hora}`;
  return `${este.dia} ${este.hora}` >= abre;
}

interface Contas { ultimo: string; seguro: string; hoje: string; semPrazo: boolean }

const umPedido = (p: PedidoParaAvisar): string => `Um pedido de dados${p.loja ? ` ${daLoja(p.loja)}` : ''}`;
/** O fim da frase: ", até quarta, 19/05.", ou a frase do que já passou. */
function ate({ ultimo, seguro, hoje, semPrazo }: Contas): string {
  if (semPrazo) return '.';
  const dia = seguro >= hoje ? seguro : ultimo;
  return dia >= hoje ? `, até ${diaComSemana(dia, hoje)}.` : `. O último dia foi ${diaComSemana(dia, hoje)}.`;
}
/** "de sábado, 15/05, das 20h às 21h": sem o lugar, que é texto de quem anotou. */
const aGravacao = (p: PedidoParaAvisar, hoje: string): string => `de ${[diaComSemana(p.gravadoDia as string, hoje), aHora(p)].filter(Boolean).join(', ')}`;

function situacao(p: PedidoParaAvisar, c: Contas, a: { tipo: Situacao['tipo']; chave: string; titulo: string; detalhe: string; marco: string; soPresidente?: true }): Situacao {
  return {
    tenantId: p.tenantId,
    unidadeId: p.lojaId,
    tipo: a.tipo,
    chave: `${CHAVE_DOS_DADOS}${p.id}:${a.chave}`,
    titulo: a.titulo,
    detalhe: `${a.detalhe}\n\n${ONDE}`,
    dados: { marco: a.marco, pedidoId: p.id, ...(c.semPrazo ? {} : { diaSeguro: c.seguro, ultimoDia: c.ultimo }), ...(p.quer === 'gravacao' ? { gravacao: true } : {}), ...(a.soPresidente ? { soPresidente: true } : {}) },
  };
}

/** O último dia seguro chegou: o que falta, até quando, e onde. Lembra no último dia; depois dele o texto muda, sem outra mensagem. */
function doPrazo(p: PedidoParaAvisar, c: Contas, agora: Date): Situacao | null {
  const dia = diaDoAvisoDaLoja(agora, p.fuso);
  if (c.semPrazo || c.seguro > dia) return null;
  const gravacao = p.quer === 'gravacao';
  const [seguro, ultimo] = [diaCurto(c.seguro, dia), diaCurto(c.ultimo, dia)];
  const quando =
    dia > c.ultimo
      ? gravacao ? `o gravador já apagou, em ${ultimo}` : `o último dia da lei foi ${ultimo}`
      : dia === c.ultimo
        ? gravacao ? 'o gravador apaga hoje' : 'hoje é o último dia da lei'
        : dia === c.seguro ? 'hoje é o último dia seguro' : `passou do último dia seguro (${seguro})`;
  const passou = dia > c.ultimo;
  const oPedido = `Pedido nº ${p.numero}, ${gravacao ? `da gravação ${aGravacao(p, dia)}` : `feito em ${diaComSemana(p.pediuDia, dia)}`}.`;
  const oPrazo = passou ? '' : gravacao ? ` O gravador apaga em ${diaComSemana(c.ultimo, dia)}.` : ` O último dia da lei é ${diaComSemana(c.ultimo, dia)}.`;
  return situacao(p, c, {
    tipo: 'vencimento_da_lei',
    // O pedido muda de prazo quando muda o que ele é (o gravador guarda outro tanto de dias): aí é outro episódio.
    chave: c.ultimo,
    titulo: `${umPedido(p)}: ${quando}`,
    detalhe: `${oPedido} ${oQueFalta(p)}.${oPrazo}`,
    marco: dia >= c.ultimo ? 'ultimo_dia' : 'dia_seguro',
    soPresidente: true,
  });
}

/** A parte da gerência: quem anotou o pedido já sabe dele; quando o presidente toca em "Lembrar", vai a todos, na hora. */
function daParteDaLoja(p: PedidoParaAvisar, c: Contas, agora: Date): Situacao | null {
  const falta = parteDaLoja(paraAConta(p));
  if (!falta) return null;
  if (!p.lembrarEm && (p.criadoPorNivel === 'gerente' || !jaPodeSair(p.criadoEm, agora, p.fuso))) return null;
  return situacao(p, c, {
    tipo: 'dados_parte_da_loja',
    chave: 'parte',
    titulo: `${umPedido(p)} espera a parte da gerência`,
    detalhe:
      falta === 'documento'
        ? `Pedido nº ${p.numero}: ver um documento com foto da pessoa, na loja${ate(c)} Não tire foto e não anote o número. O nome dela está na tela.`
        : `Pedido nº ${p.numero}: separar a gravação ${aGravacao(p, c.hoje)}${ate(c)} Guarde num pendrive, no cofre, ou no computador da loja, com senha. Não mande o vídeo por conversa.`,
    marco: p.lembrarEm ? `lembrete:${p.lembrarEm.toISOString()}` : 'chegou',
  });
}

/** A loja fez a parte dela: agora é com o presidente. */
function doPronto(p: PedidoParaAvisar, c: Contas, agora: Date): Situacao | null {
  if (parteDaLoja(paraAConta(p)) || p.terminouNivel === 'presidente' || !jaPodeSair(p.terminouEm ?? p.criadoEm, agora, p.fuso)) return null;
  return situacao(p, c, {
    tipo: 'dados_pedido_pronto',
    chave: 'pronto',
    titulo: `${umPedido(p)} está pronto para você`,
    detalhe:
      p.quer === 'gravacao'
        ? `Pedido nº ${p.numero}. A gravação está separada, e só vai à polícia ou à Justiça, com o pedido na mão${ate(c)}`
        : `Pedido nº ${p.numero}. Já conferiram quem é. ${oQueFalta(p)}${ate(c)}`,
    marco: 'pronto',
    soPresidente: true,
  });
}

/** Os avisos deste pedido neste instante. O pedido feito não tem nenhum. */
export function situacoesDoPedido(p: PedidoParaAvisar, agora: Date): Situacao[] {
  if (p.feitoDia) return [];
  const conta = paraAConta(p);
  const c: Contas = { ultimo: ultimoDia(conta), seguro: diaSeguro(conta, p.folga, p.feriados), hoje: dataNoFusoDaLoja(agora, p.fuso), semPrazo: semMaisPrazo(conta) };
  return [doPrazo(p, c, agora), daParteDaLoja(p, c, agora), doPronto(p, c, agora)].filter((s): s is Situacao => !!s);
}

/**
 * Este aviso pode ir a esta pessoa? O que é do presidente não vai à gerência, nem a pergunta das câmeras quando ela não cuida delas. A mesma régua na
 * entrega, no toque e no "Para você".
 */
export function dadosPodeIrA(a: { tipo: string; dados?: unknown }, nivel: string | null | undefined): boolean {
  if (nivel === 'presidente' || !ehAvisoDosDados(a.tipo)) return true;
  return !soDoPresidenteNosDados(a.tipo) && (a.dados as any)?.soPresidente !== true;
}

const EH_DIA = /^\d{4}-\d{2}-\d{2}$/;
const dia = (v: unknown): string | null => (typeof v === 'string' && EH_DIA.test(v) ? v : null);

/** Até quando faz diferença responder: o dia seguro, e o último depois que o seguro chegou. O caso já traz o dele (`prazo`). */
export function prazoDoAvisoDosDados(a: { tipo: string; dados?: any }): string | null {
  return dia(a.tipo === 'vencimento_da_lei' ? a.dados?.ultimoDia : (a.dados?.prazo ?? a.dados?.diaSeguro));
}

/** O que acontece se ninguém responder. `null` = o aviso não é dos dados. */
export function semRespostaNosDados(a: { tipo: string; dados?: any }, hoje: string): string | null {
  if (!ehDosDados(a)) return null;
  if (a.tipo === 'dados_cameras' || a.tipo === 'dados_folha') return 'fica valendo o que está escrito, e a pergunta continua aberta';
  const oQue = a.tipo === 'dados_caso' ? 'caso' : 'pedido';
  const ultimo = dia(a.dados?.ultimoDia);
  if (!ultimo) return `o ${oQue} continua aberto`;
  const quando = diaCurto(ultimo, hoje);
  const passou = ultimo < hoje;
  if (a.dados?.gravacao === true) return passou ? `o gravador já apagou, em ${quando}, e o pedido continua aberto` : `o gravador apaga em ${quando}, e o pedido continua aberto`;
  return passou ? `o último dia da lei foi ${quando}, e o ${oQue} continua aberto` : `o prazo da lei corre até ${quando}, e o ${oQue} continua aberto`;
}
