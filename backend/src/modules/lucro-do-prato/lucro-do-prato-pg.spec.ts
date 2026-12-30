import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { HOJE_DO_DESENHO } from './desenho-do-lucro.teste-spec';
import { abrirABancada, PIN, recusado, semearODesenho, servicosDo, URL_PG, type Bancada, type Desenho } from './lucro.semente.teste-spec';
import type { TelaDoGerente, TelaDoLucro } from './tela-do-lucro';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A TELA "LUCRO DE CADA PRATO" no banco: a conta do desenho para o presidente; para o gerente, só o que falta fazer, até o presidente
// ligar; "Deixar assim"; a volta de cada prato; e a empresa do lado, que não vê nada.

const comBanco = URL_PG ? describe : describe.skip;
const hoje = HOJE_DO_DESENHO;

/** Todas as chaves de uma resposta, em qualquer profundidade. */
const chaves = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(chaves) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...chaves(x)]) : []);
const DO_LUCRO = /custo|sobr|taxa|imposto|pre[cç]o|margem|venda|total|volta|sugest|conta|centavos/i;

comBanco('a tela do lucro de cada prato, no banco', () => {
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  let d: Desenho;
  let presidente: AuthUser;
  let gerente: AuthUser;
  let gerenteSemValores: AuthUser;
  const outra = { loja: '' };

  const mudou = (loja: string, prato: string, dia: string, de: number, para: number, causa: Record<string, unknown>, perdeEm: string[] = [], t = d.t) =>
    inserir(b.q, 'lucro_custo_mudou', { tenant_id: t, unidade_id: loja, prato, dia, canal: 'balcao', de_centavos: de, para_centavos: para, causas: [causa], perde_em: perdeEm });
  const comAjuste = (valores: Record<string, unknown>) =>
    b.q(`insert into lucro_ajuste (tenant_id, gerente_ve, mostrar_tipos) values ($1, $2, $3)
         on conflict (tenant_id) do update set gerente_ve = excluded.gerente_ve, mostrar_tipos = excluded.mostrar_tipos`, [d.t, valores.gerenteVe ?? false, valores.mostrarTipos ?? true]);
  const doLucro = async (u: AuthUser, unidade: string | null = null) => {
    const t = await s.tela.ler(u, unidade, hoje);
    if (t.vista !== 'lucro') throw new Error('veio a vista do gerente');
    return t as TelaDoLucro;
  };
  const doPrato = (t: TelaDoLucro, id: string) => t.pratos.find((p) => p.id === id)!;

  beforeAll(async () => {
    b = await abrirABancada('lucro_tela');
    s = servicosDo(b);
    d = await semearODesenho(b, ['Loja Centro', 'Loja Praia']);
    outra.loja = d.casa.lojas[1];
    presidente = await d.casa.pessoa('Presidente', 'presidente', { pin: true });
    gerente = await d.casa.pessoa('Gerente', 'gerente', { unidade: d.loja, valores: true });
    gerenteSemValores = await d.casa.pessoa('Gerente sem valores', 'gerente', { unidade: d.loja });
    await mudou(d.loja, d.id.escond, '2026-12-18', 2040, 2150, { itemId: d.insumo['Carne-seca'], nome: 'Carne-seca', dia: '2026-12-18', pct: 11 }, ['ifood']);
    await mudou(d.loja, d.id.exec, '2026-12-29', 1640, 1790, { itemId: d.insumo.Carne, nome: 'Carne', dia: '2026-12-29', pct: 14 });
    await mudou(outra.loja, d.id.refri, '2026-12-30', 270, 290, { itemId: d.insumo['Insumo: Refrigerante lata'], nome: 'Refrigerante', dia: '2026-12-30', pct: 7 });
  }, 120_000);
  afterAll(() => b?.fechar(), 60_000);

  it('o presidente vê a conta do desenho: a faixa, o que pede uma decisão, quanto sobrou por lugar e cada prato', async () => {
    const t = await doLucro(presidente, d.loja);
    expect(t.perde).toEqual({ prato: d.id.escond, nome: 'Escondidinho', lugar: 'ifood', cada: 62, vendeu: 64, outros: 0 });
    expect(t.totais.lugares.map((l) => [l.lugar, l.sobrou, l.deCadaCem])).toEqual([['balcao', 1731182, 4937], ['cardapio', 500105, 4530], ['ifood', 753250, 3119], ['99food', 204305, 3510]]);
    expect([t.totais.sobrou, t.semCusto, t.tarefas, t.pode, t.precoDeTodas]).toEqual([3188842, 1, null, { mudar: true }, true]);
    expect(t.pedem.slice(0, 2)).toEqual([{ como: 'prejuizo', prato: d.id.escond }, { como: 'apertou', prato: d.id.exec }]);
    expect(t.pedem.at(-1)).toEqual({ como: 'parado', prato: d.id.salada });
    expect(doPrato(t, d.id.exec)).toMatchObject({
      nome: 'Executivo de carne', tipo: 'vs', resumo: { sobrou: 549149, media: 1191 }, sugestao: { lugar: 'ifood', de: 3690, para: 4090, volta: 46620 },
      mudou: { dia: '2026-12-29', de: 1640, para: 1790, causas: [{ nome: 'Carne', pct: 14 }], perdeEm: [], aperta: true }, preco: { subiu: '2026-04-06', meses: 8 }, volta: null, adiadoAte: null,
    });
    // O caldo, com o músculo sem custo, fica à vista e fora da soma.
    expect(doPrato(t, d.id.caldo)).toMatchObject({ tipo: 'custo', falta: { motivo: 'insumo', nomes: ['Músculo'], fichaId: d.ficha.caldo, ficha: 'Caldo do dia' }, resumo: null, vendeu: 64 });
    // Com todas as lojas, o que mudou na outra aparece também, e o preço é o de todas mesmo.
    const deTodas = await doLucro(presidente);
    expect([deTodas.lojas.map((l) => l.nome), deTodas.precoDeTodas, doPrato(deTodas, d.id.refri).mudou?.dia]).toEqual([['Loja Centro', 'Loja Praia'], false, '2026-12-30']);
    expect(doPrato(t, d.id.refri).mudou).toBeNull();
  });

  it('o gerente recebe só o que falta fazer na loja dele: nenhum custo, sobra, taxa nem preço, nem no nome das chaves', async () => {
    const esperado: TelaDoGerente = {
      vista: 'gerente', hoje, loja: 'Loja Centro',
      tarefas: [
        { tipo: 'ficha', prato: d.id.caldo, produtoId: d.id.caldo, nome: 'Caldo do dia', falta: { motivo: 'insumo', nomes: ['Músculo'], fichaId: d.ficha.caldo, ficha: 'Caldo do dia' } },
        { tipo: 'nota', itemId: d.insumo.Carne, insumo: 'Carne', dia: '2026-12-29', subiuPct: 14 },
        { tipo: 'nota', itemId: d.insumo['Carne-seca'], insumo: 'Carne-seca', dia: '2026-12-18', subiuPct: 11 },
      ],
    };
    const ver = async (quem: AuthUser) => {
      const t = await s.tela.ler(quem, d.loja, hoje);
      expect(t).toEqual(esperado);
      expect(chaves(t).filter((k) => DO_LUCRO.test(k))).toEqual([]);
    };
    // De fábrica, nenhum dos dois vê; ligado, quem não vê os valores em R$ continua sem ver.
    await ver(gerente);
    await ver(gerenteSemValores);
    await comAjuste({ gerenteVe: true });
    await ver(gerenteSemValores);
    await comAjuste({});
    await ver(gerente);
  });

  it('com o ajuste ligado, o gerente que vê os valores recebe a conta da loja dele, e nenhuma decisão de preço', async () => {
    await comAjuste({ gerenteVe: true });
    const t = await doLucro(gerente, d.loja);
    expect([t.lojas, t.pode, t.pedem, t.pedemMais, t.tarefas!.length]).toEqual([[{ id: d.loja, nome: 'Loja Centro' }], { mudar: false }, [], 0, 3]);
    expect(doPrato(t, d.id.exec).resumo).toMatchObject({ sobrou: 549149 });
    expect(t.pratos.every((p) => p.volta === null && p.adiadoAte === null)).toBe(true);
    await comAjuste({});
  });

  it('quem não é da gestão, o gerente sem loja e a empresa do lado não veem nada', async () => {
    for (const categoria of ['supervisao', 'execucao'])
      expect(await recusado(s.tela.ler(await d.casa.pessoa(categoria, categoria, { unidade: d.loja, valores: true }), d.loja, hoje))).toMatchObject({ status: 403, code: 'SO_GESTAO' });
    expect(await recusado(s.tela.ler(gerente, null, hoje))).toMatchObject({ status: 403, code: 'SEM_LOJA' });
    const vizinha = await b.novaEmpresa(['Loja do Lado']);
    const doLado = await vizinha.pessoa('Presidente do lado', 'presidente');
    const vazia = await doLucro(doLado);
    expect([vazia.pratos, vazia.pedem, vazia.totais.sobrou, vazia.lojas.map((l) => l.nome)]).toEqual([[], [], 0, ['Loja do Lado']]);
    expect(await recusado(s.tela.ler(doLado, d.loja, hoje))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
    expect(await recusado(s.tela.deixar(doLado, { prato: d.id.exec }, hoje))).toMatchObject({ status: 404, code: 'PRATO_NAO_ENCONTRADO' });
  });

  it('"Deixar assim" tira o prato do que pede por sete dias, sem mexer no preço nem na lista, e ele volta no dia combinado', async () => {
    expect(await recusado(s.tela.deixar(gerente, { prato: d.id.escond }, hoje))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
    expect(await s.tela.deixar(presidente, { prato: d.id.escond }, hoje)).toEqual({ prato: d.id.escond, ate: '2027-01-12' });
    const t = await doLucro(presidente, d.loja);
    expect([t.perde, t.pedem[0], doPrato(t, d.id.escond).tipo, doPrato(t, d.id.escond).adiadoAte]).toEqual([null, { como: 'apertou', prato: d.id.exec }, 'preju', '2027-01-12']);
    // Dizer de novo não vira outra linha; a trilha diz o prato e o dia, e nada do que ele custa.
    await s.tela.deixar(presidente, { prato: d.id.escond }, hoje);
    expect((await b.q('select count(*)::int as n from lucro_adiado where tenant_id = $1', [d.t]))[0].n).toBe(1);
    expect((await b.trilha(d.t, 'adiou_prato_no_lucro')).map((l) => [l.actor_id, l.entidade_id, l.detalhe])).toEqual(Array(2).fill([presidente.colaboradorId, d.id.escond, { nome: 'Escondidinho', ate: '2027-01-12' }]));
    const noDia = await s.tela.ler(presidente, d.loja, '2027-01-12');
    expect(noDia.vista === 'lucro' && doPrato(noDia, d.id.escond).adiadoAte).toBeNull();
    await b.q('delete from lucro_adiado where tenant_id = $1', [d.t]);
  });

  it('o prato que acabou de mudar de preço traz a volta; desfeita, ela some', async () => {
    const volta = async () => doPrato(await doLucro(presidente, d.loja), d.id.pudim).volta;
    expect(await volta()).toBeNull();
    const m = await s.preco.mudar(presidente, null, { chave: randomUUID(), pin: PIN, mudancas: [{ prato: d.id.pudim, lugar: 'ifood', de: 1500, para: 1600 }] });
    expect(await volta()).toEqual({ mudanca: m.id, ate: m.voltaAte });
    // A outra ação do mesmo prato fica por cima: é ela que se desfaz primeiro.
    const segunda = await s.preco.mudar(presidente, null, { chave: randomUUID(), pin: PIN, mudancas: [{ prato: d.id.pudim, lugar: 'ifood', de: 1600, para: 1700 }] });
    expect((await volta())!.mudanca).toBe(segunda.id);
    await s.preco.voltar(presidente, null, segunda.id, { chave: randomUUID(), pin: PIN, mudancas: [{ prato: d.id.pudim, lugar: 'ifood', de: 1700, para: 1600 }] });
    expect((await volta())!.mudanca).toBe(m.id);
    await s.preco.voltar(presidente, null, m.id, { chave: randomUUID(), pin: PIN, mudancas: [{ prato: d.id.pudim, lugar: 'ifood', de: 1600, para: 1500 }] });
    expect(await volta()).toBeNull();
  });

  it('desligada, nenhuma porta responde nem lê o banco', async () => {
    delete process.env.LUCRO_DO_PRATO;
    const quieto = servicosDo({ ...b, db: new Proxy({}, { get: () => () => { throw new Error('leu o banco'); } }) } as any);
    try {
      expect(quieto.tela.disponivel()).toEqual({ ligado: false });
      for (const porta of [() => quieto.tela.ler(presidente, null, hoje), () => quieto.tela.deixar(presidente, { prato: d.id.exec }, hoje), () => quieto.preco.previa(presidente, null, {}), () => quieto.preco.listar(presidente, {}), () => quieto.ajustes.ler(presidente)])
        expect(await recusado(porta())).toMatchObject({ status: 409, code: 'LUCRO_DESLIGADO' });
    } finally {
      process.env.LUCRO_DO_PRATO = '1';
    }
    expect(s.tela.disponivel()).toEqual({ ligado: true });
  });
});
