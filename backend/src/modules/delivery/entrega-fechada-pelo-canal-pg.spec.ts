import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO } from '../../common/data';
import { repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ClienteService } from '../cliente/cliente.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { DeliveryService } from './delivery.service';
import { falhasDeEnvio } from './pedido-envio';
import { pendenciasDoTurno } from './pendencias-turno';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ENTREGA QUE O APLICATIVO DÁ POR TERMINADA ANTES DE A LOJA RECEBER (ERR-2110, 30/12/2026), pelo caminho inteiro: Postgres e o
// serviço de verdade. O iFood, a Anota AI, a 99 e o Cardápio Web diziam "concluído" com o dinheiro ainda na mão do entregador, e o
// Regem concluía junto: a equipe achava o pedido finalizado, ninguém conferia a forma, e o caixa de entregas não esperava aquele valor.
//
// O que vale aqui: a entrega da loja com valor a receber vira "entregue" e espera o "Finalizar", que põe a forma e o valor no caixa
// UMA vez; o que não tem o que conferir conclui sozinho, como antes; com a loja sem sinal, o aviso espera; e o canal que já terminou
// não ouve "entregue" de novo. Só os efeitos para fora são trocados (o canal, a baixa do estoque). Uma empresa por teste.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('entrega-fechada-pelo-canal-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

type Loja = { t: string; u: string };
type Opcoes = {
  tipo?: string;
  status?: string;
  total?: number;
  pago?: boolean;
  forma?: string;
  pagamentos?: any[] | null;
  /** O desconto da loja que cobriu tudo (com `total: 0`, o pedido sai de graça). */
  desconto?: number;
  raw?: unknown;
  /** Sem venda: a loja nunca aceitou este pedido no Regem. */
  semVenda?: boolean;
  unidade?: string | null;
};

const PELO_ENTREGADOR_DO_IFOOD = { delivery: { deliveredBy: 'IFOOD' } };
const PELO_ENTREGADOR_DA_99 = { delivery_type: 1 };

descrever('o aplicativo dá a entrega por terminada e a loja ainda não recebeu (Postgres real)', () => {
  let pool: Pool;
  let db: any;
  let delivery: DeliveryService;
  const antes = process.env.EDGE_MODE;
  const empresas: string[] = [];
  /** As comandas que tiveram o estoque baixado, as vendas desfeitas e o que foi dito a cada canal. */
  const baixas: string[] = [];
  const desfeitas: string[] = [];
  const ditoAoCanal: string[] = [];
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows as any[];

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // a NUVEM, que é quem ouve os canais
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    // A tabela das batidas do servidor é só da nuvem, e o banco do CI é o da loja: a spec a cria.
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e; // em paralelo, quem perde a corrida do "create" ouve "já existe" (ERR-128)
    });
    const auditoria = new AuditoriaService(db);
    const producao = new ProducaoPedidoService(db, auditoria, { emit: () => true } as any);
    const vendas = {
      baixarEstoqueExterno: async (_t: string, comandaId: string) => void baixas.push(comandaId),
      estornarVendaExterna: async (_t: string, _a: any, _n: string, comandaId: string) => (desfeitas.push(comandaId), {}),
    };
    const dizer = (canal: string, acao: string) => (ditoAoCanal.push(`${canal} ${acao}`), true);
    const integracaoDoTenant = async () => ({ id: 'integração de teste' });
    // Os opcionais do construtor, na ordem: cardapioWeb, ifood, food99, anotaai, gogemAviso, auditoria.
    delivery = new (DeliveryService as any)(
      db,
      vendas,
      producao,
      { estornarPedido: async () => undefined },
      { estornarPedido: async () => undefined },
      { emit: () => true },
      { flashPedidos: () => undefined },
      { statusBack: async (_t: string, _id: string, acao: string) => dizer('cardapio_web', acao) },
      undefined,
      { integracaoDoTenant, entregue: async () => dizer('99food', 'delivered') },
      { integracaoDoTenant, finalizar: async () => dizer('anotaai', 'finalizar') },
      undefined,
      auditoria,
    );
    (delivery as any).dispararWebhook = async () => undefined;
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    if (empresas.length) {
      for (const tabela of ['audit_log', 'pedido_envio', 'pedido_externo_pagamento', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'comanda', 'caixa_sessao', 'edge_status', 'equipamento', 'cliente', 'unidade'])
        await pool.query(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  const loja = async (nome: string): Promise<Loja> => {
    const [{ id: t }] = await q(`insert into empresa (nome) values ($1) returning id::text as id`, [`teste fim pelo canal · ${nome}`]);
    empresas.push(t);
    return { t, u: await filial(t, 'Loja 1') };
  };
  const filial = async (t: string, nome: string): Promise<string> =>
    (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id::text as id`, [t, nome]))[0].id;
  /** O caixa de entregas da loja: aberto agora ou, com `haDias`, fechado há tantos dias. */
  const caixaDeEntregas = async (l: Loja, haDias?: number) =>
    (
      await q(
        `insert into caixa_sessao (tenant_id, unidade_id, status, origem, aberta_em, fechada_em)
         values ($1, $2, $3, 'delivery', now() - make_interval(days => $4), case when $4 > 0 then now() - make_interval(days => $4) + interval '6 hours' end)
         returning id::text as id`,
        [l.t, l.u, haDias ? 'fechada' : 'aberta', haDias ?? 0],
      )
    )[0].id as string;

  let numero = 100;
  const pedido = async (l: Loja, canal: string, o: Opcoes = {}) => {
    const total = o.total ?? 60;
    const forma = o.forma ?? 'Dinheiro';
    const unidade = o.unidade === undefined ? l.u : o.unidade;
    let comanda: string | null = null;
    if (!o.semVenda) {
      comanda = (await q(`insert into comanda (tenant_id, unidade_id, status, total, forma) values ($1,$2,'fechada',$3,'a_receber') returning id::text as id`, [l.t, unidade, total]))[0].id;
      await q(
        `insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, categoria, forma, comanda_id, data) values ($1,$2,'entrada',$3,'venda','a_receber',$4,$5)`,
        [l.t, unidade, total, comanda, hojeISO()],
      );
    }
    const externalId = randomUUID();
    const status = o.status ?? 'despachado';
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, pago, status_pagamento, confirmado_em, total, desconto,
                                   forma_pagamento, pagamentos, numero, cliente_nome, comanda_id, itens, raw)
       values ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11,$12::jsonb,$13,'Cliente de teste',$14,'[]'::jsonb,$15::jsonb)
       returning id::text as id`,
      [
        l.t, unidade, canal, externalId, o.tipo ?? 'entrega', status, o.pago ?? false, o.pago ? 'aprovado' : 'na_entrega', total, o.desconto ?? 0, forma,
        JSON.stringify(o.pagamentos === undefined ? [{ rotulo: forma, valor: total, prepago: false }] : o.pagamentos), numero++, comanda, JSON.stringify(o.raw ?? {}),
      ],
    );
    return { id: id as string, comanda: comanda as string, externalId, canal };
  };
  type Pedido = Awaited<ReturnType<typeof pedido>>;

  const concluidoPeloCanal = (l: Loja, x: Pedido) => delivery.refletirStatusExterno(l.t, x.canal, x.externalId, 'concluido');
  const ler = async (id: string) =>
    (
      await q(
        `select status, coalesce(pago, false) as pago, entregue_em is not null as entregue, concluido_em is not null as concluido, caixa_sessao_id::text as caixa, forma_pagamento as forma
           from pedido_externo where id = $1`,
        [id],
      )
    )[0];
  const entradas = (comanda: string) =>
    q(`select sessao_id::text as s, forma, valor::float8 as v from lancamento_caixa where comanda_id = $1 order by valor desc, forma`, [comanda]);
  /** A venda como nasceu: a receber, fora de qualquer caixa. */
  const INTACTA = (v = 60) => [{ s: null, forma: 'a_receber', v }];
  const envios = (id: string) => q(`select destino, acao, resultado, motivo from pedido_envio where pedido_id = $1 order by criado_em, id`, [id]);
  /** O envio ao canal sai em segundo plano (`void`): espera o registro dele. */
  const envioDoFim = async (id: string, acao: string) => {
    for (let i = 0; i < 100; i++) {
      const e = (await envios(id)).find((x) => x.acao === acao);
      if (e) return e;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`o envio "${acao}" não foi registrado`);
  };
  const ESPERA = { status: 'entregue', pago: false, entregue: true, concluido: false, caixa: null };

  // ── A entrega da loja com valor a receber ────────────────────────────────────────────────────────────

  it.each([
    ['ifood', 'Dinheiro', { delivery: { deliveredBy: 'MERCHANT' } }],
    ['ifood', 'Vale-refeição', {}], // o pedido antigo, sem dizer quem entrega: é da loja
    ['anotaai', 'Cartão de crédito', {}],
    ['99food', 'Dinheiro', { delivery_type: 2 }],
    ['cardapio_web', 'Pix na entrega', {}],
  ])('%s, %s na entrega: vira "entregue" e espera a conferência; o "Finalizar" põe a forma e o valor no caixa uma vez', async (canal, forma, raw) => {
    const l = await loja(`${canal} ${forma}`);
    const caixa = await caixaDeEntregas(l);
    const x = await pedido(l, canal, { forma, raw });
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toEqual({ ...ESPERA, forma });
    // Nada de dinheiro nem de estoque antes de a loja conferir.
    expect(await entradas(x.comanda)).toEqual(INTACTA());
    expect(baixas).not.toContain(x.comanda);
    // O fechamento do turno cobra este pedido.
    expect((await pendenciasDoTurno(db, l.t, l.u, 'delivery')).itens.map((p) => [p.id, p.status, p.aReceber])).toEqual([[x.id, 'entregue', true]]);
    // O canal repete o aviso (a Anota AI, a cada consulta): nada muda.
    expect(await concluidoPeloCanal(l, x)).toBe('ignorado');
    expect(await ler(x.id)).toEqual({ ...ESPERA, forma });
    expect((await envios(x.id)).map((e) => [e.destino, e.acao, e.resultado])).toEqual([[canal, 'fim_pelo_canal', 'nao_enviado']]);

    await delivery.finalizar(l.t, null as any, x.id, { forma: 'dinheiro' });
    expect(await ler(x.id)).toEqual({ status: 'concluido', pago: true, entregue: true, concluido: true, caixa, forma: 'dinheiro' });
    expect(await entradas(x.comanda)).toEqual([{ s: caixa, forma: 'dinheiro', v: 60 }]);
    expect(baixas.filter((c) => c === x.comanda)).toHaveLength(1);
    // E o aviso que ainda chega depois não mexe em nada.
    expect(await concluidoPeloCanal(l, x)).toBe('ignorado');
    expect(await entradas(x.comanda)).toEqual([{ s: caixa, forma: 'dinheiro', v: 60 }]);
  });

  it('só a parte que falta: o pago antes no aplicativo fica de fora do que a loja confere', async () => {
    const l = await loja('duas formas');
    const caixa = await caixaDeEntregas(l);
    const x = await pedido(l, 'ifood', {
      total: 100,
      pagamentos: [
        { rotulo: 'Pix', valor: 60, prepago: true },
        { rotulo: 'Dinheiro', valor: 40, prepago: false },
      ],
    });
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject(ESPERA);
    await delivery.finalizar(l.t, null as any, x.id, { forma: 'dinheiro' });
    expect(await entradas(x.comanda)).toEqual([
      { s: null, forma: 'online', v: 60 },
      { s: caixa, forma: 'dinheiro', v: 40 },
    ]);
  });

  it.each(['confirmado', 'pronto'])('o pedido ainda "%s" no Regem: vira "entregue", e o cartão sai da cozinha', async (status) => {
    const l = await loja(`ainda ${status}`);
    await caixaDeEntregas(l);
    const x = await pedido(l, 'ifood', { status });
    const [{ id: cartao }] = await q(
      `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, origem, status) values ($1,$2,$3,'kds','delivery','preparo') returning id`,
      [l.t, l.u, x.comanda],
    );
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject(ESPERA);
    expect(await q(`select status from producao_pedido where id = $1`, [cartao])).toEqual([{ status: 'entregue' }]);
  });

  it('o caixa de entregas fechado há poucos dias também conta: a loja o usa, só não o abriu ainda hoje', async () => {
    const l = await loja('caixa de ontem');
    await caixaDeEntregas(l, 3);
    const x = await pedido(l, 'anotaai');
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject(ESPERA);
  });

  it('o cancelamento que o canal manda depois ainda desfaz a venda', async () => {
    const l = await loja('cancelado depois');
    await caixaDeEntregas(l);
    const x = await pedido(l, 'ifood');
    await concluidoPeloCanal(l, x);
    expect(await delivery.refletirStatusExterno(l.t, 'ifood', x.externalId, 'cancelado')).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject({ status: 'cancelado', pago: false });
    expect(desfeitas).toContain(x.comanda);
  });

  it('a equipe finalizou entre a leitura e a gravação: o aviso do canal não desfaz', async () => {
    const l = await loja('corrida');
    const caixa = await caixaDeEntregas(l);
    const x = await pedido(l, 'ifood');
    const real = (delivery as any).db;
    let primeira = true;
    (delivery as any).db = new Proxy(real, {
      get(alvo: any, k: string | symbol) {
        const v = alvo[k];
        if (k !== 'update' || !primeira) return typeof v === 'function' ? v.bind(alvo) : v;
        primeira = false;
        return (tabela: any) => ({
          set: (patch: any) => ({
            where: (cond: any) => ({
              returning: async () => {
                await q(`update pedido_externo set status = 'concluido', pago = true, concluido_em = now(), caixa_sessao_id = $2 where id = $1`, [x.id, caixa]);
                return alvo.update(tabela).set(patch).where(cond).returning();
              },
            }),
          }),
        });
      },
    });
    try {
      expect(await concluidoPeloCanal(l, x)).toBe('ignorado');
    } finally {
      (delivery as any).db = real;
    }
    expect(await ler(x.id)).toMatchObject({ status: 'concluido', pago: true, caixa });
    expect(await envios(x.id)).toEqual([]);
  });

  // ── O que continua concluindo sozinho ───────────────────────────────────────────────────────────────

  it.each<[string, string, Opcoes]>([
    ['já pago no aplicativo', 'ifood', { pago: true, forma: 'Pago online' }],
    ['de graça: o desconto cobriu tudo', 'anotaai', { total: 0, desconto: 60, pagamentos: [] }],
    ['levado pelo entregador do iFood', 'ifood', { raw: PELO_ENTREGADOR_DO_IFOOD }],
    ['levado pelo entregador da 99', '99food', { raw: PELO_ENTREGADOR_DA_99 }],
  ])('%s: conclui, e nada entra no caixa de entregas', async (_nome, canal, o) => {
    const l = await loja(_nome);
    const caixa = await caixaDeEntregas(l);
    const x = await pedido(l, canal, o);
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject({ status: 'concluido', concluido: true, caixa: null });
    expect(baixas).toContain(x.comanda);
    expect(await q(`select 1 from lancamento_caixa where sessao_id = $1`, [caixa])).toEqual([]);
    expect(await envios(x.id)).toEqual([]);
  });

  it('o pedido que a loja nunca aceitou no Regem não tem venda a conferir: conclui', async () => {
    const l = await loja('sem venda');
    await caixaDeEntregas(l);
    const x = await pedido(l, 'anotaai', { semVenda: true, status: 'confirmado' });
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject({ status: 'concluido' });
  });

  it('a loja que não usa o caixa de entregas conclui, e o dinheiro não vai para o caixa da outra loja', async () => {
    const l = await loja('sem caixa de entregas');
    const daOutra = await caixaDeEntregas({ t: l.t, u: await filial(l.t, 'Loja 2') });
    await caixaDeEntregas(l, 45); // usou uma vez, há mais de um mês
    const x = await pedido(l, 'ifood');
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject({ status: 'concluido', pago: false, caixa: null });
    expect(await entradas(x.comanda)).toEqual(INTACTA());
    expect(await q(`select 1 from lancamento_caixa where sessao_id = $1`, [daOutra])).toEqual([]);
  });

  it('a retirada a pagar segue "pronta" para o balcão cobrar, como antes', async () => {
    const l = await loja('retirada');
    await caixaDeEntregas(l);
    const x = await pedido(l, 'anotaai', { tipo: 'retirada', status: 'confirmado' });
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject({ status: 'pronto', pago: false, concluido: false });
  });

  // ── Quem lê a situação sabe que o pedido já chegou ──────────────────────────────────────────────────

  it('o QR do cupom do entregador, lido depois: o pedido já saiu, e não "ainda não está pronto"', async () => {
    const l = await loja('QR do cupom');
    await caixaDeEntregas(l);
    const x = await pedido(l, 'ifood');
    const qr = randomUUID();
    await q(`update pedido_externo set despacho_token = $2 where id = $1`, [x.id, qr]);
    await concluidoPeloCanal(l, x);
    expect(await delivery.despachoInfo(qr)).toMatchObject({ status: 'entregue', jaDespachado: true, cancelado: false });
    expect(await delivery.despachoConfirmar(qr, { entregadorNome: 'Entregador de teste' })).toEqual({ ok: true, status: 'entregue', jaFeito: true });
    expect(await ler(x.id)).toMatchObject(ESPERA);
  });

  it('o cliente, no cardápio: não pede o cancelamento nem a mudança do que já chegou', async () => {
    const l = await loja('cliente');
    await caixaDeEntregas(l);
    const [dele] = await q(`insert into cliente (tenant_id, nome) values ($1, 'Cliente de teste') returning id::text as id`, [l.t]);
    const chamados: string[] = [];
    const cliente = new ClienteService(db, { abrir: async (_t: string, _u: string, c: any) => (chamados.push(c.tipo), {}) } as any, {} as any);
    (cliente as any).clienteDoToken = async () => ({ id: dele.id, tenantId: l.t, nome: 'Cliente de teste', telefone: null });
    const x = await pedido(l, 'anotaai', { status: 'confirmado' });
    await q(`update pedido_externo set cliente_id = $2 where id = $1`, [x.id, dele.id]);
    await cliente.solicitarCancelamento('cardápio', 'sessão', x.id);
    await cliente.solicitarAlteracao('cardápio', 'sessão', x.id, { alvo: 'endereco' });
    expect(chamados).toEqual(['cancelamento', 'mudanca']);
    await concluidoPeloCanal(l, x);
    await expect(cliente.solicitarCancelamento('cardápio', 'sessão', x.id)).rejects.toThrow('Este pedido não pode mais ser cancelado.');
    await expect(cliente.solicitarAlteracao('cardápio', 'sessão', x.id, { alvo: 'endereco' })).rejects.toThrow('Este pedido já foi finalizado.');
    expect(chamados).toHaveLength(2);
  });

  // ── A loja com servidor ─────────────────────────────────────────────────────────────────────────────

  /** O servidor da loja que bateu há `min` minutos; `falhando`: bate, mas o sincronismo não passa. */
  const servidor = async (l: Loja, min: number, o: { unidade?: string | null; falhando?: boolean; ativo?: boolean } = {}) => {
    const unidade = o.unidade === undefined ? l.u : o.unidade;
    const [{ id }] = await q(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1,$2,'servidor_local','Servidor de teste',$3,$4) returning id::text as id`,
      [l.t, unidade, randomUUID(), o.ativo ?? true],
    );
    await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em, saude) values ($1,$2,$3, now() - make_interval(mins => $4), $5::jsonb)`, [
      id,
      l.t,
      unidade,
      min,
      JSON.stringify(o.falhando ? { syncFalhandoDesde: new Date(Date.now() - 60_000).toISOString() } : {}),
    ]);
  };

  it.each<[string, number, { falhando?: boolean }]>([
    ['o servidor não bate há 10 minutos', 10, {}],
    ['o servidor bate, mas o sincronismo falha', 0, { falhando: true }],
  ])('%s: o aviso espera — a loja pode já ter finalizado —, e entra quando o sinal volta', async (_nome, min, o) => {
    const l = await loja(_nome);
    await caixaDeEntregas(l);
    await servidor(l, min, o);
    const x = await pedido(l, 'ifood');
    expect(await concluidoPeloCanal(l, x)).toBe('adiado');
    expect(await ler(x.id)).toMatchObject({ status: 'despachado', entregue: false });
    // O que já espera a conferência não fica preso no canal: responde "já feito".
    const jaEntregue = await pedido(l, 'ifood', { status: 'entregue' });
    expect(await concluidoPeloCanal(l, jaEntregue)).toBe('ignorado');
    await q(`update edge_status set recebido_em = now(), saude = '{}'::jsonb where tenant_id = $1`, [l.t]);
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject(ESPERA);
  });

  it('não segura por servidor que não é da loja, que ela deixou de usar ou que foi desativado', async () => {
    const l = await loja('servidores que não contam');
    await caixaDeEntregas(l);
    await servidor(l, 10, { unidade: await filial(l.t, 'Loja 2') });
    await servidor(l, 8 * 24 * 60);
    await servidor(l, 10, { ativo: false });
    const x = await pedido(l, 'ifood');
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject(ESPERA);
  });

  it('o eco: a loja finalizou, a nuvem já disse à Anota AI, e o "finalizado" dela volta antes de a loja sincronizar', async () => {
    const l = await loja('eco');
    await caixaDeEntregas(l);
    await servidor(l, 0);
    const disse = (id: string, resultado: string, haMinutos: number) =>
      q(
        `insert into pedido_envio (tenant_id, unidade_id, pedido_id, destino, acao, resultado, servidor, criado_em)
         values ($1,$2,$3,'anotaai','finalizar',$4,'nuvem', now() - make_interval(mins => $5))`,
        [l.t, l.u, id, resultado, haMinutos],
      );
    const eco = await pedido(l, 'anotaai');
    await disse(eco.id, 'enviado', 2);
    expect(await concluidoPeloCanal(l, eco)).toBe('ignorado');
    expect(await ler(eco.id)).toMatchObject({ status: 'despachado', entregue: false });
    // O envio que falhou não é eco: quem terminou lá foi outra pessoa.
    const outro = await pedido(l, 'anotaai');
    await disse(outro.id, 'falhou', 2);
    expect(await concluidoPeloCanal(l, outro)).toBe('aplicado');
    expect(await ler(outro.id)).toMatchObject(ESPERA);
  });

  it('não conseguiu perguntar: não conclui por isso — o aviso fica sem confirmação, e o canal repete', async () => {
    const l = await loja('banco fora');
    await caixaDeEntregas(l);
    const x = await pedido(l, 'ifood');
    const falha = jest.spyOn(db, 'execute').mockRejectedValueOnce(new Error('conexão perdida'));
    try {
      await expect(concluidoPeloCanal(l, x)).rejects.toThrow('conexão perdida');
    } finally {
      falha.mockRestore();
    }
    expect(await ler(x.id)).toMatchObject({ status: 'despachado', pago: false });
    expect(await concluidoPeloCanal(l, x)).toBe('aplicado');
  });

  // ── O que se diz ao canal depois ────────────────────────────────────────────────────────────────────

  it.each([
    ['anotaai', 'finalizar'],
    ['99food', 'delivered'],
    ['cardapio_web', 'delivered'],
  ])('%s: quem já terminou não ouve "%s" de novo quando a loja finaliza, e o Painel não acusa envio que falhou', async (canal, acao) => {
    const l = await loja(`fim ${canal}`);
    await caixaDeEntregas(l);
    const pelaLoja = await pedido(l, canal);
    const peloCanal = await pedido(l, canal);
    ditoAoCanal.length = 0;
    await concluidoPeloCanal(l, peloCanal);
    await delivery.finalizar(l.t, null as any, peloCanal.id, { forma: 'dinheiro' });
    expect(await envioDoFim(peloCanal.id, acao)).toEqual({ destino: canal, acao, resultado: 'enviado', motivo: 'o aplicativo já tinha dado a entrega por terminada' });
    expect(ditoAoCanal).toEqual([]);
    expect((await falhasDeEnvio(db, l.t, l.u)).total).toBe(0);
    // O pedido que a LOJA terminou primeiro segue avisando o canal.
    await delivery.finalizar(l.t, null as any, pelaLoja.id, { forma: 'dinheiro' });
    await envioDoFim(pelaLoja.id, acao);
    expect(ditoAoCanal).toEqual([`${canal} ${acao}`]);
  });
});
