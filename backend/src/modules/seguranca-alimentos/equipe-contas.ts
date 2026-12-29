import { diasEntre } from '../../common/regras-escala';
import { diaCurto, diaInteiro } from '../cozinha/cozinha-textos';
import { exigencia, numeroQueValeOuVem, type NumeroQueVem } from '../cozinha/regras-da-cozinha';
import { somarMeses } from '../vencimento-regras/vencimento-regras';

// AS CONTAS DA EQUIPE DA COZINHA (fase S3 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`, aba
// "Equipe e papéis"): o curso e o exame de cada pessoa, a situação dela e o que falta para a regra nova. Sem banco: a mesma conta na lista,
// na gaveta, na pasta do fiscal e no Mister. A prova são as 12 pessoas do protótipo, no HOJE dele (`equipe-contas.spec.ts`).
//
// O QUE CADA REGRA PEDE (os números e as fontes moram em `cozinha/regras-da-cozinha.ts`):
//  • São Paulo: o curso de 8 horas de TODOS que mexem com a comida, com o comprovante, e o exame todo ano. O curso feito não vence.
//  • A nacional: o curso com certificado é de QUEM RESPONDE pela cozinha; a equipe refaz o treino de tempos em tempos, e quem diz de quanto
//    em quanto é a loja (o ajuste).
//  • A regra que ainda vai começar já conta: é ela que a pessoa vai ter de mostrar.
//
// AQUI SÓ TEM DATA. O papel do exame, o resultado dele e o motivo de alguém sair da comida não têm campo em lugar nenhum.

export const SITUACOES = ['falta', 'vence', 'ok'] as const;
export type Situacao = (typeof SITUACOES)[number];
export const NOME_DA_SITUACAO: Record<Situacao, string> = { falta: 'Falta algo', vence: 'Vence logo', ok: 'Em dia' };
/** A quantos dias do fim o curso ou o exame passa a "Vence logo". */
export const DIAS_DE_AVISO = 30;
/** De quantos em quantos meses a loja refaz o treino, na regra nacional (o ajuste; nasce em 12). */
export const MESES_DO_TREINO = [6, 12, 24] as const;
export type MesesDoTreino = (typeof MESES_DO_TREINO)[number];

/** Um curso ou treino que a pessoa fez. */
export interface Curso {
  dia: string;
  horas: number;
  /** A loja tem o papel que prova. */
  certificado: boolean;
}
export interface PessoaDaCozinha {
  /** Responde pela cozinha da loja. */
  responde: boolean;
  cursos: readonly Curso[];
  /** O dia do último exame, como a Saúde e segurança guarda, e de quantos em quantos meses a função pede. */
  exame: string | null;
  mesesDoExame: number;
  /** Falso: não é empregada, e a data do exame dela não é guardada aqui. Sem dizer, é da casa. */
  empregado?: boolean;
}

export interface RegraDaEquipe {
  /** Quantas horas de curso, para todos. Nulo: a regra dali não diz, e a loja repete o treino. */
  curso: NumeroQueVem | null;
  /** O teto do exame no estado. Nulo: vale o que a função pede. */
  exame: NumeroQueVem | null;
  /** De quantos em quantos meses a loja refaz o treino. */
  repetir: number;
}
export const regraDaEquipe = (uf: string | null, hoje: string, repetir: number): RegraDaEquipe => ({
  curso: numeroQueValeOuVem('curso_horas', uf, hoje),
  exame: numeroQueValeOuVem('exame_meses', uf, hoje),
  repetir,
});

/** Uma linha da conta: a situação, o que a lista escreve e até quando vale (nulo: não vence, ou não há data). */
export interface Conta {
  situacao: Situacao;
  texto: string;
  ate: string | null;
}
const falta = (texto: string, ate: string | null = null): Conta => ({ situacao: 'falta', texto, ate });

/** "8 horas", "2,5 horas", "1 hora". */
export const horasDitas = (n: number): string => `${String(n).replace('.', ',')} ${n === 1 ? 'hora' : 'horas'}`;
const cursoDito = (c: Curso): string => `${diaInteiro(c.dia)}, ${horasDitas(c.horas)}`;
const maisNovo = <T extends { dia: string }>(l: readonly T[]): T | null => l.reduce<T | null>((a, b) => (a === null || b.dia >= a.dia ? b : a), null);

/** O curso que conta para a regra: o que a lista e a gaveta mostram. */
export function cursoQueConta(p: Pick<PessoaDaCozinha, 'cursos'>, r: Pick<RegraDaEquipe, 'curso'>): Curso | null {
  if (!r.curso) return maisNovo(p.cursos);
  const horas = r.curso.valor;
  const servem = p.cursos.filter((c) => c.horas >= horas);
  const inteiro = maisNovo(servem.filter((c) => c.certificado)) ?? maisNovo(servem);
  // Nenhum chega às horas: mostra o maior, que é o que falta menos.
  return inteiro ?? p.cursos.reduce<Curso | null>((a, b) => (a === null || b.horas > a.horas || (b.horas === a.horas && b.dia > a.dia) ? b : a), null);
}

export function contaDoCurso(p: Pick<PessoaDaCozinha, 'responde' | 'cursos'>, r: Pick<RegraDaEquipe, 'curso' | 'repetir'>, hoje: string): Conta {
  const c = cursoQueConta(p, r);
  if (r.curso) {
    if (!c) return falta('Sem o curso');
    if (c.horas < r.curso.valor) return falta(`Só ${String(c.horas).replace('.', ',')} das ${horasDitas(r.curso.valor)}`);
    return c.certificado ? { situacao: 'ok', texto: cursoDito(c), ate: null } : falta('Sem o certificado');
  }
  if (p.responde && !p.cursos.some((x) => x.certificado)) return falta('Sem o curso com certificado');
  if (!c) return falta('Sem o treino');
  return comPrazo(somarMeses(c.dia, r.repetir), hoje, cursoDito(c), (ate) => `Refazer até ${diaCurto(ate)}`);
}

export const mesesDoExame = (p: Pick<PessoaDaCozinha, 'mesesDoExame'>, r: Pick<RegraDaEquipe, 'exame'>): number => Math.min(p.mesesDoExame, r.exame?.valor ?? p.mesesDoExame);
/** O que a coluna do exame diz de quem não é empregado (presta serviço, ou é o dono): não cobra uma data que não tem onde entrar. */
export const NAO_E_EMPREGADO = 'Não é empregado';
export function contaDoExame(p: Pick<PessoaDaCozinha, 'exame' | 'mesesDoExame' | 'empregado'>, r: Pick<RegraDaEquipe, 'exame'>, hoje: string): Conta {
  if (p.empregado === false) return { situacao: 'ok', texto: NAO_E_EMPREGADO, ate: null };
  if (!p.exame) return falta('Sem a data');
  return comPrazo(somarMeses(p.exame, mesesDoExame(p, r)), hoje, diaInteiro(p.exame), (ate) => `Até ${diaInteiro(ate)}`);
}

/** O último dia ainda vale: o dia do aviso conta de hoje até ele. */
function comPrazo(ate: string, hoje: string, emDia: string, vence: (ate: string) => string): Conta {
  const faltam = diasEntre(hoje, ate);
  if (faltam < 0) return falta(`Venceu em ${diaInteiro(ate)}`, ate);
  return faltam <= DIAS_DE_AVISO ? { situacao: 'vence', texto: vence(ate), ate } : { situacao: 'ok', texto: emDia, ate };
}

export interface ContaDaPessoa {
  situacao: Situacao;
  curso: Conta;
  exame: Conta;
}
export function contaDaPessoa(p: PessoaDaCozinha, r: RegraDaEquipe, hoje: string): ContaDaPessoa {
  const curso = contaDoCurso(p, r, hoje);
  const exame = contaDoExame(p, r, hoje);
  const pior = SITUACOES.find((s) => curso.situacao === s || exame.situacao === s) ?? 'ok';
  return { situacao: pior, curso, exame };
}

// ─── O que falta para a regra do estado ──────────────────────────────────────

/** "Diego, Luana e Igor". */
export const junta = (l: readonly string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
export const plural = (n: number, um: string, muitos: string): string => `${n} ${n === 1 ? um : muitos}`;
/** O nome da loja depois de "na" ou "da": "Loja Norte" fica como está, e "Shopping Sul" vira "loja Shopping Sul". */
export const aLoja = (nome: string): string => (/^(loja|filial|matriz|unidade)\b/i.test(nome) ? nome : `loja ${nome}`);

/** O que a loja tem hoje, contado por quem sabe de cada coisa. Nulo: a leitura não deu, e a linha diz isso em vez de sumir. */
export interface OQueALojaTem {
  procedimentos: { paraAssinar: number; comRascunho: number };
  /** Os nomes de quem falta. */
  semCurso: readonly string[];
  semExame: readonly string[];
  /** Pessoas de uma função que ninguém disse se mexe com a comida. */
  semResposta: number;
  pratosSemAviso: number | null;
  etiquetasAcima: { quantas: number; jaValem: boolean } | null;
  pacote: { frase: boolean };
  pias: { total: number; semCartaz: number };
}
export const CHAVES_DO_QUE_FALTA = ['procedimentos', 'curso', 'exame', 'pratos', 'etiquetas', 'pacote', 'cartaz'] as const;
export type ChaveDoQueFalta = (typeof CHAVES_DO_QUE_FALTA)[number];
export interface LinhaDoQueFalta {
  chave: ChaveDoQueFalta;
  titulo: string;
  detalhe: string;
}

/** As sete linhas, na ordem do desenho. A que está em dia não aparece. */
export function oQueFalta(t: OQueALojaTem): LinhaDoQueFalta[] {
  const r: LinhaDoQueFalta[] = [];
  const por = (chave: ChaveDoQueFalta, titulo: string, detalhe: string) => r.push({ chave, titulo, detalhe });
  const { paraAssinar, comRascunho } = t.procedimentos;
  if (paraAssinar) por('procedimentos', `${plural(paraAssinar, 'procedimento', 'procedimentos')} para assinar`, comRascunho ? `${comRascunho} com o rascunho pronto` : 'Falta você contar como a loja faz');
  if (t.semCurso.length) por('curso', `O curso de ${plural(t.semCurso.length, 'pessoa', 'pessoas')}`, junta(t.semCurso));
  else if (t.semResposta) por('curso', 'Quem mexe com a comida', `Falta dizer a função de ${plural(t.semResposta, 'pessoa', 'pessoas')}`);
  if (t.semExame.length) por('exame', `A data do exame de ${plural(t.semExame.length, 'pessoa', 'pessoas')}`, junta(t.semExame));
  if (t.pratosSemAviso === null) por('pratos', 'O aviso dos pratos', 'Não consegui ler o cardápio agora');
  else if (t.pratosSemAviso) por('pratos', `${plural(t.pratosSemAviso, 'prato', 'pratos')} sem o aviso completo`, 'Em Cadastros › Cardápio');
  if (t.etiquetasAcima === null) por('etiquetas', 'O prazo das etiquetas', 'Não consegui ler as etiquetas agora');
  else if (t.etiquetasAcima.quantas) por('etiquetas', `${plural(t.etiquetasAcima.quantas, 'etiqueta', 'etiquetas')} com prazo a mais`, t.etiquetasAcima.jaValem ? 'Isso já vale hoje' : 'O prazo da regra nova é menor');
  if (!t.pacote.frase) por('pacote', 'O lacre e a frase no pacote', 'Um ajuste e o lacre comprado');
  if (!t.pias.total) por('cartaz', 'O cartaz das mãos', 'Falta dizer quantas pias a loja tem');
  else if (t.pias.semCartaz) por('cartaz', `O cartaz das mãos em ${plural(t.pias.semCartaz, 'pia', 'pias')}`, 'Com o passo a passo desenhado');
  return r;
}

/** A regra do estado da loja, para o título da caixa: ainda vai começar, já vale, ou só existe a nacional. */
export interface RegraDoEstado {
  situacao: 'vem' | 'vale';
  desde: string;
  faltam: number;
}
export function regraDoEstado(uf: string | null, hoje: string): RegraDoEstado | null {
  const e = exigencia('curso_horas', uf, hoje);
  return e.situacao === 'nao_pede' || !e.desde ? null : { situacao: e.situacao, desde: e.desde, faltam: e.faltam };
}

export interface Faixa {
  tom: 'crit' | 'warn' | 'info' | 'ok';
  titulo: string;
  texto: string;
}
/** A faixa do alto da aba. */
export function faixaDaEquipe(p: { loja: string; regra: RegraDoEstado | null; faltam: number; procedimentos: OQueALojaTem['procedimentos']; pede: number }): Faixa | null {
  const { paraAssinar, comRascunho } = p.procedimentos;
  if (p.regra) {
    const titulo =
      p.regra.situacao === 'vale' ? 'A regra de São Paulo já vale' : p.regra.faltam === 1 ? 'A regra nova começa amanhã' : `A regra nova começa em ${p.regra.faltam} dias`;
    if (!p.faltam) return { tom: 'ok', titulo, texto: `Nada falta na ${aLoja(p.loja)}.` };
    const rascunhos = !comRascunho ? '' : comRascunho === 1 ? ' Um rascunho já está pronto.' : ' Os rascunhos já estão prontos.';
    return { tom: 'warn', titulo, texto: `${p.faltam === 1 ? 'Falta 1 coisa' : `Faltam ${p.faltam} coisas`} na ${aLoja(p.loja)}.${rascunhos}` };
  }
  if (!paraAssinar) return null;
  return {
    tom: 'info',
    titulo: comRascunho ? `${plural(comRascunho, 'procedimento', 'procedimentos')} para você ler e assinar` : `${plural(paraAssinar, 'procedimento', 'procedimentos')} para você contar como faz`,
    texto: `A regra nacional pede ${p.pede} e o manual.`,
  };
}

/** O alto da gaveta da pessoa. */
export function topoDaPessoa(c: ContaDaPessoa, r: RegraDaEquipe, responde: boolean): Faixa {
  if (c.situacao === 'ok') return { tom: 'ok', titulo: 'Em dia', texto: '' };
  if (c.situacao === 'vence') {
    const exame = c.exame.situacao === 'vence';
    return { tom: 'warn', titulo: exame && c.exame.ate ? `O exame vence em ${diaInteiro(c.exame.ate)}` : c.curso.texto, texto: 'Continua na lista até alguém anotar o novo.' };
  }
  if (c.curso.situacao !== 'falta') return { tom: 'crit', titulo: c.exame.ate ? `O exame venceu em ${diaInteiro(c.exame.ate)}` : 'Sem a data do exame', texto: 'Anote só a data. O papel e o resultado não entram no Regem.' };
  const comeca = r.curso?.comeca;
  return {
    tom: 'crit',
    titulo: c.curso.ate ? `O treino venceu em ${diaInteiro(c.curso.ate)}` : c.curso.texto,
    texto: r.curso
      ? comeca
        ? `A regra nova pede o comprovante a partir de ${diaInteiro(comeca.dia)}.`
        : 'A regra de São Paulo pede o comprovante do curso.'
      : responde && !c.curso.ate
        ? 'A regra nacional pede o curso com certificado de quem responde pela cozinha.'
        : `A loja escolheu refazer o treino a cada ${r.repetir} meses.`,
  };
}
