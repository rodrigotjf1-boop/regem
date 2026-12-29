import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O SCRIPT DO PROTÓTIPO (`mockups/regem-manutencao-preventiva.html`), rodando dentro do teste com uma página de faz de conta. As contas da
// nuvem (os consertos, a troca, os prazos da distribuidora e a comida perdida) são comparadas com o que ele diz, no "hoje" do desenho.

export const HOJE_DO_DESENHO = '2027-01-28';

export interface DoPrototipo {
  diz: any;
  /** Os aparelhos do desenho, com os consertos `[dia, centavos, peça]`. */
  AP: any[];
  /** A queda de luz do desenho. */
  Q: any;
  /** A comida perdida `[nome, kg, centavos por kg]`. */
  COMIDA: [string, number, number][];
  /** O que cada pedaço da página mostrava com a tela aberta. */
  pagina(id: string): string;
}

export function doPrototipo(): DoPrototipo {
  const html = readFileSync(join(__dirname, '../../../../mockups/regem-manutencao-preventiva.html'), 'utf8');
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  // As escolhas com que a página abre (quem vê, o momento da queda de luz).
  const padrao = [...html.matchAll(/<button[^>]*data-padrao[^>]*>/g)].map((m) => ({
    dataset: { grupo: /data-grupo="([^"]+)"/.exec(m[0])?.[1], valor: /data-valor="([^"]+)"/.exec(m[0])?.[1] },
  }));
  const peca = (): any => ({
    innerHTML: '',
    textContent: '',
    value: '',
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
    contains: () => false,
    focus() {},
    remove() {},
    appendChild() {},
  });
  const porId = new Map<string, any>();
  const document = {
    getElementById: (id: string) => porId.get(id) ?? porId.set(id, peca()).get(id),
    querySelectorAll: (s: string) => (s === '[data-padrao]' ? padrao : []),
    querySelector: () => null,
    addEventListener() {},
    body: peca(),
    documentElement: peca(),
    createElement: () => peca(),
  };
  const window: any = { addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {} };
  runInNewContext(script, { window, document, location: { hash: '' }, history: {}, setTimeout: () => 0, clearTimeout() {}, console });
  const lista = (nome: string): any[] => runInNewContext(`(${new RegExp(`var ${nome} = (\\[[\\s\\S]*?\\n {2}\\]);`).exec(script)![1]})`, {});
  const linha = (nome: string): any => runInNewContext(`(${new RegExp(`var ${nome} = ([^\\n]*);`).exec(script)![1]})`, {});
  return { diz: window.__prototipo, AP: lista('AP'), Q: linha('Q'), COMIDA: linha('COMIDA'), pagina: (id) => String(porId.get(id)?.innerHTML ?? '') };
}
