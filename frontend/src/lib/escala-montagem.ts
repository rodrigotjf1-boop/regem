// MONTAR A ESCALA (fase E2 da escala montada pela conversa; protótipo `mockups/regem-escala-pela-conversa.html`, abas "Montar pela
// conversa" e "Prévia e publicar"; mig 606, só nuvem): os formatos que o servidor devolve (`GET /escala/montar` e
// `GET /escala/montagens/:id`) e as contas de apresentação da prévia, sem React. Nada é conferido aqui: a lei, as regras e os
// turnos sem gente vêm prontos do servidor.

import { dataCurta, DIAS_DA_SEMANA, type Forca, type Opcao } from './regras-da-escala';

/** O que a montagem faz com a escala que já existe (fase E3, EC-7): o padrão muda só o que precisa. */
export type ModoDaMontagem = 'menor_mudanca' | 'preferencias' | 'do_zero';
export const MODOS: { v: ModoDaMontagem; nome: string; texto: string }[] = [
  { v: 'menor_mudanca', nome: 'Mudar só o necessário', texto: 'O que já está na escala fica. Só muda o que a lei, uma regra obrigatória ou um turno sem gente pede.' },
  { v: 'preferencias', nome: 'Cumprir também as preferências', texto: 'Muda mais gente para cumprir as preferências da loja que hoje não estão cumpridas.' },
  { v: 'do_zero', nome: 'Refazer do zero', texto: 'Monta o período sem olhar a escala que já existe. Costuma mudar quase todo mundo.' },
];

export type PreparoDaMontagem = {
  loja: Opcao;
  /** O primeiro dia que a montagem aceita (o de amanhã, no fuso da loja). */
  amanha: string;
  /** O último dia com alguém escalado de amanhã em diante (nulo: a loja ainda não tem escala). */
  escaladoAte: string | null;
  maxDias: number;
  pessoas: { id: string; nome: string; funcao: string; jornadaTipo: string | null }[];
  fora: { id: string; nome: string; motivo: string }[];
  regras: { id: string; nomeDoTipo: string; resumo: string; forca: Forca; valeDe: string | null; valeAte: string | null }[];
  regrasDeOutraVersao: number;
  lei: string[];
  ultima: { id: string; de: string; ate: string; situacao: SituacaoDaMontagem; criadoPorNome: string | null; criadoEm: string } | null;
};

export type SituacaoDaMontagem = 'montando' | 'pronta' | 'nao_cabe' | 'erro' | 'publicada';
export type PessoaDaPrevia = { id: string; nome: string; funcaoId: string | null; funcao: string; jornadaTipo: string | null; naMontagem: boolean };
export type TurnoDaPrevia = {
  p: string;
  d: string;
  t: string;
  f: string | null;
  hi: string;
  hf: string;
  pi: string | null;
  pf: string | null;
  fixo: 'outra_loja' | 'fora_da_montagem' | 'presenca' | null;
};
export type MudancaDaEscala = { p: string; d: string; antes: string | null; depois: string | null };
export type ForaDaMontagem = { p: string; nome: string; inteiro: boolean; motivos: string[] };

export type PreviaDaMontagem = {
  pessoas: PessoaDaPrevia[];
  funcoes: Record<string, string>;
  turnos: TurnoDaPrevia[];
  ausencias: { p: string; d: string; oQue: 'ferias' | 'afastamento' }[];
  fechados: string[];
  minimos: { regraId: string; nome: string; resumo: string; funcaoIds: string[]; dias: number[]; quantidade: number; valeDe: string | null; valeAte: string | null }[];
  semGente: { regraId: string; data: string; pede: number; tem: number; porque: { nome: string; motivo: string }[] }[];
  regras: {
    regraId: string;
    nomeDoTipo: string;
    resumo: string;
    frase: string | null;
    forca: Forca;
    versao: string | null;
    semConferencia: boolean;
    cumprida: boolean;
    total: number;
    ocorrencias: { data: string | null; msg: string }[];
  }[];
  /** O que a montagem fez com a escala que já existia. */
  modo: ModoDaMontagem;
  /** O último dia "em cima da hora" (hoje + 7): a mudança até ele fica marcada. */
  perto: string;
  /** Alguém que entrou já tinha turno nesta loja no período (a escala muda, em vez de nascer). */
  haviaEscala: boolean;
  mudancas: MudancaDaEscala[];
  horasPorSemana: { p: string; maior: number }[];
  deAntes: { p: string; avisos: string[] }[];
  fora: ForaDaMontagem[];
  tipoDiferente: { p: string; noCadastro: string | null; naRegra: string }[];
  lei: string[];
  provada: boolean;
};

export type RegraQueTrava = {
  regraId: string;
  nomeDoTipo: string;
  resumo: string;
  frase: string | null;
  forca: Forca;
  versao: string | null;
  /** Sem ela, o período inteiro cabe. */
  solta: boolean;
  podeSerPreferencia: boolean;
};
export type NaoCabe = { conflito: RegraQueTrava[]; lei: string[]; exato: boolean; fora: ForaDaMontagem[] };

export type QuemPrecisaSaber = { p: string; nome: string; dias: { d: string; antes: string | null; depois: string | null }[] };
export type Publicacao = {
  id: string;
  de: string;
  ate: string;
  turnos: number;
  novos: number;
  mantidos: number;
  tirados: number;
  vagas: number;
  vagasSemPosto: number;
  /** As vagas dos turnos sem gente, para oferecer o turno dali mesmo. */
  vagasAbertas: { id: string; d: string; funcao: string; horario: string }[];
  quemPrecisaSaber: QuemPrecisaSaber[];
  repetido?: boolean;
};

export type Montagem = {
  id: string;
  loja: Opcao;
  de: string;
  ate: string;
  pessoas: string[];
  modo: ModoDaMontagem;
  situacao: SituacaoDaMontagem;
  criadoPorNome: string | null;
  criadoEm: string;
  montadaEm: string | null;
  mudou: 'escala' | 'regras' | 'venceu' | null;
  textoDoMudou: string | null;
  motivo: 'sem_tempo' | 'sem_pessoas' | 'defeito' | 'erro' | null;
  texto: string | null;
  fora: ForaDaMontagem[] | null;
  previa: PreviaDaMontagem | null;
  naoCabe: NaoCabe | null;
  publicacao: Publicacao | null;
  publicadaEm: string | null;
  publicadaPorNome: string | null;
};

// ===== As datas da grade (sempre pelo meio-dia em UTC: nenhum fuso vira o dia) =====

export const somarDias = (iso: string, n: number): string => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const diaDaSemana = (iso: string): number => new Date(`${iso}T12:00:00Z`).getUTCDay();
export const quantosDias = (de: string, ate: string): number => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000) + 1;

/** "seg 01/02". */
export const diaCurto = (iso: string): string => `${DIAS_DA_SEMANA.find((x) => x.v === diaDaSemana(iso))?.curto ?? ''} ${dataCurta(iso)}`;

/** O mês que vem inteiro, a partir do dia de hoje na loja: o período que a tela já traz escolhido. */
export function mesQueVem(hoje: string): { de: string; ate: string } {
  const [ano, mes] = hoje.split('-').map(Number);
  const de = `${mes === 12 ? ano + 1 : ano}-${String(mes === 12 ? 1 : mes + 1).padStart(2, '0')}-01`;
  const [a2, m2] = de.split('-').map(Number);
  const depois = `${m2 === 12 ? a2 + 1 : a2}-${String(m2 === 12 ? 1 : m2 + 1).padStart(2, '0')}-01`;
  return { de, ate: somarDias(depois, -1) };
}

/** O endereço da montagem já com o período (de "Resolver pelo Regem"); sem período, de amanhã até o fim da escala. */
export const enderecoDaMontagem = (p?: { de: string; ate: string } | null): string => (p ? `/escala/montar?de=${p.de}&ate=${p.ate}` : '/escala/montar?refazer=1');

const EH_DIA = /^\d{4}-\d{2}-\d{2}$/;
/** O período pedido no endereço, trazido para o que a montagem aceita (de amanhã em diante, até o limite de dias). Nulo: não há. */
export function periodoDoEndereco(busca: string, p: Pick<PreparoDaMontagem, 'amanha' | 'escaladoAte' | 'maxDias'>): { de: string; ate: string } | null {
  const q = new URLSearchParams(busca);
  const refazer = q.get('refazer') === '1';
  const de = refazer ? p.amanha : q.get('de');
  const ate = refazer ? p.escaladoAte : q.get('ate');
  if (!de || !ate || !EH_DIA.test(de) || !EH_DIA.test(ate)) return null;
  const ini = de < p.amanha ? p.amanha : de;
  if (ate < ini) return null;
  const limite = somarDias(ini, p.maxDias - 1);
  return { de: ini, ate: ate > limite ? limite : ate };
}

/** As semanas (de segunda a domingo) que o período toca; o dia de fora do período vem nulo. */
export function semanasDoPeriodo(de: string, ate: string): { rotulo: string; dias: (string | null)[] }[] {
  const out: { rotulo: string; dias: (string | null)[] }[] = [];
  const primeira = somarDias(de, -((diaDaSemana(de) + 6) % 7));
  for (let seg = primeira; seg <= ate; seg = somarDias(seg, 7)) {
    const dias = Array.from({ length: 7 }, (_, i) => somarDias(seg, i)).map((d) => (d < de || d > ate ? null : d));
    const dentro = dias.filter((d): d is string => d !== null);
    out.push({ rotulo: dentro.length === 1 ? dataCurta(dentro[0]) : `${dataCurta(dentro[0])} a ${dataCurta(dentro[dentro.length - 1])}`, dias });
  }
  return out;
}

/** 38.33 → "38h20"; 40 → "40h". */
export function horasEscritas(h: number): string {
  const minutos = Math.round(h * 60);
  const m = minutos % 60;
  return `${Math.floor(minutos / 60)}h${m ? String(m).padStart(2, '0') : ''}`;
}

// ===== A grade =====

/** `muda`: diferente do que está na escala hoje (na escala que nasce agora, tudo é novo e nada se marca). */
export type Celula = { tipo: 'trabalha' | 'folga' | 'ferias' | 'afastada' | 'fechado'; turnos: TurnoDaPrevia[]; muda: boolean };
export type Indice = {
  celula: (p: string, d: string) => Celula;
  doDia: (d: string) => TurnoDaPrevia[];
  semGente: (d: string) => { nome: string; falta: number; porque: { nome: string; motivo: string }[] }[];
};

export function indexar(p: PreviaDaMontagem): Indice {
  const chave = (q: string, d: string) => `${q}|${d}`;
  const turnos = new Map<string, TurnoDaPrevia[]>();
  const porDia = new Map<string, TurnoDaPrevia[]>();
  for (const t of p.turnos) {
    turnos.set(chave(t.p, t.d), [...(turnos.get(chave(t.p, t.d)) ?? []), t]);
    porDia.set(t.d, [...(porDia.get(t.d) ?? []), t]);
  }
  const ausencias = new Map(p.ausencias.map((a) => [chave(a.p, a.d), a.oQue]));
  const fechados = new Set(p.fechados);
  const mudou = new Set(p.haviaEscala ? p.mudancas.map((m) => chave(m.p, m.d)) : []);
  const nomeDoMinimo = new Map(p.minimos.map((m) => [m.regraId, m.nome]));
  return {
    celula: (q, d) => {
      const dela = turnos.get(chave(q, d)) ?? [];
      const oQue = ausencias.get(chave(q, d));
      const tipo = dela.length ? 'trabalha' : oQue === 'ferias' ? 'ferias' : oQue ? 'afastada' : fechados.has(d) ? 'fechado' : 'folga';
      return { tipo, turnos: dela, muda: mudou.has(chave(q, d)) };
    },
    doDia: (d) => porDia.get(d) ?? [],
    semGente: (d) => p.semGente.filter((s) => s.data === d).map((s) => ({ nome: nomeDoMinimo.get(s.regraId) ?? 'a regra', falta: s.pede - s.tem, porque: s.porque })),
  };
}

/** O que a célula mostra, em texto (também para o leitor de tela). */
export function textoDaCelula(c: Celula): string {
  if (c.tipo === 'folga') return 'Folga';
  if (c.tipo === 'ferias') return 'Férias';
  if (c.tipo === 'afastada') return 'Afastada';
  if (c.tipo === 'fechado') return 'Loja fechada';
  return c.turnos.map((t) => `${t.hi}–${t.hf}${t.fixo === 'outra_loja' ? ' (outra loja)' : ''}`).join(' e ');
}

/** Quem trabalha no dia, por função, na ordem dos nomes das funções. */
export function coberturaDoDia(p: PreviaDaMontagem, i: Indice, d: string): { funcao: string; nomes: string[] }[] {
  const nome = new Map(p.pessoas.map((x) => [x.id, x.nome]));
  const grupos = new Map<string, string[]>();
  for (const t of i.doDia(d)) {
    if (t.fixo === 'outra_loja') continue;
    const f = (t.f && p.funcoes[t.f]) || 'Sem função';
    grupos.set(f, [...(grupos.get(f) ?? []), nome.get(t.p) ?? 'Pessoa sem nome']);
  }
  return [...grupos].map(([funcao, nomes]) => ({ funcao, nomes: nomes.sort((a, b) => a.localeCompare(b, 'pt-BR')) })).sort((a, b) => a.funcao.localeCompare(b.funcao, 'pt-BR'));
}

/** Os domingos do período, com quem folga e quem trabalha (só quem entrou na montagem ou já está na escala desta loja). */
export function domingos(p: PreviaDaMontagem, i: Indice, de: string, ate: string): { d: string; fechada: boolean; folgam: string[]; trabalham: string[] }[] {
  const out: { d: string; fechada: boolean; folgam: string[]; trabalham: string[] }[] = [];
  for (let d = somarDias(de, (7 - diaDaSemana(de)) % 7); d <= ate; d = somarDias(d, 7)) {
    const folgam: string[] = [];
    const trabalham: string[] = [];
    for (const q of p.pessoas) (i.celula(q.id, d).tipo === 'trabalha' ? trabalham : folgam).push(q.nome);
    out.push({ d, fechada: p.fechados.includes(d), folgam, trabalham });
  }
  return out;
}

export type ContasDaMudanca = { pessoas: number; dias: number; emCimaDaHora: number };
/** Quanto a escala que já existe muda: quantas pessoas, quantos dias e quantos deles em cima da hora. */
export const contasDaMudanca = (p: PreviaDaMontagem): ContasDaMudanca => ({
  pessoas: new Set(p.mudancas.map((m) => m.p)).size,
  dias: p.mudancas.length,
  emCimaDaHora: p.mudancas.filter((m) => m.d <= p.perto).length,
});

/** O que muda, por pessoa, na ordem dos nomes. */
export function mudancasPorPessoa(p: PreviaDaMontagem): QuemPrecisaSaber[] {
  const nome = new Map(p.pessoas.map((x) => [x.id, x.nome]));
  const por = new Map<string, QuemPrecisaSaber>();
  for (const m of p.mudancas) {
    const g = por.get(m.p) ?? { p: m.p, nome: nome.get(m.p) ?? 'Pessoa sem nome', dias: [] };
    g.dias.push({ d: m.d, antes: m.antes, depois: m.depois });
    por.set(m.p, g);
  }
  return [...por.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** Os turnos sem gente juntos por regra (uma regra pode faltar em vários dias): "4 turnos sem gente: dom 07/02, dom 14/02…". */
export function faltasPorRegra(p: PreviaDaMontagem): { regraId: string; nome: string; falta: number; dias: string[]; forca: Forca; versao: string | null; porque: { nome: string; motivo: string }[] }[] {
  const minimo = new Map(p.minimos.map((m) => [m.regraId, m.nome]));
  const regra = new Map(p.regras.map((r) => [r.regraId, r]));
  const por = new Map<string, ReturnType<typeof faltasPorRegra>[number]>();
  for (const s of p.semGente) {
    const g = por.get(s.regraId) ?? {
      regraId: s.regraId,
      nome: minimo.get(s.regraId) ?? 'a regra',
      falta: 0,
      dias: [] as string[],
      forca: regra.get(s.regraId)?.forca ?? ('obrigatoria' as Forca),
      versao: regra.get(s.regraId)?.versao ?? null,
      porque: s.porque,
    };
    g.falta += s.pede - s.tem;
    g.dias.push(s.data);
    por.set(s.regraId, g);
  }
  return [...por.values()];
}

export type ContasDaPrevia = { turnos: number; pessoas: number; obrigatorias: number; cumpridas: number; preferencias: number; preferenciasCumpridas: number; semGente: number; maiorSemana: number };

export function contasDaPrevia(p: PreviaDaMontagem): ContasDaPrevia {
  const daMontagem = p.turnos.filter((t) => t.fixo === null);
  const conferidas = p.regras.filter((r) => !r.semConferencia);
  const duras = conferidas.filter((r) => r.forca === 'obrigatoria');
  const moles = conferidas.filter((r) => r.forca === 'preferencia');
  return {
    turnos: daMontagem.length,
    pessoas: new Set(daMontagem.map((t) => t.p)).size,
    obrigatorias: duras.length,
    cumpridas: duras.filter((r) => r.cumprida).length,
    preferencias: moles.length,
    preferenciasCumpridas: moles.filter((r) => r.cumprida).length,
    semGente: p.semGente.reduce((n, s) => n + s.pede - s.tem, 0),
    maiorSemana: Math.max(0, ...p.horasPorSemana.map((h) => h.maior)),
  };
}

/** A lista "quem precisa saber" para copiar e mandar. */
export function textoDeQuemPrecisaSaber(lista: QuemPrecisaSaber[], titulo: string): string {
  const linha = (x: QuemPrecisaSaber['dias'][number]) => `  ${diaCurto(x.d)}: ${x.depois ?? 'folga'}${x.antes ? ` (antes: ${x.antes})` : ''}`;
  return [titulo, ...lista.flatMap((q) => ['', q.nome, ...q.dias.map(linha)])].join('\n');
}
