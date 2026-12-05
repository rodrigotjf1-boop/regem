import { sql } from 'drizzle-orm';
import { CHAVE_SAUDE_DO_PAINEL, saudeDoLojista } from '../licenca/saude-do-servidor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-60 (auditoria do edge, R1 do prompt único, 04/12/2026): no servidor da loja, o cartão "Saúde do servidor" consultava
// `minha-loja/servidor` — rota só da nuvem (`@CloudOnly`): 404 local, "não deu para ver a saúde", disco e cópia invisíveis no
// painel da loja com as medidas ali no próprio servidor. Agora a API LOCAL devolve a última medição que o sync-daemon guarda no
// `sync_state` (a mesma que ele manda na batida), pela MESMA regra da nuvem (`saudeDoLojista`), com a data da medição — sem
// depender da internet. O endereço na rede e os PCs conectados a API local anota ela mesma (`rede_info`, `presenca`).

/** Uma chave do `sync_state` em JSON. Tabela ausente (42P01) = não há; qualquer outra falha sobe ("não li" ≠ "vazio", V37). */
async function lerJson(exec: any, chave: string): Promise<any> {
  let valor: unknown = null;
  try {
    const r: any = await exec.execute(sql`select valor from sync_state where chave = ${chave} limit 1`);
    valor = (r.rows ?? r)[0]?.valor ?? null;
  } catch (e: any) {
    if (e?.code === '42P01' || e?.cause?.code === '42P01') return null;
    throw e;
  }
  if (typeof valor !== 'string' || !valor) return null;
  try {
    return JSON.parse(valor);
  } catch {
    return null; // valor estragado = sem medição (a tela diz "sem notícia")
  }
}

/** A saúde do servidor para o painel do PRÓPRIO servidor da loja (`GET edge/saude`). */
export async function saudeDoServidorLocal(exec: any, fuso: string, agoraMs: number = Date.now()) {
  const medida = await lerJson(exec, CHAVE_SAUDE_DO_PAINEL);
  const rede = await lerJson(exec, 'rede_info');
  const presenca = await lerJson(exec, 'presenca');
  const m = medida && typeof medida === 'object' ? medida : {};
  return {
    instalado: true,
    // Quem responde é o próprio servidor: está de pé. A medição pode estar velha (o sync parado) — `medicao` diz.
    online: true,
    fonte: 'servidor_local' as const,
    versao: process.env.APP_VERSION ?? null,
    fuso,
    ...saudeDoLojista({ ...m, rede, presenca }, m.discoLivreMb ?? null, { medidoEm: m.medidoEm ?? null, agoraMs }),
  };
}
