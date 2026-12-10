import { createHash } from 'crypto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ENTREGA DO VIGIA DE CÓDIGO (protótipo `mockups/regem-vigia-de-codigo.html`, VG-2 e VG-8; mig 572). O vigia é a rotina na
// nuvem da Anthropic; no fim de TODA volta ele manda o que viu em `POST /api/v1/vigia/voltas`. O texto dele é DADO: a porta
// aceita só os campos desta lista, cada um com o tamanho máximo, e recusa o resto com o motivo (V158) — antes de gravar.
// O que passa aqui é o que a tela mostra, como texto puro (nunca HTML).

export const GRAVIDADES = ['critica', 'alta', 'media', 'baixa'] as const;
export type Gravidade = (typeof GRAVIDADES)[number];
export const TIPOS_DE_ACHADO = ['prova', 'suspeita'] as const;
export type TipoDeAchado = (typeof TIPOS_DE_ACHADO)[number];

export interface AchadoEntregue {
  tipo: TipoDeAchado;
  gravidade: Gravidade;
  titulo: string;
  arquivo: string;
  linha: number | null;
  regra: string | null;
  cenario: string | null;
  prova: string | null;
  correcao: string | null;
  impressao: string;
}

export interface EntregaDoVigia {
  sessao: string;
  tipo: 'curta' | 'funda';
  iniciadaEm: string;
  semCommits: boolean;
  commits: Array<{ sha: string; titulo: string }>;
  testes: { suites: number; verdes: number; falhas: number } | null;
  ambiente: string | null;
  frontend: string | null;
  regrasV: string | null;
  falhasDoVigia: string[];
  relatorio: string | null;
  linkDaSessao: string | null;
  achados: AchadoEntregue[];
  /** sha256 do corpo conferido: a mesma sessão com outro corpo é 409 (V149). */
  resumo: string;
}

export type ConferenciaDaEntrega = { ok: true; entrega: EntregaDoVigia } | { ok: false; motivo: string };

/** O tamanho máximo do corpo inteiro (o servidor aceita 10 MB; o vigia nunca precisa disso). */
export const MAX_CORPO = 512_000;
const CAMPOS = ['versao', 'sessao', 'tipo', 'iniciada_em', 'sem_commits', 'commits', 'testes', 'ambiente', 'frontend', 'regras_v', 'falhas_do_vigia', 'relatorio', 'link_da_sessao', 'achados'];
const CAMPOS_DO_ACHADO = ['tipo', 'gravidade', 'titulo', 'arquivo', 'linha', 'regra', 'cenario', 'prova', 'correcao'];
const CAMPOS_DO_COMMIT = ['sha', 'titulo'];
const CAMPOS_DOS_TESTES = ['suites', 'verdes', 'falhas'];

class Recusa extends Error {}
const recusar = (motivo: string): never => {
  throw new Recusa(motivo);
};

const ehObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function soOsCampos(o: Record<string, unknown>, lista: string[], onde: string): void {
  const sobra = Object.keys(o).filter((k) => !lista.includes(k));
  if (sobra.length) recusar(`${onde}: campo fora da lista (${sobra.slice(0, 5).join(', ')}). Aceitos: ${lista.join(', ')}`);
}

/** Texto: tira os caracteres de controle (menos a quebra de linha e o tab) e confere o tamanho. Vazio = null. */
function texto(v: unknown, onde: string, max: number, obrigatorio = false, min = 0): string | null {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) recusar(`${onde}: obrigatório`);
    return null;
  }
  if (typeof v !== 'string') return recusar(`${onde}: tem de ser texto`);
  // eslint-disable-next-line no-control-regex
  const limpo = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (!limpo) {
    if (obrigatorio) recusar(`${onde}: obrigatório`);
    return null;
  }
  if (limpo.length > max) recusar(`${onde}: no máximo ${max} caracteres (veio ${limpo.length})`);
  if (limpo.length < min) recusar(`${onde}: no mínimo ${min} caracteres`);
  return limpo;
}

function inteiro(v: unknown, onde: string, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max) return recusar(`${onde}: tem de ser um número inteiro de 0 a ${max}`);
  return v;
}

/** Normaliza o arquivo: barras para a frente, sem "./" no começo e sem o ":linha" no fim. */
export function arquivoNormalizado(a: string): { arquivo: string; linha: number | null } {
  let s = a.replace(/\\/g, '/').replace(/^\.\//, '').trim();
  let linha: number | null = null;
  const m = s.match(/^(.*?):(\d{1,7})(?::\d{1,5})?$/);
  if (m) {
    s = m[1];
    linha = Number(m[2]);
  }
  return { arquivo: s, linha };
}

/** A impressão do achado (VG-5): o arquivo, a regra V e o título, sem espaços nem maiúsculas. */
export function impressaoDoAchado(arquivo: string, regra: string | null, titulo: string): string {
  const n = (x: string) => x.normalize('NFC').toLowerCase().replace(/\s+/g, '');
  return createHash('sha256').update(`${n(arquivoNormalizado(arquivo).arquivo)}|${n(regra ?? '')}|${n(titulo)}`).digest('hex');
}

function conferirAchado(v: unknown, i: number): AchadoEntregue {
  const onde = `achados[${i}]`;
  if (!ehObjeto(v)) return recusar(`${onde}: tem de ser um objeto`);
  soOsCampos(v, CAMPOS_DO_ACHADO, onde);
  const tipo = v.tipo;
  if (!TIPOS_DE_ACHADO.includes(tipo as TipoDeAchado)) recusar(`${onde}.tipo: "prova" ou "suspeita"`);
  const gravidade = v.gravidade;
  if (!GRAVIDADES.includes(gravidade as Gravidade)) recusar(`${onde}.gravidade: "critica", "alta", "media" ou "baixa"`);
  const titulo = texto(v.titulo, `${onde}.titulo`, 200, true, 5)!;
  const bruto = texto(v.arquivo, `${onde}.arquivo`, 300, true)!;
  const norm = arquivoNormalizado(bruto);
  if (!norm.arquivo) recusar(`${onde}.arquivo: obrigatório`);
  let linha: number | null = norm.linha;
  if (v.linha !== undefined && v.linha !== null) linha = inteiro(v.linha, `${onde}.linha`, 9_999_999);
  const regra = texto(v.regra, `${onde}.regra`, 60);
  return {
    tipo: tipo as TipoDeAchado,
    gravidade: gravidade as Gravidade,
    titulo,
    arquivo: norm.arquivo,
    linha,
    regra,
    cenario: texto(v.cenario, `${onde}.cenario`, 4000),
    prova: texto(v.prova, `${onde}.prova`, 8000),
    correcao: texto(v.correcao, `${onde}.correcao`, 4000),
    impressao: impressaoDoAchado(norm.arquivo, regra, titulo),
  };
}

/** Confere o corpo da entrega. Nunca lança: devolve a entrega pronta para gravar ou o motivo da recusa. */
export function conferirEntregaDoVigia(corpo: unknown): ConferenciaDaEntrega {
  try {
    if (!ehObjeto(corpo)) recusar('o corpo tem de ser um objeto JSON');
    const c = corpo as Record<string, unknown>;
    const bruto = JSON.stringify(c);
    if (bruto.length > MAX_CORPO) recusar(`o corpo passa de ${MAX_CORPO} caracteres`);
    soOsCampos(c, CAMPOS, 'corpo');
    if (c.versao !== 1) recusar('versao: tem de ser 1');

    const sessao = texto(c.sessao, 'sessao', 200, true)!;
    if (!/^[A-Za-z0-9_.:-]+$/.test(sessao)) recusar('sessao: só letras, números e _ . : -');
    if (c.tipo !== 'curta' && c.tipo !== 'funda') recusar('tipo: "curta" ou "funda"');
    const iniciada = texto(c.iniciada_em, 'iniciada_em', 40, true)!;
    const quando = Date.parse(iniciada);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iniciada) || Number.isNaN(quando)) recusar('iniciada_em: data e hora ISO 8601 (2026-12-09T20:04:00Z)');
    if (typeof c.sem_commits !== 'boolean') recusar('sem_commits: true ou false');

    const commitsBrutos = c.commits ?? [];
    if (!Array.isArray(commitsBrutos)) recusar('commits: tem de ser uma lista');
    if ((commitsBrutos as unknown[]).length > 100) recusar('commits: no máximo 100');
    const commits = (commitsBrutos as unknown[]).map((x, i) => {
      if (!ehObjeto(x)) return recusar(`commits[${i}]: tem de ser um objeto`);
      soOsCampos(x, CAMPOS_DO_COMMIT, `commits[${i}]`);
      const sha = texto(x.sha, `commits[${i}].sha`, 40, true)!;
      if (!/^[0-9a-f]{7,40}$/.test(sha)) recusar(`commits[${i}].sha: de 7 a 40 letras hexadecimais`);
      return { sha, titulo: texto(x.titulo, `commits[${i}].titulo`, 300) ?? '' };
    });

    let testes: EntregaDoVigia['testes'] = null;
    if (c.testes !== undefined && c.testes !== null) {
      if (!ehObjeto(c.testes)) recusar('testes: tem de ser um objeto { suites, verdes, falhas } ou null');
      const t = c.testes as Record<string, unknown>;
      soOsCampos(t, CAMPOS_DOS_TESTES, 'testes');
      testes = { suites: inteiro(t.suites, 'testes.suites', 100_000), verdes: inteiro(t.verdes, 'testes.verdes', 10_000_000), falhas: inteiro(t.falhas, 'testes.falhas', 10_000_000) };
    }

    const falhasBrutas = c.falhas_do_vigia ?? [];
    if (!Array.isArray(falhasBrutas)) recusar('falhas_do_vigia: tem de ser uma lista de textos');
    if ((falhasBrutas as unknown[]).length > 20) recusar('falhas_do_vigia: no máximo 20');
    const falhasDoVigia = (falhasBrutas as unknown[]).map((x, i) => texto(x, `falhas_do_vigia[${i}]`, 1000)).filter((x): x is string => !!x);

    const link = texto(c.link_da_sessao, 'link_da_sessao', 300);
    if (link && !/^https:\/\/claude\.ai\/[A-Za-z0-9_./?=&%-]*$/.test(link)) recusar('link_da_sessao: só um endereço https://claude.ai/…');

    const achadosBrutos = c.achados ?? [];
    if (!Array.isArray(achadosBrutos)) recusar('achados: tem de ser uma lista');
    if ((achadosBrutos as unknown[]).length > 50) recusar('achados: no máximo 50 por volta');
    // O mesmo achado duas vezes na mesma volta conta uma (V135: os repetidos saem pela chave antes de gravar).
    const vistos = new Set<string>();
    const achados: AchadoEntregue[] = [];
    (achadosBrutos as unknown[]).forEach((x, i) => {
      const a = conferirAchado(x, i);
      if (vistos.has(a.impressao)) return;
      vistos.add(a.impressao);
      achados.push(a);
    });

    const entrega: Omit<EntregaDoVigia, 'resumo'> = {
      sessao,
      tipo: c.tipo as 'curta' | 'funda',
      iniciadaEm: new Date(quando).toISOString(),
      semCommits: c.sem_commits as boolean,
      commits,
      testes,
      ambiente: texto(c.ambiente, 'ambiente', 1000),
      frontend: texto(c.frontend, 'frontend', 1000),
      regrasV: texto(c.regras_v, 'regras_v', 4000),
      falhasDoVigia,
      relatorio: texto(c.relatorio, 'relatorio', 60_000),
      linkDaSessao: link,
      achados,
    };
    const resumo = createHash('sha256').update(JSON.stringify(entrega)).digest('hex');
    return { ok: true, entrega: { ...entrega, resumo } };
  } catch (e) {
    if (e instanceof Recusa) return { ok: false, motivo: e.message };
    return { ok: false, motivo: 'o corpo não pôde ser conferido' };
  }
}

/** Chave da entrega: `rvg_` + 43 letras (32 bytes em base64url). */
export const FORMATO_DA_CHAVE = /^rvg_[A-Za-z0-9_-]{43}$/;
export const resumoDaChave = (chave: string): string => createHash('sha256').update(chave).digest('hex');

/** Normaliza o link de uma decisão: só https, até 300 caracteres. Vazio = null; fora disso, o motivo. */
export function linkDaDecisao(v: unknown): { ok: true; link: string | null } | { ok: false; motivo: string } {
  if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) return { ok: true, link: null };
  if (typeof v !== 'string') return { ok: false, motivo: 'link: tem de ser texto' };
  const s = v.trim();
  if (s.length > 300) return { ok: false, motivo: 'link: no máximo 300 caracteres' };
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return { ok: false, motivo: 'link: só endereço https://' };
  } catch {
    return { ok: false, motivo: 'link: endereço inválido' };
  }
  return { ok: true, link: s };
}

export const SITUACOES_DO_ACHADO = ['novo', 'voltou', 'tarefa', 'corrigido', 'nao_se_aplica'] as const;
export type SituacaoDoAchado = (typeof SITUACOES_DO_ACHADO)[number];
export const DECISOES_DO_ACHADO = ['tarefa', 'corrigido', 'nao_se_aplica', 'desfazer'] as const;
export type DecisaoDoAchado = (typeof DECISOES_DO_ACHADO)[number];

/** Conta as letras do motivo (o "no mínimo 10 letras" do protótipo conta letras, não espaços nem pontuação). */
export const letrasDe = (s: string): number => (s.match(/\p{L}/gu) ?? []).length;

/** Para onde a decisão leva o achado, a partir da situação que a tela mostrou; null = a decisão não cabe ali. */
export function destinoDaDecisao(de: SituacaoDoAchado, decisao: DecisaoDoAchado, anterior: string | null): { para: SituacaoDoAchado; anterior: 'novo' | 'voltou' | null } | null {
  const atencao = de === 'novo' || de === 'voltou';
  if (decisao === 'desfazer') {
    if (atencao) return null;
    return { para: anterior === 'voltou' ? 'voltou' : 'novo', anterior: null };
  }
  if (de === decisao) return null;
  // Guarda a situação "pede atenção" de onde saiu, para o "Desfazer" voltar a ela.
  return { para: decisao, anterior: atencao ? (de as 'novo' | 'voltou') : anterior === 'voltou' ? 'voltou' : 'novo' };
}

// ===== Os erros da produção para o vigia (`GET /api/v1/vigia/erros`) =====
// O vigia roda fora (na nuvem da Anthropic): leva só o técnico. A mensagem e a pilha já chegam à telemetria sem e-mail, CPF,
// CNPJ e telefone (`redigirPII`); aqui sai também o que abre alguma coisa — código, token, chave longa — e a rota perde a
// consulta e os pedaços que identificam (id, número, código), virando o formato da rota.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** As páginas públicas do app (`frontend/src/app/<letra>/[token|codigo]`): o que vem depois da letra identifica. */
const PAGINA_PUBLICA = new Set(['c', 'e', 'm', 'p', 'r', 'v']);

/** Um pedaço de caminho que é dado, não nome de rota: id, número, código, e-mail, o "***" do `urlParaLog`. */
function pedacoDeDado(p: string): string | null {
  if (UUID.test(p)) return ':id';
  if (/^\d+$/.test(p)) return ':n';
  if (p.includes('***') || p.includes('@') || p.includes('%40')) return ':codigo';
  if (/^[A-Za-z0-9_.~-]{8,}$/.test(p) && /\d/.test(p) && /[A-Za-z]/.test(p)) return ':codigo';
  if (/^[A-Za-z0-9_-]{20,}$/.test(p) && /[a-z]/.test(p) && /[A-Z]/.test(p)) return ':codigo';
  return null;
}

/** A rota de um erro pronta para o vigia: só o caminho (sem a consulta), com os dados trocados pelo formato. */
export function rotaParaOVigia(bruto: unknown): string | null {
  if (typeof bruto !== 'string' || !bruto.trim()) return null;
  let caminho = bruto.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(caminho)) {
    try {
      caminho = new URL(caminho).pathname;
    } catch {
      return null;
    }
  }
  caminho = caminho.split(/[?#]/)[0];
  const partes = caminho.split('/');
  const rota = partes
    .map((p, i) => {
      if (!p) return p;
      // As páginas públicas (`/c/<loja>`, `/r/<código>`, `/m/r/<código>`…): o pedaço depois da letra é a loja ou o código.
      if (i > 0 && PAGINA_PUBLICA.has(partes[i - 1]) && !PAGINA_PUBLICA.has(p)) return ':codigo';
      return pedacoDeDado(p) ?? p;
    })
    .join('/');
  return rota.slice(0, 200) || null;
}

/** Texto de erro (mensagem, pilha) para o vigia: sem o que parece código, token ou chave, e cortado no tamanho. */
export function textoDoErroParaOVigia(bruto: unknown, max: number): string | null {
  if (typeof bruto !== 'string' || !bruto) return null;
  const limpo = bruto
    .replace(/\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+){0,2}/g, '<token>')
    .replace(/\b(?:rvg|sk|pk|rk|whsec|ghp|github_pat|xox[a-z])_[A-Za-z0-9_-]{8,}/gi, '<chave>')
    .replace(/[A-Za-z0-9_-]{24,}/g, (m) => (/\d/.test(m) && /[A-Za-z]/.test(m) ? '<codigo>' : m))
    .replace(/(\/(?:[cemprv]|pin|rastreio|publico\/mister\/(?:relatorio|link))\/)(?![cemprv]\/)[^/\s?#"')]+/g, '$1<codigo>');
  return limpo.length > max ? `${limpo.slice(0, max)}…` : limpo;
}
