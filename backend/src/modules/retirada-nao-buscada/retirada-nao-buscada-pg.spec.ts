import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { codigoDoDia } from '../../common/numero-do-dia.teste-spec';
import { CashbackService } from '../cashback/cashback.service';
import { CardapioService } from '../cardapio/cardapio.service';
import { esquecerCliente } from '../cliente/esquecer-cliente';
import { DeliveryService } from '../delivery/delivery.service';
import { RetiradaEsperandoProcessor } from '../delivery/retirada-esperando.processor';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { LIMITE_DA_LISTA, RetiradaNaoBuscadaService } from './retirada-nao-buscada.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A RETIRADA QUE NINGUÉM BUSCA (mig 629), contra o Postgres real: quem é avisado e quando (uma vez só, também com duas rotinas), o caso
// no Atendimento e quando ele se resolve, a resposta do cliente, "Esperar mais 10 min", a conta de quem não busca por loja, a decisão de
// uma pessoa, o cancelamento com o motivo e o bloqueio na porta do cardápio online. As tabelas do WhatsApp são só da nuvem: o teste
// aplica os arquivos (o banco do CI é o de uma loja).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('retirada-nao-buscada-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const daTabelaDeModelos = (arq: string) =>
  readFileSync(MIG(arq), 'utf8')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => /whatsapp_template/.test(s) && !/alter table campanha/i.test(s));

descrever('retirada que ninguém busca (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const eventos: { nome: string; dados: any }[] = [];
  const emissor = { emit: (nome: string, dados: any) => (eventos.push({ nome, dados }), true) } as any;
  const emitir = emissor.emit;
  const auditados: any[] = [];
  const auditoria = { registrar: async (a: any) => void auditados.push(a) } as any;
  const saidas: any[] = [];
  const pedidosAMeta: string[] = [];
  const oficial = {
    enviarTexto: async (_t: string, para: string, texto: string) => void saidas.push({ como: 'texto', para, texto }),
    enviarLink: async (_t: string, para: string, texto: string) => void saidas.push({ como: 'link', para, texto }),
    enviarOpcoes: async (_t: string, para: string, texto: string, opcoes: any[]) => void saidas.push({ como: 'opcoes', para, texto, opcoes: opcoes.map((o) => o.id) }),
    enviarTemplate: async (_t: string, para: string, nome: string, _i: string, params: string[]) => void saidas.push({ como: 'modelo', para, nome, params }),
    garantirModeloUtilidade: async (_t: string, nome: string) => void pedidosAMeta.push(nome),
  } as any;
  // Os opcionais do construtor na ordem: cardapioWeb, ifood, food99, anotaai, gogemAviso, auditoria, oficial.
  const delivery: any = new (DeliveryService as any)(db, {}, {}, {}, {}, emissor, { flashPedidos: () => undefined },
    undefined, undefined, undefined, undefined, undefined, undefined, oficial);
  const svc = new RetiradaNaoBuscadaService(db, auditoria);
  const rotina = new RetiradaEsperandoProcessor(svc, delivery, emissor);
  const empresas: string[] = [];
  const env = { EDGE_MODE: process.env.EDGE_MODE, CLIENTE_TOKEN_SECRET: process.env.CLIENTE_TOKEN_SECRET };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM: é ela que fala com o cliente
    if (!process.env.JWT_SECRET && !env.CLIENTE_TOKEN_SECRET) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('215_whatsapp_mensagem.sql'), 'utf8'))));
    for (const s of [...daTabelaDeModelos('227_whatsapp_template.sql'), ...daTabelaDeModelos('236_whatsapp_template_evento.sql')])
      await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(s)));
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  beforeEach(() => {
    saidas.length = eventos.length = auditados.length = pedidosAMeta.length = 0;
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
    if (empresas.length) {
      for (const t of ['retirada_espera', 'retirada_nao_buscada', 'retirada_cliente', 'pedido_chegada', 'atendimento_chamado', 'pedido_envio', 'pedido_notificacao',
        'pedido_externo', 'whatsapp_mensagem', 'whatsapp_template', 'cliente', 'cardapio_config', 'produto', 'categoria_produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  const TEL = '21987654321';
  type Ajuste = Partial<{ avisa: boolean; caso: boolean; conta: string; bloqueia: boolean; com: number; pagaAntes: boolean; preparo: number }>;
  /** Uma empresa com uma loja, o cardápio dela e os ajustes da retirada (os do dono: 10 e 20 min, contando do "Pronto"). */
  async function loja(aj: Ajuste = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste retirada nao buscada') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja um') returning id`, [t]))[0].id as string;
    const token = `tk-${randomUUID()}`;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, provedor, wa_cloud_phone_id, tempo_retirada_min, cheguei_ativo, retirada_avisa_cliente,
         retirada_abre_caso, retirada_conta_de, retirada_bloqueia, retirada_bloqueia_com, retirada_bloqueado_paga_antes)
       values ($1,$2,$3,true,'retirada','cloud',$4,$5,true,$6,$7,$8,$9,$10,$11)`,
      [t, u, token, `ph-${randomUUID().slice(0, 12)}`, aj.preparo ?? 20, aj.avisa ?? true, aj.caso ?? true, aj.conta ?? 'pronto', aj.bloqueia ?? true, aj.com ?? 3, aj.pagaAntes ?? false],
    );
    await q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values ($1,$2,'entrada','oi', now() - interval '1 hour')`, [t, `55${TEL}`]);
    return { t, u, token };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  type Pedido = Partial<{ prontoHa: number; criadoHa: number; canal: string; tipo: string; status: string; tel: string | null; loja: string | null; agendadoEm: number; pago: boolean; display: string }>;
  const pedido = async (l: Loja, o: Pedido = {}) =>
    (
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, criado_em, pronto_em, agendamento,
                                     forma_pagamento, status_pagamento, pago)
         values ($1,$2,$3,$4,'Marina Teste',$5,$6,'[]'::jsonb,32,$7, now() - make_interval(mins => $8), now() - make_interval(mins => $9),
                 case when $10::int is null then null else now() + make_interval(mins => $10::int) end, $11, $12, $13) returning id`,
        [l.t, o.loja === undefined ? l.u : o.loja, o.canal ?? 'cardapio', o.display ?? '46', o.tel === undefined ? TEL : o.tel, o.tipo ?? 'retirada', o.status ?? 'pronto',
          o.criadoHa ?? (o.prontoHa ?? 11) + 15, o.prontoHa ?? 11, o.agendadoEm ?? null, o.pago ? 'Pix' : 'Dinheiro', o.pago ? 'aprovado' : 'na_entrega', o.pago === true],
      )
    )[0].id as string;
  const espera = async (id: string) => (await q('select * from retirada_espera where id = $1', [id]))[0];
  const casos = (l: Loja) => q(`select * from atendimento_chamado where tenant_id = $1 and tipo = 'retirada' order by criado_em`, [l.t]);
  /** Faz o tempo passar para um pedido: o "Pronto", o aviso e o prazo ficam `min` minutos mais velhos. */
  const passar = async (id: string, min: number) => {
    await q(`update pedido_externo set pronto_em = pronto_em - make_interval(mins => $2), criado_em = criado_em - make_interval(mins => $2) where id = $1`, [id, min]);
    await q(`update retirada_espera set avisado_em = avisado_em - make_interval(mins => $2), guardado_ate = guardado_ate - make_interval(mins => $2) where id = $1`, [id, min]);
  };
  const marca = (l: Loja, o: { tel?: string; diasAtras?: number; loja?: string | null } = {}) =>
    q(
      `insert into retirada_nao_buscada (id, tenant_id, unidade_id, telefone_chave, numero, total, canal, em) values ($1,$2,$3,$4,'9',30,'cardapio', now() - make_interval(days => $5))`,
      [randomUUID(), l.t, o.loja === undefined ? l.u : o.loja, o.tel ?? TEL, o.diasAtras ?? 1],
    );
  const pessoa = (l: Loja, categoria = 'gerente') => ({ tenantId: l.t, colaboradorId: randomUUID(), categoria, nome: 'Ana' }) as any;

  it('o primeiro prazo: avisa UMA vez, com os botões, só a retirada do cardápio que está esperando', async () => {
    const l = await loja({ caso: false });
    const p = await pedido(l, { prontoHa: 11 });
    await pedido(l, { prontoHa: 9 }); // ainda no prazo
    for (const canal of ['totem', 'ifood', 'anotaai']) await pedido(l, { canal, prontoHa: 30 }); // RS-3
    await pedido(l, { prontoHa: 30, status: 'concluido' });
    await pedido(l, { prontoHa: 30, tipo: 'entrega' });
    await pedido(l, { prontoHa: 60 * 4 }); // o esquecido de horas atrás não acorda ninguém
    await pedido(l, { prontoHa: 30, agendadoEm: 40 }); // agendado: conta do horário marcado
    const chegou = await pedido(l, { prontoHa: 30 });
    await q(`insert into pedido_chegada (id, tenant_id, unidade_id, origem, chegou_em) values ($1,$2,$3,'cardapio', now())`, [chegou, l.t, l.u]);

    expect(await rotina.umaVolta(l.t)).toEqual({ resolvidos: 0, avisados: 1, casos: 0 });
    expect(saidas).toHaveLength(1);
    expect(saidas[0]).toMatchObject({ como: 'opcoes', para: `55${TEL}`, opcoes: ['retirada:a_caminho', 'retirada:nao_vou'] });
    expect(saidas[0].texto).toMatch(/Marina.*#46.*Guardamos até as \d\d:\d\d.*cancelado/s);
    const e = await espera(p);
    expect(e.aviso_saiu).toBe(true);
    // guardado por mais 10 min a partir do aviso, mesmo com o aviso saindo depois da hora
    expect(new Date(e.guardado_ate).getTime() - new Date(e.avisado_em).getTime()).toBeGreaterThanOrEqual(10 * 60_000 - 1000);
    expect((await rotina.umaVolta(l.t)).avisados).toBe(0);

    const desligada = await loja({ avisa: false, caso: false });
    await pedido(desligada, { prontoHa: 30 });
    expect(await rotina.umaVolta(desligada.t)).toEqual({ resolvidos: 0, avisados: 0, casos: 0 });
  });

  it('duas rotinas ao mesmo tempo: uma pega a vez; quem já pagou não ouve que vai ser cancelado', async () => {
    const l = await loja({ caso: false });
    const p = await pedido(l, { pago: true });
    const vezes = await Promise.all([1, 2, 3].map(() => svc.pegarAviso({ id: p, tenantId: l.t })));
    expect(vezes.filter(Boolean)).toHaveLength(1);
    await delivery.avisarRetiradaEsperando(l.t, p, new Date());
    expect(saidas[0].texto).not.toMatch(/cancel/i);
    // o modelo da Meta para fora das 24 h é pedido na primeira vez
    expect(pedidosAMeta).toEqual(['pedido_esperando_retirada']);
  });

  it('conta da hora prometida, quando ela é mais tarde que o "Pronto"', async () => {
    const l = await loja({ conta: 'prometida', preparo: 40, caso: false });
    await pedido(l, { prontoHa: 12, criadoHa: 30 }); // prometido para daqui a 10 min
    expect((await rotina.umaVolta(l.t)).avisados).toBe(0);
    await pedido(l, { prontoHa: 12, criadoHa: 51 }); // passou 11 min do prometido
    expect((await rotina.umaVolta(l.t)).avisados).toBe(1);
  });

  it('o segundo prazo: um caso no Atendimento, também do outro canal; entregue o pedido, ele se resolve', async () => {
    const l = await loja();
    const p = await pedido(l, { prontoHa: 21 });
    const deFora = await pedido(l, { prontoHa: 21, canal: 'anotaai', display: 'A7', tel: null });
    // o aviso atrasado ainda dá os 10 min ao cliente; o canal que avisa pelo app dele vai direto ao caso
    expect(await rotina.umaVolta(l.t)).toEqual({ resolvidos: 0, avisados: 1, casos: 1 });
    expect((await casos(l)).map((c) => c.pedido_id)).toEqual([deFora]);
    await passar(p, 11);
    expect((await rotina.umaVolta(l.t)).casos).toBe(1);
    expect((await rotina.umaVolta(l.t)).casos).toBe(0);
    const [, c] = await casos(l);
    expect(c).toMatchObject({ pedido_id: p, unidade_id: l.u, canal: 'whatsapp', status: 'aberto', pedido_numero: '46' });
    expect(c.mensagem).toMatch(/está pronto há 32 min e ninguém veio buscar\. Lembrado às \d\d:\d\d, sem resposta\. A pagar na loja: R\$ 32,00\./);
    expect((await q('select status from pedido_externo where id = $1', [p]))[0].status).toBe('pronto'); // ninguém cancela sozinho

    await q(`update pedido_externo set status = 'concluido' where id = $1`, [p]);
    expect((await rotina.umaVolta(l.t)).resolvidos).toBe(1);
    expect((await casos(l)).map((x) => x.status)).toEqual(['aberto', 'resolvido']);
  });

  it('a resposta: "Estou a caminho" dá mais 10 min uma vez; "Não vou buscar" chama a equipe na hora', async () => {
    const l = await loja();
    const p = await pedido(l);
    const diz = (texto: string, opcaoId: string | null = null) => svc.porWhatsapp(emitir, { tenantId: l.t, telefone: `55${TEL}`, texto, opcaoId });
    expect(await diz('Estou a caminho')).toEqual({ tratou: false }); // ninguém foi avisado ainda
    await rotina.umaVolta(l.t);
    await passar(p, 9);
    const antes = await espera(p);
    const r = await diz('Estou a caminho', 'retirada:a_caminho');
    expect(r).toMatchObject({ tratou: true, pedidoIds: [p] });
    const depois = await espera(p);
    expect(depois).toMatchObject({ respondeu: 'a_caminho', adiado_por: 'cliente' });
    expect(new Date(depois.guardado_ate).getTime()).toBeGreaterThan(new Date(antes.guardado_ate).getTime() + 5 * 60_000);
    // o segundo toque ouve a resposta de novo, sem ganhar mais tempo; a frase escrita de novo segue para o atendente
    expect((await diz('x', 'retirada:a_caminho')).tratou).toBe(true);
    expect((await espera(p)).guardado_ate).toEqual(depois.guardado_ate);
    expect((await diz('tô indo')).tratou).toBe(false);
    expect((await diz('posso trocar a coca?')).tratou).toBe(false);
    // o prazo que ele ganhou segura o caso
    expect((await rotina.umaVolta(l.t)).casos).toBe(0);
    expect((await diz('Não vou buscar')).tratou).toBe(true);
    const [c] = await casos(l);
    expect(c.mensagem).toContain('não vai buscar');
  });

  it('"Esperar mais 10 min": fecha o caso aberto e, passado o prazo novo, abre outro', async () => {
    const l = await loja({ avisa: false });
    const p = await pedido(l, { prontoHa: 21 });
    await rotina.umaVolta(l.t);
    const r = await svc.esperarMais(emitir, l.t, p, { id: null, unidadeId: l.u });
    expect(new Date(r.guardadoAte).getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);
    expect((await casos(l)).map((c) => c.status)).toEqual(['resolvido']);
    expect((await rotina.umaVolta(l.t)).casos).toBe(0);
    await passar(p, 11);
    expect((await rotina.umaVolta(l.t)).casos).toBe(1);
    // de outra loja, ou já entregue, não
    await expect(svc.esperarMais(emitir, l.t, p, { id: null, unidadeId: randomUUID() })).rejects.toThrow('não está mais esperando');
    await q(`update pedido_externo set status = 'concluido' where id = $1`, [p]);
    await expect(svc.esperarMais(emitir, l.t, p, { id: null, unidadeId: l.u })).rejects.toThrow('não está mais esperando');
  });

  it('a conta: 1 atenção, 2 alerta, 3 bloqueado, na loja em que aconteceu e por 6 meses; a decisão recomeça', async () => {
    const l = await loja();
    const outra = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja dois') returning id`, [l.t]))[0].id as string;
    const classe = async (u: string | null = l.u) => (await svc.situacaoDoTelefone(l.t, u, `+55 (21) 98765-4321`)).classe;
    await marca(l, { diasAtras: 200 });
    expect(await classe()).toBeNull();
    const vistas: any[] = [];
    for (let i = 0; i < 3; i++) {
      await marca(l);
      vistas.push(await classe());
    }
    expect(vistas).toEqual(['atencao', 'alerta', 'bloqueado']);
    expect(await classe(outra)).toBeNull();

    await expect(svc.decidir(pessoa(l, 'supervisao'), l.u, { telefone: TEL, situacao: 'liberado', motivo: 'ligou' })).rejects.toThrow('Só o gerente');
    await expect(svc.decidir(pessoa(l), l.u, { telefone: TEL, situacao: 'liberado', motivo: ' ' })).rejects.toThrow();
    await expect(svc.decidir(pessoa(l), l.u, { telefone: TEL, unidadeId: outra, situacao: 'liberado', motivo: 'ligou' })).rejects.toThrow('outra loja');
    let lista = await svc.lista(l.t, l.u);
    expect(lista.linhas).toEqual([expect.objectContaining({ chave: TEL, situacao: 'bloqueado', aMao: false, pedidos: 3, unidadeNome: 'Loja um' })]);
    expect(lista.linhas[0].historico.map((h) => h.conta)).toEqual([true, true, true, false]);

    await svc.decidir(pessoa(l), l.u, { telefone: TEL, situacao: 'liberado', motivo: 'ligou e pediu desculpas' });
    expect(await classe()).toBeNull();
    lista = await svc.lista(l.t, null);
    expect(lista.linhas[0]).toMatchObject({ situacao: 'liberado', aMao: true, pedidos: 0, motivo: 'ligou e pediu desculpas', decididoPor: 'Ana' });
    // Nem o telefone nem o motivo vão para a auditoria: ficam na decisão, que sai quando a pessoa pede.
    expect(auditados[0]).toMatchObject({ acao: 'liberou_cliente_para_retirada', unidadeId: l.u, detalhe: { letras: 'ligou e pediu desculpas'.length } });
    expect(JSON.stringify(auditados)).not.toMatch(new RegExp(`${TEL.slice(-4)}|desculpas`));
    await svc.decidir(pessoa(l), l.u, { telefone: TEL, situacao: 'bloqueado', motivo: 'trote' });
    expect(await classe()).toBe('bloqueado');
    expect(await q('select 1 from retirada_cliente where tenant_id = $1', [l.t])).toHaveLength(1);
  });

  it('a lista que passa do teto nunca deixa um bloqueado de fora, por mais antigo que ele seja (V39)', async () => {
    const l = await loja();
    // Mil e poucos clientes com UM pedido de hoje; o bloqueado à mão e o de 3 pedidos são os mais antigos.
    await q(
      `insert into retirada_nao_buscada (id, tenant_id, unidade_id, telefone_chave, numero, total, canal, em)
       select gen_random_uuid(), $1, $2, '219' || lpad(n::text, 8, '0'), n::text, 10, 'cardapio', now() from generate_series(1, $3::int) n`,
      [l.t, l.u, LIMITE_DA_LISTA + 5],
    );
    for (let i = 0; i < 3; i++) await marca(l, { diasAtras: 170 });
    await svc.decidir(pessoa(l), l.u, { telefone: '21 97777-0000', situacao: 'bloqueado', motivo: 'trote' });
    await q(`update retirada_cliente set em = now() - interval '300 days' where tenant_id = $1`, [l.t]);
    const lista = await svc.lista(l.t, l.u);
    expect(lista.cortada).toBe(true);
    expect(lista.linhas).toHaveLength(LIMITE_DA_LISTA);
    expect(lista.linhas.filter((x) => x.situacao === 'bloqueado').map((x) => x.chave).sort()).toEqual(['21977770000', TEL].sort());
    // na tela, o mais recente continua em cima
    expect(lista.linhas.at(-1)?.chave).toBe('21977770000');
  });

  it('cancelar com "O cliente não veio buscar" conta uma vez na ficha dele; só vale para a retirada pronta', async () => {
    const l = await loja();
    const cancelar = (id: string, naoRetirou: boolean) =>
      delivery.cancelar(l.t, randomUUID(), 'gerente', id, 'O cliente não veio buscar', undefined, true, null, null, { id: randomUUID(), nome: 'Ana' }, naoRetirou);
    const p = await pedido(l);
    const outro = await pedido(l, { status: 'confirmado' });
    await expect(cancelar(outro, true)).rejects.toThrow('já está pronto');
    expect((await q('select status from pedido_externo where id = $1', [outro]))[0].status).toBe('confirmado');
    await cancelar(outro, false);
    expect(await q('select 1 from retirada_nao_buscada where tenant_id = $1', [l.t])).toHaveLength(0);
    await cancelar(p, true);
    const [m] = await q('select * from retirada_nao_buscada where tenant_id = $1', [l.t]);
    expect(m).toMatchObject({ id: p, unidade_id: l.u, telefone_chave: TEL, numero: '46', por_nome: 'Ana' });
    expect(Number(m.total)).toBe(32);
    await expect(cancelar(p, true)).rejects.toThrow('já cancelado');
  });

  it('o pedido do iFood traz o 0800 da central: fica anotado, sem contar para ninguém (V161)', async () => {
    const l = await loja();
    const central = '0800 200 1234';
    const ids = [await pedido(l, { canal: 'ifood', tel: central }), await pedido(l, { canal: 'ifood', tel: central, display: '47' })];
    const novo = await pedido(l, { canal: 'ifood', tel: central, display: '48' });
    for (const id of ids)
      await delivery.cancelar(l.t, randomUUID(), 'gerente', id, 'O cliente não veio buscar', undefined, true, null, null, { id: randomUUID(), nome: 'Ana' }, true);
    const marcas = await q('select telefone_chave from retirada_nao_buscada where tenant_id = $1', [l.t]);
    expect(marcas.map((m: any) => m.telefone_chave)).toEqual([null, null]);
    expect(await svc.doPedido(l.t, l.u, novo)).toMatchObject({ espera: { prazo1Min: 10 }, cliente: null });
    expect((await svc.lista(l.t, l.u)).linhas).toEqual([]);
  });

  it('a lista da Retirada traz o contador do pronto e a marca do cliente, também do pedido que ainda está na cozinha', async () => {
    const l = await loja();
    await marca(l);
    await marca(l);
    const pronto = await pedido(l, { prontoHa: 12 });
    const fazendo = await pedido(l, { status: 'confirmado' });
    const itens: any[] = (await delivery.listarRetirada(l.t, l.u)).pedidos ?? (await delivery.listarRetirada(l.t, l.u));
    const de = (id: string) => itens.find((x) => x.id === id);
    expect(de(pronto).espera).toMatchObject({ prazo1Min: 10, prazo2Min: 20, avisadoEm: null });
    expect(Math.round((Date.now() - new Date(de(pronto).espera.desde).getTime()) / 60_000)).toBe(12);
    expect(de(pronto).naoBusca).toEqual({ pedidos: 2, classe: 'alerta', comMaisUm: 'bloqueado' });
    expect(de(fazendo)).toMatchObject({ espera: null, naoBusca: { classe: 'alerta' } });
  });

  it('esquecer o cliente (LGPD) apaga também a conta e a decisão', async () => {
    const l = await loja();
    const c = (await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Marina Teste',$2) returning id`, [l.t, TEL]))[0].id as string;
    await marca(l);
    await marca(l, { tel: '21911112222' });
    await svc.decidir(pessoa(l), l.u, { telefone: TEL, situacao: 'bloqueado', motivo: 'trote' });
    await esquecerCliente(db, l.t, c);
    expect((await q('select telefone_chave from retirada_nao_buscada where tenant_id = $1', [l.t])).map((x) => x.telefone_chave)).toEqual(['21911112222']);
    expect(await q('select 1 from retirada_cliente where tenant_id = $1', [l.t])).toHaveLength(0);
  });

  describe('na porta do cardápio online', () => {
    const codigoNovo = codigoDoDia();
    const vendas = new VendasService(db, auditoria, emissor, new ProducaoPedidoService(db, auditoria, emissor), new FiscalService(db, auditoria), {} as any);
    // A entrada do pedido de sempre, reduzida ao que o teste lê (como no `entrega-fora-da-area-pg.spec`): grava a linha.
    const entrada = {
      ingest: async (t: string, u: string | null, canal: string, n: any, x: any) =>
        (
          await q(
            `insert into pedido_externo (tenant_id, unidade_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,'novo') returning *`,
            [t, u, canal, x.clientRef, codigoNovo(t, n.displayId), n.cliente, n.clienteTelefone, n.tipo, JSON.stringify(n.itens), n.total, n.formaPagamento],
          )
        ).map((r: any) => ({ ...r, displayId: r.display_id, unidadeId: r.unidade_id }))[0],
      aceitar: async (_t: string, _u: any, id: string) => q(`update pedido_externo set status = 'confirmado' where id = $1`, [id]),
    } as any;
    const cardapio: any = new CardapioService(db, vendas, entrada, {} as any, new FidelidadeService(db), new CashbackService(db), emissor, {} as any);
    let temPix = true;
    cardapio.temPixOnlineNoCardapio = async () => temPix;
    async function comLanche(aj: Ajuste = {}) {
      const l = await loja(aj);
      const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Categoria de teste') returning id`, [l.t]))[0].id as string;
      const lanche = (
        await q(`insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque) values ($1,'Lanche de teste',$2,32,false,false) returning id`, [l.t, categoria])
      )[0].id as string;
      const pedir = (telefone = TEL, quantidade = 1) =>
        cardapio.receberPedido(l.token, { tipo: 'retirada', cliente: 'Marina Teste', telefone, formaPagamento: 'Dinheiro', itens: [{ produtoId: lanche, quantidade }] });
      const n = async () => Number((await q('select count(*)::int n from pedido_externo where tenant_id = $1', [l.t]))[0].n);
      return { ...l, pedir, n };
    }
    const recusado = (code: string) => ({ response: expect.objectContaining({ code }) });

    it('na loja que ligou o ajuste: em alerta, pede; bloqueado, só pagando antes no Pix — e o texto não conta o motivo a quem digitou o número', async () => {
      temPix = true;
      const l = await comLanche({ pagaAntes: true });
      await marca(l);
      await marca(l);
      await l.pedir();
      expect(await l.n()).toBe(1);
      await marca(l);
      const e: any = await l.pedir(TEL, 2).catch((x: any) => x);
      expect(e).toMatchObject(recusado('RETIRADA_PAGAR_ANTES'));
      expect(e.response.message).toContain('Pix');
      expect(e.response.message).not.toContain('não foram buscados');
      expect(await l.n()).toBe(1); // nada gravado
      await l.pedir('21911112222'); // o outro cliente segue
      expect(await l.n()).toBe(2);
      expect(await cardapio.recusaDaRetirada({ tenantId: l.t, unidadeId: l.u }, TEL, { pagaAntes: true, provado: false })).toBeNull();
    });

    it('de fábrica (decisão do dono, mig 630), nem pagando antes; a loja que ligou o ajuste e não tem Pix, também não; com o bloqueio desligado, vale', async () => {
      const [{ d }] = await q(`select column_default as d from information_schema.columns where table_name = 'cardapio_config' and column_name = 'retirada_bloqueado_paga_antes'`);
      expect(d).toBe('false');
      temPix = false;
      const semPix = await comLanche({ pagaAntes: true });
      for (let i = 0; i < 3; i++) await marca(semPix);
      await expect(semPix.pedir()).rejects.toMatchObject(recusado('RETIRADA_INDISPONIVEL'));
      temPix = true;
      const fechada = await comLanche();
      for (let i = 0; i < 3; i++) await marca(fechada);
      await expect(fechada.pedir()).rejects.toMatchObject(recusado('RETIRADA_INDISPONIVEL'));
      expect(await fechada.n()).toBe(0); // nada gravado
      expect(await cardapio.recusaDaRetirada({ tenantId: fechada.t, unidadeId: fechada.u }, TEL, { pagaAntes: true, provado: false })).toMatchObject({ code: 'RETIRADA_INDISPONIVEL' });
      const desligado = await comLanche({ bloqueia: false });
      for (let i = 0; i < 4; i++) await marca(desligado);
      await desligado.pedir();
      expect(await desligado.n()).toBe(1);
    });
  });
});
