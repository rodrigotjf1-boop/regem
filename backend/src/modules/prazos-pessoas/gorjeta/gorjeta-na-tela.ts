// A PARTE "GORJETA" PRONTA PARA A TELA: a mesma forma para o presidente, para o gerente e para o Mister, com as palavras do protótipo
// (`mockups/regem-prazos-das-pessoas.html`). Sem banco e sem relógio.
//
// Quem não vê valores recebe as horas e os pontos, e mais nada: nem o que entrou, nem a parte de ninguém, nem o percentual que fica na loja.
import { pessoaNaTela, quandoFoi } from '../../contas-a-pagar/contas-na-tela';
import type { OndeFica } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { horasEscritas } from '../../mister/mister-ponto-do-mes';
import { mesSeguinte } from '../../pacote-contador/pacote.prazos';
import { mesComAno, mesEscrito } from '../../pacote-contador/pacote.textos';
import type { Tom, Topo } from '../gaveta-do-prazo';
import type { Contador } from '../prazos-pessoas.comum';
import { versaoDe } from '../prazos-pessoas.comum';
import type { Fonte } from '../regras-dos-prazos';
import { CADASTRO_DO_CONTADOR, comMaiuscula, diaBr, emReais, nomes, plural } from '../textos';
import type { FormaDeDividir } from './conta-da-gorjeta';
import type { DaLojaNoFisco, EventoDaGorjeta, Fechamento, Reabertura, RegraGravada } from './gorjeta.leitura';
import type { ChaveDaFalta, DivisaoDoMes, FaltaParaFechar, ForaDaDivisao, NaDivisao } from './mes-da-gorjeta';
import { DE_ONDE_VEM, recadoDoImposto, type OrigemDaRegra } from './regras-da-gorjeta';
import type { TaxaDaLoja } from './taxa-do-mes.leitura';

// ─── Os meses ─────────────────────────────────────────────────────────────

/** Até quantos meses para trás dá para ver e fechar. */
export const MESES_PARA_TRAS = 12;
export const mesDe = (dia: string): string => dia.slice(0, 7);
/** Do mês em curso para trás. */
export const mesesDaGorjeta = (hoje: string): { mes: string; nome: string }[] =>
  Array.from({ length: MESES_PARA_TRAS + 1 }, (_, i) => mesSeguinte(mesDe(hoje), -i)).map((mes) => ({ mes, nome: mesComAno(mes) }));

// ─── A situação de cada loja ──────────────────────────────────────────────────────

export type SituacaoDaLoja = 'em_curso' | 'sem_regra' | 'sem_taxa' | 'aberta' | 'reaberta' | 'fechada';
const SITUACAO: Readonly<Record<SituacaoDaLoja, { rotulo: string; tom: Tom }>> = {
  em_curso: { rotulo: 'O mês não acabou', tom: 'neu' },
  sem_regra: { rotulo: 'Falta a regra', tom: 'ouro' },
  sem_taxa: { rotulo: 'Sem taxa no mês', tom: 'neu' },
  aberta: { rotulo: 'Por fechar', tom: 'info' },
  reaberta: { rotulo: 'Reaberta', tom: 'warn' },
  fechada: { rotulo: 'Fechada', tom: 'ok' },
};

/** Só com o que se lê barato de todas as lojas: se falta a hora de alguém, só a loja aberta na tela diz. */
export function situacaoDaLoja(o: { mes: string; hoje: string; temRegra: boolean; taxa: number; fechado: boolean; reaberto: boolean }): SituacaoDaLoja {
  if (o.fechado) return 'fechada';
  if (o.mes >= mesDe(o.hoje)) return 'em_curso';
  if (o.taxa <= 0) return 'sem_taxa';
  if (!o.temRegra) return 'sem_regra';
  return o.reaberto ? 'reaberta' : 'aberta';
}
export interface LojaNaLista {
  id: string;
  nome: string;
  situacao: SituacaoDaLoja;
  rotulo: string;
  tom: Tom;
}
export const lojaNaLista = (loja: { id: string; nome: string }, situacao: SituacaoDaLoja): LojaNaLista => ({ ...loja, situacao, ...SITUACAO[situacao] });

// ─── Para onde vai a planilha ──────────────────────────────────────────────────────

export const NO_PACOTE: OndeFica = { texto: 'Financeiro › Pacote do contador', rota: '/financeiro?pacote=mes' };

/** O contador do cadastro, e se o pacote do contador já leva a parte de cada um a quem faz a folha. */
export interface ParaQuemVai {
  contador: Contador | null;
  noPacote: boolean;
}
export type ComoVai = 'pacote' | 'whatsapp' | 'ninguem';
export const comoVai = (p: ParaQuemVai): ComoVai => (p.noPacote ? 'pacote' : p.contador?.whatsapp ? 'whatsapp' : 'ninguem');
/** Quem a tela mostrou que recebe: mudou o cadastro depois, quem manda vê de novo antes. */
export const versaoDoContato = (c: Contador): string => versaoDe(['contato', c.nome, c.whatsapp]);

/** O começo do envio fica gravado antes de a mensagem sair, e o fim depois: a tela nunca diz que foi sem ter ido. */
export const FASES_DO_ENVIO = ['comecou', 'foi', 'nao_foi', 'incerto'] as const;
export type FaseDoEnvio = (typeof FASES_DO_ENVIO)[number];
/** Quanto esperar pela resposta do WhatsApp. Passou disso sem o fim gravado, não dá para saber se foi. */
export const ESPERA_DO_ENVIO_MS = 2 * 60_000;
export type SituacaoDoEnvio = 'nao_mandada' | 'mandando' | Exclude<FaseDoEnvio, 'comecou'>;

/** Como ficou a planilha deste fechamento, pelo último acontecimento dela. */
export function situacaoDoEnvio(ultimo: Pick<EventoDaGorjeta, 'detalhe' | 'em'> | null, agora: string): SituacaoDoEnvio {
  const fase = ultimo?.detalhe.fase as FaseDoEnvio | undefined;
  if (!fase) return 'nao_mandada';
  if (fase !== 'comecou') return fase;
  return Date.parse(agora) - Date.parse(ultimo!.em) < ESPERA_DO_ENVIO_MS ? 'mandando' : 'incerto';
}

export interface EnvioNaTela {
  como: ComoVai;
  situacao: SituacaoDoEnvio;
  /** O que acontece ao fechar, ou o que já aconteceu. */
  texto: string;
  onde: OndeFica | null;
  /** Quem recebe, para o diálogo. Nulo: não há a quem mandar por aqui. */
  para: string | null;
  /** Dá para mandar agora, com o PIN: quem manda devolve a versão. */
  podeMandar: boolean;
  versao: string | null;
}

function envioNaTela(p: ParaQuemVai, ultimo: EventoDaGorjeta | null, fechado: boolean, l: Pick<LidoDaLoja, 'lidoEm' | 'loja'>): EnvioNaTela {
  const como = comoVai(p);
  const situacao = situacaoDoEnvio(ultimo, l.lidoEm);
  const quem = p.contador?.nome ?? 'a contabilidade';
  const podeMandar = fechado && como === 'whatsapp' && situacao !== 'mandando';
  const base = { como, situacao, onde: null, podeMandar, versao: podeMandar ? versaoDoContato(p.contador!) : null, para: como === 'whatsapp' ? p.contador!.nome : null };
  const foi = ultimo?.detalhe.para ?? quem;
  if (situacao === 'foi') return { ...base, texto: `A planilha foi a ${foi} ${quandoFoi(ultimo!.em, l.loja.hoje)}.` };
  if (situacao === 'mandando') return { ...base, texto: `A planilha está indo para ${foi}.` };
  if (situacao === 'incerto') return { ...base, texto: `O WhatsApp da loja não respondeu, e não dá para saber se a planilha foi. Confira na conversa com ${foi} antes de mandar de novo.` };
  if (como === 'pacote') return { ...base, onde: NO_PACOTE, texto: 'A parte de cada um vai no pacote do contador, com o resto do mês.' };
  if (situacao === 'nao_foi') return { ...base, texto: `A planilha não foi. ${ultimo!.detalhe.motivo ?? ''}`.trim() };
  if (como === 'whatsapp') return { ...base, texto: fechado ? 'A planilha ainda não foi à contabilidade.' : `A planilha vai a ${quem}, pelo WhatsApp da loja.` };
  const falta = p.contador ? `falta o WhatsApp de ${p.contador.nome} no cadastro` : 'falta cadastrar o contador';
  return { ...base, onde: CADASTRO_DO_CONTADOR, texto: `A planilha fica aqui para baixar: ${falta}.` };
}

// ─── O que a tela mostra de uma loja ──────────────────────────────────────────────────

export type SituacaoAberta = Exclude<SituacaoDaLoja, 'aberta' | 'reaberta'> | 'falta' | 'pronta';

export interface LinhaDoQueEntrou {
  nome: string;
  detalhe: string;
  centavos: number;
}
export interface OQueEntrou {
  formas: LinhaDoQueEntrou[];
  total: LinhaDoQueEntrou;
  /** O que a regra deixa na loja. Nulo: nada. */
  fica: LinhaDoQueEntrou | null;
  /** Nulo: sem a regra, o Regem só soma. */
  dividir: LinhaDoQueEntrou | null;
}
export interface LinhaDaDivisao {
  id: string;
  nome: string;
  funcao: string;
  pontos: number | null;
  /** "182 h". */
  horas: string | null;
  nota: string | null;
  pendente: boolean;
  /** Nulo: quem olha não vê valores, ou ainda falta algo para a conta sair. */
  centavos: number | null;
}
export interface ParaConferir {
  /** `folha`: a pergunta de depois de fechar, que o presidente responde aqui mesmo. */
  chave: ChaveDaFalta | 'folha' | 'imposto';
  titulo: string;
  texto: string;
  onde: OndeFica | null;
  pessoaId: string | null;
  podeFicarFora: boolean;
  fonte: Fonte | null;
  /** Impede de fechar. */
  falta: boolean;
}
export interface PassoNaTela {
  id: string;
  texto: string;
  quem: string;
  quando: string;
  em: string;
}
export interface LojaNaTela {
  id: string;
  nome: string;
  situacao: SituacaoAberta;
  topo: Topo;
  /** O que a pessoa viu: quem fecha a devolve. Só o presidente a recebe. */
  versao: string | null;
  regra: { texto: string; detalhe: string; forma: FormaDeDividir } | null;
  entrou: OQueEntrou | null;
  divisao: { porHoras: boolean; linhas: LinhaDaDivisao[]; fora: ForaDaDivisao[]; pe: string } | null;
  conferir: ParaConferir[];
  conferencia: {
    /** O que o gerente confere: as horas, os pontos e quem entra. */
    versao: string;
    pode: boolean;
    feita: { texto: string; mudou: boolean } | null;
  } | null;
  fechar: { titulo: string; linhas: { nome: string; valor: string }[]; texto: string } | null;
  fechamento: {
    id: string;
    podeReabrir: boolean;
    /** O que mudou no ponto e nas vendas depois de fechar. O mês fechado não se mexe. */
    mudou: string[];
    /** "A gorjeta foi para a folha?" Nula: ninguém respondeu ainda. */
    folha: { foi: boolean; texto: string } | null;
  } | null;
  envio: EnvioNaTela | null;
  historico: PassoNaTela[];
}

export interface LidoDaLoja {
  loja: { id: string; nome: string; hoje: string };
  mes: string;
  /** O instante da leitura: é dele que se conta a espera pelo WhatsApp. */
  lidoEm: string;
  regra: RegraGravada | null;
  noFisco: DaLojaNoFisco;
  taxa: TaxaDaLoja | null;
  /** A conta de agora. No mês fechado, com a regra e as funções dele. Nula: sem regra, sem taxa ou com o mês em curso. */
  agora: DivisaoDoMes | null;
  fechado: { f: Fechamento; dentro: NaDivisao[]; fora: ForaDaDivisao[]; mudou: { texto: string; comValor: boolean }[] } | null;
  reaberto: Reabertura | null;
  eventos: EventoDaGorjeta[];
  para: ParaQuemVai;
  pessoaVe: boolean;
}
export interface QuemOlha {
  /** O id de quem está na tela: a linha dele vira "você". */
  eu: string;
  ehPresidente: boolean;
  comValores: boolean;
  podeGravar: boolean;
}

/** O que o gerente confere, sem nenhum valor. Mudou uma hora, um ponto ou quem entra, a conferência dele deixa de valer. */
export const versaoDasHoras = (mes: string, d: Pick<DivisaoDoMes, 'dentro' | 'fora' | 'faltas'>): string =>
  versaoDe(['horas', mes, d.dentro.map((p) => [p.id, p.pontos, p.minutos, p.nota]), d.fora.filter((p) => !p.soPresidente).map((p) => [p.id, p.porque]), d.faltas.map((f) => [f.chave, f.pessoaId])]);

/** Tudo o que o fechamento grava, e para quem a planilha vai (V125): mudou qualquer coisa, quem fecha vê de novo antes. */
export const versaoDoMes = (l: Pick<LidoDaLoja, 'loja' | 'mes' | 'regra' | 'taxa' | 'para'>, d: DivisaoDoMes): string =>
  versaoDe([
    'mes', l.loja.id, l.mes, l.regra, l.taxa?.total ?? 0, (l.taxa?.formas ?? []).map((f) => [f.forma, f.centavos]), d.dentro, d.fora, d.faltas.map((f) => [f.chave, f.pessoaId]),
    d.conta && [d.conta.fica, d.conta.dividido], comoVai(l.para), l.para.contador?.nome ?? null, l.para.contador?.whatsapp ?? null,
  ]);

const COMO_DIVIDE: Readonly<Record<FormaDeDividir, string>> = { horas: 'Horas × pontos da função', igual: 'Por igual' };
export const regraEscrita = (r: { forma: FormaDeDividir; origem: OrigemDaRegra }): string => `${COMO_DIVIDE[r.forma]}, ${DE_ONDE_VEM[r.origem]}`;
const quantoFica = (retem: number): string => (retem ? `Ficam ${retem}% na loja` : 'Nada fica na loja');
/** Como uma loja divide, numa linha só, para os Ajustes. */
export const regraNosAjustes = (r: RegraGravada | null): string => (r ? `${regraEscrita(r)}. ${quantoFica(r.retem)}.` : 'Ainda não definida. O Regem só soma.');

const NA_FOLHA: Readonly<Record<string, string>> = {
  dinheiro: 'A taxa paga no caixa também vai', pix_transferido: 'Caiu na conta do dono. Vai para a folha do mesmo jeito', sem: 'A forma não ficou gravada na conta. Vai para a folha',
};

function oQueEntrou(l: LidoDaLoja, d: DivisaoDoMes | null): OQueEntrou {
  const f = l.fechado?.f;
  const doMes = mesEscrito(l.mes);
  const formas = f ? f.entrou : (l.taxa?.formas ?? []);
  const total = f ? f.total : (l.taxa?.total ?? 0);
  const conta = f ?? d?.conta ?? null;
  const retem = f?.regra.retem ?? l.regra?.retem ?? 0;
  return {
    formas: formas.map((x) => ({ nome: x.nome, detalhe: NA_FOLHA[x.forma] ?? 'Vai para a folha', centavos: x.centavos })),
    total: { nome: 'Total', detalhe: l.mes >= mesDe(l.loja.hoje) ? `A taxa de serviço das contas de ${doMes}, até agora` : `A taxa de serviço das contas de ${doMes}`, centavos: total },
    fica: conta && conta.fica > 0 ? { nome: 'Fica na loja', detalhe: `${retem}%, para os encargos`, centavos: -conta.fica } : null,
    dividir: conta ? { nome: 'Para dividir', detalhe: plural(f ? f.pessoas : d!.dentro.length, 'pessoa', 'pessoas'), centavos: conta.dividido } : null,
  };
}

const PE: Readonly<Record<FormaDeDividir, string>> = {
  igual: 'Cada um recebe a mesma parte. O centavo que sobra vai para os primeiros da lista.',
  horas: 'A parte é horas × pontos sobre o total. O centavo que sobra vai para quem ficou mais perto do próximo.',
};

function divisaoNaTela(forma: FormaDeDividir, d: { dentro: readonly NaDivisao[]; fora: readonly ForaDaDivisao[] }, v: QuemOlha): NonNullable<LojaNaTela['divisao']> {
  return {
    porHoras: forma === 'horas',
    linhas: d.dentro.map((p) => ({
      id: p.id, nome: p.nome, funcao: p.funcao, pontos: p.pontos, nota: p.nota, pendente: p.pendente, centavos: v.comValores ? p.centavos : null,
      // A hora que ainda falta não vale zero.
      horas: p.minutos === null || (p.pendente && !p.minutos) ? null : horasEscritas(p.minutos),
    })),
    fora: d.fora.filter((p) => v.ehPresidente || !p.soPresidente).map((p) => ({ ...p })),
    pe: PE[forma],
  };
}

/** Quem não vê valores não sabe quanto a loja quer guardar: só que falta o presidente acertar. */
const faltaNaTela = (f: FaltaParaFechar, v: QuemOlha): ParaConferir => ({
  ...(f.chave === 'reter' && !v.comValores ? { ...f, titulo: 'A regra da loja', texto: 'O presidente precisa acertar a regra antes de fechar.', onde: null } : f),
  podeFicarFora: f.podeFicarFora && v.ehPresidente, fonte: null, falta: true,
});
const recado = (chave: 'folha' | 'imposto', titulo: string, texto: string, onde: OndeFica | null = null, fonte: Fonte | null = null): ParaConferir => ({
  chave, titulo, texto, onde, pessoaId: null, podeFicarFora: false, fonte, falta: false,
});

function situacaoAberta(l: LidoDaLoja): SituacaoAberta {
  const s = situacaoDaLoja({ mes: l.mes, hoje: l.loja.hoje, temRegra: l.regra !== null, taxa: l.taxa?.total ?? 0, fechado: l.fechado !== null, reaberto: l.reaberto !== null });
  if (s !== 'aberta' && s !== 'reaberta') return s;
  return l.agora?.faltas.length ? 'falta' : 'pronta';
}

function topoDaLoja(l: LidoDaLoja, s: SituacaoAberta, v: QuemOlha, envio: EnvioNaTela | null): Topo {
  const mes = comMaiuscula(mesEscrito(l.mes));
  const dele = v.ehPresidente ? '' : ' Quem fecha é o presidente.';
  const { hoje } = l.loja;
  switch (s) {
    case 'fechada': {
      const f = l.fechado!.f;
      return { tom: 'ok', titulo: `${mes} fechado`, texto: `Por ${pessoaNaTela({ por: f.porId, nome: f.por, perfil: 'presidente' }, v.eu)}, ${quandoFoi(f.em, hoje)}.${envio ? ` ${envio.texto}` : ''}` };
    }
    case 'em_curso':
      return { tom: 'info', titulo: `${mes} ainda não acabou`, texto: `Dá para fechar a partir de ${diaBr(`${mesSeguinte(l.mes)}-01`)}.` };
    case 'sem_taxa':
      return { tom: 'neu', titulo: `Nenhuma taxa de serviço em ${mesEscrito(l.mes)}`, texto: 'As contas desta loja não tiveram taxa de serviço no mês. Não há o que dividir.' };
    case 'sem_regra':
      return {
        tom: 'ouro', titulo: 'Falta a regra para dividir',
        texto: `Pode estar na convenção, num acordo da loja ou no contrato. Sem ela confirmada, o Regem só soma o que entrou.${v.ehPresidente ? '' : ' Quem confirma é o presidente.'}`,
      };
    case 'falta': {
      const n = l.agora!.faltas.length;
      const antes = l.reaberto ? `${mes} foi reaberto ${quandoFoi(l.reaberto.em, hoje)}. ` : '';
      return { tom: 'warn', titulo: `Falta acertar ${plural(n, 'coisa', 'coisas')} para fechar ${mesEscrito(l.mes)}`, texto: `${antes}A parte de cada um só sai com as horas e os pontos de todos.${dele}` };
    }
    default:
      return {
        tom: 'info', titulo: l.reaberto ? `${mes} foi reaberto, e a conta está pronta` : `A conta de ${mesEscrito(l.mes)} está pronta`,
        texto: `Confira as horas e os pontos${v.ehPresidente ? ' e feche com o PIN' : ''}.${dele}`,
      };
  }
}

// ─── O que aconteceu ──────────────────────────────────────────────────────────

/** Como a regra ficou, com o que mudou nela. Quem não vê valores não lê o percentual. */
function mudancaDaRegra(d: Record<string, unknown>, comValores: boolean): string {
  const para = (d.para ?? null) as { forma: FormaDeDividir | null; origem: OrigemDaRegra | null; retem: number } | null;
  const de = (d.de ?? null) as typeof para;
  const funcoes = Array.isArray(d.funcoes) ? (d.funcoes as { nome: string; entra: boolean; pontos: number | null }[]) : [];
  const partes: string[] = [];
  if (!para?.forma || !para.origem) partes.push(de?.forma ? 'Tirou a regra da divisão' : 'Mexeu nos pontos das funções');
  else if (de?.forma !== para.forma || de?.origem !== para.origem) partes.push(`Confirmou a regra: ${regraEscrita({ forma: para.forma, origem: para.origem }).toLocaleLowerCase('pt-BR')}`);
  else partes.push('Mudou a regra da divisão');
  if (comValores && para && (de?.retem ?? 0) !== para.retem) partes.push(quantoFica(para.retem));
  const ditas = funcoes.map((f) => (!f.entra ? `${f.nome} não entra` : f.pontos === null ? `${f.nome} entra` : `${f.nome}: ${plural(f.pontos, 'ponto', 'pontos')}`));
  if (ditas.length) partes.push(nomes(ditas, 6));
  return partes.join('. ');
}

function passo(e: EventoDaGorjeta, l: LidoDaLoja, v: QuemOlha): PassoNaTela {
  const doMes = mesEscrito(e.mes ?? l.mes);
  const d = e.detalhe;
  const texto = ((): string => {
    switch (e.acao) {
      case 'regra': return mudancaDaRegra(d, v.comValores);
      case 'conferiu': return 'Conferiu as horas e os pontos';
      case 'fechou': return `Fechou ${doMes}${v.comValores && d.dividido ? `: ${emReais(Number(d.dividido))} para ${plural(Number(d.pessoas), 'pessoa', 'pessoas')}` : ''}`;
      case 'reabriu': return `Reabriu ${doMes}${v.ehPresidente && d.motivo ? `: ${d.motivo}` : ''}`;
      case 'mandou': {
        const aQuem = d.para ? `a ${d.para}` : 'à contabilidade';
        return d.fase === 'nao_foi' ? `Tentou mandar a planilha ${aQuem}, e ela não foi` : `Mandou a planilha ${aQuem}${d.fase === 'incerto' ? ', sem a confirmação do WhatsApp' : ''}`;
      }
      case 'perguntou': return d.assunto === 'folha' ? 'Perguntou da folha à contabilidade' : 'Perguntou à contabilidade qual é a regra';
      case 'folha': return d.foi ? 'Conferiu que a gorjeta foi para a folha' : 'Anotou que a gorjeta não foi para a folha';
    }
  })();
  return { id: e.id, texto, quem: pessoaNaTela({ por: e.porId, nome: e.nome, perfil: e.perfil }, v.eu), quando: quandoFoi(e.em, l.loja.hoje), em: e.em };
}

// ─── A loja inteira ───────────────────────────────────────────────────────────

const doFechamento = (l: LidoDaLoja, acao: EventoDaGorjeta['acao']): EventoDaGorjeta | null =>
  l.eventos.find((e) => e.acao === acao && e.fechamentoId === l.fechado?.f.id) ?? null;

/** O gerente diz que conferiu quando não falta mais hora nem ponto de ninguém. O que fica na loja é assunto do presidente. */
export const podeConferir = (v: Pick<QuemOlha, 'ehPresidente' | 'podeGravar'>, d: Pick<DivisaoDoMes, 'faltas'>): boolean =>
  v.podeGravar && !v.ehPresidente && d.faltas.every((f) => f.chave === 'reter');

export function lojaNaTela(l: LidoDaLoja, v: QuemOlha): LojaNaTela {
  const s = situacaoAberta(l);
  const { agora, fechado } = l;
  const forma = fechado?.f.regra.forma ?? l.regra?.forma ?? null;
  const regra = fechado?.f.regra ?? l.regra;
  const d = fechado ?? agora;
  const envio = v.ehPresidente && (fechado || s === 'pronta') ? envioNaTela(l.para, fechado ? doFechamento(l, 'mandou') : null, fechado !== null, l) : null;
  const total = fechado?.f.total ?? l.taxa?.total ?? 0;
  const imposto = v.ehPresidente && regra
    ? recadoDoImposto({ hoje: l.loja.hoje, total, retem: regra.retem, teto: l.noFisco.teto.ate, simples: l.noFisco.aliquota !== null, aliquota: l.noFisco.aliquota?.efetiva ?? null })
    : null;
  const conferiu = l.eventos.find((e) => e.acao === 'conferiu' && e.mes === l.mes) ?? null;
  const dita = v.ehPresidente && fechado ? doFechamento(l, 'folha') : null;
  const folha = dita && { foi: dita.detalhe.foi === true, texto: `Anotado ${quandoFoi(dita.em, l.loja.hoje)}.` };
  const versaoAgora = agora && !fechado ? versaoDasHoras(l.mes, agora) : null;

  return {
    id: l.loja.id, nome: l.loja.nome, situacao: s, topo: topoDaLoja(l, s, v, envio),
    versao: v.ehPresidente && agora && !fechado ? versaoDoMes(l, agora) : null,
    regra: regra && forma ? {
      forma, texto: regraEscrita(regra),
      detalhe: `${fechado ? 'A do fechamento, confirmada' : 'Confirmada'} por ${regra.por ?? 'alguém da equipe'} ${quandoFoi(regra.em, l.loja.hoje)}.${v.comValores ? ` ${quantoFica(regra.retem)}.` : ''}`,
    } : null,
    entrou: v.comValores && total > 0 ? oQueEntrou(l, agora) : null,
    divisao: d && forma ? divisaoNaTela(forma, d, v) : null,
    conferir: [
      ...(agora && !fechado ? agora.faltas.map((f) => faltaNaTela(f, v)) : []),
      ...(v.ehPresidente && fechado && !folha?.foi ? [recado('folha', 'A gorjeta foi para a folha?', `Ela conta para férias, 13º, FGTS e INSS.${folha ? ` Ainda não tinha ido. ${folha.texto}` : ''}`)] : []),
      ...(imposto ? [recado('imposto', imposto.titulo, imposto.texto, imposto.onde, imposto.fonte)] : []),
    ],
    conferencia: versaoAgora ? {
      versao: versaoAgora, pode: podeConferir(v, agora!),
      feita: conferiu && {
        texto: `Conferido por ${pessoaNaTela({ por: conferiu.porId, nome: conferiu.nome, perfil: conferiu.perfil }, v.eu)}, ${quandoFoi(conferiu.em, l.loja.hoje)}`,
        mudou: conferiu.detalhe.versao !== versaoAgora,
      },
    } : null,
    fechar: v.ehPresidente && s === 'pronta' && agora?.conta && envio ? {
      titulo: `Fechar a gorjeta de ${mesEscrito(l.mes)}?`,
      linhas: [
        { nome: 'Para a equipe', valor: emReais(agora.conta.dividido) }, { nome: 'Fica na loja', valor: agora.conta.fica ? emReais(agora.conta.fica) : 'Nada' },
        { nome: 'Quantas pessoas', valor: String(agora.dentro.length) },
      ],
      texto: `${envio.texto}${l.pessoaVe ? ' Cada pessoa passa a ver a parte dela.' : ''} Para reabrir, só com o motivo.`,
    } : null,
    fechamento: fechado ? {
      id: fechado.f.id, podeReabrir: v.ehPresidente, mudou: fechado.mudou.filter((m) => v.comValores || !m.comValor).map((m) => m.texto), folha,
    } : null,
    envio,
    historico: l.eventos.filter((e) => e.detalhe.fase !== 'comecou').slice(0, 20).map((e) => passo(e, l, v)),
  };
}

/** A venda e a pessoa sem loja, numa empresa de várias: ninguém divide o que é delas, e isso se diz. */
export function semLojaNaTela(taxa: number, pessoas: readonly string[]): string | null {
  const partes = [
    ...(taxa > 0 ? [`${emReais(taxa)} de taxa em contas sem loja gravada`] : []),
    ...(pessoas.length ? [`${nomes([...pessoas], 4)} sem loja no cadastro`] : []),
  ];
  return partes.length ? `Fora da divisão de todas as lojas: ${nomes(partes)}.` : null;
}
