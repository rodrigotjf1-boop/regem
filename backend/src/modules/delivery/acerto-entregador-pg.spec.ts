import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { Reflector } from '@nestjs/core';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO } from '../../common/data';
import { repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EntregadorController } from '../entregador/entregador.controller';
import { EntregadorService } from '../entregador/entregador.service';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { AcertoEntregadorService, type ConsultaDoRelatorio } from './acerto-entregador.service';
import { DeliveryAcertoController } from './delivery-acerto.controller';
import { SENHA_SEM_CODIGO_INVALIDA, type QuemConclui } from './codigo-na-conclusao';
import { DeliveryService } from './delivery.service';
import { linhaComValor } from './relatorio-pedidos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ACERTO DO ENTREGADOR COM A LOJA, contra o Postgres real (frente 2 — `mockups/regem-acerto-entregador.html`, aprovado pelo dono
// em 07/12/2026, AE-1 a AE-15). As contas puras têm as specs delas (`acerto-entregador.spec.ts`, `relatorio-pedidos.spec.ts`); aqui
// vale o caminho inteiro, com os serviços de verdade (o `finalizar`, o `despachar`, a trava do cliente, a auditoria):
//  · o "Quem leva?" (AE-8) no KDS de despacho e nas portas do Painel: o pedido a receber só sai com um entregador, e a recusa vem
//    antes de gravar (V86); o pago sai "sem entregador (de fora)"; o pedido que o QR do entregador levou antes fica com quem o leu;
//  · o "Receber do entregador" (AE-1 a AE-7): as comandas entram no caixa de entregas pelo MESMO "Finalizar" (só a venda; o troco
//    volta para a gaveta), conferidas contra a versão que a tela mostrou (V141), com o código do cliente ou a senha de um gerente,
//    e o lote inteiro na auditoria — de onde sai a folha impressa (AE-12);
//  · o cartão "A acertar com a loja" do app do entregador (AE-12): a mesma conta da gaveta, só o que é dele (V169), pela rota que
//    lê o entregador do token;
//  · o pago entregue que finaliza sozinho 30 minutos depois (AE-14), uma vez, fora da loja com o servidor ligado (V53);
//  · os pedidos do dia e do turno (AE-15): os filtros sobre o período inteiro (V39) e a soma por forma sem os cancelados.
// Só os efeitos para fora são trocados (o aviso a cada canal, a baixa do estoque, a impressora). Cada grupo tem a sua empresa (o CI
// divide o banco). Sem banco (`TEST_PG_URL`), pula.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('acerto-entregador-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

/** O pagamento dividido na porta: R$ 30,00 em dinheiro (troco para R$ 50,00) e R$ 58,50 no crédito. */
const DIVIDIDO = [
  { rotulo: 'Dinheiro', valor: 30, prepago: false, troco: 50 },
  { rotulo: 'Crédito', valor: 58.5, prepago: false },
];

type OpcoesDoPedido = {
  unidade: string | null;
  canal: string;
  tipo: string;
  status: string;
  pago: boolean;
  total: number;
  forma: string | null;
  pagamentos: any[] | null;
  trocoPara: number | null;
  /** O código de entrega do cliente. O banco sorteia um quando não vem: aqui o padrão é NENHUM (o nulo vai escrito). */
  codigo: string | null;
  entregador: { id: string; nome: string } | null;
  raw: unknown;
  numero: number;
  bairro: string | null;
  criadoEm: string | null;
  despachadoEm: string | null;
  entregueEm: string | null;
  concluidoEm: string | null;
  canceladoEm: string | null;
  caixaSessaoId: string | null;
  /** `status_pagamento` (não aceita nulo): o padrão é `aprovado` no pago e `na_entrega` no a receber. */
  statusPagamento: string;
  /** Aceito pela loja (`confirmado_em`). */
  aceito: boolean;
  /** A comanda: sem ela, uma nova, fechada, com a venda "a receber" no caixa; com ela, a mesma de outro pedido (sem venda nova). */
  comanda: string;
};

descrever('o acerto do entregador, o "Quem leva?" e os pedidos do dia (Postgres real)', () => {
  let pool: Pool;
  let db: any;
  let auditoria: AuditoriaService;
  let producao: ProducaoPedidoService;
  let delivery: DeliveryService;
  let acerto: AcertoEntregadorService;
  const antes = process.env.EDGE_MODE;
  const empresas: string[] = [];
  /** As comandas que tiveram o estoque baixado (a conclusão chama a baixa — aqui ela só anota). */
  const baixas: string[] = [];
  /** O que foi para a impressora do caixa. */
  const impressos: { unidade: string | null; linhas: string[]; documento?: string }[] = [];
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows as any[];

  beforeAll(async () => {
    // A NUVEM (como o CI roda o jest): a finalização automática pula a loja com o servidor ligado (V53).
    delete process.env.EDGE_MODE;
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    // Tabela só-nuvem ausente no banco do CI (montado como servidor local).
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      // Em paralelo, quem perde a corrida do `create table if not exists` recebe 23505/42P07 — é "já existe" (ERR-128).
      if (!['23505', '42P07'].includes(e?.code)) throw e;
    });
    auditoria = new AuditoriaService(db);
    producao = new ProducaoPedidoService(db, auditoria, { emit: () => true } as any);
    (producao as any).imprimirTextoNoCaixa = async (_t: string, unidade: string | null, _terminal: string | null, linhas: string[], opcoes: any = {}) => {
      impressos.push({ unidade, linhas, documento: opcoes.documento });
      return { enfileirados: 1, aviso: null };
    };
    const travas = new PedidoTravaService(db, undefined, { emit: () => true } as any);
    // Os opcionais do construtor na ordem: cardapioWeb, ifood, food99, anotaai, gogemAviso, auditoria, whatsappOficial,
    // whatsappQr, chegada e a trava do pedido.
    delivery = new (DeliveryService as any)(
      db,
      {
        baixarEstoqueExterno: async (_t: string, comandaId: string) => {
          baixas.push(comandaId);
        },
      },
      producao,
      {},
      {},
      { emit: () => true },
      { flashPedidos: () => undefined },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      auditoria,
      undefined,
      undefined,
      undefined,
      travas,
    );
    for (const aviso of ['dispararWebhook', 'statusBackCwEmOrdem', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      (delivery as any)[aviso] = async () => undefined;
    // O "Quem leva?" do KDS: o delivery se apresenta à produção ao subir (`definirDespachante`).
    delivery.onModuleInit();
    acerto = new AcertoEntregadorService(db, delivery, producao, auditoria);
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    if (empresas.length) {
      for (const tabela of [
        'audit_log',
        'pedido_trava',
        'pedido_envio',
        'pedido_notificacao',
        'pedido_externo_pagamento',
        'producao_pedido_item',
        'producao_pedido',
        'pedido_externo',
        'lancamento_caixa',
        'comanda',
        'caixa_sessao',
        'equipamento',
        'edge_status',
        'colaborador',
        'perfil_acesso',
        'funcao',
        'unidade',
      ])
        await pool.query(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  // ── O banco de cada teste ───────────────────────────────────────────────────────────────────────────────────────────────

  /** Uma empresa com as suas lojas. */
  const empresa = async (nome: string, lojas = 1) => {
    const [{ id: t }] = await q(`insert into empresa (nome) values ($1) returning id::text as id`, [nome]);
    empresas.push(t);
    const ids: string[] = [];
    for (let i = 1; i <= lojas; i++)
      ids.push((await q(`insert into unidade (tenant_id, nome) values ($1,$2) returning id::text as id`, [t, `Loja ${i}`]))[0].id);
    return { t: t as string, lojas: ids };
  };

  const funcoes = new Map<string, string>();
  /** Um entregador ativo: é pela função "Entregador" que o "Quem leva?" e o acerto o acham. Sem telefone. */
  const entregador = async (t: string, nome: string) => {
    let f = funcoes.get(t);
    if (!f) {
      f = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Entregador','execucao') returning id::text as id`, [t]))[0]
        .id as string;
      funcoes.set(t, f);
    }
    return (await q(`insert into colaborador (tenant_id, nome, status, funcao_id) values ($1,$2,'ativo',$3) returning id::text as id`, [t, nome, f]))[0]
      .id as string;
  };

  /** Uma pessoa com o nível pelo perfil de acesso (como no login; um perfil por nível na empresa) e, se houver, a senha. */
  const pessoa = async (t: string, nivel: string, nome: string, senha: string | null = null) => {
    const [{ id: perfil }] = await q(
      `insert into perfil_acesso (tenant_id, nome, nivel, permissoes) values ($1,$2,$2,'{}'::jsonb)
       on conflict (tenant_id, nivel) do update set nome = excluded.nome returning id`,
      [t, nivel],
    );
    const [{ id }] = await q(`insert into colaborador (tenant_id, nome, perfil_acesso_id, senha_hash) values ($1,$2,$3,$4) returning id::text as id`, [
      t,
      nome,
      perfil,
      senha ? await bcrypt.hash(senha, 4) : null,
    ]);
    return id as string;
  };

  let numeros = 500;
  /** O pedido de entrega do cardápio, pronto, R$ 40,00 a receber em dinheiro, salvo o que o teste muda. */
  const pedido = async (t: string, o: Partial<OpcoesDoPedido> = {}) => {
    const unidade = o.unidade ?? null;
    const total = o.total ?? 40;
    const status = o.status ?? 'pronto';
    const pago = o.pago ?? false;
    let comanda = o.comanda;
    if (!comanda) {
      comanda = (
        await q(`insert into comanda (tenant_id, unidade_id, status, total, forma) values ($1,$2,'fechada',$3,'a_receber') returning id::text as id`, [
          t,
          unidade,
          total,
        ])
      )[0].id as string;
      await q(
        `insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, categoria, forma, comanda_id, data)
         values ($1,$2,'entrada',$3,'venda','a_receber',$4,$5)`,
        [t, unidade, total, comanda, hojeISO()],
      );
    }
    const agora = new Date().toISOString();
    const saiu = ['despachado', 'entregue', 'concluido'].includes(status);
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, pago, status_pagamento, confirmado_em, total,
                                   forma_pagamento, pagamentos, troco_para, codigo_entrega, entregador_id, entregador_nome, raw, numero,
                                   endereco_bairro, cliente_nome, criado_em, despachado_em, entregue_em, concluido_em, cancelado_em,
                                   caixa_sessao_id, comanda_id, itens)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17::jsonb,$18,$19,'Cliente de teste',
               coalesce($20::timestamptz, now()),$21,$22,$23,$24,$25,$26,'[]'::jsonb)
       returning id::text as id`,
      [
        t,
        unidade,
        o.canal ?? 'cardapio',
        randomUUID(),
        o.tipo ?? 'entrega',
        status,
        pago,
        o.statusPagamento ?? (pago ? 'aprovado' : 'na_entrega'),
        (o.aceito ?? true) ? agora : null,
        total,
        o.forma === undefined ? 'dinheiro' : o.forma,
        o.pagamentos ? JSON.stringify(o.pagamentos) : null,
        o.trocoPara ?? null,
        o.codigo ?? null,
        o.entregador?.id ?? null,
        o.entregador?.nome ?? null,
        o.raw === undefined ? null : JSON.stringify(o.raw),
        o.numero ?? numeros++,
        o.bairro ?? null,
        o.criadoEm ?? null,
        o.despachadoEm ?? (saiu ? agora : null),
        o.entregueEm ?? (status === 'entregue' ? agora : null),
        o.concluidoEm ?? (status === 'concluido' ? agora : null),
        o.canceladoEm ?? (status === 'cancelado' ? agora : null),
        o.caixaSessaoId ?? null,
        comanda,
      ],
    );
    return { id: id as string, comanda: comanda as string };
  };

  const lerPedido = async (id: string) =>
    (
      await q(
        `select status, pago, entregador_id::text as entregador, entregador_nome, caixa_sessao_id::text as caixa, forma_pagamento as forma
           from pedido_externo where id = $1`,
        [id],
      )
    )[0];
  const situacaoDoCartao = async (comanda: string) => (await q(`select status from producao_pedido where comanda_id = $1`, [comanda])).map((c) => c.status);
  /** As entradas da venda no caixa: a sessão, a forma e o valor de cada uma. */
  const lancamentos = (t: string, comanda: string) =>
    q(`select sessao_id::text as s, forma, valor::float8 as v from lancamento_caixa where tenant_id = $1 and comanda_id = $2 order by valor desc, forma`, [
      t,
      comanda,
    ]);
  const trilha = (t: string, acao: string) =>
    q(
      `select entidade_id::text as entidade, unidade_id::text as unidade, actor_perfil as perfil, detalhe
         from audit_log where tenant_id = $1 and acao = $2 order by seq`,
      [t, acao],
    );
  const erroDe = (p: Promise<unknown>): Promise<any> => p.then(() => null, (e) => e);
  const codigoDe = (e: any) => e?.getResponse?.()?.code ?? null;

  // ── O "Quem leva?" no KDS de despacho (AE-8) ─────────────────────────────────────────────────────────────────────────────

  describe('o "Quem leva?" no KDS de despacho (AE-8)', () => {
    let T: string;
    let U: string;
    let DESP: string;
    let CARLOS: string;
    let JONAS: string;
    let FORA: string;
    const ATOR = { id: randomUUID(), perfil: 'execucao' };
    let senha = 0;

    beforeAll(async () => {
      ({
        t: T,
        lojas: [U],
      } = await empresa('teste acerto · KDS'));
      DESP = randomUUID();
      await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo) values ($1,$2,$3,'Despacho',$4,'kds',true,'despacho')`, [
        DESP,
        T,
        U,
        'tok-' + DESP,
      ]);
      CARLOS = await entregador(T, 'Carlos');
      JONAS = await entregador(T, 'Jonas');
      FORA = await entregador((await empresa('teste acerto · KDS de fora')).t, 'Carlos de fora');
    });

    /** O pedido de entrega da loja pronto, com o cartão esperando no despacho. */
    const noDespacho = async (o: Partial<OpcoesDoPedido> = {}) => {
      const x = await pedido(T, { unidade: U, status: 'pronto', ...o });
      senha += 1;
      await q(
        `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, destino_equipamento_id, origem, status, numero, senha, senha_prefixo)
         values ($1,$2,$3,'kds',$4,'delivery','pronto',$5,$5,'D')`,
        [T, U, x.comanda, DESP, senha],
      );
      return x;
    };
    /** O "Entregue ao entregador" do KDS de despacho. */
    const entregue = (comandaId: string, extra: Record<string, unknown> = {}): Promise<any> =>
      producao.acaoDespacho(T, ATOR, DESP, { comandaId, acao: 'entregue', ...extra }, U);

    it('a fila mostra o que cada pedido tem a receber na porta, sem dado de pessoa, e a lista de quem leva', async () => {
      const din = await noDespacho({ total: 55, trocoPara: 100 });
      const pago = await noDespacho({ pago: true, forma: 'pix' });
      const div = await noDespacho({ total: 88.5, pagamentos: DIVIDIDO });
      const fila: any = await producao.filaDespacho(T, DESP, { unidadeId: U });
      const entrega = (comanda: string) => fila.pedidos.find((p: any) => p.comandaId === comanda)?.entrega;
      expect(entrega(din.comanda)).toEqual({ status: 'pronto', jaTemQuemLeva: false, pedeQuemLeva: true, aReceber: 55, troco: 45, formas: ['Dinheiro'] });
      expect(entrega(pago.comanda)).toEqual({ status: 'pronto', jaTemQuemLeva: false, pedeQuemLeva: false, aReceber: 0, troco: 0, formas: [] });
      expect(entrega(div.comanda)).toEqual({
        status: 'pronto',
        jaTemQuemLeva: false,
        pedeQuemLeva: true,
        aReceber: 88.5,
        troco: 20,
        formas: ['Dinheiro', 'Crédito'],
      });
      // Só estas seis: nem o nome do cliente, nem o código de entrega dele, nem o nome de quem leva.
      expect(Object.keys(entrega(din.comanda)).sort()).toEqual(['aReceber', 'formas', 'jaTemQuemLeva', 'pedeQuemLeva', 'status', 'troco']);
      const { entregadores } = await producao.entregadoresDoDespacho(T, DESP);
      expect(entregadores.map((e) => e.nome)).toEqual(['Carlos', 'Jonas']);
    });

    it('o pedido a receber não sai "sem entregador": a recusa vem antes de gravar', async () => {
      const x = await noDespacho({ total: 30 });
      const e = await erroDe(entregue(x.comanda, { semEntregador: true }));
      expect(e).toBeInstanceOf(BadRequestException);
      expect(codigoDe(e)).toBe('QUEM_LEVA');
      expect(await situacaoDoCartao(x.comanda)).toEqual(['pronto']);
      expect((await lerPedido(x.id)).status).toBe('pronto');
    });

    it('com quem leva: o cartão sai do despacho e o pedido sai com ele (o id em maiúsculas vale)', async () => {
      const x = await noDespacho({ total: 30 });
      expect(await entregue(x.comanda, { entregadorId: CARLOS.toUpperCase() })).toEqual({
        ok: true,
        situacao: 'entregue',
        cartoes: 1,
        despacho: { ok: true, entregadorNome: 'Carlos' },
      });
      expect(await lerPedido(x.id)).toMatchObject({ status: 'despachado', entregador: CARLOS, entregador_nome: 'Carlos' });
      expect(await situacaoDoCartao(x.comanda)).toEqual(['entregue']);
    });

    it('o pedido pago pode sair "sem entregador (de fora)"', async () => {
      const x = await noDespacho({ pago: true, forma: 'pix' });
      expect(await entregue(x.comanda, { semEntregador: true })).toEqual({
        ok: true,
        situacao: 'entregue',
        cartoes: 1,
        despacho: { ok: true, entregadorNome: null },
      });
      expect(await lerPedido(x.id)).toMatchObject({ status: 'despachado', entregador: null });
    });

    it('o KDS de antes (sem "quem leva") só entrega os cartões, como sempre', async () => {
      const x = await noDespacho({ total: 30 });
      expect(await entregue(x.comanda)).toEqual({ ok: true, situacao: 'entregue', cartoes: 1 });
      expect(await situacaoDoCartao(x.comanda)).toEqual(['entregue']);
      expect((await lerPedido(x.id)).status).toBe('pronto');
    });

    it('a trava do cliente (mig 517) segura o "Entregue ao entregador": nada muda', async () => {
      const x = await noDespacho({ total: 30 });
      await q(`insert into pedido_trava (id, tenant_id, unidade_id, pedido_id, quer, ate) values ($1,$2,$3,$4,'uma batata', now() + interval '10 minutes')`, [
        randomUUID(),
        T,
        U,
        x.id,
      ]);
      const e = await erroDe(entregue(x.comanda, { entregadorId: CARLOS }));
      expect(e).toBeInstanceOf(ConflictException);
      expect(codigoDe(e)).toBe('PEDIDO_EM_ALTERACAO');
      expect(await situacaoDoCartao(x.comanda)).toEqual(['pronto']);
      expect((await lerPedido(x.id)).status).toBe('pronto');
    });

    it('o QR do entregador chegou antes: o pedido fica com quem o leu, e a troca é pelo Painel', async () => {
      const saiuComJonas = async () => {
        const x = await noDespacho({ total: 30 });
        await q(`update pedido_externo set status = 'despachado', entregador_id = $2, entregador_nome = 'Jonas', despachado_em = now() where id = $1`, [
          x.id,
          JONAS,
        ]);
        // O gatilho do "saiu" fechou o cartão (mig 330/521); a tela do despacho ainda o mostrava pronto.
        await q(`update producao_pedido set status = 'pronto', entregue_em = null where comanda_id = $1`, [x.comanda]);
        return x;
      };
      const a = await saiuComJonas();
      expect((await entregue(a.comanda, { entregadorId: CARLOS })).despacho).toEqual({
        ok: false,
        code: 'JA_SAIU',
        erro: 'O pedido já tinha saído com Jonas. Para trocar quem leva, use o Painel.',
        entregadorNome: 'Jonas',
      });
      expect(await lerPedido(a.id)).toMatchObject({ status: 'despachado', entregador: JONAS });
      const b = await saiuComJonas();
      expect((await entregue(b.comanda, { entregadorId: JONAS })).despacho).toEqual({ ok: true, jaFeito: true, entregadorNome: 'Jonas' });
    });

    it('o QR lido na fila antes do despacho (a reserva): o KDS não pergunta, e a escolha de outro é recusada antes de gravar', async () => {
      // A reserva da fila (o QR lido pelo 1º da fila): o entregador fica no pedido, que segue pronto até o "Iniciar entrega(s)".
      const x = await noDespacho({ total: 30 });
      await q(`update pedido_externo set entregador_id = $2, entregador_nome = 'Jonas', reservado_em = now() where id = $1`, [x.id, JONAS]);
      const fila: any = await producao.filaDespacho(T, DESP, { unidadeId: U });
      expect(fila.pedidos.find((p: any) => p.comandaId === x.comanda)?.entrega).toMatchObject({ status: 'pronto', jaTemQuemLeva: true });
      // A tela de antes (aberta antes da leitura) escolheu outro: nada muda — nem o cartão, nem quem leva.
      const e = await erroDe(entregue(x.comanda, { entregadorId: CARLOS }));
      expect(e).toBeInstanceOf(ConflictException);
      expect(codigoDe(e)).toBe('JA_TEM_QUEM_LEVA');
      expect(e.message).toBe('Jonas leu o QR deste pedido e vai levá-lo.');
      expect(await situacaoDoCartao(x.comanda)).toEqual(['pronto']);
      expect(await lerPedido(x.id)).toMatchObject({ status: 'pronto', entregador: JONAS });
      // Lido entre a conferência e o despacho (os cartões já saíram): fica com quem leu, e a resposta diz com quem (V150).
      expect(await delivery.despacharPeloKds(T, x.id, CARLOS)).toEqual({
        ok: false,
        code: 'JA_TEM_QUEM_LEVA',
        erro: 'Jonas leu o QR deste pedido e vai levá-lo.',
        entregadorNome: 'Jonas',
      });
      // Sem o diálogo (o KDS não pergunta): os cartões saem e o pedido segue com quem o reservou, como antes.
      expect(await entregue(x.comanda)).toEqual({ ok: true, situacao: 'entregue', cartoes: 1 });
      expect(await lerPedido(x.id)).toMatchObject({ status: 'pronto', entregador: JONAS });
    });

    it('o entregador de outra empresa é recusado antes de gravar', async () => {
      const x = await noDespacho({ total: 30 });
      const e = await erroDe(entregue(x.comanda, { entregadorId: FORA }));
      expect(e).toBeInstanceOf(BadRequestException);
      expect(e.message).toBe('Este entregador não é desta empresa.');
      expect(await situacaoDoCartao(x.comanda)).toEqual(['pronto']);
      expect((await lerPedido(x.id)).status).toBe('pronto');
    });

    it('a comanda com dois pedidos de entrega: o KDS não pergunta e o Painel despacha cada um', async () => {
      const x = await noDespacho({ total: 30 });
      await pedido(T, { unidade: U, status: 'pronto', total: 20, comanda: x.comanda });
      const fila: any = await producao.filaDespacho(T, DESP, { unidadeId: U });
      expect(fila.pedidos.find((p: any) => p.comandaId === x.comanda)).toMatchObject({ entrega: null });
      const e = await erroDe(entregue(x.comanda, { entregadorId: CARLOS }));
      expect(e).toBeInstanceOf(ConflictException);
      expect(codigoDe(e)).toBe('DOIS_PEDIDOS');
      expect(await situacaoDoCartao(x.comanda)).toEqual(['pronto']);
    });

    it('o "Pronto" não leva quem leva', async () => {
      const x = await noDespacho({ total: 30 });
      const e = await erroDe(producao.acaoDespacho(T, ATOR, DESP, { comandaId: x.comanda, acao: 'pronto', entregadorId: CARLOS }, U));
      expect(e).toBeInstanceOf(BadRequestException);
      expect(e.message).toBe('Quem leva se escolhe no "Entregue ao entregador".');
    });
  });

  // ── O "Quem leva?" nas portas do Painel (AE-8) ───────────────────────────────────────────────────────────────────────────

  describe('o "Quem leva?" nas portas do Painel (AE-8)', () => {
    let T: string;
    let CARLOS: string;

    beforeAll(async () => {
      ({ t: T } = await empresa('teste acerto · Painel'));
      CARLOS = await entregador(T, 'Carlos');
    });

    it('"Despachar": o a receber só sai com quem leva; o pago, o da plataforma e a loja sem entregador saem como sempre', async () => {
      const aReceber = await pedido(T);
      expect(codigoDe(await erroDe(delivery.despachar(T, aReceber.id)))).toBe('QUEM_LEVA');
      expect((await lerPedido(aReceber.id)).status).toBe('pronto');

      const pago = await pedido(T, { pago: true, forma: 'pix' });
      await delivery.despachar(T, pago.id);
      expect((await lerPedido(pago.id)).status).toBe('despachado');

      const daPlataforma = await pedido(T, { canal: 'ifood', raw: { delivery: { deliveredBy: 'IFOOD' } } });
      await delivery.despachar(T, daPlataforma.id);
      expect((await lerPedido(daPlataforma.id)).status).toBe('despachado');

      const { t: semNinguem } = await empresa('teste acerto · loja sem entregador');
      const daLojaSem = await pedido(semNinguem);
      await delivery.despachar(semNinguem, daLojaSem.id);
      expect((await lerPedido(daLojaSem.id)).status).toBe('despachado');

      const comCarlos = await pedido(T);
      await delivery.despachar(T, comCarlos.id, { entregadorId: CARLOS, entregadorNome: 'Carlos' });
      expect(await lerPedido(comCarlos.id)).toMatchObject({ status: 'despachado', entregador: CARLOS, entregador_nome: 'Carlos' });
    });

    it('o "Avançar" do pronto a receber também pergunta quem leva', async () => {
      const x = await pedido(T);
      expect(codigoDe(await erroDe(delivery.avancar(T, x.id)))).toBe('QUEM_LEVA');
      expect((await lerPedido(x.id)).status).toBe('pronto');
    });

    it('"Despachar vários": sem quem leva, o lote com um a receber é recusado inteiro; com quem leva, saem todos com ele', async () => {
      const a = await pedido(T);
      const b = await pedido(T, { pago: true, forma: 'pix' });
      const lote = [
        { id: a.id, de: 'pronto' },
        { id: b.id, de: 'pronto' },
      ];
      expect(codigoDe(await erroDe(delivery.despacharVarios(T, lote, null)))).toBe('QUEM_LEVA');
      expect([(await lerPedido(a.id)).status, (await lerPedido(b.id)).status]).toEqual(['pronto', 'pronto']);
      expect(await delivery.despacharVarios(T, lote, CARLOS)).toMatchObject({ despachados: 2 });
      for (const x of [a, b]) expect(await lerPedido(x.id)).toMatchObject({ status: 'despachado', entregador: CARLOS, entregador_nome: 'Carlos' });
    });

    it('"Despachar vários": o QR do entregador chegou antes (ou no meio) — o pedido fica com quem o leu e a resposta diz com quem', async () => {
      const JONAS = await entregador(T, 'Jonas');
      const saiuComJonas = (id: string) =>
        q(`update pedido_externo set status = 'despachado', entregador_id = $2, entregador_nome = 'Jonas', despachado_em = now() where id = $1`, [
          id,
          JONAS,
        ]);
      const jaSaiu = (id: string) => ({ id, ok: false, code: 'JA_SAIU', erro: 'O pedido já tinha saído com Jonas: ele fica com quem o levou.' });
      // Antes: a tela ainda mostrava o pedido pronto.
      const antes = await pedido(T);
      await saiuComJonas(antes.id);
      // No meio: entre a leitura do `despachar` e a gravação condicional (a trava do cliente é conferida nesse intervalo).
      const noMeio = await pedido(T);
      const travas = (delivery as any).travas;
      const original = travas.exigirSemTrava.bind(travas);
      const espiao = jest.spyOn(travas, 'exigirSemTrava').mockImplementation(async (t: any, id: any) => {
        if (id === noMeio.id) await saiuComJonas(noMeio.id);
        return original(t, id);
      });
      const comCarlos = await pedido(T);
      try {
        const r = await delivery.despacharVarios(
          T,
          [
            { id: antes.id, de: 'pronto' },
            { id: noMeio.id, de: 'pronto' },
            { id: comCarlos.id, de: 'pronto' },
          ],
          CARLOS,
        );
        expect(r).toEqual({ despachados: 1, resultados: [jaSaiu(antes.id), jaSaiu(noMeio.id), { id: comCarlos.id, ok: true }] });
      } finally {
        espiao.mockRestore();
      }
      for (const x of [antes, noMeio]) expect(await lerPedido(x.id)).toMatchObject({ status: 'despachado', entregador: JONAS });
      expect(await lerPedido(comCarlos.id)).toMatchObject({ status: 'despachado', entregador: CARLOS });
      // O toque repetido com a mesma escolha: "já feito", sem repetir os avisos.
      expect(await delivery.despacharVarios(T, [{ id: comCarlos.id, de: 'pronto' }], CARLOS)).toEqual({
        despachados: 1,
        resultados: [{ id: comCarlos.id, ok: true, jaFeito: true }],
      });
    });

    it('"Despachar vários": o QR lido na fila (a reserva) — a escolha de outro é recusada, antes ou no meio; sem escolha, sai com quem leu', async () => {
      const RUI = await entregador(T, 'Rui');
      const reservar = (id: string) =>
        q(`update pedido_externo set entregador_id = $2, entregador_nome = 'Rui', reservado_em = now() where id = $1`, [id, RUI]);
      const recusa = (id: string) => ({ id, ok: false, code: 'JA_TEM_QUEM_LEVA', erro: 'Rui leu o QR deste pedido e vai levá-lo.' });
      // Antes: o QR foi lido depois que a tela abriu o "Quem leva?".
      const antes = await pedido(T);
      await reservar(antes.id);
      // No meio: entre a leitura do `despachar` e a gravação condicional (a trava do cliente é conferida nesse intervalo).
      const noMeio = await pedido(T);
      const travas = (delivery as any).travas;
      const original = travas.exigirSemTrava.bind(travas);
      const espiao = jest.spyOn(travas, 'exigirSemTrava').mockImplementation(async (t: any, id: any) => {
        if (id === noMeio.id) await reservar(noMeio.id);
        return original(t, id);
      });
      try {
        const r = await delivery.despacharVarios(
          T,
          [
            { id: antes.id, de: 'pronto' },
            { id: noMeio.id, de: 'pronto' },
          ],
          CARLOS,
        );
        expect(r).toEqual({ despachados: 0, resultados: [recusa(antes.id), recusa(noMeio.id)] });
      } finally {
        espiao.mockRestore();
      }
      for (const x of [antes, noMeio]) expect(await lerPedido(x.id)).toMatchObject({ status: 'pronto', entregador: RUI });
      // Sem escolha (o Painel não pergunta ao pedido que já tem quem leva): sai com quem leu o QR.
      expect(await delivery.despacharVarios(T, [{ id: antes.id, de: 'pronto' }], null)).toEqual({
        despachados: 1,
        resultados: [{ id: antes.id, ok: true }],
      });
      expect(await lerPedido(antes.id)).toMatchObject({ status: 'despachado', entregador: RUI });
      // A mesma pessoa escolhida: a mesma intenção, sai com ela.
      expect(await delivery.despacharVarios(T, [{ id: noMeio.id, de: 'pronto' }], RUI)).toEqual({
        despachados: 1,
        resultados: [{ id: noMeio.id, ok: true }],
      });
      expect(await lerPedido(noMeio.id)).toMatchObject({ status: 'despachado', entregador: RUI });
    });

    it('o "Despachar" de um pedido só (a rota segue aberta): a escolha de outro para o QR lido é recusada antes de gravar; sem escolha ou com quem leu, sai com ele', async () => {
      const LIA = await entregador(T, 'Lia');
      const reservar = (id: string) =>
        q(`update pedido_externo set entregador_id = $2, entregador_nome = 'Lia', reservado_em = now() where id = $1`, [id, LIA]);
      const a = await pedido(T);
      await reservar(a.id);
      // Uma tela de antes (ou outra porta) escolheu outro: nada muda — o pedido segue pronto com quem leu o QR.
      const e = await erroDe(delivery.despachar(T, a.id, { entregadorId: CARLOS, entregadorNome: 'Carlos' }));
      expect(e).toBeInstanceOf(ConflictException);
      expect(codigoDe(e)).toBe('JA_TEM_QUEM_LEVA');
      expect(e.message).toBe('Lia leu o QR deste pedido e vai levá-lo.');
      expect(await lerPedido(a.id)).toMatchObject({ status: 'pronto', entregador: LIA, entregador_nome: 'Lia' });
      // Sem escolha: sai com quem leu o QR.
      await delivery.despachar(T, a.id);
      expect(await lerPedido(a.id)).toMatchObject({ status: 'despachado', entregador: LIA, entregador_nome: 'Lia' });
      // A mesma pessoa escolhida: a mesma intenção, sai com ela.
      const b = await pedido(T);
      await reservar(b.id);
      await delivery.despachar(T, b.id, { entregadorId: LIA, entregadorNome: 'Lia' });
      expect(await lerPedido(b.id)).toMatchObject({ status: 'despachado', entregador: LIA, entregador_nome: 'Lia' });
    });

    it('o a receber do diálogo: a mesma conta do KDS, na ordem pedida, só da loja em uso e sem nome de pessoa', async () => {
      const { t, lojas } = await empresa('teste acerto · a receber do Painel', 2);
      const [L1, L2] = lojas;
      const din = await pedido(t, { unidade: L1, total: 55, trocoPara: 100, numero: 284 });
      const pago = await pedido(t, { unidade: L1, pago: true, forma: 'pix', numero: 312 });
      const semLoja = await pedido(t, { unidade: null, total: 40, forma: 'Cartão de crédito', numero: 287 });
      const outraLoja = await pedido(t, { unidade: L2, total: 30, numero: 290 });
      const r = await delivery.aReceberParaDespacho(t, L1, [pago.id, din.id, outraLoja.id, semLoja.id]);
      expect(r.pedidos).toEqual([
        { pedidoId: pago.id, numero: 312, displayId: null, status: 'pronto', pago: true, pedeQuemLeva: false, aReceber: 0, troco: 0, partes: [] },
        {
          pedidoId: din.id,
          numero: 284,
          displayId: null,
          status: 'pronto',
          pago: false,
          pedeQuemLeva: true,
          aReceber: 55,
          troco: 45,
          partes: [{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 55, troco: 45, trocoPara: 100 }],
        },
        // O pedido sem loja aparece em qualquer loja (V4); o da outra loja não volta.
        {
          pedidoId: semLoja.id,
          numero: 287,
          displayId: null,
          status: 'pronto',
          pago: false,
          pedeQuemLeva: true,
          aReceber: 40,
          troco: 0,
          partes: [{ grupo: 'credito', rotulo: 'Crédito', valor: 40, troco: 0, trocoPara: null }],
        },
      ]);
      // A outra empresa não lê nada destes pedidos.
      expect((await delivery.aReceberParaDespacho(T, null, [din.id, pago.id])).pedidos).toEqual([]);
    });
  });

  // ── "Trocar o entregador" de um pedido que já saiu (pedido do dono, 29/12/2026) ────────────────────────────────────────

  describe('trocar o entregador depois de o pedido ter saído', () => {
    let T: string;
    let CARLOS: string;
    let JONAS: string;
    let quem: any;
    const trocar = (id: string, para: string, de: string | null) => delivery.trocarEntregador(T, quem, id, { entregadorId: para, de });

    beforeAll(async () => {
      ({ t: T } = await empresa('teste acerto · trocar o entregador'));
      CARLOS = await entregador(T, 'Carlos');
      JONAS = await entregador(T, 'Jonas');
      quem = { colaboradorId: await pessoa(T, 'gerente', 'Gerente da troca'), nivel: 'gerente' };
    });

    it('o PAGO em rota e o entregue passam para o outro, com a auditoria de quem para quem; o a receber como sempre', async () => {
      const comCarlos = { id: CARLOS, nome: 'Carlos' };
      const pago = await pedido(T, { pago: true, forma: 'pix', status: 'despachado', entregador: comCarlos });
      // Antes: 400 "O pedido pago não entra no acerto…" — escolhido o entregador errado no pedido pago, não havia volta.
      expect(await trocar(pago.id, JONAS, CARLOS)).toMatchObject({ ok: true, entregadorId: JONAS, entregadorNome: 'Jonas' });
      expect(await lerPedido(pago.id)).toMatchObject({ status: 'despachado', pago: true, entregador: JONAS, entregador_nome: 'Jonas' });
      const pagoEntregue = await pedido(T, { pago: true, forma: 'pix', status: 'entregue', entregador: comCarlos });
      await trocar(pagoEntregue.id, JONAS, CARLOS);
      expect(await lerPedido(pagoEntregue.id)).toMatchObject({ status: 'entregue', entregador: JONAS });
      // O pago que saiu sem ninguém marcado ganha quem levou.
      const semNinguem = await pedido(T, { pago: true, forma: 'pix', status: 'despachado' });
      await trocar(semNinguem.id, CARLOS, null);
      expect(await lerPedido(semNinguem.id)).toMatchObject({ entregador: CARLOS, entregador_nome: 'Carlos' });
      const aReceber = await pedido(T, { status: 'despachado', entregador: comCarlos });
      await trocar(aReceber.id, JONAS, CARLOS);
      expect(await lerPedido(aReceber.id)).toMatchObject({ entregador: JONAS });
      const registros = await trilha(T, 'trocou_entregador');
      expect(registros).toHaveLength(4);
      expect(registros[0]).toMatchObject({
        entidade: pago.id,
        perfil: 'gerente',
        detalhe: { de: { id: CARLOS, nome: 'Carlos' }, para: { id: JONAS, nome: 'Jonas' } },
      });
    });

    it('a segunda tela, que ainda via o primeiro entregador, recebe o aviso; o mesmo toque de novo não grava outra vez', async () => {
      const x = await pedido(T, { pago: true, forma: 'pix', status: 'despachado', entregador: { id: CARLOS, nome: 'Carlos' } });
      await trocar(x.id, JONAS, CARLOS);
      const n = (await trilha(T, 'trocou_entregador')).length;
      expect(await trocar(x.id, JONAS, CARLOS)).toMatchObject({ ok: true, jaFeito: true });
      const outro = await entregador(T, 'Marcos');
      expect(codigoDe(await erroDe(trocar(x.id, outro, CARLOS)))).toBe('ENTREGADOR_MUDOU');
      expect(await lerPedido(x.id)).toMatchObject({ entregador: JONAS });
      expect(await trilha(T, 'trocou_entregador')).toHaveLength(n);
    });

    it('não troca o que ainda não saiu, o finalizado, a retirada, o da plataforma nem para quem é de outra empresa', async () => {
      const comCarlos = { id: CARLOS, nome: 'Carlos' };
      for (const status of ['pronto', 'concluido', 'cancelado']) {
        const x = await pedido(T, { pago: true, forma: 'pix', status, entregador: comCarlos });
        expect((await erroDe(trocar(x.id, JONAS, CARLOS)))?.message).toMatch(/em rota ou entregue, ainda não finalizado/);
      }
      const retirada = await pedido(T, { tipo: 'retirada', pago: true, status: 'entregue' });
      expect((await erroDe(trocar(retirada.id, JONAS, null)))?.message).toMatch(/não é entregue pelo entregador da loja/);
      const daPlataforma = await pedido(T, { canal: 'ifood', pago: true, status: 'despachado', raw: { delivery: { deliveredBy: 'IFOOD' } } });
      expect((await erroDe(trocar(daPlataforma.id, JONAS, null)))?.message).toMatch(/não é entregue pelo entregador da loja/);
      const { t: outraEmpresa } = await empresa('teste acerto · outra empresa da troca');
      const deFora = await entregador(outraEmpresa, 'De fora');
      const x = await pedido(T, { pago: true, forma: 'pix', status: 'despachado', entregador: comCarlos });
      expect((await erroDe(trocar(x.id, deFora, CARLOS)))?.message).toMatch(/não é desta empresa/);
      expect(await lerPedido(x.id)).toMatchObject({ entregador: CARLOS });
    });
  });

  // ── Receber do entregador (AE-1 a AE-7) e a folha do acerto (AE-12) ─────────────────────────────────────────────────────

  describe('receber do entregador (AE-1 a AE-7) e a folha do acerto (AE-12)', () => {
    let T: string;
    let U: string;
    let U3: string;
    let CAIXA: string;
    let FORA: string;
    let ana: QuemConclui;
    let paula: QuemConclui;

    beforeAll(async () => {
      ({
        t: T,
        lojas: [U, U3],
      } = await empresa('teste acerto · receber', 2));
      CAIXA = (await q(`insert into caixa_sessao (tenant_id, unidade_id, status, origem) values ($1,$2,'aberta','delivery') returning id::text as id`, [T, U]))[0]
        .id;
      FORA = await entregador((await empresa('teste acerto · receber de fora')).t, 'Carlos de fora');
      ana = { colaboradorId: await pessoa(T, 'execucao', 'Ana atendente'), nivel: 'execucao' };
      await pessoa(T, 'gerente', 'Gabi gerente', 'senha-do-gerente');
      await pessoa(T, 'supervisao', 'Sara supervisão', 'senha-da-supervisao');
      paula = { colaboradorId: await pessoa(T, 'presidente', 'Paula presidente'), nivel: 'presidente' };
    });

    /** A versão de cada comanda como a gaveta do acerto mostrou (V141). */
    const versoes = async (t: string, loja: string, ent: string) =>
      new Map((await acerto.doEntregador(t, loja, ent)).comandas.map((c) => [c.pedidoId, c.versao] as const));
    const marcada = (id: string, v: Map<string, string>, codigo: string | null = null) => ({ pedidoId: id, versao: v.get(id) ?? 'nenhuma', codigo });

    it('as comandas que ele trouxe entram no caixa de entregas pelo MESMO "Finalizar", e a folha do acerto sai da auditoria', async () => {
      const carlos = { id: await entregador(T, 'Carlos'), nome: 'Carlos' };
      const din = await pedido(T, { unidade: U, status: 'entregue', total: 55, trocoPara: 100, entregador: carlos });
      const div = await pedido(T, { unidade: U, status: 'entregue', total: 88.5, pagamentos: DIVIDIDO, entregador: carlos });
      const rota = await pedido(T, { unidade: U, status: 'despachado', total: 40, codigo: '4821', entregador: carlos });

      const gaveta = await acerto.doEntregador(T, U, carlos.id);
      expect(gaveta.soma.total).toEqual({ comandas: 3, vendas: 183.5, troco: 65, apresentar: 248.5 });
      expect(gaveta.caixaAberto).toBe(true);
      // O código do cliente nunca vai à tela (V169).
      expect(semSorteio(gaveta.comandas)).not.toContain('4821');
      const v = new Map(gaveta.comandas.map((c) => [c.pedidoId, c.versao] as const));
      const comandas = [marcada(din.id, v), marcada(div.id, v), marcada(rota.id, v, '4821')];

      const r = await acerto.receber(T, ana, U, { entregadorId: carlos.id, comandas, senha: null });
      expect(r.resultados.map((x) => x.situacao)).toEqual(['recebida', 'recebida', 'recebida']);
      expect(r).toMatchObject({ recebidas: 3, recebidoPor: 'Ana atendente', emAberto: { comandas: 0, apresentar: 0 } });
      expect(r.soma.total).toEqual({ comandas: 3, vendas: 183.5, troco: 65, apresentar: 248.5 });
      for (const x of [din, div, rota]) expect(await lerPedido(x.id)).toMatchObject({ status: 'concluido', pago: true, caixa: CAIXA });
      // No caixa de entregas entra só a venda, forma por forma; o troco volta para a gaveta sem lançamento (AE-2).
      expect(await lancamentos(T, din.comanda)).toEqual([{ s: CAIXA, forma: 'dinheiro', v: 55 }]);
      expect(await lancamentos(T, div.comanda)).toEqual([
        { s: CAIXA, forma: 'cartão de crédito', v: 58.5 },
        { s: CAIXA, forma: 'dinheiro', v: 30 },
      ]);
      expect(await lancamentos(T, rota.comanda)).toEqual([{ s: CAIXA, forma: 'dinheiro', v: 40 }]);
      expect(baixas).toEqual(expect.arrayContaining([din.comanda, div.comanda, rota.comanda]));

      // A auditoria guarda o lote inteiro: é dela que sai a impressão.
      const doLote = (await trilha(T, 'recebeu_do_entregador')).filter((a) => a.detalhe?.lote === r.lote);
      expect(doLote).toHaveLength(1);
      expect(doLote[0]).toMatchObject({ entidade: carlos.id, unidade: U, perfil: 'execucao' });
      expect(doLote[0].detalhe).toMatchObject({
        entregador: { id: carlos.id, nome: 'Carlos' },
        recebidoPor: 'Ana atendente',
        soma: { comandas: 3, vendas: 183.5, troco: 65, apresentar: 248.5 },
        emAbertoDepois: { comandas: 0, apresentar: 0 },
        fora: [],
        liberouSemCodigo: null,
        autorizadoPor: null,
      });
      expect(doLote[0].detalhe.recebidas.map((x: any) => x.pedidoId)).toEqual([din.id, div.id, rota.id]);

      // O mesmo lote de novo (o toque repetido, a tela velha): nada entra duas vezes.
      const deNovo = await acerto.receber(T, ana, U, { entregadorId: carlos.id, comandas, senha: null });
      expect(deNovo.resultados.map((x) => x.situacao)).toEqual(['ja_recebida', 'ja_recebida', 'ja_recebida']);
      expect(deNovo.lote).toBeNull();
      expect(await lancamentos(T, div.comanda)).toHaveLength(2);

      // A folha do acerto na impressora do caixa da loja dele; de outra loja, não (V130).
      impressos.length = 0;
      await acerto.imprimirAcerto(T, U, null, ana, r.lote as string);
      expect(impressos[0].documento).toBe('caixa_delivery'); // sai onde o "Caixa do delivery" foi escolhido (22/12/2026)
      expect(impressos[0].linhas).toEqual(
        expect.arrayContaining([
          '@CB ACERTO DO ENTREGADOR',
          '@B Carlos',
          linhaComValor('TOTAL 3 comandas', '248,50'),
          'No caixa: 183,50 em vendas',
          'Troco que volta: 65,00',
          'Nada em aberto com a loja.',
          'Assinatura: Carlos',
        ]),
      );
      await expect(acerto.imprimirAcerto(T, U3, null, ana, r.lote as string)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('a comanda que mudou depois que a tela abriu fica de fora com o motivo, e as outras entram', async () => {
      const bruno = { id: await entregador(T, 'Bruno'), nome: 'Bruno' };
      const a = await pedido(T, { unidade: U, status: 'entregue', total: 30, entregador: bruno });
      const b = await pedido(T, { unidade: U, status: 'entregue', total: 20, entregador: bruno });
      const v = await versoes(T, U, bruno.id);
      await q(`update pedido_externo set forma_pagamento = 'Crédito' where id = $1`, [a.id]);
      const r = await acerto.receber(T, ana, U, { entregadorId: bruno.id, comandas: [marcada(a.id, v), marcada(b.id, v)], senha: null });
      expect(r.resultados.map((x) => [x.situacao, x.motivo])).toEqual([
        ['mudou', 'a forma de pagamento mudou (de dinheiro R$ 30,00 para crédito R$ 30,00)'],
        ['recebida', null],
      ]);
      expect(r.emAberto).toEqual({ comandas: 1, apresentar: 30 });
      expect(await lerPedido(a.id)).toMatchObject({ status: 'entregue', pago: false });
    });

    it('o código errado não recebe a comanda: ela segue em rota', async () => {
      const davi = { id: await entregador(T, 'Davi'), nome: 'Davi' };
      const x = await pedido(T, { unidade: U, status: 'despachado', total: 25, codigo: '1234', entregador: davi });
      const v = await versoes(T, U, davi.id);
      const r = await acerto.receber(T, ana, U, { entregadorId: davi.id, comandas: [marcada(x.id, v, '9999')], senha: null });
      expect(r.resultados).toEqual([expect.objectContaining({ situacao: 'codigo_invalido', motivo: 'Código inválido — confira com o cliente.' })]);
      expect(r.lote).toBeNull();
      expect(await lerPedido(x.id)).toMatchObject({ status: 'despachado', pago: false });
    });

    it('sem o código do cliente: a senha de um gerente uma vez para o lote (a da supervisão não vale); sem ela, nada entra', async () => {
      const eli = { id: await entregador(T, 'Eli'), nome: 'Eli' };
      const a = await pedido(T, { unidade: U, status: 'entregue', total: 15, entregador: eli });
      const b = await pedido(T, { unidade: U, status: 'despachado', total: 25, codigo: '5555', entregador: eli });
      const v = await versoes(T, U, eli.id);
      const lote = (senha: string | null) => acerto.receber(T, ana, U, { entregadorId: eli.id, comandas: [marcada(a.id, v), marcada(b.id, v)], senha });

      const semSenha = await erroDe(lote(null));
      expect(semSenha).toBeInstanceOf(BadRequestException);
      expect(semSenha.message).toBe('Digite a senha de um gerente para confirmar a entrega sem o código.');
      const daSupervisao = await erroDe(lote('senha-da-supervisao'));
      expect(daSupervisao).toBeInstanceOf(ForbiddenException);
      expect(daSupervisao.message).toBe(SENHA_SEM_CODIGO_INVALIDA);
      for (const x of [a, b]) expect((await lerPedido(x.id)).pago).toBe(false);

      const r = await lote('senha-do-gerente');
      expect(r.resultados.map((x) => x.situacao)).toEqual(['recebida', 'recebida']);
      expect((await trilha(T, 'entregue_sem_codigo')).filter((x) => x.entidade === b.id).map((x) => x.detalhe)).toEqual([
        expect.objectContaining({ liberouPor: 'senha', autorizadoPor: 'Gabi gerente' }),
      ]);
      const doLote = (await trilha(T, 'recebeu_do_entregador')).find((x) => x.detalhe?.lote === r.lote);
      expect(doLote?.detalhe).toMatchObject({ liberouSemCodigo: 'senha', autorizadoPor: 'Gabi gerente' });
    });

    it('o presidente recebe a comanda em rota sem o código e sem senha, e a auditoria registra', async () => {
      const fabio = { id: await entregador(T, 'Fabio'), nome: 'Fabio' };
      const x = await pedido(T, { unidade: U, status: 'despachado', total: 25, codigo: '6666', entregador: fabio });
      const v = await versoes(T, U, fabio.id);
      const r = await acerto.receber(T, paula, U, { entregadorId: fabio.id, comandas: [marcada(x.id, v)], senha: null });
      expect(r.resultados.map((y) => y.situacao)).toEqual(['recebida']);
      expect((await trilha(T, 'concluiu_sem_codigo')).filter((y) => y.entidade === x.id)).toHaveLength(1);
      expect((await trilha(T, 'entregue_sem_codigo')).filter((y) => y.entidade === x.id)).toHaveLength(0);
    });

    it('sem o caixa de entregas aberto, nada é recebido', async () => {
      const {
        t: T2,
        lojas: [U2],
      } = await empresa('teste acerto · sem caixa');
      const gil = { id: await entregador(T2, 'Gil'), nome: 'Gil' };
      const x = await pedido(T2, { unidade: U2, status: 'entregue', total: 30, entregador: gil });
      const v = await versoes(T2, U2, gil.id);
      const e = await erroDe(acerto.receber(T2, { colaboradorId: null, nivel: 'gerente' }, U2, { entregadorId: gil.id, comandas: [marcada(x.id, v)], senha: null }));
      expect(e).toBeInstanceOf(BadRequestException);
      expect(e.message).toBe('Abra o caixa de entregas para receber do entregador. Nada foi recebido.');
      expect(await lerPedido(x.id)).toMatchObject({ status: 'entregue', pago: false });
    });

    it('a comanda de outra loja não é recebida aqui; o entregador de outra empresa e o lote fora da regra são recusados', async () => {
      const hugo = { id: await entregador(T, 'Hugo'), nome: 'Hugo' };
      const daOutraLoja = await pedido(T, { unidade: U3, status: 'entregue', total: 30, entregador: hugo });
      const v = await versoes(T, U3, hugo.id);
      const r = await acerto.receber(T, ana, U, { entregadorId: hugo.id, comandas: [marcada(daOutraLoja.id, v)], senha: null });
      expect(r.resultados.map((x) => x.situacao)).toEqual(['nao_achado']);
      expect(await lerPedido(daOutraLoja.id)).toMatchObject({ status: 'entregue', pago: false });

      const recusa = async (dto: { entregadorId: string; comandas: any[] }) => (await erroDe(acerto.receber(T, ana, U, { ...dto, senha: null })))?.message;
      expect(await recusa({ entregadorId: FORA, comandas: [marcada(daOutraLoja.id, v)] })).toBe('Este entregador não é desta empresa.');
      expect(await recusa({ entregadorId: hugo.id, comandas: [] })).toBe('Marque as comandas que ele trouxe.');
      expect(await recusa({ entregadorId: hugo.id, comandas: [marcada(daOutraLoja.id, v), marcada(daOutraLoja.id, v)] })).toBe(
        'A mesma comanda veio duas vezes.',
      );
      const cento = Array.from({ length: 101 }, () => ({ pedidoId: randomUUID(), versao: 'e=-;', codigo: null }));
      expect(await recusa({ entregadorId: hugo.id, comandas: cento })).toBe('Receba até 100 comandas de uma vez.');
    });
  });

  // ── O pago entregue finaliza sozinho 30 minutos depois (AE-14) ──────────────────────────────────────────────────────────

  describe('o pago entregue finaliza sozinho 30 minutos depois (AE-14)', () => {
    /** O pedido entregue há `min` minutos pela hora do banco (V144). */
    const entregueHa = async (t: string, unidade: string, min: number, o: Partial<OpcoesDoPedido> = {}) => {
      const x = await pedido(t, { unidade, status: 'entregue', pago: true, forma: 'pix', ...o });
      await q(`update pedido_externo set entregue_em = now() - make_interval(mins => $2::int) where id = $1`, [x.id, min]);
      return x;
    };

    it('só o pago entregue há 30 minutos ou mais, uma vez, com a auditoria e os efeitos do "Finalizar"', async () => {
      const {
        t: T,
        lojas: [U],
      } = await empresa('teste acerto · finaliza sozinho');
      const vence = await entregueHa(T, U, 31);
      const cedo = await entregueHa(T, U, 29);
      const aReceber = await entregueHa(T, U, 31, { pago: false, forma: 'dinheiro' });
      const emRota = await pedido(T, { unidade: U, status: 'despachado', pago: true, forma: 'pix' });

      expect(await delivery.finalizarPagosEntregues({ soEmpresas: [T] })).toEqual({ finalizados: [vence.id], falhas: [] });
      expect((await lerPedido(vence.id)).status).toBe('concluido');
      for (const x of [cedo, aReceber]) expect((await lerPedido(x.id)).status).toBe('entregue');
      expect((await lerPedido(emRota.id)).status).toBe('despachado');
      const sozinho = await trilha(T, 'finalizou_sozinho');
      expect(sozinho).toHaveLength(1);
      expect(sozinho[0]).toMatchObject({ entidade: vence.id, unidade: U, detalhe: { minutosDepoisDeEntregue: 30 } });
      expect(baixas).toContain(vence.comanda);

      // A volta seguinte não acha mais nada: nada é finalizado duas vezes.
      expect(await delivery.finalizarPagosEntregues({ soEmpresas: [T] })).toEqual({ finalizados: [], falhas: [] });
      expect(await trilha(T, 'finalizou_sozinho')).toHaveLength(1);
    });

    it('na nuvem, a loja com o servidor ligado fica com ele (V53)', async () => {
      const {
        t: T,
        lojas: [U],
      } = await empresa('teste acerto · finaliza com o servidor ligado');
      const x = await entregueHa(T, U, 31);
      await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values (gen_random_uuid(), $1, $2, now())`, [T, U]);
      expect(await delivery.finalizarPagosEntregues({ soEmpresas: [T] })).toEqual({ finalizados: [], falhas: [] });
      expect((await lerPedido(x.id)).status).toBe('entregue');
    });

    it('o pedido cancelado no meio da volta fica cancelado e não conta como falha', async () => {
      const {
        t: T,
        lojas: [U],
      } = await empresa('teste acerto · cancelado no meio');
      const x = await entregueHa(T, U, 31);
      const real = (delivery as any).db;
      let primeira = true;
      (delivery as any).db = new Proxy(real, {
        get(alvo: any, k: string | symbol) {
          if (k === 'execute' && primeira)
            return async (...a: any[]) => {
              primeira = false;
              const lidos = await alvo.execute(...a);
              // Entre a leitura da volta e a gravação dela, o pedido é cancelado.
              await q(`update pedido_externo set status = 'cancelado', cancelado_em = now() where id = $1`, [x.id]);
              return lidos;
            };
          const v = alvo[k];
          return typeof v === 'function' ? v.bind(alvo) : v;
        },
      });
      try {
        expect(await delivery.finalizarPagosEntregues({ soEmpresas: [T] })).toEqual({ finalizados: [], falhas: [] });
      } finally {
        (delivery as any).db = real;
      }
      expect((await lerPedido(x.id)).status).toBe('cancelado');
      expect(await trilha(T, 'finalizou_sozinho')).toHaveLength(0);
    });
  });

  // ── Os pedidos do dia e do turno (AE-15) ─────────────────────────────────────────────────────────────────────────────────

  describe('os pedidos do dia e do turno (AE-15)', () => {
    const D = '2026-11-20';
    /** Um instante do dia D em UTC (as 23h UTC são 20h em Brasília). */
    const em = (hora: string) => `${D}T${hora}:00Z`;
    let T: string;
    let U: string;
    let CARLOS: string;
    let JONAS: string;
    let TURNO: string;
    let TURNO2: string;
    const r: Record<string, string> = {};
    const consulta = (o: Partial<ConsultaDoRelatorio> = {}): ConsultaDoRelatorio => ({
      periodo: 'dia',
      dia: D,
      turnoId: null,
      forma: null,
      entregador: null,
      busca: null,
      situacao: null,
      limite: 50,
      ...o,
    });
    const ids = (x: { pedidos: { pedidoId: string }[] }) => x.pedidos.map((p) => p.pedidoId);

    beforeAll(async () => {
      let U2: string;
      ({
        t: T,
        lojas: [U, U2],
      } = await empresa('teste acerto · relatório', 2));
      CARLOS = await entregador(T, 'Carlos');
      JONAS = await entregador(T, 'Jonas');
      const carlos = { id: CARLOS, nome: 'Carlos' };
      const jonas = { id: JONAS, nome: 'Jonas' };
      const turno = async (loja: string) =>
        (
          await q(
            `insert into caixa_sessao (tenant_id, unidade_id, status, origem, turno_numero, aberta_em, fechada_em)
             values ($1,$2,'fechada','delivery',7,$3,$4) returning id::text as id`,
            [T, loja, em('22:00'), '2026-11-21T00:05:00Z'],
          )
        )[0].id as string;
      TURNO = await turno(U);
      TURNO2 = await turno(U2);
      const p = async (o: Partial<OpcoesDoPedido>) => (await pedido(T, { unidade: U, ...o })).id;
      r.r1 = await p({ status: 'despachado', total: 55, trocoPara: 100, entregador: carlos, numero: 284, bairro: 'Centro', criadoEm: em('23:00') });
      r.r2 = await p({ status: 'entregue', total: 88.5, pagamentos: DIVIDIDO, entregador: jonas, numero: 285, bairro: 'Jardim América', criadoEm: em('23:10') });
      r.r3 = await p({ status: 'entregue', pago: true, forma: 'pix', total: 36, numero: 286, criadoEm: em('23:20'), entregueEm: em('23:45') });
      r.r4 = await p({ status: 'cancelado', total: 40, entregador: carlos, numero: 287, criadoEm: em('23:30') });
      r.r5 = await p({
        status: 'concluido',
        canal: 'ifood',
        raw: { delivery: { deliveredBy: 'IFOOD' } },
        pago: true,
        forma: 'online',
        total: 64,
        numero: 288,
        criadoEm: em('23:40'),
      });
      r.r11 = await p({
        status: 'concluido',
        pago: true,
        forma: 'dinheiro + pix',
        total: 25,
        entregador: jonas,
        caixaSessaoId: TURNO,
        concluidoEm: em('23:59'),
        numero: 289,
        criadoEm: em('23:50'),
      });
      await q(`insert into pedido_externo_pagamento (tenant_id, pedido_externo_id, forma, valor) values ($1,$2,'dinheiro',10), ($1,$2,'pix',15)`, [T, r.r11]);
      r.r6 = await p({ status: 'confirmado', total: 20, numero: 290, criadoEm: '2026-11-21T02:30:00Z' });
      // Ficam de fora: o dia anterior (23h30 do dia 19 em Brasília), a outra loja, a outra empresa, a retirada e o que espera o Pix.
      await p({ status: 'confirmado', numero: 291, criadoEm: '2026-11-20T02:30:00Z' });
      await p({ unidade: U2, status: 'confirmado', numero: 292, criadoEm: em('23:00') });
      await pedido((await empresa('teste acerto · relatório de fora')).t, { status: 'confirmado', numero: 293, criadoEm: em('23:00') });
      await p({ tipo: 'retirada', status: 'confirmado', numero: 294, criadoEm: em('23:00') });
      await p({ status: 'novo', aceito: false, statusPagamento: 'aguardando', forma: 'pix', numero: 295, criadoEm: em('23:00') });
      // O pago entregue finaliza sozinho (AE-14): a rotina conclui o #286 e a auditoria o marca.
      expect((await delivery.finalizarPagosEntregues({ soEmpresas: [T] })).finalizados).toEqual([r.r3]);
    });

    it('o dia: os pedidos de entrega da loja, do mais novo ao mais antigo, com as contagens e a soma por forma sem os cancelados', async () => {
      const x = await acerto.relatorioPedidos(T, U, consulta(), true);
      expect(x.verFinanceiro).toBe(true);
      expect(ids(x)).toEqual([r.r6, r.r11, r.r5, r.r4, r.r3, r.r2, r.r1]);
      expect(x.total).toBe(7);
      expect(x.contagem).toEqual({ todos: 7, na_loja: 1, em_rota: 1, entregue: 1, finalizado: 3, cancelado: 1 });
      expect(x.soma).toEqual({
        formas: [
          { grupo: 'dinheiro', rotulo: 'Dinheiro', pedidos: 4, valor: 115 },
          { grupo: 'credito', rotulo: 'Crédito', pedidos: 1, valor: 58.5 },
          { grupo: 'pix', rotulo: 'Pix na maquininha', pedidos: 1, valor: 15 },
          { grupo: 'online', rotulo: 'Pago online', pedidos: 2, valor: 100 },
        ],
        total: { pedidos: 6, valor: 288.5 },
      });
      const linha = (id: string) => x.pedidos.find((p) => p.pedidoId === id);
      expect(linha(r.r3)).toMatchObject({ situacao: 'finalizado', finalizouSozinho: true, recebidoEm: null, semEntregador: true });
      expect(linha(r.r11)).toMatchObject({ finalizouSozinho: false, recebidoEm: '2026-11-20T23:59:00.000Z', entregadorNome: 'Jonas' });
      expect(linha(r.r5)).toMatchObject({ entregaDoCanal: 'iFood', semEntregador: false });
      expect(linha(r.r1)?.partes).toEqual([{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 55, trocoPara: 100, bandeira: null }]);
      // O código de entrega do cliente nunca vem (V169).
      expect(x.pedidos.some((p) => 'codigoEntrega' in p)).toBe(false);
      expect(x.entregadores.map((e) => e.nome)).toEqual(['Carlos', 'Jonas']);
    });

    it('a venda cancelada de um pedido já concluído conta como cancelado e sai da soma (02/01/2027)', async () => {
      const dia = '2026-10-05';
      const ids: string[] = [];
      for (const [i, situacao] of (['cancelada', 'fechada'] as const).entries()) {
        const { id } = await pedido(T, { unidade: U, status: 'concluido', pago: true, forma: 'pix', total: 30, numero: 900 + i, criadoEm: `${dia}T22:0${i}:00Z` });
        const [c] = await q(
          `insert into comanda (tenant_id, unidade_id, status, total, cancelada_em, motivo_cancelamento)
           values ($1,$2,$3,30, case when $3 = 'cancelada' then now() end, case when $3 = 'cancelada' then 'Veio errado' end) returning id::text as id`,
          [T, U, situacao],
        );
        await q(`update pedido_externo set comanda_id = $2 where id = $1`, [id, c.id]);
        ids.push(id);
      }
      const x = await acerto.relatorioPedidos(T, U, consulta({ dia }), true);
      expect(x.pedidos.map((p) => [p.pedidoId, p.situacao, p.motivoCancelamento])).toEqual([
        [ids[1], 'finalizado', null],
        [ids[0], 'cancelado', 'Veio errado'],
      ]);
      expect(x.contagem).toMatchObject({ todos: 2, finalizado: 1, cancelado: 1 });
      expect(x.soma.total).toEqual({ pedidos: 1, valor: 30 });
    });

    it('os filtros valem para o dia inteiro, antes da página; com um entregador, o que ele tem em aberto com a loja', async () => {
      const doCarlos = await acerto.relatorioPedidos(T, U, consulta({ entregador: CARLOS }), true);
      expect(ids(doCarlos)).toEqual([r.r4, r.r1]);
      expect(doCarlos.soma.total).toEqual({ pedidos: 1, valor: 55 });
      expect(doCarlos.emAberto).toEqual({ comandas: 1, apresentar: 100 });
      expect(ids(await acerto.relatorioPedidos(T, U, consulta({ entregador: 'sem' })))).toEqual([r.r3]);
      expect(ids(await acerto.relatorioPedidos(T, U, consulta({ entregador: 'canal' })))).toEqual([r.r5]);
      expect(ids(await acerto.relatorioPedidos(T, U, consulta({ entregador: JONAS })))).toEqual([r.r11, r.r2]);

      const noCredito = await acerto.relatorioPedidos(T, U, consulta({ forma: 'credito' }), true);
      expect(ids(noCredito)).toEqual([r.r2]);
      expect(noCredito.soma.total).toEqual({ pedidos: 1, valor: 58.5 });
      const noDinheiro = await acerto.relatorioPedidos(T, U, consulta({ forma: 'dinheiro' }), true);
      expect(noDinheiro.contagem.todos).toBe(5);
      expect(noDinheiro.soma.total).toEqual({ pedidos: 4, valor: 115 });

      expect(ids(await acerto.relatorioPedidos(T, U, consulta({ busca: '284' })))).toEqual([r.r1]);
      expect(ids(await acerto.relatorioPedidos(T, U, consulta({ busca: 'JARDIM' })))).toEqual([r.r2]);

      const finalizados = await acerto.relatorioPedidos(T, U, consulta({ situacao: 'finalizado' }));
      expect(ids(finalizados)).toEqual([r.r11, r.r5, r.r3]);
      expect(finalizados.contagem).toEqual({ todos: 7, na_loja: 1, em_rota: 1, entregue: 1, finalizado: 3, cancelado: 1 });

      const pagina = await acerto.relatorioPedidos(T, U, consulta({ limite: 2 }));
      expect(pagina.pedidos).toHaveLength(2);
      expect(pagina.total).toBe(7);
    });

    it('o turno do caixa de entregas: as horas dele; o turno de outra loja não abre aqui; a lista impressa leva o filtro', async () => {
      const doTurno = await acerto.relatorioPedidos(T, U, consulta({ periodo: 'turno', dia: null, turnoId: TURNO }));
      expect(ids(doTurno)).toEqual([r.r11, r.r5, r.r4, r.r3, r.r2, r.r1]);
      expect(doTurno.periodo).toMatchObject({ tipo: 'turno', dia: D });
      // Sem escolher, o último turno da loja.
      expect(ids(await acerto.relatorioPedidos(T, U, consulta({ periodo: 'turno', dia: null })))).toEqual(ids(doTurno));
      const e = await erroDe(acerto.relatorioPedidos(T, U, consulta({ periodo: 'turno', dia: null, turnoId: TURNO2 })));
      expect(e).toBeInstanceOf(NotFoundException);

      impressos.length = 0;
      await acerto.imprimirLista(T, U, null, { colaboradorId: null, nivel: 'gerente' }, consulta({ forma: 'credito' }), true);
      expect(impressos[0].documento).toBe('caixa_delivery');
      expect(impressos[0].linhas).toEqual(expect.arrayContaining(['Forma: Crédito', linhaComValor('TOTAL 1 pedido', '58,50')]));
    });

    // A loja do relatório é ESTRITA (V48 — a régua dos relatórios de pedido, ERR-1606): o pedido da outra loja nunca entra, e o
    // pedido SEM loja só entra no total (o presidente com "todas") — se entrasse em toda loja, as lojas somadas passariam do total.
    it('a loja é estrita: o pedido sem loja e o da outra loja só entram com "todas"', async () => {
      const semLoja = (await pedido(T, { unidade: null, status: 'confirmado', total: 30, numero: 296, criadoEm: em('23:05') })).id;
      try {
        const daLoja = await acerto.relatorioPedidos(T, U, consulta(), true);
        expect(ids(daLoja)).not.toContain(semLoja);
        expect(daLoja.total).toBe(7);
        const todas = await acerto.relatorioPedidos(T, null, consulta(), true);
        expect(ids(todas)).toEqual(expect.arrayContaining([semLoja, r.r1, r.r6]));
        // A loja A (7) + a outra loja (o #292) + o sem loja = o total.
        expect(todas.total).toBe(9);
      } finally {
        // Fora dos casos seguintes (as contagens deles são as do dia sem ele): o relatório não lê o excluído.
        await q(`update pedido_externo set deleted_at = now() where id = $1`, [semLoja]);
      }
    });

    // V48 c (a régua do relatório de entregas, ERR-1616): a rota abre para quem tem "Delivery" — a execução também —, e a soma do
    // turno em dinheiro é a conta que a contagem cega do caixa de entregas guarda. Sem "Ver valores em R$", nenhum valor em R$ na
    // resposta nem na lista impressa; as formas, as situações e as quantidades seguem. A chamada passa pela ROTA de verdade: os
    // argumentos saem dos decoradores do Nest (`@CurrentUser()`, `@UnidadeAtual()`, `@Query()`, `@Body()`).
    describe('"Ver valores em R$" pela rota (V48 c)', () => {
      /** Chama o método da rota como o Nest chama: cada argumento pelo seu decorador. */
      function pelaRota(metodo: 'relatorioPedidos' | 'imprimirLista', req: any) {
        const rota: any = new DeliveryAcertoController(delivery, acerto);
        const meta: Record<string, any> = Reflect.getMetadata(ROUTE_ARGS_METADATA, DeliveryAcertoController, metodo) ?? {};
        const ctx: any = { switchToHttp: () => ({ getRequest: () => req }) };
        const args: any[] = [];
        for (const [chave, m] of Object.entries(meta)) {
          if (m.factory) args[m.index] = m.factory(m.data, ctx);
          else if (chave.startsWith(`${RouteParamtypes.QUERY}:`)) args[m.index] = m.data ? req.query?.[m.data] : req.query;
          else if (chave.startsWith(`${RouteParamtypes.BODY}:`)) args[m.index] = m.data ? req.body?.[m.data] : req.body;
          else throw new Error(`argumento da rota sem tratamento no teste: ${chave}`);
        }
        return rota[metodo](...args);
      }
      /** A consulta como a tela manda (texto, como chega pela URL). */
      const QUERY = { periodo: 'dia', dia: D };
      const req = (user: any, loja?: string) => ({ user, headers: loja ? { 'x-unidade-id': loja } : {}, query: QUERY, body: QUERY });
      /** Toda folha numérica da resposta, com o caminho (sem os índices das listas). */
      const folhas = (x: any, caminho = '', saida: string[] = []): string[] => {
        if (Array.isArray(x)) x.forEach((y) => folhas(y, caminho, saida));
        else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) folhas(v, caminho ? `${caminho}.${k}` : k, saida);
        else if (typeof x === 'number') saida.push(caminho);
        return saida;
      };
      // As folhas numéricas que não são dinheiro: as contagens, o total de pedidos, o número do pedido e o do turno.
      const QUANTIDADES = [
        'contagem.todos',
        'contagem.na_loja',
        'contagem.em_rota',
        'contagem.entregue',
        'contagem.finalizado',
        'contagem.cancelado',
        'total',
        'soma.formas.pedidos',
        'soma.total.pedidos',
        'pedidos.numero',
        'turnos.numero',
        'emAberto.comandas',
      ];
      const execucaoDaLoja = () => ({ tenantId: T, colaboradorId: 'e', categoria: 'execucao', unidadeId: U, permissoes: { delivery: true } });

      it('a rota abre para a execução com só "Delivery" (as guardas de verdade)', () => {
        const reflector = new Reflector();
        const ctx: any = {
          getHandler: () => DeliveryAcertoController.prototype.relatorioPedidos,
          getClass: () => DeliveryAcertoController,
          switchToHttp: () => ({ getRequest: () => ({ user: execucaoDaLoja() }) }),
        };
        expect(new PermissoesGuard(reflector).canActivate(ctx)).toBe(true);
      });

      it('sem a permissão: nenhum valor em R$ na resposta; com ela, os mesmos valores do serviço', async () => {
        const semValores = [
          execucaoDaLoja(),
          { tenantId: T, colaboradorId: 's', categoria: 'supervisao', unidadeId: U, permissoes: { delivery: true, ver_financeiro: false } },
          { tenantId: T, colaboradorId: 'g', categoria: 'gerente', unidadeId: U, permissoes: { delivery: true } },
        ];
        for (const user of semValores) {
          const x = await pelaRota('relatorioPedidos', { ...req(user), query: { ...QUERY, entregador: CARLOS } });
          expect([...new Set(folhas(x))].filter((c) => !QUANTIDADES.includes(c))).toEqual([]);
          expect(x.verFinanceiro).toBe(false);
          expect(x.soma).toEqual({ formas: [{ grupo: 'dinheiro', rotulo: 'Dinheiro', pedidos: 1, valor: null }], total: { pedidos: 1, valor: null } });
          expect(x.emAberto).toEqual({ comandas: 1, apresentar: null });
          // As formas e as situações seguem: o filtro e o "Dividido" funcionam sem os valores.
          expect(x.pedidos.find((p: any) => p.pedidoId === r.r1)).toMatchObject({
            situacao: 'em_rota',
            total: null,
            partes: [{ grupo: 'dinheiro', valor: null, trocoPara: null }],
          });
        }
        // O dia inteiro sem a permissão: as mesmas contagens de quem vê os valores.
        const semDia = await pelaRota('relatorioPedidos', req(execucaoDaLoja()));
        expect(semDia.contagem).toEqual({ todos: 7, na_loja: 1, em_rota: 1, entregue: 1, finalizado: 3, cancelado: 1 });
        expect(semDia.soma.total).toEqual({ pedidos: 6, valor: null });

        // Com "Ver valores em R$" (o gerente da loja; o presidente com a loja no seletor): os valores, os mesmos do serviço.
        const comValores = [
          req({ tenantId: T, colaboradorId: 'g', categoria: 'gerente', unidadeId: U, permissoes: { delivery: true, ver_financeiro: true } }),
          req({ tenantId: T, colaboradorId: 'p', categoria: 'presidente', unidadeId: null, permissoes: { ver_financeiro: true } }, U),
        ];
        for (const pedidoDaRota of comValores) {
          const x = await pelaRota('relatorioPedidos', pedidoDaRota);
          expect(x.verFinanceiro).toBe(true);
          expect(x.soma.total).toEqual({ pedidos: 6, valor: 288.5 });
          expect(x.pedidos.find((p: any) => p.pedidoId === r.r1)?.partes).toEqual([
            { grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 55, trocoPara: 100, bandeira: null },
          ]);
        }
      });

      it('a lista impressa pela rota: sem a permissão, nenhum valor; com ela, a soma em R$', async () => {
        impressos.length = 0;
        await pelaRota('imprimirLista', req(execucaoDaLoja()));
        const sem = impressos[0].linhas as string[];
        expect(sem).toContain('Sem os valores em R$.');
        expect(sem).toContain('TOTAL 6 pedidos');
        expect(sem.join('\n')).not.toMatch(/\d+,\d{2}/);

        impressos.length = 0;
        await pelaRota(
          'imprimirLista',
          req({ tenantId: T, colaboradorId: 'g', categoria: 'gerente', unidadeId: U, permissoes: { delivery: true, ver_financeiro: true } }),
        );
        const com = impressos[0].linhas as string[];
        expect(com).not.toContain('Sem os valores em R$.');
        expect(com).toContain(linhaComValor('TOTAL 6 pedidos', '288,50'));
      });
    });
  });

  // ── O cartão "A acertar com a loja" no app do entregador (AE-12) ────────────────────────────────────────────────────────

  // A rota do app lê as comandas do entregador do TOKEN pela MESMA conta da gaveta (o número é o da tela) e devolve só o que é dele
  // (V169): a empresa inteira, a soma de cada loja quando a empresa tem mais de uma, o aviso do teto e, sem nada em aberto, o último
  // acerto (a auditoria do "Receber do entregador", até 30 dias).
  describe('o cartão "A acertar com a loja" no app do entregador (AE-12)', () => {
    let T: string;
    let U1: string;
    let U2: string;
    let ana: QuemConclui;

    beforeAll(async () => {
      ({
        t: T,
        lojas: [U1, U2],
      } = await empresa('teste acerto · app', 2));
      await q(`insert into caixa_sessao (tenant_id, unidade_id, status, origem) values ($1,$2,'aberta','delivery')`, [T, U1]);
      ana = { colaboradorId: await pessoa(T, 'execucao', 'Ana atendente'), nivel: 'execucao' };
    });

    /** Um lote do "Receber do entregador" gravado direto na auditoria, há o tempo pedido (a janela dos 30 dias). */
    const loteNaAuditoria = (ent: string, ha: string, soma: { comandas: number; apresentar: number }) =>
      q(
        `insert into audit_log (tenant_id, unidade_id, tipo, acao, entidade_tipo, entidade_id, detalhe, created_at)
         values ($1,$2,'delivery','recebeu_do_entregador','colaborador',$3,$4::jsonb, now() - $5::interval)`,
        [T, U1, ent, JSON.stringify({ lote: randomUUID(), soma: { ...soma, vendas: soma.apresentar, troco: 0 } }), ha],
      );
    /** Todo valor da resposta (texto e número), para conferir o que NÃO pode sair. */
    const valores = (x: any, saida: string[] = []): string[] => {
      if (Array.isArray(x)) x.forEach((y) => valores(y, saida));
      else if (x && typeof x === 'object') Object.values(x).forEach((y) => valores(y, saida));
      else if (x != null) saida.push(String(x));
      return saida;
    };

    it('a mesma conta da gaveta, só com o que é dele: nada de outro entregador, do "sem entregador", do cliente nem do código', async () => {
      const carlos = { id: await entregador(T, 'Carlos'), nome: 'Carlos' };
      const jonas = { id: await entregador(T, 'Jonas'), nome: 'Jonas' };
      const din = await pedido(T, { unidade: U1, status: 'entregue', total: 55, trocoPara: 100, entregador: carlos, bairro: 'Centro' });
      const div = await pedido(T, { unidade: U1, status: 'entregue', total: 88.5, pagamentos: DIVIDIDO, entregador: carlos });
      const rota = await pedido(T, { unidade: U1, status: 'despachado', total: 40, codigo: '4821', entregador: carlos });
      const doJonas = await pedido(T, { unidade: U1, status: 'entregue', total: 30, entregador: jonas });
      const semEntregador = await pedido(T, { unidade: U1, status: 'entregue', total: 25 });
      const pagoOnline = await pedido(T, { unidade: U1, status: 'entregue', total: 70, pago: true, entregador: carlos });

      const app = await acerto.doAppDoEntregador(T, carlos.id);
      // O número é o da tela: a mesma soma da gaveta do acerto.
      expect(app.soma).toEqual((await acerto.doEntregador(T, U1, carlos.id)).soma);
      expect(app.soma.total).toEqual({ comandas: 3, vendas: 183.5, troco: 65, apresentar: 248.5 });
      expect(app.soma.formas.map((f) => [f.grupo, f.comandas, f.troco, f.apresentar])).toEqual([
        ['dinheiro', 3, 65, 190],
        ['credito', 1, 0, 58.5],
      ]);
      expect(new Set(app.comandas.map((c) => c.pedidoId))).toEqual(new Set([din.id, div.id, rota.id]));
      // "R$ 55 com troco para R$ 100" = R$ 100 em notas.
      expect(app.comandas.find((c) => c.pedidoId === din.id)).toEqual(
        expect.objectContaining({
          status: 'entregue',
          lojaId: U1,
          apresentar: 100,
          aConferir: null,
          partes: [{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 55, troco: 45, trocoPara: 100, apresentar: 100 }],
        }),
      );
      expect(app.comandas.find((c) => c.pedidoId === rota.id)?.status).toBe('despachado');

      // Só o que é dele: o pedido do Jonas, o que saiu sem entregador e o pago online ficam de fora; nada do cliente nem o código.
      const tudo = JSON.stringify(app);
      for (const fora of [doJonas.id, semEntregador.id, pagoOnline.id]) expect(tudo).not.toContain(fora);
      for (const fora of ['Jonas', 'Cliente de teste', 'Centro', '4821']) expect(valores(app)).not.toContain(fora);
      expect(Object.keys(app).sort()).toEqual(['comandas', 'incompleto', 'lojas', 'soma', 'ultimoAcerto']);
      expect(Object.keys(app.comandas[0]).sort()).toEqual([
        'aConferir',
        'apresentar',
        'canal',
        'displayId',
        'lojaId',
        'numero',
        'partes',
        'pedidoId',
        'status',
      ]);
      // A empresa tem duas lojas: a soma de cada uma (aqui, só a Loja 1). Com comandas em aberto, o último acerto não é lido.
      expect(app.lojas).toEqual([{ id: U1, nome: 'Loja 1', comandas: 3, apresentar: 248.5 }]);
      expect(app).toMatchObject({ ultimoAcerto: null, incompleto: false });
    });

    it('a empresa inteira: com mais de uma loja, a soma de cada uma — a da gaveta dela, fora os pedidos sem loja (que toda gaveta conta)', async () => {
      const bruno = { id: await entregador(T, 'Bruno'), nome: 'Bruno' };
      const l1 = await pedido(T, { unidade: U1, status: 'entregue', total: 30, entregador: bruno });
      const l2 = await pedido(T, { unidade: U2, status: 'despachado', total: 20, entregador: bruno });
      const sem = await pedido(T, { unidade: null, status: 'entregue', total: 10, entregador: bruno });

      const app = await acerto.doAppDoEntregador(T, bruno.id);
      expect(app.soma.total).toMatchObject({ comandas: 3, apresentar: 60 });
      expect(app.lojas).toEqual([
        { id: U1, nome: 'Loja 1', comandas: 1, apresentar: 30 },
        { id: U2, nome: 'Loja 2', comandas: 1, apresentar: 20 },
        { id: null, nome: null, comandas: 1, apresentar: 10 },
      ]);
      expect(Object.fromEntries(app.comandas.map((c) => [c.pedidoId, c.lojaId]))).toEqual({ [l1.id]: U1, [l2.id]: U2, [sem.id]: null });
      // A gaveta de cada loja conta a dela e as sem loja (V4): por isso as sem loja vêm à parte no app.
      expect((await acerto.doEntregador(T, U1, bruno.id)).soma.total.apresentar).toBe(40);
      expect((await acerto.doEntregador(T, U2, bruno.id)).soma.total.apresentar).toBe(30);

      // A empresa de uma loja só: o cartão não separa — o total já é o da gaveta dela (com as sem loja).
      const {
        t: T1,
        lojas: [V],
      } = await empresa('teste acerto · app de uma loja');
      const davi = { id: await entregador(T1, 'Davi'), nome: 'Davi' };
      await pedido(T1, { unidade: V, status: 'entregue', total: 30, entregador: davi });
      await pedido(T1, { unidade: null, status: 'entregue', total: 10, entregador: davi });
      const umaLoja = await acerto.doAppDoEntregador(T1, davi.id);
      expect(umaLoja.lojas).toEqual([]);
      expect(umaLoja.soma).toEqual((await acerto.doEntregador(T1, V, davi.id)).soma);
      expect(umaLoja.soma.total.apresentar).toBe(40);
    });

    it('nada em aberto: o último acerto DELE (a hora, as comandas e o total do lote), só dos últimos 30 dias', async () => {
      const dani = { id: await entregador(T, 'Dani'), nome: 'Dani' };
      const p = await pedido(T, { unidade: U1, status: 'entregue', total: 35, entregador: dani });
      expect(await acerto.doAppDoEntregador(T, dani.id)).toMatchObject({ comandas: [expect.objectContaining({ pedidoId: p.id })], ultimoAcerto: null });

      const gaveta = await acerto.doEntregador(T, U1, dani.id);
      const r = await acerto.receber(T, ana, U1, {
        entregadorId: dani.id,
        comandas: gaveta.comandas.map((c) => ({ pedidoId: c.pedidoId, versao: c.versao, codigo: null })),
        senha: null,
      });
      expect(r.recebidas).toBe(1);
      // O lote de outro entregador, gravado depois, não entra no cartão dela.
      await loteNaAuditoria(await entregador(T, 'Elias'), '0 seconds', { comandas: 9, apresentar: 999 });
      const [{ em }] = await q(`select created_at as em from audit_log where tenant_id = $1 and acao = 'recebeu_do_entregador' and detalhe->>'lote' = $2`, [
        T,
        r.lote,
      ]);

      const depois = await acerto.doAppDoEntregador(T, dani.id);
      expect(depois).toMatchObject({ comandas: [], lojas: [], incompleto: false });
      expect(depois.soma.total).toEqual({ comandas: 0, vendas: 0, troco: 0, apresentar: 0 });
      expect(depois.ultimoAcerto).toEqual({ em: new Date(em).toISOString(), comandas: 1, apresentar: 35 });

      // A janela: o lote de 29 dias aparece; o de 31, não; quem nunca acertou não tem último acerto.
      const fabio = await entregador(T, 'Fabio');
      await loteNaAuditoria(fabio, '29 days', { comandas: 2, apresentar: 80 });
      expect((await acerto.doAppDoEntregador(T, fabio)).ultimoAcerto).toMatchObject({ comandas: 2, apresentar: 80 });
      const gil = await entregador(T, 'Gil');
      await loteNaAuditoria(gil, '31 days', { comandas: 2, apresentar: 80 });
      expect((await acerto.doAppDoEntregador(T, gil)).ultimoAcerto).toBeNull();
      expect((await acerto.doAppDoEntregador(T, await entregador(T, 'Hugo'))).ultimoAcerto).toBeNull();
    });

    it('mais de 1.000 comandas em aberto: o cartão recebe o aviso (incompleto), nunca a soma cortada como se fosse a inteira', async () => {
      const ivo = await entregador(T, 'Ivo');
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, pago, status_pagamento, confirmado_em, total,
                                     forma_pagamento, entregador_id, entregador_nome, numero, despachado_em, entregue_em, itens)
         select $1, $2, 'cardapio', gen_random_uuid()::text, 'entrega', 'entregue', false, 'na_entrega', now(), 10,
                'dinheiro', $3, 'Ivo', 20000 + g, now(), now(), '[]'::jsonb
           from generate_series(1, 1001) g`,
        [T, U1, ivo],
      );
      const app = await acerto.doAppDoEntregador(T, ivo);
      expect(app.incompleto).toBe(true);
      expect(app.comandas).toHaveLength(1000);
      expect(app.ultimoAcerto).toBeNull();
    });

    it('a rota do app: o entregador é o do token — um id na URL, na consulta ou no corpo não muda nada; quem não é entregador, 403', async () => {
      const servico = new EntregadorService(db, delivery, {} as any, auditoria, undefined, undefined, undefined, acerto);
      const rota = new EntregadorController(servico, {} as any, {} as any);
      // O único argumento da rota é o usuário do token (`@CurrentUser()`): nenhum `@Param`, `@Query` nem `@Body`.
      const meta: Record<string, any> = Reflect.getMetadata(ROUTE_ARGS_METADATA, EntregadorController, 'aAcertarComALoja') ?? {};
      expect(Object.values(meta)).toHaveLength(1);
      const [arg] = Object.values(meta);
      expect(typeof arg.factory).toBe('function');
      const pelaRota = (req: any) => rota.aAcertarComALoja(arg.factory(arg.data, { switchToHttp: () => ({ getRequest: () => req }) }));

      const kaio = await entregador(T, 'Kaio');
      const outro = await entregador(T, 'Outro');
      await pedido(T, { unidade: U1, status: 'entregue', total: 45, entregador: { id: kaio, nome: 'Kaio' } });
      await pedido(T, { unidade: U1, status: 'entregue', total: 99, entregador: { id: outro, nome: 'Outro' } });
      const token = { tenantId: T, colaboradorId: kaio, categoria: 'execucao', funcaoNome: 'Entregador', unidadeId: null, permissoes: {} };
      const x = await pelaRota({ user: token, params: { id: outro }, query: { entregadorId: outro }, body: { entregadorId: outro } });
      expect(x).toEqual(await acerto.doAppDoEntregador(T, kaio));
      expect(x.soma.total).toMatchObject({ comandas: 1, apresentar: 45 });

      // Quem não é entregador (pela função do token) não lê pelo app; sem o serviço do acerto, "não li" (503), nunca "nada em aberto".
      expect(await erroDe(pelaRota({ user: { ...token, funcaoNome: 'Atendente' } }))).toBeInstanceOf(ForbiddenException);
      const semAcerto = new EntregadorController(new EntregadorService(db, delivery, {} as any), {} as any, {} as any);
      expect(await erroDe(semAcerto.aAcertarComALoja(token as any))).toBeInstanceOf(ServiceUnavailableException);
    });
  });
});
