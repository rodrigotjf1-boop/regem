import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import type { DrizzleDB } from '../../db/drizzle.module';
import { estaVelho, situacaoDaLoja, type MarketingDaLojaLido, type ResumoGuardado, type SituacaoDoMarketing } from '../mister/mister-marketing';
import { lerMarketingDasLojas } from '../mister/mister-marketing.leitura';
import { diasEntre } from '../perfil-cliente/calendario-regra';
import { contaDaVerba, custoPorPedido } from './campanhas.contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ANÚNCIO PAGO, SÓ DE LEITURA (CV-9): o que o Liame já mandou no resumo dele. Daqui nada se pergunta à Meta nem ao Google, e nada se muda: quem
// muda a verba ou pausa é o presidente, no Liame. O gasto que ele manda é o da campanha inteira, desde que ela entrou no ar até a hora do resumo.

export type Anuncio = {
  nome: string; situacao: 'no_ar' | 'pausada' | 'terminou' | 'outra'; desde: string; fim: string | null; link: string | null;
  /** Em centavos. A verba é nula quando o anúncio não tem dia para acabar. */
  verba: number | null; gasto: number; pedidos: number | null; porPedido: number | null;
  /** Dias inteiros no ar, até a véspera do resumo. */
  dias: number;
  /** O dia em que a verba acaba, só quando é antes do fim; o que sobra no fim; e quanto dá para gastar por dia daqui até lá. */
  acabaEm: string | null; sobraNoFim: number | null; porDia: number | null;
};
export type AnunciosDaLoja = {
  id: string; nome: string; situacao: SituacaoDoMarketing;
  /** O dia do resumo que se leu, e se ele já é velho demais para dizer o ritmo. */
  lidoEm: string | null; velho: boolean; anuncios: Anuncio[];
};
type Loja = { id: string; nome: string; fuso: string | null };

const inteiro = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const dia = (v: unknown): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);
const SITUACOES = ['no_ar', 'pausada', 'terminou'] as const;

/** Uma linha do resumo. Sem o nome ou o começo, não há o que dizer dela. */
export function lerAnuncio(i: any, noDia: string, velho: boolean): Anuncio | null {
  const desde = dia(i?.inicio);
  const nome = typeof i?.nome === 'string' ? i.nome.trim() : '';
  if (!nome || !desde) return null;
  const fim = dia(i.fim);
  const gasto = inteiro(i.verba_gasta_centavos) ?? 0;
  const verba = fim ? inteiro(i.verba_planejada_centavos) : null;
  const pedidos = inteiro(i.pedidos);
  const situacao = SITUACOES.find((s) => s === i.situacao) ?? 'outra';
  // O dia do resumo ainda não acabou: o ritmo sai dos dias inteiros, até a véspera.
  const vespera = somarDias(noDia, -1);
  const dias = Math.max(0, diasEntre(desde, vespera) + 1);
  const conta = situacao === 'no_ar' && !velho && verba && fim && fim >= vespera && dias > 0 ? contaDaVerba({ verba, gasto, diasCorridos: dias, diasQueFaltam: diasEntre(vespera, fim) }) : null;
  return {
    nome, situacao, desde, fim, link: typeof i.link === 'string' && i.link.startsWith('https://') ? i.link : null, verba, gasto, pedidos, porPedido: custoPorPedido(gasto, pedidos), dias,
    acabaEm: conta?.acabaAntes && conta.acabaEmDias !== null ? somarDias(vespera, conta.acabaEmDias) : null, sobraNoFim: conta?.acabaEmDias != null ? conta.sobra : null, porDia: conta?.porDiaDaqui ?? null,
  };
}

/** O resumo mais novo que traz as campanhas: o da semana ou o do dia. */
function comCampanhas(l: Pick<MarketingDaLojaLido, 'semana' | 'dia'>): ResumoGuardado | null {
  const servem = [l.semana, l.dia].filter((r): r is ResumoGuardado => !!r && Array.isArray((r.blocos as any)?.campanhas?.itens));
  return servem.sort((a, b) => b.geradoEm.getTime() - a.geradoEm.getTime())[0] ?? null;
}

export async function lerAnuncios(db: DrizzleDB, tenantId: string, lojas: readonly Loja[], agora: number): Promise<AnunciosDaLoja[]> {
  const lidas = await lerMarketingDasLojas(db, tenantId, lojas.map((l) => ({ id: l.id, nome: l.nome })));
  return lidas.map((l) => {
    const r = comCampanhas(l);
    const fuso = lojas.find((x) => x.id === l.unidadeId)?.fuso ?? null;
    const lidoEm = r ? dataNoFusoDaLoja(r.geradoEm, fuso) : null;
    const velho = !!r && estaVelho(r.tipo, r.geradoEm, new Date(agora));
    const itens: any[] = r ? (r.blocos as any).campanhas.itens : [];
    return { id: l.unidadeId, nome: l.loja, situacao: situacaoDaLoja(l), lidoEm, velho, anuncios: lidoEm ? itens.flatMap((i) => lerAnuncio(i, lidoEm, velho) ?? []) : [] };
  });
}
