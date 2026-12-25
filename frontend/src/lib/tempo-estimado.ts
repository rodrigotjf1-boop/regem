// O TEMPO ESTIMADO AUTOMÁTICO NA TELA — F2b do `docs/plano-tempo-estimado.md` (protótipo aprovado pelo dono em 06/12/2026,
// escolhas T1 a T6 pela recomendada; `mockups/regem-tempo-estimado.html`). Os tipos do que a API devolve e as regras PURAS
// que as telas usam: a faixa "Tempo agora" e o "Está chovendo" do painel do Delivery, a causa do episódio e os ajustes da loja
// (Delivery › Configurações › "Tempo estimado automático").
//
// A conta do prazo, o mínimo que vale, o extra da chuva e as recusas do salvar e da causa são os MESMOS do servidor
// (`backend/src/common/tempo-estimado-ajustes.ts`) — V74: `npm run check:tempo-estimado` compara os dois lados.

import { dataHoraNaLoja } from './hoje-na-loja';

export type ChaveDaMedida = 'medida_recente' | 'trajeto' | 'curva' | 'padrao' | 'chuva';

export type Medida = {
  chave: ChaveDaMedida;
  nivel: number;
  pronta: boolean;
  tem: number;
  precisa: number;
  unidade: 'pedidos' | 'entregas' | 'semanas' | 'horas';
  falta: string | null;
};

export type FotoAgora = {
  instante: string;
  nivel: number;
  regime: string;
  motivo: string | null;
  carga: number;
  emAndamento: number;
  atrasados: number;
  preparoMin: number | null;
  preparoMedidoMin: number | null;
  preparoNormalMin: number | null;
  preparoEsperadoMin: number | null;
  trajetoMin: number | null;
  trajetoFonte: string | null;
  chuva: string;
  ultimaHora: number;
  margemMin: number | null;
  chuvaExtraMin: number | null;
  prazoConfiguradoMin: number | null;
  prazoCalculadoMin: number | null;
  prazoSombraMin: number | null;
  prazoSombraDesde: string | null;
};

export type ChuvaAgora = { id: string; desde: string; ate: string; fonte: 'botao' | 'inmet' };

export type EpisodioAberto = {
  id: string;
  tipo: string;
  canal: string;
  inicio: string;
  pedeCausa: boolean;
  causa: string | null;
  causaTexto: string | null;
  picoCarga: number | null;
  picoPreparoMin: number | null;
  esperadoMin: number | null;
  pedidos: number;
  atrasados: number;
};

export type AjustesDoTempo = {
  margemMin: number;
  minimoMin: number | null;
  maximoMin: number;
  extraChuvaMin: number;
  avisoNoInicio: boolean;
};

export type TempoAgora = {
  unidadeId: string | null;
  escolhaALoja?: true;
  semConexao?: true;
  foto: FotoAgora | null;
  chuva: ChuvaAgora | null;
  episodios: EpisodioAberto[];
  ajustes: AjustesDoTempo | null;
  aprendizado?: { nivel: number; curvaPronta: boolean; faltaCurva: string | null } | null;
  demanda?: { ultimaHora: number; normalDe: number; normalAte: number } | null;
  publicado: false;
};

export type CampoNumerico = 'margemMin' | 'minimoMin' | 'maximoMin' | 'extraChuvaMin';

export type AjustesDaLoja = {
  unidadeId: string | null;
  escolhaALoja?: true;
  ajustes: AjustesDoTempo;
  padrao: AjustesDoTempo;
  limites: Record<CampoNumerico, { min: number; max: number }>;
  configuradoMin: number | null;
  minimoQueVale: number;
  nivel: number;
  medidas: Medida[];
  curvaPronta: boolean;
};

export type SituacaoDaSombra = {
  regime: 'normal' | 'alta' | 'sem_dados';
  entregas: number;
  prometeriaDe: number | null;
  prometeriaAte: number | null;
  noPrazoSeLigado: number | null;
  noPrazoHoje: number | null;
};

export type RelatorioDaSombra = {
  unidadeId: string | null;
  escolhaALoja?: true;
  dias: number;
  desde: string | null;
  ate: string | null;
  entregas: number;
  suficiente: boolean;
  noPrazoSeLigado: number | null;
  noPrazoHoje: number | null;
  situacoes: SituacaoDaSombra[];
};

// ── a conta (a mesma do servidor — V74) ──────────────────────────────────────────────────────────────────────────────────

export const LIMITES_DO_TEMPO: Record<CampoNumerico, { min: number; max: number }> = {
  margemMin: { min: 5, max: 30 },
  minimoMin: { min: 5, max: 180 },
  maximoMin: { min: 5, max: 180 },
  extraChuvaMin: { min: 0, max: 30 },
};

/** O padrão de cada ajuste (a loja sem linha): margem 15 (D3), mínimo do configurado, máximo 90, chuva +10, aviso desligado. */
export const AJUSTES_DO_TEMPO_PADRAO: Readonly<AjustesDoTempo> = Object.freeze({
  margemMin: 15,
  minimoMin: null,
  maximoMin: 90,
  extraChuvaMin: 10,
  avisoNoInicio: false,
});

export const paraCima5 = (n: number) => Math.ceil(n / 5) * 5;

/** O mínimo que vale: o da loja; sem ele, o tempo configurado − 10 (nunca abaixo de 5); sem configurado, 20. */
export function minimoQueVale(aj: Pick<AjustesDoTempo, 'minimoMin'>, configuradoMin: number | null): number {
  if (aj.minimoMin != null) return aj.minimoMin;
  return configuradoMin != null ? Math.max(5, configuradoMin - 10) : 20;
}

/** O extra da chuva que entra: só com chuva, e só a parte que o trajeto MEDIDO ainda não mostra (a chuva não conta duas vezes). */
export function extraDaChuvaQueEntra(chovendo: boolean, extraChuvaMin: number, lentidaoNoTrajetoMin = 0): number {
  if (!chovendo) return 0;
  const jaNoTrajeto = Number.isFinite(lentidaoNoTrajetoMin) ? Math.max(0, lentidaoNoTrajetoMin) : 0;
  return Math.max(0, extraChuvaMin - jaNoTrajeto);
}

/** A conta do prazo (D1): preparo + trajeto + chuva + margem, para cima de 5 em 5, entre o mínimo e o máximo. */
export function prazoDaConta(e: {
  preparoMin: number;
  trajetoMin: number;
  chovendo: boolean;
  ajustes: AjustesDoTempo;
  configuradoMin: number | null;
  lentidaoNoTrajetoMin?: number;
}): number {
  const chuva = extraDaChuvaQueEntra(e.chovendo, e.ajustes.extraChuvaMin, e.lentidaoNoTrajetoMin);
  const bruto = paraCima5(e.preparoMin + e.trajetoMin + chuva + e.ajustes.margemMin);
  return Math.min(e.ajustes.maximoMin, Math.max(minimoQueVale(e.ajustes, e.configuradoMin), bruto));
}

/** Minutos para a tela: inteiro quando é inteiro; senão uma casa, com vírgula ("23,5"). */
export function minutos(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Math.round(Number(n) * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/**
 * A conta que a foto fez, em palavras ("Preparo 23 + trajeto 12 + chuva 10 + margem 15 = 60"). Só com a margem gravada na foto
 * (mig 561) — a foto de antes dela ou sem conta não tem como mostrar a soma exata: null.
 */
export function contaDaFoto(f: FotoAgora | null): string | null {
  if (!f || f.preparoMin == null || f.trajetoMin == null || f.margemMin == null) return null;
  const chuva = f.chuvaExtraMin ?? 0;
  const partes = [`Preparo ${minutos(f.preparoMin)}`, `trajeto ${minutos(f.trajetoMin)}`];
  if (chuva > 0) partes.push(`chuva ${minutos(chuva)}`);
  partes.push(`margem ${minutos(f.margemMin)}`);
  return `${partes.join(' + ')} = ${minutos(f.preparoMin + f.trajetoMin + chuva + f.margemMin)}`;
}

// ── a faixa "Tempo agora" ────────────────────────────────────────────────────────────────────────────────────────────────

/** Uma foto vale por 12 min (a régua do servidor); mais velha, a loja está sem medida agora. */
export type SituacaoDaFaixa = 'lendo' | 'erro' | 'escolha' | 'sem_conexao' | 'sem_medida' | 'aprendendo' | 'sombra';

export function situacaoDaFaixa(t: TempoAgora | null, erro: boolean): SituacaoDaFaixa {
  if (!t) return erro ? 'erro' : 'lendo';
  if (t.semConexao) return 'sem_conexao';
  if (t.escolhaALoja || !t.unidadeId) return 'escolha';
  if (!t.foto) return 'sem_medida';
  // Sem a curva da carga a loja ainda não sabe quando a cozinha enche: vale o tempo configurado (o protótipo, "Aprendendo").
  if (!t.aprendizado?.curvaPronta || t.foto.prazoSombraMin == null) return 'aprendendo';
  return 'sombra';
}

/** O motivo do prazo de agora, em palavras ("muitos pedidos", "cozinha mais lenta"). */
export function motivoDaFoto(f: FotoAgora | null): string {
  if (!f) return '';
  if (f.motivo === 'muitos_pedidos') return 'muitos pedidos';
  if (f.motivo === 'cozinha_lenta') return 'cozinha mais lenta';
  if (f.regime === 'alta') return 'muitos pedidos';
  return f.carga <= 4 ? 'movimento tranquilo' : 'movimento normal';
}

/** O episódio aberto da cozinha mais lenta que o normal (a faixa vermelha). A medida suspeita NUNCA vira faixa (T6). */
export const episodioLento = (t: TempoAgora | null) => (t?.episodios ?? []).find((e) => e.tipo === 'atraso_fora_padrao') ?? null;
/** O episódio aberto do pouco pedido no pico (a faixa amarela). */
export const episodioPouco = (t: TempoAgora | null) => (t?.episodios ?? []).find((e) => e.tipo === 'demanda_abaixo_pico') ?? null;

/** A hora de um instante NO FUSO DA LOJA ("21:10"), seja qual for o relógio do computador (FIN-R2-35). */
export const hhmm = (iso: string | null | undefined) => (iso ? dataHoraNaLoja(iso, { hour: '2-digit', minute: '2-digit' }) : '');
/** O dia de um instante no fuso da loja ("08/11"). */
export const ddmm = (iso: string | null | undefined) => (iso ? dataHoraNaLoja(iso, { day: '2-digit', month: '2-digit' }) : '');

/** A linha da chuva ("Chovendo desde 21:10 · vale até 23:10 · +10 min no trajeto"). */
export function textoDaChuva(c: ChuvaAgora | null, extraChuvaMin: number | null | undefined): string | null {
  if (!c) return null;
  const extra = extraChuvaMin != null ? ` · +${extraChuvaMin} min no trajeto` : '';
  if (c.fonte === 'inmet') return `Chuva medida pela estação do INMET desde ${hhmm(c.desde)}${extra} · sai quando a estação passar 1 h sem chuva`;
  return `Chovendo desde ${hhmm(c.desde)} · vale até ${hhmm(c.ate)}${extra}`;
}

// ── a causa do episódio (a mesma régua do servidor) ──────────────────────────────────────────────────────────────────────

export const CAUSAS_DO_EPISODIO: readonly { v: string; rotulo: string }[] = [
  { v: 'faltou_gente', rotulo: 'Faltou gente' },
  { v: 'equipamento', rotulo: 'Equipamento' },
  { v: 'insumo', rotulo: 'Insumo' },
  { v: 'chuva', rotulo: 'Chuva' },
  { v: 'evento', rotulo: 'Evento' },
  { v: 'outra', rotulo: 'Outra' },
];
export const CAUSA_TEXTO_MAX = 200;
export const rotuloDaCausa = (v: string | null | undefined) => CAUSAS_DO_EPISODIO.find((c) => c.v === v)?.rotulo ?? '';

/** O que a tela recusa antes de mandar (o servidor recusa o mesmo): a causa da lista; "Outra" pede o texto; até 200 letras. */
export function erroDaCausa(causa: string, texto: string): string | null {
  if (!CAUSAS_DO_EPISODIO.some((c) => c.v === causa)) return 'Escolha o que aconteceu.';
  const t = texto.trim();
  if (t.length > CAUSA_TEXTO_MAX) return `Conte o que houve em até ${CAUSA_TEXTO_MAX} letras.`;
  if (causa === 'outra' && !t) return 'Conte o que houve quando a causa é "Outra".';
  return null;
}

/** O corpo do "Anotar a causa": `{ causa, texto? }` e nada mais (o servidor recusa campo a mais — V158). */
export function corpoDaCausa(causa: string, texto: string): { causa: string; texto?: string } {
  const t = texto.trim();
  return t ? { causa, texto: t } : { causa };
}

// ── os ajustes (a mesma régua do servidor) ───────────────────────────────────────────────────────────────────────────────

/** Os valores da tela (texto dos campos, como a pessoa digita) e o "Avisar no início". */
export type ValoresDoTempo = { margemMin: string; minimoMin: string; maximoMin: string; extraChuvaMin: string; avisoNoInicio: boolean };

export const valoresDosAjustes = (a: AjustesDoTempo): ValoresDoTempo => ({
  margemMin: String(a.margemMin),
  minimoMin: a.minimoMin == null ? '' : String(a.minimoMin),
  maximoMin: String(a.maximoMin),
  extraChuvaMin: String(a.extraChuvaMin),
  avisoNoInicio: a.avisoNoInicio,
});

/** O texto do campo como número inteiro (vazio ou com letra = NaN). */
const inteiro = (s: string): number => (/^\s*-?\d+\s*$/.test(s) ? Number(s) : NaN);

/** As recusas por campo (o servidor recusa o mesmo — `conferirAjustesDoTempo`): vazio = pode salvar. */
export function errosDosAjustes(v: ValoresDoTempo): Partial<Record<CampoNumerico, string>> {
  const e: Partial<Record<CampoNumerico, string>> = {};
  const L = LIMITES_DO_TEMPO;
  const fora = (k: CampoNumerico, n: number) => !Number.isInteger(n) || n < L[k].min || n > L[k].max;
  const margem = inteiro(v.margemMin);
  if (!v.margemMin.trim()) e.margemMin = 'Preencha a margem.';
  else if (fora('margemMin', margem)) e.margemMin = `Use de ${L.margemMin.min} a ${L.margemMin.max} min.`;
  const maximo = inteiro(v.maximoMin);
  if (!v.maximoMin.trim()) e.maximoMin = 'Preencha o máximo.';
  else if (fora('maximoMin', maximo)) e.maximoMin = `Use de ${L.maximoMin.min} a ${L.maximoMin.max} min.`;
  const minimo = v.minimoMin.trim() ? inteiro(v.minimoMin) : null;
  if (minimo != null && fora('minimoMin', minimo)) e.minimoMin = `Use de ${L.minimoMin.min} a ${L.minimoMin.max} min, ou deixe vazio para o padrão.`;
  else if (minimo != null && !e.maximoMin && minimo >= maximo) e.minimoMin = 'O mínimo precisa ser menor que o máximo.';
  const chuva = inteiro(v.extraChuvaMin);
  if (!v.extraChuvaMin.trim()) e.extraChuvaMin = 'Preencha o extra da chuva.';
  else if (fora('extraChuvaMin', chuva)) e.extraChuvaMin = `Use de ${L.extraChuvaMin.min} a ${L.extraChuvaMin.max} min.`;
  return e;
}

/** Os ajustes como números (só depois de `errosDosAjustes` vazio). */
export const ajustesDosValores = (v: ValoresDoTempo): AjustesDoTempo => ({
  margemMin: inteiro(v.margemMin),
  minimoMin: v.minimoMin.trim() ? inteiro(v.minimoMin) : null,
  maximoMin: inteiro(v.maximoMin),
  extraChuvaMin: inteiro(v.extraChuvaMin),
  avisoNoInicio: v.avisoNoInicio,
});

/** O corpo do salvar: SÓ o que mudou em relação ao gravado (o ausente mantém — V16). */
export function corpoDosAjustes(v: ValoresDoTempo, salvos: AjustesDoTempo): Partial<AjustesDoTempo> {
  const novos = ajustesDosValores(v);
  const corpo: Partial<AjustesDoTempo> = {};
  for (const k of ['margemMin', 'minimoMin', 'maximoMin', 'extraChuvaMin', 'avisoNoInicio'] as const) {
    if (novos[k] !== salvos[k]) (corpo as Record<string, unknown>)[k] = novos[k];
  }
  return corpo;
}

// ── o que a loja já aprendeu (os seis níveis do protótipo) ───────────────────────────────────────────────────────────────

export const NIVEIS_DO_TEMPO: readonly { nivel: number; nome: string; precisa: string; faz: string; chave: ChaveDaMedida | null }[] = [
  { nivel: 0, nome: 'Começo', chave: null, precisa: 'nada — grava tudo desde o 1º pedido', faz: 'Mostra o tempo medido ao lado do configurado. Ainda não publica nada.' },
  {
    nivel: 1,
    nome: 'Medida recente',
    chave: 'medida_recente',
    precisa: '4 pedidos que saíram nos últimos 45 min e 20 no histórico',
    faz: 'Percebe a cozinha mais lenta que o normal e soma o atraso ao tempo configurado.',
  },
  {
    nivel: 2,
    nome: 'Trajeto medido',
    chave: 'trajeto',
    precisa: '30 entregas com a hora real de entrega (app do entregador ou o aplicativo do canal)',
    faz: 'O trajeto medido entra na conta. Antes, vale o tempo configurado menos o preparo normal, no mínimo 10 min.',
  },
  {
    nivel: 3,
    nome: 'Curva da carga',
    chave: 'curva',
    precisa: '4 semanas de pedidos, com 30 pedidos em cada faixa de movimento que a loja usa',
    faz: 'Sabe quando a cozinha enche (o ponto de virada desta loja). Libera o aviso no início e, na próxima etapa, publicar o prazo.',
  },
  {
    nivel: 4,
    nome: 'Padrão da semana',
    chave: 'padrao',
    precisa: '8 semanas de pedidos',
    faz: 'Percebe pedido acima ou abaixo do normal para o dia e a hora, como o pouco pedido no pico.',
  },
  {
    nivel: 5,
    nome: 'Chuva aprendida',
    chave: 'chuva',
    precisa: '20 h de chuva registradas',
    faz: 'Troca o extra fixo da chuva pelo que esta loja demora na chuva.',
  },
];

const UNIDADE: Record<Medida['unidade'], string> = { pedidos: 'pedidos', entregas: 'entregas', semanas: 'semanas', horas: 'h de chuva' };
export const unidadeDaMedida = (m: Medida) => (m.chave === 'chuva' ? UNIDADE.horas : UNIDADE[m.unidade] ?? m.unidade);

/** O estado de cada nível: o 0 sempre pronto; os outros pela medida gravada (a que não veio = aprendendo, sem número). */
export function estadoDosNiveis(medidas: readonly Medida[] | null | undefined) {
  return NIVEIS_DO_TEMPO.map((n) => {
    if (!n.chave) return { ...n, pronta: true, medida: null as Medida | null };
    const m = (medidas ?? []).find((x) => x && x.chave === n.chave) ?? null;
    return { ...n, pronta: !!m?.pronta, medida: m };
  });
}

/** % de um nível para a barra (nunca acima de 100; o mínimo visível é 3%). */
export const progressoDaMedida = (m: Medida) => (m.precisa > 0 ? Math.max(3, Math.min(100, Math.round((100 * Math.max(0, m.tem)) / m.precisa))) : 0);

/** A situação da cozinha no relatório do modo sombra, em palavras. */
export const NOME_DO_REGIME: Record<SituacaoDaSombra['regime'], string> = {
  normal: 'Cozinha tranquila',
  alta: 'Cozinha cheia',
  sem_dados: 'Sem medida na hora',
};

/** "40 min" ou "55 a 65 min". */
export function faixaDeMinutos(de: number | null, ate: number | null): string {
  if (de == null && ate == null) return '—';
  if (de == null || ate == null || de === ate) return `${de ?? ate} min`;
  return `${de} a ${ate} min`;
}

export const porcento = (n: number | null | undefined) => (n == null ? '—' : `${n}%`);

// ── o painel do Delivery ─────────────────────────────────────────────────────────────────────────────────────────────────

/** O canal da pausa, como o "⏸ Pausar" lê (`GET /delivery/pausas`): só o que a faixa precisa. */
export type CanalParaPausar = {
  canal: string;
  nome: string;
  disponivel: boolean;
  pausa: {
    ate: string;
    volta: { hora: string };
    externo?: { situacao: string; erro: string | null; problema?: boolean; reaberto?: boolean; parado?: boolean };
  } | null;
};

/**
 * A pausa do Regem vale no app (ERR-1939)? `reaberto`: a loja reabriu lá antes do fim; `parado`: a pausa não entrou, mas a loja já está
 * fechada lá; `nao`: o canal não a aceitou, ou a conferência achou problema (a loja pode estar recebendo pedidos); `sim`: o resto,
 * inclusive a que ainda está indo.
 */
function valeNoApp(pausa: NonNullable<CanalParaPausar['pausa']>): 'sim' | 'nao' | 'reaberto' | 'parado' {
  const x = pausa.externo;
  if (x?.reaberto) return 'reaberto';
  if (x?.parado) return 'parado';
  return x && (x.problema || x.situacao === 'erro') ? 'nao' : 'sim';
}

/** Os minutos da pausa que a faixa da cozinha lenta sugere. */
const MINUTOS_DA_SUGESTAO = 15;

/**
 * O "Pausar o iFood 15 min?" da faixa da cozinha lenta: só com o iFood ligado nesta loja e aberto. Já pausado, o botão fica desligado e
 * `impedido` diz por quê. A pausa que não pegou lá e ainda vai longe também o desliga: a de 15 min entra no lugar dela, e a loja que
 * ficaria pausada até 23:00 reabriria às 20:15 (a faixa da pausa já diz para fechar a loja no Gestor). Sem o iFood (ou sem ter lido
 * as pausas), o botão não aparece.
 */
export function pausaDoIfood(canais: readonly CanalParaPausar[] | null | undefined, agora: number): { mostrar: false } | { mostrar: true; impedido: string | null } {
  const c = (canais ?? []).find((x) => x.canal === 'ifood');
  if (!c) return { mostrar: false };
  const vale = c.pausa && valeNoApp(c.pausa);
  if (vale === 'sim') return { mostrar: true, impedido: `iFood pausado até ${c.pausa!.volta.hora}` };
  if (vale === 'parado') return { mostrar: true, impedido: 'iFood já pausado por fora' };
  if (vale === 'nao' && Date.parse(c.pausa!.ate) > agora + MINUTOS_DA_SUGESTAO * 60_000) return { mostrar: true, impedido: 'iFood: a pausa não pegou lá' };
  return c.disponivel ? { mostrar: true, impedido: null } : { mostrar: false };
}

/** O corpo do "Pausar o iFood 15 min": a MESMA pausa do "⏸ Pausar" (o motivo pronto da cozinha, 15 min — o servidor aceita 15/30/60). */
export const corpoDaPausaDoIfood = () => ({ canais: ['ifood'], motivo: 'cozinha', tempo: { minutos: MINUTOS_DA_SUGESTAO } });

/** "Ver os canais" da faixa do pouco pedido: o que o Regem sabe de cada canal agora (a pausa dele), sem inventar o resto. */
export function textoDosCanais(canais: readonly CanalParaPausar[] | null | undefined): string {
  const lista = (canais ?? []).map((c) => {
    if (!c.pausa) return `${c.nome} sem pausa do Regem`;
    const na99 = c.canal === 'food99';
    switch (valeNoApp(c.pausa)) {
      case 'reaberto':
        return na99 ? `${c.nome} aberta de novo no app dela` : `${c.nome} reaberto pela equipe no Gestor de Pedidos`;
      case 'parado':
        return na99 ? `${c.nome} fechada no app dela` : `${c.nome} pausado por fora do Regem`;
      case 'nao':
        return `${c.nome}: a pausa do Regem até ${c.pausa.volta.hora} não pegou lá`;
      default:
        return `${c.nome} pausado pelo Regem até ${c.pausa.volta.hora}`;
    }
  });
  if (!lista.length) return 'Não deu para ler os canais agora. Confira no app de cada um.';
  return `Agora: ${lista.join(' · ')}. Confira também no app de cada canal se a loja está aberta lá.`;
}
