import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { assinarConversa } from '../../common/conversa-do-robo';
import { QUER_CANCELAR } from '../../common/cancelamento-pelo-cliente';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { CashbackService } from '../cashback/cashback.service';
import { DeliveryService } from '../delivery/delivery.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { horaDaTrava, linhaDaTravaDoPagamento, textoDaTravaVencida, textoDoPedidoLiberado } from '../pedido-trava/pedido-trava';
import { PedidoTravaService, pedidoSemTravaSql } from '../pedido-trava/pedido-trava.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { CardapioService } from './cardapio.service';
import { RoboPedidoService } from './robo-pedido.service';
import { AdicionalPixService } from './adicional-pix.service';
import { ComprovanteDoClienteService, INSISTENCIA_DO_COMPROVANTE_MS } from './comprovante-do-cliente.service';
import { DevolucaoPixService } from './devolucao-pix.service';
import { alertasDoAdicionalPix } from './adicional-pix-alertas';
import { EstornoPixService } from './estorno-pix.service';
import { pixDosPedidos } from './pix-do-pedido';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ROBÔ PÕE ITEM NO PEDIDO JÁ PAGO NO PIX (mig 373), de ponta a ponta contra Postgres (TEST_PG_URL), como NUVEM: a venda,
// a cozinha, o caixa e as vias de verdade (a MESMA alteração da equipe); o gateway e o WhatsApp de mentira. O que se prova:
// com o ajuste desligado o pago vai para a equipe; ligado, a conferência traz o Pix da diferença; o "Mandar o Pix" manda o
// aviso e o código e liga o alerta "segure o pedido"; o pagamento põe o item — e o total do pedido, a venda e o lançamento
// do caixa sobem juntos, com o adicional como pagamento já feito; o Pix que vence fecha; o pago que não entra (vencido, o
// pedido saiu, a loja recusou) volta sozinho; o cancelamento depois devolve os DOIS Pix; uma vez só com duas réplicas.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('adicional-pix-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
// As do robô, do estorno e do adicional são só da nuvem: o banco do CI é o de uma loja (ERR-273).
const DA_NUVEM = [
  '342_robo_pausa_e_config.sql',
  '344_robo_carrinho.sql',
  '345_robo_carrinho_conducao.sql',
  '349_lembrete_do_carrinho.sql',
  '352_conferir_entrega.sql',
  '361_robo_carrinho_repetido.sql',
  '363_robo_mudanca_do_pedido.sql',
  '431_robo_carrinho_confirmacao.sql', // a confirmação do cliente (`confirmado_versao`), que o `select()` do carrinho lê
  '372_pedido_estorno.sql',
  '373_pedido_adicional_pix.sql',
  '524_estorno_protocolo_e_diferenca.sql',
];
const SENHA = 'senha-do-robo-de-teste';
const umCelular = () => `55219${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

descrever('o robô põe item no pedido já pago no Pix (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const auditoria = { registrar: async () => undefined } as any;
  const eventosEmitidos: { n: string; p: any }[] = [];
  const eventos = {
    emit: (n: string, p: any) => {
      eventosEmitidos.push({ n, p });
      return true;
    },
  } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const cashback = new CashbackService(db);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new (DeliveryService as any)(
    db, vendas, producao, cashback, beneficio(), eventos, { flashPedidos: () => undefined },
    undefined, undefined, undefined, undefined, undefined, auditoria,
  ) as DeliveryService;
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), cashback, eventos, {} as any);
  // O GATEWAY de mentira (as quatro chamadas que o Pix do adicional faz).
  const gw = {
    criados: [] as any[],
    pagos: new Set<string>(),
    cancelados: [] as string[],
    estornos: [] as string[],
    falharEstorno: false,
    // A família do FIN-R3-04: o estorno que o gateway deixa EM PROCESSAMENTO e o desfecho que ele diz ao conferir.
    emProcessamento: false,
    desfecho: 'processando' as 'feito' | 'processando' | 'negado',
    conferidos: [] as string[],
    // Rodada 4: quanto o gateway diz que voltou (no estorno direto e no desfecho) e o que acontece ENQUANTO ele responde.
    devolvidoNoEstorno: null as number | null,
    devolvidoNoDesfecho: null as number | null,
    duranteOEstorno: null as ((id: string) => Promise<void>) | null,
    // Rodada 5: a consulta "já foi devolvido?" (FIN-R5-04) e a leitura só do valor (FIN-R4-04).
    jaFeito: null as { feito: boolean; devolvido: number | null } | Error | null,
    valoresLidos: [] as ({ informa: boolean; devolvido: number | null } | Error)[],
    leiturasDoValor: 0,
    // Rodada 6: a consulta do Pix que FALHA (o gateway fora do ar — FIN-R6-01) e cada consulta feita; os pedidos de estorno (até os que falham).
    consultaFalha: new Set<string>(),
    consultas: [] as string[],
    pedidosDeEstorno: 0,
  };
  (cardapio as any).cobrarPixAvulso = async (_t: string, a: any) => {
    gw.criados.push(a);
    return { provider: 'mercadopago', id: `pix-${a.referencia}`, copiaECola: `00020126PIX${String(a.valor).replace('.', '')}CODIGO` };
  };
  (cardapio as any).situacaoDoPixAvulso = async (_t: string, _p: string, id: string) => {
    gw.consultas.push(id);
    if (gw.consultaFalha.has(id)) throw new Error('PagBank status 503');
    return gw.pagos.has(id) ? 'pago' : 'aguardando';
  };
  (cardapio as any).cancelarPixAvulso = async (_t: string, _p: string, id: string) => void gw.cancelados.push(id);
  (cardapio as any).reembolsarPagamentoTotal = async (_t: string, _p: string, id: string) => {
    gw.pedidosDeEstorno++;
    if (gw.falharEstorno) throw new Error('Mercado Pago refund 400: saldo insuficiente');
    gw.estornos.push(id);
    if (gw.duranteOEstorno) await gw.duranteOEstorno(id);
    return gw.emProcessamento
      ? { id: `est-${id}`, status: 'processing', situacao: 'processando' }
      : { id: `est-${id}`, status: 'approved', situacao: 'feito', devolvido: gw.devolvidoNoEstorno };
  };
  (cardapio as any).conferirEstorno = async (_t: string, _p: string, _id: string, protocolo: string) => {
    gw.conferidos.push(protocolo);
    return { situacao: gw.desfecho, devolvido: gw.devolvidoNoDesfecho };
  };
  (cardapio as any).estornoJaFeito = async () => {
    if (gw.jaFeito instanceof Error) throw gw.jaFeito;
    return gw.jaFeito ?? { feito: false, devolvido: null };
  };
  (cardapio as any).valorDevolvido = async () => {
    gw.leiturasDoValor++;
    const r = gw.valoresLidos.length > 1 ? gw.valoresLidos.shift() : gw.valoresLidos[0];
    if (r instanceof Error) throw r;
    return r ?? { informa: false, devolvido: null };
  };
  const enviados: { para: string; texto: string; opcoes?: string[] }[] = [];
  const whats = { enviar: async (_t: string, para: string, texto: string) => void enviados.push({ para, texto }) } as any;
  const oficial = {
    enviarTexto: async (_t: string, para: string, texto: string) => void enviados.push({ para, texto }),
    enviarOpcoes: async (_t: string, para: string, texto: string, ops: any[]) => void enviados.push({ para, texto, opcoes: ops.map((o) => o.titulo) }),
  } as any;
  const atendimento = { abrirPeloRobo: async () => undefined } as any;
  const adicional = new AdicionalPixService(db, cardapio, delivery, whats, oficial, eventos);
  const robo = new RoboPedidoService(db, cardapio, whats, oficial, delivery, atendimento, adicional);
  const empresas: string[] = [];
  const antes = { segredo: process.env.BOT_RESOLVER_SECRET, edge: process.env.EDGE_MODE };

  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        // A 344 com a `robo_carrinho` pronta não roda: o índice e o `alter` travariam a tabela duas vezes (ERR-539).
        if (!(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });

  beforeAll(async () => {
    process.env.BOT_RESOLVER_SECRET = SENHA;
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    for (const m of DA_NUVEM) await aplicar(m);
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await repetirNaCorridaDeCatalogo(() => pool.query(`alter table edge_heartbeat add column if not exists versao text`));
    const tem = async (t: string) => (await q(`select to_regclass(current_schema() || '.' || $1) is not null as ok`, [t]))[0].ok;
    if (!(await tem('edge_comando'))) {
      await aplicar('124_edge_release_comando.sql');
      await aplicar('269_impressora_status_codepage_comando_destino.sql');
    }
    if (!(await tem('pedido_alteracao'))) await aplicar('362_pedido_alteracao.sql');
    await aplicar('364_pedido_alteracao_aviso_do_endereco.sql');
    // A 557 (só nuvem): o estorno do cancelamento espera a devolução parcial aberta do pedido (EP-7) — depois da 362 (ERR-273).
    await aplicar('557_pedido_devolucao_pix.sql');
  });
  beforeEach(() => {
    enviados.length = 0;
    eventosEmitidos.length = 0;
    gw.criados.length = 0;
    gw.cancelados.length = 0;
    gw.estornos.length = 0;
    gw.falharEstorno = false;
    gw.emProcessamento = false;
    gw.desfecho = 'processando';
    gw.devolvidoNoEstorno = null;
    gw.devolvidoNoDesfecho = null;
    gw.duranteOEstorno = null;
    gw.jaFeito = null;
    gw.valoresLidos = [];
    gw.leiturasDoValor = 0;
    gw.consultaFalha.clear();
    gw.consultas.length = 0;
    gw.pedidosDeEstorno = 0;
    gw.conferidos.length = 0;
  });
  afterAll(async () => {
    if (antes.segredo === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = antes.segredo;
    if (antes.edge !== undefined) process.env.EDGE_MODE = antes.edge;
    if (empresas.length) {
      for (const t of ['pedido_adicional_pix', 'pedido_estorno', 'atendimento_chamado', 'robo_carrinho', 'robo_config', 'pedido_alteracao', 'pedido_envio',
        'pedido_notificacao', 'impressao_job', 'producao_pedido', 'cashback_movimento', 'cashback_saldo', 'cashback_plano', 'pedido_externo',
        'lancamento_caixa', 'comanda', 'cliente_endereco', 'cliente', 'cardapio_senha_seq', 'cardapio_bairro', 'cardapio_config', 'produto',
        'categoria_produto', 'equipamento', 'edge_heartbeat', 'edge_comando', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // A loja de teste: X-Bacon (R$ 32) e Suco (R$ 7) vão para a cozinha; a Batata custa R$ 14 e está em PROMOÇÃO por R$ 12.
  async function loja(o: { cobra?: boolean } = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste Pix do adicional') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Gerente','gerente') returning id`, [t]))[0].id as string;
    const gestor = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Ana de teste',$2) returning id`, [t, funcao]))[0].id as string;
    const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Lanches') returning id`, [t]))[0].id as string;
    const instancia = `inst-${randomUUID().slice(0, 8)}`;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, aberto, modo, tipo_delivery, tipo_retirada, area_modo, pagamentos,
         evolution_instancia, tempo_entrega_min, provedor)
       values ($1,$2,$3,true,true,'retirada',true,true,'bairro','["pix","entrega"]'::jsonb,$4,40,'cloud')`,
      [t, u, `tk-${randomUUID()}`, instancia],
    );
    const prod = async (codigo: string, nome: string, preco: number, promo: number | null = null) =>
      (await q(
        `insert into produto (tenant_id, codigo, nome, categoria_id, preco_venda, preco_promocional, vai_para_producao, controla_estoque, disponivel_cardapio)
         values ($1,$2,$3,$4,$5,$6,true,false,true) returning id`,
        [t, codigo, nome, categoria, preco.toFixed(2), promo],
      ))[0].id as string;
    const xbacon = await prod('XB1', 'X-Bacon de teste', 32);
    const suco = await prod('SC1', 'Suco de teste', 7);
    const batata = await prod('BT1', 'Batata de teste', 14, 12);
    await q(
      `insert into equipamento (tenant_id, unidade_id, nome, tipo, token, faz_producao, faz_cupom, padrao, conexao, host)
       values ($1,$2,'Cozinha de teste','impressora',$3,true,false,true,'rede','10.0.0.21')`,
      [t, u, randomBytes(12).toString('hex')],
    );
    if (o.cobra !== false) await q(`insert into robo_config (tenant_id, cobra_adicional_pix) values ($1, true)`, [t]);
    const celular = umCelular();
    const ctx = () => robo.contexto(SENHA, assinarConversa(t, celular)!, instancia);
    const doCliente = () => enviados.filter((e) => e.para === celular).map((e) => e.texto);
    return { t, u, gestor, xbacon, suco, batata, celular, ctx, doCliente };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  /** O pedido nº 57 do cardápio, PAGO no Pix pelo Mercado Pago (R$ 45: X-Bacon + Suco + R$ 6 de entrega), aceito. */
  async function pedidoPagoNoPix(l: Loja) {
    const itens = [
      { produtoId: l.xbacon, descricao: 'X-Bacon de teste', quantidade: 1, precoUnitario: 32, opcaoIds: [] },
      { produtoId: l.suco, descricao: 'Suco de teste', quantidade: 1, precoUnitario: 7, opcaoIds: [] },
    ];
    const ped: any = await delivery.ingest(
      l.t,
      l.u,
      'cardapio',
      {
        cliente: 'Marina de teste',
        clienteTelefone: l.celular.slice(2),
        displayId: '57',
        tipo: 'entrega',
        endereco: 'Rua das Flores, 120, Centro',
        formaPagamento: 'pix',
        total: 45,
        itens,
        valorBruto: 39,
        valorPagoCliente: 45,
      } as any,
      { clientRef: randomUUID(), taxaEntrega: 6, repetidoConferido: true } as any,
    );
    await q(
      `update pedido_externo set pago = true, status_pagamento = 'aprovado', gateway_provider = 'mercadopago', gateway_payment_id = $2,
              endereco_rua = 'Rua das Flores', endereco_numero = '120', endereco_bairro = 'Centro'
        where id = $1`,
      [ped.id, `pay-${randomUUID().slice(0, 8)}`],
    );
    const r: any = await delivery.aceitar(l.t, l.gestor, ped.id);
    return { id: ped.id as string, comandaId: r.comandaId as string };
  }

  /** Até o "Mandar o Pix": o robô põe a Batata no pedido pago e o Regem manda o Pix. Devolve a linha do Pix. */
  async function ateOPix(l: Loja) {
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
    const r: any = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r.ok).toBe(true);
    // O Pix que o robô gerou (o que tem o código) — no teste da V84 a loja tem outros 35 esperando.
    const [pix] = await q(`select * from pedido_adicional_pix where tenant_id = $1 and copia_cola is not null order by criado_em desc limit 1`, [l.t]);
    return { c, pix };
  }
  // 25/12/2026: o cliente trocou o dinheiro pelo Pix, pagou e mandou o comprovante segundos antes da confirmação — ouviu que o pedido
  // estava "para pagar na entrega" e virou um caso Imediato. O comprovante é o do Pix da mudança: consulta na hora e, sem confirmar, avisa.
  it('o comprovante do Pix da mudança: esperando, avisa sem caso; de novo depois de 2 min, a equipe; confirmado, o próprio Pix avisa', async () => {
    const l = await loja();
    await pedidoPagoNoPix(l);
    const { pix } = await ateOPix(l);
    const casos: any[] = [];
    const respostas: string[] = [];
    const comprovante = new ComprovanteDoClienteService(
      db,
      cardapio,
      { responderDoRegem: async (p: any) => (respostas.push(p.texto), { ok: true, enviado: true }) } as any,
      { abrirPeloRobo: async (_t: string, _u: any, d: any) => (casos.push(d), { ok: true, id: 'c1', posicao: 1 }) } as any,
      undefined,
      adicional,
    );
    const [{ token }] = await q(`select token from cardapio_config where tenant_id = $1`, [l.t]);
    const foto = { tenantId: l.t, cardapioToken: token, phoneNumberId: 'PID', de: l.celular, nome: 'Marina', tipo: 'image', texto: '' };
    const agora = new Date();
    // A foto SEM legenda: com o Pix da mudança esperando, é o comprovante dele (consultou o provedor, que ainda não confirmou).
    expect(await comprovante.decidir(foto, [], agora)).toBe('respondido');
    expect(gw.consultas).toContain(pix.gateway_payment_id);
    expect(respostas[0]).toContain('O Pix de *R$ 12,00* do pedido nº 57 ainda está sendo confirmado por aqui');
    expect(casos).toEqual([]);
    // De novo, depois de 2 minutos, e ainda sem confirmar: a equipe.
    const depois = new Date(agora.getTime() + INSISTENCIA_DO_COMPROVANTE_MS + 1_000);
    expect(await comprovante.decidir(foto, [], depois)).toBe('respondido');
    expect(casos).toHaveLength(1);
    expect(casos[0].resumo.motivo).toContain('o Pix da mudança do pedido nº 57 não confirmou');
    // Confirmou na consulta do comprovante: o item entra e quem avisa é o próprio Pix (o comprovante não fala por cima).
    gw.pagos.add(pix.gateway_payment_id);
    const antesDeEnviar = enviados.length;
    expect(await comprovante.decidir(foto, [], new Date(depois.getTime() + 90_000))).toBe('respondido');
    expect((await pixDe(pix.id)).situacao).toBe('aplicado');
    expect(respostas).toHaveLength(2);
    expect(enviados.length).toBeGreaterThan(antesDeEnviar);
    expect(casos).toHaveLength(1);
  });

  // …e o do pedido para pagar na entrega que passou a Pix e já confirmou: "pago", nunca "está marcado para pagar na entrega".
  it('o comprovante depois que o Pix da troca de pagamento confirmou: a resposta é a de pago, sem caso', async () => {
    const l = await loja();
    const p = await pedidoPagoNoPix(l);
    await q(`update pedido_externo set pago = false, status_pagamento = 'na_entrega', gateway_payment_id = null, gateway_provider = null where id = $1`, [p.id]);
    await q(
      `insert into pedido_adicional_pix (id, tenant_id, unidade_id, pedido_id, telefone, descricao, mudanca, valor, situacao, expira_em, pago_em)
       values (gen_random_uuid(), $1, $2, $3, $4, 'pagar no Pix', '{}'::jsonb, 45, 'aplicado', now() + interval '5 minutes', now() - interval '1 minute')`,
      [l.t, l.u, p.id, l.celular],
    );
    const casos: any[] = [];
    const respostas: string[] = [];
    const comprovante = new ComprovanteDoClienteService(
      db,
      cardapio,
      { responderDoRegem: async (x: any) => (respostas.push(x.texto), { ok: true, enviado: true }) } as any,
      { abrirPeloRobo: async (_t: string, _u: any, d: any) => (casos.push(d), { ok: true, id: 'c1' }) } as any,
      undefined,
      adicional,
    );
    const [{ token }] = await q(`select token from cardapio_config where tenant_id = $1`, [l.t]);
    const foto = { tenantId: l.t, cardapioToken: token, phoneNumberId: 'PID', de: l.celular, nome: 'Marina', tipo: 'image', texto: 'segue o comprovante do pix' };
    expect(await comprovante.decidir(foto, [], new Date())).toBe('respondido');
    expect(respostas[0]).toContain('✅ *Pix de R$ 45,00 confirmado*, Marina!');
    expect(casos).toEqual([]);
  });

  const pixDe = async (id: string) => (await q(`select * from pedido_adicional_pix where id = $1`, [id]))[0];
  const totais = async (p: { id: string; comandaId: string }) => {
    const [pe] = await q(`select total::float8 as total, valor_pago_cliente::float8 as pago, pagamentos from pedido_externo where id = $1`, [p.id]);
    const [cm] = await q(`select total::float8 as total from comanda where id = $1`, [p.comandaId]);
    const lanc = await q(`select valor::float8 as valor, forma from lancamento_caixa where comanda_id = $1 and tipo = 'entrada' and categoria = 'venda'`, [p.comandaId]);
    return { pedido: pe.total, pagoPeloCliente: pe.pago, pagamentos: pe.pagamentos, venda: cm.total, caixa: lanc };
  };

  it('ajuste desligado: o pedido pago vai para a equipe, como antes', async () => {
    const l = await loja({ cobra: false });
    await pedidoPagoNoPix(l);
    const r: any = await robo.mexerNosItens(await l.ctx(), { acao: 'pedido_por', produto: 'batata' });
    expect(r).toMatchObject({ ok: false, motivo: 'pago', chamaEquipe: true });
    expect(enviados).toHaveLength(0);
  });

  // ERR-1537 (pedido nº 84, 06/12/2026): pago no Pix, "O atendente devolve no Pix" ligado e o servidor da loja na 1.30.17 (a
  // devolução pede a 1.30.18). O ver_pedido dizia só "tirar é com a equipe", sem o motivo, e a IA inventou um: "já está em produção".
  it('pago no Pix, a devolução ligada e o servidor da loja antigo: o ver_pedido diz o motivo de tirar ser com a equipe — o mesmo da gravação', async () => {
    // O robô como em produção: o Pix do item novo E a devolução (sem o serviço da devolução, a base nem é lida).
    const comDevolucao = new RoboPedidoService(db, cardapio, whats, oficial, delivery, atendimento, adicional, undefined, new DevolucaoPixService(db, cardapio as any, whats, oficial));
    const l = await loja();
    await q(`update robo_config set devolve_item_pix = true where tenant_id = $1`, [l.t]);
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.17')`, [l.t, l.u]);
    await pedidoPagoNoPix(l);
    const c = await l.ctx();
    const motivo = 'A devolução do pedido nº 57 é feita pela equipe da loja.';
    const v: any = ((await comDevolucao.ver(c)) as any).pedidoFeito;
    expect(v).toMatchObject({ podeMudar: true, soPor: true, motivoTirar: 'loja_sem_versao' });
    expect(v.comoMudar).toMatch(/dá só para PÔR item/);
    expect(v.comoMudar).toContain(`"${motivo}"`);
    expect(v.comoMudar).not.toMatch(/produ[çc][ãa]o/i);
    // A gravação recusa com o MESMO motivo, e nada sai para o cliente.
    expect(await comDevolucao.mexerNosItens(c, { acao: 'pedido_tirar', linha: 2 })).toMatchObject({ ok: false, motivo: 'loja_sem_versao', mensagem: motivo, chamaEquipe: true });
    expect(l.doCliente()).toEqual([]);
    // O servidor atualizado (1.30.18): tirar vai pela devolução, sem o "só pôr".
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.18')`, [l.t, l.u]);
    const v2: any = ((await comDevolucao.ver(c)) as any).pedidoFeito;
    expect(v2).toMatchObject({ podeMudar: true });
    expect(v2.soPor).toBeUndefined();
    expect(v2.comoMudar).toContain('TIRAR item');
  });

  it('pôr item: a conferência com o Pix, o código, o alerta "segure o pedido" e, pago, o item entra — pedido, venda e caixa com o total novo', async () => {
    const l = await loja();
    const p = await pedidoPagoNoPix(l);
    const c = await l.ctx();
    expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeMudar: true, soPor: true, total: 'R$ 45,00' });
    // Tirar item de pedido pago continua com a equipe (devolver parte).
    expect(await robo.mexerNosItens(c, { acao: 'pedido_tirar', linha: 2 })).toMatchObject({ ok: false, motivo: 'pago', chamaEquipe: true });

    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
    expect(r).toMatchObject({ ok: true, feito: 'conferência da mudança (com o Pix da diferença) enviada', proximo: { campo: 'confirmar_mudanca' } });
    expect(enviados[0]).toEqual({
      para: l.celular,
      texto: [
        'Mudança no pedido nº 57',
        '➕ 1 Batata de teste — R$ 12,00',
        'Total: R$ 45,00 → R$ 57,00',
        '',
        'Este pedido já foi pago no Pix. Para pôr o item, eu te mando um Pix de R$ 12,00.',
        'Ele vale 10 minutos: se não for pago a tempo, o código expira e o pedido pode sair sem o item.',
        '',
        'Mando o Pix? 👇',
      ].join('\n'),
      opcoes: ['Mandar o Pix', 'Deixar como estava'],
    });

    // "Mandar o Pix": o Pix da diferença (R$ 12 — o preço da promoção que o cliente conferiu), pelo gateway do pedido.
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: true });
    expect(r.feito).toMatch(/^Pix de R\$\s?12,00 do item novo enviado/);
    expect(gw.criados).toHaveLength(1);
    expect(gw.criados[0]).toMatchObject({ valor: 12, preferido: 'mercadopago', descricao: 'Pedido #57 · item novo' });
    expect(gw.criados[0].idempotencia).toMatch(/^adicional-[0-9a-f-]{36}$/);
    expect(l.doCliente().slice(1)).toEqual([
      [
        'Aqui está o Pix de R$ 12,00 para pôr 1x Batata de teste no pedido nº 57 👇',
        'Vale por 10 minutos. Assim que o pagamento cair, o item entra no pedido e eu te aviso aqui.',
        'Se não for pago a tempo, o código expira e o pedido pode sair sem o item.',
      ].join('\n'),
      '00020126PIX12CODIGO', // o código SOZINHO, para copiar com um toque
    ]);
    // O alerta da Central (fora da fila), com o evento para as telas relerem.
    const alertas = await alertasDoAdicionalPix(db, l.t, l.u);
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({
      numero: '57',
      situacao: 'aguardando',
      texto: 'Pedido #57: o robô está pondo 1x Batata de teste (R$ 12,00) e espera o Pix do cliente. Segure o pedido: não libere até a conclusão.',
    });
    expect(eventosEmitidos.some((e) => e.n === 'atendimento.mudou' && e.p.motivo === 'adicional_pix')).toBe(true);
    // Nada mudou ainda no pedido; repetir o "Mandar o Pix" não gera outro; outra mudança espera este Pix.
    expect(await totais(p)).toMatchObject({ pedido: 45, venda: 39 });
    expect(await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' })).toMatchObject({ ok: true, jaFeita: true });
    expect(gw.criados).toHaveLength(1);
    expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'suco' })).toMatchObject({ ok: false, motivo: 'pix_aberto' });

    // A rotina antes do pagamento: nada entra.
    let v = await adicional.volta();
    expect(v.aplicados).toBe(0);
    const [pix] = await q(`select * from pedido_adicional_pix where tenant_id = $1`, [l.t]);
    expect(pix).toMatchObject({ situacao: 'aguardando', valor: '12.00', gateway_provider: 'mercadopago' });

    // O cliente paga: a rotina põe o item pela MESMA alteração da equipe, com a diferença como pagamento já feito.
    enviados.length = 0;
    gw.pagos.add(pix.gateway_payment_id);
    v = await adicional.volta();
    expect(v.aplicados).toBe(1);
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'aplicado' });
    const t = await totais(p);
    expect(t).toMatchObject({ pedido: 57, pagoPeloCliente: 57, venda: 51 });
    // O caixa: o lançamento da venda (o "online" do pedido pago) acompanha o total novo — o faturamento soma 57.
    expect(t.caixa).toEqual([{ valor: 51, forma: expect.any(String) }]);
    const [alt] = await q(`select * from pedido_alteracao where pedido_id = $1`, [p.id]);
    expect(alt).toMatchObject({ origem: 'robo', situacao: 'aplicada', id: pix.id });
    expect(alt.pedido).toMatchObject({ pagoNaHora: 12 });
    expect(alt.depois).toMatchObject({ total: 57, aReceber: 0 });
    expect((await q(`select count(*)::int as n from impressao_job where comanda_id = $1 and conteudo like '%ALTERADO%'`, [p.comandaId]))[0].n).toBeGreaterThan(0);
    expect(l.doCliente()).toEqual(['✅ Pagamento recebido! 1x Batata de teste entrou no pedido nº 57.\nTotal: R$ 57,00.']);
    expect(await alertasDoAdicionalPix(db, l.t, l.u)).toEqual([]);
    // A rotina de novo: nada muda duas vezes.
    await adicional.volta();
    expect(await q(`select count(*)::int as n from pedido_alteracao where pedido_id = $1`, [p.id])).toEqual([{ n: 1 }]);
    expect(l.doCliente()).toHaveLength(1);

    // O pedido cancelado depois: os DOIS Pix voltam — o do pedido (R$ 45, mig 372) e o do item novo (R$ 12).
    await q(`update pedido_externo set status = 'cancelado', cancelado_em = now() where id = $1`, [p.id]);
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornado', estorno_id: `est-${pix.gateway_payment_id}` });
    // Só a empresa deste teste: no CI os arquivos dividem o banco — sem o escopo, os 20 do lote podem ser de outra spec e o pedido
    // que outra apaga no meio derruba a gravação (V72/V84).
    await new EstornoPixService(db, cardapio as any).enfileirar(l.t);
    expect((await q(`select valor from pedido_estorno where pedido_id = $1`, [p.id]))[0]).toEqual({ valor: '45.00' });
  });

  it('C9 (RE-2): a retirada paga no Pix vira entrega pelo Pix só da taxa — pago, o tipo, o endereço, a taxa e o KDS mudam numa gravação', async () => {
    const l = await loja();
    await q(`insert into cardapio_bairro (tenant_id, unidade_id, nome, taxa) values ($1,$2,'Jardim América',8)`, [l.t, l.u]);
    const itens = [
      { produtoId: l.xbacon, descricao: 'X-Bacon de teste', quantidade: 1, precoUnitario: 32, opcaoIds: [] },
      { produtoId: l.suco, descricao: 'Suco de teste', quantidade: 1, precoUnitario: 7, opcaoIds: [] },
    ];
    const ped: any = await delivery.ingest(
      l.t,
      l.u,
      'cardapio',
      { cliente: 'Marina de teste', clienteTelefone: l.celular.slice(2), displayId: '57', tipo: 'retirada', formaPagamento: 'pix', total: 39, itens, valorBruto: 39, valorPagoCliente: 39 } as any,
      { clientRef: randomUUID(), taxaEntrega: 0, repetidoConferido: true } as any,
    );
    await q(
      `update pedido_externo set pago = true, status_pagamento = 'aprovado', gateway_provider = 'mercadopago', gateway_payment_id = $2 where id = $1`,
      [ped.id, `pay-${randomUUID().slice(0, 8)}`],
    );
    const p = { id: ped.id as string, comandaId: ((await delivery.aceitar(l.t, l.gestor, ped.id)) as any).comandaId as string };
    const origens = async () =>
      (await q(`select distinct origem from producao_pedido where comanda_id = $1 and status <> 'cancelado' order by 1`, [p.comandaId])).map((x: any) => x.origem);
    expect(await origens()).toEqual(['balcao']);
    const c = await l.ctx();

    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_virar_entrega' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'endereco_da_mudanca' } });
    r = await robo.definirEntrega(c, { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América', referencia: 'portão azul' });
    expect(r).toMatchObject({ ok: true, feito: 'conferência da mudança (com o Pix da diferença) enviada', proximo: { campo: 'confirmar_mudanca' } });
    const conferencia = enviados[enviados.length - 1];
    expect(conferencia.opcoes).toEqual(['Mandar o Pix', 'Deixar como estava']);
    expect(conferencia.texto).toContain('🏪 Retirada → 🛵 Entrega\n📍 Rua Ipê, 45 · Jardim América (portão azul)\nEntrega: + R$ 8,00\nTotal: R$ 39,00 → R$ 47,00');
    expect(conferencia.texto).toContain('Para virar entrega, eu te mando um Pix da taxa de R$ 8,00.');

    // "Mandar o Pix": o Pix só da taxa, pelo gateway do pedido; o pedido ainda é de retirada.
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r.feito).toMatch(/^Pix de R\$\s?8,00 da taxa de entrega enviado/);
    expect(gw.criados[gw.criados.length - 1]).toMatchObject({ valor: 8, preferido: 'mercadopago', descricao: 'Pedido #57 · taxa de entrega' });
    expect(l.doCliente()).toContain(
      [
        'Aqui está o Pix de R$ 8,00 da entrega do pedido nº 57 👇',
        'Vale por 10 minutos. Assim que o pagamento cair, o pedido vira entrega e eu te aviso aqui.',
        'Se não for pago a tempo, o código expira e o pedido continua para retirar.',
      ].join('\n'),
    );
    const [pix] = await q(`select * from pedido_adicional_pix where tenant_id = $1`, [l.t]);
    expect(pix).toMatchObject({ situacao: 'aguardando', valor: '8.00', descricao: 'entrega na Rua Ipê, 45' });
    expect((await alertasDoAdicionalPix(db, l.t, l.u))[0].texto).toContain('a retirada vai virar entrega na Rua Ipê, 45 e o robô espera o Pix da taxa (R$ 8,00)');
    expect((await q(`select tipo from pedido_externo where id = $1`, [p.id]))[0].tipo).toBe('retirada');

    // O cliente paga: a rotina muda o pedido pela MESMA alteração (o tipo, o endereço, a taxa paga na hora) e o KDS.
    enviados.length = 0;
    gw.pagos.add(pix.gateway_payment_id);
    expect((await adicional.volta()).aplicados).toBe(1);
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'aplicado' });
    expect(
      (await q(`select tipo, taxa_entrega::float8 as taxa, total::float8 as total, endereco_rua, endereco_referencia from pedido_externo where id = $1`, [p.id]))[0],
    ).toEqual({ tipo: 'entrega', taxa: 8, total: 47, endereco_rua: 'Rua Ipê', endereco_referencia: 'portão azul' });
    const [alt] = await q(`select * from pedido_alteracao where pedido_id = $1`, [p.id]);
    expect(alt).toMatchObject({ origem: 'robo', situacao: 'aplicada', id: pix.id, pedido: { tipo: 'entrega', pagoNaHora: 8 } });
    expect(alt.mudanca).toMatchObject({ tipo: { de: 'retirada', para: 'entrega' }, taxa: { de: 0, para: 8 } });
    expect(alt.depois).toMatchObject({ total: 47, aReceber: 0 });
    expect(await origens()).toEqual(['delivery']);
    expect(l.doCliente()).toEqual(['✅ Pagamento recebido! O pedido nº 57 agora é entrega na Rua Ipê, 45.\nTotal: R$ 47,00.']);
  });

  it('o Pix que vence sem pagamento: cancela no gateway, avisa e o pedido segue como estava; pago depois de vencido, volta', async () => {
    const l = await loja();
    const p = await pedidoPagoNoPix(l);
    const { pix } = await ateOPix(l);
    enviados.length = 0;
    await q(`update pedido_adicional_pix set expira_em = now() - interval '1 minute' where id = $1`, [pix.id]);
    const v = await adicional.volta();
    expect(v.vencidos).toBe(1);
    expect(gw.cancelados).toEqual([pix.gateway_payment_id]);
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'expirado' });
    expect(l.doCliente()).toEqual([
      'O Pix para pôr 1x Batata de teste no pedido nº 57 expirou sem pagamento, e o pedido segue como estava. Se ainda quiser o item, é só me dizer.',
    ]);
    expect(await alertasDoAdicionalPix(db, l.t, l.u)).toEqual([]);
    expect(await totais(p)).toMatchObject({ pedido: 45, venda: 39 });

    // Pagou depois de vencido (o cancelamento falhou, ou a Rede): não entra — volta sozinho, e o cliente sabe.
    enviados.length = 0;
    gw.pagos.add(pix.gateway_payment_id);
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornado' });
    expect(gw.estornos).toEqual([pix.gateway_payment_id]);
    expect(l.doCliente()[0]).toMatch(/^Recebi o Pix de R\$ 12,00, mas não deu para pôr 1x Batata de teste no pedido nº 57/);
    expect(l.doCliente()[0]).toMatch(/devolvido automaticamente para a mesma conta, pela instituição financeira/);
    expect(await totais(p)).toMatchObject({ pedido: 45, venda: 39 });
  });

  it('pago, mas o pedido já saiu: o item não entra e o Pix volta; a 3ª falha do estorno vira caso URGENTE', async () => {
    const l = await loja();
    const p = await pedidoPagoNoPix(l);
    const { pix } = await ateOPix(l);
    await q(`update pedido_externo set status = 'despachado' where id = $1`, [p.id]);
    enviados.length = 0;
    gw.pagos.add(pix.gateway_payment_id);
    gw.falharEstorno = true;
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornar', tentativas: 1 });
    expect(l.doCliente()[0]).toMatch(/^Recebi o Pix de R\$ 12,00, mas não deu para pôr/);
    expect(await totais(p)).toMatchObject({ pedido: 45, venda: 39 });
    await adicional.volta();
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'falhou', tentativas: 3 });
    const [caso] = await q(`select prioridade, mensagem from atendimento_chamado where pedido_id = $1`, [p.id]);
    expect(caso.prioridade).toBe('urgente');
    expect(caso.mensagem).toMatch(/^O estorno do Pix do item novo do pedido #57 \(1x Batata de teste, R\$ 12,00\) não saiu: devolva o valor ao cliente pelo app do Mercado Pago\./);
    expect(eventosEmitidos.some((e) => e.n === 'atendimento.novo')).toBe(true);
  });

  // A família do FIN-R3-04 (rodada 3 do Financeiro): o estorno do Pix do item novo que o gateway deixa EM PROCESSAMENTO (a Rede
  // 360) virava "estornado". Agora guarda o protocolo, confere a cada 30 min e, sem desfecho em 3 dias, vira caso URGENTE.
  // ── rodada 4 da auditoria do Financeiro (29/11/2026) ──────────────────────────────────────────────────────────────────
  /** Um adicional pago num pedido que já saiu: o estorno dele está na fila (`estornar`). */
  async function adicionalParaEstornar() {
    const l = await loja();
    const p = await pedidoPagoNoPix(l);
    const { pix } = await ateOPix(l);
    await q(`update pedido_externo set status = 'despachado' where id = $1`, [p.id]);
    await q(`update pedido_adicional_pix set situacao = 'estornar', atualizado_em = now() - interval '1 minute' where id = $1`, [pix.id]);
    return { p, pix };
  }
  const casosNormais = (pedidoId: string) => q(`select mensagem from atendimento_chamado where pedido_id = $1 and prioridade = 'normal'`, [pedidoId]);

  it('a VENDA cancelada de um pedido já concluído devolve também o Pix do item novo (02/01/2027); a que vale, não', async () => {
    for (const situacao of ['cancelada', 'fechada']) {
      const { p, pix } = await adicionalParaEstornar();
      await q(`update pedido_adicional_pix set situacao = 'aplicado', aplicado_em = now() where id = $1`, [pix.id]);
      await q(`update pedido_externo set status = 'concluido' where id = $1`, [p.id]);
      await q(`update comanda set status = $2 where id = (select comanda_id from pedido_externo where id = $1)`, [p.id, situacao]);
      await adicional.volta();
      expect((await pixDe(pix.id)).situacao).toBe(situacao === 'cancelada' ? 'estornado' : 'aplicado');
    }
  });

  // ── rodada 5 da auditoria do Financeiro (30/11/2026) ──
  it('FIN-R5-04: na última falha do adicional, a consulta mostra o Pix já devolvido — estornado com o valor, sem caso', async () => {
    const { p, pix } = await adicionalParaEstornar();
    gw.pagos.add(pix.gateway_payment_id);
    gw.falharEstorno = true;
    gw.jaFeito = { feito: true, devolvido: 12 };
    for (let i = 0; i < 3; i++) await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornado', devolvido: '12.00' });
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1 and prioridade = 'urgente'`, [p.id])).toHaveLength(0);
  });

  it('FIN-R4-04 (rodada 5): o adicional sem o valor lido (fora do ar) é lido de novo, só a leitura — e a diferença vira caso', async () => {
    const { p, pix } = await adicionalParaEstornar();
    gw.valoresLidos = [new Error('Mercado Pago status 503'), { informa: true, devolvido: 11.4 }];
    await adicional.volta(); // o estorno sai sem o valor
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornado', devolvido: null });
    const atrasar = () => q(`update pedido_adicional_pix set atualizado_em = now() - interval '6 minutes' where id = $1`, [pix.id]);
    await atrasar();
    await adicional.volta(); // a leitura falha
    expect(await pixDe(pix.id)).toMatchObject({ devolvido: null });
    await atrasar();
    await adicional.volta(); // a leitura volta: 11,40 de 12 → o caso
    expect(await pixDe(pix.id)).toMatchObject({ devolvido: '11.40' });
    expect(await casosNormais(p.id)).toHaveLength(1);
    expect(gw.estornos.filter((x) => x === pix.gateway_payment_id)).toHaveLength(1); // o estorno não se repetiu
  });

  it('FIN-R4-06 (rodada 5): o protocolo do adicional de antes da 524 (sem protocolo_em) não vence na 1ª conferência — o marco fica gravado', async () => {
    const { p, pix } = await adicionalParaEstornar();
    gw.emProcessamento = true;
    await adicional.volta();
    await q(`update pedido_adicional_pix set protocolo_em = null, criado_em = now() - interval '5 days', atualizado_em = now() - interval '31 minutes' where id = $1`, [pix.id]);
    await adicional.volta();
    const x = await pixDe(pix.id);
    expect(x).toMatchObject({ situacao: 'estornar' });
    expect(x.protocolo_em).not.toBeNull();
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1 and prioridade = 'urgente'`, [p.id])).toHaveLength(0);
  });

  it('FIN-R4-04: o adicional que volta MENOS que o pago avisa a diferença (no estorno direto e no protocolo); o integral não; um caso só', async () => {
    for (const momento of ['direto', 'protocolo'] as const)
      for (const devolvido of [11.4, 12]) {
        const { p, pix } = await adicionalParaEstornar();
        if (momento === 'direto') gw.devolvidoNoEstorno = devolvido;
        else {
          gw.emProcessamento = true;
          await adicional.volta(); // o protocolo
          gw.emProcessamento = false;
          gw.desfecho = 'feito';
          gw.devolvidoNoDesfecho = devolvido;
          await q(`update pedido_adicional_pix set atualizado_em = now() - interval '31 minutes' where id = $1`, [pix.id]);
        }
        await adicional.volta();
        expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornado', devolvido: devolvido.toFixed(2) });
        const casos = await casosNormais(p.id);
        if (devolvido < 12) {
          expect(casos).toHaveLength(1);
          expect(casos[0].mensagem).toMatch(
            /^O estorno do Pix do item novo do pedido #57 \(1x Batata de teste\) saiu, mas o Mercado Pago devolveu R\$\s?11,40 dos R\$\s?12,00 pagos: a diferença de R\$\s?0,60/,
          );
        } else expect(casos).toHaveLength(0);
        await adicional.volta();
        expect(await casosNormais(p.id)).toHaveLength(devolvido < 12 ? 1 : 0);
        gw.devolvidoNoEstorno = null;
        gw.devolvidoNoDesfecho = null;
        gw.desfecho = 'processando';
      }
  });

  it('FIN-R4-06: o adicional pago há 5 dias com o protocolo recebido AGORA espera o desfecho; o protocolo de 4 dias vira caso', async () => {
    const { p, pix } = await adicionalParaEstornar();
    await q(`update pedido_adicional_pix set criado_em = now() - interval '5 days' where id = $1`, [pix.id]);
    gw.emProcessamento = true;
    await adicional.volta();
    await q(`update pedido_adicional_pix set atualizado_em = now() - interval '31 minutes' where id = $1`, [pix.id]);
    await adicional.volta(); // a 1ª conferência: ainda em processamento
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornar', estorno_id: `est-${pix.gateway_payment_id}` });
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1 and prioridade = 'urgente'`, [p.id])).toHaveLength(0);
    await q(`update pedido_adicional_pix set protocolo_em = now() - interval '4 days', atualizado_em = now() - interval '31 minutes' where id = $1`, [pix.id]);
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'falhou' });
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1 and prioridade = 'urgente'`, [p.id])).toHaveLength(1);
  });

  it('FIN-R2-20 (rodada 4): no lote, a vez do 2º adicional vence enquanto o gateway responde pelo 1º e outra réplica o estorna — esta NÃO pede de novo nem conta', async () => {
    const a = await adicionalParaEstornar();
    // O 2º Pix de adicional na fila (outra cobrança do mesmo pedido).
    const [b] = await q(
      `insert into pedido_adicional_pix
       select (jsonb_populate_record(null::pedido_adicional_pix, to_jsonb(x) || jsonb_build_object('id', gen_random_uuid(), 'gateway_payment_id', 'pix-b-' || x.id, 'copia_cola', null))).*
         from pedido_adicional_pix x where x.id = $1
       returning id, gateway_payment_id`,
      [a.pix.id],
    );
    const outra = new AdicionalPixService(db, cardapio, delivery, whats, oficial, eventos);
    gw.duranteOEstorno = async (id) => {
      gw.duranteOEstorno = null; // o gancho vale uma vez: a chamada da outra réplica lá dentro já não o vê
      const oOutro = id === a.pix.gateway_payment_id ? b.id : a.pix.id;
      await q(`update pedido_adicional_pix set atualizado_em = now() - interval '6 minutes' where id = $1`, [oOutro]);
      await outra.volta();
    };
    const r = await adicional.volta();
    for (const pg of [a.pix.gateway_payment_id, b.gateway_payment_id]) expect(gw.estornos.filter((x) => x === pg)).toHaveLength(1);
    expect(r.estornados).toBe(1); // só o que ESTA volta estornou de verdade
    expect(await pixDe(a.pix.id)).toMatchObject({ situacao: 'estornado' });
    expect(await pixDe(b.id)).toMatchObject({ situacao: 'estornado' });
  });

  it('estorno em processamento no gateway: não vira "estornado" — guarda o protocolo, confere depois; sem desfecho em 3 dias, caso URGENTE', async () => {
    const l = await loja();
    const p = await pedidoPagoNoPix(l);
    const { pix } = await ateOPix(l);
    await q(`update pedido_externo set status = 'despachado' where id = $1`, [p.id]);
    gw.pagos.add(pix.gateway_payment_id);
    gw.emProcessamento = true;
    await adicional.volta();
    const protocolo = `est-${pix.gateway_payment_id}`;
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornar', estorno_id: protocolo, tentativas: 1 });
    // logo depois: nem pede de novo nem confere
    await adicional.volta();
    expect(gw.estornos).toEqual([pix.gateway_payment_id]);
    expect(gw.conferidos).toEqual([]);
    // 30 min depois: confere — ainda em processamento, segue esperando; o desfecho "feito" fecha como estornado
    const daqui30min = () => q(`update pedido_adicional_pix set atualizado_em = now() - interval '31 minutes' where id = $1`, [pix.id]);
    await daqui30min();
    await adicional.volta();
    expect(gw.conferidos).toEqual([protocolo]);
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornar', estorno_id: protocolo });
    gw.desfecho = 'feito';
    await daqui30min();
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornado', estorno_id: protocolo });
    expect(gw.estornos).toHaveLength(1);
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);

    // Outro: sem desfecho por mais de 3 dias — "falhou" e o caso urgente com o protocolo (juntos).
    gw.desfecho = 'processando';
    await q(`update pedido_adicional_pix set situacao = 'estornar', estorno_id = 'prot-velho', protocolo_em = now() - interval '4 days', atualizado_em = now() - interval '31 minutes' where id = $1`, [pix.id]);
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'falhou' });
    const [caso] = await q(`select prioridade, mensagem from atendimento_chamado where pedido_id = $1`, [p.id]);
    expect(caso.prioridade).toBe('urgente');
    expect(caso.mensagem).toMatch(
      /^O estorno do Pix do item novo do pedido #57 \(1x Batata de teste, R\$\s?12,00\) foi pedido ao Mercado Pago, mas ele não confirmou a devolução em 3 dias: confira no portal do Mercado Pago se o dinheiro voltou ao cliente e, se não voltou, devolva pelo app do Mercado Pago\. Protocolo da devolução: prot-velho$/,
    );
  });

  it('loja com servidor ligado: o Pix pago vai como "pedida" com a diferença; o servidor aplica e o cliente recebe a confirmação', async () => {
    const l = await loja();
    const p = await pedidoPagoNoPix(l);
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l.t, l.u]);
    const { pix } = await ateOPix(l);
    enviados.length = 0;
    gw.pagos.add(pix.gateway_payment_id);
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'pedido_a_loja' });
    expect(l.doCliente()).toEqual(['✅ Pagamento recebido! Pedi à loja para pôr 1x Batata de teste no pedido nº 57 ⏳ Te confirmo aqui em instantes.']);
    const [a] = await q(`select * from pedido_alteracao where pedido_id = $1`, [p.id]);
    expect(a).toMatchObject({ situacao: 'pedida' });
    expect(a.pedido).toMatchObject({ pagoNaHora: 12, precoInformado: true });
    // A rotina da decisão do robô não manda outra mensagem (a do Pix responde por ela).
    await robo.avisarDecisoesDasMudancas();
    expect(l.doCliente()).toHaveLength(1);

    // O servidor da loja aplica a pedida (o mesmo `alterar`, com a diferença paga que veio na pedida).
    expect(
      await delivery.aplicarAlteracaoPedida({
        id: a.id, tenantId: l.t, pedidoId: p.id, porId: null, porNome: a.por_nome, origem: 'robo', pedido: a.pedido, pedidoDoCliente: a.pedido_do_cliente, createdAt: new Date(),
      }),
    ).toEqual({ aplicada: true, motivo: null });
    expect(await totais(p)).toMatchObject({ pedido: 57, venda: 51 });
    enviados.length = 0;
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'aplicado' });
    expect(l.doCliente()).toEqual(['✅ A loja confirmou: 1x Batata de teste entrou no pedido nº 57.\nTotal: R$ 57,00.']);
  });

  it('35 Pix esperando na frente não trancam o que foi pago (V84): em duas voltas ele entra', async () => {
    const l = await loja();
    const p = await pedidoPagoNoPix(l);
    // 35 pedidos com o Pix do item novo esperando, mais antigos na vez (nenhum pago).
    await q(
      `with ped as (
         insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, display_id, cliente_telefone)
         select $1, $2, 'cardapio', 'entrega', '[]', 10, 'confirmado', 'F' || g, '21900000000' from generate_series(1, 35) g
         returning id)
       insert into pedido_adicional_pix (id, tenant_id, unidade_id, pedido_id, telefone, descricao, mudanca, valor, gateway_provider,
                                         gateway_payment_id, expira_em, atualizado_em)
       select gen_random_uuid(), $1, $2, ped.id, '5521900000000', '1x Água', '{"op":{"tipo":"por"}}', 3, 'mercadopago',
              'nao-pago-' || ped.id, now() + interval '5 minutes', now() - interval '1 hour'
         from ped`,
      [l.t, l.u],
    );
    const { pix } = await ateOPix(l);
    gw.pagos.add(pix.gateway_payment_id);
    await adicional.volta();
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'aplicado', erro: null });
    expect(await totais(p)).toMatchObject({ pedido: 57, venda: 51 });
  });

  it('duas réplicas da API ao mesmo tempo: o pagamento entra uma vez só', async () => {
    const l = await loja();
    const p = await pedidoPagoNoPix(l);
    const { pix } = await ateOPix(l);
    gw.pagos.add(pix.gateway_payment_id);
    const outra = new AdicionalPixService(db, cardapio, delivery, whats, oficial, eventos);
    await Promise.all([adicional.volta(), outra.volta(), adicional.confirmarPeloAviso(pix.gateway_payment_id)]);
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'aplicado' });
    expect(await q(`select count(*)::int as n from pedido_alteracao where pedido_id = $1`, [p.id])).toEqual([{ n: 1 }]);
    expect(await totais(p)).toMatchObject({ pedido: 57, venda: 51 });
    expect(l.doCliente().filter((x) => x.startsWith('✅ Pagamento recebido'))).toHaveLength(1);
  });

  // ── rodada 6 da auditoria do Financeiro (30/11/2026) ──
  /** `n` Pix de adicional esperando numa loja à parte, com o gateway FORA DO AR para eles, `atualizadoHa` atrás na vez. */
  async function esperandoComOGatewayForaDoAr(n: number, atualizadoHa: string) {
    const a = await loja();
    const ids = (
      await q(
        `with ped as (
           insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, display_id, cliente_telefone)
           select $1, $2, 'cardapio', 'entrega', '[]', 10, 'confirmado', 'A' || g, '21900000000' from generate_series(1, $3::int) g
           returning id)
         insert into pedido_adicional_pix (id, tenant_id, unidade_id, pedido_id, telefone, descricao, mudanca, valor, gateway_provider,
                                           gateway_payment_id, expira_em, atualizado_em)
         select gen_random_uuid(), $1, $2, ped.id, '5521900000000', '1x Água', '{"op":{"tipo":"por"}}', 3, 'pagseguro',
                'fora-' || ped.id, now() + interval '5 minutes', now() - $4::interval
           from ped
         returning gateway_payment_id as id`,
        [a.t, a.u, n, atualizadoHa],
      )
    ).map((r: any) => String(r.id));
    for (const id of ids) gw.consultaFalha.add(id);
    return ids;
  }

  it('FIN-R6-01: 30 Pix de uma loja com o gateway fora do ar não trancam o vencido PAGO de outra loja — ele volta ao cliente na volta seguinte', async () => {
    const daLojaA = await esperandoComOGatewayForaDoAr(30, '2 days');
    // A loja B: o Pix do item venceu há 5 min (a Rede não cancela o QR) e o cliente pagou tarde; na vez, logo atrás dos 30 de A.
    const b = await loja();
    await pedidoPagoNoPix(b);
    const { pix } = await ateOPix(b);
    await q(
      `update pedido_adicional_pix set situacao = 'expirado', gateway_provider = 'rede', expira_em = now() - interval '5 minutes',
              atualizado_em = now() - interval '1 day'
        where id = $1`,
      [pix.id],
    );
    gw.pagos.add(pix.gateway_payment_id);
    enviados.length = 0;
    for (let i = 0; i < 3; i++) await adicional.volta();
    // B: conferido, devolvido e avisado (antes: 3 voltas com as 30 de A na frente e nenhuma consulta de B).
    expect(gw.consultas).toContain(pix.gateway_payment_id);
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornado' });
    expect(gw.estornos.filter((x) => x === pix.gateway_payment_id)).toHaveLength(1);
    expect(b.doCliente()[0]).toMatch(/^Recebi o Pix de R\$ 12,00, mas não deu para pôr 1x Batata de teste no pedido nº 57/);
    // A: cada um consultado UMA vez nas 3 voltas (a espera depois da falha), a situação do pagamento intacta e a falha anotada.
    expect(gw.consultas.filter((x) => daLojaA.includes(x))).toHaveLength(30);
    const deA = await q(`select situacao, erro from pedido_adicional_pix where gateway_payment_id = any($1::text[])`, [daLojaA]);
    expect(new Set(deA.map((r: any) => r.situacao))).toEqual(new Set(['aguardando']));
    expect(deA.every((r: any) => String(r.erro).startsWith('a consulta ao gateway falhou: PagBank status 503'))).toBe(true);
    // Passada a espera, voltam à vez — e o gateway que voltou tira a marca.
    await q(`update pedido_adicional_pix set atualizado_em = now() - interval '2 minutes' where gateway_payment_id = any($1::text[])`, [daLojaA]);
    for (const id of daLojaA) gw.consultaFalha.delete(id);
    await adicional.volta();
    const depois = await q(`select erro from pedido_adicional_pix where gateway_payment_id = any($1::text[])`, [daLojaA]);
    expect(depois.every((r: any) => r.erro === null)).toBe(true);
  });

  it('FIN-R6-01: o vencido sem DESFECHO continua na conferência depois da janela — pago, volta ao cliente; com a consulta respondida depois dela, sai', async () => {
    // (1) Ninguém o conferiu depois do vencimento (a fila de outra loja tomou as voltas) e a janela de 30 min fechou há 10.
    const l1 = await loja();
    await pedidoPagoNoPix(l1);
    const { pix: semVez } = await ateOPix(l1);
    await q(
      `update pedido_adicional_pix set situacao = 'expirado', gateway_provider = 'rede', expira_em = now() - interval '40 minutes',
              atualizado_em = now() - interval '39 minutes'
        where id = $1`,
      [semVez.id],
    );
    // (2) O gateway ficou fora do ar a janela inteira e voltou agora (a última consulta falhou há 2 min).
    const l2 = await loja();
    await pedidoPagoNoPix(l2);
    const { pix: foraDoAr } = await ateOPix(l2);
    await q(
      `update pedido_adicional_pix set situacao = 'expirado', gateway_provider = 'rede', expira_em = now() - interval '50 minutes',
              erro = 'a consulta ao gateway falhou: Rede status 503', atualizado_em = now() - interval '2 minutes'
        where id = $1`,
      [foraDoAr.id],
    );
    gw.pagos.add(semVez.gateway_payment_id);
    gw.pagos.add(foraDoAr.gateway_payment_id);
    enviados.length = 0;
    await adicional.volta();
    expect(await pixDe(semVez.id)).toMatchObject({ situacao: 'estornado' });
    expect(await pixDe(foraDoAr.id)).toMatchObject({ situacao: 'estornado' });
    expect(l1.doCliente()[0]).toMatch(/^Recebi o Pix de R\$ 12,00/);
    expect(l2.doCliente()[0]).toMatch(/^Recebi o Pix de R\$ 12,00/);

    // (3) Não pago: a consulta depois da janela é o desfecho — uma só; as voltas seguintes não consultam mais.
    const l3 = await loja();
    await pedidoPagoNoPix(l3);
    const { pix: naoPago } = await ateOPix(l3);
    await q(
      `update pedido_adicional_pix set situacao = 'expirado', gateway_provider = 'rede', expira_em = now() - interval '40 minutes',
              atualizado_em = now() - interval '39 minutes'
        where id = $1`,
      [naoPago.id],
    );
    gw.consultas.length = 0;
    await adicional.volta();
    await adicional.volta();
    expect(gw.consultas.filter((x) => x === naoPago.gateway_payment_id)).toHaveLength(1);
    expect(await pixDe(naoPago.id)).toMatchObject({ situacao: 'expirado', erro: null });
  });

  it('FIN-R5-04 (rodada 6): sem resposta nenhuma do gateway, o estorno do adicional fica A CONFIRMAR (não "falhou") — o caso manda conferir antes; a leitura que volta confirma, sem pedir de novo', async () => {
    const { p, pix } = await adicionalParaEstornar();
    gw.pagos.add(pix.gateway_payment_id);
    gw.falharEstorno = true; // o pedido de estorno não responde
    gw.jaFeito = new Error('Mercado Pago status 503'); // e a consulta também não
    for (let i = 0; i < 5; i++) await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornar', tentativas: 5 });
    const urgentes = await q(`select mensagem from atendimento_chamado where pedido_id = $1 and prioridade = 'urgente'`, [p.id]);
    expect(urgentes).toHaveLength(1);
    expect(urgentes[0].mensagem).toMatch(
      /^Não deu para confirmar se o estorno do Pix do item novo do pedido #57 \(1x Batata de teste, R\$ 12,00\) saiu: o Mercado Pago não respondeu às consultas\. ANTES de devolver à mão, confira no app do Mercado Pago/,
    );
    expect(urgentes[0].mensagem).not.toMatch(/não saiu: devolva o valor/);
    const pedidos = gw.pedidosDeEstorno;
    expect(pedidos).toBe(5);
    // Antes dos 5 min: nem pedido nem leitura. Depois: SÓ a leitura — e o gateway respondeu que já devolveu.
    await adicional.volta();
    gw.jaFeito = { feito: true, devolvido: 12 };
    await q(`update pedido_adicional_pix set atualizado_em = now() - interval '6 minutes' where id = $1`, [pix.id]);
    await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'estornado', devolvido: '12.00' });
    expect(gw.pedidosDeEstorno).toBe(pedidos); // o estorno nunca foi pedido de novo
    expect((await casosNormais(p.id)).map((c: any) => c.mensagem)).toEqual([
      'Confirmado: o estorno do Pix do item novo do pedido #57 (1x Batata de teste, R$ 12,00) saiu — o Mercado Pago devolveu R$ 12,00 ao cliente. Não devolva à mão.',
    ]);
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1 and prioridade = 'urgente'`, [p.id])).toHaveLength(1);
  });

  // ── C14 P1b (FP-2, FP-7b — `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026): o pedido pago NA ENTREGA
  //    passa para o Pix AGORA (de tudo ou de uma parte), pelo mesmo Pix de 10 minutos do item novo; sem pagar, segue como estava.
  describe('C14 P1b — o Pix agora do pagamento', () => {
  // O cardápio só oferece o Pix com a loja que cobra online (o gateway — ERR-581): aqui, como a loja com o gateway (o Pix é o
  // simulado acima); fora destes testes, volta como estava.
  let cobraOnlineAntes: unknown;
  beforeAll(() => {
    cobraOnlineAntes = (cardapio as any).cobraOnline;
    (cardapio as any).cobraOnline = async () => true;
  });
  afterAll(() => {
    (cardapio as any).cobraOnline = cobraOnlineAntes;
  });
  /** O pedido nº 57 do cardápio, a PAGAR NA ENTREGA em dinheiro com troco para R$ 50 (R$ 45), aceito. */
  async function pedidoNaEntrega(l: Loja) {
    const ped: any = await delivery.ingest(
      l.t,
      l.u,
      'cardapio',
      {
        cliente: 'Marina de teste',
        clienteTelefone: l.celular.slice(2),
        displayId: '57',
        tipo: 'entrega',
        endereco: 'Rua das Flores, 120, Centro',
        formaPagamento: 'entrega',
        total: 45,
        itens: [
          { produtoId: l.xbacon, descricao: 'X-Bacon de teste', quantidade: 1, precoUnitario: 32, opcaoIds: [] },
          { produtoId: l.suco, descricao: 'Suco de teste', quantidade: 1, precoUnitario: 7, opcaoIds: [] },
        ],
        valorBruto: 39,
        valorPagoCliente: 45,
        pagamentos: [{ rotulo: 'entrega', valor: 45, prepago: false, troco: 50 }],
      } as any,
      { clientRef: randomUUID(), taxaEntrega: 6, trocoPara: 50, repetidoConferido: true } as any,
    );
    await q(`update pedido_externo set endereco_rua = 'Rua das Flores', endereco_numero = '120', endereco_bairro = 'Centro' where id = $1`, [ped.id]);
    const r: any = await delivery.aceitar(l.t, l.gestor, ped.id);
    return { id: ped.id as string, comandaId: r.comandaId as string };
  }
  const daPorta = async (pedidoId: string) =>
    (await q(`select total::float8 as total, troco_para as "trocoPara", pagamentos, pago, pago_online, status_pagamento, forma_pagamento from pedido_externo where id = $1`, [pedidoId]))[0];

  it('C14 P1b: tudo no Pix agora — "Mandar o Pix", o código e, pago, o pedido fica "nada a cobrar" (a via diz NAO COBRAR)', async () => {
    const l = await loja();
    const p = await pedidoNaEntrega(l);
    const c = await l.ctx();
    expect(((await robo.ver(c)) as any).pedidoFeito.comoMudarPagamento).toContain('o PIX AGORA');
    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
    expect(r).toMatchObject({ ok: true, feito: 'conferência da forma de pagamento enviada', proximo: { opcoes: ['Mandar o Pix', 'Deixar como estava'] } });
    const conf = l.doCliente()[0];
    expect(conf).toContain('💳 Pagamento: Dinheiro (troco para R$ 50,00) → Pix');
    expect(conf).toContain('Total: R$ 45,00 (não muda)');
    expect(conf).toContain('Eu te mando um Pix de R$ 45,00. Ele vale 10 minutos: se não for pago a tempo, o pedido continua como estava, para pagar na entrega.');
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r.feito).toMatch(/^Pix de R\$\s?45,00 do pagamento enviado/);
    expect(gw.criados).toHaveLength(1);
    expect(gw.criados[0]).toMatchObject({ valor: 45, descricao: 'Pedido #57 · pagamento' });
    expect(l.doCliente().slice(1)).toEqual([
      [
        'Aqui está o Pix de R$ 45,00 do pedido nº 57 👇',
        'Vale por 10 minutos. Assim que o pagamento cair, eu te aviso aqui.',
        'Se não for pago a tempo, o código expira e o pedido continua como estava, para pagar na entrega.',
      ].join('\n'),
      '00020126PIX45CODIGO',
    ]);
    const [pix] = await q(`select * from pedido_adicional_pix where tenant_id = $1`, [l.t]);
    expect(pix).toMatchObject({ situacao: 'aguardando', valor: '45.00', descricao: 'pagamento: tudo no Pix' });
    const alertas = await alertasDoAdicionalPix(db, l.t, l.u);
    expect(alertas[0].texto).toBe('Pedido #57: o cliente vai pagar R$ 45,00 no Pix agora e o robô espera o pagamento. Segure o pedido: não despache até o pagamento cair (sem pagar, ele segue como estava).');
    // Um Pix esperando: outra mudança espera (uma por vez); nada mudou no pedido ainda.
    expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' })).toMatchObject({ ok: false, motivo: 'pix_aberto' });
    expect((await daPorta(p.id)).pagamentos).toEqual([{ rotulo: 'entrega', valor: 45, prepago: false, troco: 50 }]);

    // Pagou: a forma entra pela MESMA alteração da equipe — o Pix pré-pago, a porta com zero.
    enviados.length = 0;
    gw.pagos.add(pix.gateway_payment_id);
    // pelo aviso do gateway (o webhook — a rotina divide o lote com os Pix que outras specs deixam esperando)
    expect(await adicional.confirmarPeloAviso(pix.gateway_payment_id)).toMatchObject({ ok: true, adicional: true });
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'aplicado' });
    const porta = await daPorta(p.id);
    // ERR-2191: quitado na mesma gravação — Balcão › Retirada, o Painel e a venda deixam de cobrar o que o cliente já pagou.
    expect(porta).toMatchObject({ total: 45, trocoPara: null, forma_pagamento: 'pix', pago: true, pago_online: true, status_pagamento: 'aprovado' });
    const { nadaAReceberNaPorta } = await import('../delivery/valor-na-porta');
    expect(nadaAReceberNaPorta(porta)).toBe(true);
    expect(await q(`select forma, sessao_id, valor::float8 as valor from lancamento_caixa where comanda_id = $1 and tipo = 'entrada' and categoria = 'venda'`, [p.comandaId])).toEqual([
      { forma: 'online', sessao_id: null, valor: 39 }, // a venda guarda os itens; os R$ 6,00 de entrega são do pedido
    ]);
    expect(porta.pagamentos).toEqual([{ rotulo: 'Pix', forma: 'pix', meio: null, valor: 45, prepago: true, troco: null, adicional: true }]);
    const { calcularCobranca } = await import('../entregador/cobranca');
    expect(calcularCobranca({ ...porta, valorPagoCliente: 45 })).toMatchObject({ aReceber: 0, troco: null });
    const [alt] = await q(`select origem, situacao, mudanca, pedido from pedido_alteracao where pedido_id = $1`, [p.id]);
    expect(alt).toMatchObject({ origem: 'robo', situacao: 'aplicada', pedido: { pagoNaHora: 45 }, mudanca: { pagamento: { pix: 45, nadaACobrar: true } } });
    const vias = await q(`select conteudo from impressao_job where comanda_id = $1 and conteudo like '%ALTERADO%'`, [p.comandaId]);
    expect(vias.length).toBeGreaterThan(0);
    expect(vias.every((v: any) => v.conteudo.includes('@B PAGO NO PIX: 45,00') && v.conteudo.includes('@CBD NAO COBRAR'))).toBe(true);
    expect(l.doCliente()).toEqual(['✅ Pix recebido! O pedido nº 57 está pago: o entregador não cobra nada.']);
    expect(await alertasDoAdicionalPix(db, l.t, l.u)).toEqual([]);
    // A rotina de novo: nada muda duas vezes.
    await adicional.volta();
    expect(await q(`select count(*)::int as n from pedido_alteracao where pedido_id = $1`, [p.id])).toEqual([{ n: 1 }]);
  });

  it('C14 P1b: parte no Pix (R$ 20) + o resto em dinheiro — pergunta o troco do resto; pago, a porta cobra só R$ 25 com troco', async () => {
    const l = await loja();
    const p = await pedidoNaEntrega(l);
    const c = await l.ctx();
    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix 20 + dinheiro' });
    expect(r).toMatchObject({ ok: true, feito: 'pergunta do troco da forma de pagamento enviada' });
    expect(l.doCliente()[0]).toContain('Vai pagar R$ 25,00 em dinheiro: precisa de troco para quanto?');
    r = await robo.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: '50' });
    expect(r).toMatchObject({ ok: true, feito: 'conferência da forma de pagamento enviada' });
    expect(l.doCliente()[1]).toContain('Pix R$ 20,00 + Dinheiro R$ 25,00 (troco para R$ 50,00)');
    expect(l.doCliente()[1]).toContain('Eu te mando um Pix de R$ 20,00.');
    await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    const [pix] = await q(`select * from pedido_adicional_pix where tenant_id = $1`, [l.t]);
    expect(pix).toMatchObject({ valor: '20.00', descricao: 'pagamento: Pix R$ 20,00 + Dinheiro R$ 25,00 (troco para R$ 50,00)' });
    enviados.length = 0;
    gw.pagos.add(pix.gateway_payment_id);
    expect(await adicional.confirmarPeloAviso(pix.gateway_payment_id)).toMatchObject({ ok: true, adicional: true });
    const porta = await daPorta(p.id);
    expect(porta.pagamentos.map((x: any) => [x.rotulo, x.valor, x.prepago, x.troco])).toEqual([
      ['Pix', 20, true, null],
      ['Dinheiro', 25, false, 50],
    ]);
    const { calcularCobranca } = await import('../entregador/cobranca');
    expect(calcularCobranca({ ...porta, valorPagoCliente: 45 })).toMatchObject({ aReceber: 25, troco: 25 });
    expect(porta).toMatchObject({ pago: false, pago_online: false }); // ERR-2191: com o resto a receber, segue aberto
    expect(l.doCliente()).toEqual(['✅ Pix recebido! O pagamento do pedido nº 57 agora é Pix R$ 20,00 + Dinheiro R$ 25,00 (troco para R$ 50,00).']);
  });

  it('C14 P1b: o Pix que vence deixa o pedido como estava; sem "O robô cobra no Pix" ou com o pedido na rua, o Pix agora não vale', async () => {
    const l = await loja();
    const p = await pedidoNaEntrega(l);
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
    await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    const [pix] = await q(`select * from pedido_adicional_pix where tenant_id = $1`, [l.t]);
    enviados.length = 0;
    await q(`update pedido_adicional_pix set expira_em = now() - interval '1 minute' where id = $1`, [pix.id]);
    // a rotina divide o lote com os Pix que outras specs deixam esperando: roda até o nosso sair da fila (como o teste da V84)
    for (let i = 0; i < 6 && (await pixDe(pix.id)).situacao === 'aguardando'; i++) await adicional.volta();
    expect(await pixDe(pix.id)).toMatchObject({ situacao: 'expirado' });
    expect(l.doCliente()).toEqual([
      'O Pix do pedido nº 57 expirou sem pagamento, e o pedido continua como estava, para pagar na entrega. Se ainda quiser pagar no Pix, é só me dizer.',
    ]);
    expect((await daPorta(p.id)).pagamentos).toEqual([{ rotulo: 'entrega', valor: 45, prepago: false, troco: 50 }]);
    // Sem "O robô cobra no Pix": a equipe; a mudança na porta continua.
    const l2 = await loja({ cobra: false });
    await pedidoNaEntrega(l2);
    const c2 = await l2.ctx();
    expect(await robo.mexerNosItens(c2, { acao: 'pedido_pagamento', observacao: 'pix' })).toMatchObject({ ok: false, motivo: 'pix_agora', chamaEquipe: true });
    expect(((await robo.ver(c2)) as any).pedidoFeito.comoMudarPagamento).toContain('O Pix agora é com a equipe.');
    // Com o pedido na rua: paga na entrega.
    const l3 = await loja();
    const p3 = await pedidoNaEntrega(l3);
    await q(`update pedido_externo set status = 'despachado' where id = $1`, [p3.id]);
    expect(await robo.mexerNosItens(await l3.ctx(), { acao: 'pedido_pagamento', observacao: 'pix' })).toMatchObject({ ok: false, motivo: 'pix_na_rua' });
  });

  // ── TR-9 (pedido do dono, 31/12/2026): o cliente está pagando no Pix → o pedido não sai da loja. O caso real: o terceiro código foi
  //    pago 24 segundos depois do "Despachar"; o valor voltou e a cliente pagou de novo na porta (ERR-2132).
  describe('TR-9: o pedido espera na loja enquanto o cliente paga no Pix', () => {
    const travas = new PedidoTravaService(db, auditoria, eventos);
    const producaoT = new ProducaoPedidoService(db, auditoria, eventos, undefined, undefined, travas);
    const deliveryT = new (DeliveryService as any)(
      db, vendas, producaoT, cashback, beneficio(), eventos, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, auditoria, undefined, undefined, undefined, travas,
    ) as DeliveryService;
    const adicionalT = new AdicionalPixService(db, cardapio, deliveryT, whats, oficial, eventos, travas);
    const roboT = new RoboPedidoService(db, cardapio, whats, oficial, deliveryT, atendimento, adicionalT, travas);
    const PAGANDO = { response: { code: 'PEDIDO_EM_ALTERACAO', message: expect.stringContaining('está pagando este pedido no Pix agora') } };
    const travaDe = (pedidoId: string) => q(`select id, situacao, quer, ate from pedido_trava where pedido_id = $1 order by created_at, id`, [pedidoId]);
    const situacoes = async (pedidoId: string) => (await travaDe(pedidoId)).map((x: any) => x.situacao);
    const oPix = async (l: Loja) => (await q(`select * from pedido_adicional_pix where tenant_id = $1 order by criado_em desc limit 1`, [l.t]))[0];
    /** As listas do entregador e do despacho em massa escolhem por aqui. */
    const livre = async (pedidoId: string, passo?: 'pronto' | 'sair') => {
      const r: any = await db.execute(sql`select 1 from pedido_externo p where p.id = ${pedidoId}::uuid and ${passo ? pedidoSemTravaSql('p', passo) : pedidoSemTravaSql('p')}`);
      return (r.rows ?? r).length === 1;
    };
    /** Até o código na mão do cliente: "quero pagar no Pix" → "Mandar o Pix". */
    async function comOCodigo() {
      const l = await loja();
      const p = await pedidoNaEntrega(l);
      const c = await l.ctx();
      await roboT.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
      await roboT.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      return { l, p, c, pix: await oPix(l) };
    }

    it('da conferência ao pagamento: o "Pronto" segue, o "Despachar" (painel, KDS e entregador) espera; pago, o pedido sai', async () => {
      const l = await loja();
      const p = await pedidoNaEntrega(l);
      const c = await l.ctx();
      await roboT.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
      const [t] = await travaDe(p.id);
      expect(t).toMatchObject({ situacao: 'ativa', quer: 'Pagar no Pix agora (R$ 45,00): espere o pagamento cair antes de despachar' });
      expect(l.doCliente()[0].endsWith(linhaDaTravaDoPagamento(t.ate))).toBe(true);
      expect(l.doCliente()[0]).toContain('enquanto você decide');
      // A comida é a mesma: a cozinha termina, no painel e no KDS.
      const [cartao] = await q(`select id from producao_pedido where comanda_id = $1 order by criado_em limit 1`, [p.comandaId]);
      await producaoT.avancar(l.t, l.gestor, cartao.id);
      expect(((await deliveryT.avancar(l.t, p.id)) as any).status).toBe('pronto');
      expect([await livre(p.id), await livre(p.id, 'pronto')]).toEqual([false, true]);
      await expect(deliveryT.avancar(l.t, p.id)).rejects.toMatchObject(PAGANDO);
      await expect(deliveryT.despachar(l.t, p.id)).rejects.toMatchObject(PAGANDO);
      const painel: any[] = await deliveryT.listar(l.t, l.u);
      expect(painel.find((x) => x.id === p.id)).toMatchObject({ travaQuer: t.quer, travadoAte: new Date(t.ate).toISOString() });

      // O código sai: a trava acompanha o Pix, com a folga da última conferência.
      await roboT.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      const pix = await oPix(l);
      const [t2] = await travaDe(p.id);
      expect([t2.id, t2.situacao, new Date(t2.ate).getTime() - new Date(pix.expira_em).getTime()]).toEqual([t.id, 'ativa', 2 * 60_000]);
      expect(l.doCliente()[1].endsWith(`⏸ Pedi para a loja segurar o seu pedido enquanto você paga (até ${horaDaTrava(pix.expira_em)}).`)).toBe(true);
      await expect(deliveryT.despachar(l.t, p.id)).rejects.toMatchObject(PAGANDO);

      // Pago: a mudança entra, a trava acaba e o pedido sai sem cobrar nada na porta.
      gw.pagos.add(pix.gateway_payment_id);
      expect(await adicionalT.confirmarPeloAviso(pix.gateway_payment_id)).toMatchObject({ ok: true, adicional: true });
      expect(await situacoes(p.id)).toEqual(['confirmada']);
      expect(await livre(p.id)).toBe(true);
      expect(((await deliveryT.avancar(l.t, p.id, { entregadorId: undefined } as any)) as any).status).toBe('despachado');
      expect((await daPorta(p.id)).forma_pagamento).toBe('pix');
      expect(gw.estornos).toEqual([]);
    });

    it('"Pix enviado" e o código de novo: o atendente lê o Pix no pedido, e o MESMO código vai outra vez — nunca uma segunda cobrança', async () => {
      const { l, p, c, pix } = await comOCodigo();
      const visto = ((await roboT.ver(c)) as any).pedidoFeito;
      expect(visto.pixDoPedido).toContain('já foi mandado ao cliente, vale até');
      expect(visto.pixDoPedido).toContain('não pergunte a forma de pagamento');
      enviados.length = 0;
      const r: any = await roboT.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
      expect(r).toMatchObject({ ok: true, feito: 'o MESMO código do Pix foi mandado de novo' });
      expect(l.doCliente()[0]).toContain('Aqui está o mesmo código do Pix de R$ 45,00 do pedido nº 57');
      expect(l.doCliente()[1]).toBe(pix.copia_cola);
      expect(gw.criados).toHaveLength(1);
      expect(await situacoes(p.id)).toEqual(['ativa']);
      // Outra forma com o Pix aberto espera (uma por vez): não cai no "mesmo código".
      expect(await roboT.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' })).toMatchObject({ ok: false, motivo: 'pix_aberto' });

      // A leitura das duas portas do atendente: o aberto; vencido há pouco, o que dizer; de ontem, nada.
      expect((await pixDosPedidos(db, l.t, [p.id])).get(p.id)).toMatchObject({ aberto: true });
      await q(`update pedido_adicional_pix set situacao = 'expirado', atualizado_em = now() - interval '5 minutes' where id = $1`, [pix.id]);
      const venceu = (await pixDosPedidos(db, l.t, [p.id, randomUUID()])).get(p.id);
      expect(venceu).toMatchObject({ aberto: false, texto: expect.stringContaining('venceu') });
      await q(`update pedido_adicional_pix set situacao = 'estornado', atualizado_em = now() - interval '5 minutes' where id = $1`, [pix.id]);
      expect((await pixDosPedidos(db, l.t, [p.id])).get(p.id)?.texto).toContain('volta sozinho para a mesma conta');
      await q(`update pedido_adicional_pix set atualizado_em = now() - interval '1 day' where id = $1`, [pix.id]);
      expect((await pixDosPedidos(db, l.t, [p.id])).size).toBe(0);
      expect((await pixDosPedidos(db, randomUUID(), [p.id])).size).toBe(0);
    });

    it('desistiu com o código na mão: o Pix fecha no banco e o pedido segue na hora; se já tinha caído, a mudança vale', async () => {
      const a = await comOCodigo();
      expect(await roboT.mexerNosItens(a.c, { acao: 'desistir_da_mudanca' })).toMatchObject({ ok: true, feito: expect.stringContaining('o Pix foi cancelado') });
      expect(gw.cancelados).toContain(a.pix.gateway_payment_id);
      expect((await oPix(a.l)).situacao).toBe('expirado');
      expect(await situacoes(a.p.id)).toEqual(['desistiu']);
      expect(await livre(a.p.id)).toBe(true);
      expect((await daPorta(a.p.id)).pagamentos).toEqual([{ rotulo: 'entrega', valor: 45, prepago: false, troco: 50 }]);

      const b = await comOCodigo();
      gw.pagos.add(b.pix.gateway_payment_id);
      expect(await roboT.mexerNosItens(b.c, { acao: 'desistir_da_mudanca' })).toMatchObject({ ok: true, feito: expect.stringContaining('já tinha caído') });
      expect((await oPix(b.l)).situacao).toBe('aplicado');
      expect(await situacoes(b.p.id)).toEqual(['confirmada']);
      expect((await daPorta(b.p.id)).forma_pagamento).toBe('pix');
    });

    it('"Deixar como estava", a conferência sem resposta e o Pix que vence: o pedido volta a sair, com o texto do pagamento', async () => {
      const l = await loja();
      const p = await pedidoNaEntrega(l);
      const c = await l.ctx();
      await roboT.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
      await roboT.mexerNosItens(c, { acao: 'desistir_da_mudanca' });
      expect(await situacoes(p.id)).toEqual(['desistiu']);
      await roboT.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
      await q(`update pedido_trava set ate = now() - interval '1 minute' where pedido_id = $1 and situacao = 'ativa'`, [p.id]);
      expect(await livre(p.id)).toBe(true);
      enviados.length = 0;
      await roboT.avisarFimDasTravas();
      expect(l.doCliente()).toEqual([textoDaTravaVencida('57', true)]);

      const v = await comOCodigo();
      await q(`update pedido_adicional_pix set expira_em = now() - interval '1 minute' where id = $1`, [v.pix.id]);
      await adicionalT.confirmarPeloAviso(v.pix.gateway_payment_id); // sem o pagamento: a mesma conferência da rotina fecha o vencido
      for (let i = 0; i < 6 && (await oPix(v.l)).situacao === 'aguardando'; i++) await adicionalT.volta();
      expect((await oPix(v.l)).situacao).toBe('expirado');
      expect(await situacoes(v.p.id)).toEqual(['vencida']);
      expect(await livre(v.p.id)).toBe(true);
    });

    it('a loja libera com a senha: o Pix é cancelado no banco e o cliente sabe que paga como estava', async () => {
      const { l, p, pix } = await comOCodigo();
      await q(`update colaborador set senha_hash = $1 where id = $2`, [await bcrypt.hash('4321', 4), l.gestor]);
      await travas.liberar({ tenantId: l.t, colaboradorId: l.gestor, categoria: 'gerente' }, p.id, { senha: '4321', motivo: 'o entregador já está aqui' });
      expect(await livre(p.id)).toBe(true);
      enviados.length = 0;
      await roboT.avisarFimDasTravas();
      expect(l.doCliente()).toEqual([textoDoPedidoLiberado('57', true, true)]);
      expect(gw.cancelados).toContain(pix.gateway_payment_id);
      expect((await oPix(l)).situacao).toBe('expirado');
    });

    it('não toma o lugar da pausa que é da equipe; o cartão na entrega e a loja de versão antiga não travam nem prometem', async () => {
      const l = await loja();
      const p = await pedidoNaEntrega(l);
      const c = await l.ctx();
      const daEquipe = await travas.travar({ id: randomUUID(), tenantId: l.t, unidadeId: l.u, pedidoId: p.id, quer: QUER_CANCELAR });
      expect(daEquipe).not.toBeNull();
      await roboT.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
      expect(l.doCliente()[0]).not.toContain('⏸');
      expect(await travaDe(p.id)).toMatchObject([{ id: daEquipe!.id, situacao: 'ativa' }]);

      const l2 = await loja();
      const p2 = await pedidoNaEntrega(l2);
      await roboT.mexerNosItens(await l2.ctx(), { acao: 'pedido_pagamento', observacao: 'cartão' });
      expect(await travaDe(p2.id)).toEqual([]);

      const l3 = await loja();
      const p3 = await pedidoNaEntrega(l3);
      await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.16')`, [l3.t, l3.u]);
      await roboT.mexerNosItens(await l3.ctx(), { acao: 'pedido_pagamento', observacao: 'pix' });
      expect(await travaDe(p3.id)).toEqual([]);
      expect(l3.doCliente().join('\n')).not.toContain('⏸');
    });
  });
  });
});
