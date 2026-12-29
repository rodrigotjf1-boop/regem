import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { repetirNaCorridaDeCatalogo } from '../../../common/corrida-de-catalogo';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import * as schema from '../../../db/schema';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ComprasService } from '../../compras/compras.service';
import { AbatimentoDaContaService } from '../../contas-a-pagar/abatimento-da-conta.service';
import { cnpjDeTeste, emDias, montarContas, PIN, PIN_ERRADO, URL_PG, type EmpresaDeTeste } from '../../contas-a-pagar/contas-pg.teste-spec';
import { GravacaoDasContas } from '../../contas-a-pagar/gravacao-das-contas.service';
import { ComprasPinService } from '../compras-pin.service';
import { aParteDaNuvem, deram, inserir, recusa, type LojaDoPrototipo } from '../compras-prontas.semente.teste-spec';
import { insumo } from '../compras-prontas.teste-spec';
import { FotosDeMentira } from '../envio/envio.bancada.teste-spec';
import { ABATER } from './diferenca.textos';
import { DiferencasService } from './diferencas.service';
import type { DiferencaNaGaveta } from './diferencas.telas';
import { em, naDoca, type Doca } from './entregas.bancada.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CRÉDITO QUE O FORNECEDOR CONFIRMOU, ABATIDO NA CONTA A PAGAR (F4, CF-11; migs 613 e 635) contra Postgres de verdade. O que se prova: só com
// a confirmação escrita e o PIN do presidente; só o valor a pagar muda, nas duas tabelas juntas, e nada é pago; nunca mais do que falta pagar,
// nunca em conta paga, nunca duas vezes, nem com dois aparelhos ao mesmo tempo; desfazer devolve o valor; e a conta que já nasceu pelo que
// chegou não perde de novo o que faltou. As diferenças e a cobrança estão em `diferencas-pg.spec.ts`. Tudo inventado.
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('credito-na-conta-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const AGORA = em('2027-01-12T07:00');
const LIMPAR = ['movimento_estoque', 'compra_item', 'compra_lista', 'recebimento_item', 'recebimento', 'item_conversao', 'item_estoque'];

descrever('o crédito na conta a pagar (Postgres)', () => {
  const c = montarContas('credito');
  const { q } = c;
  const antes = process.env.COMPRAS_PRONTAS;
  /** `auditoria`: a de mentira anota o que se registrou; a de verdade grava pela conexão de quem a chama. */
  const montar = (db: any, auditoria: any = c.auditoria): DiferencasService => {
    const gravacao = db === c.db ? c.gravacao : new GravacaoDasContas(db, c.quemRecebe, c.financeiro, c.fornecedores, auditoria);
    return new DiferencasService(db, auditoria, new ComprasPinService(db, auditoria), new FotosDeMentira() as any, new AbatimentoDaContaService(gravacao));
  };
  const s = montar(c.db);
  const compras = new ComprasService(c.db, { emit: () => true } as any, c.auditoria);
  let e: EmpresaDeTeste;
  let p: LojaDoPrototipo;
  let doca: Doca;

  beforeAll(async () => {
    await c.subir();
    await c.aplicar(['461_calendario_da_loja.sql', '470_pulso_eventos_e_clima.sql', '623_pedido_pronto_e_precos.sql']);
    await repetirNaCorridaDeCatalogo(() => c.pool.query(aParteDaNuvem()));
    process.env.COMPRAS_PRONTAS = '1';
    e = await c.novaEmpresa();
    const [serra, horti] = [await c.fornecedor(e, { nome: 'Frigorífico Serra Azul', cnpj: cnpjDeTeste(71) }), await c.fornecedor(e, { nome: 'Hortifrúti Vale Verde', cnpj: cnpjDeTeste(72) })];
    await q(`update fornecedor set contato = 'Denise' where id = $1`, [serra]);
    const item: Record<string, string> = {};
    for (const chave of ['blend', 'frango', 'tomate', 'cebola']) {
      const i = insumo(chave);
      item[chave] = await inserir(q, 'item_estoque', { tenant_id: e.t, unidade_id: e.centro, nome: i.nome, unidade_medida: i.un });
      await inserir(q, 'item_conversao', { tenant_id: e.t, item_id: item[chave], unidade_de: i.emb, fator: i.por, unidade_para: i.un });
    }
    p = { centro: e.centro, norte: e.praia, fornecedor: { serra, horti } as any, item, comanda: new Map() };
    doca = naDoca(q, e.t, p, () => e.paulo);
  });
  afterAll(async () => {
    if (antes === undefined) delete process.env.COMPRAS_PRONTAS;
    else process.env.COMPRAS_PRONTAS = antes;
    for (const t of LIMPAR) await q(`delete from ${t} where tenant_id = $1`, [e?.t]).catch(() => undefined);
    await c.descer();
  });

  beforeEach(async () => {
    process.env.CONTAS_CONFERIDAS = '1';
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);
    for (const t of ['compra_diferenca', 'compra_rascunho', 'compra_pin', 'conta_pagar', 'lancamento_caixa', 'titulo_financeiro', ...LIMPAR.slice(0, 5)]) await q(`delete from ${t} where tenant_id = $1`, [e.t]);
    c.auditados.length = 0;
  });
  afterEach(() => jest.restoreAllMocks());

  // ─── Os passos de cada teste ─────────────────────────────────────────────

  type DaConta = { nome?: string; vence?: string; de?: 'serra' | 'horti'; loja?: string; status?: string; recorrencia?: string };
  /** Uma conta em aberto dele, como o Financeiro a guarda. Devolve o id do título: é o que a tela tem antes da conferência. */
  const conta = (centavos: number, o: DaConta = {}): Promise<string> =>
    inserir(q, 'titulo_financeiro', {
      tenant_id: e.t, unidade_id: o.loja ?? e.centro, tipo: 'pagar', descricao: o.nome ?? 'Boleto da carne', valor: centavos / 100, vencimento: o.vence ?? '2027-02-05', status: o.status ?? 'aberto',
      categoria: 'fornecedor', fornecedor_id: p.fornecedor[o.de ?? 'serra'], recorrencia: o.recorrencia ?? 'nenhuma',
    });
  const ver = (id: string, quem = e.paulo) => s.ver(quem, e.centro, id, AGORA);
  const passo = async (qual: 'conferir' | 'falo' | 'responder' | 'acertar', id: string, corpo: object = {}) => s[qual](e.paulo, e.centro, id, { versao: (await ver(id)).versao, ...corpo }, AGORA);
  /** A única diferença ainda sem conferir. */
  const aberta = async (): Promise<string> => (await s.listar(e.paulo, e.centro, AGORA)).itens.filter((i) => i.situacao === 'cobrar')[0].id;
  const confirmou = async (id: string, texto = 'Conferi aqui, foi isso mesmo. Pode descontar no boleto.'): Promise<DiferencaNaGaveta> => {
    await passo('falo', id);
    return passo('responder', id, { diz: 'desconto', texto, dia: '2027-01-11' });
  };
  /** O blend do desenho: a nota 9.106 cobrou 40 kg, a balança disse 38,2, e a Serra Azul mandou descontar R$ 60,66. */
  const oBlend = async (nota = '9.106'): Promise<DiferencaNaGaveta> => {
    await doca.pedido('serra', '2027-01-08T07:52', [{ item: 'blend', pediu: 40, veio: 38.2, motivo: 'parcial' }], { nota });
    const id = await aberta();
    await passo('conferir', id, { notaIgual: 'pedido' });
    return confirmou(id);
  };
  const CREDITO = 6_066;
  const daTela = (g: DiferencaNaGaveta, contaId: string) => g.contas?.itens.find((x) => x.id === contaId);
  const abater = (g: DiferencaNaGaveta, contaId: string, mais: object = {}, quem = e.paulo, quemFaz = s) =>
    quemFaz.abater(quem, e.centro, g.id, { versao: g.versao, contaId, contaVersao: daTela(g, contaId)?.versao ?? '0.0', pin: PIN, ...mais }, AGORA);
  const desfazer = (g: DiferencaNaGaveta, mais: object = {}, quem = e.paulo, quemFaz = s) => quemFaz.desfazerAbate(quem, e.centro, g.id, { versao: g.versao, pin: PIN, ...mais }, AGORA);
  /** O que as duas tabelas dizem da conta, em centavos: elas nunca discordam. */
  const vale = async (titulo: string): Promise<number> => {
    const [t] = await q('select round(valor * 100)::int as titulo, status from titulo_financeiro where id = $1', [titulo]);
    const [k] = await q('select valor_centavos::int as valor from conta_pagar where titulo_id = $1', [titulo]);
    if (k) expect(k.valor).toBe(t.titulo);
    return t.titulo;
  };
  const trilha = (titulo: string) =>
    q('select e.acao, e.detalhe from conta_pagar_evento e join conta_pagar k on k.id = e.conta_id where k.titulo_id = $1 order by e.criado_em, e.id', [titulo]);
  const errosDePin = async () => Number((await q('select coalesce(sum(erros), 0) as n from compra_pin where tenant_id = $1', [e.t]))[0].n);
  const nadaFoiPago = async () => expect(await q('select count(*)::int as n from lancamento_caixa where tenant_id = $1', [e.t])).toEqual([{ n: 0 }]);

  // ─── O caminho certo ─────────────────────────────────────────────────────

  it('só o valor a pagar muda, na conta que ela escolheu, com o PIN; e desfazer devolve o valor', async () => {
    const boleto = await conta(200_500);
    const g = await oBlend();
    expect(g).toMatchObject({ situacao: 'abater', valorCentavos: CREDITO, acoes: ['conferir', 'foto', 'ler_a_resposta', 'abater', 'acertar'] });
    expect(g.contas).toEqual({
      aviso: null,
      itens: [{ id: boleto, versao: expect.any(String), nome: 'Boleto da carne', vence: 'Vence em 05/02', hojeCentavos: 200_500, ficaCentavos: 194_434, desta: false, porQueNao: null }],
    });

    const feita = await abater(g, boleto);
    expect(feita).toMatchObject({ situacao: 'acertada', selo: 'Acertada', sub: 'Abatida na conta em 12/01', contas: null, acoes: ['desfazer'] });
    expect(await vale(boleto)).toBe(194_434);
    const [abateu] = (await trilha(boleto)).filter((x) => x.acao === 'abateu');
    expect(abateu.detalhe).toEqual({ diferenca: g.id, motivo: 'veio menos', entrega: '2027-01-08', nota: '9.106', deCentavos: 200_500, paraCentavos: 194_434 });
    await nadaFoiPago();
    // O mesmo toque de novo, com o que ela tinha na tela: já está feito, sem gastar o PIN nem descontar outra vez.
    expect(await abater(g, boleto, { pin: PIN_ERRADO })).toMatchObject({ versao: feita.versao });
    expect([await vale(boleto), await errosDePin()]).toEqual([194_434, 0]);

    // Desfazer: o valor volta, e a diferença volta a esperar o desconto.
    await recusa(desfazer(feita, { pin: undefined }), 'FALTA_PIN');
    const voltou = await desfazer(feita);
    expect(voltou).toMatchObject({ situacao: 'abater', valorCentavos: CREDITO, contas: { itens: [{ hojeCentavos: 200_500, ficaCentavos: 194_434 }] } });
    expect(await vale(boleto)).toBe(200_500);
    expect((await trilha(boleto)).map((x) => x.acao).slice(-2)).toEqual(['abateu', 'desfez_abatimento']);
    // E de novo, com a conta que já tem a linha da conferência.
    await abater(voltou, voltou.contas!.itens[0].id);
    expect(await vale(boleto)).toBe(194_434);
    // A auditoria não leva o valor: nem todos que a leem podem ver.
    const dela = c.auditados.filter((a) => /abat/.test(a.acao));
    expect(dela.map((a) => [a.acao, a.tipo])).toEqual([['abateu_credito_na_conta', 'financeiro'], ['desfez_abatimento_na_conta', 'financeiro'], ['abateu_credito_na_conta', 'financeiro']]);
    expect(semSorteio(dela)).not.toMatch(/6066|60,66|2005|1944|descontar/);
  });

  // ─── O que não abate ─────────────────────────────────────────────────────

  it('sem a confirmação escrita guardada, não abate; nem quem não é presidente, nem sem o PIN certo', async () => {
    const boleto = await conta(200_500);
    await doca.pedido('serra', '2027-01-08T07:52', [{ item: 'blend', pediu: 40, veio: 38.2, motivo: 'parcial' }], { nota: '9.106' });
    const id = await aberta();
    await passo('conferir', id, { notaIgual: 'pedido' });
    // Ela falou com ele, e ele ainda não escreveu nada.
    const soConversa = await passo('falo', id);
    expect(soConversa.contas).toBeNull();
    await recusa(abater(soConversa, boleto), 'NAO_CABE');
    // Ele prometeu para a próxima entrega: também não é desconto nesta conta.
    const naProxima = await passo('responder', id, { diz: 'proxima', texto: 'Acerto na próxima.', dia: '2027-01-11' });
    await recusa(abater(naProxima, boleto), 'NAO_CABE');
    const g = await passo('responder', id, { diz: 'desconto', texto: 'Pode descontar.', dia: '2027-01-11' });
    await recusa(abater(g, boleto, {}, { ...e.gerson, permissoes: { estoque: { ver: true, criar: true }, ver_financeiro: true } } as any), 'SO_PRESIDENTE');
    await recusa(abater(g, boleto, { pin: undefined }), 'FALTA_PIN');
    await recusa(abater(g, boleto, { pin: PIN_ERRADO }), 'PIN_ERRADO');
    expect([await vale(boleto), await errosDePin()]).toEqual([200_500, 1]);
    // Sem a conferência das contas ligada: a tela mostra o valor e o caminho, e a porta não faz.
    delete process.env.CONTAS_CONFERIDAS;
    const desligada = await ver(g.id);
    expect(desligada.contas).toEqual({ aviso: ABATER.semAConferencia(CREDITO), itens: [] });
    await recusa(abater(g, boleto), 'CONTAS_DESLIGADAS');
    await recusa(desfazer(g), 'CONTAS_DESLIGADAS');
    expect(await vale(boleto)).toBe(200_500);
  });

  it('ele confirmou o valor de antes: com outro número, a resposta dele deixa de valer, e não se abate', async () => {
    const boleto = await conta(200_500);
    const g = await oBlend();
    expect(g.perguntas).toEqual([expect.objectContaining({ falta: 'nota', situacao: 'respondida', texto: expect.stringContaining('a resposta dele deixa de valer') })]);
    // A mesma resposta de novo não muda nada.
    expect(await passo('conferir', g.id, { notaIgual: 'pedido' })).toMatchObject({ situacao: 'abater', versao: g.versao });
    const outra = await passo('conferir', g.id, { nota: { n: 45, em: 'unidade' } });
    expect(outra).toMatchObject({ situacao: 'cobrada', escreveu: null, contas: null });
    expect(outra.valorCentavos).toBeGreaterThan(CREDITO);
    await recusa(abater(outra, boleto), 'NAO_CABE');
    expect(await vale(boleto)).toBe(200_500);
    expect(c.auditados.filter((a) => a.acao === 'conferiu_diferenca').pop().detalhe).toMatchObject({ sobre: 'nota', pedeAConfirmacaoDeNovo: true });
    // Ele confirma o valor de agora, e aí sim.
    const deNovo = await passo('responder', g.id, { diz: 'desconto', texto: 'Certo, desconta os 45.', dia: '2027-01-12' });
    expect(deNovo).toMatchObject({ situacao: 'abater', valorCentavos: outra.valorCentavos });
  });

  it('nunca acima do que falta pagar, nem em conta paga, segurada, que se repete, de outro fornecedor ou de outra loja', async () => {
    const [serve, menor, igual, deTodoMes] = [await conta(200_500), await conta(5_000, { nome: 'Boleto pequeno', vence: '2027-01-20' }), await conta(CREDITO, { nome: 'Do mesmo valor', vence: '2027-01-21' }),
      await conta(90_000, { nome: 'Aluguel do freezer', vence: '2027-01-22', recorrencia: 'mensal' })];
    const [paga, doOutro, daPraia, cancelada] = [await conta(300_000, { nome: 'A de dezembro', status: 'pago' }), await conta(300_000, { de: 'horti' }), await conta(300_000, { loja: e.praia }), await conta(300_000, { status: 'cancelado' })];
    // Metade já foi paga: o que conta é o que falta.
    const emParte = await conta(10_000, { nome: 'Pago em parte', vence: '2027-01-23' });
    await inserir(q, 'lancamento_caixa', { tenant_id: e.t, unidade_id: e.centro, tipo: 'saida', valor: 50, titulo_id: emParte });
    const g = await oBlend();
    expect(g.contas!.itens.map((x) => [x.nome, x.hojeCentavos, x.porQueNao])).toEqual([
      ['Boleto pequeno', 5_000, 'Falta pagar R$ 50,00 nesta conta, menos do que o crédito. Escolha outra.'],
      ['Do mesmo valor', CREDITO, 'O crédito é igual ao que falta pagar nesta conta: combine com ele e descarte a conta em Financeiro › Contas a pagar.'],
      ['Aluguel do freezer', 90_000, 'Esta conta se repete, e o desconto valeria para todas. Escolha outra.'],
      ['Pago em parte', 5_000, 'Falta pagar R$ 50,00 nesta conta, menos do que o crédito. Escolha outra.'],
      ['Boleto da carne', 200_500, null],
    ]);
    for (const naoServe of [menor, igual, deTodoMes, emParte, paga, doOutro, daPraia]) await recusa(abater(g, naoServe), 'CONTA_NAO_SERVE');
    await recusa(abater(g, cancelada), 'CONTA_NAO_SERVE');
    await recusa(abater(g, randomUUID()), 'CONTA_NAO_ENCONTRADA');
    // O valor mudou no Financeiro depois que ela abriu.
    await q(`update titulo_financeiro set valor = 1990, updated_at = clock_timestamp() where id = $1`, [serve]);
    await recusa(abater(g, serve), 'CONTA_MUDOU');
    // Nenhuma recusa gastou tentativa do PIN, e nenhum valor mudou.
    expect(await errosDePin()).toBe(0);
    expect(await Promise.all([serve, menor, igual, deTodoMes, emParte, paga, doOutro, daPraia].map(vale))).toEqual([199_000, 5_000, CREDITO, 90_000, 10_000, 300_000, 300_000, 300_000]);
  });

  it('a que está segurada por suspeita não recebe desconto antes de alguém liberar', async () => {
    // Os boletos dele são de R$ 100, e este veio de R$ 900: a conferência o segura, e ele aparece aqui com o porquê.
    await c.pagou(e, p.fornecedor.serra, { banco: '001', centavos: 10_000, vezes: 3 });
    const segurada = await c.lancar(e.paulo, null, { lojaId: e.centro, valor: 900, vencimento: emDias(5), fornecedorId: p.fornecedor.serra });
    expect(segurada.situacao).toBe('segurada');
    const g = await oBlend();
    expect(g.contas!.itens).toEqual([expect.objectContaining({ id: segurada.id, porQueNao: 'Esta cobrança está segurada por suspeita. Confira antes em Financeiro › Contas a pagar.' })]);
    await recusa(abater(g, segurada.id), 'CONTA_NAO_SERVE');
  });

  // ─── A conta do próprio recebimento ──────────────────────────────────────

  it('a conta que nasceu deste recebimento já vem pelo que chegou: o que faltou não sai dela outra vez', async () => {
    const pedido: any = await compras.createLista(e.t, {
      nome: 'Carne para sexta', fornecedorId: p.fornecedor.serra, itens: [{ itemId: p.item.blend, quantidade: 40, custoUnitario: 33.7 }, { itemId: p.item.frango, quantidade: 30, custoUnitario: 21.5 }],
    } as any, e.centro);
    const { itens }: any = await compras.getLista(e.t, pedido.id, e.centro);
    const linha = (chave: string) => itens.find((x: any) => x.itemId === p.item[chave]).id;
    await compras.receber(e.t, pedido.id, e.paulo.colaboradorId, {
      notaRef: '9.106', itens: [{ compraItemId: linha('blend'), qtdRecebida: 38.2, divergencia: 'parcial' }, { compraItemId: linha('frango'), qtdRecebida: 30, divergencia: 'danificado' }],
    } as any, e.centro);
    await doca.noDia(pedido.id, '2027-01-08T07:52');
    const [{ id: dela }] = await q(`select id::text as id from titulo_financeiro where tenant_id = $1 and origem = 'compra' and origem_id = $2`, [e.t, pedido.id]);
    expect(await vale(dela)).toBe(193_234);

    // Faltou 1,8 kg: a conta já nasceu sem ele.
    const [blend, frango] = (await s.listar(e.paulo, e.centro, AGORA)).itens.sort((a, b) => a.produto.localeCompare(b.produto));
    await passo('conferir', blend.id, { notaIgual: 'pedido' });
    const doQueFaltou = await confirmou(blend.id);
    expect(doQueFaltou.contas!.itens).toEqual([expect.objectContaining({ id: dela, desta: true, porQueNao: ABATER.jaPeloQueChegou })]);
    await recusa(abater(doQueFaltou, dela), 'CONTA_NAO_SERVE');

    // Já o que chegou e não serve está na conta, e sai dela.
    await passo('conferir', frango.id, { naoServe: { n: 5, em: 'unidade' } });
    const doQueNaoServe = await confirmou(frango.id);
    expect(doQueNaoServe).toMatchObject({ valorCentavos: 10_750, contas: { itens: [{ id: dela, porQueNao: null, ficaCentavos: 182_484 }] } });
    await abater(doQueNaoServe, dela);
    expect(await vale(dela)).toBe(182_484);

    // O boleto dele veio com o valor cheio, e alguém pôs esse valor na conta: agora o que faltou está nela.
    await q('update titulo_financeiro set valor = $2, updated_at = clock_timestamp() where id = $1', [dela, (193_234 + CREDITO - 10_750) / 100]);
    await q('update conta_pagar set valor_centavos = $2 where titulo_id = $1', [dela, 193_234 + CREDITO - 10_750]);
    const agora = await ver(blend.id);
    expect(agora.contas!.itens[0].porQueNao).toBeNull();
    await abater(agora, agora.contas!.itens[0].id);
    expect(await vale(dela)).toBe(182_484);
  });

  // ─── Ao mesmo tempo ──────────────────────────────────────────────────────

  const presoNoTitulo = 'select 1 from titulo_financeiro where id = $1 for update';

  it('dois aparelhos ao mesmo tempo, no mesmo crédito: ele sai uma vez só', async () => {
    const boleto = await conta(200_500);
    const g = await oBlend();
    const r = await c.juntos(presoNoTitulo, [boleto], [() => abater(g, boleto), () => abater(g, boleto, {}, e.pedro)]);
    expect(deram(r)).toEqual(['fez', 'fez']);
    expect(await vale(boleto)).toBe(194_434);
    expect((await trilha(boleto)).filter((x) => x.acao === 'abateu')).toHaveLength(1);
  });

  it('o mesmo crédito em duas contas ao mesmo tempo: só na que chegou primeiro', async () => {
    const [um, dois] = [await conta(200_500), await conta(300_000, { nome: 'O outro boleto', vence: '2027-02-12' })];
    const g = await oBlend();
    // Os dois param na vez da loja: quem passa abate, e o outro vê a diferença como ela ficou.
    const r = await c.juntos(`select pg_advisory_xact_lock(hashtext($1), 0)`, [`pedido-pronto:${e.centro}`], [() => abater(g, um), () => abater(g, dois, {}, e.pedro)]);
    expect(deram(r).sort()).toEqual(['DIFERENCA_MUDOU', 'fez']);
    const [ficouUm, ficouDois] = [await vale(um), await vale(dois)];
    expect([200_500 - ficouUm, 300_000 - ficouDois].sort((a, b) => a - b)).toEqual([0, CREDITO]);
    const recusado = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(recusado.reason.getResponse().details.diferenca).toMatchObject({ id: g.id, situacao: 'acertada' });
  });

  it('dois créditos na mesma conta: o segundo confere o valor de agora antes de descontar', async () => {
    const boleto = await conta(10_000);
    const [um, dois] = [await oBlend('9.106'), await oBlend('9.120')];
    const r = await c.juntos(presoNoTitulo, [boleto], [() => abater(um, boleto), () => abater(dois, boleto, {}, e.pedro)]);
    // O segundo vê que a conta já não é a que ele olhava. Não cabem os dois em R$ 100,00: ela nunca fica com menos do que se deve.
    expect(deram(r).sort()).toEqual(['CONTA_MUDOU', 'fez']);
    expect(await vale(boleto)).toBe(10_000 - CREDITO);
    const sobrou = (await s.listar(e.paulo, e.centro, AGORA)).itens.find((i) => i.situacao === 'abater')!;
    expect((await ver(sobrou.id)).contas!.itens[0].porQueNao).toBe('Falta pagar R$ 39,34 nesta conta, menos do que o crédito. Escolha outra.');
  });

  it('a conta paga enquanto ela digitava o PIN não recebe desconto', async () => {
    const boleto = await conta(200_500);
    const g = await oBlend();
    const r = await c.juntos(`update titulo_financeiro set status = 'pago', updated_at = clock_timestamp() where id = $1`, [boleto], [() => abater(g, boleto)]);
    expect(deram(r)).toEqual(['CONTA_NAO_SERVE']);
    expect(await vale(boleto)).toBe(200_500);
    expect(await ver(g.id)).toMatchObject({ situacao: 'abater', contas: { aviso: ABATER.nenhuma, itens: [] } });
  });

  // ─── Desfazer ────────────────────────────────────────────────────────────

  it('paga com o desconto, o valor não volta; descartada, só a diferença volta a esperar', async () => {
    const boleto = await conta(200_500);
    const feita = await oBlend().then((g) => abater(g, boleto));
    await q(`update titulo_financeiro set status = 'pago', updated_at = clock_timestamp() where id = $1`, [boleto]);
    await recusa(desfazer(feita, { pin: PIN_ERRADO }), 'DESCONTO_NAO_VOLTA');
    expect([await vale(boleto), await errosDePin()]).toEqual([194_434, 0]);
    await q(`update titulo_financeiro set status = 'cancelado', updated_at = clock_timestamp() where id = $1`, [boleto]);
    expect(await desfazer(feita)).toMatchObject({ situacao: 'abater' });
    expect(await vale(boleto)).toBe(194_434);
  });

  it('dois "desfazer" ao mesmo tempo devolvem o valor uma vez', async () => {
    const boleto = await conta(200_500);
    const feita = await oBlend().then((g) => abater(g, boleto));
    const r = await c.juntos(presoNoTitulo, [boleto], [() => desfazer(feita), () => desfazer(feita, {}, e.pedro)]);
    expect(deram(r)).toEqual(['fez', 'fez']);
    expect(await vale(boleto)).toBe(200_500);
  });

  it('com uma conexão só: nada se lê nem se audita por fora da transação aberta', async () => {
    const um = new Pool({ connectionString: URL_PG, options: `-c search_path=${c.SCHEMA},public`, max: 1, connectionTimeoutMillis: 3_000 });
    try {
      const porEla = drizzle(um, { schema }) as any;
      const soUma = montar(porEla, new AuditoriaService(porEla));
      const boleto = await conta(200_500);
      const g = await oBlend();
      const feita = await abater(g, boleto, {}, e.paulo, soUma);
      expect(await vale(boleto)).toBe(194_434);
      expect(await desfazer(feita, {}, e.paulo, soUma)).toMatchObject({ situacao: 'abater' });
      expect(await vale(boleto)).toBe(200_500);
    } finally {
      await um.end();
    }
  });

  // ─── O que a tela recebe ─────────────────────────────────────────────────

  it('as respostas que o roteiro de tela usa são as de verdade', async () => {
    const doRoteiro = respostasDoRoteiro('credito-respostas.json');
    const recusado = (feito: Promise<unknown>) =>
      feito.then(() => Promise.reject(new Error('não recusou')), (x: any) => ({ status: x.getStatus(), ...x.getResponse() }));
    const semConta = await oBlend();
    doRoteiro('diferença · nenhuma conta', semConta);
    const boleto = await conta(200_500);
    await conta(5_000, { nome: 'Miúdos de dezembro', vence: '2027-01-10' });
    doRoteiro('lista', await s.listar(e.paulo, e.centro, AGORA));
    const g = await ver(semConta.id);
    doRoteiro('diferença', g);
    doRoteiro('recusa · PIN errado', await recusado(abater(g, boleto, { pin: PIN_ERRADO })));
    await q('update titulo_financeiro set valor = 1990, updated_at = clock_timestamp() where id = $1', [boleto]);
    doRoteiro('recusa · a conta mudou', await recusado(abater(g, boleto)));
    await q('update titulo_financeiro set valor = 2005, updated_at = clock_timestamp() where id = $1', [boleto]);
    const deNovo = await ver(g.id);
    const feita = await abater(deNovo, boleto);
    doRoteiro('abatida', feita);
    doRoteiro('lista · abatida', await s.listar(e.paulo, e.centro, AGORA));
    doRoteiro('desfeita', await desfazer(feita));
    delete process.env.CONTAS_CONFERIDAS;
    doRoteiro('diferença · sem a conferência das contas', await ver(g.id));
  });
});
