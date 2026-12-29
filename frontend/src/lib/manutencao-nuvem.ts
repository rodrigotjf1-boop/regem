// A MANUTENÇÃO QUE É SÓ DA NUVEM, NAS TELAS (fases M2 e M3; protótipo `mockups/regem-manutencao-preventiva.html`): quanto cada aparelho já
// custou e a conta "consertar ou trocar?", os orçamentos e "Queimou com a luz". Aqui estão o que o servidor devolve, o que cada formulário
// confere antes de mandar e os corpos das chamadas. Só importa tipos: o `npm run check:manutencao-nuvem` carrega este arquivo sozinho e compara
// as formas e os corpos com os do servidor (`backend/src/modules/manutencao-nuvem/`).
//
// Quem decide é sempre o servidor, e as frases já vêm prontas de lá. Quem não vê valores não recebe o campo: por isso eles podem não existir.
import type { EnvioNaTela, MensagemNaTela, SituacaoDoEnvio } from './envio-ao-fornecedor';
import type { AparelhoNaLista, ItemQuePede, LinhaDaFicha, Nomeado, PedidoDoAparelho, SituacaoDoAparelho, Tom, Topo } from './manutencao';

// ───────────────────────────────────────────── o que pede você ─────────────────────────────────

export interface ItemDaNuvem {
  chave: string;
  que: 'queda' | 'caso' | 'dia_marcado' | 'falta_anotar' | 'chegaram' | 'sem_resposta' | 'conta' | 'sem_preco';
  titulo: string;
  loja: string | null;
  texto: string;
  abre: { que: 'queda' | 'caso' | 'orcamento' | 'aparelho'; id: string };
  /** A queda de luz tem prazo de um dia útil: vem antes do que a agenda pede. */
  antes: boolean;
}
export interface PedeNaTela {
  itens: ItemDaNuvem[];
  mais: number;
}
/** O que se abre a partir de "O que pede você", da agenda e da nuvem numa lista só. */
export type LinhaQuePede = Pick<ItemDaNuvem, 'chave' | 'titulo' | 'loja' | 'texto'> & { abre: ItemQuePede['abre'] | ItemDaNuvem['abre'] };
/** A luz primeiro, depois a agenda, depois os orçamentos e a conta. */
export function juntarOQuePede(agenda: readonly ItemQuePede[], nuvem: readonly ItemDaNuvem[]): LinhaQuePede[] {
  return [...nuvem.filter((x) => x.antes), ...agenda, ...nuvem.filter((x) => !x.antes)];
}

// ───────────────────────────────────────────── o que cada aparelho já custou ────────────────────────

export type SituacaoNaNuvem = SituacaoDoAparelho | 'defeito';
export interface AparelhoNaNuvem {
  id: string;
  situacao: SituacaoNaNuvem;
  nomeDaSituacao: string;
  tom: Tom;
  detalhe: string;
  consertos: string;
  casoId: string | null;
}
export interface TelaDosConsertos {
  filtros: { id: SituacaoNaNuvem; nome: string }[];
  aparelhos: AparelhoNaNuvem[];
  conta: { aparelhoId: string; nome: string; loja: string | null; linhas: LinhaDaFicha[]; dica: string } | null;
  outros: number;
  semValores: string | null;
}
export type LinhaDoAparelho = Omit<AparelhoNaLista, 'situacao'> & { situacao: SituacaoNaNuvem; /** Nulo = a nuvem ainda não disse. */ consertos: string | null };
/** A lista da agenda com o que só a nuvem sabe. Enquanto ela não responde, e no aparelho que ela ainda não conhece, vale a linha da agenda. */
export function juntarOsAparelhos(agenda: readonly AparelhoNaLista[], nuvem: Pick<TelaDosConsertos, 'filtros' | 'aparelhos'> | null): LinhaDoAparelho[] {
  if (!nuvem) return agenda.map((a) => ({ ...a, consertos: null }));
  const dela = new Map(nuvem.aparelhos.map((a) => [a.id, a]));
  const ordem = new Map(nuvem.filtros.map((f, i) => [f.id, i]));
  return agenda
    .map((a): LinhaDoAparelho => {
      const n = dela.get(a.id);
      return n ? { ...a, situacao: n.situacao, nomeDaSituacao: n.nomeDaSituacao, tom: n.tom, detalhe: n.detalhe, consertos: n.consertos } : { ...a, consertos: null };
    })
    .sort((a, b) => (ordem.get(a.situacao) ?? 0) - (ordem.get(b.situacao) ?? 0));
}
export type Decisao = 'consertar' | 'trocar';
export interface ConsertoNaTela {
  chave: string;
  anotacaoId: string | null;
  pedidoId: string | null;
  titulo: string;
  quando: string;
  quem: string;
  dia: string;
  peca: string | null;
  /** Só para quem vê valores; nele, nulo = ninguém disse o preço. */
  valor?: string | null;
  valorCentavos?: number | null;
  pode: { anotar: boolean; corrigir: boolean; desfazer: boolean };
}
export interface TelaDoConserto {
  id: string;
  versao: string;
  nome: string;
  lojaId: string;
  hoje: string;
  veValores: boolean;
  situacao: SituacaoNaNuvem;
  topo: Topo | null;
  garantia: { titulo: string; texto: string } | null;
  conta: {
    linhas: LinhaDaFicha[];
    dica: string;
    pct: number | null;
    faltaPreco: boolean;
    velho: string | null;
    pergunta: boolean;
    decisao: { id: string; decisao: Decisao; texto: string } | null;
  } | null;
  semValores: string | null;
  quebrou: ConsertoNaTela[];
  vazio: string;
  pedidos: { id: string; titulo: string; dia: string; quando: string }[];
  novo: { valorCentavos: number; dia: string } | null;
  orcamentoId: string | null;
  casoId: string | null;
  pode: { anotar: boolean; valores: boolean; decidir: boolean; pedirOrcamento: boolean };
}

// ───────────────────────────────────────────── os orçamentos ─────────────────────────────────────

export type SituacaoDaEmpresa = 'escolhida' | 'respondeu' | 'nao_faz' | 'falta_mandar' | 'por_fora' | SituacaoDoEnvio;
export interface EmpresaNaTela {
  id: string;
  nome: string;
  fornecedorId: string | null;
  situacao: SituacaoDaEmpresa;
  selo: string;
  tom: Tom;
  linha: string;
  /** Para quem não vê valores, "Com o presidente". Nulo = ainda não há preço. */
  preco: string | null;
  precoCentavos?: number | null;
  vemEm: string | null;
  inclui: string | null;
  naoFaz: boolean;
  anotado: string | null;
  envio: EnvioNaTela | null;
  /** O que ela escreveu, lido por código, para a pessoa conferir no campo. */
  sugestao?: { precoCentavos: number | null; vemEm: string | null; texto: string } | null;
  pode: { anotar: boolean; escolher: boolean; desfazerEscolha: boolean; mandar: boolean; resolver: boolean };
}
export type DeQue = 'servico' | 'aparelho';
interface Compras {
  ligada: boolean;
  porque: string | null;
}
export interface TelaDoOrcamento {
  id: string;
  versao: number;
  de: { que: DeQue; id: string; nome: string };
  lojaId: string;
  loja: string | null;
  hoje: string;
  oQue: string;
  ate: string | null;
  precisa: string;
  pedido: string;
  aberto: boolean;
  fim: string | null;
  resumo: string;
  empresas: EmpresaNaTela[];
  dica: string;
  /** O pedido escrito, para copiar. Nulo para quem não pede. */
  texto: string | null;
  compras: Compras;
  quantas: EmpresasDeCadaVez;
  cabem: number;
  pode: { pedirMais: boolean; encerrar: boolean; porque: string | null };
}
export interface OrcamentoDoServico {
  orcamento: TelaDoOrcamento | null;
  pode: { pedir: boolean; porque: string | null };
}
export interface EmpresaOferecida {
  fornecedorId: string | null;
  nome: string;
  contato: string | null;
  nota: string;
}
export interface TelaDoOrcamentoNovo {
  de: { que: DeQue; id: string; nome: string };
  lojaId: string;
  loja: string | null;
  hoje: string;
  aberto: { id: string; empresas: number } | null;
  oQue: string;
  ate: string | null;
  quantas: EmpresasDeCadaVez;
  cabem: number;
  empresas: EmpresaOferecida[];
  compras: Compras;
  naoPede: string | null;
  emUso: boolean;
}
export interface EmpresasAchadas {
  /** As do cadastro, que têm sempre o id. */
  empresas: (EmpresaOferecida & { fornecedorId: string })[];
  mais: boolean;
}
export interface PreviaDoOrcamento {
  tipo: 'orcamento';
  orcamentoId: string;
  frase: string;
  acao: 'mandar';
  porque: null;
  mensagens: MensagemNaTela[];
  valorCentavos: null;
  teto: null;
  pin: boolean;
  avisosDoPin: string[];
}

// ───────────────────────────────────────────── queimou com a luz ─────────────────────────────────

export type MomentoDoCaso = 'pedir' | 'vistoria' | 'passou' | 'resposta' | 'sem_resposta' | 'negou' | 'pagar' | 'sem_pagamento' | 'fim';
export type QualTexto = 'pedido' | 'comida' | 'cobrar' | 'ouvidoria';
export type TipoDoPasso =
  | 'pedido' | 'protocolo' | 'vistoria' | 'ninguem_veio' | 'conserto_antes' | 'pediram_papel' | 'entreguei_papel'
  | 'resposta' | 'pago' | 'ouvidoria' | 'aneel' | 'foto' | 'fim';
export interface CasoNaLista {
  id: string;
  aparelhoId: string;
  titulo: string;
  loja: string | null;
  momento: MomentoDoCaso;
  selo: string;
  tom: Tom;
  linha: string;
  queda: string;
}
export interface PerguntaDaQueda {
  id: string;
  versao: number;
  lojaId: string;
  loja: string | null;
  titulo: string;
  texto: string;
  dica: string;
  aparelhos: Nomeado[];
}
export interface TelaDaLuz {
  perguntas: PerguntaDaQueda[];
  casos: CasoNaLista[];
  encerrados: CasoNaLista[];
  /** A pergunta está ligada em alguma das lojas que esta pessoa vê. */
  pergunta: boolean;
  vazio: string;
}
export interface QuedaOferecida {
  /** Nulo = a hora veio do vigia da loja: a pessoa confere e a informa. */
  id: string | null;
  texto: string;
  caiuDia: string;
  caiuHora: string;
  voltouDia: string | null;
  voltouHora: string | null;
}
export interface TelaDoCasoNovo {
  aparelho: { id: string; nome: string; versao: string; emUso: boolean; parado: boolean };
  lojaId: string;
  loja: string | null;
  hoje: string;
  aberto: { id: string; texto: string } | null;
  quedas: QuedaOferecida[];
  semQueda: string;
  guardaComida: boolean;
  instalacao: string | null;
}
export type Faz = { que: 'texto'; qual: QualTexto } | { que: 'passo'; tipo: TipoDoPasso } | { que: 'vieram' } | { que: 'conserto' } | { que: 'comida' };
export interface OQueFazer {
  chave: string;
  titulo: string;
  texto: string;
  botao: { rotulo: string; principal: boolean; faz: Faz } | null;
}
export interface PrazoNaTela {
  chave: 'vistoria' | 'resposta' | 'pagamento' | 'sem_nota';
  titulo: string;
  texto: string;
  selo: string;
  tom: Tom;
}
export interface TextoPronto {
  chave: QualTexto;
  titulo: string;
  texto: string;
  dica: string | null;
}
export interface PerdaOferecida {
  id: string;
  nome: string;
  quanto: string | null;
  quando: string;
  foto: string | null;
  escolhida: boolean;
  valor?: string | null;
}
export interface DadosDoCaso {
  oQueHouve: string;
  guardaComida: boolean;
  instalacao: string | null;
  caiuDia: string;
  caiuHora: string;
  voltouDia: string | null;
  voltouHora: string | null;
  /** A hora da queda veio do servidor da loja: não muda. */
  mudaCaiu: boolean;
}
export interface TelaDoCaso {
  id: string;
  versao: number;
  lojaId: string;
  loja: string | null;
  hoje: string;
  aparelho: Nomeado;
  momento: MomentoDoCaso;
  situacao: string;
  topo: Topo;
  fazer: OQueFazer[];
  prazos: PrazoNaTela[];
  datasDeHoje: string | null;
  norma: { texto: string; fonte: string };
  naoPodem: string[];
  juntei: LinhaDaFicha[];
  fotos: { id: string; nome: string; ref: string; quando: string; tira: boolean }[];
  comida: {
    dias: string;
    linhas: PerdaOferecida[];
    escolhidas: number;
    total?: string;
    semValor?: string | null;
    mais: boolean;
    vazio: string;
    dica: string;
  };
  textos: TextoPronto[];
  quemManda: string;
  conserto: {
    aberto: string | null;
    pedido: Omit<PedidoDoAparelho, 'prioridade'> & { prioridade: 'alta' };
    aviso: { titulo: string; texto: string } | null;
    /** Consertar antes da vistoria fica anotado no caso, no mesmo toque. */
    anota: boolean;
  };
  historia: { id: string; titulo: string; quando: string; texto: string; foto: string | null }[];
  abriu: string;
  dados: DadosDoCaso;
  pode: { anotar: boolean; mudar: boolean; decidir: boolean; valores: boolean; desfazer: { passoId: string; titulo: string } | null };
}

// ───────────────────────────────────────────── os ajustes ────────────────────────────────────────

export type LimiteDaConta = 40 | 50 | 60;
export type QuemManda = 'gerente' | 'presidente';
export type EmpresasDeCadaVez = 1 | 2 | 3;
export type MinutosFora = 2 | 5 | 15;
export interface AjustesDaNuvem {
  versao: string;
  limitePct: LimiteDaConta;
  quemManda: QuemManda;
  quantasEmpresas: EmpresasDeCadaVez;
  perguntaQueda: boolean;
  foraMinutos: MinutosFora;
}
export interface AjustesDaNuvemNaTela {
  loja: Nomeado;
  lojas: Nomeado[];
  ajustes: AjustesDaNuvem;
  mudado: { por: string | null; dia: string; hora: string } | null;
  opcoes: {
    limites: { id: LimiteDaConta; nome: string }[];
    quemManda: readonly { id: QuemManda; nome: string }[];
    empresas: { id: EmpresasDeCadaVez; nome: string }[];
    minutos: { id: MinutosFora; nome: string }[];
  };
  /** Sem o servidor na loja não há quem perceba a queda. */
  temServidor: boolean;
  comprasLigada: boolean;
}

// ───────────────────────────────────────────── o dinheiro e os textos ────────────────────────────

/** O que o campo de moeda devolve ("450.00") em centavos inteiros; em branco = ninguém disse. */
export const centavosDe = (reais: string): number | null => (reais === '' ? null : Math.round(Number(reais) * 100));
export const reaisNoCampo = (centavos: number | null | undefined): string => (centavos === null || centavos === undefined ? '' : (centavos / 100).toFixed(2));
/** O mesmo teto da agenda: um milhão de reais. */
export const CENTAVOS_ATE = 100_000_000;
const CONFIRA_O_VALOR = 'Confira o valor: ele passa de um milhão de reais.';
const passaDoTeto = (reais: string): boolean => (centavosDe(reais) ?? 0) > CENTAVOS_ATE;
const limpo = (t: string): string => t.trim().replace(/[ \t]+/g, ' ');

// ───────────────────────────────────────────── o conserto ──────────────────────────────────────

export interface CamposDoConserto {
  dia: string;
  peca: string;
  /** "Não sei" = em branco. */
  reais: string;
  pedidoId: string;
}
export const faltaNoConserto = (c: CamposDoConserto): string | null => (!c.dia ? 'Diga o dia do conserto.' : passaDoTeto(c.reais) ? CONFIRA_O_VALOR : null);
export const corpoDoConserto = (p: { id: string; versao: string; noLugarDe: string | null }, c: CamposDoConserto) => {
  const valorCentavos = centavosDe(c.reais);
  return {
    id: p.id,
    versao: p.versao,
    dia: c.dia,
    ...(limpo(c.peca) ? { peca: limpo(c.peca) } : {}),
    ...(valorCentavos === null ? {} : { valorCentavos }),
    ...(c.pedidoId ? { pedidoId: c.pedidoId } : {}),
    ...(p.noLugarDe ? { noLugarDe: p.noLugarDe } : {}),
  };
};
export const faltaNoPrecoDeUmNovo = (reais: string): string | null => (!centavosDe(reais) ? 'Escreva quanto custa um igual.' : passaDoTeto(reais) ? CONFIRA_O_VALOR : null);
export const corpoDoPrecoDeUmNovo = (id: string, versao: string, dia: string, reais: string) => ({ id, versao, dia, valorCentavos: centavosDe(reais) ?? 0 });

// ───────────────────────────────────────────── pedir e responder ───────────────────────────────

/** Uma empresa do pedido: a linha nasce com o id dela, e repetir o envio não cria outra. */
export interface EmpresaMarcada {
  id: string;
  fornecedorId: string | null;
  nome: string;
  contato: string | null;
  nota: string;
  marcada: boolean;
}
export interface CamposDoOrcamento {
  oQue: string;
  ate: string;
  empresas: EmpresaMarcada[];
}
export const marcadas = (c: Pick<CamposDoOrcamento, 'empresas'>): EmpresaMarcada[] => c.empresas.filter((e) => e.marcada);
/** O nome da empresa para comparar: sem acento, sem maiúscula e sem espaço sobrando. */
export const chaveDaEmpresa = (nome: string): string => limpo(nome).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function faltaNoOrcamento(c: CamposDoOrcamento, quantas: number): string | null {
  if (limpo(c.oQue).length < 2) return 'Diga o que é para orçar.';
  const n = marcadas(c).length;
  if (!n) return 'Escolha para quem pedir.';
  return n > quantas ? `De cada vez, até ${quantas === 1 ? 'uma empresa' : `${quantas} empresas`}. Desmarque ${n - quantas === 1 ? 'uma' : n - quantas}.` : null;
}
const quemE = (e: Pick<EmpresaMarcada, 'id' | 'fornecedorId' | 'nome'>) => (e.fornecedorId ? { id: e.id, fornecedorId: e.fornecedorId } : { id: e.id, nome: limpo(e.nome) });
const deQue = (de: { que: DeQue; id: string }) => (de.que === 'servico' ? { servicoId: de.id } : { aparelhoId: de.id });
export const corpoDoOrcamento = (id: string, de: { que: DeQue; id: string }, c: CamposDoOrcamento) => ({
  id,
  ...deQue(de),
  oQue: limpo(c.oQue),
  ate: c.ate || null,
  empresas: marcadas(c).map(quemE),
});

export interface CamposDaResposta {
  reais: string;
  vemEm: string;
  inclui: string;
  naoFaz: boolean;
}
/** O que já estava anotado; sem nada, o que ela escreveu, para a pessoa conferir. */
export const daEmpresa = (e: Pick<EmpresaNaTela, 'precoCentavos' | 'vemEm' | 'inclui' | 'naoFaz' | 'sugestao'>): CamposDaResposta => {
  const jaTem = (e.precoCentavos ?? null) !== null || e.naoFaz;
  return {
    reais: reaisNoCampo(jaTem ? e.precoCentavos : e.sugestao?.precoCentavos),
    vemEm: (jaTem ? e.vemEm : e.sugestao?.vemEm) ?? '',
    inclui: e.inclui ?? '',
    naoFaz: e.naoFaz,
  };
};
export function faltaNaResposta(c: CamposDaResposta): string | null {
  if (c.naoFaz) return null;
  if (centavosDe(c.reais) === null) return 'Escreva o preço que ela deu, ou diga que ela não faz.';
  return passaDoTeto(c.reais) ? CONFIRA_O_VALOR : null;
}
export const corpoDaResposta = (versao: number, empresaId: string, c: CamposDaResposta) => ({
  versao,
  empresaId,
  precoCentavos: c.naoFaz ? null : centavosDe(c.reais),
  vemEm: c.naoFaz ? null : c.vemEm || null,
  inclui: c.naoFaz ? null : limpo(c.inclui) || null,
  naoFaz: c.naoFaz,
});
/** O orçamento que a loja já tem entra pronto, ao lado dos outros. */
export const corpoDoQueJaTem = (id: string, de: { que: DeQue; id: string }, c: { oQue: string; ate: string }, e: Pick<EmpresaMarcada, 'id' | 'fornecedorId' | 'nome'>, r: CamposDaResposta) => ({
  id,
  ...deQue(de),
  oQue: limpo(c.oQue),
  ate: c.ate || null,
  empresas: [{ ...quemE(e), precoCentavos: centavosDe(r.reais) ?? 0, ...(r.vemEm ? { vemEm: r.vemEm } : {}), ...(limpo(r.inclui) ? { inclui: limpo(r.inclui) } : {}) }],
});

// ───────────────────────────────────────────── o caso da luz ───────────────────────────────────

export interface CamposDoCaso {
  /** O id de uma das quedas que o servidor da loja mostrou; vazio = a pessoa informa a hora. */
  quedaId: string;
  caiuDia: string;
  caiuHora: string;
  voltouDia: string;
  voltouHora: string;
  oQueHouve: string;
  guardaComida: boolean;
  instalacao: string;
}
export const INSTALACAO_ATE = 40;
export const O_QUE_HOUVE_ATE = 300;
/** A primeira queda da lista vem escolhida: é a mais nova. A que só tem a hora entra nos campos, para conferir. */
export function camposDoCasoNovo(d: Pick<TelaDoCasoNovo, 'quedas' | 'guardaComida' | 'instalacao'>, preferida: string | null): CamposDoCaso {
  const q = d.quedas.find((x) => x.id && x.id === preferida) ?? d.quedas[0];
  return { ...daQueda(q ?? null), oQueHouve: '', guardaComida: d.guardaComida, instalacao: d.instalacao ?? '' };
}
export const daQueda = (q: QuedaOferecida | null): Pick<CamposDoCaso, 'quedaId' | 'caiuDia' | 'caiuHora' | 'voltouDia' | 'voltouHora'> => ({
  quedaId: q?.id ?? '',
  caiuDia: q?.caiuDia ?? '',
  caiuHora: q?.caiuHora ?? '',
  voltouDia: q?.voltouDia ?? '',
  voltouHora: q?.voltouHora ?? '',
});
type Horas = Pick<CamposDoCaso, 'caiuDia' | 'caiuHora' | 'voltouDia' | 'voltouHora'>;
function faltaNasHoras(c: Horas): string | null {
  if (!c.caiuDia || !c.caiuHora) return 'Diga o dia e a hora em que a luz caiu.';
  if (!!c.voltouDia !== !!c.voltouHora) return 'Diga o dia e a hora em que a luz voltou, ou deixe os dois em branco.';
  return c.voltouDia && `${c.voltouDia} ${c.voltouHora}` < `${c.caiuDia} ${c.caiuHora}` ? 'A luz voltou antes de cair? Confira as horas.' : null;
}
export function faltaNoCaso(c: CamposDoCaso): string | null {
  if (!c.quedaId) {
    const horas = faltaNasHoras(c);
    if (horas) return horas;
  }
  return limpo(c.oQueHouve).length < 2 ? 'Diga o que aconteceu com o aparelho.' : null;
}
export const corpoDoCaso = (id: string, aparelhoId: string, c: CamposDoCaso) => ({
  id,
  aparelhoId,
  ...(c.quedaId ? { quedaId: c.quedaId } : { caiuDia: c.caiuDia, caiuHora: c.caiuHora, ...(c.voltouDia ? { voltouDia: c.voltouDia, voltouHora: c.voltouHora } : {}) }),
  oQueHouve: c.oQueHouve.trim(),
  guardaComida: c.guardaComida,
  ...(limpo(c.instalacao) ? { instalacao: limpo(c.instalacao) } : {}),
});

export const dosDados = (d: DadosDoCaso): Omit<CamposDoCaso, 'quedaId'> => ({
  caiuDia: d.caiuDia,
  caiuHora: d.caiuHora,
  voltouDia: d.voltouDia ?? '',
  voltouHora: d.voltouHora ?? '',
  oQueHouve: d.oQueHouve,
  guardaComida: d.guardaComida,
  instalacao: d.instalacao ?? '',
});
export function faltaNosDados(antes: DadosDoCaso, c: Omit<CamposDoCaso, 'quedaId'>): string | null {
  const horas = faltaNasHoras(c);
  if (horas) return horas;
  if (antes.voltouDia && !c.voltouDia) return 'Diga o dia e a hora em que a luz voltou.';
  return limpo(c.oQueHouve).length < 2 ? 'Diga o que aconteceu com o aparelho.' : null;
}
/** Só o que mudou, com a versão que a tela leu; nulo = nada mudou. */
export function corpoDosDados(versao: number, antes: DadosDoCaso, c: Omit<CamposDoCaso, 'quedaId'>) {
  const mudou = {
    ...(c.oQueHouve.trim() !== antes.oQueHouve ? { oQueHouve: c.oQueHouve.trim() } : {}),
    ...(c.guardaComida !== antes.guardaComida ? { guardaComida: c.guardaComida } : {}),
    ...((limpo(c.instalacao) || null) !== antes.instalacao ? { instalacao: limpo(c.instalacao) || null } : {}),
    ...(antes.mudaCaiu && (c.caiuDia !== antes.caiuDia || c.caiuHora !== antes.caiuHora) ? { caiuDia: c.caiuDia, caiuHora: c.caiuHora } : {}),
    ...(c.voltouDia && (c.voltouDia !== antes.voltouDia || c.voltouHora !== antes.voltouHora) ? { voltouDia: c.voltouDia, voltouHora: c.voltouHora } : {}),
  };
  return Object.keys(mudou).length ? { versao, ...mudou } : null;
}

// ───────────────────────────────────────────── os passos do caso ───────────────────────────────

interface Opcao {
  id: string;
  nome: string;
  dica: string;
}
/** O que cada passo pergunta. `dia` nulo = é o de hoje, e a tela não pergunta. */
export interface QuadroDoPasso {
  titulo: string;
  botao: string;
  dia: string | null;
  hora?: string;
  numero?: { rotulo: string; pede: boolean };
  opcoes?: { rotulo: string; lista: readonly Opcao[] };
  nota?: { rotulo: string; pede: boolean };
  /** Só para quem vê valores, e só nestas opções. */
  valorEm?: readonly string[];
  foto?: { rotulo: string; pede: boolean };
  dica?: string;
}
export type PassoComQuadro = Exclude<TipoDoPasso, 'ninguem_veio' | 'conserto_antes'>;
const O_NUMERO = { rotulo: 'O número', pede: false };
export const QUADRO_DO_PASSO: Record<PassoComQuadro, QuadroDoPasso> = {
  pedido: {
    titulo: 'O protocolo',
    botao: 'Guardar',
    dia: 'Dia do pedido',
    hora: 'Hora (opcional)',
    numero: { rotulo: 'O número (se já tiver)', pede: false },
    dica: 'A distribuidora é obrigada a dar o número e os prazos. Sem o número agora, guarde o dia, e anote o número depois.',
  },
  protocolo: { titulo: 'O protocolo', botao: 'Guardar', dia: 'Dia em que deram o número', numero: { rotulo: 'O número', pede: true }, dica: 'A distribuidora é obrigada a dar o número e os prazos.' },
  vistoria: {
    titulo: 'Vieram olhar o aparelho?',
    botao: 'Guardar',
    dia: 'Que dia foi',
    opcoes: {
      rotulo: 'O que aconteceu',
      lista: [
        { id: 'com_papel', nome: 'Vieram e deixaram o papel', dica: 'Mande a foto dele' },
        { id: 'sem_papel', nome: 'Vieram e não deixaram nada', dica: 'Peça a cópia: é obrigação deles' },
        { id: 'ninguem_veio', nome: 'Ninguém veio até agora', dica: 'Pergunto de novo no próximo dia' },
      ],
    },
    foto: { rotulo: 'Foto do papel', pede: false },
  },
  pediram_papel: {
    titulo: 'Que papel eles pediram?',
    botao: 'Guardar',
    dia: 'Quando pediram',
    nota: { rotulo: 'O que eles pediram', pede: true },
    dica: 'Enquanto falta papel nosso, a conta deles para. Passando de 90 dias assim, eles podem dizer não.',
  },
  entreguei_papel: { titulo: 'Já entregou o papel?', botao: 'Guardar', dia: 'Quando entregou', dica: 'A conta deles volta a andar neste dia.' },
  resposta: {
    titulo: 'O que eles responderam?',
    botao: 'Guardar',
    dia: 'Dia da resposta',
    opcoes: {
      rotulo: 'A resposta',
      lista: [
        { id: 'sim', nome: 'Disseram sim', dica: 'Eles vão consertar, trocar ou pagar' },
        { id: 'nao', nome: 'Disseram não', dica: 'A resposta tem de trazer o motivo e o artigo da norma' },
      ],
    },
    nota: { rotulo: 'O que escreveram (opcional)', pede: false },
    foto: { rotulo: 'Foto da resposta', pede: false },
  },
  pago: {
    titulo: 'O que eles fizeram?',
    botao: 'Guardar',
    dia: 'Que dia foi',
    opcoes: {
      rotulo: 'O que eles fizeram',
      lista: [
        { id: 'consertaram', nome: 'Consertaram', dica: 'O aparelho voltou' },
        { id: 'trocaram', nome: 'Trocaram', dica: 'Deram outro igual' },
        { id: 'pagaram', nome: 'Deram o dinheiro', dica: 'Na conta da loja' },
      ],
    },
    valorEm: ['pagaram'],
    dica: 'O caso se encerra com isto. Se não for o fim, dá para desfazer.',
  },
  ouvidoria: { titulo: 'A reclamação na Ouvidoria', botao: 'Guardar', dia: 'Dia da reclamação', numero: O_NUMERO, dica: 'O telefone da Ouvidoria tem de estar na própria resposta deles.' },
  aneel: { titulo: 'A reclamação na ANEEL', botao: 'Guardar', dia: 'Dia da reclamação', numero: O_NUMERO, dica: 'O telefone é o 167.' },
  foto: {
    titulo: 'Guardar uma foto',
    botao: 'Guardar',
    dia: null,
    opcoes: {
      rotulo: 'Do que é a foto',
      lista: [
        { id: 'visor', nome: 'O visor apagado', dica: 'Mostra que ele não liga' },
        { id: 'etiqueta', nome: 'A etiqueta', dica: 'Marca, modelo e número de série' },
        { id: 'comida', nome: 'A comida', dica: 'O que se perdeu' },
        { id: 'papel', nome: 'Um papel', dica: 'O laudo, a nota, a resposta deles' },
        { id: 'outra', nome: 'Outra', dica: 'As peças trocadas, por exemplo' },
      ],
    },
    foto: { rotulo: 'Tirar a foto', pede: true },
  },
  fim: {
    titulo: 'Encerrar o caso?',
    botao: 'Encerrar',
    dia: null,
    opcoes: {
      rotulo: 'Por quê',
      lista: [
        { id: 'resolvido', nome: 'Está resolvido', dica: 'Não falta mais nada' },
        { id: 'desisti', nome: 'A loja desistiu', dica: 'O que foi juntado continua guardado' },
        { id: 'engano', nome: 'Foi aberto por engano', dica: 'O aparelho não queimou com a luz' },
      ],
    },
    dica: 'Dá para desfazer, se for preciso.',
  },
};

export interface CamposDoPasso {
  dia: string;
  hora: string;
  numero: string;
  como: string;
  reais: string;
  nota: string;
  fotoRef: string | null;
}
export const passoEmBranco = (hoje: string): CamposDoPasso => ({ dia: hoje, hora: '', numero: '', como: '', reais: '', nota: '', fotoRef: null });
export function faltaNoPasso(tipo: PassoComQuadro, c: CamposDoPasso): string | null {
  const q = QUADRO_DO_PASSO[tipo];
  if (!c.dia) return 'Diga o dia.';
  if (q.opcoes && !c.como) return 'Escolha uma das opções.';
  if (q.numero?.pede && !limpo(c.numero)) return 'Escreva o número.';
  if (q.nota?.pede && !limpo(c.nota)) return 'Escreva o que eles pediram.';
  if (q.foto?.pede && !c.fotoRef) return 'Mande a foto.';
  return passaDoTeto(c.reais) ? CONFIRA_O_VALOR : null;
}
/** Vai só o que este passo pergunta: o campo de outro passo é recusado pelo servidor, para nada se perder calado. */
export function corpoDoPasso(p: { id: string; versao: number }, tipo: PassoComQuadro, c: CamposDoPasso, veValores: boolean) {
  const base = { id: p.id, versao: p.versao, dia: c.dia };
  if (tipo === 'vistoria' && c.como === 'ninguem_veio') return { ...base, tipo: 'ninguem_veio' as const };
  const q = QUADRO_DO_PASSO[tipo];
  const valorCentavos = veValores && q.valorEm?.includes(c.como) ? centavosDe(c.reais) : null;
  return {
    ...base,
    tipo,
    ...(q.hora && c.hora ? { hora: c.hora } : {}),
    ...(q.numero && limpo(c.numero) ? { numero: limpo(c.numero) } : {}),
    ...(q.opcoes ? { como: c.como } : {}),
    ...(q.nota && c.nota.trim() ? { nota: c.nota.trim() } : {}),
    ...(valorCentavos === null ? {} : { valorCentavos }),
    ...(q.foto && c.fotoRef ? { fotoRef: c.fotoRef } : {}),
  };
}
export const corpoDoConsertoAntes = (id: string, versao: number, dia: string) => ({ id, versao, tipo: 'conserto_antes' as const, dia });

// ───────────────────────────────────────────── os ajustes nos controles ──────────────────────────

export type CampoDaNuvem = Exclude<keyof AjustesDaNuvem, 'versao'>;
export const CAMPOS_DA_NUVEM: readonly CampoDaNuvem[] = ['limitePct', 'quemManda', 'quantasEmpresas', 'perguntaQueda', 'foraMinutos'];
export const nosCamposDaNuvem = (a: AjustesDaNuvem): Record<CampoDaNuvem, string | boolean> => ({
  limitePct: String(a.limitePct),
  quemManda: a.quemManda,
  quantasEmpresas: String(a.quantasEmpresas),
  perguntaQueda: a.perguntaQueda,
  foraMinutos: String(a.foraMinutos),
});
export const dosCamposDaNuvem = (versao: string, v: Readonly<Record<string, unknown>>): AjustesDaNuvem => ({
  versao,
  limitePct: Number(v.limitePct) as LimiteDaConta,
  quemManda: v.quemManda as QuemManda,
  quantasEmpresas: Number(v.quantasEmpresas) as EmpresasDeCadaVez,
  perguntaQueda: v.perguntaQueda === true,
  foraMinutos: Number(v.foraMinutos) as MinutosFora,
});
/** Só os ajustes que mudaram, com a versão que a tela leu; nulo = nada mudou. */
export function corpoDosAjustesDaNuvem(lojaId: string, antes: AjustesDaNuvem, agora: AjustesDaNuvem) {
  const mudou = CAMPOS_DA_NUVEM.filter((k) => antes[k] !== agora[k]);
  return mudou.length ? { versao: antes.versao, lojaId, ...(Object.fromEntries(mudou.map((k) => [k, agora[k]])) as Partial<Omit<AjustesDaNuvem, 'versao'>>) } : null;
}
/** Os campos de um lado só: cada um se salva no lugar dele, e a recusa de um não mexe no outro. */
export const soOsCampos = <V>(v: Readonly<Record<string, V>>, campos: readonly string[]): Record<string, V> => Object.fromEntries(campos.filter((k) => k in v).map((k) => [k, v[k]]));
