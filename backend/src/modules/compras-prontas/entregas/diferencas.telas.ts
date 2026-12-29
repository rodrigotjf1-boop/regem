import type { AuthUser } from '../../../auth/auth-user';
import { pode } from '../../../auth/permissoes';
import { proporcaoFixa } from '../../../common/conversao-unidade';
import type { ContaDoFornecedor } from '../../contas-a-pagar/abatimento-da-conta.service';
import { diasEntre } from '../../perfil-cliente/calendario-regra';
import { agoraNaLoja, ehPresidente, veValores, type Loja } from '../compras-prontas.comum';
import type { EnvioNaTela } from '../envio/envio.telas';
import { alertasDoTexto } from '../envio/alertas';
import { semDinheiro } from '../envio/envio.textos';
import { quandoNaLoja } from '../pedidos-prontos.telas';
import { diaBr, quanto } from '../quanto-pedir.textos';
import {
  aberta, esperaDesde, exato, PARA_COBRAR, porOrdem, respostaQueVale, situacaoDaDiferenca, SO_QUEM_VIU_SABE, sobraAteVencer, type RespostaLida, type Situacao,
} from './diferenca';
import {
  colunasDaDiferenca, FALTA, faixaDasDiferencas, naMedida, oQueMudouDepois, produtoPorExtenso, respostaDita, SELO_DA_SITUACAO, sobraPorExtenso, subDaDiferenca,
  tituloDaDiferenca, topoDaDiferenca, type Colunas, type Historia, type Medida, type OQueHouve, type SoAPessoaDiz, type Topo,
} from './diferenca.textos';
import type { DiferencaLida } from './diferencas.banco';
import type { EntregaLida } from './entregas.leitura';

// A DIFERENÇA COMO A PESSOA A VÊ, na lista e na gaveta, e o que ela pode fazer agora. Sem banco: `diferencas.service.ts` lê, e a mesma função
// decide a situação, os botões e a recusa da porta (V74).

// ─── A situação de agora ─────────────────────────────────────────────────────

export type Vista = DiferencaLida & {
  situacao: Situacao;
  /** Quando a última cobrança saiu. */
  cobradaEm: string | null;
  /** O dia da primeira entrega dele depois da promessa, ou da conversa. */
  entregouDepois: string | null;
  /** A última mensagem dele que ninguém leu ainda. */
  escreveuEm: string | null;
};

const diaDe = (em: string | null, fuso: string | null): string | null => (em ? agoraNaLoja(fuso, new Date(em)).dia : null);

/** O dia em que a loja passou a esperar o crédito: o da promessa dele (quando ele escreveu, e não quando alguém leu), ou o da conversa. */
export function esperaDesdeODia(d: DiferencaLida, fuso: string | null): string | null {
  const desde = esperaDesde({ cobradaEm: cobrada(d), falouEm: d.falouEm, resposta: d.resposta });
  if (!desde) return null;
  return desde === d.resposta?.lidaEm ? (d.resposta.dia ?? diaDe(desde, fuso)) : diaDe(desde, fuso);
}
const cobrada = (d: DiferencaLida): string | null => (d.envio?.situacao === 'mandado' ? d.envio.terminouEm : null);

/** `entregas`: as deste fornecedor nesta loja, da mais antiga para a mais nova. */
export function comASituacao(d: DiferencaLida, fuso: string | null, entregas: readonly EntregaLida[]): Vista {
  const cobradaEm = cobrada(d);
  const desde = esperaDesdeODia(d, fuso);
  // O dia da nota avulsa é o que a pessoa disse; no pedido, é o combinado, e o que vale é quando ele foi recebido.
  const dias = desde
    ? entregas.filter((e) => e.fornecedorId === d.fornecedorId && e.lojaId === d.lojaId).map((e) => (e.origem === 'recebimento' && e.dia ? e.dia : e.lancada.dia))
    : [];
  const entregouDepois = dias.filter((dia) => dia > (desde as string)).sort()[0] ?? null;
  const olhadaEm = [d.resposta?.lidaEm, d.falouEm].filter((x): x is string => !!x).sort().pop() ?? '';
  const dele = cobradaEm ? (d.envio?.respostas ?? []).filter((r) => r.em > olhadaEm).pop() : undefined;
  return {
    ...d, cobradaEm, entregouDepois, escreveuEm: dele?.em ?? null,
    situacao: situacaoDaDiferenca({ acertadaEm: d.acertada?.em ?? null, cobradaEm, falouEm: d.falouEm, resposta: d.resposta, entregouDepois }),
  };
}

export const oQueHouve = (v: DiferencaLida): OQueHouve => ({
  motivo: v.motivo, medida: v.medida, pedido: v.pedido, nota: v.nota, chegou: v.chegou, naoServe: v.naoServe, validade: v.validade,
});

function comoTerminou(v: Vista, fuso: string | null): string | null {
  if (!v.acertada) return null;
  const dia = diaBr(diaDe(v.acertada.em, fuso) as string);
  if (v.acertada.como === 'so_o_que_chegou') return v.naoServe === 0 ? 'Quem conferiu disse que tudo serve.' : 'A nota cobrou só o que chegou.';
  if (v.acertada.como === 'abatida') return `Abatida na conta em ${dia}.`;
  return v.acertada.texto || `Anotada${v.acertada.quem ? ` por ${v.acertada.quem}` : ''} em ${dia}.`;
}

/** O valor é menor do que o do ajuste, e ela não vai sozinha. */
const ehPequena = (v: Vista, minimo: number): boolean => PARA_COBRAR.includes(v.situacao) && !v.rascunho && !v.falta && (v.valorCentavos ?? 0) < minimo;

function historiaDe(v: Vista, fuso: string | null, minimo: number): Historia {
  const vale = respostaQueVale(v) ? v.resposta : null;
  // A conversa de antes da última cobrança já passou: quem espera agora é a mensagem.
  const falouEm = v.falouEm && (!v.cobradaEm || v.falouEm >= v.cobradaEm) ? v.falouEm : null;
  return {
    situacao: v.situacao, falta: v.falta, rascunho: v.rascunho?.numero ?? null, pequena: ehPequena(v, minimo),
    cobradaEm: diaDe(v.cobradaEm, fuso), falouEm: diaDe(falouEm, fuso), escreveuEm: diaDe(v.escreveuEm, fuso),
    respostaEm: vale ? (vale.dia ?? diaDe(vale.lidaEm, fuso)) : null, entregouDepois: v.entregouDepois,
    fim: comoTerminou(v, fuso), contato: (v.fornecedor?.contato ?? '').trim() || v.fornecedor?.nome || 'O fornecedor', valorCentavos: v.valorCentavos,
  };
}

// ─── O que a pessoa pode fazer ───────────────────────────────────────────────

export type Acao =
  | 'conferir' | 'foto' | 'mandar' | 'ler_a_mensagem' | 'falar' | 'ler_a_resposta' | 'acertar' | 'abater' | 'desfazer' | 'reabrir';
/** Só o presidente: cobrar, dizer o que a resposta vale, mexer na conta e dar a diferença por resolvida. */
export const SO_DO_PRESIDENTE: readonly Acao[] = ['mandar', 'falar', 'ler_a_resposta', 'acertar', 'abater', 'desfazer', 'reabrir'];

/** A loja ficou de falar com ele, e nada saiu pelo Regem depois disso. */
export const conversando = (v: Vista): boolean => v.situacao === 'cobrada' && !!v.falouEm && (!v.cobradaEm || v.falouEm >= v.cobradaEm);
/** A mensagem está saindo, ou ninguém sabe se foi: isso se resolve antes de qualquer outra coisa. */
const saindo = (v: Vista): boolean => !!v.envio && ['mandando', 'nao_sei'].includes(v.envio.situacao);

/** `falta`: sem a resposta não há valor. `opcional`: ajuda a cobrar certo. `respondida`: a pessoa já disse, e pode mudar. */
export type ComoPergunta = 'falta' | 'opcional' | 'respondida';
/**
 * O que uma pessoa pode dizer desta diferença agora; a que falta vem primeiro. O que o recebimento ou a nota já dizem não se pergunta, e depois
 * da mensagem que o fornecedor leu os números não mudam mais.
 */
export function oQuePergunta(v: Vista): { falta: SoAPessoaDiz; situacao: ComoPergunta }[] {
  if (v.cobradaEm || saindo(v) || (v.acertada && v.acertada.como !== 'so_o_que_chegou')) return [];
  const outras: [SoAPessoaDiz, ComoPergunta | null][] = [
    ['nota', v.notaDe === 'pessoa' ? 'respondida' : null],
    ['quantas', !SO_QUEM_VIU_SABE.includes(v.motivo) || v.chegou === 0 ? null : v.naoServe === null ? 'opcional' : 'respondida'],
    ['preco', v.precoDito ? 'respondida' : null],
    ['fornecedor', v.fornecedorDito ? 'respondida' : null],
  ];
  return [
    ...(v.falta ? [{ falta: v.falta, situacao: 'falta' as const }] : []),
    ...outras.flatMap(([falta, situacao]) => (situacao && falta !== v.falta ? [{ falta, situacao }] : [])),
  ];
}

export function acoesDaDiferenca(v: Vista, u: Pick<AuthUser, 'categoria' | 'permissoes'>): Acao[] {
  const presidente = ehPresidente(u);
  if (!presidente && !pode(u.permissoes, 'estoque', 'criar')) return [];
  if (aberta(v.situacao) && saindo(v)) return [];
  const cabem: Acao[] = [];
  if (oQuePergunta(v).length) cabem.push('conferir');
  if (aberta(v.situacao)) cabem.push('foto');
  if (v.rascunho && PARA_COBRAR.includes(v.situacao)) cabem.push('mandar');
  if (v.rascunho && PARA_COBRAR.includes(v.situacao) && !presidente && u.categoria === 'gerente' && veValores(u)) cabem.push('ler_a_mensagem');
  if (['cobrar', 'nao_veio', 'cobrada'].includes(v.situacao) && !conversando(v)) cabem.push('falar');
  if (['nao_veio', 'cobrada', 'abater'].includes(v.situacao)) cabem.push('ler_a_resposta');
  if (v.situacao === 'abater' && (v.valorCentavos ?? 0) > 0 && v.fornecedorId) cabem.push('abater');
  if (aberta(v.situacao)) cabem.push('acertar');
  if (v.acertada?.como === 'abatida') cabem.push('desfazer');
  if (v.acertada?.como === 'pessoa') cabem.push('reabrir');
  return presidente ? cabem : cabem.filter((a) => !SO_DO_PRESIDENTE.includes(a));
}

// ─── A lista ─────────────────────────────────────────────────────────────────

export type DiferencaNaLista = {
  id: string;
  /** A que a tela mostrou: volta em cada passo, e o que mudou no meio aparece. */
  versao: number;
  titulo: string;
  produto: string;
  fornecedor: string | null;
  dia: string;
  loja: { id: string; nome: string };
  /** De onde ela nasceu: o pedido ou a nota avulsa que a loja recebeu. */
  documento: { tipo: 'pedido' | 'nota'; id: string };
  situacao: Situacao;
  selo: string;
  tom: Topo['tom'];
  sub: string;
  /** Nulo para quem não vê valores, e enquanto falta dizer alguma coisa. */
  valorCentavos: number | null;
};

export const naLista = (v: Vista, loja: Pick<Loja, 'id' | 'nome' | 'fuso'>, agora: Date, minimo: number, ver: boolean): DiferencaNaLista => ({
  id: v.id, versao: v.versao, titulo: tituloDaDiferenca(oQueHouve(v)), produto: produtoPorExtenso(v.produto, v.medida), fornecedor: v.fornecedor?.nome ?? null,
  dia: v.dia, loja: { id: loja.id, nome: loja.nome }, documento: { tipo: v.origem === 'compra' ? 'pedido' : 'nota', id: v.documentoId },
  situacao: v.situacao, selo: SELO_DA_SITUACAO[v.situacao].nome, tom: SELO_DA_SITUACAO[v.situacao].tom,
  sub: subDaDiferenca(historiaDe(v, loja.fuso, minimo), agoraNaLoja(loja.fuso, agora).dia), valorCentavos: ver ? v.valorCentavos || null : null,
});

export type ListaDeDiferencas = {
  faixa: { titulo: string; texto: string } | null;
  itens: DiferencaNaLista[];
  /** O que se lê quando não há nenhuma aberta. */
  vazio: string | null;
};

export function listaNaTela(vistas: readonly { v: Vista; loja: Loja }[], agora: Date, minimo: number, ver: boolean, vazio: string | null): ListaDeDiferencas {
  const abertas = vistas.filter(({ v }) => aberta(v.situacao));
  return {
    faixa: faixaDasDiferencas(
      { abertas: abertas.length, somaCentavos: abertas.reduce((s, { v }) => s + (v.valorCentavos ?? 0), 0), semValor: abertas.filter(({ v }) => v.valorCentavos === null).length },
      ver,
    ),
    itens: vistas.map(({ v, loja }) => naLista(v, loja, agora, minimo, ver)).sort(porOrdem),
    vazio,
  };
}

/** "As últimas 6 entregas bateram com o pedido e com a nota." `comDiferenca`: destas, quantas tiveram uma, já acertada. */
export function vazioPorExtenso(entregas: number, comDiferenca: number): string {
  if (!entregas) return 'Nenhuma entrega recebida nos últimos 45 dias.';
  if (comDiferenca) return 'O que veio diferente nas últimas entregas já foi acertado.';
  return entregas === 1 ? 'A última entrega bateu com o pedido e com a nota.' : `As últimas ${entregas} entregas bateram com o pedido e com a nota.`;
}

// ─── A gaveta ────────────────────────────────────────────────────────────────

/** Em que a quantidade se diz: a embalagem da compra, quando há uma cadastrada, e a unidade do estoque. */
export type MedidaNaTela = { em: 'embalagem' | 'unidade'; nome: string };
export const medidasNaTela = (m: Medida): MedidaNaTela[] => [
  ...(m.embalagem.origem === 'cadastro' ? [{ em: 'embalagem' as const, nome: `${m.embalagem.unidade} de ${quanto(m.embalagem.fator, m.unidade)}` }] : []),
  { em: 'unidade' as const, nome: m.unidade },
];
/** A quantidade que a pessoa disse, na unidade do estoque. */
export const naUnidade = (q: { n: number; em: 'embalagem' | 'unidade' }, m: Medida): number =>
  q.em === 'embalagem' && m.embalagem.origem === 'cadastro' ? exato(q.n * m.embalagem.fator) : q.n;

/**
 * "Quantas não servem?" com a validade curta: o que a loja não consegue usar até vencer. É uma proposta, e quem confere muda o número. Nulo: não
 * é esta a pergunta, ou o produto quase não sai e não há conta a fazer.
 */
export function propostaDaValidade(v: DiferencaLida, usaPorDia: number | null): Pergunta['proposta'] {
  if (!perguntaDaValidade(v) || !v.validade || usaPorDia === null) return null;
  const { medida, chegou } = v;
  const daCompra = medida.embalagem.origem === 'cadastro';
  // O quilo e o litro se partem; a lata, a caixa e a embalagem aberta contam inteiras.
  const fator = daCompra ? medida.embalagem.fator : ['kg', 'litro'].some((m) => proporcaoFixa(medida.unidade, m) === 1) ? 0.001 : 1;
  const { usa, embalagens, sobra } = sobraAteVencer({ chegou, usaPorDia, dias: diasEntre(v.dia, v.validade), fator });
  const frase = sobraPorExtenso({ chegou, usa, sobra, ate: v.validade, medida });
  return daCompra && exato(embalagens * fator) === sobra ? { n: embalagens, em: 'embalagem', frase } : { n: sobra, em: 'unidade', frase };
}
/** A pergunta que a conta da validade ajuda a responder. */
export const perguntaDaValidade = (v: Pick<DiferencaLida, 'falta' | 'motivo' | 'validade'>): boolean =>
  v.falta === 'quantas' && v.motivo === 'validade_curta' && !!v.validade;

export type Pergunta = {
  falta: SoAPessoaDiz;
  situacao: ComoPergunta;
  titulo: string;
  texto: string;
  /** O que a pessoa já respondeu: "A nota cobrou 10 caixas". */
  dita: string | null;
  /** "Quanto a nota cobrou?": as respostas de um toque. */
  respostas: { vale: 'pedido' | 'chegou'; nome: string }[];
  /** Quantas outras desta mesma entrega esperam a mesma resposta. */
  outras: number;
  /** "Quantas não servem?": a proposta da conta da validade curta, para a pessoa conferir. */
  proposta: { n: number; em: 'embalagem' | 'unidade'; frase: string } | null;
  /** Falso: a resposta é um valor em R$, e quem olha não vê valores. */
  responde: boolean;
};
/** Ele já respondeu por este valor. Outro número muda o valor, e a resposta dele deixa de valer. */
export const respondida = (v: Vista): boolean => !v.falta && !!respostaQueVale(v);

export function perguntasDaDiferenca(v: Vista, ver: boolean, outras: number, proposta: Pergunta['proposta']): Pergunta[] {
  return oQuePergunta(v).map(({ falta, situacao }) => {
    const responde = falta !== 'preco' || ver;
    const texto = !responde
      ? 'O recebimento foi lançado sem o valor. Quem vê os valores em R$ responde aqui.'
      : respondida(v)
        ? 'Ele já respondeu por este valor. Se você mudar, a resposta dele deixa de valer, e você confirma de novo com ele.'
        : falta === 'quantas' && situacao === 'opcional'
          ? 'Uma parte já faltou. Se do que chegou alguma parte também não serve, diga quantas.'
          : FALTA[falta].texto;
    return {
      falta, situacao, titulo: FALTA[falta].titulo, texto, responde,
      dita: situacao === 'respondida' ? respostaDita(falta, { ...oQueHouve(v), custo: v.custo, fornecedor: v.fornecedor?.nome ?? null }, ver) : null,
      respostas:
        falta === 'nota'
          ? [
              ...(v.pedido !== null && v.pedido > v.chegou ? [{ vale: 'pedido' as const, nome: `Tudo o que pedi: ${naMedida(v.pedido, v.medida)}` }] : []),
              { vale: 'chegou' as const, nome: v.chegou === 0 ? 'Não cobrou nada disto' : `Só o que chegou: ${naMedida(v.chegou, v.medida)}` },
            ]
          : [],
      outras: falta === 'nota' && situacao === 'falta' ? outras : 0,
      proposta: falta === 'quantas' && situacao === 'falta' ? proposta : null,
    };
  });
}

/** O que ele respondeu à cobrança, para a pessoa ler e dizer o que vale. `em`: qual é ela. */
export type RespostaDele = { em: string; quando: string; texto: string; quem: string | null; alertas: string[] };

/** Uma conta aberta dele, com o que ela vale hoje e o que fica. `porQueNao`: por que não se abate nela. */
export type ContaParaAbater = {
  id: string;
  versao: string;
  nome: string;
  vence: string | null;
  hojeCentavos: number;
  ficaCentavos: number;
  /** É a conta desta mesma entrega. */
  desta: boolean;
  porQueNao: string | null;
};
export type ContasDoAbate = { aviso: string | null; itens: ContaParaAbater[] };

/** Quanto falta pagar hoje e quanto fica com o crédito. */
export function contaNaTela(c: ContaDoFornecedor, creditoCentavos: number, hoje: string, porQueNao: string | null): ContaParaAbater {
  const hojeCentavos = c.saldoCentavos ?? c.valorCentavos ?? 0;
  return {
    id: c.id, versao: c.versao, nome: c.descricao || c.quem, vence: c.vencimento ? `${c.vencimento < hoje ? 'Venceu' : 'Vence'} em ${diaBr(c.vencimento)}` : null,
    hojeCentavos, ficaCentavos: Math.max(0, hojeCentavos - creditoCentavos), desta: c.desta, porQueNao,
  };
}

/** As outras que foram na mesma mensagem e ainda esperam a resposta dele: uma resposta só pode valer para todas. */
export const asOutrasDaMensagem = (v: Vista, todas: readonly Vista[]): Vista[] =>
  v.cobradaEm ? todas.filter((o) => o.id !== v.id && o.envio?.id === v.envio?.id && !!o.cobradaEm && aberta(o.situacao) && !respostaQueVale(o)) : [];

export type DiferencaNaGaveta = DiferencaNaLista & {
  topo: Topo;
  colunas: Colunas;
  /** O que se pede de volta: "2 caixas". */
  quantidade: string | null;
  /** O que mudou no recebimento depois da cobrança. */
  mudou: string | null;
  /** O que falta dizer, e o que a pessoa já disse e pode mudar. */
  perguntas: Pergunta[];
  medidas: MedidaNaTela[];
  foto: string | null;
  nota: string | null;
  /** "Ana, em 11/01, às 09:41" */
  conferiu: string;
  /** O que ele escreveu e uma pessoa já leu. */
  escreveu: { quando: string; texto: string; diz: RespostaLida; vale: boolean; alertas: string[] } | null;
  /** A mensagem pronta, e quantas outras diferenças vão nela. */
  rascunho: { id: string; numero: number; outras: number } | null;
  envio: EnvioNaTela | null;
  /** O que ele respondeu a ela, e quantas outras diferenças a mesma resposta pode resolver. */
  respostas: RespostaDele[];
  outrasDaResposta: number;
  contas: ContasDoAbate | null;
  acoes: Acao[];
};

export type ParaAGaveta = {
  loja: Loja;
  agora: Date;
  minimo: number;
  /** As outras desta entrega que esperam a mesma resposta, e as outras que vão na mesma mensagem. */
  outrasDaEntrega: number;
  outrasNaMensagem: number;
  /** As outras cobradas na mesma mensagem que ainda esperam a resposta dele. */
  outrasDaResposta: number;
  proposta: Pergunta['proposta'];
  envio: EnvioNaTela | null;
  contas: ContasDoAbate | null;
};

export function naGaveta(v: Vista, u: Pick<AuthUser, 'categoria' | 'permissoes'>, o: ParaAGaveta): DiferencaNaGaveta {
  const ver = veValores(u);
  const { fuso } = o.loja;
  const texto = (t: string): string => (ver ? t : semDinheiro(t));
  return {
    ...naLista(v, o.loja, o.agora, o.minimo, ver),
    topo: topoDaDiferenca(historiaDe(v, fuso, o.minimo), ver),
    colunas: colunasDaDiferenca(oQueHouve(v)),
    quantidade: v.quantidade ? naMedida(v.quantidade, v.medida) : null,
    mudou: v.mudou ? oQueMudouDepois(v.mudou, v, ver) : null,
    perguntas: perguntasDaDiferenca(v, ver, o.outrasDaEntrega, o.proposta),
    medidas: medidasNaTela(v.medida),
    foto: v.fotoRef,
    nota: v.notaRef,
    conferiu: `${v.conferiu ?? 'Alguém da loja'}, ${quandoNaLoja(v.conferidaEm, o.loja, o.agora)}`,
    escreveu: v.resposta
      ? {
          quando: v.resposta.dia ? diaBr(v.resposta.dia) : quandoNaLoja(v.resposta.lidaEm, o.loja, o.agora), texto: texto(v.resposta.texto), diz: v.resposta.diz,
          vale: !!respostaQueVale(v), alertas: alertasDoTexto(v.resposta.texto),
        }
      : null,
    rascunho: v.rascunho && PARA_COBRAR.includes(v.situacao) ? { id: v.rascunho.id, numero: v.rascunho.numero, outras: o.outrasNaMensagem } : null,
    envio: o.envio,
    respostas: v.cobradaEm
      ? (v.envio?.respostas ?? []).map((r) => ({ em: r.em, quando: quandoNaLoja(r.em, o.loja, o.agora), texto: texto(r.texto), quem: r.quem, alertas: alertasDoTexto(r.texto) }))
      : [],
    outrasDaResposta: o.outrasDaResposta,
    contas: o.contas,
    acoes: acoesDaDiferenca(v, u),
  };
}
