import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { avisarEntregador, avisarPelaMensagemDoCliente } from '../../common/aviso-ao-entregador';
import { avisarEntregadorDoCancelado, textoDoNaoVaiReceber } from '../../common/cancelamento-pelo-cliente';
import { DeliveryService } from '../delivery/delivery.service';
import { EntregadorService } from './entregador.service';
import { AvisosDoEntregadorService } from './avisos-do-entregador.service';
import { AvisarOEntregadorService } from '../atendimento/avisar-o-entregador.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS AO ENTREGADOR (mig 391; pedido do dono, 10/11/2026), contra o Postgres de verdade (V6):
//  • o automático — o cliente pergunta pelo pedido ou reclama de demora (pelo telefone, como o WhatsApp manda) com o
//    pedido a caminho: um aberto por pedido e motivo (índice único — V24); fora: sem entregador, retirada, entregador da
//    plataforma, pedido que não saiu, servidor da loja;
//  • o do atendimento — pelo caso, também depois da entrega (até 12 h); as recusas antes de gravar (V86);
//  • o app — os avisos abertos dele com o pedido, "vi", a resposta pelo canal do pedido (chat do iFood/99; WhatsApp da
//    loja no cardápio), uma vez só; sem sair, o texto volta para o WhatsApp do entregador;
//  • "Minhas entregas" — o mesmo filtro dos ganhos.
// A tabela é só da nuvem: o teste aplica a 391 (o banco do CI é o de uma loja). O chat da plataforma e o WhatsApp são de
// mentira (o que sairia fica anotado).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('avisos-do-entregador-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

descrever('os avisos ao entregador (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const noChat: any[] = [];
  let chatFalha: Error | null = null;
  const chat: any = {
    enviar: async (_u: any, id: string, dto: any, opcoes: any) => {
      if (chatFalha) throw chatFalha;
      noChat.push({ id, texto: dto.texto, idCliente: dto.idCliente, depoisDaEntrega: opcoes?.depoisDaEntrega === true });
      return { ok: true };
    },
  };
  const peloQr: any[] = [];
  const qr = { enviar: async (_t: string, numero: string, texto: string) => void peloQr.push({ numero, texto }) } as any;
  const delivery: any = new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => true }, { flashPedidos: () => undefined },
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, qr);
  const entregador: any = new EntregadorService(db, delivery, {} as any);
  const avisos = new AvisosDoEntregadorService(db, entregador, chat, delivery, { emit: () => true } as any);
  const auditados: any[] = [];
  const atendimento = new AvisarOEntregadorService(db, { emit: () => true } as any, { registrar: async (e: any) => void auditados.push(e) } as any);
  const T = randomUUID();
  let carlos: string;
  let outro: string;
  let ana: string;
  const eu = (id = carlos) => ({ tenantId: T, colaboradorId: id, funcaoNome: 'Entregador', categoria: 'execucao', nome: 'Carlos' }) as any;
  /** O app do entregador mandou a posição há tantos minutos: até 10, está ligado (`appDoEntregadorLigadoSql`, ERR-1943). */
  const appHa = (id: string, min: number) =>
    q(
      `insert into entregador_posicao (colaborador_id, tenant_id, lat, lng, atualizado_em) values ($1, $2, -22.9, -43.2, now() - make_interval(mins => $3::int))
       on conflict (colaborador_id) do update set atualizado_em = excluded.atualizado_em`,
      [id, T, min],
    );
  const antes = { edge: process.env.EDGE_MODE, cardapio: process.env.CARDAPIO_PUBLIC_URL };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    process.env.CARDAPIO_PUBLIC_URL = 'https://app.dmsregem.com';
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('391_avisos_ao_entregador.sql'), 'utf8'))));
    // A permissão do entregador (mig 208, só da nuvem): o aviso pelo WhatsApp da loja lê `entregador_preferencia` — sem ela, a
    // consulta falha e o aviso "não sai". A spec dependia de OUTRA suíte criar a tabela antes (no banco novo da loja, 2 de 6
    // falhavam; no CI passava pela ordem — ERR-624).
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('208_entregador_preferencia.sql'), 'utf8'))));
    // A marca do acerto do entregador (mig 207, só da nuvem): "Minhas entregas" e os ganhos deixam de fora o já acertado.
    await repetirNaCorridaDeCatalogo(() =>
      pool.query(comTravaDaEmpresa('alter table pedido_externo add column if not exists entregador_fechamento_id uuid')),
    );
    await q(`insert into empresa (id, nome) values ($1, 'teste avisos ao entregador')`, [T]);
    await q(`insert into cardapio_config (tenant_id, token, ativo, provedor) values ($1,$2,true,'evolution')`, [T, `tk-${randomUUID()}`]);
    [{ id: carlos }] = await q(`insert into colaborador (tenant_id, nome, status) values ($1, 'Carlos Moto', 'ativo') returning id`, [T]);
    [{ id: outro }] = await q(`insert into colaborador (tenant_id, nome, status) values ($1, 'Outro Moto', 'ativo') returning id`, [T]);
    [{ id: ana }] = await q(`insert into colaborador (tenant_id, nome, status) values ($1, 'Ana Atendente', 'ativo') returning id`, [T]);
  });
  beforeEach(async () => {
    noChat.length = 0;
    peloQr.length = 0;
    auditados.length = 0;
    chatFalha = null;
    await appHa(carlos, 0); // o Carlos com o app aberto; o "app fechado" é provado à parte
  });
  afterAll(async () => {
    if (antes.edge !== undefined) process.env.EDGE_MODE = antes.edge;
    else delete process.env.EDGE_MODE;
    if (antes.cardapio !== undefined) process.env.CARDAPIO_PUBLIC_URL = antes.cardapio;
    else delete process.env.CARDAPIO_PUBLIC_URL;
    for (const tab of ['entregador_aviso', 'entregador_posicao', 'atendimento_chamado', 'pedido_envio', 'pedido_notificacao', 'pedido_externo', 'cardapio_config', 'colaborador'])
      await q(`delete from ${tab} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  let n = 80;
  async function pedido(o: { canal?: string; raw?: any; status?: string; tipo?: string; entregador?: string | null; concluidoHaHoras?: number; tel?: string } = {}) {
    const canal = o.canal ?? 'cardapio';
    const status = o.status ?? 'despachado';
    const concluido = o.concluidoHaHoras != null ? `now() - make_interval(hours => ${o.concluidoHaHoras})` : 'null';
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, canal, display_id, numero, cliente_nome, cliente_telefone, tipo, itens, total, status, raw,
                                   entregador_id, despachado_em, entregue_em, concluido_em, rastreio_token)
       values ($1,$2,$3,$4,'Maria Silva',$5,$6,'[]'::jsonb,50,$7,$8::jsonb,$9, now() - interval '10 minutes', ${concluido}, ${concluido}, $10) returning id`,
      [T, canal, String(++n), n, o.tel ?? '21987654321', o.tipo ?? 'entrega', status, JSON.stringify(o.raw ?? {}),
       o.entregador === undefined ? carlos : o.entregador, `rt-${randomUUID().slice(0, 8)}`],
    );
    return id as string;
  }
  const doPedido = (id: string) => q(`select * from entregador_aviso where pedido_id = $1 order by criado_em`, [id]);
  const IFOOD_LOJA = { delivery: { deliveredBy: 'MERCHANT' } };

  it('o automático pelo WhatsApp: perguntou pelo pedido / reclamou da demora com ele a caminho — um aberto por motivo', async () => {
    const id = await pedido();
    // o telefone da conversa vem com o 55; o pedido guarda sem
    expect(await avisarPelaMensagemDoCliente(db, { tenantId: T, telefone: '5521987654321', texto: 'Cadê meu pedido?' })).toMatchObject({ estado: 'avisado' });
    expect(await avisarPelaMensagemDoCliente(db, { tenantId: T, telefone: '5521987654321', texto: 'Já saiu?' })).toMatchObject({ estado: 'ja_avisado' });
    expect(await avisarPelaMensagemDoCliente(db, { tenantId: T, telefone: '5521987654321', texto: 'tá demorando demais' })).toMatchObject({ estado: 'avisado' });
    expect(await avisarPelaMensagemDoCliente(db, { tenantId: T, telefone: '5521987654321', texto: 'obrigado' })).toBeNull();
    const linhas = await doPedido(id);
    expect(linhas.map((a: any) => [a.origem, a.motivo, a.colaborador_id, a.texto])).toEqual([
      ['robo', 'onde_esta', carlos, 'Cadê meu pedido?'],
      ['robo', 'demora', carlos, 'tá demorando demais'],
    ]);
    // no servidor da loja não faz nada (a mensagem chega na nuvem de qualquer jeito)
    process.env.EDGE_MODE = 'true';
    try {
      expect(await avisarPelaMensagemDoCliente(db, { tenantId: T, telefone: '21987654321', texto: 'cadê?' })).toBeNull();
    } finally {
      delete process.env.EDGE_MODE;
    }
  });

  it('fora do aviso: sem entregador, retirada, entregador do iFood, pedido que não saiu; o atendimento até 12 h depois da entrega', async () => {
    const r = (pedidoId: string, origem: 'robo' | 'atendimento' = 'robo') => avisarEntregador(db, { tenantId: T, pedidoId, origem, motivo: 'onde_esta' });
    expect(await r(await pedido({ entregador: null }))).toEqual({ estado: 'fora' });
    expect(await r(await pedido({ tipo: 'retirada' }))).toEqual({ estado: 'fora' });
    expect(await r(await pedido({ canal: 'ifood', raw: { delivery: { deliveredBy: 'IFOOD' } } }))).toEqual({ estado: 'fora' });
    expect(await r(await pedido({ status: 'pronto' }))).toEqual({ estado: 'fora' });
    // depois da entrega: o automático não, o atendimento sim (até 12 h)
    const entregue = await pedido({ status: 'concluido', concluidoHaHoras: 2 });
    expect(await r(entregue)).toEqual({ estado: 'fora' });
    expect(await r(entregue, 'atendimento')).toMatchObject({ estado: 'avisado' });
    expect(await r(await pedido({ status: 'concluido', concluidoHaHoras: 13 }), 'atendimento')).toEqual({ estado: 'fora' });
    // pedido de outra empresa: fora
    expect(await avisarEntregador(db, { tenantId: randomUUID(), pedidoId: entregue, origem: 'atendimento', motivo: 'outro' })).toEqual({ estado: 'fora' });
  });

  // ERR-1943 (25/12/2026): em seis semanas, 28 avisos gravados e nenhum visto — o app de ninguém estava aberto, e o atendente
  // dizia ao cliente "já avisei o entregador".
  it('com o app dele FECHADO o aviso fica gravado (aparece quando ele abrir), mas não conta como avisado: vale a posição dos últimos 10 minutos', async () => {
    const id = await pedido();
    const avisar = () => avisarEntregador(db, { tenantId: T, pedidoId: id, origem: 'atendimento', motivo: 'outro', texto: 'Recado' });
    await appHa(carlos, 11);
    const fechado = await avisar();
    expect(fechado).toEqual({ estado: 'sem_app', id: expect.any(String) });
    expect((await avisos.meus(eu())).some((x: any) => x.id === fechado.id)).toBe(true);
    // o app de OUTRO entregador ligado não fala por ele; nem a posição dele em outra empresa
    await q(`delete from entregador_posicao where colaborador_id = $1`, [carlos]);
    await appHa(outro, 0);
    expect((await avisar()).estado).toBe('sem_app');
    await appHa(carlos, 0);
    await q(`update entregador_posicao set tenant_id = $2 where colaborador_id = $1`, [carlos, randomUUID()]);
    expect((await avisar()).estado).toBe('sem_app');
    await q(`update entregador_posicao set tenant_id = $2 where colaborador_id = $1`, [carlos, T]);
    await appHa(carlos, 9);
    expect((await avisar()).estado).toBe('avisado');
    // o automático do robô, a mesma régua
    await appHa(carlos, 11);
    expect(await avisarEntregador(db, { tenantId: T, pedidoId: id, origem: 'robo', motivo: 'demora' })).toMatchObject({ estado: 'sem_app' });
  });

  it('o app: os avisos abertos DELE com o pedido; "vi"; a resposta pelo chat do iFood, uma vez só; depois, o robô avisa de novo', async () => {
    const id = await pedido({ canal: 'ifood', raw: IFOOD_LOJA, tel: '08007050000' });
    const [{ id: avisoId }] = [await avisarEntregador(db, { tenantId: T, pedidoId: id, origem: 'robo', motivo: 'demora', texto: 'demorando' })] as any;
    const meus = await avisos.meus(eu());
    const a = meus.find((x: any) => x.id === avisoId)!;
    expect(a).toMatchObject({ origem: 'robo', motivo: 'demora', rotulo: 'O cliente está reclamando da demora', texto: 'demorando', depoisDaEntrega: false });
    expect(a.pedido).toMatchObject({ id, canal: 'ifood', chatDaPlataforma: true });
    expect((await avisos.meus(eu(outro))).some((x: any) => x.id === avisoId)).toBe(false);
    await avisos.visto(eu(), avisoId);
    expect((await doPedido(id))[0].visto_em).not.toBeNull();
    await expect(avisos.visto(eu(outro), avisoId)).rejects.toThrow('Aviso não encontrado');

    const r1 = await avisos.responder(eu(), avisoId, { acao: 'a_caminho' });
    expect(r1).toMatchObject({ ok: true, saiu: true, por: 'chat' });
    expect(noChat).toEqual([{ id, texto: expect.stringMatching(/^Seu pedido #\d+ está a caminho! 🛵/), idCliente: expect.any(String), depoisDaEntrega: false }]);
    const [linha] = await doPedido(id);
    expect(linha).toMatchObject({ resposta: 'a_caminho', resposta_saiu: true });
    // de novo (o app reenviou): devolve a primeira, nada mais sai
    expect(await avisos.responder(eu(), avisoId, { acao: 'cheguei' })).toMatchObject({ jaRespondido: true, resposta: 'a_caminho' });
    expect(noChat).toHaveLength(1);
    expect((await avisos.meus(eu())).some((x: any) => x.id === avisoId)).toBe(false);
    // respondido o aviso, a próxima reclamação avisa de novo
    expect(await avisarEntregador(db, { tenantId: T, pedidoId: id, origem: 'robo', motivo: 'demora' })).toMatchObject({ estado: 'avisado' });
    await expect(avisos.responder(eu(), avisoId, { acao: 'voar' })).rejects.toThrow('Resposta inválida');
  });

  it('cardápio: o WhatsApp da loja leva a resposta; depois da entrega, "voltando com o que faltou"; o chat que falha devolve o texto', async () => {
    const entregue = await pedido({ status: 'concluido', concluidoHaHoras: 1 });
    const av = await avisarEntregador(db, { tenantId: T, pedidoId: entregue, origem: 'atendimento', motivo: 'faltou_item', texto: 'levar 1 Coca 2 L' });
    const [aberto] = (await avisos.meus(eu())).filter((x: any) => x.id === av.id);
    expect(aberto).toMatchObject({ depoisDaEntrega: true, texto: 'levar 1 Coca 2 L', rotulo: 'Faltou item no pedido' });
    expect(await avisos.responder(eu(), av.id!, { acao: 'a_caminho' })).toMatchObject({ saiu: true, por: 'whatsapp_loja' });
    expect(peloQr).toEqual([
      {
        numero: '5521987654321',
        texto: expect.stringMatching(/^\*O entregador está voltando\*\nO entregador está voltando com o que faltou no seu pedido #\d+\. 🛵$/),
      },
    ]);
    // iFood com a ponte fora: não sai, e o texto volta para o app oferecer o WhatsApp do entregador
    const ifood = await pedido({ canal: 'ifood', raw: IFOOD_LOJA, tel: '08007050000' });
    const av2 = await avisarEntregador(db, { tenantId: T, pedidoId: ifood, origem: 'robo', motivo: 'onde_esta' });
    chatFalha = new Error('O chat com o cliente pela plataforma não está ligado nesta loja.');
    const r = await avisos.responder(eu(), av2.id!, { acao: 'cheguei' });
    expect(r).toMatchObject({ ok: true, saiu: false, motivo: expect.stringContaining('não está ligado'), texto: expect.stringMatching(/^O entregador chegou com o seu pedido #\d+!/) });
    expect((await doPedido(ifood))[0]).toMatchObject({ resposta: 'cheguei', resposta_saiu: false });
    // "ligou" só registra
    const av3 = await avisarEntregador(db, { tenantId: T, pedidoId: ifood, origem: 'robo', motivo: 'demora' });
    expect(await avisos.responder(eu(), av3.id!, { acao: 'ligou' })).toMatchObject({ ok: true, saiu: null });
  });

  it('o caso do Atendimento: quem entrega, os avisos com o que ele fez; avisar com motivo e recado; as recusas antes de gravar', async () => {
    const id = await pedido();
    const [{ id: caso }] = await q(`insert into atendimento_chamado (tenant_id, tipo, pedido_id, mensagem) values ($1,'outro',$2,'cadê?') returning id`, [T, id]);
    let s = await atendimento.situacaoNaEmpresa(T, caso);
    expect(s).toMatchObject({ entregador: { id: carlos, nome: 'Carlos Moto' }, appLigado: true, podeAvisar: true, porQueNao: null, avisos: [] });
    expect(s.motivos.map((m) => m.valor)).toEqual(['onde_esta', 'demora', 'faltou_item', 'faltou_troco', 'outro']);
    await expect(atendimento.avisarNaEmpresa(T, caso, { motivo: 'xyz' }, { id: ana, perfil: 'gerente' }, 'web')).rejects.toThrow('Escolha o motivo');
    await expect(atendimento.avisarNaEmpresa(T, caso, { motivo: 'outro', nota: 'x'.repeat(301) }, { id: ana, perfil: 'gerente' }, 'web')).rejects.toThrow('cabe em 300');
    expect(await atendimento.avisarNaEmpresa(T, caso, { motivo: 'faltou_troco', nota: 'Levar R$ 10 de troco' }, { id: ana, perfil: 'gerente' }, 'web')).toMatchObject({ ok: true, appLigado: true });
    s = await atendimento.situacaoNaEmpresa(T, caso);
    expect(s.avisos).toEqual([
      expect.objectContaining({ origem: 'atendimento', motivo: 'faltou_troco', rotulo: 'Faltou o troco', texto: 'Levar R$ 10 de troco', enviadoPor: 'Ana Atendente', resposta: null }),
    ]);
    // o entregador responde no app: o caso vê
    await avisos.responder(eu(), s.avisos[0].id, { acao: 'a_caminho' });
    expect((await atendimento.situacaoNaEmpresa(T, caso)).avisos[0]).toMatchObject({ resposta: 'a_caminho', respostaSaiu: true });
    // com o app dele fechado: grava do mesmo jeito, e a tela sabe (pede para ligar para ele); a auditoria também
    await appHa(carlos, 30);
    expect((await atendimento.situacaoNaEmpresa(T, caso)).appLigado).toBe(false);
    auditados.length = 0;
    const semVer = await atendimento.avisarNaEmpresa(T, caso, { motivo: 'outro', nota: 'Volte à loja' }, { id: ana, perfil: 'gerente' }, 'web');
    expect(semVer).toEqual({ ok: true, id: expect.any(String), appLigado: false });
    expect((await doPedido(id)).some((a: any) => a.id === semVer.id)).toBe(true);
    expect(auditados).toEqual([expect.objectContaining({ acao: 'avisou_o_entregador', detalhe: expect.objectContaining({ avisoId: semVer.id, appLigado: false }) })]);
    // caso resolvido: não avisa mais
    await q(`update atendimento_chamado set status = 'resolvido' where id = $1`, [caso]);
    await expect(atendimento.avisarNaEmpresa(T, caso, { motivo: 'outro' }, { id: ana, perfil: 'gerente' }, 'web')).rejects.toThrow('já foi resolvido');
    // pedido sem entregador pelo app: o bloco nem aparece
    const semEntregador = await pedido({ entregador: null });
    const [{ id: caso2 }] = await q(`insert into atendimento_chamado (tenant_id, tipo, pedido_id) values ($1,'outro',$2) returning id`, [T, semEntregador]);
    expect(await atendimento.situacaoNaEmpresa(T, caso2)).toMatchObject({ entregador: null, appLigado: null, podeAvisar: false });
    await expect(atendimento.avisarNaEmpresa(T, caso2, { motivo: 'outro' }, { id: ana, perfil: 'gerente' }, 'web')).rejects.toThrow('entregador pelo app');
  });

  it('"Minhas entregas": as entregas do período que compõem os ganhos — dele, entregues/concluídas, não acertadas', async () => {
    entregador.perfilDeEntregador = async () => ({ periodicidade: 'dia' });
    await q(`delete from pedido_externo where tenant_id = $1`, [T]);
    const a = await pedido({ status: 'entregue', concluidoHaHoras: 0 });
    const b = await pedido({ status: 'concluido', concluidoHaHoras: 0 });
    await pedido({ status: 'concluido', concluidoHaHoras: 0, entregador: outro });
    await pedido({ status: 'despachado' });
    const acertado = await pedido({ status: 'concluido', concluidoHaHoras: 0 });
    await q(`update pedido_externo set entregador_fechamento_id = gen_random_uuid() where id = $1`, [acertado]);
    const r = await entregador.entregas(eu());
    expect(r.periodicidade).toBe('dia');
    expect(r.entregas.map((e: any) => e.id).sort()).toEqual([a, b].sort());
    expect(r.entregas.find((e: any) => e.id === a)).toMatchObject({ status: 'entregue', canal: 'cardapio', cliente: 'Maria Silva', taxaCentavos: 0 });
    await expect(entregador.entregas({ ...eu(), funcaoNome: 'Caixa' })).rejects.toThrow('Apenas entregadores');
  });

  // Q6 (30/11/2026 — o dono: "dados do pedido com o entregador que saiu… se tiver contato liberado, já encaminhar ao cliente
  // se ele quiser"): o cliente pede o número → o entregador é avisado pelo app → o atendente recebe o contato SÓ com a
  // permissão dele, e o "já avisado" pela leitura do banco (nunca pela palavra da IA).
  it('Q6: o cliente pede o número do entregador — avisado pelo app; o contato vai ao atendente só com a permissão', async () => {
    const TEL = '21955554444';
    const SENHA = 'senha-do-robo-q6';
    const INST = `inst-${randomUUID()}`;
    const antesDoSegredo = process.env.BOT_RESOLVER_SECRET;
    process.env.BOT_RESOLVER_SECRET = SENHA;
    const permitir = (sim: boolean) =>
      q(
        `insert into entregador_preferencia (colaborador_id, tenant_id, compartilha_contato) values ($1,$2,$3)
         on conflict (colaborador_id) do update set compartilha_contato = excluded.compartilha_contato`,
        [carlos, T, sim],
      );
    try {
      await q(`update cardapio_config set evolution_instancia = $2 where tenant_id = $1`, [T, INST]);
      await q(`update colaborador set telefone = '21977776666' where id = $1`, [carlos]);
      // O Carlos começa sem outra entrega na rua (a dos testes de antes saiu antes deste pedido e o seguraria — a vez do cliente,
      // `delivery/vez-do-cliente.ts`; ela é provada mais abaixo, com uma entrega de antes de propósito).
      await q(`update pedido_externo set status = 'concluido', concluido_em = now() where tenant_id = $1 and status = 'despachado'`, [T]);
      const id = await pedido({ tel: TEL });
      // O endereço do pedido deste telefone vai ao atendente (25/12/2026: "não consigo ver o endereço" logo depois do resumo).
      await q(`update pedido_externo set tipo = 'entrega', endereco = 'Rua Exemplo, 10, Centro', endereco_referencia = 'portão azul' where id = $1`, [id]);
      await q(`update pedido_externo set entregador_nome = 'Carlos Moto' where id = $1`, [id]);
      await permitir(false);
      const wa = new WhatsappService(db);
      const acompanhar = async () => {
        const lista: any[] = await wa.pedidosPorTelefoneBot(INST, SENHA, `55${TEL}`);
        expect(lista).toHaveLength(1);
        expect(lista[0].enderecoNoPedido).toBe('Rua Exemplo, 10, Centro · portão azul');
        return { a: lista[0].acompanhar, json: JSON.stringify(lista) };
      };

      // antes de o cliente pedir: sem contato (não liberou) e sem aviso
      expect((await acompanhar()).a).toMatchObject({ quemEntrega: 'loja', contatoDoEntregador: null, entregadorAvisado: false });

      // "me passa o número do entregador": o entregador fica sabendo pelo app — e o atendente sabe que ele foi avisado
      expect(await avisarPelaMensagemDoCliente(db, { tenantId: T, telefone: `55${TEL}`, texto: 'me passa o número do entregador' })).toMatchObject({
        estado: 'avisado',
      });
      expect((await doPedido(id)).map((a: any) => [a.origem, a.motivo, a.colaborador_id])).toEqual([['robo', 'onde_esta', carlos]]);
      const semPermissao = await acompanhar();
      expect(semPermissao.a).toMatchObject({ contatoDoEntregador: null, entregadorAvisado: true });
      expect(semPermissao.json).not.toContain('77776666'); // o telefone não sai sem a permissão

      // com o app dele fechado e o aviso sem ver, o atendente não diz "o entregador já foi avisado" (ERR-1943); ele viu: diz
      await appHa(carlos, 11);
      expect((await acompanhar()).a.entregadorAvisado).toBe(false);
      await q(`update entregador_aviso set visto_em = now() where pedido_id = $1`, [id]);
      expect((await acompanhar()).a.entregadorAvisado).toBe(true);
      await q(`update entregador_aviso set visto_em = null where pedido_id = $1`, [id]);
      await appHa(carlos, 0);

      // com a permissão: o nome e o telefone como o cliente lê
      await permitir(true);
      expect((await acompanhar()).a).toMatchObject({ contatoDoEntregador: { nome: 'Carlos Moto', telefone: '(21) 97777-6666' }, entregadorAvisado: true });

      // A VEZ DO CLIENTE (pedido do dono, 07/12/2026): com outra entrega do Carlos antes desta (saiu antes e ainda está na rua),
      // o contato não vai — nem com a permissão — até ele vir a este cliente; entregue a de antes, volta.
      const antes = await pedido({ tel: '21900001111' });
      await q(`update pedido_externo set despachado_em = now() - interval '15 minutes' where id = $1`, [antes]);
      const naoEAVez = await acompanhar();
      expect(naoEAVez.a).toMatchObject({ esperaAVez: true, avisaNaVez: true, contatoDoEntregador: null, chegaPorVoltaDe: null, entregadorAvisado: true });
      expect(naoEAVez.json).not.toContain('77776666');
      // ERR-1950: com o app dele fechado, o "está indo até você" não vai sair — o atendente fica sabendo para não prometer.
      await appHa(carlos, 11);
      expect((await acompanhar()).a).toMatchObject({ esperaAVez: true, avisaNaVez: false });
      await appHa(carlos, 0);
      await q(`update pedido_externo set status = 'entregue', entregue_em = now() where id = $1`, [antes]);
      expect((await acompanhar()).a).toMatchObject({ esperaAVez: false, contatoDoEntregador: { nome: 'Carlos Moto', telefone: '(21) 97777-6666' } });

      // o entregador respondeu no app: o aviso fechou — "avisado" volta a falso (o cliente já recebeu a resposta dele)
      await q(`update entregador_aviso set respondido_em = now(), resposta = 'a_caminho' where pedido_id = $1`, [id]);
      expect((await acompanhar()).a.entregadorAvisado).toBe(false);

      // o pedido trocou de mão: o aviso aberto do entregador antigo não vale para o novo; o contato é o do novo (sem permissão)
      await q(`update entregador_aviso set respondido_em = null, resposta = null where pedido_id = $1`, [id]);
      await q(`update pedido_externo set entregador_id = $2 where id = $1`, [id, outro]);
      expect((await acompanhar()).a).toMatchObject({ contatoDoEntregador: null, entregadorAvisado: false });

      // entregue: nada de acompanhar (o texto da situação basta) — o número não vai depois da entrega
      await q(`update pedido_externo set entregador_id = $2, status = 'concluido', concluido_em = now() where id = $1`, [id, carlos]);
      const lista: any[] = await wa.pedidosPorTelefoneBot(INST, SENHA, `55${TEL}`);
      expect(lista[0].acompanhar).toBeUndefined();
      expect(JSON.stringify(lista)).not.toContain('77776666');
    } finally {
      if (antesDoSegredo === undefined) delete process.env.BOT_RESOLVER_SECRET;
      else process.env.BOT_RESOLVER_SECRET = antesDoSegredo;
      await q(`delete from entregador_preferencia where colaborador_id = $1`, [carlos]).catch(() => {});
      await q(`update cardapio_config set evolution_instancia = null where tenant_id = $1`, [T]).catch(() => {});
    }
  });

  // C12 (30/11/2026 — correção do dono no protótipo do cancelamento pelo cliente): "se o pedido for cancelado, só informar ao
  // entregador para desconsiderar o pedido e ir para o próximo ou, se for o caso, retornar à loja"; "se estiver em tratativas,
  // pede o aguardo dele". Os dois vão como `outro` (a 391 só aceita os cinco motivos) e o rótulo sai do começo do texto.
  it('C12: cancelado com ele na rua — "siga para a próxima" (outra parada) ou "volte à loja"; uma vez; o rótulo no app', async () => {
    const saida = randomUUID();
    const a = await pedido();
    const b = await pedido();
    await q(`update pedido_externo set saida_id = $2 where id = any($1::uuid[])`, [[a, b], saida]);
    const [{ display_id: numA }] = await q(`select display_id from pedido_externo where id = $1`, [a]);
    // A ainda tem o B na mesma saída: segue para a próxima.
    await q(`update pedido_externo set status = 'cancelado' where id = $1`, [a]);
    expect(await avisarEntregadorDoCancelado(db, T, a)).toBe(true);
    expect(await avisarEntregadorDoCancelado(db, T, a)).toBe(false); // uma vez só
    const [avisoA] = await doPedido(a);
    expect(avisoA).toMatchObject({ origem: 'atendimento', motivo: 'outro', colaborador_id: carlos });
    expect(avisoA.texto).toBe(`Pedido cancelado #${numA}: desconsidere este pedido e siga para a próxima entrega.`);
    // B, o último da saída: volta à loja.
    await q(`update pedido_externo set status = 'cancelado' where id = $1`, [b]);
    expect(await avisarEntregadorDoCancelado(db, T, b)).toBe(true);
    expect((await doPedido(b))[0].texto).toMatch(/: desconsidere este pedido e volte à loja\.$/);
    // O app mostra os dois com o rótulo certo.
    const meus = await avisos.meus(eu());
    expect(meus.find((x: any) => x.pedido?.id === a)).toMatchObject({ rotulo: 'Pedido cancelado', texto: avisoA.texto });
    // Fora: pedido que não saiu (sem saída), retirada, sem entregador, ainda não cancelado.
    const naoSaiu = await pedido({ status: 'cancelado' });
    expect(await avisarEntregadorDoCancelado(db, T, naoSaiu)).toBe(false);
    const vivo = await pedido();
    await q(`update pedido_externo set saida_id = $2 where id = $1`, [vivo, randomUUID()]);
    expect(await avisarEntregadorDoCancelado(db, T, vivo)).toBe(false);
  });

  it('C12: "não vou receber" — o aviso de aguardar a loja vai como recado do atendimento, com o rótulo "Cliente não vai receber"', async () => {
    const id = await pedido();
    const [{ display_id: num }] = await q(`select display_id from pedido_externo where id = $1`, [id]);
    const r = await avisarEntregador(db, { tenantId: T, pedidoId: id, origem: 'atendimento', motivo: 'outro', texto: textoDoNaoVaiReceber(num) });
    expect(r.estado).toBe('avisado');
    const meu = (await avisos.meus(eu())).find((x: any) => x.id === r.id);
    expect(meu).toMatchObject({ rotulo: 'Cliente não vai receber' });
    expect(meu?.texto).toBe(`O cliente disse pelo WhatsApp que não vai receber o pedido #${num} e pediu o cancelamento. Segure o pedido e aguarde a loja decidir antes de seguir.`);
  });
});
