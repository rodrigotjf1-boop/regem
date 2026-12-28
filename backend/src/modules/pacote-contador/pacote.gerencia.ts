// O QUE É DA GERÊNCIA (PC-6): quem cuida de cada loja, o que falta das partes que ela vê e o que o presidente já pediu.
//
//  • O pedido guarda a parte e a chave de cada falta, nunca o texto: ele leva nome de pessoa, e se lê de novo na hora de mostrar.
//  • Pedir é um registro: a gerência vê o pedido na tela do pacote, e o que ela resolve sai sozinho da lista.
import { sql } from 'drizzle-orm';
import { linhas, type Executor } from './fontes/comum';
import { daGerencia, paraAGerencia, partesNaFrase, type FaltaDaGerencia } from './pacote.composicao';
import type { Composta, Falta, Loja } from './pacote.fatos';
import { nomes } from './pacote.textos';

// ─── No banco ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Gerente = { id: string; nome: string; lojaId: string | null };
/** Os gerentes ativos da empresa: a mesma regra de quem assina pela loja (`contrato/quem-assina.ts`). */
export async function lerGerentes(ex: Executor, tenantId: string): Promise<Gerente[]> {
  return linhas(await ex.execute(sql`
    select c.id::text as id, c.nome, c.unidade_id::text as "lojaId"
      from colaborador c
      left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
      left join perfil_acesso p on p.id = c.perfil_acesso_id and p.tenant_id = c.tenant_id
     where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status = 'ativo' and coalesce(p.nivel, f.categoria::text) = 'gerente'
     order by c.nome, c.id`));
}

export type Pedido = { lojaId: string; chaves: string[]; em: Date };
/** O último pedido a cada loja neste mês. Cada um leva tudo o que faltava nela: o mais novo diz o que ainda está de pé. */
export async function ultimosPedidos(ex: Executor, tenantId: string, mesId: string): Promise<Pedido[]> {
  const r = linhas(await ex.execute(sql`
    select distinct on (unidade_id) unidade_id::text as "lojaId", itens, criado_em as em from pacote_pedido
     where tenant_id = ${tenantId}::uuid and mes_id = ${mesId}::uuid order by unidade_id, criado_em desc, id`));
  return r.map((x) => ({ lojaId: x.lojaId, chaves: (x.itens as { chave: string }[]).map((i) => i.chave), em: new Date(x.em) }));
}

// ─── A conta ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type APedir = { loja: Loja; gerentes: Gerente[]; faltas: FaltaDaGerencia[] };
/** Quem cuida da loja. O gerente sem loja no cadastro só é de alguma quando a empresa tem uma. */
const daqui = (gerentes: readonly Gerente[], loja: Loja, lojas: readonly Loja[]): Gerente[] => gerentes.filter((g) => g.lojaId === loja.id || (!g.lojaId && lojas.length === 1));

/** Loja por loja, o que dá para pedir: onde falta alguma coisa das partes da gerência e há quem resolva. */
export const aPedir = (compostas: readonly Composta[], lojas: readonly Loja[], gerentes: readonly Gerente[]): APedir[] =>
  lojas.map((loja) => ({ loja, gerentes: daqui(gerentes, loja, lojas), faltas: paraAGerencia(compostas, loja.id) })).filter((x) => x.faltas.length > 0 && x.gerentes.length > 0);

/** O que nenhum pedido leva: as partes que só o presidente vê e a loja que está sem gerente. */
export function comVoce(compostas: readonly Composta[], lojas: readonly Loja[], gerentes: readonly Gerente[]): string | null {
  const daLoja = (f: Falta): boolean => lojas.some((l) => l.id === f.lojaId);
  const partes = compostas.filter((c) => c.faltas.some((f) => !daGerencia(c.id) || !daLoja(f))).map((c) => c.id);
  const sem = lojas.filter((l) => !daqui(gerentes, l, lojas).length && paraAGerencia(compostas, l.id).length).map((l) => l.nome);
  const L = [
    ...(partes.length ? [`Com você: ${partesNaFrase(partes)}.`] : []),
    ...(sem.length ? [`Sem gerente no Regem: ${nomes(sem)}.`] : []),
  ];
  return L.join(' ') || null;
}

/** Quando foi pedido, enquanto alguma coisa daquele pedido ainda falta. */
export const pedidoDePe = (pedidos: readonly Pedido[], lojaId: string, faltas: readonly Falta[]): Date | null => {
  const p = pedidos.find((x) => x.lojaId === lojaId);
  return p && faltas.some((f) => p.chaves.includes(f.chave)) ? p.em : null;
};

export type PedirAGerencia = {
  /** `itens`: o que falta naquela loja. `pedidoEm`: já foi pedido, e alguma coisa do pedido ainda falta. */
  para: { lojaId: string; loja: string; gerentes: { id: string; nome: string }[]; itens: string[]; pedidoEm: string | null }[];
  comVoce: string | null;
};
/** Nulo: não há o que pedir. */
export function pedirNaTela(compostas: readonly Composta[], lojas: readonly Loja[], gerentes: readonly Gerente[], pedidos: readonly Pedido[]): PedirAGerencia | null {
  const L = aPedir(compostas, lojas, gerentes);
  if (!L.length) return null;
  return {
    para: L.map(({ loja, gerentes: quem, faltas }) => ({
      lojaId: loja.id, loja: loja.nome, gerentes: quem.map(({ id, nome }) => ({ id, nome })), itens: faltas.map((f) => f.texto),
      pedidoEm: pedidoDePe(pedidos, loja.id, faltas)?.toISOString() ?? null,
    })),
    comVoce: comVoce(compostas, lojas, gerentes),
  };
}
