// AS REGRAS DA TELA Estoque › Notas de compra (fase N2 das notas de compra pela SEFAZ; protótipo
// `mockups/regem-notas-de-compra-sefaz.html`, abas "Notas de compra" e "Ligar e autorizar", NS-1 a NS-13). Funções puras, sem
// React e sem a API: a tela as chama e o `scripts/check-notas-compra.mjs` as confere. Os formatos são os que o servidor devolve
// (`backend/src/modules/notas-compra/notas-compra.service.ts`); as situações e os períodos são os da porta
// (`backend/src/modules/notas-compra/dto/notas-compra.dto.ts`) — o check compara as duas listas (V74).
//
// O que decide (o casamento, as contagens, quem está pronta para a confirmação em lote, o prazo de cada nota) é do SERVIDOR: aqui
// só se escolhe o selo, a frase e o botão pelo que ele mandou.

// ── As situações e os períodos da lista (os mesmos da porta) ──────────────────────────────────────────────────────────────────

export const SITUACOES_DA_LISTA = ['todas', 'casou', 'diferenca', 'sem_pedido', 'desconhecido', 'prazo_chegando', 'respondidas'] as const;
export type SituacaoDaLista = (typeof SITUACOES_DA_LISTA)[number];

/** As situações que filtram, na ordem do protótipo (a "Notas de serviço" é da fase N4). */
export const OPCOES_DAS_SITUACOES: { id: Exclude<SituacaoDaLista, 'todas'>; rotulo: string; tom?: 'aviso' | 'critico' }[] = [
  { id: 'casou', rotulo: 'Casou com o pedido' },
  { id: 'diferenca', rotulo: 'Com diferença', tom: 'aviso' },
  { id: 'sem_pedido', rotulo: 'Sem pedido' },
  { id: 'desconhecido', rotulo: 'Fornecedor desconhecido', tom: 'critico' },
  { id: 'prazo_chegando', rotulo: 'Prazo chegando', tom: 'aviso' },
  { id: 'respondidas', rotulo: 'Respondidas' },
];

/** O período da lista: o servidor resolve as datas no dia da LOJA (V46) — a tela só manda o atalho. */
export const PERIODOS_DA_LISTA = [
  { v: '90', rotulo: 'Últimos 90 dias' },
  { v: '30', rotulo: 'Últimos 30 dias' },
  { v: 'mes', rotulo: 'Este mês' },
] as const;
export type PeriodoDaLista = (typeof PERIODOS_DA_LISTA)[number]['v'];

/** As respostas que a tela manda (a Ciência desta nota e as três respostas finais), as da porta. */
export const RESPOSTAS_DA_TELA = ['ciencia', 'confirmacao', 'desconhecimento', 'nao_realizada'] as const;
export type RespostaDaTela = (typeof RESPOSTAS_DA_TELA)[number];

// ── Os formatos do servidor ───────────────────────────────────────────────────────────────────────────────────────────────────

export type SituacaoDoCasamento = 'casou' | 'diferenca' | 'sem_pedido' | 'desconhecido';
export type SituacaoDoItem =
  | 'bate'
  | 'a_mais'
  | 'a_mais_que_o_pedido'
  | 'ja_cobrado'
  | 'a_menos'
  | 'preco'
  | 'ainda_nao_chegou'
  | 'voltou_inteiro'
  | 'sem_pedido_nem_entrega'
  | 'duvida'
  | 'fora_do_estoque';

export type CasamentoDaLista = { situacao: SituacaoDoCasamento; pedido: string | null; recebido: boolean; pelo: 'referencia' | 'itens' | 'valor' | null; pronta: boolean };

export type NotaDaLista = {
  id: string;
  unidadeId: string;
  loja: string;
  chave: string;
  numero: string | null;
  versao: string | null;
  emitente: { documento: string | null; nome: string | null; ie?: string | null };
  /** Nulo para quem não tem "Ver valores em R$". */
  valor: number | null;
  emitidaEm: string | null;
  autorizadaEm: string | null;
  /** O prazo da lei (90 dias da autorização), AAAA-MM-DD. */
  prazo: string | null;
  /** O último dia seguro (5 dias antes do prazo), AAAA-MM-DD. */
  ultimoDiaSeguro: string | null;
  passouDoDiaSeguro: boolean;
  prazoChegando: boolean;
  /** Ainda pede resposta (não respondida, autorizada e da loja). */
  aberta: boolean;
  forma: string;
  soResumo: boolean;
  cienciaEm: string | null;
  resposta: { tipo: string; nome: string; em: string | null } | null;
  situacaoSefaz: 'autorizada' | 'cancelada' | 'denegada';
  conferencia: string | null;
  somosDestinatario: boolean;
  emAndamento: boolean;
  casamento: CasamentoDaLista | null;
};

export type NotaDoLote = { id: string; versao: string; fornecedor: string | null; numero: string | null; loja: string; valor: number | null };
export type LoteDeNotas = { prontas: NotaDoLote[]; fora: (NotaDoLote & { motivo: string })[]; alemDoLote: number };

export type ListaDeNotas = {
  total: number;
  pagina: number;
  porPagina: number;
  contagens: Record<SituacaoDaLista, number>;
  itens: NotaDaLista[];
  /** Só para o presidente: as notas prontas para a confirmação em lote (NS-4). */
  lote: LoteDeNotas | null;
};

export type ItemCasado = {
  numero: number;
  descricao: string;
  unidadeNaNota: string | null;
  quantidadeNaNota: number | null;
  linhaId: string | null;
  produtoId: string | null;
  produto: string | null;
  unidade: string | null;
  fator: number | null;
  naNota: number | null;
  noPedido: number | null;
  chegou: number | null;
  /** O que outras notas confirmadas já cobraram da mesma linha do pedido (os números delas, sem os zeros da frente). */
  jaCobrado: { quantidade: number; notas: string[] } | null;
  precoNaNota: number | null;
  precoNoPedido: number | null;
  situacao: SituacaoDoItem;
  duvida: string | null;
};

export type ConferirOQueChegou = { listaId: string; notaRef: string | null; itens: { compraItemId: string; quantidade: number; custoUnitario: number | null }[] };

/** O que a loja anotou na nota, pela gaveta ou pelo Mister: fica no Regem, nada vai à SEFAZ. */
export type AnotacaoDaNota = { resposta: 'chegou' | 'faltou' | 'conheco'; porNome: string | null; em: string };

export type NotaDetalhe = NotaDaLista & {
  /** Nulo = a loja não anotou nada nesta nota. */
  anotacao: AnotacaoDaNota | null;
  protocolo: string | null;
  conferenciaMotivo: string | null;
  cienciaRecusada: { em: string; motivo: string | null } | null;
  ciencia: { cabe: boolean; cabeAte: string | null };
  respondidaPorNome: string | null;
  recado: string | null;
  itens: { numero: number; descricao: string | null; unidade: string | null; quantidade: number | null; valorUnitario: number | null; valorTotal: number | null }[];
  casamento:
    | (CasamentoDaLista & {
        pedido: { id: string; nome: string; criadoEm: string; recebido: boolean; recebidoEm: string | null } | null;
        itens: ItemCasado[];
        diferenca: string | null;
        diferencas: number;
        /** A nota cobra mais do que o recebimento conferiu: é quando a loja diz se chegou. */
        cobraAMais: boolean;
        conferirOQueChegou: ConferirOQueChegou | null;
      })
    | null;
  fornecedor: { cadastrado: boolean; nome: string | null; desde: string | null; comprasEm90Dias: number | null; notasConfirmadas: number };
  respostas: {
    tipo: string;
    nome: string;
    origem: string;
    situacao: string;
    pedidaPorNome: string | null;
    cStat: string | null;
    motivo: string | null;
    justificativa: string | null;
    protocolo: string | null;
    registradaEm: string | null;
    criadoEm: string;
  }[];
  eventos: { tipoEvento: string; seq: number; descricao: string | null; quando: string | null; protocolo: string | null }[];
};

export type LojaDasNotas = {
  unidadeId: string;
  loja: string;
  cnpj: string | null;
  certificado: { validoAte: string | null; vencido: boolean; daMesmaEmpresa: boolean } | null;
  ligada: boolean;
  ligadaPorNome: string | null;
  ligadaEm: string | null;
  ultimaBuscaEm: string | null;
  proximaBuscaEm: string | null;
  bloqueadaAte: string | null;
  desfecho: string | null;
  frase: string | null;
  consultasPelaChaveRestam: number;
};

export type CienciaDaEmpresa = { ligada: boolean; autorizadaPorNome: string | null; autorizadaEm: string | null; desligadaPorNome: string | null; desligadaEm: string | null };

/** `disponivel`: a busca na SEFAZ existe nesta conta (o servidor decide: a nuvem com a variável ligada). Sem ela, a tela é só o aviso. */
export type SituacaoDasNotas = { disponivel: boolean; ciencia: CienciaDaEmpresa; lojas: LojaDasNotas[] };

/** O estado vazio de quem abre as notas de compra pelo endereço numa conta sem a busca (a aba nem aparece). */
export const NOTAS_INDISPONIVEIS = {
  titulo: 'A busca das notas de compra ainda não está ligada nesta conta',
  texto: 'Quando ela for ligada, as notas emitidas contra o CNPJ de cada loja aparecem aqui, com o prazo de cada uma.',
} as const;

export type ResultadoDaResposta = { situacao: 'registrada' | 'rejeitada' | 'incerta' | 'nao_enviada'; resposta: string; nome: string; cStat: string | null; motivo: string | null; protocolo: string | null; frase: string };

export type ResultadoDoLote = {
  id: string;
  situacao: 'registrada' | 'rejeitada' | 'incerta' | 'nao_enviada' | 'nao_tentada' | 'ja_confirmada' | 'mudou' | 'fora' | 'nao_encontrada';
  frase: string;
  cStat: string | null;
};

// ── Datas e horas (no fuso da operação, como o servidor) ─────────────────────────────────────────────────────────────────────

const FUSO = 'America/Sao_Paulo';
const DIA = /^\d{4}-\d{2}-\d{2}$/;

/** O dia de um instante na loja (AAAA-MM-DD); um AAAA-MM-DD volta como está. */
export function diaNaLoja(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (DIA.test(iso)) return iso;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-CA', { timeZone: FUSO }) : null;
}

/** A hora de um instante na loja ("14:05"). */
export function horaNaLoja(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? new Date(t).toLocaleTimeString('en-GB', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '';
}

/** "2026-12-22" → "22/12/2026" (o instante vira o dia da loja). */
export function dataCompleta(iso: string | null | undefined): string {
  const d = diaNaLoja(iso);
  return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—';
}

/** Dias de `de` até `ate` (AAAA-MM-DD); negativo = `ate` é antes. */
export function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);
}

/** "hoje", "em 3 dias", "há 2 dias" — o último dia seguro contra o hoje da loja. */
export function quantoFalta(dia: string, hoje: string): string {
  const n = diasEntre(hoje, dia);
  if (n === 0) return 'hoje';
  if (n > 0) return `em ${n} ${n === 1 ? 'dia' : 'dias'}`;
  return `há ${-n} ${n === -1 ? 'dia' : 'dias'}`;
}

/** "hoje às 14:05", "ontem às 09:00", "amanhã às 06:00", "em 18/12 às 10:02" — no fuso da loja. */
export function quando(iso: string | null | undefined, agora: Date): string {
  const dia = diaNaLoja(iso);
  if (!dia) return '';
  const hoje = agora.toLocaleDateString('en-CA', { timeZone: FUSO });
  const n = diasEntre(hoje, dia);
  const hora = horaNaLoja(iso);
  if (n === 0) return `hoje às ${hora}`;
  if (n === -1) return `ontem às ${hora}`;
  if (n === 1) return `amanhã às ${hora}`;
  return `em ${dia.slice(8, 10)}/${dia.slice(5, 7)} às ${hora}`;
}

/** "das 14:05" (hoje), "de ontem às 14:05", "de 18/12 às 14:05" — a busca que deu errado. */
export function horarioDaBusca(iso: string, agora: Date): string {
  const dia = diaNaLoja(iso);
  if (!dia) return '';
  const n = diasEntre(agora.toLocaleDateString('en-CA', { timeZone: FUSO }), dia);
  const hora = horaNaLoja(iso);
  return n === 0 ? `das ${hora}` : n === -1 ? `de ontem às ${hora}` : `de ${dia.slice(8, 10)}/${dia.slice(5, 7)} às ${hora}`;
}

// ── Como a nota aparece ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type Tom = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';
export type SeloDaNota = { tom: Tom; texto: string };

/** "48213" → "48.213" (o número da nota como no DANFE). */
export function numeroComPontos(numero: string | null | undefined): string {
  const n = String(numero ?? '').replace(/^0+(?=\d)/, '');
  return /^\d+$/.test(n) ? n.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : n;
}

/** "Nota 48.213" (sem o número, "Nota"). */
export const rotuloDaNota = (n: { numero: string | null }) => (n.numero ? `Nota ${numeroComPontos(n.numero)}` : 'Nota');

/** O CNPJ (também o de letras) ou o CPF com a pontuação; outra coisa volta como veio. */
export function documentoFormatado(doc: string | null | undefined): string {
  const d = String(doc ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11 && /^\d+$/.test(d)) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return String(doc ?? '');
}

/** O nome do fornecedor como a nota traz; sem o nome, o documento. */
export const nomeDoFornecedor = (n: { emitente: { nome: string | null; documento: string | null } }) =>
  n.emitente.nome?.trim() || (n.emitente.documento ? documentoFormatado(n.emitente.documento) : 'Fornecedor sem nome');

const SELO_DO_CASAMENTO: Record<SituacaoDoCasamento, SeloDaNota> = {
  casou: { tom: 'ok', texto: 'Casou com o pedido' },
  diferenca: { tom: 'aviso', texto: 'Com diferença' },
  sem_pedido: { tom: 'info', texto: 'Sem pedido' },
  desconhecido: { tom: 'critico', texto: 'Fornecedor desconhecido' },
};
const SELO_DA_RESPOSTA: Record<string, SeloDaNota> = {
  confirmacao: { tom: 'ok', texto: 'Confirmada' },
  desconhecimento: { tom: 'neutro', texto: 'Não conhece' },
  nao_realizada: { tom: 'neutro', texto: 'Não aconteceu' },
};

/** Os selos da linha e do topo da gaveta: a situação, e o que pede atenção (o resumo, o prazo, a resposta a caminho). */
export function selosDaNota(n: NotaDaLista): SeloDaNota[] {
  if (n.resposta) return [SELO_DA_RESPOSTA[n.resposta.tipo] ?? { tom: 'neutro', texto: n.resposta.nome }];
  if (n.situacaoSefaz === 'cancelada') return [{ tom: 'neutro', texto: 'Cancelada pelo fornecedor' }];
  if (n.situacaoSefaz === 'denegada') return [{ tom: 'neutro', texto: 'Denegada na SEFAZ' }];
  if (!n.somosDestinatario) return [{ tom: 'neutro', texto: 'Não é da loja' }];
  const s: SeloDaNota[] = [];
  if (n.casamento) s.push(SELO_DO_CASAMENTO[n.casamento.situacao]);
  if (n.casamento?.situacao === 'casou' && !n.casamento.recebido) s.push({ tom: 'neutro', texto: 'Esperando chegar' });
  if (n.soResumo) s.push({ tom: 'neutro', texto: 'Só o resumo' });
  if (n.passouDoDiaSeguro) s.push({ tom: 'critico', texto: 'Passou do dia seguro' });
  else if (n.prazoChegando) s.push({ tom: 'aviso', texto: 'Prazo chegando' });
  if (n.emAndamento) s.push({ tom: 'info', texto: 'Resposta a caminho' });
  return s;
}

/** A célula do prazo: o último dia seguro com quanto falta e o prazo da lei; a respondida, o dia da resposta. */
export function prazoDaLinha(n: NotaDaLista, hoje: string): { principal: string; apoio: string | null } {
  if (n.resposta) return { principal: `Respondida em ${dataCompleta(n.resposta.em)}`, apoio: null };
  if (!n.aberta) return { principal: 'Não pede resposta', apoio: null };
  if (!n.ultimoDiaSeguro) return { principal: '—', apoio: null };
  return {
    principal: dataCompleta(n.ultimoDiaSeguro),
    apoio: `${quantoFalta(n.ultimoDiaSeguro, hoje)}${n.prazo ? ` · prazo ${dataCompleta(n.prazo)}` : ''}`,
  };
}

/** O selo de cada item na gaveta: nota × pedido × o que chegou. */
export function seloDoItem(it: ItemCasado, fmt: (n: number) => string = String): SeloDaNota {
  switch (it.situacao) {
    case 'bate':
      return { tom: 'ok', texto: 'Bate' };
    case 'a_mais': {
      const a = it.naNota != null && it.chegou != null ? it.naNota - it.chegou : null;
      return { tom: 'aviso', texto: a != null && a > 0 ? `${fmt(Number(a.toPrecision(12)))}${it.unidade ? ` ${it.unidade}` : ''} a mais na nota` : 'A mais na nota' };
    }
    case 'a_mais_que_o_pedido':
      return { tom: 'aviso', texto: 'Mais que o pedido' };
    case 'ja_cobrado':
      return { tom: 'critico', texto: 'Já cobrado em outra nota' };
    case 'a_menos':
      return { tom: 'aviso', texto: 'Cobra menos do que chegou' };
    case 'preco':
      return { tom: 'aviso', texto: 'Preço diferente' };
    case 'ainda_nao_chegou':
      return { tom: 'neutro', texto: 'Ainda não chegou' };
    case 'voltou_inteiro':
      return { tom: 'neutro', texto: 'Voltou inteiro' };
    case 'sem_pedido_nem_entrega':
      return { tom: 'critico', texto: 'Sem pedido nem entrega' };
    case 'duvida':
      return { tom: 'aviso', texto: 'Conferir a unidade' };
    case 'fora_do_estoque':
      return { tom: 'neutro', texto: 'Fora do estoque' };
    default:
      return { tom: 'neutro', texto: String(it.situacao) };
  }
}

/** "Já cobrado: 10 cx, na nota 48.213" — o que outras notas confirmadas já cobraram da mesma linha do pedido (null sem nada). */
export function textoDoJaCobrado(it: ItemCasado, fmt: (n: number) => string = String): string | null {
  const j = it.jaCobrado;
  if (!j || !(j.quantidade > 0)) return null;
  const q = `${fmt(j.quantidade)}${it.unidade ? ` ${it.unidade}` : ''}`;
  const ns = j.notas.map(numeroComPontos);
  return `Já cobrado: ${q}${ns.length === 1 ? `, na nota ${ns[0]}` : ns.length > 1 ? `, nas notas ${ns.join(', ')}` : ', em outra nota'}`;
}

/** A célula "Chegou" difere: a nota (com o já cobrado) passa do que chegou, ou fica abaixo. */
export const chegouDifere = (it: ItemCasado) => it.situacao === 'a_mais' || it.situacao === 'a_menos' || (it.situacao === 'ja_cobrado' && it.chegou != null);
/** A célula "No pedido" difere: antes de chegar, a nota (com o já cobrado) passa do pedido. */
export const pedidoDifere = (it: ItemCasado) => it.situacao === 'a_mais_que_o_pedido' || (it.situacao === 'ja_cobrado' && it.chegou == null);

/** A quantidade difere (nota × o que chegou, ou nota × pedido antes de chegar; também a mais com o já cobrado e a menos) — a tela destaca a célula. */
export const quantidadeDifere = (it: ItemCasado) =>
  it.situacao === 'a_mais' || it.situacao === 'a_mais_que_o_pedido' || it.situacao === 'ja_cobrado' || it.situacao === 'a_menos';

// ── A chave de acesso ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A chave como a pessoa digita ou a câmera lê: sem espaço nem pontuação, em maiúscula (a mesma limpeza do servidor). */
export const limparChave = (bruto: string) => String(bruto ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
/** 44 posições, números (ou letras, a do CNPJ novo) — a mesma conferência do servidor (`chaveValida`). */
export const chaveCompleta = (chave: string) => /^[0-9A-Z]{44}$/.test(chave);
/** "3526…" → "3526 1200 …" (de 4 em 4, como no DANFE). */
export const chaveEmGrupos = (chave: string) => limparChave(chave).replace(/(.{4})(?=.)/g, '$1 ');
/**
 * O que falta na chave antes de gastar uma das 20 consultas da hora: o tamanho e o modelo (posições 21 e 22 — a distribuição só
 * entrega a nota fiscal, modelo 55). As frases são as do servidor, que confere de novo (`TEXTOS_DAS_NOTAS`).
 */
export function problemaDaChave(chave: string): string | null {
  if (!chave) return null;
  if (!chaveCompleta(chave)) return chave.length > 44 ? 'A chave de acesso tem 44 posições: sobrou número.' : `A chave de acesso tem 44 posições. Faltam ${44 - chave.length}.`;
  if (chave.slice(20, 22) !== '55') return 'A busca pela chave é só para a nota fiscal (modelo 55). O cupom fiscal não chega pela SEFAZ.';
  return null;
}
/** A forma da chave: letra, só nas 12 primeiras posições do CNPJ de quem emitiu (Nota Técnica Conjunta 2025.001, item 5; em produção desde 06/07/2026). */
export const FORMA_DA_CHAVE = /^\d{6}[0-9A-Z]{12}\d{26}$/;
/** O código de barras do DANFE é a chave (Code 128); a câmera pode ler outra coisa — só a chave de 44 vale. */
export function chaveDoCodigoDeBarras(lido: string): string | null {
  const c = limparChave(lido);
  return FORMA_DA_CHAVE.test(c) ? c : null;
}

// ── A busca na SEFAZ: a faixa do topo ────────────────────────────────────────────────────────────────────────────────────────

export type FaixaDaBusca =
  | { tipo: 'faixa'; tom: 'critico' | 'aviso' | 'info'; titulo: string; texto: string; acao: 'certificado' | 'ligar' | 'combinar' | null }
  | { tipo: 'linha'; texto: string };

const nomesDasLojas = (ls: { loja: string }[]) =>
  ls.length <= 1 ? (ls[0]?.loja ?? '') : `${ls.slice(0, -1).map((l) => l.loja).join(', ')} e ${ls[ls.length - 1].loja}`;

/**
 * A situação da busca para a loja do filtro (vazio = as lojas que a pessoa vê): a faixa quando algo para ou atrapalha a busca, a
 * linha quando está tudo certo. A ordem é a do que mais pesa: o certificado (sem ele nada sai, nem a resposta à SEFAZ), a busca
 * desligada, a pausa que a SEFAZ pediu, a SEFAZ sem resposta.
 */
export function faixaDaBusca(s: SituacaoDasNotas, unidadeId: string, agora: Date): FaixaDaBusca | null {
  if (!s.disponivel) return null; // a busca não existe nesta conta: a tela mostra só o estado vazio
  const lojas = unidadeId ? s.lojas.filter((l) => l.unidadeId === unidadeId) : s.lojas;
  if (!lojas.length) return null;
  const ligadas = lojas.filter((l) => l.ligada);
  if (!ligadas.length)
    return {
      tipo: 'faixa',
      tom: 'info',
      titulo: 'A busca na SEFAZ ainda não está ligada',
      texto: 'Ligada, o Regem busca sozinho as notas emitidas contra o CNPJ de cada loja, casa com o pedido e com o que chegou e mostra o prazo de cada uma. Ligar leva 4 passos.',
      acao: 'ligar',
    };
  const toda = (ls: LojaDasNotas[]) => ls.length === ligadas.length && ligadas.length === lojas.length;
  const de = (ls: LojaDasNotas[]) => (toda(ls) ? '' : ` da ${nomesDasLojas(ls)}`);
  const semCert = ligadas.filter((l) => !l.certificado);
  if (semCert.length)
    return {
      tipo: 'faixa',
      tom: 'critico',
      titulo: `A busca${de(semCert)} está parada: ${toda(semCert) ? 'a empresa não tem' : 'falta o'} certificado digital no Regem`,
      texto: 'Serve o mesmo certificado do cupom fiscal. Cadastre em Financeiro › Configuração › Certificado digital e CSC.',
      acao: 'certificado',
    };
  const vencido = ligadas.filter((l) => l.certificado?.vencido);
  if (vencido.length)
    return {
      tipo: 'faixa',
      tom: 'critico',
      titulo: `O certificado digital${de(vencido)} venceu em ${dataCompleta(vencido[0].certificado?.validoAte)}, e a busca parou`,
      texto: 'As notas que já chegaram continuam aqui, e os prazos continuam contando. Sem o certificado novo, também não dá para responder à SEFAZ.',
      acao: 'certificado',
    };
  const outra = ligadas.filter((l) => l.certificado && !l.certificado.daMesmaEmpresa);
  if (outra.length)
    return {
      tipo: 'faixa',
      tom: 'critico',
      titulo: `O certificado digital${de(outra)} é de outra empresa, e a busca parou`,
      texto: 'Ele precisa ter a mesma raiz de CNPJ da loja. Cadastre o certificado certo em Financeiro › Configuração › Certificado digital e CSC.',
      acao: 'certificado',
    };
  const recusado = ligadas.filter((l) => l.desfecho === 'certificado_invalido');
  if (recusado.length)
    return {
      tipo: 'faixa',
      tom: 'critico',
      titulo: `O certificado digital${de(recusado)} não serviu na última busca`,
      texto: recusado[0].frase ?? 'Confira o certificado em Financeiro › Configuração › Certificado digital e CSC.',
      acao: 'certificado',
    };
  const pausa = ligadas.filter((l) => l.bloqueadaAte).sort((a, b) => String(b.bloqueadaAte).localeCompare(String(a.bloqueadaAte)));
  if (pausa.length)
    return {
      tipo: 'faixa',
      tom: 'aviso',
      titulo: `A SEFAZ pediu para esperar até ${horaNaLoja(pausa[0].bloqueadaAte)}`,
      texto: `Outro programa buscou as notas da ${nomesDasLojas(pausa)} fora da fila, e a SEFAZ bloqueou por 1 hora. O seu contador também busca essas notas? Combinem um só.`,
      acao: 'combinar',
    };
  const semResposta = ligadas.filter((l) => l.desfecho === 'sem_resposta' || l.desfecho === 'recusou_a_chamada');
  if (semResposta.length) {
    const l = semResposta[0];
    const daBusca = l.ultimaBuscaEm ? ` ${horarioDaBusca(l.ultimaBuscaEm, agora)}` : '';
    return {
      tipo: 'faixa',
      tom: 'aviso',
      titulo: l.desfecho === 'sem_resposta' ? `A SEFAZ não respondeu na busca${daBusca}` : `A SEFAZ recusou a busca${daBusca}`,
      texto: `${l.proximaBuscaEm ? `Tento de novo ${quando(l.proximaBuscaEm, agora)}. ` : ''}Não consegui ler não quer dizer que não há nota nova. Os prazos das notas da lista continuam certos.`,
      acao: null,
    };
  }
  const rejeitada = ligadas.filter((l) => l.desfecho === 'rejeitado');
  if (rejeitada.length)
    return { tipo: 'faixa', tom: 'aviso', titulo: 'A SEFAZ recusou a última busca', texto: rejeitada[0].frase ?? 'O Regem tenta de novo daqui a 1 hora.', acao: null };

  // Tudo certo: uma linha com a última busca e a próxima.
  const ultima = ligadas.map((l) => l.ultimaBuscaEm).filter((x): x is string => !!x).sort().pop() ?? null;
  const proxima = ligadas.map((l) => l.proximaBuscaEm).filter((x): x is string => !!x).sort()[0] ?? null;
  const nadaNovo = ligadas.every((l) => l.desfecho === 'nada_novo' || l.desfecho === 'em_dia');
  const desligadas = lojas.filter((l) => !l.ligada);
  const fim = desligadas.length ? ` A busca não está ligada na ${nomesDasLojas(desligadas)}.` : '';
  if (!ultima) return { tipo: 'linha', texto: `A primeira busca na SEFAZ sai ${proxima ? quando(proxima, agora) : 'em alguns minutos'}.${fim}` };
  const prox = proxima
    ? ` A próxima é ${quando(proxima, agora)}${ligadas.some((l) => l.desfecho === 'nada_novo') ? ', porque a SEFAZ pede 1 hora de espera depois de "nada novo"' : ''}.`
    : '';
  return { tipo: 'linha', texto: `Última busca na SEFAZ ${quando(ultima, agora)}${nadaNovo ? ': nada novo' : ''}.${prox}${fim}` };
}

// ── A gaveta da nota ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type FaixaDaNota = { tom: 'ok' | 'aviso' | 'critico' | 'info'; titulo: string; texto: string };

const TITULO_DA_RESPOSTA: Record<string, string> = {
  confirmacao: 'Confirmada na SEFAZ',
  desconhecimento: 'Registrado na SEFAZ: a loja não conhece esta compra',
  nao_realizada: 'Registrado na SEFAZ: a compra não aconteceu',
};

const quandoAnotou = (a: AnotacaoDaNota) => `${dataCompleta(a.em)} às ${horaNaLoja(a.em)}`;

/**
 * O que a loja anotou, antes do que a nota é: quem responde à SEFAZ precisa ler isto primeiro. Corrigido o recebimento, a nota bate e
 * a anotação sai daqui (a mesma regra dos avisos do Mister); ela fica em "O que aconteceu".
 */
function faixaDaAnotacao(n: NotaDetalhe): FaixaDaNota | null {
  const a = n.anotacao;
  if (!a || n.casamento?.pronta) return null;
  const quem = `${a.porNome ?? 'A loja'}, em ${quandoAnotou(a)}.`;
  if (a.resposta === 'faltou')
    return { tom: 'aviso', titulo: 'A loja anotou que parte da nota não chegou', texto: `${quem} Fale com o fornecedor antes de responder à SEFAZ.` };
  if (a.resposta === 'chegou' && n.casamento?.cobraAMais)
    return { tom: 'info', titulo: 'A loja anotou que chegou tudo', texto: `${quem} A contagem do recebimento ficou errada e ainda não foi corrigida.` };
  return null;
}

/** A linha da anotação em "O que aconteceu". */
export function linhaDaAnotacao(a: AnotacaoDaNota): string {
  const oQue =
    a.resposta === 'faltou'
      ? 'parte da nota não chegou'
      : a.resposta === 'chegou'
        ? 'chegou tudo, e a contagem do recebimento ficou errada'
        : 'a loja conhece esta compra';
  return `${a.porNome ?? 'A loja'} anotou em ${quandoAnotou(a)}: ${oQue}.`;
}

/** As faixas do topo da gaveta, pelo estado da nota (a ordem: o prazo que passou, depois o que a nota é agora). */
export function faixasDaGaveta(n: NotaDetalhe, presidente: boolean): FaixaDaNota[] {
  const f: FaixaDaNota[] = [];
  if (n.passouDoDiaSeguro)
    f.push({
      tom: 'critico',
      titulo: `Passou do último dia seguro, ${dataCompleta(n.ultimoDiaSeguro)}`,
      texto: `Sem resposta, em ${dataCompleta(n.prazo)} a compra passa a valer como feita.`,
    });
  if (n.resposta) {
    // Quem respondeu, pelo DADO: a resposta nossa registrada daquele tipo (sempre com o PIN de aprovação). Sem ela, a resposta
    // chegou pela SEFAZ, dada por outro programa — nunca pelo nome gravado na nota.
    const registrada = n.respostas.filter((r) => r.tipo === n.resposta?.tipo && r.situacao === 'registrada').pop();
    const quando = `${dataCompleta(n.resposta.em)}${n.resposta.em ? ` às ${horaNaLoja(n.resposta.em)}` : ''}`;
    const motivo = registrada?.justificativa ? ` Motivo: "${registrada.justificativa}".` : '';
    f.push({
      tom: n.resposta.tipo === 'confirmacao' ? 'ok' : 'info',
      titulo: TITULO_DA_RESPOSTA[n.resposta.tipo] ?? n.resposta.nome,
      texto: registrada
        ? `${registrada.pedidaPorNome ? `Por ${registrada.pedidaPorNome}` : 'Respondida'} em ${quando}, com o PIN de aprovação.${motivo}`
        : `Respondida fora do Regem (pelo contador ou por outro programa) em ${quando}.`,
    });
    return f;
  }
  if (n.situacaoSefaz !== 'autorizada') {
    f.push({
      tom: 'info',
      titulo: n.situacaoSefaz === 'cancelada' ? 'O fornecedor cancelou esta nota' : 'A SEFAZ denegou esta nota',
      texto: 'Ela fica aqui para consulta e não pede resposta.',
    });
    return f;
  }
  if (!n.somosDestinatario) {
    f.push({ tom: 'info', titulo: 'A loja não é a destinatária desta nota', texto: 'O CNPJ da loja aparece nela por outro motivo (o transporte, por exemplo). Ela não pede resposta.' });
    return f;
  }
  if (n.emAndamento)
    f.push({ tom: 'info', titulo: 'A resposta está a caminho da SEFAZ', texto: 'O Regem confere sozinho e mostra aqui o que a SEFAZ disse. Não mande outra resposta.' });
  if (n.cienciaRecusada) f.push({ tom: 'aviso', titulo: 'A SEFAZ recusou a Ciência desta nota', texto: n.cienciaRecusada.motivo ?? 'Sem o motivo.' });
  if (n.forma === 'completa' && n.conferencia !== 'ok')
    f.push({ tom: 'aviso', titulo: 'A nota inteira chegou, mas não passou na conferência do Regem', texto: n.conferenciaMotivo ?? 'O arquivo não confere com a nota da SEFAZ.' });
  else if (n.soResumo)
    f.push({
      tom: 'info',
      titulo: 'Só o resumo',
      texto: n.ciencia.cabe
        ? `Sem a Ciência, a SEFAZ manda o fornecedor, o valor e a data, sem os itens. A Ciência desta nota ainda cabe até ${dataCompleta(n.ciencia.cabeAte)}.`
        : 'Sem a Ciência, a SEFAZ manda o fornecedor, o valor e a data, sem os itens. O prazo da Ciência passou: a resposta é com Confirmar, Não conheço ou Não aconteceu.',
    });
  const anotada = faixaDaAnotacao(n);
  if (anotada) f.push(anotada);
  const c = n.casamento;
  if (!c) return f;
  const deQuem = presidente ? 'Falta só a sua resposta.' : 'Falta a resposta do presidente.';
  if (c.situacao === 'casou' && c.pronta) f.push({ tom: 'ok', titulo: 'Bate com o pedido e com o que chegou', texto: presidente ? 'Está pronta para confirmar.' : 'Está pronta para o presidente confirmar.' });
  else if (c.situacao === 'casou' && !c.pedido?.recebido)
    f.push({ tom: 'info', titulo: 'Bate com o pedido; a mercadoria ainda não foi conferida', texto: 'A nota costuma sair quando o caminhão sai. Confirme depois de conferir o que chegou.' });
  else if (c.situacao === 'casou')
    f.push({
      tom: 'info',
      titulo: 'Bate com o pedido',
      texto: n.soResumo ? 'Casou pelo fornecedor e pelo valor. Sem os itens, ela não entra na confirmação de várias de uma vez.' : 'Falta conferir um item do pedido.',
    });
  else if (c.situacao === 'diferenca')
    f.push({
      tom: 'aviso',
      titulo: 'A nota não bate com o pedido ou com o que chegou',
      texto: `${c.diferenca ? `${c.diferenca} ` : ''}Depois de confirmada, o fornecedor não consegue mais cancelar a nota: resolva com ele antes.`,
    });
  else if (c.situacao === 'sem_pedido') f.push({ tom: 'info', titulo: 'Não há pedido desta compra', texto: `O fornecedor é conhecido, mas a compra não passou por Estoque › Pedidos. ${deQuem}` });
  else if (c.situacao === 'desconhecido')
    f.push({
      tom: 'critico',
      titulo: 'Fornecedor que ninguém conhece',
      texto: 'Não está no cadastro, nunca teve nota confirmada pela empresa, e o Regem não procura pedido dele. Pode ser golpe ou erro no CNPJ.',
    });
  return f;
}

/** O que o gerente faz na gaveta (NS-3, NS-5): diz se chegou e avisa o presidente. */
export type AtoDoGerente = 'chegou' | 'faltou' | 'avisar';
export type BotaoDaNota = { tipo: RespostaDaTela | 'conferir' | AtoDoGerente; rotulo: string; primaria: boolean };

/**
 * Os botões do rodapé da gaveta, pelo estado da nota (o protótipo): só o presidente responde; a nota respondida, cancelada ou com a
 * resposta a caminho não tem resposta; "Conferir o que chegou" (NS-11) é de quem confere o recebimento, também o gerente. O gerente
 * diz o que chegou da nota que cobra a mais (o que ele já disse sai, o outro fica: o toque errado se corrige) e avisa o presidente.
 */
export function botoesDaNota(n: NotaDetalhe, o: { presidente: boolean; podeConferir: boolean }): BotaoDaNota[] {
  const conferir: BotaoDaNota[] =
    o.podeConferir && n.aberta && n.casamento?.conferirOQueChegou ? [{ tipo: 'conferir', rotulo: 'Conferir o que chegou', primaria: true }] : [];
  if (!n.aberta || n.emAndamento) return conferir;
  const c = n.casamento;
  if (!o.presidente) {
    const dizer: BotaoDaNota[] = c?.cobraAMais
      ? [
          { tipo: 'chegou', rotulo: 'Chegou, contei errado', primaria: false },
          { tipo: 'faltou', rotulo: 'Não chegou', primaria: false },
        ]
      : [];
    return [...dizer.filter((b) => b.tipo !== n.anotacao?.resposta), ...conferir, { tipo: 'avisar', rotulo: 'Avisar o presidente', primaria: !conferir.length }];
  }
  if (n.soResumo && n.ciencia.cabe)
    return [
      { tipo: 'ciencia', rotulo: 'Registrar a Ciência desta nota', primaria: !conferir.length },
      ...conferir,
      { tipo: 'desconhecimento', rotulo: 'Não conheço esta compra', primaria: false },
      { tipo: 'confirmacao', rotulo: 'Confirmar', primaria: false },
    ];
  if (c?.situacao === 'desconhecido')
    return [
      { tipo: 'confirmacao', rotulo: 'Conheço: confirmar', primaria: false },
      { tipo: 'desconhecimento', rotulo: 'Não conheço esta compra', primaria: true },
    ];
  if (conferir.length)
    return [...conferir, { tipo: 'nao_realizada', rotulo: 'Não aconteceu', primaria: false }, { tipo: 'confirmacao', rotulo: 'Confirmar', primaria: false }];
  return [
    { tipo: 'nao_realizada', rotulo: 'Não aconteceu', primaria: false },
    { tipo: 'desconhecimento', rotulo: 'Não conheço esta compra', primaria: false },
    { tipo: 'confirmacao', rotulo: 'Confirmar', primaria: c?.situacao !== 'diferenca' },
  ];
}

// ── As respostas ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type TextoDaResposta = {
  titulo: string;
  botao: string;
  feito: string;
  pontos: string[];
  /** O texto que a resposta pede: o motivo do "Não conheço" (fica no Regem) ou a justificativa da "Não aconteceu" (vai à SEFAZ). */
  texto: { campo: 'motivo' | 'justificativa'; rotulo: string; dica: string; min: number } | null;
};

export const TEXTOS_DA_RESPOSTA: Record<RespostaDaTela, TextoDaResposta> = {
  confirmacao: {
    titulo: 'Confirmar a compra na SEFAZ?',
    botao: 'Confirmar na SEFAZ',
    feito: 'Confirmada na SEFAZ. O fornecedor não consegue mais cancelar esta nota.',
    pontos: ['Você declara à SEFAZ, em nome da empresa, que esta compra aconteceu como está na nota.', 'Depois disso, o fornecedor não consegue mais cancelar a nota.'],
    texto: null,
  },
  desconhecimento: {
    titulo: 'Dizer à SEFAZ que a loja não conhece esta compra',
    botao: 'Registrar na SEFAZ',
    feito: 'Registrado na SEFAZ: a loja não conhece esta compra.',
    pontos: ['Use quando a loja não fez esta compra deste fornecedor. Pode ser golpe ou erro de CNPJ.', 'A resposta fica registrada na nota, na SEFAZ.'],
    texto: { campo: 'motivo', rotulo: 'O motivo', dica: 'Fica anotado no Regem, junto da resposta: de 5 a 255 letras.', min: 5 },
  },
  nao_realizada: {
    titulo: 'A compra não aconteceu',
    botao: 'Registrar na SEFAZ',
    feito: 'Registrado na SEFAZ: a compra não aconteceu.',
    pontos: ['Use quando a loja pediu, mas a mercadoria não veio ou voltou inteira no caminhão.', 'A resposta fica registrada na nota, na SEFAZ.'],
    texto: { campo: 'justificativa', rotulo: 'O que aconteceu', dica: 'Vai junto à SEFAZ: de 15 a 255 letras, numa linha.', min: 15 },
  },
  ciencia: {
    titulo: 'Registrar a Ciência desta nota',
    botao: 'Registrar a Ciência',
    feito: 'Ciência registrada. A nota inteira chega em alguns minutos.',
    pontos: ['Ciência quer dizer só "eu vi". Ela não confirma a compra.', 'Com ela, a SEFAZ manda a nota inteira, com os itens.', 'A partir daí, a lei pede uma resposta sua até o prazo da nota.'],
    texto: null,
  },
};

/**
 * O texto da resposta como vai ao servidor e o que falta nele. A regra é a da porta: a justificativa da "não aconteceu" numa linha
 * (sem quebra nem tabulação), de 15 a 255 letras sem os espaços das pontas; o motivo do "não conheço" de 5 a 255 letras com os
 * espaços juntados.
 */
export function textoDaResposta(tipo: RespostaDaTela, bruto: string): { valor: string | null; falta: string | null } {
  const t = TEXTOS_DA_RESPOSTA[tipo].texto;
  if (!t) return { valor: null, falta: null };
  const valor = (t.campo === 'motivo' ? bruto.replace(/\s+/g, ' ') : bruto.replace(/[\r\n\t]+/g, ' ')).trim();
  if (valor.length < t.min) return { valor, falta: `Escreva ${t.campo === 'motivo' ? 'o motivo' : 'o que aconteceu'}: pelo menos ${t.min} letras.` };
  if (valor.length > 255) return { valor, falta: 'Até 255 letras.' };
  return { valor, falta: null };
}

/** O resumo do que a confirmação em lote fez: as confirmadas, e cada uma que não saiu com o motivo (pela ordem que voltou). */
export function resumoDoLote(resultados: ResultadoDoLote[]): { confirmadas: number; jaEstavam: number; frase: string; problemas: ResultadoDoLote[] } {
  const confirmadas = resultados.filter((r) => r.situacao === 'registrada').length;
  const jaEstavam = resultados.filter((r) => r.situacao === 'ja_confirmada').length;
  const problemas = resultados.filter((r) => r.situacao !== 'registrada' && r.situacao !== 'ja_confirmada');
  const partes: string[] = [];
  if (confirmadas) partes.push(confirmadas === 1 ? '1 nota confirmada na SEFAZ' : `${confirmadas} notas confirmadas na SEFAZ`);
  if (jaEstavam) partes.push(jaEstavam === 1 ? '1 já estava confirmada' : `${jaEstavam} já estavam confirmadas`);
  if (problemas.length) partes.push(problemas.length === 1 ? '1 não saiu' : `${problemas.length} não saíram`);
  const frase = partes.length ? `${partes.join(', ')}.` : 'Nenhuma nota foi confirmada.';
  return { confirmadas, jaEstavam, frase: frase.charAt(0).toUpperCase() + frase.slice(1), problemas };
}

/** O que a resposta voltou quer dizer para a pessoa (o tom do aviso). */
export const tomDoResultado = (s: ResultadoDaResposta['situacao']): 'ok' | 'aviso' | 'erro' => (s === 'registrada' ? 'ok' : s === 'incerta' ? 'aviso' : 'erro');

/** A mensagem pronta ao contador (passo "Combinar com ele" do Ligar). */
export const MENSAGEM_AO_CONTADOR =
  'Olá! O Regem vai passar a buscar na SEFAZ as notas de compra da nossa empresa. Você consegue parar a busca no seu sistema para os CNPJs da empresa? Se precisar dos arquivos das notas, a gente manda.';
