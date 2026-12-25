import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO, somarDias } from '../../common/data';
import { CODIGO_PRESTADOR_ESCOLHE, msgPrestadorEscolhe } from '../../common/prestador';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EntregadorService } from '../entregador/entregador.service';
import { CODIGO_PEDIDO_EM_ALTERACAO } from '../pedido-trava/pedido-trava';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { DeliveryService } from './delivery.service';
import {
  MOTIVO_CLIENTE_ALTERANDO,
  MOTIVO_LOJA_DESISTIU,
  MOTIVO_NAO_CONFIRMOU,
  MOTIVO_OUTRO_FICOU,
  MOTIVO_PEDIDO_CANCELADO,
  MOTIVO_SAINDO,
  MOTIVO_SAIU_COM_OUTRO,
  MOTIVO_VOLTOU_A_PRODUCAO,
} from './oferta-ao-prestador';
import { OfertaAoPrestadorService } from './oferta-ao-prestador.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO OFERECIDO AO MEI PRESTADOR contra o Postgres real (frente 5 da contratação, CI-10; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Entregadores", passos 1 a 3). As regras puras têm a spec delas; aqui vale o
// caminho inteiro, com os serviços de verdade (o `despachar`, a trava do cliente, a fila e o QR do app, o KDS, a auditoria):
//  · nenhuma porta da loja despacha direto com o MEI (409 `PRESTADOR_ESCOLHE`, sem gravar nada): o "Despachar", o avançar, o de
//    vários, o KDS e a página pública do QR. Passam o aceite dele, o QR lido por ele e a troca de quem levou;
//  · o aceite despacha uma vez só: dois toques juntos, a loja desistindo na mesma hora, o prazo que acaba na espera, o pedido que
//    outro levou, a cozinha marcando "Pronto" no meio — cada cruzamento FORÇADO pela fila de espera do banco (V72);
//  · a vencida nunca aparece aberta, mesmo sem a rotina; recusar não muda nada além da própria oferta;
//  · o servidor da loja pede à nuvem, e "sem conexão" nunca vira "indisponível" nem "sem oferta" (V37).
// As tabelas só da nuvem entram com as guardas de sempre (cada arquivo só se falta). Sem banco (`TEST_PG_URL`), pula.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('oferta-ao-prestador-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
/** O nome das conexões DESTE arquivo: no CI os arquivos dividem o banco, e a fila atrás da trava só conta as daqui (ERR-1946). */
const APP = 'oferta-ao-prestador-pg';

descrever('o pedido oferecido ao MEI prestador (Postgres real)', () => {
  let pool: Pool;
  let db: any;
  let auditoria: AuditoriaService;
  let producao: ProducaoPedidoService;
  let travas: PedidoTravaService;
  let delivery: DeliveryService;
  let ofertas: OfertaAoPrestadorService;
  let app: EntregadorService;
  const antes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
  const empresas: string[] = [];
  /** Os pedidos que saíram ("pedido.despachado" = o aviso ao cliente): um por saída. */
  const saidas: string[] = [];
  /** O que o servidor da loja mandou à nuvem na hora. */
  const enviados: string[][] = [];
  /** As linhas que o teste prende e ainda não soltou. */
  const presas = new Set<PoolClient>();

  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows as any[];
  const existe = async (tabela: string) => (await q(`select to_regclass(current_schema() || '.' || $1) is not null as ok`, [tabela]))[0].ok === true;
  const temColuna = async (tabela: string, coluna: string) =>
    (await q(`select 1 from information_schema.columns where table_schema = current_schema() and table_name = $1 and column_name = $2`, [tabela, coluna])).length > 0;
  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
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
    delete process.env.EDGE_MODE; // a NUVEM (V44)
    pool = new Pool({ connectionString: URL_PG, max: 12, application_name: APP });
    db = drizzle(pool, { schema });
    // A convocação e a conta do dia (a 594 põe colunas nelas), como na `convocacao-pg.spec.ts`.
    if (!(await existe('admissao')))
      for (const arq of [
        '389_vagas_e_candidatos.sql', '397_candidato_distancia.sql', '427_candidato_confirmacao.sql', '430_vaga_abertura.sql',
        '580_pre_entrevista.sql', '581_vaga_clt.sql', '576_colaborador_dados_pessoais.sql', '583_admissao.sql',
      ])
        await aplicar(arq);
    for (const arq of ['584_contrato.sql', '585_esocial.sql']) await aplicar(arq);
    if (!(await existe('secullum_loja_periodo'))) await aplicar('588_ponto_secullum.sql');
    for (const arq of ['589_turno_oferecido.sql', '590_convocacao.sql', '591_conta_do_dia.sql']) await aplicar(arq);
    // O app do entregador: o pagamento, o raio, as saídas e o aviso da portaria (a fila e o QR leem a configuração).
    if (!(await existe('entregador_perfil_pagamento')))
      for (const arq of ['202_entregador_pagamento.sql', '205_entregador_perfil_pagamento.sql', '207_entregador_fechamento_periodo.sql']) await aplicar(arq);
    if (!(await temColuna('entregador_config', 'raio_chegada_m'))) await aplicar('203_entregador_raio_chegada.sql');
    if (!(await existe('entregador_saida'))) await aplicar('210_entregador_saida_rastreio.sql');
    if (!(await temColuna('entregador_config', 'aviso_portaria_min'))) await aplicar('527_aviso_portaria.sql');
    await aplicar('594_entregador_motofrete.sql');
    await aplicar('600_vale_transporte_calculo.sql'); // o vale do turno e o % da loja na leitura da conta (mig 600)
    // Tabela só-nuvem ausente no banco do CI (montado como servidor local).
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e; // a corrida do `create table if not exists` (ERR-128)
    });

    const emissor = { emit: (nome: string, e: any) => (nome === 'pedido.despachado' && saidas.push(String(e.pedidoId)), true) } as any;
    auditoria = new AuditoriaService(db);
    producao = new ProducaoPedidoService(db, auditoria, emissor);
    travas = new PedidoTravaService(db, undefined, emissor);
    // Os opcionais do construtor na ordem: cardapioWeb, ifood, food99, anotaai, gogemAviso, auditoria, whatsappOficial, whatsappQr,
    // chegada e a trava do pedido.
    delivery = new (DeliveryService as any)(
      db, { baixarEstoqueExterno: async () => undefined }, producao, {}, {}, emissor, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, auditoria, undefined, undefined, undefined, travas,
    );
    for (const aviso of ['dispararWebhook', 'statusBackCwEmOrdem', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      (delivery as any)[aviso] = async () => undefined;
    delivery.onModuleInit();
    const flash = { enviarAgora: async (_tabela: string, ids: string[]) => (enviados.push(ids), true) } as any;
    ofertas = new OfertaAoPrestadorService(db, delivery, flash, travas, auditoria);
    ofertas.onModuleInit();
    app = new (EntregadorService as any)(db, delivery, { enviarEventoWebhook: async () => undefined }, auditoria, undefined, undefined, travas, undefined, ofertas);
  });

  afterEach(async () => {
    // A conferência que reprova com a linha presa não segura a trava: ela derrubaria os outros arquivos do CI (ERR-1946).
    for (const c of presas) {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    presas.clear();
    delete process.env.EDGE_MODE;
    delete process.env.CLOUD_API;
    delete process.env.SYNC_TOKEN;
    (ofertas as any).transporteDaNuvem = undefined;
    (ofertas as any).situacoes.clear();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (!pool) return;
    if (empresas.length) {
      for (const tabela of [
        'audit_log', 'pedido_trava', 'entregador_oferta', 'entregador_documento', 'entregador_substituto', 'entregador_cadastro', 'entregador_fila',
        'entregador_saida', 'entregador_config', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'comanda', 'equipamento', 'cardapio_config',
        'colaborador', 'funcao', 'unidade',
      ])
        await pool.query(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  // ── O banco de cada teste ───────────────────────────────────────────────────────────────────────────────────────────────

  interface Loja {
    t: string;
    loja: string;
    outraLoja: string;
    /** O MEI, disponível. */
    elias: any;
    /** O MEI que ainda não ligou o "Disponível". */
    igor: any;
    /** O entregador com vínculo (a fila de sempre). */
    carlos: any;
    /** Quem despacha pelo Painel. */
    gerente: any;
  }
  /** Uma empresa com duas lojas, dois MEI, um CLT e quem despacha. Cada teste tem a sua. */
  async function montar(): Promise<Loja> {
    const [{ id: t }] = await q(`insert into empresa (nome) values ('teste da oferta ao MEI') returning id::text as id`);
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id::text as id`, [t]))[0].id as string;
    const outraLoja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Praia') returning id::text as id`, [t]))[0].id as string;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico) values ($1, null, $2, true, 'Burger da Praça')`, [t, `of-${randomUUID()}`]);
    const funcao = async (nome: string) => (await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, 'execucao') returning id::text as id`, [t, nome]))[0].id;
    const moto = await funcao('Entregador');
    const pessoa = async (nome: string, vinculo: string, funcaoId: string | null, categoria = 'execucao') => ({
      tenantId: t,
      colaboradorId: (
        await q(`insert into colaborador (tenant_id, unidade_id, nome, status, vinculo, funcao_id, telefone) values ($1,$2,$3,'ativo',$4,$5,'(21) 99999-0000') returning id::text as id`, [
          t, loja, nome, vinculo, funcaoId,
        ])
      )[0].id as string,
      nome,
      funcaoNome: funcaoId === moto ? 'Entregador' : 'Gerente',
      categoria,
      permissoes: {},
    });
    const elias = await pessoa('Elias Costa', 'mei', moto);
    const igor = await pessoa('Igor Campos', 'mei', moto);
    const carlos = await pessoa('Carlos Dias', 'clt', moto);
    const gerente = await pessoa('Paula Nunes', 'clt', await funcao('Gerente'), 'gerente');
    await ofertas.ficarDisponivel(elias as any, true);
    return { t, loja, outraLoja, elias, igor, carlos, gerente };
  }

  let numeros = 300;
  /** O pedido de entrega do cardápio, pronto, a receber em dinheiro. */
  async function pedido(l: Loja, o: { status?: string; tipo?: string; loja?: string | null; comanda?: string } = {}): Promise<string> {
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, pago, status_pagamento, confirmado_em, total, forma_pagamento,
                                   numero, endereco_bairro, cliente_nome, comanda_id, itens)
       values ($1,$2,'cardapio',$3,$4,$5,false,'na_entrega',now(),40,'dinheiro',$6,'Jardim','Cliente de teste',$7,'[]'::jsonb) returning id::text as id`,
      [l.t, o.loja === undefined ? l.loja : o.loja, randomUUID(), o.tipo ?? 'entrega', o.status ?? 'pronto', numeros++, o.comanda ?? null],
    );
    return id as string;
  }
  const oPedido = async (id: string) =>
    (await q(`select status, entregador_id::text as com, entregador_nome as nome, despachado_em is not null as saiu from pedido_externo where id = $1`, [id]))[0];
  const aLinha = async (id: string) => (await q(`select * from entregador_oferta where id = $1`, [id]))[0];
  const oferecer = async (l: Loja, pedidoId: string, quem = l.elias) =>
    (await ofertas.oferecer(l.gerente, l.loja, { pedidoId, colaboradorId: quem.colaboradorId })).oferta;
  const aDaLoja = async (l: Loja, pedidoId: string) => (await ofertas.listar(l.t, l.loja, [pedidoId])).ofertas[0];
  const responder = (quem: any, id: string, aceita: boolean, substitutoId: string | null = null) => ofertas.responder(quem, id, { aceita, substitutoId });
  const trilha = async (l: Loja, acao: string) => q(`select entidade_id::text as pedido, detalhe from audit_log where tenant_id = $1 and acao = $2 order by seq`, [l.t, acao]);
  const recusa = async (p: Promise<unknown>): Promise<{ status: number; code: string | null; message: string }> => {
    try {
      await p;
    } catch (e: any) {
      if (typeof e?.getStatus !== 'function') throw e;
      const c = e.getResponse();
      return { status: e.getStatus(), code: c?.code ?? null, message: String(c?.message ?? e.message) };
    }
    throw new Error('não recusou');
  };
  const mexe = (id: string, sql: string) => q(`update entregador_oferta set ${sql} where id = $1`, [id]);

  // ── O cruzamento forçado: a linha presa pelo teste, e cada um na fila atrás dela ──
  // Só as conexões deste arquivo (V72): a migration que outro arquivo aplica no mesmo banco também espera atrás desta trava.
  async function preso(sqlDaLinha: string, id: string): Promise<{ c: PoolClient; fila: (n: number) => Promise<void>; soltar: () => Promise<void> }> {
    const c = await pool.connect();
    presas.add(c);
    await c.query('begin');
    await c.query(sqlDaLinha, [id]);
    const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
    const fila = async (n: number) => {
      for (let i = 0; i < 600; i++) {
        const [{ quantas }] = await q(
          `with recursive presas(p) as (
             select a.pid from pg_stat_activity a where a.application_name = $2 and $1 = any(pg_blocking_pids(a.pid))
             union
             select a.pid from pg_stat_activity a join presas on presas.p = any(pg_blocking_pids(a.pid)) where a.application_name = $2)
           select count(*)::int as quantas from presas`,
          [pid, APP],
        );
        if (quantas >= n) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`não juntou ${n} sessão(ões) na espera`);
    };
    const soltar = async () => {
      if (!presas.delete(c)) return;
      await c.query('commit');
      c.release();
    };
    return { c, fila, soltar };
  }
  const aOfertaPresa = (id: string) => preso(`select 1 from entregador_oferta where id = $1 for update`, id);
  const oPedidoPreso = (id: string) => preso(`select 1 from pedido_externo where id = $1 for update`, id);

  // ── Oferecer, aceitar, recusar ────────────────────────────────────────────────────────────────────────────────────────────

  it('a loja oferece, ele vê no app, aceita, e o pedido sai com ele pelo despacho de sempre', async () => {
    const l = await montar();
    const p = await pedido(l);
    const o = await oferecer(l, p);
    expect(o).toMatchObject({ pedidoId: p, colaboradorId: l.elias.colaboradorId, nome: 'Elias Costa', situacao: 'aberta', respondidaEm: null, motivo: null });
    expect(new Date(o.venceEm).getTime() - new Date(o.oferecidaEm).getTime()).toBeGreaterThan(299_000);
    // Oferecer não mexe no pedido: ele ainda não é de ninguém.
    expect(await oPedido(p)).toMatchObject({ status: 'pronto', com: null });

    const tela = await ofertas.doApp(l.elias);
    expect(tela).toMatchObject({ prestador: true, disponivel: true, loja: 'Burger da Praça · Centro', substituto: null });
    expect(tela.ofertas).toHaveLength(1);
    expect(tela.ofertas[0]).toMatchObject({ id: o.id, retirar: 'Burger da Praça · Centro', enderecos: 1, bairro: 'Jardim', situacao: 'aberta' });
    expect(tela.ofertas[0].faltamSegundos).toBeGreaterThan(280);
    expect((await aLinha(o.id)).vista_em).not.toBeNull();
    expect(JSON.stringify(tela)).not.toContain('Cliente de teste');

    const r = await responder(l.elias, o.id, true);
    expect(r.oferta).toMatchObject({ id: o.id, situacao: 'aceita', motivo: null, faltamSegundos: 0 });
    expect(r.oferta.respondidaEm).not.toBeNull();
    expect(await oPedido(p)).toMatchObject({ status: 'despachado', com: l.elias.colaboradorId, nome: 'Elias Costa', saiu: true });
    expect(await aDaLoja(l, p)).toMatchObject({ id: o.id, situacao: 'aceita' });
    expect(saidas.filter((x) => x === p)).toHaveLength(1);
    expect((await trilha(l, 'pedido_oferecido')).map((x) => x.pedido)).toEqual([p]);
    expect((await trilha(l, 'oferta_aceita')).map((x) => x.detalhe.entregador.nome)).toEqual(['Elias Costa']);

    // A resposta que não chegou ao celular: a mesma resposta devolve o que está gravado, sem despachar de novo.
    expect((await responder(l.elias, o.id, true)).oferta.situacao).toBe('aceita');
    expect(saidas.filter((x) => x === p)).toHaveLength(1);
    expect(await trilha(l, 'oferta_aceita')).toHaveLength(1);
    expect(await recusa(responder(l.elias, o.id, false))).toMatchObject({ status: 409, code: 'OFERTA_RESPONDIDA' });
  });

  it('recusar não muda nada além da própria oferta: ele continua disponível e a loja oferece de novo', async () => {
    const l = await montar();
    const p = await pedido(l);
    const o = await oferecer(l, p);
    const antesDele = (await q(`select * from entregador_cadastro where colaborador_id = $1`, [l.elias.colaboradorId]))[0];
    expect((await responder(l.elias, o.id, false)).oferta).toMatchObject({ situacao: 'recusada', motivo: null });
    expect(await oPedido(p)).toMatchObject({ status: 'pronto', com: null });
    expect((await q(`select * from entregador_cadastro where colaborador_id = $1`, [l.elias.colaboradorId]))[0]).toEqual(antesDele);
    expect(await aDaLoja(l, p)).toMatchObject({ situacao: 'recusada' });
    // Nem a auditoria anota a recusa na conta dele: só a oferta guarda.
    expect((await q(`select acao from audit_log where tenant_id = $1 and tipo = 'delivery'`, [l.t])).map((x) => x.acao)).toEqual(['pedido_oferecido']);
    expect((await responder(l.elias, o.id, false)).oferta.situacao).toBe('recusada');
    expect(await recusa(responder(l.elias, o.id, true))).toMatchObject({ status: 409, code: 'OFERTA_RESPONDIDA' });
    const nova = await oferecer(l, p);
    expect(nova.id).not.toBe(o.id);
    expect(await aDaLoja(l, p)).toMatchObject({ id: nova.id, situacao: 'aberta' });
  });

  it('oferecer exige a pessoa certa, disponível, e um pedido que possa sair', async () => {
    const l = await montar();
    const p = await pedido(l);
    const oferta = (colaboradorId: string, pedidoId = p) => recusa(ofertas.oferecer(l.gerente, l.loja, { pedidoId, colaboradorId }));
    expect(await oferta(l.igor.colaboradorId)).toMatchObject({ status: 409, code: 'PRESTADOR_INDISPONIVEL' });
    expect(await oferta(l.carlos.colaboradorId)).toMatchObject({ status: 400, code: 'NAO_E_PRESTADOR' });
    expect(await oferta(l.gerente.colaboradorId)).toMatchObject({ status: 404, code: 'ENTREGADOR_NAO_ENCONTRADO' });
    expect(await oferta(l.elias.colaboradorId, randomUUID())).toMatchObject({ status: 404, code: 'PEDIDO_NAO_ENCONTRADO' });
    expect(await oferta(l.elias.colaboradorId, await pedido(l, { status: 'novo' }))).toMatchObject({ code: 'PEDIDO_NAO_ACEITO' });
    expect(await oferta(l.elias.colaboradorId, await pedido(l, { tipo: 'retirada' }))).toMatchObject({ status: 400, code: 'NAO_E_ENTREGA' });
    expect(await oferta(l.elias.colaboradorId, await pedido(l, { status: 'despachado' }))).toMatchObject({ code: 'PEDIDO_JA_SAIU' });
    // A disponibilidade se apaga sozinha depois de 12 horas.
    await q(`update entregador_cadastro set disponivel_em = now() - interval '12 hours 1 minute' where colaborador_id = $1`, [l.elias.colaboradorId]);
    expect(await oferta(l.elias.colaboradorId)).toMatchObject({ code: 'PRESTADOR_INDISPONIVEL' });
    expect(await q(`select 1 from entregador_oferta where tenant_id = $1`, [l.t])).toEqual([]);
  });

  it('dois "Oferecer" juntos: ao mesmo MEI, uma oferta só; a pessoas diferentes, o segundo é recusado', async () => {
    const l = await montar();
    await ofertas.ficarDisponivel(l.igor, true);
    const p = await pedido(l);
    const trava = await oPedidoPreso(p);
    const primeiro = oferecer(l, p);
    await trava.fila(1);
    const repetido = oferecer(l, p);
    await trava.fila(2);
    const aOutro = recusa(oferecer(l, p, l.igor));
    await trava.fila(3);
    await trava.soltar();
    const o = await primeiro;
    expect((await repetido).id).toBe(o.id);
    expect(await aOutro).toMatchObject({ status: 409, code: 'OFERTA_ABERTA' });
    expect(await q(`select colaborador_id::text as quem from entregador_oferta where pedido_id = $1`, [p])).toEqual([{ quem: l.elias.colaboradorId }]);
    expect(await trilha(l, 'pedido_oferecido')).toHaveLength(1);
  });

  // ── Os cruzamentos do aceite ──────────────────────────────────────────────────────────────────────────────────────────────

  it('dois toques em "Aceitar" ao mesmo tempo: o pedido sai uma vez e os dois recebem "aceita"', async () => {
    const l = await montar();
    const p = await pedido(l);
    const o = await oferecer(l, p);
    const trava = await aOfertaPresa(o.id);
    const dois = [responder(l.elias, o.id, true), responder(l.elias, o.id, true)];
    await trava.fila(2);
    await trava.soltar();
    expect((await Promise.all(dois)).map((r) => r.oferta.situacao)).toEqual(['aceita', 'aceita']);
    expect(await oPedido(p)).toMatchObject({ status: 'despachado', com: l.elias.colaboradorId });
    expect(saidas.filter((x) => x === p)).toHaveLength(1);
    expect(await trilha(l, 'oferta_aceita')).toHaveLength(1);
    expect(await aLinha(o.id)).toMatchObject({ situacao: 'aceita', motivo: null });
  });

  it('a loja desiste e ele aceita na mesma hora: vale quem gravou primeiro, e só um dos dois acontece', async () => {
    const l = await montar();
    // A loja primeiro.
    const p1 = await pedido(l);
    const o1 = await oferecer(l, p1);
    let trava = await aOfertaPresa(o1.id);
    const desistiu = ofertas.cancelar(l.gerente, l.loja, o1.id);
    await trava.fila(1);
    const tarde = recusa(responder(l.elias, o1.id, true));
    await trava.fila(2);
    await trava.soltar();
    expect((await desistiu).oferta).toMatchObject({ situacao: 'cancelada', motivo: MOTIVO_LOJA_DESISTIU });
    expect(await tarde).toEqual({ status: 409, code: 'OFERTA_CANCELADA', message: MOTIVO_LOJA_DESISTIU });
    expect(await oPedido(p1)).toMatchObject({ status: 'pronto', com: null });
    // Ele primeiro.
    const p2 = await pedido(l);
    const o2 = await oferecer(l, p2);
    trava = await aOfertaPresa(o2.id);
    const aceitou = responder(l.elias, o2.id, true);
    await trava.fila(1);
    const desistiuTarde = recusa(ofertas.cancelar(l.gerente, l.loja, o2.id));
    await trava.fila(2);
    await trava.soltar();
    expect((await aceitou).oferta.situacao).toBe('aceita');
    expect(await desistiuTarde).toMatchObject({ status: 409, code: 'OFERTA_JA_ACEITA' });
    expect(await oPedido(p2)).toMatchObject({ status: 'despachado', com: l.elias.colaboradorId });
    // Desistir de novo da que já foi desistida: a mesma resposta, sem outra linha na auditoria.
    expect(await ofertas.cancelar(l.gerente, l.loja, o1.id)).toMatchObject({ jaFeito: true, oferta: { situacao: 'cancelada' } });
    expect(await trilha(l, 'oferta_cancelada')).toHaveLength(1);
  });

  it('depois do prazo não aceita, nem quem chegou no prazo e esperou a vez até ele acabar', async () => {
    const l = await montar();
    const p = await pedido(l);
    const o = await oferecer(l, p);
    await mexe(o.id, `vence_em = clock_timestamp() - interval '1 second'`);
    // Vencida em toda leitura, mesmo com a linha ainda "aberta" no banco (a rotina não passou).
    expect((await aLinha(o.id)).situacao).toBe('aberta');
    expect(await aDaLoja(l, p)).toMatchObject({ situacao: 'vencida' });
    expect((await ofertas.doApp(l.elias)).ofertas).toMatchObject([{ id: o.id, situacao: 'vencida', faltamSegundos: 0 }]);
    expect(await recusa(responder(l.elias, o.id, true))).toMatchObject({ status: 409, code: 'OFERTA_VENCIDA' });
    expect(await recusa(responder(l.elias, o.id, false))).toMatchObject({ status: 409, code: 'OFERTA_VENCIDA' });

    const o2 = await oferecer(l, p);
    expect(o2.id).not.toBe(o.id);
    expect(await aLinha(o.id)).toMatchObject({ situacao: 'vencida' }); // a nova fechou a que já tinha acabado
    await mexe(o2.id, `vence_em = clock_timestamp() + interval '3 seconds'`);
    const trava = await aOfertaPresa(o2.id);
    const naEspera = recusa(responder(l.elias, o2.id, true));
    await trava.fila(1);
    while (!(await q(`select vence_em <= clock_timestamp() as acabou from entregador_oferta where id = $1`, [o2.id]))[0].acabou) await new Promise((r) => setTimeout(r, 50));
    await trava.soltar();
    expect(await naEspera).toMatchObject({ status: 409, code: 'OFERTA_VENCIDA' });
    expect(await oPedido(p)).toMatchObject({ status: 'pronto', com: null });
  });

  it('o pedido já saiu com outro: a oferta acaba; e se o outro despacho chega no meio do aceite, ele fica com o pedido', async () => {
    const l = await montar();
    const carlos = { entregadorId: l.carlos.colaboradorId, entregadorNome: 'Carlos Dias' };
    const p1 = await pedido(l);
    const o1 = await oferecer(l, p1);
    await delivery.despachar(l.t, p1, carlos); // a loja pode mudar de ideia e mandar com quem tem vínculo
    expect(await aDaLoja(l, p1)).toMatchObject({ situacao: 'cancelada', motivo: MOTIVO_SAIU_COM_OUTRO });
    expect(await recusa(responder(l.elias, o1.id, true))).toEqual({ status: 409, code: 'OFERTA_CANCELADA', message: MOTIVO_SAIU_COM_OUTRO });

    const p2 = await pedido(l);
    const o2 = await oferecer(l, p2);
    const trava = await oPedidoPreso(p2);
    const doPainel = delivery.despachar(l.t, p2, carlos);
    await trava.fila(1);
    const aceite = responder(l.elias, o2.id, true);
    await trava.fila(2);
    // Enquanto o pedido não sai, o aceite em andamento aparece aberto e ninguém o desfaz.
    expect(await aLinha(o2.id)).toMatchObject({ situacao: 'aceita', motivo: MOTIVO_SAINDO });
    expect(await aDaLoja(l, p2)).toMatchObject({ situacao: 'aberta', motivo: null });
    await trava.soltar();
    expect((await doPainel as any).entregadorId).toBe(l.carlos.colaboradorId);
    // O aceite foi recebido; o pedido é que não pôde sair com ele. O app mostra o motivo, sem o nome do colega.
    expect((await aceite).oferta).toMatchObject({ situacao: 'cancelada', motivo: MOTIVO_SAIU_COM_OUTRO });
    expect(await oPedido(p2)).toMatchObject({ status: 'despachado', com: l.carlos.colaboradorId, nome: 'Carlos Dias' });
    expect(saidas.filter((x) => x === p2)).toHaveLength(1);
    expect(await trilha(l, 'oferta_aceita')).toHaveLength(0);
  });

  it('a cozinha marca "Pronto" no instante do aceite: o pedido sai com ele do mesmo jeito', async () => {
    const l = await montar();
    const p = await pedido(l, { status: 'confirmado' });
    const o = await oferecer(l, p);
    const trava = await oPedidoPreso(p);
    const aceite = responder(l.elias, o.id, true);
    await trava.fila(1);
    await trava.c.query(`update pedido_externo set status = 'pronto' where id = $1`, [p]);
    await trava.soltar();
    expect((await aceite).oferta).toMatchObject({ situacao: 'aceita', motivo: null });
    expect(await oPedido(p)).toMatchObject({ status: 'despachado', com: l.elias.colaboradorId });
  });

  it('o cliente está mudando o pedido: não se oferece, e o aceite dessa hora volta com o motivo', async () => {
    const l = await montar();
    const p = await pedido(l);
    const travar = () => travas.travar({ id: randomUUID(), tenantId: l.t, unidadeId: l.loja, pedidoId: p, quer: '➕ 1 Batata frita' });
    await travar();
    expect(await recusa(oferecer(l, p))).toMatchObject({ status: 409, code: CODIGO_PEDIDO_EM_ALTERACAO });
    await q(`update pedido_trava set situacao = 'desistiu', encerrada_em = now() where pedido_id = $1`, [p]);
    const o = await oferecer(l, p);
    await travar();
    expect((await responder(l.elias, o.id, true)).oferta).toMatchObject({ situacao: 'cancelada', motivo: MOTIVO_CLIENTE_ALTERANDO });
    expect(await oPedido(p)).toMatchObject({ status: 'pronto', com: null });
    expect(await aDaLoja(l, p)).toMatchObject({ situacao: 'cancelada', motivo: MOTIVO_CLIENTE_ALTERANDO });
  });

  it('o aceite que parou no meio: ninguém desfaz, a repetição termina, e sem repetição a rotina fecha depois de 2 minutos', async () => {
    const l = await montar();
    await ofertas.ficarDisponivel(l.igor, true);
    const parada = async () => {
      const p = await pedido(l);
      const o = await oferecer(l, p);
      await mexe(o.id, `situacao = 'aceita', motivo = '${MOTIVO_SAINDO}', respondida_em = clock_timestamp()`);
      return { p, o };
    };
    const a = await parada();
    expect(await aDaLoja(l, a.p)).toMatchObject({ situacao: 'aberta', motivo: null });
    expect(await recusa(ofertas.cancelar(l.gerente, l.loja, a.o.id))).toMatchObject({ code: 'OFERTA_JA_ACEITA' });
    expect(await recusa(oferecer(l, a.p, l.igor))).toMatchObject({ code: 'OFERTA_ABERTA' });
    expect(await recusa(responder(l.elias, a.o.id, false))).toMatchObject({ code: 'OFERTA_RESPONDIDA' });
    expect(await ofertas.fecharAsQueAcabaram(l.t)).toBe(0);
    expect((await responder(l.elias, a.o.id, true)).oferta.situacao).toBe('aceita');
    expect(await oPedido(a.p)).toMatchObject({ status: 'despachado', com: l.elias.colaboradorId });

    const b = await parada();
    await mexe(b.o.id, `respondida_em = clock_timestamp() - interval '3 minutes'`);
    // O pedido saiu, mas a última gravação não chegou: a rotina vê o pedido na rua com ele.
    const c = await parada();
    await mexe(c.o.id, `respondida_em = clock_timestamp() - interval '3 minutes'`);
    await q(`update pedido_externo set status = 'despachado', entregador_id = $2 where id = $1`, [c.p, l.elias.colaboradorId]);
    expect(await ofertas.fecharAsQueAcabaram(l.t)).toBe(2);
    expect(await aLinha(b.o.id)).toMatchObject({ situacao: 'cancelada', motivo: MOTIVO_NAO_CONFIRMOU });
    expect(await aLinha(c.o.id)).toMatchObject({ situacao: 'aceita', motivo: null });
    expect(await recusa(responder(l.elias, b.o.id, true))).toMatchObject({ code: 'OFERTA_CANCELADA', message: MOTIVO_NAO_CONFIRMOU });
    expect(await oPedido(b.p)).toMatchObject({ status: 'pronto', com: null });
    expect((await oferecer(l, b.p, l.igor)).situacao).toBe('aberta');
  });

  it('a rotina grava o fim do que acabou, só da empresa pedida, e não mexe no que está valendo', async () => {
    const l = await montar();
    const vizinha = await montar();
    const com = async (x: Loja, sql: string | null, noPedido: string | null = null) => {
      const p = await pedido(x);
      const o = await oferecer(x, p);
      if (sql) await mexe(o.id, sql);
      if (noPedido) await q(`update pedido_externo set ${noPedido} where id = $1`, [p]);
      return { p, id: o.id };
    };
    const venceu = `vence_em = date_trunc('second', clock_timestamp()) - interval '30 seconds'`;
    const vencida = await com(l, venceu);
    const cancelada = await com(l, null, `status = 'cancelado'`);
    const reservada = await com(l, null, `entregador_id = '${l.carlos.colaboradorId}'`);
    const lidoPorEle = await com(l, null, `status = 'despachado', entregador_id = '${l.elias.colaboradorId}'`);
    const viva = await com(l, null);
    const daVizinha = await com(vizinha, venceu);
    expect(await ofertas.fecharAsQueAcabaram(l.t)).toBe(4);
    const v = await aLinha(vencida.id);
    expect(v).toMatchObject({ situacao: 'vencida', motivo: null });
    expect(v.respondida_em).toEqual(v.vence_em); // a hora do fim é a do prazo, não a da rotina
    expect(await aLinha(cancelada.id)).toMatchObject({ situacao: 'cancelada', motivo: MOTIVO_PEDIDO_CANCELADO });
    expect(await aLinha(reservada.id)).toMatchObject({ situacao: 'cancelada', motivo: MOTIVO_OUTRO_FICOU });
    expect(await aLinha(lidoPorEle.id)).toMatchObject({ situacao: 'aceita', motivo: null });
    expect(await aLinha(viva.id)).toMatchObject({ situacao: 'aberta' });
    expect(await aLinha(daVizinha.id)).toMatchObject({ situacao: 'aberta' });
    expect(await ofertas.fecharAsQueAcabaram(l.t)).toBe(0);
  });

  it('o pedido que voltou para a produção depois do aceite pode ser oferecido de novo', async () => {
    const l = await montar();
    const p = await pedido(l);
    const o = await oferecer(l, p);
    await responder(l.elias, o.id, true);
    await q(`update pedido_externo set status = 'confirmado', entregador_id = null, entregador_nome = null, despachado_em = null where id = $1`, [p]);
    expect(await aDaLoja(l, p)).toMatchObject({ situacao: 'cancelada', motivo: MOTIVO_VOLTOU_A_PRODUCAO });
    expect((await oferecer(l, p)).situacao).toBe('aberta');
  });

  // ── As portas da loja ─────────────────────────────────────────────────────────────────────────────────────────────────────

  it('nenhuma porta da loja despacha direto com o MEI; a troca de quem levou e o QR lido por ele passam', async () => {
    const l = await montar();
    const mei = { entregadorId: l.elias.colaboradorId, entregadorNome: 'Elias Costa' };
    const escolhe = { status: 409, code: CODIGO_PRESTADOR_ESCOLHE, message: msgPrestadorEscolhe('Elias Costa') };
    const [{ id: comanda }] = await q(`insert into comanda (tenant_id, unidade_id, status, total, forma) values ($1,$2,'fechada',40,'a_receber') returning id::text as id`, [l.t, l.loja]);
    const p = await pedido(l, { comanda });
    expect(await recusa(delivery.despachar(l.t, p, mei))).toEqual(escolhe);
    expect(await recusa(delivery.avancar(l.t, p, { ...mei, de: 'pronto' }))).toEqual(escolhe);
    expect(await recusa(delivery.despacharVarios(l.t, [{ id: p, de: 'pronto' }], l.elias.colaboradorId))).toEqual(escolhe);
    expect(await recusa(delivery.conferirQuemLevaDoKds(l.t, comanda, l.elias.colaboradorId))).toEqual(escolhe);
    // O KDS de despacho, com o cartão de verdade: a recusa vem antes de gravar o cartão.
    const kds = randomUUID();
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo) values ($1,$2,$3,'Despacho',$4,'kds',true,'despacho')`, [kds, l.t, l.loja, `tok-${kds}`]);
    await q(
      `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, destino_equipamento_id, origem, status, numero, senha, senha_prefixo)
       values ($1,$2,$3,'kds',$4,'delivery','pronto',1,1,'D')`,
      [l.t, l.loja, comanda, kds],
    );
    const noKds = producao.acaoDespacho(l.t, { id: l.gerente.colaboradorId, perfil: 'gerente' } as any, kds, { comandaId: comanda, acao: 'entregue', entregadorId: l.elias.colaboradorId } as any, l.loja);
    expect(await recusa(noKds)).toEqual(escolhe);
    expect((await q(`select status from producao_pedido where comanda_id = $1`, [comanda]))[0].status).toBe('pronto');
    // A página pública do QR: escolher o nome dele na lista não prova que foi ele.
    const token = await delivery.tokenDespacho(l.t, p);
    expect(await recusa(delivery.despachoConfirmar(token, { entregadorId: l.elias.colaboradorId }))).toMatchObject({ status: 409, code: CODIGO_PRESTADOR_ESCOLHE });
    expect(await oPedido(p)).toMatchObject({ status: 'pronto', com: null, saiu: false });

    // Ele lê o QR do cupom, com o login dele: sai com o pedido, e a oferta aberta vira aceita.
    const o = await oferecer(l, p);
    await app.scan(l.elias, token);
    expect(await oPedido(p)).toMatchObject({ status: 'despachado', com: l.elias.colaboradorId });
    expect(await aDaLoja(l, p)).toMatchObject({ id: o.id, situacao: 'aceita' });
    expect((await responder(l.elias, o.id, true)).oferta.situacao).toBe('aceita');
    // Corrigir quem levou vale para o MEI também.
    const p2 = await pedido(l);
    await delivery.despachar(l.t, p2, { entregadorId: l.carlos.colaboradorId, entregadorNome: 'Carlos Dias' });
    const trocou = await delivery.trocarEntregador(l.t, { colaboradorId: l.gerente.colaboradorId, nivel: 'gerente' } as any, p2, {
      entregadorId: l.elias.colaboradorId,
      de: l.carlos.colaboradorId,
    });
    expect(trocou).toMatchObject({ ok: true, entregadorNome: 'Elias Costa' });
    // Com quem tem vínculo, tudo como sempre.
    const p3 = await pedido(l);
    expect((await delivery.despacharVarios(l.t, [{ id: p3, de: 'pronto' }], l.carlos.colaboradorId)).despachados).toBe(1);
  });

  it('o "Quem leva?" traz o vínculo, a disponibilidade só do MEI e a pasta; sem a leitura, a lista sai assim mesmo', async () => {
    const l = await montar();
    const lista = await delivery.entregadoresDoQuemLeva(l.t);
    expect(lista.map(({ nome, vinculo, disponivel, pasta }) => ({ nome, vinculo, disponivel, pasta }))).toEqual([
      { nome: 'Carlos Dias', vinculo: 'clt', disponivel: null, pasta: 'falta' },
      { nome: 'Elias Costa', vinculo: 'mei', disponivel: true, pasta: 'falta' },
      { nome: 'Igor Campos', vinculo: 'mei', disponivel: false, pasta: 'falta' },
    ]);
    const [{ id: kds }] = await q(`insert into equipamento (tenant_id, unidade_id, nome, token, tipo, ativo, escopo) values ($1,$2,'Despacho',$3,'kds',true,'despacho') returning id::text as id`, [
      l.t, l.loja, `tok-${randomUUID()}`,
    ]);
    expect((await producao.entregadoresDoDespacho(l.t, kds)).entregadores.find((e) => e.nome === 'Elias Costa')).toMatchObject({ vinculo: 'mei', disponivel: true });
    const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(ofertas, 'situacaoParaODespacho').mockRejectedValue(new Error('o banco não respondeu (teste)'));
    expect((await delivery.entregadoresDoQuemLeva(l.t)).map((e) => [e.nome, e.disponivel, e.pasta])).toEqual([
      ['Carlos Dias', null, null],
      ['Elias Costa', null, null],
      ['Igor Campos', null, null],
    ]);
    expect(aviso).toHaveBeenCalledTimes(1);
  });

  // ── O app ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('no lugar da fila, o MEI fica disponível de onde estiver; para os outros vínculos nada muda', async () => {
    const l = await montar();
    // A loja tem endereço: quem tem vínculo, longe dela, não entra na fila. Ele entra de onde estiver.
    await q(`update cardapio_config set end_lat = -22.9, end_lng = -43.1 where tenant_id = $1`, [l.t]);
    expect((await recusa(app.entrarFila(l.carlos, -23.5, -46.6))).message).toContain('Você precisa estar na loja');
    expect(await app.entrarFila(l.igor, -23.5, -46.6)).toMatchObject({ botao: 'prestador', naFila: false, disponivel: true, posicao: null });
    expect(await q(`select 1 from entregador_fila where tenant_id = $1`, [l.t])).toEqual([]);
    expect(await app.estadoFila(l.elias)).toEqual({
      botao: 'prestador', naFila: false, disponivel: true, status: null, posicao: null, reservados: 0, temSaida: false, prontosDisponiveis: 0,
    });
    expect(await app.sairFila(l.igor)).toEqual({ ok: true });
    expect(await app.estadoFila(l.igor)).toMatchObject({ botao: 'prestador', disponivel: false });
    for (const puxar of [app.procurarPedidos(l.elias), app.proximaSaida(l.elias)]) expect(await recusa(puxar)).toMatchObject({ status: 400, code: CODIGO_PRESTADOR_ESCOLHE });
    expect(await app.perfil(l.elias)).toMatchObject({ ehEntregador: true, prestador: true });

    expect(await app.perfil(l.carlos)).toMatchObject({ ehEntregador: true, prestador: false });
    expect(await app.estadoFila(l.carlos)).toMatchObject({ botao: 'entrar_fila' });
    expect(await ofertas.doApp(l.carlos)).toEqual({ prestador: false, disponivel: false, loja: null, substituto: null, ofertas: [] });
    expect((await recusa(ofertas.ficarDisponivel(l.carlos, true))).status).toBe(403);
    expect((await recusa(ofertas.indicarSubstituto(l.carlos, 'Breno Sá'))).status).toBe(403);
    expect(await q(`select 1 from entregador_cadastro where colaborador_id = $1`, [l.carlos.colaboradorId])).toEqual([]);
  });

  it('o pedido oferecido sai da fila dos outros enquanto ele decide', async () => {
    const l = await montar();
    const p = await pedido(l);
    const o = await oferecer(l, p);
    expect(await app.entrarFila(l.carlos, NaN, NaN)).toMatchObject({ botao: 'procurar', prontosDisponiveis: 0 });
    expect(await app.procurarPedidos(l.carlos)).toMatchObject({ reservados: 0 });
    expect((await app.proximaSaida(l.carlos)).paradas).toEqual([]);
    await responder(l.elias, o.id, false);
    expect(await app.estadoFila(l.carlos)).toMatchObject({ prontosDisponiveis: 1 });
    expect(await app.procurarPedidos(l.carlos)).toMatchObject({ botao: 'iniciar', reservados: 1 });
  });

  it('quem virou MEI com a fila aberta: ao ficar disponível, sai dela e solta o que tinha reservado', async () => {
    const l = await montar();
    const p = await pedido(l);
    await q(`insert into entregador_fila (colaborador_id, tenant_id, unidade_id) values ($1,$2,$3)`, [l.igor.colaboradorId, l.t, l.loja]);
    await q(`update pedido_externo set entregador_id = $2, entregador_nome = 'Igor Campos', reservado_em = now() where id = $1`, [p, l.igor.colaboradorId]);
    await ofertas.ficarDisponivel(l.igor, true);
    expect(await q(`select 1 from entregador_fila where tenant_id = $1`, [l.t])).toEqual([]);
    expect(await oPedido(p)).toMatchObject({ status: 'pronto', com: null, nome: null });
  });

  it('documento vencido ou faltando: com o ajuste desligado só avisa; ligado, trava a oferta e o aceite', async () => {
    const l = await montar();
    const p = await pedido(l);
    const o = await oferecer(l, p); // a pasta está em falta, e a loja escolheu só avisar
    await q(`insert into entregador_config (tenant_id, documentos_travam) values ($1, true) on conflict (tenant_id) do update set documentos_travam = true`, [l.t]);
    expect(await recusa(responder(l.elias, o.id, true))).toMatchObject({ status: 409, code: 'DOCUMENTO_IMPEDE' });
    expect((await aLinha(o.id)).situacao).toBe('aberta');
    // Recusar ele sempre pode.
    await responder(l.elias, o.id, false);
    expect(await recusa(oferecer(l, p))).toMatchObject({ status: 409, code: 'DOCUMENTO_IMPEDE' });

    const daPasta = (substituto: string | null) =>
      q(
        `insert into entregador_documento (tenant_id, colaborador_id, substituto_id, item, vence_em)
         select $1, $2, $3, i, case when i in ('cnh', 'inspecao') then $4::date end from unnest(array['idade','cnh','curso','colete','moto','inspecao']) i`,
        [l.t, l.elias.colaboradorId, substituto, somarDias(hojeISO(), 90)],
      );
    await daPasta(null);
    const { substituto } = await ofertas.indicarSubstituto(l.elias, 'Breno Sá');
    const o2 = await oferecer(l, p);
    // O substituto tem a pasta dele: sem os documentos, ele não vai no lugar.
    expect(await recusa(responder(l.elias, o2.id, true, substituto.id))).toMatchObject({ code: 'DOCUMENTO_IMPEDE', message: expect.stringContaining('Breno Sá') });
    await daPasta(substituto.id);
    expect((await responder(l.elias, o2.id, true, substituto.id)).oferta).toMatchObject({ situacao: 'aceita', substituto: 'Breno Sá' });
    expect(await aDaLoja(l, p)).toMatchObject({ nome: 'Elias Costa', substituto: 'Breno Sá', situacao: 'aceita' });
    // O pedido é do MEI: é com ele que a loja acerta.
    expect(await oPedido(p)).toMatchObject({ com: l.elias.colaboradorId, nome: 'Elias Costa' });
    expect((await trilha(l, 'oferta_aceita'))[0].detalhe.substituto).toBe('Breno Sá');
    expect(await recusa(responder(l.elias, o2.id, true))).toMatchObject({ code: 'OFERTA_RESPONDIDA' });
  });

  it('quem vai no lugar dele: um de cada vez, e a indicação que mudou não aceita por engano', async () => {
    const l = await montar();
    const a = await ofertas.indicarSubstituto(l.elias, 'Breno Sá');
    expect(await ofertas.indicarSubstituto(l.elias, 'breno sá')).toEqual({ substituto: { id: a.substituto.id, nome: 'Breno Sá' }, jaFeito: true });
    expect(await recusa(ofertas.indicarSubstituto(l.elias, 'Caio Reis'))).toMatchObject({ status: 409, code: 'JA_TEM_SUBSTITUTO' });
    expect((await ofertas.doApp(l.elias)).substituto).toEqual(a.substituto);
    const p = await pedido(l);
    const o = await oferecer(l, p);
    expect(await ofertas.tirarSubstituto(l.elias)).toEqual({ ok: true });
    expect(await ofertas.tirarSubstituto(l.elias)).toEqual({ ok: true, jaFeito: true });
    expect(await recusa(responder(l.elias, o.id, true, a.substituto.id))).toMatchObject({ status: 409, code: 'SUBSTITUTO_MUDOU' });
    expect((await responder(l.elias, o.id, true)).oferta).toMatchObject({ situacao: 'aceita', substituto: null });
    expect((await ofertas.indicarSubstituto(l.elias, 'Caio Reis')).jaFeito).toBeUndefined();
  });

  it('cada um no seu lugar: outra empresa, outra loja e outro MEI não veem nem mexem', async () => {
    const l = await montar();
    const vizinha = await montar();
    const p = await pedido(l);
    const o = await oferecer(l, p);
    expect(await ofertas.listarNaNuvem(vizinha.t, null, [p])).toEqual([]);
    expect(await ofertas.listarNaNuvem(l.t, l.outraLoja, [p])).toEqual([]);
    expect(await ofertas.listarNaNuvem(l.t, null, [p])).toHaveLength(1); // todas as lojas (o presidente)
    expect(await recusa(ofertas.cancelar(vizinha.gerente, null, o.id))).toMatchObject({ status: 404 });
    expect(await recusa(ofertas.cancelar(l.gerente, l.outraLoja, o.id))).toMatchObject({ status: 404 });
    expect(await recusa(ofertas.oferecer(l.gerente, l.outraLoja, { pedidoId: p, colaboradorId: l.elias.colaboradorId }))).toMatchObject({ code: 'PEDIDO_NAO_ENCONTRADO' });
    expect(await recusa(ofertas.oferecer(vizinha.gerente, vizinha.loja, { pedidoId: await pedido(vizinha), colaboradorId: l.elias.colaboradorId }))).toMatchObject({
      code: 'ENTREGADOR_NAO_ENCONTRADO',
    });
    for (const intruso of [vizinha.elias, l.igor]) expect(await recusa(responder(intruso, o.id, true))).toMatchObject({ status: 404, code: 'OFERTA_NAO_ENCONTRADA' });
    expect((await recusa(responder(l.carlos, o.id, true))).status).toBe(403);
    expect((await ofertas.situacaoParaALoja(vizinha.t)).pessoas.map((x) => x.id)).not.toContain(l.elias.colaboradorId);
    expect(await ofertas.atorDaLoja(vizinha.t, l.gerente.colaboradorId)).toMatchObject({ id: null, nome: null });
    expect((await aLinha(o.id)).situacao).toBe('aberta');
  });

  // ── No servidor da loja ───────────────────────────────────────────────────────────────────────────────────────────────────

  describe('no servidor da loja', () => {
    const chamadas: { url: string; metodo: string; empresa: string; corpo: any }[] = [];
    /** A nuvem de mentira: responde o que o teste mandar. O modo de servidor da loja fica ligado só durante o teste. */
    const comANuvem = (responde: (c: (typeof chamadas)[number]) => Promise<{ status: number; j: any }>) => {
      chamadas.length = 0;
      process.env.EDGE_MODE = 'true';
      process.env.CLOUD_API = 'https://nuvem.teste/api/v1/';
      process.env.SYNC_TOKEN = 'token-de-teste';
      (ofertas as any).transporteDaNuvem = async (url: string, d: any) => {
        const c = { url, metodo: d.method, empresa: d.headers['x-regem-empresa'], corpo: d.body ? JSON.parse(d.body) : undefined };
        chamadas.push(c);
        const r = await responde(c);
        return { ok: r.status < 300, status: r.status, json: async () => r.j, text: async () => JSON.stringify(r.j) };
      };
    };
    const semRede = async () => {
      throw Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' });
    };

    it('manda o pedido e pede à nuvem, com a empresa e quem ofereceu; a recusa dela volta como veio', async () => {
      const l = await montar();
      const p = await pedido(l);
      const d = { pedidoId: p, colaboradorId: l.elias.colaboradorId };
      enviados.length = 0;
      // A nuvem de verdade do outro lado (as rotas `…/loja` chamam estes dois métodos).
      comANuvem(async (c) => {
        const { atorId, ...corpo } = c.corpo;
        return { status: 200, j: await ofertas.oferecerNaNuvem(c.empresa, l.loja, corpo, await ofertas.atorDaLoja(c.empresa, atorId), true) };
      });
      const { oferta } = await ofertas.oferecer(l.gerente, l.loja, d);
      expect(enviados).toEqual([[p]]);
      expect(chamadas).toMatchObject([{ url: 'https://nuvem.teste/api/v1/delivery/ofertas/loja', metodo: 'POST', empresa: l.t, corpo: { ...d, atorId: l.gerente.colaboradorId } }]);
      expect(await aLinha(oferta.id)).toMatchObject({ situacao: 'aberta', oferecida_por: l.gerente.colaboradorId, oferecida_por_nome: 'Paula Nunes' });

      comANuvem(async () => ({ status: 409, j: { statusCode: 409, code: 'PRESTADOR_INDISPONIVEL', message: 'Elias Costa não está disponível para pedidos agora.' } }));
      expect(await recusa(ofertas.oferecer(l.gerente, l.loja, d))).toEqual({
        status: 409, code: 'PRESTADOR_INDISPONIVEL', message: 'Elias Costa não está disponível para pedidos agora.',
      });
      comANuvem(async () => ({ status: 200, j: { ofertas: [oferta] } }));
      expect(await ofertas.listar(l.t, l.loja, [p])).toEqual({ ofertas: [oferta] });
      expect(chamadas[0]).toMatchObject({ url: `https://nuvem.teste/api/v1/delivery/ofertas/loja?pedidos=${p}`, metodo: 'GET' });
      comANuvem(async () => ({ status: 200, j: { oferta: { ...oferta, situacao: 'cancelada' } } }));
      expect((await ofertas.cancelar(l.gerente, l.loja, oferta.id)).oferta.situacao).toBe('cancelada');
      expect(chamadas[0].url).toBe(`https://nuvem.teste/api/v1/delivery/ofertas/${oferta.id}/cancelar/loja`);
    });

    it('o pedido que a nuvem ainda não tem é "não chegou", nunca "não existe"; o que não pode sair nem é perguntado', async () => {
      const l = await montar();
      const quem = { id: null, nome: null, perfil: null, origem: 'servidor_loja' as const };
      expect(await recusa(ofertas.oferecerNaNuvem(l.t, l.loja, { pedidoId: randomUUID(), colaboradorId: l.elias.colaboradorId }, quem, true))).toMatchObject({
        status: 404, code: 'PEDIDO_NAO_CHEGOU',
      });
      const novo = await pedido(l, { status: 'novo' });
      const pronto = await pedido(l);
      comANuvem(async () => ({ status: 200, j: {} }));
      expect(await recusa(ofertas.oferecer(l.gerente, l.loja, { pedidoId: novo, colaboradorId: l.elias.colaboradorId }))).toMatchObject({ code: 'PEDIDO_NAO_ACEITO' });
      expect(await recusa(ofertas.oferecer(l.gerente, l.loja, { pedidoId: pronto, colaboradorId: l.carlos.colaboradorId }))).toMatchObject({ code: 'NAO_E_PRESTADOR' });
      expect(chamadas).toEqual([]);
      // E nenhuma porta do servidor da loja despacha direto com ele: o vínculo está no cadastro que desceu.
      expect(await recusa(delivery.despachar(l.t, pronto, { entregadorId: l.elias.colaboradorId }))).toMatchObject({ code: CODIGO_PRESTADOR_ESCOLHE });
    });

    it('sem conexão: a oferta diz 503 com o motivo, a leitura diz "sem conexão" e a lista sai sem "indisponível"', async () => {
      const l = await montar();
      const p = await pedido(l);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      comANuvem(semRede);
      expect(await recusa(ofertas.oferecer(l.gerente, l.loja, { pedidoId: p, colaboradorId: l.elias.colaboradorId }))).toMatchObject({
        status: 503, code: 'SEM_CONEXAO_COM_A_NUVEM',
      });
      expect(chamadas).toHaveLength(1); // a escrita que saiu e não teve resposta não se repete sozinha
      expect(await ofertas.listar(l.t, l.loja, [p])).toEqual({ ofertas: [], semConexao: true });
      const lista = await delivery.entregadoresDoQuemLeva(l.t);
      expect(lista.map((e) => [e.nome, e.vinculo, e.disponivel, e.pasta])).toEqual([
        ['Carlos Dias', 'clt', null, null],
        ['Elias Costa', 'mei', null, null],
        ['Igor Campos', 'mei', null, null],
      ]);
      const depois = chamadas.length;
      await delivery.entregadoresDoQuemLeva(l.t);
      expect(chamadas).toHaveLength(depois); // a falha vale por alguns segundos: o despacho não espera a nuvem a cada toque
      // Erro da nuvem (o 500, o token recusado) também não é resposta: 503, nunca um motivo inventado.
      for (const status of [500, 401]) {
        comANuvem(async () => ({ status, j: { message: 'interno' } }));
        expect(await recusa(ofertas.oferecer(l.gerente, l.loja, { pedidoId: p, colaboradorId: l.elias.colaboradorId }))).toMatchObject({ status: 503 });
      }
    });

    it('com a nuvem respondendo, a lista mostra quem está disponível; a loja sem MEI nem pergunta', async () => {
      const l = await montar();
      comANuvem(async (c) => ({ status: 200, j: await ofertas.situacaoParaALoja(c.empresa) }));
      expect((await delivery.entregadoresDoQuemLeva(l.t)).map((e) => [e.nome, e.disponivel, e.pasta])).toEqual([
        ['Carlos Dias', null, 'falta'],
        ['Elias Costa', true, 'falta'],
        ['Igor Campos', false, 'falta'],
      ]);
      expect(chamadas).toHaveLength(1);
      await q(`update colaborador set vinculo = 'clt' where tenant_id = $1`, [l.t]);
      (ofertas as any).situacoes.clear();
      await delivery.entregadoresDoQuemLeva(l.t);
      expect(chamadas).toHaveLength(1);
    });
  });
});
