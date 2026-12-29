// GESTÃO DO CATÁLOGO › PRODUTOS E PREÇOS (R3, fase F1; protótipo aprovado pelo dono em 11/11/2026 —
// `mockups/regem-conciliacao-ifood.html`). As regras puras da tela (sem React), conferidas por `npm run check:catalogo`.
//
// Os canais, no que o produto guarda:
//   • Regem (balcão e cardápio digital) — o preço de venda; a pausa desliga os dois juntos (`disponivelBalcao` e
//     `disponivelCardapio`). Desde a mig 399 essa pausa NÃO pausa no iFood: cada canal se pausa no seu botão.
//   • iFood — o preço no iFood (`precoIfood`, só com o iFood pelo Orzuni ligado), o "está no cardápio do iFood"
//     (`noIfood`) e o "Pausado no iFood" ('ifood' em `canaisPausados`). O esgotado do estoque também pausa lá.
//   • 99 (fase F2, mig 401/402) — o preço na 99 (`preco99`, só com o direito "Preço e pausa na 99" ligado), o "está no
//     cardápio da 99" (`na99`) e o "Pausado na 99" ('99food' em `canaisPausados`). O esgotado também pausa lá. Vão à 99
//     na hora, item a item; o código NÃO muda lá (a 99 não troca o código de um item).
//   • Totem (GoGeM; protótipo `regem-catalogo-totem-tv.html`, TT-1 a TT-10) — segue o Regem no nome, na descrição e no preço
//     de venda, pelo código PDV (sem código, não vai ao totem). A pausa é o canal 'gogem' em `canaisPausados` (o mesmo que o
//     painel do GoGeM grava); a tela publica no totem na hora (TT-3). Só com a ligação viva nesta loja (TT-1).
//   • TV (RegeMBoard) — só "à venda / esgotado": o canal 'regemboard' em `canaisPausados` (mig 573, TT-4). Vale para
//     qualquer produto (o painel da TV escolhe quais aparecem). Só com a ligação viva nesta loja (TT-1).
//   O esgotado do estoque já tira dos dois; o controle fica desligado até repor (TT-6).

/* eslint-disable @typescript-eslint/no-explicit-any */

export type ProdutoDaGestao = {
  id: string;
  nome: string;
  descricao?: string | null;
  codigo?: string | null;
  categoriaId?: string | null;
  categoriaNome?: string | null;
  /** "Também aparece em" (mig 610): as categorias além da principal. */
  categoriasExtras?: string[] | null;
  imagemRef?: string | null;
  /** O preço no balcão (PDV, comanda e mesa, QR da mesa, totem). */
  precoVenda?: string | number | null;
  /** O preço no cardápio digital (mig 609): nulo = o mesmo do balcão. */
  precoCardapio?: string | number | null;
  precoIfood?: string | number | null;
  noIfood?: boolean;
  preco99?: string | number | null;
  na99?: boolean;
  disponivelBalcao?: boolean;
  disponivelCardapio?: boolean;
  canaisPausados?: unknown;
  pausadoEstoque?: boolean;
  permiteNegativo?: boolean;
  /** Tirado de venda (mig 637): fora de todos os canais até voltar com o PIN. */
  foraDeVenda?: boolean;
  lojasForaDeVenda?: string[];
};
export type CategoriaDaGestao = { id: string; nome: string; ordem?: number | null };

/** A lista de canais pausados, sempre como lista de texto (o banco guarda jsonb; pode vir nulo). */
export function canaisPausados(p: Pick<ProdutoDaGestao, 'canaisPausados'>): string[] {
  const v = p.canaisPausados;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** O Regem pausado = fora do balcão E do cardápio digital. `parcial` diz quando só um dos dois está fora. */
export function pausaNoRegem(p: Pick<ProdutoDaGestao, 'disponivelBalcao' | 'disponivelCardapio'>): { pausado: boolean; parcial: string | null } {
  const balcao = p.disponivelBalcao !== false;
  const cardapio = p.disponivelCardapio !== false;
  if (!balcao && !cardapio) return { pausado: true, parcial: null };
  if (!balcao) return { pausado: false, parcial: 'fora do balcão' };
  if (!cardapio) return { pausado: false, parcial: 'fora do cardápio digital' };
  return { pausado: false, parcial: null };
}

export const pausadoNoIfood = (p: ProdutoDaGestao) => canaisPausados(p).includes('ifood');
export const pausadoNa99 = (p: ProdutoDaGestao) => canaisPausados(p).includes('99food');

/** O canal do totem (GoGeM) e o da TV (RegeMBoard) na pausa por canal — os nomes que o servidor aceita (TT-3, TT-4). */
export const CANAL_DO_TOTEM = 'gogem';
export const CANAL_DA_TV = 'regemboard';
export const pausadoNoTotem = (p: ProdutoDaGestao) => canaisPausados(p).includes(CANAL_DO_TOTEM);
export const esgotadoNaTv = (p: ProdutoDaGestao) => canaisPausados(p).includes(CANAL_DA_TV);
/** O totem liga o produto pelo código PDV: sem código, nada vai ao totem. */
export const vaiAoTotem = (p: Pick<ProdutoDaGestao, 'codigo'>) => !!(p.codigo ?? '').trim();

/** As duas ligações novas (TT-1): `true`/`false` lidas agora; `null` = não lida (vale a última leitura boa). */
export type TotemETv = { totem: boolean | null; tv: boolean | null };

/**
 * A leitura de "o totem e a TV estão ligados nesta loja?" (`GET /integracoes/publicar/canais`). A consulta que falha (sem
 * rede, 503) é "não li" — as colunas ficam como estavam (V37, INT-R1-54); a recusa (403/404: o perfil não é de gestão) é
 * "não". O servidor também devolve `null` na parte que não conseguiu ler (o GoGeM sem resposta, a nuvem fora do ar no
 * servidor da loja) — só `true` liga a coluna.
 */
export function totemETvDaLeitura(l: { ok: true; valor: unknown } | { ok: false; recusada: boolean }): TotemETv {
  if (!l.ok) return l.recusada ? { totem: false, tv: false } : { totem: null, tv: null };
  const v = l.valor as any;
  const um = (x: unknown): boolean | null => (x === true ? true : x === false ? false : null);
  return { totem: um(v?.totem), tv: um(v?.tv) };
}

/** A etapa que ninguém consegue completar com as opções à venda (a conta é do servidor: `etapaSemComoFechar`). */
export type EtapaQueTrava = { etapa: string; pede: number; tem: number };

/**
 * Os produtos que o totem mostra como "Esgotado" sem pausa nem estoque (`naoFecham` da mesma leitura): o combo que pede 4
 * opções diferentes e tem 3 à venda saía "No ar" na Gestão (pergunta do dono, 26/12/2026). `null` = não veio nesta leitura (a
 * tela fica com a última); recusada ou sem o totem = nenhum.
 */
export function naoFechamDaLeitura(l: { ok: true; valor: unknown } | { ok: false; recusada: boolean }): Record<string, EtapaQueTrava> | null {
  if (!l.ok) return l.recusada ? {} : null;
  const v = l.valor as any;
  if (v?.totem === false) return {};
  if (!v?.naoFecham || typeof v.naoFecham !== 'object' || Array.isArray(v.naoFecham)) return null;
  return Object.fromEntries(
    Object.entries(v.naoFecham as Record<string, any>).filter(
      ([, t]) => typeof t?.etapa === 'string' && Number.isInteger(t?.pede) && Number.isInteger(t?.tem),
    ),
  );
}

/** A frase da célula do totem: por que ele mostra o produto como esgotado e onde a loja acerta. */
export function fraseDaEtapaQueTrava(t: EtapaQueTrava): string {
  const motivo =
    t.tem === 0
      ? `a etapa “${t.etapa}” não tem opção à venda`
      : `a etapa “${t.etapa}” pede ${t.pede} opções diferentes e só ${t.tem} ${t.tem === 1 ? 'está' : 'estão'} à venda`;
  return `${motivo}. Acerte em Cadastros › Cardápio.`;
}

/**
 * A faixa quando a ligação do totem ou da TV não foi lida agora. `jaLido` = a parte que tem uma leitura boa anterior (a tela
 * segue com ela). `null` = nada a dizer.
 */
export function avisoDaLeituraDoTotemETv(lido: TotemETv, jaLido: { totem: boolean; tv: boolean }): string | null {
  const falhos = (['totem', 'tv'] as const).filter((k) => lido[k] === null);
  if (!falhos.length) return null;
  const NOME = { totem: 'do totem (GoGeM)', tv: 'da TV (RegeMBoard)' } as const;
  const lista = (ks: readonly ('totem' | 'tv')[]) => (ks.length > 1 ? `${NOME.totem} e ${NOME.tv}` : NOME[ks[0]]);
  const semAnterior = falhos.filter((k) => !jaLido[k]);
  const comAnterior = falhos.filter((k) => jaLido[k]);
  const partes: string[] = [];
  if (semAnterior.length) {
    const colunas = semAnterior.length > 1 ? 'as colunas deles só aparecem' : semAnterior[0] === 'totem' ? 'a coluna do totem só aparece' : 'a coluna da TV só aparece';
    partes.push(`Não deu para conferir agora a ligação ${lista(semAnterior)}: ${colunas} quando a leitura der certo.`);
  }
  if (comAnterior.length) partes.push(`Não consegui conferir agora a ligação ${lista(comAnterior)} — mostrando a última leitura.`);
  return partes.join(' ');
}

/**
 * A resposta da pausa de UM canal aplicada ao produto da tela (INT-R1-53, auditoria de Integrações R1): SÓ o canal dela.
 * O "Pausar em todos" grava os canais em paralelo e as respostas voltam em qualquer ordem; cada uma traz a lista INTEIRA
 * como estava quando ela gravou — aplicada inteira, a resposta mais velha desfazia na tela a pausa que a mais nova tinha
 * gravado (o servidor com o iFood e a 99 pausados, a tela com nenhum). Assim:
 *  • 'regem': o balcão e o cardápio digital (o que o Regem grava nesse canal);
 *  • os outros: só a presença DESTE canal em `canaisPausados` — os outros itens da lista ficam como a tela tem.
 * Campo ausente na resposta (servidor antigo) não mexe em nada.
 */
export function aplicarPausaDoCanal<T extends ProdutoDaGestao>(
  p: T,
  canal: string,
  r: { disponivelBalcao?: unknown; disponivelCardapio?: unknown; canaisPausados?: unknown },
): T {
  if (canal === 'regem')
    return {
      ...p,
      ...(typeof r?.disponivelBalcao === 'boolean' ? { disponivelBalcao: r.disponivelBalcao } : {}),
      ...(typeof r?.disponivelCardapio === 'boolean' ? { disponivelCardapio: r.disponivelCardapio } : {}),
    };
  if (!Array.isArray(r?.canaisPausados)) return p;
  const noServidor = canaisPausados({ canaisPausados: r.canaisPausados }).includes(canal);
  const atual = canaisPausados(p);
  const lista = noServidor ? (atual.includes(canal) ? atual : [...atual, canal]) : atual.filter((c) => c !== canal);
  return { ...p, canaisPausados: lista };
}

/**
 * Os destinos do "Pausar em todos" / "Reativar em todos" (INT-R1-60, auditoria de Integrações R2). `ligados` = o iFood e a
 * 99 pela última leitura boa; `null` = não se sabe (a leitura falhou e nunca houve uma boa). Antes o canal não lido ficava
 * de FORA calado: com o produto no iFood e na 99 e as duas leituras falhando, só o Regem pausava e o botão virava
 * "Reativar em todos". Agora o canal do produto que não se sabe se está ligado vai em `faltam` — e o "em todos" não age
 * (nem vira "Reativar") até a leitura dizer.
 */
export function destinosDoTodos(
  p: Pick<ProdutoDaGestao, 'noIfood' | 'na99' | 'codigo' | 'pausadoEstoque' | 'permiteNegativo' | 'foraDeVenda'>,
  ligados: { ifood: boolean | null; n99: boolean | null; totem?: boolean | null; tv?: boolean | null },
): { canais: CanalDoTodos[]; faltam: CanalDeFora[] } {
  const canais: CanalDoTodos[] = ['regem'];
  const faltam: CanalDeFora[] = [];
  if (p.noIfood === true) {
    if (ligados.ifood === true) canais.push('ifood');
    else if (ligados.ifood === null) faltam.push('ifood');
  }
  if (p.na99 === true) {
    if (ligados.n99 === true) canais.push('99food');
    else if (ligados.n99 === null) faltam.push('99food');
  }
  // O totem e a TV (TT-5): o totem só com código PDV; os dois ficam de fora com o esgotado do estoque — o controle está
  // desligado até repor (TT-6). Sem a ligação lida (`null`), falta — como o iFood e a 99 (INT-R1-60). Ausente = não ligado.
  const semEstoque = esgotado(p);
  if (vaiAoTotem(p) && !semEstoque) {
    if (ligados.totem === true) canais.push(CANAL_DO_TOTEM);
    else if (ligados.totem === null) faltam.push(CANAL_DO_TOTEM);
  }
  if (!semEstoque) {
    if (ligados.tv === true) canais.push(CANAL_DA_TV);
    else if (ligados.tv === null) faltam.push(CANAL_DA_TV);
  }
  return { canais, faltam };
}

/** A frase do "em todos" que não pode agir porque falta ler um canal (INT-R1-60). */
export function avisoDoTodosSemLeitura(nome: string, faltam: CanalDeFora[]): string {
  const NOME: Record<CanalDeFora, string> = { ifood: 'o iFood', '99food': 'a 99', gogem: 'o totem', regemboard: 'a TV' };
  const quais = faltam.map((c) => NOME[c]);
  const lista = quais.length > 1 ? `${quais.slice(0, -1).join(', ')} e ${quais[quais.length - 1]}` : quais[0];
  return `"${nome}": não deu para conferir agora ${lista} — nada foi mudado. Toque em "Tentar de novo" no topo antes de usar o "em todos".`;
}

/**
 * Esgotado pelo estoque (todas as lojas): pausa o balcão, o cardápio, o iFood e a 99, até o estoque voltar. O tirado de venda conta junto,
 * mesmo com "vende sem estoque": está fora de tudo do mesmo jeito, só que volta com o PIN (`motivoDoEsgotado` diz qual dos dois).
 */
export const esgotado = (p: Pick<ProdutoDaGestao, 'pausadoEstoque' | 'permiteNegativo' | 'foraDeVenda'>) =>
  p.foraDeVenda === true || (p.pausadoEstoque === true && p.permiteNegativo !== true);

/** Os textos do esgotado na Gestão, pelo motivo: o estoque repõe, o tirado de venda só o PIN devolve. */
export const motivoDoEsgotado = (p: Pick<ProdutoDaGestao, 'foraDeVenda'>): { selo: string; noCanal: string; ateQuando: string; tom: 'aviso' | 'critico' } =>
  p.foraDeVenda === true
    ? { selo: 'Fora de venda', noCanal: 'fora de venda', ateQuando: 'até voltar com o PIN', tom: 'critico' }
    : { selo: 'Esgotado pelo estoque', noCanal: 'pausado pelo estoque', ateQuando: 'até repor', tom: 'aviso' };

const temValor = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== '';

/** Está no iFood e sem o preço de lá: o Regem não manda preço nenhum (só com o iFood pelo Orzuni ligado). */
export const semPrecoNoIfood = (p: ProdutoDaGestao) => p.noIfood === true && !temValor(p.precoIfood);

/** Está na 99 e sem o preço de lá: o Regem não muda o preço lá (o "Exportar catálogo" da 99 manda o de venda). */
export const semPrecoNa99 = (p: ProdutoDaGestao) => p.na99 === true && !temValor(p.preco99);

/** Pausado em algum canal (o Regem, ou o iFood / a 99 quando o produto está lá; o totem e a TV ligados — TT-9). */
export function pausadoEmAlgumCanal(p: ProdutoDaGestao, comIfood: boolean, com99 = false, comTotem = false, comTv = false): boolean {
  return (
    pausaNoRegem(p).pausado ||
    (comIfood && p.noIfood === true && pausadoNoIfood(p)) ||
    (com99 && p.na99 === true && pausadoNa99(p)) ||
    (comTotem && vaiAoTotem(p) && pausadoNoTotem(p)) ||
    (comTv && esgotadoNaTv(p))
  );
}

/**
 * O texto do preço digitado, conferido ANTES de mandar (o servidor confere de novo e diz o motivo):
 *  • vazio → `null` só onde vazio vale (o preço do iFood: "o Regem não mexe"); senão, erro;
 *  • aceita "39,90", "39.9", "1.234,50" e "R$ 39,90"; até 2 casas; maior que zero.
 * Devolve o valor em texto com ponto (o que a API recebe) ou o erro para mostrar no campo.
 */
export function precoDigitado(texto: string, permiteVazio: boolean): { valor: string | null } | { erro: string } {
  const t = String(texto ?? '').replace(/R\$\s?/i, '').trim();
  if (!t) return permiteVazio ? { valor: null } : { erro: 'Digite o preço, ex.: 39,90.' };
  const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^\d+(\.\d+)?$/.test(normal)) return { erro: 'Use só números, ex.: 39,90.' };
  const n = Number(normal);
  if (!(n > 0)) return { erro: permiteVazio ? 'Digite um preço maior que zero (ou deixe em branco).' : 'Digite um preço maior que zero.' };
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return { erro: 'Use no máximo 2 casas, ex.: 39,90.' };
  if (n > 999_999.99) return { erro: 'Preço alto demais: confira o valor.' };
  return { valor: n.toFixed(2) };
}

/**
 * O preço no cardápio digital digitado (mig 609, P-11): vazio vale (`null` = o mesmo do balcão); zero é recusado com a frase
 * de que sairia de graça; o resto, como o `precoDigitado`.
 */
export function precoDoCardapioDigitado(texto: string): { valor: string | null } | { erro: string } {
  const r = precoDigitado(texto, true);
  if ('erro' in r) {
    const t = String(texto ?? '').replace(/R\$\s?/i, '').trim();
    const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
    if (/^\d+(\.\d+)?$/.test(normal) && Number(normal) === 0)
      return { erro: 'Sairia de graça para o cliente: informe o preço ou deixe em branco — vale o do balcão.' };
  }
  return r;
}

/** O valor do campo ao abrir o lápis: "39,90" (vazio quando não há preço). */
export function precoNoCampo(v: unknown): string {
  if (!temValor(v)) return '';
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '';
}

// ── a gaveta de editar ─────────────────────────────────────────────────────────────────────────────────────────────
export type EdicaoDoProduto = {
  nome: string;
  descricao: string;
  codigo: string;
  categoriaId: string;
  imagemRef: string;
  /** O preço no balcão. */
  precoRegem: string;
  /** O preço no cardápio digital (mig 609): vazio = o mesmo do balcão. */
  precoCardapio: string;
  precoIfood: string;
  pausaRegem: boolean;
  noIfood: boolean;
  pausaIfood: boolean;
  preco99: string;
  na99: boolean;
  pausa99: boolean;
};

export function edicaoInicial(p: ProdutoDaGestao): EdicaoDoProduto {
  return {
    nome: p.nome ?? '',
    descricao: p.descricao ?? '',
    codigo: p.codigo ?? '',
    categoriaId: p.categoriaId ?? '',
    imagemRef: p.imagemRef ?? '',
    precoRegem: precoNoCampo(p.precoVenda),
    precoCardapio: precoNoCampo(p.precoCardapio),
    precoIfood: precoNoCampo(p.precoIfood),
    pausaRegem: pausaNoRegem(p).pausado,
    noIfood: p.noIfood === true,
    pausaIfood: pausadoNoIfood(p),
    preco99: precoNoCampo(p.preco99),
    na99: p.na99 === true,
    pausa99: pausadoNa99(p),
  };
}

export type CanalDaGestao = 'regem' | 'ifood' | '99food';
/** Os canais do PREÇO: os da gestão e o cardápio digital (mig 609) — a pausa do Regem continua uma só (P-7). */
export type CanalDoPrecoDaGestao = CanalDaGestao | 'cardapio';
/** Os canais do "Pausar em todos": os da gestão, o totem e a TV (TT-5). */
export type CanalDoTodos = CanalDaGestao | 'gogem' | 'regemboard';
/** Os canais de fora do Regem, que dependem de uma leitura para saber se estão ligados. */
export type CanalDeFora = Exclude<CanalDoTodos, 'regem'>;

export type PlanoDaEdicao = {
  erros: string[];
  /** O que muda no Regem, em palavras. */
  regem: string[];
  /** O que vai ao iFood agora (pelo Orzuni). */
  ifoodVai: string[];
  /** O que NÃO vai ao iFood (e onde se muda). */
  ifoodAtencao: string[];
  /** O que vai à 99 agora. */
  n99Vai: string[];
  /** O que NÃO vai à 99 (e por quê). */
  n99Atencao: string[];
  /** O totem (TT-10), só com ele ligado: o que vai (e o Regem publica ao salvar) e o que não vai; `null` = sem a linha. */
  totem: { vai: string[]; atencao: string[]; nada: string | null } | null;
  /** A TV (TT-10), só com ela ligada: a frase de que nada muda lá; `null` = sem a linha. */
  tv: string | null;
  /** Publicar no totem depois de gravar (TT-10): o nome, a descrição ou o preço de venda mudaram e o produto vai ao totem. */
  publicaNoTotem: boolean;
  mudou: boolean;
  /** As gravações, na ordem: o PATCH do cadastro, depois os preços, depois as pausas. */
  patch: Record<string, unknown>;
  precos: { canal: CanalDoPrecoDaGestao; valor: string | null }[];
  pausas: { canal: CanalDaGestao; pausado: boolean }[];
};

/** Os limites do iFood (o Orzuni recusa acima; o servidor não manda). */
export const LIMITE_NOME_IFOOD = 100;
export const LIMITE_DESCRICAO_IFOOD = 500;
/** Os limites da 99 (doc 1967 "Update One Item"; o servidor não manda acima). */
export const LIMITE_NOME_99 = 180;
export const LIMITE_DESCRICAO_99 = 1500;

const reais = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? 'sem preço' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const doisDecimais = (v: unknown) => (temValor(v) && Number.isFinite(Number(v)) ? Number(v).toFixed(2) : null);
/** "R$ 45,00 → R$ 49,90"; sem preço antes, só o novo ("R$ 49,90") — nada de "sem preço → …". */
const deAte = (antes: unknown, depois: string | null) => {
  const a = doisDecimais(antes);
  return a === null ? reais(depois) : `${reais(a)} → ${reais(depois)}`;
};

/**
 * O que salvar a gaveta faz — a mesma conta que a tela mostra em "Ao salvar" e que o salvar executa. Os erros vêm ANTES
 * de qualquer gravação (V86): código que já é de outro produto, nome ou categoria vazios, preço inválido.
 */
export function analisarEdicao(
  p: ProdutoDaGestao,
  e: EdicaoDoProduto,
  ctx: {
    comIfood: boolean;
    com99?: boolean;
    /** O totem e a TV ligados nesta loja (TT-1); ausente = não. */
    comTotem?: boolean;
    comTv?: boolean;
    podeMudarPreco: boolean;
    outros: Pick<ProdutoDaGestao, 'id' | 'nome' | 'codigo'>[];
    categorias: CategoriaDaGestao[];
  },
): PlanoDaEdicao {
  const erros: string[] = [];
  const regem: string[] = [];
  const ifoodVai: string[] = [];
  const ifoodAtencao: string[] = [];
  const n99Vai: string[] = [];
  const n99Atencao: string[] = [];
  const patch: Record<string, unknown> = {};
  const precos: PlanoDaEdicao['precos'] = [];
  const pausas: PlanoDaEdicao['pausas'] = [];

  const nome = e.nome.trim();
  if (!nome) erros.push('Digite o nome do produto.');
  else if (nome !== (p.nome ?? '').trim()) {
    patch.nome = nome;
    regem.push(`nome "${(p.nome ?? '').trim()}" → "${nome}"`);
  }
  const desc = e.descricao.trim();
  if (desc !== (p.descricao ?? '').trim()) {
    patch.descricao = desc || null;
    regem.push(desc ? 'descrição' : 'descrição apagada');
  }
  const codAntes = (p.codigo ?? '').trim();
  const cod = e.codigo.trim();
  if (cod !== codAntes) {
    const dono = cod ? ctx.outros.find((o) => o.id !== p.id && (o.codigo ?? '').trim() === cod) : undefined;
    if (dono) erros.push(`O código ${cod} já é do produto "${dono.nome}": um código liga a um produto só.`);
    else {
      patch.codigo = cod || null;
      regem.push(`código PDV ${codAntes || '(sem código)'} → ${cod || '(sem código)'}`);
    }
  }
  if (!e.categoriaId) erros.push('Escolha a categoria.');
  else if (e.categoriaId !== (p.categoriaId ?? '')) {
    patch.categoriaId = e.categoriaId;
    const nomeCat = ctx.categorias.find((c) => c.id === e.categoriaId)?.nome ?? 'outra';
    regem.push(`categoria ${p.categoriaNome ?? '(sem categoria)'} → ${nomeCat}`);
    // mig 610: a categoria extra que vira a principal sai do "Também aparece em" (o servidor tira na mesma gravação).
    if (Array.isArray(p.categoriasExtras) && p.categoriasExtras.includes(e.categoriaId))
      regem.push(`${nomeCat} sai de "Também aparece em" (vira a principal)`);
  }
  const foto = e.imagemRef.trim();
  if (foto !== (p.imagemRef ?? '').trim()) {
    patch.imagemRef = foto || null;
    regem.push(foto ? 'foto' : 'foto tirada');
  }

  if (ctx.podeMudarPreco) {
    // Os dois preços do Regem (mig 609, P-7): o do balcão e o do cardápio digital (em branco = o do balcão).
    const r = precoDigitado(e.precoRegem, false);
    const rc = precoDoCardapioDigitado(e.precoCardapio);
    if ('erro' in r) erros.push(`Preço no balcão: ${r.erro}`);
    if ('erro' in rc) erros.push(`Preço no cardápio digital: ${rc.erro}`);
    const balcaoNovo = 'erro' in r || r.valor === doisDecimais(p.precoVenda) ? null : r;
    const cardapioNovo = 'erro' in rc || rc.valor === doisDecimais(p.precoCardapio) ? null : rc;
    const cardapioFicaIgual = cardapioNovo ? cardapioNovo.valor === null : !temValor(p.precoCardapio);
    const precoDoBalcao = balcaoNovo
      ? {
          canal: 'regem' as const,
          valor: balcaoNovo.valor,
          frase: `preço no balcão ${reais(doisDecimais(p.precoVenda))} → ${reais(balcaoNovo.valor)}${
            cardapioFicaIgual ? ' (o cardápio digital, igual ao balcão, vai junto)' : ''
          }`,
        }
      : null;
    const precoDoCardapio = cardapioNovo
      ? {
          canal: 'cardapio' as const,
          valor: cardapioNovo.valor,
          frase: `preço no cardápio digital ${temValor(p.precoCardapio) ? reais(doisDecimais(p.precoCardapio)) : 'igual ao balcão'} → ${
            cardapioNovo.valor === null ? 'igual ao balcão' : reais(cardapioNovo.valor)
          }`,
        }
      : null;
    // A ordem das duas gravações: a promoção se mede contra o preço do cardápio digital (o próprio ou o do balcão) e o servidor
    // confere a cada passo — o cardápio com preço novo vai ANTES do balcão; o cardápio esvaziado, DEPOIS (o balcão novo já vale).
    const ordem = precoDoCardapio && precoDoCardapio.valor !== null ? [precoDoCardapio, precoDoBalcao] : [precoDoBalcao, precoDoCardapio];
    for (const x of ordem) {
      if (!x) continue;
      precos.push({ canal: x.canal, valor: x.valor });
      regem.push(x.frase);
    }
  }
  if (e.pausaRegem !== pausaNoRegem(p).pausado) {
    pausas.push({ canal: 'regem', pausado: e.pausaRegem });
    regem.push(e.pausaRegem ? 'pausado no balcão e no cardápio digital' : 'volta ao balcão e ao cardápio digital');
  }

  if (ctx.comIfood) {
    const liga = !!cod;
    if (e.noIfood !== (p.noIfood === true)) {
      patch.noIfood = e.noIfood;
      if (liga) ifoodVai.push(e.noIfood ? 'entra no cardápio do iFood: vão o preço e a situação' : 'sai do cardápio do iFood: o item lá fica pausado');
    }
    if (ctx.podeMudarPreco) {
      const r = precoDigitado(e.precoIfood, true);
      if ('erro' in r) erros.push(`Preço no iFood: ${r.erro}`);
      else if (r.valor !== doisDecimais(p.precoIfood)) {
        precos.push({ canal: 'ifood', valor: r.valor });
        if (!e.noIfood || !liga) regem.push(`preço no iFood ${reais(doisDecimais(p.precoIfood))} → ${reais(r.valor)} (guardado)`);
        else if (r.valor === null) ifoodAtencao.push('preço em branco: o Regem deixa de mexer no preço de lá');
        else ifoodVai.push(`preço ${deAte(p.precoIfood, r.valor)}`);
      }
    }
    if (e.noIfood && e.pausaIfood !== pausadoNoIfood(p)) {
      pausas.push({ canal: 'ifood', pausado: e.pausaIfood });
      if (liga) ifoodVai.push(e.pausaIfood ? 'pausa' : 'reativa');
      if (!e.pausaIfood && esgotado(p)) ifoodAtencao.push('esgotado pelo estoque: segue pausado no iFood até o estoque voltar');
    }
    if (e.noIfood) {
      if (!liga) ifoodAtencao.push('sem código PDV: nada vai ao iFood (é pelo código que o item se liga)');
      else if (p.noIfood === true) {
        // R3 F1b (Orzuni 1.2.0): o código, o nome e a descrição vão ao iFood — a troca do código sai antes do resto.
        if ('codigo' in patch && codAntes) ifoodVai.unshift(`troca o código ${codAntes} → ${cod}`);
        const vaiNome = 'nome' in patch;
        const vaiDesc = 'descricao' in patch;
        if (vaiNome || vaiDesc) ifoodVai.push(vaiNome && vaiDesc ? 'nome e descrição' : vaiNome ? 'nome' : 'descrição');
        if (vaiNome && nome.length > LIMITE_NOME_IFOOD) ifoodAtencao.push(`o iFood aceita nome até ${LIMITE_NOME_IFOOD} caracteres: o nome não vai`);
        if (vaiDesc && desc.length > LIMITE_DESCRICAO_IFOOD)
          ifoodAtencao.push(`o iFood aceita descrição até ${LIMITE_DESCRICAO_IFOOD} caracteres: a descrição não vai`);
      } else if ('nome' in patch || 'descricao' in patch) {
        // Entrar no iFood não sobrescreve o cadastro de lá (o item já existe no Gestor de Pedidos com o nome dele).
        ifoodAtencao.push('ao entrar no iFood, o nome e a descrição de lá ficam como estão');
      }
      if (liga && 'imagemRef' in patch) ifoodAtencao.push('a foto no iFood muda no Gestor de Pedidos');
    }
  }

  // A 99 (R3 F2): o preço, a situação, o nome e a descrição vão na hora, item a item, pelo código PDV.
  if (ctx.com99) {
    const liga = !!cod;
    if (e.na99 !== (p.na99 === true)) {
      patch.na99 = e.na99;
      if (liga) n99Vai.push(e.na99 ? 'entra no cardápio da 99: vão o preço e a situação' : 'sai do cardápio da 99: o item lá fica pausado');
    }
    if (ctx.podeMudarPreco) {
      const r = precoDigitado(e.preco99, true);
      if ('erro' in r) erros.push(`Preço na 99: ${r.erro}`);
      else if (r.valor !== doisDecimais(p.preco99)) {
        precos.push({ canal: '99food', valor: r.valor });
        if (!e.na99 || !liga) regem.push(`preço na 99 ${reais(doisDecimais(p.preco99))} → ${reais(r.valor)} (guardado)`);
        else if (r.valor === null) n99Atencao.push('preço em branco: o Regem deixa de mexer no preço de lá');
        else n99Vai.push(`preço ${deAte(p.preco99, r.valor)}`);
      }
    }
    if (e.na99 && e.pausa99 !== pausadoNa99(p)) {
      pausas.push({ canal: '99food', pausado: e.pausa99 });
      if (liga) n99Vai.push(e.pausa99 ? 'pausa' : 'reativa');
      if (!e.pausa99 && esgotado(p)) n99Atencao.push('esgotado pelo estoque: segue pausado na 99 até o estoque voltar');
    }
    if (e.na99) {
      if (!liga) n99Atencao.push('sem código PDV: nada vai à 99 (é pelo código que o item se liga)');
      else if (p.na99 === true && 'codigo' in patch && codAntes) {
        // A 99 não troca o código de um item (o `app_item_id` é fixo): o código novo liga a outro item de lá.
        n99Atencao.push(`a 99 não troca o código de um item: com o código ${cod}, o produto passa a ligar ao item da 99 que tem esse código`);
        if ('nome' in patch || 'descricao' in patch) n99Atencao.push('com o código novo, o nome e a descrição de lá ficam como estão');
      } else if (p.na99 === true) {
        const vaiNome = 'nome' in patch;
        const vaiDesc = 'descricao' in patch;
        if (vaiNome || vaiDesc) n99Vai.push(vaiNome && vaiDesc ? 'nome e descrição' : vaiNome ? 'nome' : 'descrição');
        if (vaiNome && nome.length > LIMITE_NOME_99) n99Atencao.push(`a 99 aceita nome até ${LIMITE_NOME_99} caracteres: o nome não vai`);
        if (vaiDesc && desc.length > LIMITE_DESCRICAO_99) n99Atencao.push(`a 99 aceita descrição até ${LIMITE_DESCRICAO_99} caracteres: a descrição não vai`);
      } else if ('nome' in patch || 'descricao' in patch) {
        n99Atencao.push('ao entrar na 99, o nome e a descrição de lá ficam como estão');
      }
      if (liga && 'imagemRef' in patch) n99Atencao.push('a foto da 99 não muda pelo Regem ainda');
    }
  }

  // O totem (TT-10): segue o Regem no nome, na descrição e no preço de venda, pelo código PDV; a foto e a categoria do totem
  // são do painel do GoGeM. O que vai, o Regem publica ao salvar (TT-3).
  let totem: PlanoDaEdicao['totem'] = null;
  let publicaNoTotem = false;
  if (ctx.comTotem) {
    if (!cod) totem = { vai: [], atencao: ['não vai: o produto não tem código PDV (é pelo código que o totem liga o produto)'], nada: null };
    else {
      const vai: string[] = [];
      const atencao: string[] = [];
      if ('nome' in patch) vai.push('o nome');
      if ('descricao' in patch) vai.push('a descrição');
      const precoNovo = precos.find((x) => x.canal === 'regem');
      if (precoNovo) vai.push(`o preço ${deAte(p.precoVenda, precoNovo.valor)}`);
      if ('codigo' in patch && codAntes) atencao.push(`o totem liga o produto pelo código: com o código ${cod}, confira o produto no painel do GoGeM`);
      if ('imagemRef' in patch) atencao.push('a foto do totem muda no painel do GoGeM');
      if ('categoriaId' in patch) atencao.push('a categoria do totem muda no painel do GoGeM');
      publicaNoTotem = vai.length > 0;
      totem = {
        vai,
        atencao,
        nada: vai.length ? null : 'nada muda no totem (vão o nome, a descrição e o preço de venda; a foto e a categoria do totem são do painel do GoGeM)',
      };
    }
  }
  const tv = ctx.comTv ? 'nada muda na TV: ela recebe só "à venda / esgotado"; o nome e o preço da TV são do painel do RegeMBoard' : null;

  const mudou = Object.keys(patch).length > 0 || precos.length > 0 || pausas.length > 0;
  return { erros, regem, ifoodVai, ifoodAtencao, n99Vai, n99Atencao, totem, tv, publicaNoTotem, mudou, patch, precos, pausas };
}

/**
 * Os produtos agrupados por categoria, na ordem do cardápio (a `ordem` da categoria; depois o nome); "Sem categoria" por
 * último (produto sem categoria ou com uma que não existe mais). Dentro do grupo, por nome.
 * "Também aparece em" (mig 610): o produto entra também em cada categoria extra que existe — o MESMO objeto, sem cópia (o
 * preço e a pausa de uma linha são os das outras). Uma passada pelos produtos (não um `filter` por categoria).
 */
export function agruparPorCategoria<T extends ProdutoDaGestao>(produtos: T[], categorias: CategoriaDaGestao[]): { id: string; nome: string; produtos: T[] }[] {
  const ordem = [...categorias].sort((a, b) => (a.ordem ?? 9999) - (b.ordem ?? 9999) || a.nome.localeCompare(b.nome, 'pt-BR'));
  const existe = new Set(ordem.map((c) => c.id));
  const porNome = (a: T, b: T) => a.nome.localeCompare(b.nome, 'pt-BR');
  const porCategoria = new Map<string, T[]>();
  const sem: T[] = [];
  const por = (c: string, p: T) => {
    const lista = porCategoria.get(c);
    if (lista) lista.push(p);
    else porCategoria.set(c, [p]);
  };
  for (const p of produtos) {
    const principal = p.categoriaId && existe.has(p.categoriaId) ? p.categoriaId : null;
    if (principal) por(principal, p);
    else sem.push(p);
    const extras = Array.isArray(p.categoriasExtras) ? p.categoriasExtras : [];
    extras.forEach((c, i) => {
      if (c !== principal && existe.has(c) && extras.indexOf(c) === i) por(c, p);
    });
  }
  const grupos = ordem
    .map((c) => ({ id: c.id, nome: c.nome, produtos: (porCategoria.get(c.id) ?? []).sort(porNome) }))
    .filter((g) => g.produtos.length > 0);
  if (sem.length) grupos.push({ id: '', nome: 'Sem categoria', produtos: sem.sort(porNome) });
  return grupos;
}

/** "Também aqui · principal: X" (mig 610): o nome da principal quando o produto está no grupo como categoria extra; senão null. */
export function principalSeTambemAqui(p: ProdutoDaGestao, grupoId: string, categorias: CategoriaDaGestao[]): string | null {
  if (!grupoId || grupoId === p.categoriaId) return null;
  if (!(Array.isArray(p.categoriasExtras) && p.categoriasExtras.includes(grupoId))) return null;
  return categorias.find((c) => c.id === p.categoriaId)?.nome ?? p.categoriaNome ?? 'outra categoria';
}

// ══ COMPLEMENTOS (R3, fase F3a; protótipo, "Produtos | Complementos") ═══════════════════════════════════════════════
// O complemento é a OPÇÃO do catálogo (Cadastros › Cardápio › Opções) dentro de um grupo (a etapa). O preço no Regem é
// POR GRUPO (o que o balcão e o cardápio digital cobram nele); nos apps é UM por código PDV, em todos os grupos. A pausa
// é por canal ('regem', 'ifood', '99food' em `canaisPausados`) e vale em todos os grupos; o "Em falta" (`esgotado`, do
// Cadastros) pausa em TODOS os canais. Opção sem código PDV é informativa: vai como observação, sem preço nem apps.

export type OpcaoDoGrupo = {
  opcaoId: string;
  nome: string;
  codigoPdv?: string | null;
  /** O preço NESTE grupo (Regem). */
  preco?: string | number | null;
  esgotado?: boolean;
  ativo?: boolean;
  canaisPausados?: unknown;
  precoIfood?: string | number | null;
  preco99?: string | number | null;
  imagemRef?: string | null;
};
export type GrupoDeComplementos = { id: string; nome: string; ativo?: boolean; produtos: { id: string; nome: string }[]; opcoes: OpcaoDoGrupo[] };

/** Opção sem código PDV: informativa (vai como observação, sem preço nem estoque, não liga aos apps). */
export const informativa = (o: Pick<OpcaoDoGrupo, 'codigoPdv'>) => !(o.codigoPdv ?? '').trim();

/** O complemento está pausado NESTE canal: pela pausa do canal ou pelo "Em falta" (todos os canais). */
export function opcaoPausadaNo(o: OpcaoDoGrupo, canal: 'regem' | 'ifood' | '99food'): boolean {
  return o.esgotado === true || canaisPausados(o).includes(canal);
}

/** Pausado em algum canal visível (o Regem sempre; o iFood e a 99 só com eles ligados). */
export function opcaoPausadaEmAlgumCanal(o: OpcaoDoGrupo, comIfood: boolean, com99 = false): boolean {
  return (
    opcaoPausadaNo(o, 'regem') ||
    (comIfood && !informativa(o) && opcaoPausadaNo(o, 'ifood')) ||
    (com99 && !informativa(o) && opcaoPausadaNo(o, '99food'))
  );
}

/** Com código e sem o preço do iFood (só com o iFood pelo Orzuni ligado): o Regem não manda preço nenhum. */
export const opcaoSemPrecoNoIfood = (o: OpcaoDoGrupo) => !informativa(o) && !temValor(o.precoIfood);
/** Com código e sem o preço da 99 (só com o preço e a pausa na 99 ligados): o Regem não muda o preço lá. */
export const opcaoSemPrecoNa99 = (o: OpcaoDoGrupo) => !informativa(o) && !temValor(o.preco99);

/** Os grupos em que a opção aparece (para a gaveta: o preço do Regem em cada um). */
export function gruposDaOpcao(grupos: GrupoDeComplementos[], opcaoId: string): { id: string; nome: string; preco: string | number | null | undefined }[] {
  return grupos.flatMap((g) => g.opcoes.filter((o) => o.opcaoId === opcaoId).map((o) => ({ id: g.id, nome: g.nome, preco: o.preco })));
}

export type EdicaoDaOpcao = {
  /** O preço digitado em cada grupo (grupoId → texto). */
  precos: Record<string, string>;
  precoIfood: string;
  pausaRegem: boolean;
  pausaIfood: boolean;
  preco99: string;
  pausa99: boolean;
};

export function edicaoInicialDaOpcao(o: OpcaoDoGrupo, grupos: { id: string; preco: string | number | null | undefined }[]): EdicaoDaOpcao {
  return {
    precos: Object.fromEntries(grupos.map((g) => [g.id, precoNoCampo(g.preco) || '0,00'])),
    precoIfood: precoNoCampo(o.precoIfood),
    pausaRegem: canaisPausados(o).includes('regem'),
    pausaIfood: canaisPausados(o).includes('ifood'),
    preco99: precoNoCampo(o.preco99),
    pausa99: canaisPausados(o).includes('99food'),
  };
}

/**
 * O preço do complemento digitado: zero VALE (grátis); vazio só onde vale ("o Regem não mexe", nos apps). Até 2 casas.
 * Devolve o valor com ponto (o que a API recebe) ou o erro para mostrar no campo.
 */
export function precoDoComplementoDigitado(texto: string, permiteVazio: boolean): { valor: string | null } | { erro: string } {
  const t = String(texto ?? '').replace(/R\$\s?/i, '').trim();
  if (!t) return permiteVazio ? { valor: null } : { erro: 'Digite o preço (0 para grátis), ex.: 4,50.' };
  const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^\d+(\.\d+)?$/.test(normal)) return { erro: 'Use só números, ex.: 4,50.' };
  const n = Number(normal);
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return { erro: 'Use no máximo 2 casas, ex.: 4,50.' };
  if (n > 999_999.99) return { erro: 'Preço alto demais: confira o valor.' };
  return { valor: n.toFixed(2) };
}

export type PlanoDaOpcao = {
  erros: string[];
  regem: string[];
  ifoodVai: string[];
  ifoodAtencao: string[];
  n99Vai: string[];
  n99Atencao: string[];
  mudou: boolean;
  /** As gravações, na ordem: os preços de cada grupo, o preço de cada app, as pausas. */
  precosGrupo: { grupoId: string; valor: string }[];
  precosApp: { canal: 'ifood' | '99food'; valor: string | null }[];
  pausas: { canal: 'regem' | 'ifood' | '99food'; pausado: boolean }[];
};

/**
 * O que salvar a gaveta do complemento faz — a mesma conta que a tela mostra em "Ao salvar" e que o salvar executa. Os
 * erros vêm ANTES de qualquer gravação (V86). O "Em falta" não muda aqui (é do Cadastros) e segue pausando tudo.
 */
export function analisarEdicaoDaOpcao(
  o: OpcaoDoGrupo,
  grupos: { id: string; nome: string; preco: string | number | null | undefined }[],
  e: EdicaoDaOpcao,
  ctx: { comIfood: boolean; com99?: boolean; podeMudarPreco: boolean },
): PlanoDaOpcao {
  const erros: string[] = [];
  const regem: string[] = [];
  const ifoodVai: string[] = [];
  const ifoodAtencao: string[] = [];
  const n99Vai: string[] = [];
  const n99Atencao: string[] = [];
  const precosGrupo: PlanoDaOpcao['precosGrupo'] = [];
  const precosApp: PlanoDaOpcao['precosApp'] = [];
  const pausas: PlanoDaOpcao['pausas'] = [];
  const liga = !informativa(o);

  if (ctx.podeMudarPreco && liga) {
    for (const g of grupos) {
      const r = precoDoComplementoDigitado(e.precos[g.id] ?? '', false);
      if ('erro' in r) erros.push(`Preço em "${g.nome}": ${r.erro}`);
      else if (r.valor !== doisDecimais(g.preco ?? 0)) {
        precosGrupo.push({ grupoId: g.id, valor: r.valor as string });
        regem.push(`preço em "${g.nome}" ${reais(doisDecimais(g.preco ?? 0))} → ${reais(r.valor)}`);
      }
    }
  }
  if (e.pausaRegem !== canaisPausados(o).includes('regem')) {
    pausas.push({ canal: 'regem', pausado: e.pausaRegem });
    regem.push(e.pausaRegem ? 'pausado no balcão e no cardápio digital, em todos os grupos' : 'volta ao balcão e ao cardápio digital');
    if (!e.pausaRegem && o.esgotado) regem.push('segue fora: está "Em falta" (Cadastros › Cardápio › Opções)');
  }
  if (ctx.comIfood && liga) {
    if (ctx.podeMudarPreco) {
      const r = precoDoComplementoDigitado(e.precoIfood, true);
      if ('erro' in r) erros.push(`Preço no iFood: ${r.erro}`);
      else if (r.valor !== doisDecimais(o.precoIfood)) {
        precosApp.push({ canal: 'ifood', valor: r.valor });
        if (r.valor === null) ifoodAtencao.push('preço em branco: o Regem deixa de mexer no preço de lá');
        else ifoodVai.push(`preço ${deAte(o.precoIfood, r.valor)}, em todos os grupos com o código ${o.codigoPdv}`);
      }
    }
    if (e.pausaIfood !== canaisPausados(o).includes('ifood')) {
      pausas.push({ canal: 'ifood', pausado: e.pausaIfood });
      ifoodVai.push(e.pausaIfood ? 'pausa' : 'reativa');
      if (!e.pausaIfood && o.esgotado) ifoodAtencao.push('está "Em falta": segue pausado no iFood');
    }
  }
  // A 99 (R3 F3b): o preço por código vai a CADA grupo da 99 que tem o complemento; a pausa, como a do item.
  if (ctx.com99 && liga) {
    if (ctx.podeMudarPreco) {
      const r = precoDoComplementoDigitado(e.preco99, true);
      if ('erro' in r) erros.push(`Preço na 99: ${r.erro}`);
      else if (r.valor !== doisDecimais(o.preco99)) {
        precosApp.push({ canal: '99food', valor: r.valor });
        if (r.valor === null) n99Atencao.push('preço em branco: o Regem deixa de mexer no preço de lá');
        else n99Vai.push(`preço ${deAte(o.preco99, r.valor)}, em cada grupo da 99 com o código ${o.codigoPdv}`);
      }
    }
    if (e.pausa99 !== canaisPausados(o).includes('99food')) {
      pausas.push({ canal: '99food', pausado: e.pausa99 });
      n99Vai.push(e.pausa99 ? 'pausa' : 'reativa');
      if (!e.pausa99 && o.esgotado) n99Atencao.push('está "Em falta": segue pausado na 99');
    }
  }
  const mudou = precosGrupo.length > 0 || precosApp.length > 0 || pausas.length > 0;
  return { erros, regem, ifoodVai, ifoodAtencao, n99Vai, n99Atencao, mudou, precosGrupo, precosApp, pausas };
}
