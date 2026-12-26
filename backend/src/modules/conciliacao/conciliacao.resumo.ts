import { dataNoFuso, horaNoFuso } from '../../common/data';
import { escaparHtml, type EmailPronto } from '../../common/email-a-diretoria';
import type { Canal, TipoDoAjuste } from './conciliacao.regras';
import { dm, dma, mesEscrito, quantos, reais, ROTULO_DO_CANAL } from './conciliacao.textos';

// O RESUMO DO MÊS FECHADO À CONTABILIDADE (CN-18): só os totais por canal e as diferenças. O extrato, os pedidos e o motivo que a pessoa
// escreveu não saem do Regem. Funções puras: quem manda é `conciliacao-resumo.service.ts`.

/** Quanto se espera antes de cada tentativa, em minutos. A última sai uns três dias depois do fechamento. */
export const ESPERAS_MIN: readonly number[] = [0, 5, 30, 120, 360, 720, 1440, 1440];

/** O que tirou da conta: a diferença que a pessoa aceitou, pelo tipo dela, ou o desconto que quem paga explicou. */
export type TipoDaDiferenca = TipoDoAjuste | 'exp' | 'falta';
const ROTULO_DA_DIFERENCA: Record<TipoDaDiferenca, string> = {
  retido: 'Retido por quem paga',
  nao_caiu: 'Repasse que não caiu',
  golpe: 'Pix devolvido por suspeita de golpe',
  taxa: 'Taxa acima do combinado',
  diferenca: 'Diferença no repasse',
  exp: 'Desconto explicado por quem paga',
  falta: 'Sem explicação',
};
export const DIFERENCAS = Object.keys(ROTULO_DA_DIFERENCA) as TipoDaDiferenca[];

export interface ResumoDoMes {
  empresa: string;
  mes: string;
  /** O dia em que fechou. */
  fechadoEm: string;
  recebiveis: number;
  deviaCentavos: number;
  caiuCentavos: number;
  canais: { canal: Canal; deviaCentavos: number; caiuCentavos: number }[];
  /** Positivo: caiu a menos. */
  diferencas: { tipo: TipoDaDiferenca; quantas: number; centavos: number }[];
  /** O dia do resumo que este substitui: o mês foi reaberto e fechado de novo. */
  noLugarDo: string | null;
}

export function emailDoResumo(r: ResumoDoMes): EmailPronto {
  const empresa = r.empresa.replace(/\s+/g, ' ').trim();
  const mes = `${mesEscrito(r.mes)} de ${r.mes.slice(0, 4)}`;
  const dif = r.caiuCentavos - r.deviaCentavos;
  const abre = `${empresa} conciliou ${mes} com o extrato do banco e fechou o mês em ${dma(r.fechadoEm)}.${r.noLugarDo ? ` O mês foi reaberto: este resumo vale no lugar do que foi em ${dma(r.noLugarDo)}.` : ''}`;
  const conta = `${quantos(r.recebiveis, 'recebível', 'recebíveis')}: ${reais(r.deviaCentavos)} deviam cair e ${reais(r.caiuCentavos)} caíram. ${dif ? `A diferença é de ${reais(dif)}.` : 'Não há diferença.'}`;
  const fecha = 'Aqui vão só os totais. O extrato do banco não vai neste resumo: para o detalhe, fale com a empresa.';
  const canais = r.canais.map((c) => [ROTULO_DO_CANAL[c.canal], reais(c.deviaCentavos), reais(c.caiuCentavos)] as const);
  const difs = r.diferencas.filter((d) => d.centavos !== 0).map((d) => [ROTULO_DA_DIFERENCA[d.tipo], String(d.quantas), reais(-d.centavos)] as const);

  const texto = [
    abre,
    conta,
    ['Por canal', ...canais.map(([canal, devia, caiu]) => `- ${canal}: devia cair ${devia}, caiu ${caiu}`)].join('\n'),
    ...(difs.length ? [['A diferença', ...difs.map(([que, n, valor]) => `- ${que} (${n}): ${valor}`)].join('\n')] : []),
    fecha,
    `Enviado pelo Regem a pedido de ${empresa}.`,
  ].join('\n\n');

  const celula = (t: string, valor = false) => `<td style="padding:6px 12px 6px 0;border-bottom:1px solid #dfe5ec;${valor ? 'text-align:right;white-space:nowrap' : ''}">${escaparHtml(t)}</td>`;
  const titulos = (ts: readonly string[]) => `<tr>${ts.map((t, i) => `<th style="padding:6px 12px 6px 0;border-bottom:2px solid #0f2230;text-align:${i ? 'right' : 'left'}">${escaparHtml(t)}</th>`).join('')}</tr>`;
  const tabela = (cabeca: readonly string[], linhas: readonly (readonly string[])[]) =>
    `<table role="presentation" style="border-collapse:collapse;width:100%;font-size:14px;margin:0 0 20px">${titulos(cabeca)}${linhas.map((l) => `<tr>${l.map((t, i) => celula(t, i > 0)).join('')}</tr>`).join('')}</table>`;
  const p = (t: string) => `<p style="margin:0 0 16px">${escaparHtml(t)}</p>`;
  const html =
    '<div style="font-family:Helvetica,Arial,sans-serif;color:#0f2230;font-size:15px;line-height:1.5;max-width:560px">' +
    p(abre) +
    p(conta) +
    tabela(['Por canal', 'Devia cair', 'Caiu'], canais) +
    (difs.length ? tabela(['A diferença', 'Quantas', 'Valor'], difs) : '') +
    p(fecha) +
    `<p style="margin:0;color:#5b6b7d;font-size:12px">${escaparHtml(`Enviado pelo Regem a pedido de ${empresa}.`)}</p></div>`;

  return { assunto: `${empresa}: conciliação de ${mes}`, html, texto };
}

/** Como está o resumo de um mês fechado, para a tela. Nulo = ele não vai. */
export function comoEstaOResumo(r: { para: string; em: string | null; tentativas: number } | null): { situacao: 'enviado' | 'na_fila' | 'nao_saiu'; texto: string } | null {
  if (!r) return null;
  if (r.em) {
    const saiu = new Date(r.em);
    return { situacao: 'enviado', texto: `O resumo foi para ${r.para} em ${dm(dataNoFuso(saiu))}, às ${horaNoFuso(saiu)}.` };
  }
  if (r.tentativas >= ESPERAS_MIN.length)
    return { situacao: 'nao_saiu', texto: `O resumo para ${r.para} não saiu. Para tentar outra vez, desligue e ligue de novo o resumo à contabilidade, em Ajustes.` };
  return { situacao: 'na_fila', texto: r.tentativas ? `O resumo para ${r.para} ainda não saiu. O Regem tenta de novo sozinho.` : `O resumo está saindo para ${r.para}.` };
}
