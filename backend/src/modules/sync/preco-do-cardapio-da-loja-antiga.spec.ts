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
  // A variação que já estava aqui (criada e mexida pela última vez há 1 hora): a exclusão que a loja manda com o `updated_at` do
  // instante do salvamento vence no LWW — sem a folga de antes (o `updated_at` 1 s depois da exclusão, o contrário da loja).
  const variacao = async (produtoId: string, nome: string, cardapio: number | null, codigo: string | null = null, atributos: object = {}) =>
    (
      await q(
        `insert into produto_variacao (tenant_id, produto_id, nome, codigo, preco_venda, preco_cardapio, atributos, created_at, updated_at)
         values ($1, $2, $3, $4, 32, $5, $6, now() - interval '1 hour', now() - interval '1 hour') returning id`,
        [T, produtoId, nome, codigo, cardapio, JSON.stringify(atributos)],
      )
    )[0].id as string;
  /**
   * O `deleted_at` que o `trocarVariacoes` da loja antiga grava (4ª revisão de 22/12/2026, achado 1): o `new Date()` do JS, alguns
   * milissegundos DEPOIS do `now()` do início da transação — que é o `updated_at` da apagada (o gatilho da mig 259) e o `created_at`
   * da que nasce nela.
   */
  const peloJs = (t: Date) => new Date(t.getTime() + 3);
  /**
   * A variação que já está aqui desde `quando` (criada e mexida pela última vez nesse instante): a exclusão que a loja manda
   * depois vence no LWW (3ª revisão, achado 1 — a inserida "agora" tinha o `updated_at` mais novo que a exclusão, que perdia, e a
   * variação ficava viva aqui).
   */
  const variacaoDeAntes = async (produtoId: string, nome: string, cardapio: number | null, quando: Date) =>
    (
      await q(
        `insert into produto_variacao (tenant_id, produto_id, nome, preco_venda, preco_cardapio, created_at, updated_at) values ($1, $2, $3, 32, $4, $5, $5) returning id`,
        [T, produtoId, nome, cardapio, quando.toISOString()],
      )
    )[0].id as string;
  /** A exclusão entrou aqui no instante `quando` (o push a aceitou)? */
  const apagadaEm = async (id: string) => {
    const [l] = await q('select deleted_at from produto_variacao where id = $1', [id]);
    return l?.deleted_at ? new Date(l.deleted_at).toISOString() : null;
  };
  /** A linha como o servidor da loja ANTIGO manda (`select *` sem a coluna da 609). */
  const semAColuna = (l: Record<string, unknown>) => {
    const c: Record<string, unknown> = { ...l };
    delete c.preco_cardapio;
    return c;
  };
  /**
   * A variação de hoje, apagada pela loja no salvamento do instante `quando` (o `trocarVariacoes` antigo), com os valores que a loja
   * grava de verdade: o `updated_at` = `quando` (o `now()` da transação, o MESMO `created_at` da nova) e o `deleted_at` alguns ms
   * depois (`peloJs`).
   */
  const apagadaPelaLoja = async (id: string, quando: Date) => {
    const l = JSON.parse(JSON.stringify((await q('select * from produto_variacao where id = $1', [id]))[0]));
    return semAColuna({ ...l, deleted_at: peloJs(quando).toISOString(), updated_at: quando.toISOString() });
  };
  /**
   * A variação nova que a loja criou no instante `quando`, sem a coluna. Viva, o `updated_at` é o `created_at` (os dois do
   * `defaultNow` da mesma inserção na loja); apagada depois num salvamento do instante `apagadaEm`, como em `apagadaPelaLoja`.
   */
  const novaDaLoja = (
    produtoId: string,
    nome: string,
    quando: Date,
    codigo: string | null = null,
    atributos: object = {},
    apagadaEm: Date | null = null,
  ): Record<string, unknown> =>
    semAColuna({
      id: randomUUID(),
      tenant_id: T,
      produto_id: produtoId,
      nome,
      codigo,
      preco_venda: '32',
      fator_ficha: '1',
      atributos,
      ativo: true,
      created_at: quando.toISOString(),
      updated_at: (apagadaEm ?? quando).toISOString(),
      deleted_at: apagadaEm ? peloJs(apagadaEm).toISOString() : null,
    });
  const minutos = (n: number) => n * 60_000;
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

  it('a antecessora IMEDIATA em branco vence: a nova fica em branco, nunca volta um preço mais antigo (2ª revisão, achado 1)', async () => {
    const p = await produto('X-Burguer G');
    const agora = new Date();
    // 12:00 — a loja recriou: a V0 (R$ 36) foi apagada; 12:03 — o dono deixou em branco o da V1 na nuvem.
    const v0 = await variacao(p, 'Duplo', 36);
    await q(`update produto_variacao set deleted_at = $2 where id = $1`, [v0, new Date(agora.getTime() - minutos(5)).toISOString()]);
    const v1 = await variacao(p, 'Duplo', null);
    // 12:05 — a loja recria de novo: a V1 (em branco) sobe apagada e nasce a V2.
    const v2 = novaDaLoja(p, 'Duplo', agora);
    await push([await apagadaPelaLoja(v1, agora), v2]);
    expect(await cardapioDe(String(v2.id))).toBeNull();
    // A V1 ainda viva aqui (a exclusão dela não subiu): também é ela a antecessora.
    const p2 = await produto('X-Burguer G2');
    const velha = await variacao(p2, 'Duplo', 36);
    await q(`update produto_variacao set deleted_at = $2 where id = $1`, [velha, new Date(agora.getTime() - minutos(3)).toISOString()]);
    await variacao(p2, 'Duplo', null);
    const nova = novaDaLoja(p2, 'Duplo', agora);
    await push([nova]);
    expect(await cardapioDe(String(nova.id))).toBeNull();
  });

  it('dois salvamentos sem internet, com mais de 10 min entre eles: a do meio chega apagada e herda, e a final herda PELA CADEIA (achado 2)', async () => {
    const p = await produto('X-Burguer H');
    const t1 = new Date(Date.now() - minutos(60)); // 19:10 — a 1ª edição: a V1 sai, nasce a V2
    const t2 = new Date(t1.getTime() + minutos(30)); // 19:40 — a 2ª edição: a V2 sai, nasce a V3
    // A V1 é de antes da 1ª edição (3ª revisão, achado 1: senão a exclusão dela perde no LWW, a V1 fica viva aqui e a V3 herda
    // direto dela — a cadeia nem roda).
    const v1 = await variacaoDeAntes(p, 'Duplo', 36, new Date(t1.getTime() - minutos(60 * 24)));
    const v2 = novaDaLoja(p, 'Duplo', t1, null, {}, t2);
    const v3 = novaDaLoja(p, 'Duplo', t2);
    // A internet volta: o estado final de cada linha, num envio só (a V3 antes da V2, para a ordem do lote não contar).
    const r: any = await push([await apagadaPelaLoja(v1, t1), v3, v2]);
    expect(r.resultado.produto_variacao.aplicadas).toBe(3);
    // A exclusão da V1 entrou: apagada às 19:10, fora dos 10 minutos da V3 (19:40) — a V3 só chega à V1 pela V2.
    expect(await apagadaEm(v1)).toBe(peloJs(t1).toISOString());
    expect(await cardapioDe(String(v2.id))).toBe(36);
    expect(await cardapioDe(String(v3.id))).toBe(36);
    // A cadeia também entre envios: a 3ª edição chega depois, sozinha.
    const t3 = new Date(t2.getTime() + minutos(15));
    const v4 = novaDaLoja(p, 'Duplo', t3);
    const v3Apagada = semAColuna({ ...v3, deleted_at: peloJs(t3).toISOString(), updated_at: t3.toISOString() });
    await push([v3Apagada, v4]);
    expect(await cardapioDe(String(v4.id))).toBe(36);
  });

  it('o envio em páginas leva a final ANTES da do meio: quando a do meio chega e herda, a final que já está aqui herda dela (3ª revisão, achado 2)', async () => {
    const p = await produto('X-Burguer I');
    const t1 = new Date(Date.now() - minutos(60)); // 19:10
    const t2 = new Date(t1.getTime() + minutos(30)); // 19:40
    const v1 = await variacaoDeAntes(p, 'Duplo', 36, new Date(t1.getTime() - minutos(60 * 24)));
    const v2 = novaDaLoja(p, 'Duplo', t1, null, {}, t2);
    const v3 = novaDaLoja(p, 'Duplo', t2);
    // Página 1: a exclusão da V1. Página 2: a V3 — o corte caiu no meio do grupo das 19:40 (a V2 apagada e a V3 nascida têm o
    // mesmo `updated_at` na loja, e o id aleatório desempata). Página 3: a V2 apagada.
    expect(((await push([await apagadaPelaLoja(v1, t1)])) as any).resultado.produto_variacao.aplicadas).toBe(1);
    expect(await apagadaEm(v1)).toBe(peloJs(t1).toISOString());
    await push([v3]);
    expect(await cardapioDe(String(v3.id))).toBeNull(); // ainda sem de quem herdar: a V1 saiu 30 min antes
    const r: any = await push([v2]);
    expect(r.resultado.produto_variacao.aplicadas).toBe(1);
    // 4ª revisão, achado 1: os valores REAIS da loja chegaram como vieram (o envio grava sem o gatilho): a V2 com o `updated_at` do
    // instante do salvamento e o `deleted_at` 3 ms depois; a V3 nascida no mesmo instante. A V3 viva NÃO é a antecessora da V2 —
    // nasceu na transação que a apagou —, mesmo com o `created_at` dela antes do `deleted_at` da V2.
    const instantes = async (id: unknown) =>
      (
        await q(
          `select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as c, to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as u,
                  to_char(deleted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as d from produto_variacao where id = $1`,
          [id],
        )
      )[0];
    expect(await instantes(v2.id)).toEqual({ c: t1.toISOString(), u: t2.toISOString(), d: peloJs(t2).toISOString() });
    expect(await instantes(v3.id)).toEqual({ c: t2.toISOString(), u: t2.toISOString(), d: null });
    expect(await cardapioDe(String(v2.id))).toBe(36);
    // A V2 herdou da V1 e passa para a frente: a V3, intocada desde que nasceu aqui, herda da V2.
    expect(await cardapioDe(String(v3.id))).toBe(36);

    // A sucessora MEXIDA aqui depois de nascer (o `updated_at` andou: alguém decidiu algo nela) não é tocada.
    const p2 = await produto('X-Burguer J');
    const w1 = await variacaoDeAntes(p2, 'Duplo', 36, new Date(t1.getTime() - minutos(60 * 24)));
    const w2 = novaDaLoja(p2, 'Duplo', t1, null, {}, t2);
    const w3 = novaDaLoja(p2, 'Duplo', t2);
    await push([await apagadaPelaLoja(w1, t1)]);
    await push([w3]);
    await q(`update produto_variacao set preco_venda = 33, updated_at = now() where id = $1`, [w3.id]);
    await push([w2]);
    expect(await cardapioDe(String(w2.id))).toBe(36);
    expect(await cardapioDe(String(w3.id))).toBeNull();
  });

  it('duas variações de MESMO nome: cada nova herda da sua, pelo código e, sem código, pelos atributos (achado 3)', async () => {
    const agora = new Date();
    // Pelo código (SKU).
    const p = await produto('Camiseta');
    const vp = await variacao(p, 'Camiseta', 50, 'CAM-P', { tamanho: 'P' });
    const vg = await variacao(p, 'Camiseta', 60, 'CAM-G', { tamanho: 'G' });
    const np = novaDaLoja(p, 'Camiseta', agora, 'CAM-P', { tamanho: 'P' });
    const ng = novaDaLoja(p, 'Camiseta', agora, 'CAM-G', { tamanho: 'G' });
    await push([await apagadaPelaLoja(vp, agora), await apagadaPelaLoja(vg, agora), ng, np]);
    expect(await cardapioDe(String(np.id))).toBe(50);
    expect(await cardapioDe(String(ng.id))).toBe(60);
    // Sem código: pelos atributos da grade.
    const z = await produto('Pizza');
    const m = await variacao(z, 'Pizza', 45, null, { tamanho: 'M' });
    const g = await variacao(z, 'Pizza', 55, null, { tamanho: 'G' });
    const nm = novaDaLoja(z, 'Pizza', agora, null, { tamanho: 'M' });
    const ngz = novaDaLoja(z, 'Pizza', agora, null, { tamanho: 'G' });
    await push([await apagadaPelaLoja(m, agora), await apagadaPelaLoja(g, agora), ngz, nm]);
    expect(await cardapioDe(String(nm.id))).toBe(45);
    expect(await cardapioDe(String(ngz.id))).toBe(55);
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
