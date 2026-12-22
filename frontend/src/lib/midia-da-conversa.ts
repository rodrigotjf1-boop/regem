// O QUE A CONVERSA DO WHATSAPP MOSTRA NO LUGAR DO TEXTO (Delivery › WhatsApp e a conversa do caso no Atendimento — 22/12/2026,
// o dono: "mídias não estão aparecendo na conversa"). O servidor diz o tipo no campo `midia` com os nomes de
// `backend/src/modules/whatsapp/conversa-na-tela.ts` (`MIDIAS_DA_TELA`); cada nome tem aqui o seu jeito de aparecer — o
// `check:conversa-whatsapp` confere que nenhum fica de fora (V74). Antes, só a foto abria e o resto era "[mídia]".

/** A foto e a figurinha: a miniatura que amplia (`MidiaMsg`). */
export const FOTOS_DA_CONVERSA = ['imagem', 'figurinha'] as const;

/** Os arquivos que se ouvem, veem ou baixam pelo servidor (`GET whatsapp/midia`), com as frases de cada um. */
export const ARQUIVO_DA_CONVERSA: Record<string, { icone: string; nome: string; acao: string; abrindo: string; o: string }> = {
  audio: { icone: '🎤', nome: 'Áudio', acao: 'Ouvir o áudio', abrindo: 'Abrindo o áudio…', o: 'o áudio' },
  video: { icone: '🎬', nome: 'Vídeo', acao: 'Ver o vídeo', abrindo: 'Abrindo o vídeo…', o: 'o vídeo' },
  documento: { icone: '📄', nome: 'Documento', acao: 'Baixar o documento', abrindo: 'Baixando o documento…', o: 'o documento' },
};

/**
 * O que não tem arquivo para abrir: a frase que a conversa mostra. A "não repassada" é a mensagem que a API oficial da Meta
 * entrega SEM o conteúdo (`type: unsupported` — a enquete, o GIF, a mensagem editada, e a primeira mensagem de um contato
 * novo no número que também usa o app WhatsApp Business: erros 131051 e 131060 da Meta).
 */
export const AVISO_DA_MIDIA: Record<string, string> = {
  nao_suportada:
    '⚠️ O WhatsApp não repassou esta mensagem ao Regem (é um tipo que a API oficial não entrega, como enquete, GIF ou mensagem editada, ou a primeira mensagem de um contato novo). Veja no WhatsApp Business do celular da loja ou peça ao cliente para mandar de novo.',
  editada: '✏️ Uma mensagem foi editada — o texto novo aparece no WhatsApp do celular da loja.',
  contato: '👤 Contato compartilhado — veja no WhatsApp do celular da loja.',
  reacao: 'Reagiu a uma mensagem',
  outro: 'Esta caixa ainda não mostra este tipo de mensagem — veja no WhatsApp do celular da loja.',
};

/** Todos os nomes que a conversa sabe mostrar (o check compara com os do servidor). */
export const MIDIAS_QUE_A_CONVERSA_MOSTRA: string[] = [
  ...FOTOS_DA_CONVERSA,
  ...Object.keys(ARQUIVO_DA_CONVERSA),
  'localizacao',
  ...Object.keys(AVISO_DA_MIDIA),
];

/** A localização que o cliente mandou ("[localização] -22.9,-43.2", o texto que o servidor guarda): os números, ou `null`. */
export function localizacaoDe(texto: unknown): { lat: number; lng: number } | null {
  const m = /\[localiza[cç][aã]o\]\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i.exec(String(texto ?? ''));
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/** O mapa aberto no ponto (OpenStreetMap, o mesmo mapa do Regem). */
export function linkDoMapa(p: { lat: number; lng: number }): string {
  return `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=17/${p.lat}/${p.lng}`;
}

/** O texto da localização sem a etiqueta "[localização]" (a que a loja mandou guarda o nome e o endereço). */
export function textoDaLocalizacao(texto: unknown): string {
  return String(texto ?? '').replace(/\[localiza[cç][aã]o\]\s*/i, '').trim();
}

/**
 * O arquivo de um data URL em bytes, para o navegador tocar ou baixar por um endereço `blob:` — a política de conteúdo do
 * app não deixa ler `data:` pelo `fetch`. `null` = não é um data URL em base64.
 */
export function bytesDoDataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const virgula = String(dataUrl ?? '').indexOf(',');
  if (virgula < 0) return null;
  const cabeca = dataUrl.slice(0, virgula);
  if (!cabeca.startsWith('data:') || !/;base64$/i.test(cabeca)) return null;
  const mime = cabeca.slice(5).split(';')[0].trim().toLowerCase() || 'application/octet-stream';
  let bin: string;
  try {
    bin = atob(dataUrl.slice(virgula + 1));
  } catch {
    return null;
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { mime, bytes };
}

const EXTENSAO: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.oasis.opendocument.text': 'odt',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'audio/wav': 'wav',
  'audio/webm': 'webm',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'video/webm': 'webm',
};

const NOME_DO_TIPO: Record<string, string> = { audio: 'audio', video: 'video', documento: 'documento' };

/** O nome do arquivo baixado: o tipo, o fim do id da mensagem e a extensão pelo tipo conferido (o resto, `.bin`). */
export function nomeParaBaixar(mime: string, id: string, midia: string): string {
  const pedaco = String(id ?? '').replace(/[^A-Za-z0-9]/g, '').slice(-12) || 'arquivo';
  const ext = EXTENSAO[String(mime ?? '').toLowerCase()] ?? 'bin';
  return `${NOME_DO_TIPO[midia] ?? 'arquivo'}-whatsapp-${pedaco}.${ext}`;
}

/** O `code` da recusa definitiva do servidor (`MIDIA_NAO_ABRE`, em `conversa-na-tela.ts`) — o check compara os dois lados. */
export const MIDIA_NAO_ABRE = 'MIDIA_NAO_ABRE';

/**
 * Vale oferecer "tentar de novo"? Não quando a recusa é DEFINITIVA: o 404 (a mídia não ficou guardada, passou do prazo da
 * Meta) e a recusa com o código `MIDIA_NAO_ABRE` (passa de 16 MB, o tipo não confere, a mensagem não tem arquivo) — cada
 * toque baixaria o arquivo de novo para dar o mesmo "não". O resto (a Meta ou a Evolution não entregou agora, sem conexão,
 * 5xx) é passageiro.
 */
export function valeTentarDeNovo(status: number | undefined, code: string | undefined): boolean {
  return status !== 404 && code !== MIDIA_NAO_ABRE;
}

/** O áudio ou o vídeo que o navegador não toca (AMR, 3GP): o motivo e o que fazer — baixar e ouvir/ver no computador. */
export function naoTocaNoNavegador(midia: string, mime: string): string {
  const tipo = String(mime ?? '').split('/')[1]?.toUpperCase() || 'deste tipo';
  return midia === 'video'
    ? `Este navegador não passa vídeo ${tipo}. Baixe o vídeo para ver no computador.`
    : `Este navegador não toca áudio ${tipo}. Baixe o áudio para ouvir no computador.`;
}

/**
 * Quantos arquivos abertos (áudio, vídeo, documento — até 16 MB cada) a aba guarda para não baixar de novo ao rolar a
 * conversa. Os mais antigos saem, e o endereço `blob:` deles é liberado (`URL.revokeObjectURL`) — sem isso, o turno inteiro
 * com o Regem aberto prendia cada arquivo na memória da aba.
 */
export const ARQUIVOS_GUARDADOS = 8;

/**
 * O cache dos arquivos abertos, com teto: guarda os `teto` mais recentes; o que passa sai e é liberado (`liberar`), MENOS o
 * que está na tela agora (`usar` marca; a função que ele devolve desmarca, e só então o arquivo pode sair). Sem DOM: o
 * `check:conversa-whatsapp` prova com um `liberar` de mentira.
 */
export function criarCacheDeArquivos(teto: number, liberar: (url: string) => void) {
  type Item = { url: string; mime: string; usos: number };
  const itens = new Map<string, Item>(); // a ordem do Map = o uso mais recente por último
  // `manter`: o que acabou de entrar não sai na mesma hora (com todos os outros na tela, ele sairia antes de aparecer).
  const podar = (manter?: string) => {
    for (const [k, v] of Array.from(itens.entries())) {
      if (itens.size <= teto) break;
      if (v.usos > 0 || k === manter) continue;
      itens.delete(k);
      liberar(v.url);
    }
  };
  return {
    pegar(chave: string): { url: string; mime: string } | null {
      const v = itens.get(chave);
      if (!v) return null;
      itens.delete(chave);
      itens.set(chave, v);
      return { url: v.url, mime: v.mime };
    },
    /** Guarda o arquivo aberto agora. Se a chave já tinha outro (duas aberturas juntas), fica o primeiro e o novo é liberado. */
    guardar(chave: string, url: string, mime: string): { url: string; mime: string } {
      const ja = itens.get(chave);
      if (ja) {
        if (ja.url !== url) liberar(url);
        return { url: ja.url, mime: ja.mime };
      }
      itens.set(chave, { url, mime, usos: 0 });
      podar(chave);
      return { url, mime };
    },
    /** Marca o arquivo como na tela; devolve a função que desmarca (chamada ao sair da tela). */
    usar(chave: string): () => void {
      const v = itens.get(chave);
      if (!v) return () => undefined;
      v.usos += 1;
      let solto = false;
      return () => {
        if (solto) return;
        solto = true;
        v.usos -= 1;
        podar();
      };
    },
    tamanho: () => itens.size,
  };
}
