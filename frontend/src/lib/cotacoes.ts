// A COTAÇÃO (fase F3 das compras; protótipo `mockups/regem-compras-e-fornecedores.html`, CF-10): o mesmo pedido de preço a até três
// fornecedores, e a comparação pelo total com o frete. O que a porta `/compras-prontas/cotacoes` devolve e as regras puras das telas. O
// que o fornecedor escreve é dado: quem anota o preço e quem escolhe é a pessoa. O `npm run check:compras-prontas` compara com a porta.
import { lerQuantidade, noCampo } from './compras-prontas';
import type { EnvioNaTela } from './envio-ao-fornecedor';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export type ParaCotar = {
  produto: { id: string; nome: string };
  /** Já há uma aberta deste produto: é ela que a pessoa abre. */
  aberta: string | null;
  /** Em `unidade`; nula: ninguém sabe, e a pessoa diz. */
  quantidade: number | null;
  porque: string | null;
  unidade: string;
  /** "kg", "caixa de 12 latas" */
  embalagem: string;
  inteira: boolean;
  acaba: string | null;
  /** Quantos se escolhem (Configurações › Compras, "Cotar com"). */
  ate: number;
  fornecedores: { id: string; nome: string; relacao: string; marcado: boolean }[];
  outros: { id: string; nome: string }[];
};

export type SituacaoDoFornecedor = 'por_mandar' | 'esperando' | 'sem_preco' | 'com_preco';
export type PrecoNaCotacao = {
  /** Como foi anotado: volta ao formulário para corrigir. */
  precoCentavos: number;
  unidade: string;
  fator: number;
  freteCentavos: number | null;
  chegaEm: string | null;
  pagaDias: number | null;
  /** "o kg", "a caixa de 12 latas" */
  medida: string;
  totalCentavos: number;
  frete: string;
  chega: string | null;
  atraso: string | null;
  /** Verdadeiro: chega antes de acabar. Nulo: não se sabe. */
  aTempo: boolean | null;
  paga: string;
  /** "48 kg", quando a embalagem inteira traz mais do que se precisa. */
  vem: string | null;
  maisBarato: boolean;
  quem: string | null;
  quando: string;
};
export type FornecedorNaCotacao = {
  rascunhoId: string;
  numero: number;
  versao: number;
  fornecedor: { id: string; nome: string; telefone: string | null };
  relacao: string;
  novo: boolean;
  situacao: SituacaoDoFornecedor;
  envio: EnvioNaTela | null;
  escreveu: { quando: string; texto: string; quem: string | null; alertas: string[] }[];
  preco: PrecoNaCotacao | null;
};
export type SituacaoDaCotacao = 'aberta' | 'virou_pedido' | 'encerrada' | 'venceu';
export type CotacaoNaTela = {
  id: string;
  versao: number;
  situacao: SituacaoDaCotacao;
  /** Por que não dá mais para mexer nela; nulo com ela aberta. */
  fechada: string | null;
  loja: { id: string; nome: string };
  /** "Muçarela, 40 kg" */
  titulo: string;
  produto: { id: string; nome: string };
  acaba: string | null;
  criada: { quando: string; quem: string | null };
  /** "27/01" */
  vale: string;
  /** Os textos que ainda não foram, e o que se digita para mandar. */
  porMandar: { ids: string[]; frase: string } | null;
  faixa: { tom: 'falta' | 'info'; titulo: string; texto: string } | null;
  olhar: { nome: string; texto: string }[];
  /** Em que medida se anota o preço. A primeira é a da pergunta. */
  medidas: { unidade: string; rotulo: string }[];
  /** Em "outra embalagem", o que se conta dentro dela: "kg". */
  dentro: string;
  fornecedores: FornecedorNaCotacao[];
};
export type CotacaoNaLista = { id: string; titulo: string; loja: { id: string; nome: string }; quando: string; andamento: string };
export type PediuCom = { pedido: { id: string; numero: number }; frase: string; avisos: string[]; cotacao: CotacaoNaTela };

/** O que a IA leu da resposta dele. Nada se grava: vai para os campos, e a pessoa confere. */
export type Leitura = {
  precoCentavos: number | null;
  unidade: string | null;
  /** Ele disse outra embalagem, que o Regem não conhece. */
  outraMedida: string | null;
  freteCentavos: number | null;
  chegaEm: string | null;
  pagaDias: number | null;
  /** As palavras dele em cada campo. */
  disse: { preco: string | null; frete: string | null; entrega: string | null; prazo: string | null };
};
export type RespostaLida = { lida: Leitura; motivo: null } | { lida: null; motivo: string };

// ─── Os corpos ───────────────────────────────────────────────────────────────

export type CotacaoNova = { itemId: string; quantidade: number; unidade: string; fornecedores: string[]; chave: string };
export type PropostaAnotada = {
  /** A do texto deste fornecedor, que a tela mostrou. */
  versao: number;
  precoCentavos: number;
  unidade: string;
  /** Só da outra embalagem: quanto vem dentro dela. */
  traz: number | null;
  freteCentavos: number | null;
  chegaEm: string | null;
  pagaDias: number | null;
  texto?: string;
};

// ─── Abrir uma cotação ───────────────────────────────────────────────────────

/** Quem já vende o produto e está marcado, até o limite: o de sempre na frente. */
export const escolhidosDeInicio = (p: ParaCotar): string[] => p.fornecedores.filter((f) => f.marcado).slice(0, p.ate).map((f) => f.id);

export type ErrosDaNova = { quantidade?: string; fornecedores?: string };
/** O que falta para escrever o texto; sem erro, o que vai à porta. */
export function novaCotacao(p: ParaCotar, quantidade: string, escolhidos: readonly string[], chave: string): { nova: CotacaoNova } | { erros: ErrosDaNova } {
  const q = lerQuantidade(quantidade, p.inteira);
  const erros: ErrosDaNova = {};
  if ('erro' in q) erros.quantidade = quantidade.trim() ? q.erro : 'Escreva quanto você precisa.';
  else if (q.valor <= 0) erros.quantidade = 'Escreva quanto você precisa.';
  if (!escolhidos.length) erros.fornecedores = 'Escolha ao menos um fornecedor.';
  else if (escolhidos.length > p.ate) erros.fornecedores = `Escolha até ${p.ate} fornecedores.`;
  if ('erro' in q || erros.quantidade || erros.fornecedores) return { erros };
  return { nova: { itemId: p.produto.id, quantidade: q.valor, unidade: p.unidade, fornecedores: [...escolhidos], chave } };
}

// ─── Anotar o preço ──────────────────────────────────────────────────────────

/** Na lista das medidas, a opção de escrever outra: o caractere da frente não cabe no nome de uma medida. */
export const OUTRA_EMBALAGEM = '*outra';
/** O dinheiro como o `InputMoeda` guarda: "39.90"; vazio, não disse. */
export type CamposDaProposta = { preco: string; unidade: string; outra: string; traz: string; frete: string; chegaEm: string; pagaDias: string };
export type ErrosDaProposta = Partial<Record<keyof CamposDaProposta, string>>;

const emReaisDoCampo = (centavos: number | null): string => (centavos === null ? '' : (centavos / 100).toFixed(2));
const centavosDoCampo = (valor: string): number | null => (valor === '' ? null : Math.round(Number(valor) * 100));
const conhecida = (c: Pick<CotacaoNaTela, 'medidas'>, unidade: string): boolean => c.medidas.some((m) => m.unidade === unidade);

/** O formulário como ele abre: com o que já foi anotado, para corrigir, ou em branco. */
export function camposDoPreco(c: Pick<CotacaoNaTela, 'medidas'>, p: PrecoNaCotacao | null): CamposDaProposta {
  if (!p) return { preco: '', unidade: c.medidas[0]?.unidade ?? OUTRA_EMBALAGEM, outra: '', traz: '', frete: '', chegaEm: '', pagaDias: '' };
  const sabe = conhecida(c, p.unidade);
  return {
    preco: emReaisDoCampo(p.precoCentavos), unidade: sabe ? p.unidade : OUTRA_EMBALAGEM, outra: sabe ? '' : p.unidade, traz: sabe ? '' : noCampo(p.fator),
    frete: emReaisDoCampo(p.freteCentavos), chegaEm: p.chegaEm ?? '', pagaDias: p.pagaDias === null ? '' : String(p.pagaDias),
  };
}

/** O que ele escreveu, lido pela IA, nos campos: o que ela não achou fica como a pessoa deixou. */
export function comALeitura(campos: CamposDaProposta, l: Leitura): CamposDaProposta {
  return {
    preco: l.precoCentavos === null ? campos.preco : emReaisDoCampo(l.precoCentavos),
    unidade: l.unidade ?? (l.outraMedida ? OUTRA_EMBALAGEM : campos.unidade),
    outra: l.unidade ? '' : (l.outraMedida ?? campos.outra),
    traz: l.unidade ? '' : campos.traz,
    frete: l.freteCentavos === null ? campos.frete : emReaisDoCampo(l.freteCentavos),
    chegaEm: l.chegaEm ?? campos.chegaEm,
    pagaDias: l.pagaDias === null ? campos.pagaDias : String(l.pagaDias),
  };
}

export const PRAZO_MAXIMO = 180;
/** O que falta, campo a campo; sem erro, o que vai à porta. `hoje` no dia da loja. */
export function propostaDosCampos(campos: CamposDaProposta, versao: number, texto: string, hoje: string): { proposta: PropostaAnotada } | { erros: ErrosDaProposta } {
  const erros: ErrosDaProposta = {};
  const outra = campos.unidade === OUTRA_EMBALAGEM;
  const preco = centavosDoCampo(campos.preco);
  if (!preco) erros.preco = 'Escreva o preço que ele disse.';
  if (outra && !campos.outra.trim()) erros.outra = 'Escreva o nome da embalagem.';
  const traz = outra ? lerQuantidade(campos.traz, false) : { valor: 0 };
  if ('erro' in traz) erros.traz = campos.traz.trim() ? traz.erro : 'Escreva quanto vem dentro dela.';
  else if (outra && traz.valor <= 0) erros.traz = 'Escreva quanto vem dentro dela.';
  if (campos.chegaEm && campos.chegaEm < hoje) erros.chegaEm = 'Este dia já passou.';
  const dias = campos.pagaDias.trim();
  if (dias && (!/^\d{1,3}$/.test(dias) || Number(dias) > PRAZO_MAXIMO)) erros.pagaDias = `Escreva os dias, de 0 a ${PRAZO_MAXIMO}.`;
  if (Object.keys(erros).length) return { erros };
  return {
    proposta: {
      versao, precoCentavos: preco as number, unidade: outra ? campos.outra.trim() : campos.unidade, traz: outra ? (traz as { valor: number }).valor : null,
      freteCentavos: centavosDoCampo(campos.frete), chegaEm: campos.chegaEm || null, pagaDias: dias ? Number(dias) : null,
      ...(texto.trim() ? { texto: texto.trim() } : {}),
    },
  };
}

// ─── A comparação ────────────────────────────────────────────────────────────

/** A cotação de agora, que a recusa por versão velha traz junto. */
export function cotacaoDaRecusa(details: unknown): CotacaoNaTela | null {
  const c = (details as { cotacao?: CotacaoNaTela } | null | undefined)?.cotacao;
  return c && typeof c === 'object' && Array.isArray(c.fornecedores) ? c : null;
}
/** Já há uma cotação aberta deste produto: é ela que a tela abre. */
export const abertaDaRecusa = (details: unknown): string | null => {
  const id = (details as { cotacaoId?: unknown } | null | undefined)?.cotacaoId;
  return typeof id === 'string' ? id : null;
};

/** O que dizer no lugar do preço de quem ainda não tem um. */
export function semPrecoAinda(f: Pick<FornecedorNaCotacao, 'situacao' | 'envio'>): string {
  if (f.situacao === 'sem_preco') return 'Respondeu. Falta anotar o preço.';
  if (f.situacao === 'esperando') return 'Ainda não respondeu';
  if (f.envio?.situacao === 'mandando') return 'Mandando';
  if (f.envio?.situacao === 'nao_sei') return 'Não sei se foi';
  return f.envio ? 'A mensagem não foi' : 'Falta mandar';
}
