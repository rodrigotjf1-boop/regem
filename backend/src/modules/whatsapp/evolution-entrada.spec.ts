import { createHmac } from 'node:crypto';
import { PgDialect } from 'drizzle-orm/pg-core';
import { EvolutionEntradaService, encaminhadaPelaEvolution, lerMensagemEvolution, telefoneDaConversa } from './evolution-entrada.service';
import { esquecerEnvios, lembrarEnvio } from './evolution-envios';
import { enderecoDoRobo, entregarAoRobo } from './entregar-ao-robo';
import { esquecerAndamentos } from './resposta-em-andamento';
import { esquecerDigitando } from './digitando-renovado';
import { assinaturaDaInstancia, assinaturaDaInstanciaOk, assinarParaORobo, assinaturaDoMister, assinaturaDoMisterOk } from '../../common/segredo-robo';
import { EvolutionEntradaController } from './evolution-entrada.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ENTRADA PELA EVOLUTION PASSANDO PELO REGEM (Fase 2): as mesmas travas da API oficial, e a pausa quando alguém
// responde pelo celular da loja (fromMe que o Regem não mandou).
const SENHA = 'senha-do-robo';
const TEL = '5521999998888';
const dialeto = new PgDialect();

function montar(cfg: any) {
  const sqls: string[] = [];
  const enviados: any[] = [];
  const db: any = {
    select: () => ({ from: () => ({ where: async () => (cfg ? [cfg] : []) }) }),
    execute: async (q: any) => {
      let texto = '';
      try {
        texto = dialeto.sqlToQuery(q).sql;
      } catch (e: any) {
        texto = `ERRO AO LER O SQL: ${e?.message ?? e}`;
      }
      sqls.push(texto);
      return { rows: [] };
    },
    transaction: async (fn: any) => fn({ execute: async () => ({ rows: [] }), insert: () => ({ values: async () => undefined }) }),
  };
  const digitando: { instancia: string; numero: string }[] = [];
  const evolution: any = {
    enviar: async (_t: string, para: string, texto: string) => enviados.push({ para, texto }),
    mostrarDigitando: (instancia: string, numero: string) => digitando.push({ instancia, numero }),
  };
  const svc = new EvolutionEntradaService(db, evolution);
  (svc as any).logger = { log() {}, warn() {} };
  return { svc, sqls, enviados, digitando };
}

const LOJA = { tenantId: 't1', token: 'abc', nomePublico: 'Mister', aberto: true, ativo: true, roboAtivo: true, provedor: 'evolution', roboPausados: [] };
const aviso = (data: any) => ({ event: 'messages.upsert', instance: 'mister-abc123', data });
const msg = (texto: string, extra: any = {}) => {
  const { key, ...resto } = extra;
  return {
    key: { remoteJid: `${TEL}@s.whatsapp.net`, fromMe: false, id: `ID${Math.random().toString(36).slice(2, 10)}`, ...key },
    pushName: 'Maria',
    message: { conversation: texto },
    messageTimestamp: 1761700000,
    ...resto,
  };
};

describe('entrada pela Evolution — o que a mensagem é', () => {
  it('texto, legenda, áudio, voto da enquete e opção tocada', () => {
    expect(lerMensagemEvolution({ message: { conversation: 'oi' } })).toEqual({ tipo: 'text', texto: 'oi', opcaoId: null });
    expect(lerMensagemEvolution({ message: { extendedTextMessage: { text: 'link' } } }).texto).toBe('link');
    // O texto gigante vale até o limite da API oficial (4.096 letras), em qualquer tipo de mensagem.
    expect(lerMensagemEvolution({ message: { conversation: 'a'.repeat(60_000) } }).texto).toHaveLength(4096);
    expect(lerMensagemEvolution({ message: { imageMessage: { caption: 'b'.repeat(60_000) } } }).texto).toHaveLength(4096);
    expect(lerMensagemEvolution({ message: { conversation: 'c'.repeat(4096) } }).texto).toHaveLength(4096);
    expect(lerMensagemEvolution({ message: { audioMessage: {} } })).toEqual({ tipo: 'audio', texto: '', opcaoId: null });
    // ERR-1910: a reação é reconhecida pelo conteúdo, mesmo sem o `messageType`.
    expect(lerMensagemEvolution({ message: { reactionMessage: { text: '👍', key: { id: 'X' } } } })).toEqual({ tipo: 'reactionMessage', texto: '', opcaoId: null });
    expect(lerMensagemEvolution({ message: { imageMessage: { caption: 'esse' } } })).toMatchObject({ tipo: 'image', texto: 'esse' });
    expect(
      lerMensagemEvolution({ message: { pollUpdateMessage: { vote: { selectedOptions: [{ name: 'Ver cardápio' }] } } } }),
    ).toEqual({ tipo: 'poll', texto: 'Ver cardápio', opcaoId: null });
    expect(
      lerMensagemEvolution({ message: { listResponseMessage: { title: 'Status', singleSelectReply: { selectedRowId: 'st' } } } }),
    ).toEqual({ tipo: 'interactive', texto: 'Status', opcaoId: 'st' });
  });

  it('encaminhada: a marca do WhatsApp no conteúdo ou no topo do aviso; sem ela, não', () => {
    expect(encaminhadaPelaEvolution({ message: { extendedTextMessage: { text: 'oi', contextInfo: { isForwarded: true, forwardingScore: 1 } } } })).toBe(true);
    expect(encaminhadaPelaEvolution({ message: { conversation: 'oi' }, contextInfo: { isForwarded: true } })).toBe(true);
    expect(encaminhadaPelaEvolution({ message: { documentWithCaptionMessage: { message: { documentMessage: { caption: 'x', contextInfo: { forwardingScore: 4 } } } } } })).toBe(true);
    // Responder citando também traz o `contextInfo`, sem a marca.
    expect(encaminhadaPelaEvolution({ message: { extendedTextMessage: { text: 'sim', contextInfo: { stanzaId: 'abc', forwardingScore: 0 } } } })).toBe(false);
    for (const d of [{ message: { conversation: 'oi' } }, { message: null }, {}, null]) expect(encaminhadaPelaEvolution(d)).toBe(false);
  });

  it('telefone: o do jid; @lid pelo número real; grupo e status ficam de fora', () => {
    expect(telefoneDaConversa({ remoteJid: `${TEL}@s.whatsapp.net` })).toBe(TEL);
    expect(telefoneDaConversa({ remoteJid: '1234@lid', remoteJidAlt: `${TEL}@s.whatsapp.net` })).toBe(TEL);
    expect(telefoneDaConversa({ remoteJid: '1234@lid' })).toBe('');
    expect(telefoneDaConversa({ remoteJid: '1203@g.us' })).toBe('');
    expect(telefoneDaConversa({ remoteJid: 'status@broadcast' })).toBe('');
  });
});

describe('entrada pela Evolution — as travas', () => {
  const antes = { s: process.env.BOT_RESOLVER_SECRET, u: process.env.N8N_ROBO_WEBHOOK_URL };
  let entregas: any[];
  let espiao: jest.SpyInstance;
  beforeEach(() => {
    process.env.BOT_RESOLVER_SECRET = SENHA;
    process.env.N8N_ROBO_WEBHOOK_URL = 'https://n8n.exemplo/webhook/robo';
    process.env.ROBO_JUNTAR_MS = '0'; // aqui cada mensagem vai na hora; a junção tem o teste dela

    entregas = [];
    espiao = jest.spyOn(global, 'fetch' as any).mockImplementation(async (url: any, init: any) => {
      entregas.push({ url, headers: init.headers, corpo: JSON.parse(init.body) });
      return { ok: true, status: 200 } as any;
    });
    esquecerEnvios();
    // cada teste é uma conversa nova: a resposta "em andamento" de um não segura a mensagem do seguinte
    // (`resposta-em-andamento.ts` — aqui o robô de mentira nunca responde)
    esquecerAndamentos();
    // e o "digitando" renovado de um (Q7 — `digitando-renovado.ts`: a presença no ar e o "pausado" que ainda vai chegar) não
    // atrasa o "digitando" do seguinte
    esquecerDigitando();
  });
  afterEach(() => {
    espiao.mockRestore();
    jest.useRealTimers();
    esquecerAndamentos();
    esquecerDigitando();
  });
  afterAll(() => {
    delete process.env.ROBO_JUNTAR_MS;
    process.env.BOT_RESOLVER_SECRET = antes.s;
    process.env.N8N_ROBO_WEBHOOK_URL = antes.u;
    if (antes.s === undefined) delete process.env.BOT_RESOLVER_SECRET;
    if (antes.u === undefined) delete process.env.N8N_ROBO_WEBHOOK_URL;
  });

  it('mensagem do cliente vai ao robô no formato único, assinada', async () => {
    const { svc } = montar(LOJA);
    await svc.processar(aviso(msg('tem x-bacon?')), 'mister-abc123');
    expect(entregas).toHaveLength(1);
    expect(entregas[0].corpo).toMatchObject({
      provedor: 'evolution',
      tenantId: 't1',
      instancia: 'mister-abc123',
      phoneNumberId: null,
      de: TEL,
      nome: 'Maria',
      tipo: 'text',
      texto: 'tem x-bacon?',
      cardapioToken: 'abc',
    });
    const assinatura = createHmac('sha256', SENHA).update(JSON.stringify(entregas[0].corpo)).digest('hex');
    expect(entregas[0].headers['x-regem-assinatura']).toBe(`sha256=${assinatura}`);
    // O nó de entrada do n8n exige a senha no cabeçalho (autenticação por cabeçalho) — 30/10.
    expect(entregas[0].headers['x-regem-robo-segredo']).toBe(SENHA);
  });

  // "Cheguei" na retirada (mig 354): pelo QR não há botão — o cliente escreve. O portão vem antes do robô e da pausa.
  it('"Cheguei": avisa a loja e responde, sem ir ao robô — com o robô ligado ou não', async () => {
    for (const roboAtivo of [true, false]) {
      const { svc, enviados } = montar({ ...LOJA, roboAtivo });
      const chamadas: any[] = [];
      (svc as any).chegadaSvc = {
        porWhatsapp: async (t: string, de: string, texto: string) => {
          chamadas.push({ t, de, texto });
          return { tratou: true, responder: 'Avisamos a equipe!', pedidoIds: ['p1'] };
        },
      };
      await svc.processar(aviso(msg('cheguei, to de carro')), 'mister-abc123');
      expect(enviados).toEqual([{ para: TEL, texto: 'Avisamos a equipe!' }]);
      expect(chamadas).toEqual([{ t: 't1', de: TEL, texto: 'cheguei, to de carro' }]);
    }
    expect(entregas).toHaveLength(0);
  });

  it('"cheguei" de quem não tem retirada esperando (o banco não acha pedido) segue ao robô, como antes', async () => {
    const { svc, enviados } = montar(LOJA);
    await svc.processar(aviso(msg('cheguei')), 'mister-abc123');
    expect(entregas).toHaveLength(1);
    expect(enviados).toHaveLength(0);
  });

  it('a mesma mensagem reenviada pela Evolution não vai ao robô de novo', async () => {
    const { svc } = montar(LOJA);
    const m = msg('oi');
    await svc.processar(aviso(m), 'mister-abc123');
    await svc.processar(aviso(m), 'mister-abc123');
    expect(entregas).toHaveLength(1);
  });

  it('áudio leva o id para o robô baixar', async () => {
    const { svc } = montar(LOJA);
    await svc.processar(aviso({ ...msg(''), message: { audioMessage: {} } }), 'mister-abc123');
    expect(entregas[0].corpo).toMatchObject({ tipo: 'audio', midiaId: entregas[0].corpo.mensagemId, jid: `${TEL}@s.whatsapp.net` });
  });

  it('SAIR tira das ofertas e confirma, sem ir ao robô; "cancelar" vai ao robô (ERR-317)', async () => {
    const a = montar(LOJA);
    await a.svc.processar(aviso(msg('Sair')), 'mister-abc123');
    expect(a.enviados[0].texto).toContain('não vai mais receber ofertas');
    expect(entregas).toHaveLength(0);
    await a.svc.processar(aviso(msg('cancelar')), 'mister-abc123');
    expect(entregas).toHaveLength(1);
  });

  it('robô desligado, loja na API oficial ou conversa pausada: não vai ao robô', async () => {
    for (const cfg of [{ ...LOJA, roboAtivo: false }, { ...LOJA, provedor: 'cloud' }, { ...LOJA, roboPausados: [TEL] }]) {
      const { svc, digitando } = montar(cfg);
      await svc.processar(aviso(msg('oi')), 'mister-abc123');
      expect(digitando).toHaveLength(0); // "digitando…" só quando o robô vai mesmo responder
    }
    expect(entregas).toHaveLength(0);
  });

  // Onda 0 (01/11/2026): a resposta ao "entregador sem contato" vai à equipe (chamado urgente) e ao entregador, não ao
  // robô — com o robô ligado ou desligado; a confirmação ao cliente sai pela Evolution e fica no pedido.
  it('resposta ao "entregador sem contato": não vai ao robô, o cliente recebe a confirmação e o pedido registra', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const resposta = require('./resposta-ao-sem-contato');
    const portao = jest.spyOn(resposta, 'portaoDaRespostaAoSemContato').mockResolvedValue({ tratou: true, responder: 'Recebido ✅', pedidoId: 'p1' });
    const registros: any[] = [];
    const registro = jest.spyOn(resposta, 'registrarConfirmacao').mockImplementation(async (...a: any[]) => void registros.push(a.slice(1)));
    try {
      for (const cfg of [LOJA, { ...LOJA, roboAtivo: false }]) {
        registros.length = 0;
        const { svc, enviados } = montar(cfg);
        await svc.processar(aviso(msg('Estou descendo')), 'mister-abc123');
        expect(enviados).toEqual([{ para: TEL, texto: 'Recebido ✅' }]);
        expect(registros).toEqual([['t1', 'p1', 'enviado']]);
      }
      expect(entregas).toHaveLength(0);
      expect(portao).toHaveBeenCalledWith(expect.anything(), expect.any(Function), expect.objectContaining({ tenantId: 't1', telefone: TEL, texto: 'Estou descendo' }));
      // Não é a resposta: segue ao robô.
      portao.mockResolvedValue({ tratou: false, responder: null });
      const { svc } = montar(LOJA);
      await svc.processar(aviso(msg('tem x-bacon?')), 'mister-abc123');
      expect(entregas).toHaveLength(1);
    } finally {
      portao.mockRestore();
      registro.mockRestore();
    }
  });

  it('mensagem que vai ao robô: mostra "digitando…" ao cliente (pela instância, para o número dele)', async () => {
    const { svc, digitando } = montar(LOJA);
    await svc.processar(aviso(msg('tem x-bacon?')), 'mister-abc123');
    expect(digitando).toEqual([{ instancia: 'mister-abc123', numero: TEL }]);
    expect(entregas).toHaveLength(1);
  });

  it('alguém respondeu PELO CELULAR (fromMe que o Regem não mandou): o robô pausa nesta conversa', async () => {
    jest.useFakeTimers();
    const { svc, sqls } = montar(LOJA);
    await svc.processar(aviso(msg('já te atendo', { key: { fromMe: true, id: 'DOCELULAR1' } })), 'mister-abc123');
    expect(entregas).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(4500);
    for (let i = 0; i < 20; i++) await Promise.resolve(); // a pausa encadeia três consultas
    expect(sqls).toEqual(expect.arrayContaining([expect.stringMatching(/insert into robo_pausa/i)]));
  });

  it('fromMe que o PRÓPRIO Regem mandou (robô, caixa, campanha): não pausa', async () => {
    jest.useFakeTimers();
    const { svc, sqls } = montar(LOJA);
    lembrarEnvio('DOREGEM1');
    await svc.processar(aviso(msg('resposta do robô', { key: { fromMe: true, id: 'DOREGEM1' } })), 'mister-abc123');
    await jest.advanceTimersByTimeAsync(4500);
    expect(sqls.some((s) => /insert into robo_pausa/i.test(s))).toBe(false);
  });
});

describe('assinaturas', () => {
  const antes = process.env.BOT_RESOLVER_SECRET;
  afterAll(() => {
    if (antes === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = antes;
  });

  it('cada instância tem a sua; sem a senha do robô nada passa', () => {
    process.env.BOT_RESOLVER_SECRET = SENHA;
    const a = assinaturaDaInstancia('loja-a');
    expect(a).toHaveLength(64);
    expect(assinaturaDaInstancia('loja-b')).not.toBe(a);
    expect(assinaturaDaInstanciaOk('loja-a', a)).toBe(true);
    expect(assinaturaDaInstanciaOk('loja-b', a)).toBe(false);
    expect(assinarParaORobo('{}')).toMatch(/^sha256=[0-9a-f]{64}$/);
    delete process.env.BOT_RESOLVER_SECRET;
    expect(assinaturaDaInstancia('loja-a')).toBe('');
    expect(assinaturaDaInstanciaOk('loja-a', '')).toBe(false);
  });

  it('ERR-661 · MIS-A-11: o Mister tem assinatura de um segredo só dele; a das lojas não diz "é do Mister"', () => {
    const antesMister = process.env.MISTER_EVOLUTION_SEGREDO;
    try {
      process.env.BOT_RESOLVER_SECRET = SENHA;
      delete process.env.MISTER_EVOLUTION_SEGREDO;
      expect(assinaturaDoMister('regem-mister-1')).toBe('');
      expect(assinaturaDoMisterOk('regem-mister-1', '')).toBe(false);
      process.env.MISTER_EVOLUTION_SEGREDO = 'so-do-mister';
      const doMister = assinaturaDoMister('regem-mister-1');
      expect(doMister).toHaveLength(64);
      expect(doMister).not.toBe(assinaturaDaInstancia('regem-mister-1'));
      expect(assinaturaDoMisterOk('regem-mister-1', doMister)).toBe(true);
      expect(assinaturaDoMisterOk('regem-mister-1', assinaturaDaInstancia('regem-mister-1'))).toBe(false);
      // O controlador: com a do Mister, o aviso segue marcado; com a das lojas, segue SEM a marca; sem nenhuma, 401.
      const chamadas: any[] = [];
      const ctrl = new EvolutionEntradaController({ processar: async (...a: any[]) => void chamadas.push(a) } as any);
      ctrl.webhook({ instance: 'regem-mister-1' }, doMister);
      ctrl.webhook({ instance: 'regem-mister-1' }, assinaturaDaInstancia('regem-mister-1'));
      expect(() => ctrl.webhook({ instance: 'regem-mister-1' }, 'qualquer')).toThrow('Assinatura inválida.');
      expect(chamadas.map((c) => c[2])).toEqual([{ doMister: true }, { doMister: false }]);
    } finally {
      if (antesMister === undefined) delete process.env.MISTER_EVOLUTION_SEGREDO;
      else process.env.MISTER_EVOLUTION_SEGREDO = antesMister;
    }
  });

  it('endereço do robô: o fluxo novo para as duas vias; a oficial cai no antigo enquanto não houver o novo', async () => {
    const env = { n: process.env.N8N_ROBO_WEBHOOK_URL, c: process.env.N8N_BOT_CLOUD_WEBHOOK_URL };
    delete process.env.N8N_ROBO_WEBHOOK_URL;
    process.env.N8N_BOT_CLOUD_WEBHOOK_URL = 'https://antigo/cloud';
    expect(enderecoDoRobo('cloud')).toBe('https://antigo/cloud');
    expect(enderecoDoRobo('evolution')).toBe('');
    expect(await entregarAoRobo({ provedor: 'evolution' })).toBe(false); // sem endereço: não tenta
    process.env.N8N_ROBO_WEBHOOK_URL = 'https://novo/robo';
    expect(enderecoDoRobo('evolution')).toBe('https://novo/robo');
    expect(enderecoDoRobo('cloud')).toBe('https://novo/robo');
    process.env.N8N_ROBO_WEBHOOK_URL = env.n;
    process.env.N8N_BOT_CLOUD_WEBHOOK_URL = env.c;
    if (env.n === undefined) delete process.env.N8N_ROBO_WEBHOOK_URL;
    if (env.c === undefined) delete process.env.N8N_BOT_CLOUD_WEBHOOK_URL;
  });
});
