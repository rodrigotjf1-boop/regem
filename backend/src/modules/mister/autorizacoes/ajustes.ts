import { sql } from 'drizzle-orm';
import { DIAS, type Dias } from './catalogo';
import { linhas, recusa, type Executor } from './comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AJUSTES DAS AUTORIZAÇÕES (Mister › Avisos e relatórios › Autorizações): uma linha por empresa. Sem ela, os de fábrica.

export interface AjustesDasAutorizacoes {
  /** O Mister oferece quando a pessoa aprova sempre a mesma coisa? */
  oferecer: boolean;
  oferecerVezes: 5 | 6 | 10;
  /** "Agora não": em quantos dias oferecer de novo. 0 = não oferecer mais aquela. */
  agoraNao: 0 | 30 | 90;
  avisarAntes: 1 | 2;
  /** Como ele conta o que fez: no resumo do dia, na hora, ou dos dois jeitos. */
  contar: 'resumo' | 'hora' | 'os_dois';
  /** O gerente para as da loja dele? */
  gerentePara: boolean;
  diasNova: Dias;
}
export const DE_FABRICA: Readonly<AjustesDasAutorizacoes> = { oferecer: true, oferecerVezes: 6, agoraNao: 30, avisarAntes: 1, contar: 'resumo', gerentePara: true, diasNova: 90 };

const VALORES: Readonly<{ [K in keyof AjustesDasAutorizacoes]: readonly AjustesDasAutorizacoes[K][] }> = {
  oferecer: [true, false], oferecerVezes: [5, 6, 10], agoraNao: [0, 30, 90], avisarAntes: [1, 2], contar: ['resumo', 'hora', 'os_dois'], gerentePara: [true, false], diasNova: DIAS,
};
export const CAMPOS_DOS_AJUSTES = Object.keys(VALORES) as (keyof AjustesDasAutorizacoes)[];

export async function lerAjustes(ex: Executor, tenantId: string): Promise<AjustesDasAutorizacoes> {
  const [l] = linhas(
    await ex.execute(sql`
      select oferecer, oferecer_vezes as "oferecerVezes", agora_nao as "agoraNao", avisar_antes as "avisarAntes", contar, gerente_para as "gerentePara", dias_nova as "diasNova"
        from mister_autorizacao_ajuste where tenant_id = ${tenantId}::uuid`),
  );
  return l ? (l as AjustesDasAutorizacoes) : { ...DE_FABRICA };
}

/** Só o que veio, cada um com o valor exato (V16, V158). */
export function lerPedidoDeAjustes(corpo: Record<string, any>): Partial<AjustesDasAutorizacoes> {
  const pedidos = Object.entries(corpo).filter(([, v]) => v !== undefined) as [keyof AjustesDasAutorizacoes, any][];
  if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'PEDIDO_INVALIDO');
  for (const [campo, v] of pedidos) if (!(VALORES[campo] as readonly unknown[]).includes(v)) throw recusa('Escolha um dos valores da tela.', 'VALOR_INVALIDO', { campo });
  return Object.fromEntries(pedidos);
}

export async function gravarAjustes(tx: Executor, tenantId: string, quem: string, a: AjustesDasAutorizacoes): Promise<void> {
  await tx.execute(sql`
    insert into mister_autorizacao_ajuste as x (tenant_id, oferecer, oferecer_vezes, agora_nao, avisar_antes, contar, gerente_para, dias_nova, mudado_por)
    values (${tenantId}::uuid, ${a.oferecer}, ${a.oferecerVezes}, ${a.agoraNao}, ${a.avisarAntes}, ${a.contar}, ${a.gerentePara}, ${a.diasNova}, ${quem}::uuid)
    on conflict (tenant_id) do update
       set oferecer = excluded.oferecer, oferecer_vezes = excluded.oferecer_vezes, agora_nao = excluded.agora_nao, avisar_antes = excluded.avisar_antes, contar = excluded.contar,
           gerente_para = excluded.gerente_para, dias_nova = excluded.dias_nova, mudado_por = excluded.mudado_por, versao = x.versao + 1, updated_at = clock_timestamp()`);
}
