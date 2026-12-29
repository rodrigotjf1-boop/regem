import { sql } from 'drizzle-orm';
import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import { diaInteiro } from '../cozinha/cozinha-textos';
import { emMs, linhas, versaoDoQueViu, type Executor } from './alimentos.comum';
import { plural } from './equipe-contas';

// AS PIAS DE LAVAR AS MÃOS (fase S3): cada uma com a foto do cartaz colado. A pia sem a foto é a que falta: o cartaz em si a loja imprime
// pelo Regem (`cartaz-pdf.ts`).

export interface PiaLida {
  id: string;
  nome: string;
  fotoRef: string | null;
  fotoEm: number | null;
  por: string | null;
  /** O que a pessoa viu (V141). */
  versao: string;
}

export async function lerPias(ex: Executor, tenantId: string, lojaId: string, travada?: string): Promise<PiaLida[]> {
  return linhas(
    await ex.execute(sql`
      select id::text as id, nome, foto_ref as "fotoRef", ${emMs(sql`foto_em`)} as "fotoEm", foto_por_nome as por
        from alimentos_pia where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and tirada_em is null ${travada ? sql`and id = ${travada}::uuid for update` : sql`order by criada_em, id`}`),
  ).map((l) => {
    const p = { id: String(l.id), nome: String(l.nome), fotoRef: l.fotoRef ?? null, fotoEm: l.fotoEm === null || l.fotoEm === undefined ? null : Number(l.fotoEm), por: l.por ?? null };
    return { ...p, versao: versaoDoQueViu([p.id, p.nome, p.fotoRef, p.fotoEm]) };
  });
}

export interface PiasNaTela {
  /** "2 de 3 pias com a foto". */
  texto: string;
  situacao: 'ok' | 'falta';
  /** "Falta 1", "Em dia", "Falta dizer". */
  chip: string;
  lista: { id: string; nome: string; foto: string | null; texto: string; versao: string }[];
}
export function piasNaTela(pias: readonly PiaLida[], relogio: RelogioDaLoja): PiasNaTela {
  const sem = pias.filter((p) => !p.fotoRef).length;
  return {
    texto: pias.length ? `${pias.length - sem} de ${plural(pias.length, 'pia', 'pias')} com a foto` : 'Diga quantas pias de lavar as mãos a loja tem',
    situacao: pias.length && !sem ? 'ok' : 'falta',
    chip: !pias.length ? 'Falta dizer' : sem ? `${sem === 1 ? 'Falta' : 'Faltam'} ${sem}` : 'Em dia',
    lista: pias.map((p) => ({
      id: p.id, nome: p.nome, foto: p.fotoRef, texto: p.fotoEm ? `Foto de ${diaInteiro(relogio.dia(p.fotoEm))}${p.por ? `, por ${p.por}` : ''}` : 'Sem a foto do cartaz colado', versao: p.versao,
    })),
  };
}
