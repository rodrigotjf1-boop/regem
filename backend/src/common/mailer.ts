import { Logger } from '@nestjs/common';

// Envio de e-mail transacional via Resend (HTTP, sem SMTP). Config por ENV:
//   RESEND_API_KEY  — chave da conta Resend (sem ela: modo dev, só loga).
//   MAIL_FROM       — remetente verificado (ex.: "Regem <nao-responda@dmsregem.com>").
// Fail-safe: qualquer erro retorna false (o chamador decide o que fazer) e NUNCA
// estoura — envio de e-mail não pode derrubar um cadastro.

const logger = new Logger('Mailer');

export async function enviarEmail(
  para: string,
  assunto: string,
  html: string,
  texto?: string,
  /** Para quem a pessoa responde: sem ele, a resposta vai ao remetente do Regem, que ninguém lê. */
  responderPara?: string,
): Promise<boolean> {
  if (!emailLigado()) {
    // Dev/local: sem provider configurado, apenas registra (permite testar o fluxo).
    logger.warn(`[DEV] RESEND_API_KEY ausente — e-mail não enviado. para=${para} assunto="${assunto}"`);
    return false;
  }
  return (await mandarEmail({ para, assunto, html, texto, responderPara })).situacao === 'mandado';
}

/** Este servidor manda e-mail? */
export const emailLigado = (): boolean => !!process.env.RESEND_API_KEY?.trim();

/** Todos os anexos de um e-mail somados. O Resend aceita 40 MB já no formato do envio, que aumenta o arquivo em um terço. */
export const MAXIMO_DOS_ANEXOS = 20 * 1024 * 1024;
export type Anexo = { nome: string; mime: string; conteudo: Buffer };

export type EmailParaMandar = {
  para: string;
  assunto: string;
  html: string;
  texto?: string;
  responderPara?: string;
  /** O mesmo envio com a mesma chave não sai duas vezes em 24 horas (`Idempotency-Key` do Resend, até 256 letras). */
  chave?: string;
  /** Os arquivos que vão junto. Acima do teto, nada sai. */
  anexos?: readonly Anexo[];
};
/**
 * `recusado`: nada saiu. `nao_sei`: o Resend pode ter recebido, e a resposta dele se perdeu — quem chama não manda de novo por conta
 * própria (V142). O `motivo` é técnico e vai sem o endereço.
 */
export type EmailMandado = { situacao: 'mandado'; id: string | null } | { situacao: 'recusado' | 'nao_sei'; motivo: string };

/** O pedido nem chegou ao Resend: a conexão não abriu. */
const NAO_ABRIU = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|CONNECT_TIMEOUT|CERT_|TLS/;
const semEndereco = (t: string): string => t.replace(/[^\s"'<>@]+@[^\s"'<>@]+/g, '(e-mail)').slice(0, 200);

/** Nunca lança. */
export async function mandarEmail(e: EmailParaMandar): Promise<EmailMandado> {
  const from = process.env.MAIL_FROM?.trim() || 'Regem <nao-responda@dmsregem.com>';
  if (!emailLigado()) return { situacao: 'recusado', motivo: 'RESEND_API_KEY ausente' };
  const anexos = e.anexos ?? [];
  if (anexos.reduce((n, a) => n + a.conteudo.length, 0) > MAXIMO_DOS_ANEXOS) return { situacao: 'recusado', motivo: 'os anexos passam do teto' };
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY?.trim()}`,
        'Content-Type': 'application/json',
        ...(e.chave ? { 'Idempotency-Key': e.chave } : {}),
      },
      body: JSON.stringify({
        from, to: [e.para], subject: e.assunto, html: e.html, ...(e.texto ? { text: e.texto } : {}), ...(e.responderPara ? { reply_to: e.responderPara } : {}),
        ...(anexos.length ? { attachments: anexos.map((a) => ({ filename: a.nome, content: a.conteudo.toString('base64'), content_type: a.mime })) } : {}),
      }),
      // Sem prazo, o Resend parado segurava quem chamou (a volta dos avisos, o cadastro) até os 5 min do Node. Com anexo, subir demora mais.
      signal: AbortSignal.timeout(anexos.length ? 60_000 : 15_000),
    });
    if (res.ok) {
      const corpo = (await res.json().catch(() => null)) as { id?: unknown } | null;
      return { situacao: 'mandado', id: typeof corpo?.id === 'string' ? corpo.id : null };
    }
    const motivo = `(${res.status}): ${semEndereco(await res.text().catch(() => ''))}`;
    logger.warn(`Resend falhou ${motivo}`);
    // 409: a mesma chave já está sendo (ou já foi) usada. 408 e 5xx: ele pode ter aceitado antes de falhar.
    return { situacao: res.status === 408 || res.status === 409 || res.status >= 500 ? 'nao_sei' : 'recusado', motivo };
  } catch (erro: any) {
    const causa = `${erro?.cause?.code ?? erro?.code ?? ''} ${erro?.message ?? erro}`.trim(); // eslint-disable-line @typescript-eslint/no-explicit-any
    logger.warn(`Resend erro: ${semEndereco(causa)}`);
    return { situacao: NAO_ABRIU.test(causa) ? 'recusado' : 'nao_sei', motivo: semEndereco(causa) };
  }
}

// E-mail com o código de 6 dígitos da verificação de cadastro.
export async function enviarCodigoVerificacao(para: string, nome: string, codigo: string): Promise<boolean> {
  const saudacao = nome ? `Olá, ${nome}!` : 'Olá!';
  const assunto = `Regem — seu código de verificação: ${codigo}`;
  const html = `
  <div style="background:#0B1220;padding:32px 0;font-family:Helvetica,Arial,sans-serif">
    <div style="max-width:480px;margin:0 auto;background:#0F1A2E;border:1px solid #243150;border-radius:16px;overflow:hidden">
      <div style="padding:28px 32px;border-bottom:1px solid #243150">
        <span style="color:#EDF1F8;font-size:20px;font-weight:700">Regem</span>
        <span style="color:#909CB4;font-size:12px;letter-spacing:.14em;text-transform:uppercase;display:block;margin-top:4px">Do balcão ao balanço</span>
      </div>
      <div style="padding:32px">
        <p style="color:#EDF1F8;font-size:15px;margin:0 0 8px">${saudacao}</p>
        <p style="color:#909CB4;font-size:14px;margin:0 0 24px">Use o código abaixo para confirmar seu e-mail e criar sua conta:</p>
        <div style="text-align:center;background:#0B1220;border:1px solid #243150;border-radius:12px;padding:20px;margin-bottom:24px">
          <span style="color:#E2A340;font-size:34px;font-weight:700;letter-spacing:.5em;font-family:'Courier New',monospace">${codigo}</span>
        </div>
        <p style="color:#5c6a86;font-size:12px;margin:0">O código vale por 15 minutos. Se você não pediu este cadastro, ignore este e-mail.</p>
      </div>
    </div>
  </div>`;
  const texto = `${saudacao}\n\nSeu código de verificação Regem é ${codigo}. Ele vale por 15 minutos.\nSe você não pediu este cadastro, ignore este e-mail.`;
  return enviarEmail(para, assunto, html, texto);
}
