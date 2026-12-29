// A GORJETA DO MÊS: a taxa de serviço e a parte de cada pessoa, do mês que cada loja fechou em Pessoas › Prazos e sindicato › Gorjeta. Do mês
// fechado vale o retrato: a venda ou a batida corrigida depois não muda o que já se dividiu. A loja que ainda não fechou entra só com a taxa das
// vendas dela e com o que falta.
import { dataNoFuso } from '../../../common/data';
import { regraEscrita } from '../../prazos-pessoas/gorjeta/gorjeta-na-tela';
import { lerFechados, lerPartes, lerRegras } from '../../prazos-pessoas/gorjeta/gorjeta.leitura';
import { NA_GORJETA } from '../../prazos-pessoas/gorjeta/regras-da-gorjeta';
import { lerTaxaDoMes } from '../../prazos-pessoas/gorjeta/taxa-do-mes.leitura';
import { prazosDasPessoasDisponivel } from '../../prazos-pessoas/prazos-pessoas.comum';
import type { FatosGorjeta, GorjetaAberta } from '../pacote.fatos';
import type { OndeFica } from '../pacote.textos';
import { ligada, naoLigada, SEM_LOJA, type Executor, type Lida, type Recorte } from './comum';

export async function lerGorjeta(ex: Executor, r: Recorte): Promise<Lida<FatosGorjeta & { onde: OndeFica | null }>> {
  if (!prazosDasPessoasDisponivel()) return naoLigada('A divisão da gorjeta ainda não é feita no Regem', null);
  const taxa = await lerTaxaDoMes(ex, r);
  const { fechados } = await lerFechados(ex, r.tenantId, r.mes);
  const regras = await lerRegras(ex, r.tenantId);

  const fechadas = r.lojas.flatMap((loja) => {
    const f = fechados.get(loja.id);
    return f ? [{ loja, f }] : [];
  });
  const porFechar = taxa.filter((t) => t.total > 0 && t.loja.id !== SEM_LOJA.id && !fechados.has(t.loja.id));
  const abertas = porFechar.map((t): GorjetaAberta => ({ loja: t.loja, falta: regras.has(t.loja.id) ? 'fechar' : 'regra' }));
  if (!fechadas.length && abertas.length && abertas.every((a) => a.falta === 'regra')) return naoLigada('A loja ainda não disse como divide a gorjeta', NA_GORJETA);

  const partes = await lerPartes(ex, r.tenantId, fechadas.map((x) => x.f.id));
  const semLoja = taxa.find((t) => t.loja.id === SEM_LOJA.id)?.total ?? 0;
  return ligada({
    taxaDeServico: fechadas.reduce((s, { f }) => s + f.total, 0) + porFechar.reduce((s, t) => s + t.total, 0) + semLoja,
    fechada: !abertas.length,
    pessoas: fechadas.flatMap(({ loja, f }) => partes.get(f.id)!.dentro.map((p) => ({ id: p.id, nome: p.nome, loja, centavos: p.centavos ?? 0 }))),
    porLoja: fechadas.map(({ loja, f }) => ({
      loja, regra: regraEscrita(f.regra), total: f.total, fica: f.fica, dividido: f.dividido, pessoas: f.pessoas, dia: dataNoFuso(new Date(f.em)), por: f.por,
    })),
    abertas, semLoja, onde: NA_GORJETA,
  });
}
