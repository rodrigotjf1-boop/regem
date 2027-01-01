// CHECKLIST & REGISTROS › FOTOS (protótipo `mockups/regem-camera-e-foto.html`, OL-9 a OL-12; mig 654): o que o servidor devolve
// (`backend/src/modules/camera-e-foto/fotos.service.ts`) e as palavras da tela. A situação, os pontos e as contas vêm prontos de lá: aqui só se
// escolhe a frase e a cor. A tela não diz se a comida está boa, e não diz quem tirou a foto.

/** A chave de `/modulos/meus`: a parte só aparece com ela, para o presidente e o gerente. */
export const CHAVE_DAS_FOTOS = 'padrao_por_foto';

export type SituacaoDaFoto = 'diferente' | 'repetida' | 'escura' | 'igual' | 'esperando' | 'sem_leitura' | 'fora';
export type TipoDaFoto = 'prato' | 'vitrine' | 'limpeza' | 'salao';
export type RespostaDoPonto = 'sim' | 'nao' | 'nao_da_para_ver';
export type QuandoAcabando = 'prato_vitrine' | 'parar';

export interface LojaDasFotos {
  id: string;
  nome: string;
  /** "hoje, às 16:45": quando a certa apareceria "antes do próximo turno". Nulo: ninguém na Escala até amanhã. */
  antesDoTurno: string | null;
}
export interface FotoNaLista {
  id: string;
  nome: string;
  lojaId: string;
  loja: string;
  tarefa: string;
  dia: string;
  quando: string;
  hora: string;
  situacao: SituacaoDaFoto;
  oQueNaoBate: string;
  pontos: number;
}
export interface FotoCerta {
  id: string;
  tarefaId: string;
  tarefa: string;
  lojaId: string;
  loja: string;
  nome: string;
  tipo: TipoDaFoto;
  pontos: string[];
  versao: number;
  desde: string;
  url: string;
}
export type PedeVoce =
  | { faz: 'mandar'; id: string; lojaId: string; nome: string; texto: string; faltam: number[] }
  | { faz: 'outra'; id: string; lojaId: string; nome: string; texto: string };
export interface SemanasDaLoja {
  lojaId: string;
  loja: string;
  semanas: { iguais: number; total: number }[];
  caiHa: number;
}
export interface FotosDoMes {
  usadas: number;
  total: number;
  acabam: string | null;
  lendo: 'tudo' | 'prato_vitrine' | 'nada';
}
export interface AjustesDasFotos {
  compararFoto: boolean;
  pedirOutra: boolean;
  quandoAcabando: QuandoAcabando;
  /** Quando o Mister avisa o gerente: a mesma escolha de Mister › Avisos e relatórios. */
  avisarGerente: 'primeira' | 'terceira' | 'semana';
  versao: number;
  podeMudar: boolean;
}
export interface AbaDasFotos {
  hoje: string;
  podeGravar: boolean;
  lojas: LojaDasFotos[];
  leitura: 'pronta' | 'sem_ligacao' | 'nao_chegou' | null;
  fotos: FotoNaLista[];
  certas: FotoCerta[];
  pede: PedeVoce[];
  semanas: SemanasDaLoja[];
  mes: FotosDoMes | null;
  ajustes: AjustesDasFotos;
}
export interface UmaFoto extends FotoNaLista {
  tipo: TipoDaFoto;
  foto: string | null;
  porQueNaoAparece: 'gente' | 'sem_saber' | null;
  oQue: { ponto: string; resposta: RespostaDoPonto }[];
  certa: { url: string; desde: string };
  agora: FotoCerta | null;
  faltam: number[];
  motivo: string | null;
  pedida: boolean;
  outra: { veio: boolean } | null;
}
export interface TarefaComFoto {
  id: string;
  titulo: string;
  fotos: number;
  versao: number;
}
export interface FeitoNasFotos {
  feito: string;
  certa?: FotoCerta;
  repetido?: boolean;
}

// ─── As palavras ─────────────────────────────────────────────────────────────

export const DA_FOTO: Record<SituacaoDaFoto, { tom: 'aviso' | 'info' | 'ok' | 'neutro'; rotulo: string }> = {
  diferente: { tom: 'aviso', rotulo: 'Diferente' },
  repetida: { tom: 'aviso', rotulo: 'Repetida' },
  escura: { tom: 'info', rotulo: 'Não dá para ver' },
  igual: { tom: 'ok', rotulo: 'Igual' },
  esperando: { tom: 'neutro', rotulo: 'Esperando a leitura' },
  sem_leitura: { tom: 'neutro', rotulo: 'Sem leitura' },
  fora: { tom: 'neutro', rotulo: 'Fora da conta' },
};
/** Os filtros do desenho aparecem sempre; os outros, só quando há alguma. */
export const FILTROS_DA_FOTO: readonly { situacao: SituacaoDaFoto; rotulo: string; sempre: boolean }[] = [
  { situacao: 'diferente', rotulo: 'Diferentes', sempre: true },
  { situacao: 'repetida', rotulo: 'Repetidas', sempre: true },
  { situacao: 'escura', rotulo: 'Não dá para ver', sempre: true },
  { situacao: 'igual', rotulo: 'Iguais', sempre: true },
  { situacao: 'esperando', rotulo: 'Esperando a leitura', sempre: false },
  { situacao: 'sem_leitura', rotulo: 'Sem leitura', sempre: false },
  { situacao: 'fora', rotulo: 'Fora da conta', sempre: false },
];
export const DO_PONTO: Record<RespostaDoPonto, { tom: 'aviso' | 'ok' | 'neutro'; rotulo: string }> = {
  sim: { tom: 'ok', rotulo: 'Igual' },
  nao: { tom: 'aviso', rotulo: 'Diferente' },
  nao_da_para_ver: { tom: 'neutro', rotulo: 'Não dá para ver' },
};
export const TIPOS_DA_FOTO: readonly { v: TipoDaFoto; rotulo: string }[] = [
  { v: 'prato', rotulo: 'Prato' },
  { v: 'vitrine', rotulo: 'Vitrine' },
  { v: 'limpeza', rotulo: 'Limpeza' },
  { v: 'salao', rotulo: 'Salão' },
];

/** O texto no meio da frase: a sigla continua grande. */
export const minha = (s: string): string => (/^[A-ZÀ-Ý]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
export const junta = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

/** Por que esta foto ainda não foi lida, ou não vai ser. */
export const POR_QUE_SEM_LEITURA: Record<string, string> = {
  sem_ligacao: 'A leitura usa o DMS Graph, e ele não está ligado.',
  nao_chegou: 'A leitura ainda não chegou aqui.',
  desligada: 'A comparação está desligada nos ajustes.',
  acabando: 'As fotos do mês estão acabando, e confiro só prato e vitrine.',
  acabou: 'As fotos deste mês acabaram.',
  falhou: 'A leitura não respondeu.',
  sem_foto: 'A foto não estava mais guardada.',
  grande: 'A foto passa de 5 MB, e a leitura não aceita.',
  formato: 'A leitura só aceita JPG, PNG ou WebP.',
};

export interface FaixaDaFoto {
  tom: 'aviso' | 'info' | 'ok' | 'neutro';
  titulo: string;
  texto: string;
}
/** O alto da gaveta. */
export function topoDaFoto(f: Pick<UmaFoto, 'situacao' | 'oQueNaoBate' | 'pontos' | 'motivo' | 'outra'>): FaixaDaFoto {
  const pedida = f.outra ? (f.outra.veio ? ' A outra que pediram já veio.' : ' Outra já está pedida em Tarefas.') : '';
  switch (f.situacao) {
    case 'diferente':
      return { tom: 'aviso', titulo: 'Diferente da certa', texto: `Não bate: ${minha(f.oQueNaoBate)}.` };
    case 'repetida':
      return { tom: 'aviso', titulo: 'Foto repetida', texto: `${f.oQueNaoBate}.${pedida}` };
    case 'escura':
      return { tom: 'info', titulo: 'Não dá para ver', texto: `${f.oQueNaoBate}. Não digo que está certo nem errado.${pedida}` };
    case 'igual':
      return { tom: 'ok', titulo: 'Igual à certa', texto: f.pontos === 1 ? 'No único ponto.' : `Nos ${f.pontos} pontos.` };
    case 'esperando':
      return { tom: 'neutro', titulo: 'Esperando a leitura', texto: POR_QUE_SEM_LEITURA[f.motivo ?? ''] ?? 'Ela é lida em alguns minutos.' };
    case 'sem_leitura':
      return { tom: 'neutro', titulo: 'Sem leitura', texto: `${POR_QUE_SEM_LEITURA[f.motivo ?? ''] ?? 'A leitura não saiu.'}${pedida}` };
    default:
      return { tom: 'neutro', titulo: 'Fora da conta', texto: 'Alguém conferiu e disse que está certo assim.' };
  }
}
export const NAO_APARECE: Record<'gente' | 'sem_saber', string> = {
  gente: 'Tinha gente na foto. Por isso, ela não aparece aqui.',
  sem_saber: 'Ainda não sei se tem gente nesta foto. Por isso, ela não aparece aqui.',
};

/** O que dá para fazer com a foto: o botão do pé da gaveta. */
export function oQueDaParaFazer(f: Pick<UmaFoto, 'situacao' | 'agora' | 'faltam' | 'outra'>): { mandar: boolean; certo: boolean; outra: boolean; trocar: boolean } {
  const diferente = f.situacao === 'diferente';
  return {
    mandar: diferente && !!f.agora && f.faltam.length > 0,
    certo: diferente,
    outra: ['repetida', 'escura', 'sem_leitura'].includes(f.situacao) && !!f.agora && !f.outra,
    trocar: f.situacao === 'igual' && !!f.agora,
  };
}

/** A parte das fotos iguais, de 0 a 100. */
export const parteIgual = (s: { iguais: number; total: number }): number | null => (s.total ? Math.round((s.iguais / s.total) * 100) : null);
export const PARTE_RUIM = 75;
export const CAI_HA_QUANTAS = 3;
/** "A Loja Norte cai há 3 semanas: 90%, 85%, 75% e 68%." Nula: não caiu tantas vezes seguidas. */
export function aQueCai(l: SemanasDaLoja): string | null {
  if (l.caiHa < CAI_HA_QUANTAS) return null;
  const partes = l.semanas.map(parteIgual).filter((n): n is number => n !== null);
  return `A ${l.loja} cai há ${l.caiHa} semanas: ${junta(partes.slice(-(l.caiHa + 1)).map((n) => `${n}%`))}.`;
}

/** "26/07": o dia em que as fotos do mês acabam. */
const curto = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
export function doMes(m: FotosDoMes, quando: QuandoAcabando): string {
  const ritmo = m.acabam ? `Nesse ritmo, acabam em ${curto(m.acabam)}. ` : '';
  if (m.lendo === 'prato_vitrine') return `${ritmo}Até o mês virar, confiro só prato e vitrine.`;
  if (m.lendo === 'tudo') return 'Nesse ritmo, chegam até o fim do mês.';
  if (m.usadas >= m.total) return 'Acabaram. Volto a conferir no mês que vem. A foto repetida continua sendo vista.';
  if (quando === 'parar') return `${ritmo}Parei de conferir até o mês virar, como está nos ajustes.`;
  return 'Parei de conferir até o mês virar: o que resta fica para o atendente e o Mister.';
}

export const quantasTarefas = (t: Pick<TarefaComFoto, 'titulo' | 'fotos' | 'versao'>): string =>
  [t.titulo, t.versao ? 'já tem foto certa' : t.fotos ? plural(t.fotos, 'foto em 30 dias', 'fotos em 30 dias') : 'ainda sem foto'].join(', ');

// ─── A foto certa: o que se digita ───────────────────────────────────────────

export const LIMITES_DA_CERTA = { nome: 60, ponto: 80, pontos: 5 } as const;
/** Quantos campos de ponto aparecem de saída. */
export const PONTOS_NA_TELA = 2;

const umaLinha = (s: string): string => s.replace(/\s+/g, ' ').trim();
export const pontosEscritos = (pontos: readonly string[]): string[] => pontos.map(umaLinha).filter(Boolean);
/** O que falta para salvar. Se um ponto fala de uma pessoa, quem diz é o servidor. */
export function faltaNaCerta(f: { nome?: string; foto?: string; tarefaId?: string; pontos: readonly string[] }): string | null {
  if (f.tarefaId !== undefined && !f.tarefaId) return 'Escolha a tarefa.';
  if (f.nome !== undefined && !umaLinha(f.nome)) return 'Diga o que é.';
  if (f.foto !== undefined && !f.foto) return 'Tire a foto.';
  return pontosEscritos(f.pontos).length ? null : 'Escreva pelo menos um ponto.';
}

// ─── Os ajustes ──────────────────────────────────────────────────────────────

const DOS_AJUSTES = ['compararFoto', 'pedirOutra', 'avisarGerente', 'quandoAcabando'] as const;
export type ValoresDasFotos = Pick<AjustesDasFotos, (typeof DOS_AJUSTES)[number]>;
export const ajustesDasFotosNaTela = (a: ValoresDasFotos): Record<string, string | boolean> => ({ compararFoto: a.compararFoto, pedirOutra: a.pedirOutra, avisarGerente: a.avisarGerente, quandoAcabando: a.quandoAcabando });
/** Só o que mudou vai à porta (V16). */
export const corpoDosAjustesDasFotos = (valores: Record<string, unknown>, mudaram: readonly string[]): Partial<ValoresDasFotos> =>
  Object.fromEntries(DOS_AJUSTES.filter((k) => mudaram.includes(k)).map((k) => [k, valores[k]]));
