import { AREAS, Area, areaDoAviso, areaDoProcedimento } from './mister-areas';
import { Calado, estaCalado } from './mister-silencio';
import { MOTIVO_NA_TRILHA, ehAvisoObrigatorio } from './mister-travas';

// "PARA VOCÊ" (AG2, passos 1 e 2; `mockups/regem-mister-para-voce.html`): o que espera uma resposta da pessoa, num lugar só. Regras
// puras: em que situação cada coisa fica, o que se lê no cartão e em que ordem. Quem lê o banco e quem faz é
// `mister-para-voce.service.ts` — que não faz nada por conta própria: o botão da tela é o MESMO botão do WhatsApp.

export const SITUACOES = ['espera', 'andamento', 'feita', 'guardado', 'vencida'] as const;
export type SituacaoDoCartao = (typeof SITUACOES)[number];
export const ehSituacao = (v: unknown): v is SituacaoDoCartao => (SITUACOES as readonly string[]).includes(String(v));

/**
 * 'recado' = a regra ou o lembrete da pessoa que não foi ao WhatsApp porque o Mister estava parado (só para ler).
 * 'plano' = o pedido do próximo plano de conteúdo feito ao Mister (P55, mig 603) — só quem pediu vê (D-PC-102).
 * 'conta' = a cobrança segurada ou a conferir, sem outro cartão (Contas a pagar, C3) — só com `CONTAS_CONFERIDAS` ligada.
 */
export type FonteDoCartao = 'aviso' | 'proposta' | 'documento' | 'sugestao' | 'recado' | 'plano' | 'conta';
/** 'toque' faz na hora; 'pin' pede o PIN; 'ao_pin' monta o pedido, e é o PIN que faz; 'conversa' continua no WhatsApp. */
export type NivelDoBotao = 'toque' | 'pin' | 'ao_pin' | 'conversa';

export interface CartaoParaVoce {
  /** `<fonte>:<uuid>`: é por ele que a tela pede qualquer coisa do cartão. */
  id: string;
  fonte: FonteDoCartao;
  situacao: SituacaoDoCartao;
  tipo: string;
  area: Area | null;
  unidadeId: string | null;
  loja: string | null;
  obrigatorio: boolean;
  titulo: string;
  porque: string | null;
  /** Desde quando existe (ISO) e, quando há, até quando responder (ISO, ou o dia 'AAAA-MM-DD'). */
  desde: string;
  ate: string | null;
  semResposta: string | null;
  /** Por que não foi ao WhatsApp (ou quando ele volta a falar disto). */
  nota: string | null;
  botoes: { id: string; titulo: string; nivel: NivelDoBotao }[];
  /** P55: um link para fora ("Abrir no Liame"), só do endereço do Liame. */
  link?: { titulo: string; url: string };
  /** "Ciente": tira da espera sem responder nada. */
  podeCiente: boolean;
  podeAgoraNao: boolean;
  /** "Não me mande isso" (nunca no obrigatório). */
  podeCalar: boolean;
  /** "Montar de novo": só onde o código sabe refazer. */
  podeRefazer: boolean;
  /** "Fez falta" e "Tudo bem": o que ficou só aqui. */
  perguntaSeFezFalta: boolean;
}

/** O que segurou o aviso desta pessoa, do diário (`mister_diario`): a última vez que conta. */
export type OQueSegurou = 'teto' | 'silencio' | 'calado' | 'pausa' | 'parado' | null;

/**
 * `motivoNaTrilha`: o da última entrega desta pessoa na trilha do aviso. O diário guarda a pausa dela e o Mister parado do mesmo
 * jeito (as duas sem `regra`): é a trilha que diz qual foi.
 */
export function oQueSegurou(l: { barrou?: unknown; regra?: unknown } | null | undefined, motivoNaTrilha?: string | null): OQueSegurou {
  if (!l?.barrou) return null;
  if (l.barrou === 'pausa') {
    if (l.regra === 'silencio' || l.regra === 'calado') return l.regra;
    return motivoNaTrilha === MOTIVO_NA_TRILHA.parado ? 'parado' : 'pausa';
  }
  return 'teto';
}

/** O que segurou o WhatsApp DESTA pessoa neste aviso, com a trilha dele (a última entrega dela, sem contar a do "resolveu"). */
export function segurouPara(a: { barrou?: unknown; regra?: unknown; entregas: readonly { colaboradorId?: string | null; fase?: string; motivo?: string }[] }, colaboradorId: string): OQueSegurou {
  return oQueSegurou(a, a.entregas.filter((x) => x.colaboradorId === colaboradorId && x.fase !== 'resolveu').at(-1)?.motivo);
}

export const NOTA_DO_SEGURADO: Record<Exclude<OQueSegurou, null>, string> = {
  teto: 'Ficou só aqui porque chegaram muitos avisos de uma vez.',
  silencio: 'Aconteceu no seu horário de ficar quieto.',
  calado: 'Ficou só aqui porque você pediu para não mandar isso.',
  pausa: 'Ficou só aqui porque você pausou os avisos no WhatsApp.',
  parado: 'Ficou só aqui porque o Mister estava parado.',
};

export interface AvisoLido {
  id: string;
  tipo: string;
  aberto: boolean;
  /** Esta pessoa já disse "Ciente" (neste nível de urgência: a escalada limpa). */
  ciente: boolean;
  /** Chegou ao WhatsApp dela, na hora ou no fim do silêncio. */
  chegou: boolean;
  segurou: OQueSegurou;
  /** Já respondeu "Fez falta" ou "Tudo bem". */
  respondeuSeFezFalta: boolean;
}

/**
 * Em que situação o aviso fica para ESTA pessoa; null = não aparece (resolveu e ela já soube, ou já respondeu).
 *  • aberto: espera por ela, até o "Ciente" (em andamento). O que ela calou fica "Só aqui"; o "não falar mais deste caso",
 *    em "Sem resposta"; o "agora não" com hora marcada, em andamento. O obrigatório nunca sai da espera por ordem de calar.
 *  • resolvido: só interessa se ela NÃO soube ("Só aqui", com "fez falta?").
 */
export function situacaoDoAviso(a: AvisoLido, calados: readonly (Calado & { motivo: 'nao_mande' | 'agora_nao' })[], agora: Date): SituacaoDoCartao | null {
  if (!a.aberto) return !a.chegou && a.segurou && !a.respondeuSeFezFalta ? 'guardado' : null;
  if (a.ciente) return 'andamento';
  if (ehAvisoObrigatorio(a.tipo)) return 'espera';
  const doCaso = calados.find((c) => c.motivo === 'agora_nao' && estaCalado([c], { tipo: a.tipo, caso: a.id }, agora));
  if (doCaso) return doCaso.ate ? 'andamento' : 'vencida';
  return estaCalado(calados, { tipo: a.tipo, caso: a.id }, agora) ? 'guardado' : 'espera';
}

export type SituacaoDaProposta = 'proposta' | 'autorizada' | 'recusada' | 'vencida' | 'executando' | 'feita' | 'nao_deu';
export function situacaoDaProposta(p: { situacao: SituacaoDaProposta; venceEm: Date }, agora: Date): SituacaoDoCartao | null {
  if (p.situacao === 'proposta') return p.venceEm.getTime() > agora.getTime() ? 'espera' : 'vencida';
  if (p.situacao === 'autorizada' || p.situacao === 'executando') return 'andamento';
  if (p.situacao === 'feita' || p.situacao === 'nao_deu') return 'feita';
  return p.situacao === 'vencida' ? 'vencida' : null; // a que ela mesma recusou não volta
}

/** Um texto do WhatsApp em título e corpo: a primeira linha (sem asterisco nem figurinha na frente) e o resto. */
export function partesDoTexto(texto: string, tituloMax = 160): { titulo: string; porque: string | null } {
  const limpo = String(texto ?? '').replace(/\*/g, '').trim();
  const quebra = limpo.indexOf('\n');
  const primeira = (quebra < 0 ? limpo : limpo.slice(0, quebra)).replace(/^[^\p{L}\p{N}"(]+/u, '').trim();
  const resto = quebra < 0 ? '' : limpo.slice(quebra + 1).trim();
  if (primeira.length <= tituloMax) return { titulo: primeira, porque: resto || null };
  // A linha comprida demais para um título: a primeira frase sobe, o resto desce.
  const ponto = primeira.slice(0, tituloMax).search(/[.:;!?]\s/);
  const corte = ponto > 20 ? ponto + 1 : primeira.slice(0, tituloMax).lastIndexOf(' ');
  return { titulo: primeira.slice(0, corte).trim(), porque: `${primeira.slice(corte).trim()}${resto ? `\n${resto}` : ''}` };
}

/** O prazo em milissegundos, para ordenar ('AAAA-MM-DD' = o fim daquele dia em São Paulo, 03:00 UTC do dia seguinte). */
const prazo = (ate: string | null): number => {
  if (!ate) return Number.POSITIVE_INFINITY;
  return ate.length === 10 ? Date.parse(`${ate}T03:00:00Z`) + 86_400_000 : Date.parse(ate);
};

/** O prazo mais curto primeiro; sem prazo, o obrigatório e depois o mais novo. Nas outras situações, o mais novo primeiro. */
export function ordenar(itens: CartaoParaVoce[]): CartaoParaVoce[] {
  const porId = (a: CartaoParaVoce, b: CartaoParaVoce) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const maisNovo = (a: CartaoParaVoce, b: CartaoParaVoce) => Date.parse(b.desde) - Date.parse(a.desde) || porId(a, b);
  return [...itens].sort((a, b) => {
    if (a.situacao !== 'espera' || b.situacao !== 'espera') return maisNovo(a, b);
    const [pa, pb] = [prazo(a.ate), prazo(b.ate)];
    if (pa !== pb) return pa < pb ? -1 : 1;
    if (a.obrigatorio !== b.obrigatorio) return a.obrigatorio ? -1 : 1;
    return maisNovo(a, b);
  });
}

const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export interface Filtro {
  situacao: SituacaoDoCartao;
  area?: string | null;
  loja?: string | null;
  busca?: string | null;
}
/** A lista de uma situação, com os filtros; as contagens são sempre as da pessoa inteira na loja escolhida. */
export function filtrar(itens: CartaoParaVoce[], f: Filtro): CartaoParaVoce[] {
  const t = semAcento(String(f.busca ?? '').trim());
  return itens.filter((i) => i.situacao === f.situacao && (!f.area || i.area === f.area) && (!t || semAcento(`${i.titulo} ${i.porque ?? ''} ${i.area ?? ''} ${i.loja ?? ''}`).includes(t)));
}

export const contar = (itens: CartaoParaVoce[]): Record<SituacaoDoCartao, number> =>
  Object.fromEntries(SITUACOES.map((s) => [s, itens.filter((i) => i.situacao === s).length])) as Record<SituacaoDoCartao, number>;

/** As áreas que aparecem, na ordem do quadro (para o filtro). */
export const areasDe = (itens: CartaoParaVoce[]): Area[] => AREAS.filter((a) => itens.some((i) => i.area === a));

export const areaDaProposta = (procedimento: string, parametros: any): Area | null =>
  areaDoProcedimento(procedimento) ?? areaDoProcedimento(parametros?.acao) ?? areaDoAviso(parametros?.avisoTipo);

// ───────────────────────────── "o que o Mister faz por você" ─────────────────────────────

/** Os avisos que aparecem no bloco de ligar e desligar, com a frase de quem recebe. O resto mora em "Avisos e relatórios". */
export const FAZ_PELOS_AVISOS: ReadonlyArray<{ tipo: string; titulo: string }> = [
  { tipo: 'pedido_parado', titulo: 'Avisa do pedido parado na cozinha' },
  { tipo: 'canal_desconectado', titulo: 'Avisa quando o iFood, a 99 ou o WhatsApp cai, ou entra pedido com o canal pausado' },
  { tipo: 'impressora', titulo: 'Avisa quando uma impressora para' },
  { tipo: 'boleto_vencendo', titulo: 'Lembra do boleto que está vencendo' },
  { tipo: 'pedido_atrasado', titulo: 'Avisa da compra que não chegou' },
  { tipo: 'validade_pendente', titulo: 'Cobra a validade que ficou sem informar' },
  { tipo: 'ponto_esquecido', titulo: 'Avisa do ponto que alguém esqueceu de bater' },
  { tipo: 'feriado_chegando', titulo: 'Pergunta como a loja fica no feriado' },
];
export const FAZ_PELOS_RELATORIOS: ReadonlyArray<{ tipo: string; titulo: string }> = [
  { tipo: 'resumo_dia', titulo: 'Manda o resumo do dia' },
  { tipo: 'resumo_semana', titulo: 'Manda o resumo da semana' },
];

/** Os avisos obrigatórios, como a tela conta. `aQualquerHora` = fura o horário de ficar quieto. */
export const OBRIGATORIOS_NA_TELA: ReadonlyArray<{ texto: string; aQualquerHora: boolean }> = [
  { texto: 'O computador do Regem na loja parou de responder', aQualquerHora: true },
  { texto: 'Um celular novo foi ligado ao Mister', aQualquerHora: true },
  { texto: 'O acesso de alguém foi encerrado', aQualquerHora: false },
  { texto: 'Alguém criou ou trocou o PIN de aprovação', aQualquerHora: false },
  { texto: 'O certificado digital está vencendo', aQualquerHora: false },
  { texto: 'O Mister ficou sem a IA', aQualquerHora: false },
  { texto: 'Chegou o último dia seguro de uma licença, taxa ou segurança contra incêndio', aQualquerHora: false },
];
/** Notas de compra (N3, NS-7): entra na lista só com as notas pela SEFAZ ligadas (`NOTAS_SEFAZ`). */
export const OBRIGATORIO_DAS_NOTAS: { texto: string; aQualquerHora: boolean } = { texto: 'Chegou o último dia seguro para responder a uma nota de compra', aQualquerHora: false };
/** Contas a pagar (C3, CB-7 e CB-10): entram na lista só com a conferência ligada (`CONTAS_CONFERIDAS`). */
export const OBRIGATORIOS_DAS_CONTAS: ReadonlyArray<{ texto: string; aQualquerHora: boolean }> = [
  { texto: 'Chegou um aviso de corte de luz, água, gás ou internet', aQualquerHora: false },
  { texto: 'Mudou a conta, o CNPJ ou o Pix em que um fornecedor recebe', aQualquerHora: false },
];
/** Conciliação (CN5, CN-11): entra na lista só com ela ligada (`CONCILIACAO`). */
export const OBRIGATORIO_DA_CONCILIACAO: { texto: string; aQualquerHora: boolean } = { texto: 'Um repasse ficou retido', aQualquerHora: false };
/** Agenda de impostos e obrigações (O3, AO-9): entra na lista só com a agenda ligada (`AGENDA_OBRIGACOES`). */
export const OBRIGATORIO_DA_AGENDA: { texto: string; aQualquerHora: boolean } = { texto: 'Chegou o último dia seguro para pagar imposto, FGTS, salário ou 13º', aQualquerHora: false };

/** "Neste mês: 6 avisos, 5 já resolvidos." — pura, com o zero dito. */
export function contaDoMes(total: number, resolvidos: number): string {
  if (!total) return 'Neste mês: nenhum aviso.';
  const a = total === 1 ? '1 aviso' : `${total} avisos`;
  return resolvidos === total ? `Neste mês: ${a}, ${total === 1 ? 'já resolvido' : 'todos resolvidos'}.` : `Neste mês: ${a}, ${resolvidos} já ${resolvidos === 1 ? 'resolvido' : 'resolvidos'}.`;
}

// ───────────────────────────── a mensagem única do fim do silêncio ─────────────────────────────

export interface GuardadoNaNoite {
  obrigatorio: boolean;
  /** Como a mensagem mostra: o aviso obrigatório vai inteiro; o comum, só o título. */
  texto: string;
  hora: string;
}
export const GUARDADOS_NA_MENSAGEM = 8;

/** A mensagem do fim do horário de ficar quieto: os obrigatórios primeiro e inteiros. Null sem nada a dizer. Pura. */
export function textoDoFimDoSilencio(abertos: readonly GuardadoNaNoite[], regras: readonly GuardadoNaNoite[], q: { das: string; as: string }, endereco: string): string | null {
  if (!abertos.length && !regras.length) return null;
  const obrigatorios = abertos.filter((a) => a.obrigatorio);
  const comuns = abertos.filter((a) => !a.obrigatorio);
  const partes: string[] = [`Guardei no seu horário de ficar quieto (das ${q.das} às ${q.as}):`];
  for (const o of obrigatorios) partes.push(`${o.texto}\n(desde ${o.hora})`);
  const lista = [...comuns.map((c) => `• ${c.texto} (desde ${c.hora}, continua aberto)`), ...regras.map((r) => `• ${r.texto} (às ${r.hora})`)];
  const mostra = lista.slice(0, GUARDADOS_NA_MENSAGEM);
  if (mostra.length) partes.push(mostra.join('\n') + (lista.length > mostra.length ? `\n• e mais ${lista.length - mostra.length}` : ''));
  partes.push(`Para responder: ${endereco}`);
  return partes.join('\n\n');
}

// ───────────────────────────── "o que eu guardei esta semana" ─────────────────────────────

export interface GuardadoDaSemana {
  area: Area | null;
  titulo: string;
}
export const SEMANA_MOSTRA = 3;
const lista = (xs: string[]): string => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);

/** A mensagem de segunda de manhã. `paradas` = as áreas que a pessoa calou e que pedem o lembrete do mês. Null sem nada. Pura. */
export function textoDaSemana(guardados: readonly GuardadoDaSemana[], paradas: readonly string[], endereco: string): string | null {
  if (!guardados.length && !paradas.length) return null;
  const partes: string[] = [];
  if (guardados.length) {
    const conta = new Map<string, number>();
    for (const g of guardados) conta.set(g.area ?? 'outros assuntos', (conta.get(g.area ?? 'outros assuntos') ?? 0) + 1);
    const porArea = [...conta].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([a, n]) => `${n} de ${a.toLowerCase()}`);
    partes.push(`Nesta semana deixei ${guardados.length === 1 ? '1 coisa' : `${guardados.length} coisas`} só na tela: ${lista(porArea)}.`);
    partes.push(guardados.slice(0, SEMANA_MOSTRA).map((g) => `• ${g.titulo}`).join('\n') + (guardados.length > SEMANA_MOSTRA ? `\n• e mais ${guardados.length - SEMANA_MOSTRA}` : ''));
  }
  if (paradas.length) partes.push(`Como você pediu, não mando nada de ${lista([...paradas])}. Para eu voltar a mandar: ${endereco}`);
  if (guardados.length) partes.push('Alguma fez falta?');
  return partes.join('\n\n');
}

export const TEXTOS_DA_SEMANA = {
  nenhuma: 'Certo. Continuo deixando esse tipo de coisa só na tela.',
  umaFez: (endereco: string) => `Obrigado por dizer. Marque qual foi em ${endereco}, na lista "Só aqui", e eu passo a mandar.`,
  verLista: (endereco: string) => `A lista inteira está aqui, em "Só aqui": ${endereco}`,
} as const;
/** Os botões da lista da semana: `sem:nenhuma` | `sem:uma` | `sem:lista`. */
export const PREFIXO_DA_SEMANA = 'sem:';
export const BOTOES_DA_SEMANA = [
  { id: 'sem:nenhuma', titulo: 'Nenhuma' },
  { id: 'sem:uma', titulo: 'Uma fez' },
  { id: 'sem:lista', titulo: 'Ver a lista' },
];
