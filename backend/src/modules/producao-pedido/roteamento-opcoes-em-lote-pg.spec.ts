import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DESTINOS DAS OPÇÕES EM LOTE — achado lateral do DES-R1-27 (auditoria de DESEMPENHO, rodada 2, 05/12/2026), contra o
// Postgres (TEST_PG_URL).
//
// A venda lia os destinos das opções escolhidas (mig 127) com DUAS consultas por item com opção (`destinosPorOpcoes`: a da
// opção e a da etapa) e, nas etiquetas (Fase 5), mais uma por item com opção e outras duas por item com etiqueta. Agora o
// roteamento lê os destinos das opções de TODOS os itens em duas consultas (`destinosDasOpcoesDaVenda`) e as etiquetas leem as
// opções que geram etiqueta numa (`etiquetasDaVenda`), com os destinos do que o roteamento já leu: três por venda.
// · contagem: as consultas às opções pelo `logger` do drizzle — o código antigo dá 18 no roteamento e 33 na venda, e reprova;
// · equivalência: por item, a MESMA lista (escolha e ORDEM) da leitura por item de antes (copiada aqui, literal) — opção com
//   vários destinos, opção e etapa no mesmo equipamento, desligado, outra loja, da rede, outra empresa, opção repetida no item e
//   entre itens, opção sem destino, item sem opção; e a rota e as etiquetas da venda escritas à mão (passam no antigo e no novo).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('roteamento-opcoes-em-lote-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

// ── A FORMA POR ITEM, copiada literalmente do serviço (a de antes deste lote) — só `this.*` virou local ───────────────────────
function lojaOuRedeAntiga(unidadeId: string | null | undefined) {
  return unidadeId ? or(eq(schema.equipamento.unidadeId, unidadeId), isNull(schema.equipamento.unidadeId))! : undefined;
}
const normalizaDestinoAntigo = (d: any) => ({
  equipamentoId: d.equipamentoId ?? null,
  tipo: d.tipo === 'impressora' ? 'impressora' : 'kds',
  setorId: d.setorId ?? null,
});
async function destinosPorOpcoesAntigo(tx: any, tenantId: string, opcaoIds: string[] | undefined, unidadeId: string | null = null) {
  const { complementoOpcao, opcaoDestinoProducao, equipamento, complementoGrupo, complementoDestinoProducao } = schema;
  const lojaOuRede = lojaOuRedeAntiga;
  const ids = [...new Set((opcaoIds ?? []).filter(Boolean))];
  if (!ids.length) return [];
  const out: any[] = [];
  const seen = new Set<string>();
  const push = (rows: any[]) => {
    for (const d of rows.map(normalizaDestinoAntigo)) {
      const k = `${d.equipamentoId}|${d.tipo}`;
      if (d.equipamentoId && !seen.has(k)) {
        seen.add(k);
        out.push(d);
      }
    }
  };
  push(
    await tx
      .select({ equipamentoId: equipamento.id, tipo: equipamento.tipo, setorId: equipamento.setorId })
      .from(complementoOpcao)
      .innerJoin(opcaoDestinoProducao, eq(opcaoDestinoProducao.opcaoId, complementoOpcao.origemOpcaoId))
      .innerJoin(equipamento, eq(equipamento.id, opcaoDestinoProducao.equipamentoId))
      .where(
        and(
          eq(complementoOpcao.tenantId, tenantId),
          inArray(complementoOpcao.id, ids),
          eq(equipamento.tenantId, tenantId), // o equipamento DESTA empresa (ver `destinosDosProdutos`)
          eq(equipamento.ativo, true),
          lojaOuRede(unidadeId),
        ),
      ),
  );
  push(
    await tx
      .select({ equipamentoId: equipamento.id, tipo: equipamento.tipo, setorId: equipamento.setorId })
      .from(complementoOpcao)
      .innerJoin(complementoGrupo, eq(complementoGrupo.id, complementoOpcao.grupoId))
      .innerJoin(
        complementoDestinoProducao,
        eq(complementoDestinoProducao.complementoId, complementoGrupo.origemComplementoId),
      )
      .innerJoin(equipamento, eq(equipamento.id, complementoDestinoProducao.equipamentoId))
      .where(
        and(
          eq(complementoOpcao.tenantId, tenantId),
          inArray(complementoOpcao.id, ids),
          eq(equipamento.tenantId, tenantId), // o equipamento DESTA empresa (ver `destinosDosProdutos`)
          eq(equipamento.ativo, true),
          lojaOuRede(unidadeId),
        ),
      ),
  );
  return out;
}
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('a venda lê os destinos das opções em lote (achado lateral do DES-R1-27, Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  let contando = false;
  let consultas: string[] = [];
  const db = drizzle(pool, {
    schema,
    logger: { logQuery: (texto: string) => { if (contando) consultas.push(texto); } },
  }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const svc: any = new ProducaoPedidoService(db, auditoria, eventos);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const empresas: string[] = [];
  const antes = process.env.EDGE_MODE;

  beforeAll(() => {
    // O caminho do servidor da loja (`edgeAtivo` = false): a venda grava as vias e as etiquetas aqui, sem as tabelas da nuvem.
    process.env.EDGE_MODE = 'true';
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (empresas.length) {
      for (const t of [
        'impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda',
        'opcao_destino_producao', 'complemento_destino_producao', 'complemento_opcao', 'complemento_grupo', 'complemento', 'opcao',
        'produto', 'equipamento', 'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  async function contar(fn: () => Promise<any>): Promise<{ r: any; n: number }> {
    consultas = [];
    contando = true;
    try {
      const r = await fn();
      // Só as consultas às opções escolhidas (o resto da venda não muda com elas).
      return { r, n: consultas.filter((s) => s.includes('"complemento_opcao"')).length };
    } finally {
      contando = false;
    }
  }

  const empresa = async (nome: string) => {
    const t = await um(`insert into empresa (nome) values ($1) returning id`, [nome]);
    empresas.push(t);
    return t;
  };
  const loja = (t: string, nome = 'Loja') => um(`insert into unidade (tenant_id, nome) values ($1,$2) returning id`, [t, nome]);
  const equip = (t: string, u: string | null, nome: string, tipo: 'kds' | 'impressora', o: { ativo?: boolean; padrao?: boolean } = {}) =>
    um(
      `insert into equipamento (tenant_id, unidade_id, nome, token, tipo, ativo, faz_producao, padrao)
       values ($1,$2,$3,$4,$5,$6,true,$7) returning id`,
      [t, u, nome, 'tok-' + randomUUID(), tipo, o.ativo ?? true, !!o.padrao],
    );
  const linhaDoProduto = async (t: string, nome: string) =>
    (await db.select().from(schema.produto).where(eq(schema.produto.id, await um(
      `insert into produto (tenant_id, nome, vai_para_producao) values ($1,$2,true) returning id`, [t, nome],
    ))))[0];
  // Os ids das opções em ordem CRESCENTE de cadastro: a ordem do id, a física e a da última alteração são a mesma, e a forma por
  // item devolve as opções de um item nessa ordem em qualquer plano (pelo índice do sync, pela chave ou varrendo a tabela).
  const idsCrescentes = Array.from({ length: 40 }, () => randomUUID()).sort();
  // Uma opção do catálogo escolhida no produto, com os destinos da opção e os da etapa — cada lista gravada NA ORDEM dada (a
  // ordem física, a que a leitura devolve), que não é a do cadastro dos equipamentos.
  async function opcaoCom(t: string, produtoId: string, nome: string, daOpcao: string[], daEtapa: string[], o: { etiqueta?: boolean } = {}) {
    const op = await um(`insert into opcao (tenant_id, nome) values ($1,$2) returning id`, [t, nome]);
    const etapa = await um(`insert into complemento (tenant_id, nome, imprime_etiqueta) values ($1,$2,$3) returning id`, [t, `Etapa ${nome}`, !!o.etiqueta]);
    const grupo = await um(
      `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, origem_complemento_id) values ($1,$2,$3,'adicionar',$4) returning id`,
      [t, produtoId, `Etapa ${nome}`, etapa],
    );
    const co = await um(
      `insert into complemento_opcao (id, tenant_id, grupo_id, nome, origem_opcao_id) values ($1,$2,$3,$4,$5) returning id`,
      [idsCrescentes.shift(), t, grupo, nome, op],
    );
    if (daOpcao.length)
      await q(
        `insert into opcao_destino_producao (tenant_id, opcao_id, equipamento_id) values ${daOpcao.map((_, i) => `($1,$2,$${i + 3})`).join(',')}`,
        [t, op, ...daOpcao],
      );
    if (daEtapa.length)
      await q(
        `insert into complemento_destino_producao (tenant_id, complemento_id, equipamento_id) values ${daEtapa.map((_, i) => `($1,$2,$${i + 3})`).join(',')}`,
        [t, etapa, ...daEtapa],
      );
    return co;
  }
  const item = (p: any, opcaoIds: string[]) => ({ produto: p, descricao: p.nome, quantidade: 1, opcaoIds });
  // A rota em forma comparável: as chaves NA ORDEM e, em cada uma, os itens (pela posição na venda) na ordem.
  const retrato = (r: any, itens: any[]) => ({
    padraoId: r.padraoId,
    impressoras: [...r.impressoras.entries()].map(([id, s]: [string, Set<any>]) => [id, [...s].map((it) => itens.indexOf(it))]),
    kds: [...r.kds.entries()].map(([id, l]: [string, any[]]) => [id, l.map((it) => itens.indexOf(it))]),
  });
  // As etiquetas gravadas da venda, uma por impressora que a recebe, ORDENADAS: os trabalhos da mesma transação têm o mesmo
  // `criado_em` (`now()`) e o id é sorteado — a ordem em que entraram não fica no banco, nem no código antigo.
  const etiquetasDa = async (comandaId: string) =>
    (await q(`select equipamento_id from impressao_job where comanda_id = $1 and via = 'etiqueta'`, [comandaId]))
      .map((j: any) => String(j.equipamento_id))
      .sort();

  // A loja da contagem: três impressoras de produção (uma padrão) e um KDS; um lanche sem destino próprio nem setor, e quatro
  // opções — a do Bar, a da Chapa (pela etapa), a que gera ETIQUETA (etapa no Bar) e a do KDS.
  async function lojaDaContagem() {
    const t = await empresa('teste opcoes em lote contagem');
    const u = await loja(t);
    const padrao = await equip(t, u, 'Padrão', 'impressora', { padrao: true });
    const bar = await equip(t, u, 'Bar', 'impressora');
    const chapa = await equip(t, u, 'Chapa', 'impressora');
    const kds = await equip(t, u, 'KDS', 'kds');
    const lanche = await linhaDoProduto(t, 'Lanche');
    const oBar = await opcaoCom(t, lanche.id, 'Bebida', [bar], []);
    const oChapa = await opcaoCom(t, lanche.id, 'Bacon', [], [chapa]);
    const oEtq = await opcaoCom(t, lanche.id, 'Montagem', [], [bar], { etiqueta: true });
    const oKds = await opcaoCom(t, lanche.id, 'Molho', [kds], []);
    const itens = [
      item(lanche, [oBar]),
      item(lanche, [oChapa]),
      item(lanche, [oEtq]),
      item(lanche, [oBar, oChapa]),
      item(lanche, []), // sem opção
      item(lanche, [oKds]),
      item(lanche, [oEtq, oKds]),
      item(lanche, [oBar]),
      item(lanche, [oEtq]),
      item(lanche, [oChapa, oBar]),
    ];
    return { t, u, padrao, bar, chapa, kds, itens };
  }

  it('contagem: 9 itens com opção = 2 consultas às opções no roteamento (eram 18) e 3 na venda inteira (eram 33)', async () => {
    const l = await lojaDaContagem();
    // O roteamento, dentro da transação da venda.
    const rota = await db.transaction((tx: any) => contar(() => svc.rotearProducao(tx, l.t, l.u, l.itens, false)));
    // A rota escrita à mão (a mesma no código antigo): cada item nas impressoras das opções dele; o sem opção e o só do KDS, na
    // padrão (sem setor nem destino próprio).
    expect(retrato(rota.r, l.itens)).toEqual({
      padraoId: l.padrao,
      impressoras: [
        [l.bar, [0, 2, 3, 6, 7, 8, 9]],
        [l.chapa, [1, 3, 9]],
        [l.padrao, [4, 5]],
      ],
      kds: [],
    });
    // A venda inteira (cartão, vias e etiquetas), na transação dela.
    const comanda = await um(`insert into comanda (tenant_id, unidade_id, status) values ($1,$2,'fechada') returning id`, [l.t, l.u]);
    const venda = await db.transaction((tx: any) =>
      contar(() => svc.criarPedidos(tx, { tenantId: l.t, unidadeId: l.u, comandaId: comanda, origem: 'balcao' }, l.itens)),
    );
    expect(venda.r).toHaveLength(1);
    // As três etiquetas (os itens com a opção "Montagem") no Bar, a impressora da etapa.
    expect(await etiquetasDa(comanda)).toEqual([l.bar, l.bar, l.bar]);
    // As contagens juntas (no código antigo a falha mostra as duas: 18 e 33):
    // · roteamento: os destinos das opções de todos os itens — os da opção e os da etapa (eram 2 por item com opção);
    // · venda: + as opções que geram etiqueta, uma vez (eram 1 por item com opção + 2 por item com etiqueta).
    expect({ roteamento: rota.n, venda: venda.n }).toEqual({ roteamento: 2, venda: 3 });
  });

  // A loja da equivalência: dois KDS, impressoras da loja (uma padrão), uma da rede, uma DESLIGADA, uma de OUTRA loja e uma de
  // OUTRA empresa; opções com vários destinos fora da ordem do cadastro, opção e etapa no mesmo equipamento, opção sem destino,
  // opção que gera etiqueta com e sem destino próprio.
  async function lojaDaEquivalencia() {
    const t = await empresa('teste opcoes em lote equivalencia');
    const u = await loja(t, 'Loja A');
    const u2 = await loja(t, 'Loja B');
    const kdsA = await equip(t, u, 'KDS A', 'kds');
    const kdsB = await equip(t, u, 'KDS B', 'kds');
    const imp1 = await equip(t, u, 'Impressora 1', 'impressora');
    const imp2 = await equip(t, u, 'Impressora 2', 'impressora', { padrao: true });
    const impRede = await equip(t, null, 'Impressora da rede', 'impressora');
    const desligado = await equip(t, u, 'Impressora desligada', 'impressora', { ativo: false });
    const daOutraLoja = await equip(t, u2, 'Impressora da loja B', 'impressora');
    const t2 = await empresa('teste opcoes em lote outra empresa');
    const daOutraEmpresa = await equip(t2, null, 'Impressora da outra empresa', 'impressora');
    const lanche = await linhaDoProduto(t, 'Lanche');
    const o = {
      multi: await opcaoCom(t, lanche.id, 'Multi', [imp2, kdsB, kdsA], [imp1]), // marcados fora da ordem do cadastro
      mesmo: await opcaoCom(t, lanche.id, 'Mesmo', [imp1], [imp1, kdsA]), // a etapa repete a impressora da opção
      desligado: await opcaoCom(t, lanche.id, 'Desligado', [desligado, kdsA], [daOutraLoja]),
      rede: await opcaoCom(t, lanche.id, 'Da rede', [], [impRede]),
      vazia: await opcaoCom(t, lanche.id, 'Sem destino', [], []),
      outra: await opcaoCom(t, lanche.id, 'Outra empresa', [daOutraEmpresa], []),
      etiqueta: await opcaoCom(t, lanche.id, 'Etiqueta', [], [imp1], { etiqueta: true }),
      etiquetaSem: await opcaoCom(t, lanche.id, 'Etiqueta sem destino', [], [], { etiqueta: true }),
      kdsSo: await opcaoCom(t, lanche.id, 'Só KDS', [kdsB], []),
    };
    const itens = [
      item(lanche, [o.multi]), // 0
      item(lanche, [o.mesmo, o.desligado]), // 1: duas opções
      item(lanche, [o.multi, o.multi]), // 2: repetida no item
      item(lanche, [o.rede, o.vazia]), // 3
      item(lanche, []), // 4: sem opção
      item(lanche, [o.outra]), // 5: só equipamento da outra empresa
      item(lanche, [o.etiqueta]), // 6
      item(lanche, [o.etiquetaSem, o.mesmo]), // 7: etiqueta sem destino próprio, mas o item vai à Impressora 1
      item(lanche, [o.multi]), // 8: repetida entre itens
      item(lanche, [o.desligado, o.mesmo]), // 9: as do item 1 na ordem inversa
      item(lanche, [o.etiquetaSem]), // 10: etiqueta sem destino nenhum → a padrão
      item(lanche, [o.kdsSo, o.vazia]), // 11
    ];
    return { t, u, kdsA, kdsB, imp1, imp2, impRede, itens };
  }

  // A forma de AGORA para um item: a leitura em lote da venda e a lista do item (no código antigo, que não tem o lote, a leitura
  // por item — o teste roda igual nos dois).
  const listaDoItem = async (s: any, tx: any, t: string, u: string, itens: any[], opcaoIds: string[]) =>
    s.destinosDasOpcoesDaVenda
      ? s.destinosDasOpcoesDoItem(await s.destinosDasOpcoesDaVenda(tx, t, itens.flatMap((it: any) => it.opcaoIds ?? []), u), opcaoIds)
      : s.destinosPorOpcoes(tx, t, opcaoIds, u);

  it('equivalência: por item, a mesma lista da leitura por item — escolha e ORDEM, dedup, desligado, outra loja, rede, outra empresa', async () => {
    const l = await lojaDaEquivalencia();
    for (const it of l.itens) {
      const velha = await destinosPorOpcoesAntigo(db, l.t, it.opcaoIds, l.u);
      const nova = await listaDoItem(svc, db, l.t, l.u, l.itens, it.opcaoIds);
      expect(nova).toEqual(velha);
    }
    // Os casos escritos à mão (não só "igual à antiga"):
    const ids = async (i: number) => (await listaDoItem(svc, db, l.t, l.u, l.itens, l.itens[i].opcaoIds)).map((d: any) => d.equipamentoId);
    expect(await ids(0)).toEqual([l.imp2, l.kdsB, l.kdsA, l.imp1]); // os da opção na ordem marcada, depois o da etapa
    expect(await ids(1)).toEqual([l.imp1, l.kdsA]); // a Impressora 1 uma vez; o desligado e o da outra loja nunca
    expect(await ids(2)).toEqual(await ids(0)); // a opção repetida no item conta uma vez
    expect(await ids(3)).toEqual([l.impRede]); // a da rede serve a loja; a opção sem destino não soma nada
    expect(await ids(4)).toEqual([]);
    expect(await ids(5)).toEqual([]); // o equipamento da outra empresa nunca
    expect(await ids(9)).toEqual(await ids(1)); // a ordem da escolha não muda a lista
  });

  it('equivalência: a rota e as etiquetas da venda, escritas à mão (iguais no código antigo)', async () => {
    const l = await lojaDaEquivalencia();
    const semEstacoes = await svc.rotearProducao(db, l.t, l.u, l.itens, false);
    expect(retrato(semEstacoes, l.itens)).toEqual({
      padraoId: l.imp2,
      impressoras: [
        [l.imp2, [0, 2, 4, 5, 8, 10, 11]], // a Multi (destino próprio) e a reserva: sem opção, outra empresa, só KDS
        [l.imp1, [0, 1, 2, 6, 7, 8, 9]],
        [l.impRede, [3]],
      ],
      kds: [],
    });
    const emEstacoes = await svc.rotearProducao(db, l.t, l.u, l.itens, true);
    expect(retrato(emEstacoes, l.itens)).toEqual({
      padraoId: l.imp2,
      // Em estações o item que um KDS marcou não vai à padrão; o papel das opções continua.
      impressoras: [
        [l.imp2, [0, 2, 4, 5, 8, 10]],
        [l.imp1, [0, 1, 2, 6, 7, 8, 9]],
        [l.impRede, [3]],
      ],
      // O 1º KDS da Multi é o KDS B (marcado antes do KDS A) — o 1º cartão da venda.
      kds: [
        [l.kdsB, [0, 2, 8, 11]],
        [l.kdsA, [0, 1, 2, 7, 8, 9]],
      ],
    });
    // As etiquetas: a da etapa na Impressora 1 (item 6); a sem destino próprio nas impressoras do item (item 7 → Impressora 1) e,
    // sem nenhuma, na padrão (item 10).
    const comanda = await um(`insert into comanda (tenant_id, unidade_id, status) values ($1,$2,'fechada') returning id`, [l.t, l.u]);
    await db.transaction((tx: any) => svc.criarPedidos(tx, { tenantId: l.t, unidadeId: l.u, comandaId: comanda, origem: 'balcao' }, l.itens));
    expect(await etiquetasDa(comanda)).toEqual([l.imp1, l.imp1, l.imp2].sort());
  });
});
