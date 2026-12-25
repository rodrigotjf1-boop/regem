import { somarMeses } from '../../vencimento-regras/vencimento-regras';
import { mudancaPorDia, type ConsumoDoMes } from './contas';
import { mesEmTexto, quantidadeEmTexto } from './ficha';
import type { TipoDeConsumo } from './leitor.regras';

// LEITOR DE DOCUMENTOS (LD4) — O CONSUMO CONTRA O NORMAL DA LOJA (LD-8). O normal é o mesmo mês do ano passado; sem ele, a média por
// dia dos meses anteriores, com pelo menos três. Sem nenhum dos dois não há o que comparar, e o Regem não diz nada. A MESMA conta serve
// à tela Vencimentos, ao "Para conferir" e ao aviso do Mister, sempre por dia de leitura: os meses têm tamanhos diferentes.

export const NOME_DO_CONSUMO: Readonly<Record<TipoDeConsumo, string>> = { luz: 'Luz', agua: 'Água', gas: 'Gás' };

/** O que olhar na loja. A conta só diz que o consumo mudou: nenhum aparelho é dado como culpado. */
export const VALE_OLHAR: Readonly<Record<TipoDeConsumo, string>> = {
  luz: 'Vale olhar a porta da câmara fria e o que fica ligado à noite.',
  agua: 'Vale olhar torneira, descarga e vazamento.',
  gas: 'Vale olhar a mangueira, o registro e o que fica aceso sem uso.',
};

/** Com o que um mês se compara. */
export interface BaseDoConsumo extends ConsumoDoMes {
  /** Quantos meses entraram na média. `null` = é o mesmo mês do ano passado. */
  media: number | null;
}

/** Menos do que isto não é o normal de ninguém: foi um mês diferente. */
export const MESES_NA_MEDIA = 3;
/** A média olha só para os meses de perto: o consumo do verão não é o normal do inverno. */
const PERTO = 6;
/** Até onde a comparação pode olhar para trás. */
export const MESES_DA_BASE = 12;

/** O normal deste mês, entre os consumos guardados da mesma loja. Só entra o que foi medido na mesma medida. */
export function baseDoConsumo(agora: ConsumoDoMes, guardados: readonly ConsumoDoMes[]): BaseDoConsumo | null {
  const iguais = guardados.filter((c) => c.tipo === agora.tipo && c.medida === agora.medida && c.consumo > 0);
  const doAnoPassado = iguais.find((c) => c.mes === somarMeses(agora.mes, -MESES_DA_BASE));
  if (doAnoPassado) return { ...doAnoPassado, media: null };
  const perto = iguais.filter((c) => c.mes < agora.mes && c.mes >= somarMeses(agora.mes, -PERTO)).sort((a, b) => (a.mes < b.mes ? -1 : 1));
  if (perto.length < MESES_NA_MEDIA) return null;
  const [primeiro, ultimo] = [perto[0], perto[perto.length - 1]];
  return {
    tipo: agora.tipo,
    medida: agora.medida,
    mes: primeiro.mes,
    dias: perto.reduce((s, c) => s + c.dias, 0),
    de: primeiro.de ?? primeiro.mes,
    ate: ultimo.ate ?? somarMeses(ultimo.mes, 1),
    consumo: perto.reduce((s, c) => s + c.consumo, 0),
    valor: null,
    media: perto.length,
  };
}

/** Um mês, como a tela e a conversa mostram. */
export interface MesDeConsumo {
  /** "2026-12". */
  mes: string;
  nome: string;
  dias: number;
  de: string | null;
  ate: string | null;
  consumo: number;
  medida: string;
  consumoEmTexto: string;
  porDia: number;
  porDiaEmTexto: string;
  valor: number | null;
  /** Quanto por cento por dia, contra o mesmo mês do ano anterior. `null` = sem o que comparar. */
  mudou: number | null;
  papelId: string | null;
}
/** Os meses que se mostram, cada um contra o mesmo mês do ano anterior, entre todos os guardados desta conta. */
export function mesesDoConsumo(mostrar: readonly (ConsumoDoMes & { papelId: string | null })[], todos: readonly ConsumoDoMes[], verValores: boolean): MesDeConsumo[] {
  return mostrar.map((c) => {
    const porDia = Math.round((c.consumo / c.dias) * 10) / 10;
    return {
      mes: c.mes.slice(0, 7),
      nome: mesEmTexto(c.mes),
      dias: c.dias,
      de: c.de,
      ate: c.ate,
      consumo: c.consumo,
      medida: c.medida,
      consumoEmTexto: quantidadeEmTexto(c.consumo, c.medida),
      porDia,
      porDiaEmTexto: quantidadeEmTexto(porDia, c.medida),
      valor: verValores ? c.valor : null,
      mudou: mudancaPorDia(
        c,
        todos.find((x) => x.mes === somarMeses(c.mes, -MESES_DA_BASE)),
      ),
      papelId: c.papelId,
    };
  });
}

/** Passou do ajuste "Consumo fora do normal" ("quando subir mais de 15%")? */
export const acimaDoNormal = (mudou: number | null, acimaDe: number | null): boolean => mudou !== null && acimaDe !== null && mudou > acimaDe;

const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
/** "dezembro de 2025" ou "a média de 4 meses anteriores". */
export const nomeDaBase = (b: Pick<BaseDoConsumo, 'mes' | 'media'>): string => (b.media ? `a média de ${b.media} meses anteriores` : minuscula(mesEmTexto(b.mes)));

/** "subiu 4%", "caiu 3%", "ficou igual": quanto a venda por dia mudou. */
export const vendaFalada = (venda: number): string => (venda > 0 ? `subiu ${venda}%` : venda < 0 ? `caiu ${-venda}%` : 'ficou igual');

/** "Dezembro de 2026 gastou 19% a mais por dia que dezembro de 2025. A venda subiu 4%." */
export function fraseDoConsumo(agora: Pick<ConsumoDoMes, 'mes'>, antes: Pick<BaseDoConsumo, 'mes' | 'media'> | null, mudou: number | null, venda: number | null): string | null {
  if (!antes || mudou === null) return null;
  const quanto = mudou === 0 ? 'o mesmo por dia' : `${Math.abs(mudou)}% a ${mudou > 0 ? 'mais' : 'menos'} por dia`;
  return `${mesEmTexto(agora.mes)} gastou ${quanto} que ${nomeDaBase(antes)}.${venda === null ? '' : ` A venda ${vendaFalada(venda)}.`}`;
}
