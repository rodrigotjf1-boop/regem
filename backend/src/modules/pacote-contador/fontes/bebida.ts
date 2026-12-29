// A BEBIDA DE REVENDA: refrigerante, energético e cerveja, que saem com o PIS e a Cofins já pagos pelo fabricante. A venda de cada produto é a
// de Relatórios › Itens (`rankingProdutos`) e a regra de qual bebida conta é a da conferência fiscal, pelo código de cada uma.
import { sql } from 'drizzle-orm';
import { paraCentavos } from '../../../util/dinheiro';
import { situacaoDaBebida } from '../../fiscal-conferencia/fiscal-conferencia.bebida';
import type { RelatoriosService } from '../../relatorios/relatorios.service';
import type { Bebida, FatosBebida, Loja } from '../pacote.fatos';
import { primeiroDiaDoMes, ultimoDiaDoMes } from '../pacote.prazos';
import { ligada, linhas, listaPg, SEM_LOJA, texto, type Executor, type Lida, type Recorte } from './comum';

type Vendido = { produtoId: string | null; descricao: string; quantidade: number; centavos: number };

/** `temSemLoja`: houve venda gravada sem loja no mês, pela leitura das vendas. */
export async function lerBebida(relatorios: Pick<RelatoriosService, 'rankingProdutos'>, ex: Executor, r: Recorte, temSemLoja: boolean): Promise<Lida<FatosBebida>> {
  const vendidos = async (loja: string | null): Promise<Vendido[]> =>
    (await relatorios.rankingProdutos(r.tenantId, primeiroDiaDoMes(r.mes), ultimoDiaDoMes(r.mes), true, loja)).itens.map((i): Vendido => ({
      produtoId: i.produtoId, descricao: String(i.descricao ?? ''), quantidade: i.qtd, centavos: paraCentavos(i.faturamento),
    }));

  const porLoja: { loja: Loja; itens: Vendido[] }[] = [];
  if (r.lojas.length === 1) porLoja.push({ loja: r.lojas[0], itens: await vendidos(r.loja) });
  else for (const loja of r.lojas) porLoja.push({ loja, itens: await vendidos(loja.id) });
  if (temSemLoja && r.lojas.length > 1) porLoja.push({ loja: SEM_LOJA, itens: oQueSobra(await vendidos(null), porLoja.flatMap((l) => l.itens)) });

  const ids = [...new Set(porLoja.flatMap((l) => l.itens.flatMap((i) => (i.produtoId ? [i.produtoId] : []))))];
  const cadastro = new Map(linhas(await ex.execute(sql`
    select id::text as id, nome, ncm from produto where tenant_id = ${r.tenantId}::uuid and id = any(${listaPg(ids)}::uuid[])`)).map((p) =>
    [String(p.id), { nome: String(p.nome ?? ''), ncm: (texto(p.ncm) ?? '').replace(/[^0-9]/g, '') }] as const));

  const itens = porLoja.flatMap(({ loja, itens: L }) => L.flatMap((i): Bebida[] => {
    const p = i.produtoId ? cadastro.get(i.produtoId) : undefined;
    return p && situacaoDaBebida(p.ncm) === 'perde' && (i.centavos || i.quantidade)
      ? [{ produtoId: i.produtoId!, nome: p.nome || i.descricao, ncm: p.ncm, lojaId: loja.id, loja: loja.nome, centavos: i.centavos, quantidade: i.quantidade }]
      : [];
  }));
  const semCodigo = new Set(porLoja.flatMap((l) => l.itens).filter((i) => !(i.produtoId && cadastro.get(i.produtoId)?.ncm)).map(chaveDoVendido));
  return ligada({ itens, semCodigo: semCodigo.size });
}

const chaveDoVendido = (i: Vendido): string => i.produtoId ?? `sem-produto:${i.descricao}`;

/** O que o total tem a mais que as lojas somadas: a venda gravada sem loja. O arredondamento de cada loja não vira sobra. */
function oQueSobra(total: readonly Vendido[], dasLojas: readonly Vendido[]): Vendido[] {
  return total.flatMap((t) => {
    const iguais = dasLojas.filter((x) => chaveDoVendido(x) === chaveDoVendido(t));
    const quantidade = Number((t.quantidade - iguais.reduce((s, x) => s + x.quantidade, 0)).toPrecision(12));
    return quantidade > 0 ? [{ ...t, quantidade, centavos: t.centavos - iguais.reduce((s, x) => s + x.centavos, 0) }] : [];
  });
}
