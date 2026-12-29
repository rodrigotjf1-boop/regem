import type { Divergencia } from '../../../common/divergencia';
import { diaDaSemana, diasEntre } from '../../perfil-cliente/calendario-regra';
import type { Agora } from '../compras-prontas.comum';
import { minutosDe } from '../envio/envio';
import type { Entrega } from '../quanto-pedir';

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

/** `em`: o instante do lançamento. `dia`: o da chegada, quando o recebimento diz. */
export type EntregaLancada = { lojaId: string; em: string; lancada: Agora; dia: string | null };
/**
 * As últimas que dá para medir, da mais antiga para a mais nova. Só no dia da semana combinado: a de outro dia se combinou por fora, e a hora dela o
 * Regem não sabe. Duas notas no mesmo dia são uma viagem só, e vale a primeira. `desde`: quando a hora combinada mudou; antes, era outra.
 */
export function medirAsEntregas(entregas: readonly EntregaLancada[], combinado: Entrega | null, desde: string | null): (EntregaMedida & { lojaId: string })[] {
  const vistas = new Set<string>();
  return entregas
    .flatMap((e) => {
      const dia = e.dia ?? e.lancada.dia;
      const viagem = `${e.lojaId} ${dia}`;
      if (!combinado?.dias.includes(diaDaSemana(dia)) || (desde !== null && e.em < desde) || vistas.has(viagem)) return [];
      vistas.add(viagem);
      const medida = medirEntrega({ dia, lancada: e.lancada, combinadaAs: combinado.entregaAs });
      return medida ? [{ ...medida, lojaId: e.lojaId }] : [];
    })
    .slice(-ULTIMAS_ENTREGAS);
}
/** A hora que o recado sugere: uma antes da combinada. A pessoa muda. */
export function umaHoraAntes(combinadaAs: string): string {
  const m = Math.max(0, minutosDe(combinadaAs) - 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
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

export const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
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

// ─── O que veio diferente ────────────────────────────────────────────────────

/** Entre quantas entregas, e de quantos dias para cá, se conta a que veio diferente. */
export const ULTIMAS_PARA_ERRADAS = 20;
export const DIAS_OLHADOS = 180;
const VEIO_RUIM: readonly Divergencia[] = ['danificado', 'validade_curta', 'item_trocado'];
/**
 * A diferença é da entrega dele: faltou mercadoria que a nota cobrou, ou veio o que não serve. A que se explicou sozinha (a nota cobrou só o que
 * chegou) não é, e a que falta saber quanto a nota cobrou ainda não se sabe.
 */
export const veioErrada = (d: { motivo: Divergencia; quantidade: number | null; soOQueChegou: boolean }): boolean =>
  !d.soOQueChegou && ((d.quantidade ?? 0) > 0 || VEIO_RUIM.includes(d.motivo));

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
