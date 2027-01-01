import { randomInt, randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { comCaminhoPorEmpresa } from '../../db/drizzle.module';
import { comEmpresaNoBanco, PoolComEmpresa } from '../../db/pool-com-empresa';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { bancoDaNuvem, type BancoDaNuvem } from '../dados-da-loja/banco-da-nuvem.teste-spec';
import { aCasa } from '../lucro-do-prato/lucro.semente.teste-spec';
import { HOJE } from './desenho-do-preparo.teste-spec';
import { PreparoParaAvisarService } from './preparo-para-avisar.service';
import { PreparoPeloMisterService } from './preparo-pelo-mister.service';
import { AGORA, as, comPreparo, inserir, recusado, semearODesenho, servicosDo, URL_PG, type Casa, type Desenho } from './preparo.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SEPARAÇÃO POR EMPRESA NO BANCO (mig 615), com todas as migrations de verdade: a lista, a gaveta, a prova e o abrir dão o mesmo resultado com ela
// ligada, cada tabela daqui tem a regra, e quem chega com a empresa errada não lê nem grava nada.
(URL_PG ? describe : describe.skip)('o quanto preparar com a separação por empresa ligada no banco', () => {
  jest.setTimeout(240_000);
  const NOME = `preparo_empresa_${process.pid}`;
  const chave = { QUANTO_PREPARAR: process.env.QUANTO_PREPARAR, EDGE_MODE: process.env.EDGE_MODE };
  let banco: BancoDaNuvem;
  let pool: Pool;
  let daEmpresa: PoolComEmpresa;
  let semEla: ReturnType<typeof servicosDo>;
  let comEla: ReturnType<typeof servicosDo>;
  let mister: { semEla: PreparoPeloMisterService; comEla: PreparoPeloMisterService };
  let avisa: { semEla: PreparoParaAvisarService; comEla: PreparoParaAvisarService };
  let d: Desenho;
  let outra: Casa;
  const q = async (texto: string, valores: unknown[] = []): Promise<any[]> => (await pool.query(texto, valores as any[])).rows;
  const novaEmpresa = async (nomes: readonly string[] = ['Loja Centro']): Promise<Casa> => {
    const t = randomUUID();
    await inserir(q, 'empresa', { id: t, nome: 'Rede de Teste' });
    const lojas: string[] = [];
    for (const nome of nomes) lojas.push(await inserir(q, 'unidade', { tenant_id: t, nome }));
    return comPreparo({ q, pool }, aCasa(q, t, lojas));
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    process.env.QUANTO_PREPARAR = '1';
    banco = await bancoDaNuvem('preparo');
    pool = new Pool({ connectionString: banco.url, max: 6, application_name: NOME });
    daEmpresa = new PoolComEmpresa({ connectionString: banco.url, max: 6, application_name: NOME });
    const porServicos = (db: any) => servicosDo({ db, auditoria: new AuditoriaService(db) });
    const deSempre = drizzle(pool, { schema }) as any;
    semEla = porServicos(deSempre);
    // Como no ar: o pedido com empresa vai pelo banco dela; a rotina, sem empresa, pela conexão de sempre.
    const pelaEmpresa = comCaminhoPorEmpresa(deSempre, drizzle(daEmpresa, { schema }) as any);
    comEla = porServicos(pelaEmpresa);
    const noMister = (db: any, s: typeof semEla) => new PreparoPeloMisterService(db, s.tela, s.abre, s.dito);
    mister = { semEla: noMister(deSempre, semEla), comEla: noMister(pelaEmpresa, comEla) };
    avisa = { semEla: new PreparoParaAvisarService(deSempre, semEla.contas), comEla: new PreparoParaAvisarService(pelaEmpresa, comEla.contas) };
    d = await semearODesenho({ q, pool, novaEmpresa }, randomInt(9_000_000, 9_900_000));
    outra = await novaEmpresa(['Loja da outra']);
  }, 400_000);
  afterAll(async () => {
    await pool?.end();
    await daEmpresa?.end();
    await banco?.fechar();
    for (const [k, v] of Object.entries(chave))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }, 60_000);

  it('cada tabela daqui tem a regra da empresa, e o caminho com ela está mesmo ligado', async () => {
    const tabelas = ['preparo_ajuste', 'preparo_dia', 'preparo_item', 'preparo_loja', 'preparo_previsao'];
    const regras = await q(`select tablename from pg_policies where schemaname = 'public' and tablename = any($1) and 'regem_rls' = any(roles) group by 1 order by 1`, [tabelas]);
    expect(regras.map((r) => r.tablename)).toEqual(tabelas);
    const quantas = (t: string) => comEmpresaNoBanco(t, async () => (await daEmpresa.query('select count(*)::int as n, current_user::text as papel from preparo_item')).rows[0]);
    expect([await quantas(d.t), await quantas(outra.t)]).toEqual([{ n: expect.any(Number), papel: 'regem_rls' }, { n: 0, papel: 'regem_rls' }]);
  });

  it('a lista, a gaveta, o previsto e real e os ajustes são os mesmos', async () => {
    const lista = await semEla.tela.lista(d.presidente, null, AGORA);
    expect(lista.itens.length).toBe(13);
    expect(lista.falharam).toEqual([]);
    const { loja, item } = lista.itens.find((l) => l.situacao === 'abrir')!;
    const ler = async (s: typeof semEla) => ({
      lista: await s.tela.lista(d.presidente, null, AGORA), doGerente: await s.tela.lista(d.gerente, d.lojas.n, AGORA), gaveta: await s.tela.item(d.presidente, loja, { loja, item }, AGORA),
      acertos: await s.tela.acertos(d.presidente, null, AGORA), ajustes: await s.ajustes.ler(d.presidente, null),
    });
    expect(await comEmpresaNoBanco(d.t, () => ler(comEla))).toEqual(await ler(semEla));
  });

  it('abrir as ordens, contar o que tem, anotar o dia e mudar os ajustes gravam pela empresa', async () => {
    const lista = await semEla.tela.lista(d.presidente, null, AGORA);
    const [um, dois] = lista.itens.filter((l) => l.situacao === 'abrir');
    const pedido = { itens: [{ loja: um.loja, item: um.item, fazer: um.fazer, quantidade: um.fazer }] };
    await comEmpresaNoBanco(d.t, async () => {
      expect((await comEla.abre.abrir(d.presidente, null, pedido, AGORA)).abertas).toMatchObject([{ loja: um.loja, item: um.item, quantidade: um.fazer }]);
      expect((await comEla.abre.abrir(d.presidente, null, pedido, AGORA)).jaEstavam).toHaveLength(1);
      expect(await comEla.dito.oQueTem(d.presidente, null, { loja: dois.loja, item: dois.item, quanto: 0 }, AGORA)).toEqual({ quanto: 0 });
      const { id } = await comEla.dito.anotar(d.presidente, null, { loja: um.loja, dia: '2027-06-10', tipo: 'fora', motivo: 'Festa ou show perto' }, AGORA);
      expect(await comEla.dito.desfazer(d.presidente, null, id)).toEqual({ ok: true });
      await comEla.ajustes.salvar(d.presidente, { folga: 10 });
    });
    const depois = await semEla.tela.lista(d.presidente, null, AGORA);
    const daLinha = (x: typeof um) => depois.itens.find((l) => l.loja === x.loja && l.item === x.item)!;
    expect(daLinha(um)).toMatchObject({ situacao: 'aberta', ordem: { quantidade: um.fazer, quantas: 1 } });
    expect(daLinha(dois)).toMatchObject({ temDeQuem: 'pessoa', tem: 0 });
    expect((await semEla.ajustes.ler(d.presidente, null)).valores.folga).toBe(10);
    expect(await q('select distinct tenant_id from ordem_producao where origem = $1', ['preparo'])).toEqual([{ tenant_id: d.t }]);
  });

  it('pelo Mister: o que se lê, se propõe e se avisa é o mesmo, e a ordem e a escolha de quem recebe gravam pela empresa', async () => {
    const VISTA = { valores: false };
    const gerente = { ...d.gerente, permissoes: { producao_kds: true } };
    const assuntos = [{}, { assuntoDoPreparo: 'conta', qualItem: 'hambúrguer' }, { assuntoDoPreparo: 'erros' }, { diaDoPreparo: 'amanha' }];
    const ler = async (m: PreparoPeloMisterService, a: PreparoParaAvisarService) => ({
      leituras: await Promise.all(assuntos.map((p) => m.consultar(d.presidente, null, p, VISTA, AGORA))),
      proposta: await m.preparar(gerente, d.lojas.n, 'preparo_abrir', { doPreparo: {} }, VISTA, AGORA),
      avisos: (await a.reler(d.t, AGORA))!.avisos,
    });
    const igual = await ler(mister.semEla, avisa.semEla);
    expect(igual.avisos.length).toBeGreaterThan(0);
    expect(await comEmpresaNoBanco(d.t, () => ler(mister.comEla, avisa.comEla))).toEqual(igual);
    // A leitura dos avisos é de todas as empresas: sai pela conexão de sempre, e cada aviso fica com a empresa dele.
    expect((await avisa.comEla.ler([d.t, outra.t], AGORA))!.empresas.find((e) => e.tenantId === d.t)!.avisos).toEqual(igual.avisos);

    const { proposta } = igual;
    if (!('ditado' in proposta)) throw new Error(JSON.stringify(proposta));
    const fazer = (chave: string, quando = AGORA) => mister.comEla.fazer(gerente, 'preparo_abrir', { lojaId: proposta.lojaId, ditado: proposta.ditado }, chave, quando);
    await comEmpresaNoBanco(d.t, async () => {
      // O dia virou entre a mensagem e o toque; até as 6h da manhã, ainda é o mesmo dia de trabalho.
      expect(await fazer('a', as('2027-06-12', '10:00'))).toEqual({ feito: false, texto: 'esta lista era de sexta, 11/06, e o dia já virou. Nada foi aberto.' });
      expect(await fazer('b', as('2027-06-12', '05:10'))).toMatchObject({ feito: true, texto: expect.stringMatching(/ordens abertas|Ordem aberta/) });
      expect(await fazer('c')).toMatchObject({ feito: true, texto: expect.stringMatching(/já estava/) });
      await comEla.ajustes.salvar(d.presidente, { presidenteRecebe: 'lista' });
    });
    expect((await semEla.ajustes.ler(d.presidente, null)).valores.presidenteRecebe).toBe('lista');
    expect(await q('select distinct tenant_id, unidade_id from ordem_producao where origem = $1 and unidade_id = $2', ['preparo', d.lojas.n])).toEqual([{ tenant_id: d.t, unidade_id: d.lojas.n }]);
  });

  it('com a empresa errada no banco, nem o id certo lê ou grava', async () => {
    const antes = await q('select count(*)::int as n from ordem_producao');
    await comEmpresaNoBanco(outra.t, async () => {
      expect(await recusado(comEla.tela.lista(d.presidente, null, AGORA))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
      expect(await recusado(comEla.abre.abrirUma(d.presidente, null, { loja: d.lojas.c, item: d.de.burger.item, quantidade: 5, motivo: 'Outro motivo', soHoje: false }, AGORA))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
      expect(await recusado(mister.comEla.consultar(d.presidente, null, {}, { valores: true }, AGORA))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
    });
    expect(await q('select count(*)::int as n from ordem_producao')).toEqual(antes);
  });

  it('a rotina, que é de todas as empresas, grava a previsão da empresa pela conexão de sempre', async () => {
    await q('delete from preparo_previsao where tenant_id = $1 and dia = $2', [d.t, HOJE]);
    await q('delete from preparo_loja where tenant_id = $1', [d.t]);
    const r = await comEla.rotina.volta(as(HOJE, '14:10'), d.t);
    expect(r.previu).toBeGreaterThan(0);
    const [{ n }] = await q('select count(*)::int as n from preparo_previsao where tenant_id = $1 and dia = $2', [d.t, HOJE]);
    expect(n).toBe(r.previu);
  });
});
