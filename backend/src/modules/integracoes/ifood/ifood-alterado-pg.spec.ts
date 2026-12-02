import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { IfoodService } from './ifood.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO ALTERADO PELO iFOOD (OPA, INT-R1-08) e a MUDANÇA DE ENDEREÇO (DAR, INT-R1-21), contra o Postgres real: viram o
// caso "Mudança no pedido" na central (o mesmo caminho do cancelamento parcial da 99). O OPA tem a forma real da produção
// (`changes[].changeType = DELETE_ITEMS`); o detalhe de agora vem do iFood de mentira, no formato de `pedido_externo.raw`.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ifood-alterado-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const PEDIDO = `ifood-${randomUUID()}`;
const item = (id: string, name: string, quantity: number) => ({ id, uniqueId: id, name, quantity, totalPrice: quantity * 10 });
const opa = (id = 'ev-1') => ({
  id,
  code: 'OPA',
  fullCode: 'ORDER_PATCHED',
  orderId: PEDIDO,
  metadata: { changes: [{ changeType: 'DELETE_ITEMS', items: [{}] }], total: { subtotal: 10 } },
});

descrever('pedido alterado e mudança de endereço do iFood (Postgres)', () => {
  let pool: Pool;
  let ifood: IfoodService;
  let loja: string;
  let pedidoId: string;
  const T = randomUUID();
  const avisos: any[] = [];
  let detalheDoIfood: any = null;
  const ig: any = { id: randomUUID(), tenantId: T, unidadeId: null, merchantId: 'm-1', config: {} };
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const casos = () => q(`select * from atendimento_chamado where tenant_id = $1 order by criado_em`, [T]);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    const db: any = drizzle(pool, { schema });
    ifood = new IfoodService(db, { emit: (ev: string, p: any) => avisos.push({ ev, p }) } as any);
    (ifood as any).pedido = async () => detalheDoIfood;
    await q(`insert into empresa (id, nome) values ($1, 'teste iFood pedido alterado')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [T]);
    ig.unidadeId = loja;
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['atendimento_chamado', 'pedido_externo', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });
  beforeEach(async () => {
    avisos.length = 0;
    await q(`delete from atendimento_chamado where tenant_id = $1`, [T]);
    await q(`delete from pedido_externo where tenant_id = $1`, [T]);
    [{ id: pedidoId }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, numero, cliente_nome, status, total, raw)
       values ($1,$2,'ifood',$3,77,'Cliente Teste','confirmado',40,$4::jsonb) returning id`,
      [T, loja, PEDIDO, JSON.stringify({ id: PEDIDO, items: [item('a', 'X-Burger', 2), item('b', 'Suco', 1), item('c', 'Batata', 1)] })],
    );
    detalheDoIfood = { id: PEDIDO, items: [item('a', 'X-Burger', 1), item('c', 'Batata', 1)], total: { subTotal: 20 } };
  });

  it('OPA: o caso "Mudança no pedido", urgente, com o que saiu — e o mesmo evento repetido não abre outro', async () => {
    expect(await ifood.registrarPedidoAlterado(ig, opa())).toEqual({ gravado: true, aberto: true });
    expect(await ifood.registrarPedidoAlterado(ig, opa('ev-1-repetido'))).toEqual({ gravado: true, aberto: false });
    const cs = await casos();
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ tipo: 'mudanca', canal: 'ifood', status: 'aberto', prioridade: 'urgente', pedido_id: pedidoId, pedido_numero: '77', unidade_id: loja });
    expect(cs[0].mensagem).toContain('Saiu: 1× X-Burger (ficam 1); 1× Suco.');
    expect(cs[0].mensagem).toContain('Subtotal no iFood agora: R$ 20,00.');
    expect(cs[0].detalhe.alteradoIfood).toMatchObject({ pedidoExterno: PEDIDO, tipos: ['DELETE_ITEMS'], subtotal: 20 });
    expect(avisos.map((a) => a.ev)).toEqual(['atendimento.novo']);
  });

  it('OPA tirando MAIS um item depois: caso novo com tudo o que saiu', async () => {
    await ifood.registrarPedidoAlterado(ig, opa());
    detalheDoIfood = { id: PEDIDO, items: [item('c', 'Batata', 1)] };
    expect(await ifood.registrarPedidoAlterado(ig, opa('ev-2'))).toEqual({ gravado: true, aberto: true });
    const cs = await casos();
    expect(cs).toHaveLength(2);
    expect(cs[1].mensagem).toContain('Saiu: 2× X-Burger; 1× Suco.');
  });

  it('OPA sem o detalhe do iFood ou com o pedido fora do Regem: gravado = false (o poller não confirma)', async () => {
    detalheDoIfood = null;
    expect(await ifood.registrarPedidoAlterado(ig, opa())).toEqual({ gravado: false, aberto: false });
    detalheDoIfood = { id: 'outro', items: [] };
    expect(await ifood.registrarPedidoAlterado(ig, { ...opa(), orderId: 'nao-existe' })).toEqual({ gravado: false, aberto: false });
    expect(await casos()).toHaveLength(0);
  });

  // INT-R2-04 (auditoria de Integrações, rodada 2; persiste na R3): o detalhe 200 SEM a lista de itens utilizável virava
  // "Saiu" para TODOS os itens do pedido — a equipe tirava do pacote o que o cliente ainda ia receber.
  describe('INT-R2-04 — o detalhe sem a lista de itens utilizável', () => {
    const doisGrupos = async () => {
      await q(`update pedido_externo set raw = $2::jsonb where id = $1`, [
        pedidoId,
        JSON.stringify({ id: PEDIDO, items: [item('a', 'X-Burger', 2), item('b', 'Suco', 1)] }),
      ]);
    };

    it('o cenário do auditor: detalhe 200 sem `items` → o caso diz "detalhe incompleto" e NÃO manda tirar nada', async () => {
      await doisGrupos();
      detalheDoIfood = { id: PEDIDO, total: { subTotal: 20 } };
      expect(await ifood.registrarPedidoAlterado(ig, opa())).toEqual({ gravado: true, aberto: true });
      const cs = await casos();
      expect(cs).toHaveLength(1);
      expect(cs[0].mensagem).not.toContain('Saiu:');
      expect(cs[0].mensagem).toContain('O Regem não conseguiu ler o que mudou: o detalhe de agora veio sem a lista de itens');
      expect(cs[0].mensagem).toContain('Gestor de Pedidos do iFood');
      expect(cs[0]).toMatchObject({ prioridade: 'urgente', pedido_id: pedidoId });
      expect(cs[0].detalhe.alteradoIfood).toMatchObject({ tirados: [], incompleto: 'o detalhe de agora veio sem a lista de itens' });
      // O mesmo evento repetido não abre outro caso.
      expect(await ifood.registrarPedidoAlterado(ig, opa())).toEqual({ gravado: true, aberto: false });
    });

    it('detalhe parcial (um item sem a quantidade), lista vazia ou item sem identificação: incompleto, nada de "Saiu"', async () => {
      await doisGrupos();
      const parciais = [
        { items: [item('a', 'X-Burger', 1), { id: 'b', uniqueId: 'b', name: 'Suco' }] },
        { items: [] },
        { items: [{ name: 'X-Burger', quantity: 1 }, item('b', 'Suco', 1)] },
        { items: 'não é lista' },
      ];
      for (const [i, det] of parciais.entries()) {
        detalheDoIfood = { id: PEDIDO, ...det };
        expect(await ifood.registrarPedidoAlterado(ig, opa(`ev-parcial-${i}`))).toEqual({ gravado: true, aberto: true });
      }
      const cs = await casos();
      expect(cs).toHaveLength(parciais.length);
      for (const c of cs) {
        expect(c.mensagem).not.toContain('Saiu:');
        expect(c.detalhe.alteradoIfood.tirados).toEqual([]);
      }
      expect(cs.map((c) => c.detalhe.alteradoIfood.incompleto)).toEqual([
        'o detalhe de agora veio com um item sem a quantidade',
        'o detalhe de agora veio com a lista de itens vazia',
        'o detalhe de agora veio com um item sem identificação',
        'o detalhe de agora veio sem a lista de itens',
      ]);
    });

    it('controle: com UM item realmente removido, o caso lista só ele (e a quantidade zero conta como tirado)', async () => {
      await doisGrupos();
      detalheDoIfood = { id: PEDIDO, items: [item('a', 'X-Burger', 2)] };
      expect(await ifood.registrarPedidoAlterado(ig, opa())).toEqual({ gravado: true, aberto: true });
      detalheDoIfood = { id: PEDIDO, items: [item('a', 'X-Burger', 2), item('b', 'Suco', 0)] };
      expect(await ifood.registrarPedidoAlterado(ig, opa('ev-zero'))).toEqual({ gravado: true, aberto: false }); // o mesmo que saiu: mesma chave
      const cs = await casos();
      expect(cs).toHaveLength(1);
      expect(cs[0].mensagem).toContain('Saiu: 1× Suco.');
      expect(cs[0].mensagem).not.toContain('X-Burger');
      expect(cs[0].detalhe.alteradoIfood).toMatchObject({ incompleto: null, tirados: [{ id: 'b', nome: 'Suco', quantidade: 1, pedido: 1 }] });
    });
  });

  it('DAR: caso urgente que manda responder no Gestor do iFood, sem o endereço; uma vez por evento', async () => {
    const dar = { id: 'ev-dar', code: 'DAR', orderId: PEDIDO, metadata: { address: { streetName: 'Rua Secreta', number: '10' } } };
    expect(await ifood.registrarPedidoDeEndereco(ig, dar)).toEqual({ gravado: true, aberto: true });
    expect(await ifood.registrarPedidoDeEndereco(ig, dar)).toEqual({ gravado: true, aberto: false });
    const cs = await casos();
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ tipo: 'mudanca', canal: 'ifood', prioridade: 'urgente', pedido_id: pedidoId });
    expect(cs[0].mensagem).toContain('mudar o endereço de entrega');
    expect(cs[0].mensagem).toContain('Gestor de Pedidos do iFood');
    // Só a forma do evento (os nomes dos campos), nunca o endereço.
    expect(JSON.stringify(cs[0].detalhe)).not.toContain('Rua Secreta');
    expect(cs[0].detalhe.enderecoIfood.forma.campos).toContain('address.streetName');
    expect(await ifood.registrarPedidoDeEndereco(ig, { ...dar, orderId: 'nao-existe' })).toEqual({ gravado: false, aberto: false });
  });
});
