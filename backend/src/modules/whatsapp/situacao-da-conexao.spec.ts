import { WhatsappService } from './whatsapp.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SITUAÇÃO DO WHATSAPP DA LOJA (`GET /whatsapp/status`) — é ela que abre ou fecha a caixa de conversas (Delivery › WhatsApp),
// na nuvem e no servidor da loja (que repassa a mesma pergunta).
//
// ERR-2102 (29/12/2026, com a loja aberta): a loja fala pela API oficial da Meta e o robô respondia a noite toda, mas a tela
// dizia "WhatsApp não conectado". A pergunta ia sempre à conexão antiga, a do QR Code, que tinha caído — e a equipe não
// conseguia abrir as conversas.
describe('a situação do WhatsApp da loja segue o provedor que ela usa', () => {
  /** O serviço com a config da loja e o que a Evolution responde (o estado, ou `null` = sem resposta). */
  function servico(cfg: Record<string, unknown>, evolution: string | null) {
    const db: any = {
      select: () => ({ from: () => ({ where: async () => [{ id: 'c1', tenantId: 't1', nomePublico: 'Burger da Praça', token: 'abcdef123', ...cfg }] }) }),
    };
    const svc = new WhatsappService(db);
    const pedidos: string[] = [];
    (svc as any).req = async (caminho: string) => {
      pedidos.push(caminho);
      if (evolution === null) return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ instance: { state: evolution } }) };
    };
    return { svc, pedidos };
  }

  it.each(['close', 'connecting', null])('API oficial: conectada, com a conexão antiga do QR Code em "%s", e sem perguntar a ela', async (antiga) => {
    const { svc, pedidos } = servico({ provedor: 'cloud', waCloudPhoneId: '1000000000000001', evolutionInstancia: 'burger-da-praca' }, antiga);
    expect(await svc.status('t1')).toMatchObject({ conectado: true, estado: 'open' });
    expect(pedidos).toEqual([]);
  });

  it('API oficial numa loja que nunca teve o QR Code: conectada', async () => {
    const { svc, pedidos } = servico({ provedor: 'cloud', waCloudPhoneId: '1000000000000001', evolutionInstancia: null }, null);
    expect(await svc.status('t1')).toMatchObject({ conectado: true, estado: 'open' });
    expect(pedidos).toEqual([]);
  });

  it('API oficial sem o número: não conectada, mesmo com a conexão antiga aberta', async () => {
    const { svc, pedidos } = servico({ provedor: 'cloud', waCloudPhoneId: null, evolutionInstancia: 'burger-da-praca' }, 'open');
    expect(await svc.status('t1')).toMatchObject({ conectado: false, estado: 'nao_criada' });
    expect(pedidos).toEqual([]);
  });

  it.each([
    ['open', true, 'open'],
    ['close', false, 'close'],
    ['connecting', false, 'connecting'],
    [null, false, 'desconhecido'],
  ] as const)('QR Code com a Evolution em "%s": conectado = %s', async (evolution, conectado, estado) => {
    for (const provedor of ['evolution', null]) {
      const { svc, pedidos } = servico({ provedor, waCloudPhoneId: null, evolutionInstancia: 'burger-da-praca' }, evolution);
      expect(await svc.status('t1')).toMatchObject({ conectado, estado, instancia: 'burger-da-praca' });
      expect(pedidos).toEqual(['/instance/connectionState/burger-da-praca']);
    }
  });

  // O pareamento: a tela grava o provedor 'evolution' antes de mostrar o QR e confere a cada 3 s — um número oficial que sobrou
  // gravado não pode dizer "conectado" antes de o celular ler o QR.
  it('QR Code com um número oficial que sobrou gravado: vale a Evolution', async () => {
    const { svc } = servico({ provedor: 'evolution', waCloudPhoneId: '1000000000000001', evolutionInstancia: 'burger-da-praca' }, 'connecting');
    expect(await svc.status('t1')).toMatchObject({ conectado: false, estado: 'connecting' });
  });

  it('QR Code nunca ligado: não criada, sem perguntar', async () => {
    const { svc, pedidos } = servico({ provedor: 'evolution', evolutionInstancia: null }, 'open');
    expect(await svc.status('t1')).toMatchObject({ conectado: false, estado: 'nao_criada' });
    expect(pedidos).toEqual([]);
  });
});
