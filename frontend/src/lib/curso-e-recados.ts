// O CURSO QUE A LEI PEDE, OS RECADOS A UM COLEGA E O SOM NA TELA (fases ST4 e ST5; protótipo `mockups/regem-salao-e-treino.html`; migs 649 e
// 663, só nuvem, desligado de fábrica). Os tipos do que o servidor manda e as frases que a tela junta. A situação de cada curso, a hora sem
// ninguém treinado e o texto de cada recado são sempre do servidor.
import { dataHoraNaLoja, hojeNaLoja } from './hoje-na-loja';
import { comSemana, diaBr, DO_CURSO, emLista, plural, type SituacaoDoCurso } from './regras-do-salao';

// ─── O que o servidor manda ──────────────────────────────────────────────────

/** O último recado sobre um assunto: a quem, quando, e se a pessoa já disse que viu. */
export interface RecadoDado {
  para: string;
  em: string;
  visto: boolean;
}
export type TipoDeRecado = 'lista' | 'cobrancas' | 'pergunta' | 'curso';
export interface RecadoNaTela {
  id: string;
  numero: number;
  tipo: TipoDeRecado;
  para: { id: string; nome: string };
  texto: string;
  /** O que a pessoa digita para ele sair: "enviar 12". */
  frase: string;
  mandadoEm: string | null;
  visto: boolean;
}
/** O recado na tela de quem recebe. */
export interface RecadoParaMim {
  id: string;
  tipo: TipoDeRecado;
  titulo: string;
  loja: string;
  de: string | null;
  em: string;
  texto: string;
}
export interface RecadosParaMim {
  recados: RecadoParaMim[];
}
export interface SomNaTela {
  id: string;
  lojaId: string;
  loja: string;
  /** O dia do turno e a hora, no relógio da loja. */
  dia: string;
  hora: string;
  porNome: string | null;
  baixouAs: string | null;
  /** 1: a primeira em 30 dias. */
  vez: number;
}
interface LadoDaTroca {
  nome: string;
  de: string;
  para: string;
}
export interface TrocaNaTela {
  a: LadoDaTroca;
  b: LadoDaTroca;
}
export interface HoraDescoberta {
  dia: string;
  /** "das 22:00 às 23:00". */
  horas: string;
  porque: string;
  troca: TrocaNaTela | null;
}
/** `conferindo`: a DMS está conferindo a regra, e a tela não diz que falta. */
export type SituacaoNoCurso = SituacaoDoCurso | 'conferindo';
export interface PessoaNoCurso {
  id: string;
  lojaId: string;
  loja: string;
  nome: string;
  funcao: string;
  /** O primeiro turno dela na loja. Nulo: nunca esteve na escala daqui. */
  desde: string | null;
  situacao: SituacaoNoCurso;
  curso: { id: string; dia: string; vence: string; foto: string | null; porNome: string | null } | null;
  avisada: RecadoDado | null;
  /** O texto pronto do aviso, para a pessoa mudar antes de mandar. */
  aviso: string;
}
export interface LojaNoCurso {
  id: string;
  nome: string;
  onde: string | null;
  hoje: string;
  /** Nula: o lugar da loja não pede o curso. */
  regra: { lei: string; norma: string; normaUrl: string | null } | 'conferindo' | null;
  confereAEscala: boolean;
  descobertas: HoraDescoberta[];
}
export interface CursoNaTela {
  presidente: boolean;
  podeGravar: boolean;
  /** A foto propõe o dia do certificado. */
  lerFoto: boolean;
  lojas: LojaNoCurso[];
  pessoas: PessoaNoCurso[];
}
export type CertificadoLido = { especie: 'certificado'; dia: string | null; aviso: string } | { especie: 'saude' | 'outro_curso' | 'outro' | 'nao_li'; aviso: string };

// ─── As palavras ─────────────────────────────────────────────────────────────

export const DO_CURSO_NA_LISTA: Record<SituacaoNoCurso, { tom: 'critico' | 'aviso' | 'ok' | 'neutro' | 'info'; rotulo: string }> = {
  ...DO_CURSO,
  conferindo: { tom: 'neutro', rotulo: 'A DMS está conferindo' },
};
export const SITUACOES_NO_CURSO: readonly SituacaoNoCurso[] = ['nunca', 'vencido', 'perto', 'ok', 'conferindo'];
/** Sem o curso em dia: quem nunca fez e quem deixou vencer. */
export const semOCurso = (p: Pick<PessoaNoCurso, 'situacao'>): boolean => p.situacao === 'nunca' || p.situacao === 'vencido';

const dias = (de: string, ate: string): number => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);
/** "hoje", "amanhã", "em 12 dias", "há 3 dias". */
export function daquiA(dia: string, hoje: string): string {
  const n = dias(hoje, dia);
  return n < 0 ? `há ${plural(-n, 'dia', 'dias')}` : n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${plural(n, 'dia', 'dias')}`;
}
const comMaiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** Embaixo do dia em que o curso vence. */
export const quantoFaltaParaVencer = (vence: string, hoje: string): string => comMaiuscula(`${vence < hoje ? 'venceu ' : ''}${daquiA(vence, hoje)}`);
/** Embaixo de "Ainda não fez". */
export function desdeQuando(desde: string | null, hoje: string): string {
  if (!desde) return 'Ainda não esteve na escala';
  const n = dias(hoje, desde);
  return n < 0 ? `Entrou em ${diaBr(desde, hoje)}` : n === 0 ? 'Começa hoje' : n === 1 ? 'Começa amanhã' : `Começa em ${diaBr(desde, hoje)}`;
}

/** Até tantos nomes numa frase; o resto vira a conta. */
const NOMES_NA_FRASE = 4;
export const algunsNomes = (nomes: readonly string[]): string =>
  nomes.length <= NOMES_NA_FRASE ? emLista(nomes) : emLista([...nomes.slice(0, NOMES_NA_FRASE - 1), `mais ${plural(nomes.length - NOMES_NA_FRASE + 1, 'pessoa', 'pessoas')}`]);
/** Com mais de uma loja, cada frase diz de qual loja é. */
export interface ResumoDoCurso {
  loja: string | null;
  sem: string[];
  perto: { nomes: string[]; vence: string } | null;
  hoje: string;
}
/** O resumo do alto, loja por loja. A loja em conferência não entra: dela a tela não diz que falta ninguém. */
export function resumoDoCurso(d: Pick<CursoNaTela, 'lojas' | 'pessoas'>): ResumoDoCurso[] {
  const certas = d.lojas.filter((l) => l.regra && l.regra !== 'conferindo');
  return certas.map((l) => {
    const dela = d.pessoas.filter((p) => p.lojaId === l.id);
    const perto = dela.filter((p) => p.situacao === 'perto' && p.curso);
    const vence = perto.map((p) => p.curso!.vence).sort()[0];
    return {
      loja: d.lojas.length > 1 ? l.nome : null, hoje: l.hoje, sem: dela.filter(semOCurso).map((p) => p.nome), perto: vence ? { nomes: perto.filter((p) => p.curso!.vence === vence).map((p) => p.nome), vence } : null,
    };
  });
}
/** As horas sem ninguém treinado, só na loja que confere a escala. */
export const horasDescobertas = (d: Pick<CursoNaTela, 'lojas'>): (HoraDescoberta & { lojaId: string; loja: string; hoje: string })[] =>
  d.lojas.filter((l) => l.confereAEscala).flatMap((l) => l.descobertas.map((h) => ({ ...h, lojaId: l.id, loja: l.nome, hoje: l.hoje })));
/** "Hoje, das 22:00 às 23:00". */
export function quandoDescoberta(h: Pick<HoraDescoberta, 'dia' | 'horas'>, hoje: string): string {
  const n = dias(hoje, h.dia);
  return `${n === 0 ? 'Hoje' : n === 1 ? 'Amanhã' : comSemana(h.dia, hoje)}, ${h.horas}`;
}

// ─── Os recados ──────────────────────────────────────────────────────────────

/** "hoje, às 14:10", "ontem, às 21:00", "em 12/03, às 09:15". */
export function quandoFoi(em: string, hoje: string): string {
  const d = new Date(em);
  const dia = hojeNaLoja(d);
  const n = dias(dia, hoje);
  return `${n === 0 ? 'hoje' : n === 1 ? 'ontem' : `em ${diaBr(dia, hoje)}`}, às ${dataHoraNaLoja(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`;
}
/** "Mandada a Marina hoje, às 14:10. Ainda não viu." Na linha da própria pessoa, sem o nome dela: "Avisada hoje, às 14:10". */
export const fraseDoMandado = (r: RecadoDado, hoje: string, feito = `Mandada a ${r.para}`): string => `${feito} ${quandoFoi(r.em, hoje)}. ${r.visto ? 'Já viu.' : 'Ainda não viu.'}`;
/** O que a porta aceita na pergunta e no aviso do curso. */
export const TEXTO_DO_RECADO = { minimo: 5, maximo: 600 } as const;
export const textoServe = (t: string): boolean => t.trim().length >= TEXTO_DO_RECADO.minimo && t.trim().length <= TEXTO_DO_RECADO.maximo;
/** O nome de quem recebe entra na frente da pergunta, e sai se a pessoa escolher outro. */
export const perguntaA = (nome: string, pergunta: string): string => `${nome}, ${pergunta}`;

// ─── O som ───────────────────────────────────────────────────────────────────

const VEZ = ['', 'a primeira', 'a segunda', 'a terceira', 'a quarta', 'a quinta'];
/** "22:20, a segunda vez em 30 dias". */
export const vezDoSom = (s: Pick<SomNaTela, 'hora' | 'vez'>): string => `${s.hora}, ${VEZ[s.vez] ?? `a ${s.vez}ª`} vez em 30 dias`;
export const comoFicouOSom = (s: Pick<SomNaTela, 'baixouAs'>): string => (s.baixouAs ? `Vocês baixaram às ${s.baixouAs}` : 'Ainda não anotaram que baixou');
/** O combinado da casa não está dando conta: diz isso só na segunda vez em diante. */
export const oCombinadoDoSom = (vez: number, baixarSom: string | null): string | null =>
  vez >= 2 && baixarSom ? `O combinado da loja é baixar às ${baixarSom}. Se o vizinho continua reclamando, baixe mais cedo: muda em Ajustes.` : null;
