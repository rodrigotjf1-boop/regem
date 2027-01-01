import { sql } from 'drizzle-orm';
import { linhas, listaPg, sqlInstante, type Executor, type Loja } from '../mister/autorizacoes/comum';
import { DIAS_DO_HISTORICO } from '../mister/autorizacoes/contas';
import type { RespostaDada } from '../mister/autorizacoes/oferta';

// O QUE A FRASE ASSINADA PRECISA SABER DO ENTREGADOR DE FORA (EF4; a autorização é a AG12). Só lê o que esta peça guarda: quem confere o limite é
// `mister/autorizacoes/reserva.ts`, e quem chama é `chamar.service.ts`.
//
//  • A corrida que saiu pela frase tem como chave o uso da autorização: o gasto e o desfecho saem dela, e não do que a conversa disse.
//  • Este arquivo é lido ao montar as autorizações. Ele não importa o resto da pasta, que usa serviços que dependem do Mister.

/** O preço que o pedido tinha há mais que isto já não é o de agora. */
const MINUTOS_DO_PRECO = 10;

/** A loja (`u`, de `unidade`) tem um serviço de entrega ligado, qualquer que seja. */
export const TEM_SERVICO_DE_FORA = sql`exists (select 1 from entrega_fora_servico s where s.tenant_id = u.tenant_id and s.unidade_id = u.id and s.ligado)`;

/** O pedido pronto que a frase pode resolver, com o preço que se leu. */
export interface DoPedidoDeFora {
  pedidoId: string;
  precoId: string;
  servico: string;
  centavos: number;
  numero: string;
  /** O pedido que o gerente fez por ele, quando fez. Quem pediu fica sabendo do que deu. */
  recadoId?: string;
  quemPediu?: { id: string; nome: string; oQue: string };
}

/** Quanto cada uso custou de verdade, em centavos. O que não chegou a chamar não está no mapa. */
export async function gastosDaFrase(ex: Executor, tenantId: string, usos: readonly string[]): Promise<Map<string, number>> {
  if (!usos.length) return new Map();
  const lidas = linhas(
    await ex.execute(sql`
      select c.chave::text as uso, case when c.cobranca = 'nada' then 0 else c.centavos + c.taxa_centavos end as centavos
        from entrega_fora_corrida c where c.tenant_id = ${tenantId}::uuid and c.chave = any(${listaPg(usos)}::uuid[])`),
  );
  return new Map(lidas.map((l) => [String(l.uso), Number(l.centavos)]));
}

/** O que deu o chamado de um uso, pelo registro: saiu, o serviço recusou, ninguém sabe, ou nem chegou a ser feito. */
export async function comoFicouAFrase(ex: Executor, tenantId: string, usoId: string): Promise<'feito' | 'falhou' | 'sem_resposta' | 'nao_saiu'> {
  const [c] = linhas(
    await ex.execute(sql`
      select c.registrada_em is not null as registrada, c.recusou_em is not null as recusou from entrega_fora_corrida c
       where c.tenant_id = ${tenantId}::uuid and c.chave = ${usoId}::uuid`),
  );
  if (!c) return 'nao_saiu';
  return c.recusou ? 'falhou' : c.registrada ? 'feito' : 'sem_resposta';
}

/** Destas corridas, as que saíram pela frase: o que não deu nelas ninguém viu na hora. */
export async function corridasDaFrase(ex: Executor, tenantId: string, corridas: readonly string[]): Promise<ReadonlySet<string>> {
  if (!corridas.length) return new Set();
  const lidas = linhas(
    await ex.execute(sql`
      select c.id::text as id from entrega_fora_corrida c join mister_autorizacao_uso u on u.tenant_id = c.tenant_id and u.id = c.chave
       where c.tenant_id = ${tenantId}::uuid and c.id = any(${listaPg(corridas)}::uuid[])`),
  );
  return new Set(lidas.map((l) => String(l.id)));
}

/**
 * O pedido continua pronto e sem ninguém, e o preço é mesmo o dele, de agora. Dentro da transação que guarda o lugar no limite. A hora dos entregadores
 * da casa é relida logo antes do chamado.
 */
export async function aindaPrecisaDoDeFora(ex: Executor, tenantId: string, loja: Loja, d: Pick<DoPedidoDeFora, 'pedidoId' | 'precoId' | 'centavos'>, agora: Date): Promise<boolean> {
  const quando = agora.toISOString();
  const [l] = linhas(
    await ex.execute(sql`
      select 1 as sim from pedido_externo p join entrega_fora_preco q on q.tenant_id = p.tenant_id and q.id = ${d.precoId}::uuid
       where p.tenant_id = ${tenantId}::uuid and p.id = ${d.pedidoId}::uuid and p.deleted_at is null and p.tipo = 'entrega' and p.status = 'pronto' and p.entregador_id is null
         and (p.unidade_id = ${loja.id}::uuid or (p.unidade_id is null and ${loja.sozinha}))
         and q.unidade_id = ${loja.id}::uuid and q.pedidos = array[p.id] and q.recusa is null and q.centavos = ${d.centavos}::int
         and q.pedido_em > ${quando}::timestamptz - make_interval(mins => ${MINUTOS_DO_PRECO}::int)
         and not exists (select 1 from entrega_fora_corrida_pedido cp where cp.tenant_id = p.tenant_id and cp.pedido_id = p.id)
         and not exists (select 1 from entrega_fora_recado r where r.tenant_id = p.tenant_id and r.pedido_id = p.id and (r.fim = 'nao' or (r.tipo = 'esperar' and r.fim_em is null)))`),
  );
  return !!l;
}

/**
 * As vezes em que esta pessoa chamou, e as em que disse "não" ou preferiu esperar, da mais nova à mais velha. A corrida que o serviço recusou, ou que
 * alguém cancelou, não é um "sim". O que a frase fez não é resposta de ninguém.
 */
export async function respostasDoDeFora(ex: Executor, tenantId: string, quem: string, lojas: readonly Loja[], desde: Date): Promise<RespostaDada[]> {
  if (!lojas.length) return [];
  const [de, ids] = [desde.toISOString(), listaPg(lojas.map((l) => l.id))];
  return linhas(
    await ex.execute(sql`
      select x.loja::text as loja, x.sim, ${sqlInstante(sql`x.em`)} as em, coalesce(p.numero::text, p.display_id) as numero
        from (select c.unidade_id as loja, c.registrada_em is not null and c.recusou_em is null and c.cancelou_por_nome is null as sim, c.pediu_em as em,
                     (select cp.pedido_id from entrega_fora_corrida_pedido cp where cp.corrida_id = c.id order by cp.pedido_id limit 1) as pedido
                from entrega_fora_corrida c
               where c.tenant_id = ${tenantId}::uuid and c.quem_id = ${quem}::uuid and c.pediu_em >= ${de}::timestamptz and c.unidade_id = any(${ids}::uuid[])
                 and not exists (select 1 from mister_autorizacao_uso u where u.tenant_id = c.tenant_id and u.id = c.chave)
              union all
              select r.unidade_id, false, coalesce(r.fim_em, r.criado_em), r.pedido_id
                from entrega_fora_recado r
               where r.tenant_id = ${tenantId}::uuid and r.criado_em >= ${de}::timestamptz and r.unidade_id = any(${ids}::uuid[])
                 and ((r.fim = 'nao' and r.fim_por = ${quem}::uuid) or (r.tipo = 'esperar' and r.quem_id = ${quem}::uuid))) x
        left join pedido_externo p on p.id = x.pedido and p.tenant_id = ${tenantId}::uuid
       order by x.em desc, x.pedido limit 500`),
  ).map((l) => ({ tipo: 'de_fora' as const, lojaId: String(l.loja), oQue: l.numero ? `Pedido ${String(l.numero).slice(0, 20)}` : 'Um pedido', em: String(l.em), sim: l.sim === true }));
}

/** As empresas em que alguém chamou pelo menos tantas vezes nos últimos dias: é a essa pessoa que a oferta pode servir. */
export const CHAMAM_SEMPRE_DE_FORA = (vezes: number, dias: number) => sql`
  select c.tenant_id from entrega_fora_corrida c
   where c.quem_id is not null and c.registrada_em is not null and c.pediu_em > now() - make_interval(days => ${dias}::int)
   group by c.tenant_id, c.quem_id having count(*) >= ${vezes}::int`;

/** As corridas que custaram alguma coisa nos últimos 30 dias, na ordem em que foram chamadas: é sobre elas que a tela diz o que ainda viria para a pessoa. */
export async function corridasDoMes(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date): Promise<{ dia: string; centavos: number }[]> {
  if (!lojas.length) return [];
  return linhas(
    await ex.execute(sql`
      select to_char(c.dia, 'YYYY-MM-DD') as dia, c.centavos + c.taxa_centavos as centavos from entrega_fora_corrida c
       where c.tenant_id = ${tenantId}::uuid and c.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and c.cobranca <> 'nada'
         and c.pediu_em > ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DO_HISTORICO}::int) and c.pediu_em <= ${agora.toISOString()}::timestamptz
       order by c.pediu_em, c.id`),
  ).map((l) => ({ dia: String(l.dia), centavos: Number(l.centavos) }));
}
