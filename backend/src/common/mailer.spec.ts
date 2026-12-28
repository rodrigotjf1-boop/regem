import { Logger } from '@nestjs/common';
import { emailLigado, enviarEmail, mandarEmail, MAXIMO_DOS_ANEXOS, type EmailMandado } from './mailer';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O E-MAIL DO REGEM (Resend): o que vai no pedido e, principalmente, no que deu. Quem manda ao fornecedor precisa separar "não saiu" (pode
// mandar de novo) de "não sei se saiu" (não pode). O `fetch` é de mentira.
describe('mandar e-mail', () => {
  const EMAIL = { para: 'ana@exemplo.test', assunto: 'Pedido', html: '<p>Oi</p>' };
  const ambiente = { ...process.env };
  let pedidos: { url: string; init: any }[];
  let registros: string[];
  let responde: () => Promise<unknown>;

  const aceito = async () => ({ ok: true, status: 200, json: async () => ({ id: 'abc' }) });
  const recusado = (status: number, corpo = '{"message":"Invalid `to`: ana@exemplo.test"}') => async () => ({ ok: false, status, text: async () => corpo });
  const falhou = (e: object) => async () => Promise.reject(Object.assign(new Error('fetch failed'), e));

  beforeEach(() => {
    process.env.RESEND_API_KEY = 're_de_mentira';
    delete process.env.MAIL_FROM;
    [pedidos, registros, responde] = [[], [], aceito];
    jest.spyOn(global, 'fetch').mockImplementation(((url: string, init: any) => (pedidos.push({ url, init }), responde())) as any);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: unknown) => void registros.push(String(m)));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...ambiente };
  });

  it('o pedido leva a chave do envio, o texto e para quem se responde; sem eles, os campos nem vão', async () => {
    expect(await mandarEmail({ ...EMAIL, texto: 'Oi', responderPara: 'loja@exemplo.test', chave: 'envio-1' })).toEqual({ situacao: 'mandado', id: 'abc' });
    expect(await mandarEmail(EMAIL)).toEqual({ situacao: 'mandado', id: 'abc' });
    const [com, sem] = pedidos.map((x) => ({ url: x.url, chave: x.init.headers['Idempotency-Key'], corpo: JSON.parse(x.init.body), prazo: x.init.signal }));
    const base = { from: 'Regem <nao-responda@dmsregem.com>', to: ['ana@exemplo.test'], subject: 'Pedido', html: '<p>Oi</p>' };
    expect(com).toMatchObject({ url: 'https://api.resend.com/emails', chave: 'envio-1', corpo: { ...base, text: 'Oi', reply_to: 'loja@exemplo.test' } });
    expect(sem).toMatchObject({ chave: undefined, corpo: base });
    expect(Object.keys(sem.corpo)).toEqual(['from', 'to', 'subject', 'html']);
    expect(com.prazo).toBeInstanceOf(AbortSignal);
  });

  it('o anexo vai com o nome, o tipo e o conteúdo, e com mais tempo para subir; acima do teto, nada sai', async () => {
    const prazo = jest.spyOn(AbortSignal, 'timeout');
    const foto = { nome: 'conferencia-1.jpg', mime: 'image/jpeg', conteudo: Buffer.from('uma foto') };
    expect(await mandarEmail({ ...EMAIL, anexos: [foto] })).toEqual({ situacao: 'mandado', id: 'abc' });
    expect(JSON.parse(pedidos[0].init.body).attachments).toEqual([{ filename: 'conferencia-1.jpg', content: foto.conteudo.toString('base64'), content_type: 'image/jpeg' }]);
    await mandarEmail({ ...EMAIL, anexos: [] });
    expect(JSON.parse(pedidos[1].init.body)).not.toHaveProperty('attachments');
    expect(prazo.mock.calls).toEqual([[60_000], [15_000]]);

    const metade = { ...foto, conteudo: Buffer.alloc(MAXIMO_DOS_ANEXOS / 2) };
    expect((await mandarEmail({ ...EMAIL, anexos: [metade, metade] })).situacao).toBe('mandado');
    expect(await mandarEmail({ ...EMAIL, anexos: [metade, metade, foto] })).toEqual({ situacao: 'recusado', motivo: 'os anexos passam do teto' });
    expect(pedidos).toHaveLength(3);
  });

  // "nao_sei": o provedor pode ter aceitado. Na dúvida, nunca "recusado": quem lê isso manda outra vez.
  const deu: [nome: string, resposta: () => Promise<unknown>, situacao: EmailMandado['situacao']][] = [
    ['aceito, e o corpo da resposta se perdeu', async () => ({ ok: true, status: 200, json: async () => Promise.reject(new Error('cortado')) }), 'mandado'],
    ['400: o pedido está errado', recusado(400), 'recusado'],
    ['403: o remetente não é do domínio', recusado(403), 'recusado'],
    ['422: o endereço não vale', recusado(422), 'recusado'],
    ['429: muitos de uma vez', recusado(429), 'recusado'],
    ['408: ele desistiu de esperar', recusado(408), 'nao_sei'],
    ['409: a mesma chave já está em uso', recusado(409), 'nao_sei'],
    ['500', recusado(500), 'nao_sei'],
    ['503', recusado(503), 'nao_sei'],
    ['o nome não resolveu', falhou({ cause: { code: 'ENOTFOUND' } }), 'recusado'],
    ['a conexão foi recusada', falhou({ cause: { code: 'ECONNREFUSED' } }), 'recusado'],
    ['a conexão não abriu a tempo', falhou({ cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }), 'recusado'],
    ['a conexão caiu no meio', falhou({ cause: { code: 'ECONNRESET' } }), 'nao_sei'],
    ['o outro lado fechou', falhou({ cause: { code: 'UND_ERR_SOCKET' } }), 'nao_sei'],
    ['o prazo acabou esperando a resposta', falhou({ name: 'TimeoutError', message: 'The operation was aborted due to timeout' }), 'nao_sei'],
  ];
  it.each(deu)('%s', async (_, resposta, situacao) => {
    responde = resposta;
    const r = await mandarEmail(EMAIL);
    expect(r.situacao).toBe(situacao);
    expect(pedidos).toHaveLength(1);
    // Nem o motivo nem o log trazem o endereço.
    expect(JSON.stringify([r, registros])).not.toContain('ana@');
  });

  it('sem a conta do Resend, nada sai e quem chama sabe', async () => {
    process.env.RESEND_API_KEY = '  ';
    expect(emailLigado()).toBe(false);
    expect(await mandarEmail(EMAIL)).toEqual({ situacao: 'recusado', motivo: 'RESEND_API_KEY ausente' });
    expect(await enviarEmail('ana@exemplo.test', 'Pedido', '<p>Oi</p>')).toBe(false);
    expect(pedidos).toEqual([]);
  });

  it('o `enviarEmail` de sempre responde sim ou não: só o aceito é sim', async () => {
    const manda = () => enviarEmail('ana@exemplo.test', 'Pedido', '<p>Oi</p>', 'Oi', 'loja@exemplo.test');
    expect(await manda()).toBe(true);
    for (const [, resposta, situacao] of deu) {
      responde = resposta;
      expect(await manda()).toBe(situacao === 'mandado');
    }
    expect(JSON.parse(pedidos[0].init.body)).toMatchObject({ text: 'Oi', reply_to: 'loja@exemplo.test' });
  });
});
