// O PONTO OFICIAL PELA SECULLUM NA TELA (fase P1; protótipo `mockups/regem-ponto-secullum.html`, aprovado pelo dono em
// 19/12/2026 com as recomendadas, PS-1 a PS-12). Só a parte que não desenha: os tipos das respostas do servidor
// (`backend/src/modules/ponto-oficial`), os textos de cada situação, as contagens das listas, as horas no fuso da loja e os
// corpos que a tela manda — o `npm run check:ponto-oficial` confere tudo (os corpos contra os campos que o servidor aceita).
// "Não li" nunca vira "não bateu" (V37): a pessoa sem leitura depois do horário fica "Sem leitura desde HH:MM".

export type TipoDoRelogio = 'rep_c_1510' | 'rep_c_671' | 'rep_p' | 'rep_a';
export const TIPOS_DE_RELOGIO: readonly TipoDoRelogio[] = ['rep_c_1510', 'rep_c_671', 'rep_p', 'rep_a'];
export const ROTULO_DO_RELOGIO: Record<TipoDoRelogio, string> = {
  rep_c_1510: 'REP-C · Portaria 1510',
  rep_c_671: 'REP-C · Portaria 671',
  rep_p: 'REP-P (tablet ou app)',
  rep_a: 'REP-A',
};

export type EstadoDaLigacao = 'nao_ligado' | 'configurando' | 'ligado' | 'precisa_religar' | 'suspensa' | 'desligado';

export type UltimaLeitura = { em: string | null; emDia: boolean };

/** `GET /ponto-oficial/situacao` (o cartão "Ponto oficial"). */
export type SituacaoDoPonto = {
  estado: EstadoDaLigacao;
  frase: string;
  banco: { id: number; nome: string | null } | null;
  /** Só para o presidente (é quem liga e religa); nulo para o gerente. */
  usuario: string | null;
  ligadoEm: string | null;
  /** O nome de quem ligou (o presidente); nulo = não se sabe. */
  ligadoPor?: string | null;
  lojas: { unidadeId: string; nome: string; empresaNome: string | null; tipoRelogio: TipoDoRelogio }[];
  ultimaLeitura: UltimaLeitura;
  /** Quantas marcações do Regem foram recusadas em 30 dias na loja em uso (PS-4; a lista em `marcacoes-nao-gravadas`). */
  naoGravadas?: number;
};

export type SituacaoDeHoje = 'bateu' | 'atraso' | 'nao_bateu' | 'entra_mais_tarde' | 'sem_escala' | 'folga' | 'sem_ligacao' | 'sem_leitura';

export type PessoaDeHoje = {
  colaboradorId: string;
  nome: string;
  unidadeId: string;
  escala: { inicio: string; fim: string } | null;
  /** A entrada esperada pela escala, como instante (ISO); o "há X min" conta contra o `agora` do servidor. */
  esperadoEm?: string | null;
  /** "HH:mm", na ordem do dia. */
  batidas: string[];
  situacao: SituacaoDeHoje;
  atrasoMin: number;
  saiu: boolean;
};
/** `GET /ponto-oficial/hoje`. */
export type PontoDeHoje = {
  estado: EstadoDaLigacao;
  ultimaLeitura: UltimaLeitura;
  /** O instante do servidor (ISO): a base do "há X min" (nunca o relógio do aparelho). */
  agora?: string;
  pessoas: PessoaDeHoje[];
  contagens: Partial<Record<SituacaoDeHoje, number>>;
};

/** "há 45 min" / "há 1 h 05 min" desde a entrada esperada, pelo relógio do servidor; nulo sem a hora esperada ou antes dela. */
export function haQuantoTempo(esperadoEm: string | null | undefined, agora: string | null | undefined): string | null {
  const e = esperadoEm ? Date.parse(esperadoEm) : NaN;
  const a = agora ? Date.parse(agora) : NaN;
  if (!Number.isFinite(e) || !Number.isFinite(a) || a <= e) return null;
  const min = Math.floor((a - e) / 60_000);
  if (min < 1) return null;
  const h = Math.floor(min / 60);
  return h ? `há ${h} h ${String(min % 60).padStart(2, '0')} min` : `há ${min} min`;
}

export type HorasDoDia = { normais: number; noturnas: number; extras: number };
export type TipoDaBatida = 'entrada' | 'saida_intervalo' | 'volta' | 'saida';
export type DiaDoCartao = {
  data: string;
  escala: { inicio: string; fim: string } | null;
  situacao: 'lido' | 'incompleto' | 'sem_batida' | 'nao_lido';
  batidas: { tipo: TipoDaBatida; instante: string }[];
  horas: HorasDoDia | null;
  previa: { atrasoMin: number; saidaAntesMin: number; extraMin: number } | null;
  falta: boolean;
};
export type PessoaDoMes = {
  colaboradorId: string;
  nome: string;
  unidadeId: string;
  situacao: 'ligado' | 'sem_ligacao';
  horas: HorasDoDia | null;
  calculadoEm: string | null;
  atrasos: number;
  faltas: number;
  /** Os minutos de atraso pela prévia (cartão × escala, tolerância de 5 min) e os dias com batida no cartão tratado. */
  atrasoMin?: number;
  diasTrabalhados?: number;
  /** As colunas que a loja configurou no cálculo da Secullum (nulo = a coluna não existe na loja). */
  doCalculo?: { trabalhadas: number | null; atrasos: number | null; faltas: number | null } | null;
  dias?: DiaDoCartao[];
};
/** `GET /ponto-oficial/mes?competencia=AAAA-MM[&colaboradorId=]`. */
export type PontoDoMes = { competencia: string; estado: EstadoDaLigacao; pessoas: PessoaDoMes[] };

export type SituacaoDaPessoa = 'casado' | 'sem_cpf' | 'nao_esta_na_secullum';
export type PessoaNoRegem = {
  colaboradorId: string;
  nome: string;
  unidadeId: string;
  /** Sempre mascarado pelo servidor ("***.418.276-**"); nulo = sem CPF no cadastro. */
  cpf: string | null;
  situacao: SituacaoDaPessoa;
  naSecullum: { nome: string; admissao: string | null; demissao: string | null } | null;
  semPis: boolean;
  /** Quando o CPF casou com a pessoa da Secullum (ISO); nulo = ainda não conferido. */
  casadoEm?: string | null;
};
export type PessoaSoNaSecullum = { nome: string; cpf: string | null; empresaNome: string | null; admissao: string | null; demissao: string | null };
/** `GET /ponto-oficial/pessoas`. */
export type PessoasDoPonto = { estado: EstadoDaLigacao; listaLidaEm: string | null; noRegem: PessoaNoRegem[]; soNaSecullum: PessoaSoNaSecullum[] };

export type OrigemDoCnpj = 'esocial' | 'fiscal_loja' | 'fiscal_empresa' | 'empresa';
export type LojaDaLigacao = {
  unidadeId: string;
  nome: string;
  cnpj: string | null;
  cnpjOrigem: OrigemDoCnpj | null;
  empresa: { documento: string; nome: string; desativada: boolean } | null;
  usa: boolean;
  tipoRelogio: TipoDoRelogio | null;
};
/** O banco do Ponto Web; na escolha (mais de um), as empresas e os funcionários sem saída (nulo = não deu para contar). */
export type BancoDaSecullum = { id: number; nome: string; empresas?: number | null; funcionarios?: number | null };

/** "2 empresas · 17 funcionários" (o protótipo); "—" no que não deu para contar. */
export function contagemDoBanco(b: BancoDaSecullum): string | null {
  if (b.empresas === undefined && b.funcionarios === undefined) return null;
  const n = (v: number | null | undefined, um: string, varios: string) => (typeof v === 'number' ? `${v} ${v === 1 ? um : varios}` : `— ${varios}`);
  return `${n(b.empresas, 'empresa', 'empresas')} · ${n(b.funcionarios, 'funcionário', 'funcionários')}`;
}

/** O "Meu ponto" na loja da Secullum: `GET /ponto-oficial/meu/batidas` — os 7 dias da própria pessoa, hoje primeiro. */
export type MinhasBatidas = {
  ligado: boolean;
  motivo: 'sem_colaborador' | 'sem_loja' | 'sem_ponto_oficial' | 'sem_cpf' | 'fora_da_secullum' | null;
  lidoEm: string | null;
  dias: { data: string; escala: { inicio: string; fim: string } | null; situacao: DiaDoCartao['situacao']; batidas: DiaDoCartao['batidas']; lidoEm: string | null }[];
};

/** Por que o "Meu ponto" não mostra as batidas da Secullum (a frase para a própria pessoa). */
export function fraseDoMotivo(m: MinhasBatidas['motivo']): string {
  if (m === 'sem_cpf') return 'Falta o seu CPF no cadastro do Regem: peça ao gerente. Sem ele, o Regem não acha as suas batidas na Secullum.';
  if (m === 'fora_da_secullum') return 'Você ainda não aparece na Secullum da loja. Peça ao gerente para conferir o seu cadastro lá.';
  return 'As suas batidas da Secullum não aparecem aqui.';
}
/** A resposta do "Ligar" (passo 1) e do "Escolher o banco" (passo 2). */
export type PassoDaLigacao =
  | { estado: 'configurando'; passo: 'banco'; bancos: BancoDaSecullum[] }
  | { estado: 'configurando'; passo: 'lojas'; banco: BancoDaSecullum; lojas: LojaDaLigacao[] };

/** Uma empresa no Console da DMS (PS-10: só contagens — nem nome de pessoa, nem CPF, nem o e-mail do usuário). */
export type EmpresaNoConsole = {
  tenantId: string;
  empresa: string;
  estado: Exclude<EstadoDaLigacao, 'nao_ligado' | 'suspensa'>;
  recusas: number;
  bancoId: number | null;
  erroTipo: string | null;
  erroTecnico: string | null;
  erroEm: string | null;
  ligadoEm: string | null;
  desligadoEm: string | null;
  proximaLeitura: string | null;
  fonteLidaEm: string | null;
  lojas: number;
  pessoas: number;
  ultimaOk: string | null;
  falhas24h: number;
  filaPendente: number;
  desistiu7d: number;
  chamadasNaHora: number;
  suspensa: boolean;
  tetoPorHora: number;
  /** A situação como o console vê (a mesma das ações) e o que a gaveta oferece nela. */
  situacao?: SituacaoDaAcao;
  pausada?: boolean;
  acoes?: AcaoDoConsole[];
};
export type PontoNoConsole = {
  totais: { empresas: number; ligadas: number; precisamReligar: number; suspensas: number; configurando: number; desligadas: number; comFalha24h: number; pausadas?: number };
  empresas: EmpresaNoConsole[];
};

export type SituacaoDaAcao = 'lendo' | 'pausada' | 'suspensa' | 'precisa_religar' | 'configurando' | 'desligada';
export type AcaoDoConsole = 'ler_agora' | 'pausar' | 'retomar' | 'tentar_de_novo';
/** O caminho de cada ação em `POST /distribuicao/ponto-oficial/:tenantId/<caminho>`. */
export const CAMINHO_DA_ACAO: Record<AcaoDoConsole, string> = {
  ler_agora: 'ler-agora',
  pausar: 'pausar',
  retomar: 'retomar',
  tentar_de_novo: 'tentar-de-novo',
};
export const ROTULO_DA_ACAO: Record<AcaoDoConsole, string> = {
  ler_agora: 'Ler agora',
  pausar: 'Pausar a leitura',
  retomar: 'Retomar a leitura',
  tentar_de_novo: 'Tentar de novo agora',
};
/** O corpo de cada ação: só os campos que a porta aceita (V158) — o motivo só no pausar. */
export function corpoDaAcao(acao: AcaoDoConsole, c: { situacaoVista: string; motivo?: string }): { situacaoVista: string; motivo?: string } {
  return acao === 'pausar' ? { situacaoVista: c.situacaoVista, motivo: (c.motivo ?? '').trim() } : { situacaoVista: c.situacaoVista };
}
/** `GET /distribuicao/ponto-oficial/:tenantId`: a gaveta de uma empresa (só contagens e a trilha, sem pessoa). */
export type DetalheNoConsole = {
  tenantId: string;
  empresa: string;
  situacao: SituacaoDaAcao;
  estado: string;
  recusas: number;
  bancoNome: string | null;
  ligadoEm: string | null;
  desligadoEm: string | null;
  cursor: string | null;
  fonteLidaEm: string | null;
  proximaLeitura: string | null;
  proximaTentativa: string | null;
  erroTipo: string | null;
  erroTecnico: string | null;
  erroEm: string | null;
  recusadaDesde: string | null;
  credencialGuardada: boolean;
  pausadaEm: string | null;
  pausaMotivo: string | null;
  lojas: number;
  pessoasNaSecullum: number;
  pessoasCasadas: number;
  ultimaLeitura: string | null;
  falhas24h: number;
  filaPendente: number;
  desistiu7d: number;
  chamadasNaHora: number;
  tetoPorHora: number;
  divergencias: { semCpf: number; cpfNaoAchado: number; soNaSecullum: number };
  trilha: { em: string; texto: string }[];
  acoes: AcaoDoConsole[];
};

// ── o tempo, no fuso da loja ─────────────────────────────────────────────────────────────────────────────────────────
const FUSO = 'America/Sao_Paulo';

/** "10:00:00" ou "10:00" → "10:00"; o que não é hora → "—". */
export function horaCurta(h: unknown): string {
  const m = /^(\d{2}):(\d{2})/.exec(String(h ?? ''));
  return m ? `${m[1]}:${m[2]}` : '—';
}
/** O dia (AAAA-MM-DD) e a hora (HH:mm) de um instante, no fuso da loja. */
export function diaEHora(iso: string): { dia: string; hora: string } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const dia = d.toLocaleDateString('en-CA', { timeZone: FUSO });
  const hora = d.toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hour12: false });
  return { dia, hora };
}
/** "Hoje às 10:42", "Ontem às 08:12" ou "18/12 às 22:10" (com o ano, se não é o corrente). `hoje` = AAAA-MM-DD da loja. */
export function quandoFoi(iso: string | null | undefined, hoje: string): string {
  if (!iso) return '—';
  const x = diaEHora(iso);
  if (!x) return '—';
  const ontem = new Date(Date.parse(`${hoje}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  if (x.dia === hoje) return `Hoje às ${x.hora}`;
  if (x.dia === ontem) return `Ontem às ${x.hora}`;
  const [a, m, d] = x.dia.split('-');
  return `${d}/${m}${a === hoje.slice(0, 4) ? '' : `/${a}`} às ${x.hora}`;
}
/** 7 → "7 min"; 90 → "1 h 30 min"; 120 → "2 h"; 0 → "0". */
export function duracao(min: number | null | undefined): string {
  const n = Math.max(0, Math.round(Number(min) || 0));
  if (!n) return '0';
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}
/** "2026-12-19" → "19/12"; com o dia da semana: "sáb 19/12". */
export function diaCurto(iso: string, comSemana = false): string {
  const s = String(iso ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '—';
  const base = `${s.slice(8, 10)}/${s.slice(5, 7)}`;
  if (!comSemana) return base;
  const semana = new Date(`${s}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
  return `${semana} ${base}`;
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** "2026-12" → "dezembro"; com o ano, quando não é o de `hoje`. */
export function nomeDoMes(competencia: string, hoje: string): string {
  const [a, m] = competencia.split('-');
  const nome = MESES[Number(m) - 1] ?? competencia;
  return a === hoje.slice(0, 4) ? nome : `${nome} de ${a}`;
}
/** As duas competências dos atalhos "Este mês" e "Mês passado", pelo dia da loja. */
export function competenciasDaTela(hoje: string): { este: string; passado: string } {
  const [a, m] = hoje.split('-').map(Number);
  const passado = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
  return { este: hoje.slice(0, 7), passado };
}

// ── o cartão "Ponto oficial" ────────────────────────────────────────────────────────────────────────────────────────
export type Tom = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';
/** As quatro caras do cartão: o estado do servidor agrupado como a loja lê. */
export type CaraDoCartao = 'nao_ligado' | 'configurando' | 'ligado' | 'religar';
export function caraDoCartao(estado: EstadoDaLigacao): CaraDoCartao {
  if (estado === 'ligado') return 'ligado';
  if (estado === 'precisa_religar' || estado === 'suspensa') return 'religar';
  if (estado === 'configurando') return 'configurando';
  return 'nao_ligado';
}
export function seloDoEstado(estado: EstadoDaLigacao): { texto: string; tom: Tom } {
  if (estado === 'ligado') return { texto: 'Ligado', tom: 'ok' };
  if (estado === 'precisa_religar' || estado === 'suspensa') return { texto: 'Precisa religar', tom: 'aviso' };
  if (estado === 'configurando') return { texto: 'Ligação pela metade', tom: 'aviso' };
  if (estado === 'desligado') return { texto: 'Desligado', tom: 'neutro' };
  return { texto: 'Não ligado', tom: 'neutro' };
}
/** A Secullum foi ligada um dia (as listas existem): ligado, precisa religar ou suspensa. */
export const temListas = (estado: EstadoDaLigacao | null | undefined): boolean =>
  estado === 'ligado' || estado === 'precisa_religar' || estado === 'suspensa';

/** "Centro e Norte"; "Centro, Norte e Sul". */
export function juntarNomes(nomes: string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? '—';
  return `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
}

/**
 * A resposta da situação está no formato que a tela lê? O cartão fica no alto de Pessoas › Gerenciamento de ponto: uma resposta
 * fora do formato é "não li" (o erro do cartão, com "Tentar de novo"), nunca a página inteira no chão (ERR-1828).
 */
export function situacaoLegivel(r: unknown): r is SituacaoDoPonto {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
  const x = r as Record<string, unknown>;
  return typeof x.estado === 'string' && Array.isArray(x.lojas) && !!x.ultimaLeitura && typeof x.ultimaLeitura === 'object';
}

/** O "desde quando" curto: "08:12" (hoje), "ontem às 22:10" ou "18/12 às 22:10". */
export function desdeCurto(iso: string | null | undefined, hoje: string): string | null {
  if (!iso) return null;
  const q = quandoFoi(iso, hoje);
  if (q === '—') return null;
  if (q.startsWith('Hoje às ')) return q.slice('Hoje às '.length);
  return q.startsWith('Ontem') ? `ontem${q.slice('Ontem'.length)}` : q;
}
/** "às 10:42" (hoje; com `comHoje`, "hoje às 10:42"), "ontem às 22:10", "em 18/12 às 22:10". */
export function quandoNaFrase(iso: string, hoje: string, comHoje = false): string {
  const q = quandoFoi(iso, hoje);
  if (q === '—') return '';
  if (q.startsWith('Hoje às ')) return comHoje ? `hoje ${q.slice('Hoje '.length)}` : q.slice('Hoje '.length);
  if (q.startsWith('Ontem')) return `ontem${q.slice('Ontem'.length)}`;
  return `em ${q}`;
}
/** A linha da leitura no alto das listas ("Ponto oficial: Secullum · Atualizado às 10:42"), com o tom. */
export function linhaDaLeitura(estado: EstadoDaLigacao, ultima: UltimaLeitura, hoje: string): { texto: string; tom: Tom } {
  const ultimaFrase = ultima.em ? `Última leitura ${quandoNaFrase(ultima.em, hoje)}` : 'Nenhuma leitura ainda';
  if (estado === 'precisa_religar' || estado === 'suspensa') return { texto: `Ponto oficial: Secullum · Precisa religar · ${ultimaFrase}`, tom: 'critico' };
  if (!ultima.em) return { texto: 'Ponto oficial: Secullum · Lendo pela primeira vez', tom: 'aviso' };
  if (ultima.emDia) return { texto: `Ponto oficial: Secullum · Atualizado ${quandoNaFrase(ultima.em, hoje)}`, tom: 'ok' };
  return { texto: `Ponto oficial: Secullum · ${ultimaFrase}`, tom: 'aviso' };
}

// ── o ponto de hoje ─────────────────────────────────────────────────────────────────────────────────────────────────
export type FiltroDeHoje = 'bateram' | 'atraso' | 'naobateu' | 'tarde' | 'semescala' | 'folga' | 'semleitura' | 'semlig';
/** As situações de hoje que filtram, na ordem do protótipo. A "Sem leitura" só existe com a leitura atrasada. */
export function situacoesDeHoje(horaDaLeitura: string | null): { chave: FiltroDeHoje; rotulo: string; tom?: 'aviso' | 'critico' }[] {
  return [
    { chave: 'bateram', rotulo: 'Bateram' },
    { chave: 'atraso', rotulo: 'Com atraso', tom: 'aviso' },
    { chave: 'naobateu', rotulo: 'Ainda não bateram', tom: 'critico' },
    { chave: 'tarde', rotulo: 'Entram mais tarde' },
    { chave: 'semescala', rotulo: 'Bateu sem escala' },
    { chave: 'folga', rotulo: 'Folga hoje' },
    { chave: 'semleitura', rotulo: horaDaLeitura ? `Sem leitura desde ${horaDaLeitura}` : 'Sem leitura' },
    { chave: 'semlig', rotulo: 'Sem ligação com a Secullum' },
  ];
}
/** Em que situações de hoje a pessoa conta (bater com atraso também é "Bateram"; bater sem escala também). */
export function filtrosDeHoje(p: Pick<PessoaDeHoje, 'situacao'>): FiltroDeHoje[] {
  switch (p.situacao) {
    case 'bateu':
      return ['bateram'];
    case 'atraso':
      return ['bateram', 'atraso'];
    case 'nao_bateu':
      return ['naobateu'];
    case 'entra_mais_tarde':
      return ['tarde'];
    case 'sem_escala':
      return ['bateram', 'semescala'];
    case 'folga':
      return ['folga'];
    case 'sem_leitura':
      return ['semleitura'];
    default:
      return ['semlig'];
  }
}
/** O selo de cada pessoa hoje. `horaDaLeitura` = "08:12" (a última leitura), para o "Sem leitura desde". */
export function seloDeHoje(p: PessoaDeHoje, horaDaLeitura: string | null, agora?: string | null): { texto: string; tom: Tom } {
  const ini = p.escala ? horaCurta(p.escala.inicio) : null;
  switch (p.situacao) {
    case 'bateu':
      return p.saiu ? { texto: 'Já saiu', tom: 'neutro' } : { texto: 'Bateu', tom: 'ok' };
    case 'atraso':
      return { texto: `Atrasou ${duracao(p.atrasoMin)}`, tom: 'aviso' };
    case 'nao_bateu':
      { const ha = haQuantoTempo(p.esperadoEm, agora); return { texto: ini ? `Ainda não bateu${ha ? ` (${ha})` : ''} · escala às ${ini}` : 'Ainda não bateu', tom: 'critico' }; }
    case 'entra_mais_tarde':
      return { texto: ini ? `Entra às ${ini}` : 'Entra mais tarde', tom: 'neutro' };
    case 'sem_escala':
      return { texto: 'Bateu sem escala', tom: 'info' };
    case 'folga':
      return { texto: 'Folga hoje', tom: 'neutro' };
    case 'sem_leitura':
      // "Não li" não é falta (V37).
      return { texto: horaDaLeitura ? `Sem leitura desde ${horaDaLeitura}` : 'Sem leitura', tom: 'neutro' };
    default:
      return { texto: 'Sem ligação com a Secullum', tom: 'neutro' };
  }
}
/** "Entrada 10:07 · Saída 14:02 · Entrada 15:00"; sem batida, "—". */
export function textoDasBatidas(batidas: string[]): string {
  if (!batidas.length) return '—';
  return batidas.map((h, i) => `${i % 2 ? 'Saída' : 'Entrada'} ${horaCurta(h)}`).join(' · ');
}
/** Os totais de hoje embaixo das situações (o protótipo): na escala até agora, já bateram, ainda não, atrasos. */
export function totaisDeHoje(pessoas: Pick<PessoaDeHoje, 'situacao'>[]): { escalados: number; bateram: number; naoBateram: number; atrasos: number; semLeitura: number; semLigacao: number } {
  const n = (s: SituacaoDeHoje[]) => pessoas.filter((p) => s.includes(p.situacao)).length;
  return {
    escalados: n(['bateu', 'atraso', 'nao_bateu', 'sem_leitura']),
    bateram: n(['bateu', 'atraso']),
    naoBateram: n(['nao_bateu']),
    atrasos: n(['atraso']),
    semLeitura: n(['sem_leitura']),
    semLigacao: n(['sem_ligacao']),
  };
}

// ── o mês ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export type FiltroDoMes = 'atraso' | 'falta' | 'extra' | 'semcalculo' | 'semlig';
export const SITUACOES_DO_MES: { chave: FiltroDoMes; rotulo: string; tom?: 'aviso' | 'critico' }[] = [
  { chave: 'atraso', rotulo: 'Com atraso', tom: 'aviso' },
  { chave: 'falta', rotulo: 'Com falta', tom: 'critico' },
  { chave: 'extra', rotulo: 'Com hora extra' },
  { chave: 'semcalculo', rotulo: 'Sem o cálculo da Secullum' },
  { chave: 'semlig', rotulo: 'Sem ligação com a Secullum' },
];
export function filtrosDoMes(p: Pick<PessoaDoMes, 'situacao' | 'atrasos' | 'faltas' | 'horas'>): FiltroDoMes[] {
  if (p.situacao === 'sem_ligacao') return ['semlig'];
  const r: FiltroDoMes[] = [];
  if (p.atrasos > 0) r.push('atraso');
  if (p.faltas > 0) r.push('falta');
  if (p.horas && p.horas.extras > 0) r.push('extra');
  if (!p.horas) r.push('semcalculo');
  return r;
}
/** O selo do mês na tabela (as contagens já têm coluna própria). */
export function seloDoMes(p: Pick<PessoaDoMes, 'situacao' | 'atrasos' | 'faltas' | 'horas'>): { texto: string; tom: Tom }[] {
  if (p.situacao === 'sem_ligacao') return [{ texto: 'Sem ligação com a Secullum', tom: 'neutro' }];
  const r: { texto: string; tom: Tom }[] = [];
  if (p.faltas > 0) r.push({ texto: 'Com falta', tom: 'critico' });
  if (p.atrasos > 0) r.push({ texto: 'Com atraso', tom: 'aviso' });
  if (!p.horas) r.push({ texto: 'Sem o cálculo da Secullum', tom: 'neutro' });
  if (!r.length) r.push({ texto: 'Em dia', tom: 'ok' });
  return r;
}
/** Os totais do mês das pessoas ligadas: as horas extras, as faltas e os atrasos (do cálculo e da prévia). */
export function totaisDoMes(pessoas: Pick<PessoaDoMes, 'situacao' | 'atrasos' | 'faltas' | 'horas'>[]): { extras: number; faltas: number; atrasos: number; semLigacao: number } {
  let extras = 0;
  let faltas = 0;
  let atrasos = 0;
  let semLigacao = 0;
  for (const p of pessoas) {
    if (p.situacao === 'sem_ligacao') {
      semLigacao++;
      continue;
    }
    extras += p.horas?.extras ?? 0;
    faltas += p.faltas;
    atrasos += p.atrasos;
  }
  return { extras, faltas, atrasos, semLigacao };
}
/** O cálculo mais antigo entre as pessoas ligadas (é o que vale para "calculado em"); nulo = ninguém tem cálculo. */
export function calculadoEm(pessoas: Pick<PessoaDoMes, 'calculadoEm'>[]): string | null {
  const t = pessoas.map((p) => (p.calculadoEm ? Date.parse(p.calculadoEm) : NaN)).filter((x) => !Number.isNaN(x));
  return t.length ? new Date(Math.min(...t)).toISOString() : null;
}

/** O rótulo de uma batida do cartão (a ordem da Secullum: entrada, saída para o intervalo, volta, saída). */
export const ROTULO_DA_BATIDA: Record<TipoDaBatida, string> = {
  entrada: 'Entrada',
  saida_intervalo: 'Saída para o intervalo',
  volta: 'Volta do intervalo',
  saida: 'Saída',
};
export function seloDoDia(d: Pick<DiaDoCartao, 'situacao' | 'escala' | 'previa' | 'falta'>): { texto: string; tom: Tom }[] {
  if (d.situacao === 'nao_lido') return [{ texto: 'Não lido', tom: 'neutro' }];
  if (d.falta) return [{ texto: 'Falta', tom: 'critico' }];
  if (d.situacao === 'sem_batida') return [{ texto: d.escala ? 'Sem batida' : 'Folga', tom: 'neutro' }];
  const r: { texto: string; tom: Tom }[] = [];
  if (d.previa?.atrasoMin) r.push({ texto: `Atrasou ${duracao(d.previa.atrasoMin)}`, tom: 'aviso' });
  if (d.previa?.extraMin) r.push({ texto: `Extra de ${duracao(d.previa.extraMin)}`, tom: 'info' });
  if (d.previa?.saidaAntesMin) r.push({ texto: `Saiu ${duracao(d.previa.saidaAntesMin)} antes`, tom: 'aviso' });
  if (d.situacao === 'incompleto') r.push({ texto: 'Em andamento', tom: 'neutro' });
  if (!r.length) r.push({ texto: d.escala ? 'Em dia' : 'Bateu sem escala', tom: d.escala ? 'ok' : 'info' });
  return r;
}

// ── as pessoas na Secullum ──────────────────────────────────────────────────────────────────────────────────────────
export type FiltroDePessoa = 'casado' | 'sem_cpf' | 'nao_esta_na_secullum' | 'so_na_secullum' | 'sem_pis';
export const SITUACOES_DAS_PESSOAS: { chave: FiltroDePessoa; rotulo: string; tom?: 'aviso' | 'critico' }[] = [
  { chave: 'casado', rotulo: 'Casou pelo CPF' },
  { chave: 'sem_cpf', rotulo: 'Sem CPF no Regem', tom: 'aviso' },
  { chave: 'nao_esta_na_secullum', rotulo: 'CPF não achado na Secullum', tom: 'aviso' },
  { chave: 'so_na_secullum', rotulo: 'Só na Secullum' },
  { chave: 'sem_pis', rotulo: 'Sem o PIS na Secullum', tom: 'aviso' },
];
export const SELO_DA_PESSOA: Record<SituacaoDaPessoa | 'so_na_secullum', { texto: string; tom: Tom }> = {
  casado: { texto: 'Casou pelo CPF', tom: 'ok' },
  sem_cpf: { texto: 'Sem CPF no Regem', tom: 'aviso' },
  nao_esta_na_secullum: { texto: 'CPF não achado na Secullum', tom: 'aviso' },
  so_na_secullum: { texto: 'Só na Secullum', tom: 'neutro' },
};

// ── o console da DMS ────────────────────────────────────────────────────────────────────────────────────────────────
export type SituacaoNoConsole = 'emdia' | 'pausada' | 'religar' | 'suspensa' | 'configurando' | 'desligada';
export function situacaoNoConsole(e: Pick<EmpresaNoConsole, 'estado' | 'suspensa' | 'pausada'>): SituacaoNoConsole {
  if (e.pausada && e.estado !== 'desligado' && e.estado !== 'configurando') return 'pausada';
  if (e.estado === 'ligado') return 'emdia';
  if (e.estado === 'precisa_religar') return e.suspensa ? 'suspensa' : 'religar';
  if (e.estado === 'configurando') return 'configurando';
  return 'desligada';
}
export const SELO_NO_CONSOLE: Record<SituacaoNoConsole, { texto: string; cor: 'ok' | 'aviso' | 'critico' | 'neutro' }> = {
  emdia: { texto: 'Em dia', cor: 'ok' },
  pausada: { texto: 'Leitura pausada pela DMS', cor: 'aviso' },
  religar: { texto: 'Precisa religar', cor: 'aviso' },
  suspensa: { texto: 'Suspensa (3 recusas)', cor: 'critico' },
  configurando: { texto: 'Ligação pela metade', cor: 'neutro' },
  desligada: { texto: 'Desligada', cor: 'neutro' },
};

// ── o terminal e o "Meu ponto" nas lojas da Secullum (PS-4; a parte 2 do servidor, seção 15 do plano) ───────────────
// Antes de tentar, a tela lê a loja: o terminal pela resposta do PIN (`codigoDoPonto`, `fraseDoPonto`), o "Meu ponto" pelo
// `GET /ponto/situacao` (`codigo`, `frase`). Depois de tentar, a recusa 409 com o código. O que não deu para ler fica nulo e
// os botões continuam: a porta do servidor confere de novo na marcação.
export const CODIGOS_DO_PONTO = ['PONTO_NA_SECULLUM', 'PONTO_DO_REGEM_DESLIGADO'] as const;
export type CodigoDoPonto = (typeof CODIGOS_DO_PONTO)[number];
export type MarcacaoNaoGravada = { id: string; colaboradorId: string | null; unidadeId: string | null; tipo: string; marcadoEm: string; desde: string | null };
export type PontoNaLoja = {
  pontoNaSecullum: boolean | null;
  pontoNaSecullumDesde: string | null;
  pontoDoRegemDesligado: boolean | null;
  codigo: CodigoDoPonto | null;
  frase: string | null;
  marcacoesNaoGravadas: MarcacaoNaoGravada[];
  /** `false` = não deu para ler as não gravadas ("não li" ≠ "nenhuma", V37). */
  marcacoesNaoGravadasLidas: boolean;
};
export type BloqueioDoPonto = { codigo: CodigoDoPonto; frase: string; desde: string | null };

const ehCodigoDoPonto = (c: unknown): c is CodigoDoPonto => (CODIGOS_DO_PONTO as readonly unknown[]).includes(c);
const FRASE_DO_CODIGO: Record<CodigoDoPonto, string> = {
  PONTO_NA_SECULLUM: 'O ponto desta loja é batido no relógio da Secullum.',
  PONTO_DO_REGEM_DESLIGADO: 'O ponto do Regem está desligado nesta loja desde que ela saiu da Secullum.',
};

/** A resposta do `GET /ponto/situacao` — ou a do PIN, com `codigoDoPonto` e `fraseDoPonto` — num formato só. Ausente = não leu. */
export function pontoNaLoja(r: unknown): PontoNaLoja {
  const x = (r ?? {}) as Record<string, unknown>;
  const codigo = x.codigo ?? x.codigoDoPonto ?? null;
  const frase = x.frase ?? x.fraseDoPonto ?? null;
  return {
    pontoNaSecullum: typeof x.pontoNaSecullum === 'boolean' ? x.pontoNaSecullum : null,
    pontoNaSecullumDesde: typeof x.pontoNaSecullumDesde === 'string' ? x.pontoNaSecullumDesde : null,
    pontoDoRegemDesligado: typeof x.pontoDoRegemDesligado === 'boolean' ? x.pontoDoRegemDesligado : null,
    codigo: ehCodigoDoPonto(codigo) ? codigo : null,
    frase: typeof frase === 'string' && frase ? frase : null,
    marcacoesNaoGravadas: Array.isArray(x.marcacoesNaoGravadas) ? (x.marcacoesNaoGravadas as MarcacaoNaoGravada[]) : [],
    marcacoesNaoGravadasLidas: x.marcacoesNaoGravadasLidas === true,
  };
}
/** Antes de tentar: o código da recusa que a marcação teria agora. Nulo = marca (ou não leu: a porta confere de novo). */
export function bloqueioDaLoja(p: PontoNaLoja): BloqueioDoPonto | null {
  if (!p.codigo) return null;
  return { codigo: p.codigo, frase: p.frase ?? FRASE_DO_CODIGO[p.codigo], desde: p.codigo === 'PONTO_NA_SECULLUM' ? p.pontoNaSecullumDesde : null };
}
/** Depois de tentar: a recusa 409 com o código do ponto (o erro da API leva `status` e `code`). Outra recusa = nulo. */
export function bloqueioDaRecusa(e: unknown): BloqueioDoPonto | null {
  const x = (e ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
  if (x.status !== 409 || !ehCodigoDoPonto(x.code)) return null;
  return { codigo: x.code, frase: typeof x.message === 'string' && x.message ? x.message : FRASE_DO_CODIGO[x.code], desde: null };
}
const dataCheia = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;
/** O aviso do terminal e do "Meu ponto" (o protótipo, aba "Terminal do Regem"). */
export function textoDoBloqueio(b: BloqueioDoPonto, onde: 'terminal' | 'meu_ponto'): { titulo: string; linhas: string[] } {
  if (b.codigo === 'PONTO_DO_REGEM_DESLIGADO') return { titulo: 'O ponto do Regem está desligado nesta loja', linhas: [b.frase] };
  const titulo = 'O ponto desta loja é marcado no aparelho de ponto';
  if (onde === 'meu_ponto') return { titulo, linhas: ['Aqui você só confere as suas marcações.'] };
  const desde = b.desde ? diaEHora(b.desde) : null;
  return {
    titulo,
    linhas: [
      'Bata o ponto no relógio de ponto da loja.',
      desde
        ? `Este terminal não marca o ponto nesta loja desde ${dataCheia(desde.dia)}, quando o presidente ligou o ponto oficial, para a loja não ter dois registros.`
        : 'Este terminal não marca o ponto nesta loja, para a loja não ter dois registros.',
    ],
  };
}
const TIPO_NA_FRASE: Record<string, string> = { entrada: 'entrada', intervalo_inicio: 'saída para o intervalo', intervalo_fim: 'volta do intervalo', saida: 'saída' };
const comMaiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** As marcações da PRÓPRIA pessoa que ficaram sem gravar (feitas sem internet depois da ligação). Nenhuma = nulo. */
export function textoDasNaoGravadas(lista: MarcacaoNaoGravada[], hoje: string): { titulo: string; itens: string[]; explicacao: string } | null {
  if (!lista.length) return null;
  const titulo = lista.length === 1 ? '1 marcação guardada sem internet não foi gravada' : `${lista.length} marcações guardadas sem internet não foram gravadas`;
  const itens = lista.map((m) => {
    const x = diaEHora(m.marcadoEm);
    const tipo = comMaiuscula(TIPO_NA_FRASE[m.tipo] ?? m.tipo);
    return x ? `${tipo} às ${x.hora}${x.dia !== hoje ? ` de ${diaCurto(x.dia)}` : ''}` : tipo;
  });
  const desde = lista.find((m) => m.desde)?.desde;
  const quando = desde ? quandoNaFrase(desde, hoje, true) : '';
  return {
    titulo,
    itens,
    explicacao: `O ponto oficial desta loja passou a ser o da Secullum${quando ? ` ${quando}` : ''}. Bata no aparelho de ponto da loja; se já bateu lá, não precisa fazer nada.`,
  };
}
/** Uma marcação que não foi gravada, como a gestão lê (`GET /ponto-oficial/marcacoes-nao-gravadas`). O CPF nunca vem. */
export type NaoGravadaDaLoja = {
  id: string;
  colaboradorId: string | null;
  nome: string | null;
  unidadeId: string | null;
  loja: string | null;
  tipo: string;
  origem: string | null;
  marcadoEm: string;
  dia: string;
  desde: string | null;
  recusadaEm: string;
  /** As batidas da pessoa na Secullum naquele dia (HH:MM); nulo = sem a Secullum, sem CPF ou fora dela. */
  batidasNaSecullum: string[] | null;
};
const ONDE_MARCOU: Record<string, string> = { terminal: 'no terminal do Regem', web: 'no “Meu ponto”', app: 'no app do Regem' };
/** "Bruno Lima marcou a entrada às 09:40 no terminal do Regem, sem internet, depois de o ponto oficial ligar (09:10)." */
export function frasesDaNaoGravada(x: NaoGravadaDaLoja, hoje: string): string[] {
  const quando = diaEHora(x.marcadoEm);
  const ligou = desdeCurto(x.desde, hoje);
  const primeira = `${x.nome ?? 'Uma pessoa'} marcou a ${TIPO_NA_FRASE[x.tipo] ?? x.tipo} às ${quando?.hora ?? '—'}${quando && quando.dia !== hoje ? ` de ${diaCurto(quando.dia)}` : ''} ${ONDE_MARCOU[x.origem ?? ''] ?? 'no Regem'}, sem internet, depois de o ponto oficial ligar${ligou ? ` (${ligou})` : ''}.`;
  if (x.batidasNaSecullum === null) return [primeira];
  return [primeira, x.batidasNaSecullum.length ? `Na Secullum, as batidas da pessoa nesse dia: ${x.batidasNaSecullum.map(horaCurta).join(', ')}.` : 'Na Secullum, nenhuma batida da pessoa nesse dia.'];
}

// ── os corpos que a tela manda (V158: só os campos que a porta aceita; o check confere contra o servidor) ─────────────
export const corpoDoLogin = (email: string, senha: string) => ({ email: email.trim(), senha });
export const corpoDoBanco = (bancoId: number) => ({ bancoId });
export const corpoDasLojas = (lojas: { unidadeId: string; usar: boolean; tipoRelogio: TipoDoRelogio | null }[], ciente: boolean) => ({
  lojas: lojas.map((l) => ({ unidadeId: l.unidadeId, usar: l.usar, tipoRelogio: l.usar ? l.tipoRelogio : null })),
  ciente,
});
/** PS-5: ao desligar, o presidente escolhe se o terminal do Regem volta a marcar (o padrão é continuar sem marcar). */
export const corpoDoDesligar = (terminalVoltaAMarcar: boolean) => ({ terminalVoltaAMarcar });

/** A loja do passo 3 pode ser marcada? Só com o CNPJ no Regem e a empresa da Secullum de mesmo CNPJ (o servidor confere de novo). */
export function lojaPodeUsar(l: Pick<LojaDaLigacao, 'cnpj' | 'empresa'>): { pode: boolean; motivo: string | null } {
  if (!l.cnpj) return { pode: false, motivo: 'Sem CNPJ no Regem: ponha o CNPJ em Financeiro › Configuração.' };
  if (!l.empresa) return { pode: false, motivo: 'Nenhuma empresa da Secullum tem o CNPJ desta loja.' };
  return { pode: true, motivo: null };
}
/** "12345678000190" → "12.345.678/0001-90". */
export function cnpjComPontos(c: string | null): string {
  const d = String(c ?? '').replace(/\D/g, '');
  if (d.length !== 14) return c ?? '—';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}
export const ORIGEM_DO_CNPJ: Record<OrigemDoCnpj, string> = {
  esocial: 'do estabelecimento no eSocial',
  fiscal_loja: 'da configuração fiscal da loja',
  fiscal_empresa: 'da configuração fiscal da empresa',
  empresa: 'do cadastro da empresa',
};
