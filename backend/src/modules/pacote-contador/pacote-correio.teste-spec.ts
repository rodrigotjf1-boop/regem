import type { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import type { WhatsappService } from '../whatsapp/whatsapp.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do pacote (não roda sozinho: o jest pega só `.spec.ts`). O Resend e o WhatsApp da loja de mentira: nada sai daqui, e a spec lê o que a
// pessoa do escritório teria recebido. O Resend de mentira faz como o de verdade: a mesma chave não entrega duas vezes.

export type EmailRecebido = { para: string; assunto: string; html: string; texto: string; chave: string };
export type WhatsappRecebido = { por: 'qr' | 'oficial'; tenantId: string; numero: string; texto: string };
/** `perdeu_a_resposta`: o e-mail chegou, e quem mandou não soube. Um número: a recusa, com esse código. */
export type ComoTermina = 'perdeu_a_resposta' | 'nao_abriu' | number;

const RESEND = 'https://api.resend.com/emails';

export function correioDeMentira() {
  const emails: EmailRecebido[] = [];
  const whatsapps: WhatsappRecebido[] = [];
  /** A chave de cada tentativa de e-mail, também das que não deram certo. */
  const tentativas: string[] = [];
  /** Como terminam os próximos envios, na ordem. Sem nada aqui, eles saem. */
  const proximos: { email: ComoTermina[]; whatsapp: Error[] } = { email: [], whatsapp: [] };
  const deVerdade = global.fetch;

  const resend = async (url: unknown, init: any): Promise<Response> => {
    if (String(url) !== RESEND) throw new Error(`a spec não fala com ${String(url)}`);
    const corpo = JSON.parse(init.body);
    const chave = init.headers['Idempotency-Key'] ?? '';
    tentativas.push(chave);
    const como = proximos.email.shift();
    if (como === 'nao_abriu') throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    if (typeof como === 'number') return new Response('recusado', { status: como });
    if (!chave || !emails.some((e) => e.chave === chave)) emails.push({ para: corpo.to[0], assunto: corpo.subject, html: corpo.html, texto: corpo.text, chave });
    if (como === 'perdeu_a_resposta') throw Object.assign(new Error('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } });
    return new Response(JSON.stringify({ id: `email-${emails.length}` }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const porWhatsapp = (por: WhatsappRecebido['por']) => async (tenantId: string, numero: string, texto: string) => {
    const falha = proximos.whatsapp.shift();
    if (falha) throw falha;
    whatsapps.push({ por, tenantId, numero, texto });
    return { ok: true, id: `zap-${whatsapps.length}` };
  };

  const doEmail = (para: string): EmailRecebido => {
    const e = emails.filter((x) => x.para === para).at(-1);
    if (!e) throw new Error(`nenhum e-mail para ${para}`);
    return e;
  };
  const doWhatsapp = (numero: string): WhatsappRecebido => {
    const w = whatsapps.filter((x) => x.numero === numero).at(-1);
    if (!w) throw new Error(`nenhuma mensagem para ${numero}`);
    return w;
  };
  const achar = (de: string, expressao: RegExp): string => {
    const [, achado] = expressao.exec(de) ?? [];
    if (!achado) throw new Error(`não achei ${expressao} em: ${de}`);
    return achado;
  };

  return {
    emails, whatsapps, tentativas, proximos, doEmail, doWhatsapp,
    porQr: { enviar: porWhatsapp('qr') } as unknown as WhatsappService,
    oficial: { enviarTexto: porWhatsapp('oficial') } as unknown as WhatsappCloudService,
    /** O endereço da página, do último e-mail de alguém. */
    enderecoPara: (para: string) => achar(doEmail(para).texto, /\/k\/([A-Za-z0-9_-]{32})(?![A-Za-z0-9_-])/),
    /** Os dois códigos do contato, como a pessoa os leu. */
    codigosPara: (email: string, numero: string) => ({ codigoEmail: achar(doEmail(email).texto, /Código deste e-mail: (\d{6})/), codigoWhatsapp: achar(doWhatsapp(numero).texto, /\b(\d{6}) é o código/) }),
    /** O código que abre a página. */
    codigoPara: (numero: string) => achar(doWhatsapp(numero).texto, /^(\d{6}) é o código/),
    limpar: () => {
      for (const l of [emails, whatsapps, tentativas, proximos.email, proximos.whatsapp]) l.length = 0;
    },
    ligar: () => {
      global.fetch = resend as typeof global.fetch;
    },
    desligar: () => {
      global.fetch = deVerdade;
    },
  };
}
export type CorreioDeMentira = ReturnType<typeof correioDeMentira>;
