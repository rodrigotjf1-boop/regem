import { proporcaoFixa } from '../../../common/conversao-unidade';
import type { Divergencia } from '../../../common/divergencia';
import { quemPede } from '../envio/envio.textos';
import { diasEntre } from '../../perfil-cliente/calendario-regra';
import type { Embalagem } from '../quanto-pedir';
import { diaBr, emReais, embalagemPorExtenso, numero, quanto } from '../quanto-pedir.textos';
import { exato, SO_QUEM_VIU_SABE, type FaltaDizer, type Situacao } from './diferenca';
import type { Mudou } from './diferencas.plano';

// O QUE SE LÊ de cada diferença: o título, as três colunas, o que falta e a mensagem ao fornecedor. As frases moram aqui, e a tela só as mostra.
// Quem não vê valores em R$ nunca passa por uma frase com dinheiro: cada função que leva valor recebe `ver`.

const limpo = (t: string | null | undefined): string => (t ?? '').replace(/\s+/g, ' ').trim();
/** "11/01/2027": na mensagem ao fornecedor, o dia vai com o ano. */
export const diaComAno = (iso: string): string => `${diaBr(iso)}/${iso.slice(0, 4)}`;

/** Em que o produto é contado: a unidade do estoque e a embalagem em que se compra. */
export type Medida = { unidade: string; embalagem: Embalagem };

const emCaixas = (n: number, m: Medida): number | null => {
  if (m.embalagem.origem !== 'cadastro') return null;
  const caixas = exato(n / m.embalagem.fator);
  return Number.isInteger(caixas) ? caixas : null;
};
/** "8 caixas"; o que não fecha embalagem, "1,8 kg". */
export function naMedida(n: number, m: Medida): string {
  const caixas = emCaixas(n, m);
  return caixas === null ? quanto(n, m.unidade) : quanto(caixas, m.embalagem.unidade);
}
/** "8", quando a frase já disse "10 caixas"; senão, com a medida. */
const soONumero = (n: number, com: number, m: Medida): string => {
  const [a, b] = [emCaixas(n, m), emCaixas(com, m)];
  return a !== null && b !== null ? numero(a) : a === null && b === null ? quanto(n, m.unidade) : naMedida(n, m);
};
/** A falta que não fecha embalagem, no que se vende por peso: quem conferiu usou a balança. */
const naBalanca = (faltou: number, m: Medida): boolean => proporcaoFixa(m.unidade, 'grama') !== null && emCaixas(faltou, m) === null;
const umSo = (n: number, m: Medida): boolean => (emCaixas(n, m) ?? n) < 2;

/** "Tomate, caixa de 6 kg" · "Blend de carne, por kg" */
export const produtoPorExtenso = (nome: string, m: Medida): string =>
  `${limpo(nome)}, ${m.embalagem.origem === 'cadastro' ? embalagemPorExtenso(m.embalagem, m.unidade) : `por ${m.unidade}`}`;

export type OQueHouve = {
  motivo: Divergencia;
  medida: Medida;
  pedido: number | null;
  /** Nulo: ninguém disse quanto a nota cobrou. */
  nota: number | null;
  chegou: number;
  naoServe: number | null;
  validade: string | null;
};

/** O título da linha e da gaveta: o que aconteceu, sem dizer de quem é a culpa. */
export function tituloDaDiferenca(d: OQueHouve): string {
  const contra = d.nota ?? d.pedido;
  const faltou = contra === null ? 0 : exato(contra - d.chegou);
  if (d.motivo === 'validade_curta') return 'Validade curta demais';
  if (d.motivo === 'item_trocado') return 'Veio outro item';
  if (d.motivo === 'danificado') {
    if (!d.naoServe) return 'Veio estragado ou amassado';
    return `${naMedida(d.naoServe, d.medida)} ${umSo(d.naoServe, d.medida) ? 'não serve' : 'não servem'}`;
  }
  if (faltou <= 0) return faltou < 0 ? 'Veio a mais' : 'Chegou o que a nota cobrou';
  if (d.chegou === 0) return `${umSo(faltou, d.medida) ? 'Não veio' : 'Não vieram'} ${naMedida(faltou, d.medida)}`;
  if (naBalanca(faltou, d.medida)) return d.nota === null ? 'Pesou menos do que o pedido' : 'Pesou menos do que a nota';
  return `${umSo(faltou, d.medida) ? 'Veio' : 'Vieram'} ${naMedida(faltou, d.medida)} a menos${d.nota === null ? ' do que o pedido' : ''}`;
}

/** "Chegaram 8 caixas" */
export const oQueChegou = (d: Pick<OQueHouve, 'chegou' | 'medida'>): string =>
  d.chegou === 0 ? 'Não chegou nada' : `${umSo(d.chegou, d.medida) ? 'Chegou' : 'Chegaram'} ${naMedida(d.chegou, d.medida)}`;

export type Colunas = { pedido: string; nota: string; chegou: string };
/** O pedido, a nota e o que chegou, lado a lado. */
export function colunasDaDiferenca(d: OQueHouve): Colunas {
  const chegou = d.chegou === 0 ? 'Nada' : naMedida(d.chegou, d.medida);
  const comO = {
    danificado: d.naoServe ? `, e ${naMedida(d.naoServe, d.medida)} ${umSo(d.naoServe, d.medida) ? 'não serve' : 'não servem'}` : ', parte estragada ou amassada',
    validade_curta: d.validade ? `, com validade até ${diaBr(d.validade)}` : ', com a validade curta',
    item_trocado: ', de outro item',
  };
  return {
    pedido: d.pedido === null ? 'Sem pedido' : naMedida(d.pedido, d.medida),
    nota: d.nota !== null ? naMedida(d.nota, d.medida) : SO_QUEM_VIU_SABE.includes(d.motivo) ? 'Não conferida' : 'Falta dizer',
    chegou: d.chegou === 0 ? chegou : `${chegou}${comO[d.motivo as keyof typeof comO] ?? ''}`,
  };
}

/** A conta da validade curta, dita: "A loja usa 16,8 dos 20 kg até 15/01. Sobra 1 caixa." */
export function sobraPorExtenso(o: { chegou: number; usa: number; sobra: number; ate: string; medida: Medida }): string {
  if (o.sobra === 0) return `A loja usa tudo até ${diaBr(o.ate)}.`;
  return `A loja usa ${numero(o.usa)} dos ${quanto(o.chegou, o.medida.unidade)} até ${diaBr(o.ate)}. ${umSo(o.sobra, o.medida) ? 'Sobra' : 'Sobram'} ${naMedida(o.sobra, o.medida)}.`;
}

/** O que só uma pessoa sabe dizer. */
export type SoAPessoaDiz = FaltaDizer | 'fornecedor';
/** O que uma pessoa ainda precisa dizer, e a pergunta da gaveta. */
export const FALTA: Readonly<Record<SoAPessoaDiz, { sub: string; titulo: string; texto: string }>> = {
  nota: {
    sub: 'Falta dizer quanto a nota cobrou',
    titulo: 'Quanto a nota cobrou?',
    texto: 'O pedido não diz isso: ele pode ter cobrado só o que mandou. Olhe a nota e responda.',
  },
  quantas: { sub: 'Falta dizer quantas não servem', titulo: 'Quantas não servem?', texto: 'Quem abriu a mercadoria é quem sabe. Sem o número, não há valor para cobrar.' },
  preco: { sub: 'Falta o preço da nota', titulo: 'Qual é o preço na nota?', texto: 'O recebimento foi lançado sem o valor. Olhe a nota e responda.' },
  fornecedor: { sub: 'Falta dizer de quem veio', titulo: 'De quem veio?', texto: 'O recebimento foi lançado sem o fornecedor. Sem ele, não há a quem cobrar.' },
};

/** Em que o preço se diz: a embalagem da compra, quando há uma cadastrada; senão, a unidade do estoque. */
const daEtiqueta = (m: Medida): { fator: number; nome: string } =>
  m.embalagem.origem === 'cadastro' ? { fator: m.embalagem.fator, nome: m.embalagem.unidade } : { fator: 1, nome: m.unidade };
/** O preço por unidade do estoque, dito como está na nota: "R$ 48,00 por caixa". */
export const precoNaMedida = (custo: number, m: Medida): string => `${emReais(Math.round(exato(custo * daEtiqueta(m).fator * 100)))} por ${daEtiqueta(m).nome}`;

/** O que a pessoa respondeu, para ela conferir e poder mudar. */
export function respostaDita(falta: SoAPessoaDiz, d: OQueHouve & { custo: number | null; fornecedor: string | null }, ver: boolean): string | null {
  switch (falta) {
    case 'nota':
      return d.nota === null ? null : d.nota === 0 ? 'A nota não cobrou nada disto' : `A nota cobrou ${naMedida(d.nota, d.medida)}`;
    case 'quantas':
      return d.naoServe === null ? null : d.naoServe === 0 ? 'Tudo serve' : `${umSo(d.naoServe, d.medida) ? 'Não serve' : 'Não servem'} ${naMedida(d.naoServe, d.medida)}`;
    case 'preco':
      return d.custo === null ? null : ver ? precoNaMedida(d.custo, d.medida) : 'O preço já foi dito';
    default:
      return d.fornecedor ? `Veio de ${limpo(d.fornecedor)}` : null;
  }
}

/** O recebimento foi mexido depois que alguém falou com o fornecedor. O que ele leu não muda, e a pessoa fica sabendo. */
export function oQueMudouDepois(m: Mudou, d: Pick<OQueHouve, 'chegou' | 'medida'>, ver: boolean): string {
  if ('desfeita' in m) return 'Este recebimento foi desfeito depois, em Movimentações. A diferença continua com os números de antes: confira com o fornecedor.';
  const partes: string[] = [];
  if (m.chegou !== undefined) {
    const agora = m.chegou === 0 ? 'não chegou nada' : `${umSo(m.chegou, d.medida) ? 'chegou' : 'chegaram'} ${naMedida(m.chegou, d.medida)}`;
    const antes = m.chegou === 0 ? naMedida(d.chegou, d.medida) : soONumero(d.chegou, m.chegou, d.medida);
    partes.push(d.chegou === 0 ? agora : `${agora}, e não ${antes}`);
  }
  if (m.custo !== undefined) partes.push(ver ? `o preço passou a ${precoNaMedida(m.custo, d.medida)}` : 'o preço mudou');
  return `Este recebimento foi corrigido depois: ${partes.join('; ')}. A diferença continua com os números de antes.`;
}

// ─── A situação, em palavras ─────────────────────────────────────────────────

export const SELO_DA_SITUACAO: Readonly<Record<Situacao, { nome: string; tom: 'warn' | 'crit' | 'gold' | 'info' | 'ok' }>> = {
  cobrar: { nome: 'A cobrar', tom: 'warn' },
  nao_veio: { nome: 'Prometido e não veio', tom: 'crit' },
  abater: { nome: 'Abater na conta', tom: 'gold' },
  cobrada: { nome: 'Cobrada', tom: 'info' },
  acertada: { nome: 'Acertada', tom: 'ok' },
};

export type Historia = {
  situacao: Situacao;
  falta: SoAPessoaDiz | null;
  /** O número do rascunho pronto para mandar. */
  rascunho: number | null;
  /** O valor é menor do que o do ajuste e ela não vai sozinha. */
  pequena: boolean;
  /** Os dias em que cada coisa aconteceu. */
  cobradaEm: string | null;
  falouEm: string | null;
  /** O dia da mensagem dele que ninguém leu ainda: a pessoa diz o que ela vale. */
  escreveuEm: string | null;
  respostaEm: string | null;
  /** O dia da entrega dele que veio depois da promessa. */
  entregouDepois: string | null;
  /** Como ela terminou: "Trocaram em 05/01." */
  fim: string | null;
  /** Quem responde por ele. */
  contato: string;
  valorCentavos: number | null;
};

const semPonto = (t: string): string => t.replace(/\.$/, '');
const haDias = (n: number): string => (n <= 0 ? 'hoje' : n === 1 ? 'há 1 dia' : `há ${n} dias`);

/** A linha de baixo da lista. */
export function subDaDiferenca(h: Historia, hoje: string): string {
  switch (h.situacao) {
    case 'cobrar':
      if (h.falta) return FALTA[h.falta].sub;
      if (h.pequena) return 'Valor pequeno: vai junto com a próxima';
      return h.rascunho === null ? 'Falta escrever a cobrança' : `Rascunho ${h.rascunho} pronto`;
    case 'nao_veio':
      return h.respostaEm ? `Prometido em ${diaBr(h.respostaEm)}` : `Conversa de ${diaBr(h.falouEm as string)}`;
    case 'abater':
      return `Confirmado em ${diaBr(h.respostaEm as string)}`;
    case 'cobrada':
      if (h.escreveuEm) return 'Ele respondeu: leia e diga o que vale';
      if (h.respostaEm) return `Prometido em ${diaBr(h.respostaEm)}, para a próxima entrega`;
      if (h.falouEm && (!h.cobradaEm || h.falouEm >= h.cobradaEm)) return 'Esperando a próxima entrega';
      return h.cobradaEm === hoje ? 'Cobrada hoje' : `Sem resposta ${haDias(diasEntre(h.cobradaEm as string, hoje))}`;
    default:
      return semPonto(h.fim ?? 'Anotada por uma pessoa');
  }
}

export type Topo = { tom: 'warn' | 'crit' | 'gold' | 'info' | 'ok'; titulo: string; texto: string };
/** A faixa do alto da gaveta. Quem não vê valores lê a mesma coisa sem o dinheiro. */
export function topoDaDiferenca(h: Historia, ver: boolean): Topo {
  const { tom } = SELO_DA_SITUACAO[h.situacao];
  switch (h.situacao) {
    case 'cobrar': {
      if (h.falta) return { tom, titulo: FALTA[h.falta].titulo, texto: FALTA[h.falta].texto };
      const titulo = ver && h.valorCentavos !== null ? `Crédito a pedir: ${emReais(h.valorCentavos)}` : 'A diferença está conferida';
      if (h.pequena) return { tom, titulo, texto: 'O valor é pequeno: ela fica anotada e vai junto com a próxima cobrança deste fornecedor.' };
      return h.rascunho === null
        ? { tom, titulo, texto: 'Nada foi escrito ao fornecedor ainda.' }
        : { tom, titulo: ver ? titulo : 'A cobrança está pronta', texto: `A mensagem está no rascunho ${h.rascunho}.` };
    }
    case 'nao_veio':
      return {
        tom,
        titulo: 'O crédito veio?',
        texto: `${h.respostaEm ? `Prometido em ${diaBr(h.respostaEm)}` : `Você ficou de falar com ele em ${diaBr(h.falouEm as string)}`}. ${
          h.entregouDepois ? `A entrega de ${diaBr(h.entregouDepois)} já chegou, e aqui ninguém anotou o desconto.` : 'Aqui ninguém anotou o desconto.'
        }`,
      };
    case 'abater':
      return { tom, titulo: 'Falta abater na conta', texto: `${h.contato} confirmou por escrito em ${diaBr(h.respostaEm as string)}.` };
    case 'cobrada':
      if (h.escreveuEm)
        return { tom: 'gold', titulo: `Ele respondeu em ${diaBr(h.escreveuEm)}`, texto: 'Leia o que ele escreveu e diga se é desconto nesta conta ou acerto na próxima entrega.' };
      if (h.respostaEm) return { tom, titulo: `Prometido em ${diaBr(h.respostaEm)}`, texto: `${h.contato} escreveu que acerta na próxima entrega. Quando ela chegar, pergunto se o crédito veio.` };
      if (h.falouEm && (!h.cobradaEm || h.falouEm >= h.cobradaEm)) return { tom, titulo: 'Você ficou de falar com ele', texto: 'Na próxima entrega dele, pergunto se o crédito veio.' };
      return { tom, titulo: `Cobrada em ${diaBr(h.cobradaEm as string)}`, texto: `${h.contato} ainda não respondeu.` };
    default:
      return { tom, titulo: 'Acertada', texto: h.fim ?? 'Anotada por uma pessoa.' };
  }
}

/** A faixa da lista. */
export function faixaDasDiferencas(o: { abertas: number; somaCentavos: number; semValor: number }, ver: boolean): { titulo: string; texto: string } | null {
  if (!o.abertas) return null;
  const n = o.abertas === 1 ? '1 diferença aberta' : `${o.abertas} diferenças abertas`;
  if (!ver) return { titulo: n, texto: 'Confira a prova de cada uma: a foto e o número da nota.' };
  return {
    titulo: o.somaCentavos > 0 ? `${n} · ${emReais(o.somaCentavos)}` : n,
    texto: `É dinheiro que já saiu, ou vai sair, por mercadoria que não veio como devia.${o.semValor ? ` Em ${o.semValor}, falta dizer o que a nota cobrou.` : ''}`,
  };
}

/** "Abater com o PIN": por que não há conta para escolher, ou por que esta não serve. */
export const ABATER = {
  semAConferencia: (centavos: number): string =>
    `O desconto é de ${emReais(centavos)}. Confira a conta dele em Financeiro › Contas a pagar: a que nasceu do recebimento já vem só com o que chegou. Depois, marque "Já acertei".`,
  nenhuma: 'Nenhuma conta dele em aberto nesta loja. Quando a próxima chegar, volte aqui.',
  jaPeloQueChegou: 'Esta conta já está pelo que chegou, sem o que faltou. Se o boleto dele vier maior, volte aqui.',
} as const;

// ─── A mensagem ao fornecedor ────────────────────────────────────────────────

export type ParaCobrar = OQueHouve & {
  dia: string;
  notaRef: string | null;
  produto: string;
  valorCentavos: number;
  temFoto: boolean;
  /** O que ele escreveu quando prometeu, e a entrega em que o crédito não veio. */
  prometeu: string | null;
  entregouDepois: string | null;
};

const daNota = (d: Pick<ParaCobrar, 'notaRef'>): string => (limpo(d.notaRef) ? `a nota ${limpo(d.notaRef)}` : 'a nota');
const entreParenteses = (d: Pick<ParaCobrar, 'notaRef'>): string => (limpo(d.notaRef) ? ` (nota ${limpo(d.notaRef)})` : '');

/** O fato, com a nota: "a nota 4.812 cobrou 10 caixas de Tomate, e chegaram 8". */
export function oFato(d: ParaCobrar): string {
  // Sem a nota conferida (o que veio estragado ou para vencer), o recado fala só do que não serve.
  const [produto, nota] = [limpo(d.produto), d.nota ?? d.chegou];
  const chegaram = (n: number): string => (umSo(n, d.medida) ? 'chegou' : 'chegaram');
  if (d.motivo === 'item_trocado') return `${daNota(d)} cobrou ${naMedida(nota, d.medida)} de ${produto}, e veio outro item`;
  const faltou = exato(nota - d.chegou);
  const falta = faltou > 0 ? `${daNota(d)} cobrou ${naMedida(nota, d.medida)} de ${produto}, e ${d.chegou === 0 ? 'não chegou nada' : `${chegaram(d.chegou)} ${soONumero(d.chegou, nota, d.medida)}`}` : '';
  if (!d.naoServe) return falta;
  const ruins = naMedida(d.naoServe, d.medida);
  const oRuim =
    d.motivo === 'validade_curta' && d.validade
      ? `a validade é ${diaComAno(d.validade)}, e até lá a loja não usa ${ruins}`
      : `${ruins} ${falta ? '' : `de ${produto} `}${umSo(d.naoServe, d.medida) ? 'chegou' : 'chegaram'} sem condição de uso`;
  if (falta) return `${falta}. Além disso, ${oRuim}`;
  return d.motivo === 'validade_curta' ? `chegaram ${naMedida(d.chegou, d.medida)} de ${produto}${entreParenteses(d)}: ${oRuim}` : `${oRuim}${entreParenteses(d)}`;
}
const comMaiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** A citação curta: ele lembra do que escreveu pelo começo. */
const citado = (t: string): string => {
  const l = limpo(t);
  return l.length <= 160 ? l : `${l.slice(0, 157).trimEnd()}...`;
};
const oQueEleDisse = (d: ParaCobrar): string =>
  d.prometeu ? ` Você escreveu: "${citado(d.prometeu)}".${d.entregouDepois ? ` A entrega de ${diaComAno(d.entregouDepois)} veio sem o crédito.` : ''}` : '';

export type CobrancaParaMandar = { empresa: string; loja: string; contato: string | null; diferencas: readonly ParaCobrar[] };
export const assuntoDaCobranca = (empresa: string, loja: string): string => `Diferença na entrega: ${quemPede(empresa, loja)}`;

/** Uma diferença vira um recado; várias viram uma lista, com o valor de cada uma e a soma. */
export function textoDaCobranca(c: CobrancaParaMandar): string {
  const total = emReais(c.diferencas.reduce((s, d) => s + d.valorCentavos, 0));
  const ola = `Olá${limpo(c.contato) ? `, ${limpo(c.contato)}` : ''}. Aqui é ${quemPede(c.empresa, c.loja)}.`;
  const fotos = c.diferencas.filter((d) => d.temFoto).length;
  const segue = fotos ? (fotos === 1 ? ' Segue a foto da conferência.' : ' Seguem as fotos da conferência.') : '';
  if (c.diferencas.length === 1) {
    const [d] = c.diferencas;
    return `${ola}\nNa entrega de ${diaComAno(d.dia)}, ${oFato(d)}.${segue}${oQueEleDisse(d)}\nPode ${d.prometeu ? 'abater' : 'dar o crédito de'} ${total}${d.prometeu ? ' nesta' : ''}?`;
  }
  return [
    `${ola} Conferimos as suas entregas, e falta acertar:`,
    '',
    ...c.diferencas.map((d) => `• Entrega de ${diaComAno(d.dia)}: ${oFato(d)}. Crédito de ${emReais(d.valorCentavos)}.${oQueEleDisse(d)}`),
    '',
    `São ${total} no total.${segue} Pode dar o crédito?`,
  ].join('\n');
}
/** O que vai junto, na linha do diálogo. */
export function vaiJunto(d: readonly Pick<ParaCobrar, 'temFoto' | 'notaRef'>[]): string {
  const [fotos, notas] = [d.filter((x) => x.temFoto).length, d.filter((x) => limpo(x.notaRef)).length];
  const [f, n] = [fotos > 1 ? `As ${fotos} fotos` : 'A foto', notas > 1 ? 'os números das notas' : 'o número da nota'];
  if (fotos && notas) return `${f} e ${n}`;
  if (fotos) return f;
  return notas ? `${comMaiuscula(n)}. Sem foto` : 'Sem foto e sem o número da nota';
}
