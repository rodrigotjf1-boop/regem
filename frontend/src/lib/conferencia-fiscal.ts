// A CONFERÊNCIA FISCAL na tela — Financeiro › Notas fiscais (protótipo `mockups/regem-fiscal-do-restaurante.html`, fase FR2).
// Aqui ficam o formato do que o servidor devolve e o pouco que é da tela: a cor de cada situação, o "enviar N", o corpo de cada pedido.
// NENHUMA regra fiscal (V74): o que trava, o que não combina, o código proposto e cada frase vêm prontos do servidor. Onde os dois lados
// precisam dizer igual (o `enviar N`, o formato dos códigos, as situações), o `check:conferencia-fiscal` compara os dois arquivos.
import type { Tom } from '@/components/ui/lista';
import { CCLASSTRIB_ACEITOS } from './ibscbs-classificacao';

// ─── O que o servidor devolve ────────────────────────────────────────────────────────────────────────────────────────────

export const CAMPOS = ['ncm', 'cfop', 'csosn', 'cClassTrib'] as const;
export type Campo = (typeof CAMPOS)[number];
export const ROTULO_DO_CAMPO: Record<Campo, string> = {
  ncm: 'NCM', cfop: 'CFOP', csosn: 'CSOSN', cClassTrib: 'Classificação do IBS e da CBS',
};
/** Os quatro códigos do produto; o em branco é nulo. */
export type Codigos = Record<Campo, string | null>;
export type CodigosNovos = Partial<Record<Campo, string>>;

export const SITUACOES = ['trava', 'combina', 'confirmou', 'contador', 'naplica', 'corrigido'] as const;
export type Situacao = (typeof SITUACOES)[number];
export type SituacaoDoProduto = Situacao | 'certo';
export type FiltroDeSituacao = 'todos' | Situacao;
export type Andamento = 'nenhum' | 'contador' | 'confirmou';

/** O produto como a pessoa o viu: a versão volta em toda ação, e o servidor recusa se ele mudou depois (V141). */
export type Visto = { id: string; versao: string };

export type Mudanca = {
  campo: Campo;
  curto: string;
  de: string | null;
  deTexto: string;
  /** Nulo: alguém precisa escolher o código. */
  para: string | null;
  paraTexto: string;
};

export type ItemDaLista = Visto & {
  codigo: string | null;
  nome: string;
  categoria: string | null;
  situacao: SituacaoDoProduto;
  rotulo: string;
  andamento: Andamento;
  trava: boolean;
  mudancas: Mudanca[];
  motivo: string | null;
  /** Em centavos. Só vem a quem vê valores. */
  vendeuNoMes?: number;
};

export type ItemDoResumo = {
  tipo: 'trava' | 'confirmou' | 'combina' | 'contador';
  total: number;
  titulo: string;
  texto: string;
  botao: string;
  situacao: FiltroDeSituacao;
};

export type OndeFica = { texto: string; rota: string };

export type ContadorDaEmpresa = {
  nome: string | null;
  temWhatsapp: boolean;
  /** Só quando falta: onde ele é cadastrado. */
  onde: OndeFica | null;
  vaiJunto: string;
  esperando: number;
  ultimaLista: { id: string; em: string; dia: string; quantos: number; por: string; contador: string | null; quem: string | null } | null;
};

export type ParaCorrigirJunto = { total: number; travam: number; itens: (Visto & { nome: string; mudancas: Mudanca[] })[] };
export type ParaMandar = { total: number; itens: Visto[]; mensagem: string };

export type Conferencia = {
  conferidoEm: string;
  regrasLidasEm: string;
  produtosAVenda: number;
  foraDeVenda: { total: number; travam: number };
  venda: { inicio: string; fim: string; texto: string } | null;
  podeCorrigir: boolean;
  situacoes: { chave: FiltroDeSituacao; rotulo: string; dica: string; total: number }[];
  campos: { chave: Campo; rotulo: string; curto: string; oQueE: string; total: number }[];
  total: number;
  pagina: number;
  porPagina: number;
  paginas: number;
  itens: ItemDaLista[];
  resumo: { titulo: string; texto: string; itens: ItemDoResumo[] };
  corrigirJunto: ParaCorrigirJunto | null;
  mandarAgora: ParaMandar | null;
  contador: ContadorDaEmpresa | null;
};

export type Fonte = { id: string; nome: string; url: string | null };

export type ChaveDaAcao = 'corrigir' | 'mandar' | 'responder' | 'nao_se_aplica' | 'voltar' | 'pedir';

export type CodigoDoProduto = {
  campo: Campo;
  rotulo: string;
  oQueE: string;
  antes: string | null;
  antesTexto: string;
  depois: string | null;
  depoisTexto: string;
  muda: boolean;
  escolher: boolean;
  /** O que a nota leva com o código em branco. */
  naNota: string | null;
};

/** O que a tela devolve em `de`, o `para` já preenchido e os códigos que alguém precisa escolher. */
export type Correcao = { de: Codigos; para: CodigosNovos; escolher: Campo[] };

export type ProdutoAberto = Visto & {
  codigo: string | null;
  nome: string;
  categoria: string | null;
  aVenda: boolean;
  situacao: SituacaoDoProduto;
  rotulo: string;
  andamento: Andamento;
  trava: boolean;
  topo: { titulo: string; texto: string };
  cabecalhos: { antes: string; depois: string };
  codigos: CodigoDoProduto[];
  porque: { regra: string; campo: Campo; titulo: string; texto: string; norma: string; fontes: Fonte[]; estados: string[] }[];
  normasLidasEm: string;
  normasLidasTexto: string;
  oQueMuda: string[];
  valePara: string | null;
  aconteceu: { em: string; titulo: string; texto: string; mudancas: Mudanca[] }[];
  acoes: { chave: ChaveDaAcao; rotulo: string; dica: string | null }[];
  correcao: Correcao | null;
  /** O que o Regem propõe — é sobre isto que o contador responde. */
  proposta: Mudanca[];
  /** Só a quem vê valores. */
  venda?: { texto: string; centavos: number; frase: string };
  /** A mensagem ao contador só com este produto. */
  mandar?: { mensagem: string } | null;
};

export type SituacaoDoItem = 'pronto' | 'falta' | 'conferir' | 'todo_mes' | 'nao_vale';
export type ItemDaLoja = {
  chave: string;
  titulo: string;
  situacao: SituacaoDoItem;
  rotulo: string;
  detalhe: string;
  trava: boolean;
  /** Onde se resolve. Nulo para quem não abre a Configuração. */
  onde: OndeFica | null;
  /** O filtro da lista que mostra estes produtos. */
  lista: { situacao: FiltroDeSituacao; campo: Campo | null } | null;
};
export type LojaAteMarco = {
  id: string;
  nome: string;
  emiteEm: string;
  emiteRotulo: string;
  regime: { crt: number; rotulo: string; detalhe: string; trava: boolean };
  itens: ItemDaLoja[];
};
export type NotaDeMarco = { marco: { dia: string; faltamDias: number; jaVale: boolean; texto: string }; lojas: LojaAteMarco[] };

export type BebidaDaLista = {
  id: string;
  nome: string;
  categoria: string | null;
  ncm: string | null;
  situacao: 'perde' | 'perguntar' | 'nao_tinha';
  rotulo: string;
  vendaCentavos: number;
  impostoCentavos: number | null;
};
export type BebidaEmJaneiro =
  | { aplica: false; motivo: string }
  | {
      aplica: true;
      titulo: string;
      texto: string;
      fontes: Fonte[];
      periodo: { inicio: string; fim: string; texto: string };
      perdem: { produtos: number; vendaCentavos: number; impostoCentavos: number | null };
      /** As lojas sem a alíquota do mês: a venda delas ficou fora da conta do imposto. */
      semAliquota: string[];
      conta: string;
      itens: BebidaDaLista[];
      nota: { texto: string; fontes: Fonte[] };
      pergunta: string;
      contador: string | null;
      whatsapp: string;
    };

export type NcmAchado = { ncm: string; escrito: string; descricao: string | null; exemplo: string | null; quantos: number };
export type BuscaDoNcm = { itens: NcmAchado[]; temMais: boolean; temDescricoes: boolean; tabela: { versao: string; ate: string | null } | null };

export type RegraDaConferencia = {
  chave: string;
  familia: string;
  titulo: string;
  porque: string;
  muda: string | null;
  norma: string;
  fontes: Fonte[];
};
export type RegrasDaConferencia = { lidasEm: string; regras: RegraDaConferencia[] };

export type Corrigidos = {
  repetido: boolean;
  corrigidos: { id: string; nome: string; mudancas: Mudanca[]; aindaNaoConfere: boolean }[];
  mensagem: string;
};
export type Mandado = { repetido: boolean; lista: { id: string; quantos: number }; mensagem: string; whatsapp: string };

export type EstadoDoTeste = 'nunca' | 'passou' | 'conta_nao_bate' | 'parou' | 'recusada' | 'sem_resposta';
export type LinhaDoTeste = {
  nome: string;
  quantidade: number;
  valorCentavos: number;
  classificacao: { codigo: string; nome: string } | null;
  /** Nulos: a nota ainda não foi feita, ou saiu sem os impostos novos. */
  cbsCentavos: number | null;
  ibsCentavos: number | null;
  /** O imposto da linha é o da regra oficial? Nulo: ainda não foi conferido. */
  igual: boolean | null;
};
/** A nota de teste de UMA loja (FR-8): a última que foi feita ou, antes da primeira, o que iria nela. */
export type NotaDeTeste = {
  loja: { id: string; nome: string };
  /** Por que não dá para fazer agora. Nulo: dá. */
  impede: { texto: string; onde: OndeFica | null } | null;
  ultima: {
    estado: EstadoDoTeste;
    /** Passou, mas o regime, a receita ou a versão da nota mudou depois. */
    vencida: boolean;
    titulo: string;
    texto: string;
    /** O produto que parou a nota. */
    produto: { id: string; nome: string } | null;
    onde: OndeFica | null;
  };
  linhas: LinhaDoTeste[];
  total: Pick<LinhaDoTeste, 'valorCentavos' | 'cbsCentavos' | 'ibsCentavos' | 'igual'> | null;
  aliquota: { rotulo: string; valor: string; detalhe: string | null }[];
  /** O que a pessoa precisa saber antes de fazer. */
  antes: string[];
  fontes: Fonte[];
};

export const CREDITOS = ['nenhuma', 'metade', 'todas'] as const;
export type CreditoDasCompras = (typeof CREDITOS)[number];
export type LinhaDaConta = { rotulo: string; detalhe: string | null; centavos: number };
export type ContaPronta = {
  situacao: 'pronta';
  /** De quem é a conta: "Loja Centro", "As duas lojas". */
  quem: string;
  janela: { titulo: string; texto: string; fontes: Fonte[] } | null;
  dentro: { linhas: LinhaDaConta[]; totalCentavos: number };
  /** As três contas já vêm prontas: a tela só mostra a do crédito escolhido. */
  fora: Record<CreditoDasCompras, { linhas: LinhaDaConta[]; totalCentavos: number; titulo: string; texto: string }>;
  periodo: string;
  numeros: { chave: string; titulo: string; centavos: number | null; deOnde: string; porFora: string }[];
  naoSabe: string[];
  fontes: Fonte[];
  contador: Pick<ContadorDaEmpresa, 'nome' | 'temWhatsapp' | 'onde' | 'vaiJunto'>;
  mensagem: string;
  whatsapp: string;
};
/** Por dentro × por fora do Simples (FR-7): o Regem faz a conta e nunca diz qual lado escolher. */
export type DentroOuFora =
  | ContaPronta
  | {
      situacao: 'falta_receita' | 'escolher_loja' | 'sem_venda' | 'nao_se_aplica';
      titulo: string;
      texto: string;
      onde: OndeFica | null;
      janela: ContaPronta['janela'];
    };

// ─── As abas e o endereço ────────────────────────────────────────────────────────────────────────────────────────────────

export const ABAS = ['notas', 'conferencia', 'conta', 'ajustes'] as const;
export type Aba = (typeof ABAS)[number];
export const ROTULO_DA_ABA: Record<Aba, string> = {
  notas: 'Notas', conferencia: 'Conferência', conta: 'Por dentro × por fora', ajustes: 'Ajustes',
};
/** FR-12 e FR-7: o gerente vê a lista e o que falta na loja dele; a conta e os ajustes são do presidente. */
export const abasDe = (presidente: boolean): Aba[] => ABAS.filter((a) => presidente || a === 'notas' || a === 'conferencia');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `?aba=conferencia&produto=<id>`: um atalho de outra tela abre a parte certa, e o produto dela. */
export function lerEndereco(consulta: string): { aba: Aba; produto: string | null } {
  const q = new URLSearchParams(consulta);
  const aba = ABAS.find((a) => a === q.get('aba')) ?? 'notas';
  const produto = q.get('produto');
  return { aba, produto: aba === 'conferencia' && produto && UUID.test(produto) ? produto : null };
}

export const enderecoDaAba = (aba: Aba, produto?: string | null): string =>
  aba === 'notas' ? '/notas' : `/notas?aba=${aba}${produto ? `&produto=${encodeURIComponent(produto)}` : ''}`;

// ─── As cores ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const TOM_DA_SITUACAO: Record<SituacaoDoProduto, Tom> = {
  trava: 'critico', combina: 'aviso', confirmou: 'info', contador: 'neutro', naplica: 'neutro', corrigido: 'ok', certo: 'ok',
};

export function tomDoItem(i: Pick<ItemDaLoja, 'situacao' | 'trava'>): Tom {
  if (i.situacao === 'pronto') return 'ok';
  if (i.situacao === 'todo_mes') return 'info';
  if (i.situacao === 'nao_vale') return 'neutro';
  return i.situacao === 'falta' && i.trava ? 'critico' : 'aviso';
}

export const TOM_DA_BEBIDA: Record<BebidaDaLista['situacao'], Tom> = { perde: 'aviso', perguntar: 'info', nao_tinha: 'neutro' };

export function tomDoTeste(u: Pick<NotaDeTeste['ultima'], 'estado' | 'vencida'>): 'critico' | 'aviso' | 'info' | 'ok' {
  if (u.estado === 'nunca' || u.vencida) return 'aviso';
  if (u.estado === 'passou') return 'ok';
  return u.estado === 'sem_resposta' ? 'info' : 'critico';
}

// ─── A lista ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Filtros = { situacao: FiltroDeSituacao; campo: Campo | ''; busca: string };
export const SEM_FILTROS: Filtros = { situacao: 'todos', campo: '', busca: '' };
export const TETO_DA_BUSCA = 80;

export const filtrou = (f: Filtros): boolean => f.situacao !== 'todos' || !!f.campo || !!f.busca.trim();

export function consultaDaLista(f: Filtros, pagina: number): string {
  const q = new URLSearchParams();
  if (f.situacao !== 'todos') q.set('situacao', f.situacao);
  if (f.campo) q.set('campo', f.campo);
  const busca = f.busca.trim().slice(0, TETO_DA_BUSCA);
  if (busca) q.set('busca', busca);
  if (pagina > 1) q.set('pagina', String(pagina));
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** As situações que têm produto, mais a escolhida: a vazia só apareceria para dizer zero. */
export const situacoesNaTela = (l: Conferencia['situacoes'], escolhida: FiltroDeSituacao) =>
  l.filter((s) => s.chave !== 'todos' && (s.total > 0 || s.chave === escolhida));

export const totalDe = (l: Conferencia['situacoes'], chave: FiltroDeSituacao): number => l.find((s) => s.chave === chave)?.total ?? 0;

/** Nada a conferir e nada na lista (nem corrigido, nem "não se aplica"): a tela diz que está tudo certo. */
export const nadaAConferir = (c: Pick<Conferencia, 'resumo' | 'situacoes'>): boolean =>
  !c.resumo.itens.length && !totalDe(c.situacoes, 'todos');

/** Os ativos que não estão à venda em canal nenhum: fora da lista, mas ditos. Nula quando não há nenhum. */
export function fraseForaDeVenda({ total, travam }: Conferencia['foraDeVenda']): string | null {
  if (!total) return null;
  if (total === 1)
    return `1 produto ativo não está à venda em canal nenhum e fica fora da lista.${travam ? ' Se ele voltar, a nota com ele é recusada.' : ''}`;
  const comTrava = travam === 1 ? ' 1 deles faria a nota ser recusada, se voltasse.' : ` ${travam} deles fariam a nota ser recusada, se voltassem.`;
  return `${total} produtos ativos não estão à venda em canal nenhum e ficam fora da lista.${travam ? comTrava : ''}`;
}

// ─── A correção ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O código como ele vai ao servidor: o NCM sem os pontos. */
export const limparCodigo = (campo: Campo, texto: string): string =>
  campo === 'ncm' ? texto.replace(/[.\s]/g, '') : texto.trim();

const VALE: Record<Campo, (v: string) => boolean> = {
  ncm: (v) => /^\d{8}$/.test(v),
  cfop: (v) => /^5\d{3}$/.test(v),
  csosn: (v) => /^\d{3}$/.test(v),
  cClassTrib: (v) => (CCLASSTRIB_ACEITOS as readonly string[]).includes(v),
};
export const codigoValido = (campo: Campo, texto: string): boolean => VALE[campo](limparCodigo(campo, texto));

/** Como cada código se escreve: a ajuda do campo e o erro dele. */
export const COMO_SE_ESCREVE: Record<Campo, string> = {
  ncm: '8 números', cfop: '4 números, começando com 5', csosn: '3 números', cClassTrib: CCLASSTRIB_ACEITOS.join(' ou '),
};

/** 21069090 → 2106.90.90, para o código que a pessoa digitou (os do servidor já vêm escritos). */
export const ncmComPontos = (ncm: string): string => ncm.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3');

/**
 * As opções da busca do NCM: os achados, com o escolhido no alto quando a busca já mostra outros. Sem tabela oficial em vigor o servidor
 * não tem com o que conferir e aceita qualquer código inteiro — só aí a tela oferece o que a pessoa digitou.
 */
export function opcoesDoNcm(b: BuscaDoNcm, busca: string, escolhido: NcmAchado | null): NcmAchado[] {
  const opcoes = [...b.itens];
  const tem = (ncm: string) => opcoes.some((o) => o.ncm === ncm);
  const digitado = limparCodigo('ncm', busca);
  if (!b.tabela && codigoValido('ncm', digitado) && !tem(digitado))
    opcoes.unshift({ ncm: digitado, escrito: ncmComPontos(digitado), descricao: null, exemplo: null, quantos: 0 });
  if (escolhido && !tem(escolhido.ncm)) opcoes.unshift(escolhido);
  return opcoes;
}

/** "Já usado em 5 produtos, como Combo kids": o que ajuda a reconhecer o código. Nulo quando a casa ainda não o usa. */
export function quemUsaONcm(n: Pick<NcmAchado, 'exemplo' | 'quantos'>): string | null {
  if (!n.exemplo || n.quantos < 1) return null;
  return n.quantos === 1 ? `Já usado em ${n.exemplo}` : `Já usado em ${n.quantos} produtos, como ${n.exemplo}`;
}

/** O corpo da correção de um produto. Nulo enquanto falta escolher um código, ou o escolhido não está inteiro. */
export function corpoDaCorrecao(c: Correcao, escolhidos: CodigosNovos): { de: Codigos; para: CodigosNovos } | null {
  const para: CodigosNovos = { ...c.para };
  for (const campo of c.escolher) {
    const codigo = escolhidos[campo] ?? '';
    if (!codigoValido(campo, codigo)) return null;
    para[campo] = limparCodigo(campo, codigo);
  }
  return Object.keys(para).length ? { de: c.de, para } : null;
}

// O "enviar N" (FR-4) — a mesma regra do servidor: a palavra, o número e nada mais.
export const fraseDeEnviar = (n: number): string => `enviar ${n}`;
export function numeroDigitado(texto: string): number | null {
  const m = /^\s*enviar\s+(\d{1,4})\s*$/i.exec(texto);
  return m ? Number(m[1]) : null;
}
export const digitouOsN = (texto: string, n: number): boolean => n > 0 && numeroDigitado(texto) === n;

/** O corrigido que ainda tem código para conferir continua na lista: a tela diz isso, para o "corrigido" não parecer que acabou. */
export function seguemNaLista(r: Pick<Corrigidos, 'corrigidos'>): string | null {
  const seguem = r.corrigidos.filter((c) => c.aindaNaoConfere);
  if (!seguem.length) return null;
  if (seguem.length === 1) return `${seguem[0].nome} continua na lista: ainda tem código para conferir.`;
  return `${seguem.length} produtos continuam na lista: ainda têm código para conferir.`;
}

/**
 * As recusas que querem dizer "mudou depois que você abriu" (V141): o que a pessoa conferiu no diálogo já não é aquilo. A tela mostra a
 * frase do servidor, fecha o diálogo e lê tudo de novo.
 */
const MUDOU_POR_BAIXO: ReadonlySet<string> = new Set([
  'PRODUTO_MUDOU', 'PRODUTO_NAO_ENCONTRADO', 'LISTA_MUDOU', 'NUMERO_DIFERENTE', 'SEM_CONFIRMADOS', 'NAO_FOI_AO_CONTADOR',
  'NADA_A_PERGUNTAR', 'NADA_A_CONFERIR', 'NADA_A_CORRIGIR', 'NAO_SE_APLICA', 'JA_NA_LISTA',
]);
export const mudouPorBaixo = (code: string | undefined): boolean => !!code && MUDOU_POR_BAIXO.has(code);

// ─── O que o contador respondeu ──────────────────────────────────────────────────────────────────────────────────────────

export type Resposta = 'certo' | 'outro' | 'fica';
/** Vazio: ainda não respondeu este. */
export type Marcada = { resposta: Resposta | ''; codigos: CodigosNovos; observacao: string };
export type Perguntado = Visto & { nome: string; trava: boolean; proposta: Mudanca[] };

/**
 * As respostas que valem para o produto. Sem proposta para um código, "está certo" não diz qual é ele; e o que faz a nota ser recusada
 * não pode ficar como está.
 */
export function respostasPossiveis(p: Pick<Perguntado, 'trava' | 'proposta'>): { valor: Resposta; rotulo: string }[] {
  const semCodigo = p.proposta.some((m) => !m.para);
  return [
    ...(semCodigo ? [] : [{ valor: 'certo' as const, rotulo: 'Está certo corrigir' }]),
    { valor: 'outro' as const, rotulo: semCodigo ? 'Ele disse o código' : 'O código é outro' },
    ...(p.trava ? [] : [{ valor: 'fica' as const, rotulo: 'Fica como está' }]),
  ];
}

/** Só os códigos preenchidos, já limpos. */
export function codigosDados(codigos: CodigosNovos): CodigosNovos {
  const dados: CodigosNovos = {};
  for (const campo of CAMPOS) {
    const v = limparCodigo(campo, codigos[campo] ?? '');
    if (v) dados[campo] = v;
  }
  return dados;
}

/** O que falta para guardar a resposta de um produto; nulo quando está pronta, ou quando ele ainda não respondeu este. */
export function faltaNaResposta(m: Marcada): string | null {
  if (m.resposta !== 'outro') return null;
  const dados = codigosDados(m.codigos);
  const campos = CAMPOS.filter((c) => dados[c] !== undefined);
  if (!campos.length) return 'Escreva o código que ele deu.';
  return campos.every((c) => codigoValido(c, dados[c]!)) ? null : 'Um dos códigos não está inteiro.';
}

/** O corpo com os que ele respondeu. Nulo: nenhum marcado, ou falta algo em um deles. */
export function corpoDasRespostas(perguntados: Perguntado[], marcadas: ReadonlyMap<string, Marcada>) {
  const respostas = perguntados.flatMap((p) => {
    const m = marcadas.get(p.id);
    if (!m?.resposta) return [];
    const observacao = m.observacao.trim();
    return [{
      id: p.id, versao: p.versao, resposta: m.resposta,
      ...(m.resposta === 'outro' ? { codigos: codigosDados(m.codigos) } : {}),
      ...(observacao ? { observacao } : {}),
    }];
  });
  const falta = perguntados.some((p) => faltaNaResposta(marcadas.get(p.id) ?? { resposta: '', codigos: {}, observacao: '' }));
  return respostas.length && !falta ? respostas : null;
}

// ─── Os ajustes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ValoresDosAjustes = {
  avisarTrava: boolean;
  avisarNaoCombina: boolean;
  /** Em dias úteis. Nulo: não lembrar. */
  lembrarContadorDias: 3 | 5 | null;
  lembrarMarco: 'semana' | 'mes' | 'nao';
  contaDentroFora: boolean;
};
export type AjustesLidos = {
  valores: ValoresDosAjustes;
  contador: { nome: string | null; onde: OndeFica };
  marco: { texto: string; jaVale: boolean };
};

/** A hora em que o servidor confere os produtos sem ninguém pedir. */
export const HORA_DA_CONFERENCIA = '06:10';

/** Os valores como a tela os edita: o que é de escolher vai em texto. */
export const ajustesNaTela = (v: ValoresDosAjustes): Record<string, string | boolean> => ({
  ...v,
  lembrarContadorDias: v.lembrarContadorDias == null ? 'nao' : String(v.lembrarContadorDias),
});

/** Só o que mudou (V16): o que a pessoa não tocou não vai, e fica como estiver no servidor. */
export function corpoDosAjustes(valores: Readonly<Record<string, unknown>>, mudaram: readonly string[]): Partial<ValoresDosAjustes> {
  const corpo: Record<string, unknown> = Object.fromEntries(mudaram.map((chave) => [chave, valores[chave]]));
  if ('lembrarContadorDias' in corpo) corpo.lembrarContadorDias = corpo.lembrarContadorDias === 'nao' ? null : Number(corpo.lembrarContadorDias);
  return corpo;
}

// ─── No cadastro do produto ──────────────────────────────────────────────────────────────────────────────────────────────

/** A frase do cadastro: só o que não confere, e o que falta para ele conferir. Nula: nada a dizer. */
export function fraseDoCadastro(p: Pick<ProdutoAberto, 'aVenda' | 'situacao' | 'trava' | 'topo' | 'porque'>): { titulo: string; texto: string } | null {
  if (!p.aVenda || (!p.trava && p.situacao !== 'combina' && p.situacao !== 'contador' && p.situacao !== 'confirmou')) return null;
  return { titulo: p.trava ? p.topo.titulo : 'Um código fiscal não combina com este produto', texto: p.porque.map((r) => r.titulo).join('. ') };
}
