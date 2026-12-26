import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { idDoAutor, nomeDoAutor } from '../../../common/autor-da-acao';
import { exigirBooleano } from '../../../common/exigir';
import { erro, linhas, soOsCampos } from '../vencimentos.service';
import { AJUSTES_PADRAO, OPCOES_DO_ALUGUEL, OPCOES_DO_CONSUMO, OPCOES_DO_PRECO, OPCOES_DO_SEGURO, type AjustesDoLeitor } from './leitor.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (LD1) — OS AJUSTES DA EMPRESA (mig 617, `vencimento_leitura_ajuste`: uma linha por empresa, só do
// presidente). Sem linha, valem os de fábrica. A mudança grava só o que veio (V16, V82): dois ajustes mudados ao mesmo tempo, em
// duas telas, não se desfazem.

const COLUNA: Record<keyof AjustesDoLeitor, string> = {
  lerInteiro: 'ler_inteiro',
  precoAcima: 'preco_acima',
  avisoAluguelMeses: 'aviso_aluguel_meses',
  avisoSeguroDias: 'aviso_seguro_dias',
  consumoAcima: 'consumo_acima',
  gerenteManda: 'gerente_manda',
};
const CAMPOS = Object.keys(COLUNA) as Array<keyof AjustesDoLeitor>;

export async function ajustesDoLeitor(db: any, tenantId: string): Promise<AjustesDoLeitor> {
  const [a] = linhas(
    await db.execute(sql`
      select ${sql.raw(CAMPOS.map((c) => `${COLUNA[c]} as "${c}"`).join(', '))}
        from vencimento_leitura_ajuste where tenant_id = ${tenantId}::uuid`),
  );
  if (!a) return { ...AJUSTES_PADRAO };
  return {
    lerInteiro: a.lerInteiro === true,
    precoAcima: Number(a.precoAcima),
    avisoAluguelMeses: Number(a.avisoAluguelMeses) as AjustesDoLeitor['avisoAluguelMeses'],
    avisoSeguroDias: Number(a.avisoSeguroDias) as AjustesDoLeitor['avisoSeguroDias'],
    consumoAcima: a.consumoAcima === null ? null : (Number(a.consumoAcima) as AjustesDoLeitor['consumoAcima']),
    gerenteManda: a.gerenteManda === true,
  };
}

/** O que a tela mudou, no valor exato de uma das opções (V158). O ajuste que não veio fica como está. */
export function lerMudancaDosAjustes(dtoCru: unknown): Partial<AjustesDoLeitor> {
  const d = soOsCampos(dtoCru, CAMPOS);
  const opcao = <T>(campo: keyof AjustesDoLeitor, rotulo: string, opcoes: readonly unknown[]): T => {
    if (!opcoes.includes(d[campo])) throw erro(`${rotulo}: escolha uma das opções.`, 'LEITOR_AJUSTE_INVALIDO');
    return d[campo] as T;
  };
  const mudou: Partial<AjustesDoLeitor> = {};
  if (d.lerInteiro !== undefined) mudou.lerInteiro = exigirBooleano(d.lerInteiro, 'lerInteiro');
  if (d.precoAcima !== undefined) mudou.precoAcima = opcao('precoAcima', 'Mostrar o preço antes de ler', OPCOES_DO_PRECO);
  if (d.avisoAluguelMeses !== undefined) mudou.avisoAluguelMeses = opcao('avisoAluguelMeses', 'Renovação do aluguel', OPCOES_DO_ALUGUEL);
  if (d.avisoSeguroDias !== undefined) mudou.avisoSeguroDias = opcao('avisoSeguroDias', 'Renovação do seguro', OPCOES_DO_SEGURO);
  if (d.consumoAcima !== undefined) mudou.consumoAcima = opcao('consumoAcima', 'Consumo fora do normal', [...OPCOES_DO_CONSUMO, null]);
  if (d.gerenteManda !== undefined) mudou.gerenteManda = exigirBooleano(d.gerenteManda, 'gerenteManda');
  return mudou;
}

/** Grava só as colunas que vieram. Sem mudança, não grava nada. */
export async function gravarAjustes(db: any, user: AuthUser, mudou: Partial<AjustesDoLeitor>): Promise<void> {
  const campos = CAMPOS.filter((c) => mudou[c] !== undefined);
  if (!campos.length) return;
  const virgula = sql`, `;
  await db.execute(sql`
    insert into vencimento_leitura_ajuste (tenant_id, ${sql.raw(campos.map((c) => COLUNA[c]).join(', '))}, atualizado_por, atualizado_por_nome)
    values (${user.tenantId}::uuid, ${sql.join(
      campos.map((c) => sql`${mudou[c]}`),
      virgula,
    )}, ${idDoAutor(user)}::uuid, ${nomeDoAutor(user)})
    on conflict (tenant_id) do update
       set ${sql.raw(campos.map((c) => `${COLUNA[c]} = excluded.${COLUNA[c]}`).join(', '))},
           atualizado_em = clock_timestamp(), atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome`);
}
