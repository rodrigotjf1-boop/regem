import { Pool } from 'pg';
import { CAMINHOS, percorrer, receberNaLoja, sobra, type Passagem } from './o-mesmo-pedido.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MESMO PEDIDO, COM A PEÇA DO PRODUTO TIRADO DE VENDA E SEM ELA — contra Postgres (TEST_PG_URL), com os serviços de verdade.
//
// O caminho da venda, da entrega e do sincronismo é usado pela loja todo dia, e quase nenhuma loja terá um produto tirado de venda. Aqui, sem
// nenhum, cada caminho é percorrido duas vezes, em duas empresas iguais: com a peça (`common/fora-de-venda.ts`) e com ela fora do lugar. A
// resposta, tudo o que ficou gravado, quem aponta para quem e o que saiu têm de ser os mesmos; e o que ela lê a mais fica escrito, caminho a
// caminho: leitura nova na hora da venda aparece aqui antes de aparecer na loja.

const mockPeca = { ligada: true };
/** Cada função da peça que vai ao banco, entra numa consulta ou decide algo, e o que ela devolve quando a peça não existe. */
jest.mock('../../common/fora-de-venda', () => {
  const peca = jest.requireActual('../../common/fora-de-venda');
  const { sql } = jest.requireActual('drizzle-orm');
  const nunca = () => sql`false`;
  const semEla: Record<string, (...a: any[]) => unknown> = {
    ehTrava: () => false,
    sqlTrava: nunca,
    sqlTravaNoProduto: nunca,
    sqlForaDeVenda: nunca,
    sqlForaDeVendaEmTodas: nunca,
    foraDeVendaAqui: async () => [],
    produtosForaDeVenda: async () => new Set(),
    opcoesDosForaDeVenda: async () => new Set(),
    ondeEstaTravado: async () => new Map(),
    travaValeAqui: () => false,
    exigirEmVenda: async () => undefined,
    exigirQueNaoEstejaTravado: async () => null,
    exigirLivreEmTodasAsLojas: async () => undefined,
  };
  return { ...peca, ...Object.fromEntries(Object.entries(semEla).map(([nome, f]) => [nome, (...a: any[]) => (mockPeca.ligada ? peca[nome] : f)(...a)])) };
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('o-mesmo-pedido-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(300_000);

/**
 * As idas ao banco que a peça acrescenta em cada caminho, com nenhum produto tirado de venda. Fora da lista = nenhuma. Quem chama a peça lê
 * mais três coisas, que não saem com ela: a loja da comanda, ao pôr e ao trocar um item de um pedido aceito; e, na troca, o que já estava nele.
 */
const A_MAIS: Record<string, [quantas: number, onde: string]> = {
  'a venda no balcão, e a repetição dela': [1, 'uma por venda; a repetição não lê'],
  'a venda no balcão que o cliente já pagou': [1, 'uma por venda'],
  'a comanda: três itens, um tirado, a conta fechada': [3, 'uma por item posto; tirar e fechar não leem'],
  'o delivery lançado à mão, do aceite à entrega': [1, 'ao lançar; aceitar, sair e entregar não leem'],
  'o pedido aceito que muda: põe um item, troca a quantidade de outro, tira um': [3, 'ao lançar, ao pôr e ao trocar; tirar não lê'],
  'o totem: a conferência, a venda paga e o pedido em dinheiro cobrado no balcão': [3, 'uma por conferência antes de cobrar (são duas) e uma no pedido em dinheiro; a venda paga não lê'],
  'o cardápio que o totem lê, da loja e da rede': [1, 'só o da rede, sem loja'],
  'o cardápio digital: a vitrine da loja, a da rede e o "Peça também"': [2, 'a vitrine da rede e o "Peça também"; a da loja não lê'],
  'o pedido feito no cardápio digital, até o aceite': [2, 'uma por pedido enviado (o recusado pelo esgotado também); o aceite não lê'],
  'o insumo que acaba e volta: a pausa automática põe e tira, é desligada e religada': [2, 'a venda do balcão no meio e o "permite negativo"; a conta da pausa não lê a mais'],
  'o cadastro: a lista, o produto, a pausa por canal, a edição, a cópia, o combo novo e o inativo de volta': [7, 'uma por operação; a lista não lê'],
};

/** O relógio parado: as memórias com prazo (o saldo, 30 s; os mais pedidos, 1 h) não vencem no meio de uma das passagens. */
const SO_O_RELOGIO: any[] = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'performance', 'hrtime'];

descrever('o mesmo pedido, com e sem a peça do produto tirado de venda (Postgres real)', () => {
  beforeAll(() => {
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: Date.now() });
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  for (const [onde, naLoja] of [['na nuvem', false], ['no servidor da loja', true]] as const)
    describe(onde, () => {
      let com: Record<string, Passagem>;
      let sem: Record<string, Passagem>;
      beforeAll(async () => {
        com = await percorrer(URL_PG!, naLoja);
        mockPeca.ligada = false;
        sem = await percorrer(URL_PG!, naLoja).finally(() => (mockPeca.ligada = true));
      });

      it.each(CAMINHOS.filter((c) => !naLoja || c.naLoja).map((c) => c.nome))('%s', (nome) => {
        const [a, b] = [com[nome], sem[nome]];
        expect(a.resposta).toEqual(b.resposta);
        expect(a.gravou).toEqual(b.gravou);
        expect(a.apagou).toEqual(b.apagou);
        expect(a.saiu).toEqual(b.saiu);
        expect(a.ligacoes).toBe(b.ligacoes);
        const aMais = a.consultas.length - b.consultas.length;
        expect({ aMais, quais: aMais === (A_MAIS[nome]?.[0] ?? 0) ? 'as escritas' : sobra(a.consultas, b.consultas) }).toEqual({ aMais: A_MAIS[nome]?.[0] ?? 0, quais: 'as escritas' });
      });

      it('a via do cliente da comanda segue a ordem em que os itens entraram', () => {
        const fechada = (com['a comanda: três itens, um tirado, a conta fechada'].resposta as any[])[3];
        expect(fechada.viaClienteItens.map((i: any) => i.descricao)).toEqual(['Lanche de teste', 'Monte o seu de teste']);
      });
    });

  it('o que a loja recebe da pausa comum segue a mesma regra das outras tabelas, em todo par de estados e de datas', async () => {
    const pool = new Pool({ connectionString: URL_PG, max: 1 });
    try {
      const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
      const comum = await receberNaLoja(q, 'uma_tabela_qualquer');
      expect(comum).toHaveLength(48);
      expect(await receberNaLoja(q, 'produto_pausa_estoque')).toEqual(comum);
    } finally {
      await pool.end();
    }
  });
});
