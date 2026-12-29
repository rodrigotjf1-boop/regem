import { AsyncLocalStorage } from 'node:async_hooks';
import { uuidDeChave } from './id-deterministico';

// A AVALIAÇÃO AUTOMÁTICA DO ATENDENTE (Q1 do `docs/plano-atendente-qualidade.md`; protótipo `mockups/regem-avaliacao-atendente.html`,
// aprovado pelo dono em 01/12/2026 — AV-2): o atendente conversa com um cliente simulado numa EMPRESA DE AVALIAÇÃO de verdade no
// banco da nuvem (monta pedido, muda, cancela e abre caso de verdade), por um canal que NUNCA envia nada — cada resposta fica
// guardada na rodada. Aqui fica o que o transporte e os outros módulos precisam saber sem depender do módulo do atendente (o do
// WhatsApp não pode depender dele):
//  • a empresa, a instância (Evolution) e o número da API oficial da avaliação: ids FIXOS (nenhuma leitura no caminho de envio).
//    Desde 04/12/2026 a avaliação fala pela API OFICIAL, como a loja real (o `PHONE_ID_DA_AVALIACAO`); a instância continua
//    reconhecida pelo transporte da Evolution — nada sai por nenhum dos dois;
//  • o COLETOR da conversa (AsyncLocalStorage, como a memória da resposta): o que o transporte pegou dentro de uma vez da
//    avaliação vai para a lista dela; fora dela (uma rotina que roda sozinha), é descartado — nunca enviado.

/** A empresa de avaliação: "Avaliação do atendente (DMS)" — da distribuição, nunca uma loja. */
export const ID_DA_EMPRESA_DE_AVALIACAO = uuidDeChave('regem:empresa-de-avaliacao-do-atendente');
/** A instância do WhatsApp (Evolution) da empresa de avaliação: não existe na Evolution — o transporte a reconhece e não envia. */
export const INSTANCIA_DA_AVALIACAO = 'regem-avaliacao-do-atendente';
/**
 * O NÚMERO DA API OFICIAL da empresa de avaliação (pedido do dono, 04/12/2026 — "a avaliação pela API oficial": a loja real fala pela
 * Cloud API da Meta, com botões, lista e o botão "Ver cardápio" que a Evolution não tem). Só zeros: a Meta nunca dá esse id a um
 * número. Só dígitos, como os ids da Meta (o "digitando" confere o formato). O transporte (`whatsapp-cloud.service.ts`,
 * `pedirAMeta`) o reconhece no caminho da Graph e NUNCA chama a Meta por ele.
 */
export const PHONE_ID_DA_AVALIACAO = '000000000000000';

export const ehEmpresaDeAvaliacao = (tenantId: unknown): boolean => String(tenantId ?? '') === ID_DA_EMPRESA_DE_AVALIACAO;

/** O que o atendente "mandaria" ao cliente — guardado em vez de enviado. */
export type SaidaDaAvaliacao = {
  /**
   * texto, opcoes (botões, enquete ou lista), link (o botão "Ver cardápio" da API oficial), audio, imagem, localizacao, reacao,
   * formulario, modelo, documento, presenca ou outro.
   */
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

/** Está dentro de uma vez da avaliação (o atendente respondendo ao cliente simulado)? */
export const dentroDaAvaliacao = (): boolean => coletor.getStore() !== undefined;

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

// ─────────────────────────────── a API oficial (Cloud API da Meta) ───────────────────────────────

/** As partes do caminho de um endereço da Graph (`https://graph.facebook.com/{versão}/{id}/messages` → ['{versão}', '{id}', 'messages']). */
function partesDaGraph(url: string): string[] | null {
  try {
    const u = new URL(String(url ?? ''));
    if (u.hostname !== 'graph.facebook.com') return null;
    return u.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  } catch {
    return null;
  }
}

/** O endereço é da Graph (a Meta)? */
export const enderecoDaGraph = (url: string): boolean => partesDaGraph(url) !== null;

/** O endereço é da Graph PARA o número da avaliação (`/{versão}/{PHONE_ID_DA_AVALIACAO}/…` — mensagens, mídia, leitura do número)? */
export function enderecoDaGraphDaAvaliacao(url: string): boolean {
  const partes = partesDaGraph(url);
  return !!partes && partes[1] === PHONE_ID_DA_AVALIACAO;
}

/** As opções que o cliente veria numa mensagem interativa: os títulos dos botões ou as linhas da lista (com a descrição). */
function opcoesDaInterativa(i: any): string[] {
  if (i?.type === 'button') return (Array.isArray(i?.action?.buttons) ? i.action.buttons : []).map((b: any) => String(b?.reply?.title ?? ''));
  const linhas = (Array.isArray(i?.action?.sections) ? i.action.sections : []).flatMap((s: any) => (Array.isArray(s?.rows) ? s.rows : []));
  return linhas.map((r: any) => (r?.description ? `${String(r?.title ?? '')} (${String(r.description)})` : String(r?.title ?? '')));
}

/**
 * O que o corpo de uma mensagem da Cloud API levava, legível — o mesmo `SaidaDaAvaliacao` da Evolution. Pelos tipos da doc da Meta
 * ("Messages"): texto, interativa (botões, lista, botão de link `cta_url`, formulário `flow`), áudio, imagem, localização, reação,
 * modelo e documento. O "lida + digitando" (`status: read`) vira presença (não entra na conversa).
 */
export function saidaDaGraph(url: string, corpo: unknown): SaidaDaAvaliacao {
  const em = new Date().toISOString();
  const partes = partesDaGraph(url) ?? [];
  if (partes[partes.length - 1] === 'media') return { tipo: 'outro', numero: null, texto: null, em };
  let j: any = {};
  try {
    j = typeof corpo === 'string' ? JSON.parse(corpo) : {};
  } catch {
    j = {};
  }
  const numero = typeof j?.to === 'string' ? j.to : null;
  if (j?.status === 'read') return { tipo: 'presenca', numero, texto: null, em };
  if (j?.type === 'text') return { tipo: 'texto', numero, texto: String(j?.text?.body ?? ''), em };
  if (j?.type === 'interactive') {
    const i = j?.interactive ?? {};
    const corpoDela = String(i?.body?.text ?? '');
    if (i?.type === 'button' || i?.type === 'list') return { tipo: 'opcoes', numero, texto: corpoDela, opcoes: opcoesDaInterativa(i), em };
    if (i?.type === 'cta_url') {
      const p = i?.action?.parameters ?? {};
      const foto = i?.header?.type === 'image' ? '[foto] ' : '';
      return { tipo: 'link', numero, texto: `${foto}${corpoDela}\n[${String(p?.display_text ?? '')}] ${String(p?.url ?? '')}`.trim(), em };
    }
    if (i?.type === 'flow') return { tipo: 'formulario', numero, texto: `${corpoDela}\n[${String(i?.action?.parameters?.flow_cta ?? '')}]`.trim(), em };
    // O botão "Enviar localização" (`location_request_message`) caía no "outro" e a fala sumia da conversa avaliada: a juíza via "(não
    // respondeu)" (D6 da rodada da .f102, ERR-2089). O interativo que ainda não se conhece também entra, com o texto dele.
    if (i?.type === 'location_request_message') return { tipo: 'localizacao', numero, texto: `${corpoDela}\n[Enviar localização]`.trim(), em };
    return corpoDela ? { tipo: 'texto', numero, texto: corpoDela, em } : { tipo: 'outro', numero, texto: null, em };
  }
  if (j?.type === 'audio') return { tipo: 'audio', numero, texto: '[o atendente mandaria um áudio]', em };
  if (j?.type === 'image') return { tipo: 'imagem', numero, texto: String(j?.image?.caption ?? '') || '[imagem]', em };
  if (j?.type === 'location') return { tipo: 'localizacao', numero, texto: String(j?.location?.name ?? j?.location?.address ?? '[localização]'), em };
  if (j?.type === 'reaction') return { tipo: 'reacao', numero, texto: String(j?.reaction?.emoji ?? ''), em };
  if (j?.type === 'template') return { tipo: 'modelo', numero, texto: `[modelo ${String(j?.template?.name ?? '')}]`, em };
  if (j?.type === 'document') return { tipo: 'documento', numero, texto: String(j?.document?.caption ?? '') || String(j?.document?.filename ?? '[documento]'), em };
  return { tipo: 'outro', numero, texto: null, em };
}

/**
 * O "envio" à Graph durante a avaliação (ou para o número dela): guarda no coletor da vez (fora dela, descarta) e devolve a mesma
 * forma da Meta — a mensagem aceita com um `wamid` (`messages[0].id`), a mídia subida com um `id`, a leitura/"digitando" com
 * `success`. Quem chamou segue como se tivesse saído. Nunca chega à rede.
 */
export function responderPelaGraphDaAvaliacao(url: string, init?: { method?: string; body?: unknown }): Response {
  const saidas = coletor.getStore();
  const corpo = typeof init?.body === 'string' ? init.body : null;
  const s = saidaDaGraph(url, corpo);
  if (saidas && s.tipo !== 'presenca' && s.tipo !== 'outro') saidas.push(s);
  enviosDaAvaliacao += 1;
  const partes = partesDaGraph(url) ?? [];
  const ultimo = partes[partes.length - 1];
  const metodo = String(init?.method ?? 'GET').toUpperCase();
  const json =
    metodo !== 'POST'
      ? {}
      : ultimo === 'media'
        ? { id: `avaliacao-midia-${enviosDaAvaliacao}` }
        : s.tipo === 'presenca'
          ? { success: true }
          : ultimo === 'messages'
            ? {
                messaging_product: 'whatsapp',
                contacts: [{ input: s.numero ?? '', wa_id: s.numero ?? '' }],
                messages: [{ id: `wamid.avaliacao-${enviosDaAvaliacao}`, message_status: 'accepted' }],
              }
            : { success: true };
  return new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
