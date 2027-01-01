import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import type { Dita, Explicacao, LinhaDoCaso } from './contas-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PROVA É O SCRIPT DO PROTÓTIPO (`mockups/regem-camera-e-foto.html`): ele roda aqui, com uma página de faz de conta, e entrega os casos do
// caixa, as fotos, as semanas e as fotos do mês do desenho, com as contas que ele mesmo fez. Só teste: o nome do arquivo fica fora do build.

export interface PrototipoDaFoto {
  hoje: string;
  casos: any[];
  fotos: any[];
  modelos: Record<string, { n: string; tipo: string; pontos: string[]; de: string }>;
  semanas: { c: [number, number][]; n: [number, number][] };
  cota: number;
  usadas: number;
  comum(c: any): number;
  doComum(c: any): string;
  porque(l: any): string;
  oQue(c: any): string;
  oQueMudou(f: any): string;
  /** As contas que a página deixa conferir de fora. */
  contas: {
    casos: { id: string; n: number; comum: number; foge: boolean; sit: string; falta: string[]; valor: number }[];
    fotos: [string, string, number][];
    acabam: string;
    semanas: [number[], number[], number, number];
  };
}

export function doPrototipoDaFoto(): PrototipoDaFoto {
  const html = readFileSync(join(__dirname, '../../../../mockups/regem-camera-e-foto.html'), 'utf8');
  const cru = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const marco = 'window.__prototipo = D.contas;';
  if (!cru.includes(marco)) throw new Error('o protótipo mudou: não achei a saída das contas');
  const script = cru.replace(
    marco,
    () =>
      `${marco} window.__st = { hoje: HOJE, casos: CASOS, fotos: FOTOS, modelos: MOD, semanas: SEMANAS, cota: COTA, usadas: USADAS, comum: comum, doComum: doComum, porque: porque, oQue: oQue, oQueMudou: oQueMudou };`,
  );
  const elemento = (): any => {
    const e: any = {
      innerHTML: '', textContent: '', value: '', hidden: false, dataset: {}, style: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      addEventListener() {}, setAttribute() {}, getAttribute: () => '', querySelector: () => null, querySelectorAll: () => [], closest: () => null, focus() {}, appendChild() {},
    };
    e.previousElementSibling = { hidden: false };
    return e;
  };
  const padrao = [...html.matchAll(/<button[^>]*data-padrao[^>]*>/g)].map((m) => ({
    dataset: { grupo: /data-grupo="([^"]+)"/.exec(m[0])?.[1], valor: /data-valor="([^"]+)"/.exec(m[0])?.[1] },
  }));
  const porId = new Map<string, any>();
  const document = {
    getElementById: (id: string) => porId.get(id) ?? porId.set(id, elemento()).get(id),
    querySelectorAll: (s: string) => (s === '[data-padrao]' ? padrao : []),
    querySelector: () => elemento(),
    addEventListener() {},
    body: elemento(),
    documentElement: elemento(),
    createElement: () => elemento(),
  };
  const window: any = { addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {} };
  runInNewContext(script, { window, document, location: { hash: '' }, history: {}, setTimeout: () => 0, clearTimeout() {}, console });
  return { ...window.__st, contas: JSON.parse(JSON.stringify(window.__prototipo)) };
}

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
/** Uma linha do desenho (hora, pedido, valor, explicação) no formato do caso gravado. */
export function daLinhaDoDesenho(c: any, x: any): LinhaDoCaso {
  const e = x[3];
  let explica: Explicacao | null = null;
  let dita: Dita | null = null;
  if (e?.igual) explica = { por: 'refeito', numero: e.igual, minutos: minutos(e.h) - minutos(x[0]) };
  if (e?.mesa) explica = { por: 'outra', mesa: String(e.mesa), numero: null };
  if (e?.queixa) explica = { por: 'queixa', hora: e.queixa };
  if (e?.parou) explica = { por: 'impressora', de: e.parou[0], ate: e.parou[1] };
  if (e?.voce) dita = { motivo: 'outro', texto: e.voce, em: `${e.em}T${e.h}:00-03:00` };
  return { id: `${c.id}-${x[0]}`, oque: c.t === 'sangria' ? 'sangria' : 'venda', em: `${c.d}T${x[0]}:00-03:00`, hora: x[0], numero: x[1] || null, nome: null, centavos: x[2], explica, dita };
}
