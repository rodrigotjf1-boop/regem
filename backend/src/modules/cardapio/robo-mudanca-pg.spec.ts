import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { assinarConversa } from '../../common/conversa-do-robo';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { CashbackService } from '../cashback/cashback.service';
import { DeliveryService } from '../delivery/delivery.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { JUSTIFICATIVA_DO_CPF } from '../fiscal/troca-da-nota';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { AtendimentoService, consultaDosAvisosDoEndereco } from '../atendimento/atendimento.service';
import { sql } from 'drizzle-orm';
import { CardapioService } from './cardapio.service';
import { BEBIDA_SO_NA_LOJA_AO_ATENDENTE, BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE } from './robo-bebida';
import { RoboPedidoService } from './robo-pedido.service';
import * as bcrypt from 'bcryptjs';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { horaDaTrava, textoDaTravaVencida, textoDoPedidoLiberado } from '../pedido-trava/pedido-trava';
import { carrinhosDoAtendente, listaDoAtendente, negocioDoAtendente } from '../atendimento/desempenho-do-atendente';
import { vistoCobreAlteracao } from '../../common/visto-do-kds';
import { estadoDaPausa, pausarConversa } from '../whatsapp/robo-pausa';
import { DevolucaoPixService, idDoCasoDaDevolucao, lerAcaoDoCaso } from './devolucao-pix.service';
import { EstornoPixService } from './estorno-pix.service';
import { TETO_NAO_LIDO } from './teto-do-atendente';
import { diaDaLoja, guardarLugar } from './limite-de-cancelamentos';
import { juntarNaGravacao } from '../../common/juntar-na-gravacao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O geocodificador (Nominatim) sem rede (PR 3b-2, a distância entre os endereços): a Rua das Flores e a Rua Ipê em pontos
// conhecidos — sem OSRM_URL, a distância sai em linha reta.
const mockGeocode = jest.fn(async (q: string) =>
  /Rua Ipê/.test(q) ? { lat: -22.9, lng: -43.2 } : /Rua das Flores/.test(q) ? { lat: -22.92, lng: -43.18 } : null,
);
jest.mock('../../common/geocode', () => ({ ...jest.requireActual('../../common/geocode'), geocode: (q: string) => mockGeocode(q) }));
// O Mercado Pago sem rede (C14 P1b-2, o Pix ainda não pago vira pagamento na entrega): a consulta responde a fila `status` (vazia =
// a de verdade) e o cancelamento só anota o id.
const mockMercadoPago = { status: [] as string[], cancelados: [] as string[], criados: [] as string[] };
jest.mock('../../common/mercadopago', () => {
  const real = jest.requireActual('../../common/mercadopago');
  return {
    ...real,
    consultarPagamentoMP: async (token: string, id: string) =>
      mockMercadoPago.status.length ? { id, status: mockMercadoPago.status.shift() as string, referenciaExterna: null } : real.consultarPagamentoMP(token, id),
    cancelarPagamentoMP: async (_token: string, id: string) => void mockMercadoPago.cancelados.push(id),
    // A mesma chave de idempotência devolve a mesma cobrança (o banco); aqui só anota a chave.
    criarPixMP: async (_token: string, d: { idempotencia: string }) => {
      mockMercadoPago.criados.push(d.idempotencia);
      return { id: 'pix-do-pedido-57', status: 'pending', qrCode: '00020126-CODIGO-PIX-DE-TESTE', qrCodeBase64: null, ticketUrl: null };
    },
  };
});

// O ROBÔ MUDA O PEDIDO JÁ FEITO, DE PONTA A PONTA (PR 3 do pedido alterado; mig 363) — contra Postgres (TEST_PG_URL),
// com a venda, a cozinha, o cashback e as vias de verdade (a MESMA alteração da equipe, `DeliveryService.alterar`), como
// NUVEM. O que se prova: o robô vê o pedido feito; o Regem manda a pergunta do troco e a conferência com os botões; o
// "Pode alterar" aplica com o preço do cardápio que o cliente conferiu (a promoção — V74), uma vez só e uma mudança por
// pedido; o que o robô não muda volta com o motivo e a oferta da equipe; na loja com servidor ligado vai como "pedida",
// o servidor da loja aplica com o mesmo preço e a rotina da nuvem avisa a decisão uma vez (ou chama a equipe).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('robo-mudanca-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
// As do robô são só da nuvem: o banco do CI é o de uma loja, então o teste aplica os arquivos (ERR-273: a 363 em toda
// lista que lê o carrinho ou o ajuste do robô).
const DO_ROBO = [
  '342_robo_pausa_e_config.sql',
  '344_robo_carrinho.sql',
  '345_robo_carrinho_conducao.sql',
  '349_lembrete_do_carrinho.sql',
  '352_conferir_entrega.sql',
  '361_robo_carrinho_repetido.sql',
  '363_robo_mudanca_do_pedido.sql',
  '431_robo_carrinho_confirmacao.sql', // a confirmação do cliente (`confirmado_versao`), que o `select()` do carrinho lê
  '379_horario_da_equipe.sql', // o horário da equipe (o caso do robô fora do horário vira recado)
];
const SENHA = 'senha-do-robo-de-teste';
/** Um celular por loja: a rotina da nuvem varre TODAS as lojas — o teste só olha as mensagens do seu. */
const umCelular = () => `55219${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

descrever('o robô muda o pedido já feito (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  /** A trilha que os serviços gravariam: o texto da pessoa (o endereço, o motivo dela, a mensagem a ela) não entra. */
  const trilha: any[] = [];
  const daTrilha = (acao: string, entidadeId: string) => trilha.filter((x) => x.acao === acao && x.entidadeId === entidadeId);
  const auditoria = { registrar: async (e: any) => void trilha.push(e) } as any;
  const eventos = { emit: () => true } as any;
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
  // Os envios ao cliente: a Evolution (o QR — opções em menu numerado) e a API oficial (texto e botões).
  const enviados: { para: string; texto: string; opcoes?: string[] }[] = [];
  const whats = { enviar: async (_t: string, para: string, texto: string) => void enviados.push({ para, texto }) } as any;
  const oficial = {
    enviarTexto: async (_t: string, para: string, texto: string) => void enviados.push({ para, texto }),
    enviarOpcoes: async (_t: string, para: string, texto: string, ops: any[]) => void enviados.push({ para, texto, opcoes: ops.map((o) => o.titulo) }),
  } as any;
  // O chamado que a rotina abre quando a loja não responde.
  const chamados: any[] = [];
  const atendimento = { abrirPeloRobo: async (tenantId: string, unidadeId: string | null, d: any) => void chamados.push({ tenantId, unidadeId, ...d }) } as any;
  const robo = new RoboPedidoService(db, cardapio, whats, oficial, delivery, atendimento);
  // O endereço depois que o pedido saiu (PR 3b-2): o caso de verdade em `atendimento_chamado`, a ação da equipe e a rotina
  // que manda "Endereço atualizado!" — pelos mesmos envios de teste.
  const atendimentoDeVerdade = new AtendimentoService(db, eventos, delivery, auditoria, undefined, oficial, whats);
  const roboComEquipe = new RoboPedidoService(db, cardapio, whats, oficial, delivery, atendimentoDeVerdade);
  // A trava do pedido enquanto o cliente altera (mig 517): a cozinha, o Delivery e o robô COM a trava (os de cima, sem ela,
  // seguem provando o caminho de antes — o texto da conferência sem a linha da trava).
  const travas = new PedidoTravaService(db, auditoria, eventos);
  const producaoComTrava = new ProducaoPedidoService(db, auditoria, eventos, undefined, undefined, travas);
  const deliveryComTrava = new (DeliveryService as any)(
    db, vendas, producaoComTrava, cashback, beneficio(), eventos, { flashPedidos: () => undefined },
    undefined, undefined, undefined, undefined, undefined, auditoria, undefined, undefined, undefined, travas,
  ) as DeliveryService;
  const roboComTrava = new RoboPedidoService(db, cardapio, whats, oficial, deliveryComTrava, atendimento, undefined, travas);
  const empresas: string[] = [];
  const antes = { segredo: process.env.BOT_RESOLVER_SECRET, edge: process.env.EDGE_MODE, osrm: process.env.OSRM_URL };

  /** Uma migration numa transação só — de novo quando o DDL corre com o de outra spec no mesmo banco (ERR-194). */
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

  const esperaDeFabrica = { ...RoboPedidoService.ESPERA_DE_ENTRAR };
  beforeAll(async () => {
    RoboPedidoService.ESPERA_DE_ENTRAR = { ...esperaDeFabrica, totalMs: 0 }; // a espera do pedido que entra tem o teste dela
    process.env.BOT_RESOLVER_SECRET = SENHA;
    delete process.env.EDGE_MODE; // como NUVEM (o jest do CI roda sem EDGE_MODE — V44)
    delete process.env.OSRM_URL; // a distância do caso em linha reta (sem rede)
    for (const m of DO_ROBO) await aplicar(m);
    // "O cliente cancela pelo atendente" (mig 529, C12): a coluna da robo_config (só nuvem; o banco do CI é de loja — V44).
    await aplicar('529_cliente_cancela_pelo_atendente.sql');
    await aplicar('539_atendente_forma_e_cpf.sql'); // C14/E4: `robo_config.muda_forma` e `troca_nota_cpf`
    // Os avisos ao app do entregador (mig 391, só nuvem): o recado do cliente com o pedido na rua (C9, RE-7) — ERR-273.
    await aplicar('391_avisos_ao_entregador.sql');
    // "Servidor da loja ligado" (V53) e a versão dele: tabelas da nuvem (o banco do CI é de loja — V44).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await repetirNaCorridaDeCatalogo(() => pool.query(`alter table edge_heartbeat add column if not exists versao text`));
    const tem = async (t: string) => (await q(`select to_regclass(current_schema() || '.' || $1) is not null as ok`, [t]))[0].ok;
    // A fila de comandos para o servidor da loja (só nuvem): a mig 124 cria, a 269 põe o destino e os dados.
    if (!(await tem('edge_comando'))) {
      await aplicar('124_edge_release_comando.sql');
      await aplicar('269_impressora_status_codepage_comando_destino.sql');
    }
    if (!(await tem('pedido_alteracao'))) await aplicar('362_pedido_alteracao.sql');
    // A trava do pedido enquanto o cliente altera (mig 517; não é só-nuvem — o banco do CI já a tem, ERR-273). A rotina do
    // fim da trava (nuvem) lê o Pix do item (mig 373, só-nuvem): a spec cria (o banco do CI é de loja — V44).
    if (!(await tem('pedido_trava'))) await aplicar('517_pedido_trava.sql');
    if (!(await tem('pedido_adicional_pix'))) await aplicar('373_pedido_adicional_pix.sql');
    await aplicar('524_estorno_protocolo_e_diferenca.sql'); // as colunas do protocolo e da diferença (idempotente)
    // O índice parcial da rotina do "Endereço atualizado!" (PR 3b-2) — idempotente.
    await aplicar('364_pedido_alteracao_aviso_do_endereco.sql');
    // O limite de cancelamentos por dia (mig 651, SQ-12): `robo_config.cancela_por_dia` e a conta do dia (só nuvem — ERR-273).
    await aplicar('651_mister_autorizacoes.sql');
  });
  beforeEach(() => {
    enviados.length = 0;
    chamados.length = 0;
  });
  afterAll(async () => {
    if (antes.segredo === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = antes.segredo;
    if (antes.edge !== undefined) process.env.EDGE_MODE = antes.edge;
    if (antes.osrm !== undefined) process.env.OSRM_URL = antes.osrm;
    if (empresas.length) {
      for (const t of ['atendente_cancela_dia', 'retirada_nao_buscada', 'nota_fiscal', 'fiscal_config', 'entregador_aviso', 'entregador_posicao', 'atendimento_chamado', 'robo_carrinho', 'robo_config', 'pedido_trava', 'pedido_alteracao', 'pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido',
        'cashback_movimento', 'cashback_saldo', 'cashback_plano', 'pedido_externo', 'lancamento_caixa', 'comanda', 'cliente_endereco', 'cliente',
        'cardapio_senha_seq', 'cardapio_bairro', 'cardapio_config', 'produto', 'categoria_produto', 'equipamento', 'edge_heartbeat', 'edge_comando',
        'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  /** O app do entregador (aqui, o gestor da loja de teste) mandou a posição há tantos minutos: até 10, está ligado (ERR-1943). */
  const appHa = (l: { t: string; gestor: string }, min: number) =>
    q(
      `insert into entregador_posicao (colaborador_id, tenant_id, lat, lng, atualizado_em) values ($1, $2, -22.9, -43.2, now() - make_interval(mins => $3::int))
       on conflict (colaborador_id) do update set atualizado_em = excluded.atualizado_em`,
      [l.gestor, l.t, min],
    );

  // ── a loja de teste: X-Bacon (R$ 32), Batata (R$ 14, em PROMOÇÃO por R$ 12 no cardápio) e Suco (R$ 7) vão para a
  //    cozinha; a Água (R$ 3) não. Impressoras da cozinha e do caixa na rede. `provedor` = a via do WhatsApp da loja.
  async function loja(provedor: 'cloud' | 'evolution' = 'cloud') {
    const t = (await q(`insert into empresa (nome) values ('teste robô muda o pedido') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Gerente','gerente') returning id`, [t]))[0].id as string;
    const gestor = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Ana de teste',$2) returning id`, [t, funcao]))[0].id as string;
    const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Lanches') returning id`, [t]))[0].id as string;
    const token = `tk-${randomUUID()}`;
    const instancia = `inst-${randomUUID().slice(0, 8)}`;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, aberto, modo, tipo_delivery, tipo_retirada, area_modo, pagamentos,
         evolution_instancia, tempo_entrega_min, provedor)
       values ($1,$2,$3,true,true,'retirada',true,true,'bairro','["pix","entrega"]'::jsonb,$4,40,$5)`,
      [t, u, token, instancia, provedor],
    );
    const prod = async (codigo: string, nome: string, preco: number, cozinha: boolean, promo: number | null = null) =>
      (await q(
        `insert into produto (tenant_id, codigo, nome, categoria_id, preco_venda, preco_promocional, vai_para_producao, controla_estoque, disponivel_cardapio)
         values ($1,$2,$3,$4,$5,$6,$7,false,true) returning id`,
        [t, codigo, nome, categoria, preco.toFixed(2), promo, cozinha],
      ))[0].id as string;
    const xbacon = await prod('XB1', 'X-Bacon de teste', 32, true);
    const batata = await prod('BT1', 'Batata de teste', 14, true, 12);
    const suco = await prod('SC1', 'Suco de teste', 7, true);
    const agua = await prod('AG1', 'Água de teste', 3, false);
    const imp = async (nome: string, cozinha: boolean) =>
      (await q(
        `insert into equipamento (tenant_id, unidade_id, nome, tipo, token, faz_producao, faz_cupom, padrao, conexao, host)
         values ($1,$2,$3,'impressora',$4,$5,$6,$5,'rede',$7) returning id`,
        [t, u, nome, randomBytes(12).toString('hex'), cozinha, !cozinha, cozinha ? '10.0.0.21' : '10.0.0.22'],
      ))[0].id as string;
    const cozinha = await imp('Cozinha de teste', true);
    await imp('Caixa de teste', false);
    // As áreas de entrega (PR 3b): Centro R$ 6 (a do pedido) e Jardim América R$ 8.
    const bairro = async (nome: string, taxa: number) =>
      (await q(`insert into cardapio_bairro (tenant_id, unidade_id, nome, taxa) values ($1,$2,$3,$4) returning id`, [t, u, nome, taxa]))[0].id as string;
    const centro = await bairro('Centro', 6);
    const jardim = await bairro('Jardim América', 8);
    const celular = umCelular();
    const ctx = () => robo.contexto(SENHA, assinarConversa(t, celular)!, instancia);
    /** As mensagens que este cliente recebeu. */
    const doCliente = () => enviados.filter((e) => e.para === celular);
    return { t, u, gestor, xbacon, batata, suco, agua, cozinha, centro, jardim, celular, ctx, doCliente };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  /**
   * O pedido do cardápio deste celular, nº 57, aceito: X-Bacon + `suco` Sucos + R$ 6 de entrega, em dinheiro com troco
   * (ou o pagamento dado). Os itens entram na venda e o cartão vai para a cozinha (o aceite de sempre).
   */
  async function pedidoAceito(
    l: Loja,
    o: {
      sucos?: number;
      troco?: number | null;
      pagamentos?: any[];
      pagoOnline?: boolean;
      numero?: string;
      telefone?: string;
      itens?: any[];
      forma?: string;
      /** Retirada (sem endereço nem taxa) ou entrega (Rua das Flores, 120 · Centro — R$ 6 de padrão). */
      tipo?: 'entrega' | 'retirada';
      taxa?: number;
      /** Os descontos do pedido (o frete grátis vem como a linha de origem "frete"). */
      descontos?: any[];
      /** Aceito, e o aviso "pedido aceito" ainda não passou por aqui (nenhuma linha dele em `pedido_envio`). */
      semAviso?: boolean;
    } = {},
  ) {
    const sucos = o.sucos ?? 1;
    const itens = o.itens ?? [
      { produtoId: l.xbacon, descricao: 'X-Bacon de teste', quantidade: 1, precoUnitario: 32, opcaoIds: [] },
      { produtoId: l.suco, descricao: 'Suco de teste', quantidade: sucos, precoUnitario: 7, opcaoIds: [] },
    ];
    const tipo = o.tipo ?? 'entrega';
    const taxa = tipo === 'retirada' ? 0 : (o.taxa ?? 6);
    const total = itens.reduce((s, i) => s + i.precoUnitario * i.quantidade, 0) + taxa;
    const troco = o.troco === undefined ? 50 : o.troco;
    const ped: any = await delivery.ingest(
      l.t,
      l.u,
      'cardapio',
      {
        cliente: 'Marina de teste',
        clienteTelefone: o.telefone ?? l.celular.slice(2), // como o pedido grava (sem o 55); a conversa chega com o 55
        displayId: o.numero ?? '57',
        tipo,
        endereco: tipo === 'entrega' ? 'Rua das Flores, 120, Centro' : undefined,
        formaPagamento: o.forma ?? (o.pagamentos ? 'pix' : 'Dinheiro'),
        total,
        itens,
        valorBruto: total - taxa,
        ...(o.descontos ? { descontos: o.descontos } : {}),
        pagamentos: o.pagamentos ?? [{ rotulo: 'Dinheiro', valor: total, prepago: false, troco }],
        valorPagoCliente: total,
      } as any,
      { clientRef: randomUUID(), taxaEntrega: taxa, trocoPara: troco ?? undefined, repetidoConferido: true } as any,
    );
    if (tipo === 'entrega')
      await q(`update pedido_externo set endereco_rua = 'Rua das Flores', endereco_numero = '120', endereco_bairro = 'Centro' where id = $1`, [ped.id]);
    if (o.pagoOnline) await q(`update pedido_externo set pago_online = true, status_pagamento = 'aprovado' where id = $1`, [ped.id]);
    // O aceite dispara o aviso SEM esperar: apagar a linha dele depois era uma corrida (no CI ela entrava depois da limpeza).
    const aviso = o.semAviso ? jest.spyOn(delivery as any, 'dispararWebhook').mockResolvedValue(undefined) : null;
    const r: any = await delivery.aceitar(l.t, l.gestor, ped.id).finally(() => aviso?.mockRestore());
    return { id: ped.id as string, comandaId: r.comandaId as string };
  }
  const alteracoes = (pedidoId: string) => q(`select * from pedido_alteracao where pedido_id = $1 order by created_at`, [pedidoId]);
  // Os itens da venda nascem juntos (o mesmo instante): a lista do teste vai pelo instante e pelo nome.
  const daVenda = (comandaId: string) =>
    q(`select descricao, quantidade::float8 as quantidade, preco_unitario::float8 as preco from comanda_item where comanda_id = $1 order by created_at, descricao`, [comandaId]);
  const ultimo = () => enviados[enviados.length - 1];

  // A BEBIDA ALCOÓLICA PELA INTERNET (AP4): o suco de teste faz o papel da cerveja, e o cardápio já vem como o `menu` o entrega na loja que escolheu.
  describe('o pedido feito e a bebida alcoólica que saiu da internet', () => {
    const comABebida = (lojas: Loja[], como: 'fora' | 'so_retirada') => {
      const ehBebida = (p: any) => lojas.some((l) => l.suco === p.id);
      const deVerdade = cardapio.menu.bind(cardapio);
      return jest.spyOn(cardapio, 'menu').mockImplementation(async (...a: any[]) => {
        const m: any = await (deVerdade as any)(...a);
        const doCardapio = m.produtos
          .filter((p: any) => como !== 'fora' || !ehBebida(p))
          .map((p: any) => (ehBebida(p) ? { ...p, bebidaAlcoolica: { aviso: 'Só para maiores de 18 anos.', soRetirada: true } } : p));
        return { ...m, produtos: doCardapio, robo: { ...m.robo, bebida: { como, fora: como === 'fora' ? m.produtos.filter(ehBebida).map((p: any) => ({ id: p.id, nome: p.nome })) : [] } } };
      });
    };

    it('a que saiu: não entra mais uma nem outra, com o motivo; a que já estava fica, e tirar continua podendo', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const espia = comABebida([l], 'fora');
      try {
        const c = await l.ctx();
        const motivo = { ok: false, motivo: 'bebida', mensagem: BEBIDA_SO_NA_LOJA_AO_ATENDENTE };
        expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'suco de teste' })).toMatchObject(motivo);
        expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'uma cerveja' })).toMatchObject(motivo);
        expect(await robo.mexerNosItens(c, { acao: 'pedido_trocar', linha: 2, quantidade: 3 })).toMatchObject(motivo);
        expect(await alteracoes(p.id)).toHaveLength(0);
        expect(await robo.mexerNosItens(c, { acao: 'pedido_tirar', linha: 2 })).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca' } });
      } finally {
        espia.mockRestore();
      }
    });

    it('a de só retirar: a retirada com ela não vira entrega, e o pedido fica como estava; na entrega, ela não entra', async () => {
      const l = await loja();
      const p = await pedidoAceito(l, { tipo: 'retirada', troco: 100 });
      const outra = await loja();
      await pedidoAceito(outra);
      const espia = comABebida([l, outra], 'so_retirada');
      try {
        const r: any = await robo.mexerNosItens(await l.ctx(), { acao: 'pedido_virar_entrega' });
        expect(r).toMatchObject({ ok: false, motivo: 'bebida' });
        expect(r.mensagem).toBe(`${BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE} O pedido continua para retirar, como estava.`);
        expect((await q(`select tipo from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ tipo: 'retirada' });
        expect(await robo.mexerNosItens(await outra.ctx(), { acao: 'pedido_por', produto: 'suco de teste' })).toMatchObject({ ok: false, motivo: 'bebida', mensagem: BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE });
      } finally {
        espia.mockRestore();
      }
    });
  });

  it('pôr um item (loja sem servidor): a pergunta do troco, a conferência e o "Pode alterar" pela alteração da equipe, com o preço do cardápio', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    const c = await l.ctx();

    // O robô vê o pedido feito, com os itens numerados e que dá para mudar.
    const v: any = await robo.ver(c);
    expect(v.pedidoFeito).toMatchObject({ numero: '57', situacao: 'em produção', podeMudar: true, total: 'R$ 45,00' });
    // ERR-2074: a forma e o troco do pedido feito vão junto (o cliente pergunta "o troco está certo?").
    expect(v.pedidoFeito.pagamento).toEqual({ forma: 'Dinheiro', trocoPara: 'R$ 50,00' });
    expect(v.pedidoFeito.itens).toEqual([
      { linha: 1, item: '1x X-Bacon de teste', valor: 'R$ 32,00' },
      { linha: 2, item: '1x Suco de teste', valor: 'R$ 7,00' },
    ]);

    // Pôr a Batata: o cardápio cobra R$ 12 (a promoção); R$ 57 passa do troco para R$ 50 → antes, a pergunta do troco.
    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
    expect(r).toMatchObject({ ok: true, feito: 'pergunta do troco da mudança enviada', proximo: { campo: 'troco_da_mudanca' } });
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toEqual({
      para: l.celular,
      texto: ['Mudança no pedido nº 57', '➕ 1 Batata de teste — R$ 12,00', 'Total: R$ 45,00 → R$ 57,00', '', 'O troco para R$ 50,00 não cobre o valor novo. Vai precisar de troco para quanto?'].join('\n'),
      opcoes: ['R$ 100', 'R$ 150', 'Não preciso de troco'],
    });
    // O "Pode alterar" antes da conferência não muda nada: manda de novo o passo que falta.
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r.proximo.campo).toBe('troco_da_mudanca');
    expect(await alteracoes(p.id)).toHaveLength(0);

    // O troco pela ferramenta de sempre (definir_pagamento): vai para a mudança, não para um pedido novo.
    r = await robo.definirPagamento(c, { troco: 'R$ 100' });
    expect(r).toMatchObject({ ok: true, feito: 'conferência da mudança enviada', proximo: { campo: 'confirmar_mudanca', opcoes: ['Pode alterar', 'Mudar o troco', 'Deixar como estava'] } });
    expect(ultimo().texto).toBe(
      ['Mudança no pedido nº 57', '➕ 1 Batata de teste — R$ 12,00', 'Total: R$ 45,00 → R$ 57,00', 'Troco para R$ 100,00 (novo)', '', 'Confere a mudança 👇'].join('\n'),
    );
    expect((await q(`select itens from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]))[0].itens).toEqual([]);

    // "Pode alterar": a MESMA alteração da equipe — o pedido, a venda (com o preço que o cliente conferiu), a cozinha.
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
    expect(ultimo().texto).toBe('✅ Pronto! Pedido nº 57 alterado.\nTotal: R$ 57,00 · troco para R$ 100,00.');
    expect((await q(`select total::float8 as total, troco_para::float8 as troco, alterado from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ total: 57, troco: 100, alterado: true });
    expect(await daVenda(p.comandaId)).toEqual([
      { descricao: 'Suco de teste', quantidade: 1, preco: 7 },
      { descricao: 'X-Bacon de teste', quantidade: 1, preco: 32 },
      { descricao: 'Batata de teste', quantidade: 1, preco: 12 },
    ]);
    const [a] = await alteracoes(p.id);
    expect(a).toMatchObject({ origem: 'robo', situacao: 'aplicada', por_nome: 'Robô do WhatsApp', por_id: null, pedido_do_cliente: '➕ 1 Batata de teste — R$ 12,00' });
    const itensDoCartao = await q(
      `select i.descricao, i.status from producao_pedido_item i join producao_pedido p on p.id = i.pedido_id where p.comanda_id = $1 order by i.descricao`,
      [p.comandaId],
    );
    expect(itensDoCartao).toContainEqual({ descricao: 'Batata de teste', status: 'novo' });
    expect((await q(`select count(*)::int as n from impressao_job where comanda_id = $1 and conteudo like '%@CBD4 ALTERADO%'`, [p.comandaId]))[0].n).toBeGreaterThan(0);

    // O "Pode alterar" repetido (a IA chamou de novo) não muda outra vez nem manda outra mensagem.
    const n = enviados.length;
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: true, jaFeita: true });
    expect(enviados).toHaveLength(n);
    expect(await alteracoes(p.id)).toHaveLength(1);

    // C15 (decisão do dono, 01/12/2026): sem limite por pedido — a segunda mudança passa pela conferência de novo e grava
    // a segunda alteração (antes, a 3A de 03/11 mandava a segunda para a equipe).
    const depois: any = ((await robo.ver(c)) as any).pedidoFeito;
    expect(depois).toMatchObject({ podeMudar: true, total: 'R$ 57,00' });
    const suco = depois.itens.find((i: any) => String(i.item).includes('Suco')).linha;
    r = await robo.mexerNosItens(c, { acao: 'pedido_tirar', linha: suco });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca' } });
    expect(await alteracoes(p.id)).toHaveLength(1);
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
    expect((await q(`select total::float8 as total, troco_para::float8 as troco from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ total: 50, troco: 100 });
    expect((await daVenda(p.comandaId)).map((x: any) => x.descricao).sort()).toEqual(['Batata de teste', 'X-Bacon de teste']);
    expect((await alteracoes(p.id)).filter((x: any) => x.situacao === 'aplicada')).toHaveLength(2);
  });

  // O DESEMPENHO DO ATENDENTE (fase D1 — protótipo `regem-desempenho-atendente.html`): os números de negócio por loja saem do
  // que esta spec já grava de verdade (a mudança pelo robô, a trava da conferência, o pedido e o carrinho do robô).
  it('desempenho do atendente (D1): os pedidos do robô, as mudanças por tipo, o cancelamento pelo cliente e o funil — por loja', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    const c = await l.ctx();
    await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
    await roboComTrava.definirPagamento(c, { troco: 'R$ 100' });
    expect(await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' })).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
    // o pedido que o robô registrou (a marca do registro) e outro, cancelado pelo cliente pelo atendente
    await q(`update pedido_externo set client_ref = 'robo-whatsapp-' || gen_random_uuid()::text where id = $1`, [p.id]);
    const outro = await pedidoAceito(l, { numero: '58' });
    await q(`update pedido_externo set status = 'cancelado', cancelado_em = now(), motivo_cancelamento = 'Cancelado pelo cliente (WhatsApp): imprevisto' where id = $1`, [outro.id]);
    const j = { de: new Date(Date.now() - 3600_000).toISOString(), ate: new Date(Date.now() + 60_000).toISOString() };
    const n = await negocioDoAtendente(db, l.t, l.u, j);
    expect(n.pedidos).toEqual({ quantos: 1, centavos: 5700 }); // o total depois da batata (R$ 57,00)
    expect(n.mudancas).toEqual({ total: 1, itens: 1, troco: 1, endereco: 0, observacao: 0, tipo: 0 });
    expect(n.cancelamentos).toBe(1);
    const travas = await q(`select situacao from pedido_trava where tenant_id = $1`, [l.t]);
    expect(n.funil).toEqual({
      enviadas: travas.length,
      confirmadas: travas.filter((x: any) => x.situacao === 'confirmada').length,
      desistiu: 0,
      venceu: 0,
      liberadas: 0,
    });
    expect(n.funil.enviadas).toBeGreaterThan(0);
    // de outra loja (V4): nada; de toda a empresa (o presidente em "todas"): o mesmo desta loja
    const outraLoja = (await q(`insert into unidade (tenant_id, nome) values ($1,'Outra loja') returning id`, [l.t]))[0].id as string;
    expect(await negocioDoAtendente(db, l.t, outraLoja, j)).toMatchObject({ pedidos: { quantos: 0 }, mudancas: { total: 0 }, cancelamentos: 0, funil: { enviadas: 0 } });
    expect(await negocioDoAtendente(db, l.t, null, j)).toEqual(n);
    // fora do período: nada
    const antes = { de: new Date(Date.now() - 7200_000).toISOString(), ate: new Date(Date.now() - 3600_000).toISOString() };
    expect((await negocioDoAtendente(db, l.t, l.u, antes)).mudancas.total).toBe(0);
    // as listas das gavetas: o MESMO conjunto do número (a mudança e o cancelamento; o pedido do robô, nunca o cancelado)
    const mud: any = await listaDoAtendente(db, l.t, l.u, j, 'mudancas');
    expect(mud.total).toBe(n.mudancas.total + n.cancelamentos);
    expect(mud.itens.map((i: any) => i.tipo).sort()).toEqual(['cancelamento', 'mudanca']);
    expect(mud.itens.find((i: any) => i.tipo === 'mudanca').mudanca).toMatchObject({ itens: expect.any(Array), troco: expect.any(Object) });
    expect(mud.itens.find((i: any) => i.tipo === 'cancelamento')).toMatchObject({ id: outro.id, pedidoNumero: expect.any(String) });
    const ped: any = await listaDoAtendente(db, l.t, l.u, j, 'pedidos');
    expect(ped).toMatchObject({ total: 1, itens: [{ tipo: 'pedido', id: p.id, centavos: 5700 }] });
    expect((await listaDoAtendente(db, l.t, outraLoja, j, 'pedidos')).total).toBe(0);
    // os carrinhos do robô (da empresa): a mesma contagem da tabela
    const [car] = await q(`select count(*)::int as n, count(*) filter (where status = 'registrado')::int as r from robo_carrinho where tenant_id = $1`, [l.t]);
    expect(await carrinhosDoAtendente(db, l.t, j)).toMatchObject({ comecados: car.n, registrados: car.r });
  });

  it('ERR-1892: sem pedido do cardápio online, o pedido do Anota Aí desta conversa dá o motivo certo (a equipe); o de outro número, não', async () => {
    const l = await loja();
    const c = await l.ctx();
    const anotaAi = (telefone: string) =>
      q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, numero, tipo, status, cliente_nome, cliente_telefone, total)
         values ($1,$2,'anotaai',$3,'243',19,'entrega','confirmado','Cliente de teste',$4,40)`,
        [l.t, l.u, `e2e-${randomUUID()}`, telefone],
      );
    // O pedido do Anota Aí de OUTRO número: esta conversa não o vê — o motivo de sempre.
    await anotaAi(umCelular().slice(2));
    expect(await robo.mexerNosItens(c, { acao: 'pedido_tirar', linha: 1 })).toMatchObject({ ok: false, motivo: 'sem_pedido_feito' });
    // O desta conversa: qual é (o código e a senha), de onde veio, quem faz — e a equipe oferecida.
    await anotaAi(l.celular.slice(2));
    const r: any = await robo.mexerNosItens(c, { acao: 'pedido_tirar', linha: 1 });
    expect(r).toMatchObject({ ok: false, motivo: 'pedido_de_outro_canal', chamaEquipe: true, opcoes: expect.any(Array) });
    expect(r.mensagem).toContain('O pedido 243 (senha 19 na loja) veio pelo Anota Aí');
  });

  it('os itens do pedido feito vêm na ordem do resumo do cliente (não na do id); o pedido de OUTRO cliente nunca aparece', async () => {
    const l = await loja();
    const c = await l.ctx();
    // O pedido de outro número, na mesma loja: esta conversa não vê nem muda (a ficha assinada manda — V79).
    await pedidoAceito(l, { telefone: umCelular().slice(2), troco: 100 });
    expect(((await robo.ver(c)) as any).pedidoFeito).toBeUndefined();
    expect(await robo.mexerNosItens(c, { acao: 'pedido_tirar', linha: 1 })).toMatchObject({ ok: false, motivo: 'sem_pedido_feito' });
    // Quatro itens que nascem no mesmo instante: a numeração é a da lista do pedido (pelo id, só 1 chance em 24).
    const it4 = (produtoId: string, descricao: string, preco: number) => ({ produtoId, descricao, quantidade: 1, precoUnitario: preco, opcaoIds: [] });
    await pedidoAceito(l, {
      troco: 100,
      itens: [it4(l.suco, 'Suco de teste', 7), it4(l.xbacon, 'X-Bacon de teste', 32), it4(l.agua, 'Água de teste', 3), it4(l.batata, 'Batata de teste', 14)],
    });
    const v: any = await robo.ver(c);
    expect(v.pedidoFeito.itens.map((i: any) => `${i.linha}. ${i.item}`)).toEqual([
      '1. 1x Suco de teste',
      '2. 1x X-Bacon de teste',
      '3. 1x Água de teste',
      '4. 1x Batata de teste',
    ]);
    // E a ação usa a MESMA numeração: "tirar o 3" é a Água.
    const r: any = await robo.mexerNosItens(c, { acao: 'pedido_tirar', linha: 3 });
    expect(r.ok).toBe(true);
    expect(ultimo().texto).toContain('➖ 1 Água de teste — R$ 3,00');
  });

  it('tirar: o item pronto na cozinha fica; tirar só parte repete o item pelo preço pago; o troco que cobre continua', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { sucos: 2, troco: 100 });
    const c = await l.ctx();
    // O cartão da cozinha ficou pronto: nada dele sai por aqui.
    await q(`update producao_pedido set status = 'pronto' where comanda_id = $1`, [p.comandaId]);
    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_tirar', produto: 'suco' });
    expect(r).toMatchObject({ ok: false, motivo: 'item_pronto', chamaEquipe: true });
    expect(enviados).toHaveLength(0);
    // De volta ao preparo: "tira um dos sucos" = o item fica com 1, pelo preço que o cliente já pagou.
    await q(`update producao_pedido set status = 'preparo' where comanda_id = $1`, [p.comandaId]);
    r = await robo.mexerNosItens(c, { acao: 'pedido_tirar', produto: 'suco', quantidade: 1 });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca' } });
    expect(ultimo().texto).toBe(
      ['Mudança no pedido nº 57', '🔄 2 Suco de teste → 1 Suco de teste', 'Total: R$ 52,00 → R$ 45,00', 'Troco para R$ 100,00 (continua)', '', 'Confere a mudança 👇'].join('\n'),
    );
    // "Mudar o troco": o Regem pergunta o troco (o de agora ainda cobre — sem o "não cobre").
    r = await robo.mexerNosItens(c, { acao: 'troco_da_mudanca' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'troco_da_mudanca', opcoes: ['R$ 50', 'R$ 100', 'Não preciso de troco'] } });
    expect(ultimo().texto.endsWith('Total: R$ 52,00 → R$ 45,00\n\nVai precisar de troco para quanto?')).toBe(true);
    // O botão "Pode alterar" da conferência ANTERIOR, tocado no meio da troca do troco: não muda nada — o troco pedido
    // primeiro (o troco de antes cobriria; só a conferência protege aqui).
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r.proximo.campo).toBe('troco_da_mudanca');
    expect(await alteracoes(p.id)).toHaveLength(0);
    r = await robo.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: 'R$ 30' });
    expect(r).toMatchObject({ ok: false, motivo: 'troco', mensagem: 'O troco para R$ 30,00 não cobre o valor novo (R$ 45,00): peça outro valor.' });
    r = await robo.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: '50' });
    expect(r.proximo.campo).toBe('confirmar_mudanca');
    expect(ultimo().texto).toContain('Troco para R$ 50,00 (novo)');
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
    expect(ultimo().texto).toBe('✅ Pronto! Pedido nº 57 alterado.\nTotal: R$ 45,00 · troco para R$ 50,00.');
    expect(await daVenda(p.comandaId)).toEqual([
      { descricao: 'X-Bacon de teste', quantidade: 1, preco: 32 },
      { descricao: 'Suco de teste', quantidade: 1, preco: 7 },
    ]);
  });

  it('pago pelo link: TODA mudança vai para a equipe (4A); no vale-refeição (sem troco) a conferência vem sem "Mudar o troco"', async () => {
    const l = await loja();
    const pago = await pedidoAceito(l, { troco: null, pagoOnline: true, pagamentos: [{ rotulo: 'pix', valor: 45, prepago: true }] });
    const c = await l.ctx();
    expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeMudar: false, motivo: 'pago', chamaEquipe: true });
    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    expect(r).toMatchObject({ ok: false, motivo: 'pago', chamaEquipe: true });
    // Também a que não mexe no valor (a observação).
    r = await robo.mexerNosItens(c, { acao: 'pedido_trocar', linha: 1, observacao: 'sem cebola' });
    expect(r).toMatchObject({ ok: false, motivo: 'pago', mensagem: 'O pedido nº 57 já foi pago pelo link: a mudança precisa de alguém da equipe.' });
    expect(l.doCliente()).toEqual([]);
    expect(await alteracoes(pago.id)).toHaveLength(0);

    // O mesmo cliente, outro pedido pago NA ENTREGA com vale-refeição (forma sem troco): o robô muda a observação.
    await q(`update pedido_externo set status = 'concluido' where id = $1`, [pago.id]);
    const p = await pedidoAceito(l, { troco: null, forma: 'vr', pagamentos: [{ rotulo: 'vr', valor: 45, prepago: false }] });
    r = await robo.mexerNosItens(c, { acao: 'pedido_trocar', linha: 1, observacao: 'sem cebola' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca', opcoes: ['Pode alterar', 'Deixar como estava'] } });
    expect(ultimo().texto).toBe(
      ['Mudança no pedido nº 57', '🔄 1 X-Bacon de teste → 1 X-Bacon de teste (sem cebola)', 'Total: R$ 45,00 (não muda)', '', 'Confere a mudança 👇'].join('\n'),
    );
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
    expect(ultimo().texto).toBe('✅ Pronto! Pedido nº 57 alterado.\nTotal: R$ 45,00.');
    expect((await q(`select observacao from comanda_item where comanda_id = $1 and descricao = 'X-Bacon de teste'`, [p.comandaId]))[0].observacao).toBe('sem cebola');
  });

  it('loja com servidor ligado: vai como "pedida"; o servidor da loja aplica com o preço conferido; a rotina avisa o cliente uma vez', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100 });
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l.t, l.u]);
    const c = await l.ctx();
    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
    expect(r.proximo.campo).toBe('confirmar_mudanca');
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: true, feito: 'mudança pedida ao servidor da loja (a decisão chega ao cliente por aqui)' });
    expect(ultimo().texto).toBe('Pedi a mudança à loja ⏳ Te confirmo aqui em instantes.');
    const [a] = await alteracoes(p.id);
    expect(a).toMatchObject({ origem: 'robo', situacao: 'pedida' });
    // O preço que o cliente conferiu viaja na pedida: o servidor da loja cobra o mesmo (não o preço cheio).
    expect(a.pedido.adicionar[0]).toMatchObject({ produtoId: l.batata, precoUnitario: 12 });
    expect((await q(`select count(*)::int as n from edge_comando where tenant_id = $1 and comando = 'alterar_pedido'`, [l.t]))[0].n).toBe(1);
    // Enquanto a loja decide, o robô não começa outra mudança — e a rotina ainda não tem o que avisar.
    expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeMudar: false, motivo: 'uma_por_vez' });
    enviados.length = 0;
    await robo.avisarDecisoesDasMudancas();
    expect(l.doCliente()).toEqual([]);

    // O servidor da loja aplica a pedida (o mesmo `alterar`, com o preço que veio do robô).
    expect(
      await delivery.aplicarAlteracaoPedida({
        id: a.id, tenantId: l.t, pedidoId: p.id, porId: null, porNome: a.por_nome, origem: 'robo', pedido: a.pedido, pedidoDoCliente: a.pedido_do_cliente, createdAt: new Date(),
      }),
    ).toEqual({ aplicada: true, motivo: null });
    expect((await daVenda(p.comandaId)).find((i: any) => i.descricao === 'Batata de teste')).toMatchObject({ preco: 12 });

    // A decisão chega ao cliente pela rotina da nuvem — uma vez só, também no pior caso de duas réplicas da API: a 2ª
    // lê a mudança ANTES de a 1ª marcar "avisada" e só grava depois que a 1ª terminou (a marca é condicional — V24/V42).
    enviados.length = 0;
    let leuB!: () => void;
    let liberarB!: () => void;
    const bLeu = new Promise<void>((r) => (leuB = r));
    const portaoB = new Promise<void>((r) => (liberarB = r));
    let leiturasB = 0;
    const dbB = new Proxy(db, {
      get(alvo: any, chave) {
        if (chave !== 'execute') return alvo[chave];
        return async (consulta: any) => {
          const r = await alvo.execute(consulta);
          if (leiturasB++ === 0) {
            leuB();
            await portaoB;
          }
          return r;
        };
      },
    });
    const replicaB = new RoboPedidoService(dbB, cardapio, whats, oficial, delivery, atendimento);
    const b = replicaB.avisarDecisoesDasMudancas();
    await bLeu;
    await robo.avisarDecisoesDasMudancas();
    liberarB();
    await b;
    expect(l.doCliente()).toEqual([{ para: l.celular, texto: '✅ A loja confirmou: pedido nº 57 alterado.\nTotal: R$ 57,00 · troco para R$ 100,00.' }]);
    await robo.avisarDecisoesDasMudancas();
    expect(l.doCliente()).toHaveLength(1);
  });

  it('servidor da loja numa versão que ainda não aplica: o robô oferece a equipe ANTES da conferência (nada sai para o cliente)', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100 });
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.12')`, [l.t, l.u]);
    const c = await l.ctx();
    expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeMudar: false, motivo: 'loja_sem_versao', chamaEquipe: true });
    const r: any = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    expect(r).toMatchObject({ ok: false, motivo: 'loja_sem_versao', chamaEquipe: true, opcoes: ['Sim, quero ajuda', 'Não, obrigado'] });
    expect(l.doCliente()).toEqual([]);
    expect(await alteracoes(p.id)).toHaveLength(0);
    // O servidor atualizado (1.30.13): a mesma conversa já pode mudar.
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l.t, l.u]);
    expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeMudar: true });
  });

  it('a loja recusou: o cliente ouve "não conseguiu" com a oferta da equipe; a loja não respondeu: avisa e chama a equipe', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100 });
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l.t, l.u]);
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    // Recusada pelo servidor da loja (o motivo é da equipe: não vai ao cliente).
    await q(`update pedido_alteracao set situacao = 'recusada', motivo = 'O pedido mudou de situação' where pedido_id = $1`, [p.id]);
    enviados.length = 0;
    await robo.avisarDecisoesDasMudancas();
    expect(l.doCliente()).toEqual([
      { para: l.celular, texto: 'A loja não conseguiu mudar o pedido nº 57 agora. Quer ajuda de alguém da equipe?', opcoes: ['Sim, quero ajuda', 'Não, obrigado'] },
    ]);
    expect(chamados.filter((x) => x.tenantId === l.t)).toEqual([]);

    // Outra tentativa, que o servidor da loja não responde a tempo (a validade + a margem do sincronismo).
    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_tirar', linha: 2 });
    expect(r.ok).toBe(true);
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r.feito).toContain('pedida');
    await q(`update pedido_alteracao set created_at = now() - interval '9 minutes' where pedido_id = $1 and situacao = 'pedida'`, [p.id]);
    enviados.length = 0;
    await robo.avisarDecisoesDasMudancas();
    expect(l.doCliente()).toEqual([
      { para: l.celular, texto: 'A loja não respondeu à mudança do pedido nº 57. Já chamei alguém da equipe — te respondem aqui em instantes 🙋' },
    ]);
    expect(chamados.filter((x) => x.tenantId === l.t)).toEqual([
      expect.objectContaining({
        tenantId: l.t,
        unidadeId: l.u,
        tipo: 'mudanca',
        telefone: l.celular,
        pedidoNumero: '57',
        pedidoId: p.id,
        resumo: expect.objectContaining({ motivo: 'a loja não respondeu à mudança do pedido nº 57 pedida pelo robô', quer: '➖ 1 Suco de teste — R$ 7,00' }),
      }),
    ]);
  });

  // A noite de 23/12/2026: o servidor da loja aplicou cada mudança em segundos e confirmou o comando, mas no pico a decisão subiu
  // pelo sincronismo depois dos 8 minutos — e o cliente ouvia "a loja não respondeu" (9 de 9 em quatro dias).
  it('o servidor da loja já executou: aos 9 minutos nada sai e a decisão que sobe depois é a que o cliente ouve; sem decisão em 30, a equipe', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100 });
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l.t, l.u]);
    const c = await l.ctx();
    const executar = () => q(`update edge_comando set status = 'executado', executado_em = now() where tenant_id = $1 and comando = 'alterar_pedido' and status = 'pendente'`, [l.t]);
    await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    expect((await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' })).feito).toContain('pedida');
    await executar();
    await q(`update pedido_alteracao set created_at = now() - interval '9 minutes' where pedido_id = $1 and situacao = 'pedida'`, [p.id]);
    enviados.length = 0;
    await robo.avisarDecisoesDasMudancas();
    expect(l.doCliente()).toEqual([]);
    expect(chamados.filter((x) => x.tenantId === l.t)).toEqual([]);
    // A decisão sobe: o cliente ouve a confirmação, não o "não respondeu".
    await q(`update pedido_alteracao set situacao = 'aplicada' where pedido_id = $1 and situacao = 'pedida'`, [p.id]);
    await robo.avisarDecisoesDasMudancas();
    expect(l.doCliente()).toHaveLength(1);
    expect(l.doCliente()[0].texto).toContain('A loja confirmou: pedido nº 57 alterado.');

    // Executada, mas a decisão não sobe em 30 minutos: aí sim, "não respondeu" e a equipe.
    await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    expect((await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' })).feito).toContain('pedida');
    await executar();
    await q(`update pedido_alteracao set created_at = now() - interval '31 minutes' where pedido_id = $1 and situacao = 'pedida'`, [p.id]);
    enviados.length = 0;
    await robo.avisarDecisoesDasMudancas();
    expect(l.doCliente()).toEqual([
      { para: l.celular, texto: 'A loja não respondeu à mudança do pedido nº 57. Já chamei alguém da equipe — te respondem aqui em instantes 🙋' },
    ]);
    expect(chamados.filter((x) => x.tenantId === l.t)).toHaveLength(1);
  });

  it('ERR-1909: o "novo" que o servidor da loja já aceitou não está "chegando à loja" — está entrando no sistema, sem a equipe', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100, semAviso: true });
    // Como na noite de 23/12/2026: aceito na loja, o aviso "pedido aceito" já saiu pela nuvem, e a situação aqui ainda é "novo".
    await q(`update pedido_externo set status = 'novo' where id = $1`, [p.id]);
    const c = await l.ctx();
    const visao = async () => ((await robo.ver(c)) as any).pedidoFeito;
    // Sem o aviso do aceite: "está chegando", como antes — e já dá para pedir a mudança (ERR-2107).
    let v = await visao();
    expect(v).toMatchObject({ podeMudar: true, situacao: 'recebido' });
    expect(v.estaEntrando).toContain('está chegando à loja agora');
    // O aviso passou por aqui, mas a loja não tem o servidor ligado: quem aceita é a nuvem, e o pedido ainda não muda.
    await q(`insert into pedido_envio (tenant_id, pedido_id, destino, acao, resultado) values ($1, $2, 'cliente_whatsapp', 'confirmado', 'nao_enviado')`, [
      l.t,
      p.id,
    ]);
    // O que ele ouve de "cadê" é o que já leu no aviso: em produção.
    v = await visao();
    expect(v).toMatchObject({ podeMudar: true, situacao: 'em produção' });
    expect(v.estaEntrando).toContain('está chegando à loja agora');
    // Com o servidor da loja ligado: aceito lá (qualquer resultado do aviso vale), subindo pelo sync.
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l.t, l.u]);
    v = await visao();
    expect(v).toMatchObject({ podeMudar: true, situacao: 'em produção' });
    expect(v.estaEntrando).toContain('A loja já aceitou o pedido nº 57 e ele está entrando no sistema agora');
    expect(v.estaEntrando).not.toMatch(/chegando|não aceita/);
    const r: any = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    expect(r).toMatchObject({ ok: true, anotada: true });
    expect(r.opcoes).toBeUndefined();
    expect(await alteracoes(p.id)).toHaveLength(0);
    expect(chamados.filter((x) => x.tenantId === l.t)).toEqual([]);
    // A situação sobe: muda por aqui.
    await q(`update pedido_externo set status = 'confirmado' where id = $1`, [p.id]);
    expect(await visao()).toMatchObject({ podeMudar: true, situacao: 'em produção' });
  });

  // As noites de 26 a 28/12/2026: quatro clientes pediram o troco 15 a 50 segundos depois de pedir e ouviram "mande de novo daqui a
  // pouquinho"; um não voltou, e o entregador saiu sem o troco.
  it('a mudança pedida segundos depois do pedido: o Regem espera ele entrar e manda a conferência; o de minutos atrás não espera', async () => {
    expect(esperaDeFabrica).toEqual({ totalMs: 40_000, cadaMs: 3_000, ateMin: 3 }); // cabe nos 75 s da resposta
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100, semAviso: true });
    await q(`update pedido_externo set status = 'novo' where id = $1`, [p.id]);
    const c = await l.ctx();
    RoboPedidoService.ESPERA_DE_ENTRAR = { totalMs: 6_000, cadaMs: 150, ateMin: 3 };
    try {
      const mudou = robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
      await new Promise((ok) => setTimeout(ok, 700));
      expect(l.doCliente()).toHaveLength(0); // ainda esperando
      await q(`update pedido_externo set status = 'confirmado' where id = $1`, [p.id]);
      expect(await mudou).toMatchObject({ ok: true });
      expect(ultimo().texto).toContain('Mudança no pedido nº 57');

      // Não entrou no tempo da espera: a mudança fica anotada (ERR-2107).
      await robo.mexerNosItens(c, { acao: 'desistir_da_mudanca' });
      await q(`update pedido_externo set status = 'novo' where id = $1`, [p.id]);
      RoboPedidoService.ESPERA_DE_ENTRAR = { totalMs: 500, cadaMs: 150, ateMin: 3 };
      expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' })).toMatchObject({ ok: true, anotada: true });

      // Feito há mais de 3 minutos e ainda "novo" (a loja que aceita à mão): responde na hora, sem segurar o cliente.
      await q(`update pedido_externo set criado_em = now() - interval '4 minutes' where id = $1`, [p.id]);
      RoboPedidoService.ESPERA_DE_ENTRAR = { totalMs: 60_000, cadaMs: 20_000, ateMin: 3 };
      const antes = Date.now();
      expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' })).toMatchObject({ ok: true, anotada: true });
      expect(Date.now() - antes).toBeLessThan(10_000);
    } finally {
      RoboPedidoService.ESPERA_DE_ENTRAR = { ...esperaDeFabrica, totalMs: 0 };
    }
  });

  // ── a noite de 29/12/2026 (ERR-2106 e ERR-2107): duas clientes pediram o troco logo depois de pedir. Uma ouviu que não dava porque
  //    não havia "mudança aberta"; a outra esperou os 40 segundos, o pedido ainda subia da loja, e a mudança se perdeu.
  const mudancaDe = async (l: Loja) =>
    (await q(`select mudanca from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]))[0]?.mudanca ?? null;
  const casosDe = (l: Loja) => chamados.filter((x) => x.tenantId === l.t);

  it('ERR-2106: "troco pra 50" sozinho, com o pedido já feito, é a mudança do troco; quem paga no cartão não troca a forma sem dizer o valor', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: null }); // R$ 45,00 em dinheiro, sem troco
    const c = await l.ctx();
    expect(await robo.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: 'Troco pra 50' })).toMatchObject({ ok: true });
    expect(l.doCliente()).toHaveLength(1);
    expect(ultimo().texto).toContain('50,00');
    expect(ultimo().opcoes).toEqual(['Pode alterar', 'Deixar como estava']);
    expect(await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' })).toMatchObject({ ok: true });
    expect((await q(`select troco_para::float8 as troco from pedido_externo where id = $1`, [p.id]))[0].troco).toBe(50);
    // O que já está assim, o valor que não se lê e a nota que não cobre: cada um com a resposta dele, sem mudar nada.
    expect(await robo.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: '50' })).toMatchObject({ ok: false, motivo: 'igual' });
    expect(await robo.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: 'uma nota grande' })).toMatchObject({ ok: false, motivo: 'troco' });

    const l2 = await loja();
    await pedidoAceito(l2, { forma: 'Cartão', pagamentos: [{ rotulo: 'Cartão', valor: 45, prepago: false }] });
    const c2 = await l2.ctx();
    expect(await robo.mexerNosItens(c2, { acao: 'troco_da_mudanca', observacao: 'não preciso' })).toMatchObject({ ok: false, motivo: 'sem_mudanca' });
    expect(l2.doCliente()).toEqual([]);
    // Sem pedido nenhum: a recusa de sempre.
    const l3 = await loja();
    expect(await robo.mexerNosItens(await l3.ctx(), { acao: 'troco_da_mudanca', observacao: '50' })).toMatchObject({ ok: false, motivo: 'sem_mudanca' });
  });

  it('ERR-2107: o pedido demorou a entrar — a mudança fica anotada e a rotina manda a conferência quando ele entra, uma vez só', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: null, semAviso: true });
    await q(`update pedido_externo set status = 'novo' where id = $1`, [p.id]);
    const c = await l.ctx();
    const r: any = await robo.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: '100' });
    expect(r).toMatchObject({ ok: true, anotada: true });
    expect(r.orientacao).toContain('anotou');
    expect(((await robo.ver(c)) as any).pedidoFeito.mudancaAnotada).toMatchObject({ mudanca: 'o troco: 100' });
    // Ainda entrando: a rotina não mexe. Dita de novo, com outro valor: vale a última.
    await robo.fazerAsMudancasQueEsperavam();
    expect(l.doCliente()).toEqual([]);
    expect(await robo.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: '50' })).toMatchObject({ ok: true, anotada: true });
    // Outra mudança enquanto espera: uma de cada vez, sem perder a primeira.
    expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' })).toMatchObject({ ok: false, motivo: 'uma_por_vez', chamaEquipe: false });
    expect((await mudancaDe(l)).esperaEntrar.dto.observacao).toBe('50');

    await q(`update pedido_externo set status = 'confirmado' where id = $1`, [p.id]);
    await Promise.all([robo.fazerAsMudancasQueEsperavam(), robo.fazerAsMudancasQueEsperavam()]);
    expect(l.doCliente()).toHaveLength(1);
    expect(ultimo().texto).toContain('50,00');
    expect(ultimo().opcoes).toEqual(['Pode alterar', 'Deixar como estava']);
    expect(await mudancaDe(l)).not.toHaveProperty('esperaEntrar');
    expect(await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' })).toMatchObject({ ok: true });
    expect((await q(`select troco_para::float8 as troco from pedido_externo where id = $1`, [p.id]))[0].troco).toBe(50);
    expect(casosDe(l)).toEqual([]);
  });

  it('ERR-2107: o endereço dito com o pedido entrando é conferido na hora e fica anotado; entrou, a conferência sai com a taxa da área', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100, semAviso: true });
    await q(`update pedido_externo set status = 'novo' where id = $1`, [p.id]);
    const c = await l.ctx();
    expect(await robo.mexerNosItens(c, { acao: 'pedido_endereco' })).toMatchObject({ ok: true, proximo: { campo: 'endereco_da_mudanca' } });
    // O bairro que a loja não atende é dito já, sem esperar o pedido.
    expect(await robo.definirEntrega(c, { rua: 'Rua Ipê', numero: '45', bairro: 'Bairro que não existe' })).toMatchObject({ ok: false });
    // Sem o complemento, pergunta — como no pedido.
    expect(await robo.definirEntrega(c, { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América' })).toMatchObject({ proximo: { campo: 'referencia_da_mudanca' } });
    expect(await robo.definirEntrega(c, { referencia: 'casa azul' })).toMatchObject({ ok: true, anotada: true });
    expect(l.doCliente()).toEqual([]);
    await q(`update pedido_externo set status = 'confirmado' where id = $1`, [p.id]);
    await robo.fazerAsMudancasQueEsperavam();
    expect(l.doCliente()).toHaveLength(1);
    expect(ultimo().texto).toContain('Rua Ipê, 45');
    expect(ultimo().texto).toContain('Jardim América');
    expect(await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' })).toMatchObject({ ok: true });
    expect((await q(`select endereco_rua, endereco_numero, endereco_referencia, taxa_entrega::float8 as taxa from pedido_externo where id = $1`, [p.id]))[0]).toEqual({
      endereco_rua: 'Rua Ipê',
      endereco_numero: '45',
      endereco_referencia: 'casa azul',
      taxa: 8,
    });
  });

  it('ERR-2107: o que a rotina não consegue fazer vai para a equipe, com o que o cliente quer; o cancelado e a desistência saem sem aviso', async () => {
    const anotar = async (o: { status?: string; velha?: boolean } = {}) => {
      const l = await loja();
      const p = await pedidoAceito(l, { troco: 100, semAviso: true });
      await q(`update pedido_externo set status = 'novo' where id = $1`, [p.id]);
      const c = await l.ctx();
      expect(await robo.mexerNosItens(c, { acao: 'pedido_tirar', linha: 2 })).toMatchObject({ ok: true, anotada: true });
      if (o.status) await q(`update pedido_externo set status = $2 where id = $1`, [p.id, o.status]);
      if (o.velha) await q(`update robo_carrinho set mudanca = jsonb_set(mudanca, '{esperaEntrar,criadaEm}', to_jsonb(now() - interval '21 minutes')) where tenant_id = $1`, [l.t]);
      return { l, p, c };
    };
    // Não entrou em 20 minutos.
    const velha = await anotar({ velha: true });
    // Saiu para a entrega antes de a rotina passar: item não muda mais.
    const saiu = await anotar({ status: 'despachado' });
    const cancelada = await anotar({ status: 'cancelado' });
    const desistiu = await anotar();
    expect(await robo.mexerNosItens(desistiu.c, { acao: 'desistir_da_mudanca' })).toMatchObject({ ok: true, feito: expect.stringContaining('mudança desfeita') });
    await q(`update pedido_externo set status = 'confirmado' where id = $1`, [desistiu.p.id]);
    // Alguém da equipe já está na conversa: o caso recebe o que falta, e o Regem não fala por cima.
    const comAEquipe = await anotar({ status: 'confirmado' });
    await q(
      `insert into robo_pausa (tenant_id, telefone, telefone_chave, ate, motivo) values ($1, $2, $3, now() + interval '1 hour', 'atendente')`,
      [comAEquipe.l.t, comAEquipe.l.celular, comAEquipe.l.celular.slice(2)],
    );
    await robo.fazerAsMudancasQueEsperavam();
    await robo.fazerAsMudancasQueEsperavam();

    for (const [x, motivo] of [
      [velha, 'não entrou no sistema em 20 minutos'],
      [saiu, 'já saiu para a entrega'],
    ] as const) {
      expect(casosDe(x.l)).toHaveLength(1);
      expect(casosDe(x.l)[0]).toMatchObject({ tipo: 'mudanca', pedidoId: x.p.id, pedidoNumero: '57', resumo: { quer: 'tirar o item 2' } });
      expect(casosDe(x.l)[0].resumo.motivo).toContain(motivo);
      expect(x.l.doCliente()).toHaveLength(1);
      expect(x.l.doCliente()[0].texto).toContain('Já chamei alguém da equipe');
    }
    for (const x of [cancelada, desistiu]) {
      expect(casosDe(x.l)).toEqual([]);
      expect(x.l.doCliente()).toEqual([]);
      expect(await mudancaDe(x.l)).toBeNull();
    }
    expect(comAEquipe.l.doCliente()).toEqual([]);
    expect(casosDe(comAEquipe.l)).toHaveLength(1);
    expect(casosDe(comAEquipe.l)[0].resumo.motivo).toContain('a conversa já está com a equipe');

    // Com o atendimento de verdade, o caso cala o robô — e o cliente fica sabendo assim mesmo (V83).
    const deVerdade = await anotar({ status: 'despachado' });
    await roboComEquipe.fazerAsMudancasQueEsperavam();
    expect(await q(`select tipo, status, pedido_id from atendimento_chamado where tenant_id = $1`, [deVerdade.l.t])).toEqual([
      { tipo: 'mudanca', status: 'aberto', pedido_id: deVerdade.p.id },
    ]);
    expect(deVerdade.l.doCliente()).toHaveLength(1);
    expect(deVerdade.l.doCliente()[0].texto).toContain('Já chamei alguém da equipe');
  });

  it('ERR-2107: a mudança nova não apaga a anotada; o pedido entrou e o cliente repetiu — vale a de agora, uma conferência só', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100, semAviso: true });
    await q(`update pedido_externo set status = 'novo' where id = $1`, [p.id]);
    const c = await l.ctx();
    expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' })).toMatchObject({ ok: true, anotada: true });
    // Abre a do endereço enquanto espera: a da água continua guardada.
    expect(await robo.mexerNosItens(c, { acao: 'pedido_endereco' })).toMatchObject({ ok: true });
    expect((await mudancaDe(l)).esperaEntrar.dto.produto).toBe('agua');
    // O pedido entra; a conferência aberta há pouco segura a rotina (a nova passaria por cima dela).
    await q(`update pedido_externo set status = 'confirmado' where id = $1`, [p.id]);
    await robo.fazerAsMudancasQueEsperavam();
    expect(l.doCliente()).toEqual([]);
    // O cliente repete a da água: vale a de agora, e a guardada sai.
    expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' })).toMatchObject({ ok: true });
    expect(l.doCliente()).toHaveLength(1);
    expect(await mudancaDe(l)).not.toHaveProperty('esperaEntrar');
    await robo.fazerAsMudancasQueEsperavam();
    expect(l.doCliente()).toHaveLength(1);
  });

  it('ERR-2107: o que não daria nem com o pedido na loja volta com o motivo na hora, sem prometer', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { pagamentos: [{ rotulo: 'Pix', valor: 45, prepago: true }], pagoOnline: true, semAviso: true });
    await q(`update pedido_externo set status = 'novo', pago = true where id = $1`, [p.id]);
    const c = await l.ctx();
    const r: any = await robo.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: '50' });
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty('anotada');
    expect(await mudancaDe(l)).toBeNull();
  });

  // A noite de 27/12/2026: a Coca entrou, o total subiu, e o atendente voltou atrás porque a lista de itens ainda não a mostrava.
  it('a mudança que já entrou vai com o pedido, com o desfecho; a da equipe e a de outro pedido não vão', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100 });
    const c = await l.ctx();
    const visao = async () => ((await robo.ver(c)) as any).pedidoFeito;
    expect(await visao()).not.toHaveProperty('mudancasDoCliente');
    expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' })).toMatchObject({ ok: true });
    expect(await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' })).toMatchObject({ ok: true });
    const [m, ...resto] = (await visao()).mudancasDoCliente;
    expect(resto).toEqual([]);
    expect(m.mudanca).toMatch(/gua/i);
    expect(m.pedidaAs).toMatch(/^\d\dh\d\d$/);
    expect(m.situacao).toContain('já entrou no pedido: o total do pedido já conta com ela');
    // A mudança que a equipe fez no painel não é "do cliente".
    await q(
      `insert into pedido_alteracao (id, tenant_id, pedido_id, origem, situacao, mudanca, pedido_do_cliente) values ($1,$2,$3,'equipe','aplicada','{}'::jsonb,'troca feita pela equipe')`,
      [randomUUID(), l.t, p.id],
    );
    expect((await visao()).mudancasDoCliente).toHaveLength(1);
  });

  // A noite de 24/12/2026: a luz caiu com o pedido já na loja. A nuvem não aceita mais por ela (`delivery/pedido-na-loja.ts`), e
  // quem pede para mudar ouviria "em 1 minuto dá para mudar por aqui" até o sinal voltar.
  it('ERR-1921: o "novo" que está no servidor da loja, com a loja sem sinal, é com a equipe; o sinal volta e muda por aqui', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100, semAviso: true });
    await q(`update pedido_externo set status = 'novo' where id = $1`, [p.id]);
    const envio = (destino: string, acao: string) =>
      q(`insert into pedido_envio (tenant_id, unidade_id, pedido_id, destino, acao, resultado) values ($1,$2,$3,$4,$5,'enviado')`, [l.t, l.u, p.id, destino, acao]);
    const c = await l.ctx();
    const visao = async () => ((await robo.ver(c)) as any).pedidoFeito;
    // A marca de uma loja que não tem (mais) servidor não vale nada: quem aceita é a nuvem.
    await envio('servidor_da_loja', 'na_loja');
    expect((await visao()).estaEntrando).toContain('está chegando à loja agora');
    await q(
      `insert into equipamento (tenant_id, unidade_id, nome, tipo, token, ativo, last_push_ts) values ($1,$2,'Servidor da loja','servidor_local',$3,true, now() - interval '1 hour')`,
      [l.t, l.u, randomUUID()],
    );
    const v = await visao();
    expect(v).toMatchObject({ podeMudar: false, motivo: 'loja_sem_sinal', chamaEquipe: true, situacao: 'recebido' });
    expect(v.mensagem).toContain('já está com a loja, mas o sistema dela está sem conexão agora');
    expect(await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' })).toMatchObject({ ok: false, motivo: 'loja_sem_sinal', chamaEquipe: true });
    expect(await alteracoes(p.id)).toHaveLength(0);
    // A nuvem avisou "pedido aceito" em nome da loja: para o cliente ele está em produção, como acabou de ler.
    await envio('cliente_whatsapp', 'confirmado');
    expect(await visao()).toMatchObject({ motivo: 'loja_sem_sinal', situacao: 'em produção' });
    // O sinal volta: é o aceite da loja subindo (ERR-1909); e, com ele aqui, muda.
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.22')`, [l.t, l.u]);
    const entrando = await visao();
    expect(entrando).toMatchObject({ podeMudar: true, situacao: 'em produção' });
    expect(entrando.estaEntrando).toContain('está entrando no sistema agora');
    await q(`update pedido_externo set status = 'confirmado' where id = $1`, [p.id]);
    expect(await visao()).toMatchObject({ podeMudar: true, situacao: 'em produção' });
  });

  it('o que o robô não muda volta com o motivo: desligado na loja, dois pedidos, já saiu; e o "Deixar como estava" desfaz (pela Evolution)', async () => {
    const l = await loja('evolution');
    const p = await pedidoAceito(l, { troco: 100 });
    const c = await l.ctx();
    // "Deixar como estava": a conferência sai (menu numerado), e o "Pode alterar" depois não acha mudança.
    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    expect(r.ok).toBe(true);
    expect(ultimo().texto).toContain('1) Pode alterar');
    r = await robo.mexerNosItens(c, { acao: 'desistir_da_mudanca' });
    expect(r).toMatchObject({ ok: true, feito: 'mudança desfeita: o pedido nº 57 continua como estava' });
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: false, motivo: 'sem_mudanca' });
    expect(await alteracoes(p.id)).toHaveLength(0);

    // A loja desligou "O robô faz mudanças simples".
    await q(`insert into robo_config (tenant_id, muda_pedido) values ($1, false) on conflict (tenant_id) do update set muda_pedido = false`, [l.t]);
    expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeMudar: false, motivo: 'desligado', chamaEquipe: true });
    r = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    expect(r).toMatchObject({ ok: false, motivo: 'desligado' });
    await q(`update robo_config set muda_pedido = true where tenant_id = $1`, [l.t]);

    // Dois pedidos em andamento do mesmo número: qual mudar, a equipe confere.
    const outro = await pedidoAceito(l, { troco: 100, numero: '58' });
    expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ numero: '58', podeMudar: false, motivo: 'dois_pedidos' });
    // O primeiro já saiu: o que sobra em andamento é o 58 — e, saindo também, não há o que mudar por aqui.
    await q(`update pedido_externo set status = 'concluido' where id = $1`, [p.id]);
    expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ numero: '58', podeMudar: true });
    await q(`update pedido_externo set status = 'despachado' where id = $1`, [outro.id]);
    r = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    expect(r).toMatchObject({ ok: false, motivo: 'saiu', chamaEquipe: true, mensagem: 'O pedido nº 58 já saiu para a entrega: não dá para mudar por aqui.' });
    expect(await alteracoes(outro.id)).toHaveLength(0);
  });

  // ── A MUDANÇA DE ENDEREÇO com o pedido em produção (PR 3b-1, decisão 8) ──────────────────────────────────────────────
  it('endereço em produção: o robô pede o endereço e a referência, confere com a taxa da área nova, e o "Pode alterar" muda o pedido sem chamar a cozinha', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    const c = await l.ctx();
    expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ endereco: 'Rua das Flores, 120 · Centro', podeMudarEndereco: true });

    // "Errei o endereço!": abre a mudança; o endereço novo vem pelo definir_entrega (nada sai ao cliente pelo Regem).
    let r: any = await robo.mexerNosItens(c, { acao: 'pedido_endereco' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'endereco_da_mudanca' } });
    r = await robo.definirEntrega(c, { rua: 'Rua Ipê', numero: '45', bairro: 'jardim america' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'referencia_da_mudanca', opcoes: ['Sem referência'] } });
    expect(l.doCliente()).toEqual([]);
    // O carrinho do pedido em montagem não ganhou entrega nenhuma (o endereço foi para a mudança).
    expect((await q(`select entrega from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]))[0].entrega).toBeNull();

    // A referência completa: a conferência com a entrega da área nova (Jardim R$ 8) e o troco que continua.
    r = await robo.definirEntrega(c, { referencia: 'casa azul, portão de ferro' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca', opcoes: ['Pode alterar', 'Mudar o troco', 'Deixar como estava'] } });
    expect(ultimo().texto).toBe(
      [
        'Mudança no pedido nº 57',
        '📍 Rua das Flores, 120 · Centro → Rua Ipê, 45 · Jardim América (casa azul, portão de ferro)',
        'Entrega: R$ 6,00 → R$ 8,00',
        'Total: R$ 45,00 → R$ 47,00',
        'Troco para R$ 50,00 (continua)',
        '',
        'Confere a mudança 👇',
      ].join('\n'),
    );
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
    expect(ultimo().texto).toBe('✅ Pronto! Pedido nº 57 alterado. A entrega vai para: Rua Ipê, 45 · Jardim América.\nTotal: R$ 47,00 · troco para R$ 50,00.');

    // O pedido: o endereço novo, a taxa da área nova e o total; o histórico do robô com o endereço (sem item).
    const [ped] = await q(
      `select endereco_rua, endereco_numero, endereco_bairro, endereco_referencia, taxa_entrega::float8 as taxa, total::float8 as total, cliente_id
         from pedido_externo where id = $1`,
      [p.id],
    );
    expect(ped).toMatchObject({ endereco_rua: 'Rua Ipê', endereco_numero: '45', endereco_bairro: 'Jardim América', endereco_referencia: 'casa azul, portão de ferro', taxa: 8, total: 47 });
    const [a] = await alteracoes(p.id);
    expect(a).toMatchObject({ origem: 'robo', situacao: 'aplicada', mudanca: { itens: [] } });
    expect(a.mudanca.endereco).toMatchObject({ para: 'Rua Ipê, 45 · Jardim América' });
    // A cozinha não é chamada (nada mudou para ela): nenhum cartão com o aviso, nenhuma via ALTERADO de produção.
    expect((await q(`select count(*)::int as n from producao_pedido where comanda_id = $1 and alterado_em is not null`, [p.comandaId]))[0].n).toBe(0);
    expect((await q(`select count(*)::int as n from impressao_job where comanda_id = $1 and via = 'producao' and conteudo like '%@CBD4 ALTERADO%'`, [p.comandaId]))[0].n).toBe(0);
    // O endereço novo entrou no cadastro do cliente (o próximo pedido já o oferece).
    expect((await q(`select logradouro, numero from cliente_endereco where cliente_id = $1`, [ped.cliente_id])).map((x: any) => `${x.logradouro}, ${x.numero}`)).toContain('Rua Ipê, 45');

    // C15 (01/12/2026): o endereço muda de novo (o cliente errou outra vez) — a conferência de novo, sem limite por pedido.
    r = await robo.mexerNosItens(c, { acao: 'pedido_endereco' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'endereco_da_mudanca' } });
    r = await robo.definirEntrega(c, { rua: 'Rua das Flores', numero: '120', bairro: 'centro' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'referencia_da_mudanca' } });
    r = await robo.definirEntrega(c, { referencia: 'Sem referência' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca' } });
    r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
    expect((await q(`select endereco_rua, taxa_entrega::float8 as taxa, total::float8 as total from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ endereco_rua: 'Rua das Flores', taxa: 6, total: 45 });
    expect((await alteracoes(p.id)).filter((x: any) => x.situacao === 'aplicada')).toHaveLength(2);
    // E a de item, depois das duas de endereço.
    r = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'agua' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca' } });
  });

  it('endereço: fora da área e pedido de retirada vão para a equipe; o endereço salvo pelo número vale; o frete grátis do pedido continua', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100 });
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'pedido_endereco' });
    let r: any = await robo.definirEntrega(c, { rua: 'Rua Longe', numero: '9', bairro: 'Barra da Tijuca', referencia: 'sem referência' });
    expect(r).toMatchObject({ ok: false, motivo: 'fora_da_area', chamaEquipe: true, opcoes: ['Sim, quero ajuda', 'Não, obrigado'] });
    expect(l.doCliente()).toEqual([]);
    // "Sem referência" fecha o endereço sem o passo da referência (e não grava a marca no pedido).
    r = await robo.definirEntrega(c, { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América', referencia: 'sem referência' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca' } });
    expect(ultimo().texto).toContain('📍 Rua das Flores, 120 · Centro → Rua Ipê, 45 · Jardim América\n');
    await robo.mexerNosItens(c, { acao: 'desistir_da_mudanca' });
    expect(await alteracoes(p.id)).toHaveLength(0);

    // O pedido de retirada não tem endereço para mudar: desde a C9 (01/12) ele VIRA ENTREGA por este caminho (antes, a equipe).
    await q(`update pedido_externo set status = 'concluido' where id = $1`, [p.id]);
    await pedidoAceito(l, { tipo: 'retirada', numero: '58', troco: 100 });
    r = await robo.mexerNosItens(c, { acao: 'pedido_endereco' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'endereco_da_mudanca' } });
    expect(r.feito).toContain('vai virar entrega');
  });

  it('endereço: o frete grátis que o pedido ganhou continua no endereço novo — a taxa conferida é a gravada (V74)', async () => {
    const l = await loja();
    // O pedido saiu com o frete grátis (a linha "frete" dos descontos) e a taxa zerada.
    const p = await pedidoAceito(l, { taxa: 0, troco: 100, descontos: [{ origem: 'frete', rotulo: 'Frete grátis', valor: 6, alvo: 'DELIVERY_FEE', quemBanca: 'loja' }] });
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'pedido_endereco' });
    const r: any = await robo.definirEntrega(c, { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América', referencia: 'portão azul' });
    expect(r.proximo.campo).toBe('confirmar_mudanca');
    expect(ultimo().texto).not.toContain('Entrega:');
    expect(ultimo().texto).toContain('Total: R$ 39,00 (não muda)');
    await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    // A gravação usa a taxa que o cliente conferiu (zero) — não a da lista de bairros (R$ 8).
    expect((await q(`select taxa_entrega::float8 as taxa, total::float8 as total from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ taxa: 0, total: 39 });
  });

  it('endereço na loja com servidor: a pedida leva o endereço e a taxa conferida; o servidor da loja aplica a mesma; a taxa que a TELA mandasse não vale', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 100 });
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l.t, l.u]);
    const c = await l.ctx();
    await robo.mexerNosItens(c, { acao: 'pedido_endereco' });
    await robo.definirEntrega(c, { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América', referencia: 'portão azul' });
    const r: any = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
    expect(r.feito).toContain('pedida');
    const [a] = await alteracoes(p.id);
    expect(a.pedido.endereco).toMatchObject({ rua: 'Rua Ipê', numero: '45', bairroId: l.jardim, referencia: 'portão azul', taxa: 8 });
    // O servidor da loja aplica com a taxa da pedida do robô.
    await delivery.aplicarAlteracaoPedida({
      id: a.id, tenantId: l.t, pedidoId: p.id, porId: null, porNome: a.por_nome, origem: 'robo', pedido: a.pedido, pedidoDoCliente: a.pedido_do_cliente, createdAt: new Date(),
    });
    expect((await q(`select endereco_rua, taxa_entrega::float8 as taxa from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ endereco_rua: 'Rua Ipê', taxa: 8 });
    enviados.length = 0;
    await robo.avisarDecisoesDasMudancas();
    expect(l.doCliente()).toEqual([
      { para: l.celular, texto: '✅ A loja confirmou: pedido nº 57 alterado. A entrega vai para: Rua Ipê, 45 · Jardim América.\nTotal: R$ 47,00 · troco para R$ 100,00.' },
    ]);

    // A tela (a equipe) não informa taxa: a que viesse no corpo sai — vale a do bairro do cadastro.
    await q(`delete from edge_heartbeat where tenant_id = $1`, [l.t]);
    const outro = await pedidoAceito(l, { troco: 100, numero: '59' });
    await delivery.alterar({ tenantId: l.t, colaboradorId: l.gestor, nome: 'Ana de teste', categoria: 'gerente' } as any, outro.id, {
      idAlteracao: randomUUID(),
      endereco: { rua: 'Rua Ipê', numero: '45', bairroId: l.jardim, taxa: 1 } as any,
    });
    expect((await q(`select taxa_entrega::float8 as taxa from pedido_externo where id = $1`, [outro.id]))[0].taxa).toBe(8);
  });

  // ── o endereço depois que o pedido SAIU (PR 3b-2, decisão 8): o robô não muda — chama a equipe como urgente ─────────
  const despachar = (pedidoId: string) =>
    q(
      `update pedido_externo set status = 'despachado', despachado_em = now(), entregador_nome = 'João de teste', entregador_telefone = '21988887777'
        where id = $1`,
      [pedidoId],
    );
  const equipe = (l: Loja) => ({ tenantId: l.t, colaboradorId: l.gestor, nome: 'Ana de teste', categoria: 'gerente' }) as any;
  const casos = (l: Loja) => q(`select * from atendimento_chamado where tenant_id = $1 order by criado_em`, [l.t]);
  /** Espera algo que acontece depois da resposta (a distância medida, o aviso que sai em seguida). */
  async function esperar<T>(ler: () => Promise<T>, pronto: (v: T) => boolean, ms = 8000): Promise<T> {
    const ate = Date.now() + ms;
    for (;;) {
      const v = await ler();
      if (pronto(v) || Date.now() > ate) return v;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  /** O cliente do pedido que já saiu pede o endereço novo ao robô: o caso urgente que a equipe recebe. */
  async function casoDoEnderecoNaRua(l: Loja, p: { id: string }, endereco: any = { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América' }) {
    await despachar(p.id);
    const c = await l.ctx();
    await roboComEquipe.mexerNosItens(c, { acao: 'pedido_endereco' });
    const r: any = await roboComEquipe.definirEntrega(c, endereco);
    const [caso] = await casos(l);
    return { c, r, caso };
  }
  const user = equipe;

  it('o pedido já saiu: o robô pega o endereço novo e abre o caso URGENTE com a distância, a taxa da área nova e o entregador', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    await despachar(p.id);
    const c = await l.ctx();
    const v: any = await roboComEquipe.ver(c);
    expect(v.pedidoFeito).toMatchObject({ podeMudar: false, motivo: 'saiu', enderecoPelaEquipe: true });

    let r: any = await roboComEquipe.mexerNosItens(c, { acao: 'pedido_endereco' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'endereco_da_mudanca' } });
    expect(r.proximo.pergunta).toContain('já saiu para a entrega');
    expect(l.doCliente()).toEqual([]); // até aqui o Regem não manda nada
    // Sem a pergunta da referência: o endereço que o cliente disse basta para a equipe.
    r = await roboComEquipe.definirEntrega(c, { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'equipe_chamada' } });
    expect(r.feito).toContain('caso urgente aberto');
    expect(l.doCliente()).toEqual([
      {
        para: l.celular,
        texto:
          'Seu pedido nº 57 já saiu para entrega, então a mudança de endereço passa pela equipe: ela avisa o entregador e confere a distância. Já chamei — alguém te responde aqui em instantes 🙋',
      },
    ]);
    const [caso] = await casos(l);
    expect(caso).toMatchObject({ tipo: 'mudanca', prioridade: 'urgente', pedido_id: p.id, pedido_numero: '57', canal: 'whatsapp', status: 'aberto' });
    expect(caso.detalhe.robo.motivo).toBe('o pedido nº 57 já saiu para a entrega e o cliente quer mudar o endereço');
    expect(caso.detalhe.endereco).toMatchObject({
      pedidoId: p.id,
      numero: '57',
      de: { rua: 'Rua das Flores', numero: '120', bairro: 'Centro' },
      para: { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América', bairroId: l.jardim },
      taxaAntes: 6,
      taxaNova: 8,
      total: 45,
      aReceber: 45,
      comANova: { total: 47, aReceber: 47 },
      pagoAntes: false,
      trocoPara: 50,
      entregador: { nome: 'João de teste', telefone: '21988887777' },
      via: 'cloud',
    });
    // A distância é medida DEPOIS (não segura a resposta ao cliente) e entra no caso.
    const medido = await esperar(
      async () => (await q(`select detalhe from atendimento_chamado where id = $1`, [caso.id]))[0].detalhe,
      (d: any) => 'distancia' in (d?.endereco ?? {}),
    );
    expect(medido.endereco.distancia).toMatchObject({ pelo: 'linha_reta', min: null });
    expect(medido.endereco.distancia.km).toBeGreaterThan(2.9);
    expect(medido.endereco.distancia.km).toBeLessThan(3.1);
    // O pedido NÃO mudou (quem muda é a equipe) e a mudança da conversa saiu.
    expect((await q(`select endereco_rua, status from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ endereco_rua: 'Rua das Flores', status: 'despachado' });
    expect(await alteracoes(p.id)).toHaveLength(0);
    expect((await q(`select mudanca from robo_carrinho where tenant_id = $1 and status = 'aberto'`, [l.t]))[0]?.mudanca ?? null).toBeNull();
  });

  it('a equipe muda pelo caso: só o endereço (sem cozinha e sem via); o cliente recebe "Endereço atualizado!" uma vez', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    const { caso } = await casoDoEnderecoNaRua(l, p);
    const jobsAntes = (await q(`select count(*)::int as n from impressao_job where tenant_id = $1`, [l.t]))[0].n;
    enviados.length = 0;

    const r: any = await atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'manter' });
    expect(r).toMatchObject({ ok: true, situacao: 'aplicada', mudado: { taxa: 6, porNome: 'Ana de teste' } });
    expect((await q(`select endereco_rua, endereco_numero, endereco_bairro, taxa_entrega::float8 as taxa, total::float8 as total, status, alterado from pedido_externo where id = $1`, [p.id]))[0]).toEqual({
      endereco_rua: 'Rua Ipê', endereco_numero: '45', endereco_bairro: 'Jardim América', taxa: 6, total: 45, status: 'despachado', alterado: true,
    });
    const [a] = await alteracoes(p.id);
    expect(a).toMatchObject({ origem: 'equipe', situacao: 'aplicada', id: r.mudado.alteracaoId, vias: null });
    expect(a.pedido).toMatchObject({ depoisQueSaiu: true, chamadoId: caso.id, endereco: { rua: 'Rua Ipê', numero: '45', taxa: 6 } });
    // Sem via e sem cozinha: o entregador já está na rua.
    expect((await q(`select count(*)::int as n from impressao_job where tenant_id = $1`, [l.t]))[0].n).toBe(jobsAntes);
    expect((await q(`select count(*)::int as n from producao_pedido where comanda_id = $1 and alterado_em is not null`, [p.comandaId]))[0].n).toBe(0);
    // O caso guarda o que a equipe fez e fica com quem tocou.
    const [depois] = await casos(l);
    expect(depois.detalhe.endereco.mudado).toMatchObject({ taxa: 6, alteracaoId: a.id, porId: l.gestor });
    expect(depois.responsavel_id).toBe(l.gestor);
    // A trilha aponta a alteração, onde o endereço está; ela mesma não o repete.
    expect(daTrilha('mudou_endereco_depois_que_saiu', caso.id).map((x) => x.detalhe)).toEqual([
      { pedido: expect.anything(), pedidoId: p.id, alteracao: a.id, situacao: 'aplicada', taxa: 6 },
    ]);

    // Mudou na nuvem, na hora: o cliente recebe já — e a rotina não manda de novo (a marca é na alteração).
    const doCliente = await esperar(async () => l.doCliente(), (x) => x.length > 0);
    expect(doCliente).toEqual([{ para: l.celular, texto: 'Endereço atualizado! O entregador já está indo para a Rua Ipê, 45 👍' }]);
    await atendimentoDeVerdade.avisarEnderecosMudados();
    await atendimentoDeVerdade.avisarEnderecosMudados();
    expect(l.doCliente()).toHaveLength(1);
    expect((await alteracoes(p.id))[0].pedido.avisoAoCliente).toMatchObject({ em: expect.any(String) });
    expect((await alteracoes(p.id))[0].pedido.avisoAoCliente.falhou).toBeUndefined();

    // A fila mostra a mudança aplicada e o aviso; o "Mudar" de novo não muda outra vez.
    const fila: any = await atendimentoDeVerdade.fila(user(l), null);
    expect(fila.casos.find((x: any) => x.id === caso.id).mudancaDoEndereco).toMatchObject({ situacao: 'aplicada', aviso: { em: expect.any(String) } });
    expect(await atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'nova' })).toMatchObject({ repetido: true });
    expect(await alteracoes(p.id)).toHaveLength(1);
  });

  it('cobrar a taxa nova: a da área nova e o total novo; um valor digitado não vale; item depois que saiu, nunca', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    const { caso } = await casoDoEnderecoNaRua(l, p);
    for (const taxa of [10, '10', 'outra', undefined])
      await expect(atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa })).rejects.toThrow('Escolha a taxa da entrega');
    expect(await atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'nova' })).toMatchObject({ situacao: 'aplicada', mudado: { taxa: 8 } });
    expect((await q(`select taxa_entrega::float8 as taxa, total::float8 as total from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ taxa: 8, total: 47 });
    // O "depois que saiu" só muda o endereço e o troco (a regra mora no `alterar`).
    await expect(
      delivery.alterar(user(l), p.id, { adicionar: [{ produtoId: l.agua, quantidade: 1 }] } as any, { depoisQueSaiu: true }),
    ).rejects.toThrow('Depois que o pedido saiu, só o endereço e o troco mudam.');
    // Sem a marca, o pedido na rua não muda pela alteração de sempre (a tela do painel).
    await expect(
      delivery.alterar(user(l), p.id, { idAlteracao: randomUUID(), endereco: { rua: 'Rua A', numero: '1', bairroId: l.centro } }),
    ).rejects.toThrow('Só dá para alterar um pedido aceito e ainda na loja');
  });

  it('fora da área: o caso vai mesmo assim, sem taxa nova; "cobrar a nova" não dá e "manter" muda o endereço', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    const { r, caso } = await casoDoEnderecoNaRua(l, p, { rua: 'Rua Ipê', numero: '45', bairro: 'Zona Rural Distante' });
    expect(r).toMatchObject({ ok: true, proximo: { campo: 'equipe_chamada' } });
    expect(caso.detalhe.endereco).toMatchObject({ para: { bairro: 'Zona Rural Distante', bairroId: null }, taxaNova: null, comANova: null });
    await expect(atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'nova' })).rejects.toThrow('fora da área de entrega');
    await atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'manter' });
    expect((await q(`select endereco_bairro, taxa_entrega::float8 as taxa from pedido_externo where id = $1`, [p.id]))[0]).toEqual({
      endereco_bairro: 'Zona Rural Distante',
      taxa: 6,
    });
  });

  it('o troco que não cobre a taxa nova: o caso já diz que "cobrar a nova" não dá (a conta da gravação — V74)', async () => {
    const l = await loja();
    const p = await pedidoAceito(l, { troco: 46 });
    const { caso } = await casoDoEnderecoNaRua(l, p);
    expect(caso.detalhe.endereco.comANova.recusa).toContain('O troco para R$ 46,00 não cobre o novo valor (R$ 47,00)');
    await expect(atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'nova' })).rejects.toThrow('Mantenha a taxa do pedido.');
    expect(await atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'manter' })).toMatchObject({ situacao: 'aplicada' });
  });

  it('loja com servidor: vai como "pedida" (com a marca e o caso); o servidor da loja aplica e a rotina avisa depois; passou do prazo, não avisa', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    const { caso } = await casoDoEnderecoNaRua(l, p);
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l.t, l.u]);
    enviados.length = 0;
    expect(await atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'nova' })).toMatchObject({ situacao: 'pedida' });
    const [a] = await alteracoes(p.id);
    expect(a).toMatchObject({ situacao: 'pedida' });
    expect(a.pedido).toMatchObject({ depoisQueSaiu: true, chamadoId: caso.id, precoInformado: true, endereco: { rua: 'Rua Ipê', taxa: 8 } });
    // Enquanto a loja não aplica: nada ao cliente; a fila diz "pedida"; o "Mudar" de novo não pede outra.
    await atendimentoDeVerdade.avisarEnderecosMudados();
    expect(l.doCliente()).toEqual([]);
    expect(((await atendimentoDeVerdade.fila(user(l), null)) as any).casos.find((x: any) => x.id === caso.id).mudancaDoEndereco).toMatchObject({ situacao: 'pedida' });
    expect(await atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'nova' })).toMatchObject({ repetido: true });

    // O servidor da loja aplica a pedida: com o "depois que saiu" e a taxa escolhida — sem via.
    expect(
      await delivery.aplicarAlteracaoPedida({
        id: a.id, tenantId: l.t, pedidoId: p.id, porId: l.gestor, porNome: a.por_nome, origem: 'equipe', pedido: a.pedido, pedidoDoCliente: a.pedido_do_cliente, createdAt: new Date(),
      }),
    ).toEqual({ aplicada: true, motivo: null });
    expect((await q(`select endereco_rua, taxa_entrega::float8 as taxa, total::float8 as total from pedido_externo where id = $1`, [p.id]))[0]).toEqual({
      endereco_rua: 'Rua Ipê',
      taxa: 8,
      total: 47,
    });
    await atendimentoDeVerdade.avisarEnderecosMudados();
    expect(l.doCliente()).toEqual([{ para: l.celular, texto: 'Endereço atualizado! O entregador já está indo para a Rua Ipê, 45 👍' }]);

    // Outra loja: a mudança aplicada que chegou à nuvem tarde demais (a loja ficou sem internet) — marca, não manda.
    const l2 = await loja();
    const p2 = await pedidoAceito(l2);
    const { caso: caso2 } = await casoDoEnderecoNaRua(l2, p2);
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l2.t, l2.u]);
    await atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l2), caso2.id, { taxa: 'manter' });
    const [a2] = await alteracoes(p2.id);
    await delivery.aplicarAlteracaoPedida({
      id: a2.id, tenantId: l2.t, pedidoId: p2.id, porId: l2.gestor, porNome: a2.por_nome, origem: 'equipe', pedido: a2.pedido, pedidoDoCliente: null, createdAt: new Date(),
    });
    // "Manter" vale também no servidor da loja: a taxa escolhida viaja na pedida (não a do bairro novo, R$ 8).
    expect((await q(`select taxa_entrega::float8 as taxa from pedido_externo where id = $1`, [p2.id]))[0].taxa).toBe(6);
    await q(`update pedido_alteracao set created_at = now() - interval '40 minutes' where id = $1`, [a2.id]);
    enviados.length = 0;
    await atendimentoDeVerdade.avisarEnderecosMudados();
    expect(l2.doCliente()).toEqual([]);
    expect((await alteracoes(p2.id))[0].pedido.avisoAoCliente).toMatchObject({ expirou: true });
  });

  it('a rotina do "Endereço atualizado!": duas réplicas na mesma volta mandam UMA vez; a consulta lê pelo índice parcial (mig 364)', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    const { caso } = await casoDoEnderecoNaRua(l, p);
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.13')`, [l.t, l.u]);
    await atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'manter' });
    const [a] = await alteracoes(p.id);
    await delivery.aplicarAlteracaoPedida({
      id: a.id, tenantId: l.t, pedidoId: p.id, porId: l.gestor, porNome: a.por_nome, origem: 'equipe', pedido: a.pedido, pedidoDoCliente: null, createdAt: new Date(),
    });
    enviados.length = 0;
    // A réplica B lê a alteração ANTES de a A marcar e só grava depois que a A terminou: a marca é condicional (V24/V42).
    let leuB!: () => void;
    let liberarB!: () => void;
    const bLeu = new Promise<void>((r) => (leuB = r));
    const portaoB = new Promise<void>((r) => (liberarB = r));
    let leiturasB = 0;
    const dbB = new Proxy(db, {
      get(alvo: any, chave) {
        if (chave !== 'execute') return alvo[chave];
        return async (consulta: any) => {
          const r = await alvo.execute(consulta);
          if (leiturasB++ === 0) {
            leuB();
            await portaoB;
          }
          return r;
        };
      },
    });
    const replicaB = new AtendimentoService(dbB, eventos, delivery, auditoria, undefined, oficial, whats);
    const b = replicaB.avisarEnderecosMudados(a.id);
    await bLeu;
    await atendimentoDeVerdade.avisarEnderecosMudados(a.id);
    liberarB();
    await b;
    expect(l.doCliente()).toEqual([{ para: l.celular, texto: 'Endereço atualizado! O entregador já está indo para a Rua Ipê, 45 👍' }]);

    // O plano da consulta da rotina usa o índice parcial (a condição é a mesma — sem isso, varreria o histórico todo).
    const plano = await db.transaction(async (tx: any) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const r: any = await tx.execute(sql`explain ${consultaDosAvisosDoEndereco()}`);
      return (r.rows ?? r).map((x: any) => x['QUERY PLAN']).join('\n');
    });
    expect(plano).toContain('idx_pedido_alteracao_aviso_do_endereco');
  });

  it('loja com servidor numa versão antiga: a equipe recebe a frase certa (avisar o entregador pelo WhatsApp)', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    const { caso } = await casoDoEnderecoNaRua(l, p);
    await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.12')`, [l.t, l.u]);
    await expect(atendimentoDeVerdade.mudarEnderecoDepoisQueSaiu(user(l), caso.id, { taxa: 'manter' })).rejects.toThrow(
      'O servidor desta loja ainda não muda o endereço do pedido que já saiu',
    );
    expect(await alteracoes(p.id)).toHaveLength(0);
  });

  it('a conversa já estava com a equipe (um caso aberto antes): o caso do endereço abre, mas o Regem não fala por cima', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    await atendimentoDeVerdade.abrirPeloRobo(l.t, l.u, { tipo: 'humano', telefone: l.celular, mensagem: 'Quer falar com alguém' });
    enviados.length = 0;
    const { r } = await casoDoEnderecoNaRua(l, p);
    expect(l.doCliente()).toEqual([]);
    expect(r.mensagemParaOCliente).toContain('Seu pedido nº 57 já saiu para entrega');
    const todos = await casos(l);
    expect(todos.map((x: any) => x.tipo)).toEqual(['humano', 'mudanca']);
    expect(todos[1]).toMatchObject({ prioridade: 'urgente', pedido_id: p.id });
  });

  it('o robô desligado, dois pedidos ou retirada: a resposta de sempre (com a oferta da equipe) — nada de caso pelo endereço', async () => {
    const l = await loja();
    const p = await pedidoAceito(l);
    await despachar(p.id);
    await q(`insert into robo_config (tenant_id, muda_pedido) values ($1, false) on conflict (tenant_id) do update set muda_pedido = false`, [l.t]);
    const r: any = await roboComEquipe.mexerNosItens(await l.ctx(), { acao: 'pedido_endereco' });
    expect(r).toMatchObject({ ok: false, motivo: 'desligado', chamaEquipe: true });
    expect(await casos(l)).toEqual([]);
  });

  // ── A TRAVA DO PEDIDO ENQUANTO O CLIENTE ALTERA (mig 517; protótipo `mockups/regem-pedido-em-alteracao.html`, TR-1 a
  //    TR-8, aprovado em 28/11/2026). A conferência trava; "Pronto", "Despachar" e o "Pronto" da cozinha recusam; cada
  //    final destrava; a rotina da nuvem avisa o vencido e o liberado uma vez.
  describe('a trava do pedido enquanto o cliente altera (mig 517)', () => {
    const travaDe = async (pedidoId: string) =>
      q(`select id, situacao, quer, ate, motivo, por_nome, encerrada_em from pedido_trava where pedido_id = $1 order by created_at`, [pedidoId]);
    const recusaDaTrava = { response: { code: 'PEDIDO_EM_ALTERACAO' } };
    const cartaoDe = async (comandaId: string) =>
      (await q(`select id, status from producao_pedido where comanda_id = $1 and destino_tipo = 'kds' order by criado_em limit 1`, [comandaId]))[0];
    const mudancaNaConversa = async (l: Loja) =>
      (await q(`select mudanca from robo_carrinho where tenant_id = $1 and telefone_chave is not null order by criado_em desc limit 1`, [l.t]))[0]?.mudanca ?? null;

    it('TR-1/TR-2/TR-8: a conferência trava o pedido; Pronto, Despachar e o Pronto da cozinha recusam; "Pode alterar" destrava', async () => {
      const l = await loja();
      const p = await pedidoAceito(l, { troco: 100 });
      const c = await l.ctx();
      const r: any = await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
      expect(r).toMatchObject({ ok: true, feito: 'conferência da mudança enviada', proximo: { campo: 'confirmar_mudanca' } });
      // A IA ouve que o Regem PEDIU (TR-8) — sem a frase proibida escrita na orientação (LIC-758).
      expect(r.proximo.pergunta).toContain('PEDIU para a cozinha segurar');
      expect(r.proximo.pergunta).not.toContain('cozinha parou');
      const [t] = await travaDe(p.id);
      expect(t).toMatchObject({ situacao: 'ativa', quer: '➕ 1 Batata de teste — R$ 12,00' });
      const minutos = (new Date(t.ate).getTime() - Date.now()) / 60_000;
      expect(minutos).toBeGreaterThan(9);
      expect(minutos).toBeLessThanOrEqual(10);
      // A conferência termina com a linha da trava (a hora no fuso da operação).
      expect(ultimo().texto.endsWith(`⏸ Pedi para a cozinha segurar o seu pedido enquanto você confere (até ${horaDaTrava(t.ate)}).`)).toBe(true);

      // TR-2: o painel e o despacho direto recusam com o código; o KDS vai ao preparo, mas o "Pronto" final espera.
      await expect(deliveryComTrava.avancar(l.t, p.id)).rejects.toMatchObject(recusaDaTrava);
      await expect(deliveryComTrava.despachar(l.t, p.id)).rejects.toMatchObject(recusaDaTrava);
      const cartao = await cartaoDe(p.comandaId);
      await producaoComTrava.avancar(l.t, l.gestor, cartao.id); // recebido → preparo: segue
      await expect(producaoComTrava.avancar(l.t, l.gestor, cartao.id)).rejects.toMatchObject(recusaDaTrava);
      expect((await cartaoDe(p.comandaId)).status).toBe('preparo');
      // As telas recebem a trava: o KDS (por comanda) e o painel do Delivery.
      const fila: any = await producaoComTrava.filaKds(l.t, { unidadeId: l.u });
      expect(fila.pedidos.find((x: any) => x.comandaId === p.comandaId)).toMatchObject({ travaQuer: '➕ 1 Batata de teste — R$ 12,00' });
      expect(fila.pedidos.find((x: any) => x.comandaId === p.comandaId).travadoAte).toBe(new Date(t.ate).toISOString());
      const painel: any[] = await deliveryComTrava.listar(l.t, l.u);
      expect(painel.find((x) => x.id === p.id)).toMatchObject({ travaQuer: '➕ 1 Batata de teste — R$ 12,00' });

      // "Pode alterar": a mudança entra e a cozinha segue.
      const ok: any = await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(ok).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
      expect((await travaDe(p.id))[0]).toMatchObject({ situacao: 'confirmada' });
      expect((await travaDe(p.id))[0].encerrada_em).not.toBeNull();
      const pronto: any = await deliveryComTrava.avancar(l.t, p.id);
      expect(pronto.status).toBe('pronto');
    });

    it('"Deixar como estava" destrava; outra mudança no lugar descarta a trava antiga; sem resposta em 10 min, o cliente sabe uma vez', async () => {
      const l = await loja();
      const p = await pedidoAceito(l, { troco: 100 });
      const c = await l.ctx();
      await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
      const d: any = await roboComTrava.mexerNosItens(c, { acao: 'desistir_da_mudanca' });
      expect(d).toMatchObject({ ok: true, feito: 'mudança desfeita: o pedido nº 57 continua como estava' });
      expect((await travaDe(p.id)).map((x: any) => x.situacao)).toEqual(['desistiu']);

      // Duas mudanças seguidas sem resposta: a primeira trava sai como "descartada" quando a segunda conferência sai.
      await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
      await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'suco' });
      expect((await travaDe(p.id)).map((x: any) => x.situacao)).toEqual(['desistiu', 'descartada', 'ativa']);

      // TR-3/TR-5: o prazo passou — o pedido já segue (o fim por tempo não espera ninguém gravar), e a rotina avisa.
      await q(`update pedido_trava set ate = now() - interval '1 minute' where pedido_id = $1 and situacao = 'ativa'`, [p.id]);
      const pronto: any = await deliveryComTrava.avancar(l.t, p.id);
      expect(pronto.status).toBe('pronto');
      enviados.length = 0;
      await roboComTrava.avisarFimDasTravas();
      expect(l.doCliente().map((e) => e.texto)).toEqual([textoDaTravaVencida('57')]);
      expect((await travaDe(p.id)).map((x: any) => x.situacao)).toEqual(['desistiu', 'descartada', 'vencida']);
      expect(await mudancaNaConversa(l)).toBeNull(); // a mudança saiu da conversa: o "Pode alterar" atrasado não a aplica
      // Uma vez só.
      await roboComTrava.avisarFimDasTravas();
      expect(l.doCliente()).toHaveLength(1);
    });

    it('loja com servidor: na versão sem a trava, nada de travar nem prometer; na versão com ela, trava até o servidor decidir', async () => {
      const l = await loja();
      const p = await pedidoAceito(l, { troco: 100 });
      const c = await l.ctx();
      await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.16')`, [l.t, l.u]);
      let r: any = await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
      expect(r.feito).toBe('conferência da mudança enviada');
      expect(ultimo().texto).not.toContain('⏸');
      expect(r.proximo.pergunta).not.toContain('cozinha parou');
      expect(await travaDe(p.id)).toEqual([]);
      await roboComTrava.mexerNosItens(c, { acao: 'desistir_da_mudanca' });

      // O servidor da loja atualizado: trava; o "Pode alterar" vai como "pedida" e a trava segura até o servidor decidir.
      await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.17')`, [l.t, l.u]);
      await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
      expect(ultimo().texto).toContain('⏸ Pedi para a cozinha segurar o seu pedido');
      r = await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r.feito).toContain('pedida ao servidor da loja');
      const [t] = await travaDe(p.id);
      expect(t.situacao).toBe('ativa');
      await expect(travas.exigirSemTrava(l.t, p.id)).rejects.toMatchObject(recusaDaTrava);
      // O servidor da loja aplicou (a decisão sobe): a trava para de segurar na hora; a rotina da decisão grava o fim.
      await q(`update pedido_alteracao set situacao = 'aplicada' where id = $1`, [t.id]);
      await expect(travas.exigirSemTrava(l.t, p.id)).resolves.toBeUndefined();
      await roboComTrava.avisarDecisoesDasMudancas();
      expect((await travaDe(p.id))[0].situacao).toBe('confirmada');
    });

    it('TR-4: "Liberar o pedido" com a senha do gerente e o motivo; a nuvem descarta a mudança e avisa o cliente uma vez', async () => {
      const l = await loja();
      await q(`update colaborador set senha_hash = $1 where id = $2`, [await bcrypt.hash('4321', 4), l.gestor]);
      const p = await pedidoAceito(l, { troco: 100 });
      const c = await l.ctx();
      await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata' });
      const quem = { tenantId: l.t, colaboradorId: l.gestor, categoria: 'gerente' };
      await expect(travas.liberar(quem, p.id, { senha: '4321', motivo: '   ' })).rejects.toMatchObject({ response: { code: 'MOTIVO_OBRIGATORIO' } });
      await expect(travas.liberar(quem, p.id, { senha: 'errada', motivo: 'entregador já está aqui' })).rejects.toThrow('Senha de gestor inválida.');
      expect((await travaDe(p.id))[0].situacao).toBe('ativa');

      const r: any = await travas.liberar(quem, p.id, { senha: '4321', motivo: 'entregador já está aqui' });
      expect(r).toEqual({ ok: true, liberadas: 1, liberadoPor: 'Ana de teste' });
      expect((await travaDe(p.id))[0]).toMatchObject({ situacao: 'liberada', motivo: 'entregador já está aqui', por_nome: 'Ana de teste' });
      const [daLiberacao] = daTrilha('pedido.trava.liberar', p.id);
      expect(daLiberacao.detalhe).toMatchObject({ letras: 'entregador já está aqui'.length, liberadoPor: 'Ana de teste', travas: [(await travaDe(p.id))[0].id] });
      expect(daLiberacao.detalhe).not.toHaveProperty('motivo');
      // Liberado: o pedido segue como estava (sem a batata).
      const pronto: any = await deliveryComTrava.avancar(l.t, p.id);
      expect(pronto.status).toBe('pronto');
      expect((await daVenda(p.comandaId)).map((i: any) => i.descricao)).not.toContain('Batata de teste');
      // Liberar de novo não faz nada.
      expect(await travas.liberar(quem, p.id, { senha: '4321', motivo: 'de novo' })).toMatchObject({ liberadas: 0 });

      enviados.length = 0;
      await roboComTrava.avisarFimDasTravas();
      expect(l.doCliente().map((e) => e.texto)).toEqual([textoDoPedidoLiberado('57', false)]);
      expect(await mudancaNaConversa(l)).toBeNull();
      await roboComTrava.avisarFimDasTravas();
      expect(l.doCliente()).toHaveLength(1);
      // O "Pode alterar" que chegar depois não aplica a mudança descartada.
      const tarde: any = await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(tarde).toMatchObject({ ok: false, motivo: 'sem_mudanca' });
      expect(await alteracoes(p.id)).toHaveLength(0);
    });
  });

  // ── C12 (30/11/2026): O CLIENTE CANCELA PELO ATENDENTE — protótipo aprovado (`mockups/regem-cancelamento-pelo-cliente.html`).
  //    Em análise ou em produção com o ajuste ligado, cancela pelo serviço do sistema; pronto ou desligado, a cozinha segura
  //    e a equipe decide; em rota, a equipe. O caso de verdade (`atendimento_chamado`) e a trava de verdade.
  describe('C12: o cliente cancela pelo atendente', () => {
    const roboCancela = new RoboPedidoService(db, cardapio, whats, oficial, deliveryComTrava, atendimentoDeVerdade, undefined, travas);
    const situacao = async (id: string) => (await q(`select status from pedido_externo where id = $1`, [id]))[0].status;
    const casos = (id: string) =>
      q(`select tipo, prioridade, pedido_numero, mensagem from atendimento_chamado where pedido_id = $1 order by criado_em`, [id]);

    it('em produção com o ajuste ligado: pergunta antes; "Sim, cancelar" cancela pelo sistema com o motivo do cliente', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const c = await l.ctx();
      let r: any = await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito' });
      expect(r).toMatchObject({ ok: false, motivo: 'confirmar_cancelamento', opcoes: ['Sim, cancelar', 'Não, manter'] });
      expect(r.mensagem).toContain('pedido nº 57');
      expect(r.mensagem).toContain('R$ 45,00');
      expect(await situacao(p.id)).toBe('confirmado');

      r = await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar: tive um imprevisto' });
      expect(r).toMatchObject({ ok: true, numero: '57', cancelado: true, pixDevolvido: null });
      const [ped] = await q(`select status, motivo_cancelamento from pedido_externo where id = $1`, [p.id]);
      expect(ped).toEqual({ status: 'cancelado', motivo_cancelamento: 'Cancelado pelo cliente (WhatsApp): tive um imprevisto' });
      // A trilha diz que foi o cliente; o que ele escreveu fica no pedido.
      expect(daTrilha('cancelou_delivery', p.comandaId).map((x) => x.detalhe)).toEqual([{ motivo: 'Cancelado pelo cliente (WhatsApp)' }]);
      // A cozinha: os cartões saem da fila com o motivo (o aviso ao KDS leva só a marca "pelo cliente").
      const cartoes = await q(`select status, obs from producao_pedido where comanda_id = $1`, [p.comandaId]);
      expect(cartoes.length).toBeGreaterThan(0);
      expect(cartoes.every((x: any) => x.status === 'cancelado' && x.obs === ped.motivo_cancelamento)).toBe(true);
      // Nada de trava nem de caso: o atendente resolveu sozinho.
      expect(await q(`select 1 from pedido_trava where pedido_id = $1`, [p.id])).toHaveLength(0);
      expect(await casos(p.id)).toHaveLength(0);
      // De novo (o cliente repetiu): o pedido já não está em andamento.
      expect(await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar' })).toMatchObject({ ok: false, motivo: 'sem_pedido' });
    });

    it('ajuste desligado: a cozinha segura ("Cancelar o pedido") e o caso urgente; "Seguir com o pedido" manda a mensagem da equipe uma vez', async () => {
      const l = await loja();
      await q(
        `insert into robo_config (tenant_id, cliente_cancela) values ($1, false) on conflict (tenant_id) do update set cliente_cancela = false`,
        [l.t],
      );
      const p = await pedidoAceito(l);
      const c = await l.ctx();
      const r: any = await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar' });
      expect(r).toMatchObject({ ok: true, numero: '57', pausado: true, chamouEquipe: true });
      expect(r.orientacao).toContain('PEDIU para a cozinha segurar');
      expect(await situacao(p.id)).toBe('confirmado');
      expect(await q(`select quer, situacao from pedido_trava where pedido_id = $1`, [p.id])).toEqual([{ quer: 'Cancelar o pedido', situacao: 'ativa' }]);
      const [caso] = await casos(p.id);
      expect(caso).toMatchObject({ tipo: 'cancelamento', prioridade: 'urgente', pedido_numero: '57' });
      expect(caso.mensagem).toContain('o ajuste "O cliente cancela pelo atendente" está desligado');
      expect(caso.mensagem).toContain('Já fiz: pedi para a cozinha segurar o pedido');
      // O "Despachar" recusa enquanto a pausa vale (a trava de sempre).
      await expect(travas.exigirSemTrava(l.t, p.id)).rejects.toBeTruthy();

      // "Seguir com o pedido" = o "Liberar o pedido" da pausa, com a mensagem da equipe no motivo.
      await q(`update colaborador set senha_hash = $1 where id = $2`, [await bcrypt.hash('4321', 4), l.gestor]);
      await travas.liberar({ tenantId: l.t, colaboradorId: l.gestor, categoria: 'gerente' }, p.id, {
        senha: '4321',
        motivo: 'O seu pedido já estava saindo e não conseguimos cancelar.',
      });
      await roboCancela.avisarFimDasTravas();
      const textos = l.doCliente().map((e) => e.texto);
      expect(textos).toContain('Sobre o cancelamento do seu pedido nº 57: O seu pedido já estava saindo e não conseguimos cancelar.');
      const quantos = l.doCliente().length;
      await roboCancela.avisarFimDasTravas(); // a outra volta (ou réplica): nada de novo
      expect(l.doCliente()).toHaveLength(quantos);
    });

    it('em produção há mais de 20 minutos (regra do dono, 29/12/2026): pergunta igual, a cozinha segura e só a equipe cancela', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const naCozinhaHa = (min: number) =>
        q(`update pedido_externo set criado_em = now() - interval '2 hours', confirmado_em = now() - make_interval(mins => $2) where id = $1`, [p.id, min]);
      const c = await l.ctx();
      // Aos 19 o cliente pergunta; quando confirma, já passou dos 20: vale o relógio da confirmação.
      await naCozinhaHa(19);
      expect(await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito' })).toMatchObject({ ok: false, motivo: 'confirmar_cancelamento' });
      await naCozinhaHa(21);
      const r: any = await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar: demorou' });
      expect(r).toMatchObject({ ok: true, numero: '57', pausado: true, chamouEquipe: true });
      expect(r.cancelado).toBeUndefined();
      expect(await situacao(p.id)).toBe('confirmado'); // o cliente não cancela mais sozinho
      expect(await q(`select quer, situacao from pedido_trava where pedido_id = $1`, [p.id])).toEqual([{ quer: 'Cancelar o pedido', situacao: 'ativa' }]);
      const [caso] = await casos(p.id);
      expect(caso).toMatchObject({ tipo: 'cancelamento', prioridade: 'urgente', pedido_numero: '57' });
      expect(caso.mensagem).toContain('quer cancelar o pedido nº 57 (está em produção há mais de 20 minutos) — "demorou"');
    });

    it('aos 19 minutos em produção o cliente ainda cancela, mesmo com o pedido feito há mais tempo (o Pix que demorou a cair)', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await q(`update pedido_externo set criado_em = now() - interval '29 minutes', confirmado_em = now() - interval '19 minutes' where id = $1`, [p.id]);
      const r: any = await roboCancela.mexerNosItens(await l.ctx(), { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar' });
      expect(r).toMatchObject({ ok: true, cancelado: true });
      expect(await situacao(p.id)).toBe('cancelado');
    });

    it('pronto, esperando sair: a pausa mesmo com o ajuste ligado (CP-3); a equipe cancela e a pausa acaba', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await q(`update pedido_externo set status = 'pronto' where id = $1`, [p.id]);
      const c = await l.ctx();
      const r: any = await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar' });
      expect(r).toMatchObject({ ok: true, pausado: true, chamouEquipe: true });
      expect((await casos(p.id))[0].mensagem).toContain('já estava pronto');
      // A equipe cancela (o caminho do sistema): a pausa acaba como "descartada" — pelo aviso `pedido.cancelado`.
      await deliveryComTrava.cancelarSistema(l.t, p.id, 'pedido do cliente');
      await travas.aoCancelarOPedido({ tenantId: l.t, pedidoId: p.id });
      expect((await q(`select situacao from pedido_trava where pedido_id = $1`, [p.id]))[0].situacao).toBe('descartada');
    });

    it('em rota: diz que saiu e dá as opções; "Não vou receber" abre o caso urgente; sem o entregador da loja, não promete o aviso', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await q(`update pedido_externo set status = 'despachado', despachado_em = now() where id = $1`, [p.id]);
      const c = await l.ctx();
      let r: any = await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito' });
      expect(r).toMatchObject({ ok: false, motivo: 'em_rota', opcoes: ['Não vou receber', 'Vou receber'], contatoDoEntregador: null });
      expect(r.mensagem).toContain('já saiu para entrega');
      r = await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Não vou receber' });
      expect(r).toMatchObject({ ok: true, emRota: true, avisouEntregador: false, chamouEquipe: true });
      // Quem avisa o entregador é a equipe — sem a frase proibida escrita na orientação (LIC-758, .f65).
      expect(r.orientacao).toBe('Diga que passou o cancelamento para a equipe da loja, que avisa o entregador e responde aqui.');
      expect(r.orientacao).not.toMatch(/não diga/i);
      expect(await casos(p.id)).toEqual([expect.objectContaining({ tipo: 'cancelamento', prioridade: 'urgente' })]);
      // O caso diz à equipe o que aconteceu de verdade: ninguém avisou o entregador ainda (antes, dizia "avisei").
      expect((await casos(p.id))[0].mensagem).toContain('Já fiz: só passei para a equipe. Falta avisar quem está levando para segurar e aguardar a loja');
      expect(await situacao(p.id)).toBe('despachado'); // em rota, quem cancela é a equipe
    });

    it('o que o entregador de fora não conseguiu entregar: o pedido de cancelar vai direto à equipe, sem dizer que está na rua', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await q(`update pedido_externo set status = 'despachado', despachado_em = now() where id = $1`, [p.id]);
      const volta = jest.spyOn(roboCancela as any, 'acompanharDoFeito').mockResolvedValue({ naoFoiEntregue: 'O entregador não conseguiu entregar.' });
      try {
        const r: any = await roboCancela.mexerNosItens(await l.ctx(), { acao: 'cancelar_pedido_feito' });
        expect(r).toMatchObject({ ok: true, emRota: false, avisouEntregador: false, chamouEquipe: true });
        expect(r.orientacao).toContain('o entregador não conseguiu entregar');
      } finally {
        volta.mockRestore();
      }
      const [caso] = await casos(p.id);
      expect(caso).toMatchObject({ tipo: 'cancelamento', prioridade: 'urgente' });
      expect(caso.mensagem).toContain('que o entregador de fora não conseguiu entregar');
      expect(caso.mensagem).toContain('Já fiz: só passei para a equipe. Falta cancelar e, se foi pago, devolver');
      expect(await situacao(p.id)).toBe('despachado');
    });

    it('em rota com o entregador da loja: com o app dele aberto, avisa e diz que avisou; fechado, o recado fica e a equipe liga (ERR-1943)', async () => {
      const naRua = async (appMin: number) => {
        const l = await loja();
        const p = await pedidoAceito(l);
        await q(`update pedido_externo set status = 'despachado', despachado_em = now(), entregador_id = $2 where id = $1`, [p.id, l.gestor]);
        await appHa(l, appMin);
        const r: any = await roboCancela.mexerNosItens(await l.ctx(), { acao: 'cancelar_pedido_feito', observacao: 'Não vou receber' });
        const [aviso] = await q(`select chamado_id, texto from entregador_aviso where pedido_id = $1`, [p.id]);
        const [caso] = await q(`select id, mensagem from atendimento_chamado where pedido_id = $1`, [p.id]);
        expect(aviso.texto).toContain('Segure o pedido e aguarde a loja decidir');
        expect(aviso.chamado_id).toBe(caso.id); // o caso mostra quando ele abrir ou responder
        return { r, mensagem: caso.mensagem as string };
      };
      const aberto = await naRua(0);
      expect(aberto.r).toMatchObject({ ok: true, emRota: true, avisouEntregador: true, chamouEquipe: true });
      expect(aberto.r.orientacao).toContain('já avisou o entregador pelo app');
      expect(aberto.mensagem).toContain('Já fiz: avisei o entregador pelo app para segurar e aguardar a loja');
      const fechado = await naRua(11);
      expect(fechado.r).toMatchObject({ ok: true, emRota: true, avisouEntregador: false, chamouEquipe: true });
      expect(fechado.r.orientacao).toBe('Diga que passou o cancelamento para a equipe da loja, que avisa o entregador e responde aqui.');
      expect(fechado.mensagem).toContain('Já fiz: deixei o recado no app do entregador, mas o app dele não está aberto. Falta ligar para ele segurar e aguardar a loja');
    });

    it('o "Pronto" que chega entre a pergunta e o "Sim, cancelar": a gravação condicional não cancela — vai para a pausa', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const c = await l.ctx();
      // O cancelamento do sistema só nas situações do cliente: com o pedido pronto, não cancela.
      await q(`update pedido_externo set status = 'pronto' where id = $1`, [p.id]);
      expect(await deliveryComTrava.cancelarSistema(l.t, p.id, 'x', { soNasSituacoes: ['novo', 'confirmado'] })).toEqual({ ok: false });
      expect(await situacao(p.id)).toBe('pronto');
      const r: any = await roboCancela.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar' });
      expect(r).toMatchObject({ ok: true, pausado: true });
    });
  });

  // ── C9 (01/12/2026): RETIRADA ↔ ENTREGA DEPOIS DO PEDIDO FEITO — protótipo aprovado (`mockups/regem-retirada-entrega.html`).
  //    A troca vai pela MESMA alteração (o tipo, o endereço, a taxa e o total numa gravação só); os cartões abertos mudam de
  //    KDS na mesma gravação (RE-8, pela origem que a fila de cada tela filtra); a via de quem leva diz o tipo novo (RE-6).
  describe('C9: retirada ↔ entrega depois do pedido feito', () => {
    const origens = async (comandaId: string) =>
      (await q(`select distinct origem from producao_pedido where comanda_id = $1 and status <> 'cancelado' order by 1`, [comandaId])).map((x: any) => x.origem);
    const naFila = async (l: Loja, comandaId: string, canal: 'balcao' | 'delivery') =>
      ((await producao.filaKds(l.t, { unidadeId: l.u, canal })) as any).pedidos.some((x: any) => x.comandaId === comandaId);
    const viasDoCaixa = (comandaId: string, texto: string) =>
      q(`select count(*)::int as n from impressao_job where comanda_id = $1 and via = 'cliente' and conteudo like $2`, [comandaId, `%${texto}%`]).then((r) => r[0].n);

    it('retirada → entrega: o endereço com a referência, a taxa da área, "Pode alterar" troca tudo; o cartão sai do balcão e entra no delivery', async () => {
      const l = await loja();
      const p = await pedidoAceito(l, { tipo: 'retirada', troco: 100 });
      expect(await origens(p.comandaId)).toEqual(['balcao']);
      const c = await l.ctx();
      const visto: any = ((await robo.ver(c)) as any).pedidoFeito;
      expect(visto).toMatchObject({ retirada: true, podeTrocarOTipo: true });
      expect(visto.comoTrocarOTipo).toContain('acao = pedido_virar_entrega');

      let r: any = await robo.mexerNosItens(c, { acao: 'pedido_virar_entrega' });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'endereco_da_mudanca' } });
      // Sem a referência, o Regem pergunta antes da conferência (regra do dono).
      r = await robo.definirEntrega(c, { rua: 'Rua Ipê', numero: '45', bairro: 'jardim america' });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'referencia_da_mudanca' } });
      expect(l.doCliente()).toEqual([]);
      r = await robo.definirEntrega(c, { referencia: 'casa azul, portão de ferro' });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca', opcoes: ['Pode alterar', 'Mudar o troco', 'Deixar como estava'] } });
      expect(ultimo().texto).toBe(
        [
          'Mudança no pedido nº 57',
          '🏪 Retirada → 🛵 Entrega',
          '📍 Rua Ipê, 45 · Jardim América (casa azul, portão de ferro)',
          'Entrega: + R$ 8,00',
          'Total: R$ 39,00 → R$ 47,00',
          'Troco para R$ 100,00 (continua)',
          '',
          'Confere a mudança 👇',
        ].join('\n'),
      );
      r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
      expect(ultimo().texto).toBe('✅ Pronto! O pedido nº 57 agora é entrega na Rua Ipê, 45.\nTotal: R$ 47,00 · troco para R$ 100,00.');

      const [ped] = await q(
        `select tipo, endereco_rua, endereco_numero, endereco_bairro, endereco_referencia, taxa_entrega::float8 as taxa, total::float8 as total
           from pedido_externo where id = $1`,
        [p.id],
      );
      expect(ped).toEqual({ tipo: 'entrega', endereco_rua: 'Rua Ipê', endereco_numero: '45', endereco_bairro: 'Jardim América', endereco_referencia: 'casa azul, portão de ferro', taxa: 8, total: 47 });
      const [a] = await alteracoes(p.id);
      expect(a).toMatchObject({ origem: 'robo', situacao: 'aplicada', pedido: { tipo: 'entrega' }, mudanca: { tipo: { de: 'retirada', para: 'entrega' }, itens: [] } });
      expect(a.mudanca.endereco).toMatchObject({ de: null, para: 'Rua Ipê, 45 · Jardim América' });
      expect(a).toMatchObject({ antes: { tipo: 'retirada' }, depois: { tipo: 'entrega', cozinha: true } });
      // RE-8: o cartão mudou de KDS na mesma gravação, com o aviso de alterado; a TV/balcão não o tem mais.
      expect(await origens(p.comandaId)).toEqual(['delivery']);
      expect(await naFila(l, p.comandaId, 'delivery')).toBe(true);
      expect(await naFila(l, p.comandaId, 'balcao')).toBe(false);
      expect((await q(`select count(*)::int as n from producao_pedido where comanda_id = $1 and obs = 'ALTERADO' and alterado_em is not null`, [p.comandaId]))[0].n).toBeGreaterThan(0);
      // R2: a fila do KDS diz a troca (o cartão mostra "AGORA É ENTREGA" até o Visto).
      const noKds = ((await producao.filaKds(l.t, { unidadeId: l.u, canal: 'delivery' })) as any).pedidos.find((x: any) => x.comandaId === p.comandaId);
      expect(noKds).toMatchObject({ alteracaoNaoVista: true, tipoMudou: { para: 'entrega' } });
      // KDS-R5-03: a troca vem com a REVISÃO dela no cartão (o `alterado_em` que ela gravou), no relógio do recibo do Visto —
      // nunca o `created_at` da linha (outro relógio: o começo da transação). A cozinha dá o Visto DA TROCA e chega outra
      // alteração (um item): o aviso volta, mas a troca segue coberta pelo recibo — nada de "AGORA É ENTREGA" de novo.
      expect(new Date(noKds.tipoMudou.em).getTime()).toBe(new Date(noKds.alteradoEm).getTime());
      expect(await producao.marcarVisto(l.t, noKds.id, { nome: 'Ana' }, new Date(noKds.alteradoEm).toISOString())).toMatchObject({ ok: true });
      await q(`update producao_pedido set alterado_em = alterado_em + interval '1 minute' where id = $1`, [noKds.id]);
      const depois = ((await producao.filaKds(l.t, { unidadeId: l.u, canal: 'delivery' })) as any).pedidos.find((x: any) => x.id === noKds.id);
      expect(depois).toMatchObject({ alteracaoNaoVista: true, vistoEvento: 'alteracao', tipoMudou: { para: 'entrega' } });
      expect(vistoCobreAlteracao(depois, depois.tipoMudou.em)).toBe(true);
      await q(`update producao_pedido set alterado_em = alterado_em - interval '1 minute' where id = $1`, [noKds.id]);
      // RE-6: a cozinha sem via nova; a via de quem leva com "AGORA E ENTREGA" e "ENTREGAR EM".
      expect((await q(`select count(*)::int as n from impressao_job where comanda_id = $1 and via = 'producao' and conteudo like '%@CBD4 ALTERADO%'`, [p.comandaId]))[0].n).toBe(0);
      expect(await viasDoCaixa(p.comandaId, '@CBD AGORA E ENTREGA')).toBeGreaterThan(0);
      expect(await viasDoCaixa(p.comandaId, '@B ENTREGAR EM:')).toBeGreaterThan(0);

      // C15 (01/12/2026): a troca de tipo de novo (a RE-5 limitava a uma por pedido) chega à conferência; e o endereço também.
      r = await robo.mexerNosItens(c, { acao: 'pedido_virar_retirada' });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca' } });
      r = await robo.mexerNosItens(c, { acao: 'pedido_endereco' });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'endereco_da_mudanca' } });
    });

    it('entrega → retirada: a conferência sem a taxa e com o endereço da loja; "Pode alterar" tira o endereço e a taxa; o cartão vai ao balcão', async () => {
      const l = await loja();
      await q(`update cardapio_config set end_rua = 'Rua Central', end_numero = '10' where tenant_id = $1`, [l.t]);
      const p = await pedidoAceito(l);
      expect(await origens(p.comandaId)).toEqual(['delivery']);
      const c = await l.ctx();
      let r: any = await robo.mexerNosItens(c, { acao: 'pedido_virar_retirada' });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca' } });
      expect(ultimo().texto).toBe(
        [
          'Mudança no pedido nº 57',
          '🛵 Entrega → 🏪 Retirada na loja (Rua Central, 10)',
          'Sem a taxa de entrega: − R$ 6,00',
          'Total: R$ 45,00 → R$ 39,00',
          'Troco para R$ 50,00 (continua)',
          '',
          'Confere a mudança 👇',
        ].join('\n'),
      );
      r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
      expect(ultimo().texto).toBe('✅ Pronto! O pedido nº 57 agora é para retirar aqui na loja (Rua Central, 10).\nTotal: R$ 39,00 · troco para R$ 50,00.');
      expect((await q(`select tipo, endereco, endereco_rua, endereco_bairro, taxa_entrega::float8 as taxa, total::float8 as total from pedido_externo where id = $1`, [p.id]))[0]).toEqual({
        tipo: 'retirada',
        endereco: null,
        endereco_rua: null,
        endereco_bairro: null,
        taxa: 0,
        total: 39,
      });
      expect((await alteracoes(p.id))[0].mudanca).toMatchObject({ tipo: { de: 'entrega', para: 'retirada' }, endereco: null, taxa: { de: 6, para: 0 } });
      expect(await origens(p.comandaId)).toEqual(['balcao']);
      expect(await naFila(l, p.comandaId, 'balcao')).toBe(true);
      expect(await naFila(l, p.comandaId, 'delivery')).toBe(false);
      expect(await viasDoCaixa(p.comandaId, '@CBD AGORA E RETIRADA')).toBeGreaterThan(0);
    });

    it('entrega → retirada de quem não busca os pedidos (mig 629): recusa com o motivo, sem chamar a equipe, mesmo o já pago (mig 630); na loja que ligou o ajuste, o já pago vira', async () => {
      const l = await loja();
      await q(`update cardapio_config set retirada_bloqueia = true where tenant_id = $1`, [l.t]);
      const p = await pedidoAceito(l);
      const [{ fone }] = await q(`select cliente_telefone as fone from pedido_externo where id = $1`, [p.id]);
      for (let i = 0; i < 3; i++)
        await q(`insert into retirada_nao_buscada (id, tenant_id, telefone_chave, canal) values ($1,$2,$3,'cardapio')`, [randomUUID(), l.t, String(fone).slice(-11)]);
      const c = await l.ctx();
      const r: any = await robo.mexerNosItens(c, { acao: 'pedido_virar_retirada' });
      expect(r).toMatchObject({ ok: false, motivo: 'retirada_bloqueada', mensagem: expect.stringMatching(/não foram buscados.*nº 57 continua para entregar/s) });
      expect((await q(`select tipo from pedido_externo where id = $1`, [p.id]))[0].tipo).toBe('entrega');
      const pago = await loja();
      await q(`update cardapio_config set retirada_bloqueia = true where tenant_id = $1`, [pago.t]);
      const pp = await pedidoAceito(pago, { taxa: 0, pagamentos: [{ rotulo: 'Pix', valor: 39, prepago: true }], troco: null, forma: 'pix' });
      const [{ fone: f2 }] = await q(`select cliente_telefone as fone from pedido_externo where id = $1`, [pp.id]);
      for (let i = 0; i < 3; i++)
        await q(`insert into retirada_nao_buscada (id, tenant_id, telefone_chave, canal) values ($1,$2,$3,'cardapio')`, [randomUUID(), pago.t, String(f2).slice(-11)]);
      let rp: any = await robo.mexerNosItens(await pago.ctx(), { acao: 'pedido_virar_retirada' });
      expect(rp).toMatchObject({ ok: false, motivo: 'retirada_bloqueada', mensagem: expect.stringContaining('não foram buscados') });
      expect((await q(`select tipo from pedido_externo where id = $1`, [pp.id]))[0].tipo).toBe('entrega');
      await q(`update cardapio_config set retirada_bloqueado_paga_antes = true where tenant_id = $1`, [pago.t]);
      rp = await robo.mexerNosItens(await pago.ctx(), { acao: 'pedido_virar_retirada' });
      expect([rp.motivo, rp.mensagem, rp.proximo?.campo]).toEqual([undefined, undefined, 'confirmar_mudanca']);
    });

    it('o que vai para a equipe: a entrega paga com taxa (RE-3), a retirada paga (até o Pix da taxa) e o agendado; fora da área a retirada segue', async () => {
      const l = await loja();
      const pago = await pedidoAceito(l, { pagamentos: [{ rotulo: 'Pix', valor: 45, prepago: true }], troco: null, forma: 'pix' });
      const c = await l.ctx();
      let r: any = await robo.mexerNosItens(c, { acao: 'pedido_virar_retirada' });
      expect(r).toMatchObject({ ok: false, motivo: 'pago_taxa', chamaEquipe: true, opcoes: ['Sim, quero ajuda', 'Não, obrigado'] });
      expect(r.mensagem).toBe('A entrega do pedido nº 57 já foi paga: para virar retirada, a equipe da loja muda o pedido e devolve os R$ 6,00 da taxa.');
      await q(`update pedido_externo set status = 'concluido' where id = $1`, [pago.id]);

      const retPaga = await pedidoAceito(l, { tipo: 'retirada', numero: '58', pagamentos: [{ rotulo: 'Pix', valor: 39, prepago: true }], troco: null, forma: 'pix' });
      r = await robo.mexerNosItens(c, { acao: 'pedido_virar_entrega' });
      expect(r).toMatchObject({ ok: false, motivo: 'pago', chamaEquipe: true });
      await q(`update pedido_externo set status = 'concluido' where id = $1`, [retPaga.id]);

      const ret = await pedidoAceito(l, { tipo: 'retirada', numero: '59', troco: 100 });
      await q(`update pedido_externo set retirada_tipo = 'agendado' where id = $1`, [ret.id]);
      expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeTrocarOTipo: false, motivoTipo: 'agendado' });
      await q(`update pedido_externo set retirada_tipo = null where id = $1`, [ret.id]);

      // Fora da área (RE-4): a retirada continua; a mudança segue aberta para outro endereço.
      await robo.mexerNosItens(c, { acao: 'pedido_virar_entrega' });
      r = await robo.definirEntrega(c, { rua: 'Rua Longe', numero: '9', bairro: 'Barra da Tijuca', referencia: 'sem referência' });
      expect(r).toMatchObject({ ok: false, motivo: 'fora_da_area', chamaEquipe: true });
      expect(r.mensagem).toContain('continua para retirar aqui na loja');
      // O cliente desistiu no meio ("vou buscar mesmo"): nada muda e a mudança fecha.
      r = await robo.definirEntrega(c, { tipo: 'retirada' });
      expect(r).toMatchObject({ ok: true });
      expect(r.feito).toContain('continua para retirar na loja');
      expect(((await robo.ver(c)) as any).pedidoFeito.mudancaEmConferencia).toBeUndefined();
      expect(await alteracoes(ret.id)).toHaveLength(0);
      expect((await q(`select tipo from pedido_externo where id = $1`, [ret.id]))[0].tipo).toBe('retirada');
    });

    it('loja com servidor: na versão sem a troca, a equipe ANTES da conferência (e a gravação recusa); na que troca, vai como pedida e o servidor aplica', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.16')`, [l.t, l.u]);
      const c = await l.ctx();
      expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeTrocarOTipo: false, motivoTipo: 'loja_sem_versao', podeMudar: true });
      let r: any = await robo.mexerNosItens(c, { acao: 'pedido_virar_retirada' });
      expect(r).toMatchObject({ ok: false, motivo: 'loja_sem_versao', chamaEquipe: true });
      expect(l.doCliente()).toEqual([]);
      // A gravação recusa pela MESMA regra (V74): o servidor antigo aplicaria só a taxa.
      await expect(delivery.alterar({ tenantId: l.t, colaboradorId: l.gestor }, p.id, { tipo: 'retirada' })).rejects.toMatchObject({
        response: { code: 'LOJA_COM_SERVIDOR' },
      });

      await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.17')`, [l.t, l.u]);
      r = await robo.mexerNosItens(c, { acao: 'pedido_virar_retirada' });
      expect(r.proximo.campo).toBe('confirmar_mudanca');
      r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: true, feito: 'mudança pedida ao servidor da loja (a decisão chega ao cliente por aqui)' });
      const [a] = await alteracoes(p.id);
      expect(a).toMatchObject({ situacao: 'pedida', pedido: { tipo: 'retirada' } });
      const [cmd] = await q(`select dados from edge_comando where tenant_id = $1 and comando = 'alterar_pedido'`, [l.t]);
      expect(cmd.dados.pedido).toMatchObject({ tipo: 'retirada' });
      // O servidor da loja aplica a pedida: o tipo, a taxa e o KDS trocam lá.
      expect(
        await delivery.aplicarAlteracaoPedida({
          id: a.id, tenantId: l.t, pedidoId: p.id, porId: null, porNome: a.por_nome, origem: 'robo', pedido: a.pedido, pedidoDoCliente: a.pedido_do_cliente, createdAt: new Date(),
        }),
      ).toEqual({ aplicada: true, motivo: null });
      expect((await q(`select tipo, taxa_entrega::float8 as taxa from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ tipo: 'retirada', taxa: 0 });
      expect(await origens(p.comandaId)).toEqual(['balcao']);
      enviados.length = 0;
      await robo.avisarDecisoesDasMudancas();
      expect(l.doCliente()).toEqual([{ para: l.celular, texto: '✅ A loja confirmou: o pedido nº 57 agora é para retirar aqui na loja.\nTotal: R$ 39,00 · troco para R$ 50,00.' }]);
    });

    it('RE-7: a observação com o pedido na loja — a conferência sem troco e sem trava; "Pode alterar" soma à observação e a via de quem leva sai com ela', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const c = await l.ctx();
      expect(((await roboComTrava.ver(c)) as any).pedidoFeito.comoPorObservacao).toContain('acao = pedido_observacao');
      let r: any = await roboComTrava.mexerNosItens(c, { acao: 'pedido_observacao', observacao: 'não buzinar, bebê dormindo' });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca', opcoes: ['Pode alterar', 'Deixar como estava'] } });
      expect(ultimo().texto).toBe(
        ['Mudança no pedido nº 57', '📝 Para o entregador: não buzinar, bebê dormindo', 'Total: R$ 45,00 (não muda)', '', 'Confere a mudança 👇'].join('\n'),
      );
      // A cozinha não é segurada por uma observação para o entregador.
      expect((await q(`select count(*)::int as n from pedido_trava where pedido_id = $1`, [p.id]))[0].n).toBe(0);
      r = await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: true, feito: 'mudança feita no pedido' });
      expect(ultimo().texto).toBe('✅ Pronto! Anotei no pedido nº 57 para o entregador: "não buzinar, bebê dormindo".');
      expect((await q(`select observacao, total::float8 as total from pedido_externo where id = $1`, [p.id]))[0]).toEqual({ observacao: 'não buzinar, bebê dormindo', total: 45 });
      const [a] = await alteracoes(p.id);
      expect(a).toMatchObject({ origem: 'robo', situacao: 'aplicada', pedido: { observacao: 'não buzinar, bebê dormindo' } });
      expect(a.mudanca.observacao).toEqual({ de: null, nova: 'não buzinar, bebê dormindo', para: 'não buzinar, bebê dormindo' });
      // A via de quem leva com a observação; a cozinha sem via nem aviso.
      expect(await viasDoCaixa(p.comandaId, '@B OBS PARA O ENTREGADOR:')).toBeGreaterThan(0);
      expect((await q(`select count(*)::int as n from impressao_job where comanda_id = $1 and via = 'producao' and conteudo like '%@CBD4 ALTERADO%'`, [p.comandaId]))[0].n).toBe(0);
      expect((await q(`select count(*)::int as n from producao_pedido where comanda_id = $1 and alterado_em is not null`, [p.comandaId]))[0].n).toBe(0);
      // Outra observação soma à de antes (a primeira nunca some).
      await roboComTrava.mexerNosItens(c, { acao: 'pedido_observacao', observacao: 'interfone 302' });
      await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect((await q(`select observacao from pedido_externo where id = $1`, [p.id]))[0].observacao).toBe('não buzinar, bebê dormindo · interfone 302');
    });

    it('RE-7: o pedido já saiu — o recado vai ao app do entregador da loja; sem entregador, a equipe; a gravação da loja antiga recusa', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const c = await l.ctx();
      await q(`update pedido_externo set status = 'despachado' where id = $1`, [p.id]);
      let r: any = await robo.mexerNosItens(c, { acao: 'pedido_observacao', observacao: 'não buzinar' });
      expect(r).toMatchObject({ ok: false, motivo: 'sem_app', chamaEquipe: true });
      await q(`update pedido_externo set entregador_id = $2 where id = $1`, [p.id, l.gestor]);
      // Com o app dele fechado, quem avisa é a equipe (ERR-1943); aberto, o recado vai a ele.
      r = await robo.mexerNosItens(c, { acao: 'pedido_observacao', observacao: 'não buzinar' });
      expect(r).toMatchObject({ ok: false, motivo: 'sem_app', chamaEquipe: true });
      await q(`delete from entregador_aviso where pedido_id = $1`, [p.id]);
      await appHa(l, 0);
      r = await robo.mexerNosItens(c, { acao: 'pedido_observacao', observacao: 'não buzinar' });
      expect(r).toMatchObject({ ok: true });
      expect(r.feito).toContain('recado mandado ao app do entregador');
      expect(await q(`select origem, motivo, texto from entregador_aviso where pedido_id = $1`, [p.id])).toEqual([
        { origem: 'atendimento', motivo: 'outro', texto: 'Recado do cliente do pedido #57: não buzinar' },
      ]);
      expect(l.doCliente()).toEqual([]); // o robô diz com as palavras dele; nada de conferência
      // Na loja com o servidor antes da 1.30.17, a observação nova vai para a equipe (e a gravação recusa — V74).
      const l2 = await loja();
      const p2 = await pedidoAceito(l2);
      await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.16')`, [l2.t, l2.u]);
      r = await robo.mexerNosItens(await l2.ctx(), { acao: 'pedido_observacao', observacao: 'não buzinar' });
      expect(r).toMatchObject({ ok: false, motivo: 'loja_sem_versao', chamaEquipe: true });
      await expect(delivery.alterar({ tenantId: l2.t, colaboradorId: l2.gestor }, p2.id, { observacao: 'não buzinar' })).rejects.toMatchObject({
        response: { code: 'LOJA_COM_SERVIDOR' },
      });
    });

    it('a equipe pela alteração: o tipo só "entrega" ou "retirada"; virar entrega pede o endereço e usa a taxa do bairro do cadastro', async () => {
      const l = await loja();
      const p = await pedidoAceito(l, { tipo: 'retirada', troco: 100 });
      const equipe = { tenantId: l.t, colaboradorId: l.gestor };
      await expect(delivery.alterar(equipe, p.id, { tipo: 'local' as any })).rejects.toThrow('Tipo do pedido');
      await expect(delivery.alterar(equipe, p.id, { tipo: 'entrega' })).rejects.toThrow('Para virar entrega, informe o endereço');
      await expect(delivery.alterar(equipe, p.id, { endereco: { rua: 'Rua Ipê', numero: '45', bairroId: l.jardim } })).rejects.toThrow('Pedido de retirada não tem endereço');
      const r: any = await delivery.alterar(equipe, p.id, { tipo: 'entrega', endereco: { rua: 'Rua Ipê', numero: '45', bairroId: l.jardim, referencia: 'portão azul' } });
      expect(r).toMatchObject({ tipo: 'entrega', repetida: false });
      expect((await q(`select taxa_entrega::float8 as taxa, total::float8 as total, endereco_bairro from pedido_externo where id = $1`, [p.id]))[0]).toEqual({
        taxa: 8,
        total: 47,
        endereco_bairro: 'Jardim América',
      });
      expect(await origens(p.comandaId)).toEqual(['delivery']);
      // O mesmo tipo de novo não é mudança.
      await expect(delivery.alterar(equipe, p.id, { tipo: 'entrega' })).rejects.toThrow('Nenhuma mudança para salvar');
    });
  });

  // ── C14 (FP-1, FP-4, FP-7 — `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026): a forma de pagar na
  //    porta do pedido já feito pelo atendente — a conferência, o troco da parte em dinheiro, o "Pode alterar" e a rua.
  describe('a forma de pagar na porta pelo atendente (C14)', () => {
    const daPorta = async (pedidoId: string) =>
      (await q(`select forma_pagamento, troco_para::float8 as troco, pagamentos, total::float8 as total from pedido_externo where id = $1`, [pedidoId]))[0];

    it('dinheiro → cartão: a conferência sem trava, o "Pode alterar" grava as parcelas e o cliente lê o "Pronto"', async () => {
      const l = await loja();
      const p = await pedidoAceito(l); // R$ 45 em dinheiro, troco para R$ 50
      const c = await l.ctx();
      expect(((await roboComTrava.ver(c)) as any).pedidoFeito).toMatchObject({ podeMudarPagamento: true, comoMudarPagamento: expect.stringContaining('pedido_pagamento') });
      let r: any = await roboComTrava.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      expect(r).toMatchObject({ ok: true, feito: 'conferência da forma de pagamento enviada', proximo: { campo: 'confirmar_mudanca', opcoes: ['Pode alterar', 'Deixar como estava'] } });
      expect(ultimo().texto).toContain('💳 Pagamento: Dinheiro (troco para R$ 50,00) → Cartão (maquininha)');
      expect(ultimo().texto).toContain('Total: R$ 45,00 (não muda)');
      // a forma não segura a cozinha (o valor não muda)
      expect(await q(`select 1 from pedido_trava where pedido_id = $1`, [p.id])).toHaveLength(0);
      r = await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: true, feito: 'forma de pagamento mudada no pedido' });
      expect(ultimo().texto).toBe('✅ Pronto! O pagamento do pedido nº 57 agora é Cartão (maquininha). O entregador leva a maquininha.');
      expect(await daPorta(p.id)).toEqual({
        forma_pagamento: 'entrega',
        troco: null,
        total: 45,
        pagamentos: [{ rotulo: 'Cartão (maquininha)', forma: 'entrega', meio: 'cartao', valor: 45, prepago: false, troco: null }],
      });
      const [a] = await alteracoes(p.id);
      expect(a).toMatchObject({ origem: 'robo', situacao: 'aplicada', mudanca: { pagamento: { para: 'Cartão (maquininha)', maquininha: true } } });
      // o "Pode alterar" de novo: já feita
      expect(await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' })).toMatchObject({ jaFeita: true });
      // a mesma forma de novo: nada a mudar
      r = await roboComTrava.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      expect(r).toMatchObject({ ok: false, motivo: 'igual' });
    });

    // O PEDIDO SEM CUSTO (o dono, 25/12/2026: "se escolher retirada é só selecionar o resgate, a nota sai zerada… como não tem custo, não
    // tem forma de pagamento nesses casos, só se ele adicionar algo à parte"): o prêmio do plano cobriu o X-Bacon da retirada.
    const retiradaDeGraca = async (l: Loja) => {
      const p = await pedidoAceito(l, { tipo: 'retirada', troco: null, forma: 'a_combinar', itens: [{ produtoId: l.xbacon, descricao: 'X-Bacon de teste', quantidade: 1, precoUnitario: 32, opcaoIds: [] }] });
      await q(
        `update pedido_externo set total = 0, valor_pago_cliente = 0, desconto = 32, forma_pagamento = 'a_combinar', troco_para = null,
                pagamentos = '[{"rotulo":"a_combinar","valor":0,"prepago":false}]'::jsonb,
                descontos = '[{"origem":"fidelidade","quemBanca":"loja","rotulo":"Desconto plano fidelidade","valor":32}]'::jsonb
          where id = $1`,
        [p.id],
      );
      return p;
    };
    const PERGUNTA = 'Agora tem um valor a pagar: como você quer pagar?';

    it('sem custo: não há forma para mudar; o suco à parte entra com "como você quer pagar?", e a resposta grava a forma dele', async () => {
      const l = await loja();
      const p = await retiradaDeGraca(l);
      const c = await l.ctx();
      expect(((await roboComTrava.ver(c)) as any).pedidoFeito).toMatchObject({ total: 'R$ 0,00', podeMudar: true, podeMudarPagamento: false, motivoPagamento: 'sem_custo' });
      let r: any = await roboComTrava.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      expect(r).toMatchObject({ ok: false, motivo: 'sem_custo' });
      expect(r.chamaEquipe).toBeFalsy(); // antes: "já está pago", com a equipe para devolver o valor
      expect(l.doCliente()).toEqual([]);

      r = await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'suco' });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca' } });
      expect(ultimo().texto).not.toContain(PERGUNTA); // a conferência ainda não mudou nada
      r = await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r.ok).toBe(true);
      expect(ultimo().texto).toBe(`✅ Pronto! Pedido nº 57 alterado.\nTotal: R$ 7,00.\n\n${PERGUNTA}`);

      r = await roboComTrava.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      expect(ultimo().texto).toContain('💳 Pagamento: A combinar → Cartão (maquininha)');
      await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(await daPorta(p.id)).toMatchObject({ total: 7, pagamentos: [{ meio: 'cartao', valor: 7, prepago: false }] });
      // Agora com forma: outro item entra sem perguntar de novo.
      await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'água' });
      await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(ultimo().texto).toContain('Total: R$ 10,00');
      expect(ultimo().texto).not.toContain(PERGUNTA);
    });

    it('sem custo, na loja com servidor: a pergunta vai com a decisão da loja, uma vez; recusada, não se pergunta', async () => {
      const pedirOSuco = async () => {
        const l = await loja();
        const p = await retiradaDeGraca(l);
        await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.17')`, [l.t, l.u]);
        const c = await l.ctx();
        await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'suco' });
        await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
        expect(ultimo().texto).toBe('Pedi a mudança à loja ⏳ Te confirmo aqui em instantes.'); // nada decidido ainda
        const [a] = await alteracoes(p.id);
        enviados.length = 0;
        return { l, p, a };
      };
      const um = await pedirOSuco();
      expect(
        await delivery.aplicarAlteracaoPedida({
          id: um.a.id, tenantId: um.l.t, pedidoId: um.p.id, porId: null, porNome: um.a.por_nome, origem: 'robo', pedido: um.a.pedido, pedidoDoCliente: um.a.pedido_do_cliente, createdAt: new Date(),
        }),
      ).toEqual({ aplicada: true, motivo: null });
      await robo.avisarDecisoesDasMudancas();
      await robo.avisarDecisoesDasMudancas();
      expect(um.l.doCliente().map((m) => m.texto)).toEqual([`✅ A loja confirmou: pedido nº 57 alterado.\nTotal: R$ 7,00.\n\n${PERGUNTA}`]);

      const dois = await pedirOSuco();
      await q(`update pedido_alteracao set situacao = 'recusada' where id = $1`, [dois.a.id]);
      await robo.avisarDecisoesDasMudancas();
      expect(dois.l.doCliente()).toHaveLength(1);
      expect(dois.l.doCliente()[0].texto).not.toContain(PERGUNTA);
    });

    // ERR-1460 (a B15 da 27ª rodada da avaliação): "Cartão → Cartão (maquininha) / O entregador leva a maquininha." num pedido de
    // retirada e, depois do "Pode alterar", o "Pedido em produção / Recebemos seu pedido" de novo.
    it('ERR-1460: a retirada gravada "Cartão" e "cartão" de novo = já está assim; dinheiro → cartão na retirada sem entregador e sem o aviso de status repetido', async () => {
      const l = await loja();
      const cru = await pedidoAceito(l, { tipo: 'retirada', forma: 'Cartão', troco: null, pagamentos: [{ rotulo: 'Cartão', valor: 39, prepago: false, troco: null }] });
      const c = await l.ctx();
      const antes = enviados.length;
      expect(await roboComTrava.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' })).toMatchObject({ ok: false, motivo: 'igual' });
      expect(enviados.length).toBe(antes); // nenhuma conferência ao cliente
      expect(await alteracoes(cru.id)).toHaveLength(0);

      const l2 = await loja();
      const p = await pedidoAceito(l2, { tipo: 'retirada', troco: 50 });
      const aviso = jest.spyOn(delivery as any, 'dispararWebhook');
      try {
        const c2 = await l2.ctx();
        await roboComTrava.mexerNosItens(c2, { acao: 'pedido_pagamento', observacao: 'cartão' });
        expect(ultimo().texto).toContain('💳 Pagamento: Dinheiro (troco para R$ 50,00) → Cartão (maquininha)');
        expect(ultimo().texto).not.toContain('entregador');
        expect(await roboComTrava.mexerNosItens(c2, { acao: 'confirmar_mudanca' })).toMatchObject({ ok: true, feito: 'forma de pagamento mudada no pedido' });
        expect(ultimo().texto).toBe('✅ Pronto! O pagamento do pedido nº 57 agora é Cartão (maquininha).');
        expect((await alteracoes(p.id))[0]).toMatchObject({ situacao: 'aplicada', mudanca: { pagamento: { para: 'Cartão (maquininha)' } } });
        // a alteração não reenvia o aviso de status ao cliente (o status não mudou)
        expect(aviso).not.toHaveBeenCalled();
      } finally {
        aviso.mockRestore();
      }
    });

    it('duas formas: cartão R$ 25 + o resto em dinheiro — pergunta o troco da parte em dinheiro, a nota pequena pergunta de novo', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const c = await l.ctx();
      let r: any = await roboComTrava.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão 25 + dinheiro' });
      expect(r).toMatchObject({ ok: true, feito: 'pergunta do troco da forma de pagamento enviada', proximo: { campo: 'troco_da_mudanca' } });
      expect(ultimo().texto).toContain('Vai pagar R$ 20,00 em dinheiro: precisa de troco para quanto?');
      expect(ultimo().opcoes).toEqual(['R$ 50', 'R$ 100', 'Não preciso de troco']);
      // a nota de R$ 10 não cobre os R$ 20 em dinheiro
      r = await roboComTrava.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: '10' });
      expect(ultimo().texto).toContain('O troco para R$ 10,00 não cobre os R$ 20,00 em dinheiro.');
      r = await roboComTrava.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: '50' });
      expect(r).toMatchObject({ ok: true, feito: 'conferência da forma de pagamento enviada' });
      expect(ultimo().texto).toContain('Cartão (maquininha) R$ 25,00 + Dinheiro R$ 20,00 (troco para R$ 50,00)');
      await roboComTrava.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      const porta = await daPorta(p.id);
      expect(porta.troco).toBe(50);
      expect(porta.pagamentos.map((x: any) => [x.rotulo, x.valor, x.troco])).toEqual([
        ['Cartão (maquininha)', 25, null],
        ['Dinheiro', 20, 50],
      ]);
      // o entregador leva R$ 30 de troco (a nota de R$ 50 paga só os R$ 20 em dinheiro)
      const { calcularCobranca } = await import('../entregador/cobranca');
      const [cru] = await q(`select pagamentos, troco_para as "trocoPara", total, pago from pedido_externo where id = $1`, [p.id]);
      expect(calcularCobranca(cru)).toMatchObject({ aReceber: 45, troco: 30 });
      // o pedido agora em cartão e dinheiro: a mudança de item seguinte ainda pergunta o troco (há parte em dinheiro)
      expect(((await roboComTrava.ver(c)) as any).pedidoFeito.podeMudar).toBe(true);
    });

    it('com o pedido na rua: grava e manda o recado ao app do entregador; sem o app, abre o caso para a equipe avisar', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const c = await l.ctx();
      await q(`update pedido_externo set status = 'despachado', entregador_id = $2 where id = $1`, [p.id, l.gestor]);
      await appHa(l, 0);
      let r: any = await roboComEquipe.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      expect(ultimo().texto).toContain('O pedido já saiu: aviso o entregador pelo app.');
      r = await roboComEquipe.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: true, feito: 'forma de pagamento mudada no pedido' });
      expect(ultimo().texto).toContain('Avisei o entregador pelo app.');
      expect(await q(`select origem, motivo, texto from entregador_aviso where pedido_id = $1`, [p.id])).toEqual([
        { origem: 'atendimento', motivo: 'outro', texto: 'O pagamento do pedido nº 57 mudou: Cartão (maquininha). Leve a maquininha.' },
      ]);
      expect((await daPorta(p.id)).pagamentos[0]).toMatchObject({ meio: 'cartao', valor: 45 });
      // sem o app do entregador (sem entregador da loja): grava, e o caso abre para a equipe avisar
      const l2 = await loja();
      const p2 = await pedidoAceito(l2);
      const c2 = await l2.ctx();
      await q(`update pedido_externo set status = 'despachado' where id = $1`, [p2.id]);
      await roboComEquipe.mexerNosItens(c2, { acao: 'pedido_pagamento', observacao: 'cartão' });
      const conf2: any = await roboComEquipe.mexerNosItens(c2, { acao: 'confirmar_mudanca' });
      expect(conf2).toMatchObject({ ok: true, feito: 'forma de pagamento mudada no pedido' });
      expect(l2.doCliente()[l2.doCliente().length - 1].texto).toContain('Não consegui avisar o entregador pelo app: a equipe avisa.');
      const [caso] = await q(`select tipo, mensagem from atendimento_chamado where tenant_id = $1`, [l2.t]);
      expect(caso).toMatchObject({ tipo: 'mudanca', mensagem: expect.stringContaining('avise o entregador') });
    });


    // FIN-R14-06 (auditoria do Financeiro, rodada 14): na loja COM servidor, o recado ao entregador só sai quando a loja APLICA a
    // forma (a decisão gravada); recusada ou vencida, nenhum recado; a rotina de novo não repete.
    it('FIN-R14-06: na loja com servidor e o pedido na rua, o recado ao entregador só depois de a loja aplicar — recusa e vencida, nenhum', async () => {
      const recados = (pedidoId: string) => q(`select texto from entregador_aviso where pedido_id = $1`, [pedidoId]);
      const naRuaComServidor = async () => {
        const l = await loja();
        const p = await pedidoAceito(l);
        await q(`update pedido_externo set status = 'despachado', entregador_id = $2 where id = $1`, [p.id, l.gestor]);
        await appHa(l, 0);
        await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.17')`, [l.t, l.u]);
        const c = await l.ctx();
        await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
        const r: any = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
        expect(r).toMatchObject({ ok: true, feito: 'forma de pagamento pedida ao servidor da loja (a decisão chega ao cliente por aqui)' });
        const [a] = await q(`select id from pedido_alteracao where pedido_id = $1`, [p.id]);
        return { l, p, alteracao: a.id as string };
      };
      // A loja APLICA: o recado sai agora, uma vez só.
      const um = await naRuaComServidor();
      expect(await recados(um.p.id)).toEqual([]); // pedida: nada ao entregador ainda
      await q(`update pedido_alteracao set situacao = 'aplicada' where id = $1`, [um.alteracao]);
      await robo.avisarDecisoesDasMudancas();
      expect(await recados(um.p.id)).toEqual([{ texto: 'O pagamento do pedido nº 57 mudou: Cartão (maquininha). Leve a maquininha.' }]);
      expect(um.l.doCliente()[um.l.doCliente().length - 1].texto).toBe(
        '✅ A loja confirmou: o pagamento do pedido nº 57 agora é Cartão (maquininha). O entregador leva a maquininha. Avisei o entregador pelo app.',
      );
      await robo.avisarDecisoesDasMudancas(); // de novo: nada repete
      expect(await recados(um.p.id)).toHaveLength(1);
      // A loja RECUSA: nenhum recado (a forma de antes continua).
      const dois = await naRuaComServidor();
      await q(`update pedido_alteracao set situacao = 'recusada' where id = $1`, [dois.alteracao]);
      await robo.avisarDecisoesDasMudancas();
      expect(await recados(dois.p.id)).toEqual([]);
      expect(dois.l.doCliente()[dois.l.doCliente().length - 1].texto).toContain('A loja não conseguiu mudar o pedido nº 57 agora');
      // Venceu sem resposta: nenhum recado.
      const tres = await naRuaComServidor();
      await q(`update pedido_alteracao set created_at = now() - interval '30 minutes' where id = $1`, [tres.alteracao]);
      await robo.avisarDecisoesDasMudancas();
      expect(await recados(tres.p.id)).toEqual([]);
    });

    it('para a equipe: o pedido já pago (FP-4), o ajuste desligado, o Pix agora; a forma que não está no cardápio pede outra', async () => {
      const l = await loja();
      const c = await l.ctx();
      const p = await pedidoAceito(l);
      await q(`insert into robo_config (tenant_id, muda_forma) values ($1, false) on conflict (tenant_id) do update set muda_forma = false`, [l.t]);
      let r: any = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      expect(r).toMatchObject({ ok: false, motivo: 'forma_desligado', chamaEquipe: true });
      expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeMudarPagamento: false, motivoPagamento: 'forma_desligado' });
      await q(`update robo_config set muda_forma = true where tenant_id = $1`, [l.t]);
      r = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
      expect(r).toMatchObject({ ok: false, motivo: 'pix_agora', chamaEquipe: true });
      r = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cheque' });
      expect(r).toMatchObject({ ok: false, motivo: 'forma', formas: ['Dinheiro', 'Cartão na entrega'] });
      // o pedido já pago fora da entrega
      await q(`update pedido_externo set pago = true, status_pagamento = 'aprovado' where id = $1`, [p.id]);
      r = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      expect(r).toMatchObject({ ok: false, motivo: 'ja_pago', chamaEquipe: true });
      expect(r.mensagem).toContain('não precisa pagar de novo');
    });
  });

  // ── C14/E4, P1c (CPF-1 a CPF-5 — `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026): o CPF na nota do
  //    pedido já feito pelo atendente. O fiscal de verdade lê a configuração e a nota da venda; a troca em si (cancelar na SEFAZ e
  //    emitir) é provada em `fiscal/troca-pelo-cpf.spec.ts` — aqui ela reproduz o efeito no banco (a nota de antes cancelada, a
  //    nova autorizada com o CPF). O aviso à equipe é o caso de verdade, que NÃO cala o atendente.
  describe('o CPF na nota do pedido já feito (C14/E4, P1c)', () => {
    const CPF = '52998224725';
    const FORMATADO = '529.982.247-25';
    const ESCONDIDO = '***.982.247-**';
    const fiscalDoCpf = new FiscalService(db, auditoria);
    const trocas: any[] = [];
    (fiscalDoCpf as any).trocarNotaPeloCpf = async (tenantId: string, _ator: string | null, comandaId: string, notaId: string) => {
      trocas.push({ tenantId, comandaId, notaId });
      const [antes] = await q(`update nota_fiscal set status = 'cancelada', cancelada_em = now() where id = $1 returning numero, serie`, [notaId]);
      const [nova] = await q(
        `insert into nota_fiscal (tenant_id, comanda_id, serie, numero, status, emitida_em, qrcode, xml)
         values ($1,$2,$3,$4,'autorizada',now(),'https://www.fazenda.rj.gov.br/nfce/consulta?p=TESTE',$5) returning id, numero, serie`,
        [tenantId, comandaId, antes.serie, antes.numero + 1, `<NFe><infNFe><dest><CPF>${CPF}</CPF></dest></infNFe></NFe>`],
      );
      return {
        situacao: 'trocada',
        cancelada: { numero: antes.numero, serie: antes.serie },
        nova: { id: nova.id, numero: nova.numero, serie: nova.serie, status: 'autorizada', qrcode: 'https://www.fazenda.rj.gov.br/nfce/consulta?p=TESTE' },
      };
    };
    const deliveryDoCpf = new (DeliveryService as any)(
      db, vendas, producao, cashback, beneficio(), eventos, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, auditoria, undefined, undefined, undefined, undefined, fiscalDoCpf,
    ) as DeliveryService;
    const roboDoCpf = new RoboPedidoService(db, cardapio, whats, oficial, deliveryDoCpf, atendimentoDeVerdade);
    // A loja passa a emitir DEPOIS do aceite (o aceite emitiria de verdade, sem certificado).
    const emite = (l: Loja) => q(`insert into fiscal_config (tenant_id, unidade_id, ativo) values ($1, null, true)`, [l.t]);
    const notaSemCpf = (l: Loja, comandaId: string, minutos: number) =>
      q(
        `insert into nota_fiscal (tenant_id, unidade_id, comanda_id, serie, numero, status, chave, protocolo, emitida_em, created_at, xml)
         values ($1,$2,$3,90,4511,'autorizada',$4,'333260002547395', now() - ($5 || ' minutes')::interval, now() - ($5 || ' minutes')::interval,
                 '<NFe><infNFe><emit><CNPJ>12345678000195</CNPJ></emit></infNFe></NFe>') returning id`,
        [l.t, l.u, comandaId, '3'.repeat(44), String(minutos)],
      ).then((r) => r[0].id as string);
    const docDoPedido = async (id: string) => (await q(`select documento_cliente from pedido_externo where id = $1`, [id]))[0].documento_cliente;
    const casosDa = (l: Loja) => q(`select id, tipo, nivel, mensagem, detalhe from atendimento_chamado where tenant_id = $1 order by criado_em`, [l.t]);
    const daConversa = (l: Loja) => l.doCliente().map((e) => e.texto);
    const nadaEscrito = (l: Loja) => expect(daConversa(l).some((t) => t.includes(FORMATADO) || t.includes(CPF))).toBe(false);
    beforeEach(() => void (trocas.length = 0));

    it('CPF-5 — a loja não emite pelo Regem: grava no pedido e no cadastro, avisa a equipe pelo caso que NÃO cala o atendente', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const c = await l.ctx();
      const r: any = await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: `meu cpf é ${FORMATADO}` });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'cpf_na_nota' } });
      expect(ultimo().texto).toBe(`Anotei o CPF ${ESCONDIDO} no pedido nº 57 ✅ Avisei a equipe da loja para a nota sair com ele.`);
      nadaEscrito(l);
      expect(await docDoPedido(p.id)).toBe(CPF);
      const [cli] = await q(`select c.cpf from cliente c join pedido_externo p on p.cliente_id = c.id where p.id = $1`, [p.id]);
      if (cli) expect(cli.cpf).toBe(CPF);
      const [caso] = await casosDa(l);
      expect(caso).toMatchObject({ tipo: 'outro', nivel: 5, detalhe: { naoCala: true, robo: { quer: `Pôr na nota o CPF ${FORMATADO}` } } });
      expect(caso.mensagem).toContain(ESCONDIDO);
      expect(caso.mensagem).not.toContain(FORMATADO);
      // não cala: o atendente segue com o cliente
      expect((await estadoDaPausa(db, l.t, l.celular)).pausado).toBe(false);
      // o chamado de verdade depois abre o SEU caso (não se soma ao aviso) e cala
      const outro: any = await atendimentoDeVerdade.abrirPeloRobo(l.t, l.u, { tipo: 'humano', telefone: l.celular, mensagem: 'quer falar com alguém' });
      expect(outro.id).not.toBe(caso.id);
      expect(outro.jaAberto).toBeUndefined();
      expect((await estadoDaPausa(db, l.t, l.celular)).pausado).toBe(true);
      // e um segundo aviso do CPF se soma ao aviso (não ao chamado)
      await roboDoCpf.mexerNosItens(c, { acao: 'pedido_cpf', observacao: FORMATADO });
      const casos = await casosDa(l);
      expect(casos).toHaveLength(2);
      expect(casos.filter((x: any) => x.detalhe?.naoCala === true)).toHaveLength(1);
    });

    it('resolver o aviso do CPF não devolve a conversa ao atendente quando a equipe a pausou', async () => {
      const l = await loja();
      await pedidoAceito(l);
      const c = await l.ctx();
      await pausarConversa(db, { tenantId: l.t, telefone: l.celular, minutos: 60, motivo: 'atendente' });
      await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: FORMATADO });
      const [aviso] = await casosDa(l);
      expect(aviso.detalhe).toMatchObject({ naoCala: true });
      await q(`update atendimento_chamado set status = 'resolvido', resolvido_em = now() + interval '1 second' where id = $1`, [aviso.id]);
      expect((await estadoDaPausa(db, l.t, l.celular)).pausado).toBe(true);
    });

    it('a venda ainda sem nota: o CPF vai no pedido e a nota que sair o leva', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await emite(l);
      const c = await l.ctx();
      const r: any = await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: CPF });
      expect(r).toMatchObject({ ok: true, feito: 'CPF na nota do pedido nº 57: gravado' });
      expect(ultimo().texto).toBe(`Pronto! A nota do pedido nº 57 vai sair com o CPF ${ESCONDIDO} ✅`);
      expect(await docDoPedido(p.id)).toBe(CPF);
      expect(await casosDa(l)).toHaveLength(0);
      expect(trocas).toHaveLength(0);
    });

    it('CPF-3 — a nota emitida há 10 min sem o CPF: cancela e emite de novo; o cliente recebe o link da nota nova', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await emite(l);
      const nota = await notaSemCpf(l, p.comandaId, 10);
      const c = await l.ctx();
      const r: any = await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: FORMATADO });
      expect(r).toMatchObject({ ok: true, feito: 'CPF na nota do pedido nº 57: trocada' });
      expect(trocas).toEqual([{ tenantId: l.t, comandaId: p.comandaId, notaId: nota }]);
      const [primeira, link] = daConversa(l).slice(-2);
      expect(primeira).toBe(`A nota do pedido nº 57 já tinha saído sem o CPF. Cancelei e emiti de novo com o CPF ${ESCONDIDO} ✅ A nota nova está aqui 👇`);
      expect(link).toBe('📄 NFC-e do pedido nº 57: https://www.fazenda.rj.gov.br/nfce/consulta?p=TESTE');
      nadaEscrito(l);
      expect(await docDoPedido(p.id)).toBe(CPF); // gravado ANTES da nota nova (é de lá que ela lê)
      expect(await casosDa(l)).toHaveLength(0);
      // de novo: a nota que vale já tem o CPF
      await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: FORMATADO });
      expect(ultimo().texto).toBe(`A nota do pedido nº 57 já saiu com o CPF ${ESCONDIDO} ✅`);
      expect(trocas).toHaveLength(1);
    });

    it('CPF-4 — a nota emitida há 40 min: explica o prazo, anota no cadastro e não chama a equipe; o pedido fica como a nota', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await emite(l);
      await notaSemCpf(l, p.comandaId, 40);
      const c = await l.ctx();
      await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: FORMATADO });
      expect(ultimo().texto).toContain('A nota só pode ser trocada até 30 minutos depois de emitida, e esse prazo passou 😕');
      expect(ultimo().texto).toContain('Anotei o seu CPF no cadastro');
      expect(await docDoPedido(p.id)).toBeNull();
      expect(await casosDa(l)).toHaveLength(0);
      expect(trocas).toHaveLength(0);
    });

    it('o ajuste "O atendente troca a nota para pôr o CPF" desligado: grava no pedido e avisa a equipe (sem trocar)', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await emite(l);
      await notaSemCpf(l, p.comandaId, 10);
      await q(`insert into robo_config (tenant_id, troca_nota_cpf) values ($1, false) on conflict (tenant_id) do update set troca_nota_cpf = false`, [l.t]);
      const c = await l.ctx();
      await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: FORMATADO });
      expect(ultimo().texto).toBe(`Anotei o CPF ${ESCONDIDO} no pedido nº 57. A troca da nota fica com a equipe da loja: já avisei 👍`);
      expect(trocas).toHaveLength(0);
      expect(await docDoPedido(p.id)).toBe(CPF);
      const [caso] = await casosDa(l);
      expect(caso).toMatchObject({ nivel: 5, detalhe: { naoCala: true } });
      expect(caso.mensagem).toContain('ajuste desligado');
    });

    it('o teto do atendente (Q12): a 3ª troca do mesmo cliente em 24 h é com a equipe; a troca feita pela equipe e a de ontem não contam', async () => {
      const l = await loja();
      const trocada = (o: { horas?: number; por?: string | null; numero: string; comandaId: string }) =>
        q(
          `insert into nota_fiscal (tenant_id, unidade_id, comanda_id, serie, numero, status, emitida_em, cancelada_em, cancelada_por_id, justificativa_cancelamento)
           values ($1,$2,$3,90,$4,'cancelada', now(), now() - ($5 || ' hours')::interval, $6, $7)`,
          [l.t, l.u, o.comandaId, 100 + Number(o.numero), String(o.horas ?? 1), o.por ?? null, JUSTIFICATIVA_DO_CPF],
        );
      // Os pedidos antes de a loja emitir (o aceite emitiria de verdade); o último é o da conversa.
      const antes: Record<string, string> = {};
      for (const numero of ['41', '42', '43', '44']) antes[numero] = (await pedidoAceito(l, { numero })).comandaId;
      await trocada({ numero: '41', comandaId: antes['41'] });
      await trocada({ numero: '42', comandaId: antes['42'], por: l.gestor });
      await trocada({ numero: '43', comandaId: antes['43'], horas: 25 });
      const p = await pedidoAceito(l);
      await emite(l);
      await notaSemCpf(l, p.comandaId, 10);
      const c = await l.ctx();
      const teto = () => (roboDoCpf as any).passouDoTeto(c, 'trocasDeNota', { unidadeId: l.u, clienteId: null });
      expect(await teto()).toBeNull(); // uma só conta
      await trocada({ numero: '44', comandaId: antes['44'] });
      expect(await teto()).toContain('2 trocas de nota para este cliente');

      const r: any = await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: FORMATADO });
      expect(r.feito).toContain('troca_teto');
      expect(trocas).toHaveLength(0);
      expect(ultimo().texto).toBe(`Anotei o CPF ${ESCONDIDO} no pedido nº 57. A troca da nota fica com a equipe da loja: já avisei 👍`);
      expect(await docDoPedido(p.id)).toBe(CPF);
      const [caso] = await casosDa(l);
      expect(caso).toMatchObject({ nivel: 5, detalhe: { naoCala: true } });
      expect(caso.mensagem).toContain('2 trocas de nota para este cliente em 24 horas');
      expect(caso.mensagem).toContain('cancele a NFC-e nº 4511');
    });

    it('a loja com o servidor ligado: nada se grava na cópia do pedido daqui (a do servidor a sobrescreveria) — a equipe troca', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      await emite(l);
      await notaSemCpf(l, p.comandaId, 10);
      await q(`insert into edge_heartbeat (tenant_id, unidade_id, versao) values ($1,$2,'1.30.17')`, [l.t, l.u]);
      const c = await l.ctx();
      await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: FORMATADO });
      expect(ultimo().texto).toContain('A troca da nota fica com a equipe da loja');
      expect(await docDoPedido(p.id)).toBeNull();
      expect(trocas).toHaveLength(0);
      const [caso] = await casosDa(l);
      expect(caso.mensagem).toContain('servidor da loja');
    });

    it('o CPF com dígito errado: pede de novo e nada é gravado; o pedido cancelado não tem nota', async () => {
      const l = await loja();
      const p = await pedidoAceito(l);
      const c = await l.ctx();
      const r: any = await roboDoCpf.mexerNosItens(c, { acao: 'cpf_na_nota', observacao: '123.456.789-00' });
      expect(r).toMatchObject({ ok: false, motivo: 'cpf' });
      expect(ultimo().texto).toBe('Esse CPF não confere 🤔 Pode mandar os 11 números de novo?');
      expect(await docDoPedido(p.id)).toBeNull();
      expect(await casosDa(l)).toHaveLength(0);
      await q(`update pedido_externo set status = 'cancelado' where id = $1`, [p.id]);
      await expect(deliveryDoCpf.cpfNaNota(l.t, p.id, { documento: CPF, trocarANota: true, origem: 'robo' })).rejects.toMatchObject({
        response: { code: 'PEDIDO_CANCELADO' },
      });
    });
  });

  // ── C14 P1b-2 (FP-3 — `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026): o pedido do cardápio no Pix
  //    AINDA NÃO PAGO vira pagamento na entrega. O Pix é cancelado no banco ANTES (a troca só segue com o banco dizendo
  //    "cancelado"); o Pix que caiu antes vale; o banco que não deixa cancelar (PagBank, Rede) fica com a equipe. O Mercado Pago é
  //    o simulado do topo; o resto (a venda, o aceite automático, a página do pedido) é o de verdade.
  describe('o Pix ainda não pago vira pagamento na entrega (C14 P1b-2)', () => {
    const tokenDeVerdade = (cardapio as any).resolveMpToken;
    beforeAll(() => {
      (cardapio as any).resolveMpToken = async () => 'token-de-teste';
    });
    afterAll(() => {
      (cardapio as any).resolveMpToken = tokenDeVerdade;
    });
    beforeEach(() => {
      mockMercadoPago.status = [];
      mockMercadoPago.cancelados = [];
      mockMercadoPago.criados = [];
    });

    /** O pedido nº 57 no Pix, esperando o pagamento (como o checkout grava): R$ 45, sem venda ainda. `provedor` null = sem Pix gerado. */
    async function pedidoNoPix(l: Loja, provedor: string | null = 'mercadopago') {
      const total = 45;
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
          total,
          itens: [
            { produtoId: l.xbacon, descricao: 'X-Bacon de teste', quantidade: 1, precoUnitario: 32, opcaoIds: [] },
            { produtoId: l.suco, descricao: 'Suco de teste', quantidade: 1, precoUnitario: 7, opcaoIds: [] },
          ],
          valorBruto: 39,
          pagamentos: [{ rotulo: 'Pix', forma: 'pix', valor: total, prepago: true }],
          valorPagoCliente: total,
        } as any,
        { clientRef: randomUUID(), taxaEntrega: 6, statusPagamento: 'aguardando', naoAutoAceitar: true, repetidoConferido: true } as any,
      );
      await q(
        `update pedido_externo set endereco_rua = 'Rua das Flores', endereco_numero = '120', endereco_bairro = 'Centro',
                gateway_provider = $2, gateway_payment_id = $3 where id = $1`,
        [ped.id, provedor, provedor ? 'pix-do-pedido-57' : null],
      );
      return ped.id as string;
    }
    const doPedido = async (id: string) =>
      (await q(
        `select status, status_pagamento, forma_pagamento, troco_para::float8 as troco, pagamentos, pago, comanda_id from pedido_externo where id = $1`,
        [id],
      ))[0];

    it('dinheiro com troco: a conferência, o Pix cancelado no banco, a porta gravada e o pedido na loja; a página não gera outro Pix', async () => {
      const l = await loja();
      const id = await pedidoNoPix(l);
      const c = await l.ctx();
      expect(((await robo.ver(c)) as any).pedidoFeito).toMatchObject({ podeMudarPagamento: true, comoMudarPagamento: expect.stringContaining('ainda NÃO FOI PAGO') });
      let r: any = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'dinheiro troco 100' });
      expect(r).toMatchObject({ ok: true, feito: 'conferência da forma de pagamento enviada' });
      expect(ultimo().texto).toContain('💳 Pagamento: Pix → Dinheiro (troco para R$ 100,00)');
      expect(ultimo().texto).toContain('O Pix do pedido fica cancelado (não dá mais para pagar por ele) e o pedido vai para a loja.');
      expect(mockMercadoPago.cancelados).toEqual([]); // nada no banco antes do "Pode alterar"
      mockMercadoPago.status = ['pending', 'cancelled'];
      r = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: true, feito: 'Pix cancelado no banco: o pagamento agora é na entrega e o pedido foi para a loja' });
      expect(mockMercadoPago.cancelados).toEqual(['pix-do-pedido-57']);
      expect(ultimo().texto).toBe(
        '✅ Pronto! Cancelei o Pix do pedido nº 57: o pagamento agora é Dinheiro (troco para R$ 100,00), na entrega, e o pedido já foi para a loja.',
      );
      const p = await doPedido(id);
      expect(p).toMatchObject({
        status_pagamento: 'na_entrega',
        forma_pagamento: 'entrega',
        troco: 100,
        pago: false,
        pagamentos: [{ rotulo: 'Dinheiro', forma: 'entrega', meio: 'dinheiro', valor: 45, prepago: false, troco: 100 }],
      });
      // o aceite automático (como o Pix pago): a venda existe
      expect(p.status).not.toBe('novo');
      expect(p.comanda_id).toBeTruthy();
      // a página aberta de antes não gera outra cobrança
      await expect(cardapio.pagarPedidoPublico(c.token, id)).rejects.toThrow('O pagamento deste pedido agora é na entrega.');
    });

    it('o Pix caiu antes do cancelamento: o pedido segue PAGO (nada é cancelado no banco nem cobrado na porta)', async () => {
      const l = await loja();
      const id = await pedidoNoPix(l);
      const c = await l.ctx();
      await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      mockMercadoPago.status = ['approved'];
      const r: any = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: true, motivo: 'ja_pago' });
      expect(ultimo().texto).toBe('O Pix do pedido nº 57 já caiu ✅ Não precisa pagar na entrega: o pedido já foi para a loja.');
      expect(mockMercadoPago.cancelados).toEqual([]);
      const p = await doPedido(id);
      expect(p).toMatchObject({ pago: true, status_pagamento: 'aprovado', forma_pagamento: 'Pix' }); // como o checkout grava (conferido na nuvem)
    });

    it('o banco não confirma o cancelamento: nada muda (o Pix continua valendo) e a equipe é chamada', async () => {
      const l = await loja();
      const id = await pedidoNoPix(l);
      const c = await l.ctx();
      await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      mockMercadoPago.status = ['pending', 'pending'];
      const r: any = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: false, motivo: 'sem_resposta' });
      expect(ultimo().texto).toContain('nada mudou: o Pix continua valendo');
      expect(await doPedido(id)).toMatchObject({ status: 'novo', status_pagamento: 'aguardando', forma_pagamento: 'Pix', pago: false });
      expect(chamados).toEqual([expect.objectContaining({ tipo: 'mudanca', pedidoId: id })]);
    });

    it('sem Pix gerado: troca direto (nada a cancelar); o PagBank não deixa cancelar — a troca fica com a equipe', async () => {
      const l = await loja();
      const id = await pedidoNoPix(l, null);
      const c = await l.ctx();
      await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão' });
      const r: any = await robo.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r).toMatchObject({ ok: true });
      expect(await doPedido(id)).toMatchObject({ status_pagamento: 'na_entrega', forma_pagamento: 'entrega' });
      expect(mockMercadoPago.cancelados).toEqual([]);

      const l2 = await loja();
      await pedidoNoPix(l2, 'pagseguro');
      const c2 = await l2.ctx();
      expect(((await robo.ver(c2)) as any).pedidoFeito).toMatchObject({ podeMudarPagamento: false, motivoPagamento: 'pix_sem_cancelar' });
      const r2: any = await robo.mexerNosItens(c2, { acao: 'pedido_pagamento', observacao: 'cartão' });
      expect(r2).toMatchObject({ ok: false, motivo: 'pix_sem_cancelar', chamaEquipe: true });
    });

    it('com o Pix esperando, mudar item espera o Pix; a troca direta no serviço: cancelado e "não espera o Pix"', async () => {
      const l = await loja();
      const id = await pedidoNoPix(l);
      const c = await l.ctx();
      const r: any = await robo.mexerNosItens(c, { acao: 'pedido_por', produto: 'Água de teste', quantidade: 1 });
      expect(r).toMatchObject({ ok: false, motivo: 'pix_esperando', chamaEquipe: false });
      // o prazo dos 10 minutos cancelou no meio
      await q(`update pedido_externo set status = 'cancelado' where id = $1`, [id]);
      expect(await cardapio.trocarPixPelaEntrega(l.t, id, { parcelas: [{ forma: 'entrega', meio: 'cartao' }] })).toEqual({ situacao: 'cancelado' });
      // o pedido aceito na entrega não espera Pix nenhum
      const aceito = await pedidoAceito(l);
      await expect(cardapio.trocarPixPelaEntrega(l.t, aceito.id, { parcelas: [{ forma: 'entrega', meio: 'cartao' }] })).rejects.toMatchObject({
        response: { code: 'PIX_NAO_AGUARDA' },
      });
    });
  });

  // A noite de 26/12/2026 (ERR-2050): um cliente pediu o código do Pix três vezes, o atendente respondeu que não tinha como mandar e o
  // pedido venceu. Na semana, 13 pedidos cancelados assim.
  describe('o Pix do pedido de novo e o pedido que o prazo cancelou', () => {
    const tokenDeVerdade = (cardapio as any).resolveMpToken;
    const pagseguroDeVerdade = (cardapio as any).resolvePagseguroToken;
    beforeAll(() => {
      (cardapio as any).resolveMpToken = async () => 'token-de-teste';
      (cardapio as any).resolvePagseguroToken = async () => null;
    });
    afterAll(() => {
      (cardapio as any).resolveMpToken = tokenDeVerdade;
      (cardapio as any).resolvePagseguroToken = pagseguroDeVerdade;
    });
    beforeEach(() => {
      mockMercadoPago.criados = [];
    });
    async function esperandoOPix(l: Loja, feitoHaMin = 3) {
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
          itens: [{ produtoId: l.xbacon, descricao: 'X-Bacon de teste', quantidade: 1, precoUnitario: 32, opcaoIds: [] }],
          valorBruto: 39,
          pagamentos: [{ rotulo: 'Pix', forma: 'pix', valor: 45, prepago: true }],
          valorPagoCliente: 45,
        } as any,
        { clientRef: randomUUID(), taxaEntrega: 6, statusPagamento: 'aguardando', naoAutoAceitar: true, repetidoConferido: true } as any,
      );
      await q(
        `update pedido_externo set gateway_provider = 'mercadopago', gateway_payment_id = 'pix-do-pedido-57', criado_em = now() - make_interval(mins => $2) where id = $1`,
        [ped.id, feitoHaMin],
      );
      return ped.id as string;
    }

    it('dentro do prazo: manda o MESMO código, com a hora em que vence, e não mexe no pedido', async () => {
      const l = await loja();
      const id = await esperandoOPix(l);
      const c = await l.ctx();
      const visto: any = ((await robo.ver(c)) as any).pedidoFeito;
      expect(visto.comoMandarOPixDeNovo).toMatch(/observacao = "pix".*vale até \d\dh\d\d/s);
      const antes = enviados.length;
      const r: any = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
      expect(r).toMatchObject({ ok: true, pixEnviado: true, feito: 'o código do Pix foi mandado de novo' });
      const novos = enviados.slice(antes).map((e) => e.texto);
      expect(novos).toHaveLength(2);
      expect(novos[0]).toMatch(/^Aqui está de novo o Pix de R\$ 45,00 do pedido nº 57 👇\nVale até \d\dh\d\d\./);
      expect(novos[1]).toBe('00020126-CODIGO-PIX-DE-TESTE');
      expect(mockMercadoPago.criados).toEqual([`pedido-${id}`]); // a chave do pedido: nunca uma segunda cobrança
      expect((await q(`select status, status_pagamento from pedido_externo where id = $1`, [id]))[0]).toEqual({ status: 'novo', status_pagamento: 'aguardando' });
    });

    it('uma parte no Pix não dá nesse pedido: diz as duas saídas que há (o Pix inteiro ou tudo na entrega)', async () => {
      const l = await loja();
      await esperandoOPix(l);
      const r: any = await robo.mexerNosItens(await l.ctx(), { acao: 'pedido_pagamento', observacao: 'pix 25 + cartão' });
      expect(r).toMatchObject({ ok: false, motivo: 'pix_esperando', chamaEquipe: false });
      expect(r.mensagem).toContain('já espera o Pix do valor inteiro (R$ 45,00)');
      expect(r.mensagem).toContain('em duas formas');
      expect(mockMercadoPago.criados).toEqual([]);
    });

    it('o prazo acabou e o sistema ainda não cancelou: o código não vai; oferece pagar na entrega', async () => {
      const l = await loja();
      await esperandoOPix(l, 11);
      const c = await l.ctx();
      expect(((await robo.ver(c)) as any).pedidoFeito.comoMandarOPixDeNovo).toBeUndefined();
      const antes = enviados.length;
      const r: any = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'pix' });
      expect(r).toMatchObject({ ok: false, motivo: 'pix_venceu' });
      expect(r.mensagem).toContain('Ofereça pagar na entrega');
      expect(enviados.length).toBe(antes);
      expect(mockMercadoPago.criados).toEqual([]);
    });

    it('cancelado pelo prazo: o robô diz o que houve e "repetir" põe os itens DESSE pedido; depois de 3 horas, não', async () => {
      const l = await loja();
      const id = await esperandoOPix(l, 14);
      await q(`update pedido_externo set status = 'cancelado', motivo_cancelamento = 'Pagamento PIX não recebido no prazo (10 min)' where id = $1`, [id]);
      const c = await l.ctx();
      const visto: any = await robo.ver(c);
      expect(visto.ultimoPedido.comoFalar).toContain('foi cancelado porque o Pix não foi pago no prazo de 10 minutos');
      const r: any = await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'dinheiro' });
      expect(r).toMatchObject({ ok: false, motivo: 'pix_venceu', chamaEquipe: false });
      expect(r.mensagem).toContain('acao = repetir');
      // o cancelado por outro motivo (ou o antigo) continua "não achei"
      await q(`update pedido_externo set criado_em = now() - interval '4 hours' where id = $1`, [id]);
      expect(await robo.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'dinheiro' })).toMatchObject({ ok: false, motivo: 'sem_pedido_feito' });
      expect(((await robo.ver(c)) as any).ultimoPedido).toBeUndefined();
      await q(`update pedido_externo set criado_em = now() - interval '14 minutes' where id = $1`, [id]);
      const rep: any = await robo.mexerNosItens(c, { acao: 'repetir' });
      expect(rep.feito).toContain('último pedido repetido (o nº 57');
      expect(JSON.stringify(rep.pedido.itens)).toContain('X-Bacon');
    });
  });

  // "Cara de formulário" (C4/C5/C6/C14 com nota 8 na 10ª rodada): o dono aprovou em 03/12/2026 a frase curta da IA em cima da
  // conferência da mudança — o bloco, os botões e a ordem ficam como estão.
  describe('a frase da IA antes da conferência da mudança (abertura)', () => {
    it('vai em cima do bloco, na mesma mensagem, e o jaMandou a leva; com valor, o bloco sai sozinho; o passo seguinte não a repete', async () => {
      const l = await loja();
      await pedidoAceito(l); // R$ 45 em dinheiro, troco para R$ 50
      const c = await l.ctx();
      const bloco = ['Mudança no pedido nº 57', '📝 Para o entregador: não buzinar, bebê dormindo', 'Total: R$ 45,00 (não muda)', '', 'Confere a mudança 👇'].join('\n');

      // A observação para o entregador: a frase (espaços e quebras juntados) + uma linha em branco + o bloco de sempre.
      let r: any = await roboComTrava.mexerNosItens(c, {
        acao: 'pedido_observacao',
        observacao: 'não buzinar, bebê dormindo',
        abertura: '  Claro, Ana!\nCom o bebê dormindo, o entregador não buzina ',
      });
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca', opcoes: ['Pode alterar', 'Deixar como estava'] } });
      expect(ultimo().texto).toBe(`Claro, Ana! Com o bebê dormindo, o entregador não buzina\n\n${bloco}`);
      // O eco: o que a IA repetir da frase sai da resposta dela (tirarOEcoDoPasso lê o jaMandou).
      expect(r.jaMandou).toBe(ultimo().texto);

      // A frase com valor não passa: o bloco vai sozinho, como antes.
      await roboComTrava.mexerNosItens(c, { acao: 'desistir_da_mudanca' });
      r = await roboComTrava.mexerNosItens(c, { acao: 'pedido_observacao', observacao: 'não buzinar, bebê dormindo', abertura: 'Claro! Continua R$ 45,00' });
      expect(ultimo().texto).toBe(bloco);
      expect(r.jaMandou).toBe(bloco);

      // Pôr um item que passa do troco: a frase vai em cima da PERGUNTA do troco (a primeira mensagem da mudança)...
      await roboComTrava.mexerNosItens(c, { acao: 'desistir_da_mudanca' });
      r = await roboComTrava.mexerNosItens(c, { acao: 'pedido_por', produto: 'batata', abertura: 'Boa escolha, Ana!' });
      expect(r).toMatchObject({ ok: true, feito: 'pergunta do troco da mudança enviada' });
      expect(ultimo().texto.startsWith('Boa escolha, Ana!\n\nMudança no pedido nº 57\n➕ 1 Batata de teste — R$ 12,00')).toBe(true);
      // ...e a conferência que vem depois do troco sai sem frase (troco_da_mudanca não leva abertura, mesmo que a IA mande).
      r = await roboComTrava.mexerNosItens(c, { acao: 'troco_da_mudanca', observacao: '100', abertura: 'Perfeito, Ana!' });
      expect(r).toMatchObject({ ok: true, feito: 'conferência da mudança enviada' });
      expect(ultimo().texto.startsWith('Mudança no pedido nº 57\n➕ 1 Batata de teste — R$ 12,00')).toBe(true);
      expect(ultimo().texto).not.toContain('Perfeito');

      // A forma de pagar na porta: a mesma frase em cima da conferência da forma.
      await roboComTrava.mexerNosItens(c, { acao: 'desistir_da_mudanca' });
      r = await roboComTrava.mexerNosItens(c, { acao: 'pedido_pagamento', observacao: 'cartão', abertura: 'Sem problema, Ana!' });
      expect(r).toMatchObject({ ok: true, feito: 'conferência da forma de pagamento enviada' });
      expect(ultimo().texto.startsWith('Sem problema, Ana!\n\n')).toBe(true);
      expect(ultimo().texto).toContain('💳 Pagamento: Dinheiro (troco para R$ 50,00) → Cartão (maquininha)');
      expect(r.jaMandou).toBe(ultimo().texto);
    });
  });

  // ── A DEVOLUÇÃO PARCIAL DO PIX (mig 557 — `mockups/regem-estorno-parcial-pix.html`, decisões EP-1 a EP-11; o dono: "bem feito e
  //    testado para só estornar o valor correto"). O banco (gateway) é falso e anota cada pedido de devolução; o resto é de verdade:
  //    a alteração da equipe (`DeliveryService.alterar`), a venda, a fila `pedido_devolucao_pix` e a rotina. O que se prova: a conta
  //    com cupom (R$ 28,80, nunca o preço cheio), a fila na MESMA gravação, a recusa de um centavo de diferença, a repetição sem
  //    devolução em dobro, a equipe com a senha do gerente, o cashback na equipe e o cancelamento depois que pede só o resto.
  describe('a devolução parcial do Pix (mig 557)', () => {
    const banco = { situacao: 'feito' as 'feito' | 'processando' | 'erro', pago: 0, devolvido: 0 };
    const pedidosAoBanco: { pagamento: string; valor: number; chave: string }[] = [];
    const devolvedor = {
      devolverParteDoPix: async (_t: string, _provedor: string, pagamento: string, valor: number, chave: string) => {
        pedidosAoBanco.push({ pagamento, valor, chave });
        if (banco.situacao === 'erro') throw new Error('o banco recusou (teste)');
        if (banco.situacao === 'feito') banco.devolvido = Math.round((banco.devolvido + valor) * 100) / 100;
        return { id: `rf-${pedidosAoBanco.length}`, situacao: banco.situacao, devolvido: banco.situacao === 'feito' ? valor : null };
      },
      devolvidoDoPagamento: async () => ({ total: banco.pago, devolvido: banco.devolvido }),
      conferirEstorno: async () => ({ situacao: 'feito' as const }),
    };
    const devolucoes = new DevolucaoPixService(db, devolvedor as any, whats, oficial);
    const roboDev = new RoboPedidoService(db, cardapio, whats, oficial, delivery, atendimento, undefined, undefined, devolucoes);
    const estornosPedidos: { pagamento: string; jaDevolvido: number }[] = [];
    const estornos = new EstornoPixService(db, {
      reembolsarPagamentoTotal: async (_t: string, _p: string, pagamento: string, jaDevolvido: number) => {
        estornosPedidos.push({ pagamento, jaDevolvido });
        return { id: `est-${estornosPedidos.length}`, situacao: 'feito', valor: null };
      },
      conferirEstorno: async () => ({ situacao: 'feito' }),
      estornoJaFeito: async () => false,
      valorDevolvido: async () => null,
    } as any);
    const filaDe = (pedidoId: string) =>
      q(
        `select id, situacao, valor::float8 as valor, desconto::float8 as desconto, provedor, descricao, tentativas, cliente_avisado_em
           from pedido_devolucao_pix where pedido_id = $1 order by criado_em`,
        [pedidoId],
      );
    const ligar = (l: Loja) =>
      q(`insert into robo_config (tenant_id, devolve_item_pix) values ($1, true) on conflict (tenant_id) do update set devolve_item_pix = true`, [l.t]);
    const erroDe = async (p: Promise<unknown>) => {
      const e: any = await p.then(() => null, (x) => x);
      return e?.response?.code ?? e?.message ?? null;
    };

    beforeAll(async () => {
      const tem = async (t: string) => (await q(`select to_regclass(current_schema() || '.' || $1) is not null as ok`, [t]))[0].ok;
      if (!(await tem('pedido_estorno'))) await aplicar('372_pedido_estorno.sql');
      await aplicar('524_estorno_protocolo_e_diferenca.sql');
      await aplicar('557_pedido_devolucao_pix.sql');
    });
    beforeEach(() => {
      pedidosAoBanco.length = 0;
      estornosPedidos.length = 0;
      banco.situacao = 'feito';
      banco.devolvido = 0;
    });
    afterAll(async () => {
      if (empresas.length) {
        await pool.query('delete from pedido_devolucao_pix where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
        await pool.query('delete from pedido_estorno where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      }
    });

    /** O pedido do protótipo, pago no Pix (Mercado Pago): 2 X-Bacon (R$ 32) + 1 Suco (R$ 7) = R$ 71 − cupom = o total. */
    async function pedidoPagoNoPix(l: Loja, o: { cupom?: number; descontos?: any[] } = {}) {
      const cupom = o.cupom ?? 7.1;
      const p = await pedidoAceito(l, {
        tipo: 'retirada',
        troco: null,
        itens: [
          { produtoId: l.xbacon, descricao: 'X-Bacon de teste', quantidade: 2, precoUnitario: 32, opcaoIds: [] },
          { produtoId: l.suco, descricao: 'Suco de teste', quantidade: 1, precoUnitario: 7, opcaoIds: [] },
        ],
        pagamentos: [{ rotulo: 'Pix', forma: 'pix', valor: 71, prepago: true }],
        descontos: o.descontos ?? (cupom ? [{ origem: 'cupom', valor: cupom, campanha: 'DEZ' }] : []),
      });
      const total = Math.round((71 - cupom) * 100) / 100;
      const pagamento = `pix-${p.id.slice(0, 8)}`;
      await q(
        `update pedido_externo set pago = true, status_pagamento = 'aprovado', gateway_provider = 'mercadopago', gateway_payment_id = $2,
                total = $3, valor_pago_cliente = $3, pagamentos = $4::jsonb where id = $1`,
        [p.id, pagamento, total, JSON.stringify([{ rotulo: 'Pix', forma: 'pix', valor: total, prepago: true }])],
      );
      banco.pago = total;
      const [xb] = await q(`select id from comanda_item where comanda_id = $1 and descricao like 'X-Bacon%'`, [p.comandaId]);
      return { ...p, total, pagamento, xBacon: xb.id as string };
    }
    const valoresDe = async (id: string) =>
      (await q(`select total::float8 as total, valor_pago_cliente::float8 as pago, pagamentos from pedido_externo where id = $1`, [id]))[0];

    // Q12 (AG5): "teto de devoluções por dia e por cliente… passou do limite, o caso vai para a equipe". Conta o que o atendente
    // FEZ: o cancelamento a pedido do cliente pago no Pix e o item tirado com a devolução. Nunca o que a equipe fez.
    describe('o teto do atendente (Q12)', () => {
      const roboTeto = new RoboPedidoService(db, cardapio, whats, oficial, deliveryComTrava, atendimentoDeVerdade, undefined, travas, devolucoes);
      const situacao = async (id: string) => (await q(`select status from pedido_externo where id = $1`, [id]))[0].status;
      const teto = (c: any, l: Loja) => (roboTeto as any).passouDoTeto(c, 'devolucoes', { unidadeId: l.u, clienteId: null });
      /** Um pedido pago no Pix que já foi cancelado — pelo atendente, a pedido do cliente, se nada for dito. */
      const cancelado = async (l: Loja, o: { horas?: number; motivo?: string; telefone?: string; naEntrega?: boolean } = {}) => {
        const p = await pedidoPagoNoPix(l, { cupom: 0 });
        await q(
          `update pedido_externo set status = 'cancelado', cancelado_em = now() - ($2 || ' hours')::interval, motivo_cancelamento = $3,
                  cliente_telefone = coalesce($4, cliente_telefone), cliente_id = case when $4::text is null then cliente_id end, pago = not $5::boolean
            where id = $1`,
          [p.id, String(o.horas ?? 1), o.motivo ?? 'Cancelado pelo cliente (WhatsApp): imprevisto', o.telefone ?? null, !!o.naEntrega],
        );
        return p;
      };

      it('o 3º cancelamento pago no Pix do mesmo cliente em 24 h: nada se devolve — a cozinha segura e o caso urgente diz por quê', async () => {
        const l = await loja();
        await cancelado(l);
        await cancelado(l, { horas: 25 }); // ontem
        await cancelado(l, { motivo: 'Faltou ingrediente' }); // a equipe cancelou
        await cancelado(l, { naEntrega: true }); // não havia dinheiro para devolver
        const c = await l.ctx();
        expect(await teto(c, l)).toBeNull(); // só o primeiro conta
        await cancelado(l);
        expect(await teto(c, l)).toContain('2 devoluções no Pix para este cliente em 24 horas');

        const p = await pedidoPagoNoPix(l, { cupom: 0 });
        const r: any = await roboTeto.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar: desisti' });
        expect(r).toMatchObject({ ok: true, pausado: true, chamouEquipe: true });
        expect(r.cancelado).toBeUndefined();
        // O cliente não ouve falar do limite.
        expect(JSON.stringify(r)).not.toMatch(/limite|devoluç/i);
        expect(await situacao(p.id)).toBe('confirmado');
        const [caso] = await q(`select tipo, prioridade, mensagem from atendimento_chamado where pedido_id = $1`, [p.id]);
        expect(caso).toMatchObject({ tipo: 'cancelamento', prioridade: 'urgente' });
        expect(caso.mensagem).toContain('o atendente já fez 2 devoluções no Pix para este cliente em 24 horas');
        expect(caso.mensagem).toContain('desisti');
      });

      it('o pedido que se paga na entrega cancela como sempre, mesmo com o teto cheio', async () => {
        const l = await loja();
        await cancelado(l);
        await cancelado(l);
        const p = await pedidoAceito(l);
        const c = await l.ctx();
        const r: any = await roboTeto.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar' });
        expect(r).toMatchObject({ ok: true, cancelado: true, pixDevolvido: null });
        expect(await situacao(p.id)).toBe('cancelado');
      });

      it('o limite da loja soma clientes diferentes; a outra empresa não entra na conta', async () => {
        const l = await loja();
        const outra = await loja();
        for (let i = 0; i < 9; i++) await cancelado(l, { telefone: umCelular().slice(2) });
        await cancelado(outra);
        await cancelado(outra);
        const c = await l.ctx();
        expect(await teto(c, l)).toBeNull();
        await cancelado(l, { telefone: umCelular().slice(2) });
        expect(await teto(c, l)).toContain('10 devoluções no Pix na loja em 24 horas');
      });

      it('o item tirado com a devolução conta; no limite, o ver_pedido e o pedido de tirar respondem os dois que é com a equipe', async () => {
        const l = await loja();
        await ligar(l);
        await cancelado(l);
        const p = await pedidoPagoNoPix(l);
        const c = await l.ctx();
        await roboTeto.mexerNosItens(c, { acao: 'pedido_tirar', produto: 'x-bacon', quantidade: 1 });
        const feito: any = await roboTeto.mexerNosItens(c, { acao: 'confirmar_mudanca' });
        expect(feito.ok).toBe(true);
        expect(pedidosAoBanco).toHaveLength(1);
        expect(await teto(c, l)).toContain('2 devoluções no Pix para este cliente');

        const v: any = await roboTeto.ver(c);
        expect(v.pedidoFeito).toMatchObject({ podeMudar: false, motivo: 'devolucao_teto' });
        const r: any = await roboTeto.mexerNosItens(c, { acao: 'pedido_tirar', produto: 'x-bacon', quantidade: 1 });
        expect(r).toMatchObject({ ok: false, motivo: 'devolucao_teto', chamaEquipe: true });
        expect(pedidosAoBanco).toHaveLength(1);
        expect(await alteracoes(p.id)).toHaveLength(1);
        // A equipe não tem teto: a prévia dela segue valendo.
        const [xb] = await q(`select id from comanda_item where comanda_id = $1 and descricao like 'X-Bacon%'`, [p.comandaId]);
        expect(await delivery.previaDaDevolucaoPelaEquipe(l.t, p.id, [xb.id])).toMatchObject({ aplica: true, ok: true });
      });

      it('a conta que não se lê: com a equipe, nunca "pode"', async () => {
        const l = await loja();
        const c = await l.ctx();
        const semBanco = new RoboPedidoService({ execute: async () => Promise.reject(new Error('fora do ar')) } as any, cardapio, whats, oficial);
        expect(await (semBanco as any).passouDoTeto(c, 'devolucoes', {})).toBe(TETO_NAO_LIDO);
      });
    });

    // SQ-12 (`mockups/regem-mister-autorizacoes.html`): quantos pedidos por dia, em cada loja, o atendente cancela sozinho. Nasce sem limite.
    describe('o limite de cancelamentos por dia (SQ-12)', () => {
      const roboLimite = new RoboPedidoService(db, cardapio, whats, oficial, deliveryComTrava, atendimentoDeVerdade, undefined, travas, devolucoes);
      const antesDaChave = process.env.MISTER_AUTORIZACOES;
      beforeEach(() => (process.env.MISTER_AUTORIZACOES = '1'));
      afterEach(() => {
        if (antesDaChave === undefined) delete process.env.MISTER_AUTORIZACOES;
        else process.env.MISTER_AUTORIZACOES = antesDaChave;
      });
      const situacao = async (id: string) => (await q(`select status from pedido_externo where id = $1`, [id]))[0].status;
      const escolher = (l: Loja, limite: number | null) =>
        q(`insert into robo_config (tenant_id, cancela_por_dia) values ($1, $2) on conflict (tenant_id) do update set cancela_por_dia = excluded.cancela_por_dia`, [l.t, limite]);
      const guardados = async (l: Loja) => (await q(`select unidade_id, pedidos from atendente_cancela_dia where tenant_id = $1`, [l.t])).map((x: any) => x.pedidos.length);
      const desistir = async (l: Loja) => {
        const p = await pedidoAceito(l);
        const r: any = await roboLimite.mexerNosItens(await l.ctx(), { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar: desisti' });
        return { p, r };
      };
      /** Um pedido que o atendente já cancelou agora há pouco — ou a equipe, com outro motivo. */
      const jaCancelado = async (l: Loja, o: { loja?: string; motivo?: string; quando?: Date } = {}) => {
        const p = await pedidoAceito(l);
        await q(`update pedido_externo set status = 'cancelado', cancelado_em = $2, motivo_cancelamento = $3, unidade_id = coalesce($4, unidade_id) where id = $1`, [
          p.id,
          o.quando ?? new Date(),
          o.motivo ?? 'Cancelado pelo cliente (WhatsApp): imprevisto',
          o.loja ?? null,
        ]);
        return p;
      };

      it('"Sem limite, como hoje": o quarto cancela como o primeiro, e nada é gravado; com a parte desligada, o limite escolhido não vale', async () => {
        const l = await loja();
        for (let i = 0; i < 4; i++) expect((await desistir(l)).r).toMatchObject({ ok: true, cancelado: true });
        expect(await guardados(l)).toEqual([]);
        await escolher(l, 3);
        delete process.env.MISTER_AUTORIZACOES;
        expect((await desistir(l)).r).toMatchObject({ ok: true, cancelado: true });
        expect(await guardados(l)).toEqual([]);
      });

      it('com 3 por dia, o quarto vai à equipe com o motivo e sem o cliente ouvir do limite; o que já tinha sido cancelado hoje conta, e só o do atendente', async () => {
        const l = await loja();
        await jaCancelado(l);
        await jaCancelado(l, { motivo: 'Faltou ingrediente' }); // a equipe
        await escolher(l, 3);
        expect((await desistir(l)).r).toMatchObject({ cancelado: true });
        expect((await desistir(l)).r).toMatchObject({ cancelado: true });
        expect(await guardados(l)).toEqual([3]);
        const { p, r } = await desistir(l);
        expect(r).toMatchObject({ ok: true, pausado: true, chamouEquipe: true });
        expect(r.cancelado).toBeUndefined();
        expect(JSON.stringify(r)).not.toMatch(/limite/i);
        expect(await situacao(p.id)).toBe('confirmado');
        const [caso] = await q(`select tipo, mensagem from atendimento_chamado where pedido_id = $1`, [p.id]);
        expect(caso.tipo).toBe('cancelamento');
        expect(caso.mensagem).toContain('o atendente já cancelou 3 pedidos hoje nesta loja, o limite dele: este é com a equipe');
        expect(caso.mensagem).toContain('desisti');
        // Mais folga: o mesmo dia segue de onde estava.
        await escolher(l, 5);
        expect((await desistir(l)).r).toMatchObject({ cancelado: true });
        expect(await guardados(l)).toEqual([4]);
      });

      it('é por loja e por dia dela: a outra loja e o dia de ontem não entram na conta', async () => {
        const l = await loja();
        const [{ id: outra }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Norte') returning id`, [l.t]);
        const { de } = diaDaLoja(new Date(), null);
        for (let i = 0; i < 3; i++) await jaCancelado(l, { loja: outra });
        for (let i = 0; i < 3; i++) await jaCancelado(l, { quando: new Date(new Date(de).getTime() - 60_000) });
        await escolher(l, 3);
        const lugar = (unidadeId: string) => guardarLugar(db, { tenantId: l.t, unidadeId, pedidoId: randomUUID() });
        expect((await lugar(outra)).porque).toContain('já cancelou 3 pedidos hoje');
        expect((await lugar(l.u)).porque).toBeNull();
      });

      it('dois no último lugar ao mesmo tempo: um cancela, o outro vai à equipe; quem não cancelou devolve o lugar', async () => {
        const l = await loja();
        await escolher(l, 3);
        const lugar = () => guardarLugar(db, { tenantId: l.t, unidadeId: l.u, pedidoId: randomUUID() });
        await lugar();
        await lugar();
        const soltar = juntarNaGravacao(pool, '', 2, 2000, /^\s*with hoje as/i);
        const juntos = await Promise.all([lugar(), lugar()]).finally(soltar);
        expect(juntos.filter((x) => x.porque === null)).toHaveLength(1);
        expect(await guardados(l)).toEqual([3]);
        await juntos.find((x) => x.porque === null)!.devolver();
        expect(await guardados(l)).toEqual([2]);
        // O mesmo pedido outra vez não gasta outro lugar.
        const pedidoId = randomUUID();
        for (let i = 0; i < 2; i++) expect((await guardarLugar(db, { tenantId: l.t, unidadeId: l.u, pedidoId })).porque).toBeNull();
        expect(await guardados(l)).toEqual([3]);
      });

      it('o cancelamento que não saiu devolve o lugar, também quando dá erro', async () => {
        const l = await loja();
        await escolher(l, 3);
        const pedido = await pedidoAceito(l);
        const cancelar = (r: () => Promise<any>) => {
          const parado = new RoboPedidoService(db, cardapio, whats, oficial, Object.assign(Object.create(deliveryComTrava), { cancelarSistema: r }), atendimentoDeVerdade, undefined, travas, devolucoes);
          return l.ctx().then((c) => parado.mexerNosItens(c, { acao: 'cancelar_pedido_feito', observacao: 'Sim, cancelar' }));
        };
        await expect(cancelar(async () => Promise.reject(new Error('caiu no meio')))).rejects.toThrow('caiu no meio');
        expect(await guardados(l)).toEqual([0]);
        const r: any = await cancelar(async () => ({ ok: false }));
        expect(r.cancelado).toBeUndefined();
        expect(await guardados(l)).toEqual([0]);
        expect(await situacao(pedido.id)).toBe('confirmado');
      });

      it('a conta que não se lê: com a equipe, nunca "pode"', async () => {
        const semBanco = { execute: async () => Promise.reject(new Error('fora do ar')) };
        expect((await guardarLugar(semBanco, { tenantId: randomUUID(), unidadeId: null, pedidoId: randomUUID() })).porque).toBe(TETO_NAO_LIDO);
      });
    });

    it('o atendente tira 1 dos 2 X-Bacon do pedido com cupom: confere R$ 28,80, tira, a fila nasce na gravação e o banco devolve só R$ 28,80, uma vez', async () => {
      const l = await loja();
      await ligar(l);
      const p = await pedidoPagoNoPix(l);
      const c = await l.ctx();

      // O atendente vê como mudar o pedido pago: tirar pela devolução.
      const v: any = await roboDev.ver(c);
      expect(v.pedidoFeito.podeMudar).toBe(true);

      let r: any = await roboDev.mexerNosItens(c, { acao: 'pedido_tirar', produto: 'x-bacon', quantidade: 1 });
      // O botão mostra o valor que volta (cabe nas 20 letras do WhatsApp).
      expect(r).toMatchObject({ ok: true, proximo: { campo: 'confirmar_mudanca', opcoes: ['Devolver R$ 28,80', 'Deixar como estava'] } });
      // 7,10 de cupom em R$ 71: a parte dos R$ 32 que saem é R$ 3,20 → voltam R$ 28,80; o total cai de 63,90 para 35,10.
      expect(ultimo().texto).toContain('💠 Volta para você no Pix: R$ 28,80');
      expect(ultimo().texto).toContain('parte do cupom: − R$ 3,20');
      expect(ultimo().texto).toContain('Total do pedido: R$ 63,90 → R$ 35,10');
      expect(await alteracoes(p.id)).toHaveLength(0);
      expect(pedidosAoBanco).toHaveLength(0);

      r = await roboDev.mexerNosItens(c, { acao: 'confirmar_mudanca' });
      expect(r.ok).toBe(true);
      const [a] = await alteracoes(p.id);
      expect(a).toMatchObject({ situacao: 'aplicada' });
      expect(a.depois.devolucaoPix).toEqual(expect.objectContaining({ valor: 28.8, desconto: 3.2, descricao: '1x X-Bacon de teste' }));
      // A fila, o pedido ao banco (só o valor do item com o desconto, com a chave da alteração) e o "devolvi" só depois.
      expect(await filaDe(p.id)).toEqual([expect.objectContaining({ id: a.id, situacao: 'feito', valor: 28.8, desconto: 3.2, provedor: 'mercadopago' })]);
      expect(pedidosAoBanco).toEqual([{ pagamento: p.pagamento, valor: 28.8, chave: `refund-${p.pagamento}-dev-${a.id}` }]);
      const falado = [JSON.stringify(r), ...enviados.filter((e) => e.para === l.celular).map((e) => e.texto)].join('\n');
      expect(falado).toContain('devolvi R$ 28,80');
      // O que saiu e o total de agora, como no protótipo.
      expect(falado).toMatch(/Tirei 1 X-Bacon de teste do pedido/);
      expect(falado).toContain('que agora fica em R$ 35,10');
      // O pedido: R$ 35,10, a parcela do Pix junto; a venda com 1 X-Bacon e o Suco.
      expect(await valoresDe(p.id)).toMatchObject({ total: 35.1, pago: 35.1, pagamentos: [expect.objectContaining({ valor: 35.1, prepago: true })] });
      expect((await daVenda(p.comandaId)).map((i: any) => `${i.quantidade} ${i.descricao}`).sort()).toEqual(['1 Suco de teste', '1 X-Bacon de teste']);

      // A rotina não pede de novo (feito) e o aviso ao cliente não repete.
      const avisos = enviados.length;
      await devolucoes.volta(l.t);
      expect(pedidosAoBanco).toHaveLength(1);
      expect(enviados.length).toBe(avisos);
      // O painel lê a situação da devolução.
      const h: any = await delivery.alteracoesDoPedido(l.t, p.id);
      expect(h.devolucoes[a.id]).toMatchObject({ situacao: 'feito' });
    });

    it('a gravação refaz a conta com o pedido travado: um centavo a mais → 409 e nada muda; a certa grava uma vez, mesmo repetida', async () => {
      const l = await loja();
      await ligar(l);
      const p = await pedidoPagoNoPix(l);
      const user = { tenantId: l.t, colaboradorId: l.gestor };
      // A linha inteira (2 X-Bacon = R$ 64): fica R$ 7; o cupom de R$ 7,10 rateado dá R$ 6,40 aos que saem → voltam R$ 57,60.
      expect(await erroDe(delivery.alterar(user, p.id, { remover: [p.xBacon], origem: 'equipe' }, { devolverNoPix: 57.61 }))).toBe('VALOR_DA_DEVOLUCAO');
      expect(await erroDe(delivery.alterar(user, p.id, { remover: [p.xBacon], origem: 'equipe' }, { devolverNoPix: 64 }))).toBe('VALOR_DA_DEVOLUCAO');
      expect(await alteracoes(p.id)).toHaveLength(0);
      expect(await filaDe(p.id)).toHaveLength(0);
      expect((await daVenda(p.comandaId)).length).toBe(2);
      // Pôr item junto com a devolução: a gravação recusa (só tirar vale) e desfaz tudo.
      expect(await erroDe(delivery.alterar(user, p.id, { remover: [p.xBacon], adicionar: [{ produtoId: l.agua }], origem: 'equipe' }, { devolverNoPix: 57.6 }))).toBe('DEVOLUCAO_PIX');

      const idAlteracao = randomUUID();
      const r1: any = await delivery.alterar(user, p.id, { idAlteracao, remover: [p.xBacon], origem: 'equipe' }, { devolverNoPix: 57.6 });
      const r2: any = await delivery.alterar(user, p.id, { idAlteracao, remover: [p.xBacon], origem: 'equipe' }, { devolverNoPix: 57.6 });
      expect(r1.repetida).toBeFalsy();
      expect(r2.repetida).toBe(true);
      expect(await filaDe(p.id)).toEqual([expect.objectContaining({ id: idAlteracao, situacao: 'pendente', valor: 57.6, desconto: 6.4 })]);
      expect(await valoresDe(p.id)).toMatchObject({ total: 6.3 });
      // A rotina pede uma vez; a próxima volta não pede de novo.
      await devolucoes.volta(l.t);
      await devolucoes.volta(l.t);
      expect(pedidosAoBanco).toEqual([{ pagamento: p.pagamento, valor: 57.6, chave: `refund-${p.pagamento}-dev-${idAlteracao}` }]);
      // Tirar o último item: é cancelar (o Pix volta inteiro), não devolução.
      const [suco] = await q(`select id from comanda_item where comanda_id = $1`, [p.comandaId]);
      expect(await erroDe(delivery.alterar(user, p.id, { remover: [suco.id], origem: 'equipe' }, { devolverNoPix: 6.3 }))).toBe('DEVOLUCAO_PIX');
    });

    it('a equipe tira e devolve com a senha do gerente (EP-9); a prévia é a mesma conta; desligado ou com cashback, não vale', async () => {
      const l = await loja();
      await q(`update colaborador set senha_hash = $1 where id = $2`, [await bcrypt.hash('4321', 4), l.gestor]);
      const p = await pedidoPagoNoPix(l);
      const quem = { tenantId: l.t, colaboradorId: l.gestor, categoria: 'gerente' };
      // Desligado (EP-10, o padrão): a tela salva como sempre — e a gravação decide (pago que muda de valor: PAGO_ONLINE).
      expect(await delivery.previaDaDevolucaoPelaEquipe(l.t, p.id, [p.xBacon])).toEqual({ aplica: false });
      await ligar(l);
      const previa: any = await delivery.previaDaDevolucaoPelaEquipe(l.t, p.id, [p.xBacon]);
      expect(previa).toEqual({ aplica: true, ok: true, valor: 57.6, desconto: 6.4, provedor: 'mercadopago', totalDepois: 6.3 });
      // Senha errada: nada muda.
      await expect(delivery.alterarComDevolucaoPelaEquipe(quem, p.id, { remover: [p.xBacon], devolverNoPix: 57.6, senha: 'errada' })).rejects.toThrow(
        'Senha de gestor inválida.',
      );
      expect(await alteracoes(p.id)).toHaveLength(0);
      const r: any = await delivery.alterarComDevolucaoPelaEquipe(quem, p.id, { remover: [p.xBacon], devolverNoPix: previa.valor, senha: '4321' });
      expect(r.alteracao?.situacao ?? 'aplicada').toBe('aplicada');
      expect(await filaDe(p.id)).toEqual([expect.objectContaining({ situacao: 'pendente', valor: 57.6 })]);

      // Com cashback no pedido: a prévia manda à equipe e a gravação recusa (o Pix pagou menos que os itens).
      const l2 = await loja();
      await ligar(l2);
      const p2 = await pedidoPagoNoPix(l2, { cupom: 0, descontos: [{ origem: 'cashback', valor: 5 }] });
      expect(await delivery.previaDaDevolucaoPelaEquipe(l2.t, p2.id, [p2.xBacon])).toMatchObject({ aplica: true, ok: false, motivo: 'devolucao_beneficio' });
      expect(await erroDe(delivery.alterar({ tenantId: l2.t, colaboradorId: l2.gestor }, p2.id, { remover: [p2.xBacon], origem: 'equipe' }, { devolverNoPix: 64 }))).toBe(
        'DEVOLUCAO_PIX',
      );
      expect(await filaDe(p2.id)).toHaveLength(0);

      // ERR-1473: o aviso da prévia manda ao caminho que a gravação ACEITA — cancelar e refazer. O "Salvar sem devolver" que a tela
      // oferecia (a alteração sem `devolverNoPix`) é recusado: o pedido pago não muda de valor sem a devolução (decisão 4A).
      const semDevolver: any = await delivery.previaDaDevolucaoPelaEquipe(l2.t, p2.id, [p2.xBacon]);
      expect(semDevolver.mensagem).toMatch(/cancele o pedido — o Pix volta inteiro/);
      expect(semDevolver.mensagem).not.toMatch(/sem devolver|app do banco/);
      expect(await erroDe(delivery.alterar({ tenantId: l2.t, colaboradorId: l2.gestor }, p2.id, { remover: [p2.xBacon], origem: 'equipe' }))).toBe('PAGO_ONLINE');
      expect(await alteracoes(p2.id)).toHaveLength(0);
      // O item de R$ 0,00: nada a devolver — a prévia não para a tela e a gravação comum aceita (o total não muda).
      const [suco2] = await q(`select id from comanda_item where comanda_id = $1 and descricao like 'Suco%'`, [p2.comandaId]);
      await q(`update comanda_item set preco_unitario = 0 where id = $1`, [suco2.id]);
      expect(await delivery.previaDaDevolucaoPelaEquipe(l2.t, p2.id, [suco2.id])).toEqual({ aplica: false });
      const gratis: any = await delivery.alterar({ tenantId: l2.t, colaboradorId: l2.gestor }, p2.id, { remover: [suco2.id], origem: 'equipe' });
      expect(gratis.alteracao?.situacao ?? 'aplicada').toBe('aplicada');
      expect(await filaDe(p2.id)).toHaveLength(0);
    });

    it('o banco recusa 3 vezes: caso urgente com o valor e o cliente sabe que a equipe devolve; nunca "devolvi"', async () => {
      const l = await loja();
      await ligar(l);
      const p = await pedidoPagoNoPix(l);
      const user = { tenantId: l.t, colaboradorId: l.gestor };
      await delivery.alterar(user, p.id, { remover: [p.xBacon], origem: 'equipe' }, { devolverNoPix: 57.6 });
      banco.situacao = 'erro';
      for (let i = 0; i < 3; i++) {
        await devolucoes.volta(l.t);
        // A espera entre as tentativas: o teste a encurta.
        await q(`update pedido_devolucao_pix set atualizado_em = now() - interval '10 minutes' where pedido_id = $1 and situacao = 'pendente'`, [p.id]);
      }
      expect(pedidosAoBanco.map((x) => x.valor)).toEqual([57.6, 57.6, 57.6]);
      const [d] = await filaDe(p.id);
      expect(d).toMatchObject({ situacao: 'falhou', tentativas: 3 });
      const casos = await q(`select tipo, prioridade, mensagem from atendimento_chamado where tenant_id = $1 and pedido_id = $2`, [l.t, p.id]);
      expect(casos).toHaveLength(1);
      expect(casos[0].mensagem).toContain('R$ 57,60');
      const doCliente = enviados.filter((e) => e.para.endsWith(l.celular.slice(2))).map((e) => e.texto).join('\n');
      expect(doCliente).toContain('não saiu pelo sistema');
      expect(doCliente).not.toMatch(/devolvi/);
    });

    // O detalhe 3 do "5 ok" (09/12/2026, protótipo "Atendimento · o caso quando a devolução não sai"): no caso urgente, a equipe
    // CONFERE no banco, marca "Já devolvi à mão" (o Regem confere de novo; o que o banco não mostra só com "outro meio" e a senha de
    // um gerente) ou manda "Tentar de novo pelo Regem" (só Mercado Pago e PagBank, que deixam ler o que já voltou). Auditado.
    describe('o caso da devolução que não saiu: conferir, "Já devolvi à mão" e "Tentar de novo"', () => {
      const auditados: any[] = [];
      const auditoria = { registrar: async (e: any) => void auditados.push(e) };
      const noCaso = new DevolucaoPixService(db, devolvedor as any, whats, oficial, undefined, auditoria as any);
      beforeEach(() => {
        auditados.length = 0;
      });

      /** Um pedido com a devolução de R$ 57,60 que não saiu (3 recusas do banco) e o caso urgente dela. */
      async function devolucaoQueFalhou() {
        const l = await loja();
        await ligar(l);
        await q(`update colaborador set senha_hash = $1 where id = $2`, [await bcrypt.hash('4321', 4), l.gestor]);
        // O banco falso é um só: o pagamento novo começa sem nada devolvido.
        banco.devolvido = 0;
        const p = await pedidoPagoNoPix(l);
        const idAlteracao = randomUUID();
        await delivery.alterar({ tenantId: l.t, colaboradorId: l.gestor }, p.id, { idAlteracao, remover: [p.xBacon], origem: 'equipe' }, { devolverNoPix: 57.6 });
        banco.situacao = 'erro';
        for (let i = 0; i < 3; i++) {
          await noCaso.volta(l.t);
          await q(`update pedido_devolucao_pix set atualizado_em = now() - interval '10 minutes' where pedido_id = $1 and situacao = 'pendente'`, [p.id]);
        }
        banco.situacao = 'feito';
        expect((await filaDe(p.id))[0]).toMatchObject({ id: idAlteracao, situacao: 'falhou', tentativas: 3 });
        const caso = idDoCasoDaDevolucao(idAlteracao);
        expect(await q(`select id from atendimento_chamado where id = $1 and tenant_id = $2`, [caso, l.t])).toHaveLength(1);
        pedidosAoBanco.length = 0;
        return { l, p, idAlteracao, caso, quem: { tenantId: l.t, colaboradorId: l.gestor, perfil: 'gerente' } };
      }

      it('a tela lê a devolução do caso; outro caso, outra empresa ou id sem forma: nada', async () => {
        const { l, caso } = await devolucaoQueFalhou();
        const v: any = await noCaso.doCaso(l.t, caso);
        expect(v.devolucao).toMatchObject({ valor: 57.6, provedor: 'mercadopago', nomeDoBanco: 'Mercado Pago', situacao: 'falhou', bancoLe: true, semTentarDeNovo: null });
        const outra = await loja();
        expect(await noCaso.doCaso(outra.t, caso)).toEqual({ devolucao: null });
        expect(await noCaso.doCaso(l.t, randomUUID())).toEqual({ devolucao: null });
        expect(await noCaso.doCaso(l.t, 'nao-e-uuid')).toEqual({ devolucao: null });
        expect(await erroDe(noCaso.agirNoCaso({ tenantId: outra.t, colaboradorId: outra.gestor, perfil: 'gerente' }, caso, { acao: 'conferir' }))).toBe(
          'Este caso não tem uma devolução no Pix.',
        );
      });

      it('o corpo: só os campos da ação, cada um com o valor exato (V158)', () => {
        expect(lerAcaoDoCaso({ acao: 'conferir' })).toEqual({ acao: 'conferir', outroMeio: false, senha: null });
        expect(lerAcaoDoCaso({ acao: 'ja_devolvi', outroMeio: true, senha: '4321' })).toEqual({ acao: 'ja_devolvi', outroMeio: true, senha: '4321' });
        expect(() => lerAcaoDoCaso({ acao: 'conferir', valor: 10 })).toThrow('Campo que esta ação não usa: valor.');
        expect(() => lerAcaoDoCaso({ acao: 'devolver' })).toThrow('Escolha a ação');
        expect(() => lerAcaoDoCaso({})).toThrow('Escolha a ação');
        expect(() => lerAcaoDoCaso({ acao: 'ja_devolvi', outroMeio: 'sim' })).toThrow('outroMeio é sim ou não');
        expect(() => lerAcaoDoCaso({ acao: 'ja_devolvi', senha: 4321 })).toThrow('A senha vai como texto.');
        expect(() => lerAcaoDoCaso({ acao: 'tentar_de_novo', outroMeio: true })).toThrow('valem só no "Já devolvi à mão"');
        expect(() => lerAcaoDoCaso({ acao: 'conferir', senha: '4321' })).toThrow('valem só no "Já devolvi à mão"');
        // A tela manda outroMeio: false e senha vazia nas outras ações: aceito.
        expect(lerAcaoDoCaso({ acao: 'tentar_de_novo', outroMeio: false, senha: '' })).toEqual({ acao: 'tentar_de_novo', outroMeio: false, senha: null });
      });

      it('conferir: o banco não mostra → segue "não saiu"; o banco mostra → feita, auditada, uma vez — e nada é pedido ao banco', async () => {
        const { p, caso, quem } = await devolucaoQueFalhou();
        let r: any = await noCaso.agirNoCaso(quem, caso, { acao: 'conferir' });
        expect(r).toMatchObject({ ok: true, banco: { lido: true, jaSaiu: false, esperado: 57.6 }, devolucao: { situacao: 'falhou' } });
        expect(r.feito).toBe('O Mercado Pago ainda não mostra a devolução de R$ 57,60.');
        expect(auditados).toHaveLength(0);
        // A equipe devolveu pelo app do banco: a conferência vê e marca.
        banco.devolvido = 57.6;
        r = await noCaso.agirNoCaso(quem, caso, { acao: 'conferir' });
        expect(r).toMatchObject({ ok: true, banco: { lido: true, jaSaiu: true }, devolucao: { situacao: 'feito' } });
        expect(r.feito).toMatch(/o Regem marcou como feita/);
        expect((await filaDe(p.id))[0]).toMatchObject({ situacao: 'feito' });
        expect(auditados).toEqual([expect.objectContaining({ acao: 'devolucao_pix_conferida_no_banco', entidadeId: p.id, atorPerfil: 'gerente' })]);
        // Conferir de novo: só lê; o "Já devolvi" e o "Tentar de novo" recusam (já está feita).
        r = await noCaso.agirNoCaso(quem, caso, { acao: 'conferir' });
        expect(r.devolucao.situacao).toBe('feito');
        expect(auditados).toHaveLength(1);
        expect(await erroDe(noCaso.agirNoCaso(quem, caso, { acao: 'ja_devolvi' }))).toBe('DEVOLUCAO_NAO_FALHOU');
        expect(await erroDe(noCaso.agirNoCaso(quem, caso, { acao: 'tentar_de_novo' }))).toBe('DEVOLUCAO_NAO_FALHOU');
        expect(pedidosAoBanco).toHaveLength(0);
      });

      it('"Já devolvi à mão": o banco não mostra → 409; "outro meio" só com a senha de um gerente; o presidente libera sem senha', async () => {
        const { p, caso, quem } = await devolucaoQueFalhou();
        expect(await erroDe(noCaso.agirNoCaso(quem, caso, { acao: 'ja_devolvi' }))).toBe('BANCO_SEM_A_DEVOLUCAO');
        expect(await erroDe(noCaso.agirNoCaso(quem, caso, { acao: 'ja_devolvi', outroMeio: true }))).toBe('Informe a senha de autorização.');
        expect(await erroDe(noCaso.agirNoCaso(quem, caso, { acao: 'ja_devolvi', outroMeio: true, senha: 'errada' }))).toBe('Senha de gestor inválida.');
        expect((await filaDe(p.id))[0].situacao).toBe('falhou');
        expect(auditados).toHaveLength(0);
        const r: any = await noCaso.agirNoCaso(quem, caso, { acao: 'ja_devolvi', outroMeio: true, senha: '4321' });
        expect(r).toMatchObject({ ok: true, devolucao: { situacao: 'feito' } });
        expect(auditados).toEqual([
          expect.objectContaining({
            acao: 'devolucao_pix_devolvida_a_mao',
            detalhe: expect.objectContaining({ conferidoNoBanco: false, outroMeio: true, bancoLido: true, liberouId: quem.colaboradorId, liberouComo: 'senha' }),
          }),
        ]);
        // Repetido: já feita.
        expect(await erroDe(noCaso.agirNoCaso(quem, caso, { acao: 'ja_devolvi', outroMeio: true, senha: '4321' }))).toBe('DEVOLUCAO_NAO_FALHOU');

        // O banco mostra: marca sem senha. O presidente com "outro meio": sem senha.
        const b = await devolucaoQueFalhou();
        banco.devolvido = 57.6;
        expect(await noCaso.agirNoCaso(b.quem, b.caso, { acao: 'ja_devolvi' })).toMatchObject({ ok: true, devolucao: { situacao: 'feito' } });
        expect(auditados.at(-1)).toMatchObject({ acao: 'devolucao_pix_devolvida_a_mao', detalhe: expect.objectContaining({ conferidoNoBanco: true }) });
        const c = await devolucaoQueFalhou();
        const presidente = { ...c.quem, perfil: 'presidente' };
        expect(await noCaso.agirNoCaso(presidente, c.caso, { acao: 'ja_devolvi', outroMeio: true })).toMatchObject({ ok: true, devolucao: { situacao: 'feito' } });
        expect(auditados.at(-1)).toMatchObject({ detalhe: expect.objectContaining({ liberouComo: 'presidente' }) });
        expect(pedidosAoBanco).toHaveLength(0);
      });

      it('"Tentar de novo": pede uma vez com a MESMA chave, e o banco que já devolveu não recebe outro pedido; a Rede não tenta', async () => {
        const { p, idAlteracao, caso, quem } = await devolucaoQueFalhou();
        const r: any = await noCaso.agirNoCaso(quem, caso, { acao: 'tentar_de_novo' });
        expect(r).toMatchObject({ ok: true, devolucao: { situacao: 'feito' } });
        expect(r.feito).toBe('O Mercado Pago confirmou a devolução de R$ 57,60. Avise o cliente pela conversa e resolva o caso.');
        expect(pedidosAoBanco).toEqual([{ pagamento: p.pagamento, valor: 57.6, chave: `refund-${p.pagamento}-dev-${idAlteracao}` }]);
        expect(auditados).toEqual([expect.objectContaining({ acao: 'devolucao_pix_tentar_de_novo' })]);
        expect(await erroDe(noCaso.agirNoCaso(quem, caso, { acao: 'tentar_de_novo' }))).toBe('DEVOLUCAO_NAO_FALHOU');
        // A rotina não pede de novo.
        await noCaso.volta(quem.tenantId);
        expect(pedidosAoBanco).toHaveLength(1);

        // Saiu tarde (o banco já mostra): o "Tentar de novo" lê antes e só marca — nenhum pedido novo.
        const b = await devolucaoQueFalhou();
        banco.devolvido = 57.6;
        expect(await noCaso.agirNoCaso(b.quem, b.caso, { acao: 'tentar_de_novo' })).toMatchObject({ ok: true, devolucao: { situacao: 'feito' } });
        expect(pedidosAoBanco).toHaveLength(0);

        // Recusou de novo: volta a "não saiu" (uma tentativa a mais), sem outro caso e sem outro aviso ao cliente.
        const c = await devolucaoQueFalhou();
        banco.situacao = 'erro';
        const avisos = enviados.length;
        const r3: any = await noCaso.agirNoCaso(c.quem, c.caso, { acao: 'tentar_de_novo' });
        expect(r3.devolucao.situacao).toBe('falhou');
        expect(r3.feito).toMatch(/não saiu de novo/);
        expect((await filaDe(c.p.id))[0]).toMatchObject({ situacao: 'falhou', tentativas: 3 });
        expect(await q(`select id from atendimento_chamado where tenant_id = $1 and pedido_id = $2`, [c.l.t, c.p.id])).toHaveLength(1);
        expect(enviados.length).toBe(avisos);

        // A Rede não deixa ler o que já voltou: pedir de novo poderia devolver duas vezes.
        const d = await devolucaoQueFalhou();
        await q(`update pedido_devolucao_pix set provedor = 'rede' where id = $1`, [d.idAlteracao]);
        expect((await noCaso.doCaso(d.l.t, d.caso)).devolucao).toMatchObject({ bancoLe: false, semTentarDeNovo: expect.stringMatching(/A Rede não deixa/) });
        expect(await erroDe(noCaso.agirNoCaso(d.quem, d.caso, { acao: 'tentar_de_novo' }))).toBe('SEM_TENTAR_DE_NOVO');
        const conf: any = await noCaso.agirNoCaso(d.quem, d.caso, { acao: 'conferir' });
        expect(conf.banco).toMatchObject({ lido: false, jaSaiu: null });
        expect(await erroDe(noCaso.agirNoCaso(d.quem, d.caso, { acao: 'ja_devolvi' }))).toBe('BANCO_SEM_LEITURA');
        expect((await filaDe(d.p.id))[0].situacao).toBe('falhou');
      });
    });

    it('cancelar depois (EP-7): o estorno total espera a devolução aberta e depois pede só o resto', async () => {
      const l = await loja();
      await ligar(l);
      const p = await pedidoPagoNoPix(l);
      await delivery.alterar({ tenantId: l.t, colaboradorId: l.gestor }, p.id, { remover: [p.xBacon], origem: 'equipe' }, { devolverNoPix: 57.6 });
      // O pedido cancelado com o estorno total na fila (o que o cancelamento grava), com a devolução parcial ainda pendente.
      await q(`update pedido_externo set status = 'cancelado' where id = $1`, [p.id]);
      await q(`insert into pedido_estorno (tenant_id, pedido_id, provedor, valor) values ($1, $2, 'mercadopago', 6.3)`, [l.t, p.id]);
      await estornos.volta(l.t);
      expect(estornosPedidos).toHaveLength(0);
      // A parcial sai; o estorno total pede, dizendo quanto já voltou (a Rede pede só o resto; os outros leem no banco).
      await devolucoes.volta(l.t);
      expect((await filaDe(p.id))[0].situacao).toBe('feito');
      await estornos.volta(l.t);
      expect(estornosPedidos).toEqual([{ pagamento: p.pagamento, jaDevolvido: 57.6 }]);
    });

    it('o servidor da loja aplicou (sem a fila, que é só da nuvem): a alteração sobe e a nuvem enfileira uma vez; com o estorno do cancelamento, não', async () => {
      const l = await loja();
      await ligar(l);
      const p = await pedidoPagoNoPix(l);
      const user = { tenantId: l.t, colaboradorId: l.gestor };
      // A gravação é a mesma nos dois lados; no servidor da loja (`ehServidorLocal`) ela só não insere na fila — o que se
      // reproduz tirando a linha: fica a alteração aplicada com `devolverNoPix` e `devolucaoPix`, como sobe pelo sync.
      const idAlteracao = randomUUID();
      await delivery.alterar(user, p.id, { idAlteracao, remover: [p.xBacon], origem: 'equipe' }, { devolverNoPix: 57.6 });
      await q(`delete from pedido_devolucao_pix where id = $1`, [idAlteracao]);
      const r1: any = await devolucoes.volta(l.t);
      const r2: any = await devolucoes.volta(l.t);
      expect([r1.enfileirados, r2.enfileirados]).toEqual([1, 0]);
      expect(await filaDe(p.id)).toEqual([
        expect.objectContaining({ id: idAlteracao, situacao: 'feito', valor: 57.6, desconto: 6.4, provedor: 'mercadopago', descricao: '2x X-Bacon de teste' }),
      ]);
      expect(pedidosAoBanco).toEqual([{ pagamento: p.pagamento, valor: 57.6, chave: `refund-${p.pagamento}-dev-${idAlteracao}` }]);

      // O pedido cancelado com o estorno total na fila: o estorno pede tudo o que falta — a devolução não entra.
      const p2 = await pedidoPagoNoPix(l);
      const id2 = randomUUID();
      await delivery.alterar(user, p2.id, { idAlteracao: id2, remover: [p2.xBacon], origem: 'equipe' }, { devolverNoPix: 57.6 });
      await q(`delete from pedido_devolucao_pix where id = $1`, [id2]);
      await q(`insert into pedido_estorno (tenant_id, pedido_id, provedor, valor) values ($1, $2, 'mercadopago', 6.3)`, [l.t, p2.id]);
      expect(((await devolucoes.volta(l.t)) as any).enfileirados).toBe(0);
      expect(await filaDe(p2.id)).toHaveLength(0);
    });
  });
});
