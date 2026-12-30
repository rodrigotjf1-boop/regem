import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O SCRIPT DO PROTÓTIPO (`mockups/regem-avaliacoes-e-clientes.html`), rodando dentro do teste com uma página de faz de conta. O prazo, a
// ordem, as que murcharam, a média e a conta das letras são comparados com o que ele diz, no "hoje" do desenho.

export const HOJE_DO_DESENHO = '2027-01-14';

export interface NotaDoDesenho {
  id: string;
  lugar: 'regem' | 'ifood' | 'google';
  loja: 'c' | 'n';
  nota: number;
  /** [dia, hora]. */
  q: [string, string];
  pedido: string;
  m: string;
  espera?: number;
  txt: string;
  sit: 'responder' | 'equipe' | 'respondida' | 'nao';
  por?: string;
  em?: string;
  fatos?: [string, string][];
  resp?: string;
}
export interface DoPrototipo {
  diz: any;
  NOTAS: NotaDoDesenho[];
  MEDIA: Record<'regem' | 'ifood', Record<'c' | 'n', [number, number]>>;
  /** O que cada pedaço da página mostrava com a tela aberta. */
  pagina(id: string): string;
}

export function doPrototipo(): DoPrototipo {
  const html = readFileSync(join(__dirname, '../../../../mockups/regem-avaliacoes-e-clientes.html'), 'utf8').replace(/\r\n/g, '\n');
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  // As escolhas com que a página abre (quem vê, o estado da lista).
  const padrao = [...html.matchAll(/<button[^>]*data-padrao[^>]*>/g)].map((m) => ({
    dataset: { grupo: /data-grupo="([^"]+)"/.exec(m[0])?.[1], valor: /data-valor="([^"]+)"/.exec(m[0])?.[1] },
  }));
  const peca = (): any => ({
    innerHTML: '', textContent: '', value: '', hidden: false, dataset: {}, style: {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, setAttribute() {}, getAttribute: () => '', querySelector: () => null, querySelectorAll: () => [],
    closest: () => null, contains: () => false, focus() {}, remove() {}, appendChild() {},
  });
  const porId = new Map<string, any>();
  const document = {
    getElementById: (id: string) => porId.get(id) ?? porId.set(id, peca()).get(id),
    querySelectorAll: (s: string) => (s === '[data-padrao]' ? padrao : []),
    querySelector: (s: string) => (s.startsWith('[data-lista') ? peca() : null), addEventListener() {}, body: peca(), documentElement: peca(), createElement: () => peca(),
  };
  const window: any = { addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {} };
  runInNewContext(script, { window, document, location: { hash: '' }, history: {}, setTimeout: () => 0, clearTimeout() {}, console });
  const valor = (re: RegExp): any => JSON.parse(JSON.stringify(runInNewContext(`(${re.exec(script)![1]})`, {})));
  return {
    diz: JSON.parse(JSON.stringify(window.__prototipo)),
    NOTAS: valor(/var NOTAS = (\[[\s\S]*?\n {2}\]);/),
    MEDIA: valor(/var MEDIA = ([^\n]*);/),
    pagina: (id) => String(porId.get(id)?.innerHTML ?? ''),
  };
}
