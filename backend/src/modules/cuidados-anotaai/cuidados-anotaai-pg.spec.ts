import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { QUER_CONFERIR_ENDERECO } from '../../common/conferir-endereco';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { CashbackService } from '../cashback/cashback.service';
import { AvisoProntoAnotaAiProcessor } from '../delivery/aviso-pronto-anotaai.processor';
import { DeliveryService } from '../delivery/delivery.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { AnotaAiService } from '../integracoes/anotaai/anotaai.service';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { CuidadosAnotaAiService } from './cuidados-anotaai.service';
import { prontoAvisadoPeloRegem } from './pronto-do-anotaai';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CUIDADOS COM O PEDIDO DO ANOTA AI (mig 652), contra o Postgres real e pelos caminhos de verdade: o `sincronizar` (o parceiro é de
// mentira) para o endereço fora da área, e a rotina do Delivery para o "ficou pronto" (o WhatsApp é de mentira). As tabelas das
// conversas e dos modelos são só da nuvem: o teste aplica os arquivos (o banco do CI é o de uma loja).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cuidados-anotaai-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const daTabelaDeModelos = (arq: string) =>
  readFileSync(MIG(arq), 'utf8')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => /whatsapp_template/.test(s) && !/alter table campanha/i.test(s));
const TEL = '21987654321';
const PERTO = { latitude: -22.885, longitude: -43.2 }; // 557 m fora do quadrado da loja
const DENTRO = { latitude: -22.9, longitude: -43.2 };

descrever('os cuidados com o pedido do Anota AI (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const calado = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const eventos: { nome: string; dados: any }[] = [];
  const emissor = { emit: (nome: string, dados: any) => (eventos.push({ nome, dados }), true) } as any;
  const auditados: any[] = [];
  const auditoria = { registrar: async (a: any) => void auditados.push(a) } as any;
  const saidas: any[] = [];
  const oficial = {
    enviarTexto: async (_t: string, para: string, texto: string) => void saidas.push({ como: 'texto', para, texto }),
    enviarTemplate: async (_t: string, para: string, nome: string) => void saidas.push({ como: 'modelo', para, nome }),
  } as any;
  const qr = { enviar: async (_t: string, para: string, texto: string) => void saidas.push({ como: 'qr', para, texto }) } as any;
  const cuidados = new CuidadosAnotaAiService(db, new PedidoTravaService(db, auditoria, emissor), auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, emissor);
  const vendas = new VendasService(db, auditoria, emissor, producao, new FiscalService(db, auditoria), {} as any);
  const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery: any = new (DeliveryService as any)(db, vendas, producao, new CashbackService(db), beneficio, emissor, { flashPedidos: () => undefined },
    undefined, undefined, undefined, undefined, undefined, auditoria, oficial, qr);
  for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackAnotaAi']) delivery[k] = async () => undefined;
  const rotina = new AvisoProntoAnotaAiProcessor(cuidados, delivery, emissor);
  const empresas: string[] = [];
  const antes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    delivery.logger = calado;
    const aplicar = (texto: string) => repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(texto)));
    await aplicar(readFileSync(MIG('215_whatsapp_mensagem.sql'), 'utf8'));
    for (const s of [...daTabelaDeModelos('227_whatsapp_template.sql'), ...daTabelaDeModelos('236_whatsapp_template_evento.sql')]) await aplicar(s);
    for (const [t, colunas] of [
      ['edge_status', ''],
      ['edge_heartbeat', ', ativacao_id uuid, versao text, estado text, ultimo_sync timestamptz, disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text'],
    ])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now()${colunas})`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  beforeEach(() => {
    saidas.length = eventos.length = auditados.length = 0;
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (antes !== undefined) process.env.EDGE_MODE = antes;
    if (empresas.length) {
      for (const t of ['retirada_espera', 'pedido_trava', 'atendimento_chamado', 'pedido_envio', 'pedido_notificacao', 'pedido_externo', 'whatsapp_mensagem', 'whatsapp_template',
        'cardapio_area_entrega', 'cardapio_bairro', 'cardapio_config', 'integracao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  /** Uma empresa com uma loja, o cardápio dela, o Anota AI ligado e uma área desenhada (2,2 km de lado). */
  async function loja(o: { avisa?: boolean; confere?: boolean; provedor?: string } = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste cuidados anota ai') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja um') returning id`, [t]))[0].id as string;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, provedor, wa_cloud_phone_id, anotaai_avisa_pronto, anotaai_confere_area)
       values ($1,$2,$3,true,'retirada',$4,$5,$6,$7)`,
      [t, u, `tk-${randomUUID()}`, o.provedor ?? 'cloud', `ph-${randomUUID().slice(0, 12)}`, o.avisa ?? true, o.confere ?? true],
    );
    await q(`insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, token, config) values ($1,$2,'anotaai',true,'loja-1','tok','{}'::jsonb)`, [t, u]);
    await q(`insert into delivery_config (tenant_id, auto_aceitar) values ($1, true)`, [t]);
    await q(`insert into cardapio_area_entrega (tenant_id, unidade_id, nome, poligono) values ($1,$2,'Centro',$3::jsonb)`, [
      t, u, JSON.stringify([[-22.91, -43.21], [-22.91, -43.19], [-22.89, -43.19], [-22.89, -43.21]]),
    ]);
    return { t, u };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  // ───────────────────────── o endereço fora da área ─────────────────────────

  describe('o endereço que parece fora da área, na entrada do pedido', () => {
    /** Um pedido novo do parceiro, pelo `sincronizar` de verdade. Devolve a linha gravada. */
    async function entra(l: Loja, o: { ponto?: any; rua?: string; numero?: string; bairro?: string; agendado?: string; tipo?: string } = {}) {
      const id = `an-${randomUUID().slice(0, 10)}`;
      const raw = {
        _id: id,
        check: 0,
        type: o.tipo ?? 'DELIVERY',
        shortReference: 77,
        customer: { name: 'Cliente de teste', phone: TEL },
        deliveryAddress: {
          streetName: o.rua ?? 'Rua das Flores', streetNumber: o.numero ?? '10', neighborhood: o.bairro ?? 'Jardim Azul',
          ...(o.ponto === null ? {} : { coordinates: o.ponto ?? PERTO }),
        },
        ...(o.agendado ? { schedule_order: { date: o.agendado } } : {}),
        items: [{ name: 'X-Burger', quantity: 1, price: 30, total: 30 }],
        payments: [{ name: 'Dinheiro', value: 30 }],
        total: 30,
      };
      const svc: any = new AnotaAiService(db, delivery, emissor, cuidados);
      svc.logger = calado;
      let check = 0;
      svc.req = async (_ig: any, path: string) => {
        const r = (corpo: any) => ({ ok: true, status: 200, json: async () => corpo, text: async () => JSON.stringify(corpo) });
        if (path.startsWith('/ping/list')) return r({ info: { docs: [{ _id: id, check }] } });
        if (path.startsWith('/ping/get')) return r({ info: { ...raw, check } });
        if (path.startsWith('/order/accept')) check = 1;
        return r({ success: true });
      };
      await svc.sincronizar(l.t);
      await svc.sincronizar(l.t); // a volta seguinte não repete nada
      return (await q(`select * from pedido_externo where tenant_id = $1 and external_id = $2`, [l.t, id]))[0];
    }
    const travas = (l: Loja) => q(`select * from pedido_trava where tenant_id = $1 order by created_at`, [l.t]);
    const casos = (l: Loja) => q(`select * from atendimento_chamado where tenant_id = $1 order by criado_em`, [l.t]);

    it('fora por pouco e nunca entregue: a cozinha recebe o aviso por 10 minutos e o caso abre UMA vez; o pedido segue aceito', async () => {
      const l = await loja();
      const p = await entra(l);
      expect(p).toMatchObject({ status: 'confirmado' }); // o aviso não segura o aceite
      const [t, ...mais] = await travas(l);
      expect(mais).toHaveLength(0);
      expect(t).toMatchObject({ pedido_id: p.id, situacao: 'ativa', quer: QUER_CONFERIR_ENDERECO, unidade_id: l.u });
      const minutos = (new Date(t.ate).getTime() - Date.now()) / 60_000;
      expect(minutos > 9 && minutos <= 10).toBe(true);
      const abertos = await casos(l);
      expect(abertos).toHaveLength(1);
      expect(abertos[0]).toMatchObject({ tipo: 'fora_da_area', status: 'aberto', pedido_id: p.id, unidade_id: l.u });
      expect(abertos[0].mensagem).toContain('fora da área de entrega');
      expect(abertos[0].mensagem).toContain('A cozinha recebeu o aviso e espera até');
      expect(saidas).toHaveLength(0); // ninguém fala com o cliente
      expect(eventos.filter((e) => e.nome === 'atendimento.novo')).toHaveLength(1); // a fila acende em todas as telas, uma vez
    });

    it('não avisa: dentro da área, retirada, o ajuste desligado, e o endereço onde a loja já entregou (por qualquer canal)', async () => {
      const l = await loja();
      await entra(l, { ponto: DENTRO });
      await entra(l, { tipo: 'TAKE' });
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, endereco_rua, endereco_numero) values ($1,$2,'cardapio','entrega','[]'::jsonb,30,'entregue','RUA DAS  Flôres','nº 10')`,
        [l.t, l.u],
      );
      await entra(l);
      expect(await casos(l)).toHaveLength(0);
      // O vizinho, na mesma rua, ainda não.
      await entra(l, { numero: '100' });
      expect(await casos(l)).toHaveLength(1);
      const desligada = await loja({ confere: false });
      await entra(desligada);
      expect([await casos(desligada), await travas(desligada)]).toEqual([[], []]);
    });

    it('o bairro atendido só em parte, sem o ponto no mapa: avisa com o nome limpo; no bairro inteiro, não', async () => {
      const l = await loja();
      for (const nome of ['Jardim Azul', 'Vila Verde (Parcial Consultar area)']) await q(`insert into cardapio_bairro (tenant_id, nome, taxa) values ($1,$2,5)`, [l.t, nome]);
      await entra(l, { ponto: null });
      expect(await casos(l)).toHaveLength(0);
      await entra(l, { ponto: null, bairro: 'Vila Verde' });
      expect((await casos(l))[0].mensagem).toContain('A loja só entrega em parte de Vila Verde');
    });

    it('sem segurar a cozinha: o pedido agendado e a loja com o servidor numa versão antiga — o caso abre e não fala dela', async () => {
      const l = await loja();
      await entra(l, { agendado: new Date(Date.now() + 5 * 3_600_000).toISOString() });
      jest.spyOn(delivery, 'travaValeNaLoja').mockResolvedValue(false);
      await entra(l, { numero: '11' });
      expect(await travas(l)).toHaveLength(0);
      const abertos = await casos(l);
      expect(abertos).toHaveLength(2);
      for (const c of abertos) expect(c.mensagem).not.toContain('cozinha');
    });

    it('a conferência que falha não segura a venda: o pedido entra e é aceito', async () => {
      const l = await loja();
      jest.spyOn((cuidados as any).logger, 'warn').mockImplementation(() => undefined);
      jest.spyOn(cuidados as any, 'ondeEntrega').mockRejectedValue(new Error('banco fora'));
      expect((await entra(l)).status).toBe('confirmado');
      expect(await casos(l)).toHaveLength(0);
    });

    it('o caso se resolve quando alguém decide: liberou, cancelou ou despachou; o que só venceu continua com a equipe', async () => {
      const l = await loja();
      const [liberado, cancelado, saiu, venceu] = [await entra(l, { numero: '1' }), await entra(l, { numero: '2' }), await entra(l, { numero: '3' }), await entra(l, { numero: '4' })];
      await q(`update pedido_trava set situacao = 'liberada' where pedido_id = $1`, [liberado.id]);
      await q(`update pedido_externo set status = 'cancelado' where id = $1`, [cancelado.id]);
      await q(`update pedido_externo set status = 'despachado' where id = $1`, [saiu.id]);
      await q(`update pedido_trava set situacao = 'vencida' where pedido_id = $1`, [venceu.id]);
      eventos.length = 0;
      expect(await cuidados.resolverOsDecididos(emissor.emit, l.t)).toBe(3);
      expect(await cuidados.resolverOsDecididos(emissor.emit, l.t)).toBe(0);
      expect(eventos.filter((e) => e.nome === 'atendimento.mudou')).toHaveLength(3);
      expect((await casos(l)).filter((c) => c.status === 'aberto').map((c) => c.pedido_id)).toEqual([venceu.id]);
    });
  });

  // ───────────────────────── o "ficou pronto" da retirada ─────────────────────────

  describe('o aviso de "ficou pronto"', () => {
    const pedido = async (l: Loja, o: { prontoHa?: number; canal?: string; tipo?: string; status?: string; tel?: string | null; loja?: string | null } = {}) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, pronto_em)
           values ($1,$2,$3,'77','Marina Teste',$4,$5,'[]'::jsonb,32,$6, now() - make_interval(mins => $7)) returning id`,
          [l.t, o.loja === undefined ? l.u : o.loja, o.canal ?? 'anotaai', o.tel === undefined ? TEL : o.tel, o.tipo ?? 'retirada', o.status ?? 'pronto', o.prontoHa ?? 1],
        )
      )[0].id as string;
    const conversou = (l: Loja, horas = 1) =>
      q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values ($1,$2,'entrada','oi', now() - make_interval(hours => $3))`, [l.t, `55${TEL}`, horas]);

    it('avisa UMA vez a retirada pronta há pouco, também com duas rotinas ao mesmo tempo', async () => {
      const l = await loja();
      await conversou(l);
      const id = await pedido(l);
      const outra = new AvisoProntoAnotaAiProcessor(cuidados, delivery, emissor);
      const feitos = await Promise.all([rotina.avisarOsProntos(l.t), outra.avisarOsProntos(l.t)]);
      expect(feitos[0] + feitos[1]).toBe(1);
      expect(await rotina.avisarOsProntos(l.t)).toBe(0);
      expect(saidas).toEqual([{ como: 'texto', para: `55${TEL}`, texto: '*Pedido pronto*\nSeu pedido #77 está pronto para retirada! 🎉' }]);
      expect((await q('select pronto_avisado_em, avisado_em, caso_em from retirada_espera where id = $1', [id]))[0]).toMatchObject({
        pronto_avisado_em: expect.anything(), avisado_em: null, caso_em: null,
      });
      expect(await q('select 1 from pedido_notificacao where pedido_id = $1', [id]).catch(() => [])).toHaveLength(0); // não há cardápio online para mostrar
    });

    it('não avisa: outro canal, a entrega, sem telefone, pronto há mais de 10 min, já entregue e a loja que não ligou', async () => {
      const l = await loja();
      await conversou(l);
      for (const o of [{ canal: 'cardapio' }, { canal: 'ifood' }, { tipo: 'entrega' }, { tel: null }, { prontoHa: 11 }, { status: 'concluido' }, { status: 'confirmado' }]) await pedido(l, o);
      expect(await rotina.avisarOsProntos(l.t)).toBe(0);
      const desligada = await loja({ avisa: false });
      await pedido(desligada);
      expect(await rotina.avisarOsProntos(desligada.t)).toBe(0);
      expect(saidas).toHaveLength(0);
    });

    it('o ajuste é o da loja do pedido, senão o da empresa — nunca o de outra filial', async () => {
      const l = await loja();
      const filial = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja dois') returning id`, [l.t]))[0].id as string;
      const daFilial = await pedido(l, { loja: filial });
      expect(await cuidados.prontosParaAvisar(10, 10, l.t)).toEqual([]);
      expect(await prontoAvisadoPeloRegem(db, l.t, [{ id: daFilial, canal: 'anotaai', tipo: 'retirada' }])).toEqual(new Set());
      await q(`insert into cardapio_config (tenant_id, token, ativo, modo, anotaai_avisa_pronto) values ($1,$2,true,'retirada',true)`, [l.t, `tk-${randomUUID()}`]);
      expect(await cuidados.prontosParaAvisar(10, 10, l.t)).toEqual([{ id: daFilial, tenantId: l.t }]);
    });

    it('quem nunca escreveu (ou escreveu ontem) recebe o modelo aprovado; sem modelo, nada sai e a vez não se repete', async () => {
      const l = await loja();
      await q(`insert into whatsapp_template (tenant_id, nome, evento, status, categoria, corpo) values ($1,'pronto_ok','pronto_retirada','aprovado','UTILITY','Oi {{1}}!')`, [l.t]);
      await pedido(l);
      expect(await rotina.avisarOsProntos(l.t)).toBe(1);
      expect(saidas).toEqual([{ como: 'modelo', para: `55${TEL}`, nome: 'pronto_ok' }]);
      const sem = await loja();
      await pedido(sem);
      expect([await rotina.avisarOsProntos(sem.t), await rotina.avisarOsProntos(sem.t)]).toEqual([0, 0]);
      expect(saidas).toHaveLength(1);
    });

    it('na loja por QR Code, a mensagem vai sem link', async () => {
      const l = await loja({ provedor: 'evolution' });
      await pedido(l);
      expect(await rotina.avisarOsProntos(l.t)).toBe(1);
      expect(saidas).toEqual([{ como: 'qr', para: `55${TEL}`, texto: '*Pedido pronto*\nSeu pedido #77 está pronto para retirada! 🎉' }]);
    });

    it('o atendente só promete o aviso na retirada do Anota AI com telefone, na loja que ligou; a leitura que falha não promete', async () => {
      const l = await loja();
      const [sim, semTel, entrega] = [await pedido(l), await pedido(l, { tel: null }), await pedido(l, { tipo: 'entrega' })];
      const lista = [{ id: sim, tipo: 'retirada' }, { id: semTel, tipo: 'retirada' }, { id: entrega, tipo: 'entrega' }].map((p) => ({ ...p, canal: 'anotaai' }));
      expect(await prontoAvisadoPeloRegem(db, l.t, lista)).toEqual(new Set([sim]));
      const cai = { execute: jest.fn().mockRejectedValue(new Error('banco fora')) };
      expect(await prontoAvisadoPeloRegem(cai, l.t, lista)).toEqual(new Set());
      expect(await prontoAvisadoPeloRegem(cai, l.t, [{ id: sim, canal: 'cardapio', tipo: 'retirada' }])).toEqual(new Set());
      expect(cai.execute).toHaveBeenCalledTimes(1); // sem candidato, nem consulta
    });
  });

  // ───────────────────────── os ajustes ─────────────────────────

  it('os ajustes: nascem desligados, gravam só o que mudou com a auditoria, e a loja sem cardápio online é recusada', async () => {
    const l = await loja({ avisa: false, confere: false });
    const pessoa = { tenantId: l.t, colaboradorId: randomUUID(), categoria: 'presidente' } as any;
    expect(await cuidados.ajustes(l.t, l.u)).toEqual({ avisaPronto: false, confereArea: false, temCardapio: true, ligado: true });
    await cuidados.salvarAjustes(pessoa, l.u, { avisaPronto: true, confereArea: false });
    expect(await cuidados.ajustes(l.t, l.u)).toMatchObject({ avisaPronto: true, confereArea: false });
    expect(auditados).toHaveLength(1);
    expect(auditados[0]).toMatchObject({ acao: 'ajustou_pedidos_do_anotaai', detalhe: { de: { avisaPronto: false }, para: { avisaPronto: true } } });
    await cuidados.salvarAjustes(pessoa, l.u, { avisaPronto: true });
    expect(auditados).toHaveLength(1);

    await q(`update integracao set ativo = false where tenant_id = $1`, [l.t]);
    expect((await cuidados.ajustes(l.t, l.u)).ligado).toBe(false);
    await q(`delete from cardapio_config where tenant_id = $1`, [l.t]);
    expect((await cuidados.ajustes(l.t, l.u)).temCardapio).toBe(false);
    await expect(cuidados.conferirAjustes(l.t, l.u, { avisaPronto: true })).rejects.toThrow('ainda não tem cardápio online');
    await expect(cuidados.conferirAjustes(l.t, l.u, {})).resolves.toBeUndefined();
  });
});
