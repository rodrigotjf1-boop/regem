import { isDeepStrictEqual } from 'node:util';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import type { Codigos } from '../../common/codigos-fiscais';
import { FUSO_OPERACAO } from '../../common/data';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, linhas, naoAchei, type Executor, type QuemFaz } from './fiscal-conferencia.comum';
import type { ConferenciaLida, ProdutoConferido } from './fiscal-conferencia.leitura';
import type { Achado, EventoDoProduto } from './fiscal-conferencia.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A CONFERÊNCIA GUARDA: a tentativa (o lote, pela chave que a tela manda), o histórico de cada produto e a trilha da auditoria.
// Sempre dentro da transação de quem chama, depois de `pegarAVez`. O código do produto NÃO é gravado aqui: quem o muda é o serviço do
// cadastro.

/** O produto como a tela o mostrou. */
export type Visto = { id: string; versao: string };

/** Sempre na mesma ordem: a mesma escolha feita de novo é o mesmo pedido, em qualquer ordem que a tela mande. */
export const emOrdemDeId = <T extends { id: string }>(l: readonly T[]): T[] => [...l].sort((a, b) => (a.id < b.id ? -1 : 1));

/** Cada produto ainda está como a pessoa viu? Um que mudou recusa a operação inteira, com o que ele é agora (V141). */
export function exigirOsVistos(lida: ConferenciaLida, vistos: readonly Visto[]): ProdutoConferido[] {
  const porId = new Map(lida.produtos.map((p) => [p.id, p]));
  const achados = vistos.map((v) => porId.get(v.id));
  // De outra empresa, excluído ou que nunca existiu: a mesma resposta, sem dizer qual.
  if (achados.some((p) => !p)) throw naoAchei('Produto não encontrado.', 'PRODUTO_NAO_ENCONTRADO');
  const produtos = achados as ProdutoConferido[];
  const mudaram = produtos.filter((p, i) => p.versao !== vistos[i].versao);
  if (mudaram.length)
    throw conflito(
      mudaram.length === 1
        ? `${mudaram[0].nome} mudou depois que você abriu. Nada foi feito: confira de novo.`
        : `${mudaram.length} produtos mudaram depois que você abriu. Nada foi feito: confira de novo.`,
      'PRODUTO_MUDOU',
      { produtos: mudaram.map((p) => ({ id: p.id, nome: p.nome, versao: p.versao, codigos: p.codigos })) },
    );
  return produtos;
}

// ─── A tentativa ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type TipoDoLote = 'contador' | 'correcao';
export type LoteGravado = { id: string; em: string; dia: string; quantos: number; contador: string | null; pedido: any; resultado: any };

/** O pedido como ele volta do banco: sem o que é indefinido. */
const comoJson = (v: unknown) => JSON.parse(JSON.stringify(v));

/**
 * A tentativa já foi feita? A mesma chave com o mesmo pedido devolve o que a primeira fez; com outro pedido, é recusada (V149).
 * Consultar ANTES de validar: a tentativa que deu certo não pode ser recusada porque o produto já está corrigido.
 */
export async function loteDaChave(ex: Executor, tenantId: string, tipo: TipoDoLote, chave: string, pedido: unknown): Promise<LoteGravado | null> {
  const [l] = linhas(await ex.execute(sql`
    select id::text as id, tipo, criado_em as em, to_char(criado_em at time zone ${FUSO_OPERACAO}, 'YYYY-MM-DD') as dia, quantos, contador,
           pedido, resultado
      from fiscal_conferencia_lote where tenant_id = ${tenantId}::uuid and chave = ${chave}::uuid`));
  if (!l) return null;
  if (l.tipo !== tipo || !isDeepStrictEqual(l.pedido, comoJson(pedido)))
    throw conflito('Este pedido já foi usado para outra coisa. Feche, abra de novo e confira.', 'CHAVE_USADA');
  return { ...l, em: new Date(l.em).toISOString(), quantos: Number(l.quantos), contador: l.contador ?? null } as LoteGravado;
}

/** Grava a tentativa e o que ela fez. O PIN nunca faz parte do `pedido`. */
export async function gravarLote(
  tx: Executor,
  l: {
    tenantId: string; tipo: TipoDoLote; chave: string; pedido: unknown; resultado: unknown; quantos: number; contador?: string | null;
    quem: QuemFaz;
  },
): Promise<{ id: string; em: string }> {
  const [novo] = linhas(await tx.execute(sql`
    insert into fiscal_conferencia_lote (tenant_id, tipo, chave, pedido, resultado, quantos, contador, quem_id, quem_nome, perfil)
    values (${l.tenantId}::uuid, ${l.tipo}, ${l.chave}::uuid, ${JSON.stringify(l.pedido)}::jsonb, ${JSON.stringify(l.resultado)}::jsonb,
            ${l.quantos}, ${l.contador ?? null}, ${l.quem.id}::uuid, ${l.quem.nome}, ${l.quem.perfil})
    returning id::text as id, criado_em as em`));
  return { id: novo.id, em: new Date(novo.em).toISOString() };
}

// ─── O histórico do produto ──────────────────────────────────────────────────────────────────────────────────────────────

export type EventoNovo = {
  produto: Pick<ProdutoConferido, 'id' | 'nome' | 'versao' | 'codigos'>;
  /** O que não conferia. */
  proposta: Achado[];
  resposta?: 'certo' | 'outro' | 'fica';
  confirmado?: Codigos | null;
  motivo?: string | null;
  de?: Partial<Codigos>;
  para?: Partial<Codigos>;
};

/** Um evento por produto, numa instrução só. */
export async function gravarEventos(
  tx: Executor,
  e: {
    tenantId: string; acao: EventoDoProduto['acao']; quem: QuemFaz; loteId?: string | null; contador?: string | null;
    respondidoEm?: string | null;
  },
  eventos: EventoNovo[],
): Promise<void> {
  if (!eventos.length) return;
  const registros = eventos.map((n) => ({
    produto_id: n.produto.id, nome: n.produto.nome, versao: n.produto.versao, codigos: n.produto.codigos, proposta: n.proposta,
    resposta: n.resposta ?? null, confirmado: n.confirmado ?? null, motivo: n.motivo ?? null, de: n.de ?? null, para: n.para ?? null,
  }));
  await tx.execute(sql`
    insert into fiscal_conferencia_evento
           (tenant_id, lote_id, acao, contador, respondido_em, quem_id, quem_nome, perfil,
            produto_id, produto_nome, versao, codigos, proposta, resposta, confirmado, motivo, de, para)
    select ${e.tenantId}::uuid, ${e.loteId ?? null}::uuid, ${e.acao}::text, ${e.contador ?? null}::text, ${e.respondidoEm ?? null}::date,
           ${e.quem.id}::uuid, ${e.quem.nome}::text, ${e.quem.perfil}::text,
           x.produto_id, x.nome, x.versao, x.codigos, x.proposta, x.resposta, x.confirmado, x.motivo, x.de, x.para
      from jsonb_to_recordset(${JSON.stringify(registros)}::jsonb)
           as x(produto_id uuid, nome text, versao text, codigos jsonb, proposta jsonb, resposta text, confirmado jsonb, motivo text, de jsonb, para jsonb)
     order by x.produto_id`);
}

// ─── A auditoria ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Quantos nomes de produto a trilha de uma lista leva. A contagem é sempre a inteira. */
const NOMES_NA_TRILHA = 50;
export const nomesNaTrilha = (produtos: readonly { nome: string }[]) => ({
  quantos: produtos.length, produtos: produtos.slice(0, NOMES_NA_TRILHA).map((p) => p.nome),
});

/** A linha da auditoria entra na mesma transação: ou as duas, ou nenhuma. Sempre a ÚLTIMA instrução (ela segura a corrente da empresa). */
export async function anotar(
  auditoria: Pick<AuditoriaService, 'registrarNaTransacao'>, tx: Executor, u: AuthUser, acao: string, detalhe: Record<string, unknown>, produtoId?: string,
): Promise<void> {
  await auditoria.registrarNaTransacao(tx, {
    tenantId: u.tenantId, atorId: u.colaboradorId, atorPerfil: u.categoria, tipo: 'fiscal', acao: `conferencia_${acao}`, detalhe,
    origem: u.origem ?? 'web', entidadeTipo: produtoId ? 'produto' : null, entidadeId: produtoId ?? null,
  });
}
