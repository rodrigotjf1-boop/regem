import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { FidelidadeService } from './fidelidade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// REGRA DO DONO (07/12/2026; ERR-1546): "os pontos ou cashback nunca ficam negativos ficam somente zerados. cliente não pode
// dever cashback nem ponto fidelidade". Os pontos são a conta do extrato (pontos válidos + ajustes − custo dos prêmios), nunca
// abaixo de zero — mas a CONTA ficava negativa: o ponto do pedido cancelado que já tinha pago um prêmio usado saía, o saldo
// mostrava 0 e a dívida escondida comia os próximos pontos. E dois pedidos juntos geravam o prêmio duas vezes com o mesmo saldo.
// Agora: o estorno zera a falta no mesmo passo, a pontuação grava sob a trava do saldo, a nuvem zera de hora em hora a conta
// negativa que sobrar (10 min depois da última mudança), e a migration 567 zera a que já existia — a mesma gravação (V74).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fidelidade-saldo-nunca-negativo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

/**
 * O arquivo da migration 567 recortado à empresa do teste: a migration age em TODAS as empresas e o banco do CI é dividido entre
 * as suítes — rodada inteira, ela gravava (e travava) as linhas das outras suítes que têm dívida de propósito, e uma delas
 * esperava além do prazo. O recorte só acrescenta a empresa ao `where` de cada gravação (cada ponto tem de existir uma vez).
 */
function migracao567DaEmpresa(t: string): string {
  let texto = readFileSync(join(__dirname, '../../../../database/migrations/567_saldo_nunca_negativo.sql'), 'utf8');
  const recortes: [string, string][] = [
    ['where m.tenant_id is not null', `where m.tenant_id is not null and m.tenant_id = '${t}'`],
    ['where c.plano_id is not null) x', `where c.plano_id is not null and c.tenant_id = '${t}') x`],
  ];
  for (const [de, para] of recortes) {
    expect(texto.split(de).length - 1).toBe(1);
    texto = texto.replace(de, para);
  }
  return texto;
}

descrever('fidelidade — o saldo de pontos nunca fica devendo (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db: any = drizzle(pool, { schema });
  const svc = new FidelidadeService(db);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edge = process.env.EDGE_MODE;

  beforeAll(() => {
    delete process.env.EDGE_MODE;
  });
  afterAll(async () => {
    if (edge !== undefined) process.env.EDGE_MODE = edge;
    else delete process.env.EDGE_MODE;
    if (empresas.length) {
      for (const t of ['fidelidade_resgate', 'fidelidade_ponto', 'fidelidade_ajuste', 'fidelidade_cliente', 'fidelidade_plano'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function empresaComPlano(nome: string, meta = 2) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste fidelidade nunca negativo — ${nome}`]))[0].id as string;
    empresas.push(t);
    const plano = (
      await q(
        `insert into fidelidade_plano (tenant_id, nome, pontos_meta, recompensa_tipo, recompensa_valor) values ($1, 'Cartão', $2, 'valor_fixo', 5) returning id`,
        [t, meta],
      )
    )[0].id as string;
    return { t, plano };
  }
  const pontuar = (t: string, tel: string, pedidoId: string) =>
    svc.pontuarPedido(t, { telefone: tel, nome: 'Cliente', pedidoId, produtoIds: [] }, 0);
  /** A conta do extrato SEM o piso de zero (a que o gatilho segura em zero) e o saldo gravado. */
  async function conta(t: string, plano: string, tel: string) {
    const [r] = await q(
      `select (select count(*) from fidelidade_ponto where tenant_id = $1 and plano_id = $2 and telefone = $3 and estornado = false)::int
            + (select coalesce(sum(delta), 0) from fidelidade_ajuste where tenant_id = $1 and plano_id = $2 and telefone = $3)::int
            - (select coalesce(sum(coalesce(pontos_custo, 2)), 0) from fidelidade_resgate where tenant_id = $1 and plano_id = $2 and telefone = $3)::int as conta,
              (select pontos from fidelidade_cliente where tenant_id = $1 and plano_id = $2 and telefone = $3) as saldo`,
      [t, plano, tel],
    );
    return { conta: Number(r.conta), saldo: Number(r.saldo ?? 0) };
  }
  const zerados = (t: string, tel: string) =>
    q(`select id, delta from fidelidade_ajuste where tenant_id = $1 and telefone = $2 and motivo = $3 order by criado_em`, [
      t,
      tel,
      FidelidadeService.MOTIVO_ZERADO,
    ]);
  const premioDoPedido = async (t: string, pedidoId: string) =>
    (await q(`select id from fidelidade_resgate where tenant_id = $1 and gerado_por_pedido_id = $2`, [t, pedidoId]))[0]?.id as string;
  /** O cliente resgata o prêmio que o pedido gerou e o usa noutro pedido. */
  async function usarPremio(t: string, tel: string, pedidoGerador: string) {
    const id = await premioDoPedido(t, pedidoGerador);
    await svc.resgatar(t, id, tel);
    expect(await svc.marcarPremioUsado(t, id, randomUUID())).toBe(true);
  }

  it('cancelado o pedido cujo ponto já pagou um prêmio USADO: a falta é zerada e o ponto seguinte é do cliente; repetir não zera de novo', async () => {
    const { t, plano } = await empresaComPlano('estorno com prêmio usado');
    const tel = '21977770801';
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    await pontuar(t, tel, a);
    const r = await pontuar(t, tel, b); // 2 pontos → o prêmio (custo 2), saldo 0
    expect(r.premios).toHaveLength(1);
    await usarPremio(t, tel, b);

    await svc.estornarPedido(t, a); // o ponto de A já pagou o prêmio usado
    const pontoA = (await q(`select id from fidelidade_ponto where tenant_id = $1 and pedido_id = $2`, [t, a]))[0].id;
    expect(await zerados(t, tel)).toEqual([{ id: uuidDeChave('fidelidade-zerado-estorno', t, pontoA), delta: 1 }]);
    expect(await conta(t, plano, tel)).toEqual({ conta: 0, saldo: 0 }); // antes: conta −1 (a dívida escondida)

    await svc.estornarPedido(t, a); // de novo: nada
    expect(await zerados(t, tel)).toHaveLength(1);

    await pontuar(t, tel, c);
    expect(await conta(t, plano, tel)).toEqual({ conta: 1, saldo: 1 }); // antes: 0 — o ponto pagava a dívida
  });

  it('cancelado o pedido que GEROU o prêmio já usado: o prêmio fica (foi usado), a falta é zerada', async () => {
    const { t, plano } = await empresaComPlano('gerador usado');
    const tel = '21977770802';
    const [a, b] = [randomUUID(), randomUUID()];
    await pontuar(t, tel, a);
    await pontuar(t, tel, b);
    await usarPremio(t, tel, b);
    const r = await svc.estornarPedido(t, b);
    expect(r).toMatchObject({ estornados: 1, premiosPerdidos: 0 });
    expect((await zerados(t, tel)).map((z: any) => z.delta)).toEqual([1]);
    expect(await conta(t, plano, tel)).toEqual({ conta: 0, saldo: 0 });
  });

  it('cancelado o pedido que gerou um prêmio AINDA NÃO usado: o prêmio sai, os pontos voltam e nada é zerado', async () => {
    const { t, plano } = await empresaComPlano('gerador disponível');
    const tel = '21977770803';
    const [a, b] = [randomUUID(), randomUUID()];
    await pontuar(t, tel, a);
    await pontuar(t, tel, b);
    const r = await svc.estornarPedido(t, b);
    expect(r).toMatchObject({ estornados: 1, premiosPerdidos: 1 });
    expect(await zerados(t, tel)).toEqual([]);
    expect(await conta(t, plano, tel)).toEqual({ conta: 1, saldo: 1 });
  });

  it('dois pedidos juntos na meta geram UM prêmio só (a pontuação grava sob a trava do saldo)', async () => {
    const { t, plano } = await empresaComPlano('corrida do prêmio');
    const tel = '21977770804';
    await pontuar(t, tel, randomUUID()); // 1 de 2
    // Força o cruzamento do código antigo: segura a gravação do prêmio até as DUAS pontuações chegarem a ela (as duas já leram o
    // saldo na meta). Com a trava, a segunda espera a primeira terminar e lê o saldo depois do prêmio: não chega aqui.
    const original = pool.query;
    let chegaram = 0;
    let soltar!: () => void;
    const solta = new Promise<void>((ok) => (soltar = ok));
    const prazo = setTimeout(() => soltar(), 1500);
    (pool as any).query = async function (this: Pool, ...args: any[]) {
      const texto = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
      if (/^\s*insert\s+into\s+"fidelidade_resgate"/i.test(texto)) {
        if (++chegaram >= 2) soltar();
        await solta;
      }
      return (original as any).apply(pool, args);
    };
    try {
      const rs = await Promise.all([pontuar(t, tel, randomUUID()), pontuar(t, tel, randomUUID())]);
      expect(rs.flatMap((x) => x.premios)).toHaveLength(1); // antes: 2 prêmios com o mesmo saldo
    } finally {
      clearTimeout(prazo);
      soltar();
      (pool as any).query = original;
    }
    expect((await q(`select count(*)::int as n from fidelidade_resgate where tenant_id = $1`, [t]))[0].n).toBe(1);
    expect(await conta(t, plano, tel)).toEqual({ conta: 1, saldo: 1 }); // 3 pontos − 2 do prêmio
  });

  it('a rotina da nuvem zera a conta negativa que sobrou, só 10 min depois da última mudança, uma vez só; a loja não zera', async () => {
    const { t, plano } = await empresaComPlano('rotina');
    const tel = '21977770805';
    // A conta negativa de antes da regra: 1 ponto válido, 1 estornado e um prêmio de custo 2 → −1.
    await q(`insert into fidelidade_ponto (tenant_id, plano_id, telefone, pedido_id) values ($1, $2, $3, $4)`, [t, plano, tel, randomUUID()]);
    await q(`insert into fidelidade_ponto (tenant_id, plano_id, telefone, pedido_id, estornado) values ($1, $2, $3, $4, true)`, [
      t,
      plano,
      tel,
      randomUUID(),
    ]);
    await q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone, pontos_custo, status) values ($1, $2, $3, 2, 'usado')`, [t, plano, tel]);
    expect(await conta(t, plano, tel)).toEqual({ conta: -1, saldo: 0 });

    expect(await svc.zerarDividas(t)).toBe(0); // mexeu agora: espera a loja mandar o resto
    await q(`update fidelidade_cliente set atualizado_em = now() - interval '20 minutes' where tenant_id = $1`, [t]);
    process.env.EDGE_MODE = 'true';
    try {
      expect(await svc.zerarDividas(t)).toBe(0); // o servidor da loja nunca zera pela conta (a nuvem zera e o ajuste desce)
    } finally {
      delete process.env.EDGE_MODE;
    }
    expect(await svc.zerarDividas(t)).toBe(1);
    expect(await conta(t, plano, tel)).toEqual({ conta: 0, saldo: 0 });
    const [z] = await zerados(t, tel);
    expect(z).toEqual({ id: uuidDeChave('fidelidade-zerado', t, plano, tel, '1', ':', '0', ':', '2'), delta: 1 });
    await q(`update fidelidade_cliente set atualizado_em = now() - interval '20 minutes' where tenant_id = $1`, [t]);
    expect(await svc.zerarDividas(t)).toBe(0); // de novo: nada
  });

  it('a rotina espera o estorno que está zerando o mesmo telefone e não devolve a falta de novo (a trava do saldo, V114)', async () => {
    const { t, plano } = await empresaComPlano('rotina × estorno');
    const tel = '21977770808';
    await q(`insert into fidelidade_ponto (tenant_id, plano_id, telefone, pedido_id) values ($1, $2, $3, $4)`, [t, plano, tel, randomUUID()]);
    await q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone, pontos_custo, status) values ($1, $2, $3, 2, 'usado')`, [t, plano, tel]);
    await q(`update fidelidade_cliente set atualizado_em = now() - interval '20 minutes' where tenant_id = $1`, [t]);
    expect((await conta(t, plano, tel)).conta).toBe(-1);

    // Um estorno em curso: a trava do saldo deste telefone (a do serviço) e, antes de terminar, o ajuste que zera a falta.
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [`fidelidade-saldo:${t}`, `${plano}:${tel}`]);
      const pid = (await c.query('select pg_backend_pid() as p')).rows[0].p;
      const rodando = svc.zerarDividas(t);
      // A rotina tem de ficar ATRÁS desta transação (V72: a espera pela sessão presa atrás da nossa, não "qualquer espera").
      let esperou = false;
      for (let i = 0; i < 50 && !esperou; i++) {
        const r = await q(`select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
        esperou = r.length > 0;
        if (!esperou) await new Promise((ok) => setTimeout(ok, 100));
      }
      await c.query(`insert into fidelidade_ajuste (tenant_id, plano_id, telefone, delta, motivo) values ($1, $2, $3, 1, 'o zerado do estorno')`, [
        t,
        plano,
        tel,
      ]);
      await c.query('commit');
      expect(esperou).toBe(true); // antes: a rotina não esperava — lia −1 e zerava junto com o estorno
      expect(await rodando).toBe(0);
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
    expect(await conta(t, plano, tel)).toEqual({ conta: 0, saldo: 0 }); // antes: +1 — a falta devolvida duas vezes
    expect(await zerados(t, tel)).toEqual([]);
  });

  it('migration 567: zera a conta negativa que já existia — a MESMA gravação da rotina (V74), uma vez só', async () => {
    const { t, plano } = await empresaComPlano('migration 567');
    const [devendo, emDia] = ['21977770806', '21977770807'];
    await q(`insert into fidelidade_ponto (tenant_id, plano_id, telefone, pedido_id, estornado) values ($1, $2, $3, $4, true)`, [
      t,
      plano,
      devendo,
      randomUUID(),
    ]);
    await q(`insert into fidelidade_resgate (tenant_id, plano_id, telefone, pontos_custo, status) values ($1, $2, $3, 2, 'usado')`, [t, plano, devendo]);
    await pontuar(t, emDia, randomUUID());
    expect((await conta(t, plano, devendo)).conta).toBe(-2);

    const arquivo = migracao567DaEmpresa(t);
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(arquivo);
      await c.query(arquivo); // de novo: nada a mais
      const ajustes = (
        await c.query(`select telefone, id, delta from fidelidade_ajuste where tenant_id = $1 order by telefone`, [t])
      ).rows;
      // O id da rotina (`lancarZerados` sem chave): a rotina que rodar depois não lança outro.
      expect(ajustes).toEqual([{ telefone: devendo, id: uuidDeChave('fidelidade-zerado', t, plano, devendo, '0', ':', '0', ':', '2'), delta: 2 }]);
      const saldos = (await c.query(`select telefone, pontos from fidelidade_cliente where tenant_id = $1 order by telefone`, [t])).rows;
      expect(saldos).toEqual([
        { telefone: devendo, pontos: 0 },
        { telefone: emDia, pontos: 1 },
      ]);
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  });
});
