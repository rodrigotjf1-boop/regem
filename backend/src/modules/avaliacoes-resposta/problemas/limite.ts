import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { diaDe, emMs, instante, linhas, listaPg, type Executor } from '../avaliacoes.comum';
import { mesCivil, type JaSaiu, type Limites } from './problemas.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AJUSTES DA PEÇA E O QUE JÁ SAIU DO LIMITE (RC3; mig 662). Só leituras: quem grava o limite é o presidente, com o PIN, e quem grava a
// desculpa confere tudo de novo com a linha travada. A mesma função serve à tela e à gravação (V74).

export type Tom = 'proximo' | 'formal';
export interface Ajuste {
  /** Nulo: o presidente ainda não disse quanto a loja pode dar, e nada vai junto da desculpa. */
  limites: Limites | null;
  limiteEm: number | null;
  limitePor: string | null;
  lerGoogle: boolean;
  /** Avisar na hora: até esta nota (5 é todas). */
  avisarAte: 2 | 3 | 5;
  tom: Tom;
  quemManda: 'gerente' | 'presidente';
  soConversaAberta: boolean;
  resumoSemanal: boolean;
  versao: number;
}
export const AJUSTE_DE_FABRICA: Ajuste = {
  limites: null, limiteEm: null, limitePor: null, lerGoogle: true, avisarAte: 2, tom: 'proximo', quemManda: 'gerente', soConversaAberta: true, resumoSemanal: true, versao: 0,
};

/** `travar`: dentro da transação que gasta o limite. Dois gerentes no último valor do mês esperam um pelo outro aqui. */
export async function lerAjuste(ex: Executor, tenantId: string, travar = false): Promise<Ajuste> {
  const [l] = linhas(await ex.execute(sql`
    select limite_caso_centavos as caso, limite_cliente_dias as dias, limite_dia_centavos as dia, limite_mes_centavos as mes, ${emMs(sql`limite_em`)} as em, limite_por_nome as por,
           ler_google, avisar_ate, tom, quem_manda, so_conversa_aberta, resumo_semanal, versao
      from avaliacao_ajuste where tenant_id = ${tenantId}::uuid ${travar ? sql`for update` : sql``}`));
  if (!l) return AJUSTE_DE_FABRICA;
  return {
    limites: l.caso == null ? null : { caso: Number(l.caso), diasPorCliente: Number(l.dias), dia: Number(l.dia), mes: Number(l.mes) },
    limiteEm: l.em, limitePor: l.por, lerGoogle: l.ler_google, avisarAte: Number(l.avisar_ate) as Ajuste['avisarAte'], tom: l.tom, quemManda: l.quem_manda, soConversaAberta: l.so_conversa_aberta,
    resumoSemanal: l.resumo_semanal, versao: Number(l.versao),
  };
}

export interface DeQuem {
  lojaId: string | null;
  chave: string | null;
  /** O dia da loja. */
  hoje: string;
  fuso: string | null;
}
/** O que já saiu hoje na loja de cada um e no mês na empresa, e o último brinde de cada pessoa, na ordem em que vieram. Só a que falhou não conta. */
export async function oQueJaSaiu(ex: Executor, tenantId: string, de: readonly DeQuem[]): Promise<JaSaiu[]> {
  if (!de.length) return [];
  const meses = de.map((o) => o.hoje.slice(0, 7)).sort();
  const chaves = listaPg([...new Set(de.flatMap((o) => (o.chave ? [o.chave] : [])))]);
  const saidas = linhas(await ex.execute(sql`
    select unidade_id::text as loja, dia::text as dia, sum(valor_centavos)::int as valor from avaliacao_desculpa
     where tenant_id = ${tenantId}::uuid and situacao <> 'falhou' and valor_centavos > 0
       and dia between ${mesCivil(meses[0]).de}::date and ${mesCivil(meses[meses.length - 1]).ate}::date
     group by 1, 2`)) as { loja: string | null; dia: string; valor: number }[];
  // O prêmio que saiu pelo botão do Atendimento antes de haver limite também é um brinde que a pessoa ganhou.
  const ultimas = linhas(await ex.execute(sql`
    select chave_telefone as chave, max(dia)::text as dia, null::float8 as em from avaliacao_desculpa
     where tenant_id = ${tenantId}::uuid and chave_telefone = any(${chaves}::text[]) and situacao <> 'falhou' and compensacao <> 'nada' group by 1
    union all
    select chave_telefone, null, ${emMs(sql`max(criado_em)`)} from clube_direito
     where tenant_id = ${tenantId}::uuid and chave_telefone = any(${chaves}::text[]) and gatilho = 'reclamacao' group by 1`)) as { chave: string; dia: string | null; em: number | null }[];
  const soma = (l: readonly { valor: number }[]): number => l.reduce((t, x) => t + Number(x.valor), 0);
  return de.map((o) => {
    const doMes = saidas.filter((x) => x.dia.slice(0, 7) === o.hoje.slice(0, 7));
    const dias = ultimas.filter((x) => x.chave === o.chave).map((x) => x.dia ?? diaDe(x.em!, o.fuso)).sort();
    return { dia: soma(doMes.filter((x) => x.dia === o.hoje && x.loja === o.lojaId)), mes: soma(doMes), ultimaDoCliente: dias.pop() ?? null };
  });
}
/** Quem já ganhou o máximo de prêmios de desculpas do Clube, pela regra que o presidente escolheu lá. Ela vale também aqui. */
export async function noLimiteDoClube(ex: Executor, tenantId: string, chaves: readonly string[], regra: { dias: number; maximo: number } | null, agora: number): Promise<Set<string>> {
  if (!regra || !chaves.length) return new Set();
  const cheios = linhas(await ex.execute(sql`
    select chave_telefone as chave from clube_direito
     where tenant_id = ${tenantId}::uuid and gatilho = 'reclamacao' and chave_telefone = any(${listaPg([...chaves])}::text[]) and criado_em > ${instante(agora - regra.dias * 86_400_000)}
     group by 1 having count(*) >= ${regra.maximo}`));
  return new Set(cheios.map((x) => String(x.chave)));
}
/** A partir de quando esta pessoa pode ganhar outro brinde. */
export const liberaEm = (l: Limites, s: JaSaiu): string | null => (s.ultimaDoCliente ? somarDias(s.ultimaDoCliente, l.diasPorCliente) : null);

/** Quem deu cada brinde do mês, do que deu mais para o que deu menos. Só para o presidente. */
export async function quemDeu(ex: Executor, tenantId: string, hoje: string): Promise<{ nome: string; valor: number; brindes: number }[]> {
  const mes = mesCivil(hoje.slice(0, 7));
  return linhas(await ex.execute(sql`
    select coalesce(dada_por_nome, 'Suporte da DMS') as nome, sum(valor_centavos)::int as valor, count(*)::int as brindes
      from avaliacao_desculpa
     where tenant_id = ${tenantId}::uuid and situacao <> 'falhou' and compensacao <> 'nada' and dia between ${mes.de}::date and ${mes.ate}::date
     group by dada_por, coalesce(dada_por_nome, 'Suporte da DMS') order by 2 desc, coalesce(dada_por_nome, 'Suporte da DMS') collate "C", dada_por`));
}
/** Quantos brindes esta pessoa mandou no mês. */
export async function quantosMandou(ex: Executor, tenantId: string, por: string | null, hoje: string): Promise<number> {
  const mes = mesCivil(hoje.slice(0, 7));
  const [l] = linhas(await ex.execute(sql`
    select count(*)::int as n from avaliacao_desculpa
     where tenant_id = ${tenantId}::uuid and dada_por = ${por}::uuid and situacao <> 'falhou' and compensacao <> 'nada' and dia between ${mes.de}::date and ${mes.ate}::date`));
  return l.n;
}
