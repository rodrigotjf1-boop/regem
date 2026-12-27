import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PROVA É O SCRIPT DO PROTÓTIPO (`mockups/regem-seguranca-dos-alimentos.html`): ele roda aqui, com uma página de faz de conta, e
// entrega os pratos, as etiquetas e as funções de texto do desenho, para as contas do servidor serem comparadas com elas. Só teste: o
// nome do arquivo (`.teste-spec.ts`) fica fora do build e não roda sozinho.

export interface PratoDoPrototipo {
  id: string;
  nome: string;
  sit: 'sem' | 'conferir' | 'ok';
  falta?: string;
  tem: string[];
  glu?: 1;
  lac?: 1;
  cru?: 1;
  alcool?: true;
}

export interface PrototipoDaSeguranca {
  /** O dia de hoje do desenho e o primeiro dia da regra de São Paulo. */
  hoje: string;
  regraSp: string;
  pratos: PratoDoPrototipo[];
  textoP: (p: PratoDoPrototipo) => string;
  asterisco: string;
  /** [nome, dias de hoje, tipo]. */
  etiquetas: [string, number, string][];
  maxE: (tipo: string, loja: 'centro' | 'norte') => number;
  acima: (loja: 'centro' | 'norte') => [string, number, string][];
  faltam: number;
  /** O que a página escreveu em cada pedaço, com a loja escolhida. */
  tela: (loja: 'centro' | 'norte') => { faixa: string; etiqueta: string; pacote: string };
}

/** Só o texto do HTML, com um espaço no lugar das marcas. */
export const semMarcas = (html: string): string =>
  html
    .replace(/<span class="ref"[^>]*>.*?<\/span>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function doPrototipoDaSeguranca(): PrototipoDaSeguranca {
  const html = readFileSync(join(__dirname, '../../../mockups/regem-seguranca-dos-alimentos.html'), 'utf8');
  const cru = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  // O script guarda tudo numa função fechada: a porta de saída entra logo antes da que ele já tem.
  const marco = 'window.__prototipo = {';
  if (!cru.includes(marco)) throw new Error('o protótipo mudou: não achei a saída das contas');
  const script = cru.replace(
    marco,
    `window.__s2 = { HOJE: HOJE, REGRA_SP: REGRA_SP, PRATOS: PRATOS, textoP: textoP, ASTERISCO: ASTERISCO, ETQ: ETQ, maxE: maxE, acima: acima, faltam: faltam, renderCard: renderCard, estado: estado };\n  ${marco}`,
  );
  const elemento = (): any => ({
    innerHTML: '',
    textContent: '',
    hidden: false,
    dataset: {},
    style: {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {},
    setAttribute() {},
    getAttribute: () => '',
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    focus() {},
    appendChild() {},
  });
  const padrao = [...html.matchAll(/<button[^>]*data-padrao[^>]*>/g)].map((m) => ({
    dataset: { grupo: /data-grupo="([^"]+)"/.exec(m[0])?.[1], valor: /data-valor="([^"]+)"/.exec(m[0])?.[1] },
  }));
  const porId = new Map<string, any>();
  const document = {
    getElementById: (id: string) => porId.get(id) ?? porId.set(id, elemento()).get(id),
    querySelectorAll: (s: string) => (s === '[data-padrao]' ? padrao : []),
    querySelector: () => null,
    addEventListener() {},
    body: elemento(),
    documentElement: elemento(),
    createElement: () => elemento(),
  };
  const window: any = { addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {} };
  runInNewContext(script, { window, document, location: { hash: '' }, history: {}, setTimeout: () => 0, clearTimeout() {}, console });
  const s = window.__s2;
  return {
    hoje: s.HOJE,
    regraSp: s.REGRA_SP,
    // Copiado para fora da caixa do script: os objetos de lá não são iguais aos daqui para o `toEqual`.
    pratos: JSON.parse(JSON.stringify(s.PRATOS)),
    textoP: s.textoP,
    asterisco: s.ASTERISCO,
    etiquetas: JSON.parse(JSON.stringify(s.ETQ)),
    maxE: s.maxE,
    acima: (l) => JSON.parse(JSON.stringify(s.acima(l))),
    faltam: s.faltam(),
    tela: (loja) => {
      s.estado.loja = loja;
      s.renderCard();
      const de = (id: string) => String(porId.get(id)?.innerHTML ?? '');
      return { faixa: de('c-faixa'), etiqueta: de('c-etq'), pacote: de('c-ent') };
    },
  };
}
