import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehServidorLocal } from '../../common/modo';
import { entregadorUsaOAppNoTurno } from '../../common/app-do-entregador';
import {
  anotarOAvisoDaVez,
  encerrarQuemNaoEspera,
  estaNaVez,
  limparRegistrosDaVez,
  pegarOAvisoDaVez,
  quemChegouAVez,
  temRegistroDaVez,
} from '../delivery/vez-do-cliente';
import { localInformado, longeDoEndereco, textoDeLonge } from './local-da-entrega';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { createHash } from 'crypto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pedidoExterno } from '../../db/schema';
import { AuthUser } from '../../auth/auth-user';
import { DeliveryService } from '../delivery/delivery.service';
import { aceiteJaAvisado } from '../delivery/pedido-envio';
import { AcertoEntregadorService } from '../delivery/acerto-entregador.service';
import { OfertaAoPrestadorService } from '../delivery/oferta-ao-prestador.service';
import { ClienteService } from '../cliente/cliente.service';
import { PedidoTravaService, pedidoSemTravaSql } from '../pedido-trava/pedido-trava.service';
import { CODIGO_PEDIDO_EM_ALTERACAO } from '../pedido-trava/pedido-trava';
import { geocode, montarEndereco } from '../../common/geocode';
import { coordenadaDoCadastro, pontoDaLoja } from '../../common/ponto-da-loja';
import { calcularCobranca } from './cobranca';
import { hojeISO } from '../../common/data';
import { sqlUnidade } from '../../common/filtro-unidade';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { avisarEntregadorDoCancelado } from '../../common/cancelamento-pelo-cliente';
import {
  SEM_LOGISTICA_DO_CANAL,
  codigoOffline99,
  ehCanalComCodigo,
  entrega99,
  modoEntrega,
  nomeDoCanal,
} from './modo-entrega';
import { centroDaLoja, consultarAoVivo } from '../delivery/entregadores-ao-vivo';
import { consultarFila } from '../delivery/fila-entregadores';
import { PREFIXO_DA_RESPOSTA } from '../whatsapp/resposta-ao-sem-contato';
import { posicaoDaPlataforma } from './posicao-da-plataforma';
import { METROS_PARA_CONSULTAR_A_ROTA, METROS_POR_MINUTO, ehEnderecoDePredio, lerMinutosDaPortaria } from '../../common/aviso-da-portaria';
import { AvisosDoChatService } from '../ponte-chat/avisos-do-chat.service';
import { ligacaoDoPedido } from './ligacao';
import { corridaDoPedido, pedidosQueVoltaram } from '../entregador-de-fora/corrida-do-pedido.leitura';
import { ChatDoEntregadorService } from './chat-do-entregador.service';
import {
  CODIGO_PRESTADOR_ESCOLHE,
  ehPrestador,
  MODELO_DO_PRESTADOR,
  MSG_PRESTADOR_SO_POR_ENTREGA,
  msgPrestadorEscolhe,
} from '../../common/prestador';
import {
  conferirNota,
  entregasSemAcerto,
  entregasUmaAUma,
  inicioDoAberto,
  ligarNotaAoPagamento,
  notaDoPagamento,
  notasEmEspera,
  perfilQueVale,
  quantasANotaCobre,
  semNfse,
  type Janela,
  type PerfilDePagamento,
} from './pagamento-do-prestador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// App do Entregador. Auth reusa o login de colaborador (JWT já traz nome/função/
// permissões). Sempre por tenant; reusa a lógica de despacho do DeliveryService.
@Injectable()
export class EntregadorService implements OnModuleInit {
  private readonly logger = new Logger('Entregador');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly delivery: DeliveryService,
    private readonly cliente: ClienteService,
    // A entrega sem código que não deu para conferir pelo local fica na auditoria. Opcional: os testes montam sem ela.
    @Optional() private readonly auditoria?: AuditoriaService,
    // O "o entregador está chegando" no chat do iFood e da 99, pela ponte (parte A2). Opcional: os testes montam sem ela.
    @Optional() private readonly avisosDoChat?: AvisosDoChatService,
    // "O cliente respondeu no chat" na lista do app (09/11/2026). Opcional: os testes montam sem ele.
    @Optional() private readonly chat?: ChatDoEntregadorService,
    // A trava do pedido enquanto o cliente altera (mig 517): o pedido travado não sai pelo app. Opcional como as de cima.
    @Optional() private readonly travas?: PedidoTravaService,
    // O que cada entregador tem em aberto com a loja, no fechamento do pagamento (AE-10). Opcional como as de cima: sem ele, o
    // fechamento sai sem a coluna (`emAberto: null` — a tela diz que não leu).
    @Optional() private readonly acerto?: AcertoEntregadorService,
    // O MEI prestador (frente 5 da contratação): fica disponível e aceita a oferta, não entra na fila. Opcional como as de cima.
    @Optional() private readonly ofertas?: OfertaAoPrestadorService,
  ) {}

  /** O entregador do token é MEI prestador? A fila, o "Procurar pedido" e a "próxima saída" não valem para ele (CI-10). */
  private async ehPrestadorNoApp(user: AuthUser): Promise<boolean> {
    return !!(await this.ofertas?.prestadorDoApp(user));
  }

  /** O MEI não puxa pedido da fila: a loja oferece e ele escolhe, ou ele lê o QR do cupom. */
  private async recusarFilaAoPrestador(user: AuthUser): Promise<void> {
    if (await this.ehPrestadorNoApp(user))
      throw new BadRequestException({ code: CODIGO_PRESTADOR_ESCOLHE, message: msgPrestadorEscolhe(user.nome) });
  }

  /** A recusa do `avancar` pela trava do pedido (mig 517)? O pedido fica fora da saída (não vai ao roteiro). */
  private static recusouPelaTrava(e: unknown): boolean {
    return e instanceof HttpException && (e.getResponse() as any)?.code === CODIGO_PEDIDO_EM_ALTERACAO;
  }

  /** Solta a reserva do pedido travado: volta para a fila de prontos quando o cliente terminar a mudança. */
  private async soltarReserva(tenantId: string, pedidoId: string): Promise<void> {
    await this.db.execute(sql`
      update pedido_externo set entregador_id = null, entregador_nome = null, reservado_em = null
       where id = ${pedidoId} and tenant_id = ${tenantId} and status = 'pronto' and saida_id is null`);
  }

  /** O ajuste "Falar com o cliente da 99 pelo WhatsApp" (mig 388); na dúvida, desligado. Nunca rejeita. */
  private async cliente99(tenantId: string): Promise<boolean> {
    try {
      return (await this.delivery?.cliente99Ligado?.(tenantId)) === true;
    } catch {
      return false;
    }
  }

  // A previsão de chegada do "saiu para entrega" (Onda 0, 01/11/2026): o aviso mora no DeliveryService e a conta, aqui
  // (a mesma do rastreio). Este serviço já depende daquele; o contrário seria circular — então entrega a função a ele.
  onModuleInit(): void {
    this.delivery?.definirPrevisaoDeChegada?.((tenantId, pedidoId) => this.previsaoDeChegadaMin(tenantId, pedidoId));
  }

  /**
   * Minutos até o entregador chegar a este pedido — a mesma conta da página de rastreio: a posição AO VIVO dele (GPS dos
   * últimos 10 min) e o roteiro até esta parada; sem roteiro, direto ao endereço. OSRM; sem ele, a distância reta a
   * 25 km/h. null = não dá para prever (sem entregador, sem GPS ao vivo, endereço sem coordenadas).
   */
  async previsaoDeChegadaMin(tenantId: string, pedidoId: string): Promise<number | null> {
    const r: any = await this.db.execute(sql`select * from pedido_externo where tenant_id = ${tenantId}::uuid and id = ${pedidoId}::uuid`);
    const ped = (r?.rows ?? r ?? [])[0];
    if (!ped || ped.status !== 'despachado' || !ped.entregador_id) return null;
    // A VEZ DO CLIENTE (07/12/2026, `vez-do-cliente.ts`): com outra entrega do entregador antes desta, não há previsão — nem no
    // aviso, nem no atendente, nem no chat do iFood e da 99. Ela vem quando ele estiver vindo até este cliente.
    if (!(await estaNaVez(this.db, tenantId, pedidoId))) return null;
    const loc: any = await this.db.execute(sql`
      select lat, lng from entregador_posicao
       where colaborador_id = ${ped.entregador_id} and atualizado_em >= now() - interval '10 minutes'`);
    const l = (loc?.rows ?? loc ?? [])[0];
    if (!l || l.lat == null || l.lng == null) return null;
    const pos = { lat: Number(l.lat), lng: Number(l.lng) };
    if (ped.saida_id && ped.ordem_parada != null) return this.etaAcumulado(tenantId, ped, pos);
    const destino = await this.coordDoPedido(tenantId, ped);
    if (!destino) return null;
    const osrm = await this.duracaoRotaOsrm([pos, destino]);
    if (osrm != null) return osrm;
    const dist = this.distanciaM(pos.lat, pos.lng, destino.lat, destino.lng);
    return dist > 0 ? Math.max(1, Math.round(dist / (25000 / 60))) : null;
  }

  private ehEntregador(user: AuthUser): boolean {
    return /entregador/i.test(user.funcaoNome ?? '');
  }

  // O QR do cupom leva {base}/e/{token}; o app pode mandar a URL inteira ou só o token.
  private tokenDe(codigo: string): string {
    const s = String(codigo ?? '').trim();
    const m = s.match(/\/e\/([a-z0-9]+)/i);
    return (m ? m[1] : s).replace(/[^a-z0-9]/gi, '');
  }

  /**
   * O pedido como o app vê. `ctx.cliente99` = o ajuste "Falar com o cliente da 99 pelo WhatsApp" (mig 388), lido uma vez
   * por chamada por quem monta a lista. O que o app faz com o cliente vem decidido daqui (09/11/2026):
   *  • `ligacao` — como discar (iFood: a central e o localizador; os demais: o celular, com "+" quando tem DDI);
   *  • `chatDaPlataforma` — o pedido tem o chat do iFood/99 (entrega da loja): o app mostra "Chat com o cliente";
   *  • `whatsappCliente` — "Não consigo falar" e "Compartilhar minha posição" pelo WhatsApp da loja valem para ele.
   */
  private resumo(p: any, ctx: { cliente99: boolean } = { cliente99: false }) {
    const modo = modoEntrega(p);
    return {
      id: p.id,
      numero: p.numero,
      displayId: p.displayId,
      canal: p.canal,
      cliente: p.clienteNome,
      telefone: p.clienteTelefone,
      endereco:
        [p.endereco, p.enderecoNumero, p.enderecoBairro, p.enderecoReferencia]
          .filter(Boolean)
          .join(', ') || null,
      itens: p.itens ?? [],
      // A observação GERAL do pedido (mig 346): "interfone ruim, ligar ao chegar" — separada do endereço, que é o que
      // o "Ver rota" usa.
      observacao: p.observacao ?? null,
      total: Number(p.total) || 0,
      taxaEntrega: Number(p.taxaEntrega) || 0, // taxa da entrega (compõe os ganhos do entregador)
      pago: p.pago,
      formaPagamento: p.formaPagamento,
      // O que cobrar na porta (aReceber/troco/formas) — ver `calcularCobranca`.
      ...calcularCobranca(p),
      status: p.status,
      ...this.regraDoCodigo(p),
      ligacao: ligacaoDoPedido(p),
      chatDaPlataforma: modo === 'propria_canal' && (p.canal === 'ifood' || p.canal === '99food'),
      whatsappCliente: modo !== 'retirada' && DeliveryService.podeFalarPeloWhatsapp(p, ctx.cliente99),
      // O link público do acompanhamento (/r/). Na 99, quem fala com o cliente pelo WhatsApp é o ENTREGADOR, do celular
      // dele — a loja trata pelo chat e pelo Atendimento (o dono, 10/11/2026): o app manda o link com o texto pronto.
      rastreioUrl: modo !== 'retirada' && p.rastreioToken ? `${this.basePublica()}/r/${p.rastreioToken}` : null,
      raw: p.raw ?? null, // app antigo (<= 0.1.0+15) detecta a entrega própria de marketplace por aqui
    };
  }

  /**
   * Como o pedido se conclui na porta — decidido AQUI (`modoEntrega`), o app só obedece:
   *  • `precisaCodigo` — o app exige o código antes de concluir;
   *  • `codigoDoCanal` — 'ifood' | '99food' quando o código é o que o CLIENTE recebeu do canal
   *    (conferido na API dele); null quando é o código de 4 dígitos do Regem;
   *  • `conferencia` — onde o código é conferido: 'hash' (no aparelho, sem internet — código do
   *    Regem), 'online' (iFood e 99: com internet, na API do canal), null (sem código). A 99 deixou de
   *    ser 'depois' (guardar qualquer código e conferir ao voltar o sinal) em 10/11/2026: o entregador
   *    saía do local com o código errado (ERR-427) — app antigo passa a tratar a 99 como só online;
   *  • `codigoOffline` — só na 99: `{ hash }` dos 4 últimos números do telefone do cliente (o código da
   *    99 hoje — `codigoOffline99`). O app novo, SEM sinal, guarda só o código que bate com ele; com sinal,
   *    manda à 99 de qualquer jeito (ela decide);
   *  • `codigoEntregaHash` — SHA-256 do código do Regem; NUNCA o código em texto;
   *  • `entrega99` — localizador + página da 99 (plano B quando a conferência pelo Regem falha).
   */
  private regraDoCodigo(p: any) {
    const modo = modoEntrega(p);
    const doCanal = modo === 'propria_canal' && ehCanalComCodigo(p.canal) ? String(p.canal) : null;
    const doRegem = modo === 'propria_loja' && !!p.codigoEntrega;
    return {
      modoEntrega: modo,
      precisaCodigo: !!doCanal || doRegem,
      codigoDoCanal: doCanal,
      conferencia: doCanal ? 'online' : doRegem ? 'hash' : null,
      codigoOffline: doCanal === '99food' ? codigoOffline99(p) : null,
      codigoEntregaHash: doRegem ? createHash('sha256').update(String(p.codigoEntrega)).digest('hex') : null,
      entrega99: doCanal === '99food' ? entrega99(p.raw) : null,
    };
  }

  // ===== E0 =====
  async perfil(user: AuthUser) {
    const funcao = user.funcaoNome ?? '';
    const p: any = user.permissoes ?? {};
    return {
      nome: user.nome ?? null,
      funcao,
      ehEntregador: this.ehEntregador(user),
      // O MEI prestador: o app mostra "Disponível para pedidos" e as ofertas, no lugar da fila.
      prestador: await this.ehPrestadorNoApp(user),
      permissoes: {
        pedidos: !!p.entregador_pedidos,
        taxas: !!p.entregador_taxas,
        ganhos: !!p.entregador_ganhos,
        tempo: !!p.entregador_tempo,
        relatorio: !!p.entregador_relatorio,
        tipos: !!p.entregador_tipos,
      },
    };
  }

  async registrarDispositivo(
    tenantId: string,
    colaboradorId: string,
    fcmToken: string,
    plataforma?: string,
  ) {
    const tok = String(fcmToken ?? '').trim();
    if (!tok) return { ok: false };
    await this.db.execute(sql`
      insert into entregador_dispositivo (tenant_id, colaborador_id, fcm_token, plataforma)
      values (${tenantId}, ${colaboradorId}, ${tok}, ${plataforma ?? null})
      on conflict (colaborador_id, fcm_token)
      do update set atualizado_em = now(), plataforma = excluded.plataforma`);
    return { ok: true };
  }

  // ===== E1 — scan (assumir pedido) / meus pedidos / finalizar =====
  // Escaneia o QR do cupom → assume o pedido (status "em rota"), atrelado a quem
  // escaneou. Escopo por tenant (não assume pedido de outra loja).
  async scan(user: AuthUser, codigo: string) {
    if (!this.ehEntregador(user))
      throw new ForbiddenException('Apenas entregadores podem escanear pedidos.');
    const token = this.tokenDe(codigo);
    if (!token) throw new BadRequestException('Código inválido.');
    const [ped] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, user.tenantId), eq(pedidoExterno.despachoToken, token)));
    if (!ped) throw new NotFoundException('Pedido não encontrado nesta loja.');
    // Quem entrega é o entregador do iFood/99: a loja não despacha, e o canal conclui sozinho.
    if (modoEntrega(ped) === 'logistica_canal')
      throw new BadRequestException(
        `Este pedido é entregue pelo entregador do ${nomeDoCanal(ped.canal)} — ele não sai com você.`,
      );
    const ctx = { cliente99: ped.canal === '99food' && (await this.cliente99(user.tenantId)) };
    if (['despachado', 'entregue', 'concluido'].includes(String(ped.status))) {
      return { ok: true, jaFeito: true, pedido: this.resumo(ped, ctx) };
    }
    if (ped.status === 'cancelado') throw new BadRequestException('Pedido cancelado.');
    if (ped.status !== 'pronto')
      throw new BadRequestException('O pedido ainda não está pronto para sair.');
    // A trava do pedido enquanto o cliente altera (mig 517, TR-2): nem reserva nem despacha.
    await this.travas?.exigirSemTrava(user.tenantId, ped.id);
    // Modo carrinho (Frente 2): se é a MINHA vez de puxar (1º da fila), o scan RESERVA o pedido
    // no batch em vez de despachar — acumula e depois "Iniciar entrega(s)". Sem trava de nº: o
    // lote/entregador é alvo ideal, não teto (posso escanear mais que o lote). Fora da fila (app
    // sem fila, ou não é a minha vez) → despacha na hora (retrocompatível com o app instalado).
    const est: any = await this.estadoFila(user).catch(() => ({ botao: 'entrar_fila' }));
    if (est.botao === 'procurar' || est.botao === 'iniciar') {
      await this.db.execute(sql`
        update pedido_externo
          set entregador_id = ${user.colaboradorId}, entregador_nome = ${user.nome ?? 'Entregador'},
              reservado_em = coalesce(reservado_em, now())
        where id = ${ped.id} and tenant_id = ${user.tenantId} and status = 'pronto'
          and saida_id is null and (reservado_em is null or entregador_id = ${user.colaboradorId})`);
      const [res] = await this.db.select().from(pedidoExterno).where(eq(pedidoExterno.id, ped.id));
      return { ok: true, reservado: true, modo: 'carrinho', pedido: this.resumo(res ?? ped, ctx) };
    }
    await this.delivery.avancar(user.tenantId, ped.id, {
      entregadorId: user.colaboradorId,
      entregadorNome: user.nome ?? 'Entregador',
      // Só despacha o pedido PRONTO (07/12/2026): sem a etapa, o segundo toque no mesmo QR (ou outro entregador ao mesmo
      // tempo) relia o pedido já em rota e o CONCLUÍA — sem o código do cliente. Com ela, o já despachado volta como está.
      de: 'pronto',
      oPrestadorEscolheu: true, // ele mesmo leu o QR, com o login dele: o MEI também sai por aqui
    });
    const [atual] = await this.db.select().from(pedidoExterno).where(eq(pedidoExterno.id, ped.id));
    return { ok: true, pedido: this.resumo(atual ?? ped, ctx) };
  }

  /**
   * O ajuste da 99, as últimas falas do cliente no chat e a logo da loja, para montar uma lista de pedidos (uma leitura de
   * cada). `logo(p)` = a logo da loja do pedido (a da loja; senão a da empresa) — só no pedido do canal do Regem: a lista
   * do app mostra a logo do canal de cada pedido, e o do cardápio leva a da loja (sem logo cadastrada, o app usa a do
   * Regem — pedido do dono, 09/11/2026).
   */
  private async contextoDaLista(tenantId: string, rows: { id: string; canal: unknown; unidadeId?: string | null }[]) {
    const doRegem = rows.some((p) => DeliveryService.podeAvisarPeloWhatsapp(p.canal));
    const [cliente99, chat, logos] = await Promise.all([
      rows.some((p) => p.canal === '99food') ? this.cliente99(tenantId) : Promise.resolve(false),
      this.chat ? this.chat.ultimasDoCliente(tenantId, rows).catch(() => new Map<string, { texto: string; em: string }>()) : Promise.resolve(new Map<string, { texto: string; em: string }>()),
      doRegem
        ? this.db
            .execute(sql`select unidade_id, logo_ref from cardapio_config where tenant_id = ${tenantId}::uuid and coalesce(logo_ref, '') <> ''`)
            .then((r: any) => (r?.rows ?? r ?? []) as { unidade_id: string | null; logo_ref: string }[])
            .catch(() => [] as { unidade_id: string | null; logo_ref: string }[])
        : Promise.resolve([] as { unidade_id: string | null; logo_ref: string }[]),
    ]);
    const daEmpresa = logos.find((l) => !l.unidade_id)?.logo_ref ?? logos[0]?.logo_ref ?? null;
    const logo = (p: { canal: unknown; unidadeId?: string | null }): string | null => {
      if (!DeliveryService.podeAvisarPeloWhatsapp(p.canal)) return null;
      const url = logos.find((l) => l.unidade_id && l.unidade_id === p.unidadeId)?.logo_ref ?? daEmpresa;
      return url && /^https:\/\//i.test(url) ? url : null;
    };
    return { ctx: { cliente99 }, chat, logo };
  }

  /**
   * Os pedidos como o app vê (o mesmo resumo da lista), por id — para os avisos do atendimento, que podem ser de pedido já
   * entregue (fora da lista "em rota"). Só da empresa de quem pede.
   */
  async resumosDosPedidos(tenantId: string, ids: string[]): Promise<Map<string, any>> {
    const mapa = new Map<string, any>();
    if (!ids.length) return mapa;
    const rows = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), inArray(pedidoExterno.id, ids)));
    const { ctx, chat, logo } = await this.contextoDaLista(tenantId, rows);
    for (const p of rows) mapa.set(p.id, { ...this.resumo(p, ctx), ultimaNoChat: chat.get(p.id) ?? null, logoDaLoja: logo(p) });
    return mapa;
  }

  /**
   * "MINHAS ENTREGAS" (pedido do dono, 10/11/2026: "clicando em meus ganhos, abre o relatório das entregas do turno"): as
   * entregas que compõem o cartão "Meus ganhos" — o MESMO filtro de `ganhos` (o período da loja, as entregas ainda não
   * acertadas, entregue ou concluído) —, uma a uma, da mais nova à mais antiga, com o canal, o código, a hora e a taxa. A
   * soma vem de `ganhos` (o app mostra os dois juntos). Até 300 por período.
   */
  async entregas(user: AuthUser) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const cfg = await this.perfilDeEntregador(user.tenantId, user.colaboradorId);
    const { inicio, fim } = await this.janelaDe(this.db, user.tenantId, user.colaboradorId, cfg, false);
    const r: any = await this.db.execute(sql`
      select p.id, p.numero, p.display_id, p.canal, p.cliente_nome, p.endereco_bairro, p.status, p.unidade_id,
             coalesce(p.entregue_em, p.concluido_em) as entregue_em, p.despachado_em,
             coalesce(round(coalesce(p.taxa_entrega, 0) * 100), 0)::bigint as taxa_centavos
        from pedido_externo p
       where p.tenant_id = ${user.tenantId}
         and p.entregador_id = ${user.colaboradorId}
         and p.entregador_fechamento_id is null
         and p.status in ('entregue', 'concluido')
         and (coalesce(p.concluido_em, p.entregue_em) at time zone 'America/Sao_Paulo')::date
             between ${inicio}::date and ${fim}::date
       order by coalesce(p.entregue_em, p.concluido_em) desc nulls last
       limit 300`);
    const rows = (r?.rows ?? r ?? []) as any[];
    const { logo } = await this.contextoDaLista(
      user.tenantId,
      rows.map((x) => ({ id: String(x.id), canal: x.canal, unidadeId: x.unidade_id ?? null })),
    );
    return {
      periodicidade: cfg.periodicidade ?? 'dia',
      periodo: { inicio, fim },
      entregas: rows.map((x) => ({
        id: String(x.id),
        numero: x.numero,
        displayId: x.display_id ?? null,
        canal: x.canal,
        cliente: x.cliente_nome ?? null,
        bairro: x.endereco_bairro ?? null,
        // 'entregue' = confirmada no app, esperando a conferência do atendente; 'concluido' = conferida
        status: String(x.status),
        entregueEm: x.entregue_em ? new Date(x.entregue_em).toISOString() : null,
        saiuEm: x.despachado_em ? new Date(x.despachado_em).toISOString() : null,
        taxaCentavos: Number(x.taxa_centavos ?? 0),
        logoDaLoja: logo({ canal: x.canal, unidadeId: x.unidade_id ?? null }),
      })),
    };
  }

  // Meus pedidos em rota (despachado, atrelados a mim).
  async pedidos(user: AuthUser) {
    if (!this.ehEntregador(user)) return [];
    const rows = await this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, user.tenantId),
          eq(pedidoExterno.entregadorId, user.colaboradorId),
          eq(pedidoExterno.status, 'despachado'),
        ),
      )
      .orderBy(desc(pedidoExterno.despachadoEm));
    const respostas = await this.respostasDoCliente(user.tenantId, rows.map((p) => p.id));
    const { ctx, chat, logo } = await this.contextoDaLista(user.tenantId, rows);
    return rows.map((p) => ({
      ...this.resumo(p, ctx),
      respostaDoCliente: respostas.get(p.id) ?? null,
      // A última fala do cliente no chat do iFood/99: o app marca "o cliente escreveu" quando é nova para ele.
      ultimaNoChat: chat.get(p.id) ?? null,
      logoDaLoja: logo(p),
    }));
  }

  /**
   * O que o cliente respondeu ao "não consigo falar com o cliente" (Onda 0, 01/11/2026): o chamado urgente ABERTO do
   * pedido que a resposta abriu (`whatsapp/resposta-ao-sem-contato.ts`). Uma consulta para a lista toda. Cada resposta é
   * uma linha do chamado com o prefixo; outras linhas do chamado (outro assunto do mesmo cliente) não entram.
   */
  private async respostasDoCliente(tenantId: string, ids: string[]): Promise<Map<string, { texto: string; em: string }>> {
    const mapa = new Map<string, { texto: string; em: string }>();
    if (!ids.length) return mapa;
    const r: any = await this.db.execute(sql`
      select distinct on (pedido_id) pedido_id, mensagem, criado_em
        from atendimento_chamado
       where tenant_id = ${tenantId}::uuid
         and pedido_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
         and status = 'aberto'
         and position(${PREFIXO_DA_RESPOSTA} in coalesce(mensagem, '')) > 0
       order by pedido_id, criado_em desc`);
    for (const row of r?.rows ?? r ?? []) {
      const texto = String(row.mensagem ?? '')
        .split('\n')
        .filter((l: string) => l.startsWith(PREFIXO_DA_RESPOSTA))
        .map((l: string) => l.slice(PREFIXO_DA_RESPOSTA.length).trim())
        .filter(Boolean)
        .join('\n');
      if (texto) mapa.set(row.pedido_id, { texto, em: new Date(row.criado_em).toISOString() });
    }
    return mapa;
  }

  /** A resposta do cliente a UM pedido meu a caminho (o app consulta depois do "não consigo falar"). */
  async respostaDoCliente(user: AuthUser, id: string) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const [ped] = await this.db
      .select({ id: pedidoExterno.id, entregadorId: pedidoExterno.entregadorId })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, user.tenantId), eq(pedidoExterno.id, id)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.entregadorId !== user.colaboradorId) throw new ForbiddenException('Este pedido não está atribuído a você.');
    return { respostaDoCliente: (await this.respostasDoCliente(user.tenantId, [ped.id])).get(ped.id) ?? null };
  }

  // Finaliza a entrega. Com código (marketplace de entrega própria) valida no canal;
  // sem código, conclui direto (cardápio nativo). Reusa a lógica do DeliveryService.
  async finalizar(user: AuthUser, id: string, codigo?: string, local?: unknown) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const cod = String(codigo ?? '').trim();
    // Carrega o que decide a regra do código (escopo tenant).
    const [ped] = await this.db
      .select({
        canal: pedidoExterno.canal,
        tipo: pedidoExterno.tipo,
        raw: pedidoExterno.raw,
        codigoEntrega: pedidoExterno.codigoEntrega,
        status: pedidoExterno.status,
      })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, user.tenantId), eq(pedidoExterno.id, id)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    // A loja cancelou o pedido com ele no roteiro (ERR-338): não há o que entregar — o roteiro anda, sem erro.
    if (ped.status === 'cancelado') {
      await this.avancarSaida(user.tenantId, id, { peloEntregador: true }).catch(() => {});
      return { ok: true, valid: true, cancelado: true, msg: 'Este pedido foi cancelado pela loja e saiu do seu roteiro.' };
    }
    const modo = modoEntrega(ped);
    if (modo === 'logistica_canal')
      throw new BadRequestException(
        `Este pedido é entregue pelo entregador do ${nomeDoCanal(ped.canal)} — ele conclui sozinho quando entregar.`,
      );
    // Entrega própria de iFood/99: o código é o que o CLIENTE recebeu do canal, conferido na API
    // dele. Nunca cai no código de 4 dígitos do Regem (que todo pedido tem por padrão, mig 209, e
    // o cliente do marketplace nunca recebeu — era o que travava o entregador).
    if (modo === 'propria_canal') {
      if (!cod) throw new BadRequestException(`Digite o código de entrega do ${nomeDoCanal(ped.canal)} que o cliente recebeu.`);
      const r: any = await this.delivery.confirmarEntregaComCodigo(user.tenantId, user.colaboradorId, id, cod);
      if (r?.valid) await this.avancarSaida(user.tenantId, id, { peloEntregador: true }).catch(() => {}); // dispara a próxima parada
      return r;
    }
    // Entrega própria (cardápio/local) com código de 4 díg.: exige e valida o código do
    // cliente (aleatório, gerado na criação) antes de marcar entregue.
    if (modo === 'propria_loja' && ped.codigoEntrega) {
      if (!cod) throw new BadRequestException('Digite o código de entrega do cliente.');
      if (cod !== String(ped.codigoEntrega))
        return { ok: false, valid: false, msg: 'Código inválido — confira com o cliente.' };
    }
    // Entrega própria SEM código (a loja desligou o código, mig 348): o "entregue" só vale perto do endereço. Só no
    // pedido a caminho — o reenvio da fila sem internet de um pedido já entregue não é conferido de novo.
    if (modo === 'propria_loja' && !ped.codigoEntrega && ped.status === 'despachado')
      await this.conferirLocalDaEntrega(user, id, local);
    // Marca ENTREGUE (aguarda a conferência do atendente no Painel, que finaliza → concluído).
    await this.delivery.marcarEntregue(user.tenantId, user.colaboradorId, id);
    // Regra do usuário: só agora (parada entregue) o cliente da PRÓXIMA parada recebe o link.
    await this.avancarSaida(user.tenantId, id, { peloEntregador: true }).catch(() => {});
    return { ok: true, valid: true };
  }

  /**
   * O "Entregue" do pedido sem código: a posição do toque (o app manda; a fila sem internet guarda a do toque) tem de
   * estar perto do endereço do pedido (`local-da-entrega.ts`). Longe: recusa com a distância. Sem posição (app antigo,
   * GPS desligado) ou endereço sem coordenadas: vale como antes, e fica na auditoria que não deu para conferir.
   */
  private async conferirLocalDaEntrega(user: AuthUser, id: string, local: unknown): Promise<void> {
    const pos = localInformado(local);
    const r: any = await this.db.execute(sql`select * from pedido_externo where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid`);
    const p = (r?.rows ?? r ?? [])[0];
    const destino = pos && p ? await this.coordDoPedido(user.tenantId, p).catch(() => null) : null;
    if (pos && destino) {
      const dist = this.distanciaM(pos.lat, pos.lng, destino.lat, destino.lng);
      if (longeDoEndereco(dist, pos.precisao)) throw new BadRequestException(textoDeLonge(dist));
      return;
    }
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      unidadeId: p?.unidade_id ?? null,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'delivery',
      acao: 'entregue_sem_conferir_local',
      entidadeTipo: 'pedido_externo',
      entidadeId: id,
      detalhe: { motivo: pos ? 'o endereço do pedido não tem coordenadas' : 'o app não mandou a posição' },
      origem: 'app_entregador',
    });
  }

  // ===== FILA DE ENTREGADORES (Frente 2) — por unidade =====
  // Raio (m) da loja p/ "entrar na fila". 150m: o GPS erra ~10-25m; 10m (pedido do gestor) era
  // inviável — o entregador na porta lê 15-20m e nunca entraria. Objetivo (estar na loja, não a
  // km) preservado. Ajustável aqui.
  private static readonly FILA_RAIO_M = 150;

  private async unidadeDoEntregador(colaboradorId: string): Promise<string | null> {
    const r: any = await this.db.execute(
      sql`select unidade_id from colaborador where id = ${colaboradorId}`,
    );
    return (r.rows ?? r)[0]?.unidade_id ?? null;
  }

  // O endereço da loja no mapa pelo leitor comum (o mesmo do mapa ao vivo): vazio, metade ou 0,0 = sem endereço, e a cerca da
  // fila não confere o lugar. Antes, `Number(null)` virava 0 e a loja sem endereço recusava todo entregador (ERR-1782).
  private async coordsDaLoja(
    tenantId: string,
    unidadeId: string | null,
  ): Promise<{ lat: number; lng: number } | null> {
    return centroDaLoja(this.db, tenantId, unidadeId);
  }

  async entrarFila(user: AuthUser, lat: number, lng: number) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    // O app antigo do MEI: "Entrar na fila" = ficar disponível, de onde estiver (a cerca da loja vale só na retirada).
    if (await this.ehPrestadorNoApp(user)) {
      await this.ofertas!.ficarDisponivel(user, true);
      return this.estadoFila(user);
    }
    const unidadeId = await this.unidadeDoEntregador(user.colaboradorId);
    const loja = await this.coordsDaLoja(user.tenantId, unidadeId);
    const la = Number(lat), ln = Number(lng);
    // Geofence: precisa estar na loja. Sem coords da loja → não bloqueia (fail-open).
    if (loja && Number.isFinite(la) && Number.isFinite(ln)) {
      const dist = this.distanciaM(la, ln, loja.lat, loja.lng);
      if (dist > EntregadorService.FILA_RAIO_M)
        throw new BadRequestException(
          `Você precisa estar na loja para entrar na fila (você está a ~${Math.round(dist)}m).`,
        );
    }
    // Frente 3 — a volta à fila FECHA o ciclo anterior (saída em rota → concluída). O tempo de
    // ciclo (concluida_em − criado_em) ÷ nº de paradas = tempo médio por entrega no relatório.
    await this.db.execute(sql`
      update entregador_saida set status = 'concluida', concluida_em = coalesce(concluida_em, now())
      where tenant_id = ${user.tenantId} and colaborador_id = ${user.colaboradorId} and status <> 'concluida'`);
    await this.db.execute(sql`
      insert into entregador_fila (colaborador_id, tenant_id, unidade_id, status, entrou_em, atualizado_em)
      values (${user.colaboradorId}, ${user.tenantId}, ${unidadeId}, 'aguardando', now(), now())
      on conflict (colaborador_id) do update set
        status = 'aguardando', unidade_id = excluded.unidade_id,
        entrou_em = case when entregador_fila.status = 'aguardando' then entregador_fila.entrou_em else now() end,
        atualizado_em = now()`);
    return this.estadoFila(user);
  }

  async sairFila(user: AuthUser) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    if (await this.ehPrestadorNoApp(user)) {
      await this.ofertas!.ficarDisponivel(user, false);
      return { ok: true };
    }
    await this.db.execute(sql`delete from entregador_fila where colaborador_id = ${user.colaboradorId}`);
    // Solta o carrinho (reservas ainda não despachadas) ao sair da fila — não prende pedidos.
    await this.db.execute(sql`
      update pedido_externo set entregador_id = null, entregador_nome = null, reservado_em = null
      where tenant_id = ${user.tenantId} and entregador_id = ${user.colaboradorId}
        and status = 'pronto' and reservado_em is not null and saida_id is null`);
    return { ok: true };
  }

  // Estado do BOTÃO do app (máquina de estados): entrar_fila | na_fila | procurar | iniciar | em_entrega — e `prestador` no MEI, que
  // não tem fila nem posição: só se está disponível. As ofertas dele vêm em `GET /entregador/ofertas`.
  async estadoFila(user: AuthUser) {
    if (!this.ehEntregador(user)) return { botao: 'entrar_fila', naFila: false } as any;
    if (await this.ehPrestadorNoApp(user)) {
      const disponivel = await this.ofertas!.disponivel(user.tenantId, user.colaboradorId);
      return { botao: 'prestador', naFila: false, disponivel, status: null, posicao: null, reservados: 0, temSaida: false, prontosDisponiveis: 0 };
    }
    const unidadeId = await this.unidadeDoEntregador(user.colaboradorId);
    const max = Math.max(1, Number((await this.configPagamento(user.tenantId)).maxPedidosEntregador) || 1);
    const ativa = await this.saidaAtiva(user.tenantId, user.colaboradorId);
    const temSaida = !!ativa.saida;
    const rr: any = await this.db.execute(sql`
      select count(*)::int n from pedido_externo
      where tenant_id = ${user.tenantId} and entregador_id = ${user.colaboradorId}
        and status = 'pronto' and reservado_em is not null`);
    const reservados = Number((rr.rows ?? rr)[0]?.n ?? 0);
    const fr: any = await this.db.execute(
      sql`select status, entrou_em from entregador_fila where colaborador_id = ${user.colaboradorId}`,
    );
    const minha = (fr.rows ?? fr)[0];
    let posicao: number | null = null;
    if (minha && minha.status === 'aguardando') {
      const pr: any = await this.db.execute(sql`
        select count(*)::int + 1 as pos from entregador_fila
        where tenant_id = ${user.tenantId}
          and ${unidadeId ? sql`(unidade_id = ${unidadeId} or unidade_id is null)` : sql`unidade_id is null`}
          and status = 'aguardando' and entrou_em < ${minha.entrou_em}`);
      posicao = Number((pr.rows ?? pr)[0]?.pos ?? 1);
    }
    // Prontos livres p/ puxar (na minha unidade): dispara o alerta ao 1º da fila (Frente 2d).
    const pr2: any = await this.db.execute(sql`
      select count(*)::int n from pedido_externo
      where tenant_id = ${user.tenantId} and status = 'pronto' and tipo <> 'retirada'
        and entregador_id is null and reservado_em is null and saida_id is null
        and ${SEM_LOGISTICA_DO_CANAL}
        and ${pedidoSemTravaSql()}
        ${(await this.ofertas?.foraDasOfertas(user.tenantId)) ?? sql``}
        ${unidadeId ? sql`and (unidade_id = ${unidadeId} or unidade_id is null)` : sql``}`);
    const prontosDisponiveis = Number((pr2.rows ?? pr2)[0]?.n ?? 0);
    let botao: string;
    if (temSaida) botao = 'em_entrega';
    else if (reservados > 0) botao = 'iniciar';
    else if (minha && minha.status === 'aguardando') botao = posicao === 1 ? 'procurar' : 'na_fila';
    else botao = 'entrar_fila';
    return { botao, naFila: !!minha, status: minha?.status ?? null, posicao, reservados, maxPedidos: max, temSaida, prontosDisponiveis };
  }

  // "Procurar pedido": só o 1º da fila. Reserva até (max - reservados) pedidos PRONTOS livres
  // (entregador_id + reservado_em, status ainda 'pronto') — batch. Reserva atômica (skip locked).
  async procurarPedidos(user: AuthUser) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    await this.recusarFilaAoPrestador(user);
    const est: any = await this.estadoFila(user);
    if (est.botao !== 'procurar' && est.botao !== 'iniciar')
      throw new BadRequestException('Aguarde a sua vez na fila.');
    const faltam = Math.max(0, est.maxPedidos - est.reservados);
    if (faltam > 0) {
      const unidadeId = await this.unidadeDoEntregador(user.colaboradorId);
      await this.db.execute(sql`
        update pedido_externo
        set entregador_id = ${user.colaboradorId}, entregador_nome = ${user.nome ?? 'Entregador'}, reservado_em = now()
        where id in (
          select id from pedido_externo
          where tenant_id = ${user.tenantId} and status = 'pronto' and tipo <> 'retirada'
            and entregador_id is null and reservado_em is null and saida_id is null
            and ${SEM_LOGISTICA_DO_CANAL}
            and ${pedidoSemTravaSql()}
            ${(await this.ofertas?.foraDasOfertas(user.tenantId)) ?? sql``}
            ${unidadeId ? sql`and (unidade_id = ${unidadeId} or unidade_id is null)` : sql``}
          order by criado_em asc limit ${faltam}
          for update skip locked)`);
    }
    return this.estadoFila(user);
  }

  // "Iniciar entrega(s)": despacha o batch reservado + forma a saída (roteiriza) + AVISA o 1º
  // cliente + link, e tira o entregador da fila (em_entrega). É AQUI que o cliente é avisado.
  async iniciarEntregas(user: AuthUser) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    // Raw SQL (snake_case) — o roteirizar/coordDoPedido leem snake_case.
    // O reservado que o cliente está alterando (mig 517) não sai: a reserva solta e ele volta à fila quando a mudança acabar.
    const soltos: any = await this.db.execute(sql`
      update pedido_externo set entregador_id = null, entregador_nome = null, reservado_em = null
       where tenant_id = ${user.tenantId} and entregador_id = ${user.colaboradorId}
         and status = 'pronto' and reservado_em is not null and saida_id is null
         and not ${pedidoSemTravaSql()}
      returning id`);
    const rr: any = await this.db.execute(sql`
      select * from pedido_externo
      where tenant_id = ${user.tenantId} and entregador_id = ${user.colaboradorId}
        and status = 'pronto' and reservado_em is not null
      order by criado_em asc`);
    const reservados = rr.rows ?? rr;
    if (!reservados.length)
      throw new BadRequestException(
        (soltos.rows ?? soltos).length
          ? 'O cliente está alterando o pedido reservado: ele volta para a fila quando o cliente terminar.'
          : 'Nenhum pedido reservado. Puxe ou escaneie um pedido primeiro.',
      );
    const ordenados = await this.roteirizar(user.tenantId, reservados);
    const ins: any = await this.db.execute(sql`
      insert into entregador_saida (tenant_id, colaborador_id, status, total_paradas)
      values (${user.tenantId}, ${user.colaboradorId}, 'em_rota', ${ordenados.length}) returning id`);
    const saidaId = (ins.rows ?? ins)[0].id;
    let primeiraParada: string | null = null;
    for (let i = 0; i < ordenados.length; i++) {
      const p = ordenados[i];
      try {
        await this.delivery.avancar(user.tenantId, p.id, {
          entregadorId: user.colaboradorId,
          entregadorNome: user.nome ?? 'Entregador',
          skipRastreio: true,
          de: 'pronto', // o reservado que já saiu por outro caminho não conclui aqui sem o código (07/12/2026)
          oPrestadorEscolheu: true, // a reserva é dele: quem virou MEI com ela aberta ainda sai com o que escolheu
        });
      } catch (e) {
        // O cliente começou a alterar no meio (mig 517): o pedido fica fora desta saída e volta à fila.
        if (EntregadorService.recusouPelaTrava(e)) {
          await this.soltarReserva(user.tenantId, p.id);
          continue;
        }
        /* já despachado/estado inesperado — segue */
      }
      await this.db.execute(
        sql`update pedido_externo set saida_id = ${saidaId}, ordem_parada = ${i + 1}, reservado_em = null where id = ${p.id}`,
      );
      primeiraParada ??= String(p.id);
    }
    // O link vai à primeira parada QUE SAIU (a que ficou fora pela trava do cliente não está na rua) — se for a vez dela.
    if (primeiraParada) await this.enviarLinkNaVez(user.tenantId, primeiraParada);
    await this.db.execute(
      sql`update entregador_fila set status = 'em_entrega', atualizado_em = now() where colaborador_id = ${user.colaboradorId}`,
    );
    return this.saidaAtiva(user.tenantId, user.colaboradorId);
  }

  // Atendente: a fila da unidade (nome + INICIAIS + status) p/ o painel de delivery. A mesma consulta da rota
  // que serve também o servidor da loja (`/delivery/entregadores-ao-vivo/fila`).
  async listarFila(tenantId: string, unidadeId: string | null = null) {
    return consultarFila(this.db, tenantId, unidadeId);
  }

  // ===== Frente 4 — relatório de entregas (por entregador, tempo médio, ganhos) =====
  // Consolidado por entregador num período [inicio, fim] (YYYY-MM-DD, fuso SP). Tudo SET-BASED
  // (4 queries agregadas), montado em memória — nada de loop de N queries por entregador.
  // `unidadeId` = a loja do `@UnidadeAtual()` (REL-R1-05): com ela, só os pedidos DESSA loja, como os outros relatórios de
  // pedido (`sqlUnidade`, V48 — o pedido sem loja, em empresa de várias lojas, conta só no total; na de uma loja o
  // `@UnidadeAtual()` já dá `null`); `null` = o total das lojas (o presidente que pediu "Somar todas as lojas").
  // `verFin` = "Ver valores em R$" (L2 da auditoria de Relatórios R1): sem ela, os ganhos vêm NULOS (por entregador e no
  // total) e `verFinanceiro: false` — RBAC no servidor; as contagens e o tempo seguem iguais. A ordem é ALFABÉTICA (frente 5 da
  // contratação, CI-10): "Dias com entrega" é só a contagem e as datas, sem ranking — nem pelas entregas, nem pelo valor.
  async relatorioEntregadores(
    tenantId: string,
    inicio: string,
    fim: string,
    unidadeId: string | null = null,
    verFin = false,
  ) {
    const okData = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? ''));
    if (!okData(inicio) || !okData(fim))
      throw new BadRequestException('Período inválido (use YYYY-MM-DD).');
    const uni = sqlUnidade('unidade_id', unidadeId);
    // Os dias da tela no relógio da operação, como INTERVALO sobre a própria coluna — da meia-noite do primeiro dia à do dia
    // seguinte ao último, fim exclusivo (`noPeriodoDeDias`, V48; lateral L3 da auditoria de Relatórios R1). Antes era a data
    // convertida NA coluna (`(col at time zone …)::date between`): o mesmo resultado (a spec compara com a cópia literal, a sessão
    // em três fusos), mas a expressão na coluna nunca desce um índice pelo período (DES-R1-25) — a coluna crua é a que um índice
    // pode usar (hoje nenhum de `pedido_externo` nem de `entregador_saida` começa pela data). Os "dias trabalhados" seguem
    // contados pelo dia da operação (`noFuso`).
    const concluidaNoPeriodo = noPeriodoDeDias(sql`concluido_em`, inicio, fim);

    // 1) entregas + taxa real + dias trabalhados por entregador (concluídas no período).
    const q1: any = await this.db.execute(sql`
      select entregador_id,
             count(*)::int entregas,
             coalesce(round(sum(coalesce(taxa_entrega, 0)) * 100), 0)::bigint taxas_centavos,
             count(distinct ${noFuso('concluido_em')}::date)::int dias,
             array_agg(distinct to_char(${noFuso('concluido_em')}, 'YYYY-MM-DD')) datas
      from pedido_externo
      where tenant_id = ${tenantId} and entregador_id is not null and status = 'concluido'
        and ${concluidaNoPeriodo}
        ${uni}
      group by entregador_id`);

    // 2) entregas por bairro por entregador.
    const q2: any = await this.db.execute(sql`
      select entregador_id, coalesce(nullif(trim(endereco_bairro), ''), '—') bairro, count(*)::int n
      from pedido_externo
      where tenant_id = ${tenantId} and entregador_id is not null and status = 'concluido'
        and ${concluidaNoPeriodo}
        ${uni}
      group by entregador_id, bairro order by n desc`);

    // 3) tempo de ciclo (saída → volta à fila) por entregador.
    // A saída não guarda a loja: ela vem dos pedidos que levou (`pedido_externo.saida_id`). Com uma loja, cada saída entra
    // com a PARTE dos pedidos dela que são da loja — a saída de uma loja só, inteira; a que levou pedidos de duas lojas
    // (entregador sem loja fixa), dividida —, e o tempo e as paradas na mesma proporção: o tempo médio de cada saída se
    // mantém e as lojas somadas dão o total. Sem loja (o total), todas as saídas, como sempre (REL-R1-05).
    const daSaida = sql`s.tenant_id = ${tenantId} and s.status = 'concluida' and s.concluida_em is not null
        and ${noPeriodoDeDias(sql`s.criado_em`, inicio, fim)}`;
    const q3: any = await this.db.execute(
      unidadeId
        ? sql`
      with saida as (
        select s.id, s.colaborador_id, extract(epoch from (s.concluida_em - s.criado_em)) as dur, s.total_paradas
          from entregador_saida s
         where ${daSaida}
      ), parte as (
        select pe.saida_id, (count(*) filter (where pe.unidade_id = ${unidadeId}))::numeric / count(*) as fracao
          from pedido_externo pe
         where pe.tenant_id = ${tenantId} and pe.saida_id in (select id from saida)
         group by pe.saida_id
      )
      select s.colaborador_id,
             coalesce(round(sum(s.dur * p.fracao)), 0)::bigint dur_seg,
             coalesce(sum(s.total_paradas * p.fracao), 0)::float8 paradas,
             count(*)::int ciclos
        from saida s join parte p on p.saida_id = s.id
       where p.fracao > 0
       group by s.colaborador_id`
        : sql`
      select s.colaborador_id,
             coalesce(sum(extract(epoch from (s.concluida_em - s.criado_em))), 0)::bigint dur_seg,
             coalesce(sum(s.total_paradas), 0)::int paradas,
             count(*)::int ciclos
      from entregador_saida s
      where ${daSaida}
      group by s.colaborador_id`,
    );

    const mapEnt = new Map<string, any>();
    for (const r of q1.rows ?? q1) mapEnt.set(String(r.entregador_id), r);
    const mapBairro = new Map<string, { bairro: string; n: number }[]>();
    for (const r of q2.rows ?? q2) {
      const k = String(r.entregador_id);
      if (!mapBairro.has(k)) mapBairro.set(k, []);
      mapBairro.get(k)!.push({ bairro: String(r.bairro), n: Number(r.n) });
    }
    const mapCiclo = new Map<string, any>();
    for (const r of q3.rows ?? q3) mapCiclo.set(String(r.colaborador_id), r);

    const ents = (await this.delivery.listarEntregadores(tenantId)) as any[];
    // Os perfis próprios (para os ganhos) e o vínculo de cada um; sem perfil, o padrão da loja — do MEI, só por entrega.
    const perfis = await this.perfisDe(this.db, tenantId, ents.map((e) => String(e.id)));
    const linhas = ents
      .map((e) => {
        const id = String(e.id);
        const ag = mapEnt.get(id);
        const entregas = Number(ag?.entregas ?? 0);
        const dias = Number(ag?.dias ?? 0);
        const taxasReais = Number(ag?.taxas_centavos ?? 0);
        const cic = mapCiclo.get(id);
        const durSeg = Number(cic?.dur_seg ?? 0);
        const paradas = Number(cic?.paradas ?? 0);
        const tempoMedioSeg = paradas > 0 ? Math.round(durSeg / paradas) : null;
        const cfg = perfis.get(id)!;
        const base = this.calcular(cfg, entregas, taxasReais);
        // A diária é POR DIA: multiplica pelos dias com entrega no período (não 1× no período
        // todo). Modelos sem diária → só as taxas já calculadas.
        const temDiaria = ['so_diaria', 'diaria_taxas', 'diaria_taxas_fixas'].includes(cfg.modelo);
        const diariaComp = temDiaria ? (Number(cfg.diariaCentavos) || 0) * Math.max(0, dias) : 0;
        const ganhosCentavos = diariaComp + base.taxas;
        return {
          colaboradorId: id,
          nome: e.nome,
          vinculo: cfg.vinculo,
          entregas,
          dias,
          // Os mesmos dias contados acima, um a um ("09/01, 16/01 e 23/01").
          datas: ((ag?.datas ?? []) as string[]).slice().sort(),
          ganhosCentavos: verFin ? ganhosCentavos : null,
          tempoMedioSeg,
          ciclos: Number(cic?.ciclos ?? 0),
          bairros: mapBairro.get(id) ?? [],
        };
      })
      .filter((l) => l.entregas > 0 || l.ciclos > 0)
      .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR') || (a.colaboradorId < b.colaboradorId ? -1 : 1));

    const totEntregas = linhas.reduce((s, l) => s + l.entregas, 0);
    const totGanhos = linhas.reduce((s, l) => s + (l.ganhosCentavos ?? 0), 0);
    const totDur = (q3.rows ?? q3).reduce((s: number, r: any) => s + Number(r.dur_seg), 0);
    const totParadas = (q3.rows ?? q3).reduce((s: number, r: any) => s + Number(r.paradas), 0);
    return {
      periodo: { inicio, fim },
      verFinanceiro: verFin,
      entregadores: linhas,
      totais: {
        entregadores: linhas.length,
        entregas: totEntregas,
        ganhosCentavos: verFin ? totGanhos : null,
        tempoMedioSeg: totParadas > 0 ? Math.round(totDur / totParadas) : null,
      },
    };
  }

  // ===== E2 — GPS =====
  // O app manda a localização durante a entrega ativa. Só entregador; por tenant.
  async enviarLocalizacao(user: AuthUser, lat: number, lng: number, precisao?: number) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const la = Number(lat);
    const ln = Number(lng);
    if (!isFinite(la) || !isFinite(ln)) throw new BadRequestException('Coordenadas inválidas.');
    const prec = precisao != null && isFinite(Number(precisao)) ? Number(precisao) : null;
    // UPSERT latest (mig 222): 1 linha por entregador, sobrescrita — sem INSERT-por-ping nem
    // crescimento da tabela. Todos os leitores (rastreio, rota, aoVivo, geofence) usam só a última.
    await this.db.execute(sql`
      insert into entregador_posicao (colaborador_id, tenant_id, lat, lng, precisao, atualizado_em)
      values (${user.colaboradorId}, ${user.tenantId}, ${la}, ${ln}, ${prec}, now())
      on conflict (colaborador_id) do update set
        tenant_id = excluded.tenant_id, lat = excluded.lat, lng = excluded.lng,
        precisao = excluded.precisao, atualizado_em = now()`);
    // Geofence automático do alerta de chegada (best-effort, não bloqueia o ping).
    void this.checarChegada(user, la, ln);
    // Entrega da loja pela 99: o cliente acompanha o entregador no app da 99 (mig 294). Nunca rejeita.
    void this.delivery.posicaoDoEntregadorParaCanais(user.tenantId, user.colaboradorId, la, ln);
    return { ok: true };
  }

  // Gestor: última posição de cada entregador ativo nos últimos 15 min + nº em rota, e o
  // centro do mapa = coordenadas da loja. A consulta é a ÚNICA (`delivery/entregadores-ao-vivo`),
  // por loja; esta rota antiga fica para o front que ainda não usa a nova.
  aoVivo(tenantId: string, unidadeId: string | null = null) {
    return consultarAoVivo(this.db, tenantId, unidadeId);
  }

  // ===== E4 — alerta de chegada =====
  // O entregador avisa que está chegando → n8n/Evolution manda WhatsApp ao cliente
  // (com nome + contato do entregador). Reusa o webhook de notificação (evento
  // 'chegando'). Só o entregador do pedido, em rota. Por tenant.
  async avisarChegando(user: AuthUser, pedidoId: string) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const [ped] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, user.tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.entregadorId !== user.colaboradorId)
      throw new ForbiddenException('Este pedido não está atribuído a você.');
    if (ped.status !== 'despachado') throw new BadRequestException('O pedido não está em rota.');
    // iFood e 99: o aviso vai pelo chat da plataforma (ponte do chat) — não precisa do telefone do cliente.
    if (!ped.clienteTelefone && ped.canal !== 'ifood' && ped.canal !== '99food') throw new BadRequestException('Pedido sem telefone do cliente.');
    const r = await this.dispararChegada(user, ped);
    if (!r.ok)
      throw new BadRequestException(
        r.motivo ? `Não foi possível avisar o cliente: ${r.motivo}.` : 'Não foi possível avisar o cliente (webhook do n8n).',
      );
    return { ok: true };
  }

  /**
   * "Não consigo falar com o cliente" (Bloco 3 do plano do robô, pedido do dono de 31/10/2026): o entregador do pedido,
   * em rota, toca no app e o cliente recebe pelo WhatsApp que o entregador está com o pedido, com o link de onde ele
   * está — o nome e o telefone dele só se ele autorizou ("Compartilhar meu contato"). O envio é do `DeliveryService`.
   */
  async avisarSemContato(user: AuthUser, pedidoId: string) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const [ped] = await this.db
      .select({ entregadorId: pedidoExterno.entregadorId, status: pedidoExterno.status })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, user.tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.entregadorId !== user.colaboradorId) throw new ForbiddenException('Este pedido não está atribuído a você.');
    if (ped.status !== 'despachado') throw new BadRequestException('O pedido não está em rota.');
    const r = await this.delivery.avisarSemContato(user.tenantId, pedidoId);
    if (!r.saiu) throw new BadRequestException(`Não foi possível avisar o cliente: ${r.motivo ?? 'tente de novo'}.`);
    return { ok: true };
  }

  // App do entregador: rota OSRM (traçado + ETA) da posição do entregador até o destino do
  // pedido, para desenhar no mapa IN-APP (sem depender do Google Maps). O app manda a sua
  // posição atual (lat/lng); sem ela, cai na última localização registrada. Carrega o pedido
  // em snake_case para o coordDoPedido usar as coords já geocodificadas do cliente. Rota null
  // se o OSRM estiver fora → o app mostra só os marcadores + o botão "Navegar" (app externo).
  async rotaEntregador(user: AuthUser, pedidoId: string, lat: number, lng: number) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const r: any = await this.db.execute(sql`
      select id, status, entregador_id, cliente_id, cliente_nome,
             endereco, endereco_rua, endereco_numero, endereco_bairro
        from pedido_externo where tenant_id = ${user.tenantId} and id = ${pedidoId} limit 1`);
    const ped = (r.rows ?? r)[0];
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.entregador_id !== user.colaboradorId)
      throw new ForbiddenException('Este pedido não está atribuído a você.');
    const destino = await this.coordDoPedido(user.tenantId, ped);
    if (!destino) throw new BadRequestException('Endereço do pedido sem coordenadas.');
    let from: { lat: number; lng: number } | null =
      Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    if (!from) {
      const loc: any = await this.db.execute(sql`
        select lat, lng from entregador_posicao where colaborador_id = ${user.colaboradorId}`);
      const l = (loc.rows ?? loc)[0];
      if (l && l.lat != null && l.lng != null) from = { lat: Number(l.lat), lng: Number(l.lng) };
    }
    const rota = from ? await this.rotaOsrm(from, destino) : null;
    const endereco =
      montarEndereco([ped.endereco_rua || ped.endereco, ped.endereco_numero, ped.endereco_bairro]) ||
      String(ped.endereco ?? '') ||
      null;
    return { destino, from, rota, endereco, cliente: ped.cliente_nome ?? null };
  }

  // Monta o payload e dispara o alerta de chegada no webhook (manual e automático).
  // Sempre manda o nome fantasia da loja (p/ a mensagem "O entregador do <loja> está
  // chegando…"). Nome/contato do ENTREGADOR só vão se ele ativou o opt-in no app.
  private async dispararChegada(user: AuthUser, ped: any): Promise<{ ok: boolean; motivo?: string }> {
    // iFood e 99: o aviso vai pelo CHAT da plataforma, pela ponte (ponte do chat, parte A2) — com a ponte e o aviso
    // "chegando" ligados nos ajustes; um por pedido (a cerca e o botão juntos não mandam dois). Não usa o telefone.
    // A 99 com "Falar com o cliente da 99 pelo WhatsApp" ligado (mig 388, 09/11/2026): primeiro pelo WhatsApp da loja,
    // como no cardápio digital; se não saiu (fora da janela sem o modelo aprovado, telefone que não serve), o chat.
    if (ped.canal === 'ifood' || ped.canal === '99food') {
      let motivoDoWhatsapp: string | undefined;
      if (ped.canal === '99food' && (await this.cliente99(user.tenantId))) {
        const contato = await this.contatoAutorizado(user, ped);
        const w = await this.delivery.avisarChegadaDa99(user.tenantId, ped.id, { nome: contato.nome, telefone: contato.telefone });
        if (w.saiu) return { ok: true };
        motivoDoWhatsapp = w.motivo;
      }
      const r = this.avisosDoChat
        ? await this.avisosDoChat.enfileirarChegando(user.tenantId, ped.id).catch((e: any) => {
            this.logger.warn(`[chegando-chat] pedido ${ped.id}: não entrou na fila do chat — ${e?.message ?? e}`);
            return 'falhou' as const;
          })
        : 'desligado';
      if (r === 'enfileirado' || r === 'ja_enfileirado') return { ok: true };
      return {
        ok: false,
        motivo: motivoDoWhatsapp
          ? `pelo WhatsApp não saiu (${motivoDoWhatsapp}) e o aviso no chat da 99 ${r === 'desligado' ? 'está desligado' : 'não entrou na fila'}`
          : r === 'desligado'
            ? 'pedido do iFood ou da 99: o aviso no chat da plataforma está desligado (Delivery › Configurações › Atendimento)'
            : 'o aviso não entrou na fila do chat da plataforma',
      };
    }
    if (!ped.clienteTelefone) return { ok: false, motivo: 'o pedido não tem o telefone do cliente' };
    // iFood, 99 e os integrados não recebem mensagem pelo WhatsApp do Regem (o mesmo motivo do #391) — também no n8n.
    if (!DeliveryService.podeAvisarPeloWhatsapp(ped.canal))
      return { ok: false, motivo: 'pedido de outro canal: o cliente acompanha pelo app do canal' };
    // Nome da loja p/ a mensagem = "Nome do estabelecimento" (Config → Loja), que salva em
    // cardapio_config.nome_publico. Fallback pro empresa.nome se não houver.
    const cfg: any = await this.db.execute(
      sql`select nome_publico from cardapio_config where tenant_id = ${user.tenantId} limit 1`,
    );
    const emp: any = await this.db.execute(
      sql`select nome from empresa where id = ${user.tenantId}`,
    );
    const nomeFantasia =
      (cfg.rows ?? cfg)[0]?.nome_publico || (emp.rows ?? emp)[0]?.nome || null;
    const { compartilha, nome: entregadorNome, telefone: entregadorTelefone } = await this.contatoAutorizado(user, ped);
    // Loja da API OFICIAL: o próprio Regem manda, pelo número oficial (Bloco 5, ERR-341) — o n8n não sabe a janela.
    const oficial = await this.delivery.avisarChegada(user.tenantId, ped.id, { nome: entregadorNome, telefone: entregadorTelefone });
    if (oficial) return { ok: oficial.saiu, motivo: oficial.motivo };
    const ok = await this.cliente.enviarEventoWebhook(user.tenantId, {
      evento: 'chegando',
      telefone: String(ped.clienteTelefone).replace(/\D/g, ''),
      cliente: ped.clienteNome,
      numero: ped.numero,
      nomeFantasia,
      compartilhaContato: compartilha,
      entregadorNome,
      entregadorTelefone,
      // O código de entrega lembrado ao cliente (01/11/2026): o fluxo do n8n da loja por QR põe na mensagem.
      codigoEntrega: DeliveryService.codigoParaLembrar(ped),
    });
    return { ok };
  }

  /** O nome e o telefone do entregador que o aviso pode mostrar: só se ELE ligou "Compartilhar meu contato" no app. */
  private async contatoAutorizado(user: AuthUser, ped: any): Promise<{ compartilha: boolean; nome: string | null; telefone: string | null }> {
    const pref: any = await this.db.execute(
      sql`select compartilha_contato from entregador_preferencia where colaborador_id = ${user.colaboradorId}`,
    );
    const compartilha = (pref.rows ?? pref)[0]?.compartilha_contato === true;
    if (!compartilha) return { compartilha, nome: null, telefone: null };
    const r: any = await this.db.execute(sql`select telefone from colaborador where id = ${user.colaboradorId}`);
    return { compartilha, nome: user.nome ?? ped.entregadorNome ?? 'Entregador', telefone: (r.rows ?? r)[0]?.telefone ?? null };
  }

  /**
   * "COMPARTILHAR MINHA POSIÇÃO" (pedido do dono, 09/11/2026): o entregador chegou e não acha o endereço (ou o endereço
   * veio errado) — o cliente recebe pelo WhatsApp da loja onde ele está, no mapa. Cardápio digital, e a 99 com o ajuste
   * ligado (mig 388); o iFood não (o chat do iFood não aceita link — o entregador escreve pelo chat). A posição é a DO
   * TOQUE (o app manda); sem ela, a última do GPS dos últimos 10 min. Só o entregador do pedido, a caminho.
   */
  async compartilharPosicao(user: AuthUser, pedidoId: string, local: unknown) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const [ped] = await this.db
      .select({ entregadorId: pedidoExterno.entregadorId, status: pedidoExterno.status })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, user.tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.entregadorId !== user.colaboradorId) throw new ForbiddenException('Este pedido não está atribuído a você.');
    if (ped.status !== 'despachado') throw new BadRequestException('O pedido não está em rota.');
    let pos: { lat: number; lng: number } | null = localInformado(local);
    if (!pos) {
      const r: any = await this.db.execute(sql`
        select lat, lng from entregador_posicao
         where colaborador_id = ${user.colaboradorId} and atualizado_em >= now() - interval '10 minutes'`);
      const l = (r?.rows ?? r ?? [])[0];
      if (l && l.lat != null && l.lng != null) pos = { lat: Number(l.lat), lng: Number(l.lng) };
    }
    if (!pos) throw new BadRequestException('Não consegui pegar a sua posição. Ligue a localização do celular e tente de novo.');
    const r = await this.delivery.avisarPosicaoDoEntregador(user.tenantId, pedidoId, pos);
    if (!r.saiu) throw new BadRequestException(`Não foi possível mandar a sua posição: ${r.motivo ?? 'tente de novo'}.`);
    return { ok: true };
  }

  // Preferência do próprio entregador (opt-in de compartilhar contato no aviso).
  async minhaPreferencia(user: AuthUser) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const r: any = await this.db.execute(
      sql`select compartilha_contato from entregador_preferencia where colaborador_id = ${user.colaboradorId}`,
    );
    return { compartilhaContato: (r.rows ?? r)[0]?.compartilha_contato === true };
  }

  async salvarPreferencia(user: AuthUser, compartilhaContato: boolean) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const v = compartilhaContato === true;
    await this.db.execute(sql`
      insert into entregador_preferencia (colaborador_id, tenant_id, compartilha_contato)
      values (${user.colaboradorId}, ${user.tenantId}, ${v})
      on conflict (colaborador_id) do update set compartilha_contato = ${v}, atualizado_em = now()`);
    return { ok: true, compartilhaContato: v };
  }

  // ===== E5 — pagamento do entregador =====
  private readonly MODELOS = [
    'diaria_taxas',
    'so_diaria',
    'so_taxas',
    'so_taxa_fixa',
    'diaria_taxas_fixas',
  ];

  private readonly BASES = ['real', 'fixa'];
  private readonly PERIODOS = ['dia', 'semana', 'quinzena'];

  // Config de pagamento da loja (default se ainda não configurou). `exec` = a transação de quem chama de dentro de uma.
  async configPagamento(tenantId: string, exec: any = this.db) {
    const r: any = await exec.execute(
      sql`select modelo, diaria_centavos, taxa_entrega_centavos, taxa_fixa_centavos, raio_chegada_m, base_taxa, periodicidade, max_pedidos_entregador,
                 aviso_portaria_min
          from entregador_config where tenant_id = ${tenantId}`,
    );
    const c = (r.rows ?? r)[0];
    return {
      modelo: c?.modelo ?? 'diaria_taxas',
      diariaCentavos: Number(c?.diaria_centavos ?? 0),
      taxaEntregaCentavos: Number(c?.taxa_entrega_centavos ?? 0),
      taxaFixaCentavos: Number(c?.taxa_fixa_centavos ?? 0),
      baseTaxa: c?.base_taxa ?? 'real',
      periodicidade: c?.periodicidade ?? 'dia',
      raioChegadaM: Number(c?.raio_chegada_m ?? 70),
      maxPedidosEntregador: Number(c?.max_pedidos_entregador ?? 1),
      // O aviso da portaria (mig 527, `common/aviso-da-portaria.ts`): minutos antes de chegar; 0 = desligado.
      avisoPortariaMin: Number(c?.aviso_portaria_min ?? 0),
    };
  }

  async salvarConfigPagamento(
    tenantId: string,
    dto: {
      modelo?: string;
      diariaCentavos?: number;
      taxaEntregaCentavos?: number;
      taxaFixaCentavos?: number;
      raioChegadaM?: number;
      baseTaxa?: string;
      periodicidade?: string;
      maxPedidosEntregador?: number;
      avisoPortariaMin?: number;
    },
  ) {
    // O aviso da portaria (mig 527): só 0 (desligado), 2, 3 ou 5 minutos. AUSENTE MANTÉM o que estava (V16) — a tela antiga
    // não manda o campo e não pode desligar o aviso; inválido é recusado (nunca vira outro valor calado).
    const portaria = lerMinutosDaPortaria(dto?.avisoPortariaMin);
    if (Number.isNaN(portaria)) throw new BadRequestException('O aviso da portaria aceita desligado, 2, 3 ou 5 minutos.');
    const modelo = this.MODELOS.includes(String(dto?.modelo)) ? String(dto.modelo) : 'diaria_taxas';
    const cent = (v: any) => Math.max(0, Math.round(Number(v) || 0));
    const diaria = cent(dto?.diariaCentavos);
    const taxaEnt = cent(dto?.taxaEntregaCentavos);
    const taxaFix = cent(dto?.taxaFixaCentavos);
    const base = this.BASES.includes(String(dto?.baseTaxa)) ? String(dto.baseTaxa) : 'real';
    const periodo = this.PERIODOS.includes(String(dto?.periodicidade)) ? String(dto.periodicidade) : 'dia';
    // Raio do aviso de chegada: clamp defensivo (o app oferece 20/30/40/60/70m).
    const raio = Math.min(1000, Math.max(10, Math.round(Number(dto?.raioChegadaM) || 70)));
    // Lote da saída multi-parada: 1 (sem multi-parada) a 15.
    const maxPed = Math.min(15, Math.max(1, Math.round(Number(dto?.maxPedidosEntregador) || 1)));
    await this.db.execute(sql`
      insert into entregador_config (tenant_id, modelo, diaria_centavos, taxa_entrega_centavos, taxa_fixa_centavos, raio_chegada_m, base_taxa, periodicidade, max_pedidos_entregador, aviso_portaria_min)
      values (${tenantId}, ${modelo}, ${diaria}, ${taxaEnt}, ${taxaFix}, ${raio}, ${base}, ${periodo}, ${maxPed}, coalesce(${portaria}::int, 0))
      on conflict (tenant_id) do update set
        modelo = excluded.modelo,
        diaria_centavos = excluded.diaria_centavos,
        taxa_entrega_centavos = excluded.taxa_entrega_centavos,
        taxa_fixa_centavos = excluded.taxa_fixa_centavos,
        raio_chegada_m = excluded.raio_chegada_m,
        base_taxa = excluded.base_taxa,
        periodicidade = excluded.periodicidade,
        max_pedidos_entregador = excluded.max_pedidos_entregador,
        aviso_portaria_min = coalesce(${portaria}::int, entregador_config.aviso_portaria_min),
        atualizado_em = now()`);
    // Retorna a config persistida (não `{ ok: true }`): o front faz setEntCfg(resposta),
    // e devolver só {ok} apagava maxPedidosEntregador do estado → o próximo clique calculava
    // a partir do default 1 (1+1=2) e o lote "voltava sozinho pra 2". Re-leitura = autoritativo.
    return this.configPagamento(tenantId);
  }

  // Calcula (diaria, taxas, total) em centavos para um nº de entregas, dado o modelo.
  // taxasReaisCentavos = soma da taxa_entrega REAL dos pedidos (usada quando base='real').
  private calcular(cfg: any, entregas: number, taxasReaisCentavos = 0) {
    // Sem entregas não acertadas no período, NÃO há nada a pagar — nem diária nem taxa
    // fixa. Antes a parte fixa era reinjetada mesmo com entregas=0, então o "a pagar"
    // não zerava após o acerto (e permitia pagar de novo). (item 13c)
    if (!entregas || entregas <= 0) return { diaria: 0, taxas: 0, total: 0 };
    const d = Number(cfg.diariaCentavos) || 0;
    const te = Number(cfg.taxaEntregaCentavos) || 0;
    const tf = Number(cfg.taxaFixaCentavos) || 0;
    // Valor das taxas por entrega: 'real' = soma da taxa do pedido (padrão); 'fixa' =
    // nº de entregas × valor fixo configurado (taxa_entrega_centavos), na área de atendimento.
    const taxaVar = cfg.baseTaxa === 'fixa' ? entregas * te : Number(taxasReaisCentavos) || 0;
    let diaria = 0;
    let taxas = 0;
    switch (cfg.modelo) {
      case 'so_diaria':
        diaria = d;
        break;
      case 'so_taxas':
        taxas = taxaVar;
        break;
      case 'so_taxa_fixa':
        taxas = tf; // valor fixo por fechamento, independente da quantidade
        break;
      case 'diaria_taxas_fixas':
        diaria = d;
        taxas = entregas * tf;
        break;
      case 'diaria_taxas':
      default:
        diaria = d;
        taxas = taxaVar;
        break;
    }
    return { diaria, taxas, total: diaria + taxas };
  }

  // Janela do período de fechamento no fuso de SP (YYYY-MM-DD início/fim inclusivos).
  private periodoDe(periodicidade: string): { inicio: string; fim: string } {
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (periodicidade === 'semana') {
      const dow = (now.getDay() + 6) % 7; // 0 = segunda
      const ini = new Date(now);
      ini.setDate(now.getDate() - dow);
      const fim = new Date(ini);
      fim.setDate(ini.getDate() + 6);
      return { inicio: iso(ini), fim: iso(fim) };
    }
    if (periodicidade === 'quinzena') {
      const dia = now.getDate();
      const y = now.getFullYear();
      const m = now.getMonth();
      if (dia <= 15) return { inicio: iso(new Date(y, m, 1)), fim: iso(new Date(y, m, 15)) };
      return { inicio: iso(new Date(y, m, 16)), fim: iso(new Date(y, m + 1, 0)) };
    }
    return { inicio: iso(now), fim: iso(now) }; // 'dia'
  }

  /**
   * A janela do pagamento de cada um: a da periodicidade dele; do MEI prestador, desde a entrega mais antiga ainda sem acerto
   * (`inicioDoAberto` — a nota dele vem depois da entrega). UMA regra para o fechamento, o pagamento, os ganhos do app, a gaveta e
   * a NFS-e (V74). Só consulta o banco se houver MEI.
   */
  private async janelasDe(
    exec: any,
    tenantId: string,
    pessoas: { id: string; vinculo?: string | null; periodicidade?: string }[],
    soConferidas: boolean,
  ): Promise<Map<string, Janela>> {
    const meis = pessoas.filter((p) => ehPrestador(p.vinculo)).map((p) => p.id);
    const desde = await inicioDoAberto(exec, tenantId, meis, soConferidas);
    return new Map(
      pessoas.map((p) => {
        const j = this.periodoDe(p.periodicidade ?? 'dia');
        const aberto = desde.get(p.id);
        return [p.id, aberto && aberto < j.inicio ? { inicio: aberto, fim: j.fim } : j];
      }),
    );
  }

  private async janelaDe(
    exec: any,
    tenantId: string,
    colaboradorId: string,
    cfg: { vinculo?: string | null; periodicidade?: string },
    soConferidas: boolean,
  ): Promise<Janela> {
    const j = await this.janelasDe(exec, tenantId, [{ id: colaboradorId, vinculo: cfg.vinculo, periodicidade: cfg.periodicidade }], soConferidas);
    return j.get(colaboradorId)!;
  }

  /**
   * O que cada um tem a receber AGORA: as entregas concluídas e sem acerto da janela dele, pelo perfil que vale. Do MEI com a nota
   * anexada, só as que ela cobre, com o período delas (`comNota`); as feitas depois esperam a próxima nota (`depois`). A mesma conta
   * no cartão do fechamento, na lista e na gaveta do motofrete e na nota que entra (V74) — `pagarEntregador` paga as mesmas
   * entregas, com a pessoa travada. Uma leitura para todos. `exec` = o banco ou a transação.
   */
  async pagamentoEmAberto(exec: any, tenantId: string, ids: string[]) {
    const perfis = await this.perfisDe(exec, tenantId, ids);
    const notas = await notasEmEspera(exec, tenantId, [...perfis].filter(([, cfg]) => ehPrestador(cfg.vinculo)).map(([id]) => id));
    const janelas = await this.janelasDe(
      exec,
      tenantId,
      [...perfis].map(([id, cfg]) => ({ id, vinculo: cfg.vinculo, periodicidade: cfg.periodicidade })),
      true,
    );
    const somas = await entregasSemAcerto(exec, tenantId, [...janelas].map(([id, j]) => ({ id, ...j, cobertas: notas.get(id) })));
    return new Map(
      [...perfis].map(([id, cfg]) => {
        const { daNota, resto } = somas.get(id) ?? {};
        const comNota = notas.has(id);
        const vale = comNota ? daNota : resto;
        const { entregas, taxasReaisCentavos } = vale ?? { entregas: 0, taxasReaisCentavos: 0 };
        const periodo: Janela = comNota && daNota ? { inicio: daNota.inicio, fim: daNota.fim } : janelas.get(id)!;
        const depois = comNota && resto ? { entregas: resto.entregas, centavos: this.calcular(cfg, resto.entregas, resto.taxasReaisCentavos).total } : null;
        return [id, { cfg, periodo, entregas, taxasReaisCentavos, ...this.calcular(cfg, entregas, taxasReaisCentavos), comNota, depois }] as const;
      }),
    );
  }

  /**
   * As entregas que uma nota deste valor cobre, da mais antiga em diante (`quantasANotaCobre`), para o MEI que ainda não tem nota à
   * espera; vazio = nenhuma conta dá o valor. `emAbertoCentavos` = tudo o que ele tem a receber agora.
   */
  async entregasDaNota(tx: any, tenantId: string, colaboradorId: string, valorCentavos: number) {
    const { cfg, periodo, total } = (await this.pagamentoEmAberto(tx, tenantId, [colaboradorId])).get(colaboradorId)!;
    const entregas = await entregasUmaAUma(tx, tenantId, { id: colaboradorId, ...periodo });
    const cobre = quantasANotaCobre(entregas.map((e) => e.taxaCentavos), valorCentavos, (n, taxas) => this.calcular(cfg, n, taxas).total);
    return { pedidos: entregas.slice(0, cobre).map((e) => e.id), emAbertoCentavos: total };
  }

  /**
   * O perfil de pagamento GRAVADO de cada um — o próprio ou, sem ele, o padrão da loja — com o vínculo. Quem decide o que paga é
   * `perfisDe` (do MEI, só por entrega); este é para quem relê o vínculo com a pessoa travada.
   */
  private async perfisGravados(exec: any, tenantId: string, ids: string[]) {
    const unicos = [...new Set(ids.map(String))];
    const mapa = new Map<string, PerfilDePagamento & { vinculo: string | null }>();
    if (!unicos.length) return mapa;
    const r: any = await exec.execute(sql`
      select c.id::text as id, c.vinculo::text as vinculo, p.modelo, p.diaria_centavos, p.taxa_entrega_centavos, p.taxa_fixa_centavos,
             p.base_taxa, p.periodicidade
        from colaborador c
        left join entregador_perfil_pagamento p on p.colaborador_id = c.id and p.tenant_id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid and c.id in (${sql.join(unicos.map((i) => sql`${i}::uuid`), sql`, `)})`);
    const lidos = new Map<string, any>((r.rows ?? r).map((x: any) => [String(x.id), x]));
    const padrao = unicos.every((id) => lidos.get(id)?.modelo) ? null : await this.configPagamento(tenantId, exec);
    for (const id of unicos) {
      const p = lidos.get(id);
      const vinculo: string | null = p?.vinculo ?? null;
      mapa.set(
        id,
        p?.modelo
          ? {
              modelo: p.modelo,
              diariaCentavos: Number(p.diaria_centavos),
              taxaEntregaCentavos: Number(p.taxa_entrega_centavos),
              taxaFixaCentavos: Number(p.taxa_fixa_centavos),
              baseTaxa: p.base_taxa ?? 'real',
              periodicidade: p.periodicidade ?? 'dia',
              vinculo,
            }
          : { ...padrao!, vinculo },
      );
    }
    return mapa;
  }

  /** O perfil EFETIVO de cada um: o gravado (ou o padrão da loja) e, do MEI prestador, só por entrega. */
  private async perfisDe(exec: any, tenantId: string, ids: string[]) {
    const gravados = await this.perfisGravados(exec, tenantId, ids);
    return new Map([...gravados].map(([id, cfg]) => [id, perfilQueVale(cfg, cfg.vinculo)]));
  }

  private async perfilDeEntregador(tenantId: string, colaboradorId: string) {
    return (await this.perfisDe(this.db, tenantId, [colaboradorId])).get(String(colaboradorId))!;
  }

  // Gestor: lista entregadores + perfil de pagamento (próprio ou herdado do padrão; do MEI, só por entrega) e o vínculo.
  async listarPerfisPagamento(tenantId: string) {
    const ents = (await this.delivery.listarEntregadores(tenantId)) as any[];
    const padrao = await this.configPagamento(tenantId);
    const perfis = await this.perfisDe(this.db, tenantId, ents.map((e) => String(e.id)));
    const r: any = await this.db.execute(sql`select colaborador_id from entregador_perfil_pagamento where tenant_id = ${tenantId}`);
    const proprios = new Set<string>((r.rows ?? r).map((p: any) => String(p.colaborador_id)));
    return {
      padrao,
      entregadores: ents.map((e) => {
        const p = perfis.get(String(e.id))!;
        return {
          colaboradorId: e.id,
          nome: e.nome,
          vinculo: p.vinculo,
          proprio: proprios.has(String(e.id)),
          modelo: p.modelo,
          diariaCentavos: p.diariaCentavos,
          taxaEntregaCentavos: p.taxaEntregaCentavos,
          taxaFixaCentavos: p.taxaFixaCentavos,
        };
      }),
    };
  }

  /**
   * O que a regra cadastrada paga por estas entregas ("Quanto custa", do entregador de fora, mig 656): o perfil de cada um e a MESMA conta do
   * pagamento (`calcular`), com a diária uma vez por período de fechamento dele. Centavos.
   */
  async custoPelaRegra(tenantId: string, dias: { colaboradorId: string; dia: string; entregas: number; taxasReaisCentavos: number }[]): Promise<number> {
    const perfis = await this.perfisDe(this.db, tenantId, dias.map((d) => d.colaboradorId));
    const periodos = new Map<string, { quem: string; entregas: number; taxas: number }>();
    for (const d of dias) {
      const periodicidade = perfis.get(d.colaboradorId)?.periodicidade ?? 'dia';
      const segunda = (): string => {
        const x = new Date(`${d.dia}T12:00:00Z`);
        x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
        return x.toISOString().slice(0, 10);
      };
      const periodo = periodicidade === 'semana' ? segunda() : periodicidade === 'quinzena' ? `${d.dia.slice(0, 7)}-${Number(d.dia.slice(8)) <= 15 ? 1 : 2}` : d.dia;
      const chave = `${d.colaboradorId}|${periodo}`;
      const p = periodos.get(chave) ?? { quem: d.colaboradorId, entregas: 0, taxas: 0 };
      p.entregas += d.entregas;
      p.taxas += d.taxasReaisCentavos;
      periodos.set(chave, p);
    }
    return [...periodos.values()].reduce((s, p) => s + this.calcular(perfis.get(p.quem)!, p.entregas, p.taxas).total, 0);
  }

  // Gestor: grava o perfil próprio do entregador (ou volta a herdar o padrão).
  async salvarPerfilPagamento(
    tenantId: string,
    colaboradorId: string,
    dto: {
      usarPadrao?: boolean;
      modelo?: string;
      diariaCentavos?: number;
      taxaEntregaCentavos?: number;
      taxaFixaCentavos?: number;
    },
  ) {
    if (!colaboradorId) throw new BadRequestException('Entregador não informado.');
    if (dto?.usarPadrao) {
      await this.db.execute(
        sql`delete from entregador_perfil_pagamento where tenant_id = ${tenantId} and colaborador_id = ${colaboradorId}`,
      );
      return { ok: true, proprio: false };
    }
    // A pessoa é desta empresa: a chave da tabela é só a pessoa, e o `on conflict` regravava o perfil do entregador de OUTRA empresa.
    const pessoa: any = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(colaboradorId)
      ? await this.db.execute(sql`
          select vinculo::text as vinculo from colaborador where id = ${colaboradorId} and tenant_id = ${tenantId} and deleted_at is null`)
      : [];
    const quem = (pessoa.rows ?? pessoa)[0];
    if (!quem) throw new NotFoundException('Entregador não encontrado.');
    const modelo = this.MODELOS.includes(String(dto?.modelo)) ? String(dto.modelo) : 'diaria_taxas';
    if (ehPrestador(quem.vinculo)) {
      if (modelo !== MODELO_DO_PRESTADOR) throw new BadRequestException(MSG_PRESTADOR_SO_POR_ENTREGA);
      dto = { ...dto, diariaCentavos: 0, taxaFixaCentavos: 0 };
    }
    const cent = (v: any) => Math.max(0, Math.round(Number(v) || 0));
    await this.db.execute(sql`
      insert into entregador_perfil_pagamento
        (tenant_id, colaborador_id, modelo, diaria_centavos, taxa_entrega_centavos, taxa_fixa_centavos)
      values (${tenantId}, ${colaboradorId}, ${modelo}, ${cent(dto?.diariaCentavos)}, ${cent(dto?.taxaEntregaCentavos)}, ${cent(dto?.taxaFixaCentavos)})
      on conflict (colaborador_id) do update set
        modelo = excluded.modelo, diaria_centavos = excluded.diaria_centavos,
        taxa_entrega_centavos = excluded.taxa_entrega_centavos, taxa_fixa_centavos = excluded.taxa_fixa_centavos,
        atualizado_em = now()`);
    return { ok: true, proprio: true };
  }

  // Gestor: fechamento do dia — por entregador, entregas concluídas + valores calculados
  // + se já foi fechado (pago). data = 'YYYY-MM-DD'.
  async fechamentoDia(tenantId: string, data: string) {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(data)) ? String(data) : null;
    if (!dia) throw new BadRequestException('Data inválida (use YYYY-MM-DD).');
    const padrao = await this.configPagamento(tenantId);
    // Perfis próprios por entregador (sobrepõem o padrão).
    const pr: any = await this.db.execute(sql`
      select colaborador_id, modelo, diaria_centavos, taxa_entrega_centavos, taxa_fixa_centavos
      from entregador_perfil_pagamento where tenant_id = ${tenantId}`);
    const perfis = new Map<string, any>();
    for (const p of pr.rows ?? pr)
      perfis.set(String(p.colaborador_id), {
        modelo: p.modelo,
        diariaCentavos: Number(p.diaria_centavos),
        taxaEntregaCentavos: Number(p.taxa_entrega_centavos),
        taxaFixaCentavos: Number(p.taxa_fixa_centavos),
      });
    // Entregas concluídas no dia, por entregador (fuso America/Sao_Paulo).
    const r: any = await this.db.execute(sql`
      select p.entregador_id as colaborador_id, c.nome, c.vinculo::text as vinculo,
             count(*)::int as entregas
      from pedido_externo p
      join colaborador c on c.id = p.entregador_id
      where p.tenant_id = ${tenantId}
        and p.entregador_id is not null
        and p.status = 'concluido'
        and (p.concluido_em at time zone 'America/Sao_Paulo')::date = ${dia}::date
      group by p.entregador_id, c.nome, c.vinculo
      order by c.nome`);
    const linhas = (r.rows ?? r) as any[];
    // Fechamentos já feitos nesse dia.
    const f: any = await this.db.execute(sql`
      select colaborador_id, total_centavos from entregador_fechamento
      where tenant_id = ${tenantId} and data_ref = ${dia}`);
    const pagos = new Map<string, number>();
    for (const row of f.rows ?? f) pagos.set(String(row.colaborador_id), Number(row.total_centavos));
    return {
      data: dia,
      modelo: padrao.modelo,
      entregadores: linhas.map((l) => {
        const cfg = perfilQueVale(perfis.get(String(l.colaborador_id)) ?? padrao, l.vinculo);
        const v = this.calcular(cfg, Number(l.entregas));
        return {
          colaboradorId: l.colaborador_id,
          nome: l.nome,
          entregas: Number(l.entregas),
          diariaCentavos: v.diaria,
          taxasCentavos: v.taxas,
          totalCentavos: v.total,
          pago: pagos.has(String(l.colaborador_id)),
        };
      }),
    };
  }

  // Gestor: fecha (registra o pagamento) de um entregador no dia. Idempotente.
  async fechar(tenantId: string, atorId: string, colaboradorId: string, data: string) {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(data)) ? String(data) : null;
    if (!dia) throw new BadRequestException('Data inválida (use YYYY-MM-DD).');
    if (!colaboradorId) throw new BadRequestException('Entregador não informado.');
    const cfg = await this.perfilDeEntregador(tenantId, colaboradorId);
    // O MEI prestador tem uma porta só de pagamento, a que confere a nota de serviço (V169).
    if (ehPrestador(cfg.vinculo)) return this.pagarEntregador(tenantId, atorId, colaboradorId);
    const r: any = await this.db.execute(sql`
      select count(*)::int as entregas from pedido_externo
      where tenant_id = ${tenantId} and entregador_id = ${colaboradorId}
        and status = 'concluido'
        and (concluido_em at time zone 'America/Sao_Paulo')::date = ${dia}::date`);
    const entregas = Number((r.rows ?? r)[0]?.entregas ?? 0);
    const v = this.calcular(cfg, entregas);
    await this.db.execute(sql`
      insert into entregador_fechamento
        (tenant_id, colaborador_id, data_ref, modelo, entregas, diaria_centavos, taxas_centavos, total_centavos, criado_por)
      values (${tenantId}, ${colaboradorId}, ${dia}, ${cfg.modelo}, ${entregas}, ${v.diaria}, ${v.taxas}, ${v.total}, ${atorId})
      on conflict (tenant_id, colaborador_id, data_ref) do update set
        modelo = excluded.modelo, entregas = excluded.entregas,
        diaria_centavos = excluded.diaria_centavos, taxas_centavos = excluded.taxas_centavos,
        total_centavos = excluded.total_centavos, criado_por = excluded.criado_por, criado_em = now()`);
    return { ok: true, entregas, ...v };
  }

  // App do entregador: meus ganhos ESTIMADOS do período. Diferente do fechamento do gestor
  // (que só conta 'concluido' = conferido/pagável), a estimativa do app inclui as entregas
  // que o entregador já CONFIRMOU com código ('entregue'), ainda pendentes de conferência no
  // atendimento — assim a taxa entra no "Meus ganhos estimados" na hora. Se o pedido for
  // cancelado no atendimento, o status deixa de ser entregue/concluido → sai da estimativa
  // sozinho (e do pagamento, que já era só 'concluido'). Base 'real' soma a taxa do pedido;
  // 'fixa' usa o valor fixo por entrega do perfil.
  async ganhos(user: AuthUser) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    const cfg = await this.perfilDeEntregador(user.tenantId, user.colaboradorId);
    const { inicio, fim } = await this.janelaDe(this.db, user.tenantId, user.colaboradorId, cfg, false);
    const r: any = await this.db.execute(sql`
      select
        count(*) filter (where status in ('entregue', 'concluido'))::int as entregas,
        coalesce(round(sum(coalesce(taxa_entrega, 0)) filter (where status in ('entregue', 'concluido')) * 100), 0)::bigint as taxas_centavos,
        count(*) filter (where status = 'entregue')::int as pendentes
      from pedido_externo
      where tenant_id = ${user.tenantId}
        and entregador_id = ${user.colaboradorId}
        and entregador_fechamento_id is null
        and (coalesce(concluido_em, entregue_em) at time zone 'America/Sao_Paulo')::date
            between ${inicio}::date and ${fim}::date`);
    const row = (r.rows ?? r)[0] ?? {};
    const entregas = Number(row.entregas ?? 0);
    const taxasReaisCentavos = Number(row.taxas_centavos ?? 0);
    const pendentesConferencia = Number(row.pendentes ?? 0);
    const v = this.calcular(cfg, entregas, taxasReaisCentavos);
    return {
      entregas,
      pendentesConferencia, // entregas confirmadas aguardando a conferência no atendimento
      estimado: pendentesConferencia > 0, // o app rotula "Meus ganhos estimados" quando há pendência
      periodicidade: cfg.periodicidade ?? 'dia',
      periodo: { inicio, fim },
      ...v,
    };
  }

  /**
   * AE-12 (08/12/2026) — o cartão "A acertar com a loja" do app: as MINHAS comandas em aberto e a soma por forma com o troco, o
   * mesmo número da gaveta do acerto na loja (`AcertoEntregadorService.doAppDoEntregador`). O entregador é o do token — a rota
   * não recebe id nenhum, nem na URL nem no corpo: ninguém lê o acerto de outro pelo app.
   */
  async aAcertarComALoja(user: AuthUser) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    // O módulo do delivery exporta o serviço (o `app-sobe.spec` cobra a dependência opcional preenchida); sem ele, "não li".
    if (!this.acerto) throw new ServiceUnavailableException('O acerto com a loja não está disponível agora. Tente de novo.');
    return this.acerto.doAppDoEntregador(user.tenantId, user.colaboradorId);
  }

  // ===== E5 (gestor) — fechamento e pagamento do entregador =====
  // Lista cada entregador com os ganhos PENDENTES (entregas concluídas e não acertadas)
  // do período dele. Base do "fechamento do dia/semana/quinzena" no Delivery.
  async fechamentoEntregadores(tenantId: string) {
    const ents = await this.delivery.listarEntregadores(tenantId);
    // Turno (caixa de entregas) aberto + quem JÁ foi pago NELE — o botão vira "Pago" (disable)
    // até abrir um novo turno, evitando pagar duas vezes. 1 query p/ todos (não por entregador).
    // Ao abrir novo turno, os fechamentos ficam no caixa antigo → pagoNoTurno volta a false.
    const cx: any = await this.db.execute(sql`
      select id from caixa_sessao
      where tenant_id = ${tenantId} and status = 'aberta' and origem = 'delivery' limit 1`);
    const sessaoId = (cx.rows ?? cx)[0]?.id ?? null;
    const pagos = new Map<string, number>();
    if (sessaoId) {
      const rp: any = await this.db.execute(sql`
        select ef.colaborador_id, coalesce(sum(ef.total_centavos), 0)::bigint as total
        from entregador_fechamento ef
        join lancamento_caixa lc on lc.id = ef.lancamento_caixa_id
        where ef.tenant_id = ${tenantId} and lc.sessao_id = ${sessaoId}
        group by ef.colaborador_id`);
      for (const r of rp.rows ?? rp) pagos.set(String(r.colaborador_id), Number(r.total));
    }
    // O que cada um ainda tem a apresentar à loja (AE-10): a coluna "Em aberto com a loja" e o "Depois de receber" do aviso do
    // "Finalizar e pagar". Uma leitura para todos. Sem ela (o serviço não veio ou a leitura falhou), `emAberto: null`: a tela diz
    // que não leu — nunca "nada em aberto" (V37).
    const abertas = this.acerto
      ? await this.acerto.emAbertoParaOPagamento(tenantId).catch((e: any) => {
          this.logger.warn(`fechamento: o que os entregadores têm em aberto não foi lido (${e?.message ?? e})`);
          return null;
        })
      : null;
    const linhas: any[] = [];
    const contas = await this.pagamentoEmAberto(this.db, tenantId, (ents as any[]).map((e) => String(e.id)));
    for (const e of ents as any[]) {
      const { cfg, periodo, entregas, taxasReaisCentavos, diaria, taxas, total, comNota } = contas.get(String(e.id))!;
      const v = { diaria, taxas, total };
      const pagoCentavos = pagos.get(String(e.id)) ?? 0;
      // As comandas em aberto entram no período em que forem recebidas (hoje): o pagamento delas é a MESMA conta, com cada uma como
      // uma entrega concluída e a taxa dela (`pagarEntregador` soma assim depois do recebimento). Com a nota do MEI anexada, o
      // pagamento é só do que ela cobre: receber a comanda não muda o valor.
      const ab = abertas?.porEntregador.get(String(e.id)) ?? null;
      const depois = ab && ab.comandas > 0 && !comNota ? this.calcular(cfg, entregas + ab.comandas, taxasReaisCentavos + ab.taxasCentavos) : null;
      linhas.push({
        colaboradorId: e.id,
        nome: e.nome,
        vinculo: cfg.vinculo,
        // Do MEI: sem a nota anexada, o pagamento não sai (a tela trava o "Finalizar e pagar").
        nfse: !ehPrestador(cfg.vinculo) ? 'nao_se_aplica' : comNota ? 'anexada' : 'falta',
        modelo: cfg.modelo,
        baseTaxa: cfg.baseTaxa ?? 'real',
        periodicidade: cfg.periodicidade ?? 'dia',
        periodo,
        entregas,
        ...v,
        turnoAberto: !!sessaoId, // sem caixa de entregas aberto não há como pagar (sangria)
        // já pago neste turno → botão "Pago" (disable até novo turno). O MEI com mais a receber segue aberto: a nota seguinte paga as
        // entregas que ela cobre, sem diária para repetir, e a nota é a trava de cada pagamento.
        pagoNoTurno: pagoCentavos > 0 && !(ehPrestador(cfg.vinculo) && total > 0),
        pagoCentavos,
        emAberto: abertas
          ? {
              comandas: ab?.comandas ?? 0,
              apresentar: ab?.soma.total.apresentar ?? 0,
              formas: (ab?.soma.formas ?? []).map((f) => ({ grupo: f.grupo, rotulo: f.rotulo, apresentar: f.apresentar })),
              incompleto: abertas.incompleto,
            }
          : null,
        depoisDeReceber: depois ? { entregas: entregas + ab!.comandas, ...depois } : null,
      });
    }
    return linhas;
  }

  // Fecha e PAGA o entregador: soma as entregas pendentes do período, registra o
  // fechamento (append-only), gera a SANGRIA no caixa de entregas aberto e marca os
  // pedidos como acertados (não pagam de novo). Cancelados nunca entram (não são
  // 'concluido'), então o cancelamento na conferência já abate naturalmente.
  //
  // Tudo numa transação, com a trava DESTE entregador antes de ler os pedidos: dois cliques juntos (ou dois gestores) liam
  // os mesmos pedidos e pagavam em dobro, e uma falha no meio deixava o fechamento sem a sangria. Outro entregador não espera.
  async pagarEntregador(tenantId: string, atorId: string | null, colaboradorId: string) {
    const gravado = (await this.perfisGravados(this.db, tenantId, [colaboradorId])).get(String(colaboradorId))!;
    return this.db.transaction(async (tx: any) => {
      // `for no key update`: segura o pagamento concorrente sem travar quem só referencia a pessoa (ponto, escala, pedidos).
      const nomeRow: any = await tx.execute(
        sql`select nome, vinculo::text as vinculo from colaborador where id = ${colaboradorId} and tenant_id = ${tenantId} for no key update`,
      );
      const nomeEnt = (nomeRow.rows ?? nomeRow)[0]?.nome ?? 'Entregador';
      // O vínculo relido com a pessoa travada: do MEI prestador, só por entrega, e só com a nota de serviço.
      const vinculo: string | null = (nomeRow.rows ?? nomeRow)[0]?.vinculo ?? null;
      const cfg = perfilQueVale(gravado, vinculo);
      const nadaAPagar = () => new BadRequestException('Nada a pagar para este entregador no período.');
      // Do MEI, a nota de serviço, travada até o fim: sem ela, nada sai do caixa.
      const nota = ehPrestador(vinculo) ? await notaDoPagamento(tx, tenantId, colaboradorId) : null;
      if (ehPrestador(vinculo) && !nota) {
        const aberto = (await this.pagamentoEmAberto(tx, tenantId, [colaboradorId])).get(String(colaboradorId));
        throw (aberto?.total ?? 0) > 0 ? semNfse() : nadaAPagar();
      }
      // Pedidos a acertar (guarda os ids p/ marcar exatamente estes): os da janela; com a nota, exatamente os que ela cobre.
      const janela = nota ? null : await this.janelaDe(tx, tenantId, colaboradorId, { vinculo, periodicidade: cfg.periodicidade }, true);
      const pedidos = await entregasUmaAUma(
        tx,
        tenantId,
        { id: colaboradorId, inicio: janela?.inicio ?? null, fim: janela?.fim ?? null, cobertas: nota?.pedidos },
        !!nota,
      );
      const entregas = pedidos.length;
      const v = this.calcular(cfg, entregas, pedidos.reduce((s, p) => s + p.taxaCentavos, 0));
      if (nota) conferirNota(nota, entregas, v.total);
      if (v.total <= 0) throw nadaAPagar();
      const { inicio, fim } = janela ?? { inicio: pedidos[0].dia, fim: pedidos[entregas - 1].dia };

      // Caixa de entregas aberto (a sangria sai daqui). `for share`: ele não fecha no meio do pagamento.
      const cx: any = await tx.execute(sql`
        select id, unidade_id from caixa_sessao
        where tenant_id = ${tenantId} and status = 'aberta' and origem = 'delivery' limit 1 for share`);
      const sessao = (cx.rows ?? cx)[0];
      const sessaoId = sessao?.id ?? null;
      if (!sessaoId)
        throw new BadRequestException('Abra o caixa de entregas para registrar o pagamento (sangria).');
      // A loja do lançamento: a da sessão. O caixa de entregas nasce SEM loja (é um por empresa, `abrirSessao`): aí vale a loja dos
      // pedidos pagos, se forem todos de uma só. De lojas diferentes (ou sem loja) fica sem loja: não se atribui por palpite.
      const lojasDosPedidos = [...new Set(pedidos.map((p) => p.unidadeId).filter(Boolean))] as string[];
      const lojaDoLancamento: string | null = sessao.unidade_id ?? (lojasDosPedidos.length === 1 ? lojasDosPedidos[0] : null);

      const rotulos: Record<string, string> = {
        diaria_taxas: 'diária + taxas',
        so_diaria: 'só diária',
        so_taxas: 'só taxas',
        so_taxa_fixa: 'só taxa fixa',
        diaria_taxas_fixas: 'diária + taxa fixa/entrega',
      };
      const descr = `Pagamento ao entregador ${nomeEnt} — ${rotulos[cfg.modelo] ?? cfg.modelo} · ${entregas} entrega(s) · ${inicio}..${fim}`;

      // 1) Fechamento (append-only).
      const fech: any = await tx.execute(sql`
        insert into entregador_fechamento
          (tenant_id, colaborador_id, data_ref, modelo, entregas, diaria_centavos, taxas_centavos,
           total_centavos, periodo_inicio, periodo_fim, base_taxa, criado_por)
        values (${tenantId}, ${colaboradorId}, ${fim}, ${cfg.modelo}, ${entregas}, ${v.diaria}, ${v.taxas},
           ${v.total}, ${inicio}::date, ${fim}::date, ${cfg.baseTaxa ?? 'real'}, ${atorId})
        returning id`);
      const fechamentoId = (fech.rows ?? fech)[0].id;
      if (nota) await ligarNotaAoPagamento(tx, tenantId, nota.id, fechamentoId);

      // 2) Sangria no caixa de entregas (saída em dinheiro).
      const lc: any = await tx.execute(sql`
        insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, categoria, forma, descricao, sessao_id, criado_por_id, data)
        values (${tenantId}, ${lojaDoLancamento}, 'saida', ${(v.total / 100).toFixed(2)}, 'pagamento_entregador', 'dinheiro',
                ${descr}, ${sessaoId}, ${atorId}, ${hojeISO()})
        returning id`);
      const lancamentoId = (lc.rows ?? lc)[0].id;
      await tx.execute(sql`update entregador_fechamento set lancamento_caixa_id = ${lancamentoId} where id = ${fechamentoId}`);

      // 3) Marca os pedidos como acertados (não pagam de novo). Usa inArray do Drizzle — o
      // `id = any(${ids}::uuid[])` no template sql serializava o array errado (o ::uuid[] recebia
      // o UUID cru, sem chaves) → "malformed array literal". Set-based, 1 query. Só os ainda sem acerto: se algum
      // mudou no meio, nada do pagamento fica.
      const ids = pedidos.map((p) => p.id);
      const marcados = await tx
        .update(pedidoExterno)
        .set({ entregadorFechamentoId: fechamentoId })
        .where(and(eq(pedidoExterno.tenantId, tenantId), inArray(pedidoExterno.id, ids), isNull(pedidoExterno.entregadorFechamentoId)))
        .returning({ id: pedidoExterno.id });
      if (marcados.length !== entregas) throw new ConflictException('Os pedidos deste entregador mudaram durante o pagamento. Tente de novo.');
      return { ok: true, fechamentoId, entregas, ...v, descricao: descr };
    });
  }

  // ===== E6 — MULTI-PARADA (saída/roteiro) + rastreio =====
  private basePublica(): string {
    return (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/$/, '');
  }

  /**
   * As coordenadas de uma entrega JÁ FEITA, para medir o km da saída (`km-das-saidas.service`): a mesma fonte do rastreio. Sem rua e
   * sem endereço escrito, só a posição guardada e a da plataforma — o geocodificador receberia "Brasil" e devolveria o centro do
   * país, e a saída ganharia milhares de quilômetros.
   */
  async coordenadaDaEntrega(tenantId: string, p: any): Promise<{ lat: number; lng: number } | null> {
    if (String(p.endereco_rua ?? '').trim() || String(p.endereco ?? '').trim()) return this.coordDoPedido(tenantId, p);
    const r: any = await this.db.execute(sql`
      select lat, lng from entregador_chegada where pedido_id = ${p.id} and tenant_id = ${tenantId} and lat is not null and lng is not null`);
    const c = (r.rows ?? r)[0];
    return c ? { lat: Number(c.lat), lng: Number(c.lng) } : posicaoDaPlataforma(p.canal, p.raw);
  }

  // Coord do pedido: cache (entregador_chegada) senão geocode (Nominatim) + cacheia.
  private async coordDoPedido(tenantId: string, p: any): Promise<{ lat: number; lng: number } | null> {
    // Pedido ALTERADO depois da posição guardada (mig 362 — o endereço pode ter mudado): a posição do endereço antigo
    // sai e o caminho é refeito pelo novo; o aviso de "chegando" volta a valer para ele.
    const c: any = await this.db.execute(sql`
      select c.lat, c.lng, (pe.alterado_em is not null and pe.alterado_em > c.criado_em) as velha
        from entregador_chegada c
        left join pedido_externo pe on pe.id = c.pedido_id
       where c.pedido_id = ${p.id}`);
    let row = (c.rows ?? c)[0];
    if (row?.velha) {
      await this.db.execute(sql`delete from entregador_chegada where pedido_id = ${p.id}`);
      row = undefined;
    }
    if (row && row.lat != null && row.lng != null) {
      const lat = Number(row.lat), lng = Number(row.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }
    // A posição que o iFood e a 99 mandaram no pedido (ponte do chat, parte A2): exata — vem antes de procurar o endereço
    // pelo texto (que erra rua de nome repetido, número que o mapa não tem, condomínio). Guardada como a geocodificada.
    const daPlataforma = posicaoDaPlataforma(p.canal, p.raw);
    if (daPlataforma) {
      await this.cachearChegada(tenantId, p.id, daPlataforma.lat, daPlataforma.lng);
      return daPlataforma;
    }
    // Resolve o destino pelo endereço DESTE pedido — NÃO o "principal" do cliente. (Antes pegava
    // o cliente_endereco por principal/recente: dois pedidos do mesmo cliente em endereços
    // diferentes caíam no mesmo destino → rastreio "travado" no mesmo trajeto.)
    const rua = String(p.endereco_rua ?? '').trim();
    const num = String(p.endereco_numero ?? '').trim();
    const bairro = String(p.endereco_bairro ?? '').trim();
    // (a) casa o endereço do pedido com um endereço SALVO do cliente que JÁ tenha coords.
    if (p.cliente_id && rua) {
      const ce: any = await this.db.execute(sql`
        select lat, lng from cliente_endereco
        where cliente_id = ${p.cliente_id} and lat is not null and lng is not null
          and lower(coalesce(logradouro, '')) = lower(${rua})
          and (${num} = '' or coalesce(numero, '') = ${num})
        order by criado_em desc limit 1`);
      const e0 = (ce.rows ?? ce)[0];
      if (e0) {
        const lat = Number(e0.lat), lng = Number(e0.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          await this.cachearChegada(tenantId, p.id, lat, lng);
          return { lat, lng };
        }
      }
    }
    // (b) geocode do endereço DO PEDIDO, enriquecido com a cidade do cliente (muitos endereços
    // são salvos sem cidade nem coords). Resolvendo: cacheia por pedido E preenche o
    // cliente_endereco (conserta o frete por raio dali pra frente).
    let cidade: string | null = null;
    if (p.cliente_id) {
      const cc: any = await this.db.execute(sql`
        select cidade from cliente_endereco
        where cliente_id = ${p.cliente_id} and cidade is not null and cidade <> '' limit 1`);
      cidade = (cc.rows ?? cc)[0]?.cidade ?? null;
    }
    const end =
      montarEndereco([rua || p.endereco, num, bairro, cidade, 'Brasil']) || String(p.endereco ?? '');
    const g = end ? await geocode(end).catch(() => null) : null;
    if (g) {
      await this.cachearChegada(tenantId, p.id, g.lat, g.lng);
      if (p.cliente_id && rua) {
        await this.db
          .execute(sql`update cliente_endereco set lat = ${String(g.lat)}, lng = ${String(g.lng)}
                       where cliente_id = ${p.cliente_id} and lat is null
                         and lower(coalesce(logradouro, '')) = lower(${rua})
                         and (${num} = '' or coalesce(numero, '') = ${num})`)
          .catch(() => {});
      }
      return g;
    }
    return null;
  }

  private async cachearChegada(tenantId: string, pedidoId: string, lat: number, lng: number) {
    await this.db
      .execute(sql`insert into entregador_chegada (tenant_id, pedido_id, lat, lng)
                   values (${tenantId}, ${pedidoId}, ${lat}, ${lng}) on conflict (pedido_id) do nothing`)
      .catch(() => {});
  }

  // Matriz de DURAÇÕES (segundos) entre todos os pontos via OSRM /table — 1 chamada pega
  // todos os pares (o `--max-table-size 3000` cobre de sobra uma saída de ≤15 paradas).
  // m[i][j] = seg de i→j. null se OSRM fora → o chamador cai na reta.
  private async matrizDuracaoOsrm(
    coords: { lat: number; lng: number }[],
  ): Promise<number[][] | null> {
    const base = (process.env.OSRM_URL || '').replace(/\/$/, '');
    if (!base || coords.length < 2) return null;
    try {
      const pts = coords.map((c) => `${c.lng},${c.lat}`).join(';');
      const url = `${base}/table/v1/driving/${pts}?annotations=duration`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const j: any = await res.json();
      if (j?.code !== 'Ok' || !Array.isArray(j.durations)) return null;
      return j.durations as number[][]; // seg; pode ter null p/ par inalcançável
    } catch {
      return null; // OSRM fora / timeout → sem matriz
    }
  }

  // Fase 3 — ROTEIRIZAÇÃO POR PRAZO. A cada parada vai no pedido MAIS URGENTE (prazo mais
  // próximo do fim, mesmo o mais longe), MAS encaixa um mais PERTO antes se ele chega no
  // prazo dele E, depois dele, o urgente ainda chega a tempo (regra do gestor). Prazo =
  // confirmado_em (aceito) + cardapio_config.tempo_entrega_min; fallback criado_em. Tempos de
  // rua reais (OSRM /table); reta ÷ vel. urbana como fallback. Handover de 2 min por parada
  // entra na conta. Sem prazo (tempo_entrega_min vazio) / sem coords da loja → degrada pro
  // vizinho-mais-próximo. Pedidos sem coordenada vão pro fim.
  private async roteirizar(tenantId: string, prontos: any[]): Promise<any[]> {
    if (prontos.length <= 1) return prontos;
    const cfg: any = await this.db.execute(
      sql`select end_lat, end_lng, tempo_entrega_min from cardapio_config where tenant_id = ${tenantId} limit 1`,
    );
    const loja = (cfg.rows ?? cfg)[0];
    // Sem o endereço da loja no mapa (vazio, metade ou 0,0), a ordem fica a dos pedidos — nunca a rota a partir do 0,0 (ERR-1782).
    const origem = coordenadaDoCadastro(loja?.end_lat, loja?.end_lng);
    if (!origem) return prontos;

    // Coords + prazo (ms) de cada pedido.
    const tempoEntregaMin = Number(loja?.tempo_entrega_min);
    const temPrazo = Number.isFinite(tempoEntregaMin) && tempoEntregaMin > 0;
    const pts: { p: any; coord: { lat: number; lng: number } | null; prazo: number | null }[] = [];
    for (const p of prontos) {
      const coord = await this.coordDoPedido(tenantId, p);
      let prazo: number | null = null;
      if (temPrazo) {
        const base = p.confirmado_em ?? p.criado_em;
        const t = base ? new Date(base).getTime() : NaN;
        if (Number.isFinite(t)) prazo = t + tempoEntregaMin * 60000;
      }
      pts.push({ p, coord, prazo });
    }
    const comCoord = pts.filter((x) => x.coord);
    const semCoord = pts.filter((x) => !x.coord);
    if (comCoord.length <= 1) return prontos;

    // Matriz de durações: índice 0 = loja, 1..N = paradas. Reta ÷ velocidade se OSRM fora.
    const coordsAll = [origem, ...comCoord.map((x) => x.coord!)];
    const M = await this.matrizDuracaoOsrm(coordsAll);
    const VEL_MS = 6.1; // ~22 km/h urbano (fallback)
    const dur = (i: number, j: number): number => {
      const v = M?.[i]?.[j];
      if (v != null && Number.isFinite(v)) return v as number;
      const a = coordsAll[i], b = coordsAll[j];
      return this.distanciaM(a.lat, a.lng, b.lat, b.lng) / VEL_MS;
    };

    const SERVICE_S = 120; // handover por parada (2 min) — entra na conta do prazo
    const prazoDe = new Map<number, number | null>();
    comCoord.forEach((x, i) => prazoDe.set(i + 1, x.prazo));

    const ordem: number[] = []; // índices na matriz (1..N)
    const rest = comCoord.map((_, i) => i + 1);
    let cur = 0; // loja
    let t = Date.now();
    while (rest.length) {
      // Mais urgente = menor prazo (null = +Inf); desempata pelo mais perto.
      let U = rest[0];
      for (const i of rest) {
        const ci = prazoDe.get(i) ?? Infinity;
        const cu = prazoDe.get(U) ?? Infinity;
        if (ci < cu || (ci === cu && dur(cur, i) < dur(cur, U))) U = i;
      }
      // Atalho seguro: o mais perto que chega no prazo DELE e deixa o urgente no prazo.
      let escolhido = U;
      let melhor = dur(cur, U);
      for (const c of rest) {
        if (c === U) continue;
        const dcc = dur(cur, c);
        if (dcc >= melhor) continue;
        const pc = prazoDe.get(c);
        const cOk = pc == null || t + dcc * 1000 <= pc;
        const pu = prazoDe.get(U);
        const uOk = pu == null || t + (dcc + SERVICE_S + dur(c, U)) * 1000 <= pu;
        if (cOk && uOk) {
          escolhido = c;
          melhor = dcc;
        }
      }
      ordem.push(escolhido);
      t += (dur(cur, escolhido) + SERVICE_S) * 1000;
      cur = escolhido;
      rest.splice(rest.indexOf(escolhido), 1);
    }
    const ordenados = ordem.map((i) => comCoord[i - 1].p);
    return [...ordenados, ...semCoord.map((x) => x.p)];
  }

  // Saída ATIVA (em_rota) do entregador + paradas ordenadas. { saida:null } se não há.
  async saidaAtiva(tenantId: string, colaboradorId: string) {
    const s: any = await this.db.execute(sql`
      select id, status, total_paradas from entregador_saida
      where tenant_id = ${tenantId} and colaborador_id = ${colaboradorId} and status = 'em_rota'
      order by criado_em desc limit 1`);
    const saida = (s.rows ?? s)[0];
    if (!saida) return { saida: null, paradas: [] as any[] };
    // Drizzle (camelCase) — o resumo() lê camelCase (p.codigoEntrega/clienteNome/enderecoNumero).
    // Com `select *` (raw, snake_case) o precisaCodigo saía FALSE → o app não mostrava o campo do
    // código na parada da saída e não dava pra finalizar a entrega (nem ir pra próxima).
    const rows = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.saidaId, saida.id)))
      .orderBy(pedidoExterno.ordemParada);
    // PEDIDO CANCELADO SAI DO ROTEIRO (ERR-338, 31/10/2026): cancelar não mexe na saída, e o cancelado ficava como parada
    // pendente que não finaliza ("precisa estar em rota") — a saída nunca fechava e o entregador ficava preso, sem o botão
    // da fila. Vale também para a loja com servidor local: o cancelamento chega à nuvem pelo sync, sem evento nenhum.
    const vivas = rows.filter((p) => String(p.status) !== 'cancelado');
    const respostas = await this.respostasDoCliente(tenantId, vivas.map((p) => p.id));
    const { ctx, chat, logo } = await this.contextoDaLista(tenantId, vivas);
    const paradas = vivas.map((p) => ({
      ...this.resumo(p, ctx),
      ordemParada: p.ordemParada,
      entregue: ['entregue', 'concluido'].includes(String(p.status)),
      respostaDoCliente: respostas.get(p.id) ?? null,
      ultimaNoChat: chat.get(p.id) ?? null,
      logoDaLoja: logo(p),
    }));
    // Nada pendente (todas canceladas, ou concluídas pelo painel sem passar pelo app): a saída terminou.
    if (!paradas.some((p) => !p.entregue)) {
      await this.db.execute(sql`update entregador_saida set status = 'concluida', concluida_em = coalesce(concluida_em, now())
                                where id = ${saida.id} and status = 'em_rota'`);
      return { saida: null, paradas: [] as any[] };
    }
    return { saida: { id: saida.id, status: saida.status, totalParadas: saida.total_paradas }, paradas };
  }

  /**
   * Pedido cancelado na NUVEM (painel, chamado, sistema, canal) que estava num roteiro: se era a parada DA VEZ, o roteiro
   * anda na hora (o próximo cliente recebe o link, ou a saída fecha). Se havia parada antes dele, nada muda além de ele
   * sumir da lista — mandar o link do próximo agora avisaria um cliente antes da hora.
   */
  @OnEvent('pedido.cancelado')
  async aoCancelar(p: { tenantId: string; pedidoId: string }) {
    // O entregador da loja que estava com o pedido na rua recebe no app "desconsidere este pedido e siga para a próxima
    // entrega" (ou "volte à loja", sem outra parada na saída) — correção do dono no protótipo do cancelamento pelo cliente
    // (30/11/2026). Vale para todo cancelamento com ele na rua. Nunca rejeita; o roteiro anda do mesmo jeito.
    await avisarEntregadorDoCancelado(this.db, p.tenantId, p.pedidoId);
    let entregadorId: string | null = null;
    try {
      const [ped] = await this.db
        .select({ saidaId: pedidoExterno.saidaId, ordem: pedidoExterno.ordemParada, entregadorId: pedidoExterno.entregadorId })
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, p.tenantId), eq(pedidoExterno.id, p.pedidoId)));
      entregadorId = ped?.entregadorId ?? null;
      if (ped?.saidaId) {
        const antes: any = await this.db.execute(sql`
          select 1 from pedido_externo
          where tenant_id = ${p.tenantId} and saida_id = ${ped.saidaId} and ordem_parada < ${ped.ordem ?? 0}
            and status not in ('entregue', 'concluido', 'cancelado')
          limit 1`);
        if (!(antes.rows ?? antes).length) {
          await this.avancarSaida(p.tenantId, p.pedidoId); // já confere a vez de quem vem depois
          return;
        }
      }
    } catch (e: any) {
      this.logger.warn(`[roteiro] pedido cancelado ${p.pedidoId}: o roteiro não andou — ${e?.message ?? e}`);
    }
    // O cancelado podia estar antes de outro pedido do mesmo entregador (o despacho pelo painel): quem chegou à vez é avisado
    // agora. Só avisa quem não tem mais entrega antes — nunca um cliente antes da hora (`vez-do-cliente.ts`) — e só com o app do
    // entregador ligado: é o app que manda ele seguir para a próxima (ERR-1950).
    await this.avisarQuemChegouAVez({ tenantId: p.tenantId, entregadorId, comOAppLigado: true });
  }

  // O app pede a PRÓXIMA saída: se já há uma ativa, devolve; senão forma uma nova com os
  // pedidos prontos (até o máximo da loja), roteiriza e despacha atrelando ao entregador.
  // Envia o link de rastreio da PARADA 1 (o entregador está indo pra ela) — se não houver outra entrega dele antes, ainda na
  // rua (o despacho pelo painel logo antes): aí a parada 1 também espera a vez (`vez-do-cliente.ts`).
  async proximaSaida(user: AuthUser) {
    if (!this.ehEntregador(user)) throw new ForbiddenException('Apenas entregadores.');
    await this.recusarFilaAoPrestador(user);
    const ativa = await this.saidaAtiva(user.tenantId, user.colaboradorId);
    if (ativa.saida) return ativa;
    const max = Math.max(1, Number((await this.configPagamento(user.tenantId)).maxPedidosEntregador) || 1);
    const pr: any = await this.db.execute(sql`
      select * from pedido_externo
      where tenant_id = ${user.tenantId} and status = 'pronto' and tipo <> 'retirada' and saida_id is null
        and ${SEM_LOGISTICA_DO_CANAL}
        and ${pedidoSemTravaSql()}
        ${(await this.ofertas?.foraDasOfertas(user.tenantId)) ?? sql``}
      order by criado_em asc limit ${max}`);
    const prontos = pr.rows ?? pr;
    if (!prontos.length) return { saida: null, paradas: [] as any[] };
    const ordenados = await this.roteirizar(user.tenantId, prontos);
    const ins: any = await this.db.execute(sql`
      insert into entregador_saida (tenant_id, colaborador_id, status, total_paradas)
      values (${user.tenantId}, ${user.colaboradorId}, 'em_rota', ${ordenados.length}) returning id`);
    const saidaId = (ins.rows ?? ins)[0].id;
    let primeiraParada: string | null = null;
    for (let i = 0; i < ordenados.length; i++) {
      const p = ordenados[i];
      try {
        await this.delivery.avancar(user.tenantId, p.id, {
          entregadorId: user.colaboradorId,
          entregadorNome: user.nome ?? 'Entregador',
          skipRastreio: true, // multi-parada envia o link por parada ativa (abaixo), não de uma vez
          de: 'pronto', // o pronto que já saiu por outro caminho não conclui aqui sem o código (07/12/2026)
        });
      } catch (e) {
        // O cliente começou a alterar no meio (mig 517): o pedido fica fora desta saída.
        if (EntregadorService.recusouPelaTrava(e)) continue;
        /* já despachado/estado inesperado — segue */
      }
      await this.db.execute(sql`update pedido_externo set saida_id = ${saidaId}, ordem_parada = ${i + 1} where id = ${p.id}`);
      primeiraParada ??= String(p.id);
    }
    // O link vai à primeira parada QUE SAIU (a que ficou fora pela trava do cliente não está na rua) — se for a vez dela.
    if (primeiraParada) await this.enviarLinkNaVez(user.tenantId, primeiraParada);
    return this.saidaAtiva(user.tenantId, user.colaboradorId);
  }

  // Despacho ÚNICO (scan do app, /e/ web, painel) → manda o rastreio+código ao cliente.
  // Ouve o evento do DeliveryService (módulo cloud-only; no edge não há listener, e o
  // rastreio é conceito de nuvem mesmo). Multi-parada NÃO emite (envia por parada ativa).
  // A vez do cliente (07/12/2026): com outra entrega do mesmo entregador antes, ainda na rua, o link vai na vez dele.
  @OnEvent('pedido.despachado')
  async aoDespachar(p: { tenantId: string; pedidoId: string }) {
    await this.enviarLinkNaVez(p.tenantId, p.pedidoId);
  }

  /**
   * O link do rastreio pelo n8n da loja só a quem é a vez (`vez-do-cliente.ts`): quem saiu fora da vez ganha o registro da vez no
   * aviso de "saiu" e recebe o link quando o entregador vier até ele (`avisarQuemChegouAVez`). O entregador que não usa o app não tem
   * como dizer que está indo (ERR-1950): o link vai já na saída, ou esse cliente nunca o receberia. Sem conseguir ler a vez, manda
   * como sempre — a página do rastreio confere a vez de novo antes de mostrar o entregador. Nunca rejeita.
   */
  private async enviarLinkNaVez(tenantId: string, pedidoId: string): Promise<void> {
    const naVez = await estaNaVez(this.db, tenantId, pedidoId).catch((e: any) => {
      this.logger.warn(`[vez-do-cliente] pedido ${pedidoId}: a vez não foi lida — o link vai como sempre (${e?.message ?? e})`);
      return true;
    });
    if (naVez || (await this.ninguemDiraAVez(tenantId, pedidoId))) await this.enviarLinkRastreio(tenantId, pedidoId).catch(() => {});
  }

  /**
   * A loja que avisa pelo n8n, com um entregador que não usa o app neste turno: o aviso da vez não vai sair. Na loja da API oficial o
   * "saiu" já leva o botão do acompanhamento, então nada muda. Não deu para ler: não (o link vai na vez). Nunca rejeita.
   */
  private async ninguemDiraAVez(tenantId: string, pedidoId: string): Promise<boolean> {
    try {
      const r: any = await this.db.execute(sql`
        select p.entregador_id::text as entregador,
               coalesce((select c.provedor from cardapio_config c where c.tenant_id = p.tenant_id limit 1), 'evolution') as provedor
          from pedido_externo p
         where p.tenant_id = ${tenantId}::uuid and p.id = ${pedidoId}::uuid`);
      const l = (r?.rows ?? r ?? [])[0];
      return !!l && l.provedor !== 'cloud' && !(await entregadorUsaOAppNoTurno(this.db, tenantId, l.entregador));
    } catch (e: any) {
      this.logger.warn(`[vez-do-cliente] pedido ${pedidoId}: não deu para saber se o entregador usa o app — o link vai na vez (${e?.message ?? e})`);
      return false;
    }
  }

  // Envia o link público de rastreio ao cliente (webhook n8n). Best-effort. true = o n8n da loja aceitou o envio (sem o pedido, o
  // telefone, o rastreio, um canal que o Regem avisa ou o robô da loja: false). Na loja da API oficial, sempre false: lá o "saiu
  // para entrega" já leva o botão do acompanhamento, e nada vai ao n8n (`enviarEventoWebhook`, ERR-2115).
  private async enviarLinkRastreio(tenantId: string, pedidoId: string): Promise<boolean> {
    const [ped] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!ped || !ped.clienteTelefone || !ped.rastreioToken) return false;
    // iFood, 99 e os integrados não recebem mensagem pelo WhatsApp do Regem (ERR-342; o mesmo motivo do #391).
    if (!DeliveryService.podeAvisarPeloWhatsapp(ped.canal)) return false;
    const codigoEntrega =
      ped.tipo !== 'retirada' && !['ifood', '99food'].includes(String(ped.canal)) && ped.codigoEntrega
        ? String(ped.codigoEntrega)
        : null;
    return this.cliente.enviarEventoWebhook(tenantId, {
      evento: 'rastreio',
      telefone: String(ped.clienteTelefone).replace(/\D/g, ''),
      cliente: ped.clienteNome,
      numero: ped.numero,
      rastreioUrl: `${this.basePublica()}/r/${ped.rastreioToken}`,
      codigoEntrega, // o cliente informa ao entregador na entrega
    });
  }

  // Após uma parada virar ENTREGUE (ou cancelada): a vez do PRÓXIMO cliente — regra do usuário, confirmada pelo dono em
  // 07/12/2026 (`delivery/vez-do-cliente.ts`): o cliente só acompanha o entregador quando ele está a caminho DELE. Quem saiu fora
  // da vez recebe agora "o entregador está indo até você" (o registro da vez, mig 568); a parada de uma saída que começou antes
  // desta regra (sem o registro) recebe o link do rastreio de sempre. Era a última parada: conclui a saída. Chamado no finalizar
  // do entregador (`peloEntregador`: foi ELE quem terminou a entrega, no app — é o que diz que está indo ao próximo) e no
  // cancelamento pela loja (aí, só com o app dele ligado — ERR-1950).
  async avancarSaida(tenantId: string, pedidoId: string, opcoes: { peloEntregador?: boolean } = {}) {
    const [ped] = await this.db
      .select({ saidaId: pedidoExterno.saidaId, ordem: pedidoExterno.ordemParada, entregadorId: pedidoExterno.entregadorId })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
    if (ped?.saidaId) {
      const prox: any = await this.db.execute(sql`
        select id from pedido_externo
        where tenant_id = ${tenantId} and saida_id = ${ped.saidaId} and ordem_parada > ${ped.ordem ?? 0}
          and status not in ('entregue', 'concluido', 'cancelado')
        order by ordem_parada asc limit 1`);
      const proxId = (prox.rows ?? prox)[0]?.id;
      if (proxId) {
        // Sem o registro da vez = a saída começou antes desta regra. Na dúvida (erro de leitura), não manda: o registro manda.
        if (!(await temRegistroDaVez(this.db, tenantId, String(proxId)).catch(() => true)))
          await this.enviarLinkRastreio(tenantId, proxId).catch(() => {});
      } else {
        await this.db.execute(sql`update entregador_saida set status = 'concluida', concluida_em = now()
                                  where id = ${ped.saidaId} and status = 'em_rota'`);
      }
    }
    // Quem chegou à vez agora: a próxima parada da saída, ou o pedido do painel que saiu logo depois deste com o mesmo entregador.
    await this.avisarQuemChegouAVez({ tenantId, entregadorId: ped?.entregadorId ?? null, comOAppLigado: !opcoes.peloEntregador });
  }

  /**
   * A VEZ DO CLIENTE (pedido do dono, 07/12/2026 — `delivery/vez-do-cliente.ts`): avisa "o entregador está indo até você" a quem
   * saiu fora da vez com ESTE entregador e agora não tem mais entrega antes: ele concluiu a de antes no app, ou a loja a cancelou com
   * o app dele ligado (`comOAppLigado`). A entrega de antes fechada pela loja (o painel, o acerto) não passa por aqui: ela não diz
   * que ele está indo a lugar nenhum (ERR-1950). A vez de avisar é pega por gravação condicional — uma vez por pedido, mesmo com
   * dois toques juntos. Loja da API oficial: o aviso pelo Delivery (`avisarQueEstaIndo`); as outras: o link do rastreio pelo n8n da
   * loja, como a saída de várias paradas sempre fez. Só na nuvem. Nunca rejeita (V3). Devolve quantos pedidos tiveram a vez pega
   * agora.
   */
  async avisarQuemChegouAVez(filtro: { tenantId: string; entregadorId: string | null; comOAppLigado?: boolean }): Promise<number> {
    if (ehServidorLocal() || !filtro.entregadorId) return 0;
    const { tenantId, entregadorId, comOAppLigado } = filtro;
    let pegos = 0;
    try {
      for (const pedidoId of await quemChegouAVez(this.db, { tenantId, entregadorId, comOAppLigado })) {
        if (!(await pegarOAvisoDaVez(this.db, tenantId, pedidoId))) continue;
        pegos++;
        const r = await this.delivery.avisarQueEstaIndo(tenantId, pedidoId);
        if (r === null) {
          const foi = await this.enviarLinkRastreio(tenantId, pedidoId).catch(() => false);
          await anotarOAvisoDaVez(
            this.db,
            tenantId,
            pedidoId,
            foi ? 'o link do rastreio foi ao n8n da loja' : 'o link do rastreio não foi ao n8n da loja (sem o robô, o telefone ou o rastreio)',
          );
        } else {
          await anotarOAvisoDaVez(this.db, tenantId, pedidoId, r.saiu ? 'enviado' : `não saiu: ${r.motivo ?? 'sem motivo'}`);
        }
      }
    } catch (e: any) {
      this.logger.warn(`[vez-do-cliente] os avisos de quem chegou à vez não foram conferidos — ${e?.message ?? e}`);
    }
    return pegos;
  }

  private rodandoAVez = false;
  private limpezaDaVezEm = 0;

  // ONDE RODA: só na nuvem — o registro da vez (`pedido_aviso_vez`, mig 568) mora lá (a guarda abaixo). Só arruma o registro: quem foi
  // entregue, cancelado ou saiu há mais de 2 horas deixa de esperar. NÃO avisa ninguém: o "entregue" da loja chega pelo sincronismo
  // no acerto, com o entregador no balcão, e era daqui que saía o "está indo até você" da madrugada (ERR-1950). `soDaEmpresa`: só no
  // teste (V32).
  @Interval(5 * 60_000)
  async rotinaDaVezDoCliente(soDaEmpresa?: string): Promise<void> {
    if (ehServidorLocal() || this.rodandoAVez) return;
    this.rodandoAVez = true;
    try {
      await encerrarQuemNaoEspera(this.db, soDaEmpresa).catch((e: any) => this.logger.warn(`[vez-do-cliente] quem não espera mais: ${e?.message ?? e}`));
      if (!soDaEmpresa && Date.now() - this.limpezaDaVezEm > 60 * 60_000) {
        this.limpezaDaVezEm = Date.now();
        await limparRegistrosDaVez(this.db).catch((e: any) => this.logger.warn(`[vez-do-cliente] limpeza: ${e?.message ?? e}`));
      }
    } finally {
      this.rodandoAVez = false;
    }
  }

  // Rota real (OSRM self-hosted) do entregador até o destino, p/ desenhar no rastreio do
  // cliente. Geometria polyline6 (o front decodifica). FALLBACK: sem OSRM_URL ou OSRM fora
  // → null (o rastreio segue sem a linha, sem quebrar). Timeout curto p/ não pendurar.
  private async rotaOsrm(
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
  ): Promise<{ geometry: string; duracaoMin: number; distanciaM: number } | null> {
    const base = (process.env.OSRM_URL || '').replace(/\/$/, '');
    if (!base) return null;
    try {
      const url =
        `${base}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}` +
        `?overview=full&geometries=polyline6`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const j: any = await res.json();
      const rt = j?.routes?.[0];
      if (j?.code !== 'Ok' || !rt?.geometry) return null;
      return {
        geometry: String(rt.geometry),
        duracaoMin: Math.max(1, Math.round(Number(rt.duration) / 60)),
        distanciaM: Math.round(Number(rt.distance)),
      };
    } catch {
      return null; // OSRM fora / timeout → sem rota
    }
  }

  // Cache de rota por pedido: só RECALCULA quando o entregador ANDOU (> 100 m) desde o
  // último cálculo (regra do gestor: "quando o entregador andar"), ou sem cache / velho
  // demais. Evita bater no OSRM a cada poll de cada viewer. Se o OSRM falhar agora mas havia
  // cache, mantém o traçado anterior.
  private rotaCache = new Map<
    string,
    { pos: { lat: number; lng: number }; dest: { lat: number; lng: number }; rota: any; ts: number }
  >();
  private async rotaComCache(
    chave: string,
    pos: { lat: number; lng: number },
    dest: { lat: number; lng: number },
  ) {
    const MOVEU_M = 100;
    const MAX_MS = 5 * 60 * 1000;
    const c = this.rotaCache.get(chave);
    const agora = Date.now();
    if (
      c &&
      agora - c.ts < MAX_MS &&
      this.distanciaM(c.pos.lat, c.pos.lng, pos.lat, pos.lng) < MOVEU_M &&
      this.distanciaM(c.dest.lat, c.dest.lng, dest.lat, dest.lng) < MOVEU_M
    ) {
      return c.rota;
    }
    const rota = await this.rotaOsrm(pos, dest);
    if (rota) this.rotaCache.set(chave, { pos, dest, rota, ts: agora });
    return rota ?? c?.rota ?? null;
  }

  // Duração real (minutos) de uma rota por N waypoints via OSRM (só o tempo, sem geometria).
  // FALLBACK: null se sem OSRM_URL / fora / erro → o chamador usa a reta.
  private async duracaoRotaOsrm(coords: { lat: number; lng: number }[]): Promise<number | null> {
    const base = (process.env.OSRM_URL || '').replace(/\/$/, '');
    if (!base || coords.length < 2) return null;
    try {
      const pares = coords.map((c) => `${c.lng},${c.lat}`).join(';');
      const res = await fetch(`${base}/route/v1/driving/${pares}?overview=false`, {
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return null;
      const j: any = await res.json();
      const rt = j?.routes?.[0];
      if (j?.code !== 'Ok' || rt?.duration == null) return null;
      return Math.max(1, Math.round(Number(rt.duration) / 60));
    } catch {
      return null;
    }
  }

  // M5 — ETA acumulado (minutos): tempo REAL pelas ruas (OSRM) da posição do entregador
  // pelas paradas PENDENTES da saída até a deste pedido. Fallback: distância reta ÷ 25 km/h.
  private async etaAcumulado(
    tenantId: string,
    ped: any,
    driverPos: { lat: number; lng: number } | null,
  ): Promise<number | null> {
    if (!driverPos || !ped.saida_id || ped.ordem_parada == null) return null;
    const r: any = await this.db.execute(sql`
      select * from pedido_externo
      where tenant_id = ${tenantId} and saida_id = ${ped.saida_id} and ordem_parada <= ${ped.ordem_parada}
        and status not in ('entregue', 'concluido', 'cancelado')
      order by ordem_parada asc`);
    // Sequência: posição do entregador → paradas pendentes até esta (na ordem).
    const coords: { lat: number; lng: number }[] = [driverPos];
    for (const s of r.rows ?? r) {
      const c = await this.coordDoPedido(tenantId, s);
      if (c) coords.push(c);
    }
    if (coords.length < 2) return null;
    // ETA real pelas ruas (OSRM); fallback: distância reta ÷ 25 km/h se o OSRM estiver fora.
    const osrm = await this.duracaoRotaOsrm(coords);
    if (osrm != null) return osrm;
    let dist = 0;
    for (let i = 1; i < coords.length; i++) {
      dist += this.distanciaM(coords[i - 1].lat, coords[i - 1].lng, coords[i].lat, coords[i].lng);
    }
    const mPorMin = 25000 / 60; // 25 km/h (fallback)
    return dist > 0 ? Math.max(1, Math.round(dist / mPorMin)) : null;
  }

  // M4 — dados PÚBLICOS de rastreio pelo token (sem login, sem PII sensível). Nome do
  // entregador só se ele optou por compartilhar (Fase 4). Telefone nunca.
  async rastreioPublico(token: string) {
    const tk = String(token ?? '').replace(/[^a-z0-9]/gi, '');
    if (!tk) throw new NotFoundException('Rastreio não encontrado.');
    const r: any = await this.db.execute(sql`select * from pedido_externo where rastreio_token = ${tk} limit 1`);
    const ped = (r.rows ?? r)[0];
    if (!ped) throw new NotFoundException('Rastreio não encontrado.');
    const tenantId = ped.tenant_id;
    // O "novo" saía cru na página, e o cliente que acabou de ler "pedido aceito" no WhatsApp via "novo" (a loja aceitou e a situação
    // ainda sobe, ou ela está sem sinal e a nuvem avisou por ela — ERR-1909, ERR-1921): a página diz o mesmo que ele já ouviu.
    const doNovo = async () =>
      String(ped.status_pagamento ?? '') === 'aguardando' ? 'aguardando o pagamento' : (await aceiteJaAvisado(this.db, tenantId, String(ped.id))) ? 'em preparo' : 'recebido';
    const rotulo: Record<string, string> = {
      ...(String(ped.status) === 'novo' ? { novo: await doNovo() } : {}),
      confirmado: 'em preparo',
      pronto: 'pronto — aguardando entregador',
      despachado: 'a caminho',
      entregue: 'entregue',
      concluido: 'entregue',
      cancelado: 'cancelado',
    };
    // A VEZ DO CLIENTE (pedido do dono, 07/12/2026 — `delivery/vez-do-cliente.ts`): o entregador só aparece quando está vindo até
    // ESTE endereço. Com outra entrega dele antes desta, a página não mostra onde ele está, a rota nem a previsão — e nunca
    // quantas entregas há antes. Antes de sair, também não (ele pode estar levando outros pedidos). Não deu para ler: não mostra.
    const naRua = String(ped.status) === 'despachado';
    const naVez =
      !naRua || !ped.entregador_id
        ? true
        : await estaNaVez(this.db, tenantId, String(ped.id)).catch((e: any) => {
            this.logger.warn(`vez do cliente no rastreio: ${e?.message ?? e} — o entregador fica fora do mapa`);
            return false;
          });
    // Posição do entregador (última) + nome só com opt-in.
    let entregador: any = null;
    let pos: { lat: number; lng: number } | null = null;
    if (ped.entregador_id) {
      // Só considera a posição AO VIVO: GPS dos últimos 10 min. Sem isso o rastreio mostrava
      // a última posição (às vezes de horas atrás — app fechado / permissão sem "o tempo todo")
      // como se fosse a atual (ponto fantasma). Velho → pos null → tela "assim que sair...".
      const loc: any = await this.db.execute(sql`
        select lat, lng from entregador_posicao
        where colaborador_id = ${ped.entregador_id}
          and tenant_id = ${tenantId}
          and atualizado_em >= now() - interval '10 minutes'`);
      const l = (loc.rows ?? loc)[0];
      const vivo = l && l.lat != null && l.lng != null ? { lat: Number(l.lat), lng: Number(l.lng) } : null;
      if (naRua && naVez) pos = vivo;
      const pref: any = await this.db.execute(sql`select compartilha_contato from entregador_preferencia where colaborador_id = ${ped.entregador_id}`);
      const compartilha = (pref.rows ?? pref)[0]?.compartilha_contato === true;
      // `aoVivo`: o celular dele está mandando a posição agora. Sem isso, a página não promete o entregador no mapa — nem na vez deste
      // cliente, nem quando for (ERR-1950). É só o sim ou não: onde ele está segue sem sair fora da vez.
      entregador = { pos, nome: compartilha ? ped.entregador_nome ?? null : null, aoVivo: !!vivo };
    }
    const destino = await this.coordDoPedido(tenantId, ped);
    const eta = naRua && naVez ? await this.etaAcumulado(tenantId, ped, pos) : null;
    // Quem leva é um entregador de fora (mig 656): a página diz de onde ele é, a hora prevista e o que ele pede na porta, com a página do
    // serviço para o mapa. Com a peça desligada, nulo sem ler nada.
    const deFora = naRua ? await corridaDoPedido(this.db, tenantId, String(ped.id)) : null;
    // O que ele não conseguiu entregar e trouxe de volta: a página não diz "a caminho", nem pede o código.
    const volta = naRua && !deFora ? ((await pedidosQueVoltaram(this.db, tenantId, [String(ped.id)])).get(String(ped.id)) ?? null) : null;
    // Código de entrega (Fase 5) — o CLIENTE vê aqui p/ informar ao entregador. Só entrega
    // própria (não marketplace, que valida pela API do canal) e enquanto não foi entregue.
    const codigoEntrega =
      ped.tipo !== 'retirada' &&
      !deFora &&
      !volta &&
      !['ifood', '99food'].includes(String(ped.canal)) &&
      ped.codigo_entrega &&
      !['entregue', 'concluido', 'cancelado'].includes(String(ped.status))
        ? String(ped.codigo_entrega)
        : null;
    // Rota real (OSRM) SÓ quando o entregador está a caminho (regra do gestor: rastreio só
    // quando indo até o cliente) — traçado entregador → este destino.
    const rota =
      String(ped.status) === 'despachado' && pos && destino
        ? await this.rotaComCache(String(ped.id ?? tk), pos, destino)
        : null;
    // O ponto da LOJA no mapa (pedido do dono, 07/12/2026: "não tem a marcação da loja no mapa, só da casa do cliente"): o
    // "Ponto da loja no mapa" da loja do pedido (sem ele, o da empresa). Informação a mais — nunca derruba o rastreio.
    const loja = await pontoDaLoja(this.db, tenantId, ped.unidade_id ?? null).catch((e: any) => {
      this.logger.warn(`ponto da loja no rastreio: ${e?.message ?? e}`);
      return null;
    });
    return {
      numero: ped.numero,
      status: String(ped.status),
      statusLabel: volta ? (volta.naLoja ? 'voltou para a loja' : 'voltando para a loja') : naVez ? (rotulo[String(ped.status)] ?? String(ped.status)) : 'na rua com o entregador',
      // false = o pedido está na rua, mas o entregador ainda não está vindo até este endereço (a página diz isso, sem o mapa dele).
      naVez,
      entregador,
      loja, // { lat, lng } | null — de onde o pedido sai
      destino, // { lat, lng } | null
      etaMin: eta ?? rota?.duracaoMin ?? null, // saída multi-parada; senão a duração da rota (OSRM)
      rota, // { geometry(polyline6), duracaoMin, distanciaM } | null — traçado real p/ o mapa
      codigoEntrega, // o cliente informa ao entregador na entrega
      // O cliente da 99 chega aqui pelo WhatsApp da loja (mig 388): o código dele é o do app da 99 — a página diz onde está.
      codigoNoAppDe:
        String(ped.canal) === '99food' && !['entregue', 'concluido', 'cancelado'].includes(String(ped.status)) ? '99' : null,
      ...(deFora ? { deFora: { servico: deFora.servico, nome: deFora.nome, chegaEm: deFora.chegaEm?.toISOString() ?? null, url: deFora.rastreioUrl } } : {}),
      ...(volta ? { volta: { naLoja: volta.naLoja } } : {}),
    };
  }

  private distanciaM(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371000;
    const toRad = (x: number) => (x * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const s =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  // GEOFENCE AUTOMÁTICO: a cada ping, geocodifica o endereço do pedido (1x, cacheado
  // em entregador_chegada), mede a distância e dispara o alerta UMA vez ao chegar no
  // raio (70m). Best-effort — nunca atrapalha o ping.
  private async checarChegada(user: AuthUser, lat: number, lng: number) {
    try {
      const cfg = await this.configPagamento(user.tenantId);
      const RAIO = Number(cfg.raioChegadaM) || 70;
      const pedidos = await this.db
        .select()
        .from(pedidoExterno)
        .where(
          and(
            eq(pedidoExterno.tenantId, user.tenantId),
            eq(pedidoExterno.entregadorId, user.colaboradorId),
            eq(pedidoExterno.status, 'despachado'),
          ),
        );
      for (const ped of pedidos) {
        if (ped.tipo === 'retirada') continue;
        let ch: any = (
          await this.db.execute(
            sql`select lat, lng, avisada, portaria_avisada_em from entregador_chegada where pedido_id = ${ped.id}`,
          )
        ).rows?.[0];
        if (!ch) {
          // A posição que o iFood e a 99 mandaram no pedido vem antes da geocodificação pelo texto (ponte do chat, A2).
          let g: { lat: number; lng: number } | null = posicaoDaPlataforma(ped.canal, (ped as any).raw);
          // iFood e 99 SEM a posição no pedido: só procura no mapa o endereço COMPLETO (rua e número) — o marketplace
          // manda muito endereço incompleto, e o "chegando" sairia na hora errada (pedido do dono, 09/11/2026).
          const completo = !!String(ped.enderecoRua ?? '').trim() && !!String(ped.enderecoNumero ?? '').trim();
          if (!g && (!ehCanalComCodigo(ped.canal) || completo)) {
            const partes = [ped.enderecoRua, ped.enderecoNumero, ped.enderecoBairro].filter(
              Boolean,
            ) as string[];
            const end = partes.length ? montarEndereco(partes) : String(ped.endereco ?? '');
            g = end ? await geocode(end).catch(() => null) : null;
          }
          await this.db.execute(sql`
            insert into entregador_chegada (tenant_id, pedido_id, lat, lng)
            values (${user.tenantId}, ${ped.id}, ${g?.lat ?? null}, ${g?.lng ?? null})
            on conflict (pedido_id) do nothing`);
          ch = { lat: g?.lat ?? null, lng: g?.lng ?? null, avisada: false, portaria_avisada_em: null };
        }
        if (ch.avisada || ch.lat == null || ch.lng == null) continue;
        const dist = this.distanciaM(lat, lng, Number(ch.lat), Number(ch.lng));
        // O AVISO DA PORTARIA (mig 527, `common/aviso-da-portaria.ts`): endereço de prédio, com o aviso ligado na loja e pedido
        // do próprio Regem — sai ANTES, quando faltam N minutos, e no lugar do aviso de 70 m (o cliente não recebe dois).
        const portariaMin = Number(cfg.avisoPortariaMin) || 0;
        if (portariaMin > 0 && DeliveryService.podeAvisarPeloWhatsapp(ped.canal) && ehEnderecoDePredio(ped.enderecoReferencia || ped.endereco)) {
          const minutos = await this.minutosAteChegar(String(ped.id), { lat, lng }, { lat: Number(ch.lat), lng: Number(ch.lng) }, dist);
          if (minutos != null && minutos <= portariaMin && (await this.marcarChegada(String(ped.id), true)))
            await this.dispararChegadaNaPortaria(user, ped, minutos);
          continue;
        }
        if (dist <= RAIO && (await this.marcarChegada(String(ped.id), false))) await this.dispararChegada(user, ped);
      }
    } catch {
      // silencioso
    }
  }

  /**
   * Marca o aviso deste pedido como dado — e diz se FOI ESTE ping que marcou (gravação condicional): dois pings ao mesmo
   * tempo não mandam o aviso duas vezes. `portaria` marca também a hora do aviso da portaria (a resposta do cliente vale
   * por 30 min a partir dela).
   */
  private async marcarChegada(pedidoId: string, portaria: boolean): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      update entregador_chegada
         set avisada = true${portaria ? sql`, portaria_avisada_em = now()` : sql``}
       where pedido_id = ${pedidoId}::uuid and not avisada
      returning pedido_id`);
    return (r?.rows ?? r ?? []).length > 0;
  }

  /**
   * Quantos minutos faltam para o entregador chegar (o aviso da portaria): o tempo da rota pelo OSRM — com o cache por pedido
   * do rastreio, que só consulta de novo quando o entregador andou mais de 100 m —, só a menos de 3 km em linha reta; sem o
   * OSRM, a distância em linha reta a `METROS_POR_MINUTO`. Longe demais: null (ainda não é hora).
   */
  private async minutosAteChegar(
    pedidoId: string,
    pos: { lat: number; lng: number },
    destino: { lat: number; lng: number },
    distanciaReta: number,
  ): Promise<number | null> {
    if (distanciaReta > METROS_PARA_CONSULTAR_A_ROTA) return null;
    const rota = await this.rotaComCache(pedidoId, pos, destino).catch(() => null);
    if (rota && Number.isFinite(Number(rota.duracaoMin))) return Number(rota.duracaoMin);
    return Math.max(1, Math.ceil(distanciaReta / METROS_POR_MINUTO));
  }

  /**
   * Dispara o aviso da PORTARIA (mig 527): a loja na API oficial manda pelo número dela, com os botões; a loja por QR
   * (Evolution) e o que não sair pela oficial ficam com o aviso de chegada de sempre — o cliente nunca fica sem aviso.
   */
  private async dispararChegadaNaPortaria(user: AuthUser, ped: any, minutos: number): Promise<void> {
    const contato = await this.contatoAutorizado(user, ped);
    const r = await this.delivery.avisarChegadaNaPortaria(user.tenantId, String(ped.id), { nome: contato.nome, telefone: contato.telefone }, minutos);
    if (r === null) await this.dispararChegada(user, ped);
  }
}
