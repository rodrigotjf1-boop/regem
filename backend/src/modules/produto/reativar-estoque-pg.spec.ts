import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from '../fichas/fichas.service';
import { ProdutoService } from './produto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "REATIVAR ESTOQUE" (`permiteNegativo`) — contra Postgres (TEST_PG_URL), com o serviço de verdade.
//
// EST-R1-27 (auditoria do Estoque, 04/12/2026): o cadastro do produto (permite negativo, sem pausa por estoque) e a pausa de
// CADA LOJA (`produto_pausa_estoque`) eram duas gravações soltas. Uma falha de gravação DEPOIS do cadastro e ANTES das pausas
// deixava o produto liberado (saldo negativo permitido) com as duas lojas ainda pausadas — o cardápio da loja seguia
// escondendo o produto que a tela dizia "reativado". Agora as duas vão na MESMA transação: falhou, nada muda; a nova tentativa
// faz tudo, e a resposta traz quantas lojas foram liberadas, lido depois do commit.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('reativar-estoque-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

// O texto de um `sql` do drizzle (só os pedaços fixos) — para achar a gravação da pausa por loja.
const textoDoSql = (q: any): string =>
  (q?.queryChunks ?? []).map((c: any) => (Array.isArray(c?.value) ? c.value.join('') : '')).join('');

// O banco de verdade, mas a gravação da pausa por loja falha — pelo `execute` cru ou pelo `update` do drizzle, também dentro
// de uma transação (o `tx` recebe o mesmo embrulho).
const comFalhaNaPausaDaLoja = (base: any): any =>
  new Proxy(base, {
    get(alvo, prop) {
      if (prop === 'transaction')
        return (fn: (tx: any) => Promise<unknown>, ...resto: any[]) => alvo.transaction((tx: any) => fn(comFalhaNaPausaDaLoja(tx)), ...resto);
      if (prop === 'execute')
        return async (q: any) => {
          if (/update produto_pausa_estoque/.test(textoDoSql(q))) throw new Error('falha de gravação simulada (pausa da loja)');
          return alvo.execute(q);
        };
      if (prop === 'update')
        return (tabela: any) => {
          if (tabela === schema.produtoPausaEstoque) throw new Error('falha de gravação simulada (pausa da loja)');
          return alvo.update(tabela);
        };
      const v = Reflect.get(alvo, prop);
      return typeof v === 'function' ? v.bind(alvo) : v;
    },
  });

descrever('reativar estoque: cadastro e pausas de todas as lojas na mesma gravação (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const flash = { flashProdutos: async () => undefined };
  const novoServico = (banco: any) => new (ProdutoService as any)(banco, auditoria, flash, new FichasService(banco)) as ProdutoService;
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['produto_pausa_estoque', 'produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  it('falha depois do cadastro e antes das pausas não deixa o produto liberado com as lojas pausadas; a nova tentativa libera as duas (EST-R1-27)', async () => {
    const t = (await q(`insert into empresa (nome) values ('teste reativar estoque') returning id`))[0].id as string;
    empresas.push(t);
    const lojas: string[] = [];
    for (const nome of ['Loja A de teste', 'Loja B de teste'])
      lojas.push((await q(`insert into unidade (tenant_id, nome) values ($1,$2) returning id`, [t, nome]))[0].id as string);
    const p = (await q(
      `insert into produto (tenant_id, nome, controla_estoque, permite_negativo, pausado_estoque, pausa_motivo, disponivel_cardapio)
       values ($1,'Produto pausado de teste',true,false,true,'Sem estoque',false) returning id`,
      [t],
    ))[0].id as string;
    for (const u of lojas)
      await q(
        `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo, updated_at)
         values (gen_random_uuid(),$1,$2,$3,true,'Sem estoque', now() - interval '1 hour')`,
        [t, p, u],
      );
    const estado = async () => ({
      produto: (await q(`select permite_negativo, pausado_estoque, disponivel_cardapio from produto where id = $1`, [p]))[0],
      lojasPausadas: Number((await q(`select count(*) as n from produto_pausa_estoque where produto_id = $1 and pausado`, [p]))[0].n),
    });

    // 1) a gravação da pausa da loja falha: nada muda — nem o cadastro
    await expect(novoServico(comFalhaNaPausaDaLoja(db)).permiteNegativo(t, p, true)).rejects.toThrow('falha de gravação simulada');
    expect(await estado()).toEqual({
      produto: { permite_negativo: false, pausado_estoque: true, disponivel_cardapio: false },
      lojasPausadas: 2,
    }); // visto pelo auditor: o cadastro liberado (permite negativo) e as duas lojas pausadas

    // 2) a nova tentativa libera o cadastro e as duas lojas, e diz quantas
    const r: any = await novoServico(db).permiteNegativo(t, p, true);
    expect(r).toMatchObject({ ok: true, permiteNegativo: true, lojasLiberadas: 2 });
    expect(await estado()).toEqual({
      produto: { permite_negativo: true, pausado_estoque: false, disponivel_cardapio: true },
      lojasPausadas: 0,
    });
    // a pausa desfeita anda o `updated_at` (desce ao servidor da loja pelo sync)
    const recentes = await q(`select count(*) as n from produto_pausa_estoque where produto_id = $1 and updated_at > now() - interval '5 minutes'`, [p]);
    expect(Number(recentes[0].n)).toBe(2);

    // 3) desmarcar volta ao controle normal sem mexer nas lojas
    expect(await novoServico(db).permiteNegativo(t, p, false)).toMatchObject({ ok: true, permiteNegativo: false, lojasLiberadas: 0 });
    expect((await estado()).produto.permite_negativo).toBe(false);
  });

  it('produto de outra empresa ou inexistente: 404 sem mexer em nada', async () => {
    const t = (await q(`insert into empresa (nome) values ('teste reativar estoque 404') returning id`))[0].id as string;
    empresas.push(t);
    await expect(novoServico(db).permiteNegativo(t, '00000000-0000-4000-8000-000000000000', true)).rejects.toThrow('Produto não encontrado');
  });
});
