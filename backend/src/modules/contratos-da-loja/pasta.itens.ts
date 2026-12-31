import { ehDoContrato, valorParecido } from '../caixa-90-dias/saidas-do-caixa';
import type { Secao } from '../dados-da-loja/copia-blocos';
import { contaDaExclusividade, type SeguroContraALoja } from './contas-do-contrato';
import type { Reajuste } from './contratos.banco';
import { janelaDoAluguel, momentoDoAluguel, NOME_DO_TIPO, type TipoDeContrato } from './contratos.regras';
import { diaBr, emPontos, emPorcento, emReais, falta, mesEscrito, mesNaFrase, plural, veioAMais } from './contratos.textos';
import { NOME_DA_GARANTIA, type Contrato } from './data-que-vale';

// A PASTA DO ADVOGADO (CX4; protótipo `mockups/regem-caixa-e-contratos.html`, "Mandar a pasta ao advogado"): o que entra nela, o que ela pergunta e o
// que cada folha diz. Puro.
//
// A lista é FECHADA e nasce do contrato: o papel dele com os aditivos, os pagamentos, o boleto, as perguntas e a conta. Exame, atestado e papel de
// sócio não têm como entrar por aqui, nem escolhidos: quem os quiser pede por escrito, e a pessoa manda por fora. A pasta só pergunta: quem diz se a
// loja tem o direito é o advogado.

export const PECAS_DA_PASTA = ['papel', 'comprovantes', 'boleto', 'garantias', 'matricula', 'conta'] as const;
export type PecaDaPasta = (typeof PECAS_DA_PASTA)[number];
export const TIPOS_COM_PASTA: ReadonlySet<TipoDeContrato> = new Set(['aluguel', 'seguro', 'proposta']);
/** O papel de Vencimentos que pode ser o de cada contrato. Qualquer outro tipo (o exame, o papel de sócio, o auto) não vai. */
export const PAPEL_QUE_VAI: Partial<Record<TipoDeContrato, string>> = { aluguel: 'aluguel', seguro: 'seguro', proposta: 'outro' };
/** De quantos meses são os pagamentos. */
export const MESES_DE_PAGAMENTO = 12;

export interface PapelNaPasta {
  id: string;
  nome: string;
  temArquivo: boolean;
  /** Muda quando o arquivo muda: quem já olhou a pasta olha de novo. */
  marca: string | null;
}
export interface PagamentoNaPasta {
  id: string;
  dia: string;
  centavos: number;
  /** Como a conta se chama em Contas a pagar. */
  nome: string;
  prova: 'extrato' | 'pin' | 'cupom' | null;
  foto: string | null;
}
export interface MaterialDaPasta {
  c: Contrato;
  /** O contrato e, depois dele, os aditivos. */
  papeis: readonly PapelNaPasta[];
  pagamentos: readonly PagamentoNaPasta[];
  reajuste: Reajuste | null;
  /** A foto do boleto do mês do reajuste, em Contas a pagar. */
  fotoDoBoleto: string | null;
  seguro: SeguroContraALoja | null;
}

export interface ItemDaPasta {
  chave: PecaDaPasta;
  nome: string;
  sub: string;
  /** Por que ainda não dá para mandar. Nulo: dá. */
  porque: string | null;
}

// ─── De quem é cada pagamento ──────────────────────────────────────────────────────────

/** Uma conta paga, com o que diz de quem ela é. */
export type ContaPaga = PagamentoNaPasta & { lojaId: string | null; fornecedorId: string | null; textos: readonly (string | null)[] };
const forca = (c: Contrato, x: Pick<ContaPaga, 'lojaId' | 'fornecedorId' | 'textos'>): number => {
  const dele = { lojaId: c.lojaId, fornecedorId: c.fornecedorId, comQuem: c.comQuem };
  if (ehDoContrato({ ...dele, categoria: null }, x)) return 2;
  return (c.tipo === 'aluguel' || c.tipo === 'seguro') && ehDoContrato({ ...dele, categoria: c.tipo }, x) ? 1 : 0;
};
/**
 * As contas que são deste contrato. A que serve em dois vai para o que tem o fornecedor ou o nome dela; empatadas, para o de valor mais perto: o
 * recibo do depósito não entra na pasta do ponto.
 */
export function osDoContrato<T extends ContaPaga>(c: Contrato, todos: readonly Contrato[], contas: readonly T[]): T[] {
  const longe = (k: Contrato, x: T): number => (k.valorCentavos ? Math.abs(k.valorCentavos - x.centavos) : Number.MAX_SAFE_INTEGER);
  const cabe = (k: Contrato, x: T): number => (k.valorCentavos && !valorParecido(x.centavos, k.valorCentavos) ? 0 : forca(k, x));
  return contas.filter((x) => {
    const meu = cabe(c, x);
    if (!meu) return false;
    return !todos.some((k) => {
      if (k.id === c.id) return false;
      const outro = cabe(k, x);
      return outro > meu || (outro === meu && (longe(k, x) < longe(c, x) || (longe(k, x) === longe(c, x) && k.id < c.id)));
    });
  });
}

// ─── O que entra ───────────────────────────────────────────────────────────────────────

const quantas = (n: number): string => (n === 2 ? 'duas' : n === 3 ? 'três' : String(n));
function doPapel(m: MaterialDaPasta): ItemDaPasta {
  const { c } = m;
  const vencido = c.tipo === 'aluguel' && !!c.acabaEm && c.conferido && momentoDoAluguel(c.acabaEm, c.hoje) === 'vencido';
  const nome = c.tipo === 'seguro' ? 'A apólice' : c.tipo === 'proposta' ? 'A proposta' : vencido ? 'O contrato vencido' : 'O contrato';
  const [principal, ...aditivos] = m.papeis;
  const sem = !principal
    ? 'Ainda não está guardado. Fotografe as páginas antes.'
    : !principal.temArquivo ? 'Em Vencimentos só há a data dele. Guarde a foto ou o PDF antes.' : null;
  const comArquivo = aditivos.filter((a) => a.temArquivo).length;
  const faltam = aditivos.length - comArquivo;
  const sub = [
    comArquivo ? `Com ${plural(comArquivo, 'aditivo', 'aditivos')}` : 'O papel que está guardado em Vencimentos',
    faltam ? `${plural(faltam, 'aditivo está', 'aditivos estão')} sem a foto, e não ${faltam === 1 ? 'vai' : 'vão'}` : '',
  ].filter(Boolean).join('. ');
  return { chave: 'papel', nome, sub: sem ?? sub, porque: sem };
}
function dosComprovantes(m: MaterialDaPasta): ItemDaPasta {
  const n = m.pagamentos.length;
  const fotos = m.pagamentos.filter((p) => p.foto).length;
  const sem = n ? null : 'Nenhum pagamento deste contrato em Contas a pagar nos últimos 12 meses.';
  return {
    chave: 'comprovantes', nome: 'Os comprovantes dos últimos 12 meses', porque: sem,
    sub: sem ?? `${plural(n, 'pagamento anotado', 'pagamentos anotados')}${fotos ? `, ${fotos} com a foto do comprovante` : ', nenhum com a foto do comprovante'}`,
  };
}
/** As linhas da tela, na ordem dela. O contrato de outro tipo não tem pasta. */
export function itensDaPasta(m: MaterialDaPasta): ItemDaPasta[] {
  const { c } = m;
  if (!TIPOS_COM_PASTA.has(c.tipo)) return [];
  const itens: ItemDaPasta[] = [doPapel(m)];
  if (c.tipo === 'proposta') {
    const conta = c.dados.conta;
    itens.push({
      chave: 'conta', nome: `A conta de um mês${conta ? `, com e sem: ${conta.ondeSai}` : ''}`, sub: conta ? `Feita em ${diaBr(conta.em)}` : 'Faça antes a conta de um mês.', porque: conta ? null : 'Faça antes a conta de um mês.',
    });
    return itens;
  }
  itens.push(dosComprovantes(m));
  if (c.tipo === 'seguro') return itens;
  if (m.reajuste) {
    const aMais = m.reajuste.veioCentavos - m.reajuste.certoCentavos;
    itens.push({
      chave: 'boleto', nome: `O boleto de ${mesNaFrase(m.reajuste.mes, c.hoje)}, com a conta do reajuste`, porque: null,
      sub: aMais > 0 ? `Veio ${emReais(aMais)} a mais por mês` : aMais < 0 ? `Veio ${emReais(-aMais)} a menos por mês` : 'Veio certo pelo índice',
    });
  }
  if (c.garantias.length > 1)
    itens.push({ chave: 'garantias', nome: `A pergunta sobre as ${quantas(c.garantias.length)} garantias`, sub: `${nomesDasGarantias(c)}. A lei só aceita uma`, porque: null });
  if (c.dados.naMatricula !== true)
    itens.push({ chave: 'matricula', nome: 'A pergunta sobre a matrícula do imóvel', sub: c.dados.naMatricula === false ? 'O contrato não está anotado nela' : 'Falta saber se o contrato está anotado nela', porque: null });
  return itens;
}
const nomesDasGarantias = (c: Contrato): string => {
  const l = c.garantias.map((g, i) => (i ? NOME_DA_GARANTIA[g].toLowerCase() : NOME_DA_GARANTIA[g]));
  return l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`;
};

// ─── O que ela pergunta ────────────────────────────────────────────────────────────────

/** Um pedaço do texto. `chave` nula: vai sempre. */
export interface TrechoDaPasta {
  chave: PecaDaPasta | null;
  texto: string;
}

function quemE(c: Contrato): string {
  const p = [
    `${NOME_DO_TIPO[c.tipo]}: ${c.nome}${c.lojaId ? ` (${c.loja})` : ''}.`,
    c.comQuem ? `Com quem: ${c.comQuem}.` : '',
    c.comecaEm ? `Começou em ${diaBr(c.comecaEm)}.` : '',
    c.acabaEm ? `${c.tipo === 'proposta' ? 'Responder até' : c.acabaEm < c.hoje ? 'Acabou em' : 'Acaba em'} ${diaBr(c.acabaEm)}${c.conferido ? '' : ', e ninguém da loja conferiu esta data com o papel'}.` : 'O dia em que acaba ainda não está anotado.',
    c.valorCentavos ? `Por mês: ${emReais(c.valorCentavos)}.` : '',
    c.tipo === 'aluguel' && c.garantias.length ? `Garantia: ${nomesDasGarantias(c)}.` : '',
  ];
  return p.filter(Boolean).join('\n');
}
function sobreARenovacao(c: Contrato): string {
  if (!c.acabaEm || !c.conferido) return 'Até quando a loja pode pedir a renovação deste contrato na Justiça?';
  const j = janelaDoAluguel(c.acabaEm);
  switch (momentoDoAluguel(c.acabaEm, c.hoje)) {
    case 'vencido':
      return `O contrato acabou ${falta(c.acabaEm, c.hoje)}, e o aluguel continua. O prazo para pedir a renovação na Justiça ia até ${diaBr(j.fecha)}. Ainda há o que fazer? E o que pedir num contrato novo?`;
    case 'fechada':
      return `O prazo para pedir a renovação na Justiça ia de ${diaBr(j.abre)} a ${diaBr(j.fecha)}. A loja perdeu esse direito? O que dá para combinar antes de ${diaBr(c.acabaEm)}?`;
    case 'aberta':
      return `O prazo para pedir a renovação na Justiça vai de ${diaBr(j.abre)} a ${diaBr(j.fecha)}. Dá para pedir neste contrato? O que falta preparar?`;
    default:
      return `O prazo para pedir a renovação na Justiça abre em ${diaBr(j.abre)} e fecha em ${diaBr(j.fecha)}. O que a loja deve preparar até lá?`;
  }
}

/** O texto da pasta, em pedaços: a pergunta de uma linha desmarcada não vai. */
export function trechosDaPasta(m: MaterialDaPasta): TrechoDaPasta[] {
  const { c } = m;
  const t: TrechoDaPasta[] = [{ chave: null, texto: quemE(c) }, { chave: null, texto: 'O que a loja precisa saber:' }];
  const por = (texto: string, chave: PecaDaPasta | null = null): void => void t.push({ chave, texto });
  if (c.tipo === 'proposta') {
    por(`A proposta pede exclusividade${c.dados.meses ? ` por ${plural(c.dados.meses, 'mês', 'meses')}` : ''}${c.dados.menosComissaoCentesimos ? `, em troca de ${emPontos(c.dados.menosComissaoCentesimos)} a menos de comissão` : ''}. A loja pode aceitar esse prazo?`);
    por(`Se a loja sair antes, o que ela paga?${c.dados.seSairAntes ? ` O combinado, como está anotado: ${c.dados.seSairAntes}.` : ''} Podem cobrar de volta o desconto já dado?`);
    por('Há renovação automática? Como se sai dela?');
    return t;
  }
  if (c.tipo === 'seguro') {
    por('O que a loja deve ler antes de renovar este seguro?');
    if ((m.seguro?.acimaCentavos ?? 0) > 0) por(`O que a loja tem hoje passa do que o seguro cobre no incêndio em ${emReais(m.seguro!.acimaCentavos!)}. Se acontecer algo, o que muda no pagamento?`);
    return t;
  }
  por(sobreARenovacao(c));
  if (c.doPapel.abreMao) por('O papel diz que a loja abre mão da renovação. Isso vale?');
  const aMais = veioAMais(m.reajuste, c.hoje);
  if (m.reajuste && aMais) por(`O boleto de ${mesNaFrase(m.reajuste.mes, c.hoje)} veio com ${emReais(aMais)} a mais por mês do que o ${m.reajuste.indice} do contrato. Como pedir a correção?`, 'boleto');
  if (c.garantias.length > 1) por(`O contrato pede ${quantas(c.garantias.length)} garantias: ${nomesDasGarantias(c)}. A lei só aceita uma. O que fazer com as outras?`, 'garantias');
  if (c.dados.naMatricula !== true)
    por(`${c.dados.naMatricula === false ? 'O contrato não está anotado na matrícula do imóvel.' : 'A loja não sabe se o contrato está anotado na matrícula do imóvel.'} Se o imóvel for vendido, a loja pode ter de sair? Vale a pena anotar?`, 'matricula');
  return t;
}
/** O que vai escrito na página do link e na primeira folha da pasta. */
export const textoDaPasta = (t: readonly TrechoDaPasta[], marcados: readonly PecaDaPasta[]): string =>
  t.filter((x) => x.chave === null || marcados.includes(x.chave)).map((x) => x.texto).join('\n\n');

/** Até quando o advogado precisa resolver, para o link dizer. Só o que está perto: o link vale pelo menos até este dia. */
export function resolverAte(c: Contrato): string | null {
  if (!c.acabaEm || !c.conferido) return null;
  const dia = c.tipo === 'aluguel' && momentoDoAluguel(c.acabaEm, c.hoje) === 'aberta' ? janelaDoAluguel(c.acabaEm).fecha : c.acabaEm;
  const n = Math.round((Date.parse(`${dia}T00:00:00Z`) - Date.parse(`${c.hoje}T00:00:00Z`)) / 86_400_000);
  return n >= 0 && n <= 45 ? dia : null;
}

// ─── As folhas que o Regem escreve ─────────────────────────────────────────────────────

const PROVA: Record<NonNullable<PagamentoNaPasta['prova']>, string> = { extrato: 'visto no extrato do banco', pin: 'baixa confirmada com o PIN de aprovação', cupom: 'com o comprovante' };
export function folhaDosPagamentos(m: MaterialDaPasta): Secao[] {
  const total = m.pagamentos.reduce((s, p) => s + p.centavos, 0);
  return [{
    titulo: 'Os pagamentos',
    blocos: [{
      campos: [
        ...m.pagamentos.map((p): [string, string] => [diaBr(p.dia), `${emReais(p.centavos)}, ${p.nome}${p.prova ? `, ${PROVA[p.prova]}` : ''}${p.foto ? '. A foto vai nesta pasta' : ''}`]),
        ['A soma', emReais(total)],
      ],
      nota: `São as contas pagas que a loja anotou no Regem nos últimos ${MESES_DE_PAGAMENTO} meses. O que ela pagou e não anotou não está aqui.`,
    }],
  }];
}
export function folhaDoBoleto(r: Reajuste, hoje: string): Secao[] {
  const aMais = r.veioCentavos - r.certoCentavos;
  return [{
    titulo: 'A conta do reajuste',
    blocos: [{
      campos: [
        ['O aluguel era', emReais(r.baseCentavos)],
        [`${r.indice} em 12 meses`, `${emPorcento(r.indiceCentesimos)}, até ${mesNaFrase(r.indiceMes, hoje)}`],
        ['De onde veio o índice', r.fonte],
        ['Pelo contrato', emReais(r.certoCentavos)],
        ['O boleto veio com', emReais(r.veioCentavos)],
        [aMais >= 0 ? 'A mais, por mês' : 'A menos, por mês', aMais ? emReais(Math.abs(aMais)) : 'Nada'],
      ],
      nota: 'O índice foi escrito por uma pessoa da loja, e a conta foi feita pelo Regem.',
    }],
  }];
}
export function folhaDaConta(c: Contrato): Secao[] {
  const conta = c.dados.conta;
  if (!conta) return [];
  const r = contaDaExclusividade({ ...conta, menosComissaoCentesimos: c.dados.menosComissaoCentesimos ?? 0 });
  return [{
    titulo: 'A conta de um mês',
    blocos: [{
      campos: [
        [`Vende: ${conta.ondeFica}`, emReais(conta.vendeOndeFicaCentavos)],
        ['Economiza na comissão', emReais(r.economizaCentavos)],
        [`Vende: ${conta.ondeSai}`, emReais(conta.vendeOndeSaiCentavos)],
        ['Sobra dessas vendas', `${emReais(r.perdeCentavos)}, ${emPorcento(conta.sobraCentesimos)} do que vende`],
        ['A diferença, por mês', `${r.diferencaCentavos < 0 ? '-' : ''}${emReais(Math.abs(r.diferencaCentavos))}`],
      ],
      nota: `Os números foram escritos por uma pessoa da loja em ${diaBr(conta.em)}.`,
    }],
  }];
}
export const nomeDaFolhaDoBoleto = (r: Reajuste): string => `A conta do reajuste de ${mesEscrito(r.mes)}`;
