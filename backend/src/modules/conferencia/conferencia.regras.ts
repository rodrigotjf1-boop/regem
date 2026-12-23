/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * "CONFERIR COM OS APPS" (R3 F4a; mig 405) — as regras puras: o cardápio de cada app no formato do Regem, a comparação pelo
 * código PDV com as situações do protótipo (`mockups/regem-conciliacao-ifood.html`, "Conferir com os apps") e quando ler.
 * Nada aqui fala com banco ou rede: o serviço lê, estas funções decidem.
 */

export const CANAIS_CONFERIDOS = ['ifood', '99food'] as const;
export type CanalConferido = (typeof CANAIS_CONFERIDOS)[number];
export const ehCanalConferido = (v: unknown): v is CanalConferido => v === 'ifood' || v === '99food';

export type TipoConferido = 'item' | 'opcao';
export const ehTipoConferido = (v: unknown): v is TipoConferido => v === 'item' || v === 'opcao';

/** Uma leitura automática por dia, no máximo (regra do protótipo: nada de leitura de minuto em minuto). */
export const LEITURA_AUTOMATICA_HORAS = 24;
/** A leitura que falhou espera isto antes de a tela tentar sozinha de novo (o botão tenta na hora). */
export const ESPERA_DEPOIS_DO_ERRO_MIN = 15;
/** "Ler agora" logo depois de uma leitura: devolve a que acabou de chegar (dois cliques, duas telas). */
export const LIDO_HA_POUCO_SEG = 30;
/** A vez de quem lê vence nisto (o processo morreu no meio da leitura). */
export const VEZ_DE_LER_VENCE_MIN = 2;

/** Um item ou uma opção do app, já no formato do Regem — o que a leitura guarda (sem foto, sem segredo). */
export type DoApp = {
  /** O id dentro do app: a opção do iFood (id da opção), o item da 99 (`app_item_id`); item do iFood: a posição. */
  id: string;
  /** O código PDV no app (`null` = sem código). Na 99 é o `app_item_id`. */
  pdv: string | null;
  nome: string;
  /** A categoria (item) ou os grupos de complemento em que a opção aparece. */
  grupos: string[];
  /** Em reais. A opção da 99 tem um preço por grupo; o item, um só. */
  precos: number[];
  /** iFood: o "de" da promoção de/por (o preço é o "por"). */
  promoDe: number | null;
  pausado: boolean;
  /** A foto no app (R3 F6): `imagem` no Orzuni, `head_img` na 99; `null` = sem foto lá; ausente = leitura de antes da F6. */
  imagem?: string | null;
};
export type LeituraDoApp = { itens: DoApp[]; opcoes: DoApp[] };
const foto = (v: unknown): string | null => {
  const s = texto(v);
  return /^https?:\/\//i.test(s) ? s : null;
};

/** O lado do Regem: o produto (item) ou a opção, com o preço daquele app. */
export type DoRegem = {
  id: string;
  nome: string;
  codigo: string | null;
  /** O preço do app no Regem (`preco_ifood` / `preco_99`); `null` = em branco (o Regem não mexe no preço de lá). */
  preco: number | null;
  /** "Está no iFood" / "Está na 99" (só o produto; a opção não tem). */
  marcado: boolean;
  ativo: boolean;
  /** Esgotado pelo estoque nesta loja (só o produto): o diálogo do "Marcar" avisa que nada vai ao app agora. */
  esgotado?: boolean;
};

export type Situacao = 'soApp' | 'semMarca' | 'soRegem' | 'preco' | 'naoLiga' | 'igual' | 'ignorada';
export type Motivo =
  | 'semCodigo'
  | 'repetidoNoApp'
  | 'repetidoNoRegem'
  | 'semCodigoNoRegem'
  | 'semPrecoNoRegem'
  | 'precoDiferente'
  | 'precosDiferentesNosGrupos'
  // O app não informou o preço: não há com o que comparar (INT-R1-24) — nunca "igual".
  | 'semPrecoNoApp'
  // Na 99 com o id do produto (exportado sem código PDV, antes do INT-R1-17): o pedido acha o produto, mas o preço e a
  // pausa (que andam pelo código) não chegam lá.
  | 'publicadoPeloId'
  // "Sem a marca" com o produto inativo no Regem: fica de fora da marcação (o envio ao app não olha o `ativo` — marcar
  // faria a próxima mudança reativar o item lá).
  | 'inativoNoRegem'
  | null;

export type Linha = {
  /**
   * A chave do "Ignorar" (estável entre leituras, uma por linha — `chavesDasLinhas`, com cada pedaço escapado): `pdv:<código>`,
   * `pdv:<código>|<nome>` (a opção, e o item cujo código + nome é uma linha só) ou `pdv:<código>|<nome>|<categoria>` (o item
   * duplicado no app, na mesma categoria), `app:<id>`, `nome:<categoria>|<nome>`, `regem:<id>`. A linha AMBÍGUA (`ambigua`) leva
   * `<chave>#1`, `#2`… só para a lista — não se ignora. A linha ignorada só por uma chave de antes leva a chave gravada.
   */
  chave: string;
  /** INT-R1-42: a origem não deixa distinguir esta linha de outra da mesma leitura — não se ignora (a loja dá um código no app). */
  ambigua?: true;
  /**
   * Mig 610, revisão 2: as OUTRAS chaves gravadas que também escondem a linha (a juntada, ignorada antes por categoria, quando
   * cada aparição era uma linha). O "Desfazer" tira todas — só o serviço lê; a tela não precisa.
   */
  outrasChavesDoIgnorar?: string[];
  tipo: TipoConferido;
  /** O nome no app (ou no Regem, na linha "só no Regem"). */
  nome: string;
  pdv: string | null;
  grupos: string[];
  /** Os preços distintos no app, em reais (vazio na linha "só no Regem"). */
  precos: number[];
  promoDe: number | null;
  /** Pausado no app (`null` na linha "só no Regem"). */
  pausado: boolean | null;
  /** A foto no app (R3 F6); `null` = sem foto lá; ausente = leitura de antes da F6 ou linha "só no Regem". */
  imagem?: string | null;
  regem: { id: string; nome: string; preco: number | null; ativo: boolean; esgotado?: boolean } | null;
  /** Na 99, o item sem código liga pelo id do produto (o "Exportar catálogo" manda o id quando falta o código). */
  ligaPeloId: boolean;
  situacao: Situacao;
  /** O porquê da situação, quando não é "igual" (a tela escreve a frase). Linha ignorada guarda o motivo de antes. */
  motivo: Motivo;
  /** Os outros nomes com o mesmo código (código repetido). */
  outros: string[];
};

// ── ler os apps ─────────────────────────────────────────────────────────────────────────────────────────────

const texto = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const codigoDe = (v: unknown): string | null => {
  const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : texto(v);
  return s ? s : null;
};
const numero = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const duasCasas = (n: number) => Math.round(n * 100) / 100;
const centavos = (n: number) => Math.round(n * 100);

/** Para comparar nomes: sem acento, sem caixa, espaços juntados. */
export function normalizar(nome: string): string {
  return nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const pausadoNoIfood = (s: unknown) => s === 'pausado' || s === 'UNAVAILABLE';

/**
 * O cardápio do iFood pelo Orzuni (`cardapio_listar` → `{ itens }`; `complementos_listar` → `{ grupos }`, contrato em
 * `Orzuni/docs/porta-mcp.md`, "Saída das leituras"). A MESMA opção (mesmo código e mesmo nome) em vários grupos vira uma
 * linha só, com os grupos e os preços dela — no iFood o preço do complemento é um por código (R2b). `null` = a resposta não
 * tem a lista (o serviço trata como falha da leitura).
 */
export function leituraDoIfood(cardapio: unknown, complementos: unknown): LeituraDoApp | null {
  const brutos = (cardapio as any)?.itens;
  const grupos = (complementos as any)?.grupos;
  if (!Array.isArray(brutos) || !Array.isArray(grupos)) return null;
  const itens: DoApp[] = brutos.map((it: any, i: number) => {
    const preco = numero(it?.preco);
    const de = numero(it?.promo?.de);
    const categoria = texto(it?.categoria);
    return {
      id: `i${numero(it?.ordem) ?? i}`,
      pdv: codigoDe(it?.pdv),
      nome: texto(it?.nome) || 'Sem nome',
      grupos: categoria ? [categoria] : [],
      precos: preco == null ? [] : [duasCasas(preco)],
      promoDe: de == null ? null : duasCasas(de),
      pausado: pausadoNoIfood(it?.status),
      imagem: foto(it?.imagem),
    };
  });
  const porChave = new Map<string, DoApp>();
  for (const g of grupos) {
    const grupo = texto(g?.nome);
    for (const o of Array.isArray(g?.opcoes) ? g.opcoes : []) {
      const pdv = codigoDe(o?.pdv);
      const nome = texto(o?.nome) || 'Sem nome';
      const id = codigoDe(o?.id) ?? `${grupo}|${nome}`;
      const chave = pdv ? `${pdv}\u0000${normalizar(nome)}` : `id\u0000${id}`;
      const preco = numero(o?.preco);
      const ja = porChave.get(chave);
      if (ja) {
        if (grupo && !ja.grupos.includes(grupo)) ja.grupos.push(grupo);
        if (preco != null) ja.precos.push(duasCasas(preco));
        ja.pausado = ja.pausado || pausadoNoIfood(o?.status);
        ja.imagem = ja.imagem ?? foto(o?.imagem);
        continue;
      }
      porChave.set(chave, {
        id,
        pdv,
        nome,
        grupos: grupo ? [grupo] : [],
        precos: preco == null ? [] : [duasCasas(preco)],
        promoDe: null,
        pausado: pausadoNoIfood(o?.status),
        imagem: foto(o?.imagem),
      });
    }
  }
  return { itens, opcoes: [...porChave.values()] };
}

/**
 * O cardápio da 99 (doc 1961 `GET /v3/item/item/list`, o `data`): preços em CENTAVOS; `status` 1 = disponível, 2 =
 * indisponível. Na 99 o complemento é um item (com "vende separado" falso) que entra nos grupos com um preço por grupo
 * (`modifier_groups[].app_mg_items`): vira OPÇÃO, com cada grupo e o preço dela ali. O item vendido sozinho
 * (`is_sold_separately` verdadeiro, ou ausente) é ITEM — e se ele também está num grupo, aparece nas duas listas (no
 * Regem são o produto e a opção, cada um com o seu código). O item fora de qualquer grupo e que não se vende sozinho fica
 * nas opções sem grupo.
 */
export function leituraDa99(data: unknown): LeituraDoApp | null {
  const d = data as any;
  if (!Array.isArray(d?.items)) return null;
  const categoria = new Map<string, string>();
  for (const c of Array.isArray(d?.categories) ? d.categories : []) {
    const nome = texto(c?.category_name);
    for (const id of Array.isArray(c?.app_item_ids) ? c.app_item_ids : []) {
      const k = codigoDe(id);
      if (k && nome && !categoria.has(k)) categoria.set(k, nome);
    }
  }
  const emGrupos = new Map<string, { grupos: string[]; precos: number[] }>();
  for (const g of Array.isArray(d?.modifier_groups) ? d.modifier_groups : []) {
    const grupo = texto(g?.modifier_group_name);
    for (const mi of Array.isArray(g?.app_mg_items) ? g.app_mg_items : []) {
      const k = codigoDe(mi?.app_item_id);
      if (!k) continue;
      const e = emGrupos.get(k) ?? { grupos: [], precos: [] };
      if (grupo && !e.grupos.includes(grupo)) e.grupos.push(grupo);
      const p = numero(mi?.price);
      if (p != null) e.precos.push(duasCasas(p / 100));
      emGrupos.set(k, e);
    }
  }
  const itens: DoApp[] = [];
  const opcoes: DoApp[] = [];
  for (const it of d.items as any[]) {
    const id = codigoDe(it?.app_item_id);
    if (!id) continue;
    const preco = numero(it?.price);
    const base = {
      id,
      pdv: id,
      nome: texto(it?.item_name) || 'Sem nome',
      promoDe: null,
      pausado: numero(it?.status) === 2,
      imagem: foto(it?.head_img),
    };
    const sozinho = it?.is_sold_separately !== false;
    if (sozinho) {
      const cat = categoria.get(id);
      itens.push({ ...base, grupos: cat ? [cat] : [], precos: preco == null ? [] : [duasCasas(preco / 100)] });
    }
    const g = emGrupos.get(id);
    if (g) opcoes.push({ ...base, grupos: g.grupos, precos: g.precos.length ? g.precos : preco == null ? [] : [duasCasas(preco / 100)] });
    else if (!sozinho) opcoes.push({ ...base, grupos: [], precos: preco == null ? [] : [duasCasas(preco / 100)] });
  }
  return { itens, opcoes };
}

// ── comparar ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A chave do "Ignorar" de cada linha do app (INT-R1-42, auditoria de Integrações, rodada 1 refeita, 03/12/2026). Antes o item
 * sem código PDV era `nome:<nome>`: dois "Combo" sem código, em categorias diferentes (R$ 24 e R$ 32), tinham a MESMA chave, e
 * ignorar um escondia os dois; o item de código repetido com o mesmo nome em duas categorias, igual. A leitura do iFood pelo
 * Orzuni (`cardapio_listar`, `Orzuni/docs/porta-mcp.md` › "Saída das leituras") não traz o id do item no iFood — só `pdv`,
 * `nome`, `categoria` e `ordem` (a posição, que muda) —, então o que a origem dá de estável é a categoria com o nome:
 *   - item sem código: `nome:<categoria>|<nome>`; item de código repetido: `pdv:<código>|<nome>|<categoria>`;
 *   - a opção sem código segue `app:<id da opção>` (o `optionId`, estável); o resto não muda (`pdv:<código>`,
 *     `pdv:<código>|<nome>` na opção);
 * `antiga` é a chave de antes, para o "Ignorar" já gravado: vale só se, nesta leitura, ela aponta para UMA linha
 * (`antigaValeAinda`) — a que apontava para duas fica sem efeito (as duas voltam a aparecer, e o "Ignorar" se refaz na certa).
 *
 * INT-R1-42, rodada 2 (04/12/2026) — o desempate pela ORDEM (`#2`, `#3`) não servia: (1) colidia com o texto do item ("Combo" ×2 e
 * "Combo#2" davam a mesma chave `nome:…|combo#2`: ignorar o 2º "Combo" escondia também o "Combo#2"); (2) não era estável — com os
 * dois "Combo" em ordem invertida na releitura, a mesma chave passava a esconder o outro. Agora:
 *   - cada pedaço da chave (código, nome, categoria, id) vai ESCAPADO (`%`, `|` e `#` viram `%25`, `%7C`, `%23`): nenhum texto
 *     de item fecha com o separador nem com o `#`;
 *   - linhas que a origem não deixa distinguir (a MESMA chave na mesma leitura: mesmo nome na mesma categoria, sem código; ou o
 *     mesmo código com o mesmo nome e categoria) são AMBÍGUAS: o "Ignorar" não vale para nenhuma delas e não se grava (o serviço
 *     recusa) — as duas aparecem até a loja dar um código a cada uma no app; a chave delas (`<chave>#1`, `#2`) só identifica a
 *     linha na lista (React, ações), nunca um "Ignorar". O "Ignorar" que já existia e ficou ambíguo sai na leitura seguinte
 *     (`ignoradosAmbiguos`): a escolha se refaz, nunca se reaplica sozinha a um dos dois.
 *
 * Mig 610, revisão 2 (22/12/2026) — o item de código repetido no app cujo código + nome é UMA linha (a linha juntada de
 * `juntarAparicoes`: o mesmo item em várias categorias, ao lado de outro nome com o mesmo código) leva `pdv:<código>|<nome>`,
 * SEM a categoria: o app mudar a ordem das categorias, tirar o item de uma delas ou criar uma categoria de nome menor não muda
 * a chave, e o "Ignorar" continua valendo (antes ia a menor categoria, e a chave mudava com ela). A categoria só entra quando
 * o código + nome tem mais de uma linha — o item duplicado no app de verdade, na mesma categoria —, e aí as aparições da mesma
 * categoria são ambíguas (como acima). As chaves de antes (`antigas`) valem se apontam para UMA linha que não é ambígua e que
 * nenhuma outra linha tem como chave nova: a de antes do INT-R1-42 (`pdv:<código>|<nome>`, `nome:<nome>`, `app:<id>`, sem
 * escapar) e, na linha juntada, a do INT-R1-42 de cada categoria em que o item está (`pdv:<código>|<nome>|<categoria>` — a de
 * quando cada aparição era uma linha). `antigasLidas`: todas as de antes da linha, valendo ou não (`ignoradosAmbiguos`).
 */
export function chavesDasLinhas(
  tipo: TipoConferido,
  doApp: readonly DoApp[],
  nomesPorPdv: ReadonlyMap<string, string[]>,
): { chave: string; base: string; antigas: string[]; antigasLidas: string[]; ambigua: boolean }[] {
  const linhasDoCodigoENome = new Map<string, number>();
  for (const a of doApp) {
    if (!a.pdv) continue;
    const k = `${a.pdv}\u0000${normalizar(a.nome)}`;
    linhasDoCodigoENome.set(k, (linhasDoCodigoENome.get(k) ?? 0) + 1);
  }
  const base = doApp.map((a) => {
    const nome = normalizar(a.nome);
    const categoria = categoriaDaChave(a.grupos);
    if (!a.pdv) {
      if (tipo === 'opcao') return { nova: `app:${pedaco(a.id)}`, antigas: [`app:${a.id}`] };
      return { nova: `nome:${pedaco(categoria)}|${pedaco(nome)}`, antigas: [`nome:${nome}`] };
    }
    if ((nomesPorPdv.get(a.pdv) ?? []).length <= 1) return { nova: `pdv:${pedaco(a.pdv)}`, antigas: [`pdv:${a.pdv}`] };
    const doNome = `pdv:${pedaco(a.pdv)}|${pedaco(nome)}`;
    const legado = `pdv:${a.pdv}|${nome}`;
    if (tipo === 'opcao') return { nova: doNome, antigas: [legado] };
    const daCategoria = (c: string) => `${doNome}|${pedaco(c)}`;
    if ((linhasDoCodigoENome.get(`${a.pdv}\u0000${nome}`) ?? 0) <= 1)
      return { nova: doNome, antigas: [legado, ...categoriasDaAparicao(a).map(daCategoria)] };
    return { nova: daCategoria(categoria), antigas: [legado] };
  });
  const quantas = (lista: string[]) => {
    const m = new Map<string, number>();
    for (const k of lista) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  };
  const novas = quantas(base.map((b) => b.nova));
  // Cada linha conta uma vez por chave de antes (a linha juntada pode listar a mesma duas vezes — nunca conta como duas linhas).
  const antigas = quantas(base.flatMap((b) => [...new Set(b.antigas)]));
  const vistas = new Map<string, number>();
  return base.map((b) => {
    const ambigua = (novas.get(b.nova) ?? 0) > 1;
    const n = (vistas.get(b.nova) ?? 0) + 1;
    vistas.set(b.nova, n);
    const lidas = [...new Set(b.antigas)].filter((k) => k !== b.nova);
    return {
      chave: ambigua ? `${b.nova}#${n}` : b.nova,
      base: b.nova,
      antigas: ambigua ? [] : lidas.filter((k) => !novas.has(k) && antigas.get(k) === 1),
      antigasLidas: lidas,
      ambigua,
    };
  });
}

/** A categoria que entra na chave da linha: a menor, normalizada, em ordem de código (estável — V168); sem nenhuma, ''. */
export const categoriaDaChave = (grupos: readonly string[]): string =>
  grupos.map(normalizar).reduce<string | null>((menor, g) => (menor == null || g < menor ? g : menor), null) ?? '';

/** As categorias de uma aparição, normalizadas e sem repetir; sem nenhuma, a categoria '' (duas sem categoria são o duplicado). */
const categoriasDaAparicao = (a: DoApp): string[] => [...new Set(a.grupos.length ? a.grupos.map(normalizar) : [''])];

/** Um pedaço da chave com `%`, `|` e `#` escapados: o texto do item nunca imita o separador nem o desempate. */
const pedaco = (s: string): string => s.replace(/%/g, '%25').replace(/\|/g, '%7C').replace(/#/g, '%23');

/**
 * Mig 610, revisão 3 (22/12/2026) — quais chaves gravadas escondem a MESMA linha que a chave pedida, para o "Desfazer". Pela
 * IDENTIDADE da linha (código + nome), nunca pela chave que a tela mostrou: na linha juntada escondida por mais de um "Ignorar"
 * de antes, a chave mostrada é a primeira gravada na ordem das categorias do app (`comparar`), e essa ordem muda entre a tela e
 * o clique (o app reordenou as categorias, tirou o item de uma delas, outra leitura entrou). Com o código + nome da chave pedida
 * UMA linha na leitura (a juntada), valem a chave de agora (`pdv:<código>|<nome>`), a de antes do INT-R1-42 (sem escapar) e a
 * de cada categoria (`…|<categoria>`), de qualquer categoria e em qualquer ordem. Com MAIS de uma linha (o item duplicado no
 * app de verdade: cada aparição tem a sua chave e o seu "Ignorar") ou fora da leitura, só a própria chave pedida. A chave que é
 * de outra linha nunca entra (a de antes, sem escapar, de um nome com `|`).
 */
export function chavesDaMesmaLinha(tipo: TipoConferido, doAppLido: readonly DoApp[], pedida: string): (chave: string) => boolean {
  const doApp = tipo === 'item' ? juntarAparicoes(doAppLido) : doAppLido;
  // Os nomes de cada código, linha a linha — a mesma conta de `ignoradosAmbiguos` (só o código de mais de uma linha leva o nome).
  const nomesPorPdv = new Map<string, number>();
  for (const a of doApp) if (a.pdv) nomesPorPdv.set(a.pdv, (nomesPorPdv.get(a.pdv) ?? 0) + 1);
  const porIdentidade = new Map<string, { legado: string; linhas: number }>();
  for (const a of doApp) {
    if (!a.pdv || (nomesPorPdv.get(a.pdv) ?? 0) <= 1) continue;
    const nome = normalizar(a.nome);
    const doNome = `pdv:${pedaco(a.pdv)}|${pedaco(nome)}`;
    const x = porIdentidade.get(doNome);
    if (x) x.linhas += 1;
    else porIdentidade.set(doNome, { legado: `pdv:${a.pdv}|${nome}`, linhas: 1 });
  }
  const daIdentidade = (k: string, doNome: string, legado: string) => k === doNome || k === legado || k.startsWith(`${doNome}|`);
  const achada = [...porIdentidade].find(([doNome, x]) => daIdentidade(pedida, doNome, x.legado));
  if (!achada || achada[1].linhas !== 1) return (k) => k === pedida;
  const [doNome, { legado }] = achada;
  const deOutras = new Set([...porIdentidade].filter(([d]) => d !== doNome).flatMap(([d, x]) => [d, x.legado]));
  return (k) => k === pedida || (!deOutras.has(k) && daIdentidade(k, doNome, legado));
}

/**
 * Os "Ignorar" gravados que a leitura NOVA tornou ambíguos (INT-R1-42): a chave de uma linha que agora tem um gêmeo (mesma
 * chave), ou a chave antiga que agora aponta para mais de uma linha. O serviço apaga esses registros ao guardar a leitura — a
 * escolha se refaz; nunca fica esperando para se reaplicar, sozinha, a um dos dois quando o gêmeo sumir.
 */
export function ignoradosAmbiguos(tipo: TipoConferido, doAppLido: readonly DoApp[], gravadas: Iterable<string>): string[] {
  const doApp = tipo === 'item' ? juntarAparicoes(doAppLido) : doAppLido;
  const nomesPorPdv = new Map<string, string[]>();
  for (const a of doApp) {
    if (!a.pdv) continue;
    const l = nomesPorPdv.get(a.pdv) ?? [];
    l.push(a.nome);
    nomesPorPdv.set(a.pdv, l);
  }
  const ch = chavesDasLinhas(tipo, doApp, nomesPorPdv);
  const valem = new Set(ch.filter((c) => !c.ambigua).map((c) => c.base));
  const ambiguas = new Set(ch.filter((c) => c.ambigua).map((c) => c.base));
  const antigasQueValem = new Set(ch.flatMap((c) => c.antigas));
  const antigasLidas = new Set(ch.flatMap((c) => c.antigasLidas));
  const fora: string[] = [];
  for (const g of gravadas) {
    if (ambiguas.has(g)) fora.push(g);
    // A chave de antes que a leitura ainda reconhece, mas que não vale para UMA linha só (aponta para duas, ou para a ambígua).
    else if (!valem.has(g) && !antigasQueValem.has(g) && antigasLidas.has(g)) fora.push(g);
  }
  return fora;
}

/**
 * O MESMO item em mais de uma categoria do app — o "Milk-shake" em Bebidas e em Sobremesas, com o mesmo código PDV e o mesmo
 * nome (sem acento, sem caixa): no app são duas aparições; no Regem, UM produto com "Também aparece em" (mig 610, VC-9). Viram
 * uma linha só, com as categorias juntas e o preço de cada aparição (preços diferentes = "preço diferente" entre os grupos);
 * pausado só se estiver pausado em todas. O mesmo código com NOME diferente continua "código repetido no app" (V57: o aceite do
 * pedido não sabe qual dos dois é). Só junta quando o código + nome NÃO se repete numa mesma categoria do app: a segunda
 * aparição na MESMA categoria é o item duplicado no app de verdade, e aí nenhuma aparição desse código + nome se junta (revisão
 * 2, 22/12/2026) — cada uma fica em linha própria, todas saem "código repetido no app", como antes, e as da mesma categoria são
 * ambíguas (`chavesDasLinhas`). Antes, a primeira aparição que não cruzava levava a categoria nova ("Bebidas" + "Açaí" ao lado
 * de outra "Bebidas"): as duas "Bebidas", que a origem não deixa distinguir, saíam com chaves diferentes e uma delas se
 * ignorava sozinha, escolhida pela ordem da leitura (contra o INT-R1-42). Só nos itens — as opções já chegam juntadas por
 * código e nome (`leituraDoIfood`).
 */
export function juntarAparicoes(doApp: readonly DoApp[]): DoApp[] {
  const chaveDe = (a: DoApp) => `${a.pdv}\u0000${normalizar(a.nome)}`;
  const porChave = new Map<string, DoApp[]>();
  for (const a of doApp) {
    if (!a.pdv) continue;
    const lista = porChave.get(chaveDe(a)) ?? [];
    lista.push(a);
    porChave.set(chaveDe(a), lista);
  }
  // O código + nome que aparece duas vezes numa mesma categoria (ou duas vezes sem categoria) não se junta.
  const temDuplicado = (lista: DoApp[]) => {
    const vistas = new Set<string>();
    for (const a of lista)
      for (const c of categoriasDaAparicao(a)) {
        if (vistas.has(c)) return true;
        vistas.add(c);
      }
    return false;
  };
  const juntadas = new Map<string, DoApp>();
  const saida: DoApp[] = [];
  for (const a of doApp) {
    if (!a.pdv) {
      saida.push(a);
      continue;
    }
    const lista = porChave.get(chaveDe(a))!;
    if (lista.length === 1 || temDuplicado(lista)) {
      saida.push({ ...a, grupos: [...a.grupos], precos: [...a.precos] });
      continue;
    }
    const ja = juntadas.get(chaveDe(a));
    if (!ja) {
      const primeira: DoApp = { ...a, grupos: [...a.grupos], precos: [...a.precos] };
      juntadas.set(chaveDe(a), primeira);
      saida.push(primeira);
      continue;
    }
    for (const g of a.grupos) if (!ja.grupos.includes(g)) ja.grupos.push(g);
    ja.precos.push(...a.precos);
    ja.pausado = ja.pausado && a.pausado;
    if (ja.promoDe == null && a.promoDe != null) ja.promoDe = a.promoDe;
    if (ja.imagem == null && a.imagem != null) ja.imagem = a.imagem;
  }
  return saida;
}

const ORDEM: Record<Situacao, number> = { naoLiga: 0, soApp: 1, semMarca: 2, soRegem: 3, preco: 4, igual: 5, ignorada: 6 };
const distintos = (precos: number[]) => [...new Set(precos.map(centavos))].map((c) => c / 100).sort((a, b) => a - b);

/**
 * Compara o app com o Regem pelo código PDV (o código do produto no Regem = o código do item no app; a opção, pelo
 * `codigo_pdv`). As situações e a ordem de quem vence seguem o protótipo:
 * ignorada > não dá para ligar (sem código, código repetido no app ou no Regem) > só no app > sem a marca > preço diferente
 * > igual; e, só nos itens, "só no Regem" = o produto marcado "Está no <app>" que o app não tem, e "sem a marca" = o item que
 * bate pelo código com UM produto que não está marcado "Está no <app>" (protótipo `regem-conferir-marcar-pelo-codigo.html`).
 * Na 99, o item cujo `app_item_id` é o id de um produto do Regem (exportado sem código, antes do INT-R1-17) é achado
 * pelo id, mas fica "não dá para ligar" (`publicadoPeloId`): o preço e a pausa só andam pelo código. Preço do app ausente
 * nunca é "igual" (`semPrecoNoApp`, INT-R1-24) — o zero informado é preço e compara.
 */
export function comparar(o: {
  canal: CanalConferido;
  tipo: TipoConferido;
  doApp: DoApp[];
  doRegem: DoRegem[];
  ignorados: ReadonlySet<string>;
}): Linha[] {
  const { canal, tipo } = o;
  // O mesmo item em duas categorias do app é UMA linha (mig 610, VC-9) — antes de contar o código repetido.
  const doApp = tipo === 'item' ? juntarAparicoes(o.doApp) : o.doApp;
  const porCodigo = new Map<string, DoRegem[]>();
  const porId = new Map<string, DoRegem>();
  for (const r of o.doRegem) {
    porId.set(r.id, r);
    const c = codigoDe(r.codigo);
    if (!c) continue;
    const l = porCodigo.get(c) ?? [];
    l.push(r);
    porCodigo.set(c, l);
  }
  // O mesmo código em mais de uma linha do app = código repetido (as opções já vêm juntadas por código e nome).
  const nomesPorPdv = new Map<string, string[]>();
  for (const a of doApp) {
    if (!a.pdv) continue;
    const l = nomesPorPdv.get(a.pdv) ?? [];
    l.push(a.nome);
    nomesPorPdv.set(a.pdv, l);
  }

  const chaves = chavesDasLinhas(tipo, doApp, nomesPorPdv);

  const vistosNoRegem = new Set<string>();
  const linhas: Linha[] = [];
  for (const [ia, a] of doApp.entries()) {
    const doMesmoCodigo = a.pdv ? nomesPorPdv.get(a.pdv) ?? [] : [];
    const repetido = doMesmoCodigo.length > 1;
    let chave = chaves[ia].chave;
    let candidatos: DoRegem[] = a.pdv ? porCodigo.get(a.pdv) ?? [] : [];
    let ligaPeloId = false;
    if (!candidatos.length && a.pdv && canal === '99food' && tipo === 'item') {
      const r = porId.get(a.pdv);
      if (r) {
        candidatos = [r];
        ligaPeloId = true;
      }
    }
    for (const r of candidatos) vistosNoRegem.add(r.id);
    const precos = distintos(a.precos);
    const r = candidatos.length === 1 ? candidatos[0] : null;
    let situacao: Situacao;
    let motivo: Motivo = null;
    let outros: string[] = [];
    if (!a.pdv) {
      situacao = 'naoLiga';
      motivo = 'semCodigo';
    } else if (repetido) {
      situacao = 'naoLiga';
      motivo = 'repetidoNoApp';
      const eu = doMesmoCodigo.indexOf(a.nome);
      outros = doMesmoCodigo.filter((_, i) => i !== eu);
    } else if (!candidatos.length) {
      situacao = 'soApp';
    } else if (candidatos.length > 1) {
      situacao = 'naoLiga';
      motivo = 'repetidoNoRegem';
      outros = candidatos.map((c) => c.nome);
    } else if (ligaPeloId) {
      situacao = 'naoLiga';
      motivo = 'publicadoPeloId';
    } else if (tipo === 'item' && !r!.marcado) {
      // Bate pelo código, mas o produto não está marcado "Está no <app>": nada do Regem chega ao app (os gatilhos da mig
      // 406 pedem a marca), então comparar o preço ainda não adianta. Depois de marcar, volta a "igual" ou "preço diferente".
      situacao = 'semMarca';
      motivo = r!.ativo ? null : 'inativoNoRegem';
    } else if (r!.preco == null) {
      situacao = 'preco';
      motivo = 'semPrecoNoRegem';
    } else if (!precos.length) {
      situacao = 'preco';
      motivo = 'semPrecoNoApp';
    } else if (precos.some((p) => centavos(p) !== centavos(r!.preco!))) {
      situacao = 'preco';
      motivo = precos.length > 1 ? 'precosDiferentesNosGrupos' : 'precoDiferente';
    } else {
      situacao = 'igual';
    }
    // A linha ambígua (INT-R1-42) nunca fica ignorada: nem por uma chave gravada, nem por uma de antes.
    let outrasChavesDoIgnorar: string[] = [];
    if (!chaves[ia].ambigua) {
      // O "Ignorar" gravado com uma chave de antes vale enquanto ela aponta para UMA linha só; sem o da chave nova, a linha leva
      // a gravada para o "Desfazer" achar o registro (mesma loja, mesmo app e mesmo tipo: o conjunto já é esse). A linha
      // juntada pode estar escondida por mais de uma (uma por categoria, de quando eram linhas separadas): o "Desfazer" tira
      // todas (`outrasChavesDoIgnorar`), senão a linha continuaria ignorada depois do clique.
      const gravadas = [chave, ...chaves[ia].antigas].filter((k) => o.ignorados.has(k));
      if (gravadas.length) {
        situacao = 'ignorada';
        chave = gravadas[0];
        outrasChavesDoIgnorar = gravadas.slice(1);
      }
    }
    linhas.push({
      chave,
      tipo,
      nome: a.nome,
      pdv: a.pdv,
      grupos: a.grupos,
      precos,
      promoDe: a.promoDe,
      pausado: a.pausado,
      ...(a.imagem !== undefined ? { imagem: a.imagem } : {}),
      regem: r ? { id: r.id, nome: r.nome, preco: r.preco, ativo: r.ativo, ...(r.esgotado ? { esgotado: true } : {}) } : null,
      ligaPeloId,
      situacao,
      motivo,
      outros,
      ...(chaves[ia].ambigua ? { ambigua: true as const } : {}),
      ...(outrasChavesDoIgnorar.length ? { outrasChavesDoIgnorar } : {}),
    });
  }

  // Só nos itens: o produto marcado "Está no <app>" (e ativo) que o app não tem.
  if (tipo === 'item') {
    for (const r of o.doRegem) {
      if (!r.marcado || !r.ativo || vistosNoRegem.has(r.id)) continue;
      const codigo = codigoDe(r.codigo);
      const chave = `regem:${r.id}`;
      linhas.push({
        chave,
        tipo,
        nome: r.nome,
        pdv: codigo,
        grupos: [],
        precos: [],
        promoDe: null,
        pausado: null,
        regem: { id: r.id, nome: r.nome, preco: r.preco, ativo: r.ativo },
        ligaPeloId: false,
        situacao: o.ignorados.has(chave) ? 'ignorada' : 'soRegem',
        motivo: !codigo && canal === 'ifood' ? 'semCodigoNoRegem' : null,
        outros: [],
      });
    }
  }

  return linhas.sort(
    (x, y) =>
      ORDEM[x.situacao] - ORDEM[y.situacao] ||
      (x.grupos[0] ?? '').localeCompare(y.grupos[0] ?? '', 'pt-BR') ||
      x.nome.localeCompare(y.nome, 'pt-BR'),
  );
}

/** Quantas linhas ainda pedem uma decisão (nem iguais nem ignoradas) — o "N a resolver" do botão de cada app. */
export const pendentes = (linhas: readonly Linha[]) => linhas.filter((l) => l.situacao !== 'igual' && l.situacao !== 'ignorada').length;

// ── as ações ─────────────────────────────────────────────────────────────────────────────────────────────────

/** `pdv`: o código que ligou a linha ao produto — a gravação confere que o produto AINDA tem esse código (INT-R1-77). */
export type PrecoAUsar = { chave: string; regemId: string; nome: string; pdv: string; de: number | null; para: number };
/**
 * O que a pessoa APROVOU numa linha do "Usar o preço do app" (INT-R1-59): o preço do app que a tela mostrava — o valor que vai
 * ser gravado. O servidor só grava se a leitura de agora diz o mesmo — senão volta a recusa com o valor de agora, para confirmar
 * de novo. (O preço do Regem que mudou no meio não impede: a pessoa pediu o preço de lá, e a trilha guarda o "de" verdadeiro.)
 * INT-R1-77: e o produto (ou a opção) do Regem que a linha mostrava (`regemId`) — a chave da linha é o código PDV, e o código
 * pode ter passado a outro produto depois que a tela leu.
 */
export type PrecoAprovado = { chave: string; preco: number; regemId: string };
/**
 * A recusa de uma linha; a do valor que mudou leva o valor de agora (`precoAgora`, `regemAgora`) e `codigo: 'PRECO_MUDOU'`; a do
 * produto que mudou (o código passou a outro produto, INT-R1-77) leva `codigo: 'PRODUTO_MUDOU'` e o produto de agora.
 */
export type RecusaDoPreco = {
  chave: string;
  motivo: string;
  codigo?: 'PRECO_MUDOU' | 'PRODUTO_MUDOU';
  precoAgora?: number | null;
  regemAgora?: number | null;
  regemIdAgora?: string | null;
  regemNomeAgora?: string | null;
};
/** Um produto do "Marcar os que batem pelo código": o que a última leitura do app tem dele. */
export type AMarcar = { chave: string; regemId: string; nome: string; pdv: string; precoDoApp: number | null; pausadoNoApp: boolean | null };
export type Recusa = { chave: string; motivo: string };

/**
 * "Usar o preço do app no Regem" (uma linha ou várias — a ação em massa do protótipo só existe nesta direção, decisão 3):
 * só a linha com preço diferente (ou em branco no Regem) e UM preço no app. Os preços vêm da última leitura guardada,
 * nunca da tela.
 */
export function precosParaUsar(linhas: readonly Linha[], aprovados: readonly PrecoAprovado[]): { usar: PrecoAUsar[]; recusas: RecusaDoPreco[] } {
  const porChave = new Map(linhas.map((l) => [l.chave, l]));
  const usar: PrecoAUsar[] = [];
  const recusas: RecusaDoPreco[] = [];
  const brl = (n: number | null) => (n == null ? 'em branco' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  for (const a of aprovados) {
    const { chave } = a;
    const l = porChave.get(chave);
    if (!l) recusas.push({ chave, motivo: 'Não está na última leitura do app — leia de novo.' });
    // INT-R1-77 (auditoria de Integrações R1, 09/12/2026): a chave é o código PDV, e o código pode ter passado a OUTRO produto
    // depois que a tela leu (A liberou o 101 e o B ficou com ele). Antes o servidor gravava o preço no produto que tem o código
    // AGORA — a pessoa aprovou R$ 25 para o Hambúrguer A e quem passou a R$ 25 foi o B. Produto diferente do aprovado: nada grava.
    else if ((l.regem?.id ?? null) !== a.regemId)
      recusas.push({
        chave,
        codigo: 'PRODUTO_MUDOU',
        regemIdAgora: l.regem?.id ?? null,
        regemNomeAgora: l.regem?.nome ?? null,
        motivo: l.regem
          ? `O código ${l.pdv ?? ''} de "${l.nome}" agora é de "${l.regem.nome}" no Regem, não do produto que você confirmou — confira e confirme de novo.`
          : `"${l.nome}" não liga mais ao produto que você confirmou (o código mudou no Regem) — leia de novo.`,
      });
    else if (l.situacao !== 'preco' || !l.regem) recusas.push({ chave, motivo: `"${l.nome}" não está com o preço diferente.` });
    else if (l.precos.length !== 1)
      recusas.push({
        chave,
        motivo: l.precos.length ? `"${l.nome}" tem preços diferentes nos grupos do app — escolha o preço no lápis.` : `"${l.nome}" está sem preço no app.`,
      });
    // INT-R1-59: o valor que a tela mostrou e a pessoa aprovou. Se a leitura de agora diz outro (outra sessão leu de novo), nada
    // grava — a recusa leva o valor de agora para a tela pedir a confirmação de novo. Antes o servidor gravava o da leitura de
    // agora (R$ 32) e a tela dizia "R$ 24".
    else if (centavos(l.precos[0]) !== centavos(a.preco))
      recusas.push({
        chave,
        codigo: 'PRECO_MUDOU',
        precoAgora: l.precos[0],
        regemAgora: l.regem.preco,
        motivo: `O preço do app de "${l.nome}" mudou para ${brl(l.precos[0])} (você confirmou ${brl(a.preco)}) — confira e confirme de novo.`,
      });
    else usar.push({ chave, regemId: l.regem.id, nome: l.regem.nome, pdv: l.pdv ?? '', de: l.regem.preco, para: l.precos[0] });
  }
  return { usar, recusas };
}

/**
 * "Marcar os que batem pelo código" (protótipo `regem-conferir-marcar-pelo-codigo.html`, MP-1 a MP-7): só a linha "sem a
 * marca" com o produto ativo. O preço do app vai junto só quando é UM (preços diferentes nas categorias: nenhum); a pausa,
 * como o app está. Tudo da última leitura guardada, nunca da tela.
 */
export function paraMarcar(linhas: readonly Linha[], chaves: readonly string[]): { marcar: AMarcar[]; recusas: Recusa[] } {
  const porChave = new Map(linhas.map((l) => [l.chave, l]));
  const marcar: AMarcar[] = [];
  const recusas: Recusa[] = [];
  for (const chave of new Set(chaves)) {
    const l = porChave.get(chave);
    if (!l) recusas.push({ chave, motivo: 'Não está na última leitura do app — leia de novo.' });
    else if (l.situacao !== 'semMarca' || !l.regem || !l.pdv) recusas.push({ chave, motivo: `"${l.nome}" não está na situação "Sem a marca".` });
    else if (l.motivo === 'inativoNoRegem') recusas.push({ chave, motivo: `"${l.regem.nome}" está inativo no Regem: ative o produto antes de marcar.` });
    else
      marcar.push({
        chave,
        regemId: l.regem.id,
        nome: l.regem.nome,
        pdv: l.pdv,
        precoDoApp: l.precos.length === 1 ? l.precos[0] : null,
        pausadoNoApp: l.pausado,
      });
  }
  return { marcar, recusas };
}

/**
 * O que "Ligar a um produto" / "Corrigir o código" COPIA do item do app (R3 F4b, decisão 4): o código, o preço (só quando o app
 * tem UM — sem preço ou com preços diferentes nos grupos, o do Regem fica) e a pausa. INT-R1-86: a prévia da gaveta e a gravação
 * saem desta MESMA função (a tela tem a cópia em `lib/conferencia-apps.ts`, `previaDoLigar`) — V74.
 */
export type PreviaDoLigar = { pdv: string; preco: number | null; pausado: boolean };
export const previaDoLigar = (l: Pick<Linha, 'pdv' | 'precos' | 'pausado'>): PreviaDoLigar => ({
  pdv: l.pdv ?? '',
  preco: l.precos.length === 1 ? l.precos[0] : null,
  pausado: l.pausado === true,
});
/**
 * O que mudou entre a prévia que a pessoa viu e a de agora (INT-R1-86): `[]` = a mesma (o preço comparado em centavos). Outra
 * leitura do app entre a prévia e o "Ligar" trouxe R$ 22 e pausado — a Batata a R$ 14 e disponível que a pessoa viu não é o que
 * a ação ia copiar.
 */
export function previaMudou(vista: PreviaDoLigar, agora: PreviaDoLigar): ('codigo' | 'preco' | 'pausa')[] {
  const mudou: ('codigo' | 'preco' | 'pausa')[] = [];
  if (vista.pdv !== agora.pdv) mudou.push('codigo');
  if ((vista.preco == null ? null : centavos(vista.preco)) !== (agora.preco == null ? null : centavos(agora.preco))) mudou.push('preco');
  if (vista.pausado !== agora.pausado) mudou.push('pausa');
  return mudou;
}

/** Quando ler o app: o botão sempre (salvo uma leitura de segundos atrás); sozinha, uma vez por dia, e não logo depois de um erro. */
export function precisaLer(o: { pediu: boolean; lidoEm: Date | null; erroEm: Date | null; agora: Date }): boolean {
  const desde = (d: Date | null) => (d ? o.agora.getTime() - d.getTime() : Number.POSITIVE_INFINITY);
  if (o.pediu) return desde(o.lidoEm) > LIDO_HA_POUCO_SEG * 1000;
  if (desde(o.erroEm) < ESPERA_DEPOIS_DO_ERRO_MIN * 60_000) return false;
  return desde(o.lidoEm) >= LEITURA_AUTOMATICA_HORAS * 3_600_000;
}
