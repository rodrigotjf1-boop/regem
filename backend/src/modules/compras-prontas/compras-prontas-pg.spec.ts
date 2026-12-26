import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasService } from '../compras/compras.service';
import { FornecedorService } from '../fornecedor/fornecedor.service';
import { ModuloService } from '../modulo/modulo.service';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { ComprasAjustesService, DE_FABRICA } from './compras-ajustes.service';
import { ComprasPinService } from './compras-pin.service';
import type { Loja } from './compras-prontas.comum';
import {
  abrirABancada, acertarOSaldo, aoMeioDia, apagarOsJogos, inserir, inserirVarias, linhaDoMovimento, receberNota, semearALojaDoPrototipo, semearOsJogos,
  semearOsOutrosPedidos, type Bancada, type LojaDoPrototipo, type Movimento,
} from './compras-prontas.semente.teste-spec';
import { AGORA, DO_PEDIDO, FORNECEDORES, HOJE, INSUMOS, insumo, JOGO, type ChaveFornecedor } from './compras-prontas.teste-spec';
import { diasParaLer, lerUso, sqlDasSaidas } from './consumo-do-insumo.leitura';
import { ContaDaLojaService } from './conta-da-loja.service';
import { lerEstoqueEPedidos } from './insumos-da-loja.leitura';
import { PedidosProntosRotina } from './pedidos-prontos.rotina';
import { PedidosProntosService } from './pedidos-prontos.service';
import type { PedidoNaGaveta } from './pedidos-prontos.telas';
import { lerNotas, sqlDasNotas } from './precos-do-insumo.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COMPRAS E FORNECEDORES (F1) contra Postgres de verdade (mig 623, só nuvem). A loja do protótipo entra no banco com as vendas dia a dia e
// as notas, e os pedidos prontos saem iguais aos desenhados. Depois: uma loja e uma empresa não alcançam a outra; a venda cancelada não é
// consumo; o que a pessoa mudou não é refeito; duas contas ao mesmo tempo dão uma; o pedido que vira pedido de sempre; os ajustes; a
// rotina; desligada, nada muda; e a prova do plano numa loja grande (V166). Daqui saem também as respostas que o roteiro de tela usa.
// Tudo inventado.
const doRoteiro = respostasDoRoteiro('pedidos-prontos-respostas.json');
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('compras-prontas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const depois = (minutos: number, de = AGORA) => new Date(de.getTime() + minutos * 60_000);
const recusa = (p: Promise<unknown>, code: string, details?: unknown) =>
  expect(p).rejects.toMatchObject({ response: { code, ...(details === undefined ? {} : { details }) } });

descrever('compras e fornecedores (Postgres)', () => {
  /** A empresa do protótipo: duas lojas, e só o Centro tem estoque. A vizinha: uma loja só. E a loja grande, para o plano. */
  const [T, V, G] = [randomUUID(), randomUUID(), randomUUID()];
  let p: LojaDoPrototipo;
  let vizinha: { loja: string; fornecedor: string; insumo: string };
  let [renata, bruna, lia, vera] = [] as unknown as AuthUser[];
  let centro: Loja;

  let bancada: Bancada;
  let pool: Pool;
  let db: any;
  let conta: ContaDaLojaService;
  let compras: ComprasService;
  let pedidos: PedidosProntosService;
  let ajustes: ComprasAjustesService;
  let rotina: PedidosProntosRotina;

  const q = (texto: string, valores: unknown[] = []) => bancada.q(texto, valores);

  // ─── A semente ───────────────────────────────────────────────────────────

  const semearAVizinha = async () => {
    const loja = await inserir(q, 'unidade', { tenant_id: V, nome: 'Única' });
    const fornecedor = await inserir(q, 'fornecedor', { tenant_id: V, nome: 'Atacado da Vizinha' });
    const item = await inserir(q, 'item_estoque', { tenant_id: V, nome: 'Arroz', unidade_medida: 'kg', fornecedor_id: fornecedor });
    await inserir(q, 'produto', { tenant_id: V, nome: 'Prato sem ficha', preco_venda: 10 });
    vizinha = { loja, fornecedor, insumo: item };
    vera = await bancada.pessoa(V, 'Vera', 'presidente', null);
  };

  beforeAll(async () => {
    bancada = await abrirABancada('compras-prontas-pg');
    ({ pool, db } = bancada);
    const auditoria = new AuditoriaService(db);
    conta = new ContaDaLojaService(db);
    compras = new ComprasService(db, { emit: () => true } as any, auditoria);
    pedidos = new PedidosProntosService(db, conta, compras, auditoria);
    ajustes = new ComprasAjustesService(db, auditoria, new ComprasPinService(db, auditoria));
    rotina = new PedidosProntosRotina(db, conta);

    await q(`insert into empresa (id, nome) values ($1, 'Lanchonete de Teste'), ($2, 'Vizinha de Teste'), ($3, 'Loja Grande de Teste')`, [T, V, G]);
    p = await semearALojaDoPrototipo(q, T);
    centro = { id: p.centro, nome: 'Centro', fuso: null, sozinha: false };
    renata = await bancada.pessoa(T, 'Renata', 'presidente', null);
    bruna = await bancada.pessoa(T, 'Bruna', 'gerente', p.centro);
    lia = await bancada.pessoa(T, 'Lia', 'gerente', p.norte, true);
    await semearAVizinha();
    await semearOsJogos(q);
  });

  afterAll(async () => {
    if (!bancada) return;
    await apagarOsJogos(q).catch(() => undefined);
    // A loja grande deixa 55 mil linhas mortas na tabela que quase toda spec usa, e o plano das seguintes sairia torto (ERR-276).
    await q('delete from movimento_estoque where tenant_id = $1', [G]).catch(() => undefined);
    await q('vacuum analyze movimento_estoque').catch(() => undefined);
    await bancada.fechar([T, V, G]);
  });

  // ─── Os passos de cada teste ─────────────────────────────────────────────

  /** O que o teste mexeu e tem de voltar. */
  let desfazer: (() => Promise<unknown>)[] = [];
  let marca = 0;

  beforeEach(async () => {
    marca = Number((await q('select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1', [T]))[0].seq);
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    process.env.COMPRAS_PRONTAS = '1';
    for (const volta of desfazer.reverse()) await volta();
    desfazer = [];
    for (const tabela of ['compra_rascunho', 'compra_rascunho_loja', 'compra_item', 'compra_lista']) await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [[T, V]]);
    await q(
      `insert into compra_ajuste (tenant_id, ultimo_numero) values ($1, 3)
       on conflict (tenant_id) do update set deixar_pronto = true, janela_semanas = 4, contar_eventos = true, avisar_acima_pontos = 5, altas_seguidas = 3, ultimo_numero = 3`,
      [T],
    );
  });

  const trilha = async () => (await q('select acao, detalhe, unidade_id::text as loja from audit_log where tenant_id = $1 and seq > $2 order by seq', [T, marca])) as any[];
  const movimentar = async (tenantId: string, lojaId: string | null, ...movimentos: Movimento[]): Promise<string[]> => {
    const linhas = movimentos.map((m) => linhaDoMovimento(tenantId, lojaId, m));
    await inserirVarias(q, 'movimento_estoque', linhas);
    const ids = linhas.map((l) => l.id);
    desfazer.push(() => q('delete from movimento_estoque where id = any($1::uuid[])', [ids]));
    return ids;
  };
  const mudarColuna = async (tabela: string, chave: string, id: string, coluna: string, valor: unknown) => {
    const [antes] = await q(`select ${coluna} as v from ${tabela} where ${chave} = $1`, [id]);
    await q(`update ${tabela} set ${coluna} = $2 where ${chave} = $1`, [id, valor]);
    desfazer.push(() => q(`update ${tabela} set ${coluna} = $2 where ${chave} = $1`, [id, antes.v]));
  };
  /** Um insumo só do teste, sem fornecedor: não entra em pedido nenhum. */
  const insumoNovo = (tenantId = T, loja: string | null = p.centro) => inserir(q, 'item_estoque', { tenant_id: tenantId, unidade_id: loja, nome: `Insumo ${randomUUID()}`, unidade_medida: 'kg' });
  /** Uma comanda, sozinha no dia. */
  const venda = async (tenantId: string, loja: string, dia: string, status = 'fechada') => {
    const id = await inserir(q, 'comanda', {
      tenant_id: tenantId, unidade_id: loja, status, forma: 'dinheiro', total: 1, aberta_em: aoMeioDia(dia), fechada_em: aoMeioDia(dia), cancelada_em: status === 'cancelada' ? aoMeioDia(dia) : null,
    });
    desfazer.push(() => q('delete from comanda where id = $1', [id]));
    return id;
  };

  const abertos = async (tenantId = T) =>
    (await q(
      `select r.numero, r.versao, f.nome as fornecedor, r.total_centavos::int as total from compra_rascunho r join fornecedor f on f.id = r.fornecedor_id
        where r.tenant_id = $1 and r.situacao = 'aberto' order by r.numero`,
      [tenantId],
    )) as { numero: number; versao: number; fornecedor: string; total: number }[];
  const refazer = (agora = AGORA) => conta.refazer(T, centro, agora);
  /** O pedido aberto do fornecedor, como o presidente o vê. */
  const pronto = async (chave: ChaveFornecedor, agora = AGORA): Promise<PedidoNaGaveta> => {
    const lista = await pedidos.listar(renata, p.centro, agora);
    const achado = lista.pedidos.find((x) => x.fornecedor.id === p.fornecedor[chave]);
    if (!achado) throw new Error(`sem pedido pronto de ${chave}`);
    return pedidos.ver(renata, p.centro, achado.id, agora);
  };
  const item = (g: PedidoNaGaveta, chave: string) => g.itens.find((i) => i.itemId === p.item[chave])!;
  const quantos = (g: PedidoNaGaveta) => Object.fromEntries(g.itens.map((i) => [INSUMOS.find((x) => p.item[x.chave] === i.itemId)?.chave, i.embalagens]));

  /** Segura a vez da loja noutra conexão até `quantas` ficarem na fila atrás dela, e só então solta (V72). */
  const comAVezPresa = async (lojaId: string, quantas: number, disparar: () => Promise<unknown>[], comTodasNaFila?: () => Promise<unknown>) => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pedido-pronto:${lojaId}`]);
      const { pid } = (await c.query('select pg_backend_pid() as pid')).rows[0];
      const feitas = Promise.allSettled(disparar());
      for (let vez = 0; ; vez++) {
        const [{ n }] = await q('select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))', [pid]);
        if (n >= quantas) break;
        if (vez > 400) throw new Error(`só ${n} na fila`);
        await new Promise((r) => setTimeout(r, 25));
      }
      await comTodasNaFila?.();
      await c.query('commit');
      return await feitas;
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
  };
  const deram = (r: PromiseSettledResult<unknown>[]) => r.map((x) => (x.status === 'fulfilled' ? 'fez' : ((x.reason as any)?.response?.code ?? String(x.reason))));

  // ─── Os pedidos do protótipo ─────────────────────────────────────────────

  it('na terça às 7h, os três pedidos do protótipo saem prontos, na ordem de quem fecha primeiro', async () => {
    const lista = await pedidos.listar(renata, p.centro, AGORA);
    expect(lista).toMatchObject({
      ligado: true,
      conta: { em: 'hoje, às 07:00', proxima: 'hoje, às 15:00', falhou: false },
      falta: { fornecedores: { quantos: 1, nomes: ['Adega Porto Novo'] }, comeco: null },
    });
    expect(lista.pedidos.map((x) => [x.numero, x.fornecedor.nome, x.totalCentavos, x.entrega.dia, x.limite.dia, x.limite.hora, x.produtos.length])).toEqual([
      [4, 'Bebidas Litoral', 183540, '2027-01-13', '2027-01-12', '15:00', 2],
      [5, 'Hortifrúti Vale Verde', 40200, '2027-01-13', '2027-01-12', '16:00', 3],
      [6, 'Distribuidora Boa Mesa', 292550, '2027-01-14', '2027-01-13', '12:00', 4],
    ]);
    // Cada insumo, com a quantidade e o valor do protótipo.
    const itens = (await Promise.all(lista.pedidos.map((x) => pedidos.ver(renata, p.centro, x.id, AGORA)))).flatMap((g) => g.itens);
    for (const i of DO_PEDIDO) {
      const lido = itens.find((x) => x.itemId === p.item[i.chave])!;
      expect([i.chave, lido.embalagens, lido.precoCentavos, lido.totalCentavos]).toEqual([i.chave, i.esperado.embalagens, i.preco, i.esperado.total]);
    }
    expect(itens).toHaveLength(DO_PEDIDO.length);
  });

  it('a conta aberta de cada produto, o jogo de domingo e para quem vai', async () => {
    const g = await pronto('litoral');
    expect(g).toMatchObject({
      numero: 4, versao: 1, situacao: 'aberto', fechado: null, listaId: null, mexido: false, quemMexeu: null, semPreco: 0,
      loja: { id: p.centro, nome: 'Centro' },
      fornecedor: { nome: 'Bebidas Litoral', contato: 'Caio', telefone: '(21) 90000-0000', email: 'litoral@exemplo.test' },
      contaEm: 'hoje, às 07:00',
      eventos: ['Domingo, 17/01, tem jogo (Azulão x Estrela). Pelos dias parecidos, somei 60 garrafas e 40 latas.'],
    });
    expect(item(g, 'refri')).toMatchObject({ quantidade: '25 fardos', noEstoque: '300 latas', embalagem: 'fardo de 12 latas', tem: '96 latas', avisos: [], saidas: null, inteira: true });
    expect(item(g, 'refri').conta).toBe('usa 38 por dia, até terça, 19/01, são 304, mais 40 do jogo, tem 96, mínimo 48 → 296, em fardo de 12: 300');
    expect(item(g, 'agua')).toMatchObject({ embalagens: 0, dura: 'Dura 11 dias', totalCentavos: 0 });
  });

  it('a conta de agora fica guardada: abrir de novo não refaz nada, e meia hora depois refaz', async () => {
    await pedidos.listar(renata, p.centro, AGORA);
    const feita = jest.spyOn(conta, 'refazer');
    await pedidos.listar(bruna, p.centro, depois(29));
    expect(feita).not.toHaveBeenCalled();
    expect((await pedidos.listar(bruna, p.centro, depois(31))).conta?.em).toBe('hoje, às 07:31');
    expect(feita).toHaveBeenCalledTimes(1);
    // Nada mudou: os mesmos pedidos, com o mesmo número e a mesma versão.
    expect(await abertos()).toEqual([
      { numero: 4, versao: 1, fornecedor: 'Bebidas Litoral', total: 183540 },
      { numero: 5, versao: 1, fornecedor: 'Hortifrúti Vale Verde', total: 40200 },
      { numero: 6, versao: 1, fornecedor: 'Distribuidora Boa Mesa', total: 292550 },
    ]);
  });

  it('a primeira vez: ninguém disse o dia de nenhum fornecedor, e a tela mostra o caminho inteiro', async () => {
    expect(await pedidos.listar(vera, null, AGORA)).toEqual({
      ligado: true,
      conta: { em: 'hoje, às 07:00', proxima: 'amanhã, às 07:00', falhou: false },
      pedidos: [],
      enviados: [],
      falta: { fornecedores: { quantos: 1, nomes: ['Atacado da Vizinha'] }, comeco: { semMinimo: 1, semFicha: 1 } },
    });
  });

  // ─── Quem vê o quê ───────────────────────────────────────────────────────

  it('sem "Ver valores em R$", o pedido vem sem nenhum preço; na outra loja e na outra empresa, não vem', async () => {
    await refazer();
    const semPreco = await pedidos.listar(bruna, p.centro, AGORA);
    expect(semPreco.pedidos).toHaveLength(3);
    const g = await pedidos.ver(bruna, p.centro, semPreco.pedidos[0].id, AGORA);
    for (const corpo of [semPreco, g]) {
      const texto = JSON.stringify(corpo);
      expect(texto.match(/"\w*Centavos":(?!null)[^,}]*/g)).toBeNull();
      expect(texto).not.toContain('R$');
    }

    const id = semPreco.pedidos[0].id;
    expect(await pedidos.listar(lia, p.norte, AGORA)).toMatchObject({ ligado: true, pedidos: [] });
    for (const [quem, loja] of [[lia, p.norte], [vera, null], [vera, vizinha.loja], [vera, p.centro]] as const) {
      await recusa(pedidos.ver(quem, loja, id, AGORA), 'RASCUNHO_NAO_ENCONTRADO');
      await recusa(pedidos.mudarQuantidades(quem, loja, id, { versao: 1, itens: [{ itemId: p.item.refri, embalagens: 1 }] }, AGORA), 'RASCUNHO_NAO_ENCONTRADO');
      await recusa(pedidos.voltar(quem, loja, id, { versao: 1 }, AGORA), 'RASCUNHO_NAO_ENCONTRADO');
      await recusa(pedidos.abrir(quem, loja, id, { versao: 1 }, AGORA), 'RASCUNHO_NAO_ENCONTRADO');
    }
    await recusa(pedidos.ver(renata, p.centro, 'nada', AGORA), 'RASCUNHO_NAO_ENCONTRADO');
    // Quem não tem loja no cadastro: a tela segue como sempre, e a ação diz o motivo.
    expect(await pedidos.listar({ ...bruna, unidadeId: null } as AuthUser, NIL_UUID, AGORA)).toEqual({ ligado: false, conta: null, pedidos: [], enviados: [], falta: null });
    await recusa(pedidos.refazer(bruna, NIL_UUID, AGORA), 'SEM_LOJA');
  });

  it('em todas as lojas, o presidente vê os pedidos de cada uma sem esperar a conta; para refazer, escolhe a loja', async () => {
    const feita = jest.spyOn(conta, 'refazer');
    expect(await pedidos.listar(renata, null, AGORA)).toMatchObject({ ligado: true, conta: { em: null, proxima: null, falhou: false }, pedidos: [] });
    expect(feita).not.toHaveBeenCalled();
    await refazer();
    const lista = await pedidos.listar(renata, null, AGORA);
    expect(lista.pedidos.map((x) => [x.numero, x.loja.nome])).toEqual([[4, 'Centro'], [5, 'Centro'], [6, 'Centro']]);
    await recusa(pedidos.refazer(renata, null, AGORA), 'ESCOLHA_A_LOJA');
  });

  // ─── O que a conta lê ────────────────────────────────────────────────────

  it('o consumo: a venda e a produção contam, a perda fica à parte, e a venda cancelada não é consumo', async () => {
    const [novo, dia] = [await insumoNovo(), '2027-01-05'];
    const saida = (quantidade: number, o: Partial<Movimento> = {}): Movimento => ({ item: novo, tipo: 'saida', quantidade, dia, ...o });
    await movimentar(
      T, p.centro,
      saida(5, { ref: ['venda', await venda(T, p.centro, dia)] }),
      saida(7, { ref: ['venda', await venda(T, p.centro, dia, 'cancelada')] }),
      { item: novo, tipo: 'entrada', quantidade: 7, dia: '2027-01-06', motivo: 'estorno', ref: ['estorno', randomUUID()] },
      saida(3, { ref: ['producao', randomUUID()] }),
      saida(2, { ref: ['desperdicio', randomUUID()] }),
      saida(11, { motivo: 'uso interno' }),
      { item: novo, tipo: 'ajuste', quantidade: -4, dia, ref: ['saldo_contado', randomUUID()] },
      saida(13, { loja: p.norte, ref: ['venda', await venda(T, p.norte, dia)] }),
      saida(1, { dia: HOJE, ref: ['venda', await venda(T, p.centro, HOJE)] }),
      saida(9, { dia: somarDias(HOJE, -200), ref: ['venda', await venda(T, p.centro, somarDias(HOJE, -200))] }),
    );
    // Sem loja numa empresa de duas: não é de nenhuma.
    const [solto] = await movimentar(T, p.centro, saida(17, { ref: ['venda', await venda(T, p.centro, dia)] }));
    await q('update movimento_estoque set unidade_id = null where id = $1', [solto]);

    const uso = (await lerUso(db, T, centro, { hoje: HOJE, semanas: 4, eventos: [] })).get(novo)!;
    expect({ ...uso, porDia: Object.fromEntries(uso.porDia) }).toEqual({ porDia: { [dia]: 8, [HOJE]: 1 }, hoje: 1, venda: 5, producao: 3, perda: 2 });
  });

  it('na empresa de uma loja só, o movimento e a entrada antigos, sem loja, são dela', async () => {
    const dia = '2027-01-05';
    const ids = await movimentar(
      V, vizinha.loja,
      { item: vizinha.insumo, tipo: 'saida', quantidade: 6, dia, ref: ['venda', await venda(V, vizinha.loja, dia)] },
      { item: vizinha.insumo, tipo: 'saida', quantidade: 4, dia, ref: ['venda', await venda(V, vizinha.loja, dia)] },
      { item: vizinha.insumo, tipo: 'entrada', quantidade: 50, custo: 5, dia, motivo: 'compra' },
    );
    await q('update movimento_estoque set unidade_id = null where id = any($1::uuid[])', [ids.slice(1)]);
    const loja = { id: vizinha.loja, fuso: null, sozinha: true };
    expect((await lerUso(db, V, loja, { hoje: HOJE, semanas: 4, eventos: [] })).get(vizinha.insumo)?.porDia.get(dia)).toBe(10);
    expect((await lerNotas(db, V, loja, [vizinha.insumo], HOJE)).get(vizinha.insumo)).toEqual([
      { dia, preco: 5, quantidade: 50, fornecedorId: null, fornecedor: null, marca: null, origem: 'entrada' },
    ]);
    expect((await lerEstoqueEPedidos(db, V, loja)).insumos.map((i) => i.saldo)).toEqual([40]);
  });

  it('as notas: a corrigida vale pelo lançamento de agora, a desfeita e a bonificação não valem', async () => {
    const novo = await insumoNovo();
    const nota = async (dia: string, loja: string, ...itens: [quantidade: number, custo: number][]) => {
      const ids = await receberNota(q, T, loja, { fornecedor: p.fornecedor.mesa, dia, itens: itens.map(([quantidade, custo]) => ({ item: novo, quantidade, custo })) });
      desfazer.push(() => q('delete from movimento_estoque where id = any($1::uuid[])', [ids]));
      return ids;
    };
    await nota('2026-12-01', p.centro, [10, 10]);
    await nota('2026-12-05', p.centro, [10, 0]);
    await nota('2026-12-08', p.centro, [10, 10], [10, 12]);
    const [errada] = await nota('2026-12-15', p.centro, [1, 99]);
    const [desfeita] = await nota('2026-12-20', p.centro, [10, 77]);
    await nota('2026-12-22', p.norte, [10, 55]);
    const estorno = (id: string, quantidade: number, custo: number, dia: string): Movimento => ({
      item: novo, tipo: 'entrada', quantidade: -quantidade, custo, dia, motivo: 'Digitada errada', ref: ['correcao_estorno', id], corrige: id,
    });
    await movimentar(
      T, p.centro, estorno(errada, 1, 99, '2026-12-15'), estorno(desfeita, 10, 77, '2026-12-20'),
      // O lançamento novo aponta para o que corrigiu, e a raiz diz o documento e o fornecedor.
      { item: novo, tipo: 'entrada', quantidade: 10, custo: 9.9, dia: '2026-12-15', motivo: 'Digitada errada', ref: ['correcao', errada], corrige: errada },
      // Entrada que não é compra.
      { item: novo, tipo: 'entrada', quantidade: 5, custo: 3, dia: '2026-12-30', motivo: 'producao', ref: ['producao', randomUUID()] },
    );
    const lidas = (await lerNotas(db, T, centro, [novo], HOJE)).get(novo)!;
    expect(lidas.map((n) => [n.dia, n.preco, n.quantidade, n.fornecedor])).toEqual([
      ['2026-12-01', 10, 10, 'Distribuidora Boa Mesa'],
      ['2026-12-08', 11, 20, 'Distribuidora Boa Mesa'],
      ['2026-12-15', 9.9, 10, 'Distribuidora Boa Mesa'],
    ]);
    // A empresa inteira vê também a da outra loja; outra empresa, nenhuma.
    expect((await lerNotas(db, T, null, [novo], HOJE)).get(novo)!.map((n) => n.preco)).toEqual([10, 11, 9.9, 55]);
    expect(await lerNotas(db, V, null, [novo], HOJE)).toEqual(new Map());
  });

  it('o que já está pedido sai da conta; o esquecido e o sem loja não contam, e a tela diz', async () => {
    const pedir = async (nome: string, loja: string | null, dia: string, quantidade: number) => {
      const lista = await inserir(q, 'compra_lista', { tenant_id: T, unidade_id: loja, nome, data_recebimento: dia, fornecedor_id: p.fornecedor.litoral });
      await inserir(q, 'compra_item', { tenant_id: T, lista_id: lista, item_id: p.item.refri, quantidade });
      return lista;
    };
    await pedir('Para amanhã', p.centro, '2027-01-13', 120);
    await pedir('Esquecido', p.centro, '2026-12-20', 500);
    await pedir('Sem loja', null, '2027-01-13', 600);
    await pedir('Para depois da entrega seguinte', p.centro, '2027-01-25', 700);
    await pedir('Da outra loja', p.norte, '2027-01-13', 800);
    const recebido = await pedir('Já recebido', p.centro, '2027-01-11', 900);
    await q(`update compra_lista set status = 'recebida' where id = $1`, [recebido]);
    const excluido = await pedir('Excluído', p.centro, '2027-01-13', 1000);
    await compras.removerLista(T, excluido, p.centro);

    const refri = item(await pronto('litoral'), 'refri');
    // 296 que faltavam, menos 120: 176, em fardo de 12.
    expect(refri.embalagens).toBe(15);
    expect(refri.conta).toContain('120');
    expect(refri.avisos).toEqual([
      'Não contei o pedido "Esquecido", de 500 latas para 20/12: ele está atrasado há mais de 7 dias. Receba ou exclua em Estoque › Pedidos.',
      'Não contei o pedido "Sem loja", de 600 latas para 13/01: ele está sem loja. Receba ou exclua em Estoque › Pedidos.',
    ]);
  });

  // ─── Duas contas ao mesmo tempo ──────────────────────────────────────────

  it('quatro contas ao mesmo tempo dão os mesmos três pedidos, e a leitura mais velha não passa por cima', async () => {
    const r = await comAVezPresa(p.centro, 4, () => [refazer(depois(3)), refazer(depois(1)), refazer(depois(2)), refazer()]);
    expect(deram(r)).toEqual(['fez', 'fez', 'fez', 'fez']);
    expect((await abertos()).map((x) => [x.numero, x.versao])).toEqual([[4, 1], [5, 1], [6, 1]]);
    expect((await q('select ultimo_numero from compra_ajuste where tenant_id = $1', [T]))[0].ultimo_numero).toBe(6);
    expect((await pedidos.listar(renata, p.centro, depois(4))).conta?.em).toBe('hoje, às 07:03');
    // O mesmo insumo em dois pedidos da loja: o banco recusa.
    const [r4] = await q(`select id from compra_rascunho where tenant_id = $1 and numero = 4`, [T]);
    await expect(
      q(`insert into compra_rascunho_item (rascunho_id, item_id, tenant_id, unidade_id, embalagens, quantidade, embalagens_da_conta, conta)
         select $1, item_id, tenant_id, unidade_id, 1, 1, 1, conta from compra_rascunho_item where rascunho_id <> $1 and tenant_id = $2 limit 1`, [r4.id, T]),
    ).rejects.toMatchObject({ code: '23505', constraint: 'uq_compra_rascunho_item_vale' });
  });

  it('o ajuste mudado no meio da conta: ela lê de novo, com o de agora', async () => {
    const r = await comAVezPresa(p.centro, 1, () => [refazer()], () => ajustes.salvar(renata, { janelaSemanas: 8 }, AGORA));
    expect(deram(r)).toEqual(['fez']);
    const [{ dias }] = await q(`select (conta->>'dias')::int as dias from compra_rascunho_item where tenant_id = $1 and item_id = $2`, [T, p.item.refri]);
    const [{ dias: antes }] = [{ dias: diasParaLer({ hoje: HOJE, semanas: 4, eventos: [] }).length }];
    expect(antes).toBe(85);
    // 56 dias, menos os feriados e os dois jogos.
    expect(dias).toBe(51);
  });

  // ─── A pessoa muda ───────────────────────────────────────────────────────

  it('o que a pessoa mudou fica: a conta se refaz ao lado, e não passa por cima', async () => {
    const antes = await pronto('litoral');
    const corpo = { versao: antes.versao, itens: [{ itemId: p.item.refri, embalagens: 30 }] };
    const g = await pedidos.mudarQuantidades(renata, p.centro, antes.id, corpo, depois(1));
    expect(g).toMatchObject({ versao: 2, mexido: true, totalCentavos: 30 * 3780 + 89040, quemMexeu: { nome: 'Renata', quando: 'hoje, às 07:01' } });
    expect(item(g, 'refri')).toMatchObject({ embalagens: 30, daConta: 25, quantidade: '30 fardos', noEstoque: '360 latas', quemMudou: 'Renata' });
    // A resposta que se perdeu e veio de novo: a mesma coisa, sem gravar outra vez.
    expect(await pedidos.mudarQuantidades(renata, p.centro, antes.id, corpo, depois(2))).toMatchObject({ versao: 2, quemMexeu: { quando: 'hoje, às 07:01' } });
    expect((await trilha()).map((x) => [x.acao, x.loja, x.detalhe])).toEqual([
      ['mudou_pedido_pronto', p.centro, { numero: 4, fornecedor: 'Bebidas Litoral', entrega: '2027-01-13', mudou: [{ produto: 'Refrigerante em lata', de: 25, para: 30 }] }],
    ]);

    // Saíram 50 latas: a conta ao lado muda, e a quantidade da pessoa continua. A versão também: o que ela vai mandar é o mesmo.
    await movimentar(T, p.centro, { item: p.item.refri, tipo: 'saida', quantidade: 50, dia: HOJE, motivo: 'venda', ref: ['venda', await venda(T, p.centro, HOJE)] });
    await refazer(depois(60));
    const refeito = await pronto('litoral', depois(61));
    expect(refeito).toMatchObject({ versao: 2, mexido: true, contaEm: 'hoje, às 08:00' });
    expect(item(refeito, 'refri')).toMatchObject({ embalagens: 30, daConta: 26, conta: expect.stringContaining('hoje já saíram 50') });

    // Voltar à conta: a de agora, inteira.
    const voltou = await pedidos.voltar(renata, p.centro, antes.id, { versao: 2 }, depois(62));
    expect(voltou).toMatchObject({ mexido: false, quemMexeu: null });
    expect(item(voltou, 'refri')).toMatchObject({ embalagens: 26, daConta: 26, quemMudou: null });
    expect(await pedidos.voltar(renata, p.centro, antes.id, { versao: 2 }, depois(63))).toMatchObject({ versao: voltou.versao });
  });

  it('a versão velha, a meia caixa e o produto de outro pedido são recusados, e nada se grava', async () => {
    const g = await pronto('litoral');
    const mudar = (corpo: unknown, quem = renata) => pedidos.mudarQuantidades(quem, p.centro, g.id, corpo, AGORA);
    await recusa(mudar({ versao: 1, itens: [{ itemId: p.item.refri, embalagens: 2.5 }] }), 'QUANTIDADE_INTEIRA', { itens: [p.item.refri] });
    await recusa(mudar({ versao: 1, itens: [{ itemId: p.item.tomate, embalagens: 1 }] }), 'ITEM_FORA', { itens: [p.item.tomate] });
    for (const ruim of [{}, { versao: 1, itens: [] }, { versao: 1, itens: [{ itemId: p.item.refri, embalagens: -1 }] }, { versao: 1, itens: [{ itemId: p.item.refri, embalagens: 1 }], total: 1 }])
      await recusa(mudar(ruim), 'CORPO_INVALIDO');
    await mudar({ versao: 1, itens: [{ itemId: p.item.refri, embalagens: 30 }] });
    // Outra pessoa, com a tela de antes: recebe o pedido como está agora, sem preço, porque ela não vê valores.
    const recusada = await mudar({ versao: 1, itens: [{ itemId: p.item.refri, embalagens: 20 }] }, bruna).catch((e) => e.response);
    expect(recusada).toMatchObject({ code: 'RASCUNHO_MUDOU', details: { pedido: { versao: 2, totalCentavos: null } } });
    expect(quantos(await pronto('litoral'))).toEqual({ refri: 30, cerveja: 7, agua: 0 });
  });

  it('tudo em zero: a pessoa não pede desta vez, e o próximo só vem na entrega seguinte', async () => {
    const antes = await pronto('litoral');
    const zerar = { versao: 1, itens: [{ itemId: p.item.refri, embalagens: 0 }, { itemId: p.item.cerveja, embalagens: 0 }] };
    const g = await pedidos.mudarQuantidades(bruna, p.centro, antes.id, zerar, AGORA);
    expect(g).toMatchObject({ situacao: 'descartado', fechado: 'Bruna disse que não pede desta vez.' });
    expect((await trilha()).map((x) => x.acao)).toEqual(['dispensou_pedido_pronto']);
    await refazer(depois(10));
    expect((await abertos()).map((x) => x.numero)).toEqual([5, 6]);
    await recusa(pedidos.abrir(renata, p.centro, antes.id, { versao: 2 }, depois(11)), 'RASCUNHO_FECHADO');
    // Uma semana depois, a entrega é outra: nasce outro, com número novo.
    const naOutra = new Date('2027-01-18T10:00:00.000Z');
    await refazer(naOutra);
    expect((await pronto('litoral', naOutra)).numero).toBeGreaterThan(6);
  });

  // ─── O pedido de sempre ──────────────────────────────────────────────────

  const listaGravada = async (id: string) => {
    const [lista] = await q(
      `select nome, status, unidade_id::text as loja, fornecedor_id::text as fornecedor, to_char(data_recebimento, 'YYYY-MM-DD') as dia, deleted_at is null as viva from compra_lista where id = $1`, [id],
    );
    const itens = await q('select item_id::text as item, quantidade::float8 as quantidade, custo_unitario as custo, marca from compra_item where lista_id = $1', [id]);
    return { ...lista, itens: Object.fromEntries(itens.map((i) => [INSUMOS.find((x) => p.item[x.chave] === i.item)?.chave, [i.quantidade, i.custo, i.marca]])) };
  };

  it('abrir cria o pedido de sempre, uma vez só, e o rascunho não volta para a mesma entrega', async () => {
    const g = await pronto('litoral');
    // Duas pessoas ao mesmo tempo, e a conta que se refaz: um pedido.
    const r = await comAVezPresa(p.centro, 3, () => [
      pedidos.abrir(renata, p.centro, g.id, { versao: 1 }, depois(1)), pedidos.abrir(bruna, p.centro, g.id, { versao: 1 }, depois(1)), refazer(depois(1)),
    ]);
    expect(deram(r)).toEqual(['fez', 'fez', 'fez']);
    const { listaId, nome } = (r[0] as PromiseFulfilledResult<any>).value;
    expect((r[1] as PromiseFulfilledResult<any>).value).toEqual({ listaId, nome });
    expect(nome).toBe('Bebidas Litoral, 13/01 (nº 4)');
    expect(await listaGravada(listaId)).toEqual({
      nome, status: 'aberta', loja: p.centro, fornecedor: p.fornecedor.litoral, dia: '2027-01-13', viva: true, itens: { refri: [300, null, null], cerveja: [168, null, null] },
    });
    expect(await q('select count(*)::int as n from compra_lista where tenant_id = $1', [T])).toEqual([{ n: 1 }]);
    expect((await trilha()).map((x) => x.acao)).toEqual(['abriu_pedido_pronto']);

    await refazer(depois(30));
    expect((await abertos()).map((x) => x.numero)).toEqual([5, 6]);
    expect(await pedidos.ver(renata, p.centro, g.id, depois(30))).toMatchObject({ situacao: 'virou_pedido', listaId, fechado: expect.stringContaining('Já virou pedido') });
    await recusa(pedidos.mudarQuantidades(renata, p.centro, g.id, { versao: 1, itens: [{ itemId: p.item.refri, embalagens: 1 }] }, depois(30)), 'RASCUNHO_FECHADO');

    // O pedido excluído: a entrega volta a valer, com outro número, e o rascunho de antes diz o que houve.
    await compras.removerLista(T, listaId, p.centro);
    await recusa(pedidos.abrir(renata, p.centro, g.id, { versao: 1 }, depois(31)), 'RASCUNHO_FECHADO');
    expect((await pedidos.ver(renata, p.centro, g.id, depois(31))).fechado).toContain('foi excluído');
    await refazer(depois(32));
    expect((await abertos()).map((x) => [x.numero, x.fornecedor])).toEqual([[5, 'Hortifrúti Vale Verde'], [6, 'Distribuidora Boa Mesa'], [7, 'Bebidas Litoral']]);
  });

  it('produto com duas marcas: sem uma compra que diga qual, a pessoa escolhe', async () => {
    await mudarColuna('item_estoque', 'id', p.item.refri, 'marcas', JSON.stringify(['Azul', 'Verde']));
    const g = await pronto('litoral');
    expect(item(g, 'refri')).toMatchObject({ marca: null, marcas: ['Azul', 'Verde'] });
    const abrir = (corpo: unknown) => pedidos.abrir(renata, p.centro, g.id, corpo, AGORA);
    const pergunta = { itens: [{ itemId: p.item.refri, nome: 'Refrigerante em lata', marcas: ['Azul', 'Verde'] }] };
    await recusa(abrir({ versao: 1 }), 'ESCOLHA_A_MARCA', pergunta);
    await recusa(abrir({ versao: 1, marcas: [{ itemId: p.item.refri, marca: 'Roxa' }] }), 'ESCOLHA_A_MARCA', pergunta);
    const { listaId } = await abrir({ versao: 1, marcas: [{ itemId: p.item.refri, marca: 'Verde' }] });
    expect((await listaGravada(listaId)).itens.refri).toEqual([300, null, 'Verde']);
  });

  it('chegou mercadoria, ou alguém já pediu: em vez de pedir em dobro, mostra a conta de agora', async () => {
    const g = await pronto('litoral');
    await compras.createLista(T, { nome: 'Feito à mão', fornecedorId: p.fornecedor.litoral, dataRecebimento: '2027-01-13', itens: [{ itemId: p.item.refri, quantidade: 300 }] } as any, p.centro);
    const recusada = await pedidos.abrir(renata, p.centro, g.id, { versao: 1 }, depois(5)).catch((e) => e.response);
    expect(recusada).toMatchObject({ code: 'RASCUNHO_MUDOU', details: { pedido: { versao: 2, situacao: 'aberto' } } });
    expect(quantos(recusada.details.pedido)).toEqual({ refri: 0, cerveja: 7, agua: 0 });

    // A cerveja chega pelo recebimento, sem pedido: a falta acaba, e o rascunho não tem mais o que pedir.
    await movimentar(T, p.centro, { item: p.item.cerveja, tipo: 'entrada', quantidade: 240, custo: 5.3, dia: HOJE, motivo: 'recebimento', ref: ['recebimento_item', randomUUID()] });
    const fechado = await pedidos.abrir(renata, p.centro, g.id, { versao: 2 }, depois(6)).catch((e) => e.response);
    expect(fechado).toMatchObject({ code: 'RASCUNHO_MUDOU', details: { pedido: { situacao: 'sem_itens', fechado: expect.stringContaining('Nada mais precisa ser pedido') } } });
  });

  it('a venda do dia não impede abrir: ela só baixa o saldo', async () => {
    const g = await pronto('litoral');
    await movimentar(T, p.centro, { item: p.item.refri, tipo: 'saida', quantidade: 20, dia: HOJE, motivo: 'venda', ref: ['venda', await venda(T, p.centro, HOJE)] });
    expect(await pedidos.abrir(renata, p.centro, g.id, { versao: 1 }, depois(5))).toMatchObject({ nome: 'Bebidas Litoral, 13/01 (nº 4)' });
  });

  // ─── Os ajustes e os dias de entrega ─────────────────────────────────────

  it('os ajustes: só o presidente, só o que veio muda, e a conta se refaz', async () => {
    expect(await ajustes.ler(renata)).toEqual({ valores: DE_FABRICA, deFabrica: DE_FABRICA });
    for (const tentar of [() => ajustes.ler(bruna), () => ajustes.salvar(bruna, { deixarPronto: false }, AGORA)]) await recusa(tentar(), 'SO_PRESIDENTE');
    for (const ruim of [{}, { janelaSemanas: 3 }, { avisarAcimaPontos: 7 }, { altasSeguidas: 1 }, { deixarPronto: 'sim' }, { teto: 10 }]) await recusa(ajustes.salvar(renata, ruim, AGORA), 'CORPO_INVALIDO');
    await refazer();
    // O que é do preço não mexe na conta; o que é da conta, sim.
    const proxima = async () => (await q('select proxima_em <= $2 as ja from compra_rascunho_loja where unidade_id = $1', [p.centro, AGORA]))[0].ja;
    expect((await ajustes.salvar(renata, { avisarAcimaPontos: 10 }, AGORA)).valores).toEqual({ ...DE_FABRICA, avisarAcimaPontos: 10 });
    expect(await proxima()).toBe(false);
    expect((await ajustes.salvar(renata, { contarEventos: false }, AGORA)).valores).toEqual({ ...DE_FABRICA, avisarAcimaPontos: 10, contarEventos: false });
    expect(await proxima()).toBe(true);
    await ajustes.salvar(renata, { contarEventos: false }, AGORA);
    expect((await trilha()).map((x) => [x.acao, x.detalhe])).toEqual([
      ['mudou_ajustes_de_compras', { de: { avisarAcimaPontos: 5 }, para: { avisarAcimaPontos: 10 } }],
      ['mudou_ajustes_de_compras', { de: { contarEventos: true }, para: { contarEventos: false } }],
    ]);
    // Sem contar o jogo, os dois domingos de jogo voltam para a média: menos do que com ele, e mais do que num domingo comum.
    const g = await pronto('litoral', depois(1));
    expect(g.eventos).toEqual([]);
    expect(quantos(g)).toEqual({ refri: 23, cerveja: 6, agua: 0 });
  });

  it('"Deixar o pedido pronto" desligado: nada aparece, nada se apaga, e a tela velha é recusada', async () => {
    const g = await pronto('litoral');
    await ajustes.salvar(renata, { deixarPronto: false }, AGORA);
    expect(await pedidos.listar(renata, p.centro, AGORA)).toEqual({ ligado: false, conta: null, pedidos: [], enviados: [], falta: null });
    for (const tentar of [
      () => pedidos.refazer(renata, p.centro, AGORA), () => pedidos.abrir(renata, p.centro, g.id, { versao: 1 }, AGORA),
      () => pedidos.mudarQuantidades(renata, p.centro, g.id, { versao: 1, itens: [{ itemId: p.item.refri, embalagens: 1 }] }, AGORA),
    ])
      await recusa(tentar(), 'PEDIDO_PRONTO_DESLIGADO');
    expect(await rotina.volta(depois(60), T)).toEqual({ feitas: 0, falharam: 0 });
    expect((await abertos()).map((x) => x.numero)).toEqual([4, 5, 6]);
    // Ligado de novo, a conta se refaz na próxima vez que alguém abre.
    await ajustes.salvar(renata, { deixarPronto: true }, depois(61));
    expect((await pedidos.listar(renata, p.centro, depois(62))).conta?.em).toBe('hoje, às 08:02');
  });

  it('os dias de entrega: quem salvou por último viu o que valia, e a conta passa a usar o fornecedor', async () => {
    const id = p.fornecedor.adega;
    desfazer.push(() => q('delete from compra_fornecedor where fornecedor_id = $1', [id]));
    const doCadastro = { telefone: '(21) 90000-0000', aceite: null };
    expect(await ajustes.lerEntrega(bruna, id)).toEqual({ versao: 0, dias: [], entregaAs: null, pedeAte: null, quem: null, em: null, ...doCadastro });
    await refazer();
    const novo = { versao: 0, dias: [5, 3], entregaAs: '09:30', pedeAte: null };
    expect(await ajustes.salvarEntrega(bruna, id, novo, AGORA)).toEqual({ versao: 1, dias: [3, 5], entregaAs: '09:30', pedeAte: null, quem: 'Bruna', em: AGORA.toISOString(), ...doCadastro });
    expect(await ajustes.salvarEntrega(bruna, id, novo, depois(1))).toMatchObject({ versao: 1, em: AGORA.toISOString() });
    await recusa(ajustes.salvarEntrega(renata, id, { ...novo, dias: [1] }, depois(1)), 'ENTREGA_MUDOU', { entrega: expect.objectContaining({ versao: 1, dias: [3, 5] }) });
    await recusa(ajustes.salvarEntrega(renata, id, { versao: 1, dias: [], entregaAs: '09:30', pedeAte: null }, depois(1)), 'SEM_DIA_DE_ENTREGA');
    for (const ruim of [{ ...novo, dias: [7] }, { ...novo, dias: [1, 1] }, { ...novo, entregaAs: '25:00' }, { ...novo, cnpj: 'x' }]) await recusa(ajustes.salvarEntrega(renata, id, ruim, AGORA), 'CORPO_INVALIDO');
    for (const [quem, outro] of [[vera, id], [renata, vizinha.fornecedor], [renata, 'nada']] as const) await recusa(ajustes.lerEntrega(quem, outro), 'FORNECEDOR_NAO_ENCONTRADO');
    expect((await trilha()).map((x) => x.acao)).toEqual(['mudou_dias_de_entrega']);

    // O gin só precisa de pedido se faltar: com 1 garrafa, o pedido da adega aparece, e sem hora de pedir vale o dia inteiro.
    await acertarOSaldo(q, T, p.centro, { [p.item.gin]: 1 });
    desfazer.push(() => acertarOSaldo(q, T, p.centro, { [p.item.gin]: insumo('gin').tem }));
    const lista = await pedidos.listar(renata, p.centro, depois(2));
    expect(lista.falta).toBeNull();
    expect(lista.pedidos.find((x) => x.fornecedor.nome === FORNECEDORES.adega.nome)).toMatchObject({ limite: { hora: null, passou: false }, produtos: ['Gin nacional'] });
  });

  // ─── A rotina ────────────────────────────────────────────────────────────

  it('a rotina refaz cada loja na hora dela, uma vez, e fecha o pedido que perdeu a hora', async () => {
    expect(await rotina.volta(AGORA, T)).toEqual({ feitas: 2, falharam: 0 });
    expect(await rotina.volta(AGORA, T)).toEqual({ feitas: 0, falharam: 0 });
    expect((await abertos()).map((x) => x.numero)).toEqual([4, 5, 6]);
    // 15h05 na loja: a hora do litoral passou. A do Norte só é às 7h de amanhã.
    const quinzeECinco = new Date('2027-01-12T18:05:00.000Z');
    const voltas = await Promise.all([rotina.volta(quinzeECinco, T), rotina.volta(quinzeECinco, T)]);
    expect(voltas.map((v) => v.feitas).sort()).toEqual([0, 1]);
    expect((await abertos()).map((x) => x.numero)).toEqual([5, 6]);
    expect(await q(`select situacao from compra_rascunho where tenant_id = $1 and numero = 4`, [T])).toEqual([{ situacao: 'passou' }]);
    expect((await pedidos.listar(renata, p.centro, quinzeECinco)).conta).toEqual({ em: 'hoje, às 15:05', proxima: 'hoje, às 16:00', falhou: false });
  });

  it('a loja que falha espera cada vez mais, sem segurar a outra; o que aparece é a conta de antes', async () => {
    await refazer();
    const deVerdade = conta.refazer.bind(conta);
    const queda = jest.spyOn(conta, 'refazer').mockImplementation(async (t, loja, agora) => {
      if (loja.id === p.centro) throw new Error('queda params: segredo');
      await deVerdade(t, loja, agora);
    });
    const escrito = jest.spyOn((conta as any).log, 'error').mockImplementation(() => undefined);
    const amanha = new Date('2027-01-13T10:00:00.000Z');
    expect(await rotina.volta(amanha, T)).toEqual({ feitas: 1, falharam: 1 });
    const espera = async () => (await q(`select falhas, extract(epoch from proxima_em - $2::timestamptz)::int / 60 as minutos from compra_rascunho_loja where unidade_id = $1`, [p.centro, amanha]))[0];
    expect(await espera()).toEqual({ falhas: 1, minutos: 30 });
    expect(await rotina.volta(amanha, T)).toEqual({ feitas: 0, falharam: 0 });
    expect(await rotina.volta(depois(30, amanha), T)).toEqual({ feitas: 0, falharam: 1 });
    expect(await espera()).toEqual({ falhas: 2, minutos: 90 });
    expect(escrito.mock.calls.flat().join(' ')).not.toContain('segredo');
    // Quem abre a tela tenta de novo e vê o que havia, com o aviso.
    expect(await pedidos.listar(renata, p.centro, amanha)).toMatchObject({ conta: { em: 'ontem, às 07:00', falhou: true }, pedidos: [{ numero: 4 }, { numero: 5 }, { numero: 6 }] });
    queda.mockRestore();
    expect((await pedidos.refazer(renata, p.centro, amanha)).conta).toMatchObject({ em: 'hoje, às 07:00', falhou: false });
    expect(await espera()).toMatchObject({ falhas: 0 });
  });

  it('desligada (sem COMPRAS_PRONTAS), nenhuma porta responde e a rotina nem olha o banco', async () => {
    const g = await pronto('litoral');
    // O menu pergunta junto com os módulos: é o que põe Configurações › Compras na lista.
    const noMenu = async () => (await new ModuloService(db, new AuditoriaService(db)).meus(renata)).compras_prontas;
    expect(await noMenu()).toBe(true);
    delete process.env.COMPRAS_PRONTAS;
    expect(await noMenu()).toBe(false);
    expect(pedidos.disponivel()).toEqual({ ligado: false });
    for (const tentar of [
      () => pedidos.listar(renata, p.centro), () => pedidos.refazer(renata, p.centro), () => pedidos.ver(renata, p.centro, g.id),
      () => pedidos.mudarQuantidades(renata, p.centro, g.id, {}), () => pedidos.voltar(renata, p.centro, g.id, {}), () => pedidos.abrir(renata, p.centro, g.id, {}),
      () => ajustes.ler(renata), () => ajustes.salvar(renata, {}), () => ajustes.lerEntrega(renata, p.fornecedor.mesa), () => ajustes.salvarEntrega(renata, p.fornecedor.mesa, {}),
    ])
      await recusa(tentar(), 'COMPRAS_DESLIGADAS');
    const volta = jest.spyOn(rotina, 'volta');
    await rotina.rodar();
    expect(volta).not.toHaveBeenCalled();
    // E no servidor da loja a chave ligada não vale: estas tabelas só existem na nuvem.
    process.env.COMPRAS_PRONTAS = '1';
    process.env.EDGE_MODE = 'true';
    try {
      expect(pedidos.disponivel()).toEqual({ ligado: false });
    } finally {
      delete process.env.EDGE_MODE;
    }
  });

  // ─── O roteiro de tela ───────────────────────────────────────────────────

  it('as respostas de verdade que o roteiro de tela usa no lugar do servidor', async () => {
    const recusado = (feito: Promise<unknown>) =>
      feito.then(() => Promise.reject(new Error('não recusou')), (e: any) => ({ status: e.getStatus(), ...e.getResponse() }));
    const tudo = { inicio: null, fim: null };
    await semearOsOutrosPedidos(q, T, p);

    // Terça, às 7h: os três prontos e os outros quatro pedidos do protótipo.
    const lista = await pedidos.listar(renata, p.centro, AGORA);
    const [litoral, horti, mesa] = lista.pedidos.map((x) => x.id);
    const ver = (id: string, minuto = 0, quem = renata) => pedidos.ver(quem, p.centro, id, depois(minuto));
    const mudar = (id: string, versao: number, embalagens: Record<string, number>, minuto: number, quem = renata) =>
      pedidos.mudarQuantidades(quem, p.centro, id, { versao, itens: Object.entries(embalagens).map(([chave, n]) => ({ itemId: p.item[chave], embalagens: n })) }, depois(minuto));
    doRoteiro('lista', lista);
    doRoteiro('lista · gerente', await pedidos.listar(bruna, p.centro, AGORA));
    doRoteiro('lista · todas as lojas', await pedidos.listar(renata, null, AGORA));
    doRoteiro('lista · primeira vez', await pedidos.listar(vera, null, AGORA));
    doRoteiro('listas', await compras.listListas(T, p.centro, tudo, true));
    doRoteiro('listas · gerente', await compras.listListas(T, p.centro, tudo, false));
    doRoteiro('pedido · litoral', await ver(litoral));
    doRoteiro('pedido · litoral · gerente', await ver(litoral, 0, bruna));
    doRoteiro('pedido · horti', await ver(horti));
    doRoteiro('pedido · mesa', await ver(mesa));

    // A conta que não saiu, e a de novo.
    jest.spyOn((conta as any).log, 'error').mockImplementation(() => undefined);
    const queda = jest.spyOn(conta, 'refazer').mockRejectedValue(new Error('queda'));
    doRoteiro('lista · a conta falhou', await pedidos.listar(renata, p.centro, depois(31)));
    queda.mockRestore();
    doRoteiro('lista · refeita', await pedidos.refazer(renata, p.centro, depois(32)));

    // Produto com duas marcas, e nenhuma compra que diga qual.
    await mudarColuna('item_estoque', 'id', p.item.refri, 'marcas', JSON.stringify(['Azul', 'Verde']));
    doRoteiro('pedido · com marcas', await ver(litoral));
    doRoteiro('recusa · marca', await recusado(pedidos.abrir(renata, p.centro, litoral, { versao: 1 }, AGORA)));
    await desfazer.pop()!();

    // Renata muda e volta atrás; Bruna muda, e a tela de Renata ficou velha.
    doRoteiro('pedido · mudado', await mudar(litoral, 1, { refri: 30 }, 33));
    doRoteiro('pedido · de volta à conta', await pedidos.voltar(renata, p.centro, litoral, { versao: 2 }, depois(34)));
    await mudar(litoral, 3, { refri: 28 }, 35, bruna);
    doRoteiro('recusa · mudou', await recusado(mudar(litoral, 3, { refri: 20 }, 36)));

    // Abrir, no caminho de sempre. O banco carimba o pedido novo com o relógio dele; a tela do roteiro está em 12/01.
    const aberto = await pedidos.abrir(renata, p.centro, litoral, { versao: 4 }, depois(38));
    await q('update compra_lista set created_at = $2 where id = $1', [aberto.listaId, depois(38)]);
    doRoteiro('abrir', aberto);
    doRoteiro('pedido para enviar', await compras.pedidoParaEnviar(T, aberto.listaId, p.centro));
    doRoteiro('pedido · virou pedido', await ver(litoral, 39));
    doRoteiro('lista · depois de abrir', await pedidos.listar(renata, p.centro, depois(39)));
    doRoteiro('listas · depois de abrir', await compras.listListas(T, p.centro, tudo, true));

    // Não pedir desta vez.
    doRoteiro('pedido · não pede', await mudar(horti, 1, { tomate: 0, alface: 0, cebola: 0 }, 40));
    await mudar(mesa, 1, { mucarela: 0, cheddar: 0, bacon: 0, oleo: 0 }, 41);
    const nada = await pedidos.listar(renata, p.centro, depois(42));
    expect(nada.pedidos).toEqual([]);
    doRoteiro('lista · nada a pedir', nada);

    // Os ajustes e os dias de entrega.
    const adega = p.fornecedor.adega;
    desfazer.push(() => q('delete from compra_fornecedor where fornecedor_id = $1', [adega]));
    doRoteiro('ajustes', await ajustes.ler(renata));
    doRoteiro('ajustes · salvos', await ajustes.salvar(renata, { janelaSemanas: 8, avisarAcimaPontos: 10 }, depois(43)));
    doRoteiro('fornecedores', await new FornecedorService(db).findAll(T, {}));
    doRoteiro('entrega', await ajustes.lerEntrega(renata, p.fornecedor.litoral));
    doRoteiro('entrega · vazia', await ajustes.lerEntrega(renata, adega));
    const dias = { versao: 0, dias: [3, 5], entregaAs: '09:30', pedeAte: null };
    doRoteiro('entrega · guardada', await ajustes.salvarEntrega(renata, adega, dias, depois(44)));
    doRoteiro('recusa · entrega mudou', await recusado(ajustes.salvarEntrega(bruna, adega, { ...dias, dias: [1] }, depois(45))));
  });

  // ─── A loja grande ───────────────────────────────────────────────────────

  it('numa loja grande, a conta toca só as linhas dos dias pedidos e as últimas notas de cada insumo (V166)', async () => {
    const loja = await inserir(q, 'unidade', { tenant_id: G, nome: 'Matriz' });
    const outra = await inserir(q, 'unidade', { tenant_id: G, nome: 'Filial' });
    await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) select $1, $2, 'Insumo ' || n, 'kg' from generate_series(1, 60) n`, [G, loja]);
    // Um ano de venda, com a baixa de cada insumo todo dia, nas duas lojas; e 200 notas de cada um.
    await q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, data, motivo, ref_tipo, ref_id)
       select $1, l.id, i.id, 'saida', 1, $3::date - d, 'venda', 'venda', gen_random_uuid()
         from item_estoque i, generate_series(0, 364) d, unnest($2::uuid[]) as l(id) where i.tenant_id = $1`,
      [G, [loja, outra], HOJE],
    );
    await q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, data, motivo)
       select $1, $2, i.id, 'entrada', 10, 5 + n / 100.0, $3::date - n, 'recebimento' from item_estoque i, generate_series(1, 200) n where i.tenant_id = $1`,
      [G, loja, HOJE],
    );
    await q('analyze movimento_estoque');

    type No = Record<string, any>;
    const folhas = (no: No): No[] => [no, ...((no.Plans ?? []) as No[]).flatMap(folhas)];
    /** As linhas do razão que a consulta tocou, por índice. */
    const tocou = (consulta: SQL): Promise<Record<string, number>> =>
      db.transaction(async (tx: any) => {
        await tx.execute(sql`set local max_parallel_workers_per_gather = 0`);
        const [linha] = (await tx.execute(sql`explain (analyze, format json) ${consulta}`)).rows;
        const nos = folhas(linha['QUERY PLAN'][0].Plan);
        const porIndice: Record<string, number> = {};
        for (const n of nos.filter((x) => x['Relation Name'] === 'movimento_estoque' || /^ix_movimento/.test(x['Index Name'] ?? ''))) {
          const por = n['Index Name'] ?? (n['Node Type'] === 'Bitmap Heap Scan' ? 'bitmap' : n['Node Type']);
          porIndice[por] = (porIndice[por] ?? 0) + (n['Actual Rows'] + (n['Rows Removed by Filter'] ?? 0) + (n['Rows Removed by Index Recheck'] ?? 0)) * n['Actual Loops'];
        }
        return porIndice;
      });

    const dias = diasParaLer({ hoje: HOJE, semanas: 4, eventos: [] });
    const saidas = await tocou(sqlDasSaidas(G, { id: loja, sozinha: false }, dias));
    expect(Object.keys(saidas).filter((k) => k !== 'bitmap')).toEqual(['ix_movimento_saida_da_loja']);
    expect(saidas.ix_movimento_saida_da_loja).toBe(60 * dias.length); // de 55.800 linhas
    const itens = (await q('select id::text as id from item_estoque where tenant_id = $1', [G])).map((i) => i.id);
    const notas = await tocou(sqlDasNotas(G, { id: loja, sozinha: false }, itens));
    expect(notas).toHaveProperty('ix_movimento_entrada_com_preco');
    expect(notas).not.toHaveProperty('Seq Scan');
    expect(notas.ix_movimento_entrada_com_preco).toBeLessThanOrEqual(60 * 14); // de 12.000 entradas

    const lido = await lerUso(db, G, { id: loja, sozinha: false }, { hoje: HOJE, semanas: 4, eventos: [] });
    expect([lido.size, lido.get(itens[0])?.venda]).toEqual([60, 28]);
    expect((await lerNotas(db, G, { id: loja, fuso: null, sozinha: false }, itens, HOJE)).get(itens[0])?.map((n) => n.preco)).toEqual([5.06, 5.05, 5.04, 5.03, 5.02, 5.01]);
  });

  it('o jogo só é parecido com o que a loja vendeu com ela aberta: sem a base de eventos, a conta sai sem ele', async () => {
    await apagarOsJogos(q);
    desfazer.push(() => semearOsJogos(q));
    const g = await pronto('litoral');
    expect(g.eventos).toEqual([]);
    expect(JSON.stringify(g)).not.toContain(JOGO);
    // Sem saber do jogo, os dois domingos passados entram na média, e a conta fica um pouco maior no dia a dia.
    expect(item(g, 'refri').embalagens).toBeGreaterThan(21);
  });
});
