import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import { responderOferta } from './resposta-da-oferta';
import type { RespostaDaOferta } from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TOQUE NO "POSSO" / "NÃO POSSO" PELO WHATSAPP (frente 3 da contratação, fase 6). A entrada da API oficial
// (`whatsapp-cloud.service.ts`, `respostaATrabalhador`: o `button.payload` do modelo ou o `button_reply.id` da mensagem com
// botões) e a da conexão por QR Code (`evolution-entrada.service.ts`) chamam daqui, logo depois da portaria e ANTES da pausa:
// vale com o robô desligado. Só o toque com o prefixo do Regem (`of:<id do aviso>:p|n`) e vindo do telefone da PRÓPRIA pessoa
// do aviso (V79: o id sozinho não prova nada); o resto segue o caminho de sempre. A fase 7 acrescenta o `cv:` da convocação.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const TOQUE_DA_OFERTA = /^of:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([pn])$/i;

/** O toque do aviso do turno oferecido, ou nulo (outro botão, texto, prefixo de outro módulo). */
export function lerToqueDaOferta(toque: unknown): { avisoId: string; resposta: RespostaDaOferta } | null {
  if (typeof toque !== 'string') return null;
  const m = TOQUE_DA_OFERTA.exec(toque.trim());
  if (!m) return null;
  return { avisoId: m[1].toLowerCase(), resposta: m[2].toLowerCase() === 'p' ? 'posso' : 'nao_posso' };
}

/** O toque que pode ser de uma oferta (só o prefixo): os outros nem consultam o banco. */
export function pareceToqueDaOferta(toque: unknown): boolean {
  return typeof toque === 'string' && toque.trim().startsWith('of:');
}

/**
 * Trata o toque: `tratou` = a resposta era de uma oferta desta pessoa (gravada, já respondida ou encerrada) e `responder` é a
 * frase que volta. `tratou: false` = não era (segue o caminho de sempre). Lança só na falha do banco (quem chama segura).
 */
export async function respostaDoTrabalhador(
  db: any,
  p: { tenantId: string; telefone: string; toque: unknown },
): Promise<{ tratou: boolean; responder?: string }> {
  if (ehServidorLocal()) return { tratou: false }; // a oferta e os avisos são só da nuvem
  const lido = lerToqueDaOferta(p.toque);
  const chave = chaveTelefone(p.telefone);
  if (!lido || !chave) return { tratou: false };
  const [dono] = linhas(
    await db.execute(sql`
      select av.colaborador_id::text as colaborador_id
        from turno_oferecido_aviso av
        join colaborador c on c.id = av.colaborador_id and c.tenant_id = av.tenant_id
       where av.id = ${lido.avisoId}::uuid and av.tenant_id = ${p.tenantId}::uuid
         and ${sqlChaveTelefone(sql`c.telefone`)} = ${chave}`),
  );
  if (!dono) return { tratou: false };
  const r = await responderOferta(db, {
    tenantId: p.tenantId,
    colaboradorId: String(dono.colaborador_id),
    avisoId: lido.avisoId,
    resposta: lido.resposta,
    origem: 'whatsapp',
  });
  if (r.estado === 'nao_achou' || !r.frase) return { tratou: false };
  return { tratou: true, responder: r.frase };
}
