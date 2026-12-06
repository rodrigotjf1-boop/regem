import { createHash } from 'node:crypto';
import { horasFaladas } from '../../common/hora-falada';
import { EstiloDaVoz, TONS_DE_QUEM_FALA, TomDeQuemFala, estiloDaVoz } from '../mister/mister-midia.regras';

// A VOZ DO ATENDENTE PELO DMS GRAPH (fase A do plano "o atendente com o jeito do Mister" — o dono, 27/11/2026: "a voz ainda
// não mudou, está robótica… simular respiração nas pausas, calma, alegria, até uma piada leve quando a situação permitir").
// O fluxo do n8n pedia o Gemini TTS direto ao Google em OGG — formato que o Gemini TTS não entrega (só WAV) — e caía sempre
// na reserva (Chirp 3 HD), a voz sem emoção. Agora o fluxo pede a fala ao Regem (`publico/bot/voz`), e o Regem pede ao DMS
// Graph, como o Mister: o Gemini TTS com o tom de cada resposta, convertido em OGG pelo Graph. Regras puras, aqui.

/** Os tons que a transcrição do fluxo devolve na linha "TOM:": os mesmos do Mister (e do `ouvir_audio` do Graph). */
export type TomDoCliente = TomDeQuemFala;

/** O tom que veio do fluxo, só da lista; o resto (vazio, outra palavra) = null (neutro). */
export function tomDoCliente(valor: unknown): TomDoCliente | null {
  const t = String(valor ?? '').trim().toLowerCase();
  return (TONS_DE_QUEM_FALA as readonly string[]).includes(t) ? (t as TomDoCliente) : null;
}

/** O texto que a voz fala: até 1.500 letras (o teto do Graph); o fluxo já manda o principal (~600, ~40 s). */
export const FALA_MAX_DO_ATENDENTE = 1500;
/** O prazo TOTAL da fala (V106): o Graph tem 18 s (Gemini e, se cair, a voz de reserva); o fluxo espera 22 s. */
export const PRAZO_DA_VOZ_DO_ATENDENTE_MS = 20_000;

/**
 * O texto da fala, limpo: sem as marcas do WhatsApp nem emoji; vazio = nada a falar. E escrito como se FALA (o dono,
 * 28/11/2026: a voz disse "o pedido tem 1 vezes número zero sete" — "podendo ser mais humano e dizer 'tem um número 7'"):
 * a quantidade "1x Número 07" vira "1 Número 7" (a voz lia o "x" como "vezes") e o zero na frente de um número some
 * ("Número 07" → "Número 7"), menos em data ("07/12") e valor ("0,50"). A HORA vai por extenso (ERR-1461, o dono em 05/12:
 * o texto dizia "00:30" e a voz disse "meia-noite"): "às 00:30" → "à meia-noite e meia", "às 19:00" → "às sete da noite".
 */
export function textoDaFala(texto: unknown): string {
  const semMarcas = String(texto ?? '')
    .replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu, '')
    .replace(/[*_~`]/g, '');
  return horasFaladas(semMarcas)
    .replace(/(^|[^\p{L}\d])(\d{1,3}) ?[xX×](?=\s+[\p{L}\d])/gu, '$1$2')
    .replace(/(^|[^\d:,./])0(\d)(?!\d|[:/hH]|[.,]\d)/g, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/ +([,.;:!?])/g, '$1')
    .replace(/ *\n */g, '\n')
    .trim()
    .slice(0, FALA_MAX_DO_ATENDENTE)
    .trim();
}

const normal = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/**
 * Onde o atendente nunca ri, além dos temas do Mister: alergia, dinheiro (pagamento, Pix, cobrança, valor, estorno,
 * reembolso) e cancelamento — as mesmas proibições do humor nas instruções (.f41, CARISMA E JOGO DE CINTURA).
 */
const SEM_RISADA_NO_ATENDENTE =
  /\balergi\w*|\balergenic\w*|\bglute\w*|\blactose\b|\bpagamento\w*|\bpag(?:ar|ou|ue|ando)\b|\bpix\b|\bcobran\w*|\bcobr(?:ou|ado|ada|aram)\b|\breembols\w*|\bestorn\w*|\bcancel\w*|\btroco\b/;

/**
 * O estilo da fala do atendente: a MESMA regra do Mister (`estiloDaVoz` — irritado ou preocupado → calma; animado ou
 * brincando → alegria; apressado → direta; perda → séria; risada só com o cliente leve e sem tema ruim), mais as proibições
 * do atendente para a risada, e SEMPRE com as pausas (o ritmo calmo, com respiração entre as frases — contrato 1.8.0 do Graph).
 * Quem decide é este código, nunca a IA, e o texto do cliente nunca vai à instrução de voz (o Graph só recebe valores fixos).
 *
 * A RISADA SÓ COM O CLIENTE BRINCANDO (o dono, 28/11, no primeiro teste da voz nova: "o riso ficou perfeito, porém não pode
 * ser usado em qualquer situação — perguntei sobre o cardápio e a atendente já iniciou com o sorriso"). No Mister, a pessoa
 * animada já ganha a risada; no atendente, o cliente só ANIMADO (uma pergunta comum num tom alegre) recebe a voz alegre, sem
 * rir — a risada fica para quando ele está BRINCANDO, a mesma régua do humor leve das instruções (.f41).
 */
export function estiloDaVozDoAtendente(tom: TomDoCliente | null, resposta: unknown, pergunta?: unknown): EstiloDaVoz & { pausas: true } {
  const base = estiloDaVoz(tom, resposta, pergunta);
  const podeRir =
    base.risada && tom === 'brincando' && !SEM_RISADA_NO_ATENDENTE.test(`${normal(resposta)}\n${normal(pergunta)}`);
  return { tom: base.tom, risada: podeRir, pausas: true };
}

/**
 * A chave de idempotência da fala do atendente no Graph: a empresa, o texto, o estilo e a voz (a mesma resposta repetida
 * não gasta a franquia de novo; com outro estilo, outra chave — o Graph recusa a mesma chave com outro pedido). Diferente
 * da do Mister (`chaveDaFala`): a mesma frase dita pelo Mister, na voz masculina, não pode bater com a do atendente.
 */
export function chaveDaFalaDoAtendente(tenantId: string, texto: string, estilo: { tom: string; risada: boolean; pausas?: boolean }): string {
  const base = `atendente\n${tenantId}\n${texto}\n${estilo.tom}\n${estilo.risada ? 1 : 0}\n${estilo.pausas ? 1 : 0}\nfeminina`;
  return `regem-atendente-${createHash('sha256').update(base).digest('hex').slice(0, 48)}`;
}
