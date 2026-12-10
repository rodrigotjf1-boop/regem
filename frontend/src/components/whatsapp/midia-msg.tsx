'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { FotoAmpliada } from './foto-ampliada';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Peças da conversa do WhatsApp usadas pela caixa (Delivery › WhatsApp) e pelo caso da central (Atendimento).

/** Mesmo cliente? Tolera o 55 e o 9º dígito comparando o final do número. */
export const mesmoNumero = (a?: string, b?: string) => {
  const x = String(a ?? '').replace(/\D/g, '');
  const y = String(b ?? '').replace(/\D/g, '');
  if (!x || !y) return false;
  return x === y || x.endsWith(y) || y.endsWith(x) || x.slice(-8) === y.slice(-8);
};

// O texto que a conexão põe quando a mídia não tem legenda (Evolution: "📷 Imagem"; API oficial: vazio). Não é
// legenda de verdade: some de baixo da foto e vira o rótulo do tipo.
const SEM_LEGENDA = new Set(['📷 Imagem', '🏷️ Figurinha', '🎤 Áudio', '📄 Documento', '[mídia]', '[foto]', '[imagem]', '[midia]']);

/** A legenda que a pessoa escreveu junto da mídia — vazio quando o texto é só o marcador do tipo. */
export function legendaDe(texto: unknown): string {
  const t = String(texto ?? '').trim();
  return SEM_LEGENDA.has(t) ? '' : t;
}

const ROTULO: Record<string, string> = {
  audio: '🎤 Áudio',
  video: '🎬 Vídeo',
  documento: '📄 Documento',
};

/** O motivo que o servidor deu (a Meta guarda a foto por 7 dias, a foto não ficou guardada…), nunca um "erro" seco. */
function motivoDoErro(e: unknown): { texto: string; tentarDeNovo: boolean } {
  if (e instanceof ApiError) {
    // 404 = a foto não existe mais para abrir (passou do prazo da Meta, não ficou guardada): tentar de novo não muda.
    return { texto: e.message || 'Não consegui abrir a foto.', tentarDeNovo: e.status !== 404 };
  }
  return { texto: 'Não consegui abrir a foto.', tentarDeNovo: true };
}

// Miniatura de mídia no chat (igual ao WhatsApp): por padrão não baixa — mostra um cartão "Toque para ver a foto"; com
// "carregar fotos" ligado, baixa sozinha. Cache por id evita rebaixar ao rolar. `jid` = primeiro jid da conversa; a
// mídia vem sob demanda do servidor (`GET whatsapp/midia`: pela Evolution ou, na API oficial, pela Meta — a foto achada
// na mensagem desta empresa). Tocar na foto amplia; a legenda fica embaixo.
const midiaCache = new Map<string, string>();
export function MidiaMsg({ m, jid, auto }: { m: any; jid: string; auto: boolean }) {
  const [src, setSrc] = useState<string | null>(midiaCache.get(m.id) ?? null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<{ texto: string; tentarDeNovo: boolean } | null>(null);
  const [ampliada, setAmpliada] = useState(false);
  const foto = m.midia === 'imagem' || m.midia === 'figurinha';
  const legenda = legendaDe(m.texto);

  const carregar = useCallback(async () => {
    if (src || carregando) return;
    setCarregando(true);
    setErro(null);
    try {
      const r: any = await api.whatsappMidia(m.midiaKey?.id ?? m.id, jid, !!m.fromMe);
      if (r?.dataUrl) {
        midiaCache.set(m.id, r.dataUrl);
        setSrc(r.dataUrl);
      } else setErro({ texto: 'Não consegui abrir a foto.', tentarDeNovo: true });
    } catch (e) {
      setErro(motivoDoErro(e));
    } finally {
      setCarregando(false);
    }
  }, [src, carregando, m, jid]);

  useEffect(() => {
    // Só a primeira tentativa é sozinha: a foto que não abriu espera o toque (não insiste a cada mensagem nova).
    if (auto && m.midia === 'imagem' && !src && !erro) carregar();
  }, [auto, m.midia, src, erro, carregar]);

  // Vídeo, áudio e documento: sem miniatura — o rótulo do tipo e a legenda, se houver.
  if (!foto) {
    const rotulo = ROTULO[m.midia] ?? '[mídia]';
    return <span className="whitespace-pre-wrap break-words">{legenda ? `${rotulo} · ${legenda}` : rotulo}</span>;
  }
  const quem = m.fromMe ? 'Foto enviada pela loja' : 'Foto enviada pelo cliente';
  if (src) {
    return (
      <span className="block min-w-0">
        <button
          type="button"
          onClick={() => setAmpliada(true)}
          className="block max-w-full rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${quem} — ampliar`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={legenda || quem} className="max-h-52 max-w-full rounded-md object-contain" />
        </button>
        {legenda && <span className="mt-1 block whitespace-pre-wrap break-words">{legenda}</span>}
        {ampliada && <FotoAmpliada src={src} legenda={legenda} daLoja={!!m.fromMe} id={String(m.id)} aoFechar={() => setAmpliada(false)} />}
      </span>
    );
  }
  return (
    <span className="block min-w-0">
      {erro && !erro.tentarDeNovo ? (
        <span className="block rounded-md border border-current/20 px-3 py-2 text-xs" role="status">
          📷 {erro.texto}
        </span>
      ) : (
        <button
          type="button"
          onClick={carregar}
          disabled={carregando}
          className="flex min-h-11 items-center gap-2 rounded-md border border-current/20 px-3 py-2 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden="true">📷</span>
          <span className="min-w-0 break-words">
            {carregando
              ? 'Abrindo a foto…'
              : erro
                ? `${erro.texto} Toque para tentar de novo.`
                : m.midia === 'figurinha'
                  ? 'Figurinha — toque para ver'
                  : 'Toque para ver a foto'}
          </span>
        </button>
      )}
      {legenda && <span className="mt-1 block whitespace-pre-wrap break-words">{legenda}</span>}
    </span>
  );
}
