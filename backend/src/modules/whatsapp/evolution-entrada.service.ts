import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { eq } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { cardapioConfig } from '../../db/schema';
import { PEDE_SAIDA, PEDE_VOLTA, TEXTO_SAIU, TEXTO_VOLTOU, registrarSaida, registrarVolta } from '../../common/consentimento-marketing';
import { respostaDePrivacidade } from '../perfil-cliente/privacidade-pelo-whatsapp';
import { WhatsappService } from './whatsapp.service';
import { MsgNormalizada } from './whatsapp-cloud.service';
import { estadoDaPausa, pausarPeloAtendente } from './robo-pausa';
import { foiEnviadoPeloRegem } from './evolution-envios';
import { ehReacao, entregarJuntando } from './juntar-mensagens';
import { anotarNaMemoria, chaveDaMemoria, conversaNaMemoria, portaoDoRoboDoOutroLado } from './robo-do-outro-lado';
import { portaoDaRespostaAoSemContato, registrarConfirmacao } from './resposta-ao-sem-contato';
import { ChegadaService } from '../chegada/chegada.service';
import { RetiradaNaoBuscadaService } from '../retirada-nao-buscada/retirada-nao-buscada.service';
import { clienteRespondeu } from '../atendimento/abrir-chamado';
import { conferirMensagensSeguidas } from '../atendimento/sinais-do-caso';
import { impacienteNaEntrada } from '../atendimento/impaciente';
import { avisarPelaMensagemDoCliente } from '../../common/aviso-ao-entregador';
import { portaoDoFornecedor } from '../../common/resposta-do-fornecedor';
import { portaoDoGestor } from '../atendimento/gestor-whatsapp-entrada';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { assinarConversa, ehChaveDeTeste, ehChaveDoChat, ehChaveDoComentario, ehChaveDoMessenger } from '../../common/conversa-do-robo';
import { MisterEntradaService } from '../mister/mister-entrada.service';
import { MisterQrService } from '../mister/mister-qr.service';
import { RespostasDoMarketingService } from './respostas-do-marketing.service';
import { renovarNaEvolution } from './digitando-renovado';
import { estaCalada } from './conversa-calada';
import { menuNumerado } from './robo-resposta.service';
import { mandarAsMensagens, podeSerPedidoDeExplicacao, portaoNaEntrada } from '../vagas/pre-entrevista/portao';
import { pareceToqueDoTrabalhador, respostaDoTrabalhador } from '../convocacao/resposta-pelo-whatsapp';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ENTRADA PELA EVOLUTION PASSANDO PELO REGEM (Fase 2 do robô, 29/10/2026 — com EVOLUTION_PELO_REGEM, que o dono
// liga quando o fluxo novo do n8n estiver importado). Antes a Evolution mandava direto ao n8n e cada travinha (pausa,
// SAIR, robô ligado, mensagem repetida) dependia do fluxo lembrar de consultar. Agora são as MESMAS travas da API oficial:
//  1. mensagem repetida (a Evolution reenvia) → ignora;
//  2. `fromMe` que NÃO foi o Regem que mandou = alguém respondeu pelo celular/WhatsApp Web da loja → o robô pausa nesta
//     conversa pelo tempo da loja (o "humano assumiu" sem clicar em nada). Conferido depois de 4 s: o id do envio do
//     próprio Regem pode chegar depois do aviso;
//  3. SAIR/PARAR → lista de exclusão das ofertas + confirmação; VOLTAR desfaz (como na API oficial, ERR-317: "cancelar"
//     NÃO é saída);
//  4. robô desligado ou conversa pausada (atendente, chamado aberto) → não vai ao robô;
//  5. o resto vai ao robô (n8n) no formato único, assinado.

const RECEBIDAS_MS = 10 * 60 * 1000;
const ESPERA_FROM_ME_MS = 4000;
// A palavra de saída e a de volta são as MESMAS da API oficial e do número de marketing (`consentimento-marketing.ts`).
const SAIR = PEDE_SAIDA;
const VOLTAR = PEDE_VOLTA;

const soDigitos = (v: unknown) => String(v ?? '').split('@')[0].split(':')[0].replace(/\D/g, '');
const mascarar = (t: string) => (t.length > 4 ? `***${t.slice(-4)}` : '***');

/** O maior texto que o robô lê: o limite da API oficial. Pela conexão por QR o WhatsApp deixa passar até 65 mil letras. */
export const TEXTO_DA_MENSAGEM_MAX = 4096;

/** O que a mensagem da Evolution é, para o robô: tipo, texto (legenda, voto da enquete, opção tocada) e a opção. */
export function lerMensagemEvolution(data: any): { tipo: string; texto: string; opcaoId: string | null; arquivoNome?: string | null } {
  const lida = conteudoDaEvolution(data);
  return lida.texto.length > TEXTO_DA_MENSAGEM_MAX ? { ...lida, texto: lida.texto.slice(0, TEXTO_DA_MENSAGEM_MAX) } : lida;
}

function conteudoDaEvolution(data: any): { tipo: string; texto: string; opcaoId: string | null; arquivoNome?: string | null } {
  // O documento com legenda vem embrulhado (`documentWithCaptionMessage`): lê o de dentro.
  const m = data?.message?.documentWithCaptionMessage?.message ?? data?.message ?? {};
  const voto = m?.pollUpdateMessage?.vote?.selectedOptions ?? data?.pollUpdates?.[0]?.vote?.selectedOptions;
  if (Array.isArray(voto) && voto.length)
    return { tipo: 'poll', texto: voto.map((o: any) => String(o?.name ?? o ?? '')).filter(Boolean).join(', '), opcaoId: null };
  if (m.conversation != null) return { tipo: 'text', texto: String(m.conversation), opcaoId: null };
  if (m.extendedTextMessage?.text != null) return { tipo: 'text', texto: String(m.extendedTextMessage.text), opcaoId: null };
  if (m.buttonsResponseMessage)
    return {
      tipo: 'interactive',
      texto: String(m.buttonsResponseMessage.selectedDisplayText ?? ''),
      opcaoId: m.buttonsResponseMessage.selectedButtonId ?? null,
    };
  if (m.listResponseMessage)
    return {
      tipo: 'interactive',
      texto: String(m.listResponseMessage.title ?? ''),
      opcaoId: m.listResponseMessage.singleSelectReply?.selectedRowId ?? null,
    };
  // O toque na resposta rápida de um MODELO (o `button` da API oficial, com o `payload`): o texto do botão e o payload, como
  // o `textoDe` lê do outro lado (ERR-331). Chega pelo QR Code só de modelo mandado antes pela API oficial no mesmo número.
  if (m.templateButtonReplyMessage)
    return {
      tipo: 'button',
      texto: String(m.templateButtonReplyMessage.selectedDisplayText ?? ''),
      opcaoId: m.templateButtonReplyMessage.selectedId ?? null,
    };
  if (m.audioMessage) return { tipo: 'audio', texto: '', opcaoId: null };
  if (m.imageMessage) return { tipo: 'image', texto: String(m.imageMessage.caption ?? ''), opcaoId: null };
  if (m.videoMessage) return { tipo: 'video', texto: String(m.videoMessage.caption ?? ''), opcaoId: null };
  if (m.documentMessage)
    return {
      tipo: 'document',
      texto: String(m.documentMessage.caption ?? ''),
      opcaoId: null,
      // o nome do arquivo ("Comprovante_….pdf"): um dos sinais do comprovante (`comprovante-do-cliente.ts`)
      arquivoNome: String(m.documentMessage.fileName ?? m.documentMessage.title ?? '') || null,
    };
  if (m.stickerMessage) return { tipo: 'sticker', texto: '', opcaoId: null };
  if (m.locationMessage)
    return { tipo: 'location', texto: `[localização] ${m.locationMessage.degreesLatitude},${m.locationMessage.degreesLongitude}`, opcaoId: null };
  // A reação (ERR-1910): pelo conteúdo, não só pelo `messageType` (que a Evolution pode não mandar).
  if (m.reactionMessage) return { tipo: 'reactionMessage', texto: '', opcaoId: null };
  return { tipo: String(data?.messageType ?? 'desconhecido'), texto: '', opcaoId: null };
}

/**
 * A mensagem veio encaminhada? O WhatsApp marca no `contextInfo` do conteúdo (`isForwarded`, com `forwardingScore`), e a
 * Evolution o repete no topo do aviso. Sem a marca: não veio.
 */
export function encaminhadaPelaEvolution(data: any): boolean {
  const m = data?.message?.documentWithCaptionMessage?.message ?? data?.message ?? {};
  return [data?.contextInfo, ...Object.values(m).map((c: any) => c?.contextInfo)].some((c: any) => c?.isForwarded === true || Number(c?.forwardingScore) > 0);
}

/** O telefone do cliente: o do jid; conversa por @lid usa o `remoteJidAlt` (o número real). Grupo/status = ''. */
export function telefoneDaConversa(key: any): string {
  const jid = String(key?.remoteJid ?? '');
  if (!jid || jid.endsWith('@g.us') || jid.includes('broadcast') || jid.startsWith('status@')) return '';
  if (jid.endsWith('@lid')) {
    const alt = String(key?.remoteJidAlt ?? key?.senderPn ?? '');
    return alt.endsWith('@s.whatsapp.net') ? soDigitos(alt) : '';
  }
  return soDigitos(jid);
}

@Injectable()
export class EvolutionEntradaService {
  private readonly logger = new Logger('EvolutionEntrada');
  private readonly recebidas = new Map<string, number>(); // instância:id → até quando lembrar
  private chegadaSvc?: ChegadaService; // o "Cheguei" na retirada (só precisa do banco)
  private retiradaSvc?: RetiradaNaoBuscadaService; // a resposta ao aviso da retirada que ninguém busca (só precisa do banco)

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly evolution: WhatsappService,
    // O aviso em tempo real dos casos que a entrada abre ou devolve à fila (opcional: os testes não passam).
    @Optional() private readonly events?: EventEmitter2,
    // O gestor que liga ou para os avisos pelo WhatsApp (mig 375) fica na auditoria. Opcional, como o de cima.
    @Optional() private readonly auditoria?: AuditoriaService,
    // Q1 (mig 436): a instância do Mister no Evolution da distribuição — a mensagem é dele, nunca de uma loja.
    @Optional() private readonly mister?: MisterEntradaService,
    // Q2 (mig 437): o aviso de conexão da instância do Mister (o celular leu o QR, caiu, foi bloqueado).
    @Optional() private readonly misterQr?: MisterQrService,
    // As respostas ao número de marketing que são de outro módulo (F4b parte 2 das vagas).
    @Optional() private readonly respostas?: RespostasDoMarketingService,
  ) {}

  /** Mensagem já vista nesta janela (a Evolution reenvia quando demora)? Marca como vista. */
  private repetida(chave: string): boolean {
    const agora = Date.now();
    const ate = this.recebidas.get(chave);
    if (ate && ate > agora) return true;
    this.recebidas.set(chave, agora + RECEBIDAS_MS);
    if (this.recebidas.size > 20_000) for (const [k, v] of this.recebidas) if (v <= agora) this.recebidas.delete(k);
    return false;
  }

  /** Um aviso da Evolution (já com a assinatura da instância conferida). Nunca lança. */
  async processar(corpo: any, instancia: string, o: { doMister?: boolean } = {}): Promise<void> {
    try {
      // A chave da conversa de TESTE do atendente (mig 382) só nasce no Regem (a rota do teste): uma "instância" `teste:`
      // vinda de fora nunca entra — nem chega ao robô.
      if (ehChaveDeTeste(instancia)) {
        this.logger.warn('aviso da Evolution com instância de teste do atendente: ignorado.');
        return;
      }
      // A chave do chat do iFood e da 99 (F5, mig 383) também só nasce no Regem (a ponte do chat): de fora, nunca entra.
      if (ehChaveDoChat(instancia)) {
        this.logger.warn('aviso da Evolution com instância do chat da plataforma: ignorado.');
        return;
      }
      // A chave do comentário do Instagram (F6, mig 384) também só nasce no Regem (o aviso da Meta): de fora, nunca entra.
      if (ehChaveDoComentario(instancia)) {
        this.logger.warn('aviso da Evolution com instância de comentário do Instagram: ignorado.');
        return;
      }
      // A chave do Messenger do Facebook (mig 386) também só nasce no Regem (o aviso da Meta): de fora, nunca entra.
      if (ehChaveDoMessenger(instancia)) {
        this.logger.warn('aviso da Evolution com instância do Messenger: ignorado.');
        return;
      }
      const evento = String(corpo?.event ?? '').toLowerCase().replace(/_/g, '.');
      // Q2 (mig 437): a conexão da instância do Mister muda a situação no console; a das lojas segue sem tratamento aqui.
      if (evento === 'connection.update') {
        if (this.misterQr) await this.misterQr.conexaoDoEvolution(instancia, corpo?.data, !!o.doMister);
        return;
      }
      if (evento !== 'messages.upsert') return;
      const lista = Array.isArray(corpo?.data) ? corpo.data : [corpo?.data];
      for (const data of lista) if (data?.key) await this.mensagem(data, instancia, !!o.doMister);
    } catch (e: any) {
      this.logger.warn(`aviso da Evolution (${instancia}) não processado: ${e?.message ?? e}`);
    }
  }

  /**
   * A mensagem que chega à instância de MARKETING. Ela só envia: o robô não responde por ela. Daqui valem a saída das
   * ofertas (SAIR, "Sair das ofertas", "Não quero mais receber") e a volta (VOLTAR), com a confirmação pela própria
   * instância; o que a loja mandou (fromMe) e o resto ficam de fora, como antes. O reenvio já foi barrado (`repetida`).
   */
  private async entradaDoMarketing(tenantId: string, instancia: string, de: string, data: any): Promise<void> {
    if (data?.key?.fromMe) return;
    const texto = lerMensagemEvolution(data).texto;
    // A resposta que é de outro módulo (o aviso da vaga) vem antes do SAIR genérico; o reenvio já foi barrado (`repetida`).
    if (this.respostas && (await this.respostas.tratar({ tenantId, telefone: de, texto, responder: async (t) => void (await this.evolution.enviarPorInstancia(tenantId, instancia, de, t)) })))
      return;
    const txt = texto.trim().toLowerCase();
    const sai = SAIR.test(txt);
    if (!sai && !VOLTAR.test(txt)) {
      this.logger.log(`mensagem à instância de marketing ${instancia} de=${mascarar(de)}: não é SAIR nem VOLTAR, fica de fora`);
      return;
    }
    try {
      if (sai) await registrarSaida(this.db, { tenantId, telefone: de, origem: 'whatsapp', motivo: 'palavra_chave' });
      else await registrarVolta(this.db, { tenantId, telefone: de, origem: 'whatsapp' });
      await this.evolution.enviarPorInstancia(tenantId, instancia, de, sai ? TEXTO_SAIU : TEXTO_VOLTOU);
    } catch (e: any) {
      this.logger.warn(`${sai ? 'opt-out (SAIR)' : 'volta (VOLTAR)'} pela instância de marketing de ${mascarar(de)} não gravado: ${e?.message ?? e}`);
    }
  }

  private async mensagem(data: any, instancia: string, doMister = false): Promise<void> {
    const key = data.key;
    const id = String(key?.id ?? '');
    const de = telefoneDaConversa(key);
    if (!id || !de) return;
    if (this.repetida(`${instancia}:${id}`)) return;

    // Q1 (mig 436): a instância do Mister (com o Evolution em uso) é tratada pelo Mister e NUNCA segue para o caminho das
    // lojas — como o número do Mister na API oficial (`receberDaMeta`).
    if (this.mister && (await this.mister.receberDoEvolution(instancia, { telefone: de, texto: lerMensagemEvolution(data).texto, wamid: id, deMim: !!key.fromMe, encaminhada: encaminhadaPelaEvolution(data) }, doMister))) return;

    const [cfg] = await this.db.select().from(cardapioConfig).where(eq(cardapioConfig.evolutionInstancia, instancia));
    if (!cfg) {
      // A instância de MARKETING da loja (a das campanhas, das automáticas e dos avisos): só o SAIR e o VOLTAR, nunca o robô.
      const [mkt] = await this.db.select().from(cardapioConfig).where(eq(cardapioConfig.marketingInstancia, instancia));
      if (mkt) return this.entradaDoMarketing(String(mkt.tenantId), instancia, de, data);
      this.logger.warn(`instância ${instancia} não vinculada a nenhuma loja.`);
      return;
    }
    // Loja na API oficial: o aviso da Evolution sobrou de uma migração — o cliente levaria resposta em dobro.
    if ((cfg.provedor ?? 'evolution') !== 'evolution') return;

    if (key.fromMe) {
      // Pode ser o próprio Regem (robô, caixa, campanha) — o id dele chega na resposta do envio, às vezes depois.
      setTimeout(() => {
        if (foiEnviadoPeloRegem(id)) return;
        pausarPeloAtendente(this.db, { tenantId: cfg.tenantId, telefone: de, motivo: 'app' })
          .then(() => this.logger.log(`atendente respondeu pelo celular: robô pausado para ${mascarar(de)}`))
          .catch((e: any) => this.logger.warn(`pausa (resposta pelo celular) não gravada: ${e?.message ?? e}`));
      }, ESPERA_FROM_ME_MS);
      return;
    }

    const lida = lerMensagemEvolution(data);
    // A reação (👍, ❤️) não vai ao atendente nem conta como resposta do cliente (ERR-1910, `ehReacao`) — a mesma regra da API oficial.
    if (ehReacao(lida)) return;
    // O gestor respondendo aos avisos do atendimento (mig 375): o código de ligar, PARAR/VOLTAR AVISOS. Não vai ao robô;
    // falhou, segue o caminho de sempre.
    try {
      const doGestor = await portaoDoGestor(
        this.db,
        { tenantId: cfg.tenantId, telefone: de, texto: lida.texto, opcaoId: lida.opcaoId, idMensagem: id },
        (texto) => this.evolution.enviar(cfg.tenantId, de, texto),
        this.auditoria ? (e) => this.auditoria!.registrar(e as any) : undefined,
        // O voto na enquete de uma decisão (parte 5b) vai ao serviço do gestor.
        this.events ? (ev, p) => this.events!.emit(ev, p) : undefined,
      );
      if (doGestor) return;
    } catch (e: any) {
      this.logger.warn(`resposta do gestor não conferida para ${mascarar(de)} (segue como antes): ${e?.message ?? e}`);
    }
    const txt = lida.texto.trim().toLowerCase();
    if (SAIR.test(txt)) {
      await registrarSaida(this.db, { tenantId: cfg.tenantId, telefone: de, origem: 'whatsapp', motivo: 'palavra_chave' })
        .then(() => this.evolution.enviar(cfg.tenantId, de, TEXTO_SAIU))
        .catch((e: any) => this.logger.warn(`opt-out (SAIR) de ${mascarar(de)} não gravado: ${e?.message ?? e}`));
      return;
    }
    if (VOLTAR.test(txt)) {
      await registrarVolta(this.db, { tenantId: cfg.tenantId, telefone: de, origem: 'whatsapp' })
        .then(() => this.evolution.enviar(cfg.tenantId, de, TEXTO_VOLTOU))
        .catch((e: any) => this.logger.warn(`volta (VOLTAR) de ${mascarar(de)} não gravada: ${e?.message ?? e}`));
      return;
    }
    // PRIVACIDADE (perfil do cliente, F1c): o link das escolhas no cardápio, como na API oficial — só com o módulo ligado;
    // senão (ou se a leitura falhar) segue o caminho de sempre. Não consulta nada se não for a palavra.
    const privacidade = await respostaDePrivacidade(this.db, { tenantId: cfg.tenantId, cardapioToken: cfg.token, texto: txt });
    if (privacidade) {
      await this.evolution
        .enviar(cfg.tenantId, de, privacidade)
        .catch((e: any) => this.logger.warn(`resposta do PRIVACIDADE a ${mascarar(de)} não enviada: ${e?.message ?? e}`));
      return;
    }
    // O FORNECEDOR que ainda deve resposta ao pedido da loja: o mesmo da API oficial (common/resposta-do-fornecedor.ts). Nunca rejeita.
    if (await portaoDoFornecedor(this.db, { tenantId: cfg.tenantId, telefone: de, texto: lida.texto, tipo: lida.tipo, id })) return;

    // A conversa recente fica na memória (a Evolution não é gravada): é dela que o detector do robô do outro lado lê.
    const chaveDaConversa = chaveDaMemoria(instancia, de);
    anotarNaMemoria(chaveDaConversa, { direcao: 'entrada', texto: lida.texto, tipo: lida.tipo, em: new Date() });

    // O cliente respondeu: o caso que esperava por ele volta para a fila da central (atendimento/abrir-chamado.ts).
    // Nunca rejeita — se falhar, a mensagem segue o caminho de sempre.
    await clienteRespondeu(this.db, (ev, p) => this.events?.emit(ev, p), cfg.tenantId, de);

    // TRIAGEM (TR-12, mig 534): com o caso dele aberto, o cliente que manda mensagens seguidas sem resposta sobe para Muito
    // urgente — pela conversa na memória (a Evolution não é gravada). Nunca rejeita.
    await conferirMensagensSeguidas(this.db, (ev, p) => this.events?.emit(ev, p), cfg.tenantId, de, () => conversaNaMemoria(chaveDaConversa));

    // O cliente perguntou pelo pedido ou reclamou de demora com o pedido a caminho: o entregador fica sabendo no app
    // (mig 391). Não tira a mensagem do robô. Nunca rejeita.
    await avisarPelaMensagemDoCliente(this.db, { tenantId: cfg.tenantId, telefone: de, texto: lida.texto });

    // A resposta ao "entregador sem contato" (resposta-ao-sem-contato.ts, Onda 0 de 01/11/2026): vira chamado urgente do
    // pedido e não vai ao robô — com o robô ligado ou desligado. Se a conferência falhar, segue como antes.
    try {
      const r = await portaoDaRespostaAoSemContato(this.db, (ev, p) => this.events?.emit(ev, p), {
        tenantId: cfg.tenantId,
        unidadeId: cfg.unidadeId ?? null,
        telefone: de,
        nome: data.pushName ?? null,
        texto: lida.texto,
      });
      if (r.tratou) {
        this.logger.log(`resposta ao "entregador sem contato" (pedido ${r.pedidoId}): chamado urgente, sem robô — de=${mascarar(de)}`);
        if (r.responder && r.pedidoId) {
          await this.evolution
            .enviar(cfg.tenantId, de, r.responder)
            .then(() => registrarConfirmacao(this.db, cfg.tenantId, r.pedidoId!, 'enviado'))
            .catch((e: any) => {
              this.logger.warn(`confirmação da resposta ao "sem contato" não saiu para ${mascarar(de)}: ${e?.message ?? e}`);
              return registrarConfirmacao(this.db, cfg.tenantId, r.pedidoId!, 'falhou', String(e?.message ?? e));
            });
        }
        return;
      }
    } catch (e: any) {
      this.logger.warn(`resposta ao "sem contato" não conferida para ${mascarar(de)} (segue como antes): ${e?.message ?? e}`);
    }

    // "Cheguei" na retirada (Onda 3, mig 354): o cliente escrevendo "cheguei" (pelo QR não há botão) — avisa a loja e
    // responde, com o robô ligado ou não. Não é, ou a conferência falhou: segue como antes.
    try {
      this.chegadaSvc ??= new ChegadaService(this.db);
      const ch = await this.chegadaSvc.porWhatsapp(cfg.tenantId, de, lida.texto);
      if (ch.tratou) {
        this.logger.log(`"cheguei" na retirada (pedido ${(ch.pedidoIds ?? []).join(',')}), sem robô — de=${mascarar(de)}`);
        if (ch.responder)
          await this.evolution
            .enviar(cfg.tenantId, de, ch.responder)
            .catch((e: any) => this.logger.warn(`resposta ao "cheguei" não saiu para ${mascarar(de)}: ${e?.message ?? e}`));
        return;
      }
    } catch (e: any) {
      this.logger.warn(`"cheguei" não conferido para ${mascarar(de)} (segue como antes): ${e?.message ?? e}`);
    }

    // A resposta ao aviso da retirada que ninguém busca (mig 629), como na API oficial (`respostaARetirada`).
    try {
      this.retiradaSvc ??= new RetiradaNaoBuscadaService(this.db);
      const rt = await this.retiradaSvc.porWhatsapp((ev, p) => this.events?.emit(ev, p), {
        tenantId: cfg.tenantId,
        telefone: de,
        texto: lida.texto,
        opcaoId: lida.opcaoId ?? null,
      });
      if (rt.tratou) {
        this.logger.log(`resposta ao aviso da retirada (pedido ${(rt.pedidoIds ?? []).join(',')}), sem robô — de=${mascarar(de)}`);
        if (rt.responder)
          await this.evolution
            .enviar(cfg.tenantId, de, rt.responder)
            .catch((e: any) => this.logger.warn(`a frase da resposta da retirada não saiu para ${mascarar(de)}: ${e?.message ?? e}`));
        return;
      }
    } catch (e: any) {
      this.logger.warn(`resposta da retirada não conferida para ${mascarar(de)} (segue como antes): ${e?.message ?? e}`);
    }

    // O "Posso" / "Não posso" do turno oferecido e o "Aceito" / "Não aceito" da convocação (contratação, frente 3), como na
    // API oficial (`respostaATrabalhador`): só o toque do Regem (`of:` e `cv:`) e do telefone da própria pessoa (V79); com o
    // robô ligado ou não, antes da pausa. Pelo QR Code o aviso e a convocação não saem sozinhos (só o `wa.me`): o toque chega
    // aqui de uma mensagem que saiu pela API oficial no mesmo número.
    if (pareceToqueDoTrabalhador(lida.opcaoId)) {
      try {
        const r = await respostaDoTrabalhador(this.db, {
          tenantId: cfg.tenantId,
          telefone: de,
          toque: lida.opcaoId,
          auditoria: this.auditoria ?? null,
        });
        if (r.tratou) {
          this.logger.log(`resposta do trabalhador (turno oferecido ou convocação) gravada, sem robô — de=${mascarar(de)}`);
          if (r.responder)
            await this.evolution
              .enviar(cfg.tenantId, de, r.responder)
              .catch((e: any) => this.logger.warn(`a frase da resposta do trabalhador não saiu para ${mascarar(de)}: ${e?.message ?? e}`));
          return;
        }
      } catch (e: any) {
        this.logger.warn(`resposta do trabalhador não conferida para ${mascarar(de)} (segue como antes): ${e?.message ?? e}`);
      }
    }

    const roboLigado = !!cfg.roboAtivo && !!cfg.ativo;
    // Com o robô desligado, só o "Pedir explicação" do retorno da decisão da vaga (o "1" do menu) pode seguir — e só ele
    // consulta a pausa; o resto termina aqui, como antes.
    if (!roboLigado && !podeSerPedidoDeExplicacao({ canal: 'evolution', texto: lida.texto, opcaoId: lida.opcaoId })) return;
    const antigos = (Array.isArray(cfg.roboPausados) ? (cfg.roboPausados as any[]) : []).map(soDigitos);
    let pausada = antigos.includes(de);
    if (!pausada) {
      try {
        pausada = (await estadoDaPausa(this.db, cfg.tenantId, de)).pausado;
      } catch (e: any) {
        this.logger.warn(`pausa não consultada (o robô responde): ${e?.message ?? e}`);
      }
    }
    if (pausada) {
      this.logger.log(`sem encaminhar (conversa pausada) de=${mascarar(de)}`);
      return;
    }
    // A PRÉ-ENTREVISTA DA VAGA (frente 1 da contratação, mig 580), como na API oficial: com a pré-entrevista ativa deste
    // telefone, a mensagem é a resposta da pergunta da vez (o "1", o "2", o texto) — o Regem grava e manda a próxima, e o
    // atendente não vê. Depois da pausa; falhou, segue ao robô.
    if (await this.respostaAPreEntrevista(cfg, de, lida, !roboLigado)) return;
    if (!roboLigado) return;
    // Do outro lado parece um robô (robo-do-outro-lado.ts, Bloco 4): a mensagem dele fica sem resposta, e nenhum caso é aberto
    // (dono, 26/12/2026). Se a conferência falhar, o robô responde (o detector é melhoria) e o motivo vai para o log.
    try {
      const r = await portaoDoRoboDoOutroLado(this.db, {
        tenantId: cfg.tenantId,
        telefone: de,
        conversa: conversaNaMemoria(chaveDaConversa),
        atual: { texto: lida.texto, tipo: lida.tipo },
      });
      if (r.calar) {
        this.logger.log(`sem encaminhar (parece um robô do outro lado: ${[r.porque, ...r.avaliacao.sinais].join(', ')}) de=${mascarar(de)}`);
        return;
      }
    } catch (e: any) {
      this.logger.warn(`robô do outro lado não conferido para ${mascarar(de)} (o robô responde): ${e?.message ?? e}`);
    }

    // Q7 — o cliente IMPACIENTE (a régua da TR-12, pelos ajustes da loja), pela conversa na memória: o atendente responde
    // curto (e em áudio, com o ajuste ligado). Nunca rejeita.
    const impaciente = await impacienteNaEntrada(this.db, cfg.tenantId, cfg.unidadeId ?? null, conversaNaMemoria(chaveDaConversa));

    const msg: MsgNormalizada = {
      provedor: 'evolution',
      tenantId: cfg.tenantId,
      cardapioToken: cfg.token ?? null,
      phoneNumberId: null,
      instancia,
      jid: String(key.remoteJid ?? ''),
      loja: { nome: cfg.nomePublico ?? null, aberto: !!cfg.aberto },
      de,
      nome: data.pushName ?? null,
      tipo: lida.tipo,
      texto: lida.texto,
      mensagemId: id,
      timestamp: Number(data.messageTimestamp ?? 0),
      midiaId: ['audio', 'image', 'video', 'document', 'sticker'].includes(lida.tipo) ? id : null,
      arquivoNome: lida.arquivoNome ?? null,
      opcaoId: lida.opcaoId,
      roboSaudacao: cfg.roboSaudacao ?? null,
      roboAusencia: cfg.roboAusencia ?? null,
      roboPrompt: cfg.roboPrompt ?? null,
      roboMensagens: Array.isArray(cfg.roboMensagens) ? (cfg.roboMensagens as any[]) : [],
      conversa: assinarConversa(cfg.tenantId, de),
      ...(impaciente ? { impaciente } : {}),
    };
    // "Digitando…" enquanto o robô pensa, RENOVADO até a resposta sair (Q7, 30/11/2026: antes eram 10 s e nada mais, com a
    // resposta levando de 12 a 25 s) — `renovarNaEvolution`. Dispara e segue.
    // O papo fora do assunto (12/12/2026): a conversa calada depois da despedida chega sem "digitando" (se o atendente for
    // responder, o indicador volta na hora — `conversa-calada.ts`).
    if (!estaCalada(cfg.tenantId, de)) renovarNaEvolution(cfg.tenantId, de, (ms) => this.evolution.mostrarDigitando(instancia, de, ms));
    await entregarJuntando(msg);
  }

  /**
   * A PRÉ-ENTREVISTA DA VAGA (frente 1 da contratação, mig 580 — `vagas/pre-entrevista/portao.ts`), pela conexão por QR Code:
   * as opções vão numeradas (`menuNumerado`, o mesmo do robô). true = o Regem tratou (a resposta sai aqui, depois da gravação
   * — V167) e o robô não recebe. O portão nunca lança; o envio que falha fica no log.
   */
  private async respostaAPreEntrevista(cfg: any, de: string, lida: { tipo: string; texto: string; opcaoId: string | null }, soExplicar: boolean): Promise<boolean> {
    const r = await portaoNaEntrada(this.db, {
      tenantId: cfg.tenantId,
      unidadeId: cfg.unidadeId ?? null,
      canal: 'evolution',
      de,
      texto: lida.texto,
      opcaoId: lida.opcaoId,
      tipo: lida.tipo,
      soExplicar,
    });
    if (!r.tratou) return false;
    this.logger.log(`pré-entrevista: respondida pelo Regem (sem o robô) — de=${mascarar(de)}`);
    try {
      await mandarAsMensagens(r.mensagens, { texto: (t) => this.evolution.enviar(cfg.tenantId, de, t), menu: (t, ops) => menuNumerado(t, ops) });
    } catch (e: any) {
      this.logger.warn(`pré-entrevista: a resposta não saiu para ${mascarar(de)}: ${e?.message ?? e}`);
    }
    return true;
  }
}
