import { INSTANCIA_DA_AVALIACAO, ID_DA_EMPRESA_DE_AVALIACAO, comColetorDaAvaliacao, type SaidaDaAvaliacao } from '../../../common/avaliacao-do-atendente';
import { WhatsappService } from '../../whatsapp/whatsapp.service';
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
