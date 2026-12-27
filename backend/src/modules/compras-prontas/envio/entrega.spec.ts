import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { EntregaService, type Entregue, type ParaEntregar } from './entrega.service';
import { RedeDeMentira } from './envio.bancada.teste-spec';
import { NAO_SEI, PORQUE_NAO_SAIU } from './envio.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A REDE DO ENVIO, sem rede: por qual porta cada mensagem sai e o que cada resposta quer dizer. A regra que manda: só é "não saiu" quando
// se tem certeza; o resto é "não sei se foi", e ninguém manda de novo sozinho.
describe('entregar a mensagem ao fornecedor', () => {
  let rede: RedeDeMentira;
  let servico: EntregaService;
  let registros: string[];

  const email = (mais: Partial<ParaEntregar> = {}): ParaEntregar => ({
    id: 'e1', tenantId: 't1', canal: 'email', para: 'caio@exemplo.test', assunto: 'Pedido de compra nº 4: Burger da Praça', arquivo: 'pedido-de-compra-4.pdf',
    texto: 'Pedido de compra nº 4: Burger da Praça\n\n• Água <com> gás: 2 fardos', responderPara: 'renata@loja.test', loja: null, ...mais,
  });
  const whatsapp = (loja: Partial<NonNullable<ParaEntregar['loja']>> = {}, mais: Partial<ParaEntregar> = {}): ParaEntregar =>
    email({ canal: 'whatsapp', para: '5521900000031', responderPara: null, loja: { tipo: 'cloud', naConversa: null, variaveis: ['Caio', 'Burger da\nPraça', 'o pedido  nº 4'], ...loja }, ...mais });
  const entregar = async (e: ParaEntregar): Promise<Entregue> => (await servico.entregarTodas([e]))[0];

  beforeEach(() => {
    process.env.RESEND_API_KEY = 're_de_mentira';
    rede = new RedeDeMentira();
    servico = new EntregaService(rede.oficial as any, rede.qr as any);
    registros = [];
    jest.spyOn(global, 'fetch').mockImplementation(rede.fetch as any);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: unknown) => void registros.push(String(m)));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    delete process.env.RESEND_API_KEY;
  });

  it('o e-mail leva o texto da pessoa, a chave do envio e para quem ele responde', async () => {
    expect(await entregar(email())).toMatchObject({ situacao: 'mandado', provedorId: expect.stringMatching(/^resend-/) });
    expect(rede.saidas).toMatchObject([{ por: 'email', para: 'caio@exemplo.test', chave: 'e1', responderPara: 'renata@loja.test' }]);
    expect(rede.saidas[0].texto).toBe('Pedido de compra nº 4: Burger da Praça\n\n• Água <com> gás: 2 fardos\n\nEsta mensagem saiu pelo Regem, o sistema da loja. A sua resposta vai para renata@loja.test.');
    const { html } = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
    expect(html).toContain('Água &lt;com&gt; gás');
  });

  it('dois e-mails vão um depois do outro, e o resultado volta na ordem em que vieram', async () => {
    const passos: string[] = [];
    rede.noEmail = async (s) => {
      passos.push(`foi ${s.chave}`);
      await new Promise((r) => setTimeout(r, s.chave === 'a' ? 20 : 0));
      passos.push(`voltou ${s.chave}`);
      return s.chave === 'a' ? rede.recusado(422) : rede.aceito('segundo');
    };
    expect(await servico.entregarTodas([email({ id: 'a' }), email({ id: 'b' })])).toEqual([
      { situacao: 'nao_saiu', motivo: PORQUE_NAO_SAIU.email_recusado }, { situacao: 'mandado', provedorId: 'segundo' },
    ]);
    expect(passos).toEqual(['foi a', 'voltou a', 'foi b', 'voltou b']);
  });

  it('cada conexão do WhatsApp pela sua porta: a conversa aberta, o modelo com o PDF, o QR Code e o texto comprido', async () => {
    const comprido = { texto: 'x'.repeat(4097) };
    for (const [e, por, para] of [
      [whatsapp({ naConversa: '5521900000099' }), 'texto', '5521900000099'],
      [whatsapp(), 'modelo', '5521900000031'],
      [whatsapp({}, comprido), 'modelo', '5521900000031'],
      [whatsapp({ naConversa: '5521900000099' }, comprido), 'documento', '5521900000099'],
      [whatsapp({ tipo: 'qr' }), 'qr', '5521900000031'],
      [whatsapp({ tipo: 'qr' }, comprido), 'qr_documento', '5521900000031'],
    ] as const) {
      rede.saidas = [];
      expect(await entregar(e)).toMatchObject({ situacao: 'mandado', provedorId: expect.stringMatching(/^wamid\./) });
      expect(rede.saidas).toMatchObject([{ por, para }]);
      // A variável do modelo vai numa linha só: a Meta recusa a quebra.
      if (por === 'modelo') expect(rede.saidas[0].variaveis).toEqual(['Caio', 'Burger da Praça', 'o pedido nº 4']);
      if (/documento|modelo/.test(por)) expect(rede.saidas[0].arquivo).toBe('pedido-de-compra-4.pdf');
    }
  });

  const NAO_SAIU = (motivo: string) => ({ situacao: 'nao_saiu', motivo });
  it.each<[string, unknown, object]>([
    ['a loja sem WhatsApp ligado', new NotFoundException('sem conexão'), NAO_SAIU(PORQUE_NAO_SAIU.sem_whatsapp)],
    ['o número não está no WhatsApp (Evolution)', new BadRequestException('Falha ao enviar (400): {"exists": false,"number":"5521900000031"}'), NAO_SAIU(PORQUE_NAO_SAIU.numero)],
    ['número inválido', new BadRequestException('Número inválido.'), NAO_SAIU(PORQUE_NAO_SAIU.numero)],
    ['a Meta recusou', new BadRequestException('Falha ao enviar pelo WhatsApp (400): modelo pausado, para 5521900000031'), NAO_SAIU(PORQUE_NAO_SAIU.whatsapp_recusou)],
    ['a Meta parou no meio', new BadRequestException('Falha ao enviar pelo WhatsApp (sem resposta): fetch failed'), { situacao: 'nao_sei', motivo: NAO_SEI }],
    ['502', new BadRequestException('Falha ao enviar pelo WhatsApp (502): bad gateway'), { situacao: 'nao_sei', motivo: NAO_SEI }],
    // O PDF não chegou à Meta: a mensagem nem começou.
    ['o documento não subiu', new BadRequestException('Falha ao subir o documento (sem resposta): fetch failed'), NAO_SAIU(PORQUE_NAO_SAIU.whatsapp_recusou)],
  ])('%s', async (_, erro, esperado) => {
    rede.noWhatsapp = async () => Promise.reject(erro);
    expect(await entregar(whatsapp())).toEqual(esperado);
    expect(rede.saidas).toHaveLength(1);
    expect(registros).toHaveLength(1);
    expect(registros[0]).not.toMatch(/\d{8}/);
  });

  it('o provedor que não responde não segura a tela: passa do prazo e é "não sei se foi"', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    rede.noWhatsapp = () => new Promise(() => undefined);
    for (const [e, prazo] of [[whatsapp({ naConversa: '5521900000099' }), 25_000], [whatsapp(), 75_000]] as const) {
      let deu: Entregue | null = null;
      rede.saidas = [];
      void entregar(e).then((r) => (deu = r));
      while (!rede.saidas.length) await new Promise((r) => setImmediate(r));
      await jest.advanceTimersByTimeAsync(prazo - 1);
      expect(deu).toBeNull();
      await jest.advanceTimersByTimeAsync(1);
      expect(deu).toEqual({ situacao: 'nao_sei', motivo: NAO_SEI });
      expect(rede.saidas).toHaveLength(1);
    }
    expect(jest.getTimerCount()).toBe(0);
  });
});
