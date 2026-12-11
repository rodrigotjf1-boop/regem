// A FOTO QUE A EQUIPE MANDA AO CLIENTE, NA TELA (Fase 2 do protótipo `mockups/regem-foto-na-conversa.html`, aprovado pelo
// dono em 11/12/2026 com as recomendadas): o 📎 de Delivery › WhatsApp e da conversa do caso no Atendimento. Aqui ficam as
// regras sem tela (o `check:foto-para-mandar` confere):
// - FC-2: a foto vai reduzida a JPG de até 1600 px no lado maior — fica abaixo dos 5 MB e dos 4.096 px da Meta e chega rápido
//   no celular do cliente; a original fica só no computador;
// - o que é foto: o tipo do arquivo ou a extensão (JPG, PNG, WebP e a foto do celular); o servidor confere de novo pelos bytes
//   (`backend/src/modules/whatsapp/foto-para-mandar.ts`);
// - o motivo do erro: a recusa ("nada foi mandado", pode tentar de novo) × a resposta que não veio (a foto pode ter saído —
//   V142: nunca "nada foi mandado").
// Sem importações: o check transpila este arquivo sozinho.

/** FC-2: o lado maior da foto que vai ao cliente. */
export const LADO_MAXIMO_DA_FOTO = 1600;
/** A qualidade do JPG (0 a 1): a foto de 1600 px fica em poucas centenas de KB. */
export const QUALIDADE_DA_FOTO = 0.85;
/** O que o seletor de arquivos oferece. */
export const ACEITA_DA_FOTO = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif';
/** A legenda que a Meta aceita (`caption`): até 1024 letras. */
export const MAX_LEGENDA_DA_FOTO = 1024;

export const DICA_DE_COLAR = 'Ou cole (Ctrl+V) ou arraste a foto para a conversa. JPG, PNG, WebP ou a foto do celular.';
export const FOTO_NAO_ABRIU = 'Não consegui abrir esta foto. Escolha um JPG, PNG ou WebP.';
/** A foto pode ter saído (a resposta não veio): a pessoa confere na conversa antes de mandar de novo. */
export const FOTO_SEM_CONFIRMACAO =
  'Não deu para confirmar se a foto saiu. Veja na conversa: se ela não aparecer em instantes, mande de novo.';

/** O aviso do arquivo que não é foto (o protótipo: "Este arquivo não é uma foto (cardapio.pdf)…"). */
export function avisoDeNaoEFoto(nome: string): string {
  const n = String(nome ?? '').trim();
  return `Este arquivo não é uma foto${n ? ` (${n})` : ''}. Escolha um JPG, PNG ou WebP. Para o cardápio, use "Enviar cardápio" em Delivery › WhatsApp.`;
}

/** O aviso fora da janela de 24 h da API oficial (FC-3), com o nome de quem está na conversa. */
export function avisoDaJanelaDaFoto(nome: string): string {
  const n = String(nome ?? '').trim() || 'O cliente';
  return `${n} não escreve há mais de 24 horas. Pela regra da Meta, foto e texto livres só até 24 horas depois da última mensagem do cliente. Quando escrever de novo, dá para mandar.`;
}

/** É foto? Pelo tipo do arquivo (image/…) ou, sem ele, pela extensão (o HEIC do celular às vezes vem sem tipo). */
export function pareceFoto(arquivo: { type?: string; name?: string } | null | undefined): boolean {
  const tipo = String(arquivo?.type ?? '').toLowerCase();
  if (tipo) return /^image\/(jpeg|png|webp|heic|heif)$/.test(tipo);
  return /\.(jpe?g|png|webp|heic|heif)$/i.test(String(arquivo?.name ?? ''));
}

/** A medida da foto reduzida: o lado maior em até `lado` px, a proporção mantida; foto menor fica como está. */
export function medidaReduzida(largura: number, altura: number, lado = LADO_MAXIMO_DA_FOTO): { largura: number; altura: number } {
  const w = Math.max(1, Math.round(Number(largura) || 0));
  const h = Math.max(1, Math.round(Number(altura) || 0));
  const escala = Math.min(1, lado / Math.max(w, h));
  return { largura: Math.max(1, Math.round(w * escala)), altura: Math.max(1, Math.round(h * escala)) };
}

/** "412 KB", "1,2 MB": o tamanho da foto que vai, na frase "Vai como JPG de 1600 px (412 KB)". */
export function tamanhoLegivel(bytes: number): string {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  return `${(b / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/** A frase da prévia: o lado maior e o tamanho do JPG que vai. */
export function fraseDoTamanho(largura: number, altura: number, bytes: number): string {
  return `Vai como JPG de ${Math.max(largura, altura)} px (${tamanhoLegivel(bytes)}). A foto original fica só no computador.`;
}

/**
 * O motivo do erro ao mandar: sem resposta (rede caída, status 0) e o 503/502/504 (a nuvem ou a Meta não responderam a
 * tempo) = INCERTA — a foto pode ter saído; o resto (400 com o motivo do servidor, 429, 401…) = a recusa, com o texto dele.
 */
export function motivoDoEnvioDaFoto(e: unknown): { texto: string; incerta: boolean } {
  const status = Number((e as { status?: unknown } | null)?.status);
  const msg = String((e as { message?: unknown } | null)?.message ?? '').trim();
  if (!Number.isFinite(status) || status === 0 || status === 502 || status === 503 || status === 504)
    return { texto: FOTO_SEM_CONFIRMACAO, incerta: true };
  return { texto: msg || 'A foto não foi mandada. Tente de novo.', incerta: false };
}
