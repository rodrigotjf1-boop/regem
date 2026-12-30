// O QUE O MISTER AVISA DO PACOTE (fase P5; protótipo `mockups/regem-pacote-do-contador.html`, "No celular"): o que está de pé agora e o que cada aviso
// diz. Funções puras: quem lê o banco é `pacote-para-avisar.service.ts`, e quem manda é a volta dos avisos do Mister.
//
//  • O texto é fixo, nunca escrito pela IA. O que a pessoa do escritório escreveu vai entre aspas: é dado dela, não ordem.
//  • Ao gerente vai um só, o da loja dele, com o que a tela mostra a ele: sem valor, contato, envio, pergunta nem guia.
//  • `passo` anda só para a frente: é o passo maior que o da última mensagem que manda outra.
import { dataNoFuso } from '../../common/data';
import { faltamCoisas, folhaNoGoverno, quantasFaltam, type FaltaDaGerencia } from './pacote.composicao';
import type { Composta, Loja } from './pacote.fatos';
import { avisosDoMandado, mudancaNaTela, mudouDepoisDoEnvio } from './pacote.mandado';
import { PARTE, PARTES, type Cuida } from './pacote.partes';
import { dasVence, DIAS_DE_COBRAR, diaDeCobrar, diasEntre, folhaFecha, type Cobranca } from './pacote.prazos';
import { situacaoDoLink, type Mudou, type QuemRecebeu } from './pacote.recebimento';
import { comMaiuscula, deFora, diaEscrito, emReais, mesEscrito, nomes, quantos, soONome } from './pacote.textos';
import { DIAS_GUARDADA, pertoDeSair, saiEm, type SituacaoDaVolta, type TipoDaVolta } from './pacote.volta';

export const TIPOS_DOS_AVISOS = ['pacote_do_mes', 'pacote_escritorio', 'pacote_da_loja'] as const;
export type TipoDoAviso = (typeof TIPOS_DOS_AVISOS)[number];
/** De que o aviso fala: é por aqui que o Mister escolhe os botões. */
export type DeQueFala = 'montado' | 'mudou' | 'recibo' | 'link' | 'pergunta' | 'guia' | 'contracheques' | 'loja';

export type AvisoDoPacote = {
  tipo: TipoDoAviso;
  /** O mesmo caso tem sempre a mesma chave. */
  chave: string;
  lojaId: string | null;
  /** Sem ponto no fim: quem manda põe. */
  titulo: string;
  detalhe: string;
  passo: number;
  de: DeQueFala;
  mes: string;
  /** Onde a tela abre o assunto. */
  rota: string;
  /** Até quando responder faz diferença. */
  dia: string | null;
  /** Só ids e marcas, para os botões: nunca texto, nome nem contato. */
  dados: Record<string, string | number | boolean>;
};

export const ROTA_DO_MES = '/financeiro?pacote=mes';
export const rotaDoQueChegou = (id: string): string => `/financeiro?chegou=${id}`;

const semPonto = (t: string): string => t.replace(/[.\s]+$/, '');
const juntar = (...frases: (string | false | null | undefined)[]): string => frases.filter(Boolean).join(' ').replace(/ *\n */g, '\n').trim();
/** Quantas faltas cabem na mensagem: o resto está na tela. */
const NA_MENSAGEM = 5;
/** Uma por linha, quando é mais de uma. */
function emLinhas(L: readonly string[]): string {
  if (L.length === 1) return `${semPonto(L[0])}.`;
  const mostra = L.slice(0, NA_MENSAGEM).map((t) => `• ${semPonto(t)}.`);
  return `\n${[...mostra, ...(L.length > NA_MENSAGEM ? [`E mais ${L.length - NA_MENSAGEM}, na tela.`] : [])].join('\n')}\n`;
}

// ─── O mês que ainda não foi ─────────────────────────────────────────────────────────────

export type MesMontado = {
  mes: string;
  hoje: string;
  compostas: readonly Composta[];
  /** A venda do mês que ficou sem nota. */
  semNota: { centavos: number; quantos: number } | null;
  /** Os primeiros nomes de quem recebe, com o contato conferido. */
  vao: readonly string[];
  /** Nenhum mês desta empresa foi mandado ainda: o primeiro envio pede "enviar" e o número, na tela. */
  primeiro: boolean;
  /** O presidente pediu para saber quando nada mais faltasse. */
  avisarAoFechar: boolean;
};

export function avisoDoMes(d: MesMontado): AvisoDoPacote {
  const n = quantasFaltam(d.compostas);
  const doMes = mesEscrito(d.mes);
  const fechou = !n && d.avisarAoFechar;
  const prazo = [folhaFecha(d.mes), dasVence(d.mes)].find((x) => x >= d.hoje) ?? null;
  const oQueFalta = d.compostas.flatMap((c) => c.faltas.map((f) => `${PARTE[c.id].nome}: ${f.texto}`));
  const como = !d.vao.length
    ? 'Falta alguém do escritório com o contato conferido, e isso é na tela.'
    : d.primeiro ? 'O primeiro envio é na tela: lá você confere quem recebe, digita a confirmação e usa o PIN.' : `Vai para ${nomes(d.vao, 5)}, com o seu PIN.`;
  return {
    tipo: 'pacote_do_mes', chave: `mes:${d.mes}`, lojaId: null, de: 'montado', mes: d.mes, rota: ROTA_DO_MES, dia: prazo, passo: fechou ? 2 : 1,
    titulo: n ? `O pacote de ${doMes} para a contabilidade está montado` : `O pacote de ${doMes} para a contabilidade está completo`,
    detalhe: n
      ? juntar(`São ${quantos(d.compostas.length, 'parte', 'partes')}. ${faltamCoisas(n)}${n > 1 ? ':' : '.'} ${emLinhas(oQueFalta)}`, 'Dá para mandar assim: a página do contador diz o que falta.', como)
      : juntar(
        !!d.semNota?.quantos && `Para você ver antes: ${quantos(d.semNota.quantos, 'venda ficou', 'vendas ficaram')} sem nota, ${emReais(d.semNota.centavos)}.`, como, folhaNoGoverno(d.mes, d.hoje)),
    dados: { completo: !n, primeiro: d.primeiro, semQuemReceba: !d.vao.length, avisar: d.avisarAoFechar },
  };
}

/** O que falta de uma loja, para quem cuida dela. `pedidos`: quantas vezes o presidente pediu; cada uma manda outra mensagem. `unica`: a empresa só tem ela, e a gerência sem loja no cadastro é dela. */
export function avisoDaLoja(d: { mes: string; hoje: string; loja: Loja; faltas: readonly FaltaDaGerencia[]; pedidos: number; unica: boolean }): AvisoDoPacote {
  const doPonto = d.faltas.some((f) => f.parte === 'ponto');
  return {
    tipo: 'pacote_da_loja', chave: `loja:${d.mes}:${d.loja.id}`, lojaId: d.loja.id, de: 'loja', mes: d.mes, rota: ROTA_DO_MES, passo: 1 + d.pedidos,
    dia: folhaFecha(d.mes) >= d.hoje ? folhaFecha(d.mes) : null,
    titulo: `Para fechar ${mesEscrito(d.mes)}, ${faltamCoisas(d.faltas.length).toLowerCase()} da ${d.loja.nome}`,
    detalhe: juntar(d.pedidos > 0 && 'O presidente pediu.', emLinhas(d.faltas.map((f) => f.texto)), doPonto && 'A batida que falta você corrige na tela, ou me diz a hora aqui.'),
    dados: { ponto: doPonto, unica: d.unica },
  };
}

// ─── Depois do envio ─────────────────────────────────────────────────────────────────

/** `recebem`: os primeiros nomes de quem recebe a correção. `numero`: o da próxima. */
export function avisoDoQueMudou(d: { mes: string; mudancas: readonly Mudou[]; recebem: readonly string[]; numero: number }): AvisoDoPacote | null {
  if (!d.mudancas.length) return null;
  const partes = PARTES.filter((p) => d.mudancas.some((m) => m.parte === p));
  const [m] = d.mudancas.map((x) => mudancaNaTela(x, true));
  const uma = d.mudancas.length === 1;
  return {
    tipo: 'pacote_do_mes', chave: `mudou:${d.mes}:${d.numero}`, lojaId: null, de: 'mudou', mes: d.mes, rota: ROTA_DO_MES, dia: null, passo: 1,
    titulo: `${comMaiuscula(mesEscrito(d.mes))} mudou depois que o pacote foi`,
    detalhe: juntar(
      uma ? `${semPonto(m.oQue)}${m.efeito ? `: ${semPonto(m.efeito)}` : ''}.` : `${mudouDepoisDoEnvio(partes)}, em ${d.mudancas.length} linhas.`,
      d.recebem.length ? `A correção vai para ${nomes(d.recebem, 5)}, só com ${uma ? 'essa linha' : 'essas linhas'}, o antes e o depois.` : 'Falta alguém do escritório que cuide disso, com o contato conferido.',
    ),
    dados: { semQuemReceba: !d.recebem.length },
  };
}

const PRAZO_DE: Readonly<Record<Cuida, readonly ('folha' | 'das')[]>> = { folha: ['folha'], fiscal: ['das'], tudo: ['folha', 'das'] };
/** O que vence com o que esta pessoa cuida, enquanto ainda não venceu. */
function oQueVence(mes: string, cuida: Cuida, hoje: string): { dia: string; frase: string } | null {
  const L = PRAZO_DE[cuida].map((x) => (x === 'folha' ? { dia: folhaFecha(mes), frase: 'A folha fecha no governo em' } : { dia: dasVence(mes), frase: `O DAS de ${mesEscrito(mes)} vence em` }));
  const p = L.find((x) => x.dia >= hoje);
  return p ? { dia: p.dia, frase: `${p.frase} ${diaEscrito(p.dia, hoje)}.` } : null;
}

export type SemRecibo = {
  mes: string; hoje: string; q: QuemRecebeu; cobranca: Cobranca;
  /** O dia do último link e os das cobranças que saíram dele. */
  mandadoEm: string; cobradas: readonly string[];
};
/** O recibo que não veio nem com a última cobrança. No dia seguinte a ela, e nunca com a cobrança desligada. */
export function avisoDoRecibo(d: SemRecibo): AvisoDoPacote | null {
  const { q, hoje } = d;
  const ultima = [...DIAS_DE_COBRAR[d.cobranca]].pop();
  const [fim] = [...d.cobradas].sort().reverse();
  if (!q.espera || ultima === undefined || !fim || fim >= hoje || !diaDeCobrar(hoje) || !d.cobradas.some((x) => diasEntre(d.mandadoEm, x) >= ultima)) return null;
  if (situacaoDoLink(q.envio) === 'parou') return null;
  const vence = oQueVence(d.mes, q.cuida, hoje);
  const link = situacaoDoLink(q.envio) === 'vale' ? '' : 'O link não abre mais: mande outro na tela.';
  return {
    tipo: 'pacote_do_mes', chave: `recibo:${q.envio.id}`, lojaId: null, de: 'recibo', mes: d.mes, rota: ROTA_DO_MES, dia: vence?.dia ?? null, passo: 1,
    titulo: `${soONome(q.nome)}, da contabilidade, ainda não confirmou ${q.espera === 'correcao' ? 'a correção' : 'o pacote'} de ${mesEscrito(d.mes)}`,
    detalhe: juntar(
      q.abriuEm ? `Abriu em ${diaEscrito(dataNoFuso(q.abriuEm), hoje)}.` : 'Ainda não abriu.', `Cobrei ${d.cobradas.length === 1 ? 'uma vez' : `${d.cobradas.length === 2 ? 'duas' : d.cobradas.length} vezes`} pelo e-mail.`,
      link, vence?.frase, 'Vale uma ligação sua.',
    ),
    dados: { pessoa: q.id, envio: q.envio.id, cobra: !link },
  };
}

/** O link que parou com cinco códigos errados, ou a pessoa que pediu outro na página. */
export function avisoDoLink(d: { mes: string; hoje: string; q: QuemRecebeu }): AvisoDoPacote | null {
  const { q } = d;
  const pediu = !!q.envio.pediuOutroEm;
  if (!q.naLista || (!pediu && situacaoDoLink(q.envio) !== 'parou')) return null;
  const [a] = avisosDoMandado([q], d.hoje);
  return a ? {
    tipo: 'pacote_do_mes', chave: `link:${q.envio.id}`, lojaId: null, de: 'link', mes: d.mes, rota: ROTA_DO_MES, dia: null, passo: pediu ? 2 : 1,
    titulo: semPonto(a.titulo), detalhe: `${a.texto} É do pacote de ${mesEscrito(d.mes)}.`, dados: { pessoa: q.id, envio: q.envio.id },
  } : null;
}

// ─── O que o escritório mandou ─────────────────────────────────────────────────────────────

/** Quanto da pergunta cabe na mensagem. Inteira, ela está na tela. */
const DA_PERGUNTA = 400;
const lado = (cuida: Cuida): string => (cuida === 'folha' ? 'que cuida da folha' : cuida === 'fiscal' ? 'que cuida do fiscal' : 'da contabilidade');

export type PerguntaAberta = { id: string; pessoaId: string; nome: string; cuida: Cuida; mes: string; texto: string };
export function avisoDaPergunta(p: PerguntaAberta): AvisoDoPacote {
  const inteira = deFora(p.texto, DA_PERGUNTA + 1);
  const cabe = inteira.length <= DA_PERGUNTA;
  return {
    tipo: 'pacote_escritorio', chave: `pergunta:${p.id}`, lojaId: null, de: 'pergunta', mes: p.mes, rota: ROTA_DO_MES, dia: null, passo: 1,
    titulo: `${soONome(p.nome)}, ${lado(p.cuida)}, escreveu sobre o pacote de ${mesEscrito(p.mes)}`,
    detalhe: `"${cabe ? inteira : `${inteira.slice(0, DA_PERGUNTA).trim()}…`}"${cabe ? '' : ' O resto está na tela.'}`,
    dados: { pergunta: p.id, pessoa: p.pessoaId },
  };
}

export type Chegou = { id: string; tipo: TipoDaVolta; pessoaId: string; quem: string; mes: string; em: Date; situacao: SituacaoDaVolta; valeAte: string | null };
/** Por quantos dias se fala do contracheque que chegou: ele não espera conferência, só alguém que o baixe. */
const DIAS_DO_CONTRACHEQUE = 3;
/**
 * Um aviso por pessoa, por tipo e por dia: cinco arquivos mandados juntos não viram cinco mensagens. `confere`: a agenda de impostos está ligada; sem ela, a guia só
 * se abre na tela do pacote.
 */
export function avisosDoQueChegou(L: readonly Chegou[], hoje: string, confere = true): AvisoDoPacote[] {
  const m = new Map<string, Chegou[]>();
  for (const x of L) {
    const dia = dataNoFuso(x.em);
    if (x.situacao !== 'a_conferir' || (x.tipo === 'contracheques' && diasEntre(dia, hoje) > DIAS_DO_CONTRACHEQUE)) continue;
    const k = `${x.tipo}:${x.pessoaId}:${dia}`;
    m.set(k, [...(m.get(k) ?? []), x]);
  }
  return [...m].map(([chave, juntos]): AvisoDoPacote => {
    const [x] = juntos;
    const n = juntos.length;
    const comum = { tipo: 'pacote_escritorio' as const, chave, lojaId: null, mes: x.mes, rota: x.tipo === 'guia' && confere ? rotaDoQueChegou(x.id) : ROTA_DO_MES };
    if (x.tipo === 'contracheques')
      return {
        ...comum, de: 'contracheques', dia: x.valeAte, passo: 1,
        titulo: `${soONome(x.quem)}, da contabilidade, mandou ${n === 1 ? 'os contracheques' : `${n} arquivos de contracheque`} de ${mesEscrito(x.mes)}`,
        detalhe: juntar(`Só você baixa, na tela.`, x.valeAte && `${n === 1 ? 'Fica' : 'Ficam'} até ${diaEscrito(x.valeAte, hoje)}.`), dados: {},
      };
    const sai = saiEm(x.em);
    const perto = pertoDeSair(x.em, hoje);
    return {
      ...comum, de: 'guia', dia: sai, passo: perto ? 2 : 1,
      titulo: perto
        ? `${n === 1 ? 'A guia' : `${n} guias`} que ${soONome(x.quem)} mandou ${n === 1 ? 'sai' : 'saem'} daqui em ${diaEscrito(sai, hoje)}`
        : `${soONome(x.quem)}, da contabilidade, mandou ${n === 1 ? 'uma guia' : `${n} guias`}, pelo pacote de ${mesEscrito(x.mes)}`,
      detalhe: juntar(perto && `Ninguém ${n === 1 ? 'a conferiu' : 'as conferiu'} em ${DIAS_GUARDADA} dias.`, `Nada foi lançado nem pago: ${confere ? `${n === 1 ? 'confira' : 'confira cada uma'} em Impostos e obrigações` : 'o arquivo se abre na tela do pacote'}.`),
      dados: { chegou: x.id },
    };
  });
}
