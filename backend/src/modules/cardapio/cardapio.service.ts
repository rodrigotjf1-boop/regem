import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { perfilLigado } from '../../common/segmentos-do-perfil';
import { lembrado, memoAtivo } from '../../common/memo-da-resposta';
import { metaDoFunil } from '../perfil-cliente/interacoes-do-cardapio';
import { segredoDoRoboOk } from '../../common/segredo-robo';
import { comNomeDoEntregadorParaOCliente } from '../../common/entregador-para-o-cliente';
import { areaDaLinha, areaDoPonto, bairroDaLista, coberturaDoBairro, conferirAreas, marcaDoBairro, pontoNoContorno, recusaDaArea, type AreaDesenhada } from './area-de-entrega';
import { faltaNoEndereco } from './endereco-da-entrega';
import { entregaConferidaParaOCliente } from './entrega-pelo-bairro';
import {
  ajusteRepetidoDaLinha,
  clientePeloTelefone,
  horaDoPedido,
  procurarPedidoIgual,
  situacaoParaOCliente,
} from '../pedido-repetido/pedido-repetido';
import { exigirBooleano } from '../../common/exigir';
import { identidadeDaLoja, type LinhaFiscal } from './identidade-da-loja';
import { comoPedirOsDados } from '../dados-da-loja/os-ajustes';
import { segurarPressa } from '../saude-trabalho/segurar-pressa';
import {
  ANTECEDENCIAS_MIN,
  DIAS_A_FRENTE,
  LIMITES_POR_JANELA,
  ajustesDoAgendado,
  conferirHorario,
  diasPermitidos,
  emSaoPaulo,
  inicioDoPreparo,
  escolherPeloAtendimento,
  leiturasDoHorario,
  lojaAtendeNoHorario,
  rotuloDaJanela,
  instanteDeSaoPaulo,
  janelasDoDia,
  preparoDoTipo,
  quandoDoAgendado,
  somarDiasAoDia,
  type Janela,
} from '../../common/pedido-agendado';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ChegadaService } from '../chegada/chegada.service';
import { type Recusa as RecusaDaRetirada } from '../retirada-nao-buscada/retirada-nao-buscada';
import { RetiradaNaoBuscadaService } from '../retirada-nao-buscada/retirada-nao-buscada.service';
import { AniversarioService } from '../aniversario/aniversario.service';
import { palavrasDe, type DadosDaBusca } from './robo-busca';
import { aRegraPodeValer, bebidasDoMenu, bebidasDoPedido, lerBebidas, regraDaBebidaAgora } from './bebida-do-cardapio';
import { AVISO_DA_BEBIDA, AVISO_DA_BEBIDA_NA_RETIRADA, BEBIDA_SO_NA_LOJA, recusaDaBebida } from '../../common/bebida-pela-internet';
import { MAIS_PEDIDOS_DIAS, type VendidoNoPeriodo } from './robo-mais-pedidos';
import type { LinhaDaForma } from './robo-bandeiras';
import { PIX_TRANSFERIDO } from '../../common/pix-transferido';
import { noPeriodoDeDias } from '../../common/fuso-sql';
import { comandasQueContam } from '../../common/vendas-que-contam';
import { type CanalDoPerfil, jeitoDoAtendente, perfisDaEmpresa } from './perfis-do-atendente';
import { type CanalDosAssuntos, assuntoNaoEPorAqui, assuntosDaEmpresa, blocoDasInstrucoes } from './assuntos-do-atendente';
import { blocoDoConhecimento, itensParaAsInstrucoes } from './conhecimento-do-atendente';
import { type CanalDoTeste, casosSimuladosDoTeste, gravarMensagem, linhaDaSimulacao, testeDaChave } from '../atendimento/teste-do-atendente';
import { situacaoDaEquipe } from '../atendimento/horario-da-equipe';
import { opcaoForaDeVenda, origensForaDeVenda as origensForaDeVendaNoBanco } from './opcao-fora-de-venda';
import { type FormaMarcadaNoCardapio, cardapioTemPix, ehNomeDoPixMarcado, formasDoCardapio } from './formas-do-cardapio';
import { and, desc, eq, gte, ilike, inArray, isNull, lt, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { CANAIS_COM_O_PAGAMENTO_NO_CANAL } from '../delivery/deve-materializar';
import { randomBytes } from 'crypto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { FRASE_DE_CAUTELA_MAX, alergenosParaOCardapio, fraseDeCautela, selosSemContradicao } from '../../common/alergenos';
import { ASTERISCO, avisosParaOCardapio } from '../../common/avisos-do-prato';
import { lerAlergenosDoCardapio } from './alergenos-do-cardapio';
import { foraDosAssistentes } from '../assistentes-de-ia/leem';
import { categoriasExtrasDosProdutos, ondeApareceAgora } from '../produto/categorias-extras';
import { documentoUtilizavel } from '../fiscal/destinatario';
import { cnpjComLetras } from '../../common/cnpj';
import { verificarCliente, assinarCliente } from '../cliente/cliente-token';
import { RECUSA_DA_QUANTIDADE, quantidadeDoCardapio } from './quantidade-do-cardapio';
import { RECUSA_DO_ITEM_SEM_PRODUTO, ehUuid, itensParaPedirDeNovo } from './pedir-de-novo';
import { formatarReais, paraCentavos, paraReais, somarCentavos } from '../../util/dinheiro';
import {
  canalDoCardapio,
  mesaInformada,
  precoAnunciadoNoCanal,
  precoBaseDoCanal,
  precoDaLinhaNoCanal,
  type CanalDoPreco,
} from '../../common/preco-do-canal';
import { conferirCupomDoGestor, cupomDeFreteSemEfeito, cupomForaDeVigor, descontoDoCupomCent, usoDoCupomNaoCabe } from './regras-do-cupom';
import { lerPagamentoDaAlteracao, pagamentoNaPorta } from '../pedido-alterado/pedido-alterado';
import { DESCONTO_DA_FIDELIDADE } from '../../common/desconto-da-fidelidade';
import { ratearCentavos } from '../../common/rateio';
import { conferirEtapasDaLinha, etapaSemComoFechar, regraDaEtapa, rotuloDaEscolha } from '../../common/adicionais';
import { geocode, montarEndereco, pontoDoBairro, pontoDoEndereco } from '../../common/geocode';
import { gravarEntitlement } from '../../common/gravar-entitlement';
import { chaveTelefone, formasNoCadastro, sqlChaveTelefone, telefoneCadastro } from '../../common/telefone-chave';
import { colunasDaTabela, numeroProcurado, procurarPeloNumero } from '../../common/pedido-pelo-numero';
import { textoDaObservacao } from '../../common/observacao-do-pedido';

// Estamos rodando no servidor EDGE (appliance da loja) e não na nuvem?
function ehEdge(): boolean {
  return ehServidorLocal();
}

// Um gateway de PIX resolvido para a loja. Na Rede, `token` é a chave de integração (já aberta) e `pv` o estabelecimento.
type GatewayPix = { provider: 'mercadopago' | 'pagseguro' | 'rede'; token: string; pv?: string };

// Categoria visível agora? Sem janelas = sempre. Senão, hoje (0=Dom..6=Sáb) precisa
// bater em alguma janela e o horário atual estar entre inicio e fim (HH:MM).
// Dia e hora DA LOJA (fuso da operação, CAR-A-04 da revisão de 25/11/2026): antes eram os do servidor — na nuvem (UTC) a janela
// das 18h às 23h abria às 15h de São Paulo.
export function categoriaDisponivelAgora(disp: any, agora: Date = new Date()): boolean {
  if (!Array.isArray(disp) || disp.length === 0) return true;
  const dia = new Date(`${dataNoFuso(agora)}T12:00:00Z`).getUTCDay();
  const hhmm = horaNoFuso(agora);
  return disp.some(
    (j: any) =>
      Array.isArray(j?.dias) &&
      j.dias.includes(dia) &&
      String(j?.inicio ?? '00:00') <= hhmm &&
      hhmm <= String(j?.fim ?? '23:59'),
  );
}
import {
  cardapioConfig,
  produto,
  produtoSugestao,
  produtoVariacao,
  categoriaProduto,
  complemento,
  complementoGrupo,
  complementoOpcao,
  opcao,
  cardapioBairro,
  cardapioAreaEntrega,
  banner,
  cupom,
  cupomUso,
  pedidoExterno,
  comandaItem,
  mesa,
  comanda,
  cliente,
  fiscalConfig,
  formaPagamento,
  integracao,
  entitlement,
  alertaEstoque,
  produtoFaixaPreco,
  encomendaRegraSinal,
  encomendaRecorrencia,
} from '../../db/schema';
import { precoComAtacado } from '../../common/preco-atacado';
import {
  criarPixMP,
  consultarPagamentoMP,
  cancelarPagamentoMP,
  reembolsarPagamentoMP,
  estornarTudoMP,
  assinaturaWebhookMPOk,
  lerEstornoMP,
  devolvidoConciliado,
  valoresDoPagamentoMP,
  situacaoDoEstornoMP,
} from '../../common/mercadopago';
import { criarPixPagBank, consultarPagamentoPagBank, reembolsarPagamentoPagBank, situacaoDaDevolucaoPagBank, valoresDaCobrancaPagBank } from '../../common/pagbank';
import { criarPixRede, consultarDevolucaoRede, consultarPagamentoRede, reembolsarPagamentoRede, type ConsultaPixRede, type CredencialRede } from '../../common/erede';
import { GATEWAYS_DO_PIX, PRAZO_DO_DESFECHO_DIAS } from '../../common/prazo-estorno-pix';
import { sinalParaAFilaDoEstorno, temSinalNaFila } from '../../common/fila-do-sinal';
import { lerCredencialRede } from '../../common/credencial-rede';
import { ehServidorLocal } from '../../common/modo';
import { decidirPrazoPixRede, type DecisaoDoPrazo } from './prazo-pix-rede';
import { decidirPrazoPixDoProvedor } from './prazo-pix-provedor';
import { parcelasDoCheckout, sinalCobreOTotal, valorDoSinal } from './parcelas-do-checkout';
import { pagaEmDinheiro, trocoDoCheckout } from './troco-do-checkout';
import { GatewayError } from '../../common/gateway-erro';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Cron, Interval } from '@nestjs/schedule';
import { VendasService } from '../vendas/vendas.service';
import { DeliveryService } from '../delivery/delivery.service';
import { EdgeFlashSyncService } from '../sync/edge-flash-sync.service';
import { AtendimentoService, prioridadeDe } from '../atendimento/atendimento.service';
import { mensagemDoRobo, resumoDoRobo } from '../atendimento/resumo-do-robo';
import { somarAFalaDelicada } from '../atendimento/sinais-do-caso';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { premioNestePedido, type PremioDoPlano } from '../fidelidade/premio-do-plano';
import { CashbackService } from '../cashback/cashback.service';

import { dataNoFuso, hojeISO, horaNoFuso, somarDias } from '../../common/data';
import { MAX_BANNERS, bannerNoPeriodo, lerBannersLidos, lerDestinoDoBanner, lerPeriodoDoBanner, lerImagemAnimadaDoBanner, lerTextoDoBanner, mesmosBanners } from './banner-destino';
import { edgeAtivo } from '../../common/edge-ativo';
import {
  ehTrava,
  foraDeVendaAqui,
  MOTIVO_EM_TODAS,
  MOTIVO_FORA_DE_VENDA,
  opcoesDosForaDeVenda,
  produtosForaDeVenda,
  sqlForaDeVendaEmTodas,
  sqlTrava,
  sqlTravaNoProduto,
  textoAoCliente,
} from '../../common/fora-de-venda';
import { lojaDoCanal, lojasAtivas, pausadosNaLoja, pausasDaLoja } from '../../common/pausa-loja';
import {
  entradasDaSacola,
  montarMensagemDaPausa,
  pausaReabertaPelaEquipe,
  pausaVigenteDoCanal,
  rotuloDoMotivo,
  terminaDepoisDaPausa,
  textoDaRecusa,
  type PausaVigente,
} from '../../common/pausa-do-canal';
import { sinalDoServidor, VENDENDO_AGORA_MIN, vereditoDaLoja, type SinalDoCanal, type SituacaoConferida } from './situacao-da-loja';
import { balcaoAgora, type BalcaoAgora } from './balcao';
import { bairroSoEmParte, nomeDoBairroLimpo } from './robo-consultas';
import { atrasoDaCozinha, tempoAgoraDoTipo, type AmostraDaCozinha, type TempoAgora } from './tempo-de-espera';
import { gravarOrigemPedido, medicaoDeAnuncios } from './origem-pedido';
import { escolhaNoCheckout, promocoesDaLoja } from './promocoes-cardapio';
import { CIENCIA_NA_CONVERSA, cienciaDoCardapio, registrarCiencia } from '../perfil-cliente/ciencia-no-pedido';
import { TIPOS_EVENTO_FUNIL, ehTemplateCardapio, templateDoCardapio } from './menu-themes';
import {
  aberturaDeAgora,
  especiaisDoTipo,
  fechouHaPouco,
  minutosAteFechar,
  proximaAberturaDaData,
  terminaDepoisDoFechamento,
  TOLERANCIA_DO_FECHAMENTO_MIN,
  type DiaEspecialDoHorario,
} from '../../common/horario-da-data';
import { sinal, type Sinal } from '../../common/triagem';
import { faixaDoCardapio, lerDiasEspeciais, situacaoDosDiasEspeciais } from './dias-especiais';
import { ehEventoCardapio, eventoEmPrevia, eventoNoAr, lerEventos } from './eventos-cardapio';
import type { Distancia } from '../atendimento/endereco-depois-que-saiu';
import { InstagramService } from '../instagram/instagram.service';
import { idDaChave } from '../instagram/instagram';
import {
  ehChaveDeTeste,
  ehChaveDoChat,
  ehChaveDoComentario,
  ehChaveDoDirect,
  ehChaveDoMessenger,
  idDaChaveDoMessenger,
  lerConversa,
} from '../../common/conversa-do-robo';
import { cardapioDoChat, chamarAtendenteNoChat, conversaDaChave } from '../ponte-chat/atendente-no-chat';
import { MessengerService } from '../messenger/messenger.service';
import { ModuloService } from '../modulo/modulo.service';
import { MODULO_VAGAS, PaginaParaORobo, paginaParaORobo } from '../vagas/pagina-para-o-robo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { avisoDeChegadaDaLoja } from '../../common/aviso-de-chegada';
import { avisoNoInicioDaLoja } from '../../common/prazo-do-pedido';

/* eslint-disable @typescript-eslint/no-explicit-any */
// O tema que a tela mandou, sem a chave dos eventos sazonais (ela não se grava pela rota geral).
function semEventos(temaConfig: Record<string, unknown>): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { eventos, ...resto } = temaConfig;
  return resto;
}

/** A frase de cautela dos alérgenos que a tela manda (mig 454, A9): espaços juntados; vazia ou longa = 400. */
function fraseDeCautelaDoDto(v: unknown): string {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!t) throw new BadRequestException('A frase de cautela não pode ficar vazia: sem ela, o cliente poderia ler "não contém" como garantia.');
  if (t.length > FRASE_DE_CAUTELA_MAX) throw new BadRequestException(`A frase de cautela vai até ${FRASE_DE_CAUTELA_MAX} letras.`);
  return t;
}

// Distância entre duas coordenadas (km) — frete por raio.
/** Um número da lista que a tela oferece (os ajustes do pedido agendado, mig 455); fora dela = 400 com o nome do ajuste. */
function daLista(v: unknown, lista: readonly number[], rotulo: string): number {
  const n = Number(v);
  if (!lista.includes(n)) throw new BadRequestException(`${rotulo}: escolha uma das opções da lista.`);
  return n;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Um prêmio da fidelidade que o cliente pode usar agora: o que ele dá, entre quais produtos escolhe e o plano para a conta (`contaDoPremio`). */
export type PremioDoCliente = { id: string; nome: string; plano: string; prazoEm: Date | null; escolhaEntre: string[]; conta: PremioDoPlano | null };

// Dados de estoque que o cardapio precisa para calcular "esgotado". Cacheados por
// loja (ver mapasEstoque) porque a soma do saldo varre todo o historico.
// Componente do combo: ficha OU item de revenda OU outro combo (`comboId`, EST-R1-01). Guardar só `fichaId` (como era)
// perdia o componente industrializado — a bebida do combo nunca esgotava.
type ComponenteDoCombo = { fichaId: string | null; itemId: string | null; comboId: string | null };
type MapasEstoque = {
  saldo: Map<string, number>;
  ingMap: Map<string, any[]>;
  comboMap: Map<string, ComponenteDoCombo[]>;
};

/**
 * O benefício do pedido (prêmio, cashback, o uso do cupom) já foi usado por outro pedido: desfaz a transação do consumo
 * (CAR-B-05, PROMO-R1-01). `frase` = o que o cliente lê; `motivo` = o motivo gravado no pedido desfeito.
 */
class BeneficioJaUsado extends Error {
  readonly frase: string;
  constructor(
    readonly qual: string,
    frase?: string,
    readonly motivo = 'O benefício já tinha sido usado em outro pedido',
  ) {
    super(`${qual} já foi usado em outro pedido`);
    this.frase = frase ?? `${qual} já foi usado em outro pedido. Confira o total do carrinho e confirme de novo.`;
  }
}

@Injectable()
export class CardapioService {
  private readonly logger = new Logger(CardapioService.name);
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vendas: VendasService,
    private readonly delivery: DeliveryService,
    private readonly atendimento: AtendimentoService,
    private readonly fidelidade: FidelidadeService,
    private readonly cashback: CashbackService,
    private readonly events: EventEmitter2,
    private readonly flash: EdgeFlashSyncService,
    // Quem ligou ou desligou o código de entrega fica na auditoria (mig 348). Opcional: os testes montam sem ela.
    @Optional() private readonly auditoria?: AuditoriaService,
    // "Cheguei" na retirada (mig 354): o bloco da página do pedido. Opcional: sem ela, uma instância só com o banco.
    @Optional() private readonly chegadaInj?: ChegadaService,
    // Aniversário (mig 357): o cupom pessoal e o "só aniversariantes". Opcional: sem ela, uma instância só com o banco.
    @Optional() private readonly aniversarioInj?: AniversarioService,
    // O robô no Direct do Instagram (mig 378): o "chamar atendente" abre o caso do Direct. Opcional, como as de cima.
    @Optional() private readonly instagram?: InstagramService,
    // O robô no Messenger do Facebook (mig 386): o "chamar atendente" abre o caso do Messenger; as consultas pela chave fb:.
    @Optional() private readonly messenger?: MessengerService,
    // A página de vagas no assunto "vaga" (F3 de Vagas): o robô só manda o link com o módulo "vagas" ligado na loja.
    @Optional() private readonly modulos?: ModuloService,
    // Quem não busca os pedidos (mig 629): o bloqueio da retirada. Opcional: sem ela, uma instância só com o banco.
    @Optional() private readonly retiradaInj?: RetiradaNaoBuscadaService,
  ) {}

  private retiradaLocal?: RetiradaNaoBuscadaService;
  /**
   * Este telefone pode pedir para RETIRAR nesta loja (mig 629)? `null` = pode. A mesma porta para o checkout do cardápio online e o
   * atendente do WhatsApp (V169); a loja que não ligou o bloqueio nunca recusa. O pedido lançado à mão pela loja não passa aqui.
   */
  async recusaDaRetirada(cfg: any, telefone: unknown, o: { pagaAntes: boolean; provado: boolean; temPix?: boolean }): Promise<RecusaDaRetirada | null> {
    this.retiradaLocal ??= this.retiradaInj ?? new RetiradaNaoBuscadaService(this.db);
    return this.retiradaLocal.recusa(cfg.tenantId, cfg.unidadeId ?? null, telefone, {
      ...o,
      temPix: async () => o.temPix ?? (await this.temPixOnlineNoCardapio(cfg)),
      temEntrega: cfg.tipoDelivery !== false,
    });
  }

  private chegadaLocal?: ChegadaService;
  private get chegada(): ChegadaService {
    return this.chegadaInj ?? (this.chegadaLocal ??= new ChegadaService(this.db));
  }
  private aniversarioLocal?: AniversarioService;
  private get aniversario(): AniversarioService {
    return this.aniversarioInj ?? (this.aniversarioLocal ??= new AniversarioService(this.db));
  }

  /** Fragmento: o cupom NÃO é pessoal (o presente das automáticas fica fora das listas da loja e do cliente). */
  private async semPessoais(): Promise<any> {
    return (await this.aniversario.existe('cupom_regra'))
      ? sql`not exists (select 1 from cupom_regra r where r.cupom_id = ${cupom.id} and r.cliente_id is not null)`
      : sql`true`;
  }

  // ===== Gestão do cardápio: auto-pausa por esgotamento de estoque =====
  // Config do gestor (entitlement): auto-pausar produtos que controlam estoque
  // quando o insumo zera, emitindo um aviso geral. Default LIGADO.
  // `db` = o banco ou a transação em curso (V136): o recálculo relê pela conexão que tem a vez da empresa (EST-R1-66).
  async autoPausaConfig(tenantId: string, db: any = this.db): Promise<{ ativo: boolean }> {
    const [e] = await db
      .select({ ativo: entitlement.ativo })
      .from(entitlement)
      .where(and(eq(entitlement.tenantId, tenantId), eq(entitlement.modulo, 'cardapio_auto_pausa')));
    return { ativo: e ? e.ativo : true }; // sem registro = ligado
  }

  // LIGAR E DESLIGAR RECONCILIAM AS PAUSAS (EST-R4-05 da auditoria do Estoque, rodada 4; V122): o produto esgotado em B, a
  // pausa automática desligada, 4 repostos e a pausa religada — a pausa antiga seguia gravada (com a pausa desligada, nenhum
  // recálculo roda) e o checkout recusava o produto abastecido. Agora:
  //  · DESLIGAR desfaz, na MESMA gravação e com a vez do recálculo, toda pausa AUTOMÁTICA da empresa (todas as lojas, com
  //    `updated_at` — a loja com servidor recebe pelo sync): sem a regra, não há quem a tire depois;
  //  · LIGAR recalcula na hora as lojas que ESTE lado calcula (`sincronizarEsgotados`: a nuvem, as lojas sem servidor; o
  //    servidor, a dele); o outro lado reconcilia as dele quando o ajuste chega (`reconciliarAutoPausaMudada`).
  // A pausa MANUAL (`disponivel_cardapio`, os canais) não é mexida, e o produto TIRADO DE VENDA continua fora (`common/fora-de-venda.ts`):
  // a linha é a mesma, mas aquela pausa não veio do estoque e só o PIN a tira.
  async setAutoPausa(tenantId: string, ativo: boolean) {
    if (!ativo) {
      let pausas: string[] = [];
      let produtos: string[] = [];
      await this.db.transaction(async (tx: any) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pausa-estoque:${tenantId}`}), 0)`);
        await gravarEntitlement(tx, tenantId, 'cardapio_auto_pausa', false); // dois salvamentos juntos: ERR-391
        const r: any = await tx.execute(sql`
          update produto_pausa_estoque pe set pausado = false, motivo = null, updated_at = now()
           where pe.tenant_id = ${tenantId} and pe.pausado and pe.deleted_at is null and not ${sqlTrava('pe')}
          returning pe.id`);
        pausas = (r.rows ?? r).map((x: any) => String(x.id));
        const p: any = await tx.execute(sql`
          update produto p set pausado_estoque = false, pausa_motivo = null, updated_at = now()
           where p.tenant_id = ${tenantId} and p.pausado_estoque and not ${sqlForaDeVendaEmTodas('p')}
          returning p.id`);
        produtos = (p.rows ?? p).map((x: any) => String(x.id));
      });
      this.invalidarEstoque(tenantId);
      if (produtos.length) void this.flash.flashProdutos(produtos);
      if (pausas.length) void this.flash.flashPausas(pausas);
      return { ativo };
    }
    await gravarEntitlement(this.db, tenantId, 'cardapio_auto_pausa', true); // dois salvamentos juntos: ERR-391
    await this.recalcularPausa(tenantId); // nunca rejeita (V3): a falha vai ao log e tenta de novo
    return { ativo };
  }

  /** A versão (`updated_at`) do ajuste LIGADO de cada empresa que este processo já viu; `null` = ainda não olhou. */
  private autoPausaVista: Map<string, number> | null = null;

  /**
   * O ajuste da pausa automática LIGADO do OUTRO lado (EST-R4-05): ligado na nuvem, o servidor da loja precisa recalcular a loja
   * dele (é quem tem o ledger em dia — V53); ligado no servidor, a nuvem recalcula as lojas sem servidor. O ajuste chega pelo
   * sync, às vezes bem depois de gravado — por isso a volta compara a VERSÃO de cada empresa com a última vista (V66: não um
   * cursor de data, que perderia a linha que chega atrasada). Na primeira volta do processo, só o que mudou nos últimos 10 min.
   * Só o lado que calcula cada loja grava. `soEmpresas`: só para o teste.
   */
  // ONDE RODA: nos dois lados — cada um recalcula só as lojas que ele calcula (`sincronizarEsgotados`).
  @Interval(60_000)
  async reconciliarAutoPausaMudada(soEmpresas?: string[]): Promise<number> {
    try {
      const r: any = await this.db.execute(sql`
        select tenant_id::text as t, extract(epoch from updated_at)::float8 as v from entitlement
         where modulo = 'cardapio_auto_pausa' and ativo
           ${Array.isArray(soEmpresas) && soEmpresas.length ? sql`and tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``}`);
      const primeira = this.autoPausaVista == null;
      const vista = this.autoPausaVista ?? new Map<string, number>();
      const recente = Date.now() / 1000 - 10 * 60;
      const mudaram: string[] = [];
      for (const x of (r.rows ?? r) as { t: string; v: number }[]) {
        const v = Number(x.v);
        if (primeira ? v >= recente : vista.get(x.t) !== v) mudaram.push(x.t);
        vista.set(x.t, v);
      }
      this.autoPausaVista = vista;
      for (const t of mudaram) await this.recalcularPausa(t); // nunca rejeita (V3)
      return mudaram.length;
    } catch (e: any) {
      this.logger.warn(`pausa automática religada: a reconciliação não rodou — ${e?.message ?? e}`);
      return 0;
    }
  }

  // Recalcula o esgotado por estoque e sincroniza a pausa — POR LOJA (mig 260):
  //  - virou esgotado NA LOJA → pausa naquela loja + aviso para aquela loja (KDS + alerta);
  //  - voltou a ter estoque NA LOJA → despausa sozinho naquela loja.
  // A pausa MANUAL (disponivel_cardapio=false) é independente e não é mexida aqui.
  //
  // Quem calcula cada loja: o servidor local, só a PRÓPRIA loja (é ele que tem o ledger
  // dela em dia); a nuvem, só as lojas SEM servidor local ativo. Se os dois calculassem a
  // mesma loja, o que tem o ledger atrasado venceria pela regra da mais nova.
  //
  // Empresa sem loja cadastrada: segue no campo `produto.pausado_estoque`, como antes.
  //
  // UMA transação por empresa, com a vez travada (EST-R2-08 e EST-R2-17 da auditoria do Estoque, rodada 2):
  //  - dois recálculos da mesma empresa ao mesmo tempo (o aviso de uma reposição no meio de um recálculo lento, ou duas
  //    instâncias) gravavam na ordem em que terminavam: o mais ANTIGO (que leu saldo zero) terminava por último e pausava de
  //    novo o produto já reposto. Agora o segundo espera o primeiro gravar e lê o saldo de DEPOIS (o cache é limpo na vez);
  //  - a pausa, o alerta do painel e o campo antigo do produto gravam JUNTOS: antes, a falha ao gravar o alerta deixava a
  //    pausa gravada e a nova tentativa já não via "virou esgotado" — o painel ficava sem o alerta. Agora a falha desfaz
  //    tudo e a nova tentativa refaz tudo. O aviso ao vivo (KDS) e o envio imediato saem só DEPOIS de gravar.
  //  - o IMPASSE repete na hora (V93; o EST-R2-08 caía no CI, 01/12/2026): a transação lê o produto e grava a pausa ANTES de
  //    tocar o alerta e o produto — quem pega essas travas na ordem contrária (uma migration reaplicada, outra rotina que
  //    trava o alerta e depois espera a vez da empresa) fecha o ciclo e o Postgres derruba uma das duas (40P01). A que caiu
  //    volta inteira e é idempotente (upsert por chave): repete em vez de esperar a nova tentativa de 30 s. Os efeitos para
  //    fora (`depois`) são só os da tentativa que gravou.
  async sincronizarEsgotados(tenantId: string) {
    if (!(await this.autoPausaConfig(tenantId)).ativo) return;
    const depois = await repetirNoImpasse(
      async () => {
        const efeitos: (() => void)[] = [];
        await this.db.transaction(async (tx: any) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pausa-estoque:${tenantId}`}), 0)`);
          // A CONFIGURAÇÃO DE NOVO, NA VEZ (EST-R1-66 da auditoria do Estoque, rodada 1 — V122): a conferência lá de cima é de
          // ANTES da vez; o recálculo que já estava na fila (o aviso de uma venda, a nova tentativa de 30 s) esperava a vez enquanto
          // o gestor DESLIGAVA a pausa (o `setAutoPausa(false)` grava e desfaz as pausas com esta mesma vez) e, ao entrar, pausava
          // de novo o produto — e nada mais a tirava (com a pausa desligada, nenhum recálculo roda). Relida pela transação, depois
          // da vez: desligada, sai sem gravar nada.
          if (!(await this.autoPausaConfig(tenantId, tx)).ativo) return;
          this.invalidarEstoque(tenantId); // na vez: o saldo de agora, não o lido por um recálculo anterior
          await this.sincronizarEsgotadosNaVez(tx, tenantId, efeitos);
        });
        return efeitos;
      },
      {
        aoRepetir: (n, e: any) =>
          this.logger.warn(`pausa por estoque: impasse na tentativa ${n} (empresa ${tenantId}, ${e?.code ?? 'sem código'}) — repete`),
      },
    );
    for (const f of depois) f();
  }

  private async sincronizarEsgotadosNaVez(tx: any, tenantId: string, depois: (() => void)[]) {
    const produtos = await tx
      .select({
        id: produto.id,
        nome: produto.nome,
        tipo: produto.tipo,
        fichaId: produto.fichaId,
        itemId: produto.itemId, // revenda (mig 148): sem isto o produto nunca esgota
        controlaEstoque: produto.controlaEstoque,
        pausadoEstoque: produto.pausadoEstoque,
        pausaMotivo: produto.pausaMotivo,
        permiteNegativo: produto.permiteNegativo,
      })
      .from(produto)
      .where(and(eq(produto.tenantId, tenantId), isNull(produto.deletedAt)));

    // TUDO pela conexão da transação, sem o cache (conferência da R2, DP-07): a transação segura uma conexão do pool enquanto
    // espera a vez da empresa, e as leituras daqui iam por OUTRAS (`this.db`) — com uns dez recálculos juntos o pool (10)
    // esgotava e a API inteira parava esperando conexão. E o cache limpo na vez podia voltar com o saldo velho de uma leitura
    // começada antes da limpeza.
    const lojas = await lojasAtivas(tx, tenantId);
    if (!lojas.length) return this.sincronizarEsgotadosSemLoja(tx, tenantId, produtos, depois);

    const noEdge = ehServidorLocal();
    const lojaDoEdge = process.env.EDGE_UNIDADE_ID || null;
    const calcular: string[] = [];
    for (const l of lojas) {
      if (noEdge) {
        if (!lojaDoEdge || lojaDoEdge === l) calcular.push(l);
      } else if (!(await edgeAtivo(tx, tenantId, l))) {
        calcular.push(l);
      }
    }

    // Estado atual de todas as lojas (para o "pausado em todas" do campo antigo).
    const atuais: any = await tx.execute(sql`
      select produto_id, unidade_id, pausado, motivo from produto_pausa_estoque
       where tenant_id = ${tenantId} and deleted_at is null`);
    const pausado = new Map<string, boolean>();
    // O tirado de venda (`common/fora-de-venda.ts`): a conta do estoque não lê nem grava a linha dele — nem o repõe à venda quando o
    // insumo volta, nem troca o motivo quando acaba. Pausado ele já está; "em todas as lojas" segue contando com ele.
    const foraDeVenda = new Set<string>();
    for (const x of atuais.rows ?? atuais) {
      pausado.set(`${x.produto_id}|${x.unidade_id}`, x.pausado === true);
      if (x.pausado === true && ehTrava(x.motivo)) foraDeVenda.add(`${x.produto_id}|${x.unidade_id}`);
    }

    const pausasMudadas: string[] = []; // ids das linhas (flash-sync)
    for (const loja of calcular) {
      const esgotados = await this.computeEsgotados(tenantId, produtos, loja, { db: tx, semCache: true });
      const novos: string[] = [];
      const mudar: { produtoId: string; pausar: boolean }[] = [];
      for (const p of produtos) {
        const agora = esgotados.has(p.id);
        const antes = pausado.get(`${p.id}|${loja}`) ?? false;
        if (agora === antes || foraDeVenda.has(`${p.id}|${loja}`)) continue;
        mudar.push({ produtoId: p.id, pausar: agora });
        pausado.set(`${p.id}|${loja}`, agora);
        if (agora) novos.push(p.nome);
      }
      if (mudar.length) {
        // Set-based: uma ida ao banco por loja. id = md5 do par (mesma regra da mig 261),
        // para servidor local e nuvem gravarem a MESMA linha.
        const r: any = await tx.execute(sql`
          insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo)
          values ${sql.join(
            mudar.map(
              (m) => sql`(md5(${m.produtoId}::text || ${loja}::text)::uuid, ${tenantId}, ${m.produtoId}, ${loja},
                ${m.pausar}, ${m.pausar ? 'Estoque do insumo esgotado' : null})`,
            ),
            sql`, `,
          )}
          on conflict (id) do update set pausado = excluded.pausado, motivo = excluded.motivo,
            deleted_at = null
          returning id`);
        for (const x of r.rows ?? r) pausasMudadas.push(x.id);
      }
      if (novos.length) await this.avisarEsgotados(tx, tenantId, loja, novos, depois);
    }

    // Campo antigo = pausado em TODAS as lojas (quem ainda não conhece a loja erra para o
    // lado de não bloquear a loja abastecida).
    const idsMudados: string[] = [];
    const ligar: string[] = [];
    const desligar: string[] = [];
    for (const p of produtos) {
      if (p.pausadoEstoque && ehTrava(p.pausaMotivo)) continue; // tirado de venda antes de a empresa ter loja: só o PIN mexe
      const todas = lojas.every((l) => pausado.get(`${p.id}|${l}`) === true);
      if (todas && !p.pausadoEstoque) ligar.push(p.id);
      else if (!todas && p.pausadoEstoque) desligar.push(p.id);
    }
    if (ligar.length) {
      await tx
        .update(produto)
        .set({ pausadoEstoque: true, pausaMotivo: 'Estoque do insumo esgotado', updatedAt: new Date() })
        .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, ligar)));
      idsMudados.push(...ligar);
    }
    if (desligar.length) {
      await tx
        .update(produto)
        .set({ pausadoEstoque: false, pausaMotivo: null, updatedAt: new Date() })
        .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, desligar)));
      idsMudados.push(...desligar);
    }
    // Flash-sync: no edge, empurra a disponibilidade para o cardápio ONLINE em segundos.
    if (idsMudados.length) depois.push(() => void this.flash.flashProdutos(idsMudados));
    if (pausasMudadas.length) depois.push(() => void this.flash.flashPausas(pausasMudadas));
  }

  // Empresa sem loja cadastrada: a pausa é do produto, pelo saldo da empresa (como sempre foi).
  private async sincronizarEsgotadosSemLoja(tx: any, tenantId: string, produtos: any[], depois: (() => void)[]) {
    const esgotados = await this.computeEsgotados(tenantId, produtos, null, { db: tx, semCache: true });
    const novos: string[] = [];
    const idsMudados: string[] = [];
    for (const p of produtos) {
      if (p.pausadoEstoque && ehTrava(p.pausaMotivo)) continue; // tirado de venda: só o PIN mexe
      const agora = esgotados.has(p.id);
      if (agora && !p.pausadoEstoque) {
        await tx
          .update(produto)
          .set({ pausadoEstoque: true, pausaMotivo: 'Estoque do insumo esgotado', updatedAt: new Date() })
          .where(eq(produto.id, p.id));
        novos.push(p.nome);
        idsMudados.push(p.id);
      } else if (!agora && p.pausadoEstoque) {
        await tx
          .update(produto)
          .set({ pausadoEstoque: false, pausaMotivo: null, updatedAt: new Date() })
          .where(eq(produto.id, p.id));
        idsMudados.push(p.id);
      }
    }
    if (idsMudados.length) depois.push(() => void this.flash.flashProdutos(idsMudados));
    if (novos.length) await this.avisarEsgotados(tx, tenantId, null, novos, depois);
  }

  // ===== O produto TIRADO DE VENDA (segurança dos alimentos; a regra e quem a respeita em `common/fora-de-venda.ts`) =====
  //
  // Os dois rodam DENTRO da transação de quem chama (que grava junto quem tirou, quando e por quê) e pegam a vez da pausa por estoque da
  // empresa: o recálculo que estiver no meio termina antes, e o seguinte já vê a trava. Depois de gravar, quem chama passa o que voltou
  // a `pausaMudada`.

  /** Tira os produtos de venda nas lojas dadas. `lojas` nulo = a empresa não tem loja: a trava fica no próprio produto. */
  async travarForaDeVenda(tx: any, tenantId: string, lojas: string[] | null, produtoIds: string[]): Promise<{ pausas: string[]; produtos: string[] }> {
    if (!produtoIds.length || (lojas && !lojas.length)) return { pausas: [], produtos: [] };
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pausa-estoque:${tenantId}`}), 0)`);
    const ids = sql`(${sql.join(produtoIds.map((i) => sql`${i}::uuid`), sql`, `)})`;
    if (!lojas) {
      const r: any = await tx.execute(sql`
        update produto p set pausado_estoque = true, pausa_motivo = ${MOTIVO_FORA_DE_VENDA}, updated_at = now()
         where p.tenant_id = ${tenantId}::uuid and p.id in ${ids} and p.deleted_at is null and not ${sqlTravaNoProduto('p')}
        returning p.id::text as id`);
      return { pausas: [], produtos: (r.rows ?? r).map((x: any) => String(x.id)) };
    }
    const r: any = await tx.execute(sql`
      insert into produto_pausa_estoque as pe (id, tenant_id, produto_id, unidade_id, pausado, motivo)
      select md5(p.id::text || u.id::text)::uuid, p.tenant_id, p.id, u.id, true, ${MOTIVO_FORA_DE_VENDA}::text
        from produto p
        join unidade u on u.tenant_id = p.tenant_id and u.deleted_at is null
       where p.tenant_id = ${tenantId}::uuid and p.id in ${ids} and p.deleted_at is null
         and u.id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)})
      on conflict (id) do update set pausado = true, motivo = excluded.motivo, deleted_at = null, updated_at = now()
        where not ${sqlTrava('pe')}
      returning pe.id::text as id`);
    return { pausas: (r.rows ?? r).map((x: any) => String(x.id)), produtos: await this.acertarPausadoEmTodas(tx, tenantId, produtoIds) };
  }

  /**
   * Volta a vender os produtos nesta loja (nula = a empresa não tem loja). O estoque é conferido na hora: o que está zerado volta como
   * ESGOTADO comum, e a conta automática o religa quando o insumo entrar. A trava posta no produto quando a empresa ainda não tinha loja
   * sai inteira.
   */
  async destravarForaDeVenda(
    tx: any,
    tenantId: string,
    loja: string | null,
    produtoIds: string[],
  ): Promise<{ pausas: string[]; produtos: string[]; esgotados: string[] }> {
    if (!produtoIds.length) return { pausas: [], produtos: [], esgotados: [] };
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pausa-estoque:${tenantId}`}), 0)`);
    this.invalidarEstoque(tenantId); // na vez: o saldo de agora
    const prods = await tx
      .select({
        id: produto.id,
        tipo: produto.tipo,
        fichaId: produto.fichaId,
        itemId: produto.itemId,
        controlaEstoque: produto.controlaEstoque,
        permiteNegativo: produto.permiteNegativo,
      })
      .from(produto)
      .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, produtoIds)));
    const zerados = (await this.autoPausaConfig(tenantId, tx)).ativo
      ? await this.computeEsgotados(tenantId, prods, loja, { db: tx, semCache: true })
      : new Set<string>();
    const pausas: string[] = [];
    const mudados = new Set<string>();
    for (const zerado of [false, true]) {
      const ids = prods.map((p: any) => String(p.id)).filter((id: string) => zerados.has(id) === zerado);
      if (!ids.length) continue;
      const lista = sql`(${sql.join(ids.map((i: string) => sql`${i}::uuid`), sql`, `)})`;
      const motivo = zerado ? 'Estoque do insumo esgotado' : null;
      if (loja) {
        const r: any = await tx.execute(sql`
          update produto_pausa_estoque pe set pausado = ${zerado}, motivo = ${motivo}::text, updated_at = now()
           where pe.tenant_id = ${tenantId}::uuid and pe.unidade_id = ${loja}::uuid and pe.produto_id in ${lista} and ${sqlTrava('pe')}
          returning pe.id::text as id`);
        for (const x of r.rows ?? r) pausas.push(String(x.id));
      }
      const r: any = await tx.execute(sql`
        update produto p set pausado_estoque = ${zerado}, pausa_motivo = ${motivo}::text, updated_at = now()
         where p.tenant_id = ${tenantId}::uuid and p.id in ${lista} and ${sqlTravaNoProduto('p')}
        returning p.id::text as id`);
      for (const x of r.rows ?? r) mudados.add(String(x.id));
    }
    if (loja) for (const id of await this.acertarPausadoEmTodas(tx, tenantId, produtoIds)) mudados.add(id);
    return { pausas, produtos: [...mudados], esgotados: [...zerados] };
  }

  /** `produto.pausado_estoque` = pausado em TODAS as lojas (a regra do recálculo), só nestes produtos. Não toca na trava posta no produto. */
  private async acertarPausadoEmTodas(tx: any, tenantId: string, produtoIds: string[]): Promise<string[]> {
    const r: any = await tx.execute(sql`
      update produto p
         set pausado_estoque = x.todas, pausa_motivo = case when x.todas then ${MOTIVO_EM_TODAS}::text end, updated_at = now()
        from (select q.id, not exists (
                       select 1 from unidade u
                        where u.tenant_id = q.tenant_id and u.deleted_at is null
                          and not exists (select 1 from produto_pausa_estoque pe
                                           where pe.tenant_id = q.tenant_id and pe.produto_id = q.id and pe.unidade_id = u.id
                                             and pe.pausado and pe.deleted_at is null)) as todas
                from produto q
               where q.tenant_id = ${tenantId}::uuid and q.id in (${sql.join(produtoIds.map((i) => sql`${i}::uuid`), sql`, `)})) x
       where p.tenant_id = ${tenantId}::uuid and p.id = x.id and p.pausado_estoque is distinct from x.todas and not ${sqlTravaNoProduto('p')}
      returning p.id::text as id`);
    return (r.rows ?? r).map((x: any) => String(x.id));
  }

  /** Depois de gravada a trava (ou a volta): o saldo guardado cai e, no servidor da loja, o cardápio online sabe na hora. Nunca rejeita. */
  pausaMudada(tenantId: string, mudou: { pausas: string[]; produtos: string[] }): void {
    this.invalidarEstoque(tenantId);
    if (mudou.produtos.length) void this.flash.flashProdutos(mudou.produtos);
    if (mudou.pausas.length) void this.flash.flashPausas(mudou.pausas);
  }

  // Aviso geral em tempo real (KDS da loja) + alerta persistido (painel da loja).
  private async avisarEsgotados(tx: any, tenantId: string, unidadeId: string | null, nomes: string[], depois: (() => void)[]) {
    const titulo = `Produto esgotado no cardápio`;
    const detalhe = `${nomes.join(', ')} — pausado(s) por falta de insumo em estoque.`;
    depois.push(() => this.events.emit('kds.alerta.sistema', { tenantId, unidadeId, titulo, detalhe, prioridade: 'alta', tipo: 'estoque' }));
    // Um alerta ABERTO por (empresa, loja, tipo) — índice da mig 249. Atualiza o aberto
    // (o painel mostra os produtos de agora) e só insere se não houver nenhum.
    const abertos = await tx
      .update(alertaEstoque)
      .set({ titulo, detalhe, prioridade: 'alta' })
      .where(
        and(
          eq(alertaEstoque.tenantId, tenantId),
          eq(alertaEstoque.tipo, 'produto_esgotado'),
          unidadeId ? eq(alertaEstoque.unidadeId, unidadeId) : isNull(alertaEstoque.unidadeId),
          isNull(alertaEstoque.resolvidoEm),
        ),
      )
      .returning({ id: alertaEstoque.id });
    if (!abertos.length)
      await tx
        .insert(alertaEstoque)
        .values({ tenantId, unidadeId, tipo: 'produto_esgotado', titulo, detalhe, prioridade: 'alta' })
        .onConflictDoNothing(); // corrida entre dois gatilhos simultâneos
  }

  // Gatilho: qualquer baixa/entrada de estoque dispara a sincronização.
  //
  // EST-R1-07 e EST-R1-02 (auditoria do Estoque, 28/11/2026): antes o recálculo rodava na hora, lia o saldo do CACHE de 30 s
  // (`mapasEstoque`) — a reposição recém-gravada não aparecia e a pausa ficava até o próximo movimento — e a falha era
  // engolida (`.catch(() => undefined)`): sem log, sem nova tentativa. Agora: um recálculo por empresa, um pouco DEPOIS do
  // aviso (junta a rajada de baixas de uma noite de pico e dá tempo de a transação de quem avisou terminar), com o cache da
  // empresa limpo; a falha vai ao log e tenta de novo (até 3 vezes, espaçadas).
  //
  // No SERVIDOR DA LOJA a espera é menor (EST-R2-07, conferência da R2, 30/11/2026): na loja com servidor, o cardápio online e o
  // robô fecham o pedido na NUVEM, que não confere o saldo dessa loja (o ledger de lá pode estar atrasado) — quem decide é a pausa
  // que o servidor grava e manda na hora (`flashPausas`). A janela em que a nuvem ainda aceita o produto que acabou de esgotar
  // era a espera de 1,5 s mais o envio; o servidor calcula só a própria loja, e 300 ms bastam para a transação de quem avisou
  // terminar.
  @OnEvent('estoque.baixado')
  onEstoqueBaixado(payload: { tenantId: string }) {
    if (payload?.tenantId)
      this.agendarRecalculoDaPausa(
        payload.tenantId,
        ehServidorLocal() ? CardapioService.ESPERA_NO_SERVIDOR_DA_LOJA_MS : CardapioService.ESPERA_DO_RECALCULO_MS,
      );
  }

  /** Recálculos da pausa por estoque já marcados, por empresa (o aviso que chega antes da hora entra no que já está marcado). */
  private readonly recalculoMarcado = new Map<string, ReturnType<typeof setTimeout>>();
  static readonly ESPERA_DO_RECALCULO_MS = 1500;
  static readonly ESPERA_NO_SERVIDOR_DA_LOJA_MS = 300;

  private agendarRecalculoDaPausa(tenantId: string, esperaMs = CardapioService.ESPERA_DO_RECALCULO_MS, tentativa = 1) {
    if (this.recalculoMarcado.has(tenantId)) return;
    const vez = setTimeout(() => {
      this.recalculoMarcado.delete(tenantId);
      void this.recalcularPausa(tenantId, tentativa);
    }, esperaMs);
    vez.unref?.();
    this.recalculoMarcado.set(tenantId, vez);
  }

  /** Roda o recálculo; nunca rejeita (V3): a falha vai ao log e marca a próxima tentativa. */
  async recalcularPausa(tenantId: string, tentativa = 1): Promise<boolean> {
    try {
      this.invalidarEstoque(tenantId); // o saldo de AGORA, não o do cache
      await this.sincronizarEsgotados(tenantId);
      return true;
    } catch (e: any) {
      const motivo = String(e?.message ?? e).slice(0, 200);
      if (tentativa < 3) {
        this.logger.warn(`pausa por estoque não recalculada (empresa ${tenantId}, tentativa ${tentativa}): ${motivo} — tenta de novo`);
        this.agendarRecalculoDaPausa(tenantId, 30_000 * tentativa, tentativa + 1);
      } else {
        this.logger.error(`pausa por estoque não recalculada depois de ${tentativa} tentativas (empresa ${tenantId}): ${motivo}`);
      }
      return false;
    }
  }

  // Robô (n8n, com a senha dele): abre um chamado de atendimento (handoff) para a loja. O chamado aberto cala o
  // robô no número (robo-pausa.ts) — por isso só com a senha (ERR-320). O chamado vem LIGADO ao pedido do cliente
  // (o número citado, ou o pedido em andamento do mesmo telefone): sem o pedido, o cancelamento pedido pelo robô não
  // podia ser aceito na tela (o aceite cancela pelo id).
  async abrirAtendimento(token: string, dtoDoRobo: any, segredo: string, ficha?: unknown) {
    if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
    // O `\n` que a IA escreve como TEXTO vira a quebra de linha (18/11/2026, `mensagemDoRobo`), antes de qualquer canal: o
    // resumo "Motivo / Quer / Já fiz" e a mensagem guardada saem em linhas, em todo caminho (WhatsApp, Direct, chat…).
    const dto = dtoDoRobo && typeof dtoDoRobo === 'object' ? { ...dtoDoRobo, mensagem: mensagemDoRobo(dtoDoRobo.mensagem) } : dtoDoRobo;
    const cfg = await this.resolver(token);
    // O IMPASSE repete na hora (V93, ERR-2178): gravar o caso também toca o marcador do sync da empresa, a mesma linha que a venda,
    // a cozinha e as outras conversas tocam — com várias ao mesmo tempo o Postgres derruba uma (40P01), e a ferramenta voltava "o
    // sistema não respondeu" com o cliente à espera da equipe. Em todo canal a gravação é UMA instrução ou UMA transação e o aviso à
    // tela só sai depois dela: a que caiu não deixou nada, e repetir não abre o caso em dobro (o do mesmo cliente soma).
    return repetirNoImpasse(() => this.abrirOCasoDoRobo(cfg, dto, ficha), {
      aoRepetir: (n, e: any) => this.logger.warn(`abrir o caso caiu num impasse (tentativa ${n}): ${e?.code ?? e?.message}`),
    });
  }

  /** O caso de cada canal (a porta é o `abrirAtendimento`, que confere a senha do robô e repete no impasse). */
  private async abrirOCasoDoRobo(cfg: any, dto: any, ficha?: unknown) {
    // A conversa de TESTE do atendente (mig 382): o "telefone" é `teste:<id>` — NÃO abre caso, não pausa, não avisa
    // ninguém: calcula o que aconteceria (a mesma regra do caminho de verdade) e grava a linha 'sistema' no teste. NUNCA
    // cai no caminho do telefone.
    if (ehChaveDeTeste(dto?.telefone)) return this.simularAtendimentoNoTeste(cfg, dto);
    // O robô no Direct do Instagram (mig 378): o "telefone" é `ig:<igsid>` — o caso é o do Direct, só com a ficha do Direct
    // desta empresa e deste cliente. NUNCA cai no caminho do telefone: tirando o `ig:`, sobram dígitos (V79).
    // A ficha do Direct (e a do Messenger) vem no CORPO (`conversa`, os fluxos do Direct) ou no CABEÇALHO `x-regem-conversa`
    // (o fluxo "porta única" 2.x, que atende todos os canais e manda a ficha só no cabeçalho — sem ela, o caso do cliente do
    // Instagram voltava 401 e o robô dizia "não consegui chamar a equipe", ERR-691). A ficha é a mesma, assinada; a
    // conferência é a mesma (empresa e cliente).
    const comFicha = { ...dto, conversa: dto?.conversa ?? (typeof ficha === 'string' ? ficha : undefined) };
    if (ehChaveDoDirect(dto?.telefone)) {
      if (!this.instagram || !idDaChave(dto?.telefone)) throw new UnauthorizedException('Conversa do Direct inválida.');
      return this.comAFalaDelicada(cfg.tenantId, dto, await this.instagram.abrirPeloRobo(cfg.tenantId, comFicha));
    }
    // O robô no Messenger do Facebook (mig 386): o "telefone" é `fb:<psid>` — o caso é o do Messenger, só com a ficha do
    // Messenger desta empresa e deste cliente. NUNCA cai no caminho do telefone: tirando o `fb:`, sobram dígitos (V79).
    if (ehChaveDoMessenger(dto?.telefone)) {
      if (!this.messenger || !idDaChaveDoMessenger(dto?.telefone)) throw new UnauthorizedException('Conversa do Messenger inválida.');
      return this.comAFalaDelicada(cfg.tenantId, dto, await this.messenger.abrirPeloRobo(cfg.tenantId, comFicha));
    }
    // O atendente virtual no CHAT DO iFOOD E DA 99 (F5, mig 383): o "telefone" é `chat:<id da fala>` — o caso é o de chat
    // DESSA conversa (a da empresa do token), pelo mesmo caminho dos casos do chat. NUNCA cai no caminho do telefone.
    if (ehChaveDoChat(dto?.telefone))
      return this.comAFalaDelicada(cfg.tenantId, dto, await chamarAtendenteNoChat(this.db, (e, d) => this.events.emit(e, d), cfg.tenantId, dto));
    // Os COMENTÁRIOS dos posts do Instagram (F6, mig 384): o "telefone" é `cm:<comentário de cima>` — o caso
    // `instagram_comentario` da conversa (da empresa do token) e a resposta privada no Direct. NUNCA cai no caminho do telefone.
    if (ehChaveDoComentario(dto?.telefone)) {
      if (!this.instagram) throw new UnauthorizedException('Conversa do comentário inválida.');
      return this.comAFalaDelicada(cfg.tenantId, dto, await this.instagram.comentarios.chamarPeloRobo(cfg.tenantId, dto));
    }
    // O NÚMERO do caso é o da FICHA da conversa quando ela vem (16/11 — o documento do dono, "separação de acesso"): o caso
    // abre (e cala o robô) no cliente que está falando, nunca num número que a IA escreveu. Sem a ficha, o do corpo.
    const conversa = lerConversa(ficha);
    const telefone = conversa && conversa.tenantId === cfg.tenantId ? conversa.telefone : dto?.telefone;
    const pedido = await this.pedidoDoChamado(cfg.tenantId, dto?.pedidoNumero, telefone);
    // Cliente irritado → `urgente: true` (mig 343): a tela põe na frente, em vermelho. O mesmo cliente com um chamado
    // já aberto não ganha outro: soma ao aberto e só sobe a prioridade (abrirPeloRobo).
    // O resumo do caso (Onda 1, PR 4): motivo, o que o cliente quer e o que o robô já fez — dos campos próprios ou das
    // linhas "Motivo / Quer / Já fiz" da mensagem. A resposta traz a POSIÇÃO na fila, que o robô diz ao cliente.
    // Fora do HORÁRIO DA EQUIPE (mig 379), pelo horário DESTE cardápio: o caso vira recado e a resposta traz
    // `foraDoHorario`, `equipeVolta` e `paraOCliente` (o robô manda a frase como veio, sem a posição).
    const prioridade = prioridadeDe(dto);
    const vendaTravada = await this.sinaisDaVendaTravada(cfg, telefone);
    return this.atendimento.abrirPeloRobo(cfg.tenantId, cfg.unidadeId, {
      ...(vendaTravada.length ? { sinais: vendaTravada } : {}),
      tipo: dto?.tipo,
      cliente: dto?.cliente,
      telefone,
      pedidoNumero: dto?.pedidoNumero || pedido?.numero || undefined,
      pedidoId: pedido?.id,
      mensagem: dto?.mensagem,
      prioridade,
      resumo: resumoDoRobo(dto, prioridade === 'urgente'),
      cardapioId: cfg.id,
      // A TRIAGEM (mig 534, Q-4): o nível que a IA propôs e o porquê dela (0 ou vazio = não propôs — o padrão do tipo).
      nivel: dto?.nivel,
      nivelMotivo: dto?.porque ?? dto?.nivelMotivo,
    });
  }

  /**
   * A VENDA TRAVADA (ERR-1873 — a primeira noite de uma loja com o atendente no Regem, 22/12/2026): o cliente montando um pedido
   * com o atendente (o carrinho ABERTO com itens, mexido há até 60 min) e a equipe chamada — quase sempre o endereço que não
   * passou. Era Pouco urgente e as vendas se perderam: agora Urgente e, com a entrega fechando em até 30 min, Muito urgente
   * (para alguém ligar antes de fechar). Só lê; a leitura que falha não impede o caso — ele abre sem o sinal.
   */
  async sinaisDaVendaTravada(cfg: any, telefone: unknown, agora: Date = new Date()): Promise<Sinal[]> {
    const chave = chaveTelefone(String(telefone ?? ''));
    // O carrinho do robô é só da nuvem (V1): no servidor da loja não há o que conferir.
    if (!chave || ehServidorLocal()) return [];
    try {
      const r: any = await this.db.execute(sql`
        select 1
          from robo_carrinho
         where tenant_id = ${cfg.tenantId}::uuid and telefone_chave = ${chave} and status = 'aberto'
           and jsonb_array_length(itens) > 0 and atualizado_em > now() - interval '60 minutes'
         limit 1`);
      if (!((r?.rows ?? r ?? []) as any[]).length) return [];
      const falta = cfg.aberto === false ? null : minutosAteFechar(this.horariosDoTipo(cfg, 'entrega'), this.especiaisDoTipo(cfg, 'entrega'), agora);
      return [sinal(falta != null && falta <= 30 ? 'venda_travada_fechando' : 'venda_travada')];
    } catch (e: any) {
      this.logger.warn(`venda travada não conferida para a triagem: ${String(e?.code ?? e?.message ?? e).slice(0, 120)}`);
      return [];
    }
  }

  /** O caso do Direct, do Messenger, do comentário e do chat ganha o sinal da fala delicada (no WhatsApp, o `abrirPeloRobo` já confere). */
  private async comAFalaDelicada<T>(tenantId: string, dto: any, r: T): Promise<T> {
    await somarAFalaDelicada(this.db, (e, d) => this.events.emit(e, d), tenantId, (r as any)?.id, [dto?.mensagem]);
    return r;
  }

  /**
   * O "chamar atendente" na conversa de TESTE do atendente (F4, mig 382). A conversa de teste tem de ser da MESMA empresa
   * do token do cardápio (senão 404). O que o caminho de verdade faria — o recado para o responsável (F3), o recado para a
   * abertura (F1, ou "simular fora do horário") ou a equipe chamada, com a posição na fila — sai da MESMA regra
   * (`AtendimentoService.simularPeloRobo`) e o robô recebe a MESMA forma de resposta (inclusive o `paraOCliente`). Nada é
   * gravado fora do teste: a linha 'sistema' diz o que aconteceria (e guarda o caso simulado, para a próxima chamada somar
   * como o caminho real soma). O cardápio do token dá o horário e a loja (como no caminho real); no Direct, sem loja.
   */
  private async simularAtendimentoNoTeste(cfg: any, dto: any) {
    const teste = await testeDaChave(this.db, dto?.telefone);
    if (!teste || teste.tenantId !== cfg.tenantId) throw new NotFoundException('Conversa de teste não encontrada.');
    const prioridade = prioridadeDe(dto);
    const [anteriores, assuntos] = await Promise.all([casosSimuladosDoTeste(this.db, teste.id), assuntosDaEmpresa(this.db, teste.tenantId)]);
    const sim = await this.atendimento.simularPeloRobo(
      cfg.tenantId,
      teste.canal === 'direct' ? null : (cfg.unidadeId ?? null),
      { tipo: dto?.tipo, cliente: dto?.cliente, mensagem: dto?.mensagem, prioridade, cardapioId: cfg.id },
      { canal: teste.canal, foraDoHorario: teste.foraDoHorario, anteriores },
    );
    // No chat do iFood (F5) os assuntos que não são pedido não se aplicam: nada de "não é por aqui" (o tipo vira o caso comum).
    const nao = sim.resultado === 'responsavel' || teste.canal === 'chat' ? null : assuntoNaoEPorAqui(assuntos, dto?.tipo);
    const linha = linhaDaSimulacao(sim, nao, teste.canal);
    await gravarMensagem(this.db, teste, { autor: 'sistema', texto: linha.texto, simulado: linha.simulado });
    return sim.resposta;
  }

  /**
   * O pedido do chamado do robô — SEMPRE do mesmo telefone (a chave casa com/sem 55 e nono dígito): o número citado
   * nos últimos 3 dias; sem número, o pedido em andamento mais recente das últimas 12 h. Nada casa → sem pedido.
   * O número citado na ordem do dono (22/12/2026, `common/pedido-pelo-numero.ts`): primeiro a numeração do Regem, depois o
   * código de outra plataforma — cada etapa com o telefone e a janela.
   */
  private async pedidoDoChamado(
    tenantId: string,
    numero: unknown,
    telefone: unknown,
  ): Promise<{ id: string; numero: string } | null> {
    const k = chaveTelefone(telefone);
    if (!k) return null;
    const doTelefone = or(
      sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${k}`,
      sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone2}`)} = ${k}`,
    );
    const ler = (filtro: SQL | undefined) =>
      this.db
        .select({ id: pedidoExterno.id, numero: pedidoExterno.numero, displayId: pedidoExterno.displayId })
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), filtro, doTelefone))
        .orderBy(desc(pedidoExterno.criadoEm))
        .limit(1);
    const num = String(numero ?? '').replace(/\D/g, '');
    const [p] = num
      ? (
          await procurarPeloNumero(
            numeroProcurado(num),
            colunasDaTabela(pedidoExterno),
            (onde) => ler(and(gte(pedidoExterno.criadoEm, sql`now() - interval '3 days'`), onde)),
            // O chamado do atendente fala com o cliente: o código do resumo antes da senha do dia (22/12/2026).
            { codigoPrimeiro: true },
          )
        ).linhas
      : await ler(and(gte(pedidoExterno.criadoEm, sql`now() - interval '12 hours'`), sql`${pedidoExterno.status} not in ('concluido', 'cancelado')`));
    return p ? { id: p.id, numero: String(p.displayId ?? p.numero ?? '') } : null;
  }

  // ===== Config (gestor) =====
  private async configRaw(tenantId: string, unidadeId?: string | null) {
    const [row] = await this.db
      .select()
      .from(cardapioConfig)
      .where(
        and(
          eq(cardapioConfig.tenantId, tenantId),
          unidadeId
            ? eq(cardapioConfig.unidadeId, unidadeId)
            : sql`unidade_id is null`,
        ),
      );
    return row;
  }

  /**
   * A LOJA ESTÁ ATENDENDO AGORA? (`situacao-da-loja.ts`, 15/11/2026) — para o `consultar_loja` do atendente virtual. Só lê
   * o que já está no banco, nada de consulta a aplicativo por mensagem: a situação da loja na 99 (o aviso `shopStatus`,
   * guardado em `integracao.config.situacaoDaLoja`; vale por 12 h), a pausa que o Regem pôs no iFood ou na 99 (a que
   * falhou no canal não conta), a última batida do servidor da loja e os canais com pedido aceito nos últimos 30 min (o
   * "vendendo agora", ERR-1476). Falhou a leitura: o veredito do horário, como antes.
   */
  async situacaoConferida(token: string, cardapioAberto: boolean, agoraDado?: Date): Promise<SituacaoConferida> {
    const agora = agoraDado ?? new Date();
    // O "vendendo agora" compara com a hora do BANCO quando ninguém passou o instante: o pedido grava `criado_em` em
    // microssegundos e a hora do Node vem cortada em milissegundos — o pedido aceito no mesmo milissegundo ficava de fora
    // (ERR-1506, a mesma raiz do ERR-1505). `now()` e não `clock_timestamp()`: a volátil sai da condição do índice e vira
    // filtro; a consulta roda numa transação que começa depois da gravação do pedido.
    const agoraSql = sql`coalesce(${agoraDado ? agoraDado.toISOString() : null}::timestamptz, now())`;
    try {
      const cfg = await this.resolver(token);
      const t = cfg.tenantId;
      const u = cfg.unidadeId ?? null;
      const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
      const [i99, pausas, batida, vendas] = await Promise.all([
        this.db.execute(sql`
          select config #> '{situacaoDaLoja}' as s from integracao
           where tenant_id = ${t} and canal = '99food' and ativo = true and (unidade_id is null or unidade_id = ${u}::uuid)
           order by (unidade_id is null) limit 1`),
        this.db.execute(sql`
          select canal, ate, motivo, motivo_texto, externo_situacao, externo_erro from pausa_canal
           where tenant_id = ${t} and canal in ('ifood', 'food99') and ate > ${agora.toISOString()}::timestamptz
             and (unidade_id is null or unidade_id = ${u}::uuid) and coalesce(externo_situacao, '') <> 'erro'
           order by ate desc`),
        this.ultimaBatidaDoServidor(t, u, agora),
        // ERR-1476: os canais com pedido ACEITO há pouco (nem "novo", nem cancelado) — a loja está vendendo por eles agora.
        // Pelo índice `idx_pedido_externo_periodo` (tenant_id, criado_em); a loja do cardápio, ou todas se ele é da empresa.
        this.db.execute(sql`
          select distinct canal from pedido_externo
           where tenant_id = ${t} and criado_em > ${agoraSql} - make_interval(mins => ${VENDENDO_AGORA_MIN}::int)
             and criado_em <= ${agoraSql}
             and status not in ('novo', 'cancelado') and deleted_at is null
             and (${u}::uuid is null or unidade_id is null or unidade_id = ${u}::uuid)`),
      ]);
      const canais: SinalDoCanal[] = [];
      // ERR-1939: a pausa que a equipe desfez no Gestor de Pedidos do iFood não é mais pausa, e o atendente não fecha a loja por
      // ela. A que só não pegou no app continua valendo AQUI: quem pausou quis parar de vender, e é disso que o veredito fala.
      const pausadas = linhas(pausas).filter((p) => !pausaReabertaPelaEquipe(p));
      const s99 = linhas(i99)[0]?.s;
      const s99Fresca = s99?.estado && s99?.em && agora.getTime() - new Date(s99.em).getTime() <= 12 * 3_600_000;
      if (s99Fresca) {
        // A pausa que o REGEM fez na 99 volta pelo shopStatus da própria 99: continua sendo a pausa do Regem (fonte 'regem'),
        // que fecha o atendimento — não "a plataforma fechou", que com o servidor da loja com sinal não fecha (ERR-1873).
        const pausa99 = pausadas.find((p) => p.canal === 'food99');
        const doRegem = !!pausa99 && s99.estado !== 'aberta';
        canais.push({
          nome: '99',
          // pausada pelo Regem conta como pausada — nem o "fora do horário" da 99 a tira do veredito
          estado: doRegem ? 'pausada' : s99.estado,
          motivo: s99.motivo ?? (doRegem ? rotuloDoMotivo(pausa99.motivo, pausa99.motivo_texto) : null),
          ate: s99.ate ?? (doRegem ? new Date(pausa99.ate).toISOString() : null),
          fonte: doRegem ? 'regem' : 'plataforma',
        });
      }
      for (const p of pausadas) {
        const nome = p.canal === 'ifood' ? 'iFood' : '99';
        if (canais.some((c) => c.nome === nome)) continue; // a 99 já disse; a mais nova pausa por canal basta
        canais.push({ nome, estado: 'pausada', motivo: rotuloDoMotivo(p.motivo, p.motivo_texto), ate: new Date(p.ate).toISOString(), fonte: 'regem' });
      }
      const vendendoAgora = linhas(vendas).map((r) => String(r.canal ?? '')).filter(Boolean);
      return vereditoDaLoja({ cardapioAberto, canais, servidor: sinalDoServidor(batida, agora), vendendoAgora, agora });
    } catch (e: any) {
      this.logger.warn(`situação conferida da loja: ${e?.message ?? e} — segue o horário do cardápio`);
      return vereditoDaLoja({ cardapioAberto, canais: [], servidor: null, agora });
    }
  }

  /** A última batida do servidor da loja. Só a nuvem tem a `edge_status` (a rota do robô é @CloudOnly); sem servidor, null. */
  private async ultimaBatidaDoServidor(tenantId: string, unidadeId: string | null, agora: Date): Promise<Date | string | null> {
    try {
      const r: any = await this.db.execute(sql`
        select max(recebido_em) as ultima from edge_status
         where tenant_id = ${tenantId} and (unidade_id is null or unidade_id = ${unidadeId}::uuid)
           and recebido_em > ${new Date(agora.getTime() - 7 * 86_400_000).toISOString()}::timestamptz`);
      return (r?.rows ?? r ?? [])[0]?.ultima ?? null;
    } catch (e: any) {
      if ((e?.code ?? e?.cause?.code) === '42P01') return null;
      throw e;
    }
  }

  /**
   * O BALCÃO AGORA, para o atendente (mig 652, `balcao.ts`): o horário que a loja cadastrou para ele e a prova de que alguém está
   * vendendo — um caixa do balcão aberto há menos de 24 horas. O servidor da loja sem sinal: o caixa que a nuvem vê pode já ter
   * fechado, então não se confirma. Falhou a leitura: null, e o atendente não fala do balcão.
   */
  async balcaoDoRobo(token: string, agora: Date = new Date()): Promise<BalcaoAgora | null> {
    try {
      const cfg = await this.resolver(token);
      const semOCaixa = balcaoAgora({ horarios: cfg.horariosBalcao, especiais: cfg.diasEspeciais, caixaAberto: null }, agora);
      if (!semOCaixa || semOCaixa.estado === 'fechado') return semOCaixa;
      const u = cfg.unidadeId ?? null;
      const [caixa, batida] = await Promise.all([
        this.db.execute(sql`
          select 1 from caixa_sessao
           where tenant_id = ${cfg.tenantId} and status = 'aberta' and origem = 'pdv'
             and aberta_em > ${new Date(agora.getTime() - 86_400_000).toISOString()}::timestamptz
             and (${u}::uuid is null or unidade_id is null or unidade_id = ${u}::uuid) limit 1`),
        this.ultimaBatidaDoServidor(cfg.tenantId, u, agora),
      ]);
      const aberto = ((caixa as any)?.rows ?? caixa ?? []).length > 0;
      return balcaoAgora(
        { horarios: cfg.horariosBalcao, especiais: cfg.diasEspeciais, caixaAberto: sinalDoServidor(batida, agora) === 'sem_sinal' ? null : aberto },
        agora,
      );
    } catch (e: any) {
      this.logger.warn(`balcão da loja não lido (${e?.message ?? e}): o atendente não fala dele`);
      return null;
    }
  }

  // ===== Consultas do robô (Fase 2): a loja pela chave do WhatsApp, com a senha do robô =====
  /** O token do cardápio da loja do robô: pela instância da Evolution ou pelo phoneNumberId da API oficial. */
  async tokenDaLojaDoRobo(segredo: string, instancia?: string, phoneNumberId?: string): Promise<string> {
    if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
    const pid = String(phoneNumberId ?? '').trim();
    const inst = String(instancia ?? '').trim();
    if (!pid && !inst) throw new BadRequestException('Informe a instância ou o phoneNumberId.');
    // A conversa de TESTE do atendente (mig 382): a chave `teste:<id>` dá o cardápio do teste (escolhido ao abrir) — mesmo
    // com o robô desligado na loja e sem WhatsApp/Instagram conectado (é para testar antes de ligar). Só LEITURA: as
    // consultas leem os dados de verdade da empresa do teste; as rotas de telefone e de envio recusam `teste:`.
    if (!pid && ehChaveDeTeste(inst)) {
      const t = await testeDaChave(this.db, inst);
      if (!t?.cardapio?.token) throw new NotFoundException('Conversa de teste não encontrada.');
      return t.cardapio.token;
    }
    // O Direct do Instagram (mig 378): a chave `ig:<conta>` dá o cardápio que o robô do Direct usa — só com o robô do
    // Direct ligado. É a ÚNICA porta das consultas que conhece `ig:`; as de telefone (pedidos, link do cliente) recusam.
    if (!pid && ehChaveDoDirect(inst)) {
      const c = this.instagram ? await this.instagram.cardapioDaConta(inst) : null;
      if (!c) throw new NotFoundException('Instagram não vinculado a uma loja com o robô ligado.');
      return c.token;
    }
    // O Messenger do Facebook (mig 386): a chave `fb:<página>` dá o cardápio que o robô do Messenger usa — só com o robô do
    // Messenger ligado. Só LEITURA; as rotas de telefone (pedidos, link do cliente) recusam `fb:`.
    if (!pid && ehChaveDoMessenger(inst)) {
      const c = this.messenger ? await this.messenger.cardapioDaConta(inst) : null;
      if (!c) throw new NotFoundException('Página do Facebook não vinculada a uma loja com o robô ligado.');
      return c.token;
    }
    // O CHAT DO iFOOD E DA 99 (F5, mig 383): a chave `chat:<id da fala>` dá o cardápio ATIVO da loja da conversa — o que o
    // atendente consulta (loja, cardápio, taxa e as instruções). Só LEITURA; as rotas de telefone e de envio recusam `chat:`.
    if (!pid && ehChaveDoChat(inst)) {
      const conversa = await conversaDaChave(this.db, inst);
      const c = conversa ? await cardapioDoChat(this.db, conversa.tenantId, conversa.unidadeId) : null;
      if (!c) throw new NotFoundException('Conversa do chat não encontrada (ou a loja sem cardápio ativo).');
      return c.token;
    }
    // Os COMENTÁRIOS dos posts do Instagram (F6, mig 384): a chave `cm:<comentário de cima>` dá o cardápio do robô da conta —
    // só com o robô dos comentários ligado, a permissão e o cardápio ativo. Só LEITURA; as rotas de telefone e de envio recusam.
    if (!pid && ehChaveDoComentario(inst)) {
      const c = this.instagram ? await this.instagram.comentarios.cardapioDaChave(inst) : null;
      if (!c) throw new NotFoundException('Comentário do Instagram não encontrado (ou o robô dos comentários desligado).');
      return c.token;
    }
    const [cfg] = await this.db
      .select({ token: cardapioConfig.token })
      .from(cardapioConfig)
      .where(pid ? eq(cardapioConfig.waCloudPhoneId, pid) : eq(cardapioConfig.evolutionInstancia, inst));
    if (!cfg?.token) throw new NotFoundException('Número/instância não vinculado a uma loja.');
    return cfg.token;
  }

  /**
   * O jeito do atendente virtual no canal (F2, mig 380 — `perfis-do-atendente.ts`), para as instruções do robô: o perfil do
   * canal (o de FORA do horário quando a equipe não está — o horário deste cardápio, F1) e o jeito da loja. A empresa vem
   * do token (o cardápio da instância; no Direct, o cardápio do robô). Só lê o horário da equipe quando o perfil de fora
   * do horário muda alguma coisa. Nunca rejeita: falha de leitura = '' (as instruções de hoje), com o motivo no log.
   */
  async jeitoDoAtendenteDoRobo(token: string, canal: CanalDoPerfil, opcoes: { foraDoHorario?: boolean } = {}): Promise<string> {
    let tenantId = '';
    try {
      const cfg = await this.resolver(token);
      tenantId = cfg.tenantId;
      const perfis = await perfisDaEmpresa(this.db, cfg.tenantId);
      const { perfil, foraDoHorario } = perfis[canal];
      let atendendo = true;
      // O teste do atendente com "simular fora do horário" (mig 382): como se a equipe não estivesse — o mesmo perfil que a
      // loja teria fora do horário.
      if (opcoes.foraDoHorario === true) atendendo = false;
      else if (foraDoHorario !== 'mesmo' && foraDoHorario !== perfil)
        atendendo = (await situacaoDaEquipe(this.db, cfg.tenantId, { cardapioId: cfg.id, unidadeId: cfg.unidadeId })).atendendo;
      return jeitoDoAtendente(perfis, canal, atendendo);
    } catch (e: any) {
      this.logger.warn(`perfil do atendente (${canal}) não lido (empresa ${tenantId || '?'}; vale o jeito de hoje): ${e?.message ?? e}`);
      return '';
    }
  }

  /**
   * Os assuntos que não são pedido (F3, mig 381 — `assuntos-do-atendente.ts`), para as instruções do robô: a seção do canal
   * (no WhatsApp o contato é o número; no Direct o robô pergunta). A empresa vem do token, como o perfil. Nunca rejeita:
   * falha de leitura = '' (as instruções de hoje), com o motivo no log.
   */
  async assuntosDoAtendenteDoRobo(token: string, canal: CanalDosAssuntos): Promise<string> {
    let tenantId = '';
    try {
      const cfg = await this.resolver(token);
      tenantId = cfg.tenantId;
      const assuntos = await assuntosDaEmpresa(this.db, cfg.tenantId);
      // "Explica as vagas e manda o link": a página da loja do cardápio, ligada e com o módulo ligado (senão, recado).
      // "Faz a pré-entrevista" só roda no WhatsApp: no Direct e no Messenger, o robô manda o link da página (frente 1 da contratação).
      let vagas: PaginaParaORobo | null = null;
      if (assuntos.vaga.modo === 'link' || assuntos.vaga.modo === 'pre') {
        try {
          vagas = await paginaParaORobo(this.db, cfg.tenantId, cfg.unidadeId ?? null, async (t, u) => !!(await this.modulos?.ativo(t, u, MODULO_VAGAS)));
        } catch (e: any) {
          this.logger.warn(`página de vagas para o robô não lida (empresa ${tenantId}; o robô deixa o recado): ${e?.message ?? e}`);
        }
      }
      return blocoDasInstrucoes(assuntos, canal, vagas);
    } catch (e: any) {
      this.logger.warn(`assuntos do atendente (${canal}) não lidos (empresa ${tenantId || '?'}; valem as instruções de hoje): ${e?.message ?? e}`);
      return '';
    }
  }

  /**
   * O que a loja ensinou ao atendente (F4, mig 382 — `conhecimento-do-atendente.ts`), para as instruções do robô de TODOS os
   * canais: a seção "O QUE A LOJA ENSINOU". A empresa vem do token, como o perfil. Sem itens (ou num banco sem a 382) = ''
   * — as instruções de hoje. Nunca rejeita: falha de leitura = '', com o motivo no log.
   */
  async conhecimentoDoRobo(token: string): Promise<string> {
    let tenantId = '';
    try {
      const cfg = await this.resolver(token);
      tenantId = cfg.tenantId;
      return blocoDoConhecimento(await itensParaAsInstrucoes(this.db, cfg.tenantId));
    } catch (e: any) {
      this.logger.warn(`conhecimento do atendente não lido (empresa ${tenantId || '?'}; valem as instruções de hoje): ${e?.message ?? e}`);
      return '';
    }
  }

  /**
   * "Mandar print de ajuda" (mig 442, D3) da loja do robô, para as instruções: ligado entra a seção PRINT DE AJUDA. Nunca
   * rejeita: sem conseguir ler (ou sem a coluna), desligado — as instruções de hoje.
   */
  async printDeAjudaDoRobo(token: string): Promise<boolean> {
    try {
      const cfg = await this.resolver(token);
      const r: any = await this.db.execute(
        sql`select coalesce((to_jsonb(rc) ->> 'print_ajuda')::boolean, false) as ligado from robo_config rc where rc.tenant_id = ${cfg.tenantId}::uuid`,
      );
      return (r?.rows ?? r)?.[0]?.ligado === true;
    } catch (e: any) {
      this.logger.warn(`print de ajuda não lido (valem as instruções sem ele): ${e?.message ?? e}`);
      return false;
    }
  }

  /** "Aceitar pedido agendado" ligado na loja (mig 455, D4c): entra a seção PEDIDO AGENDADO nas instruções do robô. */
  async agendadoDoRobo(token: string): Promise<boolean> {
    try {
      const cfg = await this.resolver(token);
      return ajustesDoAgendado(cfg).ativo && cfg.ramo !== 'servicos';
    } catch (e: any) {
      this.logger.warn(`pedido agendado não lido (valem as instruções sem ele): ${e?.message ?? e}`);
      return false;
    }
  }

  /**
   * A conversa de TESTE do atendente da chave `teste:<id>` (mig 382), para as instruções: o canal que ela imita e o
   * "simular fora do horário". Chave inválida ou teste que não existe = null (as consultas já recusaram pela chave).
   */
  async testeDoRobo(instancia: unknown): Promise<{ canal: CanalDoTeste; foraDoHorario: boolean } | null> {
    if (!ehChaveDeTeste(instancia)) return null;
    const t = await testeDaChave(this.db, instancia);
    return t ? { canal: t.canal, foraDoHorario: t.foraDoHorario } : null;
  }

  /**
   * A conversa do CHAT DO iFOOD E DA 99 da chave `chat:<id>` (F5, mig 383), para as instruções: a plataforma (iFood ou 99).
   * Chave inválida ou fala que não existe = null (as consultas já recusaram pela chave).
   */
  async chatDoRobo(instancia: unknown): Promise<{ plataforma: 'ifood' | '99food' } | null> {
    if (!ehChaveDoChat(instancia)) return null;
    const c = await conversaDaChave(this.db, instancia);
    return c ? { plataforma: c.canal } : null;
  }

  /** O link público do cardápio (sempre a nuvem — o cliente abre no celular dele). */
  linkDoCardapio(token: string): string {
    const base = (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/$/, '');
    return `${base}/c/${token}`;
  }

  /** O link direto de um produto no cardápio: abre o produto já na tela dele (`?produto=`, use-cardapio.ts). */
  linkDoProduto(token: string, produtoId: string): string {
    return `${this.linkDoCardapio(token)}?produto=${encodeURIComponent(produtoId)}`;
  }

  /**
   * O que a busca do robô precisa além do `menu` (robo-busca.ts — Fase 5, F2): as palavras dos ingredientes da FICHA
   * de cada produto — descendo nas sub-receitas (até 5 níveis, o que também segura um ciclo), sem as linhas de
   * embalagem (`somente_delivery`/`somente_balcao`) e sem as apagadas — e o que cada combo leva. Só para a rota do robô
   * (com a senha): os nomes da ficha viram palavras para casar a pergunta e nunca saem.
   */
  async dadosDaBuscaDoRobo(token: string): Promise<DadosDaBusca> {
    const cfg = await this.resolver(token);
    const tenantId = cfg.tenantId;
    const linhasDe = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
    // Os alérgenos (mig 454): o atendente só usa quando o cliente PERGUNTA; sem conseguir ler, a busca segue sem eles.
    const alergenos = lerAlergenosDoCardapio(this.db, tenantId).catch((e) => {
      this.logger.warn(`busca do robô: os alérgenos não foram lidos (${e?.message ?? e}); segue sem eles`);
      return new Map() as Awaited<ReturnType<typeof lerAlergenosDoCardapio>>;
    });
    const [ings, combos] = await Promise.all([
      this.db.execute(sql`
        with recursive arvore as (
          select p.id as produto_id, fi.item_id, fi.sub_ficha_id, fi.insumo_nome, 0 as nivel
            from produto p
            join ficha_ingrediente fi on fi.ficha_id = p.ficha_id and fi.tenant_id = p.tenant_id
           where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.ficha_id is not null
             and fi.deleted_at is null and not fi.somente_delivery and not fi.somente_balcao
          union all
          select a.produto_id, fi.item_id, fi.sub_ficha_id, fi.insumo_nome, a.nivel + 1
            from arvore a
            join ficha_ingrediente fi on fi.ficha_id = a.sub_ficha_id and fi.tenant_id = ${tenantId}::uuid
           where a.nivel < 5 and fi.deleted_at is null and not fi.somente_delivery and not fi.somente_balcao
        )
        select a.produto_id, coalesce(ie.nome, a.insumo_nome) as nome, ft.nome as sub_receita
          from arvore a
          left join item_estoque ie on ie.id = a.item_id
          left join ficha_tecnica ft on ft.id = a.sub_ficha_id`),
      this.db.execute(
        sql`select combo_produto_id, componente_produto_id from produto_combo_item where tenant_id = ${tenantId}::uuid and deleted_at is null`,
      ),
    ]);
    const ingredientes = new Map<string, Set<string>>();
    for (const r of linhasDe(ings)) {
      const id = String(r.produto_id);
      const s = ingredientes.get(id) ?? new Set<string>();
      for (const w of palavrasDe(r.nome)) s.add(w);
      if (r.sub_receita) for (const w of palavrasDe(r.sub_receita)) s.add(w);
      ingredientes.set(id, s);
    }
    const componentes = new Map<string, string[]>();
    for (const r of linhasDe(combos)) {
      const id = String(r.combo_produto_id);
      componentes.set(id, [...(componentes.get(id) ?? []), String(r.componente_produto_id)]);
    }
    return { ingredientes, componentes, alergenos: await alergenos, fraseDeCautela: fraseDeCautela(cfg.alergenosCautela) };
  }

  // Os mais pedidos de cada loja guardados por uma hora (a lista muda devagar; a busca do atendente roda várias vezes por
  // conversa). Chave = empresa + loja do cardápio; só leitura, nunca dado de um cliente.
  private static readonly MAIS_PEDIDOS_TTL_MS = 60 * 60 * 1000;
  private cacheMaisPedidos = new Map<string, { exp: number; vendidos: VendidoNoPeriodo[] }>();

  /**
   * Os mais vendidos da loja do cardápio nos últimos 30 dias, por produto, para o atendente (`robo-mais-pedidos.ts` — o dono,
   * 03/12/2026, a 11ª rodada da avaliação). As comandas são as das VENDAS QUE CONTAM (`common/vendas-que-contam.ts`), as mesmas
   * do Relatórios › Ranking de produtos: a comanda da loja fechada no período, sem pedido de canal, e a comanda do pedido que
   * vale (`pedidoVale`), pela hora em que o pedido chegou. A comanda do pedido que o canal CANCELOU continua "fechada", mas não
   * é venda — antes entrava aqui, e o atendente podia chamar de "o mais pedido" o que o canal cancelou (lateral L1 da auditoria
   * de Relatórios R1, REL-R1-03). Os 30 dias são os do relógio da operação, do 29º dia antes de hoje (`hojeISO()`) até a
   * meia-noite depois de hoje, sobre a própria coluna (`noPeriodoDeDias`, V46/V48). Só a loja do cardápio (cardápio da
   * empresa inteira = todas as lojas). A ordem é total (o produto desempata): a posição decide quem vira "o mais pedido".
   * Sem conseguir ler: lista vazia — o atendente segue sem o dado (e não diz que algo é o mais pedido).
   */
  async maisVendidosDoRobo(token: string): Promise<VendidoNoPeriodo[]> {
    try {
      const cfg = await this.resolver(token);
      const chave = `${cfg.tenantId}|${cfg.unidadeId ?? ''}`;
      const agora = Date.now();
      const guardado = this.cacheMaisPedidos.get(chave);
      if (guardado && guardado.exp > agora) return guardado.vendidos;
      const hoje = hojeISO();
      const desde = somarDias(hoje, -(MAIS_PEDIDOS_DIAS - 1));
      const vendas = comandasQueContam({
        tenantId: cfg.tenantId,
        unidade: cfg.unidadeId ?? null,
        periodo: (coluna) => noPeriodoDeDias(sql.raw(coluna), desde, hoje),
      });
      const r: any = await this.db.execute(sql`
        select ci.produto_id as id, coalesce(sum(ci.quantidade), 0) as qtd
          from (${vendas}) x
          join comanda_item ci on ci.comanda_id = x.comanda_id and ci.tenant_id = ${cfg.tenantId}
         where ci.produto_id is not null
         group by ci.produto_id
         order by qtd desc, ci.produto_id
         limit 10`);
      const vendidos = (Array.isArray(r) ? r : (r?.rows ?? [])).map((x: any) => ({ produtoId: String(x.id), qtd: Number(x.qtd) }));
      if (this.cacheMaisPedidos.size > 500) for (const [k, v] of this.cacheMaisPedidos) if (v.exp <= agora) this.cacheMaisPedidos.delete(k);
      this.cacheMaisPedidos.set(chave, { exp: agora + CardapioService.MAIS_PEDIDOS_TTL_MS, vendidos });
      return vendidos;
    } catch (e: any) {
      this.logger.warn(`busca do robô: os mais pedidos não foram lidos (${e?.message ?? e}); segue sem eles`);
      return [];
    }
  }

  /**
   * As formas de pagamento ativas da empresa, com as bandeiras marcadas (Financeiro › Formas de pagamento), para o
   * `consultar_loja` do atendente responder "passa o Alelo?" (`robo-bandeiras.ts`, protótipo aprovado em 03/12/2026). A forma é
   * da empresa (não tem loja). Sem conseguir ler: null — o atendente segue sem as bandeiras, como antes.
   */
  async formasDePagamentoDoRobo(token: string): Promise<LinhaDaForma[] | null> {
    try {
      const cfg = await this.resolver(token);
      return await this.db
        .select({
          nome: formaPagamento.nome,
          tipo: formaPagamento.tipo,
          ativo: formaPagamento.ativo,
          tiposPedido: formaPagamento.tiposPedido,
          bandeiras: formaPagamento.bandeiras,
        })
        .from(formaPagamento)
        // O Pix transferido é de quem recebe na loja: o cliente nunca o ouve do atendente (PX-5).
        .where(and(eq(formaPagamento.tenantId, cfg.tenantId), eq(formaPagamento.ativo, true), ne(formaPagamento.tipo, PIX_TRANSFERIDO)))
        .orderBy(formaPagamento.ordem, formaPagamento.nome);
    } catch (e: any) {
      this.logger.warn(`consulta do robô: as formas de pagamento não foram lidas (${e?.message ?? e}); segue sem as bandeiras`);
      return null;
    }
  }

  async getConfig(tenantId: string, unidadeId?: string | null) {
    // Base pública do cardápio digital: SEMPRE a nuvem (o cliente scaneia o QR com
    // o próprio celular, fora da rede da loja). Mesmo no edge/modo local, o link/QR
    // aponta para a nuvem; o pedido cai lá e o edge puxa via sync. Nunca é local.
    const cardapioBaseUrl = (
      process.env.CARDAPIO_PUBLIC_URL ||
      process.env.APP_URL ||
      'https://app.dmsregem.com'
    ).replace(/\/$/, '');
    const row = await this.configRaw(tenantId, unidadeId);
    return { ...(row ?? { ativo: false, modo: 'mesa', token: null }), cardapioBaseUrl };
  }

  // Campos de "dados da loja" (identidade + endereço + coords) — só o presidente/C&O
  // edita. Gerente pode salvar a config operacional do Delivery (bairros, robô,
  // pagamentos…), mas não a identidade da loja. RBAC no servidor.
  private static readonly CAMPOS_LOJA = [
    'nomePublico', 'logoEmoji', 'subtitulo', 'logoRef', 'documento',
    'responsavelNome', 'responsavelContato', 'contatoLoja', 'instagram', 'site', 'whatsapp',
    'endCep', 'endRua', 'endNumero', 'endBairro', 'endCidade', 'endEstado',
    'endReferencia', 'endComplemento', 'endLat', 'endLng',
  ];

  async setConfig(tenantId: string, unidadeId: string | null, dto: any, atorCategoria = 'presidente', atorId: string | null = null) {
    // Não-presidente não altera os dados da loja: ignora esses campos (mantém o atual).
    if (atorCategoria !== 'presidente') {
      for (const k of CardapioService.CAMPOS_LOJA) delete dto[k];
    }
    const row = await this.configRaw(tenantId, unidadeId);
    // Modo "desenhada no mapa" sem nenhuma área no ar = nenhuma entrega aceita: recusa antes de gravar (a tela também trava).
    if (dto.areaModo === 'mapa' && row?.areaModo !== 'mapa' && !(await this.temAreaNoAr(tenantId))) {
      throw new BadRequestException('Desenhe e deixe no ar pelo menos uma área antes de usar o modo "Desenhada no mapa".');
    }
    const vals: any = {
      ativo: dto.ativo != null ? !!dto.ativo : row?.ativo ?? false,
      modo: dto.modo ?? row?.modo ?? 'mesa',
      nomePublico: dto.nomePublico ?? row?.nomePublico ?? null,
      tema: dto.tema ?? row?.tema ?? 'claro',
      // Template do cardápio (`menu-themes.ts`). Valor que não é template (inclusive um layout
      // antigo vindo de tela desatualizada) não troca o que está gravado.
      menuTheme: ehTemplateCardapio(dto.menuTheme) ? dto.menuTheme : row?.menuTheme ?? 'classic',
      // Personalização do tema (cores + toggles + intervalo do banner). Merge com
      // o atual para permitir salvar só parte (ex.: só o intervalo pela tela de banners).
      // A chave `eventos` NÃO se grava por aqui: é do presidente e tem rota própria
      // (`eventos-cardapio.service.ts`). Esta tela manda o tema inteiro que carregou — sem tirar a
      // chave, um "Editar tema" aberto antes regravaria os eventos antigos por cima dos novos.
      temaConfig:
        dto.temaConfig && typeof dto.temaConfig === 'object'
          ? { ...(row?.temaConfig as any), ...semEventos(dto.temaConfig) }
          : row?.temaConfig ?? {},
      ramo: dto.ramo ?? row?.ramo ?? 'food',
      logoEmoji: dto.logoEmoji ?? row?.logoEmoji ?? null,
      subtitulo: dto.subtitulo ?? row?.subtitulo ?? null,
      aberto: dto.aberto != null ? !!dto.aberto : row?.aberto ?? true,
      tempoEntregaMin: dto.tempoEntregaMin ?? row?.tempoEntregaMin ?? null,
      tempoRetiradaMin: dto.tempoRetiradaMin ?? row?.tempoRetiradaMin ?? null,
      pedidoMinimo:
        dto.pedidoMinimo != null ? String(dto.pedidoMinimo) : row?.pedidoMinimo ?? null,
      avaliacao: dto.avaliacao != null ? String(dto.avaliacao) : row?.avaliacao ?? null,
      freteGratisAcima:
        dto.freteGratisAcima != null ? String(dto.freteGratisAcima) : row?.freteGratisAcima ?? null,
      pagamentos: dto.pagamentos ?? row?.pagamentos ?? [],
      fidelidadeAtiva: dto.fidelidadeAtiva != null ? !!dto.fidelidadeAtiva : row?.fidelidadeAtiva ?? false,
      // Regras de estorno/empilhamento (mig 125) — a loja configura.
      cancelamentoEstornaCashback:
        dto.cancelamentoEstornaCashback != null
          ? !!dto.cancelamentoEstornaCashback
          : row?.cancelamentoEstornaCashback ?? true,
      cupomBloqueiaComResgate:
        dto.cupomBloqueiaComResgate != null
          ? !!dto.cupomBloqueiaComResgate
          : row?.cupomBloqueiaComResgate ?? false,
      // Front envia o teto em REAIS (null/'' = sem limite); guardamos em centavos.
      cupomMaxCashbackCent:
        'cupomMaxCashbackReais' in dto
          ? dto.cupomMaxCashbackReais == null ||
            dto.cupomMaxCashbackReais === '' ||
            Number(dto.cupomMaxCashbackReais) <= 0
            ? null
            : Math.round(Number(dto.cupomMaxCashbackReais) * 100)
          : row?.cupomMaxCashbackCent ?? null,
      fidelidadeIntervaloHoras:
        dto.fidelidadeIntervaloHoras != null
          ? Math.max(0, Math.floor(Number(dto.fidelidadeIntervaloHoras) || 0))
          : row?.fidelidadeIntervaloHoras ?? 3,
      // Código de entrega (mig 348): ausente mantém (V16); só sim ou não (V15) — "false" em texto não pode virar "sim".
      usarCodigoEntrega:
        dto.usarCodigoEntrega != null
          ? exigirBooleano(dto.usarCodigoEntrega, 'usarCodigoEntrega')
          : row?.usarCodigoEntrega ?? true,
      // Modo Encomenda (mig 186) — opt-in + regras de data futura.
      encomendaAtiva:
        dto.encomendaAtiva != null ? !!dto.encomendaAtiva : row?.encomendaAtiva ?? false,
      encomendaAntecedenciaHoras:
        dto.encomendaAntecedenciaHoras != null
          ? Math.max(0, Math.floor(Number(dto.encomendaAntecedenciaHoras) || 0))
          : row?.encomendaAntecedenciaHoras ?? 24,
      encomendaHorizonteDias:
        dto.encomendaHorizonteDias != null
          ? Math.max(1, Math.floor(Number(dto.encomendaHorizonteDias) || 1))
          : row?.encomendaHorizonteDias ?? 30,
      encomendaCorte:
        'encomendaCorte' in dto
          ? (dto.encomendaCorte || null)
          : row?.encomendaCorte ?? null,
      encomendaCorteInicio:
        'encomendaCorteInicio' in dto
          ? (dto.encomendaCorteInicio || null)
          : row?.encomendaCorteInicio ?? null,
      encomendaCapacidadeDia:
        'encomendaCapacidadeDia' in dto
          ? (dto.encomendaCapacidadeDia == null || dto.encomendaCapacidadeDia === '' || Number(dto.encomendaCapacidadeDia) <= 0
              ? null
              : Math.floor(Number(dto.encomendaCapacidadeDia)))
          : row?.encomendaCapacidadeDia ?? null,
      // Pedido agendado (mig 455, G10): ausente mantém; fora da lista = recusa (a tela só oferece a lista).
      agendadoAtivo: dto.agendadoAtivo !== undefined ? exigirBooleano(dto.agendadoAtivo, 'Aceitar pedido agendado') : row?.agendadoAtivo ?? false,
      agendadoAntecedenciaMin:
        'agendadoAntecedenciaMin' in dto ? daLista(dto.agendadoAntecedenciaMin, ANTECEDENCIAS_MIN, 'Antecedência mínima') : row?.agendadoAntecedenciaMin ?? 45,
      agendadoDias: 'agendadoDias' in dto ? daLista(dto.agendadoDias, DIAS_A_FRENTE, 'Até quantos dias à frente') : row?.agendadoDias ?? 1,
      agendadoLimiteJanela:
        'agendadoLimiteJanela' in dto
          ? dto.agendadoLimiteJanela == null || dto.agendadoLimiteJanela === ''
            ? null
            : daLista(dto.agendadoLimiteJanela, (LIMITES_POR_JANELA as readonly (number | null)[]).filter((x): x is number => x != null), 'Limite de pedidos por janela')
          : row?.agendadoLimiteJanela === undefined
            ? 4
            : row.agendadoLimiteJanela,
      // Sinal da encomenda — regra base (mig 187).
      encomendaExigeSinal:
        dto.encomendaExigeSinal != null ? !!dto.encomendaExigeSinal : row?.encomendaExigeSinal ?? false,
      encomendaSinalPct:
        'encomendaSinalPct' in dto
          ? (dto.encomendaSinalPct == null || dto.encomendaSinalPct === ''
              ? null
              : String(Math.min(Math.max(Number(dto.encomendaSinalPct) || 0, 0), 100)))
          : row?.encomendaSinalPct ?? null,
      encomendaCancelHoras:
        'encomendaCancelHoras' in dto
          ? (dto.encomendaCancelHoras == null || dto.encomendaCancelHoras === '' || Number(dto.encomendaCancelHoras) < 0
              ? null
              : Math.floor(Number(dto.encomendaCancelHoras)))
          : row?.encomendaCancelHoras ?? null,
      whatsapp: dto.whatsapp ?? row?.whatsapp ?? null,
      parcelasMax:
        dto.parcelasMax != null ? Number(dto.parcelasMax) || null : row?.parcelasMax ?? null,
      autoKds: dto.autoKds != null ? !!dto.autoKds : row?.autoKds ?? true,
      formasCartao: Array.isArray(dto.formasCartao)
        ? dto.formasCartao.filter((x: any) => typeof x === 'string' && x.trim()).map((x: string) => x.trim())
        : row?.formasCartao ?? [],
      // Loja / contatos
      logoRef: dto.logoRef ?? row?.logoRef ?? null,
      documento: dto.documento ?? row?.documento ?? null,
      responsavelNome: dto.responsavelNome ?? row?.responsavelNome ?? null,
      responsavelContato: dto.responsavelContato ?? row?.responsavelContato ?? null,
      contatoLoja: dto.contatoLoja ?? row?.contatoLoja ?? null,
      instagram: dto.instagram ?? row?.instagram ?? null,
      site: dto.site ?? row?.site ?? null,
      // Endereço
      endCep: dto.endCep ?? row?.endCep ?? null,
      endRua: dto.endRua ?? row?.endRua ?? null,
      endNumero: dto.endNumero ?? row?.endNumero ?? null,
      endBairro: dto.endBairro ?? row?.endBairro ?? null,
      endCidade: dto.endCidade ?? row?.endCidade ?? null,
      endEstado: dto.endEstado ?? row?.endEstado ?? null,
      endReferencia: dto.endReferencia ?? row?.endReferencia ?? null,
      endComplemento: dto.endComplemento ?? row?.endComplemento ?? null,
      endLat: dto.endLat != null ? String(dto.endLat) : row?.endLat ?? null,
      endLng: dto.endLng != null ? String(dto.endLng) : row?.endLng ?? null,
      // Área de atendimento (bairro | raio | mapa — a DESENHADA no mapa, mig 425; ligar o mapa exige área no ar, acima).
      areaModo: ['raio', 'bairro', 'mapa'].includes(dto.areaModo) ? dto.areaModo : row?.areaModo ?? 'bairro',
      raios: Array.isArray(dto.raios)
        ? dto.raios
            .map((r: any) => ({ ateKm: Number(r.ateKm) || 0, taxa: Number(r.taxa) || 0 }))
            .filter((r: any) => r.ateKm > 0)
            .sort((a: any, b: any) => a.ateKm - b.ateKm)
        : row?.raios ?? [],
      // Tipos de pedido
      tipoDelivery: dto.tipoDelivery != null ? !!dto.tipoDelivery : row?.tipoDelivery ?? true,
      tipoRetirada: dto.tipoRetirada != null ? !!dto.tipoRetirada : row?.tipoRetirada ?? false,
      tipoLocal: dto.tipoLocal != null ? !!dto.tipoLocal : row?.tipoLocal ?? false,
      // Horários
      horarios: Array.isArray(dto.horarios) ? dto.horarios : row?.horarios ?? [],
      horariosRetirada: Array.isArray(dto.horariosRetirada) ? dto.horariosRetirada : row?.horariosRetirada ?? [],
      horarioUnico: dto.horarioUnico != null ? !!dto.horarioUnico : row?.horarioUnico ?? true,
      // Até que horas o balcão vende (mig 652): só o atendente virtual usa.
      horariosBalcao: Array.isArray(dto.horariosBalcao) ? dto.horariosBalcao : row?.horariosBalcao ?? [],
      // A frase de cautela dos alérgenos (mig 454, A9): ausente mantém; vazia é recusada (sem ela o cliente leria "não
      // contém" como garantia); até 240 letras.
      alergenosCautela: 'alergenosCautela' in dto ? fraseDeCautelaDoDto(dto.alergenosCautela) : row?.alergenosCautela ?? null,
      // Robô de auto atendimento
      roboAtivo: dto.roboAtivo != null ? !!dto.roboAtivo : row?.roboAtivo ?? false,
      roboSaudacao: dto.roboSaudacao ?? row?.roboSaudacao ?? null,
      roboAusencia: dto.roboAusencia ?? row?.roboAusencia ?? null,
      roboPrompt: dto.roboPrompt ?? row?.roboPrompt ?? null,
      roboMensagens: Array.isArray(dto.roboMensagens)
        ? dto.roboMensagens
            .map((m: any) => ({ gatilho: String(m.gatilho ?? '').trim(), resposta: String(m.resposta ?? '').trim() }))
            .filter((m: any) => m.gatilho || m.resposta)
        : row?.roboMensagens ?? [],
    };
    // Coords da loja (necessárias p/ frete por raio): tem endereço mas não tem
    // lat/lng → geocoda uma vez (Nominatim). Falha → segue sem coords.
    if ((vals.endLat == null || vals.endLng == null) && vals.endRua) {
      const g = await geocode(
        montarEndereco([vals.endRua, vals.endNumero, vals.endBairro, vals.endCidade, vals.endEstado]),
      );
      if (g) {
        vals.endLat = String(g.lat);
        vals.endLng = String(g.lng);
      }
    }
    // A frase NOVA que promete pressa na entrega espera o presidente (saúde e segurança, SST-13). Só a que mudou é lida: ligar o cardápio ou
    // salvar outro ajuste nunca para por causa da frase que já estava gravada.
    const publicada =
      (vals.subtitulo ?? '') !== (row?.subtitulo ?? '')
        ? await segurarPressa(this.db, { tenantId, unidadeId, onde: 'cardapio', quemId: atorId, noAr: async () => [row?.subtitulo] }, [
            { deId: row?.id ?? null, nome: 'Frase do cardápio', textos: [vals.subtitulo] },
          ])
        : null;
    if (row) {
      await this.db
        .update(cardapioConfig)
        .set({ ...vals, updatedAt: new Date() })
        .where(eq(cardapioConfig.id, row.id));
    } else {
      vals.token = randomBytes(6).toString('hex'); // 12 chars
      await this.db.insert(cardapioConfig).values({ tenantId, unidadeId, ...vals });
    }
    await publicada?.();
    // Ligar ou desligar o código de entrega muda a conferência da entrega: quem mudou fica na auditoria.
    const codigoAntes = row?.usarCodigoEntrega ?? true;
    if (vals.usarCodigoEntrega !== codigoAntes)
      await this.auditoria?.registrar({
        tenantId,
        unidadeId,
        atorId,
        atorPerfil: atorCategoria,
        tipo: 'delivery',
        acao: vals.usarCodigoEntrega ? 'ligou_codigo_entrega' : 'desligou_codigo_entrega',
        entidadeTipo: 'cardapio_config',
        entidadeId: row?.id ?? null,
        detalhe: { de: codigoAntes, para: vals.usarCodigoEntrega },
        origem: 'web',
      });
    return this.getConfig(tenantId, unidadeId);
  }

  // ===== Bairros (frete) — gestor =====
  listarBairros(tenantId: string, unidadeId?: string | null) {
    return this.db
      .select()
      .from(cardapioBairro)
      .where(eq(cardapioBairro.tenantId, tenantId))
      .orderBy(cardapioBairro.ordem);
  }

  async setBairros(
    tenantId: string,
    unidadeId: string | null,
    bairros: { nome: string; taxa: number; ativo?: boolean }[],
  ) {
    await this.db
      .delete(cardapioBairro)
      .where(eq(cardapioBairro.tenantId, tenantId));
    if (bairros?.length) {
      await this.db.insert(cardapioBairro).values(
        bairros
          .filter((b) => b.nome?.trim())
          .map((b, i) => ({
            tenantId,
            unidadeId,
            nome: b.nome.trim(),
            taxa: String(Number(b.taxa) || 0),
            ativo: b.ativo !== false,
            ordem: i,
          })),
      );
    }
    return this.listarBairros(tenantId, unidadeId);
  }

  // ===== Área de entrega DESENHADA NO MAPA (mig 425 — `area-de-entrega.ts`) =====
  /** As áreas da empresa, na ordem da lista (a de cima vence onde se cruzam). */
  async listarAreas(tenantId: string): Promise<(AreaDesenhada & { cor: string | null })[]> {
    const r: any = await this.db.execute(sql`
      select id, nome, poligono, taxa, tempo_min, tempo_max, pedido_minimo, frete_gratis_acima, cor, ativo, ordem
        from cardapio_area_entrega where tenant_id = ${tenantId} order by ordem, criado_em`);
    return (r.rows ?? r ?? []).map((x: any) => ({ ...areaDaLinha(x), cor: x.cor ?? null }));
  }

  private async temAreaNoAr(tenantId: string): Promise<boolean> {
    const r: any = await this.db.execute(sql`select 1 from cardapio_area_entrega where tenant_id = ${tenantId} and ativo limit 1`);
    return (r.rows ?? r ?? []).length > 0;
  }

  /**
   * Grava a lista INTEIRA (apagar-e-inserir, como os bairros — a exclusão sincroniza pelo gatilho da mig 425), numa transação
   * com a trava da empresa (ERR-159: duas gravações juntas não se misturam). Toda recusa antes de gravar (V86). Com o modo
   * mapa ligado, a lista não pode ficar sem área no ar.
   */
  async setAreas(tenantId: string, unidadeId: string | null, lista: unknown, ator: { id?: string | null; perfil?: string | null } = {}) {
    const c = conferirAreas(lista);
    if (!c.ok) throw new BadRequestException(c.erro);
    const cores = Array.isArray(lista) ? lista.map((a: any) => (typeof a?.cor === 'string' ? a.cor.slice(0, 20) : null)) : [];
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from empresa where id = ${tenantId} for update`);
      const modo: any = await tx.execute(sql`
        select 1 from cardapio_config where tenant_id = ${tenantId} and area_modo = 'mapa' limit 1`);
      if ((modo.rows ?? modo ?? []).length && !c.areas.some((a) => a.ativo))
        throw new BadRequestException('A loja usa a área desenhada no mapa: deixe pelo menos uma área no ar (ou troque o modo antes).');
      await tx.execute(sql`delete from cardapio_area_entrega where tenant_id = ${tenantId}`);
      if (c.areas.length) {
        await tx.insert(cardapioAreaEntrega).values(
          c.areas.map((a, i) => ({
            tenantId,
            unidadeId,
            nome: a.nome,
            poligono: a.poligono,
            taxa: String(a.taxa),
            tempoMin: a.tempoMin,
            tempoMax: a.tempoMax,
            pedidoMinimo: a.pedidoMinimo != null ? String(a.pedidoMinimo) : null,
            freteGratisAcima: a.freteGratisAcima != null ? String(a.freteGratisAcima) : null,
            cor: cores[i] ?? null,
            ativo: a.ativo,
            ordem: a.ordem,
          })),
        );
      }
    });
    await this.auditoria?.registrar({
      tenantId,
      unidadeId,
      atorId: ator.id ?? null,
      atorPerfil: ator.perfil ?? null,
      tipo: 'delivery',
      acao: 'salvou_areas_entrega',
      entidadeTipo: 'cardapio_area_entrega',
      entidadeId: null,
      detalhe: { areas: c.areas.map((a) => ({ nome: a.nome, taxa: a.taxa, ativo: a.ativo, pontos: a.poligono.length })) },
      origem: 'web',
    });
    return this.listarAreas(tenantId);
  }

  // ===== Banners do cardápio (gestor) =====
  listarBanners(tenantId: string) {
    return this.db
      .select()
      .from(banner)
      .where(eq(banner.tenantId, tenantId))
      .orderBy(banner.ordem);
  }

  async setBanners(
    tenantId: string,
    unidadeId: string | null,
    banners: {
      imagemRef: string;
      titulo?: string;
      link?: string;
      ativo?: boolean;
      apareceDe?: string | null;
      apareceAte?: string | null;
      textoTitulo?: string | null;
      textoChamada?: string | null;
      descricao?: string | null;
      feitoComIa?: boolean;
      imagemAnimadaRef?: string | null;
    }[],
    lidosRecebidos?: unknown,
    atorId: string | null = null,
  ) {
    // PROMO-R1-20 e 21: a lista que a tela leu (os ids). O salvar troca a lista INTEIRA, então só grava se ninguém salvou
    // depois da leitura dela — senão 409 e a tela pede para recarregar (a alteração do outro gestor fica).
    const lidos = lerBannersLidos(lidosRecebidos);
    // Máximo de MAX_BANNERS no carrossel do cardápio. O destino ("Ao tocar, abre") e o período (B3, mig 482) são conferidos
    // ANTES de apagar os de hoje (V86: toda recusa antes da 1ª gravação); trocar a lista é uma transação só.
    const validos = (Array.isArray(banners) ? banners : []).filter((b) => typeof b?.imagemRef === 'string' && b.imagemRef.trim()).slice(0, MAX_BANNERS);
    const linhas = validos.map((b, i) => {
      const periodo = lerPeriodoDoBanner(b.apareceDe, b.apareceAte, i + 1);
      return {
        tenantId,
        unidadeId,
        imagemRef: b.imagemRef.trim(),
        titulo: (typeof b.titulo === 'string' && b.titulo.trim()) || null,
        link: lerDestinoDoBanner(b.link, i + 1),
        ativo: b.ativo !== false,
        ordem: i,
        apareceDe: periodo.de,
        apareceAte: periodo.ate,
        ...lerTextoDoBanner(b, i + 1),
        feitoComIa: b.feitoComIa === true,
        imagemAnimadaRef: lerImagemAnimadaDoBanner(b.imagemAnimadaRef, i + 1),
      };
    });
    // O texto que promete pressa na entrega espera o presidente (saúde e segurança, SST-13): a última recusa antes de gravar. O que já está no
    // ar continua: salvar a lista de novo não o segura.
    const doBanner = (b: { titulo?: string | null; textoTitulo?: string | null; textoChamada?: string | null; descricao?: string | null }) => [b.titulo, b.textoTitulo, b.textoChamada, b.descricao];
    const publicados = await segurarPressa(
      this.db,
      { tenantId, unidadeId, onde: 'banner', quemId: atorId, noAr: async () => (await this.listarBanners(tenantId)).filter((b) => b.ativo !== false).flatMap(doBanner) },
      linhas.flatMap((b, i) => (b.ativo ? [{ deId: null, nome: b.titulo || `Banner ${i + 1}`, textos: doBanner(b) }] : [])),
    );
    await this.db.transaction(async (tx: any) => {
      // Um salvar de banners por empresa de cada vez (a trava da transação): o segundo espera, relê e vê a lista nova.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`banners:${tenantId}`}), 0)`);
      const gravados: { id: string }[] = await tx.select({ id: banner.id }).from(banner).where(eq(banner.tenantId, tenantId));
      if (!mesmosBanners(gravados.map((g) => g.id), lidos))
        throw new ConflictException({
          statusCode: 409,
          code: 'BANNERS_MUDARAM',
          message:
            'Outra pessoa salvou os banners depois que esta tela os leu. Recarregue os banners para ver como estão agora e refaça a sua alteração.',
        });
      await tx.delete(banner).where(eq(banner.tenantId, tenantId));
      if (linhas.length) await tx.insert(banner).values(linhas);
    });
    await publicados();
    return this.listarBanners(tenantId);
  }

  /**
   * Os banners que o cardápio público mostra: ativos, com imagem e dentro do período (dia da operação). O destino "vagas"
   * vira o endereço da página de vagas da loja do cardápio (`vagas:<código>`); sem a dela, a única ligada da empresa; sem
   * nenhuma, ou com duas ou mais de outras lojas, o banner fica sem ação.
   */
  private async bannersDoPublico(tenantId: string, unidadeId: string | null) {
    const hoje = hojeISO();
    const lista = (await this.listarBanners(tenantId)).filter((b: any) => b.ativo !== false && b.imagemRef && bannerNoPeriodo(b, hoje));
    let vagas: string | null = null;
    if (lista.some((b: any) => b.link === 'vagas')) {
      try {
        // `vaga_pagina` é só da nuvem (mig 389): a da loja do cardápio; sem ela, a de outra loja SÓ se for a única página
        // ligada da empresa — com duas ou mais, nenhuma (PROMO-R1-49: o banner da loja A, sem página, abria a da B, a
        // primeira pelo código, com a C também ligada). Duas linhas bastam: a da loja vem primeiro (uma por loja, índice
        // único) e a 2ª só diz que há alternativa. Ordem total (V168): o código é único.
        const r: any = await this.db.execute(sql`
          select codigo, coalesce(unidade_id = ${unidadeId}::uuid, false) as da_loja
            from vaga_pagina
           where tenant_id = ${tenantId}::uuid and ligada
           order by coalesce(unidade_id = ${unidadeId}::uuid, false) desc, codigo collate "C"
           limit 2`);
        const ls = (r?.rows ?? r) as any[];
        vagas = ls[0]?.da_loja === true || ls.length === 1 ? (ls[0]?.codigo ?? null) : null;
      } catch (e) {
        this.logger.warn(`banner de vagas sem a página de vagas (${e instanceof Error ? e.name : 'erro'})`);
      }
    }
    return lista.map((b: any) => ({
      imagemRef: b.imagemRef,
      titulo: b.titulo ?? null,
      link: b.link === 'vagas' ? (vagas ? `vagas:${vagas}` : null) : (b.link ?? null),
      // B2 (mig 485): só o que a loja preencheu, para o cardápio não carregar campos vazios.
      ...(b.textoTitulo ? { textoTitulo: b.textoTitulo } : {}),
      ...(b.textoChamada ? { textoChamada: b.textoChamada } : {}),
      ...(b.descricao ? { descricao: b.descricao } : {}),
      ...(b.imagemAnimadaRef ? { imagemAnimadaRef: b.imagemAnimadaRef } : {}),
    }));
  }

  // ===== Cupons — gestor =====
  // Os cupons da loja — sem os PESSOAIS das automáticas (presente de aniversário, "sentimos sua falta"), com a condição
  // "só aniversariantes" (mig 357) junto de cada um.
  async listarCupons(tenantId: string) {
    const lista = await this.db.select().from(cupom).where(and(eq(cupom.tenantId, tenantId), await this.semPessoais()));
    if (!(await this.aniversario.existe('cupom_regra'))) return lista.map((c) => ({ ...c, soAniversariantes: false }));
    const r: any = await this.db.execute(sql`select cupom_id from cupom_regra where tenant_id = ${tenantId}::uuid and so_aniversariantes`);
    const so = new Set(((r?.rows ?? r) as any[]).map((x) => String(x.cupom_id)));
    return lista.map((c) => ({ ...c, soAniversariantes: so.has(c.id) }));
  }

  async criarCupom(tenantId: string, unidadeId: string | null, dto: any, atorId: string | null = null) {
    if (!dto?.codigo?.trim()) throw new BadRequestException('Informe o código.');
    const codigo = dto.codigo.trim().toUpperCase();
    // "Só aniversariantes (semana do aniversário)" (mig 357): a mesma proteção do presente automático.
    const soAniversariantes = dto?.soAniversariantes === true;
    if (soAniversariantes && (dto.somenteNovos || Number(dto.maxPorCliente) || Number(dto.minDiasSemCompra)))
      throw new BadRequestException('"Só aniversariantes" não se combina com outra condição de uso.');
    // Valor, teto, mínimo, limites e datas pela régua da integração (PROMO-R1-05, V109): o −10% passava e aumentava o pedido.
    const c = conferirCupomDoGestor(dto);
    const vals = {
      tipo: c.tipo,
      valor: c.valor,
      tetoDesconto: c.tetoDesconto,
      minimo: c.minimo,
      ativo: dto.ativo != null ? !!dto.ativo : true,
      validade: c.validade, // FIM da validade (data)
      validoDe: c.validoDe, // INÍCIO da validade (mig 232)
      maxUsos: c.maxUsos, // limite GLOBAL de usos (mig 232)
      nome: dto.nome?.trim() || null, // nome amigável (mig 232)
      somenteNovos: !!dto.somenteNovos,
      maxPorCliente: c.maxPorCliente,
      minDiasSemCompra: c.minDiasSemCompra,
    };
    const [ja] = await this.db
      .select({ id: cupom.id, nome: cupom.nome, ativo: cupom.ativo })
      .from(cupom)
      .where(and(eq(cupom.tenantId, tenantId), sql`upper(codigo) = ${codigo}`));
    const temRegras = await this.aniversario.existe('cupom_regra');
    if (ja && temRegras && (await this.aniversario.regraDoCupom(ja.id))?.clienteId)
      throw new BadRequestException('Este código é de um presente pessoal das automáticas: escolha outro.');
    // O nome que promete pressa na entrega espera o presidente (saúde e segurança, SST-13). O cupom desligado ninguém lê.
    const publicado = vals.ativo
      ? await segurarPressa(this.db, { tenantId, unidadeId, onde: 'cupom', quemId: atorId, noAr: async () => (ja?.ativo ? [ja.nome, codigo] : []) }, [
          { deId: ja?.id ?? null, nome: `Cupom ${codigo}`, textos: [vals.nome, codigo] },
        ])
      : null;
    let row: any;
    if (ja) {
      [row] = await this.db.update(cupom).set(vals).where(eq(cupom.id, ja.id)).returning();
    } else {
      [row] = await this.db.insert(cupom).values({ tenantId, unidadeId, codigo, ...vals }).returning();
    }
    if (temRegras && row?.id) {
      if (soAniversariantes)
        await this.db.execute(sql`
          insert into cupom_regra (cupom_id, tenant_id, so_aniversariantes) values (${row.id}::uuid, ${tenantId}::uuid, true)
          on conflict (cupom_id) do update set so_aniversariantes = true`);
      else await this.db.execute(sql`update cupom_regra set so_aniversariantes = false where cupom_id = ${row.id}::uuid and so_aniversariantes`);
    }
    await publicado?.();
    return { ...row, soAniversariantes: temRegras && soAniversariantes };
  }

  async removerCupom(tenantId: string, id: string) {
    await this.db
      .delete(cupom)
      .where(and(eq(cupom.id, id), eq(cupom.tenantId, tenantId)));
    return { ok: true };
  }

  // Histórico do cliente (por telefone): nº de pedidos válidos e data do último.
  // Usado nos condicionais de cupom (cliente novo / dias sem compra).
  private async historicoCliente(tenantId: string, tel: string) {
    if (!tel) return { total: 0, ultimoEm: null as Date | null };
    // O `execute` do node-postgres devolve o RESULTADO (objeto com `rows`), não uma lista: nunca
    // desestruturar (`const [r] = …` lançava "is not iterable" — ERR-127).
    const r: any = await this.db.execute(sql`
      select count(*)::int as total, max(criado_em) as ultimo
      from pedido_externo
      where tenant_id = ${tenantId} and cliente_telefone = ${tel}
        and coalesce(status,'') <> 'cancelado'
    `);
    const row = (r?.rows ?? r)[0] ?? {};
    return { total: Number(row.total ?? 0), ultimoEm: row.ultimo ? new Date(row.ultimo) : null };
  }

  // Checa os condicionais do cupom (cliente novo, dias sem compra, máx por
  // cliente). Devolve { ok } ou { ok:false, motivo }.
  private async checarCondicoesCupom(
    tenantId: string,
    c: any,
    tel: string,
  ): Promise<{ ok: boolean; motivo?: string }> {
    if (!c.somenteNovos && !c.minDiasSemCompra && !c.maxPorCliente) return { ok: true };
    // Sem telefone não dá para avaliar cupom condicional.
    if (!tel) return { ok: false, motivo: 'Informe seu telefone para usar este cupom.' };
    const hist = await this.historicoCliente(tenantId, tel);
    if (c.somenteNovos && hist.total > 0)
      return { ok: false, motivo: 'Cupom exclusivo para o primeiro pedido.' };
    if (c.minDiasSemCompra && hist.ultimoEm) {
      const dias = (Date.now() - hist.ultimoEm.getTime()) / 86400000;
      if (dias < c.minDiasSemCompra)
        return { ok: false, motivo: `Válido só para quem está há ${c.minDiasSemCompra}+ dias sem comprar.` };
    }
    if (c.maxPorCliente) {
      const u: any = await this.db.execute(sql`
        select count(*)::int as n from cupom_uso
        where cupom_id = ${c.id} and telefone = ${tel}
      `);
      const usos = Number(((u?.rows ?? u)[0] ?? {}).n ?? 0);
      if (usos >= c.maxPorCliente)
        return { ok: false, motivo: 'Você já usou este cupom o máximo de vezes.' };
    }
    return { ok: true };
  }

  // Valida o cupom e devolve o desconto (e efeito no frete) para um subtotal.
  // ctx.telefone habilita a checagem dos condicionais. Quem usa (mig 357): `clienteId` = o cliente do token de Sua conta
  // (o cardápio); `telefoneVerificado` = o número da conversa do robô (o WhatsApp prova o número). O cupom PESSOAL e o
  // "só aniversariantes" só valem com um dos dois.
  private async avaliarCupom(
    tenantId: string,
    codigo: string,
    subtotal: number,
    ctx: { telefone?: string; clienteId?: string | null; telefoneVerificado?: boolean } = {},
  ) {
    if (!codigo) return { valido: false, desconto: 0, freteGratis: false };
    const [c] = await this.db
      .select()
      .from(cupom)
      .where(
        and(
          eq(cupom.tenantId, tenantId),
          sql`upper(codigo) = upper(${codigo})`,
          eq(cupom.ativo, true),
        ),
      );
    if (!c) return { valido: false, desconto: 0, freteGratis: false, motivo: 'Cupom inválido.' };
    // O cupom de valor zero ou negativo gravado antes da conferência do cadastro (PROMO-R1-05) não vale: nem aumenta o pedido
    // nem gasta um uso sem desconto.
    if (c.tipo !== 'fretegratis' && !(Number(c.valor) > 0)) return { valido: false, desconto: 0, freteGratis: false, motivo: 'Cupom inválido.' };
    // Janela de validade por DATA (fuso SP; dia final inclusivo — mig 232) e limite GLOBAL de usos: a MESMA regra das listas
    // (`cupomForaDeVigor`, PROMO-R1-06). Aqui é a conferência prévia; o teto vale de verdade na reserva do fechamento
    // (`reservarUsoDoCupom`, PROMO-R1-01).
    let usos = 0;
    if (c.maxUsos) {
      const u: any = await this.db.execute(
        sql`select count(*)::int as n from cupom_uso where cupom_id = ${c.id}`,
      );
      usos = Number(((u?.rows ?? u)[0] ?? {}).n ?? 0);
    }
    const fora = cupomForaDeVigor(c, usos, hojeISO());
    if (fora) return { valido: false, desconto: 0, freteGratis: false, motivo: fora };
    // O `minimo` vai junto (PROMO-R1-41): o cardápio guarda o cupom pedido abaixo do mínimo (o do banner com a sacola vazia) e
    // diz quanto falta — sem ele, a tela só tinha a frase.
    if (c.minimo && subtotal < Number(c.minimo))
      return { valido: false, desconto: 0, freteGratis: false, motivo: `Mínimo de R$ ${Number(c.minimo).toFixed(2)}.`, minimo: Number(c.minimo) };
    const tel = (ctx.telefone ?? '').replace(/\D/g, '');
    const cond = await this.checarCondicoesCupom(tenantId, c, tel);
    if (!cond.ok) return { valido: false, desconto: 0, freteGratis: false, motivo: cond.motivo };
    // Cupom pessoal e "só aniversariantes" (mig 357): a regra única do aniversário (`common/aniversario.ts`).
    const regra = await this.aniversario.cupomValePara(tenantId, c.id, {
      clienteId: ctx.clienteId ?? null,
      telefone: ctx.telefone ?? null,
      telefoneVerificado: ctx.telefoneVerificado === true,
    });
    if (!regra.ok) return { valido: false, desconto: 0, freteGratis: false, motivo: regra.motivo };
    // O desconto em centavos, entre zero e o subtotal (PROMO-R1-05: o −10% gravado aumentava o pedido), e o percentual pelo
    // arredondamento do projeto (PROMO-R1-22: R$ 10,35 com 50% = R$ 5,18).
    const freteGratis = c.tipo === 'fretegratis';
    const desconto = paraReais(descontoDoCupomCent(c, paraCentavos(subtotal)));
    return {
      valido: true,
      desconto,
      freteGratis,
      codigo: c.codigo,
      tipo: c.tipo,
      valor: Number(c.valor),
      cupomId: c.id,
    };
  }

  // Público: cupons que o cliente PODE usar agora (passa nos condicionais e no
  // mínimo). Usado para sugerir no checkout. Sem telefone, oculta os condicionais.
  // `frete` (o tipo e a taxa que a tela já sabe): o cupom de frete que não tiraria taxa nenhuma não é sugerido (PROMO-R1-45).
  async cuponsDisponiveis(
    token: string,
    telefone: string | undefined,
    subtotal: number,
    frete: { tipo: 'entrega' | 'retirada' | null; taxa: number | null } = { tipo: null, taxa: null },
  ) {
    const cfg = await this.resolver(token);
    const tel = (telefone ?? '').replace(/\D/g, '');
    // Sem os cupons com regra VIGENTE (mig 357): o pessoal é de um cliente só e o "só aniversariantes" depende de quem
    // entrou — a sugestão não sabe quem é. A regra que ficou vazia (desmarcado o "só aniversariantes" na edição: a linha
    // fica com os dois lados vazios) não restringe nada — o código digitado vale (`cupomValePara`), e a sugestão também
    // (PROMO-R1-51, o mesmo critério dos dois caminhos — V74).
    const semRegra = (await this.aniversario.existe('cupom_regra'))
      ? sql`not exists (select 1 from cupom_regra r where r.cupom_id = ${cupom.id} and (r.cliente_id is not null or r.so_aniversariantes))`
      : sql`true`;
    const todos = await this.db
      .select()
      .from(cupom)
      .where(and(eq(cupom.tenantId, cfg.tenantId), eq(cupom.ativo, true), semRegra));
    // Só o que o fechamento aceitaria HOJE (PROMO-R1-06, V74): começo, fim e limite total pela MESMA regra da aplicação. O
    // dia é o da operação (ERR-460).
    const lista = await this.cuponsEmVigor(todos);
    const sub = Number(subtotal) || 0;
    const out: any[] = [];
    for (const c of lista) {
      const temCond = c.somenteNovos || c.minDiasSemCompra || c.maxPorCliente;
      if (temCond && !tel) continue; // condicional sem telefone: não sugere
      if (c.tipo === 'fretegratis' && cupomDeFreteSemEfeito(frete.tipo, frete.taxa)) continue; // não tiraria taxa nenhuma
      const cond = await this.checarCondicoesCupom(cfg.tenantId, c, tel);
      if (!cond.ok) continue;
      out.push({
        codigo: c.codigo,
        tipo: c.tipo,
        valor: Number(c.valor),
        tetoDesconto: c.tetoDesconto != null ? Number(c.tetoDesconto) : null,
        minimo: c.minimo != null ? Number(c.minimo) : null,
        atingeMinimo: !c.minimo || sub >= Number(c.minimo),
      });
    }
    return out;
  }

  /**
   * RESERVA o uso do cupom para o pedido, na transação do consumo dos benefícios (PROMO-R1-01, V98/V118). Um fechamento de
   * cada vez por cupom (a trava da linha do cupom — sem mudar nada nela, não dispara o sync) e o teto GLOBAL e o POR CLIENTE
   * conferidos na própria gravação: o segundo de dois fechamentos que chegaram juntos à conferência prévia (`avaliarCupom`)
   * vê o uso do primeiro e não cabe. O uso já reservado para ESTE pedido vale (repetição). Devolve `null` (reservado) ou o
   * motivo. Limite 0/nulo = sem limite; negativo (dado antigo) = nenhum uso — a mesma régua do `cupomForaDeVigor`.
   * O cliente do uso: o da credencial de Sua conta ou o cadastro do telefone (o pedido ainda não está ligado a ele); o
   * telefone vai sempre (o limite por cliente conta por ele).
   */
  private async reservarUsoDoCupom(
    tx: any,
    r: { tenantId: string; cupomId: string; pedidoId: string; telefone?: string; clienteId: string | null },
  ): Promise<'esgotou' | 'por_cliente' | 'indisponivel' | null> {
    const linhas = (x: any): any[] => x?.rows ?? x ?? [];
    const trava = linhas(
      await tx.execute(sql`select id, ativo from cupom where id = ${r.cupomId}::uuid and tenant_id = ${r.tenantId}::uuid for no key update`),
    );
    // Apagado OU desligado no meio do fechamento: a leitura do cupom (antes da transação) o viu ativo, mas a loja o desligou
    // depois — sob a trava, a conferência vale para o instante do uso (a mesma régua da aplicação: só cupom ativo).
    if (!trava.length || trava[0].ativo === false) return 'indisponivel';
    const tel = String(r.telefone ?? '').replace(/\D/g, '');
    const doCadastro = telefoneCadastro(r.telefone);
    const formas = doCadastro.length >= 10 ? formasNoCadastro(doCadastro) : [];
    const cliente = r.clienteId
      ? sql`${r.clienteId}::uuid`
      : formas.length
        ? sql`(select cl.id from cliente cl
                where cl.tenant_id = ${r.tenantId}::uuid and cl.telefone in (${sql.join(formas.map((f) => sql`${f}`), sql`, `)})
                order by (cl.telefone = ${doCadastro}) desc, cl.criado_em limit 1)`
        : sql`null::uuid`;
    // Já reservado para este pedido: vale (a mesma chamada repetida não gasta dois usos).
    const ja = linhas(
      await tx.execute(sql`select 1 from cupom_uso where cupom_id = ${r.cupomId}::uuid and pedido_id = ${r.pedidoId}::uuid limit 1`),
    );
    if (ja.length) return null;
    // Com a trava, esta instrução enxerga o uso que outro fechamento acabou de gravar: o teto é conferido e o uso, gravado juntos.
    const feito = linhas(
      await tx.execute(sql`
        insert into cupom_uso (tenant_id, cupom_id, cliente_id, telefone, pedido_id)
        select c.tenant_id, c.id, ${cliente}, ${tel || null}::text, ${r.pedidoId}::uuid
          from cupom c
         where c.id = ${r.cupomId}::uuid and c.tenant_id = ${r.tenantId}::uuid
           and (coalesce(c.max_usos, 0) = 0
                or (select count(*) from cupom_uso u where u.cupom_id = c.id) < c.max_usos)
           and (coalesce(c.max_por_cliente, 0) = 0
                or (select count(*) from cupom_uso u where u.cupom_id = c.id and u.telefone = ${tel}) < c.max_por_cliente)
        returning id`),
    );
    if (feito.length) return null;
    // Não coube: qual dos dois limites (só para a frase ao cliente — nada foi gravado).
    const [lim] = linhas(
      await tx.execute(sql`
        select coalesce(c.max_usos, 0) <> 0
               and (select count(*) from cupom_uso u where u.cupom_id = c.id) >= c.max_usos as esgotou
          from cupom c where c.id = ${r.cupomId}::uuid`),
    );
    return lim?.esgotou ? 'esgotou' : 'por_cliente';
  }

  /**
   * Os cupons que valem HOJE (PROMO-R1-06): a regra da aplicação (`cupomForaDeVigor` — começo, fim e limite total) sobre uma
   * lista já filtrada por empresa e "ativo". Os usos de todos numa consulta só (agrupada), nunca uma por cupom.
   */
  private async cuponsEmVigor<T extends { id: string; validoDe?: unknown; validade?: unknown; maxUsos?: unknown }>(lista: T[]): Promise<T[]> {
    const comLimite = lista.filter((c) => !!Number(c.maxUsos ?? 0)).map((c) => c.id);
    const usos = new Map<string, number>();
    if (comLimite.length) {
      const r = await this.db
        .select({ id: cupomUso.cupomId, n: sql<number>`count(*)::int` })
        .from(cupomUso)
        .where(inArray(cupomUso.cupomId, comLimite))
        .groupBy(cupomUso.cupomId);
      for (const x of r) usos.set(String(x.id), Number(x.n));
    }
    const hoje = hojeISO();
    return lista.filter((c) => cupomForaDeVigor(c, usos.get(String(c.id)) ?? 0, hoje) === null);
  }

  // ===== Público (por token) =====
  /** A empresa e a loja do cardápio pelo token, sem montar nada (o `consultar_loja` com aplicativo, 05/12/2026). */
  async lojaDoCardapio(token: string): Promise<{ tenantId: string; unidadeId: string | null } | null> {
    const [cfg] = await this.db
      .select({ tenantId: cardapioConfig.tenantId, unidadeId: cardapioConfig.unidadeId, ativo: cardapioConfig.ativo })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.token, token));
    return cfg?.ativo ? { tenantId: cfg.tenantId, unidadeId: cfg.unidadeId ?? null } : null;
  }

  // A loja do cardápio pelo token (o pedido pelo WhatsApp — robo-pedido.service.ts — também usa).
  async resolver(token: string) {
    const [cfg] = await this.db
      .select()
      .from(cardapioConfig)
      .where(eq(cardapioConfig.token, token));
    if (!cfg || !cfg.ativo)
      throw new NotFoundException('Cardápio indisponível.');
    // Com os dias especiais da loja (H1, mig 512): todo caminho público (o cardápio, o agendado, o pedido e o robô) passa
    // por aqui e lê o horário da data com a MESMA regra.
    return this.comDiasEspeciais(cfg);
  }

  // Esgotado automático: para cada produto que controla estoque, resolve os
  // itens de insumo (via ficha, recursiva) e marca esgotado se algum tem saldo
  // <= 0. Combos consideram os insumos dos componentes. Saldo = ledger.
  // Cache curto dos mapas de estoque por loja.
  //
  // A consulta de saldo agrega o HISTORICO INTEIRO de movimentacoes da loja, sem
  // filtro de data — e cresce para sempre. Ela era refeita a cada abertura do
  // cardapio; agora vale por alguns segundos.
  //
  // Guardamos os MAPAS (dados das 3 consultas), nao o conjunto final de esgotados:
  // a resolucao produto->insumo continua exata para qualquer lista recebida, e o
  // cache nao depende de quais produtos o chamador passou.
  //
  // Sobre a defasagem: ela ja existia, e era MAIOR. O cliente ve o cardapio no
  // load e leva minutos montando o pedido; o checkout nao revalida. O cache
  // estende em segundos uma janela que ja era de minutos.
  //
  // Ajustavel por CARDAPIO_ESTOQUE_TTL_MS; 0 desliga (loja que queira exatidao).
  private static readonly ESTOQUE_TTL_PADRAO = 30_000;
  private cacheEstoque = new Map<string, { exp: number; dados: MapasEstoque }>();
  // A "geração" do cache de cada empresa (DP-07 da conferência da R2): a limpeza a avança, e a leitura começada ANTES dela não
  // grava o resultado — senão o saldo velho voltava ao cache logo depois de limpo.
  private geracaoEstoque = new Map<string, number>();

  // `unidadeId`: saldo DA LOJA (mig 253); null = saldo somado da empresa. `opts.db`: a conexão (a transação do recálculo);
  // `opts.semCache`: lê o banco agora e não guarda.
  private async mapasEstoque(
    tenantId: string,
    unidadeId: string | null = null,
    // `soComposicao` (EST-R2-07, reteste da rodada 3): só a composição (fichas e combos) lida AGORA, sem o saldo da empresa inteira
    // e sem passar pelo cache — o fechamento do pedido lê o saldo dos insumos dele à parte (`saldoAgora`).
    opts: { db?: any; semCache?: boolean; soComposicao?: boolean } = {},
  ): Promise<MapasEstoque> {
    const ttl = opts.semCache || opts.soComposicao ? 0 : Number(process.env.CARDAPIO_ESTOQUE_TTL_MS ?? CardapioService.ESTOQUE_TTL_PADRAO);
    const agora = Date.now();
    const chave = `${tenantId}|${unidadeId ?? ''}`;
    const geracao = this.geracaoEstoque.get(tenantId) ?? 0;
    if (ttl > 0) {
      const hit = this.cacheEstoque.get(chave);
      if (hit && hit.exp > agora) return hit.dados;
    }
    const db = opts.db ?? this.db;

    // As tres consultas sao independentes (todas filtram so por tenant): em
    // paralelo viram UMA ida ao banco em vez de tres. Na conexão da TRANSAÇÃO (o recálculo da pausa, DP-07) vão uma por vez:
    // um cliente só não roda consultas juntas (LIC-004).
    const leituras: (() => Promise<any>)[] = [
      // Saldo por item (mesmo sinal do módulo de estoque). Só a composição: nada aqui.
      () => opts.soComposicao ? Promise.resolve({ rows: [] }) : db.execute(sql`
        select item_id as "itemId",
               coalesce(sum(case when tipo = 'saida' then -quantidade else quantidade end), 0) as saldo
        from movimento_estoque
        where tenant_id = ${tenantId}
          ${unidadeId ? sql`and unidade_id = ${unidadeId}` : sql``}
        group by item_id
      `),
      // Mapa de ingredientes por ficha (carregado uma vez para o tenant). Só o que a VENDA
      // consome (`vendas.acumularFicha`): ingrediente removido da ficha (soft-delete da mig
      // 242 — toda edição da ficha deixa as linhas antigas marcadas) e ficha excluída ficam
      // de fora. Sem isso o produto aparecia "Esgotado" por um insumo que já não sai mais.
      () => db.execute(sql`
        select fi.ficha_id as "fichaId", fi.item_id as "itemId",
               fi.sub_ficha_id as "subFichaId"
        from ficha_ingrediente fi
        join ficha_tecnica ft on ft.id = fi.ficha_id
        where ft.tenant_id = ${tenantId}
          and ft.deleted_at is null
          and fi.deleted_at is null
          -- A embalagem do BALCÃO (mig 317) não sai no pedido do cardápio online: a falta dela
          -- não pode marcar o produto como "Esgotado" aqui.
          and fi.somente_balcao = false
          -- Só a linha que a venda BAIXA (EST-R1-77): a mesma regra de vendas.acumularFicha — quantidade × fator de correção ÷
          -- rendimento (0 ou vazio vale 1) maior que zero; a sub-receita com consumo 0 nem é aberta. Antes o insumo sem saldo
          -- acrescentado com consumo 0 pausava o produto que a venda vendia sem tocar nele.
          and fi.quantidade * fi.fator_correcao / coalesce(nullif(ft.rendimento, 0), 1) > 0
      `),
      // Itens de combo -> componentes. Traz TAMBÉM o item de revenda e o
      // `controla_estoque` do componente, para espelhar exatamente o que a venda
      // consome (`acumularProduto`). Componente retirado do combo (soft-delete da
      // mig 242) fica de fora — senão o combo esgotaria por um item que não sai mais.
      () => db.execute(sql`
        select pci.combo_produto_id as "comboId", p.id as "componenteId", p.tipo,
               p.ficha_id as "fichaId", p.item_id as "itemId", p.controla_estoque as "controla"
        from produto_combo_item pci
        join produto p on p.id = pci.componente_produto_id
        where p.tenant_id = ${tenantId} and pci.deleted_at is null
      `),
    ];
    let saldoRows: any, ingRows: any, comboRows: any;
    if (opts.db) {
      saldoRows = await leituras[0]();
      ingRows = await leituras[1]();
      comboRows = await leituras[2]();
    } else [saldoRows, ingRows, comboRows] = await Promise.all(leituras.map((f) => f()));

    const saldo = new Map<string, number>();
    for (const r of saldoRows.rows ?? saldoRows) saldo.set(r.itemId, Number(r.saldo) || 0);

    const ingMap = new Map<string, any[]>();
    for (const r of ingRows.rows ?? ingRows) {
      const arr = ingMap.get(r.fichaId) ?? [];
      arr.push(r);
      ingMap.set(r.fichaId, arr);
    }

    const comboMap = new Map<string, ComponenteDoCombo[]>();
    for (const r of comboRows.rows ?? comboRows) {
      // Componente que não controla estoque não é consumido pela venda — então
      // também não pode esgotar o combo.
      if (r.controla === false) continue;
      const combo = r.tipo === 'combo'; // combo dentro de combo: esgota pelos produtos dele (EST-R1-01)
      if (!combo && !r.fichaId && !r.itemId) continue;
      const arr = comboMap.get(r.comboId) ?? [];
      arr.push({ fichaId: r.fichaId ?? null, itemId: r.itemId ?? null, comboId: combo ? String(r.componenteId) : null });
      comboMap.set(r.comboId, arr);
    }

    const dados: MapasEstoque = { saldo, ingMap, comboMap };
    if (ttl > 0 && (this.geracaoEstoque.get(tenantId) ?? 0) === geracao) {
      // Varredura simples ao crescer: o mapa de saldo de uma loja grande tem
      // milhares de itens, e sem isso lojas inativas ficariam ocupando memoria.
      if (this.cacheEstoque.size > 100) {
        for (const [k, v] of this.cacheEstoque) if (v.exp <= agora) this.cacheEstoque.delete(k);
      }
      this.cacheEstoque.set(chave, { exp: agora + ttl, dados });
    }
    return dados;
  }

  // Zera o cache de uma loja. Existe para quem quiser refletir uma movimentacao na
  // hora (ex.: apos baixa manual) sem esperar o TTL.
  invalidarEstoque(tenantId: string) {
    for (const k of this.cacheEstoque.keys()) if (k.startsWith(`${tenantId}|`)) this.cacheEstoque.delete(k);
    this.geracaoEstoque.set(tenantId, (this.geracaoEstoque.get(tenantId) ?? 0) + 1);
  }

  // `saldoAgora` (EST-R2-07): o saldo dos insumos destes produtos lido AGORA, sem o cache de 30 s — o fechamento do pedido
  // não pode aceitar o produto que acabou de esgotar só porque a pausa ainda não foi gravada (o recálculo espera 1,5 s).
  private async computeEsgotados(
    tenantId: string,
    produtos: any[],
    unidadeId: string | null = null,
    opts: { saldoAgora?: boolean; db?: any; semCache?: boolean } = {},
  ): Promise<Set<string>> {
    // permite_negativo = reativado sem estoque: não bloqueia por saldo (contagem negativa).
    const alvo = produtos.filter((p) => p.controlaEstoque && !p.permiteNegativo);
    if (!alvo.length) return new Set();

    // No fechamento do pedido (`saldoAgora`) a COMPOSIÇÃO também é a de agora (EST-R2-07, reteste da rodada 3): a ficha editada
    // (o insumo com saldo 3 trocado por um com saldo 0) seguia aceita enquanto o mapa de ingredientes estava no cache de 30 s.
    const mapas = await this.mapasEstoque(
      tenantId,
      unidadeId,
      opts.saldoAgora ? { db: opts.db, soComposicao: true } : { db: opts.db, semCache: opts.semCache },
    );
    const { ingMap, comboMap } = mapas;
    let saldo = mapas.saldo;

    const itensDaFicha = (fichaId: string, vis: Set<string>): string[] => {
      if (!fichaId || vis.has(fichaId)) return [];
      vis.add(fichaId);
      const out: string[] = [];
      for (const ing of ingMap.get(fichaId) ?? []) {
        if (ing.subFichaId) out.push(...itensDaFicha(ing.subFichaId, vis));
        else if (ing.itemId) out.push(ing.itemId);
      }
      return out;
    };

    // Espelha os TRÊS ramos de `acumularProduto` (vendas.service). Faltava o
    // terceiro: produto de REVENDA (industrializado, ligado a `produto.item_id` pela
    // mig 148 — a lata de refrigerante). A venda baixava o item, mas o esgotamento
    // não olhava para ele: o saldo ia a zero e o produto seguia vendendo para sempre,
    // empurrando o estoque para negativo. Mesma coisa dentro do combo.
    // Combo dentro de combo (EST-R1-01): o de dentro entra pelos produtos dele, como na venda; ciclo para no combo já aberto.
    const itensDoCombo = (comboId: string, abertos: Set<string>): string[] => {
      if (abertos.has(comboId)) return [];
      const proximos = new Set(abertos).add(comboId);
      return (comboMap.get(comboId) ?? []).flatMap((c) =>
        c.comboId ? itensDoCombo(c.comboId, proximos) : c.fichaId ? itensDaFicha(c.fichaId, new Set()) : c.itemId ? [c.itemId] : [],
      );
    };
    const itensDoProduto = (p: any): string[] => {
      if (p.tipo === 'combo') return itensDoCombo(p.id, new Set());
      if (p.fichaId) return itensDaFicha(p.fichaId, new Set());
      if (p.itemId) return [p.itemId]; // revenda: baixa direta do item vinculado
      return [];
    };

    if (opts.saldoAgora) {
      const itens = [...new Set(alvo.flatMap((p) => itensDoProduto(p)))];
      saldo = await this.saldoAgora(tenantId, unidadeId, itens);
    }

    const esgotados = new Set<string>();
    for (const p of alvo) {
      const itens = itensDoProduto(p);
      if (itens.length && itens.some((it) => (saldo.get(it) ?? 0) <= 0))
        esgotados.add(p.id);
    }
    return esgotados;
  }

  /** O saldo de AGORA de poucos insumos (o mesmo sinal de `mapasEstoque`), item a item pelo índice (empresa, item) — V85. */
  private async saldoAgora(tenantId: string, unidadeId: string | null, itens: string[]): Promise<Map<string, number>> {
    const saldo = new Map<string, number>();
    if (!itens.length) return saldo;
    const r: any = await this.db.execute(sql`
      select x.item_id as "itemId",
             coalesce((select sum(case when m.tipo = 'saida' then -m.quantidade else m.quantidade end)
                         from movimento_estoque m
                        where m.tenant_id = ${tenantId} and m.item_id = x.item_id
                          ${unidadeId ? sql`and m.unidade_id = ${unidadeId}` : sql``}), 0) as saldo
        from unnest(array[${sql.join(itens.map((i) => sql`${i}::uuid`), sql`, `)}]) as x(item_id)`);
    for (const row of r.rows ?? r) saldo.set(String(row.itemId), Number(row.saldo) || 0);
    return saldo;
  }

  /**
   * Os produtos do pedido que estão ESGOTADOS AGORA na loja (EST-R2-07) — pela mesma conta da pausa (`computeEsgotados`),
   * com o saldo lido agora. Só quando a auto-pausa está ligada e SÓ do lado que calcula esta loja (a mesma regra do
   * `sincronizarEsgotados`): o servidor local, a própria loja; a nuvem, a loja sem servidor ativo — na loja com servidor, o
   * ledger da nuvem pode estar atrasado e quem decide é a pausa que ele grava.
   */
  //
  // CARDÁPIO DA REDE (sem loja) numa empresa de VÁRIAS lojas (EST-R3-03 da auditoria do Estoque, rodada 3): o saldo era somado
  // entre as lojas — A com −10 e B com 9 davam −1 e o pedido era recusado, com B abastecida. Agora vale a regra da pausa por loja
  // (decisoes-design: "bloqueia só quando esgotado em TODAS"): cada loja pela conta dela, nenhum saldo negativo compensa o positivo
  // da outra. A soma só vale para a empresa sem nenhuma loja cadastrada. Loja com servidor ligado (ou o próprio servidor de uma
  // loja): não se decide aqui — vale a pausa gravada.
  //
  // REDE HÍBRIDA (EST-R3-03, reteste da rodada 4): a loja A com o servidor ligado já pausada e a loja B (sem servidor) que acabou
  // de vender as últimas 9 — a loja A fazia a conta da rede inteira desistir ("não se decide aqui") e o pedido da rede passava até
  // o recálculo da pausa de B. Agora cada loja responde pelo que vale para ELA: a loja com servidor, pela pausa que ele publicou
  // (o ledger da nuvem pode estar atrasado); a loja sem servidor, pelo saldo de AGORA (a baixa que a pausa ainda não gravou). Só
  // bloqueia quando TODAS recusam.
  //
  // A VITRINE USA ESTA MESMA REGRA (EST-R1-66 da auditoria do Estoque, rodada 1, "para a área dona" — V74): o `menu` marcava
  // "Esgotado" por outra conta — sem olhar se a pausa automática está LIGADA (desligada, o cardápio seguia mostrando "Esgotado" o
  // que o fechamento aceitava, contra o próprio texto do ajuste), pelo ledger da nuvem na loja com servidor ligado (que pode estar
  // atrasado) e, no cardápio da rede, pela SOMA das lojas (A −10 e B 9 = esgotado, com B abastecida). Agora as duas pontas chamam
  // esta função; só o saldo muda: a vitrine (`saldoAgora = false`) lê o do cache de 30 s (limpo a cada recálculo da pausa) e o
  // fechamento, o de agora — no intervalo do recálculo a vitrine pode mostrar à venda o que acabou de esgotar, e o fechamento recusa.
  private async esgotadosAgora(tenantId: string, loja: string | null, prods: any[], saldoAgora = true): Promise<Set<string>> {
    if (!prods.some((p) => p.controlaEstoque && !p.permiteNegativo)) return new Set();
    if (!(await this.autoPausaConfig(tenantId)).ativo) return new Set();
    if (!loja) {
      const lojas = await lojasAtivas(this.db, tenantId);
      if (lojas.length > 1) {
        if (ehServidorLocal()) return new Set();
        let emTodas: Set<string> | null = null;
        for (const l of lojas) {
          const daLoja = (await edgeAtivo(this.db, tenantId, l))
            ? await pausadosNaLoja(this.db, tenantId, l, prods.map((p) => p.id))
            : await this.computeEsgotados(tenantId, prods, l, { saldoAgora });
          emTodas = emTodas ? new Set([...emTodas].filter((id) => daLoja.has(id))) : daLoja;
          if (!emTodas.size) break;
        }
        return emTodas ?? new Set();
      }
    }
    if (ehServidorLocal()) {
      const lojaDoEdge = process.env.EDGE_UNIDADE_ID || null;
      if (loja && lojaDoEdge && lojaDoEdge !== loja) return new Set();
    } else if (loja && (await edgeAtivo(this.db, tenantId, loja))) {
      return new Set();
    }
    return this.computeEsgotados(tenantId, prods, loja, { saldoAgora });
  }

  // Menu público rico: loja (tema/hero/frete/pagamento) + produtos com
  // complementos (grupos min/max) + variações. Preço sempre do banco.
  // A loja está aberta AGORA? Respeita o toggle manual (aberto) e os horários
  // por dia da semana (fuso SP). Sem horários cadastrados = sempre aberta.
  // Conjunto de horários do tipo do pedido: retirada/local usa `horariosRetirada`
  // quando o horário NÃO é único; senão (e p/ delivery) usa `horarios`.
  private horariosDoTipo(cfg: any, tipo?: string): any[] {
    if ((tipo === 'retirada' || tipo === 'local') && cfg.horarioUnico === false) {
      return (cfg.horariosRetirada ?? []) as any[];
    }
    return (cfg.horarios ?? []) as any[];
  }

  /**
   * Os dias especiais da loja que valem para o tipo do pedido (H1, mig 512): lidos junto com a configuração (`comDiasEspeciais`).
   * A configuração que não os trouxe (um caminho que não passou por lá) segue só pelo horário da semana, como antes.
   */
  private especiaisDoTipo(cfg: any, tipo?: string): DiaEspecialDoHorario[] {
    return especiaisDoTipo(cfg?.diasEspeciais, tipo);
  }

  /** A configuração com os dias especiais da loja (de ontem a 60 dias): a mesma regra para o cardápio, o agendado e o pedido. */
  async comDiasEspeciais<T extends { tenantId: string; unidadeId?: string | null }>(cfg: T): Promise<T & { diasEspeciais: DiaEspecialDoHorario[] }> {
    const { de, ate } = faixaDoCardapio();
    // Sem conseguir ler (V11: com o aviso no log), o cardápio segue pelo horário da semana, como antes — como a pausa e os
    // alérgenos no `menu`.
    const diasEspeciais = await lerDiasEspeciais(this.db, cfg.tenantId, cfg.unidadeId ?? null, de, ate).catch((e: any) => {
      this.logger.warn(`dias especiais não lidos (${e?.message ?? e}); segue pelo horário da semana`);
      return [] as DiaEspecialDoHorario[];
    });
    return { ...cfg, diasEspeciais };
  }

  private estaAberta(cfg: any, tipo?: string): boolean {
    if (cfg.aberto === false) return false;
    // O horário de HOJE (H1): o do dia especial, senão o da semana; sem horário cadastrado, o dia inteiro.
    return !!aberturaDeAgora(this.horariosDoTipo(cfg, tipo), this.especiaisDoTipo(cfg, tipo));
  }

  /** A loja está aberta agora? A MESMA regra do cardápio online (o interruptor da loja e os horários). */
  lojaAbertaAgora(cfg: any): boolean {
    return this.estaAberta(cfg);
  }

  /**
   * O pedido que começou antes do fechamento (D3 da noite de 22/12/2026): com a loja fechada há pouco PELO HORÁRIO e algum
   * item que entrou no pedido antes dela fechar (`itensEm`), o instante em que fechou; senão null. Fechada à mão
   * (`aberto = false`) não tem tolerância; a da pausa se confere à parte (`terminaDepoisDaPausa`). A MESMA regra no
   * atendente e no registro do pedido (V74): `terminaDepoisDoFechamento`.
   */
  private fechouParaOCarrinho(cfg: any, tipo: string | undefined, itensEm: readonly (Date | string | null | undefined)[] | null | undefined): Date | null {
    if (!cfg || cfg.aberto === false || !Array.isArray(itensEm) || !itensEm.length) return null;
    const fechou = fechouHaPouco(this.horariosDoTipo(cfg, tipo), this.especiaisDoTipo(cfg, tipo));
    return terminaDepoisDoFechamento(fechou, itensEm) ? fechou : null;
  }

  /**
   * Para o atendente: a loja fechou (pelo horário) ou PAUSOU há pouco e o pedido dele começou antes? Quando foi e até quando dá para
   * terminar. Pausada e fechada pelo horário ao mesmo tempo: as duas têm de tolerar, e vale a que acaba primeiro — como no registro.
   */
  async terminaDepoisDoFechamento(
    token: string,
    tipo: string,
    itensEm: readonly (Date | string | null | undefined)[],
  ): Promise<{ fechouEm: Date; ate: Date; pausa?: true } | null> {
    if (!itensEm.length) return null;
    const cfg = await this.resolver(token);
    const pausa = await pausaVigenteDoCanal(this.db, cfg.tenantId, cfg.unidadeId ?? null, 'cardapio');
    const daPausa = pausa ? terminaDepoisDaPausa(pausa, itensEm) : null;
    if (pausa && !daPausa) return null;
    const aberta = this.estaAberta(cfg, tipo);
    const fechouEm = aberta ? null : this.fechouParaOCarrinho(cfg, tipo, itensEm);
    if (!aberta && !fechouEm) return null;
    const doHorario = fechouEm ? { fechouEm, ate: new Date(fechouEm.getTime() + TOLERANCIA_DO_FECHAMENTO_MIN * 60_000) } : null;
    if (daPausa && (!doHorario || daPausa.ate <= doHorario.ate)) return { fechouEm: daPausa.pausouEm, ate: daPausa.ate, pausa: true };
    return doHorario;
  }

  /**
   * Aberta agora (geral e por tipo), o rótulo do horário e a próxima abertura — com a PAUSA do cardápio digital (mig 392):
   * durante ela nenhum tipo recebe pedido e a volta de quem estaria aberto é o fim da pausa. A pausa só vale aqui quando a
   * loja estaria aberta pelo horário; fora dele (ou fechada à mão) fica o aviso de sempre ("Abre às 18:00").
   */
  private situacaoComPausa(cfg: any, pausa: PausaVigente | null) {
    const aberto = {
      entrega: this.estaAberta(cfg, 'entrega'),
      retirada: this.estaAberta(cfg, 'retirada'),
      local: this.estaAberta(cfg, 'local'),
    };
    const geral = this.estaAberta(cfg);
    // Até que horas cada tipo recebe pedido AGORA (27/11, o atendente: "o horário de delivery tinha encerrado, eu alterei e
    // ele não buscou"): a janela de hoje do conjunto do tipo — o "Aberta até" do cardápio só olha o horário da entrega.
    const fechaAs = (t: 'entrega' | 'retirada'): string | null => {
      if (!aberto[t]) return null;
      const a = aberturaDeAgora(this.horariosDoTipo(cfg, t), this.especiaisDoTipo(cfg, t));
      return a && a !== 'dia_inteiro' ? a.fecha : null;
    };
    if (!pausa || !(geral || aberto.entrega || aberto.retirada || aberto.local)) {
      return {
        abertaAgora: geral,
        abertoPorTipo: aberto,
        horarioLabel: this.horarioLabel(cfg),
        proximaAbertura: { entrega: this.proximaAbertura(cfg, 'entrega'), retirada: this.proximaAbertura(cfg, 'retirada') },
        fechaAs: { entrega: fechaAs('entrega'), retirada: fechaAs('retirada') },
        pausa: null,
      };
    }
    // "21:40" ou "amanhã 00:30" (com espaço, as telas escrevem "a partir de amanhã 00:30" — como "sex 18:00").
    const volta = pausa.volta.amanha ? `amanhã ${pausa.volta.hora}` : pausa.volta.hora;
    return {
      abertaAgora: false,
      abertoPorTipo: { entrega: false, retirada: false, local: false },
      horarioLabel: `Pedidos pausados até ${pausa.volta.amanha ? 'amanhã às ' : ''}${pausa.volta.hora}`,
      proximaAbertura: {
        entrega: aberto.entrega ? volta : this.proximaAbertura(cfg, 'entrega'),
        retirada: aberto.retirada ? volta : this.proximaAbertura(cfg, 'retirada'),
      },
      pausa: {
        ate: pausa.ate,
        volta: pausa.volta,
        motivo: pausa.motivo,
        rotulo: pausa.rotulo,
        frase: pausa.frase,
        // F3 (mig 394): a mensagem pronta da loja montada SEM o nome (no cardápio ninguém se identificou ainda); a tela
        // a mostra no aviso quando a loja escreveu a sua (`mensagemPersonalizada`), senão fica o aviso de sempre.
        mensagem: montarMensagemDaPausa(cfg.pausaMensagem, { nome: null, frase: pausa.frase, volta: pausa.volta }),
        mensagemPersonalizada: !!String(cfg.pausaMensagem ?? '').trim(),
      },
    };
  }

  // A janela de funcionamento que cobre AGORA mora em `common/horario-da-data.ts` (`aberturaDeAgora`, H1): uma janela que
  // vira a meia-noite pertence ao dia em que ABRE, e o dia especial vale no lugar do dia da semana.

  // Distância de ROTA (OSRM self-hosted) loja→cliente em KM, p/ o frete por raio (item 5).
  // Usa a mesma infra OSRM_URL do app do entregador. FALLBACK: sem OSRM_URL / fora / fora
  // de cobertura / timeout → null (o chamador cai no Haversine).
  private async distanciaKmOsrm(slat: number, slng: number, lat: number, lng: number): Promise<number | null> {
    return (await this.rotaOsrm({ lat: slat, lng: slng }, { lat, lng }))?.km ?? null;
  }

  /** A rota de A até B pelo OSRM: os km e os minutos pelo caminho. Sem OSRM (fora, sem cobertura, demora): null. */
  private async rotaOsrm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): Promise<{ km: number; min: number | null } | null> {
    const base = (process.env.OSRM_URL || '').replace(/\/$/, '');
    if (!base) return null;
    if (![a.lat, a.lng, b.lat, b.lng].every((n) => Number.isFinite(n))) return null;
    try {
      const url = `${base}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=false`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const j: any = await res.json();
      const rt = j?.routes?.[0];
      if (j?.code !== 'Ok' || rt?.distance == null) return null;
      return { km: Number(rt.distance) / 1000, min: rt.duration != null ? Number(rt.duration) / 60 : null }; // metros → km; s → min
    } catch {
      return null; // OSRM fora / timeout → Haversine
    }
  }

  /**
   * A DISTÂNCIA entre o endereço do pedido e um endereço novo (o caso "endereço depois que saiu" — PR 3b-2): pelo caminho
   * (OSRM) ou, sem ele, em linha reta. O ponto do pedido: o que o app do entregador guardou para ele (`entregador_chegada`,
   * se o pedido não mudou depois), senão o geocodificador; o novo: a localização que o cliente mandou, senão o
   * geocodificador — os dois com a cidade da loja. Sem um dos pontos: null ("não deu para medir"). Não lança por rede.
   */
  async distanciaEntreEnderecos(
    cfg: any,
    pedidoId: string,
    de: { rua: string | null; numero: string | null; bairro: string | null },
    para: { rua: string | null; numero: string | null; bairro: string | null; lat?: number | null; lng?: number | null },
  ): Promise<Distancia | null> {
    const peloEndereco = (e: { rua: string | null; numero: string | null; bairro: string | null }) => {
      const q = montarEndereco([montarEndereco([e.rua, e.numero]), e.bairro, cfg?.endCidade, cfg?.endEstado, 'Brasil']);
      return e.rua ? geocode(q) : Promise.resolve(null);
    };
    let a: { lat: number; lng: number } | null = null;
    try {
      const r: any = await this.db.execute(sql`
        select c.lat, c.lng from entregador_chegada c
          join pedido_externo pe on pe.id = c.pedido_id
         where c.pedido_id = ${pedidoId} and c.tenant_id = ${cfg.tenantId}
           and not (pe.alterado_em is not null and pe.alterado_em > c.criado_em)`);
      const x = (r.rows ?? r)[0];
      if (x && Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lng))) a = { lat: Number(x.lat), lng: Number(x.lng) };
    } catch {
      /* banco sem a posição do app do entregador: o geocodificador */
    }
    if (!a) a = await peloEndereco(de);
    const b =
      Number.isFinite(Number(para.lat)) && Number.isFinite(Number(para.lng)) && para.lat != null && para.lng != null
        ? { lat: Number(para.lat), lng: Number(para.lng) }
        : await peloEndereco(para);
    if (!a || !b) return null;
    const umaCasa = (n: number) => Math.round(n * 10) / 10;
    const rota = await this.rotaOsrm(a, b);
    if (rota) return { km: umaCasa(rota.km), min: rota.min != null ? Math.max(1, Math.round(rota.min)) : null, pelo: 'caminho' };
    return { km: umaCasa(haversineKm(a.lat, a.lng, b.lat, b.lng)), min: null, pelo: 'linha_reta' };
  }

  private proximaAbertura(cfg: any, tipo: string): string | null {
    if (cfg.aberto === false || this.estaAberta(cfg, tipo)) return null;
    // Pelos dias especiais (H1): pula o dia fechado e o período inteiro ("15/01 18:00" quando passa de 6 dias).
    return proximaAberturaDaData(this.horariosDoTipo(cfg, tipo), this.especiaisDoTipo(cfg, tipo));
  }

  // Rótulo de horário para o cabeçalho: "Aberta até 23:00" ou "Abre às 18:00"
  // (com dia abreviado quando não for hoje). null quando não há horários (nem dia especial).
  private horarioLabel(cfg: any): string | null {
    if (cfg.aberto === false) return 'Fechada';
    const hs = (cfg.horarios ?? []) as any[];
    const esp = this.especiaisDoTipo(cfg, 'entrega');
    if ((!Array.isArray(hs) || hs.length === 0) && !esp.length) return null;
    const agora = aberturaDeAgora(hs, esp);
    if (agora) return agora === 'dia_inteiro' ? 'Aberta' : `Aberta até ${agora.fecha}`;
    // Fechada: a próxima abertura (hoje mais tarde, senão os próximos dias, pulando os dias especiais fechados).
    const p = proximaAberturaDaData(hs, esp);
    if (!p) return 'Fechada';
    return p.includes(' ') ? `Abre ${p}` : `Abre às ${p}`;
  }

  // Faixas de atacado (mig 184) por produto: só as com desconto > 0, ordenadas.
  // Retorna Map<produtoId, {qtdMin, descontoPct}[]> para precificar/exibir em lote.
  private async faixasAtacadoPorProduto(tenantId: string, ids: string[]) {
    const map = new Map<string, { qtdMin: number; descontoPct: number }[]>();
    if (!ids.length) return map;
    const rows = await this.db
      .select({
        produtoId: produtoFaixaPreco.produtoId,
        qtdMin: produtoFaixaPreco.qtdMin,
        descontoPct: produtoFaixaPreco.descontoPct,
      })
      .from(produtoFaixaPreco)
      .where(
        and(
          eq(produtoFaixaPreco.tenantId, tenantId),
          inArray(produtoFaixaPreco.produtoId, ids),
        ),
      )
      .orderBy(produtoFaixaPreco.qtdMin);
    for (const r of rows) {
      const pct = Number(r.descontoPct) || 0;
      if (pct <= 0) continue;
      const arr = map.get(r.produtoId) ?? [];
      arr.push({ qtdMin: Number(r.qtdMin) || 0, descontoPct: pct });
      map.set(r.produtoId, arr);
    }
    return map;
  }

  // Regras de encomenda (mig 186): a antecedência é em HORAS (permite MESMO DIA em
  // horário mais à frente, não só data futura). Fonte única — exposta no menu (o
  // checkout monta a janela data+hora) e usada na validação do servidor. `corte`
  // (opcional) fecha encomendas para HOJE após aquele horário. `ativa:false` = loja
  // não trabalha com encomenda.
  private regrasEncomenda(cfg: any) {
    if (!cfg?.encomendaAtiva) return { ativa: false as const };
    return {
      ativa: true as const,
      antecedenciaHoras: Math.max(0, Number(cfg.encomendaAntecedenciaHoras) || 0),
      horizonteDias: Math.max(1, Number(cfg.encomendaHorizonteDias) || 30),
      corte: cfg.encomendaCorte ? String(cfg.encomendaCorte).slice(0, 5) : null, // FIM da janela
      corteInicio: cfg.encomendaCorteInicio ? String(cfg.encomendaCorteInicio).slice(0, 5) : null, // INÍCIO (mig 231)
      capacidadeDia: cfg.encomendaCapacidadeDia ?? null,
    };
  }

  // ===== Sinal da encomenda (mig 187): regra base (config) + faixas por qtd =====

  // Regras por faixa de quantidade, ordenadas por min_itens.
  regrasSinalDe(tenantId: string, unidadeId?: string | null) {
    return this.db
      .select()
      .from(encomendaRegraSinal)
      .where(
        and(
          eq(encomendaRegraSinal.tenantId, tenantId),
          ...(unidadeId ? [eq(encomendaRegraSinal.unidadeId, unidadeId)] : []),
        ),
      )
      .orderBy(encomendaRegraSinal.minItens);
  }

  // Replace-all das faixas de sinal (por unidade quando informada).
  async setRegrasSinal(
    tenantId: string,
    unidadeId: string | null,
    regras: {
      minItens: number;
      maxItens?: number | null;
      exigeSinal?: boolean;
      sinalPct?: number;
      cancelHoras?: number | null;
    }[],
  ) {
    await this.db
      .delete(encomendaRegraSinal)
      .where(
        and(
          eq(encomendaRegraSinal.tenantId, tenantId),
          ...(unidadeId ? [eq(encomendaRegraSinal.unidadeId, unidadeId)] : [isNull(encomendaRegraSinal.unidadeId)]),
        ),
      );
    const limpos = (regras ?? [])
      .filter((r) => Number(r.minItens) > 0)
      .map((r, i) => ({
        tenantId,
        unidadeId: unidadeId ?? null,
        minItens: Math.floor(Number(r.minItens)),
        maxItens:
          r.maxItens == null || r.maxItens === ('' as any) || Number(r.maxItens) <= 0
            ? null
            : Math.floor(Number(r.maxItens)),
        exigeSinal: r.exigeSinal !== false,
        sinalPct: String(Math.min(Math.max(Number(r.sinalPct) || 0, 0), 100)),
        cancelHoras:
          r.cancelHoras == null || r.cancelHoras === ('' as any) || Number(r.cancelHoras) < 0
            ? null
            : Math.floor(Number(r.cancelHoras)),
        ordem: i,
      }));
    if (limpos.length) await this.db.insert(encomendaRegraSinal).values(limpos);
    return this.regrasSinalDe(tenantId, unidadeId);
  }

  // Resolve o sinal aplicável a uma encomenda com `qtdItens` itens: vale a faixa
  // de MAIOR min_itens que contém a quantidade; senão, a regra base da config.
  private resolverSinal(cfg: any, regras: any[], qtdItens: number) {
    const cand = (regras ?? [])
      .filter((r) => {
        const min = Number(r.minItens) || 0;
        const max = r.maxItens == null ? Infinity : Number(r.maxItens);
        return qtdItens >= min && qtdItens <= max;
      })
      .sort((a, b) => (Number(b.minItens) || 0) - (Number(a.minItens) || 0));
    const r = cand[0];
    if (r) {
      return {
        exigeSinal: r.exigeSinal !== false,
        sinalPct: Number(r.sinalPct) || 0,
        cancelHoras: r.cancelHoras == null ? null : Number(r.cancelHoras),
        origem: 'faixa' as const,
      };
    }
    return {
      exigeSinal: cfg?.encomendaExigeSinal === true,
      sinalPct: Number(cfg?.encomendaSinalPct) || 0,
      cancelHoras: cfg?.encomendaCancelHoras == null ? null : Number(cfg.encomendaCancelHoras),
      origem: 'base' as const,
    };
  }

  // Quantas encomendas (não canceladas) já existem para uma data (fuso SP).
  private async contarEncomendasNaData(
    tenantId: string,
    unidadeId: string | null,
    data: string,
  ): Promise<number> {
    const r: any = await this.db.execute(sql`
      select count(*)::int as n from pedido_externo
      where tenant_id = ${tenantId}
        ${unidadeId ? sql`and unidade_id = ${unidadeId}` : sql``}
        and agendamento is not null
        and (agendamento at time zone 'America/Sao_Paulo')::date = ${data}::date
        and status <> 'cancelado'
        -- O pedido agendado (mig 455) tem limite próprio por janela (G9): não ocupa a capacidade da encomenda.
        and retirada_tipo is distinct from 'agendado'
    `);
    return Number((r?.rows ?? r)?.[0]?.n ?? 0);
  }

  /**
   * Quantos pedidos AGENDADOS (mig 455, G9) há em cada janela do dia (fuso SP), pelo "AAAA-MM-DDTHH:MM". Só os vivos
   * (cancelado não ocupa). Sem filtro de loja: o cardápio é da empresa (a mesma conta da encomenda sem `unidade_id`).
   */
  async ocupacaoDasJanelas(tenantId: string, unidadeId: string | null, dia: string, exceto?: string | null): Promise<Map<string, number>> {
    // O `dia` vem do texto que o cliente mandou (`agendamento.slice(0, 10)`), conferido DEPOIS por `conferirHorario`: dia
    // que não existe não ocupa nada — a recusa (400, "Escolha o dia e o horário") é de quem chama. Antes, o `!` dava um
    // TypeError e o pedido com o horário errado voltava 500 (achado do vigia de código, 19/11/2026).
    const inicio = instanteDeSaoPaulo(`${dia}T00:00`);
    const fim = inicio ? instanteDeSaoPaulo(`${somarDiasAoDia(dia, 1)}T00:00`) : null;
    if (!inicio || !fim) return new Map();
    const r: any = await this.db.execute(sql`
      select to_char(agendamento at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI') as janela, count(*)::int as n
        from pedido_externo
       where tenant_id = ${tenantId}::uuid
         ${unidadeId ? sql`and unidade_id = ${unidadeId}::uuid` : sql``}
         and retirada_tipo = 'agendado' and status <> 'cancelado' and deleted_at is null
         and agendamento >= ${inicio.toISOString()}::timestamptz
         and agendamento < ${fim.toISOString()}::timestamptz
         ${exceto ? sql`and id <> ${exceto}::uuid` : sql``}
       group by 1`);
    return new Map((r?.rows ?? r ?? []).map((x: any) => [String(x.janela), Number(x.n)] as [string, number]));
  }

  /**
   * As janelas do pedido agendado de um dia (D4, G2/G3/G7/G9) — o "Para quando?" do cardápio e o atendente: o dia escolhido
   * (ou o primeiro permitido), os dias que dá para escolher e as janelas de 15 min com a esgotada marcada. Desligado = vazio.
   */
  async janelasDoAgendado(cfg: any, dia: unknown, tipo: unknown, agora = new Date(), jaMarcado = false) {
    const ajustes = ajustesDoAgendado(cfg);
    const dias = ajustes.ativo ? diasPermitidos(agora, ajustes.dias) : [];
    if (!ajustes.ativo) return { ativo: false, dias, dia: null, janelas: [] as Janela[] };
    const pedido = String(dia ?? '').trim();
    const escolhido = dias.includes(pedido) ? pedido : dias[0];
    const tipoDoPedido = tipo === 'retirada' || tipo === 'local' ? String(tipo) : 'entrega';
    const [ocupacao, pausa] = await Promise.all([
      this.ocupacaoDasJanelas(cfg.tenantId, null, escolhido),
      pausaVigenteDoCanal(this.db, cfg.tenantId, cfg.unidadeId ?? null, 'cardapio').catch(() => null),
    ]);
    const janelas = janelasDoDia({
      horarios: this.horariosDoTipo(cfg, tipoDoPedido),
      especiais: this.especiaisDoTipo(cfg, tipoDoPedido),
      dia: escolhido,
      agora,
      antecedenciaMin: ajustes.antecedenciaMin,
      preparoMin: preparoDoTipo(cfg, tipoDoPedido),
      limite: ajustes.limite,
      ocupacao,
      pausaAte: pausa?.ate ? new Date(pausa.ate) : null,
      jaMarcado,
    });
    return { ativo: true, dias, dia: escolhido, janelas, limite: ajustes.limite, preparoMin: preparoDoTipo(cfg, tipoDoPedido) };
  }

  /**
   * A loja tem o Pix ONLINE no cardápio (a chave 'pix' na lista de formas — a mesma lista que o menu manda e o checkout
   * mostra como "Pix · aprovação na hora")? G5: com ele, o pedido agendado só vai por Pix; sem ele, vale o "na entrega".
   */
  /**
   * O TEMPO DE ESPERA AGORA para o atendente (`tempo-de-espera.ts`, 26/11): a faixa da entrega e da retirada quando a cozinha
   * está mais lenta que o normal; null = vale o tempo configurado. Nunca derruba o `consultar_loja`: falhou, vai sem.
   */
  async tempoDeEsperaAgora(token: string): Promise<{ entrega: TempoAgora | null; retirada: TempoAgora | null }> {
    try {
      const cfg: any = await this.resolver(token);
      const atraso = atrasoDaCozinha(await this.amostraDaCozinha(cfg.tenantId, cfg.unidadeId ?? null));
      return { entrega: tempoAgoraDoTipo(cfg.tempoEntregaMin, atraso), retirada: tempoAgoraDoTipo(cfg.tempoRetiradaMin, atraso) };
    } catch (e) {
      this.logger.warn(`tempo de espera de agora não lido (vale o configurado): ${e instanceof Error ? e.message : e}`);
      return { entrega: null, retirada: null };
    }
  }

  /**
   * O "Avisar no início" (F2b do tempo estimado, mig 561): a loja ligou o aviso e a cozinha está na alta demanda agora — o
   * atendente avisa, no começo do pedido, que a estimativa é ajustada pela quantidade de pedidos na cozinha. Nunca derruba o
   * `consultar_loja`: falhou, false (sem aviso).
   */
  async avisoNoInicioAgora(token: string): Promise<boolean> {
    try {
      const cfg: any = await this.resolver(token);
      return await avisoNoInicioDaLoja(this.db, cfg.tenantId, cfg.unidadeId ?? null);
    } catch (e) {
      this.logger.warn(`"avisar no início" não lido (sem aviso): ${e instanceof Error ? e.message : e}`);
      return false;
    }
  }

  /**
   * O aviso "chegando" que a loja manda, para a pergunta ANTES do pedido ("vou ser avisado quando chegar?" — F6 da 10ª rodada,
   * 03/12/2026, `common/aviso-de-chegada.ts`): só com o app do entregador em uso e por onde mandar. Falha: null (não promete).
   */
  async avisoDeChegadaDaLoja(token: string): Promise<{ lojaAvisaQuandoChega: boolean; minutosAntesNoPredio: number | null } | null> {
    try {
      const cfg: any = await this.resolver(token);
      return await avisoDeChegadaDaLoja(this.db, cfg.tenantId, cfg.unidadeId ?? null);
    } catch (e) {
      this.logger.warn(`aviso de chegada da loja não lido (o atendente não promete): ${e instanceof Error ? e.message : e}`);
      return null;
    }
  }

  /** Lembrança da amostra da cozinha por loja: 2 min (muitas conversas ao mesmo tempo não repetem a mesma conta). */
  private static readonly cozinhaLembrada = new Map<string, { ate: number; amostra: AmostraDaCozinha }>();

  /**
   * Quanto a cozinha leva até o pedido ficar PRONTO ou SAIR (o que vier primeiro — `least` ignora o nulo): a mediana da
   * última hora (o "agora") e a dos 7 dias anteriores (o "normal"), numa consulta só; tempos fora de 1 a 120 min não contam
   * (pedido esquecido aberto, encomenda). Cancelado fora. Da loja do cardápio (sem loja: a empresa toda).
   */
  async amostraDaCozinha(tenantId: string, unidadeId: string | null): Promise<AmostraDaCozinha> {
    const chave = `${tenantId}:${unidadeId ?? ''}`;
    const lembrada = CardapioService.cozinhaLembrada.get(chave);
    if (lembrada && lembrada.ate > Date.now()) return lembrada.amostra;
    const r: any = await this.db.execute(sql`
      with feitos as (
        select fim, extract(epoch from (fim - criado_em)) / 60.0 as min
          from (select criado_em, least(pronto_em, despachado_em) as fim
                  from pedido_externo
                 where tenant_id = ${tenantId}::uuid and deleted_at is null and status <> 'cancelado'
                   and criado_em >= now() - interval '7 days'
                   ${unidadeId ? sql`and (unidade_id = ${unidadeId}::uuid or unidade_id is null)` : sql``}) x
         where fim is not null and fim > criado_em
      )
      select count(*) filter (where fim >= now() - interval '60 minutes' and min between 1 and 120)::int as n_agora,
             percentile_cont(0.5) within group (order by min) filter (where fim >= now() - interval '60 minutes' and min between 1 and 120) as mediana_agora,
             count(*) filter (where fim < now() - interval '60 minutes' and min between 1 and 120)::int as n_normal,
             percentile_cont(0.5) within group (order by min) filter (where fim < now() - interval '60 minutes' and min between 1 and 120) as mediana_normal
        from feitos`);
    const l = (r?.rows ?? r ?? [])[0] ?? {};
    const amostra: AmostraDaCozinha = {
      nAgora: Number(l.n_agora ?? 0),
      medianaAgoraMin: l.mediana_agora != null ? Number(l.mediana_agora) : null,
      nNormal: Number(l.n_normal ?? 0),
      medianaNormalMin: l.mediana_normal != null ? Number(l.mediana_normal) : null,
    };
    if (CardapioService.cozinhaLembrada.size > 2000) CardapioService.cozinhaLembrada.clear();
    CardapioService.cozinhaLembrada.set(chave, { ate: Date.now() + 2 * 60_000, amostra });
    return amostra;
  }

  /** Só para teste: esquece a amostra lembrada. */
  static esquecerCozinha(): void {
    CardapioService.cozinhaLembrada.clear();
  }

  /** As formas marcadas "Mostrar no cardápio digital", na ordem do cadastro — a base de `formasDoCardapio` (ERR-1468). */
  private formasMarcadasNoCardapio(tenantId: string): Promise<FormaMarcadaNoCardapio[]> {
    return this.db
      .select({ nome: formaPagamento.nome, tipo: formaPagamento.tipo })
      .from(formaPagamento)
      .where(and(eq(formaPagamento.tenantId, tenantId), eq(formaPagamento.ativo, true), eq(formaPagamento.cardapio, true), ne(formaPagamento.tipo, PIX_TRANSFERIDO)))
      .orderBy(formaPagamento.ordem, formaPagamento.nome);
  }

  private async temPixOnlineNoCardapio(cfg: any): Promise<boolean> {
    const formas = await this.formasMarcadasNoCardapio(cfg.tenantId);
    // A mesma lista do menu (`formasDoCardapio`): a forma cadastrada do tipo Pix conta como o Pix online. Sem gateway não há Pix
    // online: o agendado volta ao "na entrega" em vez de exigir um Pix que não sai.
    if (!cardapioTemPix(formas, cfg.pagamentos)) return false;
    return formasDoCardapio(formas, cfg.pagamentos, await this.cobraOnline(cfg.tenantId)).includes('pix');
  }

  /**
   * O LIMITE DA JANELA DEPOIS DE GRAVAR (G9, V98): numa transação, trava as linhas VIVAS da janela do pedido (FOR UPDATE —
   * quem confere junto espera a vez) e, se elas passam do limite, o PRÓPRIO pedido sai da janela por `desfazer` (o pedido
   * novo é cancelado; a mudança de horário volta ao de antes). Quem vê a janela estourada é quem desfaz: a decisão NÃO
   * depende da ordem de chegada — o `criado_em` é a hora em que a gravação COMEÇOU, não a em que ficou visível, e a ordem
   * por ele deixava os dois pedidos se acharem dentro do limite (CI de 19/11). Devolve true quando desfez.
   */
  private async desfazSePassouDoLimite(tenantId: string, pedidoId: string, limite: number, desfazer: (tx: any) => Promise<unknown>): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const r: any = await tx.execute(sql`
        select p.id from pedido_externo p
         where p.tenant_id = ${tenantId}::uuid and p.retirada_tipo = 'agendado' and p.status <> 'cancelado' and p.deleted_at is null
           and p.agendamento = (select a.agendamento from pedido_externo a where a.id = ${pedidoId}::uuid and a.tenant_id = ${tenantId}::uuid)
         order by p.id
         for update`);
      const ids = ((r?.rows ?? r ?? []) as any[]).map((x) => String(x.id));
      if (!ids.includes(pedidoId) || ids.length <= limite) return false;
      await desfazer(tx);
      return true;
    });
  }

  /**
   * O horário que o cliente disse ao ATENDENTE (D4c): entendido (`leiturasDoHorario`) e conferido pelas MESMAS regras das
   * janelas (ligado, dia, janela oferecida e não esgotada) para o tipo do pedido. O pedido confere tudo de novo ao chegar.
   * "8 horas" sem "da manhã" nem "da noite" vale pelo HORÁRIO DE ATENDIMENTO da loja (regra do dono, 28/11/2026): a loja que
   * só atende à noite agenda às 20:00 (`entendido` diz o que o cliente disse e o que ficou); atendendo nos dois, o atendente
   * pergunta (motivo `duvida`, com as duas opções). Na recusa, `valor` = a leitura escolhida (a que a mensagem cita).
   */
  async horarioParaORobo(token: string, texto: unknown, tipo: unknown) {
    const cfg = await this.resolver(token);
    const ajustes = ajustesDoAgendado(cfg);
    if (!ajustes.ativo || cfg.ramo === 'servicos') return { ok: false as const, motivo: 'desligado', mensagem: 'A loja não aceita pedido agendado.', sugestoes: [] as string[] };
    const lido = leiturasDoHorario(texto);
    if (!lido) return { ok: false as const, motivo: 'formato', mensagem: 'Não entendi o horário: peça o dia e a hora (ex.: hoje 19:30).', sugestoes: [] as string[] };
    if ('tirar' in lido) return { ok: true as const, tirar: true as const };
    // As leituras são do MESMO dia ("8 horas" → 08:00 e 20:00): uma leitura da ocupação serve às duas.
    // A madrugada que vem (`queVem`) é do dia seguinte: a ocupação dele entra junto (a chave já leva o dia).
    const dia = lido.leituras[0].slice(0, 10);
    const [doDia, doSeguinte, pausa] = await Promise.all([
      this.ocupacaoDasJanelas(cfg.tenantId, null, dia),
      lido.queVem ? this.ocupacaoDasJanelas(cfg.tenantId, null, lido.queVem.slice(0, 10)) : null,
      pausaVigenteDoCanal(this.db, cfg.tenantId, cfg.unidadeId ?? null, 'cardapio').catch(() => null),
    ]);
    const ocupacao = doSeguinte ? new Map([...doDia, ...doSeguinte]) : doDia;
    const escolhido = tipo === 'entrega' || tipo === 'retirada' || tipo === 'local';
    const r = await this.horarioDoTipoParaORobo(cfg, ajustes, lido, escolhido ? String(tipo) : 'entrega', ocupacao, pausa);
    // O cliente disse a hora ANTES de dizer se é entrega ou retirada (teste do dono, 29/11/2026: "amanhã às 19h30" numa loja
    // que abre às 19:00 — a entrega, com 40 min de preparo, só começa às 19:45; a retirada, com 20, cabe às 19:30). Sem o
    // tipo escolhido, o horário que não serve para a entrega mas serve para a retirada FICA, com o aviso de que é só para
    // retirar — o "entrega" depois confere de novo (`horarioGuardadoServe`), e o registro confere tudo de novo.
    if (!escolhido && !r.ok && (r.motivo === 'fora' || r.motivo === 'esgotada') && cfg.tipoRetirada) {
      const ret = await this.horarioDoTipoParaORobo(cfg, ajustes, lido, 'retirada', ocupacao, pausa);
      if (ret.ok && !('tirar' in ret)) return { ...ret, soRetirada: true as const, entregaMaisPerto: r.sugestoes };
    }
    return r;
  }

  /** A escolha e a conferência do horário dito, para UM tipo de pedido (o tempo de preparo e o horário são dele). */
  private async horarioDoTipoParaORobo(
    cfg: any,
    ajustes: ReturnType<typeof ajustesDoAgendado>,
    lido: { leituras: string[]; preferePrimeira: boolean; queVem?: string },
    tipoAg: string,
    ocupacao: Map<string, number>,
    pausa: { ate?: unknown } | null,
  ) {
    const preparoMin = preparoDoTipo(cfg, tipoAg);
    const horarios = this.horariosDoTipo(cfg, tipoAg);
    const especiais = this.especiaisDoTipo(cfg, tipoAg);
    const agora = new Date();
    const conferir = (valor: string) =>
      conferirHorario({ ajustes, valor, horarios, especiais, agora, preparoMin, ocupacao, pausaAte: pausa?.ate ? new Date(pausa.ate as string) : null });
    const esc = escolherPeloAtendimento({
      leituras: lido.leituras,
      preferePrimeira: lido.preferePrimeira,
      queVem: lido.queVem,
      serve: (v) => conferir(v).ok,
      atende: (v) => lojaAtendeNoHorario(horarios, v, especiais),
      agora,
    });
    if ('duvida' in esc) {
      // A DÚVIDA só com horários que TÊM VAGA (a 8ª rodada da avaliação, 03/12/2026 — B11, ERR-1249): a pergunta oferecia
      // "10:00 da manhã" sem conferir a vaga e, escolhida, vinha "esse horário não está livre". Cada leitura vira a opção
      // dela (com vaga) ou a janela livre mais perto dela. E a frase não diz mais "a loja atende às 10:00 e às 22:00" — o
      // atendente repetia assim, como se fossem os dois únicos horários da loja.
      const [manha, noite] = esc.duvida;
      const h = (v: string) => v.slice(11, 16);
      const notas: string[] = [];
      const valores: string[] = [];
      for (const v of esc.duvida) {
        const c = conferir(v);
        const valor = c.ok ? v : (c.sugestoes[0]?.valor ?? null);
        if (!c.ok) notas.push(valor ? `às ${h(v)} não há vaga — o mais perto é ${h(valor)}` : `às ${h(v)} não há vaga nesse dia`);
        if (valor && !valores.includes(valor)) valores.push(valor);
      }
      if (!valores.length) {
        const c = conferir(manha);
        return { ok: false as const, motivo: c.ok ? 'fora' : c.motivo, mensagem: `Nem às ${h(manha)} nem às ${h(noite)} há vaga nesse dia.`, sugestoes: [] as string[], valor: manha };
      }
      const sugestoes = valores.map((v) => rotuloDaJanela(v, agora));
      return {
        ok: false as const,
        motivo: 'duvida',
        mensagem:
          `O cliente disse ${h(manha)} sem dizer se é de manhã ou de noite, e a loja atende nos dois horários: pergunte qual ele quer, ` +
          `com as opções ${sugestoes.map((s) => `"${s}"`).join(' e ')}.` +
          (notas.length ? ` (${notas.join('; ')}.)` : '') +
          ` Não diga que a loja "atende às ${h(manha)} e às ${h(noite)}".`,
        sugestoes,
      };
    }
    const conf = conferir(esc.valor);
    if (!conf.ok)
      return { ok: false as const, motivo: conf.motivo, mensagem: conf.mensagem, sugestoes: conf.sugestoes.map((j) => rotuloDaJanela(j.valor, agora)), valor: esc.valor };
    return {
      ok: true as const,
      valor: conf.janela.valor,
      quando: quandoDoAgendado(conf.instante),
      comeca: emSaoPaulo(inicioDoPreparo(conf.instante, preparoMin)).hora,
      pixObrigatorio: await this.temPixOnlineNoCardapio(cfg),
      // A outra leitura (o cliente disse "8 horas", a loja atende às 20:00): o atendente diz o horário entendido.
      ...(esc.deOutroJeito ? { entendido: { disse: lido.leituras[0].slice(11, 16), ficou: conf.janela.hora } } : {}),
    };
  }

  /**
   * O horário JÁ GUARDADO no pedido em montagem ("AAAA-MM-DDTHH:MM" de São Paulo) serve para o tipo que o cliente acabou de
   * escolher? (teste do dono, 29/11/2026): o horário marcado antes do "entrega ou retirada" foi conferido sem o tipo; a
   * escolha confere de novo pelas MESMAS regras das janelas, e a recusa traz os horários livres mais perto daquele tipo.
   */
  async horarioGuardadoServe(token: string, valor: string, tipo: string): Promise<{ ok: true } | { ok: false; mensagem: string; sugestoes: string[] }> {
    const cfg = await this.resolver(token);
    const ajustes = ajustesDoAgendado(cfg);
    const [ocupacao, pausa] = await Promise.all([
      this.ocupacaoDasJanelas(cfg.tenantId, null, String(valor).slice(0, 10)),
      pausaVigenteDoCanal(this.db, cfg.tenantId, cfg.unidadeId ?? null, 'cardapio').catch(() => null),
    ]);
    const agora = new Date();
    const conf = conferirHorario({
      ajustes,
      valor,
      horarios: this.horariosDoTipo(cfg, tipo),
      especiais: this.especiaisDoTipo(cfg, tipo),
      agora,
      preparoMin: preparoDoTipo(cfg, tipo),
      ocupacao,
      pausaAte: pausa?.ate ? new Date(pausa.ate as string) : null,
    });
    if (conf.ok) return { ok: true };
    return { ok: false, mensagem: conf.mensagem, sugestoes: conf.sugestoes.map((j) => rotuloDaJanela(j.valor, agora)) };
  }

  /** As janelas livres de hoje e dos próximos dias para o atendente oferecer (as horas, sem as esgotadas). */
  async janelasLivresParaORobo(token: string, tipo: unknown = 'entrega', porDia = 16) {
    const cfg = await this.resolver(token);
    const ajustes = ajustesDoAgendado(cfg);
    if (!ajustes.ativo || cfg.ramo === 'servicos') return null;
    const dias = diasPermitidos(new Date(), ajustes.dias);
    const porDiaR = await Promise.all(
      dias.map(async (d) => {
        const r = await this.janelasDoAgendado(cfg, d, tipo);
        return { dia: d, horas: r.janelas.filter((j) => !j.esgotada).map((j) => j.hora).slice(0, porDia) };
      }),
    );
    return { dias: porDiaR, pixObrigatorio: await this.temPixOnlineNoCardapio(cfg) };
  }

  /** As janelas pela porta pública do cardápio (token). */
  async janelasDoAgendadoPublico(token: string, dia: unknown, tipo: unknown) {
    const cfg = await this.resolver(token);
    return this.janelasDoAgendado(cfg, dia, tipo);
  }

  // Registra um evento ANÔNIMO do funil do cardápio (F4). Sessão gerada no cliente,
  // sem PII. Best-effort: nunca quebra a experiência do cardápio. Escopo por tenant.
  async registrarEvento(token: string, sessao?: string, tipo?: string, meta?: any) {
    if (!token || !sessao || !(TIPOS_EVENTO_FUNIL as readonly string[]).includes(String(tipo))) return { ok: false };
    try {
      const [cfg] = await this.db
        .select({ tenantId: cardapioConfig.tenantId })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.token, token));
      if (!cfg) return { ok: false };
      await this.db.execute(sql`
        insert into cardapio_evento (tenant_id, token, sessao, tipo, meta)
        values (${cfg.tenantId}, ${token}, ${String(sessao).slice(0, 64)}, ${String(tipo)},
                ${metaDoFunil(meta)}::jsonb)`);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  /**
   * O evento sazonal que está no ar (ou o da prévia `?evento=`), já decidido pelo dia de Brasília:
   * todo cliente vê o mesmo, sem depender do relógio do aparelho. `null` = cardápio normal. Só
   * existe evento que o presidente ligou (`eventos-cardapio.ts`). Uma falha aqui nunca derruba o
   * cardápio — vira "sem evento", com o motivo no log.
   */
  private async eventoDoCardapio(cfg: any, previa?: string) {
    try {
      const config = lerEventos((cfg.temaConfig as any)?.eventos);
      const agora = new Date();
      const ev = ehEventoCardapio(previa) ? eventoEmPrevia(config, previa, agora) : eventoNoAr(config, agora);
      if (!ev) return null;
      const { cupomJogoId, ...resto } = ev;
      let cupomJogo: string | null = null;
      if (cupomJogoId) {
        // O mini-jogo só entrega o CÓDIGO de um cupom ativo da própria loja; o desconto continua
        // sendo conferido no servidor quando o cliente usa o cupom.
        const [c] = await this.db
          .select({ codigo: cupom.codigo })
          .from(cupom)
          .where(and(eq(cupom.id, cupomJogoId), eq(cupom.tenantId, cfg.tenantId), eq(cupom.ativo, true)));
        cupomJogo = c?.codigo ?? null;
      }
      return { ...resto, cupomJogo };
    } catch (e: any) {
      this.logger.warn(`evento sazonal do cardápio ignorado (tenant ${cfg?.tenantId}): ${e?.message ?? e}`);
      return null;
    }
  }

  /** A loja tirou este cardápio dos assistentes de IA (mig 655)? Sem conseguir ler, a página segue como sempre: nunca cai por causa disso. */
  foraDosAssistentes(token: string): Promise<boolean> {
    return foraDosAssistentes(this.db, token).catch((e) => {
      this.logger.warn(`menu: a chave dos assistentes não foi lida (${e?.code ?? e?.cause?.code ?? 'sem código'}); a página segue como sempre`);
      return false;
    });
  }

  async menu(token: string, previaEvento?: string, mesa?: string) {
    // A4 do atendente no Regem: dentro de uma resposta do atendente (`comMemoDaResposta`), o cardápio é montado UMA vez e as
    // outras consultas da mesma resposta recebem uma cópia. Fora dela (cardápio público, telas, n8n), monta como sempre. O
    // atendente nunca abre pela mesa: a cópia é sempre a do cardápio digital (mig 609).
    if (!previaEvento && !mesaInformada(mesa) && memoAtivo()) return lembrado(`menu:${token}`, () => this.montarMenu(token));
    return this.montarMenu(token, previaEvento, mesa);
  }

  /** A montagem do cardápio (o que o `menu` sempre fez). `mesa` = o QR da mesa (no modo mesa, o preço é o do balcão — P-1). */
  private async montarMenu(token: string, previaEvento?: string, mesa?: string) {
    const cfg = await this.resolver(token);
    // O preço desta abertura (mig 609): o QR da mesa lança na comanda e cobra o do balcão; o resto é o cardápio digital.
    const canalDoPreco = canalDoCardapio(cfg.modo, mesa);
    // A pausa do cardápio digital (mig 392), em paralelo com o resto. Sem conseguir ler, o cardápio segue como estaria
    // (o pedido confere de novo em `receberPedido`, e lá a falha recusa).
    const pausaDoCardapio = pausaVigenteDoCanal(this.db, cfg.tenantId, cfg.unidadeId ?? null, 'cardapio').catch((e) => {
      this.logger.warn(`menu: a pausa do cardápio não foi lida (${e?.message ?? e}); segue sem pausa`);
      return null;
    });
    // Os alérgenos e os avisos do prato (mig 454 e 628): na empresa que marcou algum, todo produto diz o que contém ou "não
    // informado" (SA-8); a que nunca marcou não paga a leitura e não recebe nada novo. Sem conseguir ler, o cardápio segue sem
    // o bloco — nunca cai por causa disso.
    let avisosLidos = true;
    const alergenosDoMenu = lerAlergenosDoCardapio(this.db, cfg.tenantId).catch((e) => {
      avisosLidos = false;
      this.logger.warn(`menu: os alérgenos não foram lidos (${e?.message ?? e}); segue sem eles`);
      return new Map() as Awaited<ReturnType<typeof lerAlergenosDoCardapio>>;
    });
    // "Também aparece em" (mig 610): as outras categorias de cada produto, em paralelo. Sem conseguir ler, cada produto
    // aparece só na principal — como era antes (o fechamento do pedido lê de novo, e lá a falha recusa).
    const extrasDoMenu = categoriasExtrasDosProdutos(this.db, cfg.tenantId).catch((e) => {
      this.logger.warn(`menu: o "Também aparece em" não foi lido (${e?.message ?? e}); cada produto só na principal`);
      return new Map<string, string[]>();
    });
    // ===== Consultas agrupadas por NIVEL DE DEPENDENCIA =====
    // Este e o cardapio que o cliente abre para pedir, e fazia ~14 idas e voltas ao
    // Postgres, uma de cada vez. Nenhuma delas e lenta: o custo e a viagem, que se
    // paga uma vez por consulta. Agrupadas, as MESMAS consultas cabem em 3 idas.
    //
    // Promise.all, e nao disparar solto e aguardar depois: no Node 22 uma promessa
    // rejeitada que ninguem aguardou derruba o processo.
    //
    // NIVEL 1 — so precisam do tenant.
    const [catsRaw, prods, sinalRegras, formasCardapio] = await Promise.all([
      this.db
        .select()
        .from(categoriaProduto)
        .where(and(eq(categoriaProduto.tenantId, cfg.tenantId), isNull(categoriaProduto.deletedAt)))
        .orderBy(categoriaProduto.ordem),
      this.db.execute(sql`
      select id, nome, descricao, preco_venda as "precoVenda", preco_cardapio as "precoCardapio",
             preco_promocional as "precoPromocional", categoria_id as "categoriaId",
             imagem_ref as "imagemRef", selos, duracao_min as "duracaoMin",
             tipo, ficha_id as "fichaId", controla_estoque as "controlaEstoque",
             -- o item da REVENDA (mig 148), como no fechamento: sem ele a lata nunca esgotava na vitrine pelo saldo (EST-R1-66, V74)
             item_id as "itemId",
             disponivel_cardapio as "disponivelCardapio", pausado_estoque as "pausadoEstoque",
             permite_negativo as "permiteNegativo", destaque,
             atacado_ativo as "atacadoAtivo",
             ncm, bebida_alcoolica as "bebidaAlcoolica"
      from produto
      where tenant_id = ${cfg.tenantId} and deleted_at is null
        and ativo = true
      order by nome
    `) as Promise<any>,
      // Regras de sinal da encomenda (mig 187) — o checkout mostra o aviso pela qtd.
      cfg.encomendaAtiva
        ? this.regrasSinalDe(cfg.tenantId, cfg.unidadeId)
        : Promise.resolve([] as any[]),
      // Formas de pagamento do cardápio = as `forma_pagamento` marcadas p/ cardápio (com o tipo: a do tipo Pix é o Pix online).
      this.formasMarcadasNoCardapio(cfg.tenantId),
    ]);

    // Só as categorias disponíveis agora (janelas dias/horários); vazio = sempre.
    const cats = catsRaw.filter((c: any) => c.ativo !== false && categoriaDisponivelAgora(c.disponibilidade));
    // O produto de categoria FECHADA (desligada ou fora da janela) sai junto com ela (CAR-A-04): antes a categoria sumia e os
    // produtos dela caíam em "Outros" na vitrine — e o pedido aceitava. Produto sem categoria (ou de categoria excluída) segue.
    const fechadas = new Set(catsRaw.filter((c: any) => c.ativo === false || !categoriaDisponivelAgora(c.disponibilidade)).map((c: any) => c.id));
    // "Também aparece em" (mig 610, VC-4): o produto fica no menu enquanto ALGUMA categoria dele está aberta — a principal ou
    // uma extra —, e aparece em cada uma das abertas (`categoriaId` + `categoriasExtras`). A regra é a do fechamento do pedido.
    const extrasPorProduto = await extrasDoMenu;
    const ondeAparece = new Map<string, { categoriaId: string | null; categoriasExtras: string[] }>();
    const daEmpresa = ((prods as any).rows ?? prods) as any[];
    // A bebida alcoólica (mig 666): no cardápio digital, o aviso de maior de 18 anos; e, na loja que escolheu, a partir de 18/03/2027 ela sai ou
    // fica só para retirar (`bebida-do-cardapio.ts`). O QR da mesa é o balcão: a pessoa está na loja, e nada muda.
    const nomeDoGrupo = new Map(catsRaw.map((c: any) => [c.id, String(c.nome ?? '')]));
    const bebidasDaqui =
      canalDoPreco === 'cardapio'
        ? alergenosDoMenu.then((avisos) =>
            bebidasDoMenu(this.db, cfg, {
              avisos: avisosLidos ? avisos : null,
              produtos: daEmpresa.map((p) => ({ id: p.id, nome: p.nome, grupo: nomeDoGrupo.get(p.categoriaId) ?? null, ncm: p.ncm ?? null, bebidaAlcoolica: p.bebidaAlcoolica ?? null })),
            }),
          )
        : Promise.resolve(null);
    // Só espera por ela aqui quando a regra já pode valer: antes disso nenhum produto sai, e as consultas seguintes correm junto.
    const tiradas = aRegraPodeValer() ? await bebidasDaqui : null;
    const foraDoDigital = (id: string) => tiradas?.como === 'fora' && tiradas.produtos.has(id);
    const lista = daEmpresa.filter((p: any) => {
      if (foraDoDigital(p.id)) return false;
      const onde = ondeApareceAgora(p.categoriaId, extrasPorProduto.get(String(p.id)), (c) => fechadas.has(c));
      if (onde) ondeAparece.set(String(p.id), onde);
      return !!onde;
    });
    const ids = lista.map((p) => p.id);

    // Esta loja mede anúncios (ferramenta conectada, mig 299)? Decide se a tela guarda de onde o
    // cliente veio e mostra o aviso no checkout. Nunca rejeita.
    const medicao = medicaoDeAnuncios(this.db, cfg.tenantId, cfg.unidadeId ?? null);
    // Esta loja manda promoção (RegemCast ligado ou WhatsApp conectado)? Decide se o checkout
    // mostra a caixinha de promoções — com as frases daqui, que são as que ficam gravadas. Nunca rejeita.
    const promocoes = promocoesDaLoja(this.db, cfg.tenantId, cfg.nomePublico);
    // Os cliques do cardápio (F4 do perfil do cliente): só com o módulo ligado a tela os manda. Falhou, não manda.
    const interesse = perfilLigado(this.db, cfg.tenantId).catch(() => false);
    // Por onde a pessoa pede os próprios dados (mig 624, Configurações › Dados e câmeras). Falhou: a página só não mostra a linha.
    const pedirDados = comoPedirOsDados(this.db, cfg.tenantId).catch((e) => {
      this.logger.warn(`menu: por onde pedir os dados não foi lido (${e?.message ?? e}); segue sem a linha`);
      return null;
    });

    // Esta loja emite cupom fiscal? É isso que decide se o checkout pode oferecer a nota com
    // CPF — oferecer sem emitir seria prometer ao cliente um documento que nunca chega.
    // A mesma leitura dá quem vende (a razão social e o CNPJ da ficha "Informações da loja" — `identidade-da-loja.ts`).
    // Falhou: sem nota e a identidade só pelo documento do cardápio (leitura informativa, não decide nenhuma gravação).
    const linhasFiscais = this.db
      .select({ ativo: fiscalConfig.ativo, unidadeId: fiscalConfig.unidadeId, cnpj: fiscalConfig.cnpj, razaoSocial: fiscalConfig.razaoSocial })
      .from(fiscalConfig)
      .where(
        and(
          eq(fiscalConfig.tenantId, cfg.tenantId),
          cfg.unidadeId ? or(eq(fiscalConfig.unidadeId, cfg.unidadeId), isNull(fiscalConfig.unidadeId)) : isNull(fiscalConfig.unidadeId),
        ),
      )
      .catch(() => [] as LinhaFiscal[]);
    const emiteNota = linhasFiscais.then((r) => r.some((x) => x.ativo === true));
    const identidade = linhasFiscais.then((r) => identidadeDaLoja(r, cfg.unidadeId ?? null, cfg.documento));

    // Loja do cardápio (a pausa por estoque é por loja — mig 260) e o que está pausado nela.
    const lojaCardapio = lojaDoCanal(this.db, cfg.tenantId, cfg.unidadeId);
    const pausadosAqui = lojaCardapio.then((loja) =>
      loja ? pausasDaLoja(this.db, cfg.tenantId, loja) : null,
    );

    // NIVEL 2 — precisam dos produtos (ids/lista).
    // `opcoes` nao depende dos grupos (filtra so por tenant); o guard por
    // grupos.length e aplicado DEPOIS, para o resultado ficar identico ao de antes.
    const [faixasAtacado, esgotados, grupos, opcoesRaw, variacoes] = await Promise.all([
      // Faixas de atacado (mig 184) para exibir "a partir de N un, -X%" no cardápio.
      this.faixasAtacadoPorProduto(cfg.tenantId, ids),
      // Esgotado automático pelo ledger DA LOJA do cardápio: produto que controla estoque e
      // cujo insumo (item) tem saldo <= 0 naquela loja fica esgotado no cardápio dela — pela MESMA regra do fechamento
      // (EST-R1-66, V74: só com a pausa automática ligada, a loja com servidor pela pausa dele, a rede só esgotada em todas),
      // com o saldo do cache.
      lojaCardapio.then((loja) => this.esgotadosAgora(cfg.tenantId, loja, lista, false)),
      // Complementos (grupos + opções) e variações em lote.
      ids.length
        ? this.db
            .select()
            .from(complementoGrupo)
            .where(
              and(
                eq(complementoGrupo.tenantId, cfg.tenantId),
                inArray(complementoGrupo.produtoId, ids),
                isNull(complementoGrupo.deletedAt),
              ),
            )
            .orderBy(complementoGrupo.ordem)
        : Promise.resolve([] as any[]),
      ids.length
        ? this.db
            .select()
            .from(complementoOpcao)
            .where(and(eq(complementoOpcao.tenantId, cfg.tenantId), isNull(complementoOpcao.deletedAt)))
            .orderBy(complementoOpcao.ordem)
        : Promise.resolve([] as any[]),
      ids.length
        ? // Variação removida (soft-delete da mig 242) sai do cardápio. Os lookups POR ID
          // (preço da variação já escolhida) continuam sem filtro de propósito: um pedido
          // em aberto não pode quebrar porque a variação foi apagada depois.
          this.db
            .select()
            .from(produtoVariacao)
            .where(and(inArray(produtoVariacao.produtoId, ids), isNull(produtoVariacao.deletedAt)))
        : Promise.resolve([] as any[]),
    ]);
    const pausasAqui = await pausadosAqui;
    const pausados = pausasAqui?.pausados ?? null;
    // Tirado de venda (`common/fora-de-venda.ts`): no cardápio da rede, sem loja, vale o travado em ALGUMA delas. A opção que É o produto
    // travado (o sanduíche escolhido dentro do combo) some junto. Sem trava na loja, nenhuma leitura a mais.
    const foraDeVenda = pausasAqui ? pausasAqui.foraDeVenda : await produtosForaDeVenda(this.db, cfg.tenantId, null);
    const opcoesTravadas = await opcoesDosForaDeVenda(this.db, cfg.tenantId, foraDeVenda);
    const opcoes = grupos.length ? opcoesRaw : ([] as any[]);
    // Regra de cada grupo (uma / várias sem / várias COM repetição) — vem do
    // complemento reutilizável de origem (o grupo materializado não a guarda).
    const origemIds = [...new Set((grupos as any[]).map((g) => g.origemComplementoId).filter(Boolean))] as string[];
    const opcaoOrigemIdsPre = [
      ...new Set((opcoes as any[]).map((o) => o.origemOpcaoId).filter(Boolean)),
    ] as string[];
    // NIVEL 3 — dependem de grupos/opcoes.
    const [compRegras, imgs] = await Promise.all([
      origemIds.length
        ? this.db
            .select({ id: complemento.id, regra: complemento.regra })
            .from(complemento)
            .where(and(eq(complemento.tenantId, cfg.tenantId), inArray(complemento.id, origemIds)))
        : Promise.resolve([] as any[]),
      // Imagem da opção — vem da opção reutilizável de origem (o complemento_opcao
      // materializado não guarda imagem). E se ela está fora de venda (esgotada, desativada, apagada).
      opcaoOrigemIdsPre.length
        ? this.db
            .select({
              id: opcao.id,
              imagemRef: opcao.imagemRef,
              ativo: opcao.ativo,
              esgotado: opcao.esgotado,
              deletedAt: opcao.deletedAt,
              canaisPausados: opcao.canaisPausados,
            })
            .from(opcao)
            .where(and(eq(opcao.tenantId, cfg.tenantId), inArray(opcao.id, opcaoOrigemIdsPre)))
        : Promise.resolve([] as any[]),
    ]);
    const regraPorOrigem = new Map(compRegras.map((c) => [c.id, c.regra]));
    const regraDoGrupo = (g: any) =>
      (g.origemComplementoId && regraPorOrigem.get(g.origemComplementoId)) || (g.max === 1 ? 'uma' : 'varias_sem_repeticao');
    const imgPorOrigem = new Map(imgs.map((o) => [o.id, o.imagemRef]));
    // Adicional esgotado/desativado na opção de origem não aparece (o pedido também recusa — opcao-fora-de-venda.ts).
    const origemForaDeVenda = new Set(imgs.filter((o: any) => opcaoForaDeVenda(o)).map((o: any) => o.id));
    const opcaoEmVenda = (o: any) => !(o.origemOpcaoId && origemForaDeVenda.has(o.origemOpcaoId)) && !opcoesTravadas.has(o.id) && !(tiradas?.como === 'fora' && tiradas.opcoes.has(o.id));
    // As etapas de cada produto, as opções de cada etapa e as variações de cada produto, agrupadas UMA vez (DES-R1-09,
    // auditoria de desempenho, rodada 1): cada produto filtrava as listas INTEIRAS da empresa — 200 produtos com 400 etapas,
    // 2.000 opções e 400 variações davam ~1,4 milhão de comparações por abertura do cardápio. O agrupamento mantém a ordem
    // das listas (etapas e opções pela `ordem`), e as regras de cada uma (variação inativa, opção fora de venda, esgotado pela
    // etapa obrigatória) continuam abaixo, iguais.
    const agrupar = <T>(linhas: T[], chave: (x: T) => string) => {
      const m = new Map<string, T[]>();
      for (const x of linhas) {
        const k = chave(x);
        const doGrupo = m.get(k);
        if (doGrupo) doGrupo.push(x);
        else m.set(k, [x]);
      }
      return m;
    };
    const gruposDoProduto = agrupar(grupos as any[], (g) => g.produtoId);
    const opcoesDoGrupo = agrupar(opcoes as any[], (o) => o.grupoId);
    const variacoesDoProduto = agrupar(variacoes as any[], (v) => v.produtoId);
    // As formas marcadas para o cardápio (sem nenhuma marcada, o `pagamentos` legado), pela regra única `formasDoCardapio`: a
    // forma cadastrada do tipo Pix é o Pix ONLINE na loja que consegue cobrar (ERR-1468 — ia com o nome e virava "pagar na
    // entrega"); sem gateway o Pix online não aparece, a mesma regra do fechamento do pedido. O CARTÃO ONLINE não aparece em loja
    // nenhuma (CAR-B-06 da revisão de 25/11/2026): não há cobrança de cartão implementada — os três provedores só geram Pix, e o
    // cliente que escolhia "Cartão online" caía num QR de Pix. Volta quando houver o fluxo de cartão de verdade.
    const pagamentosDaLoja = formasDoCardapio(
      formasCardapio,
      cfg.pagamentos,
      cardapioTemPix(formasCardapio, cfg.pagamentos) ? await this.cobraOnline(cfg.tenantId) : false,
    );
    const alergs = await alergenosDoMenu;
    const bebidas = await bebidasDaqui;
    const avisosDe = (p: any) => avisosParaOCardapio(alergs.get(String(p.id)));

    return {
      loja: {
        nome: cfg.nomePublico ?? 'Cardápio',
        // A frase de cautela dos alérgenos (mig 454, A9), que fecha o bloco dos avisos na página do produto.
        fraseDeCautela: alergs.size ? fraseDeCautela(cfg.alergenosCautela) : null,
        // A bebida alcoólica que saiu do cardápio digital: o cliente lê onde ela está, em vez de achar que acabou.
        ...(daEmpresa.some((p) => p.disponivelCardapio !== false && foraDoDigital(p.id)) ? { bebidaSoNaLoja: BEBIDA_SO_NA_LOJA } : {}),
        // A frase da regra, no pé do cardápio (SA-9): só quando algum produto desta página leva o asterisco.
        ...(lista.some((p: any) => avisosDe(p)?.cru) ? { asterisco: ASTERISCO } : {}),
        ramo: cfg.ramo,
        tema: cfg.tema ?? 'claro',
        // Loja com layout antigo gravado (`classic`, `fastfood`, `grid`) abre no template padrão.
        menuTheme: templateDoCardapio(cfg.menuTheme),
        // Personalização do tema (defaults quando ausente): cor primária + toggles
        // + intervalo do carrossel de banners (segundos, mínimo 1).
        temaConfig: (() => {
          const t = (cfg.temaConfig as any) ?? {};
          const cor = (v: any) => (typeof v === 'string' && v ? v : null);
          return {
            corPrimaria: cor(t.corPrimaria),
            corCabecalho: cor(t.corCabecalho), // fundo do cabeçalho (null = padrão do tema)
            corTextoCabecalho: cor(t.corTextoCabecalho), // cor da fonte do cabeçalho
            mostrarDestaques: t.mostrarDestaques !== false,
            mostrarBanner: t.mostrarBanner !== false,
            mostrarUltimos: t.mostrarUltimos !== false,
            bannerIntervalo: Math.max(1, Number(t.bannerIntervalo) || 2),
          };
        })(),
        logoEmoji: cfg.logoEmoji,
        subtitulo: cfg.subtitulo,
        aberto: cfg.aberto,
        emiteNota: await emiteNota,
        // `{ ferramenta }` quando a loja mede anúncios; `null` = a tela não guarda a origem.
        medeAnuncios: await medicao,
        // `{ frase, apoio }` quando a loja manda promoção; `null` = o checkout não pergunta.
        promocoes: await promocoes,
        // `true` = o cardápio manda os cliques (produto aberto, carrinho, busca) — módulo "Perfil do cliente" ligado.
        interesse: await interesse,
        // `{ versao, texto }`: a frase de ciência acima do botão que envia o pedido (31/12/2026); `null` = nada a dizer.
        ciencia: cienciaDoCardapio(await interesse),
        // `{ whatsapp, email }`: por onde pedir uma cópia, corrigir ou apagar os dados; `null` = a página não mostra.
        pedirDados: await pedirDados,
        tempoEntregaMin: cfg.tempoEntregaMin,
        tempoRetiradaMin: cfg.tempoRetiradaMin,
        pedidoMinimo: cfg.pedidoMinimo != null ? Number(cfg.pedidoMinimo) : null,
        // Nesta loja o cupom não soma com o prêmio da fidelidade (a regra do `descontosDoPedido`): o checkout avisa e mostra o
        // total sem o cupom, em vez de o cliente descobrir depois do pedido feito (ERR-1977).
        cupomNaoSomaComPremio: cfg.cupomBloqueiaComResgate === true,
        // Pedido agendado (mig 455, D4): o "Para quando?" com o dia e as janelas de 15 min (lidas em
        // `GET publico/cardapio/:token/agendado/janelas`). Só ligado e fora dos serviços; `pixObrigatorio` = G5.
        agendado:
          cfg.agendadoAtivo === true && cfg.ramo !== 'servicos'
            ? {
                ativo: true,
                dias: diasPermitidos(new Date(), ajustesDoAgendado(cfg).dias),
                janelaMin: 15,
                pixObrigatorio: pagamentosDaLoja.includes('pix'),
              }
            : null,
        // Modo Encomenda (mig 186): regras p/ o checkout oferecer data futura.
        encomenda: {
          ...this.regrasEncomenda(cfg),
          // Sinal (mig 187): base + faixas por qtd; o checkout resolve pela qtd do carrinho.
          sinal: cfg.encomendaAtiva
            ? {
                base: {
                  exige: cfg.encomendaExigeSinal === true,
                  pct: Number(cfg.encomendaSinalPct) || 0,
                  cancelHoras: cfg.encomendaCancelHoras ?? null,
                },
                regras: (sinalRegras as any[]).map((r) => ({
                  minItens: r.minItens,
                  maxItens: r.maxItens,
                  exige: r.exigeSinal !== false,
                  pct: Number(r.sinalPct) || 0,
                  cancelHoras: r.cancelHoras ?? null,
                })),
              }
            : null,
        },
        avaliacao: cfg.avaliacao != null ? Number(cfg.avaliacao) : null,
        freteGratisAcima:
          cfg.freteGratisAcima != null ? Number(cfg.freteGratisAcima) : null,
        // Área de atendimento (para o frete no checkout do cardápio).
        areaModo: cfg.areaModo ?? 'bairro',
        raios: (cfg.raios as any[]) ?? [],
        lojaLat: cfg.endLat != null ? Number(cfg.endLat) : null,
        lojaLng: cfg.endLng != null ? Number(cfg.endLng) : null,
        pagamentos: pagamentosDaLoja,
        formasCartao: cfg.formasCartao ?? [],
        fidelidadeAtiva: cfg.fidelidadeAtiva,
        whatsapp: cfg.whatsapp,
        parcelasMax: cfg.parcelasMax ?? null,
        logoRef: cfg.logoRef ?? null,
        instagram: cfg.instagram ?? null,
        site: cfg.site ?? null,
        // Só o CNPJ (sem pontuação) — o CPF de quem é pessoa física não sai na página pública. A razão social vem junto
        // para a ficha "Informações da loja" (Decreto 7.962/2013, art. 2º, I).
        documento: (await identidade).cnpj,
        razaoSocial: (await identidade).razaoSocial,
        responsavelNome: cfg.responsavelNome ?? null,
        contatoLoja: cfg.contatoLoja ?? null,
        // Endereço da loja (o robô responde "onde fica")
        endereco: {
          cep: cfg.endCep ?? null,
          rua: cfg.endRua ?? null,
          numero: cfg.endNumero ?? null,
          bairro: cfg.endBairro ?? null,
          cidade: cfg.endCidade ?? null,
          estado: cfg.endEstado ?? null,
          referencia: cfg.endReferencia ?? null,
          complemento: cfg.endComplemento ?? null,
          texto: [
            [cfg.endRua, cfg.endNumero].filter(Boolean).join(', '),
            cfg.endBairro,
            [cfg.endCidade, cfg.endEstado].filter(Boolean).join(' - '),
          ].filter((s) => s && s.trim()).join(', ') || null,
        },
      },
      // Aberta agora (respeita horários e a PAUSA do cardápio digital, mig 392) — o storefront e o robô usam isto.
      // `abertoPorTipo`: a loja pode estar aberta p/ retirada/consumo mas FORA do horário de entrega (ou vice-versa); o
      // storefront libera cada modo por aqui. `horarioLabel`: "Aberta até 23:00" / "Abre às 18:00" / "Pedidos pausados
      // até 21:40". `proximaAbertura`: quando cada tipo volta ("18:00" ou "sex 18:00"; null = aberto agora, sem horário
      // ou fechado à mão) — a tela usa em "entrega a partir das 18:00". `pausa`: o motivo e a volta, ou null.
      ...this.situacaoComPausa(cfg, await pausaDoCardapio),
      // Os dias especiais (H1, mig 512): o de hoje ("Fechado hoje · Natal", "Hoje abrimos das 18:00 às 21:00"), o aviso dos
      // próximos 3 dias com o texto pronto e os próximos 30 dias (o "Para quando?" e o atendente).
      diasEspeciais: situacaoDosDiasEspeciais((cfg as any).diasEspeciais ?? [], new Date(), {
        entrega: cfg.tipoDelivery !== false,
        retirada: !!cfg.tipoRetirada || !!cfg.tipoLocal,
      }),
      // Evento sazonal no ar (Natal, Black Friday, Dia de jogo…) ou `null`. A tela só enfeita.
      evento: await this.eventoDoCardapio(cfg, previaEvento),
      // Contexto para o robô/atendimento (o n8n lê tudo com o token):
      horarios: cfg.horarios ?? [],
      // O horário da retirada e do consumo no local quando NÃO é o mesmo da entrega (`horarioUnico` = false; a mesma regra do
      // `horariosDoTipo`); null = o mesmo horário. O atendente só via o da entrega e, com a retirada fechada, dizia que ela "também
      // vai até 00:30" — o cadastro dizia 03:00 (03/12/2026, teste do dono, ERR-1245).
      horariosRetirada: cfg.horarioUnico === false ? this.horariosDoTipo(cfg, 'retirada') : null,
      tipos: {
        delivery: cfg.tipoDelivery !== false,
        retirada: !!cfg.tipoRetirada,
        local: !!cfg.tipoLocal,
      },
      // "Cheguei" na retirada (mig 354): Sua conta mostra o botão no pedido de retirada de hoje.
      cheguei: cfg.chegueiAtivo === true,
      robo: {
        ativo: !!cfg.roboAtivo,
        saudacao: cfg.roboSaudacao ?? null,
        ausencia: cfg.roboAusencia ?? null,
        prompt: cfg.roboPrompt ?? null,
        mensagens: cfg.roboMensagens ?? [],
        // Só para o atendente (o `menuParaOPublico` tira): como a bebida alcoólica está nesta loja agora e as que saíram, para ele dizer o motivo.
        bebida: { como: bebidas?.como ?? 'vende', fora: daEmpresa.filter((p) => p.disponivelCardapio !== false && foraDoDigital(p.id)).map((p) => ({ id: p.id, nome: p.nome })) },
      },
      modo: cfg.modo,
      // O bairro que a loja atende só em parte (ela escreve no nome: "Ramos (Parcial Consultar area)"): a tela mostra o nome sem a marca
      // e o aviso de confirmar o endereço antes de pagar (o dono, 02/01/2027). O `nome` segue o do cadastro: é ele que vai ao pedido.
      bairros: (await this.listarBairros(cfg.tenantId, cfg.unidadeId)).map((b) => ({
        id: b.id,
        nome: b.nome,
        taxa: Number(b.taxa),
        ...(bairroSoEmParte(b.nome) ? { soEmParte: true, nomeCurto: nomeDoBairroLimpo(b.nome) } : {}),
      })),
      // Área DESENHADA no mapa (mig 425): só as no ar e só no modo mapa (o checkout acha a área do ponto e diz a taxa, o
      // tempo e o mínimo antes de enviar; o servidor confere de novo). Sem o nome — é da equipe, o cliente vê a taxa.
      areas:
        cfg.areaModo === 'mapa'
          ? (await this.listarAreas(cfg.tenantId))
              .filter((a) => a.ativo)
              .map((a) => ({
                poligono: a.poligono,
                taxa: a.taxa,
                tempoMin: a.tempoMin,
                tempoMax: a.tempoMax,
                pedidoMinimo: a.pedidoMinimo,
                freteGratisAcima: a.freteGratisAcima,
                ordem: a.ordem,
              }))
          : [],
      categorias: cats.map((c: any) => ({ id: c.id, nome: c.nome, descricao: c.descricao ?? null, imagemRef: c.imagemRef ?? null })),
      // Banners ativos e no período (aparecem no topo do cardápio no lugar da busca; B3: o destino de vagas resolvido).
      banners: await this.bannersDoPublico(cfg.tenantId, cfg.unidadeId ?? null),
      produtos: lista.map((p: any) => {
        const variacoesAtivas = (variacoesDoProduto.get(p.id) ?? []).filter((v) => v.ativo !== false);
        // A promoção que vale (PROMO-R1-03/04): maior que zero e menor que o preço de venda — a mesma régua do checkout. Com
        // variação ativa (escolha obrigatória na tela), o preço anunciado é o menor dela, sem "de": é o que o fechamento
        // cobra (PROMO-R1-33 — o "de R$ 30 por R$ 20" saía por R$ 35). O preço do canal desta abertura (mig 609): o do cardápio
        // digital (vazio = o do balcão) com a promoção sobre ele; no QR da mesa, o do balcão sem promoção — o que a comanda cobra.
        const { preco, precoDe } = precoAnunciadoNoCanal(canalDoPreco, p, variacoesAtivas);
        return {
          id: p.id,
          nome: p.nome,
          descricao: p.descricao,
          precoVenda: preco,
          precoDe,
          // A categoria em que aparece (a principal, ou a primeira extra aberta quando a principal está fechada) e as outras
          // abertas do "Também aparece em" (mig 610) — o mesmo produto em cada seção.
          categoriaId: ondeAparece.get(String(p.id))?.categoriaId ?? p.categoriaId,
          categoriasExtras: ondeAparece.get(String(p.id))?.categoriasExtras ?? [],
          // A principal, só quando ela está fechada e o produto aparece por outra: é por ela que a fidelidade conta o ponto (ERR-1979).
          ...(p.categoriaId && ondeAparece.get(String(p.id))?.categoriaId !== p.categoriaId ? { categoriaPrincipalId: p.categoriaId } : {}),
          imagemRef: p.imagemRef,
          selos: selosSemContradicao(p.selos, alergs.get(String(p.id))),
          // Alérgenos (mig 454, A4): só o produto "informado"; null = a página fica como é hoje.
          alergenos: alergenosParaOCardapio(alergs.get(String(p.id))),
          // O que o cliente lê (mig 628): o texto pronto, o mesmo do cardápio de papel, e se o nome leva o asterisco. A chave só
          // existe na empresa que marcou algum aviso.
          ...(alergs.has(String(p.id)) ? { avisos: avisosDe(p) } : {}),
          // A bebida alcoólica: o aviso ao cliente, e se só dá para retirar (o fechamento confere de novo). A chave só existe nela.
          ...(bebidas?.produtos.has(p.id)
            ? { bebidaAlcoolica: { aviso: bebidas.como === 'so_retirada' ? AVISO_DA_BEBIDA_NA_RETIRADA : AVISO_DA_BEBIDA, soRetirada: bebidas.como === 'so_retirada' } }
            : {}),
          duracaoMin: p.duracaoMin,
          destaque: p.destaque === true,
          // Atacado por volume (mig 184): faixas "a partir de N un → -X%" (só se ligado).
          atacado:
            p.atacadoAtivo === true ? faixasAtacado.get(p.id) ?? [] : [],
          // Esgotado = auto por estoque OU pausa manual OU auto-pausa por estoque DA LOJA
          // (sem loja definida, vale o campo antigo do produto).
          // + etapa obrigatória que não dá para completar com as opções à venda (`etapaSemComoFechar`): todas fora de venda ou,
          // sem repetição, menos opções do que ela pede (4 sanduíches diferentes com 3 à venda) — o cliente abria e não saía dela.
          esgotado:
            esgotados.has(p.id) ||
            p.disponivelCardapio === false ||
            (pausados ? pausados.has(p.id) : p.pausadoEstoque === true) ||
            foraDeVenda.has(p.id) ||
            (gruposDoProduto.get(p.id) ?? []).some((g) => {
              const doGrupo = opcoesDoGrupo.get(g.id) ?? [];
              if (!doGrupo.length) return false;
              return etapaSemComoFechar({ min: g.min, obrigatorio: g.obrigatorio, regra: regraDoGrupo(g) }, doGrupo.filter(opcaoEmVenda).length) !== null;
            }),
          variacoes: variacoesAtivas
            .map((v) => ({
              id: v.id,
              nome: v.nome,
              // O preço da variação no canal desta abertura (mig 609) — o mesmo que o fechamento cobra.
              precoVenda: precoBaseDoCanal(canalDoPreco, v.precoVenda, v.precoCardapio),
              atributos: v.atributos ?? {},
            })),
          grupos: (gruposDoProduto.get(p.id) ?? [])
            .map((g) => ({
              id: g.id,
              nome: g.nome,
              tipo: g.tipo,
              min: g.min,
              max: g.max,
              obrigatorio: g.obrigatorio,
              regra: regraDoGrupo(g),
              opcoes: (opcoesDoGrupo.get(g.id) ?? [])
                .filter((o) => opcaoEmVenda(o))
                .map((o) => ({
                  id: o.id,
                  nome: o.nome,
                  precoDelta: Number(o.precoDelta),
                  // mig 126 — sem código PDV = opção INFORMATIVA (observação de preparo:
                  // "ponto de carne", "talheres"): não soma preço nem baixa estoque.
                  informativa: !(o.codigoPdv ?? '').trim(),
                  padraoMarcada: !!o.padraoMarcada, // já vem pré-selecionada
                  imagemRef: (o.origemOpcaoId && imgPorOrigem.get(o.origemOpcaoId)) || null,
                })),
            })),
        };
      }),
    };
  }

  // Público (robô): pedidos recentes de um telefone — pra responder "cadê meu pedido?".
  // Casa pelos últimos 8 dígitos (ignora formatação/DDI).
  // Resolve o TELEFONE do cliente a partir do clienteToken assinado (prova de
  // posse). Fecha a enumeração por telefone chutável: as consultas/resgates de PII
  // passam a usar SÓ o telefone do DONO do token. null = sem prova de identidade.
  private async telefoneDoTokenCliente(
    tenantId: string,
    clienteToken?: string,
  ): Promise<string | null> {
    const cli = verificarCliente(clienteToken);
    if (!cli || cli.tenant !== tenantId) return null;
    const [row] = await this.db
      .select({ telefone: cliente.telefone })
      .from(cliente)
      .where(and(eq(cliente.id, cli.cli), eq(cliente.tenantId, tenantId)));
    return row?.telefone ?? null;
  }

  async pedidosPorTelefone(token: string, clienteToken?: string) {
    const cfg = await this.resolver(token);
    const telefone = await this.telefoneDoTokenCliente(cfg.tenantId, clienteToken);
    if (!telefone) return []; // sem prova de dono → nada (era enumerável por telefone)
    const digits = String(telefone ?? '').replace(/\D/g, '');
    if (digits.length < 8) return [];
    const tail = digits.slice(-8);
    const rows = await this.db
      .select({
        id: pedidoExterno.id,
        numero: pedidoExterno.numero,
        displayId: pedidoExterno.displayId,
        status: pedidoExterno.status,
        tipo: pedidoExterno.tipo,
        total: pedidoExterno.total,
        entregadorId: pedidoExterno.entregadorId,
        entregadorNome: pedidoExterno.entregadorNome,
        criadoEm: pedidoExterno.criadoEm,
      })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, cfg.tenantId),
          or(
            ilike(pedidoExterno.clienteTelefone, `%${tail}%`),
            ilike(pedidoExterno.clienteTelefone2, `%${tail}%`),
          ),
        ),
      )
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(10);
    // Texto amigável do status + estimativa de entrega (min) para o robô.
    const LABEL: Record<string, string> = {
      novo: 'recebido', confirmado: 'em preparo', pronto: 'pronto',
      despachado: 'saiu para entrega', concluido: 'entregue', cancelado: 'cancelado',
    };
    const estimativaMin = cfg.tempoEntregaMin != null ? Number(cfg.tempoEntregaMin) : null;
    // O nome do entregador da loja só com a permissão dele (a regra do rastreio — `common/entregador-para-o-cliente.ts`).
    const comNome = await comNomeDoEntregadorParaOCliente(this.db, cfg.tenantId, rows);
    return comNome.map((r) => ({
      ...r,
      statusTexto: LABEL[r.status] ?? r.status,
      estimativaMin: ['novo', 'confirmado', 'pronto', 'despachado'].includes(r.status) ? estimativaMin : null,
    }));
  }

  // Público: último pedido do cliente (com imagem dos produtos) — card do topo.
  async ultimoPedidoPublico(token: string, clienteToken?: string) {
    const cfg = await this.resolver(token);
    const telefone = await this.telefoneDoTokenCliente(cfg.tenantId, clienteToken);
    if (!telefone) return null; // sem prova de dono
    const digits = String(telefone ?? '').replace(/\D/g, '');
    if (digits.length < 8) return null;
    const tail = digits.slice(-8);
    const [ped] = await this.db
      .select({
        id: pedidoExterno.id,
        displayId: pedidoExterno.displayId,
        total: pedidoExterno.total,
        criadoEm: pedidoExterno.criadoEm,
        itens: pedidoExterno.itens,
      })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, cfg.tenantId),
          or(
            ilike(pedidoExterno.clienteTelefone, `%${tail}%`),
            ilike(pedidoExterno.clienteTelefone2, `%${tail}%`),
          ),
        ),
      )
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(1);
    if (!ped) return null;
    return {
      id: ped.id,
      displayId: ped.displayId,
      total: Number(ped.total),
      criadoEm: ped.criadoEm,
      // Já ligados ao cardápio de hoje: o cartão só oferece o que dá para repetir (ERR-1917).
      itens: await itensParaPedirDeNovo(this.db, cfg.tenantId, ped.itens),
    };
  }

  // Público: valida um cupom para um subtotal (com telefone p/ condicionais).
  async validarCupomPublico(
    token: string,
    codigo: string,
    subtotal: number,
    telefone?: string,
    // Quem usa (mig 357): o token de Sua conta (o cardápio) ou o número verificado (o robô — nunca vem do corpo público).
    quem: { clienteToken?: string; telefoneVerificado?: boolean } = {},
    // O tipo e a taxa que a tela já sabe: o cupom de frete que não tiraria taxa nenhuma não aparece aplicado (PROMO-R1-45) — a
    // mesma régua do fechamento, que só reserva o uso com efeito.
    frete: { tipo: 'entrega' | 'retirada' | null; taxa: number | null } = { tipo: null, taxa: null },
  ) {
    const cfg = await this.resolver(token);
    const cli = verificarCliente(quem.clienteToken);
    const r: any = await this.avaliarCupom(cfg.tenantId, codigo, Number(subtotal) || 0, {
      telefone,
      clienteId: cli && cli.tenant === cfg.tenantId ? cli.cli : null,
      telefoneVerificado: quem.telefoneVerificado === true,
    });
    const semEfeito = r.valido && r.freteGratis ? cupomDeFreteSemEfeito(frete.tipo, frete.taxa) : null;
    return semEfeito ? { valido: false, desconto: 0, freteGratis: false, motivo: semEfeito } : r;
  }

  // Público: status do pedido (timeline) por id.
  /**
   * A situação do pedido AGENDADO (mig 455): quando o preparo começa e se ainda dá para o CLIENTE mudar o horário ou
   * cancelar (G6: até entrar em preparo; depois, só a equipe). Outro pedido = null.
   */
  private situacaoDoAgendado(cfg: any, p: any): { comeca: string; podeMudar: boolean; preparoMin: number } | null {
    if (p?.retiradaTipo !== 'agendado' || !p.agendamento) return null;
    const preparoMin = preparoDoTipo(cfg, p.tipo);
    const comeca = inicioDoPreparo(new Date(p.agendamento), preparoMin);
    return { comeca: comeca.toISOString(), podeMudar: ['novo', 'confirmado'].includes(p.status) && Date.now() < comeca.getTime(), preparoMin };
  }

  /**
   * MUDAR O HORÁRIO do pedido agendado (mig 455, G6) — pelo cliente (só até o preparo começar) ou pela loja (a qualquer
   * momento antes de sair). O novo horário passa pelas MESMAS regras (janela livre, antecedência, loja atendendo, fora da
   * pausa), sem contar o próprio pedido na ocupação; a troca é condicional ao horário de antes (duas mudanças ao mesmo
   * tempo: uma só vale) e, gravada, passa pela mesma conferência do limite (V98) — passou, volta ao de antes. O cliente é
   * avisado ("horário mudou"); a marca do "entrou em preparo" volta a valer para o novo horário.
   */
  async mudarHorarioDoAgendado(cfg: any, pedidoId: string, valor: unknown, quem: { origem: 'cliente' | 'loja' | 'robo'; atorId?: string | null; atorPerfil?: string | null }) {
    const [p] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.tenantId, cfg.tenantId)));
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    if (p.retiradaTipo !== 'agendado' || !p.agendamento) throw new BadRequestException('Só o pedido agendado muda de horário por aqui.');
    if (!['novo', 'confirmado'].includes(p.status)) throw new BadRequestException('Este pedido já saiu ou foi encerrado: o horário não muda mais.');
    const situacao = this.situacaoDoAgendado(cfg, p)!;
    if (quem.origem !== 'loja' && !situacao.podeMudar)
      throw new BadRequestException('O pedido já está sendo preparado: o horário não muda mais por aqui. Fale com a loja.');
    const velho = new Date(p.agendamento);
    const dia = String(valor ?? '').slice(0, 10);
    const [ocupacao, pausa] = await Promise.all([
      this.ocupacaoDasJanelas(cfg.tenantId, null, dia, p.id),
      pausaVigenteDoCanal(this.db, cfg.tenantId, cfg.unidadeId ?? null, 'cardapio').catch(() => null),
    ]);
    const conf = conferirHorario({
      ajustes: { ...ajustesDoAgendado(cfg), ativo: true }, // o pedido já é agendado: desligar o ajuste não prende quem já marcou
      valor,
      horarios: this.horariosDoTipo(cfg, p.tipo),
      especiais: this.especiaisDoTipo(cfg, p.tipo),
      agora: new Date(),
      preparoMin: preparoDoTipo(cfg, p.tipo),
      ocupacao,
      pausaAte: pausa?.ate ? new Date(pausa.ate) : null,
      jaMarcado: true, // a pausa segura só pedido novo (G7)
    });
    if (!conf.ok) {
      const sug = conf.sugestoes.map((j) => rotuloDaJanela(j.valor)); // com o dia: o atendente do WhatsApp manda de volta
      throw new BadRequestException(sug.length ? `${conf.mensagem} Os mais perto que ainda têm vaga: ${sug.join(' e ')}.` : conf.mensagem);
    }
    if (conf.instante.getTime() === velho.getTime()) return { ok: true, mudou: false, agendamento: velho.toISOString() };
    const r: any = await this.db.execute(sql`
      update pedido_externo set agendamento = ${conf.instante.toISOString()}::timestamptz, agendado_preparo_avisado_em = null, updated_at = now()
       where id = ${p.id}::uuid and tenant_id = ${cfg.tenantId}::uuid and agendamento = ${velho.toISOString()}::timestamptz
         and status in ('novo', 'confirmado')
      returning id`);
    if (!(r?.rows ?? r ?? []).length) throw new ConflictException('O pedido mudou enquanto você escolhia. Abra de novo e confira.');
    const limite = ajustesDoAgendado(cfg).limite;
    // O limite da janela nova depois de gravar (ERR-529): estourou, o pedido volta ao horário de antes.
    const voltou =
      limite != null &&
      (await this.desfazSePassouDoLimite(cfg.tenantId, p.id, limite, (tx) =>
        tx.execute(sql`
          update pedido_externo set agendamento = ${velho.toISOString()}::timestamptz, updated_at = now()
           where id = ${p.id}::uuid and agendamento = ${conf.instante.toISOString()}::timestamptz`),
      ));
    if (voltou) throw new BadRequestException(`O horário das ${conf.janela.hora} acabou de encher. Escolha outro.`);
    await this.auditoria?.registrar({
      tenantId: cfg.tenantId,
      atorId: quem.atorId ?? null,
      atorPerfil: quem.atorPerfil ?? quem.origem,
      tipo: 'delivery',
      acao: 'pedido_agendado_horario',
      entidadeTipo: 'pedido_externo',
      entidadeId: p.id,
      detalhe: { de: velho.toISOString(), para: conf.instante.toISOString(), por: quem.origem },
      origem: quem.origem === 'loja' ? 'web' : quem.origem,
    } as any);
    await this.delivery.avisarHorarioDoAgendado(cfg.tenantId, p.id).catch(() => undefined);
    // `comeca`: a hora em que a cozinha começa no horário novo — a mesma conta do aviso que acabou de sair (`comecaDoAgendado`),
    // para o atendente não inventar outra (C11 da 21ª rodada da avaliação, ERR-1407).
    return {
      ok: true,
      mudou: true,
      agendamento: conf.instante.toISOString(),
      quando: quandoDoAgendado(conf.instante),
      comeca: emSaoPaulo(inicioDoPreparo(conf.instante, preparoDoTipo(cfg, p.tipo))).hora,
    };
  }

  /** O cliente muda o horário pela página do pedido (só com a prova de dono: o `ref` do link ou o token de Sua conta). */
  async mudarHorarioPublico(token: string, pedidoId: string, valor: unknown, clienteToken?: string, ref?: string) {
    const cfg = await this.resolver(token);
    await this.exigirDonoDoPedido(cfg, pedidoId, clienteToken, ref);
    return this.mudarHorarioDoAgendado(cfg, pedidoId, valor, { origem: 'cliente' });
  }

  /** A prova de dono do pedido pela porta pública (a mesma do cancelamento da encomenda). */
  private async exigirDonoDoPedido(cfg: any, pedidoId: string, clienteToken?: string, ref?: string) {
    const [p] = await this.db
      .select({ clienteId: pedidoExterno.clienteId, clientRef: pedidoExterno.clientRef })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.tenantId, cfg.tenantId)));
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    const cli = verificarCliente(clienteToken);
    const donoPorToken = !!(cli && cli.tenant === cfg.tenantId && p.clienteId && cli.cli === p.clienteId);
    const donoPorRef = !!(ref && p.clientRef && ref === p.clientRef);
    if (!donoPorToken && !donoPorRef) throw new NotFoundException('Pedido não encontrado.');
  }

  /** As janelas para a LOJA (painel): as do dia do tipo do pedido, sem contar o próprio pedido na ocupação. */
  async janelasDoAgendadoDaLoja(tenantId: string, unidadeId: string | null, dia: unknown, tipo: unknown, pedidoId?: string) {
    const cfg = await this.configRaw(tenantId, unidadeId).then((c) => (c ? this.comDiasEspeciais(c) : c));
    if (!cfg) throw new NotFoundException('Cardápio não configurado.');
    const r = await this.janelasDoAgendado({ ...cfg, agendadoAtivo: true }, dia, tipo, new Date(), true);
    if (!pedidoId) return r;
    const ocupacao = await this.ocupacaoDasJanelas(tenantId, null, String(r.dia), pedidoId);
    const limite = ajustesDoAgendado(cfg).limite;
    return { ...r, janelas: r.janelas.map((j) => ({ ...j, ocupados: ocupacao.get(j.valor) ?? 0, esgotada: limite != null && (ocupacao.get(j.valor) ?? 0) >= limite })) };
  }

  /** A loja muda o horário (painel — G6: a qualquer momento antes de sair), com quem mudou na auditoria. */
  async mudarHorarioDaLoja(tenantId: string, unidadeId: string | null, pedidoId: string, valor: unknown, ator: { id: string | null; perfil: string | null }) {
    const cfg = await this.configRaw(tenantId, unidadeId).then((c) => (c ? this.comDiasEspeciais(c) : c));
    if (!cfg) throw new NotFoundException('Cardápio não configurado.');
    return this.mudarHorarioDoAgendado(cfg, pedidoId, valor, { origem: 'loja', atorId: ator.id, atorPerfil: ator.perfil });
  }

  async statusPedido(token: string, pedidoId: string, ref?: string) {
    const cfg = await this.resolver(token);
    const [p] = await this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.id, pedidoId),
          eq(pedidoExterno.tenantId, cfg.tenantId),
        ),
      );
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    // Link reabrível/compartilhável: se veio `ref`, tem que bater com o client_ref
    // do pedido — evita ver pedido de outro cliente trocando o ID na URL.
    if (ref !== undefined && ref !== '' && p.clientRef && ref !== p.clientRef)
      throw new NotFoundException('Pedido não encontrado.');
    return {
      id: p.id,
      displayId: p.displayId,
      status: p.status,
      statusPagamento: p.statusPagamento,
      tipo: p.tipo,
      total: Number(p.total),
      taxaEntrega: Number(p.taxaEntrega),
      desconto: Number(p.desconto),
      itens: p.itens,
      agendamento: p.agendamento ? new Date(p.agendamento).toISOString() : null,
      // Pedido agendado (mig 455, G6): o começo do preparo e se o cliente ainda muda o horário ou cancela sozinho (até o
      // preparo começar; o link só com o `ref` dá esse poder — a página manda o `ref` junto).
      agendado: this.situacaoDoAgendado(cfg, p),
      // Sinal da encomenda (mig 188).
      sinal:
        p.sinalStatus && p.sinalStatus !== 'nao'
          ? {
              status: p.sinalStatus,
              valor: p.sinalValor != null ? Number(p.sinalValor) : null,
              pct: p.sinalPct != null ? Number(p.sinalPct) : null,
              cancelavelAte: p.cancelavelAte ? new Date(p.cancelavelAte).toISOString() : null,
            }
          : null,
      criadoEm: p.criadoEm,
      // Código de entrega — o cliente informa ao entregador na entrega. Só entrega
      // própria não-marketplace (marketplace confirma pelo app do canal).
      codigoEntrega:
        p.tipo !== 'retirada' &&
        !['ifood', '99food'].includes(String(p.canal)) &&
        p.codigoEntrega
          ? String(p.codigoEntrega)
          : null,
      // "Cheguei" na retirada (mig 354): ligado na loja, se pergunta onde, e a chegada já avisada. Só na retirada.
      cheguei: await this.chegada.daPaginaDoPedido(cfg.tenantId, { id: p.id, unidadeId: p.unidadeId, tipo: p.tipo }),
    };
  }

  // Token de um canal de integração do tenant (se ativo). null se não configurado.
  private async tokenCanal(tenantId: string, canal: string): Promise<string | null> {
    const [row] = await this.db
      .select({ token: integracao.token, ativo: integracao.ativo })
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, canal)));
    return row?.ativo && row.token ? row.token : null;
  }

  // Access token do Mercado Pago: por tenant (canal 'mercadopago') ou env.
  private async resolveMpToken(tenantId: string): Promise<string | null> {
    return (await this.tokenCanal(tenantId, 'mercadopago')) || process.env.MP_ACCESS_TOKEN || null;
  }

  // Assinatura secreta do webhook do MP: config DA LOJA (BYO) — guardada na coluna
  // client_secret da integração 'mercadopago'. Cada loja tem a sua (o token e o
  // segredo são da conta MP dela). Env fica só como override global opcional. null
  // = loja não cadastrou → verificação de assinatura desligada (a re-consulta ao
  // gateway continua sendo a proteção real).
  private async resolveMpWebhookSecret(tenantId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ secret: integracao.clientSecret, ativo: integracao.ativo })
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, 'mercadopago')));
    return (row?.ativo && row.secret) || process.env.MP_WEBHOOK_SECRET || null;
  }

  // Token do PagBank/PagSeguro: SÓ por tenant (canal 'pagseguro'), BYO puro. Modo
  // distribuição — cada loja cola o token na integração; sem env/cadastro na API.
  private async resolvePagseguroToken(tenantId: string): Promise<string | null> {
    return (await this.tokenCanal(tenantId, 'pagseguro')) || null;
  }

  // Provedores de PIX ATIVOS do tenant, ORDENADOS por prioridade (primário → fallback).
  // A loja pode ter mais de um configurado: `pix_gateway_prioritario` diz quem tenta
  // primeiro; os outros entram se o primário falhar ao gerar o QR. Vazio = [] (mock).
  // Rede (e.Rede): o PV e a chave CIFRADA (`common/credencial-rede.ts`). Ligada com a chave que não abre, ela
  // NÃO vira "sem gateway": sem outro gateway, a cobrança é recusada — senão o fallback mock aprovaria o pedido
  // sem cobrar (LIC-350).
  private async resolveGateways(tenantId: string): Promise<GatewayPix[]> {
    const [mp, ps] = await Promise.all([
      this.resolveMpToken(tenantId),
      this.resolvePagseguroToken(tenantId),
    ]);
    const disp: GatewayPix[] = [];
    if (mp) disp.push({ provider: 'mercadopago', token: mp });
    if (ps) disp.push({ provider: 'pagseguro', token: ps });
    let redeQuebrada = false;
    try {
      const rede = await lerCredencialRede(this.db, tenantId);
      if (rede) disp.push({ provider: 'rede', token: rede.chave, pv: rede.pv });
    } catch (e) {
      redeQuebrada = true;
      this.logger.error(`PIX rede: credencial indisponível (tenant ${tenantId}): ${e instanceof Error ? e.message : e}`);
    }
    if (!disp.length && redeQuebrada)
      throw new BadRequestException('Pagamento indisponível no momento. Tente novamente em instantes.');
    // Primário conforme a config (null = mercadopago, incumbente).
    const [cfg] = await this.db
      .select({ prio: cardapioConfig.pixGatewayPrioritario })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId))
      .limit(1);
    const prim = cfg?.prio === 'pagseguro' || cfg?.prio === 'rede' ? cfg.prio : 'mercadopago';
    return disp.sort((a, b) => (a.provider === prim ? -1 : 0) - (b.provider === prim ? -1 : 0));
  }

  // A aprovação SEM cobrança só existe para demonstração: ligada de propósito e nunca em produção. Antes era o caminho
  // normal de toda loja sem gateway: a rota pública marcava qualquer pedido como pago (auditoria de 22/11/2026, S1-01).
  private static pixSimulado(): boolean {
    return process.env.PIX_SIMULADO === 'true' && process.env.NODE_ENV !== 'production';
  }

  // A loja consegue cobrar online agora? A chave da Rede que não abre conta como "tem": quem recusa é a cobrança.
  private async cobraOnline(tenantId: string): Promise<boolean> {
    if (CardapioService.pixSimulado()) return true;
    try {
      return (await this.resolveGateways(tenantId)).length > 0;
    } catch {
      return true;
    }
  }

  /** A credencial da Rede do gateway já resolvido. */
  private static credRede(gw: GatewayPix): CredencialRede {
    return { pv: String(gw.pv ?? ''), chave: gw.token };
  }

  // Público: pagamento online. Com gateway configurado → gera PIX (QR + copia-e-cola) e fica "aguardando" a confirmação
  // (webhook). SEM gateway → recusa, com o pedido como estava (a aprovação simulada só com `PIX_SIMULADO`, fora de produção).
  async pagarPedidoPublico(token: string, pedidoId: string) {
    const cfg = await this.resolver(token);
    const [p] = await this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.id, pedidoId),
          eq(pedidoExterno.tenantId, cfg.tenantId),
        ),
      );
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    if (p.pago) return { ok: true, jaPago: true, statusPagamento: 'aprovado' };
    if (p.sinalStatus === 'pago') return { ok: true, jaPago: true, sinalPago: true, statusPagamento: 'sinal_pago' };
    // Pedido encerrado não recebe cobrança: o cliente pagaria por algo que a loja não vai entregar (B-01).
    if (p.status === 'cancelado') throw new BadRequestException('Este pedido foi cancelado e não pode ser pago.');
    if (p.status === 'concluido') throw new BadRequestException('Este pedido já foi concluído.');
    // P1b-2 (FP-3): o Pix deste pedido foi cancelado e ele passou a ser pago na entrega (`trocarPixPelaEntrega`) — a página
    // aberta de antes não gera outra cobrança (o cliente pagaria no Pix e de novo na porta).
    if (p.statusPagamento === 'na_entrega' && String(p.formaPagamento ?? '').toLowerCase() !== 'pix' && p.gatewayPaymentId)
      throw new BadRequestException('O pagamento deste pedido agora é na entrega.');

    // Encomenda com sinal pendente: cobra SÓ o valor do sinal (resto na entrega).
    const ehSinal = p.sinalStatus === 'pendente' && p.sinalValor != null;
    const aCobrar = ehSinal ? Number(p.sinalValor) : Number(p.total);
    // Nada a cobrar (o prêmio da fidelidade cobriu tudo — ERR-1978): nenhum gateway gera um Pix de R$ 0,00.
    if (!(aCobrar > 0)) return { ok: true, jaPago: true, statusPagamento: 'aprovado' };

    const gws = await this.resolveGateways(cfg.tenantId);
    if (!gws.length) {
      if (!CardapioService.pixSimulado())
        throw new BadRequestException('Esta loja não está recebendo pagamento online agora. Fale com a loja.');
      const r = await this.aprovarPagamento(cfg.tenantId, pedidoId);
      return r.tipo === 'sinal'
        ? { ok: true, sinalPago: true, statusPagamento: 'sinal_pago', mock: true }
        : { ok: true, statusPagamento: 'aprovado', mock: true };
    }

    // Gera a cobrança PIX no gateway PRIMÁRIO; se falhar, cai no SECUNDÁRIO (fallback).
    const base = process.env.PUBLIC_API_URL || '';
    const descricao = `Pedido #${p.numero ?? ''} · ${cfg.nomePublico ?? 'Loja'}`;
    // Cardápio não coleta e-mail: deriva um válido do telefone (os gateways exigem
    // e-mail do pagador). Sem telefone, o helper usa o fallback interno.
    const email = p.clienteTelefone
      ? `cliente-${String(p.clienteTelefone).replace(/\D/g, '')}@dmsregem.com`
      : undefined;
    // Expira em 10 min (alinha com o cron que cancela o não pago).
    const expiraEm = new Date(Date.now() + 10 * 60 * 1000);
    const erros: string[] = [];
    const criarESalvar = async (gw: (typeof gws)[number]) => {
      const rota = gw.provider === 'pagseguro' ? 'pagbank' : 'mercadopago';
      // A Rede não recebe URL na cobrança (o aviso dela é cadastrado por telefone): confere pela consulta.
      const notificationUrl = base && gw.provider !== 'rede' ? `${base}/api/v1/publico/cardapio/pagamento/${rota}/webhook` : undefined;
      const args = {
        valor: aCobrar, // sinal (encomenda) ou total
        descricao: ehSinal ? `Sinal · ${descricao}` : descricao,
        nome: p.clienteNome ?? undefined,
        email,
        referenciaExterna: p.id,
        notificationUrl,
        idempotencia: ehSinal ? `sinal-${p.id}` : `pedido-${p.id}`,
        expiraEm,
      };
      const pix =
        gw.provider === 'pagseguro'
          ? await criarPixPagBank(gw.token, args)
          : gw.provider === 'rede'
            ? await criarPixRede(CardapioService.credRede(gw), args)
            : await criarPixMP(gw.token, args);
      await this.db
        .update(pedidoExterno)
        .set({ gatewayPaymentId: pix.id, gatewayProvider: gw.provider, statusPagamento: 'aguardando' })
        .where(eq(pedidoExterno.id, pedidoId));
      return {
        ok: true as const,
        statusPagamento: 'aguardando',
        gateway: gw.provider,
        sinal: ehSinal ? { valor: aCobrar } : undefined,
        pix: { qrCode: pix.qrCode, qrCodeBase64: pix.qrCodeBase64, ticketUrl: pix.ticketUrl },
      };
    };
    for (const gw of gws) {
      try {
        return await criarESalvar(gw);
      } catch (e) {
        const motivo = e instanceof Error ? e.message : 'erro no gateway';
        // logger.error → TelemetriaLogger leva a falha de cobrança para a distribuição.
        this.logger.error(`PIX ${gw.provider} falhou (pedido ${p.id}, tenant ${cfg.tenantId}): ${motivo}`);
        erros.push(`${gw.provider}: ${motivo}`);
        // Estado AMBÍGUO (timeout/5xx/rede, ou erro não classificado): a cobrança PODE ter sido
        // criada. Tenta o MESMO provider 1× (a idempotency-key evita 2ª PIX) e, se falhar, PARA —
        // NÃO cai em outro gateway (geraria uma 2ª cobrança viva). O cron de 10 min limpa o
        // pendente; o cliente pode tentar de novo (mesma key = mesma cobrança).
        const ambiguo = !(e instanceof GatewayError) || e.ambiguo;
        if (ambiguo) {
          try {
            return await criarESalvar(gw);
          } catch (e2) {
            const m2 = e2 instanceof Error ? e2.message : 'erro no gateway';
            this.logger.error(`PIX ${gw.provider} retry falhou (pedido ${p.id}): ${m2}`);
            throw new BadRequestException('Pagamento indisponível no momento. Tente novamente em instantes.');
          }
        }
        // Falha DEFINITIVA (4xx do provider: token/config inválidos → nada criado) → seguro
        // tentar o PRÓXIMO gateway.
      }
    }
    throw new BadRequestException(`Não foi possível gerar o PIX: ${erros.join(' | ')}`);
  }

  // Público: verifica o pagamento SOB DEMANDA (consulta o gateway), sem depender do
  // webhook — o cliente clica "Verificar pagamento" e a página faz polling disto.
  // Se aprovado: marca pago + aceita (entra em produção). Robusto quando o webhook do
  // MP não chega (ex.: PUBLIC_API_URL não configurada / notificação atrasada).
  async verificarPagamentoPublico(token: string, pedidoId: string) {
    const cfg = await this.resolver(token);
    const [p] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.tenantId, cfg.tenantId)));
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    if (p.pago) return { pago: true, statusPagamento: 'aprovado', status: p.status };
    if (p.statusPagamento !== 'aguardando' || !p.gatewayPaymentId)
      return { pago: false, statusPagamento: p.statusPagamento, status: p.status };
    try {
      // Consulta no gateway que GEROU o QR (é onde o pagamento cai).
      let aprovado = false;
      if (p.gatewayProvider === 'pagseguro') {
        const t = await this.resolvePagseguroToken(cfg.tenantId);
        if (t) aprovado = (await consultarPagamentoPagBank(t, p.gatewayPaymentId)).status === 'paid';
      } else if (p.gatewayProvider === 'rede') {
        const c = await lerCredencialRede(this.db, cfg.tenantId);
        if (c) aprovado = (await consultarPagamentoRede(c, p.gatewayPaymentId)).status === 'paid';
      } else {
        const t = await this.resolveMpToken(cfg.tenantId);
        if (t) aprovado = (await consultarPagamentoMP(t, p.gatewayPaymentId)).status === 'approved';
      }
      if (aprovado) {
        await this.aprovarPagamento(cfg.tenantId, p.id);
        // A resposta é o que FICOU gravado, relido depois da confirmação (FIN-R2-18, auditoria do Financeiro, 29/11/2026): com o
        // aviso do provedor confirmando o mesmo sinal no meio desta consulta, a aprovação daqui voltava "nada" e a resposta dizia
        // "pago, aprovado e confirmado" — o pedido estava com o sinal pago, R$ 70 a pagar e ainda 'novo' (aceite manual).
        return await this.pagamentoGravado(p.id);
      }
    } catch {
      /* consulta ao gateway falhou; segue aguardando */
    }
    // O provedor disse "pendente" (ou não respondeu), mas o aviso dele pode ter gravado o pagamento enquanto esta consulta
    // esperava (FIN-R2-18, rodada 3 do Financeiro, 29/11/2026): a resposta é SEMPRE o estado gravado, relido agora — antes
    // devolvia o "aguardando" lido no começo.
    return await this.pagamentoGravado(p.id);
  }

  /** O pagamento do pedido como está gravado (a resposta da consulta pública depois de confirmar). */
  private async pagamentoGravado(pedidoId: string) {
    const [g] = await this.db
      .select({
        pago: pedidoExterno.pago,
        statusPagamento: pedidoExterno.statusPagamento,
        status: pedidoExterno.status,
        sinalStatus: pedidoExterno.sinalStatus,
      })
      .from(pedidoExterno)
      .where(eq(pedidoExterno.id, pedidoId));
    return {
      pago: !!g?.pago,
      ...(g?.sinalStatus === 'pago' ? { sinalPago: true } : {}),
      statusPagamento: g?.statusPagamento ?? null,
      status: g?.status ?? null,
    };
  }

  // Webhook do Mercado Pago: confirma o pagamento. Descobre o tenant pelo pedido
  // correlacionado (gateway_payment_id) e consulta o status real no MP.
  async webhookMercadoPago(paymentId: string, xSignature?: string, xRequestId?: string) {
    if (!paymentId) return { ok: true, ignorado: true };
    // Correlaciona primeiro: o webhook chega só com o paymentId; o tenant (e a
    // assinatura secreta DELE) só é conhecido pelo pedido. Payment desconhecido =
    // ignora sem precisar de segredo.
    const [p] = await this.db
      .select({ id: pedidoExterno.id, tenantId: pedidoExterno.tenantId, pago: pedidoExterno.pago })
      .from(pedidoExterno)
      .where(eq(pedidoExterno.gatewayPaymentId, String(paymentId)));
    if (!p) return { ok: true, naoCorrelacionado: true };
    if (p.pago) return { ok: true, jaPago: true };
    // Defesa em profundidade: se ESTA loja cadastrou a assinatura secreta do webhook
    // (Integrações → Mercado Pago), rejeita corpo sem assinatura válida. Sem segredo
    // cadastrado, mantém o comportamento atual — a re-consulta ao gateway é a proteção.
    const webhookSecret = await this.resolveMpWebhookSecret(p.tenantId);
    if (webhookSecret && !assinaturaWebhookMPOk(xSignature, xRequestId, paymentId, webhookSecret)) {
      this.logger.warn(`Webhook MP com assinatura inválida (payment ${paymentId}) — ignorado.`);
      return { ok: true, assinaturaInvalida: true };
    }
    const mpToken = await this.resolveMpToken(p.tenantId);
    if (!mpToken) return { ok: true, semToken: true };
    const st = await consultarPagamentoMP(mpToken, String(paymentId));
    if (st.status === 'approved') {
      await this.aprovarPagamento(p.tenantId, p.id);
      return { ok: true, aprovado: true };
    }
    return { ok: true, status: st.status };
  }

  // Webhook do PagBank (Orders): correlaciona pelo gateway_payment_id (= id do pedido
  // PagBank) e RE-CONSULTA o pedido na API ('PAID' = aprovado). Não confia no corpo.
  async webhookPagBank(orderId: string) {
    if (!orderId) return { ok: true, ignorado: true };
    const [p] = await this.db
      .select({ id: pedidoExterno.id, tenantId: pedidoExterno.tenantId, pago: pedidoExterno.pago })
      .from(pedidoExterno)
      .where(eq(pedidoExterno.gatewayPaymentId, String(orderId)));
    if (!p) return { ok: true, naoCorrelacionado: true };
    if (p.pago) return { ok: true, jaPago: true };
    const token = await this.resolvePagseguroToken(p.tenantId);
    if (!token) return { ok: true, semToken: true };
    const st = await consultarPagamentoPagBank(token, String(orderId));
    if (st.status === 'paid') {
      await this.aprovarPagamento(p.tenantId, p.id);
      return { ok: true, aprovado: true };
    }
    return { ok: true, status: st.status };
  }

  /**
   * O estorno TOTAL de um pagamento online, pelo gateway que o recebeu (mig 372 — o cancelamento do pedido pago por Pix;
   * quem chama é a rotina `estorno-pix.service.ts`, só na nuvem). Sem valor = o gateway devolve o pagamento inteiro.
   * Lança em falha (sem token, recusa do gateway): quem chama conta a tentativa e, na última, avisa a loja.
   */
  async reembolsarPagamentoTotal(
    tenantId: string,
    provedor: string,
    paymentId: string,
    /**
     * O que já voltou por devoluções PARCIAIS conferidas (o item tirado do pedido pago — mig 557, EP-7). Só a Rede usa: ela não diz
     * quanto já voltou, e o estorno total pede o resto. O Mercado Pago e o PagBank leem o devolvido no próprio pagamento.
     */
    jaDevolvido = 0,
  ): Promise<{ id: string; status: string; situacao: 'feito' | 'processando'; total?: number | null; devolvido?: number | null }> {
    // `situacao` (FIN-R3-04, rodada 3 do Financeiro, 29/11/2026): o estorno saiu de vez ('feito') ou ficou EM PROCESSAMENTO no
    // provedor ('processando' — a Rede responde 360, o Mercado Pago `in_process`): quem chama guarda o protocolo (`id`) e confirma
    // depois por `conferirEstorno`. Antes os dois viravam "feito". Recusa definitiva do provedor lança (conta como falha).
    if (!paymentId) throw new Error('o pedido não tem o id do pagamento');
    if (provedor === 'pagseguro') {
      const t = await this.resolvePagseguroToken(tenantId);
      if (!t) throw new Error('sem o token do PagBank');
      // A doc do PagBank mostra a devolução total respondendo a cobrança CANCELED; a resposta sem isso (nem o valor inteiro em
      // `amount.summary.refunded`) fica 'processando' e se confere pela consulta do pedido (`pagbank.ts`).
      return reembolsarPagamentoPagBank(t, paymentId);
    }
    if (provedor === 'rede') {
      const c = await lerCredencialRede(this.db, tenantId);
      if (!c) throw new Error('sem a credencial da Rede');
      const r = await reembolsarPagamentoRede(c, paymentId, undefined, jaDevolvido);
      return { ...r, situacao: r.status === 'processing' ? 'processando' : 'feito' };
    }
    if (provedor === 'mercadopago') {
      const t = await this.resolveMpToken(tenantId);
      if (!t) throw new Error('sem o token do Mercado Pago');
      // O valor cheio explícito e a conferência do quanto voltou (ERR-472: o corpo vazio devolveu o valor sem a tarifa).
      const r = await estornarTudoMP(t, paymentId);
      const s = situacaoDoEstornoMP(r.status);
      if (s === 'negado') throw new Error(`Mercado Pago recusou o estorno (${r.status})`);
      return { ...r, situacao: s };
    }
    throw new Error(`gateway desconhecido: ${provedor}`);
  }

  /**
   * O DESFECHO de um estorno que ficou em processamento no provedor (FIN-R3-04), pelo protocolo que ele devolveu: 'feito' (o
   * dinheiro voltou), 'negado' (o provedor recusou — a rotina pede de novo ou avisa a loja) ou 'processando' (ainda não se sabe).
   * Lança em falha da consulta — a rotina confere de novo na volta seguinte.
   */
  /**
   * O pagamento JÁ voltou ao cliente por inteiro? (FIN-R5-04, rodada 5) A consulta de novo ANTES de mandar a loja devolver à mão: a
   * resposta do pedido de estorno pode ter se perdido com o provedor já tendo devolvido. `feito` com o valor que ele informa
   * (`null` = não informa). Lança quando não dá para saber agora (o provedor fora do ar) — quem chama NÃO conclui "falhou" por isso.
   */
  async estornoJaFeito(tenantId: string, provedor: string, paymentId: string): Promise<{ feito: boolean; devolvido: number | null }> {
    if (!paymentId) return { feito: false, devolvido: null };
    if (provedor === 'pagseguro') {
      const t = await this.resolvePagseguroToken(tenantId);
      if (!t) throw new Error('sem o token do PagBank');
      const r = await situacaoDaDevolucaoPagBank(t, paymentId);
      return { feito: r.situacao === 'feito', devolvido: r.devolvido };
    }
    if (provedor === 'mercadopago') {
      const t = await this.resolveMpToken(tenantId);
      if (!t) throw new Error('sem o token do Mercado Pago');
      const v = await valoresDoPagamentoMP(t, paymentId);
      return { feito: v.total != null && v.devolvido >= v.total - 0.005, devolvido: v.devolvido };
    }
    if (provedor === 'rede') {
      const c = await lerCredencialRede(this.db, tenantId);
      if (!c) throw new Error('sem a credencial da Rede');
      // "Canceled" = devolvido por inteiro (a doc da Rede); o valor sai da consulta da devolução, que pede o refundId.
      return { feito: (await consultarPagamentoRede(c, paymentId)).status === 'canceled', devolvido: null };
    }
    throw new Error(`gateway desconhecido: ${provedor}`);
  }

  /**
   * QUANTO voltou de um estorno já feito (FIN-R4-04, rodada 5): repete só a LEITURA, nunca o estorno. `informa: false` = o provedor
   * não diz o valor (nada a conferir); lança quando o provedor está fora do ar agora (a rotina lê de novo depois).
   */
  async valorDevolvido(
    tenantId: string,
    provedor: string,
    paymentId: string,
    protocolo: string | null,
    /** Quando o estorno foi dado por feito: a divergência com o reembolso só se espera por PRAZO_DO_DESFECHO_DIAS a partir dele. */
    feitoEm: Date | string | null = null,
  ): Promise<{ informa: boolean; devolvido: number | null }> {
    if (provedor === 'mercadopago') {
      const t = await this.resolveMpToken(tenantId);
      if (!t) throw new Error('sem o token do Mercado Pago');
      const pagamento = (await valoresDoPagamentoMP(t, paymentId)).devolvido;
      // FIN-R4-04 (rodada 6): o pagamento conciliado com o reembolso que o protocolo confirmou. O pagamento que ainda não o mostra
      // (o Mercado Pago atualiza depois) não vira "voltou R$ 0": a leitura volta depois (lança). Divergência que passa de 3 dias do
      // "feito" vale o pagamento (o aviso da diferença sai) — a espera não esconde para sempre uma tarifa que ficou.
      if (protocolo) {
        const reembolso = await lerEstornoMP(t, paymentId, protocolo);
        const venceu = feitoEm != null && Date.now() - new Date(feitoEm).getTime() > PRAZO_DO_DESFECHO_DIAS * 86_400_000;
        if (reembolso.situacao === 'feito' && devolvidoConciliado(pagamento, reembolso.valor) == null && !venceu)
          throw new Error(`o pagamento ainda não mostra o reembolso de R$ ${Number(reembolso.valor).toFixed(2)} que o Mercado Pago confirmou`);
      }
      return { informa: true, devolvido: pagamento };
    }
    if (provedor === 'pagseguro') {
      const t = await this.resolvePagseguroToken(tenantId);
      if (!t) throw new Error('sem o token do PagBank');
      const r = await situacaoDaDevolucaoPagBank(t, paymentId);
      return r.devolvido != null ? { informa: true, devolvido: r.devolvido } : { informa: false, devolvido: null };
    }
    if (provedor === 'rede') {
      if (!protocolo) return { informa: false, devolvido: null };
      const c = await lerCredencialRede(this.db, tenantId);
      if (!c) throw new Error('sem a credencial da Rede');
      const r = await consultarDevolucaoRede(c, paymentId, protocolo);
      return r.valor != null ? { informa: true, devolvido: r.valor } : { informa: false, devolvido: null };
    }
    return { informa: false, devolvido: null };
  }

  async conferirEstorno(
    tenantId: string,
    provedor: string,
    paymentId: string,
    protocolo: string,
  ): Promise<{ situacao: 'feito' | 'processando' | 'negado'; devolvido: number | null }> {
    // Com o desfecho, QUANTO voltou de fato (FIN-R4-04, rodada 4: a confirmação pelo protocolo não comparava — R$ 9,50 de R$ 10
    // virava "feito" sem o aviso da diferença). `null` = o provedor não diz.
    if (provedor === 'rede') {
      const c = await lerCredencialRede(this.db, tenantId);
      if (!c) throw new Error('sem a credencial da Rede');
      const r = await consultarDevolucaoRede(c, paymentId, protocolo);
      return { situacao: r.status === 'done' ? 'feito' : r.status === 'denied' ? 'negado' : 'processando', devolvido: r.status === 'done' ? r.valor : null };
    }
    if (provedor === 'mercadopago') {
      const t = await this.resolveMpToken(tenantId);
      if (!t) throw new Error('sem o token do Mercado Pago');
      const reembolso = await lerEstornoMP(t, paymentId, protocolo);
      const situacao = reembolso.situacao;
      // O que voltou é o do PAGAMENTO (`transaction_amount_refunded`), como no estorno direto (ERR-472) — CONCILIADO com o reembolso
      // confirmado (FIN-R4-04, rodada 6): o pagamento que ainda mostra menos que o reembolso aprovado (zero, o Mercado Pago atualiza
      // depois) fica `null` — a conferência dos valores lê de novo, só a leitura, antes de qualquer aviso de diferença.
      const pagamento = situacao === 'feito' ? ((await valoresDoPagamentoMP(t, paymentId).catch(() => null))?.devolvido ?? null) : null;
      return { situacao, devolvido: situacao === 'feito' ? devolvidoConciliado(pagamento, reembolso.valor) : null };
    }
    if (provedor === 'pagseguro') {
      const t = await this.resolvePagseguroToken(tenantId);
      if (!t) throw new Error('sem o token do PagBank');
      return situacaoDaDevolucaoPagBank(t, paymentId);
    }
    throw new Error(`gateway desconhecido: ${provedor}`);
  }

  /**
   * A DEVOLUÇÃO PARCIAL do Pix (mig 557 — o item tirado do pedido pago; quem chama é a rotina `devolucao-pix.service.ts`, só na
   * nuvem): pede ao gateway que recebeu o pedido a devolução de `valor` (reais), SEMPRE com o valor explícito. O Mercado Pago leva a
   * chave de idempotência da devolução (`refund-<pagamento>-dev-<alteração>`: repetir não devolve duas vezes) e o cabeçalho que
   * devolve o reembolso em processamento com o id. `processando` = o protocolo fica e o desfecho se confere depois
   * (`conferirEstorno`). Recusa do gateway lança; a falha da Rede vem classificada (`GatewayError.ambiguo`).
   */
  async devolverParteDoPix(
    tenantId: string,
    provedor: string,
    paymentId: string,
    valor: number,
    chave: string,
  ): Promise<{ id: string; situacao: 'feito' | 'processando'; devolvido: number | null }> {
    if (!paymentId) throw new Error('o pedido não tem o id do pagamento');
    const v = Math.round(Number(valor) * 100) / 100;
    if (!(v > 0)) throw new Error('valor da devolução inválido');
    if (provedor === 'mercadopago') {
      const t = await this.resolveMpToken(tenantId);
      if (!t) throw new Error('sem o token do Mercado Pago');
      const r = await reembolsarPagamentoMP(t, paymentId, v, chave, true);
      const s = situacaoDoEstornoMP(r.status);
      if (s === 'negado') throw new Error(`Mercado Pago recusou a devolução (${r.status})`);
      return { id: r.id, situacao: s, devolvido: s === 'feito' ? r.valor : null };
    }
    if (provedor === 'pagseguro') {
      const t = await this.resolvePagseguroToken(tenantId);
      if (!t) throw new Error('sem o token do PagBank');
      // A parcial não muda a situação da cobrança (fica PAID): a resposta 2xx com o valor pedido é a devolução feita (a doc).
      const r = await reembolsarPagamentoPagBank(t, paymentId, v);
      return { id: r.id, situacao: 'feito', devolvido: null };
    }
    if (provedor === 'rede') {
      const c = await lerCredencialRede(this.db, tenantId);
      if (!c) throw new Error('sem a credencial da Rede');
      const r = await reembolsarPagamentoRede(c, paymentId, v);
      return { id: r.id, situacao: r.status === 'processing' ? 'processando' : 'feito', devolvido: null };
    }
    throw new Error(`gateway desconhecido: ${provedor}`);
  }

  /**
   * O valor pago e QUANTO já voltou do pagamento, lidos no próprio gateway (a devolução parcial confere antes de pedir — mig 557).
   * `null` = o gateway não informa (a Rede só diz o valor de cada devolução, pelo protocolo). Lança quando não responde agora.
   */
  async devolvidoDoPagamento(tenantId: string, provedor: string, paymentId: string): Promise<{ total: number | null; devolvido: number } | null> {
    if (!paymentId) return null;
    if (provedor === 'mercadopago') {
      const t = await this.resolveMpToken(tenantId);
      if (!t) throw new Error('sem o token do Mercado Pago');
      return valoresDoPagamentoMP(t, paymentId);
    }
    if (provedor === 'pagseguro') {
      const t = await this.resolvePagseguroToken(tenantId);
      if (!t) throw new Error('sem o token do PagBank');
      return valoresDaCobrancaPagBank(t, paymentId);
    }
    return null;
  }

  // ===== Pix AVULSO da loja (mig 373 — o Pix do adicional que o robô põe no pedido já pago) =====

  /**
   * Gera um Pix avulso pelos gateways da loja: primeiro o `preferido` (o que recebeu o pedido — o dinheiro cai na mesma
   * conta), depois os outros pela prioridade. A MESMA regra de ambiguidade do `pagarPedidoPublico`: estado ambíguo
   * (tempo esgotado, 5xx) tenta o mesmo gateway 1× com a mesma chave de idempotência e PARA (nunca dois Pix vivos); falha
   * definitiva (4xx: nada criado) passa ao próximo. Lança quando nenhum gerou. Só na nuvem (os gateways moram lá).
   */
  async cobrarPixAvulso(
    tenantId: string,
    a: { valor: number; descricao: string; nome?: string | null; telefone?: string | null; referencia: string; idempotencia: string; expiraEm: Date; preferido?: string | null },
  ): Promise<{ provider: 'mercadopago' | 'pagseguro' | 'rede'; id: string; copiaECola: string }> {
    const todos = await this.resolveGateways(tenantId);
    const gws = [...todos.filter((g) => g.provider === a.preferido), ...todos.filter((g) => g.provider !== a.preferido)];
    if (!gws.length) throw new Error('a loja não tem gateway de Pix ligado');
    const base = process.env.PUBLIC_API_URL || '';
    const email = a.telefone ? `cliente-${String(a.telefone).replace(/\D/g, '')}@dmsregem.com` : undefined;
    const criar = async (gw: GatewayPix) => {
      const rota = gw.provider === 'pagseguro' ? 'pagbank' : 'mercadopago';
      const notificationUrl = base && gw.provider !== 'rede' ? `${base}/api/v1/publico/cardapio/pagamento/${rota}/webhook` : undefined;
      const args = {
        valor: a.valor,
        descricao: a.descricao,
        nome: a.nome ?? undefined,
        email,
        referenciaExterna: a.referencia,
        notificationUrl,
        idempotencia: a.idempotencia,
        expiraEm: a.expiraEm,
      };
      const pix =
        gw.provider === 'pagseguro'
          ? await criarPixPagBank(gw.token, args)
          : gw.provider === 'rede'
            ? await criarPixRede(CardapioService.credRede(gw), args)
            : await criarPixMP(gw.token, args);
      if (!pix?.qrCode) throw new GatewayError(`${gw.provider} não devolveu o Pix copia e cola`, { ambiguo: false });
      return { provider: gw.provider, id: String(pix.id), copiaECola: String(pix.qrCode) };
    };
    const erros: string[] = [];
    for (const gw of gws) {
      try {
        return await criar(gw);
      } catch (e) {
        const motivo = e instanceof Error ? e.message : 'erro no gateway';
        this.logger.error(`PIX avulso ${gw.provider} falhou (${a.referencia}, tenant ${tenantId}): ${motivo}`);
        erros.push(`${gw.provider}: ${motivo}`);
        if (!(e instanceof GatewayError) || e.ambiguo) return await criar(gw); // a 2ª falha sobe: nada de outro gateway
      }
    }
    throw new Error(`não deu para gerar o Pix: ${erros.join(' | ')}`);
  }

  /** O Pix avulso foi pago? Pela consulta ao gateway que o gerou ('pago' | 'aguardando'). Lança se a consulta falhar. */
  async situacaoDoPixAvulso(tenantId: string, provedor: string, id: string): Promise<'pago' | 'aguardando'> {
    if (provedor === 'pagseguro') {
      const t = await this.resolvePagseguroToken(tenantId);
      if (!t) throw new Error('sem o token do PagBank');
      return (await consultarPagamentoPagBank(t, id)).status === 'paid' ? 'pago' : 'aguardando';
    }
    if (provedor === 'rede') {
      const c = await lerCredencialRede(this.db, tenantId);
      if (!c) throw new Error('sem a credencial da Rede');
      return (await consultarPagamentoRede(c, id)).status === 'paid' ? 'pago' : 'aguardando';
    }
    const t = await this.resolveMpToken(tenantId);
    if (!t) throw new Error('sem o token do Mercado Pago');
    return (await consultarPagamentoMP(t, id)).status === 'approved' ? 'pago' : 'aguardando';
  }

  /**
   * Cancela o Pix avulso que venceu: no Mercado Pago, o pagamento vira "cancelado" (não dá mais para pagar); o PagBank
   * vence sozinho pela validade do QR; a Rede não deixa cancelar (quem chama confere ainda por um tempo). Nunca lança.
   */
  async cancelarPixAvulso(tenantId: string, provedor: string, id: string): Promise<void> {
    if (provedor !== 'mercadopago') return;
    try {
      const t = await this.resolveMpToken(tenantId);
      if (t) await cancelarPagamentoMP(t, id);
    } catch (e) {
      this.logger.warn(`PIX avulso: o cancelamento no Mercado Pago falhou (${id}): ${e instanceof Error ? e.message : e}`);
    }
  }

  // ===== C14 P1b-2 (FP-3): o Pix ainda não pago vira pagamento NA ENTREGA =====

  /**
   * O pedido do cardápio no Pix AINDA NÃO PAGO vira pagamento na entrega, sem cobrança em dobro (FP-3 do
   * `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026):
   *  1. o Pix do pedido é CANCELADO no banco, e a troca só segue com o banco dizendo "cancelado" — consultado DEPOIS de cancelar
   *     (o cancelamento do Mercado Pago não diz se deu certo). O Pix que caiu antes vale: o pedido é aprovado como pago. O PagBank e
   *     a Rede não deixam cancelar: recusa (`PIX_SEM_CANCELAR`) — o Pix antigo pago depois cobraria em dobro;
   *  2. com o pedido ainda "novo", "aguardando" e não pago (gravação condicional — o aviso do Pix e o prazo dos 10 minutos podem
   *     chegar no meio), grava a forma da porta pela MESMA conta da alteração (`pagamentoNaPorta`, contra o total inteiro) e o
   *     pagamento "na entrega";
   *  3. o pedido vai à loja pelo mesmo caminho do Pix pago (`aoConfirmarPagamento`: o aceite automático; com o servidor da loja
   *     ligado, ele aceita — o pedido "novo" não tocado desce com a forma nova).
   * O prazo dos 10 minutos (`expirarPixNaoPagos`) olha só o "aguardando": o pedido trocado sai dele.
   */
  async trocarPixPelaEntrega(
    tenantId: string,
    pedidoId: string,
    dto: { parcelas: unknown },
  ): Promise<
    | { situacao: 'trocada'; de: string; para: string; maquininha: boolean }
    | { situacao: 'ja_pago' | 'cancelado' | 'sem_resposta' }
  > {
    const pedidas = lerPagamentoDaAlteracao({ parcelas: dto?.parcelas });
    if (!pedidas?.length) throw new BadRequestException('Forma de pagamento: diga como o cliente vai pagar na entrega.');
    const ler = async () =>
      (await this.db.select().from(pedidoExterno).where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.tenantId, tenantId))))[0];
    const p: any = await ler();
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    if (p.pago || p.statusPagamento === 'aprovado') return { situacao: 'ja_pago' };
    if (p.status === 'cancelado') return { situacao: 'cancelado' };
    if (p.canal !== 'cardapio' || p.status !== 'novo' || p.statusPagamento !== 'aguardando' || (p.sinalStatus && p.sinalStatus !== 'nao'))
      throw new ConflictException({ statusCode: 409, code: 'PIX_NAO_AGUARDA', message: 'Este pedido não está esperando o Pix.' });
    // Quem só retira pagando antes (mig 629) não troca o Pix pelo balcão depois de pedir.
    if (p.tipo === 'retirada') {
      const naRetirada = await this.recusaDaRetirada({ tenantId, unidadeId: p.unidadeId ?? null }, p.clienteTelefone, { pagaAntes: false, provado: true, temPix: true });
      if (naRetirada) throw new ConflictException({ statusCode: 409, code: naRetirada.code, message: naRetirada.message });
    }

    // 1. O Pix no banco: sem cobrança gerada, nada a cancelar.
    if (p.gatewayPaymentId) {
      if (p.gatewayProvider !== 'mercadopago')
        throw new ConflictException({
          statusCode: 409,
          code: 'PIX_SEM_CANCELAR',
          message: 'O banco deste Pix não deixa cancelar a cobrança: a troca para pagar na entrega é com a equipe.',
        });
      const banco = await this.cancelarEConferirPixMP(tenantId, String(p.gatewayPaymentId));
      if (banco === 'pago') {
        await this.aprovarPagamento(tenantId, pedidoId);
        return { situacao: 'ja_pago' };
      }
      if (banco !== 'cancelado') return { situacao: 'sem_resposta' };
    }

    // 2. A forma da porta, contra o total inteiro (nada foi pago), e a gravação condicional.
    const conta = pagamentoNaPorta(
      { total: p.total, pagamentos: [], pago: false, pagoOnline: false, statusPagamento: 'na_entrega', formaPagamento: 'pix', trocoPara: null },
      pedidas,
      paraCentavos(Number(p.total)),
    );
    if (!conta.ok) throw new ConflictException({ statusCode: 409, code: conta.recusa.code, message: conta.recusa.message });
    const v = conta.valores;
    const [row] = await this.db
      .update(pedidoExterno)
      .set({ formaPagamento: v.formaPagamento, pagamentos: v.pagamentos, trocoPara: v.trocoPara, statusPagamento: 'na_entrega', updatedAt: new Date() })
      .where(
        and(
          eq(pedidoExterno.id, pedidoId),
          eq(pedidoExterno.tenantId, tenantId),
          eq(pedidoExterno.status, 'novo'),
          eq(pedidoExterno.statusPagamento, 'aguardando'),
          eq(pedidoExterno.pago, false),
        ),
      )
      .returning({ id: pedidoExterno.id });
    if (!row) {
      // O aviso do Pix ou o prazo dos 10 minutos chegaram no meio: vale o que está gravado.
      const agora: any = await ler();
      if (agora?.pago || agora?.statusPagamento === 'aprovado') return { situacao: 'ja_pago' };
      if (agora?.status === 'cancelado') return { situacao: 'cancelado' };
      throw new ConflictException({ statusCode: 409, code: 'PIX_NAO_AGUARDA', message: 'O pagamento deste pedido mudou: confira de novo.' });
    }
    await this.auditoria
      ?.registrar({
        tenantId,
        unidadeId: p.unidadeId ?? null,
        atorId: null,
        atorPerfil: null,
        tipo: 'delivery',
        acao: 'pix_trocado_pela_entrega',
        entidadeTipo: 'pedido_externo',
        entidadeId: pedidoId,
        detalhe: { pedido: p.numero ?? null, de: v.mudanca.de, para: v.mudanca.para, pixCancelado: !!p.gatewayPaymentId },
        origem: 'robo',
      })
      .catch((e: any) => this.logger.warn(`auditoria do Pix trocado pela entrega (pedido ${pedidoId}): ${e?.message ?? e}`));
    // 3. O pedido vai à loja, como o Pix pago.
    await this.aoConfirmarPagamento(tenantId, pedidoId);
    return { situacao: 'trocada', de: v.mudanca.de, para: v.mudanca.para, maquininha: v.mudanca.maquininha };
  }

  /**
   * Cancela o Pix do Mercado Pago e CONFERE pela consulta: 'pago' (aprovado antes de cancelar), 'cancelado' (não dá mais para
   * pagar) ou 'sem_resposta' (o banco não confirmou — nada muda). Nunca lança.
   */
  private async cancelarEConferirPixMP(tenantId: string, pagamentoId: string): Promise<'pago' | 'cancelado' | 'sem_resposta'> {
    const situacao = (s: string) => (s === 'approved' ? 'pago' : s === 'cancelled' || s === 'rejected' ? 'cancelado' : null);
    try {
      const t = await this.resolveMpToken(tenantId);
      if (!t) return 'sem_resposta';
      const antes = situacao((await consultarPagamentoMP(t, pagamentoId)).status);
      if (antes) return antes;
      await cancelarPagamentoMP(t, pagamentoId);
      return situacao((await consultarPagamentoMP(t, pagamentoId)).status) ?? 'sem_resposta';
    } catch (e) {
      this.logger.warn(`Pix trocado pela entrega: o Mercado Pago não confirmou (${pagamentoId}): ${e instanceof Error ? e.message : e}`);
      return 'sem_resposta';
    }
  }

  // ===== Reembolso do sinal (S3) =====

  // Estorna o sinal PAGO de uma encomenda cancelada. Idempotente pelo status:
  // só age quando sinal_status='pago'. Sucesso → 'reembolsado'; falha do gateway
  // (ou sem token) → 'reembolso_pendente' (fallback manual do lojista).
  async reembolsarSinal(tenantId: string, pedidoId: string): Promise<{ ok: boolean; manual?: boolean; fila?: boolean }> {
    // Na NUVEM, o sinal pago da encomenda CANCELADA vai para a fila durável do estorno (`common/fila-do-sinal.ts`, a família
    // do FIN-R3-03): a rotina devolve, com as tentativas e o caso urgente. O pedido ao provedor daqui (abaixo) fica para o
    // que não entra na fila (o servidor da loja, gateway sem Pix, pedido não cancelado).
    const [atual] = await this.db
      .select({
        status: pedidoExterno.status,
        sinalStatus: pedidoExterno.sinalStatus,
        gatewayPaymentId: pedidoExterno.gatewayPaymentId,
        gatewayProvider: pedidoExterno.gatewayProvider,
      })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.tenantId, tenantId)));
    if (!atual) return { ok: false };
    if (atual.status === 'cancelado' && temSinalNaFila(atual) && (await sinalParaAFilaDoEstorno(this.db, pedidoId))) return { ok: false, fila: true };
    // RESERVA o estorno numa gravação condicional (CAR-B-04 da revisão de 25/11/2026): só quem tira o sinal de 'pago' segue para o
    // provedor. Antes a leitura era solta — o cancelamento do cliente e a aprovação tardia do Pix podiam ler 'pago' juntos e
    // devolver o sinal DUAS vezes. Enquanto o provedor responde, o sinal fica 'reembolso_pendente' (o mesmo estado da falha:
    // se o processo cair no meio, o lojista vê o estorno a conferir).
    const [p] = await this.db
      .update(pedidoExterno)
      .set({ sinalStatus: 'reembolso_pendente' })
      .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.sinalStatus, 'pago')))
      .returning({
        sinalValor: pedidoExterno.sinalValor,
        gatewayPaymentId: pedidoExterno.gatewayPaymentId,
        gatewayProvider: pedidoExterno.gatewayProvider,
      });
    if (!p) return { ok: false };
    const valor = p.sinalValor != null ? Number(p.sinalValor) : undefined;
    try {
      if (!p.gatewayPaymentId) throw new Error('sem id de pagamento do sinal');
      if (p.gatewayProvider === 'pagseguro') {
        const t = await this.resolvePagseguroToken(tenantId);
        if (!t) throw new Error('sem token PagBank');
        await reembolsarPagamentoPagBank(t, p.gatewayPaymentId, valor);
      } else if (p.gatewayProvider === 'rede') {
        const c = await lerCredencialRede(this.db, tenantId);
        if (!c) throw new Error('sem credencial da Rede');
        await reembolsarPagamentoRede(c, p.gatewayPaymentId, valor);
      } else {
        const t = await this.resolveMpToken(tenantId);
        if (!t) throw new Error('sem token Mercado Pago');
        await reembolsarPagamentoMP(t, p.gatewayPaymentId, valor);
      }
      await this.db
        .update(pedidoExterno)
        .set({ sinalStatus: 'reembolsado' })
        .where(eq(pedidoExterno.id, pedidoId));
      return { ok: true };
    } catch (e) {
      // Fallback manual: o sinal já está 'reembolso_pendente' (a reserva acima); leva a falha para a distribuição.
      this.logger.error(
        `Reembolso do sinal falhou (pedido ${pedidoId}, tenant ${tenantId}): ${e instanceof Error ? e.message : e}`,
      );
      return { ok: false, manual: true };
    }
  }

  // Cancelamento da loja (delivery.cancelar) dispara este evento → estorna o sinal.
  @OnEvent('encomenda.sinal.reembolsar')
  async onReembolsarSinal(payload: { tenantId: string; pedidoId: string }) {
    if (!payload?.tenantId || !payload?.pedidoId) return;
    await this.reembolsarSinal(payload.tenantId, payload.pedidoId).catch(() => {});
  }

  // Público: o CLIENTE cancela a própria encomenda. Com sinal pago, só dentro do
  // prazo (cancelavel_ate) e com estorno; fora do prazo, bloqueia (sinal não volta).
  // Prova de dono: `clienteToken` (assinado) casando o cliente do pedido; na falta,
  // o `ref` (client_ref). Sem prova → 404 (não vaza/permite cancelar de terceiros).
  async cancelarEncomendaPublico(
    token: string,
    pedidoId: string,
    clienteToken?: string,
    ref?: string,
  ) {
    const cfg = await this.resolver(token);
    const [p] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.tenantId, cfg.tenantId)));
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    // Autorização: cliente do token bate com o dono do pedido, OU o client_ref bate.
    const cli = verificarCliente(clienteToken);
    const donoPorToken = !!(cli && cli.tenant === cfg.tenantId && p.clienteId && cli.cli === p.clienteId);
    const donoPorRef = !!(ref && p.clientRef && ref === p.clientRef);
    if (!donoPorToken && !donoPorRef)
      throw new NotFoundException('Pedido não encontrado.');
    if (p.status === 'cancelado') return { ok: true, jaCancelado: true };
    if (p.status === 'concluido')
      throw new BadRequestException('Pedido já concluído não pode ser cancelado.');
    if (!p.agendamento)
      throw new BadRequestException('Só encomendas podem ser canceladas por aqui.');
    // O pedido AGENDADO (mig 455, G6): o cliente cancela sozinho só até o preparo começar; depois, só a equipe. O Pix pago
    // volta sozinho no cancelamento (o estorno automático do pedido pago inteiro).
    const ag = this.situacaoDoAgendado(cfg, p);
    if (ag && !ag.podeMudar)
      throw new BadRequestException('O pedido já está sendo preparado: o cancelamento é com a loja. Fale com a gente pelo WhatsApp.');
    const temSinalPago = p.sinalStatus === 'pago';
    if (temSinalPago && p.cancelavelAte && Date.now() > new Date(p.cancelavelAte).getTime())
      throw new BadRequestException(
        'O prazo para cancelar com reembolso já passou. Fale com a loja.',
      );
    // Cancela PRIMEIRO: na nuvem, a transação do cancelamento põe o sinal pago na fila durável do estorno (família do FIN-R3-03,
    // rodada 3 do Financeiro — antes a devolução era pedida ao provedor aqui, antes de cancelar, sem nada gravado: o processo
    // que caía no meio perdia o estorno).
    await this.delivery.cancelarSistema(cfg.tenantId, pedidoId, 'Cancelado pelo cliente (encomenda)');
    // O sinal relido depois de cancelar: o que ficou 'pago' (o servidor da loja, gateway sem fila, ou o Pix aprovado ENQUANTO o
    // cancelamento corria — CAR-B-04) segue por `reembolsarSinal`, que tenta a fila antes do pedido direto; a reserva garante
    // uma devolução só.
    const ler = async () =>
      (
        await this.db
          .select({ sinalStatus: pedidoExterno.sinalStatus })
          .from(pedidoExterno)
          .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.tenantId, cfg.tenantId)))
      )[0]?.sinalStatus ?? null;
    let sinal = await ler();
    if (sinal === 'pago') {
      await this.reembolsarSinal(cfg.tenantId, pedidoId);
      sinal = await ler();
    }
    return {
      ok: true,
      reembolso: sinal === 'reembolsado' ? 'estornado' : sinal === 'reembolso_pendente' || (temSinalPago && sinal === 'pago') ? 'estorno_pendente' : null,
    };
  }

  // ===== Notificações de encomenda via n8n (S4) =====

  private fmtDataBR(d: Date | string | null | undefined): string {
    if (!d) return '';
    return new Date(d).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  private brlTxt(n: any): string {
    return `R$ ${Number(n || 0).toFixed(2).replace('.', ',')}`;
  }

  // Aviso ao cliente (via webhook n8n → WhatsApp da loja) quando o SINAL é pago:
  // confirma a encomenda e informa o prazo de cancelamento com reembolso.
  private async avisarSinalPago(tenantId: string, pedidoId: string) {
    try {
      const [p] = await this.db
        .select({
          numero: pedidoExterno.numero,
          clienteNome: pedidoExterno.clienteNome,
          clienteTelefone: pedidoExterno.clienteTelefone,
          agendamento: pedidoExterno.agendamento,
          sinalValor: pedidoExterno.sinalValor,
          cancelavelAte: pedidoExterno.cancelavelAte,
          total: pedidoExterno.total,
        })
        .from(pedidoExterno)
        .where(eq(pedidoExterno.id, pedidoId));
      if (!p || !p.clienteTelefone) return;
      const data = this.fmtDataBR(p.agendamento);
      const prazo = this.fmtDataBR(p.cancelavelAte);
      const texto =
        `✅ Encomenda confirmada${data ? ` para ${data}` : ''}! Recebemos seu sinal de ${this.brlTxt(p.sinalValor)}.` +
        (prazo ? ` Você pode cancelar com reembolso até ${prazo}; depois disso o sinal não é reembolsado.` : '');
      await this.delivery.notificarN8n(tenantId, {
        evento: 'encomenda_sinal_pago',
        pedidoId,
        numero: p.numero,
        telefone: p.clienteTelefone,
        cliente: p.clienteNome,
        agendamento: p.agendamento ? new Date(p.agendamento).toISOString() : null,
        sinalValor: p.sinalValor != null ? Number(p.sinalValor) : null,
        cancelavelAte: p.cancelavelAte ? new Date(p.cancelavelAte).toISOString() : null,
        total: Number(p.total),
        texto,
      });
    } catch {
      /* aviso nunca quebra o fluxo */
    }
  }

  // Lembrete de prazo de cancelamento (S4): avisa o cliente quando faltam <= 6h para
  // o `cancelavel_ate` de uma encomenda com sinal PAGO. Idempotente por
  // `avisado_cancelamento_em`. Roda só na nuvem (instância única, sem lock).
  @Cron('*/15 * * * *')
  async lembrarCancelamentoEncomenda() {
    if (ehEdge()) return;
    const agora = new Date();
    const limite = new Date(agora.getTime() + 6 * 3600 * 1000);
    const rows = await this.db
      .select({
        id: pedidoExterno.id,
        tenantId: pedidoExterno.tenantId,
        numero: pedidoExterno.numero,
        clienteNome: pedidoExterno.clienteNome,
        clienteTelefone: pedidoExterno.clienteTelefone,
        agendamento: pedidoExterno.agendamento,
        cancelavelAte: pedidoExterno.cancelavelAte,
        status: pedidoExterno.status,
      })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.sinalStatus, 'pago'),
          isNull(pedidoExterno.avisadoCancelamentoEm),
          gte(pedidoExterno.cancelavelAte, agora),
          lt(pedidoExterno.cancelavelAte, limite),
        ),
      );
    for (const p of rows) {
      // Marca como avisado ANTES (evita reenvio se o webhook demorar/repetir a rodada).
      await this.db
        .update(pedidoExterno)
        .set({ avisadoCancelamentoEm: new Date() })
        .where(eq(pedidoExterno.id, p.id));
      if (p.status === 'cancelado' || p.status === 'concluido' || !p.clienteTelefone) continue;
      const data = this.fmtDataBR(p.agendamento);
      const prazo = this.fmtDataBR(p.cancelavelAte);
      const texto =
        `⏰ Lembrete: sua encomenda${data ? ` de ${data}` : ''}. O prazo para cancelar com reembolso é ${prazo}. ` +
        `Depois disso o sinal não é reembolsável e o pedido não pode ser cancelado.`;
      await this.delivery.notificarN8n(p.tenantId, {
        evento: 'encomenda_lembrete_cancelamento',
        pedidoId: p.id,
        numero: p.numero,
        telefone: p.clienteTelefone,
        cliente: p.clienteNome,
        agendamento: p.agendamento ? new Date(p.agendamento).toISOString() : null,
        cancelavelAte: p.cancelavelAte ? new Date(p.cancelavelAte).toISOString() : null,
        texto,
      });
    }
  }

  // ===== Recorrência leve de encomenda (S5, mig 190) =====

  // Gera a ocorrência de cada recorrência ativa `antecedencia_dias` à frente,
  // reaproveitando o receberPedido (preço + sinal + cliente). Manda o LINK do sinal
  // por WhatsApp (n8n). Idempotente por (recorrencia_id, data). Só na nuvem.
  // `soDaEmpresa`: só no teste (V32 — a spec roda só a empresa dela no banco dividido do CI); a rotina chama sem nada.
  @Cron('40 5 * * *')
  async gerarEncomendasRecorrentes(soDaEmpresa?: string) {
    if (ehEdge()) return;
    const recs = await this.db
      .select()
      .from(encomendaRecorrencia)
      .where(
        and(eq(encomendaRecorrencia.status, 'ativa'), soDaEmpresa ? eq(encomendaRecorrencia.tenantId, soDaEmpresa) : undefined),
      );
    for (const rec of recs) {
      try {
        const antec = Math.max(0, Number(rec.antecedenciaDias) || 2);
        const alvo = new Date();
        alvo.setDate(alvo.getDate() + antec);
        const alvoISO = alvo.toISOString().slice(0, 10);
        const dias = Array.isArray(rec.dias) ? (rec.dias as any[]).map(Number) : [];
        if (!dias.includes(alvo.getDay())) continue;
        if (rec.inicio && alvoISO < String(rec.inicio)) continue;
        if (rec.fim && alvoISO > String(rec.fim)) continue;
        // Já gerada para esta data? (idempotência)
        const ex: any = await this.db.execute(sql`
          select 1 from pedido_externo
          where recorrencia_id = ${rec.id}
            and (agendamento at time zone 'America/Sao_Paulo')::date = ${alvoISO}::date
            and status <> 'cancelado' limit 1`);
        if ((ex.rows ?? ex).length) continue;
        const [cfgRow] = await this.db
          .select({ token: cardapioConfig.token })
          .from(cardapioConfig)
          .where(eq(cardapioConfig.tenantId, rec.tenantId))
          .limit(1);
        if (!cfgRow?.token) continue;
        let clienteNome: string | null = null;
        let clienteTel: string | null = null;
        let clienteToken: string | undefined;
        if (rec.clienteId) {
          const [cli] = await this.db
            .select({ nome: cliente.nome, telefone: cliente.telefone })
            .from(cliente)
            .where(eq(cliente.id, rec.clienteId));
          clienteNome = cli?.nome ?? null;
          clienteTel = cli?.telefone ?? null;
          clienteToken = assinarCliente(rec.clienteId, rec.tenantId);
        }
        const end: any = rec.endereco ?? {};
        const dto: any = {
          _sistema: true,
          itens: rec.itens,
          tipo: rec.tipo,
          agendamento: `${alvoISO}T${rec.hora || '12:00'}`,
          cliente: clienteNome ?? undefined,
          telefone: clienteTel ?? undefined,
          clienteToken,
          formaPagamento: rec.formaPagamento ?? undefined,
          ...(rec.tipo === 'entrega'
            ? { rua: end.rua, numero: end.numero, referencia: end.referencia, bairroId: end.bairroId }
            : {}),
        };
        const r: any = await this.receberPedido(cfgRow.token, dto).catch((e) => {
          this.logger.error(`Recorrência ${rec.id}: falha ao gerar ${alvoISO}: ${e?.message ?? e}`);
          return null;
        });
        if (!r?.pedidoId) continue;
        await this.db
          .update(pedidoExterno)
          .set({ recorrenciaId: rec.id })
          .where(eq(pedidoExterno.id, r.pedidoId));
        // Exige sinal → gera o PIX e manda o LINK por WhatsApp (n8n).
        if (r.sinal?.status === 'pendente' && clienteTel) {
          try {
            const pay: any = await this.pagarPedidoPublico(cfgRow.token, r.pedidoId);
            const link = pay?.pix?.ticketUrl || pay?.pix?.qrCode || null;
            const data = this.fmtDataBR(dto.agendamento);
            const texto =
              `🔔 Sua encomenda recorrente de ${data} está reservada! Para confirmar, pague o sinal de ` +
              `${this.brlTxt(r.sinal.valor)}${link ? `: ${link}` : ' pelo app'}.`;
            await this.delivery.notificarN8n(rec.tenantId, {
              evento: 'encomenda_sinal_link',
              pedidoId: r.pedidoId,
              telefone: clienteTel,
              cliente: clienteNome,
              agendamento: dto.agendamento,
              sinalValor: r.sinal.valor,
              ticketUrl: link,
              texto,
            });
          } catch (e) {
            this.logger.error(`Recorrência ${rec.id}: falha ao cobrar sinal: ${e instanceof Error ? e.message : e}`);
          }
        }
      } catch (e) {
        this.logger.error(`Recorrência ${rec.id}: erro geral: ${e instanceof Error ? e.message : e}`);
      }
    }
  }

  // Público: recorrências do cliente (para listar/gerenciar no app do cardápio).
  async recorrenciasDoCliente(token: string, clienteToken?: string) {
    const cfg = await this.resolver(token);
    const cli = verificarCliente(clienteToken);
    if (!cli || cli.tenant !== cfg.tenantId) return [];
    const rows = await this.db
      .select()
      .from(encomendaRecorrencia)
      .where(and(eq(encomendaRecorrencia.tenantId, cfg.tenantId), eq(encomendaRecorrencia.clienteId, cli.cli)))
      .orderBy(desc(encomendaRecorrencia.createdAt));
    return rows
      .filter((r) => r.status !== 'cancelada')
      .map((r) => ({
        id: r.id,
        tipo: r.tipo,
        dias: r.dias,
        hora: r.hora,
        status: r.status,
        itens: Array.isArray(r.itens) ? (r.itens as any[]).length : 0,
        fim: r.fim,
      }));
  }

  // Público: cliente pausa/retoma/cancela a própria recorrência.
  async alterarRecorrenciaCliente(
    token: string,
    id: string,
    clienteToken: string | undefined,
    acao: 'pausar' | 'retomar' | 'cancelar',
  ) {
    const cfg = await this.resolver(token);
    const cli = verificarCliente(clienteToken);
    const [rec] = await this.db
      .select()
      .from(encomendaRecorrencia)
      .where(and(eq(encomendaRecorrencia.id, id), eq(encomendaRecorrencia.tenantId, cfg.tenantId)));
    if (!rec) throw new NotFoundException('Recorrência não encontrada.');
    if (!cli || cli.tenant !== cfg.tenantId || rec.clienteId !== cli.cli)
      throw new NotFoundException('Recorrência não encontrada.');
    const novo =
      acao === 'pausar' ? 'pausada' : acao === 'retomar' ? 'ativa' : acao === 'cancelar' ? 'cancelada' : rec.status;
    await this.db
      .update(encomendaRecorrencia)
      .set({ status: novo })
      .where(eq(encomendaRecorrencia.id, id));
    return { ok: true, status: novo };
  }

  // Pagamento aprovado no gateway (mock/verificar/webhook) → decide se foi o SINAL
  // (encomenda: confirma e deixa o restante p/ a entrega) ou o pagamento TOTAL.
  // Idempotente: sinal já pago não vira pagamento total. Sempre confirma o pedido.
  private async aprovarPagamento(
    tenantId: string,
    pedidoId: string,
  ): Promise<{ tipo: 'sinal' | 'total' | 'nada' }> {
    const [p] = await this.db
      .select({ sinalStatus: pedidoExterno.sinalStatus, pago: pedidoExterno.pago })
      .from(pedidoExterno)
      .where(eq(pedidoExterno.id, pedidoId));
    if (!p) return { tipo: 'nada' };
    // A cobrança de uma encomenda com sinal É o sinal: o pedido pago aqui é o Pix do sinal, nunca o total. Só o sinal 'pendente'
    // muda alguma coisa; nos outros estados (pago, reembolso_pendente, reembolsado, perdido) o aviso repetido do provedor não
    // faz nada (FIN-R2-17, auditoria do Financeiro, 29/11/2026: com o estorno do sinal falhando, o 2º aviso do mesmo Pix caía no
    // ramo do pagamento TOTAL e marcava pago=true — a consulta pública dizia "pedido pago" e o resto da encomenda sumia).
    if (p.sinalStatus && p.sinalStatus !== 'nao' && p.sinalStatus !== 'pendente') return { tipo: 'nada' };
    let tipo: 'sinal' | 'total';
    if (p.sinalStatus === 'pendente') {
      // ATÔMICO (R1): com o pedido TRAVADO, só o 1º caller que acha o sinal pendente o transita para pago. Fecha a corrida
      // webhook×polling → nunca confirma/aceita 2× (que gerava 2 comandas + baixa de estoque dobrada). E lê, na MESMA trava, a
      // situação do pedido (CAR-B-04 da revisão de 25/11/2026): o Pix que chega DEPOIS do cancelamento da encomenda era gravado
      // como pago, ia o aviso "Encomenda confirmada" e ninguém devolvia o dinheiro.
      // Sinal de 100% (FIN-R2-03): o Pix do sinal quita o pedido — `pago` junto, e a entrega não pede conferência nem põe o
      // total na gaveta. Em centavos.
      const situacao = await this.db.transaction(async (tx: any) => {
        const [atual] = await tx
          .select({ status: pedidoExterno.status, sinalStatus: pedidoExterno.sinalStatus, total: pedidoExterno.total, sinalValor: pedidoExterno.sinalValor })
          .from(pedidoExterno)
          .where(eq(pedidoExterno.id, pedidoId))
          .for('update');
        if (!atual || atual.sinalStatus !== 'pendente') return null; // outro caller já confirmou o sinal
        const quita = sinalCobreOTotal(Number(atual.total), atual.sinalValor != null ? Number(atual.sinalValor) : null);
        const pagoAgora = quita ? { pago: true, statusPagamento: 'aprovado' } : { statusPagamento: 'sinal_pago' };
        if (String(atual.status) === 'cancelado' && !ehServidorLocal()) {
          // A encomenda JÁ estava cancelada (FIN-R3-03, rodada 3 do Financeiro, 29/11/2026): o pedido de devolução fica gravado
          // NA MESMA transação da confirmação — a linha da fila `pedido_estorno` (mig 372, `pedido_id` único), que a rotina do
          // estorno do Pix devolve com as tentativas e o caso urgente dela, e o sinal já nasce 'reembolso_pendente'. Antes a
          // devolução era pedida DEPOIS do commit: o processo que caía entre os dois deixava o sinal 'pago' de uma encomenda
          // cancelada, sem estorno e sem aviso.
          await tx.update(pedidoExterno).set({ sinalStatus: 'reembolso_pendente', ...pagoAgora }).where(eq(pedidoExterno.id, pedidoId));
          const fila = await tx.execute(sql`
            insert into pedido_estorno (tenant_id, pedido_id, provedor, valor)
            select pe.tenant_id, pe.id, pe.gateway_provider, coalesce(pe.sinal_valor, pe.total)
              from pedido_externo pe
             where pe.id = ${pedidoId} and pe.gateway_payment_id is not null
               and pe.gateway_provider in (${sql.join(GATEWAYS_DO_PIX.map((g) => sql`${g}`), sql`, `)})
            on conflict (pedido_id) do nothing
            returning id`);
          return ((fila as any)?.rows ?? fila).length ? 'cancelado_na_fila' : 'cancelado_sem_gateway';
        }
        await tx
          .update(pedidoExterno)
          .set({ sinalStatus: 'pago', ...pagoAgora })
          .where(eq(pedidoExterno.id, pedidoId));
        return String(atual.status);
      });
      if (situacao === null) return { tipo: 'nada' };
      if (situacao === 'cancelado_na_fila' || situacao === 'cancelado_sem_gateway') {
        // Sem gateway de Pix conhecido (o simulado) não há o que devolver pela fila: fica 'reembolso_pendente' (a conferir).
        this.logger.warn(`sinal aprovado depois do cancelamento (pedido ${pedidoId}): ${situacao === 'cancelado_na_fila' ? 'na fila do estorno' : 'estorno a conferir'}`);
        return { tipo: 'nada' };
      }
      if (situacao === 'cancelado') {
        // Servidor da loja (sem a fila, que é só da nuvem): o caminho de antes.
        // A encomenda já estava cancelada: o sinal recebido volta para o cliente (ou fica a conferir, se o provedor recusar).
        const r = await this.reembolsarSinal(tenantId, pedidoId);
        this.logger.warn(`sinal aprovado depois do cancelamento (pedido ${pedidoId}): ${r.ok ? 'devolvido' : 'estorno a conferir'}`);
        return { tipo: 'nada' };
      }
      tipo = 'sinal';
      // Confirma ao cliente por WhatsApp (n8n) — sinal pago + prazo de cancelamento.
      void this.avisarSinalPago(tenantId, pedidoId);
    } else if (!p.pago) {
      const upd = await this.db
        .update(pedidoExterno)
        .set({ pago: true, statusPagamento: 'aprovado' })
        .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.pago, false)))
        .returning({ id: pedidoExterno.id });
      if (!upd.length) return { tipo: 'nada' }; // outro caller já marcou pago
      tipo = 'total';
    } else {
      return { tipo: 'nada' };
    }
    await this.aoConfirmarPagamento(tenantId, pedidoId);
    return { tipo };
  }

  // Pagamento online confirmado → agora sim entra em produção (o pedido esperava em
  // 'novo'). Respeita autoKds e o modo edge (lá o edge processa o pedido já pago).
  private async aoConfirmarPagamento(tenantId: string, pedidoId: string) {
    try {
      const [row] = await this.db
        .select({ status: pedidoExterno.status, unidadeId: pedidoExterno.unidadeId })
        .from(pedidoExterno)
        .where(eq(pedidoExterno.id, pedidoId));
      if (!row || row.status !== 'novo') return; // já aceito/cancelado
      const [cfg] = await this.db
        .select({ autoKds: cardapioConfig.autoKds })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.tenantId, tenantId))
        .limit(1);
      if (cfg?.autoKds === false) return; // loja aceita manualmente
      if (!ehEdge() && (await this.lojaComEdgeAtivo(tenantId, row.unidadeId ?? null))) return; // edge processa
      await this.delivery.aceitar(tenantId, null, pedidoId);
    } catch {
      /* pagamento confirmado nunca falha por causa da produção */
    }
  }

  // A cada 2 min: cancela pedidos de pagamento ONLINE que passaram do prazo (10 min)
  // sem pagar — evita produção/desperdício. Só na NUVEM (onde os webhooks chegam) e
  // cancela também a cobrança no gateway (impede pagamento tardio).
  // Rede: ela não avisa sozinha nem deixa cancelar o QR — antes de cancelar, pergunta a ela (`prazo-pix-rede.ts`).
  // Mercado Pago e PagBank (ERR-454): o aviso deles pode nunca chegar — antes de cancelar, pergunta também
  // (`prazo-pix-provedor.ts`). Uma volta por vez: com o provedor lento, a volta passa dos 2 min e a seguinte cruzaria.
  private expirandoPix = false;
  @Cron('*/2 * * * *')
  async expirarPixNaoPagos() {
    if (ehEdge() || this.expirandoPix) return;
    this.expirandoPix = true;
    try {
      await this.expirarPixNaoPagosUmaVolta();
    } finally {
      this.expirandoPix = false;
    }
  }

  private async expirarPixNaoPagosUmaVolta() {
    const limite = new Date(Date.now() - 10 * 60 * 1000);
    const vencidos = await this.db
      .select({
        id: pedidoExterno.id,
        tenantId: pedidoExterno.tenantId,
        gatewayProvider: pedidoExterno.gatewayProvider,
        gatewayPaymentId: pedidoExterno.gatewayPaymentId,
        criadoEm: pedidoExterno.criadoEm,
      })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.status, 'novo'),
          eq(pedidoExterno.statusPagamento, 'aguardando'),
          lt(pedidoExterno.criadoEm, limite),
          // O Pix que é do CANAL (o automático do Cardápio Web — INT-R1-70) vence lá; aqui não se cancela (nem o "cancel" sai).
          notInArray(pedidoExterno.canal, [...CANAIS_COM_O_PAGAMENTO_NO_CANAL]),
        ),
      );
    for (const v of vencidos) {
      if (v.gatewayProvider === 'rede' && v.gatewayPaymentId) {
        const decisao = await this.prazoDoPixRede(v.tenantId, v.id, v.gatewayPaymentId, v.criadoEm);
        if (decisao !== 'cancelar') continue; // pago (aprovado agora) ou ainda esperando
      }
      if ((v.gatewayProvider === 'mercadopago' || v.gatewayProvider === 'pagseguro') && v.gatewayPaymentId) {
        const decisao = await this.prazoDoPixDoProvedor(v.tenantId, v.id, v.gatewayProvider, v.gatewayPaymentId, v.criadoEm);
        if (decisao !== 'cancelar') continue; // pago (aprovado agora) ou o provedor não respondeu (espera)
      }
      try {
        if (v.gatewayPaymentId && v.gatewayProvider === 'mercadopago') {
          const t = await this.resolveMpToken(v.tenantId);
          if (t) await cancelarPagamentoMP(t, v.gatewayPaymentId);
        }
      } catch {
        /* segue e cancela o pedido de qualquer forma */
      }
      // Só cancela o que AINDA espera o pagamento, conferido na gravação (FIN-R1-12): o aviso que aprova no meio vence.
      await this.delivery
        .cancelarSistema(v.tenantId, v.id, 'Pagamento PIX não recebido no prazo (10 min)', { soComPagamentoAguardando: true })
        .catch((e: any) => this.logger.warn(`prazo do Pix: o cancelamento do pedido ${v.id} falhou: ${e instanceof Error ? e.message : e}`));
    }
  }

  /** O PIX da Rede passou do prazo: pago → aprova; QR valendo ou Rede sem resposta → espera; senão cancela. Nunca lança. */
  private async prazoDoPixRede(tenantId: string, pedidoId: string, tid: string, criadoEm: Date): Promise<DecisaoDoPrazo> {
    let consulta: ConsultaPixRede | null = null;
    try {
      const c = await lerCredencialRede(this.db, tenantId);
      if (!c) return 'cancelar'; // a loja desligou a Rede: o QR vence sozinho
      consulta = await consultarPagamentoRede(c, tid);
    } catch (e) {
      this.logger.warn(`PIX rede: sem resposta no prazo do pedido ${pedidoId} (tenant ${tenantId}): ${e instanceof Error ? e.message : e}`);
    }
    const decisao = decidirPrazoPixRede(consulta, Date.now(), criadoEm);
    if (decisao === 'aprovar') {
      try {
        await this.aprovarPagamento(tenantId, pedidoId);
      } catch (e) {
        this.logger.error(`PIX rede: pago no prazo, mas a aprovação falhou (pedido ${pedidoId}): ${e instanceof Error ? e.message : e}`);
        return 'esperar'; // tenta de novo na próxima volta; nunca cancela um pago
      }
    }
    return decisao;
  }

  /**
   * O PIX do Mercado Pago ou do PagBank passou do prazo (ERR-454): pago → aprova; não pago → cancela; o provedor não
   * respondeu → espera (até 1 h do pedido). Loja sem o token não tem como perguntar: vale o prazo. Nunca lança.
   */
  private async prazoDoPixDoProvedor(
    tenantId: string,
    pedidoId: string,
    provedor: 'mercadopago' | 'pagseguro',
    pagamentoId: string,
    criadoEm: Date,
  ): Promise<DecisaoDoPrazo> {
    let pago: boolean | null = null;
    try {
      if (provedor === 'pagseguro') {
        const t = await this.resolvePagseguroToken(tenantId);
        if (!t) return 'cancelar';
        pago = (await consultarPagamentoPagBank(t, pagamentoId)).status === 'paid';
      } else {
        const t = await this.resolveMpToken(tenantId);
        if (!t) return 'cancelar';
        pago = (await consultarPagamentoMP(t, pagamentoId)).status === 'approved';
      }
    } catch (e) {
      this.logger.warn(`PIX ${provedor}: sem resposta no prazo do pedido ${pedidoId} (tenant ${tenantId}): ${e instanceof Error ? e.message : e}`);
    }
    const decisao = decidirPrazoPixDoProvedor(pago, Date.now(), criadoEm);
    if (decisao === 'aprovar') {
      try {
        await this.aprovarPagamento(tenantId, pedidoId);
        this.logger.warn(`PIX ${provedor}: pago no provedor e o aviso não tinha chegado — aprovado no prazo (pedido ${pedidoId}, tenant ${tenantId})`);
      } catch (e) {
        this.logger.error(`PIX ${provedor}: pago no prazo, mas a aprovação falhou (pedido ${pedidoId}): ${e instanceof Error ? e.message : e}`);
        return 'esperar'; // tenta de novo na próxima volta; nunca cancela um pago
      }
    }
    return decisao;
  }

  /** Lote da conferência de minuto do Mercado Pago e do PagBank (os mais novos primeiro). Estático para o teste. */
  static LOTE_PIX_PROVEDOR = 100;
  private conferindoPixProvedor = false;

  /**
   * A cada minuto (no segundo 30, fora do minuto da Rede), SÓ NA NUVEM: confere os PIX do Mercado Pago e do PagBank ainda
   * aguardando, dos últimos 15 min, e aprova os pagos (26/11/2026, ERR-627). O pedido feito pela CONVERSA do WhatsApp não
   * tem a página do pedido perguntando "já pagou?" a cada poucos segundos; sem o aviso do provedor (que pode nunca chegar —
   * ERR-454), o pedido de quem pagou só entrava quando o cliente mandava o comprovante ou no prazo de 10 min. O aviso do
   * provedor continua sendo o caminho principal; isto é a rede de segurança. Mesma aprovação de todos (`aprovarPagamento`,
   * idempotente e travada). Um pendente antigo não tranca a fila (V84): o lote é dos mais novos, e o prazo confere o resto.
   */
  @Cron('30 * * * * *')
  async conferirPixDoProvedor() {
    if (ehServidorLocal() || this.conferindoPixProvedor) return;
    this.conferindoPixProvedor = true;
    try {
      const desde = new Date(Date.now() - 15 * 60 * 1000);
      const lista = await this.db
        .select({ id: pedidoExterno.id, tenantId: pedidoExterno.tenantId, provedor: pedidoExterno.gatewayProvider, pid: pedidoExterno.gatewayPaymentId })
        .from(pedidoExterno)
        .where(
          and(
            eq(pedidoExterno.status, 'novo'),
            isNull(pedidoExterno.comandaId),
            eq(pedidoExterno.statusPagamento, 'aguardando'),
            inArray(pedidoExterno.gatewayProvider, ['mercadopago', 'pagseguro']),
            gte(pedidoExterno.criadoEm, desde),
          ),
        )
        .orderBy(desc(pedidoExterno.criadoEm))
        .limit(CardapioService.LOTE_PIX_PROVEDOR);
      // Uma leitura do token por empresa e provedor; consultas em grupos de 8 (cada uma com o tempo-limite do provedor).
      const tokens = new Map<string, Promise<string | null>>();
      const tokenDe = (tenantId: string, provedor: string) => {
        const k = `${tenantId}:${provedor}`;
        if (!tokens.has(k))
          tokens.set(k, (provedor === 'pagseguro' ? this.resolvePagseguroToken(tenantId) : this.resolveMpToken(tenantId)).then((t) => t || null).catch(() => null));
        return tokens.get(k)!;
      };
      const conferir = async (p: (typeof lista)[number]) => {
        try {
          if (!p.pid) return;
          const t = await tokenDe(p.tenantId, String(p.provedor));
          if (!t) return;
          const pago =
            p.provedor === 'pagseguro'
              ? (await consultarPagamentoPagBank(t, p.pid)).status === 'paid'
              : (await consultarPagamentoMP(t, p.pid)).status === 'approved';
          if (!pago) return;
          await this.aprovarPagamento(p.tenantId, p.id);
          this.logger.log(`PIX ${p.provedor}: pago no provedor sem o aviso dele — aprovado na conferência de minuto (pedido ${p.id})`);
        } catch (e) {
          this.logger.warn(`PIX ${p.provedor}: conferência do pedido ${p.id} falhou: ${e instanceof Error ? e.message : e}`);
        }
      };
      for (let i = 0; i < lista.length; i += 8) await Promise.all(lista.slice(i, i + 8).map(conferir));
    } catch (e) {
      this.logger.warn(`PIX do provedor: conferência de minuto falhou: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.conferindoPixProvedor = false;
    }
  }

  /** Lote da conferência de minuto (os mais novos primeiro). Estático para o teste da V84 usar um lote pequeno. */
  static LOTE_PIX_REDE = 200;
  private conferindoPixRede = false;

  // A cada minuto, SÓ NA NUVEM (o cardápio online cobra de lá e a credencial da Rede não vai para o servidor da
  // loja — V1): confere os PIX da Rede ainda aguardando e aprova os pagos. A Rede não avisa sozinha (o aviso dela
  // é cadastrado por telefone): sem isto, o pedido de quem pagou e fechou a página só entraria no prazo de 10 min.
  // Lote: os MAIS NOVOS dos últimos 15 min (usa o índice dos pedidos novos sem comanda). Um pendente antigo não
  // tranca a fila (V84) — o que ficar fora do lote o prazo confere de novo antes de cancelar (`expirarPixNaoPagos`).
  @Cron('* * * * *')
  async conferirPixRede() {
    if (ehServidorLocal() || this.conferindoPixRede) return;
    this.conferindoPixRede = true;
    try {
      const desde = new Date(Date.now() - 15 * 60 * 1000);
      const lista = await this.db
        .select({ id: pedidoExterno.id, tenantId: pedidoExterno.tenantId, tid: pedidoExterno.gatewayPaymentId })
        .from(pedidoExterno)
        .where(
          and(
            eq(pedidoExterno.status, 'novo'),
            isNull(pedidoExterno.comandaId),
            eq(pedidoExterno.statusPagamento, 'aguardando'),
            eq(pedidoExterno.gatewayProvider, 'rede'),
            gte(pedidoExterno.criadoEm, desde),
          ),
        )
        .orderBy(desc(pedidoExterno.criadoEm))
        .limit(CardapioService.LOTE_PIX_REDE);
      // Uma leitura da credencial por empresa; consultas em grupos de 8 (cada uma com tempo-limite próprio).
      const creds = new Map<string, Promise<CredencialRede | null>>();
      const credDe = (t: string) => {
        if (!creds.has(t)) creds.set(t, lerCredencialRede(this.db, t).catch(() => null));
        return creds.get(t)!;
      };
      const conferir = async (p: (typeof lista)[number]) => {
        try {
          const c = p.tid ? await credDe(p.tenantId) : null;
          if (!c || !p.tid) return;
          if ((await consultarPagamentoRede(c, p.tid)).status === 'paid') await this.aprovarPagamento(p.tenantId, p.id);
        } catch (e) {
          this.logger.warn(`PIX rede: conferência do pedido ${p.id} falhou: ${e instanceof Error ? e.message : e}`);
        }
      };
      for (let i = 0; i < lista.length; i += 8) await Promise.all(lista.slice(i, i + 8).map(conferir));
    } catch (e) {
      this.logger.warn(`PIX rede: conferência de minuto falhou: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.conferindoPixRede = false;
    }
  }

  // Resolve as opções escolhidas (por id) para UM produto. Preço SEMPRE do banco.
  // Valida no SERVIDOR (não confia no front):
  //   • a opção pertence a um grupo/etapa DESTE produto;
  //   • min/max/obrigatório de cada etapa são respeitados.
  // Opção INFORMATIVA (sem código PDV) entra como observação: não soma preço.
  // `lote` (DES-R1-08): o que o pedido inteiro já leu de uma vez (`loteDaPrecificacao`); sem ele — ou com o produto fora do
  // lote —, as leituras deste produto, como sempre.
  private async resolverOpcoes(tenantId: string, produtoId: string, opcaoIds: string[], lote?: LoteDaPrecificacao) {
    const doLote = lote?.etapas.get(produtoId);
    if (doLote) return this.conferirEscolhas(doLote, opcaoIds, async () => lote!.foraDeVenda);
    const etapas = (await this.etapasDosProdutos(tenantId, [produtoId])).get(produtoId)!;
    return this.conferirEscolhas(etapas, opcaoIds, (origens) => this.origensForaDeVenda(tenantId, origens));
  }

  // As leituras da precificação de TODAS as linhas do pedido de uma vez (DES-R1-08, auditoria de desempenho, rodada 1): a
  // variação, as etapas do produto, as opções das etapas, a regra de cada etapa e a opção de origem (esgotada/desativada) eram
  // relidas POR LINHA — 24 linhas = 120 consultas; agora até 5, restritas à empresa e aos ids do pedido. As conferências
  // continuam por linha, na mesma ordem e com as mesmas mensagens (`variacaoDaLinha` e `resolverOpcoes(…, lote)`).
  private async loteDaPrecificacao(
    tenantId: string,
    itens: { produtoId: string; variacaoId?: string | null; complementos?: string[] | null }[],
  ): Promise<LoteDaPrecificacao & { variacaoDaLinha: (produtoId: string, variacaoId: string | null | undefined) => Promise<any> }> {
    // Só o id no formato canônico entra no lote (as chaves dos mapas são o texto que o banco devolve); o resto lê sozinho.
    const canonico = (x: unknown): x is string =>
      typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
    const variacaoDaLinha = await this.vendas.variacoesDoPedido(this.db, tenantId, itens);
    const etapas = await this.etapasDosProdutos(tenantId, [...new Set(itens.map((i) => i.produtoId).filter(canonico))]);
    // A opção de origem só das escolhas que são de uma etapa do produto da linha (a opção de outro produto é recusada antes).
    const origens = new Set<string>();
    for (const it of itens) {
      const doProduto = etapas.get(it.produtoId);
      if (!doProduto || !Array.isArray(it.complementos)) continue;
      for (const id of it.complementos) {
        const o = doProduto.porId.get(id);
        if (o?.origemOpcaoId) origens.add(o.origemOpcaoId);
      }
    }
    return { variacaoDaLinha, etapas, foraDeVenda: await this.origensForaDeVenda(tenantId, [...origens]) };
  }

  // As etapas (grupos) de cada produto, as opções de cada etapa e a regra de cada etapa (o motor materializado é a fonte da
  // verdade). A opção só vale no produto da etapa dela. Um produto só: tudo o que veio é dele (a leitura de sempre, por igualdade).
  private async etapasDosProdutos(tenantId: string, produtoIds: string[]): Promise<Map<string, EtapasDoProduto>> {
    const out = new Map<string, EtapasDoProduto>(produtoIds.map((id) => [id, { grupos: [], porId: new Map(), regraDoGrupoId: new Map() }]));
    if (!produtoIds.length) return out;
    const umSo = produtoIds.length === 1;
    const grupos = await this.db
      .select({
        id: complementoGrupo.id,
        produtoId: complementoGrupo.produtoId,
        nome: complementoGrupo.nome,
        min: complementoGrupo.min,
        max: complementoGrupo.max,
        obrigatorio: complementoGrupo.obrigatorio,
        origemComplementoId: complementoGrupo.origemComplementoId,
      })
      .from(complementoGrupo)
      .where(
        and(
          eq(complementoGrupo.tenantId, tenantId),
          umSo ? eq(complementoGrupo.produtoId, produtoIds[0]) : inArray(complementoGrupo.produtoId, produtoIds),
          isNull(complementoGrupo.deletedAt),
        ),
      );
    const ops = grupos.length
      ? await this.db
          .select({
            id: complementoOpcao.id,
            grupoId: complementoOpcao.grupoId,
            nome: complementoOpcao.nome,
            precoDelta: complementoOpcao.precoDelta,
            codigoPdv: complementoOpcao.codigoPdv,
            origemOpcaoId: complementoOpcao.origemOpcaoId,
          })
          .from(complementoOpcao)
          .where(
            and(
              eq(complementoOpcao.tenantId, tenantId),
              inArray(
                complementoOpcao.grupoId,
                grupos.map((g) => g.id),
              ),
              isNull(complementoOpcao.deletedAt),
            ),
          )
      : [];

    // Regra por grupo: `complemento_grupo` não guarda `regra` — vem do complemento
    // reutilizável de origem (materializado). Sem origem, deriva do max.
    const origemIds = [...new Set(grupos.map((g) => g.origemComplementoId).filter(Boolean))] as string[];
    const compRegras = origemIds.length
      ? await this.db
          .select({ id: complemento.id, regra: complemento.regra })
          .from(complemento)
          .where(and(eq(complemento.tenantId, tenantId), inArray(complemento.id, origemIds)))
      : [];
    const regraPorOrigem = new Map(compRegras.map((c) => [c.id, c.regra]));
    // Cada etapa no produto dela, na ordem em que o banco devolveu (a mesma de antes, que lia produto a produto).
    const produtoDoGrupo = new Map<string, string>();
    for (const g of grupos) {
      const dono = umSo ? produtoIds[0] : (g.produtoId as string);
      const doProduto = out.get(dono);
      if (!doProduto) continue;
      produtoDoGrupo.set(g.id, dono);
      doProduto.grupos.push(g);
      doProduto.regraDoGrupoId.set(g.id, regraDaEtapa(g.origemComplementoId ? regraPorOrigem.get(g.origemComplementoId) : null, g.max));
    }
    for (const o of ops) out.get(produtoDoGrupo.get(o.grupoId) ?? '')?.porId.set(o.id, o);
    return out;
  }

  // As opções de origem fora de venda (esgotada, desativada, apagada ou pausada no Regem) entre as pedidas — a mesma leitura
  // do catálogo do totem (`opcao-fora-de-venda.ts`).
  private async origensForaDeVenda(tenantId: string, origemIds: string[]): Promise<Set<string>> {
    return origensForaDeVendaNoBanco(this.db, tenantId, origemIds);
  }

  // A conferência das escolhas de UMA linha sobre as etapas já lidas do produto dela (o que o `resolverOpcoes` sempre fez).
  private async conferirEscolhas(
    etapas: EtapasDoProduto,
    opcaoIds: string[],
    foraDeVenda: (origens: string[]) => Promise<Set<string>>,
  ) {
    // MANTÉM repetições: a mesma opção pode vir N vezes quando o grupo é
    // 'varias_com_repeticao' (ex.: 3× Bacon). Onde a regra não permite, a
    // quantidade é travada em 1 mais abaixo.
    const brutas = (opcaoIds ?? []).filter(Boolean);
    const distintas = [...new Set(brutas)];
    const { grupos, porId, regraDoGrupoId } = etapas;

    // 1) Pertencimento: toda opção escolhida tem de ser deste produto.
    const invalida = distintas.find((id) => !porId.has(id));
    if (invalida) throw new BadRequestException('Opção inválida para este produto.');

    // 1b) Adicional fora de venda (esgotado/desativado na opção de origem): a mesma regra do cardápio, que nem o mostra
    // (opcao-fora-de-venda.ts — V74). Um carrinho aberto antes de a loja marcar o esgotado cai aqui.
    const origensEscolhidas = [...new Set(distintas.map((id) => porId.get(id)?.origemOpcaoId).filter(Boolean))] as string[];
    if (origensEscolhidas.length) {
      const fora = await foraDeVenda(origensEscolhidas);
      const esgotada = distintas.map((id) => porId.get(id)).find((o) => o?.origemOpcaoId && fora.has(o.origemOpcaoId));
      if (esgotada) throw new BadRequestException(`O adicional "${esgotada.nome}" está esgotado agora. Tire do pedido para continuar.`);
    }

    // Quantidade por opção (conta repetições). Fora de 'varias_com_repeticao' a
    // quantidade é travada em 1 — repetição só vale onde a loja liberou.
    // 2) Obrigatoriedade por etapa (min/max = SOMA das quantidades no grupo), na ordem das etapas, com a mesma primeira
    //    mensagem. A conta é a de `common/adicionais` (`conferirEtapasDaLinha`): a mesma que a venda usa para baixar o estoque e
    //    a que o "Juntar a cópia ao original" usa para passar a encomenda recorrente ao original (V74).
    const { vezes: qtdPorOpcao, naoFecha } = conferirEtapasDaLinha(
      grupos.map((g) => ({ ...g, regra: regraDoGrupoId.get(g.id) })),
      brutas,
      (id) => porId.get(id)?.grupoId,
    );
    if (naoFecha?.tipo === 'minimo') {
      const { min, etapa } = naoFecha;
      throw new BadRequestException(`Escolha ${min === 1 ? 'uma opção' : `pelo menos ${min} opções`} em "${etapa.nome}".`);
    }
    if (naoFecha?.tipo === 'maximo') {
      throw new BadRequestException(`Escolha no máximo ${naoFecha.max} em "${naoFecha.etapa.nome}".`);
    }

    let precoDelta = 0;
    const labels: string[] = [];
    for (const [id, q] of qtdPorOpcao) {
      const o = porId.get(id)!;
      // Informativa (sem código PDV) não altera o preço.
      if ((o.codigoPdv ?? '').trim()) precoDelta += Number(o.precoDelta) * q;
      // Mesmo rótulo que o cupom reconhece na descrição do item (`descricaoTrazEscolhas`).
      labels.push(rotuloDaEscolha(o.nome, q));
    }
    return { precoDelta, labels };
  }

  // Recebe o pedido do cliente. Preço/complementos vêm SEMPRE do banco.
  // "Peça também": sugestões para o carrinho. Prioridade = manual (cadastro
  // vinculado aos produtos do carrinho); se não houver, cai no automático (mais
  // pedidos). Sempre exclui o que já está no carrinho e o indisponível.
  async pecaTambem(token: string, produtosCsv?: string, mesa?: string) {
    const cfg = await this.resolver(token);
    // O preço do canal desta abertura, a mesma régua do menu (mig 609): no QR da mesa, o do balcão.
    const canalDoPreco: CanalDoPreco = canalDoCardapio(cfg.modo, mesa);
    const carrinho = (produtosCsv ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    // O tirado de venda não é sugerido (`common/fora-de-venda.ts`).
    const foraDeVenda = await produtosForaDeVenda(this.db, cfg.tenantId, await lojaDoCanal(this.db, cfg.tenantId, cfg.unidadeId));
    // A bebida que saiu do cardápio digital também não; a que é só para retirar não se oferece, porque aqui não se sabe se o pedido é de entrega.
    const semBebida = canalDoPreco === 'cardapio' && (await regraDaBebidaAgora(this.db, cfg)) !== 'vende';
    const bebidas = semBebida ? [...(await lerBebidas(this.db, cfg.tenantId)).values()].filter((b) => b.eh === 'sim').map((b) => b.id) : [];
    const excluir = new Set([...carrinho, ...foraDeVenda, ...bebidas]);
    const disp = (p: any) => p.ativo !== false && p.disponivelCardapio !== false && !excluir.has(p.id);
    const mapProd = (p: any, variacoes: { precoVenda: unknown; precoCardapio: unknown }[]) => ({
      id: p.id,
      nome: p.nome,
      // O preço anunciado, a mesma régua do menu e do checkout: a promoção que vale (PROMO-R1-03/04) e, com variação ativa, o
      // menor preço dela, sem "de" (PROMO-R1-33) — no preço do canal (mig 609).
      ...precoAnunciadoNoCanal(canalDoPreco, p, variacoes),
      imagem: p.imagemRef ?? null,
    });
    const out: any[] = [];
    const vistos = new Set<string>();
    const add = (p: any) => {
      if (disp(p) && !vistos.has(p.id)) {
        vistos.add(p.id);
        out.push(p);
      }
    };

    // 1) Manual (cadastro) — prioridade.
    if (carrinho.length) {
      const rows = await this.db
        .select({
          id: produto.id,
          nome: produto.nome,
          precoVenda: produto.precoVenda,
          precoCardapio: produto.precoCardapio,
          precoPromocional: produto.precoPromocional,
          ativo: produto.ativo,
          disponivelCardapio: produto.disponivelCardapio,
          imagemRef: produto.imagemRef,
        })
        .from(produtoSugestao)
        .innerJoin(produto, eq(produto.id, produtoSugestao.sugeridoId))
        .where(and(eq(produtoSugestao.tenantId, cfg.tenantId), inArray(produtoSugestao.produtoId, carrinho)))
        .orderBy(produtoSugestao.ordem);
      for (const r of rows) add(r);
    }

    // 2) Automático (fallback): mais pedidos.
    if (!out.length) {
      const rank: any = await this.db.execute(sql`
        select ci.produto_id as id, count(*)::int as qtd
        from comanda_item ci join comanda c on c.id = ci.comanda_id
        where c.tenant_id = ${cfg.tenantId} and ci.produto_id is not null
        group by ci.produto_id order by qtd desc limit 30`);
      const ids = (rank.rows ?? rank).map((x: any) => x.id).filter((id: string) => id && !excluir.has(id));
      if (ids.length) {
        const prods = await this.db
          .select()
          .from(produto)
          .where(and(eq(produto.tenantId, cfg.tenantId), inArray(produto.id, ids)));
        const byId = new Map(prods.map((p: any) => [p.id, p]));
        for (const id of ids) {
          if (out.length >= 6) break;
          const p = byId.get(id);
          if (p) add(p);
        }
      }
    }
    const escolhidos = out.slice(0, 6);
    // As variações ativas dos escolhidos, numa leitura só (o preço anunciado — PROMO-R1-33).
    const variacoes = escolhidos.length
      ? await this.db
          .select({
            produtoId: produtoVariacao.produtoId,
            precoVenda: produtoVariacao.precoVenda,
            precoCardapio: produtoVariacao.precoCardapio,
          })
          .from(produtoVariacao)
          .where(
            and(
              eq(produtoVariacao.tenantId, cfg.tenantId),
              inArray(produtoVariacao.produtoId, escolhidos.map((p) => p.id)),
              eq(produtoVariacao.ativo, true),
              isNull(produtoVariacao.deletedAt),
            ),
          )
      : [];
    const precosPorProduto = new Map<string, { precoVenda: unknown; precoCardapio: unknown }[]>();
    for (const v of variacoes) precosPorProduto.set(v.produtoId, [...(precosPorProduto.get(v.produtoId) ?? []), v]);
    return escolhidos.map((p) => mapProd(p, precosPorProduto.get(p.id) ?? []));
  }

  // Resposta de um pedido já existente (replay idempotente por client_ref):
  // reconstrói o mesmo formato do fluxo normal a partir da linha gravada. A credencial de "Sua conta" só volta a quem
  // provou quem é — a credencial do MESMO cliente do pedido, ou o WhatsApp do robô (R3-H01, ERR-316/V79).
  private respostaPedido(
    cfg: { tenantId: string },
    row: typeof pedidoExterno.$inferSelect,
    quem: { clienteProvado?: string | null; telefoneVerificado?: boolean } = {},
  ) {
    const provado = !!row.clienteId && (quem.telefoneVerificado === true || (!!quem.clienteProvado && quem.clienteProvado === row.clienteId));
    return {
      ok: true,
      modo: row.tipo,
      pedidoId: row.id,
      displayId: row.displayId,
      total: Number(row.total),
      taxaEntrega: Number(row.taxaEntrega),
      desconto: Number(row.desconto),
      pagamentoOnline: row.statusPagamento === 'aguardando',
      orcamento: row.statusPagamento === 'orcamento',
      agendamento: row.agendamento ? new Date(row.agendamento).toISOString() : null,
      // Sinal da encomenda (mig 188): o front mostra "pague o sinal" + o prazo.
      sinal:
        row.sinalStatus && row.sinalStatus !== 'nao'
          ? {
              status: row.sinalStatus,
              valor: row.sinalValor != null ? Number(row.sinalValor) : null,
              pct: row.sinalPct != null ? Number(row.sinalPct) : null,
              cancelavelAte: row.cancelavelAte ? new Date(row.cancelavelAte).toISOString() : null,
            }
          : null,
      clienteToken: provado && row.clienteId ? assinarCliente(row.clienteId, cfg.tenantId) : undefined,
      reenvio: true, // sinaliza ao front que é o mesmo pedido (não duplicou)
    };
  }

  // A loja está operando em MODO LOCAL? = o servidor dela bateu nos últimos ~3 min. Usado pela
  // nuvem para adiar a materialização e deixar o servidor processar o pedido online localmente.
  // Fonte única (`common/edge-ativo.ts`: `edge_status`, uma linha por servidor a cada batida). Antes
  // lia só `edge_heartbeat`, que recebe UMA linha a cada 30 min desde o #537: ~27 de cada 30 min a
  // nuvem dava a loja por desligada e aceitava o pedido no lugar dela — sem via no papel (ERR-251).
  private async lojaComEdgeAtivo(tenantId: string, unidadeId: string | null): Promise<boolean> {
    return edgeAtivo(this.db, tenantId, unidadeId);
  }

  // As contas do pedido em três passos — o pedido do cardápio e o carrinho do robô (F3, 30/10/2026) chamam as
  // MESMAS, para o robô nunca dizer um preço ou uma taxa que o pedido depois não cobra (V74).

  /** Os produtos do pedido: recusa o que não está à venda no cardápio ou está sem estoque na loja. */
  /**
   * A variação é ESCOLHA OBRIGATÓRIA no produto que tem ao menos uma ativa — a mesma lista que o cardápio mostra (`menu`:
   * `ativo` e não excluída) e a mesma exigência da tela (`produto.tsx`: "Escolha uma opção"). Antes só a tela exigia: o
   * pedido montado fora dela (a chamada direta à rota pública, o carrinho antigo) fechava sem a variação e pagava o preço do
   * produto, que o cardápio nem anuncia quando há variação (PROMO-R1-33: o anunciado é o menor preço DELAS). Só no FECHAMENTO
   * (entrega, retirada e mesa): o carrinho do robô guarda a linha que ainda espera a escolha e se precifica no meio do caminho;
   * no fechamento do robô a recusa volta como a do item esgotado (o robô explica e o carrinho fica aberto).
   */
  async exigirVariacaoEscolhida(cfg: { tenantId: string }, itens: { produtoId: string; variacaoId?: string | null }[], porId: Map<string, any>) {
    const semVariacao = [...new Set(itens.filter((it) => !it.variacaoId).map((it) => it.produtoId))].filter((id) => porId.has(id));
    if (!semVariacao.length) return;
    const comVariacao = await this.db
      .selectDistinct({ produtoId: produtoVariacao.produtoId })
      .from(produtoVariacao)
      .where(
        and(
          eq(produtoVariacao.tenantId, cfg.tenantId),
          inArray(produtoVariacao.produtoId, semVariacao),
          eq(produtoVariacao.ativo, true),
          isNull(produtoVariacao.deletedAt),
        ),
      );
    const exige = new Set(comVariacao.map((v) => v.produtoId));
    for (const id of semVariacao)
      if (exige.has(id)) throw new BadRequestException(`Escolha uma opção de ${porId.get(id)?.nome ?? 'um item do pedido'}.`);
  }

  /** `o.tipo` = entrega ou retirada, quando já se sabe; `o.mesa` = o QR da mesa, que lança na comanda (a pessoa está na loja). */
  async conferirProdutosDoPedido(
    cfg: any,
    itens: { produtoId: string; complementos?: string[] | null }[],
    o: { tipo?: string | null; mesa?: boolean } = {},
  ) {
    // O item sem produto (ERR-1917): o "Peça de novo" punha na sacola o pedido do Anota AI, que não traz `produtoId`, e a lista
    // com `undefined` virava `in ()` — erro 500 no fechamento. A recusa vem antes de qualquer consulta.
    if (itens.some((i) => !ehUuid(i?.produtoId))) throw new BadRequestException(RECUSA_DO_ITEM_SEM_PRODUTO);
    const ids = [...new Set(itens.map((i) => i.produtoId))];
    const prods = await this.db
      .select({
        id: produto.id,
        nome: produto.nome,
        precoVenda: produto.precoVenda,
        precoCardapio: produto.precoCardapio, // o preço do cardápio digital (mig 609), que o fechamento cobra
        precoPromocional: produto.precoPromocional,
        ativo: produto.ativo,
        disponivelCardapio: produto.disponivelCardapio,
        pausadoEstoque: produto.pausadoEstoque,
        atacadoAtivo: produto.atacadoAtivo,
        categoriaId: produto.categoriaId,
        // Para a conta do esgotado de AGORA (EST-R2-07), os mesmos campos que o recálculo da pausa lê.
        tipo: produto.tipo,
        fichaId: produto.fichaId,
        itemId: produto.itemId,
        controlaEstoque: produto.controlaEstoque,
        permiteNegativo: produto.permiteNegativo,
      })
      .from(produto)
      // Produto EXCLUÍDO não entra (CAR-A-04 da revisão de 25/11/2026): a exclusão marca `deleted_at`, e o fechamento lia sem
      // esse filtro — o carrinho aberto antes da exclusão fechava o pedido com ele.
      .where(and(eq(produto.tenantId, cfg.tenantId), inArray(produto.id, ids), isNull(produto.deletedAt)));
    const porId = new Map(prods.map((p) => [p.id, p]));
    // Categoria FECHADA agora (desligada ou fora da janela, no horário da loja): o produto dela não fecha pedido — a mesma
    // decisão do menu (CAR-A-04). Antes só o menu escondia a categoria, e o carrinho que ficou aberto passava.
    // "Também aparece em" (mig 610, VC-4): o produto fecha pedido enquanto ALGUMA categoria dele está aberta — a regra do menu
    // (`ondeApareceAgora`). Lida aqui sem `catch`: sem ela não dá para decidir, e o pedido não passa calado.
    const extrasDoPedido = await categoriasExtrasDosProdutos(this.db, cfg.tenantId, prods.map((p) => p.id));
    const catIds = [
      ...new Set(prods.flatMap((p) => [p.categoriaId, ...(extrasDoPedido.get(p.id) ?? [])]).filter((c): c is string => !!c)),
    ];
    const cats = catIds.length
      ? await this.db
          .select({ id: categoriaProduto.id, ativo: categoriaProduto.ativo, disponibilidade: categoriaProduto.disponibilidade })
          .from(categoriaProduto)
          .where(and(eq(categoriaProduto.tenantId, cfg.tenantId), inArray(categoriaProduto.id, catIds), isNull(categoriaProduto.deletedAt)))
      : [];
    const categoriaFechada = new Set(cats.filter((c: any) => c.ativo === false || !categoriaDisponivelAgora(c.disponibilidade)).map((c) => c.id));
    // Pausa por estoque DA LOJA do cardápio (mig 260); sem loja, o campo antigo do produto.
    const lojaPedido = await lojaDoCanal(this.db, cfg.tenantId, cfg.unidadeId);
    const pausadosPedido = lojaPedido ? await pausadosNaLoja(this.db, cfg.tenantId, lojaPedido, ids) : null;
    // O tirado de venda (`common/fora-de-venda.ts`), também como parte fixa do combo e como opção escolhida: a recusa ao cliente não diz por quê.
    const opcoes = itens.flatMap((i) => (Array.isArray(i.complementos) ? i.complementos.filter(ehUuid) : []));
    const travados = await foraDeVendaAqui(this.db, cfg.tenantId, lojaPedido, ids, opcoes);
    if (travados.length) throw new BadRequestException(textoAoCliente(travados));
    // A bebida alcoólica (AP4): quem estava com ela na sacola quando a regra virou recebe o motivo aqui, sem o pedido ter sido gravado.
    if (!o.mesa) {
      const como = await regraDaBebidaAgora(this.db, cfg);
      if (como === 'fora' || (como === 'so_retirada' && o.tipo === 'entrega')) {
        const bebidas = await bebidasDoPedido(this.db, cfg.tenantId, ids, opcoes);
        if (bebidas.length) throw new BadRequestException(recusaDaBebida(como, bebidas));
      }
    }
    // E o que esgotou AGORA e a pausa ainda não gravou (EST-R2-07): o recálculo espera 1,5 s para juntar as baixas — nesse
    // intervalo o carrinho aberto fechava o pedido com o produto que acabou de esgotar.
    const esgotadosAgora = await this.esgotadosAgora(cfg.tenantId, lojaPedido, prods);
    // Faixas de atacado (mig 184) para aplicar o desconto por quantidade na linha.
    const faixasAtacado = await this.faixasAtacadoPorProduto(cfg.tenantId, ids);
    for (const it of itens) {
      const p = porId.get(it.produtoId);
      // Só entra no cardápio produto ativo E marcado para o canal cardápio digital.
      if (!p || p.ativo === false || p.disponivelCardapio === false)
        throw new BadRequestException('Produto indisponível no pedido.');
      if (!ondeApareceAgora(p.categoriaId, extrasDoPedido.get(p.id), (c) => categoriaFechada.has(c)))
        throw new BadRequestException(`${p.nome} não está disponível neste horário. Tire do carrinho para continuar.`);
      // A auto-pausa por estoque era checada só na MONTAGEM do menu: quem estava com a
      // página aberta desde antes de esgotar — ou quem chama a API direto — passava
      // batido e o pedido entrava. A trava tem de estar aqui, no checkout.
      if ((pausadosPedido ? pausadosPedido.has(p.id) : p.pausadoEstoque === true) || esgotadosAgora.has(p.id))
        throw new BadRequestException(`${p.nome} está sem estoque no momento.`);
    }
    return { porId, faixasAtacado };
  }

  /** O preço de cada linha (variação, opções, atacado) e o subtotal em centavos — calculados no servidor. */
  async precificarItensDoPedido(
    cfg: any,
    itens: { produtoId: string; variacaoId?: string; quantidade: number; complementos?: string[]; observacao?: string }[],
    porId: Map<string, any>,
    faixasAtacado: Map<string, { qtdMin: number; descontoPct: number }[]>,
  ) {
    const itensOut: any[] = [];
    let totalCent = 0; // subtotal dos itens em centavos (exato, sem drift)
    // As leituras de todas as linhas de uma vez (DES-R1-08); a conferência e o preço continuam linha a linha, abaixo.
    const lote = await this.loteDaPrecificacao(cfg.tenantId, itens);
    for (const it of itens) {
      const p = porId.get(it.produtoId)!;
      // A promoção só vale maior que zero e menor que o preço de venda (PROMO-R1-03/04): a gravada negativa virava crédito e
      // abatia o valor de outro item; a maior que o preço (o regular baixado depois) cobrava mais que o "de". O preço é o do
      // CARDÁPIO DIGITAL (mig 609; vazio = o do balcão), com a promoção sobre ele; na variação, o dela no cardápio — a mesma
      // conta do anúncio do menu (`precoAnunciadoNoCanal`). O pedido da mesa não passa aqui: vai à comanda, pelo balcão.
      const v = await lote.variacaoDaLinha(p.id, it.variacaoId);
      const base = precoDaLinhaNoCanal('cardapio', p, v);
      const desc = v ? `${p.nome} · ${v.nome}` : p.nome;
      const { precoDelta, labels } = await this.resolverOpcoes(
        cfg.tenantId,
        it.produtoId,
        it.complementos ?? [],
        lote,
      );
      const qtd = Number(it.quantidade) || 1;
      // Atacado por volume (mig 184): aplica a faixa "a partir de N un" sobre o
      // preço unitário da linha antes de somar o subtotal (base de cupom/cashback).
      const noAtacado = (valor: number) => (p.atacadoAtivo ? precoComAtacado(valor, faixasAtacado.get(p.id), qtd) : valor);
      const preco = noAtacado(base + precoDelta);
      totalCent += paraCentavos(preco) * qtd;
      itensOut.push({
        produtoId: it.produtoId,
        variacaoId: it.variacaoId,
        descricao: labels.length ? `${desc} (${labels.join(', ')})` : desc,
        quantidade: qtd,
        precoUnitario: preco,
        // Sem os adicionais pagos: o prêmio "por conta da loja" dá o produto, e o adicional continua cobrado (`premio-do-plano.ts`).
        // Só para a conta: não vai ao pedido gravado (`adaptarGenerico`).
        precoSemExtras: precoDelta > 0 ? noAtacado(base) : preco,
        observacao: it.observacao,
        opcaoIds: it.complementos ?? [], // ids das opções → roteamento por opção/etapa (Fase 1)
      });
    }
    return { itensOut, totalCent };
  }

  /**
   * A taxa de entrega do pedido (bairro da lista ou distância). O pedido do cardápio usa `taxa`, `taxaCheia` e
   * `bairroNome`; o resto (`km`, `alemDaUltimaFaixa`, `semLocalizacao`, `bairro`) diz se o endereço está na área — o robô
   * diz "não entregamos aí" e o `receberPedido` recusa o pedido fora da área (`recusaDaArea`, ERR-470). Além da última
   * faixa a `taxa` ainda é a dela, mas o pedido não sai.
   */
  async taxaDeEntrega(
    cfg: any,
    // `bairro`: o bairro que o CLIENTE disse (texto) — entra na busca da rua e, no modo mapa, decide a área quando a rua não
    // existe no mapa (ERR-1873). Não é o `bairroId` da lista do modo bairro.
    dto: { bairroId?: string; lat?: number; lng?: number; endereco?: string; rua?: string; numero?: string; bairro?: string },
    total: number,
  ) {
    let taxa = 0;
    let bairroNome: string | undefined;
    let km: number | null = null;
    let alemDaUltimaFaixa = false;
    let semLocalizacao = false;
    let bairro: { id: string; nome: string } | null = null;
    let ponto: { lat: number; lng: number } | null = null; // onde o cliente está (o robô guarda, para não buscar de novo)
    let area: AreaDesenhada | null = null; // modo mapa: a área que atende o ponto
    let peloBairro: { nome: string; origem: 'area' | 'lista' } | null = null; // modo mapa: a área saiu do bairro (ERR-1873)
    // Modo mapa, sem a área pelo bairro: quanto do bairro dito as áreas cobrem — a resposta diz "só parte do bairro" (22/12).
    let coberturaDoBairroDito: ReturnType<typeof coberturaDoBairro>['cobertura'] = null;
    const bairroDoCliente = String(dto.bairro ?? '').trim().slice(0, 80);
    const regiao = { lat: Number(cfg.endLat), lng: Number(cfg.endLng) };
    let buscouNoMapa = false;
    // O ponto saiu da busca da rua SEM o bairro que o cliente disse: pode ser a rua de mesmo nome em outro bairro — nunca
    // decide "fora da área" sozinho (a revisão de 22/12).
    let semOBairro = false;
    // O ponto do cliente: o GPS do navegador (ou o que o robô guardou); sem ele, o endereço digitado achado no mapa
    // (Nominatim): a rua e o número com o bairro do CLIENTE e a cidade da loja, depois sem o bairro — NUNCA o bairro da loja
    // (a rua do bairro vizinho buscada no bairro da loja não existia, e o pedido era perdido — ERR-1873); a região da loja segura a rua de
    // mesmo nome em outra cidade. A distância e o mapa usam o mesmo.
    const pontoDoCliente = async (): Promise<{ lat: number; lng: number } | null> => {
      const lat = Number(dto.lat);
      const lng = Number(dto.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
      const r = await pontoDoEndereco({
        ruaENumero: dto.endereco || montarEndereco([dto.rua, dto.numero]),
        bairro: bairroDoCliente || null,
        cidade: cfg.endCidade,
        estado: cfg.endEstado,
        regiao,
      });
      buscouNoMapa = r.buscouNoMapa;
      semOBairro = r.semOBairro && !!bairroDoCliente;
      return r.ponto;
    };
    if (cfg.areaModo === 'mapa') {
      // Área DESENHADA no mapa (mig 425): a de cima da lista que contém o ponto; fora de todas = `alemDaUltimaFaixa` (o
      // robô diz "não entregamos aí" pelo mesmo campo) e o `receberPedido` recusa.
      const p = await pontoDoCliente();
      if (p && semOBairro) {
        // A rua só foi achada sem o bairro: o ponto vale se cai numa área e o bairro não aponta OUTRA área; senão decide
        // o bairro; sem os dois, pede a localização — nunca "fora da área" pela rua de mesmo nome noutro bairro.
        // Sem a área do bairro (cortado pelas áreas, fora delas — 22/12/2026): o ponto só vale DENTRO do bairro que o cliente
        // disse (pelo contorno do mapa) — a rua de mesmo nome noutro bairro, numa área, cobraria a taxa de outro lugar.
        const doPonto = areaDoPonto(await this.listarAreas(cfg.tenantId), p.lat, p.lng);
        const b = await this.areaPeloBairro(cfg, bairroDoCliente, buscouNoMapa);
        const pontoNoBairro = b.noBairro ? b.noBairro(p.lat, p.lng) !== false : true;
        if (doPonto && (b.area ? b.area.id === doPonto.id : pontoNoBairro)) {
          ponto = p;
          area = doPonto;
          taxa = doPonto.taxa;
          bairroNome = doPonto.nome;
        } else if (b.peloBairro) {
          ({ area, peloBairro } = b);
          taxa = b.taxa;
          bairroNome = marcaDoBairro(b.peloBairro.nome);
        } else {
          semLocalizacao = true;
          coberturaDoBairroDito = b.cobertura;
        }
      } else if (p) {
        ponto = p;
        area = areaDoPonto(await this.listarAreas(cfg.tenantId), p.lat, p.lng);
        alemDaUltimaFaixa = !area;
        if (area) {
          taxa = area.taxa;
          bairroNome = area.nome;
        }
      } else if (bairroDoCliente && (dto.rua || dto.endereco)) {
        // A RUA NÃO EXISTE NO MAPA, mas o cliente disse o bairro (pedido do dono, 22/12/2026: "perguntar o bairro, se for
        // bairro dentro da nossa zona de delivery, conseguir registrar o pedido"): o bairro INTEIRO numa área no ar → a
        // taxa dela (o bairro cortado pelas áreas não vale — o dono, 22/12: "o que define são os desenhos das áreas"); senão
        // o bairro na lista de bairros da loja → a taxa da lista. O ponto do cliente continua desconhecido (`ponto` fica
        // null: o centro do bairro não é a casa dele) e o pedido sai marcado "conferir o endereço".
        const b = await this.areaPeloBairro(cfg, bairroDoCliente, buscouNoMapa);
        ({ area, peloBairro } = b);
        if (peloBairro) {
          taxa = b.taxa;
          bairroNome = marcaDoBairro(peloBairro.nome);
        } else {
          semLocalizacao = true;
          coberturaDoBairroDito = b.cobertura;
        }
      } else semLocalizacao = true;
    } else if (cfg.areaModo === 'raio') {
      // Frete por raio: distância loja→cliente (Haversine) escolhe a faixa.
      const p = await pontoDoCliente();
      const lat = p ? p.lat : NaN;
      const lng = p ? p.lng : NaN;
      const slat = Number(cfg.endLat);
      const slng = Number(cfg.endLng);
      const raios = [...((cfg.raios as any[]) ?? [])].sort((a, b) => Number(a.ateKm) - Number(b.ateKm));
      if ([lat, lng, slat, slng].every((n) => Number.isFinite(n)) && raios.length) {
        // Distância de ROTA real via OSRM (item 5); fallback Haversine (linha reta).
        const kmOsrm = await this.distanciaKmOsrm(slat, slng, lat, lng);
        km = kmOsrm ?? haversineKm(slat, slng, lat, lng);
        const dentro = raios.find((r) => km! <= Number(r.ateKm));
        if (!dentro && semOBairro) {
          // A rua só foi achada sem o bairro do cliente e caiu além da última faixa: pode ser a rua de mesmo nome noutro
          // bairro — pede a localização em vez de "não entregamos aí" (a revisão de 22/12).
          km = null;
          semLocalizacao = true;
        } else {
          ponto = { lat, lng };
          alemDaUltimaFaixa = !dentro;
          const faixa = dentro ?? raios[raios.length - 1];
          taxa = Number(faixa.taxa) || 0;
          bairroNome = `~${km.toFixed(1)} km`;
        }
      } else semLocalizacao = true;
    } else if (dto.bairroId) {
      const [b] = await this.db
        .select()
        .from(cardapioBairro)
        .where(
          and(
            eq(cardapioBairro.id, dto.bairroId),
            eq(cardapioBairro.tenantId, cfg.tenantId),
          ),
        );
      taxa = b ? Number(b.taxa) : 0;
      bairroNome = b?.nome;
      bairro = b ? { id: b.id, nome: b.nome } : null;
    }
    // Valor CHEIO do frete, antes de qualquer promoção. É o que a loja deixa de
    // receber quando dá frete grátis — sem guardar aqui, esse desconto sumia.
    const taxaCheia = taxa;
    // Frete grátis acima de X — o da ÁREA vence o da loja; 0 ou vazio = desligado (a mesma regra da tela do cardápio).
    const gratisAcima = Number(area?.freteGratisAcima ?? cfg.freteGratisAcima);
    if (Number.isFinite(gratisAcima) && gratisAcima > 0 && total >= gratisAcima) taxa = 0;
    return { taxa, taxaCheia, bairroNome, km, alemDaUltimaFaixa, semLocalizacao, bairro, ponto, area, peloBairro, coberturaDoBairro: coberturaDoBairroDito };
  }

  /**
   * O checkout do cardápio online confere a entrega pela rua e pelo BAIRRO quando o navegador não acha a rua no mapa (C8,
   * 22/12/2026): a MESMA conta do pedido (`taxaDeEntrega`, sem o ponto) e a mesma regra do atendente. Só no modo mapa e no
   * modo distância (no modo bairro, o cliente escolhe na lista). Só leitura — o pedido confere tudo de novo ao chegar.
   */
  async conferirEntregaPublica(token: string, dto: { rua: string; numero: string; bairro: string }) {
    const cfg = await this.resolver(token);
    if (cfg.areaModo !== 'mapa' && cfg.areaModo !== 'raio')
      throw new BadRequestException({ statusCode: 400, code: 'ENTREGA_POR_BAIRRO', message: 'A entrega desta loja é pelo bairro: escolha o bairro na lista.' });
    if (dto.rua.length < 2) throw new BadRequestException({ statusCode: 400, code: 'RUA_OBRIGATORIA', message: 'Informe a rua.' });
    if (dto.bairro.length < 2) throw new BadRequestException({ statusCode: 400, code: 'BAIRRO_OBRIGATORIO', message: 'Informe o bairro.' });
    const t = await this.taxaDeEntrega(cfg, { rua: dto.rua, numero: dto.numero || undefined, bairro: dto.bairro }, 0);
    return entregaConferidaParaOCliente(cfg, t, dto.bairro);
  }

  /**
   * MODO MAPA, PELO BAIRRO (ERR-1873): o bairro INTEIRO dentro das áreas no ar → a área (e a taxa dela) — desde 22/12/2026
   * o centro numa área não basta (o bairro cortado pelas áreas, `coberturaDoBairro`); senão o bairro na lista de bairros da
   * loja → a taxa da lista; senão nada. Usado pelo `taxaDeEntrega` (a rua que o mapa não conhece) e pela
   * pergunta do atendente "entregam no bairro X?" (`/taxa` só com o bairro). `depoisDeBuscar`: já houve uma busca no mapa
   * agora (o Nominatim pede 1 por segundo).
   *
   * A revisão de 22/12: a lista de bairros da loja (invisível no modo mapa, com taxas antigas) só vale quando o mapa
   * RESPONDEU que não conhece o bairro. O mapa achou o bairro fora das áreas → nada (as áreas desenhadas decidem; o
   * atendente pede a localização, nunca "não entregamos" só pelo centro do bairro). O mapa não respondeu (queda, limite)
   * → nada também: a lista não substitui a área que não se sabe.
   */
  async areaPeloBairro(cfg: any, bairro: string, depoisDeBuscar = false) {
    const nome = String(bairro ?? '').trim().slice(0, 80);
    const vazio = {
      area: null as AreaDesenhada | null,
      peloBairro: null as { nome: string; origem: 'area' | 'lista' } | null,
      taxa: 0,
      // Quanto do bairro as áreas cobrem (`coberturaDoBairro`): a resposta diz "só parte do bairro" quando é o caso.
      cobertura: null as ReturnType<typeof coberturaDoBairro>['cobertura'],
      // O ponto está NO bairro? (pelo contorno; null = sem contorno, não se sabe) — a rua achada sem o bairro se confere por ele.
      noBairro: null as ((lat: number, lng: number) => boolean | null) | null,
    };
    if (!nome) return vazio;
    const regiao = { lat: Number(cfg.endLat), lng: Number(cfg.endLng) };
    const peloMapa = await pontoDoBairro({ bairro: nome, cidade: cfg.endCidade, estado: cfg.endEstado, regiao, depoisDeBuscar });
    if (peloMapa.ponto) {
      // O BAIRRO INTEIRO nas áreas (22/12/2026, o dono: "tem bairro que entrega porém está cortado ao meio, o que define isso
      // são os desenhos das áreas"): o centro numa área não basta — o cliente pode morar na metade de fora. Só o bairro
      // inteiro dentro (e as áreas que ele toca cobrando igual) dá a taxa pelo bairro; cortado, fora, com taxas diferentes ou
      // sem o contorno no mapa → nada (pede a rua e o número ou a localização: o ponto decide).
      const contorno = peloMapa.contorno;
      const noBairro = contorno ? (lat: number, lng: number) => pontoNoContorno(contorno, lat, lng) : null;
      const { cobertura, area } = coberturaDoBairro(await this.listarAreas(cfg.tenantId), contorno);
      return area
        ? { area, peloBairro: { nome, origem: 'area' as const }, taxa: area.taxa, cobertura, noBairro }
        : { ...vazio, cobertura, noBairro };
    }
    if (!peloMapa.certa) return vazio;
    const daLista = bairroDaLista(await this.listarBairros(cfg.tenantId, cfg.unidadeId), nome);
    if (daLista) return { ...vazio, peloBairro: { nome: daLista.nome, origem: 'lista' as const }, taxa: Number(daLista.taxa) || 0 };
    return vazio;
  }

  /**
   * OS DESCONTOS DO PEDIDO — prêmio de fidelidade, cashback e cupom, com as regras de empilhamento da loja. É a conta do
   * `receberPedido` e a do resumo do robô (Bloco 1b do plano de 31/10/2026): os dois saem daqui, para o total que o
   * cliente confere no WhatsApp ser o mesmo que o pedido grava (V74). `usarCashback: false` não usa o saldo; ausente,
   * usa (o padrão do cardápio). Nada é gravado aqui.
   */
  async descontosDoPedido(
    cfg: any,
    e: {
      telefone?: string;
      resgateId?: string;
      cupom?: string;
      usarCashback?: boolean;
      tipo: 'entrega' | 'retirada';
      itensOut: any[];
      totalCent: number;
      /** Quem usa o cupom (mig 357): o cliente do token de Sua conta, ou o número verificado do robô. */
      clienteId?: string | null;
      telefoneVerificado?: boolean;
      /**
       * O que se sabe da entrega para o cupom de FRETE (PROMO-R1-45): o tipo escolhido e a taxa ANTES do cupom (já com o
       * "frete grátis acima de" da loja ou da área). `null` = ainda não se sabe (o resumo do robô antes do tipo ou do
       * endereço): o cupom de frete segue valendo até a conta que sabe. Ausente = o `tipo` acima, com a taxa desconhecida.
       */
      frete?: { tipo: 'entrega' | 'retirada' | null; taxa: number | null };
    },
  ) {
    const avisos: string[] = [];
    const totalCent = e.totalCent;
    const total = paraReais(totalCent);
    // ── Prêmio de fidelidade (resgate) — avaliado ANTES do cupom p/ aplicar as regras.
    let premio: any = cfg.fidelidadeAtiva
      ? await this.fidelidade.avaliarPremio(cfg.tenantId, e.resgateId, e.telefone ?? '', e.itensOut, total)
      : { desconto: 0 };
    // Regra: em ENTREGA o resgate exige o PEDIDO MÍNIMO em ITENS (a taxa não conta).
    if ((premio.desconto || 0) > 0 && e.tipo === 'entrega' && cfg.pedidoMinimo != null) {
      const minimo = Number(cfg.pedidoMinimo) || 0;
      if (total < minimo) {
        premio = { desconto: 0 };
        avisos.push(
          `Na entrega, o prêmio da fidelidade pede ${formatarReais(paraCentavos(minimo))} em itens (a taxa de entrega não conta). ` +
            'O prêmio continua guardado para outro pedido.',
        );
      }
    }
    const temResgate = (premio.desconto || 0) > 0;
    const premioCent = paraCentavos(premio.desconto || 0);

    // De quem é o saldo: de quem PROVOU quem é (a credencial de Sua conta ou o número da conversa do robô). Só digitar o
    // telefone de alguém gastava o cashback e os vales dessa pessoa (S1-02, V79).
    const telefoneDoSaldo = e.usarCashback === false ? '' : await this.telefoneDoSaldo(cfg.tenantId, e);
    // O cashback (vales necessários + saldo em R$) sobre o que sobra depois do cupom e do prêmio — a MESMA conta na regra do
    // cupom e no desconto final (V74). O cliente pode optar por NÃO usar o saldo (usarCashback=false).
    const cashbackSobre = (cupomCent: number) =>
      e.usarCashback === false
        ? Promise.resolve({ saldoUsado: 0, vales: [] as any[], desconto: 0 })
        : this.cashback.avaliarDescontos(cfg.tenantId, telefoneDoSaldo, paraReais(Math.max(0, somarCentavos(totalCent, -cupomCent, -premioCent))));

    // ── Cupom — com as regras configuráveis de empilhamento.
    let cup: any = await this.avaliarCupom(cfg.tenantId, e.cupom ?? '', total, {
      telefone: e.telefone,
      clienteId: e.clienteId ?? null,
      telefoneVerificado: e.telefoneVerificado === true,
    });
    // O cupom de FRETE só vale (e só gasta um uso) quando tira uma taxa de entrega que existe (PROMO-R1-45): na retirada, ou na
    // entrega que já sai sem taxa, ele não dá nada — antes, o uso era reservado e o cupom de uso único "esgotava" assim.
    const frete = e.frete ?? { tipo: e.tipo, taxa: null };
    const semEfeito = cup.valido && cup.freteGratis ? cupomDeFreteSemEfeito(frete.tipo, frete.taxa) : null;
    if (semEfeito) cup = { valido: false, desconto: 0, freteGratis: false, motivo: semEfeito };
    if (cup.valido && cfg.cupomBloqueiaComResgate && temResgate) {
      const motivo = 'O cupom não soma com o prêmio da fidelidade: este pedido usa o prêmio.';
      avisos.push(motivo);
      cup = { valido: false, desconto: 0, freteGratis: false, motivo };
    }
    const cupomCentDe = (c: any) => (c.valido ? paraCentavos(c.desconto || 0) : 0);
    let cb = await cashbackSobre(cupomCentDe(cup));
    if (cup.valido && cfg.cupomMaxCashbackCent != null && paraCentavos(cb.saldoUsado || 0) > Number(cfg.cupomMaxCashbackCent)) {
      // O teto compara o cashback que o pedido USARIA com o cupom (depois do cupom e do prêmio — PROMO-R1-44), não o saldo
      // inteiro: R$ 20 com cupom de R$ 15 usa só R$ 5 do saldo, e o limite de R$ 8 deixa o cupom passar.
      const usadoCent = paraCentavos(cb.saldoUsado || 0);
      const msg =
        `Cupom não permitido: o cashback usado (R$ ${(usadoCent / 100).toFixed(2)}) passa do ` +
        `limite de R$ ${(Number(cfg.cupomMaxCashbackCent) / 100).toFixed(2)} definido pela loja.`;
      avisos.push(msg);
      cup = { valido: false, desconto: 0, freteGratis: false, motivo: msg };
      cb = await cashbackSobre(0);
    }

    // ── Descontos acumulados em CENTAVOS: cupom → prêmio → cashback (sem drift).
    let descontoCent = cupomCentDe(cup);
    const freteGratis = !!(cup.valido && cup.freteGratis); // cupom de frete grátis zera a entrega
    descontoCent = somarCentavos(descontoCent, premioCent);
    // Cashback: os vales necessários + o saldo sobre o que restou (os ids de `cb.vales` são os que o consumo marca).
    descontoCent = somarCentavos(descontoCent, paraCentavos(cb.desconto || 0));
    // Trava contábil: o desconto total fica entre zero e o subtotal dos itens — nunca aumenta o pedido (PROMO-R1-05, V109).
    if (descontoCent > totalCent) descontoCent = totalCent;
    if (descontoCent < 0) descontoCent = 0;
    return { premio, temResgate, cup, cb, descontoCent, freteGratis, avisos, telefoneDoSaldo };
  }

  /** O telefone cujo saldo pode ser usado: o da conversa do robô ou o do cadastro da credencial. Sem prova, nenhum. */
  private async telefoneDoSaldo(tenantId: string, e: { telefone?: string; clienteId?: string | null; telefoneVerificado?: boolean }) {
    if (e.telefoneVerificado === true) return e.telefone ?? '';
    if (!e.clienteId) return '';
    const [row] = await this.db
      .select({ telefone: cliente.telefone })
      .from(cliente)
      .where(and(eq(cliente.id, e.clienteId), eq(cliente.tenantId, tenantId)));
    return row?.telefone ?? '';
  }

  /**
   * Os benefícios do cliente para o robô (Bloco 1b): quanto de cashback (saldo + vales) dá para usar sobre `base` — o
   * que sobra do pedido depois do cupom e do prêmio, a mesma base do `descontosDoPedido` — e os prêmios da fidelidade
   * que ele pode usar (ganhos ou já resgatados, no prazo). `saldo: true` traz também o saldo inteiro (a pergunta "quanto
   * tenho de cashback?") e os pedidos que ficaram fora da conta dos pontos, com o motivo ("cadê os meus pontos?", ERR-1914 —
   * `clienteId`: o cadastro da conversa, para achar também o pedido ligado a ele). Só leitura (a não ser a expiração do saldo vencido, que a consulta do cashback já faz).
   */
  async beneficiosDoCliente(cfg: any, telefone: string, base: number, opts: { saldo?: boolean; clienteId?: string | null } = {}) {
    const tel = String(telefone ?? '').replace(/\D/g, '');
    if (!tel)
      return {
        cashbackParaUsar: 0,
        vales: [] as any[],
        saldoCashback: null as number | null,
        cashbackVenceEm: null as string | null,
        pontosCashback: null as number | null,
        premios: [] as PremioDoCliente[],
        fidelidade: [] as { plano: string; pontos: number; meta: number; faltam: number; recompensa: string; escolhaEntre?: string[] }[],
        fidelidadeNaoContou: null as { pedidos: Record<string, number>; regra: string; feitosAqui?: string } | null,
      };
    const [usar, fid, saldo, fidelidadeNaoContou] = await Promise.all([
      this.cashback.avaliarDescontos(cfg.tenantId, tel, Math.max(0, Number(base) || 0)),
      cfg.fidelidadeAtiva ? this.fidelidade.statusCliente(cfg.tenantId, tel) : Promise.resolve(null),
      opts.saldo ? this.cashback.saldoCliente(cfg.tenantId, tel) : Promise.resolve(null),
      opts.saldo && cfg.fidelidadeAtiva
        ? this.fidelidade
            .pedidosForaDaConta(cfg.tenantId, { telefone: tel, clienteId: opts.clienteId }, cfg.fidelidadeIntervaloHoras ?? 3)
            .catch((e: any) => {
              // A explicação que não se leu não tira o saldo do cliente: o atendente só fica sem o motivo (e passa à equipe).
              this.logger.warn(`fidelidade: os pedidos fora da conta não foram lidos: ${e?.message ?? e}`);
              return null;
            })
        : Promise.resolve(null),
    ]);
    const agora = Date.now();
    const premios: PremioDoCliente[] = (fid?.resgates ?? [])
      .filter((r) => (r.status === 'disponivel' || r.status === 'resgatado') && (!r.prazoEm || new Date(r.prazoEm).getTime() >= agora))
      .map((r) => ({
        id: r.id,
        nome: premioNestePedido(r.recompensa || r.plano),
        plano: r.plano,
        prazoEm: r.prazoEm ?? null,
        escolhaEntre: r.produtosDoPremio,
        conta: r.premio,
      }));
    return {
      cashbackParaUsar: Number(usar.desconto) || 0,
      // Com `saldo` ("o que eu tenho?"): TODOS os vales disponíveis do cliente. Sem: só os que entram no pedido sobre `base`,
      // com o quanto cada um abate (PROMO-R1-28 — antes, todos entravam, inclusive os que não abatiam nada).
      vales: opts.saldo ? ((saldo as any)?.vales ?? []) : (usar.vales ?? []),
      saldoCashback: saldo ? Number((saldo as any).valor) || 0 : null,
      // Quando o saldo em R$ vence (o mesmo "Vence em" da Sua conta do cardápio): "até quando vale?" (A12, 04/12/2026).
      cashbackVenceEm: saldo ? ((saldo as any).valorVenceEm as string | null) ?? null : null,
      pontosCashback: saldo ? Number((saldo as any).pontos) || 0 : null,
      premios,
      // Com `saldo`: os pontos de cada plano ativo da fidelidade, quanto falta para o prêmio, o que ele dá e entre quais produtos
      // o cliente escolhe (ERR-1977).
      fidelidade: opts.saldo
        ? (fid?.planos ?? [])
            .filter((p) => p.ativo)
            .map((p) => {
              const pontos = Number(p.pontos) || 0;
              const meta = Number(p.pontosMeta) || 0;
              return {
                plano: p.nome,
                pontos,
                meta,
                faltam: Math.max(0, meta - pontos),
                recompensa: p.recompensa,
                ...(p.produtosDoPremio.length ? { escolhaEntre: p.produtosDoPremio } : {}),
              };
            })
        : [],
      // Os pedidos dele que não estão nesses pontos, contados pelo motivo, e a regra em uma frase (`quem-conta-ponto.ts`).
      fidelidadeNaoContou,
    };
  }

  /**
   * O prêmio da fidelidade que o cliente escolheu usar no pedido do robô: o ganho ('disponivel') é resgatado agora — o
   * mesmo passo do botão "Resgatar" do cardápio —, e o já resgatado segue. O desconto entra pelo `resgateId` no
   * `descontosDoPedido`; o prêmio só é marcado como usado quando o pedido é registrado.
   */
  async prepararPremioDoRobo(cfg: any, resgateId: string, telefone: string): Promise<{ id: string }> {
    if (!cfg.fidelidadeAtiva) throw new BadRequestException('A fidelidade não está ligada nesta loja.');
    const st: any = await this.fidelidade.statusCliente(cfg.tenantId, telefone);
    const r = (st?.resgates ?? []).find((x: any) => x.id === resgateId);
    if (!r || (r.status !== 'disponivel' && r.status !== 'resgatado')) throw new BadRequestException('Esse prêmio não está disponível.');
    if (r.status === 'disponivel') await this.fidelidade.resgatar(cfg.tenantId, resgateId, telefone);
    return { id: r.id };
  }

  /**
   * O prêmio escolhido é de um produto que ainda NÃO está no pedido? Então, quais são eles (os marcados no plano, à venda no
   * cardápio) — para o atendente perguntar qual o cliente quer. `null` = não há o que perguntar: o prêmio é desconto, o produto já
   * está no pedido, ou o prêmio não vale mais. `itens`: todas as linhas, também a que ainda espera uma escolha.
   */
  async produtoDoPremioQueFalta(cfg: any, resgateId: string, telefone: string, itens: { produtoId: string; quantidade: number }[]) {
    if (!cfg.fidelidadeAtiva) return null;
    const p = await this.fidelidade.avaliarPremio(cfg.tenantId, resgateId, telefone, itens.map((i) => ({ ...i, precoUnitario: 0 })), 0);
    return p.semProduto ? { recompensa: premioNestePedido(p.recompensa ?? ''), produtos: p.semProduto } : null;
  }

  /** Quanto o pedido vai creditar de cashback na confirmação (a mesma conta do crédito) — para o resumo do robô. */
  async previsaoDoCashback(tenantId: string, total: number, taxaEntrega = 0) {
    return this.cashback.previsaoDoCredito(tenantId, total, taxaEntrega);
  }

  async receberPedido(
    token: string,
    dto: {
      mesa?: string;
      cliente?: string;
      telefone?: string;
      clienteToken?: string; // link mágico: associa o pedido ao cliente identificado
      clientRef?: string; // idempotência: mesmo ref em retries = 1 pedido
      tipo?: string; // entrega | retirada
      endereco?: string; // texto livre (compat/legado)
      rua?: string;
      numero?: string;
      referencia?: string;
      telefone2?: string;
      bairroId?: string;
      // O bairro que o cliente disse (texto, ERR-1873): na loja por ponto, entra na busca da rua e, sem a rua no mapa, decide
      // a área (`taxaDeEntrega`). Não é o `bairroId` da lista do modo bairro.
      bairro?: string;
      lat?: number; // frete por raio
      lng?: number;
      formaPagamento?: string;
      bandeira?: string; // forma de cartão escolhida (rótulo)
      trocoPara?: number;
      cupom?: string;
      resgateId?: string; // prêmio de fidelidade a abater no pedido
      // O que a TELA mostrou antes do "Enviar pedido" (ERR-1977): quanto o prêmio tirava, em reais, e se não havia nada a pagar
      // (nesse caso ela nem pediu a forma). O servidor não acredita: refaz a conta e, se ela não se confirma, recusa com 409
      // `TOTAL_MUDOU` antes de gravar. Ausentes = página de antes desta versão, que segue como era.
      premioMostrado?: unknown;
      nadaAPagar?: unknown;
      usarCashback?: boolean; // false = não usar o saldo de cashback
      // Há quantos segundos cada item entrou na sacola: quem já montava o pedido quando a loja PAUSOU termina (`entradasDaSacola`).
      itensHaSegundos?: unknown;
      agendamento?: string; // serviços: data/hora
      // Pedido agendado (mig 455, D4): 'agendado' = o pedido comum com hora marcada numa janela de 15 min (o agendamento
      // vem "AAAA-MM-DDTHH:MM" da hora de São Paulo); ausente = encomenda (como antes).
      modoAgendamento?: string;
      profissional?: string; // serviços
      cnpj?: string; // indústria: faturamento
      // CPF/CNPJ **para o cupom fiscal**. Opcional: quem não quer nota não informa nada. Quem
      // quer, informa — e aí tem de estar certo, porque a SEFAZ confere o dígito verificador
      // (rejeição 237) e o cliente perde a nota que pediu.
      cpf?: string;
      // Recorrência leve da encomenda (mig 190): repete nos dias da semana.
      recorrencia?: { dias: number[]; hora?: string; ate?: string; antecedenciaDias?: number };
      _sistema?: boolean; // uso interno: ocorrência gerada pelo cron (pula validações)
      // De onde o cliente veio (link marcado, mig 299): só na loja que mede anúncios; nunca derruba
      // o pedido (`origem-pedido.ts`).
      origem?: unknown;
      // A caixinha "Receber promoções…" do checkout: só vem quando ela apareceu (true = como ela
      // vem, marcada; false = o cliente desmarcou). Ausente = a tela não perguntou: nada se grava.
      promocoes?: unknown;
      // A versão da frase de ciência que a tela mostrou acima do botão (`ciencia-no-pedido.ts`). Ausente = não apareceu: nada se grava.
      ciencia?: unknown;
      // A observação GERAL do pedido (mig 346): "interfone ruim, ligar ao chegar". Uma linha, até 300 letras
      // (`textoDaObservacao`); vazia = sem observação.
      observacao?: unknown;
      // PEDIDO IGUAL (mig 360): o cliente respondeu "sim, quero os dois" à pergunta (só `true` de verdade vale — V15).
      confirmarRepetido?: unknown;
      itens: {
        produtoId: string;
        variacaoId?: string;
        quantidade: number;
        complementos?: string[];
        observacao?: string;
      }[];
    },
    // Só para chamadas INTERNAS (o robô do WhatsApp): o número do pedido é o da conversa — o WhatsApp prova. A rota
    // pública nunca passa este parâmetro (mig 357: o cupom pessoal e o "só aniversariantes" dependem disto).
    // `avisoNoResumo`: o robô manda o resumo do registro com a situação e o código de entrega — o aceite na hora não manda
    // o "em produção" nem o código pelo WhatsApp (um aviso só no aceite, regra do dono de 05/12/2026; `OpcoesDoAceite`).
    // `itensEm` (D3 da noite de 22/12/2026): quando cada item entrou no carrinho do atendente — o pedido que começou
    // antes do fechamento termina até 10 min depois (`fechouParaOCarrinho`). O cardápio online manda o dele em `itensHaSegundos`,
    // que vale só para a PAUSA: a loja fechada pelo horário segue a regra de sempre lá.
    // `cienciaNaConversa`: o resumo que o cliente confirmou no WhatsApp levou a frase de ciência.
    interno: { telefoneVerificado?: boolean; avisoNoResumo?: boolean; itensEm?: string[]; cienciaNaConversa?: boolean } = {},
  ) {
    const cfg = await this.resolver(token);
    // Idempotência: se este client_ref já virou pedido, devolve o mesmo (200) —
    // não recria nem recobra. Retry do cliente (rede ruim, duplo toque) é seguro.
    if (dto.clientRef) {
      const [ja] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, cfg.tenantId), eq(pedidoExterno.clientRef, dto.clientRef)));
      if (ja) {
        // O primeiro envio pode ter criado o pedido e caído antes de gravar a origem.
        await gravarOrigemPedido(this.db, { tenantId: cfg.tenantId, unidadeId: cfg.unidadeId ?? null, pedidoId: ja.id, bruto: dto.origem });
        // A resposta reconstruída só devolve a credencial de "Sua conta" a quem provou quem é (R3-H01, ERR-316 — V79).
        const doToken = verificarCliente(dto.clienteToken);
        return this.respostaPedido(cfg, ja, {
          clienteProvado: doToken && doToken.tenant === cfg.tenantId ? doToken.cli : null,
          telefoneVerificado: interno.telefoneVerificado === true,
        });
      }
    }
    if (!Array.isArray(dto.itens) || !dto.itens.length) throw new BadRequestException('Pedido vazio.');
    // A quantidade de cada item, conferida ANTES de calcular e de gravar (R3-H02, ERR-533): só inteiro de 1 a 9.999 (o
    // corpo da rota pública não tem DTO; uma quantidade negativa entrava no subtotal como desconto). Ausente = 1.
    dto.itens = dto.itens.map((it) => {
      const quantidade = quantidadeDoCardapio((it as any)?.quantidade);
      if (quantidade == null) throw new BadRequestException(RECUSA_DA_QUANTIDADE);
      return { ...it, quantidade };
    });
    // CPF/CNPJ do cupom fiscal. Informar é opção do cliente; informar ERRADO não é — a SEFAZ
    // confere os dígitos (rejeição 237) e ele ficaria sem a nota que pediu, depois de pago.
    // O CNPJ com letras (alfanumérico) ainda não vai na NFC-e do Regem (`fiscal/cnpj-na-nfce.ts`): recusa com o motivo, antes do
    // pagamento — só os números dele seriam outro documento.
    if (cnpjComLetras(dto.cpf))
      throw new BadRequestException('A nota fiscal ainda não sai com CNPJ com letras. Informe o CPF ou deixe em branco.');
    const documentoNota = String(dto.cpf ?? '').replace(/\D/g, '') || undefined;
    if (documentoNota && !documentoUtilizavel(documentoNota))
      throw new BadRequestException('CPF ou CNPJ inválido. Confira os números ou deixe em branco.');
    // PEDIDO AGENDADO (mig 455, D4 — G1–G9): o horário passa pelas MESMAS regras das janelas que o cardápio mostra (o
    // servidor confere tudo de novo — a tela só ajuda): ligado, dia permitido, janela oferecida (horário da loja,
    // antecedência, fora da pausa) e não esgotada. O texto "AAAA-MM-DDTHH:MM" de São Paulo vira o instante certo (a nuvem
    // roda em UTC) antes de chegar à gravação.
    const ehAgendado = dto.modoAgendamento === 'agendado' && !!dto.agendamento && cfg.ramo !== 'servicos';
    let janelaDoAgendado: string | null = null;
    if (ehAgendado) {
      const tipoAg = dto.tipo === 'entrega' ? 'entrega' : 'retirada';
      const dia = String(dto.agendamento).slice(0, 10);
      const [ocupacao, pausaAg] = await Promise.all([
        this.ocupacaoDasJanelas(cfg.tenantId, null, dia),
        pausaVigenteDoCanal(this.db, cfg.tenantId, cfg.unidadeId ?? null, 'cardapio').catch(() => null),
      ]);
      const conf = conferirHorario({
        ajustes: ajustesDoAgendado(cfg),
        valor: dto.agendamento,
        horarios: this.horariosDoTipo(cfg, tipoAg),
        especiais: this.especiaisDoTipo(cfg, tipoAg),
        agora: new Date(),
        preparoMin: preparoDoTipo(cfg, tipoAg),
        ocupacao,
        pausaAte: pausaAg?.ate ? new Date(pausaAg.ate) : null,
      });
      if (!conf.ok) {
        const sug = conf.sugestoes.map((j) => rotuloDaJanela(j.valor)); // com o dia: o atendente do WhatsApp manda de volta
        throw new BadRequestException(sug.length ? `${conf.mensagem} Os mais perto que ainda têm vaga: ${sug.join(' e ')}.` : conf.mensagem);
      }
      janelaDoAgendado = conf.janela.valor;
      dto.agendamento = conf.instante.toISOString();
    }
    // Loja fechada (para o TIPO do pedido): bloqueia (pedidos agendados passam).
    // O pedido do atendente que começou antes do fechamento termina até 10 min depois (D3): a MESMA regra que o atendente
    // usou para seguir (V74), conferida de novo aqui.
    if (!dto.agendamento && !this.estaAberta(cfg, dto.tipo) && !this.fechouParaOCarrinho(cfg, dto.tipo, interno.itensEm))
      throw new BadRequestException('A loja está fechada no momento. Volte no horário de funcionamento.');
    // O cardápio digital pausado no painel (mig 392): o site, o QR da mesa e o atendente (que pede por aqui) — com o
    // motivo e a volta. O pedido agendado passa, como na loja fechada pelo horário.
    if (!dto.agendamento) {
      // Quem já estava montando quando a loja pausou termina até 10 min depois (`terminaDepoisDaPausa`), no site e no atendente.
      const pausa = await pausaVigenteDoCanal(this.db, cfg.tenantId, cfg.unidadeId ?? null, 'cardapio');
      if (pausa && !terminaDepoisDaPausa(pausa, interno.itensEm ?? entradasDaSacola(dto.itensHaSegundos)))
        throw new BadRequestException(textoDaRecusa(pausa));
    }

    // Encomenda (mig 186): para food/varejo, `agendamento` = pedido para data
    // FUTURA e só vale se a loja liga o modo Encomenda, dentro das regras. Serviços
    // mantém o agendamento de HORÁRIO (consulta/atendimento), sem essas regras.
    const ehEncomenda = !!dto.agendamento && cfg.ramo !== 'servicos' && !ehAgendado;
    // Sinal aplicável (mig 187/188): resolvido pela quantidade de itens. Preenchido
    // dentro do bloco de encomenda; usado depois para forçar cobrança e gravar prazo.
    let sinalRule: { exigeSinal: boolean; sinalPct: number; cancelHoras: number | null } | null = null;
    if (ehEncomenda) {
      // Ocorrência gerada pelo sistema (recorrência, mig 190) PULA as validações de
      // prazo/horizonte/corte/capacidade — a data já foi combinada na assinatura.
      if (!(dto as any)._sistema) {
        const regras = this.regrasEncomenda(cfg);
        if (!regras.ativa)
          throw new BadRequestException('Esta loja não aceita encomendas.');
        const quando = new Date(dto.agendamento as string); // data+hora escolhida
        if (isNaN(quando.getTime()))
          throw new BadRequestException('Data/hora da encomenda inválida.');
        const agora = new Date();
        // Antecedência em HORAS (permite mesmo dia mais tarde). 1 min de folga.
        const minMs = agora.getTime() + regras.antecedenciaHoras * 3600_000;
        if (quando.getTime() < minMs - 60_000)
          throw new BadRequestException(
            `A encomenda precisa de ao menos ${regras.antecedenciaHoras}h de antecedência.`,
          );
        const maxDia = new Date(agora);
        maxDia.setDate(maxDia.getDate() + regras.horizonteDias);
        maxDia.setHours(23, 59, 59, 999);
        if (quando.getTime() > maxDia.getTime())
          throw new BadRequestException(
            `A encomenda pode ser feita com no máximo ${regras.horizonteDias} dias de antecedência.`,
          );
        // Corte (opcional): encomenda para HOJE só dentro da JANELA [início, fim] (mig 231).
        const mesmoDia = quando.toDateString() === agora.toDateString();
        if (mesmoDia && (regras.corte || regras.corteInicio)) {
          const nowMin = agora.getHours() * 60 + agora.getMinutes();
          const toMin = (s: string) => {
            const [hh, mm] = s.split(':').map((x) => Number(x) || 0);
            return hh * 60 + mm;
          };
          if (regras.corteInicio && nowMin < toMin(regras.corteInicio))
            throw new BadRequestException(
              `As encomendas para hoje abrem às ${regras.corteInicio}. Escolha outro horário ou dia.`,
            );
          if (regras.corte && nowMin >= toMin(regras.corte))
            throw new BadRequestException(
              `As encomendas para hoje encerraram (após ${regras.corte}). Escolha outro dia.`,
            );
        }
        if (regras.capacidadeDia != null) {
          const dataPedido = String(dto.agendamento).slice(0, 10); // YYYY-MM-DD escolhido
          const usados = await this.contarEncomendasNaData(cfg.tenantId, cfg.unidadeId, dataPedido);
          if (usados >= regras.capacidadeDia)
            throw new BadRequestException('As encomendas para esta data esgotaram. Escolha outra data.');
        }
      }
      // Sinal (mig 187/188): resolve pela quantidade TOTAL de itens do pedido.
      const qtdItens = dto.itens.reduce((s, it) => s + (Number(it.quantidade) || 1), 0);
      const regrasSinal = await this.regrasSinalDe(cfg.tenantId, cfg.unidadeId);
      sinalRule = this.resolverSinal(cfg, regrasSinal, qtdItens);
    }
    const ids = [...new Set(dto.itens.map((i) => i.produtoId))];
    const { porId, faixasAtacado } = await this.conferirProdutosDoPedido(cfg, dto.itens, { tipo: dto.tipo === 'entrega' ? 'entrega' : 'retirada', mesa: cfg.modo === 'mesa' && !!dto.mesa });
    // A variação do produto que tem variação ativa é escolha obrigatória — no servidor, não só na tela (antes do mesa e da entrega).
    // A ocorrência da encomenda recorrente (`_sistema`) repete o que o cliente combinou antes: uma variação criada depois não a
    // recusa (a recusa ali só vira log, e a encomenda não sairia).
    if (!(dto as any)._sistema) await this.exigirVariacaoEscolhida(cfg, dto.itens, porId);

    // Modo MESA (QR na mesa): itens vão para a comanda (adicionarItem resolve
    // preço, variação e complementos internamente).
    if (cfg.modo === 'mesa' && dto.mesa) {
      // Confere TUDO antes de lançar qualquer item — a mesma conferência do pedido de entrega:
      // a opção é deste produto, a etapa obrigatória foi escolhida, o máximo foi respeitado e a
      // variação é do produto. Antes a mesa ia direto para a comanda; e, como cada item é
      // lançado sozinho, um item inválido no meio deixava os anteriores na comanda.
      // As leituras de todas as linhas de uma vez (DES-R1-08); a conferência continua linha a linha, na mesma ordem.
      const lote = await this.loteDaPrecificacao(cfg.tenantId, dto.itens);
      for (const it of dto.itens) {
        await lote.variacaoDaLinha(it.produtoId, it.variacaoId);
        await this.resolverOpcoes(cfg.tenantId, it.produtoId, it.complementos ?? [], lote);
      }
      const comandaId = await this.comandaDaMesa(cfg.tenantId, cfg.unidadeId, dto.mesa);
      for (const it of dto.itens) {
        await this.vendas.adicionarItem(cfg.tenantId, null as any, comandaId, {
          produtoId: it.produtoId,
          variacaoId: it.variacaoId,
          quantidade: Number(it.quantidade) || 1,
          complementos: it.complementos,
          observacao: it.observacao,
        });
      }
      return { ok: true, modo: 'mesa', mesa: dto.mesa };
    }

    // Modo RETIRADA/TOTEM: pedido externo com preço/rótulos calculados no servidor.
    const { itensOut, totalCent } = await this.precificarItensDoPedido(cfg, dto.itens, porId, faixasAtacado);
    // PEDIDO IGUAL EM ATÉ 30 MIN (mig 360; pedido do dono, 03/11/2026 — decisão 1): o cliente responde ANTES de o
    // pedido entrar, e nada vai para a cozinha. O 409 sai antes de gravar e de gastar a senha: o "sim" volta com
    // `confirmarRepetido` e o MESMO `clientRef`. Recorrência e encomenda (data marcada) não perguntam. Os dados do outro
    // pedido só vão a quem PROVOU quem é (link de Sua conta, ou o WhatsApp do robô): qualquer um digita um telefone (V79).
    const clienteDoToken = verificarCliente(dto.clienteToken);
    const doToken = clienteDoToken && clienteDoToken.tenant === cfg.tenantId ? clienteDoToken.cli : null;
    const ajRepetido = ajusteRepetidoDaLinha(cfg);
    if (ajRepetido.ativo && !(dto as any)._sistema && !dto.agendamento && dto.confirmarRepetido !== true) {
      const igual = await procurarPedidoIgual(this.db, {
        tenantId: cfg.tenantId,
        unidadeId: cfg.unidadeId ?? null,
        clienteId: doToken ?? (await clientePeloTelefone(this.db, cfg.tenantId, dto.telefone)),
        itens: itensOut,
        minutos: ajRepetido.minutos,
      }).catch((e: any) => {
        // A conferência é ajuda ao cliente: falha de leitura nunca impede o pedido (fica no log — V11).
        this.logger.warn(`pedido igual (cardápio): ${e?.message ?? e}`);
        return null;
      });
      if (igual) {
        const provado = !!doToken || interno.telefoneVerificado === true;
        const numero = igual.displayId ?? (igual.numero != null ? String(igual.numero) : null);
        const hora = horaDoPedido(igual.criadoEm);
        const situacao = situacaoParaOCliente(igual.status);
        throw new ConflictException({
          statusCode: 409,
          code: 'PEDIDO_REPETIDO',
          message: provado
            ? `Você já fez um pedido igual hoje às ${hora} (nº ${numero}), que está ${situacao}. Quer fazer outro pedido igual?`
            : 'Acabamos de receber um pedido com estes mesmos itens e este telefone. Quer fazer outro pedido igual?',
          details: provado ? { numero, hora, situacao, minutos: ajRepetido.minutos } : { minutos: ajRepetido.minutos },
        });
      }
    }
    // Subtotal em reais (fronteira) — usado nos serviços de cupom/prêmio/cashback.
    const total = paraReais(totalCent);
    // Checkout: tipo, frete (bairro), cupom, pagamento.
    const tipo = dto.tipo === 'entrega' ? 'entrega' : 'retirada';
    let taxa = 0;
    let taxaCheia = 0; // frete antes das promoções (mig 241 — quem banca o frete grátis)
    let bairroNome: string | undefined;
    if (tipo === 'entrega') {
      // A rua escrita e o número (ou o complemento): a mesma regra da tela, antes de o pedido existir (ERR-2008 — seis pedidos
      // saíram só com "R" ou "T"). O atendente do WhatsApp tem a conferência dele (`enderecoConferido`).
      const falta = (dto as any)._sistema || interno.telefoneVerificado === true ? null : faltaNoEndereco(dto);
      if (falta) throw new BadRequestException({ statusCode: 400, code: 'ENDERECO_INCOMPLETO', message: `${falta.mensagem}.` });
      const t = await this.taxaDeEntrega(cfg, dto, total);
      ({ taxa, taxaCheia, bairroNome } = t);
      // Fora da área (ERR-470): recusa ANTES de o pedido existir — e, assim, antes do Pix. A ocorrência da recorrência
      // (`_sistema`, endereço já combinado na assinatura) segue como antes; o campo não vem de fora (a rota pública o tira).
      // Modo mapa: o pedido mínimo da área conta só os itens (`total`, sem a taxa).
      const recusa = (dto as any)._sistema ? null : recusaDaArea(cfg, t, total);
      if (recusa) throw new BadRequestException({ statusCode: 400, code: recusa.code, message: recusa.message });
      // Pela área do BAIRRO (a rua não está no mapa — ERR-1873): sem o ponto do cliente, o ponto de referência é obrigatório
      // — a mesma regra do atendente (`enderecoConferido`).
      if (t.peloBairro && !(dto as any)._sistema && !String(dto.referencia ?? '').trim())
        throw new BadRequestException({
          statusCode: 400,
          code: 'REFERENCIA_OBRIGATORIA',
          message: 'Não achamos a sua rua no mapa: informe um ponto de referência para o entregador achar a casa.',
        });
    }
    // Endereço estruturado → compõe o texto p/ impressão/compatibilidade.
    const enderecoTexto =
      tipo === 'entrega'
        ? [
            [dto.rua, dto.numero].filter(Boolean).join(', '),
            bairroNome,
            dto.referencia ? `ref: ${dto.referencia}` : '',
          ]
            .filter((s) => s && s.trim())
            .join(' · ') || dto.endereco
        : undefined;
    const avisos: string[] = [];
    // Prêmio, cashback e cupom — a MESMA conta que o robô usa no resumo (`descontosDoPedido`, Bloco 1b de 31/10/2026).
    const d = await this.descontosDoPedido(cfg, {
      telefone: dto.telefone,
      resgateId: dto.resgateId,
      cupom: dto.cupom,
      usarCashback: dto.usarCashback,
      tipo,
      itensOut,
      totalCent,
      // Quem usa o cupom (mig 357): o cliente do token de Sua conta, ou o número verificado do robô.
      clienteId: clienteDoToken && clienteDoToken.tenant === cfg.tenantId ? clienteDoToken.cli : null,
      telefoneVerificado: interno.telefoneVerificado === true,
      // O cupom de frete só reserva o uso quando tira esta taxa (já com o "frete grátis acima de"); na retirada, não (PROMO-R1-45).
      frete: { tipo, taxa: tipo === 'entrega' ? taxa : null },
    });
    avisos.push(...d.avisos);
    const { premio, cup, cb, descontoCent } = d;
    if (d.freteGratis) taxa = 0; // cupom de frete grátis zera a entrega
    const desconto = paraReais(descontoCent); // reais na fronteira (gravação/resposta)
    // Indústria (B2B): pedido é ORÇAMENTO — sem cobrança online, fatura por CNPJ.
    const orcamento = cfg.ramo === 'industria';
    const grande = paraReais(Math.max(0, somarCentavos(totalCent, -descontoCent, paraCentavos(taxa))));
    // O pedido que saiu de graça (o prêmio da fidelidade cobriu tudo) não tem o que cobrar (ERR-1978): com o Pix escolhido, nascia
    // esperando um pagamento de R$ 0,00 que nenhum gateway gera, não ia à cozinha e a rotina do Pix não pago o cancelava. Entra como
    // o "pagar na entrega", sem troco e sem sinal.
    const nadaAPagar = !orcamento && grande <= 0;
    // O TOTAL QUE O CLIENTE VIU (ERR-1977): a tela descontou o prêmio, ou disse "nada a pagar", e aqui a conta deu outra (o prêmio
    // venceu ou foi usado em outro aparelho, o pedido mínimo mudou, o cupom acabou). Antes, o pedido entrava pelo preço cheio e o
    // cliente lia o motivo depois. Agora nada é gravado: ele confere o total novo e pede de novo. O atendente do WhatsApp não passa
    // por aqui — ele mostra o resumo do servidor antes de registrar.
    const premioSumiu = paraCentavos(Number(dto.premioMostrado)) > 0 && !d.temResgate;
    if (interno.telefoneVerificado !== true && (premioSumiu || (dto.nadaAPagar === true && !orcamento && !nadaAPagar))) {
      const motivo = premioSumiu ? (avisos.find((a) => /fidelidade/i.test(a)) ?? 'O seu prêmio não vale mais neste pedido.') : (avisos[0] ?? '');
      throw new ConflictException({
        statusCode: 409,
        code: 'TOTAL_MUDOU',
        message: `${motivo} O total agora é ${formatarReais(paraCentavos(grande))}: confira e envie de novo.`.trim(),
        // A tela tira o prêmio da conta só quando foi ele que caiu; nos outros casos volta a pedir a forma de pagamento.
        details: { premioSaiu: premioSumiu, total: grande },
      });
    }
    // Sem forma escolhida = "pagar na entrega, a combinar" (NÃO 'entrega', que é o
    // tipo de entrega e vazava no campo de pagamento).
    const formaEscolhida = orcamento ? 'faturamento' : nadaAPagar ? 'a_combinar' : dto.formaPagamento ?? 'a_combinar';
    // A página aberta antes da correção do ERR-1468 manda o NOME da forma cadastrada do tipo Pix ("Pix"): na loja que cobra
    // online ele é o Pix online — a mesma regra do menu (`formasDoCardapio`); sem gateway, segue como forma de pagar na entrega.
    const forma =
      !orcamento &&
      formaEscolhida !== 'pix' &&
      /pix/i.test(String(formaEscolhida)) &&
      ehNomeDoPixMarcado(formaEscolhida, await this.formasMarcadasNoCardapio(cfg.tenantId)) &&
      (await this.cobraOnline(cfg.tenantId))
        ? 'pix'
        : formaEscolhida;
    // Encomenda com sinal (mig 188): força pagamento online do sinal (aguardando).
    const exigeSinal = !nadaAPagar && !!(sinalRule && sinalRule.exigeSinal && (Number(sinalRule.sinalPct) || 0) > 0);
    // G5 (mig 455): o pedido agendado vai pelo Pix na hora quando a loja tem o Pix online no cardápio — a cozinha produz
    // sem o cliente estar esperando; sem Pix online, vale o "na entrega".
    if (ehAgendado && !nadaAPagar && forma !== 'pix' && (await this.temPixOnlineNoCardapio(cfg)))
      throw new BadRequestException('O pedido agendado é pago no Pix, na hora do agendamento.');
    // Cartão online não existe ainda (CAR-B-06): o pedido não nasce esperando uma cobrança que viraria Pix.
    if (!orcamento && forma === 'cartao')
      throw new BadRequestException('O pagamento com cartão online ainda não está disponível. Escolha o Pix ou pagar na entrega.');
    const online = !orcamento && (forma === 'pix' || exigeSinal);
    // Sem como cobrar, o pedido não nasce esperando um pagamento que nunca vem: o cliente escolhe outra forma.
    if (online && !(await this.cobraOnline(cfg.tenantId)))
      throw new BadRequestException(
        exigeSinal
          ? 'Esta encomenda pede um sinal online, e a loja não está recebendo pagamento online agora. Fale com a loja.'
          : 'Esta loja não está recebendo pagamento online agora. Escolha outra forma de pagamento.',
      );
    // O sinal da encomenda, conhecido ANTES de gravar: entra nas parcelas do pedido (FIN-R1-01) e no `sinal_valor` mais abaixo.
    const sinalDoCheckout = exigeSinal && sinalRule ? valorDoSinal(grande, Number(sinalRule.sinalPct) || 0) : null;
    // O TROCO (ERR-2187): a página pede a nota ou "Não preciso de troco", e o valor é conferido aqui antes de gravar; fora do
    // dinheiro ele não existe. O atendente do WhatsApp confere na conversa (`conferirPagamento`) e passa direto.
    let trocoPara = nadaAPagar ? undefined : dto.trocoPara;
    if (trocoPara != null && interno.telefoneVerificado !== true) {
      const t = trocoDoCheckout(pagaEmDinheiro(forma) ? trocoPara : null, paraReais(paraCentavos(grande) - paraCentavos(sinalDoCheckout ?? 0)));
      if (!t.ok) throw new BadRequestException(t.mensagem);
      trocoPara = t.troco;
    }
    // O cliente bloqueado para retirada (mig 629): antes de gravar. O pedido que saiu de graça não tem o que pagar antes. A
    // ocorrência da recorrência (`_sistema`) já foi combinada na assinatura.
    if (tipo === 'retirada' && !orcamento && !(dto as any)._sistema) {
      const naRetirada = await this.recusaDaRetirada(cfg, dto.telefone, { pagaAntes: online || nadaAPagar, provado: interno.telefoneVerificado === true });
      if (naRetirada) throw new BadRequestException({ statusCode: 400, code: naRetirada.code, message: naRetirada.message });
    }

    // O pedido do cardápio tem UM número: o do Regem, que o `ingest` reserva com a trava da empresa e grava também como código
    // (pedido do dono, 24/12/2026: "nao tem logica ter dois numeros"). Até lá o cliente recebia um contador só do cardápio
    // (`cardapio_senha_seq`, o "252") e o papel, o KDS e o painel diziam outro número do MESMO pedido ("46"). Os pedidos de
    // antes guardam o código deles, e a busca pelo número continua achando (`common/pedido-pelo-numero.ts`).

    // ===== Valores separados por ORIGEM (mig 241) no canal PRÓPRIO =====
    // Os marketplaces mandam esse detalhe pronto no payload; no cardápio da loja ele
    // nasce aqui. Sem isso, justamente o canal onde a loja MAIS dá desconto (cupom,
    // resgate de fidelidade, cashback, frete grátis) era o único a aparecer com
    // desconto zero em todos os relatórios — e a margem por produto ficava inflada.
    // Tudo aqui é bancado pela LOJA: não há marketplace para reembolsar nada.
    const partesDesc = [
      {
        origem: 'cupom',
        rotulo: `Cupom ${cup.codigo ?? ''}`.trim(),
        campanha: cup.codigo as string | undefined,
        cent: cup.valido ? paraCentavos(cup.desconto || 0) : 0,
      },
      {
        origem: 'fidelidade',
        rotulo: DESCONTO_DA_FIDELIDADE,
        campanha: premio.plano as string | undefined,
        cent: paraCentavos(premio.desconto || 0),
      },
      { origem: 'cashback', rotulo: 'Cashback', campanha: undefined, cent: paraCentavos(cb.desconto || 0) },
    ].filter((p) => p.cent > 0);
    // O desconto total é limitado ao subtotal (trava contábil acima). Rateando o valor
    // FINAL entre as partes, a soma do detalhe sempre fecha com o que foi gravado.
    const centPorParte = ratearCentavos(partesDesc.map((p) => p.cent), descontoCent);
    const descontosCanal: any[] = partesDesc
      .map((p, i) => ({
        origem: p.origem,
        rotulo: p.rotulo,
        valor: paraReais(centPorParte[i]),
        quemBanca: 'loja',
        campanha: p.campanha,
      }))
      .filter((d) => d.valor > 0);
    if (taxaCheia > 0 && taxa === 0)
      descontosCanal.push({
        origem: 'frete',
        rotulo: cup.valido && cup.freteGratis ? `Cupom ${cup.codigo} · frete grátis` : 'Frete grátis',
        valor: taxaCheia,
        // Mesmo alvo dos marketplaces: desconto de frete não abate o faturamento de
        // produto — a taxa já entra líquida (aqui, zerada).
        alvo: 'DELIVERY_FEE',
        quemBanca: 'loja',
      });

    // O agendado com limite por janela grava SEM o aceite automático do Delivery: o limite é conferido logo abaixo e só
    // então o pedido é aceito, pela mesma regra (`aceitarSeAutomatico`). Aceito antes, o pedido que estourou a janela já
    // estava `confirmado` e o "desfazer" não o achava (achado do vigia de código, 19/11/2026).
    const limiteAntesDoAceite = ehAgendado && !!janelaDoAgendado && ajustesDoAgendado(cfg).limite != null;
    // O BENEFÍCIO (prêmio de fidelidade, cashback) é consumido logo depois de gravar e ANTES do aceite (CAR-B-05 da revisão de
    // 25/11/2026): dois carrinhos juntos com o mesmo prêmio de R$ 15 saíam os dois com o desconto — o consumo vinha depois do
    // aceite e não conferia se tinha consumido. Pedido com benefício entra sem o aceite automático, como o agendado com limite.
    const comPremio = (premio as any).desconto > 0 && !!(premio as any).resgateId;
    const comCashback = cb.desconto > 0 && !!d.telefoneDoSaldo;
    // O USO DO CUPOM entra no mesmo consumo (PROMO-R1-01, V98/V118): dois fechamentos juntos no cupom de uso único saíam os dois
    // com o desconto — a cota era conferida antes de gravar e o uso só era registrado depois do aceite, numa gravação que, se
    // falhasse, deixava o desconto sem gastar a cota. Agora o uso é RESERVADO antes do aceite, com o teto conferido na gravação.
    const comCupom = !!(cup.valido && (cup as any).cupomId);
    const aceiteDepois = limiteAntesDoAceite || comPremio || comCashback || comCupom;
    // O pedido do ATENDENTE (um aviso só no aceite, 05/12/2026): o aceite automático sai daqui (abaixo), com as opções que
    // calam o aviso de WhatsApp — o resumo do robô é o aviso.
    const avisoNoResumo = interno.avisoNoResumo === true;
    const opcoesDoAceite = { avisoNoResumo };
    // Sinal de 100% (FIN-R2-03): o pedido inteiro é pago no Pix do sinal — a forma do pedido é o Pix, não a escolhida para um
    // "resto" que não existe (com ela, a venda ia como dinheiro e a entrega punha o total na gaveta).
    const formaDoPedido = sinalCobreOTotal(grande, sinalDoCheckout) ? 'pix' : forma;
    let ped = await this.delivery.ingest(
      cfg.tenantId,
      cfg.unidadeId,
      'cardapio',
      {
        cliente: dto.cliente ?? 'Cardápio',
        clienteTelefone: dto.telefone,
        tipo,
        endereco: enderecoTexto ?? dto.endereco,
        formaPagamento: formaDoPedido,
        total: grande,
        itens: itensOut,
        // Detalhe por origem — lido de volta por `adaptarGenerico`.
        valorBruto: total,
        descontos: descontosCanal,
        // Encomenda com sinal: o sinal é a parcela pré-paga e o resto é pago na porta (FIN-R1-01 — antes, o total inteiro ia
        // como pré-pago e a entrega não cobrava os outros 70%).
        pagamentos: parcelasDoCheckout({ forma, total: grande, online, troco: trocoPara ?? null, sinal: sinalDoCheckout }),
        // Taxa de entrega do cardápio próprio é sempre da loja (ela definiu o valor).
        taxaEntregaDono: tipo === 'entrega' && taxa > 0 ? 'loja' : undefined,
        valorPagoCliente: grande,
      },
      {
        clientRef: dto.clientRef,
        taxaEntrega: taxa,
        cupom: cup.valido ? cup.codigo : undefined,
        desconto,
        trocoPara,
        statusPagamento: orcamento
          ? 'orcamento'
          : online
            ? 'aguardando'
            : 'na_entrega',
        agendamento: dto.agendamento,
        // O pedido agendado (mig 455) se distingue da encomenda pela `retirada_tipo` — os dois usam `agendamento`.
        retiradaTipo: ehAgendado ? 'agendado' : ehEncomenda ? 'encomenda' : undefined,
        profissional: dto.profissional,
        cnpj: dto.cnpj,
        clienteTelefone2: tipo === 'entrega' ? dto.telefone2 : undefined,
        documentoCliente: documentoNota,
        enderecoRua: tipo === 'entrega' ? dto.rua : undefined,
        enderecoNumero: tipo === 'entrega' ? dto.numero : undefined,
        enderecoReferencia: tipo === 'entrega' ? dto.referencia : undefined,
        enderecoBairro: tipo === 'entrega' ? bairroNome : undefined,
        bandeira: dto.bandeira,
        observacao: textoDaObservacao(dto.observacao) ?? undefined,
        // O cliente já respondeu à pergunta do pedido igual (ou não havia o que perguntar): aqui não se marca.
        repetidoConferido: true,
        naoAutoAceitar: aceiteDepois || avisoNoResumo,
      },
    );

    // O LIMITE DA JANELA DEPOIS DE GRAVAR (mig 455, G9 — V98): dois clientes pegando a última vaga ao mesmo tempo passariam
    // os dois pela contagem de antes. Aqui o pedido já está gravado: com as linhas da janela travadas, se ela estourou, ESTE
    // pedido é desfeito na hora — antes do aceite e do Pix, sem aviso ao cliente — e a recusa diz que a janela acabou de
    // encher (`desfazSePassouDoLimite`: quem confere depois espera e já vê o desfeito).
    if (ehAgendado && janelaDoAgendado && ped?.id) {
      const limite = ajustesDoAgendado(cfg).limite;
      const desfez =
        limite != null &&
        (await this.desfazSePassouDoLimite(cfg.tenantId, String(ped.id), limite, (tx) =>
          tx.execute(sql`
            update pedido_externo set status = 'cancelado', motivo_cancelamento = 'A janela do pedido agendado encheu no mesmo instante',
                   cancelado_em = now(), client_ref = null, updated_at = now()
             where id = ${String(ped.id)}::uuid and tenant_id = ${cfg.tenantId}::uuid and status = 'novo'`),
        ));
      if (desfez) throw new BadRequestException(`O horário das ${janelaDoAgendado.slice(11)} acabou de encher. Escolha outro.`);
    }
    // O BENEFÍCIO consumido numa transação só, conferido (CAR-B-05): o prêmio só conta se mudou de 'resgatado' para 'usado'; o
    // cashback, com o saldo travado e os vales todos trocados. Faltou algum: nada é consumido e ESTE pedido é desfeito na hora —
    // antes do aceite e do Pix — e a recusa pede para conferir o total (o carrinho volta a ser cotado sem o benefício).
    // O uso do cupom (PROMO-R1-01) vai na MESMA transação: reservado primeiro (a mesma ordem de travas em todo pedido), com o
    // teto global e o por cliente conferidos na gravação; não coube = nada é consumido e o pedido é desfeito como o do prêmio.
    if ((comPremio || comCashback || comCupom) && ped?.id) {
      const pedidoId = String(ped.id);
      const desfazer = (motivo: string) =>
        this.db.execute(sql`
          update pedido_externo set status = 'cancelado', motivo_cancelamento = ${motivo},
                 cancelado_em = now(), client_ref = null, updated_at = now()
           where id = ${pedidoId}::uuid and tenant_id = ${cfg.tenantId}::uuid and status = 'novo'`);
      const faltou = await this.db
        .transaction(async (tx: any) => {
          if (comCupom) {
            const naoCabe = await this.reservarUsoDoCupom(tx, {
              tenantId: cfg.tenantId,
              cupomId: String((cup as any).cupomId),
              pedidoId,
              telefone: dto.telefone,
              clienteId: clienteDoToken && clienteDoToken.tenant === cfg.tenantId ? clienteDoToken.cli : null,
            });
            if (naoCabe) throw new BeneficioJaUsado('O cupom', usoDoCupomNaoCabe(naoCabe, cup.codigo), 'O cupom não tinha mais uso no mesmo instante');
          }
          if (comPremio && !(await this.fidelidade.marcarPremioUsado(cfg.tenantId, (premio as any).resgateId, pedidoId, tx)))
            throw new BeneficioJaUsado('O prêmio de fidelidade');
          if (comCashback && !(await this.cashback.consumir(cfg.tenantId, d.telefoneDoSaldo, pedidoId, cb.saldoUsado, cb.vales.map((v: any) => v.id), tx)))
            throw new BeneficioJaUsado('O cashback');
          return null;
        })
        .catch(async (e: any) => {
          if (e instanceof BeneficioJaUsado) return e;
          // A GRAVAÇÃO do consumo falhou (não a regra): o pedido não fica com o desconto sem o benefício gasto (V118) — é
          // desfeito antes do aceite e do Pix, e o erro segue (o cliente tenta de novo; o `client_ref` foi solto).
          this.logger.error(`consumo dos benefícios do pedido ${pedidoId} falhou — pedido desfeito: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
          await desfazer('Não foi possível registrar o benefício do pedido').catch((x: any) =>
            this.logger.error(`pedido ${pedidoId} não desfeito depois da falha do benefício: ${x?.message ?? x}`),
          );
          throw e;
        });
      if (faltou) {
        await desfazer(faltou.motivo);
        throw new BadRequestException(faltou.frase);
      }
    }
    // Coube na janela e o benefício foi consumido: agora, sim, o aceite automático do Delivery (o que o `ingest` faria na entrada).
    if ((aceiteDepois || avisoNoResumo) && ped?.id) ped = await this.delivery.aceitarSeAutomatico(cfg.tenantId, cfg.unidadeId, ped, opcoesDoAceite);

    // De onde o cliente veio (mig 299) — logo depois do pedido; nunca o derruba.
    if (ped?.id)
      await gravarOrigemPedido(this.db, { tenantId: cfg.tenantId, unidadeId: cfg.unidadeId ?? null, pedidoId: ped.id, bruto: dto.origem });

    // Cliente do cardápio: identidade por TELEFONE (obrigatório no pedido; um
    // cliente tem 1:N endereços). O token identifica sem expor os dados na URL.
    // Não há pedido anônimo — sempre acha/cria o cliente pelo telefone.
    const cli = verificarCliente(dto.clienteToken);
    let clienteId = cli && cli.tenant === cfg.tenantId ? cli.cli : null;
    // O pedido SEMPRE se liga ao cadastro do telefone (é comércio), mas a credencial de "Sua conta" só volta a quem
    // PROVOU quem é: a credencial dele ou o WhatsApp do robô. Digitar um telefone não prova posse — sem isto, qualquer
    // um recebia a conta de outro cliente (histórico, endereços, cashback, "esquecer meus dados"): R3-H01, ERR-316/V79.
    const identidadeProvada = !!clienteId || interno.telefoneVerificado === true;
    if (!clienteId && ped?.id) {
      // O telefone como o cadastro guarda (sem o 55) — a entrada de pedidos já ligou o pedido ao
      // cadastro assim. Antes a busca usava o número como digitado: "+55 21 9…" não achava o
      // cadastro, criava OUTRO e religava o pedido a ele (ERR-135). Acha também o cadastro que o
      // cardápio gravou com o 55 antes da correção, para não criar um terceiro.
      const tel = telefoneCadastro(dto.telefone);
      if (tel.length >= 10) {
        const doTelefone = async () => {
          const [ex] = await this.db
            .select({ id: cliente.id })
            .from(cliente)
            .where(and(eq(cliente.tenantId, cfg.tenantId), inArray(cliente.telefone, formasNoCadastro(tel))))
            .orderBy(sql`(${cliente.telefone} = ${tel}) desc`, cliente.criadoEm)
            .limit(1);
          return ex?.id ?? null;
        };
        clienteId = await doTelefone();
        if (!clienteId) {
          const nomeCli =
            dto.cliente && !['Cliente', 'Cardápio'].includes(dto.cliente) ? dto.cliente : null;
          // Dois pedidos juntos do mesmo telefone novo (V24, índice único `cliente_tenant_id_telefone_key`, mig 071): o
          // segundo estourava o 23505 DEPOIS de o pedido já estar gravado e aceito — o cliente via erro e, tentando de novo,
          // fazia outro pedido. Agora quem chega depois não grava e usa o cadastro que o outro criou (lido pela MESMA
          // consulta). Nada de `update` no cadastro (V91). Se nem assim achar, o erro segue: é o que não deveria acontecer.
          const [c] = await this.db
            .insert(cliente)
            .values({ tenantId: cfg.tenantId, nome: nomeCli, telefone: tel })
            .onConflictDoNothing({ target: [cliente.tenantId, cliente.telefone] })
            .returning({ id: cliente.id });
          clienteId = c?.id ?? (await doTelefone());
          if (!clienteId) throw new Error(`cadastro do telefone não achado depois do conflito (pedido ${ped.id})`);
        }
      }
    }
    if (clienteId && ped?.id) {
      await this.db
        .update(pedidoExterno)
        .set({ clienteId })
        .where(eq(pedidoExterno.id, ped.id));
      // Quem pediu cupom fiscal uma vez não digita o CPF de novo (mig 285). Só grava o que o
      // próprio cliente informou, e só para ele — é dado dele, não da loja.
      if (documentoNota)
        await this.db
          .update(cliente)
          .set({ cpf: documentoNota })
          .where(and(eq(cliente.id, clienteId), eq(cliente.tenantId, cfg.tenantId)));
    }

    // Promoções pelo WhatsApp (a caixinha do checkout — `promocoes-cardapio.ts`): só quando a tela
    // mandou a escolha (a caixinha apareceu). O servidor confere de novo se a loja manda promoção e
    // nunca tira da lista quem pediu para sair. Não derruba o pedido: a falha vira aviso no log.
    if (ped?.id && typeof dto.promocoes === 'boolean') {
      await escolhaNoCheckout(this.db, {
        tenantId: cfg.tenantId,
        lojaNome: cfg.nomePublico,
        telefone: dto.telefone,
        clienteId,
        marcada: dto.promocoes,
      }).catch((e: any) =>
        this.logger.warn(`promoções do pedido ${ped.id} não registradas: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`),
      );
    }
    // A ciência de que a loja guarda os pedidos dele (`ciencia-no-pedido.ts`): enviar o pedido é o aceite. Não derruba o pedido.
    const cienciaLida = interno.cienciaNaConversa ? CIENCIA_NA_CONVERSA.versao : dto.ciencia;
    if (ped?.id && clienteId && cienciaLida)
      await registrarCiencia(this.db, { tenantId: cfg.tenantId, clienteId, versao: cienciaLida }).catch((e: any) =>
        this.logger.warn(`ciência do pedido ${ped.id} não registrada: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`),
      );

    // Sinal da encomenda (mig 188): grava % / valor / prazo de cancelamento. O
    // pedido já nasce 'aguardando' (via `online`); a cobrança do sinal é o pagar.
    if (exigeSinal && ped?.id && sinalRule) {
      const pct = Number(sinalRule.sinalPct) || 0;
      const sinalValor = sinalDoCheckout ?? valorDoSinal(grande, pct);
      const cancelavelAte =
        sinalRule.cancelHoras != null
          ? new Date(new Date(dto.agendamento as string).getTime() - sinalRule.cancelHoras * 3600_000)
          : null;
      await this.db
        .update(pedidoExterno)
        .set({
          sinalPct: String(pct),
          sinalValor: sinalValor.toFixed(2),
          sinalStatus: 'pendente',
          cancelavelAte,
        })
        .where(eq(pedidoExterno.id, ped.id));
    }

    // Recorrência leve (mig 190): guarda o molde e liga este pedido como a 1ª
    // ocorrência (o cron não a regera porque já existe pedido com recorrencia_id).
    if (ehEncomenda && dto.recorrencia?.dias?.length && ped?.id) {
      const hora = dto.recorrencia.hora || String(dto.agendamento).slice(11, 16) || '12:00';
      const [rec] = await this.db
        .insert(encomendaRecorrencia)
        .values({
          tenantId: cfg.tenantId,
          unidadeId: cfg.unidadeId ?? null,
          clienteId: clienteId ?? null,
          tipo,
          endereco:
            tipo === 'entrega'
              ? { rua: dto.rua, numero: dto.numero, referencia: dto.referencia, bairroId: dto.bairroId, bairroNome }
              : null,
          formaPagamento: forma,
          itens: dto.itens as any,
          dias: [...new Set((dto.recorrencia.dias || []).map((d) => Number(d)).filter((d) => d >= 0 && d <= 6))],
          hora,
          inicio: String(dto.agendamento).slice(0, 10),
          fim: dto.recorrencia.ate || null,
          antecedenciaDias: Math.max(0, Math.floor(Number(dto.recorrencia.antecedenciaDias) || 2)),
        })
        .returning();
      if (rec?.id)
        await this.db
          .update(pedidoExterno)
          .set({ recorrenciaId: rec.id })
          .where(eq(pedidoExterno.id, ped.id));
    }

    const clienteTokenOut = clienteId && identidadeProvada ? assinarCliente(clienteId, cfg.tenantId) : undefined;

    // Envio automático ao KDS: aceita o pedido na hora (cria comanda + produção
    // com senha local + selo da plataforma). Orçamento (indústria) não produz.
    // P1: se a loja tem servidor EDGE ativo (modo local), a NUVEM NÃO materializa —
    // deixa o pedido em 'novo' para DESCER pelo sync e o edge processá-lo localmente
    // (o processador do edge chama aceitar lá). No próprio edge (EDGE_MODE) sempre aceita.
    // Pagamento ONLINE (pix/cartão): NÃO entra em produção agora — fica 'novo'
    // aguardando a confirmação do pagamento (webhook). Sem isso, produzia antes de
    // pagar (desperdício). O webhook chama aoConfirmarPagamento() → aceita aí.
    const deferirParaEdge = !ehEdge() && (await this.lojaComEdgeAtivo(cfg.tenantId, (ped as any)?.unidadeId ?? null));
    if (cfg.autoKds !== false && !orcamento && !online && (ped as any)?.status === 'novo' && !deferirParaEdge) {
      try {
        await this.delivery.aceitar(cfg.tenantId, null, ped.id, opcoesDoAceite);
      } catch {
        /* mantém o pedido em 'novo' se a produção falhar */
      }
    }

    // Prêmio de fidelidade, cashback e o USO DO CUPOM: já consumidos logo depois de gravar, antes do aceite e conferidos
    // (CAR-B-05 e PROMO-R1-01, acima). O uso do cupom não é mais gravado aqui, depois do aceite e com a falha engolida.

    // Fidelidade (L5): pontua os planos que o pedido atende (dedupe por pedido),
    // respeitando o intervalo mínimo entre pedidos (config da loja, padrão 3h).
    let fidelidade: any;
    if (cfg.fidelidadeAtiva && dto.telefone && ped?.id) {
      try {
        fidelidade = await this.fidelidade.pontuarPedido(
          cfg.tenantId,
          {
            telefone: dto.telefone,
            clienteId: clienteId ?? undefined,
            nome: dto.cliente,
            pedidoId: ped.id,
            produtoIds: ids,
          },
          cfg.fidelidadeIntervaloHoras ?? 3,
        );
        if (fidelidade?.aguardeIntervalo) {
          avisos.push(
            `Este pedido não pontuou na fidelidade: aguarde ao menos ` +
              `${fidelidade.intervaloHoras ?? cfg.fidelidadeIntervaloHoras ?? 3}h entre pedidos para acumular pontos.`,
          );
        }
      } catch {
        /* fidelidade nunca quebra o pedido */
      }
    }

    return {
      ok: true,
      modo: tipo,
      pedidoId: ped.id,
      displayId: ped.displayId,
      total: grande,
      taxaEntrega: taxa,
      desconto,
      pagamentoOnline: online,
      orcamento,
      agendamento: dto.agendamento ?? null,
      // Sinal da encomenda (mig 188): valor a pagar agora + prazo de cancelamento.
      sinal:
        exigeSinal && sinalRule
          ? {
              status: 'pendente',
              pct: Number(sinalRule.sinalPct) || 0,
              // O MESMO valor gravado e cobrado (FIN-R2-33): a conta em ponto flutuante dava um centavo a menos no meio centavo.
              valor: sinalDoCheckout ?? valorDoSinal(grande, Number(sinalRule.sinalPct) || 0),
              cancelavelAte:
                sinalRule.cancelHoras != null
                  ? new Date(new Date(dto.agendamento as string).getTime() - sinalRule.cancelHoras * 3600_000).toISOString()
                  : null,
            }
          : null,
      pontos: fidelidade?.pontosGanhos ?? undefined,
      fidelidade: fidelidade ?? null,
      premioAplicado: premio.desconto > 0 ? { plano: premio.plano, desconto: premio.desconto, produto: premio.produto ?? null } : null,
      avisos, // mensagens informativas (regras de cupom/resgate/pontuação) p/ o cliente
      clienteToken: clienteTokenOut, // identidade do cliente (guardar no navegador)
    };
  }

  // Promoções públicas do cardápio: cupons ativos/vigentes + flag de fidelidade.
  // Produtos em promoção o front deriva do próprio menu (precoDe).
  async promosPublico(token: string) {
    const cfg = await this.resolver(token);
    const todos = await this.db
      .select({
        id: cupom.id,
        codigo: cupom.codigo,
        tipo: cupom.tipo,
        valor: cupom.valor,
        // O teto do percentual (PROMO-R1-50): a vitrine dizia "50% off" e o fechamento abatia só R$ 5,00.
        tetoDesconto: cupom.tetoDesconto,
        minimo: cupom.minimo,
        validade: cupom.validade,
        validoDe: cupom.validoDe,
        maxUsos: cupom.maxUsos,
      })
      .from(cupom)
      .where(
        and(
          eq(cupom.tenantId, cfg.tenantId),
          eq(cupom.ativo, true),
          // O presente pessoal de um cliente não aparece para os outros (mig 357; o dono vê em "Seus presentes").
          await this.semPessoais(),
        ),
      );
    // A vitrine só mostra o que o fechamento aceitaria HOJE (PROMO-R1-06, V74): o cupom que começa amanhã e o que esgotou
    // apareciam e o cliente ouvia "ainda não está disponível" / "esgotou" ao aplicar. O dia é o da operação (ERR-460).
    const cupons = await this.cuponsEmVigor(todos);
    const planos = cfg.fidelidadeAtiva
      ? await this.fidelidade.planosPublicos(cfg.tenantId)
      : [];
    return {
      fidelidadeAtiva: !!cfg.fidelidadeAtiva,
      planos,
      cupons: cupons.map((c) => ({
        codigo: c.codigo,
        tipo: c.tipo,
        valor: Number(c.valor),
        // Como na sugestão do fechamento (`cuponsDisponiveis`): o mesmo rótulo nas duas telas ("50% off (até R$ 5,00)").
        tetoDesconto: c.tetoDesconto != null ? Number(c.tetoDesconto) : null,
        minimo: c.minimo != null ? Number(c.minimo) : null,
        // Data CIVIL "AAAA-MM-DD" (o último dia de uso, inteiro — PROMO-R1-42): a tela formata sem passar por `Date`.
        validade: c.validade,
      })),
    };
  }

  // Público: status de fidelidade do cliente (planos, progresso e prêmios).
  // Exige clienteToken (prova de dono) — não expõe saldo por telefone chutável.
  async pontosPublico(token: string, clienteToken?: string) {
    const cfg = await this.resolver(token);
    if (!cfg.fidelidadeAtiva) return { ativo: false, planos: [], resgates: [] };
    const telefone = await this.telefoneDoTokenCliente(cfg.tenantId, clienteToken);
    if (!telefone) return { ativo: true, planos: [], resgates: [] };
    return { ativo: true, ...(await this.fidelidade.statusCliente(cfg.tenantId, telefone, cfg.fidelidadeIntervaloHoras ?? 3)) };
  }

  // Público: resgata um prêmio de fidelidade — só o DONO do token (não por telefone).
  async resgatarFidelidade(token: string, resgateId: string, clienteToken?: string) {
    const cfg = await this.resolver(token);
    const telefone = await this.telefoneDoTokenCliente(cfg.tenantId, clienteToken);
    if (!telefone) throw new BadRequestException('Identifique-se para resgatar.');
    return this.fidelidade.resgatar(cfg.tenantId, resgateId, telefone);
  }

  // Público: prêmios já resgatados, prontos para abater no próximo pedido.
  async premiosFidelidade(token: string, clienteToken?: string) {
    const cfg = await this.resolver(token);
    if (!cfg.fidelidadeAtiva) return [];
    const telefone = await this.telefoneDoTokenCliente(cfg.tenantId, clienteToken);
    if (!telefone) return [];
    return this.fidelidade.premiosParaUsar(cfg.tenantId, telefone);
  }

  // Público: saldo de cashback do cliente (valor, pontos, vales, planos).
  async cashbackSaldoPublico(token: string, clienteToken?: string) {
    const cfg = await this.resolver(token);
    const telefone = await this.telefoneDoTokenCliente(cfg.tenantId, clienteToken);
    if (!telefone) return { valor: 0, pontos: 0, vales: [], planos: [] };
    return this.cashback.saldoCliente(cfg.tenantId, telefone);
  }

  // Público: troca pontos de cashback por um produto — só o DONO do token. `chave`: a intenção do toque (PROMO-R1-29, V149) —
  // o reenvio da mesma devolve o vale da 1ª vez.
  async cashbackResgatarProduto(token: string, clienteToken: string | undefined, produtoId: string, chave?: unknown) {
    const cfg = await this.resolver(token);
    const telefone = await this.telefoneDoTokenCliente(cfg.tenantId, clienteToken);
    if (!telefone) throw new BadRequestException('Identifique-se para resgatar.');
    return this.cashback.resgatarProduto(cfg.tenantId, telefone, produtoId, chave);
  }

  // Acha (ou abre) a mesa pelo número e devolve a comanda ativa dela.
  private async comandaDaMesa(
    tenantId: string,
    unidadeId: string | null,
    numero: string,
  ): Promise<string> {
    // A mesa DESTA loja (ou sem loja — V4). Antes a busca era só pelo número na empresa: com duas lojas, o pedido pelo QR da
    // mesa 5 da loja B caía na mesa 5 aberta da loja A — e ia para a cozinha e a conta da outra loja (auditoria do KDS,
    // 11/11/2026). A da própria loja vence a sem loja.
    const [m] = await this.db
      .select()
      .from(mesa)
      .where(
        and(
          eq(mesa.tenantId, tenantId),
          eq(mesa.numero, String(numero)),
          eq(mesa.status, 'aberta'),
          unidadeId ? or(eq(mesa.unidadeId, unidadeId), isNull(mesa.unidadeId)) : undefined,
        ),
      )
      .orderBy(sql`${mesa.unidadeId} is null`);
    let mesaId = m?.id;
    if (!mesaId) {
      const nova = await this.vendas.abrirMesa(tenantId, null as any, {
        numero: String(numero),
        modo: 'mesa',
        unidadeId: unidadeId ?? undefined,
      });
      mesaId = nova.id;
    }
    const [c] = await this.db
      .select({ id: comanda.id })
      .from(comanda)
      .where(and(eq(comanda.tenantId, tenantId), eq(comanda.mesaId, mesaId), eq(comanda.status, 'aberta')));
    if (c) return c.id;
    // mesa sem comanda aberta (ex.: modo comandas) → abre uma
    const nc = await this.vendas.abrirComandaNaMesa(tenantId, null as any, mesaId, {});
    return nc.id;
  }
}

// DES-R1-08: as etapas de um produto já lidas — os grupos na ordem do banco, as opções das etapas DELE por id e a regra de
// cada etapa — e o lote do pedido inteiro (as etapas de cada produto e as opções de origem fora de venda entre as pedidas).
type EtapasDoProduto = { grupos: any[]; porId: Map<string, any>; regraDoGrupoId: Map<string, string> };
type LoteDaPrecificacao = { etapas: Map<string, EtapasDoProduto>; foraDeVenda: Set<string> };
