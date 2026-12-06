import { comanda, comandaItem, comandaItemComplemento } from '../../db/schema';
import { textoDasEscolhas } from '../../common/adicionais';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-34 (auditoria de Desempenho, rodada 2, 05/12/2026): a abertura da comanda (`getComanda`, a tela da comanda e o
// cupom) filtrava a lista INTEIRA de adicionais para cada item — 40 itens com 3 adicionais cada = 4.800 leituras de
// `comandaItemId` para 120 adicionais. Agora os adicionais são agrupados por item uma vez (120 leituras) e cada item usa o
// grupo dele, na ordem em que o banco devolveu. A prova alimenta o `getComanda` de verdade com as três listas que ele lê (o
// banco de mentira responde pela tabela; continuam 3 consultas), conta as leituras de `comandaItemId` por `Proxy` e confere a
// resposta JSON inteira contra a cópia literal do laço antigo.

const T = '00000000-0000-4000-8001-000000000001';
const COMANDA = '00000000-0000-4000-8002-000000000001';
const idItem = (n: number) => `00000000-0000-4000-8003-${String(n).padStart(12, '0')}`;
const idComp = (n: number) => `00000000-0000-4000-8004-${String(n).padStart(12, '0')}`;

/** A cópia literal do laço antigo (a régua da equivalência). */
function respostaAntiga(c: any, itens: any[], comps: any[]) {
  const itensCom = itens.map((i) => {
    const complementos = comps.filter((x) => x.comandaItemId === i.id);
    return {
      ...i,
      complementos,
      complementosTexto: textoDasEscolhas(complementos, i.descricao),
    };
  });
  return { ...c, itens: itensCom };
}

/** O banco de mentira: cada `select().from(tabela).where()` devolve a lista da tabela; conta as consultas. */
function bancoDeMentira(c: any, itens: any[], comps: any[]) {
  const consultas: string[] = [];
  const db = {
    select: () => ({
      from: (tabela: any) => ({
        where: async () => {
          if (tabela === comanda) return consultas.push('comanda'), [c];
          if (tabela === comandaItem) return consultas.push('comanda_item'), itens;
          if (tabela === comandaItemComplemento) return consultas.push('comanda_item_complemento'), comps;
          throw new Error('consulta inesperada no getComanda');
        },
      }),
    }),
  };
  return { db, consultas };
}

/** Os adicionais com um contador de leituras de `comandaItemId` (o `Proxy` em cada linha). */
function contados(comps: any[]) {
  const leituras = { n: 0, ligado: true };
  const lista = comps.map(
    (x) =>
      new Proxy(x, {
        get(alvo, chave, rec) {
          if (chave === 'comandaItemId' && leituras.ligado) leituras.n++;
          return Reflect.get(alvo, chave, rec);
        },
      }),
  );
  return { lista, leituras };
}

const NOMES = ['Bacon', 'Cheddar', 'Cebola', 'Ovo', 'Picles'];

/** A comanda com N itens e 3 adicionais por item, na ordem do cenário do auditor (os adicionais em sequência, por item). */
function cenario(nItens: number, intercalado = false) {
  const c = { id: COMANDA, tenantId: T, unidadeId: null, status: 'aberta', numero: 7 };
  const itens = Array.from({ length: nItens }, (_, k) => ({
    id: idItem(k + 1),
    tenantId: T,
    comandaId: COMANDA,
    descricao: `Lanche ${k + 1}`,
    quantidade: '1',
    precoUnitario: '20.00',
  }));
  const comps: any[] = [];
  let n = 0;
  const comp = (item: number, j: number) => ({
    id: idComp(++n),
    tenantId: T,
    comandaItemId: idItem(item),
    opcaoId: null,
    tipo: j === 2 ? 'remover' : 'adicionar',
    nome: NOMES[(item + j) % NOMES.length],
    precoDelta: j === 2 ? '0' : '3.50',
  });
  if (intercalado) for (let j = 0; j < 3; j++) for (let k = 1; k <= nItens; k++) comps.push(comp(k, j));
  else for (let k = 1; k <= nItens; k++) for (let j = 0; j < 3; j++) comps.push(comp(k, j));
  return { c, itens, comps };
}

async function abrir(c: any, itens: any[], comps: any[]) {
  const { db, consultas } = bancoDeMentira(c, itens, comps);
  const r = await (VendasService.prototype as any).getComanda.call({ db }, T, COMANDA, null);
  return { r, consultas };
}

describe('DES-R1-34 — a abertura da comanda agrupa os adicionais por item uma vez', () => {
  it.each([
    [12, 432, 36],
    [40, 4_800, 120],
    [100, 30_000, 300],
  ])('contagem: %i itens com 3 adicionais — %i leituras de comandaItemId no laço antigo → %i; continuam 3 consultas', async (nItens, antigas, novas) => {
    const { c, itens, comps } = cenario(nItens);
    // A régua: o laço antigo lê a chave de TODOS os adicionais para cada item.
    const regua = contados(comps);
    respostaAntiga(c, itens, regua.lista);
    expect(regua.leituras.n).toBe(antigas);

    const medida = contados(comps);
    const { consultas } = await abrir(c, itens, medida.lista);
    medida.leituras.ligado = false;
    expect(medida.leituras.n).toBe(novas);
    expect(consultas).toEqual(['comanda', 'comanda_item', 'comanda_item_complemento']);
  });

  it('equivalência: a mesma resposta JSON, item a item, em 12, 40 e 100 itens (adicionais em sequência e intercalados)', async () => {
    for (const nItens of [12, 40, 100])
      for (const intercalado of [false, true]) {
        const { c, itens, comps } = cenario(nItens, intercalado);
        const { r } = await abrir(c, itens, comps);
        expect(JSON.stringify(r)).toBe(JSON.stringify(respostaAntiga(c, itens, comps)));
      }
  });

  it('equivalência nos casos de borda: item sem adicional, repetição, descrição que já traz as escolhas, adicional sem item e comanda vazia', async () => {
    const c = { id: COMANDA, tenantId: T, unidadeId: null, status: 'aberta' };
    const itens = [
      { id: idItem(1), comandaId: COMANDA, descricao: 'X-Burger (2x Bacon, Sem cebola)', quantidade: '1' }, // o nosso cardápio: texto nulo
      { id: idItem(2), comandaId: COMANDA, descricao: 'Refrigerante', quantidade: '2' }, // sem adicional
      { id: idItem(3), comandaId: COMANDA, descricao: 'X-Salada', quantidade: '1' }, // repetição: 3x Bacon
      { id: idItem(4), comandaId: COMANDA, descricao: null, quantidade: '1' },
    ];
    const comps = [
      { id: idComp(1), comandaItemId: idItem(3), tipo: 'adicionar', nome: 'Bacon', precoDelta: '3.00' },
      { id: idComp(2), comandaItemId: idItem(1), tipo: 'adicionar', nome: 'Bacon', precoDelta: '3.00' },
      { id: idComp(3), comandaItemId: idItem(3), tipo: 'adicionar', nome: 'Bacon', precoDelta: '3.00' },
      { id: idComp(4), comandaItemId: idItem(1), tipo: 'adicionar', nome: 'Bacon', precoDelta: '3.00' },
      { id: idComp(5), comandaItemId: idItem(9), tipo: 'adicionar', nome: 'Órfão', precoDelta: '1.00' }, // sem item: ninguém mostra
      { id: idComp(6), comandaItemId: idItem(1), tipo: 'adicionar', nome: 'Sem cebola', precoDelta: '0' }, // a informativa do cardápio
      { id: idComp(7), comandaItemId: idItem(3), tipo: 'adicionar', nome: 'Bacon', precoDelta: '3.00' },
      { id: idComp(8), comandaItemId: idItem(4), tipo: 'remover', nome: 'Tomate', precoDelta: '0' },
    ];
    const { r } = await abrir(c, itens, comps);
    expect(JSON.stringify(r)).toBe(JSON.stringify(respostaAntiga(c, itens, comps)));
    expect(r.itens.map((i: any) => [i.complementos.map((x: any) => x.id), i.complementosTexto])).toEqual([
      [[idComp(2), idComp(4), idComp(6)], null],
      [[], null],
      [[idComp(1), idComp(3), idComp(7)], '+ 3x Bacon'],
      [[idComp(8)], 'sem Tomate'],
    ]);
    // Cada item recebe um grupo próprio (nada compartilhado entre dois itens).
    expect(r.itens[1].complementos).not.toBe(r.itens[0].complementos);

    // A comanda sem itens: nenhuma leitura de adicionais (2 consultas, como antes) e a lista vazia.
    const vazia = bancoDeMentira(c, [], []);
    const r2 = await (VendasService.prototype as any).getComanda.call({ db: vazia.db }, T, COMANDA, null);
    expect(vazia.consultas).toEqual(['comanda', 'comanda_item']);
    expect(JSON.stringify(r2)).toBe(JSON.stringify(respostaAntiga(c, [], [])));
  });
});
