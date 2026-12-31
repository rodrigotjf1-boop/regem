import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { ComprasParaAvisarService } from '../compras-prontas/compras-para-avisar.service';
import { CIDADE, semearALojaDoPrototipo, type LojaDoPrototipo } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { em, naDoca, type Doca } from '../compras-prontas/entregas/entregas.bancada.teste-spec';
import { PrecosService } from '../compras-prontas/precos.service';
import { emReais } from '../compras-prontas/quanto-pedir.textos';
import { LucroPeloMisterService } from '../lucro-do-prato/lucro-pelo-mister.service';
import { LucroPrecoService } from '../lucro-do-prato/lucro-preco.service';
import { aCasa, aplicarNoEsquema, servicosDo, tabelasDoLucro } from '../lucro-do-prato/lucro.semente.teste-spec';
import { MisterAcoesService } from './mister-acoes.service';
import { TEXTOS_DO_AVISO_DAS_COMPRAS as TEXTOS } from './mister-avisos-compras';
import { situacoesDasComprasNaVolta } from './mister-avisos-compras.leitura';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MisterAvisosService } from './mister-avisos.service';
import { abrirOMisterDasCompras, botao, type Dita, type MisterDasCompras } from './mister-compras-pg.teste-spec';
import { MisterLucroService } from './mister-lucro.service';
import { MisterLucroToquesService, TEXTOS_DO_TOQUE_DO_LUCRO } from './mister-lucro-toques.service';
import { MisterParaVoceService } from './mister-para-voce.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterTravasService } from './mister-travas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRATO QUE A NOTA APERTOU, NO MISTER (LP-7), de ponta a ponta contra Postgres: a nota chega na doca, o custo médio anda, e a conta do prato, a do
// preço do insumo, a volta dos avisos, a escolha de quem recebe e o toque são os de verdade. De mentira, só a rede. O texto, um por um, está em
// `mister-avisos-compras.spec.ts`; o que há para avisar, em `lucro-para-avisar-pg.spec.ts`. O instante da história vai em cada chamada. Tudo inventado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-avisos-lucro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const PIN = '482913';
const MUCARELA = { antes: 39.9, agora: 44.7 };
/** `quase`: abaixo dos 10% que as compras avisam. */
const BLEND = { antes: 33.7, quase: 36.4, agora: 40 };

descrever('o prato que a nota apertou, no Mister (Postgres)', () => {
  const T = randomUUID();
  let m: MisterDasCompras;
  let p: LojaDoPrototipo;
  let doca: Doca;
  let prato: Record<'empanada' | 'porcao' | 'smash', string>;
  /** Os dois presidentes, e a gerente do Centro que vê valores em reais. */
  let [renata, davi, bruna] = [] as unknown as AuthUser[];
  let config: MisterAvisosConfigService;
  let paraAvisar: ComprasParaAvisarService;
  let lucro: ReturnType<typeof servicosDo>;
  /** Só as compras e o lucro: as outras fontes de aviso têm as specs delas. */
  let SoDaNota: typeof MisterAvisosService;
  let avisos: MisterAvisosService;
  let paraVoce: MisterParaVoceService;
  /** O instante do toque nos botões do lucro. */
  let agora = em('2027-01-14T10:10');
  const LIGAVA = process.env.LUCRO_DO_PRATO;

  const q = (texto: string, valores: unknown[] = []) => m.q(texto, valores);
  const modulos: any = { ativo: async () => true };
  /** As peças dos avisos, com as compras e o lucro nas duas últimas. */
  const pecas = () => [m.db, config, m.numero, modulos, undefined, undefined, m.entrada, m.propostas, ...Array(13).fill(undefined), paraAvisar, undefined, lucro.paraAvisar];
  const custo = (item: string, valor: number) => q('update item_estoque set custo_medio = $3 where tenant_id = $1 and id = $2', [T, p.item[item], valor]);

  beforeAll(async () => {
    m = await abrirOMisterDasCompras('mister-avisos-lucro-pg');
    // O PIN de aprovação já está no banco desta spec.
    for (const texto of tabelasDoLucro(['mister_aprovacao'])) await aplicarNoEsquema(m.db.$client, texto);
    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça')`, [T]);
    p = await semearALojaDoPrototipo(m.daSemente, T, CIDADE + 8);
    renata = await m.pessoa(T, 'Renata', 'presidente', null);
    davi = await m.pessoa(T, 'Davi', 'presidente', null);
    bruna = await m.pessoa(T, 'Bruna', 'gerente', p.centro);
    await m.comPerfil(bruna, { estoque: { ver: true, criar: true }, ver_financeiro: true });
    await m.ligar(renata, davi, bruna);
    await m.comPin(renata, PIN, 'girassol na varanda');
    doca = naDoca(m.daSemente, T, p, () => bruna);
    // As duas notas do protótipo que também avisariam ficam com o preço de antes: aqui, o preço que muda é o do teste.
    for (const [item, preco] of [['gin', 62], ['alface', 2.25]] as const)
      await q(`update movimento_estoque set custo_unitario = $3 where tenant_id = $1 and item_id = $2 and tipo = 'entrada' and data >= '2027-01-11'`, [T, p.item[item], preco]);

    // Dois pratos de muçarela e um de carne, vendidos no salão e no iFood.
    const casa = aCasa(q, T, [p.centro, p.norte]);
    await casa.direito('ifood_pelo_orzuni');
    const grupo = await casa.grupo('Porções');
    const comFicha = async (nome: string, item: string, quantidade: number, venda: number, ifood: number) =>
      casa.prato({ nome, grupo, ficha: await casa.ficha(nome, [{ nome: item, item: p.item[item], quantidade }, { nome: 'Outros', custo: 1 }]), venda, ifood, mais: { created_at: '2026-01-10T12:00:00-03:00' } });
    prato = {
      empanada: await comFicha('Muçarela empanada', 'mucarela', 0.3, 36.9, 36.9), porcao: await comFicha('Porção de muçarela', 'mucarela', 0.2, 29.9, 29.9),
      smash: await comFicha('Smash duplo', 'blend', 0.2, 32.9, 32.9),
    };
    const vendidos = (preco: number) => Object.values(prato).map((x) => ({ prato: x, quantidade: 40, preco }));
    await casa.venda(p.centro, '2027-01-05', vendidos(32.9));
    await casa.venda(p.centro, '2027-01-05', vendidos(32.9), { canal: 'ifood', forma: 'online' });

    config = new MisterAvisosConfigService(m.db, m.s.auditoria);
    SoDaNota = class extends MisterAvisosService {
      override situacoes = (soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> =>
        situacoesDasComprasNaVolta(m.db, paraAvisar, soEmpresas, agora, lucro.paraAvisar, config);
    };
    avisos = new (SoDaNota as any)(...pecasVazias());
    paraVoce = new (MisterParaVoceService as any)(m.db, m.ferramentas, new MisterPreferenciaService(m.db), avisos, config, {}, m.propostas, m.entrada, m.numero, m.s.auditoria, {});
  });
  const pecasVazias = () => [m.db, config, m.numero, modulos, undefined, undefined, m.entrada, m.propostas];
  /** Os botões do lucro e a mudança de preço, como o módulo os monta: das ações, só as peças que o preço usa. */
  const comOsBotoesDoLucro = (): void => {
    const area = new LucroPeloMisterService(lucro.tela, {} as any, {} as any, {} as any);
    const daqui = new Map<unknown, unknown>([[LucroPeloMisterService, area], [LucroPrecoService, lucro.preco]]);
    const moduleRef: any = {
      get: (peca: unknown) => {
        if (!daqui.has(peca)) throw new Error('não está neste servidor');
        return daqui.get(peca);
      },
    };
    const conversa = new MisterLucroService(m.db, m.ferramentas, m.propostas, m.numero, m.s.auditoria, moduleRef, m.entrada);
    const acoes: MisterAcoesService = new (MisterAcoesService as any)(m.db, m.ferramentas, m.propostas, m.numero, undefined, undefined, m.s.auditoria, undefined, lucro.produto, ...Array(6).fill(undefined), moduleRef);
    acoes.onModuleInit();
    const toques = new MisterLucroToquesService(m.db, m.ferramentas, m.propostas, m.numero, conversa, acoes, m.entrada, new MisterPreferenciaService(m.db), moduleRef);
    m.entrada.registrarBotao('luc:', (id, quem) => toques.tocou(id, quem, agora));
  };
  afterAll(async () => {
    if (LIGAVA === undefined) delete process.env.LUCRO_DO_PRATO;
    else process.env.LUCRO_DO_PRATO = LIGAVA;
    if (!m) return;
    for (const t of ['comanda_item', 'produto', 'categoria_produto']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await m.fechar([T]);
  });

  beforeEach(async () => {
    process.env.COMPRAS_PRONTAS = '1';
    process.env.LUCRO_DO_PRATO = '1';
    m.ditas.length = 0;
    jest.spyOn(global, 'fetch').mockImplementation(m.rede.fetch as any);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    // O que o teste recebeu sai com o lançamento dele, e o custo volta ao de antes.
    await q(`delete from movimento_estoque where tenant_id = $1 and ref_id in (select id from compra_item where tenant_id = $1)`, [T]);
    for (const t of [
      'mister_aviso', 'mister_calado', 'mister_sinal', 'mister_enviada', 'mister_tela', 'compra_rascunho', 'compra_rascunho_loja', 'compra_item', 'compra_lista', 'lucro_custo_mudou', 'lucro_custo_base',
      'lucro_adiado', 'lucro_ajuste', 'lucro_mudanca', 'mister_proposta',
    ])
      await q(`delete from ${t} where tenant_id = $1`, [T]);
    await custo('mucarela', MUCARELA.antes);
    await custo('blend', BLEND.antes);
    lucro = servicosDo({ db: m.db, auditoria: m.s.auditoria });
    agora = em('2027-01-14T10:10');
    comOsBotoesDoLucro();
    paraAvisar = new ComprasParaAvisarService(m.db, new PrecosService(m.db, m.s.auditoria), m.s.diferencas, m.s.fornecedores);
    // A primeira olhada só guarda o custo de cada prato.
    expect(await lucro.custos.conferir([T], em('2027-01-13T12:00'))).toEqual([]);
  });
  afterEach(() => jest.restoreAllMocks());

  const doBanco = (): Promise<any[]> => q('select id::text as id, tipo, chave, situacao, detalhe, dados from mister_aviso where tenant_id = $1 order by aberto_em, titulo', [T]);
  const abertos = async (): Promise<string[]> => (await doBanco()).filter((a) => a.situacao === 'aberto').map((a) => a.chave.split(':')[0]).sort();
  const volta = async (quando: string, por: MisterAvisosService = avisos): Promise<Dita[]> => {
    const antes = (await doBanco()).map((a) => a.id);
    await q('update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1', [T, em(quando)]);
    const de0 = m.ditas.length;
    await por.volta([T], em(quando));
    await q('update mister_aviso set aberto_em = $2 where tenant_id = $1 and not (id = any($3::uuid[]))', [T, em(quando), antes]);
    await q('update mister_vinculo set ultima_entrada_em = now() where tenant_id = $1', [T]);
    return m.ditas.slice(de0);
  };
  /** Quem recebeu, e o assunto: o símbolo do começo da mensagem. */
  const saiu = (ditas: readonly Dita[]): string[] => ditas.map((d) => `${[renata, davi, bruna].find((u) => m.telefoneDe(u) === d.para)?.nome} ${d.texto.split(' ')[0]}`).sort();
  const para = (ditas: readonly Dita[], u: AuthUser, simbolo: string): Dita => ditas.find((d) => d.para === m.telefoneDe(u) && d.texto.startsWith(simbolo)) as Dita;
  const partes = (d: Dita): string[] => d.texto.split('\n\n');
  const [PRECO, PRATO] = ['🏷️', '🍽️'];
  /** O que só o aviso do prato diz: quanto ele custa, quanto custava, e o preço a mudar. */
  const DO_CUSTO = /custa R\$|custar R\$|era R\$|com o PIN/;

  /** A nota chega na doca do Centro, e o custo médio anda junto, como na nuvem. */
  const chega = async (quando: string, item: 'mucarela' | 'blend', valor: number): Promise<void> => {
    await doca.pedido('mesa', quando, [{ item, pediu: 36, veio: 36, custo: valor }]);
    await custo(item, valor);
  };
  /** Como a tela do presidente mostra este prato naquele dia. */
  const naTela = async (id: string, dia: string): Promise<any> => ((await lucro.tela.ler(renata, p.centro, dia)) as any).pratos.find((x: any) => x.id === id);

  it('a nota chegou: uma mensagem só, com o preço do insumo e os pratos dentro, pela conta da tela; o custo, só o presidente lê', async () => {
    await chega('2027-01-14T10:00', 'mucarela', MUCARELA.agora);
    const ditas = await volta('2027-01-14T10:05');
    expect(saiu(ditas)).toEqual([`Bruna ${PRECO}`, `Davi ${PRECO}`, `Renata ${PRECO}`]);
    const dela = partes(para(ditas, renata, PRECO));
    expect(dela.slice(0, 2)).toEqual(['🏷️ Muçarela subiu 12% em uma nota (loja Centro).', expect.stringMatching(/^A nota é de 14\/01, de Distribuidora Boa Mesa\. /)]);
    const [empanada, porcao] = [await naTela(prato.empanada, '2027-01-14'), await naTela(prato.porcao, '2027-01-14')];
    expect([empanada.mudou, porcao.mudou].map((x) => [x.de, x.para, x.aperta])).toEqual([[1297, 1441, true], [898, 994, true]]);
    // O preço sugerido e quanto ele volta são os da tela: o do prato que mais volta vai na frente.
    const [primeiro, segundo] = [empanada, porcao].sort((a, b) => b.sugestao.volta - a.sugestao.volta);
    expect(dela.slice(-3)).toEqual([
      [primeiro, segundo].map((x) => `• ${x.nome}: custa ${emReais(x.mudou.para)}; era ${emReais(x.mudou.de)}.`).join('\n'),
      expect.stringMatching(new RegExp(`^Eu começaria por ${primeiro.nome}, .*, de ${emReais(primeiro.sugestao.de)} para ${emReais(primeiro.sugestao.para)}: volta ${emReais(primeiro.sugestao.volta)} por mês nesta loja, se vender igual\\.$`.replace(/\$ /g, '\\$ '))),
      'Quem muda o preço é você, com o PIN, em Delivery › Gestão do catálogo, em Lucro de cada prato. Ele vale para todas as lojas.',
    ]);
    // A gerente vê o que ela já via no aviso das compras: nenhum custo de prato.
    expect(para(ditas, bruna, PRECO).texto).not.toMatch(DO_CUSTO);
    // Nem no que fica gravado para todos lerem.
    expect(JSON.stringify((await doBanco()).map((a) => a.detalhe))).not.toMatch(DO_CUSTO);
    for (const quando of ['2027-01-14T10:06', '2027-01-14T10:07']) expect([quando, await volta(quando), await abertos()]).toEqual([quando, [], ['preco']]);

    // Em "Para você", o mesmo recorte.
    const daTela = async (u: AuthUser): Promise<string> => JSON.stringify((await paraVoce.daTela(u, {})).itens.filter((i) => i.tipo === 'compra_preco'));
    expect([await daTela(renata), await daTela(bruna)].map((t) => [/Muçarela subiu/.test(t), DO_CUSTO.test(t)])).toEqual([[true, true], [true, false]]);
  });

  it('a nota que chega no meio da volta espera a seguinte, e sai numa mensagem só', async () => {
    const ler = lucro.paraAvisar.ler.bind(lucro.paraAvisar);
    // As compras já leram as notas quando esta chega; o lucro lê depois dela.
    jest.spyOn(lucro.paraAvisar, 'ler').mockImplementationOnce(async (...a) => (await chega('2027-01-14T10:05', 'mucarela', MUCARELA.agora), ler(...a)));
    expect([await volta('2027-01-14T10:05'), await abertos()]).toEqual([[], []]);
    const ditas = await volta('2027-01-14T10:06');
    expect(saiu(ditas)).toEqual([`Bruna ${PRECO}`, `Davi ${PRECO}`, `Renata ${PRECO}`]);
    expect(para(ditas, renata, PRECO).texto).toContain('Muçarela empanada: custa R$ 14,41; era R$ 12,97.');
    expect([await volta('2027-01-14T10:07'), await abertos()]).toEqual([[], ['preco']]);
  });

  it('a alta que as compras não avisam, mas que aperta o prato, sai no aviso dele, só ao presidente', async () => {
    await q('insert into lucro_ajuste (tenant_id, limite_custo) values ($1, 5)', [T]);
    await chega('2027-01-14T10:00', 'blend', BLEND.quase);
    expect(await volta('2027-01-14T10:05')).toEqual([]);
    const ditas = await volta('2027-01-14T10:06');
    expect(saiu(ditas)).toEqual([`Davi ${PRATO}`, `Renata ${PRATO}`]);
    const dela = para(ditas, renata, PRATO);
    expect(partes(dela).slice(0, 3)).toEqual([
      '🍽️ O custo de Smash duplo subiu (loja Centro).', expect.stringMatching(/subiu 8% na nota de 14\/01\.$/), 'Smash duplo passou a custar R$ 8,28; era R$ 7,74.',
    ]);
    expect(await volta('2027-01-14T10:08')).toEqual([]);

    // O endereço abre a aba no prato e na loja; a gerente que descobrisse o botão não lê nada.
    const conta = botao(dela, 'Ver a conta');
    const [abriu] = (await m.toca(renata, conta)).ditas;
    expect([abriu.texto, abriu.link?.url.endsWith(`/catalogo?aba=lucro&prato=${prato.smash}&loja=${p.centro}`)]).toEqual(['Está em Delivery › Gestão do catálogo, em Lucro de cada prato.', true]);
    expect((await m.toca(bruna, conta)).ditas.map((d) => d.texto)).toEqual([TEXTOS.soOPresidente]);
    // Com um preço a propor, os três botões são os do desenho: "Agora não" dá o lugar dele a "Deixar assim".
    expect(dela.botoes?.map((x) => x.titulo)).toEqual([expect.stringMatching(/^Subir n[oa] /), 'Ver a conta', 'Deixar assim']);
    // Resolvido na tela, o aviso fecha calado.
    await lucro.tela.deixar(renata, { prato: prato.smash }, '2027-01-14');
    expect([await volta('2027-01-14T10:09'), await abertos()]).toEqual([[], []]);
  });

  it('"Subir": o preço de agora vai para a página do PIN, e só o PIN o muda, com a volta de 30 dias; a gerente não muda nada', async () => {
    const [{ antes }] = await q('select preco_ifood::float8 as antes from produto where id = $1', [prato.empanada]);
    await chega('2027-01-14T10:00', 'mucarela', MUCARELA.agora);
    const ditas = await volta('2027-01-14T10:05');
    const dela = para(ditas, renata, PRECO);
    const subir = dela.botoes![0];
    const oDaTela = async (id: string) => (await naTela(id, '2027-01-14')).sugestao;
    const [empanada, porcao] = [await oDaTela(prato.empanada), await oDaTela(prato.porcao)];
    const [qual, sugestao] = empanada.volta >= porcao.volta ? [prato.empanada, empanada] : [prato.porcao, porcao];
    expect(subir.titulo).toBe({ balcao: 'Subir no balcão', cardapio: 'Subir no cardápio', ifood: 'Subir no iFood', '99food': 'Subir na 99' }[sugestao.lugar as string]);
    // O aviso do insumo é também da gerente, sem o botão; se ela descobrisse o id dele, nada seria proposto.
    expect(para(ditas, bruna, PRECO).botoes?.some((x) => x.id.startsWith('luc:')) ?? false).toBe(false);
    expect((await m.toca(bruna, subir.id)).ditas.map((d) => d.texto)).toEqual([TEXTOS_DO_TOQUE_DO_LUCRO.naoESeu]);
    expect(await m.propostasDe(T)).toEqual([]);

    const [link, ...mais] = (await m.toca(renata, subir.id)).ditas;
    expect([mais, link.link?.url]).toEqual([[], expect.stringMatching(/\/m\/[\w-]{32}$/)]);
    expect(link.texto).toContain(emReais(sugestao.para));
    const COLUNA = { balcao: 'preco_venda', cardapio: 'preco_cardapio', ifood: 'preco_ifood', '99food': 'preco_99' }[sugestao.lugar as string]!;
    const preco = async () => (await q(`select round(${COLUNA} * 100)::int as p from produto where id = $1`, [qual]))[0].p;
    expect(await preco()).toBe(sugestao.de);
    expect(await m.digitaOPin(renata, link, '111222')).toMatch(/PIN/);
    expect(await preco()).toBe(sugestao.de);
    expect(await m.digitaOPin(renata, link, PIN)).toMatch(/^✅ Feito às .*Dá para voltar ao de antes até \d\d\/\d\d/);
    expect(await preco()).toBe(sugestao.para);
    expect(await q('select count(*)::int as n from lucro_mudanca where tenant_id = $1', [T])).toEqual([{ n: 1 }]);
    // O preço já mudou: o mesmo botão não propõe outro para este lugar.
    await m.toca(renata, subir.id);
    expect(await preco()).toBe(sugestao.para);
    await q(`update produto set ${COLUNA} = $2 where id = $1`, [qual, sugestao.de / 100]);
    // A troca sai também da trilha, que leva a hora de verdade e não se muda (mig 023): depois de 14/01/2027 ela pareceria feita depois da nota, e o
    // prato sairia dos avisos dos outros testes (ERR-2070).
    await q(`do $$ begin perform set_config('session_replication_role', 'replica', true); delete from audit_log where tenant_id = '${T}' and acao = 'mudou_preco_do_canal'; end $$`);
    expect(antes).toBe(36.9);
  });

  it('"Subir" com dois produtos do mesmo nome, ou com o preço que já não é o mesmo, não propõe nada: aponta a tela', async () => {
    await chega('2027-01-14T10:00', 'mucarela', MUCARELA.agora);
    const subir = para(await volta('2027-01-14T10:05'), renata, PRECO).botoes![0].id;
    const [{ sobe }] = (await doBanco()).map((a) => a.dados);
    await q('insert into produto (tenant_id, nome, preco_venda) select tenant_id, nome, 10 from produto where id = $1', [sobe.prato]);
    const [doisIguais] = (await m.toca(renata, subir)).ditas;
    expect([doisIguais.link?.url.endsWith(`/catalogo?aba=lucro&prato=${sobe.prato}`), await m.propostasDe(T)]).toEqual([true, []]);
    await q('delete from produto where tenant_id = $1 and preco_venda = 10', [T]);
    // A nota foi corrigida: o prato voltou ao custo de antes, e não há preço a sugerir.
    jest.spyOn(LucroPeloMisterService.prototype, 'precosSugeridos').mockResolvedValue([{ prato: sobe.prato, produtoId: sobe.prato, nome: 'Muçarela empanada', preco: null }]);
    expect((await m.toca(renata, subir)).ditas.map((d) => d.texto)).toEqual([TEXTOS_DO_TOQUE_DO_LUCRO.semPreco('"Muçarela empanada"')]);
    expect(await m.propostasDe(T)).toEqual([]);
  });

  it('"Deixar assim" fecha o aviso para os dois presidentes, e a volta seguinte não manda outro', async () => {
    delete process.env.COMPRAS_PRONTAS;
    await chega('2027-01-14T10:00', 'mucarela', MUCARELA.agora);
    const ditas = await volta('2027-01-14T10:05');
    expect(saiu(ditas)).toEqual([`Davi ${PRATO}`, `Renata ${PRATO}`]);
    const deixar = botao(para(ditas, davi, PRATO), 'Deixar assim');
    expect((await m.toca(davi, deixar)).ditas.map((d) => d.texto)).toEqual(['Combinado: os preços ficam como estão. Na tela, eles voltam a pedir a sua decisão em 21/01.']);
    expect(await abertos()).toEqual([]);
    expect([await volta('2027-01-14T10:06'), await volta('2027-01-14T10:07'), await abertos()]).toEqual([[], [], []]);
    expect((await m.toca(renata, botao(para(ditas, renata, PRATO), 'Deixar assim'))).ditas.map((d) => d.texto)).toEqual([expect.stringMatching(/^Isto saiu dos avisos: /)]);
  });

  it('com o prato calado por um presidente, os dois avisos saem separados: cada um recebe o que não calou', async () => {
    await q(`insert into mister_calado (tenant_id, colaborador_id, escopo, alvo, motivo) values ($1, $2, 'tipo', 'prato_custo', 'nao_mande')`, [T, renata.colaboradorId]);
    // Quem segura o que a pessoa calou são as travas do Mister, na hora de cada mensagem.
    const comAsTravas: MisterAvisosService = new (SoDaNota as any)(...pecasVazias(), undefined, undefined, undefined, undefined, new MisterTravasService(m.db, m.numero, m.entrada, new MisterPreferenciaService(m.db)));
    await chega('2027-01-14T10:00', 'mucarela', MUCARELA.agora);
    const juntas = [...(await volta('2027-01-14T10:05', comAsTravas)), ...(await volta('2027-01-14T10:06', comAsTravas))];
    expect(saiu(juntas)).toEqual([`Bruna ${PRECO}`, `Davi ${PRATO}`, `Davi ${PRECO}`, `Renata ${PRECO}`]);
    expect([renata, davi].map((u) => DO_CUSTO.test(para(juntas, u, PRECO).texto))).toEqual([false, false]);
    expect(partes(para(juntas, davi, PRATO))[0]).toBe('🍽️ O custo de 2 pratos subiu (loja Centro).');
  });

  it('cada um com a sua chave: sem as compras prontas, sai o do prato; sem o lucro, só o do preço, e o que estava aberto fecha calado', async () => {
    const naTelaDosAvisos = async () => (await config.daTela(T)).avisos.map((a) => a.tipo).filter((t) => /^(compra_|prato_)/.test(t));
    delete process.env.COMPRAS_PRONTAS;
    expect(await naTelaDosAvisos()).toEqual(['prato_custo']);
    await chega('2027-01-14T10:00', 'mucarela', MUCARELA.agora);
    const ditas = await volta('2027-01-14T10:05');
    expect(saiu(ditas)).toEqual([`Davi ${PRATO}`, `Renata ${PRATO}`]);

    process.env.COMPRAS_PRONTAS = '1';
    delete process.env.LUCRO_DO_PRATO;
    expect(await naTelaDosAvisos()).not.toContain('prato_custo');
    expect((await m.toca(renata, botao(para(ditas, renata, PRATO), 'Ver a conta'))).ditas.map((d) => d.texto)).toEqual([TEXTOS.semOLucro]);
    const semOLucro = await volta('2027-01-14T10:06');
    expect([saiu(semOLucro), await abertos()]).toEqual([[`Bruna ${PRECO}`, `Davi ${PRECO}`, `Renata ${PRECO}`], ['preco']]);
    expect(para(semOLucro, renata, PRECO).texto).not.toMatch(DO_CUSTO);
  });

  it('o que não deu para ler fica como está, e o que já se disse não se repete quando a leitura volta', async () => {
    await chega('2027-01-14T10:00', 'mucarela', MUCARELA.agora);
    await chega('2027-01-14T10:01', 'blend', BLEND.agora);
    await volta('2027-01-14T10:05');
    const antes = (await doBanco()).map((a) => [a.id, a.situacao, a.dados.partes]);
    const falhou = jest.spyOn(lucro.quadro, 'ler').mockRejectedValue(new Error('fora do ar'));
    // O custo mexeu de novo, e a conta não sai.
    await custo('mucarela', MUCARELA.agora + 0.1);
    expect([await volta('2027-01-14T10:06'), (await doBanco()).map((a) => [a.id, a.situacao, a.dados.partes])]).toEqual([[], antes]);
    expect(falhou).toHaveBeenCalled();
    falhou.mockRestore();
    await custo('mucarela', MUCARELA.agora);
    expect([await volta('2027-01-14T11:30'), await abertos()]).toEqual([[], antes.map(() => 'preco')]);
  });

  it('na volta de verdade, com todas as fontes de aviso, o prato também está', async () => {
    await chega('2027-01-14T10:00', 'mucarela', MUCARELA.agora);
    const inteiro: MisterAvisosService = new (MisterAvisosService as any)(...pecas());
    const dela = para(await volta('2027-01-14T10:05', inteiro), renata, PRECO);
    expect(dela.texto).toContain('Muçarela empanada: custa R$ 14,41; era R$ 12,97.');
  });

  it('o aviso do prato chega pelo cadastro do Mister: ligado de fábrica, só ao presidente, e a empresa pode desligar', async () => {
    const [doPrato] = (await config.daTela(T)).avisos.filter((a) => a.tipo === 'prato_custo');
    expect([doPrato.regra.ligado, doPrato.regra.destinos, doPrato.obrigatorio]).toEqual([true, ['presidente'], false]);
    await q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, 'prato_custo', false, '{presidente}')`, [T]);
    await chega('2027-01-14T10:00', 'mucarela', MUCARELA.agora);
    const juntas = [...(await volta('2027-01-14T10:05')), ...(await volta('2027-01-14T10:06'))];
    expect(saiu(juntas)).toEqual([`Bruna ${PRECO}`, `Davi ${PRECO}`, `Renata ${PRECO}`]);
    expect(para(juntas, renata, PRECO).texto).not.toMatch(DO_CUSTO);
    await q('delete from mister_aviso_regra where tenant_id = $1', [T]);
  });
});
