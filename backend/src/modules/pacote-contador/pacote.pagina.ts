// A PÁGINA DO ESCRITÓRIO (PC-4, PC-9 e PC-10): o que a pessoa lê antes do código, depois dele e quando o link não abre mais. Funções puras: a página de
// verdade e o "Ver como o contador vê" do presidente saem daqui, e por isso são a mesma.
//
//  • Cada pessoa vê só as partes do link dela. Quem cuida só do fiscal não fica sabendo nem que a folha teve uma correção.
//  • O que a loja sabe que falta vai dito em cada parte, e o que ainda não vai pelo Regem também: ninguém espera por um arquivo que não vem.
import { dataNoFuso } from '../../common/data';
import { partesNaFrase, semLigarNaFrase } from './pacote.composicao';
import { linhasDaCorrecao, type LinhaDaCorrecao, type Topo } from './pacote.mandado';
import { PARTE, type ParteId } from './pacote.partes';
import { MINUTOS_DO_CODIGO } from './pacote.recados';
import type { Mudou, QuemRecebeu, SituacaoDoLink } from './pacote.recebimento';
import { diaEscrito, mesComAno, mesEscrito, quandoFoi } from './pacote.textos';
import type { DeVolta } from './pacote.volta';

// ─── Antes do código, e quando o link não abre ─────────────────────────────────────────────────────

/** `codigo`: o link abre, e pede o código. Os outros não abrem mais. */
export type EstadoDoLink = 'codigo' | Exclude<SituacaoDoLink, 'vale'>;
/** O que a página diz antes do código, no link do mês e no do papel avulso. */
export type LinkFechado = {
  estado: EstadoDoLink;
  empresa: string;
  topo: string;
  titulo: string;
  texto: string;
  /** O final do WhatsApp que recebe o código. Só no link que ainda abre. */
  final: string | null;
  /** "Pedir outro link". `feito`: a loja já vê o pedido. */
  outro: { pode: boolean; feito: boolean };
};
export type LinkNaPagina = LinkFechado & { mes: string };
export type DoLinkFechado = {
  empresa: string; nome: string; final: string; valeAte: string; hoje: string; situacao: SituacaoDoLink;
  /** O código já foi pedido vezes demais por este link. */
  semMaisCodigos: boolean;
  /** O link mais novo desta pessoa neste mês, quando não é este. */
  maisNovo: { em: Date; vale: boolean } | null;
  pediuOutro: boolean;
};
export type ParaOLink = DoLinkFechado & { mes: string };

const PECA = 'Peça outro à loja: ela manda com um toque.';

export const linkNaPagina = ({ mes, ...d }: ParaOLink): LinkNaPagina => ({ ...linkFechado(d, (valeAte) => topoDaPagina(mes, d.nome, valeAte, d.hoje)), mes });

/** `topo`: a linha de cima, que muda do mês para o papel avulso. O dia vem só no link que ainda abre. */
export function linkFechado(d: DoLinkFechado, topo: (valeAte: string | null) => string): LinkFechado {
  // Com um mais novo que abre, é ele que interessa, tenha este parado por que motivo for.
  const estado: EstadoDoLink = d.maisNovo?.vale ? 'trocado' : d.situacao === 'vale' ? (d.semMaisCodigos ? 'esgotou' : 'codigo') : d.situacao;
  const TEXTO: Readonly<Record<EstadoDoLink, [titulo: string, texto: string]>> = {
    codigo: ['Digite o código', `Ele vai para o seu WhatsApp, de final ${d.final}, e vale por ${MINUTOS_DO_CODIGO} minutos.`],
    venceu: ['Este link venceu', `Ele valia até ${diaEscrito(d.valeAte, d.hoje)}. ${PECA}`],
    parou: ['Este link parou', `O código foi errado 5 vezes, e a loja vê isso no Regem. ${PECA}`],
    esgotou: d.semMaisCodigos ? ['Este link já mandou códigos demais', PECA] : ['Este link já foi aberto 10 vezes', `Ele não abre mais. ${PECA}`],
    trocado: d.maisNovo
      ? ['Este link foi trocado por outro', `O mais novo foi para o seu e-mail em ${quandoFoi(d.maisNovo.em, d.hoje)}.${d.maisNovo.vale ? '' : ` Ele também não abre mais. ${PECA}`}`]
      : ['Este link não abre mais', `A loja mudou o que você recebe. ${PECA}`],
  };
  const pode = estado !== 'codigo' && !d.maisNovo?.vale;
  const feito = pode && d.pediuOutro;
  const [titulo, texto] = TEXTO[estado];
  return {
    estado, empresa: d.empresa, topo: topo(estado === 'codigo' ? d.valeAte : null), titulo,
    texto: feito ? texto.replace(PECA, 'O seu pedido já está com a loja, e o link novo chega no seu e-mail.') : texto,
    final: estado === 'codigo' ? d.final : null, outro: { pode, feito },
  };
}
/** "Dezembro de 2026 · Rita Moraes · vale até terça, 12/01". */
const topoDaPagina = (mes: string, nome: string, valeAte: string | null, hoje: string): string =>
  [mesComAno(mes), nome, ...(valeAte ? [`vale até ${diaEscrito(valeAte, hoje)}`] : [])].join(' · ');

// ─── A página aberta ─────────────────────────────────────────────────────────────────────────────

/** `id` nulo: a prévia do presidente, de onde não se baixa. `refeitoEm`: ele se apagou e foi feito de novo, depois de já ter ido. */
export type ArquivoNaPagina = { id: string | null; parte: string; nome: string; detalhe: string; bytes: number | null; refeitoEm: string | null };
export type CorrecaoNaPagina = { numero: number; em: string; confirmouEm: string | null; linhas: LinhaDaCorrecao[] };
export type PerguntaNaPagina = { texto: string; em: string; resposta: string | null; respondidaEm: string | null };
export type PaginaDoEscritorio = {
  empresa: string;
  mes: string;
  topo: string;
  valeAte: string;
  faixas: Topo[];
  /** As correções das partes desta pessoa, da primeira à última. Os arquivos continuam os do dia do envio. */
  correcoes: CorrecaoNaPagina[];
  partes: { id: ParteId; nome: string; faltas: string[] }[];
  /** O que ainda não vai pelo Regem, das partes que ela cuida. */
  naoVao: string | null;
  arquivos: ArquivoNaPagina[];
  avisos: string[];
  /** `rotulo`: o do botão. Nulo: não há o que confirmar. */
  recibo: { rotulo: 'Recebi' | 'Recebi a correção' | null; confirmouEm: string | null };
  perguntas: PerguntaNaPagina[];
  /** "Mandar as guias de volta". Nulo: a loja não recebe por aqui. */
  deVolta: DeVolta | null;
};
export type ParaAPagina = {
  empresa: string; mes: string; nome: string; valeAte: string; hoje: string;
  /** As do link, com o que a loja avisou que falta em cada uma. `seApagou`: o arquivo dela tinha dado da equipe, e não deu para fazer de novo. */
  partes: readonly { id: ParteId; faltas: readonly { texto: string }[]; seApagou?: boolean }[];
  semLigar: readonly ParteId[];
  arquivos: ArquivoNaPagina[];
  avisos: string[];
  /** Nulo: o pacote ainda não foi a ela. */
  quem: Pick<QuemRecebeu, 'partes' | 'confirmouEm' | 'correcoes' | 'espera'> | null;
  mudancas: readonly Mudou[];
  perguntas: readonly PerguntaNaPagina[];
  deVolta: DeVolta | null;
};

export function paginaDoEscritorio(d: ParaAPagina): PaginaDoEscritorio {
  const daCorrecao = (id: string): Mudou[] => d.mudancas.filter((m) => m.correcaoId === id && d.quem!.partes.includes(m.parte));
  const correcoes = d.quem?.correcoes ?? [];
  const confirmouEm = d.quem?.confirmouEm ?? null;
  const novas = correcoes.filter((c) => !c.confirmouEm).flatMap((c) => daCorrecao(c.id));
  return {
    empresa: d.empresa, mes: d.mes, topo: topoDaPagina(d.mes, d.nome, d.valeAte, d.hoje), valeAte: d.valeAte,
    faixas: [
      ...(novas.length ? [{ tom: 'aviso' as const, titulo: oQueChegouDeNovo(novas, d.hoje), texto: 'O resto está como você recebeu.' }] : []),
      confirmouEm
        ? { tom: 'ok', titulo: 'Você confirmou o recebimento', texto: `Em ${quandoFoi(confirmouEm, d.hoje)}. A loja já sabe.${novas.length ? '' : ' Se algo mudar, a correção chega no seu e-mail.'}` }
        : d.partes.length
          ? { tom: 'info', titulo: `Aqui está a sua parte de ${mesEscrito(d.mes)}`, texto: quaisPartes(d.partes.map((p) => p.id)) }
          : { tom: 'aviso', titulo: `Nada de ${mesEscrito(d.mes)} vai para esta pessoa`, texto: 'As partes que ela cuida ainda não saem do Regem neste mês.' },
    ],
    correcoes: correcoes.map((c) => ({
      numero: c.numero, em: c.em.toISOString(), confirmouEm: c.confirmouEm?.toISOString() ?? null,
      linhas: linhasDaCorrecao(daCorrecao(c.id)),
    })),
    partes: d.partes.map((p) => ({ id: p.id, nome: PARTE[p.id].nome, faltas: [...p.faltas.map((f) => f.texto), ...(p.seApagou ? [SE_APAGOU] : [])] })),
    naoVao: semLigarNaFrase(d.semLigar.map((id) => ({ id, ligada: false }))) || null,
    arquivos: d.arquivos, avisos: d.avisos,
    recibo: { rotulo: d.quem?.espera === 'correcao' ? 'Recebi a correção' : d.quem?.espera === 'mes' ? 'Recebi' : null, confirmouEm: confirmouEm?.toISOString() ?? null },
    perguntas: d.perguntas.map(({ texto, em, resposta, respondidaEm }) => ({ texto, em, resposta, respondidaEm })), deVolta: d.deVolta,
  };
}

const SE_APAGOU = 'O arquivo desta parte se apagou quando os links venceram. Peça à loja.';
const quaisPartes = (partes: readonly ParteId[]): string => (partes.length === 1 ? `É uma parte só: ${partesNaFrase(partes)}.` : `São ${partes.length} partes: ${partesNaFrase(partes)}.`);
const oQueChegouDeNovo = (L: readonly Mudou[], hoje: string): string =>
  L.length === 1 ? `Uma linha mudou em ${diaEscrito(dataNoFuso(L[0].vistaEm), hoje)}` : `${L.length} linhas mudaram depois do envio`;
