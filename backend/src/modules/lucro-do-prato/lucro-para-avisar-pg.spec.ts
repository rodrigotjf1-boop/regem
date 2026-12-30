import { inserir, receberNota } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { HOJE_DO_DESENHO } from './desenho-do-lucro.teste-spec';
import { LucroParaAvisarService } from './lucro-para-avisar.service';
import { abrirABancada, aoMeioDia, chegouANota, PIN, semearAntesDasNotas, servicosDo, URL_PG, type Bancada, type Desenho } from './lucro.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que o lucro de cada prato tem a avisar, no banco: a nota que chegou hoje, 05/01/2027, e os pratos que ela apertou. Só os fatos: a
// mensagem e quem a recebe estão nas provas do Mister (`mister-avisos-compras.spec.ts` e `mister-avisos-compras-pg.spec.ts`).

jest.setTimeout(180_000);
const comBanco = URL_PG ? describe : describe.skip;
const HOJE = HOJE_DO_DESENHO;
const em = (dia: string, minutos = 0): Date => new Date(new Date(aoMeioDia(dia)).getTime() + minutos * 60_000);

comBanco('o que o lucro de cada prato tem a avisar (Postgres)', () => {
  let b: Bancada;
  beforeAll(async () => {
    b = await abrirABancada('lucro_avisar');
  });
  afterAll(async () => {
    await b?.fechar();
  });

  /** A carne chega mais cara: o Executivo passa a custar 9,1% mais, e a loja avisa com 5%. */
  const comACarneCara = async (dia = HOJE): Promise<Desenho> => {
    const d = await semearAntesDasNotas(b);
    await b.q('insert into lucro_ajuste (tenant_id, limite_custo) values ($1, 5)', [d.t]);
    await chegouANota(b, d.t, d.loja, dia, { [d.insumo.Carne]: 12.21 });
    return d;
  };
  const daCarne = (d: Desenho, dia = HOJE) => ({ itemId: d.insumo.Carne, nome: 'Carne', dia, pct: 14 });
  const doExecutivo = (d: Desenho) => ({
    id: expect.any(String), tenantId: d.t, loja: { id: d.loja, nome: 'Loja Centro', fuso: 'America/Sao_Paulo', sozinha: true }, nome: expect.stringContaining('Executivo'), prato: d.id.exec,
    dia: HOJE, de: 1640, para: 1790, causas: [daCarne(d)], perdeEm: [], velho: false, sugestao: { lugar: 'ifood', de: 3690, para: 4090, deixa: 1243, volta: 46620, tambem: [] },
  });
  const itens = async (s: LucroParaAvisarService, t: string, agora = em(HOJE)): Promise<any[]> => (await s.ler([t], agora))!.pratos!.itens as any[];

  it('a nota que apertou o prato, com o preço que resolve, pela conta da tela; depois de dois dias, a tela basta', async () => {
    const d = await comACarneCara();
    const s = servicosDo(b).paraAvisar;
    // Antes de comparar, nada está guardado; quem lê compara.
    expect((await s.jaGuardadas([d.t], em(HOJE))).size).toBe(0);
    const [exec, ...mais] = await itens(s, d.t);
    expect([exec, mais]).toEqual([doExecutivo(d), []]);
    expect([...(await s.jaGuardadas([d.t], em(HOJE)))]).toEqual([[d.t, new Set([exec.id])]]);
    const dono = await d.casa.pessoa('Paula', 'presidente');
    const naTela: any = await servicosDo(b).tela.ler(dono, null);
    expect(naTela.pratos.find((p: any) => p.id === d.id.exec)).toMatchObject({ nome: exec.nome, sugestao: exec.sugestao, mudou: { de: exec.de, para: exec.para, aperta: true } });
    expect([(await itens(s, d.t, em('2027-01-07'))).length, (await itens(s, d.t, em('2027-01-08'))).length]).toEqual([1, 0]);
  });

  it('o que se resolveu some na volta seguinte: o preço mudou, a pessoa deixou assim ou a nota foi corrigida', async () => {
    const resolve: [string, (d: Desenho) => Promise<unknown>][] = [
      ['mudou o preço', async (d) => {
        const dono = await d.casa.pessoa('Paula', 'presidente', { pin: true });
        const { preco } = servicosDo(b);
        const previa: any = await preco.previa(dono, null, { mudancas: [{ prato: d.id.exec, lugar: 'ifood', para: 4090 }] });
        await preco.mudar(dono, null, { chave: d.t, mudancas: previa.pratos[0].gravar, pin: PIN });
      }],
      ['deixou assim', async (d) => servicosDo(b).tela.deixar(await d.casa.pessoa('Paula', 'presidente'), { prato: d.id.exec })],
      ['corrigiu a nota', (d) => b.q('update item_estoque set custo_medio = 10.71 where id = $1', [d.insumo.Carne])],
    ];
    for (const [como, resolver] of resolve) {
      const d = await comACarneCara();
      const s = servicosDo(b).paraAvisar;
      const antes = await itens(s, d.t);
      await resolver(d);
      expect([como, antes.length, await itens(s, d.t, em(HOJE, 1))]).toEqual([como, 1, []]);
    }
  });

  it('diz onde passou a perder, e só onde perde ainda hoje; com mais de uma loja, cada uma tem o seu', async () => {
    const d = await semearAntesDasNotas(b, ['Loja Centro', 'Loja Norte']);
    const [centro, norte] = d.casa.lojas;
    const seca = d.insumo['Carne-seca'];
    for (const loja of [centro, norte]) {
      await inserir(b.q, 'item_estoque_unidade', { tenant_id: d.t, item_id: seca, unidade_id: loja, custo_medio: 10 });
      await receberNota(b.q, d.t, loja, { fornecedor: null, dia: '2026-12-05', itens: [{ item: seca, quantidade: 10, custo: 10 }] });
    }
    const { custos, paraAvisar } = servicosDo(b);
    await custos.conferir([d.t], em('2026-12-17'));
    await chegouANota(b, d.t, norte, HOJE, { [seca]: 14 }, true);
    const doNorte = await itens(paraAvisar, d.t);
    expect(doNorte).toEqual([expect.objectContaining({ prato: d.id.escond, loja: expect.objectContaining({ id: norte, nome: 'Loja Norte', sozinha: false }), de: 2040, para: 2440 })]);
    expect(doNorte[0].perdeEm).toContain('ifood');
    // Com o preço do iFood a R$ 60,00, o prato continua apertado, mas não perde mais ali.
    await b.q('update produto set preco_ifood = 60 where id = $1', [d.id.escond]);
    expect((await itens(paraAvisar, d.t, em(HOJE, 1))).map((p) => [p.prato, p.perdeEm.includes('ifood')])).toEqual([[d.id.escond, false]]);
  });

  it('sem nada mudar, ninguém refaz a conta; o que mudou numa empresa não relê a outra; e o tempo de espera passa sem conta nenhuma', async () => {
    const [d, outra] = [await comACarneCara(), await comACarneCara()];
    const { custos, quadro } = servicosDo(b);
    const s = new LucroParaAvisarService(b.db, custos, quadro);
    await s.ler([d.t, outra.t], em(HOJE));
    await b.q(`update sync_marcador set mudou_em = now() - interval '1 hour' where tenant_id = any($1)`, [[d.t, outra.t]]);
    await s.ler([d.t, outra.t], em(HOJE, 1));

    const contas = jest.spyOn(quadro, 'ler');
    const velho = async (minuto: number) => (await s.ler([d.t, outra.t], em(HOJE, minuto)))!.pratos!.itens.map((p) => [p.tenantId === d.t, p.velho]).sort();
    expect([await velho(2), contas.mock.calls.length]).toEqual([[[false, false], [true, false]], 0]);
    // Quinze minutos no relógio do banco, que é o que grava a linha.
    await b.q(`update lucro_custo_mudou set criado_em = now() - interval '16 minutes' where tenant_id = $1`, [d.t]);
    expect([await velho(3), contas.mock.calls.length]).toEqual([[[false, false], [true, true]], 0]);
    await b.q('update item_estoque set custo_medio = custo_medio + 0.01 where id = $1', [d.insumo.Legumes]);
    await velho(4);
    expect([...new Set(contas.mock.calls.map(([t]) => t))]).toEqual([d.t]);
    contas.mockRestore();
  });

  it('a empresa que falha fica como "não li", e as outras saem; sem ler nada, ninguém conclui; desligada, não pergunta ao banco', async () => {
    const [ruim, boa] = [await comACarneCara(), await comACarneCara()];
    const { custos, quadro } = servicosDo(b);
    // A comparação já guardou as duas; só a conta de agora falha.
    await custos.conferir([ruim.t, boa.t], em(HOJE));
    const comFalha: any = { ler: (t: string, ...resto: [any, any]) => (t === ruim.t ? Promise.reject(new Error('fora do ar')) : quadro.ler(t, ...resto)) };
    const s = new LucroParaAvisarService(b.db, custos, comFalha);
    const avisos = jest.spyOn((s as any).log, 'warn').mockImplementation(() => undefined);
    expect(await s.ler([ruim.t, boa.t], em(HOJE))).toEqual({ pratos: { itens: [doExecutivo(boa)], naoLidas: [ruim.t] } });
    expect(avisos).toHaveBeenCalledTimes(1);

    const semBanco = new LucroParaAvisarService({ execute: () => Promise.reject(new Error('sem conexão')) } as any, { conferir: () => Promise.reject(new Error('sem conexão')) } as any, quadro);
    const calado = jest.spyOn((semBanco as any).log, 'warn').mockImplementation(() => undefined);
    expect([await semBanco.ler(null, em(HOJE)), (await semBanco.jaGuardadas(null, em(HOJE))).size]).toEqual([{ pratos: null }, 0]);
    const quantas = calado.mock.calls.length;
    delete process.env.LUCRO_DO_PRATO;
    expect([await semBanco.ler(null, em(HOJE)), (await semBanco.jaGuardadas(null, em(HOJE))).size, calado.mock.calls.length]).toEqual([null, 0, quantas]);
    process.env.LUCRO_DO_PRATO = '1';
  });
});
