import { BadRequestException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { foraDaEmpresa } from '../../db/pool-com-empresa';
import { cardapioConfig, pedidoExterno } from '../../db/schema';
import { gerarCardapioPdf } from './cardapio-pdf';
import { ASTERISCO, nomeNoCardapio } from '../../common/avisos-do-prato';
import { lerAlergenosDoCardapio } from '../cardapio/alergenos-do-cardapio';
import { fetchExterno } from '../../common/fetch-externo';
import {
  CABECALHO_ASSINATURA_EVOLUTION,
  assinaturaDaInstancia,
  segredoDoRoboOk,
} from '../../common/segredo-robo';
import { lembrarEnvio } from './evolution-envios';
import { FOTO_SEM_CONFIRMACAO, WHATSAPP_NAO_ACEITOU_A_FOTO, type FotoConferida } from './foto-para-mandar';
import { anotarNaMemoria, chaveDaMemoria } from './robo-do-outro-lado';
import { numeroParaOCliente, pediuPorDoCanal, pedidosParaORobo } from './pedidos-do-robo';
import { situacaoDoAgendadoParaOAtendente } from '../../common/pedido-agendado';
import { acompanharPedido, basePublicaDoApp, situacaoComAVolta, type Acompanhar } from './acompanhar-pedido';
import { pedidosQueVoltaram } from '../entregador-de-fora/corrida-do-pedido.leitura';
import { modoEntrega } from '../entregador/modo-entrega';
import { pedidosForaDaVez } from '../delivery/vez-do-cliente';
import { aceitesJaAvisados } from '../delivery/pedido-envio';
import { ehChaveDeTeste, ehChaveDoChat, ehChaveDoComentario, ehChaveDoDirect, ehChaveDoMessenger, lerConversa } from '../../common/conversa-do-robo';
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import { colunasDaTabela, numeroProcurado, procurarPeloNumero } from '../../common/pedido-pelo-numero';
import {
  JANELA_DE_OUTRO_TELEFONE_HORAS,
  comoResponderPeloNumero,
  nomeConfere,
  numeroDoClienteDito,
  pedidoDeOutroTelefone,
  referenciaDoPedido,
} from './pedido-pelo-numero-do-cliente';
import {
  algumDetalheConfere,
  comoResponderPelosDetalhes,
  comoSeguirSemAchar,
  detalhesConferem,
  escolherPelosDetalhes,
  folgaDoValor,
  lerPistas,
  type PistasDoCliente,
  type ProcuraDoCliente,
} from './pedido-pelos-detalhes';
import { comNomeDoEntregadorParaOCliente, entregadorParaOAcompanhar } from '../../common/entregador-para-o-cliente';
import { avisoDeChegadaDosPedidos } from '../../common/aviso-de-chegada';
import { prontoAvisadoPeloRegem } from '../cuidados-anotaai/pronto-do-anotaai';
import { prazoParaOAcompanhar } from '../../common/prazo-do-pedido';
import { mudancasDosPedidos } from '../pedido-alterado/mudancas-do-cliente';
import { type PixDoPedido, pixDosPedidos } from '../cardapio/pix-do-pedido';
import { caminhoDaAvaliacao, responderPelaAvaliacao } from '../../common/avaliacao-do-atendente';

/**
 * O telefone das consultas do robô (16/11/2026 — o documento do dono, "separação de acesso: vincular ferramentas ao
 * cliente e à loja no servidor"): o da FICHA da conversa, quando ela vem (assinada pelo Regem para esta loja a cada
 * mensagem) — nunca o parâmetro, que a IA poderia preencher com o número de outra pessoa; sem a ficha (o fluxo que ainda
 * não a manda nesta ferramenta), o parâmetro, como antes.
 */
export function telefoneDaConsulta(tenantId: string, ficha: unknown, telefone: unknown): string {
  const c = lerConversa(ficha);
  return c && c.tenantId === tenantId ? c.telefone : String(telefone ?? '');
}
import { pedidoDaConversaDoChat } from '../ponte-chat/atendente-no-chat';
import { textoDoPedidoNoChat } from '../ponte-chat/robo-do-chat';
import {
  estadoDaPausa,
  minutosDaPausa,
  pausaDaConversa,
  pausarConversa,
  pausasDaLojaOuVazio,
  retomarConversa,
} from './robo-pausa';
import {
  BUSCA_LIMITE,
  MAX_MIDIA_NA_TELA,
  casaComABusca,
  entenderBusca,
  lerDataUrl,
  respostaDaMidia,
  midiaNaoAbre,
  passaDoTeto,
  sqlCadastroPeloNome,
  sqlChavesDaLista,
  tetoDoBase64,
  tipoParaATela,
  type MidiaParaATela,
} from './conversa-na-tela';
import { lerCorpoAte } from '../../common/ssrf-guard';
import { secoesDoPdf } from './secoes-do-pdf';
import { motivoDoCancelamentoParaOCliente } from '../cardapio/motivo-do-cancelamento';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Onboarding do WhatsApp da loja via Evolution API (v2):
//   POST /instance/create · GET /instance/connect/{name} (QR) ·
//   GET /instance/connectionState/{name} · POST /webhook/set/{name}
// Config global (secrets no servidor):
//   EVOLUTION_API_URL, EVOLUTION_API_KEY, N8N_BOT_WEBHOOK_URL
const EVENTS = ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'];

/**
 * O id da mensagem que a Evolution acabou de mandar (`key.id` da resposta do `/message/send*`) — o MESMO id que o
 * `findMessages` devolve depois na caixa de conversas (a marca da fala do robô, mig 385). Lê o corpo da resposta (o `req`
 * leu uma cópia); sem corpo ou sem o id: nulo. Nunca rejeita (o envio já saiu).
 */
/**
 * O corpo da REAÇÃO na Evolution 2.3.7 (`SendReactionDto`: `key` da mensagem — `remoteJid`, `fromMe`, `id` — e
 * `reaction`). A mensagem é a do CLIENTE: `fromMe: false`.
 */
export function corpoDaReacaoEvolution(remoteJid: string, id: string, emoji: string) {
  return { key: { remoteJid, fromMe: false, id }, reaction: emoji };
}

async function idDaMensagemEnviada(res: Response): Promise<string | null> {
  try {
    const j: any = await res.json();
    const id = j?.key?.id;
    return typeof id === 'string' && id.trim() ? id.trim() : null;
  } catch {
    return null;
  }
}

/** A loja do robô, no que a situação de um pedido lê dela. */
type LojaDoRobo = { tenantId: string; tempoEntregaMin?: number | null; tempoRetiradaMin?: number | null };

@Injectable()
export class WhatsappService {
  private readonly logger = new Logger('Whatsapp');
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private cfg() {
    const url = (process.env.EVOLUTION_API_URL ?? '').replace(/\/+$/, '');
    const key = process.env.EVOLUTION_API_KEY ?? '';
    if (!url || !key)
      throw new BadRequestException('Evolution não configurado no servidor (EVOLUTION_API_URL/KEY).');
    return { url, key };
  }

  private async req(path: string, init: RequestInit = {}) {
    // A AVALIAÇÃO DO ATENDENTE (Q1, `common/avaliacao-do-atendente.ts`): a instância da empresa de avaliação não existe na
    // Evolution — nada sai para a rede; a mensagem fica na conversa da rodada (ou é descartada, fora dela).
    if (caminhoDaAvaliacao(path)) return responderPelaAvaliacao(path, init.body);
    const { url, key } = this.cfg();
    const res = await fetchExterno(`${url}${path}`, {
      ...init,
      headers: { apikey: key, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });
    // Tudo o que o Regem manda sai daqui: guarda o id para o `fromMe` do webhook não parecer o atendente
    // respondendo pelo celular (evolution-envios.ts). Lê uma cópia — quem chamou ainda lê a resposta.
    if (res?.ok && path.startsWith('/message/send')) {
      await res
        .clone()
        .json()
        .then((j: any) => {
          lembrarEnvio(j?.key?.id);
          // A resposta do Regem entra na conversa recente (o detector do robô do outro lado mede a rapidez por ela).
          const instancia = decodeURIComponent(path.split('/')[3] ?? '');
          const numero = String(j?.key?.remoteJid ?? '').split('@')[0];
          anotarNaMemoria(chaveDaMemoria(instancia, numero), { direcao: 'saida', texto: null, tipo: 'text', em: new Date() });
        })
        .catch(() => {});
    }
    return res;
  }

  /**
   * "Digitando…" no celular do cliente enquanto o robô pensa. Evolution 2.3.x: `POST /chat/sendPresence/{instância}`
   * `{ number, presence: 'composing', delay }` — ela SEGURA a resposta até o fim do `delay` e depois manda "pausado"; a
   * mensagem do robô que chegar antes já tira o "digitando". Dispara e segue: nunca lança e não segura a entrada.
   */
  mostrarDigitando(instancia: string, numero: string, ms = 10_000): void {
    this.mostrarPresenca(instancia, numero, 'composing', ms);
  }

  /**
   * "Gravando…" enquanto a VOZ da resposta é gerada (Q7, 30/11/2026 — o dono: "o ícone quando estamos gravando… faz o
   * cliente aguardar"). Só na Evolution: o `recording` é um valor da presença do Baileys (`WAPresence`); a API oficial só tem
   * o "digitando" (doc da Meta, "Typing indicators": `type` só `text`). Dispara e segue, como o "digitando".
   */
  mostrarGravando(instancia: string, numero: string, ms = 10_000): void {
    this.mostrarPresenca(instancia, numero, 'recording', ms);
  }

  private mostrarPresenca(instancia: string, numero: string, presence: 'composing' | 'recording', ms: number): void {
    if (!instancia || !numero) return;
    void this.req(`/chat/sendPresence/${encodeURIComponent(instancia)}`, {
      method: 'POST',
      body: JSON.stringify({ number: numero, presence, delay: ms }),
      signal: AbortSignal.timeout(ms + 5_000),
    }).catch(() => undefined);
  }

  /**
   * Para onde a instância manda as mensagens dos clientes. Com `EVOLUTION_PELO_REGEM=true` (o dono liga quando o fluxo
   * novo do n8n estiver importado): para o Regem, que aplica as travas e repassa ao robô — com a assinatura da instância
   * no cabeçalho. Sem a chave: direto ao n8n, como sempre.
   */
  private webhookDaInstancia(instancia: string): { url: string; headers?: Record<string, string> } | null {
    if (String(process.env.EVOLUTION_PELO_REGEM ?? '').toLowerCase() === 'true') {
      const base = (process.env.PUBLIC_API_BASE || 'https://api.dmsregem.com/api/v1').replace(/\/+$/, '');
      const assinatura = assinaturaDaInstancia(instancia);
      if (!assinatura) {
        this.logger.warn('EVOLUTION_PELO_REGEM ligado sem BOT_RESOLVER_SECRET — webhook da instância não configurado.');
        return null;
      }
      return { url: `${base}/publico/whatsapp/evolution/webhook`, headers: { [CABECALHO_ASSINATURA_EVOLUTION]: assinatura } };
    }
    const n8n = process.env.N8N_BOT_WEBHOOK_URL ?? '';
    return n8n ? { url: n8n } : null;
  }

  // Nome da instância = slug da loja + sufixo do token (único e estável).
  private async instanciaDe(tenantId: string): Promise<{ cfg: any; instancia: string }> {
    const [cfg] = await this.db
      .select()
      .from(cardapioConfig)
      .where(and(eq(cardapioConfig.tenantId, tenantId)));
    if (!cfg) throw new NotFoundException('Cardápio não configurado.');
    let instancia = cfg.evolutionInstancia;
    if (!instancia) {
      const slug = (cfg.nomePublico ?? 'loja')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '')
        .slice(0, 24) || 'loja';
      instancia = `${slug}-${(cfg.token ?? '').slice(0, 6)}`;
    }
    return { cfg, instancia };
  }

  // Isolamento multi-tenant: uma instância do Evolution pertence a UMA loja só.
  // Sem isto, uma loja poderia "vincular" a instância de outra e ler as conversas
  // dela. Vale tanto no vincular manual quanto na criação automática.
  private async garantirInstanciaLivre(tenantId: string, instancia: string) {
    const donos = await foraDaEmpresa(this.db, this.db, (db) =>
      db
        .select({ tenantId: cardapioConfig.tenantId })
        .from(cardapioConfig)
        .where(or(eq(cardapioConfig.evolutionInstancia, instancia), eq(cardapioConfig.marketingInstancia, instancia))),
    );
    if (donos.some((d) => d.tenantId !== tenantId))
      throw new BadRequestException('Esta conexão de WhatsApp já pertence a outra loja.');
  }

  // Busca o QR do Evolution com RETRY. O Evolution (Baileys) NÃO devolve o base64 no
  // 1º /instance/connect logo após criar a instância — o QR é gerado de forma
  // ASSÍNCRONA (chega segundos depois). Sem retry, o 1º connect vinha vazio e o front
  // mostrava "não foi possível gerar o QR". Tentamos algumas vezes com intervalo até o
  // QR aparecer; se a instância já estiver 'open' (pareada), não há QR e não é erro.
  private async pegarQr(instancia: string, tentativas = 6, intervaloMs = 1500) {
    for (let i = 0; i < tentativas; i++) {
      const res = await this.req(`/instance/connect/${instancia}`, { method: 'GET' }).catch(() => null);
      const j: any = res ? await res.json().catch(() => ({})) : {};
      const base64: string | undefined = j?.base64 ?? j?.qrcode?.base64;
      if (base64) {
        const qr = base64.startsWith('data:') ? base64 : `data:image/png;base64,${base64}`;
        return { qr, pairingCode: j?.pairingCode ?? j?.code ?? null, jaConectado: false };
      }
      if (j?.instance?.state === 'open' || j?.state === 'open') {
        return { qr: null, pairingCode: null, jaConectado: true };
      }
      if (i < tentativas - 1) await new Promise((r) => setTimeout(r, intervaloMs));
    }
    return { qr: null, pairingCode: null, jaConectado: false };
  }

  // Conecta (cria a instância se preciso, aponta o webhook pro n8n) e devolve o QR.
  async conectar(tenantId: string) {
    const { cfg, instancia } = await this.instanciaDe(tenantId);
    await this.garantirInstanciaLivre(tenantId, instancia);
    const webhook = this.webhookDaInstancia(instancia);

    // Cria a instância (idempotente: se já existe, o Evolution devolve erro que ignoramos).
    await this.req('/instance/create', {
      method: 'POST',
      body: JSON.stringify({
        instanceName: instancia,
        qrcode: true,
        integration: 'WHATSAPP-BAILEYS',
        ...(webhook
          ? { webhook: { enabled: true, ...webhook, byEvents: false, base64: false, events: EVENTS } }
          : {}),
      }),
    }).catch(() => {});

    // Garante o webhook (para instância já existente — "Reconectar" reaponta, inclusive quando a chave
    // EVOLUTION_PELO_REGEM muda).
    if (webhook) {
      await this.req(`/webhook/set/${instancia}`, {
        method: 'POST',
        body: JSON.stringify({ webhook: { enabled: true, ...webhook, byEvents: false, base64: false, events: EVENTS } }),
      }).catch(() => {});
    }

    // Persiste a instância no cardápio (chave do bot multi-tenant).
    if (cfg.evolutionInstancia !== instancia) {
      await this.db
        .update(cardapioConfig)
        .set({ evolutionInstancia: instancia, updatedAt: new Date() })
        .where(eq(cardapioConfig.id, cfg.id));
    }

    // Busca o QR para parear (com retry — o Evolution gera o QR de forma assíncrona).
    const { qr, pairingCode, jaConectado } = await this.pegarQr(instancia);
    return { instancia, qr, pairingCode, jaConectado };
  }

  /**
   * O WhatsApp da loja está conectado? É a resposta que abre ou fecha a caixa de conversas (Delivery › WhatsApp), na nuvem e
   * no servidor da loja, e ela segue o PROVEDOR que a loja usa (ERR-2102):
   *  • API oficial da Meta: conectado é ter o número vinculado — não há aparelho pareado. A conexão antiga do QR Code pode
   *    seguir gravada e não diz mais nada: em 29/12/2026 ela caiu, a tela disse "WhatsApp não conectado" e a equipe não abria
   *    as conversas, com o robô respondendo normalmente pela API oficial;
   *  • QR Code: o que a Evolution responde agora (open | connecting | close).
   */
  async status(tenantId: string) {
    const { cfg, instancia } = await this.instanciaDe(tenantId);
    if (cfg.provedor === 'cloud') {
      const vinculado = !!cfg.waCloudPhoneId;
      return { conectado: vinculado, estado: vinculado ? 'open' : 'nao_criada', instancia: null };
    }
    if (!cfg.evolutionInstancia) return { conectado: false, estado: 'nao_criada', instancia: null };
    const res = await this.req(`/instance/connectionState/${instancia}`, { method: 'GET' });
    if (!res.ok) return { conectado: false, estado: 'desconhecido', instancia };
    const j: any = await res.json().catch(() => ({}));
    const estado = j?.instance?.state ?? j?.state ?? 'desconhecido';
    return { conectado: estado === 'open', estado, instancia };
  }

  // Desconecta (logout do WhatsApp; a instância permanece p/ reparear).
  async desconectar(tenantId: string) {
    const { instancia } = await this.instanciaDe(tenantId);
    await this.req(`/instance/logout/${instancia}`, { method: 'DELETE' }).catch(() => {});
    return { ok: true };
  }

  // ===== Número de MARKETING (F5b) — 2º WhatsApp p/ campanhas (só ENVIO, sem bot) =====
  // Instância separada (sufixo -mkt) que isola o risco de ban do número principal.
  private async instanciaMkt(tenantId: string): Promise<{ cfg: any; instancia: string }> {
    const [cfg] = await this.db
      .select()
      .from(cardapioConfig)
      .where(and(eq(cardapioConfig.tenantId, tenantId)));
    if (!cfg) throw new NotFoundException('Cardápio não configurado.');
    let instancia = cfg.marketingInstancia;
    if (!instancia) {
      const slug =
        (cfg.nomePublico ?? 'loja')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[̀-ͯ]/g, '')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '')
          .slice(0, 20) || 'loja';
      instancia = `${slug}-mkt-${(cfg.token ?? '').slice(0, 6)}`;
    }
    return { cfg, instancia };
  }

  // Conecta o número de marketing e devolve o QR. Ele só ENVIA (o robô não responde por ele), mas a resposta SAIR/VOLTAR a
  // uma campanha tem de chegar: com a entrada pelo Regem (EVOLUTION_PELO_REGEM), o webhook da instância aponta para a porta
  // assinada do Regem, só com as mensagens — a entrada trata só a saída e a volta. Pelo n8n, sem webhook (o robô de lá
  // responderia pelo número de marketing). "Conectar" de novo reaponta a instância que já existia.
  async conectarMarketing(tenantId: string) {
    const { cfg, instancia } = await this.instanciaMkt(tenantId);
    const webhook = this.webhookDaInstancia(instancia);
    const peloRegem = !!webhook && 'headers' in webhook;
    const gancho = peloRegem ? { enabled: true, ...webhook, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] } : null;
    await this.req('/instance/create', {
      method: 'POST',
      body: JSON.stringify({ instanceName: instancia, qrcode: true, integration: 'WHATSAPP-BAILEYS', ...(gancho ? { webhook: gancho } : {}) }),
    }).catch(() => {});
    if (gancho) await this.req(`/webhook/set/${instancia}`, { method: 'POST', body: JSON.stringify({ webhook: gancho }) }).catch(() => {});
    if (cfg.marketingInstancia !== instancia) {
      await this.db
        .update(cardapioConfig)
        .set({ marketingInstancia: instancia, updatedAt: new Date() })
        .where(eq(cardapioConfig.id, cfg.id));
    }
    const { qr, pairingCode, jaConectado } = await this.pegarQr(instancia);
    return { instancia, qr, pairingCode, jaConectado };
  }

  async statusMarketing(tenantId: string) {
    const [cfg] = await this.db.select().from(cardapioConfig).where(and(eq(cardapioConfig.tenantId, tenantId)));
    if (!cfg?.marketingInstancia) return { conectado: false, estado: 'nao_criada', instancia: null };
    const res = await this.req(`/instance/connectionState/${cfg.marketingInstancia}`, { method: 'GET' });
    if (!res.ok) return { conectado: false, estado: 'desconhecido', instancia: cfg.marketingInstancia };
    const j: any = await res.json().catch(() => ({}));
    const estado = j?.instance?.state ?? j?.state ?? 'desconhecido';
    return { conectado: estado === 'open', estado, instancia: cfg.marketingInstancia };
  }

  async desconectarMarketing(tenantId: string) {
    const [cfg] = await this.db.select().from(cardapioConfig).where(and(eq(cardapioConfig.tenantId, tenantId)));
    if (cfg?.marketingInstancia)
      await this.req(`/instance/logout/${cfg.marketingInstancia}`, { method: 'DELETE' }).catch(() => {});
    return { ok: true };
  }

  // Envia por uma instância EXPLÍCITA, validando POSSE (a da loja ou a de marketing
  // DESTE tenant) — nunca envia por instância de outra loja. Usado pelas campanhas.
  async enviarPorInstancia(tenantId: string, instancia: string, numero: string, texto: string) {
    const [cfg] = await this.db.select().from(cardapioConfig).where(and(eq(cardapioConfig.tenantId, tenantId)));
    const permitidas = [cfg?.evolutionInstancia, cfg?.marketingInstancia].filter(Boolean);
    if (!instancia || !permitidas.includes(instancia))
      throw new BadRequestException('Instância não pertence à loja.');
    const t = String(texto ?? '').trim();
    if (!t) throw new BadRequestException('Mensagem vazia.');
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    const res = await this.req(`/message/sendText/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({ number, text: t }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao enviar (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`);
    }
    return { ok: true };
  }

  // Envia uma mensagem de campanha pelo número escolhido ('loja' | 'marketing').
  async enviarCampanha(tenantId: string, instanciaTipo: string, numero: string, texto: string) {
    const [cfg] = await this.db.select().from(cardapioConfig).where(and(eq(cardapioConfig.tenantId, tenantId)));
    const instancia = instanciaTipo === 'marketing' ? cfg?.marketingInstancia : cfg?.evolutionInstancia;
    if (!instancia)
      throw new BadRequestException(
        instanciaTipo === 'marketing' ? 'Número de marketing não conectado.' : 'WhatsApp da loja não conectado.',
      );
    return this.enviarPorInstancia(tenantId, instancia, numero, texto);
  }

  // Envia IMAGEM (por URL pública) por uma instância EXPLÍCITA da loja — usado pelas
  // campanhas com criativo. Valida POSSE igual ao enviarPorInstancia. O Evolution
  // busca a imagem pela URL; a legenda (caption) leva o texto + link da campanha.
  async enviarMidiaPorInstancia(
    tenantId: string,
    instancia: string,
    numero: string,
    mediaUrl: string,
    caption: string,
    mediatype: 'image' | 'video' = 'image',
  ) {
    const [cfg] = await this.db.select().from(cardapioConfig).where(and(eq(cardapioConfig.tenantId, tenantId)));
    const permitidas = [cfg?.evolutionInstancia, cfg?.marketingInstancia].filter(Boolean);
    if (!instancia || !permitidas.includes(instancia))
      throw new BadRequestException('Instância não pertence à loja.');
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    if (!mediaUrl) throw new BadRequestException('Imagem ausente.');
    const res = await this.req(`/message/sendMedia/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({ number, mediatype, media: mediaUrl, caption: String(caption ?? '').trim() }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao enviar mídia (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`);
    }
    return { ok: true };
  }

  // Diagnóstico da conexão com o Evolution — variáveis setadas? servidor respondeu?
  // a MINHA instância existe e em que estado? Para o gestor conferir sem abrir
  // EasyPanel/n8n. Mostra só a instância DESTA loja: a lista completa do servidor
  // revelaria os nomes das lojas dos outros clientes.
  async diagnostico(tenantId: string) {
    const url = (process.env.EVOLUTION_API_URL ?? '').replace(/\/+$/, '');
    const key = process.env.EVOLUTION_API_KEY ?? '';
    const out: any = {
      urlSet: !!url,
      keySet: !!key,
      url: url ? url.replace(/^https?:\/\//, '') : null, // sem esquema (não vaza credencial)
      evolutionOk: false,
      instancias: [] as any[],
      instanciaVinculada: null as string | null,
      // Sem destino (N8N_BOT_WEBHOOK_URL, ou EVOLUTION_PELO_REGEM com a senha do robô), a instância nasce SEM
      // webhook e o robô nunca recebe as mensagens. Só o sim/não — a URL não vai para o lojista.
      webhookConfigurado: !!this.webhookDaInstancia('diagnostico'),
      webhookAtivo: null as boolean | null,
      erro: null as string | null,
    };
    try {
      const [cfg] = await this.db.select().from(cardapioConfig).where(and(eq(cardapioConfig.tenantId, tenantId)));
      out.instanciaVinculada = cfg?.evolutionInstancia ?? null;
    } catch {
      /* segue */
    }
    if (!url || !key) {
      out.erro = 'Faltam EVOLUTION_API_URL e/ou EVOLUTION_API_KEY no servidor (regem-api → Environment).';
      return out;
    }
    try {
      const res = await this.req('/instance/fetchInstances', { method: 'GET' });
      if (!res.ok) {
        out.erro = `O Evolution respondeu ${res.status} — confira a URL e a chave (a global AUTHENTICATION_API_KEY).`;
        return out;
      }
      const j: any = await res.json().catch(() => []);
      const arr: any[] = Array.isArray(j) ? j : j?.instances ?? j?.data ?? [];
      out.evolutionOk = true;
      const { instancia: minha } = await this.instanciaDe(tenantId).catch(() => ({ instancia: '' }) as any);
      out.instancias = arr
        .map((x: any) => {
          const inst = x.instance ?? x;
          return {
            nome: inst.instanceName ?? inst.name ?? inst.instanceId ?? '?',
            estado: inst.status ?? inst.state ?? inst.connectionStatus ?? '?',
          };
        })
        .filter((i: any) => i.nome === minha || i.nome === out.instanciaVinculada);
      // O robô só recebe mensagens se a instância tiver webhook apontado para o n8n.
      if (out.instancias.length) {
        const w = await this.req(`/webhook/find/${out.instancias[0].nome}`, { method: 'GET' }).catch(() => null);
        if (w && w.ok) {
          const wj: any = await w.json().catch(() => ({}));
          out.webhookAtivo = !!(wj?.enabled ?? wj?.webhook?.enabled);
        }
      }
    } catch (e: any) {
      out.erro = `Não consegui falar com o Evolution: ${e?.message ?? e}`;
    }
    return out;
  }

  // Vincula uma instância JÁ EXISTENTE do Evolution (uma conexão antiga, criada
  // no manager do EasyPanel) sem criar uma nova — só grava o nome. Depois disso o
  // status/inbox passam a ler ESSA instância (com os chats já existentes).
  async vincular(tenantId: string, nome: string) {
    const instancia = String(nome ?? '').trim();
    if (!instancia) throw new BadRequestException('Informe o nome da instância do Evolution.');
    // O nome entra no caminho da chamada à Evolution: com "../" ele apontava para a instância de outra loja (S2-01).
    if (/[/\\?#%]|\.\./.test(instancia)) throw new BadRequestException('Nome de instância inválido.');
    await this.garantirInstanciaLivre(tenantId, instancia);
    const [cfg] = await this.db
      .select()
      .from(cardapioConfig)
      .where(and(eq(cardapioConfig.tenantId, tenantId)));
    if (!cfg) throw new NotFoundException('Cardápio não configurado.');
    await this.db
      .update(cardapioConfig)
      .set({ evolutionInstancia: instancia, updatedAt: new Date() })
      .where(eq(cardapioConfig.id, cfg.id));
    // Confere o estado da instância informada (valida o nome + a conexão).
    const res = await this.req(`/instance/connectionState/${instancia}`, { method: 'GET' }).catch(() => null);
    const j: any = res && res.ok ? await res.json().catch(() => ({})) : {};
    const estado = j?.instance?.state ?? j?.state ?? 'desconhecido';
    return { ok: true, instancia, conectado: estado === 'open', estado };
  }

  // ===== Inbox: caixa de entrada do WhatsApp sobre a mesma instância Evolution =====
  // O WhatsApp Web NÃO pode ser embutido (iframe bloqueado); então lemos/enviamos
  // mensagens pela API da Evolution e montamos a nossa própria tela de conversas.
  // OBS: os formatos de resposta variam por versão da Evolution — parse defensivo
  // + log de diagnóstico para ajustar contra a instância real.

  // Pausa/retoma o robô SÓ para um número (o humano assume a conversa). Regras em robo-pausa.ts (mig 342):
  // `minutos` = por quanto tempo (nulo = o tempo da loja; 0 = até alguém retomar). O resolver do bot consulta e
  // devolve `pausado` p/ o n8n pular a resposta automática.
  async pausarConversa(
    tenantId: string,
    numero: string,
    pausar: boolean,
    opcoes: { minutos?: number | null; por?: string | null } = {},
  ) {
    const n = this.soNumero(numero);
    if (!n) throw new BadRequestException('Número inválido.');
    if (pausar) {
      const minutos = opcoes.minutos ?? (await minutosDaPausa(this.db, tenantId));
      await pausarConversa(this.db, { tenantId, telefone: n, minutos, motivo: 'manual', por: opcoes.por ?? null });
    } else {
      await retomarConversa(this.db, { tenantId, telefone: n, por: opcoes.por ?? null });
      await this.tirarDaPausaAntiga(tenantId, n);
    }
    const estado = await estadoDaPausa(this.db, tenantId, n);
    return { ok: true, numero: n, pausado: estado.pausado, pausadoAte: estado.ate };
  }

  // A pausa ANTIGA (vetor cardapio_config.robo_pausados, sem prazo) ainda vale até alguém retomar: o Retomar
  // também a limpa. Pausa nova não grava mais aqui (a linha sincroniza com a loja e era regravada inteira).
  private async tirarDaPausaAntiga(tenantId: string, n: string) {
    const [cfg] = await this.db
      .select({ id: cardapioConfig.id, roboPausados: cardapioConfig.roboPausados })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    const atual: string[] = Array.isArray(cfg?.roboPausados) ? (cfg!.roboPausados as any) : [];
    if (!cfg || !atual.some((x) => this.soNumero(x) === n)) return;
    await this.db
      .update(cardapioConfig)
      .set({ roboPausados: atual.filter((x) => this.soNumero(x) !== n) as any, updatedAt: new Date() })
      .where(eq(cardapioConfig.id, cfg.id));
  }

  private pausadosSet(cfg: any): Set<string> {
    const arr: string[] = Array.isArray(cfg?.roboPausados) ? cfg.roboPausados : [];
    return new Set(arr.map((x) => this.soNumero(x)));
  }

  // Normaliza qualquer forma de "número" numa chave única: aceita telefone puro,
  // jid completo (`5521...@s.whatsapp.net`) e jid com sufixo de aparelho
  // (`5521...:12@s.whatsapp.net`) — sem isso o `:12` viraria dígito e não casava.
  private soNumero(v: any): string {
    return String(v ?? '')
      .split('@')[0]
      .split(':')[0]
      .replace(/\D/g, '');
  }

  // Tipo de mídia da mensagem (para o inbox mostrar miniatura). null = texto puro.
  private tipoMidia(m: any): 'imagem' | 'video' | 'audio' | 'documento' | 'figurinha' | null {
    const msg = m?.message ?? {};
    if (msg.imageMessage) return 'imagem';
    if (msg.stickerMessage) return 'figurinha';
    if (msg.videoMessage) return 'video';
    if (msg.audioMessage) return 'audio';
    if (msg.documentMessage) return 'documento';
    return null;
  }

  // Texto de uma mensagem (cobre os tipos mais comuns).
  private textoMsg(m: any): string {
    const msg = m?.message ?? {};
    return (
      msg.conversation ??
      msg.extendedTextMessage?.text ??
      msg.imageMessage?.caption ??
      msg.videoMessage?.caption ??
      msg.buttonsResponseMessage?.selectedDisplayText ??
      msg.listResponseMessage?.title ??
      m.body ??
      m.text ??
      (msg.imageMessage ? '📷 Imagem' : msg.audioMessage ? '🎤 Áudio' : msg.documentMessage ? '📄 Documento' : msg.stickerMessage ? '🏷️ Figurinha' : Object.keys(msg).length ? '[mídia]' : '')
    );
  }

  // Lista as conversas. Um MESMO contato pode ter 2 chats (o do telefone
  // `@s.whatsapp.net` com as mensagens que EU enviei, e o do `@lid` com as que o
  // cliente enviou). Juntamos os dois pelo TELEFONE real — que vem no `remoteJidAlt`
  // das mensagens do LID. Assim a conversa fica única e o número certo.
  async listarConversas(tenantId: string, busca?: string) {
    // A busca (22/12/2026): a Evolution devolve TODAS as conversas no `findChats`, então a busca filtra a lista inteira aqui —
    // pelo nome, pelo número e pelo nome do cliente no cadastro (`casaComABusca`), as `BUSCA_LIMITE` mais recentes.
    const procurar = entenderBusca(busca);
    if (String(busca ?? '').trim() && !procurar) return [];
    const lista = await this.todasAsConversas(tenantId);
    if (!procurar) return lista;
    let chaves = new Set<string>();
    if (procurar.tipo === 'nome' && lista.length) {
      // O cadastro cruzado com as conversas DESTA lista dentro da consulta, sem corte antes (V39).
      const r: any = await this.db.execute(sqlCadastroPeloNome(tenantId, procurar.nome, sqlChavesDaLista(lista.map((c: any) => c?.telefone))));
      chaves = new Set(((r?.rows ?? r) as any[]).map((x) => String(x?.chave ?? '')).filter(Boolean));
    }
    return lista.filter((c) => casaComABusca(c, procurar, chaves)).slice(0, BUSCA_LIMITE);
  }

  private async todasAsConversas(tenantId: string) {
    const { cfg, instancia } = await this.instanciaDe(tenantId);
    const pausados = this.pausadosSet(cfg); // pausa antiga (vetor), vale até alguém retomar
    const pausas = await pausasDaLojaOuVazio(this.db, tenantId, (m) => this.logger.warn(m));
    const res = await this.req(`/chat/findChats/${instancia}`, { method: 'POST', body: '{}' }).catch(() => null);
    if (!res || !res.ok) {
      this.logger.warn(`findChats ${res?.status ?? 'ERR'}`);
      return [];
    }
    const j: any = await res.json().catch(() => []);
    const arr: any[] = Array.isArray(j) ? j : j?.chats ?? j?.records ?? j?.data ?? [];

    const grupos = new Map<string, any>();
    for (const c of arr) {
      const jid = String(c.remoteJid ?? c.id ?? c.jid ?? '');
      if (!jid || jid.endsWith('@g.us') || jid.includes('broadcast') || jid.includes('status@')) continue;
      const last = c.lastMessage ?? c.last_message ?? {};
      // Telefone real: se for @lid, pega o remoteJidAlt (telefone) da última mensagem.
      let phoneJid = jid;
      if (jid.endsWith('@lid')) {
        const alt = last?.key?.remoteJidAlt;
        if (alt && String(alt).endsWith('@s.whatsapp.net')) phoneJid = String(alt);
      }
      const telefone = phoneJid.replace(/@.*/, '').replace(/\D/g, '');
      const chave = telefone || jid; // sem telefone resolvido, agrupa pelo próprio jid
      const g = grupos.get(chave) ?? {
        telefone,
        jids: new Set<string>(),
        nome: null as string | null,
        foto: null as string | null,
        naoLidas: 0,
        ultimaMensagem: null as string | null,
        timestamp: 0,
        ...pausaDaConversa(pausas, pausados, telefone),
      };
      g.jids.add(jid);
      const nomeC = c.pushName ?? c.name ?? c.contact?.pushName ?? c.verifiedName ?? null;
      if (nomeC && !g.nome) g.nome = nomeC; // prefere o chat que trouxer o nome (LID)
      if (!g.foto && c.profilePicUrl) g.foto = c.profilePicUrl;
      g.naoLidas += Number(c.unreadCount ?? c.unreadMessages ?? c.unread ?? 0) || 0;
      const ts =
        Number(last?.messageTimestamp ?? last?.timestamp ?? 0) ||
        (c.updatedAt ? Math.floor(new Date(c.updatedAt).getTime() / 1000) : 0);
      const texto = this.textoMsg(last);
      if (ts >= g.timestamp) {
        g.timestamp = ts;
        if (texto) g.ultimaMensagem = texto;
      }
      grupos.set(chave, g);
    }
    return Array.from(grupos.values())
      .map((g) => ({ ...g, jids: Array.from(g.jids) }))
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  }

  // Mensagens da conversa — busca em TODOS os jids do contato (telefone + LID) e
  // junta em ordem cronológica. `jids` vem separado por vírgula.
  async mensagens(tenantId: string, jids: string) {
    const lista = String(jids ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!lista.length) return [];
    const { instancia } = await this.instanciaDe(tenantId);
    const todas: any[] = [];
    const vistos = new Set<string>();
    for (const jid of lista) {
      const res = await this.req(`/chat/findMessages/${instancia}`, {
        method: 'POST',
        body: JSON.stringify({ where: { key: { remoteJid: jid } }, limit: 60 }),
      }).catch(() => null);
      if (!res || !res.ok) {
        this.logger.warn(`findMessages ${res?.status ?? 'ERR'}`);
        continue;
      }
      const j: any = await res.json().catch(() => []);
      const arr: any[] = Array.isArray(j) ? j : j?.messages?.records ?? j?.records ?? j?.messages ?? j?.data ?? [];
      for (const m of arr) {
        const id = m.key?.id ?? m.id ?? String(m.messageTimestamp ?? '');
        if (vistos.has(id)) continue;
        vistos.add(id);
        const texto = this.textoMsg(m);
        const midia = this.tipoMidia(m);
        if (!texto && !midia) continue;
        todas.push({
          id,
          fromMe: !!(m.key?.fromMe ?? m.fromMe),
          texto,
          // Miniatura sob demanda no inbox: `midiaKey` reconstrói o pedido de
          // base64 ao Evolution só quando o usuário decide carregar a foto.
          midia,
          midiaKey: midia
            ? { id: m.key?.id ?? id, remoteJid: m.key?.remoteJid ?? jid, fromMe: !!(m.key?.fromMe ?? m.fromMe) }
            : null,
          timestamp: Number(m.messageTimestamp ?? m.timestamp ?? 0) || 0,
        });
      }
    }
    return todas.sort((a, b) => a.timestamp - b.timestamp);
  }

  // Envia uma mensagem de texto (o humano assume a conversa do robô).
  /**
   * IMAGEM por endereço público pela instância da loja (D3 — o print de ajuda do robô): `POST /message/sendMedia/<inst>`
   * com o corpo que a loja já usa nas campanhas (`enviarMidiaPorInstancia`). Lança na recusa.
   */
  async enviarImagem(tenantId: string, numero: string, link: string, legenda = '') {
    const { instancia } = await this.instanciaDe(tenantId);
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    if (!/^https:\/\//i.test(String(link ?? ''))) throw new BadRequestException('Imagem inválida.');
    const res = await this.req(`/message/sendMedia/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({ number, mediatype: 'image', mimetype: 'image/png', media: link, caption: String(legenda ?? '').trim() }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao enviar a imagem (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`);
    }
    return { ok: true, id: await idDaMensagemEnviada(res) };
  }

  /**
   * A FOTO DA EQUIPE AO CLIENTE pela instância da loja (Fase 2 do protótipo `regem-foto-na-conversa.html`): `POST
   * /message/sendMedia/<inst>` com a foto em base64 (o mesmo corpo do documento, `enviarDocumento`). Na conexão por QR Code
   * não há a janela de 24 h. Recusa = nada saiu (400); sem resposta = pode ter saído (503, `FOTO_SEM_CONFIRMACAO` — V142).
   */
  async enviarFoto(tenantId: string, numero: string, foto: FotoConferida, legenda = '') {
    const { instancia } = await this.instanciaDe(tenantId);
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    let erro = '';
    const res = await this.req(`/message/sendMedia/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({
        number,
        mediatype: 'image',
        mimetype: foto.mime,
        media: foto.buffer.toString('base64'),
        fileName: `foto.${foto.extensao}`,
        caption: legenda,
      }),
    }).catch((e: any) => {
      erro = String(e?.message ?? e);
      return null;
    });
    if (!res) {
      this.logger.warn(`foto da equipe: sem resposta da Evolution (empresa ${tenantId.slice(0, 8)}): ${erro.slice(0, 160)}`);
      throw new ServiceUnavailableException(FOTO_SEM_CONFIRMACAO);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      this.logger.warn(`foto da equipe: a Evolution recusou (${res.status}) empresa ${tenantId.slice(0, 8)}: ${body.slice(0, 150)}`);
      throw new BadRequestException(WHATSAPP_NAO_ACEITOU_A_FOTO);
    }
    return { ok: true, id: await idDaMensagemEnviada(res) };
  }

  /**
   * LOCALIZAÇÃO pela instância da loja (D5): `POST /message/sendLocation/<inst>` com o `SendLocationDto` da Evolution
   * (`number`, `latitude`, `longitude`, `name?`, `address?` — `src/api/dto/sendMessage.dto.ts`). Lança na recusa.
   */
  async enviarLocalizacao(tenantId: string, numero: string, l: { latitude: number; longitude: number; nome?: string; endereco?: string }) {
    const { instancia } = await this.instanciaDe(tenantId);
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    if (!Number.isFinite(l?.latitude) || !Number.isFinite(l?.longitude)) throw new BadRequestException('Localização inválida.');
    const res = await this.req(`/message/sendLocation/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({
        number,
        latitude: l.latitude,
        longitude: l.longitude,
        ...(l.nome ? { name: l.nome } : {}),
        ...(l.endereco ? { address: l.endereco } : {}),
      }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao enviar a localização (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`);
    }
    return { ok: true, id: await idDaMensagemEnviada(res) };
  }

  async enviar(tenantId: string, numero: string, texto: string) {
    const t = String(texto ?? '').trim();
    if (!t) throw new BadRequestException('Mensagem vazia.');
    const { instancia } = await this.instanciaDe(tenantId);
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    const res = await this.req(`/message/sendText/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({ number, text: t }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao enviar (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`);
    }
    return { ok: true, id: await idDaMensagemEnviada(res) };
  }

  /**
   * REAÇÃO a uma mensagem do cliente (17/11/2026 — a linha `REACAO:` do robô, `formato-da-resposta.ts`):
   * `POST /message/sendReaction/<instância>` com o corpo do `SendReactionDto` da Evolution 2.3.7 (`corpoDaReacaoEvolution`).
   * `jid` = a conversa como a Evolution mandou (pode ser `@lid`); sem ele, o número em `@s.whatsapp.net`. Lança na recusa.
   */
  async enviarReacao(tenantId: string, numero: string, mensagemId: string, jid: string | null | undefined, emoji: string) {
    const id = String(mensagemId ?? '').trim();
    const e = String(emoji ?? '').trim();
    if (!id || !e) throw new BadRequestException('Reação sem a mensagem ou sem o emoji.');
    const number = this.soNumero(numero);
    const remoteJid = String(jid ?? '').trim() || (number ? `${number}@s.whatsapp.net` : '');
    if (!remoteJid) throw new BadRequestException('Número inválido.');
    const { instancia } = await this.instanciaDe(tenantId);
    const res = await this.req(`/message/sendReaction/${instancia}`, {
      method: 'POST',
      body: JSON.stringify(corpoDaReacaoEvolution(remoteJid, id, e)),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao reagir (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`);
    }
    return { ok: true, id: await idDaMensagemEnviada(res) };
  }

  /**
   * ENQUETE (QR/Evolution não tem botão confiável — os de Baileys estão quebrados na 2.3.7): o cliente toca na opção e o
   * voto volta no webhook com o NOME da opção. De 2 a 12 opções, uma escolha só. Nome da opção até 100 caracteres.
   */
  async enviarEnquete(tenantId: string, numero: string, pergunta: string, opcoes: string[]) {
    const nome = String(pergunta ?? '').trim().slice(0, 255) || 'Escolha uma opção:';
    const values = (Array.isArray(opcoes) ? opcoes : []).map((o) => String(o ?? '').trim().slice(0, 100)).filter(Boolean);
    if (values.length < 2 || values.length > 12) throw new BadRequestException('A enquete leva de 2 a 12 opções.');
    const { instancia } = await this.instanciaDe(tenantId);
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    const res = await this.req(`/message/sendPoll/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({ number, name: nome, selectableCount: 1, values }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao enviar a enquete (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`);
    }
    return { ok: true, id: await idDaMensagemEnviada(res) };
  }

  /**
   * NOTA DE VOZ: a Evolution converte o áudio (mp3, wav, ogg) para OGG/Opus e manda como nota de voz (ptt), com
   * "gravando áudio…" antes. Base64 sem o prefixo `data:`.
   */
  async enviarAudio(tenantId: string, numero: string, base64: string) {
    const audio = String(base64 ?? '').replace(/^data:[^;]+;base64,/, '');
    if (!audio) throw new BadRequestException('Áudio vazio.');
    if (Buffer.byteLength(audio, 'base64') > 5 * 1024 * 1024) throw new BadRequestException('Áudio maior que 5 MB.');
    const { instancia } = await this.instanciaDe(tenantId);
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    const res = await this.req(`/message/sendWhatsAppAudio/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({ number, audio, encoding: true, delay: 1200 }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao enviar o áudio (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`);
    }
    return { ok: true, id: await idDaMensagemEnviada(res) };
  }

  /** A loja do robô pela chave que o n8n recebeu (phoneNumberId da API oficial ou instância da Evolution). */
  async lojaDoRobo(instancia?: string, phoneNumberId?: string): Promise<{ tenantId: string } | null> {
    return this.lojaPorChaveBot(instancia, phoneNumberId);
  }

  // Baixa a mídia de UMA mensagem sob demanda (miniatura no inbox). Usa o mesmo
  // endpoint que o robô usa para áudio (getBase64FromMediaMessage). Devolve um
  // data URL pronto para <img src>. Só quando o usuário decide carregar a foto —
  // por padrão o inbox não baixa (economia de dados, igual ao WhatsApp).
  async midia(tenantId: string, id: string, jid?: string, fromMe?: boolean) {
    if (!id) throw new BadRequestException('Mídia inválida.');
    const { instancia } = await this.instanciaDe(tenantId);
    const body = JSON.stringify({
      message: { key: { id, remoteJid: jid || undefined, fromMe: !!fromMe } },
      convertToMp4: false,
    });
    const res = await this.req(`/chat/getBase64FromMediaMessage/${instancia}`, {
      method: 'POST',
      body,
    }).catch(() => null);
    if (!res || !res.ok) {
      const t = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao baixar a mídia (${res?.status ?? 'sem resposta'}): ${t.slice(0, 120)}`);
    }
    const j: any = await res.json().catch(() => ({}));
    const base64: string = j?.base64 ?? j?.media ?? '';
    if (!base64) throw new BadRequestException('Mídia sem conteúdo.');
    const mimetype: string = j?.mimetype ?? j?.mediaType ?? 'image/jpeg';
    return { dataUrl: base64.startsWith('data:') ? base64 : `data:${mimetype};base64,${base64}` };
  }

  /**
   * A mídia de uma mensagem para a TELA (a caixa de conversas e o caso do Atendimento): o mesmo pedido do `midia`, com o
   * limite da tela conferido ANTES de a resposta crescer na memória (V127) — o `Content-Length` e a leitura que para ao passar
   * do base64 de 16 MB (`lerCorpoAte` + `tetoDoBase64`): o documento do WhatsApp pode ter centenas de MB, e antes o corpo
   * inteiro era lido para só depois recusar. O tipo sai dos BYTES (`tipoParaATela`) — o que a Evolution declara não vale. O
   * robô continua no `midia` de sempre.
   */
  async midiaParaTela(tenantId: string, id: string, jid?: string, fromMe?: boolean): Promise<MidiaParaATela> {
    if (!id) throw midiaNaoAbre('Mídia inválida.');
    const { instancia } = await this.instanciaDe(tenantId);
    const body = JSON.stringify({
      message: { key: { id, remoteJid: jid || undefined, fromMe: !!fromMe } },
      convertToMp4: false,
    });
    const res = await this.req(`/chat/getBase64FromMediaMessage/${instancia}`, { method: 'POST', body }).catch(() => null);
    if (!res || !res.ok) {
      const t = res ? await res.text().catch(() => '') : '';
      // Passageira (a Evolution não entregou agora): sem o código, a tela oferece tentar de novo.
      throw new BadRequestException(`Falha ao baixar a mídia (${res?.status ?? 'sem resposta'}): ${t.slice(0, 120)}`);
    }
    let corpo: Buffer | null;
    try {
      corpo = await lerCorpoAte(res, tetoDoBase64(MAX_MIDIA_NA_TELA));
    } catch (e: any) {
      this.logger.warn(`mídia da conversa (Evolution): a leitura parou no meio: ${e?.message ?? e}`);
      throw new BadRequestException('A Evolution não entregou a mídia inteira agora.');
    }
    if (!corpo) throw midiaNaoAbre(passaDoTeto(MAX_MIDIA_NA_TELA));
    let j: any = null;
    try {
      j = JSON.parse(corpo.toString('utf8'));
    } catch {
      j = null;
    }
    const base64: string = String(j?.base64 ?? j?.media ?? '');
    if (!base64) throw midiaNaoAbre('Mídia sem conteúdo.');
    const mimetype: string = String(j?.mimetype ?? j?.mediaType ?? 'application/octet-stream');
    const { buffer, declarado } = lerDataUrl(base64.startsWith('data:') ? base64 : `data:${mimetype};base64,${base64}`, MAX_MIDIA_NA_TELA);
    return respostaDaMidia(buffer, tipoParaATela(buffer, null, declarado) ?? 'application/octet-stream');
  }

  // ===== Enviar cardápio em PDF (botão do inbox) =====
  // Cardápios ativos do tenant. Normalmente um só; com mais de uma unidade pode
  // haver vários — aí o inbox pergunta de qual antes de enviar.
  async listarCardapios(tenantId: string) {
    const r: any = await this.db.execute(sql`
      select cc.id, cc.nome_publico as "nome", u.nome as "unidadeNome"
        from cardapio_config cc
        left join unidade u on u.id = cc.unidade_id
       where cc.tenant_id = ${tenantId} and coalesce(cc.ativo, true) = true
       order by (cc.unidade_id is null) desc, u.nome
    `);
    return (r?.rows ?? r).map((x: any) => ({
      id: x.id,
      nome: x.nome || x.unidadeNome || 'Cardápio',
      unidadeNome: x.unidadeNome ?? null,
    }));
  }

  // Monta o PDF resumido (categorias × itens) e envia como documento pelo WhatsApp (Evolution). A loja da API oficial
  // usa o mesmo PDF pelo `WhatsappProvedorService.enviarCardapio` (Bloco 6).
  async enviarCardapio(tenantId: string, numero: string, cardapioId?: string) {
    const { instancia } = await this.instanciaDe(tenantId);
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    const { pdf, arquivo, legenda, itens } = await this.pdfDoCardapio(tenantId, cardapioId);
    const base64 = pdf.toString('base64');

    // Evolution v2: envia documento (base64). Alguns builds aceitam `fileName`,
    // outros `filename` — mandamos os dois para não depender da versão.
    const res = await this.req(`/message/sendMedia/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({
        number,
        mediatype: 'document',
        mimetype: 'application/pdf',
        media: base64,
        fileName: arquivo,
        filename: arquivo,
        caption: legenda,
      }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao enviar o cardápio (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`);
    }
    return { ok: true, itens };
  }

  /**
   * O PDF resumido do cardápio (categorias × itens, com foto, descrição e preço) — o mesmo para as duas vias do WhatsApp
   * (a Evolution manda em base64; a API oficial sobe à Meta). O nome do arquivo e a legenda vêm junto.
   */
  async pdfDoCardapio(tenantId: string, cardapioId?: string): Promise<{ pdf: Buffer; arquivo: string; legenda: string; itens: number }> {
    // A loja/cardápio: o escolhido (validado no tenant) ou o único ativo.
    const cfgRow: any = await this.db.execute(sql`
      select id, nome_publico as "nome", logo_ref as "logo"
        from cardapio_config
       where tenant_id = ${tenantId}
         ${cardapioId ? sql`and id = ${cardapioId}` : sql``}
       order by (unidade_id is null) desc
       limit 1
    `);
    const cfg = (cfgRow?.rows ?? cfgRow)?.[0];
    if (!cfg) throw new NotFoundException('Cardápio não encontrado.');

    // Categorias ativas + itens do cardápio digital (nome/descrição/foto/preço), com o "Também aparece em" (mig 610) e o
    // "Outros" no fim — `secoes-do-pdf.ts`. O preço é o do CARDÁPIO DIGITAL (mig 609; vazio = o do balcão), e a promoção se
    // mede contra ele (P-5) — o PDF vai ao cliente do WhatsApp, que pede pelo cardápio.
    const categorias: any[] = await secoesDoPdf(this.db, tenantId);

    if (!categorias.length)
      throw new BadRequestException('O cardápio não tem itens ativos para enviar.');

    // Cru ou mal passado (SA-9 da segurança dos alimentos): o asterisco no nome e a frase da regra no fim, como no link. Sem
    // conseguir ler as marcas, o PDF sai como antes: é um resumo que leva ao cardápio.
    const avisos = await lerAlergenosDoCardapio(this.db, tenantId).catch((e: any) => {
      this.logger.warn(`PDF do cardápio: as marcas dos pratos não foram lidas (${e?.message ?? e})`);
      return null;
    });
    const cru = (i: any) => avisos?.get(String(i.id))?.cru === true;
    const pdf = await gerarCardapioPdf(
      { nome: cfg.nome || 'Cardápio', logoUrl: cfg.logo, ...(categorias.some((c) => c.itens.some(cru)) ? { pe: `* ${ASTERISCO}` } : {}) },
      categorias.map((c) => ({ ...c, itens: c.itens.map((i: any) => ({ ...i, nome: nomeNoCardapio(i.nome, { cru: cru(i) }) })) })),
    );
    const arquivo = `cardapio-${(cfg.nome || 'loja').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}.pdf`;
    return { pdf, arquivo, legenda: `Cardápio · ${cfg.nome || ''}`.trim(), itens: categorias.reduce((n, c) => n + c.itens.length, 0) };
  }

  // Envia um documento já montado (PDF, se não disser outro tipo) por WhatsApp. Reuso genérico do sendMedia
  // (ex.: espelho de ponto para o RH — Épico #2; a planilha da conferência fiscal ao contador).
  async enviarDocumento(
    tenantId: string,
    numero: string,
    base64: string,
    fileName: string,
    caption = '',
    mimetype = 'application/pdf',
  ) {
    const { instancia } = await this.instanciaDe(tenantId);
    const number = this.soNumero(numero);
    if (!number) throw new BadRequestException('Número inválido.');
    const res = await this.req(`/message/sendMedia/${instancia}`, {
      method: 'POST',
      body: JSON.stringify({
        number,
        mediatype: 'document',
        mimetype,
        media: base64,
        fileName,
        filename: fileName,
        caption,
      }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(
        `Falha ao enviar o documento (${res?.status ?? 'sem resposta'}): ${body.slice(0, 150)}`,
      );
    }
    return { ok: true };
  }

  // ===== Resolver multi-tenant (o n8n chama por instância; protegido por secret) =====
  // Texto legível do status de um pedido (o robô repassa ao cliente).
  private textoStatusPedido(
    p: {
      status: string;
      statusPagamento: string | null;
      tipo: string | null;
      retiradaTipo?: string | null;
      agendamento?: Date | string | null;
      motivoCancelamento?: string | null;
    },
    cfg?: { tempoEntregaMin?: number | null; tempoRetiradaMin?: number | null } | null,
  ): string {
    const entrega = p.tipo === 'entrega';
    // O agendado ainda longe do preparo não está "EM PRODUÇÃO" (C11 da avaliação do atendente, 02/12/2026).
    const agendado = situacaoDoAgendadoParaOAtendente(p, cfg ?? null);
    if (agendado) return agendado;
    if (p.status === 'cancelado') {
      // pago online: a nuvem pede o estorno total ao gateway sozinha (mig 372, `cardapio/estorno-pix.service.ts`) — o mesmo
      // texto da página do pedido (`frontend/.../texto-do-estorno.ts`)
      // Por que foi cancelado (ERR-2054): a frase da lista, nunca o texto que a equipe escreveu (`motivo-do-cancelamento.ts`).
      const porque = motivoDoCancelamentoParaOCliente(p.motivoCancelamento);
      const cancelado = porque == null ? 'Seu pedido foi cancelado. O motivo quem explica é a equipe da loja.' : `Seu pedido foi cancelado${porque}.`;
      if (p.statusPagamento === 'aprovado')
        return `${cancelado} O valor pago no Pix será devolvido automaticamente para a mesma conta, pela instituição financeira — costuma cair em poucos minutos.`;
      // O Pix que venceu; o cancelado pela loja ainda esperando o Pix leva o motivo dele.
      if (p.statusPagamento === 'aguardando' && (!p.motivoCancelamento || /no prazo/i.test(p.motivoCancelamento))) return 'Seu pedido foi cancelado por falta de pagamento no prazo.';
      return cancelado;
    }
    if (p.status === 'novo')
      return p.statusPagamento === 'aguardando'
        ? 'Seu pedido está aguardando a confirmação do pagamento PIX. Assim que o pagamento cair, ele entra em preparo.'
        : 'Recebemos seu pedido! Ele entra em preparo já já.';
    if (p.status === 'confirmado') return 'Seu pedido está EM PRODUÇÃO. 👨‍🍳';
    if (p.status === 'pronto')
      return entrega ? 'Seu pedido está PRONTO e logo sai para entrega.' : 'Seu pedido está PRONTO para retirada. 🎉';
    if (p.status === 'despachado')
      return entrega ? 'Seu pedido SAIU PARA ENTREGA. 🛵' : 'Seu pedido está aguardando retirada no balcão.';
    if (p.status === 'concluido')
      return entrega ? 'Seu pedido foi ENTREGUE. Bom apetite! 😋' : 'Seu pedido foi CONCLUÍDO. Bom apetite! 😋';
    return 'Seu pedido está em andamento.';
  }

  // Robô: status de um pedido por NÚMERO (senha) + telefone. Autentica igual ao
  // resolver (instância + BOT_RESOLVER_SECRET). Devolve um texto pronto pro cliente.
  // Resolve a loja pela CHAVE DO PROVEDOR: instancia do Evolution ou Phone Number ID
  // da Meta. Loja migrada para a Cloud API nao tem instancia, e loja no Evolution nao
  // tem phone id — um dos dois basta, e o chamador manda o que tiver.
  private async lojaPorChaveBot(instancia?: string, phoneNumberId?: string) {
    // O Direct do Instagram (mig 378) não é loja de WhatsApp: as rotas de telefone do robô (pedidos, situação do pedido,
    // resolver, mídia) não acham loja para a chave `ig:` — tirando o `ig:`, sobram dígitos (V79).
    // A conversa de TESTE do atendente (`teste:`, mig 382) também não é loja de WhatsApp: nenhuma rota de telefone age por ela.
    // Nem a fala do chat do iFood e da 99 (`chat:`, F5 — mig 383): as rotas de pedido dela leem o pedido DA conversa.
    // Nem o comentário de um post do Instagram (`cm:`, F6 — mig 384), nem o Messenger do Facebook (`fb:`, mig 386).
    if (
      ehChaveDoDirect(instancia) ||
      ehChaveDeTeste(instancia) ||
      ehChaveDoChat(instancia) ||
      ehChaveDoComentario(instancia) ||
      ehChaveDoMessenger(instancia)
    )
      return null;
    const pid = String(phoneNumberId ?? '').trim();
    if (pid) {
      const [c] = await this.db
        .select({ tenantId: cardapioConfig.tenantId, tempoEntregaMin: cardapioConfig.tempoEntregaMin, tempoRetiradaMin: cardapioConfig.tempoRetiradaMin })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.waCloudPhoneId, pid));
      if (c) return c;
    }
    const inst = String(instancia ?? '').trim();
    if (inst) {
      const [c] = await this.db
        .select({ tenantId: cardapioConfig.tenantId, tempoEntregaMin: cardapioConfig.tempoEntregaMin, tempoRetiradaMin: cardapioConfig.tempoRetiradaMin })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.evolutionInstancia, inst));
      if (c) return c;
    }
    return null;
  }

  async statusPedidoBot(
    instancia: string,
    secret: string,
    telefone?: string,
    numero?: string,
    phoneNumberId?: string,
    ficha?: unknown,
  ) {
    if (!segredoDoRoboOk(secret)) throw new BadRequestException('Não autorizado.');
    // O COMENTÁRIO de um post do Instagram (`cm:`, F6 — mig 384): não tem pedido (é público e sem telefone) — nunca a busca
    // por número e telefone (os dígitos do id do comentário casariam com o pedido de um desconhecido).
    if (ehChaveDoComentario(instancia) || ehChaveDoComentario(telefone))
      return { encontrado: false, texto: 'No comentário do Instagram não dá para ver pedido: peça para a pessoa chamar no Direct.' };
    // O CHAT DO iFOOD E DA 99 (`chat:`, F5 — mig 383): a conversa É o pedido — a situação dele, nunca a busca por número e
    // telefone (os dígitos do uuid casariam com o pedido de um desconhecido).
    if (ehChaveDoChat(instancia) || ehChaveDoChat(telefone)) {
      const p = await pedidoDaConversaDoChat(this.db, [instancia, telefone]);
      if (!p) return { encontrado: false, texto: 'Esta conversa do chat não está ligada a um pedido.' };
      return {
        encontrado: true,
        numero: String(p.linha.displayId ?? p.linha.numero ?? ''),
        status: p.linha.status,
        statusPagamento: null,
        texto: textoDoPedidoNoChat(p.doRobo),
      };
    }
    const cfg = await this.lojaPorChaveBot(instancia, phoneNumberId);
    if (!cfg) throw new NotFoundException('Número/instância não vinculado a uma loja.');
    // O Direct (`ig:`) e o Messenger (`fb:`) não têm telefone: não se vê pedido por aqui (as instruções já dizem). Antes, os
    // dígitos do id não casavam com nenhum telefone e a busca devolvia o pedido de QUALQUER cliente com aquele número.
    if (ehChaveDoDirect(telefone) || ehChaveDoMessenger(telefone))
      return { encontrado: false, texto: 'Por aqui não dá para ver pedido: a equipe da loja olha para você.' };
    const num = String(numero ?? '').replace(/\D/g, '');
    if (!num)
      return { encontrado: false, texto: 'Não identifiquei o número do pedido. Pode me informar o número do pedido?' };
    // O cliente pode informar o Nº do Regem (pedido_externo.numero, o "#284") OU o código do pedido (display_id: a senha do
    // cardápio, o código do iFood…). Na ordem do dono (22/12/2026, `common/pedido-pelo-numero.ts`): primeiro o código do
    // pedido feito no Regem (o do resumo e da página do pedido), depois o número do dia; só sem nada dele, o código de outra
    // plataforma (`codigoPrimeiro`). O texto pede o "número do pedido" — o cliente do cardápio nunca viu a "senha" da loja.
    // O pedido é o do TELEFONE DA CONVERSA (a ficha; sem ela, o parâmetro): o número de outro cliente — a senha que se
    // repete entre dias ou o número que o cliente chutou — volta como "não achei", sem dizer que o pedido existe (16/11 —
    // o documento do dono: "não revele informações de outros clientes"). O telefone vai DENTRO de cada etapa (o pedido de
    // outro cliente com o número do Regem não segura a busca do código) e na consulta, antes do `limit` (V84: antes, os 5
    // mais recentes de qualquer cliente e o telefone depois). Sem telefone nenhum (fluxo antigo), o mais recente, como antes.
    const chave = chaveTelefone(telefoneDaConsulta(cfg.tenantId, ficha, telefone));
    const doTelefone = chave
      ? or(
          sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${chave}`,
          sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone2}`)} = ${chave}`,
        )
      : undefined;
    const { linhas } = await procurarPeloNumero(
      numeroProcurado(num),
      colunasDaTabela(pedidoExterno),
      (onde) =>
        this.db
          .select({
            status: pedidoExterno.status,
            statusPagamento: pedidoExterno.statusPagamento,
            tipo: pedidoExterno.tipo,
            retiradaTipo: pedidoExterno.retiradaTipo,
            agendamento: pedidoExterno.agendamento,
            motivoCancelamento: pedidoExterno.motivoCancelamento,
          })
          .from(pedidoExterno)
          .where(and(eq(pedidoExterno.tenantId, cfg.tenantId), onde, doTelefone))
          .orderBy(desc(pedidoExterno.criadoEm))
          .limit(1),
      { codigoPrimeiro: true },
    );
    const alvo = linhas[0];
    if (!alvo)
      return { encontrado: false, texto: `Não achei o pedido Nº ${num}. Confere o número do pedido?` };
    return {
      encontrado: true,
      numero: num,
      status: alvo.status,
      statusPagamento: alvo.statusPagamento,
      texto: this.textoStatusPedido(alvo, cfg),
    };
  }

  // Público (robô): pedidos RECENTES por telefone — autenticado pelo secret do bot
  // (não exige clienteToken; o WhatsApp já prova a posse do número). Casa pela CHAVE do telefone (16/11: antes, os últimos
  // 8 dígitos com `ilike` — o mesmo número noutro DDD trazia os pedidos de outra pessoa) e, com a ficha da conversa, pelo
  // telefone DELA. Alimenta o contexto da IA ("Pedidos recentes deste cliente").
  // Sem a `procura` (os outros canais e a ficha da conversa), sempre a lista; com o número dito, o objeto do achado.
  pedidosPorTelefoneBot(instancia: string, secret: string, telefone?: string, phoneNumberId?: string, ficha?: unknown): Promise<any[]>;
  pedidosPorTelefoneBot(
    instancia: string,
    secret: string,
    telefone: string | undefined,
    phoneNumberId: string | undefined,
    ficha: unknown,
    procura: ProcuraDoCliente | undefined,
  ): Promise<any>;
  async pedidosPorTelefoneBot(
    instancia: string,
    secret: string,
    telefone?: string,
    phoneNumberId?: string,
    ficha?: unknown,
    // O número que o cliente disse e o nome do pedido (o atendente do Regem, 22/12/2026): com o número, volta o pedido achado
    // com a frase de como responder (`pedidoQueOClienteDisse`); sem ele, a lista de sempre. Desde 31/12/2026, também o telefone
    // que ele pôs no pedido, um produto e o valor total.
    procura?: ProcuraDoCliente,
  ) {
    if (!segredoDoRoboOk(secret)) throw new BadRequestException('Não autorizado.');
    // A conversa de TESTE do atendente (mig 382): o "cliente" do teste não tem pedido nenhum — como um cliente novo. Nunca
    // cai na busca pelos últimos dígitos (os dígitos do id casariam com o pedido de um desconhecido).
    if (ehChaveDeTeste(instancia) || ehChaveDeTeste(telefone)) return [];
    // O COMENTÁRIO de um post do Instagram (`cm:`, F6 — mig 384): sem telefone, sem pedido — nunca a busca por dígitos.
    if (ehChaveDoComentario(instancia) || ehChaveDoComentario(telefone)) return [];
    // O CHAT DO iFOOD E DA 99 (`chat:`, F5 — mig 383): o pedido DA conversa (a conversa é o pedido), nunca por dígitos.
    if (ehChaveDoChat(instancia) || ehChaveDoChat(telefone)) {
      const p = await pedidoDaConversaDoChat(this.db, [instancia, telefone]);
      if (!p) return [];
      const l = p.linha;
      return pedidosParaORobo([
        {
          numero: l.numero,
          displayId: l.displayId,
          status: l.status,
          statusPagamento: l.statusPagamento,
          tipo: l.tipo,
          total: l.total,
          entregadorNome: l.entregadorNome,
          criadoEm: l.criadoEm,
          statusTexto: textoDoPedidoNoChat(p.doRobo),
        },
      ]);
    }
    const cfg = await this.lojaPorChaveBot(instancia, phoneNumberId);
    if (!cfg) throw new NotFoundException('Número/instância não vinculado a uma loja.');
    // `ig:<igsid>` (o Direct do Instagram) e `fb:<psid>` (o Messenger, mig 386) não são telefone: os últimos dígitos casariam
    // com o pedido de um desconhecido.
    if (ehChaveDoDirect(telefone) || ehChaveDoMessenger(telefone)) return [];
    // A chave (DDD + número, o 9 do celular, sem o 55 — `common/telefone-chave.ts`): nenhum pedido da nuvem tem telefone sem
    // DDD (medido em 16/11: 0 de 14.012), então a igualdade não perde ninguém e não casa o vizinho de outro DDD.
    const chave = chaveTelefone(telefoneDaConsulta(cfg.tenantId, ficha, telefone));
    if (!chave || chave.length < 10) return [];
    const doTelefone = or(
      sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${chave}`,
      sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone2}`)} = ${chave}`,
    );
    const rows = await this.db
      .select(this.colunasDoPedidoParaORobo())
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, cfg.tenantId), doTelefone))
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(5);
    const lista = pedidosParaORobo(await this.pedidosParaOAtendente(cfg, rows));
    // O NÚMERO que o cliente disse (o atendente do Regem, 22/12/2026 — `pedido-pelo-numero-do-cliente.ts`): o pedido dele,
    // achado na ordem do dono, com a frase de como responder; sem número, a lista de sempre.
    // Só o NOME, sem pedido nenhum neste telefone (C26 da rodada da .f108, ERR-2144): a lista vazia não dizia que nada tinha sido
    // procurado, e o atendente contava "procurei pelo nome e não apareceu". Vai a frase do que falta perguntar; a resposta é a mesma
    // haja ou não um pedido com esse nome.
    const soONome = !lista.length && !!String(procura?.nome ?? '').trim();
    if (procura && (soONome || [procura.numero, procura.telefoneDoPedido, procura.produto, procura.valorTotal].some((v) => String(v ?? '').trim())))
      return this.pedidoQueOClienteDisse(cfg, doTelefone, chave, procura, lista, rows.map((r) => r.id));
    return lista;
  }

  /** As colunas do pedido que a lista do robô lê (o que não vai à IA sai em `pedidosParaOAtendente`). */
  private colunasDoPedidoParaORobo() {
    return {
      numero: pedidoExterno.numero,
      displayId: pedidoExterno.displayId,
      status: pedidoExterno.status,
      statusPagamento: pedidoExterno.statusPagamento,
      // Por que foi cancelado: só a frase da lista vai ao robô, no `statusTexto` (ERR-2054). O texto da equipe não sai daqui.
      motivoCancelamento: pedidoExterno.motivoCancelamento,
      tipo: pedidoExterno.tipo,
      total: pedidoExterno.total,
      entregadorId: pedidoExterno.entregadorId,
      entregadorNome: pedidoExterno.entregadorNome,
      criadoEm: pedidoExterno.criadoEm,
      // O acompanhamento (26/11 — "cadê meu pedido?" com a previsão real): as horas, quem entrega, a vez do cliente, o link.
      id: pedidoExterno.id,
      canal: pedidoExterno.canal,
      raw: pedidoExterno.raw,
      confirmadoEm: pedidoExterno.confirmadoEm,
      prontoEm: pedidoExterno.prontoEm,
      despachadoEm: pedidoExterno.despachadoEm,
      agendamento: pedidoExterno.agendamento,
      retiradaTipo: pedidoExterno.retiradaTipo,
      rastreioToken: pedidoExterno.rastreioToken,
      // Se o pedido tem código de entrega (ERR-2111): só isso vai ao robô, em `acompanhar`; o número não.
      codigoEntrega: pedidoExterno.codigoEntrega,
      // O aviso "chegando" (F6, 03/12): a loja do pedido e o endereço (prédio → o aviso da portaria). Não vão ao robô.
      unidadeId: pedidoExterno.unidadeId,
      endereco: pedidoExterno.endereco,
      enderecoReferencia: pedidoExterno.enderecoReferencia,
      // O nome do pedido: só confere o pedido de OUTRO telefone pelo nome (`pedidoQueOClienteDisse`). Não vai ao robô.
      clienteNome: pedidoExterno.clienteNome,
    };
  }

  /** Os pedidos como o atendente os lê: a situação, o acompanhar e o entregador com a permissão dele — sem o que é só da conta. */
  private async pedidosParaOAtendente(cfg: { tenantId: string; tempoEntregaMin?: number | null; tempoRetiradaMin?: number | null }, lidos: any[]) {
    // ERR-1909: o "novo" que a loja já aceitou — o aviso do aceite passou por aqui, a situação só sobe no ciclo do sync. O cliente
    // acabou de receber "pedido aceito": o "cadê meu pedido?" não responde "recebemos, ele entra em preparo já já".
    const aceitos = await aceitesJaAvisados(this.db, cfg.tenantId, lidos.filter((r) => r.status === 'novo').map((r) => String(r.id)));
    const rows = aceitos.size ? lidos.map((r) => (aceitos.has(String(r.id)) ? { ...r, status: 'confirmado' } : r)) : lidos;
    const doCardapio = rows.filter((r) => r.canal === 'cardapio').map((r) => r.id);
    const [acompanhar, mudancas, pixDaMudanca] = await Promise.all([
      this.acompanharDosPedidos(cfg.tenantId, rows),
      // O que o cliente já mudou por aqui, com o desfecho (a noite de 27/12/2026). O pedido de outro telefone não leva
      // (`pedidoDeOutroTelefone`: só a situação).
      mudancasDosPedidos(this.db, cfg.tenantId, doCardapio),
      // O Pix que ele mesmo mandou (ERR-2133): "já paguei" sem isto vira "como você quer pagar?". Um a mais: sem a leitura, como antes.
      pixDosPedidos(this.db, cfg.tenantId, doCardapio).catch((e: any) => {
        this.logger.warn(`o Pix da mudança não foi lido para o atendente: ${e?.message ?? e}`);
        return new Map<string, PixDoPedido>();
      }),
    ]);
    // O nome do entregador da loja só com a permissão dele (a regra do rastreio — `common/entregador-para-o-cliente.ts`).
    const comNome = await comNomeDoEntregadorParaOCliente(this.db, cfg.tenantId, rows);
    return comNome.map((r: any) => {
      // O que só servia à conta não segue para o robô (o token, o pedido cru, o id, o nome do pedido, o código de entrega).
      const { id, canal: _c, raw: _r, rastreioToken: _t, confirmadoEm: _a, prontoEm: _p, despachadoEm: _d, agendamento: _g, retiradaTipo: _rt, unidadeId: _u, endereco: _e, enderecoReferencia: _er, clienteNome: _n, motivoCancelamento: _m, codigoEntrega: _ce, ...resto } = r;
      const a = acompanhar.get(String(id));
      // O número que o cliente recebeu e de onde ele pediu (ERR-1893): a senha do dia (`numero`) é da loja.
      // O endereço que está NO PEDIDO (25/12/2026): o resumo o mostrou e, minutos depois, o atendente disse que não conseguia vê-lo.
      // Só no pedido deste telefone — o de outro sai por `pedidoDeOutroTelefone`, que leva só a situação.
      const enderecoNoPedido = r.tipo === 'entrega' ? [r.endereco, r.enderecoReferencia].map((v) => String(v ?? '').trim()).filter(Boolean).join(' · ').slice(0, 240) : '';
      return {
        ...resto,
        numeroParaOCliente: numeroParaOCliente(r),
        pediuPor: pediuPorDoCanal(r.canal),
        statusTexto: situacaoComAVolta(a, this.textoStatusPedido(r, cfg)),
        ...(enderecoNoPedido ? { enderecoNoPedido } : {}),
        ...(mudancas.has(String(id)) ? { mudancasDoCliente: mudancas.get(String(id)) } : {}),
        ...(pixDaMudanca.get(String(id))?.texto ? { pixDoPedido: pixDaMudanca.get(String(id))!.texto } : {}),
        ...(a ? { acompanhar: a } : {}),
      };
    });
  }

  /**
   * O PEDIDO QUE O CLIENTE DISSE (`pedido-pelo-numero-do-cliente.ts`, 22/12/2026, e `pedido-pelos-detalhes.ts`, 31/12/2026). Pelo
   * número: primeiro nos pedidos do telefone da conversa, na ordem do dono (o código do resumo → a senha do dia → o código do
   * iFood/99/Anota AI); sem nada ali, nos das últimas 12 horas de outro telefone, só com o NOME ou um detalhe do pedido conferido.
   * Sem o número (ou com o que não achou): o pedido DESTE telefone que bate com o que ele contou — antes dos outros, senão o de outra
   * pessoa com o mesmo lanche passaria pelo dele —, o telefone que ele pôs no pedido com um detalhe, ou um produto e o valor. De outro
   * telefone, só a situação; sem nada conferido, a resposta é a mesma de "não existe" — nunca se diz que há um pedido com aqueles
   * dados (ERR-483) — e traz o que perguntar agora, ou manda chamar a equipe. `lista` = os pedidos do telefone, como sem procura.
   */
  private async pedidoQueOClienteDisse(cfg: LojaDoRobo, doTelefone: SQL | undefined, daConversa: string, procura: ProcuraDoCliente, lista: Record<string, unknown>[], idsDaLista: string[]) {
    const pistas = lerPistas(procura, daConversa);
    const numeroCru = String(procura.numero ?? '').trim();
    const base = { numeroProcurado: numeroCru.slice(0, 30), pedidosDesteTelefone: lista };
    const temOutraPista = !!pistas.telefone || pistas.produtos.length > 0 || !!pistas.valor;
    const dito = numeroCru ? numeroDoClienteDito(numeroCru) : null;
    if (numeroCru && !dito && !temOutraPista) return { ...base, achado: null, achadoPor: null, comoResponder: comoResponderPeloNumero('numero_invalido', '') };
    const peloNumero = dito ? await this.pedidoPeloNumeroDoCliente(cfg, doTelefone, dito, pistas) : null;
    if (peloNumero) return { ...base, ...peloNumero };
    const dele = await this.daListaPelosDetalhes(cfg, idsDaLista, pistas);
    if (dele >= 0) {
      const { ordem: _o, maisRecente: _m, ...p } = lista[dele];
      return { ...base, achado: p, achadoPor: 'deste_telefone', comoResponder: comoResponderPeloNumero('deste_telefone', referenciaDoPedido(p, '')) };
    }
    const pelosDetalhes = await this.pedidoPelosDetalhes(cfg, doTelefone, pistas);
    if ('achado' in pelosDetalhes) return { ...base, ...pelosDetalhes };
    return { ...base, achado: null, achadoPor: null, comoResponder: comoSeguirSemAchar(dito ? `o pedido Nº ${dito.texto}` : 'o pedido', pistas, pelosDetalhes.motivo) };
  }

  /** A posição, na lista deste telefone, do pedido mais novo que bate com tudo o que o cliente contou; -1 = nenhum. */
  private async daListaPelosDetalhes(cfg: LojaDoRobo, idsDaLista: string[], pistas: PistasDoCliente): Promise<number> {
    if (!idsDaLista.length || (!pistas.produtos.length && !pistas.valor)) return -1;
    const lidos = await this.db
      .select({ id: pedidoExterno.id, itens: pedidoExterno.itens, total: pedidoExterno.total, taxaEntrega: pedidoExterno.taxaEntrega })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, cfg.tenantId), inArray(pedidoExterno.id, idsDaLista)));
    const conferem = new Set(lidos.filter((l) => detalhesConferem(pistas, l)).map((l) => l.id));
    return idsDaLista.findIndex((id) => conferem.has(id));
  }

  /** Pelos detalhes que o cliente contou, nos pedidos das últimas 12 horas de OUTRO telefone (`escolherPelosDetalhes`). */
  private async pedidoPelosDetalhes(cfg: LojaDoRobo, doTelefone: SQL | undefined, pistas: PistasDoCliente) {
    const detalhe = pistas.produtos.length > 0 || !!pistas.valor;
    const peloTelefone = pistas.telefone && detalhe ? pistas.telefone : null;
    const valor = pistas.produtos.length ? pistas.valor : null;
    if (!peloTelefone && !valor) return { motivo: 'nenhum' as const };
    // O valor corta no banco (a conta fina é a da função): o total, ou o total sem a taxa de entrega.
    const folga = valor ? folgaDoValor(valor) : 0;
    const perto = (v: SQL) => sql`abs(round(${v} * 100) - ${valor!.centavos}) <= ${folga}`;
    const candidatos = await this.db
      .select({
        id: pedidoExterno.id,
        clienteNome: pedidoExterno.clienteNome,
        clienteTelefone: pedidoExterno.clienteTelefone,
        clienteTelefone2: pedidoExterno.clienteTelefone2,
        itens: pedidoExterno.itens,
        total: pedidoExterno.total,
        taxaEntrega: pedidoExterno.taxaEntrega,
        status: pedidoExterno.status,
        criadoEm: pedidoExterno.criadoEm,
      })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, cfg.tenantId),
          sql`${pedidoExterno.criadoEm} > now() - make_interval(hours => ${JANELA_DE_OUTRO_TELEFONE_HORAS})`,
          // O do totem fica fora: o cliente está na loja, com a senha na mão. O deste telefone já está na lista.
          sql`${pedidoExterno.canal} not in ('totem', 'gogem')`,
          sql`not coalesce(${doTelefone}, false)`,
          or(
            peloTelefone
              ? sql`(${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${peloTelefone} or ${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone2}`)} = ${peloTelefone})`
              : undefined,
            valor ? sql`(${perto(sql`${pedidoExterno.total}`)} or ${perto(sql`(${pedidoExterno.total} - ${pedidoExterno.taxaEntrega})`)})` : undefined,
          ),
        ),
      )
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(300);
    const r = escolherPelosDetalhes(candidatos, pistas);
    if (!('pedido' in r)) return r;
    const linhas = await this.db
      .select(this.colunasDoPedidoParaORobo())
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, cfg.tenantId), eq(pedidoExterno.id, r.pedido.id)));
    const [p] = pedidosParaORobo(await this.pedidosParaOAtendente(cfg, linhas));
    if (!p) return { motivo: 'nenhum' as const };
    return {
      achado: { ...pedidoDeOutroTelefone(p), deOutroTelefone: true },
      achadoPor: 'pelos_detalhes',
      comoResponder: comoResponderPelosDetalhes(referenciaDoPedido(p, ''), String(p.criadoEmTexto ?? '')),
    };
  }

  /** Pelo número dito: `null` = não achou (ou achou o de outra pessoa, e nada do que o cliente disse confere). */
  private async pedidoPeloNumeroDoCliente(cfg: LojaDoRobo, doTelefone: SQL | undefined, dito: NonNullable<ReturnType<typeof numeroDoClienteDito>>, pistas: PistasDoCliente) {
    const colunas = colunasDaTabela(pedidoExterno);
    const deste = await procurarPeloNumero(
      dito.procurado,
      colunas,
      (onde) =>
        this.db
          .select(this.colunasDoPedidoParaORobo())
          .from(pedidoExterno)
          .where(and(eq(pedidoExterno.tenantId, cfg.tenantId), onde, doTelefone))
          .orderBy(desc(pedidoExterno.criadoEm))
          .limit(1),
      { codigoPrimeiro: true },
    );
    if (deste.linhas.length) {
      // Sem a posição da lista (`ordem`, `maisRecente`): o achado é o pedido do número, não o mais novo do telefone.
      const [{ ordem: _o, maisRecente: _m, ...p }] = pedidosParaORobo(await this.pedidosParaOAtendente(cfg, deste.linhas));
      return { achado: p, achadoPor: 'deste_telefone', comoResponder: comoResponderPeloNumero('deste_telefone', referenciaDoPedido(p, dito.texto)) };
    }
    // O CÓDIGO DE ENTREGA de um pedido em andamento deste telefone (ERR-2088): "o código 4158 é pro entregador?" — o resumo o mostra.
    const doCodigo = await this.db
      .select(this.colunasDoPedidoParaORobo())
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, cfg.tenantId),
          eq(pedidoExterno.codigoEntrega, dito.texto),
          sql`${pedidoExterno.status} not in ('entregue', 'concluido', 'cancelado')`,
          doTelefone,
        ),
      )
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(1);
    if (doCodigo.length) {
      const [{ ordem: _o, maisRecente: _m, ...p }] = pedidosParaORobo(await this.pedidosParaOAtendente(cfg, doCodigo));
      return { achado: p, achadoPor: 'codigo_de_entrega', comoResponder: comoResponderPeloNumero('codigo_de_entrega', referenciaDoPedido(p, dito.texto), dito.texto) };
    }
    // OUTRO telefone: confere o nome (o que o cliente disse, ou o do perfil) ou um detalhe do pedido (um produto, o valor); sem
    // nada disso, nem procura (a resposta é a mesma). A conferência entra em cada etapa — o pedido de outra pessoa com o mesmo
    // código não segura a busca da senha.
    const nomes = [pistas.nome, pistas.nomeDoPerfil].filter(Boolean);
    if (nomes.length || pistas.produtos.length || pistas.valor) {
      const outro = await procurarPeloNumero(
        dito.procurado,
        colunas,
        async (onde) => {
          const linhas = await this.db
            .select({ ...this.colunasDoPedidoParaORobo(), itens: pedidoExterno.itens, taxaEntrega: pedidoExterno.taxaEntrega })
            .from(pedidoExterno)
            .where(
              and(
                eq(pedidoExterno.tenantId, cfg.tenantId),
                onde,
                sql`${pedidoExterno.criadoEm} > now() - make_interval(hours => ${JANELA_DE_OUTRO_TELEFONE_HORAS})`,
              ),
            )
            .orderBy(desc(pedidoExterno.criadoEm))
            .limit(10);
          return linhas.filter((l) => nomes.some((n) => nomeConfere(n, l.clienteNome)) || algumDetalheConfere(pistas, l)).map(({ itens: _i, taxaEntrega: _t, ...l }) => l);
        },
        { codigoPrimeiro: true },
      );
      if (outro.linhas.length) {
        const [p] = pedidosParaORobo(await this.pedidosParaOAtendente(cfg, outro.linhas.slice(0, 1)));
        return {
          achado: { ...pedidoDeOutroTelefone(p), deOutroTelefone: true },
          achadoPor: 'outro_telefone',
          comoResponder: comoResponderPeloNumero('outro_telefone', referenciaDoPedido(p, dito.texto)),
        };
      }
    }
    return null;
  }

  /**
   * A PREVISÃO DE CHEGADA de um pedido ("20h35"): a conta mora no Delivery (a mesma do rastreio e do aviso "saiu"), que já
   * depende deste serviço — o contrário seria circular. Ele entrega a função aqui quando sobe (`onModuleInit`). Sem ela
   * (testes, servidor da loja), sem previsão: o robô não inventa.
   */
  private previsaoDoPedido?: (tenantId: string, pedidoId: string) => Promise<string | null>;
  definirPrevisaoDoPedido(fn: (tenantId: string, pedidoId: string) => Promise<string | null>): void {
    this.previsaoDoPedido = fn;
  }

  /**
   * O `acompanhar` de cada pedido em andamento (`acompanhar-pedido.ts`): uma consulta para a vez do cliente de todos os que
   * saíram e a previsão só da entrega da loja que já saiu e é a vez dele (no máximo os 5 pedidos da lista). Nunca derruba a lista.
   */
  private async acompanharDosPedidos(tenantId: string, rows: any[]): Promise<Map<string, Acompanhar>> {
    const saida = new Map<string, Acompanhar>();
    const vivos = rows.filter((r) => !['entregue', 'concluido', 'cancelado'].includes(String(r.status)));
    if (!vivos.length) return saida;
    // A VEZ DO CLIENTE (07/12/2026, `delivery/vez-do-cliente.ts`): os que estão na rua com outra entrega do entregador antes. Sem
    // conseguir ler, nada do entregador vai ao atendente (nem a previsão, nem o contato) e ele também não promete o aviso da vez
    // (V37): diz só que saiu.
    const naRua = vivos.filter((r) => r.status === 'despachado').map((r) => String(r.id));
    let foraDaVez = new Set<string>();
    let vezNaoLida = false;
    if (naRua.length) {
      try {
        foraDaVez = await pedidosForaDaVez(this.db, tenantId, naRua);
      } catch (e: any) {
        vezNaoLida = true;
        this.logger.warn(`a vez do cliente não foi lida (o acompanhamento segue sem o entregador): ${e?.message ?? e}`);
      }
    }
    const base = basePublicaDoApp();
    // O entregador da loja que levou (Q6, 30/11): o contato só com a permissão dele e se ele já foi avisado pelo app.
    const doEntregador = await entregadorParaOAcompanhar(this.db, tenantId, vivos);
    // O prazo da loja e o atraso (Q3 / C3, 30/11): a mesma conta do aviso automático de atraso (mig 347). Nunca rejeita.
    const prazos = await prazoParaOAcompanhar(this.db, tenantId, vivos);
    // O aviso "chegando" (F6 da 10ª rodada, 03/12): sai sozinho só com o app do entregador ligado e em rota. Nunca rejeita.
    const avisos = await avisoDeChegadaDosPedidos(this.db, tenantId, vivos);
    // A retirada do Anota AI na loja que ligou o "ficou pronto" (mig 652). Nunca rejeita.
    const prontos = await prontoAvisadoPeloRegem(this.db, tenantId, vivos);
    // O que voltou com o entregador de fora (mig 656): no Painel segue em rota. Nunca rejeita.
    const voltaram = await pedidosQueVoltaram(this.db, tenantId, naRua);
    for (const r of vivos) {
      const daLoja = r.status === 'despachado' && modoEntrega({ tipo: r.tipo, canal: r.canal, raw: r.raw }) !== 'logistica_canal' && r.tipo !== 'retirada';
      const espera = daLoja && foraDaVez.has(String(r.id).toLowerCase());
      const semOEntregador = espera || vezNaoLida; // ele ainda não vem até este cliente, ou não se sabe
      const chega =
        daLoja && !semOEntregador && this.previsaoDoPedido ? await this.previsaoDoPedido(tenantId, String(r.id)).catch(() => null) : null;
      const entregador = doEntregador.get(String(r.id)) ?? {};
      const a = acompanharPedido(r, {
        basePublica: base,
        chegaPorVoltaDe: chega,
        esperaAVez: espera,
        prazo: prazos.get(String(r.id)) ?? null,
        avisoDeChegada: avisos.get(String(r.id)) ?? null,
        prontoAvisado: prontos.has(String(r.id)),
        volta: voltaram.get(String(r.id)) ?? null,
        ...entregador,
        // A vez não lida: o contato do entregador não vai (pode ser que ele ainda tenha outra entrega antes).
        ...(vezNaoLida && daLoja ? { contatoDoEntregador: null } : {}),
      });
      if (a) saida.set(String(r.id), a);
    }
    return saida;
  }

  async resolver(instancia: string, secret: string, numero?: string) {
    if (!segredoDoRoboOk(secret)) throw new BadRequestException('Não autorizado.');
    // A conversa de TESTE do atendente (mig 382) não é instância da Evolution; nem a fala do chat da plataforma (F5).
    // Nem o comentário de um post do Instagram (F6), nem o Messenger do Facebook (mig 386).
    if (ehChaveDeTeste(instancia) || ehChaveDoChat(instancia) || ehChaveDoComentario(instancia) || ehChaveDoMessenger(instancia))
      throw new NotFoundException('Instância não vinculada a uma loja.');
    const [cfg] = await this.db
      .select()
      .from(cardapioConfig)
      .where(eq(cardapioConfig.evolutionInstancia, instancia));
    if (!cfg) throw new NotFoundException('Instância não vinculada a uma loja.');
    // Robô pausado para ESTE número? (o n8n manda &numero=... e pula a resposta se true)
    // Aceita telefone puro OU o jid inteiro — o n8n não precisa acertar o formato.
    const n = this.soNumero(numero);
    // Pausa (atendente assumiu, chamado aberto, Pausar manual — robo-pausa.ts) ou a pausa antiga do vetor.
    // Se a consulta falhar, o robô responde (como antes da pausa existir) e o motivo vai para o log.
    const estado = n
      ? await estadoDaPausa(this.db, cfg.tenantId, n).catch((e: any) => {
          this.logger.warn(`resolver: pausa não consultada (o robô responde): ${e?.message ?? e}`);
          return null;
        })
      : null;
    const pausado = !!estado?.pausado || (!!n && this.pausadosSet(cfg).has(n));
    return {
      tenantId: cfg.tenantId,
      cardapioToken: cfg.token,
      ativo: !!cfg.roboAtivo && !!cfg.ativo,
      pausado, // true = humano assumiu esta conversa; n8n NÃO deve responder
      pausadoAte: estado?.pausado ? estado.ate : null,
      roboSaudacao: cfg.roboSaudacao ?? null,
      roboAusencia: cfg.roboAusencia ?? null,
      roboPrompt: cfg.roboPrompt ?? null,
      roboMensagens: Array.isArray(cfg.roboMensagens) ? cfg.roboMensagens : [],
      nome: cfg.nomePublico ?? null,
    };
  }
}
