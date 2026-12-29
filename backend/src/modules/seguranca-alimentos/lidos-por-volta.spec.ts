import { ESPERA_DA_FALHA_MS, LidosPorVolta, type ALer } from './lidos-por-volta';

// O QUE A VOLTA DOS AVISOS JÁ LEU: relê o que mudou ou envelheceu, com teto por volta, e ninguém fica para trás.

const MINUTO = 60_000;
const VALE = 5 * MINUTO;

function bancada(porVolta = 10) {
  const memoria = new LidosPorVolta<string>({ valeMs: VALE, porVolta });
  const lidas: string[] = [];
  const falhas: string[] = [];
  const caem = new Set<string>();
  let noMeio: ((chave: string) => void) | null = null;
  const volta = (itens: (string | ALer)[], minuto: number, todas = true) =>
    memoria.volta({
      itens: itens.map((i) => (typeof i === 'string' ? { chave: i, marca: 'm' } : i)), agora: minuto * MINUTO, todas,
      ler: async (chave) => {
        lidas.push(chave);
        noMeio?.(chave);
        if (caem.has(chave)) throw new Error('o banco caiu');
        return `${chave}@${minuto}`;
      },
      falhou: (chave) => falhas.push(chave),
    });
  /** O que foi lido desde a última pergunta. */
  const leu = (): string[] => lidas.splice(0);
  return { memoria, volta, leu, falhas, caem, aoLer: (fn: typeof noMeio) => (noMeio = fn) };
}
const dados = (r: { lidos: Map<string, string> }): string[] => [...r.lidos.values()];

it('lê uma vez e guarda; relê quando a marca muda ou o tempo passa', async () => {
  const b = bancada();
  expect(dados(await b.volta(['a', 'b'], 0))).toEqual(['a@0', 'b@0']);
  expect(dados(await b.volta(['a', 'b'], 4))).toEqual(['a@0', 'b@0']);
  expect(b.leu()).toEqual(['a', 'b']);
  expect(dados(await b.volta([{ chave: 'a', marca: 'outra' }, 'b'], 4))).toEqual(['a@4', 'b@0']);
  expect(dados(await b.volta([{ chave: 'a', marca: 'outra' }, 'b'], 5))).toEqual(['a@4', 'b@5']);
  expect(b.leu()).toEqual(['a', 'b']);
});

it('o tempo pode ser menor para uma só', async () => {
  const b = bancada();
  const rapida = { chave: 'a', marca: 'm', valeMs: 2 * MINUTO };
  await b.volta([rapida, 'b'], 0);
  b.leu();
  await b.volta([rapida, 'b'], 2);
  expect(b.leu()).toEqual(['a']);
});

it('o teto da volta: as outras saem como não lidas e vão primeiro na seguinte', async () => {
  const b = bancada(2);
  expect((await b.volta(['a', 'b', 'c', 'd', 'e'], 0)).naoLidos).toEqual(['c', 'd', 'e']);
  expect((await b.volta(['a', 'b', 'c', 'd', 'e'], 1)).naoLidos).toEqual(['e']);
  expect((await b.volta(['a', 'b', 'c', 'd', 'e'], 2)).naoLidos).toEqual([]);
  expect(b.leu()).toEqual(['a', 'b', 'c', 'd', 'e']);
});

it('a que muda toda hora não segura as outras', async () => {
  const b = bancada(1);
  for (let n = 0; n < 4; n++) await b.volta([{ chave: 'agitada', marca: String(n) }, 'quieta'], n);
  expect(b.leu()).toEqual(['agitada', 'quieta', 'agitada', 'agitada']);
});

it('a que falha espera dez minutos, sem segurar ninguém, e volta como não lida', async () => {
  const b = bancada(1);
  b.caem.add('ruim');
  expect(await b.volta(['ruim', 'boa'], 0)).toEqual({ lidos: new Map(), naoLidos: ['ruim', 'boa'] });
  expect((await b.volta(['ruim', 'boa'], 1)).naoLidos).toEqual(['ruim']);
  const minutos = ESPERA_DA_FALHA_MS / MINUTO;
  await b.volta(['ruim'], minutos - 1, false);
  expect(b.leu()).toEqual(['ruim', 'boa']);
  b.caem.clear();
  expect(dados(await b.volta(['ruim'], minutos, false))).toEqual([`ruim@${minutos}`]);
  expect(b.falhas).toEqual(['ruim']);
});

it('a que já tinha sido lida e falhou ao reler não devolve o que envelheceu', async () => {
  const b = bancada();
  await b.volta(['a'], 0);
  b.caem.add('a');
  expect((await b.volta(['a'], 6)).naoLidos).toEqual(['a']);
});

it('a esquecida é lida na volta seguinte; se mudou enquanto era lida, o que se leu não vale', async () => {
  const b = bancada();
  await b.volta(['a'], 0);
  b.memoria.esquecer('a');
  expect(dados(await b.volta(['a'], 1))).toEqual(['a@1']);
  b.memoria.esquecer('a');
  b.aoLer((chave) => b.memoria.esquecer(chave));
  expect((await b.volta(['a'], 2)).naoLidos).toEqual(['a']);
  b.aoLer(null);
  expect(dados(await b.volta(['a'], 3))).toEqual(['a@3']);
});

it('a que saiu da lista sai da memória; a volta de uma empresa só não apaga a das outras', async () => {
  const b = bancada();
  await b.volta(['a', 'b'], 0);
  await b.volta(['a'], 1, false);
  b.leu();
  await b.volta(['a', 'b'], 1);
  expect(b.leu()).toEqual([]);
  await b.volta(['a'], 2);
  await b.volta(['a', 'b'], 2);
  expect(b.leu()).toEqual(['b']);
});
