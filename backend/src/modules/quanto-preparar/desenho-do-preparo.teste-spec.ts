import { diaDaSemana, somarDias } from '../perfil-cliente/calendario-regra';
import { contextoDe, type ContextoDaConta, type DiaDoItem, type LojaDoPreparo, type SerieDoItem } from './dias-parecidos';

// AS DUAS LOJAS DO PROTÓTIPO (`mockups/regem-quanto-preparar.html`), com os mesmos números inventados de lá: serve às specs da conta, para
// conferir que ela dá o que o dono aprovou no desenho. Tudo sai de uma semente fixa; nada aqui é de loja de verdade.

export const HOJE = '2027-06-11';
const INICIO = '2027-01-04';
const CURVA: Record<string, number> = { '21:40': 0.88, '22:20': 0.95 };
const SHOW = '2027-06-10';
type LojaId = 'c' | 'n';
type Item = { un: 'un' | 'kg'; nivel: Partial<Record<LojaId, number>>; ruido: number; passo: number; folga: number; base: number; cada: number; pronto: string; cresce?: number; desde?: string };
const ITENS: Record<string, Item> = {
  burger: { un: 'un', nivel: { c: 104, n: 74 }, ruido: 0.14, passo: 5, folga: 5, base: 20, cada: 0.45, pronto: '17:30' },
  batata: { un: 'kg', nivel: { c: 17, n: 16 }, ruido: 0.15, passo: 1, folga: 10, base: 15, cada: 2.5, pronto: '18:00' },
  molho: { un: 'kg', nivel: { c: 7, n: 5.6 }, ruido: 0.14, passo: 0.5, folga: 10, base: 20, cada: 3, pronto: '17:00' },
  cebola: { un: 'kg', nivel: { c: 4.2, n: 3 }, ruido: 0.15, passo: 0.5, folga: 10, base: 40, cada: 5, pronto: '17:30' },
  frango: { un: 'kg', nivel: { c: 3, n: 3.4 }, ruido: 0.16, passo: 0.5, folga: 5, base: 20, cada: 4, pronto: '17:00' },
  brownie: { un: 'un', nivel: { c: 15, n: 11 }, ruido: 0.15, passo: 4, folga: 5, base: 50, cada: 0.5, pronto: '17:30', cresce: 1.04 },
  costela: { un: 'kg', nivel: { c: 5.5 }, ruido: 0.15, passo: 0.5, folga: 5, base: 240, cada: 4, pronto: '18:00', desde: '2027-05-31' },
};
const PESO: Record<LojaId, number[]> = { c: [1.15, 0.6, 0.65, 0.8, 0.95, 1.35, 1.5], n: [1.25, 0.7, 0.7, 0.85, 0.95, 1.25, 1.3] };
const DATAS: Record<string, [string, number, number]> = {
  '2027-02-06': ['Carnaval', 0.7, 0.9], '2027-02-07': ['Carnaval', 0.7, 0.9], '2027-02-08': ['Carnaval', 0.7, 0.95], '2027-02-09': ['Carnaval', 0.7, 0.9],
  '2027-02-10': ['Carnaval', 0.8, 0.95], '2027-03-26': ['Sexta-feira Santa', 0.62, 0.72], '2027-03-28': ['Páscoa', 0.75, 0.85],
  '2027-04-21': ['Tiradentes', 1.3, 1.12], '2027-04-23': ['São Jorge', 1.12, 1.05], '2027-05-01': ['Dia do Trabalho', 0.88, 1.06],
  '2027-05-09': ['Dia das Mães', 1.42, 1.2], '2027-05-27': ['Corpus Christi', 1.26, 1.1], '2027-05-28': ['Emenda do feriado', 0.8, 0.94],
  '2027-06-12': ['Dia dos Namorados', 1, 1],
};
const CHUVA = ['2027-02-19', '2027-02-27', '2027-03-09', '2027-03-17', '2027-03-27', '2027-04-06', '2027-04-15', '2027-04-30', '2027-05-11', '2027-05-19', '2027-06-02', '2027-06-11'];
const ACABOU: Record<string, Record<string, string>> = { 'burger-c': { '2027-05-14': '21:40' }, 'batata-c': { '2027-06-10': '22:20' }, 'cebola-n': { '2027-05-21': '21:40' } };
const TEM: Record<string, number> = { 'burger-c': 12, 'burger-n': 8, 'cebola-c': 1, 'frango-c': 12, 'molho-n': 1.9 };
export const ABERTAS = ['batata-c', 'molho-c'];
export const EM_TESTE = ['cebola-n'];

/** O mesmo número sempre, entre -1 e 1, para cada texto. */
function acaso(texto: string): number {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 13;
  h = Math.imul(h, 1540483477) >>> 0;
  h ^= h >>> 15;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}
const arred = (it: Item, v: number) => (it.un === 'un' ? Math.round(v) : Math.round(v * 10) / 10);
const dias = (de: string, ate: string) => Math.round((Date.parse(ate) - Date.parse(de)) / 864e5);

function doDia(lj: LojaId, dia: string): number {
  let v = PESO[lj][diaDaSemana(dia)];
  if (DATAS[dia]) v *= DATAS[dia][lj === 'c' ? 1 : 2];
  if (CHUVA.includes(dia)) v *= lj === 'c' ? 0.88 : 1.1;
  if (dia === SHOW && lj === 'c') v *= 1.32;
  return v;
}
function saiu(k: string, lj: LojaId, dia: string): DiaDoItem {
  const it = ITENS[k];
  const cresce = it.cresce && lj === 'n' ? it.cresce ** Math.max(0, Math.floor(dias('2027-04-05', dia) / 7)) : 1;
  const pediram = arred(it, it.nivel[lj]! * doDia(lj, dia) * (1 + it.ruido * acaso(k + lj + dia)) * cresce);
  const hora = ACABOU[`${k}-${lj}`]?.[dia] ?? null;
  return hora ? { saiu: arred(it, pediram * CURVA[hora]), acabouAs: hora, parte: CURVA[hora] } : { saiu: pediram, acabouAs: null, parte: null };
}

export type DoDesenho = { id: string; loja: LojaId; item: Item; serie: SerieDoItem; contexto: ContextoDaConta; tem: number };

export function lojaDoDesenho(lj: LojaId): LojaDoPreparo {
  const pedidos = new Map<string, number>();
  for (let d = INICIO; d < HOJE; d = somarDias(d, 1)) pedidos.set(d, Math.round((lj === 'c' ? 140 : 110) * doDia(lj, d) * (1 + 0.1 * acaso(`ped${lj}${d}`))));
  const datas = new Map(Object.entries(DATAS).map(([d, [nome]]) => [d, [{ nome, familia: nome }]]));
  datas.set(SHOW, [{ nome: 'Show na praça', familia: 'show' }]);
  return { pedidos, primeiroDia: INICIO, fechados: new Set(), datas, chuva: new Set(CHUVA), marcas: [], comChuvaEDatas: true };
}

/** Os 13 itens das duas lojas, na ordem do desenho. */
export function itensDoDesenho(): DoDesenho[] {
  return (['c', 'n'] as const).flatMap((lj) => {
    const contexto = contextoDe(lojaDoDesenho(lj));
    return Object.entries(ITENS)
      .filter(([, it]) => it.nivel[lj])
      .map(([k, item]) => {
        const doItem = new Map<string, DiaDoItem>();
        const desde = item.desde ?? INICIO;
        for (let d = desde; d < HOJE; d = somarDias(d, 1)) doItem.set(d, saiu(k, lj, d));
        const id = `${k}-${lj}`;
        return { id, loja: lj, item, serie: { id, unidade: item.un, desde, dias: doItem }, contexto, tem: TEM[id] ?? 0 };
      });
  });
}

/** O que o protótipo mostra de cada item: a situação, quanto fazer, quanto deve sair, a hora e os dois erros. */
export const NUMEROS_DO_DESENHO: [string, string, number | null, number | null, string | null, number, number, number, number][] = [
  ['burger-c', 'abrir', 115, 120.42169319622482, '16:15', 60, 0.10078738059650691, 0.13568477915475055, 0.10829776974329801],
  ['batata-c', 'aberta', 24, 21.485953890219278, '16:45', 60, 0.09536797154357471, 0.14508840864440087, 0.1045456278476492],
  ['molho-c', 'aberta', 10, 8.637389303657793, '16:10', 60, 0.09573047353762407, 0.16821983273596172, 0.10362886589533864],
  ['cebola-c', 'abrir', 4.5, 4.910051180917501, '16:25', 60, 0.10488769034734945, 0.12379032258064517, 0.10534111561479048],
  ['frango-c', 'tem', 0, 3.781097807202893, null, 60, 0.1219577119933093, 0.152063312605992, 0.12709680479988464],
  ['brownie-c', 'abrir', 20, 17.740695872658122, '16:30', 60, 0.10442677321651658, 0.1473922902494331, 0.10876788077424213],
  ['costela-c', 'cedo', null, null, null, 0, 0, 0, 0],
  ['burger-n', 'abrir', 100, 100.34449100320434, '16:25', 60, 0.07318747492539818, 0.09707865168539326, 0.08203212077865603],
  ['batata-n', 'abrir', 25, 22.588277052008873, '16:40', 60, 0.07561389044306184, 0.11237818784988597, 0.07911740300492116],
  ['molho-n', 'abrir', 7, 7.92420014789253, '16:15', 60, 0.07380379565617401, 0.09384339509862527, 0.07735515302742195],
  ['cebola-n', 'mostra', 4.5, 3.832901158491496, '16:25', 60, 0.08349968719130714, 0.10771793448084403, 0.09174923242159766],
  ['frango-n', 'abrir', 5, 4.543495193492728, '16:20', 60, 0.0936167582149329, 0.12333497779970402, 0.09423281902255513],
  ['brownie-n', 'mostra', 20, 18.087848163667733, '16:30', 60, 0.14443607754846244, 0.09600997506234414, 0.11716689354801682],
];
