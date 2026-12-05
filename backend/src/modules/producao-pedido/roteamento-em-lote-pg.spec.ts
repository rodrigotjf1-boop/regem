import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService, produtoDoCanalSemCadastro } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ROTEAMENTO DA VENDA EM LOTE — DES-R1-27 (auditoria de DESEMPENHO, rodada 2, 05/12/2026), contra o Postgres (TEST_PG_URL).
//
// O roteamento da venda (`rotearProducao` → `resolverDestinos`, na transação da venda) lia os destinos próprios com UMA consulta
// por item (24 produtos = 25 idas ao banco) e relia o padrão do setor e as impressoras da loja a cada item. Agora os destinos
// próprios de todos os produtos vêm numa consulta só (`destinosDosProdutos`), na ordem física da tabela (a que a leitura por
// produto devolvia), e o padrão de cada setor e as impressoras da loja são lidos uma vez por venda.
// · contagem: as consultas pelo `logger` do drizzle — o código antigo dá 25, 28 e 22 e reprova;
// · equivalência: a MESMA rota da forma antiga (o `resolverDestinos` antigo copiado aqui, literal), com os casos de borda do
//   auditor (desligado, outra loja, outra empresa, repetido, sem destino, setor, opção) — passa no código antigo e no novo;
// · V136: o roteamento roda todo no `tx` da venda — três vendas em paralelo num pool de 2 conexões terminam (uma leitura fora do
//   `tx` pediria uma 3ª conexão e travaria);
// · empresa do equipamento (achado lateral da rodada, regra multi-tenant): o destino desta empresa que aponta para equipamento
//   de OUTRA empresa sai da rota e o item cai na reserva, como com um destino desligado — o código antigo mandava para lá.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('roteamento-em-lote-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

// ── A FORMA ANTIGA, copiada literalmente do serviço (origin/main 96b14899) — só `this.*` virou parâmetro ──────────────────────
function lojaOuRedeAntiga(unidadeId: string | null | undefined) {
  return unidadeId ? or(eq(schema.equipamento.unidadeId, unidadeId), isNull(schema.equipamento.unidadeId))! : undefined;
}
const normalizaDestinoAntigo = (d: any) => ({
  equipamentoId: d.equipamentoId ?? null,
  tipo: d.tipo === 'impressora' ? 'impressora' : 'kds',
  setorId: d.setorId ?? null,
});
async function resolverDestinosAntigo(tx: any, tenantId: string, p: any, unidadeId: string | null = null, setorLocal?: string | null) {
  const { equipamento, produtoDestinoProducao, setorDestinoProducao } = schema;
  const lojaOuRede = lojaOuRedeAntiga;
  const setorProd = setorLocal !== undefined ? setorLocal : p?.setorProducaoId;
  // (1) destinos explícitos do produto — o item de canal sem cadastro (sem id) não tem destino próprio
  const proprios = !p?.id ? [] : await tx
    .select({
      equipamentoId: equipamento.id,
      tipo: equipamento.tipo,
      setorId: equipamento.setorId,
    })
    .from(produtoDestinoProducao)
    .innerJoin(
      equipamento,
      eq(equipamento.id, produtoDestinoProducao.equipamentoId),
    )
    .where(
      and(
        eq(produtoDestinoProducao.tenantId, tenantId),
        eq(produtoDestinoProducao.produtoId, p.id),
        eq(equipamento.ativo, true),
        lojaOuRede(unidadeId),
      ),
    );
  if (proprios.length) return proprios.map(normalizaDestinoAntigo);

  // (2) padrão do setor do produto (o setor desta loja)
  if (setorProd) {
    const doSetor = await tx
      .select({
        equipamentoId: equipamento.id,
        tipo: equipamento.tipo,
        setorId: equipamento.setorId,
      })
      .from(setorDestinoProducao)
      .innerJoin(
        equipamento,
        eq(equipamento.id, setorDestinoProducao.equipamentoId),
      )
      .where(
        and(
          eq(setorDestinoProducao.tenantId, tenantId),
          eq(setorDestinoProducao.setorId, setorProd),
          eq(equipamento.ativo, true),
          lojaOuRede(unidadeId),
        ),
      );
    if (doSetor.length) return doSetor.map(normalizaDestinoAntigo);
    // (3) legado: setor sem device → pedido de KDS filtrável por setor
    return [{ equipamentoId: null, tipo: 'kds', setorId: setorProd }];
  }
  // (3b) impressora ÚNICA da loja vira destino automático
  const impressoras = await tx
    .select({
      equipamentoId: equipamento.id,
      tipo: equipamento.tipo,
      setorId: equipamento.setorId,
    })
    .from(equipamento)
    .where(
      and(
        eq(equipamento.tenantId, tenantId),
        eq(equipamento.tipo, 'impressora'),
        eq(equipamento.ativo, true),
        lojaOuRede(unidadeId),
      ),
    );
  if (impressoras.length === 1) return impressoras.map(normalizaDestinoAntigo);
  // (4) genérico
  return [{ equipamentoId: null, tipo: 'kds', setorId: null }];
}
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('roteamento da venda lê os destinos em lote (DES-R1-27, Postgres real)', () => {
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
  // A forma antiga no MESMO serviço: só o `resolverDestinos` volta a ser o de antes (uma consulta por item, sem o que a venda
  // já leu). O resto do roteamento é o mesmo código — então a comparação mede só a troca da leitura.
  let chamadasAntigas = 0;
  const antigo: any = Object.create(svc);
  antigo.resolverDestinos = (tx: any, t: string, p: any, u: string | null, s?: string | null) => {
    chamadasAntigas++;
    return resolverDestinosAntigo(tx, t, p, u, s);
  };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const empresas: string[] = [];

  afterAll(async () => {
    if (empresas.length) {
      for (const t of [
        'opcao_destino_producao', 'complemento_destino_producao', 'complemento_opcao', 'complemento_grupo', 'complemento', 'opcao',
        'produto_destino_producao', 'setor_destino_producao', 'produto', 'equipamento', 'setor', 'unidade',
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
      return { r: await fn(), n: consultas.length };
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
  const setorDe = (t: string, u: string, nome: string) =>
    um(`insert into setor (tenant_id, unidade_id, nome) values ($1,$2,$3) returning id`, [t, u, nome]);
  const equip = (
    t: string,
    u: string | null,
    nome: string,
    tipo: 'kds' | 'impressora',
    o: { ativo?: boolean; padrao?: boolean; setores?: string[]; forma?: string } = {},
  ) =>
    um(
      `insert into equipamento (tenant_id, unidade_id, nome, token, tipo, ativo, faz_producao, padrao, setores_atendidos, forma_producao)
       values ($1,$2,$3,$4,$5,$6,true,$7,$8::jsonb,$9) returning id`,
      [t, u, nome, 'tok-' + randomUUID(), tipo, o.ativo ?? true, !!o.padrao, JSON.stringify(o.setores ?? []), o.forma ?? 'itens'],
    );
  const produtoDe = (t: string, nome: string, o: { setor?: string | null } = {}) =>
    um(`insert into produto (tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,true,$3) returning id`, [t, nome, o.setor ?? null]);
  // Os destinos de um produto marcados numa gravação só, na ordem da lista — como o `setDestinosProduto` grava.
  const marcar = (t: string, produtoId: string, equipamentos: string[]) =>
    q(
      `insert into produto_destino_producao (tenant_id, produto_id, equipamento_id)
       values ${equipamentos.map((_, i) => `($1,$2,$${i + 3})`).join(',')}`,
      [t, produtoId, ...equipamentos],
    );
  const linhaDoProduto = async (id: string) => (await db.select().from(schema.produto).where(eq(schema.produto.id, id)))[0];
  const item = (p: any, descricao?: string, opcaoIds?: string[]) => ({ produto: p, descricao: descricao ?? p.nome, quantidade: 1, opcaoIds });
  // A rota em forma comparável: as chaves NA ORDEM e, em cada uma, os itens (pela posição na venda) na ordem.
  const retrato = (r: any, itens: any[]) => ({
    padraoId: r.padraoId,
    impressoras: [...r.impressoras.entries()].map(([id, s]: [string, Set<any>]) => [id, [...s].map((it) => itens.indexOf(it))]),
    kds: [...r.kds.entries()].map(([id, l]: [string, any[]]) => [id, l.map((it) => itens.indexOf(it))]),
  });
  // A via sem a última linha (a data e hora de agora).
  const semHora = (vias: { equipamentoId: string; conteudo: string }[]) =>
    vias.map((v) => ({ equipamentoId: v.equipamentoId, conteudo: v.conteudo.split('\n').slice(0, -1).join('\n') }));

  // A loja do auditor: um KDS e uma impressora; 12 produtos marcados no KDS e 12 na impressora, sem setor.
  async function lojaDoAuditor() {
    const t = await empresa('teste roteamento em lote');
    const u = await loja(t);
    const kds = await equip(t, u, 'KDS', 'kds');
    const imp = await equip(t, u, 'Impressora', 'impressora');
    const produtos: any[] = [];
    for (let i = 0; i < 24; i++) {
      const id = await produtoDe(t, `Produto ${i + 1}`);
      await marcar(t, id, [i < 12 ? kds : imp]);
      produtos.push(await linhaDoProduto(id));
    }
    const semDestino = await linhaDoProduto(await produtoDe(t, 'Sem destino'));
    return { t, u, kds, imp, produtos, semDestino };
  }

  it('contagem: 24 produtos com destino = 2 consultas no roteamento (eram 25); com repetido e sem destino = 3 (eram 28); por setor = 4 (eram 22)', async () => {
    const l = await lojaDoAuditor();
    const itens = l.produtos.map((p) => item(p));
    // Contando só o que o roteamento faz, dentro da transação da venda (sem o begin e o commit).
    const naVenda = (lista: any[]): Promise<{ r: any; n: number }> =>
      db.transaction((tx: any) => contar(() => svc.rotearProducao(tx, l.t, l.u, lista, false)));
    const a = await naVenda(itens);
    expect([...a.r.impressoras.keys()]).toEqual([l.imp]);
    expect([...a.r.impressoras.get(l.imp)].map((it: any) => itens.indexOf(it))).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);

    // O mesmo produto duas vezes e um produto sem destino nem setor (vai à impressora única da loja).
    const misto = [...itens, item(l.produtos[0]), item(l.semDestino)];
    const b = await naVenda(misto);
    expect([...b.r.impressoras.get(l.imp)].map((it: any) => misto.indexOf(it))).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 25]);

    // A loja que encaminha pelo SETOR (nenhum produto com destino próprio): o padrão do setor é lido uma vez, não por item.
    const s = await setorDe(l.t, l.u, 'Cozinha');
    await q(`insert into setor_destino_producao (tenant_id, setor_id, equipamento_id) values ($1,$2,$3)`, [l.t, s, l.imp]);
    const peloSetor: any[] = [];
    for (let i = 0; i < 10; i++) peloSetor.push(item(await linhaDoProduto(await produtoDe(l.t, `Do setor ${i + 1}`, { setor: s }))));
    const c = await naVenda(peloSetor);
    expect([...c.r.impressoras.get(l.imp)]).toHaveLength(10);

    // As contagens juntas (no código antigo a falha mostra as três: 25, 28 e 22):
    // · a venda inteira: as impressoras de produção da loja + os destinos próprios de todos os produtos;
    // · com o repetido e o sem destino: + as impressoras da loja (a impressora única), lidas uma vez;
    // · pelo setor: as impressoras de produção + o setor desta loja (`setorNaLoja`) + os destinos próprios (nenhum) + o padrão
    //   do setor, lido uma vez e não por item.
    expect({ vendaInteira: a.n, comRepetidoESemDestino: b.n, peloSetor: c.n }).toEqual({
      vendaInteira: 2,
      comRepetidoESemDestino: 3,
      peloSetor: 4,
    });
  });

  it('V136: o roteamento lê tudo pelo tx da venda — 3 vendas em paralelo num pool de 2 conexões terminam', async () => {
    const l = await lojaDoAuditor();
    const poolDe2 = new Pool({ connectionString: URL_PG, max: 2, connectionTimeoutMillis: 15_000 });
    const db2 = drizzle(poolDe2, { schema }) as any;
    const svc2: any = new ProducaoPedidoService(db2, auditoria, eventos);
    try {
      const itens = [...l.produtos.map((p) => item(p)), item(l.semDestino)];
      const vendas = await Promise.all(
        [1, 2, 3].map(() =>
          db2.transaction(async (tx: any) => {
            await tx.execute(sql`select pg_sleep(0.2)`); // as duas conexões ficam presas nas transações ao mesmo tempo
            return svc2.rotearProducao(tx, l.t, l.u, itens, false);
          }),
        ),
      );
      for (const r of vendas) expect([...r.impressoras.get(l.imp)]).toHaveLength(13);
    } finally {
      await poolDe2.end();
    }
  });

  // A loja da equivalência: dois KDS, três impressoras de produção (uma padrão, uma da rede, uma que atende o Bar), um KDS
  // DESLIGADO, uma impressora de OUTRA loja e, na massa, outra empresa com destinos próprios — inclusive um destino dela num
  // produto desta empresa (dado que a tela recusa, mas o banco aceita: a regra da leitura nova tem de ser a mesma da antiga,
  // nada a mais nem a menos). O destino desta empresa num equipamento DELA não entra aqui: a rota dele mudou de propósito (o
  // equipamento de outra empresa saiu da rota) — ver o teste "empresa do equipamento".
  async function lojaDaEquivalencia() {
    const t = await empresa('teste roteamento equivalencia');
    const u = await loja(t, 'Loja A');
    const u2 = await loja(t, 'Loja B');
    const sCoz = await setorDe(t, u, 'Cozinha');
    const sBar = await setorDe(t, u, 'Bar');
    const sSem = await setorDe(t, u, 'Sem destino');
    // Criados nesta ordem: a ordem física do cadastro de equipamentos NÃO é a ordem em que os destinos são marcados abaixo.
    const kdsA = await equip(t, u, 'KDS A', 'kds');
    const kdsB = await equip(t, u, 'KDS B', 'kds');
    const imp1 = await equip(t, u, 'Impressora 1', 'impressora', { setores: [sBar] });
    const imp2 = await equip(t, u, 'Impressora 2', 'impressora', { padrao: true });
    const impRede = await equip(t, null, 'Impressora da rede', 'impressora', { forma: 'completo' });
    const desligado = await equip(t, u, 'KDS desligado', 'kds', { ativo: false });
    const daOutraLoja = await equip(t, u2, 'Impressora da loja B', 'impressora');
    const t2 = await empresa('teste roteamento outra empresa');
    const eqOutra = await equip(t2, null, 'Impressora da outra empresa', 'impressora');
    await q(`insert into setor_destino_producao (tenant_id, setor_id, equipamento_id) values ($1,$2,$3),($1,$2,$4)`, [t, sCoz, kdsB, imp1]);
    await q(`insert into setor_destino_producao (tenant_id, setor_id, equipamento_id) values ($1,$2,$3)`, [t, sBar, impRede]);
    const p = async (nome: string, destinos: string[], o: { setor?: string | null } = {}) => {
      const id = await produtoDe(t, nome, o);
      if (destinos.length) await marcar(t, id, destinos);
      return linhaDoProduto(id);
    };
    const multi = await p('Lanche', [imp2, kdsB, kdsA]); // marcados fora da ordem do cadastro
    const comDesligado = await p('Suco', [desligado, kdsA]);
    const soDaOutraLoja = await p('Pizza', [daOutraLoja], { setor: sCoz });
    const daRede = await p('Sobremesa', [impRede]);
    const peloSetor = await p('Batata', [], { setor: sCoz });
    const doBar = await p('Chopp', [], { setor: sBar });
    const legado = await p('Sopa', [], { setor: sSem });
    const semSetor = await p('Pastel', []);
    const comOpcao = await p('Hambúrguer', []);
    // Na massa: a outra empresa com produtos e destinos dela, e um destino DELA num produto DESTA empresa.
    for (let i = 0; i < 5; i++) {
      const pid = await produtoDe(t2, `Outro ${i}`);
      await marcar(t2, pid, [eqOutra]);
    }
    await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [t2, multi.id, eqOutra]);
    // O adicional direcionado (mig 127): a opção do catálogo vai ao KDS A e a etapa dela à Impressora 1.
    const op = await um(`insert into opcao (tenant_id, nome) values ($1,'Bebida') returning id`, [t]);
    const etapa = await um(`insert into complemento (tenant_id, nome) values ($1,'Bebidas') returning id`, [t]);
    const grupo = await um(
      `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, origem_complemento_id) values ($1,$2,'Bebidas','adicionar',$3) returning id`,
      [t, comOpcao.id, etapa],
    );
    const co = await um(
      `insert into complemento_opcao (tenant_id, grupo_id, nome, origem_opcao_id) values ($1,$2,'Bebida',$3) returning id`,
      [t, grupo, op],
    );
    await q(`insert into opcao_destino_producao (tenant_id, opcao_id, equipamento_id) values ($1,$2,$3)`, [t, op, kdsA]);
    await q(`insert into complemento_destino_producao (tenant_id, complemento_id, equipamento_id) values ($1,$2,$3)`, [t, etapa, imp1]);
    const itens = [
      item(multi),
      item(comDesligado),
      item(soDaOutraLoja),
      item(daRede),
      item(peloSetor),
      item(doBar),
      item(legado),
      item(semSetor),
      item(produtoDoCanalSemCadastro('Item do canal sem cadastro')),
      item(multi), // o mesmo produto de novo
      item(comOpcao, 'Hambúrguer com bebida', [co]),
    ];
    return { t, u, kdsA, kdsB, imp1, imp2, impRede, desligado, daOutraLoja, itens };
  }

  it('equivalência: a mesma rota da forma antiga — destinos, ORDEM, desligado, outra loja, outra empresa, repetido, sem destino, setor, opção', async () => {
    const l = await lojaDaEquivalencia();
    const ctx = { tenantId: l.t, unidadeId: l.u, comandaId: randomUUID(), origem: 'balcao' };
    for (const estacoes of [false, true]) {
      chamadasAntigas = 0;
      const velha = await antigo.rotearProducao(db, l.t, l.u, l.itens, estacoes);
      expect(chamadasAntigas).toBe(l.itens.length); // a forma antiga rodou mesmo (uma resolução por item)
      const nova = await svc.rotearProducao(db, l.t, l.u, l.itens, estacoes);
      expect(retrato(nova, l.itens)).toEqual(retrato(velha, l.itens));
      // As vias de produção (a "completa" lista os outros destinos de cada item, NA ORDEM do roteamento).
      const viasVelhas = semHora(await svc.viasDeProducao(db, l.t, l.itens, velha, ctx, 7, null));
      const viasNovas = semHora(await svc.viasDeProducao(db, l.t, l.itens, nova, ctx, 7, null));
      expect(viasNovas).toEqual(viasVelhas);

      // Os casos escritos à mão (não só "igual à antiga"):
      const r = retrato(nova, l.itens);
      const imps = new Map(r.impressoras as [string, number[]][]);
      expect(imps.get(l.imp2)?.[0]).toBe(0); // o Lanche (destino próprio na Impressora 2)
      expect(imps.get(l.imp2)?.includes(1)).toBe(!estacoes); // o Suco: só o KDS A — a padrão sem estações; em estações, o KDS basta
      expect(imps.get(l.imp2)).toEqual(expect.arrayContaining([7, 8, 9])); // o sem setor, o do canal e o Lanche repetido
      expect(imps.has(l.desligado) || r.kds.some(([k]: any) => k === l.desligado)).toBe(false); // o desligado nunca
      expect(imps.has(l.daOutraLoja)).toBe(false); // a impressora da outra loja nunca
      expect(imps.get(l.imp1)).toEqual(expect.arrayContaining([2, 4, 5, 10])); // a Pizza e a Batata pelo setor, o Chopp pelo Bar, a etapa
      expect(imps.get(l.impRede)).toEqual(expect.arrayContaining([3, 5])); // a da rede: a Sobremesa e o padrão do Bar
      if (estacoes) {
        // Os KDS do Lanche na ORDEM em que foram marcados (KDS B antes do KDS A) — o 1º KDS é o 1º cartão da venda.
        expect(r.kds.map(([k]: any) => k)).toEqual([l.kdsB, l.kdsA]);
        expect(r.kds[0][1][0]).toBe(0);
        const completa = viasNovas.find((v) => v.equipamentoId === l.impRede)!.conteudo;
        const doLanche = completa.split('\n').find((x) => x.includes('Lanche ('))!;
        expect(doLanche.indexOf('KDS B')).toBeLessThan(doLanche.indexOf('KDS A'));
      }
    }
  });

  it('equivalência: a impressora ÚNICA da loja para o item sem destino nem setor, igual à forma antiga', async () => {
    const t = await empresa('teste roteamento impressora unica');
    const u = await loja(t);
    const unica = await equip(t, u, 'Única', 'impressora');
    const p1 = await linhaDoProduto(await produtoDe(t, 'Sem nada 1'));
    const p2 = await linhaDoProduto(await produtoDe(t, 'Sem nada 2'));
    const itens = [item(p1), item(p2), item(produtoDoCanalSemCadastro('Do canal'))];
    const velha = await antigo.rotearProducao(db, t, u, itens, false);
    const nova = await svc.rotearProducao(db, t, u, itens, false);
    expect(retrato(nova, itens)).toEqual(retrato(velha, itens));
    expect(retrato(nova, itens).impressoras).toEqual([[unica, [0, 1, 2]]]);
  });

  // ── Empresa do equipamento (achado lateral da rodada 2: regra multi-tenant) ─────────────────────────────────────────────
  // Uma opção do catálogo escolhida num produto, com os destinos da opção e os da etapa (mig 127).
  async function opcaoCom(t: string, produtoId: string, nome: string, daOpcao: string[], daEtapa: string[]) {
    const op = await um(`insert into opcao (tenant_id, nome) values ($1,$2) returning id`, [t, nome]);
    const etapa = await um(`insert into complemento (tenant_id, nome) values ($1,$2) returning id`, [t, `Etapa ${nome}`]);
    const grupo = await um(
      `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, origem_complemento_id) values ($1,$2,$3,'adicionar',$4) returning id`,
      [t, produtoId, `Etapa ${nome}`, etapa],
    );
    const co = await um(
      `insert into complemento_opcao (tenant_id, grupo_id, nome, origem_opcao_id) values ($1,$2,$3,$4) returning id`,
      [t, grupo, nome, op],
    );
    for (const e of daOpcao) await q(`insert into opcao_destino_producao (tenant_id, opcao_id, equipamento_id) values ($1,$2,$3)`, [t, op, e]);
    for (const e of daEtapa)
      await q(`insert into complemento_destino_producao (tenant_id, complemento_id, equipamento_id) values ($1,$2,$3)`, [t, etapa, e]);
    return co;
  }

  it('empresa do equipamento: o destino que aponta para equipamento de OUTRA empresa sai da rota e o item cai na reserva, como com um desligado', async () => {
    const t = await empresa('teste roteamento empresa do equipamento');
    const u = await loja(t);
    const t2 = await empresa('teste roteamento empresa do equipamento outra');
    const padrao = await equip(t, u, 'Padrão', 'impressora', { padrao: true });
    await equip(t, u, 'Bar', 'impressora'); // duas impressoras: o item sem destino não vai à "impressora única"
    const impDesligada = await equip(t, u, 'Impressora desligada', 'impressora', { ativo: false });
    const kdsDesligado = await equip(t, u, 'KDS desligado', 'kds', { ativo: false });
    // Os equipamentos "da rede" (sem loja) da outra empresa: passam no filtro da loja, só a empresa os separa.
    const impDaOutra = await equip(t2, null, 'Impressora da outra empresa', 'impressora');
    const kdsDaOutra = await equip(t2, null, 'KDS da outra empresa', 'kds');
    const sDaOutra = await setorDe(t, u, 'Setor que aponta para a outra empresa');
    const sDesligado = await setorDe(t, u, 'Setor que aponta para o desligado');
    await q(`insert into setor_destino_producao (tenant_id, setor_id, equipamento_id) values ($1,$2,$3)`, [t, sDaOutra, impDaOutra]);
    await q(`insert into setor_destino_producao (tenant_id, setor_id, equipamento_id) values ($1,$2,$3)`, [t, sDesligado, impDesligada]);
    const prod = async (nome: string, destinos: string[], o: { setor?: string | null } = {}) => {
      const id = await produtoDe(t, nome, o);
      if (destinos.length) await marcar(t, id, destinos);
      return linhaDoProduto(id);
    };
    // A venda com os destinos na OUTRA empresa (produto, setor, opção e etapa — dados antigos, que o cadastro recusa hoje) e a
    // venda gêmea com os mesmos destinos DESLIGADOS nesta empresa.
    const cruzado = await prod('Cruzado', [impDaOutra]);
    const cruzadoKds = await prod('Cruzado no KDS', [kdsDaOutra]);
    const peloSetor = await prod('Pelo setor da outra', [], { setor: sDaOutra });
    const comOpcao = await prod('Com opção da outra', []);
    const coDaOutra = await opcaoCom(t, comOpcao.id, 'Opção da outra', [kdsDaOutra], [impDaOutra]);
    const vendaDaOutra = [item(cruzado), item(cruzadoKds), item(peloSetor), item(comOpcao, 'Com opção', [coDaOutra])];
    const desligado = await prod('Desligado', [impDesligada]);
    const desligadoKds = await prod('Desligado no KDS', [kdsDesligado]);
    const peloSetorDesligado = await prod('Pelo setor do desligado', [], { setor: sDesligado });
    const comOpcaoDesligada = await prod('Com opção do desligado', []);
    const coDesligada = await opcaoCom(t, comOpcaoDesligada.id, 'Opção do desligado', [kdsDesligado], [impDesligada]);
    const vendaGemea = [item(desligado), item(desligadoKds), item(peloSetorDesligado), item(comOpcaoDesligada, 'Com opção', [coDesligada])];
    for (const estacoes of [false, true]) {
      const r = await svc.rotearProducao(db, t, u, vendaDaOutra, estacoes);
      const chaves = [...r.impressoras.keys(), ...r.kds.keys()];
      expect(chaves).not.toContain(impDaOutra); // no código antigo o "Cruzado" ia para a impressora da outra empresa
      expect(chaves).not.toContain(kdsDaOutra);
      // E cada item vai para onde iria com o destino desligado: a reserva de quem não tem destino válido.
      const gemea = await svc.rotearProducao(db, t, u, vendaGemea, estacoes);
      expect(retrato(r, vendaDaOutra)).toEqual(retrato(gemea, vendaGemea));
    }
    // O caso escrito à mão: sem estações, o "Cruzado" e a opção da outra empresa caem na impressora PADRÃO da loja.
    const sem = await svc.rotearProducao(db, t, u, vendaDaOutra, false);
    expect([...(sem.impressoras.get(padrao) ?? [])].map((it: any) => vendaDaOutra.indexOf(it))).toEqual(expect.arrayContaining([0, 1, 3]));
  });
});
