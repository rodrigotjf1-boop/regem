import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CODIGOS_PADRAO } from '../../common/codigos-do-kds';
import { idConfigDaLoja } from '../../common/id-deterministico';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CÓDIGOS DO TECLADO DO KDS (pedido do dono, 20/12/2026; mig 599): um conjunto por EMPRESA, na linha da empresa de
// `kds_cor_config.codigos` (nunca numa linha nova da loja — ERR-450). Salvar grava SÓ os códigos que vieram, mesclados com a
// linha travada (V16, V82), recusa dois iguais, audita o que mudou e avisa as telas; a fila das estações e a do despacho levam
// os códigos junto das cores.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-codigos-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(90_000);

descrever('os códigos do teclado do KDS (Postgres)', () => {
  let pool: Pool;
  let svc: ProducaoPedidoService;
  const auditado: any[] = [];
  const emitidos: { nome: string; dado: any }[] = [];
  const [T, OUTRA, U, CHAPA, DESPACHO] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const ATOR = { id: randomUUID(), perfil: 'presidente' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const linhas = () =>
    q(`select id, unidade_id, verde_ate_min, rota, codigos, updated_at from kds_cor_config where tenant_id = $1 order by unidade_id nulls first`, [T]);
  const salvar = (codigos: unknown, t = T) => svc.salvarCodigosDoTeclado(t, ATOR, U, { codigos });
  const daFila = async () => ((await svc.filaKds(T, { unidadeId: U, equipamentoId: CHAPA })) as any).cores;
  const doDespacho = async () => ((await svc.filaDespacho(T, DESPACHO, { unidadeId: U })) as any).cores;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new ProducaoPedidoService(
      drizzle(pool, { schema }) as any,
      { registrar: async (a: any) => void auditado.push(a) } as any,
      { emit: (nome: string, dado: any) => emitidos.push({ nome, dado }) } as any,
    );
    await q(`insert into empresa (id, nome) values ($1,'teste códigos do KDS'), ($2,'outra empresa')`, [T, OUTRA]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    for (const [id, nome, escopo] of [[CHAPA, 'Chapa', 'producao'], [DESPACHO, 'Despacho', 'despacho']])
      await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, escopo, ativo) values ($1,$2,$3,$4,$5,'kds',$6,true)`, [
        id, T, U, nome, 'tok-' + id, escopo,
      ]);
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of ['kds_cor_config', 'equipamento', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await pool.end();
  });

  it('sem nada salvo, vale o de fábrica (5555) nas duas filas e na tela de configuração', async () => {
    expect(await svc.codigosDoTeclado(T)).toEqual({ codigos: CODIGOS_PADRAO });
    expect((await daFila()).codigos).toEqual(CODIGOS_PADRAO);
    expect((await doDespacho()).codigos).toEqual(CODIGOS_PADRAO);
    expect(await linhas()).toEqual([]);
  });

  it('o primeiro salvar cria só a linha da EMPRESA, com o id da regra; audita, avisa e chega às duas filas', async () => {
    const r = await salvar({ dividir: '4321' });
    expect(r).toEqual({ codigos: { ...CODIGOS_PADRAO, dividir: '4321' }, mudou: true });
    const ls = await linhas();
    expect(ls).toHaveLength(1);
    expect(ls[0]).toMatchObject({ id: idConfigDaLoja('kds_cor_config', T, null), unidade_id: null, codigos: { dividir: '4321' } });
    expect((await daFila()).codigos.dividir).toBe('4321');
    expect((await doDespacho()).codigos.dividir).toBe('4321');
    expect(auditado).toEqual([
      expect.objectContaining({
        tenantId: T, unidadeId: U, atorId: ATOR.id, atorPerfil: 'presidente', acao: 'configurou_codigos_kds', entidadeTipo: 'kds',
        detalhe: { mudou: [{ codigo: 'dividir', de: '5555', para: '4321' }] },
      }),
    ]);
    expect(emitidos).toEqual([{ nome: 'kds.telas.mudou', dado: { tenantId: T } }]);
  });

  it('soma ao que estava e não toca nas cores nem na rota; a linha da loja fica como está e não manda código', async () => {
    await q(`update kds_cor_config set verde_ate_min = 7, rota = '{"x":1}'::jsonb, updated_at = now() - interval '1 hour' where tenant_id = $1`, [T]);
    await q(`insert into kds_cor_config (tenant_id, unidade_id, verde_ate_min, codigos) values ($1,$2,3,'{"dividir":"9999"}'::jsonb)`, [T, U]);
    const [antes] = await linhas();
    expect((await salvar({ som: '7777' })).codigos).toEqual({ ...CODIGOS_PADRAO, dividir: '4321', som: '7777' });
    const [empresa, loja] = await linhas();
    expect(empresa).toMatchObject({ verde_ate_min: 7, rota: { x: 1 }, codigos: { dividir: '4321', som: '7777' } });
    expect(new Date(empresa.updated_at).getTime()).toBeGreaterThan(new Date(antes.updated_at).getTime()); // o sync leva a mudança
    expect(loja).toMatchObject({ unidade_id: U, verde_ate_min: 3, codigos: { dividir: '9999' } });
    // A loja tem as cores dela; os códigos são os da empresa.
    expect(await daFila()).toMatchObject({ verdeAteMin: 3, codigos: { dividir: '4321', som: '7777' } });
  });

  it('vazio desliga e o resto fica; mandar o mesmo de novo não grava, não audita e não avisa', async () => {
    expect((await salvar({ dividir: '' })).codigos).toEqual({ ...CODIGOS_PADRAO, dividir: '', som: '7777' });
    expect((await daFila()).codigos.dividir).toBe(''); // desligado não volta ao 5555 de fábrica
    const [antes] = await linhas();
    const [n, e] = [auditado.length, emitidos.length];
    expect(await salvar({ dividir: '', som: '7777' })).toMatchObject({ mudou: false });
    expect(await salvar({})).toMatchObject({ mudou: false });
    expect((await linhas())[0].updated_at).toEqual(antes.updated_at);
    expect([auditado.length, emitidos.length]).toEqual([n, e]);
  });

  it('recusa o repetido contra o que já estava e o valor torto, sem gravar nada', async () => {
    const antes = await linhas();
    await expect(salvar({ porItem: '7777' })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('"Mostrar por item" e em "Som dos avisos"') });
    await expect(salvar({ porItem: '12' })).rejects.toMatchObject({ status: 400 });
    await expect(salvar({ mapa: '1234' })).rejects.toMatchObject({ status: 400 });
    await expect(svc.salvarCodigosDoTeclado(T, ATOR, U, null)).rejects.toMatchObject({ status: 400 });
    expect(await linhas()).toEqual(antes);
    // Trocar os dois de lugar no mesmo salvar vale: o que conta é o conjunto que fica.
    await salvar({ dividir: '1111' });
    expect((await salvar({ dividir: '7777', som: '1111' })).codigos).toMatchObject({ dividir: '7777', som: '1111' });
  });

  it('dois salvando ao mesmo tempo: códigos diferentes ficam os dois; o mesmo número, só um passa (V82)', async () => {
    const juntos = async (a: unknown, b: unknown) => {
      // Uma terceira conexão segura a linha; os dois salvares ficam presos ATRÁS dela (V72: pela sessão, não pelo relógio).
      const trava = await pool.connect();
      try {
        await trava.query('begin');
        await trava.query(`select 1 from kds_cor_config where tenant_id = $1 and unidade_id is null for update`, [T]);
        const pid = (await trava.query('select pg_backend_pid() as pid')).rows[0].pid;
        const rs = Promise.allSettled([salvar(a), salvar(b)]);
        for (let i = 0; i < 200; i++) {
          const [{ n }] = (await pool.query(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid])).rows;
          if (n >= 2) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        await trava.query('commit');
        return (await rs).map((r) => r.status);
      } finally {
        trava.release();
      }
    };
    expect(await juntos({ porItem: '2222' }, { resumo: '3333' })).toEqual(['fulfilled', 'fulfilled']);
    expect((await svc.codigosDoTeclado(T)).codigos).toMatchObject({ porItem: '2222', resumo: '3333', dividir: '7777', som: '1111' });
    expect((await juntos({ somar: '6666' }, { escuro: '6666' })).sort()).toEqual(['fulfilled', 'rejected']);
    const { codigos } = await svc.codigosDoTeclado(T);
    expect([codigos.somar, codigos.escuro].filter((c) => c === '6666')).toHaveLength(1);
  });

  it('o gravado torto não derruba a fila e o salvar conserta; a outra empresa não vê nada disso', async () => {
    await q(`update kds_cor_config set codigos = '["5555"]'::jsonb where tenant_id = $1 and unidade_id is null`, [T]);
    expect((await daFila()).codigos).toEqual(CODIGOS_PADRAO);
    expect((await salvar({ som: '8888' })).codigos).toEqual({ ...CODIGOS_PADRAO, som: '8888' });
    expect((await linhas())[0].codigos).toEqual({ som: '8888' });
    expect((await svc.codigosDoTeclado(OUTRA)).codigos).toEqual(CODIGOS_PADRAO);
  });
});
