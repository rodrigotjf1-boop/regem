'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import {
  ARQUIVO_DA_CONVERSA,
  ARQUIVOS_GUARDADOS,
  AVISO_DA_MIDIA,
  bytesDoDataUrl,
  criarCacheDeArquivos,
  linkDoMapa,
  localizacaoDe,
  naoTocaNoNavegador,
  nomeParaBaixar,
  textoDaLocalizacao,
  valeTentarDeNovo,
} from '@/lib/midia-da-conversa';
import { FotoAmpliada } from './foto-ampliada';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Peças da conversa do WhatsApp usadas pela caixa (Delivery › WhatsApp) e pelo caso da central (Atendimento). Escolher a
// conversa de um número é pelo `mesmoTelefone` (`lib/busca-de-conversa.ts`) — o antigo `mesmoNumero` daqui casava os 8
// últimos e abria outro DDD (revisão de 22/12/2026).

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
    // A recusa definitiva (404, ou o código MIDIA_NAO_ABRE: passa de 16 MB, o tipo não confere, sem arquivo): tentar de novo
    // não muda nada — e cada toque baixaria o arquivo de novo.
    return { texto: e.message || `Não consegui abrir ${o}.`, tentarDeNovo: valeTentarDeNovo(e.status, e.code) };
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
// `data:` pelo `fetch`), guardado por id — rolar a conversa não baixa de novo. Só os últimos `ARQUIVOS_GUARDADOS` ficam: o
// mais antigo sai e o `blob:` dele é liberado (`URL.revokeObjectURL`), menos o que está na tela agora (revisão de
// 22/12/2026 — antes, nada saía e o turno inteiro prendia cada arquivo, até 16 MB cada, na memória da aba).
const arquivoCache = criarCacheDeArquivos(ARQUIVOS_GUARDADOS, (url) => URL.revokeObjectURL(url));

function ArquivoMsg({ m, jid, legenda }: { m: any; jid: string; legenda: string }) {
  const a = ARQUIVO_DA_CONVERSA[m.midia];
  const chave = String(m.id);
  const [arq, setArq] = useState<{ url: string; mime: string } | null>(() => arquivoCache.pegar(chave));
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<{ texto: string; tentarDeNovo: boolean } | null>(null);
  const [baixado, setBaixado] = useState(false);
  // O áudio toca UMA vez, depois do toque em "Ouvir o áudio" — nunca sozinho: com o `autoPlay`, a bolha que voltava à tela
  // (o arquivo já guardado) tocava de novo, e vários áudios juntos ao rolar a conversa (revisão de 22/12/2026).
  const [pediuTocar, setPediuTocar] = useState(false);
  // O navegador não toca este tipo (o AMR, o 3GP): o motivo e "Baixar" no lugar do tocador.
  const [naoToca, setNaoToca] = useState(false);
  const tocador = useRef<HTMLMediaElement | null>(null);

  // Na tela, o arquivo não sai do cache (o `blob:` continua valendo); ao sair, pode sair.
  useEffect(() => (arq ? arquivoCache.usar(chave) : undefined), [chave, arq]);

  useEffect(() => {
    const el = tocador.current;
    if (!arq || !el) return;
    // O tipo que o navegador diz que não toca nem chega a tentar.
    if (el.canPlayType(arq.mime) === '') {
      setNaoToca(true);
      return;
    }
    if (pediuTocar) {
      setPediuTocar(false);
      el.play().catch(() => undefined); // o navegador pode pedir outro toque — os controles ficam na tela
    }
  }, [arq, pediuTocar]);

  function naoTocou() {
    // O `blob:` que saiu do cache (não devia, estando na tela) volta ao botão de abrir; o resto é o tipo que não toca.
    if (!arquivoCache.pegar(chave)) {
      setArq(null);
      return;
    }
    setNaoToca(true);
  }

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
        atual = arquivoCache.guardar(chave, URL.createObjectURL(new Blob([b.bytes as BlobPart], { type: mime })), mime);
        setNaoToca(false);
        if (m.midia === 'audio') setPediuTocar(true);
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
  if (arq && naoToca && (m.midia === 'audio' || m.midia === 'video')) {
    return (
      <span className="block min-w-0">
        <span className="block break-words rounded-md border border-current/20 px-3 py-2 text-xs" role="status">
          {a.icone} {naoTocaNoNavegador(m.midia, arq.mime)}
        </span>
        <a
          href={arq.url}
          download={nomeParaBaixar(arq.mime, chave, m.midia)}
          className="mt-1 inline-flex min-h-11 max-w-full items-center gap-2 rounded-md border border-current/20 px-3 py-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden="true">⬇</span>
          <span className="min-w-0 break-words">{m.midia === 'video' ? 'Baixar o vídeo' : 'Baixar o áudio'}</span>
        </a>
        {legenda && <span className="mt-1 block whitespace-pre-wrap break-words">{legenda}</span>}
      </span>
    );
  }
  if (arq && m.midia === 'audio') {
    return (
      <span className="block min-w-0">
        <audio
          ref={(el) => {
            tocador.current = el;
          }}
          controls
          src={arq.url}
          onError={naoTocou}
          className="block w-64 max-w-full"
          aria-label={`Áudio ${quem}`}
        />
        {legenda && <span className="mt-1 block whitespace-pre-wrap break-words">{legenda}</span>}
      </span>
    );
  }
  if (arq && m.midia === 'video') {
    return (
      <span className="block min-w-0">
        <video
          ref={(el) => {
            tocador.current = el;
          }}
          controls
          src={arq.url}
          onError={naoTocou}
          className="block max-h-60 max-w-full rounded-md"
          aria-label={`Vídeo ${quem}`}
        />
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
