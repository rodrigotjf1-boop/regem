import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PREÇO DO CARDÁPIO DIGITAL DA VARIAÇÃO × o servidor da loja ainda sem a mig 609 (achado 2 da revisão de 22/12/2026): a edição
// pelo PC da loja apaga e recria as variações, e a nova sobe SEM a chave `preco_cardapio`. A nuvem não pode deixá-la com o preço
// do cardápio nulo (o cardápio digital passaria a cobrar o do balcão): a que nasceu aqui herda o da variação que ela substituiu.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('preco-do-cardapio-da-loja-antiga.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('preço do cardápio digital da variação × envio da loja sem a mig 609 (Postgres)', () => {
  let pool: Pool;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const ctx = () => ({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok-servidor' });
  const produto = async (nome: string) =>
    (await q(`insert into produto (tenant_id, nome, tipo, unidade_medida, preco_venda) values ($1, $2, 'simples', 'un', 30) returning id`, [T, nome]))[0]
      .id as string;
  const variacao = async (produtoId: string, nome: string, cardapio: number | null, codigo: string | null = null) =>
    (
      await q(
        `insert into produto_variacao (tenant_id, produto_id, nome, codigo, preco_venda, preco_cardapio) values ($1, $2, $3, $4, 32, $5) returning id`,
        [T, produtoId, nome, codigo, cardapio],
      )
    )[0].id as string;
  /** A linha como o servidor da loja ANTIGO manda (`select *` sem a coluna da 609). */
  const semAColuna = (l: Record<string, unknown>) => {
    const c: Record<string, unknown> = { ...l };
    delete c.preco_cardapio;
    return c;
  };
  /** A variação de hoje, apagada pela loja no instante `quando` (o `trocarVariacoes` antigo). */
  const apagadaPelaLoja = async (id: string, quando: Date) => {
    const l = JSON.parse(JSON.stringify((await q('select * from produto_variacao where id = $1', [id]))[0]));
    return semAColuna({ ...l, deleted_at: quando.toISOString(), updated_at: new Date(quando.getTime() + 1000).toISOString() });
  };
  /** A variação nova que a loja criou no instante `quando`, sem a coluna. */
  const novaDaLoja = (produtoId: string, nome: string, quando: Date, codigo: string | null = null): Record<string, unknown> =>
    semAColuna({
      id: randomUUID(),
      tenant_id: T,
      produto_id: produtoId,
      nome,
      codigo,
      preco_venda: '32',
      fator_ficha: '1',
      atributos: {},
      ativo: true,
      created_at: quando.toISOString(),
      updated_at: new Date(quando.getTime() + 1000).toISOString(),
      deleted_at: null,
    });
  const cardapioDe = async (id: string) => {
    const [l] = await q('select preco_cardapio::float as c from produto_variacao where id = $1', [id]);
    return l ? l.c : undefined;
  };
  const push = (linhas: any[]) => svc.push(ctx() as any, [{ tabela: 'produto_variacao', linhas } as any]);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new SyncService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste preço do cardápio da loja antiga')`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [
      SERVIDOR,
      T,
      'tok-servidor-' + SERVIDOR,
    ]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const tab of ['produto_variacao', 'produto', 'equipamento', 'sync_exclusao'])
      await q(`delete from ${tab} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it('a loja apaga e recria a variação no mesmo envio: a nova herda o preço do cardápio digital da apagada', async () => {
    const p = await produto('X-Burguer A');
    const v1 = await variacao(p, 'Duplo', 36);
    const agora = new Date();
    const v2 = novaDaLoja(p, 'Duplo', agora);
    const r: any = await push([await apagadaPelaLoja(v1, agora), v2]);
    expect(r.resultado.produto_variacao.aplicadas).toBe(2);
    expect(await cardapioDe(String(v2.id))).toBe(36);
    // A apagada continua com o dela (o UPDATE sem a coluna não a toca).
    expect(await cardapioDe(v1)).toBe(36);
  });

  it('a nova sobe antes da exclusão da de hoje: herda da viva, pelo nome sem diferença de maiúsculas e espaços', async () => {
    const p = await produto('X-Burguer B');
    await variacao(p, 'Duplo', 38);
    const v2 = novaDaLoja(p, '  duplo ', new Date());
    await push([v2]);
    expect(await cardapioDe(String(v2.id))).toBe(38);
  });

  it('sem par de nome, herda pelo mesmo código', async () => {
    const p = await produto('X-Burguer C');
    const v1 = await variacao(p, 'Duplo', 40, 'XB-D');
    const agora = new Date();
    const v2 = novaDaLoja(p, 'Duplo grande', agora, 'XB-D');
    await push([await apagadaPelaLoja(v1, agora), v2]);
    expect(await cardapioDe(String(v2.id))).toBe(40);
  });

  it('o servidor da loja que JÁ tem a coluna manda nulo: fica nulo (a pessoa deixou em branco)', async () => {
    const p = await produto('X-Burguer D');
    const v1 = await variacao(p, 'Duplo', 36);
    const agora = new Date();
    const v2: Record<string, unknown> = { ...novaDaLoja(p, 'Duplo', agora), preco_cardapio: null };
    await push([{ ...(await apagadaPelaLoja(v1, agora)), preco_cardapio: 36 }, v2]);
    expect(await cardapioDe(String(v2.id))).toBeNull();
  });

  it('a variação que JÁ existia aqui com o preço do cardápio em branco não herda (só a que nasceu pelo envio)', async () => {
    const p = await produto('X-Burguer E');
    const viva = await variacao(p, 'Duplo', null);
    const outra = await variacao(p, 'Duplo', 36);
    await q('update produto_variacao set deleted_at = now() where id = $1', [outra]);
    const l = JSON.parse(JSON.stringify((await q('select * from produto_variacao where id = $1', [viva]))[0]));
    await push([semAColuna({ ...l, preco_venda: '33', updated_at: new Date(Date.now() + 5000).toISOString() })]);
    expect(await cardapioDe(viva)).toBeNull();
  });

  it('não herda de outro produto, nem da variação apagada muito antes (fora dos 10 minutos)', async () => {
    const outroProduto = await produto('Outro');
    await variacao(outroProduto, 'Duplo', 50);
    const p = await produto('X-Burguer F');
    const velha = await variacao(p, 'Duplo', 44);
    await q(`update produto_variacao set deleted_at = now() - interval '3 days', created_at = now() - interval '9 days' where id = $1`, [velha]);
    const v2 = novaDaLoja(p, 'Duplo', new Date());
    await push([v2]);
    expect(await cardapioDe(String(v2.id))).toBeNull();
  });
});
