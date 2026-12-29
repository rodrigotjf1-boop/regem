import { SQL, sql } from 'drizzle-orm';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { feriadosDaLoja } from '../../common/dia-util';
import { ACENTOS, SEM_ACENTOS, semAcento } from '../whatsapp/conversa-na-tela';
import { TEXTOS, UUID, ehPresidente, linhas, naoAchei, recorteDe, type Executor } from './dados.comum';
import {
  GUARDA_MAX, NOME_DE_QUEM, NOME_DO_QUE_QUER, PedidoContado, PedidoParaAConta, PorOnde, Prova, Quem, Quer, diaSeguro, semMaisPrazo, situacaoDoPedido, ultimoDia,
} from './dados.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UM PEDIDO DE DADOS, como o banco guarda, e as contas dele (o último dia, o dia seguro e a situação saem sempre de `dados.regras.ts`). A
// lista, a gaveta, a gravação, o aviso do Mister e a Central de Atendimento leem por aqui.

export type OndeFicou = 'pendrive' | 'computador';
export type Desfecho =
  | 'apagado' | 'dados_apagados' | 'copia_impressa' | 'copia_link' | 'corrigido' | 'gravacao_policia' | 'gravacao_justica' | 'gravacao_apagou' | 'respondido' | 'desistiu' | 'nao_era';

export interface PedidoLido {
  id: string;
  tenantId: string;
  numero: number;
  versao: number;
  lojaId: string | null;
  loja: string | null;
  fuso: string | null;
  quem: Quem;
  quer: Exclude<Quer, 'promocao'>;
  porOnde: PorOnde;
  nome: string | null;
  clienteId: string | null;
  candidatoId: string | null;
  colaboradorId: string | null;
  pediuDia: string;
  pediuHora: string | null;
  gravadoDia: string | null;
  gravadoDe: string | null;
  gravadoAte: string | null;
  gravadoOnde: string | null;
  guardaDias: number | null;
  prova: Prova | null;
  provaDia: string | null;
  provaPor: string | null;
  provaPorNome: string | null;
  recusouDia: string | null;
  separadoDia: string | null;
  separadoOnde: OndeFicou | null;
  separadoPor: string | null;
  separadoPorNome: string | null;
  lembrarEm: Date | null;
  desfecho: Desfecho | null;
  feitoDia: string | null;
  resultado: Record<string, any>;
  entregaPapel: string | null;
  entregaRecebeu: string | null;
  criadoPor: string | null;
  criadoPorNome: string | null;
}

/** Um pedido com as contas do dia: o que a lista, a gaveta e o aviso mostram. */
export interface PedidoComConta extends PedidoLido, PedidoContado {
  /** O dia de hoje na loja do pedido. */
  hoje: string;
  /** O pedido aponta um cadastro? */
  ligado: boolean;
}

/** O que as contas puras leem de um pedido. */
export const paraAConta = (p: Pick<PedidoLido, 'quer' | 'pediuDia' | 'gravadoDia' | 'guardaDias' | 'feitoDia' | 'prova' | 'separadoDia'>): PedidoParaAConta => ({
  quer: p.quer, dia: p.pediuDia, gravadoDia: p.gravadoDia, guardaDias: p.guardaDias, feitoDia: p.feitoDia, conferido: !!p.prova, separado: !!p.separadoDia,
});

export const estaLigado = (p: Pick<PedidoLido, 'clienteId' | 'candidatoId' | 'colaboradorId'>): boolean => !!(p.clienteId || p.candidatoId || p.colaboradorId);

/** As colunas de `dados_pedido p` com a loja `l`. Dia e hora vão como texto: o `date` do banco nunca passa pelo relógio do servidor (V46). */
const COLUNAS = sql`
  p.id::text as id, p.tenant_id::text as tenant_id, p.numero, p.versao, p.unidade_id::text as loja_id, l.nome as loja, l.timezone as fuso, p.quem, p.quer, p.por_onde,
  p.nome, p.cliente_id::text as cliente_id, p.candidato_id::text as candidato_id, p.colaborador_id::text as colaborador_id,
  p.pediu_dia::text as pediu_dia, to_char(p.pediu_hora, 'HH24:MI') as pediu_hora,
  p.gravado_dia::text as gravado_dia, to_char(p.gravado_de, 'HH24:MI') as gravado_de, to_char(p.gravado_ate, 'HH24:MI') as gravado_ate, p.gravado_onde, p.guarda_dias,
  p.prova, p.prova_dia::text as prova_dia, p.prova_por::text as prova_por, p.prova_por_nome, p.prova_recusada_dia::text as prova_recusada_dia,
  p.separado_dia::text as separado_dia, p.separado_onde, p.separado_por::text as separado_por, p.separado_por_nome, p.lembrar_em,
  p.desfecho, p.feito_dia::text as feito_dia, p.resultado, p.entrega_papel, p.entrega_recebeu, p.criado_por::text as criado_por, p.criado_por_nome`;

const instante = (v: any): Date | null => (v == null ? null : new Date(v));

const daLinha = (l: any): PedidoLido => ({
  id: l.id, tenantId: l.tenant_id, numero: Number(l.numero), versao: Number(l.versao), lojaId: l.loja_id, loja: l.loja, fuso: l.fuso, quem: l.quem, quer: l.quer, porOnde: l.por_onde,
  nome: l.nome, clienteId: l.cliente_id, candidatoId: l.candidato_id, colaboradorId: l.colaborador_id, pediuDia: l.pediu_dia, pediuHora: l.pediu_hora,
  gravadoDia: l.gravado_dia, gravadoDe: l.gravado_de, gravadoAte: l.gravado_ate, gravadoOnde: l.gravado_onde, guardaDias: l.guarda_dias == null ? null : Number(l.guarda_dias),
  prova: l.prova, provaDia: l.prova_dia, provaPor: l.prova_por, provaPorNome: l.prova_por_nome, recusouDia: l.prova_recusada_dia,
  separadoDia: l.separado_dia, separadoOnde: l.separado_onde, separadoPor: l.separado_por, separadoPorNome: l.separado_por_nome, lembrarEm: instante(l.lembrar_em),
  desfecho: l.desfecho, feitoDia: l.feito_dia, resultado: l.resultado ?? {}, entregaPapel: l.entrega_papel, entregaRecebeu: l.entrega_recebeu,
  criadoPor: l.criado_por, criadoPorNome: l.criado_por_nome,
});

/** Os pedidos da empresa que atendem `onde` (condição sobre `p`), com uma coluna a mais: se a busca bateu. `travar`: segura a linha (V141). */
export async function lerPedidos(
  ex: Executor, tenantId: string, onde: SQL, o: { bate?: SQL; travar?: boolean } = {},
): Promise<(PedidoLido & { bate: boolean })[]> {
  const r = linhas(
    await ex.execute(sql`
      select ${COLUNAS}, ${o.bate ?? sql`true`} as bate
        from dados_pedido p left join unidade l on l.id = p.unidade_id and l.tenant_id = p.tenant_id
       where p.tenant_id = ${tenantId}::uuid and ${onde}
       order by p.pediu_dia, p.id ${o.travar ? sql`for update of p` : sql``}`),
  );
  return r.map((l) => ({ ...daLinha(l), bate: l.bate === true }));
}

/** O pedido que esta pessoa alcança; o de outra loja (ou de outra empresa) não existe para ela. */
export async function umPedido(
  ex: Executor, u: { tenantId: string; categoria: string }, unidade: string | null, id: string, o: { travar?: boolean } = {},
): Promise<PedidoLido> {
  if (UUID.test(id)) {
    const { onde } = await recorteDe(ex, u, unidade);
    const [p] = await lerPedidos(ex, u.tenantId, sql`${onde} and p.id = ${id}::uuid`, o);
    if (p) return p;
  }
  throw naoAchei(TEXTOS.naoAchei, 'PEDIDO_NAO_ENCONTRADO');
}

/**
 * A cópia de quem trabalha na loja, pedida pela gerência, sai sem o salário e sem a proteção: esses, só o presidente vê e entrega (DP-4). Conta o
 * nível de HOJE de quem anotou; quem não está mais no cadastro também não é o presidente. O pedido que a própria pessoa abriu pela conversa não é da
 * gerência.
 */
export async function pedidaPelaGerencia(ex: Executor, p: Pick<PedidoLido, 'tenantId' | 'criadoPor'>): Promise<boolean> {
  if (!p.criadoPor) return false;
  const [l] = linhas(
    await ex.execute(sql`
      select coalesce(a.nivel, f.categoria::text) as nivel
        from colaborador c
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join perfil_acesso a on a.id = c.perfil_acesso_id and a.tenant_id = c.tenant_id
       where c.id = ${p.criadoPor}::uuid and c.tenant_id = ${p.tenantId}::uuid`),
  );
  return !ehPresidente({ categoria: String(l?.nivel ?? '') });
}

/** Os feriados que cada loja marcou, uma leitura por loja: todos os pedidos dela usam a mesma. */
export type FeriadosDasLojas = ReadonlyMap<string | null, readonly string[]>;
export async function feriadosDosPedidos(ex: Executor, tenantId: string, pedidos: readonly PedidoLido[]): Promise<FeriadosDasLojas> {
  const m = new Map<string | null, readonly string[]>();
  for (const lojaId of new Set(pedidos.map((p) => p.lojaId))) {
    // O dia seguro só anda para trás do último, até 40 dias. A gravação conta do dia gravado, com a guarda do gravador.
    const ultimos = pedidos.filter((p) => p.lojaId === lojaId).map((p) => ultimoDia(paraAConta(p))).sort();
    m.set(lojaId, await feriadosDaLoja(ex, tenantId, lojaId, somarDias(ultimos[0], -60), ultimos[ultimos.length - 1]));
  }
  return m;
}

/** O pedido com o último dia, o dia seguro e a situação de agora, no dia da loja dele. */
export function comConta(p: PedidoLido, folga: number, feriados: FeriadosDasLojas, agora: Date): PedidoComConta {
  const conta = paraAConta(p);
  const hoje = dataNoFusoDaLoja(agora, p.fuso);
  const seguro = diaSeguro(conta, folga, feriados.get(p.lojaId) ?? []);
  return { ...p, hoje, ultimo: ultimoDia(conta), seguro, situacao: situacaoDoPedido(conta, seguro, hoje), semPrazo: semMaisPrazo(conta), ligado: estaLigado(p) };
}

/** Lê, conta e devolve. */
export async function pedidosComConta(ex: Executor, tenantId: string, pedidos: readonly PedidoLido[], folga: number, agora: Date): Promise<PedidoComConta[]> {
  const feriados = await feriadosDosPedidos(ex, tenantId, pedidos.filter((p) => !p.feitoDia));
  return pedidos.map((p) => comConta(p, folga, feriados, agora));
}

// ── a busca ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O texto da busca como o banco compara: sem acento, em minúsculas, uma palavra separada da outra por um espaço. */
export const limparBusca = (t: unknown): string => semAcento(t).replace(/\s+/g, ' ').trim().slice(0, 80);

const nomesEmSql = (coluna: SQL, nomes: Record<string, string>): SQL =>
  sql`case ${coluna} ${sql.join(Object.entries(nomes).map(([k, v]) => sql`when ${k}::text then ${v}::text`), sql` `)} else '' end`;

/** O nome do pedido que a tela mostra, em SQL: a mesma regra de `oQueQuer` (`dados.frases.ts`), para a busca achar o que se lê. */
export const APAGAR_A_FICHA = 'Apagar a ficha da vaga';
const querEmSql = (quem: SQL, quer: SQL): SQL => sql`case when ${quem} = 'candidato' and ${quer} = 'apagar' then ${APAGAR_A_FICHA}::text else ${nomesEmSql(quer, NOME_DO_QUE_QUER)} end`;

/** A linha bate com a busca? Pelo nome, por quem é, pelo que quer, pela loja, pelo lugar da gravação e pelo número. */
export function sqlBateComABusca(busca: string, c: { nome: SQL; quem: SQL; quer: SQL; loja: SQL; extra?: SQL }): SQL {
  if (!busca) return sql`true`;
  const tudo = sql`concat_ws(' ', ${c.nome}, ${nomesEmSql(c.quem, NOME_DE_QUEM)}, ${querEmSql(c.quem, c.quer)}, ${c.loja}, ${c.extra ?? sql`null::text`})`;
  return sql`position(${busca}::text in lower(translate(${tudo}, ${ACENTOS}::text, ${SEM_ACENTOS}::text))) > 0`;
}
export const bateNoPedido = (busca: string): SQL =>
  sqlBateComABusca(busca, { nome: sql`p.nome`, quem: sql`p.quem`, quer: sql`p.quer`, loja: sql`l.nome`, extra: sql`concat_ws(' ', p.gravado_onde, p.numero::text)` });

/** Quantos dias o gravador guarda, dentro do que a tabela aceita. */
export const guardaValida = (v: unknown): boolean => Number.isInteger(v) && Number(v) >= 1 && Number(v) <= GUARDA_MAX;
