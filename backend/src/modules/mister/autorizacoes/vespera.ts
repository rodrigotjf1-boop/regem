import { sql } from 'drizzle-orm';
import { FUSO_OPERACAO, somarDias } from '../../../common/data';
import { fusoValido, instanteDoRelogio } from '../../../common/relogio-no-fuso';
import { hojeNa, linhas, listaPg, type Executor, type Loja } from './comum';
import { diasEntre } from './contas';
import { HORA_DE_PEDIR_O_PLANO, type Fato } from './fatos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VÉSPERA (AG12, fase SQ3; "Ele avisa antes", no protótipo). Vale para o que dá tempo de avisar: hoje, o plano de postagens.
//
//  • O aviso diz o dia e a hora. Sem resposta, o combinado acontece: foi o que a pessoa assinou.
//  • O aviso que não chegou a quem assinou (fora das 24 horas, avisos parados, número desligado) segura o uso, e vira pergunta: aí só o
//    "Está certo" libera.
//  • O estado mora na linha do aviso: a hora combinada fica fixa desde que ele abriu, e quem recebeu está na trilha das entregas.

export const TIPO_DA_VESPERA = 'autorizacao_vespera';
export const chaveDaVespera = (f: Pick<Fato, 'chave'>): string => `vespera:${f.chave}`;

/** O que está gravado do aviso deste fato. */
export interface VesperaGravada {
  aberto: boolean;
  dados: Record<string, any>;
  entregas: { ok?: boolean; colaboradorId?: string; em?: string }[];
}
export interface Vespera {
  /** Quando ele faz (ou faria, se tivesse avisado). */
  combinado: string;
  /** `avisa`: disse, ou ainda dá tempo de dizer. `pergunta`: a hora chegou, e quem assinou não tinha sido avisado. */
  fase: 'avisa' | 'pergunta';
  /** O combinado já pode acontecer? */
  pode: boolean;
  /** Recebeu o aviso antes da hora, ou disse "está certo". */
  sabe: boolean;
}

/** A hora combinada de um fato que ainda não tem aviso: a dele, se é noutro dia; senão, a de amanhã. Sem amanhã até o fim do plano, agora. */
function combinar(f: Pick<Fato, 'em' | 'dados'>, loja: Pick<Loja, 'fuso'>, agora: Date): string {
  const hoje = hojeNa(loja, agora);
  if (hojeNa(loja, new Date(f.em)) > hoje) return f.em;
  const amanha = somarDias(hoje, 1);
  const em = amanha <= String(f.dados.ultimoDia ?? amanha) ? instanteDoRelogio(`${amanha}T${HORA_DE_PEDIR_O_PLANO}`, fusoValido(loja.fuso) ? loja.fuso : FUSO_OPERACAO) : null;
  return (em ?? agora).toISOString();
}

/** A conta da véspera: a mesma para o aviso, para a tela e para quem usa a autorização. `quem`: a pessoa que assinou. */
export function vesperaDe(f: Pick<Fato, 'em' | 'dados'>, loja: Pick<Loja, 'fuso'>, quem: string, g: VesperaGravada | null | undefined, agora: Date): Vespera {
  // O aviso era de outra assinatura: esta pessoa ainda não soube de nada.
  const dela = g && g.dados.para === quem ? g : null;
  const combinado = typeof dela?.dados.combinado === 'string' ? dela.dados.combinado : combinar(f, loja, agora);
  const hora = new Date(combinado).getTime();
  const sabe =
    (Array.isArray(dela?.dados.cientes) && dela.dados.cientes.includes(quem)) ||
    (dela?.entregas ?? []).some((e) => e.ok === true && e.colaboradorId === quem && !!e.em && new Date(e.em).getTime() < hora);
  const chegou = agora.getTime() >= hora;
  return { combinado, fase: sabe || !chegou ? 'avisa' : 'pergunta', pode: sabe && chegou, sabe };
}

/** Já é hora de avisar? Um dia antes, ou dois, pelo ajuste da empresa. */
export const naVespera = (v: Pick<Vespera, 'combinado'>, loja: Pick<Loja, 'fuso'>, avisarAntes: number, agora: Date): boolean =>
  diasEntre(hojeNa(loja, agora), hojeNa(loja, new Date(v.combinado))) <= avisarAntes;

/** O último aviso de cada um destes fatos. */
export async function lerVesperas(ex: Executor, tenantId: string, fatos: readonly Pick<Fato, 'chave'>[]): Promise<Map<string, VesperaGravada>> {
  if (!fatos.length) return new Map();
  const lidas = linhas(
    await ex.execute(sql`
      select distinct on (chave) chave, situacao = 'aberto' as aberto, coalesce(dados, '{}'::jsonb) as dados, coalesce(entregas, '[]'::jsonb) as entregas
        from mister_aviso where tenant_id = ${tenantId}::uuid and tipo = ${TIPO_DA_VESPERA} and chave = any(${listaPg(fatos.map(chaveDaVespera))}::text[])
       order by chave, (situacao = 'aberto') desc, aberto_em desc, id`),
  );
  return new Map(lidas.map((l) => [l.chave, { aberto: l.aberto === true, dados: l.dados, entregas: l.entregas }]));
}

/** A empresa desligou o aviso da véspera? Então não há o que esperar: vale o que foi assinado. */
export async function semVespera(ex: Executor, tenantId: string): Promise<boolean> {
  const [l] = linhas(await ex.execute(sql`select ligado from mister_aviso_regra where tenant_id = ${tenantId}::uuid and tipo = ${TIPO_DA_VESPERA}`));
  return l?.ligado === false;
}

/** Dos fatos na hora de usar, os que já podem: quem assinou soube antes, ou liberou. */
export async function osAvisados(ex: Executor, tenantId: string, quem: string, lojas: readonly Loja[], fatos: readonly Fato[], agora: Date): Promise<Fato[]> {
  if (!fatos.length || (await semVespera(ex, tenantId))) return [...fatos];
  const gravadas = await lerVesperas(ex, tenantId, fatos);
  return fatos.filter((f) => {
    const loja = lojas.find((l) => l.id === f.unidadeId);
    return !!loja && vesperaDe(f, loja, quem, gravadas.get(chaveDaVespera(f)), agora).pode;
  });
}
