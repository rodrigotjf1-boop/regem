import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { proximoDiaUtil } from '../../common/dia-util';
import { diasEntre } from '../../common/regras-escala';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { diaDaVolta, type Periodo } from '../ponto/afastamento';
import { jornadasDaPessoa, LIMITE_DA_JORNADA_MS, PAUSA_MAXIMA_MS, type MarcacaoDaJornada, type TurnoPrevisto } from '../ponto/jornadas';
import { diaBr, diaComSemana, minuscula, noDia, plural, type Faixa } from './frases-da-saude';
import type { Selo } from './pessoa-na-tela';
import { ACIDENTE, PARTES_DO_CORPO, type ComOEquipamento, type ParteDoCorpo } from './regras-da-saude';

// ALGUÉM SE MACHUCOU (fase SS3), sem banco: os prazos, as horas já trabalhadas, em que momento o caso está e o texto do contador. São as
// contas de `prazosAc`, `trabalhou`, `renderAc` e `fichaTxt` do script do protótipo (`mockups/regem-saude-e-seguranca.html`), e a prova é
// o caso dele (`contas-do-acidente.spec.ts`).
//
// Nada aqui diz o que a pessoa teve, o que o médico receitou ou de quem foi a culpa: não há campo para isso. E nada aqui diz que o
// acidente foi comunicado sem o número da comunicação: quem comunica é o contador.

// ─── Os prazos ───────────────────────────────────────────────────────────────

export interface PrazosDoAcidente {
  /** Até quando comunicar: o dia útil seguinte, com os feriados da cidade da loja. */
  comunicar: string;
  /** O primeiro dia fora: o do afastamento anotado no ponto ou, sem ele, o dia seguinte. */
  fora: string;
  /** O dia da volta. Nulo: ninguém anotou o afastamento. */
  volta: string | null;
  /** O dia em que seria o 16º: dali em diante, é a Previdência que paga. */
  aPrevidencia: string;
  /** O dia em que a pessoa faria 30 dias fora: com eles, a volta pede o exame antes. */
  oExameDaVolta: string;
}
/** O afastamento é o MESMO de Pessoas › Gerenciamento de ponto: a ficha aponta para ele e não guarda outra data. */
export function prazosDoAcidente(dia: string, afastamento: Periodo | null, feriadosDaCidade: readonly string[]): PrazosDoAcidente {
  const fora = afastamento?.primeiroDia ?? somarDias(dia, 1);
  return {
    comunicar: proximoDiaUtil(dia, feriadosDaCidade), fora, volta: afastamento ? diaDaVolta(afastamento) : null,
    aPrevidencia: somarDias(fora, ACIDENTE.diasDaLoja), oExameDaVolta: somarDias(fora, ACIDENTE.diasDoExameDaVolta - 1),
  };
}

/** A que horas o Regem pergunta ao contador pelo número. */
export const HORA_DA_PERGUNTA = '15:00';
/**
 * Quando ele pergunta: às 15:00 do dia do prazo. Se o texto só chegou ao contador depois disso, às 15:00 do dia útil que vier. É uma vez por
 * link, e o que chega sem hora marcada é o caso na tela e o aviso à loja.
 */
export function quandoPergunto(chegouEm: Date, comunicar: string, feriadosDaCidade: readonly string[], fuso: string): { dia: string; em: Date } {
  const as15 = (dia: string): Date => instanteDoRelogio(`${dia}T${HORA_DA_PERGUNTA}`, fuso)!;
  const chegou = dataNoFusoDaLoja(chegouEm, fuso);
  let dia = chegou > comunicar ? chegou : comunicar;
  if (chegouEm >= as15(dia)) dia = somarDias(dia, 1);
  dia = proximoDiaUtil(somarDias(dia, -1), feriadosDaCidade);
  return { dia, em: as15(dia) };
}

// ─── Quanto tempo já tinha trabalhado ────────────────────────────────────────

export type HorasTrabalhadas =
  | { sabe: true; minutos: number; entrouEm: number; pausaMin: number; saiuEm: number | null }
  /**
   * `sem_batida`: o ponto não tem nada daquele turno. `sem_saida`: a última entrada é de um turno que já acabou. `incompleta`: falta uma batida
   * no meio. `sem_hora`: ninguém disse a hora do acidente. `nao_lido`: o ponto daquele dia ainda não chegou aqui, e pode ter mais batidas.
   */
  | { sabe: false; porque: 'sem_batida' | 'sem_saida' | 'incompleta' | 'sem_hora' | 'nao_lido' };

const MINUTO = 60_000;
const COMECA = new Set(['entrada', 'intervalo_fim']);

/**
 * Do ponto até a hora do acidente, sem os intervalos. O turno que passa da meia-noite é um só, e quem trabalhou em duas lojas no mesmo turno
 * tem as duas contadas: as batidas são da PESSOA. Sem batida, ou com uma faltando, a resposta é "não sei", nunca zero.
 */
export function horasTrabalhadas(batidas: readonly MarcacaoDaJornada[], turnos: readonly TurnoPrevisto[], acidenteEm: number): HorasTrabalhadas {
  const quando = (m: MarcacaoDaJornada): number => new Date(m.marcadoEm).getTime();
  const antes = batidas.filter((m) => !m.desconsiderada && quando(m) <= acidenteEm).sort((a, b) => quando(a) - quando(b));
  const ultima = antes[antes.length - 1];
  if (!ultima) return { sabe: false, porque: 'sem_batida' };
  const { diaDe, aberta } = jornadasDaPessoa([...antes], [...turnos]);
  if (ultima.tipo === 'saida') {
    // Já tinha saído: conta o turno inteiro, se foi há pouco. Mais que isso, a batida é de outro turno.
    if (acidenteEm - quando(ultima) > PAUSA_MAXIMA_MS) return { sabe: false, porque: 'sem_batida' };
  } else if (acidenteEm - (aberta?.desde ?? 0) > (aberta?.limite ?? LIMITE_DA_JORNADA_MS)) return { sabe: false, porque: 'sem_saida' };
  const doTurno = antes.filter((m) => diaDe.get(m.id) === diaDe.get(ultima.id));
  if (doTurno[0].tipo !== 'entrada') return { sabe: false, porque: 'incompleta' };
  let total = 0;
  let desde: number | null = null;
  for (const m of doTurno) {
    if (COMECA.has(m.tipo) === (desde !== null)) return { sabe: false, porque: 'incompleta' };
    if (desde === null) desde = quando(m);
    else {
      total += quando(m) - desde;
      desde = null;
    }
  }
  if (desde !== null) total += acidenteEm - desde;
  const entrouEm = quando(doTurno[0]);
  const fim = ultima.tipo === 'saida' ? quando(ultima) : acidenteEm;
  const minutos = Math.floor(total / MINUTO);
  return { sabe: true, minutos, entrouEm, pausaMin: Math.floor((fim - entrouEm) / MINUTO) - minutos, saiuEm: ultima.tipo === 'saida' ? quando(ultima) : null };
}

/** "4h38", "0h07". */
export const horasEscritas = (minutos: number): string => `${Math.floor(minutos / 60)}h${String(minutos % 60).padStart(2, '0')}`;
const pausaEscrita = (min: number): string =>
  min <= 0 ? 'sem intervalo' : min % 60 === 0 ? `com ${plural(min / 60, 'hora', 'horas')} de intervalo` : min < 60 ? `com ${plural(min, 'minuto', 'minutos')} de intervalo` : `com ${horasEscritas(min)} de intervalo`;
export const PORQUE_NAO_SEI: Record<Extract<HorasTrabalhadas, { sabe: false }>['porque'], string> = {
  sem_batida: 'O ponto não tem batida dessa pessoa nesse turno',
  sem_saida: 'A última batida é uma entrada de outro turno, sem a saída',
  incompleta: 'Falta uma batida nesse turno',
  sem_hora: 'Falta a hora em que aconteceu',
  nao_lido: 'O ponto desse dia ainda não chegou inteiro aqui. Abra de novo mais tarde',
};
/** A conta à vista: "Pelo ponto: entrou às 16:02, com 1 hora de intervalo". `hora` escreve o instante no fuso da loja. */
export function deOndeSairamAsHoras(h: HorasTrabalhadas, hora: (instante: number) => string): string {
  if (!h.sabe) return PORQUE_NAO_SEI[h.porque];
  return `Pelo ponto: entrou às ${hora(h.entrouEm)}, ${pausaEscrita(h.pausaMin)}${h.saiuEm === null ? '' : `, e já tinha saído, às ${hora(h.saiuEm)}`}`;
}

// ─── O caso ──────────────────────────────────────────────────────────────────

/** O que a ficha guarda. O que não está aqui não tem onde ser escrito. */
export interface Caso {
  dia: string;
  hora: string | null;
  onde: string | null;
  fazia: string | null;
  viu: string | null;
  parte: ParteDoCorpo | null;
  /** Foi atendida em algum lugar? Nulo: ninguém respondeu. */
  atendida: boolean | null;
  atendidaOnde: string | null;
  atendidaHora: string | null;
  equipamento: ComOEquipamento | null;
  /** A hora em que o texto chegou ao contador (a entrega registrada). */
  mandadoEm: Date | null;
  /** O número da comunicação e o dia em que ela saiu. Sem ele, o caso não acaba. */
  numero: string | null;
  numeroEm: string | null;
  oQueFalhou: string | null;
}

export const MOMENTOS = ['ficha', 'comunicar', 'com_contador', 'comunicado'] as const;
export type Momento = (typeof MOMENTOS)[number];
/** As três perguntas da primeira hora. Sem elas, o contador não tem o que comunicar. */
export type Pergunta = 'hora' | 'fazia' | 'viu';
export function perguntasQueFaltam(c: Pick<Caso, 'hora' | 'onde' | 'fazia' | 'viu'>): Pergunta[] {
  return [...(c.hora ? [] : ['hora' as const]), ...(c.fazia && c.onde ? [] : ['fazia' as const]), ...(c.viu ? [] : ['viu' as const])];
}
/** O que ainda falta para o contador, em palavras: "onde foi, o que a pessoa fazia e quem viu". */
export const oQueFaltaNaFicha = (c: Pick<Caso, 'hora' | 'onde' | 'fazia' | 'viu'>): string[] => [
  ...(c.hora ? [] : ['a hora']), ...(c.onde ? [] : ['onde foi']), ...(c.fazia ? [] : ['o que a pessoa fazia']), ...(c.viu ? [] : ['quem viu']),
];
export function momentoDoCaso(c: Caso): Momento {
  if (c.numero) return 'comunicado';
  if (c.mandadoEm) return 'com_contador';
  return perguntasQueFaltam(c).length ? 'ficha' : 'comunicar';
}
/** Como a lista separa os casos. */
export type SituacaoDoCaso = 'comunicar' | 'com_contador' | 'comunicado';
export const situacaoDoCaso = (c: Caso): SituacaoDoCaso => {
  const m = momentoDoCaso(c);
  return m === 'ficha' ? 'comunicar' : m;
};

/** O selo do prazo de comunicar. */
export function seloDoPrazo(c: Caso, comunicar: string, hoje: string): Selo {
  const m = momentoDoCaso(c);
  if (m === 'comunicado') return { tom: 'ok', texto: 'Comunicado' };
  const falta = diasEntre(hoje, comunicar);
  if (m === 'com_contador') return falta < 0 ? { tom: 'warn', texto: 'Com o contador, e o prazo passou' } : { tom: 'info', texto: 'Com o contador' };
  if (falta < 0) return { tom: 'crit', texto: 'O prazo passou' };
  if (falta === 0) return { tom: 'crit', texto: 'É hoje' };
  return falta === 1 ? { tom: 'warn', texto: 'É amanhã' } : { tom: 'neu', texto: `Faltam ${falta} dias` };
}

/**
 * A faixa do alto do caso, nos quatro momentos. `quando` escreve o instante no relógio da loja: "às 10:20", "ontem, às 10:20". `pergunto`: o
 * que o Regem ainda vai fazer para o número voltar, quando há um lembrete marcado.
 */
export function faixaDoCaso(c: Caso, p: PrazosDoAcidente, hoje: string, quando: (instante: number) => string, pergunto: string | null = null): Faixa {
  const m = momentoDoCaso(c);
  const passou = p.comunicar < hoje;
  if (m === 'comunicado')
    return {
      tom: 'ok', titulo: `Comunicado em ${diaComSemana(c.numeroEm!, hoje)}`,
      texto: `Número ${c.numero}.${p.volta && p.volta <= hoje ? ` A pessoa voltou ${noDia(p.volta, hoje)}.` : ''}`,
    };
  if (m === 'com_contador')
    return {
      tom: passou ? 'warn' : 'ok', titulo: `Mandado ao contador ${quando(c.mandadoEm!.getTime())}`,
      texto: passou ? `O prazo passou ${noDia(p.comunicar, hoje)}, e o número da comunicação ainda não voltou. Cobre hoje.` : `Só acaba quando o número da comunicação voltar.${pergunto ? ` ${pergunto}` : ''}`,
    };
  if (passou) return { tom: 'crit', titulo: `O prazo para comunicar passou ${noDia(p.comunicar, hoje)}`, texto: 'Comunique mesmo assim, e hoje. Quem envia é o contador.' };
  if (m === 'ficha')
    return { tom: 'crit', titulo: 'A pessoa precisa de ajuda agora? Ligue 192', texto: `A ficha pode esperar. O prazo para comunicar vai até ${diaComSemana(p.comunicar, hoje)}.` };
  return {
    tom: 'warn', titulo: `Comunicar até ${p.comunicar === hoje ? 'hoje, ' : ''}${diaComSemana(p.comunicar, hoje)}`,
    texto: 'Mesmo que a pessoa não fique fora. Está tudo escrito para o contador.',
  };
}

export interface LinhaDoPrazo {
  chave: 'comunicar' | 'dias_parados' | 'exame_da_volta' | 'emprego';
  nome: string;
  texto: string;
  selo: Selo | null;
}
/** "Os prazos", na ordem do desenho. Os dias parados saem do afastamento do ponto: sem ele, a resposta é "Não sei ainda". */
export function linhasDosPrazos(c: Caso, p: PrazosDoAcidente, dias: number | null, hoje: string): LinhaDoPrazo[] {
  const voltou = p.volta !== null && p.volta <= hoje;
  const naLoja = dias !== null && dias <= ACIDENTE.diasDaLoja;
  return [
    { chave: 'comunicar', nome: 'Comunicar', texto: `Até ${diaComSemana(p.comunicar, hoje)}. É o dia útil seguinte`, selo: seloDoPrazo(c, p.comunicar, hoje) },
    {
      chave: 'dias_parados', nome: 'A loja paga os dias parados', texto: `Até ${ACIDENTE.diasDaLoja} dias. O ${ACIDENTE.diasDaLoja + 1}º seria ${diaComSemana(p.aPrevidencia, hoje)}`,
      selo:
        dias === null ? { tom: 'neu', texto: 'Não sei ainda' }
        : !naLoja ? { tom: 'warn', texto: `São ${dias} dias` }
        : { tom: voltou ? 'ok' : 'neu', texto: `${voltou ? (dias === 1 ? 'Foi' : 'Foram') : dias === 1 ? 'É' : 'São'} ${plural(dias, 'dia', 'dias')}` },
    },
    {
      chave: 'exame_da_volta', nome: 'Exame da volta', texto: `Só se ficar ${ACIDENTE.diasDoExameDaVolta} dias ou mais fora. Seria ${noDia(p.oExameDaVolta, hoje)}`,
      selo: dias === null ? null : dias >= ACIDENTE.diasDoExameDaVolta ? { tom: 'warn', texto: 'Precisa' } : voltou ? { tom: 'neu', texto: 'Não precisou' } : null,
    },
    {
      chave: 'emprego', nome: 'Um ano de emprego garantido', texto: 'Só se a pessoa receber da Previdência pelo acidente. Conta do fim do auxílio',
      selo: dias === null ? null : !naLoja ? { tom: 'warn', texto: 'Pode ser o caso' } : voltou ? { tom: 'neu', texto: 'Não foi o caso' } : null,
    },
  ];
}

// ─── Os textos prontos ───────────────────────────────────────────────────────

export interface QuemSeMachucou {
  nome: string;
  funcao: string | null;
  loja: string;
}
/** O título do papel dele, na loja e na página do escritório. */
export const tituloParaOContador = (comunicar: string): string => `Acidente de trabalho para comunicar até ${diaBr(comunicar)}`;
/** O texto do contador. A pessoa confere, muda o que quiser e manda: aqui ninguém manda sozinho. */
export function textoParaOContador(c: Caso, quem: QuemSeMachucou, comunicar: string, horas: HorasTrabalhadas, hoje: string): string {
  const ou = (t: string | null): string => (t ? minuscula(t) : 'não sei');
  const atendida =
    c.atendida === null ? 'não sei' : !c.atendida ? 'não' : `sim${c.atendidaOnde ? `, ${c.atendidaOnde}` : ''}${c.atendidaHora ? `, às ${c.atendidaHora}` : ''}`;
  return [
    `Acidente de trabalho para comunicar até ${diaComSemana(comunicar, hoje)}.`,
    '',
    `Pessoa: ${[quem.nome, quem.funcao ? minuscula(quem.funcao) : null, quem.loja].filter(Boolean).join(', ')}`,
    `Quando: ${diaComSemana(c.dia, hoje)}, ${c.hora ? `às ${c.hora}` : 'não sei a hora'}`,
    `Já tinha trabalhado: ${horas.sabe ? horasEscritas(horas.minutos) : 'não sei'}`,
    `Onde: ${ou(c.onde)}`,
    `O que fazia: ${ou(c.fazia)}`,
    `Parte do corpo: ${c.parte ? minuscula(PARTES_DO_CORPO[c.parte]) : 'não sei'}`,
    `Quem viu: ${c.viu ?? 'não sei'}`,
    `Foi atendida: ${atendida}`,
    '',
    'O papel do médico vai da pessoa direto para você.',
    'Por favor, mande o número da comunicação quando sair.',
  ].join('\n');
}
/** O recado à pessoa: o papel do médico não passa pela loja. */
export const recadoDoPapel = (nome: string, telefoneDoContador: string | null): string =>
  `${nome}, melhoras. Mande a foto do papel do médico direto para o contador${telefoneDoContador ? `, neste número: ${telefoneDoContador}` : ''}.\n\nNão precisa mandar para a loja.`;
/** As duas cópias (Lei 8.213, art. 22, § 1º): uma para a pessoa e uma para o sindicato. */
export const recadoDaCopia = (nome: string, dia: string, hoje: string): string =>
  `${nome}, esta é a sua cópia da comunicação do acidente de ${diaComSemana(dia, hoje)}. Guarde com os seus papéis.\n\nMandamos uma cópia também ao sindicato.`;
export const recadoAoSindicato = (loja: string, dia: string, numero: string): string =>
  `Olá. Aqui é da ${loja}.\n\nSegue a cópia da comunicação do acidente de trabalho de ${diaBr(dia)}, número ${numero}.`;
