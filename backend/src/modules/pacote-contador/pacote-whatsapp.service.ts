import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { canalDoTrabalhador, conversaNaJanela, type CanalDaLoja } from '../convocacao/canal-do-trabalhador';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';

// O WHATSAPP DA LOJA, para o código do escritório. Por onde ele sai é a mesma regra das mensagens à equipe (`canal-do-trabalhador.ts`): pela conexão por
// QR Code, a qualquer hora; pela API oficial, só na conversa das últimas 24 horas, que é o que a Meta deixa sem um modelo aprovado.
//
//  • "Não sei se foi" não vira "foi" nem "não foi": quem chama não manda de novo sozinho (V142).
//  • O log diz por que não saiu, sem o número e sem o código.

export type PorQueNao = 'sem_whatsapp' | 'fora_da_janela' | 'numero' | 'nao_respondeu' | 'recusado';
export type Desfecho = { situacao: 'mandado' } | { situacao: 'recusado' | 'nao_sei'; porque: PorQueNao };

/** O que a pessoa lê quando a mensagem não saiu. */
export const NAO_SAIU: Readonly<Record<PorQueNao, string>> = {
  sem_whatsapp: 'A loja não tem WhatsApp ligado no Regem. Ligue em Delivery › WhatsApp.',
  fora_da_janela: 'O WhatsApp oficial só deixa a loja escrever a quem falou com ela nas últimas 24 horas. Peça um "oi" no WhatsApp da loja e mande de novo.',
  numero: 'Este número não tem WhatsApp. Confira o número.',
  nao_respondeu: 'O WhatsApp da loja não respondeu, e o código pode ter saído. Confirme com a pessoa antes de mandar outro.',
  recusado: 'O WhatsApp da loja não deixou sair. O Regem tenta de novo sozinho.',
};

const PRAZO_MS = 25_000;
class PassouDoPrazo extends Error {}

/** O relógio por fora: a resposta que não vem não segura quem pediu. */
async function comPrazo<T>(envio: Promise<T>, ms: number): Promise<T> {
  let relogio: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([envio, new Promise<never>((_, nao) => { relogio = setTimeout(() => nao(new PassouDoPrazo('prazo')), ms); })]);
  } finally {
    clearTimeout(relogio);
  }
}

/** A falha que diz se a mensagem pode ter saído. */
export function porQueNaoSaiu(e: unknown): Desfecho {
  const motivo = e instanceof Error ? e.message : String(e);
  if (e instanceof NotFoundException) return { situacao: 'recusado', porque: 'sem_whatsapp' };
  if (/número inválido|"exists"\s*:\s*false/i.test(motivo)) return { situacao: 'recusado', porque: 'numero' };
  if (e instanceof PassouDoPrazo || /\((sem resposta|408|499|502|503|504)\)/.test(motivo)) return { situacao: 'nao_sei', porque: 'nao_respondeu' };
  return { situacao: 'recusado', porque: 'recusado' };
}

@Injectable()
export class PacoteWhatsappService {
  private readonly log = new Logger('PacoteDoContador');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly porQr: WhatsappService,
    private readonly oficial: WhatsappCloudService,
  ) {}

  /** Por onde o WhatsApp desta empresa sai, para a tela dizer antes de a pessoa escolher quem recebe. */
  async canal(tenantId: string): Promise<CanalDaLoja['tipo']> {
    return (await canalDoTrabalhador(this.db, tenantId, '')).tipo;
  }

  /** `numero`: com o 55. Nunca lança. */
  async mandar(tenantId: string, numero: string, texto: string): Promise<Desfecho> {
    try {
      const canal = await this.canal(tenantId);
      if (canal === 'sem_whatsapp') return { situacao: 'recusado', porque: 'sem_whatsapp' };
      if (canal === 'qr') {
        await comPrazo(this.porQr.enviar(tenantId, numero, texto), PRAZO_MS);
        return { situacao: 'mandado' };
      }
      const conversa = await conversaNaJanela(this.db, tenantId, numero);
      if (!conversa) return { situacao: 'recusado', porque: 'fora_da_janela' };
      await comPrazo(this.oficial.enviarTexto(tenantId, conversa, texto), PRAZO_MS);
      return { situacao: 'mandado' };
    } catch (e) {
      const d = porQueNaoSaiu(e);
      const motivo = e instanceof Error ? e.message : String(e);
      this.log.warn(`WhatsApp do pacote do contador não saiu (empresa ${tenantId}): ${motivo.replace(/\d{5,}/g, '(número)').slice(0, 200)}`);
      return d;
    }
  }
}
