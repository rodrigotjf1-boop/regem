import { HttpException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { CardapioPublicoController } from '../cardapio/cardapio.controller';
import { RoboConsultasController } from '../cardapio/robo-consultas.controller';
import { RoboPedidoController } from '../cardapio/robo-pedido.controller';
import { RoboVozController } from '../cardapio/robo-voz.controller';
import { ClientePublicoController } from '../cliente/cliente.controller';
import { ORIENTACAO_JA_MANDOU, RoboPedidoService } from '../cardapio/robo-pedido.service';
import { semAnotar } from '../dados-da-loja/pela-conversa';
import { PedidoPelaConversaService } from '../dados-da-loja/pedido-pela-conversa.service';
import { GraphFotoService } from '../graph/graph-foto.service';
import { linkDoCardapioDaLoja } from '../whatsapp/links-do-robo';
import { RoboRespostaService } from '../whatsapp/robo-resposta.service';
import { WhatsappController } from '../whatsapp/whatsapp.controller';
import { PreEntrevistaService } from '../vagas/pre-entrevista/pre-entrevista.service';
import { ehChaveDoChat } from '../../common/conversa-do-robo';
import { avisoDoPedidoQueNaoSaiu } from './erro-no-pedido';
import { ConversaDaFerramenta, FeitoDaFerramenta, NOMES_DAS_FERRAMENTAS, NOMES_DO_CHAT, NOMES_SO_DO_CHAT, pedidoDaFerramenta } from './atendente-ferramentas';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * AS FERRAMENTAS DO ATENDENTE, NO MESMO PROCESSO (A1 do `docs/plano-atendente-no-regem.md`). Cada ferramenta chama o MÉTODO
 * do controlador da rota que o fluxo do n8n chamava pela internet — com a mesma senha do robô e a mesma ficha da conversa —,
 * então a regra é UMA só (V74): o que o n8n recebia é o que a IA recebe. Os controladores vêm pelo `ModuleRef` (não são
 * exportados pelos módulos deles) depois que a aplicação sobe; o atendente não importa os módulos de dados.
 *
 * O que muda é só o caminho: sem a ida e volta Campinas → Boston por ferramenta, sem o limite por minuto das rotas públicas
 * (o atendente não é um cliente de fora) e sem o `ValidationPipe` (as rotas do robô recebem `any` e conferem no serviço).
 */
@Injectable()
export class AtendenteFerramentasService implements OnApplicationBootstrap {
  private readonly logger = new Logger('AtendenteFerramentas');
  private consultas!: RoboConsultasController;
  private pedido!: RoboPedidoController;
  private voz!: RoboVozController;
  private whatsapp!: WhatsappController;
  private cliente!: ClientePublicoController;
  private cardapioPublico!: CardapioPublicoController;
  private resposta!: RoboRespostaService;
  private graph!: GraphFotoService;
  /** A pré-entrevista da vaga (frente 1 da contratação): à parte — sem ela, só a ferramenta dela devolve "não dá". */
  private preEntrevista: PreEntrevistaService | null = null;
  /** O pedido sobre os dados pessoais (CD4), só na nuvem: sem ele, a ferramenta manda chamar a equipe. */
  private pedidoDosDados: PedidoPelaConversaService | null = null;
  private pronto = false;

  constructor(private readonly modulos: ModuleRef) {}

  onApplicationBootstrap(): void {
    try {
      const pegar = <T>(tipo: new (...a: any[]) => T): T => this.modulos.get(tipo, { strict: false });
      this.consultas = pegar(RoboConsultasController);
      this.pedido = pegar(RoboPedidoController);
      this.voz = pegar(RoboVozController);
      this.whatsapp = pegar(WhatsappController);
      this.cliente = pegar(ClientePublicoController);
      this.cardapioPublico = pegar(CardapioPublicoController);
      this.resposta = pegar(RoboRespostaService);
      this.graph = pegar(GraphFotoService);
      this.pronto = true;
    } catch (e: any) {
      // Sem as peças, o atendente do Regem não atende: a mensagem segue para o n8n (o `aceita` do motor confere `pronto`).
      this.logger.error(`as rotas do robô não foram encontradas (o atendente do Regem fica desligado): ${e?.message ?? e}`);
      this.pronto = false;
    }
    try {
      this.preEntrevista = this.modulos.get(PreEntrevistaService, { strict: false });
    } catch (e: any) {
      this.logger.warn(`a pré-entrevista não foi encontrada (a ferramenta dela devolve "não dá"): ${e?.message ?? e}`);
      this.preEntrevista = null;
    }
    try {
      this.pedidoDosDados = this.modulos.get(PedidoPelaConversaService, { strict: false });
    } catch (e: any) {
      this.logger.warn(`o pedido sobre os dados não foi encontrado (a ferramenta dele manda chamar a equipe): ${e?.message ?? e}`);
      this.pedidoDosDados = null;
    }
  }

  get estaPronto(): boolean {
    return this.pronto;
  }

  /** A senha do robô — a mesma que o n8n manda no cabeçalho `x-regem-robo-segredo`. */
  private segredo(): string {
    return String(process.env.BOT_RESOLVER_SECRET ?? '').trim();
  }

  // ───────────────────────────── o que o motor usa fora do laço ─────────────────────────────

  /** As instruções (a "mensagem do sistema"), como o nó "Instruções (Regem)" pedia: fluxo 2 e a versão do fluxo. */
  async instrucoes(c: ConversaDaFerramenta, versaoDoFluxo: string): Promise<string> {
    const r: any = await this.consultas.instrucoes('2', c.instancia || undefined, c.phoneNumberId || undefined, undefined, this.segredo(), versaoDoFluxo);
    return String(r?.texto ?? '');
  }

  /** O contexto do cliente (o nó "Contexto do cliente (Regem)"): a mesma leitura do ver_pedido, com o motivo fixo. */
  async contexto(c: ConversaDaFerramenta): Promise<any> {
    return this.pedido.ver({ instancia: c.instancia, phoneNumberId: c.phoneNumberId, motivo: 'contexto da conversa' }, this.segredo(), c.ficha || undefined);
  }

  /** O arquivo do áudio do cliente (o nó "Baixa o áudio (Regem)"). */
  async midia(msg: any): Promise<{ buffer: Buffer; mime: string }> {
    return this.resposta.midia(this.segredo(), {
      instancia: String(msg?.instancia ?? ''),
      phoneNumberId: String(msg?.phoneNumberId ?? ''),
      mediaId: String(msg?.midiaId ?? ''),
      mensagemId: String(msg?.mensagemId ?? ''),
      jid: String(msg?.jid ?? ''),
    });
  }

  /** A ligação da empresa com o DMS Graph (para ouvir o áudio), ou null. */
  ligacaoDoGraph(tenantId: string) {
    return this.graph.ligacaoParaFoto(tenantId);
  }

  /** O DMS Graph ouvindo o áudio (o mesmo caminho do Mister). */
  ouvir<T>(
    tenantId: string,
    lig: NonNullable<Awaited<ReturnType<GraphFotoService['ligacaoParaFoto']>>>,
    arquivo: { buffer: Buffer; mime: string; mensagemId?: string },
    prazoMs: number,
    traduzir: (dados: unknown) => T | null,
    opcoes: { mimes?: readonly string[]; prefixoDaChave?: string; ferramenta?: string; aoFalhar?: (motivo: string) => void; extras?: Readonly<Record<string, unknown>> },
  ): Promise<T | null> {
    return this.graph.analisar<T>(tenantId, lig, arquivo as any, prazoMs, traduzir, opcoes);
  }

  /** A voz da resposta (o nó "Gera a voz (Regem)"): `audioContent` em base64, ou erro (aí a resposta vai por escrito). */
  async falar(corpo: { instancia?: string; phoneNumberId?: string; texto: string; tom: string; pergunta: string }): Promise<string | null> {
    try {
      const r: any = await this.voz.falar(corpo, this.segredo());
      return typeof r?.audioContent === 'string' && r.audioContent ? r.audioContent : null;
    } catch (e: any) {
      this.logger.warn(`a voz não saiu (a resposta vai por escrito): ${e?.response?.motivo ?? e?.message ?? e}`);
      return null;
    }
  }

  /** "Gravando…" enquanto a voz é gerada (Q7) — só na loja por QR; na API oficial segue o "digitando". Nunca lança. */
  mostrarGravando(tenantId: string, corpo: { instancia?: string; phoneNumberId?: string; para?: string }): void {
    this.resposta?.mostrarGravando(tenantId, corpo);
  }

  /** A porta de saída (os nós "Responde em texto / com voz / a falha"): UMA chamada por resposta. */
  responder(dto: Record<string, unknown>) {
    return this.resposta.responder(this.segredo(), dto as any);
  }

  /** Q3: a vez que termina sem mensagem (o Regem já mandou a do passo) — para o "digitando" e solta a fila. Nunca lança. */
  async encerrarSemTexto(corpo: { instancia?: unknown; phoneNumberId?: unknown; para?: unknown }): Promise<void> {
    await this.resposta?.encerrarSemTexto(corpo);
  }

  /** O papo fora do assunto: o "digitando" de volta na conversa calada quando o atendente vai responder. Nunca lança. */
  voltarODigitando(tenantId: string, corpo: { instancia?: unknown; phoneNumberId?: unknown; para?: unknown; mensagemId?: unknown }): void {
    this.resposta?.voltarODigitando(tenantId, corpo);
  }

  /** ERR-2158: o "1" do cliente respondia a outro menu — a confirmação que o Regem anotou por ele sai. Nunca lança. */
  async naoEraConfirmacao(tenantId: string, de: string): Promise<boolean> {
    try {
      return await this.modulos.get(RoboPedidoService, { strict: false }).naoEraConfirmacao(tenantId, de);
    } catch (e: any) {
      this.logger.warn(`a confirmação do resumo não foi desfeita (o número era de outro menu): ${e?.message ?? e}`);
      return false;
    }
  }

  /** O papo fora do assunto: a linha 'sistema' na conversa de teste quando o atendente fica calado. Nunca lança. */
  async anotarNoTeste(corpo: { instancia?: unknown; para?: unknown }, texto: string): Promise<void> {
    await this.resposta?.anotarNoTeste(corpo, texto);
  }

  /** O chamado do caminho de falha (o nó "Falha: chama a equipe"). */
  chamarAEquipe(c: ConversaDaFerramenta, corpo: Record<string, unknown>) {
    return this.cardapioPublico.atendimento(c.cardapioToken, corpo, this.segredo(), c.ficha || undefined);
  }

  // ───────────────────────────── as ferramentas da IA ─────────────────────────────

  /**
   * Roda UMA ferramenta pedida pela IA. Nunca lança: a recusa da rota (4xx/5xx) e o erro inesperado voltam como `ok: false`
   * com a mensagem — a IA explica ao cliente ou tenta outro caminho, como fazia com o erro do nó HTTP do n8n.
   */
  async executar(nome: unknown, entrada: unknown, c: ConversaDaFerramenta): Promise<FeitoDaFerramenta> {
    if (!NOMES_DAS_FERRAMENTAS.has(String(nome))) return { ok: false, dados: { erro: `Ferramenta desconhecida: use só as da lista.` } };
    // F2a da Q9: cada canal só roda a lista dele — no chat do iFood e da 99, as do chat; os recados (à entrega e à cozinha), só no
    // chat. A IA recebe só a lista do canal; isto segura o nome que chegou por outro caminho.
    const noChat = ehChaveDoChat(c.instancia);
    if (noChat ? !NOMES_DO_CHAT.has(String(nome)) : NOMES_SO_DO_CHAT.has(String(nome)))
      return { ok: false, dados: { erro: 'Esta ferramenta não serve nesta conversa: use só as da lista.' } };
    const p = pedidoDaFerramenta(nome, entrada, c);
    if (!p) return { ok: false, dados: { erro: 'Ferramenta desconhecida: use só as da lista.' } };
    const s = this.segredo();
    const ficha = c.ficha || undefined;
    try {
      let dados: unknown;
      switch (p.rota) {
        case 'loja':
          dados = await this.consultas.loja(
            p.query.instancia || undefined,
            p.query.phoneNumberId || undefined,
            undefined,
            s,
            p.query.bandeira || undefined,
            p.query.aplicativo || undefined,
          );
          break;
        case 'cardapio':
          dados = await this.consultas.cardapioBusca(p.query.busca, p.query.instancia || undefined, p.query.phoneNumberId || undefined, undefined, s);
          break;
        case 'taxa':
          dados = await this.consultas.taxa(
            p.query.bairro,
            p.query.instancia || undefined,
            p.query.phoneNumberId || undefined,
            undefined,
            s,
            p.query.rua,
            p.query.numero,
            p.query.localizacao,
          );
          break;
        case 'pedidos':
          dados = await this.whatsapp.pedidosBot(
            p.query.instancia,
            '',
            p.query.telefone,
            p.query.phoneNumberId,
            s,
            ficha,
            p.query.numero,
            p.query.nome,
            p.query.nomeDoPerfil,
            p.query.telefoneDoPedido,
            p.query.produto,
            p.query.valorTotal,
          );
          break;
        case 'link':
          dados = await this.cliente.criarLink(c.cardapioToken, p.corpo, s);
          break;
        case 'atendimento':
          dados = await this.cardapioPublico.atendimento(c.cardapioToken, p.corpo, s, ficha);
          if (p.corpo.tipo === 'erro') {
            // ERR-2133: "item faltando" de um pedido que ainda está na loja. A equipe já foi chamada; o aviso conserta o que ele ouve.
            const lista = await Promise.resolve(this.whatsapp.pedidosBot(c.instancia, '', c.de, c.phoneNumberId, s, ficha)).catch(() => null);
            const aviso = avisoDoPedidoQueNaoSaiu(lista, p.corpo.pedidoNumero);
            if (aviso) dados = { ...(dados as any), atencao: aviso };
          }
          break;
        case 'ver_pedido':
          dados = await this.pedido.ver(p.query, s, ficha);
          break;
        case 'promocoes':
          dados = await this.pedido.promocoes(p.query, s, ficha);
          break;
        case 'itens':
          dados = await this.pedido.itens(p.corpo, p.query, s, ficha);
          break;
        case 'entrega':
          dados = await this.pedido.entrega(p.corpo, p.query, s, ficha);
          break;
        case 'nome':
          dados = await this.pedido.nome(p.corpo, p.query, s, ficha);
          break;
        case 'pagamento':
          dados = await this.pedido.pagamento(p.corpo, p.query, s, ficha);
          break;
        case 'registrar':
          dados = await this.pedido.registrar(p.corpo, p.query, s, ficha);
          break;
        case 'cancelar':
          dados = await this.pedido.cancelar(p.corpo, p.query, s, ficha);
          break;
        case 'recado':
          dados = await this.pedido.recadoDaEntrega(p.corpo, p.query, s);
          break;
        case 'recado_da_cozinha':
          dados = await this.pedido.recadoDaCozinha(p.corpo, p.query, s);
          break;
        case 'resumo':
          dados = await this.pedido.resumo(p.corpo, p.query, s, ficha);
          break;
        case 'pre_entrevista': {
          // O serviço confere a ficha da conversa (V79) e nunca lança; o que não dá volta com a orientação (o link ou o recado).
          const r = this.preEntrevista
            ? await this.preEntrevista.iniciar({ instancia: c.instancia, phoneNumberId: c.phoneNumberId, de: c.de, ficha: c.ficha })
            : {
                ok: false as const,
                motivo: 'indisponivel',
                orientacao: 'A pré-entrevista não está disponível agora. Deixe o RECADO PARA O RESPONSÁVEL da vaga (chamar_atendente com tipo = vaga).',
              };
          dados = r.ok ? { ok: true, jaMandou: r.jaMandou, orientacao: ORIENTACAO_JA_MANDOU } : r;
          break;
        }
        case 'dados_do_cliente': {
          // O serviço confere a ficha (V79) e nunca lança. O link é o do cardápio da loja: o personalizado cria cadastro para quem não tem.
          const r = this.pedidoDosDados
            ? await this.pedidoDosDados.pedir({ instancia: c.instancia, phoneNumberId: c.phoneNumberId, de: c.de, nome: c.nome, ficha: c.ficha }, p.corpo)
            : semAnotar('indisponivel');
          dados = r.oferece === 'cardapio' ? { ...r, link: linkDoCardapioDaLoja(c.cardapioToken) } : r;
          break;
        }
      }
      return { ok: true, dados: dados ?? {} };
    } catch (e: any) {
      if (e instanceof HttpException) {
        const r: any = e.getResponse();
        const mensagem = typeof r === 'string' ? r : (r?.message ?? e.message);
        return { ok: false, dados: { erro: Array.isArray(mensagem) ? mensagem.join('; ') : String(mensagem), status: e.getStatus(), ...(r?.motivo ? { motivo: r.motivo } : {}) } };
      }
      // V11: o 5xx inesperado fica no log (sem o que o cliente escreveu); a IA recebe uma frase.
      this.logger.error(`ferramenta ${String(nome)} falhou: ${e?.message ?? e}`);
      return { ok: false, dados: { erro: 'O sistema não respondeu agora. Tente outro caminho ou chame a equipe.' } };
    }
  }
}
