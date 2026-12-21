// Console da distribuição → aba "Vigia de código" (protótipo `mockups/regem-vigia-de-codigo.html`, aprovado 09/12/2026):
// os tipos que o servidor devolve, os estilos da aba e as peças pequenas que as partes dividem.

export type Gravidade = 'critica' | 'alta' | 'media' | 'baixa';
export type SituacaoDoAchado = 'novo' | 'voltou' | 'tarefa' | 'corrigido' | 'nao_se_aplica';
export type FiltroDeSituacao = 'atencao' | 'tarefa' | 'corrigido' | 'nao_se_aplica' | 'todos';

export type AchadoDaLista = {
  id: string;
  tipo: 'prova' | 'suspeita';
  gravidade: Gravidade;
  titulo: string;
  arquivo: string;
  linha: number | null;
  regra: string | null;
  situacao: SituacaoDoAchado;
  vezes: number;
  primeiroEm: string;
  ultimoEm: string;
  ultimaVoltaTipo: 'curta' | 'funda' | null;
  decididoEm: string | null;
  decisaoLink: string | null;
  /** O código do achado na fila do hub ("A-0012"), depois que a lista foi para lá. */
  hubCodigo?: string | null;
};

/** A fila de achados do hub (mig 597): com `historiaEm`, as decisões são lá e aqui a lista é só leitura. */
export type FilaDoHub = { historiaEm: string | null; lidoEm: string | null; endereco: string | null; erro: string | null; pendentes: number; /** O e-mail do achado é do hub. */ avisa?: boolean };

export type EventoDoAchado = { em: string; oque: 'chegou' | 'voltou' | 'email' | 'decisao' | 'desfez'; volta?: string; pessoas?: number; quem?: string; para?: string; link?: string; motivo?: string };

export type AchadoAberto = AchadoDaLista & {
  cenario: string | null;
  prova: string | null;
  correcao: string | null;
  decisaoMotivo: string | null;
  decididoPor: string | null;
  historico: EventoDoAchado[];
  voltas: { id: string; tipo: 'curta' | 'funda'; iniciadaEm: string; recebidaEm: string; commits: { sha: string; titulo: string }[]; linkDaSessao: string | null }[];
};

export type VoltaDaLista = {
  id: string;
  tipo: 'curta' | 'funda';
  iniciadaEm: string;
  recebidaEm: string;
  semCommits: boolean;
  commits: { sha: string; titulo: string }[];
  testes: { suites: number; verdes: number; falhas: number } | null;
  achadosNovos: number;
  achadosRepetidos: number;
  achadosVoltaram: number;
  falhas: number;
  email: string;
};

export type VoltaAberta = VoltaDaLista & {
  ambiente: string | null;
  frontend: string | null;
  regrasV: string | null;
  falhasDoVigia: string[];
  relatorio: string | null;
  linkDaSessao: string | null;
  emailEm: string | null;
  achados: { id: string; titulo: string; gravidade: Gravidade; tipo: 'prova' | 'suspeita'; situacao: SituacaoDoAchado; arquivo: string }[];
};

export type EstadoDoVigia =
  | { semMigration: true }
  | {
      semMigration: false;
      situacao: 'entregando' | 'sem_volta' | 'nunca';
      temChave: boolean;
      semVoltaDesde: string | null;
      semVoltaAvisadoEm: string | null;
      semVoltaEmail: string | null;
      ultimaVolta: VoltaDaLista | null;
      proximaPrevista: string | null;
      contagens: Record<FiltroDeSituacao, number>;
      /** Ausente na API de antes da mig 597: vale o de sempre (decidir aqui). */
      hub?: FilaDoHub;
    };

export const BOTAO = 'inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg px-3.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40';
export const PRIMARIO = `${BOTAO} bg-amber-500 text-slate-950 hover:bg-amber-400`;
export const NEUTRO = `${BOTAO} border border-slate-600 text-slate-100 hover:bg-slate-800`;
export const CARTAO = 'rounded-xl border border-slate-800 bg-slate-900/40 p-4';
export const CAMPO = 'min-h-10 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100 placeholder:text-slate-500';

type Tom = 'crit' | 'alta' | 'warn' | 'ok' | 'azul' | 'neutro';
const COR: Record<Tom, string> = {
  crit: 'border-red-500/50 bg-red-500/10 text-red-200',
  alta: 'border-orange-500/50 bg-orange-500/10 text-orange-200',
  warn: 'border-amber-500/50 bg-amber-500/10 text-amber-100',
  ok: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  azul: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
  neutro: 'border-slate-600 bg-slate-800/60 text-slate-300',
};

export function Selo({ tom, children }: { tom: Tom; children: React.ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${COR[tom]}`}>{children}</span>;
}

export const ROTULO_DA_GRAVIDADE: Record<Gravidade, string> = { critica: 'Crítica', alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const TOM_DA_GRAVIDADE: Record<Gravidade, Tom> = { critica: 'crit', alta: 'alta', media: 'warn', baixa: 'neutro' };
export const ROTULO_DA_SITUACAO: Record<SituacaoDoAchado, string> = { novo: 'Novo', voltou: 'Voltou', tarefa: 'Virou tarefa', corrigido: 'Corrigido', nao_se_aplica: 'Não se aplica' };
const TOM_DA_SITUACAO: Record<SituacaoDoAchado, Tom> = { novo: 'crit', voltou: 'crit', tarefa: 'azul', corrigido: 'ok', nao_se_aplica: 'neutro' };

export function SeloDaGravidade({ g }: { g: Gravidade }) {
  return <Selo tom={TOM_DA_GRAVIDADE[g] ?? 'neutro'}>{ROTULO_DA_GRAVIDADE[g] ?? g}</Selo>;
}
export function SeloDaSituacao({ s }: { s: SituacaoDoAchado }) {
  return <Selo tom={TOM_DA_SITUACAO[s] ?? 'neutro'}>{ROTULO_DA_SITUACAO[s] ?? s}</Selo>;
}

const horaMin = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const diaDe = (d: Date) => d.toLocaleDateString('pt-BR');

/** "hoje 17:04", "ontem 20:04" ou "07/12 14:04" — no fuso do navegador (o console é aberto no Brasil). */
export function quando(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const agora = new Date();
  const ontem = new Date(agora.getTime() - 86_400_000);
  if (diaDe(d) === diaDe(agora)) return `hoje ${horaMin(d)}`;
  if (diaDe(d) === diaDe(ontem)) return `ontem ${horaMin(d)}`;
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${horaMin(d)}`;
}
export const soHora = (iso: string | null) => (iso ? horaMin(new Date(iso)) : '—');
export const diaCurto = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '—');

export const plural = (n: number, um: string, varios: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;

/** "PR #1702" para o link de um PR do GitHub; senão o endereço sem o protocolo. */
export function rotuloDoLink(url: string): string {
  const pr = url.match(/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)/);
  if (pr) return `PR #${pr[1]}`;
  const tarefa = url.match(/github\.com\/[^/]+\/[^/]+\/issues\/(\d+)/);
  if (tarefa) return `tarefa #${tarefa[1]}`;
  return url.replace(/^https:\/\//, '').slice(0, 60);
}

export function LinkDeFora({ href, children }: { href: string; children: React.ReactNode }) {
  // Só https chega aqui (o servidor recusa o resto); abre fora, sem dar a esta página ao site de lá.
  if (!/^https:\/\//.test(href)) return <span>{children}</span>;
  return (
    <a className="break-words text-sky-300 underline" href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

export function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{titulo}</h3>
      {children}
    </div>
  );
}

/** Texto que o vigia escreveu: é dado, nunca HTML — vai como texto puro, quebrando a linha (sem barra para o lado, V45). */
export function TextoDoVigia({ texto }: { texto: string }) {
  return <pre className="max-w-full whitespace-pre-wrap break-words rounded-lg border border-slate-700 bg-slate-950/60 p-3 font-mono text-xs text-slate-200 [overflow-wrap:anywhere]">{texto}</pre>;
}

export const onde = (a: { arquivo: string; linha: number | null }) => (a.linha ? `${a.arquivo}:${a.linha}` : a.arquivo);

export const mensagemDe = (e: unknown, padrao: string) => (e instanceof Error && e.message ? e.message : padrao);
