'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import {
  ARQUIVO_DA_CONVERSA,
  AVISO_DA_MIDIA,
  bytesDoDataUrl,
  linkDoMapa,
  localizacaoDe,
  nomeParaBaixar,
  textoDaLocalizacao,
} from '@/lib/midia-da-conversa';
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
const SEM_LEGENDA = new Set(['📷 Imagem', '🏷️ Figurinha', '🎤 Áudio', '🎬 Vídeo', '📄 Documento', '[mídia]', '[foto]', '[imagem]', '[midia]']);

/** A legenda que a pessoa escreveu junto da mídia — vazio quando o texto é só o marcador do tipo. */
export function legendaDe(texto: unknown): string {
  const t = String(texto ?? '').trim();
  return SEM_LEGENDA.has(t) ? '' : t;
}

/** O motivo que o servidor deu (a Meta guarda a mídia por um tempo, a mídia não ficou guardada…), nunca um "erro" seco. */
function motivoDoErro(e: unknown, o: string): { texto: string; tentarDeNovo: boolean } {
  if (e instanceof ApiError) {
    // 404 = a mídia não existe mais para abrir (passou do prazo da Meta, não ficou guardada): tentar de novo não muda.
    return { texto: e.message || `Não consegui abrir ${o}.`, tentarDeNovo: e.status !== 404 };
  }
  return { texto: `Não consegui abrir ${o}.`, tentarDeNovo: true };
}

// Foto: miniatura (igual ao WhatsApp) — por padrão não baixa; mostra um cartão "Toque para ver a foto"; com "carregar
// fotos" ligado, baixa sozinha. Cache por id evita rebaixar ao rolar. `jid` = primeiro jid da conversa; a mídia vem sob
// demanda do servidor (`GET whatsapp/midia`: pela Evolution ou, na API oficial, pela Meta — a mídia achada na mensagem
// desta empresa). Tocar na foto amplia; a legenda fica embaixo. Áudio, vídeo e documento (22/12/2026 — antes, só o
// rótulo): abrem no toque, nunca sozinhos (são maiores) — o áudio toca, o vídeo passa e o documento baixa.
const midiaCache = new Map<string, string>();
export function MidiaMsg({ m, jid, auto }: { m: any; jid: string; auto: boolean }) {
  const legenda = legendaDe(m.texto);
  if (m.midia === 'imagem' || m.midia === 'figurinha') return <FotoMsg m={m} jid={jid} auto={auto} legenda={legenda} />;
  if (ARQUIVO_DA_CONVERSA[m.midia]) return <ArquivoMsg m={m} jid={jid} legenda={legenda} />;
  if (m.midia === 'localizacao') return <LocalizacaoMsg texto={m.texto} />;
  const aviso = AVISO_DA_MIDIA[m.midia] ?? AVISO_DA_MIDIA.outro;
  return (
    <span className="whitespace-pre-wrap break-words" role={m.midia === 'nao_suportada' ? 'note' : undefined}>
      {legenda && m.midia === 'reacao' ? `${aviso} · ${legenda}` : aviso}
    </span>
  );
}

function FotoMsg({ m, jid, auto, legenda }: { m: any; jid: string; auto: boolean; legenda: string }) {
  const [src, setSrc] = useState<string | null>(midiaCache.get(m.id) ?? null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<{ texto: string; tentarDeNovo: boolean } | null>(null);
  const [ampliada, setAmpliada] = useState(false);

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
      setErro(motivoDoErro(e, 'a foto'));
    } finally {
      setCarregando(false);
    }
  }, [src, carregando, m, jid]);

  useEffect(() => {
    // Só a primeira tentativa é sozinha: a foto que não abriu espera o toque (não insiste a cada mensagem nova).
    if (auto && m.midia === 'imagem' && !src && !erro) carregar();
  }, [auto, m.midia, src, erro, carregar]);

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

// O arquivo aberto vira um endereço `blob:` (o navegador toca e baixa por ele; a política de conteúdo não deixa ler o
// `data:` pelo `fetch`), guardado por id enquanto a tela está aberta — rolar a conversa não baixa de novo.
const arquivoCache = new Map<string, { url: string; mime: string }>();

function ArquivoMsg({ m, jid, legenda }: { m: any; jid: string; legenda: string }) {
  const a = ARQUIVO_DA_CONVERSA[m.midia];
  const chave = String(m.id);
  const [arq, setArq] = useState<{ url: string; mime: string } | null>(arquivoCache.get(chave) ?? null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<{ texto: string; tentarDeNovo: boolean } | null>(null);
  const [baixado, setBaixado] = useState(false);

  function baixar(x: { url: string; mime: string }) {
    const link = document.createElement('a');
    link.href = x.url;
    link.download = nomeParaBaixar(x.mime, chave, m.midia);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setBaixado(true);
  }

  async function abrir() {
    if (carregando) return;
    let atual = arq;
    if (!atual) {
      setCarregando(true);
      setErro(null);
      try {
        const r: any = await api.whatsappMidia(m.midiaKey?.id ?? m.id, jid, !!m.fromMe);
        const b = bytesDoDataUrl(String(r?.dataUrl ?? ''));
        if (!b) {
          setErro({ texto: `Não consegui abrir ${a.o}.`, tentarDeNovo: true });
          return;
        }
        // O tipo que o servidor conferiu pelos bytes (`mime`), não o que o arquivo diz de si.
        const mime = String(r?.mime ?? b.mime);
        atual = { url: URL.createObjectURL(new Blob([b.bytes as BlobPart], { type: mime })), mime };
        arquivoCache.set(chave, atual);
        setArq(atual);
      } catch (e) {
        setErro(motivoDoErro(e, a.o));
        return;
      } finally {
        setCarregando(false);
      }
    }
    if (m.midia === 'documento') baixar(atual);
  }

  const quem = m.fromMe ? 'enviado pela loja' : 'enviado pelo cliente';
  if (arq && m.midia === 'audio') {
    return (
      <span className="block min-w-0">
        <audio controls autoPlay src={arq.url} className="block w-64 max-w-full" aria-label={`Áudio ${quem}`} />
        {legenda && <span className="mt-1 block whitespace-pre-wrap break-words">{legenda}</span>}
      </span>
    );
  }
  if (arq && m.midia === 'video') {
    return (
      <span className="block min-w-0">
        <video controls src={arq.url} className="block max-h-60 max-w-full rounded-md" aria-label={`Vídeo ${quem}`} />
        {legenda && <span className="mt-1 block whitespace-pre-wrap break-words">{legenda}</span>}
      </span>
    );
  }
  return (
    <span className="block min-w-0">
      {erro && !erro.tentarDeNovo ? (
        <span className="block break-words rounded-md border border-current/20 px-3 py-2 text-xs" role="status">
          {a.icone} {erro.texto}
        </span>
      ) : (
        <button
          type="button"
          onClick={() => void abrir()}
          disabled={carregando}
          aria-busy={carregando}
          className="flex min-h-11 max-w-full items-center gap-2 rounded-md border border-current/20 px-3 py-2 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden="true">{a.icone}</span>
          <span className="min-w-0 break-words">
            {carregando
              ? a.abrindo
              : erro
                ? `${erro.texto} Toque para tentar de novo.`
                : baixado
                  ? `${a.nome} baixado — toque para baixar de novo`
                  : a.acao}
          </span>
        </button>
      )}
      {legenda && <span className="mt-1 block whitespace-pre-wrap break-words">{legenda}</span>}
    </span>
  );
}

function LocalizacaoMsg({ texto }: { texto: unknown }) {
  const p = localizacaoDe(texto);
  const resto = p ? '' : textoDaLocalizacao(texto);
  return (
    <span className="block min-w-0 break-words">
      <span aria-hidden="true">📍 </span>
      {p ? (
        <a href={linkDoMapa(p)} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
          Localização — ver no mapa
        </a>
      ) : (
        <span className="whitespace-pre-wrap">{resto ? `Localização · ${resto}` : 'Localização'}</span>
      )}
    </span>
  );
}
