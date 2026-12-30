// O QUE O SERVIDOR RESPONDE NA ABA "LUCRO DE CADA PRATO", para o roteiro de tela (`frontend/roteiros/lucro-do-prato.mjs`): a loja do desenho
// (`mockups/regem-lucro-do-prato-e-taxas.html`), a que ainda não tem nada, a que não tem custo e uma com nomes compridos e milhões. Cada
// chamada fica em `lucro-do-prato-respostas.json`; em toda rodada esta spec confere que os campos guardados continuam os de agora (V47,
// ERR-1919). Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL. A recusa e a falha de dentro passam pelo filtro de verdade.
//
// O dia do desenho é 05/01/2027, e o que o banco carimba com `now()` (a mudança de preço, e até quando ela volta) é do dia de verdade: o
// roteiro lê essas datas daqui, e nunca as escreve.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { TelemetriaExceptionFilter } from '../../common/telemetria-exception.filter';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { TaxasService } from '../conferencia/taxas.service';
import { HOJE_DO_DESENHO, INFLACAO_DO_DESENHO, TAXAS_DO_DESENHO } from './desenho-do-lucro.teste-spec';
import type { Lugar } from './conta-do-prato';
import type { Gravacao } from './mudanca-de-preco';
import { abrirABancada, PIN, PIN_ERRADO, semearODesenho, servicosDo, URL_PG, type Bancada, type ItemVendido, type NovoPrato } from './lucro.semente.teste-spec';
import type { TelaDoGerente, TelaDoLucro } from './tela-do-lucro';

/* eslint-disable @typescript-eslint/no-explicit-any */

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('lucro-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const hoje = HOJE_DO_DESENHO;

/** O corpo inteiro com que uma falha sai pela porta, com a situação dela. */
function pelaPorta(e: unknown): { status: number; corpo: any } {
  const saiu = { status: 0, corpo: null as any };
  const res = { headersSent: false, status: (s: number) => ((saiu.status = s), res), json: (c: any) => ((saiu.corpo = c), res), setHeader: () => undefined };
  const host: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ requestId: 'pedido-do-teste', url: '/x', method: 'POST' }), getResponse: () => res }) };
  new TelemetriaExceptionFilter().catch(e, host);
  return saiu;
}
const recusa = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x) => x);
  if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
  return pelaPorta(e);
};

descrever('as respostas que o roteiro do lucro de cada prato usa (Postgres)', () => {
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  const guardar = URL_PG ? respostasDoRoteiro('lucro-do-prato-respostas.json') : () => undefined;

  const corpo = (mudancas: Gravacao[], mais: Record<string, unknown> = {}) => ({ chave: randomUUID(), mudancas, pin: PIN, ...mais });
  const mudou = (t: string, loja: string, prato: string, dia: string, [de, para]: [number, number], causas: Record<string, unknown>[], perdeEm: Lugar[] = []) =>
    inserir(b.q, 'lucro_custo_mudou', { tenant_id: t, unidade_id: loja, prato, dia, canal: 'balcao', de_centavos: de, para_centavos: para, causas, perde_em: perdeEm });
  /** O que a fila do aplicativo diz do preço de um produto: uma linha por loja e produto, marcada de novo a cada preço. */
  const noIfood = (t: string, loja: string, produto: string, situacao: string, resultado: string | null = null, resposta: unknown = null) =>
    b.q(
      `insert into orzuni_envio (tenant_id, unidade_id, tipo, ref_id, situacao, resultado, resposta) values ($1, $2, 'preco_item', $3, $4, $5, $6)
       on conflict (unidade_id, tipo, ref_id) do update set situacao = excluded.situacao, resultado = excluded.resultado, resposta = excluded.resposta, marcado_em = clock_timestamp()`,
      [t, loja, produto, situacao, resultado, resposta === null ? null : JSON.stringify(resposta)]);

  beforeAll(async () => {
    b = await abrirABancada('lucro_roteiro');
    s = servicosDo(b);
  }, 120_000);
  afterAll(() => b?.fechar(), 60_000);

  it('a loja do desenho: a tela, a gaveta, o preço novo, o reajuste, a volta, os ajustes e a vista do gerente', async () => {
    const d = await semearODesenho(b);
    const { t, loja, id } = d;
    const u = await d.casa.pessoa('Helena Prado', 'presidente', { pin: true });
    const gerente = await d.casa.pessoa('Marina Lopes', 'gerente', { unidade: loja, valores: true });
    const ler = async () => (await s.tela.ler(u, null, hoje)) as TelaDoLucro;
    // O suco sem o código PDV: o preço dele não chega aos aplicativos.
    await b.q('update produto set codigo = null where id = $1', [id.suco]);
    await mudou(t, loja, id.escond, '2026-12-18', [2040, 2150], [{ itemId: d.insumo['Carne-seca'], nome: 'Carne-seca', dia: '2026-12-18', pct: 11 }], ['ifood']);
    await mudou(t, loja, id.exec, '2026-12-29', [1640, 1790], [{ itemId: d.insumo.Carne, nome: 'Carne', dia: '2026-12-29', pct: 14 }]);

    // ── o reajuste antes e depois de a inflação chegar ──
    guardar('disponível', s.tela.disponivel());
    guardar('reajuste · sem a inflação', await s.reajuste.ler(u, null, hoje));
    await b.q(`insert into lucro_inflacao (lugar, mes, centesimos) values ('1', '2026-11', 615), ('3501', '2026-11', $1)`, [INFLACAO_DO_DESENHO]);
    await inserir(b.q, 'fiscal_config', { tenant_id: t, unidade_id: loja, codigo_municipio: 3550308 });
    const tela = await ler();
    guardar('tela · presidente', tela);
    expect([tela.perde?.nome, tela.pedem.map((p) => p.como), tela.semCusto]).toEqual(['Escondidinho', ['prejuizo', 'apertou', 'reajuste', 'parado'], 1]);

    // ── o PIN ──
    guardar('pin · com o PIN', await s.pin.pagina(u));
    guardar('pin · sem o PIN', await s.pin.pagina(await d.casa.pessoa('Otávio Prado', 'presidente')));

    // ── "Deixar assim" ──
    guardar('deixar', await s.tela.deixar(u, { prato: id.escond }, hoje));
    guardar('tela · o escondidinho deixado assim', await ler());
    await b.q('delete from lucro_adiado where tenant_id = $1', [t]);

    // ── o preço novo: a prévia e as recusas ──
    const previa = (prato: string, lugar: Lugar, para: number) => s.preco.previa(u, null, { mudancas: [{ prato, lugar, para }] });
    const doEscond = await previa(id.escond, 'ifood', 3590);
    guardar('prévia · o escondidinho a 35,90', doEscond);
    guardar('prévia · o escondidinho a 40,00', await previa(id.escond, 'ifood', 4000));
    guardar('prévia · o escondidinho a 29,00', await previa(id.escond, 'ifood', 2900));
    guardar('prévia · o executivo a 40,90', await previa(id.exec, 'ifood', 4090));
    const { gravar } = doEscond.pratos[0];
    guardar('recusa · o PIN errado', await recusa(s.preco.mudar(u, null, corpo(gravar, { pin: PIN_ERRADO }))));
    const teimoso = await d.casa.pessoa('Caio Prado', 'presidente', { pin: true });
    for (let vez = 1; vez <= 4; vez++) await recusa(s.preco.mudar(teimoso, null, corpo(gravar, { pin: PIN_ERRADO })));
    guardar('recusa · o PIN bloqueado', await recusa(s.preco.mudar(teimoso, null, corpo(gravar, { pin: PIN_ERRADO }))));
    guardar('recusa · o prato saiu', await recusa(previa(randomUUID(), 'ifood', 4000)));
    await b.q('update produto set preco_ifood = 29.90 where id = $1', [id.escond]);
    guardar('recusa · o preço mudou', await recusa(s.preco.mudar(u, null, corpo(gravar))));
    guardar('prévia · o escondidinho de 29,90 a 35,90', await previa(id.escond, 'ifood', 3590));
    guardar('tela · o escondidinho a 29,90', await ler());
    await b.q('update produto set preco_ifood = 28.90 where id = $1', [id.escond]);
    const aoLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guardar('falha · de dentro', pelaPorta(new Error('caiu no meio')));
    aoLog.mockRestore();

    // ── o preço novo gravado, e o que o iFood fez com ele ──
    const { id: doPrato } = await s.preco.mudar(u, null, corpo(gravar));
    await noIfood(t, loja, id.escond, 'pendente');
    guardar('mudança · o escondidinho, indo', await s.preco.ver(u, doPrato));
    await noIfood(t, loja, id.escond, 'feito', 'aplicado');
    guardar('mudança · o escondidinho, no iFood', await s.preco.ver(u, doPrato));
    const comPrecoNovo = await ler();
    guardar('tela · o escondidinho a 35,90', comPrecoNovo);
    expect(comPrecoNovo.pratos.find((p) => p.id === id.escond)).toMatchObject({ volta: { mudanca: doPrato }, tipo: expect.not.stringMatching('preju') });
    guardar('mudanças · uma', await s.preco.listar(u, {}));
    const aVolta = await s.preco.previaDaVolta(u, null, doPrato, { pratos: [id.escond] });
    guardar('volta · prévia do escondidinho', aVolta);
    const { id: daVolta } = await s.preco.voltar(u, null, doPrato, corpo(aVolta.pratos[0].gravar));
    await noIfood(t, loja, id.escond, 'feito', 'aplicado');
    guardar('mudança · o escondidinho voltou', await s.preco.ver(u, daVolta));
    guardar('volta · nada volta mais', await s.preco.previaDaVolta(u, null, doPrato, {}));

    // ── o reajuste do ano: os três, com um que o iFood recusa e um que fica só no Regem ──
    const reajuste = await s.reajuste.ler(u, null, hoje);
    guardar('reajuste · os três', reajuste);
    expect(reajuste.pratos.map((p) => p.prato)).toEqual([id.batata, id.refri, id.suco]);
    const { id: osTres } = await s.preco.mudar(u, null, corpo(reajuste.pratos.flatMap((p) => p.gravar), { frase: 'mudar 3' }));
    await noIfood(t, loja, id.batata, 'feito', 'aplicado');
    await noIfood(t, loja, id.refri, 'feito', 'recusado', { frase: 'O item está em revisão no iFood.' });
    guardar('mudança · o reajuste', await s.preco.ver(u, osTres));
    guardar('tela · depois do reajuste', await ler());
    // Um deles mudou de novo depois: a volta diz que fica como está.
    await b.q('update produto set preco_ifood = 9.50 where id = $1', [id.refri]);
    guardar('mudanças · com o reajuste', await s.preco.listar(u, {}));
    const doReajuste = await s.preco.previaDaVolta(u, null, osTres, {});
    guardar('volta · prévia do reajuste', doReajuste);
    expect([doReajuste.quantos, doReajuste.ficam.length]).toEqual([3, 1]);
    const { id: voltaram } = await s.preco.voltar(u, null, osTres, corpo(doReajuste.pratos.flatMap((p) => p.gravar), { frase: 'voltar 3' }));
    guardar('mudança · o reajuste voltou', await s.preco.ver(u, voltaram));

    // ── a vista do gerente: o que falta fazer; com o ajuste ligado, também a conta ──
    const doGerente = (await s.tela.ler(gerente, loja, hoje)) as TelaDoGerente;
    guardar('tela · gerente', doGerente);
    expect(doGerente.tarefas.map((x) => x.tipo)).toEqual(['ficha', 'nota', 'nota']);
    guardar('ajustes', await s.ajustes.ler(u));
    guardar('ajustes · salvos', await s.ajustes.salvar(u, { limiteCusto: 5, gerenteVe: true }));
    guardar('tela · gerente que vê o lucro', await s.tela.ler(gerente, loja, hoje));
    const [, nota] = doGerente.tarefas as Extract<TelaDoGerente['tarefas'][number], { tipo: 'nota' }>[];
    guardar('nota · conferida', await s.custos.conferirNota(gerente, loja, { itemId: nota.itemId, dia: nota.dia }));
    guardar('nota · não está mais na lista', await recusa(s.custos.conferirNota(gerente, loja, { itemId: randomUUID(), dia: nota.dia })));
    await s.ajustes.salvar(u, { gerenteVe: false });
    guardar('tela · gerente, com uma nota conferida', await s.tela.ler(gerente, loja, hoje));
    await s.ajustes.salvar(u, { mostrarTipos: false });
    guardar('tela · sem os quatro tipos', await ler());
  });

  it('a empresa sem nenhum produto, e a que não tem o custo de nenhum', async () => {
    const vazia = await b.novaEmpresa();
    guardar('tela · nenhum produto', await s.tela.ler(await vazia.pessoa('Helena Prado', 'presidente'), null, hoje));
    guardar('tela · gerente, nada a fazer', await s.tela.ler(await vazia.pessoa('Marina Lopes', 'gerente', { unidade: vazia.lojas[0] }), vazia.lojas[0], hoje));

    const semCusto = await b.novaEmpresa();
    const grupo = await semCusto.grupo('Pratos');
    const carne = await semCusto.insumo('Carne de sol desfiada', 0);
    const vendidos: ItemVendido[] = [];
    for (let i = 1; i <= 12; i++) {
      const nome = `${['Prato feito', 'Marmita', 'Porção'][i % 3]} da casa nº ${i}`;
      const ficha = i % 4 === 0 ? await semCusto.ficha(nome, []) : i % 4 === 1 ? await semCusto.ficha(nome, [{ nome: 'Carne de sol desfiada', item: carne }]) : null;
      vendidos.push({ prato: await semCusto.prato({ nome, grupo, ficha, venda: 20 + i }), quantidade: 130 - i * 7, preco: 20 + i });
    }
    await semCusto.venda(semCusto.lojas[0], hoje, vendidos);
    const tela = (await s.tela.ler(await semCusto.pessoa('Helena Prado', 'presidente'), null, hoje)) as TelaDoLucro;
    guardar('tela · nenhum custo', tela);
    expect([tela.semCusto, tela.pratos.length]).toEqual([12, 12]);
  });

  it('nomes compridos, milhões e duas lojas: o que mais aperta a tela', async () => {
    const casa = await b.novaEmpresa(['Loja Centro', 'Loja da Avenida das Palmeiras, esquina com a praça da estação']);
    const { t, lojas: [centro, palmeiras] } = casa;
    const u = await casa.pessoa('Helena Prado', 'presidente', { pin: true });
    await casa.direito('ifood_pelo_orzuni');
    await casa.direito('precos_na_99');
    await inserir(b.q, 'catalogo_taxas', { tenant_id: t, unidade_id: centro, taxas: TAXAS_DO_DESENHO });
    // O Pix do cardápio custa menos que a maquininha: no prato caro, o salão é o pior lugar, e o cardápio em branco segue o preço dele.
    for (const loja of [centro, palmeiras]) await casa.combinado(loja, 'pix_cardapio', 100);
    const banquetes = await casa.grupo('Banquetes, encomendas e refeições completas para levar');
    const bebidas = await casa.grupo('Bebidas');
    const id: Record<string, string> = {};
    const criar = async (chave: string, custo: number, p: Omit<NovoPrato, 'ficha'>) => {
      const item = await casa.insumo(`Ingredientes: ${p.nome}`, custo);
      id[chave] = await casa.prato({ grupo: banquetes, ficha: await casa.ficha(p.nome, [{ nome: `Ingredientes: ${p.nome}`, item }]), ...p, mais: { created_at: '2025-06-01T12:00:00Z', codigo: `G-${chave}`, ...p.mais } });
      return item;
    };
    const carnes = await criar('banquete', 690_000, { nome: 'Banquete da casa para quinhentas pessoas, com entrada, prato principal, sobremesa e bebida', venda: 748_900 });
    await criar('jantar', 512_345.67, { nome: 'Jantar de confraternização', venda: 899_999.9, ifood: 949_999.9, na99: 949_999.9 });
    await criar('almoco', 401_000, { nome: 'Almoço corporativo', venda: 780_000, ifood: 830_000 });
    await criar('coquetel', 180_000, { nome: 'Coquetel de inauguração', venda: 640_000, mais: { destaque: false } });
    await criar('promocao', 28.5, { nome: 'Costela no bafo, a da promoção', venda: 52.9, mais: { preco_promocional: 30 } });
    await criar('demais', 30, { nome: 'Moqueca de frutos do mar', venda: 19.9 });
    await criar('risoto', 27, { nome: 'Risoto de funghi', venda: 28.9 });
    await criar('picanha', 88, { nome: 'Picanha na tábua', venda: 92.9 });
    await criar('variavel', 25, { nome: 'Açaí batido na hora com frutas e granola', venda: 0, mais: { tipo: 'variavel' } });
    for (const [nome, preco] of [['Copo de 300 ml', 24], ['Tigela de 700 ml para dividir', 48]] as const) await inserir(b.q, 'produto_variacao', { tenant_id: t, produto_id: id.variavel, nome, preco_venda: preco });
    await criar('peso', 4.2, { nome: 'Suco vendido por litro', grupo: bebidas, venda: 14.5, ifood: 16 });
    // O que fica fora da conta, e o que está sem preço num aplicativo.
    await criar('semPreco', 9, { nome: 'Torta só do iFood', grupo: bebidas, venda: 10, mais: { disponivel_balcao: false, disponivel_cardapio: false, no_ifood: true } });
    await criar('parado', 9, { nome: 'Caldo verde de inverno', grupo: bebidas, venda: 10, mais: { disponivel_balcao: false, disponivel_cardapio: false } });
    await criar('saiu', 9, { nome: 'Prato antigo', grupo: bebidas, venda: 10, mais: { ativo: false } });
    await b.q('update produto set no_ifood = true where id = $1', [id.risoto]);
    const vender = (loja: string | null, itens: [string, number, number][], o = {}) => casa.venda(loja, hoje, itens.map(([p, quantidade, preco]) => ({ prato: id[p], quantidade, preco })), o);
    for (const loja of [centro, palmeiras]) {
      await vender(loja, [['banquete', 61, 748_900], ['jantar', 48, 899_999.9], ['almoco', 35, 780_000], ['coquetel', 2, 640_000], ['demais', 40, 19.9], ['risoto', 33, 28.9], ['picanha', 21, 92.9], ['peso', 12.35, 14.5]], { forma: 'voucher' });
      await vender(loja, [['banquete', 4, 748_900], ['promocao', 90, 30]], { canal: 'cardapio', pix: true });
      await vender(loja, [['jantar', 12, 949_999.9], ['almoco', 9, 830_000]], { canal: 'ifood', forma: 'online' });
    }
    await vender(centro, [['saiu', 3, 10], ['peso', 2, 14.5]]);
    for (const forma of ['Cartão', 'VR', 'Vale alimentação', 'Pix']) await vender(palmeiras, [['peso', 1.5, 14.5]], { forma });
    await vender(centro, [['peso', 7, 14.5]], { canal: 'keeta' });
    await vender(null, [['peso', 4, 14.5]]);
    await mudou(t, centro, id.banquete, '2026-12-30', [64_000_000, 69_000_000], [
      { itemId: carnes, nome: 'Carnes, peixes e frutos do mar para o serviço de quinhentas pessoas', dia: '2026-12-30', pct: 1234.5 },
      { itemId: randomUUID(), nome: 'Bebidas', dia: '2026-12-28', pct: 7, contra: 'custo' },
      { itemId: randomUUID(), nome: 'Sobremesas', dia: '2026-12-22', pct: 3, certo: true },
    ], ['balcao']);

    const deTodas = (await s.tela.ler(u, null, hoje)) as TelaDoLucro;
    guardar('tela · milhões, todas as lojas', deTodas);
    guardar('tela · milhões, uma loja', await s.tela.ler(u, centro, hoje));
    // O botão "Conferir as taxas" abre a gaveta da página, que é por loja.
    const taxas = new TaxasService(b.db, b.auditoria);
    const quem = { id: u.colaboradorId, perfil: 'presidente' };
    guardar('catálogo · as taxas', await taxas.ler(t, centro, quem));
    guardar('recusa · as taxas sem a loja', await recusa(taxas.ler(t, null, quem)));
    const doPrato = (chave: string) => deTodas.pratos.find((p) => p.produtoId === id[chave])!;
    const porque = (chave: string) => (doPrato(chave).sugestao as any)?.porque;
    expect([porque('demais'), porque('promocao'), doPrato('coquetel').tipo, deTodas.totais.sobrou > 100_000_000, deTodas.pedemMais > 0]).toEqual(['demais', 'promocao', 'sp', true, true]);
    const sugerida = doPrato('banquete').sugestao as Extract<TelaDoLucro['pratos'][number]['sugestao'], { para: number }>;
    expect([sugerida.lugar, sugerida.tambem]).toEqual(['balcao', ['cardapio']]);

    // ── o preço do salão, que o cardápio digital em branco segue ──
    const previa = await s.preco.previa(u, null, { mudancas: [{ prato: id.banquete, lugar: 'balcao', para: sugerida.para }] });
    guardar('prévia · o banquete no salão', previa);
    const { id: doBanquete } = await s.preco.mudar(u, null, corpo(previa.pratos[0].gravar));
    guardar('mudança · o banquete no salão', await s.preco.ver(u, doBanquete));

    // ── a lista dos mudados, em duas partes, com uma de cinco pratos no alto ──
    await b.q(
      `with m as (insert into lucro_mudanca (tenant_id, chave, feita_em) select $1, gen_random_uuid(), now() - n * interval '1 hour' from generate_series(1, 22) n returning id, tenant_id)
       insert into lucro_mudanca_item (mudanca_id, tenant_id, produto_id, lugar, de_centavos, para_centavos) select id, tenant_id, $2, 'balcao', 1890, 1990 from m`, [t, id.demais]);
    const cinco: Gravacao[] = [
      { prato: id.jantar, lugar: 'balcao', de: 89_999_990, para: 99_999_990 }, { prato: id.jantar, lugar: 'ifood', de: 94_999_990, para: 99_999_990 }, { prato: id.jantar, lugar: '99food', de: 94_999_990, para: 99_999_990 },
      { prato: id.almoco, lugar: 'cardapio', de: null, para: 81_000_000 }, { prato: id.coquetel, lugar: 'balcao', de: 64_000_000, para: 66_000_000 }, { prato: id.risoto, lugar: 'balcao', de: 2890, para: 3490 },
      { prato: id.picanha, lugar: 'balcao', de: 9290, para: 11_990 },
    ];
    const { id: osCinco } = await s.preco.mudar(u, null, corpo(cinco, { frase: 'mudar 5' }));
    await noIfood(t, centro, id.jantar, 'feito', 'aplicado');
    await noIfood(t, palmeiras, id.jantar, 'feito', 'recusado', { frase: 'O item está em revisão no iFood.' });
    guardar('mudança · os cinco', await s.preco.ver(u, osCinco));
    await b.q('update produto set preco_venda = 125 where id = $1', [id.picanha]);
    const primeira = await s.preco.listar(u, {});
    guardar('mudanças · a primeira parte', primeira);
    const segunda = await s.preco.listar(u, { antes: primeira.mudancas[primeira.mudancas.length - 1].id });
    guardar('mudanças · a segunda parte', segunda);
    expect([primeira.mudancas.length, primeira.haMais, segunda.mudancas.length, segunda.haMais]).toEqual([20, true, 4, false]);
    guardar('volta · prévia dos cinco', await s.preco.previaDaVolta(u, null, osCinco, {}));
  });
});
