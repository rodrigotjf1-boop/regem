import { createHash } from 'node:crypto';
import { INTEGRACOES_EM_USO } from '../../common/integracoes-em-uso';

// AS FONTES OFICIAIS VIGIADAS (F3, parte 2 do docs/plano-mister.md; protótipo mockups/regem-dependencias-e-qualidade.html,
// vista "Console › Dependências"). Dado da distribuição, no código. Cada fonte foi aberta e conferida em 14/11/2026:
//  • a tabela de versões da Graph API da Meta (HTML, uma linha <tr> por versão: versão · lançamento · validade). A data
//    pode vir torta ("July 29,2028") e a tabela atrasa: em 14/11 ela ia até a v26.0, mas a API já aceitava a v27.0 — por
//    isso a versão em uso fora da tabela vira "a conferir", nunca "retirada";
//  • a tabela "Model status" da Anthropic (a página em Markdown: modelo · situação · deprecado · aposentadoria);
//  • (17/12/2026) o índice oficial das versões do Node (JSON, uma entrada por versão, com a marca `security`): o trecho
//    é a correção de segurança mais nova de cada linha, da 20 em diante, e o achado compara o Node que a API roda com a
//    da linha dele. Dois boletins do Node (10/11 e 07/12/2026) passaram sem ninguém ver, porque o Node não era vigiado
//    (ERR-291, reincidência);
//  • (18/12/2026, A41 do plano dos agentes) o índice oficial das versões do Electron (JSON, uma entrada por versão,
//    nightly e beta juntas): só as 3 linhas estáveis mais novas recebem correção ("The latest three stable major versions
//    are supported", docs/tutorial/electron-timelines.md do Electron). O trecho é a lista das linhas com correção — a
//    versão nova de uma linha (toda semana) não vira "mudou"; a linha nova (a cada 8 semanas), sim;
//  • (18/12/2026, A41) o índice oficial das versões do Flutter para Windows (o PC que gera os APKs é Windows): só a
//    estável atual recebe correção de segurança (a política de segurança do Flutter, github.com/flutter/flutter/security).
//    O trecho é a linha da estável atual ("3.50"); a correção dentro dela muda o achado, não o trecho.
// O trecho vigiado é só a tabela (nunca a página inteira): mudança de visual não vira "mudou".

export type FonteVigiada = {
  id: string;
  integracoes: string[]; // os ids do inventário (`common/integracoes-em-uso.ts`) que esta fonte cobre
  nome: string;
  url: string;
  tipo: 'versoes_graph' | 'modelos_anthropic' | 'versoes_node' | 'versoes_electron' | 'versoes_flutter';
};

export const FONTES_VIGIADAS: FonteVigiada[] = [
  {
    id: 'meta-graph-versoes',
    integracoes: ['meta-whatsapp', 'meta-instagram', 'meta-messenger'],
    nome: 'Meta · tabela de versões da Graph API',
    url: 'https://developers.facebook.com/docs/graph-api/changelog/versions/?locale=en_US',
    tipo: 'versoes_graph',
  },
  {
    id: 'anthropic-modelos',
    integracoes: ['anthropic'],
    nome: 'Anthropic · situação dos modelos',
    url: 'https://platform.claude.com/docs/en/about-claude/model-deprecations.md',
    tipo: 'modelos_anthropic',
  },
  {
    id: 'node-versoes',
    integracoes: ['node'],
    nome: 'Node.js · as versões com correção de segurança',
    url: 'https://nodejs.org/dist/index.json',
    tipo: 'versoes_node',
  },
  {
    id: 'electron-versoes',
    integracoes: ['electron'],
    nome: 'Electron · as linhas estáveis com correção',
    url: 'https://releases.electronjs.org/releases.json',
    tipo: 'versoes_electron',
  },
  {
    id: 'flutter-versoes',
    integracoes: ['flutter'],
    nome: 'Flutter · a versão estável atual',
    url: 'https://storage.googleapis.com/flutter_infra_release/releases/releases_windows.json',
    tipo: 'versoes_flutter',
  },
];

/** Quantas linhas estáveis do Electron recebem correção (as mais novas). */
export const LINHAS_DO_ELECTRON_COM_CORRECAO = 3;

/** A linha que passa este tempo sem correção enquanto outra recebe tende a estar fora de suporte (a 20 em 2026). */
export const DIAS_SEM_CORRECAO_DA_LINHA = 180;

/** Com quantos dias para a validade a versão em uso pede atenção. */
export const DIAS_DE_AVISO_DA_VERSAO = 180;
export const MAX_TRECHO = 40_000;

const MESES: Record<string, number> = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };

/** "July 29,2028" / "February 18, 2026" → "2028-07-29"; o resto (TBD, "To be announced", "N/A") → null. */
export function dataEmIngles(t: string): string | null {
  const m = /([A-Za-z]+)\s+(\d{1,2})\s*,\s*(\d{4})/.exec(String(t ?? ''));
  if (!m) return null;
  const mes = MESES[m[1].toLowerCase()];
  if (!mes) return null;
  return `${m[3]}-${String(mes).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`;
}

const semTags = (h: string) =>
  h
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

export type LinhaDaVersao = { versao: string; lancada: string | null; validaAte: string | null; textoDaValidade: string };

/** As linhas da tabela de versões da Graph API (HTML). Vazio = a página veio sem a tabela (formato mudou ou bloqueou). */
export function lerVersoesDaGraph(html: string): LinhaDaVersao[] {
  const linhas: LinhaDaVersao[] = [];
  for (const tr of String(html ?? '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const celulas = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => semTags(c[1]));
    if (celulas.length < 3) continue;
    const v = /^v(\d+\.\d+)$/.exec(celulas[0]);
    if (!v) continue;
    linhas.push({ versao: `v${v[1]}`, lancada: dataEmIngles(celulas[1]), validaAte: dataEmIngles(celulas[2]), textoDaValidade: celulas[2].slice(0, 60) });
  }
  return linhas;
}

export type LinhaDoModelo = { modelo: string; situacao: string; deprecadoEm: string | null; aposentadoria: string; aposentadoriaEm: string | null; naoAntesDe: boolean };

/** As linhas da tabela "Model status" (Markdown). */
export function lerModelosDaAnthropic(md: string): LinhaDoModelo[] {
  const linhas: LinhaDoModelo[] = [];
  for (const l of String(md ?? '').split(/\r?\n/)) {
    const c = l.split('|').map((x) => x.trim());
    // | modelo | situação | deprecado | aposentadoria |  → ['', modelo, situação, deprecado, aposentadoria, '']
    if (c.length < 6 || !/^claude-[a-z0-9.-]+$/i.test(c[1])) continue;
    linhas.push({
      modelo: c[1],
      situacao: c[2],
      deprecadoEm: dataEmIngles(c[3]),
      aposentadoria: c[4].slice(0, 60),
      aposentadoriaEm: dataEmIngles(c[4]),
      naoAntesDe: /not sooner than/i.test(c[4]),
    });
  }
  return linhas;
}

export type LinhaDoNode = { linha: number; versao: string; data: string | null };

/** "24.22.1" × "24.24.0", número a número: negativo = a primeira é mais velha. */
export function compararVersoes(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

/** A correção de segurança mais nova de cada linha do Node, da 20 em diante (o índice oficial, JSON). Vazio = não veio. */
export function lerSegurancaDoNode(json: string): LinhaDoNode[] {
  let lista: unknown;
  try {
    lista = JSON.parse(String(json ?? ''));
  } catch {
    return [];
  }
  if (!Array.isArray(lista)) return [];
  const porLinha = new Map<number, LinhaDoNode>();
  for (const r of lista as Array<Record<string, unknown>>) {
    const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(String(r?.version ?? ''));
    if (!m || r?.security !== true || Number(m[1]) < 20) continue;
    const versao = `${m[1]}.${m[2]}.${m[3]}`;
    const data = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date)) ? String(r.date) : null;
    const atual = porLinha.get(Number(m[1]));
    if (!atual || compararVersoes(versao, atual.versao) > 0) porLinha.set(Number(m[1]), { linha: Number(m[1]), versao, data });
  }
  return [...porLinha.values()].sort((a, b) => b.linha - a.linha);
}

/**
 * A versão estável mais nova de cada linha do Electron (o índice oficial, JSON, sem o "v": "45.8.2"). Nightly, alpha e
 * beta não contam ("46.0.0-beta.6"): a linha só passa a valer quando sai a primeira estável dela. Vazio = não veio.
 */
export function lerLinhasDoElectron(json: string): LinhaDoNode[] {
  let lista: unknown;
  try {
    lista = JSON.parse(String(json ?? ''));
  } catch {
    return [];
  }
  if (!Array.isArray(lista)) return [];
  const porLinha = new Map<number, LinhaDoNode>();
  for (const r of lista as Array<Record<string, unknown>>) {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(r?.version ?? ''));
    if (!m) continue;
    const versao = `${m[1]}.${m[2]}.${m[3]}`;
    const data = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date)) ? String(r.date) : null;
    const atual = porLinha.get(Number(m[1]));
    if (!atual || compararVersoes(versao, atual.versao) > 0) porLinha.set(Number(m[1]), { linha: Number(m[1]), versao, data });
  }
  return [...porLinha.values()].sort((a, b) => b.linha - a.linha);
}

export type EstavelDoFlutter = { versao: string; data: string | null };

/**
 * A versão estável atual do Flutter (o índice oficial: `current_release.stable` é o hash dela na lista `releases`).
 * Null = não veio (página de erro, formato novo, hash que não está na lista).
 */
export function lerEstavelDoFlutter(json: string): EstavelDoFlutter | null {
  let indice: { current_release?: { stable?: unknown }; releases?: unknown } | null;
  try {
    indice = JSON.parse(String(json ?? ''));
  } catch {
    return null;
  }
  const hash = indice?.current_release?.stable;
  const lista = indice?.releases;
  if (typeof hash !== 'string' || !Array.isArray(lista)) return null;
  const r = (lista as Array<Record<string, unknown> | null>).find((x) => x?.hash === hash && x?.channel === 'stable');
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(r?.version ?? ''));
  if (!m) return null;
  const d = /^(\d{4}-\d{2}-\d{2})T/.exec(String(r?.release_date ?? ''));
  return { versao: `${m[1]}.${m[2]}.${m[3]}`, data: d ? d[1] : null };
}

export const hashDoTrecho = (t: string) => createHash('sha256').update(t).digest('hex');

export type Achado = { integracao: string; usamos: string; situacao: 'em_dia' | 'vencendo' | 'a_conferir'; texto: string; data: string | null };

const diasAte = (iso: string, hoje: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000);
const br = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : null);

/** O que a tabela de versões diz das versões em uso (inventário). */
export function achadosDasVersoes(linhas: LinhaDaVersao[], hoje: string): Achado[] {
  return INTEGRACOES_EM_USO.filter((i) => i.versao && i.id.startsWith('meta-')).map((i) => {
    const l = linhas.find((x) => x.versao === i.versao);
    if (!l) return { integracao: i.id, usamos: i.versao!, situacao: 'a_conferir' as const, texto: `A ${i.versao} não está na tabela da Meta (a tabela pode estar atrasada: confirme pela API).`, data: null };
    if (!l.validaAte) return { integracao: i.id, usamos: i.versao!, situacao: 'em_dia' as const, texto: `A ${i.versao} ainda não tem data de validade (${l.textoDaValidade || 'a definir'}).`, data: null };
    const dias = diasAte(l.validaAte, hoje);
    return {
      integracao: i.id,
      usamos: i.versao!,
      situacao: dias <= DIAS_DE_AVISO_DA_VERSAO ? ('vencendo' as const) : ('em_dia' as const),
      texto: dias < 0 ? `A ${i.versao} venceu em ${br(l.validaAte)}.` : `A ${i.versao} vale até ${br(l.validaAte)} (${dias} dias).`,
      data: l.validaAte,
    };
  });
}

/** O que a tabela de modelos diz dos modelos em uso (inventário). */
export function achadosDosModelos(linhas: LinhaDoModelo[]): Achado[] {
  const modelos = INTEGRACOES_EM_USO.flatMap((i) => i.modelos ?? []);
  return modelos.map((m) => {
    const l = linhas.find((x) => x.modelo === m);
    if (!l) return { integracao: 'anthropic', usamos: m, situacao: 'a_conferir' as const, texto: `O ${m} não está na tabela da Anthropic.`, data: null };
    const ativo = /^active$/i.test(l.situacao);
    if (ativo) return { integracao: 'anthropic', usamos: m, situacao: 'em_dia' as const, texto: `${m}: ativo; aposentadoria ${l.naoAntesDe ? 'não antes de' : 'em'} ${br(l.aposentadoriaEm) ?? l.aposentadoria}.`, data: l.aposentadoriaEm };
    return { integracao: 'anthropic', usamos: m, situacao: 'vencendo' as const, texto: `${m}: ${l.situacao.toLowerCase()}; aposentadoria ${br(l.aposentadoriaEm) ?? l.aposentadoria}.`, data: l.aposentadoriaEm };
  });
}

/**
 * O Node que a API roda contra a correção de segurança mais nova da linha dele. Abaixo dela, ou numa linha que ficou
 * mais de 180 dias sem correção enquanto outra recebia (fora de suporte, como a 20), pede atenção. O servidor da loja
 * leva o Node do instalador e só troca com o `.exe` (o `preflight-release.mjs` usa a mesma régua do teste da nuvem).
 */
export function achadosDoNode(linhas: LinhaDoNode[], emUso: string = process.versions.node): Achado[] {
  const maior = Number(emUso.split('.')[0]);
  const l = linhas.find((x) => x.linha === maior);
  const base = { integracao: 'node', usamos: emUso };
  if (!l) return [{ ...base, situacao: 'a_conferir', texto: `A linha ${maior} do Node não tem correção de segurança no índice oficial (fora de suporte?).`, data: null }];
  const de = l.data ? `, de ${br(l.data)}` : '';
  if (compararVersoes(emUso, l.versao) < 0)
    return [{ ...base, situacao: 'vencendo', texto: `A nuvem roda o Node ${emUso}, abaixo da correção de segurança da linha ${maior} (${l.versao}${de}): subir as imagens, o CI e a régua do versao-do-node.spec.ts; o servidor da loja troca no próximo .exe.`, data: l.data }];
  const maisNova = linhas.map((x) => x.data).filter((d): d is string => !!d).sort().pop() ?? null;
  if (l.data && maisNova && diasAte(maisNova, l.data) > DIAS_SEM_CORRECAO_DA_LINHA)
    return [{ ...base, situacao: 'vencendo', texto: `A linha ${maior} não recebe correção de segurança desde ${br(l.data)}, e outras linhas receberam depois (até ${br(maisNova)}): provável fim de suporte — trocar de linha.`, data: l.data }];
  return [{ ...base, situacao: 'em_dia', texto: `A nuvem roda o Node ${emUso}; a correção de segurança mais nova da linha ${maior} é a ${l.versao}${de}.`, data: l.data }];
}

const doInventario = (id: string) => INTEGRACOES_EM_USO.find((i) => i.id === id);

/**
 * A linha do Electron da ponte do chat contra as linhas estáveis com correção (as 3 mais novas). Fora delas, pede
 * atenção: a troca de linha é no `ponte-chat/package.json` e chega à loja com o próximo instalador da ponte. Dentro, a
 * versão mais nova da linha vem pelo Dependabot (a cada semana, com 3 dias de espera) — por isso não pede atenção.
 */
export function achadosDoElectron(linhas: LinhaDoNode[], emUso: number | null | undefined = doInventario('electron')?.linhaEmUso): Achado[] {
  if (!emUso) return [{ integracao: 'electron', usamos: '-', situacao: 'a_conferir', texto: 'O inventário não diz a linha do Electron da ponte do chat.', data: null }];
  const base = { integracao: 'electron', usamos: `linha ${emUso}` };
  const comCorrecao = linhas.slice(0, LINHAS_DO_ELECTRON_COM_CORRECAO);
  const nomes = comCorrecao.map((x) => x.linha).join(', ');
  const l = linhas.find((x) => x.linha === emUso);
  if (!l) return [{ ...base, situacao: 'a_conferir', texto: `A linha ${emUso} do Electron não tem versão estável no índice oficial.`, data: null }];
  const de = l.data ? `, de ${br(l.data)}` : '';
  if (!comCorrecao.some((x) => x.linha === emUso))
    return [
      {
        ...base,
        situacao: 'vencendo',
        texto: `A ponte do chat usa a linha ${emUso} do Electron, que saiu da correção (só as ${LINHAS_DO_ELECTRON_COM_CORRECAO} linhas estáveis mais novas recebem: ${nomes}; a última da ${emUso} foi a ${l.versao}${de}): trocar a linha no ponte-chat/package.json; chega à loja com o próximo instalador da ponte.`,
        data: l.data,
      },
    ];
  return [{ ...base, situacao: 'em_dia', texto: `A ponte do chat usa a linha ${emUso} do Electron, com correção (as linhas com correção: ${nomes}); a mais nova dela é a ${l.versao}${de}, e o Dependabot traz a correção da linha.`, data: l.data }];
}

/**
 * O Flutter que gerou os APKs publicados contra a estável atual: só ela recebe correção de segurança. Abaixo dela, pede
 * atenção (o Flutter do PC que gera, os apps gerados de novo e a versão no inventário); acima, é versão de teste.
 */
export function achadosDoFlutter(estavel: EstavelDoFlutter, emUso: string | null | undefined = doInventario('flutter')?.versaoEmUso): Achado[] {
  if (!emUso) return [{ integracao: 'flutter', usamos: '-', situacao: 'a_conferir', texto: 'O inventário não diz a versão do Flutter dos APKs.', data: null }];
  const base = { integracao: 'flutter', usamos: emUso };
  const de = estavel.data ? `, de ${br(estavel.data)}` : '';
  const c = compararVersoes(emUso, estavel.versao);
  if (c < 0)
    return [
      {
        ...base,
        situacao: 'vencendo',
        texto: `Os APKs saem do Flutter ${emUso}; a estável atual é a ${estavel.versao}${de}, e só ela recebe correção de segurança: atualizar o Flutter do PC que gera os APKs, gerar os apps de novo e trocar a versão no inventário.`,
        data: estavel.data,
      },
    ];
  if (c > 0) return [{ ...base, situacao: 'a_conferir', texto: `Os APKs saem do Flutter ${emUso}, acima da estável atual (${estavel.versao}${de}): versão de teste?`, data: estavel.data }];
  return [{ ...base, situacao: 'em_dia', texto: `Os APKs saem do Flutter ${emUso}, a estável atual${de}.`, data: estavel.data }];
}

/** O trecho vigiado de cada fonte: só a tabela, uma linha por versão/modelo (mudança de visual não muda o trecho). */
export function trechoDaFonte(f: FonteVigiada, corpo: string): string | null {
  if (f.tipo === 'versoes_graph') {
    const linhas = lerVersoesDaGraph(corpo);
    if (!linhas.length) return null;
    return linhas.map((l) => `${l.versao} | ${l.lancada ?? '-'} | ${l.validaAte ?? l.textoDaValidade}`).join('\n').slice(0, MAX_TRECHO);
  }
  if (f.tipo === 'versoes_node') {
    const linhas = lerSegurancaDoNode(corpo);
    if (!linhas.length) return null;
    return linhas.map((l) => `${l.linha} | ${l.versao} | ${l.data ?? '-'}`).join('\n').slice(0, MAX_TRECHO);
  }
  if (f.tipo === 'versoes_electron') {
    const linhas = lerLinhasDoElectron(corpo);
    if (!linhas.length) return null;
    return linhas
      .slice(0, LINHAS_DO_ELECTRON_COM_CORRECAO)
      .map((l) => `${l.linha} | com correção`)
      .join('\n');
  }
  if (f.tipo === 'versoes_flutter') {
    const e = lerEstavelDoFlutter(corpo);
    return e ? `estável | ${e.versao.split('.').slice(0, 2).join('.')}` : null;
  }
  const linhas = lerModelosDaAnthropic(corpo);
  if (!linhas.length) return null;
  return linhas.map((l) => `${l.modelo} | ${l.situacao} | ${l.deprecadoEm ?? '-'} | ${l.aposentadoriaEm ?? l.aposentadoria}`).join('\n').slice(0, MAX_TRECHO);
}

/** Os achados da fonte para hoje (a validade conta dias a partir de hoje). */
export function achadosDaFonte(f: FonteVigiada, corpo: string, hoje: string): Achado[] {
  if (f.tipo === 'versoes_graph') return achadosDasVersoes(lerVersoesDaGraph(corpo), hoje);
  if (f.tipo === 'versoes_node') return achadosDoNode(lerSegurancaDoNode(corpo));
  if (f.tipo === 'versoes_electron') return achadosDoElectron(lerLinhasDoElectron(corpo));
  if (f.tipo === 'versoes_flutter') {
    const e = lerEstavelDoFlutter(corpo);
    return e ? achadosDoFlutter(e) : [];
  }
  return achadosDosModelos(lerModelosDaAnthropic(corpo));
}

/** As linhas que mudaram entre o trecho antigo e o novo (para o antes e o depois na gaveta). */
export function linhasQueMudaram(antes: string | null, depois: string | null): { saiu: string[]; entrou: string[] } {
  const a = new Set((antes ?? '').split('\n').filter(Boolean));
  const d = new Set((depois ?? '').split('\n').filter(Boolean));
  return { saiu: [...a].filter((x) => !d.has(x)).slice(0, 20), entrou: [...d].filter((x) => !a.has(x)).slice(0, 20) };
}
