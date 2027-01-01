import { Injectable } from '@nestjs/common';
import { IfoodService, type IntegIfood } from '../integracoes/ifood/ifood.service';
import {
  caminhoDaCotacao, caminhoDoCancelar, caminhoDoPedido, caminhoDosMotivos, corpoDoPedido, lerCotacao, lerMotivos, recusaDe, semOServico, type Cotacao, type Destino, type Recusa,
} from './corpo-do-ifood';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Não deu para saber: o iFood não respondeu, ou respondeu algo que o Regem não entende. */
export type NaoDeu = { ok: false; recusa: null; frase: string };
export type Recusou = { ok: false; recusa: Recusa; semServico: boolean; frase: string };

/** O que se sabe de um chamado. `duvida`: saiu daqui, e não se sabe se o iFood o tem. Dela nunca sai outro chamado. */
export type Chamou = { foi: 'sim'; externoId: string; rastreioUrl: string | null } | { foi: 'nao'; frase: string; semServico: boolean } | { foi: 'duvida' };

const NAO_RESPONDEU = 'O iFood não respondeu. Tente de novo daqui a pouco.';
const SEM_IFOOD: Recusou = {
  ok: false, semServico: true, recusa: { codigo: 'SEM_LIGACAO', da: 'loja', frase: 'Esta loja ainda não está ligada ao iFood no Regem.' }, frase: 'Esta loja ainda não está ligada ao iFood no Regem.',
};
const urlDoServico = (v: unknown): string | null => {
  const t = typeof v === 'string' ? v.trim() : '';
  return /^https:\/\/[^\s"<>]{4,400}$/.test(t) ? t : null;
};

/**
 * A CONVERSA COM O iFOOD SOB DEMANDA. O que mandar e o que a resposta quer dizer estão em `corpo-do-ifood.ts`; a chamada, com o acesso do
 * aplicativo, em `IfoodService.sobDemanda`. Aqui só se junta uma coisa com a outra. Nunca grava e nunca lança.
 */
@Injectable()
export class PortaDoIfoodService {
  constructor(private readonly ifood: IfoodService) {}

  ligacao(tenantId: string, lojaId: string): Promise<IntegIfood | null> {
    return this.ifood.integracaoDaLoja(tenantId, lojaId).then((i) => (i?.merchantId ? i : null));
  }

  async preco(tenantId: string, lojaId: string, destino: { lat: number; lng: number }): Promise<{ ok: true; cotacao: Cotacao } | Recusou | NaoDeu> {
    const ig = await this.ligacao(tenantId, lojaId);
    if (!ig) return SEM_IFOOD;
    const r = await this.ifood.sobDemanda(ig, caminhoDaCotacao(ig.merchantId, destino.lat, destino.lng), { method: 'GET' });
    if (!r.saiu || r.status == null || r.status >= 500) return { ok: false, recusa: null, frase: NAO_RESPONDEU };
    if (r.status >= 400) return recusou(r.status, r.corpo);
    const cotacao = lerCotacao(r.corpo);
    return cotacao ? { ok: true, cotacao } : { ok: false, recusa: null, frase: 'O iFood não informou o preço inteiro. Tente de novo.' };
  }

  /**
   * Chama. O `Idempotency-Key` é o id da corrida: o mesmo chamado repetido pela rede é um só do lado de lá. 408, 409, 425 e qualquer 5xx são dúvida: o
   * iFood pode ter recebido. A documentação não diz o que responde a uma chave repetida [confirmar].
   */
  async chamar(tenantId: string, lojaId: string, destino: Destino, x: { cotacaoId: string; corridaId: string }): Promise<Chamou> {
    const ig = await this.ligacao(tenantId, lojaId);
    if (!ig) return { foi: 'nao', frase: SEM_IFOOD.frase, semServico: true };
    const r = await this.ifood.sobDemanda(ig, caminhoDoPedido(ig.merchantId), {
      method: 'POST', headers: { 'Idempotency-Key': x.corridaId }, body: JSON.stringify(corpoDoPedido(destino, x)),
    });
    if (!r.saiu) return { foi: 'nao', frase: NAO_RESPONDEU, semServico: false };
    if (r.status == null || r.status >= 500 || [408, 409, 425].includes(r.status)) return { foi: 'duvida' };
    if (r.status >= 400) {
      const e = recusou(r.status, r.corpo);
      return { foi: 'nao', frase: e.frase, semServico: e.semServico };
    }
    const corpo = r.corpo as any;
    const externoId = typeof corpo?.id === 'string' && corpo.id.trim() ? corpo.id.trim().slice(0, 120) : null;
    return externoId ? { foi: 'sim', externoId, rastreioUrl: urlDoServico(corpo?.trackingUrl) } : { foi: 'duvida' };
  }

  /** Os motivos que o iFood aceita agora. `nao_pode`: a corrida não se cancela mais (204 na documentação). Nulo: não respondeu. */
  async motivos(tenantId: string, lojaId: string, externoId: string): Promise<{ id: number; descricao: string }[] | 'nao_pode' | null> {
    const ig = await this.ligacao(tenantId, lojaId);
    if (!ig) return null;
    const r = await this.ifood.sobDemanda(ig, caminhoDosMotivos(externoId), { method: 'GET' });
    if (!r.saiu || r.status == null) return null;
    if (r.status === 204) return 'nao_pode';
    if (r.status !== 200) return null;
    const m = lerMotivos(r.corpo);
    return m.length ? m : null;
  }

  /** `pediu`: o iFood recebeu o pedido de cancelar, e a resposta de verdade vem no evento. `duvida`: pode ter recebido. */
  async cancelar(tenantId: string, lojaId: string, externoId: string, motivo: { id: number; descricao: string }): Promise<{ foi: 'pediu' | 'duvida' } | { foi: 'nao'; frase: string }> {
    const ig = await this.ligacao(tenantId, lojaId);
    if (!ig) return { foi: 'nao', frase: SEM_IFOOD.frase };
    const r = await this.ifood.sobDemanda(ig, caminhoDoCancelar(externoId), { method: 'POST', body: JSON.stringify({ reason: motivo.descricao, cancellationCode: motivo.id }) });
    if (!r.saiu) return { foi: 'nao', frase: NAO_RESPONDEU };
    if (r.status == null || r.status >= 500 || r.status === 408) return { foi: 'duvida' };
    return r.status >= 400 ? { foi: 'nao', frase: 'O iFood não deixou cancelar esta corrida agora. Confira no Portal do Parceiro.' } : { foi: 'pediu' };
  }

  /** O pedido como o iFood o tem. `nao_sei`: não respondeu. */
  async detalhe(ig: IntegIfood, pedido: string): Promise<{ doSobDemanda: boolean; corridaId: string | null } | 'nao_sei'> {
    const p = await this.ifood.pedido(ig, pedido).catch(() => null);
    if (!p) return 'nao_sei';
    const item = Array.isArray(p.items) ? p.items[0] : null;
    const codigo = [item?.externalCode, item?.id].find((v) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v));
    return { doSobDemanda: String(p.salesChannel ?? '').toUpperCase() === 'POS', corridaId: codigo ? String(codigo).toLowerCase() : null };
  }
}

function recusou(status: number, corpo: unknown): Recusou {
  const recusa = recusaDe(status, corpo);
  return { ok: false, recusa, semServico: semOServico(recusa), frase: recusa.frase };
}
