import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../db/drizzle.module';
import { comprasProntasLigada } from './compras-prontas';
import { chaveTelefone, formasDaChaveTelefone } from './telefone-chave';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O FORNECEDOR NO WHATSAPP DA LOJA (F2 de Compras e fornecedores, CF-2 e CF-9; mig 623, só nuvem). O pedido e a cotação saem pelo mesmo
// número que atende o cliente, e a resposta volta por ele. Aqui ficam as três coisas que o WhatsApp precisa saber, sem importar o módulo
// das compras (ERR-321):
//  • a mensagem do fornecedor que ainda deve resposta fica guardada no envio, só como dado, e o atendente não responde a ela;
//  • a mensagem que a Meta aceitou e depois avisou que não entregou vira "não chegou" (ERR-1769);
//  • o mesmo, quando o aviso da Meta chegou antes de o envio saber o número da mensagem.
// Com a chave desligada, nada disto consulta o banco. Nenhuma lança: na dúvida, a mensagem segue o caminho de sempre.

type Banco = Pick<DrizzleDB, 'execute'>;

const log = new Logger('RespostaDoFornecedor');
const linhasDe = (r: any): any[] => r?.rows ?? r ?? [];

/** Por quantos dias depois do envio a mensagem do fornecedor ainda é resposta a ele. */
export const DIAS_DA_RESPOSTA = 7;
/** Depois da primeira resposta, quanto tempo a conversa ainda é sobre o mesmo envio. */
export const HORAS_DA_CONVERSA = 24;
/** Até onde se guarda o que ele escreveu. O resto está na conversa, em Delivery › WhatsApp. */
const MAXIMO_DE_LETRAS = 2000;
const MAXIMO_DE_RESPOSTAS = 30;

/** A mensagem sem texto, do jeito que a tela a mostra. */
const SEM_TEXTO: Record<string, string> = {
  image: '[foto]', audio: '[áudio]', video: '[vídeo]', document: '[documento]', sticker: '[figurinha]', location: '[localização]', contacts: '[contato]',
};

export type MensagemRecebida = { tenantId: string; telefone: string; texto: string; tipo?: string | null; id?: string | null; respondeA?: string | null };

function anotarFalha(oQue: string, erro: any): void {
  const codigo = erro?.code ?? erro?.cause?.code;
  // O banco sem a 623: não há envio nenhum a procurar.
  if (codigo !== '42P01' && codigo !== '42703') log.warn(`${oQue}: ${String(codigo ?? 'falha ao falar com o banco')}`);
}

/**
 * O número também é de um cliente com pedido andando, ou com hora marcada? Aí quem responde é o atendente: o cliente que espera a comida
 * vem antes. Doze horas, como no resto do atendimento.
 */
async function temPedidoAberto(db: Banco, tenantId: string, chave: string): Promise<boolean> {
  const formas = sql`${`{${formasDaChaveTelefone(chave).join(',')}}`}::text[]`;
  const [r] = linhasDe(
    await db.execute(sql`
      select 1 from pedido_externo p
       where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null
         and (p.cliente_telefone = any(${formas}) or p.cliente_telefone2 = any(${formas}))
         and p.status not in ('concluido', 'entregue', 'cancelado')
         and (p.criado_em >= now() - interval '12 hours' or p.agendamento >= now() - interval '2 hours')
       limit 1`),
  );
  return !!r;
}

/**
 * A mensagem que chegou é de um fornecedor que o Regem escreveu nos últimos dias e que ainda deve resposta? Então ela fica guardada naquele
 * envio e o atendente se cala (`true`). Com mais de um envio, vale o que ele citou, senão o mais novo, e só ele: um "sem resposta" a mais
 * custa uma ligação; um "respondeu" no pedido errado custa a mercadoria.
 */
export async function portaoDoFornecedor(db: Banco, m: MensagemRecebida): Promise<boolean> {
  if (!comprasProntasLigada()) return false;
  const chave = chaveTelefone(m.telefone);
  if (!chave) return false;
  try {
    const citou = String(m.respondeA ?? '').trim() || null;
    const [envio] = linhasDe(
      await db.execute(sql`
        select e.id::text as id from compra_envio e
         where e.tenant_id = ${m.tenantId}::uuid and e.para_chave = ${chave} and e.situacao in ('mandando', 'mandado', 'nao_sei')
           and e.reservado_em >= now() - make_interval(days => ${DIAS_DA_RESPOSTA}::int)
           and (e.respondido_em is null or e.respondido_em >= now() - make_interval(hours => ${HORAS_DA_CONVERSA}::int)
                or e.provedor_id = ${citou}::text)
         order by coalesce(e.provedor_id = ${citou}::text, false) desc, e.reservado_em desc, e.id
         limit 1`),
    );
    if (!envio || (await temPedidoAberto(db, m.tenantId, chave))) return false;
    const texto = String(m.texto ?? '').trim().slice(0, MAXIMO_DE_LETRAS) || (SEM_TEXTO[String(m.tipo ?? '')] ?? '[mensagem sem texto]');
    const resposta = { id: String(m.id ?? '').trim() || null, em: new Date().toISOString(), texto, quem: null };
    const repetida = resposta.id ? sql`respostas @> ${JSON.stringify([{ id: resposta.id }])}::jsonb` : sql`false`;
    await db.execute(sql`
      update compra_envio
         set respondido_em = coalesce(respondido_em, now()),
             respostas = case when ${repetida} or jsonb_array_length(respostas) >= ${MAXIMO_DE_RESPOSTAS}::int then respostas
                              else respostas || ${JSON.stringify([resposta])}::jsonb end
       where id = ${envio.id}::uuid and tenant_id = ${m.tenantId}::uuid`);
    return true;
  } catch (erro) {
    anotarFalha('a resposta do fornecedor não foi guardada, e a mensagem seguiu para o atendente', erro);
    return false;
  }
}

/** O recado de situação da Meta. Só a falha interessa, e só a que chega depois do "aceita": a mensagem não foi entregue. */
export async function statusDoPedidoDeCompra(db: Banco, wamid: unknown, status: unknown): Promise<void> {
  if (status !== 'failed' || typeof wamid !== 'string' || !wamid.trim() || !comprasProntasLigada()) return;
  try {
    await db.execute(sql`
      update compra_envio set situacao = 'nao_entregue', terminou_em = now() where provedor_id = ${wamid.trim().slice(0, 300)} and situacao = 'mandado'`);
  } catch (erro) {
    anotarFalha('o aviso de não entregue da Meta não foi anotado no pedido', erro);
  }
}

/** O aviso da Meta que passou pela conversa antes de o envio saber o número da mensagem dele. */
export async function falhaQueChegouAntes(db: Banco, tenantId: string, envioId: string): Promise<void> {
  if (!comprasProntasLigada()) return;
  try {
    await db.execute(sql`
      update compra_envio e set situacao = 'nao_entregue', terminou_em = now()
       where e.id = ${envioId}::uuid and e.tenant_id = ${tenantId}::uuid and e.canal = 'whatsapp' and e.situacao = 'mandado'
         and exists (select 1 from whatsapp_mensagem m where m.tenant_id = e.tenant_id and m.wamid = e.provedor_id and m.status like 'failed%')`);
  } catch (erro) {
    anotarFalha('a falha que a Meta já tinha avisado não foi anotada no pedido', erro);
  }
}
