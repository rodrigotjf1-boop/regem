import { REGRA_DA_CONTESTACAO, type CanalQueContesta } from '../../../common/contestar-no-aplicativo';
import { diaCurto, somarDias } from '../../../common/horario-da-data';
import { formatarReais } from '../../../util/dinheiro';
import { maiuscula, NO, O, plural } from '../achado';
import { falta } from '../linha-do-achado';
import {
  diaDe, emOrdem, horaDe, motivoDe, motivoEscrito, MOTIVOS_DITOS, MOTIVOS_QUE_NAO_DAO, nomeDoCanal, pedeAlguem, porPrazo, prazoDe, provaDe, situacaoDe, somaDe, textoPara, type Fatos, type Marca, type Motivo, type MotivoDito, type Passo, type Situacao,
} from './contestar';

// "CANCELAMENTOS PARA CONTESTAR" como a tela mostra: a faixa, o que pede a pessoa, a soma dos 90 dias, a lista e a gaveta de cada pedido. Aqui se
// decide o que cada um vê: valor em reais só sai para o presidente (AP-15), e quem não é ele nem recebe o campo. A tela só desenha.

export type Chip = { tom: 'ok' | 'warn' | 'info' | 'neu'; texto: string };
const CHIP: Readonly<Record<Situacao, Chip>> = {
  da: { tom: 'warn', texto: 'Dá para contestar' },
  ver: { tom: 'info', texto: 'Olhe no aplicativo' },
  analise: { tom: 'info', texto: 'Em análise' },
  voltou: { tom: 'ok', texto: 'O dinheiro voltou' },
  nao: { tom: 'neu', texto: 'Não dá' },
};

export type LinhaDoCancelamento = {
  id: string;
  numero: string;
  canal: CanalQueContesta;
  app: string;
  loja: string;
  /** "05/01, 19:20". */
  cancelado: string;
  motivo: string;
  /** Nulo: o valor é com o presidente. */
  valor: string | null;
  /** O dia até quando dá, e quanto falta; ou em que pé está o que já foi contestado. */
  prazo: { texto: string; nota: string | null };
  situacao: Situacao;
  chip: Chip;
  /** A pessoa deixou para lá: continua na lista, e não pede ninguém. */
  largado: boolean;
};
export type Pede = { id: string; titulo: string; texto: string; valor: string | null };
export type QuadroDosCancelamentos = {
  presidente: boolean;
  titulo: string;
  faixa: { id: string; titulo: string; texto: string } | null;
  pedem: Pede[];
  /** "Ao todo, dá para pedir de volta R$ 375,40, em 5 pedidos." */
  aoTodo: string | null;
  soma: { rotulo: string; valor: string }[];
  linhas: LinhaDoCancelamento[];
};

export type AcaoDaGaveta = 'copiar' | 'contestei' | 'largar' | 'motivo' | 'cinza' | 'respondeu' | 'voltou' | 'desfazer';
export type BotaoDaGaveta = { acao: AcaoDaGaveta; rotulo: string; principal?: true };
export type GavetaDoCancelamento = {
  id: string;
  numero: string;
  canal: CanalQueContesta;
  titulo: string;
  sub: string;
  situacao: Situacao;
  /** A que a ação devolve: mudou no meio, ela recusa. */
  versao: number;
  topo: { tom: Chip['tom']; titulo: string; texto: string };
  porque: { titulo: string; texto: string };
  prova: Passo[];
  /** O texto pronto para copiar. Nulo: não há o que contestar. */
  texto: string | null;
  passos: { titulo: string; itens: string[]; dica: string | null } | null;
  andamento: [rotulo: string, valor: string][];
  botoes: BotaoDaGaveta[];
  /** O que a pessoa pode ter lido no aplicativo. */
  motivos: { motivo: MotivoDito; nome: string }[];
  /** Os dias que o "Contestei em" e o "Voltou em" aceitam. */
  hoje: string;
  contestarDe: string;
  contestarAte: string;
  /** "Contando de hoje, a resposta vem até 14/01. Nesse dia eu pergunto se o dinheiro voltou." */
  aoContestar: string;
  aoLargar: string;
  aoAceitar: string;
};

/** Os que não dão ficam 30 dias na lista: depois, ninguém mais vai olhar. O que a loja contestou fica os 90 da soma. */
export const DIAS_DO_QUE_NAO_DA = 30;
/** Quantos cancelamentos o topo pede de uma vez: o resto está na lista logo abaixo. */
const QUANTOS_PEDEM = 3;
/** Sem o aplicativo dizer em quanto tempo responde, a pergunta espera uma semana. */
const PERGUNTA_DEPOIS_DIAS = 7;

const oApp = (c: CanalQueContesta): string => maiuscula(O[c]);
const aceito = (c: CanalQueContesta): string => (c === '99food' ? 'a 99 não aceita mais' : 'o iFood não aceita mais');
const barras = (dia: string): string => dia.split('-').reverse().join('/');
const diaEHora = (iso: string | Date, fuso: string | null): string => `${diaCurto(diaDe(iso, fuso))}, ${horaDe(iso, fuso)}`;
const numeroDe = (f: Fatos): string => f.numero || 'sem número';

/** "12/01"; com a hora quando ela decide: na 99, que conta 72 horas, e no próprio dia em que vence. */
function ateQuando(f: Fatos, hoje: string): string {
  const prazo = prazoDe(f);
  const dia = diaDe(prazo, f.fuso);
  return f.canal === '99food' || dia === hoje ? `${diaCurto(dia)}, às ${horaDe(prazo, f.fuso)}` : diaCurto(dia);
}
const vence = (f: Fatos, hoje: string): string => falta(diaDe(prazoDe(f), f.fuso), hoje);

/** O dia em que o aplicativo já devia ter respondido. */
const respostaAte = (f: Fatos): string | null => {
  const dias = REGRA_DA_CONTESTACAO[f.canal].respostaEmDias;
  return f.marca?.contestadoEm && dias ? somarDias(f.marca.contestadoEm, dias) : null;
};
/** A pergunta que o topo faz do que já foi contestado: a resposta que não veio, ou o dinheiro que ainda não voltou. */
export function perguntaDe(f: Fatos, hoje: string): 'resposta' | 'dinheiro' | null {
  const m = f.marca;
  if (!m?.contestadoEm || m.voltouEm || m.resposta === 'nao_aceitou') return null;
  if (m.resposta === 'aceitou') {
    const horas = REGRA_DA_CONTESTACAO[f.canal].dinheiroEmHoras;
    return somarDias(diaDe(m.respondidoEm!, f.fuso), horas ? Math.ceil(horas / 24) : PERGUNTA_DEPOIS_DIAS) <= hoje ? 'dinheiro' : null;
  }
  return (respostaAte(f) ?? somarDias(m.contestadoEm, PERGUNTA_DEPOIS_DIAS)) <= hoje ? 'resposta' : null;
}

function prazoNaLista(f: Fatos, s: Situacao, hoje: string): LinhaDoCancelamento['prazo'] {
  const m = f.marca;
  if (s === 'da' || s === 'ver') return { texto: ateQuando(f, hoje), nota: maiuscula(vence(f, hoje)) };
  if (s === 'voltou') return { texto: `Voltou em ${diaCurto(m!.voltouEm!)}`, nota: null };
  if (s === 'analise') {
    if (m!.resposta === 'aceitou') return { texto: `${oApp(f.canal)} aceitou`, nota: 'Falta o dinheiro voltar' };
    const ate = respostaAte(f);
    return { texto: ate ? `Resposta até ${diaCurto(ate)}` : `Contestado em ${diaCurto(m!.contestadoEm!)}`, nota: null };
  }
  if (m?.resposta === 'nao_aceitou') return { texto: `${oApp(f.canal)} não aceitou`, nota: null };
  // O prazo que passou é o que explica por que não dá mais: o motivo sozinho não diria.
  return venceu(f) ? { texto: `Venceu em ${diaCurto(diaDe(prazoDe(f), f.fuso))}`, nota: null } : { texto: 'Não tem', nota: null };
}
/** Do que "não dá": ninguém contestou, o motivo servia, e o tempo acabou. */
const venceu = (f: Fatos): boolean => !f.marca?.contestadoEm && !(MOTIVOS_QUE_NAO_DAO as readonly string[]).includes(motivoDe(f));

export function linhaDe(f: Fatos, agora: Date, presidente: boolean): LinhaDoCancelamento {
  const s = situacaoDe(f, agora);
  const hoje = diaDe(agora, f.fuso);
  const largado = !!f.marca?.largadoEm && (s === 'da' || s === 'ver');
  return {
    id: f.pedidoId, numero: numeroDe(f), canal: f.canal, app: nomeDoCanal(f.canal), loja: f.loja, cancelado: diaEHora(f.canceladoEm, f.fuso), motivo: motivoEscrito(f, motivoDe(f))[0],
    valor: presidente ? formatarReais(f.centavos) : null, prazo: prazoNaLista(f, s, hoje), situacao: s, chip: largado ? { ...CHIP[s], tom: 'neu' } : CHIP[s], largado,
  };
}

/** O que a lista mostra: tudo o que ainda dá, o que a loja contestou, e o que não dá, só dos últimos 30 dias. */
export function naLista(f: Fatos, agora: Date): boolean {
  if (situacaoDe(f, agora) !== 'nao' || f.marca?.contestadoEm) return true;
  return new Date(f.canceladoEm).getTime() >= agora.getTime() - DIAS_DO_QUE_NAO_DA * 86_400_000;
}

export function quadroDos(fatos: readonly Fatos[], marcas: readonly Marca[], desde: string, agora: Date, presidente: boolean, variasLojas: boolean): QuadroDosCancelamentos {
  const daLista = fatos.filter((f) => naLista(f, agora));
  const abertos = daLista.filter((f) => pedeAlguem(f, agora)).sort(porPrazo);
  const olhar = daLista.filter((f) => situacaoDe(f, agora) === 'ver' && !f.marca?.largadoEm).sort(porPrazo);
  const hojeDe = (f: Fatos): string => diaDe(agora, f.fuso);
  // Com mais de uma loja à vista, a frase diz de qual é cada uma.
  const daLoja = (f: Fatos): string => (variasLojas ? `${f.loja}. ` : '');
  const valor = (f: Fatos): string | null => (presidente ? formatarReais(f.centavos) : null);

  const pedem: Pede[] = abertos.slice(0, QUANTOS_PEDEM).map((f) => ({
    id: f.pedidoId, titulo: `Contestar o ${numeroDe(f)}${f.canal === '99food' ? ', na 99' : ''}`, texto: `${daLoja(f)}${motivoEscrito(f, motivoDe(f))[0]}. Vence ${vence(f, hojeDe(f))}`, valor: valor(f),
  }));
  for (const f of daLista.slice().sort(porPrazo)) {
    const pergunta = perguntaDe(f, hojeDe(f));
    if (pergunta === 'resposta') pedem.push({ id: f.pedidoId, titulo: `${oApp(f.canal)} respondeu o ${numeroDe(f)}?`, texto: `${daLoja(f)}Você contestou em ${diaCurto(f.marca!.contestadoEm!)}`, valor: valor(f) });
    if (pergunta === 'dinheiro') pedem.push({ id: f.pedidoId, titulo: `O dinheiro do ${numeroDe(f)} voltou?`, texto: `${daLoja(f)}${oApp(f.canal)} aceitou em ${diaCurto(diaDe(f.marca!.respondidoEm!, f.fuso))}`, valor: valor(f) });
  }
  if (olhar.length) {
    const p = olhar[0];
    const quantos = olhar.length === 1 ? `Olhar o ${numeroDe(p)} ${NO[p.canal]}` : `Olhar ${plural(olhar.length, 'cancelamento', 'cancelamentos')} no aplicativo`;
    pedem.push({ id: p.pedidoId, titulo: quantos, texto: `${daLoja(p)}${olhar.length === 1 ? 'O aviso não diz o motivo' : 'O aviso deles não diz o motivo. Comece pelo que vence antes'}. Vence ${vence(p, hojeDe(p))}`, valor: valor(p) });
  }

  const p = abertos[0];
  const soma = somaDe(marcas, desde);
  return {
    presidente,
    titulo: abertos.length ? `${plural(abertos.length, 'cancelamento', 'cancelamentos')} para contestar` : 'Nenhum cancelamento para contestar',
    faixa: p
      ? { id: p.pedidoId, titulo: `O pedido ${numeroDe(p)} vence ${vence(p, hojeDe(p))}`, texto: `${daLoja(p)}${presidente ? `São ${formatarReais(p.centavos)}. ` : ''}Depois de ${ateQuando(p, hojeDe(p))}, ${aceito(p.canal)}.` }
      : null,
    pedem,
    aoTodo: presidente && abertos.length > 1 ? `Ao todo, dá para pedir de volta ${formatarReais(abertos.reduce((t, f) => t + f.centavos, 0))}, em ${plural(abertos.length, 'pedido', 'pedidos')}.` : null,
    soma: [
      { rotulo: 'Contestou', valor: String(soma.contestou) }, { rotulo: 'O aplicativo aceitou', valor: String(soma.aceitou) }, { rotulo: 'Não aceitou', valor: String(soma.naoAceitou) },
      { rotulo: 'Em análise', valor: String(soma.analise) }, ...(presidente ? [{ rotulo: 'Voltou', valor: formatarReais(soma.voltouCentavos) }] : []),
    ],
    linhas: emOrdem(daLista, agora).map((f) => linhaDe(f, agora, presidente)),
  };
}

// ═════════════ a gaveta

const botao = (acao: AcaoDaGaveta, rotulo: string, principal = false): BotaoDaGaveta => (principal ? { acao, rotulo, principal: true } : { acao, rotulo });

/** Onde se contesta, passo a passo. O do iFood é o do blog dele; o da 99, a página dela não detalha. */
function passosDe(f: Fatos, s: Situacao): GavetaDoCancelamento['passos'] {
  const n = numeroDe(f);
  if (s === 'ver')
    return f.canal === '99food'
      ? { titulo: 'Como olhar, no aplicativo da 99', itens: [`Abra o pedido ${n}.`, 'Leia o motivo do cancelamento e volte aqui para me dizer.'], dica: null }
      : { titulo: 'Como olhar, no Portal', itens: [`Abra Pedidos e busque o ${n}.`, 'Nos três pontinhos, toque em "Ver detalhes".', 'Leia o motivo do cancelamento e volte aqui para me dizer.'], dica: null };
  if (s !== 'da') return null;
  return f.canal === '99food'
    ? { titulo: 'Como fazer, no aplicativo da 99', itens: [`Abra o pedido ${n}.`, 'Toque em contestar e cole o texto.'], dica: 'O prazo certo deste pedido está em "Regras de Contestação", no portal da 99.' }
    : {
        titulo: 'Como fazer, no Portal', itens: [`Abra Pedidos e busque o ${n}.`, 'Nos três pontinhos, toque em "Ver detalhes".', 'Toque em "Contestar cancelamento" e cole o texto.', 'Toque em "Abrir contestação".'],
        dica: 'O botão está cinza? Então o iFood não aceita contestar este pedido. Me diga, e eu tiro da lista.',
      };
}

function andamentoDe(f: Fatos, presidente: boolean): [string, string][] {
  const m = f.marca;
  if (!m?.contestadoEm) return [];
  const r = REGRA_DA_CONTESTACAO[f.canal];
  const p: [string, string][] = [['Contestado em', diaCurto(m.contestadoEm)]];
  if (m.protocolo) p.push(['Protocolo', m.protocolo]);
  if (m.voltouEm) {
    p.push(['Voltou em', diaCurto(m.voltouEm)]);
    if (presidente && m.centavos !== null) p.push(['Valor', formatarReais(m.centavos)]);
  } else if (m.resposta === 'aceitou') {
    p.push([`${oApp(f.canal)} aceitou em`, diaCurto(diaDe(m.respondidoEm!, f.fuso))], ['O dinheiro', r.dinheiroEmHoras ? `Volta em até ${r.dinheiroEmHoras} horas depois do aceite` : `${oApp(f.canal)} não diz em quanto tempo volta`]);
  } else if (m.resposta === 'nao_aceitou') {
    p.push([`${oApp(f.canal)} respondeu em`, diaCurto(diaDe(m.respondidoEm!, f.fuso))]);
    if (m.respostaMotivo) p.push(['O motivo', m.respostaMotivo]);
  } else {
    const ate = respostaAte(f);
    p.push([`${oApp(f.canal)} responde até`, ate ? diaCurto(ate) : 'Não tem prazo escrito']);
    if (r.dinheiroEmHoras) p.push(['Se aceitar', `O dinheiro volta em até ${r.dinheiroEmHoras} horas`]);
  }
  return p;
}

function topoDe(f: Fatos, s: Situacao, motivo: Motivo, hoje: string): GavetaDoCancelamento['topo'] {
  const nome = `${motivoEscrito(f, motivo)[0]}.`;
  if (s === 'da') return { tom: 'warn', titulo: `Dá para contestar até ${ateQuando(f, hoje)}`, texto: nome };
  if (s === 'ver') return { tom: 'warn', titulo: `Olhe ${NO[f.canal]} até ${ateQuando(f, hoje)}`, texto: `${nome} Se for dos que dá para contestar, ainda dá tempo.` };
  if (s === 'nao' && f.marca?.resposta === 'nao_aceitou') return { tom: 'info', titulo: `${oApp(f.canal)} não aceitou`, texto: nome };
  if (s === 'nao' && venceu(f)) return { tom: 'info', titulo: `O prazo passou em ${ateQuando(f, hoje)}`, texto: nome };
  return { tom: s === 'voltou' ? 'ok' : 'info', titulo: CHIP[s].texto, texto: nome };
}

function botoesDe(f: Fatos, s: Situacao): BotaoDaGaveta[] {
  const m = f.marca;
  if (s === 'da')
    return [
      botao('copiar', 'Copiar o texto', true), botao('contestei', 'Já contestei'), ...(m?.largadoEm ? [botao('desfazer', 'Voltar a pedir')] : [botao('largar', 'Deixar para lá')]), botao('cinza', 'O botão está cinza'),
      ...(m?.motivoDito && !m.largadoEm ? [botao('desfazer', 'O motivo não é esse')] : []),
    ];
  if (s === 'ver') return [botao('motivo', 'Já olhei o motivo', true), botao('contestei', 'Já contestei'), m?.largadoEm ? botao('desfazer', 'Voltar a pedir') : botao('largar', 'Deixar para lá')];
  if (s === 'analise') return m?.resposta === 'aceitou' ? [botao('voltou', 'O dinheiro voltou', true), botao('desfazer', 'Desfazer a resposta')] : [botao('respondeu', `${oApp(f.canal)} respondeu`, true), botao('desfazer', 'Não contestei')];
  if (s === 'voltou') return [botao('desfazer', 'O dinheiro não voltou')];
  if (m?.resposta === 'nao_aceitou') return [botao('desfazer', 'Desfazer a resposta')];
  return m?.motivoDito ? [botao('desfazer', 'O motivo não é esse')] : [];
}

export function gavetaDe(f: Fatos, agora: Date, presidente: boolean): GavetaDoCancelamento {
  const s = situacaoDe(f, agora);
  const motivo = motivoDe(f);
  const hoje = diaDe(agora, f.fuso);
  const r = REGRA_DA_CONTESTACAO[f.canal];
  const [, porque] = motivoEscrito(f, motivo);
  const ultimo = diaDe(prazoDe(f), f.fuso);
  return {
    id: f.pedidoId, numero: numeroDe(f), canal: f.canal, titulo: `Pedido ${numeroDe(f)}`, sub: [nomeDoCanal(f.canal), f.loja, ...(presidente ? [formatarReais(f.centavos)] : [])].join(' · '), situacao: s, versao: f.marca?.versao ?? 0,
    topo: topoDe(f, s, motivo, hoje),
    porque: { titulo: s === 'nao' && !venceu(f) && f.marca?.resposta !== 'nao_aceitou' ? 'Por que não dá' : s === 'ver' ? 'O que falta saber' : 'Por que dá', texto: `${porque}${s === 'da' || s === 'ver' ? ` ${r.deOnde}` : ''}` },
    prova: provaDe(f, motivo), texto: s === 'da' ? textoPara(f, presidente, motivo) : null, passos: passosDe(f, s), andamento: andamentoDe(f, presidente), botoes: botoesDe(f, s),
    motivos: MOTIVOS_DITOS.map((m) => ({ motivo: m, nome: motivoEscrito(f, m)[0] })),
    hoje, contestarDe: diaDe(f.canceladoEm, f.fuso), contestarAte: ultimo < hoje ? ultimo : hoje,
    aoContestar: r.respostaEmDias
      ? `Contando de hoje, a resposta vem até ${diaCurto(somarDias(hoje, r.respostaEmDias))}. Nesse dia eu pergunto se o dinheiro voltou.`
      : `${oApp(f.canal)} não diz em quanto tempo responde. Em ${diaCurto(somarDias(hoje, PERGUNTA_DEPOIS_DIAS))} eu pergunto se o dinheiro voltou.`,
    aoLargar: `Ele sai do que pede você e continua na lista até ${barras(ultimo)}.`,
    aoAceitar: r.dinheiroEmHoras ? `O dinheiro volta em até ${r.dinheiroEmHoras} horas. Eu pergunto depois.` : 'Eu pergunto depois se o dinheiro voltou.',
  };
}
