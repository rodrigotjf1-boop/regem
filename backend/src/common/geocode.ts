// Geocode via Nominatim (OpenStreetMap) — endereço em texto → { lat, lng }.
// Gratuito e sem chave. Política de uso: User-Agent identificável e baixo volume
// (checkout ocasional + salvar loja). Falha de rede/limite → devolve null (o
// chamador cai no fallback: frete 0 / por bairro). NÃO lança.
//
// Se um dia o volume crescer, trocar por um provedor com chave (OpenCage/Google)
// mantendo esta mesma assinatura.

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const UA = 'RegemDelivery/1.0 (contato: suporte@dmsregem.com)';

export async function geocode(endereco: string): Promise<{ lat: number; lng: number } | null> {
  return (await consultar(endereco, null)).ponto;
}

type Ponto = { lat: number; lng: number };
/** O ponto da loja: a busca do endereço do cliente fica na região dela (a rua de mesmo nome em outra cidade não vale). */
export type Regiao = { lat: number; lng: number } | null;

/** Meia largura da região em volta da loja, em graus (~28 km): toda área de entrega cabe nela. */
export const MEIA_REGIAO_GRAUS = 0.25;
/** A resposta CERTA do mapa fica guardada (o fechamento do pedido confere o mesmo endereço minutos depois da conversa). */
const MEMORIA_ACHOU_MS = 6 * 60 * 60_000;
/** "Não existe no mapa" fica guardado menos: o OpenStreetMap ganha rua nova. Falha de rede nunca é guardada. */
const MEMORIA_NADA_MS = 10 * 60_000;
const MEMORIA_MAX = 2000;
/** Entre duas buscas da MESMA conferência (política do Nominatim: no máximo 1 por segundo). */
export const ESPERA_ENTRE_BUSCAS_MS = 1100;
const memoria = new Map<string, { ate: number; ponto: Ponto | null }>();

/** Só para teste. */
export function esquecerBuscasDoMapa(): void {
  memoria.clear();
}

const regiaoValida = (r: Regiao): r is Ponto =>
  !!r && Number.isFinite(r.lat) && Number.isFinite(r.lng) && !(r.lat === 0 && r.lng === 0) && Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180;

/** O endereço da consulta ao Nominatim (a região, quando há, vira a caixa que a busca não pode passar). */
export function urlDaBusca(q: string, regiao: Regiao): string {
  let url = `${NOMINATIM}?format=json&limit=1&q=${encodeURIComponent(q)}`;
  if (regiaoValida(regiao)) {
    const d = MEIA_REGIAO_GRAUS;
    const caixa = [regiao.lng - d, regiao.lat + d, regiao.lng + d, regiao.lat - d].map((n) => n.toFixed(5)).join(',');
    url += `&viewbox=${caixa}&bounded=1`;
  }
  return url;
}

/**
 * Uma busca no mapa. `certa` = o mapa respondeu (achou ou disse que não existe); a queda de rede, o tempo esgotado e o
 * limite do Nominatim não são resposta — não ficam guardados e o chamador não conclui nada deles. A resposta certa fica na
 * memória (achou: 6 h; não existe: 10 min).
 */
async function consultar(endereco: string, regiao: Regiao): Promise<{ ponto: Ponto | null; certa: boolean; daMemoria: boolean }> {
  const q = (endereco || '').trim();
  if (q.length < 4) return { ponto: null, certa: true, daMemoria: true };
  const url = urlDaBusca(q, regiao);
  const chave = url.slice(NOMINATIM.length).toLowerCase();
  const agora = Date.now();
  const guardada = memoria.get(chave);
  if (guardada && guardada.ate > agora) return { ponto: guardada.ponto, certa: true, daMemoria: true };
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR' },
      signal: ctrl.signal,
    }).finally(() => clearTimeout(t));
    if (!res.ok) return { ponto: null, certa: false, daMemoria: false };
    const arr = (await res.json()) as Array<{ lat: string; lon: string }>;
    if (!Array.isArray(arr)) return { ponto: null, certa: false, daMemoria: false };
    const lat = Number(arr[0]?.lat);
    const lng = Number(arr[0]?.lon);
    const ponto = arr.length && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    if (memoria.size >= MEMORIA_MAX) {
      for (const [k, v] of memoria) if (v.ate <= agora) memoria.delete(k);
      while (memoria.size >= MEMORIA_MAX) memoria.delete(memoria.keys().next().value as string);
    }
    memoria.set(chave, { ate: agora + (ponto ? MEMORIA_ACHOU_MS : MEMORIA_NADA_MS), ponto });
    return { ponto, certa: true, daMemoria: false };
  } catch {
    return { ponto: null, certa: false, daMemoria: false }; // rede/timeout/limite: fallback silencioso
  }
}

/** Para o teste trocar a espera entre as buscas (sem esperar 1 s de verdade). */
export const relogioDaBusca = { esperar: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };

/**
 * O PONTO DO ENDEREÇO DO CLIENTE (22/12/2026, a primeira noite da loja-piloto em produção — ERR-1873): a rua e o número com
 * o bairro que o CLIENTE disse e a cidade da loja; sem achar, a rua e o número só com a cidade. Nunca o bairro da LOJA: a
 * rua do bairro vizinho buscada no bairro da loja não existe para o mapa, e o pedido era perdido com o cliente dentro da área. A região
 * em volta da loja (o ponto dela) segura a rua de mesmo nome em outra cidade.
 *
 * `semOBairro`: o cliente disse o bairro e só a busca SEM ele achou — pode ser a rua de mesmo nome em outro bairro da cidade
 * (a revisão de 22/12): o chamador não conclui "fora da área" por esse ponto. `certa`: o mapa respondeu a todas as buscas
 * feitas; com uma queda ou o limite do Nominatim no meio, o "não achou" não é "a rua não existe".
 */
export async function pontoDoEndereco(p: {
  ruaENumero: string;
  bairro?: string | null;
  cidade?: string | null;
  estado?: string | null;
  regiao?: Regiao;
}): Promise<{ ponto: Ponto | null; buscouNoMapa: boolean; semOBairro: boolean; certa: boolean }> {
  const comBairro = String(p.bairro ?? '').trim() ? montarEndereco([p.ruaENumero, p.bairro, p.cidade, p.estado]) : null;
  const tentativas = [...new Set([comBairro, montarEndereco([p.ruaENumero, p.cidade, p.estado])].filter((q): q is string => !!q))];
  let buscou = false;
  let certa = true;
  for (const q of tentativas) {
    if (buscou && !naMemoria(q, p.regiao ?? null)) await relogioDaBusca.esperar(ESPERA_ENTRE_BUSCAS_MS);
    const r = await consultar(q, p.regiao ?? null);
    buscou = buscou || !r.daMemoria;
    if (!r.certa) certa = false;
    if (r.ponto) return { ponto: r.ponto, buscouNoMapa: buscou, semOBairro: !!comBairro && q !== comBairro, certa: true };
  }
  return { ponto: null, buscouNoMapa: buscou, semOBairro: false, certa };
}

const naMemoria = (q: string, regiao: Regiao) => {
  const g = memoria.get(urlDaBusca(q, regiao).slice(NOMINATIM.length).toLowerCase());
  return !!g && g.ate > Date.now();
};

/**
 * O ponto do BAIRRO (o centro que o mapa dá para o nome), na região da loja — para a área pelo bairro. `depoisDeBuscar`:
 * a conferência acabou de ir ao mapa (espera a vez, a mesma política de 1 por segundo). `certa`: o mapa respondeu (achou ou
 * disse que não existe); a queda e o limite não são resposta.
 */
export async function pontoDoBairro(p: {
  bairro: string;
  cidade?: string | null;
  estado?: string | null;
  regiao?: Regiao;
  depoisDeBuscar?: boolean;
}): Promise<{ ponto: Ponto | null; certa: boolean }> {
  if (String(p.bairro ?? '').trim().length < 3) return { ponto: null, certa: true };
  const q = montarEndereco([p.bairro, p.cidade, p.estado]);
  if (p.depoisDeBuscar && !naMemoria(q, p.regiao ?? null)) await relogioDaBusca.esperar(ESPERA_ENTRE_BUSCAS_MS);
  const r = await consultar(q, p.regiao ?? null);
  return { ponto: r.ponto, certa: r.certa };
}

// Monta uma string de endereço para geocode a partir de partes (ignora vazios).
export function montarEndereco(
  partes: (string | null | undefined)[],
): string {
  return partes.map((p) => (p ?? '').trim()).filter(Boolean).join(', ');
}

// Reverse-geocode (coord → endereço) via Nominatim — para o botão "usar minha localização"
// preencher rua/bairro/cidade a partir do GPS. Falha → null (o cliente ainda tem o pin/coord).
export async function reverseGeocode(
  lat: number,
  lng: number,
): Promise<{ logradouro: string; bairro: string; cidade: string; uf: string } | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&addressdetails=1`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR' },
      signal: ctrl.signal,
    }).finally(() => clearTimeout(t));
    if (!res.ok) return null;
    const j = (await res.json()) as { address?: Record<string, string> };
    const a = j?.address ?? {};
    return {
      logradouro: a.road ?? a.pedestrian ?? a.footway ?? a.path ?? '',
      bairro: a.suburb ?? a.neighbourhood ?? a.city_district ?? a.quarter ?? '',
      cidade: a.city ?? a.town ?? a.municipality ?? a.village ?? '',
      uf: a.state ?? '',
    };
  } catch {
    return null;
  }
}
