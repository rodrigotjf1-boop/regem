import { createHash } from 'node:crypto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Qual release do servidor local oferecer a UMA loja (distribuição ESCALONADA — ERR-051).
//
// Antes o update-check entregava o último publicado a todas as lojas ao mesmo tempo. Agora,
// como o Chrome (1–5% → 100%) e o electron-builder (stagingPercentage):
//   • recolhido → nunca é oferecido;  pausado → ninguém novo recebe;
//   • lojas_piloto recebem antes (independe do percentual);
//   • percentual: a loja entra se o sorteio ESTÁVEL dela (hash empresa+versão) < percentual —
//     subir de 10% para 30% mantém os 10% que já receberam (o sorteio não muda);
//   • quem não se identifica (servidor na 1.29.x, sem token) só vê release em 100%.
// Entre os elegíveis vence a MAIOR versão (não o último publicado): republicar uma versão
// antiga não rebaixa ninguém, e o anti-downgrade do atualizar.ps1 segue valendo.

export type ReleaseLinha = {
  versao: string;
  url: string;
  sha256: string;
  assinatura: string | null;
  assinatura_v2?: string | null;
  expira_em?: string | Date | null;
  notas: string | null;
  percentual?: number | null;
  lojas_piloto?: string[] | null;
  pausado?: boolean | null;
  recolhido?: boolean | null;
  publicado_em?: string | Date | null;
};

export function compararVersao(a: string, b: string): number {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

// Servidor abaixo desta versão NÃO se atualiza por pacote (.zip). Quem aplica o pacote é o
// atualizar.ps1 JÁ INSTALADO na loja, e o da 1.29.x para a API antes do app, que depende dela:
// o Windows recusa, o nssm escreve no stderr e o script aborta em "Parando serviços" sem trocar
// nada (#457, ERR-110). A tela ficava parada em 45% e cada clique deixava uma pasta de backup.
// Essas lojas sobem pelo instalador (.exe), que na mesma máquina mantém certificado e
// configuração. A 1.30.0 é a primeira com o script novo (monta ao lado e troca o conjunto).
export const VERSAO_MINIMA_PACOTE = '1.30.0';

export function aceitaPacote(versao: string | null | undefined): boolean {
  return !!versao && compararVersao(versao, VERSAO_MINIMA_PACOTE) >= 0;
}

// 0..99, estável para o par empresa+versão.
export function sorteioDaLoja(tenantId: string, versao: string): number {
  const h = createHash('sha256').update(`${tenantId}|${versao}`).digest();
  return h.readUInt32BE(0) % 100;
}

export function elegivel(rel: ReleaseLinha, tenantId: string | null): boolean {
  if (rel.recolhido || rel.pausado) return false;
  const pct = rel.percentual ?? 100;
  if (pct >= 100) return true;
  if (!tenantId) return false;
  if ((rel.lojas_piloto ?? []).includes(tenantId)) return true;
  return sorteioDaLoja(tenantId, rel.versao) < pct;
}

/**
 * EDGE-R1-106 (auditoria do Edge, PDF 345cb252): a assinatura v2 (com validade) já VENCIDA — o `verify-update.mjs` do servidor da
 * loja devolve 3 e o `atualizar.ps1` recusa o pacote. A MESMA conta do verificador: só com a v2 e a validade (é o que o script
 * confere quando as duas vêm); validade ilegível ou já passada = vencida. Sem a v2, nada a vencer (o script segue pela v1).
 */
export function assinaturaVencida(rel: ReleaseLinha, agoraMs: number = Date.now()): boolean {
  if (!rel.assinatura_v2 || !rel.expira_em) return false;
  const t = new Date(rel.expira_em as any).getTime();
  return !Number.isFinite(t) || t <= agoraMs;
}

function maisNovaQue(r: ReleaseLinha, melhor: ReleaseLinha): boolean {
  const c = compararVersao(r.versao, melhor.versao);
  return c > 0 || (c === 0 && new Date(r.publicado_em ?? 0).getTime() > new Date(melhor.publicado_em ?? 0).getTime());
}

/**
 * A versão que a loja recebe: entre as elegíveis (recolhimento, pausa, piloto e percentual) e com a assinatura ainda VÁLIDA, a mais
 * nova. EDGE-R1-106: antes a validade não entrava — com a 1.32.3 vencida há 1 h e a 1.32.2 válida por 24 h, a nuvem oferecia a
 * 1.32.3, o instalador a recusava (3, vencida) e a loja nunca recebia a 1.32.2, que instalaria.
 */
export function escolherRelease(rels: ReleaseLinha[], tenantId: string | null, agoraMs: number = Date.now()): ReleaseLinha | null {
  let melhor: ReleaseLinha | null = null;
  for (const r of rels) {
    if (!elegivel(r, tenantId) || assinaturaVencida(r, agoraMs)) continue;
    if (!melhor || maisNovaQue(r, melhor)) melhor = r;
  }
  return melhor;
}

/**
 * A publicação elegível MAIS NOVA que a escolhida (e que a versão da loja) que ficou de fora só porque a assinatura venceu — para a
 * mensagem específica ("a distribuição precisa assinar de novo"). null = nenhuma.
 */
export function releaseComAssinaturaVencida(
  rels: ReleaseLinha[],
  tenantId: string | null,
  versaoDaLoja: string,
  escolhida: ReleaseLinha | null,
  agoraMs: number = Date.now(),
): ReleaseLinha | null {
  let vencida: ReleaseLinha | null = null;
  for (const r of rels) {
    if (!elegivel(r, tenantId) || !assinaturaVencida(r, agoraMs)) continue;
    if (compararVersao(r.versao, versaoDaLoja) <= 0) continue;
    if (escolhida && compararVersao(r.versao, escolhida.versao) <= 0) continue;
    if (!vencida || maisNovaQue(r, vencida)) vencida = r;
  }
  return vencida;
}

// A versão que a loja está rodando foi RECOLHIDA? (a tela avisa o gestor)
export function versaoRecolhida(rels: ReleaseLinha[], versao: string | null | undefined): boolean {
  if (!versao) return false;
  return rels.some((r) => r.recolhido && compararVersao(r.versao, versao) === 0);
}
