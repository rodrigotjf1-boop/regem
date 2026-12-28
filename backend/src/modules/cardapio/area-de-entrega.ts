/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A ÁREA DE ENTREGA DO PEDIDO DO CARDÁPIO (15/11/2026, pedido do dono — ERR-470). O pedido #71 da loja-piloto saiu a ~119 km,
 * num lugar sem entrega, com frete R$ 0,00, e foi pago no Pix: o cancelamento devolveu o dinheiro, mas o gateway já tinha
 * cobrado a tarifa. Até aqui, além da última faixa o cardápio cobrava a taxa da ÚLTIMA faixa (a desta loja é R$ 0) em vez de
 * recusar, e no modo bairro o pedido sem bairro da lista entrava com frete zero. Agora o pedido fora da área é RECUSADO antes
 * de existir — e, por isso, antes de qualquer cobrança. A tela confere o mesmo antes de chegar aqui (`frontend/.../etapas.ts`).
 *
 * Regra (a mesma do robô, `robo-pedido.service.ts#enderecoConferido`, que já recusava):
 *  • distância (modo `raio`, com as faixas e o ponto da loja cadastrados): além da última faixa → recusa; endereço que não se
 *    acha no mapa → recusa (pede para conferir ou usar a localização);
 *  • DESENHADA NO MAPA (modo `mapa`, mig 425 — protótipo `mockups/regem-area-entrega-mapa.html`, aprovado 15/11): o ponto do
 *    cliente dentro de uma área ATIVA → a taxa, o tempo, o pedido mínimo e o frete grátis dela (onde duas se cruzam, vale a de
 *    menor `ordem`); fora de todas (ou só em área pausada, ou sem área nenhuma) → recusa; endereço que não se acha → recusa;
 *  • bairro: sem um bairro da lista de entrega → recusa;
 *  • cadastro da loja incompleto (modo distância sem faixas ou sem o ponto da loja): não recusa — é a configuração da loja que
 *    falta, e recusar pararia todas as entregas dela sem aviso (fica como antes). No modo mapa a tela não deixa ligar o modo
 *    sem pelo menos uma área no ar.
 *
 * A conta "o ponto está dentro?" é a MESMA na tela (`frontend/src/lib/area-entrega.ts`); `npm run check:area` no frontend
 * compara as duas com os mesmos pontos.
 */

export type AreaDesenhada = {
  id: string;
  nome: string;
  /** Os cantos em ordem: [[lat, lng], ...]. */
  poligono: [number, number][];
  taxa: number;
  tempoMin: number | null;
  tempoMax: number | null;
  pedidoMinimo: number | null;
  freteGratisAcima: number | null;
  ativo: boolean;
  ordem: number;
};

export type ResultadoDaTaxa = {
  alemDaUltimaFaixa: boolean;
  semLocalizacao: boolean;
  km: number | null;
  bairro: { id: string; nome: string } | null;
  /** Modo mapa: a área que atende o ponto (null = fora de todas). */
  area?: AreaDesenhada | null;
  /**
   * Modo mapa, a RUA não achada no mapa (ERR-1873): a área saiu do bairro que o cliente disse — o centro dele dentro de uma
   * área (`origem: 'area'`, a taxa dela) ou o bairro na lista de bairros da loja (`origem: 'lista'`, a taxa da lista). O
   * pedido sai marcado "conferir o endereço".
   */
  peloBairro?: { nome: string; origem: 'area' | 'lista' } | null;
  /**
   * Modo mapa, sem a área pelo bairro (22/12/2026): quanto do bairro que o cliente disse as áreas cobrem — `parte` (o bairro
   * cortado pelas áreas), `varias` (todo dentro, com taxas diferentes), `fora`, ou null (não se sabe). A resposta ao cliente
   * diz "só parte do bairro" sem nunca dizer "não entregamos".
   */
  coberturaDoBairro?: 'inteiro' | 'varias' | 'parte' | 'fora' | null;
};

/** O texto do bairro no pedido feito pela área do bairro: a via, o Painel e o app do entregador mostram a marca. */
export const marcaDoBairro = (nome: string) => `${nome} (conferir o endereço)`;

const nomeComparavel = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * O bairro da LISTA de bairros da loja pelo nome que o cliente disse: só o IGUAL (sem acento, maiúscula nem pontuação) e
 * ativo — a taxa sai daqui, então "parecido" não vale.
 */
export function bairroDaLista<B extends { nome: string; ativo?: boolean | null }>(lista: B[] | null | undefined, nome: unknown): B | null {
  const q = nomeComparavel(nome);
  if (q.length < 3) return null;
  return (lista ?? []).find((b) => b.ativo !== false && nomeComparavel(b.nome) === q) ?? null;
}

export type RecusaDaArea = {
  code: 'FORA_DA_AREA' | 'ENDERECO_NAO_ENCONTRADO' | 'BAIRRO_FORA_DA_AREA' | 'PEDIDO_MINIMO_DA_AREA';
  message: string;
};

/** Limites do cadastro (os mesmos da tela). */
export const MAX_AREAS = 30;
export const MAX_PONTOS = 300;

const umaCasa = (n: number) => (Math.round(n * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** O alcance da entrega por distância: a maior faixa cadastrada (km), ou null sem faixa válida. */
export function alcanceDasFaixas(raios: unknown): number | null {
  const kms = (Array.isArray(raios) ? raios : []).map((r: any) => Number(r?.ateKm)).filter((n) => Number.isFinite(n) && n > 0);
  return kms.length ? Math.max(...kms) : null;
}

/** O modo distância só funciona com as faixas e o ponto da loja. */
export function raioConfigurado(cfg: any): boolean {
  // `Number(null)` e `Number('')` dão 0 (um ponto no oceano): coordenada vazia não conta.
  const coord = (v: unknown) => v != null && String(v).trim() !== '' && Number.isFinite(Number(v));
  return alcanceDasFaixas(cfg?.raios) != null && coord(cfg?.endLat) && coord(cfg?.endLng);
}

/**
 * O ponto está dentro do polígono? Raio que cruza as arestas (par/ímpar), em graus — numa área de entrega (poucos km) a
 * curvatura não pesa. Ponto exatamente na borda: o resultado depende do lado (a tela e o servidor fazem a MESMA conta).
 */
export function pontoNoPoligono(lat: number, lng: number, poligono: unknown): boolean {
  if (!Array.isArray(poligono) || poligono.length < 3 || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  let dentro = false;
  for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i++) {
    const yi = Number(poligono[i]?.[0]);
    const xi = Number(poligono[i]?.[1]);
    const yj = Number(poligono[j]?.[0]);
    const xj = Number(poligono[j]?.[1]);
    if (![yi, xi, yj, xj].every(Number.isFinite)) return false;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** A área que atende o ponto: a de menor `ordem` entre as ATIVAS que o contêm (a de cima da lista), ou null. */
export function areaDoPonto(areas: AreaDesenhada[], lat: number, lng: number): AreaDesenhada | null {
  return [...areas].filter((a) => a.ativo).sort((a, b) => a.ordem - b.ordem).find((a) => pontoNoPoligono(lat, lng, a.poligono)) ?? null;
}

// ===== O BAIRRO INTEIRO NAS ÁREAS (22/12/2026) =====
// Pedido do dono, depois da primeira noite em produção: "tem bairros que entregam somente parcial… tem bairro que entrega
// porém está cortado ao meio, o que define isso são os desenhos das áreas". A área pelo bairro (a rua que o mapa não acha, a
// pergunta "entregam no bairro X?") só vale quando o bairro INTEIRO cabe nas áreas: o centro do bairro numa área não basta —
// o cliente pode morar na metade de fora. Bairro cortado → pedir a rua e o número ou a localização (o ponto decide).

/** A faixa junto da borda do bairro que não conta (metros): o desenho da loja segue a rua à mão e o contorno do mapa é simplificado. */
export const FOLGA_DA_BORDA_DO_BAIRRO_M = 60;
/** Quantas amostras por lado na grade que cobre o bairro (até 24 × 24 pontos conferidos). */
const AMOSTRAS_POR_LADO = 24;
const METROS_POR_GRAU = 111_320;

type Contorno = [number, number][][][];

/** O ponto dentro do contorno (par/ímpar sobre os anéis de cada polígono — o buraco fica de fora; qualquer polígono). */
function dentroDoContorno(contorno: Contorno, lat: number, lng: number): boolean {
  return contorno.some((pol) => pol.reduce((dentro, anel) => (pontoNoPoligono(lat, lng, anel) ? !dentro : dentro), false));
}

/** A distância (metros) do ponto à borda do contorno — a aresta mais perto, em metros locais. */
function distanciaDaBordaM(contorno: Contorno, lat: number, lng: number): number {
  const kx = METROS_POR_GRAU * Math.cos((lat * Math.PI) / 180);
  const ky = METROS_POR_GRAU;
  let menor = Infinity;
  for (const pol of contorno)
    for (const anel of pol)
      for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
        const ax = (anel[j][1] - lng) * kx;
        const ay = (anel[j][0] - lat) * ky;
        const bx = (anel[i][1] - lng) * kx;
        const by = (anel[i][0] - lat) * ky;
        const dx = bx - ax;
        const dy = by - ay;
        const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < menor) menor = d;
      }
  return menor;
}

const contornoValido = (c: unknown): c is Contorno =>
  Array.isArray(c) &&
  c.length > 0 &&
  c.every((pol) => Array.isArray(pol) && pol.every((anel) => Array.isArray(anel) && anel.length >= 3 && anel.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))));

/**
 * O ponto está no bairro? Dentro do contorno, ou a até `folgaM` metros da borda (a rua da divisa). Sem contorno válido → null
 * (não se sabe).
 */
export function pontoNoContorno(contorno: unknown, lat: number, lng: number, folgaM = FOLGA_DA_BORDA_DO_BAIRRO_M): boolean | null {
  if (!contornoValido(contorno) || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return dentroDoContorno(contorno, lat, lng) || distanciaDaBordaM(contorno, lat, lng) <= folgaM;
}

/**
 * A quantos metros o ponto está das áreas ATIVAS (a borda mais perto): 0 = dentro de uma delas; null = não há área desenhada no
 * ar, ou o ponto não vale — não se sabe.
 */
export function metrosForaDasAreas(areas: readonly AreaDesenhada[], lat: number, lng: number): number | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const contornos = areas.filter((a) => a.ativo).map((a) => [[a.poligono]]).filter(contornoValido);
  if (!contornos.length) return null;
  if (contornos.some((c) => dentroDoContorno(c, lat, lng))) return 0;
  return Math.min(...contornos.map((c) => distanciaDaBordaM(c, lat, lng)));
}

/**
 * Quanto do bairro as áreas ATIVAS cobrem, por uma grade de pontos dentro do contorno (sem a faixa de `FOLGA_DA_BORDA_DO_BAIRRO_M`
 * junto da borda):
 *  • `inteiro` — todos os pontos numa área, e as áreas que eles tocam cobram igual (taxa, mínimo, frete grátis): a área de
 *    mais pontos (a de cima da lista no empate) vale para o bairro;
 *  • `varias` — todos numa área, mas em áreas que cobram diferente: a taxa depende da rua;
 *  • `parte` — uma parte do bairro fora das áreas (o bairro cortado ao meio);
 *  • `fora` — nenhum ponto numa área;
 *  • null — sem contorno válido, ou o bairro pequeno demais para a grade: não se sabe.
 * Só `inteiro` devolve a área.
 */
export function coberturaDoBairro(
  areas: AreaDesenhada[],
  contorno: unknown,
): { cobertura: 'inteiro' | 'varias' | 'parte' | 'fora' | null; area: AreaDesenhada | null } {
  const nada = { cobertura: null, area: null };
  if (!contornoValido(contorno)) return nada;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const pol of contorno)
    for (const anel of pol)
      for (const [la, ln] of anel) {
        minLat = Math.min(minLat, la);
        maxLat = Math.max(maxLat, la);
        minLng = Math.min(minLng, ln);
        maxLng = Math.max(maxLng, ln);
      }
  const passoLat = (maxLat - minLat) / AMOSTRAS_POR_LADO;
  const passoLng = (maxLng - minLng) / AMOSTRAS_POR_LADO;
  if (!(passoLat > 0) || !(passoLng > 0)) return nada;
  const grade: [number, number][] = [];
  for (let i = 0; i < AMOSTRAS_POR_LADO; i++)
    for (let j = 0; j < AMOSTRAS_POR_LADO; j++) grade.push([minLat + (i + 0.5) * passoLat, minLng + (j + 0.5) * passoLng]);
  const noBairro = grade.filter(([la, ln]) => dentroDoContorno(contorno, la, ln));
  // Sem a faixa da borda; o bairro estreito demais para ela confere todos os pontos de dentro.
  const longeDaBorda = noBairro.filter(([la, ln]) => distanciaDaBordaM(contorno, la, ln) >= FOLGA_DA_BORDA_DO_BAIRRO_M);
  const amostras = longeDaBorda.length ? longeDaBorda : noBairro;
  if (!amostras.length) return nada;
  const porArea = new Map<string, { area: AreaDesenhada; pontos: number }>();
  let fora = 0;
  for (const [la, ln] of amostras) {
    const a = areaDoPonto(areas, la, ln);
    if (!a) fora++;
    else porArea.set(a.id, { area: a, pontos: (porArea.get(a.id)?.pontos ?? 0) + 1 });
  }
  if (fora === amostras.length) return { cobertura: 'fora', area: null };
  if (fora > 0) return { cobertura: 'parte', area: null };
  const tocadas = [...porArea.values()].sort((x, y) => y.pontos - x.pontos || x.area.ordem - y.area.ordem);
  const cobra = (a: AreaDesenhada) => [Number(a.taxa) || 0, a.pedidoMinimo ?? null, a.freteGratisAcima ?? null].join('|');
  if (tocadas.some((t) => cobra(t.area) !== cobra(tocadas[0].area))) return { cobertura: 'varias', area: null };
  return { cobertura: 'inteiro', area: tocadas[0].area };
}

const numeroOuNulo = (v: unknown): number | null => {
  if (v == null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Confere e normaliza a lista que a tela manda ao salvar (a ordem da lista é a `ordem`). Recusa com a frase para a tela —
 * nada é gravado se uma área estiver errada (V86: toda recusa antes da 1ª gravação).
 */
export function conferirAreas(lista: unknown): { ok: true; areas: Omit<AreaDesenhada, 'id'>[] } | { ok: false; erro: string } {
  if (!Array.isArray(lista)) return { ok: false, erro: 'Lista de áreas inválida.' };
  if (lista.length > MAX_AREAS) return { ok: false, erro: `No máximo ${MAX_AREAS} áreas por loja.` };
  const areas: Omit<AreaDesenhada, 'id'>[] = [];
  for (const [i, a] of lista.entries()) {
    const nome = String(a?.nome ?? '').trim().slice(0, 40);
    const rotulo = nome ? `A área "${nome}"` : `A área ${i + 1}`;
    if (!nome) return { ok: false, erro: `${rotulo} está sem nome.` };
    const pontos = Array.isArray(a?.poligono) ? a.poligono : [];
    if (pontos.length < 3) return { ok: false, erro: `${rotulo} precisa de pelo menos 3 cantos no mapa.` };
    if (pontos.length > MAX_PONTOS) return { ok: false, erro: `${rotulo} tem mais de ${MAX_PONTOS} cantos.` };
    const poligono: [number, number][] = [];
    for (const p of pontos) {
      const lat = Number(p?.[0]);
      const lng = Number(p?.[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
        return { ok: false, erro: `${rotulo} tem um canto fora do mapa.` };
      poligono.push([Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6]);
    }
    const taxa = numeroOuNulo(a?.taxa) ?? 0;
    const tempoMin = numeroOuNulo(a?.tempoMin);
    const tempoMax = numeroOuNulo(a?.tempoMax);
    const pedidoMinimo = numeroOuNulo(a?.pedidoMinimo);
    const freteGratisAcima = numeroOuNulo(a?.freteGratisAcima);
    if (!Number.isFinite(taxa) || taxa < 0) return { ok: false, erro: `${rotulo}: a taxa de entrega tem de ser um valor a partir de zero.` };
    for (const [campo, v] of [['o pedido mínimo', pedidoMinimo], ['o frete grátis acima de', freteGratisAcima]] as const)
      if (v != null && (!Number.isFinite(v) || v < 0)) return { ok: false, erro: `${rotulo}: ${campo} tem de ser um valor a partir de zero.` };
    for (const v of [tempoMin, tempoMax])
      if (v != null && (!Number.isInteger(v) || v < 0 || v > 600)) return { ok: false, erro: `${rotulo}: o tempo de entrega tem de ser em minutos (0 a 600).` };
    if (tempoMin != null && tempoMax != null && tempoMax < tempoMin)
      return { ok: false, erro: `${rotulo}: o tempo "até" tem de ser maior ou igual ao "de".` };
    areas.push({
      nome,
      poligono,
      taxa: Math.round(taxa * 100) / 100,
      tempoMin,
      tempoMax,
      pedidoMinimo,
      freteGratisAcima,
      ativo: a?.ativo !== false,
      ordem: i,
    });
  }
  return { ok: true, areas };
}

/** Por que o pedido de ENTREGA não pode sair para este endereço — ou null (pode). `totalItens` = os itens, sem a taxa. */
export function recusaDaArea(cfg: any, t: ResultadoDaTaxa, totalItens?: number): RecusaDaArea | null {
  if (cfg?.areaModo === 'raio') {
    if (!raioConfigurado(cfg)) return null;
    if (t.semLocalizacao)
      return {
        code: 'ENDERECO_NAO_ENCONTRADO',
        message: 'Não encontramos esse endereço no mapa para calcular a entrega. Confira a rua e o número, ou use a sua localização.',
      };
    if (t.alemDaUltimaFaixa) {
      const alcance = alcanceDasFaixas(cfg.raios)!;
      const onde = t.km != null ? `ele fica a ~${umaCasa(t.km)} km da loja, e a entrega vai até ${umaCasa(alcance)} km` : `a entrega vai até ${umaCasa(alcance)} km`;
      return { code: 'FORA_DA_AREA', message: `Não entregamos nesse endereço: ${onde}. Confira o endereço.` };
    }
    return null;
  }
  if (cfg?.areaModo === 'mapa') {
    if (t.semLocalizacao)
      return {
        code: 'ENDERECO_NAO_ENCONTRADO',
        message: 'Não encontramos esse endereço no mapa para calcular a entrega. Confira a rua e o número, ou use a sua localização.',
      };
    // A área pelo bairro (rua não achada, ERR-1873): pela lista não há área — sem o pedido mínimo dela.
    if (!t.area && !t.peloBairro)
      return { code: 'FORA_DA_AREA', message: 'Não entregamos nesse endereço: ele fica fora da nossa área de entrega. Confira o endereço.' };
    if (!t.area) return null;
    if (t.area.pedidoMinimo != null && totalItens != null && totalItens + 0.005 < t.area.pedidoMinimo)
      return {
        code: 'PEDIDO_MINIMO_DA_AREA',
        message: `Para este endereço, o pedido mínimo é ${reais(t.area.pedidoMinimo)} em itens (a taxa de entrega não conta).`,
      };
    return null;
  }
  if (!t.bairro) return { code: 'BAIRRO_FORA_DA_AREA', message: 'Não entregamos nesse bairro. Escolha um dos bairros da lista de entrega.' };
  return null;
}

/** A área da linha do banco (numérico vem como texto). */
export function areaDaLinha(r: any): AreaDesenhada {
  const n = (v: unknown) => (v == null ? null : Number(v));
  return {
    id: String(r.id),
    nome: String(r.nome ?? ''),
    poligono: Array.isArray(r.poligono) ? r.poligono : [],
    taxa: Number(r.taxa) || 0,
    tempoMin: n(r.tempoMin ?? r.tempo_min),
    tempoMax: n(r.tempoMax ?? r.tempo_max),
    pedidoMinimo: n(r.pedidoMinimo ?? r.pedido_minimo),
    freteGratisAcima: n(r.freteGratisAcima ?? r.frete_gratis_acima),
    ativo: r.ativo !== false,
    ordem: Number(r.ordem) || 0,
  };
}
