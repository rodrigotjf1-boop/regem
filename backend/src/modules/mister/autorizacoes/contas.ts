import { diaCurto } from '../../../common/horario-da-data';
import { somarDias } from '../../../common/data';
import { mesEscrito, noDia, plural } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { CATALOGO, emReais, oLimite, Por, Tipo } from './catalogo';

// AS CONTAS DAS AUTORIZAÇÕES (AG12, fase SQ1): a situação, o limite, quando acaba e o que faz cair. Funções puras, sem relógio próprio:
// quem chama diz que dia é hoje na loja. A tela, a rotina e a conversa usam as mesmas (V74), e a spec as confere com o protótipo.

const dia = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) / 864e5;
export const diasEntre = (de: string, ate: string): number => Math.round(dia(ate) - dia(de));

/** Falhar duas vezes seguidas, ou ouvir dois "não era para fazer" em 30 dias, faz a autorização parar sozinha (SQ-8). */
export const FALHAS_QUE_PARAM = 2;
export const NAO_ERA_QUE_PARAM = 2;
export const DIAS_DO_NAO_ERA = 30;
/** Por que não era para fazer. */
export const PORQUES = ['estoque_errado', 'nao_queria', 'outro'] as const;
export type Porque = (typeof PORQUES)[number];
/** Uma semana antes de acabar, ela entra em "O que pede você". */
export const DIAS_DO_ACABA_LOGO = 7;
export const DIAS_DO_HISTORICO = 30;

/**
 * Um uso, do fato ao desfecho. `reservado`: guardou o lugar no limite, e nada saiu ainda. `saindo`: passou da última conferência, e o
 * efeito foi pedido. `nao_saiu`: ela parou no meio, ou a última conferência recusou — nada foi feito. `sem_resposta`: foi pedido, e
 * ninguém confirmou; não é acerto nem falha, e segura o próximo até se saber. `nao_desta_vez`: a pessoa dispensou este antes da hora.
 */
export const SITUACOES_DO_USO = ['reservado', 'saindo', 'feito', 'falhou', 'sem_resposta', 'nao_saiu', 'nao_desta_vez'] as const;
export type SituacaoDoUso = (typeof SITUACOES_DO_USO)[number];

export interface UsoParaContar {
  /** O dia da loja em que o lugar foi guardado (AAAA-MM-DD). */
  dia: string;
  situacao: SituacaoDoUso;
  /** Alguém disse "não era para fazer". */
  naoEra: boolean;
  /** O que ele custou, nos que têm o limite em reais. Zero: não foi cobrado. */
  centavos?: number;
}

/** O que ocupa lugar no limite: tudo o que saiu ou ainda pode sair. O que não saiu devolve o lugar. */
export const OCUPAM: readonly SituacaoDoUso[] = ['reservado', 'saindo', 'feito', 'falhou', 'sem_resposta'];
export const ocupa = (s: SituacaoDoUso): boolean => OCUPAM.includes(s);

const noPeriodo = (d: string, por: Por, hoje: string): boolean => (por === 'mes' ? d.slice(0, 7) === hoje.slice(0, 7) : d === hoje);

/** Quantas vezes já usou no dia (ou no mês), pela conta do limite. */
export const quantosUsou = (usos: readonly UsoParaContar[], por: Por, hoje: string): number =>
  usos.filter((u) => ocupa(u.situacao) && noPeriodo(u.dia, por, hoje)).length;
/** Quanto do limite já foi: as vezes ou, no que gasta, os centavos. Quem compara com o limite passa por aqui. */
export const gastoDe = (tipo: Tipo, usos: readonly UsoParaContar[], hoje: string): number => {
  const { por, limiteEmReais } = CATALOGO[tipo];
  return limiteEmReais ? usos.filter((u) => ocupa(u.situacao) && noPeriodo(u.dia, por, hoje)).reduce((t, u) => t + (u.centavos ?? 0), 0) : quantosUsou(usos, por, hoje);
};
/** O limite na mesma unidade de `gastoDe`. */
export const tetoDe = (tipo: Tipo, limite: number): number => (CATALOGO[tipo].limiteEmReais ? limite * 100 : limite);
/** Mais este cabe? No que gasta, o preço dele tem de caber no valor de cada um e no que sobra do dia. */
export const cabeNoLimite = (tipo: Tipo, a: { limite: number; valorCentavos: number | null }, usos: readonly UsoParaContar[], hoje: string, centavos: number): boolean =>
  CATALOGO[tipo].limiteEmReais ? centavos <= (a.valorCentavos ?? 0) && gastoDe(tipo, usos, hoje) + centavos <= tetoDe(tipo, a.limite) : gastoDe(tipo, usos, hoje) < tetoDe(tipo, a.limite);
export const noMes = (usos: readonly UsoParaContar[], hoje: string): number => quantosUsou(usos, 'mes', hoje);
export const noDiaDe = (usos: readonly UsoParaContar[], d: string): number => usos.filter((u) => ocupa(u.situacao) && u.dia === d).length;

/** As falhas seguidas, do uso mais novo para trás. O que não teve desfecho não soma nem interrompe. `usos`: do mais novo ao mais velho. */
export function falhasSeguidas(usos: readonly UsoParaContar[]): number {
  let n = 0;
  for (const u of usos) {
    if (u.situacao === 'feito') return n;
    if (u.situacao === 'falhou') n++;
  }
  return n;
}

/** Os "não era para fazer" que ainda contam: os dos últimos 30 dias. */
export const naoEraQueContam = <U extends UsoParaContar>(usos: readonly U[], hoje: string): U[] =>
  usos.filter((u) => u.naoEra && diasEntre(u.dia, hoje) < DIAS_DO_NAO_ERA);

/** O último pedido ficou sem confirmação? Enquanto não se sabe o que deu, ela não pede outro. */
export const esperaResposta = (usos: readonly UsoParaContar[]): boolean => usos.some((u) => u.situacao === 'sem_resposta');

/** Por que ela deve parar agora pelos usos que teve; null = segue. */
export function caiPelosUsos(usos: readonly UsoParaContar[], hoje: string): 'falhas' | 'nao_era' | null {
  if (falhasSeguidas(usos) >= FALHAS_QUE_PARAM) return 'falhas';
  return naoEraQueContam(usos, hoje).length >= NAO_ERA_QUE_PARAM ? 'nao_era' : null;
}

// ── a situação ──

/**
 * Por que uma autorização acabou antes da data. `parou`: alguém tocou em "Parar". `mudou` e `renovou`: deu lugar a outra, assinada de
 * novo. As outras são as que a fazem cair sozinha.
 */
export const FINS = ['parou', 'mudou', 'renovou', 'falhas', 'nao_era', 'acesso', 'ligacao', 'porta'] as const;
export type Fim = (typeof FINS)[number];
export const CAIU_SOZINHA: readonly Fim[] = ['falhas', 'nao_era', 'acesso', 'ligacao', 'porta'];
/** Deu lugar a outra: some da lista (a nova conta a história dela). */
export const DEU_LUGAR: readonly Fim[] = ['mudou', 'renovou'];

export type Situacao = 'sozinha' | 'acaba' | 'valendo' | 'parada' | 'venceu';
export const ORDEM_DA_SITUACAO: Readonly<Record<Situacao, number>> = { sozinha: 0, acaba: 1, valendo: 2, parada: 3, venceu: 4 };
export const SITUACAO_DITA: Readonly<Record<Situacao, string>> = {
  sozinha: 'Parou sozinha', acaba: 'Acaba logo', valendo: 'Valendo', parada: 'Parada', venceu: 'Venceu',
};

export interface ParaSituar {
  ate: string;
  fim: Fim | null;
}

/**
 * Ela acaba quando o turno do último dia fecha (SQ-5), e não à meia-noite com a cozinha cheia: no dia seguinte, segue valendo enquanto o
 * turno que abriu até o último dia estiver aberto. `turnoDesde`: o dia em que abriu o turno mais antigo ainda aberto na loja; null = nenhum.
 * O caixa esquecido aberto não estica nada: vale só até o dia seguinte acabar.
 */
export const aindaVale = (ate: string, hoje: string, turnoDesde: string | null): boolean =>
  hoje <= ate || (turnoDesde !== null && turnoDesde <= ate && hoje === somarDias(ate, 1));

/** A situação de uma autorização. É a única conta dela: a lista, a gaveta, a rotina e a conferência na hora de usar passam por aqui. */
export function situacaoDe(a: ParaSituar, hoje: string, turnoDesde: string | null = null): Situacao {
  if (a.fim === 'parou') return 'parada';
  if (a.fim) return 'sozinha';
  if (!aindaVale(a.ate, hoje, turnoDesde)) return 'venceu';
  return diasEntre(hoje, a.ate) <= DIAS_DO_ACABA_LOGO ? 'acaba' : 'valendo';
}
export const estaViva = (s: Situacao): boolean => s === 'valendo' || s === 'acaba';

// ── o que a lista e a gaveta dizem ──

export const vezes = (n: number): string => (n ? plural(n, 'vez', 'vezes') : 'Nenhuma vez');
export const faltaDito = (ate: string, hoje: string): string => {
  const n = diasEntre(hoje, ate);
  return n < 0 ? `há ${plural(-n, 'dia', 'dias')}` : n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`;
};
/** "hoje", "ontem", "amanhã"; mais longe, "no sábado, 15/05". */
export const diaDito = (dia: string, hoje: string): string => {
  const n = diasEntre(hoje, dia);
  return n === 0 ? 'hoje' : n === -1 ? 'ontem' : n === 1 ? 'amanhã' : noDia(dia, hoje);
};
export const limiteDito = (tipo: Tipo, limite: number): string => `Até ${oLimite(tipo, limite)} por ${CATALOGO[tipo].por === 'mes' ? 'mês' : 'dia'}`;

/** "De até R$ 2.000,00 cada", ao lado do limite. */
export const cadaDito = (valor: number | null): string | null => (valor ? `De até ${emReais(valor)} cada` : null);

/** "1 de 5", "R$ 18,40 de R$ 60,00". Com o limite baixado depois, "3, de até 2": o que já saiu continua escrito. */
export function gastoDito(tipo: Tipo, usos: readonly UsoParaContar[], limite: number, hoje: string): string {
  const [n, teto] = [gastoDe(tipo, usos, hoje), tetoDe(tipo, limite)];
  const dito = CATALOGO[tipo].limiteEmReais ? emReais : String;
  return n > teto ? `${dito(n)}, de até ${dito(teto)}` : `${dito(n)} de ${dito(teto)}`;
}

/** "1 de 5 hoje", "0 de 1 este mês"; a que não vale mais, "5 vezes em maio". */
export function quantasDito(tipo: Tipo, limite: number, usos: readonly UsoParaContar[], s: Situacao, hoje: string): string {
  const { por } = CATALOGO[tipo];
  if (estaViva(s)) return `${gastoDito(tipo, usos, limite, hoje)} ${por === 'mes' ? 'este mês' : 'hoje'}`;
  const n = noMes(usos, hoje);
  return `${n ? vezes(n) : 'Nenhuma'} em ${mesEscrito(hoje)}`;
}

/** Quando ela acaba, ou quando parou: o título e o dia. `fimEm`: o dia da loja em que parou. */
export function ateQuando(a: ParaSituar & { fimEm: string | null }, s: Situacao, hoje: string): { titulo: string; dia: string } {
  if ((s === 'sozinha' || s === 'parada') && a.fimEm) return { titulo: 'Parou', dia: diaDito(a.fimEm, hoje) };
  if (s === 'venceu') return { titulo: 'Acabou', dia: diaDito(a.ate, hoje) };
  return { titulo: `Acaba ${faltaDito(a.ate, hoje)}`, dia: noDia(a.ate, hoje) };
}

/** Três vezes no mês a mesma impressora: reiniciar sozinho não pode esconder o defeito. */
export const TEIMA_DE = 3;
export function teima(tipo: Tipo, usos: ReadonlyArray<UsoParaContar & { oQue: string }>, hoje: string): { oQue: string; vezes: number } | null {
  if (tipo !== 'impressao') return null;
  const conta = new Map<string, number>();
  for (const u of usos) if (ocupa(u.situacao) && noPeriodo(u.dia, 'mes', hoje)) conta.set(u.oQue, (conta.get(u.oQue) ?? 0) + 1);
  const [pior] = [...conta.entries()].filter(([, n]) => n >= TEIMA_DE).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return pior ? { oQue: pior[0], vezes: pior[1] } : null;
}

// ── "Com esse limite, N ainda viriam para você" ──

/** Nos dias em que aconteceu mais vezes que o limite, o que passou dele ainda vira pergunta. `porDia`: quantas vezes em cada dia. */
export const quantasViriam = (porDia: readonly number[], limite: number): number => porDia.reduce((t, n) => t + Math.max(0, n - limite), 0);

export interface PreviaDoLimite {
  vezes: number;
  maisCheio: number;
  viriam: number;
  texto: string;
}
/** A conta do limite sobre o que aconteceu de verdade nos últimos 30 dias. Sem nenhuma vez, diz isso, e não "nenhuma viria". */
export function previaDoLimite(tipo: Tipo, porDia: readonly number[], limite: number): PreviaDoLimite {
  const total = porDia.reduce((t, n) => t + n, 0);
  const maisCheio = porDia.length ? Math.max(...porDia) : 0;
  const viriam = CATALOGO[tipo].por === 'mes' ? 0 : quantasViriam(porDia, limite);
  const base = { vezes: total, maisCheio, viriam };
  if (tipo === 'plano') return { ...base, texto: 'Acontece uma vez por mês. Antes de pedir, aparece em "O que pede você".' };
  if (!total) return { ...base, texto: 'Nos últimos 30 dias, isso não aconteceu nenhuma vez.' };
  return { ...base, texto: `Nos últimos 30 dias, isso aconteceu ${vezes(total)}. No dia mais cheio, ${maisCheio}. ${ficaPara(viriam, 'nenhuma')}` };
}
const ficaPara = (viriam: number, nenhum: string): string =>
  viriam ? `Com esse limite, ${viriam} ainda ${viriam === 1 ? 'viria' : 'viriam'} para você.` : `Com esse limite, ${nenhum} viria para você.`;

/** O mesmo, no boleto: os que passam do valor e os que passam da quantidade do mês ainda viram pergunta. `valores`: os dos últimos 30 dias. */
export function previaDoBoleto(valores: readonly number[], limite: number, valor: number): PreviaDoLimite {
  const viriam = valores.length - Math.min(limite, valores.filter((v) => v <= valor).length);
  const texto = valores.length ? `Nos últimos 30 dias, você mandou ${plural(valores.length, 'boleto', 'boletos')}. ${ficaPara(viriam, 'nenhum')}` : 'Nos últimos 30 dias, você não mandou nenhum boleto.';
  return { vezes: valores.length, maisCheio: 0, viriam, texto };
}

/**
 * O mesmo, no entregador de fora: as que passam do valor por pedido, e as que chegam com o dia já gasto, ainda viram pergunta. `corridas`: as dos
 * últimos 30 dias, na ordem em que foram chamadas.
 */
export function previaDoDeFora(corridas: ReadonlyArray<{ dia: string; centavos: number }>, limite: number, valor: number): PreviaDoLimite {
  if (!corridas.length) return { vezes: 0, maisCheio: 0, viriam: 0, texto: 'Nos últimos 30 dias, nenhum entregador de fora foi chamado.' };
  const noDia = new Map<string, number>(), pelaFrase = new Map<string, number>();
  let viriam = 0;
  for (const c of corridas) {
    noDia.set(c.dia, (noDia.get(c.dia) ?? 0) + c.centavos);
    const com = (pelaFrase.get(c.dia) ?? 0) + c.centavos;
    if (c.centavos > valor || com > limite * 100) viriam++;
    else pelaFrase.set(c.dia, com);
  }
  const maisCheio = Math.max(...noDia.values());
  return {
    vezes: corridas.length, maisCheio, viriam,
    texto: `Nos últimos 30 dias, ${corridas.length === 1 ? 'foi 1 corrida' : `foram ${corridas.length} corridas`} de fora. No dia mais caro, ${emReais(maisCheio)}. ${ficaPara(viriam, 'nenhuma')}`,
  };
}

// ── o boleto de quem já usava (SQ-3) ──

/** Quem já tinha o boleto por foto entrando sozinho continua assim por estes dias, com a frase esperando a assinatura. */
export const DIAS_DE_QUEM_JA_USA = 30;
/** O último dia como antes. `desde`: o dia em que a frase foi oferecida. */
export const ateQuandoComoAntes = (desde: string): string => somarDias(desde, DIAS_DE_QUEM_JA_USA);

/** Por que o boleto em que tudo confere virou pergunta. É também o motivo que fica guardado no documento. */
export const PORQUES_DO_BOLETO = ['sem_autorizacao', 'acima_do_valor', 'acima_do_limite', 'encaminhada', 'outra_assinou', 'outra_loja', 'autorizacao_parada'] as const;
export type PorqueDoBoleto = (typeof PORQUES_DO_BOLETO)[number];
export interface BoletoLidoDaFoto {
  centavos: number;
  encaminhada: boolean;
  /** Quem mandou é quem assinou? */
  deQuemAssinou: boolean;
}
/**
 * O boleto em que tudo confere entra pela frase? null = entra. Ela é "sempre que VOCÊ mandar a foto": a que veio de outra pessoa, encaminhada,
 * é pergunta. `impede`: o que já não deixaria a frase valer (parou, acabou, o acesso, o módulo, um uso sem desfecho).
 */
export function porqueNaoPelaFrase(a: { limite: number; valorCentavos: number | null }, b: BoletoLidoDaFoto, usados: number, impede: boolean): PorqueDoBoleto | null {
  if (impede) return 'autorizacao_parada';
  if (!b.deQuemAssinou) return 'outra_assinou';
  if (b.encaminhada) return 'encaminhada';
  if (!a.valorCentavos || !(b.centavos > 0) || b.centavos > a.valorCentavos) return 'acima_do_valor';
  return usados >= a.limite ? 'acima_do_limite' : null;
}

// ── o que ainda dá para autorizar ──

export interface VivaNaLoja {
  tipo: Tipo;
  lojas: readonly string[];
}
/** As lojas em que ainda não vale uma autorização deste tipo. */
export const lojasSemEla = (tipo: Tipo, lojas: readonly string[], vivas: readonly VivaNaLoja[]): string[] =>
  lojas.filter((l) => !vivas.some((v) => v.tipo === tipo && v.lojas.includes(l)));

// ── a oferta (SQ-6) ──

/** Quantas vezes seguidas a pessoa disse "sim", da resposta mais nova para trás. Uma recusa zera. */
export function seguidas(respostas: ReadonlyArray<{ sim: boolean }>): number {
  const i = respostas.findIndex((r) => !r.sim);
  return i < 0 ? respostas.length : i;
}

/** O prazo das que mexem com dinheiro (SQ-10): os dias sem erro que já passaram, e quando elas entram. */
export function provaSemErro(ultimoErro: string | null, primeira: string | null, hoje: string, prova: number): { dias: number; quando: string } | null {
  const desde = ultimoErro ?? primeira;
  return desde ? { dias: Math.max(0, diasEntre(desde, hoje)), quando: somarDias(desde, prova) } : null;
}

export const diaMes = diaCurto;
