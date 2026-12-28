import { sql } from 'drizzle-orm';
import { naLoja } from '../dados-da-loja/dados.frases';
import { CasoDoBanco, lerCasos } from './casos.leitura';
import { linhas, listaPg, lojasVisiveis, type Executor } from './fiscalizacao.comum';
import { nomeDoOrgao, type OutrasVezes } from './fiscalizacao.frases';
import type { DiasDeFolga } from './fiscalizacao.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS OUTRAS VEZES (QF-5): o que se sabe para a visita que só orienta. O porte da empresa, a última vez deste órgão nesta loja e o último auto dele em outra
// loja. O que o Regem não sabe fica `null`, e a tela diz "a confirmar": nunca afirma que a loja tem, ou não tem, o direito.

/** Simples (1), Simples acima do sublimite (2) e MEI (4): micro ou pequena empresa. O regime normal (3) não diz o porte. */
const PEQUENAS: readonly number[] = [1, 2, 4];

/** O mesmo órgão. O que não está na lista se compara pelo nome escrito. */
const mesmoOrgao = (a: CasoDoBanco, b: Pick<CasoDoBanco, 'orgao' | 'orgaoNome'>): boolean =>
  a.orgao === b.orgao && (a.orgao !== 'outro' || nomeDoOrgao(a).toLowerCase() === nomeDoOrgao(b).toLowerCase());

/** O dia em que o papel chegou, ou o da visita; sem ninguém ter dito, o dia em que ele entrou no Regem. */
const foiEm = (c: CasoDoBanco, fuso: string | null): string => c.recebidoDia ?? naLoja(c.entrouEm, fuso).dia;
const oUltimo = (dias: readonly string[]): string | null => [...dias].sort().pop() ?? null;

/** Lê todas as lojas da empresa, mesmo com uma só no seletor: a repetição em outra loja conta contra esta. */
export async function outrasVezes(ex: Executor, tenantId: string, c: CasoDoBanco, folga: DiasDeFolga, agora: Date): Promise<OutrasVezes> {
  const lojas = await lojasVisiveis(ex, { tenantId, categoria: 'presidente' }, null);
  const fuso = new Map(lojas.map((l) => [l.id, l.fuso]));
  const dia = (x: CasoDoBanco): string => foiEm(x, fuso.get(x.lojaId) ?? null);
  const { casos } = await lerCasos(ex, tenantId, { lojas, folga, agora });
  const antes = casos.filter((x) => x.id !== c.id && mesmoOrgao(x, c) && dia(x) < dia(c));
  const visitas = linhas(
    await ex.execute(sql`
      select v.comecou_em as em from fiscalizacao_visita v
       where v.tenant_id = ${tenantId}::uuid and v.unidade_id = ${c.lojaId}::uuid and v.orgao = ${c.orgao} and v.orgao <> 'outro' and v.terminou_como in ('papel', 'orientou')
         and v.id is distinct from ${c.visitaId}::uuid`),
  ).map((v) => naLoja(new Date(v.em), fuso.get(c.lojaId) ?? null).dia);
  const emOutra = antes.filter((x) => x.lojaId !== c.lojaId && x.tipo === 'auto' && x.papel !== 'sem_papel').sort((a, b) => (dia(a) < dia(b) ? 1 : dia(a) > dia(b) ? -1 : a.id < b.id ? -1 : 1))[0];
  return {
    pequena: await ehPequena(ex, tenantId, c.lojaId, lojas.length === 1),
    nestaLoja: oUltimo([...antes.filter((x) => x.lojaId === c.lojaId).map(dia), ...visitas.filter((d) => d < dia(c))]),
    emOutra: emOutra ? { loja: emOutra.loja, dia: dia(emOutra) } : null,
  };
}

/** Pelo regime do cadastro fiscal da loja; na empresa de uma loja só, o da empresa inteira serve. Sem cadastro, o Regem não sabe. */
async function ehPequena(ex: Executor, tenantId: string, lojaId: string, unica: boolean): Promise<boolean | null> {
  const [f] = linhas(
    await ex.execute(sql`
      select f.crt from fiscal_config f
       where f.tenant_id = ${tenantId}::uuid and (f.unidade_id = any(${listaPg([lojaId])}::uuid[]) ${unica ? sql`or f.unidade_id is null` : sql``})
         and nullif(btrim(f.cnpj), '') is not null
       order by (f.unidade_id is null), f.id limit 1`),
  );
  return f && PEQUENAS.includes(Number(f.crt)) ? true : null;
}
