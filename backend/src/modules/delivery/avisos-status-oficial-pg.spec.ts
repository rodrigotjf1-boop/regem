import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { DeliveryService } from './delivery.service';
import { avisosDoPronto } from './aviso-do-pronto';
import { EntregadorService } from '../entregador/entregador.service';
import { MOTIVO_SAIU_HA_MUITO, pegarOAvisoDaVez } from './vez-do-cliente';
import { entregadorUsaOAppNoTurno } from '../../common/app-do-entregador';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { MOTIVO_CANCELADO_TARDE, MOTIVO_ENTREGA_MARCADA_TARDE } from '../../common/entrega-marcada-tarde';
import { MOTIVO_CANCELADO_COM_OUTRO } from './cancelado-com-outro-pedido';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DE STATUS NA LOJA COM A API OFICIAL (ERR-337, 31/10/2026): a conferência "o cliente já conversou?" comparava
// o telefone do pedido (sem o 55) com o da conversa (com o 55) por igualdade — nunca casava, e NENHUM aviso (confirmado,
// saiu, cancelado…) saía por WhatsApp. Agora o próprio Regem manda pelo número oficial, achando a conversa pela CHAVE do
// telefone: na janela de 24 h, o texto; fora dela, o modelo aprovado; sem modelo ou sem conversa, só no cardápio. A
// tabela das conversas é só da nuvem: o teste aplica a 215 (o banco do CI é o de uma loja).
// A VEZ DO CLIENTE (pedido do dono, 07/12/2026 — `vez-do-cliente.ts`): o registro da vez também é só da nuvem (568) — os avisos
// "já está na rua" e "o entregador está indo até você" estão aqui (ERR-451: o teste novo de área só da nuvem entra na spec que já
// monta as tabelas dela).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('avisos-status-oficial-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const MIG_215 = MIG('215_whatsapp_mensagem.sql');
// Os modelos (227 + 236) também são só da nuvem. A 227 mexe ainda na `campanha`, que o banco de loja não tem: daqui só
// os comandos da `whatsapp_template`.
const daTabelaDeModelos = (arq: string) =>
  readFileSync(MIG(arq), 'utf8')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => /whatsapp_template/.test(s) && !/alter table campanha/i.test(s));

descrever('avisos de status pela API oficial (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const saidas: any[] = [];
  const oficial = {
    enviarTexto: async (_t: string, para: string, texto: string) => void saidas.push({ como: 'texto', para, texto }),
    enviarLink: async (_t: string, para: string, corpo: string, url: string, rotulo: string) => void saidas.push({ como: 'link', para, corpo, url, rotulo }),
    enviarTemplate: async (_t: string, para: string, nome: string, idioma: string, params: string[], opts: any) =>
      void saidas.push({ como: 'modelo', para, nome, idioma, params, rastreio: opts?.rastreio ?? null }),
    // "Cheguei" (mig 354): o aviso de pronto da retirada com o botão de resposta.
    enviarOpcoes: async (_t: string, para: string, corpo: string, opcoes: any[]) => void saidas.push({ como: 'opcoes', para, corpo, opcoes }),
  } as any;
  // O WhatsApp por QR (Evolution) da loja: o "sem contato" sai por ele quando a loja não é da oficial (Bloco 3).
  const qr = { enviar: async (_t: string, numero: string, texto: string) => void saidas.push({ como: 'qr', para: numero, texto }) } as any;
  // Os opcionais do construtor na ordem: cardapioWeb, ifood, food99, anotaai, gogemAviso, auditoria, oficial, qr.
  const svc: any = new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => true }, { flashPedidos: () => undefined },
    undefined, undefined, undefined, undefined, undefined, undefined, oficial, qr);
  const empresas: string[] = [];
  const antes = { cardapio: process.env.CARDAPIO_PUBLIC_URL, otp: process.env.OTP_WEBHOOK_URL };

  beforeAll(async () => {
    process.env.CARDAPIO_PUBLIC_URL = 'https://app.dmsregem.com';
    delete process.env.OTP_WEBHOOK_URL;
    // De novo quando o DDL corre com o de outra spec no mesmo banco (ERR-194).
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG_215, 'utf8'))));
    for (const s of [...daTabelaDeModelos('227_whatsapp_template.sql'), ...daTabelaDeModelos('236_whatsapp_template_evento.sql')])
      await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(s)));
    // Só da nuvem: o "compartilhar meu contato" do entregador.
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('208_entregador_preferencia.sql'), 'utf8'))));
    // Só da nuvem: o registro da vez do cliente (07/12/2026).
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('568_pedido_aviso_vez.sql'), 'utf8'))));
    // Só da nuvem: o aviso no histórico do cardápio online (o "Pedido entregue" que já saiu não sai de novo — ERR-1890).
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('237_pedido_notificacao.sql'), 'utf8'))));
  });
  beforeEach(() => {
    saidas.length = 0;
  });
  afterAll(async () => {
    if (antes.cardapio !== undefined) process.env.CARDAPIO_PUBLIC_URL = antes.cardapio;
    else delete process.env.CARDAPIO_PUBLIC_URL;
    if (antes.otp !== undefined) process.env.OTP_WEBHOOK_URL = antes.otp;
    if (empresas.length) {
      for (const t of ['whatsapp_mensagem', 'whatsapp_template', 'pedido_envio', 'pedido_notificacao', 'pedido_aviso_vez', 'pedido_externo', 'entregador_posicao', 'entregador_preferencia', 'colaborador', 'cardapio_config'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function loja(provedor: 'cloud' | 'evolution') {
    const t = (await q(`insert into empresa (nome) values ('teste avisos de status') returning id`))[0].id as string;
    empresas.push(t);
    await q(`insert into cardapio_config (tenant_id, token, ativo, provedor, wa_cloud_phone_id) values ($1,$2,true,$3,$4)`, [
      t,
      `tk-${randomUUID()}`,
      provedor,
      `ph-${randomUUID().slice(0, 12)}`,
    ]);
    return t;
  }
  const conversa = (t: string, horasAtras = 0) =>
    q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values ($1,'5521987654321','entrada','oi', now() - make_interval(hours => $2))`, [
      t,
      horasAtras,
    ]);
  const modelo = (t: string, nome: string, evento: string) =>
    q(`insert into whatsapp_template (tenant_id, nome, evento, status, categoria, corpo) values ($1,$2,$3,'aprovado','UTILITY','Oi {{1}}!')`, [t, nome, evento]);
  // O pedido guarda o telefone SEM o 55; a conversa da API oficial, COM.
  const pedido = (status: string, extra: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    canal: 'cardapio',
    tipo: 'entrega',
    status,
    clienteNome: 'Rodrigo Teste',
    clienteTelefone: '21987654321',
    displayId: '66',
    numero: 27,
    total: 30,
    ...extra,
  });

  it('o caso do teste: cancelado, cliente conversou há pouco → o texto sai pelo número oficial, sem quem autorizou', async () => {
    const t = await loja('cloud');
    await conversa(t);
    await svc.enviarAvisoStatus(t, pedido('cancelado', { motivoCancelamento: 'Cancelamento solicitado pelo cliente (autorizado por Fulano Gerente)' }));
    expect(saidas).toEqual([
      { como: 'texto', para: '5521987654321', texto: '*Pedido cancelado*\nSeu pedido #66 foi cancelado. Motivo: Cancelamento solicitado pelo cliente.' },
    ]);
  });

  // ERR-2115 (30/12/2026): os avisos de encomenda com sinal chegavam ao n8n, que manda pelo número de antes da troca.
  it('o aviso com o texto pronto (encomenda) não vai ao n8n: sai pelo número oficial na janela, e fica no cardápio online', async () => {
    process.env.OTP_WEBHOOK_URL = 'https://n8n.exemplo.com/webhook/regem';
    try {
      const t = await loja('cloud');
      const [cli] = await q(`insert into cliente (tenant_id, nome, telefone) values ($1,'Rodrigo Teste','21987654321') returning id`, [t]);
      const [p] = await q(
        `insert into pedido_externo (tenant_id, canal, status, cliente_id, cliente_telefone) values ($1,'cardapio','em_producao',$2,'21987654321') returning id`,
        [t, cli.id],
      );
      const aviso = { evento: 'encomenda_sinal_pago', pedidoId: p.id, telefone: '21987654321', texto: '✅ Encomenda confirmada! Recebemos seu sinal.' };
      expect(await svc.notificarN8n(t, aviso)).toEqual({ saiu: false, motivo: 'o cliente não escreveu para a loja nas últimas 24 h: o aviso ficou no cardápio online' });
      await conversa(t, 1);
      expect(await svc.notificarN8n(t, aviso)).toEqual({ saiu: true });
      expect(saidas).toEqual([{ como: 'texto', para: '5521987654321', texto: aviso.texto }]);
      const noCardapio = await q(`select evento, titulo, texto from pedido_notificacao where tenant_id = $1`, [t]);
      expect(noCardapio).toEqual([1, 2].map(() => ({ evento: 'encomenda_sinal_pago', titulo: 'Encomenda confirmada', texto: aviso.texto })));
      // Sem o texto pronto, não há o que mandar — e continua sem ir ao n8n.
      expect(await svc.notificarN8n(t, { evento: 'codigo_entrega', pedidoId: p.id, telefone: '21987654321', codigoEntrega: '4821' })).toMatchObject({ saiu: false });
      expect(saidas).toHaveLength(1);
      await q('delete from pedido_notificacao where tenant_id = $1', [t]);
      await q('delete from pedido_envio where tenant_id = $1', [t]).catch(() => {});
      await q('delete from pedido_externo where tenant_id = $1', [t]);
      await q('delete from cliente where tenant_id = $1', [t]);
    } finally {
      delete process.env.OTP_WEBHOOK_URL;
    }
  });

  it('saiu para entrega, na janela: vai com o botão "Acompanhar entrega" (o rastreio do pedido)', async () => {
    const t = await loja('cloud');
    await conversa(t, 2);
    await svc.enviarAvisoStatus(t, pedido('despachado', { rastreioToken: 'rt-123', codigoEntrega: '4821' }));
    expect(saidas).toEqual([
      {
        como: 'link',
        para: '5521987654321',
        // O código de entrega lembrado a quem vai receber (01/11/2026).
        corpo:
          '*Saiu para entrega*\nSeu pedido #66 saiu para entrega! 🛵 Acompanhe a chegada pelo botão abaixo.\n🔑 Código de entrega: 4821. Informe ao entregador para liberar o pedido.',
        url: 'https://app.dmsregem.com/r/rt-123',
        rotulo: 'Acompanhar entrega',
      },
    ]);
  });

  // Onda 0 (01/11/2026): o "saiu" diz quando chega — a conta do rastreio, entregue pelo EntregadorService.
  it('saiu para entrega com previsão: "Chega por volta das …" no texto e no aviso ao n8n; sem previsão ou com erro, o texto de sempre', async () => {
    const t = await loja('cloud');
    await conversa(t, 1);
    try {
      svc.definirPrevisaoDeChegada(async () => 12);
      const possiveis = [0, 1].map((s) => DeliveryService.horaPorVolta(new Date(Date.now() + 12 * 60_000 + s * 1000)));
      await svc.enviarAvisoStatus(t, pedido('despachado', { rastreioToken: 'rt-7' }));
      const hora = /Chega por volta das (\d\dh\d\d)\./.exec(saidas[0].corpo)?.[1];
      expect(possiveis).toContain(hora);
      // A conta que falha (OSRM fora, banco fora) não derruba o aviso: sai sem a hora.
      saidas.length = 0;
      svc.definirPrevisaoDeChegada(async () => {
        throw new Error('OSRM fora');
      });
      await svc.enviarAvisoStatus(t, pedido('despachado', { rastreioToken: 'rt-7' }));
      expect(saidas[0].corpo).toBe('*Saiu para entrega*\nSeu pedido #66 saiu para entrega! 🛵 Acompanhe a chegada pelo botão abaixo.');
      // Conta absurda (mais de 3 h) também fica de fora.
      saidas.length = 0;
      svc.definirPrevisaoDeChegada(async () => 500);
      await svc.enviarAvisoStatus(t, pedido('despachado', { rastreioToken: 'rt-7' }));
      expect(saidas[0].corpo).not.toContain('Chega por volta');
      // Loja por QR: a hora vai ao n8n, que põe na mensagem.
      const tq = await loja('evolution');
      svc.definirPrevisaoDeChegada(async () => 12);
      const n8n = jest.spyOn(svc, 'notificarN8n').mockResolvedValue({ saiu: true });
      try {
        await svc.enviarAvisoStatus(tq, pedido('despachado'));
        expect(possiveis).toContain((n8n.mock.calls[0][1] as any).previsaoChegada);
      } finally {
        n8n.mockRestore();
      }
    } finally {
      (svc as any).previsaoDeChegada = undefined;
    }
  });

  it('fora da janela de 24 h: o modelo aprovado do evento, com o primeiro nome (o código NÃO vai no modelo); sem modelo, não sai por WhatsApp', async () => {
    const t = await loja('cloud');
    await conversa(t, 30);
    await modelo(t, 'pedido_saiu_entrega', 'saiu_entrega');
    // A Meta reprova modelo de utilidade com código de verificação: o código fica na página do botão de rastreio.
    await svc.enviarAvisoStatus(t, pedido('despachado', { rastreioToken: 'rt-9', codigoEntrega: '4821' }));
    expect(saidas).toEqual([{ como: 'modelo', para: '5521987654321', nome: 'pedido_saiu_entrega', idioma: 'pt_BR', params: ['Rodrigo'], rastreio: 'rt-9' }]);
    saidas.length = 0;
    await svc.enviarAvisoStatus(t, pedido('confirmado')); // sem modelo aprovado de "confirmado"
    expect(saidas).toEqual([]);
  });

  // "Cheguei" na retirada (Onda 3, mig 354): com o ajuste ligado, o aviso de pronto da retirada ensina o cliente a avisar.
  it('"Cheguei": pronto da retirada com o botão na janela; fora, o modelo com o botão (senão o de sempre); desligado, como sempre', async () => {
    const t = await loja('cloud');
    await q(`update cardapio_config set cheguei_ativo = true where tenant_id = $1`, [t]);
    await conversa(t, 1);
    await svc.enviarAvisoStatus(t, pedido('pronto', { tipo: 'retirada' }));
    expect(saidas).toEqual([
      {
        como: 'opcoes',
        para: '5521987654321',
        corpo: '*Pedido pronto*\nSeu pedido #66 está pronto para retirada! 🎉\nQuando chegar, toque em Cheguei.',
        opcoes: [{ id: 'cheguei', titulo: 'Cheguei' }],
      },
    ]);
    // fora da janela: o modelo com o botão quando a Meta já aprovou; só o de sempre, vai o de sempre
    const t2 = await loja('cloud');
    await q(`update cardapio_config set cheguei_ativo = true where tenant_id = $1`, [t2]);
    await conversa(t2, 30);
    await modelo(t2, 'pedido_pronto_retirada', 'pronto_retirada');
    saidas.length = 0;
    await svc.enviarAvisoStatus(t2, pedido('pronto', { tipo: 'retirada' }));
    expect(saidas).toEqual([{ como: 'modelo', para: '5521987654321', nome: 'pedido_pronto_retirada', idioma: 'pt_BR', params: ['Rodrigo'], rastreio: null }]);
    await modelo(t2, 'pedido_pronto_cheguei', 'pronto_retirada_cheguei');
    saidas.length = 0;
    await svc.enviarAvisoStatus(t2, pedido('pronto', { tipo: 'retirada' }));
    expect(saidas).toEqual([{ como: 'modelo', para: '5521987654321', nome: 'pedido_pronto_cheguei', idioma: 'pt_BR', params: ['Rodrigo'], rastreio: null }]);
    // desligado: o texto de sempre (na janela) e o modelo de sempre (fora), mesmo com o do botão aprovado
    await q(`update cardapio_config set cheguei_ativo = false where tenant_id = any($1::uuid[])`, [[t, t2]]);
    saidas.length = 0;
    await svc.enviarAvisoStatus(t, pedido('pronto', { tipo: 'retirada' }));
    await svc.enviarAvisoStatus(t2, pedido('pronto', { tipo: 'retirada' }));
    expect(saidas).toEqual([
      { como: 'texto', para: '5521987654321', texto: '*Pedido pronto*\nSeu pedido #66 está pronto para retirada! 🎉' },
      { como: 'modelo', para: '5521987654321', nome: 'pedido_pronto_retirada', idioma: 'pt_BR', params: ['Rodrigo'], rastreio: null },
    ]);
    // pelo QR: o n8n recebe a frase pronta só com o "Cheguei" ligado, e só no pronto da retirada
    const tq = await loja('evolution');
    const n8n = jest.spyOn(svc, 'notificarN8n').mockResolvedValue({ saiu: true });
    try {
      await svc.enviarAvisoStatus(tq, pedido('pronto', { tipo: 'retirada' }));
      expect(n8n.mock.calls[0][1]).not.toHaveProperty('cheguei');
      await q(`update cardapio_config set cheguei_ativo = true where tenant_id = $1`, [tq]);
      await svc.enviarAvisoStatus(tq, pedido('pronto', { tipo: 'retirada' }));
      expect(n8n.mock.calls[1][1]).toMatchObject({ eventoStatus: 'pronto_retirada', cheguei: 'Quando chegar, responda CHEGUEI.' });
      await svc.enviarAvisoStatus(tq, pedido('confirmado', { tipo: 'retirada' }));
      expect(n8n.mock.calls[2][1]).not.toHaveProperty('cheguei');
    } finally {
      n8n.mockRestore();
    }
  });

  it('cliente que nunca escreveu, ou status sem aviso: nada pelo WhatsApp', async () => {
    const t = await loja('cloud');
    await svc.enviarAvisoStatus(t, pedido('confirmado'));
    expect(saidas).toEqual([]);
    await conversa(t);
    await svc.enviarAvisoStatus(t, pedido('novo'));
    expect(saidas).toEqual([]);
  });

  // O "PODE VIR BUSCAR" chega também a quem nunca escreveu (31/12/2026): 4 de 107 retiradas em 7 dias ficaram só com a notificação do
  // cardápio. Vai pelo modelo aprovado, ao celular do pedido; os outros avisos seguem sem abrir conversa (o teste de cima).
  it('pronto da retirada para quem nunca escreveu: o modelo aprovado vai ao celular do pedido; sem modelo ou com telefone fixo, diz por quê', async () => {
    const t = await loja('cloud');
    const semModelo = 'o cliente nunca escreveu para a loja e não há modelo aprovado pela Meta para este aviso';
    expect(await svc.enviarAvisoStatus(t, pedido('pronto', { tipo: 'retirada', clienteId: randomUUID() }))).toEqual({
      saiu: false,
      motivo: `${semModelo}: o aviso ficou no cardápio online`,
    });
    // O pedido sem cliente identificado não tem conta onde o aviso fique: a frase não promete.
    expect(await svc.enviarAvisoStatus(t, pedido('pronto', { tipo: 'retirada' }))).toEqual({ saiu: false, motivo: semModelo });
    expect(saidas).toEqual([]);
    await modelo(t, 'pedido_pronto_retirada', 'pronto_retirada');
    expect(await svc.enviarAvisoStatus(t, pedido('pronto', { tipo: 'retirada' }))).toEqual({ saiu: true });
    expect(saidas).toEqual([{ como: 'modelo', para: '5521987654321', nome: 'pedido_pronto_retirada', idioma: 'pt_BR', params: ['Rodrigo'], rastreio: null }]);
    // O telefone fixo não recebe WhatsApp: nada sai, com o motivo.
    saidas.length = 0;
    expect(await svc.enviarAvisoStatus(t, pedido('pronto', { tipo: 'retirada', clienteTelefone: '2122223333' }))).toEqual({
      saiu: false,
      motivo: 'o telefone do cliente não é um celular do Brasil',
    });
    // O "confirmado" com modelo aprovado continua sem abrir conversa com quem nunca escreveu.
    await modelo(t, 'pedido_confirmado', 'confirmado');
    expect(await svc.enviarAvisoStatus(t, pedido('confirmado', { tipo: 'retirada' }))).toMatchObject({ saiu: false });
    // Na entrega o "pronto" não avisa ninguém: nem resultado há.
    expect(await svc.enviarAvisoStatus(t, pedido('pronto'))).toBeNull();
    expect(saidas).toEqual([]);
  });

  it('loja na Evolution: segue pelo n8n, como sempre (o Regem não manda pela oficial); o "saiu" leva o código ao n8n', async () => {
    const t = await loja('evolution');
    await conversa(t);
    const n8n = jest.spyOn(svc, 'notificarN8n').mockResolvedValue({ saiu: true });
    try {
      await svc.enviarAvisoStatus(t, pedido('cancelado', { codigoEntrega: '4821' }));
      expect(saidas).toEqual([]);
      expect(n8n.mock.calls[0][1]).not.toHaveProperty('codigoEntrega'); // só o "saiu para entrega" lembra o código
      await svc.enviarAvisoStatus(t, pedido('despachado', { codigoEntrega: '4821' }));
      expect(n8n.mock.calls[1][1]).toMatchObject({ eventoStatus: 'saiu_entrega', codigoEntrega: '4821' });
      await svc.enviarAvisoStatus(t, pedido('despachado', { codigoEntrega: '4821', tipo: 'retirada' }));
      expect(n8n.mock.calls[2][1]).not.toHaveProperty('codigoEntrega');
    } finally {
      n8n.mockRestore();
    }
  });

  // Bloco 5 (01/11/2026, ERR-341): o "estou chegando" do entregador ia ao n8n com a "janela aberta" medida pela
  // igualdade do telefone (sem × com o 55) — nunca casava, e o cliente da loja oficial não recebia o aviso.
  it('"estou chegando" na loja oficial: na janela, o texto (o entregador só se ele autorizou); fora, o modelo aprovado; Evolution, o n8n', async () => {
    // O código de entrega fixo (a coluna sorteia um por padrão); null = pedido sem código.
    const pedidoNoBanco = async (t: string, codigo: string | null = '4821') =>
      (
        await q(
          `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, codigo_entrega)
           values ($1,'cardapio','70','Rodrigo Teste','21987654321','entrega','[]'::jsonb,30,'despachado',$2) returning id`,
          [t, codigo],
        )
      )[0].id as string;
    const t = await loja('cloud');
    await conversa(t, 1);
    const id = await pedidoNoBanco(t);
    expect(await svc.avisarChegada(t, id, { nome: 'Carlos', telefone: '21911112222' })).toEqual({ saiu: true });
    expect(saidas).toEqual([
      {
        como: 'texto',
        para: '5521987654321',
        texto:
          '*Pedido chegando*\nSeu pedido #70 está chegando! 🛵 O entregador Carlos (21911112222) está a poucos minutos daí.\n🔑 Tenha em mãos o código 4821 para liberar o pedido.',
      },
    ]);
    saidas.length = 0;
    await svc.avisarChegada(t, id, { nome: null, telefone: null }); // o entregador não autorizou o contato
    expect(saidas[0].texto).toBe('*Pedido chegando*\nSeu pedido #70 está chegando! 🛵 O entregador está a poucos minutos daí.\n🔑 Tenha em mãos o código 4821 para liberar o pedido.');
    saidas.length = 0;
    await svc.avisarChegada(t, await pedidoNoBanco(t, null), { nome: null, telefone: null }); // pedido sem código
    expect(saidas[0].texto).toBe('*Pedido chegando*\nSeu pedido #70 está chegando! 🛵 O entregador está a poucos minutos daí.');

    // Fora da janela de 24 h: sem o modelo, não sai e diz por quê; com o modelo aprovado, o modelo com o primeiro nome.
    saidas.length = 0;
    const t2 = await loja('cloud');
    await conversa(t2, 30);
    const id2 = await pedidoNoBanco(t2);
    expect(await svc.avisarChegada(t2, id2, { nome: null, telefone: null })).toMatchObject({ saiu: false, motivo: expect.stringContaining('sem modelo aprovado') });
    expect(saidas).toEqual([]);
    await modelo(t2, 'pedido_chegando', 'chegando');
    expect(await svc.avisarChegada(t2, id2, { nome: null, telefone: null })).toEqual({ saiu: true });
    // (o rastreio do pedido vai junto, mas só entra num modelo com botão de rastreio — o "chegando" não tem)
    expect(saidas).toEqual([expect.objectContaining({ como: 'modelo', para: '5521987654321', nome: 'pedido_chegando', idioma: 'pt_BR', params: ['Rodrigo'] })]);

    // Loja na Evolution: nada pela oficial — o entregador segue pelo n8n, como sempre.
    saidas.length = 0;
    const t3 = await loja('evolution');
    expect(await svc.avisarChegada(t3, await pedidoNoBanco(t3), { nome: null, telefone: null })).toBeNull();
    expect(saidas).toEqual([]);
  });

  // Bloco 3 (01/11/2026): o entregador não consegue falar com o cliente — o app do entregador ou o painel.
  describe('"não consigo falar com o cliente"', () => {
    /** Um pedido de entrega a caminho, com o entregador (que autorizou ou não mostrar o contato) e o rastreio. */
    async function emRota(t: string, opts: { compartilha?: boolean; canal?: string; status?: string } = {}) {
      const [c] = await q(`insert into colaborador (tenant_id, nome, telefone) values ($1,'Carlos Moto','21911112222') returning id`, [t]);
      if (opts.compartilha != null)
        await q(`insert into entregador_preferencia (colaborador_id, tenant_id, compartilha_contato) values ($1,$2,$3)`, [c.id, t, opts.compartilha]);
      return (
        await q(
          `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, entregador_id, entregador_nome, rastreio_token, codigo_entrega)
           values ($1,$2,'81','Rodrigo Teste','21987654321','entrega','[]'::jsonb,30,$3,$4,'Carlos Moto','rt-81','4821') returning id`,
          [t, opts.canal ?? 'cardapio', opts.status ?? 'despachado', c.id],
        )
      )[0].id as string;
    }

    it('loja oficial, na janela: o texto com o botão de onde ele está; o contato só se o entregador autorizou', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      expect(await svc.avisarSemContato(t, await emRota(t, { compartilha: true }))).toEqual({ saiu: true });
      expect(saidas).toEqual([
        {
          como: 'link',
          para: '5521987654321',
          corpo:
            '*O entregador está tentando falar com você*\nO entregador Carlos Moto está com o seu pedido #81 e não conseguiu falar com você. O telefone dele é 21911112222. Responda esta mensagem para combinar a entrega.\n🔑 Não esqueça do código 4821 para liberar o pedido.',
          url: 'https://app.dmsregem.com/r/rt-81',
          rotulo: 'Ver onde ele está',
        },
      ]);
      saidas.length = 0;
      await svc.avisarSemContato(t, await emRota(t)); // sem a preferência: não autorizou
      expect(saidas[0].corpo).toBe(
        '*O entregador está tentando falar com você*\nO entregador está com o seu pedido #81 e não conseguiu falar com você. Responda esta mensagem para combinar a entrega.\n🔑 Não esqueça do código 4821 para liberar o pedido.',
      );
    });

    it('loja oficial, fora da janela: o modelo pedido_sem_contato (sem modelo, não sai e diz por quê)', async () => {
      const t = await loja('cloud');
      await conversa(t, 30);
      const id = await emRota(t, { compartilha: true });
      expect(await svc.avisarSemContato(t, id)).toMatchObject({ saiu: false, motivo: expect.stringContaining('sem modelo aprovado') });
      await modelo(t, 'pedido_sem_contato', 'sem_contato');
      expect(await svc.avisarSemContato(t, id)).toEqual({ saiu: true });
      expect(saidas).toEqual([{ como: 'modelo', para: '5521987654321', nome: 'pedido_sem_contato', idioma: 'pt_BR', params: ['Rodrigo'], rastreio: 'rt-81' }]);
    });

    it('loja com o WhatsApp por QR: o Regem manda o texto pela Evolution, com o link (o n8n não trata este aviso)', async () => {
      const t = await loja('evolution');
      expect(await svc.avisarSemContato(t, await emRota(t))).toEqual({ saiu: true });
      expect(saidas).toEqual([
        {
          como: 'qr',
          para: '5521987654321',
          texto:
            '*O entregador está tentando falar com você*\nO entregador está com o seu pedido #81 e não conseguiu falar com você. Responda esta mensagem para combinar a entrega.\n🔑 Não esqueça do código 4821 para liberar o pedido.\n\nVeja onde ele está: https://app.dmsregem.com/r/rt-81',
        },
      ]);
    });

    it('pedido que não está a caminho, ou de outro canal (iFood, 99): recusa — e o "estou chegando" também não vai ao cliente do iFood', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      await expect(svc.avisarSemContato(t, await emRota(t, { status: 'pronto' }))).rejects.toThrow('não está a caminho');
      await expect(svc.avisarSemContato(t, await emRota(t, { canal: 'ifood' }))).rejects.toThrow('outro canal');
      expect(await svc.avisarChegada(t, await emRota(t, { canal: '99food' }), { nome: null, telefone: null })).toMatchObject({
        saiu: false,
        motivo: expect.stringContaining('outro canal'),
      });
      expect(saidas).toEqual([]);
    });
  });

  // A VEZ DO CLIENTE (pedido do dono, 07/12/2026 — `vez-do-cliente.ts`, mig 568): o cliente só acompanha o entregador quando ele
  // está vindo até ELE. Quem saiu com outra entrega do entregador antes recebe o "já está na rua" (com o link, sem a previsão) e
  // fica esperando; quando o ENTREGADOR conclui a de antes no app, recebe "o entregador está indo até você" — uma vez só. Nunca as
  // paradas. A de antes fechada pela loja (o acerto, com ele no balcão) não avisa ninguém, nem 2 h depois da saída (ERR-1950).
  describe('a vez do cliente (mig 568)', () => {
    const webhooks: any[] = [];
    const entregador = new EntregadorService(db, svc, {
      enviarEventoWebhook: async (_t: string, corpo: any) => {
        webhooks.push(corpo);
        return true;
      },
    } as any);
    beforeEach(() => {
      webhooks.length = 0;
    });
    afterEach(() => {
      svc.previsaoDeChegada = undefined;
    });

    /** Uma saída do entregador da loja com `n` pedidos na rua; o do cliente de teste é a parada `minha`. Os ids, na ordem. */
    async function saida(t: string, n: number, minha: number): Promise<string[]> {
      const entregadorId = randomUUID();
      const saidaId = randomUUID();
      const ids: string[] = [];
      for (let ordem = 1; ordem <= n; ordem++) {
        const meu = ordem === minha;
        const r = await q(
          `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status,
             entregador_id, saida_id, ordem_parada, despachado_em, rastreio_token, codigo_entrega)
           values ($1,'cardapio',$2,$3,$4,'entrega','[]'::jsonb,30,'despachado',$5,$6,$7, now() - interval '3 minutes',$8,$9)
           returning id::text as id`,
          [
            t,
            String(70 + ordem),
            meu ? 'Rodrigo Teste' : 'Outro Cliente',
            meu ? '21987654321' : '21911112222',
            entregadorId,
            saidaId,
            ordem,
            `rt${randomUUID().replace(/-/g, '')}`,
            meu ? '4821' : null,
          ],
        );
        ids.push(r[0].id);
      }
      return ids;
    }
    /** O pedido como o serviço lê (a linha do Drizzle). */
    const linha = async (id: string): Promise<any> => (await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.id, id)))[0];
    const registro = async (id: string) => (await q(`select situacao, motivo from pedido_aviso_vez where pedido_id = $1`, [id]))[0] ?? null;
    const entregue = (id: string) => q(`update pedido_externo set status = 'entregue' where id = $1`, [id]);
    const quemLeva = async (id: string): Promise<string> => (await linha(id)).entregadorId;
    /** O que o app do entregador que leva este pedido faz depois de concluir a entrega de antes. */
    const naVez = async (t: string, id: string) => entregador.avisarQuemChegouAVez({ tenantId: t, entregadorId: await quemLeva(id) });
    /** O celular de quem leva o pedido mandou a posição há `min` minutos. */
    const celularHa = async (t: string, id: string, min: number) =>
      q(
        `insert into entregador_posicao (colaborador_id, tenant_id, lat, lng, atualizado_em) values ($1,$2,-22.9,-43.2, now() - make_interval(mins => $3::int))
         on conflict (colaborador_id) do update set atualizado_em = excluded.atualizado_em`,
        [await quemLeva(id), t, min],
      );
    const rastreio = (token: string) => `https://app.dmsregem.com/r/${token}`;
    const CODIGO = '\n🔑 Código de entrega: 4821. Informe ao entregador para liberar o pedido.';
    /** O "saiu" de quem espera a vez: sem o app do entregador, nada além do que se sabe (ERR-1950). */
    const ESPERANDO = `*Saiu para entrega*\nSeu pedido #72 já está na rua com o entregador! 🛵 Acompanhe o pedido pelo botão abaixo.${CODIGO}`;
    /** O mesmo, com o entregador que usa o app: o segundo aviso vem, e o mapa mostra. */
    const ESPERANDO_COM_APP = `*Saiu para entrega*\nSeu pedido #72 já está na rua com o entregador! 🛵 Quando ele estiver vindo até você, avisamos por aqui e o mapa mostra onde ele está. Acompanhe o pedido pelo botão abaixo.${CODIGO}`;

    it('loja oficial, na janela: a 2ª parada recebe "já está na rua" com o botão, sem previsão (nem pedida), e espera; a 1ª, o de sempre', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const pedidas: string[] = [];
      svc.definirPrevisaoDeChegada(async (_t: string, id: string) => {
        pedidas.push(id);
        return 12;
      });
      const [, minha] = await saida(t, 2, 2);
      const ped = await linha(minha);
      await svc.enviarAvisoStatus(t, ped);
      expect(saidas).toEqual([{ como: 'link', para: '5521987654321', corpo: ESPERANDO, url: rastreio(ped.rastreioToken), rotulo: 'Acompanhar entrega' }]);
      expect(pedidas).toEqual([]);
      expect(await registro(minha)).toEqual({ situacao: 'aguardando', motivo: null });
      // Nunca as paradas, nem quantas entregas há antes.
      expect(saidas[0].corpo).not.toMatch(/parada|\dª|antes da sua|entregas? antes/i);
      // A 1ª parada de outra saída (a vez dela): o "saiu" de sempre, com a hora — e nada a esperar.
      saidas.length = 0;
      const [primeira] = await saida(t, 2, 1);
      await svc.enviarAvisoStatus(t, await linha(primeira));
      expect(saidas[0].corpo).toMatch(/^\*Saiu para entrega\*\nSeu pedido #71 saiu para entrega! 🛵 Chega por volta das \d\dh\d\d\. Acompanhe a chegada pelo botão abaixo\./);
      expect(pedidas).toEqual([primeira]);
      expect(await registro(primeira)).toBeNull();
    });

    // ERR-1950: o segundo aviso é o entregador quem dispara, no app — só se promete a quem é levado por quem usou o app neste turno.
    it('o "saiu" de quem espera só promete o segundo aviso com o entregador que usou o app neste turno', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const [, minha] = await saida(t, 2, 2);
      const id = await quemLeva(minha);
      const corpoHa = async (min: number) => {
        await celularHa(t, minha, min);
        saidas.length = 0;
        await svc.enviarAvisoStatus(t, await linha(minha));
        return saidas[0].corpo;
      };
      expect(await corpoHa(0)).toBe(ESPERANDO_COM_APP);
      expect(await corpoHa(11 * 60 + 59)).toBe(ESPERANDO_COM_APP);
      expect(await corpoHa(12 * 60 + 1)).toBe(ESPERANDO);
      // A pergunta sozinha: o celular de outra empresa, sem entregador, o banco fora — não promete.
      await celularHa(t, minha, 30);
      expect(await entregadorUsaOAppNoTurno(db, t, id)).toBe(true);
      expect(await entregadorUsaOAppNoTurno(db, await loja('cloud'), id)).toBe(false);
      for (const sem of [null, undefined, '', 'lixo']) expect([sem, await entregadorUsaOAppNoTurno(db, t, sem)]).toEqual([sem, false]);
      expect(await entregadorUsaOAppNoTurno({ execute: async () => Promise.reject(new Error('caiu')) }, t, id)).toBe(false);
    });

    it('a vez chegou: "o entregador está indo até você" com o botão e a previsão — uma vez só, com dois toques juntos', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const [antes, minha] = await saida(t, 2, 2);
      await svc.enviarAvisoStatus(t, await linha(minha));
      saidas.length = 0;
      // A de antes ainda na rua: nada.
      expect(await naVez(t, minha)).toBe(0);
      expect(saidas).toEqual([]);
      await entregue(antes);
      svc.definirPrevisaoDeChegada(async () => 9);
      // Outro entregador da loja conclui a dele: nada a ver com este cliente. Sem saber quem foi: nada.
      expect(await entregador.avisarQuemChegouAVez({ tenantId: t, entregadorId: randomUUID() })).toBe(0);
      expect(await entregador.avisarQuemChegouAVez({ tenantId: t, entregadorId: null })).toBe(0);
      expect(saidas).toEqual([]);
      const pegos = await Promise.all([naVez(t, minha), naVez(t, minha)]);
      expect(pegos[0] + pegos[1]).toBe(1);
      const ped = await linha(minha);
      expect(saidas).toHaveLength(1);
      expect(saidas[0]).toMatchObject({ como: 'link', para: '5521987654321', url: rastreio(ped.rastreioToken), rotulo: 'Acompanhar entrega' });
      expect(saidas[0].corpo).toMatch(
        /^\*O entregador está indo até você\*\nO entregador está indo até você com o seu pedido #72! 🛵 Chega por volta das \d\dh\d\d\. Acompanhe a chegada pelo botão abaixo\.\n🔑 Código de entrega: 4821\. Informe ao entregador para liberar o pedido\.$/,
      );
      expect(await registro(minha)).toEqual({ situacao: 'avisado', motivo: 'enviado' });
      // Já avisado: a vez não se pega de novo.
      saidas.length = 0;
      expect(await pegarOAvisoDaVez(db, t, minha)).toBe(false);
      expect(await naVez(t, minha)).toBe(0);
      expect(saidas).toEqual([]);
    });

    it('a vez chegou fora da janela de 24 h: o modelo "pedido_indo_ate_voce" com o rastreio; sem ele, não sai e o registro diz por quê', async () => {
      const t = await loja('cloud');
      await conversa(t, 30);
      await modelo(t, 'pedido_saiu_entrega', 'saiu_entrega');
      const [antes, minha] = await saida(t, 2, 2);
      const ped = await linha(minha);
      await svc.enviarAvisoStatus(t, ped);
      // O "saiu" fora da janela: o modelo de sempre do evento, com o botão do rastreio (que ainda não mostra o entregador).
      expect(saidas).toEqual([{ como: 'modelo', para: '5521987654321', nome: 'pedido_saiu_entrega', idioma: 'pt_BR', params: ['Rodrigo'], rastreio: ped.rastreioToken }]);
      expect(await registro(minha)).toMatchObject({ situacao: 'aguardando' });
      saidas.length = 0;
      await entregue(antes);
      expect(await naVez(t, minha)).toBe(1);
      expect(saidas).toEqual([]);
      expect(await registro(minha)).toEqual({
        situacao: 'avisado',
        motivo: 'não saiu: fora da janela de 24 h e sem modelo aprovado para este aviso: ficou no cardápio online',
      });
      // Com o modelo aprovado pela Meta: o "está indo" sai pelo modelo, com o rastreio.
      await modelo(t, 'pedido_indo_ate_voce', 'indo_ate_voce');
      const [antes2, minha2] = await saida(t, 2, 2);
      await svc.enviarAvisoStatus(t, await linha(minha2));
      saidas.length = 0;
      await entregue(antes2);
      expect(await naVez(t, minha2)).toBe(1);
      const ped2 = await linha(minha2);
      expect(saidas).toEqual([{ como: 'modelo', para: '5521987654321', nome: 'pedido_indo_ate_voce', idioma: 'pt_BR', params: ['Rodrigo'], rastreio: ped2.rastreioToken }]);
      expect(await registro(minha2)).toEqual({ situacao: 'avisado', motivo: 'enviado' });
    });

    it('loja por QR (n8n): o "saiu" leva aguardaAVez e nenhuma previsão; na vez, o link do rastreio vai ao n8n da loja (evento rastreio)', async () => {
      const t = await loja('evolution');
      const [antes, minha] = await saida(t, 2, 2);
      const pedidas: string[] = [];
      svc.definirPrevisaoDeChegada(async (_t: string, id: string) => {
        pedidas.push(id);
        return 12;
      });
      const n8n = jest.spyOn(svc, 'notificarN8n').mockResolvedValue({ saiu: true });
      try {
        await svc.enviarAvisoStatus(t, await linha(minha));
        expect(n8n.mock.calls[0][1]).toMatchObject({ evento: 'status', eventoStatus: 'saiu_entrega', aguardaAVez: true, codigoEntrega: '4821' });
        expect(n8n.mock.calls[0][1]).not.toHaveProperty('previsaoChegada');
        expect(pedidas).toEqual([]);
      } finally {
        n8n.mockRestore();
      }
      expect(await registro(minha)).toEqual({ situacao: 'aguardando', motivo: null });
      await entregue(antes);
      expect(await naVez(t, minha)).toBe(1);
      const ped = await linha(minha);
      expect(webhooks).toEqual([
        { evento: 'rastreio', telefone: '21987654321', cliente: 'Rodrigo Teste', numero: ped.numero, rastreioUrl: rastreio(ped.rastreioToken), codigoEntrega: '4821' },
      ]);
      expect(await registro(minha)).toEqual({ situacao: 'avisado', motivo: 'o link do rastreio foi ao n8n da loja' });
      expect(saidas).toEqual([]);
    });

    // ERR-1950: a loja por QR manda o link do rastreio à parte. Sem o app do entregador, o aviso da vez não vem: o link vai na saída.
    it('loja por QR, na saída de várias paradas: sem o app do entregador, o link vai já; com ele, só na vez; na oficial, o botão do "saiu" basta', async () => {
      const linksDe = async (provedor: 'cloud' | 'evolution', celular: number | null) => {
        const t = await loja(provedor);
        const [, minha] = await saida(t, 2, 2);
        if (celular !== null) await celularHa(t, minha, celular);
        webhooks.length = 0;
        await (entregador as any).enviarLinkNaVez(t, minha);
        return webhooks.map((w) => [w.evento, w.telefone]);
      };
      expect(await linksDe('evolution', null)).toEqual([['rastreio', '21987654321']]);
      expect(await linksDe('evolution', 5)).toEqual([]);
      expect(await linksDe('cloud', null)).toEqual([]);
    });

    it('o que o servidor da loja viu vale ("aguardaAVez" no aviso que vem dela); sem o campo (versão antiga) ou com lixo, a nuvem decide', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      // A nuvem ainda não tem a entrega de antes (o sincronismo): a loja diz que espera.
      const [sozinha] = await saida(t, 1, 1);
      await svc.avisoVindoDaLoja(t, { pedidoId: sozinha, evento: 'status', status: 'despachado', aguardaAVez: true });
      expect(saidas[0].corpo).toContain('já está na rua com o entregador');
      expect(await registro(sozinha)).toMatchObject({ situacao: 'aguardando' });
      // A nuvem ainda vê a de antes na rua (a loja já a entregou): a loja diz que é a vez.
      saidas.length = 0;
      const [, segunda] = await saida(t, 2, 2);
      await svc.avisoVindoDaLoja(t, { pedidoId: segunda, evento: 'status', status: 'despachado', aguardaAVez: false });
      expect(saidas[0].corpo).toContain('saiu para entrega!');
      expect(await registro(segunda)).toBeNull();
      // Lixo no campo: a conta da nuvem (aqui, a de antes ainda na rua).
      saidas.length = 0;
      const [, terceira] = await saida(t, 2, 2);
      await svc.avisoVindoDaLoja(t, { pedidoId: terceira, evento: 'status', status: 'despachado', aguardaAVez: 'sim' });
      expect(saidas[0].corpo).toBe(ESPERANDO);
      expect(await registro(terceira)).toMatchObject({ situacao: 'aguardando' });
    });

    it('saiu de novo já na vez: a espera de antes acaba, sem "está indo" repetido; cancelado enquanto esperava: encerra sem aviso', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const [antes, minha] = await saida(t, 2, 2);
      await svc.enviarAvisoStatus(t, await linha(minha));
      expect(await registro(minha)).toMatchObject({ situacao: 'aguardando' });
      // A de antes foi entregue e o pedido saiu de novo (voltou para a loja): o "saiu" de sempre, e a espera acaba.
      await entregue(antes);
      saidas.length = 0;
      await svc.enviarAvisoStatus(t, await linha(minha));
      expect(saidas[0].corpo).toContain('saiu para entrega!');
      expect(await registro(minha)).toEqual({ situacao: 'encerrado', motivo: 'saiu de novo, já na vez do cliente' });
      saidas.length = 0;
      expect(await naVez(t, minha)).toBe(0);
      expect(saidas).toEqual([]);
      // Cancelado enquanto esperava a vez: encerra sem aviso, mesmo quando a de antes termina depois.
      const [antes2, cancelada] = await saida(t, 2, 2);
      await svc.enviarAvisoStatus(t, await linha(cancelada));
      await q(`update pedido_externo set status = 'cancelado' where id = $1`, [cancelada]);
      await entregue(antes2);
      saidas.length = 0;
      expect(await naVez(t, cancelada)).toBe(0);
      await entregador.rotinaDaVezDoCliente(t);
      expect(saidas).toEqual([]);
      expect(await registro(cancelada)).toEqual({ situacao: 'encerrado', motivo: 'o pedido ficou cancelado' });
    });

    it('o entregador conclui a parada (avancarSaida): a próxima recebe o "está indo" pela oficial, sem o link do n8n; a saída sem o registro, o link', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const [antes, minha] = await saida(t, 2, 2);
      await svc.enviarAvisoStatus(t, await linha(minha));
      saidas.length = 0;
      await entregue(antes);
      await entregador.avancarSaida(t, antes, { peloEntregador: true });
      expect(saidas).toHaveLength(1);
      expect(saidas[0].corpo).toMatch(/^\*O entregador está indo até você\*/);
      expect(webhooks).toEqual([]);
      expect(await registro(minha)).toMatchObject({ situacao: 'avisado' });
      // A saída que começou antes desta regra (sem o registro): o link do rastreio de sempre, pelo n8n.
      saidas.length = 0;
      const [antes2, minha2] = await saida(t, 2, 2);
      await entregue(antes2);
      await entregador.avancarSaida(t, antes2, { peloEntregador: true });
      expect(webhooks).toEqual([expect.objectContaining({ evento: 'rastreio', rastreioUrl: rastreio((await linha(minha2)).rastreioToken) })]);
      expect(saidas).toEqual([]);
    });

    // A noite de 23/12/2026 (ERR-1950): sem o app, a loja fechava as entregas no acerto, com o entregador no balcão — e cada uma
    // fechada mandava "o entregador está indo até você" ao cliente seguinte: 15 na noite, a maioria entre 1 e 2 da manhã.
    it('a loja fecha a entrega de antes (o acerto): ninguém recebe "está indo", nem pela rotina, nem com o celular dele ligado', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const [antes, minha] = await saida(t, 2, 2);
      await svc.enviarAvisoStatus(t, await linha(minha));
      saidas.length = 0;
      await celularHa(t, minha, 0);
      await entregue(antes); // o "entregue" da loja chega pelo sincronismo, sem passar pelo app
      await entregador.rotinaDaVezDoCliente(t);
      expect(saidas).toEqual([]);
      expect(webhooks).toEqual([]);
      expect(await registro(minha)).toEqual({ situacao: 'aguardando', motivo: null });
      // A entrega dele fechada no acerto também: a espera acaba, sem aviso.
      await entregue(minha);
      await entregador.rotinaDaVezDoCliente(t);
      expect(saidas).toEqual([]);
      expect(await registro(minha)).toEqual({ situacao: 'encerrado', motivo: 'o pedido ficou entregue' });
    });

    it('mais de 2 h depois da saída, nem o entregador concluindo no app avisa; a rotina encerra a espera e diz por quê', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const saiuHa = async (min: number) => {
        const [antes, minha] = await saida(t, 2, 2);
        await svc.enviarAvisoStatus(t, await linha(minha));
        await q(`update pedido_externo set despachado_em = now() - make_interval(mins => $2::int) where id = any($1::uuid[])`, [[antes, minha], min]);
        saidas.length = 0;
        await entregue(antes);
        return { antes, minha };
      };
      const tarde = await saiuHa(121);
      expect(await pegarOAvisoDaVez(db, t, tarde.minha)).toBe(false);
      await entregador.avancarSaida(t, tarde.antes, { peloEntregador: true });
      expect(saidas).toEqual([]);
      expect(webhooks).toEqual([]);
      expect(await registro(tarde.minha)).toMatchObject({ situacao: 'aguardando' });
      await entregador.rotinaDaVezDoCliente(t);
      expect(await registro(tarde.minha)).toEqual({ situacao: 'encerrado', motivo: MOTIVO_SAIU_HA_MUITO });
      // Um minuto antes do limite: avisa.
      const emTempo = await saiuHa(119);
      await entregador.rotinaDaVezDoCliente(t);
      expect(await registro(emTempo.minha)).toMatchObject({ situacao: 'aguardando' });
      await entregador.avancarSaida(t, emTempo.antes, { peloEntregador: true });
      expect(saidas).toHaveLength(1);
      expect(saidas[0].corpo).toMatch(/^\*O entregador está indo até você\*/);
    });

    it('a loja cancela a entrega de antes: o próximo só é avisado com o app do entregador ligado — é o app que o manda seguir', async () => {
      for (const [celular, avisos] of [[null, 0], [11, 0], [0, 1]] as const) {
        const t = await loja('cloud');
        await conversa(t, 1);
        const [antes, minha] = await saida(t, 2, 2);
        await svc.enviarAvisoStatus(t, await linha(minha));
        if (celular !== null) await celularHa(t, minha, celular);
        saidas.length = 0;
        await q(`update pedido_externo set status = 'cancelado' where id = $1`, [antes]);
        await entregador.aoCancelar({ tenantId: t, pedidoId: antes });
        expect([celular, saidas.map((s) => s.corpo.split('\n')[0])]).toEqual([celular, avisos ? ['*O entregador está indo até você*'] : []]);
        expect([celular, (await registro(minha)).situacao]).toEqual([celular, avisos ? 'avisado' : 'aguardando']);
      }
    });
  });

  // A noite de 22/12/2026: 43 de 75 pedidos em 14 dias receberam o "Pedido entregue" duas vezes — o "entregue" e o "concluído"
  // dão o mesmo aviso, e o acerto do entregador marca os dois (ERR-1890). E 15 de 34 "Chegou tudo certo?" e 11 "Pedido entregue"
  // saíram mais de 2 h depois da saída, de madrugada: a entrega marcada no acerto (ERR-1891).
  describe('o "Pedido entregue" é um só e não sai horas depois (ERR-1890, ERR-1891)', () => {
    /** O pedido do cliente de teste: saiu há `saiuHaMin` minutos e está `status`; com `cliente`, ele acompanha pelo cardápio online. */
    async function naRua(t: string, status: string, o: { saiuHaMin?: number; cliente?: boolean } = {}): Promise<string> {
      const clienteId = o.cliente
        ? (await q(`insert into cliente (tenant_id, telefone, nome) values ($1,'21987654321','Rodrigo Teste') returning id`, [t]))[0].id
        : null;
      const r = await q(
        `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, cliente_id, tipo, itens, total, status,
           despachado_em, entregue_em)
         values ($1,'cardapio','66','Rodrigo Teste','21987654321',$2,'entrega','[]'::jsonb,30,$3, now() - make_interval(mins => $4), now())
         returning id::text as id`,
        [t, clienteId, status, o.saiuHaMin ?? 20],
      );
      return r[0].id;
    }
    const linhaDe = async (id: string): Promise<any> => (await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.id, id)))[0];
    /** Os registros dos avisos do pedido — gravados sem esperar (`registrarAviso`): espera chegarem `n`. */
    async function registros(id: string, n: number): Promise<any[]> {
      let r: any[] = [];
      for (let i = 0; i < 60; i++) {
        r = await q(`select destino, acao, resultado, motivo from pedido_envio where pedido_id = $1 order by criado_em, destino`, [id]);
        if (r.length >= n) return r;
        await new Promise((ok) => setTimeout(ok, 50));
      }
      return r;
    }
    const doWhatsapp = (r: any[]) => r.filter((x) => x.destino === 'cliente_whatsapp');
    const doCardapio = (r: any[]) => r.filter((x) => x.destino === 'cliente_cardapio');
    afterAll(async () => {
      if (empresas.length) {
        await pool.query(`delete from pedido_notificacao where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
        await pool.query(`delete from pedido_envio where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
        await pool.query(`delete from pedido_externo where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
        await pool.query(`delete from cliente where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      }
    });

    it('a loja pede o "entregue" e o "concluído" no mesmo segundo (o acerto): o cliente recebe UM "Pedido entregue"', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const id = await naRua(t, 'concluido');
      await Promise.all([
        svc.avisoVindoDaLoja(t, { pedidoId: id, evento: 'status', status: 'entregue' }),
        svc.avisoVindoDaLoja(t, { pedidoId: id, evento: 'status', status: 'concluido' }),
      ]);
      expect(saidas).toHaveLength(1);
      expect(saidas[0].texto).toContain('foi entregue');
    });

    it('minutos depois (outro processo; a memória já esqueceu): o que já saiu — WhatsApp e cardápio online — não sai de novo', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const id = await naRua(t, 'entregue', { cliente: true });
      await svc.avisoVindoDaLoja(t, { pedidoId: id, evento: 'status', status: 'entregue' });
      expect(saidas).toHaveLength(1);
      await registros(id, 2);
      svc.avisosRecentes.clear();
      await q(`update pedido_externo set status = 'concluido', concluido_em = now() where id = $1`, [id]);
      await svc.avisoVindoDaLoja(t, { pedidoId: id, evento: 'status', status: 'concluido' });
      // A loja sem servidor: a nuvem avisa direto, pelo mesmo caminho — também nada.
      await svc.enviarAvisoStatus(t, await linhaDe(id));
      await new Promise((ok) => setTimeout(ok, 300));
      const r = await registros(id, 2);
      expect(saidas).toHaveLength(1);
      expect(doWhatsapp(r)).toEqual([{ destino: 'cliente_whatsapp', acao: 'entregue', resultado: 'enviado', motivo: null }]);
      expect(doCardapio(r)).toEqual([{ destino: 'cliente_cardapio', acao: 'entregue', resultado: 'enviado', motivo: null }]);
      expect((await q(`select count(*)::int as n from pedido_notificacao where pedido_externo_id = $1`, [id]))[0].n).toBe(1);
    });

    it('do "entregue" para o "concluído" o avanço não pede aviso; de "em rota" direto para "concluído", pede (o único)', async () => {
      const t = await loja('cloud');
      const disparo = jest.spyOn(svc, 'dispararWebhook').mockResolvedValue(undefined);
      try {
        const row = { id: randomUUID(), canal: 'cardapio', tipo: 'entrega', status: 'concluido', comandaId: null };
        await svc.depoisDoAvanco(t, 'entregue', row, 'concluido');
        expect(disparo).not.toHaveBeenCalled();
        await svc.depoisDoAvanco(t, 'despachado', row, 'concluido');
        expect(disparo).toHaveBeenCalledTimes(1);
      } finally {
        disparo.mockRestore();
      }
    });

    it('marcada mais de 2 h depois da saída: o WhatsApp não sai e o registro diz por quê; o cardápio online fica; na hora, sai', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const tarde = await naRua(t, 'entregue', { saiuHaMin: 180, cliente: true });
      await svc.enviarAvisoStatus(t, await linhaDe(tarde));
      expect(saidas).toEqual([]);
      const r = await registros(tarde, 2);
      expect(doWhatsapp(r)).toEqual([{ destino: 'cliente_whatsapp', acao: 'entregue', resultado: 'nao_enviado', motivo: MOTIVO_ENTREGA_MARCADA_TARDE }]);
      expect(doCardapio(r)).toEqual([{ destino: 'cliente_cardapio', acao: 'entregue', resultado: 'enviado', motivo: null }]);
      const naHora = await naRua(t, 'entregue', { saiuHaMin: 100 });
      await svc.enviarAvisoStatus(t, await linhaDe(naHora));
      expect(saidas).toHaveLength(1);
    });

    it('loja na Evolution: o n8n não recebe o "entregue" que já saiu nem o marcado tarde', async () => {
      const t = await loja('evolution');
      await conversa(t, 1);
      const n8n = jest.spyOn(svc, 'notificarN8n').mockImplementation(async (tt: any, p: any) => {
        await q(
          `insert into pedido_envio (tenant_id, pedido_id, destino, acao, resultado) values ($1,$2,'cliente_whatsapp',$3,'enviado')`,
          [tt, p.pedidoId, p.eventoStatus],
        );
        return { saiu: true };
      });
      try {
        const id = await naRua(t, 'entregue');
        await svc.enviarAvisoStatus(t, await linhaDe(id));
        await q(`update pedido_externo set status = 'concluido', concluido_em = now() where id = $1`, [id]);
        await svc.enviarAvisoStatus(t, await linhaDe(id));
        expect(n8n).toHaveBeenCalledTimes(1);
        const tarde = await naRua(t, 'entregue', { saiuHaMin: 180 });
        await svc.enviarAvisoStatus(t, await linhaDe(tarde));
        expect(n8n).toHaveBeenCalledTimes(1);
        expect(doWhatsapp(await registros(tarde, 1))).toEqual([
          { destino: 'cliente_whatsapp', acao: 'entregue', resultado: 'nao_enviado', motivo: MOTIVO_ENTREGA_MARCADA_TARDE },
        ]);
      } finally {
        n8n.mockRestore();
      }
    });

    // A madrugada de 23/12/2026: três retiradas que ninguém buscou, prontas entre 23:00 e 03:17, canceladas às 05:43 no
    // fechamento — e os três clientes receberam "Pedido cancelado" às 05:43 (ERR-1899, a mesma regra do ERR-1891).
    /** A retirada cancelada agora, pronta há `prontoHaMin` minutos (null = cancelada ainda em produção, sem o pronto). */
    const retiradaCancelada = async (t: string, clienteId: string | null, prontoHaMin: number | null) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, cliente_id, tipo, itens, total, status,
             pronto_em, cancelado_em, motivo_cancelamento)
           values ($1,'cardapio','66','Rodrigo Teste','21987654321',$2,'retirada','[]'::jsonb,30,'cancelado',
             case when $3::int is null then null else now() - make_interval(mins => $3::int) end, now(),
             'cliente nao retirou pedido (autorizado por Gerente Teste)')
           returning id::text as id`,
          [t, clienteId, prontoHaMin],
        )
      )[0].id as string;

    it('retirada cancelada mais de 2 h depois do pronto (o acerto): o WhatsApp não sai e o registro diz por quê; o cardápio fica', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const clienteId = (await q(`insert into cliente (tenant_id, telefone, nome) values ($1,'21987654321','Rodrigo Teste') returning id`, [t]))[0].id;
      const tarde = await retiradaCancelada(t, clienteId, 398);
      await svc.enviarAvisoStatus(t, await linhaDe(tarde));
      expect(saidas).toEqual([]);
      const r = await registros(tarde, 2);
      expect(doWhatsapp(r)).toEqual([{ destino: 'cliente_whatsapp', acao: 'cancelado', resultado: 'nao_enviado', motivo: MOTIVO_CANCELADO_TARDE }]);
      expect(doCardapio(r)).toEqual([{ destino: 'cliente_cardapio', acao: 'cancelado', resultado: 'enviado', motivo: null }]);
      // Pronta há pouco, ou cancelada ainda em produção (sem o pronto): o "Pedido cancelado" sai, como sempre — sem quem autorizou.
      await svc.enviarAvisoStatus(t, await linhaDe(await retiradaCancelada(t, null, 30)));
      await svc.enviarAvisoStatus(t, await linhaDe(await retiradaCancelada(t, null, null)));
      expect(saidas).toHaveLength(2);
      expect(saidas[0].texto).toBe('*Pedido cancelado*\nSeu pedido #66 foi cancelado. Motivo: cliente nao retirou pedido.');
    });

    // ERR-2037: a regra contava do pronto também na entrega que já tinha saído — o cliente em casa não era avisado.
    it('entrega pronta há mais de 2 h que saiu há pouco e foi cancelada: o cliente É avisado; saída há mais de 2 h, não', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const entrega = async (saiuHaMin: number) =>
        (
          await q(
            `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status,
               pronto_em, despachado_em, cancelado_em, motivo_cancelamento)
             values ($1,'cardapio','67','Rodrigo Teste','21987654321','entrega','[]'::jsonb,30,'cancelado',
               now() - interval '4 hours', now() - make_interval(mins => $2::int), now(), 'endereço não encontrado')
             returning id::text as id`,
            [t, saiuHaMin],
          )
        )[0].id as string;
      await svc.enviarAvisoStatus(t, await linhaDe(await entrega(20)));
      expect(saidas).toHaveLength(1);
      expect(saidas[0].texto).toContain('*Pedido cancelado*');
      const tarde = await entrega(130);
      await svc.enviarAvisoStatus(t, await linhaDe(tarde));
      expect(saidas).toHaveLength(1);
      // Dois registros (o WhatsApp e o cardápio online), gravados em qualquer ordem: esperar só um lia antes da hora (ERR-2045).
      expect(doWhatsapp(await registros(tarde, 2))).toEqual([
        { destino: 'cliente_whatsapp', acao: 'cancelado', resultado: 'nao_enviado', motivo: MOTIVO_CANCELADO_TARDE },
      ]);
    });

    // A noite de 29/12/2026 (ERR-2108): o cliente largou o Pix, fez outro pedido, e aos 10 minutos leu "Pedido cancelado" — achou que era
    // o novo, que estava na cozinha.
    it('o Pix que venceu de quem já fez outro pedido: o "Pedido cancelado" não sai pelo WhatsApp; sem outro pedido, sai', async () => {
      const t = await loja('cloud');
      await conversa(t, 1);
      const MOTIVO_DO_PRAZO = 'Pagamento via Pix não recebido no prazo (10 min)';
      const pedidoDe = async (o: { numero: string; ha: number; status?: string; telefone?: string; motivo?: string; pagamento?: string; clienteId?: string }) =>
        (
          await q(
            `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, status_pagamento,
               criado_em, cancelado_em, motivo_cancelamento, cliente_id)
             values ($1,'cardapio',$2,'Rodrigo Teste',$3,'entrega','[]'::jsonb,30,$4::text,$5, now() - make_interval(mins => $6::int),
               case when $4::text = 'cancelado' then now() end, $7, $8::uuid)
             returning id::text as id`,
            [t, o.numero, o.telefone ?? '21987654321', o.status ?? 'cancelado', o.pagamento ?? 'aguardando', o.ha, o.motivo ?? null, o.clienteId ?? null],
          )
        )[0].id as string;
      const venceu = await pedidoDe({ numero: '61', ha: 10, motivo: MOTIVO_DO_PRAZO });
      // Só o vencido: o aviso sai. O de outro cliente, o de antes dele e o cancelado depois não contam.
      await pedidoDe({ numero: '60', ha: 40, status: 'confirmado' });
      await pedidoDe({ numero: '62', ha: 5, status: 'confirmado', telefone: '21911112222' });
      await pedidoDe({ numero: '63', ha: 4, motivo: 'cliente desistiu' });
      await svc.enviarAvisoStatus(t, await linhaDe(venceu));
      expect(saidas).toHaveLength(1);
      expect(saidas[0].texto).toContain('*Pedido cancelado*');
      // O mesmo cliente já tem outro, feito depois (o telefone gravado com o 55): o WhatsApp não sai; o cardápio online fica.
      await pedidoDe({ numero: '64', ha: 3, status: 'confirmado', telefone: '5521987654321', pagamento: 'na_entrega' });
      const clienteId = (await q(`insert into cliente (tenant_id, telefone, nome) values ($1,'21987654321','Rodrigo Teste') returning id`, [t]))[0].id;
      const outro = await pedidoDe({ numero: '65', ha: 9, motivo: MOTIVO_DO_PRAZO, clienteId });
      await svc.enviarAvisoStatus(t, await linhaDe(outro));
      expect(saidas).toHaveLength(1);
      const r = await registros(outro, 2);
      expect(doWhatsapp(r)).toEqual([{ destino: 'cliente_whatsapp', acao: 'cancelado', resultado: 'nao_enviado', motivo: MOTIVO_CANCELADO_COM_OUTRO }]);
      expect(doCardapio(r)).toEqual([{ destino: 'cliente_cardapio', acao: 'cancelado', resultado: 'enviado', motivo: null }]);
      // O cancelado por outro motivo avisa sempre, com ou sem outro pedido.
      await svc.enviarAvisoStatus(t, await linhaDe(await pedidoDe({ numero: '66', ha: 8, motivo: 'endereço não encontrado', pagamento: 'na_entrega' })));
      expect(saidas).toHaveLength(2);
    });

    it('loja na Evolution: o n8n também não recebe o cancelamento do acerto', async () => {
      const t = await loja('evolution');
      const n8n = jest.spyOn(svc, 'notificarN8n').mockResolvedValue({ saiu: true });
      try {
        const tarde = await retiradaCancelada(t, null, 398);
        await svc.enviarAvisoStatus(t, await linhaDe(tarde));
        expect(n8n).not.toHaveBeenCalled();
        expect(doWhatsapp(await registros(tarde, 1))).toEqual([
          { destino: 'cliente_whatsapp', acao: 'cancelado', resultado: 'nao_enviado', motivo: MOTIVO_CANCELADO_TARDE },
        ]);
        await svc.enviarAvisoStatus(t, await linhaDe(await retiradaCancelada(t, null, 30)));
        expect(n8n).toHaveBeenCalledTimes(1);
      } finally {
        n8n.mockRestore();
      }
    });

    // O RESULTADO DE VERDADE VOLTA À LOJA E À TELA (31/12/2026): a nuvem respondia "ok" também quando o WhatsApp não saía, e o
    // cartão da Retirada não sabia do aviso que o "Pronto" da cozinha manda sozinho — a equipe avisava de novo.
    it('a loja ouve quando o aviso não saiu, também na repetição; e a Retirada lê o que saiu', async () => {
      const t = await loja('cloud');
      const nova = async (telefone: string | null) =>
        (
          await q(
            `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status, pronto_em)
             values ($1,'cardapio','66','Rodrigo Teste',$2,'retirada','[]'::jsonb,30,'pronto',now()) returning id::text as id`,
            [t, telefone],
          )
        )[0].id as string;
      const semModelo = await nova('21987654321');
      const pedir = (id: string) => svc.avisoVindoDaLoja(t, { pedidoId: id, evento: 'status', status: 'pronto' });
      const motivo = expect.stringContaining('não há modelo aprovado');
      expect(await pedir(semModelo)).toEqual({ ok: true, resultado: 'nao_enviado', motivo });
      // A resposta se perdeu e a loja pediu de novo: o mesmo resultado, sem outra tentativa.
      expect(await pedir(semModelo)).toEqual({ ok: true, repetido: true, resultado: 'nao_enviado', motivo });
      expect(doWhatsapp(await registros(semModelo, 2))).toEqual([{ destino: 'cliente_whatsapp', acao: 'pronto_retirada', resultado: 'nao_enviado', motivo }]);

      await conversa(t, 1);
      const comConversa = await nova('21987654321');
      expect(await pedir(comConversa)).toEqual({ ok: true });
      expect(await pedir(comConversa)).toEqual({ ok: true, repetido: true });
      expect(saidas).toHaveLength(1);
      await registros(comConversa, 2);
      const semNada = await nova(null);

      const lidos = await avisosDoPronto(db, t, [semModelo, comConversa, semNada]);
      expect(lidos.get(comConversa)).toEqual({ em: expect.any(String), saiu: true, motivo: null });
      expect(lidos.get(semModelo)).toEqual({ em: expect.any(String), saiu: false, motivo });
      expect(lidos.has(semNada)).toBe(false);
      // Uma tentativa que falhou depois não apaga a que saiu; no servidor da loja, o registro é o do pedido à nuvem.
      await q(
        `insert into pedido_envio (tenant_id, pedido_id, destino, acao, resultado, motivo, criado_em)
         values ($1,$2,'cliente_whatsapp','pronto_retirada','falhou','caiu', now() + interval '1 minute'),
                ($1,$3,'nuvem','pronto_retirada','enviado',null, now()),
                ($1,$4,'cliente_whatsapp','confirmado','enviado',null, now())`,
        [t, comConversa, semModelo, semNada],
      );
      const depois = await avisosDoPronto(db, t, [semModelo, comConversa, semNada]);
      expect([depois.get(comConversa)?.saiu, depois.get(semModelo)?.saiu, depois.has(semNada)]).toEqual([true, true, false]);
      // Outra empresa não lê; sem pedidos, nem pergunta ao banco; a leitura que falha não derruba a tela.
      expect((await avisosDoPronto(db, await loja('cloud'), [comConversa])).size).toBe(0);
      const quebrado = { execute: jest.fn().mockRejectedValue(new Error('caiu')) } as any;
      expect((await avisosDoPronto(quebrado, t, [])).size).toBe(0);
      expect(quebrado.execute).not.toHaveBeenCalled();
      expect((await avisosDoPronto(quebrado, t, [comConversa])).size).toBe(0);
    });

    // O "Avisar pronto" (PDV › Retirada) com o pedido ainda em produção: o avanço para "pronto" já pedia o "pronto para retirar",
    // e o botão pedia o mesmo aviso de novo — o cliente recebia dois no mesmo segundo (ERR-1898).
    it('"Avisar pronto" com o pedido em produção: o avanço já avisa e o botão não repete; já pronto, é o lembrete', async () => {
      const t = await loja('cloud');
      const disparo = jest.spyOn(svc, 'dispararWebhook').mockResolvedValue(undefined);
      // O avanço de verdade grava o "pronto" e pede o aviso (`depoisDoAvanco`, provado acima): aqui, só isso.
      const avanco = jest.spyOn(svc, 'avancar').mockImplementation(async (tt: any, id: any) => {
        await q(`update pedido_externo set status = 'pronto', pronto_em = now() where id = $1`, [id]);
        await svc.dispararWebhook(tt, await linhaDe(id));
      });
      const novo = async (tipo: string, status: string) =>
        (
          await q(
            `insert into pedido_externo (tenant_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status)
             values ($1,'cardapio','66','Rodrigo Teste','21987654321',$2,'[]'::jsonb,30,$3) returning id::text as id`,
            [t, tipo, status],
          )
        )[0].id as string;
      const eventos = () => disparo.mock.calls.map((c: any[]) => c[2] ?? 'status');
      try {
        await svc.avisarPronto(t, await novo('retirada', 'confirmado'));
        expect(eventos()).toEqual(['status']);
        disparo.mockClear();
        await svc.avisarPronto(t, await novo('retirada', 'pronto'));
        expect(eventos()).toEqual(['pronto']);
        disparo.mockClear();
        // Na entrega o "pronto" do avanço não avisa o cliente (o aviso é o "saiu"): o do botão segue como era.
        await svc.avisarPronto(t, await novo('entrega', 'confirmado'));
        expect(eventos()).toEqual(['status', 'pronto']);

        // A noite de 27/12/2026: o KDS deu o "Pronto" (o cliente já foi avisado) e o toque no botão logo depois mandava outro igual.
        const ha = (id: string, coluna: 'pronto_em' | 'avisado_pronto_em', min: number) =>
          q(`update pedido_externo set ${coluna} = now() - make_interval(mins => $2) where id = $1`, [id, min]);
        const r = await novo('retirada', 'pronto');
        await ha(r, 'pronto_em', 0);
        disparo.mockClear();
        expect(await svc.avisarPronto(t, r)).toMatchObject({ id: r, avisadoHaPouco: true });
        expect(eventos()).toEqual([]);
        // Passados os 2 minutos, é o lembrete de propósito: sai uma vez, também com dois toques juntos.
        await ha(r, 'pronto_em', 3);
        const dois = await Promise.all([svc.avisarPronto(t, r), svc.avisarPronto(t, r)]);
        expect(dois.filter((x: any) => x.avisadoHaPouco)).toHaveLength(1);
        expect(eventos()).toEqual(['pronto']);
        await ha(r, 'avisado_pronto_em', 3);
        expect(await svc.avisarPronto(t, r)).not.toHaveProperty('avisadoHaPouco');
        expect(eventos()).toEqual(['pronto', 'pronto']);
        // Na entrega o "ficou pronto" não avisa ninguém: o botão sai mesmo com o "Pronto" de agora.
        const e = await novo('entrega', 'pronto');
        await ha(e, 'pronto_em', 0);
        disparo.mockClear();
        expect(await svc.avisarPronto(t, e)).not.toHaveProperty('avisadoHaPouco');
        expect(eventos()).toEqual(['pronto']);
      } finally {
        disparo.mockRestore();
        avanco.mockRestore();
      }
    });
  });
});
