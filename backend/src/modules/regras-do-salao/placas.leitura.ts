import { sql } from 'drizzle-orm';
import type { LojaNoSalao } from './base-do-salao.service';
import { type Faz, fraseDaFoto, ORDEM_DAS_PLACAS, type Placa, type PlacaNaLoja, PLACAS, proximaFoto, situacaoDaPlaca, type SituacaoDaPlaca, valeParaALoja } from './contas-do-salao';
import { precoMudou, precosDasFotos, precosDeAgora } from './papel-da-porta';
import { ehCerta } from './regra-daqui';
import { emMicros, linhas, listaPg, type Executor } from './salao.comum';

// AS PLACAS DE CADA LOJA, prontas para a lista, a gaveta, a noite de show e quem mais perguntar (a pasta do fiscal lê `placasDasLojas`). Só lê.

export interface FotoGuardada {
  id: string;
  placa: string;
  ref: string | null;
  dia: string;
  /** O instante, em ISO. */
  em: string;
  porNome: string | null;
  velhaMotivo: string | null;
  tirada: boolean;
}
export interface PlacaNaTela {
  placa: string;
  lojaId: string;
  loja: string;
  nome: string;
  onde: string;
  situacao: SituacaoDaPlaca;
  /** As duas linhas da coluna "A foto". */
  linhas: [string, string];
  foto: { id: string; dia: string; proxima: string } | null;
}

const COLUNAS = sql`id::text as id, unidade_id::text as "lojaId", placa, foto_ref as ref, to_char(dia, 'YYYY-MM-DD') as dia,
  ${emMicros(sql`criado_em`)} as em, por_nome as "porNome", velha_motivo as "velhaMotivo", (tirada_em is not null) as tirada`;
const daLinha = (l: Record<string, unknown>): FotoGuardada => ({
  id: String(l.id), placa: String(l.placa), ref: (l.ref as string | null) ?? null, dia: String(l.dia), em: String(l.em), porNome: (l.porNome as string | null) ?? null,
  velhaMotivo: (l.velhaMotivo as string | null) ?? null, tirada: l.tirada === true,
});

/** A foto que vale de cada placa: a mais nova que ninguém tirou. */
export async function fotosQueValem(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<Map<string, FotoGuardada>> {
  if (!lojas.length) return new Map();
  const lidas = linhas(
    await ex.execute(sql`
      select distinct on (unidade_id, placa) ${COLUNAS} from salao_placa_foto
       where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojas)}::uuid[]) and tirada_em is null
       order by unidade_id, placa, ordem desc`),
  );
  return new Map(lidas.map((l) => [`${l.placa}:${l.lojaId}`, daLinha(l)]));
}

/** As fotos da placa, da mais nova para a mais velha: a gaveta mostra as últimas. */
export async function fotosDaPlaca(ex: Executor, tenantId: string, loja: string, placa: string, quantas: number): Promise<FotoGuardada[]> {
  return linhas(
    await ex.execute(sql`select ${COLUNAS} from salao_placa_foto where tenant_id = ${tenantId}::uuid and unidade_id = ${loja}::uuid and placa = ${placa} order by ordem desc limit ${quantas}`),
  ).map(daLinha);
}

/** O que a conta da placa pergunta, com o preço do papel já comparado. */
export interface PlacaLida {
  p: Placa;
  loja: LojaNoSalao;
  foto: FotoGuardada | null;
  naLoja: PlacaNaLoja;
}

/** As placas que valem para cada loja: as que o lugar dela pede (também a regra em conferência) e que têm a ver com o que ela faz. */
export async function lerPlacas(ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[]): Promise<PlacaLida[]> {
  const contadas = lojas.filter((l) => l.config.respostas);
  const fotos = await fotosQueValem(ex, tenantId, contadas.map((l) => l.id));
  const lidas = contadas.flatMap((loja) =>
    PLACAS.filter((p) => valeParaALoja(p, loja.config.respostas!)).flatMap((p) => {
      const regra = loja.regra(p.regra);
      return regra ? [{ p, loja, regra, foto: fotos.get(`${p.id}:${loja.id}`) ?? null }] : [];
    }),
  );
  const doPapel = lidas.flatMap((x) => (x.p.folha && x.foto && x.loja.config.avisarPreco ? [{ id: x.foto.id, folha: x.p.folha, em: x.foto.em }] : []));
  const papeis = await precosDasFotos(ex, tenantId, doPapel);
  const agora = await precosDeAgora(ex, tenantId, papeis.values());
  return lidas.map(({ p, loja, regra, foto }) => ({
    p, loja, foto,
    naLoja: {
      certa: ehCerta(regra),
      foto: foto?.dia ?? null,
      velha: foto?.velhaMotivo ?? (foto && precoMudou(papeis.get(foto.id), agora) ? 'O papel está com um preço antigo' : null),
      reformaEm: loja.config.reformaEm,
      meses: loja.config.fotoMeses,
    },
  }));
}

export function placaNaTela(x: PlacaLida): PlacaNaTela {
  return {
    placa: x.p.id, lojaId: x.loja.id, loja: x.loja.nome, nome: x.p.nome, onde: x.p.onde, situacao: situacaoDaPlaca(x.naLoja, x.loja.hoje), linhas: fraseDaFoto(x.naLoja, x.loja.hoje),
    foto: x.foto ? { id: x.foto.id, dia: x.foto.dia, proxima: proximaFoto(x.foto.dia, x.naLoja.meses) } : null,
  };
}

/** As placas de cada loja, o que falta primeiro; na mesma situação, a ordem do desenho e a da loja. */
export async function placasDasLojas(ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[]): Promise<PlacaNaTela[]> {
  const ordem = (x: PlacaNaTela) => PLACAS.findIndex((p) => p.id === x.placa) * 1000 + lojas.findIndex((l) => l.id === x.lojaId);
  return (await lerPlacas(ex, tenantId, lojas)).map(placaNaTela).sort((a, b) => ORDEM_DAS_PLACAS[a.situacao] - ORDEM_DAS_PLACAS[b.situacao] || ordem(a) - ordem(b));
}

const SO_PARA: Record<Faz, string> = {
  bebida: 'Só para quem vende bebida alcoólica',
  musica: 'Só para quem tem música ao vivo',
  varanda: 'Só para quem tem varanda ou mesa na calçada',
  quilo: 'Só para quem vende comida a quilo',
  ingresso: 'Só para quem vende ingresso',
};
/** O cartão "O que não vale para vocês": o que a cidade pede de quem faz outra coisa, em nenhuma das lojas mostradas. */
export function oQueNaoVale(lojas: readonly LojaNoSalao[]): { placa: string; nome: string; porque: string }[] {
  const contadas = lojas.filter((l) => l.config.respostas);
  if (!contadas.length) return [];
  return PLACAS.filter((p) => p.so && contadas.every((l) => !valeParaALoja(p, l.config.respostas!)) && contadas.some((l) => l.regra(p.regra))).map((p) => ({
    placa: p.id, nome: p.nome, porque: SO_PARA[p.so!],
  }));
}
