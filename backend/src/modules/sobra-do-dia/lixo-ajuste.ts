import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { quantoPrepararLigado } from '../../common/quanto-preparar';
import { linhas, semTabela, type Executor } from '../compras-prontas/compras-prontas.comum';

// OS AJUSTES DO LIXO (mig 673), e se a pergunta do fim do dia e a doação aparecem NESTA instalação. Nas duas pontas.
//
// Na nuvem, quem liga é a mesma chave do quanto preparar. No computador do Regem na loja, é o ajuste `naLoja` da empresa, que o presidente liga
// e desce no sincronismo. Sem um nem outro, o Desperdício e as Validades são os de sempre, e nada daqui lê mais nada.

export type AjusteDoLixo = {
  /** Perguntar no fim do dia o que sobrou. */
  perguntar: boolean;
  /** Avisar o que vence em até 1, 2 ou 3 dias. */
  diasAntes: number;
  /** Oferecer a doação. */
  doar: boolean;
  /** A pergunta e a doação também no computador do Regem na loja. */
  naLoja: boolean;
};
export const LIXO_DE_FABRICA: Readonly<AjusteDoLixo> = { perguntar: true, diasAntes: 2, doar: true, naLoja: false };

/** O da empresa; sem linha, o de fábrica. Sem a tabela (a loja que ainda não atualizou), também. */
export async function lerAjusteDoLixo(ex: Executor, tenantId: string): Promise<AjusteDoLixo & { versao: number }> {
  try {
    const [l] = linhas(await ex.execute(sql`select perguntar, dias_antes, doar, na_loja, versao from lixo_ajuste where tenant_id = ${tenantId}::uuid and id = ${tenantId}::uuid`));
    if (l) return { perguntar: l.perguntar === true, diasAntes: Number(l.dias_antes), doar: l.doar === true, naLoja: l.na_loja === true, versao: Number(l.versao) };
  } catch (e) {
    if (!semTabela(e)) throw e;
  }
  return { ...LIXO_DE_FABRICA, versao: 0 };
}

export type LixoAqui = { existe: boolean; perguntar: boolean; doar: boolean };
/** A régua única das duas pontas. */
export const lixoAqui = (a: Pick<AjusteDoLixo, 'perguntar' | 'doar' | 'naLoja'>): LixoAqui => {
  const existe = ehServidorLocal() ? a.naLoja : quantoPrepararLigado();
  return { existe, perguntar: existe && a.perguntar, doar: existe && a.doar };
};
/** Na nuvem sem a chave, nem o ajuste se lê. */
export async function lerLixoAqui(ex: Executor, tenantId: string): Promise<LixoAqui> {
  if (!ehServidorLocal() && !quantoPrepararLigado()) return { existe: false, perguntar: false, doar: false };
  return lixoAqui(await lerAjusteDoLixo(ex, tenantId));
}
