import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FidelidadeService } from './fidelidade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FIDELIDADE NA TERCEIRA NOITE DA LOJA-PILOTO (23/12/2026), contra o Postgres e com o serviço de verdade:
//  1. ERR-1915: o pedido barrado pelo intervalo por causa de um pedido que CAIU ganha o ponto depois (o cliente do Pix que não pagou, refez em
//     4 minutos e pagou ficou sem ponto nenhum: o primeiro pontuou, venceu e o ponto foi estornado; o segundo ouviu "aguarde 3 h");
//  2. ERR-1916: o telefone digitado com o +55 pontua na conta do cadastro (antes, noutra que ninguém lia), e o prêmio é achado com ele;
//  3. ERR-1914: "cadê os meus pontos?": os pedidos que ficaram fora da conta, contados pelo motivo, e a regra em uma frase.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pontos-da-terceira-noite-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

type Loja = { t: string; plano: string; combo: string; coca: string };

descrever('fidelidade — a noite de 23/12/2026 (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db: any = drizzle(pool, { schema });
  const svc = new FidelidadeService(db);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edge = process.env.EDGE_MODE;

  beforeAll(() => {
    delete process.env.EDGE_MODE;
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (edge !== undefined) process.env.EDGE_MODE = edge;
    else delete process.env.EDGE_MODE;
    if (empresas.length) {
      for (const t of ['fidelidade_resgate', 'fidelidade_ponto', 'fidelidade_ajuste', 'fidelidade_cliente', 'fidelidade_plano', 'pedido_externo', 'cliente', 'produto', 'categoria_produto', 'cardapio_config'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** A loja com a fidelidade ligada (3 h entre pedidos) e o cartão que conta o pedido com combo, começado há 30 dias. */
  async function loja(nome: string, meta = 10): Promise<Loja> {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste fidelidade — ${nome}`]))[0].id as string;
    empresas.push(t);
    const categoria = async (n: string) => (await q(`insert into categoria_produto (tenant_id, nome) values ($1, $2) returning id`, [t, n]))[0].id as string;
    const produto = async (n: string, c: string) => (await q(`insert into produto (tenant_id, nome, categoria_id) values ($1, $2, $3) returning id`, [t, n, c]))[0].id as string;
    const combos = await categoria('Combos');
    const combo = await produto('Combo da casa', combos);
    const coca = await produto('Coca lata', await categoria('Bebidas'));
    await q(`insert into cardapio_config (tenant_id, token, ativo, fidelidade_ativa, fidelidade_intervalo_horas) values ($1, $2, true, true, 3)`, [t, `fid-${t}`]);
    const plano = (
      await q(
        `insert into fidelidade_plano (tenant_id, nome, qualificador_tipo, qualificador_ids, pontos_meta, recompensa_tipo, recompensa_valor, criado_em)
         values ($1, 'Cartão do combo', 'categoria', $2::jsonb, $3, 'valor_fixo', 5, now() - interval '30 days') returning id`,
        [t, JSON.stringify([combos]), meta],
      )
    )[0].id as string;
    return { t, plano, combo, coca };
  }

  const cadastro = async (l: Loja, tel: string) => (await q(`insert into cliente (tenant_id, nome, telefone) values ($1, 'Lia', $2) returning id`, [l.t, tel]))[0].id as string;

  /** Um pedido do cliente, feito há `min` minutos (0 = agora). `pix`: ainda espera o pagamento online. */
  async function pedido(l: Loja, clienteId: string | null, tel: string, o: { min?: number; canal?: string; status?: string; produto?: string; pix?: boolean } = {}) {
    const itens = JSON.stringify([{ produtoId: o.produto ?? l.combo, nome: 'item', quantidade: 1 }]);
    return (
      await q(
        `insert into pedido_externo (tenant_id, canal, status, tipo, itens, total, cliente_nome, cliente_telefone, cliente_id, criado_em, pago, status_pagamento)
         values ($1, $2, $3, 'entrega', $4::jsonb, 40, 'Lia', $5, $6, clock_timestamp() - $7::int * interval '1 minute', false, $8) returning id`,
        [l.t, o.canal ?? 'cardapio', o.status ?? (o.pix ? 'novo' : 'confirmado'), itens, tel, clienteId, o.min ?? 0, o.pix ? 'aguardando' : 'na_entrega'],
      )
    )[0].id as string;
  }

  /** O ponto direto no extrato, com a hora (há `min` minutos). */
  const ponto = (l: Loja, tel: string, clienteId: string, pedidoId: string, min: number, estornado = false) =>
    q(
      `insert into fidelidade_ponto (tenant_id, plano_id, telefone, cliente_id, pedido_id, criado_em, estornado)
       values ($1, $2, $3, $4, $5, now() - $6::int * interval '1 minute', $7)`,
      [l.t, l.plano, tel, clienteId, pedidoId, min, estornado],
    );
  const fechar = (l: Loja, pedidoId: string, tel: string, clienteId: string) =>
    svc.pontuarPedido(l.t, { telefone: tel, clienteId, nome: 'Lia', pedidoId, produtoIds: [l.combo] }, 3);
  const pontosDe = async (l: Loja, tel: string) => (await svc.statusCliente(l.t, tel)).planos.find((p) => p.id === l.plano)?.pontos ?? 0;
  const pontoDoPedido = (id: string) => q(`select telefone, estornado, criado_em from fidelidade_ponto where pedido_id = $1`, [id]);

  describe('1. o pedido barrado por um pedido que caiu', () => {
    it('o caso da noite: o Pix que venceu pontuou, o pedido pago não — depois do estorno, o pago ganha o ponto, com a hora dele e uma vez só', async () => {
      const l = await loja('o Pix que venceu');
      const tel = '21955550101';
      const cli = await cadastro(l, tel);
      const semPagar = await pedido(l, cli, tel, { pix: true });
      expect((await fechar(l, semPagar, tel, cli)).pontosGanhos).toBe(1);
      const pago = await pedido(l, cli, tel);
      expect(await fechar(l, pago, tel, cli)).toMatchObject({ pontosGanhos: 0, aguardeIntervalo: true, intervaloHoras: 3 });
      // Enquanto o primeiro segue de pé, o intervalo vale: nada a dar.
      expect(await svc.pontuarBarrados(l.t)).toBe(0);
      // O Pix venceu: o pedido cai e o ponto dele é estornado. O cliente, que pagou o segundo, fica sem ponto…
      await q(`update pedido_externo set status = 'cancelado' where id = $1`, [semPagar]);
      expect((await svc.estornarPedido(l.t, semPagar)).estornados).toBe(1);
      expect(await pontosDe(l, tel)).toBe(0);
      // … até a rotina.
      expect(await svc.pontuarBarrados(l.t)).toBe(1);
      expect(await pontosDe(l, tel)).toBe(1);
      const [p] = await pontoDoPedido(pago);
      const [{ criado_em }] = await q(`select criado_em from pedido_externo where id = $1`, [pago]);
      expect(p.estornado).toBe(false);
      expect(Math.abs(new Date(p.criado_em).getTime() - new Date(criado_em).getTime())).toBeLessThan(5); // a hora do pedido, não a da rotina
      // Outra volta não dá outro ponto; e, cancelado o pedido pago, o ponto sai como qualquer outro.
      expect(await svc.pontuarBarrados(l.t)).toBe(0);
      expect(await pontoDoPedido(pago)).toHaveLength(1);
      await svc.estornarPedido(l.t, pago);
      expect(await pontosDe(l, tel)).toBe(0);
    });

    it('o intervalo continua valendo contra o pedido que ficou de pé, antes e depois do barrado', async () => {
      const l = await loja('o intervalo');
      // Antes: um pedido de 2 h atrás contou e segue de pé.
      const tel = '21955550102';
      const cli = await cadastro(l, tel);
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 120 }), 120);
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 60, status: 'cancelado' }), 60, true);
      await pedido(l, cli, tel, { min: 50 });
      // Depois: o cliente fez outro pedido meia hora mais tarde, e esse contou.
      const outro = '21955550103';
      const cli2 = await cadastro(l, outro);
      await ponto(l, outro, cli2, await pedido(l, cli2, outro, { min: 90, status: 'cancelado' }), 90, true);
      await pedido(l, cli2, outro, { min: 80 });
      await ponto(l, outro, cli2, await pedido(l, cli2, outro, { min: 50 }), 50);
      expect(await svc.pontuarBarrados(l.t)).toBe(0);
      expect([await pontosDe(l, tel), await pontosDe(l, outro)]).toEqual([1, 1]);
    });

    it('dois barrados pelo mesmo pedido: só o primeiro ganha (o segundo está a menos de 3 h dele)', async () => {
      const l = await loja('dois barrados');
      const tel = '21955550104';
      const cli = await cadastro(l, tel);
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 60, status: 'cancelado' }), 60, true);
      const primeiro = await pedido(l, cli, tel, { min: 50 });
      const segundo = await pedido(l, cli, tel, { min: 20 });
      expect(await svc.pontuarBarrados(l.t)).toBe(1);
      expect(await pontoDoPedido(primeiro)).toHaveLength(1);
      expect(await pontoDoPedido(segundo)).toHaveLength(0);
    });

    it('não ganha: sem item do plano, ainda esperando o Pix, cancelado, de outro app, fora do intervalo, feito antes do que caiu; nem na loja com a fidelidade desligada', async () => {
      const l = await loja('os que não ganham');
      const tel = '21955550105';
      const cli = await cadastro(l, tel);
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 300, status: 'cancelado' }), 300, true);
      await pedido(l, cli, tel, { min: 310 }); // antes do que caiu: não foi ele que barrou
      await pedido(l, cli, tel, { min: 290, produto: l.coca });
      await pedido(l, cli, tel, { min: 280, pix: true });
      await pedido(l, cli, tel, { min: 270, status: 'cancelado' });
      await pedido(l, cli, tel, { min: 260, canal: 'anotaai' });
      await pedido(l, cli, tel, { min: 100 }); // 3h20 depois: o intervalo já tinha passado
      expect(await svc.pontuarBarrados(l.t)).toBe(0);
      expect(await pontosDe(l, tel)).toBe(0);
      const barrado = await pedido(l, cli, tel, { min: 250 });
      await q(`update cardapio_config set fidelidade_ativa = false where tenant_id = $1`, [l.t]);
      expect(await svc.pontuarBarrados(l.t)).toBe(0);
      await q(`update cardapio_config set fidelidade_ativa = true where tenant_id = $1`, [l.t]);
      expect(await svc.pontuarBarrados(l.t)).toBe(1); // o mesmo pedido, com ela ligada
      expect(await pontoDoPedido(barrado)).toHaveLength(1);
    });

    it('o ponto dado depois completa a meta: o prêmio nasce ligado ao pedido', async () => {
      const l = await loja('a meta', 3);
      const tel = '21955550106';
      const cli = await cadastro(l, tel);
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 3 * 1440 }), 3 * 1440);
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 2 * 1440 }), 2 * 1440);
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 40, status: 'cancelado' }), 40, true);
      const pago = await pedido(l, cli, tel, { min: 30 });
      expect(await svc.pontuarBarrados(l.t)).toBe(1);
      expect(await q(`select status, gerado_por_pedido_id from fidelidade_resgate where tenant_id = $1`, [l.t])).toEqual([{ status: 'disponivel', gerado_por_pedido_id: pago }]);
    });

    it('um pedido que falha não para os outros; no servidor da loja a rotina não roda', async () => {
      const l = await loja('a falha');
      for (const [i, tel] of ['21955550107', '21955550108'].entries()) {
        const cli = await cadastro(l, tel);
        await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 60 - i, status: 'cancelado' }), 60 - i, true);
        await pedido(l, cli, tel, { min: 50 - i });
      }
      process.env.EDGE_MODE = 'true';
      try {
        expect(await svc.pontuarBarrados(l.t)).toBe(0);
      } finally {
        delete process.env.EDGE_MODE;
      }
      jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
      jest.spyOn(svc as any, 'pontuar').mockRejectedValueOnce(new Error('o banco caiu'));
      expect(await svc.pontuarBarrados(l.t)).toBe(1);
      expect([await pontosDe(l, '21955550107'), await pontosDe(l, '21955550108')]).toEqual([0, 1]);
      expect(await svc.pontuarBarrados(l.t)).toBe(1); // o que falhou entra na volta seguinte
      expect(await pontosDe(l, '21955550107')).toBe(1);
    });

    it('a rotina e um pedido novo do mesmo cliente ao mesmo tempo: um ponto só', async () => {
      const l = await loja('a corrida');
      const tel = '21955550109';
      const cli = await cadastro(l, tel);
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 60, status: 'cancelado' }), 60, true);
      await pedido(l, cli, tel, { min: 50 });
      const novo = await pedido(l, cli, tel);
      const c = await pool.connect();
      try {
        const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
        await c.query('begin');
        await c.query(`select pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [`fidelidade-intervalo:${l.t}`, tel]);
        const juntos = Promise.all([svc.pontuarBarrados(l.t), fechar(l, novo, tel, cli)]);
        // Os dois já leram "nenhum ponto perto" e esperam a vez deste telefone (V72: a sessão presa atrás DESTA conexão).
        for (let i = 0; ; i++) {
          const [{ n }] = await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
          if (n === 2) break;
          if (i > 200) throw new Error(`esperava 2 sessões atrás da trava, vi ${n}`);
          await new Promise((r) => setTimeout(r, 50));
        }
        await c.query('commit');
        const [barrados, fechado] = await juntos;
        expect(barrados + fechado.pontosGanhos).toBe(1);
        expect(await pontosDe(l, tel)).toBe(1);
      } finally {
        await c.query('rollback').catch(() => {});
        c.release();
      }
    });
  });

  describe('2. o telefone digitado com o +55', () => {
    it('pontua na conta do cadastro, e o intervalo reconhece o mesmo cliente nas duas formas', async () => {
      const l = await loja('o +55');
      const tel = '21955550201';
      const cli = await cadastro(l, tel);
      expect((await fechar(l, await pedido(l, cli, '+55 (21) 95555-0201'), '+55 (21) 95555-0201', cli)).pontosGanhos).toBe(1);
      expect(await q(`select telefone, pontos from fidelidade_cliente where tenant_id = $1`, [l.t])).toEqual([{ telefone: tel, pontos: 1 }]);
      expect(await pontosDe(l, tel)).toBe(1);
      expect(await pontosDe(l, '+55 21 95555-0201')).toBe(1);
      expect((await fechar(l, await pedido(l, cli, tel), tel, cli)).aguardeIntervalo).toBe(true);
      // O ajuste manual na tela, com o número colado do WhatsApp, cai na mesma conta.
      expect(await svc.ajustarPontos(l.t, l.plano, { telefone: '+55 21 95555-0201', delta: 2 })).toMatchObject({ ok: true, saldo: 3 });
    });

    it('o prêmio é do cliente nas duas formas — e de mais ninguém', async () => {
      const l = await loja('o prêmio');
      const tel = '21955550202';
      const premio = async (status: string) =>
        (await q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone, status) values ($1, $2, $3, $4) returning id`, [l.t, l.plano, tel, status]))[0].id as string;
      const pronto = await premio('resgatado');
      expect((await svc.avaliarPremio(l.t, pronto, '+55 21 95555-0202', [], 30)).desconto).toBe(5);
      expect((await svc.avaliarPremio(l.t, pronto, '+55 21 95555-0299', [], 30)).desconto).toBe(0);
      const ganho = await premio('disponivel');
      await expect(svc.resgatar(l.t, ganho, '21955550299')).rejects.toThrow('Prêmio não encontrado.');
      expect(await svc.resgatar(l.t, ganho, '5521955550202')).toEqual({ ok: true });
    });
  });

  describe('3. "cadê os meus pontos?" — o motivo de cada pedido fora da conta', () => {
    it('conta pelo motivo o que ficou de fora, pelo cadastro e pelo telefone; o que contou, o Pix que venceu e o pedido de outro cliente não entram', async () => {
      const l = await loja('os motivos');
      const tel = '21955550301';
      const cli = await cadastro(l, tel);
      // Do Anota Aí: um pelo cadastro (o telefone é o da central) e um pelo telefone, com o +55; o cancelado lá não entra.
      await pedido(l, cli, '08000001234', { canal: 'anotaai', min: 5000 });
      await pedido(l, null, '5521955550301', { canal: 'anotaai', min: 4000 });
      await pedido(l, cli, tel, { canal: 'anotaai', min: 3900, status: 'cancelado' });
      // Do cardápio: antes do plano, cancelado pela loja, sem combo, e o que está a 1 h de outro que contou.
      await pedido(l, cli, tel, { min: 31 * 1440 });
      await pedido(l, cli, tel, { min: 3000, status: 'cancelado' });
      await pedido(l, cli, tel, { min: 2500, produto: l.coca });
      await pedido(l, cli, tel, { min: 1940 });
      // Não entram: o que contou, o que espera o Pix, o que venceu sem pagar e o de outra pessoa.
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 2000 }), 2000);
      await pedido(l, cli, tel, { min: 5, pix: true });
      await pedido(l, cli, tel, { min: 700, pix: true, status: 'cancelado' });
      await pedido(l, await cadastro(l, '21955550399'), '21955550399', { min: 100 });
      const fora = await svc.pedidosForaDaConta(l.t, { telefone: tel, clienteId: cli }, 3);
      expect(fora).toEqual({
        pedidos: {
          'feitos pelo Anota Aí (outro app)': 2,
          'feitos antes de o plano começar': 1,
          cancelados: 1,
          'sem item do plano': 1,
          'a menos de 3 h de outro que contou': 1,
        },
        regra: 'Conta o pedido feito neste cardápio ou aqui pelo WhatsApp, com item de Combos, que não foi cancelado, com pelo menos 3 h entre um que conta e o outro.',
      });
      // Sem o cadastro (o número que ainda não tem um), só os do telefone.
      expect((await svc.pedidosForaDaConta(l.t, { telefone: '+55 21 95555-0301' }, 3))?.pedidos['feitos pelo Anota Aí (outro app)']).toBe(1);
      // O pedido que devia ter contado e não contou: sem motivo — é com a equipe, nunca um palpite.
      await pedido(l, cli, tel, { min: 1000 });
      expect((await svc.pedidosForaDaConta(l.t, { telefone: tel, clienteId: cli }, 3))?.pedidos['sem motivo que o sistema conheça (passe à equipe)']).toBe(1);
    });

    it('nada de fora, sem plano valendo ou sem telefone: não diz nada', async () => {
      const l = await loja('nada de fora');
      const tel = '21955550302';
      const cli = await cadastro(l, tel);
      await ponto(l, tel, cli, await pedido(l, cli, tel, { min: 60 }), 60);
      expect(await svc.pedidosForaDaConta(l.t, { telefone: tel, clienteId: cli }, 3)).toBeNull();
      for (const sem of ['', '0', 'abc']) expect(await svc.pedidosForaDaConta(l.t, { telefone: sem }, 3)).toBeNull();
      await pedido(l, cli, tel, { canal: 'anotaai', min: 500 });
      expect(await svc.pedidosForaDaConta(l.t, { telefone: tel, clienteId: cli }, 3)).not.toBeNull();
      await q(`update fidelidade_plano set ativo = false where id = $1`, [l.plano]);
      expect(await svc.pedidosForaDaConta(l.t, { telefone: tel, clienteId: cli }, 3)).toBeNull();
    });
  });
});
