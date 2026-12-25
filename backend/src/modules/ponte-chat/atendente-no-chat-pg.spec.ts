import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { BadRequestException, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../auth/roles.decorator';
import * as schema from '../../db/schema';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { chaveDoChat, chaveDoTeste } from '../../common/conversa-do-robo';
import { PonteChatGuard, type PonteCtx } from './ponte-chat.guard';
import { ERRO_A_LOJA_FALOU, PonteChatService } from './ponte-chat.service';
import { semRespostaDoAtendente } from './atendente-no-chat';
import { JANELA_DO_MUDO_ABERTO_MIN, canaisMudos, canalMudo, chatsMudos, chaveDoMudo, saiuPeloCanalDesde } from './canal-mudo';
import { ERRO_PASSOU_DA_HORA } from './chat-indisponivel';
import { respostasQueNaoSairam } from './resposta-que-nao-saiu';
import { AjustesDaPonteService } from './ajustes-da-ponte.service';
import { CHAMEI_A_EQUIPE, FALAS_DO_ATENDENTE_POR_HORA } from './robo-do-chat';
import { TEXTO_MAX, temContatoProibido } from './texto-do-chat';
import { RoboRespostaService } from '../whatsapp/robo-resposta.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { WhatsappCloudService, RECUSA_NO_CHAT } from '../whatsapp/whatsapp-cloud.service';
import { CardapioService } from '../cardapio/cardapio.service';
import { RoboConsultasController } from '../cardapio/robo-consultas.controller';
import { RoboPedidoController } from '../cardapio/robo-pedido.controller';
import { RESPOSTA_DO_PEDIDO_NO_CHAT, RoboPedidoService } from '../cardapio/robo-pedido.service';
import { VERSAO_DO_CHAT } from '../cardapio/robo-instrucoes';
import { ClienteService } from '../cliente/cliente.service';
import { AtendimentoService } from '../atendimento/atendimento.service';
import { FilaEAvisosService } from '../atendimento/fila-e-avisos.service';
import { ChatDoCasoService } from '../atendimento/chat-do-caso.service';
import { TreinoDoAtendenteService } from '../atendimento/treino.service';
import { AtendimentoController } from '../atendimento/atendimento.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ATENDENTE VIRTUAL NO CHAT DO iFOOD E DA 99 (F5, mig 383), contra o Postgres real e um n8n DE MENTIRA local (nada sai
// para fora), pelo caminho de verdade: a ponte entrega a fala (`receber`), o atendente recebe o CORPO certo (a chave `chat:`,
// o pedido, as falas juntas, nenhum telefone), responde por `publico/bot/responder` (a fila com `robo_ia`, a trava da
// plataforma, o "quieto", o limite por hora), o "chamar atendente" com `chat:`, as ferramentas que recusam, a entrega que
// falha (o robô por regras), ninguém envia pelo canal (caso — V88), a rotina dos 2 minutos (V84/V42), o teste do atendente
// com o canal `chat`, os ajustes (`roboModo`) e o `roboIa` da conversa do caso. Aplica a 342, a 353, a 366–368 e a 379–383
// (só da nuvem: o banco do CI é o de uma loja — ERR-329), com a trava da empresa na frente (ERR-377).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('atendente-no-chat-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const SENHA = 'senha-do-robo-do-chat-ia';

descrever('o atendente virtual no chat do iFood e da 99 (Postgres + n8n de mentira)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const eventos: Array<{ nome: string; dados: any }> = [];
  const emitir = { emit: (nome: string, dados: any) => (eventos.push({ nome, dados }), true) } as any;
  const auditados: any[] = [];
  const registrar = { registrar: async (e: any) => void auditados.push(e) } as any;
  const equipamentos = new EquipamentoService(db, { registrar: async () => {} } as any);
  // A cozinha de mentira (a de verdade está no `robo-do-chat-pg.spec`): grava o recado na tela da loja e diz onde ele ficou.
  const naCozinha: any[] = [];
  const ponte = new PonteChatService(db, emitir, {
    horaPrevistaDoPedido: async () => '20h32',
    recadoNaCozinha: async (o: any) => (naCozinha.push(o), { onde: (await o.gravar(db)) ? 'cozinha' : 'loja', jaEstava: false, papel: 'enviado' }),
  } as any);
  const guarda = new PonteChatGuard(equipamentos);
  const resposta = new RoboRespostaService(db, {} as any, {} as any, undefined, emitir);
  const ajustes = new AjustesDaPonteService(db, registrar);
  const T = randomUUID();
  const T2 = randomUUID();
  const ANA = randomUUID();
  const TOK = `tok-chat-ia-${T.slice(0, 8)}`;
  const TOK2 = `tok-chat-ia-${T2.slice(0, 8)}`;
  let loja: string;
  let delivery: { id: string; segredo: string };
  let cardapio: CardapioService;
  let consultas: RoboConsultasController;
  let pedidoCtl: RoboPedidoController;
  let clienteSvc: ClienteService;
  let chatCaso: ChatDoCasoService;
  let treino: TreinoDoAtendenteService;
  let servidor: Server;
  let base = '';
  const soquetes = new Set<Socket>();
  const aoRobo: Array<{ corpo: any; segredo: string | undefined; assinatura: string | undefined }> = [];
  let n8nStatus = 200;
  const antes: Record<string, string | undefined> = {};

  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const entrar = async (p: { id: string; segredo: string }): Promise<PonteCtx> => {
    const req: any = { headers: { 'x-terminal-id': p.id, 'x-terminal-secret': p.segredo } };
    await guarda.canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as any);
    return req.ponteChat;
  };
  // Os avisos automáticos DESLIGADOS nesta empresa (ERR-383): a rotina dos avisos de outro spec varre todas as empresas.
  const ajustar = (o: { ligada?: boolean; robo?: boolean; modo?: 'regras' | 'atendente' } = {}) =>
    q(
      `insert into robo_config (tenant_id, chat_ponte_ligada, chat_robo_responde, chat_robo_modo, chat_aviso_saiu, chat_aviso_chegando, chat_aviso_obrigado)
       values ($1, $2, $3, $4, false, false, false)
       on conflict (tenant_id) do update set chat_ponte_ligada = $2, chat_robo_responde = $3, chat_robo_modo = $4,
         chat_aviso_saiu = false, chat_aviso_chegando = false, chat_aviso_obrigado = false`,
      [T, o.ligada ?? true, o.robo ?? true, o.modo ?? 'atendente'],
    );
  const sinal = async (plataformas: any = { ifood: { logado: true } }) =>
    ponte.estado(await entrar(delivery), { plataformas, versao: '0.7.3', maquina: 'CX-DELIVERY' });
  async function pedido(ext: string, o: { status?: string; tipo?: string; raw?: any; minAtras?: number } = {}) {
    return (
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, numero, tipo, status, cliente_nome, total, raw, despachado_em)
         values ($1, $2, 'ifood', $3, '4821', (floor(random()*90000)+10000)::int, $4, $5, 'MARIA SILVA', 50, $6::jsonb,
                 case when $5 = 'despachado' then now() - make_interval(mins => $7::int) end) returning id`,
        [T, loja, ext, o.tipo ?? 'entrega', o.status ?? 'despachado', JSON.stringify(o.raw ?? {}), o.minAtras ?? 5],
      )
    )[0].id as string;
  }
  let n = 0;
  /** Falas do cliente num lote só (a ponte manda várias de uma vez); espera a entrega ao atendente terminar. */
  const falas = async (ext: string, textos: string[]) => {
    const r = await ponte.receber(await entrar(delivery), {
      mensagens: textos.map((texto) => ({ canal: 'ifood', id: `ia-${++n}-${randomUUID().slice(0, 6)}`, pedido: { externo: ext }, cliente: 'Maria S.', autor: 'cliente', texto })),
    });
    await ponte.esperarEntregas();
    return r;
  };
  const fala = (ext: string, texto: string) => falas(ext, [texto]);
  /** A PRIMEIRA fala do cliente da conversa (a chave `chat:` que o atendente recebe — a mesma em toda a conversa). */
  const chaveDe = async (ext: string) =>
    chaveDoChat(
      (await q(`select id from chat_plataforma_msg where tenant_id = $1 and pedido_externo = $2 and autor = 'cliente' order by criado_em, id limit 1`, [T, ext]))[0].id,
    );
  /** A ÚLTIMA fala do cliente da conversa (a que o atendente responde — `mensagemId`). */
  const ultimaDe = async (ext: string) =>
    (await q(`select id from chat_plataforma_msg where tenant_id = $1 and pedido_externo = $2 and autor = 'cliente' order by criado_em desc, id desc limit 1`, [T, ext]))[0].id as string;
  const responder = (chave: string, texto: string, extra: any = {}) => resposta.responder(SENHA, { instancia: chave, para: chave, texto, ...extra } as any);
  const doRobo = (ext: string) =>
    q(
      `select texto, estado, robo_ia as "roboIa" from chat_plataforma_msg where tenant_id = $1 and pedido_externo = $2 and autor = 'robo' order by criado_em, id`,
      [T, ext],
    );
  const casosDo = (ext: string) => q(`select * from atendimento_chamado where tenant_id = $1 and tipo = 'chat' and detalhe #>> '{chat,chave}' = $2 order by criado_em`, [T, `ext:${ext}`]);
  const marcas = (ext: string) =>
    q(`select id from chat_plataforma_msg where tenant_id = $1 and pedido_externo = $2 and robo_entregue_em is not null`, [T, ext]);

  beforeAll(async () => {
    for (const k of ['EDGE_MODE', 'BOT_RESOLVER_SECRET', 'N8N_ROBO_WEBHOOK_URL', 'ROBO_JUNTAR_MS', 'ROBO_JUNTAR_CHAT_MS']) antes[k] = process.env[k];
    delete process.env.EDGE_MODE; // como NUVEM
    for (const m of [
      '342_robo_pausa_e_config.sql',
      '353_app_atendimento.sql',
      '366_ponte_do_chat.sql',
      '367_chat_ordem_e_indices.sql',
      '368_ponte_pausada.sql',
      '379_horario_da_equipe.sql',
      '380_perfis_do_atendente.sql',
      '381_assuntos_do_atendente.sql',
      '382_treinar_atendente.sql',
      '383_atendente_no_chat.sql',
      '571_recado_da_entrega.sql', // o recado à cozinha fica também na tela da loja (CH-9)
    ])
      await aplicar(m);
    // "O robô faz mudanças simples" (mig 363), que a ponte lê: só a coluna — a migration inteira pede a cadeia do `robo_carrinho`.
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa('alter table robo_config add column if not exists muda_pedido boolean not null default true;')));
    // a 383 de novo: idempotente, e a conferência dela linha a linha
    await aplicar('383_atendente_no_chat.sql');
    // A TRIAGEM (mig 534 — o nível do caso): não é só da nuvem, o banco do CI já a tem; aplicada só se faltar (ERR-539).
    const [triagem] = await q(
      `select exists (select 1 from information_schema.columns
                       where table_schema = current_schema() and table_name = 'atendimento_chamado' and column_name = 'nivel') as ok`,
    );
    if (!triagem.ok) await aplicar('534_triagem_do_atendimento.sql');
    servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (c) => (corpo += c));
      req.on('end', () => {
        if (req.url === '/n8n') {
          aoRobo.push({ corpo: JSON.parse(corpo || '{}'), segredo: req.headers['x-regem-robo-segredo'] as string, assinatura: req.headers['x-regem-assinatura'] as string });
          res.statusCode = n8nStatus;
          return res.end('{}');
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });
    servidor.on('connection', (s) => {
      soquetes.add(s);
      s.on('close', () => soquetes.delete(s));
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', () => ok()));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    process.env.BOT_RESOLVER_SECRET = SENHA;
    process.env.N8N_ROBO_WEBHOOK_URL = `${base}/n8n`;
    await q(`insert into empresa (id, nome) values ($1, 'teste atendente no chat'), ($2, 'outra empresa do chat')`, [T, T2]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    await q(`insert into colaborador (id, tenant_id, nome, unidade_id, status) values ($1, $2, 'Ana', $3, 'ativo')`, [ANA, T, loja]);
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, aberto, nome_publico, robo_saudacao) values ($1, $2, $3, true, true, 'Burger da Praça', 'Olá!')`,
      [T, loja, TOK],
    );
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico) values ($1, null, $2, true, 'Outra')`, [T2, TOK2]);
    const criado = await equipamentos.criar(T, ANA, 'gerente', { tipo: 'ponte_chat', nome: 'Ponte do delivery', unidadeId: loja } as any);
    const { codigo } = await equipamentos.gerarCodigo(T, criado.id, ANA, 'gerente');
    const p = await equipamentos.parearPorCodigo(codigo, 'PC delivery', 'ponte_chat');
    delivery = { id: p.terminalId as string, segredo: p.segredo as string };
    const fila = new FilaEAvisosService(db, emitir, registrar);
    const atend = new AtendimentoService(db, emitir, {} as any, undefined, fila);
    const u = {} as any;
    cardapio = new CardapioService(db, u, u, atend, u, u, emitir, u);
    consultas = new RoboConsultasController(cardapio);
    pedidoCtl = new RoboPedidoController(new RoboPedidoService(db, cardapio, {} as any, {} as any));
    clienteSvc = new ClienteService(db, atend, registrar);
    chatCaso = new ChatDoCasoService(db, emitir, ponte, registrar);
    treino = new TreinoDoAtendenteService(db, registrar);
    treino.buscar = (url: any, init: any) => fetch(url, init);
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
    for (const s of soquetes) s.destroy();
    if (servidor) await new Promise<void>((ok) => servidor.close(() => ok()));
    for (const t of [T, T2]) {
      for (const tab of ['atendente_teste_msg', 'atendente_teste', 'atendimento_chamado', 'entrega_recado', 'chat_plataforma_msg', 'chat_ponte', 'robo_config', 'pedido_externo', 'cardapio_config', 'equipamento', 'colaborador', 'unidade'])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(async () => {
    delete process.env.EDGE_MODE;
    delete process.env.ROBO_JUNTAR_CHAT_MS; // no jest, cada lote vai na hora (o teste da junção liga)
    process.env.BOT_RESOLVER_SECRET = SENHA;
    process.env.N8N_ROBO_WEBHOOK_URL = `${base}/n8n`;
    n8nStatus = 200;
    aoRobo.length = 0;
    eventos.length = 0;
    auditados.length = 0;
    naCozinha.length = 0;
    await q(`delete from atendimento_chamado where tenant_id = $1`, [T]);
    // As marcas dos testes de antes não ficam: a rotina dos 2 min contaria as que envelheceram no caminho.
    await q(`update chat_plataforma_msg set robo_entregue_em = null where tenant_id = $1 and robo_entregue_em is not null`, [T]);
    await q(`update robo_config set equipe_atende = 'sempre', equipe_fora_texto = null where tenant_id = $1`, [T]).catch(() => {});
    await ajustar();
    await sinal();
  });

  // ───────────────────────── a migration ─────────────────────────

  it('a 383: a conferência no mesmo Run vem com todas as linhas ok (e aplicada duas vezes)', async () => {
    // Reaplicada no banco dividido do CI, a 383 (com `lock_timeout` de 5 s) pode esperar a trava de outra spec além do
    // prazo (55P03) ou fechar um impasse (40P01): repete, como a montagem (ERR-405; o CI do #972 caiu aqui em 14/11).
    const conferencia: any[] = await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const r: any = await c.query(comTravaDaEmpresa(readFileSync(MIG('383_atendente_no_chat.sql'), 'utf8')));
        return (Array.isArray(r) ? r[r.length - 1] : r).rows;
      } finally {
        await c.query('rollback').catch(() => {});
        c.release();
      }
    });
    expect(conferencia.length).toBe(7);
    for (const l of conferencia) expect({ objeto: l.objeto, ok: l.ok }).toEqual({ objeto: l.objeto, ok: true });
    await expect(q(`update robo_config set chat_robo_modo = 'ia' where tenant_id = $1`, [T])).rejects.toThrow(/ck_robo_config_chat_robo_modo/);
  });

  // ───────────────────────── modo 'regras': nada muda ─────────────────────────

  it("modo 'regras' (o padrão): o robô por regras de hoje — nada vai ao n8n, nada leva a marca do atendente", async () => {
    await ajustar({ modo: 'regras' });
    await pedido('re-a');
    expect(await fala('re-a', 'Cadê meu pedido?')).toEqual({ recebidas: 1, repetidas: 0, recusadas: 0, casosNovos: 0, casosSomados: 0, roboRespondeu: 1 });
    expect(await fala('re-a', 'Veio errado, um absurdo')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
    const ditos = await doRobo('re-a');
    expect(ditos.map((d) => d.texto)).toEqual([expect.stringMatching(/^Oi, Maria! Seu pedido saiu às \d{2}h\d{2} e chega por volta das 20h32\.$/), CHAMEI_A_EQUIPE]);
    expect(ditos.every((d) => d.roboIa === false)).toBe(true);
    expect(aoRobo).toHaveLength(0);
    expect(await marcas('re-a')).toHaveLength(0);
    // sem a linha na robo_config o modo também é 'regras' (nasce assim)
    expect((await ajustes.ajustes(T2, null)).roboModo).toBe('regras');
  });

  // ───────────────────────── modo 'atendente': a ida ao n8n ─────────────────────────

  it("modo 'atendente': as falas do lote vão JUNTAS ao n8n, com a chave da última, o pedido e nenhum telefone; sem caso", async () => {
    await pedido('at-1', { status: 'despachado', minAtras: 5 });
    const r = await falas('at-1', ['Oi', 'Cadê meu pedido?']);
    expect(r).toMatchObject({ recebidas: 2, casosNovos: 0, roboRespondeu: 0, paraOAtendente: 1 });
    expect(aoRobo).toHaveLength(1);
    const chave = await chaveDe('at-1');
    const { corpo, segredo, assinatura } = aoRobo[0];
    expect(segredo).toBe(SENHA);
    expect(assinatura).toMatch(/^sha256=/);
    expect(corpo).toMatchObject({
      provedor: 'instagram',
      tenantId: T,
      cardapioToken: TOK,
      phoneNumberId: null,
      instancia: chave,
      de: chave,
      jid: null,
      nome: 'Maria',
      tipo: 'text',
      texto: 'Oi\nCadê meu pedido?',
      mensagemId: await ultimaDe('at-1'),
      conversa: null,
      plataforma: 'ifood',
      loja: { nome: 'Burger da Praça', aberto: true },
      roboSaudacao: 'Olá!',
      pedido: {
        numero: '4821',
        status: 'despachado',
        situacao: 'saiu para entrega com o entregador da loja',
        quemEntrega: 'loja',
        saiuAs: expect.stringMatching(/^\d{2}h\d{2}$/),
        previsao: '20h32',
        respostaPronta: expect.stringMatching(/^Oi, Maria! Seu pedido saiu às \d{2}h\d{2} e chega por volta das 20h32\.$/),
      },
    });
    const { timestamp: _t, ...semAHora } = corpo;
    // nenhum telefone — tirados antes os uuids (a empresa e as falas são aleatórias: o grupo final de 12 pode trazer 10
    // dígitos seguidos, e o teste caía uma vez em ~20)
    const semUuid = JSON.stringify(semAHora).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>');
    expect(semUuid).not.toMatch(/\d{10,}/);
    expect(await casosDo('at-1')).toHaveLength(0);
    expect(await doRobo('at-1')).toHaveLength(0); // o robô por regras não falou
    expect((await marcas('at-1')).map((m) => m.id)).toEqual([await ultimaDe('at-1')]); // a última fala espera o atendente
    // a fala seguinte da MESMA conversa vai com a MESMA chave (a memória do agente no n8n é pela conversa); a fala é outra
    await responder(chave, 'Oi, Maria! Já saiu, chega por volta das 20h32.');
    await fala('at-1', 'Obrigada, e vem com sachê?');
    expect(aoRobo).toHaveLength(2);
    expect(aoRobo[1].corpo).toMatchObject({ instancia: chave, de: chave, texto: 'Obrigada, e vem com sachê?', mensagemId: await ultimaDe('at-1') });
    expect(aoRobo[1].corpo.mensagemId).not.toBe(aoRobo[0].corpo.mensagemId);
  });

  it('o pedido de mudança feito pelo app do iFood (CH-12): o atendente recebe o que o cliente pediu, o que já foi feito e quem responde', async () => {
    await pedido('ia-mud', { status: 'confirmado' });
    expect(await fala('ia-mud', 'Quero adicionar observação do pedido: sem cebola')).toMatchObject({ recebidas: 1, casosNovos: 1, paraOAtendente: 1, roboRespondeu: 0 });
    expect(naCozinha.map((o) => o.texto)).toEqual(['sem cebola']);
    const { corpo } = aoRobo[0];
    expect(corpo.pedido).toMatchObject({
      status: 'confirmado',
      recadoParaACozinha: 'cozinha',
      mudancaPedidaNoApp: expect.stringMatching(
        /^Às \d{2}:\d{2} o cliente pediu pelo app do iFood a observação: "sem cebola"\. O recado já está com a cozinha; a loja responde pelo app do iFood até \d{2}:\d{2}\.$/,
      ),
    });
    // O caso é o da mudança, com o prazo; a conversa não vira outro caso, e o atendente responde normalmente.
    expect(await casosDo('ia-mud')).toHaveLength(0);
    expect(await q(`select status from atendimento_chamado where tenant_id = $1 and tipo = 'mudanca'`, [T])).toEqual([{ status: 'aberto' }]);
    const chave = await chaveDe('ia-mud');
    expect(await responder(chave, 'Oi, Maria! Avisei a cozinha: sem cebola. A loja confirma pelo app do iFood.')).toMatchObject({ ok: true, enviado: true });
    expect(await doRobo('ia-mud')).toEqual([{ texto: 'Oi, Maria! Avisei a cozinha: sem cebola. A loja confirma pelo app do iFood.', estado: 'pendente', roboIa: true }]);
    // A fala seguinte da conversa leva o mesmo campo: o atendente não pergunta de novo o que o cliente já pediu.
    await fala('ia-mud', 'E dá para mandar mais guardanapo?');
    expect(aoRobo[1].corpo.pedido.mudancaPedidaNoApp).toContain('"sem cebola"');
    expect(naCozinha).toHaveLength(1);
  });

  it('uma pessoa responde pelo caso do pedido de mudança (CH-12): a resposta do atendente que chega depois não sai, a fala nova é dela, e resolvido ele volta', async () => {
    const id = await pedido('ia-mud2', { status: 'confirmado' });
    await fala('ia-mud2', 'Quero adicionar observação do pedido: sem cebola');
    await fala('ia-mud2', 'E dá para mandar mais guardanapo?');
    expect(aoRobo).toHaveLength(2);
    const [caso] = await q(`select id, mensagem from atendimento_chamado where pedido_id = $1`, [id]);
    await chatCaso.responderNaEmpresa(T, caso.id, 'Oi, Maria! Vou ver com a cozinha.', { id: ANA, perfil: 'gerente' }, 'web');
    const chave = await chaveDe('ia-mud2');
    expect(await responder(chave, 'Claro, mando mais guardanapo!')).toMatchObject({ enviado: false, motivo: 'conversa_com_a_equipe' });
    expect(await doRobo('ia-mud2')).toEqual([]);
    expect(await marcas('ia-mud2')).toHaveLength(0); // a rotina "não respondeu" não tem o que cobrar
    expect(await fala('ia-mud2', 'Tá bom, espero')).toMatchObject({ casosNovos: 0, casosSomados: 1 });
    expect(aoRobo).toHaveLength(2); // não foi ao atendente
    expect(await q(`select tipo, status, responsavel_id, mensagem from atendimento_chamado where pedido_id = $1`, [id])).toEqual([
      { tipo: 'mudanca', status: 'aberto', responsavel_id: ANA, mensagem: caso.mensagem },
    ]);
    await q(`update atendimento_chamado set status = 'resolvido', resolvido_em = now() where id = $1`, [caso.id]);
    await fala('ia-mud2', 'Vocês têm sobremesa?');
    expect(aoRobo).toHaveLength(3);
  });

  it('a resposta pelo `responder` entra na fila de saída como do robô COM a marca do atendente, e a ponte pega', async () => {
    await pedido('at-2');
    await fala('at-2', 'Vocês têm sobremesa?');
    const chave = await chaveDe('at-2');
    expect(await responder(chave, 'Oi, Maria! Temos brownie e pudim no cardápio do app.')).toEqual({ ok: true, enviado: true, enviados: ['texto'] });
    expect(await doRobo('at-2')).toEqual([{ texto: 'Oi, Maria! Temos brownie e pudim no cardápio do app.', estado: 'pendente', roboIa: true }]);
    expect(await marcas('at-2')).toHaveLength(0); // respondida: não espera mais
    const { itens } = await ponte.pegar(await entrar(delivery), { canal: 'ifood' });
    expect(itens.map((i: any) => i.texto)).toContain('Oi, Maria! Temos brownie e pudim no cardápio do app.');
    // texto longo: até 3 mensagens de até 300 letras, na ordem; opções numeradas na mesma linha
    const longo = Array.from({ length: 7 }, (_, i) => `Esta é a explicação número ${i + 1} do atendente sobre o pedido, com detalhes.`).join(' ');
    expect(await responder(chave, longo, { opcoes: [{ titulo: 'Sim' }, { titulo: 'Não' }] })).toMatchObject({ ok: true, enviado: true });
    const partes = (await doRobo('at-2')).slice(1);
    expect(partes.length).toBeGreaterThanOrEqual(2);
    expect(partes.length).toBeLessThanOrEqual(3);
    for (const p of partes) {
      expect(p.texto.length).toBeLessThanOrEqual(TEXTO_MAX);
      expect(p.roboIa).toBe(true);
      expect(p.texto).not.toMatch(/\n/);
    }
    expect(partes.map((p) => p.texto).join(' ')).toContain('1) Sim; 2) Não. Responda com o número da opção.');
    expect(partes[0].texto.startsWith('Esta é a explicação número 1')).toBe(true); // a ordem
  });

  it('com link ou telefone NADA do atendente sai: no "cadê meu pedido" vai a resposta por regras; o motivo no log, sem o texto', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    try {
      await pedido('tr-1');
      await fala('tr-1', 'Cadê meu pedido?');
      const chave = await chaveDe('tr-1');
      const r = await responder(chave, 'Seu pedido saiu! Acompanhe em https://rastreio.exemplo/abc ou me chame no (21) 99999-8888.');
      expect(r).toEqual({ ok: true, enviado: false, motivo: 'barrada_pela_plataforma', noLugar: 'resposta_por_regras' });
      const ditos = await doRobo('tr-1');
      expect(ditos).toEqual([{ texto: expect.stringMatching(/^Oi, Maria! Seu pedido saiu às \d{2}h\d{2} e já está a caminho\.$/), estado: 'pendente', roboIa: false }]);
      expect(ditos.some((d) => temContatoProibido(d.texto))).toBe(false);
      const logs = warn.mock.calls.map((c) => String(c[0]));
      expect(logs.some((l) => l.includes('barrada pela trava da plataforma'))).toBe(true);
      expect(logs.some((l) => l.includes('Cadê meu pedido') || l.includes('rastreio') || l.includes('99999'))).toBe(false);
      expect(await marcas('tr-1')).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('barrada numa conversa que não é o "cadê": o caso abre ("o atendente escreveu algo que a plataforma proíbe") e vai o "já chamei"', async () => {
    await pedido('tr-2');
    await fala('tr-2', 'O lanche veio sem o bacon');
    const chave = await chaveDe('tr-2');
    const r = await responder(chave, 'Poxa! Fala com a gente no WhatsApp que resolvemos.');
    expect(r).toEqual({ ok: true, enviado: false, motivo: 'barrada_pela_plataforma', noLugar: 'ja_chamei_a_equipe' });
    const [caso] = await casosDo('tr-2');
    expect(caso).toMatchObject({ status: 'aberto', tipo: 'chat', mensagem: 'O lanche veio sem o bacon' });
    expect(caso.detalhe.robo).toMatchObject({ motivo: expect.stringContaining('O atendente virtual escreveu algo que a plataforma proíbe'), quer: 'O lanche veio sem o bacon' });
    expect(await doRobo('tr-2')).toEqual([{ texto: CHAMEI_A_EQUIPE, estado: 'pendente', roboIa: false }]);
    expect(eventos.some((e) => e.nome === 'atendimento.novo' && e.dados.chamado.id === caso.id)).toBe(true);
  });

  it('caso aberto com a equipe = quieto: a entrada não vai ao n8n (soma no caso) e a resposta que chega não sai', async () => {
    await pedido('qt-1');
    await fala('qt-1', 'Quero falar com alguém');
    const chave = await chaveDe('qt-1');
    expect(aoRobo).toHaveLength(1);
    // a equipe assume (o caso abre por outro caminho — "Assumir a conversa", a 3ª pergunta…)
    await q(
      `insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, mensagem, detalhe) values ($1, $2, 'chat', 'ifood', 'x', $3::jsonb)`,
      [T, loja, JSON.stringify({ chat: { chave: 'ext:qt-1' } })],
    );
    expect(await responder(chave, 'Claro, Maria! Como posso ajudar?')).toEqual({ ok: true, enviado: false, motivo: 'conversa_com_a_equipe' });
    expect(await doRobo('qt-1')).toHaveLength(0);
    expect(await marcas('qt-1')).toHaveLength(0); // a equipe tem a conversa: a rotina não precisa abrir nada
    expect(await fala('qt-1', 'Alô?')).toMatchObject({ casosSomados: 1, casosNovos: 0 });
    expect(aoRobo).toHaveLength(1); // a fala nova não foi ao atendente
  });

  it(`limite: ${FALAS_DO_ATENDENTE_POR_HORA} falas do atendente no pedido na última hora — a próxima vai para a equipe (na entrada e na resposta)`, async () => {
    await pedido('lm-1');
    await fala('lm-1', 'Oi');
    const chave = await chaveDe('lm-1');
    for (let i = 0; i < FALAS_DO_ATENDENTE_POR_HORA - 1; i++) expect(await responder(chave, `Resposta ${i + 1}.`)).toMatchObject({ enviado: true });
    // a 8ª ainda sai; a 9ª, não
    expect(await responder(chave, 'Resposta 8.')).toMatchObject({ enviado: true });
    expect(await responder(chave, 'Resposta 9.')).toEqual({ ok: true, enviado: false, motivo: 'limite_por_hora', noLugar: 'ja_chamei_a_equipe' });
    const [caso] = await casosDo('lm-1');
    expect(caso.detalhe.robo.motivo).toBe(`O atendente virtual já respondeu ${FALAS_DO_ATENDENTE_POR_HORA} vezes a este pedido na última hora`);
    const ditos = await doRobo('lm-1');
    expect(ditos.filter((d) => d.roboIa)).toHaveLength(FALAS_DO_ATENDENTE_POR_HORA);
    expect(ditos[ditos.length - 1]).toMatchObject({ texto: CHAMEI_A_EQUIPE, roboIa: false });
    // na entrada: outro pedido já com 8 falas do atendente na hora não vai ao n8n
    await pedido('lm-2');
    await fala('lm-2', 'Oi');
    const k2 = await chaveDe('lm-2');
    for (let i = 0; i < FALAS_DO_ATENDENTE_POR_HORA; i++) await responder(k2, `R${i}.`);
    aoRobo.length = 0;
    expect(await fala('lm-2', 'E aí?')).toMatchObject({ casosNovos: 1 });
    expect(aoRobo).toHaveLength(0);
  });

  it('a entrega ao n8n que falha cai no robô por regras (a resposta do pedido, ou a equipe) — e a marca sai', async () => {
    n8nStatus = 502;
    await pedido('fl-1');
    expect(await fala('fl-1', 'Cadê meu pedido?')).toMatchObject({ paraOAtendente: 1 });
    expect(aoRobo).toHaveLength(1); // tentou
    expect(await doRobo('fl-1')).toEqual([{ texto: expect.stringMatching(/^Oi, Maria! Seu pedido saiu às .* 20h32\.$/), estado: 'pendente', roboIa: false }]);
    expect(await marcas('fl-1')).toHaveLength(0);
    await pedido('fl-2');
    await fala('fl-2', 'Faltou o refrigerante');
    expect((await casosDo('fl-2'))[0].detalhe.robo).toMatchObject({ motivo: 'Mensagem no chat do iFood' });
    expect((await doRobo('fl-2')).map((d) => d.texto)).toEqual([CHAMEI_A_EQUIPE]);
    expect(eventos.some((e) => e.nome === 'atendimento.novo')).toBe(true);
  });

  it('sem o robô nesta instalação (sem o endereço do n8n) ou sem cardápio ativo: o robô por regras direto, nada vai ao n8n', async () => {
    delete process.env.N8N_ROBO_WEBHOOK_URL;
    await pedido('sd-1');
    expect(await fala('sd-1', 'Cadê meu pedido?')).toMatchObject({ roboRespondeu: 1 });
    expect(aoRobo).toHaveLength(0);
    process.env.N8N_ROBO_WEBHOOK_URL = `${base}/n8n`;
    await q(`update cardapio_config set ativo = false where tenant_id = $1`, [T]);
    try {
      await pedido('sd-2');
      expect(await fala('sd-2', 'Cadê meu pedido?')).toMatchObject({ roboRespondeu: 1 });
      expect(aoRobo).toHaveLength(0);
    } finally {
      await q(`update cardapio_config set ativo = true where tenant_id = $1`, [T]);
    }
  });

  it('ninguém envia pelo canal (V88): a fala não vai ao n8n e vira caso; a resposta que chega sem ninguém para enviar também vira caso', async () => {
    await sinal({ ifood: { logado: false } });
    await pedido('ne-1');
    expect(await fala('ne-1', 'Cadê meu pedido?')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
    expect(aoRobo).toHaveLength(0);
    expect((await casosDo('ne-1'))[0].detalhe.robo.jaFez).toBe('Não respondeu: nenhum PC da ponte envia pelo chat do iFood agora');
    expect(await doRobo('ne-1')).toHaveLength(0);
    // a fala foi entregue com a ponte logada; a ponte cai antes da resposta
    await sinal();
    await pedido('ne-2');
    await fala('ne-2', 'Vocês têm sobremesa?');
    const chave = await chaveDe('ne-2');
    await sinal({ ifood: { logado: false } });
    expect(await responder(chave, 'Temos brownie!')).toEqual({ ok: true, enviado: false, motivo: 'ninguem_envia', noLugar: 'caso' });
    expect(await doRobo('ne-2')).toHaveLength(0);
    expect((await casosDo('ne-2'))[0].detalhe.robo.motivo).toBe('O atendente virtual respondeu, mas nenhum PC da ponte envia pelo chat agora');
  });

  // ───────────────────────── o "chamar atendente" com `chat:` ─────────────────────────

  it('`chamar_atendente` com chat: abre o caso de chat DESSA conversa, com o resumo e urgente; libera UM "já chamei" do robô', async () => {
    await pedido('ch-1');
    await fala('ch-1', 'O lanche veio frio');
    await fala('ch-1', 'Veio frio, que absurdo');
    const chave = await chaveDe('ch-1'); // a da conversa (a 1ª fala); o caso mostra a fala de AGORA
    const r: any = await cardapio.abrirAtendimento(
      TOK,
      { telefone: chave, tipo: 'erro', urgente: true, mensagem: 'Motivo: lanche frio (pedido 4821)\nQuer: uma solução\nJá fiz: pedi desculpas' },
      SENHA,
    );
    expect(r).toEqual({ ok: true, id: expect.any(String), prioridade: 'urgente', posicao: expect.any(Number), comAlguem: false });
    const [caso] = await casosDo('ch-1');
    expect(caso.id).toBe(r.id);
    expect(caso).toMatchObject({ tipo: 'chat', canal: 'ifood', prioridade: 'urgente', unidade_id: loja, mensagem: 'Veio frio, que absurdo' });
    expect(caso.detalhe.chat).toMatchObject({ chave: 'ext:ch-1', avisoLiberado: true, abertoPeloRobo: true });
    expect(caso.detalhe.robo).toMatchObject({ motivo: 'lanche frio (pedido 4821)', quer: 'uma solução', jaFez: 'pedi desculpas', humor: 'chateado' });
    expect(await doRobo('ch-1')).toHaveLength(0); // não manda nada sozinho: quem fala é o robô
    // o "já chamei" do robô sai UMA vez (o caso aberto cala o robô — V83)
    expect(await responder(chave, 'Poxa, Maria, sinto muito! Já chamei a equipe da loja, que responde aqui.')).toMatchObject({ enviado: true });
    expect(await responder(chave, 'Mais alguma coisa?')).toEqual({ ok: true, enviado: false, motivo: 'conversa_com_a_equipe' });
    expect((await doRobo('ch-1')).map((d) => d.roboIa)).toEqual([true]);
    // chamar de novo soma no mesmo caso (não abre outro)
    const r2: any = await cardapio.abrirAtendimento(TOK, { telefone: chave, mensagem: 'Motivo: de novo' }, SENHA);
    expect(r2.id).toBe(r.id);
    expect(await casosDo('ch-1')).toHaveLength(1);
    // V83: a conversa JÁ estava com a equipe quando ele chamou de novo — nada é liberado, o robô não fala por cima
    expect((await casosDo('ch-1'))[0].detalhe.chat.avisoLiberado).toBe(false);
    expect(await responder(chave, 'Já chamei de novo!')).toEqual({ ok: true, enviado: false, motivo: 'conversa_com_a_equipe' });
    expect((await doRobo('ch-1')).map((d) => d.roboIa)).toEqual([true]);
  });

  // A 1ª rodada da avaliação com o grupo G (23/12/2026, G7): o caso do chat nascia SEM a triagem — "faltou o refrigerante" ficava
  // Pouco urgente, enquanto no WhatsApp o mesmo problema é Urgente. Agora a mesma regra: a proposta da IA, o tipo e os sinais.
  it('`chamar_atendente` com chat: o caso nasce com a TRIAGEM (o tipo erro = Urgente, a proposta da IA, o irritado); no aberto, o nível só sobe', async () => {
    await pedido('ch-nivel', { status: 'concluido' });
    await fala('ch-nivel', 'Faltou o refrigerante');
    const chave = await chaveDe('ch-nivel');
    const resumo = 'Motivo: faltou 1× Coca lata do pedido 4821\nQuer: a Coca\nJá fiz: pedi desculpas';
    const r: any = await cardapio.abrirAtendimento(TOK, { telefone: chave, tipo: 'erro', mensagem: resumo }, SENHA);
    let [caso] = await casosDo('ch-nivel');
    expect(caso).toMatchObject({ id: r.id, tipo: 'chat', nivel: 3, nivel_ia: null, nivel_desde: null });
    // A proposta MENOS urgente não baixa o caso aberto.
    await cardapio.abrirAtendimento(TOK, { telefone: chave, tipo: 'erro', nivel: 4, porque: 'só um refrigerante', mensagem: 'Motivo: de novo' }, SENHA);
    [caso] = await casosDo('ch-nivel');
    expect(caso).toMatchObject({ nivel: 3, nivel_ia: null, nivel_desde: null });
    // A MAIS urgente sobe, com o porquê da IA e o relógio do alvo contando da subida.
    await cardapio.abrirAtendimento(TOK, { telefone: chave, tipo: 'erro', nivel: 2, porque: 'esperando a troca há 1 hora', mensagem: 'Motivo: de novo' }, SENHA);
    [caso] = await casosDo('ch-nivel');
    expect(caso).toMatchObject({ nivel: 2, nivel_ia: 2, nivel_ia_motivo: 'esperando a troca há 1 hora' });
    expect(caso.nivel_desde).not.toBeNull();
    expect(await casosDo('ch-nivel')).toHaveLength(1);

    // Sem tipo nem proposta (quer falar com alguém): Pouco urgente. O cliente chateado (urgente): Muito urgente, pelo sinal.
    await pedido('ch-nivel-2', { status: 'concluido' });
    await fala('ch-nivel-2', 'Quero falar com alguém da loja');
    await cardapio.abrirAtendimento(TOK, { telefone: await chaveDe('ch-nivel-2'), mensagem: 'Motivo: quer falar com a loja' }, SENHA);
    expect((await casosDo('ch-nivel-2'))[0]).toMatchObject({ nivel: 4 });
    await pedido('ch-nivel-3', { status: 'concluido' });
    await fala('ch-nivel-3', 'Que absurdo, veio tudo errado');
    await cardapio.abrirAtendimento(TOK, { telefone: await chaveDe('ch-nivel-3'), tipo: 'erro', urgente: true, mensagem: 'Motivo: veio errado' }, SENHA);
    const [irritado] = await casosDo('ch-nivel-3');
    expect(irritado).toMatchObject({ nivel: 2, prioridade: 'urgente' });
    expect(irritado.sinais.map((s: any) => s.codigo)).toContain('cliente_irritado');
  });

  it('`chamar_atendente` com chat: de outra empresa (o token do cardápio) ou fala que não existe = 401; sem a senha = 401', async () => {
    await pedido('ch-2');
    await fala('ch-2', 'Oi');
    const chave = await chaveDe('ch-2');
    await expect(cardapio.abrirAtendimento(TOK2, { telefone: chave }, SENHA)).rejects.toThrow(UnauthorizedException);
    await expect(cardapio.abrirAtendimento(TOK, { telefone: chaveDoChat(randomUUID()) }, SENHA)).rejects.toThrow(UnauthorizedException);
    await expect(cardapio.abrirAtendimento(TOK, { telefone: chave }, 'errada')).rejects.toThrow(UnauthorizedException);
    expect(await casosDo('ch-2')).toHaveLength(0);
  });

  it('`chamar_atendente` com chat: fora do horário da equipe o caso nasce RECADO e o paraOCliente passa na trava da plataforma', async () => {
    const FUSO = 'America/Sao_Paulo';
    const daqui3 = new Date(Date.now() + 3 * 86_400_000);
    const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: FUSO, weekday: 'short' }).format(daqui3));
    await q(`update robo_config set equipe_atende = 'loja', equipe_fora_texto = 'Chama no WhatsApp! Voltamos {volta}.' where tenant_id = $1`, [T]);
    await q(`update cardapio_config set horarios = $2::jsonb where tenant_id = $1`, [T, JSON.stringify([{ dia, ativo: true, abre: '10:00', fecha: '11:00' }])]);
    try {
      await pedido('ch-3', { status: 'concluido' });
      await fala('ch-3', 'Não chegou nada');
      const chave = await chaveDe('ch-3');
      const r: any = await cardapio.abrirAtendimento(TOK, { telefone: chave, mensagem: 'Motivo: não chegou' }, SENHA);
      expect(r).toMatchObject({ ok: true, foraDoHorario: true, comAlguem: false, posicao: null, equipeVolta: expect.any(String) });
      expect(r.paraOCliente).toMatch(/^Nossa equipe volta /); // a frase da loja tinha "WhatsApp": vai a padrão
      expect(temContatoProibido(r.paraOCliente)).toBe(false);
      expect((await casosDo('ch-3'))[0].detalhe.recado).toBeTruthy();
      // o recado não cala o robô: a resposta dele sai
      expect(await responder(chave, r.paraOCliente)).toMatchObject({ enviado: true });
    } finally {
      await q(`update robo_config set equipe_atende = 'sempre', equipe_fora_texto = null where tenant_id = $1`, [T]);
      await q(`update cardapio_config set horarios = '[]'::jsonb where tenant_id = $1`, [T]);
    }
  });

  // ───────────────────────── as ferramentas com `chat:` ─────────────────────────

  it('as consultas leem a loja de verdade pela chave chat:; as instruções são as do chat', async () => {
    await pedido('fe-1');
    await fala('fe-1', 'Oi');
    const chave = await chaveDe('fe-1');
    expect(await cardapio.tokenDaLojaDoRobo(SENHA, chave)).toBe(TOK);
    await expect(cardapio.tokenDaLojaDoRobo(SENHA, chaveDoChat(randomUUID()))).rejects.toThrow(NotFoundException);
    await expect(cardapio.tokenDaLojaDoRobo('errada', chave)).rejects.toThrow(UnauthorizedException);
    const ins: any = await consultas.instrucoes('1', chave, undefined, undefined, SENHA);
    expect(ins).toMatchObject({ versao: VERSAO_DO_CHAT, canal: 'chat', plataforma: 'ifood' });
    expect(ins.texto).toContain('Você atende os clientes da Burger da Praça no chat do iFood');
    // o perfil do canal `chat` entra nas instruções dele
    await q(`update robo_config set atendente_perfis = $2::jsonb where tenant_id = $1`, [T, JSON.stringify({ chat: { perfil: 'objetivo' } })]);
    expect(((await consultas.instrucoes('1', chave, undefined, undefined, SENHA)) as any).texto).toContain('OBJETIVO');
    await q(`update robo_config set atendente_perfis = '{}'::jsonb where tenant_id = $1`, [T]);
  });

  it('pedidos / situação do pedido com chat: = o pedido DA conversa (nunca pelos dígitos); pedido, link, envio e mídia recusam', async () => {
    const pid = await pedido('fe-2');
    await fala('fe-2', 'Oi');
    const chave = await chaveDe('fe-2');
    const wa = new WhatsappService(db);
    const lista: any[] = await wa.pedidosPorTelefoneBot(chave, SENHA, chave);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ displayId: '4821', status: 'despachado', maisRecente: true, statusTexto: expect.stringContaining('Situação do pedido: saiu para entrega') });
    expect(await q(`select id from pedido_externo where id = $1`, [pid])).toHaveLength(1);
    expect(await wa.statusPedidoBot(chave, SENHA, chave, '9999')).toMatchObject({ encontrado: true, numero: '4821', status: 'despachado' });
    expect(await wa.pedidosPorTelefoneBot(chaveDoChat(randomUUID()), SENHA, chaveDoChat(randomUUID()))).toEqual([]);
    await expect(wa.resolver(chave, SENHA)).rejects.toThrow(NotFoundException);
    // as rotas do pedido: a recusa de regra que o robô entende (200, ok: false)
    expect(await pedidoCtl.ver({ instancia: chave }, SENHA)).toEqual(RESPOSTA_DO_PEDIDO_NO_CHAT);
    expect(await pedidoCtl.itens({ acao: 'adicionar', produto: 'X' }, { instancia: chave }, SENHA)).toEqual(RESPOSTA_DO_PEDIDO_NO_CHAT);
    expect(await pedidoCtl.registrar({}, { instancia: chave }, SENHA)).toEqual(RESPOSTA_DO_PEDIDO_NO_CHAT);
    await expect(pedidoCtl.ver({ instancia: chave }, 'errada')).rejects.toThrow(UnauthorizedException);
    await expect(pedidoCtl.ver({ instancia: chaveDoChat(randomUUID()) }, SENHA)).rejects.toThrow(NotFoundException);
    // o link do cliente, o envio pela API oficial e a mídia
    await expect(clienteSvc.criarLink(TOK, { telefone: chave }, SENHA)).rejects.toThrow(BadRequestException);
    expect(await q(`select 1 from cliente where tenant_id = $1`, [T])).toHaveLength(0);
    const cloud = new WhatsappCloudService(db);
    await expect(cloud.enviarPeloBot(SENHA, 'pid-1', chave, 'oi')).rejects.toThrow(RECUSA_NO_CHAT);
    await expect(cloud.enviarTemplatePeloBot(SENHA, 'pid-1', chave, 'modelo', 'pt_BR', [])).rejects.toThrow(RECUSA_NO_CHAT);
    const comWhatsapp = new RoboRespostaService(db, wa, cloud);
    await expect(comWhatsapp.midia(SENHA, { instancia: chave, mensagemId: 'abcdef123' })).rejects.toThrow(NotFoundException);
  });

  // ───────────────────────── a rotina "o atendente virtual não respondeu" ─────────────────────────

  it('a rotina: a fala entregue há mais de 2 min sem resposta vira caso + "já chamei" (uma vez só); a de agora espera', async () => {
    await pedido('ro-1');
    await fala('ro-1', 'Quero trocar a bebida');
    await pedido('ro-2');
    await fala('ro-2', 'Oi, tudo bem?'); // entregue agora: ainda espera
    await q(`update chat_plataforma_msg set robo_entregue_em = now() - interval '3 minutes' where tenant_id = $1 and pedido_externo = 'ro-1' and robo_entregue_em is not null`, [T]);
    expect(await ponte.semRespostaDoAtendente()).toBe(1);
    const [caso] = await casosDo('ro-1');
    expect(caso).toMatchObject({ tipo: 'chat', status: 'aberto', mensagem: 'Quero trocar a bebida' });
    expect(caso.detalhe.robo).toMatchObject({ motivo: 'O atendente virtual não respondeu', quer: 'Quero trocar a bebida' });
    expect((await doRobo('ro-1')).map((d) => d.texto)).toEqual([CHAMEI_A_EQUIPE]);
    expect(await marcas('ro-1')).toHaveLength(0);
    expect(await casosDo('ro-2')).toHaveLength(0);
    expect(await marcas('ro-2')).toHaveLength(1);
    // de novo: nada novo
    expect(await ponte.semRespostaDoAtendente()).toBe(0);
    expect(await casosDo('ro-1')).toHaveLength(1);
    // duas rodadas ao mesmo tempo (duas réplicas) sobre a mesma marca: UM caso e UM "já chamei" (a trava e o id da chave)
    await pedido('ro-1b');
    await fala('ro-1b', 'Quero cancelar');
    await q(`update chat_plataforma_msg set robo_entregue_em = now() - interval '3 minutes' where tenant_id = $1 and pedido_externo = 'ro-1b' and robo_entregue_em is not null`, [T]);
    const [a, b] = await Promise.all([ponte.semRespostaDoAtendente(), ponte.semRespostaDoAtendente()]);
    expect(a + b).toBe(1);
    expect(await casosDo('ro-1b')).toHaveLength(1);
    expect((await doRobo('ro-1b')).map((d) => d.texto)).toEqual([CHAMEI_A_EQUIPE]);
  });

  it('a rotina: o impasse do banco desfaz a transação, ela repete inteira e abre UM caso com UM "já chamei" (V93)', async () => {
    await pedido('ro-imp');
    await fala('ro-imp', 'Quero falar com alguém');
    await q(`update chat_plataforma_msg set robo_entregue_em = now() - interval '3 minutes' where tenant_id = $1 and pedido_externo = 'ro-imp' and robo_entregue_em is not null`, [T]);
    // A 1ª transação faz TODO o trabalho e cai no fim, como o Postgres derruba a vítima: nada dela pode ficar gravado.
    let caiu = false;
    const avisos: string[] = [];
    const comImpasse = Object.create(db);
    comImpasse.transaction = (fn: any) =>
      db.transaction(async (tx: any) => {
        const r = await fn(tx);
        if (!caiu) {
          caiu = true;
          throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
        }
        return r;
      });
    const abertos = await semRespostaDoAtendente(comImpasse, undefined, { warn: (m: string) => void avisos.push(m) });
    expect(caiu).toBe(true);
    expect(abertos).toBeGreaterThanOrEqual(1);
    expect(await casosDo('ro-imp')).toHaveLength(1);
    expect((await doRobo('ro-imp')).map((d) => d.texto)).toEqual([CHAMEI_A_EQUIPE]);
    expect(await marcas('ro-imp')).toHaveLength(0);
    expect(avisos.some((a) => a.includes('impasse no banco'))).toBe(true);
  });

  it('a rotina pega a fala que espera mesmo com mais de 100 marcas que NÃO esperam na frente (V84), e limpa todas', async () => {
    // 110 conversas com a marca velha mas já respondidas (o robô respondeu depois) — puláveis, MAIS VELHAS que a que espera
    const ids: string[] = [];
    for (let i = 0; i < 110; i++) ids.push(`pl-${i}`);
    await q(
      `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_externo, pedido_numero, cliente_nome, direcao, autor, texto, estado, robo_entregue_em, criado_em)
       select $1, $2, 'ifood', x, '1', 'Zé', 'entrada', 'cliente', 'oi', 'recebida', now() - interval '10 minutes', now() - interval '11 minutes'
         from unnest($3::text[]) x`,
      [T, loja, ids],
    );
    await q(
      `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_externo, pedido_numero, cliente_nome, direcao, autor, texto, estado, robo_ia, criado_em)
       select $1, $2, 'ifood', x, '1', 'Zé', 'saida', 'robo', 'olá', 'enviada', true, now() - interval '9 minutes'
         from unnest($3::text[]) x`,
      [T, loja, ids],
    );
    await pedido('ro-3');
    await fala('ro-3', 'Cadê o troco?');
    await q(`update chat_plataforma_msg set robo_entregue_em = now() - interval '3 minutes' where tenant_id = $1 and pedido_externo = 'ro-3' and robo_entregue_em is not null`, [T]);
    expect(await ponte.semRespostaDoAtendente()).toBe(1);
    expect(await casosDo('ro-3')).toHaveLength(1);
    expect(Number((await q(`select count(*)::int as n from chat_plataforma_msg where tenant_id = $1 and robo_entregue_em is not null and pedido_externo like 'pl-%'`, [T]))[0].n)).toBe(0);
    await q(`delete from chat_plataforma_msg where tenant_id = $1 and pedido_externo like 'pl-%'`, [T]);
  });

  it('a rotina com a ponte desligada: não abre caso e a marca sai; no servidor da loja, não roda', async () => {
    await pedido('ro-4');
    await fala('ro-4', 'Oi');
    await q(`update chat_plataforma_msg set robo_entregue_em = now() - interval '3 minutes' where tenant_id = $1 and pedido_externo = 'ro-4' and robo_entregue_em is not null`, [T]);
    process.env.EDGE_MODE = 'true';
    expect(await ponte.semRespostaDoAtendente()).toBe(0);
    expect(await marcas('ro-4')).toHaveLength(1);
    delete process.env.EDGE_MODE;
    await ajustar({ ligada: false });
    await ponte.semRespostaDoAtendente();
    expect(await casosDo('ro-4')).toHaveLength(0);
    expect(await marcas('ro-4')).toHaveLength(0);
  });

  // ───────────────────────── o teste do atendente com o canal `chat` ─────────────────────────

  it('o teste do atendente com canal chat: guardado como WhatsApp + plataforma; o corpo, as instruções, a trava e o chamar simulado', async () => {
    const ana = { tenantId: T, colaboradorId: ANA, categoria: 'gerente', nome: 'Ana' } as any;
    const criado = await treino.criarTeste(ana, { canal: 'chat' });
    expect(criado).toMatchObject({ canal: 'chat', foraDoHorario: false, mensagens: [] });
    expect((await q(`select canal, plataforma from atendente_teste where id = $1`, [criado.id]))[0]).toEqual({ canal: 'whatsapp', plataforma: 'ifood' });
    expect((await treino.verTeste(ana, criado.id)).canal).toBe('chat');
    aoRobo.length = 0;
    expect(await treino.mandarMensagem(ana, criado.id, { texto: 'Cadê meu pedido?' })).toMatchObject({ entregue: true });
    expect(aoRobo[0].corpo).toMatchObject({ provedor: 'instagram', instancia: chaveDoTeste(criado.id), de: chaveDoTeste(criado.id), plataforma: 'ifood', pedido: null, conversa: null });
    const ins: any = await consultas.instrucoes('1', chaveDoTeste(criado.id), undefined, undefined, SENHA);
    expect(ins).toMatchObject({ canal: 'chat', versao: VERSAO_DO_CHAT });
    expect(ins.texto).toContain('ESTA É UMA CONVERSA DE TESTE DA LOJA');
    // a trava: com link, a linha do robô fica (o gerente vê o que ele escreveu) e o sistema diz que o iFood barraria
    await resposta.responder(SENHA, { instancia: chaveDoTeste(criado.id), para: chaveDoTeste(criado.id), texto: 'Veja em www.loja.com.br' } as any);
    let msgs = (await treino.verTeste(ana, criado.id)).mensagens;
    expect(msgs.slice(-2)).toEqual([
      expect.objectContaining({ autor: 'robo', texto: 'Veja em www.loja.com.br' }),
      expect.objectContaining({ autor: 'sistema', simulado: { tipo: 'plataforma', detalhe: 'contato' }, texto: expect.stringContaining('O iFood barraria esta resposta') }),
    ]);
    // texto longo: as partes que sairiam
    const longo = Array.from({ length: 6 }, (_, i) => `Frase ${i + 1} do atendente, explicando com calma o que aconteceu com o pedido.`).join(' ');
    await resposta.responder(SENHA, { instancia: chaveDoTeste(criado.id), para: chaveDoTeste(criado.id), texto: longo } as any);
    msgs = (await treino.verTeste(ana, criado.id)).mensagens;
    const partes = msgs.filter((m) => m.autor === 'robo').slice(1);
    expect(partes.length).toBeGreaterThanOrEqual(2);
    for (const p of partes) expect(p.texto.length).toBeLessThanOrEqual(TEXTO_MAX);
    // o chamar atendente simulado: como caso de chat, nada de verdade é aberto
    const sim: any = await cardapio.abrirAtendimento(TOK, { telefone: chaveDoTeste(criado.id), tipo: 'fornecedor', mensagem: 'Motivo: teste' }, SENHA);
    expect(sim).toMatchObject({ ok: true, prioridade: 'normal' });
    expect(sim.paraOResponsavel).toBeUndefined(); // os assuntos não se aplicam no chat
    msgs = (await treino.verTeste(ana, criado.id)).mensagens;
    expect(msgs[msgs.length - 1]).toMatchObject({ autor: 'sistema', texto: expect.stringContaining('abriria o caso do chat do iFood para a equipe') });
    expect(await q(`select 1 from atendimento_chamado where tenant_id = $1`, [T])).toHaveLength(0);
  });

  // ───────────────────────── a loja conversando e as falas em pedaços (10/11/2026, pedido 1948) ─────────────────────────

  /** Uma fala da LOJA lida pela ponte (escrita no Gestor do iFood). */
  const daLoja = async (ext: string, texto: string) =>
    ponte.receber(await entrar(delivery), {
      mensagens: [{ canal: 'ifood', id: `lj-${++n}-${randomUUID().slice(0, 6)}`, pedido: { externo: ext }, autor: 'loja', texto }],
    });
  /** Só grava o lote (sem esperar a entrega ao atendente). */
  const soReceber = async (ext: string, texto: string) =>
    ponte.receber(await entrar(delivery), {
      mensagens: [{ canal: 'ifood', id: `pc-${++n}-${randomUUID().slice(0, 6)}`, pedido: { externo: ext }, cliente: 'Maria S.', autor: 'cliente', texto }],
    });
  const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('a loja escreveu pelo Gestor: a fala do cliente NÃO vai ao atendente nem abre caso (quem conversa já vê); fora da pausa da loja, volta', async () => {
    await pedido('lf-1');
    await daLoja('lf-1', 'Oi, o entregador está no local, pode descer?');
    const r = await fala('lf-1', 'já');
    expect(r).toMatchObject({ recebidas: 1, casosNovos: 0, casosSomados: 0, roboRespondeu: 0 });
    expect(r).not.toHaveProperty('paraOAtendente');
    expect(aoRobo).toHaveLength(0);
    expect(await casosDo('lf-1')).toHaveLength(0);
    expect(await doRobo('lf-1')).toHaveLength(0);
    expect(await marcas('lf-1')).toHaveLength(0);
    // a pausa da loja é a do robô (`pausa_minutos`, a mesma do WhatsApp): passada, o atendente volta a responder
    await q(`update robo_config set pausa_minutos = 10 where tenant_id = $1`, [T]);
    await q(`update chat_plataforma_msg set criado_em = now() - interval '15 minutes' where tenant_id = $1 and pedido_externo = 'lf-1' and autor = 'loja'`, [T]);
    try {
      expect(await fala('lf-1', 'Alguém aí?')).toMatchObject({ paraOAtendente: 1 });
      expect(aoRobo).toHaveLength(1);
    } finally {
      await q(`update robo_config set pausa_minutos = 60 where tenant_id = $1`, [T]);
    }
  });

  it('a equipe pelo REGEM (caso resolvido) não cala — o caso é que cala (09/11); o ENTREGADOR pelo app, também não; o ECO do Regem, não', async () => {
    await pedido('lf-2');
    await q(
      `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_externo, direcao, autor, autor_id, texto, estado)
       values ($1, $2, 'ifood', 'lf-2', 'saida', 'equipe', $3, 'Oi, Maria! Já vou ver para você.', 'enviada')`,
      [T, loja, ANA],
    );
    // sem caso aberto (resolvido), a fala do cliente não fica sem ninguém: o atendente responde
    expect(await fala('lf-2', 'Tem sobremesa?')).toMatchObject({ paraOAtendente: 1 });
    expect(aoRobo).toHaveLength(1);
    aoRobo.length = 0;
    // o entregador escreveu há 20 min (fora dos 15 min dele, dentro dos 60 da loja): o atendente responde
    const pedEnt = await pedido('lf-3');
    await q(`update pedido_externo set entregador_id = $2 where id = $1`, [pedEnt, ANA]);
    await q(
      `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_id, pedido_externo, direcao, autor, autor_id, texto, estado, criado_em)
       values ($1, $2, 'ifood', $3, 'lf-3', 'saida', 'equipe', $4, 'Entregador: estou chegando', 'enviada', now() - interval '20 minutes')`,
      [T, loja, pedEnt, ANA],
    );
    expect(await fala('lf-3', 'Cadê meu pedido?')).toMatchObject({ paraOAtendente: 1 });
    expect(aoRobo).toHaveLength(1);
    // o eco: a resposta do atendente sai; a ponte relê a mensagem enviada como "da loja" (com outro espaçamento) — não cala
    await pedido('lf-4');
    await fala('lf-4', 'Oi');
    const chave = await chaveDe('lf-4');
    expect(await responder(chave, 'Oi, Maria!  Em que posso ajudar?')).toMatchObject({ enviado: true });
    await daLoja('lf-4', ' Oi, Maria! Em que posso ajudar? ');
    expect(await fala('lf-4', 'Vem com sachê?')).toMatchObject({ paraOAtendente: 1 });
    expect(aoRobo.map((a) => a.corpo.texto)).toEqual(['Cadê meu pedido?', 'Oi', 'Vem com sachê?']);
  });

  it('a resposta do atendente que chega DEPOIS de a loja falar não sai (a_loja_esta_conversando), sem caso, e a marca sai', async () => {
    await pedido('lf-5');
    await fala('lf-5', 'O entregador está aqui?');
    const chave = await chaveDe('lf-5');
    expect(await marcas('lf-5')).toHaveLength(1);
    await daLoja('lf-5', 'ok avisei ao entregador');
    expect(await responder(chave, 'Oi, Maria! Seu pedido já saiu.')).toEqual({ ok: true, enviado: false, motivo: 'a_loja_esta_conversando' });
    expect(await doRobo('lf-5')).toHaveLength(0);
    expect(await casosDo('lf-5')).toHaveLength(0);
    expect(await marcas('lf-5')).toHaveLength(0);
  });

  it('a resposta do robô que esperava na FILA fica velha quando a loja fala depois: o `pegar` cancela; a de depois da loja e o eco não', async () => {
    // a fila só com o que este teste põe (o `pegar` leva até 10 por vez)
    await q(`update chat_plataforma_msg set estado = 'cancelada' where tenant_id = $1 and direcao = 'saida' and estado in ('pendente', 'enviando')`, [T]);
    await pedido('lf-6');
    await fala('lf-6', 'Oi');
    expect(await responder(await chaveDe('lf-6'), 'Oi, Maria! Em que posso ajudar?')).toMatchObject({ enviado: true });
    await daLoja('lf-6', 'Maria, o entregador já está no seu portão');
    const { itens } = await ponte.pegar(await entrar(delivery), { canal: 'ifood' });
    expect(itens.filter((i: any) => i.pedidoExterno === 'lf-6')).toHaveLength(0);
    expect(await q(`select estado, erro from chat_plataforma_msg where tenant_id = $1 and pedido_externo = 'lf-6' and autor = 'robo'`, [T])).toEqual([
      { estado: 'cancelada', erro: ERRO_A_LOJA_FALOU },
    ]);
    // a resposta criada DEPOIS da fala da loja segue; e o eco de uma resposta anterior (relida como "da loja") não a cancela
    await pedido('lf-7');
    await daLoja('lf-7', 'Oi, Maria!');
    await q(`update chat_plataforma_msg set criado_em = now() - interval '2 minutes' where tenant_id = $1 and pedido_externo = 'lf-7'`, [T]);
    await q(
      `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_externo, direcao, autor, texto, estado, criado_em)
       values ($1, $2, 'ifood', 'lf-7', 'saida', 'robo', 'Primeira resposta.', 'enviada', now() - interval '1 minute'),
              ($1, $2, 'ifood', 'lf-7', 'saida', 'robo', 'Segunda resposta.', 'pendente', now() - interval '30 seconds')`,
      [T, loja],
    );
    await daLoja('lf-7', 'Primeira resposta.');
    const r2 = await ponte.pegar(await entrar(delivery), { canal: 'ifood' });
    expect(r2.itens.map((i: any) => i.texto)).toEqual(['Segunda resposta.']);
    // na fila, a equipe pelo Regem depois da resposta também a deixa velha; o entregador do pedido, não
    const pedEnt = await pedido('lf-8');
    await q(`update pedido_externo set entregador_id = $2 where id = $1`, [pedEnt, ANA]);
    const [{ id: outra }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, status) values ($1, 'Bia', $2, 'ativo') returning id`, [T, loja]);
    await q(
      `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_id, pedido_externo, direcao, autor, autor_id, texto, estado, criado_em)
       values ($1, $2, 'ifood', $3, 'lf-8', 'saida', 'robo', null, 'Resposta velha.', 'pendente', now() - interval '1 minute'),
              ($1, $2, 'ifood', $3, 'lf-8', 'saida', 'equipe', $4, 'Entregador: chegando', 'enviada', now() - interval '30 seconds')`,
      [T, loja, pedEnt, ANA],
    );
    expect((await ponte.pegar(await entrar(delivery), { canal: 'ifood' })).itens.map((i: any) => i.texto)).toEqual(['Resposta velha.']);
    await q(`update chat_plataforma_msg set estado = 'pendente', ponte_id = null, vence_em = null where tenant_id = $1 and texto = 'Resposta velha.'`, [T]);
    await q(
      `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_id, pedido_externo, direcao, autor, autor_id, texto, estado)
       values ($1, $2, 'ifood', $3, 'lf-8', 'saida', 'equipe', $4, 'Oi, Maria, aqui é a Bia da loja.', 'enviada')`,
      [T, loja, pedEnt, outra],
    );
    expect((await ponte.pegar(await entrar(delivery), { canal: 'ifood' })).itens).toEqual([]);
    expect((await q(`select estado from chat_plataforma_msg where tenant_id = $1 and texto = 'Resposta velha.'`, [T]))[0].estado).toBe('cancelada');
  });

  it('as falas em PEDAÇOS (lotes separados, como no pedido 1948) vão JUNTAS ao atendente numa entrega só, com as marcas de todas', async () => {
    process.env.ROBO_JUNTAR_CHAT_MS = '400';
    await pedido('jt-1');
    await pedido('jt-2');
    for (const t of ['Oi', 'meu pedido veio', 'sem o refri']) {
      await soReceber('jt-1', t);
      await espera(60);
    }
    await soReceber('jt-2', 'Outra conversa');
    await soReceber('jt-1', 'e sem o sachê');
    expect(aoRobo).toHaveLength(0); // ainda juntando
    await ponte.esperarEntregas();
    expect(aoRobo).toHaveLength(2); // uma por conversa
    const j1 = aoRobo.find((a) => a.corpo.texto.startsWith('Oi'))!.corpo;
    expect(j1).toMatchObject({ texto: 'Oi\nmeu pedido veio\nsem o refri\ne sem o sachê', mensagemId: await ultimaDe('jt-1'), mensagensJuntadas: 4 });
    expect(j1.instancia).toBe(await chaveDe('jt-1'));
    expect(aoRobo.find((a) => a.corpo.texto === 'Outra conversa')!.corpo).not.toHaveProperty('mensagensJuntadas');
    expect(await marcas('jt-1')).toHaveLength(4);
    // a resposta (uma) tira todas as marcas
    expect(await responder(j1.instancia, 'Oi, Maria! Vou ver o refri e o sachê.')).toMatchObject({ enviado: true });
    expect(await marcas('jt-1')).toHaveLength(0);
  });

  it('a entrega juntada que falha: TODAS as marcas saem e as falas seguem o robô por regras (um caso, um "já chamei")', async () => {
    process.env.ROBO_JUNTAR_CHAT_MS = '300';
    n8nStatus = 502;
    await pedido('jt-3');
    await soReceber('jt-3', 'Faltou');
    await espera(50);
    await soReceber('jt-3', 'o refrigerante');
    await ponte.esperarEntregas();
    expect(aoRobo).toHaveLength(1);
    expect(aoRobo[0].corpo.texto).toBe('Faltou\no refrigerante');
    expect(await marcas('jt-3')).toHaveLength(0);
    expect(await casosDo('jt-3')).toHaveLength(1);
    expect((await doRobo('jt-3')).map((d) => d.texto)).toEqual([CHAMEI_A_EQUIPE]);
  });

  // ───────────────────────── os ajustes e a tela ─────────────────────────

  it('os ajustes: `roboModo` lido e gravado campo a campo, com auditoria; valor inválido recusado ANTES de gravar; só gerente e presidente', async () => {
    await ajustar({ modo: 'regras' });
    const user = { tenantId: T, colaboradorId: ANA, categoria: 'gerente' } as any;
    expect((await ajustes.ajustes(T, loja)).roboModo).toBe('regras');
    await expect(ajustes.conferir(user, loja, { roboModo: 'ia' })).rejects.toThrow('Quem responde no chat: escolha "Frases prontas" ou "Atendente virtual".');
    await expect(ajustes.salvar(user, loja, { roboModo: 'ia', ligada: false })).rejects.toThrow(BadRequestException);
    expect((await q(`select chat_robo_modo, chat_ponte_ligada from robo_config where tenant_id = $1`, [T]))[0]).toEqual({ chat_robo_modo: 'regras', chat_ponte_ligada: true });
    const depois = await ajustes.salvar(user, loja, { roboModo: 'atendente' });
    expect(depois.roboModo).toBe('atendente');
    expect(auditados.find((a) => a.acao === 'ponte_do_chat_ajustada')?.detalhe).toEqual({ chat_robo_modo: 'atendente' });
    // RBAC no servidor: as rotas dos ajustes são só de gerente e presidente
    for (const metodo of ['ajustes', 'salvarAjustes'])
      expect(Reflect.getMetadata(ROLES_KEY, (AtendimentoController.prototype as any)[metodo])).toEqual(['presidente', 'gerente']);
  });

  it('a conversa do caso (`GET /atendimento/:id/chat`): cada mensagem traz `roboIa` — só a fala do atendente virtual é true', async () => {
    await pedido('tl-1');
    await fala('tl-1', 'Oi');
    const chave = await chaveDe('tl-1');
    await responder(chave, 'Oi, Maria! Em que posso ajudar?');
    const r: any = await cardapio.abrirAtendimento(TOK, { telefone: chave, mensagem: 'Motivo: quer falar com alguém' }, SENHA);
    const conversa = await chatCaso.conversaDaEmpresa(T, r.id);
    expect(conversa.mensagens.map((m) => [m.autor, m.roboIa])).toEqual([
      ['cliente', false],
      ['robo', true],
    ]);
  });

  // ───────────────────────── o canal que parou de enviar, a resposta que não saiu e a triagem ao nascer (24/12/2026) ─────────────────────────

  describe('o canal que parou de enviar (ERR-1942), a resposta que não saiu (ERR-1944) e a triagem do caso que nasce no chat', () => {
    const FALHA = 'o resumo do pedido não abriu';
    type Saida = {
      canal?: string;
      autor?: string;
      autorId?: string | null;
      motivo?: string | null;
      texto?: string;
      estado?: string;
      erro?: string | null;
      /** Escrita há tantos minutos; `enviadaHa`: entregue ao cliente há tantos (padrão: na hora). */
      ha?: number;
      enviadaHa?: number;
      pedidoId?: string | null;
      unidade?: string | null;
      empresa?: string;
    };
    /** Uma mensagem do Regem ao cliente, no passado e no estado em que a ponte a deixou (por padrão, falhou). */
    const saida = async (ext: string, o: Saida = {}): Promise<string> => {
      const estado = o.estado ?? 'falhou';
      const ha = o.ha ?? 10;
      const [{ id }] = await q(
        `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_id, pedido_externo, pedido_numero, cliente_nome, direcao, autor,
                                          autor_id, motivo, texto, estado, erro, criado_em, enviado_em)
         values ($1, $2, $3, $4, $5, '4821', 'Maria S.', 'saida', $6, $7, $8, $9, $10, $11,
                 now() - make_interval(mins => $12::int), now() - make_interval(mins => $13::int)) returning id`,
        [
          o.empresa ?? T,
          o.unidade === undefined ? loja : o.unidade,
          o.canal ?? 'ifood',
          o.pedidoId ?? null,
          ext,
          o.autor ?? 'robo',
          o.autorId ?? null,
          o.motivo ?? null,
          o.texto ?? 'Seu pedido saiu às 20h10.',
          estado,
          o.erro !== undefined ? o.erro : estado === 'falhou' ? FALHA : null,
          ha,
          estado === 'enviada' ? (o.enviadaHa ?? ha) : null,
        ],
      );
      return id;
    };
    /** Uma fala lida no chat há tantos minutos: do cliente, ou da loja (escrita no Gestor, ou o eco de uma mensagem do Regem). */
    const lida = (ext: string, texto: string, ha: number, autor: 'cliente' | 'loja' = 'cliente') =>
      q(
        `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_externo, pedido_numero, cliente_nome, direcao, autor, texto, estado, criado_em)
         values ($1, $2, 'ifood', $3, '4821', 'Maria S.', 'entrada', $4, $5, 'recebida', now() - make_interval(mins => $6::int))`,
        [T, loja, ext, autor, texto, ha],
      );
    /** A ponte da loja logada nos dois canais, respondendo sem parar há tantos minutos. */
    const ponteHa = (min: number) =>
      q(
        `update chat_ponte set visto_em = now(), pausada_em = null,
                plataformas = (select jsonb_object_agg(c, jsonb_build_object('logado', true, 'desde', now() - make_interval(mins => $2::int)))
                                 from unnest(array['ifood', '99food']) c)
          where tenant_id = $1`,
        [T, min],
      );
    const mudos = () => canaisMudos(db, { empresas: [T] });
    /** Três mensagens de duas conversas que não saíram: o canal está mudo. */
    const emudecer = async (o: Saida = {}) => {
      await saida('calou-1', { ha: 30, ...o });
      await saida('calou-1', { ha: 25, ...o });
      await saida('calou-2', { ha: 20, ...o });
    };
    const novosNaTela = () => eventos.filter((e) => e.nome === 'atendimento.novo').map((e) => e.dados.chamado.id);
    const casosDaEmpresa = () => q(`select id from atendimento_chamado where tenant_id = $1`, [T]);

    beforeAll(async () => {
      // O "pedido atrasado" da triagem lê a 347 (só da nuvem). Só se faltar: outras specs a aplicam no banco dividido (ERR-539).
      const [{ falta }] = await q(`select to_regclass(current_schema() || '.pedido_aviso_atraso') is null as falta`);
      if (falta) await aplicar('347_aviso_de_atraso.sql');
      // Os avisos do Mister (também só da nuvem): o episódio aberto alonga a leitura do canal mudo.
      const [{ semAvisos }] = await q(`select to_regclass(current_schema() || '.mister_aviso') is null as "semAvisos"`);
      if (semAvisos) await aplicar('419_mister_avisos.sql');
    });
    beforeEach(async () => {
      await q(`delete from chat_plataforma_msg where tenant_id = any($1::uuid[])`, [[T, T2]]);
      await ponteHa(60);
    });

    // ─────────── a regra do canal mudo ───────────

    it('mudo = 3 mensagens de 2 conversas que não saíram; de uma conversa só, não; a que sai zera a conta', async () => {
      expect(await mudos()).toEqual([]);
      await saida('mu-1', { ha: 30 });
      await saida('mu-1', { ha: 29 });
      await saida('mu-1', { ha: 28 });
      expect(await mudos()).toEqual([]); // o robô manda até 3 partes por resposta: uma conversa não é o canal
      await saida('mu-2', { ha: 20, erro: 'o último motivo' });
      const [m, ...resto] = await mudos();
      expect(resto).toEqual([]);
      expect(m).toMatchObject({ tenantId: T, unidadeId: loja, canal: 'ifood', falhas: 4, erro: 'o último motivo' });
      expect(Math.round((Date.now() - m.desde.getTime()) / 60_000)).toBe(30);
      expect(await canalMudo(db, T, loja, 'ifood')).toBe(true);
      expect(await canalMudo(db, T, loja, '99food')).toBe(false);
      // A que SAI agora, mesmo escrita antes das que falharam: o canal voltou.
      await saida('mu-3', { estado: 'enviada', ha: 35, enviadaHa: 9 });
      expect(await mudos()).toEqual([]);
      expect(await canalMudo(db, T, loja, 'ifood')).toBe(false);
      // As que falham depois dela contam do zero.
      await saida('mu-1', { ha: 8 });
      await saida('mu-2', { ha: 7 });
      expect(await mudos()).toEqual([]);
      await saida('mu-2', { ha: 6 });
      expect(await mudos()).toMatchObject([{ falhas: 3 }]);
    });

    it('valem as das últimas 2 horas; com o aviso aberto a leitura vai mais longe, e só uma mensagem que SAIU prova que o canal voltou', async () => {
      for (const ext of ['ve-1', 've-2', 've-2']) await saida(ext, { ha: 3 * 60 });
      expect(await mudos()).toEqual([]);
      expect(await canaisMudos(db, { empresas: [T], janelaMin: JANELA_DO_MUDO_ABERTO_MIN })).toMatchObject([{ canal: 'ifood', falhas: 3 }]);
      const abriu = new Date(Date.now() - 3 * 3_600_000);
      const onde = { tenantId: T, unidadeId: loja, canal: 'ifood' };
      expect(await saiuPeloCanalDesde(db, { ...onde, desde: abriu })).toBe(false);
      await saida('ve-3', { estado: 'enviada', ha: 2 });
      expect(await saiuPeloCanalDesde(db, { ...onde, desde: abriu })).toBe(true);
      expect(await saiuPeloCanalDesde(db, { ...onde, desde: new Date().toISOString() })).toBe(false); // saiu antes
      expect(await saiuPeloCanalDesde(db, { ...onde, canal: '99food', desde: abriu })).toBe(false);
      expect(await saiuPeloCanalDesde(db, { ...onde, unidadeId: null, desde: abriu })).toBe(false);
      expect(await canaisMudos(db, { empresas: [T], janelaMin: JANELA_DO_MUDO_ABERTO_MIN })).toEqual([]);
    });

    it('para os avisos: o PC da ponte, a versão e a loja; com o aviso aberto, segue na lista até uma mensagem sair', async () => {
      const ler = (t = T) => chatsMudos(db, { empresas: [t] });
      const avisar = (tipo: string) =>
        q(`insert into mister_aviso (tenant_id, unidade_id, tipo, chave, titulo, aberto_em) values ($1, $2, $3, $4, 'x', now() - interval '3 hours')`, [
          T,
          loja,
          tipo,
          chaveDoMudo({ canal: 'ifood', unidadeId: loja }),
        ]);
      try {
        expect(await ler()).toEqual([]);
        await emudecer();
        const nomes = { empresa: 'teste atendente no chat', loja: 'Loja A', ponte: 'Ponte do delivery', maquina: 'CX-DELIVERY', versao: '0.7.3' };
        expect(await ler()).toMatchObject([{ canal: 'ifood', falhas: 3, erro: FALHA, ...nomes, lojaAvisada: false }]);
        // Três horas sem nenhuma mensagem nova: sem aviso aberto, saiu da leitura; com ele, fica.
        await q(`update chat_plataforma_msg set criado_em = criado_em - interval '3 hours' where tenant_id = $1`, [T]);
        expect(await ler()).toEqual([]);
        await avisar('chat_nao_envia');
        expect(await ler()).toMatchObject([{ falhas: 3, lojaAvisada: false }]);
        await avisar('canal_desconectado');
        expect(await ler()).toMatchObject([{ falhas: 3, lojaAvisada: true }]);
        await saida('pa-1', { estado: 'enviada', ha: 1 });
        expect(await ler()).toEqual([]);
        // A empresa sem loja no pedido e sem PC da ponte: o nome dela, e nada inventado no lugar do PC.
        await q(`insert into robo_config (tenant_id, chat_ponte_ligada) values ($1, true)`, [T2]);
        await emudecer({ empresa: T2, unidade: null });
        expect(await ler(T2)).toMatchObject([{ unidadeId: null, empresa: 'outra empresa do chat', loja: 'outra empresa do chat', ponte: '', maquina: null, versao: null }]);
      } finally {
        await q(`delete from mister_aviso where tenant_id = $1`, [T]);
        await q(`delete from robo_config where tenant_id = $1`, [T2]);
      }
    });

    it('a falha que é da mensagem, ou do pedido que já tinha acabado, não diz nada do canal', async () => {
      for (const erro of [
        'envio incerto: o programa apertou "Enviar" e a mensagem não voltou pelo chat — confira no Gestor',
        'o texto não pode sair pelo chat: link',
        'a mensagem veio sem o número do pedido no iFood',
      ])
        await emudecer({ erro });
      expect(await mudos()).toEqual([]);
      // "A busca não achou o pedido": normal quando ele já acabou; com ele em andamento, é a tela que não funciona.
      const a = await pedido('ac-1', { status: 'concluido' });
      const b = await pedido('ac-2', { status: 'concluido' });
      const acabou = (ha: number) =>
        q(`update pedido_externo set concluido_em = now() - make_interval(mins => $2::int) where id = any($1::uuid[])`, [[a, b], ha]);
      const semOPedido = { canal: '99food', erro: 'a busca da 99 não achou o pedido 4821 entre os em andamento', ha: 30 };
      await saida('ac-1', { ...semOPedido, pedidoId: a });
      await saida('ac-1', { ...semOPedido, pedidoId: a });
      await saida('ac-2', { ...semOPedido, pedidoId: b });
      await acabou(40);
      expect(await mudos()).toEqual([]);
      await acabou(29); // acabou um minuto depois de a mensagem ser escrita
      expect(await mudos()).toEqual([]);
      await acabou(10); // seguiu em andamento por 20 min: a busca tinha de achar
      expect(await mudos()).toMatchObject([{ canal: '99food', falhas: 3 }]);
      await q(`update pedido_externo set status = 'despachado', concluido_em = null where id = any($1::uuid[])`, [[a, b]]);
      expect(await mudos()).toMatchObject([{ canal: '99food', falhas: 3 }]);
    });

    it('a fila parada conta só com a ponte respondendo desde antes da mensagem; com o PC desligado, a conversa é outra', async () => {
      await saida('fi-1', { estado: 'pendente', ha: 12 });
      await saida('fi-2', { estado: 'enviando', ha: 8 });
      await saida('fi-2', { estado: 'cancelada', erro: ERRO_PASSOU_DA_HORA, ha: 50 });
      await saida('fi-3', { estado: 'pendente', ha: 3 }); // ainda pode sair
      expect(await mudos()).toMatchObject([{ canal: 'ifood', falhas: 3, erro: ERRO_PASSOU_DA_HORA }]);
      await ponteHa(5); // a ponte voltou há 5 min: as três esperavam por ela
      expect(await mudos()).toEqual([]);
      for (const muda of [`visto_em = now() - interval '10 minutes'`, `pausada_em = now()`, `plataformas = '{"ifood":{"logado":false}}'::jsonb`]) {
        await ponteHa(60);
        expect(await mudos()).toHaveLength(1);
        await q(`update chat_ponte set ${muda} where tenant_id = $1`, [T]);
        expect(await mudos()).toEqual([]);
      }
      // A resposta que ficou velha (a loja falou antes) foi cancelada de propósito: não conta.
      await ponteHa(60);
      await q(`delete from chat_plataforma_msg where tenant_id = $1`, [T]);
      await emudecer({ estado: 'cancelada', erro: ERRO_A_LOJA_FALOU });
      expect(await mudos()).toEqual([]);
    });

    it('cada loja e cada empresa tem a sua conta; com a ponte desligada nos ajustes, nenhuma', async () => {
      const [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
      await q(
        `insert into robo_config (tenant_id, chat_ponte_ligada, chat_aviso_saiu, chat_aviso_chegando, chat_aviso_obrigado) values ($1, true, false, false, false)
         on conflict (tenant_id) do update set chat_ponte_ligada = true`,
        [T2],
      );
      try {
        await emudecer();
        await saida('lb-1', { unidade: lojaB, ha: 15 });
        await saida('lb-2', { unidade: lojaB, ha: 14 });
        await saida('lb-3', { unidade: lojaB, estado: 'enviada', ha: 5 }); // saiu na Loja B: não fala pela Loja A
        await emudecer({ empresa: T2, unidade: null });
        expect(await mudos()).toMatchObject([{ tenantId: T, unidadeId: loja, falhas: 3 }]);
        expect(await canaisMudos(db, { empresas: [T2] })).toMatchObject([{ tenantId: T2, unidadeId: null, falhas: 3 }]);
        expect(await canaisMudos(db, { empresas: [] })).toEqual([]);
        await q(`update robo_config set chat_ponte_ligada = false where tenant_id = $1`, [T2]);
        expect(await canaisMudos(db, { empresas: [T2] })).toEqual([]);
      } finally {
        await q(`delete from robo_config where tenant_id = $1`, [T2]);
      }
    });

    it('o sinal de vida guarda desde quando a ponte responde: mantém enquanto vem sem parar, recomeça depois do silêncio, da pausa ou de sair da conta', async () => {
      const desde = async () => (await q(`select plataformas #>> '{ifood,desde}' as d from chat_ponte where tenant_id = $1`, [T]))[0].d as string | null;
      const antes = await desde(); // há uma hora (`ponteHa`)
      await sinal();
      expect(await desde()).toBe(antes);
      const recomecou = async () => Date.now() - new Date((await desde())!).getTime() < 60_000;
      await q(`update chat_ponte set visto_em = now() - interval '3 minutes' where tenant_id = $1`, [T]);
      await sinal();
      expect(await recomecou()).toBe(true);
      await ponteHa(60);
      const comPausa = { plataformas: { ifood: { logado: true } }, versao: '0.8.1', maquina: 'CX-DELIVERY', pausada: true };
      await ponte.estado(await entrar(delivery), comPausa);
      await sinal(); // retomou
      expect(await recomecou()).toBe(true);
      await ponteHa(60);
      await sinal({ ifood: { logado: false } });
      expect(await desde()).toBeNull();
      await sinal();
      expect(await recomecou()).toBe(true);
    });

    // ─────────── quem pergunta pela regra: o robô e a faixa da tela ───────────

    it('com o canal mudo o robô não fala ao nada: a conversa vai para a equipe, com por onde responder; a mensagem que sai o traz de volta', async () => {
      await emudecer();
      await pedido('rb-1');
      expect(await fala('rb-1', 'Cadê meu pedido?')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
      expect(aoRobo).toHaveLength(0);
      expect(await doRobo('rb-1')).toHaveLength(0);
      const jaFez = 'Não respondeu: as mensagens do Regem não estão saindo pelo chat do iFood agora. Responda pelo Gestor de Pedidos do iFood.';
      expect((await casosDo('rb-1'))[0].detalhe.robo.jaFez).toBe(jaFez);
      await ajustar({ modo: 'regras' });
      await pedido('rb-2');
      expect(await fala('rb-2', 'Cadê meu pedido?')).toMatchObject({ casosNovos: 1, roboRespondeu: 0 });
      expect(await doRobo('rb-2')).toHaveLength(0);
      expect((await casosDo('rb-2'))[0].detalhe.robo.jaFez).toBe(jaFez);
      await ajustar();
      await saida('rb-9', { autor: 'aviso', motivo: 'saiu', estado: 'enviada', ha: 1, enviadaHa: 0 });
      await pedido('rb-3');
      expect(await fala('rb-3', 'Cadê meu pedido?')).toMatchObject({ casosNovos: 0, paraOAtendente: 1 });
      expect(aoRobo).toHaveLength(1);
    });

    it('a resposta do atendente que chega com o canal mudo vira caso, com o que ele ia dizer', async () => {
      await pedido('rb-4');
      await fala('rb-4', 'Vocês têm sobremesa?');
      const chave = await chaveDe('rb-4');
      await emudecer();
      expect(await responder(chave, 'Temos brownie!')).toEqual({ ok: true, enviado: false, motivo: 'ninguem_envia', noLugar: 'caso' });
      expect(await doRobo('rb-4')).toHaveLength(0);
      expect(await marcas('rb-4')).toHaveLength(0);
      const [caso] = await casosDo('rb-4');
      expect(caso.detalhe.robo).toMatchObject({
        motivo: 'O atendente virtual respondeu, mas as mensagens não estão saindo pelo chat agora',
        quer: 'Vocês têm sobremesa?',
        jaFez:
          'Não respondeu: as mensagens do Regem não estão saindo pelo chat do iFood agora. Responda pelo Gestor de Pedidos do iFood. Ia dizer: "Temos brownie!"',
      });
      expect(novosNaTela()).toEqual([caso.id]);
    });

    it('a faixa da tela Atendimento recebe os canais mudos da loja, com a janela que a 99 deixou aberta', async () => {
      expect((await ajustes.situacao(T, loja)).mudos).toEqual([]);
      await emudecer();
      await emudecer({ canal: '99food', erro: 'há uma caixa da 99 aberta na frente do botão do chat: "Novidades" [Fechar]' });
      const naFaixa = (await ajustes.situacao(T, loja)).mudos ?? [];
      expect(naFaixa.map((m) => [m.canal, m.caixa]).sort()).toEqual([
        ['99food', 'Novidades'],
        ['ifood', null],
      ]);
      for (const m of naFaixa) expect(Math.round((Date.now() - new Date(m.desde).getTime()) / 60_000)).toBe(30);
      expect((await ajustes.situacao(T, null)).mudos).toHaveLength(2); // todas as lojas
      expect((await ajustes.situacao(T, randomUUID())).mudos).toEqual([]); // outra loja
    });

    // ─────────── a resposta que não saiu vira caso ───────────

    const rodar = () => ponte.respostasQueNaoSairam(T);

    it('a resposta do robô que falhou vira UM caso, com o que o cliente quer e o que ia ser dito; nem a 2ª volta nem o caso resolvido abrem outro', async () => {
      const pid = await pedido('rp-1');
      await lida('rp-1', 'Cadê meu pedido?', 7);
      await saida('rp-1', { pedidoId: pid, ha: 6 });
      expect(await rodar()).toBe(1);
      const [caso, ...outros] = await casosDo('rp-1');
      expect(outros).toEqual([]);
      expect(caso).toMatchObject({ tipo: 'chat', canal: 'ifood', status: 'aberto', unidade_id: loja, pedido_id: pid, cliente: 'Maria S.', mensagem: 'Cadê meu pedido?' });
      expect(caso.detalhe.robo).toMatchObject({
        motivo: 'A resposta do robô não saiu pelo chat do iFood',
        quer: 'Cadê meu pedido?',
        jaFez: 'Não respondeu: a mensagem não chegou ao cliente. Ia dizer: "Seu pedido saiu às 20h10.". Responda pelo Gestor de Pedidos do iFood.',
      });
      expect(novosNaTela()).toEqual([caso.id]);
      expect(await rodar()).toBe(0);
      await q(`update atendimento_chamado set status = 'resolvido' where id = $1`, [caso.id]);
      expect(await rodar()).toBe(0);
      expect(await casosDo('rp-1')).toHaveLength(1);
    });

    it('a que ficou na fila também: há mais de 5 min, ou vencida — mesmo com o PC da ponte desligado; a de agora ainda pode sair', async () => {
      await q(`update chat_ponte set visto_em = now() - interval '1 day' where tenant_id = $1`, [T]);
      for (const ext of ['fq-1', 'fq-2', 'fq-3']) await lida(ext, 'Cadê meu pedido?', 45);
      await saida('fq-1', { estado: 'pendente', ha: 6 });
      await saida('fq-2', { estado: 'cancelada', erro: ERRO_PASSOU_DA_HORA, ha: 40 });
      await saida('fq-3', { estado: 'pendente', ha: 2 });
      expect(await rodar()).toBe(2);
      expect((await Promise.all(['fq-1', 'fq-2', 'fq-3'].map(casosDo))).map((c) => c.length)).toEqual([1, 1, 0]);
    });

    it('duas voltas ao mesmo tempo (duas réplicas): um caso e um aviso na tela', async () => {
      await lida('dv-1', 'Cadê meu pedido?', 7);
      await saida('dv-1', { ha: 6 });
      const [a, b] = await Promise.all([rodar(), rodar()]);
      expect(a + b).toBe(1);
      expect(await casosDo('dv-1')).toHaveLength(1);
      expect(novosNaTela()).toHaveLength(1);
    });

    it('o impasse do banco repete a transação inteira e abre um caso só (V93)', async () => {
      await lida('im-1', 'Cadê meu pedido?', 7);
      await saida('im-1', { ha: 6 });
      let caiu = false;
      const comImpasse = Object.create(db);
      comImpasse.transaction = (fn: any) =>
        db.transaction(async (tx: any) => {
          const r = await fn(tx);
          if (!caiu) {
            caiu = true;
            throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
          }
          return r;
        });
      expect(await respostasQueNaoSairam(comImpasse, undefined, { warn: () => undefined }, T)).toBe(1);
      expect(caiu).toBe(true);
      expect(await casosDo('im-1')).toHaveLength(1);
    });

    /** O atendente chama a equipe nesta conversa ("chamar atendente"). */
    const chamarAEquipe = async (ext: string) =>
      cardapio.abrirAtendimento(TOK, { telefone: await chaveDe(ext), mensagem: 'Motivo: quer falar com alguém' }, SENHA);

    it.each<[string, (ext: string, perdida: string) => Promise<unknown>]>([
      ['outra mensagem do robô saiu depois', (ext) => saida(ext, { estado: 'enviada', ha: 4 })],
      ['outra está na fila, saindo', (ext) => saida(ext, { estado: 'pendente', ha: 1 })],
      ['a loja respondeu pela plataforma', (ext) => lida(ext, 'Oi, Maria! Já saiu, viu?', 3, 'loja')],
      ['a ponte releu ESTA mensagem no chat: ela saiu', (ext) => lida(ext, 'Seu pedido  saiu às 20h10. ', 3, 'loja')],
      ['a última fala do cliente é só um agradecimento', (ext) => lida(ext, 'Obrigada!', 1)],
      ['a conversa já está com a equipe', (ext) => chamarAEquipe(ext)],
      [
        'a equipe já está com o pedido, por outro canal',
        async (ext, perdida) => {
          const pid = await pedido(ext);
          await q(`update chat_plataforma_msg set pedido_id = $2 where id = $1`, [perdida, pid]);
          await q(
            `insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, pedido_id, mensagem, criado_em) values ($1, $2, 'humano', 'whatsapp', $3, 'x', now() - interval '20 minutes')`,
            [T, loja, pid],
          );
        },
      ],
      ['passou de uma hora', (_ext, perdida) => q(`update chat_plataforma_msg set criado_em = now() - interval '61 minutes' where id = $1`, [perdida])],
      ['é um aviso automático', (_ext, perdida) => q(`update chat_plataforma_msg set autor = 'aviso', motivo = 'saiu' where id = $1`, [perdida])],
      ['a loja desligou a ponte', () => ajustar({ ligada: false })],
      ['é o servidor da loja', async () => void (process.env.EDGE_MODE = 'true')],
    ])('não vira caso: %s', async (_nome, acontecer) => {
      const ext = `nv-${++n}`;
      await lida(ext, 'Cadê meu pedido?', 9);
      const perdida = await saida(ext, { ha: 8 });
      await acontecer(ext, perdida);
      const antesDaVolta = (await casosDaEmpresa()).length;
      expect(await rodar()).toBe(0);
      expect(await casosDaEmpresa()).toHaveLength(antesDaVolta);
    });

    it('o eco de OUTRA mensagem do Regem, relido depois, não é a loja respondendo; "envio incerto" manda conferir', async () => {
      await lida('ec-1', 'Cadê meu pedido?', 12);
      await saida('ec-1', { texto: 'Oi, Maria!', estado: 'enviada', ha: 11 });
      await saida('ec-1', { ha: 10, erro: 'envio incerto: o programa apertou "Enviar" e a mensagem não voltou pelo chat — confira no Gestor' });
      await lida('ec-1', ' Oi,  Maria!', 3, 'loja');
      expect(await rodar()).toBe(1);
      expect((await casosDo('ec-1'))[0].detalhe.robo.jaFez).toMatch(/^Escreveu a resposta, mas não deu para confirmar se ela chegou ao cliente\. .*Confira e responda pelo Gestor/);
    });

    it('a do entregador pelo app fica com ele, e não responde no lugar do robô; a da equipe pelo Regem vira caso', async () => {
      const comEntregador = async (ext: string) => {
        const pid = await pedido(ext);
        await q(`update pedido_externo set entregador_id = $2 where id = $1`, [pid, ANA]);
        await lida(ext, 'Estou na porta', 9);
        return pid;
      };
      const doApp = { autor: 'equipe', autorId: ANA, texto: 'Entregador: estou chegando' };
      const p1 = await comEntregador('en-1');
      await saida('en-1', { ...doApp, pedidoId: p1 });
      expect(await rodar()).toBe(0); // o app mostra a ele que não saiu
      const p2 = await comEntregador('en-2');
      await saida('en-2', { pedidoId: p2, ha: 8 });
      await saida('en-2', { ...doApp, pedidoId: p2, ha: 7 }); // também não saiu
      expect(await rodar()).toBe(1);
      expect((await casosDo('en-2'))[0].detalhe.robo.motivo).toBe('A resposta do robô não saiu pelo chat do iFood');
      const [{ id: bia }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, status) values ($1, 'Bia', $2, 'ativo') returning id`, [T, loja]);
      const p3 = await comEntregador('en-3');
      await saida('en-3', { autor: 'equipe', autorId: bia, texto: 'Oi, Maria! Já vou ver.', pedidoId: p3, ha: 8 });
      expect(await rodar()).toBe(1);
      expect((await casosDo('en-3'))[0].detalhe.robo).toMatchObject({
        motivo: 'A resposta da loja não saiu pelo chat do iFood',
        jaFez: expect.stringContaining('Ia dizer: "Oi, Maria! Já vou ver."'),
      });
    });

    it('mais de 100 que não viram caso na frente não escondem a que vira (V84)', async () => {
      const conversas = Array.from({ length: 130 }, (_, i) => `ag-${i}`);
      await q(
        `insert into chat_plataforma_msg (tenant_id, unidade_id, canal, pedido_externo, pedido_numero, cliente_nome, direcao, autor, texto, estado, erro, criado_em)
         select $1, $2, 'ifood', x, '1', 'Zé', d.direcao, d.autor, d.texto, d.estado, d.erro, now() - d.ha
           from unnest($3::text[]) x
           cross join (values ('entrada', 'cliente', 'Obrigado!', 'recebida', null, interval '21 minutes'),
                              ('saida', 'robo', 'De nada!', 'falhou', 'x', interval '20 minutes')) as d(direcao, autor, texto, estado, erro, ha)`,
        [T, loja, conversas],
      );
      await lida('vale-1', 'Cadê meu pedido?', 12);
      await saida('vale-1', { ha: 10 });
      expect(await rodar()).toBe(1);
      expect(await casosDo('vale-1')).toHaveLength(1);
      expect(await casosDaEmpresa()).toHaveLength(1);
    });

    // ─────────── a triagem do caso que nasce no chat (a mesma do WhatsApp — V74) ───────────

    /** Um pedido de uma hora e meia atrás, prometido ao cliente para daqui a tantos minutos (negativo: já passou). */
    const prometido = async (ext: string, daquiA: number, status = 'confirmado') => {
      const pid = await pedido(ext, { status, raw: { delivery: { deliveredBy: 'MERCHANT', deliveryDateTime: new Date(Date.now() + daquiA * 60_000).toISOString() } } });
      await q(`update pedido_externo set criado_em = now() - interval '90 minutes' where id = $1`, [pid]);
      return pid;
    };
    const codigos = (caso: any) => (caso.sinais ?? []).map((s: any) => s.codigo);

    it('"cadê meu pedido?" com o pedido atrasado nasce Muito urgente, com um aviso só na tela; no prazo, sem sinal', async () => {
      await emudecer(); // o robô não responde: a conversa vai para a equipe, como nas noites de dezembro
      const atrasado = await prometido('cad-1', -40);
      await fala('cad-1', 'Cadê meu pedido?');
      const [caso] = await casosDo('cad-1');
      expect(caso).toMatchObject({ nivel: 2, pedido_id: atrasado });
      expect(codigos(caso)).toEqual(['pedido_atrasado']);
      expect(novosNaTela()).toEqual([caso.id]);
      await prometido('cad-2', 20);
      await fala('cad-2', 'Cadê meu pedido?');
      const [noPrazo] = await casosDo('cad-2');
      expect(codigos(noPrazo)).toEqual([]);
      expect(noPrazo.nivel ?? 4).toBe(4);
      expect(novosNaTela()).toEqual([caso.id, noPrazo.id]);
    });

    it('a alergia dita ANTES, com o pedido na cozinha, também sobe o caso; e o caso da resposta que não saiu passa pela mesma conferência', async () => {
      await pedido('cad-3', { status: 'confirmado' });
      await fala('cad-3', 'Tenho alergia a camarão');
      expect(await casosDo('cad-3')).toHaveLength(0); // o atendente recebeu
      await emudecer();
      await fala('cad-3', 'Alguém pode me responder?');
      const [comAlergia] = await casosDo('cad-3');
      expect(codigos(comAlergia)).toContain('alergia_com_pedido');
      expect(comAlergia.nivel).toBe(2);
      const pid = await prometido('cad-4', -40);
      await lida('cad-4', 'Cadê meu pedido?', 7);
      await saida('cad-4', { pedidoId: pid, ha: 6 });
      expect(await rodar()).toBe(3); // ela e as duas conversas que calaram o canal
      const [daPerdida] = await casosDo('cad-4');
      expect(daPerdida.nivel).toBe(2);
      expect(codigos(daPerdida)).toEqual(['pedido_atrasado']);
    });
  });
});
