import { respostaDele } from './compras-para-avisar';
import type { Resposta } from './envio/envio.banco';
import { MemoriaPorEmpresa } from './memoria-por-empresa';

// O QUE AS COMPRAS TÊM A AVISAR, a parte sem banco: o que se guarda do que já se leu, e onde acaba uma resposta do fornecedor. A leitura contra o
// banco está em `mister/mister-avisos-compras-pg.spec.ts`. O instante é sempre dito: nada depende do dia de hoje.

const MINUTO = 60_000;
const INICIO = Date.parse('2027-01-12T13:00:00.000Z');
const aos = (minutos: number): Date => new Date(INICIO + minutos * MINUTO);

describe('a memória do que se leu de cada empresa', () => {
  /** Uma memória de 10 minutos, com o que se leu e o que falhou. */
  function olhando() {
    const memoria = new MemoriaPorEmpresa<string>(10 * MINUTO);
    const lidas: string[] = [];
    const caiu = new Set<string>();
    const falhas: unknown[] = [];
    let vez = 0;
    const olhar = async (minuto: number, marcas: Record<string, string>, todas = true) => {
      lidas.length = 0;
      const r = await memoria.ler(new Map(Object.entries(marcas)), {
        agora: aos(minuto), todas, falhou: (e) => void falhas.push(e),
        ler: async (t) => {
          lidas.push(t);
          if (caiu.has(t)) throw new Error(`caiu ${t}`);
          return `${t} na leitura ${++vez}`;
        },
      });
      return { leu: [...lidas], tem: Object.fromEntries(r.lidas), naoLidas: r.naoLidas };
    };
    return { olhar, caiu, falhas };
  }

  it('relê quando a marca muda e quando a leitura vence; no meio, responde de memória', async () => {
    const { olhar } = olhando();
    expect(await olhar(0, { a: '1', b: '1' })).toEqual({ leu: ['a', 'b'], tem: { a: 'a na leitura 1', b: 'b na leitura 2' }, naoLidas: [] });
    expect(await olhar(9, { a: '1', b: '1' })).toEqual({ leu: [], tem: { a: 'a na leitura 1', b: 'b na leitura 2' }, naoLidas: [] });
    expect(await olhar(9, { a: '2', b: '1' })).toEqual({ leu: ['a'], tem: { a: 'a na leitura 3', b: 'b na leitura 2' }, naoLidas: [] });
    expect((await olhar(10, { a: '2', b: '1' })).leu).toEqual(['b']);
    // O relógio do servidor foi corrigido para trás: o que se leu "no futuro" não vale para sempre.
    expect((await olhar(-5, { a: '2', b: '1' })).leu).toEqual(['a', 'b']);
  });

  it('a que falha não derruba as outras, não vira "nada a dizer" e espera a validade para tentar de novo', async () => {
    const { olhar, caiu, falhas } = olhando();
    caiu.add('a');
    expect(await olhar(0, { a: '1', b: '1' })).toEqual({ leu: ['a', 'b'], tem: { b: 'b na leitura 1' }, naoLidas: ['a'] });
    expect(falhas).toEqual([new Error('caiu a')]);
    caiu.clear();
    expect(await olhar(1, { a: '1', b: '1' })).toEqual({ leu: [], tem: { b: 'b na leitura 1' }, naoLidas: ['a'] });
    expect((await olhar(10, { a: '1', b: '1' })).naoLidas).toEqual([]);
    // Algo mudou nela: tenta na hora.
    caiu.add('a');
    await olhar(20, { a: '2', b: '1' });
    caiu.clear();
    expect((await olhar(21, { a: '3', b: '1' })).leu).toEqual(['a']);
  });

  it('no máximo 40 por volta, a que espera há mais tempo na frente: as que não couberam voltam como não lidas', async () => {
    const { olhar } = olhando();
    const muitas = Object.fromEntries(Array.from({ length: 95 }, (_, i) => [`e${i}`, '1']));
    const [primeira, segunda, terceira] = [await olhar(0, muitas), await olhar(1, muitas), await olhar(2, muitas)];
    expect([primeira, segunda, terceira].map((v) => [v.leu.length, v.naoLidas.length])).toEqual([[40, 55], [40, 15], [15, 0]]);
    expect(new Set([...primeira.leu, ...segunda.leu, ...terceira.leu]).size).toBe(95);
    // Venceram todas: relê aos poucos, e as outras respondem com o que já se sabia.
    const vencida = await olhar(30, muitas);
    expect([vencida.leu, vencida.naoLidas, Object.keys(vencida.tem).length]).toEqual([primeira.leu, [], 95]);
  });

  it('quem não está mais na volta de todas sai da memória; a volta de uma empresa só não tira as outras', async () => {
    const { olhar } = olhando();
    await olhar(0, { a: '1', b: '1' });
    expect((await olhar(1, { a: '1' }, false)).leu).toEqual([]);
    expect((await olhar(2, { a: '1', b: '1' })).leu).toEqual([]);
    await olhar(3, { a: '1' });
    expect((await olhar(4, { a: '1', b: '1' })).leu).toEqual(['b']);
  });
});

describe('a resposta do fornecedor', () => {
  let n = 0;
  const escreveu = (minuto: number, texto: string, quem: string | null = null): Resposta => ({ id: `r${++n}`, em: aos(minuto).toISOString(), texto, quem }) as Resposta;

  it('chega aos pedaços: é uma só enquanto ele não passa meia hora calado', () => {
    const conversa = [escreveu(0, 'Oi'), escreveu(1, 'Confirmado'), escreveu(31, 'Só a cerveja vai amanhã')];
    expect(respostaDele(conversa, aos(40))).toEqual({ em: aos(0).toISOString(), ultimaEm: aos(31).toISOString(), texto: 'Oi\nConfirmado\nSó a cerveja vai amanhã', parou: true });
    // Fora de ordem no banco, na ordem na tela.
    expect(respostaDele([conversa[2], conversa[0], conversa[1]], aos(40))?.texto).toBe('Oi\nConfirmado\nSó a cerveja vai amanhã');
    const depois = [...conversa, escreveu(62, 'Desculpe, vai tudo hoje')];
    expect(respostaDele(depois, aos(70))).toMatchObject({ em: aos(62).toISOString(), texto: 'Desculpe, vai tudo hoje' });
  });

  it('só conta depois de dois minutos sem ele escrever', () => {
    const conversa = [escreveu(0, 'Oi'), escreveu(3, 'Confirmado')];
    expect([4, 4.99, 5].map((m) => respostaDele(conversa, aos(m))?.parou)).toEqual([false, false, true]);
  });

  it('a que uma pessoa da loja anotou não é notícia para ninguém', () => {
    expect(respostaDele([], aos(9))).toBeNull();
    expect(respostaDele([escreveu(0, 'Ligou e confirmou', 'Renata')], aos(9))).toBeNull();
    expect(respostaDele([escreveu(0, 'Confirmado'), escreveu(5, 'Ligou de novo', 'Renata')], aos(9))).toMatchObject({ em: aos(0).toISOString(), texto: 'Confirmado' });
  });
});
