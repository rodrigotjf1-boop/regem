'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import 'leaflet/dist/leaflet.css';
import { ComoFoiOPedido } from '@/components/rastreio/como-foi-o-pedido';
import { PremioDoPedido } from '@/components/rastreio/premio-do-pedido';
import { SeloDoPedido } from '@/components/rastreio/selo-do-pedido';
import { MetaDoPedido } from '@/components/rastreio/meta-do-pedido';
import { legendaDoMapa, mapaDoServico, textoDaVolta, textoDoDeFora, textoDoMapa, type DeForaNoRastreio } from '@/lib/rastreio-do-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Rastreio PÚBLICO do cliente (sem login) — consome GET /rastreio/:token.
// Mostra o entregador se movendo, o destino, status e ETA — só quando ele está a caminho DESTE endereço (a vez do cliente,
// pedido do dono de 07/12/2026: com outra entrega dele antes, `naVez = false` e a página diz só que o pedido está na rua; nunca
// as paradas nem quantas entregas há antes).

const OURO = '#E2A340';
const NAVY = '#0F2230';

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_URL || 'https://api.dmsregem.com/api/v1';
}

// Decodifica polyline6 (OSRM geometries=polyline6) → [[lat,lng],...] p/ o Leaflet.
function decodePolyline6(str: string): [number, number][] {
  let index = 0,
    lat = 0,
    lng = 0;
  const coords: [number, number][] = [];
  while (index < str.length) {
    let b: number,
      shift = 0,
      result = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0;
    result = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    coords.push([lat / 1e6, lng / 1e6]);
  }
  return coords;
}

type Dados = {
  numero: number | null;
  status: string;
  statusLabel: string;
  entregador: { pos: { lat: number; lng: number } | null; nome: string | null; aoVivo?: boolean } | null;
  // De onde o pedido sai: o "Ponto da loja no mapa" (07/12/2026). Servidor antigo não manda.
  loja?: { lat: number; lng: number } | null;
  destino: { lat: number; lng: number } | null;
  // A vez do cliente (07/12/2026): false = na rua, mas o entregador ainda não vem até este endereço. Servidor antigo não manda.
  naVez?: boolean;
  etaMin: number | null;
  codigoEntrega: string | null;
  // O cliente da 99 (mig 388): o código de entrega é o que aparece no app da 99. Servidor antigo não manda.
  codigoNoAppDe?: string | null;
  // Quem traz é um entregador de fora (mig 656): só vem com o pedido na rua com ele.
  deFora?: DeForaNoRastreio;
  // O entregador de fora não conseguiu entregar: o pedido está voltando, ou já está na loja.
  volta?: { naLoja: boolean };
  rota: { geometry: string; duracaoMin: number; distanciaM: number } | null;
};

export default function RastreioPage() {
  const params = useParams<{ token: string }>();
  const token = String(params?.token ?? '');
  const mapEl = useRef<HTMLDivElement | null>(null);
  const mapObj = useRef<any>(null);
  const Lref = useRef<any>(null);
  const driverMk = useRef<any>(null);
  const destMk = useRef<any>(null);
  const lojaMk = useRef<any>(null);
  const rotaLine = useRef<any>(null);
  const enquadrado = useRef(false);
  const [pronto, setPronto] = useState(false);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);

  // Mapa só no cliente (Leaflet acessa window). Inicializa via CALLBACK REF: o container do
  // mapa é renderizado condicionalmente (dentro do ramo `dados`), então um useEffect deps []
  // rodava na montagem quando o <div> AINDA não existia → retornava cedo, o mapa nunca subia
  // e setPronto(true) nunca disparava (caixa branca). O callback ref dispara quando o <div>
  // monta de fato (quando `dados` chega).
  const initMap = useCallback((node: HTMLDivElement | null) => {
    mapEl.current = node;
    if (!node || mapObj.current) return;
    (async () => {
      const L = await import('leaflet');
      if (!mapEl.current || mapObj.current) return; // desmontou antes do import resolver
      Lref.current = L;
      const map = L.map(node, { zoomControl: false }).setView([-14.235, -51.925], 4);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap',
        maxZoom: 19,
      }).addTo(map);
      mapObj.current = map;
      setPronto(true);
    })();
  }, []);
  useEffect(
    () => () => {
      if (mapObj.current) {
        mapObj.current.remove();
        mapObj.current = null;
      }
    },
    [],
  );

  const carregar = useCallback(async () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      const r = await fetch(`${apiBase()}/rastreio/${encodeURIComponent(token)}`, { cache: 'no-store' });
      if (!r.ok) {
        setErro(r.status === 404 ? 'Rastreio não encontrado.' : 'Não foi possível carregar o rastreio.');
        return;
      }
      setErro(null);
      setDados((await r.json()) as Dados);
    } catch {
      /* silencioso — polling */
    } finally {
      setCarregando(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    carregar();
    const t = setInterval(carregar, 8000); // ~2s à frente do envio do app (10s) — pega a nova posição logo
    const onVis = () => {
      if (typeof document !== 'undefined' && !document.hidden) carregar();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [carregar, token]);

  // Reconcilia marcadores (loja + entregador + destino) e enquadra na 1ª vez.
  useEffect(() => {
    const L = Lref.current;
    const map = mapObj.current;
    if (!pronto || !L || !map || !dados) return;
    if (['entregue', 'concluido'].includes(dados.status)) return; // rastreio encerrado após a entrega
    const pts: [number, number][] = [];

    // De onde o pedido sai (pedido do dono, 07/12/2026: o mapa mostrava só a casa do cliente): a loja num badge branco.
    if (dados.loja) {
      const pos: [number, number] = [dados.loja.lat, dados.loja.lng];
      pts.push(pos);
      const html =
        `<div style="transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;">` +
        `<div title="Loja" style="background:#fff;display:grid;place-items:center;width:30px;height:30px;border-radius:999px;box-shadow:0 2px 6px rgba(0,0,0,.3);border:2px solid ${NAVY};font-size:15px;line-height:1;">🏪</div>` +
        `<div style="width:2px;height:8px;background:${NAVY};"></div></div>`;
      const icon = L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] });
      if (lojaMk.current) lojaMk.current.setLatLng(pos).setIcon(icon);
      else lojaMk.current = L.marker(pos, { icon }).addTo(map);
    } else if (lojaMk.current) {
      map.removeLayer(lojaMk.current);
      lojaMk.current = null;
    }

    if (dados.destino) {
      const pos: [number, number] = [dados.destino.lat, dados.destino.lng];
      pts.push(pos);
      // Destino do cliente: casinha num badge navy, sem texto.
      const html =
        `<div style="transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;">` +
        `<div title="Endereço de entrega" style="background:${NAVY};display:grid;place-items:center;width:30px;height:30px;border-radius:999px;box-shadow:0 2px 6px rgba(0,0,0,.3);border:2px solid #fff;font-size:15px;line-height:1;">🏠</div>` +
        `<div style="width:2px;height:8px;background:${NAVY};"></div></div>`;
      const icon = L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] });
      if (destMk.current) destMk.current.setLatLng(pos).setIcon(icon);
      else destMk.current = L.marker(pos, { icon }).addTo(map);
    }

    const dp = dados.entregador?.pos;
    if (dp) {
      const pos: [number, number] = [dp.lat, dp.lng];
      pts.push(pos);
      // Ícone do entregador: moto de delivery (🛵) num badge dourado.
      const html =
        `<div style="transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;">` +
        `<div title="Entregador" style="background:${OURO};display:grid;place-items:center;width:38px;height:38px;border-radius:999px;box-shadow:0 2px 6px rgba(0,0,0,.35);border:2px solid #fff;font-size:22px;line-height:1;">🛵</div>` +
        `<div style="width:2px;height:9px;background:${OURO};"></div></div>`;
      const icon = L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] });
      if (driverMk.current) driverMk.current.setLatLng(pos).setIcon(icon);
      else driverMk.current = L.marker(pos, { icon }).addTo(map);
    }

    // Rota real (OSRM) — traçado pelas ruas do entregador até o destino. Atualiza quando o
    // backend recalcula (entregador andou). Sem rota (OSRM fora / não despachado) → remove.
    const geo = dados.rota?.geometry;
    if (geo) {
      const linha = decodePolyline6(geo);
      if (linha.length) {
        pts.push(...linha);
        if (rotaLine.current) rotaLine.current.setLatLngs(linha);
        else rotaLine.current = L.polyline(linha, { color: OURO, weight: 5, opacity: 0.85 }).addTo(map);
      }
    } else if (rotaLine.current) {
      map.removeLayer(rotaLine.current);
      rotaLine.current = null;
    }

    if (pts.length && !enquadrado.current) {
      if (pts.length === 1) map.setView(pts[0], 15);
      else map.fitBounds(pts, { padding: [60, 60], maxZoom: 16 });
      enquadrado.current = true;
    }
  }, [dados, pronto]);

  const entregue = dados && ['entregue', 'concluido'].includes(dados.status);

  return (
    <main style={{ minHeight: '100dvh', background: '#eef1f5', color: NAVY, fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ maxWidth: 560, margin: '0 auto', padding: '18px 16px 40px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <span style={{ fontSize: 22 }}>🛵</span>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.08em', color: '#7a8a9c', textTransform: 'uppercase' }}>
              Acompanhe sua entrega
            </div>
            {/* O título da página (h1): o assistente que recebe o link lê "Pedido #N" antes do resto (PO-5). */}
            <h1 style={{ fontSize: 18, fontWeight: 800, margin: 0, lineHeight: 'inherit' }}>
              {dados?.numero != null ? `Pedido #${dados.numero}` : 'Rastreio'}
            </h1>
          </div>
        </div>

        {carregando && !dados ? (
          <p style={{ color: '#7a8a9c' }}>Carregando…</p>
        ) : erro ? (
          <div style={{ background: '#fff', border: '1px solid #d9e0e8', borderRadius: 14, padding: 24, textAlign: 'center' }}>
            <p style={{ fontSize: 15 }}>{erro}</p>
            <p style={{ fontSize: 13, color: '#7a8a9c', marginTop: 6 }}>Confira o link com a loja.</p>
          </div>
        ) : dados ? (
          <>
            {/* A situação e a previsão em texto, no topo (PO-5): quem lê a página sem o mapa (leitor de tela, assistente) ouve
                "Saiu para entrega · ~12 min" quando muda. Sem o endereço do cliente nem o nome do entregador. */}
            <div
              role="status"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 8,
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <span
                style={{
                  background: entregue ? '#d7ece5' : '#f8ecd6',
                  color: entregue ? '#0e7c66' : '#7a5011',
                  border: `1px solid ${entregue ? '#0e7c66' : OURO}`,
                  borderRadius: 999,
                  padding: '5px 12px',
                  fontSize: 13,
                  fontWeight: 700,
                }}
              >
                {entregue ? '✅ ' : dados.volta ? '🏪 ' : '🛵 '}
                {dados.statusLabel}
              </span>
              {dados.etaMin != null && !entregue && (
                <span style={{ fontSize: 13, color: '#48586a', fontWeight: 600 }}>· ~{dados.etaMin} min</span>
              )}
            </div>

            {dados.codigoEntrega && (
              <div
                style={{
                  background: '#f8ecd6',
                  border: `1px solid ${OURO}`,
                  borderRadius: 12,
                  padding: '12px 16px',
                  marginBottom: 12,
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: 12, color: '#7a5011', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em' }}>
                  Código de entrega
                </div>
                <div style={{ fontSize: 32, fontWeight: 800, letterSpacing: '.25em', color: NAVY, fontFamily: 'ui-monospace, monospace', marginTop: 2 }}>
                  {dados.codigoEntrega}
                </div>
                <div style={{ fontSize: 12.5, color: '#48586a', marginTop: 2 }}>
                  Informe este código ao entregador para confirmar a entrega.
                </div>
              </div>
            )}

            {!dados.codigoEntrega && dados.codigoNoAppDe && (
              <div
                role="note"
                style={{
                  background: '#f8ecd6',
                  border: `1px solid ${OURO}`,
                  borderRadius: 12,
                  padding: '10px 16px',
                  marginBottom: 12,
                  textAlign: 'center',
                  fontSize: 13.5,
                  color: NAVY,
                }}
              >
                🔑 Na entrega, informe ao entregador o código que aparece no app da {dados.codigoNoAppDe}.
              </div>
            )}

            {dados.deFora && !entregue && (
              <div
                role="note"
                style={{ background: '#f8ecd6', border: `1px solid ${OURO}`, borderRadius: 12, padding: '10px 16px', marginBottom: 12, textAlign: 'center', fontSize: 13.5, color: NAVY, overflowWrap: 'anywhere' }}
              >
                🛵 {textoDoDeFora(dados.deFora, (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))}
                {mapaDoServico(dados.deFora) && (
                  <div style={{ marginTop: 6 }}>
                    <a href={mapaDoServico(dados.deFora)!} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', padding: '8px 4px', fontWeight: 700, color: NAVY, textDecoration: 'underline' }}>
                      Ver onde ele está
                    </a>
                  </div>
                )}
              </div>
            )}

            {dados.volta && !entregue && (
              <div
                role="note"
                style={{ background: '#f8ecd6', border: `1px solid ${OURO}`, borderRadius: 12, padding: '10px 16px', marginBottom: 12, textAlign: 'center', fontSize: 13.5, color: NAVY }}
              >
                {textoDaVolta(dados.volta)}
              </div>
            )}

            {entregue ? (
              // Após a entrega, o acompanhamento ao vivo encerra (o link "expira"): o agradecimento e, se a loja ligou,
              // o "Como foi o pedido?" (a nota do pedido — mig 453).
              <>
                <div style={{ background: '#fff', border: '1px solid #d9e0e8', borderRadius: 14, padding: 28, textAlign: 'center', boxShadow: '0 8px 24px rgba(15,34,48,.06)' }}>
                  <div style={{ fontSize: 40 }}>✅</div>
                  <p style={{ fontSize: 15, fontWeight: 700, color: NAVY, margin: '8px 0 4px' }}>Pedido entregue</p>
                  <p style={{ fontSize: 13, color: '#48586a' }}>Bom apetite! 🍽️ O acompanhamento ao vivo foi encerrado.</p>
                </div>
                {/* O prêmio surpresa do Clube (mig 474): antes da nota — o prêmio sai na entrega, nunca em troca da nota. */}
                <PremioDoPedido caminho={`/rastreio/${encodeURIComponent(token)}/premio`} />
                {/* O selo do álbum do Clube (mig 479): "Você ganhou o selo de novembro — 3 de 4". */}
                <SeloDoPedido token={token} />
                {/* A meta do mês do Clube (A3): a barra dos pedidos do mês. */}
                <MetaDoPedido token={token} />
                <ComoFoiOPedido token={token} />
              </>
            ) : (
              <>
                <div style={{ background: '#fff', border: '1px solid #d9e0e8', borderRadius: 14, overflow: 'hidden', boxShadow: '0 8px 24px rgba(15,34,48,.06)' }}>
                  <div ref={initMap} style={{ height: 360, width: '100%' }} />
                </div>
                {legendaDoMapa(dados) && (
                  <p style={{ fontSize: 12, color: '#7a8a9c', marginTop: 8 }}>{legendaDoMapa(dados)}</p>
                )}
                <p style={{ fontSize: 13, color: '#48586a', marginTop: 8 }}>{textoDoMapa(dados)}</p>
              </>
            )}
          </>
        ) : null}
      </div>
    </main>
  );
}
