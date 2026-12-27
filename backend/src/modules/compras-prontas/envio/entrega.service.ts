import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { escaparHtml } from '../../../common/email-a-diretoria';
import { mandarEmail } from '../../../common/mailer';
import { WhatsappCloudService } from '../../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../../whatsapp/whatsapp.service';
import { MAXIMO_DO_TEXTO, type Canal } from './envio';
import { PORQUE_NAO_SAIU, NAO_SEI, semEnderecos } from './envio.textos';
import { MODELO_DO_PEDIDO, pdfDaMensagem, variavel } from './modelo-do-pedido';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Mandar um texto, e subir o PDF e mandar. O WhatsApp da loja não tem prazo próprio em todos os caminhos: este vale por fora. */
const PRAZO_DO_TEXTO_MS = 25_000;
const PRAZO_DO_PDF_MS = 75_000;

export type ParaEntregar = {
  id: string;
  tenantId: string;
  canal: Canal;
  para: string;
  assunto: string;
  texto: string;
  arquivo: string;
  /** No e-mail: para quem o fornecedor responde. */
  responderPara: string | null;
  /** No WhatsApp: por qual conexão, e o número da conversa aberta. Sem conversa, na oficial, vai o modelo com estas variáveis. */
  loja: { tipo: 'cloud' | 'qr'; naConversa: string | null; variaveis: readonly string[] } | null;
};

/** `nao_sei`: a mensagem pode ter ido, e a resposta de quem entrega se perdeu. Ninguém manda de novo por conta própria (V142). */
export type Entregue = { situacao: 'mandado'; provedorId: string | null } | { situacao: 'nao_saiu' | 'nao_sei'; motivo: string };

class PassouDoPrazo extends Error {}
export async function comPrazo<T>(promessa: Promise<T>, ms: number): Promise<T> {
  let relogio: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promessa,
      new Promise<never>((_, falhou) => {
        relogio = setTimeout(() => falhou(new PassouDoPrazo(`passou de ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(relogio);
  }
}

/** A REDE DO ENVIO, e só ela: uma mensagem, um canal, uma vez. Nunca lança, nunca repete, e não toca no banco das compras. */
@Injectable()
export class EntregaService {
  private readonly log = new Logger('EnvioAoFornecedor');

  constructor(
    private readonly oficial: WhatsappCloudService,
    private readonly qr: WhatsappService,
  ) {}

  /** Na ordem em que vieram. Os e-mails vão um depois do outro (o provedor recusa muitos no mesmo segundo); o WhatsApp, junto. */
  async entregarTodas(lista: readonly ParaEntregar[]): Promise<Entregue[]> {
    let vez: Promise<unknown> = Promise.resolve();
    return Promise.all(
      lista.map((e) => {
        if (e.canal !== 'email') return this.peloWhatsapp(e);
        const foi = vez.then(() => this.porEmail(e));
        vez = foi;
        return foi;
      }),
    );
  }

  private async porEmail(e: ParaEntregar): Promise<Entregue> {
    const pe = `Esta mensagem saiu pelo Regem, o sistema da loja.${e.responderPara ? ` A sua resposta vai para ${e.responderPara}.` : ''}`;
    const r = await mandarEmail({
      para: e.para,
      assunto: e.assunto.replace(/\s+/g, ' '),
      texto: `${e.texto}\n\n${pe}`,
      html:
        `<div style="font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#0F2230;white-space:pre-line">${escaparHtml(e.texto)}</div>` +
        `<p style="font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#5B6B78;margin-top:24px">${escaparHtml(pe)}</p>`,
      responderPara: e.responderPara ?? undefined,
      chave: e.id,
    });
    if (r.situacao === 'mandado') return { situacao: 'mandado', provedorId: r.id };
    if (r.situacao === 'nao_sei') return { situacao: 'nao_sei', motivo: NAO_SEI };
    return { situacao: 'nao_saiu', motivo: /^\(422\)/.test(r.motivo) ? PORQUE_NAO_SAIU.email_recusado : PORQUE_NAO_SAIU.email_fora };
  }

  private async peloWhatsapp(e: ParaEntregar): Promise<Entregue> {
    const { tipo, naConversa, variaveis } = e.loja ?? { tipo: 'qr' as const, naConversa: null, variaveis: [] };
    const cabe = e.texto.length <= MAXIMO_DO_TEXTO;
    const modelo = tipo === 'cloud' && !naConversa;
    try {
      const pdf = cabe && !modelo ? null : await pdfDaMensagem(e);
      const vai: Promise<{ id?: string | null } | { ok: boolean }> = !pdf
        ? tipo === 'cloud'
          ? this.oficial.enviarTexto(e.tenantId, naConversa as string, e.texto)
          : this.qr.enviar(e.tenantId, e.para, e.texto)
        : modelo
          ? this.oficial.enviarModeloComPdf(e.tenantId, e.para, {
              modelo: MODELO_DO_PEDIDO, variaveis: variaveis.map(variavel), pdf, arquivo: e.arquivo, texto: e.texto,
            })
          : tipo === 'cloud'
            ? this.oficial.enviarDocumentoPdf(e.tenantId, naConversa as string, pdf, e.arquivo, e.assunto)
            : this.qr.enviarDocumento(e.tenantId, e.para, pdf.toString('base64'), e.arquivo, e.assunto);
      const r = await comPrazo(vai, pdf ? PRAZO_DO_PDF_MS : PRAZO_DO_TEXTO_MS);
      return { situacao: 'mandado', provedorId: ('id' in r && r.id) || null };
    } catch (erro: any) {
      return this.porQue(e.id, erro);
    }
  }

  /** O que a pessoa lê é nosso; o que o WhatsApp respondeu fica no log, sem o número. */
  private porQue(id: string, erro: any): Entregue {
    const motivo = String(erro?.response?.message ?? erro?.message ?? erro);
    this.log.warn(`a mensagem ${id} não foi — ${semEnderecos(motivo).slice(0, 240)}`);
    if (erro instanceof PassouDoPrazo) return { situacao: 'nao_sei', motivo: NAO_SEI };
    if (erro instanceof NotFoundException) return { situacao: 'nao_saiu', motivo: PORQUE_NAO_SAIU.sem_whatsapp };
    if (/número inválido|"exists"\s*:\s*false/i.test(motivo)) return { situacao: 'nao_saiu', motivo: PORQUE_NAO_SAIU.numero };
    // Sem o arquivo na Meta, a mensagem nem começou.
    if (!/^Falha ao subir o documento/.test(motivo) && /\((sem resposta|408|499|502|503|504)\)/.test(motivo)) return { situacao: 'nao_sei', motivo: NAO_SEI };
    return { situacao: 'nao_saiu', motivo: PORQUE_NAO_SAIU.whatsapp_recusou };
  }
}
