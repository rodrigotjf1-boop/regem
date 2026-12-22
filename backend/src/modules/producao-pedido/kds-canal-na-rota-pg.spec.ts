import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';
import { DeliveryService } from '../delivery/delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CADA KDS RECEBE SÓ O CANAL DELE (pedido do dono, 21/12/2026, montando a cozinha do Mister Burguer: "o pedido vai para a montagem
// balcão no KDS e dependendo do produto também aparece no KDS fritura balcão"). O canal da tela só ESCONDIA: a batata marcada nas
// duas fritadeiras criava cartão nas duas, o da fritadeira do outro canal não aparecia em tela nenhuma e o pedido nunca ficava
// pronto. A loja daqui é a do dono: Montagem e Fritadeira do balcão, Montagem e Fritadeira do delivery, e uma impressora padrão.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-canal-na-rota-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('Cozinha: cada KDS recebe só o canal dele (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const svc = new ProducaoPedidoService(db, auditoria, eventos);
  const vazio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  // Só as vias da cozinha interessam aqui: o caixa fica de fora (a via da cozinha é gravada pela própria função).
  const vendas = { materializarCupomCaixa: async () => ({ enfileirados: 0 }) } as any;
  const delivery = new DeliveryService(db, vendas, svc, vazio(), vazio(), eventos, { flashPedidos: () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const ATOR = randomUUID();

  type Canal = 'balcao' | 'delivery' | 'todos' | null;
  type Kds = { canal: Canal; vai?: string; escopo?: string; armado?: boolean };
  type Loja = Awaited<ReturnType<typeof criarLoja>>;

  /** A loja: KDS com o canal e o "vai para", e os produtos com os KDS que os marcaram. */
  async function criarLoja(o: { kds: Record<string, Kds>; produtos: Record<string, string[]>; adiar?: boolean }) {
    const T = randomUUID();
    const U = randomUUID();
    empresas.push(T);
    await q(`insert into empresa (id, nome) values ($1,'kds por canal')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    const SETOR = randomUUID();
    await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,'Cozinha')`, [SETOR, T, U]);
    const IMP = randomUUID();
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, faz_producao, faz_cupom, padrao, conexao, dispositivo)
       values ($1,$2,$3,'Impressora da cozinha',$4,'impressora',true,true,false,true,'local','Cozinha')`,
      [IMP, T, U, 'tok-' + IMP],
    );
    const kds: Record<string, string> = {};
    for (const [nome, k] of Object.entries(o.kds)) {
      kds[nome] = randomUUID();
      await q(
        `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, imprime_ao_avancar, imprime_no_status, impressora_destino_id)
         values ($1,$2,$3,$4,$5,'kds',true,$6,$7,'pronto',$8)`,
        [kds[nome], T, U, nome, 'tok-' + kds[nome], k.escopo ?? 'producao', !!k.armado, k.armado ? IMP : null],
      );
      if (k.canal)
        await q(`insert into kds_tela_ajuste (id, tenant_id, abertura) values ($1,$2,$3)`, [
          kds[nome], T, JSON.stringify({ canal: k.canal, em: new Date().toISOString(), por: 'Dono' }),
        ]);
    }
    for (const [nome, k] of Object.entries(o.kds)) if (k.vai) await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [kds[nome], kds[k.vai]]);
    if (o.adiar) await q(`insert into delivery_config (tenant_id, unidade_id, adiar_producao_ate_kds) values ($1,$2,true)`, [T, U]);
    const produtos: Record<string, any> = {};
    for (const [nome, em] of Object.entries(o.produtos)) {
      const id = randomUUID();
      await q(`insert into produto (id, tenant_id, nome, vai_para_producao, setor_producao_id, tempo_preparo_min) values ($1,$2,$3,true,$4,10)`, [id, T, nome, SETOR]);
      produtos[nome] = { id, nome, vaiParaProducao: true, setorProducaoId: SETOR, tempoPreparoMin: 10 };
      for (const k of em) await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [T, id, kds[k]]);
    }
    return { T, U, kds, IMP, produtos, nomeDoKds: new Map(Object.entries(kds).map(([n, id]) => [id, n])), canalDe: (n: string) => o.kds[n].canal };
  }

  async function novaComanda(l: Loja) {
    return (await q(`insert into comanda (tenant_id, unidade_id, status) values ($1,$2,'fechada') returning id`, [l.T, l.U]))[0].id as string;
  }
  async function linhaDaVenda(l: Loja, cmd: string, nome: string) {
    const id = (
      await q(`insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1,$2,$3,$4,1,10) returning id`, [
        l.T, cmd, l.produtos[nome].id, nome,
      ])
    )[0].id as string;
    return { produto: l.produtos[nome], descricao: nome, quantidade: 1, comandaItemId: id, opcaoIds: [] } as any;
  }
  /** A venda: a comanda com as linhas de verdade e os cartões pela mesma porta do PDV, do totem e do aceite. */
  async function vender(l: Loja, itens: string[], origem: string) {
    const cmd = await novaComanda(l);
    const linhas: any[] = [];
    for (const nome of itens) linhas.push(await linhaDaVenda(l, cmd, nome));
    await db.transaction((tx: any) => svc.criarPedidos(tx, { tenantId: l.T, unidadeId: l.U, comandaId: cmd, origem, senha: 7, senhaPrefixo: 'B', setorId: null }, linhas));
    return cmd;
  }

  /** Os cartões vivos da venda — "papel" e "comum" no lugar do KDS. */
  async function cartoes(l: Loja, cmd: string) {
    const r = await q(
      `select c.id, c.destino_equipamento_id as kds, c.destino_tipo as tipo, c.status, c.origem,
              (select string_agg(i.descricao, ' + ' order by i.descricao) from producao_pedido_item i where i.pedido_id = c.id and i.status <> 'removido') as itens
         from producao_pedido c where c.comanda_id = $1 and c.status <> 'cancelado'`,
      [cmd],
    );
    return r.map((c) => ({ ...c, onde: c.tipo === 'impressora' ? 'papel' : c.kds ? l.nomeDoKds.get(c.kds)! : 'comum' }));
  }
  const resumo = async (l: Loja, cmd: string) => (await cartoes(l, cmd)).map((c) => `${c.onde}: ${c.itens}`).sort();
  const comEtapa = async (l: Loja, cmd: string) => (await cartoes(l, cmd)).map((c) => `${c.onde} (${c.status}): ${c.itens}`).sort();
  const viasDaCozinha = (cmd: string) => q(`select equipamento_id as imp, conteudo from impressao_job where comanda_id = $1 and via = 'producao' order by criado_em`, [cmd]);

  /** O que cada KDS mostra desta venda, com a tela aberta no canal dela (sem canal: tudo). */
  async function telas(l: Loja, cmd: string) {
    const mostram: Record<string, string[]> = {};
    for (const [nome, id] of Object.entries(l.kds)) {
      const f: any = await svc.filaKds(l.T, { unidadeId: l.U, equipamentoId: id, canal: l.canalDe(nome) ?? undefined });
      for (const p of f.pedidos.filter((x: any) => x.comandaId === cmd && x.status !== 'cancelado')) (mostram[p.id] ??= []).push(nome);
    }
    return mostram;
  }
  /** A regra que o defeito quebrava: todo cartão aberto aparece em alguma tela, e nenhuma linha está duas vezes no mesmo KDS. */
  async function nadaEscondidoNemEmDobro(l: Loja, cmd: string) {
    const vivos = (await cartoes(l, cmd)).filter((c) => c.tipo === 'kds');
    const mostram = await telas(l, cmd);
    expect(vivos.filter((c) => !mostram[c.id]?.length).map((c) => c.onde)).toEqual([]);
    for (const onde of new Set(vivos.map((c) => c.onde))) {
      const itens = vivos.filter((c) => c.onde === onde).flatMap((c) => String(c.itens).split(' + '));
      expect(new Set(itens).size).toBe(itens.length);
    }
  }
  const prontoEm = async (l: Loja, cmd: string, onde: string) => {
    const c = (await cartoes(l, cmd)).find((x) => x.onde === onde)!;
    for (let i = c.status === 'recebido' ? 2 : 1; i > 0; i--) await svc.avancar(l.T, ATOR, c.id, undefined, l.kds[onde]);
  };
  const trocar = (l: Loja, cmd: string, tipo: 'entrega' | 'retirada') =>
    db.transaction((tx: any) => svc.trocarOrigemDaVenda(tx, { tenantId: l.T, comandaId: cmd, tipo, agora: new Date() }));
  const mudancaDeTipo = (para: 'entrega' | 'retirada'): any => ({
    itens: [], endereco: null, taxa: null, troco: null, tipo: { de: para === 'entrega' ? 'retirada' : 'entrega', para, em: new Date().toISOString() },
  });

  /** A cozinha do dono: a batata em quatro KDS, o burger nas duas montagens, a sobremesa em nenhum. */
  const COZINHA: Record<string, Kds> = {
    'Montagem balcão': { canal: 'balcao' },
    'Fritadeira balcão': { canal: 'balcao' },
    'Montagem delivery': { canal: 'delivery' },
    'Fritadeira delivery': { canal: 'delivery' },
  };
  const PRODUTOS = {
    Batata: ['Montagem balcão', 'Fritadeira balcão', 'Montagem delivery', 'Fritadeira delivery'],
    Burger: ['Montagem balcão', 'Montagem delivery'],
    Sobremesa: [] as string[],
  };
  let dono: Loja;
  const antes = process.env.EDGE_MODE;

  beforeAll(async () => {
    // Como o servidor da loja, onde os KDS e as impressoras trabalham: a via e a ficha vão para a fila local (`impressao_job`).
    process.env.EDGE_MODE = 'true';
    dono = await criarLoja({ kds: COZINHA, produtos: PRODUTOS });
  });
  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    await pool.query(`update equipamento set proximo_kds_id = null where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    for (const t of ['impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda_item_complemento', 'comanda_item', 'comanda', 'opcao_destino_producao',
      'complemento_opcao', 'complemento_grupo', 'opcao', 'produto_destino_producao', 'produto', 'kds_tela_ajuste', 'kds_cor_config', 'delivery_config', 'equipamento', 'setor', 'unidade'])
      await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  // ── a venda ──
  it.each([['balcao'], ['totem'], ['mesa']])('venda de %s com burger e batata: cartão só na montagem e na fritadeira do balcão', async (origem) => {
    const cmd = await vender(dono, ['Burger', 'Batata'], origem);
    expect(await resumo(dono, cmd)).toEqual(['Fritadeira balcão: Batata', 'Montagem balcão: Batata + Burger']);
    await nadaEscondidoNemEmDobro(dono, cmd);
  });

  it('entrega com burger e batata: cartão só na montagem e na fritadeira do delivery', async () => {
    const cmd = await vender(dono, ['Burger', 'Batata'], 'delivery');
    expect(await resumo(dono, cmd)).toEqual(['Fritadeira delivery: Batata', 'Montagem delivery: Batata + Burger']);
    await nadaEscondidoNemEmDobro(dono, cmd);
  });

  it('o pedido fica pronto quando as DUAS estações do canal terminam (antes, a fritadeira do outro canal o segurava para sempre)', async () => {
    const cmd = await vender(dono, ['Burger', 'Batata'], 'balcao');
    await prontoEm(dono, cmd, 'Fritadeira balcão');
    expect(await svc.comandaTodaPronta(dono.T, cmd)).toBe(false);
    await prontoEm(dono, cmd, 'Montagem balcão');
    expect(await svc.comandaTodaPronta(dono.T, cmd)).toBe(true);
  });

  it('o item sem KDS do canal cai no papel — o que nenhum KDS marcou e o que só o KDS do outro canal marcou', async () => {
    const l = await criarLoja({ kds: COZINHA, produtos: { ...PRODUTOS, Suco: ['Montagem delivery'] } });
    const cmd = await vender(l, ['Burger', 'Suco', 'Sobremesa'], 'balcao');
    expect(await resumo(l, cmd)).toEqual(['Montagem balcão: Burger', 'papel: Sobremesa + Suco']);
    const vias = await viasDaCozinha(cmd);
    expect(vias.map((v) => v.imp)).toEqual([l.IMP]);
    expect(vias[0].conteudo).toMatch(/Suco/);
    expect(vias[0].conteudo).toMatch(/Sobremesa/);
    expect(vias[0].conteudo).not.toMatch(/Burger/);
    expect(await resumo(l, await vender(l, ['Suco'], 'delivery'))).toEqual(['Montagem delivery: Suco']);
  });

  it('só o balcão marcado: a entrega segue no modo comum, inteira na Montagem do delivery, e fica pronta por ela', async () => {
    const l = await criarLoja({ kds: COZINHA, produtos: { Batata: ['Montagem balcão', 'Fritadeira balcão'], Burger: ['Montagem balcão'] } });
    expect(await resumo(l, await vender(l, ['Burger', 'Batata'], 'balcao'))).toEqual(['Fritadeira balcão: Batata', 'Montagem balcão: Batata + Burger']);
    const cmd = await vender(l, ['Burger', 'Batata'], 'delivery');
    expect(await resumo(l, cmd)).toEqual(['comum: Batata + Burger']);
    const c = (await cartoes(l, cmd))[0];
    expect((await telas(l, cmd))[c.id].sort()).toEqual(['Fritadeira delivery', 'Montagem delivery']);
    for (let i = 0; i < 2; i++) await svc.avancar(l.T, ATOR, c.id, undefined, l.kds['Montagem delivery']);
    expect(await svc.comandaTodaPronta(l.T, cmd)).toBe(true);
  });

  it.each([[null], ['todos']])('KDS com o canal %s recebe tudo, como sempre', async (canal) => {
    const l = await criarLoja({ kds: { Chapa: { canal: canal as Canal }, 'Montagem balcão': { canal: 'balcao' } }, produtos: { Burger: ['Chapa', 'Montagem balcão'] } });
    expect(await resumo(l, await vender(l, ['Burger'], 'balcao'))).toEqual(['Chapa: Burger', 'Montagem balcão: Burger']);
    expect(await resumo(l, await vender(l, ['Burger'], 'delivery'))).toEqual(['Chapa: Burger']);
  });

  it('a opção escolhida segue a mesma régua: o KDS do outro canal não ganha o item (na venda, na troca e no simulador)', async () => {
    const l = await criarLoja({ kds: COZINHA, produtos: { Burger: ['Montagem balcão', 'Montagem delivery'] } });
    const doCatalogo = (await q(`insert into opcao (tenant_id, nome) values ($1,'Com batata') returning id`, [l.T]))[0].id;
    for (const k of ['Fritadeira balcão', 'Fritadeira delivery'])
      await q(`insert into opcao_destino_producao (tenant_id, opcao_id, equipamento_id) values ($1,$2,$3)`, [l.T, doCatalogo, l.kds[k]]);
    const grupo = (await q(`insert into complemento_grupo (tenant_id, produto_id, nome, tipo) values ($1,$2,'Acompanha','adicionar') returning id`, [l.T, l.produtos.Burger.id]))[0].id;
    const opcao = (await q(`insert into complemento_opcao (tenant_id, grupo_id, nome, origem_opcao_id) values ($1,$2,'Com batata',$3) returning id`, [l.T, grupo, doCatalogo]))[0].id;
    const cmd = await novaComanda(l);
    const linha = { ...(await linhaDaVenda(l, cmd, 'Burger')), opcaoIds: [opcao] };
    await q(`insert into comanda_item_complemento (tenant_id, comanda_item_id, opcao_id, tipo, nome) values ($1,$2,$3,'com','Com batata')`, [l.T, linha.comandaItemId, opcao]);
    await db.transaction((tx: any) => svc.criarPedidos(tx, { tenantId: l.T, unidadeId: l.U, comandaId: cmd, origem: 'balcao', setorId: null }, [linha]));
    expect(await resumo(l, cmd)).toEqual(['Fritadeira balcão: Burger', 'Montagem balcão: Burger']);
    await trocar(l, cmd, 'entrega');
    expect(await resumo(l, cmd)).toEqual(['Fritadeira delivery: Burger', 'Montagem delivery: Burger']);
    const sim: any = await svc.simularRotaDoProduto(l.T, l.U, l.produtos.Burger.id);
    expect(sim.porCanal.map((c: any) => c.porOpcao[0].caminhos.map((x: any) => l.nomeDoKds.get(x.inicio)))).toEqual([['Fritadeira balcão'], ['Fritadeira delivery']]);
  });

  it('a alteração que põe a batata a leva só às estações do canal da venda', async () => {
    const cmd = await vender(dono, ['Burger'], 'balcao');
    const batata = await linhaDaVenda(dono, cmd, 'Batata');
    await db.transaction((tx: any) => svc.aplicarAlteracaoNaCozinha(tx, { tenantId: dono.T, unidadeId: dono.U, comandaId: cmd, postos: [batata], tirados: [], agora: new Date() }));
    expect(await resumo(dono, cmd)).toEqual(['Fritadeira balcão: Batata', 'Montagem balcão: Batata + Burger']);
    await nadaEscondidoNemEmDobro(dono, cmd);
  });

  // ── a troca de tipo (retirada ↔ entrega) ──
  it('a retirada que virou entrega troca de KDS, cada cartão no equivalente e na etapa em que estava', async () => {
    const cmd = await vender(dono, ['Burger', 'Batata'], 'balcao');
    await prontoEm(dono, cmd, 'Fritadeira balcão'); // a batata já está frita; a montagem nem começou
    const antes = new Map((await cartoes(dono, cmd)).map((c) => [c.onde, c.id]));
    const r = await trocar(dono, cmd, 'entrega');
    expect(await comEtapa(dono, cmd)).toEqual(['Fritadeira delivery (pronto): Batata', 'Montagem delivery (recebido): Batata + Burger']);
    const depois = new Map((await cartoes(dono, cmd)).map((c) => [c.onde, c.id]));
    expect(depois.get('Fritadeira delivery')).toBe(antes.get('Fritadeira balcão')); // o mesmo cartão andou: nada de cartão novo
    expect(depois.get('Montagem delivery')).toBe(antes.get('Montagem balcão'));
    expect(r.eventos.map((e: any) => `${dono.nomeDoKds.get(e.destinoEquipamentoId)}: ${e.tipo}`).sort()).toEqual(['Fritadeira delivery: novo', 'Montagem delivery: novo']);
    await nadaEscondidoNemEmDobro(dono, cmd);
    await prontoEm(dono, cmd, 'Montagem delivery');
    expect(await svc.comandaTodaPronta(dono.T, cmd)).toBe(true);
  });

  it('e a volta: a entrega que virou retirada vai para os KDS do balcão', async () => {
    const cmd = await vender(dono, ['Batata'], 'delivery');
    await trocar(dono, cmd, 'retirada');
    expect(await comEtapa(dono, cmd)).toEqual(['Fritadeira balcão (recebido): Batata', 'Montagem balcão (recebido): Batata']);
    await nadaEscondidoNemEmDobro(dono, cmd);
    await trocar(dono, cmd, 'entrega'); // e de novo: nada se perde nem se repete
    expect(await comEtapa(dono, cmd)).toEqual(['Fritadeira delivery (recebido): Batata', 'Montagem delivery (recebido): Batata']);
    await nadaEscondidoNemEmDobro(dono, cmd);
  });

  it('do canal em estações para o modo comum: um cartão só com tudo, na etapa menos adiantada; e a volta divide de novo', async () => {
    const l = await criarLoja({ kds: COZINHA, produtos: { Batata: ['Montagem balcão', 'Fritadeira balcão'], Burger: ['Montagem balcão'], Suco: ['Fritadeira balcão'] } });
    const cmd = await vender(l, ['Burger', 'Batata', 'Suco'], 'balcao');
    await prontoEm(l, cmd, 'Montagem balcão');
    await trocar(l, cmd, 'entrega');
    expect(await comEtapa(l, cmd)).toEqual(['comum (recebido): Batata + Burger + Suco']); // a fritadeira ainda não tinha feito a parte dela
    await nadaEscondidoNemEmDobro(l, cmd);
    // o cartão absorvido fecha sem pedir "Ciente" a ninguém: nada foi cancelado
    const f: any = await svc.filaKds(l.T, { unidadeId: l.U, equipamentoId: l.kds['Fritadeira balcão'] });
    expect(f.pedidos.filter((p: any) => p.comandaId === cmd && p.status === 'cancelado')).toEqual([]);
    await trocar(l, cmd, 'retirada');
    expect(await comEtapa(l, cmd)).toEqual(['Fritadeira balcão (recebido): Batata + Suco', 'Montagem balcão (recebido): Batata + Burger']);
    await nadaEscondidoNemEmDobro(l, cmd);
    const cabecalhos = await q(`select distinct numero, senha, senha_prefixo, criado_em from producao_pedido where comanda_id = $1 and status <> 'cancelado'`, [cmd]);
    expect(cabecalhos).toHaveLength(1); // o cartão que nasceu da divisão leva o número, a senha e a hora do pedido
  });

  it('o KDS que atende os dois canais não se mexe na troca; o que passou para um KDS do outro canal segue no equivalente', async () => {
    const l = await criarLoja({
      kds: {
        Chapa: { canal: 'todos' },
        'Montagem balcão': { canal: 'balcao', vai: 'Despacho balcão' },
        'Despacho balcão': { canal: 'balcao', escopo: 'despacho' },
        'Montagem delivery': { canal: 'delivery', vai: 'Despacho delivery' },
        'Despacho delivery': { canal: 'delivery', escopo: 'despacho' },
      },
      produtos: { Burger: ['Chapa', 'Montagem balcão', 'Montagem delivery'] },
    });
    const cmd = await vender(l, ['Burger'], 'balcao');
    await prontoEm(l, cmd, 'Montagem balcão'); // passou ao despacho do balcão
    expect(await comEtapa(l, cmd)).toEqual(['Chapa (recebido): Burger', 'Despacho balcão (recebido): Burger']);
    const chapa = (await cartoes(l, cmd)).find((c) => c.onde === 'Chapa')!.id;
    await trocar(l, cmd, 'entrega');
    // a montagem já estava feita: o cartão segue no despacho do delivery, e a Chapa continua no mesmo cartão
    expect(await comEtapa(l, cmd)).toEqual(['Chapa (recebido): Burger', 'Despacho delivery (recebido): Burger']);
    expect((await cartoes(l, cmd)).find((c) => c.onde === 'Chapa')!.id).toBe(chapa);
  });

  it('a loja no modo comum com o despacho só do balcão (a de hoje): a retirada parada nele vira entrega e reaparece na Montagem do delivery', async () => {
    const l = await criarLoja({
      kds: { 'Montagem balcão': { canal: 'balcao', vai: 'Despacho' }, Despacho: { canal: 'balcao' }, 'Montagem delivery': { canal: 'delivery' } },
      produtos: { Burger: [] },
    });
    const cmd = await vender(l, ['Burger'], 'balcao');
    const c = (await cartoes(l, cmd))[0];
    for (let i = 0; i < 2; i++) await svc.avancar(l.T, ATOR, c.id, undefined, l.kds['Montagem balcão']);
    expect(await comEtapa(l, cmd)).toEqual(['Despacho (recebido): Burger']);
    await trocar(l, cmd, 'entrega');
    expect(await comEtapa(l, cmd)).toEqual(['comum (preparo): Burger']);
    expect(Object.values(await telas(l, cmd))).toEqual([['Montagem delivery']]);
  });

  it('na troca, o item que o canal novo não tem em KDS vai ao papel, e a via dele sai na cozinha (só ele, como novo)', async () => {
    const l = await criarLoja({ kds: COZINHA, produtos: { ...PRODUTOS, Suco: ['Montagem balcão'] } });
    const cmd = await vender(l, ['Burger', 'Suco'], 'balcao');
    expect(await viasDaCozinha(cmd)).toEqual([]); // tudo em tela: nenhuma via
    const r = await trocar(l, cmd, 'entrega');
    expect(await resumo(l, cmd)).toEqual(['Montagem delivery: Burger', 'papel: Suco']);
    expect(r.paraPapel).toHaveLength(1);
    const ped = { id: randomUUID(), comandaId: cmd, unidadeId: l.U, canal: 'cardapio', tipo: 'entrega', numero: 77 };
    await (delivery as any).imprimirViasDaAlteracao(l.T, ped, mudancaDeTipo('entrega'), new Set(), new Date(), true, new Set(r.paraPapel));
    const vias = await viasDaCozinha(cmd);
    expect(vias.map((v) => v.imp)).toEqual([l.IMP]);
    expect(vias[0].conteudo).toMatch(/Suco/);
    expect(vias[0].conteudo).not.toMatch(/Burger/);
  });

  it('a troca sem mudar de papel não manda via nenhuma à cozinha, como antes', async () => {
    const cmd = await vender(dono, ['Burger', 'Sobremesa'], 'balcao'); // a sobremesa já saiu em papel
    const r = await trocar(dono, cmd, 'entrega');
    expect(r.paraPapel).toEqual([]);
    expect(await resumo(dono, cmd)).toEqual(['Montagem delivery: Burger', 'papel: Sobremesa']);
    const ped = { id: randomUUID(), comandaId: cmd, unidadeId: dono.U, canal: 'cardapio', tipo: 'entrega', numero: 78 };
    await (delivery as any).imprimirViasDaAlteracao(dono.T, ped, mudancaDeTipo('entrega'), new Set(), new Date(), true, new Set(r.paraPapel));
    expect(await viasDaCozinha(cmd)).toHaveLength(1); // só a da venda
  });

  it('a via refeita usa o canal de AGORA, mesmo com um cartão cancelado de antes da troca', async () => {
    const l = await criarLoja({ kds: COZINHA, produtos: { Burger: ['Montagem balcão', 'Montagem delivery'], Suco: ['Fritadeira balcão'] } });
    const cmd = await vender(l, ['Burger', 'Suco'], 'balcao');
    const suco = (await cartoes(l, cmd)).find((c) => c.onde === 'Fritadeira balcão')!.id;
    await q(`update producao_pedido set status = 'cancelado', cancelado_em = now(), criado_em = criado_em - interval '1 minute' where id = $1`, [suco]);
    await trocar(l, cmd, 'entrega');
    // o suco não tem KDS no delivery: a via o leva; pelo cartão cancelado (o mais antigo) ele "estaria" na Fritadeira do balcão
    const vias = await svc.viasDaAlteracao(l.T, cmd, { alterado: '', novos: new Set() });
    expect(vias.map((v) => v.equipamentoId)).toEqual([l.IMP]);
    expect(vias[0].conteudo).toMatch(/Suco/);
  });

  // ── a ficha da etapa (o KDS "armado") ──
  describe('a ficha da etapa no modo comum sai só por um KDS armado do canal do cartão', () => {
    // A loja de hoje: o Despacho do balcão armado no "pronto"; as montagens sem impressão; nada marcado (modo comum).
    const lojaDeHoje = (despacho: Canal) =>
      criarLoja({
        kds: { 'Montagem balcão': { canal: 'balcao' }, 'Montagem delivery': { canal: 'delivery' }, Despacho: { canal: despacho, escopo: 'despacho', armado: true } },
        produtos: { Burger: [] },
      });
    const fichas = async (l: Loja, origem: string) => {
      const cmd = await vender(l, ['Burger'], origem);
      const c = (await cartoes(l, cmd))[0];
      const p = (await q(`select * from producao_pedido where id = $1`, [c.id]))[0];
      const cartao = { ...p, unidadeId: p.unidade_id, comandaId: p.comanda_id, destinoEquipamentoId: p.destino_equipamento_id, setorId: p.setor_id, senhaPrefixo: p.senha_prefixo };
      const kdsQueTocou = l.kds[origem === 'delivery' ? 'Montagem delivery' : 'Montagem balcão'];
      return (await (svc as any).fichasDaEtapa(l.T, cartao, 'pronto', undefined, kdsQueTocou)) as any[];
    };

    it('a entrega tocada na Montagem do delivery, com só o despacho do balcão armado: nenhuma ficha (antes saía na impressora do balcão)', async () => {
      expect(await fichas(await lojaDeHoje('balcao'), 'delivery')).toEqual([]);
    });
    it('o balcão no mesmo cenário: uma ficha, na impressora do despacho', async () => {
      const l = await lojaDeHoje('balcao');
      expect((await fichas(l, 'balcao')).map((f) => f.equipamentoId)).toEqual([l.IMP]);
    });
    it.each([[null], ['todos']])('o KDS armado com o canal %s: uma ficha para os dois, como hoje', async (canal) => {
      const l = await lojaDeHoje(canal as Canal);
      expect((await fichas(l, 'delivery')).map((f) => f.equipamentoId)).toEqual([l.IMP]);
      expect((await fichas(l, 'balcao')).map((f) => f.equipamentoId)).toEqual([l.IMP]);
    });
    it('o KDS que tocou, armado, continua vencendo', async () => {
      const l = await lojaDeHoje('balcao');
      await q(`update equipamento set imprime_ao_avancar = true, imprime_no_status = 'pronto', impressora_destino_id = $2 where id = $1`, [l.kds['Montagem delivery'], l.IMP]);
      expect((await fichas(l, 'delivery')).map((f) => f.equipamentoId)).toEqual([l.IMP]);
    });
    it('e pelo avanço de verdade: o "Pronto" da entrega na Montagem do delivery não grava ficha na impressora do balcão', async () => {
      const l = await lojaDeHoje('balcao');
      const cmd = await vender(l, ['Burger'], 'delivery');
      const antes = (await viasDaCozinha(cmd)).length;
      const c = (await cartoes(l, cmd))[0];
      for (let i = 0; i < 2; i++) await svc.avancar(l.T, ATOR, c.id, undefined, l.kds['Montagem delivery']);
      expect((await cartoes(l, cmd))[0].status).toBe('pronto');
      expect(await viasDaCozinha(cmd)).toHaveLength(antes);
    });
    it('com "adiar até o KDS", a entrega sem KDS armado do canal não espera: a via sai na venda (e a do balcão espera o despacho)', async () => {
      const l = await criarLoja({
        kds: { 'Montagem balcão': { canal: 'balcao' }, 'Montagem delivery': { canal: 'delivery' }, Despacho: { canal: 'balcao', escopo: 'despacho', armado: true } },
        produtos: { Burger: [] },
        adiar: true,
      });
      // a impressora atende a cozinha (no modo comum, é o que manda a via da venda)
      await q(`update equipamento set setores_atendidos = jsonb_build_array((select setor_producao_id from produto where id = $2)) where id = $1`, [
        l.IMP, l.produtos.Burger.id,
      ]);
      expect(await viasDaCozinha(await vender(l, ['Burger'], 'balcao'))).toEqual([]);
      expect((await viasDaCozinha(await vender(l, ['Burger'], 'delivery'))).map((v) => v.imp)).toEqual([l.IMP]);
    });
  });

  // ── a Rota da cozinha ──
  it('o simulador mostra o caminho por canal quando os dois diferem, e um só quando são iguais', async () => {
    const nomes = (c: any) => c.caminhos.map((x: any) => dono.nomeDoKds.get(x.inicio)).sort();
    const batata: any = await svc.simularRotaDoProduto(dono.T, dono.U, dono.produtos.Batata.id);
    expect(batata.porCanal.map((c: any) => [c.canal, nomes(c)])).toEqual([
      ['balcao', ['Fritadeira balcão', 'Montagem balcão']],
      ['delivery', ['Fritadeira delivery', 'Montagem delivery']],
    ]);
    const sobremesa: any = await svc.simularRotaDoProduto(dono.T, dono.U, dono.produtos.Sobremesa.id);
    expect(sobremesa.porCanal).toBeUndefined();
    expect(sobremesa).toMatchObject({ caminhos: [], impressoras: [{ id: dono.IMP, padrao: true }] });
  });

  it('a Rota diz em que canal as estações valem, o canal de cada KDS, e não acusa "sai nos dois" entre canais diferentes', async () => {
    const r: any = await svc.rotaDaCozinha(dono.T, dono.U);
    expect(r).toMatchObject({ estacoes: true, estacoesPorCanal: { balcao: true, delivery: true } });
    expect(Object.fromEntries(r.kds.map((k: any) => [k.nome, k.canal]))).toEqual({
      'Montagem balcão': 'balcao', 'Fritadeira balcão': 'balcao', 'Montagem delivery': 'delivery', 'Fritadeira delivery': 'delivery',
    });
    // o burger está em duas montagens, uma por canal: não sai em dobro. A batata sai em duas estações do MESMO canal.
    expect(r.duplicados.map((d: any) => d.produto)).toEqual(['Batata']);

    const l = await criarLoja({ kds: COZINHA, produtos: { Batata: ['Montagem balcão', 'Fritadeira balcão', 'Fritadeira delivery'], Burger: ['Montagem balcão', 'Montagem delivery'] } });
    const soUm: any = await svc.rotaDaCozinha(l.T, l.U);
    expect(soUm.duplicados.map((d: any) => [d.produto, d.kds.map((k: string) => l.nomeDoKds.get(k)).sort()])).toEqual([['Batata', ['Fritadeira balcão', 'Montagem balcão']]]);
    const soBalcao = await criarLoja({ kds: COZINHA, produtos: { Burger: ['Montagem balcão'] } });
    expect(await svc.rotaDaCozinha(soBalcao.T, soBalcao.U)).toMatchObject({ estacoes: true, estacoesPorCanal: { balcao: true, delivery: false } });
  });
});
