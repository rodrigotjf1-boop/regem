import { SQL, sql } from 'drizzle-orm';
import { chaveTelefone, sqlChaveTelefone, sqlDigitosTelefone } from '../../common/telefone-chave';
import { sqlSemCelularDa99 } from '../../common/telefone-da-99';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DE QUEM É (CD1 de "Dados pessoais e câmeras da loja"): a pessoa, na empresa inteira, e o que se liga a ela.
//
//  • O TELEFONE é o que diz que dois registros são da mesma pessoa, escrito de qualquer jeito (com ou sem o +55, com ou sem o 9). O NOME
//    nunca: homônimo é outra pessoa.
//  • O número que não é de ninguém não liga ninguém: a central do aplicativo (o 0800), o número que a 99 empresta ao pedido e o de enfeite
//    ("99999-9999"). Aí vale só o cadastro escolhido.
//  • O pedido é dela pelo cadastro e, sem cadastro, pelo telefone. O pedido de OUTRO cadastro com o telefone dela continua da outra pessoa e
//    perde só o telefone.
//  • PEDIDO EM ANDAMENTO segura tudo: a loja precisa do nome, do telefone e do endereço para entregar.

/** Horas em que um pedido aberto ainda conta como "em andamento". Depois disso é pendência esquecida no quadro, e não prende o pedido da pessoa. */
export const HORAS_PEDIDO_EM_ANDAMENTO = 24;

/** A pessoa tem pedido em andamento: os dados só saem depois da entrega. */
export class PedidoEmAndamentoError extends Error {
  constructor() {
    super('pedido em andamento');
  }
}

/**
 * O pedido está em andamento: não foi concluído nem cancelado, ou a conta dele ainda está ABERTA no caixa; e é recente. `p`: o nome da tabela
 * ou o apelido dela na consulta. A conta aberta segura porque o fechamento dela pode estar a caminho da loja, e a venda daqui, mexida depois,
 * ficaria com a data mais nova e o recusaria.
 */
export const sqlPedidoEmAndamento = (p: string): SQL => {
  const c = (coluna: string) => sql.raw(`${p}.${coluna}`);
  return sql`(coalesce(${c('agendamento')}, ${c('criado_em')}) >= now() - make_interval(hours => ${HORAS_PEDIDO_EM_ANDAMENTO})
    and (${c('status')} not in ('concluido', 'cancelado')
         or exists (select 1 from comanda k where k.id = ${c('comanda_id')} and k.tenant_id = ${c('tenant_id')} and k.status = 'aberta')))`;
};

export interface Pessoa {
  tenantId: string;
  /** A chave do telefone dela; nula quando o número gravado não é de uma pessoa. */
  chave: string | null;
  /** Os cadastros dela na empresa (o telefone escrito de dois jeitos virou dois) e as fichas de vaga, de qualquer loja. */
  clientes: string[];
  candidatos: string[];
  pedidos: string[];
  comandas: string[];
  /** Os cartões da cozinha das vendas dela. */
  cozinha: string[];
  /** Os pedidos de outro cadastro que levam o telefone dela, e as vendas deles. */
  emOutros: string[];
  comandasDeOutros: string[];
  /** O número de cada pedido que ainda segura os dados. */
  emAndamento: (number | null)[];
}

/** Só UMA ficha de vaga, e o que é dela: o "Apagar dados" de Candidatos, na loja da ficha. O telefone não entra: a ficha da outra loja fica. */
export const soDaFicha = (tenantId: string, candidatoId: string): Pessoa => ({
  tenantId, chave: null, clientes: [], candidatos: [candidatoId], pedidos: [], comandas: [], cozinha: [], emOutros: [], comandasDeOutros: [], emAndamento: [],
});

/** Por onde começa: o cadastro de cliente ou a ficha de vaga. */
export type PorQuem = { clienteId: string } | { candidatoId: string };

export const linhas = (r: any): any[] => r?.rows ?? r ?? [];
export const uuids = (ids: readonly string[]): SQL => sql`${`{${ids.join(',')}}`}::uuid[]`;

/** A chave do telefone, só quando o número é de uma pessoa: celular ou fixo com DDD, e não os mesmos 8 algarismos repetidos. */
export function chaveDePessoa(telefone: unknown): string | null {
  const k = chaveTelefone(telefone);
  return k && /^[1-9][0-9](9[0-9]{8}|[2-5][0-9]{7})$/.test(k) && !/(\d)\1{7}$/.test(k) ? k : null;
}

/** A coluna guarda este telefone, escrito de qualquer jeito. O fim do número primeiro (barato), a chave depois. */
export const sqlMesmoTelefone = (coluna: SQL, chave: string): SQL =>
  sql`(right(${sqlDigitosTelefone(coluna)}, 8) = ${chave.slice(-8)} and ${sqlChaveTelefone(coluna)} = ${chave})`;

/**
 * Acha a pessoa e o que é dela. `travar`: segura os cadastros, as fichas e os pedidos até o fim da transação (quem apaga); sem ele, só lê
 * (a lista "O que a loja tem"). `comVaga`: junta as fichas de vaga de mesmo telefone. Cadastro que não existe mais: `null`.
 *
 * O cadastro vem ANTES dos pedidos: o pedido novo que se liga a ele espera esta transação, e o que chegou antes já aparece aqui.
 */
export async function acharAPessoa(
  exec: any,
  tenantId: string,
  quem: PorQuem,
  o: { travar?: boolean; comVaga?: boolean } = {},
): Promise<Pessoa | null> {
  const trava = o.travar ? sql`for update` : sql``;
  const doCadastro = 'clienteId' in quem;
  const tabelaDoComeco = sql.raw(doCadastro ? 'cliente' : 'candidato');
  const idDoComeco = 'clienteId' in quem ? quem.clienteId : quem.candidatoId;
  const [base] = linhas(await exec.execute(sql`
    select id::text as id, telefone from ${tabelaDoComeco} where id = ${idDoComeco}::uuid and tenant_id = ${tenantId}::uuid ${trava}`));
  if (!base) return null;

  const chave = chaveDePessoa(base.telefone);
  const deMesmoTelefone = async (tabela: 'cliente' | 'candidato'): Promise<string[]> =>
    chave
      ? linhas(await exec.execute(sql`
          select id::text as id from ${sql.raw(tabela)}
           where tenant_id = ${tenantId}::uuid and ${sqlMesmoTelefone(sql.raw('telefone'), chave)} order by id ${trava}`)).map((l) => l.id)
      : [];
  const juntar = (ids: string[], daBase: boolean) => (daBase ? [...new Set([base.id as string, ...ids])] : ids);
  const clientes = juntar(await deMesmoTelefone('cliente'), doCadastro);
  const candidatos = o.comVaga || !doCadastro ? juntar(await deMesmoTelefone('candidato'), !doCadastro) : [];

  const doCliente = clientes.length ? sql`coalesce(p.cliente_id = any(${uuids(clientes)}), false)` : sql`false`;
  const noTelefone = chave ? sql`(${sqlMesmoTelefone(sql`p.cliente_telefone`, chave)} and not ${sqlSemCelularDa99(sql`p.raw`)})` : sql`false`;
  const noTelefone2 = chave ? sqlMesmoTelefone(sql`p.cliente_telefone2`, chave) : sql`false`;
  const achados = linhas(await exec.execute(sql`
    select p.id::text as id, p.comanda_id::text as comanda, p.numero, (${doCliente} or (p.cliente_id is null and ${noTelefone})) as dela,
           ${sqlPedidoEmAndamento('p')} as andando
      from pedido_externo p
     where p.tenant_id = ${tenantId}::uuid and (${doCliente} or ${noTelefone} or ${noTelefone2})
     order by p.id ${trava}`));
  const vendasDe = (l: any[]) => [...new Set(l.map((x) => x.comanda).filter(Boolean))] as string[];
  const dela = achados.filter((x) => x.dela);
  const deOutros = achados.filter((x) => !x.dela);
  const comandas = vendasDe(dela);
  const cozinha = comandas.length
    ? linhas(await exec.execute(sql`
        select id::text as id from producao_pedido where tenant_id = ${tenantId}::uuid and comanda_id = any(${uuids(comandas)})`)).map((l) => l.id)
    : [];
  return {
    tenantId, chave, clientes, candidatos, comandas, cozinha,
    pedidos: dela.map((x) => x.id),
    emOutros: deOutros.map((x) => x.id),
    comandasDeOutros: vendasDe(deOutros),
    emAndamento: achados.filter((x) => x.andando).map((x) => (x.numero == null ? null : Number(x.numero))),
  };
}
