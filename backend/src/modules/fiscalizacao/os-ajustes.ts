import { sql } from 'drizzle-orm';
import { linhas, type Executor } from './fiscalizacao.comum';
import { FOLGAS_DA_CONTADORA, FOLGAS_DO_ADVOGADO, FOLGA_DE_FABRICA, type DiasDeFolga } from './fiscalizacao.regras';

// OS AJUSTES que valem agora, um por empresa (mig 633). A lista, a gaveta, o papel em Vencimentos e o aviso leem por aqui.
//
// O que não se muda por aqui: os dois avisos ao presidente, que se ligam em Mister › Avisos e relatórios (`os-avisos.ts` diz como estão); o prazo que vale, que é sempre o
// do papel; e o que o gerente nunca recebe: o auto, o valor da multa e a defesa.

export interface OsAjustes extends DiasDeFolga {
  /** Deixar pronta a mensagem ao advogado quando o fiscal chega. Quem manda é a pessoa. */
  avisarAdvogado: boolean;
  /** O gerente abre os papéis da lista para mostrar ao fiscal. Contrato e seguro, nunca. */
  gerentePapeis: boolean;
  /** Lembrar de fotografar o que ele olhar. */
  lembrarFotos: boolean;
  /** O gerente vê as visitas da loja dele, sem o papel. */
  gerenteVisitas: boolean;
}
export const DE_FABRICA: OsAjustes = { ...FOLGA_DE_FABRICA, avisarAdvogado: false, gerentePapeis: true, lembrarFotos: true, gerenteVisitas: true };

export interface AjustesLidos extends OsAjustes {
  versao: number;
  /** Quem mexeu por último, e quando; ninguém ainda, `null`. */
  quem: string | null;
  em: Date | null;
}

const umDos = (v: unknown, lista: readonly number[], padrao: number): number => (lista.includes(Number(v)) ? Number(v) : padrao);

/** Sem a linha, os de fábrica, na versão 1: a mesma de quando ninguém mexeu ainda. */
export async function lerAjustes(ex: Executor, tenantId: string): Promise<AjustesLidos> {
  const [l] = linhas(
    await ex.execute(sql`
      select dias_advogado as advogado, dias_contadora as contadora, avisar_advogado as "avisarAdvogado", gerente_papeis as "gerentePapeis", lembrar_fotos as "lembrarFotos",
             gerente_visitas as "gerenteVisitas", versao, quem_id is not null as mexeram, quem_nome as quem, updated_at as em
        from fiscalizacao_ajuste where tenant_id = ${tenantId}::uuid`),
  );
  if (!l) return { ...DE_FABRICA, versao: 1, quem: null, em: null };
  return {
    advogado: umDos(l.advogado, FOLGAS_DO_ADVOGADO, DE_FABRICA.advogado), contadora: umDos(l.contadora, FOLGAS_DA_CONTADORA, DE_FABRICA.contadora),
    avisarAdvogado: l.avisarAdvogado === true, gerentePapeis: l.gerentePapeis === true, lembrarFotos: l.lembrarFotos === true, gerenteVisitas: l.gerenteVisitas === true,
    versao: Number(l.versao), quem: l.mexeram ? (l.quem ?? null) : null, em: l.mexeram ? new Date(l.em) : null,
  };
}
