/* eslint-disable @typescript-eslint/no-explicit-any */

// A RUA PELA LOCALIZAÇÃO DO WHATSAPP (Q4 do `docs/plano-atendente-qualidade.md`, 30/11/2026 — pedido do dono: "opção do
// atendente entender localização e conseguir auxiliar cadastro de endereço através de localização enviada no WhatsApp. Os
// dados que faltar… perguntar e confirmar ao final antes de registrar. Lembrando que ponto de referência é importante pedir").
//
// O nome da rua mais perto do ponto vem do NOSSO OSRM (`OSRM_URL`, o mesmo do frete e do app do entregador): o serviço
// `nearest` devolve o waypoint com `name`, a rua em que a coordenada encaixa, e `distance`, os metros do ponto até ela
// (documentação do OSRM v5.24, "Waypoint object"). Nunca o Nominatim público com a localização do cliente: a política de uso
// dele pede para não mandar dado pessoal (operations.osmfoundation.org/policies/nominatim). O OSRM não dá número nem bairro —
// o atendente pergunta (e confere a rua com o cliente: a rua mais perto do ponto pode ser a da esquina).

/** Mais longe que isto da rua mais perto (dentro de um condomínio grande, numa praça), o nome não serve: o atendente pergunta. */
export const METROS_ATE_A_RUA = 80;
/** A espera pelo OSRM — o cliente está na conversa (V106): sem resposta, o atendente pergunta a rua como antes. */
export const ESPERA_DO_MAPA_MS = 2500;

/**
 * O nome da rua mais perto do ponto, pelo OSRM próprio. Null sem `OSRM_URL`, ponto inválido, OSRM fora, sem nome (rua sem
 * nome no mapa) ou longe demais da rua. Nunca rejeita.
 */
export async function ruaPeloMapa(
  ponto: { lat: number; lng: number } | null | undefined,
  o: { buscar?: typeof fetch; esperaMs?: number } = {},
): Promise<string | null> {
  const base = (process.env.OSRM_URL || '').replace(/\/+$/, '');
  if (!base || !ponto) return null;
  const lat = Number(ponto.lat);
  const lng = Number(ponto.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  try {
    const buscar = o.buscar ?? fetch;
    const res = await buscar(`${base}/nearest/v1/driving/${lng},${lat}?number=1`, { signal: AbortSignal.timeout(o.esperaMs ?? ESPERA_DO_MAPA_MS) });
    if (!res.ok) return null;
    const j: any = await res.json();
    const w = j?.code === 'Ok' && Array.isArray(j?.waypoints) ? j.waypoints[0] : null;
    const nome = String(w?.name ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const metros = Number(w?.distance);
    if (!nome || !Number.isFinite(metros) || metros > METROS_ATE_A_RUA) return null;
    return nome.slice(0, 120);
  } catch {
    return null; // OSRM fora, demora, resposta estranha: o atendente pergunta a rua como antes
  }
}
