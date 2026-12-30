import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { HOJE_DO_DESENHO } from './desenho-do-lucro.teste-spec';
import { InflacaoRotina } from './inflacao.rotina';
import { abrirABancada, PIN, recusado, semearODesenho, servicosDo, URL_PG, type Bancada, type Desenho } from './lucro.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O REAJUSTE DO ANO no banco: a leitura do IBGE uma vez por dia, a linha do cartão, a lista com o preço de cada lugar, "mudar 3" pela porta de
// sempre e a volta.

const comBanco = URL_PG ? describe : describe.skip;
const hoje = HOJE_DO_DESENHO;
const serie = (id: string, valor: string, mes = '202611') => ({ localidade: { id, nivel: { id: 'N7' }, nome: 'lugar' }, serie: { [mes]: valor } });
const resposta = (...series: unknown[]) => new Response(JSON.stringify([{ resultados: [{ series }] }]), { status: 200 });

comBanco('o reajuste do ano, no banco', () => {
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  let d: Desenho;
  let presidente: AuthUser;
  const guardada = () => b.q('select lugar, mes, centesimos from lucro_inflacao order by lugar');

  beforeAll(async () => {
    b = await abrirABancada('lucro_reajuste');
    s = servicosDo(b);
    d = await semearODesenho(b);
    presidente = await d.casa.pessoa('Presidente', 'presidente', { pin: true });
  }, 120_000);
  afterAll(() => b?.fechar(), 60_000);

  it('sem a inflação lida, nada é sugerido e o cartão não fala do reajuste', async () => {
    expect(await s.reajuste.ler(presidente, null, hoje)).toEqual({ inflacao: null, pratos: [], voltaAte: '2027-02-04' });
    const t: any = await s.tela.ler(presidente, null, hoje);
    expect(t.pedem.some((p: any) => p.como === 'reajuste')).toBe(false);
    // Fora do reajuste, os parados do grupo aparecem com o preço que eu poria.
    expect(t.pedem.filter((p: any) => p.como === 'pouco').map((p: any) => p.prato)).toEqual(expect.arrayContaining([d.id.batata, d.id.refri]));
  });

  it('a rotina lê uma vez por dia, para o Regem inteiro; o que não veio deixa o guardado como estava', async () => {
    const rotina = new InflacaoRotina(b.db);
    const pedidos: string[] = [];
    let volta: () => Response | null = () => resposta(serie('1', '6.00'), serie('3501', '6.50'));
    rotina.buscar = async (url) => (pedidos.push(url), volta());
    const envelhecer = (horas: number) => b.q('update lucro_inflacao set lido_em = lido_em - make_interval(hours => $1::int)', [horas]);

    expect(await rotina.volta()).toBe(2);
    expect(await rotina.volta()).toBe(0);
    expect(pedidos).toHaveLength(1);
    await envelhecer(21);
    volta = () => resposta(serie('1', '6.15'), serie('3501', '6.79'), serie('3301', '3.54'));
    expect(await rotina.volta()).toBe(3);
    const certa = [{ lugar: '1', mes: '2026-11', centesimos: 615 }, { lugar: '3301', mes: '2026-11', centesimos: 354 }, { lugar: '3501', mes: '2026-11', centesimos: 679 }];
    expect(await guardada()).toEqual(certa);

    await envelhecer(21);
    const avisos = jest.spyOn((rotina as any).log, 'warn').mockImplementation(() => undefined);
    const falhas: (() => Response | null)[] = [() => new Response('fora do ar', { status: 503 }), () => new Response('<html>', { status: 200 }), () => resposta(serie('3501', '9.99')), () => null, () => new Response('x'.repeat(300_000), { status: 200 })];
    for (const falha of falhas) {
      volta = falha;
      await rotina.rodar();
    }
    expect([avisos.mock.calls.length, await guardada()]).toEqual([falhas.length, certa]);
    // Desligada, nem pergunta.
    delete process.env.LUCRO_DO_PRATO;
    const antes = pedidos.length;
    await rotina.rodar();
    process.env.LUCRO_DO_PRATO = '1';
    expect(pedidos).toHaveLength(antes);
  });

  it('usa a inflação da cidade da loja, a do país quando não sabe a cidade, e a que o presidente escolheu', async () => {
    const qual = async () => (({ inflacao: i }) => i && [i.onde, i.centesimos, i.mes, i.porque])(await s.reajuste.ler(presidente, null, hoje));
    expect(await qual()).toEqual(['no país', 615, '2026-11', 'sem_cidade']);
    // A empresa de uma loja só: o cadastro fiscal sem loja é dela.
    await inserir(b.q, 'fiscal_config', { tenant_id: d.t, codigo_municipio: 3304557 });
    expect(await qual()).toEqual(['no Rio de Janeiro', 354, '2026-11', null]);
    await inserir(b.q, 'fiscal_config', { tenant_id: d.t, unidade_id: d.loja, codigo_municipio: 3550308 });
    expect(await qual()).toEqual(['em São Paulo', 679, '2026-11', null]);
    await b.q(`insert into lucro_ajuste (tenant_id, inflacao) values ($1, 'pais')`, [d.t]);
    expect(await qual()).toEqual(['no país', 615, '2026-11', null]);
    await b.q('delete from lucro_ajuste where tenant_id = $1', [d.t]);
  });

  it('o cartão chama os três do desenho, a lista traz o preço de cada lugar, e "mudar 3" muda todos pela porta de sempre; a volta devolve', async () => {
    const t: any = await s.tela.ler(presidente, null, hoje);
    expect(t.pedem.find((p: any) => p.como === 'reajuste')).toEqual({ como: 'reajuste', quantos: 3, nomes: ['Batata frita grande', 'Refrigerante lata', 'Suco de laranja'] });
    // Quem está no reajuste não pede outro preço por fora dele: sobra só o executivo.
    expect(t.pedem.filter((p: any) => p.como === 'pouco')).toEqual([{ como: 'pouco', prato: d.id.exec }]);

    const { pratos } = await s.reajuste.ler(presidente, null, hoje);
    expect(pratos.map((p) => [p.prato, p.preco.subiu, p.preco.meses, p.volta])).toEqual([[d.id.batata, '2025-11-03', 14, 51950], [d.id.refri, '2025-12-01', 13, 35780], [d.id.suco, '2026-01-02', 12, 30865]]);
    const corpo = { chave: randomUUID(), pin: PIN, mudancas: pratos.flatMap((p) => p.gravar) };
    expect(await recusado(s.preco.mudar(presidente, null, corpo))).toMatchObject({ code: 'FRASE_ERRADA' });
    const m = await s.preco.mudar(presidente, null, { ...corpo, frase: 'mudar 3' });
    const precos = async () => (await b.q('select preco_venda::float8 as b, preco_cardapio::float8 as c, preco_ifood::float8 as i, preco_99::float8 as n from produto where id = any($1::uuid[]) order by nome', [[d.id.batata, d.id.refri, d.id.suco]])).map((p) => [p.b, p.c, p.i, p.n]);
    expect(await precos()).toEqual([[23.5, null, 23.5, 23.5], [8, null, 8.5, 8.5], [13, null, 14, 14]]);
    // Mudou agora: ninguém mais está parado há um ano.
    expect((await s.reajuste.ler(presidente, null)).pratos).toEqual([]);

    const previa = await s.preco.previaDaVolta(presidente, null, m.id, {});
    expect([previa.quantos, previa.frase, previa.ficam]).toEqual([3, 'voltar 3', []]);
    await s.preco.voltar(presidente, null, m.id, { chave: randomUUID(), pin: PIN, frase: previa.frase, mudancas: previa.pratos.flatMap((p) => p.gravar) });
    expect(await precos()).toEqual([[22, null, 22, 22], [7.5, null, 7.9, 7.9], [12, null, 13, 13]]);
  });

  it('só o presidente vê o reajuste, e só o da empresa dele', async () => {
    const gerente = await d.casa.pessoa('Gerente', 'gerente', { unidade: d.loja, valores: true });
    expect(await recusado(s.reajuste.ler(gerente, d.loja, hoje))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
    const vizinha = await b.novaEmpresa();
    const doLado = await vizinha.pessoa('Presidente do lado', 'presidente');
    // A cidade de uma empresa não serve à outra.
    expect(await s.reajuste.ler(doLado, null, hoje)).toMatchObject({ inflacao: { onde: 'no país', porque: 'sem_cidade' }, pratos: [] });
    expect(await recusado(s.reajuste.ler(doLado, d.loja, hoje))).toMatchObject({ code: 'LOJA_NAO_ENCONTRADA' });
  });
});
