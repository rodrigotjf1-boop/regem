import { AsyncLocalStorage } from 'node:async_hooks';
import { uuidDeChave } from './id-deterministico';

// A AVALIAÇÃO AUTOMÁTICA DO ATENDENTE (Q1 do `docs/plano-atendente-qualidade.md`; protótipo `mockups/regem-avaliacao-atendente.html`,
// aprovado pelo dono em 01/12/2026 — AV-2): o atendente conversa com um cliente simulado numa EMPRESA DE AVALIAÇÃO de verdade no
// banco da nuvem (monta pedido, muda, cancela e abre caso de verdade), por um canal que NUNCA envia nada — cada resposta fica
// guardada na rodada. Aqui fica o que o transporte e os outros módulos precisam saber sem depender do módulo do atendente (o do
// WhatsApp não pode depender dele):
//  • a empresa e a instância da avaliação: ids FIXOS (nenhuma leitura no caminho de envio);
//  • o COLETOR da conversa (AsyncLocalStorage, como a memória da resposta): o que o transporte pegou dentro de uma vez da
//    avaliação vai para a lista dela; fora dela (uma rotina que roda sozinha), é descartado — nunca enviado.

/** A empresa de avaliação: "Avaliação do atendente (DMS)" — da distribuição, nunca uma loja. */
export const ID_DA_EMPRESA_DE_AVALIACAO = uuidDeChave('regem:empresa-de-avaliacao-do-atendente');
/** A instância do WhatsApp (Evolution) da empresa de avaliação: não existe na Evolution — o transporte a reconhece e não envia. */
export const INSTANCIA_DA_AVALIACAO = 'regem-avaliacao-do-atendente';

export const ehEmpresaDeAvaliacao = (tenantId: unknown): boolean => String(tenantId ?? '') === ID_DA_EMPRESA_DE_AVALIACAO;

/** O que o atendente "mandaria" ao cliente — guardado em vez de enviado. */
export type SaidaDaAvaliacao = {
  /** texto, opcoes (botões, enquete ou lista), audio, imagem, localizacao, reacao, presenca ou outro. */
  tipo: string;
  numero: string | null;
  texto: string | null;
  opcoes?: string[];
  em: string;
};

const coletor = new AsyncLocalStorage<SaidaDaAvaliacao[]>();

/** Roda `fn` com o coletor desta vez da avaliação: o que o transporte pegar vai para `saidas`. */
export function comColetorDaAvaliacao<T>(saidas: SaidaDaAvaliacao[], fn: () => Promise<T>): Promise<T> {
  return coletor.run(saidas, fn);
}

/** A instância pelo caminho da Evolution (`/message/sendText/{instância}`, `/chat/sendPresence/{instância}`). */
export function instanciaDoCaminho(path: string): string {
  try {
    return decodeURIComponent(String(path ?? '').split('?')[0].split('/')[3] ?? '');
  } catch {
    return '';
  }
}

/** O caminho é de um envio para a instância da avaliação? */
export const caminhoDaAvaliacao = (path: string): boolean => instanciaDoCaminho(path) === INSTANCIA_DA_AVALIACAO;

/** O que o corpo da Evolution levava, legível (o texto, a legenda, a pergunta e as opções da enquete). */
export function saidaDoCorpo(path: string, corpo: unknown): SaidaDaAvaliacao {
  let j: any = {};
  try {
    j = typeof corpo === 'string' ? JSON.parse(corpo) : (corpo ?? {});
  } catch {
    j = {};
  }
  const rota = String(path ?? '').split('/')[2] ?? '';
  const numero = typeof j?.number === 'string' ? j.number : null;
  const em = new Date().toISOString();
  if (rota === 'sendText') return { tipo: 'texto', numero, texto: String(j?.text ?? ''), em };
  if (rota === 'sendPoll')
    return { tipo: 'opcoes', numero, texto: String(j?.name ?? ''), opcoes: Array.isArray(j?.values) ? j.values.map(String) : [], em };
  if (rota === 'sendWhatsAppAudio' || rota === 'sendAudio') return { tipo: 'audio', numero, texto: '[o atendente mandaria um áudio]', em };
  if (rota === 'sendMedia') return { tipo: 'imagem', numero, texto: String(j?.caption ?? '') || '[imagem]', em };
  if (rota === 'sendLocation') return { tipo: 'localizacao', numero, texto: String(j?.name ?? j?.address ?? '[localização]'), em };
  if (rota === 'sendReaction') return { tipo: 'reacao', numero, texto: String(j?.reaction ?? ''), em };
  if (rota === 'sendPresence') return { tipo: 'presenca', numero, texto: null, em };
  return { tipo: 'outro', numero, texto: null, em };
}

let enviosDaAvaliacao = 0;

/**
 * O "envio" para a instância da avaliação: guarda no coletor da vez (fora dela, descarta) e devolve a mesma forma da Evolution
 * (`{ key: { id } }`, 201) — quem chamou segue como se tivesse saído. Nunca chega à rede.
 */
export function responderPelaAvaliacao(path: string, corpo: unknown): Response {
  const saidas = coletor.getStore();
  const s = saidaDoCorpo(path, corpo);
  if (saidas && s.tipo !== 'presenca' && s.tipo !== 'outro') saidas.push(s);
  enviosDaAvaliacao += 1;
  return new Response(JSON.stringify({ key: { id: `avaliacao-${enviosDaAvaliacao}`, remoteJid: `${s.numero ?? ''}@s.whatsapp.net` } }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
}
