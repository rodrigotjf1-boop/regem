import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  INSTANCIA_DA_AVALIACAO,
  ID_DA_EMPRESA_DE_AVALIACAO,
  PHONE_ID_DA_AVALIACAO,
  comColetorDaAvaliacao,
  enderecoDaGraph,
  enderecoDaGraphDaAvaliacao,
  saidaDaGraph,
  type SaidaDaAvaliacao,
} from '../../../common/avaliacao-do-atendente';
import { WhatsappService } from '../../whatsapp/whatsapp.service';
import { WhatsappCloudService } from '../../whatsapp/whatsapp-cloud.service';
import { DeliveryService } from '../../delivery/delivery.service';
import { ClienteService } from '../../cliente/cliente.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Q1, AV-2 (`mockups/regem-avaliacao-atendente.html`): o canal da avaliação NUNCA envia. As três portas que levariam uma mensagem
// ao telefone simulado: o transporte da Evolution (tudo o que o Regem manda sai pelo `req`), o aviso ao n8n do Delivery e o
// webhook do n8n do cliente — os dois últimos cairiam no webhook GLOBAL (`OTP_WEBHOOK_URL`) sem a integração da loja.
describe('o canal da avaliação do atendente nas portas de saída', () => {
  const antes = { url: process.env.EVOLUTION_API_URL, key: process.env.EVOLUTION_API_KEY, otp: process.env.OTP_WEBHOOK_URL };
  beforeAll(() => {
    // Sem a Evolution configurada: qualquer envio de verdade lançaria "Evolution não configurado".
    delete process.env.EVOLUTION_API_URL;
    delete process.env.EVOLUTION_API_KEY;
    process.env.OTP_WEBHOOK_URL = 'https://n8n.exemplo.invalid/webhook';
  });
  afterAll(() => {
    for (const [k, v] of [['EVOLUTION_API_URL', antes.url], ['EVOLUTION_API_KEY', antes.key], ['OTP_WEBHOOK_URL', antes.otp]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('a Evolution: o envio para a instância da avaliação não chega à rede e fica na conversa da vez', async () => {
    const zap = new WhatsappService(undefined as any);
    const saidas: SaidaDaAvaliacao[] = [];
    const res: Response = await comColetorDaAvaliacao(saidas, () =>
      (zap as any).req(`/message/sendText/${INSTANCIA_DA_AVALIACAO}`, { method: 'POST', body: JSON.stringify({ number: '5521900000001', text: 'Pronto! ✅' }) }),
    );
    expect(res.status).toBe(201);
    expect(saidas).toEqual([expect.objectContaining({ tipo: 'texto', numero: '5521900000001', texto: 'Pronto! ✅' })]);
    // outra instância segue o caminho de sempre (aqui, sem a Evolution configurada, recusa)
    await expect((zap as any).req('/message/sendText/mister-burger-ab12cd', { method: 'POST', body: '{}' })).rejects.toThrow('Evolution não configurado');
  });

  it('o aviso ao n8n do Delivery: nada sai para a empresa de avaliação (o global iria ao telefone simulado)', async () => {
    const registrados: any[] = [];
    const falso = { registrarAviso: (...a: any[]) => void registrados.push(a), db: { select: () => { throw new Error('não devia ler a integração'); } } };
    const r = await (DeliveryService.prototype as any).notificarN8n.call(falso, ID_DA_EMPRESA_DE_AVALIACAO, { evento: 'status', pedidoId: 'p1', eventoStatus: 'saiu' });
    expect(r).toEqual({ saiu: false, motivo: 'avaliacao' });
    expect(registrados).toEqual([[ID_DA_EMPRESA_DE_AVALIACAO, 'p1', 'cliente_whatsapp', 'saiu', 'nao_enviado', 'empresa de avaliação do atendente: nada sai', undefined]]);
  });

  it('o webhook do n8n do cliente: sem destino para a empresa de avaliação', async () => {
    const falso = { db: { select: () => { throw new Error('não devia ler a integração'); } } };
    expect(await (ClienteService.prototype as any).resolverWebhook.call(falso, ID_DA_EMPRESA_DE_AVALIACAO)).toBeNull();
  });
});

// A AVALIAÇÃO PELA API OFICIAL (pedido do dono, 04/12/2026): a loja de avaliação fala pela Cloud API da Meta, como a loja real — e o
// transporte (`whatsapp-cloud.service.ts`, `pedirAMeta`) nunca chama a Meta pelo número dela nem de dentro de uma vez dela.
describe('o canal da avaliação do atendente na API oficial', () => {
  const GRAPH = 'https://graph.facebook.com/v25.0';
  const DA_AVALIACAO = `${GRAPH}/${PHONE_ID_DA_AVALIACAO}/messages`;
  const tokenAntes = process.env.WA_CLOUD_TOKEN;
  let rede: jest.SpyInstance;
  let gravadas: any[];
  // O banco de mentira: a config da loja (com o número que o teste escolhe) e a gravação da conversa.
  const banco = (phoneId: string) => ({
    select: () => ({ from: () => ({ where: async () => [{ tenantId: ID_DA_EMPRESA_DE_AVALIACAO, waCloudPhoneId: phoneId }] }) }),
    insert: () => ({
      values: (v: any) => {
        gravadas.push(v);
        return { onConflictDoNothing: () => ({ returning: async () => [{ id: 'linha' }] }) };
      },
    }),
  });
  beforeEach(() => {
    gravadas = [];
    rede = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('chegou à rede');
    });
  });
  afterEach(() => {
    rede.mockRestore();
    if (tokenAntes === undefined) delete process.env.WA_CLOUD_TOKEN;
    else process.env.WA_CLOUD_TOKEN = tokenAntes;
  });

  it('os endereços: só o da Graph com o número da avaliação no caminho é dela (qualquer versão); outro número ou outro site, não', () => {
    expect(enderecoDaGraphDaAvaliacao(DA_AVALIACAO)).toBe(true);
    expect(enderecoDaGraphDaAvaliacao(`https://graph.facebook.com/v26.0/${PHONE_ID_DA_AVALIACAO}/media`)).toBe(true);
    expect(enderecoDaGraphDaAvaliacao(`${GRAPH}/${PHONE_ID_DA_AVALIACAO}?fields=quality_rating`)).toBe(true);
    expect(enderecoDaGraphDaAvaliacao(`${GRAPH}/123456789012345/messages`)).toBe(false);
    expect(enderecoDaGraphDaAvaliacao(`https://exemplo.invalid/v25.0/${PHONE_ID_DA_AVALIACAO}/messages`)).toBe(false);
    expect(enderecoDaGraph(`${GRAPH}/987654321`)).toBe(true);
    expect(enderecoDaGraph('https://app.dmsregem.com/c/x')).toBe(false);
  });

  it('cada tipo de mensagem da Meta vira a fala legível; o "digitando" e a mídia subida não entram na conversa', () => {
    const s = (corpo: any, url = DA_AVALIACAO) => {
      const x = saidaDaGraph(url, JSON.stringify(corpo));
      return { tipo: x.tipo, texto: x.texto, ...(x.opcoes ? { opcoes: x.opcoes } : {}) };
    };
    expect(s({ to: '55219', type: 'text', text: { body: 'Oi!' } })).toEqual({ tipo: 'texto', texto: 'Oi!' });
    expect(
      s({ to: '55219', type: 'interactive', interactive: { type: 'button', body: { text: 'Mais algo?' }, action: { buttons: [{ reply: { id: 'a', title: 'Sim' } }, { reply: { id: 'b', title: 'Não' } }] } } }),
    ).toEqual({ tipo: 'opcoes', texto: 'Mais algo?', opcoes: ['Sim', 'Não'] });
    expect(
      s({
        to: '55219',
        type: 'interactive',
        interactive: { type: 'list', body: { text: 'Escolha:' }, action: { button: 'Ver opções', sections: [{ rows: [{ id: '1', title: 'X-Bacon' }, { id: '2', title: 'Trio X-Bacon com bata…', description: 'Trio X-Bacon com batata grande' }] }] } },
      }),
    ).toEqual({ tipo: 'opcoes', texto: 'Escolha:', opcoes: ['X-Bacon', 'Trio X-Bacon com bata… (Trio X-Bacon com batata grande)'] });
    expect(
      s({
        to: '55219',
        type: 'interactive',
        interactive: { type: 'cta_url', header: { type: 'image', image: { link: 'https://x/f.jpg' } }, body: { text: 'O X-Bacon:' }, action: { name: 'cta_url', parameters: { display_text: 'Ver no cardápio', url: 'https://app/c/t?produto=1' } } },
      }),
    ).toEqual({ tipo: 'link', texto: '[foto] O X-Bacon:\n[Ver no cardápio] https://app/c/t?produto=1' });
    expect(s({ to: '55219', type: 'interactive', interactive: { type: 'flow', body: { text: 'Avalie' }, action: { parameters: { flow_cta: 'Dar nota' } } } })).toEqual({ tipo: 'formulario', texto: 'Avalie\n[Dar nota]' });
    // ERR-2089: o botão de localização e o interativo desconhecido entram na conversa — a juíza via "(não respondeu)".
    expect(
      s({ to: '55219', type: 'interactive', interactive: { type: 'location_request_message', body: { text: 'Me manda a localização' }, action: { name: 'send_location' } } }),
    ).toEqual({ tipo: 'localizacao', texto: 'Me manda a localização\n[Enviar localização]' });
    expect(s({ to: '55219', type: 'interactive', interactive: { type: 'novo_tipo', body: { text: 'Oi' } } })).toEqual({ tipo: 'texto', texto: 'Oi' });
    expect(s({ to: '55219', type: 'audio', audio: { id: 'm1', voice: true } })).toEqual({ tipo: 'audio', texto: '[o atendente mandaria um áudio]' });
    expect(s({ to: '55219', type: 'image', image: { link: 'https://x/p.png' } })).toEqual({ tipo: 'imagem', texto: '[imagem]' });
    expect(s({ to: '55219', type: 'location', location: { latitude: 1, longitude: 2, name: 'Lanchonete' } })).toEqual({ tipo: 'localizacao', texto: 'Lanchonete' });
    expect(s({ to: '55219', type: 'reaction', reaction: { message_id: 'w', emoji: '👍' } })).toEqual({ tipo: 'reacao', texto: '👍' });
    expect(s({ to: '55219', type: 'template', template: { name: 'pedido_saiu' } })).toEqual({ tipo: 'modelo', texto: '[modelo pedido_saiu]' });
    expect(s({ to: '55219', type: 'document', document: { id: 'm2', filename: 'cardapio.pdf' } })).toEqual({ tipo: 'documento', texto: 'cardapio.pdf' });
    expect(s({ status: 'read', message_id: 'w', typing_indicator: { type: 'text' } }).tipo).toBe('presenca');
    expect(saidaDaGraph(`${GRAPH}/${PHONE_ID_DA_AVALIACAO}/media`, null).tipo).toBe('outro');
  });

  it('numa vez da avaliação, cada envio pelo número dela fica na conversa da vez e nada chega à rede — nem sem o token (o CI)', async () => {
    delete process.env.WA_CLOUD_TOKEN;
    const cloud = new WhatsappCloudService(banco(PHONE_ID_DA_AVALIACAO) as any);
    const saidas: SaidaDaAvaliacao[] = [];
    const ids: any[] = [];
    await comColetorDaAvaliacao(saidas, async () => {
      ids.push(await cloud.enviarTexto(ID_DA_EMPRESA_DE_AVALIACAO, '5521900000001', 'Oi! 😊'));
      ids.push(await cloud.enviarOpcoes(ID_DA_EMPRESA_DE_AVALIACAO, '5521900000001', 'Mais algo?', [{ titulo: 'Batata' }, { titulo: 'Não, só isso' }]));
      ids.push(await cloud.enviarLink(ID_DA_EMPRESA_DE_AVALIACAO, '5521900000001', 'Nosso cardápio:', 'https://app.dmsregem.com/c/aval-x'));
      ids.push(await cloud.enviarVoz(ID_DA_EMPRESA_DE_AVALIACAO, '5521900000001', Buffer.from('ogg').toString('base64')));
      ids.push(await cloud.enviarReacao(ID_DA_EMPRESA_DE_AVALIACAO, '5521900000001', 'wamid.do-cliente', '👍'));
      ids.push(await cloud.enviarImagem(ID_DA_EMPRESA_DE_AVALIACAO, '5521900000001', 'https://app.dmsregem.com/print.png'));
      ids.push(await cloud.enviarLocalizacao(ID_DA_EMPRESA_DE_AVALIACAO, '5521900000001', { latitude: -22.9, longitude: -43.2, nome: 'Lanchonete de Avaliação' }));
      // Um pedido à Graph SEM o número no caminho (conferir outro número) também não sai de dentro da vez.
      await cloud.verificarNumero('123456789012345');
    });
    expect(rede).not.toHaveBeenCalled();
    expect(saidas.map((x) => x.tipo)).toEqual(['texto', 'opcoes', 'link', 'audio', 'reacao', 'imagem', 'localizacao']);
    expect(saidas[1]).toMatchObject({ texto: 'Mais algo?', opcoes: ['Batata', 'Não, só isso'] });
    expect(saidas[2].texto).toBe('Nosso cardápio:\n[Ver cardápio] https://app.dmsregem.com/c/aval-x');
    expect(saidas.every((x) => x.numero === '5521900000001')).toBe(true);
    // Quem chamou seguiu como se tivesse saído: o wamid de mentira volta e entra na conversa gravada.
    expect(ids.every((r) => /^wamid\.avaliacao-\d+$/.test(String(r?.id)))).toBe(true);
    expect(gravadas.map((g) => g.direcao)).toEqual(['saida', 'saida', 'saida', 'saida', 'saida', 'saida']);
  });

  it('fora da vez (uma rotina), o número da avaliação também nunca sai; outro número vai à Meta como sempre', async () => {
    process.env.WA_CLOUD_TOKEN = 'token-de-teste';
    const r = await new WhatsappCloudService(banco(PHONE_ID_DA_AVALIACAO) as any).enviarTexto(ID_DA_EMPRESA_DE_AVALIACAO, '5521900000001', 'Seu pedido saiu');
    expect(r.id).toMatch(/^wamid\.avaliacao-\d+$/);
    expect(rede).not.toHaveBeenCalled();
    rede.mockImplementation(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.real' }] }), { status: 200 }));
    const outra = await new WhatsappCloudService(banco('123456789012345') as any).enviarTexto('outra-loja', '5521911112222', 'Oi');
    expect(outra.id).toBe('wamid.real');
    expect(rede).toHaveBeenCalledTimes(1);
    expect(String(rede.mock.calls[0][0])).toBe(`${GRAPH}/123456789012345/messages`);
  });

  it('o "digitando" para a avaliação não sai (com o token e de dentro da vez)', () => {
    process.env.WA_CLOUD_TOKEN = 'token-de-teste';
    new WhatsappCloudService({} as any).mostrarDigitando(PHONE_ID_DA_AVALIACAO, 'wamid.do-cliente');
    expect(rede).not.toHaveBeenCalled();
  });

  it('o transporte da API oficial não tem `fetch(` solto: todo pedido à Meta passa pela porta que segura a avaliação', () => {
    const fonte = readFileSync(join(__dirname, '../../whatsapp/whatsapp-cloud.service.ts'), 'utf8');
    expect(fonte.match(/(^|[^\w.])fetch\(/gm) ?? []).toEqual([]);
    expect((fonte.match(/pedirAMeta\(/g) ?? []).length).toBeGreaterThan(20);
  });
});
