import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { diaCurto } from '../../../common/horario-da-data';
import { emReais, ondeVale } from './catalogo';
import { hojeNa, linhas, listaPg, sqlInstante, type Executor, type Loja } from './comum';
import { ateQuandoComoAntes, DIAS_DO_HISTORICO, PORQUES_DO_BOLETO, type PorqueDoBoleto } from './contas';
import { lojasDela, type Autorizacao } from './leitura';
import type { Passou } from './tela';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O BOLETO POR FOTO COM A FRASE ASSINADA (AG12, fase SQ4; SQ-3 do protótipo `mockups/regem-mister-autorizacoes.html`): as leituras e as palavras.
// Quem decide se ele entra sozinho é `boleto.service.ts`, depois que o código de barras e quem recebe já conferiram como sempre.

/** Há quanto tempo o último boleto entrou sozinho para a empresa ainda "usar". */
const DIAS_DE_USO = 90;

/**
 * A frase esperando a assinatura de quem já tinha o boleto entrando sozinho: uma linha por empresa, sem loja, e é ela que marca o começo dos 30
 * dias. Volta a esperar quando o "agora não" passa do prazo. Quem nunca usou, quem já assinou uma e quem disse "não ofereça mais" ficam de fora.
 */
export async function abrirAsFrases(ex: Executor, hoje: string, soEmpresas?: readonly string[]): Promise<void> {
  await ex.execute(sql`
    insert into mister_autorizacao_oferta (tenant_id, tipo, unidade_id, de)
    select distinct d.tenant_id, 'boleto', null::uuid, 'mister'
      from mister_documento d
      join empresa e on e.id = d.tenant_id and e.deleted_at is null
      left join mister_conversa_config c on c.tenant_id = d.tenant_id
     where d.tipo = 'boleto' and d.motivo = 'sozinho' and d.titulo_id is not null and d.criado_em > now() - make_interval(days => ${DIAS_DE_USO}::int)
       and coalesce(c.documentos_ligado and c.documentos_modo = 'sozinho', true) ${soEmpresas ? sql`and d.tenant_id = any(${listaPg(soEmpresas)}::uuid[])` : sql``}
       and not exists (select 1 from mister_autorizacao a where a.tenant_id = d.tenant_id and a.tipo = 'boleto')
       and not exists (select 1 from mister_autorizacao_oferta o where o.tenant_id = d.tenant_id and o.tipo = 'boleto' and o.de = 'mister' and o.unidade_id is null
                        and (o.situacao <> 'agora_nao' or o.volta_em > ${hoje}::date))
    on conflict do nothing`);
}

/** Os 30 dias de quem já usava. */
export interface ComoAntes {
  /** O último dia como antes. */
  ate: string;
  vale: boolean;
  /** A frase ainda espera a resposta? */
  esperando: boolean;
}
/** Nulo: a empresa não usava, ou já assinou uma (dali em diante vale a frase, também depois que ela acaba ou alguém a para). */
export async function comoAntes(ex: Executor, tenantId: string, loja: Pick<Loja, 'fuso'>, agora: Date): Promise<ComoAntes | null> {
  const [l] = linhas(
    await ex.execute(sql`
      select ${sqlInstante(sql`min(o.criado_em)`)} as desde, bool_or(o.situacao = 'aberta') as esperando
        from mister_autorizacao_oferta o
       where o.tenant_id = ${tenantId}::uuid and o.tipo = 'boleto' and o.de = 'mister' and o.unidade_id is null
         and not exists (select 1 from mister_autorizacao a where a.tenant_id = o.tenant_id and a.tipo = 'boleto')
      having count(*) > 0`),
  );
  if (!l) return null;
  const ate = ateQuandoComoAntes(hojeNa(loja, new Date(l.desde)));
  return { ate, vale: hojeNa(loja, agora) <= ate, esperando: l.esperando === true };
}

/** Os boletos em que tudo conferiu: o que entrou sozinho e o que virou pergunta só por causa da frase ou do ajuste. */
const CONFERIDOS = listaPg(['sozinho', 'modo', ...PORQUES_DO_BOLETO]);
const daLoja = (lojas: readonly Loja[]) => sql`(d.unidade_id is null or d.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]))`;

/** O valor de cada um nos últimos 30 dias: é sobre eles que a tela diz "com esse limite, 1 ainda viria para você". */
export async function valoresDosBoletos(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date): Promise<number[]> {
  return linhas(
    await ex.execute(sql`
      select d.valor_centavos::float8 as centavos from mister_documento d
       where d.tenant_id = ${tenantId}::uuid and d.tipo = 'boleto' and d.motivo = any(${CONFERIDOS}::text[]) and d.valor_centavos > 0 and ${daLoja(lojas)}
         and d.criado_em > ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DO_HISTORICO}::int) and d.criado_em <= ${agora.toISOString()}::timestamptz
       order by d.criado_em, d.id`),
  ).map((l) => Number(l.centavos));
}

/** O último que passou do que esta frase deixa. */
export async function ultimoQuePassou(ex: Executor, tenantId: string, a: Pick<Autorizacao, 'assinadaEm' | 'lojas' | 'fora'>, hoje: string): Promise<Passou | null> {
  const lojas = lojasDela(a);
  const [l] = linhas(
    await ex.execute(sql`
      select d.beneficiario as quem, d.valor_centavos::float8 as centavos, ${sqlInstante(sql`d.criado_em`)} as em from mister_documento d
       where d.tenant_id = ${tenantId}::uuid and d.tipo = 'boleto' and d.motivo in ('acima_do_valor', 'acima_do_limite') and d.valor_centavos > 0 and ${daLoja(lojas)}
         and d.criado_em >= greatest(${a.assinadaEm}::timestamptz, ${somarDias(hoje, -DIAS_DO_HISTORICO)}::date::timestamptz)
       order by d.criado_em desc, d.id desc limit 1`),
  );
  return l ? { quem: String(l.quem ?? '').trim() || 'Um boleto', centavos: Number(l.centavos), dia: hojeNa(lojas[0] ?? { fuso: null }, new Date(l.em)) } : null;
}

/** O que fica escrito no uso do boleto que entrou. */
export const entrouDito = (vencimento: string | null): string => (vencimento ? `Vence em ${diaCurto(vencimento)}.` : 'Está nas contas a pagar.');

/** Por que ele perguntou, na mensagem do boleto. Nenhuma diz que vai pagar: o verbo é anotar. */
export function porqueDito(porque: PorqueDoBoleto, a: Pick<Autorizacao, 'limite' | 'valorCentavos' | 'lojas' | 'fora'> | null): string {
  switch (porque) {
    case 'acima_do_valor':
      return a?.valorCentavos ? `Passou do que você autorizou: até ${emReais(a.valorCentavos)} cada.` : 'Passou do que você autorizou.';
    case 'acima_do_limite':
      return a ? `Já anotei ${a.limite} sem perguntar este mês, o limite que você autorizou.` : 'Chegou o limite que você autorizou.';
    case 'encaminhada':
      return 'Ele veio encaminhado, e a sua autorização vale para a foto que você mesmo manda.';
    case 'outra_assinou':
      return 'A autorização de anotar sem perguntar é de quem assinou, e foi outra pessoa.';
    case 'outra_loja':
      return a && lojasDela(a).length ? `A sua autorização vale só ${ondeVale(lojasDela(a))}.` : 'A sua autorização não vale nesta loja.';
    case 'autorizacao_parada':
      return 'A autorização de anotar sem perguntar não está valendo agora.';
    case 'sem_autorizacao':
      return 'Para eu anotar sem perguntar, falta a sua assinatura, em Mister › Autorizações.';
  }
}
