import { CardapioService } from './cardapio.service';
import { assinarConversa } from '../../common/conversa-do-robo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ROTA DO ROBÔ (`POST publico/cardapio/:token/atendimento`) ENTREGA O RESUMO DO CASO à central (Onda 1, PR 4): das
// linhas "Motivo / Quer / Já fiz" da mensagem (o fluxo do n8n de hoje) ou dos campos próprios; urgente = cliente
// chateado. A senha do robô continua exigida (ERR-320). O serviço é montado à mão: só o caminho da rota importa aqui.
describe('o chamado do robô leva o resumo', () => {
  const segredo = process.env.BOT_RESOLVER_SECRET;
  let abertos: any[];
  let svc: any;
  beforeEach(() => {
    process.env.BOT_RESOLVER_SECRET = 'senha-do-robo';
    abertos = [];
    svc = Object.create(CardapioService.prototype);
    svc.resolver = async () => ({ tenantId: 't1', unidadeId: 'u1' });
    svc.pedidoDoChamado = async () => ({ id: 'p1', numero: '1180' });
    svc.atendimento = { abrirPeloRobo: async (t: string, u: string, d: any) => (abertos.push({ t, u, d }), { ok: true, id: 'c1', posicao: 2, comAlguem: false }) };
    // A venda travada (ERR-1873) lê o carrinho no banco — provada no `lembrete-do-carrinho-pg.spec`; aqui, sem carrinho.
    svc.sinaisDaVendaTravada = async () => [];
  });
  afterAll(() => {
    if (segredo === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = segredo;
  });

  it('das três linhas da mensagem; a resposta ao robô traz a posição na fila', async () => {
    const r = await svc.abrirAtendimento('tok', { tipo: 'erro', telefone: '21987654321', urgente: true, mensagem: 'Motivo: atraso\nQuer: saber quando chega\nJá fiz: mandei o rastreio' }, 'senha-do-robo');
    expect(r).toMatchObject({ posicao: 2, comAlguem: false });
    expect(abertos[0].d).toMatchObject({
      prioridade: 'urgente',
      pedidoId: 'p1',
      resumo: { motivo: 'atraso', quer: 'saber quando chega', jaFez: 'mandei o rastreio', humor: 'chateado' },
    });
  });

  // 18/11/2026 — o 1º chamado pelo fluxo 2.3: a IA escreveu o `\n` como TEXTO (a barra e o "n"); o caso mostrava tudo no
  // "Motivo", com o "\n" à mostra. Agora vira a quebra de linha: o resumo sai nas três linhas e a mensagem guardada também.
  it('o "\\n" escrito como texto pela IA vira quebra de linha: o resumo e a mensagem guardada saem em linhas', async () => {
    const escrito = 'Motivo: cliente quer falar com atendente\\nQuer: atendimento humano\\nJá fiz: mostrei os pedidos recentes';
    await svc.abrirAtendimento('tok', { tipo: 'humano', telefone: '21987654321', mensagem: escrito }, 'senha-do-robo');
    expect(abertos[0].d.resumo).toMatchObject({ motivo: 'cliente quer falar com atendente', quer: 'atendimento humano', jaFez: 'mostrei os pedidos recentes' });
    expect(abertos[0].d.mensagem).toBe('Motivo: cliente quer falar com atendente\nQuer: atendimento humano\nJá fiz: mostrei os pedidos recentes');
    expect(abertos[0].d.mensagem).not.toContain('\\n');
  });

  it('mensagem livre (fluxo antigo): sem resumo — a tela mostra a mensagem como sempre', async () => {
    await svc.abrirAtendimento('tok', { tipo: 'humano', telefone: '21987654321', mensagem: 'quer ajuda para pedir' }, 'senha-do-robo');
    expect(abertos[0].d.resumo).toBeNull();
  });

  it('no Direct, no Messenger e no comentário, a fala delicada soma o sinal ao caso aberto (no WhatsApp, o próprio abrir confere)', async () => {
    const somados: unknown[] = [];
    const id = '7f6f1c9e-0b1d-4a53-9a55-1d6a3f0c2b11';
    // A consulta do caso (o `somarAFalaDelicada`): sem linha, nada muda — aqui só importa QUEM é consultado.
    svc.db = { execute: async (s: any) => (somados.push(JSON.stringify(s)), { rows: [] }) };
    svc.events = { emit: () => undefined };
    const abriu = async () => ({ ok: true, id, posicao: 1, comAlguem: false });
    svc.instagram = { abrirPeloRobo: abriu, comentarios: { chamarPeloRobo: abriu } };
    svc.messenger = { abrirPeloRobo: abriu };
    for (const telefone of ['ig:17841400000000001', 'fb:24000000000000001', 'cm:17900000000000001']) {
      somados.length = 0;
      const r = await svc.abrirAtendimento('tok', { tipo: 'humano', telefone, mensagem: 'Motivo: passou mal com o lanche' }, 'senha-do-robo');
      expect([telefone, r]).toEqual([telefone, { ok: true, id, posicao: 1, comAlguem: false }]);
      expect([telefone, somados.length, String(somados[0]).includes(id)]).toEqual([telefone, 1, true]);
      await svc.abrirAtendimento('tok', { tipo: 'humano', telefone, mensagem: 'Motivo: quer o cardápio' }, 'senha-do-robo');
      expect([telefone, somados.length]).toEqual([telefone, 1]);
    }
  });

  // ERR-2178: gravar o caso também toca o marcador do sync da empresa; com várias conversas ao mesmo tempo o Postgres derruba uma
  // (40P01) — e quem pedia uma pessoa ficava sem o caso. A que caiu não gravou nada: repete e abre UMA vez.
  describe('o impasse do banco ao abrir o caso (ERR-2178)', () => {
    const impasse = () => Object.assign(new Error('deadlock detected'), { code: '40P01' });
    const corpo = (telefone: string) => ({ tipo: 'humano', telefone, mensagem: 'Motivo: quer falar com uma pessoa' });
    let avisos: string[];
    let vezes: number;
    /** Cai `quedas` vezes e depois abre, como a transação que volta inteira. */
    const abreDepoisDe = (quedas: number, erro: () => unknown = impasse) => async () => {
      if (++vezes <= quedas) throw erro();
      return { ok: true, id: 'c1', posicao: 2, comAlguem: false };
    };
    beforeEach(() => {
      avisos = [];
      vezes = 0;
      svc.logger = { warn: (m: string) => avisos.push(m) };
    });

    it('repete e o caso abre, no WhatsApp, no Direct, no Messenger e no comentário', async () => {
      for (const telefone of ['21987654321', 'ig:17841400000000001', 'fb:24000000000000001', 'cm:17900000000000001']) {
        vezes = 0;
        const abrir = abreDepoisDe(1);
        svc.atendimento = { abrirPeloRobo: abrir };
        svc.instagram = { abrirPeloRobo: abrir, comentarios: { chamarPeloRobo: abrir } };
        svc.messenger = { abrirPeloRobo: abrir };
        const r = await svc.abrirAtendimento('tok', corpo(telefone), 'senha-do-robo');
        expect([telefone, vezes, r]).toEqual([telefone, 2, { ok: true, id: 'c1', posicao: 2, comAlguem: false }]);
      }
      expect(avisos).toHaveLength(4);
      expect(avisos[0]).toContain('40P01');
      expect(avisos.join(' ')).not.toContain('21987654321');
    });

    it('a terceira queda sobe como veio; outro erro não repete', async () => {
      svc.atendimento = { abrirPeloRobo: abreDepoisDe(9) };
      await expect(svc.abrirAtendimento('tok', corpo('21987654321'), 'senha-do-robo')).rejects.toThrow('deadlock detected');
      expect(vezes).toBe(3);
      vezes = 0;
      svc.atendimento = { abrirPeloRobo: abreDepoisDe(9, () => Object.assign(new Error('coluna não existe'), { code: '42703' })) };
      await expect(svc.abrirAtendimento('tok', corpo('21987654321'), 'senha-do-robo')).rejects.toThrow('coluna não existe');
      expect(vezes).toBe(1);
    });
  });

  it('sem a senha do robô: recusa, nada abre (ERR-320)', async () => {
    await expect(svc.abrirAtendimento('tok', { mensagem: 'Motivo: x' }, 'errada')).rejects.toThrow('Não autorizado.');
    expect(abertos).toEqual([]);
  });

  // 16/11 — o documento do dono ("separação de acesso"): com a ficha da conversa, o caso abre (e cala o robô) no cliente
  // que está falando, nunca no número que a IA escreveu no corpo; a ficha de outra empresa não vale; sem ficha, o corpo.
  it('com a ficha da conversa, o caso abre no telefone DELA — não no do corpo', async () => {
    const pedidoDe: string[] = [];
    svc.pedidoDoChamado = async (_t: string, _n: unknown, tel: string) => (pedidoDe.push(tel), null);
    const msg = { tipo: 'humano', telefone: '5511900000000', mensagem: 'Motivo: x\nQuer: y\nJá fiz: z' };
    await svc.abrirAtendimento('tok', msg, 'senha-do-robo', assinarConversa('t1', '5521987654321'));
    expect(abertos[0].d.telefone).toBe('5521987654321');
    expect(pedidoDe[0]).toBe('5521987654321');
    // a ficha de OUTRA empresa não vale: fica o do corpo
    await svc.abrirAtendimento('tok', msg, 'senha-do-robo', assinarConversa('outra-empresa', '5521987654321'));
    expect(abertos[1].d.telefone).toBe('5511900000000');
    // ficha adulterada ou ausente: o do corpo, como antes
    await svc.abrirAtendimento('tok', msg, 'senha-do-robo', `${assinarConversa('t1', '5521987654321')}x`);
    await svc.abrirAtendimento('tok', msg, 'senha-do-robo');
    expect(abertos.slice(2).map((a) => a.d.telefone)).toEqual(['5511900000000', '5511900000000']);
  });

  // ERR-1873: o cliente montando o pedido quando a equipe é chamada (quase sempre o endereço que não passou) — o sinal da
  // venda travada vai junto ao caso, conferido no telefone da FICHA; sem carrinho, o caso abre sem `sinais`.
  it('a venda travada vai ao caso como sinal da triagem, pelo telefone da conversa', async () => {
    const lidos: string[] = [];
    svc.sinaisDaVendaTravada = async (_cfg: any, tel: string) => (lidos.push(tel), [{ codigo: 'venda_travada', nivel: 3, texto: 'quer pedir e não consegue' }]);
    await svc.abrirAtendimento('tok', { tipo: 'humano', telefone: '5511900000000', mensagem: 'Motivo: endereço\nQuer: pedir\nJá fiz: pedi a rua' }, 'senha-do-robo', assinarConversa('t1', '5521987654321'));
    expect(lidos).toEqual(['5521987654321']);
    expect(abertos[0].d.sinais).toEqual([{ codigo: 'venda_travada', nivel: 3, texto: 'quer pedir e não consegue' }]);
    svc.sinaisDaVendaTravada = async () => [];
    await svc.abrirAtendimento('tok', { tipo: 'humano', telefone: '5511900000000', mensagem: 'quer ajuda' }, 'senha-do-robo');
    expect(abertos[1].d).not.toHaveProperty('sinais');
  });
});
