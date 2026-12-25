import { BadRequestException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { equipamento } from '../db/schema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COZINHA EM ESTAÇÕES, entrega 2 (decisão do dono, 21/10/2026) — as regras do "lugar no fluxo" de um KDS, as MESMAS na
// gaveta "Configurar este KDS" (producao-pedido) e no cadastro do equipamento (Configurações › Equipamentos):
//  · "Quando ficar pronto, vai para" = `proximo_kds_id` (vazio = termina aqui);
//  · o KDS de despacho (`escopo = 'despacho'`) vê o pedido inteiro e é a última etapa — não manda para outro KDS.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** De que lado da tela dividida o cartão estava quando a cozinha tocou em "Pronto" (pares à esquerda, ímpares à direita). */
export type LadoDaTela = 'par' | 'impar';
export const ehLadoDaTela = (v: unknown): v is LadoDaTela => v === 'par' || v === 'impar';

/**
 * Uma passagem do cartão por uma estação (`producao_pedido.estacoes`, mig 334). `lado` (23/12/2026): só quando a tela do
 * "Pronto" estava dividida em pares e ímpares — cada metade é uma bancada, e quem filma uma delas (o Farol) precisa saber qual.
 */
export type PassagemKds = { kds: string; pronto: string; forcado?: boolean; lado?: LadoDaTela };

/** As passagens gravadas no cartão (coluna nula, de antes da mig 334 ou torta → nenhuma). */
export function lerEstacoes(valor: unknown): PassagemKds[] {
  return Array.isArray(valor) ? valor.filter((x: any) => x && typeof x.kds === 'string' && typeof x.pronto === 'string') : [];
}

/** Uma tela de KDS como a corrente precisa: para onde manda, se está ligada, o tipo e a loja (nula = da rede). */
export type TelaDaCorrente = { proximoKdsId: string | null; ativo: boolean; revogado: boolean; escopo: string | null; unidadeId?: string | null };

/**
 * O próximo KDS DE VERDADE da estação (auditoria do KDS, 11/11/2026): segue o "vai para" pulando o KDS desligado ou
 * revogado (Chapa → Montagem desligada → Despacho vai ao Despacho — antes a Chapa "terminava ali" e o pronto ia ao
 * canal), e nunca entrega a corrente à tela de ENTREGA (só senhas: lá o cartão não aceita toque — vale como "termina
 * aqui"). Um círculo antigo no cadastro não trava: cada KDS é visitado uma vez. null = termina aqui.
 */
export function proximoEfetivo(telas: Map<string, TelaDaCorrente>, estacaoId: string, loja: string | null = null): string | null {
  const vistos = new Set<string>([estacaoId]);
  let atual: string | null = telas.get(estacaoId)?.proximoKdsId ?? null;
  while (atual && !vistos.has(atual)) {
    vistos.add(atual);
    const t = telas.get(atual);
    if (!t || t.escopo === 'entrega') return null;
    // O KDS de OUTRA loja nunca recebe o cartão desta (auditoria do KDS, rodada 2, KDS-R2-02): o KDS da rede que a filial A
    // mandou para um KDS só dela levava o cartão da filial B para lá. Vale como "termina aqui".
    if (loja && t.unidadeId && t.unidadeId !== loja) return null;
    if (t.ativo && !t.revogado) return atual;
    atual = t.proximoKdsId ?? null;
  }
  return null;
}

/** Algum KDS ligado manda para `kdsId` (pela corrente de verdade)? Esse KDS só vê o que já passou pelo anterior. */
export function recebeDeOutroKds(telas: Map<string, TelaDaCorrente>, kdsId: string, loja: string | null = null): boolean {
  for (const [id, t] of telas) {
    if (id === kdsId || !t.ativo || t.revogado) continue;
    if (loja && t.unidadeId && t.unidadeId !== loja) continue; // o KDS de outra loja não alimenta este nesta loja
    if (proximoEfetivo(telas, id, loja) === kdsId) return true;
  }
  return false;
}

/**
 * O "vai para" de cada KDS NA LOJA (auditoria do KDS, rodada 2, KDS-R2-02): o KDS da REDE (sem loja) é usado por várias
 * filiais, e cada uma pode mandá-lo para um destino só dela. Esse "vai para por loja" fica na rota da loja
 * (`kds_cor_config.rota` da linha da empresa, chave `vai:<loja>`); o KDS da loja e a loja sem ajuste seguem o cadastro.
 */
export function comVaiDaLoja<T extends { proximoKdsId: string | null; unidadeId?: string | null }>(
  id: string,
  t: T,
  vaiDaLoja: Record<string, string | null>,
): T {
  if (t.unidadeId) return t;
  return Object.prototype.hasOwnProperty.call(vaiDaLoja, id) ? { ...t, proximoKdsId: vaiDaLoja[id] ?? null } : t;
}

/**
 * Os KDS cujo caminho ("vai para", um atrás do outro) chega a `alvoId` — ele incluso. Para o despacho saber quais
 * cartões vêm para ele. Um círculo antigo no cadastro não trava: cada KDS é visitado uma vez.
 */
export function kdsQueChegamA(alvoId: string, proximoDe: Map<string, string | null>): Set<string> {
  const chegam = new Set<string>();
  for (const inicio of proximoDe.keys()) {
    const vistos = new Set<string>();
    let atual: string | null = inicio;
    while (atual && !vistos.has(atual)) {
      if (atual === alvoId) {
        chegam.add(inicio);
        break;
      }
      vistos.add(atual);
      atual = proximoDe.get(atual) ?? null;
    }
  }
  chegam.add(alvoId);
  return chegam;
}

/**
 * Confere o "vai para" de um KDS antes de gravar: é um KDS ligado desta empresa, da mesma loja (ou da rede), não é ele
 * mesmo e não fecha um círculo (Chapa → Montagem → Chapa deixaria o pedido rodando). Recusa com o motivo (400).
 */
export async function conferirProximoKds(
  db: any,
  tenantId: string,
  kds: { id: string; unidadeId: string | null },
  proximoId: string,
  // O "vai para" da loja dos KDS da rede (`vai:<loja>`), quando o ajuste é o de uma filial: o círculo se confere com ele.
  vaiDaLoja: Record<string, string | null> = {},
): Promise<void> {
  if (typeof proximoId !== 'string' || !UUID_RE.test(proximoId)) throw new BadRequestException('Escolha um KDS da lista.');
  if (proximoId === kds.id) throw new BadRequestException('Um KDS não pode mandar o pedido para ele mesmo.');
  const telas: any[] = await db
    .select({
      id: equipamento.id,
      nome: equipamento.nome,
      ativo: equipamento.ativo,
      unidadeId: equipamento.unidadeId,
      proximoKdsId: equipamento.proximoKdsId,
      revogadoEm: equipamento.revogadoEm,
      escopo: equipamento.escopo,
    })
    .from(equipamento)
    .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'kds')));
  const alvo = telas.find((t) => t.id === proximoId);
  if (!alvo || !alvo.ativo || alvo.revogadoEm) throw new BadRequestException('O KDS escolhido não existe ou está desligado.');
  // A tela de ENTREGA (só senhas, Preparando/Pronto) não recebe pedido em andamento: lá o cartão chegava "recebido", não
  // aceitava toque e o pedido ficava preso (auditoria do KDS, 11/11/2026, R3). Ela mostra sozinha o que ficou pronto.
  if (alvo.escopo === 'entrega')
    throw new BadRequestException(
      'O KDS de entrega (só senhas) mostra sozinho o que ficou pronto: escolha um KDS de cozinha ou o despacho, ou deixe "termina aqui".',
    );
  if (kds.unidadeId && alvo.unidadeId && alvo.unidadeId !== kds.unidadeId)
    throw new BadRequestException('O KDS escolhido é de outra loja.');
  // O CADASTRO do KDS da REDE numa empresa com várias lojas vale para todas as filiais (auditoria do KDS, rodada 2,
  // KDS-R2-02): mandá-lo para o KDS de UMA loja levava os cartões das outras a terminar nele, sem chegar ao despacho delas.
  // O destino só de uma filial se ajusta na Rota da cozinha dela (ou no "Configurar este KDS" com a loja escolhida).
  if (!kds.unidadeId && alvo.unidadeId) {
    const r: any = await db.execute(
      sql`select count(*)::int as n from (select 1 from unidade where tenant_id = ${tenantId} and deleted_at is null limit 2) x`,
    );
    if (Number((r.rows ?? r)[0]?.n ?? 0) > 1)
      throw new BadRequestException(
        `Este KDS é da rede (vale para todas as lojas) e o ${alvo.nome} é só de uma loja: escolha a loja no topo e ajuste o "vai para" na Rota da cozinha dela.`,
      );
  }
  const proximoDe = new Map<string, string | null>(
    telas.map((t) => [t.id, !t.unidadeId && Object.prototype.hasOwnProperty.call(vaiDaLoja, t.id) ? vaiDaLoja[t.id] ?? null : t.proximoKdsId ?? null]),
  );
  proximoDe.set(kds.id, proximoId);
  const nome = new Map<string, string>(telas.map((t) => [t.id, t.nome]));
  const caminho = [kds.id];
  const vistos = new Set<string>([kds.id]);
  let atual: string | null = proximoId;
  while (atual && !vistos.has(atual)) {
    caminho.push(atual);
    vistos.add(atual);
    atual = proximoDe.get(atual) ?? null;
  }
  if (atual === kds.id) {
    const nomes = [...caminho, kds.id].map((id) => nome.get(id) ?? 'KDS');
    throw new BadRequestException(`Assim o pedido ficaria rodando em círculo: ${nomes.join(' → ')}.`);
  }
}
