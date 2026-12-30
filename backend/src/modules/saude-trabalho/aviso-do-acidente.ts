import { somarDias } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { quandoEm } from './acidente-na-tela';
import type { CasoLido } from './acidentes.leitura';
import { oQueFaltaNaFicha, situacaoDoCaso } from './contas-do-acidente';
import { diaComSemana, horaNaTela, nomes, ONDE_FICA, quandoFoi } from './frases-da-saude';

// O AVISO DO PRAZO DE COMUNICAR UM ACIDENTE (fase SS3): o que dizer agora de cada caso que ainda não tem o número da comunicação, a partir da
// MESMA leitura da tela. Quem manda é a volta dos avisos do Mister (`mister/mister-avisos-saude.ts`).
//
//  • A mensagem não diz quem se machucou: ela aparece na tela de bloqueio do celular. O nome está em Acidentes, para quem vê os acidentes.
//  • Nunca diz que o acidente foi comunicado: quem comunica é o contador, e o que prova é o número.

/**
 * O desenho diz que este é "um dos avisos obrigatórios". ESPERA O SIM DO DONO: até lá é um aviso comum, ligado de fábrica, que a pessoa pode
 * calar e desligar. Com o sim, isto vira `true` e `saude_acidente` entra em `AVISOS_OBRIGATORIOS` (`mister/mister-travas.ts`); a spec do
 * Mister cobra os dois juntos.
 */
export const O_PRAZO_NAO_SE_DESLIGA: boolean = false;

/** No último dia, a esta hora, o número que não voltou é cobrado da loja: ainda dá para achar o contador. */
export const HORA_DA_COBRANCA = '17:00';
/** Depois do prazo, de quanto em quanto tempo ele cobra, até o número ser anotado. */
const DIAS_ENTRE_COBRANCAS = 7;

/**
 * Em que passo o caso está: 0, alguém abriu; 1, é o último dia e nada chegou ao contador; 2, são 17:00 desse dia; de 3 em diante, o prazo
 * passou, um passo por semana. Só um passo maior que o da última mensagem manda outra.
 */
export function passoDoAviso(x: Pick<CasoLido, 'caso' | 'loja' | 'prazos'>, agora: Date): number {
  const passou = diasEntre(x.prazos.comunicar, x.loja.hoje);
  if (passou > 0) return 3 + Math.floor((passou - 1) / DIAS_ENTRE_COBRANCAS);
  if (passou < 0) return 0;
  if (horaNaTela(agora, x.loja.fuso) >= HORA_DA_COBRANCA) return 2;
  return x.caso.mandadoEm ? 0 : 1;
}

export interface AvisoDoAcidente {
  /** O id do caso: é um aviso por caso. */
  chave: string;
  /** Onde aconteceu, que pode não ser a loja da pessoa. */
  unidadeId: string;
  fuso: string;
  /** Até quando comunicar. */
  dia: string;
  passo: number;
  titulo: string;
  detalhe: string;
  soPresidente: boolean;
  /** Quem abriu o caso já sabe: a primeira mensagem não vai a ele. */
  abriu: string | null;
  /** O texto já chegou ao contador: falta o número. */
  comOContador: boolean;
}

const AQUI = `em ${ONDE_FICA.equipe.texto}, na parte Acidentes.`;

function oTitulo(x: CasoLido, comOContador: boolean): string {
  const { hoje, nome } = x.loja;
  const { comunicar } = x.prazos;
  const quando = `alguém se machucou ${quandoFoi(x.caso.dia, hoje)}`;
  const oQue =
    comunicar < hoje ? `${quando}, e o prazo de comunicar passou ${quandoFoi(comunicar, hoje)}`
      : comOContador ? `${quando}: falta o número da comunicação`
        : `${quando}: comunicar até ${comunicar === hoje ? 'hoje, ' : comunicar === somarDias(hoje, 1) ? 'amanhã, ' : ''}${diaComSemana(comunicar, hoje)}`;
  return `${deFora(nome, 40)} · ${oQue}`;
}

/** O que o contador já tem, e o que a pessoa faz agora. */
function oTexto(x: CasoLido): [falta: string, fazer: string] {
  const faltam = oQueFaltaNaFicha(x.caso);
  if (faltam.length) return [`Ainda falta dizer ${nomes(faltam)}.`, `Responda e mande ${AQUI}`];
  switch (x.papeis[0]?.situacao) {
    case 'saindo': return ['O texto está saindo para ele.', `Acompanhe ${AQUI}`];
    case 'nao_saiu': return ['O texto não saiu para ele.', `Veja por quê e mande de novo ${AQUI}`];
    default: return ['Está tudo escrito para ele.', `Confira e mande, com o seu PIN, ${AQUI}`];
  }
}

function oDetalhe(x: CasoLido, comOContador: boolean): string {
  const { hoje } = x.loja;
  if (comOContador)
    return `O texto chegou ao contador ${quandoEm(x, x.caso.mandadoEm!)}, e o número da comunicação ainda não voltou. O caso só acaba com ele.\n\nCobre o contador, e anote o número ${AQUI}`;
  const [falta, fazer] = oTexto(x);
  const socorro = x.caso.dia === hoje && oQueFaltaNaFicha(x.caso).length > 0 ? 'Se a pessoa precisar de ajuda agora, ligue 192.' : '';
  const regra = x.prazos.comunicar < hoje ? 'Comunique mesmo assim, e hoje. Quem envia é o contador.' : 'Precisa comunicar mesmo que a pessoa não fique fora, e quem envia é o contador.';
  return [socorro, `${regra} ${falta}`, fazer].filter(Boolean).join('\n\n');
}

/** Só para o caso sem o número e que continua na lista (`lerCasos` com `abertos`). */
export function avisoDoAcidente(x: CasoLido, gerenteVe: boolean, agora: Date): AvisoDoAcidente {
  const comOContador = situacaoDoCaso(x.caso) === 'com_contador';
  return {
    chave: x.id, unidadeId: x.loja.id, fuso: x.loja.fuso, dia: x.prazos.comunicar, passo: passoDoAviso(x, agora), titulo: oTitulo(x, comOContador), detalhe: oDetalhe(x, comOContador),
    soPresidente: !gerenteVe, abriu: x.abriu, comOContador,
  };
}
