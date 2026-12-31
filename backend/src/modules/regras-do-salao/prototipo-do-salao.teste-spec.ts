import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PROVA É O SCRIPT DO PROTÓTIPO (`mockups/regem-salao-e-treino.html`): ele roda aqui, com uma página de faz de conta, e entrega as placas, as
// pessoas, a noite e as cobranças do desenho, com as contas que ele mesmo fez. Só teste: o nome do arquivo fica fora do build.

export interface PrototipoDoSalao {
  hoje: string;
  placas: { p: string; loja: 'c' | 'n'; id: string; nome: string; foto: string; mudou?: string; velha?: 1; por?: string }[];
  /** O que o desenho diz de cada placa: o nome, onde fica e as duas linhas da arte. */
  textos: Record<string, { nome: string; onde: string }>;
  fotoP: (id: string) => [string, string];
  gente: { id: string; nome: string; faz: string; feito: string; loja: 'c' | 'n' }[];
  noite: { dia: string; abre: number; fecha: number; toca: [number, number]; couvert: number; turnos: { de: number; ate: number; quem: string[] }[] };
  faixaH: string;
  cobrancas: { id: string; nome: string; loja: 'c' | 'n'; q: string; n: number; v: number; de?: number; sit: string }[];
  balcao: number[];
  semShow: number[];
  lata: { porta: number; conta: number; n: number };
  /** As aulas de 2 minutos: `quem` é [pessoa, dia do turno, hora em que começa, quando fez]; em `perg`, a pergunta e depois a resposta certa. */
  aulas: { id: string; nome: string; de: string; versao: string; loja: 'c' | 'n'; por: string; passos: string[]; perg: string[]; quem: [string, string, number, string][]; mandada: string }[];
  /** As contas que a página deixa conferir de fora. */
  contas: { placas: [string, string][]; buraco: number[]; troca: [string, string]; depois: number[]; curso: [string, string, string][]; cob: [string, number, number][]; aMais: number; contas: number; aulas: [string, string, number, number][]; chega: string[][] };
}

export function doPrototipoDoSalao(): PrototipoDoSalao {
  const html = readFileSync(join(__dirname, '../../../../mockups/regem-salao-e-treino.html'), 'utf8');
  const cru = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const marco = 'window.__prototipo = D.contas;';
  if (!cru.includes(marco)) throw new Error('o protótipo mudou: não achei a saída das contas');
  const script = cru.replace(
    marco,
    () =>
      `${marco} window.__st = { HOJE: HOJE, PLACAS: PLACAS, PLACA: PLACA, fotoP: fotoP, GENTE: GENTE, NOITE: NOITE, faixaH: faixaH(buraco(NOITE.turnos)), COB: COB, BALCAO: BALCAO, SEMSHOW: SEMSHOW, LATA: LATA, AULAS: AULAS };`,
  );
  const elemento = (): any => {
    const e: any = {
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
      focus() {},
      appendChild() {},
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
  const s = window.__st;
  // Copiado para fora da caixa do script: os objetos de lá não são iguais aos daqui para o `toEqual`.
  const copia = (x: unknown) => JSON.parse(JSON.stringify(x));
  return {
    hoje: s.HOJE,
    placas: copia(s.PLACAS),
    textos: copia(s.PLACA),
    fotoP: (id) => copia(s.fotoP(s.PLACAS.find((x: any) => x.id === id))),
    gente: copia(s.GENTE),
    noite: copia(s.NOITE),
    faixaH: String(s.faixaH),
    cobrancas: copia(s.COB),
    balcao: copia(s.BALCAO),
    semShow: copia(s.SEMSHOW),
    lata: copia(s.LATA),
    aulas: copia(s.AULAS),
    contas: copia(window.__prototipo),
  };
}
