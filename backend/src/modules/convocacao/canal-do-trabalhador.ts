import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { chaveTelefone } from '../../common/telefone-chave';
import { sqlConversaNaJanela } from '../whatsapp/janela-da-conversa';
import { estadoDaPausa } from '../whatsapp/robo-pausa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// POR ONDE A MENSAGEM AO TRABALHADOR SAI (frente 3 da contratação: o aviso do turno oferecido, a convocação, o fim do prazo e
// o desmarcar). As três leituras que decidem o caminho, as mesmas para todos (V74): o número principal da loja (a configuração
// sem loja, como a frente 2) com a situação do modelo da Meta; a equipe na conversa com a pessoa (o robô calado — a mensagem
// não sai pelo WhatsApp da loja); e a conversa aberta nas últimas 24 horas (a janela da Meta: dentro dela, mensagem com
// botões, sem modelo).

const log = new Logger('CanalDoTrabalhador');
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/** Por onde a mensagem sai nesta loja. */
export interface CanalDaLoja {
  tipo: 'cloud' | 'qr' | 'sem_whatsapp';
  /** A situação do modelo pedido (`aprovado`, `pendente`, `rascunho`…) ou nula (não existe). */
  modelo: string | null;
}

/** O número principal da loja (API oficial, QR Code ou nenhum) e a situação do modelo `modelo` da Meta. */
export async function canalDoTrabalhador(conn: any, tenantId: string, modelo: string): Promise<CanalDaLoja> {
  const [cfg] = linhas(
    await conn.execute(sql`
      select c.provedor, coalesce(c.wa_cloud_phone_id, '') as phone_id, coalesce(c.evolution_instancia, '') as instancia,
             (select w.status from whatsapp_template w
               where w.tenant_id = c.tenant_id and w.nome = ${modelo} and w.idioma = 'pt_BR') as modelo
        from cardapio_config c
       where c.tenant_id = ${tenantId}::uuid and c.unidade_id is null
       limit 1`),
  );
  if (!cfg) return { tipo: 'sem_whatsapp', modelo: null };
  const situacao = cfg.modelo ? String(cfg.modelo) : null;
  if (cfg.provedor === 'cloud') return { tipo: cfg.phone_id ? 'cloud' : 'sem_whatsapp', modelo: situacao };
  return { tipo: cfg.instancia ? 'qr' : 'sem_whatsapp', modelo: situacao };
}

/** A equipe está na conversa com a pessoa (o robô calado): a mensagem não sai pelo WhatsApp da loja. Lido sem lançar. */
export async function equipeNaConversa(db: any, tenantId: string, tel: string): Promise<boolean> {
  try {
    return (await estadoDaPausa(db, tenantId, `55${tel}`)).pausado;
  } catch (e: any) {
    log.warn(`a pausa da conversa não foi lida (segue sem ela): ${e?.code ?? e?.message ?? e}`);
    return false;
  }
}

/** O número como está na conversa aberta nas últimas 24 h (a janela da Meta), ou nulo. */
export async function conversaNaJanela(db: any, tenantId: string, tel: string): Promise<string | null> {
  const chave = chaveTelefone(tel);
  if (!chave) return null;
  const [j] = linhas(
    await db.execute(sql`
      select conversa.para from (select ${tenantId}::uuid as tenant_id, ${chave}::text as chave) b
      join ${sqlConversaNaJanela(sql`b.tenant_id`, sql`b.chave`)} conversa on true`),
  );
  return j?.para ? String(j.para) : null;
}
