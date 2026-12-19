import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { responderConvocacao } from './resposta-da-convocacao';
import { responderOferta } from './resposta-da-oferta';
import type { RespostaDaConvocacao, RespostaDaOferta } from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TOQUE DO TRABALHADOR PELO WHATSAPP (frente 3 da contratação, fases 6 e 7). A entrada da API oficial
// (`whatsapp-cloud.service.ts`, `respostaATrabalhador`: o `button.payload` do modelo ou o `button_reply.id` da mensagem com
// botões) e a da conexão por QR Code (`evolution-entrada.service.ts`) chamam daqui, logo depois da portaria e ANTES da pausa:
// vale com o robô desligado. Só o toque com o prefixo do Regem — `of:<id do aviso>:p|n` (o "Posso" / "Não posso" do turno
// oferecido) e `cv:<id da convocação>:a|n` (o "Aceito" / "Não aceito" da convocação) — e vindo do telefone da PRÓPRIA pessoa,
// ainda na loja (V79: o id sozinho não prova nada; quem saiu não responde por esta porta, como não abre a página — V169); o
// resto segue o caminho de sempre.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const TOQUE_DA_OFERTA = new RegExp(`^of:(${UUID}):([pn])$`, 'i');
const TOQUE_DA_CONVOCACAO = new RegExp(`^cv:(${UUID}):([an])$`, 'i');

/** O toque do aviso do turno oferecido, ou nulo (outro botão, texto, prefixo de outro módulo). */
export function lerToqueDaOferta(toque: unknown): { avisoId: string; resposta: RespostaDaOferta } | null {
  if (typeof toque !== 'string') return null;
  const m = TOQUE_DA_OFERTA.exec(toque.trim());
  if (!m) return null;
  return { avisoId: m[1].toLowerCase(), resposta: m[2].toLowerCase() === 'p' ? 'posso' : 'nao_posso' };
}

/** O toque da convocação ("Aceito" = `a`, "Não aceito" = `n`), ou nulo. */
export function lerToqueDaConvocacao(toque: unknown): { convocacaoId: string; resposta: RespostaDaConvocacao } | null {
  if (typeof toque !== 'string') return null;
  const m = TOQUE_DA_CONVOCACAO.exec(toque.trim());
  if (!m) return null;
  return { convocacaoId: m[1].toLowerCase(), resposta: m[2].toLowerCase() === 'a' ? 'aceito' : 'nao_aceito' };
}

/** O toque que pode ser de uma oferta (só o prefixo): os outros nem consultam o banco. */
export function pareceToqueDaOferta(toque: unknown): boolean {
  return typeof toque === 'string' && toque.trim().startsWith('of:');
}

/** O toque que pode ser do trabalhador — a oferta ou a convocação (só o prefixo). */
export function pareceToqueDoTrabalhador(toque: unknown): boolean {
  if (typeof toque !== 'string') return false;
  const t = toque.trim();
  return t.startsWith('of:') || t.startsWith('cv:');
}

/**
 * Trata o toque: `tratou` = a resposta era de uma oferta ou de uma convocação desta pessoa (gravada, já respondida, encerrada)
 * e `responder` é a frase que volta. `tratou: false` = não era (segue o caminho de sempre). Lança só na falha do banco (quem
 * chama segura). `auditoria`: a resposta à convocação vai à trilha (a da oferta, não).
 */
export async function respostaDoTrabalhador(
  db: any,
  p: { tenantId: string; telefone: string; toque: unknown; auditoria?: Pick<AuditoriaService, 'registrarNaTransacao'> | null },
): Promise<{ tratou: boolean; responder?: string }> {
  if (ehServidorLocal()) return { tratou: false }; // a oferta, a convocação e os avisos são só da nuvem
  const chave = chaveTelefone(p.telefone);
  if (!chave) return { tratou: false };

  const convocacao = lerToqueDaConvocacao(p.toque);
  if (convocacao) {
    const [dono] = linhas(
      await db.execute(sql`
        select cv.colaborador_id::text as colaborador_id
          from convocacao cv
          join colaborador c on c.id = cv.colaborador_id and c.tenant_id = cv.tenant_id and c.deleted_at is null
         where cv.id = ${convocacao.convocacaoId}::uuid and cv.tenant_id = ${p.tenantId}::uuid
           and ${sqlChaveTelefone(sql`c.telefone`)} = ${chave}`),
    );
    if (!dono) return { tratou: false };
    const r = await responderConvocacao(db, {
      tenantId: p.tenantId,
      colaboradorId: String(dono.colaborador_id),
      convocacaoId: convocacao.convocacaoId,
      resposta: convocacao.resposta,
      origem: 'whatsapp',
      auditoria: p.auditoria ?? null,
    });
    if (r.estado === 'nao_achou' || !r.frase) return { tratou: false };
    return { tratou: true, responder: r.frase };
  }

  const lido = lerToqueDaOferta(p.toque);
  if (!lido) return { tratou: false };
  const [dono] = linhas(
    await db.execute(sql`
      select av.colaborador_id::text as colaborador_id
        from turno_oferecido_aviso av
        join colaborador c on c.id = av.colaborador_id and c.tenant_id = av.tenant_id and c.deleted_at is null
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
