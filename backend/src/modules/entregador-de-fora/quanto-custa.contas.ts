import { somarDias } from '../perfil-cliente/calendario-regra';
import { SEMANAS_QUE_BASTAM, vira } from './contas';

// "QUANTO CUSTA", SEM BANCO (EF1): a conta de uma loja com o que já se leu. A avaliação do Mister usa esta mesma conta, e por isso ela não mora com quem lê o
// pagamento dos entregadores.

/** O que saiu do banco para uma loja. Dinheiro em centavos. */
export type Lido = {
  /** As que levaram um pedido (entregues e voltadas), por dia de trabalho. `entregas`: dois pedidos na mesma corrida são duas. */
  corridas: { dia: string; centavos: number; entregas: number }[];
  /** A taxa de entrega dos pedidos delas, cada pedido uma vez. */
  taxa: number;
  /** Canceladas depois do aceite: o valor está para conferir no Portal. */
  aConferir: number;
  primeira: string | null;
  casa: { entregas: number; noites: number; custo: number; pagas: number };
  /** O que um a mais da casa ganha pela regra da loja: por noite e por entrega. */
  umAMais: { diaria: number; porEntrega: number };
};

const diaDaSemana = (dia: string): number => new Date(`${dia}T12:00:00Z`).getUTCDay();
/** Quantas vezes este dia da semana caiu de `de` até a véspera de `ate`. */
export function quantasNoites(dia: number, de: string, ate: string): number {
  const dias = Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);
  const primeiro = (dia - diaDaSemana(de) + 7) % 7;
  return dias > primeiro ? Math.floor((dias - 1 - primeiro) / 7) + 1 : 0;
}

/** A conta de uma loja. Com menos de 4 semanas de corridas, não compara: um mês ruim não decide uma contratação. */
export function contaDaLoja(l: Lido, hoje: string, semanas: number) {
  const n = l.corridas.length;
  const centavos = l.corridas.reduce((s, c) => s + c.centavos, 0);
  // Por entrega, como o da casa: dois pedidos na mesma corrida são duas entregas, na média e na conta de quantas a loja pede por noite.
  const entregas = l.corridas.reduce((s, c) => s + c.entregas, 0);
  const medio = entregas ? Math.round(centavos / entregas) : null;
  const dias = [0, 1, 2, 3, 4, 5, 6]
    .map((dia) => {
      const dele = l.corridas.filter((c) => diaDaSemana(c.dia) === dia);
      return { dia, corridas: dele.length, entregas: dele.reduce((s, c) => s + c.entregas, 0) };
    })
    .filter((d) => d.corridas)
    .sort((a, b) => b.entregas - a.entregas || a.dia - b.dia);
  const historia = l.primeira ? Math.floor((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${l.primeira}T12:00:00Z`)) / 604_800_000) : 0;
  const basta = historia >= SEMANAS_QUE_BASTAM && n > 0;
  const aPartirDe = basta && l.umAMais.diaria > 0 ? vira(l.umAMais.diaria, medio!, l.umAMais.porEntrega) : null;
  // Só as noites em que a loja já chamava um de fora: com 5 semanas de corridas, a conta de 12 semanas não divide por 12.
  const inicio = somarDias(hoje, -7 * semanas);
  const noites = basta ? quantasNoites(dias[0].dia, l.primeira! > inicio ? l.primeira! : inicio, hoje) : 0;
  const porNoite = basta ? Math.round((dias[0].entregas / noites) * 100) / 100 : null;
  return {
    deFora: { corridas: n, entregas, centavos, medio, taxa: l.taxa, pos: centavos - l.taxa, aConferir: l.aConferir },
    daCasa: { entregas: l.casa.entregas, noites: l.casa.noites, pagas: l.casa.pagas, porEntrega: l.casa.entregas ? Math.round(l.casa.custo / l.casa.entregas) : null },
    dias, semanasDeHistoria: historia, basta,
    // `nunca`: a corrida de fora sai por menos que o valor de uma entrega do da casa. `semDiaria`: falta o cadastro para comparar.
    umAMais: basta ? { ...l.umAMais, dia: dias[0].dia, porNoite: porNoite!, aPartirDe, vale: aPartirDe != null && porNoite! >= aPartirDe, motivo: l.umAMais.diaria <= 0 ? ('sem_diaria' as const) : aPartirDe == null ? ('nunca' as const) : null } : null,
  };
}
