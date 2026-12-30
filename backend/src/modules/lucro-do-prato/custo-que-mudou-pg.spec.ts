import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { inserir, receberNota } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { CustoQueMudouService } from './custo-que-mudou.service';
import { abrirABancada, aoMeioDia, chegouANota, recusado, semearAntesDasNotas, servicosDo, URL_PG, type Bancada, type Desenho } from './lucro.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O custo que mudou na nota, no banco: a nota de compra chega, o custo médio anda, e o prato que apertou ganha a linha com o antes e o
// depois. É a loja do desenho um mês antes: a carne ainda a R$ 10,71, e o Executivo a R$ 16,40.

jest.setTimeout(180_000);
const comBanco = URL_PG ? describe : describe.skip;
const em = (dia: string): Date => new Date(aoMeioDia(dia));

comBanco('o custo que mudou na nota (Postgres)', () => {
  let b: Bancada;
  beforeAll(async () => {
    b = await abrirABancada('custo_mudou');
  });
  afterAll(async () => {
    await b?.fechar();
  });

  const chegou = (t: string, loja: string, dia: string, itens: Record<string, number>, naLoja = false): Promise<void> => chegouANota(b, t, loja, dia, itens, naLoja);
  const linhas = (t: string) =>
    b.q(`select m.unidade_id as loja, m.prato, m.dia::text as dia, m.de_centavos as de, m.para_centavos as para, m.causas, m.perde_em, m.conferido_por_nome as conferiu
           from lucro_custo_mudou m where m.tenant_id = $1 order by m.criado_em, m.prato`, [t]);
  const antesDasNotas = (nomes?: string[]): Promise<Desenho> => semearAntesDasNotas(b, nomes);

  it('a nota do desenho: o que apertou ganha o antes, o depois e o insumo que puxou; a tela pede a decisão, e o gerente confere a nota', async () => {
    const d = await antesDasNotas();
    const s = servicosDo(b);
    await b.q(`update item_estoque set nome_comercial = 'Carne bovina resfriada' where id = $1`, [d.insumo.Carne]);
    await b.q('insert into lucro_ajuste (tenant_id, limite_custo) values ($1, 5)', [d.t]);
    // De 20,40 para 21,50 são 5,4%, e no iFood ele passa a dar prejuízo.
    await chegou(d.t, d.loja, '2026-12-18', { [d.insumo['Carne-seca']]: 11.1 });
    await s.custos.conferir([d.t], em('2026-12-18'));
    await chegou(d.t, d.loja, '2026-12-29', { [d.insumo.Carne]: 12.21 });
    await s.custos.conferir([d.t], em('2026-12-29'));
    const seca = { itemId: d.insumo['Carne-seca'], nome: 'Carne-seca', dia: '2026-12-18', pct: 11 };
    const carne = { itemId: d.insumo.Carne, nome: 'Carne bovina resfriada', dia: '2026-12-29', pct: 14 };
    expect(await linhas(d.t)).toEqual([
      { loja: d.loja, prato: d.id.escond, dia: '2026-12-18', de: 2040, para: 2150, causas: [seca], perde_em: ['ifood'], conferiu: null },
      { loja: d.loja, prato: d.id.exec, dia: '2026-12-29', de: 1640, para: 1790, causas: [carne], perde_em: [], conferiu: null },
    ]);

    const dono = await d.casa.pessoa('Paula', 'presidente');
    const tela: any = await s.tela.ler(dono, null);
    expect(tela.pedem.slice(0, 2)).toEqual([{ como: 'prejuizo', prato: d.id.escond }, { como: 'apertou', prato: d.id.exec }]);
    expect(tela.pratos.find((p: any) => p.id === d.id.exec).mudou).toEqual({ dia: '2026-12-29', de: 1640, para: 1790, causas: [carne], perdeEm: [], aperta: true });

    const gerente = await d.casa.pessoa('Gil', 'gerente', { unidade: d.loja });
    const notas = async () => ((await s.tela.ler(gerente, d.loja)) as any).tarefas.filter((x: any) => x.tipo === 'nota');
    expect(await notas()).toEqual([
      { tipo: 'nota', itemId: carne.itemId, insumo: carne.nome, dia: carne.dia, subiuPct: 14 }, { tipo: 'nota', itemId: seca.itemId, insumo: 'Carne-seca', dia: seca.dia, subiuPct: 11 },
    ]);
    // "Está certo": some da lista, o custo fica, e dizer de novo dá no mesmo.
    for (let vez = 0; vez < 2; vez++) expect(await s.custos.conferirNota(gerente, d.loja, { itemId: carne.itemId, dia: carne.dia })).toEqual({ itemId: carne.itemId, dia: carne.dia });
    expect((await notas()).map((n: any) => n.insumo)).toEqual(['Carne-seca']);
    expect((await linhas(d.t))[1]).toMatchObject({ de: 1640, para: 1790, causas: [{ ...carne, certo: true }], conferiu: 'Gil' });
    expect(await b.trilha(d.t, 'conferiu_nota_no_lucro')).toEqual([{ actor_id: gerente.colaboradorId, entidade_id: carne.itemId, detalhe: { insumo: carne.nome, dia: carne.dia } }]);

    expect(await recusado(s.custos.conferirNota(gerente, d.loja, { itemId: carne.itemId, dia: '2026-12-28' }))).toMatchObject({ status: 404, code: 'NOTA_NAO_ENCONTRADA' });
    expect(await recusado(s.custos.conferirNota(gerente, d.loja, { itemId: carne.itemId, dia: carne.dia, certo: true }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
    const supervisor = await d.casa.pessoa('Sol', 'supervisao', { unidade: d.loja });
    expect(await recusado(s.custos.conferirNota(supervisor, d.loja, { itemId: seca.itemId, dia: seca.dia }))).toMatchObject({ status: 403, code: 'SO_GESTAO' });
  });

  it('a nota digitada errado aperta o prato; corrigida, ele para de pedir preço novo, e a conferência sai da lista do gerente', async () => {
    const d = await antesDasNotas();
    const s = servicosDo(b);
    // R$ 15,00 no lugar de R$ 10,71: o Executivo vai a R$ 20,69.
    await chegou(d.t, d.loja, '2026-12-29', { [d.insumo.Carne]: 15 });
    await s.custos.conferir([d.t], em('2026-12-29'));
    const dono = await d.casa.pessoa('Paula', 'presidente');
    const gerente = await d.casa.pessoa('Gil', 'gerente', { unidade: d.loja });
    const agora = async () => {
      const [tela, dele]: any[] = [await s.tela.ler(dono, null), await s.tela.ler(gerente, d.loja)];
      return [tela.pedem.some((p: any) => p.como === 'apertou'), tela.pratos.find((p: any) => p.id === d.id.exec).mudou, dele.tarefas.filter((x: any) => x.tipo === 'nota').length];
    };
    const mudou = { dia: '2026-12-29', de: 1640, para: 2069, causas: [expect.objectContaining({ nome: 'Carne', pct: 40 })], perdeEm: expect.any(Array) };
    expect(await agora()).toEqual([true, { ...mudou, aperta: true }, 1]);
    // A correção devolve o custo médio, e não é uma alta nova.
    await b.q('update item_estoque set custo_medio = 10.71 where id = $1', [d.insumo.Carne]);
    await s.custos.conferir([d.t], em('2026-12-30'));
    expect([await linhas(d.t), await agora()]).toEqual([[expect.objectContaining({ para: 2069 })], [false, { ...mudou, aperta: false }, 0]]);
  });

  it('no limite de fábrica, 9,1% ainda não avisa, e a alta fica somando; o custo corrigido à mão entra sem aviso', async () => {
    const d = await antesDasNotas();
    const s = servicosDo(b);
    await chegou(d.t, d.loja, '2026-12-29', { [d.insumo.Carne]: 12.21 });
    await s.custos.conferir([d.t], em('2026-12-29'));
    expect(await linhas(d.t)).toEqual([]);
    const base = async () => (await b.q('select insumos from lucro_custo_base where unidade_id = $1 and prato = $2', [d.loja, d.id.exec]))[0].insumos[d.insumo.Carne];
    expect(await base()).toMatchObject({ custo: 12.21, antes: 10.71 });
    // R$ 1,00 à mão no arroz, e mais uma nota da carne: de 17,40 (16,40 e o R$ 1,00) para 19,40.
    await b.q('update item_estoque set custo_medio = custo_medio + 1 where id = $1', [d.insumo['Arroz, feijão e salada']]);
    await s.custos.conferir([d.t], em('2026-12-30'));
    expect(await linhas(d.t)).toEqual([]);
    await chegou(d.t, d.loja, '2027-01-04', { [d.insumo.Carne]: 12.71 });
    await s.custos.conferir([d.t], em('2027-01-04'));
    expect(await linhas(d.t)).toMatchObject([{ prato: d.id.exec, dia: '2027-01-04', de: 1740, para: 1940, causas: [{ nome: 'Carne', dia: '2027-01-04', pct: 4 }] }]);
    expect(await base()).toEqual({ custo: 12.71, notas: expect.any(String) });
  });

  it('com várias lojas, só aperta onde a nota mudou o custo; o gerente da outra não tem o que conferir', async () => {
    const d = await antesDasNotas(['Loja Centro', 'Loja Norte']);
    const [centro, norte] = d.casa.lojas;
    const s = servicosDo(b);
    for (const loja of [centro, norte]) {
      await inserir(b.q, 'item_estoque_unidade', { tenant_id: d.t, item_id: d.insumo['Carne-seca'], unidade_id: loja, custo_medio: 10 });
      await receberNota(b.q, d.t, loja, { fornecedor: null, dia: '2026-12-05', itens: [{ item: d.insumo['Carne-seca'], quantidade: 10, custo: 10 }] });
    }
    await s.custos.conferir([d.t], em('2026-12-17'));
    await chegou(d.t, centro, '2026-12-18', { [d.insumo['Carne-seca']]: 14 }, true);
    await s.custos.conferir([d.t], em('2026-12-18'));
    expect(await linhas(d.t)).toMatchObject([{ loja: centro, prato: d.id.escond, de: 2040, para: 2440 }]);
    const daNota = { itemId: d.insumo['Carne-seca'], dia: '2026-12-18' };
    const doNorte = await d.casa.pessoa('Nina', 'gerente', { unidade: norte });
    expect(await recusado(s.custos.conferirNota(doNorte, norte, daNota))).toMatchObject({ status: 404 });
    // De outra empresa, a mesma nota não existe.
    const outra = await b.novaEmpresa();
    expect(await recusado(s.custos.conferirNota(await outra.pessoa('Rui', 'presidente'), null, daNota))).toMatchObject({ status: 404 });
  });

  it('duas cópias da API olhando juntas gravam uma linha só', async () => {
    const d = await antesDasNotas();
    await chegou(d.t, d.loja, '2026-12-18', { [d.insumo['Carne-seca']]: 14 });
    const [uma, outra] = [servicosDo(b).custos, servicosDo(b).custos];
    // As duas leram a mesma base e param na mesma linha antes de gravar.
    const r = await b.comTudoNaFila(
      (c) => c.query('select 1 from lucro_custo_base where unidade_id = $1 for update', [d.loja]), 2, () => [uma.conferir([d.t], em('2026-12-18')), outra.conferir([d.t], em('2026-12-18'))],
    );
    expect(r).toEqual([{ status: 'fulfilled', value: [] }, { status: 'fulfilled', value: [] }]);
    expect(await linhas(d.t)).toHaveLength(1);
  });

  it('a empresa que falha não para as outras, e nada dela é gravado', async () => {
    const [ruim, boa] = [await antesDasNotas(), await antesDasNotas()];
    for (const d of [ruim, boa]) await chegou(d.t, d.loja, '2026-12-18', { [d.insumo['Carne-seca']]: 14 });
    const { quadro } = servicosDo(b);
    let quebrado = true;
    const comFalha: any = { ler: (t: string, ...resto: [any, any]) => (quebrado && t === ruim.t ? Promise.reject(new Error('fora do ar')) : quadro.ler(t, ...resto)) };
    const custos = new CustoQueMudouService(b.db, comFalha, b.auditoria);
    const avisos = jest.spyOn((custos as any).log, 'warn').mockImplementation(() => undefined);
    expect(await custos.conferir([ruim.t, boa.t], em('2026-12-18'))).toEqual([ruim.t]);
    expect(avisos).toHaveBeenCalledTimes(1);
    expect([await linhas(ruim.t), await linhas(boa.t)]).toMatchObject([[], [{ prato: boa.id.escond }]]);
    // Na volta seguinte, com a validade vencida, ela entra; a que já foi olhada não ganha outra linha.
    quebrado = false;
    expect(await custos.conferir([ruim.t, boa.t], new Date(em('2026-12-18').getTime() + 61 * 60_000))).toEqual([]);
    expect([(await linhas(ruim.t)).length, (await linhas(boa.t)).length]).toEqual([1, 1]);
  });

  it('o custo e as notas saem do mesmo retrato; o número de instruções não cresce com os pratos; e sem mudança ninguém relê', async () => {
    const ditas: string[] = [];
    const db: any = drizzle(b.pool, { schema, logger: { logQuery: (texto) => void ditas.push(texto.replace(/\s+/g, ' ').trim()) } });
    const { custos } = servicosDo({ ...b, db, auditoria: new AuditoriaService(db) });
    const volta = async (t: string, dia: string): Promise<string[]> => {
      ditas.length = 0;
      expect(await custos.conferir([t], em(dia))).toEqual([]);
      return [...ditas];
    };
    const d = await antesDasNotas();
    // Numa nota só, um prato; na outra, os dez que têm custo.
    const insumos = [...new Set(Object.values(d.insumo))].filter((id) => id !== d.insumo['Músculo']);
    await chegou(d.t, d.loja, '2026-12-05', Object.fromEntries(insumos.map((id) => [id, 1])));
    await volta(d.t, '2026-12-17');
    await chegou(d.t, d.loja, '2026-12-18', { [d.insumo['Carne-seca']]: 9 });
    const um = await volta(d.t, '2026-12-18');
    await chegou(d.t, d.loja, '2026-12-19', Object.fromEntries(insumos.map((id) => [id, 15])));
    const todos = await volta(d.t, '2026-12-19');
    expect(await b.q('select dia::text as dia, count(*)::int as n from lucro_custo_mudou where tenant_id = $1 group by 1 order by 1', [d.t])).toEqual([{ dia: '2026-12-18', n: 1 }, { dia: '2026-12-19', n: 10 }]);
    expect(todos).toHaveLength(um.length);

    const [de, ate] = [um.findIndex((x) => x.startsWith('begin')), um.indexOf('commit')];
    expect(um[de]).toBe('begin isolation level repeatable read read only');
    const noRetrato = um.slice(de, ate).join('\n');
    for (const trecho of ['from item_estoque_unidade', 'from movimento_estoque m', 'from lucro_custo_base', 'from "ficha_ingrediente"']) expect(noRetrato).toContain(trecho);
    // Passados os dois minutos da mudança, só a pergunta barata: a marca fica a mesma.
    await b.q(`update sync_marcador set mudou_em = now() - interval '1 hour' where tenant_id = $1`, [d.t]);
    await volta(d.t, '2026-12-19');
    expect(await volta(d.t, '2026-12-19')).toHaveLength(1);
  });

  it('desligada, a rotina não pergunta nada ao banco', async () => {
    const custos = new CustoQueMudouService({ execute: () => { throw new Error('leu o banco'); } } as any, null as any, null as any);
    const erros = jest.spyOn((custos as any).log, 'warn').mockImplementation(() => undefined);
    delete process.env.LUCRO_DO_PRATO;
    await custos.rodar();
    expect(erros).not.toHaveBeenCalled();
    process.env.LUCRO_DO_PRATO = '1';
    await custos.rodar();
    expect(erros).toHaveBeenCalledTimes(1);
    expect(await recusado(new CustoQueMudouService(null as any, null as any, null as any).conferirNota({ tenantId: randomUUID(), categoria: 'execucao' } as any, null, {}))).toMatchObject({ code: 'SO_GESTAO' });
  });
});
