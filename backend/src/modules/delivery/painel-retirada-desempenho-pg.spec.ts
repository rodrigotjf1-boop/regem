import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUADRO DO DELIVERY E O HUB DE RETIRADA contra o Postgres real (auditoria de desempenho R1, 05/12/2026):
// DES-R1-02 — o "nº de pedidos do cliente" do cartão agregava o histórico de TODOS os telefones da empresa; agora só os dos
//   cartões, e sem telefone nos cartões nem consulta. O teste conta os GRUPOS que a consulta do histórico devolve (determinístico)
//   e confere que cada cartão mostra o mesmo número da regra de sempre (o histórico inteiro do telefone, na loja ou na rede).
// DES-R1-13 — o hub de Retirada pegava os 200 pedidos mais novos de QUALQUER tipo e só depois filtrava retirada/horário: além de
//   materializar entregas para jogá-las fora, 225 entregas mais novas escondiam 15 retiradas abertas (a mesma classe do ERR-605).
//   E o painel do Delivery, ao contrário: 225 retiradas do totem escondiam as entregas.
// Cada empresa do teste é própria (o CI divide o banco). Sem banco (`TEST_PG_URL`), pula.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('painel-retirada-desempenho-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(180_000);

type Consulta = { texto: string; linhas: number; valores?: any[] };

/** A consulta do histórico por telefone (o ícone do cartão). */
const ehHistorico = (c: Consulta) => c.texto.includes('cliente_telefone as tel');
/** A seleção principal da lista (os pedidos que viram cartão), antes de qualquer filtro em memória. */
const ehSelecaoDaLista = (c: Consulta) =>
  c.texto.includes('from "pedido_externo"') && c.texto.includes('order by "pedido_externo"."criado_em" desc');

descrever('quadro do Delivery e hub de Retirada — desempenho (Postgres real)', () => {
  let pool: Pool;
  let delivery: DeliveryService;
  const empresas: string[] = [];
  let consultas: Consulta[] | null = null;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 4 });
    const original: any = pool.query.bind(pool);
    // Anota o que o serviço pede ao banco (texto e linhas devolvidas) só enquanto `consultas` está ligado (`medir`).
    (pool as any).query = (...args: any[]) => {
      const p = original(...args);
      const registro = consultas;
      if (!registro || !p || typeof p.then !== 'function') return p;
      const texto = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
      const valores = (typeof args[0] === 'string' ? undefined : args[0]?.values) ?? args[1];
      return p.then((r: any) => {
        registro.push({ texto, linhas: Number(r?.rowCount ?? r?.rows?.length ?? 0), valores });
        return r;
      });
    };
    const db: any = drizzle(pool, { schema });
    delivery = new DeliveryService(db, {} as any, {} as any, {} as any, {} as any, {} as any, { flashPedidos: () => undefined } as any);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of empresas) {
      await q(`delete from pedido_externo where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from unidade where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    }
    await pool.end();
  });

  const empresa = async () => {
    const t = randomUUID();
    empresas.push(t);
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `teste painel ${t.slice(0, 6)}`]);
    return t;
  };
  const loja = async (t: string) =>
    (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja teste') returning id::text as id`, [t]))[0].id as string;
  const medir = async <T>(fn: () => Promise<T>) => {
    const lidas: Consulta[] = [];
    consultas = lidas;
    try {
      return { r: await fn(), lidas };
    } finally {
      consultas = null;
    }
  };
  /** O histórico pela regra de sempre (a consulta antiga, sem o filtro dos cartões): telefone → total na loja ou na rede. */
  const historicoInteiro = async (t: string, atual: string | null) => {
    const linhas = await q(
      `select cliente_telefone as tel, count(*)::int as n from pedido_externo
        where tenant_id = $1 and cliente_telefone is not null and cliente_telefone <> ''
          and ($2::uuid is null or unidade_id = $2::uuid)
        group by 1`,
      [t, atual],
    );
    return new Map(linhas.map((x: any) => [String(x.tel), Number(x.n)] as const));
  };
  const esperadoDoCartao = (ref: Map<string, number>, tel: string | null) => (tel ? ref.get(tel) ?? 1 : 1);

  /**
   * O cenário do auditor: a empresa avaliada com duas lojas, 200 cartões com 20 telefones (mais o número sem histórico, o vazio e
   * o nulo, e cartões da rede), 600 telefones que só têm histórico antigo, e uma segunda empresa com os MESMOS telefones.
   */
  const cenarioDoHistorico = async () => {
    const t = await empresa();
    const l1 = await loja(t);
    const l2 = await loja(t);
    const outra = await empresa();
    const l3 = await loja(outra);
    const tel = (g: string) => `'3198800' || lpad((${g})::text, 4, '0')`;
    // Histórico antigo (30 dias, concluído — fora do quadro): telefone g com g pedidos na loja 1, g % 3 na loja 2, 1 sem loja.
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, $2, 'proprio', 'entrega', 'concluido', 30, ${tel('g')}, now() - interval '30 days'
         from generate_series(1, 20) g, generate_series(1, 20) k where k <= g`,
      [t, l1],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, $2, 'proprio', 'entrega', 'concluido', 30, ${tel('g')}, now() - interval '30 days'
         from generate_series(1, 20) g, generate_series(1, 2) k where k <= g % 3`,
      [t, l2],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, null, 'ifood', 'entrega', 'concluido', 30, ${tel('g')}, now() - interval '30 days' from generate_series(1, 20) g`,
      [t],
    );
    // Cancelados antigos também contam (a regra nunca filtrou a situação).
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, $2, 'proprio', 'entrega', 'cancelado', 30, ${tel('1')}, now() - interval '20 days' from generate_series(1, 2)`,
      [t, l1],
    );
    // 600 telefones que nenhum cartão mostra: 5 pedidos antigos cada (3 na loja 1, 2 na loja 2).
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, case when k <= 3 then $2::uuid else $3::uuid end, 'proprio', 'entrega', 'concluido', 25,
              '31977' || lpad(h::text, 6, '0'), now() - interval '40 days'
         from generate_series(1, 600) h, generate_series(1, 5) k`,
      [t, l1, l2],
    );
    // A outra empresa com os mesmos 20 telefones (não pode contar).
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, $2, 'proprio', 'entrega', 'concluido', 30, ${tel('g')}, now() - interval '10 days'
         from generate_series(1, 20) g, generate_series(1, 7) k`,
      [outra, l3],
    );
    // Os 200 cartões abertos: 180 dos 20 telefones na loja 1, 9 da rede (sem loja), o número sem histórico, 5 vazios e 5 nulos.
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, $2, 'proprio', 'entrega', case when c % 2 = 0 then 'novo' else 'confirmado' end, 40,
              ${tel('(c % 20) + 1')}, now() - (c || ' minutes')::interval
         from generate_series(1, 180) c`,
      [t, l1],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, null, 'ifood', 'entrega', 'novo', 40, ${tel('c')}, now() - ((180 + c) || ' minutes')::interval
         from generate_series(1, 9) c`,
      [t],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       values ($1, $2, 'proprio', 'entrega', 'novo', 40, '31966600001', now() - interval '190 minutes')`,
      [t, l1],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, $2, 'proprio', 'retirada', 'novo', 40, case when c <= 5 then '' else null end,
              now() - ((190 + c) || ' minutes')::interval
         from generate_series(1, 10) c`,
      [t, l1],
    );
    return { t, l1 };
  };

  it('DES-R1-02 contagem: o histórico agrega só os telefones dos cartões — 621 → 21 grupos, na loja e na rede', async () => {
    const { t, l1 } = await cenarioDoHistorico();
    for (const atual of [l1, null]) {
      const { r: cartoes, lidas } = await medir(() => delivery.listar(t, atual));
      expect(cartoes).toHaveLength(200);
      const telefonesNosCartoes = new Set(cartoes.map((c: any) => c.clienteTelefone).filter((x: any) => !!x));
      expect(telefonesNosCartoes.size).toBe(21); // os 20 + o número sem histórico
      const historico = lidas.filter(ehHistorico);
      expect(historico).toHaveLength(1);
      // Antes: um grupo por telefone da empresa (os 21 + os 600 que nenhum cartão mostra).
      expect(historico[0].linhas).toBe(21);
    }
  });

  it('DES-R1-02 índice (mig 555): o histórico dos telefones dos cartões lê só as linhas deles, pelo índice parcial do telefone', async () => {
    // Sem o índice, qualquer plano percorre TODOS os pedidos da empresa (os ~3.450 do cenário — pela empresa, e a lista de telefones
    // vira filtro); com ele, só os ~440 dos 21 telefones dos cartões. A varredura sequencial fica desligada NA SESSÃO da medida para
    // a prova não depender do tamanho da tabela no banco dividido do CI: entre os índices, o do telefone é o que serve.
    const { t, l1 } = await cenarioDoHistorico();
    await q('analyze pedido_externo');
    for (const atual of [l1, null]) {
      const { lidas } = await medir(() => delivery.listar(t, atual));
      const [historico] = lidas.filter(ehHistorico);
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query('set local enable_seqscan = off');
        await c.query('set local max_parallel_workers_per_gather = 0');
        const r = await c.query(`explain (analyze, format json) ${historico.texto}`, historico.valores ?? []);
        await c.query('rollback');
        const plano = r.rows[0]['QUERY PLAN'];
        let tocadas = 0;
        const indices: string[] = [];
        const andar = (n: any) => {
          if (n['Relation Name'] === 'pedido_externo') {
            tocadas += (Number(n['Actual Rows'] ?? 0) + Number(n['Rows Removed by Filter'] ?? 0)
              + Number(n['Rows Removed by Index Recheck'] ?? 0)) * Number(n['Actual Loops'] ?? 1);
          }
          if (n['Index Name']) indices.push(String(n['Index Name']));
          for (const f of n.Plans ?? []) andar(f);
        };
        andar((typeof plano === 'string' ? JSON.parse(plano) : plano)[0].Plan);
        expect({ atual: !!atual, usa: indices.includes('idx_pedido_externo_telefone') }).toEqual({ atual: !!atual, usa: true });
        expect(tocadas).toBeLessThan(500);
      } finally {
        c.release();
      }
    }
  });

  it('DES-R1-02 equivalência: cada cartão mostra o total de sempre (loja, rede, sem histórico, vazio, nulo, outra empresa)', async () => {
    const { t, l1 } = await cenarioDoHistorico();
    for (const atual of [l1, null]) {
      const ref = await historicoInteiro(t, atual);
      const cartoes: any[] = await delivery.listar(t, atual);
      expect(cartoes.map((c) => c.clientePedidosCount)).toEqual(cartoes.map((c) => esperadoDoCartao(ref, c.clienteTelefone)));
      const doTel = (n: number) => cartoes.find((c) => c.clienteTelefone === `3198800${String(n).padStart(4, '0')}`);
      // Telefone 1 na loja 1: 1 antigo + 2 cancelados + 9 cartões = 12; na rede, mais 1 na loja 2, 1 antigo sem loja e 1 cartão
      // da rede = 15.
      // Telefone 5 na rede: 5 (loja 1) + 2 (loja 2) + 1 (sem loja) + 9 cartões + 1 cartão da rede = 18; na loja 1: 5 + 9 = 14.
      expect(doTel(1)?.clientePedidosCount).toBe(atual ? 1 + 2 + 9 : 1 + 2 + 1 + 1 + 9 + 1);
      expect(doTel(5)?.clientePedidosCount).toBe(atual ? 14 : 18);
      expect(cartoes.find((c) => c.clienteTelefone === '31966600001')?.clientePedidosCount).toBe(1);
      expect(cartoes.filter((c) => c.clienteTelefone === '').map((c) => c.clientePedidosCount)).toEqual([1, 1, 1, 1, 1]);
      expect(cartoes.filter((c) => c.clienteTelefone == null).map((c) => c.clientePedidosCount)).toEqual([1, 1, 1, 1, 1]);
    }
    // O hub de Retirada usa o mesmo número: os cartões de retirada sem telefone seguem com 1.
    const hub: any = await delivery.listarRetirada(t, l1);
    expect(hub.pedidos.map((p: any) => p.clientePedidosCount)).toEqual(Array(10).fill(1));
  });

  it('DES-R1-02 contagem: sem telefone nos cartões, nem consulta o histórico', async () => {
    const t = await empresa();
    const l = await loja(t);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone)
       values ($1, $2, 'proprio', 'entrega', 'novo', 10, null), ($1, $2, 'proprio', 'entrega', 'novo', 10, ''),
              ($1, $2, 'totem', 'retirada', 'novo', 10, null)`,
      [t, l],
    );
    // Histórico antigo de OUTROS telefones na mesma loja — antes, agregado à toa.
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, criado_em)
       select $1, $2, 'proprio', 'entrega', 'concluido', 10, '31955' || g, now() - interval '9 days' from generate_series(1, 50) g`,
      [t, l],
    );
    const { r: cartoes, lidas } = await medir(() => delivery.listar(t, l));
    expect(cartoes.map((c: any) => c.clientePedidosCount)).toEqual([1, 1, 1]);
    expect(lidas.filter(ehHistorico)).toHaveLength(0);
  });

  /** 200 pedidos abertos mistos (o primeiro cenário do auditor): a cada 9, uma retirada; 4 entregas com horário; todos cabem no limite. */
  const cenarioMisto = async () => {
    const t = await empresa();
    const l = await loja(t);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, cliente_telefone, agendamento, retirada_tipo,
                                   criado_em)
       select $1, $2, case when g % 9 = 0 then 'totem' else 'proprio' end,
              case when g % 9 = 0 then 'retirada' else 'entrega' end,
              case when g % 3 = 0 then 'confirmado' else 'novo' end, 20 + g,
              case when g % 4 = 0 then '3194400' || lpad((g % 7)::text, 4, '0') else null end,
              case when g % 50 = 1 then now() + interval '1 day' else null end,
              case when g % 50 = 1 then 'agendado' else null end,
              now() - (g || ' minutes')::interval
         from generate_series(1, 200) g`,
      [t, l],
    );
    return { t, l };
  };

  it('DES-R1-13 equivalência: com tudo dentro do limite, o hub e o painel mostram os mesmos pedidos, na mesma ordem', async () => {
    const { t, l } = await cenarioMisto();
    const todos: any[] = await delivery.listar(t, l);
    expect(todos).toHaveLength(200);
    // O hub antigo: os 200 e o filtro em memória.
    const hubAntigo = todos.filter((r) => r.tipo === 'retirada' || r.agendamento != null);
    expect(hubAntigo).toHaveLength(22 + 4);
    const hub: any = await delivery.listarRetirada(t, l);
    // A senha da venda (24/12/2026), a espera do cliente e a marca de quem não busca (mig 629) são acréscimos do hub, como a
    // chegada e o grupo do canal. Neste cenário ninguém espera nem deixou pedido: as duas vêm vazias. O aviso de "pronto para
    // retirar" (31/12/2026) também é acréscimo, e ninguém foi avisado.
    expect(hub.pedidos.every((p: any) => p.espera === null && p.naoBusca === null && p.avisoDoPronto === null)).toBe(true);
    expect(
      hub.pedidos.map(({ chegada, grupoCanal, codigoRetirada, retiradaTipo, senha, senhaPrefixo, espera, avisoDoPronto, naoBusca, ...resto }: any) => resto),
    ).toEqual(hubAntigo.map(({ retiradaTipo, ...resto }) => resto));
    // O painel antigo: os 200 e o filtro da retirada em memória (a entrega com horário continua no painel).
    const painelAntigo = todos.filter((r) => r.tipo !== 'retirada');
    expect(await delivery.listar(t, l, { excluirRetirada: true })).toEqual(painelAntigo);
  });

  it('DES-R1-13 contagem: o hub materializa só as retiradas e encomendas — 200 → 26 linhas para 26 cartões', async () => {
    const { t, l } = await cenarioMisto();
    const { r: hub, lidas } = await medir(() => delivery.listarRetirada(t, l));
    expect(hub.pedidos).toHaveLength(26);
    const selecao = lidas.filter(ehSelecaoDaLista);
    expect(selecao).toHaveLength(1);
    expect(selecao[0].linhas).toBe(hub.pedidos.length); // antes: 200 (as entregas iam para o lixo em memória)
  });

  it('DES-R1-13 defeito: 225 entregas mais novas NÃO escondem as 15 retiradas e as 2 encomendas abertas do hub', async () => {
    const t = await empresa();
    const l = await loja(t);
    const antigas = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, display_id, criado_em)
       select $1, $2, 'proprio', 'retirada', 'confirmado', 30, 'RET-' || g, now() - interval '5 hours' - (g || ' minutes')::interval
         from generate_series(1, 15) g
       returning id::text as id`,
      [t, l],
    );
    const encomendas = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, display_id, agendamento, retirada_tipo, criado_em)
       select $1, $2, 'proprio', 'entrega', 'confirmado', 50, 'ENC-' || g, now() + interval '1 day', 'encomenda',
              now() - interval '1 day' - (g || ' minutes')::interval
         from generate_series(1, 2) g
       returning id::text as id`,
      [t, l],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, display_id, criado_em)
       select $1, $2, 'proprio', 'entrega', 'novo', 20, 'DIA-' || g, now() - (g || ' minutes')::interval
         from generate_series(1, 225) g`,
      [t, l],
    );
    const hub: any = await delivery.listarRetirada(t, l);
    // Antes: [] — os 200 mais novos eram todos entregas comuns, e o filtro em memória não deixava nada.
    expect(hub.pedidos.map((p: any) => p.id)).toEqual([...antigas.map((x: any) => x.id), ...encomendas.map((x: any) => x.id)]);
    expect(hub.pedidos.map((p: any) => p.retiradaTipo)).toEqual([...Array(15).fill('retirada'), 'encomenda', 'encomenda']);
    // O hub na rede (sem loja escolhida) também.
    expect((await delivery.listarRetirada(t, null)).pedidos).toHaveLength(17);
  });

  it('DES-R1-13 defeito (o painel, ao contrário): 225 retiradas do totem NÃO escondem as 15 entregas abertas', async () => {
    const t = await empresa();
    const l = await loja(t);
    const entregas = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, display_id, agendamento, criado_em)
       select $1, $2, 'proprio', 'entrega', 'confirmado', 30, 'ENT-' || g,
              case when g = 15 then now() + interval '1 day' else null end,
              now() - interval '5 hours' - (g || ' minutes')::interval
         from generate_series(1, 15) g
       returning id::text as id`,
      [t, l],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, display_id, criado_em)
       select $1, $2, 'totem', 'retirada', 'novo', 20, 'B' || g, now() - (g || ' minutes')::interval
         from generate_series(1, 225) g`,
      [t, l],
    );
    const painel: any[] = await delivery.listar(t, l, { excluirRetirada: true });
    // Antes: [] — os 200 mais novos eram todos retiradas do totem, tiradas em memória. A encomenda de ENTREGA segue no painel.
    expect(painel.map((p) => p.id)).toEqual(entregas.map((x: any) => x.id));
  });

  // O PEDIDO PELO NÚMERO (pedido do dono, 24/12/2026: o cliente chega com o nº do app e o papel e o KDS mostram a senha): cada
  // pedido do hub traz a senha da venda dele, lida da comanda numa consulta só para a lista inteira e só da própria empresa.
  it('a senha da venda: cada retirada traz a senha e a letra da comanda dela; sem venda, nada; a venda de outra empresa não vaza', async () => {
    const t = await empresa();
    const l = await loja(t);
    const outra = await empresa();
    const lo = await loja(outra);
    const venda = async (tenant: string, unidade: string, senha: number, letra: string) =>
      (
        await q(
          `insert into comanda (tenant_id, unidade_id, status, total, senha, senha_prefixo)
           values ($1, $2, 'aberta', 30, $3, $4) returning id::text as id`,
          [tenant, unidade, senha, letra],
        )
      )[0].id as string;
    const minha = await venda(t, l, 43, 'D');
    const daOutra = await venda(outra, lo, 7, 'D');
    const pedido = async (comandaId: string | null, display: string, minutos: number) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, display_id, comanda_id, criado_em)
           values ($1, $2, 'anotaai', 'retirada', 'confirmado', 30, $3, $4, now() - ($5 || ' minutes')::interval)
           returning id::text as id`,
          [t, l, display, comandaId, String(minutos)],
        )
      )[0].id as string;
    const comSenha = await pedido(minha, '321', 1);
    const semVenda = await pedido(null, '322', 2);
    const vendaAlheia = await pedido(daOutra, '323', 3);
    const { r: hub, lidas } = await medir(() => delivery.listarRetirada(t, l));
    const porId = new Map<string, any>(hub.pedidos.map((p: any) => [p.id, p]));
    expect([porId.get(comSenha)?.senha, porId.get(comSenha)?.senhaPrefixo]).toEqual([43, 'D']);
    expect([porId.get(semVenda)?.senha, porId.get(semVenda)?.senhaPrefixo]).toEqual([null, null]);
    expect([porId.get(vendaAlheia)?.senha, porId.get(vendaAlheia)?.senhaPrefixo]).toEqual([null, null]);
    // Uma consulta só à comanda para a lista inteira (nunca uma por cartão).
    expect(lidas.filter((c) => /from\s+comanda\b/i.test(c.texto) && c.texto.includes('senha_prefixo'))).toHaveLength(1);
  });
});
