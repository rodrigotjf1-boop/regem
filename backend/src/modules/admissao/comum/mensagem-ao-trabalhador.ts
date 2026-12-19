import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { chaveTelefone, sqlChaveTelefone, telefoneCadastro } from '../../../common/telefone-chave';
import { estadoDaPausa } from '../../whatsapp/robo-pausa';
import { sqlConversaNaJanela } from '../../whatsapp/janela-da-conversa';
import type { WhatsappCloudService } from '../../whatsapp/whatsapp-cloud.service';
import type { WhatsappService } from '../../whatsapp/whatsapp.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MENSAGEM AO TRABALHADOR pelo WhatsApp do atendimento da loja (frente 2 da contratação; o molde é o retorno da decisão,
// `vagas/decisao/decisao.service.ts` `enviarRetorno`/`canalNaJanela`). Serve ao link seguro da admissão, ao link de assinatura
// do contrato e, na frente 3, à convocação. Sai SEM modelo da Meta, então só dentro da janela:
//   API oficial — a conversa aberta nas últimas 24 h (`sqlConversaNaJanela`);
//   conexão por QR Code (Evolution) — a pessoa falou com a loja na pré-entrevista nas últimas 24 h (a conversa da Evolution
//   não fica guardada no Regem; mensagem fria por QR Code arrisca o número da loja).
// Fora da janela, com a equipe na conversa (o robô calado) ou sem telefone: NÃO envia, e devolve o link `wa.me` com o texto
// pronto para quem está na tela mandar do próprio WhatsApp. Nunca lança (V3): a falha vira `falhou`, com log.
//
// Quem chama: (1) reserva a vez numa gravação condicional ANTES (ex.: `link_envio` nulo → 'enviando'), para o duplo toque não
// mandar duas vezes (V141/V151); (2) chama FORA da transação (rede nunca entre `begin` e `commit` — V167); (3) grava o
// resultado depois. O texto nunca leva CPF, documento nem chave Pix.

export type ResultadoDoEnvio = 'enviado' | 'fora_da_janela' | 'equipe_na_conversa' | 'sem_telefone' | 'falhou';

/** Uma mensagem da sequência; com `link`, sai com o botão de link na API oficial e com o endereço no fim do texto no QR Code. */
export interface ParteDaMensagem {
  texto: string;
  link?: { url: string; rotulo: string };
}

export interface DepsDoEnvio {
  db: any;
  cloud: Pick<WhatsappCloudService, 'enviarTexto' | 'enviarLink'>;
  whatsapp: Pick<WhatsappService, 'enviar'>;
  log?: Logger;
}

/** O texto de uma parte como vai no QR Code e no `wa.me`: o endereço na linha de baixo. */
export function textoComLink(p: ParteDaMensagem): string {
  return p.link ? `${p.texto}\n${p.link.url}` : p.texto;
}

/** O link `wa.me` com a sequência inteira num texto só (as partes separadas por uma linha em branco). Sem número: nulo. */
export function linkWaMe(telefone: string | null | undefined, partes: ParteDaMensagem[]): string | null {
  const tel = telefoneCadastro(telefone);
  if (tel.length < 10) return null;
  const corpo = partes.map(textoComLink).join('\n\n');
  return `https://wa.me/55${tel}?text=${encodeURIComponent(corpo)}`;
}

/**
 * Por onde a mensagem pode sair agora, sem modelo da Meta (a mesma regra do retorno da decisão). Nulo = fora da janela ou
 * a loja sem WhatsApp configurado.
 */
export async function canalDoTrabalhador(
  db: any,
  tenantId: string,
  tel: string,
): Promise<{ tipo: 'cloud' | 'evolution'; para: string } | null> {
  const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
  const [cfg] = linhas(
    await db.execute(sql`
    select provedor, coalesce(wa_cloud_phone_id, '') as phone_id
      from cardapio_config where tenant_id = ${tenantId} and unidade_id is null limit 1`),
  );
  if (!cfg) return null;
  const chave = chaveTelefone(tel);
  if (!chave) return null;
  if (cfg.provedor === 'cloud') {
    if (!cfg.phone_id) return null;
    const [j] = linhas(
      await db.execute(sql`
      select conversa.para from (select ${tenantId}::uuid as tenant_id, ${chave}::text as chave) b
      join ${sqlConversaNaJanela(sql`b.tenant_id`, sql`b.chave`)} conversa on true`),
    );
    return j?.para ? { tipo: 'cloud', para: String(j.para) } : null;
  }
  const [p] = linhas(
    await db.execute(sql`
    select 1 as ok from pre_entrevista p
     where p.tenant_id = ${tenantId} and ${sqlChaveTelefone(sql`p.telefone`)} = ${chave}
       and p.atividade_em > now() - interval '24 hours'
     limit 1`),
  );
  return p ? { tipo: 'evolution', para: `55${tel}` } : null;
}

/**
 * Manda a sequência ao trabalhador. Devolve o resultado e, quando não saiu pelo WhatsApp da loja, o `wa.me` com o texto pronto.
 * Se a 1ª parte saiu e uma seguinte falhou, o resultado é `falhou` (a tela oferece mandar de novo; a pessoa pode ter recebido
 * parte — o texto de cada parte se entende sozinho).
 */
export async function mandarAoTrabalhador(
  deps: DepsDoEnvio,
  tenantId: string,
  telefone: string | null | undefined,
  partes: ParteDaMensagem[],
): Promise<{ resultado: ResultadoDoEnvio; waMe: string | null }> {
  const log = deps.log ?? new Logger('MensagemAoTrabalhador');
  const tel = telefoneCadastro(telefone);
  const waMe = linkWaMe(tel, partes);
  if (tel.length < 10) return { resultado: 'sem_telefone', waMe: null };
  try {
    let pausado = false;
    try {
      pausado = (await estadoDaPausa(deps.db, tenantId, `55${tel}`)).pausado;
    } catch (e: any) {
      log.warn(`Mensagem ao trabalhador: não deu para ler a pausa do robô (${e?.code ?? e?.message ?? e}); segue sem ela.`);
    }
    if (pausado) return { resultado: 'equipe_na_conversa', waMe };
    const canal = await canalDoTrabalhador(deps.db, tenantId, tel);
    if (!canal) return { resultado: 'fora_da_janela', waMe };
    for (const p of partes) {
      if (canal.tipo === 'cloud') {
        if (p.link) await deps.cloud.enviarLink(tenantId, canal.para, p.texto, p.link.url, p.link.rotulo);
        else await deps.cloud.enviarTexto(tenantId, canal.para, p.texto);
      } else {
        await deps.whatsapp.enviar(tenantId, canal.para, textoComLink(p));
      }
    }
    return { resultado: 'enviado', waMe: null };
  } catch (e: any) {
    log.warn(`Mensagem ao trabalhador falhou no envio: ${String(e?.message ?? e).slice(0, 200)}`);
    return { resultado: 'falhou', waMe };
  }
}
