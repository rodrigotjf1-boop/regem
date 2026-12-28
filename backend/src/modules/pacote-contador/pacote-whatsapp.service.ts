import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { telefoneParaOCliente } from '../../common/entregador-para-o-cliente';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { linkDoWhatsapp, telefoneParaWhatsapp } from '../compras/pedido-texto';
import { canalDoTrabalhador, conversaNaJanela, type CanalDaLoja } from '../convocacao/canal-do-trabalhador';
import { linhas } from '../governo/governo.comum';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';

// O WHATSAPP DA LOJA, para o código do escritório. Por onde ele sai é a mesma regra das mensagens à equipe (`canal-do-trabalhador.ts`): pela conexão por
// QR Code, a qualquer hora; pela API oficial, só na conversa das últimas 24 horas, que é o que a Meta deixa sem um modelo aprovado.
//
//  • Fora das 24 horas a saída é da pessoa do escritório: um "oi" ao WhatsApp da loja abre a conversa. A página dá o link com a mensagem pronta.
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
/** O que o escritório lê, na página, no mesmo caso: ele não abre as telas da loja, e o que resolve está na mão dele ou é um pedido a ela. */
export const NAO_CHEGOU: Readonly<Record<PorQueNao, string>> = {
  sem_whatsapp: 'O código não saiu: a loja está sem WhatsApp no Regem. Avise a loja.',
  fora_da_janela: 'O código ainda não saiu: o WhatsApp da loja só escreve a quem falou com ela nas últimas 24 horas. Mande um "oi" para ela e peça o código de novo.',
  numero: 'O código não chegou a este número. Peça à loja para conferir o seu WhatsApp.',
  nao_respondeu: 'Não deu para saber se o código saiu. Se ele não chegou, peça de novo.',
  recusado: 'O WhatsApp da loja não deixou o código sair. Espere um pouco e peça de novo.',
};

/** O "oi" que abre a conversa das 24 horas: a mensagem pronta, e o número para quem está no computador. */
export type Oi = { link: string; numero: string };
const TEXTO_DO_OI = 'Oi! Preciso do código para abrir o pacote do contador.';
/** Em que pé está o código na página do escritório. `frase` nula: ele saiu. */
export type CodigoNaPagina = { saiu: boolean; frase: string | null; oi: Oi | null };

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

  /** O link do "oi". Nulo: a loja está sem WhatsApp, ou o Regem não tem o número dela guardado. */
  async oi(tenantId: string): Promise<Oi | null> {
    const [c] = linhas(await this.db.execute(sql`
      select case when provedor = 'cloud' then wa_cloud_phone_id else evolution_instancia end as ligado,
             case when provedor = 'cloud' then wa_cloud_numero else evolution_numero end as numero
        from cardapio_config where tenant_id = ${tenantId}::uuid and unidade_id is null limit 1`));
    const numero = c?.ligado ? telefoneParaWhatsapp(c.numero) : null;
    return numero ? { link: linkDoWhatsapp(numero, TEXTO_DO_OI), numero: telefoneParaOCliente(numero) ?? numero } : null;
  }

  /** O código, como a página o mostra. `porque` nulo: ele está saindo agora. */
  async naPagina(tenantId: string, saiu: boolean, porque: string | null): Promise<CodigoNaPagina> {
    if (saiu) return { saiu, frase: null, oi: null };
    if (!porque) return { saiu, frase: 'O código está saindo. Espere um pouco.', oi: null };
    return { saiu, frase: NAO_CHEGOU[porque as PorQueNao] ?? NAO_CHEGOU.recusado, oi: porque === 'fora_da_janela' ? await this.oi(tenantId) : null };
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
