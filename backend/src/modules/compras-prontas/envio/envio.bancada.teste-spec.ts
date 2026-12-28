// SÓ PARA SPECS — os serviços de verdade do envio, com a rede de mentira: nenhum e-mail e nenhuma mensagem sai daqui.
import { randomUUID } from 'node:crypto';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ComprasService } from '../../compras/compras.service';
import { FornecedorService } from '../../fornecedor/fornecedor.service';
import { VencimentoRegrasService } from '../../vencimento-regras/vencimento-regras.service';
import { ComprasAjustesService } from '../compras-ajustes.service';
import { ComprasPinService } from '../compras-pin.service';
import { ContaDaLojaService } from '../conta-da-loja.service';
import { CotacoesService } from '../cotacao/cotacoes.service';
import { LeituraDaPropostaService } from '../cotacao/leitura-da-proposta.service';
import { DiferencasService } from '../entregas/diferencas.service';
import { FornecedoresDasComprasService } from '../entregas/fornecedores.service';
import { PedidosProntosService } from '../pedidos-prontos.service';
import { DesfechoService } from './desfecho.service';
import { EntregaService } from './entrega.service';
import { EnviosRotina } from './envios.rotina';
import { EnviosService } from './envios.service';
import type { MensagemNaTela, PreviaDoEnvio } from './envio.telas';
import { ModeloDoPedidoService } from './modelo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Saida = {
  por: 'email' | 'texto' | 'modelo' | 'documento' | 'qr' | 'qr_documento';
  para: string;
  texto: string;
  assunto?: string;
  chave?: string;
  responderPara?: string;
  arquivo?: string;
  variaveis?: string[];
  modelo?: string;
  anexos?: { nome: string; mime: string; bytes: number }[];
  /** No WhatsApp: a foto da conferência foi dentro do PDF. */
  comFoto?: boolean;
};
const temFoto = (pdf: Buffer): { comFoto?: true } => (pdf.includes('/Subtype /Image') ? { comFoto: true } : {});

/** O que saiu, na ordem, e o que cada mensagem encontra do outro lado. */
export class RedeDeMentira {
  saidas: Saida[] = [];
  /** O que o Resend responde. */
  noEmail: (s: Saida) => Promise<unknown> = async () => this.aceito();
  /** O que o WhatsApp da loja faz: devolve o número da mensagem, ou lança. */
  noWhatsapp: (s: Saida) => Promise<unknown> = async () => ({ ok: true, id: `wamid.${randomUUID()}` });

  aceito(id = `resend-${randomUUID()}`) {
    return { ok: true, status: 200, json: async () => ({ id }) };
  }
  recusado(status: number, corpo = '{"message":"recusado"}') {
    return { ok: false, status, text: async () => corpo };
  }

  private async pelo(s: Saida): Promise<any> {
    this.saidas.push(s);
    return this.noWhatsapp(s);
  }
  readonly oficial = {
    enviarTexto: (_: string, para: string, texto: string) => this.pelo({ por: 'texto', para, texto }),
    enviarModeloComPdf: (_: string, para: string, m: any) =>
      this.pelo({ por: 'modelo', para, texto: m.texto, arquivo: m.arquivo, variaveis: m.variaveis, modelo: m.modelo, ...temFoto(m.pdf) }),
    enviarDocumentoPdf: (_: string, para: string, pdf: Buffer, arquivo: string, texto: string) => this.pelo({ por: 'documento', para, texto, arquivo, ...temFoto(pdf) }),
    submeterTemplate: jest.fn(),
    atualizarModelo: jest.fn(),
  };
  readonly qr = {
    enviar: (_: string, para: string, texto: string) => this.pelo({ por: 'qr', para, texto }),
    enviarDocumento: (_: string, para: string, pdf: string, arquivo: string, texto: string) =>
      this.pelo({ por: 'qr_documento', para, texto, arquivo, ...temFoto(Buffer.from(pdf, 'base64')) }),
  };
  /** O `fetch` do e-mail. Qualquer outro endereço reprova o teste. */
  readonly fetch = async (url: any, init: any): Promise<any> => {
    if (String(url) !== 'https://api.resend.com/emails') throw new Error(`a spec não fala com ${String(url)}`);
    const e = JSON.parse(init.body);
    const s: Saida = {
      por: 'email', para: e.to[0], texto: e.text, assunto: e.subject, chave: init.headers['Idempotency-Key'], responderPara: e.reply_to,
      ...(e.attachments ? { anexos: e.attachments.map((a: any) => ({ nome: a.filename, mime: a.content_type, bytes: Buffer.from(a.content, 'base64').length })) } : {}),
    };
    this.saidas.push(s);
    return this.noEmail(s);
  };
}

/** O armazenamento de mentira: a foto que existe abre, e a outra não. */
export class FotosDeMentira {
  readonly guardadas = new Map<string, { buffer: Buffer; mime: string }>();
  readonly abrirDaEmpresa = async (_: string, ref: string, maximo: number): Promise<{ buffer: Buffer; mime: string } | null> => {
    const f = this.guardadas.get(ref);
    return f && f.buffer.length <= maximo ? f : null;
  };
}

/**
 * `ia`: a IA de mentira de quem lê a resposta do fornecedor. Sem ela, a empresa não tem IA ligada. `contas`: o abatimento na conta a pagar.
 * `regras`: a lei de cada lugar, para o aviso do plástico. `recebe`: "Como ele recebe", das contas a pagar.
 */
export function montarOsServicos(
  db: any, rede: RedeDeMentira, ia?: { pedir: (...x: any[]) => Promise<any> }, mais: { fotos?: FotosDeMentira; contas?: any; regras?: any; recebe?: any } = {},
) {
  const auditoria = new AuditoriaService(db);
  const compras = new ComprasService(db, { emit: () => true } as any, auditoria);
  const conta = new ContaDaLojaService(db);
  const pin = new ComprasPinService(db, auditoria);
  const pedidos = new PedidosProntosService(db, conta, compras, auditoria, mais.regras);
  const entrega = new EntregaService(rede.oficial as any, rede.qr as any);
  const desfecho = new DesfechoService(db, compras);
  const diferencas = new DiferencasService(db, auditoria, pin, (mais.fotos ?? new FotosDeMentira()) as any, mais.contas);
  const envios = new EnviosService(db, pedidos, entrega, desfecho, pin, auditoria, diferencas);
  const cadastro = new FornecedorService(db);
  return {
    auditoria, compras, conta, pin, pedidos, entrega, desfecho, diferencas, envios, cadastro,
    fornecedores: new FornecedoresDasComprasService(db, auditoria, pin, diferencas, envios, cadastro, mais.regras ?? new VencimentoRegrasService(db), mais.recebe),
    ajustes: new ComprasAjustesService(db, auditoria, pin),
    rotina: new EnviosRotina(db, desfecho),
    modelo: new ModeloDoPedidoService(db, rede.oficial as any, auditoria),
    cotacoes: new CotacoesService(db, conta, new LeituraDaPropostaService(ia as any), auditoria),
  };
}
export type Servicos = ReturnType<typeof montarOsServicos>;

/** O corpo do "Mandar", como a tela o monta do diálogo que a pessoa viu. */
export function comoATelaManda(previa: PreviaDoEnvio, mais: { enviar?: string; pin?: string; tentativa?: string; texto?: (m: MensagemNaTela) => string } = {}) {
  return {
    enviar: mais.enviar ?? previa.frase,
    itens: previa.mensagens.map((m) => ({ id: m.rascunhoId, versao: m.versao, canal: m.canal, para: m.para, texto: mais.texto?.(m) ?? m.texto })),
    tentativa: mais.tentativa ?? randomUUID(),
    ...(mais.pin ? { pin: mais.pin } : {}),
  };
}
