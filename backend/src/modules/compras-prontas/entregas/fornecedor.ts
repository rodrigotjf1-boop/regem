import { diasEntre } from '../../perfil-cliente/calendario-regra';
import type { Agora } from '../compras-prontas.comum';
import { minutosDe } from '../envio/envio';

// COMO O FORNECEDOR ENTREGA (CF-13 e CF-15): o atraso medido, a licença sanitária e a situação dele na lista. Só as regras, sem banco. O atraso
// mostra datas e horas e nunca diz de quem é a culpa.

// ─── O atraso ────────────────────────────────────────────────────────────────

/** Conta como atraso a partir de meia hora depois do combinado. */
export const LIMITE_DO_ATRASO = 30;
/** Quantas entregas entram na conta: as últimas seis. Com mais, quem atrasou três vezes no ano "costuma atrasar". */
export const ULTIMAS_ENTREGAS = 6;

export type EntregaMedida = { dia: string; /** A hora em que a entrega foi lançada no Regem. */ hora: string; /** Depois do combinado; zero é no horário. */ minutos: number };

/**
 * `dia`: quando a mercadoria chegou, pelo recebimento. A lançada em outro dia fica de fora: a hora do lançamento não é a da chegada, e a conta
 * seria contra quem entregou certo. Sem hora combinada também não há o que medir.
 */
export function medirEntrega(o: { dia: string; lancada: Agora; combinadaAs: string | null }): EntregaMedida | null {
  if (!o.combinadaAs || o.lancada.dia !== o.dia) return null;
  return { dia: o.dia, hora: o.lancada.hora, minutos: Math.max(0, minutosDe(o.lancada.hora) - minutosDe(o.combinadaAs)) };
}

export const atrasadas = (entregas: readonly EntregaMedida[]): EntregaMedida[] => entregas.filter((e) => e.minutos >= LIMITE_DO_ATRASO);
/** A média só das que atrasaram. */
export function mediaDoAtraso(entregas: readonly EntregaMedida[]): number {
  const a = atrasadas(entregas);
  return a.length ? Math.round(a.reduce((s, e) => s + e.minutos, 0) / a.length) : 0;
}

// ─── A licença sanitária ─────────────────────────────────────────────────────

/** Trinta dias antes de vencer, ela pede a nova. */
export const DIAS_PARA_PEDIR = 30;
export type SituacaoDaLicenca = 'nao_precisa' | 'nao_mandou' | 'venceu' | 'vence' | 'em_dia';
/** As que pedem alguém. */
export const LICENCA_PEDE: readonly SituacaoDaLicenca[] = ['nao_mandou', 'venceu', 'vence'];

/** `validade` nula com a licença guardada: é a que não tem prazo escrito, e vale. */
export function situacaoDaLicenca(o: { vendeAlimento: boolean; licenca: { validade: string | null } | null; hoje: string }): { situacao: SituacaoDaLicenca; dias: number | null } {
  if (!o.vendeAlimento) return { situacao: 'nao_precisa', dias: null };
  if (!o.licenca) return { situacao: 'nao_mandou', dias: null };
  if (!o.licenca.validade) return { situacao: 'em_dia', dias: null };
  const dias = diasEntre(o.hoje, o.licenca.validade);
  return { situacao: dias < 0 ? 'venceu' : dias <= DIAS_PARA_PEDIR ? 'vence' : 'em_dia', dias };
}

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** O que a loja compra e não come: a embalagem, a limpeza, o gás. */
const CATEGORIA_QUE_NAO_E_ALIMENTO = /\b(embalage(m|ns)|descartave(l|is)|limpeza|higiene|escritorio|papelaria|uniformes?|utensilios?|gas|combustive(l|is)|manutencao)\b/;
/** Só pelo começo do nome: "Farinha saco 25 kg" e "Palmito pote" são comida; "Saco de lixo" não é. */
const NOME_QUE_NAO_E_ALIMENTO =
  /^(embalage(m|ns)|descartave(l|is)|detergentes?|desinfetantes?|desengordurantes?|sabao|sabonetes?|agua sanitaria|cloro|alcool (em )?gel|alcool (liquido )?70|guardanapos?|papel (toalha|higienico|aluminio|filme|manteiga|acoplado|kraft|sulfite)|filme pvc|toalhas? de papel|sacolas?|sacos? (de|para) (lixo|papel|entrega|delivery)|caixas? (de|para) (hamburguer|pizza|entrega|delivery|batata|lanche)|talher(es)?|(copos?|potes?|canudos?|garfos?|facas?|colheres|pratos?|tampas?) (de plastico|de papel|de isopor|plasticos?|descartave(l|is)|biodegradave(l|is)|\d)|marmit(a|as|ex) (de )?(aluminio|isopor)|isopor|etiquetas?|bobinas?|luvas?|toucas?|uniformes?|aventa(l|is)|esponjas?|panos? de|vassouras?|rodos?|gas de cozinha|gas glp|glp|botijao|botijoes|carvao)\b/;

export type OQueEleVende = { nome: string; categoria: string | null };
/**
 * Ele vende alimento? O que a pessoa respondeu vale. Sem resposta, só é "não" quando tudo o que ele vende à loja é claramente outra coisa: na
 * dúvida, a licença se pede, e a pessoa diz "não é alimento" com um toque.
 */
export function vendeAlimento(resposta: 'sim' | 'nao' | null, itens: readonly OQueEleVende[]): boolean {
  if (resposta) return resposta === 'sim';
  return !itens.length || itens.some((i) => !CATEGORIA_QUE_NAO_E_ALIMENTO.test(semAcento(i.categoria ?? '')) && !NOME_QUE_NAO_E_ALIMENTO.test(semAcento(i.nome).trim()));
}

// ─── A situação na lista ─────────────────────────────────────────────────────

export type SituacaoDoFornecedor = 'atrasa' | 'errado' | 'licenca' | 'ok';
/** Três atrasos nas últimas seis entregas, ou duas que vieram diferentes: uma vez acontece com todo mundo. */
export const ATRASOS_QUE_CONTAM = 3;
export const ERRADAS_QUE_CONTAM = 2;

/** Pode ter mais de uma. A primeira é a que a gaveta diz em cima. */
export function situacoesDoFornecedor(o: { atrasos: number; erradas: number; licenca: SituacaoDaLicenca; /** O ajuste "Pedir a licença". */ pedeLicenca: boolean }): SituacaoDoFornecedor[] {
  const s: SituacaoDoFornecedor[] = [
    ...(o.atrasos >= ATRASOS_QUE_CONTAM ? (['atrasa'] as const) : []),
    ...(o.erradas >= ERRADAS_QUE_CONTAM ? (['errado'] as const) : []),
    ...(o.pedeLicenca && LICENCA_PEDE.includes(o.licenca) ? (['licenca'] as const) : []),
  ];
  return s.length ? s : ['ok'];
}
