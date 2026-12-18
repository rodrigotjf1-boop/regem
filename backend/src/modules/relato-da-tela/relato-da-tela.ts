// OS RELATOS DA POLÍTICA DE SEGURANÇA DA TELA (A33; mig 587 `@cloud-only`). A tela da nuvem manda a política completa de
// conteúdo em modo "só relatar" (`Content-Security-Policy-Report-Only`), e o navegador manda um relato a cada vez que algo
// sairia dela. Aqui o relato vira só a CONTAGEM: a diretiva, a origem do que saiu (esquema e domínio, ou a palavra do
// navegador) e a primeira parte do caminho da página. Nada do resto do endereço: o caminho pode levar o código de um link
// (`/c/<código>`, `/r/<código>`), e a consulta também.
//
// Os dois formatos que o navegador usa:
//  • `report-uri` — `{ "csp-report": { "document-uri", "violated-directive", "effective-directive", "blocked-uri" } }`
//    (Content-Type `application/csp-report`);
//  • a Reporting API (`report-to`) — `[{ "type": "csp-violation", "body": { "documentURL", "effectiveDirective",
//    "blockedURL" } }]` (Content-Type `application/reports+json`).

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Um relato já reduzido ao que se conta. */
export type RelatoDaTela = { diretiva: string; bloqueado: string; pagina: string };

/** No máximo tantos relatos por chamada (a Reporting API manda em lote); o resto se ignora. */
export const RELATOS_POR_CHAMADA = 20;

const DIRETIVA = /^[a-z][a-z-]{1,38}[a-z]$/;
const PALAVRA_DO_NAVEGADOR = /^[a-z][a-z-]{0,29}$/;
const PARTE_DO_CAMINHO = /^[a-z0-9][a-z0-9-]{0,39}$/i;

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** A diretiva: a efetiva, senão a primeira palavra da violada ("script-src 'self'" → script-src). */
export function diretivaDoRelato(efetiva: unknown, violada: unknown): string | null {
  const bruta = texto(efetiva) ?? texto(violada)?.split(/\s+/)[0] ?? null;
  if (!bruta) return null;
  const d = bruta.toLowerCase();
  return DIRETIVA.test(d) ? d : null;
}

/** O que saiu da política: a origem (esquema e domínio, com a porta) ou a palavra do navegador ("inline", "eval"…). */
export function bloqueadoDoRelato(v: unknown): string {
  const b = texto(v);
  if (!b) return 'vazio';
  if (PALAVRA_DO_NAVEGADOR.test(b)) return b.toLowerCase();
  try {
    const u = new URL(b);
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'ws:' || u.protocol === 'wss:') {
      return `${u.protocol}//${u.host}`.toLowerCase().slice(0, 120);
    }
    // data:, blob:, filesystem:… — só o esquema.
    const esquema = u.protocol.replace(/:$/, '').toLowerCase();
    return PALAVRA_DO_NAVEGADOR.test(esquema) ? esquema : 'outro';
  } catch {
    return 'outro';
  }
}

/** A página: só a primeira parte do caminho (`/c/abc123` → `/c`); a raiz é `/`. */
export function paginaDoRelato(v: unknown): string {
  const b = texto(v);
  if (!b) return '/outro';
  let caminho: string;
  try {
    caminho = new URL(b).pathname;
  } catch {
    return '/outro';
  }
  const primeira = caminho.split('/').filter(Boolean)[0];
  if (!primeira) return '/';
  return PARTE_DO_CAMINHO.test(primeira) ? `/${primeira.toLowerCase()}` : '/outro';
}

const umRelato = (efetiva: unknown, violada: unknown, bloqueado: unknown, documento: unknown): RelatoDaTela | null => {
  const diretiva = diretivaDoRelato(efetiva, violada);
  if (!diretiva) return null;
  return { diretiva, bloqueado: bloqueadoDoRelato(bloqueado), pagina: paginaDoRelato(documento) };
};

/** Lê o corpo que o navegador mandou (qualquer um dos dois formatos). O que não se reconhece fica de fora, sem erro. */
export function lerRelatos(corpo: unknown): RelatoDaTela[] {
  const saida: RelatoDaTela[] = [];
  const csp = (corpo as any)?.['csp-report'];
  if (csp && typeof csp === 'object') {
    const r = umRelato(csp['effective-directive'], csp['violated-directive'], csp['blocked-uri'], csp['document-uri']);
    if (r) saida.push(r);
    return saida;
  }
  if (Array.isArray(corpo)) {
    for (const item of corpo.slice(0, RELATOS_POR_CHAMADA)) {
      if (item?.type !== 'csp-violation' || !item.body || typeof item.body !== 'object') continue;
      const b = item.body;
      const r = umRelato(b.effectiveDirective, b.violatedDirective, b.blockedURL, b.documentURL ?? item.url);
      if (r) saida.push(r);
    }
  }
  return saida;
}

/** Junta os relatos iguais de uma chamada, com a quantidade — o `on conflict` não aceita a mesma chave duas vezes (V135). */
export function juntarRelatos(relatos: RelatoDaTela[]): Array<RelatoDaTela & { quantos: number }> {
  const porChave = new Map<string, RelatoDaTela & { quantos: number }>();
  for (const r of relatos) {
    const chave = `${r.diretiva}\u0000${r.bloqueado}\u0000${r.pagina}`;
    const j = porChave.get(chave);
    if (j) j.quantos += 1;
    else porChave.set(chave, { ...r, quantos: 1 });
  }
  return [...porChave.values()];
}
