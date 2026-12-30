import { sql } from 'drizzle-orm';
import { inteiro, linhas, type Executor } from '../contas-a-pagar/contas.comum';
import { carregarCaixas } from '../governo/caixas.leitura';
import { governoDisponivel } from '../governo/governo.comum';
import type { BcNoGoverno, LinhaDoBanco, PropostaGuardada } from './dinheiro.textos';
import type { OQueEARetirada } from './socios';
import type { RetiradaGuardada } from './socios-e-reserva.textos';

// O QUE O BANCO DE DADOS TEM para "Quanto custa o dinheiro" e para as retiradas dos sócios. Aqui só se lê, sempre com a empresa. O dinheiro de
// verdade é a linha que veio do extrato e que nenhuma correção do banco trocou.

const DO_EXTRATO = sql`l.situacao <> 'esperado' and l.retificado_em is null`;

/** As saídas que alguém marcou como retirada do dono em Banco e repasses, com o que já se disse de cada uma. Da mais nova para a mais velha. */
export async function lerRetiradas(ex: Executor, tenantId: string, o: { de: string; ate: string }): Promise<RetiradaGuardada[]> {
  const L = linhas(
    await ex.execute(sql`
      select l.id::text as id, l.data::text as dia, -l.valor_centavos as centavos, r.o_que_e as "oQueE", r.quem_id::text as "quemId", r.quem, coalesce(r.versao, 0) as versao
        from banco_lancamento l left join caixa_dias_retirada r on r.lancamento_id = l.id and r.tenant_id = l.tenant_id
       where l.tenant_id = ${tenantId}::uuid and l.tipo = 'retirada_dono' and l.valor_centavos < 0 and ${DO_EXTRATO} and l.data between ${o.de}::date and ${o.ate}::date
       order by l.data desc, l.id`),
  );
  return L.map((l) => ({
    id: l.id, dia: l.dia, centavos: Number(l.centavos), oQueE: (l.oQueE ?? null) as OQueEARetirada | null, quemId: l.quemId ?? null, quem: l.quem ?? null, versao: Number(l.versao),
  }));
}

/** Os sócios que o Regem conhece: os presidentes da empresa que ainda entram. O outro, a pessoa escreve. */
export async function lerSocios(ex: Executor, tenantId: string): Promise<{ id: string; nome: string }[]> {
  const L = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.nome
        from colaborador c
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status is distinct from 'bloqueado' and coalesce(pa.nivel::text, f.categoria::text, 'execucao') = 'presidente'
       order by c.nome, c.id limit 20`),
  );
  return L.map((l) => ({ id: l.id, nome: String(l.nome ?? '') }));
}

/** As linhas do extrato que falam de antecipação ou de juro. Quem decide o que cada uma é são os textos (`oQueSaiSemVer`). */
export async function lerLinhasSemVer(ex: Executor, tenantId: string, o: { de: string; ate: string }): Promise<LinhaDoBanco[]> {
  const L = linhas(
    await ex.execute(sql`
      select l.unidade_id::text as loja, l.data::text as dia, l.valor_centavos as centavos, l.descricao, l.fonte in ('ifood', 'ifood_pago', '99') as app
        from banco_lancamento l
       where l.tenant_id = ${tenantId}::uuid and l.descricao ~ '(ANTECIP|JURO|ENCARGO)' and ${DO_EXTRATO} and l.data between ${o.de}::date and ${o.ate}::date
       order by l.data, l.id`),
  );
  return L.map((l) => ({ lojaId: l.loja, dia: l.dia, centavos: Number(l.centavos), descricao: String(l.descricao ?? ''), doAplicativo: !!l.app }));
}

/** O relatório do Banco Central como Vencimentos › Caixas do governo o guarda. Nulo: aquela parte está desligada, e quem anota é este caixa. */
export async function lerNoGoverno(ex: Executor, tenantId: string, hoje: string): Promise<BcNoGoverno | null> {
  if (!governoDisponivel()) return null;
  const { caixas, ajustes } = await carregarCaixas(ex, tenantId, hoje);
  const bc = caixas.find((c) => c.caixa === 'banco_central');
  return { registratoEm: bc?.ultima?.dia ?? null, proximo: bc?.conta.lembrete ?? null, protegeEm: ajustes.bcProtegeEm };
}

/** As que ninguém tirou, na ordem em que entraram: quem compara é `propostasNaTela`. */
export async function lerPropostas(ex: Executor, tenantId: string): Promise<PropostaGuardada[]> {
  const L = linhas(
    await ex.execute(sql`
      select id::text as id, de_quem as "deQuem", valor_centavos as "valorCentavos", vezes, juro_mes_milesimos as "juroMesMilesimos",
             seguro_centavos as seguro, tarifa_centavos as tarifa, imposto_centavos as imposto
        from caixa_dias_proposta where tenant_id = ${tenantId}::uuid and tirada_em is null order by criado_em, id`),
  );
  return L.map((l) => ({
    id: l.id, deQuem: String(l.deQuem), valorCentavos: Number(l.valorCentavos), vezes: Number(l.vezes), juroMesMilesimos: Number(l.juroMesMilesimos),
    seguroCentavos: inteiro(l.seguro), tarifaCentavos: inteiro(l.tarifa), impostoCentavos: inteiro(l.imposto),
  }));
}
