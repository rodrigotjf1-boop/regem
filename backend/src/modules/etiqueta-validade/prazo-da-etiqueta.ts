import { type AssuntoDaRegra, citarNorma, nomeDoEstadoDaNorma, normaDeFora, normaQueVem, numeroDaRegra } from '../cozinha/regras-da-cozinha';

// O PRAZO DA ETIQUETA CONTRA O MÁXIMO DO ESTADO DA LOJA (fase S2 da "Segurança dos alimentos"; protótipo
// `mockups/regem-seguranca-dos-alimentos.html`, SA-7: avisa na lista e na hora de imprimir, e não trava). A conta é uma só, para a lista,
// para a gaveta de gerar e para a tela do celular; o número da regra vem da tabela (`cozinha/regras-da-cozinha.ts`), nunca daqui.
//
// O QUE FICA DE FORA: a etiqueta com a data do lote ou do insumo, e o produto comprado pronto enquanto está fechado. Nesses, a data é a do
// fabricante, e a própria regra manda seguir a dele (Portaria CVS 3/2026, art. 44, começo).
//
// O TIPO DA COMIDA quem escolhe é a pessoa; o nome só sugere. Sem o tipo, a comparação é com a comida pronta, e a tela diz isso.
//
// "O PRAZO É DO FABRICANTE" vale para o número de dias que estava lá quando a pessoa disse. Mudou o número, a pergunta volta.

export const TIPOS_DE_COMIDA = ['pronta', 'maionese', 'moida', 'verdura', 'doce', 'peixe', 'peixe_cru', 'congelado'] as const;
export type TipoDeComida = (typeof TIPOS_DE_COMIDA)[number];
export const ehTipoDeComida = (v: unknown): v is TipoDeComida => (TIPOS_DE_COMIDA as readonly unknown[]).includes(v);

const TIPO: Readonly<Record<TipoDeComida, { nome: string; exemplo: string; dias: AssuntoDaRegra; graus: AssuntoDaRegra | null }>> = {
  pronta: { nome: 'Comida pronta', exemplo: 'Cozida ou montada na loja, e o que não está nos outros tipos', dias: 'etiqueta_pronta', graus: 'etiqueta_graus' },
  maionese: { nome: 'Maionese da casa', exemplo: 'A maionese e o que leva maionese', dias: 'etiqueta_maionese', graus: 'etiqueta_graus' },
  moida: { nome: 'Carne moída ou temperada crua', exemplo: 'Hambúrguer cru, almôndega, espeto, bife à rolê', dias: 'etiqueta_moida', graus: 'etiqueta_graus' },
  verdura: { nome: 'Verdura, fruta ou suco', exemplo: 'Já lavada, cortada ou descascada', dias: 'etiqueta_verdura', graus: 'etiqueta_graus_verdura' },
  doce: { nome: 'Doce ou sobremesa', exemplo: 'Bolo, pudim, recheio, preparação com leite', dias: 'etiqueta_doce', graus: 'etiqueta_graus' },
  peixe: { nome: 'Peixe cozido', exemplo: 'Peixe e frutos do mar depois de cozidos', dias: 'etiqueta_peixe', graus: 'etiqueta_graus_peixe' },
  peixe_cru: { nome: 'Peixe cru', exemplo: 'Peixe e frutos do mar ainda crus', dias: 'etiqueta_peixe_cru', graus: 'etiqueta_graus_peixe' },
  congelado: { nome: 'Congelado', exemplo: 'O que fica no freezer, a −18 °C ou menos', dias: 'congelado_dias', graus: null },
};
export const nomeDoTipo = (t: TipoDeComida): string => TIPO[t].nome;
/** A lista para a tela escolher, na ordem. */
export const OPCOES_DE_TIPO = TIPOS_DE_COMIDA.map((id) => ({ id, nome: TIPO[id].nome, exemplo: TIPO[id].exemplo }));

// ───────────────────────── o que está gravado ─────────────────────────

/** O uso da etiqueta: a data de quem está fechado (ou acabou de ser feito) e a de depois de aberto. */
export type UsoDaEtiqueta = 'fechado' | 'aberto';
/** A coluna `etiqueta` do produto e da ficha técnica (mig 628). */
export interface EtiquetaDoCadastro {
  tipo: TipoDeComida | null;
  /** Por quantos dias a pessoa disse que o prazo é o do fabricante, em cada uso. */
  fabricante: { fechado: number | null; aberto: number | null };
}

const dias = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 3650 ? n : null;
};
export function etiquetaGravada(v: unknown): EtiquetaDoCadastro {
  const d = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const f = (d.fabricante && typeof d.fabricante === 'object' ? d.fabricante : {}) as Record<string, unknown>;
  return { tipo: ehTipoDeComida(d.tipo) ? d.tipo : null, fabricante: { fechado: dias(f.fechado), aberto: dias(f.aberto) } };
}
/** O que vai para a coluna: vazio quando ninguém disse nada. */
export const etiquetaParaGravar = (e: EtiquetaDoCadastro): EtiquetaDoCadastro | null => (e.tipo === null && e.fabricante.fechado === null && e.fabricante.aberto === null ? null : e);

// ───────────────────────── o tipo que o nome sugere ─────────────────────────

const normal = (t: unknown): string =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const PEIXES = '(?:peixes?|pescad[oa]s?|salmao|atum|tilapias?|bacalhau|merluza|sardinhas?|namorado|robalo|camaro(?:es)?|camarao|lulas?|polvo|mariscos?|mexilhoes|ostras?|siri|caranguejo|frutos do mar)';
/** "Bolo de carne", "mousse de salmão": a palavra é de sobremesa, e a comida é salgada. Segue para as regras seguintes. */
const SALGADO =
  '(?! (?:salgad[oa]s?|de (?:carne|frango|batata(?! doce)|linguica|calabresa|bacon|presunto|palmito|espinafre|legumes|gorgonzola|peixe|pescada|atum|sardinha|bacalhau|camarao|salmao))\\b)';
/** Na ordem: o primeiro que casa responde. `null` = é comida pronta mesmo, e não o que o resto do nome lembra ("molho de tomate"). */
const PELO_NOME: readonly (readonly [RegExp, TipoDeComida | null])[] = [
  [/\bcongelad[oa]s?\b/, 'congelado'],
  [/\b(?:maioneses?|aioli|tartaro)\b/, 'maionese'],
  [/^(?:molhos?|sopas?|caldos?|cremes? de (?!confeiteiro)|pures?|paes|pao|massas?|arroz|feijao|farofas?) ?/, null],
  [new RegExp(`\\b(?:bolos?|pudim|pudins|mousses?|cheesecakes?|paves?)\\b${SALGADO}`), 'doce'],
  [/\b(?:brownies?|brigadeiros?|sobremesas?|chantilly|ganache|creme de confeiteiro|doce de leite|gelatinas?)\b/, 'doce'],
  [/(?<!\b(?:batata|erva|milho|pimenta) )\bdoces?\b/, 'doce'],
  [new RegExp(`\\b(?:sashimis?|sushis?|ceviche|tartar[e]?|poke)\\b|\\b${PEIXES}(?: \\w+){0,2} crus?\\b`), 'peixe_cru'],
  [new RegExp(`\\b${PEIXES}\\b`), 'peixe'],
  [/\b(?:carne moida|moid[oa]s?|almondegas?|[kq]uibes?|hamburguer(?:es)?|burgers?|blends?|smash|espet(?:os?|inhos?)|bifes? (?:a )?role)\b|\btemperad[oa]s? (?:e )?cru[as]?\b/, 'moida'],
  [/\b(?:alfaces?|rucula|agriao|couve|repolho|espinafre|cebolinha|salsinha|coentro|hortela|tomates?|pepinos?|cenouras?|beterrabas?|verduras?|legumes?|hortalicas?|saladas?|frutas?|morangos?|abacaxis?|mangas?|melancias?|melao|mamao|polpas?|sucos?|higienizad[oa]s?|descascad[oa]s?)\b/, 'verdura'],
];

/** O tipo que o nome sugere, ou nulo (a comida pronta). É só a sugestão: vale o que a pessoa escolhe. */
export function sugerirTipo(nome: unknown): TipoDeComida | null {
  const t = normal(nome);
  if (!t) return null;
  for (const [re, tipo] of PELO_NOME) if (re.test(t)) return tipo;
  return null;
}

// ───────────────────────── a conta ─────────────────────────

export interface LimiteDaEtiqueta {
  dias: number;
  /** Até quantos graus esse prazo vale; nulo no congelado. */
  graus: number | null;
  fonte: string;
  /** "São Paulo", ou nulo quando é o prazo nacional. */
  estado: string | null;
  /** O primeiro dia em que vale. */
  desde: string;
}

/** O máximo para este tipo de comida, no estado e no dia. Nulo = a regra que vale ali não dá esse prazo. */
export function limiteDaEtiqueta(tipo: TipoDeComida, uf: string | null, dia: string): LimiteDaEtiqueta | null {
  const n = numeroDaRegra(TIPO[tipo].dias, uf, dia);
  if (!n) return null;
  const g = TIPO[tipo].graus;
  return { dias: n.valor, graus: g ? (numeroDaRegra(g, uf, dia)?.valor ?? null) : null, fonte: citarNorma(n), estado: n.norma.uf ? nomeDoEstadoDaNorma(n.norma.uf) : null, desde: n.norma.desde };
}

/**
 * - 'sem_prazo': não há prazo cadastrado para este uso;
 * - 'fabricante': o prazo é o do fabricante (comprado pronto e fechado, ou a pessoa disse que este número é o dele);
 * - 'sem_limite': a regra que vale na loja não dá o prazo deste tipo;
 * - 'passou': maior do que o máximo de hoje;
 * - 'vai_passar': cabe hoje, e passa quando a regra do estado que já está marcada começar;
 * - 'dentro'.
 */
export type SituacaoDoPrazo = 'sem_prazo' | 'fabricante' | 'sem_limite' | 'passou' | 'vai_passar' | 'dentro';

export interface PrazoConferido {
  dias: number | null;
  /** O tipo usado na conta, e se ele foi escolhido ou é só o padrão. */
  tipo: TipoDeComida;
  presumido: boolean;
  situacao: SituacaoDoPrazo;
  limite: LimiteDaEtiqueta | null;
  /** O máximo que passa a valer quando a regra do estado começar, se for outro. */
  depois: LimiteDaEtiqueta | null;
  /** O prazo que o toque de "Mudar para N dias" grava: cabe hoje e continua cabendo quando a regra que vem começar. */
  mudarPara: number | null;
}

export interface PrazoAConferir {
  dias: number | null;
  uso: UsoDaEtiqueta;
  etiqueta: EtiquetaDoCadastro;
  uf: string | null;
  hoje: string;
  /** Produto comprado pronto (sem ficha, ligado a um item do estoque): fechado, a data é a do fabricante. */
  compradoPronto?: boolean;
}
export function conferirPrazo(p: PrazoAConferir): PrazoConferido {
  const tipo = p.etiqueta.tipo ?? 'pronta';
  const base = { dias: p.dias, tipo, presumido: p.etiqueta.tipo === null };
  const limite = limiteDaEtiqueta(tipo, p.uf, p.hoje);
  const vem = normaQueVem(p.uf, p.hoje);
  const noComeco = vem ? limiteDaEtiqueta(tipo, p.uf, vem.norma.desde) : null;
  const depois = noComeco && noComeco.dias !== limite?.dias ? noComeco : null;
  const com = (situacao: SituacaoDoPrazo, mudarPara: number | null = null): PrazoConferido => ({ ...base, situacao, limite, depois, mudarPara });
  if (p.dias === null) return com('sem_prazo');
  if ((p.compradoPronto && p.uso === 'fechado') || p.etiqueta.fabricante[p.uso] === p.dias) return com('fabricante');
  const cabe = Math.min(limite?.dias ?? Infinity, depois?.dias ?? Infinity);
  if (limite && p.dias > limite.dias) return com('passou', cabe);
  if (depois && p.dias > depois.dias) return com('vai_passar', cabe);
  return com(limite || depois ? 'dentro' : 'sem_limite');
}
/** Pede a atenção de alguém (a lista conta, e a hora de imprimir avisa). */
export const prazoPedeAtencao = (c: Pick<PrazoConferido, 'situacao'>): boolean => c.situacao === 'passou' || c.situacao === 'vai_passar';

// ───────────────────────── os textos ─────────────────────────

const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const ddmmaaaa = (dia: string) => `${ddmm(dia)}/${dia.slice(0, 4)}`;
export const emDias = (n: number): string => (n === 1 ? '1 dia' : `${n} dias`);

/** "Hoje, 5 dias. O máximo é 3." — a linha da lista. */
export function textoDoPrazo(c: PrazoConferido): string {
  if (c.dias === null) return 'Sem prazo cadastrado.';
  const hoje = `Hoje, ${emDias(c.dias)}.`;
  if (c.situacao === 'fabricante') return `${hoje} É o prazo do fabricante.`;
  if (c.situacao === 'sem_limite') return `${hoje} A regra nacional não diz o prazo do ${nomeDoTipo(c.tipo).toLowerCase()}: siga o do fabricante.`;
  const maximo = c.situacao === 'vai_passar' ? `O máximo será ${c.depois!.dias}, a partir de ${ddmm(c.depois!.desde)}.` : `O máximo é ${(c.limite ?? c.depois)!.dias}.`;
  return `${hoje} ${maximo}${c.presumido ? ' Comparei com comida pronta, porque o tipo não foi escolhido.' : ''}`;
}

/** De onde vem o máximo que a troca grava: "O máximo em São Paulo, a até 4 °C" (com o dia em que começa, se ainda não vale). */
export function textoDoMaximo(c: PrazoConferido): string | null {
  const l = c.mudarPara === null ? null : c.depois?.dias === c.mudarPara ? c.depois : c.limite;
  if (!l) return null;
  return `O máximo ${l.estado ? `em ${l.estado}` : 'nacional'}${l.graus === null ? '' : `, a até ${l.graus} °C`}${l === c.depois ? `, a partir de ${ddmmaaaa(l.desde)}` : ''}`;
}
export const DICA_DA_TROCA = 'As que já estão coladas não mudam. Confira o que está na geladeira. Se o fabricante der outro prazo, vale o dele.';

/** O aviso da hora de imprimir. Nunca impede: a pessoa muda o prazo, diz que é o do fabricante ou imprime assim mesmo. */
export function avisoAoImprimir(c: PrazoConferido): string | null {
  if (!prazoPedeAtencao(c) || c.dias === null) return null;
  const l = (c.situacao === 'passou' ? c.limite : c.depois)!;
  const onde = l.estado ? `de ${l.estado}` : 'nacional';
  const quando = c.situacao === 'passou' ? `é de ${emDias(l.dias)}` : `passa a ser de ${emDias(l.dias)} em ${ddmmaaaa(l.desde)}`;
  return `Esta etiqueta sai com ${emDias(c.dias)}. O máximo ${onde} para ${nomeDoTipo(c.tipo).toLowerCase()} ${quando}.${c.presumido ? ' O tipo da comida não foi escolhido: comparei com comida pronta.' : ''}`;
}

/** Houve um número da regra com que comparar. */
const comparouPrazo = (c: PrazoConferido): boolean => c.situacao === 'passou' || c.situacao === 'vai_passar' || c.situacao === 'dentro';
/** As normas dos números com que se comparou, a que vale hoje e a que vem. */
export const fontesDosPrazos = (conferidos: readonly PrazoConferido[]): string[] => [
  ...new Set(conferidos.filter(comparouPrazo).flatMap((c) => [c.limite?.fonte, c.depois?.fonte]).filter((f): f is string => !!f)),
];

/** Um prazo como a tela mostra, na lista e na gaveta de gerar: tudo em texto, e nenhuma conta fica para ela. */
export interface LinhaDoPrazo {
  uso: UsoDaEtiqueta;
  dias: number | null;
  situacao: SituacaoDoPrazo;
  pedeAtencao: boolean;
  /** O tipo que a pessoa escolheu; nulo = ninguém escolheu, e a conta foi com a comida pronta. */
  tipo: TipoDeComida | null;
  /** O que o nome lembra, enquanto ninguém escolheu. `passa` = nesse tipo, o prazo passaria do máximo. */
  sugestao: { tipo: TipoDeComida; texto: string; passa: boolean } | null;
  texto: string;
  /** O prazo que "Mudar para N dias" grava, e de onde vem o máximo. */
  mudarPara: number | null;
  maximo: string | null;
  /** O aviso da hora de imprimir; nulo = não há o que avisar. */
  aviso: string | null;
  /** A norma do máximo que a tela mostra. */
  regra: string | null;
  /** Por que a data é a do fabricante: comprado pronto e ainda fechado, ou porque a pessoa disse que este número é o dele. */
  doFabricante: 'comprado_pronto' | 'dito' | null;
}
export function linhaDoPrazo(nome: string, p: PrazoAConferir): { conferido: PrazoConferido; linha: LinhaDoPrazo } {
  const c = conferirPrazo(p);
  const usado = c.situacao === 'vai_passar' || !c.limite ? c.depois : c.limite;
  const lembra = c.presumido && c.situacao !== 'sem_prazo' && c.situacao !== 'fabricante' ? sugerirTipo(nome) : null;
  let sugestao: LinhaDoPrazo['sugestao'] = null;
  if (lembra) {
    const seFosse = conferirPrazo({ ...p, etiqueta: { ...p.etiqueta, tipo: lembra } });
    const l = seFosse.situacao === 'vai_passar' || !seFosse.limite ? seFosse.depois : seFosse.limite;
    const quanto = !l
      ? ' Nesse tipo, siga o prazo do fabricante.'
      : l === seFosse.depois
        ? ` Nesse tipo, o máximo será ${l.dias}, a partir de ${ddmm(l.desde)}.`
        : l.dias !== usado?.dias
          ? ` Nesse tipo, o máximo é ${l.dias}.`
          : '';
    sugestao = { tipo: lembra, texto: `Parece ${nomeDoTipo(lembra).toLowerCase()}.${quanto}`, passa: prazoPedeAtencao(seFosse) };
  }
  return {
    conferido: c,
    linha: {
      uso: p.uso,
      dias: c.dias,
      situacao: c.situacao,
      pedeAtencao: prazoPedeAtencao(c),
      tipo: p.etiqueta.tipo,
      sugestao,
      texto: textoDoPrazo(c),
      mudarPara: c.mudarPara,
      maximo: textoDoMaximo(c),
      aviso: avisoAoImprimir(c),
      regra: comparouPrazo(c) ? ((c.mudarPara !== null && c.depois?.dias === c.mudarPara ? c.depois : usado)?.fonte ?? null) : null,
      doFabricante: c.situacao !== 'fabricante' ? null : p.compradoPronto && p.uso === 'fechado' ? 'comprado_pronto' : 'dito',
    },
  };
}

/** A frase no alto da lista: quantas passam, do que, e o que o Regem não sabe daquela loja. */
export function faixaDaEtiqueta(conferidos: readonly PrazoConferido[], uf: string | null, hoje: string): { tom: 'atencao' | 'ok' | 'neutro'; texto: string; aviso: string | null } {
  const comPrazo = conferidos.filter((c) => c.situacao !== 'sem_prazo');
  const passou = comPrazo.filter((c) => c.situacao === 'passou').length;
  const vai = comPrazo.filter((c) => c.situacao === 'vai_passar').length;
  const vem = normaQueVem(uf, hoje);
  const limite = limiteDaEtiqueta('pronta', uf, hoje);
  const fora = normaDeFora(uf, hoje);
  const aviso = !uf
    ? 'Não sei o estado desta loja. Comparei com o prazo nacional.'
    : fora
      ? `A regra de ${nomeDoEstadoDaNorma(uf)} que vale até ${ddmmaaaa(fora.ate)} (${fora.nome}) não está aqui. Até lá, comparei com o prazo nacional e com a regra nova.`
      : null;
  const total = comPrazo.length;
  if (!total) return { tom: 'neutro', texto: 'Nenhum prazo cadastrado para conferir.', aviso };
  const doQue = limite?.estado ? `do que ${limite.estado} deixa` : `do que o prazo nacional, de até ${emDias(limite?.dias ?? 0)}`;
  const partes: string[] = [];
  if (passou) partes.push(`${passou} de ${total} ${passou === 1 ? 'sai' : 'saem'} com prazo maior ${doQue}.`);
  if (vai && vem)
    partes.push(
      `${passou ? `Outra${vai === 1 ? '' : 's'} ${vai}` : `${vai} de ${total}`} ${vai === 1 ? 'passa' : 'passam'} do prazo de ${nomeDoEstadoDaNorma(uf!)} a partir de ${ddmm(vem.norma.desde)}.`,
    );
  if (partes.length) return { tom: 'atencao', texto: partes.join(' '), aviso };
  const dentro = limite?.estado ? `do prazo de ${limite.estado}` : `do prazo nacional, de até ${emDias(limite?.dias ?? 0)}`;
  return { tom: 'ok', texto: total === 1 ? `A única está dentro ${dentro}.` : `As ${total} estão dentro ${dentro}.`, aviso };
}
