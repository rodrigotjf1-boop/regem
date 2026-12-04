import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A IDENTIDADE DA OPÇÃO NO CANAL (mig 552, INT-R1-51 da auditoria de Integrações, rodada 2): `complemento_opcao.origem_externa`
// nasce só na NUVEM (o importador do catálogo do Cardápio Web). O servidor da loja ainda sem a coluna (antes do .zip) — ou com a
// linha ainda não reconciliada — manda a opção sem ela (ou nula) quando o dono edita a opção na loja; o envio da loja não pode
// apagar a identidade daqui (a venda do canal deixaria de achar a opção quando o código do canal muda).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('origem-externa-so-da-nuvem.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('identidade da opção no canal × envio da loja (Postgres)', () => {
  let pool: Pool;
  let svc: SyncService;
  let grupo: string;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const ctx = () => ({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok-servidor' });
  const opcao = async (origem: string | null) =>
    (
      await q(
        `insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem, origem_externa)
         values ($1, $2, 'Bacon', 4, 'BAC', 0, $3) returning id`,
        [T, grupo, origem],
      )
    )[0].id as string;
  const daLoja = async (id: string, mudar: Record<string, unknown>) => {
    const linha = JSON.parse(JSON.stringify((await q('select * from complemento_opcao where id = $1', [id]))[0]));
    return { ...linha, preco_delta: '5', updated_at: new Date(Date.now() + 1000).toISOString(), ...mudar };
  };
  const ler = async (id: string) => (await q('select preco_delta::float as preco, origem_externa from complemento_opcao where id = $1', [id]))[0];

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new SyncService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste identidade da opção')`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [
      SERVIDOR,
      T,
      'tok-servidor-' + SERVIDOR,
    ]);
    const [{ id: prod }] = await q(`insert into produto (tenant_id, nome, tipo, unidade_medida, preco_venda) values ($1, 'X', 'simples', 'un', 10) returning id`, [T]);
    [{ id: grupo }] = await q(
      `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, obrigatorio, ordem) values ($1, $2, 'Adicionais', 'adicionar', 0, false, 0) returning id`,
      [T, prod],
    );
  });
  afterAll(async () => {
    if (!pool) return;
    for (const tab of ['complemento_opcao', 'complemento_grupo', 'produto', 'equipamento', 'sync_exclusao'])
      await q(`delete from ${tab} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it('a loja edita a opção mandando a identidade NULA: o preço muda e a identidade fica', async () => {
    const id = await opcao('cardapio_web:301:31');
    const r: any = await svc.push(ctx() as any, [{ tabela: 'complemento_opcao', linhas: [await daLoja(id, { origem_externa: null })] } as any]);
    expect(r.resultado.complemento_opcao.aplicadas).toBe(1);
    expect(await ler(id)).toEqual({ preco: 5, origem_externa: 'cardapio_web:301:31' });
  });

  it('a loja ainda sem a coluna (antes do .zip): a opção sobe sem a chave e a identidade fica', async () => {
    const id = await opcao('cardapio_web:301:32');
    const linha: any = await daLoja(id, {});
    delete linha.origem_externa;
    await svc.push(ctx() as any, [{ tabela: 'complemento_opcao', linhas: [linha] } as any]);
    expect(await ler(id)).toEqual({ preco: 5, origem_externa: 'cardapio_web:301:32' });
  });

  it('a loja não escreve a identidade (ela nasce só na nuvem)', async () => {
    const id = await opcao(null);
    await svc.push(ctx() as any, [{ tabela: 'complemento_opcao', linhas: [await daLoja(id, { origem_externa: 'cardapio_web:1:1' })] } as any]);
    expect(await ler(id)).toEqual({ preco: 5, origem_externa: null });
  });
});
