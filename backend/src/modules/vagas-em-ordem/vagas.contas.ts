import { somarDias } from '../../common/data';
import { DIAS } from '../vagas/vagas';
import { entraNaNoite, travadoPelaIdade } from '../vagas/decisao/decisao';
import { PASSOS_DA_CONDUCAO } from '../vagas/pre-entrevista/perguntas';

// A ORDEM DAS FICHAS E O CAMINHO DA VAGA (fase CV4, CV-10; protótipo `mockups/regem-campanhas-e-vagas.html`). Conta pura: sem banco, sem
// relógio e sem IA. A ordem sai de TRÊS respostas de lista fechada: a experiência na função, o horário da vaga e quando a pessoa começa.
//
// O que a pessoa escreveu com as palavras dela não entra aqui, nem o nome, a idade, o bairro, a condução, a foto ou os filhos: o tipo
// `RespostasDaFicha` é a lista inteira do que a conta conhece. A idade só trava ("18 anos ou mais?"), pela mesma régua da decisão, e nunca
// soma nem tira ponto. A conta mostra a ordem; quem chama, aprova ou recusa é uma pessoa.

export const PESOS = ['iguais', 'experiencia', 'horario'] as const;
export type Peso = (typeof PESOS)[number];
export const ehPeso = (v: unknown): v is Peso => typeof v === 'string' && (PESOS as readonly string[]).includes(v);

/** Tudo o que a ordem conhece de uma ficha. Campo novo aqui é decisão do dono: o que não está na lista não conta. */
export interface RespostasDaFicha {
  id: string;
  maiorDe18: boolean | null;
  /** `sim` (na função), `outra` (em outra área) ou `primeiro`. */
  experiencia: string | null;
  /** O tempo marcado em cada trabalho contado na ficha (lista fechada). A pré-entrevista não pergunta: vem vazio. */
  tempos: readonly string[];
  tipoVaga: string | null;
  dias: readonly string[];
  /** `dia`, `noite` ou `tanto`. A ficha da página não pergunta: quem a manda leu o horário da vaga antes. */
  turno: string | null;
  comeca: string | null;
  chegouEm: number;
}

export interface HorarioDaVaga {
  dias: readonly string[];
  entrada: string;
  saida: string;
  idadeMinima: number;
}

export const SITUACOES_DA_ORDEM = ['ver', 'semexp', 'parte', 'semdado', 'fora', 'trava'] as const;
export type SituacaoNaOrdem = (typeof SITUACOES_DA_ORDEM)[number];
export const NOME_DA_SITUACAO: Readonly<Record<SituacaoNaOrdem, string>> = {
  ver: 'Ver primeiro',
  semexp: 'Sem experiência',
  parte: 'Só parte dos dias',
  semdado: 'Falta saber o horário',
  fora: 'Não pode no horário',
  trava: 'A lei não deixa',
};

const EXPERIENCIA: Readonly<Record<string, { pontos: number; nome: string }>> = {
  ate6m: { pontos: 1, nome: 'Até 6 meses' },
  '6m1a': { pontos: 2, nome: 'De 6 meses a 1 ano' },
  '1a2a': { pontos: 3, nome: 'De 1 a 2 anos' },
  '2a': { pontos: 3, nome: 'Mais de 2 anos' },
};
const DO_MENOR_AO_MAIOR = ['ate6m', '6m1a', '1a2a', '2a'];

export interface LinhaDoPorque {
  oque: string;
  resposta: string;
  pontos: number;
  de: number;
}
/** Por que a ficha de quem tem menos de 18 anos não entra, com as palavras de cada lugar da tela e do recado. */
export interface Trava {
  /** `noite`: a vaga passa das 22h. `idade`: a Página de vagas pede a idade. `turno`: a pessoa marcou que pode à noite. */
  motivo: 'noite' | 'idade' | 'turno';
  nome: string;
  titulo: string;
  texto: string;
  /** Para quem tenta convidar. */
  fora: string;
  /** Para a pessoa que mandou a ficha. */
  recado: string;
}
function aTrava(f: Pick<RespostasDaFicha, 'maiorDe18' | 'turno'>, vaga: HorarioDaVaga): Trava | null {
  const vagaNaNoite = entraNaNoite(vaga.entrada, vaga.saida);
  if (!travadoPelaIdade({ maiorDe18: f.maiorDe18, turno: f.turno, idadeMinima: vaga.idadeMinima, vagaNaNoite })) return null;
  if (vagaNaNoite)
    return {
      motivo: 'noite', nome: 'A lei não deixa', titulo: 'A lei não deixa nesta vaga', fora: 'A lei não deixa nesta vaga.',
      texto: 'Quem tem menos de 18 anos não trabalha depois das 22:00. Pode servir para uma vaga de dia.',
      recado: 'Esta vaga passa das 22h, e a lei só deixa a partir dos 18 anos. Quando abrir uma vaga de dia, podemos te chamar?',
    };
  const anos = vaga.idadeMinima;
  if (anos >= 18)
    return {
      motivo: 'idade', nome: `A vaga pede ${anos} anos`, titulo: `A vaga pede ${anos} anos`, fora: `A vaga pede ${anos} anos ou mais.`,
      texto: `A Página de vagas desta loja pede ${anos} anos ou mais, e a pessoa disse que tem menos de 18.`,
      recado: `Esta vaga é para quem tem ${anos} anos ou mais. Agradecemos a sua ficha.`,
    };
  return {
    motivo: 'turno', nome: 'A lei não deixa', titulo: 'A lei não deixa de noite', fora: 'Marcou que pode à noite, e a lei só deixa a partir dos 18 anos.',
    texto: 'A pessoa tem menos de 18 anos e marcou que pode à noite. A lei só deixa o trabalho de dia.',
    recado: 'Você marcou que pode à noite, e a lei só deixa a partir dos 18 anos. Se quiser só o turno do dia, responda aqui.',
  };
}

export interface ContaDaFicha {
  situacao: SituacaoNaOrdem;
  trava: Trava | null;
  nota: number;
  /** O máximo da conta: 7 com os pesos iguais, 10 com um deles em dobro. */
  de: number;
  porque: LinhaDoPorque[];
  /** "Pode todos os dias", "Pode 2 de 3 dias", "Não pode", "Tem menos de 18". */
  horario: string;
  temExperiencia: boolean;
}

function daExperiencia(f: RespostasDaFicha): { pontos: number; nome: string } {
  if (f.experiencia !== 'sim') return { pontos: 0, nome: f.experiencia ? 'Nunca trabalhou na função' : 'Não disse' };
  const maior = [...f.tempos].filter((t) => t in EXPERIENCIA).sort((a, b) => DO_MENOR_AO_MAIOR.indexOf(b) - DO_MENOR_AO_MAIOR.indexOf(a))[0];
  // Já trabalhou e ninguém perguntou por quanto tempo: vale o começo da escada, e a tela diz que falta saber.
  return maior ? EXPERIENCIA[maior] : { pontos: 1, nome: 'Já trabalhou, sem dizer por quanto tempo' };
}

/** Quantos dos dias da vaga a pessoa pode, e se o turno dela serve. Nulo: a ficha não diz. */
export function podeNoHorario(f: Pick<RespostasDaFicha, 'tipoVaga' | 'dias' | 'turno'>, vaga: HorarioDaVaga): { dias: number | null; turno: boolean } {
  const daNoite = entraNaNoite(vaga.entrada, vaga.saida);
  const turno = !f.turno || f.turno === 'tanto' || (daNoite ? f.turno === 'noite' : f.turno === 'dia');
  const marcados = vaga.dias.filter((d) => f.dias.includes(d)).length;
  if (f.dias.length) return { dias: marcados, turno };
  // Quem quer a vaga fixa escolheu a escala, e a escala cai em qualquer dia: a ficha não pergunta os dias a essa pessoa.
  return { dias: f.tipoVaga === 'fixa' || f.tipoVaga === 'tanto' ? vaga.dias.length : null, turno };
}

function doHorario(f: RespostasDaFicha, vaga: HorarioDaVaga): { pontos: number; nome: string; caso: 'todos' | 'parte' | 'fora' | 'semdado' } {
  const { dias, turno } = podeNoHorario(f, vaga);
  if (dias === null) return { pontos: 0, nome: 'Não disse os dias', caso: 'semdado' };
  if (!turno || !dias) return { pontos: 0, nome: 'Não pode', caso: 'fora' };
  if (dias === vaga.dias.length) return { pontos: 3, nome: 'Pode todos os dias', caso: 'todos' };
  return { pontos: 1, nome: `Pode ${dias} de ${vaga.dias.length} dias`, caso: 'parte' };
}

/** A conta de uma ficha para uma vaga, com o porquê escrito linha por linha. */
export function contaDaFicha(f: RespostasDaFicha, vaga: HorarioDaVaga, peso: Peso = 'iguais'): ContaDaFicha {
  const e = daExperiencia(f);
  const h = doHorario(f, vaga);
  const vezesE = peso === 'experiencia' ? 2 : 1;
  const vezesH = peso === 'horario' ? 2 : 1;
  const ja = f.comeca === 'imediato';
  const porque: LinhaDoPorque[] = [
    { oque: 'Experiência na função', resposta: e.nome, pontos: e.pontos * vezesE, de: 3 * vezesE },
    { oque: 'Horário da vaga', resposta: h.nome, pontos: h.pontos * vezesH, de: 3 * vezesH },
    { oque: 'Quando começa', resposta: ja ? 'Na hora' : f.comeca ? 'Precisa de um prazo' : 'Não disse', pontos: ja ? 1 : 0, de: 1 },
  ];
  const trava = aTrava(f, vaga);
  const situacao: SituacaoNaOrdem = trava
    ? 'trava'
    : h.caso === 'fora' || h.caso === 'semdado' || h.caso === 'parte'
      ? h.caso
      : e.pontos
        ? 'ver'
        : 'semexp';
  return {
    situacao,
    trava,
    nota: porque.reduce((s, l) => s + l.pontos, 0),
    de: porque.reduce((s, l) => s + l.de, 0),
    porque,
    horario: trava ? 'Tem menos de 18' : h.nome,
    temExperiencia: e.pontos > 0,
  };
}

/** As fichas na ordem de olhar: a situação, a nota e, no empate, quem chegou antes. O id fecha a ordem (V168). */
export function naOrdem<F extends RespostasDaFicha>(fichas: readonly F[], vaga: HorarioDaVaga, peso: Peso = 'iguais'): Array<{ ficha: F; conta: ContaDaFicha }> {
  return fichas
    .map((ficha) => ({ ficha, conta: contaDaFicha(ficha, vaga, peso) }))
    .sort(
      (a, b) =>
        SITUACOES_DA_ORDEM.indexOf(a.conta.situacao) - SITUACOES_DA_ORDEM.indexOf(b.conta.situacao) ||
        b.conta.nota - a.conta.nota ||
        a.ficha.chegouEm - b.ficha.chegouEm ||
        (a.ficha.id < b.ficha.id ? -1 : a.ficha.id > b.ficha.id ? 1 : 0),
    );
}

/** A quem o convite não se oferece: a lei não deixa, ou o horário da vaga não serve. Responder, sempre dá. */
export const podeConvidar = (s: SituacaoNaOrdem): boolean => s !== 'trava' && s !== 'fora';

// ─── os dias e as horas escritos ─────────────────────────────────────────

const NOME_DO_DIA: Readonly<Record<string, string>> = { seg: 'segunda', ter: 'terça', qua: 'quarta', qui: 'quinta', sex: 'sexta', sab: 'sábado', dom: 'domingo' };
const DA_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const emLista = (p: readonly string[]): string => (p.length < 2 ? (p[0] ?? '') : `${p.slice(0, -1).join(', ')} e ${p[p.length - 1]}`);

/** "sexta a domingo", "segunda, quarta e sexta", "todos os dias". */
export function diasEscritos(dias: readonly string[]): string {
  const certos = (DIAS as readonly string[]).filter((d) => dias.includes(d));
  if (certos.length === 7) return 'todos os dias';
  const de = (DIAS as readonly string[]).indexOf(certos[0]);
  const seguidos = certos.length > 2 && certos.every((d, i) => (DIAS as readonly string[]).indexOf(d) === de + i);
  return seguidos ? `${NOME_DO_DIA[certos[0]]} a ${NOME_DO_DIA[certos[certos.length - 1]]}` : emLista(certos.map((d) => NOME_DO_DIA[d]));
}
/** "Sexta a domingo, das 18:00 às 02:00". */
export const quandoEscrito = (v: Pick<HorarioDaVaga, 'dias' | 'entrada' | 'saida'>): string => `${maiuscula(diasEscritos(v.dias))}, das ${v.entrada} às ${v.saida}`;

/** "quarta, 14/04" (a data de uma `AAAA-MM-DD`, sem fuso no meio). */
export const diaEscrito = (iso: string): string => `${DA_SEMANA[new Date(`${iso}T12:00:00Z`).getUTCDay()]}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** "na quarta, 14/04", "no sábado, 17/04". */
export const noDia = (iso: string): string => `${[0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay()) ? 'no' : 'na'} ${diaEscrito(iso)}`;

// ─── quem espera resposta ────────────────────────────────────────────────

export const MAIS_CONVITES_POR_VEZ = 20;
export const DIAS_SEM_RESPOSTA = [2, 3, 5] as const;
export const LEMBRETES = ['vespera', 'duas_horas', 'os_dois'] as const;
export type Lembrete = (typeof LEMBRETES)[number];

const emDias = (iso: string): number => Math.round(Date.parse(`${iso}T12:00:00Z`) / 86_400_000);
/** Dias de calendário entre duas datas. */
export const diasEntre = (de: string, ate: string): number => emDias(ate) - emDias(de);
const haDias = (n: number): string => (n <= 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`);

/** As datas desta ficha, já no dia da loja. Nulo: não aconteceu. */
export interface OndeEsta {
  chegou: string;
  /** Alguém da loja respondeu a esta pessoa. */
  respondida: string | null;
  /** O convite que ainda vale, sem a escolha. */
  convidada: string | null;
  /** O convite está pronto e ninguém o mandou: a conversa com a pessoa não estava aberta no número da loja. */
  porMandar?: boolean;
  /** Ela avisou que não pode ir. */
  naoPode?: string | null;
  entrevista: { dia: string; hora: string; loja: string } | null;
}
export type AndamentoDaFicha = 'entrevista' | 'nao_pode' | 'por_mandar' | 'convite_sem_resposta' | 'convidada' | 'respondida' | 'sem_resposta' | 'nova';

/** Onde a ficha está: a entrevista marcada, o convite, a resposta da loja, ou há quantos dias a pessoa espera. */
export function andamentoDaFicha(o: OndeEsta, hoje: string, diasSemResposta: number): { andamento: AndamentoDaFicha; dias: number; texto: string } {
  if (o.entrevista) return { andamento: 'entrevista', dias: 0, texto: `Entrevista ${noDia(o.entrevista.dia)}, às ${o.entrevista.hora}` };
  if (o.convidada && o.porMandar) return { andamento: 'por_mandar', dias: diasEntre(o.convidada, hoje), texto: 'Convite pronto, falta mandar' };
  if (o.convidada) {
    const n = diasEntre(o.convidada, hoje);
    return n >= diasSemResposta ? { andamento: 'convite_sem_resposta', dias: n, texto: `Não respondeu ao convite de ${n} dias atrás` } : { andamento: 'convidada', dias: n, texto: `Convite mandado ${haDias(n)}` };
  }
  if (o.naoPode) return { andamento: 'nao_pode', dias: diasEntre(o.naoPode, hoje), texto: 'Avisou que não pode ir. Convide de novo' };
  if (o.respondida) return { andamento: 'respondida', dias: diasEntre(o.respondida, hoje), texto: `Respondida ${haDias(diasEntre(o.respondida, hoje))}` };
  const n = diasEntre(o.chegou, hoje);
  return n >= diasSemResposta ? { andamento: 'sem_resposta', dias: n, texto: `Sem resposta há ${n} dias` } : { andamento: 'nova', dias: n, texto: `Chegou ${haDias(n)}` };
}
/** Quem está esperando a loja: ninguém respondeu, o convite não saiu, ou ela pediu outro horário. */
export const esperaALoja = (a: AndamentoDaFicha): boolean => a === 'sem_resposta' || a === 'por_mandar' || a === 'nao_pode';
/** O que o aviso do Mister conta: quem espera a loja e quem não respondeu ao convite. */
export const esperaResposta = (a: AndamentoDaFicha): boolean => esperaALoja(a) || a === 'convite_sem_resposta';

// ─── os horários de entrevista ───────────────────────────────────────────

export const MINUTOS_DA_CONVERSA = 30;
export const MAIS_HORARIOS_POR_VEZ = 8;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** As horas que "a partir das 15:00, 2 conversas" abre. A conversa que passaria da meia-noite não entra. */
export function horasDaEntrevista(aPartir: string, quantas: number): string[] {
  if (!HORA.test(aPartir) || !Number.isInteger(quantas) || quantas < 1 || quantas > MAIS_HORARIOS_POR_VEZ) return [];
  const [h, m] = aPartir.split(':').map(Number);
  return Array.from({ length: quantas }, (_, i) => h * 60 + m + i * MINUTOS_DA_CONVERSA)
    .filter((x) => x + MINUTOS_DA_CONVERSA <= 1440)
    .map((x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`);
}

/** Os dias que a escolha do lembrete cobre: a véspera, o próprio dia, ou os dois. */
export const lembraNaVespera = (l: Lembrete): boolean => l !== 'duas_horas';
export const lembraNoDia = (l: Lembrete): boolean => l !== 'vespera';
/** A véspera de um dia. */
export const vespera = (dia: string): string => somarDias(dia, -1);

// ─── onde as pessoas desistem ────────────────────────────────────────────

export interface NumerosDoCaminho {
  abriram: number;
  comecaram: number;
  terminaram: number;
  entrevistas: number;
  contratadas: number;
  /** Quantas pararam em cada passo da conversa. */
  paradas: ReadonlyArray<{ passo: string; n: number }>;
}
export interface CaminhoDaVaga {
  passos: Array<{ nome: string; n: number }>;
  pararamNoMeio: number;
  naConducao: number;
  frase: string | null;
}

export function caminhoDaVaga(n: NumerosDoCaminho): CaminhoDaVaga {
  const pararamNoMeio = Math.max(0, n.comecaram - n.terminaram);
  const naConducao = Math.min(
    pararamNoMeio,
    n.paradas.filter((p) => (PASSOS_DA_CONDUCAO as readonly string[]).includes(p.passo)).reduce((s, p) => s + p.n, 0),
  );
  const frase = !pararamNoMeio
    ? null
    : !naConducao
      ? `${pararamNoMeio === 1 ? 'Uma pessoa parou' : `${pararamNoMeio} pessoas pararam`} no meio da conversa.`
      : pararamNoMeio === 1
        ? 'Uma pessoa parou no meio, nas perguntas da condução.'
        : `Das ${pararamNoMeio} que pararam no meio, ${naConducao} ${naConducao === 1 ? 'parou' : 'pararam'} nas perguntas da condução.`;
  return {
    passos: [
      { nome: 'Abriram a página', n: n.abriram },
      { nome: 'Começaram a ficha', n: n.comecaram },
      { nome: 'Terminaram', n: n.terminaram },
      { nome: 'Fizeram entrevista', n: n.entrevistas },
      { nome: 'Contratadas', n: n.contratadas },
    ],
    pararamNoMeio,
    naConducao,
    frase,
  };
}
