import { nomeNoTexto, temContato } from '../../../common/resposta-publica';
import { diaCurto, diaDe } from '../avaliacoes.comum';
import type { Lida } from '../avaliacoes.leitura';
import { NOME_DO_LUGAR } from '../avaliacoes.regras';
import type { Motivo } from '../motivo-da-nota';
import type { ForaDaLista, Problema } from '../problemas/problemas.leitura';
import { contasDoMes, ehProblema, prazoDaLei, type ContasDoMes } from '../problemas/problemas.regras';
import { assuntoDoRegistro, plural, type LugarDoRegistro, type Tom, type Topo } from '../problemas/problemas.textos';

// O REGISTRO DO MÊS (RC4; protótipo `mockups/regem-avaliacoes-e-clientes.html`, "Registro do mês"). Puro. Cada reclamação vira uma linha com o dia, o
// lugar, o assunto e o que a loja fez. O assunto sai de uma lista fixa: nada do que o cliente escreveu, nem o nome dele, chega aqui (RC-14).

/** De onde a linha abre: a pessoa em "Quem teve problema", a avaliação, o caso em Atendimento, a que a equipe anotou, ou de lugar nenhum: dela só ficou a linha. */
export type TipoDaLinha = 'problema' | 'avaliacao' | 'atendimento' | 'anotada' | 'guardada';
export interface LinhaDoRegistro {
  tipo: TipoDaLinha;
  id: string;
  lugar: LugarDoRegistro;
  lojaId: string | null;
  loja: string | null;
  emMs: number;
  dia: string;
  hora: string;
  assunto: string;
  feito: string;
  /** O dia em que ficou resolvida. Nulo: aberta. */
  resolvida: string | null;
}
type Feito = Pick<LinhaDoRegistro, 'feito' | 'resolvida'>;

const minuscula = (t: string): string => (/^\p{Lu}(?:\p{Ll}|\s)/u.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const NO_ATENDIMENTO = 'Resolvida em Atendimento';
const COM_A_EQUIPE = 'A equipe está cuidando em Atendimento';

/** O que a loja fez por quem comprou pelo cardápio dela. */
export function feitoDoProblema(p: Pick<Problema, 'desculpa' | 'dispensa' | 'sit' | 'porQueNao' | 'casoAberto' | 'casoFechadoEm' | 'dia' | 'fuso' | 'conferencia'>): Feito {
  const d = p.desculpa;
  if (d?.situacao === 'mandando') return { feito: 'A desculpa está saindo', resolvida: null };
  if (d?.situacao === 'incerta') return { feito: 'O WhatsApp não confirmou a mensagem', resolvida: null };
  if (d) {
    const respondeu = p.conferencia?.o === 'saiu_certo' ? 'A loja conferiu o pedido e respondeu' : 'Desculpa mandada';
    return { feito: d.brinde ? `Desculpa e ${minuscula(d.brinde)} no próximo pedido` : respondeu, resolvida: d.dia };
  }
  if (p.dispensa) {
    const o = { falei: 'A loja falou com a pessoa', nao_foi_erro: 'A loja conferiu: não foi erro dela', outro: 'A loja olhou e não mandou mensagem' }[p.dispensa.o];
    return { feito: o, resolvida: diaDe(p.dispensa.em, p.fuso) };
  }
  if (p.sit === 'nao' && !p.casoAberto && p.casoFechadoEm !== null) return { feito: NO_ATENDIMENTO, resolvida: diaDe(p.casoFechadoEm, p.fuso) };
  const falta = {
    mandar: 'Desculpa escrita, falta mandar', conferir: 'Falta ouvir a cozinha', fechada: `Falta responder até ${diaCurto(prazoDaLei(p.dia))}`,
    nao: p.porQueNao === 'prazo' ? 'Passaram os 5 dias sem resposta' : 'Falta falar com a pessoa por outro caminho', mandada: '', voltou: '',
  }[p.sit];
  return { feito: falta, resolvida: null };
}

/** A que não vira desculpa pelo WhatsApp: a de saúde, a do pedido cancelado e a nota baixa sem um motivo que dê para conferir. */
export function feitoDaDeFora(p: Pick<ForaDaLista, 'por' | 'casoAberto' | 'casoFechadoEm' | 'canceladoEm' | 'fuso'>): Feito {
  if (p.casoAberto) return { feito: COM_A_EQUIPE, resolvida: null };
  const cancelado = p.por === 'cancelado';
  const em = p.casoFechadoEm ?? (cancelado ? p.canceladoEm : null);
  if (em === null) return { feito: 'Ficou sem resposta', resolvida: null };
  return { feito: cancelado ? 'O pedido foi cancelado' : NO_ATENDIMENTO, resolvida: diaDe(em, p.fuso) };
}

/** A avaliação que conta como reclamação: a baixa com comentário, e a do meio quando o cliente diz o que deu errado. */
export const ehReclamacao = (a: { nota: number | null; texto: string | null; motivo: Motivo }): boolean =>
  !!a.texto?.trim() && a.nota !== null && (a.nota < 3 || (a.nota < 5 && ehProblema(a.motivo)));

/** O que a loja fez da avaliação do iFood ou do Google. */
export function feitoDaAvaliacao(a: Pick<Lida, 'lugar' | 'sit' | 'fuso' | 'respondidaEm' | 'dispensadaPor' | 'dispensadaEm' | 'casoFechadoEm' | 'proposta' | 'prazo'>): Feito {
  const lugar = NOME_DO_LUGAR[a.lugar];
  const no = (em: number | null | undefined): string | null => (em == null ? null : diaDe(em, a.fuso));
  if (a.sit === 'respondida') return { feito: `Respondida no ${lugar}`, resolvida: no(a.respondidaEm ?? a.casoFechadoEm) };
  if (a.sit === 'conferindo') return { feito: `Resposta mandada, falta o ${lugar} mostrar`, resolvida: null };
  if (a.sit === 'responder') return { feito: a.proposta ? 'Resposta escrita, falta publicar' : `Falta responder${a.prazo ? ` até ${diaCurto(a.prazo)}` : ''}`, resolvida: null };
  if (a.dispensadaPor) return { feito: a.dispensadaPor === 'falei' ? 'A loja falou com a pessoa' : 'A loja escolheu não responder', resolvida: no(a.dispensadaEm) };
  if (a.casoFechadoEm !== null) return { feito: NO_ATENDIMENTO, resolvida: no(a.casoFechadoEm) };
  return { feito: 'Ficou sem resposta', resolvida: null };
}
/** O que se guarda do que a loja fez da avaliação do Google, depois que o texto dela sai daqui. */
export type ComoResolveu = 'respondida' | 'falei' | 'nao_respondeu';
export const feitoDaGuardada = (como: ComoResolveu | null, dia: string | null): Feito => ({
  feito: como ? { respondida: 'Respondida no Google', falei: 'A loja falou com a pessoa', nao_respondeu: 'A loja escolheu não responder' }[como] : 'Ficou sem resposta', resolvida: dia,
});
export const assuntoDaNota = (motivo: string): string => assuntoDoRegistro({ motivo: ehProblema(motivo) ? motivo : null, confirmado: true, atraso: null, produtos: [] });

/** Da mais nova para a mais antiga; o id desempata o mesmo minuto (V168). */
export const maisNovaAntes = (a: Pick<LinhaDoRegistro, 'emMs' | 'id'>, b: Pick<LinhaDoRegistro, 'emMs' | 'id'>): number => b.emMs - a.emMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// ─── o que se diz do mês ─────────────────────────────────────────────────────

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const nomeDoMes = (mes: string): string => MESES[Number(mes.slice(5, 7)) - 1];
/** "janeiro de 2027". */
export const mesDito = (mes: string): string => `${nomeDoMes(mes)} de ${mes.slice(0, 4)}`;

export function faixaDoMes(l: readonly Pick<LinhaDoRegistro, 'dia' | 'resolvida'>[], mes: string, corrente: boolean): Topo {
  const abertas = l.filter((x) => !x.resolvida).map((x) => x.dia).sort();
  const nome = nomeDoMes(mes);
  if (abertas.length) return { tom: 'warn', titulo: `${plural(abertas.length, 'reclamação aberta', 'reclamações abertas')}`, texto: `A mais antiga é de ${diaCurto(abertas[0])}.` };
  if (!l.length) return { tom: 'info', titulo: 'Nenhuma reclamação', texto: corrente ? `Em ${nome}, até hoje, nada chegou.` : `Em ${nome}, nada chegou.` };
  return corrente
    ? { tom: 'ok', titulo: 'Nenhuma reclamação aberta', texto: `As de ${nome}, até hoje, foram resolvidas.` }
    : { tom: 'ok', titulo: `${nome[0].toUpperCase()}${nome.slice(1)} está fechado`, texto: 'Todas as reclamações do mês foram resolvidas.' };
}
export const numerosDoMes = (c: ContasDoMes): { nome: string; valor: string }[] => [
  { nome: 'Reclamações', valor: String(c.total) }, { nome: 'Resolvidas', valor: String(c.resolvidas) }, { nome: 'Abertas', valor: String(c.abertas) },
  { nome: 'Tempo até resolver', valor: demoraDita(c.demora) },
];
/** "Em média, 1,3 dia". Sem nenhuma resolvida, não há média para dizer. */
export function demoraDita(demora: string): string {
  if (!demora) return 'Nenhuma resolvida ainda';
  return Number(demora.replace(',', '.')) < 2 ? `Em média, ${demora} dia` : `Em média, ${demora} dias`;
}

/** As anotadas do Reclame Aqui nos últimos 6 meses: ele olha quantas a loja respondeu. */
export const MESES_DO_RECLAME_AQUI = 6;
export const DIAS_DO_CONSUMIDOR = 10;
export interface OutroLugar {
  lugar: 'cardapio' | 'reclame_aqui' | 'consumidor';
  titulo: string;
  texto: string;
  tom: Tom;
}
export interface DosOutrosLugares {
  hoje: string;
  /** O último dia de cada reclamação da compra pelo cardápio, em ordem. */
  daLei: readonly string[];
  reclameAqui: { total: number; respondidas: number };
  /** O dia de cada reclamação do consumidor.gov.br ainda sem resposta, em ordem. */
  consumidor: readonly string[];
}
export function outrosLugares(o: DosOutrosLugares): OutroLugar[] {
  const vence = (dia: string): string => (dia < o.hoje ? `a primeira venceu em ${diaCurto(dia)}` : `a primeira vence em ${diaCurto(dia)}`);
  const { total, respondidas } = o.reclameAqui;
  const tomDe = (dias: readonly string[]): Tom => (!dias.length ? 'ok' : dias[0] < o.hoje ? 'crit' : 'warn');
  return [
    {
      lugar: 'cardapio', titulo: 'Compra pelo cardápio da loja', tom: tomDe(o.daLei),
      texto: `A lei dá 5 dias para responder. ${o.daLei.length ? `${plural(o.daLei.length, 'reclamação espera', 'reclamações esperam')}; ${vence(o.daLei[0])}.` : 'Nenhuma espera agora.'}`,
    },
    {
      lugar: 'reclame_aqui', titulo: 'Reclame Aqui', tom: total && respondidas * 2 < total ? 'crit' : total > respondidas ? 'warn' : 'ok',
      texto: `${
        !total ? `Nenhuma anotada nos últimos ${MESES_DO_RECLAME_AQUI} meses.`
        : respondidas === total ? (total === 1 ? `A única dos últimos ${MESES_DO_RECLAME_AQUI} meses foi respondida.` : `As ${total} dos últimos ${MESES_DO_RECLAME_AQUI} meses foram respondidas.`)
        : `${respondidas === 1 ? 'Foi respondida 1' : `Foram respondidas ${respondidas}`} de ${total} dos últimos ${MESES_DO_RECLAME_AQUI} meses.`
      } Com menos da metade, aparece "Não Recomendada".`,
    },
    {
      lugar: 'consumidor', titulo: 'consumidor.gov.br', tom: tomDe(o.consumidor),
      texto: `Quem participa tem ${DIAS_DO_CONSUMIDOR} dias para responder cada uma. ${o.consumidor.length ? `${plural(o.consumidor.length, 'reclamação espera', 'reclamações esperam')}; ${vence(o.consumidor[0])}.` : 'Nenhuma espera agora.'}`,
    },
  ];
}
export { contasDoMes };

// ─── a que a equipe anota ─────────────────────────────────────────────────────

export const LUGARES_DA_ANOTADA = ['reclame_aqui', 'consumidor', 'balcao', 'telefone', 'outro'] as const;
export type LugarDaAnotada = (typeof LUGARES_DA_ANOTADA)[number];
export const LETRAS_DA_ANOTADA = { min: 5, oQue: 200, feito: 300 } as const;

/** "A cliente Beatriz", "Dona Célia", "seu Antônio". Depois de "seu" vem também o que é de alguém ("o seu Combo"): por isso a lista. */
const DEPOIS_DO_TRATO = /(?<!\p{L})(?:clientes?|dona|seu|senhora?|sr\.?|sra\.?|mo[çc][ao]|rapaz)\s+(\p{Lu}\p{Ll}{2,})/giu;
const NAO_E_NOME = /^(?:pix|combo|cupom|card[áa]pio|pedido|lanche|kit|trio|ifood|google|whatsapp|instagram|reclame|mercado|cart[ãa]o|nota|regem)$/i;
const nomeDepoisDoTrato = (texto: string): string | null => [...texto.matchAll(DEPOIS_DO_TRATO)].map((m) => m[1]).find((n) => /^\p{Lu}\p{Ll}+$/u.test(n) && !NAO_E_NOME.test(n)) ?? null;

/** O que o registro não guarda, e a frase que diz o que tirar. A lista vai para fora da loja. Nulo: pode guardar. */
export function porQueNaoGuarda(texto: string, conhecidos: readonly (string | null)[]): string | null {
  if (temContato(texto)) return 'Tire o telefone, o e-mail ou o link: esta lista pode ir para o fiscal.';
  const nome = nomeNoTexto(texto, { conhecidos }) ?? nomeDepoisDoTrato(texto);
  return nome ? `Tire o nome "${nome}": esta lista vai sem o nome de ninguém.` : null;
}
