import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoAparelhoController } from './producao-aparelho.controller';
import { ProducaoPedidoController } from './producao-pedido.controller';
import { ProducaoPedidoService } from './producao-pedido.service';
import { lerLadoDoToque } from './revisao-do-cartao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DE QUE LADO DA TELA DIVIDIDA O PEDIDO SAIU (dono, 23/12/2026). Com a tela do KDS dividida em pares e ímpares, cada metade é
// uma bancada, e a câmera do Farol filma uma delas ("a bancada que esta com a camera vai ficar com os pedidos impares"). A
// divisão mora só na tela: quem toca em "Pronto" manda junto o lado, e ele fica na passagem do cartão (`estacoes`, mig 334) —
// a que o Farol lê em `GET /integracao/producao`. O lado não decide nada no KDS.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-lado-da-tela-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

describe('o `lado` do toque (sem banco)', () => {
  it('par ou ímpar; ausente ou nulo = a tela inteira (ou a tela antiga); qualquer outro valor é 400', () => {
    expect([lerLadoDoToque({ lado: 'par' }), lerLadoDoToque({ lado: 'impar' })]).toEqual(['par', 'impar']);
    for (const dto of [undefined, null, {}, 'par', { de: 'recebido' }, { lado: null }, { lado: undefined }]) expect(lerLadoDoToque(dto)).toBeUndefined();
    for (const lado of ['', 'ímpar', 'PAR', 'esquerda', 1, true, ['par'], { par: true }]) {
      expect(() => lerLadoDoToque({ lado })).toThrow(expect.objectContaining({ status: 400 }));
    }
  });
});

descrever('KDS — o lado da tela dividida na passagem do cartão (Postgres)', () => {
  let pool: Pool;
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const U = randomUUID();
  const [CHAPA, MONT, DESP] = Array.from({ length: 3 }, () => randomUUID());
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  // As duas portas do mesmo toque: quem está logado (o corpo diz qual KDS) e o KDS físico pelo token (o KDS sai dele).
  const portas: Record<string, (kds: string, cartao: string, corpo: Record<string, unknown>) => Promise<any>> = {};

  let numero = 100;
  const cartao = async (kds: string, status = 'preparo') =>
    (
      await q(
        `insert into producao_pedido (tenant_id, unidade_id, destino_tipo, origem, numero, status, destino_equipamento_id)
         values ($1, $2, 'kds', 'balcao', $3, $4, $5) returning id`,
        [T, U, ++numero, status, kds],
      )
    )[0].id as string;
  const ler = async (id: string) =>
    (await q(`select status, destino_equipamento_id as kds, estacoes, pronto_em from producao_pedido where id = $1`, [id]))[0];

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true'; // o banco do CI é o de uma loja
    pool = new Pool({ connectionString: URL_PG });
    const db = drizzle(pool, { schema }) as any;
    const svc = new ProducaoPedidoService(db, { registrar: async () => undefined } as any, { emit: () => true } as any);
    const comLogin = new ProducaoPedidoController(svc);
    const peloAparelho = new (ProducaoAparelhoController as any)(svc, {}) as ProducaoAparelhoController;
    const pessoa: any = { tenantId: T, colaboradorId: randomUUID(), categoria: 'execucao' };
    portas['com login'] = async (kds, id, corpo) => comLogin.avancar(pessoa, id, { equipamentoId: kds, ...corpo });
    portas['pelo aparelho'] = async (kds, id, corpo) =>
      peloAparelho.avancar({ tenantId: T, unidadeId: U, equipamentoId: kds, nome: 'KDS' }, id, corpo);

    await q(`insert into empresa (id, nome) values ($1, 'kds lado da tela')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja')`, [U, T]);
    for (const [id, nome, proximo] of [
      [DESP, 'Despacho', null],
      [MONT, 'Montagem', DESP],
      [CHAPA, 'Chapa', MONT],
    ] as const) {
      await q(
        `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, proximo_kds_id)
         values ($1, $2, $3, $4, $5, 'kds', true, 'producao', $6)`,
        [id, T, U, nome, `tok-${id}`, proximo],
      );
    }
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    await q(`update equipamento set proximo_kds_id = null where tenant_id = $1`, [T]).catch(() => undefined);
    for (const t of ['impressao_job', 'producao_pedido', 'equipamento', 'unidade']) {
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    }
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it.each(['com login', 'pelo aparelho'])('%s: cada "Pronto" guarda o lado em que o cartão estava NAQUELA tela', async (porta) => {
    const tocar = portas[porta];
    const id = await cartao(CHAPA);
    await tocar(CHAPA, id, { de: 'preparo', lado: 'par' });
    expect(await ler(id)).toMatchObject({ status: 'recebido', kds: MONT, estacoes: [{ kds: CHAPA, pronto: expect.any(String), lado: 'par' }] });
    // "Iniciar" não é o "Pronto": nada a guardar.
    await tocar(MONT, id, { de: 'recebido', lado: 'impar' });
    expect((await ler(id)).estacoes).toHaveLength(1);
    await tocar(MONT, id, { de: 'preparo', lado: 'impar' });
    expect(await ler(id)).toMatchObject({
      status: 'recebido', kds: DESP,
      estacoes: [{ kds: CHAPA, lado: 'par' }, { kds: MONT, pronto: expect.any(String), lado: 'impar' }],
    });
    // O último KDS do caminho não vira passagem: a hora dele é o `pronto_em`.
    await tocar(DESP, id, { de: 'recebido', lado: 'par' });
    await tocar(DESP, id, { de: 'preparo', lado: 'par' });
    const fim = await ler(id);
    expect([fim.status, fim.pronto_em === null, fim.estacoes.length]).toEqual(['pronto', false, 2]);
  });

  it.each(['com login', 'pelo aparelho'])('%s: a tela inteira não manda o lado, e a passagem fica como sempre foi', async (porta) => {
    const id = await cartao(MONT);
    await portas[porta](MONT, id, { de: 'preparo' });
    const { estacoes } = await ler(id);
    expect(estacoes).toHaveLength(1);
    expect(Object.keys(estacoes[0]).sort()).toEqual(['kds', 'pronto']);
  });

  it.each(['com login', 'pelo aparelho'])('%s: lado que não existe é 400, e o cartão fica onde estava', async (porta) => {
    const id = await cartao(MONT);
    await expect(portas[porta](MONT, id, { de: 'preparo', lado: 'esquerda' })).rejects.toMatchObject({ status: 400 });
    expect(await ler(id)).toMatchObject({ status: 'preparo', kds: MONT, estacoes: [] });
  });
});
