import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import {
  centavosDevidosNaPorta,
  centavosPrePagos,
  nadaAReceberNaPorta,
  parcelasReconciliadas,
  pedidoSemCusto,
  reaisDeCentavos,
  sqlPagoOuSemCusto,
} from './valor-na-porta';
import { linhasDeDesconto } from '../../common/desconto-da-fidelidade';
import { enfileirarComandoEdge } from '../../common/edge-comando';
import { CANAL_REDE, PV_VALIDO, abrirChaveRede, cifrarChaveRede } from '../../common/credencial-rede';
import { validarCredencialRede } from '../../common/erede';
import { ChaveSegredosAusente } from '../../common/cifra-segredo';
import { compararVersao } from '../edge/release-selecao';
import { createHmac, randomBytes, randomUUID } from 'crypto';
import { and, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { OnEvent, EventEmitter2 } from '@nestjs/event-emitter';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { PREFIXO_TOTEM } from '../../common/senha-origem';
import { foraDaEmpresa } from '../../db/pool-com-empresa';
import { MENSAGEM_PRAZO_DO_PIX, pagoNoPixOnline, podeCancelarPagoNoPix } from '../../common/prazo-estorno-pix';
import { voltaNoPix } from './volta-no-pix';
import { textoDasEscolhas } from '../../common/adicionais';
import { serieDaSenha } from './serie-da-senha';
import { consumoDoPedido, consumoNoTotem, senhaImpressaNoTotem } from './pedido-do-totem';
import { retidosVencidos } from './totem-retido.query';
import { MINUTOS_ALERTA_TOTEM, totemDinheiroAPagar } from './totem-a-pagar.query';
import { motivoVendaDesfeita } from '../fiscal/nfce-totem';
import { FiscalService } from '../fiscal/fiscal.service';
import { documentoUtilizavel } from '../fiscal/destinatario';
import { documentoComLetras, MOTIVO_NFCE_CNPJ_COM_LETRAS } from '../fiscal/cnpj-na-nfce';
import { cnpjComLetras, cnpjLimpo } from '../../common/cnpj';
import { type CpfNaNota, type MotivoDaEquipe, documentoEscondido, passoDaNota } from './cpf-na-nota';
import { gravarAvisoCancelamentoTotem, resultadoDoAviso } from '../gogem/aviso-gogem';
import { GogemAvisoService } from '../gogem/gogem-aviso.service';
import { ehServidorLocal } from '../../common/modo';
// O pedido do aplicativo que cai num dia especial "Fechada" (ERR-1939): a regra, a hora em que o canal diz que ele nasceu, o horário
// da loja e o canal que a equipe reabriu.
import {
  CANAIS_QUE_RECUSAM,
  CODIGO_NA_99_DO_DIA_FECHADO,
  MOTIVO_DO_DIA_FECHADO,
  lojaRecusaNoDiaFechado,
  recusaDoDiaFechado,
  recusadoNoDiaFechado,
} from '../../common/dia-fechado';
import { horaDoPedidoNoCanal, horarioMarcado } from '../../common/hora-do-canal';
import { agoraEmSaoPaulo, especiaisDoTipo, somarDias } from '../../common/horario-da-data';
import { horarioDaSemanaDaLoja } from '../../common/pausa-do-canal';
import { canalReabertoNoDia } from './canal-reaberto-no-dia';
import { OrzuniPausaService } from '../orzuni/orzuni-pausa.service';
import { lerDiasEspeciais } from '../cardapio/dias-especiais';
import { marcarCancelPendente } from '../integracoes/cancel-pendente';
import {
  MOTIVO_CANCELADO_TARDE,
  MOTIVO_ENTREGA_MARCADA_TARDE,
  canceladoTardeDepoisDoPronto,
  entregaMarcadaTarde,
} from '../../common/entrega-marcada-tarde';
import { MOTIVO_CANCELADO_COM_OUTRO, venceuComOutroPedidoDepois } from './cancelado-com-outro-pedido';
import { ehEmpresaDeAvaliacao } from '../../common/avaliacao-do-atendente';
import { sinalParaAFilaDoEstorno, temSinalNaFila } from '../../common/fila-do-sinal';
import { dataNoFuso, horaNoFuso } from '../../common/data';
import type { RecadoNaCozinha, RecadoParaACozinha } from '../../common/recado-a-cozinha';
import { linhasDaViaPagaNoCaixa, nomeDaForma } from '../../common/via-paga-no-caixa';
import { exigirBooleano } from '../../common/exigir';
import { NIVEIS_QUE_LIBERAM_SEM_CODIGO, autorizarPorSenhaDeGestor } from '../../common/autorizacao-gestor';
import {
  pedeCodigoNaEntrega,
  presidenteConcluiSemCodigo,
  type QuemConclui,
  RECUSA_SEM_CODIGO_NO_BALCAO,
  semOCodigoDeEntrega,
  SENHA_SEM_CODIGO_INVALIDA,
} from './codigo-na-conclusao';
import { sqlEsperaOPagamentoOnline } from './deve-materializar';
import { INICIO_DO_EXPEDIENTE_SQL } from '../../common/expediente';
import {
  MINUTOS_PARA_FINALIZAR_O_PAGO,
  aReceberNoDespacho,
  aReceberNoPainel,
  fraseJaTemQuemLeva,
  pedeQuemLeva,
  type ParteNoDespacho,
  formasNaPorta,
} from './acerto-entregador';
import type { EntregaNoDespacho, ResultadoDoDespachoNoKds } from '../producao-pedido/despachante-do-kds';
import { rawDoPagamento } from './raw-do-pagamento';
import {
  acrescentarNasRegras,
  comOCaixaDaRede,
  conferirRegras,
  documentoDoCancelamento,
  type DocumentoImpressao,
  lerAcrescimo,
  lojaDaRegra,
  regrasDaLoja,
  regrasDoAcrescimo,
  viaDaRetiradaNaEntrega,
} from '../../common/regras-impressao';
import { logisticaDosPedidos } from './logistica-canal';
import { destinosDaAlteracao, gravarJuntoComOCaixa } from './destinos-da-alteracao';
import { EVENTO_CANCELADOS_NA_BAIXA } from './pendencias-turno';
// Quem entrega o pedido (só a regra pura — o arquivo não importa nada do módulo do entregador).
import { modoEntrega } from '../entregador/modo-entrega';
import { CODIGO_PRESTADOR_ESCOLHE, ehPrestador, msgPrestadorEscolhe } from '../../common/prestador';
import { canalDoPedidoDoDelivery } from '../../common/preco-do-canal';
import type { SituacaoDaPasta } from '../../common/motofrete';
import { disponivelNaTela, msgPrestadorLePeloApp } from './oferta-ao-prestador';
// A vez do cliente na entrega (07/12/2026): o "saiu" de quem ainda não é o próximo e o registro do aviso "está indo até você".
import { encerrarAEsperaDaVez, esperarAVez, estaNaVez } from './vez-do-cliente';
import { entregadorUsaOAppNoTurno } from '../../common/app-do-entregador';
import { telefoneE164 } from '../../common/telefone-e164';
// O pedido que um entregador de fora leva (mig 656): desligado, responde nulo sem ler nada.
import { corridaDoPedido } from '../entregador-de-fora/corrida-do-pedido.leitura';
import { semCelularDa99, sqlSemCelularDa99 } from '../../common/telefone-da-99';
import { type RespostaAoCliente, textoDaResposta } from '../../common/aviso-ao-entregador';

// Documento do cliente: guardamos só os dígitos, como a NFC-e exige. Formato inválido não é
// barrado aqui — quem emite confere os dígitos verificadores e trata como ausente se não fechar.
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');
// O CNPJ com letras (alfanumérico, conferido) fica com as letras, sem a pontuação e em maiúscula; o resto, só os dígitos.
const documentoGuardado = (v: unknown) => (cnpjComLetras(v) ? cnpjLimpo(v) : soDigitos(v));
// Pedido ALTERADO (mig 362): o id da alteração vem de quem pede (a mesma alteração mandada duas vezes entra uma vez).
const UUID_ALTERACAO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * O servidor da loja nesta versão aplica a alteração pedida pela nuvem? Uma regra só: o `alterar` e o "quem aplica". A troca
 * de tipo (C9) pede a versão que a conhece (`VERSAO_QUE_TROCA_O_TIPO`).
 */
const versaoQueAplica = (versao: string | null, minima: string = VERSAO_QUE_APLICA_ALTERACAO) =>
  !!versao && compararVersao(versao, minima) >= 0;
// O endereço que sai quando a entrega vira retirada (C9): o pedido de retirada não tem endereço de entrega.
const SEM_ENDERECO_DE_ENTREGA = { endereco: null, enderecoRua: null, enderecoNumero: null, enderecoBairro: null, enderecoReferencia: null };
const ROTULO_DO_CANAL: Record<string, string> = { ifood: 'iFood', '99food': '99', keeta: 'Keeta', rappi: 'Rappi' };
// O endereço do pedido depois da alteração (sobre a linha `base`): os campos a gravar — com o texto combinado — e a
// mudança para o histórico (null quando nada muda de fato: o mesmo endereço mandado de novo não é alteração).
function enderecoDepois(base: any, campos: Record<string, any>): { patch: Record<string, any>; mudanca: Mudanca['endereco'] } {
  const valor = (k: string) => (k in campos ? campos[k] : base?.[k]);
  const rua = valor('enderecoRua');
  const numero = valor('enderecoNumero');
  const bairro = valor('enderecoBairro');
  const referencia = valor('enderecoReferencia') ?? null;
  const endereco = [rua, numero, bairro].filter(Boolean).join(', ') || base?.endereco || null;
  const de = enderecoEmLinha({ rua: base?.enderecoRua, numero: base?.enderecoNumero, bairro: base?.enderecoBairro, endereco: base?.endereco });
  const para = enderecoEmLinha({ rua, numero, bairro, endereco });
  const mudou = para !== de || referencia !== (base?.enderecoReferencia ?? null);
  return { patch: { ...campos, endereco }, mudanca: mudou ? { de: de || null, para, referencia } : null };
}
import {
  caixaSessao,
  cardapioBairro,
  cardapioConfig,
  cliente,
  clienteEndereco,
  colaborador,
  comanda,
  comandaItem,
  deliveryConfig,
  equipamento,
  funcao,
  integracao,
  lancamentoCaixa,
  pedidoExterno,
  pedidoAlteracao,
  impressaoJob,
  pedidoExternoPagamento,
  pedidoNotificacao,
  whatsappMensagem,
  whatsappTemplate,
  edgeHeartbeat,
  produto,
  produtoVariacao,
} from '../../db/schema';
import { condUnidadeOuRede, sqlUnidade } from '../../common/filtro-unidade';
import { EDGE_JANELA_MIN, edgeAtivo } from '../../common/edge-ativo';
import { exigirEmVenda, sqlForaDeVenda } from '../../common/fora-de-venda';
import { normalizarFormaPagamento } from '../../common/formas-pagamento-normaliza';
import { fetchNoIpConferido, urlPublicaSegura } from '../../common/ssrf-guard';
import { marcarAvisoAutomatico } from '../../common/avisos-automaticos';
import { textoDaObservacao } from '../../common/observacao-do-pedido';
import { chaveTelefone, formasDaChaveTelefone } from '../../common/telefone-chave';
import { conversaAbertaCom } from '../cliente/codigo-de-entrada';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { ChegadaService } from '../chegada/chegada.service';
import { BOTOES_DO_AVISO, textoDoAviso } from '../retirada-nao-buscada/retirada-nao-buscada';
import { RetiradaNaoBuscadaService } from '../retirada-nao-buscada/retirada-nao-buscada.service';
import { EVENTO_TRAVA_DO_PEDIDO, PedidoTravaService, pedidoSemTravaSql } from '../pedido-trava/pedido-trava.service';
import { VERSAO_MINIMA_DA_TRAVA } from '../pedido-trava/pedido-trava';
import { idConfigDaLoja } from '../../common/id-deterministico';
import { validarTokenMP } from '../../common/mercadopago';
import { validarTokenPagBank } from '../../common/pagbank';
import {
  perfilEfetivo, listarPerfis, CAMPOS_CATALOGO, type PerfilCupom, aplicarNoPersonalizado, lerOperacaoNoPersonalizado, type OperacaoNoPersonalizado,
} from './cupom-perfis';
import { documentoDaVia, pedeDocumentoNaVia } from './documento-da-via';
import { blocoDaVia, lerAjusteDoPacote } from './pacote-da-via';
import { dadosDaViaDoDelivery, valorInformado } from './via-do-delivery';
import { canalNaVia, codigoDoCanal, rotuloDoCanal, tipoDoPedido } from '../../common/via-do-pedido';
import { emSaoPaulo, inicioDoPreparo, preparoDoTipo, quandoDoAgendado } from '../../common/pedido-agendado';
import {
  ajusteRepetidoDaLoja,
  gravarConfirmacao,
  linhasDaViaDoRepetido,
  marcaAbertaDoPedido,
  type MarcaDoRepetido,
  marcasDosPedidos,
  procurarPedidoIgual,
} from '../pedido-repetido/pedido-repetido';
import {
  enderecoEmLinha,
  itensDoPedidoDepois,
  linhasDoAlteradoNaCozinha,
  linhasDoAlteradoNoEntregador,
  avisaOStatusDepoisDaAlteracao,
  mudaACozinha,
  pedidaVencida,
  podeAlterarNoCanal,
  resumoDaMudanca,
  STATUS_ALTERAVEL,
  VALIDADE_DA_PEDIDA_MIN,
  valoresDepois,
  VERSAO_QUE_APLICA_ALTERACAO,
  VERSAO_QUE_TROCA_O_TIPO,
  VERSAO_QUE_MUDA_A_FORMA,
  lerObservacaoDaAlteracao,
  lerPagamentoDaAlteracao,
  lerTipoDaAlteracao,
  observacaoDepois,
  pagamentoNaPorta,
  pagoAntes,
  type Mudanca,
} from '../pedido-alterado/pedido-alterado';
import {
  VERSAO_QUE_DEVOLVE_NO_PIX,
  descricaoDoQueSai,
  devolucaoDaSaida,
  lerDescontos,
  reaisDe,
  soTiraItem,
  textoDaEquipeSemDevolucao,
  valorDaDevolucao,
} from '../pedido-alterado/devolucao-pix';
import { descontoRestanteCent, devolveItemNoPix, lerBaseDaDevolucao, temAdicionalPix } from '../pedido-alterado/devolucao-pix-base';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { AuthUser } from '../../auth/auth-user';
import { type ItemDaPerda, VendasService } from '../vendas/vendas.service';
import { PEDIDO_EXTERNO, SO_INGREDIENTES } from '../../common/embalagem-da-ficha';
import { gorjetaDoDetalhe } from '../../common/faturamento';
import {
  BENEFICIOS_DO_ESTORNO,
  type BeneficioDoEstorno,
  estornosAbertos,
  guardarEstornosPendentes,
  guardarFalhaDoEstorno,
  NOME_DO_BENEFICIO,
  resolverEstornoPendente,
} from './estorno-beneficio-pendente';
import { lerItensDaPerda } from '../vendas/itens-da-perda';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { CashbackService } from '../cashback/cashback.service';
import { canalGanhaCashback } from '../cashback/canais-sem-cashback';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { EdgeFlashSyncService } from '../sync/edge-flash-sync.service';
import { CardapioWebService } from '../integracoes/cardapio-web/cardapio-web.service';
import { acoesDoCardapioWeb, agendadoNoCardapioWeb, type AcaoCardapioWeb } from '../integracoes/cardapio-web/acoes-do-status';
import { IfoodService } from '../integracoes/ifood/ifood.service';
import { Food99Service } from '../integracoes/food99/food99.service';
import { AnotaAiService } from '../integracoes/anotaai/anotaai.service';
import { mesclarNoConfigDaIntegracao } from '../integracoes/config-da-integracao';
import { adaptar, DescontoCanal, PedidoNormalizado } from './adapters';
import { ligarItemDoCanal, variacoesPorCodigo } from './ligacao-do-item';
import { guardarBaixaPendente } from './baixa-pendente';
import { observarChamadasExternas } from '../../common/chamadas-externas';
import { botoesDaPortaria, pedidoJaPago } from '../../common/aviso-da-portaria';
import { sqlVistoCobreAlteracao } from '../../common/visto-do-kds';
import { canalAvisaPeloWhatsapp, grupoDoCanal, type GrupoDoCanal } from '../../common/grupo-do-canal';
import { conferirPixTransferido, type ConferenciaDoPixTransferido } from '../../common/pix-transferido';
import { ENTREGUE_COM_CODIGO } from '../../common/contestar-no-aplicativo';
import {
  ACOES_DO_CANAL,
  aceiteJaAvisado,
  destinosJaAvisados,
  enviadoHaPouco,
  enviosDoPedido,
  falhasDeEnvio,
  gravarEnvio,
  NaoEnviado,
  resumirEnvio,
  SEM_CREDENCIAL,
  type ResumoEnvio,
} from './pedido-envio';
import { avisosDoPronto } from './aviso-do-pronto';
import { canalJaTerminou, fimPeloCanal, marcarFimPeloCanal } from './entrega-fechada-pelo-canal';
// O pedido que já está no servidor da loja é aceito por ele, com o sinal de pé ou caído (ERR-1921).
import { ACAO_AVISADO_PELA_LOJA, DESTINO_DA_LOJA, pedidoNaLojaDesde, recusouPorEstarNaLoja } from './pedido-na-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */

const FLUXO = ['confirmado', 'pronto', 'despachado', 'concluido'];

/** A etapa seguinte no quadro (retirada pula "despachado"; o entregue pelo entregador vai a concluído) — ou null. */
export function proximaEtapa(etapa: string, tipo: string | null | undefined): string | null {
  if (etapa === 'entregue') return 'concluido';
  const i = FLUXO.indexOf(etapa);
  const p = i >= 0 && i < FLUXO.length - 1 ? FLUXO[i + 1] : null;
  return tipo === 'retirada' && p === 'despachado' ? 'concluido' : p;
}
/** O aviso do código de entrega ao cliente (não é aviso de status). */
const EVENTO_CODIGO = 'codigo_entrega';

/**
 * Opções do aceite. `avisoNoResumo`: o pedido que o ATENDENTE registrou (`robo-pedido.service`) e que a loja aceita na
 * hora já foi avisado ao cliente pelo resumo do registro, com a situação e o código de entrega — UM AVISO SÓ NO ACEITE
 * (regra do dono, 05/12/2026): o aceite não manda o "em produção" nem o código pelo WhatsApp; fica só a notificação do
 * cardápio online.
 *
 * `mesmoNaLoja` (ERR-1921): a pessoa aceita pela nuvem um pedido que já está no servidor da loja ("Aceitar assim mesmo") — o
 * servidor que não volta mais. Sem ela, o aceite recusa com o código `PEDIDO_NA_LOJA`. Fica na auditoria, com o `perfil`.
 */
export type OpcoesDoAceite = { avisoNoResumo?: boolean; mesmoNaLoja?: boolean; perfil?: string | null };

/** O que o "Quem leva?" mostra de cada entregador além da rota: só do MEI, se está disponível; e a pasta do motofrete. `null` = não li. */
export interface SituacaoNoDespacho {
  disponivel: boolean | null;
  pasta: SituacaoDaPasta | null;
}

/**
 * A gravação do despacho confere QUEM LEVA (V141, AE-8): o entregador do pedido como foi lido — ou já o escolhido agora (o mesmo
 * entregador que leu o QR no meio e o escolhido pela tela: a mesma intenção). O QR lido entre a leitura e a gravação (a reserva da
 * fila) faz a gravação não acontecer, e o `despachar` diz quem leu.
 */
function quemLevaComoLido(lido: string | null, escolhido: string | null): SQL {
  const comoLido = lido ? eq(pedidoExterno.entregadorId, lido) : isNull(pedidoExterno.entregadorId);
  return escolhido ? (or(comoLido, eq(pedidoExterno.entregadorId, escolhido)) as SQL) : comoLido;
}

// ===== A RECUSA DO PEDIDO QUE CAI NUM DIA FECHADO (ERR-1939, 24/12/2026) =====
// Com a loja fechada pelo dia especial, três pedidos do iFood entraram e foram aceitos sozinhos. A loja que LIGA a recusa
// (`RECUSAR_PEDIDO_EM_DIA_FECHADO` — nenhuma, de fábrica) não recebe mais esse pedido: ele NASCE cancelado na gravação do `ingest`.

/** O dia fechado em que o pedido caiu e a integração do canal, onde a recusa fica guardada até o aplicativo aceitar. */
/** O Pix transferido no recebimento do pedido, já conferido: na forma única ou em cada parte da divisão (na ordem dela). */
type PixDoPedido = { unica: ConferenciaDoPixTransferido | null; partes: (ConferenciaDoPixTransferido | null)[] };
type RecusaNoDiaFechado = { dia: string; nome: string; integracaoId: string };

/**
 * O tempo que o envio de agora tem para responder antes de alguém mandar a recusa de novo. O cancelamento do iFood são até quatro
 * chamadas de 10 s (o acesso, o detalhe, os motivos e o pedido de cancelar): passou disso, quem ia mandar caiu.
 */
const TEMPO_DO_ENVIO_DA_RECUSA_MS = 60_000;

/**
 * A rotina que reenvia os cancelamentos (iFood e 99, a cada 30 s) não manda a recusa que AINDA ESTÁ SAINDO: a pendência dela nasce
 * com o pedido, antes do primeiro envio, com o `naoAntesDe`. Sem isto, os dois mandariam juntos, o canal responderia "já cancelado"
 * a um deles e a recusa certa viraria falha (no iFood, um caso falso no Atendimento). Sem pendência assim, devolve a própria `ig`.
 */
export function semRecusaSaindo<T extends { config?: any }>(ig: T, agora: number = Date.now()): T {
  const pendentes = Object.entries((ig.config?.pendingCancels ?? {}) as Record<string, any>);
  const vao = pendentes.filter(([, p]) => !(Number(p?.naoAntesDe) > agora));
  if (vao.length === pendentes.length) return ig;
  return { ...ig, config: { ...ig.config, pendingCancels: Object.fromEntries(vao) } };
}

@Injectable()
export class DeliveryService {
  private readonly logger = new Logger('Delivery');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vendas: VendasService,
    private readonly producao: ProducaoPedidoService,
    private readonly cashback: CashbackService,
    private readonly fidelidade: FidelidadeService,
    private readonly events: EventEmitter2,
    private readonly flash: EdgeFlashSyncService,
    @Optional()
    @Inject(forwardRef(() => CardapioWebService))
    private readonly cardapioWeb?: CardapioWebService,
    @Optional()
    @Inject(forwardRef(() => IfoodService))
    private readonly ifood?: IfoodService,
    @Optional()
    @Inject(forwardRef(() => Food99Service))
    private readonly food99?: Food99Service,
    @Optional()
    @Inject(forwardRef(() => AnotaAiService))
    private readonly anotaai?: AnotaAiService,
    // Pedido do totem cancelado no hub → o GoGeM estorna o cartão/PIX (fila `aviso_integracao`).
    @Optional() private readonly gogemAviso?: GogemAvisoService,
    // Quem liberou o "reabrir pedido" fica na auditoria (o cancelamento já guardava no motivo).
    @Optional() private readonly auditoria?: AuditoriaService,
    // O código de entrega da loja na API oficial sai pelo próprio Regem (ERR-332).
    @Optional() private readonly whatsappOficial?: WhatsappCloudService,
    // O "entregador sem contato" na loja com o WhatsApp por QR sai pelo próprio Regem (Bloco 3) — o n8n não trata.
    @Optional() private readonly whatsappQr?: WhatsappService,
    // "Cheguei" na retirada (mig 354): a marca da Retirada e o botão no aviso de pronto. Opcional: os testes montam o
    // serviço sem ela (aí vale uma instância só com o banco).
    @Optional() private readonly chegadaInj?: ChegadaService,
    // A trava do pedido enquanto o cliente altera (mig 517): "Pronto", "Despachar" e "Entregar" recusam com ela valendo.
    // Opcional: os testes que montam o serviço sem ela seguem como antes.
    @Optional() private readonly travas?: PedidoTravaService,
    // C14/E4, P1c (o CPF na nota pelo atendente): a nota da venda e a troca dela. Opcional: sem ele, a loja conta como "não emite
    // pelo Regem" (o CPF fica no pedido e a equipe é avisada).
    @Optional() private readonly fiscal?: FiscalService,
    // A loja no iFood agora, na recusa do dia fechado (ERR-1939). Opcional: sem ele, a pausa que está no iFood não se confere, e o pedido entra.
    @Optional() private readonly orzuni?: OrzuniPausaService,
    // A retirada que ninguém busca (mig 629): o contador do cartão e a marca no cancelamento. Opcional, como a chegada.
    @Optional() private readonly retiradaInj?: RetiradaNaoBuscadaService,
  ) {}

  private retiradaLocal?: RetiradaNaoBuscadaService;
  private get retiradaNaoBuscada(): RetiradaNaoBuscadaService {
    return this.retiradaInj ?? (this.retiradaLocal ??= new RetiradaNaoBuscadaService(this.db));
  }

  private chegadaLocal?: ChegadaService;
  private get chegada(): ChegadaService {
    return this.chegadaInj ?? (this.chegadaLocal ??= new ChegadaService(this.db));
  }

  // ENVIA AO CANAL E REGISTRA (mig 305). `enviar` é o MESMO envio de sempre; aqui só se observa o
  // que saiu e se grava o resultado na linha do tempo do pedido (`pedido_envio`). Decisão do dono
  // (02/10/2026): registrar e mostrar, SEM mudar o envio — nada é reenviado, nada é barrado.
  // É chamado com `void` e por isso NUNCA rejeita (V3): o erro do envio é engolido como sempre
  // foi, e uma falha ao registrar só vira aviso no log.
  //
  // SERVIDOR DA LOJA (decisão do dono, 02/10/2026 — "pode corrigir o servidor da loja que não
  // avisa o canal"): a credencial dos canais fica só na NUVEM (a tabela `integracao` não desce
  // para a loja, e não deve: segredo de integração é da distribuição). Quando o envio não sai
  // por falta dela, a loja PEDE À NUVEM que envie (`pedirEnvioANuvem`), como já faz com o aviso
  // ao cliente. Loja que tiver a credencial local continua enviando direto, como sempre.
  private async enviarAoCanal(tenantId: string, row: any, acao: string, enviar: () => Promise<unknown>): Promise<ResumoEnvio | null> {
    try {
      // O canal já deu a entrega por terminada e a loja só conferiu o pagamento agora: dizer de novo rendia a recusa dele.
      if (row?.id && (await canalJaTerminou(this.db, tenantId, row, acao))) {
        const jaTerminou: ResumoEnvio = { resultado: 'enviado', motivo: 'o aplicativo já tinha dado a entrega por terminada', httpStatus: null, duracaoMs: null };
        await gravarEnvio(this.db, { tenantId, pedidoId: row.id, destino: String(row.canal), acao, ...jaTerminou });
        return jaTerminou;
      }
      const obs = await observarChamadasExternas(enviar);
      const r = resumirEnvio(obs);
      if (!r || !row?.id) return r;
      if (r.semCredencial && ehServidorLocal()) {
        void this.pedirEnvioANuvem(tenantId, row, acao); // o registro sai quando a nuvem responder
        return r;
      }
      await gravarEnvio(this.db, { tenantId, pedidoId: row.id, destino: String(row.canal), acao, ...r });
      return r;
    } catch (e: any) {
      this.logger.warn(`registro do envio ${row?.canal}/${acao} falhou: ${e?.message ?? e}`);
      return null;
    }
  }

  // ===== SERVIDOR DA LOJA → NUVEM: "envie este status ao canal por mim" =====
  // Um pedido por vez, NA ORDEM: o canal recusa "pronto" que chega antes do "aceito". A fila é
  // por pedido e só existe enquanto há envio em curso (não é estado de negócio).
  private readonly filaDoCanal = new Map<string, Promise<void>>();
  /** Esperas entre as tentativas de falar com a nuvem (≈ 8 min no total). */
  private esperasDoRepasse = [0, 5_000, 20_000, 60_000, 120_000, 300_000];

  /** Nunca rejeita (V3). */
  private pedirEnvioANuvem(tenantId: string, row: any, acao: string): Promise<void> {
    const anterior = this.filaDoCanal.get(row.id) ?? Promise.resolve();
    const atual = anterior
      .then(() => this.encaminharStatusParaNuvem(tenantId, row, acao))
      .catch((e: any) => this.logger.warn(`[status-canal] pedido ${row?.id} ${acao}: ${e?.message ?? e}`));
    this.filaDoCanal.set(row.id, atual);
    void atual.then(() => {
      if (this.filaDoCanal.get(row.id) === atual) this.filaDoCanal.delete(row.id);
    });
    return atual;
  }

  // A nuvem só aceita pedido que ela CONHECE (409 até o sync levar — a loja tenta de novo) e
  // responde o resultado do envio, que a loja grava na linha do tempo DELA. Sem ligação com a
  // nuvem configurada, fica registrado que nada saiu. Tentativas esgotadas = "falhou", com o
  // motivo — e a faixa de falhas do painel avisa o operador.
  private async encaminharStatusParaNuvem(tenantId: string, row: any, acao: string): Promise<void> {
    const registrar = (resultado: 'enviado' | 'falhou' | 'nao_enviado', motivo: string | null, httpStatus?: number | null) =>
      gravarEnvio(this.db, { tenantId, pedidoId: row.id, destino: String(row.canal), acao, resultado, motivo, httpStatus: httpStatus ?? null });
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) {
      await registrar('nao_enviado', 'este servidor (loja) não tem a credencial do canal e não está ligado à nuvem');
      return;
    }
    const corpo = JSON.stringify({
      pedidoId: row.id,
      acao,
      // O que MUDOU na loja e talvez ainda não tenha subido pelo sync.
      status: row.status ?? null,
      motivoCancelamento: row.motivoCancelamento ?? null,
    });
    let ultimo = 'sem resposta';
    for (const ms of this.esperasDoRepasse) {
      if (ms) await new Promise((r) => setTimeout(r, ms));
      try {
        const res = await fetch(`${nuvem}/delivery/status-da-loja`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sync-token': token },
          body: corpo,
          signal: AbortSignal.timeout(45_000), // a nuvem fala com o canal antes de responder
        });
        if (res.ok) {
          const j: any = await res.json().catch(() => null);
          const resultado = ['enviado', 'falhou', 'nao_enviado'].includes(j?.resultado) ? j.resultado : 'enviado';
          await registrar(resultado, j?.motivo ? String(j.motivo) : null, Number.isFinite(j?.httpStatus) ? j.httpStatus : null);
          return;
        }
        ultimo = `HTTP ${res.status}`;
        if (res.status !== 409 && res.status < 500) break; // recusa definitiva: não insiste
      } catch (e: any) {
        ultimo = e?.cause?.code ?? e?.name ?? e?.message ?? String(e);
      }
    }
    this.logger.warn(`[status-canal] a nuvem não enviou ${acao} do pedido ${row.id} ao ${row.canal} (${ultimo})`);
    await registrar('falhou', `a nuvem não atendeu o pedido de envio (${ultimo})`);
  }

  // NUVEM ← SERVIDOR DA LOJA: a loja pede que a nuvem envie um status ao canal. A empresa (e a
  // loja) vêm do token do servidor, nunca do corpo. Roda o MESMO envio que a nuvem faria se o
  // operador estivesse no painel dela, e devolve o resultado.
  async statusVindoDaLoja(
    ctx: { tenantId: string; unidadeId?: string | null; equipamentoId?: string | null },
    dto: any,
  ): Promise<{ ok: true; repetido?: true } & Pick<ResumoEnvio, 'resultado' | 'motivo' | 'httpStatus'>> {
    const id = String(dto?.pedidoId ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('pedidoId inválido');
    const acao = String(dto?.acao ?? '');
    // Só SERVIDOR DE LOJA pede envio: a credencial de um integrador (GoGeM) também é um
    // `servidor_local` (mig 290), mas não é loja — não fala com os canais em nome dela (V33).
    if (ctx.equipamentoId) {
      const r: any = await this.db.execute(sql`
        select integrador from equipamento where id = ${ctx.equipamentoId}::uuid and tenant_id = ${ctx.tenantId}`);
      if ((r.rows ?? r)[0]?.integrador) throw new ForbiddenException('Credencial de integração não envia status de pedido.');
    }
    const [row] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, id), eq(pedidoExterno.tenantId, ctx.tenantId)));
    if (!row) throw new ConflictException('Pedido ainda não chegou à nuvem — tente de novo.');
    // O servidor de uma loja não mexe no pedido de outra.
    if (ctx.unidadeId && row.unidadeId && row.unidadeId !== ctx.unidadeId)
      throw new ForbiddenException('Este pedido é de outra loja.');
    if (!ACOES_DO_CANAL[row.canal]?.includes(acao)) throw new BadRequestException(`Ação "${acao}" não existe para o canal ${row.canal}.`);
    // Resposta perdida → a loja repete; o canal não pode receber duas vezes.
    if (await enviadoHaPouco(this.db, ctx.tenantId, id, row.canal, acao))
      return { ok: true, repetido: true, resultado: 'enviado', motivo: null, httpStatus: null };
    // O canal já cancelou e a loja ainda não sabe: não se manda "pronto" de pedido cancelado.
    if (row.status === 'cancelado' && acao !== 'cancel') {
      const motivo = 'o pedido já está cancelado na nuvem';
      await gravarEnvio(this.db, { tenantId: ctx.tenantId, pedidoId: id, destino: row.canal, acao, resultado: 'nao_enviado', motivo });
      return { ok: true, resultado: 'nao_enviado', motivo, httpStatus: null };
    }
    const ped: any = {
      ...row,
      // o que mudou na loja e talvez ainda não tenha subido pelo sync
      motivoCancelamento: typeof dto?.motivoCancelamento === 'string' ? dto.motivoCancelamento.slice(0, 300) : row.motivoCancelamento ?? null,
    };
    const r = await this.statusBackPorAcao(ctx.tenantId, ped, acao);
    return { ok: true, resultado: r?.resultado ?? 'nao_enviado', motivo: r?.motivo ?? null, httpStatus: r?.httpStatus ?? null };
  }

  /** O envio do canal do pedido para uma ação já conferida (`ACOES_DO_CANAL`). */
  private statusBackPorAcao(tenantId: string, row: any, acao: string): Promise<ResumoEnvio | null> {
    switch (row.canal) {
      case 'ifood': return this.statusBackIfood(tenantId, row, acao as any);
      case '99food': return this.statusBackFood99(tenantId, row, acao as any);
      case 'anotaai': return this.statusBackAnotaAi(tenantId, row, acao as any);
      case 'cardapio_web': return this.statusBackCw(tenantId, row, acao as any);
      default: return Promise.resolve(null);
    }
  }

  // Status back para o Cardápio Web (API Aberta) — confirm/ready/dispatch/delivered/
  // finalize/cancel. Cada transição do Regem reflete no CW. Best-effort.
  private async statusBackCw(tenantId: string, row: any, acao: AcaoCardapioWeb): Promise<ResumoEnvio | null> {
    if (row?.canal !== 'cardapio_web' || !row?.externalId) return null;
    const cw = this.cardapioWeb;
    return this.enviarAoCanal(tenantId, row, acao, async () => {
      if (!cw) return SEM_CREDENCIAL();
      return cw.statusBack(tenantId, String(row.externalId), acao, row.motivoCancelamento ?? undefined);
    });
  }

  /**
   * A mudança de etapa do pedido do Cardápio Web, dita NA ORDEM que o canal aceita (`acoesDoCardapioWeb`, INT-R1-13): o
   * `dispatch` só sai depois do `ready` responder. No servidor da loja cada envio entra, na mesma ordem, na fila por
   * pedido que a nuvem atende. Nunca rejeita (V3): `enviarAoCanal` não lança.
   */
  private async statusBackCwEmOrdem(tenantId: string, row: any, acoes: AcaoCardapioWeb[]): Promise<void> {
    for (const acao of acoes) await this.statusBackCw(tenantId, row, acao);
  }

  // Status back para o iFood — confirm/ready/dispatch/cancel. Best-effort.
  private async statusBackIfood(
    tenantId: string,
    row: any,
    acao: 'confirm' | 'ready' | 'dispatch' | 'cancel',
  ): Promise<ResumoEnvio | null> {
    if (row?.canal !== 'ifood' || !row?.externalId) return null;
    const ifood = this.ifood;
    return this.enviarAoCanal(tenantId, row, acao, async () => {
      if (!ifood) return SEM_CREDENCIAL();
      const ig = await ifood.integracaoDoTenant(tenantId);
      if (!ig) return SEM_CREDENCIAL();
      const id = String(row.externalId);
      if (acao === 'confirm') await ifood.confirmar(ig, id);
      else if (acao === 'ready') await ifood.prontoRetirada(ig, id);
      else if (acao === 'dispatch') {
        // Pedido AGENDADO não pode ser despachado no iFood antes da janela marcada.
        // Se ainda não chegou a hora, NÃO enviamos o dispatch agora (o kanban local
        // segue operável; só a chamada ao iFood respeita o horário do cliente).
        const janela = row?.agendamento ? new Date(row.agendamento) : null;
        if (janela && !isNaN(janela.getTime()) && Date.now() < janela.getTime()) {
          this.logger.warn(
            `dispatch adiado ${id.slice(0, 8)}: pedido agendado para ${janela.toISOString()}`,
          );
          return new NaoEnviado('adiado: o pedido é agendado e o iFood só aceita a saída na hora marcada');
        }
        await ifood.despachar(ig, id);
      } else {
        // Blindagem: enfileira + reenvia até o iFood aceitar (não fire-and-forget).
        return ifood.cancelarComBlindagem(tenantId, id, row.motivoCancelamento ?? undefined);
      }
      return undefined;
    });
  }

  // Status back para o 99Food / DiDi Food — confirm/ready/delivered/cancel.
  // O cancel usa a blindagem (reenvio pelo poller) — não repetir o fire-and-forget
  // que reprovou a homologação do iFood. Best-effort nas demais transições.
  private async statusBackFood99(
    tenantId: string,
    row: any,
    acao: 'confirm' | 'ready' | 'delivered' | 'cancel',
  ): Promise<ResumoEnvio | null> {
    if (row?.canal !== '99food' || !row?.externalId) return null;
    const food99 = this.food99;
    return this.enviarAoCanal(tenantId, row, acao, async () => {
      if (!food99) return SEM_CREDENCIAL();
      const id = String(row.externalId);
      if (acao === 'cancel') {
        // Blindagem: reenfileira até o 99food aceitar (não fire-and-forget). A recusa do dia fechado leva o código dela (ERR-1939).
        const codigo = recusadoNoDiaFechado(row) ? CODIGO_NA_99_DO_DIA_FECHADO : undefined;
        return food99.cancelarComBlindagem(tenantId, id, row.motivoCancelamento ?? undefined, codigo);
      }
      const ig = await food99.integracaoDoTenant(tenantId);
      if (!ig) return SEM_CREDENCIAL();
      if (acao === 'confirm') return food99.confirmar(ig, id);
      if (acao === 'ready') return food99.pronto(ig, id);
      // Conclusão depende de COMO o pedido é atendido (doc oficial 99Food):
      //  • retirada (fulfillment_mode=1) → POST /order/order/finish (ERR-060);
      //  • entrega da 99 (delivery_type=1) → quem conclui é a 99 (orderFinish);
      //  • entrega própria (delivery_type=2) → /order/order/delivered (se o código do
      //    cliente já concluiu, a 99 só recusa — sem efeito).
      const raw = (row?.raw ?? {}) as any;
      if (row?.tipo === 'retirada' || Number(raw?.fulfillment_mode) === 1) return food99.finalizarRetirada(ig, id);
      if (Number(raw?.delivery_type) !== 1) return food99.entregue(ig, id);
      return new NaoEnviado('entrega feita pela 99: quem conclui é o canal', false); // nada a enviar
    });
  }

  // Status back para a Anota Aí — pronto / finalizar / cancelar. (O aceite acontece
  // no poller ao ingerir, então o "confirm" do kanban não reenvia.) Best-effort.
  private async statusBackAnotaAi(tenantId: string, row: any, acao: 'ready' | 'finalizar' | 'cancel'): Promise<ResumoEnvio | null> {
    if (row?.canal !== 'anotaai' || !row?.externalId) return null;
    const anotaai = this.anotaai;
    return this.enviarAoCanal(tenantId, row, acao, async () => {
      if (!anotaai) return SEM_CREDENCIAL();
      const ig = await anotaai.integracaoDoTenant(tenantId);
      if (!ig) return SEM_CREDENCIAL();
      const id = String(row.externalId);
      if (acao === 'ready') return anotaai.pronto(ig, id);
      if (acao === 'finalizar') return anotaai.finalizar(ig, id);
      return anotaai.cancelar(ig, id, row.motivoCancelamento ?? undefined);
    });
  }

  // Reflete localmente uma mudança de status que veio DO canal (ex.: a Anota Aí/
  // iFood avançou ou cancelou/concluiu o pedido). NÃO dispara status-back — o
  // evento já veio de lá. Idempotente e SÓ AVANÇA (não regride): usa a ordem do
  // fluxo pra impedir voltar um estado. `cancelado` é terminal (sempre aplica se
  // ainda não terminal). Usado pelos pollers (iFood/99food/Anota Aí).
  // Devolve 'adiado' quando o pedido ainda é 'novo' e a loja tem servidor local ligado: quem o
  // aceita é o servidor (venda, cozinha e a via na impressora da loja); avançá-lo aqui o tirava de
  // 'novo' sem nunca virar venda (ERR-251). Também com o servidor SEM SINAL, se ele já recebeu o pedido (ERR-1921). O poller com confirmação de leitura (iFood) não
  // confirma o evento, e ele volta no próximo polling; o que relê a lista (Anota Aí) aplica depois.
  // Devolve 'nao-encontrado' quando o pedido ainda NÃO está no Regem (INT-R2-02, auditoria de Integrações, 30/11/2026): antes
  // era o mesmo 'ignorado' de "já estava feito", e o cancelamento que o canal mandou ANTES da criação era confirmado sem
  // efeito — o pedido criado depois ficava "novo". Quem chama decide (o iFood guarda o cancelamento
  // para o pedido que vai chegar; a 99 pede o reenvio).
  // O "concluído" da entrega que o entregador da LOJA ainda vai acertar grava "entregue": quem conclui é a loja, com a forma e no
  // caixa dela (ERR-2110, `entrega-fechada-pelo-canal.ts`) — e o 'adiado' também vem daí, com a loja sem sinal.
  async refletirStatusExterno(
    tenantId: string,
    canal: string,
    externalId: string,
    novoStatus: 'pronto' | 'despachado' | 'concluido' | 'cancelado',
  ): Promise<'aplicado' | 'adiado' | 'ignorado' | 'nao-encontrado'> {
    const [row] = await this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          eq(pedidoExterno.canal, canal),
          eq(pedidoExterno.externalId, externalId),
        ),
      );
    if (!row) {
      this.logger.warn(`reflexo ${canal} → ${novoStatus}: pedido ${externalId.slice(0, 10)} não encontrado (externalId?)`);
      return 'nao-encontrado';
    }
    if (row.status === 'novo' && novoStatus !== 'cancelado' && (await this.aceiteFicaComALoja(tenantId, row.unidadeId ?? null, row.id))) {
      this.logger.debug(`reflexo ${canal} ${externalId.slice(0, 8)} → ${novoStatus} adiado: o servidor da loja ainda vai aceitar`);
      return 'adiado';
    }
    // Retirada não tem "em rota" (não há entregador). Um reflexo de 'despachado' vira
    // 'pronto' quando o pedido é retirada — aguardando o cliente buscar. (O "Prontos para
    // entrega" do Anota Aí já chega como 'pronto' desde o ERR-1885.)
    if (novoStatus === 'despachado' && row.tipo === 'retirada') novoStatus = 'pronto';
    // RETIRADA FINALIZADA PELO CANAL (ex.: Anota Aí check 3, "finalizado" = o cliente já levou). Auditoria do KDS
    // (11/11/2026): a loja finaliza a retirada no painel do canal e não no balcão do Regem — 610 retiradas da Anota Aí em
    // 60 dias ficaram "pronto" para sempre, com o cartão da cozinha aberto e o estoque sem baixar.
    //  · JÁ PAGA (online) ou SEM NADA A RECEBER (o prêmio cobriu tudo — pedido do dono, 25/12/2026): conclui de verdade — baixa
    //    o estoque, concilia, e o gatilho da mig 330 fecha o cartão;
    //  · A PAGAR NA RETIRADA: continua 'pronto' no Regem, porque concluir aqui lançaria um dinheiro que ninguém recebeu
    //    em caixa nenhum — a cobrança fica no balcão ("Cobrar e entregar", entregarBalcao). Mas a COZINHA terminou: o
    //    cartão sai do KDS como entregue.
    // O 'cancelado' da plataforma continua encerrando (não é rebaixado).
    const retiradaFinalizadaPeloCanal = novoStatus === 'concluido' && row.tipo === 'retirada';
    if (retiradaFinalizadaPeloCanal && !DeliveryService.retiradaPaga(row) && !nadaAReceberNaPorta(row)) {
      novoStatus = 'pronto';
      // Só os cartões ABERTOS fecham (o cancelado fica cancelado — `fecharCartoesEntregues`).
      // O fechamento é o EFEITO que o "finalizado" do canal pede (INT-R1-80, auditoria de Integrações d8e23ffe, V20/V43): antes a
      // falha ficava só no log, o reflexo seguia ("já está pronto" = 'ignorado') e o iFood recebia a confirmação de leitura do CON
      // com o cartão aberto na cozinha. Agora a falha LANÇA: o aviso não é confirmado, o canal repete e a repetição fecha o que
      // ficou aberto (idempotente: só mexe no aberto). A cobrança da retirada a pagar continua no balcão.
      if (row.comandaId) {
        try {
          await this.producao.fecharCartoesEntregues(tenantId, row.comandaId);
        } catch (e: any) {
          this.logger.warn(`retirada ${externalId.slice(0, 8)} finalizada pelo ${canal}: cartão não fechou — ${e?.message ?? e} — o canal repete`);
          throw new ServiceUnavailableException(`A retirada ${row.displayId ?? row.id} foi finalizada pelo ${canal}, mas o cartão da cozinha não fechou. Tente de novo.`);
        }
      }
    }
    // O CANCELAMENTO JÁ GRAVADO com a venda AINDA de pé (INT-R1-03): o estorno da primeira vez caiu depois de o "cancelado"
    // ser gravado, o aviso do canal ficou sem confirmação (abaixo) e voltou. Antes a repetição era descartada como "já
    // concluída" e a comanda ficava fechada, com a receita. Agora a repetição termina o que faltou (idempotente: o estorno
    // trava a comanda e sai se ela já está cancelada); se cair de novo, o aviso volta outra vez.
    if (row.status === 'cancelado' && novoStatus === 'cancelado') {
      if (!row.comandaId) return 'ignorado';
      const r = await this.desfazerVendaDoCancelado(tenantId, row, row.motivoCancelamento ?? `Cancelado pelo ${canal}`);
      if (r === 'falhou') throw new ServiceUnavailableException(`O pedido ${row.displayId ?? row.id} foi cancelado, mas a venda ainda não foi desfeita. Tente de novo.`);
      if (r === 'sem_venda') return 'ignorado';
      await this.comprovanteSemPainel(tenantId, row.id);
      this.events?.emit?.('pedido.cancelado', { tenantId, pedidoId: row.id });
      this.logger.warn(`reflexo ${canal} ${externalId.slice(0, 8)} → cancelado: a venda que tinha ficado de pé foi desfeita na repetição`);
      return 'aplicado';
    }
    // O PEDIDO JÁ CONCLUÍDO NO PAINEL com a baixa do estoque que falhou (DP-01 da conferência da R2, 30/11/2026): a conclusão
    // manual não segura a entrega e deixava a falha só no log; o "concluído" do canal que chegava depois era "já concluído" e
    // a saída nunca acontecia. Agora ele refaz a baixa que falta (idempotente pelo índice da saída); se cair de novo, o aviso
    // não é confirmado e o canal repete. A loja com servidor ligado conserta a dela lá (`BaixaDoConcluidoProcessor`).
    if (row.status === 'concluido' && novoStatus === 'concluido' && row.comandaId && !(await this.deferirParaEdge(tenantId, row.unidadeId ?? null))) {
      try {
        if ((await this.refazerBaixaDoConcluido(tenantId, row.comandaId)) === 'baixou')
          this.logger.warn(`reflexo ${canal} ${externalId.slice(0, 8)} → concluído: a baixa do estoque que tinha falhado foi feita na repetição`);
      } catch (e: any) {
        this.logger.error(`reflexo ${canal} ${externalId.slice(0, 8)} → concluído: a baixa do estoque falhou de novo (${e?.message ?? e}) — o canal repete`);
        throw new ServiceUnavailableException(`O pedido ${row.displayId ?? row.id} está concluído, mas a baixa do estoque falhou. Tente de novo.`);
      }
      return 'ignorado';
    }
    // Idempotente: já está no estado alvo ou já é terminal (não regride).
    if (row.status === novoStatus) return 'ignorado';
    if (row.status === 'cancelado' || row.status === 'concluido') return 'ignorado';
    // O QUE FICA GRAVADO: o que o canal disse, menos o "concluído" da entrega que a loja ainda tem de receber do entregador — essa
    // fica "entregue", esperando a conferência (ERR-2110). A leitura que falha lança: o aviso não é confirmado, e o canal repete.
    let alvo: typeof novoStatus | 'entregue' = novoStatus;
    if (novoStatus === 'concluido') {
      const fim = await fimPeloCanal(this.db, tenantId, row);
      if (fim === 'adiado' || fim === 'ignorado') {
        if (fim === 'adiado')
          this.logger.log(`reflexo ${canal} ${externalId.slice(0, 8)} → concluído adiado: a loja está sem sinal e pode já ter finalizado o pedido`);
        return fim;
      }
      alvo = fim;
    }
    // Não regride: só reflete se o alvo estiver ADIANTE do atual no fluxo
    // (cancelado é exceção — sempre encerra). RANK: novo<confirmado<pronto<despachado<entregue<concluido.
    const RANK: Record<string, number> = { novo: 0, confirmado: 1, pronto: 2, despachado: 3, entregue: 4, concluido: 5 };
    if (alvo !== 'cancelado') {
      if ((RANK[alvo] ?? 0) <= (RANK[row.status] ?? 0)) return 'ignorado';
    }
    // Os estados de onde o reflexo pode andar (os de antes do alvo): a gravação confere de novo no banco.
    const deOnde = Object.keys(RANK).filter((s) => RANK[s] < (RANK[alvo] ?? 0));
    const patch: any = { status: alvo };
    if (alvo === 'cancelado') {
      patch.canceladoEm = new Date();
      patch.motivoCancelamento = row.motivoCancelamento ?? `Cancelado pelo ${canal}`;
    } else if (alvo === 'pronto') {
      patch.prontoEm = new Date();
    } else if (alvo === 'despachado') {
      patch.despachadoEm = new Date();
    } else if (alvo === 'entregue') {
      patch.entregueEm = new Date(); // a entrega conta para o entregador hoje, e não no dia em que a loja conferir o pagamento
    } else {
      patch.concluidoEm = new Date();
    }
    const gravar = (dbOuTx: any) =>
      dbOuTx
        .update(pedidoExterno)
        .set(patch)
        .where(
          alvo === 'cancelado'
            ? // Um só cancela: se o painel concluiu ou cancelou no meio do caminho, ou o mesmo
              // evento chegou duas vezes, esta gravação não acha o pedido e nada se desfaz em dobro.
              and(eq(pedidoExterno.id, row.id), notInArray(pedidoExterno.status, ['cancelado', 'concluido']))
            : // Só para a frente (V43): se o painel concluiu/despachou ou outro reflexo passou à frente entre a leitura e
              // esta gravação (o poller da 99 pergunta a cada minuto), ela não acha o pedido e nada regride.
              and(eq(pedidoExterno.id, row.id), inArray(pedidoExterno.status, deOnde)),
        )
        .returning();
    // A CONCLUSÃO grava o status e a baixa do estoque JUNTOS (EST-R2-06): antes a baixa rodava depois, com a falha só no log
    // — o pedido ficava "concluído", o aviso do canal era confirmado e a repetição dele caía em "já concluído": a saída do
    // estoque nunca mais acontecia. Agora a baixa que falha desfaz o "concluído" e o aviso NÃO é confirmado (V20 ampliada):
    // o canal repete e a conclusão roda de novo, inteira. A baixa é idempotente pelo índice da saída (uma saída só).
    let upd: any;
    if (alvo === 'concluido') {
      try {
        [upd] = await this.db.transaction(async (tx: any) => {
          const r = await gravar(tx);
          // Sem nada a receber, o pedido já sai quitado, com a venda no que o cliente pagou (a mesma conta do balcão e do painel).
          if (r[0]) r[0] = await this.quitarSemReceber(tx, tenantId, r[0]);
          if (r[0]?.comandaId) await this.vendas.baixarEstoqueExterno(tenantId, r[0].comandaId, true, tx);
          return r;
        });
      } catch (e: any) {
        this.logger.error(`conclusão do pedido ${row.id} pelo ${canal} desfeita: a baixa do estoque falhou (${e?.message ?? e}) — o canal repete`);
        throw new ServiceUnavailableException(`O pedido ${row.displayId ?? row.id} não foi concluído: a baixa do estoque falhou. Tente de novo.`);
      }
    } else {
      [upd] = await gravar(this.db);
    }
    if (!upd) return 'ignorado';
    // O canal cancelou: a venda é desfeita e o pedido sai da cozinha — como no cancelamento do
    // painel — e o cashback e os pontos do pedido voltam (o cupom se perde).
    if (alvo === 'cancelado') {
      const desfeito = await this.desfazerVendaDoCancelado(tenantId, upd, patch.motivoCancelamento);
      await this.estornarBeneficiosDoCancelado(tenantId, upd);
      this.events?.emit?.('pedido.cancelado', { tenantId, pedidoId: upd.id }); // sai do roteiro do entregador (ERR-338)
      // A venda NÃO foi desfeita (o estorno caiu): o aviso do canal fica sem confirmação e volta — a repetição termina o
      // estorno (acima). Antes respondia "aplicado", o aviso era confirmado e a venda ficava de pé (INT-R1-03). Na loja só da
      // nuvem, o resgate da nuvem também desfaz o que sobrar (`CloudFallbackProcessor`, como o servidor da loja faz).
      if (desfeito === 'falhou')
        throw new ServiceUnavailableException(`O pedido ${upd.displayId ?? upd.id} foi cancelado, mas a venda ainda não foi desfeita. Tente de novo.`);
      if (desfeito === 'desfeita') await this.comprovanteSemPainel(tenantId, upd.id);
    }
    // Na conclusão, a baixa do estoque já entrou junto com o status (acima). O DINHEIRO não se concilia aqui (ERR-2110): o canal não
    // sabe se a loja recebeu, e o lançamento posto pela nuvem no caixa aberto não chegava ao fechamento do servidor da loja. O que
    // tem valor a receber não conclui por aqui: espera o "Finalizar", que grava a forma, o valor e o caixa juntos.
    if (alvo === 'entregue') await marcarFimPeloCanal(this.db, tenantId, upd);
    if (alvo === 'concluido' || alvo === 'entregue' || alvo === 'despachado') await this.viaQueEsperavaOKds(tenantId, upd);
    this.logger.log(`reflexo ${canal} ${externalId.slice(0, 8)} → ${alvo}${alvo === 'entregue' ? ' (falta a loja conferir o pagamento)' : ''}`);
    void this.dispararWebhook(tenantId, upd);
    return 'aplicado';
  }

  // PEDIDO CANCELADO SEM PASSAR PELO PAINEL — o canal cancelou (iFood, 99Food, Anota AI,
  // Cardápio Web) ou o cliente cancelou a própria encomenda. Antes só o status do pedido mudava:
  // a comanda seguia fechada com a receita e o card seguia na cozinha, avançando até "pronto".
  // Passa pelo MESMO serviço do cancelamento do painel: estorna os lançamentos da venda, cancela
  // a comanda, tira os cards do KDS (com o alerta de cancelado) e registra na auditoria.
  // Não há operador para dizer "perda ou reaproveitado": o estoque fica como está (no delivery a
  // baixa só acontece na conclusão) — a comida que já tinha sido feita se lança em Desperdício.
  // Nunca derruba o cancelamento do pedido, mas a falha não passa em silêncio. Diz o que FEZ (o servidor da loja só segue
  // para os benefícios quando desfez — `desfazerCanceladoQueDesceu`); os outros chamadores ignoram a resposta.
  private async desfazerVendaDoCancelado(
    tenantId: string,
    ped: { id: string; comandaId: string | null },
    motivo: string,
  ): Promise<'desfeita' | 'sem_venda' | 'falhou'> {
    if (!ped.comandaId) return 'sem_venda'; // nunca foi aceito: não há venda nem cozinha
    try {
      const [c] = await this.db
        .select({ status: comanda.status })
        .from(comanda)
        .where(and(eq(comanda.id, ped.comandaId), eq(comanda.tenantId, tenantId)));
      // Sem a venda aqui (ainda não desceu pelo sincronismo), ou já desfeita por outro caminho
      // (totem sem cupom fiscal): nada a estornar de novo.
      if (!c || c.status === 'cancelada') return 'sem_venda';
      // Dois cancelamentos juntos: o segundo espera a trava da comanda e acha a venda já desfeita — 'sem_venda', sem repetir
      // o aviso nem a auditoria (INT-R1-03).
      const r: { jaEstavaCancelada?: boolean } = await this.vendas.estornarVendaExterna(tenantId, null, 'servico', ped.comandaId, motivo, true);
      return r?.jaEstavaCancelada ? 'sem_venda' : 'desfeita';
    } catch (e: any) {
      this.logger.error(
        `pedido ${ped.id} cancelado, mas a venda/cozinha NÃO foi desfeita (comanda ${ped.comandaId}): ${e?.message ?? e}`,
      );
      return 'falhou';
    }
  }

  // PEDIDO QUE DESCEU CANCELADO COM A VENDA DE PÉ NO SERVIDOR DA LOJA (auditoria do KDS, 11/11/2026, O3). O canal cancelou
  // na nuvem antes de o aceite deste servidor subir: lá não havia venda para desfazer (`desfazerVendaDoCancelado` desiste
  // sem a comanda), e aqui a venda, o lançamento e o cartão na cozinha continuavam. Quem chama é o `EdgePedidosProcessor`,
  // só no servidor da loja. O MESMO desfazer do cancelamento pelo canal na nuvem: estorna a venda, cancela a comanda, tira
  // os cartões do KDS com o alerta de cancelado e audita; e devolve o cashback e os pontos que o aceite daqui creditou
  // (estornos com id tirado do pedido — V42 —, o mesmo lançamento se a nuvem também estornar). Idempotente: a venda
  // desfeita sai da consulta do processador (comanda 'cancelada'). Nunca rejeita.
  async desfazerCanceladoQueDesceu(
    tenantId: string,
    ped: { id: string; comandaId: string | null; clienteTelefone?: string | null; motivoCancelamento?: string | null; canal?: string | null },
  ): Promise<'desfeita' | 'sem_venda' | 'falhou'> {
    const motivo = ped.motivoCancelamento || `Cancelado pelo ${ped.canal ?? 'canal'}`;
    const r = await this.desfazerVendaDoCancelado(tenantId, ped, motivo);
    if (r !== 'desfeita') return r;
    await this.comprovanteSemPainel(tenantId, ped.id);
    await this.estornarBeneficiosDoCancelado(tenantId, ped);
    this.events?.emit?.('pedido.cancelado', { tenantId, pedidoId: ped.id }); // sai do roteiro do entregador (ERR-338)
    return r;
  }

  // Cancelamento estorna o cashback e os pontos de fidelidade do pedido — o mesmo em TODO caminho (painel, canal,
  // sistema, baixa administrativa). O cashback GANHO sempre sai; o GASTO volta se a loja configurou (o padrão é voltar);
  // o ponto é perda fixa (com o prêmio que ele gerou) e o prêmio usado volta. O CUPOM SE PERDE (decisão do dono, 28/10/2026,
  // a mesma de julho): o uso fica gravado — cancelar não devolve a cota, para ninguém cancelar de propósito e reusar.
  // Cada estorno é idempotente, roda em segundo plano com nova tentativa e nenhum derruba o cancelamento. Nunca rejeita.
  //
  // PROMO-R1-02 (V147, V118): cada benefício vira uma PENDÊNCIA durável (`estorno-beneficio-pendente.ts`) ANTES de qualquer
  // leitura — antes a opção "devolver o gasto" era lida aqui, fora das tentativas: falhando uma vez, nenhum estorno era chamado,
  // o cancelamento respondia sucesso e repeti-lo devolvia "já cancelado". Agora a opção é lida DENTRO de cada tentativa do
  // cashback, os pontos andam sozinhos, e o que não sair na hora a rotina `EstornoBeneficioProcessor` retoma até o desfecho.
  // `soOsAbertos`: o cancelamento REPETIDO de um pedido já cancelado retoma só o benefício cuja pendência ainda está aberta (o
  // cancelado por um caminho que não estornou ganha as pendências agora; o que já terminou não é chamado de novo).
  private async estornarBeneficiosDoCancelado(
    tenantId: string,
    ped: { id: string; clienteTelefone?: string | null },
    soOsAbertos = false,
  ) {
    await guardarEstornosPendentes(this.db, tenantId, ped.id);
    const quais = soOsAbertos ? await estornosAbertos(this.db, tenantId, ped.id) : BENEFICIOS_DO_ESTORNO;
    for (const beneficio of quais) void this.estornarComNovaTentativa(tenantId, ped.id, beneficio);
  }

  /**
   * A baixa administrativa das pendências (Financeiro) cancelou pedidos nunca aceitos: o cashback e os pontos deles voltam,
   * como em todo cancelamento — antes a baixa não estornava nada e o cliente ficava sem o que usou num pedido que a loja
   * nunca fez. Um pedido por vez (são os poucos parados há mais de 24 h), em segundo plano. Nunca rejeita.
   */
  @OnEvent(EVENTO_CANCELADOS_NA_BAIXA)
  async aoCancelarNaBaixa(p: { tenantId: string; pedidos: { id: string; clienteTelefone?: string | null }[] }) {
    for (const ped of p?.pedidos ?? []) await this.estornarBeneficiosDoCancelado(p.tenantId, ped);
  }

  /**
   * UMA tentativa do estorno de um benefício do pedido cancelado — a mesma na hora e na rotina (`EstornoBeneficioProcessor`).
   * O cashback lê a opção da loja a CADA tentativa (a leitura que falha é uma tentativa que falhou). Lança se não terminou.
   */
  async tentarEstornoDoBeneficio(tenantId: string, pedidoId: string, beneficio: BeneficioDoEstorno): Promise<void> {
    if (beneficio === 'fidelidade') {
      await this.fidelidade.estornarPedido(tenantId, pedidoId);
      return;
    }
    if (beneficio !== 'cashback') throw new Error(`benefício desconhecido no estorno: ${beneficio}`);
    const [cfgLoja] = await this.db
      .select({ estorna: cardapioConfig.cancelamentoEstornaCashback })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId))
      .limit(1);
    const devolverGasto = cfgLoja?.estorna !== false;
    // O estorno do cashback acha o telefone pelo extrato do pedido (o parâmetro do telefone não entra na conta).
    await this.cashback.estornarPedido(tenantId, pedidoId, undefined, devolverGasto);
  }

  /** Esperas entre as tentativas de um estorno de benefício (o serviço é idempotente: repetir não estorna em dobro). */
  private esperasDoEstorno = [0, 2_000, 10_000];

  /**
   * Um estorno de benefício com nova tentativa. Antes era `void … .catch(() => {})`: uma falha (banco ocupado, queda de
   * conexão) deixava o cliente com o cashback ganho de um pedido cancelado e ninguém sabia. Feito, a pendência fecha; esgotadas
   * as tentativas na hora, a falha fica na pendência (a rotina retoma) e o ERRO no log e na auditoria do pedido. Nunca rejeita (V3).
   */
  private async estornarComNovaTentativa(tenantId: string, pedidoId: string, beneficio: BeneficioDoEstorno): Promise<void> {
    const oQue = NOME_DO_BENEFICIO[beneficio];
    let ultimo = '';
    for (const ms of this.esperasDoEstorno) {
      if (ms) await new Promise((r) => setTimeout(r, ms));
      try {
        await this.tentarEstornoDoBeneficio(tenantId, pedidoId, beneficio);
        await resolverEstornoPendente(this.db, tenantId, pedidoId, beneficio);
        return;
      } catch (e: any) {
        ultimo = e?.message ?? String(e);
        this.logger.warn(`pedido ${pedidoId} cancelado: estorno de ${oQue} falhou (${ultimo}) — tentando de novo`);
      }
    }
    const pendente = await guardarFalhaDoEstorno(this.db, { tenantId, pedidoId, beneficio, erro: ultimo });
    this.logger.error(
      `pedido ${pedidoId} cancelado: ${oQue} NÃO estornado depois de ${this.esperasDoEstorno.length} tentativas: ${ultimo}` +
        (pendente ? ' — fica pendente, a rotina tenta de novo' : ' — e a pendência não foi guardada'),
    );
    await this.auditoria
      ?.registrar({
        tenantId,
        tipo: 'venda',
        acao: 'estorno_beneficio_falhou',
        origem: 'sistema',
        entidadeTipo: 'pedido_externo',
        entidadeId: pedidoId,
        detalhe: { beneficio: oQue, erro: ultimo.slice(0, 300), pendente },
      })
      .catch(() => undefined);
  }

  // Materializa (aceita) um pedido externo se ainda estiver 'novo'. Usado pelos pollers
  // (iFood/Anota) quando a plataforma CONFIRMA/avança o pedido por fora do kanban do
  // Regem — senão ele nunca vira produção e não aparece no KDS. Idempotente (só 'novo').
  // Loja com servidor local LIGADO: a nuvem NÃO aceita ('adiado') — o servidor aceita (é ele que
  // imprime a via e a produção na loja). Antes a nuvem aceitava assim mesmo: o iFood em 1 s, a
  // Anota Aí na consulta seguinte (~30 s); o pedido descia já aceito, o servidor o ignorava e nada
  // saía no papel — e, quando o servidor tinha aceitado antes, a venda ficava em DOBRO (ERR-251).
  // Servidor fora do ar: aceita aqui, como sempre, e o servidor imprime quando voltar — a não ser que ele JÁ tenha recebido o
  // pedido (ERR-1921): aí a venda é dele, e a daqui seria a segunda (três dos cinco pedidos em dobro vieram desta porta).
  async materializarSeNovoExterno(
    tenantId: string,
    canal: string,
    externalId: string,
  ): Promise<'aceito' | 'adiado' | 'ignorado' | 'nao-encontrado' | 'falhou'> {
    const [row] = await this.db
      .select({ id: pedidoExterno.id, status: pedidoExterno.status, unidadeId: pedidoExterno.unidadeId })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          eq(pedidoExterno.canal, canal),
          eq(pedidoExterno.externalId, externalId),
        ),
      );
    if (!row) return 'nao-encontrado';
    if (row.status !== 'novo') return 'ignorado';
    if (await this.aceiteFicaComALoja(tenantId, row.unidadeId ?? null, row.id)) return 'adiado';
    try {
      await this.aceitar(tenantId, null, row.id);
      return 'aceito';
    } catch (e: any) {
      if (recusouPorEstarNaLoja(e)) return 'adiado'; // desceu para a loja entre a conferência e o aceite
      this.logger.warn(`materializar ${canal} ${externalId.slice(0, 8)}: ${e?.message ?? e}`);
      // A venda NÃO nasceu e o pedido segue "novo" (INT-R1-02): 'falhou' — quem chama não confirma o evento ao canal (ele
      // volta e o aceite é repetido) nem anda o pedido para pronto sem venda. Antes era 'ignorado', igual a "já aceito". O
      // pedido fica em destaque na coluna Chegada (como o aceite automático que falha) para alguém ver. Se no meio alguém
      // aceitou, a gravação não acha 'novo' e vale o 'ignorado' de antes.
      const marcado = await this.db
        .update(pedidoExterno)
        .set({ autoAceiteFalhou: true })
        .where(and(eq(pedidoExterno.id, row.id), eq(pedidoExterno.status, 'novo'), isNull(pedidoExterno.comandaId)))
        .returning({ id: pedidoExterno.id })
        .catch(() => [{ id: row.id }]);
      return marcado.length ? 'falhou' : 'ignorado';
    }
  }

  // Lê o catálogo do Regem (categorias + produtos disponíveis no cardápio) para os
  // conectores EXPORTAREM pro marketplace (99food/Cardápio Web). Só produtos com
  // disponivel_cardapio=true. Retorna arrays crus (nome, codigo, preço, categoria; `preco_99` =
  // o preço na 99, mig 401 — quem usa é o export da 99, só com o direito `precos_na_99`).
  // canal: quando informado (ex.: '99food', 'cardapio_web'), exclui os produtos
  // pausados NAQUELE canal (produto.canais_pausados). Assim o toggle "Ativo no X"
  // do cadastro efetivamente tira o item do export daquela integração.
  async lerCatalogoParaExport(
    tenantId: string,
    canal?: string,
    // A 99 (INT-R1-16): lê TAMBÉM o pausado no canal e o esgotado — quem chama decide (`selecaoDaExportacao99`) e pausa
    // lá o que não vai; `unidadeId` = a loja da integração, para o esgotado só daquela loja.
    opcoes: { comPausados?: boolean; unidadeId?: string | null } = {},
  ): Promise<{ categorias: any[]; produtos: any[] }> {
    const c: any = await this.db.execute(sql`
      select id, nome from categoria_produto
      where tenant_id = ${tenantId} order by ordem asc nulls last, nome asc`);
    const filtroCanal = canal && !opcoes.comPausados
      ? sql`and (canais_pausados is null or not jsonb_exists(canais_pausados, ${canal}))`
      : sql``;
    // O TIRADO DE VENDA em alguma loja não é exportado (`common/fora-de-venda.ts`); com os pausados, vai marcado e quem chama o pausa lá.
    const filtroForaDeVenda = opcoes.comPausados ? sql`` : sql`and not ${sqlForaDeVenda('produto', null)}`;
    const p: any = await this.db.execute(sql`
      select id, nome, codigo, preco_venda, preco_custo, categoria_id, descricao, canais_pausados, preco_99,
             na_99, pausado_estoque,
             ${opcoes.unidadeId
               ? sql`exists (select 1 from produto_pausa_estoque pe
                              where pe.produto_id = produto.id and pe.unidade_id = ${opcoes.unidadeId}
                                and pe.pausado and pe.deleted_at is null)`
               : sqlForaDeVenda('produto', null)} as esgotado_na_loja
      from produto
      where tenant_id = ${tenantId} and deleted_at is null and disponivel_cardapio = true
      ${filtroCanal} ${filtroForaDeVenda}`);
    return { categorias: (c?.rows ?? c) ?? [], produtos: (p?.rows ?? p) ?? [] };
  }

  // Unidade padrão do tenant (matriz) — usada quando o pedido externo chega sem
  // unidade, senão fica com unidade_id null e some do painel filtrado por loja.
  private async unidadePadrao(tenantId: string): Promise<string | null> {
    const r: any = await this.db.execute(sql`
      select id from unidade
      where tenant_id = ${tenantId} and deleted_at is null
      order by (tipo = 'matriz') desc, created_at asc
      limit 1
    `);
    return (r?.rows ?? r)?.[0]?.id ?? null;
  }

  /**
   * Refaz a baixa do estoque do pedido JÁ concluído quando ela não aconteceu (DP-01 da conferência da R2, 30/11/2026): a
   * conclusão pelo painel, pelo entregador, pelo KDS do despacho ou pelo "Receber" não segura a entrega por causa do estoque e
   * deixava a falha só no log. Sem saída da venda ainda: baixa agora (a mesma `baixarEstoqueExterno`, idempotente pelo índice
   * da saída — uma saída só, mesmo com duas tentativas juntas). Devolve 'ja_baixado' (já tinha saída), 'baixou' ou
   * 'sem_saida' (o pedido não tem o que baixar). A falha da baixa sobe para quem chamou.
   */
  /** A baixa da conclusão manual caiu: o log com o motivo e a pendência durável que a rotina refaz (EST-R2-06). Nunca lança. */
  private async baixaDaConclusaoFalhou(tenantId: string, row: any, e: any): Promise<void> {
    this.logger.error(`baixa de estoque FALHOU no pedido ${row.id} (comanda ${row.comandaId}): ${e?.message ?? e}`);
    await guardarBaixaPendente(this.db, {
      tenantId,
      unidadeId: row.unidadeId ?? null,
      comandaId: row.comandaId,
      pedidoId: row.id ?? null,
      erro: e,
    });
  }

  async refazerBaixaDoConcluido(
    tenantId: string,
    comandaId: string,
  ): Promise<'ja_baixado' | 'baixou' | 'sem_saida' | 'venda_desfeita'> {
    // Tudo numa transação, com a trava da comanda (a do cancelamento) ANTES de olhar a saída (EST-R4-02): o cupom cancelado
    // no meio não ganha a baixa — 'venda_desfeita' —, e o que o cancelamento registrou (reaproveitado ou perda) fica.
    return this.db.transaction(async (tx: any) => {
      const temSaida = async () => {
        const r: any = await tx.execute(sql`
          select 1 from movimento_estoque
           where tenant_id = ${tenantId} and ref_tipo = 'venda' and ref_id = ${comandaId}::uuid and tipo = 'saida'
           limit 1`);
        return (r?.rows ?? r ?? []).length > 0;
      };
      const c: any = await tx.execute(sql`
        select status from comanda where tenant_id = ${tenantId} and id = ${comandaId}::uuid for update`);
      if ((c?.rows ?? c ?? [])[0]?.status === 'cancelada') return 'venda_desfeita';
      if (await temSaida()) return 'ja_baixado';
      if ((await this.vendas.baixarEstoqueExterno(tenantId, comandaId, true, tx)) === 'venda_desfeita') return 'venda_desfeita';
      return (await temSaida()) ? 'baixou' : 'sem_saida';
    });
  }

  // A nuvem deve adiar a materialização deste pedido para o EDGE? Sim quando NÃO
  // estamos no edge E a loja tem um servidor edge com heartbeat recente (~3 min).
  private deferirParaEdge(tenantId: string, unidadeId: string | null = null): Promise<boolean> {
    // Fonte única (edge-ativo.ts), agora POR UNIDADE: só defere ao edge se a LOJA do
    // pedido tem edge vivo — não basta o tenant ter algum (senão a filial materializaria
    // o pedido da matriz, e vice-versa).
    return edgeAtivo(this.db, tenantId, unidadeId);
  }

  /**
   * Quem aceita ESTE pedido é o servidor da loja? Sim com ele vivo (a regra acima) e também com ele sem sinal, se já recebeu o
   * pedido (ERR-1921, `pedido-na-loja.ts`): lá ele é aceito do mesmo jeito, e o aceite daqui seria a segunda venda.
   */
  private async aceiteFicaComALoja(tenantId: string, unidadeId: string | null, pedidoId: string): Promise<boolean> {
    if (await this.deferirParaEdge(tenantId, unidadeId)) return true;
    return (await pedidoNaLojaDesde(this.db, tenantId, pedidoId)) !== null;
  }

  /**
   * A LOJA FICOU SEM SINAL COM O PEDIDO NA MÃO (ERR-1921). O servidor dela aceita o pedido em segundos, mas o que ele pede à nuvem no
   * aceite não chega aqui: o iFood cancela em 8 minutos o pedido que ninguém confirma, e o cliente do cardápio fica sem o "pedido
   * aceito". A nuvem não aceita (seria a segunda venda): manda, UMA vez, o que a loja mandaria — o `confirm` do canal que o tem e, no
   * pedido do Regem, o aviso de aceito com o código de entrega —, pelas MESMAS portas em que a loja pede (`statusVindoDaLoja`,
   * `avisoVindoDaLoja`): se o pedido dela ainda chegar, é reconhecido como repetição. A marca `avisado_pela_loja` tira o pedido da
   * leitura do resgate. O canal que falhou não leva a marca ('falhou'): a volta seguinte tenta de novo.
   */
  async avisarAceitePelaLoja(tenantId: string, pedidoId: string): Promise<'avisado' | 'ja_avisado' | 'falhou' | 'ignorado'> {
    const [row] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, pedidoId), eq(pedidoExterno.tenantId, tenantId)));
    // O aceite da loja subiu (ou o canal cancelou) enquanto isso: nada a mandar por ela.
    if (!row || row.status !== 'novo' || row.comandaId) return 'ignorado';
    let avisou = false;
    if (ACOES_DO_CANAL[row.canal]?.includes('confirm')) {
      if (!(await enviadoHaPouco(this.db, tenantId, pedidoId, row.canal, 'confirm', 24 * 60))) {
        const r = await this.statusVindoDaLoja({ tenantId, unidadeId: row.unidadeId }, { pedidoId, acao: 'confirm' });
        if (r.resultado === 'falhou') return 'falhou';
        avisou = r.resultado === 'enviado';
      }
    } else if (DeliveryService.grupoCanal(row.canal) === 'regem' && !(await aceiteJaAvisado(this.db, tenantId, pedidoId))) {
      // Uma tentativa de cada, como no aceite: o que não sair fica no registro do próprio aviso.
      for (const evento of ['status', EVENTO_CODIGO])
        await this.avisoVindoDaLoja(tenantId, { pedidoId, evento, status: 'confirmado' }).catch((e: any) =>
          this.logger.warn(`pedido ${pedidoId}: o aviso "${evento}" em nome da loja não saiu — ${e?.message ?? e}`),
        );
      avisou = true;
    }
    await gravarEnvio(this.db, {
      tenantId,
      pedidoId,
      destino: DESTINO_DA_LOJA,
      acao: ACAO_AVISADO_PELA_LOJA,
      resultado: avisou ? 'enviado' : 'nao_enviado',
      motivo: avisou ? 'a loja está sem sinal: a nuvem avisou o aceite em nome dela' : 'a loja está sem sinal: não havia aviso a mandar em nome dela',
    });
    return avisou ? 'avisado' : 'ja_avisado';
  }

  // ===== Ingestão (edge → nós) =====
  // Recebe o pedido bruto do canal, normaliza e grava (dedup por external_id).
  // Se a unidade estiver em auto-aceitar, já vira venda + produção.
  async ingest(
    tenantId: string,
    unidadeId: string | null,
    canal: string,
    raw: any,
    extra?: {
      taxaEntrega?: number;
      cupom?: string;
      desconto?: number;
      trocoPara?: number;
      statusPagamento?: string;
      agendamento?: string | Date;
      profissional?: string;
      cnpj?: string;
      clienteTelefone2?: string;
      enderecoRua?: string;
      enderecoNumero?: string;
      enderecoReferencia?: string;
      enderecoBairro?: string;
      // CPF/CNPJ que o cliente informou PARA A NOTA (mig 285). No cardápio do Regem é opcional:
      // só quem quer o cupom fiscal preenche. O canal externo manda o dele no próprio payload.
      documentoCliente?: string;
      bandeira?: string;
      // A observação GERAL do pedido (mig 346) — só o nosso cardápio e o robô mandam; já limpa (`textoDaObservacao`).
      observacao?: string;
      clientRef?: string;
      retiradaTipo?: string; // 'encomenda' quando é pedido para data futura (mig 186)
      naoAutoAceitar?: boolean; // pula o aceite automático (ex.: totem "após pagamento")
      // Pedido IGUAL (mig 360): o cardápio online e o robô já perguntaram ao cliente — aqui não se marca.
      repetidoConferido?: boolean;
      // O CANAL JÁ ENCERROU ESTE PEDIDO? (INT-R4-01, auditoria de Integrações, rodada 4.) Chamado só com o pedido RECÉM-GRAVADO,
      // DEPOIS de gravar e ANTES do aceite automático; `true` = o desfecho guardado foi aplicado (o pedido não é aceito). Lança
      // = o desfecho não foi aplicado agora: o pedido fica gravado e 'novo', sem aceite, e o evento volta ao canal.
      antesDoAceite?: (row: typeof pedidoExterno.$inferSelect) => Promise<boolean>;
      // O CANAL JÁ DECIDIU ESTE PEDIDO — aceito lá, a caminho, encerrado (ERR-1939)? Perguntado só quando a recusa do dia fechado
      // valeria: o pedido que alguém já aceitou no aplicativo não é recusado, entra como sempre.
      canalJaDecidiu?: () => Promise<boolean>;
    },
  ) {
    const norm: PedidoNormalizado = adaptar(canal, raw);
    // Sem unidade explícita → cai na matriz (senão o pedido some do painel/KDS
    // filtrado por loja). Vale p/ iFood, Cardápio Web e demais marketplaces.
    if (!unidadeId) unidadeId = await this.unidadePadrao(tenantId);
    // Idempotência do pedido público (retry do cliente): mesmo client_ref = mesmo pedido.
    if (extra?.clientRef) {
      const [ja] = await this.db
        .select()
        .from(pedidoExterno)
        .where(
          and(
            eq(pedidoExterno.tenantId, tenantId),
            eq(pedidoExterno.clientRef, extra.clientRef),
          ),
        );
      if (ja) return ja;
    }
    if (norm.externalId) {
      const [ja] = await this.db
        .select()
        .from(pedidoExterno)
        .where(
          and(
            eq(pedidoExterno.tenantId, tenantId),
            eq(pedidoExterno.canal, canal),
            eq(pedidoExterno.externalId, norm.externalId),
          ),
        );
      // idempotente: webhook duplicado — e o pagamento online que o canal confirmou depois sai daqui (INT-R1-70)
      if (ja) return this.pagamentoConfirmadoPeloCanal(tenantId, unidadeId, ja, norm, extra);
    }
    // O PEDIDO QUE CAI NUM DIA FECHADO (ERR-1939): na loja que LIGOU a recusa ele nasce cancelado na gravação abaixo — o servidor da
    // loja nunca o vê como "novo". Desligada (de fábrica), nada é lido e nada muda.
    const recusa =
      unidadeId && !ehServidorLocal() && lojaRecusaNoDiaFechado(unidadeId)
        ? await this.recusaPeloDiaFechado(tenantId, unidadeId, canal, raw, norm, extra)
        : null;
    // O Nº do dia (o "#284" do card) é reservado NA TRANSAÇÃO que grava o pedido (`reservarNumeroDoDia`, INT-R1-81).
    // PEDIDO IGUAL EM ATÉ 30 MIN (mig 360, decisão 2A do dono): nos canais de fora o Regem não conversa com o cliente —
    // o pedido entra MARCADO e o painel, o KDS e a via avisam a equipe. A marca nasce NESTA gravação (nunca num update
    // depois: o servidor da loja poderia puxar o pedido no meio e aceitá-lo sem ela). "Mesmo cliente" = o cadastro,
    // achado antes de gravar pela mesma regra do vínculo (no iFood, pelo id do cliente na plataforma — o telefone é 0800).
    let clienteDoPedido: string | null = null;
    let repetidoDe: string | null = null;
    if (!recusa && !extra?.repetidoConferido && !extra?.agendamento) {
      try {
        clienteDoPedido = await this.resolverCliente(tenantId, {
          canal,
          raw,
          clienteTelefone: norm.clienteTelefone,
          clienteNome: norm.clienteNome,
        } as any);
        const aj = clienteDoPedido ? await ajusteRepetidoDaLoja(this.db, tenantId, unidadeId) : null;
        if (aj?.ativo)
          repetidoDe =
            (await procurarPedidoIgual(this.db, { tenantId, unidadeId, clienteId: clienteDoPedido, itens: norm.itens, minutos: aj.minutos }))
              ?.id ?? null;
      } catch (e: any) {
        // Informação a mais: nunca derruba a entrada do pedido.
        this.logger.warn(`pedido igual (${canal}): ${e?.message ?? e}`);
      }
    }
    let row: typeof pedidoExterno.$inferSelect;
    try {
      // A trava, o número e a gravação numa transação só (INT-R1-81): o número sai depois da trava e a trava só solta no
      // commit — dois pedidos que chegam juntos (o iFood e a Anota Aí da mesma loja, a 5 s um do outro) não leem o mesmo máximo.
      [row] = await this.db.transaction(async (tx) => {
        const numero = await this.reservarNumeroDoDia(tx, tenantId);
        const gravado = await tx
      .insert(pedidoExterno)
      .values({
        tenantId,
        unidadeId,
        canal,
        numero,
        ...(clienteDoPedido ? { clienteId: clienteDoPedido } : {}),
        repetidoDe,
        clientRef: extra?.clientRef ?? null,
        externalId: norm.externalId,
        // O pedido que nasce no Regem (cardápio, telefone, robô) tem um número só: o do Regem, também como código (pedido do
        // dono, 24/12/2026). O "#" marca o de outra plataforma que chegou sem o código de lá: o número é nosso, não o do app dela.
        displayId: norm.displayId ?? (grupoDoCanal(canal) === 'regem' ? String(numero) : `#${numero}`),
        clienteNome: norm.clienteNome,
        clienteTelefone: norm.clienteTelefone,
        tipo: norm.tipo,
        endereco: norm.endereco,
        itens: norm.itens as any,
        total: String(norm.total.toFixed(2)),
        formaPagamento: norm.formaPagamento,
        status: recusa ? 'cancelado' : 'novo',
        // Os carimbos de um cancelamento, na hora da própria entrada: `now()` é a hora da transação, a mesma do `criado_em`.
        ...(recusa ? { canceladoEm: sql`now()`, motivoCancelamento: MOTIVO_DO_DIA_FECHADO } : {}),
        taxaEntrega: String(Number(extra?.taxaEntrega ?? 0).toFixed(2)),
        cupom: extra?.cupom ?? null,
        desconto: String(Number(extra?.desconto ?? 0).toFixed(2)),
        trocoPara: extra?.trocoPara != null ? String(extra.trocoPara) : null,
        // Pago online (PIX/cartão/carteira) NÃO é "a pagar". extra.statusPagamento
        // (cardápio/gateway) tem precedência; senão usa o `pago` detectado no adapter. O pagamento online que o CANAL ainda
        // não confirmou (o Pix automático do Cardápio Web — INT-R1-70) entra 'aguardando': a mesma régua do Pix do nosso
        // cardápio (`sqlEsperaOPagamentoOnline`, `aguardandoPagamentoOnline`) — fora do painel e sem aceite até o canal confirmar.
        pago: extra?.statusPagamento === 'aprovado' ? true : norm.aguardaPagamentoOnline ? false : norm.pago ?? false,
        statusPagamento:
          extra?.statusPagamento ?? (norm.aguardaPagamentoOnline ? 'aguardando' : norm.pago ? 'aprovado' : 'na_entrega'),
        agendamento: extra?.agendamento ? new Date(extra.agendamento) : null,
        retiradaTipo: extra?.retiradaTipo ?? null, // encomenda (mig 186) — pedido p/ data futura
        profissional: extra?.profissional ?? null,
        cnpj: extra?.cnpj ?? null,
        clienteTelefone2: extra?.clienteTelefone2 ?? null,
        // O canal externo manda o endereço em campos separados; o nosso checkout também. O
        // que vem do `extra` (nosso) vence, porque é o que o cliente digitou aqui.
        enderecoRua: extra?.enderecoRua ?? norm.enderecoFiscal?.rua ?? null,
        enderecoNumero: extra?.enderecoNumero ?? norm.enderecoFiscal?.numero ?? null,
        enderecoReferencia: extra?.enderecoReferencia ?? null,
        enderecoBairro: extra?.enderecoBairro ?? norm.enderecoFiscal?.bairro ?? null,
        // Só a NFC-e usa estes três (grupo enderDest, que exige município e UF).
        enderecoCidade: norm.enderecoFiscal?.cidade ?? null,
        enderecoUf: norm.enderecoFiscal?.uf ?? null,
        enderecoCep: norm.enderecoFiscal?.cep ?? null,
        // O CNPJ com letras fica como veio (sem a pontuação, em maiúscula): só os números dele seriam outro documento.
        documentoCliente: documentoGuardado(extra?.documentoCliente ?? norm.documentoCliente) || null,
        bandeira: extra?.bandeira ?? null,
        // A observação geral: a do nosso cardápio e do robô (`extra`) ou a que o canal manda no pedido (INT-R1-79).
        observacao: textoDaObservacao(extra?.observacao ?? norm.observacao),
        // ===== Valores separados por origem (mig 241) =====
        // Aditivo: `total`, `desconto` e `taxa_entrega` acima seguem intocados. Estes campos
        // só são preenchidos pelos canais que informam o detalhe — quem não informa fica
        // null, e null aqui significa "o canal não disse", nunca "é zero".
        ...this.valoresDoPedido(norm, extra),
        raw: raw as any,
      })
      .returning();
        if (recusa) await this.guardarARecusa(tx, gravado[0], recusa);
        return gravado;
      });
    } catch (e: any) {
      // CORRIDA. A checagem "já existe?" lá em cima não protege nada sozinha: entre ela e este
      // insert cabe outra requisição. Acontece de verdade — o webhook da 99Food reenvia depois
      // de 6 s, e no iFood o poller e o webhook chegam juntos. O índice único do banco barra a
      // segunda (23505), e aqui a gente devolve o pedido que a primeira criou, em vez de
      // responder erro para uma entrega que, no fim, deu certo (o canal trataria como falha e
      // reenviaria de novo).
      if (e?.code === '23505') {
        // Mesmo client_ref (pedido do cardápio próprio, retry do cliente).
        if (extra?.clientRef) {
          const [ja] = await this.db
            .select()
            .from(pedidoExterno)
            .where(
              and(
                eq(pedidoExterno.tenantId, tenantId),
                eq(pedidoExterno.clientRef, extra.clientRef),
              ),
            );
          if (ja) return ja;
        }
        // Mesmo (canal, external_id) — o caso dos marketplaces, que era o que faltava.
        if (norm.externalId) {
          const [ja] = await this.db
            .select()
            .from(pedidoExterno)
            .where(
              and(
                eq(pedidoExterno.tenantId, tenantId),
                eq(pedidoExterno.canal, canal),
                eq(pedidoExterno.externalId, norm.externalId),
              ),
            );
          if (ja) return this.pagamentoConfirmadoPeloCanal(tenantId, unidadeId, ja, norm, extra);
        }
      }
      throw e;
    }

    // F2 (CRM): unifica a base — vincula o pedido a um cliente (por telefone) e
    // recalcula os agregados. Todos os canais passam por aqui. Best-effort.
    await this.vincularCliente(tenantId, row);

    // RECUSADO NO DIA FECHADO: o canal fica sabendo pelo caminho de sempre, ANTES de quem chamou confirmar a leitura do evento, e é
    // ele quem avisa o cliente. Sem venda, cozinha, via nem mensagem da loja. O que não sair agora já está guardado
    // (`guardarARecusa`): por isso o evento repetido, que acha o pedido lá em cima, não manda nada.
    if (recusa) {
      this.logger.warn(`pedido ${row.id} (${canal}) recusado: ${recusa.dia} é dia fechado (${recusa.nome})`);
      await this.statusBackPorAcao(tenantId, row, 'cancel');
      return row;
    }

    if (extra?.naoAutoAceitar) return row;
    // A conferência do desfecho do canal fica ENTRE a gravação e o aceite (INT-R4-01): o cancelamento que outra instância
    // guardou e confirmou enquanto este pedido esperava o detalhe é visto aqui — antes a guarda era lida ANTES do detalhe,
    // o aceite abria a venda e mandava à cozinha, e só depois o cancelamento a desfazia. O cancelamento que chega DEPOIS desta
    // conferência acha o pedido gravado e cancela pelo caminho de sempre; o aceite reserva só o pedido ainda 'novo'.
    if (extra?.antesDoAceite && (await extra.antesDoAceite(row))) {
      const [agora] = await this.db.select().from(pedidoExterno).where(eq(pedidoExterno.id, row.id));
      return agora ?? row;
    }
    return this.aceitarSeAutomatico(tenantId, unidadeId, row);
  }

  /**
   * O PEDIDO QUE ESTÁ ENTRANDO CAI NUM DIA FECHADO (ERR-1939)? A regra é a de `common/dia-fechado.ts`; aqui só se lê o que ela pede,
   * e só na loja que ligou a recusa. NUNCA rejeita e, na dúvida, NÃO recusa — cancelar o pedido do cliente não tem volta: a leitura
   * que falhou, a hora que o canal não mandou, o pedido que alguém já aceitou no aplicativo, o de antes de o dia ser marcado e o do canal
   * que a equipe reabriu entram como sempre, com o porquê no log.
   */
  private async recusaPeloDiaFechado(
    tenantId: string,
    unidadeId: string,
    canal: string,
    raw: any,
    norm: PedidoNormalizado,
    extra?: { naoAutoAceitar?: boolean; canalJaDecidiu?: () => Promise<boolean> },
  ): Promise<RecusaNoDiaFechado | null> {
    // `naoAutoAceitar`: o canal já encerrou o pedido, ou quem chama decide o aceite — não há o que recusar.
    if (!(CANAIS_QUE_RECUSAM as readonly string[]).includes(canal) || !norm.externalId || extra?.naoAutoAceitar) return null;
    const entraComoSempre = (porque: string): null => {
      this.logger.warn(`dia fechado: o pedido ${String(norm.externalId).slice(0, 8)} (${canal}) entra como sempre — ${porque}`);
      return null;
    };
    try {
      const nasceuEm = horaDoPedidoNoCanal(canal, raw);
      if (!nasceuEm) return entraComoSempre('o canal não disse a hora em que ele foi feito');
      const { agendado, para: agendadoPara } = horarioMarcado(canal, raw);
      if (agendado && !agendadoPara) return entraComoSempre('é agendado e o horário marcado não deu para ler');
      const momento = agendadoPara ?? nasceuEm;
      // Primeiro só os dias especiais (o do momento e a véspera, pela madrugada): no dia comum, é a única leitura.
      const { dia } = agoraEmSaoPaulo(momento);
      const especiais = especiaisDoTipo(await lerDiasEspeciais(this.db, tenantId, unidadeId, somarDias(dia, -1), dia), norm.tipo);
      if (!especiais.some((e) => e.funcionamento === 'fechada')) return null;
      const semana = await this.semanaDoTipo(tenantId, unidadeId, norm.tipo);
      const pedido = { canal, pago: norm.pago, nasceuEm, agendadoPara, agendado, semana, especiais };
      const fechado = recusaDoDiaFechado(pedido);
      if (!fechado) return null;
      const marcadoEm = await this.diaMarcadoEm(tenantId, fechado.id);
      if (!recusaDoDiaFechado({ ...pedido, marcadoEm })) return entraComoSempre('ele foi feito antes de o dia ser marcado como fechado');
      if (await extra?.canalJaDecidiu?.()) return entraComoSempre('ele já foi aceito ou encerrado no aplicativo');
      // A recusa pendente fica guardada na integração do canal: sem ela não há como avisar o aplicativo, e quem decide é a equipe.
      const doCanal = canal === 'ifood' ? this.ifood : canal === '99food' ? this.food99 : this.anotaai;
      const ig = await doCanal?.integracaoDoTenant(tenantId);
      if (!ig) return entraComoSempre('a loja não está ligada a este canal');
      // Por último: é a única pergunta que pode ir ao aplicativo.
      const aplicativos = { orzuni: this.orzuni, food99: this.food99 };
      const reabriu = await canalReabertoNoDia(this.db, aplicativos, { tenantId, unidadeId, canal, nasceuEm, momento, dia: fechado.dia, semana, especiais });
      return reabriu ? entraComoSempre(reabriu) : { ...fechado, integracaoId: ig.id };
    } catch (e: any) {
      return entraComoSempre(`não deu para conferir: ${e?.message ?? e}`);
    }
  }

  /** Quando o dia especial ficou como está (a última mudança dele): o pedido de antes disso entrou com a loja aberta. */
  private async diaMarcadoEm(tenantId: string, id: string | undefined): Promise<Date | null> {
    if (!id) return null;
    const r: any = await this.db.execute(sql`
      select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as em
        from horario_especial where tenant_id = ${tenantId}::uuid and id = ${id}::uuid`);
    const em = (r.rows ?? r)[0]?.em;
    return em ? new Date(em) : null;
  }

  /** O horário da semana que vale para o tipo do pedido, como no cardápio: a retirada só tem o dela com "um horário só" desligado. */
  private async semanaDoTipo(tenantId: string, unidadeId: string, tipo: string | null | undefined): Promise<any[]> {
    if (tipo === 'retirada' || tipo === 'local') {
      const r: any = await this.db.execute(sql`
        select c.horario_unico, c.horarios_retirada
          from cardapio_config c
         where c.tenant_id = ${tenantId}::uuid and (c.unidade_id = ${unidadeId}::uuid or c.unidade_id is null)
         order by (c.unidade_id is null), c.id
         limit 1`);
      const cfg = (r.rows ?? r)[0];
      if (cfg?.horario_unico === false) return Array.isArray(cfg.horarios_retirada) ? cfg.horarios_retirada : [];
    }
    return horarioDaSemanaDaLoja(this.db, tenantId, unidadeId);
  }

  /**
   * A MEMÓRIA DA RECUSA, na mesma transação do pedido (V147): o cancelamento pendente no canal e a auditoria. O processo que cair
   * entre gravar e mandar não a perde — a rotina do iFood e da 99 (`reconciliarCancels`) e a da Anota AI mandam por ele. Falhou aqui:
   * nada é gravado e o aviso do canal volta; o pedido cancelado no Regem sem a pendência seguiria vivo no aplicativo.
   */
  private async guardarARecusa(tx: any, row: typeof pedidoExterno.$inferSelect, recusa: RecusaNoDiaFechado): Promise<void> {
    const pedido = String(row.externalId);
    const pendentes = await marcarCancelPendente(tx, recusa.integracaoId, pedido, {
      motivo: MOTIVO_DO_DIA_FECHADO, // é por este nome que a rotina do iFood lê o motivo…
      reason: MOTIVO_DO_DIA_FECHADO, // …e por este, a da 99, com o código dela
      ...(row.canal === '99food' ? { reasonId: CODIGO_NA_99_DO_DIA_FECHADO } : {}),
      naoAntesDe: Date.now() + TEMPO_DO_ENVIO_DA_RECUSA_MS,
    });
    if (!pendentes[pedido]) throw new Error(`a recusa do pedido ${pedido.slice(0, 8)} não foi guardada (integração não achada)`);
    // Por último: a corrente da auditoria fica presa até o fim da transação.
    await this.auditoria?.registrarNaTransacao(tx, {
      tenantId: row.tenantId,
      unidadeId: row.unidadeId,
      atorId: null,
      atorPerfil: 'sistema',
      tipo: 'delivery',
      acao: 'recusou_pedido_de_dia_fechado',
      entidadeTipo: 'pedido_externo',
      entidadeId: row.id,
      detalhe: { canal: row.canal, numero: row.numero, dia: recusa.dia, nome: recusa.nome },
      origem: 'sistema',
    });
  }

  /**
   * O ACEITE AUTOMÁTICO da entrada do pedido (a loja com "aceitar automaticamente"), o mesmo para todos os canais.
   * P1: se a loja tem servidor edge ativo (modo local), a nuvem NÃO materializa — o pedido desce pelo sync e o edge o
   * processa localmente (KDS/estoque). Pedido que espera o pagamento online não é aceito na entrada: vai à cozinha quando
   * pagar (aoConfirmarPagamento). Público para quem grava com `naoAutoAceitar` e só depois decide: o pedido agendado do
   * cardápio (mig 455) confere o limite da janela ANTES do aceite — com o aceite dentro do `ingest`, o pedido que estourou
   * a janela já estava `confirmado`, o "desfazer" (só `status = 'novo'`) não o achava e o cliente recebia "encheu" com o
   * pedido indo à cozinha (achado do vigia de código, 19/11/2026). `opcoes` vai ao `aceitar` (o pedido do atendente).
   */
  async aceitarSeAutomatico(tenantId: string, unidadeId: string | null, row: any, opcoes: OpcoesDoAceite = {}): Promise<any> {
    const cfg = await this.configRaw(tenantId, unidadeId);
    if (!cfg?.autoAceitar || DeliveryService.aguardandoPagamentoOnline(row) || (await this.deferirParaEdge(tenantId, unidadeId))) return row;
    try {
      return await this.aceitar(tenantId, null, row.id, opcoes);
    } catch (e) {
      // Desceu para o servidor da loja no meio (ERR-1921): quem aceita é ele — não é "aceite que falhou".
      if (recusouPorEstarNaLoja(e)) return row;
      // Aceite automático falhou (ex.: produto sem cadastro): mantém 'novo',
      // mas sinaliza para aparecer em destaque na coluna Chegada. Só o pedido AINDA 'novo' (INT-R4-01): o que o canal
      // cancelou no meio do aceite perdeu a reserva e não é "aceite que falhou".
      const [flag] = await this.db
        .update(pedidoExterno)
        .set({ autoAceiteFalhou: true })
        .where(and(eq(pedidoExterno.id, row.id), eq(pedidoExterno.status, 'novo')))
        .returning();
      if (flag) return flag;
      const [agora] = await this.db.select().from(pedidoExterno).where(eq(pedidoExterno.id, row.id));
      return agora ?? row;
    }
  }

  /**
   * O NÚMERO DO DIA do pedido (o "#284" do card e dos avisos; mig 052), reservado DENTRO da transação que grava o pedido
   * (INT-R1-81, auditoria de Integrações R1 d8e23ffe). Antes o máximo era lido fora de qualquer transação e o pedido gravado
   * depois (com a procura do cliente e do pedido igual no meio): dois pedidos que chegavam juntos — na produção, um da Anota Aí
   * e um do iFood da mesma loja, a até 5 s um do outro, 32 vezes em 30 dias — liam o mesmo máximo e saíam com o mesmo número.
   *  · a trava é a LINHA da empresa (`for no key update`, nunca advisory lock — V10): serializa só os números da mesma empresa
   *    e não segura nenhuma gravação com chave estrangeira para ela (essas pedem `for key share`, compatível);
   *  · a ordem é trava → máximo + 1 → gravação, e a trava solta no commit;
   *  · o "dia" é o EXPEDIENTE da operação, das 6h às 6h (`common/expediente.ts`), no relógio do banco (`now()` da transação = o
   *    `criado_em` que a gravação vai ter) e nunca no fuso da sessão (V46; a mesma régua de `producao_pedido`). Até 02/01/2027 virava
   *    à meia-noite, e o número é a senha do delivery: o nº 1 das 00:05 saía com o nº 1 das 18h ainda na rua (pedido do dono).
   * Sem índice único (empresa, dia, número): a produção já tem 107 grupos repetidos e corrigir número de venda antiga não cabe.
   */
  private async reservarNumeroDoDia(tx: any, tenantId: string): Promise<number> {
    await tx.execute(sql`select 1 from empresa where id = ${tenantId}::uuid for no key update`);
    const nq: any = await tx.execute(sql`
      select coalesce(max(numero), 0) + 1 as n from pedido_externo
       where tenant_id = ${tenantId}::uuid
         and criado_em >= ${INICIO_DO_EXPEDIENTE_SQL}`);
    return Number((nq.rows ?? nq)[0].n) || 1;
  }

  /**
   * O PAGAMENTO ONLINE QUE O CANAL CONFIRMOU DEPOIS (INT-R1-70). O pedido entrou esperando o pagamento (o Pix automático do
   * Cardápio Web em `pending_online_payment` → `status_pagamento = 'aguardando'`) e o MESMO pedido volta do canal — o aviso de
   * mudança de situação ou a consulta — já sem a espera e com o pagamento liquidado. A confirmação é uma gravação condicional
   * (`pago = false` e `aguardando`, o pedido não cancelado — V116): só uma das chegadas repetidas ou simultâneas a faz, e só ela
   * libera o aceite automático, uma vez. O que o canal ainda não confirmou, o já pago, o cancelado e os canais que não informam
   * a espera (`aguardaPagamentoOnline` ausente) seguem como estão.
   */
  private async pagamentoConfirmadoPeloCanal(
    tenantId: string,
    unidadeId: string | null,
    ja: typeof pedidoExterno.$inferSelect,
    norm: PedidoNormalizado,
    extra?: { naoAutoAceitar?: boolean; antesDoAceite?: (row: typeof pedidoExterno.$inferSelect) => Promise<boolean> },
  ): Promise<any> {
    if (ja.statusPagamento !== 'aguardando' || ja.pago === true) return ja;
    if (norm.aguardaPagamentoOnline !== false || norm.pago !== true) return ja;
    const [pago] = await this.db
      .update(pedidoExterno)
      .set({ pago: true, statusPagamento: 'aprovado' })
      .where(
        and(
          eq(pedidoExterno.id, ja.id),
          eq(pedidoExterno.tenantId, tenantId),
          eq(pedidoExterno.pago, false),
          eq(pedidoExterno.statusPagamento, 'aguardando'),
          ne(pedidoExterno.status, 'cancelado'),
        ),
      )
      .returning();
    if (!pago) {
      // Outra chegada confirmou antes (ou o pedido foi cancelado no meio): vale o que está gravado.
      const [agora] = await this.db.select().from(pedidoExterno).where(eq(pedidoExterno.id, ja.id));
      return agora ?? ja;
    }
    this.logger.log(`pedido ${pago.id} (${pago.canal}): o canal confirmou o pagamento online — liberado para o aceite`);
    if (pago.status !== 'novo' || extra?.naoAutoAceitar) return pago;
    if (extra?.antesDoAceite && (await extra.antesDoAceite(pago))) {
      const [agora] = await this.db.select().from(pedidoExterno).where(eq(pedidoExterno.id, pago.id));
      return agora ?? pago;
    }
    return this.aceitarSeAutomatico(tenantId, pago.unidadeId ?? unidadeId, pago);
  }

  // Normaliza telefone BR p/ chave do cliente: só dígitos, sem DDI 55 (fica DDD+numero).
  // Recalcula os valores por origem (mig 241) dos pedidos ANTIGOS, a partir do payload cru
  // que já guardávamos em pedido_externo.raw desde a mig 039. Nada se perdeu: o `benefits`
  // do iFood, o `shop_subside_price` do 99food e o `discounts[]` do Anota Aí/CW estão todos
  // lá — só nunca foram lidos. Reusa o MESMO adaptador do ingest (zero lógica duplicada),
  // então o histórico fica idêntico ao que um pedido novo produziria.
  // Idempotente: só toca em linha que ainda não foi preenchida (valor_bruto null).
  async backfillValores(tenantId: string, opts?: { limite?: number; canal?: string }) {
    const limite = Math.min(Math.max(Number(opts?.limite) || 500, 1), 5000);
    const canal = String(opts?.canal ?? '').trim();
    const linhas = await this.db
      .select({ id: pedidoExterno.id, canal: pedidoExterno.canal, raw: pedidoExterno.raw })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          isNull(pedidoExterno.valorBruto),
          isNotNull(pedidoExterno.raw),
          canal ? eq(pedidoExterno.canal, canal) : undefined,
        ),
      )
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(limite);

    let atualizados = 0;
    let semDado = 0;
    const falhas: { id: string; erro: string }[] = [];
    for (const l of linhas) {
      try {
        // O ingest normaliza o envelope antes de adaptar; aqui o raw já é o pedido em si.
        const norm = adaptar(l.canal, l.raw as any);
        const valores = this.valoresDoPedido(norm);
        if (!Object.keys(valores).length) {
          semDado++; // canal sem extração detalhada (ou payload antigo sem os campos)
          continue;
        }
        await this.db
          .update(pedidoExterno)
          .set(valores as any)
          .where(and(eq(pedidoExterno.id, l.id), eq(pedidoExterno.tenantId, tenantId)));
        atualizados++;
      } catch (e: any) {
        // Um payload estranho não pode derrubar o lote inteiro — registra e segue.
        falhas.push({ id: l.id, erro: String(e?.message ?? e).slice(0, 160) });
      }
    }
    const resumo = { lidos: linhas.length, atualizados, semDado, falhas: falhas.length };
    this.logger.log(
      `backfill de valores${canal ? ` [${canal}]` : ''}: ${JSON.stringify(resumo)}` +
        (falhas.length ? ` primeiras falhas: ${JSON.stringify(falhas.slice(0, 3))}` : ''),
    );
    // `restam` diz se vale rodar de novo (o lote é limitado de propósito).
    return { ...resumo, falhasDetalhe: falhas.slice(0, 20), restam: linhas.length === limite };
  }

  // Monta as colunas de valor separadas por origem (mig 241) a partir do que o adaptador
  // do canal conseguiu extrair. Regras:
  //  • só grava o que o canal DECLAROU — nada de estimar, senão o faturamento mente;
  //  • separa desconto da LOJA (custo dela) do desconto do MARKETPLACE (volta no repasse);
  //  • confere se o bruto declarado bate com a soma dos itens e LOGA a divergência — é assim
  //    que a gente enxerga o preço de adicional que os marketplaces não mandam.
  private valoresDoPedido(norm: PedidoNormalizado, extra?: any): Record<string, any> {
    const descontos = norm.descontos ?? [];
    const extras = norm.taxasExtras ?? [];
    if (!descontos.length && norm.valorBruto == null && !norm.pagamentos?.length && !extras.length) {
      // Canal ainda sem extração detalhada — não inventa nada.
      return {};
    }
    const somaPor = (quem: DescontoCanal['quemBanca']) =>
      descontos.filter((d) => d.quemBanca === quem).reduce((a, d) => a + (Number(d.valor) || 0), 0);
    // 'indefinido' entra como desconto da LOJA por prudência contábil: assumir que o
    // marketplace banca infla o "a receber" e cria cobrança indevida no repasse.
    const descLoja = Number((somaPor('loja') + somaPor('indefinido')).toFixed(2));
    const descMkt = Number(somaPor('marketplace').toFixed(2));

    const somaItens = Number(
      (norm.itens ?? [])
        .reduce((a, i) => a + (Number(i.precoUnitario) || 0) * (Number(i.quantidade) || 1), 0)
        .toFixed(2),
    );
    if (norm.valorBruto != null && Math.abs(norm.valorBruto - somaItens) > 0.01) {
      // Não é erro fatal: os marketplaces mandam só o NOME do adicional, então a soma dos
      // itens costuma ficar ABAIXO do bruto real. Logar expõe o tamanho do buraco.
      this.logger.warn(
        `valores: bruto declarado (${norm.valorBruto.toFixed(2)}) != soma dos itens ` +
          `(${somaItens.toFixed(2)}) — diferença ${(norm.valorBruto - somaItens).toFixed(2)} ` +
          `(provável preço de complemento não informado pelo canal)`,
      );
    }
    return {
      valorBruto: norm.valorBruto != null ? String(norm.valorBruto.toFixed(2)) : null,
      descontoLoja: String(descLoja.toFixed(2)),
      descontoMarketplace: String(descMkt.toFixed(2)),
      descontos: descontos.length ? (descontos as any) : null,
      pagamentos: norm.pagamentos?.length ? (norm.pagamentos as any) : null,
      taxaEntregaDono: norm.taxaEntregaDono ?? null,
      valorPagoCliente:
        norm.valorPagoCliente != null ? String(norm.valorPagoCliente.toFixed(2)) : null,
      taxasExtras: String(
        extras.reduce((a, f) => a + (Number(f.valor) || 0), 0).toFixed(2),
      ),
      taxasExtrasDetalhe: extras.length ? (extras as any) : null,
      // O troco vinha só do `extra`; agora o adaptador também pode trazê-lo no detalhe de
      // pagamento (Anota Aí manda em `changeFor` e isso se perdia).
      trocoPara:
        extra?.trocoPara != null
          ? String(extra.trocoPara)
          : (norm.pagamentos ?? []).find((p) => p.troco != null)?.troco?.toString() ?? null,
    };
  }

  private static normTel(raw?: string | null): string {
    let d = String(raw ?? '').replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    return d;
  }

  // Vincula o pedido a um cliente (find-or-create por telefone) e recalcula os
  // agregados de CRM daquele cliente. Unifica a base de TODOS os canais; escopado
  // por tenant; idempotente. Best-effort: nunca derruba o ingest do pedido.
  // Canais de número MASCARADO (marketplace): o telefone é um proxy/relay que se
  // repete entre clientes e expira — não serve de identidade. Identidade = id do
  // cliente no canal (raw.customer.id). 99food hoje entrega nº real → fica no fluxo
  // por telefone (revisar se bloquearem no futuro).
  private static readonly CANAIS_PROXY = ['ifood'];

  // Resolve (ou cria) o cliente do pedido, ciente do canal. Marketplace-proxy indexa
  // por (origem, origem_id); demais canais por telefone real. null = não vincular.
  private async resolverCliente(
    tenantId: string,
    row: typeof pedidoExterno.$inferSelect,
  ): Promise<string | null> {
    const canal = String(row.canal ?? '');
    if (DeliveryService.CANAIS_PROXY.includes(canal)) {
      const extId = String((row.raw as any)?.customer?.id ?? '').trim();
      if (!extId) return null; // sem índice confiável → não funde clientes distintos
      let [c] = await this.db
        .select({ id: cliente.id })
        .from(cliente)
        .where(and(eq(cliente.tenantId, tenantId), eq(cliente.origem, canal), eq(cliente.origemId, extId)));
      if (!c) {
        try {
          [c] = await this.db
            .insert(cliente)
            .values({ tenantId, telefone: null, nome: row.clienteNome ?? null, origem: canal, origemId: extId })
            .returning({ id: cliente.id });
        } catch {
          [c] = await this.db
            .select({ id: cliente.id })
            .from(cliente)
            .where(and(eq(cliente.tenantId, tenantId), eq(cliente.origem, canal), eq(cliente.origemId, extId)));
        }
      }
      return c?.id ?? null;
    }
    // 99 SEM o celular (desde 01/12/2026 a 99 manda o número VIRTUAL no lugar — `common/telefone-da-99.ts`): o número virtual
    // não é do cliente e a 99 o reaproveita entre clientes — virar cadastro por ele criava um cliente novo a cada pedido e,
    // na volta do número, juntava clientes diferentes. A identidade passa a ser o `uid` da 99 (estável: 725 uids × 727
    // celulares em 1.026 pedidos): o cadastro que um pedido anterior do mesmo uid já usava (o da época do celular) ou o
    // cadastro do canal por (origem, origem_id), como o iFood; sem uid, não vincula.
    if (canal === '99food' && semCelularDa99(row.raw)) return this.clienteDa99PeloUid(tenantId, row);
    // Canais de número real: identidade por telefone.
    const tel = DeliveryService.normTel(row.clienteTelefone);
    if (tel.length < 10) return null;
    let [c] = await this.db
      .select({ id: cliente.id })
      .from(cliente)
      .where(and(eq(cliente.tenantId, tenantId), eq(cliente.telefone, tel)));
    if (!c) {
      try {
        [c] = await this.db
          .insert(cliente)
          .values({ tenantId, telefone: tel, nome: row.clienteNome ?? null })
          .returning({ id: cliente.id });
      } catch {
        // Corrida: outra requisição criou o mesmo (tenant, telefone) — rebusca.
        [c] = await this.db
          .select({ id: cliente.id })
          .from(cliente)
          .where(and(eq(cliente.tenantId, tenantId), eq(cliente.telefone, tel)));
      }
    }
    return c?.id ?? null;
  }

  /**
   * O cliente da 99 pelo `uid` (o pedido sem o celular — ver `resolverCliente`): (1) o cadastro do canal por (origem
   * '99food', origem_id = uid); (2) o cadastro que o pedido mais recente do MESMO uid já usava (os pedidos antigos, com o
   * celular, estão ligados ao cadastro por telefone — o histórico continua num lugar só); (3) um cadastro novo do canal, sem
   * telefone. O índice único (tenant, origem, origem_id) segura a corrida de dois pedidos do mesmo cliente.
   */
  private async clienteDa99PeloUid(tenantId: string, row: typeof pedidoExterno.$inferSelect): Promise<string | null> {
    const uid = String((row.raw as any)?.receive_address?.uid ?? '').trim();
    if (!uid) return null;
    const pelaOrigem = async () =>
      (
        await this.db
          .select({ id: cliente.id })
          .from(cliente)
          .where(and(eq(cliente.tenantId, tenantId), eq(cliente.origem, '99food'), eq(cliente.origemId, uid)))
      )[0]?.id ?? null;
    const daOrigem = await pelaOrigem();
    if (daOrigem) return daOrigem;
    const r: any = await this.db.execute(sql`
      select p.cliente_id::text as id
        from pedido_externo p
       where p.tenant_id = ${tenantId}::uuid and p.canal = '99food' and p.id <> ${row.id}::uuid
         and p.cliente_id is not null
         and p.raw->'receive_address'->>'uid' = ${uid}
         and not ${sqlSemCelularDa99(sql`p.raw`)}
       order by p.criado_em desc
       limit 1`);
    const anterior = ((r?.rows ?? r ?? [])[0]?.id as string | undefined) ?? null;
    if (anterior) return anterior;
    try {
      const [c] = await this.db
        .insert(cliente)
        .values({ tenantId, telefone: null, nome: row.clienteNome ?? null, origem: '99food', origemId: uid })
        .returning({ id: cliente.id });
      return c?.id ?? null;
    } catch {
      // Corrida: outro pedido do mesmo cliente criou o cadastro agora (índice único por origem) — rebusca.
      return pelaOrigem();
    }
  }

  /**
   * O telefone em que o cashback do pedido entra (o extrato é por telefone): o do pedido, e só nos canais do próprio Regem — o
   * cardápio (com o pedido do atendente), o pedido manual do painel e o totem da loja (`canais-sem-cashback.ts`). Regra do dono de
   * 22/12/2026: "cashback do cardápio Regem é só para compras no Regem, pedidos de outras plataformas não geram cashback" — o iFood,
   * a 99, o Anota AI, o Keeta, o Cardápio Web e todo canal novo: nenhum telefone, nenhum crédito.
   * Com isso o celular da 99 sem o número (o do pedido anterior do mesmo uid, ERR-1200) deixou de ser usado aqui: a 99 não credita.
   * `tenantId` fica na assinatura dos chamadores e dos testes.
   */
  async telefoneDoCashback(
    _tenantId: string,
    row: { id: string; canal?: string | null; raw?: unknown; clienteTelefone?: string | null },
  ): Promise<string | null> {
    if (!canalGanhaCashback(row.canal)) return null;
    return row.clienteTelefone ?? null;
  }

  /** O cashback do pedido aceito, no telefone de `telefoneDoCashback`. Não rejeita: a falha fica no log (V3). */
  private async creditarCashbackDoPedido(tenantId: string, row: typeof pedidoExterno.$inferSelect): Promise<void> {
    try {
      const telefone = await this.telefoneDoCashback(tenantId, row);
      if (!telefone) return;
      await this.cashback.creditarPedido(tenantId, {
        telefone,
        clienteId: row.clienteId ?? undefined,
        pedidoId: row.id,
        total: Number(row.total),
        taxaEntrega: Number(row.taxaEntrega),
        gorjeta: gorjetaDoDetalhe(row.taxasExtrasDetalhe), // fora da base do cashback (PROMO-R1-09)
      });
    } catch (e: any) {
      this.logger.warn(`pedido ${row.id}: o cashback não foi creditado (${e?.message ?? e})`);
    }
  }

  private async vincularCliente(tenantId: string, row: typeof pedidoExterno.$inferSelect) {
    try {
      const clienteId = await this.resolverCliente(tenantId, row);
      if (!clienteId) return;
      const c = { id: clienteId };
      if (!row.clienteId) {
        await this.db
          .update(pedidoExterno)
          .set({ clienteId: c.id })
          .where(eq(pedidoExterno.id, row.id));
      }
      // Agregados a partir dos pedidos (recência/frequência/valor); ignora cancelados.
      await this.db.execute(sql`
        update cliente set
          total_pedidos      = sub.n,
          total_gasto        = sub.gasto,
          primeiro_pedido_em = sub.primeiro,
          ultimo_pedido_em   = sub.ultimo,
          atualizado_em      = now()
        from (
          select count(*)::int as n,
                 coalesce(sum(total::numeric), 0) as gasto,
                 min(criado_em) as primeiro,
                 max(criado_em) as ultimo
          from pedido_externo
          where tenant_id = ${tenantId} and cliente_id = ${c.id} and status <> 'cancelado'
        ) sub
        where cliente.id = ${c.id}`);
    } catch (e: any) {
      this.logger.warn(`vincularCliente pedido ${String(row.id).slice(0, 8)}: ${e?.message ?? e}`);
    }
  }

  /**
   * "São dois pedidos" (mig 360, decisão 2A): a equipe confirmou com o cliente que o pedido marcado como possível
   * repetido vale. Grava a confirmação (uma por pedido — repetir não muda nada), registra na auditoria e avisa o KDS
   * (o "Repetido?" sai do cartão). Vale no computador da loja e na tela da nuvem: a confirmação sobe e desce.
   */
  async confirmarRepetido(user: AuthUser, id: string) {
    const ped = await this.carregar(user.tenantId, id);
    if (!ped.repetidoDe) throw new BadRequestException('Este pedido não está marcado como possível repetido.');
    const nova = await gravarConfirmacao(this.db, {
      tenantId: user.tenantId,
      unidadeId: ped.unidadeId ?? null,
      pedidoId: ped.id,
      porId: user.colaboradorId ?? null,
      porNome: user.nome ?? null,
    });
    if (nova) {
      await this.auditoria?.registrar({
        tenantId: user.tenantId,
        unidadeId: ped.unidadeId ?? null,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'delivery',
        acao: 'confirmou_pedido_repetido',
        entidadeTipo: 'pedido_externo',
        entidadeId: ped.id,
        detalhe: { pedido: ped.numero ?? null, igualAo: ped.repetidoDe },
        origem: 'web',
      });
      await this.producao.avisarCartoesDaComanda(user.tenantId, ped.comandaId);
    }
    const [marca] = await marcasDosPedidos(this.db, user.tenantId, { pedidoIds: [ped.id] });
    return { ok: true, repetido: marca ?? null };
  }

  // ===== Gestão (PDV) =====
  // Ativos (qualquer idade) + finalizados das últimas 24h (coluna Finalizado).
  async listar(
    tenantId: string,
    atual: string | null = null,
    opts?: {
      excluirRetirada?: boolean;
      soEncomendas?: boolean;
      soRetiradaOuAgendada?: boolean;
      /**
       * O QUADRO DO DELIVERY (a tela e o que o Mister lê dela — pedido do dono, 07/12/2026): (1) o pedido que ainda espera o
       * pagamento online e nunca foi aceito fica FORA (`sqlEsperaOPagamentoOnline`) — ele aparecia "Em análise", com o som de
       * pedido novo, antes de o Pix cair, e o vencido sem pagar entrava nos "Cancelados" do painel; (2) o código de entrega do
       * cliente NÃO vai na resposta — a tela só precisa saber se o pedido pede o código (`pedeCodigoNaEntrega`), e quem
       * conclui sem ele é o presidente ou a senha de um gerente. A Retirada e a agenda das Encomendas seguem mostrando o
       * "aguardando o Pix" (as telas delas têm esse estado).
       */
      paraOPainel?: boolean;
    },
  ) {
    // Janela de retenção dos finalizados (concluído/cancelado) no quadro — horas
    // configuráveis (padrão 5h). Só afeta a coluna "Finalizado"; os ativos sempre aparecem.
    const cfg = await this.getConfig(tenantId, atual);
    const horas = Math.min(240, Math.max(1, Number(cfg?.finalizadoHoras) || 5));
    const desde = new Date(Date.now() - horas * 60 * 60 * 1000);
    const rows = await this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          // Pedidos de marketplace (iFood/Anota) podem chegar SEM unidade (unidade_id
          // null = "rede"). condUnidadeOuRede inclui os null → não somem do quadro
          // quando há uma unidade selecionada no topo (bug: apareciam no KDS, não aqui).
          condUnidadeOuRede(pedidoExterno.unidadeId, atual),
          // A agenda das encomendas filtra AQUI, antes do limite de 200: filtrada depois, a encomenda sumia num dia cheio.
          opts?.soEncomendas ? isNotNull(pedidoExterno.agendamento) : undefined,
          // O hub de Retirada (só retirada ou com horário) e o painel do Delivery (sem a retirada) também filtram AQUI (DES-R1-13,
          // a mesma classe do ERR-605): filtrados depois do limite, 200 entregas mais novas escondiam as retiradas mais antigas
          // do hub — e 200 retiradas do totem escondiam as entregas do painel.
          opts?.soRetiradaOuAgendada ? or(eq(pedidoExterno.tipo, 'retirada'), isNotNull(pedidoExterno.agendamento)) : undefined,
          opts?.excluirRetirada ? ne(pedidoExterno.tipo, 'retirada') : undefined,
          // Também AQUI, antes do limite de 200 (V39): o pedido que ainda espera o pagamento não ocupa a vaga de um que chegou.
          opts?.paraOPainel ? sql`not ${sqlEsperaOPagamentoOnline()}` : undefined,
          or(
            inArray(pedidoExterno.status, [
              'novo',
              'confirmado',
              'pronto',
              'despachado',
              'entregue', // entregue pelo entregador, aguardando conferência do atendente
            ]),
            and(
              inArray(pedidoExterno.status, ['concluido', 'cancelado']),
              gte(pedidoExterno.criadoEm, desde),
            ),
          ),
        ),
      )
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(200);
    // Painel de Delivery: retirada (imediata) tem hub próprio ("Balcão retirada /
    // encomendas") — não deve aparecer aqui. Encomenda de ENTREGA continua no painel.
    const base = opts?.excluirRetirada ? rows.filter((r) => r.tipo !== 'retirada') : rows;
    // Total de pedidos (histórico completo) por telefone — ícone no card do kanban. Só dos telefones DOS CARTÕES (DES-R1-02):
    // antes agregava o histórico de todos os telefones da empresa (milhares de grupos para 200 cartões). Sem telefone nos
    // cartões, nem consulta; o cartão sem telefone (nulo ou vazio) e o telefone sem histórico seguem com 1, como antes.
    const counts = new Map<string, number>();
    const telefones = [...new Set(base.map((r) => r.clienteTelefone).filter((t): t is string => !!t))];
    if (telefones.length) {
      const c: any = await this.db.execute(sql`
        select cliente_telefone as tel, count(*)::int as n
        from pedido_externo
        where tenant_id = ${tenantId} and cliente_telefone is not null and cliente_telefone <> ''
          and cliente_telefone in (${sql.join(
            telefones.map((t) => sql`${t}`),
            sql`, `,
          )})
          ${atual ? sql`and unidade_id = ${atual}` : sql``}
        group by 1
      `);
      for (const x of c?.rows ?? c) counts.set(String(x.tel), Number(x.n));
    }
    // O entregador do pedido de marketplace como o canal vê (mig 294): o da 99 e onde ele está.
    const logistica = await logisticaDosPedidos(
      this.db,
      tenantId,
      base.filter((r) => r.canal === '99food').map((r) => r.id),
    ).catch((e: any) => {
      // Informação a mais: nunca derruba o painel — mas fica no log (V11).
      this.logger.warn(`logística do canal no painel: ${e?.message ?? e}`);
      return new Map();
    });
    // Pedido IGUAL (mig 360): o outro pedido e a confirmação "São dois pedidos", só dos pedidos marcados.
    const marcas: MarcaDoRepetido[] = await marcasDosPedidos(this.db, tenantId, {
      pedidoIds: base.filter((r) => r.repetidoDe).map((r) => r.id),
    }).catch((e: any) => {
      this.logger.warn(`pedido igual no painel: ${e?.message ?? e}`);
      return [] as MarcaDoRepetido[];
    });
    const repetidos = new Map(marcas.map((m) => [m.pedidoId, m] as const));
    // Pedido AGENDADO (mig 455, G3): quando o preparo começa — o painel mostra "Agendados" até lá e conta o atraso a partir
    // dele. Os tempos da loja só são lidos quando há agendado na lista.
    const temAgendado = base.some((r) => r.retiradaTipo === 'agendado' && r.agendamento);
    const tempos: any = temAgendado
      ? ((await this.db
          .execute(sql`select tempo_entrega_min as "tempoEntregaMin", tempo_retirada_min as "tempoRetiradaMin" from cardapio_config
                        where tenant_id = ${tenantId}::uuid order by (unidade_id is null) desc limit 1`)
          .then((x: any) => (x?.rows ?? x)?.[0])
          .catch(() => null)) ?? {})
      : {};
    const comecaDo = (r: any) =>
      r.retiradaTipo === 'agendado' && r.agendamento ? inicioDoPreparo(new Date(r.agendamento), preparoDoTipo(tempos, r.tipo)).toISOString() : null;
    // A trava do pedido enquanto o cliente altera (mig 517): o "⏸ Cliente alterando até HH:MM" e o "Liberar o pedido". Só
    // dos pedidos que ainda podem sair (em produção ou prontos), numa consulta; informação a mais — nunca derruba o painel.
    const travas = await (this.travas
      ?.travasAtivas(
        tenantId,
        base.filter((r) => r.status === 'confirmado' || r.status === 'pronto').map((r) => r.id),
      )
      .catch((e: any) => {
        this.logger.warn(`trava do pedido no painel: ${e?.message ?? e}`);
        return new Map();
      }) ?? Promise.resolve(new Map()));
    return base.map((r) => ({
      ...(opts?.paraOPainel ? semOCodigoDeEntrega(r) : r),
      ...(opts?.paraOPainel ? { pedeCodigoNaEntrega: pedeCodigoNaEntrega(r) } : {}),
      agendadoComeca: comecaDo(r),
      travadoAte: travas.get(r.id)?.ate ?? null,
      travaQuer: travas.get(r.id)?.quer ?? null,
      logistica: logistica.get(r.id) ?? null,
      repetido: repetidos.get(r.id) ?? null,
      clientePedidosCount: r.clienteTelefone ? counts.get(r.clienteTelefone) ?? 1 : 1,
      // Forma de pagamento unificada (rótulo do Regem) — o campo cru fica em formaPagamento.
      formaPagamentoLabel: normalizarFormaPagamento(r.formaPagamento, r.raw).label,
      // Com que forma ele paga na porta: a janela de receber abre nela (ERR-2061).
      naPorta: formasNaPorta(r),
      // Quanto volta ao cliente pelo Pix se a loja cancelar agora: o aviso do cancelamento (pedido do dono, 02/01/2027).
      voltaNoPix: voltaNoPix(r),
      // O desconto em linhas com o nome de cada uma ("Desconto plano fidelidade" separado do cupom), prontas para a gaveta e a conferência.
      descontoLinhas: linhasDeDesconto(r),
    }));
  }

  private async carregar(tenantId: string, id: string) {
    const [p] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, id), eq(pedidoExterno.tenantId, tenantId)));
    if (!p) throw new NotFoundException('Pedido externo não encontrado');
    return p;
  }

  /** O que o cancelamento deste pedido devolve ao cliente pelo Pix — para a tela que só tem o id dele (os casos do Atendimento). */
  async voltaNoPixDoPedido(tenantId: string, id: string): Promise<{ voltaNoPix: number | null }> {
    return { voltaNoPix: voltaNoPix(await this.carregar(tenantId, id)) };
  }

  // ===== Linha do tempo do pedido (mig 305) =====
  // Os marcos do próprio pedido + o que o Regem enviou ao canal e ao cliente em cada um deles.
  // Só leitura. `avisoPeloCanal`: pedido de marketplace/integrado — quem avisa o cliente é o canal.
  async linhaDoTempo(tenantId: string, id: string) {
    const p: any = await this.carregar(tenantId, id);
    return {
      pedido: {
        id: p.id,
        numero: p.numero,
        displayId: p.displayId,
        canal: p.canal,
        tipo: p.tipo,
        status: p.status,
        criadoEm: p.criadoEm,
        prontoEm: p.prontoEm ?? null,
        despachadoEm: p.despachadoEm ?? null,
        entregueEm: p.entregueEm ?? null,
        concluidoEm: p.concluidoEm ?? null,
        canceladoEm: p.canceladoEm ?? null,
        motivoCancelamento: p.motivoCancelamento ?? null,
      },
      avisoPeloCanal: DeliveryService.grupoCanal(p.canal) !== 'regem',
      envios: await enviosDoPedido(this.db, tenantId, id),
    };
  }

  /** O que falhou ao enviar nas últimas 24 h, da loja de quem consulta — para o aviso do painel. */
  falhasDeEnvio(tenantId: string, unidadeAtual: string | null) {
    return falhasDeEnvio(this.db, tenantId, unidadeAtual);
  }

  /**
   * A posição que o app do entregador acabou de mandar (NUVEM) segue para os canais que acompanham
   * a entrega da loja — hoje a 99 (mig 294). Nunca rejeita: é chamado em segundo plano (V3).
   */
  async posicaoDoEntregadorParaCanais(tenantId: string, colaboradorId: string, lat: number, lng: number) {
    await this.food99?.rastrearPedidosDoEntregador(tenantId, colaboradorId, lat, lng).catch(() => undefined);
  }

  // Confirmação de entrega por CÓDIGO (entrega própria em marketplace): o cliente dá o
  // código ao entregador, que digita no Regem. Valida no canal (99food/iFood) → se OK,
  // o marketplace já registra a entrega e a gente CONCLUI aqui (baixa estoque + caixa).
  async confirmarEntregaComCodigo(
    tenantId: string,
    atorId: string,
    id: string,
    codigo: string,
  ): Promise<{ ok: boolean; valid: boolean; jaFeito?: boolean; precisaConferencia?: boolean; msg?: string }> {
    const cod = String(codigo ?? '').replace(/\s/g, '');
    if (!cod) throw new BadRequestException('Informe o código de entrega.');
    const ped = await this.carregar(tenantId, id);
    // O estado do Regem ANTES do canal: validar no canal primeiro fazia o iFood/99 dar o pedido
    // por concluído mesmo quando o Regem depois recusava (pedido fora de rota). E o reenvio da
    // fila offline do app, de um pedido que já foi confirmado, não pode voltar ao canal (a 99
    // recusaria o código de um pedido já concluído e o app avisaria "recusado" à toa).
    if (ped.status === 'entregue' || ped.status === 'concluido') return { ok: true, valid: true, jaFeito: true };
    if (ped.status !== 'despachado')
      throw new BadRequestException('O pedido precisa estar em rota para confirmar a entrega com o código.');
    // A ENTREGA DA LOJA (o cardápio do Regem, o pedido manual — pedido do dono, 07/12/2026): o código de 4 dígitos que o
    // cliente recebeu com o rastreio, conferido aqui como o app do entregador confere (`EntregadorService.finalizar`). Antes
    // esta rota só servia ao iFood e à 99, e o painel concluía a entrega da loja sem código nenhum.
    if (modoEntrega(ped) === 'propria_loja') {
      const esperado = String(ped.codigoEntrega ?? '').replace(/\s/g, '');
      if (!esperado) throw new BadRequestException('Este pedido não pede o código de entrega: finalize direto.');
      if (cod !== esperado) return { ok: false, valid: false, msg: 'Código inválido — confira com o cliente.' };
      await this.marcarEntregue(tenantId, atorId, id);
      return { ok: true, valid: true };
    }
    if (!ped.externalId) throw new BadRequestException('Pedido sem identificador do canal.');
    const extId = String(ped.externalId);

    let valid = false;
    let errno99: number | null = null;
    let errmsg99: string | undefined;
    if (ped.canal === '99food' && this.food99) {
      const ig = await this.food99.integracaoDoTenant(tenantId);
      if (!ig) throw new BadRequestException('Integração 99Food não conectada.');
      const r = await this.food99.verificarCodigoEntrega(ig, extId, cod);
      valid = r.ok;
      errno99 = r.errno;
      errmsg99 = r.errmsg;
    } else if (ped.canal === 'ifood' && this.ifood) {
      const ig = await this.ifood.integracaoDoTenant(tenantId);
      if (!ig) throw new BadRequestException('Integração iFood não conectada.');
      valid = (await this.ifood.verificarCodigoEntrega(ig, extId, cod)).valid;
    } else {
      throw new BadRequestException('Confirmação por código não disponível para este canal.');
    }

    if (!valid) {
      // Expõe o errno da 99Food p/ diagnóstico (o mesmo código funciona no app da 99,
      // então quando o Regem falha o errno diz o motivo — ex.: estado do pedido, order_id).
      if (ped.canal === 'ifood') {
        return { ok: false, valid: false, msg: 'Código não aceito pelo iFood — confira o código com o cliente.' };
      }
      const motivo = errmsg99 ? `: ${errmsg99}` : '';
      const extra = errno99 != null && errno99 !== 0 ? ` (errno ${errno99}${motivo})` : '';
      return { ok: false, valid: false, msg: `Código não aceito pela 99Food${extra} — confira o código ou o estado do pedido.` };
    }
    // Código válido → o canal registrou a entrega. No Regem, marca ENTREGUE (o cliente
    // recebeu); a CONCLUSÃO fica com a conferência do atendente. Não conclui direto.
    await this.marcarEntregue(tenantId, atorId, id);
    // A prova de quem contesta "o cliente disse que não recebeu" (30/12/2026): o aplicativo aceitou o código que ele deu na porta. O código não fica.
    await this.auditoria?.registrar({
      tenantId, unidadeId: ped.unidadeId ?? null, atorId: atorId || null, tipo: 'delivery', acao: ENTREGUE_COM_CODIGO, entidadeTipo: 'pedido_externo', entidadeId: ped.id,
      detalhe: { pedido: ped.numero ?? null, canal: ped.canal ?? null }, origem: 'web',
    });
    return { ok: true, valid: true };
  }

  /**
   * A ENTREGA SEM O CÓDIGO do cliente, pela tela (pedido do dono, 07/12/2026 — o pedido nº 22 foi concluído sem o código):
   * o presidente confirma direto; o gerente, com a senha de gerência; os outros, só com a senha de um gerente (ou do
   * presidente) — `NIVEIS_QUE_LIBERAM_SEM_CODIGO`; a supervisão, que libera o cancelamento, aqui não libera. Marca ENTREGUE,
   * como o código válido (a conclusão segue no "Finalizar", com a conferência do a-receber), e a auditoria guarda quem
   * liberou. Toda recusa vem antes de gravar (V86).
   */
  async confirmarEntregaSemCodigo(
    tenantId: string,
    quem: QuemConclui,
    id: string,
    senha?: string | null,
  ): Promise<{ ok: true; jaFeito?: boolean }> {
    const ped = await this.carregar(tenantId, id);
    if (ped.status === 'entregue' || ped.status === 'concluido') return { ok: true, jaFeito: true };
    if (ped.status !== 'despachado') throw new BadRequestException('O pedido precisa estar em rota para confirmar a entrega.');
    if (!pedeCodigoNaEntrega(ped)) throw new BadRequestException('Este pedido não pede o código de entrega: finalize direto.');
    const autorizou = await this.quemLiberaSemCodigo(tenantId, quem, senha);
    await this.marcarEntregue(tenantId, quem.colaboradorId ?? '', id);
    await this.auditarSemCodigo(tenantId, ped, quem, 'entregue_sem_codigo', autorizou);
    return { ok: true };
  }

  /**
   * O ACERTO DO ENTREGADOR (AE-7): a senha do gerente digitada UMA vez para as comandas em rota sem o código. Conferida antes de
   * qualquer gravação do lote (V86) — errada, nada é recebido. O presidente libera sem senha.
   */
  liberarSemCodigo(tenantId: string, quem: QuemConclui, senha?: string | null) {
    return this.quemLiberaSemCodigo(tenantId, quem, senha);
  }

  /**
   * Uma comanda do acerto em rota, sem o código, com a liberação já conferida no lote (`liberarSemCodigo`): marca ENTREGUE e a
   * auditoria registra cada pedido, como a rota de um pedido só (`confirmarEntregaSemCodigo`).
   */
  async entregueSemCodigoLiberado(
    tenantId: string,
    quem: QuemConclui,
    id: string,
    autorizou: { id: string | null; nome: string | null; como: 'presidente' | 'senha' },
  ): Promise<{ ok: true; jaFeito?: boolean }> {
    const ped = await this.carregar(tenantId, id);
    if (ped.status === 'entregue' || ped.status === 'concluido') return { ok: true, jaFeito: true };
    if (ped.status !== 'despachado') throw new BadRequestException('O pedido precisa estar em rota para confirmar a entrega.');
    if (!pedeCodigoNaEntrega(ped)) return { ok: true, jaFeito: true }; // não pede o código: a conclusão segue livre
    await this.marcarEntregue(tenantId, quem.colaboradorId ?? '', id);
    await this.auditarSemCodigo(tenantId, ped, quem, 'entregue_sem_codigo', autorizou);
    return { ok: true };
  }

  /** O presidente libera sem senha; os outros, só com a senha de um gerente ou do presidente. */
  private async quemLiberaSemCodigo(
    tenantId: string,
    quem: QuemConclui,
    senha?: string | null,
  ): Promise<{ id: string | null; nome: string | null; como: 'presidente' | 'senha' }> {
    if (quem.nivel === 'presidente') return { id: quem.colaboradorId ?? null, nome: null, como: 'presidente' };
    if (!String(senha ?? '').trim())
      throw new BadRequestException('Digite a senha de um gerente para confirmar a entrega sem o código.');
    try {
      const a = await autorizarPorSenhaDeGestor(this.db, tenantId, senha, quem.colaboradorId, NIVEIS_QUE_LIBERAM_SEM_CODIGO);
      return { id: a.id, nome: a.nome, como: 'senha' };
    } catch (e) {
      if (e instanceof ForbiddenException) throw new ForbiddenException(SENHA_SEM_CODIGO_INVALIDA);
      throw e;
    }
  }

  /** A trilha da entrega concluída sem o código: quem fez, quem liberou e como (o presidente ou a senha). */
  private async auditarSemCodigo(
    tenantId: string,
    ped: any,
    quem: QuemConclui,
    acao: 'entregue_sem_codigo' | 'concluiu_sem_codigo',
    autorizou: { id: string | null; nome: string | null; como: 'presidente' | 'senha' },
  ) {
    await this.auditoria?.registrar({
      tenantId,
      unidadeId: ped.unidadeId ?? null,
      atorId: quem.colaboradorId ?? null,
      atorPerfil: quem.nivel ?? null,
      tipo: 'delivery',
      acao,
      entidadeTipo: 'pedido_externo',
      entidadeId: ped.id,
      detalhe: {
        pedido: ped.numero ?? null,
        canal: ped.canal ?? null,
        liberouPor: autorizou.como,
        autorizadoPor: autorizou.nome,
        autorizadoPorId: autorizou.id,
      },
      origem: 'web',
    });
  }

  // Aceita: mapeia itens → produtos (por código/SKU) e cria a venda externa.
  async aceitar(tenantId: string, atorId: string | null, id: string, opcoes: OpcoesDoAceite = {}) {
    const ped = await this.carregar(tenantId, id);
    if (ped.status !== 'novo')
      throw new BadRequestException('Pedido já foi aceito.');
    // Cartão/PIX ainda em aprovação no totem: aceitar mandaria para a cozinha sem pagamento.
    if (DeliveryService.pagandoNoTotem(ped))
      throw new BadRequestException(
        'Este pedido está sendo pago no totem (cartão/PIX): ele vai para a produção sozinho quando o pagamento for aprovado.',
      );
    // Pix/cartão online do nosso cardápio (ou o sinal da encomenda) ainda não pago: idem — vale para o botão, o aceite
    // automático, o servidor da loja e o resgate da nuvem (todos passam por aqui).
    if (DeliveryService.aguardandoPagamentoOnline(ped))
      throw new BadRequestException(
        'Este pedido espera o pagamento online (Pix/cartão): ele vai para a produção sozinho quando o pagamento for aprovado.',
      );

    const itens = (ped.itens as any[]) ?? [];
    const codigos = itens.map((i) => i.codigo).filter(Boolean);
    const nomes = itens.map((i) => i.descricao).filter(Boolean);
    const nomesLower = nomes.map((n) => String(n).trim().toLowerCase());
    // Casa por CÓDIGO/SKU e, como reserva, por NOME (case-insensitive) — ajuda
    // quando o marketplace não manda um código PDV estável (ex.: iFood).
    const prods =
      codigos.length || nomesLower.length
        ? await this.db
            .select({ id: produto.id, codigo: produto.codigo, nome: produto.nome })
            .from(produto)
            .where(
              and(
                eq(produto.tenantId, tenantId),
                or(
                  codigos.length ? inArray(produto.codigo, codigos) : undefined,
                  nomesLower.length
                    ? or(...nomesLower.map((n) => sql`lower(${produto.nome}) = ${n}`))
                    : undefined,
                ),
              ),
            )
        : [];
    const porCodigo = new Map(prods.filter((p) => p.codigo).map((p) => [String(p.codigo).trim(), p.id]));
    const porNome = new Map(prods.map((p) => [String(p.nome).trim().toLowerCase(), p.id]));

    // VARIAÇÃO por código PDV. No marketplace cada tamanho é um SKU próprio ("Coca 500ml"
    // x "Coca 1L"), então o código do item pode apontar para uma VARIAÇÃO, não para o
    // produto base. Sem isto o pedido externo baixava sempre a ficha base ×1 — a de 1L
    // consumia o mesmo que a de 500ml.
    const codigosItens = itens.map((i: any) => i.codigo).filter(Boolean);
    const variacoes: any[] = codigosItens.length
      ? await this.db
          .select({
            id: produtoVariacao.id,
            produtoId: produtoVariacao.produtoId,
            codigo: produtoVariacao.codigo,
            fatorFicha: produtoVariacao.fatorFicha,
          })
          .from(produtoVariacao)
          .where(
            and(
              eq(produtoVariacao.tenantId, tenantId),
              inArray(produtoVariacao.codigo, codigosItens),
              isNull(produtoVariacao.deletedAt),
            ),
          )
      : [];
    // Código do produto ANTES do da variação (V57, INT-R1-07): `ligarItemDoCanal`.
    const porCodigoVariacao = variacoesPorCodigo(variacoes);
    const ligacoes = itens.map((it: any) => ligarItemDoCanal(it, porCodigo as Map<string, string>, porCodigoVariacao, porNome));
    for (const l of ligacoes)
      if (l.codigoAmbiguo)
        this.logger.warn(
          `pedido ${ped.displayId ?? id}: o código PDV ${l.codigoAmbiguo} está em mais de uma variação — o item não ligou pelo código ` +
            `(corrija em Cadastros › Produtos)`,
        );

    const PLAT: Record<string, string> = { cardapio: 'Cardápio', ifood: 'iFood', totem: 'Totem' };
    const cfg = await this.configRaw(tenantId, ped.unidadeId);
    // Pedido IGUAL ainda sem o "São dois pedidos" (mig 360): a via da cozinha sai com o aviso no alto.
    const repetido = await marcaAbertaDoPedido(this.db, tenantId, ped);
    // "Aceitar assim mesmo" (ERR-1921): desde quando a loja está com o pedido, para a auditoria de quem decidiu.
    const naLojaDesde = opcoes.mesmoNaLoja === true ? await pedidoNaLojaDesde(this.db, tenantId, id) : null;
    // TRAVA DO ACEITE (auditoria do KDS, 11/11/2026): o pedido é RESERVADO — gravação condicional de 'novo' para 'confirmado'.
    // Antes, dois aceites ao mesmo tempo (o automático com o evento do canal, o servidor da loja com o resgate da nuvem, dois
    // cliques) liam 'novo', criavam DUAS vendas e dois cartões na cozinha, e a venda órfã contava como balcão (ERR-251). Quem perde
    // a reserva recebe "já foi aceito". A reserva, a venda e o vínculo da comanda entram NA MESMA transação (`reservarPedido`,
    // CAR-C-05 da revisão de 25/11/2026): uma queda no meio não deixa mais o pedido 'confirmado' sem comanda, nem comanda sem pedido.
    // Retirada/consumo no local = produção do BALCÃO; entrega (courier) = DELIVERY.
    // A plataforma (iFood/Cardápio/Totem) segue no rótulo do card em ambos.
    const venda = await this.vendas.venderExterno(tenantId, atorId, {
      reservarPedido: id,
      // Na nuvem, o pedido que está no servidor da loja não vira a segunda venda (ERR-1921): 409 `PEDIDO_NA_LOJA`.
      recusarSeEstaNaLoja: opcoes.mesmoNaLoja !== true,
      unidadeId: ped.unidadeId,
      cliente: ped.clienteNome,
      // Normaliza a forma crua do canal → rótulo unificado do Regem (dinheiro/pix/
      // crédito/débito/VR/online), casando com as formas já cadastradas.
      forma: normalizarFormaPagamento(ped.formaPagamento, ped.raw).label,
      origem: ped.tipo === 'retirada' ? 'balcao' : 'delivery',
      setorId: (cfg as any)?.setorId ?? null,
      plataforma: PLAT[ped.canal] ?? ped.canal,
      // O código de lá, ao lado do canal no cartão e na via ("iFood 6214"). O pedido feito no Regem tem um número só: vai vazio.
      senhaPlataforma: codigoDoCanal(ped.canal, ped.displayId, ped.numero),
      tipoPedido: tipoDoPedido(ped), // DELIVERY/RETIRADA/ENCOMENDA na via de produção
      consumo: consumoDoPedido(ped), // totem: MESA/VIAGEM na via da cozinha e no KDS
      pedidoNumero: ped.numero ?? null, // "PEDIDO #10" na via de produção — o número do painel
      repetido: repetido ? { deNumero: repetido.deNumero, deEm: repetido.deEm } : null,
      // R6 — o totem sai na série dele (T) e reaproveita a senha já impressa no cupom do cliente; os outros canais saem na
      // série D com o NÚMERO DO PEDIDO como senha (pedido do dono, 24/12/2026). Regra em `serie-da-senha.ts` (com teste).
      ...serieDaSenha(ped.canal, ped.displayId, ped.numero),
      itens: itens.map((it, i) => {
        return {
          // Código do produto > código de UMA variação (o produto é o pai dela) > nome igual (`ligarItemDoCanal`).
          produtoId: ligacoes[i].produtoId,
          variacaoId: ligacoes[i].variacaoId,
          descricao: it.descricao,
          quantidade: Number(it.quantidade) || 1,
          precoUnitario: Number(it.precoUnitario) || 0,
          observacao: it.observacao ?? null,
          // Complementos (batata/bebida) NÃO são observação — vão para o campo próprio,
          // que o KDS mostra em dourado (não no vermelho de OBS).
          complementosTexto: (it as any).complementos ?? null,
          // Ids das opções escolhidas (só origem interna: cardápio/totem) → roteamento
          // por opção/etapa no criarPedidos (Fase 1). Marketplaces não mandam nossos ids.
          complementos: (it as any).opcaoIds ?? [],
          // Adicionais do canal EXTERNO, com código PDV: é por eles que o adicional
          // vendido no iFood/99food/Anota Aí/CW passa a baixar estoque.
          complementosCanal: (it as any).complementosItens ?? [],
        };
      }),
    });

    // O pedido como ficou depois do commit da venda (reservado e com a comanda). O canal que cancelar agora encontra o pedido
    // aceito e segue o cancelamento normal (com a venda desfeita lá).
    const [row] = await this.db.select().from(pedidoExterno).where(and(eq(pedidoExterno.id, id), eq(pedidoExterno.tenantId, tenantId)));
    if (row?.status === 'cancelado') {
      // O canal cancelou logo depois do commit da venda: o cancelamento já desfaz a venda que achou; aqui só se garante (a
      // segunda chamada não acha mais nada para desfazer) e o aceite NÃO avisa "confirmado" ao canal.
      await this.desfazerVendaDoCancelado(tenantId, { id, comandaId: venda.comandaId }, 'Pedido cancelado enquanto era aceito');
      throw new ConflictException('O pedido foi cancelado enquanto era aceito: a venda foi desfeita.');
    }
    if (!row || row.comandaId !== venda.comandaId)
      throw new ConflictException('O pedido mudou enquanto era aceito. A tela vai atualizar.');
    if (naLojaDesde)
      await this.auditoria?.registrar({
        tenantId,
        unidadeId: row.unidadeId ?? null,
        atorId,
        atorPerfil: opcoes.perfil ?? null,
        tipo: 'delivery',
        acao: 'aceite_com_pedido_na_loja',
        entidadeTipo: 'pedido_externo',
        entidadeId: id,
        detalhe: { pedido: row.numero ?? null, canal: row.canal ?? null, naLojaDesde: naLojaDesde.toISOString() },
        origem: 'web',
      });
    // UM AVISO SÓ NO ACEITE (regra do dono, 05/12/2026): na API oficial o código de entrega vai DENTRO do aviso de pedido
    // aceito (`textoNotificacao`) — antes eram duas mensagens, com 1 s entre elas. O pedido que o ATENDENTE registrou e a loja
    // aceitou na hora já foi avisado pelo resumo dele (com o código): aqui só fica a notificação do cardápio online.
    void this.dispararWebhook(tenantId, row, 'status', { soNoCardapio: opcoes.avisoNoResumo === true });
    // Código de entrega própria (a loja do n8n recebe à parte; a da API oficial, dentro do aviso acima).
    if (opcoes.avisoNoResumo !== true) void this.avisarCodigoDeEntrega(tenantId, row);
    void this.statusBackCw(tenantId, row, 'confirm');
    void this.statusBackIfood(tenantId, row, 'confirm');
    void this.statusBackFood99(tenantId, row, 'confirm');
    // Cashback: credita o retorno no saldo do cliente após a confirmação — só nos pedidos do Regem (`canais-sem-cashback.ts`).
    void this.creditarCashbackDoPedido(tenantId, row);
    // No EDGE, o pedido externo entra em "pendentes" e já imprime 1 via do caixa na
    // impressora LOCAL (a nuvem não alcança a térmica). Delivery leva o QR de despacho
    // direto na comanda quando a loja mantém 'imprimir_qr_comanda' ligado.
    if (ehServidorLocal() && row.comandaId) {
      // Totem: a via do caixa NÃO sai no aceite (pedido do dono, 16/11/2026). O de dinheiro ainda não foi pago: a via sai
      // depois do pagamento no balcão, com "PAGO NO CAIXA" (`imprimirViaPagaNoCaixa`); o pago no totem (cartão/PIX) não
      // passa por aqui. A falha da via não derruba o aceite, mas não passa em silêncio (antes: `catch(() => {})`).
      if (DeliveryService.grupoCanal(row.canal ?? '') !== 'totem')
        void this.imprimirCupomCaixaExterno(tenantId, row).catch((e) =>
          this.logger.warn(`pedido ${row.id}: a via do caixa não saiu (${e?.message ?? e})`),
        );
      // Este servidor aceitou: o processador de "aceito fora" nunca o imprime de novo, nem se o
      // vínculo do pedido trocar de comanda (aceite em dobro com a nuvem, ERR-251).
      void this.marcarImpressoNoServidor(row.id);
    }
    return row;
  }

  // Marca, no servidor da loja, o PEDIDO de canal que já teve a via tratada aqui. A tabela é o
  // marcador local do materializador de impressão (`impressao_edge_feito`, mig 177): guarda o id
  // da comanda (vendas da nuvem) e, daqui, o do pedido — ids distintos, sem chave estrangeira.
  // Nunca rejeita (é chamado com `void`).
  private async marcarImpressoNoServidor(id: string): Promise<void> {
    try {
      await this.db.execute(sql`insert into impressao_edge_feito (comanda_id) values (${id}) on conflict do nothing`);
    } catch (e: any) {
      this.logger.warn(`pedido ${id}: não marquei a via como tratada neste servidor (${e?.message ?? e})`);
    }
  }

  // SERVIDOR DA LOJA: o pedido de canal chegou JÁ ACEITO — a nuvem aceitou enquanto o servidor
  // estava fora do ar (o resgate dela), ou alguém aceitou no painel da nuvem. Nenhuma via saiu: a
  // nuvem não alcança a térmica da loja e não grava trabalho de impressão para ela. Aqui saem a
  // via (pela regra do documento) e a produção. Quem chama cuida de imprimir uma vez só.
  async imprimirPedidoAceitoFora(tenantId: string, ped: any): Promise<{ enfileirados: number; aviso: string | null; esperaCartao?: boolean }> {
    // Totem: só a PRODUÇÃO (pedido do dono, 16/11/2026). O pago no totem (cartão/PIX, liberado pela nuvem) já tem a via do
    // cliente, impressa no totem — a do caixa sobrava; o de dinheiro tem a via "PAGO NO CAIXA" na hora do pagamento, no
    // servidor que cobrou. Marca o pedido mesmo sem papel de produção (loja só com KDS): não há mais o que esperar.
    if (DeliveryService.grupoCanal(ped.canal ?? '') === 'totem') {
      // IMP-R2-02 (auditoria da Impressão, rodada 4, 30/11/2026): o cartão da cozinha ainda não tinha descido — o 1º ciclo marcava
      // o pedido do totem com ZERO vias e a cozinha nunca recebia (o canal de entrega já esperava desde a rodada 3). Agora espera
      // como ele; "sem papel" (loja só com KDS) só se conclui com o cartão aqui.
      if (await this.producao.cozinhaEsperaOCartao(tenantId, ped.comandaId)) return { enfileirados: 0, aviso: null, esperaCartao: true };
      const producao = await this.producao.materializarProducaoLocal(tenantId, ped.comandaId);
      await this.marcarImpressoNoServidor(ped.id);
      return { enfileirados: producao, aviso: null };
    }
    // IMP-R2-02 (auditoria da Impressão, rodada 2, 29/11/2026): a via do caixa entrava, a da produção falhava (o erro era só
    // registrado) e o pedido era marcado como impresso — a cozinha nunca recebia. Agora cada documento é conferido na fila: o
    // que JÁ está lá não sai de novo (a via do caixa confirmada não repete) e o que falta é feito; a falha da produção sobe
    // (quem chama tenta de novo depois, só o que falta) e o pedido só é marcado com os dois tratados.
    const naFila: any = await this.db.execute(sql`
      select bool_or(via = 'cliente') as cliente, bool_or(via = 'producao') as producao
        from impressao_job where tenant_id = ${tenantId} and comanda_id = ${ped.comandaId}`);
    const ja = (naFila.rows ?? naFila)[0] ?? {};
    let enfileirados = 0;
    let aviso: string | null = null;
    // A via da RETIRADA "na entrega" (pedido do dono, 24/12/2026) não sai na chegada: sai no PDV que entregar ou cobrar
    // (`imprimirViaDaRetiradaNaEntrega`). Conta como tratada — sem ela, o pedido ficava sem marca e voltava a cada ciclo.
    const naEntrega = await this.viaDaRetiradaSaiNaEntrega(tenantId, ped);
    if (!ja.cliente && !naEntrega) {
      const qrData = await this.qrDespacho(tenantId, ped);
      const cupom = await this.vendas.materializarCupomCaixa(tenantId, ped.comandaId, qrData, this.documentoDoPedido(ped));
      enfileirados += cupom.enfileirados || 0;
      aviso = cupom.aviso;
    }
    // IMP-R2-02 (a), rodada 3 (30/11/2026): o CARTÃO da cozinha ainda não tinha descido da nuvem — a produção devolvia zero, só
    // o caixa ia para a fila, o pedido era marcado e a cozinha nunca recebia. Cartão ausente com item de cozinha = ESPERA: o
    // pedido não é marcado e volta depois (quem chama adia), e a volta faz só a produção (a via do caixa já está na fila).
    let esperaCartao = false;
    if (!ja.producao) {
      if (await this.producao.cozinhaEsperaOCartao(tenantId, ped.comandaId)) esperaCartao = true;
      else enfileirados += await this.producao.materializarProducaoLocal(tenantId, ped.comandaId);
    }
    if (!esperaCartao && (enfileirados > 0 || ja.cliente || ja.producao || naEntrega)) await this.marcarImpressoNoServidor(ped.id);
    return { enfileirados, aviso, ...(esperaCartao ? { esperaCartao } : {}) };
  }

  // A via da retirada sai NA ENTREGA (a escolha "Quando sai" de Configurações › Impressoras e cupons, pedido do dono de
  // 24/12/2026): não na chegada (o aceite e o "aceito fora"), só no PDV que clica em "Entregar" ou cobra. A mesma leitura nos dois
  // lados (ERR-436).
  private async viaDaRetiradaSaiNaEntrega(tenantId: string, ped: any): Promise<boolean> {
    if (this.documentoDoPedido(ped) !== 'retirada') return false;
    return viaDaRetiradaNaEntrega(await regrasDaLoja(this.db, tenantId, lojaDaRegra('retirada', ped.unidadeId ?? null)));
  }

  // O documento da via de um pedido de canal (mig 327): a retirada no balcão tem a sua (pedido do
  // dono, 20/10/2026 — sem escolha, sai nas mesmas do delivery); o resto, a do delivery. O totem
  // fica fora da regra, como sempre.
  private documentoDoPedido(ped: any): DocumentoImpressao | undefined {
    if (DeliveryService.grupoCanal(ped.canal ?? '') === 'totem') return undefined;
    return ped.tipo === 'retirada' ? 'retirada' : 'delivery';
  }

  // URL do QR de despacho ({base}/e/{token}) que vai na 1ª via da comanda em ENTREGA (não
  // retirada) com o toggle ligado — o entregador escaneia dela. Reusado pela 1ª impressão E
  // pela REIMPRESSÃO (sem isto a reimpressão saía sem o QR — bug relatado 01/09).
  private async qrDespacho(tenantId: string, ped: any): Promise<string | undefined> {
    if (ped.tipo === 'retirada') return undefined;
    const cfg: any = await this.getConfig(tenantId, ped.unidadeId ?? null);
    if (cfg?.imprimirQrComanda === false) return undefined;
    const token = await this.tokenDespacho(tenantId, ped.id);
    const base = (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/$/, '');
    return `${base}/e/${token}`;
  }

  // Auto-impressão (EDGE) da 1ª via do caixa do pedido externo. Best-effort. O pedido de delivery
  // (iFood, 99, cardápio, telefone) sai nas impressoras da "via do delivery" (mig 327); o do totem
  // fica fora da regra (retirada no balcão), como sempre.
  private async imprimirCupomCaixaExterno(tenantId: string, ped: any) {
    // A retirada "na entrega" (24/12/2026): a via sai no PDV que entregar ou cobrar, não aqui.
    if (await this.viaDaRetiradaSaiNaEntrega(tenantId, ped)) return;
    const qrData = await this.qrDespacho(tenantId, ped);
    await this.vendas.materializarCupomCaixa(tenantId, ped.comandaId, qrData, this.documentoDoPedido(ped));
  }

  // A VIA DA RETIRADA NA ENTREGA (pedido do dono, 24/12/2026: "a via só sai depois que o atendente de qualquer PDV clica em
  // entregue ou recebe o pagamento"). Sai na impressora de cupom do PDV que entregou (o `terminalId` da tela), com "PAGO NO
  // CAIXA", a forma e a hora quando cobrou ali. Feita na nuvem numa loja com servidor, vai por comando a ele (o papel do caixa
  // — nada desce que a refaça lá). Nunca desfaz a entrega: o resultado volta na resposta, para a tela avisar.
  private async imprimirViaDaRetiradaNaEntrega(
    tenantId: string,
    row: any,
    terminalId: string | null,
    formaCobrada: string | null,
  ): Promise<{ enfileirados: number; aviso: string | null } | null> {
    if (!row?.comandaId || this.documentoDoPedido(row) !== 'retirada') return null;
    try {
      // A leitura da regra também fica aqui dentro: a entrega já foi gravada e nunca volta como erro por causa do papel.
      if (!(await this.viaDaRetiradaSaiNaEntrega(tenantId, row))) return null;
      const res = await this.vendas.materializarCupomCaixa(tenantId, row.comandaId, undefined, 'retirada', {
        cabecalho: formaCobrada ? linhasDaViaPagaNoCaixa(formaCobrada, horaNoFuso(new Date())) : '',
        ...(formaCobrada ? { forma: nomeDaForma(formaCobrada) } : {}),
        terminal: terminalId,
        peloServidorDaLoja: true,
      });
      if (!res?.enfileirados) this.logger.warn(`retirada ${row.id}: a via da entrega não saiu (${res?.aviso ?? 'sem impressora'})`);
      return { enfileirados: res?.enfileirados ?? 0, aviso: res?.aviso ?? null };
    } catch (e: any) {
      this.logger.warn(`retirada ${row.id}: a via da entrega não saiu (${e?.message ?? e})`);
      return { enfileirados: 0, aviso: 'A via da retirada não saiu: reimprima pelo Delivery › Painel (o pedido › 🖨 Reimprimir).' };
    }
  }

  // TOTEM EM DINHEIRO COBRADO NO BALCÃO (pedido do dono, 16/11/2026): a via do caixa com a MESMA senha e "PAGO NO CAIXA" no
  // alto, com a forma cobrada e a hora. O cliente leva esta e entrega a do totem ao atendimento. Sai na impressora do PDV que
  // recebeu (ERR-2022); sem ela, pela regra de sempre da via do totem (a impressora de cupom da loja). Nunca rejeita (é chamada com
  // `void`): sem impressora, fica o motivo no log.
  private async imprimirViaPagaNoCaixa(tenantId: string, ped: any, forma: string, terminalId: string | null): Promise<void> {
    try {
      const res = await this.vendas.materializarCupomCaixa(tenantId, ped.comandaId, undefined, undefined, {
        cabecalho: linhasDaViaPagaNoCaixa(forma, horaNoFuso(new Date())),
        forma: nomeDaForma(forma),
        terminal: terminalId,
        primeiroNoPdv: true,
      });
      if (!res?.enfileirados) this.logger.warn(`totem ${ped.id}: a via "PAGO NO CAIXA" não saiu (${res?.aviso ?? 'sem impressora de cupom'})`);
    } catch (e: any) {
      this.logger.warn(`totem ${ped.id}: a via "PAGO NO CAIXA" não saiu (${e?.message ?? e})`);
    }
  }

  async avancar(
    tenantId: string,
    id: string,
    dados?: {
      entregadorId?: string | null;
      entregadorNome?: string | null;
      entregadorTelefone?: string | null;
      // Multi-parada (proximaSaida) cuida do rastreio por parada ativa — passa true
      // para NÃO disparar o link aqui (senão todas as paradas receberiam de uma vez).
      skipRastreio?: boolean;
      /**
       * A etapa que QUEM CHAMOU viu (o KDS, o "Avisar pronto", a tela do Delivery). O pedido já está onde esta chamada
       * queria — outro "pronto" chegou antes (duas estações terminando juntas, dois cliques) — = devolve o pedido sem
       * mexer: é a mesma intenção, já cumprida. Está noutra etapa = 409. Sem `de`, avança um passo do que estiver.
       */
      de?: string | null;
      /**
       * Quem avança pela TELA (o painel do Delivery): o pedido em rota que pede o código do cliente só conclui sem ele pelo
       * presidente (pedido do dono, 07/12/2026 — `presidenteConcluiSemCodigo`). Sem `quem`, as rotinas internas seguem livres.
       */
      quem?: QuemConclui | null;
      /** O MEI prestador escolheu este pedido (leu o QR no app dele). Só quem chama por dentro marca — ver `conferirEntregador`. */
      oPrestadorEscolheu?: boolean;
    },
  ) {
    const ped = await this.carregar(tenantId, id);
    const queria = dados?.de ? proximaEtapa(dados.de, ped.tipo) : null;
    if (dados?.de && ped.status !== dados.de) {
      if (queria && ped.status === queria) return ped;
      throw new ConflictException('O pedido mudou de etapa enquanto você avançava. A tela vai atualizar.');
    }
    if (ped.status === 'cancelado' || ped.status === 'novo')
      throw new BadRequestException('Aceite o pedido antes de avançar.');
    const idx = FLUXO.indexOf(ped.status);
    // 'entregue' (marcado pelo entregador) não faz parte do FLUXO do kanban: a
    // conferência do atendente o conclui direto. Os demais avançam pelo FLUXO.
    const proximo =
      ped.status === 'entregue'
        ? 'concluido'
        : idx >= 0 && idx < FLUXO.length - 1
          ? FLUXO[idx + 1]
          : null;
    if (!proximo) throw new BadRequestException('Pedido já concluído.');
    // Retirada não passa por "despachado" (não há entregador): pronto → concluído.
    const novo = ped.tipo === 'retirada' && proximo === 'despachado' ? 'concluido' : proximo;
    // Totem em DINHEIRO ainda não pago não sai da lista pelo "avançar" (pedido do dono, 16/11/2026: "pode sumir da tela de
    // retiradas/encomendas, porém somente quando pago"): a cobrança é o "Cobrar e entregar" da Retirada (`entregarBalcao`).
    if (novo === 'concluido' && !nadaAReceberNaPorta(ped) && DeliveryService.grupoCanal(ped.canal ?? '') === 'totem')
      throw new BadRequestException(
        'Pedido do totem ainda não foi pago: cobre em PDV · Balcão › Retirada / Encomendas, no "Cobrar e entregar".',
      );
    // A TRAVA DO PEDIDO ENQUANTO O CLIENTE ALTERA (mig 517, TR-2): o pedido em "confirmado" ou "pronto" não fica pronto,
    // não sai e não conclui enquanto o cliente confere a mudança pelo WhatsApp — 409 `PEDIDO_EM_ALTERACAO` com a hora e o
    // que ele quer (a tela oferece "Esperar | Liberar o pedido"). Despachado e entregue seguem (já saiu). Quem está pagando no Pix
    // (TR-9) segura só a saída: o "pronto" segue.
    if (ped.status === 'confirmado' || ped.status === 'pronto')
      await this.travas?.exigirSemTrava(tenantId, id, undefined, novo === 'pronto' ? 'pronto' : 'sair');
    if (novo === 'despachado') {
      await this.conferirEntregador(tenantId, dados?.entregadorId, { oPrestadorEscolheu: dados?.oPrestadorEscolheu === true });
      // AE-8: o pedido a receber só sai com quem leva (a mesma regra do "Despachar" e do despacho de vários).
      await this.exigirQuemLeva(tenantId, ped, dados?.entregadorId);
    }
    // O CÓDIGO DE ENTREGA na conclusão pela tela: antes de gravar (V86) — o "Avançar" do cartão em rota não pula o código.
    const presidenteSemCodigo = presidenteConcluiSemCodigo(ped, dados?.quem);
    const patch: any = { status: novo };
    if (novo === 'pronto') patch.prontoEm = new Date();
    if (novo === 'despachado') {
      patch.despachadoEm = new Date();
      // Entrega recebe o entregador; retirada não precisa.
      if (dados?.entregadorNome != null)
        patch.entregadorNome = dados.entregadorNome || null;
      if (dados?.entregadorId != null)
        patch.entregadorId = dados.entregadorId || null;
      if (dados?.entregadorTelefone != null)
        patch.entregadorTelefone = dados.entregadorTelefone || null;
    }
    if (novo === 'concluido') patch.concluidoEm = new Date();
    patch.updatedAt = new Date(); // bump explícito → sync edge→nuvem pega a transição (LWW/cursor)
    // Gravação CONDICIONAL à etapa lida (V43): dois "pronto" ao mesmo tempo (duas estações terminando juntas, o "Finalizar
    // todos" com 8 em paralelo, dois cliques) faziam o segundo reler 'pronto' e avançar para despachado — mandando o
    // dispatch ao canal e o rastreio ao cliente (auditoria do KDS, 11/11/2026). Só um avança; o outro recebe 409.
    // O que conclui SEM NADA A RECEBER (o prêmio cobriu tudo) sai quitado na mesma gravação, sem forma e sem caixa.
    const semReceber = novo === 'concluido' && !ped.pago && nadaAReceberNaPorta(ped);
    const row = semReceber
      ? await this.concluirSemReceber(tenantId, id, ped.status, patch)
      : (
          await this.db
            .update(pedidoExterno)
            .set(patch)
            .where(and(eq(pedidoExterno.id, id), eq(pedidoExterno.status, ped.status)))
            .returning()
        )[0];
    if (!row) {
      // Perdeu a corrida da gravação. Com `de`: se o outro levou o pedido exatamente para onde este queria, é a mesma
      // intenção — devolve o pedido como ficou, sem repetir os avisos aos canais.
      if (queria) {
        const agora = await this.carregar(tenantId, id);
        if (agora.status === queria) return agora;
      }
      throw new ConflictException('O pedido mudou de etapa enquanto você avançava. A tela vai atualizar.');
    }
    if (presidenteSemCodigo && dados?.quem)
      await this.auditarSemCodigo(tenantId, ped, dados.quem, 'concluiu_sem_codigo', {
        id: dados.quem.colaboradorId ?? null,
        nome: null,
        como: 'presidente',
      });
    return this.depoisDoAvanco(tenantId, ped.status, row, novo, dados);
  }

  /**
   * O pedido SAIU sem passar pelo "Pronto" do KDS: a via de produção que esperava por ele sai agora (ERR-2021, pedido do dono,
   * 26/12/2026). O serviço decide se havia via esperando; aqui, só a garantia de que ela nunca segura a entrega — com try/catch, não
   * `.catch()` na chamada, pela razão do ERR-449.
   */
  private async viaQueEsperavaOKds(tenantId: string, ped: { id: string; comandaId: string | null }): Promise<void> {
    if (!ped.comandaId) return;
    try {
      await this.producao.viaDoQueSaiuSemPronto(tenantId, ped.comandaId);
    } catch (e: any) {
      this.logger.warn(`a via de produção do pedido ${ped.id} que esperava o KDS não saiu: ${e?.message ?? e}`);
    }
  }

  /**
   * O que sai DEPOIS de gravar a etapa nova do pedido (a cozinha acompanha, estoque e gaveta na conclusão, o envio à nuvem,
   * o webhook e o aviso a cada canal). Um lugar só: o `avancar` e o reflexo do "pronto" da cozinha (`refletirProntoDaCozinha`,
   * que grava dentro da trava do pedido — KDS-R2-05) mandam os mesmos avisos.
   */
  private async depoisDoAvanco(
    tenantId: string,
    antes: string,
    row: any,
    novo: string,
    dados?: { skipRastreio?: boolean },
  ) {
    // O "Pronto" marcado na loja pelo painel (ou pelo PDV › Retirada) também fecha a etapa na cozinha (auditoria do KDS,
    // O11): a TV de senhas passa a mostrar a senha em "Pronto". Quando o pronto veio do próprio KDS (`aoProducaoPronto`,
    // só com todos os cartões prontos), não sobra cartão a mudar. Nunca segura o avanço do pedido — fica no log. Com
    // try/catch, não `.catch()` na chamada: o erro SÍNCRONO (o serviço sem o método, um TypeError antes de haver promessa)
    // escapava do `.catch()` e derrubava o avanço — o totem pago deixava de concluir no pronto da cozinha (ERR-449).
    if (novo === 'pronto' && row.comandaId) {
      try {
        await this.producao.prontoPeloPedido(tenantId, row.comandaId);
      } catch (e: any) {
        this.logger.warn(`cozinha não acompanhou o pronto do pedido ${row.id}: ${e?.message ?? e}`);
      }
    }
    if (novo === 'despachado' || novo === 'concluido') await this.viaQueEsperavaOKds(tenantId, row);
    // Ao concluir (entrega): baixa o estoque e concilia o dinheiro na gaveta.
    if (novo === 'concluido' && row.comandaId) {
      await this.vendas
        .baixarEstoqueExterno(tenantId, row.comandaId)
        // NUNCA engolir em silêncio: o pedido conclui de qualquer jeito (não dá para
        // segurar a entrega por causa do estoque), mas sem o MOTIVO ninguém descobre
        // por que o insumo não saiu — o saldo simplesmente para de bater.
        // E a falha guarda a PENDÊNCIA durável (EST-R2-06, rodada 4): a rotina refaz até o desfecho, passando das 48 h.
        .catch((e) => this.baixaDaConclusaoFalhou(tenantId, row, e));
      await this.reconciliarDinheiro(tenantId, row);
    }
    void this.flash.flashPedidos([row.id]); // push IMEDIATO p/ a nuvem (app do entregador vê em segundos)
    // Do "entregue" para o "concluído" não há o que dizer ao cliente: os dois dão o MESMO aviso ("Pedido entregue"), e ele já
    // saiu no "entregue" (`marcarEntregue`). O acerto do entregador marca os dois, às vezes no mesmo segundo — o cliente recebia
    // o aviso duas vezes (ERR-1890).
    if (!(antes === 'entregue' && novo === 'concluido')) void this.dispararWebhook(tenantId, row);
    // Despacho ÚNICO (scan do app, /e/ web, "avançar" do painel): manda o link de
    // rastreio+código ao cliente. O módulo entregador (cloud-only) ouve este evento.
    // Multi-parada passa skipRastreio (envia por parada ativa, não de uma vez só).
    if (novo === 'despachado' && !dados?.skipRastreio)
      this.events.emit('pedido.despachado', { tenantId, pedidoId: row.id });
    // Cardápio Web — as ações da documentação deles, na ordem (`acoesDoCardapioWeb`, INT-R1-13): a retirada pronta é
    // preparada E liberada (ready + dispatch); a entrega pronta é ready; a que sai é dispatch (released); a concluída é
    // delivered. Antes o despacho mandava `ready` e o pedido nunca chegava a "saiu para entrega" lá. O agendado leva o
    // "Iniciar preparação" antes do primeiro preparado (INT-R1-78).
    void this.statusBackCwEmOrdem(tenantId, row, acoesDoCardapioWeb(row.tipo, antes, novo, agendadoNoCardapioWeb(row)));
    // iFood: pronto → readyToPickup; despachado → dispatch.
    if (novo === 'pronto') void this.statusBackIfood(tenantId, row, 'ready');
    else if (novo === 'despachado') void this.statusBackIfood(tenantId, row, 'dispatch');
    // 99food: pronto → ready; concluído → delivered (self-delivery).
    if (novo === 'pronto') void this.statusBackFood99(tenantId, row, 'ready');
    else if (novo === 'concluido') void this.statusBackFood99(tenantId, row, 'delivered');
    // Anota Aí: pronto → pronto; concluído → finalizar.
    if (novo === 'pronto') void this.statusBackAnotaAi(tenantId, row, 'ready');
    else if (novo === 'concluido') void this.statusBackAnotaAi(tenantId, row, 'finalizar');
    return row;
  }

  // Despacha DIRETO para "em rota" (Painel de controle): confirmado|pronto →
  // despachado, pulando a etapa 'pronto' do AVANÇAR (o 'pronto' fica só no botão
  // PRONTO e no reflexo do KDS). Só entrega (retirada não vai para rota).
  async despachar(
    tenantId: string,
    id: string,
    dados?: {
      entregadorId?: string | null;
      entregadorNome?: string | null;
      entregadorTelefone?: string | null;
      /** O MEI prestador aceitou a oferta deste pedido. Só quem chama por dentro marca — ver `conferirEntregador`. */
      oPrestadorEscolheu?: boolean;
    },
  ) {
    const ped = await this.carregar(tenantId, id);
    if (ped.tipo === 'retirada')
      throw new BadRequestException('Pedido de retirada não vai para entrega.');
    if (!['confirmado', 'pronto'].includes(ped.status))
      throw new BadRequestException('Só é possível despachar um pedido em produção ou pronto.');
    // A trava do pedido enquanto o cliente altera (mig 517, TR-2): o despacho direto também espera.
    await this.travas?.exigirSemTrava(tenantId, id);
    await this.conferirEntregador(tenantId, dados?.entregadorId, { oPrestadorEscolheu: dados?.oPrestadorEscolheu === true });
    // AE-8: o entregador que leu o QR (a reserva da fila) leva — a escolha de outro não o troca, nesta porta também (a mesma
    // régua do despacho de vários e do KDS, V74; a rota de um pedido só segue aberta). Sem escolha, sai com quem leu.
    if (dados?.entregadorId && ped.entregadorId && String(ped.entregadorId) !== String(dados.entregadorId))
      throw new ConflictException({ code: 'JA_TEM_QUEM_LEVA', message: fraseJaTemQuemLeva(ped.entregadorNome) });
    // AE-8: o pedido a receber só sai com quem leva — antes de gravar (V86).
    await this.exigirQuemLeva(tenantId, ped, dados?.entregadorId);
    // Gravação CONDICIONAL à etapa lida (V43): dois "Despachar" juntos (dois cliques, o despacho de vários com o painel de
    // outra pessoa) mandavam o "saiu" duas vezes ao canal e ao cliente. Só um grava; o outro relê.
    const [row] = await this.db
      .update(pedidoExterno)
      .set({
        status: 'despachado',
        despachadoEm: new Date(),
        entregadorNome:
          dados?.entregadorNome != null ? dados.entregadorNome || null : ped.entregadorNome,
        entregadorId:
          dados?.entregadorId != null ? dados.entregadorId || null : ped.entregadorId,
        entregadorTelefone:
          dados?.entregadorTelefone != null
            ? dados.entregadorTelefone || null
            : ped.entregadorTelefone,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(pedidoExterno.id, id),
          eq(pedidoExterno.tenantId, tenantId),
          eq(pedidoExterno.status, ped.status),
          // Quem leva também é condição (V141): o entregador que leu o QR entre a leitura e a gravação (a reserva da fila) não é
          // trocado calado — vale o entregador lido ou o escolhido agora.
          quemLevaComoLido(ped.entregadorId ?? null, dados?.entregadorId || null),
        ),
      )
      .returning();
    if (!row) {
      // O outro despacho levou o pedido para onde este queria: a mesma intenção, já cumprida (sem repetir os avisos).
      const agora = await this.carregar(tenantId, id);
      if (agora.status === 'despachado') return agora;
      // O entregador leu o QR do pedido no meio (a reserva da fila): ele leva — a escolha não o troca (AE-8).
      if (agora.status === ped.status && (agora.entregadorId ?? null) !== (ped.entregadorId ?? null))
        throw new ConflictException({ code: 'JA_TEM_QUEM_LEVA', message: fraseJaTemQuemLeva(agora.entregadorNome) });
      throw new ConflictException('O pedido mudou de etapa enquanto você despachava. A tela vai atualizar.');
    }
    void this.flash.flashPedidos([row.id]); // push imediato → app do entregador vê em segundos
    void this.dispararWebhook(tenantId, row);
    // Despacho direto do painel → link de rastreio+código ao cliente (evento ouvido
    // pelo módulo entregador, cloud-only). Sempre pedido único (multi-parada usa avancar).
    this.events.emit('pedido.despachado', { tenantId, pedidoId: row.id });
    // CW: saiu para entrega = dispatch (released); do pedido ainda em produção, antes o ready (INT-R1-13).
    void this.statusBackCwEmOrdem(tenantId, row, acoesDoCardapioWeb(row.tipo, ped.status, 'despachado', agendadoNoCardapioWeb(row)));
    void this.statusBackIfood(tenantId, row, 'dispatch');
    // Consistência de canal (S4): o despacho pula 'pronto', mas 99food/Anota Aí não
    // têm etapa de "despacho" — avisamos 'ready' para todos os canais receberem o
    // mesmo tratamento que o AVANÇAR daria (senão o pedido "some" da plataforma).
    void this.statusBackFood99(tenantId, row, 'ready');
    void this.statusBackAnotaAi(tenantId, row, 'ready');
    return row;
  }

  /**
   * O REFLEXO DO "PRONTO" DA COZINHA NO PEDIDO DO CANAL, decidido DENTRO da trava do pedido (auditoria do KDS, rodada 2,
   * KDS-R2-05 e DP-K2). Antes o ouvinte lia "a comanda está toda pronta" e a trava SOLTOS e só depois gravava:
   *  · a alteração do cliente gravando o cartão novo (a batata) com o pedido preso não impedia o "pronto" — a leitura
   *    da comanda era de antes dela, e o pedido ia a "pronto" (canal avisado) com a batata ainda na Chapa;
   *  · a trava criada logo DEPOIS do "Pronto" do KDS recusava o reflexo (409 só no log) e ninguém o refazia quando ela
   *    acabava — se o cliente desistisse ou mudasse só o endereço, o pedido ficava "em produção" para sempre.
   * Agora o pedido do canal é preso para gravar (`for update`, a MESMA linha do `travar` e da alteração) e SÓ DEPOIS se
   * relêem a comanda e a trava; a gravação condicional `confirmado → pronto` é na mesma transação; os avisos saem depois
   * do commit (`depoisDoAvanco`, os mesmos do `avancar`). Com a trava valendo, não sobe — e é refeito quando ela acaba
   * (`aoMudarATrava` e `prontosDepoisDaTrava`). Devolve o pedido lido (com `avancou`) ou null: sem pedido, a comanda ainda
   * não pronta, ou a trava segurando.
   */
  async refletirProntoDaCozinha(
    tenantId: string,
    comandaId: string,
    o: { algumPronto?: boolean } = {},
  ): Promise<{ id: string; status: string; canal: string | null; pago: boolean | null; avancou: boolean } | null> {
    const r = await this.db.transaction(async (tx: any) => {
      const [ped] = await tx
        .select({ id: pedidoExterno.id, status: pedidoExterno.status, canal: pedidoExterno.canal, pago: pedidoExterno.pago })
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.comandaId, comandaId)))
        .limit(1)
        .for('update');
      if (!ped) return null;
      // Item acrescentado depois do aceite vira um SEGUNDO card da mesma comanda: o pedido só está pronto (e o canal só é
      // avisado) quando o último card fica pronto. Lido DEPOIS de prender o pedido: a alteração que gravava o cartão novo
      // já confirmou (e ele conta) ou ainda nem começou (e vai achar o pedido em "pronto" e devolvê-lo à produção).
      if (!(await this.producao.comandaTodaPronta(tenantId, comandaId, tx, o))) return null;
      if (ped.status !== 'confirmado') return { ped, row: null };
      // A trava do cliente (mig 517): o pedido não fica pronto enquanto ele confere a mudança — o reflexo volta quando ela
      // acaba. Lida com o pedido preso: a trava não nasce entre esta leitura e a gravação.
      if (this.travas && (await this.travas.travaAtiva(tenantId, ped.id, tx, 'pronto'))) return null;
      const [row] = await tx
        .update(pedidoExterno)
        .set({ status: 'pronto', prontoEm: new Date(), updatedAt: new Date() })
        .where(and(eq(pedidoExterno.id, ped.id), eq(pedidoExterno.status, 'confirmado')))
        .returning();
      return { ped, row: row ?? null };
    });
    if (!r) return null;
    if (r.row) await this.depoisDoAvanco(tenantId, 'confirmado', r.row, 'pronto'); // + status-back ready a cada canal
    return { ...r.ped, status: r.row ? 'pronto' : r.ped.status, avancou: !!r.row };
  }

  /**
   * A trava do cliente ACABOU (confirmou, desistiu, venceu, foi descartada ou liberada pela loja): o pronto da cozinha que
   * ela segurou sobe agora (KDS-R2-05). Na NUVEM de uma loja com o servidor ligado, quem tem a cozinha e o pedido é o
   * servidor da loja (V53): ele refaz pela varredura `prontosDepoisDaTrava`. Nunca lança (V3).
   */
  @OnEvent(EVENTO_TRAVA_DO_PEDIDO)
  async aoMudarATrava(payload: { tenantId?: string; pedidoId?: string; trava?: unknown }) {
    if (!payload?.tenantId || !payload?.pedidoId || payload.trava) return;
    try {
      await this.refazerProntoDoPedido(payload.tenantId, payload.pedidoId);
    } catch (e: any) {
      this.logger.warn(`pronto do pedido ${payload.pedidoId} depois da trava: ${e?.message ?? e}`);
    }
  }

  /** O reflexo do pronto de UM pedido que a trava segurou (o ouvinte e a varredura). Só o "confirmado" com comanda. */
  private async refazerProntoDoPedido(tenantId: string, pedidoId: string): Promise<boolean> {
    const [p] = await this.db
      .select({ status: pedidoExterno.status, comandaId: pedidoExterno.comandaId, unidadeId: pedidoExterno.unidadeId })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!p || p.status !== 'confirmado' || !p.comandaId) return false;
    if (!ehServidorLocal() && (await edgeAtivo(this.db, tenantId, p.unidadeId ?? null))) return false;
    // `algumPronto`: este caminho não veio de um "Pronto" — o pedido sem cozinha (ou com tudo cancelado) não sobe.
    return (await this.refletirProntoDaCozinha(tenantId, p.comandaId, { algumPronto: true }))?.avancou === true;
  }

  /**
   * A VARREDURA dos prontos que a trava segurou (KDS-R2-05): o fim da trava nem sempre vira evento AQUI — ela vence pelo
   * relógio, a mudança é decidida no servidor da loja (aplicada só com o endereço, ou recusada), ou o fim chega ao servidor
   * da loja pelo sync. Pega o pedido "confirmado" que teve trava nas últimas 12 h, já não tem trava valendo e cuja cozinha
   * está toda pronta (com pelo menos um cartão pronto), e refaz o reflexo (que relê tudo dentro da trava do pedido). As
   * condições do pulo estão no `where` (V84); até 50 por volta, a mais antiga primeiro. Devolve quantos subiram.
   */
  // `soEmpresas`: só para o teste (no CI as specs dividem o banco); a rotina não passa nada.
  async prontosDepoisDaTrava(o: { limite?: number; soEmpresas?: string[] } = {}): Promise<number> {
    const limite = o.limite ?? 50;
    const linhas: any = await this.db.execute(sql`
      select p.tenant_id, p.id from pedido_externo p
       where p.status = 'confirmado' and p.comanda_id is not null
         ${o.soEmpresas?.length ? sql`and p.tenant_id in (${sql.join(o.soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``}
         and exists (select 1 from pedido_trava t
                      where t.tenant_id = p.tenant_id and t.pedido_id = p.id and t.created_at > now() - interval '12 hours')
         and ${pedidoSemTravaSql('p', 'pronto')}
         ${
           // Na NUVEM, a loja com o servidor ligado fica com ele (V53) — o pulo vai no `where` (V84), a MESMA régua do
           // `edgeAtivo` (tabelas só da nuvem; no servidor da loja não se pergunta).
           ehServidorLocal()
             ? sql``
             : sql`and not exists (select 1 from edge_status e
                                    where e.tenant_id = p.tenant_id and e.recebido_em >= now() - make_interval(mins => ${EDGE_JANELA_MIN})
                                      and (p.unidade_id is null or e.unidade_id = p.unidade_id or e.unidade_id is null))
                   and not exists (select 1 from edge_heartbeat h
                                    where h.tenant_id = p.tenant_id and h.recebido_em >= now() - make_interval(mins => ${EDGE_JANELA_MIN})
                                      and (p.unidade_id is null or h.unidade_id = p.unidade_id or h.unidade_id is null))`
         }
         and exists (select 1 from producao_pedido c
                      where c.tenant_id = p.tenant_id and c.comanda_id = p.comanda_id and c.destino_tipo = 'kds'
                        and c.status in ('pronto', 'entregue'))
         and not exists (select 1 from producao_pedido c
                          where c.tenant_id = p.tenant_id and c.comanda_id = p.comanda_id and c.destino_tipo = 'kds'
                            and c.status not in ('cancelado', 'pronto', 'entregue'))
       order by p.updated_at, p.id
       limit ${limite}`);
    let n = 0;
    for (const l of (linhas.rows ?? linhas) as any[]) {
      try {
        if (await this.refazerProntoDoPedido(String(l.tenant_id), String(l.id))) n++;
      } catch (e: any) {
        this.logger.warn(`pronto do pedido ${l.id} depois da trava (varredura): ${e?.message ?? e}`);
      }
    }
    return n;
  }

  // Reflexo do KDS: quando a produção da comanda fica 'pronto', o pedido de delivery
  // ligado sobe para 'pronto' no Painel (só se ainda estiver 'confirmado'). Idempotente
  // e best-effort — nunca derruba o avanço do KDS. Decide dentro da trava do pedido (`refletirProntoDaCozinha`).
  @OnEvent('producao.pronto')
  async aoProducaoPronto(payload: { tenantId: string; comandaId?: string | null }) {
    const tenantId = payload?.tenantId;
    const comandaId = payload?.comandaId;
    if (!tenantId || !comandaId) return;
    let ped: { id: string; status: string; canal: string | null; pago: boolean | null } | null = null;
    try {
      // A comanda ainda não toda pronta, ou a trava do cliente segurando: o pedido fica (e o totem não conclui).
      ped = await this.refletirProntoDaCozinha(tenantId, comandaId);
      if (!ped) return;
    } catch (e: any) {
      // Nunca derruba o avanço do KDS — mas o pedido que não subiu para "pronto" fica com o motivo.
      this.logger.warn(`pronto do KDS não refletido no pedido da comanda ${comandaId}: ${e?.message ?? e}`);
      return;
    }
    // Totem com a opção "o pago sai da lista quando ficar pronto" (mig 301): o pronto da cozinha
    // é o "Entregar" do balcão — conclui, baixa o estoque (idempotente) e sai de "Retirada /
    // Encomendas". Só o JÁ PAGO: o que ainda deve (produz antes de cobrar) espera o "Cobrar e
    // entregar". A senha segue no KDS / quadro de senhas, que lê a produção.
    if (!ped || !ped.pago || DeliveryService.grupoCanal(ped.canal ?? '') !== 'totem') return;
    try {
      if (!(await this.totemConcluiAoFicarPronto(tenantId))) return;
      const atual = await this.carregar(tenantId, ped.id);
      if (atual.status !== 'pronto') return; // já concluído no balcão, cancelado etc.
      await this.entregarBalcao(tenantId, null, ped.id, null);
    } catch (e: any) {
      // O pedido fica pronto na lista e o balcão conclui com "Entregar" — mas com o motivo no log.
      this.logger.warn(`totem: pedido ${ped.id} pronto e pago não concluiu sozinho: ${e?.message ?? e}`);
    }
  }

  // O entregador marca ENTREGUE: despachado → 'entregue'. Waypoint interno — o cliente
  // recebeu, mas o pedido AGUARDA A CONFERÊNCIA do atendente (que finaliza → 'concluido'
  // + acerto de caixa/estoque/ganhos). Os callbacks de marketplace ('delivered') seguem
  // disparando na CONCLUSÃO (avancar), não aqui. Idempotente.
  async marcarEntregue(tenantId: string, _atorId: string, id: string) {
    const ped = await this.carregar(tenantId, id);
    if (ped.status === 'concluido' || ped.status === 'entregue') return ped;
    if (ped.status !== 'despachado')
      throw new BadRequestException('O pedido precisa estar em rota para ser marcado como entregue.');
    // Gravação CONDICIONAL à etapa lida (V43): o cancelamento que chega entre a leitura e a gravação não vira "entregue".
    const [row] = await this.db
      .update(pedidoExterno)
      .set({ status: 'entregue', entregueEm: new Date(), updatedAt: new Date() })
      .where(and(eq(pedidoExterno.id, id), eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.status, 'despachado')))
      .returning();
    if (!row) {
      const agora = await this.carregar(tenantId, id);
      if (agora.status === 'concluido' || agora.status === 'entregue') return agora;
      throw new ConflictException('O pedido mudou de etapa enquanto você confirmava a entrega. A tela vai atualizar.');
    }
    void this.flash.flashPedidos([row.id]); // push imediato → conferência aparece na nuvem
    void this.dispararWebhook(tenantId, row);
    return row;
  }

  // Finaliza a entrega (Painel de controle, Fase 5). Pago online — ou sem nada a receber, com o
  // prêmio cobrindo tudo — conclui direto, sem forma e sem caixa;
  // a-receber exige a CONFERÊNCIA (forma recebida) e registra o valor no caixa de
  // entregas (turno 'delivery' aberto) antes de concluir. Sem forma no a-receber,
  // devolve { precisaConferencia } para o front abrir o modal.
  async finalizar(
    tenantId: string,
    atorId: string,
    id: string,
    opts: {
      forma?: string;
      valorRecebido?: number;
      pagamentos?: any[];
      /** A conferência do Pix transferido, na forma única; na divisão, ela vem em cada parte. */
      conferencia?: unknown;
      /** Quem finaliza pela tela: o pedido em rota que pede o código só conclui sem ele pelo presidente (07/12/2026). */
      quem?: QuemConclui | null;
    } = {},
  ) {
    const ped = await this.carregar(tenantId, id);
    if (ped.status === 'concluido') return ped;
    // Aceita 'despachado' (em rota) OU 'entregue' (o entregador marcou entregue e
    // aguarda a conferência do atendente).
    if (ped.status !== 'despachado' && ped.status !== 'entregue')
      throw new BadRequestException('Só é possível finalizar um pedido em rota ou entregue.');
    // O CÓDIGO DE ENTREGA (pedido do dono, 07/12/2026): em rota, com o código pedido, só o presidente finaliza sem ele — os
    // outros confirmam antes pelo código ou pela senha de um gerente (`confirmarEntregaSemCodigo`), e aí o pedido já está
    // "entregue". Antes de qualquer gravação (V86): o recebimento no caixa de entregas não entra para um pedido recusado.
    const presidenteSemCodigo = presidenteConcluiSemCodigo(ped, opts.quem);
    const concluido = async (row: any) => {
      if (presidenteSemCodigo && opts.quem && row?.status === 'concluido')
        await this.auditarSemCodigo(tenantId, ped, opts.quem, 'concluiu_sem_codigo', {
          id: opts.quem.colaboradorId ?? null,
          nome: null,
          como: 'presidente',
        });
      return row;
    };
    // Pago online, já quitado ou SEM NADA A RECEBER (pedido do dono, 25/12/2026: "como não tem custo, não tem forma de pagamento"):
    // conclui direto, sem conferência e sem caixa. A forma que uma tela antiga ainda mande é ignorada — não há o que receber.
    if (nadaAReceberNaPorta(ped)) return concluido(await this.avancar(tenantId, id));
    // A-receber: precisa da forma recebida (conferência). Split → rótulo combinado.
    let formaFinal = String(opts.forma ?? '').trim().toLowerCase();
    if (opts.pagamentos?.length) {
      // Só lê: a divisão é gravada junto com o recebimento (`gravarRecebimento`), nunca antes de saber que há caixa aberto.
      const { formaLabel } = this.linhasDoSplit(opts.pagamentos);
      if (formaLabel) formaFinal = formaLabel;
    }
    if (!formaFinal) return { precisaConferencia: true };
    const pix = await this.conferirPixDoPedido(tenantId, formaFinal, opts.conferencia, opts.pagamentos);
    // Registra o recebimento no caixa de entregas aberto.
    const sessaoId = await this.caixaDeEntregasAberto(tenantId);
    if (!sessaoId)
      throw new BadRequestException(
        'Abra o caixa de entregas para registrar o recebimento do entregador.',
      );
    // A divisão, o pedido pago e o lançamento no caixa de entregas entram juntos, ou nenhum (ERR-579).
    // O valor que o entregador trouxe vai junto: menos que o devido não quita o pedido (CAR-C-04).
    const recebido = await this.gravarRecebimento(tenantId, id, {
      sessaoId,
      forma: formaFinal,
      pagamentos: opts.pagamentos,
      pix,
      valorRecebido: !opts.pagamentos?.length && formaFinal === 'dinheiro' ? opts.valorRecebido ?? null : null,
    });
    if (!recebido) {
      // Outro toque recebeu primeiro: não grava de novo, e o pedido segue de onde está.
      const agora = await this.carregar(tenantId, id);
      if (agora.status === 'concluido') return agora;
      if (agora.status === 'cancelado') throw new ConflictException('O pedido foi cancelado enquanto você finalizava. A tela vai atualizar.');
    }
    // Conclui (baixa estoque + webhooks/status-back). Como pago=true, o
    // reconciliarDinheiro interno vira no-op (já registramos acima).
    try {
      return await concluido(await this.avancar(tenantId, id));
    } catch (e) {
      // Dois toques juntos: o outro concluiu entre a leitura e a gravação. É a mesma intenção, já cumprida.
      if (e instanceof ConflictException) {
        const agora = await this.carregar(tenantId, id);
        if (agora.status === 'concluido') return agora;
      }
      throw e;
    }
  }

  /**
   * O caixa de entregas aberto que recebe o que o entregador traz: o do "Finalizar" de um pedido e o do acerto do entregador
   * (frente 2), pela MESMA régua (V74) — a conferência do acerto antes da primeira gravação (V86) e o recebimento de cada comanda
   * dizem a mesma coisa. `null` = nenhum aberto.
   */
  async caixaDeEntregasAberto(tenantId: string): Promise<string | null> {
    const [sessao] = await this.db
      .select({ id: caixaSessao.id })
      .from(caixaSessao)
      .where(and(eq(caixaSessao.tenantId, tenantId), eq(caixaSessao.status, 'aberta'), eq(caixaSessao.origem, 'delivery')));
    return sessao?.id ?? null;
  }

  // ===== Hub "Retirada / Encomendas" (Fase 1, mig 132) =====
  // Grupo de origem do pedido: 'regem' (cardápio próprio) | 'integrado' | 'marketplace'.
  // A regra mora em `common/grupo-do-canal.ts` (o atendente usa a mesma sem importar o Delivery — 03/12/2026).
  private static grupoCanal(canal: string): GrupoDoCanal {
    return grupoDoCanal(canal);
  }

  /**
   * O cliente deste pedido pode receber mensagem pelo WhatsApp do Regem? Só o do canal do Regem: iFood, 99 e os
   * integrados têm o próprio contato com o cliente e não podem receber por aqui (o mesmo motivo do #391).
   */
  static podeAvisarPeloWhatsapp(canal: unknown): boolean {
    return canalAvisaPeloWhatsapp(canal);
  }

  /**
   * O cliente deste pedido pode receber o que o ENTREGADOR manda pelo WhatsApp da loja (rastreio, "chegando", "não
   * consigo falar", a posição dele)? Pedido do dono, 09/11/2026: o do canal do Regem, sempre; o da 99 só na ENTREGA DA
   * LOJA e com o ajuste "Falar com o cliente da 99 pelo WhatsApp" ligado (mig 388) — a 99 manda o celular do cliente. O
   * iFood nunca (termo do iFood: o cliente não pode ser levado a outro canal — ERR-342); os integrados também não (têm o
   * próprio contato com o cliente — #391); a entrega feita pelo entregador da 99, quem avisa é a 99.
   */
  static podeFalarPeloWhatsapp(ped: { canal?: unknown; tipo?: unknown; raw?: unknown }, cliente99Ligado: boolean): boolean {
    if (DeliveryService.podeAvisarPeloWhatsapp(ped?.canal)) return true;
    // Só com o CELULAR do cliente (o dono, 02/12/2026): desde 01/12 a 99 pode mandar só o número virtual — ele não é do
    // cliente nem tem WhatsApp, e o "saiu" ia para ele (`common/telefone-da-99.ts`). Sem o celular, o chat da 99.
    return (
      cliente99Ligado &&
      String(ped?.canal ?? '') === '99food' &&
      modoEntrega(ped ?? {}) === 'propria_canal' &&
      !semCelularDa99(ped?.raw)
    );
  }

  /**
   * O ajuste "Falar com o cliente da 99 pelo WhatsApp" (mig 388, só a nuvem tem a tabela). Na dúvida — sem linha, banco
   * sem a 388, erro de leitura, servidor da loja — desligado: o cliente da 99 não recebe nada pelo WhatsApp da loja.
   */
  async cliente99Ligado(tenantId: string): Promise<boolean> {
    if (ehServidorLocal()) return false;
    try {
      const r: any = await this.db.execute(sql`select cliente_99_whatsapp from robo_config where tenant_id = ${tenantId}::uuid`);
      return (r?.rows ?? r ?? [])[0]?.cliente_99_whatsapp === true;
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code !== '42703' && code !== '42P01') this.logger.warn(`[cliente-99] o ajuste não foi lido (${e?.message ?? e}) — fica desligado`);
      return false;
    }
  }

  /** `podeFalarPeloWhatsapp` lendo o ajuste da 99 só quando o pedido é da 99. */
  async podeFalarComOCliente(tenantId: string, ped: { canal?: unknown; tipo?: unknown; raw?: unknown }): Promise<boolean> {
    if (DeliveryService.podeAvisarPeloWhatsapp(ped?.canal)) return true;
    if (String(ped?.canal ?? '') !== '99food') return false;
    return DeliveryService.podeFalarPeloWhatsapp(ped, await this.cliente99Ligado(tenantId));
  }

  // A PREVISÃO DE CHEGADA do "saiu para entrega" (Onda 0, 01/11/2026). A conta é a do rastreio e mora no
  // `EntregadorService` (posição ao vivo do entregador, roteiro, OSRM) — que depende deste serviço; o contrário seria
  // circular. Então ele entrega a função aqui quando sobe (`onModuleInit`). Sem ela (testes, servidor da loja), sem previsão.
  private previsaoDeChegada?: (tenantId: string, pedidoId: string) => Promise<number | null>;

  definirPrevisaoDeChegada(fn: (tenantId: string, pedidoId: string) => Promise<number | null>): void {
    this.previsaoDeChegada = fn;
  }

  // E passa a mesma previsão adiante, aos pedidos que o atendente virtual vê (26/11 — "cadê meu pedido?" com a previsão
  // real): o `WhatsappService` é dependência deste; o contrário seria circular. A conta só roda na hora da pergunta, então a
  // ordem de subida não importa.
  onModuleInit(): void {
    this.whatsappQr?.definirPrevisaoDoPedido?.((tenantId, pedidoId) => this.horaPrevistaDoPedido(tenantId, pedidoId));
    // O "Quem leva?" do KDS de despacho (AE-8): a produção não pode depender deste serviço (seria circular), então ele se
    // apresenta a ela — o a receber de cada cartão, a lista de entregadores, a conferência antes de gravar e o despacho.
    this.producao?.definirDespachante?.({
      entregasDasComandas: (t, c) => this.entregasDasComandas(t, c),
      entregadores: (t) => this.entregadoresDoQuemLeva(t),
      conferirQuemLeva: (t, c, e) => this.conferirQuemLevaDoKds(t, c, e),
      despacharPeloKds: (t, p, e) => this.despacharPeloKds(t, p, e),
    });
  }

  /** "20h15": o instante arredondado PARA CIMA em 5 min, no fuso da operação (melhor chegar antes do que depois). */
  static horaPorVolta(d: Date): string {
    const cinco = 5 * 60 * 1000;
    return horaNoFuso(new Date(Math.ceil(d.getTime() / cinco) * cinco)).replace(':', 'h');
  }

  /** A previsão ("20h15") de um pedido pelo id — o aviso "saiu" no chat do iFood e da 99 (ponte do chat, parte A2). */
  async horaPrevistaDoPedido(tenantId: string, pedidoId: string): Promise<string | null> {
    return this.horaPrevistaDeChegada(tenantId, { id: pedidoId });
  }

  /** A hora prevista de chegada para o aviso, ou null quando não dá para prever (sem GPS ao vivo, sem endereço, conta absurda). */
  private async horaPrevistaDeChegada(tenantId: string, ped: any): Promise<string | null> {
    if (!this.previsaoDeChegada || ehServidorLocal() || !ped?.id) return null;
    try {
      const min = await this.previsaoDeChegada(tenantId, ped.id);
      if (min == null || !Number.isFinite(min) || min <= 0 || min > 180) return null;
      return DeliveryService.horaPorVolta(new Date(Date.now() + min * 60_000));
    } catch (e: any) {
      this.logger.warn(`[previsao-chegada] pedido ${ped.id}: sem previsão — ${e?.message ?? e}`);
      return null;
    }
  }

  // Lista só os pedidos de RETIRADA e ENCOMENDA, com o grupo de origem e o tipo
  // (retirada = imediata; encomenda = agendada). O front agrupa pelos 3 grupos.
  async listarRetirada(tenantId: string, atual: string | null = null) {
    // O filtro do hub vai na consulta, antes do limite de 200 (DES-R1-13): pegando os 200 mais novos de qualquer tipo e filtrando
    // depois, as entregas do dia escondiam as retiradas mais antigas (ainda abertas). O `filter` abaixo fica como garantia.
    const rows = await this.listar(tenantId, atual, { soRetiradaOuAgendada: true });
    // "Cheguei" (mig 354): a chegada do cliente de cada pedido e o ajuste da loja (o quadro "Clientes esperando" e o
    // "avisar de novo"). Nunca derruba a lista: sem a chegada, a tela segue como antes.
    const [chegadas, ajusteCheguei] = await Promise.all([
      this.chegada.mapaDaLoja(tenantId, atual),
      this.chegada.ajusteDaLoja(tenantId, atual).catch(() => null),
    ]);
    const daRetirada = rows.filter((r) => r.tipo === 'retirada' || r.agendamento != null);
    // A SENHA de cada pedido (pedido do dono, 24/12/2026: "cliente chega com a numeração do pedido e está difícil encontrar"): o
    // cliente traz o nº do app, e o papel no saco e o KDS mostram a senha — o cartão mostra os dois e a busca acha por qualquer um.
    const senhas = await this.senhasDasVendas(tenantId, daRetirada.map((r) => r.comandaId));
    // A RETIRADA QUE NINGUÉM BUSCA (mig 629): há quanto tempo o pronto espera, e se este cliente já deixou pedido sem buscar.
    const abertos = daRetirada.filter((r) => r.tipo === 'retirada' && !['concluido', 'entregue', 'cancelado'].includes(String(r.status)));
    const prontos = abertos.filter((r) => r.status === 'pronto');
    const [esperas, clientes, avisos] = await Promise.all([
      this.retiradaNaoBuscada.esperas(tenantId, prontos.map((r) => String(r.id))),
      this.retiradaNaoBuscada.clientesDosPedidos(tenantId, abertos as any[]),
      // O AVISO QUE SAIU SOZINHO no "Pronto" da cozinha (31/12/2026): só o pedido do Regem — nos outros, o aplicativo avisa.
      avisosDoPronto(this.db, tenantId, prontos.filter((r) => DeliveryService.grupoCanal(r.canal) === 'regem').map((r) => String(r.id))),
    ]);
    const pedidos = daRetirada
      .map((r) => ({
        ...r,
        // O totem em dinheiro ainda não é venda, mas o cliente já está com a senha no papel: é por ela que o caixa o acha.
        ...(senhas.get(String(r.comandaId)) ?? senhaImpressaNoTotem(r) ?? { senha: null, senhaPrefixo: null }),
        chegada: chegadas.get(String(r.id)) ?? null,
        espera: esperas.get(String(r.id)) ?? null,
        avisoDoPronto: avisos.get(String(r.id)) ?? null,
        naoBusca: clientes.get(String(r.id)) ?? null,
        grupoCanal: DeliveryService.grupoCanal(r.canal),
        // O pedido AGENDADO (mig 455) continua "agendado": a tela mostra "Agendado · começa HH:MM" (o `agendadoComeca` do
        // `listar`) e o detalhe oferece "Mudar o horário" — virando "encomenda" aqui, o cartão dizia "Em preparo" desde o
        // aceite e o detalhe perdia o "Mudar o horário" (teste do dono, 29/11/2026).
        retiradaTipo: r.retiradaTipo === 'agendado' ? 'agendado' : r.agendamento != null ? 'encomenda' : 'retirada',
        // 99Food: código de 4 dígitos que o CLIENTE mostra na retirada (`takeaway_code`,
        // fulfillment_mode=1) — a loja confere antes de entregar.
        codigoRetirada:
          r.canal === '99food' && (r.raw as any)?.takeaway_code
            ? String((r.raw as any).takeaway_code)
            : null,
      }));
    const origensEmUso = await this.origensEmUso(tenantId);
    const totemAposPagamento = await this.totemAposPagamento(tenantId);
    const totemConcluiAoFicarPronto = await this.totemConcluiAoFicarPronto(tenantId);
    const fusosDasLojas = await this.fusosDasLojas(tenantId);
    // `totemAlertaMinutos`: a partir de quantos minutos sem pagar o cartão do totem fica em alerta.
    return {
      pedidos,
      origensEmUso,
      totemAposPagamento,
      totemConcluiAoFicarPronto,
      totemAlertaMinutos: MINUTOS_ALERTA_TOTEM,
      cheguei: ajusteCheguei ? { ativo: ajusteCheguei.ativo, deNovoMin: ajusteCheguei.deNovoMin } : null,
      fusosDasLojas,
    };
  }

  /**
   * A SENHA DA VENDA de cada pedido da retirada (a da comanda — a mesma do cartão do KDS, da TV e do papel da produção), numa
   * consulta só para a lista inteira (V39, V85). Leitura de apoio: falhando, a lista segue sem a senha, com o motivo no log (V11) —
   * a tela mostra só o que leu.
   */
  private async senhasDasVendas(
    tenantId: string,
    comandaIds: (string | null | undefined)[],
  ): Promise<Map<string, { senha: number | null; senhaPrefixo: string | null }>> {
    const mapa = new Map<string, { senha: number | null; senhaPrefixo: string | null }>();
    const ids = [...new Set(comandaIds.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))];
    if (!ids.length) return mapa;
    try {
      const r: any = await this.db.execute(sql`
        select id::text as id, senha, senha_prefixo as "senhaPrefixo"
          from comanda
         where tenant_id = ${tenantId}::uuid and id = any(${`{${ids.join(',')}}`}::uuid[])`);
      for (const x of r.rows ?? r)
        mapa.set(String(x.id), { senha: x.senha == null ? null : Number(x.senha), senhaPrefixo: x.senhaPrefixo ?? null });
    } catch (e: any) {
      this.logger.warn(`retirada: a senha dos pedidos não foi lida (${e?.code ?? ''} ${e?.message ?? e})`);
    }
    return mapa;
  }

  /**
   * O FUSO DE CADA LOJA da empresa (loja → fuso gravado), para a cobrança no balcão avisar "este pedido é de DD/MM" pela MESMA
   * régua do fechamento (`lerRecebimentosDeOutroDia`): o dia do pedido e o da abertura do turno no fuso da loja do pedido, sem
   * loja a do turno (revisão da frente do caixa, 22/12/2026 — V74, V46; a tela usava sempre o de São Paulo). Só o id e o fuso,
   * da própria empresa. Leitura de apoio: falhando, `null` (a tela fica com o fuso da operação) e a lista segue.
   */
  private async fusosDasLojas(tenantId: string): Promise<Record<string, string> | null> {
    try {
      const r: any = await this.db.execute(sql`select id::text as id, timezone from unidade where tenant_id = ${tenantId}::uuid`);
      const saida: Record<string, string> = {};
      for (const x of r.rows ?? r) if (x?.timezone) saida[String(x.id)] = String(x.timezone);
      return saida;
    } catch (e: any) {
      this.logger.warn(`retirada: o fuso das lojas não foi lido (${e?.code ?? ''} ${e?.message ?? e})`);
      return null;
    }
  }

  /**
   * O pedido ESPERA o pagamento online (Pix/cartão do nosso cardápio, ou o sinal da encomenda)? Ele não vai para a cozinha
   * antes de pagar: quando o pagamento é aprovado, `aoConfirmarPagamento` o aceita; vencido, o Pix é cancelado. Antes o
   * aceite automático da entrada, o servidor da loja e o resgate da nuvem aceitavam na hora (auditoria do KDS, 11/11/2026).
   */
  static aguardandoPagamentoOnline(p: { statusPagamento?: string | null; sinalStatus?: string | null }): boolean {
    return p.statusPagamento === 'aguardando' || p.sinalStatus === 'pendente';
  }

  /** A retirada já está paga (online, pelo canal ou já cobrada no balcão)? Só ela conclui quando o canal finaliza. */
  static retiradaPaga(p: { pago?: boolean | null; statusPagamento?: string | null }): boolean {
    return p.pago === true || p.statusPagamento === 'aprovado';
  }

  /**
   * Pedido do totem em CARTÃO/PIX ainda em aprovação: o pagamento acontece NO TOTEM. Ele entra
   * na produção sozinho quando o pagamento é aprovado (`liberarPagamentoTotem`) e expira em
   * 5 min se não for. O balcão não pode "Aceitar" (iria para a cozinha sem pagamento aprovado)
   * nem "Receber pagamento" (cobraria no caixa o que o cliente está pagando no totem).
   */
  static pagandoNoTotem(p: {
    canal?: string | null;
    pago?: boolean | null;
    status?: string | null;
    comandaId?: string | null;
    formaPagamento?: string | null;
  }): boolean {
    return (
      DeliveryService.grupoCanal(p.canal ?? '') === 'totem' &&
      !p.pago &&
      p.status === 'novo' &&
      !p.comandaId &&
      String(p.formaPagamento ?? 'dinheiro').trim().toLowerCase() !== 'dinheiro'
    );
  }

  // Totem: o pedido JÁ PAGO sai da lista quando a cozinha marca pronto (mig 301; config da
  // REDE). Desligado (padrão) = como antes: o pago fica até o "Entregar". Leitura BLINDADA:
  // sem a coluna (servidor da loja antes do `.zip`) = desligado.
  async totemConcluiAoFicarPronto(tenantId: string): Promise<boolean> {
    try {
      const r: any = await this.db.execute(sql`
        select totem_conclui_ao_ficar_pronto as v
        from delivery_config
        where tenant_id = ${tenantId} and unidade_id is null
        limit 1`);
      return !!(r.rows ?? r)[0]?.v;
    } catch {
      return false;
    }
  }

  // Gestor liga/desliga "o pago sai da lista quando ficar pronto". Upsert na config da REDE.
  // Devolve se MUDOU, para o controller auditar só a mudança.
  async setTotemConcluiAoFicarPronto(tenantId: string, ligado: boolean) {
    const v = !!ligado;
    const antes = await this.totemConcluiAoFicarPronto(tenantId);
    const upd: any = await this.db.execute(sql`
      update delivery_config set totem_conclui_ao_ficar_pronto = ${v}, updated_at = now()
      where tenant_id = ${tenantId} and unidade_id is null`);
    if ((upd.rowCount ?? 0) === 0) {
      // id pela chave (mig 339): a linha que a nuvem e o servidor da loja criam é a MESMA. Outro salvamento pode criá-la
      // ao mesmo tempo (dois únicos — ERR-391): "não faz nada" e grava de novo por cima.
      await this.db.execute(sql`
        insert into delivery_config (id, tenant_id, unidade_id, totem_conclui_ao_ficar_pronto)
        values (${idConfigDaLoja('delivery_config', tenantId, null)}, ${tenantId}, null, ${v})
        on conflict do nothing`);
      await this.db.execute(sql`
        update delivery_config set totem_conclui_ao_ficar_pronto = ${v}, updated_at = now()
        where tenant_id = ${tenantId} and unidade_id is null`);
    }
    return { totemConcluiAoFicarPronto: v, mudou: antes !== v };
  }

  // Modo de produção do Totem GoGeM (config por loja, nível rede): true = produz só
  // APÓS o pagamento no balcão (padrão); false = produz ao aceitar e cobra depois.
  // Leitura BLINDADA: pré-migration (coluna ausente) ou no edge cai no padrão (true).
  // Público: o processador do edge precisa da MESMA regra para não materializar um
  // pedido de totem ainda não pago (senão a cozinha começa antes do balcão cobrar).
  async totemAposPagamento(tenantId: string): Promise<boolean> {
    try {
      const r: any = await this.db.execute(sql`
        select totem_producao_apos_pagamento as v
        from delivery_config
        where tenant_id = ${tenantId} and unidade_id is null
        limit 1`);
      const row = (r.rows ?? r)[0];
      return row?.v == null ? true : !!row.v;
    } catch {
      return true;
    }
  }

  // Gestor alterna o modo de produção do totem. Upsert na config da REDE (unidade_id null).
  async setTotemModo(tenantId: string, aposPagamento: boolean) {
    const v = !!aposPagamento;
    const upd: any = await this.db.execute(sql`
      update delivery_config set totem_producao_apos_pagamento = ${v}, updated_at = now()
      where tenant_id = ${tenantId} and unidade_id is null`);
    if ((upd.rowCount ?? 0) === 0) {
      // Outro salvamento pode criar a linha ao mesmo tempo (dois únicos — ERR-391): "não faz nada" e grava por cima.
      await this.db.execute(sql`
        insert into delivery_config (id, tenant_id, unidade_id, totem_producao_apos_pagamento)
        values (${idConfigDaLoja('delivery_config', tenantId, null)}, ${tenantId}, null, ${v})
        on conflict do nothing`);
      await this.db.execute(sql`
        update delivery_config set totem_producao_apos_pagamento = ${v}, updated_at = now()
        where tenant_id = ${tenantId} and unidade_id is null`);
    }
    return { totemAposPagamento: v };
  }

  // O ícone e o aviso do PDV: TODO pedido do totem em DINHEIRO ainda não pago, desde a chegada (pedido do dono,
  // 16/11/2026) — nos dois modos da loja: no "produzir só após o pagamento" ele espera o "Receber pagamento"; no outro, vai
  // para a cozinha e pode ficar PRONTO sem ninguém ter cobrado (o caso mais urgente, que vem primeiro). Só leitura: nada
  // muda no pedido (ver `totem-a-pagar.query.ts`). `aposPagamento` diz à tela qual dos dois é o da loja.
  async totemAguardandoPagamento(tenantId: string, atual: string | null) {
    const aposPagamento = await this.totemAposPagamento(tenantId);
    const pedidos = await totemDinheiroAPagar(this.db, tenantId, atual);
    return { ativo: true, aposPagamento, minutos: MINUTOS_ALERTA_TOTEM, pedidos };
  }

  // "Receber pagamento" do totem (modo APÓS pagamento): cobra o dinheiro no caixa e
  // MANDA pra produção — sem concluir. Depois o operador "Entregar" (já pago) conclui e
  // baixa o estoque. = aceitar (produção) + a cobrança do entregarBalcao, sem a entrega.
  async receberPagamentoTotem(
    tenantId: string,
    atorId: string | null,
    id: string,
    terminalId: string | null,
    forma?: string | null,
    pagamentos?: any[],
    conferencia?: unknown,
  ) {
    const pix = await this.conferirPixDoPedido(tenantId, forma, conferencia, pagamentos); // antes do aceite, que já grava
    const ped = await this.carregar(tenantId, id);
    if (ped.status === 'cancelado' || ped.status === 'concluido')
      throw new BadRequestException('Pedido não está aberto.');
    if (ped.pago) throw new BadRequestException('Pedido já está pago.');
    // Cartão/PIX em aprovação no totem: cobrar no caixa seria cobrar duas vezes.
    if (DeliveryService.pagandoNoTotem(ped))
      throw new BadRequestException(
        'Este pedido está sendo pago no totem (cartão/PIX) — não cobre no caixa.',
      );
    // 1) Aceita (cria comanda + lançamento de venda + produção). Idempotente se já aceito.
    if (ped.status === 'novo') await this.aceitar(tenantId, atorId, id);
    // 2) Cobra no caixa aberto do PDV e marca pago — sem concluir (não entrega ainda).
    const [sessao] = await this.db
      .select({ id: caixaSessao.id })
      .from(caixaSessao)
      .where(
        and(
          eq(caixaSessao.tenantId, tenantId),
          eq(caixaSessao.status, 'aberta'),
          eq(caixaSessao.origem, 'pdv'),
          terminalId ? eq(caixaSessao.terminalId, terminalId) : isNull(caixaSessao.terminalId),
        ),
      );
    if (!sessao) throw new BadRequestException('Abra o caixa do PDV para receber o pagamento.');
    let f = forma && String(forma).trim() ? String(forma).trim() : 'dinheiro';
    if (pagamentos?.length) {
      const { formaLabel } = this.linhasDoSplit(pagamentos);
      if (formaLabel) f = formaLabel;
    }
    // A forma escolhida no balcão → card mostra "Pagamento em [forma]". O pedido pago e o lançamento no caixa do atendente
    // entram juntos, uma vez só: o segundo toque não acha mais o pedido a pagar (ERR-579).
    const row = await this.gravarRecebimento(tenantId, id, { sessaoId: sessao.id, forma: f, pagamentos, pix, patch: { atendenteId: atorId ?? null } });
    if (!row) throw new ConflictException('O pedido já foi pago ou mudou agora. A tela vai atualizar.');
    // A via do caixa SÓ AGORA, depois do pagamento (pedido do dono, 16/11/2026): a mesma senha, com "PAGO NO CAIXA" e a
    // forma cobrada no alto. Só no servidor da loja (a nuvem não alcança a térmica). Nunca derruba o pagamento.
    if (ehServidorLocal() && row.comandaId) void this.imprimirViaPagaNoCaixa(tenantId, row, f, terminalId);
    return row;
  }

  // Quais ORIGENS de pedido estão em uso (integração conectada) — o hub de Retirada
  // só mostra a coluna cuja origem está em uso (ou que tem pedido). Cada query é
  // blindada: no EDGE as tabelas `integracao`/`cardapio_config` podem não existir
  // (cloud-only) — aí a origem cai em false e a coluna aparece só se tiver pedido.
  private async origensEmUso(
    tenantId: string,
  ): Promise<{ regem: boolean; integrado: boolean; marketplace: boolean; totem: boolean }> {
    const safe = async <T>(fn: () => Promise<T>, def: T): Promise<T> => {
      try {
        return await fn();
      } catch {
        return def;
      }
    };
    const ativos = await safe(async () => {
      const integ = await this.db
        .select({ canal: integracao.canal, ativo: integracao.ativo })
        .from(integracao)
        .where(eq(integracao.tenantId, tenantId));
      return new Set(integ.filter((i) => i.ativo).map((i) => i.canal));
    }, new Set<string>());
    const regem = await safe(async () => {
      const [cc] = await this.db
        .select({ ativo: cardapioConfig.ativo })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.tenantId, tenantId))
        .limit(1);
      return !!cc?.ativo;
    }, false);
    // Totem em uso = a credencial do GoGeM ativa (marcada pelo próprio GoGeM, mig 290) OU um
    // aparelho totem da rede da loja. "Qualquer servidor_local" contava servidor de loja e sobra
    // de instalação como totem (ERR-108). No servidor da loja a credencial do GoGeM não existe (o
    // servidor_local nunca desce), e quem diz é o aparelho totem, que desce.
    const totem = await safe(async () => {
      const r: any = await this.db.execute(sql`
        select 1 from equipamento
         where tenant_id = ${tenantId}::uuid and ativo
           and ((tipo = 'servidor_local' and integrador = 'gogem') or tipo = 'totem')
         limit 1`);
      return (r.rows ?? r).length > 0;
    }, false);
    return {
      regem,
      integrado: ['anotaai', 'cardapio_web', 'rappi'].some((c) => ativos.has(c)),
      marketplace: ['ifood', '99food', 'keeta'].some((c) => ativos.has(c)),
      totem,
    };
  }

  // Encomendas agrupadas por DATA de entrega/retirada (o que produzir para o dia)
  // — visão operacional de marmitaria (mig 186). `data` (YYYY-MM-DD) filtra uma
  // data; sem ela, retorna todas as datas futuras/pendentes, ascendente.
  async listarEncomendas(tenantId: string, atual: string | null = null, data?: string) {
    const rows = await this.listar(tenantId, atual, { soEncomendas: true });
    const enc = rows
      .filter((r) => r.agendamento != null && r.status !== 'cancelado')
      .map((r) => ({
        ...r,
        grupoCanal: DeliveryService.grupoCanal(r.canal),
        // O dia da LOJA: pelo relógio de UTC, a encomenda das 21h ia para o dia seguinte (ERR-605).
        dataEntrega: dataNoFuso(new Date(r.agendamento as any)),
      }))
      .filter((r) => !data || r.dataEntrega === data);
    const porData = new Map<string, any[]>();
    for (const r of enc) {
      const arr = porData.get(r.dataEntrega) ?? [];
      arr.push(r);
      porData.set(r.dataEntrega, arr);
    }
    return [...porData.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([d, pedidos]) => ({ data: d, total: pedidos.length, pedidos }));
  }

  // Entrega no balcão: conclui um pedido de retirada/encomenda. Se for A-PAGAR
  // (não pago online), joga o valor no caixa (turno) ABERTO do atendente (origem
  // 'pdv' do terminal). Pago online → só conclui (não entra no caixa). mig 132.
  // Sem nada a receber (o prêmio cobriu tudo, 25/12/2026) → só conclui também: não pede forma nem caixa aberto.
  async entregarBalcao(
    tenantId: string,
    atorId: string | null,
    id: string,
    terminalId: string | null,
    dados?: {
      forma?: string | null;
      pagamentos?: any[];
      /** A conferência do Pix transferido, na forma única; na divisão, ela vem em cada parte. */
      conferencia?: unknown;
      /** Quem entrega pela tela: a entrega em rota que pede o código não conclui pelo balcão (07/12/2026), só pelo presidente. */
      quem?: QuemConclui | null;
    },
  ) {
    const ped = await this.carregar(tenantId, id);
    if (ped.status === 'cancelado') throw new BadRequestException('Pedido cancelado.');
    if (ped.status === 'concluido') throw new BadRequestException('Pedido já concluído.');
    if (ped.status === 'novo') throw new BadRequestException('Aceite o pedido antes de entregar.');
    // A trava do pedido enquanto o cliente altera (mig 517, TR-2): a retirada também espera o cliente conferir a mudança.
    await this.travas?.exigirSemTrava(tenantId, id);
    // O CÓDIGO DE ENTREGA (pedido do dono, 07/12/2026): a encomenda de entrega que já saiu aparece no balcão, e o "Entregar"
    // dele concluía sem o código do cliente. Antes de qualquer gravação (V86).
    const presidenteSemCodigo = presidenteConcluiSemCodigo(ped, dados?.quem, RECUSA_SEM_CODIGO_NO_BALCAO);

    const agora = new Date();
    const patch: any = {
      status: 'concluido',
      concluidoEm: agora,
      entregueEm: agora,
      atendenteId: atorId ?? null,
    };
    // A-pagar: precisa do caixa do atendente aberto para receber o valor.
    let sessaoId: string | null = null;
    let formaCobrada = '';
    let pix: PixDoPedido | null = null;
    const semReceber = !ped.pago && nadaAReceberNaPorta(ped);
    if (ped.pago) {
      patch.pagoOnline = true;
    } else if (!semReceber) {
      const [sessao] = await this.db
        .select({ id: caixaSessao.id })
        .from(caixaSessao)
        .where(
          and(
            eq(caixaSessao.tenantId, tenantId),
            eq(caixaSessao.status, 'aberta'),
            eq(caixaSessao.origem, 'pdv'),
            terminalId
              ? eq(caixaSessao.terminalId, terminalId)
              : isNull(caixaSessao.terminalId),
          ),
        );
      if (!sessao)
        throw new BadRequestException('Abra o caixa do PDV para cobrar a retirada.');
      sessaoId = sessao.id;
      // Forma cobrada no balcão → card mostra "Pagamento em [forma]" (não "Pago online").
      formaCobrada = dados?.forma && String(dados.forma).trim() ? String(dados.forma).trim() : '';
      if (dados?.pagamentos?.length) {
        const { formaLabel } = this.linhasDoSplit(dados.pagamentos);
        if (formaLabel) formaCobrada = formaLabel;
      }
      pix = await this.conferirPixDoPedido(tenantId, formaCobrada, dados?.conferencia, dados?.pagamentos);
    }
    // A cobrar: a divisão, a conclusão e o lançamento no caixa entram juntos, uma vez só (ERR-579).
    const lancado = { centavosNoTurno: 0 };
    const row = sessaoId
      ? await this.gravarRecebimento(tenantId, id, { sessaoId, forma: formaCobrada, pagamentos: dados?.pagamentos, pix, patch, lancado })
      : semReceber
        ? await this.concluirSemReceber(tenantId, id, ped.status, patch)
        : (await this.db.update(pedidoExterno).set(patch).where(eq(pedidoExterno.id, id)).returning())[0];
    if (!row) throw new ConflictException('O pedido já foi pago ou mudou agora. A tela vai atualizar.');
    // O RECEBIMENTO NO CAIXA NA AUDITORIA (frente do caixa, 22/12/2026): as 105 retiradas do Anota AI de 11/12 a 21/12
    // entraram no turno 1 de 21/12 pelo "Cobrar e entregar" sem nenhuma linha na trilha — ninguém sabia quem cobrou nem que
    // eram pedidos de outros dias. Agora cada cobrança no balcão registra o turno, a forma, o valor que entrou, o pedido e o
    // dia dele (`deOutroDia` pela mesma régua do fechamento: o dia do pedido antes do dia em que o turno abriu, no fuso da
    // loja). Depois do commit: a auditoria nunca desfaz a cobrança.
    if (sessaoId) await this.auditarRecebimentoNoCaixa(tenantId, atorId, dados?.quem?.nivel ?? null, row, sessaoId, formaCobrada, lancado.centavosNoTurno);
    if (presidenteSemCodigo && dados?.quem)
      await this.auditarSemCodigo(tenantId, ped, dados.quem, 'concluiu_sem_codigo', {
        id: dados.quem.colaboradorId ?? null,
        nome: null,
        como: 'presidente',
      });
    // Baixa o estoque na conclusão (idempotente por ref do movimento).
    if (row.comandaId)
      await this.vendas
        .baixarEstoqueExterno(tenantId, row.comandaId)
        // NUNCA engolir em silêncio: o pedido conclui de qualquer jeito (não dá para
        // segurar a entrega por causa do estoque), mas sem o MOTIVO ninguém descobre
        // por que o insumo não saiu — o saldo simplesmente para de bater.
        // E a falha guarda a PENDÊNCIA durável (EST-R2-06, rodada 4): a rotina refaz até o desfecho, passando das 48 h.
        .catch((e) => this.baixaDaConclusaoFalhou(tenantId, row, e));
    // O balcão entregou sem a cozinha dar o "Pronto": a via de produção que esperava o KDS sai agora (ERR-2021).
    await this.viaQueEsperavaOKds(tenantId, row);
    // Totem em DINHEIRO cobrado aqui ("Cobrar e entregar"): a via do caixa sai agora, com "PAGO NO CAIXA" (pedido do dono,
    // 16/11/2026). O pago antes (no totem ou no "Receber pagamento") não imprime de novo.
    if (sessaoId && row.comandaId && ehServidorLocal() && DeliveryService.grupoCanal(row.canal ?? '') === 'totem')
      void this.imprimirViaPagaNoCaixa(tenantId, row, formaCobrada || 'dinheiro', terminalId);
    // Status-back de conclusão aos canais.
    void this.dispararWebhook(tenantId, row);
    // CW: retirada → finalize; entrega → delivered, com o dispatch antes se o pedido não tinha saído (INT-R1-13).
    void this.statusBackCwEmOrdem(tenantId, row, acoesDoCardapioWeb(row.tipo, ped.status, 'concluido', agendadoNoCardapioWeb(row)));
    void this.statusBackFood99(tenantId, row, 'delivered');
    void this.statusBackAnotaAi(tenantId, row, 'finalizar');
    // A via da RETIRADA na entrega (pedido do dono, 24/12/2026): sai agora, na impressora do PDV que entregou ou cobrou, com
    // "PAGO NO CAIXA" e a forma quando cobrou aqui. A resposta leva o resultado, para a tela avisar; a entrega já está feita.
    const via = await this.imprimirViaDaRetiradaNaEntrega(tenantId, row, terminalId, sessaoId ? formaCobrada || 'dinheiro' : null);
    return via ? { ...row, via } : row;
  }

  /** O "Avisar pronto" não repete o aviso que o cliente acabou de receber: outro lembrete, só depois deste tempo. */
  static readonly MINUTOS_ENTRE_AVISOS_DE_PRONTO = 2;

  // "Avisar pronto": marca o pedido como pronto (dispara os status-backs dos canais
  // integrados) e, no cardápio próprio, notifica o cliente pelo robô (n8n). mig 132.
  async avisarPronto(tenantId: string, id: string) {
    const ped = await this.carregar(tenantId, id);
    if (ped.status === 'cancelado' || ped.status === 'concluido')
      throw new BadRequestException('Pedido não está em preparo.');
    // Ainda em produção? avança para "pronto" (isso já dispara os canais).
    const avancou = ped.status === 'confirmado';
    if (avancou) await this.avancar(tenantId, id, { de: 'confirmado' });
    // Já estava pronto (a noite de 27/12/2026): o KDS deu o "Pronto", o cliente recebeu o "pode vir buscar" e, segundos depois, o
    // toque no botão mandava o mesmo aviso de novo. O lembrete de propósito continua saindo, passado o tempo; a condição vai na
    // gravação, então dois toques juntos mandam um só. Na entrega o "ficou pronto" não avisa o cliente: ali só conta o botão.
    const desde = new Date(Date.now() - DeliveryService.MINUTOS_ENTRE_AVISOS_DE_PRONTO * 60_000);
    const prontoJaAvisou = DeliveryService.acaoDoAviso(ped, 'status') === DeliveryService.acaoDoAviso(ped, 'pronto');
    const [row] = await this.db
      .update(pedidoExterno)
      .set({ avisadoProntoEm: new Date() })
      .where(
        and(
          eq(pedidoExterno.id, id),
          avancou ? undefined : or(isNull(pedidoExterno.avisadoProntoEm), lt(pedidoExterno.avisadoProntoEm, desde)),
          avancou || !prontoJaAvisou ? undefined : or(isNull(pedidoExterno.prontoEm), lt(pedidoExterno.prontoEm, desde)),
        ),
      )
      .returning();
    if (!row) return { ...ped, avisadoHaPouco: true };
    // Cardápio próprio (Regem): dispara a notificação ao cliente pelo robô. O avanço de agora já pediu o MESMO aviso (o "pronto
    // para retirar" da retirada): o botão não pede outro no mesmo segundo — o cliente recebia dois (noite de 22/12/2026,
    // ERR-1898). O "Avisar pronto" de um pedido que JÁ estava pronto é o lembrete de propósito: esse sai.
    const mesmoAvisoDoAvanco =
      avancou && DeliveryService.acaoDoAviso(row, 'status') === DeliveryService.acaoDoAviso(row, 'pronto');
    if (DeliveryService.grupoCanal(row.canal) === 'regem' && !mesmoAvisoDoAvanco)
      void this.dispararWebhook(tenantId, row, 'pronto');
    return row;
  }

  // Correção de avanço errado: volta de "em rota" para a produção.
  async retornarProducao(tenantId: string, id: string) {
    const ped = await this.carregar(tenantId, id);
    if (ped.status !== 'despachado')
      throw new BadRequestException('Só um pedido em rota pode retornar à produção.');
    const [row] = await this.db
      .update(pedidoExterno)
      .set({
        status: 'confirmado',
        despachadoEm: null,
        entregadorId: null,
        entregadorNome: null,
        entregadorTelefone: null,
      })
      .where(eq(pedidoExterno.id, id))
      .returning();
    void this.dispararWebhook(tenantId, row);
    return row;
  }

  // "Voltar pedido" na coluna Finalizado: reabre um pedido CONCLUÍDO, trazendo-o de volta
  // uma etapa. Exige senha de gestor (presidente/C&O). A baixa de estoque feita na conclusão
  // NÃO é estornada (o re-concluir é idempotente). Pedido cancelado não volta (ver abaixo).
  async voltarPedido(tenantId: string, atorId: string | null, id: string, senha?: string, atorPerfil: string | null = null) {
    const ped = await this.carregar(tenantId, id);
    if (ped.status !== 'concluido' && ped.status !== 'cancelado')
      throw new BadRequestException('Só um pedido finalizado pode voltar.');
    // Pedido CANCELADO não volta. O cancelamento estornou a venda, tirou o pedido da cozinha,
    // avisou o canal e devolveu cupom/cashback; "voltar" só mudava o status — o pedido reabria
    // sem card no KDS e sem receita, e a conclusão baixava o estoque de uma venda que não
    // existe mais (o nunca aceito ia a "confirmado" sem comanda nenhuma). Reabrir de verdade
    // seria refazer tudo isso: o caminho certo é um pedido novo.
    if (ped.status === 'cancelado')
      throw new BadRequestException(
        ped.comandaId
          ? 'Pedido cancelado não pode ser reaberto: a venda já foi estornada e a cozinha, avisada. Lance um pedido novo.'
          : 'Pedido cancelado não pode ser reaberto. Lance um pedido novo.',
      );
    // Autorização de gestor (mesmo portão do cancelamento).
    const autorizou = await this.autorizarPorSenha(tenantId, senha, atorId);
    // Destino: concluído → em rota (entrega) ou pronto (retirada).
    const destino = ped.tipo === 'retirada' ? 'pronto' : 'despachado';
    const patch: any = { status: destino, concluidoEm: null, canceladoEm: null, motivoCancelamento: null };
    if (destino !== 'despachado') {
      patch.despachadoEm = null;
      patch.entregadorId = null;
      patch.entregadorNome = null;
      patch.entregadorTelefone = null;
    }
    // O que saiu SEM CUSTO ficou quitado só porque foi concluído (`quitarSemReceber`): ninguém pagou nada. De volta, ele deixa de estar
    // pago — senão o item posto agora é recusado ("Pedido já pago fora da entrega") ou sai sem cobrança. O que o canal cobrou
    // (`pagoOnline`) segue pago.
    if (!ped.pagoOnline && pedidoSemCusto(ped)) Object.assign(patch, { pago: false, statusPagamento: 'na_entrega' });
    const [row] = await this.db
      .update(pedidoExterno)
      .set(patch)
      .where(eq(pedidoExterno.id, id))
      .returning();
    // Quem reabriu e quem liberou ficam na auditoria (antes, nada registrava o "reabrir").
    await this.auditoria?.registrar({
      tenantId,
      unidadeId: ped.unidadeId ?? null,
      atorId,
      atorPerfil,
      tipo: 'delivery',
      acao: 'reabriu_pedido',
      entidadeTipo: 'pedido_externo',
      entidadeId: id,
      detalhe: { de: ped.status, para: destino, autorizadoPor: autorizou.nome, autorizadoPorId: autorizou.id },
      origem: 'web',
    });
    void this.dispararWebhook(tenantId, row);
    return row;
  }

  // COMPROVANTE DO CANCELAMENTO (pedido do dono, 22/10/2026): pedido, horário, motivo, quem cancelou, quem liberou e o
  // destino dos insumos — perfil "Caixa — cancelamento". Sai nas impressoras do perfil; sem elas, na do PC que
  // cancelou; sem ele, nas de cupom. Nunca desfaz o cancelamento: o resultado volta na resposta, para a tela avisar.
  private async imprimirComprovanteCancelamento(
    tenantId: string,
    ped: any,
    d: {
      motivo?: string;
      atorId: string | null;
      autorizadoPor?: string;
      reaproveitado: boolean | null;
      terminalId: string | null;
      documento?: DocumentoImpressao;
    },
  ): Promise<{ enfileirados: number; aviso: string | null }> {
    try {
      const [venda] = ped.comandaId
        ? await this.db
            .select({ senha: comanda.senha, senhaPrefixo: comanda.senhaPrefixo })
            .from(comanda)
            .where(and(eq(comanda.tenantId, tenantId), eq(comanda.id, ped.comandaId)))
        : [];
      const [ator] = d.atorId
        ? await this.db
            .select({ nome: colaborador.nome })
            .from(colaborador)
            .where(and(eq(colaborador.tenantId, tenantId), eq(colaborador.id, d.atorId)))
        : [];
      return await this.producao.imprimirCupomCaixa(
        tenantId,
        ped.unidadeId ?? null,
        d.terminalId,
        'cancelamento',
        {
          tipoMovimento: 'CANCELAMENTO',
          senha: venda?.senha ?? null,
          senhaPrefixo: venda?.senhaPrefixo ?? null,
          ...canalNaVia(ped.canal, ped.displayId, ped.numero),
          pedidoRegem: ped.numero != null ? `#${ped.numero}` : undefined,
          motivo: d.motivo || undefined,
          atendente: ator?.nome,
          autorizadoPor: d.autorizadoPor,
          reaproveitado: d.reaproveitado,
          // O zero do pedido (desconto integral do canal) sai como zero — antes sumia (IMP-R1-01).
          totalGeral: valorInformado(ped.valorPagoCliente ?? ped.total) ?? undefined,
        },
        ped.comandaId ?? null,
        // "Cancelamento do delivery" em "Onde cada documento sai" (pedido do dono, 02/01/2027): onde sai a via do delivery, ou a lista
        // dele, antes do perfil e do PC. Só o pedido de ENTREGA (`documentoDoCancelamento`, achado 2 da revisão de 22/12/2026): a
        // retirada, o consumo no local e o totem são do caixa do balcão (PDV · Balcão › Retirada cancela por aqui) — como antes.
        { documento: d.documento ?? documentoDoCancelamento(ped) },
      );
    } catch (e: any) {
      this.logger.warn(`pedido ${ped.id}: o comprovante do cancelamento não saiu (${e?.message ?? e})`);
      return { enfileirados: 0, aviso: 'O comprovante do cancelamento não foi impresso.' };
    }
  }

  /**
   * O COMPROVANTE DO CANCELAMENTO FEITO SEM O PAINEL (pedido do dono, 02/01/2027: "muitos cancelamentos no delivery nao saiu
   * comprovante na impressora"): o canal cancelou, o cliente cancelou pelo WhatsApp ou o sistema. Até então só o cancelamento do
   * painel imprimia. Quem chama é o lado (nuvem ou servidor da loja) que DESFEZ a venda — um só, pela trava da comanda —, e por isso
   * o papel sai uma vez. O pedido que nunca virou venda (o Pix que venceu) não tem o que avisar: nada tinha saído dele. Não há PC
   * que pediu: na retirada também vale a lista do "Cancelamento do delivery". O totem tem o caminho dele. Nunca lança.
   */
  private async comprovanteSemPainel(tenantId: string, pedidoId: string): Promise<void> {
    try {
      const [ped] = await this.db.select().from(pedidoExterno).where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped || grupoDoCanal(String(ped.canal ?? '').trim()) === 'totem') return;
      const gravado = ped.motivoCancelamento ?? '';
      const r = await this.imprimirComprovanteCancelamento(tenantId, ped, {
        // O motivo que o próprio Regem gravou com o nome interno do canal sai com o nome que a loja conhece.
        motivo: !gravado || gravado === `Cancelado pelo ${ped.canal}` ? `Cancelado pelo ${rotuloDoCanal(ped.canal)}` : gravado,
        atorId: null,
        reaproveitado: null,
        terminalId: null,
        documento: 'cancelamento_delivery',
      });
      if (r?.aviso) this.logger.warn(`pedido ${pedidoId} cancelado sem o painel: ${r.aviso}`);
    } catch (e: any) {
      this.logger.warn(`pedido ${pedidoId}: o comprovante do cancelamento sem o painel não saiu (${e?.message ?? e})`);
    }
  }

  // Se o pedido foi pago em dinheiro na entrega, amarra o lançamento da venda à
  // sessão de caixa do delivery aberta — assim o fechamento confere a gaveta.
  private async reconciliarDinheiro(tenantId: string, ped: any) {
    if (!ped?.comandaId || ped.pago) return;
    const forma = String(ped.formaPagamento ?? '');
    const ehDinheiro = /dinheiro|cash|money/i.test(forma) || ped.trocoPara != null;
    if (!ehDinheiro) return;
    // Com o caixa do delivery TRAVADO e ainda aberto (PDV-C-02 da revisão de 25/11/2026, a mesma regra do ERR-595): antes a
    // leitura era solta e o lançamento podia ser amarrado a um caixa que fechou no meio — fora do esperado do fechamento.
    // Agora o fechamento espera esta gravação, ou ela relê o caixa fechado e o dinheiro fica só como receita.
    await this.db.transaction(async (tx: any) => {
      const [sessao] = await tx
        .select({ id: caixaSessao.id })
        .from(caixaSessao)
        .where(
          and(
            eq(caixaSessao.tenantId, tenantId),
            eq(caixaSessao.status, 'aberta'),
            eq(caixaSessao.origem, 'delivery'),
          ),
        )
        .for('share');
      if (!sessao) return; // sem caixa do delivery aberto: fica só como receita
      // Com o valor que o cliente paga na porta (CAR-C-03): o total com o frete, menos o já pago no canal — o mesmo do recebimento.
      await this.lancarRecebimentoNoCaixa(
        tx,
        tenantId,
        ped.comandaId,
        sessao.id,
        'dinheiro',
        // O formato antigo do checkout com sinal conta pelo sinal pago (FIN-R1-01), como no recebimento.
        centavosDevidosNaPorta(ped.total, ped.pagamentos, ped),
        [],
        centavosPrePagos(ped.pagamentos, ped.total, ped),
      );
    });
  }

  // Valida a senha de login de um gestor (presidente/gerente) do tenant — a regra única de `common/autorizacao-gestor`
  // (nível de acesso como no login; excluído, bloqueado ou desligado não libera). Retorna quem autorizou (auditoria).
  // As senhas erradas contam em quem pede (AG0, A21): 5 em 15 minutos travam a liberação por senha dele por 15 minutos.
  private autorizarPorSenha(tenantId: string, senha: string | undefined, quemPede: string | null | undefined) {
    return autorizarPorSenhaDeGestor(this.db, tenantId, senha, quemPede);
  }

  // `reaproveitado` (mig 128): quando o pedido JÁ produziu (baixou insumo), diz se o
  // insumo foi REUTILIZADO (volta ao estoque) ou virou PERDA (fica baixado). Default
  // true = reaproveitado (comportamento anterior).
  async cancelar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    id: string,
    motivo?: string,
    senha?: string,
    reaproveitado = true,
    terminalId: string | null = null, // o PC que cancelou: o comprovante sai na impressora dele
    perdaItens: ItemDaPerda[] | null = null, // na perda: os itens marcados (sem a lista, vale o pedido inteiro)
    // Gerente no WhatsApp (parte 5b): o gestor já conferido pela rotina do WhatsApp (número ligado, nível e acesso na
    // hora) vai no lugar da senha. Só o caminho do WhatsApp passa isto; a tela e as rotas, nunca.
    autorizadoPor: { id: string; nome: string } | null = null,
    // "O cliente não veio buscar" (mig 629, RS-7): conta na ficha deste telefone. Só a retirada que ficou pronta, fora do totem.
    naoRetirou = false,
  ) {
    const ped = await this.carregar(tenantId, id);
    if (ped.status === 'cancelado')
      throw new BadRequestException('Pedido já cancelado.');
    if (ped.status === 'concluido')
      throw new BadRequestException('Pedido concluído não pode ser cancelado.');
    if (naoRetirou && !(ped.tipo === 'retirada' && ped.status === 'pronto' && !['totem', 'gogem'].includes(String(ped.canal).toLowerCase())))
      throw new BadRequestException('"O cliente não veio buscar" vale só para o pedido de retirada que já está pronto.');
    // Pago no Pix: o cancelamento estorna o valor (a rotina da nuvem, mig 372) — e o Pix só devolve até 90 dias depois do
    // pagamento. Passou do prazo (89 dias, 1 de folga): a loja é avisada e o pedido não é cancelado (o dinheiro não voltaria).
    if (pagoNoPixOnline(ped) && !podeCancelarPagoNoPix(ped.criadoEm)) throw new BadRequestException(MENSAGEM_PRAZO_DO_PIX);
    // Trava: exige senha de um gestor com autoridade para cancelar (ou o gestor conferido pelo WhatsApp).
    const autorizou = autorizadoPor ?? (await this.autorizarPorSenha(tenantId, senha, atorId));
    // O que aconteceu com o estoque — dito ao operador pelo que foi FEITO, não pelo que se supõe.
    let estoque: 'devolvido' | 'perda' | 'perda_nenhum' | 'nada' | 'nao_iniciado' | 'perda_falhou' = 'nada';
    let perda: { itens: number; custo: number } | null = null;
    if (ped.comandaId) {
      // PERDA PARCIAL (pedido do dono, 28/10/2026): a tela manda os itens que se perderam; só eles saem do estoque,
      // pela ficha técnica, como DESPERDÍCIO (aparecem em Estoque › Desperdício; o CMV conta como perda, não venda).
      // Sem a lista (tela antiga), vale o de antes: o pedido inteiro, se a cozinha já tinha começado. A embalagem
      // (custo só de delivery) entra quando o pedido já saiu da cozinha — pronto ou em rota.
      const saiuDaCozinha = ['pronto', 'despachado', 'entregue'].includes(ped.status);
      const marcados = reaproveitado ? null : perdaItens;
      const iniciada =
        !reaproveitado &&
        (marcados != null || saiuDaCozinha || (await this.producao.producaoIniciada(tenantId, ped.comandaId)));
      // A lista é conferida ANTES de desfazer a venda: item que não é do pedido = 400, e nada muda.
      if (marcados)
        await this.vendas.conferirItensDaPerda(tenantId, ped.comandaId, marcados, saiuDaCozinha ? PEDIDO_EXTERNO : SO_INGREDIENTES);
      // A venda é desfeita por inteiro (o que tinha saído como venda volta — o pedido concluído que voltou); a perda
      // entra à parte, abaixo. Antes a perda ficava como saída de VENDA e nunca aparecia em Desperdício.
      const r = await this.vendas.estornarVendaExterna(tenantId, atorId, atorPerfil, ped.comandaId, motivo, true);
      if (reaproveitado) {
        estoque = r.saidasDaVenda > 0 ? 'devolvido' : 'nada';
      } else if (!iniciada) {
        estoque = 'nao_iniciado';
      } else {
        try {
          perda = await this.vendas.registrarPerda(tenantId, ped.comandaId, marcados ?? 'todos', {
            venda: saiuDaCozinha ? PEDIDO_EXTERNO : SO_INGREDIENTES,
            atorId,
            rotulo: `Pedido #${ped.numero ?? ped.displayId ?? ''}`,
          });
          estoque = perda.itens > 0 ? 'perda' : 'perda_nenhum';
        } catch (e: any) {
          // O estoque não segura o cancelamento — mas o motivo fica no log e o operador é avisado.
          this.logger.error(`PERDA não lançada no cancelamento do pedido ${ped.id} (comanda ${ped.comandaId}): ${e?.message ?? e}`);
          estoque = 'perda_falhou';
        }
      }
    }
    // Pedido do TOTEM: o dinheiro do cartão/PIX quem devolve é o GoGeM — o aviso nasce na MESMA
    // transação do cancelamento do pedido. No dinheiro também vai: o GoGeM mantém o relatório
    // coerente e responde que não há estorno eletrônico.
    let aviso = null as { id: string | null; erro?: string } | null;
    const [row] = await this.db.transaction(async (tx) => {
      const linhas = await tx
        .update(pedidoExterno)
        .set({
          status: 'cancelado',
          canceladoEm: new Date(),
          // Só faz sentido registrar quando houve produção (comanda) — senão nada baixou.
          estoqueReaproveitado: ped.comandaId ? reaproveitado : null,
          motivoCancelamento: motivo
            ? `${motivo} (autorizado por ${autorizou.nome})`
            : `autorizado por ${autorizou.nome}`,
          updatedAt: new Date(), // bump explícito → cancelamento no edge sobe p/ a nuvem (LWW/cursor)
        })
        .where(eq(pedidoExterno.id, id))
        .returning();
      // Encomenda com o sinal pago: a devolução entra na fila do estorno NESTA transação (só nuvem; família do FIN-R3-03).
      if (temSinalNaFila(linhas[0])) await sinalParaAFilaDoEstorno(tx, id);
      if (naoRetirou) await this.retiradaNaoBuscada.marcar(tx, { tenantId, pedido: ped as any, por: { id: autorizou.id ?? null, nome: autorizou.nome } });
      if (ped.canal === 'totem' && ped.externalId)
        aviso = await gravarAvisoCancelamentoTotem(tx, {
          tenantId,
          unidadeId: ped.unidadeId ?? null,
          idempotencyKey: String(ped.externalId),
          regemComandaId: ped.comandaId ?? null,
          motivo: motivo ?? null,
          canceladoPor: 'pessoa', // o gestor, pela senha ou pelo WhatsApp dele (`autorizou`) — F5-10
          referenciaTipo: 'pedido_externo',
          referenciaId: ped.id,
        });
      return linhas;
    });
    void this.flash.flashPedidos([row.id]); // push IMEDIATO → a nuvem reflete o cancelamento em segundos
    void this.dispararWebhook(tenantId, row);
    void this.statusBackCw(tenantId, row, 'cancel');
    void this.statusBackIfood(tenantId, row, 'cancel');
    void this.statusBackFood99(tenantId, row, 'cancel');
    void this.statusBackAnotaAi(tenantId, row, 'cancel');
    // Encomenda com sinal pago: estorna o sinal (S3). O handler no cardápio checa
    // o status — no-op se não houver sinal pago. Idempotente.
    this.events.emit('encomenda.sinal.reembolsar', { tenantId, pedidoId: id });
    // Integridade: o cashback e os pontos do pedido voltam (o mesmo estorno dos outros caminhos); o cupom se perde.
    await this.estornarBeneficiosDoCancelado(tenantId, row);
    this.events?.emit?.('pedido.cancelado', { tenantId, pedidoId: row.id }); // sai do roteiro do entregador (ERR-338)
    // O operador vê o resultado do estorno se o GoGeM responder a tempo; senão, que ele sai sozinho.
    const estornoGogem = await resultadoDoAviso(
      aviso,
      this.gogemAviso ? (avisoId) => this.gogemAviso!.enviarAgora(avisoId) : undefined,
    );
    const comprovante = await this.imprimirComprovanteCancelamento(tenantId, ped, {
      motivo,
      atorId,
      autorizadoPor: autorizou.nome,
      // Só faz sentido com produção (comanda): sem ela, nenhum insumo saiu.
      reaproveitado: ped.comandaId ? reaproveitado : null,
      terminalId,
    });
    return {
      ...row,
      comprovante,
      // Informa o destino do insumo já baixado (perda × reutilizado) — mig 128.
      estoqueAviso: !ped.comandaId
        ? null
        : estoque === 'devolvido'
          ? 'Os insumos deste pedido foram devolvidos ao estoque (reutilizados).'
          : estoque === 'perda'
            ? `${perda!.itens === 1 ? '1 item lançado' : `${perda!.itens} itens lançados`} como PERDA em Estoque › Desperdício: os insumos saíram do estoque.`
            : estoque === 'perda_nenhum'
              ? 'Nenhum item marcado como perdido: o estoque não mudou.'
              : estoque === 'nao_iniciado'
                ? 'A cozinha ainda não tinha começado este pedido: nada foi baixado do estoque.'
                : estoque === 'perda_falhou'
                  ? 'Não foi possível lançar a perda: o estoque não mudou. Lance a perda em Estoque › Desperdício.'
                  : 'Nenhum insumo tinha saído do estoque por este pedido: o estoque não mudou.',
      ...(perda ? { perda } : {}),
      ...(estornoGogem ? { estornoGogem } : {}),
    };
  }

  /**
   * "REGISTRAR PERDA" DEPOIS (pedido do dono, 28/10/2026): o pedido que o canal, o cliente ou o sistema cancelou não teve
   * quem dissesse, na hora, o que se perdeu. A loja marca agora os itens perdidos (a mesma lista do cancelamento) e eles
   * saem do estoque como desperdício, pela ficha técnica. Só pedido CANCELADO, com venda, e cuja perda ainda não foi
   * decidida (`estoque_reaproveitado` nulo — o cancelamento do painel e da Retirada sempre decide). A gravação é
   * condicional (V43): duas telas juntas registram uma vez só; a segunda ouve 409. Senha de gestor, como o cancelamento.
   */
  async registrarPerdaDepois(tenantId: string, atorId: string, atorPerfil: string, id: string, itens: unknown, senha?: string) {
    const ped = await this.carregar(tenantId, id);
    if (ped.status !== 'cancelado') throw new BadRequestException('Só pedido cancelado tem perda a registrar.');
    if (!ped.comandaId) throw new BadRequestException('Este pedido não chegou a virar venda: não há o que baixar do estoque.');
    if (ped.estoqueReaproveitado != null)
      throw new ConflictException('O destino do estoque deste pedido já foi decidido no cancelamento.');
    const selecao = lerItensDaPerda(itens);
    if (!selecao) throw new BadRequestException('Mande a lista dos itens que se perderam.');
    const autorizou = await this.autorizarPorSenha(tenantId, senha, atorId);
    const comandaId = ped.comandaId;
    const usouEmbalagem = !!(ped.prontoEm || ped.despachadoEm);
    await this.vendas.conferirItensDaPerda(tenantId, comandaId, selecao, usouEmbalagem ? PEDIDO_EXTERNO : SO_INGREDIENTES);
    const r = await this.db.transaction(async (tx) => {
      const [trava] = await tx
        .update(pedidoExterno)
        .set({ estoqueReaproveitado: false, updatedAt: new Date() })
        .where(
          and(
            eq(pedidoExterno.id, id),
            eq(pedidoExterno.tenantId, tenantId),
            eq(pedidoExterno.status, 'cancelado'),
            isNull(pedidoExterno.estoqueReaproveitado),
          ),
        )
        .returning({ id: pedidoExterno.id });
      if (!trava) throw new ConflictException('A perda deste pedido acabou de ser registrada por outra tela.');
      return this.vendas.registrarPerdaDosItens(tx, tenantId, comandaId, selecao, {
        venda: usouEmbalagem ? PEDIDO_EXTERNO : SO_INGREDIENTES,
        atorId,
        rotulo: `Pedido #${ped.numero ?? ped.displayId ?? ''}`,
      });
    });
    void this.flash.flashPedidos([id]); // a decisão sobe já: a nuvem não oferece o botão de novo
    await this.auditoria?.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'delivery',
      acao: 'registrou_perda_do_cancelado',
      origem: 'delivery',
      unidadeId: ped.unidadeId ?? null,
      entidadeTipo: 'pedido_externo',
      entidadeId: id,
      detalhe: { itens: r.itens, custo: r.custo, autorizadoPor: autorizou.nome },
    });
    return {
      ok: true,
      ...r,
      aviso:
        r.itens > 0
          ? `${r.itens === 1 ? '1 item lançado' : `${r.itens} itens lançados`} como PERDA em Estoque › Desperdício.`
          : 'Nenhum item marcado como perdido: o estoque não mudou.',
    };
  }

  // Cancelamento automático pelo SISTEMA — sem senha de gestor: PIX que não chegou no prazo,
  // pedido retido do totem que expirou (ambos em 'novo', sem venda) e a ENCOMENDA que o cliente
  // cancela depois de aceita — essa já tem venda e card na cozinha, que são desfeitos aqui.
  // Estorna o cashback e os pontos (o cupom se perde). Idempotente.
  async cancelarSistema(
    tenantId: string,
    id: string,
    motivo: string,
    /**
     * `soComPagamentoAguardando`: o cancelamento do PRAZO do Pix (FIN-R1-12 da auditoria de 28/11/2026). Só cancela se o
     * pagamento AINDA espera, conferido na própria gravação: o aviso do provedor que aprova entre a consulta do prazo e o
     * cancelamento vence — antes, o pedido pago no prazo era cancelado e o dinheiro ia para a fila de estorno.
     */
    /**
     * `soNasSituacoes`: o cancelamento PELO CLIENTE no atendente (C12, `common/cancelamento-pelo-cliente.ts`) só vale em
     * análise ou em produção — conferido na própria gravação: o "Pronto" que chega entre a leitura do atendente e o
     * cancelamento vence (o pedido segue para a pausa e a equipe).
     */
    opcoes: { soComPagamentoAguardando?: boolean; soNasSituacoes?: readonly string[] } = {},
  ) {
    const [ped] = await this.db
      .select({ status: pedidoExterno.status })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, id)));
    // Já cancelado: a repetição não cancela de novo, mas RETOMA o estorno dos benefícios (PROMO-R1-02) — guarda a pendência se
    // faltar e tenta; o estorno é idempotente (o que já voltou não volta duas vezes).
    if (ped?.status === 'cancelado') await this.estornarBeneficiosDoCancelado(tenantId, { id }, true);
    if (!ped || ped.status === 'cancelado' || ped.status === 'concluido') return { ok: false };
    const [row] = await this.db.transaction(async (tx: any) => {
      const linhas = await tx
        .update(pedidoExterno)
        .set({ status: 'cancelado', canceladoEm: new Date(), motivoCancelamento: motivo, updatedAt: new Date() })
        // um só cancela: concluído ou cancelado por outro caminho no meio do caminho não é desfeito
        .where(
          and(
            eq(pedidoExterno.id, id),
            notInArray(pedidoExterno.status, ['cancelado', 'concluido']),
            ...(opcoes.soComPagamentoAguardando
              ? [eq(pedidoExterno.statusPagamento, 'aguardando'), eq(pedidoExterno.pago, false)]
              : []),
            ...(opcoes.soNasSituacoes?.length ? [inArray(pedidoExterno.status, [...opcoes.soNasSituacoes])] : []),
          ),
        )
        .returning();
      // A encomenda que o CLIENTE cancela com o sinal pago: a devolução entra na fila do estorno NESTA transação (só nuvem;
      // família do FIN-R3-03 — antes o cardápio pedia ao provedor antes de cancelar, sem nada durável).
      if (temSinalNaFila(linhas[0])) await sinalParaAFilaDoEstorno(tx, id);
      return linhas;
    });
    if (!row) return { ok: false };
    if ((await this.desfazerVendaDoCancelado(tenantId, row, motivo)) === 'desfeita') await this.comprovanteSemPainel(tenantId, row.id);
    void this.flash.flashPedidos([row.id]); // push imediato → a nuvem reflete o cancelamento
    void this.dispararWebhook(tenantId, row);
    await this.estornarBeneficiosDoCancelado(tenantId, row);
    this.events?.emit?.('pedido.cancelado', { tenantId, pedidoId: row.id }); // sai do roteiro do entregador (ERR-338)
    return { ok: true, id: row.id };
  }

  // Split de pagamento (mig 230): grava N formas em pedido_externo_pagamento (substitui
  // qualquer split anterior do pedido) e devolve o rótulo combinado ("dinheiro + pix").
  // O caixa continua com 1 lançamento no TOTAL (rótulo combinado) — a repartição real
  // fica registrada aqui, fonte de verdade para "como o pedido foi pago".
  private async registrarSplit(tenantId: string, pedidoId: string, pagamentos: any[], db: any = this.db) {
    const lido = this.linhasDoSplit(pagamentos);
    await db
      .delete(pedidoExternoPagamento)
      .where(and(eq(pedidoExternoPagamento.tenantId, tenantId), eq(pedidoExternoPagamento.pedidoExternoId, pedidoId)));
    if (lido.linhas.length) {
      await db.insert(pedidoExternoPagamento).values(
        lido.linhas.map((l) => ({
          tenantId,
          pedidoExternoId: pedidoId,
          forma: l.forma,
          formaPagamentoId: l.formaPagamentoId,
          valor: String(l.valor),
        })),
      );
    }
    return lido;
  }

  /**
   * O Pix transferido no recebimento de um pedido (27/12/2026), conferido antes de qualquer gravação: na forma única, a conferência vem
   * ao lado dela; na divisão, em cada parte. O nome de quem pagou não se pede aqui: o pedido já tem o do cliente.
   */
  private async conferirPixDoPedido(tenantId: string, forma: unknown, conferencia: unknown, pagamentos?: any[] | null): Promise<PixDoPedido> {
    const linhas = this.linhasDoSplit(pagamentos).linhas;
    const conferidas = await conferirPixTransferido(this.db, tenantId, linhas.length ? linhas : [{ forma, conferencia }]);
    if (conferidas.some((c) => c?.pagador))
      throw new BadRequestException('O nome de quem pagou não entra no pedido, que já tem o do cliente. Atualize a página e receba de novo.');
    const gravar = conferidas.map((c) => c?.conferencia ?? null);
    return linhas.length ? { unica: null, partes: gravar } : { unica: gravar[0], partes: [] };
  }

  /** As formas do pagamento dividido e o rótulo combinado, sem gravar nada. */
  private linhasDoSplit(pagamentos: any[] | null | undefined) {
    const linhas = (pagamentos ?? [])
      .map((p) => ({
        forma: String(p?.forma ?? '').trim(),
        conferencia: p?.conferencia as unknown,
        formaPagamentoId: p?.formaPagamentoId ?? null,
        valor: Number(String(p?.valor ?? '').replace(',', '.')) || 0,
      }))
      .filter((p) => p.forma && p.valor > 0);
    const formaLabel = linhas.length ? Array.from(new Set(linhas.map((l) => l.forma))).join(' + ') : '';
    return { formaLabel, total: linhas.reduce((s, l) => s + l.valor, 0), linhas };
  }

  /**
   * Recebe um pedido a pagar numa transação só: a divisão, o pedido pago e o lançamento da venda no caixa entram juntos, ou nenhum
   * (ERR-579). Antes eram gravações soltas: uma falha no meio deixava o pedido pago com o dinheiro fora da gaveta, e a nova tentativa,
   * vendo `pago`, não refazia o resto. Trava o caixa (ele não fecha no meio) e depois o pedido (dois toques não recebem duas vezes).
   * `null` = o pedido não está mais a pagar: outro toque recebeu, ou ele foi concluído ou cancelado.
   */
  private gravarRecebimento(
    tenantId: string,
    id: string,
    o: {
      sessaoId: string;
      forma: string;
      pagamentos?: any[] | null;
      /** A conferência do Pix transferido, já feita por `conferirPixDoPedido`. */
      pix?: PixDoPedido | null;
      patch?: Record<string, unknown>;
      valorRecebido?: number | null;
      /** Preenchido com o que entrou no turno (centavos), para a auditoria do recebimento — da tentativa que gravou. */
      lancado?: { centavosNoTurno: number };
    },
  ): Promise<any | null> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const caixa: any = await tx.execute(sql`
          select 1 from caixa_sessao where id = ${o.sessaoId}::uuid and tenant_id = ${tenantId}::uuid and status = 'aberta' for share`);
        if (!(caixa.rows ?? caixa).length) throw new ConflictException('O caixa fechou enquanto o pagamento era registrado. Abra o caixa e tente de novo.');
        const lido: any = await tx.execute(sql`
          select pago, status, total, pagamentos, sinal_valor, sinal_status
            from pedido_externo where id = ${id}::uuid and tenant_id = ${tenantId}::uuid for update`);
        const atual = (lido.rows ?? lido)[0];
        if (!atual || atual.pago || atual.status === 'cancelado' || atual.status === 'concluido') return null;
        // O formato ANTIGO do checkout (uma parcela pré-paga do total, com sinal no pedido — FIN-R1-01, rodada 4) vira as duas
        // parcelas certas (o sinal pago e o resto na porta) AQUI, com o pedido travado: elas se gravam na MESMA transação do
        // recebimento, e a conta da porta já sai delas.
        const reconciliadas = parcelasReconciliadas(atual.total, atual.pagamentos, atual);
        if (reconciliadas) atual.pagamentos = reconciliadas;
        // O que o cliente deve NA PORTA (CAR-C-03 e CAR-C-04 da revisão de 25/11/2026): o total do pedido — com o frete e já sem
        // o desconto — menos o que ele já pagou antes (a parcela pré-paga do canal). Conferido aqui, com o pedido travado.
        const devidoCent = centavosDevidosNaPorta(atual.total, atual.pagamentos);
        const linhas = o.pagamentos?.length ? this.linhasDoSplit(o.pagamentos).linhas : [];
        if (devidoCent > 0) {
          if (linhas.length) {
            const somaCent = linhas.reduce((s, l) => s + Math.round(l.valor * 100), 0);
            if (somaCent !== devidoCent)
              throw new BadRequestException(
                `A soma das formas (${reaisDeCentavos(somaCent)}) não fecha com o valor a receber (${reaisDeCentavos(devidoCent)}). Confira com o entregador.`,
              );
          } else if (o.valorRecebido != null && Number.isFinite(Number(o.valorRecebido)) && Math.round(Number(o.valorRecebido) * 100) < devidoCent) {
            throw new BadRequestException(
              `O valor recebido (${reaisDeCentavos(Math.round(Number(o.valorRecebido) * 100))}) é menor que o valor a receber (${reaisDeCentavos(devidoCent)}). Confira com o entregador antes de confirmar.`,
            );
          }
        }
        if (o.pagamentos?.length) await this.registrarSplit(tenantId, id, o.pagamentos, tx);
        const [row] = await tx
          .update(pedidoExterno)
          .set({
            ...(o.patch ?? {}),
            ...(reconciliadas ? { pagamentos: reconciliadas } : {}),
            pago: true,
            statusPagamento: 'aprovado',
            caixaSessaoId: o.sessaoId,
            ...(o.forma ? { formaPagamento: o.forma } : {}),
          })
          .where(and(eq(pedidoExterno.id, id), eq(pedidoExterno.tenantId, tenantId)))
          .returning();
        if (row.comandaId) {
          const lancado = await this.lancarRecebimentoNoCaixa(tx, tenantId, row.comandaId, o.sessaoId, o.forma, devidoCent, linhas, centavosPrePagos(atual.pagamentos), o.pix);
          if (o.lancado) o.lancado.centavosNoTurno = lancado.centavosNoTurno;
        }
        return row;
      }),
    );
  }

  /**
   * Conclui o pedido que NÃO tem nada a receber (`nadaAReceberNaPorta`): o prêmio, o cupom ou o cashback cobriu tudo, ou o sinal de
   * 100% já foi pago. Não pede forma nem caixa. O pedido é relido TRAVADO: `null` = ele mudou de etapa ou ganhou algo a cobrar (o
   * cliente acrescentou um item) entre a leitura e a gravação — quem chama avisa que mudou, e a tela relê com o valor novo.
   * A trava segue a ordem do recebimento (o pedido e depois o lançamento da venda), sem caixa nenhum no meio.
   */
  private concluirSemReceber(tenantId: string, id: string, de: string, patch: Record<string, unknown>): Promise<any | null> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const esteAqui = and(eq(pedidoExterno.id, id), eq(pedidoExterno.tenantId, tenantId));
        const [atual] = await tx.select().from(pedidoExterno).where(esteAqui).for('update');
        if (!atual || atual.status !== de || !nadaAReceberNaPorta(atual)) return null;
        const [row] = await tx.update(pedidoExterno).set({ ...patch, updatedAt: new Date() }).where(esteAqui).returning();
        return this.quitarSemReceber(tx, tenantId, row);
      }),
    );
  }

  /**
   * O pedido concluído sem nada a receber fica QUITADO, na transação de quem o concluiu: não vira "a receber" de ninguém, e a venda
   * passa a valer o que o cliente pagou — R$ 0,00, ou "online" no sinal de 100% — fora de qualquer turno. Sem isto, a soma dos itens
   * (o valor de quando a venda nasceu) seguia no saldo do Financeiro como se o cliente tivesse pago. A forma do pedido não muda:
   * ninguém escolheu uma. Com algo a receber, ou já pago, devolve a linha como está.
   */
  private async quitarSemReceber(tx: any, tenantId: string, row: any): Promise<any> {
    if (!row || row.pago || !nadaAReceberNaPorta(row)) return row;
    const [quitado] = await tx
      .update(pedidoExterno)
      .set({ pago: true, statusPagamento: 'aprovado' })
      .where(and(eq(pedidoExterno.id, row.id), eq(pedidoExterno.tenantId, tenantId)))
      .returning();
    if (row.comandaId)
      await this.lancarRecebimentoNoCaixa(tx, tenantId, row.comandaId, null, '', 0, [], centavosPrePagos(row.pagamentos, row.total, row));
    return quitado;
  }

  /**
   * A cobrança no balcão na trilha (frente do caixa, 22/12/2026): `recebeu_pedido_no_caixa` com o turno, a forma, o valor que
   * entrou nele, o pedido (número e canal) e o dia do pedido — `deOutroDia` quando ele é de antes do dia em que o turno abriu,
   * no fuso da loja (a régua de `lerRecebimentosDeOutroDia`, a do fechamento). A leitura do dia que falha não impede o registro.
   */
  private async auditarRecebimentoNoCaixa(
    tenantId: string,
    atorId: string | null,
    atorPerfil: string | null,
    row: any,
    sessaoId: string,
    forma: string,
    centavosNoTurno: number,
  ) {
    if (!this.auditoria) return;
    let dia: string | null = null;
    let diaDoTurno: string | null = null;
    try {
      const r: any = await this.db.execute(sql`
        select to_char((coalesce(p.agendamento, p.criado_em) at time zone coalesce(u.timezone, 'America/Sao_Paulo'))::date, 'YYYY-MM-DD') as dia,
               to_char((s.aberta_em at time zone coalesce(u.timezone, 'America/Sao_Paulo'))::date, 'YYYY-MM-DD') as "diaDoTurno"
          from pedido_externo p
          join caixa_sessao s on s.id = ${sessaoId}::uuid and s.tenant_id = p.tenant_id
          left join unidade u on u.id = coalesce(p.unidade_id, s.unidade_id) and u.tenant_id = p.tenant_id
         where p.id = ${row.id}::uuid and p.tenant_id = ${tenantId}::uuid`);
      const x = (r.rows ?? r)[0];
      dia = x?.dia ?? null;
      diaDoTurno = x?.diaDoTurno ?? null;
    } catch (e: any) {
      this.logger.warn(`recebimento no caixa ${sessaoId}: o dia do pedido ${row.id} não foi lido para a auditoria (${e?.code ?? ''} ${e?.message ?? e})`);
    }
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil: atorPerfil ?? '',
      tipo: 'financeiro',
      acao: 'recebeu_pedido_no_caixa',
      unidadeId: row.unidadeId ?? null,
      entidadeTipo: 'pedido_externo',
      entidadeId: row.id,
      detalhe: {
        sessaoId,
        forma: forma || 'dinheiro',
        valorNoTurno: centavosNoTurno / 100,
        pedido: row.numero ?? null,
        canal: row.canal ?? null,
        diaDoPedido: dia,
        diaDoTurno,
        deOutroDia: !!(dia && diaDoTurno && dia < diaDoTurno),
      },
    });
  }

  /**
   * A venda do pedido entra no turno com o valor que o cliente pagou NA PORTA e com a forma de cada parte (CAR-C-03 da revisão de
   * 25/11/2026). Antes o lançamento ia para o turno com o valor de quando foi criado — a soma dos itens, sem o frete e sem o desconto:
   * o pedido de R$ 40 + R$ 5 de entrega entrava como R$ 40, e a gaveta (que paga o entregador por sangria, pela taxa real) fechava com
   * sobra; e o pagamento dividido ia como uma linha só, "dinheiro + pix", que não casava com o contado por forma.
   * A parte que o cliente já pagou no canal (CAR-D-04) vira uma entrada "online" SEM turno: é receita, mas não passa pela gaveta.
   * A venda com mais de um lançamento (caso antigo) segue como era: só ganha o turno e a forma.
   * `sessaoId` nulo = o pedido sem nada a receber (`quitarSemReceber`): nenhum caixa recebeu nada, então não há turno nem forma.
   */
  private async lancarRecebimentoNoCaixa(
    tx: any,
    tenantId: string,
    comandaId: string,
    sessaoId: string | null,
    forma: string,
    devidoCent: number,
    linhas: { forma: string; valor: number }[],
    prePagoCent = 0,
    pix: PixDoPedido | null = null,
  ): Promise<{ centavosNoTurno: number }> {
    const daVenda = and(
      eq(lancamentoCaixa.tenantId, tenantId),
      eq(lancamentoCaixa.comandaId, comandaId),
      eq(lancamentoCaixa.tipo, 'entrada'),
      eq(lancamentoCaixa.categoria, 'venda'),
    );
    const vendas = await tx.select().from(lancamentoCaixa).where(and(daVenda, isNull(lancamentoCaixa.estornoDe)));
    // TUDO JÁ PAGO ANTES (FIN-R2-03, auditoria do Financeiro, 29/11/2026): nada a receber na porta e o pré-pago cobre o pedido —
    // a venda é online e fica FORA da gaveta. Antes ia para o turno na forma da conferência: a encomenda com sinal de 100% no
    // Pix, conferida com "R$ 0,00 em dinheiro", punha R$ 100 de dinheiro na gaveta que nunca entrou nela.
    if (vendas.length === 1 && devidoCent <= 0 && prePagoCent > 0) {
      await tx.update(lancamentoCaixa).set({ forma: 'online', sessaoId: null }).where(eq(lancamentoCaixa.id, vendas[0].id));
      return { centavosNoTurno: 0 };
    }
    // NADA A RECEBER E NADA PAGO ANTES (o #93 da loja-piloto, 22/12/2026): a retirada de total R$ 0,00 (o desconto cobriu tudo)
    // caía no ramo abaixo e entrava no turno com o valor de quando a venda foi criada — a soma dos itens, R$ 28 —, e a gaveta
    // esperava um dinheiro que o cliente nunca deu. A venda entra no turno com R$ 0,00: o cliente não pagou nada na porta.
    // Só a venda que ainda não está em outro turno (ERR-760: o que já entrou num caixa não se regrava).
    if (devidoCent <= 0 && prePagoCent <= 0) {
      await tx
        .update(lancamentoCaixa)
        .set(sessaoId ? { sessaoId, forma: forma || 'dinheiro', valor: '0.00' } : { valor: '0.00' })
        .where(
          and(
            daVenda,
            isNull(lancamentoCaixa.estornoDe),
            sessaoId ? or(isNull(lancamentoCaixa.sessaoId), eq(lancamentoCaixa.sessaoId, sessaoId)) : isNull(lancamentoCaixa.sessaoId),
          ),
        );
      return { centavosNoTurno: 0 };
    }
    if (!sessaoId) return { centavosNoTurno: 0 }; // já pago antes, com a venda em mais de um lançamento: fica como está
    if (vendas.length !== 1 || devidoCent <= 0) {
      await tx.update(lancamentoCaixa).set({ sessaoId, forma: forma || 'dinheiro', conferencia: pix?.unica ?? null }).where(daVenda);
      return { centavosNoTurno: vendas.reduce((s: number, v: any) => s + Math.round(Number(v.valor || 0) * 100), 0) };
    }
    const base = vendas[0];
    if (prePagoCent > 0)
      await tx.insert(lancamentoCaixa).values({
        tenantId,
        unidadeId: base.unidadeId,
        comandaId,
        tipo: 'entrada',
        valor: (prePagoCent / 100).toFixed(2),
        data: base.data,
        categoria: 'venda',
        forma: 'online',
        descricao: `${base.descricao ?? 'Venda delivery'} (pago no canal)`,
        criadoPorId: base.criadoPorId,
      });
    if (linhas.length > 1) {
      const [primeira, ...resto] = linhas;
      await tx
        .update(lancamentoCaixa)
        .set({
          sessaoId,
          forma: primeira.forma,
          valor: (Math.round(primeira.valor * 100) / 100).toFixed(2),
          conferencia: pix?.partes[0] ?? null,
        })
        .where(eq(lancamentoCaixa.id, base.id));
      await tx.insert(lancamentoCaixa).values(
        resto.map((l, i) => ({
          conferencia: pix?.partes[i + 1] ?? null,
          tenantId,
          unidadeId: base.unidadeId,
          comandaId,
          tipo: 'entrada',
          valor: (Math.round(l.valor * 100) / 100).toFixed(2),
          data: base.data,
          categoria: 'venda',
          forma: l.forma,
          descricao: base.descricao,
          criadoPorId: base.criadoPorId,
          sessaoId,
        })),
      );
      return { centavosNoTurno: linhas.reduce((s, l) => s + Math.round(l.valor * 100), 0) };
    }
    await tx
      .update(lancamentoCaixa)
      .set({
        sessaoId,
        forma: linhas[0]?.forma || forma || 'dinheiro',
        valor: (devidoCent / 100).toFixed(2),
        conferencia: (linhas.length ? pix?.partes[0] : pix?.unica) ?? null,
      })
      .where(eq(lancamentoCaixa.id, base.id));
    return { centavosNoTurno: devidoCent };
  }

  // ===== Alterar / reimprimir / entregadores =====
  // Bairros com taxa cadastrados (para o editor de endereço escolher).
  listarBairros(tenantId: string) {
    return this.db
      .select({ id: cardapioBairro.id, nome: cardapioBairro.nome, taxa: cardapioBairro.taxa })
      .from(cardapioBairro)
      .where(and(eq(cardapioBairro.tenantId, tenantId), eq(cardapioBairro.ativo, true)))
      .orderBy(cardapioBairro.ordem, cardapioBairro.nome);
  }

  // Busca do atendente por telefone — autopreenchimento do "Novo pedido".
  //
  // Existe aqui porque o módulo de clientes NÃO é servido no servidor local: a tela
  // chamava a rota da nuvem, o servidor local devolvia 404, o front engolia o erro e o
  // atendente redigitava nome e endereço a cada pedido de um cliente conhecido. Com
  // `cliente` e `cliente_endereco` sincronizando (mig 276), a mesma busca passa a
  // responder offline. Mesmo contrato da rota da nuvem.
  async buscarClientePorTelefone(tenantId: string, telefone: string) {
    const tel = (telefone ?? '').replace(/\D/g, '');
    if (tel.length < 8) return null;
    const [c] = await this.db
      .select({ id: cliente.id, nome: cliente.nome, telefone: cliente.telefone })
      .from(cliente)
      .where(and(eq(cliente.tenantId, tenantId), eq(cliente.telefone, tel)));
    if (!c) return null;
    const enderecos = await this.db
      .select()
      .from(clienteEndereco)
      .where(and(eq(clienteEndereco.tenantId, tenantId), eq(clienteEndereco.clienteId, c.id)))
      .orderBy(desc(clienteEndereco.principal), desc(clienteEndereco.criadoEm));
    return { cliente: c, enderecos };
  }

  // Mapa de calor de entregas por bairro (todos os canais). Agrega pedidos de
  // ENTREGA não cancelados no período. Sem lat/lng no pedido → visão por bairro
  // (o pedido só guarda `endereco_bairro`). Financeiro/receita: gestão apenas.
  async mapaCalorBairros(tenantId: string, dias: number, atual: string | null = null) {
    const d = Math.max(1, Math.min(365, Math.floor(dias) || 30));
    const r: any = await this.db.execute(sql`
      select
        coalesce(nullif(trim(endereco_bairro), ''), 'Sem bairro') as bairro,
        count(*)::int as pedidos,
        coalesce(sum(total), 0) as receita,
        coalesce(round(avg(taxa_entrega), 2), 0) as taxa_media
      from pedido_externo
      where tenant_id = ${tenantId} ${sqlUnidade('unidade_id', atual)}
        and tipo = 'entrega'
        and status <> 'cancelado'
        and criado_em >= now() - (${d} * interval '1 day')
      group by 1
      order by pedidos desc, receita desc
    `);
    const rows = (r.rows ?? r) as any[];
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const totalPedidos = rows.reduce((s, x) => s + Number(x.pedidos), 0);
    const totalReceita = rows.reduce((s, x) => s + Number(x.receita), 0);
    const somaTaxaPonderada = rows.reduce(
      (s, x) => s + Number(x.taxa_media) * Number(x.pedidos),
      0,
    );
    const bairros = rows.map((x) => {
      const pedidos = Number(x.pedidos);
      const receita = Number(x.receita);
      return {
        bairro: x.bairro,
        pedidos,
        receita: round2(receita),
        ticketMedio: pedidos ? round2(receita / pedidos) : 0,
        taxaMedia: Number(x.taxa_media),
        // participação em pedidos (1 casa) — usado na barra de calor
        pct: totalPedidos ? Math.round((pedidos / totalPedidos) * 1000) / 10 : 0,
      };
    });
    return {
      periodoDias: d,
      geral: {
        pedidos: totalPedidos,
        receita: round2(totalReceita),
        ticketMedio: totalPedidos ? round2(totalReceita / totalPedidos) : 0,
        taxaMedia: totalPedidos ? round2(somaTaxaPonderada / totalPedidos) : 0,
        bairros: bairros.length,
      },
      bairros,
    };
  }

  // Resolve o bairro (taxa + nome) do cadastro de "área de atendimento":
  // por id, ou pelo nome (case-insensitive).
  private async resolverBairro(
    tenantId: string,
    bairroId?: string,
    bairroNome?: string,
  ): Promise<{ taxa: number; nome: string } | null> {
    if (bairroId) {
      const [b] = await this.db
        .select({ taxa: cardapioBairro.taxa, nome: cardapioBairro.nome })
        .from(cardapioBairro)
        .where(and(eq(cardapioBairro.tenantId, tenantId), eq(cardapioBairro.id, bairroId)));
      return b ? { taxa: Number(b.taxa), nome: b.nome } : null;
    }
    if (bairroNome?.trim()) {
      const [b] = await this.db
        .select({ taxa: cardapioBairro.taxa, nome: cardapioBairro.nome })
        .from(cardapioBairro)
        .where(and(eq(cardapioBairro.tenantId, tenantId), ilike(cardapioBairro.nome, bairroNome.trim())));
      return b ? { taxa: Number(b.taxa), nome: b.nome } : null;
    }
    return null;
  }

  /**
   * PEDIDO ALTERADO (mig 362; protótipo `mockups/regem-alteracao-pedido.html`, aprovado em 03/11/2026). Uma gravação só:
   * a venda (itens, total, financeiro), o pedido (a lista de itens que o painel, o entregador, a página do pedido e o robô
   * leem; o total, a forma paga na entrega e o troco — pela DIFERENÇA, `valoresDepois`), o pedido "pronto" que ganhou item
   * volta para a produção, a cozinha (NOVO/TIRAR e o aviso até o "Visto"), o cashback do pedido (decisão 7) e o
   * histórico (`pedido_alteracao`: quem, quando, o que mudou, antes → agora). Depois do commit: os avisos do KDS e as vias
   * "PEDIDO ALTERADO" nas impressoras que já tinham imprimido o pedido (decisão 5A) — a cozinha só quando os itens mudam.
   * A mesma alteração mandada duas vezes (o mesmo `idAlteracao`) não entra duas vezes.
   */
  async alterar(
    user: Pick<AuthUser, 'tenantId' | 'colaboradorId'> & Partial<Pick<AuthUser, 'nome' | 'categoria'>>,
    id: string,
    dto: {
      idAlteracao?: string | null;
      adicionar?: {
        produtoId: string;
        quantidade?: number;
        observacao?: string;
        variacaoId?: string | null;
        complementos?: string[] | null;
        precoUnitario?: number | null; // só vale com `opts.precoInformado` (o robô — a conta do cardápio já conferida)
      }[];
      remover?: string[];
      endereco?: {
        rua?: string;
        numero?: string;
        bairro?: string;
        bairroId?: string;
        referencia?: string;
        taxa?: number | null; // só vale com `opts.precoInformado` (o robô — a taxa da área nova pela conta do cardápio)
      };
      // C9 (retirada ↔ entrega): o tipo novo — ausente = não muda. Virar entrega pede o endereço; virar retirada tira o
      // endereço e a taxa de entrega.
      tipo?: 'entrega' | 'retirada' | null;
      // C9 (RE-7): a observação para o entregador dita depois de pedir — soma à do pedido (a de antes fica).
      observacao?: string | null;
      trocoPara?: number | null; // ausente = mantém o troco; null/0 = sem troco
      // C14 (FP-1, FP-7): a forma de pagar NA PORTA — uma ou duas partes; numa alteração só dela (`lerPagamentoDaAlteracao`).
      pagamento?: { parcelas: { forma: string; meio?: 'dinheiro' | 'cartao' | null; valor?: number | null; troco?: number | null }[] } | null;
      origem?: 'equipe' | 'robo';
      pedidoDoCliente?: string | null;
    },
    // `aplicandoPedida`: o servidor da loja aplicando a alteração que a nuvem pediu (a linha "pedida" já existe com este id
    // e passa a "aplicada" — `aplicarAlteracaoPedida`). `precoInformado`: o preço do item posto vem de quem chama (o robô,
    // pela conta do cardápio que o cliente conferiu — V74); só chamada INTERNA — a rota da tela nunca liga.
    // `depoisQueSaiu` (PR 3b-2, decisão 8): o caso urgente do Atendimento muda o ENDEREÇO do pedido que já saiu para a
    // entrega — só o endereço (e o troco), sem item, sem cozinha e sem via nova (o entregador já está na rua; quem o
    // avisa é a equipe, pelo WhatsApp dele); `chamadoId` = o caso (a rotina da nuvem avisa o cliente por ele). Também só
    // por chamada interna.
    // `pagoNaHora` (mig 373): a diferença que o cliente ACABOU de pagar no Pix do adicional (o robô) — entra como mais um
    // pagamento já feito (`valoresDepois`); sem ele, o pedido pago antes que mudaria de valor é recusado. Só por chamada
    // interna; viaja na "pedida" ao servidor da loja como o preço informado.
    // `devolverNoPix` (mig 557, EP-1/EP-4 — `mockups/regem-estorno-parcial-pix.html`): o item sai do pedido PAGO NO PIX e este
    // valor (em reais: o preço do que sai menos a parte dele no cupom) volta ao cliente. Quem chama informa o valor que MOSTROU (o
    // atendente na conferência, a equipe no diálogo com a senha do gerente); a gravação refaz a conta com o pedido travado e,
    // diferente, recusa com 409 — nada sai. `contatoDaDevolucao`: o telefone e a via da conversa (o aviso "caiu"). Só por chamada
    // interna; viaja na "pedida" ao servidor da loja (que aplica igual) e a fila durável nasce na nuvem.
    opts: {
      aplicandoPedida?: boolean;
      precoInformado?: boolean;
      depoisQueSaiu?: boolean;
      chamadoId?: string | null;
      pagoNaHora?: number | null;
      devolverNoPix?: number | null;
      contatoDaDevolucao?: { telefone?: string | null; via?: string | null } | null;
    } = {},
  ) {
    const tenantId = user.tenantId;
    const pagoNaHora = opts.pagoNaHora != null && Number(opts.pagoNaHora) > 0 ? Math.round(Number(opts.pagoNaHora) * 100) / 100 : null;
    const devolverCent = opts.devolverNoPix != null && Number(opts.devolverNoPix) > 0 ? Math.round(Number(opts.devolverNoPix) * 100) : null;
    const contatoDaDevolucao =
      devolverCent != null && opts.contatoDaDevolucao
        ? {
            telefone: String(opts.contatoDaDevolucao.telefone ?? '').replace(/\D/g, '').slice(0, 20) || null,
            via: opts.contatoDaDevolucao.via === 'cloud' || opts.contatoDaDevolucao.via === 'evolution' ? opts.contatoDaDevolucao.via : null,
          }
        : null;
    const podeNoStatus = (s: string) => STATUS_ALTERAVEL.includes(s) || (!!opts.depoisQueSaiu && s === 'despachado');
    const idAlteracao = UUID_ALTERACAO.test(String(dto.idAlteracao ?? '')) ? String(dto.idAlteracao) : randomUUID();
    const ja = await this.alteracaoJaFeita(tenantId, idAlteracao);
    if (ja && !(opts.aplicandoPedida && ja.situacao === 'pedida'))
      return { ...(await this.carregar(tenantId, id)), alteracao: ja, repetida: true };

    const ped = await this.carregar(tenantId, id);
    if (!podeAlterarNoCanal(ped.canal)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'CANAL_SEM_ALTERACAO',
        message: `Pedido do ${ROTULO_DO_CANAL[String(ped.canal).toLowerCase()] ?? ped.canal}: quem altera é a plataforma. Combine com o cliente pelo app dela.`,
      });
    }
    if (!podeNoStatus(ped.status))
      throw new BadRequestException('Só dá para alterar um pedido aceito e ainda na loja. Se já saiu, fale com o entregador.');
    if (!ped.comandaId) throw new BadRequestException('Pedido sem venda vinculada.');
    // C9 (protótipo `mockups/regem-retirada-entrega.html`, aprovado em 30/11/2026): a troca entre retirada e entrega vai pela
    // MESMA alteração — o tipo, o endereço, a taxa e o total numa gravação só, e os cartões abertos mudam de KDS (RE-8).
    const tipoPedido = lerTipoDaAlteracao(dto.tipo);
    const trocaTipo = (base: any) => tipoPedido !== undefined && tipoPedido !== base?.tipo;
    if (tipoPedido !== undefined && !['entrega', 'retirada'].includes(String(ped.tipo)))
      throw new BadRequestException('Só o pedido de entrega ou de retirada troca de tipo.');
    if (dto.endereco && (tipoPedido ?? ped.tipo) === 'retirada')
      throw new BadRequestException('Pedido de retirada não tem endereço. Para entregar, troque o tipo para entrega com o endereço.');
    if (trocaTipo(ped) && tipoPedido === 'entrega') {
      const e: any = dto.endereco ?? {};
      if (!String(e.rua ?? '').trim() || !String(e.numero ?? '').trim() || !(String(e.bairro ?? '').trim() || e.bairroId))
        throw new BadRequestException('Para virar entrega, informe o endereço (rua, número e bairro).');
    }
    if (opts.depoisQueSaiu && tipoPedido !== undefined) throw new BadRequestException('Depois que o pedido saiu, o tipo não muda.');
    // C9 (RE-7): a observação para o entregador (depois que saiu, ela vai como recado ao app dele — o robô, não aqui).
    const obsNova = lerObservacaoDaAlteracao(dto.observacao);
    if (opts.depoisQueSaiu && obsNova !== undefined) throw new BadRequestException('Depois que o pedido saiu, o recado vai ao app do entregador.');
    // C14 (FP-1, FP-7 — `mockups/regem-forma-pagamento-cpf.html`): a forma de pagar na porta, numa alteração SÓ DELA (o valor
    // não muda; a conta das partes é contra o que falta pagar na linha presa). Vale também com o pedido na rua (o entregador
    // recebe o recado pelo app — quem manda é o robô).
    // P1b (FP-2, FP-7b): com o Pix pago agora (`pagoNaHora`, o Pix do adicional), a forma leva a parte do Pix como pré-paga e a
    // porta fica com o resto (zero = tudo pago); o valor do pedido não muda.
    const pagamentoPedido = lerPagamentoDaAlteracao(dto.pagamento, { comPixNaHora: pagoNaHora != null });
    const pixDaForma = pagamentoPedido && pagoNaHora != null ? Math.round(pagoNaHora * 100) : null;
    if (
      pagamentoPedido &&
      ((dto.adicionar ?? []).length || (dto.remover ?? []).length || tipoPedido !== undefined || dto.endereco || obsNova !== undefined || dto.trocoPara !== undefined)
    )
      throw new BadRequestException('A forma de pagamento muda numa alteração só dela (sem itens, endereço, tipo, observação ou troco).');
    const pagamentoDe = (base: any) =>
      pagamentoPedido
        ? pagamentoNaPorta(base, pagamentoPedido, centavosDevidosNaPorta(base?.total, base?.pagamentos, base), { pixCent: pixDaForma })
        : null;

    // O preço que veio de fora só vale com `precoInformado` (o robô); da tela, sai — a conta é a da loja.
    const adicionar = (dto.adicionar ?? [])
      .filter((a) => a && typeof a.produtoId === 'string' && a.produtoId)
      .map((a) => (opts.precoInformado ? a : { ...a, precoUnitario: undefined }));
    const remover = (dto.remover ?? []).filter((r) => typeof r === 'string' && r);
    const mexeItens = adicionar.length > 0 || remover.length > 0;
    if (opts.depoisQueSaiu && mexeItens) throw new BadRequestException('Depois que o pedido saiu, só o endereço e o troco mudam.');
    // O que marca a alteração "depois que saiu" no histórico (e na pedida ao servidor da loja): a rotina da nuvem avisa o
    // cliente quando ela vale, pelo caso.
    const marcaDoSaiu = opts.depoisQueSaiu
      ? { depoisQueSaiu: true, ...(opts.chamadoId && UUID_ALTERACAO.test(opts.chamadoId) ? { chamadoId: opts.chamadoId } : {}) }
      : {};
    // A taxa informada da área nova também só vale com `precoInformado` (o robô: a conta do cardápio — o bairro, a
    // distância e o frete grátis — que o cliente conferiu, V74); da tela, sai — a taxa é a do bairro do cadastro.
    const enderecoPedido = dto.endereco ? (opts.precoInformado ? dto.endereco : { ...dto.endereco, taxa: undefined }) : undefined;
    // Mig 557 (EP-1): a devolução no Pix vale só para TIRAR item do pedido do cardápio pago no Pix online, ainda em produção
    // ("confirmado" — o pronto vai à equipe), dentro do prazo do Pix. A mesma regra antes (aqui) e na linha presa (na gravação).
    const recusaDaDevolucao = (p: any): string | null => {
      if (String(p?.canal ?? '').toLowerCase() !== 'cardapio' || !pagoNoPixOnline(p)) return 'Este pedido não foi pago no Pix online: a devolução é com a equipe.';
      if (p.status !== 'confirmado') return 'O pedido já está pronto: a devolução é com a equipe.';
      if (!podeCancelarPagoNoPix(p.criadoEm ?? new Date())) return MENSAGEM_PRAZO_DO_PIX;
      return null;
    };
    if (devolverCent != null) {
      if (
        !remover.length ||
        tipoPedido !== undefined ||
        dto.endereco ||
        obsNova !== undefined ||
        pagamentoPedido ||
        dto.trocoPara !== undefined ||
        pagoNaHora != null ||
        opts.depoisQueSaiu
      )
        throw new BadRequestException('A devolução no Pix vale só para tirar item do pedido (sem endereço, tipo, observação, pagamento ou troco).');
      const recusa = recusaDaDevolucao(ped);
      if (recusa) throw new ConflictException({ statusCode: 409, code: 'DEVOLUCAO_PIX', message: recusa });
      // EP-6: o pedido com um Pix de item novo (mig 373, só nuvem) tem o dinheiro em dois pagamentos — a equipe. Conferido aqui,
      // antes da pedida ao servidor da loja (ele não tem a tabela); na nuvem, de novo na linha presa.
      if (!ehServidorLocal() && (await temAdicionalPix(this.db, tenantId, ped.id)))
        throw new ConflictException({ statusCode: 409, code: 'DEVOLUCAO_PIX', message: 'O pedido foi pago em dois Pix: a devolução é com a equipe.' });
    }

    // Os campos do endereço que a alteração pede e a taxa da área nova, quando o bairro é do cadastro. O "de antes", a taxa
    // que fica e o troco de antes saem da linha PRESA, dentro da gravação: lidos aqui, uma alteração que começou antes de
    // outra desfaria o que a outra gravou (a taxa da área nova, por exemplo).
    const camposEnd: Record<string, any> = {};
    let taxaDoBairro: number | null = null;
    if (enderecoPedido) {
      const e = enderecoPedido;
      if (e.rua != null) camposEnd.enderecoRua = String(e.rua).trim() || null;
      if (e.numero != null) camposEnd.enderecoNumero = String(e.numero).trim() || null;
      if (e.referencia != null) camposEnd.enderecoReferencia = String(e.referencia).trim() || null;
      if (e.bairro != null || e.bairroId != null) {
        const b = await this.resolverBairro(tenantId, e.bairroId, e.bairro);
        // Nome do bairro: o do cadastro (se resolvido) ou o texto informado.
        camposEnd.enderecoBairro = b?.nome ?? (String(e.bairro ?? '').trim() || null);
        if (b) taxaDoBairro = b.taxa;
      }
      if (e.taxa != null && Number.isFinite(Number(e.taxa)) && Number(e.taxa) >= 0) taxaDoBairro = Math.round(Number(e.taxa) * 100) / 100;
    }
    if (dto.trocoPara != null && !(Number.isFinite(Number(dto.trocoPara)) && Number(dto.trocoPara) >= 0))
      throw new BadRequestException('Informe o troco em reais (ex.: 50), ou deixe vazio para "sem troco".');
    const trocoPedido = dto.trocoPara === undefined ? undefined : dto.trocoPara == null || !(Number(dto.trocoPara) > 0) ? null : Number(dto.trocoPara);
    const trocoDe = (p: any) => (p?.trocoPara != null ? Number(p.trocoPara) : null);
    const nadaMuda = (base: any) =>
      !mexeItens &&
      !trocaTipo(base) &&
      obsNova === undefined &&
      !(enderecoPedido && enderecoDepois(base, camposEnd).mudanca) &&
      !(trocoPedido !== undefined && trocoPedido !== trocoDe(base)) &&
      // a forma recusada (já pago, soma errada) não é "nada muda": a recusa sai com o motivo, na gravação
      !(pagamentoPedido && !((r) => r?.ok === true && r.igual)(pagamentoDe(base)));
    if (nadaMuda(ped)) throw new BadRequestException('Nenhuma mudança para salvar.');
    // O tirado de venda não entra no pedido alterado — na nuvem antes de pedir ao servidor da loja, e nele antes de aplicar. O item novo que
    // o cliente ACABOU de pagar no Pix passa: recusar deixaria o dinheiro sem o pedido.
    if (adicionar.length && pagoNaHora == null) await this.vendas.exigirItensNovosEmVenda(tenantId, ped.comandaId, adicionar, remover);

    const agora = new Date();
    const porNome = user.nome ?? (user.colaboradorId ? await this.nomeDoColaborador(user.colaboradorId) : null);
    // V53: na tela da NUVEM de uma loja com o servidor ligado, quem tem a cozinha e as impressoras é o servidor da loja —
    // a alteração vai como "pedida" e ele aplica (ou recusa, com o motivo).
    if (!opts.aplicandoPedida && (await edgeAtivo(this.db, tenantId, ped.unidadeId ?? null)))
      return this.pedirAoServidorDaLoja(
        user,
        ped,
        idAlteracao,
        {
          adicionar,
          remover,
          endereco: enderecoPedido,
          ...(tipoPedido !== undefined ? { tipo: tipoPedido } : {}),
          ...(obsNova !== undefined ? { observacao: obsNova } : {}),
          ...(pagamentoPedido ? { pagamento: { parcelas: pagamentoPedido } } : {}),
          trocoPara: dto.trocoPara,
          // O que a nuvem decidiu viaja na pedida (o servidor da loja aplica igual): o preço e a taxa informados (já
          // filtrados aqui) e o "depois que saiu" (com o caso).
          ...(opts.precoInformado ? { precoInformado: true } : {}),
          ...(pagoNaHora != null ? { pagoNaHora } : {}),
          // Mig 557: o valor que o cliente conferiu e o contato da conversa — o servidor da loja refaz a conta e aplica igual; a
          // devolução entra na fila da nuvem quando a aplicada sobe.
          ...(devolverCent != null ? { devolverNoPix: devolverCent / 100, ...(contatoDaDevolucao ? { contatoDaDevolucao } : {}) } : {}),
          ...marcaDoSaiu,
        },
        {
          origem: dto.origem === 'robo' ? 'robo' : 'equipe',
          porNome,
          pedidoDoCliente: dto.pedidoDoCliente ?? null,
        },
      );
    const r = await this.db.transaction(async (tx) => {
      // A linha do pedido fica presa até o fim: duas alterações juntas (dois computadores, a equipe e o robô) não se
      // atropelam — a segunda espera e confere o status de novo.
      const [atual] = await tx.select().from(pedidoExterno).where(and(eq(pedidoExterno.id, id), eq(pedidoExterno.tenantId, tenantId))).for('update');
      if (!atual || !podeNoStatus(atual.status))
        throw new BadRequestException('O pedido mudou de situação enquanto você alterava: abra-o de novo.');
      const [jaDentro] = await tx
        .select({ id: pedidoAlteracao.id, situacao: pedidoAlteracao.situacao })
        .from(pedidoAlteracao)
        .where(and(eq(pedidoAlteracao.tenantId, tenantId), eq(pedidoAlteracao.id, idAlteracao)));
      // A mesma alteração entrou pelo outro pedido (clique duplo); a "pedida" só passa quando é o servidor aplicando-a.
      if (jaDentro && !(opts.aplicandoPedida && jaDentro.situacao === 'pedida')) return null;
      if (opts.aplicandoPedida && !jaDentro) return null; // a "pedida" sumiu (o pedido foi apagado): nada a aplicar
      if (nadaMuda(atual)) throw new BadRequestException('Nenhuma mudança para salvar: o pedido já está assim.');
      // C9: o tipo muda pela linha presa (a outra alteração que trocou antes desta deixa o tipo já igual: nada de tipo aqui).
      const mudaTipo = trocaTipo(atual);
      const virouRetirada = mudaTipo && tipoPedido === 'retirada';
      // Pela linha presa: o endereço de antes → o novo, a taxa que fica (a da área nova ou a de agora) e o troco de antes. A
      // entrega que virou retirada fica sem endereço e sem taxa de entrega.
      const end = enderecoPedido
        ? enderecoDepois(atual, camposEnd)
        : virouRetirada
          ? { patch: SEM_ENDERECO_DE_ENTREGA, mudanca: null as Mudanca['endereco'] }
          : { patch: {}, mudanca: null as Mudanca['endereco'] };
      const taxaNova = virouRetirada ? 0 : (taxaDoBairro ?? Number(atual.taxaEntrega ?? 0));
      const trocoAntes = trocoDe(atual);

      // O preço do item posto (mig 609, P-2): o do cardápio digital no pedido do cardápio e na entrega lançada à mão (pelo tipo
      // que FICA, depois da troca retirada ↔ entrega); o do balcão no resto — pela linha presa.
      const canalDoPreco = canalDoPedidoDoDelivery(atual.canal, mudaTipo ? tipoPedido : atual.tipo);
      const itensDaVenda = mexeItens
        ? await this.vendas.alterarItensExterno(tx, tenantId, user.colaboradorId, atual.comandaId as string, { adicionar, remover }, canalDoPreco)
        : { total: 0, tirados: [], postos: [] };
      const { tirados, postos } = itensDaVenda;
      const valorDe = (p: { precoUnitario: number; quantidade: number }) => Math.round(Number(p.precoUnitario) * Number(p.quantidade) * 100) / 100;
      const deltaItens = Math.round((postos.reduce((s, p) => s + valorDe(p), 0) - tirados.reduce((s, t) => s + valorDe(t), 0)) * 100) / 100;

      // Mig 557 (EP-2, V74): a devolução refeita com a linha PRESA — o que sai de verdade (pela venda), a parte no cupom que
      // ainda não ficou com a loja (as devoluções anteriores) — e comparada centavo a centavo com o que o cliente conferiu.
      let devolucao: { valorCent: number; descontoCent: number; descricao: string } | null = null;
      if (devolverCent != null) {
        const recusa = recusaDaDevolucao(atual);
        if (recusa) throw new ConflictException({ statusCode: 409, code: 'DEVOLUCAO_PIX', message: recusa });
        if (!soTiraItem(tirados, postos))
          throw new ConflictException({ statusCode: 409, code: 'DEVOLUCAO_PIX', message: 'A devolução no Pix vale só para tirar item (ou deixar o mesmo item com menos).' });
        if (!(Number(itensDaVenda.total) > 0))
          throw new ConflictException({ statusCode: 409, code: 'DEVOLUCAO_PIX', message: 'Sem itens, o caminho é cancelar o pedido — o Pix volta inteiro.' });
        // V136: tudo pelo `tx`, em sequência. A tabela do Pix do item novo só existe na nuvem.
        if (!ehServidorLocal() && (await temAdicionalPix(tx, tenantId, id)))
          throw new ConflictException({ statusCode: 409, code: 'DEVOLUCAO_PIX', message: 'O pedido foi pago em dois Pix: a devolução é com a equipe.' });
        // EP-3: com cashback ou resgate da fidelidade o Pix pagou menos que os itens — a conta do item não vale (a equipe confere).
        if (lerDescontos(atual.descontos).beneficios.length)
          throw new ConflictException({ statusCode: 409, code: 'DEVOLUCAO_PIX', message: 'O pedido usou cashback ou fidelidade: a devolução é com a equipe.' });
        const removidoCent = -Math.round(deltaItens * 100);
        const itensAntesCent = Math.round(Number(itensDaVenda.total) * 100) + removidoCent;
        const conta = valorDaDevolucao({ itensAntesCent, removidoCent, descontoRestanteCent: await descontoRestanteCent(tx, tenantId, id, atual.descontos) });
        if (!(conta.valorCent > 0) || conta.valorCent !== devolverCent)
          throw new ConflictException({
            statusCode: 409,
            code: 'VALOR_DA_DEVOLUCAO',
            message: `O valor a devolver mudou (agora ${reaisDe(conta.valorCent)}, não ${reaisDe(devolverCent)}): confira a mudança de novo.`,
          });
        devolucao = { ...conta, descricao: descricaoDoQueSai(tirados, postos) };
      }

      // P1b: o Pix da FORMA não é a diferença de valor (que é zero): ele entra pela forma, logo abaixo.
      const v = valoresDepois(atual, {
        deltaItens,
        taxaNova,
        trocoPara: trocoPedido,
        pagoNaHora: pixDaForma != null ? null : pagoNaHora,
        devolvidoNoPix: devolucao ? devolucao.valorCent / 100 : null,
      });
      if (!v.ok) throw new ConflictException({ statusCode: 409, code: v.recusa.code, message: v.recusa.message });
      // C14: a forma na porta pela linha PRESA (o que falta pagar agora — outra alteração pode ter mudado o total antes).
      const pg = pagamentoDe(atual);
      if (pg && !pg.ok) throw new ConflictException({ statusCode: 409, code: pg.recusa.code, message: pg.recusa.message });
      const formaNova = pg?.ok ? pg.valores : null;
      if (formaNova) {
        v.valores.pagamentos = formaNova.pagamentos;
        v.valores.trocoPara = formaNova.trocoPara;
      }
      // PAGOU TUDO NO PIX AGORA (ERR-2191): o pedido fica quitado na mesma gravação, como o do cardápio pago no Pix. Só as parcelas
      // mudavam: o entregador lia "nada a cobrar", mas Balcão › Retirada e a venda seguiam como "a receber", e a loja cobrava de novo.
      const prePagoCent = centavosPrePagos(formaNova?.pagamentos);
      const quitouNoPix = pixDaForma != null && !!formaNova && prePagoCent > 0 && centavosDevidosNaPorta(v.valores.total, formaNova.pagamentos) === 0;
      // Nota fiscal emitida (ou enviada, ou em contingência): nada que mude o valor — a nota é daquele valor (decisão 7).
      if (Number(v.valores.total) !== Number(atual.total) && (await this.temNotaFiscal(tx, tenantId, atual.comandaId as string))) {
        throw new ConflictException({
          statusCode: 409,
          code: 'NOTA_FISCAL',
          message: 'Este pedido já tem nota fiscal: cancele a nota antes de mudar os valores (Fiscal › Notas) e emita outra depois.',
        });
      }

      const lista = mexeItens
        ? itensDoPedidoDepois(
            atual.itens,
            tirados,
            postos.map((p) => ({
              produtoId: p.produtoId,
              variacaoId: p.variacaoId,
              descricao: p.descricao,
              quantidade: p.quantidade,
              precoUnitario: p.precoUnitario,
              observacao: p.observacao ?? undefined,
              opcaoIds: p.opcaoIds ?? [],
            })),
          )
        : null;
      if (lista?.naoAchados) this.logger.warn(`pedido ${id}: ${lista.naoAchados} item(ns) tirado(s) sem par na lista do pedido`);
      // O pedido pronto que ganhou item da cozinha volta para a produção: fica pronto de novo quando o cartão novo ficar.
      const voltaParaProducao = atual.status === 'pronto' && postos.some((p) => p.produto?.vaiParaProducao);

      const [row] = await tx
        .update(pedidoExterno)
        .set({
          ...(end.mudanca || virouRetirada ? end.patch : {}),
          ...(mudaTipo ? { tipo: tipoPedido } : {}),
          ...(obsNova !== undefined ? { observacao: observacaoDepois(atual.observacao, obsNova) } : {}),
          ...(lista ? { itens: lista.itens } : {}),
          total: v.valores.total,
          valorBruto: v.valores.valorBruto,
          valorPagoCliente: v.valores.valorPagoCliente,
          pagamentos: v.valores.pagamentos,
          trocoPara: v.valores.trocoPara,
          ...(formaNova ? { formaPagamento: formaNova.formaPagamento } : {}),
          ...(quitouNoPix ? { pago: true, pagoOnline: true, statusPagamento: 'aprovado' } : {}),
          taxaEntrega: v.valores.taxaEntrega,
          alterado: true,
          alteradoEm: agora,
          ...(voltaParaProducao ? { status: 'confirmado', prontoEm: null } : {}),
          updatedAt: agora,
        })
        .where(eq(pedidoExterno.id, id))
        .returning();
      // A venda vira "online", fora da gaveta: ninguém vai receber este pedido na loja para acertar isso depois.
      if (quitouNoPix && atual.comandaId) await this.lancarRecebimentoNoCaixa(tx, tenantId, atual.comandaId, null, '', 0, [], prePagoCent);

      const cozinha = mexeItens
        ? await this.producao.aplicarAlteracaoNaCozinha(tx, {
            tenantId,
            unidadeId: atual.unidadeId ?? null,
            comandaId: atual.comandaId as string,
            postos,
            tirados: tirados.map((t) => t.comandaItemId),
            agora,
          })
        : { eventos: [] as any[], cartoes: [] as string[] };
      // RE-8: o pedido que trocou de tipo troca de KDS (balcão ↔ delivery) — DEPOIS dos itens: o cartão que um item novo
      // abriu agora também muda. `paraPapel`: o que ficou sem KDS no canal novo sai na via da cozinha.
      let paraPapel: string[] = [];
      if (mudaTipo) {
        const daOrigem = await this.producao.trocarOrigemDaVenda(tx, {
          tenantId,
          comandaId: atual.comandaId as string,
          tipo: tipoPedido as 'entrega' | 'retirada',
          agora,
        });
        // Um aviso por cartão, com o KDS em que ele FICOU (o item novo pode ter aberto o cartão no KDS do canal antigo).
        for (const e of daOrigem.eventos) {
          const i = cozinha.eventos.findIndex((x: any) => x.pedidoId === e.pedidoId);
          if (i < 0) cozinha.eventos.push(e);
          else cozinha.eventos[i] = { ...e, tipo: cozinha.eventos[i].tipo === 'novo' ? 'novo' : e.tipo };
        }
        paraPapel = daOrigem.paraPapel;
        cozinha.cartoes = [...new Set([...cozinha.cartoes, ...daOrigem.cartoes])];
      }

      // Só o pedido do Regem ganha o cashback (`canais-sem-cashback.ts`, regra do dono de 22/12/2026): a alteração do pedido de outra
      // plataforma (o Anota AI pode ser alterado pela equipe) também não credita.
      const cashback = (!canalGanhaCashback(atual.canal) ? null : await this.cashback.ajustarPedidoAlterado(tx, tenantId, {
        pedidoId: id,
        alteracaoId: idAlteracao,
        total: Number(v.valores.total),
        taxaEntrega: Number(v.valores.taxaEntrega),
        gorjeta: gorjetaDoDetalhe(atual.taxasExtrasDetalhe), // a gorjeta segue no total alterado e fica fora da base (PROMO-R1-09)
        telefone: atual.clienteTelefone,
        clienteId: atual.clienteId,
      })) ?? { antes: 0, depois: 0 };

      const mudanca: Mudanca = {
        itens: [
          ...postos.map((p) => ({ acao: 'por' as const, descricao: p.descricao, quantidade: p.quantidade, valor: valorDe(p) })),
          ...tirados.map((t) => ({ acao: 'tirar' as const, descricao: t.descricao, quantidade: t.quantidade, valor: valorDe(t) })),
        ],
        endereco: end.mudanca,
        taxa: Number(v.valores.taxaEntrega) !== Number(atual.taxaEntrega ?? 0) ? { de: Number(atual.taxaEntrega ?? 0), para: Number(v.valores.taxaEntrega) } : null,
        troco: (v.valores.trocoPara != null ? Number(v.valores.trocoPara) : null) !== trocoAntes ? { de: trocoAntes, para: v.valores.trocoPara != null ? Number(v.valores.trocoPara) : null } : null,
        // `em`: a revisão da troca nos cartões (o `alterado_em` que `trocarOrigemDaVenda` gravou) — KDS-R5-03.
        tipo: mudaTipo ? { de: atual.tipo as 'entrega' | 'retirada', para: tipoPedido as 'entrega' | 'retirada', em: agora.toISOString() } : null,
        observacao:
          obsNova !== undefined
            ? { de: (String(atual.observacao ?? '').trim() || null) as string | null, nova: obsNova, para: observacaoDepois(atual.observacao, obsNova) }
            : null,
        pagamento: formaNova ? formaNova.mudanca : null,
        // Mig 557: "Devolver R$ X no Pix" (o painel, a via e a linha do tempo).
        ...(devolucao ? { devolucaoPix: { valor: devolucao.valorCent / 100, desconto: devolucao.descontoCent / 100 } } : {}),
      };
      const historico = {
        mudanca,
        antes: { total: Number(atual.total), taxaEntrega: Number(atual.taxaEntrega ?? 0), trocoPara: trocoAntes, cashback: cashback.antes, aReceber: null, status: atual.status, tipo: atual.tipo },
        depois: {
          tipo: row.tipo,
          total: Number(v.valores.total),
          taxaEntrega: Number(v.valores.taxaEntrega),
          trocoPara: v.valores.trocoPara != null ? Number(v.valores.trocoPara) : null,
          cashback: cashback.depois,
          aReceber: v.aReceber,
          status: row.status,
          // A cozinha recebeu a mudança (algum cartão dela mexeu): o painel mostra se ela já tocou em "Visto".
          cozinha: cozinha.cartoes.length > 0,
          // Mig 557: o que volta, a parte no cupom (a próxima devolução do pedido rateia só o resto) e o que saiu — a fila da
          // nuvem nasce daqui quando a alteração foi aplicada pelo servidor da loja.
          ...(devolucao
            ? { devolucaoPix: { valor: devolucao.valorCent / 100, desconto: devolucao.descontoCent / 100, descricao: devolucao.descricao } }
            : {}),
        },
      };
      // A "pedida" pela nuvem vira "aplicada" (a mesma linha); a da equipe daqui nasce aplicada.
      const [alteracao] = opts.aplicandoPedida
        ? await tx
            .update(pedidoAlteracao)
            .set({ ...historico, situacao: 'aplicada', motivo: null, comandaId: atual.comandaId, updatedAt: new Date() })
            .where(and(eq(pedidoAlteracao.id, idAlteracao), eq(pedidoAlteracao.situacao, 'pedida')))
            .returning()
        : await tx
            .insert(pedidoAlteracao)
            .values({
              id: idAlteracao,
              tenantId,
              unidadeId: atual.unidadeId ?? null,
              pedidoId: id,
              comandaId: atual.comandaId,
              origem: dto.origem === 'robo' ? 'robo' : 'equipe',
              situacao: 'aplicada',
              porId: user.colaboradorId ?? null,
              porNome,
              pedido: {
                adicionar,
                remover,
                endereco: enderecoPedido ?? null,
                ...(tipoPedido !== undefined ? { tipo: tipoPedido } : {}),
                ...(obsNova !== undefined ? { observacao: obsNova } : {}),
                ...(pagamentoPedido ? { pagamento: { parcelas: pagamentoPedido } } : {}),
                trocoPara: dto.trocoPara,
                ...(pagoNaHora != null ? { pagoNaHora } : {}),
                ...(devolucao ? { devolverNoPix: devolucao.valorCent / 100, ...(contatoDaDevolucao ? { contatoDaDevolucao } : {}) } : {}),
                ...marcaDoSaiu,
              },
              ...historico,
              pedidoDoCliente: dto.pedidoDoCliente ? String(dto.pedidoDoCliente).slice(0, 500) : null,
            })
            .returning();
      if (!alteracao) throw new ConflictException({ statusCode: 409, code: 'ALTERACAO_DECIDIDA', message: 'Esta alteração já foi decidida.' });
      // Mig 557 (EP-4): na NUVEM, a devolução entra na fila durável na MESMA transação do item que sai — ou os dois, ou nenhum. No
      // servidor da loja (sem a tabela), a rotina da nuvem a enfileira quando esta alteração aplicada subir.
      if (devolucao && !ehServidorLocal()) {
        await tx.execute(sql`
          insert into pedido_devolucao_pix (id, tenant_id, unidade_id, pedido_id, telefone, via, descricao, valor, desconto, provedor)
          values (${idAlteracao}::uuid, ${tenantId}::uuid, ${atual.unidadeId ?? null}::uuid, ${id}::uuid,
                  ${contatoDaDevolucao?.telefone ?? atual.clienteTelefone ?? null}, ${contatoDaDevolucao?.via ?? null},
                  ${devolucao.descricao.slice(0, 300)}, ${(devolucao.valorCent / 100).toFixed(2)}::numeric,
                  ${(devolucao.descontoCent / 100).toFixed(2)}::numeric, ${String(atual.gatewayProvider)})
          on conflict (id) do nothing`);
      }
      return {
        row,
        alteracao,
        mudanca,
        cozinha,
        mudouCozinha: cozinha.cartoes.length > 0,
        novos: new Set(postos.map((p) => p.comandaItemId as string)),
        paraPapel: new Set(paraPapel),
      };
    });
    if (!r) return { ...(await this.carregar(tenantId, id)), alteracao: await this.alteracaoJaFeita(tenantId, idAlteracao), repetida: true };

    // Depois do commit: a cozinha fica sabendo (som e aviso no KDS), as vias saem e o histórico guarda quais. Depois que
    // o pedido saiu, via nenhuma: o entregador já está na rua — quem o avisa é a equipe, pelo WhatsApp dele.
    this.producao.emitirNovos(r.cozinha.eventos);
    const vias = opts.depoisQueSaiu
      ? ([] as { impressora: string; via: string }[])
      : await this.imprimirViasDaAlteracao(tenantId, r.row, r.mudanca, r.novos, agora, r.mudouCozinha, r.paraPapel).catch((e: any) => {
          this.logger.warn(`pedido ${id} alterado: as vias não saíram (${e?.message ?? e})`);
          return [] as { impressora: string; via: string }[];
        });
    // Sem via, a linha do histórico não é regravada: a marca de "cliente avisado" que a nuvem põe nela depois não pode
    // ser desfeita por uma cópia daqui que suba atrasada (`avisarEnderecosMudados`).
    if (!opts.depoisQueSaiu)
      await this.db.update(pedidoAlteracao).set({ vias, updatedAt: new Date() }).where(eq(pedidoAlteracao.id, idAlteracao)).catch((e: any) =>
        this.logger.warn(`pedido ${id} alterado: as vias não ficaram no histórico (${e?.message ?? e})`),
      );
    await this.auditoria?.registrar({
      tenantId,
      unidadeId: r.row.unidadeId ?? null,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria ?? null,
      tipo: 'delivery',
      acao: 'alterou_pedido',
      entidadeTipo: 'pedido_externo',
      entidadeId: id,
      detalhe: {
        pedido: r.row.numero ?? null,
        origem: dto.origem === 'robo' ? 'robo' : 'equipe',
        mudanca: resumoDaMudanca(r.mudanca),
        totalAntes: (r.alteracao.antes as any)?.total ?? null,
        totalDepois: (r.alteracao.depois as any)?.total ?? null,
      },
      origem: dto.origem === 'robo' ? 'robo' : 'web',
    });
    // ERR-1460: o aviso de STATUS só quando a troca de tipo muda o aviso do status atual — senão ele repetia "Recebemos seu
    // pedido e ele já está em produção" ao cliente a cada alteração (o robô e a equipe já dizem o que mudou).
    if (avisaOStatusDepoisDaAlteracao(r.mudanca, r.row.status)) void this.dispararWebhook(tenantId, r.row);
    return { ...r.row, alteracao: { ...r.alteracao, vias }, repetida: false };
  }

  /**
   * A tela da NUVEM (ou o robô) de uma loja com o servidor ligado: a alteração vai como "pedida" — a linha do histórico
   * nasce aqui e o comando `alterar_pedido` leva os dados ao servidor da loja (que grava a mesma linha, aplica pelo mesmo
   * `alterar` e devolve "aplicada" ou "recusada" com o motivo, pelo sincronismo). Servidor numa versão que ainda não aplica:
   * recusa com o motivo, como antes. A mesma pedida mandada duas vezes (o mesmo id) entra uma vez.
   */
  private async pedirAoServidorDaLoja(
    user: Pick<AuthUser, 'tenantId' | 'colaboradorId'> & Partial<Pick<AuthUser, 'categoria'>>,
    ped: any,
    idAlteracao: string,
    pedido: {
      adicionar: unknown[];
      remover: unknown[];
      endereco?: unknown;
      tipo?: 'entrega' | 'retirada';
      observacao?: string;
      pagamento?: { parcelas: unknown[] };
      trocoPara?: number | null;
      precoInformado?: boolean;
      pagoNaHora?: number;
      devolverNoPix?: number;
      contatoDaDevolucao?: { telefone: string | null; via: string | null };
      depoisQueSaiu?: boolean;
      chamadoId?: string;
    },
    o: { origem: 'equipe' | 'robo'; porNome: string | null; pedidoDoCliente: string | null },
  ) {
    const tenantId = user.tenantId;
    const versao = await this.versaoDoServidorDaLoja(tenantId, ped.unidadeId ?? null);
    if (!versaoQueAplica(versao)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'LOJA_COM_SERVIDOR',
        message:
          'O servidor desta loja ainda não aplica a alteração feita na nuvem: faça pelo painel no computador da loja ' +
          '(é ele que imprime as vias e avisa a cozinha) ou atualize o servidor da loja.',
      });
    }
    // C9: o servidor que ainda não conhece a troca de tipo aplicaria só o endereço e a taxa — recusa com o motivo (o robô
    // confere a mesma regra antes da conferência — V74).
    if (pedido.tipo && !versaoQueAplica(versao, VERSAO_QUE_TROCA_O_TIPO)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'LOJA_COM_SERVIDOR',
        message: 'O servidor desta loja ainda não troca o pedido entre retirada e entrega pela nuvem: atualize o servidor da loja.',
      });
    }
    // C9 (RE-7): a observação nova também pede a versão que a conhece (a mesma release).
    if (pedido.observacao && !versaoQueAplica(versao, VERSAO_QUE_TROCA_O_TIPO)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'LOJA_COM_SERVIDOR',
        message: 'O servidor desta loja ainda não recebe a observação nova pela nuvem: atualize o servidor da loja.',
      });
    }
    // C14: a forma na porta pede a versão que a aplica — a mais antiga ignoraria o campo e "aplicaria" sem mudar nada.
    if (pedido.pagamento && !versaoQueAplica(versao, VERSAO_QUE_MUDA_A_FORMA)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'LOJA_COM_SERVIDOR',
        message: 'O servidor desta loja ainda não muda a forma de pagamento pela nuvem: atualize o servidor da loja.',
      });
    }
    // Mig 557: a devolução no Pix pede a versão que a aplica — a mais antiga recusaria o pedido pago com "já pago" (ou, pior,
    // ignoraria o valor). O robô confere a mesma regra antes da conferência (`quemAplicaAlteracao` com `devolveNoPix`).
    if (pedido.devolverNoPix && !versaoQueAplica(versao, VERSAO_QUE_DEVOLVE_NO_PIX)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'LOJA_COM_SERVIDOR',
        message: 'O servidor desta loja ainda não devolve no Pix o item tirado pela nuvem: atualize o servidor da loja.',
      });
    }
    const linha = {
      id: idAlteracao,
      tenantId,
      unidadeId: ped.unidadeId ?? null,
      pedidoId: ped.id as string,
      comandaId: ped.comandaId ?? null,
      origem: o.origem,
      situacao: 'pedida',
      porId: user.colaboradorId ?? null,
      porNome: o.porNome,
      pedido,
      pedidoDoCliente: o.pedidoDoCliente ? String(o.pedidoDoCliente).slice(0, 500) : null,
    };
    const [nova] = await this.db.insert(pedidoAlteracao).values(linha).onConflictDoNothing({ target: pedidoAlteracao.id }).returning();
    if (!nova) return { ...ped, alteracao: await this.alteracaoJaFeita(tenantId, idAlteracao), pedida: true, repetida: true };
    await enfileirarComandoEdge(this.db, tenantId, 'alterar_pedido', {
      unidadeId: ped.unidadeId ?? null,
      solicitadoPor: user.colaboradorId ?? null,
      dados: { ...linha, createdAt: nova.createdAt },
    });
    await this.auditoria?.registrar({
      tenantId,
      unidadeId: ped.unidadeId ?? null,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria ?? null,
      tipo: 'delivery',
      acao: 'pediu_alteracao_ao_servidor_da_loja',
      entidadeTipo: 'pedido_externo',
      entidadeId: ped.id,
      detalhe: { pedido: ped.numero ?? null, origem: o.origem, alteracao: idAlteracao },
      origem: o.origem === 'robo' ? 'robo' : 'web',
    });
    return { ...ped, alteracao: nova, pedida: true, repetida: false };
  }

  /**
   * Quem aplica a alteração do pedido desta loja AGORA — a MESMA regra do `alterar` (V74), para quem confere antes (o
   * robô, antes de mandar a conferência ao cliente): 'nuvem' (sem servidor ligado: a nuvem aplica), 'servidor' (servidor
   * ligado numa versão que aplica: vai como "pedida") ou 'servidor_antigo' (servidor numa versão que ainda não aplica:
   * o `alterar` recusa com `LOJA_COM_SERVIDOR`).
   */
  async quemAplicaAlteracao(
    tenantId: string,
    unidadeId: string | null,
    o: { trocaOTipo?: boolean; devolveNoPix?: boolean } = {},
  ): Promise<'nuvem' | 'servidor' | 'servidor_antigo'> {
    if (!(await edgeAtivo(this.db, tenantId, unidadeId))) return 'nuvem';
    // C9: a troca de tipo pede a versão que a conhece (a MESMA regra do `pedirAoServidorDaLoja`); a devolução no Pix (mig 557), a
    // dela.
    const minima = o.devolveNoPix ? VERSAO_QUE_DEVOLVE_NO_PIX : o.trocaOTipo ? VERSAO_QUE_TROCA_O_TIPO : VERSAO_QUE_APLICA_ALTERACAO;
    return versaoQueAplica(await this.versaoDoServidorDaLoja(tenantId, unidadeId), minima) ? 'servidor' : 'servidor_antigo';
  }

  /**
   * A trava do pedido enquanto o cliente altera (mig 517) segura o pedido NESTA loja? Sem servidor ligado: sim (a nuvem
   * recusa o "Pronto"/"Despachar"). Com servidor: só na versão que já conhece a trava (`VERSAO_MINIMA_DA_TRAVA`) — a mais
   * antiga deixaria o pedido sair, e o robô não pode prometer ao cliente que a cozinha segura. A mesma leitura da versão do
   * `quemAplicaAlteracao` (as duas fontes do "servidor ligado").
   */
  async travaValeNaLoja(tenantId: string, unidadeId: string | null): Promise<boolean> {
    if (!(await edgeAtivo(this.db, tenantId, unidadeId))) return true;
    const versao = await this.versaoDoServidorDaLoja(tenantId, unidadeId);
    return !!versao && compararVersao(versao, VERSAO_MINIMA_DA_TRAVA) >= 0;
  }

  /** Esta loja emite NFC-e pelo Regem agora? (CPF-5 — sem o serviço fiscal, não.) */
  async lojaEmiteNota(tenantId: string, unidadeId: string | null): Promise<boolean> {
    return this.fiscal ? this.fiscal.emiteNotaNaLoja(tenantId, unidadeId) : false;
  }

  /**
   * C14/E4, P1c — O CPF NA NOTA do pedido já feito, pedido pelo cliente ao atendente (CPF-1 a CPF-5 do
   * `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026; a regra sem banco em `cpf-na-nota.ts`):
   *  • o cadastro do cliente recebe o documento sempre (o próximo pedido já leva — como o checkout do cardápio);
   *  • a loja que não emite pelo Regem: o documento fica no pedido e a equipe é avisada (CPF-5 — quem avisa é quem chama);
   *  • a venda ainda sem nota: o documento fica no pedido e a nota que sair o leva (a emissão lê o pedido NAQUELA hora). A nota
   *    pode sair no meio (o aceite emite): confere de novo pela nota que vale depois de gravar;
   *  • a nota autorizada sem ele, até 30 minutos e com `trocarANota` (o ajuste da loja): cancela e emite de novo
   *    (`FiscalService.trocarNotaPeloCpf`); depois do prazo, fica como está (CPF-4); a SEFAZ recusou ou calou, a equipe;
   *  • a loja com o servidor ligado (V53): a nota é emitida lá e a cópia do pedido daqui é sobrescrita pela dele — nada se grava
   *    no pedido desta cópia; com nota pelo Regem, a troca fica com a equipe até a fase seguinte (a troca no servidor da loja).
   * Nunca troca a nota de pedido cancelado nem de canal que tem a própria nota (iFood, 99). Auditoria com o documento escondido.
   */
  async cpfNaNota(
    tenantId: string,
    pedidoId: string,
    dto: {
      documento: string;
      trocarANota: boolean;
      /** O atendente passou do limite de trocas dele: por quê. A nota que pediria a troca fica com a equipe. */
      passouDoTeto?: string | null;
      origem: 'robo' | 'equipe';
      atorId?: string | null;
    },
  ): Promise<CpfNaNota> {
    // O CNPJ com letras (alfanumérico) ainda não vai na NFC-e do Regem (`fiscal/cnpj-na-nfce.ts`): recusa com o motivo, antes de
    // gravar — tirar as letras viraria outro documento.
    if (documentoComLetras(dto?.documento))
      throw new BadRequestException({ statusCode: 400, code: 'CNPJ_COM_LETRAS', message: MOTIVO_NFCE_CNPJ_COM_LETRAS });
    const documento = soDigitos(dto?.documento);
    if (!documentoUtilizavel(documento))
      throw new BadRequestException({ statusCode: 400, code: 'DOCUMENTO_INVALIDO', message: 'CPF ou CNPJ inválido: confira os números.' });
    const ped = await this.carregar(tenantId, pedidoId);
    if (!podeAlterarNoCanal(ped.canal))
      throw new ConflictException({
        statusCode: 409,
        code: 'CANAL_SEM_ALTERACAO',
        message: `Pedido do ${ROTULO_DO_CANAL[String(ped.canal).toLowerCase()] ?? ped.canal}: a nota é com a plataforma.`,
      });
    if (ped.status === 'cancelado') throw new ConflictException({ statusCode: 409, code: 'PEDIDO_CANCELADO', message: 'O pedido foi cancelado: não tem nota.' });

    const escondido = documentoEscondido(documento);
    const base = { numero: ped.numero != null ? String(ped.numero) : null, escondido };
    if (ped.clienteId)
      await this.db.update(cliente).set({ cpf: documento }).where(and(eq(cliente.id, ped.clienteId), eq(cliente.tenantId, tenantId)));
    const gravarNoPedido = () =>
      this.db
        .update(pedidoExterno)
        .set({ documentoCliente: documento, updatedAt: new Date() })
        .where(and(eq(pedidoExterno.id, ped.id), eq(pedidoExterno.tenantId, tenantId)));
    const equipe = (motivo: MotivoDaEquipe, detalhe: string): CpfNaNota => ({ ...base, situacao: 'equipe', motivo, detalhe });

    const emite = this.fiscal ? await this.fiscal.emiteNotaNaLoja(tenantId, ped.unidadeId ?? null) : false;
    const comServidor = !ehServidorLocal() && (await edgeAtivo(this.db, tenantId, ped.unidadeId ?? null));
    let r: CpfNaNota;
    if (comServidor) {
      r = emite
        ? equipe('servidor', 'A nota é emitida pelo servidor da loja: até 30 minutos depois de emitida, cancele em Fiscal › Notas e emita de novo (o CPF já está no cadastro do cliente).')
        : { ...base, situacao: 'sem_nota_regem' };
    } else if (!emite || !this.fiscal) {
      await gravarNoPedido();
      r = { ...base, situacao: 'sem_nota_regem' };
    } else {
      const fiscal = this.fiscal;
      const notaDe = async (comandaId: string | null) => (comandaId ? fiscal.notaVigenteDaVenda(tenantId, comandaId) : null);
      const opts = { trocar: dto.trocarANota === true && !dto.passouDoTeto, agora: new Date() };
      let comandaId: string | null = ped.comandaId ?? null;
      let nota = await notaDe(comandaId);
      let passo = passoDaNota(nota, documento, opts);
      if (passo === 'gravar') {
        await gravarNoPedido();
        // A nota pode ter saído enquanto gravava (o aceite emite e lê o pedido): vale a que existe agora.
        comandaId = comandaId ?? (await this.carregar(tenantId, ped.id)).comandaId ?? null;
        nota = await notaDe(comandaId);
        passo = passoDaNota(nota, documento, { ...opts, agora: new Date() });
        if (passo === 'ja_estava') passo = 'gravar';
      }
      if (passo === 'gravar') r = { ...base, situacao: 'gravado' };
      else if (passo === 'ja_estava') {
        await gravarNoPedido();
        r = { ...base, situacao: 'ja_estava' };
      } else if (passo === 'prazo') r = { ...base, situacao: 'prazo', emitidaEm: (nota as any).emitidaEm.toISOString() };
      else {
        await gravarNoPedido();
        if (passo === 'andamento')
          r = equipe('nota_em_andamento', `A NFC-e nº ${nota!.numero} está ${nota!.status === 'contingencia' ? 'em contingência' : 'sem resposta da SEFAZ'}: confira em Fiscal › Notas antes de trocar.`);
        else if (passo === 'desligada' && dto.trocarANota === true && dto.passouDoTeto)
          r = equipe('troca_teto', `A nota não foi trocada (${dto.passouDoTeto}): até 30 minutos depois de emitida, cancele a NFC-e nº ${nota!.numero} em Fiscal › Notas e emita de novo.`);
        else if (passo === 'desligada')
          r = equipe('troca_desligada', `O atendente não troca a nota (ajuste desligado): até 30 minutos depois de emitida, cancele a NFC-e nº ${nota!.numero} em Fiscal › Notas e emita de novo.`);
        else {
          const t = await fiscal.trocarNotaPeloCpf(tenantId, dto.atorId ?? null, comandaId as string, nota!.id, { prazoMs: 20_000 });
          if (t.situacao === 'trocada')
            r = { ...base, situacao: 'trocada', cancelada: t.cancelada, nova: { numero: t.nova.numero, serie: t.nova.serie, qrcode: t.nova.qrcode } };
          else if (t.situacao === 'sem_nota_nova')
            r = equipe('sem_nota_nova', `A NFC-e nº ${t.cancelada.numero} foi cancelada e a nova não saiu (${t.motivo}): emita a nota de novo em Fiscal › Notas — a venda está sem nota.`);
          else if (t.semResposta)
            r = equipe('sefaz_sem_resposta', `A SEFAZ não respondeu ao cancelamento da NFC-e nº ${nota!.numero}: o sistema confere sozinho. Se ela ficar cancelada, emita a nota de novo em Fiscal › Notas.`);
          else r = equipe('sefaz_recusou', `A SEFAZ não cancelou a NFC-e nº ${nota!.numero} (${t.motivo}): a nota de antes continua valendo.`);
        }
      }
    }
    await this.auditoria
      ?.registrar({
        tenantId,
        unidadeId: ped.unidadeId ?? null,
        atorId: dto.atorId ?? null,
        atorPerfil: null,
        tipo: 'delivery',
        acao: 'cpf_na_nota',
        entidadeTipo: 'pedido_externo',
        entidadeId: ped.id,
        detalhe: {
          pedido: ped.numero ?? null,
          documento: escondido,
          situacao: r.situacao,
          ...(r.situacao === 'equipe' ? { motivo: r.motivo } : {}),
          ...(r.situacao === 'trocada' ? { notaCancelada: r.cancelada.numero, notaNova: r.nova.numero } : {}),
        },
        origem: dto.origem === 'robo' ? 'robo' : 'web',
      })
      .catch((e: any) => this.logger.warn(`auditoria do CPF na nota (pedido ${ped.id}): ${e?.message ?? e}`));
    return r;
  }

  /**
   * A versão do servidor desta loja que mandou sinal nos últimos minutos (o mesmo prazo do "servidor ligado"). Lê as DUAS
   * fontes do `edgeAtivo` (ERR-626): o estado AO VIVO (`edge_status`, uma linha por servidor, a cada batida) e o histórico
   * (`edge_heartbeat`). Antes lia só o histórico — que desde a mig 264 é AMOSTRADO a cada 30 min: em ~27 de cada 30 minutos a
   * versão vinha nula com o servidor ligado, a loja virava "servidor antigo" e o robô respondia "a mudança é feita pela
   * equipe" (e a tela da nuvem recusava alterar o pedido). Cada fonte à parte: a que não tem a coluna não derruba a outra.
   */
  private async versaoDoServidorDaLoja(tenantId: string, unidadeId: string | null): Promise<string | null> {
    const ler = async (tabela: 'edge_status' | 'edge_heartbeat'): Promise<{ versao: string; recebido_em: unknown } | null> => {
      try {
        const r: any = await this.db.execute(sql`
          select versao, recebido_em from ${sql.raw(tabela)}
           where tenant_id = ${tenantId} and versao is not null
             and recebido_em >= now() - make_interval(mins => ${EDGE_JANELA_MIN})
             ${unidadeId ? sql`and (unidade_id = ${unidadeId} or unidade_id is null)` : sql``}
           order by recebido_em desc limit 1`);
        return (r.rows ?? r)[0] ?? null;
      } catch (e: any) {
        if (e?.code === '42P01' || e?.code === '42703') return null; // banco sem a telemetria da frota
        throw e;
      }
    };
    const [vivo, historico] = await Promise.all([ler('edge_status'), ler('edge_heartbeat')]);
    const maisNova = [vivo, historico]
      .filter((x): x is { versao: string; recebido_em: unknown } => !!x)
      .sort((a, b) => new Date(String(b.recebido_em)).getTime() - new Date(String(a.recebido_em)).getTime())[0];
    return maisNova?.versao ?? null;
  }

  /**
   * O servidor da loja aplica a alteração que a nuvem pediu (`EdgeAlteracoesProcessor`): pelo mesmo `alterar` da equipe,
   * com o id da pedida. Recusa (a mesma regra da equipe, ou chegou depois da validade) → "recusada" com o motivo; falha de
   * infraestrutura → tenta de novo no próximo ciclo, até vencer. Só este servidor decide.
   */
  async aplicarAlteracaoPedida(a: { id: string; tenantId: string; pedidoId: string; porId: string | null; porNome: string | null; origem: string; pedido: unknown; pedidoDoCliente: string | null; createdAt: Date | string }) {
    const recusar = async (motivo: string) => {
      await this.db
        .update(pedidoAlteracao)
        .set({ situacao: 'recusada', motivo: motivo.slice(0, 300), updatedAt: new Date() })
        .where(and(eq(pedidoAlteracao.id, a.id), eq(pedidoAlteracao.situacao, 'pedida')));
      this.logger.warn(`alteração ${a.id} do pedido ${a.pedidoId} recusada: ${motivo}`);
      return { aplicada: false, motivo };
    };
    if (pedidaVencida(a.createdAt))
      return recusar(`Chegou ao servidor da loja depois de ${VALIDADE_DA_PEDIDA_MIN} minutos: faça a alteração de novo.`);
    const p: any = a.pedido ?? {};
    try {
      await this.alterar(
        { tenantId: a.tenantId, colaboradorId: a.porId as string, nome: a.porNome },
        a.pedidoId,
        {
          idAlteracao: a.id,
          adicionar: Array.isArray(p.adicionar) ? p.adicionar : [],
          remover: Array.isArray(p.remover) ? p.remover : [],
          endereco: p.endereco && typeof p.endereco === 'object' ? p.endereco : undefined,
          // C9: a troca de tipo que a nuvem pediu (o `alterar` confere o valor).
          ...(p.tipo !== undefined ? { tipo: p.tipo } : {}),
          ...(p.observacao !== undefined ? { observacao: p.observacao } : {}),
          // C14: a forma na porta que a nuvem pediu (o `alterar` confere tudo de novo, com o pedido travado aqui).
          ...(p.pagamento && typeof p.pagamento === 'object' ? { pagamento: p.pagamento } : {}),
          ...('trocoPara' in p ? { trocoPara: p.trocoPara } : {}),
          origem: a.origem === 'robo' ? 'robo' : 'equipe',
          pedidoDoCliente: a.pedidoDoCliente,
        },
        // A pedida do ROBÔ leva o preço do cardápio que o cliente conferiu (a da equipe, não: a conta é a da loja); a do
        // caso "endereço depois que saiu" (Atendimento) leva a taxa que a equipe escolheu entre as duas que o Regem
        // calculou e o "depois que saiu" — as duas marcas só nascem no `alterar` da nuvem, por chamada interna.
        {
          aplicandoPedida: true,
          precoInformado: a.origem === 'robo' || p.precoInformado === true,
          // O Pix do adicional que o cliente pagou (mig 373): só na pedida do robô.
          pagoNaHora: a.origem === 'robo' && Number(p.pagoNaHora) > 0 ? Number(p.pagoNaHora) : null,
          // Mig 557: o valor da devolução que o cliente (ou a equipe) conferiu — o `alterar` refaz a conta aqui, com o pedido
          // travado, e recusa se não bater.
          devolverNoPix: Number(p.devolverNoPix) > 0 ? Number(p.devolverNoPix) : null,
          contatoDaDevolucao: p.contatoDaDevolucao && typeof p.contatoDaDevolucao === 'object' ? p.contatoDaDevolucao : null,
          depoisQueSaiu: p.depoisQueSaiu === true,
          chamadoId: typeof p.chamadoId === 'string' ? p.chamadoId : null,
        },
      );
      void this.flash.flashPedidos([a.pedidoId]); // o pedido alterado sobe já; a decisão sobe no ciclo
      return { aplicada: true, motivo: null };
    } catch (e: any) {
      if (e instanceof HttpException) {
        const resp: any = e.getResponse();
        const motivo = typeof resp === 'string' ? resp : Array.isArray(resp?.message) ? resp.message.join(' ') : resp?.message ?? e.message;
        return recusar(String(motivo));
      }
      this.logger.warn(`alteração ${a.id} do pedido ${a.pedidoId}: falhou agora, tento no próximo ciclo (${e?.message ?? e})`);
      return { aplicada: false, motivo: null };
    }
  }

  /**
   * EP-9 (mig 557 — `mockups/regem-estorno-parcial-pix.html`, "A equipe também tira e devolve"): a prévia do diálogo da equipe
   * para os itens marcados — o MESMO valor do atendente (`devolucaoDaSaida` sobre a base lida agora, V74). `aplica: false` = a
   * devolução automática não vale para este pedido (não pago no Pix online, o ajuste desligado — EP-10, o padrão —, ou o que
   * sai não tem valor): a tela salva como sempre e quem decide é a gravação — o pedido pago que mudaria de valor é recusado
   * (PAGO_ONLINE, decisão 4A); o que não muda o total passa. `ok: false` = vale, mas não para estes itens: o motivo e o caminho
   * que o servidor aceita (`textoDaEquipeSemDevolucao` — cancelar e refazer; nunca "salvar sem devolver", ERR-1473). A gravação
   * refaz a conta com o pedido travado (`alterar`).
   */
  async previaDaDevolucaoPelaEquipe(tenantId: string, id: string, remover: string[]) {
    const ped: any = await this.carregar(tenantId, id);
    if (!pagoAntes(ped) || !pagoNoPixOnline(ped)) return { aplica: false as const };
    const [ligado, quem] = await Promise.all([
      devolveItemNoPix(this.db, tenantId),
      this.quemAplicaAlteracao(tenantId, ped.unidadeId ?? null, { devolveNoPix: true }),
    ]);
    if (!ligado) return { aplica: false as const };
    const ids = [...new Set(remover.filter((x) => typeof x === 'string' && UUID_ALTERACAO.test(x)))];
    if (!ids.length || ids.length !== remover.length) throw new BadRequestException('Marque os itens a tirar.');
    if (!ped.comandaId) throw new BadRequestException('Pedido sem venda vinculada.');
    const linhas: any[] = await this.db
      .select({ precoUnitario: comandaItem.precoUnitario, quantidade: comandaItem.quantidade })
      .from(comandaItem)
      .where(and(eq(comandaItem.tenantId, tenantId), eq(comandaItem.comandaId, ped.comandaId), inArray(comandaItem.id, ids)));
    if (linhas.length !== ids.length) throw new BadRequestException('Um dos itens a tirar não é deste pedido (a lista mudou — abra o pedido de novo).');
    // O valor cheio do que sai, item a item como a gravação (`valorDe` do `alterar`: preço × quantidade, em centavos).
    const removidoCent = linhas.reduce((s, it) => s + Math.round(Number(it.precoUnitario) * Number(it.quantidade) * 100), 0);
    // Nada a devolver (o item de R$ 0,00): o total não muda e a gravação aceita como sempre (ERR-1473 — antes o motivo
    // `devolucao_sem_valor` parava a tela, que só tinha o "Salvar sem devolver" para seguir).
    if (!(removidoCent > 0)) return { aplica: false as const };
    const comNota = await this.temNotaFiscal(this.db, tenantId, ped.comandaId);
    const base = await lerBaseDaDevolucao(this.db, ped, { ligado, temNota: comNota, lojaSemVersao: quem === 'servidor_antigo' });
    const r = devolucaoDaSaida(base, ped.displayId ?? null, removidoCent);
    if (!r.ok) return { aplica: true as const, ok: false as const, motivo: r.motivo.motivo, mensagem: textoDaEquipeSemDevolucao(r.motivo.motivo) };
    return {
      aplica: true as const,
      ok: true as const,
      valor: r.valorCent / 100,
      desconto: r.descontoCent / 100,
      provedor: base.provedor,
      // O total cai pelo que VOLTA (o desconto do item fica com a loja junto com ele) — `valoresComDevolucao`.
      totalDepois: Math.round(Number(ped.total) * 100 - r.valorCent) / 100,
    };
  }

  /**
   * EP-9: a equipe tira o item e devolve no Pix — a senha do gerente (o portão do cancelamento) e depois a MESMA alteração do
   * atendente, com o valor que o diálogo mostrou (`devolverNoPix`): a gravação confere centavo a centavo (409 se mudou).
   */
  async alterarComDevolucaoPelaEquipe(
    user: Pick<AuthUser, 'tenantId' | 'colaboradorId'> & Partial<Pick<AuthUser, 'nome' | 'categoria'>>,
    id: string,
    dto: { idAlteracao?: string | null; remover: string[]; devolverNoPix: number; senha?: string },
  ) {
    const valor = Number(dto.devolverNoPix);
    if (!Number.isFinite(valor) || !(valor > 0)) throw new BadRequestException('Informe o valor a devolver que o diálogo mostrou.');
    if (!Array.isArray(dto.remover) || !dto.remover.length) throw new BadRequestException('Marque os itens a tirar.');
    const autorizou = await this.autorizarPorSenha(user.tenantId, dto.senha, user.colaboradorId);
    const r: any = await this.alterar(
      user,
      id,
      { idAlteracao: dto.idAlteracao ?? null, remover: dto.remover, adicionar: [], origem: 'equipe' },
      { devolverNoPix: valor },
    );
    // Quem autorizou fica na auditoria (a repetição do mesmo "Tirar e devolver" não registra de novo).
    if (!r?.repetida)
      await this.auditoria
        ?.registrar({
          tenantId: user.tenantId,
          unidadeId: r?.unidadeId ?? null,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'delivery',
          acao: 'tirou_item_e_devolve_no_pix',
          entidadeTipo: 'pedido_externo',
          entidadeId: id,
          detalhe: { itens: dto.remover.length, devolver: valor, autorizouId: autorizou.id, autorizouNome: autorizou.nome, pedida: !!r?.pedida },
          origem: 'web',
        })
        .catch(() => undefined);
    return r;
  }

  /**
   * O histórico das alterações do pedido para a gaveta do painel (mig 362): a mais nova primeiro, com o nome das
   * impressoras das vias que saíram e se a cozinha já tocou em "Visto" (todos os cartões alterados da venda).
   */
  async alteracoesDoPedido(tenantId: string, pedidoId: string) {
    const ped = await this.carregar(tenantId, pedidoId);
    const alteracoes = await this.db
      .select()
      .from(pedidoAlteracao)
      .where(and(eq(pedidoAlteracao.tenantId, tenantId), eq(pedidoAlteracao.pedidoId, pedidoId)))
      .orderBy(desc(pedidoAlteracao.createdAt))
      .limit(20);
    const ids = [...new Set(alteracoes.flatMap((a) => ((a.vias as any[]) ?? []).map((v) => v?.impressora)).filter((x) => UUID_ALTERACAO.test(String(x))))];
    const nomes = ids.length
      ? await this.db
          .select({ id: equipamento.id, nome: equipamento.nome })
          .from(equipamento)
          .where(and(eq(equipamento.tenantId, tenantId), inArray(equipamento.id, ids)))
      : [];
    let cozinha: { pendente: boolean; vistoEm: string | null; vistoPor: string | null } = { pendente: false, vistoEm: null, vistoPor: null };
    if (ped.comandaId) {
      const r: any = await this.db.execute(sql`
        select bool_or(alterado_em is not null and not ${sql.raw(sqlVistoCobreAlteracao('producao_pedido', 'producao_pedido.alterado_em'))}) as pendente,
               max(visto_em) as visto_em,
               (array_agg(visto_por order by visto_em desc nulls last))[1] as visto_por
          from producao_pedido
         where tenant_id = ${tenantId} and comanda_id = ${ped.comandaId} and alterado_em is not null and status <> 'cancelado'`);
      const x = (r.rows ?? r)[0] ?? {};
      cozinha = { pendente: !!x.pendente, vistoEm: x.visto_em ? new Date(x.visto_em).toISOString() : null, vistoPor: x.visto_por ?? null };
    }
    // A "pedida" que passou da validade: a tela diz "a loja não respondeu" — a regra é a do servidor (V80).
    const comPrazo = alteracoes.map((a) => ({ ...a, vencida: a.situacao === 'pedida' && pedidaVencida(a.createdAt) }));
    return {
      alteracoes: comPrazo,
      impressoras: Object.fromEntries(nomes.map((n) => [n.id, n.nome])),
      cozinha,
      devolucoes: await this.devolucoesDasAlteracoes(tenantId, alteracoes),
    };
  }

  /**
   * Mig 557: a situação de cada devolução no Pix das alterações (o "Devolver R$ X no Pix" do painel — feita, em processamento,
   * pedida ao banco, não saiu). A fila mora só na NUVEM: no servidor da loja (ou se a leitura falhar) volta `null` e a tela diz
   * que não leu (V37) — nunca "pendente" sem ter lido.
   */
  private async devolucoesDasAlteracoes(
    tenantId: string,
    alteracoes: { id: string; depois: unknown }[],
  ): Promise<Record<string, { situacao: string; devolvido: number | null; feitoEm: string | null }> | null> {
    const ids = alteracoes.filter((a) => Number((a.depois as any)?.devolucaoPix?.valor) > 0).map((a) => a.id);
    if (!ids.length) return {};
    if (ehServidorLocal()) return null;
    try {
      const r: any = await this.db.execute(sql`
        select id, situacao, estorno_id, devolvido, feito_em from pedido_devolucao_pix
         where tenant_id = ${tenantId}::uuid and id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
      const out: Record<string, { situacao: string; devolvido: number | null; feitoEm: string | null }> = {};
      for (const x of (r.rows ?? r) as any[])
        out[String(x.id)] = {
          // A pendente com protocolo está no banco (o gateway disse "em processamento").
          situacao: x.situacao === 'pendente' && x.estorno_id ? 'processando' : String(x.situacao),
          devolvido: x.devolvido != null ? Number(x.devolvido) : null,
          feitoEm: x.feito_em ? new Date(x.feito_em).toISOString() : null,
        };
      // A alteração aplicada pelo servidor da loja ainda não subiu para a fila: "na fila" (a rotina a põe na próxima volta). O
      // pedido cancelado antes disso tem o estorno do cancelamento, que devolve o resto inteiro: "no cancelamento".
      if (ids.some((id) => !out[id])) {
        const c: any = await this.db.execute(sql`
          select 1 from pedido_estorno e join pedido_alteracao a on a.pedido_id = e.pedido_id and a.tenant_id = e.tenant_id
           where a.tenant_id = ${tenantId}::uuid and a.id = ${ids[0]}::uuid limit 1`);
        const noCancelamento = ((c.rows ?? c) as any[]).length > 0;
        for (const id of ids) if (!out[id]) out[id] = { situacao: noCancelamento ? 'no_cancelamento' : 'na_fila', devolvido: null, feitoEm: null };
      }
      return out;
    } catch (e: any) {
      this.logger.warn(`pedido: as devoluções do Pix não foram lidas (${e?.message ?? e})`);
      return null;
    }
  }

  /** A alteração com este id já entrou? (a mesma mandada duas vezes devolve a primeira) */
  private async alteracaoJaFeita(tenantId: string, idAlteracao: string) {
    const [a] = await this.db
      .select()
      .from(pedidoAlteracao)
      .where(and(eq(pedidoAlteracao.tenantId, tenantId), eq(pedidoAlteracao.id, idAlteracao)));
    return a ?? null;
  }

  private async nomeDoColaborador(id: string): Promise<string | null> {
    const [c] = await this.db.select({ nome: colaborador.nome }).from(colaborador).where(eq(colaborador.id, id));
    return c?.nome ?? null;
  }

  /**
   * A venda tem nota fiscal emitida, enviada ou em contingência? (banco sem a tabela fiscal: não tem) Pública: o robô
   * confere pela MESMA regra antes de mandar a conferência da mudança ao cliente (V74).
   */
  async temNotaFiscal(q: any, tenantId: string, comandaId: string): Promise<boolean> {
    try {
      const r: any = await q.execute(sql`
        select 1 from nota_fiscal
         where tenant_id = ${tenantId} and comanda_id = ${comandaId} and status in ('autorizada', 'contingencia', 'pendente')
         limit 1`);
      return (r.rows ?? r).length > 0;
    } catch (e: any) {
      if (e?.code === '42P01') return false;
      throw e;
    }
  }

  /** O recado do cliente do chat do iFood e da 99 à cozinha (CH-9): a porta de quem não conhece a produção (a ponte, o robô). */
  recadoNaCozinha(o: RecadoParaACozinha): Promise<RecadoNaCozinha> {
    return this.producao.recadoDoClienteNaCozinha(o);
  }

  /**
   * As vias "PEDIDO ALTERADO" (decisão 5A): cada impressora que já imprimiu o pedido recebe de novo a via DELA, inteira e
   * atualizada, com o destaque e o que mudou. A cozinha só quando um cartão dela mudou (`mudouCozinha` — a lata que não
   * vai para a produção não chama a cozinha), e também a impressora que agora tem item novo; o caixa e o entregador
   * sempre (o valor, o troco ou o endereço mudou) — sem via anterior, pela regra de sempre. Devolve as que saíram.
   * `paraPapel` (21/12/2026): na troca retirada ↔ entrega, os itens que nenhum KDS do canal novo recebe — a impressora que
   * passa a fazê-los recebe a via, mesmo sem mudança de item (a via completa já tinha todos eles).
   */
  private async imprimirViasDaAlteracao(
    tenantId: string,
    ped: any,
    m: Mudanca,
    novos: Set<string>,
    agora: Date,
    mudouCozinha: boolean,
    paraPapel: Set<string> = new Set(),
  ): Promise<{ impressora: string; via: string }[]> {
    const comandaId = ped.comandaId as string;
    const hora = horaNoFuso(agora);
    // A impressora que FALHOU a via original não recebe a alteração (IMP-R1-30 da auditoria da Impressão, 28/11/2026, regra 5A
    // do mockup: "cada impressora que já imprimiu"): antes o histórico com A = impresso e B = erro mandava a via nova a A e B.
    // A que ainda vai imprimir (pendente, enviando) continua — a via antiga ainda sai lá. Sem nenhuma, vale a regra de sempre.
    // Rodada 4 (IMP-R1-30): também fora a que o operador DESCARTOU na fila antiga (`destinos-da-alteracao.ts`).
    const antes = await destinosDaAlteracao(this.db, tenantId, comandaId, agora);
    const saiu: { impressora: string; via: string }[] = [];
    const junto: (typeof impressaoJob.$inferInsert)[] = [];
    const mudouItem = mudaACozinha(m);
    if (mudouCozinha && (mudouItem || paraPapel.size)) {
      const jaImprimiu = new Set(antes.filter((x) => x.via === 'producao').map((x) => x.equipamento));
      const destaque = linhasDoAlteradoNaCozinha(m, hora);
      const vias = await this.producao.viasDaAlteracao(tenantId, comandaId, { alterado: destaque, novos: new Set([...novos, ...paraPapel]) });
      // As vias da cozinha entram JUNTAS, numa gravação só (IMP-R1-31 da auditoria da Impressão, rodada 2): antes uma falha
      // na segunda deixava a primeira gravada — metade da cozinha com o pedido alterado e a outra metade com o antigo.
      const daCozinha: (typeof impressaoJob.$inferInsert)[] = [];
      for (const v of vias) {
        if (mudouItem ? !jaImprimiu.has(v.equipamentoId) && !v.temNovo : v.completa || !v.temNovo) continue;
        daCozinha.push({ tenantId, unidadeId: ped.unidadeId ?? null, equipamentoId: v.equipamentoId, comandaId, via: 'producao', conteudo: v.conteudo });
      }
      // A impressora que imprimiu o pedido e agora não tem nada dele (tudo o que era dela saiu): recebe o destaque com o
      // que mudou — quem estava fazendo precisa saber que parou.
      for (const equipamentoId of mudouItem ? jaImprimiu : []) {
        if (vias.some((v) => v.equipamentoId === equipamentoId)) continue;
        daCozinha.push({
          tenantId,
          unidadeId: ped.unidadeId ?? null,
          equipamentoId,
          comandaId,
          via: 'producao',
          conteudo: `${destaque}@CBD PEDIDO ${ped.numero ?? ''}\n@C Nada deste pedido para esta impressora agora.`,
        });
      }
      junto.push(...daCozinha); // IMP-R1-31 (rodada 4): grava junto com a via do caixa (`gravarJuntoComOCaixa`)
    }
    const cabecalho = linhasDoAlteradoNoEntregador(m, hora);
    const qrData = await this.qrDespacho(tenantId, ped).catch(() => null);
    // O caixa e o entregador que já imprimiram recebem a via nova NUMA gravação só (IMP-R1-31, auditoria da Impressão, rodada 3):
    // antes uma chamada por impressora — a falha da 2ª deixava só o caixa com o endereço novo e o entregador com o antigo. Sem
    // nenhuma anterior, a regra de sempre (que também grava todas de uma vez).
    // C9 (RE-6): o pedido que trocou de tipo troca também de documento (a via da retirada × a do delivery): a via nova sai
    // pela regra de sempre do documento NOVO — a impressora de quem leva —, não nas que imprimiram o documento de antes.
    const doCaixa = m.tipo ? [] : [...new Set(antes.filter((x) => x.via === 'cliente').map((x) => x.equipamento))];
    const res = await this.vendas.materializarCupomCaixa(tenantId, comandaId, qrData, this.documentoDoPedido(ped), {
      cabecalho, novos, alvo: doCaixa.length ? doCaixa : null, junto,
    });
    saiu.push(...(await gravarJuntoComOCaixa(this.db, impressaoJob, junto, res)));
    if ((res?.enfileirados ?? 0) > 0) {
      // As que entraram de fato (a que saiu de uso fica de fora); sem a lista (servidor que não a devolve), as pedidas.
      const entraram: string[] = (res as any)?.equipamentos ?? doCaixa;
      if (doCaixa.length) for (const alvo of entraram) saiu.push({ impressora: alvo, via: 'cliente' });
      else saiu.push({ impressora: 'regra', via: 'cliente' });
    }
    return saiu;
  }

  // Itens reais da comanda (com id) — para o editor de "Alterar".
  async itensComanda(tenantId: string, id: string) {
    const ped = await this.carregar(tenantId, id);
    if (!ped.comandaId) return [];
    return this.vendas.itensDoPedidoNaTela(tenantId, ped.comandaId);
  }

  /**
   * Os itens do pedido com as PARTES de cada um, para a lista "O que se perdeu?" do cancelamento (pedido do dono, 06/12/2026: o
   * trio inteiro ou só a batata). Pedido que não virou venda: nada a perder.
   */
  async partesDaPerda(tenantId: string, id: string) {
    const ped = await this.carregar(tenantId, id);
    if (!ped.comandaId) return [];
    return this.vendas.partesDaPerda(tenantId, ped.comandaId);
  }

  async reimprimir(tenantId: string, atorId: string, id: string, alvoPreferido?: string | null, terminalId?: string | null) {
    const ped = await this.carregar(tenantId, id);
    if (!ped.comandaId)
      throw new BadRequestException('Pedido ainda não aceito (sem via para imprimir).');
    // Passa o MESMO QR de despacho da 1ª via ({base}/e/{token}) — senão a reimpressão sai
    // sem o QR e o entregador não tem o que escanear (bug relatado 01/09).
    const qrData = await this.qrDespacho(tenantId, ped);
    // Sai num lugar só: a impressora escolhida, a do PC que pediu ou onde saiu antes (ERR-247).
    return this.vendas.reimprimirViasExterno(tenantId, atorId, ped.comandaId, alvoPreferido, qrData, terminalId);
  }

  // ===== Integrações (credenciais de apps externos) =====
  // Delivery/marketplaces + integração + gateways de PIX (mercadopago/pagseguro/rede no fim).
  private static readonly CANAIS_INTEGRACAO = ['ifood', '99food', 'cardapio_web', 'rappi', 'anotaai', 'keeta', 'n8n', 'mercadopago', 'pagseguro', CANAL_REDE];
  // Gateways de PIX do cardápio online, na ordem em que aparecem; o primário é escolhido entre os configurados.
  private static readonly GATEWAYS_PIX = ['mercadopago', 'pagseguro', CANAL_REDE] as const;

  // Avisa o webhook (n8n) quando o pedido muda de status. Fire-and-forget:
  // nunca quebra o fluxo do pedido. Assina o corpo com HMAC-SHA256 (X-Regem-Signature).
  // AVISO DE STATUS ao cliente — ponto de entrada. É chamado em segundo plano
  // (`void this.dispararWebhook(...)`) e por isso NUNCA pode rejeitar: reproduzido (set/2026)
  // que uma rejeição aqui derrubava a API do servidor local inteira a cada mudança de status.
  //  • NUVEM: envia (enviarAvisoStatus).
  //  • SERVIDOR LOCAL: pede à NUVEM que envie (encaminharAvisoParaNuvem). A loja não tem o que o
  //    aviso precisa: a tabela `integracao` (URL + segredo do n8n da loja) não sincroniza, e o
  //    WhatsApp oficial depende do histórico de conversas e dos modelos, que só existem na nuvem.
  /** Quando o preparo do pedido agendado começa (mig 455, G3): o horário menos o tempo de entrega/retirada da loja. */
  private async comecaDoAgendado(tenantId: string, ped: any): Promise<Date> {
    const tempos: any = await this.db
      .execute(sql`select tempo_entrega_min as "tempoEntregaMin", tempo_retirada_min as "tempoRetiradaMin" from cardapio_config
                    where tenant_id = ${tenantId}::uuid
                    order by (unidade_id is not distinct from ${ped.unidadeId ?? null}::uuid) desc, (unidade_id is null) desc limit 1`)
      .then((x: any) => (x?.rows ?? x)?.[0] ?? {})
      .catch(() => ({}));
    return inicioDoPreparo(new Date(ped.agendamento), preparoDoTipo(tempos, ped.tipo));
  }

  /**
   * O "em produção" do pedido agendado, na hora do preparo (mig 455 — `AvisoAgendadoProcessor`, que já gravou a marca
   * de "já avisei"): o mesmo aviso de status de sempre, pelo mesmo caminho (só o cardápio próprio; a nuvem manda).
   */
  /**
   * "Horário mudou" do pedido agendado (mig 455, G6): na hora, por quem mudou (o cliente, o atendente virtual ou a loja).
   * O texto traz o horário novo e o começo do preparo.
   */
  async avisarHorarioDoAgendado(tenantId: string, id: string): Promise<void> {
    const ped: any = await this.carregar(tenantId, id).catch(() => null);
    if (!ped || !['novo', 'confirmado'].includes(ped.status)) return;
    const comeca = await this.comecaDoAgendado(tenantId, ped);
    await this.dispararWebhook(tenantId, { ...ped, agendadoComeca: comeca.toISOString() }, 'agendado_horario');
  }

  async avisarAgendadoEmPreparo(tenantId: string, id: string): Promise<void> {
    const ped = await this.carregar(tenantId, id).catch(() => null);
    if (!ped || ped.status !== 'confirmado') return;
    await this.dispararWebhook(tenantId, ped);
  }

  private async dispararWebhook(tenantId: string, ped: any, evento = 'status', opcoes: { soNoCardapio?: boolean } = {}) {
    try {
      // O AVISO DE STATUS ao cliente (WhatsApp pelo bot Regem) é SÓ para o Cardápio Regem.
      // Marketplace/integrado (Anota Aí, iFood, Cardápio Web…) notificam o próprio cliente —
      // não devem receber o status do Regem (nem o código de entrega, que é feature nossa).
      // O status-back para o canal (statusBackAnotaAi/CW/Food99) é chamado à parte e segue.
      if (DeliveryService.grupoCanal(ped.canal) !== 'regem') return;
      if (ehServidorLocal()) {
        // `soNoCardapio` (o pedido do atendente, já avisado pelo resumo): a notificação do cardápio online é só da nuvem — a
        // loja não pede nada a ela (pedir mandaria o WhatsApp que o resumo já fez).
        if (opcoes.soNoCardapio) return;
        await this.encaminharAvisoParaNuvem(tenantId, ped, evento);
        return;
      }
      await this.enviarAvisoStatus(tenantId, ped, evento, opcoes);
    } catch (e: any) {
      this.logger.warn(`[aviso-status] pedido ${ped?.id ?? '?'} evento=${evento}: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
    }
  }

  // SERVIDOR LOCAL → NUVEM. Tentativas espaçadas (0 s, 5 s, 20 s, 60 s, 120 s): cobre a nuvem fora
  // do ar por pouco tempo e o pedido criado na loja que ainda não subiu pelo sync (a nuvem responde
  // 409 até ele chegar — ela só aceita aviso de pedido que conhece). Esgotadas as tentativas, envia
  // pelo n8n direto da loja quando dá (provedor gratuito com URL global); senão registra que o
  // cliente ficou sem este aviso.
  /** Registro (mig 305) de um AVISO AO CLIENTE na linha do tempo do pedido. Nunca lança. */
  private registrarAviso(
    tenantId: string,
    pedidoId: unknown,
    destino: 'cliente_whatsapp' | 'cliente_cardapio' | 'nuvem',
    acao: string,
    resultado: 'enviado' | 'falhou' | 'nao_enviado',
    motivo?: string | null,
    httpStatus?: number | null,
  ): void {
    const id = String(pedidoId ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return;
    void gravarEnvio(this.db, { tenantId, pedidoId: id, destino, acao: acao.slice(0, 60), resultado, motivo: motivo ?? null, httpStatus: httpStatus ?? null });
  }

  /** O nome do aviso para o registro: o evento do modelo (saiu_entrega…) ou o evento cru. */
  private static acaoDoAviso(ped: any, evento: string): string {
    if (evento === EVENTO_CODIGO) return EVENTO_CODIGO; // não é aviso de status (senão saía como "confirmado")
    const final = evento === 'status' && ped?.status === 'cancelado' ? 'cancelado' : evento;
    return DeliveryService.eventoDeStatus(ped?.status, ped?.tipo, final) ?? (final === 'status' ? `status_${ped?.status ?? ''}` : final);
  }

  private async encaminharAvisoParaNuvem(tenantId: string, ped: any, evento: string) {
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    const corpo = JSON.stringify({
      pedidoId: ped.id,
      evento,
      // O que MUDOU na loja e talvez ainda não tenha subido pelo sync.
      status: ped.status,
      entregadorNome: ped.entregadorNome ?? null,
      motivoCancelamento: ped.motivoCancelamento ?? null,
      // A vez do cliente (07/12/2026): a loja vê os pedidos dela na hora — diz se este "saiu" espera outra entrega antes.
      ...(await this.aguardaAVezNaLoja(tenantId, ped, evento)),
    });
    const esperas = [0, 5_000, 20_000, 60_000, 120_000];
    let ultimo = 'sem CLOUD_API/SYNC_TOKEN no servidor local';
    if (nuvem && token) {
      for (const ms of esperas) {
        if (ms) await new Promise((r) => setTimeout(r, ms));
        try {
          const res = await fetch(`${nuvem}/delivery/aviso-da-loja`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-sync-token': token },
            body: corpo,
            signal: AbortSignal.timeout(15_000),
          });
          if (res.ok) {
            // A nuvem diz quando o aviso NÃO saiu de lá (ex.: a loja não tem robô de WhatsApp) — fica o motivo.
            const j: any = await res.json().catch(() => null);
            // O código de entrega foi DENTRO do aviso de pedido aceito (um aviso só, 05/12/2026): o registro é o daquele aviso.
            if (j?.junto) return;
            if (j?.resultado === 'nao_enviado') {
              this.registrarAviso(tenantId, ped.id, 'nuvem', DeliveryService.acaoDoAviso(ped, evento), 'nao_enviado', j?.motivo ? String(j.motivo).slice(0, 200) : null, res.status);
              return;
            }
            // Repetido já na 1ª tentativa: este aviso tinha saído antes e a nuvem não mandou outro. (Repetido depois de uma tentativa
            // sem resposta é ESTE aviso, que chegou lá e a resposta se perdeu: saiu.)
            if (j?.repetido && !ms) {
              this.registrarAviso(tenantId, ped.id, 'nuvem', DeliveryService.acaoDoAviso(ped, evento), 'nao_enviado', 'este mesmo aviso já tinha saído há menos de 10 minutos', res.status);
              return;
            }
            this.registrarAviso(tenantId, ped.id, 'nuvem', DeliveryService.acaoDoAviso(ped, evento), 'enviado', null, res.status);
            return;
          }
          ultimo = `HTTP ${res.status}`;
          if (res.status !== 409 && res.status < 500) break; // recusa definitiva: não insiste
        } catch (e: any) {
          ultimo = e?.cause?.code ?? e?.message ?? String(e);
        }
      }
    }
    this.registrarAviso(tenantId, ped.id, 'nuvem', DeliveryService.acaoDoAviso(ped, evento), 'falhou', `a nuvem não enviou o aviso (${ultimo})`);
    this.logger.warn(`[aviso-status] nuvem não enviou o aviso do pedido ${ped.id} (${ultimo}) — tentando pela loja`);
    await this.enviarPelaLojaSemANuvem(tenantId, ped, evento);
  }

  /**
   * A VEZ DO CLIENTE no aviso que a loja pede à nuvem (07/12/2026, `vez-do-cliente.ts`): o "saiu" da entrega do entregador da loja
   * leva `aguardaAVez` (há outra entrega dele antes desta, ainda na rua). A loja tem os pedidos dela na hora; a nuvem pode ainda não
   * ter recebido o despacho de antes pelo sync. Não deu para ler: não manda nada (a nuvem decide pelo que ela tem).
   */
  private async aguardaAVezNaLoja(tenantId: string, ped: any, evento: string): Promise<{ aguardaAVez?: boolean }> {
    if (evento !== 'status' || ped?.status !== 'despachado' || ped?.tipo === 'retirada') return {};
    if (modoEntrega({ tipo: ped.tipo, canal: ped.canal, raw: ped.raw }) === 'logistica_canal') return {};
    try {
      return { aguardaAVez: !(await estaNaVez(this.db, tenantId, String(ped.id))) };
    } catch (e: any) {
      this.logger.warn(`[aviso-status] pedido ${ped?.id ?? '?'}: a vez do cliente não foi lida na loja — a nuvem decide (${e?.message ?? e})`);
      return {};
    }
  }

  /** A nuvem não atendeu: o que dá para mandar daqui (o n8n da loja), ou o registro de que o cliente ficou sem o aviso. */
  private async enviarPelaLojaSemANuvem(tenantId: string, ped: any, evento: string): Promise<void> {
    // O "entregador sem contato" só sai pela nuvem: pela loja, o caminho do status reenviaria o "saiu para entrega".
    if (evento === 'sem_contato') return;
    if (evento === EVENTO_CODIGO) {
      const codigo = DeliveryService.avisoDoCodigo(ped);
      if (codigo) await this.notificarN8n(tenantId, codigo); // sem robô na loja, fica registrado "não enviado"
      return;
    }
    await this.enviarAvisoStatus(tenantId, ped, evento);
  }

  /**
   * O aviso do CÓDIGO DE ENTREGA ao cliente: ele vai precisar informar o código ao entregador. SÓ Cardápio
   * Regem, na entrega, com código e telefone — marketplace e integrado (Anota Aí, iFood, 99Food, Cardápio Web,
   * Rappi…) têm o próprio fluxo e NÃO podem receber mensagem pelo WhatsApp do Regem (mesmo motivo do #391).
   * Null = este pedido não tem aviso de código.
   */
  private static avisoDoCodigo(row: any): Record<string, unknown> | null {
    if (DeliveryService.grupoCanal(String(row?.canal ?? '')) !== 'regem') return null;
    if (row.tipo === 'retirada' || !row.codigoEntrega || !row.clienteTelefone) return null;
    return {
      evento: EVENTO_CODIGO,
      pedidoId: row.id,
      numero: row.numero,
      displayId: row.displayId,
      cliente: row.clienteNome,
      telefone: String(row.clienteTelefone).replace(/\D/g, ''),
      codigoEntrega: String(row.codigoEntrega),
    };
  }

  /**
   * Envia o aviso do código de entrega (no aceite). NUVEM: pelo robô de WhatsApp da loja (n8n). SERVIDOR DA LOJA:
   * pede à nuvem (`aviso-da-loja`, evento `codigo_entrega`) — a loja não tem o endereço do robô (a tabela
   * `integracao` não desce), e antes o aviso saía direto daqui e ficava "não enviado" (V37). Nunca rejeita (V3).
   */
  private async avisarCodigoDeEntrega(tenantId: string, row: any): Promise<void> {
    try {
      const aviso = DeliveryService.avisoDoCodigo(row);
      if (!aviso) return;
      if (ehServidorLocal()) await this.encaminharAvisoParaNuvem(tenantId, row, EVENTO_CODIGO);
      else await this.enviarCodigoDeEntrega(tenantId, row, aviso);
    } catch (e: any) {
      this.logger.warn(`[aviso-codigo] pedido ${row?.id ?? '?'}: ${e?.message ?? e}`);
    }
  }

  /**
   * O código de entrega para LEMBRAR nos avisos de quem vai receber o pedido ("saiu para entrega", "chegando", "sem
   * contato"), pedido do dono de 01/11/2026. As mesmas condições do `avisoDoCodigo` (canal do Regem, entrega, com código)
   * e só enquanto o pedido não foi entregue. Vai só no TEXTO (janela de 24 h, cardápio online, WhatsApp por QR, n8n):
   * a Meta não aceita código de verificação em modelo de utilidade (o modelo com código é reprovado), então fora da
   * janela o botão de rastreio leva à página que mostra o código. Null = nada a lembrar.
   */
  static codigoParaLembrar(ped: any): string | null {
    if (DeliveryService.grupoCanal(String(ped?.canal ?? '')) !== 'regem') return null;
    if (ped?.tipo === 'retirada') return null;
    // O entregador de fora não conhece este código: ele pede o do serviço dele.
    if (ped?.deFora) return null;
    const codigo = String(ped?.codigoEntrega ?? '').trim();
    if (!codigo) return null;
    if (['entregue', 'concluido', 'cancelado'].includes(String(ped?.status ?? ''))) return null;
    return codigo;
  }

  /**
   * O código de entrega ao cliente (na NUVEM). Loja na API OFICIAL: o código vai DENTRO do aviso de pedido aceito (o "em
   * produção" ou o "agendado", `textoNotificacao`) — UM AVISO SÓ NO ACEITE (regra do dono, 05/12/2026; antes saía aqui uma
   * segunda mensagem, 1 s depois do aviso). `junto: true` = nada sai à parte e nada se registra: o registro é o do aviso de
   * status. Fora da janela de 24 h o aviso vai pelo modelo da Meta, que não aceita código (o cliente vê no acompanhamento),
   * como já era. Outras lojas: o n8n, como sempre (o fluxo de fora monta as mensagens dele).
   */
  private async enviarCodigoDeEntrega(
    tenantId: string,
    _row: any,
    aviso: Record<string, unknown>,
  ): Promise<{ saiu: boolean; motivo?: string; junto?: boolean }> {
    const [cfg] = await this.db
      .select({ provedor: cardapioConfig.provedor })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    if ((cfg?.provedor ?? 'evolution') !== 'cloud' || !this.whatsappOficial) return this.notificarN8n(tenantId, aviso);
    return { saiu: false, junto: true };
  }

  // NUVEM ← SERVIDOR LOCAL: a loja pede o aviso de um pedido dela. Só pedido que a nuvem CONHECE
  // (de onde vêm cliente e telefone — o que a loja manda é só o que mudou). Pedido ainda não
  // sincronizado → 409 (a loja tenta de novo). Repetição do mesmo aviso em 10 min é ignorada:
  // a loja pode reenviar se a resposta se perder, e o cliente não pode receber duas vezes.
  private readonly avisosRecentes = new Map<string, number>();
  /** Dos recentes, os que NÃO saíram, com o motivo: a repetição da loja (a resposta se perdeu) ouve o mesmo resultado. */
  private readonly avisosQueNaoSairam = new Map<string, string>();
  async avisoVindoDaLoja(tenantId: string, dto: any) {
    const id = String(dto?.pedidoId ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('pedidoId inválido');
    const [row] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, id), eq(pedidoExterno.tenantId, tenantId)));
    if (!row) throw new ConflictException('Pedido ainda não chegou à nuvem — tente de novo.');
    const evento = typeof dto?.evento === 'string' ? dto.evento.slice(0, 40) : 'status';
    const status = typeof dto?.status === 'string' ? dto.status.slice(0, 40) : row.status;
    // O código vai uma vez por pedido, seja qual for o status em que a loja pediu. O resto, pelo AVISO que o status dá, não pelo
    // status cru: o "entregue" e o "concluído" dão o mesmo "Pedido entregue" — o acerto do entregador marca os dois, e a loja pede
    // os dois avisos no mesmo segundo (ERR-1890). Sem `await` entre a conferência e a marca: o pedido que chega junto vê a marca.
    const chave = evento === EVENTO_CODIGO ? `${id}:${evento}` : `${id}:${DeliveryService.acaoDoAviso({ status, tipo: row.tipo }, evento)}:${evento}`;
    const agora = Date.now();
    for (const [k, em] of this.avisosRecentes)
      if (agora - em > 10 * 60_000) {
        this.avisosRecentes.delete(k);
        this.avisosQueNaoSairam.delete(k);
      }
    if (this.avisosRecentes.has(chave)) {
      const motivo = this.avisosQueNaoSairam.get(chave);
      return motivo === undefined ? { ok: true, repetido: true } : { ok: true, repetido: true, resultado: 'nao_enviado', motivo };
    }
    this.avisosRecentes.set(chave, agora);
    const ped: any = {
      ...row,
      status,
      entregadorNome: dto?.entregadorNome ?? (row as any).entregadorNome ?? null,
      motivoCancelamento: dto?.motivoCancelamento ?? (row as any).motivoCancelamento ?? null,
    };
    if (DeliveryService.grupoCanal(ped.canal) !== 'regem') return { ok: true, ignorado: 'canal' };
    // O botão "Entregador sem contato" do painel da loja (Bloco 3): o aviso sai daqui; o resultado volta à loja.
    if (evento === 'sem_contato') {
      const r = await this.avisarSemContato(tenantId, id).catch((e: any) => ({ saiu: false, motivo: String(e?.message ?? e).slice(0, 160) }));
      return r.saiu ? { ok: true } : { ok: true, resultado: 'nao_enviado', motivo: r.motivo ?? null };
    }
    if (evento === EVENTO_CODIGO) {
      // O código da NUVEM: é o que o app do entregador confere (o mesmo da loja — nasce com o pedido e viaja com ele).
      const aviso = DeliveryService.avisoDoCodigo(ped);
      if (!aviso) return { ok: true, ignorado: 'sem_codigo' };
      const r = await this.enviarCodigoDeEntrega(tenantId, ped, aviso);
      // Na API oficial o código vai dentro do aviso de pedido aceito (um aviso só, 05/12/2026): a loja não registra nada dele.
      if (r.junto) return { ok: true, junto: 'aviso_de_status' };
      // Não saiu (loja sem robô de WhatsApp, endereço bloqueado): a loja registra o MOTIVO, não "enviado".
      return r.saiu ? { ok: true } : { ok: true, resultado: 'nao_enviado', motivo: r.motivo ?? null };
    }
    // A vez do cliente (07/12/2026): o que a loja viu vale (ela tem os pedidos dela na hora). Só o booleano; a loja de versão
    // antiga não manda — a nuvem decide pelo que tem.
    const aguardaAVez = typeof dto?.aguardaAVez === 'boolean' ? dto.aguardaAVez : undefined;
    const r = await this.enviarAvisoStatus(tenantId, ped, evento, { aguardaAVez });
    // Não saiu (o cliente sem celular, a Meta recusou): a loja registra o MOTIVO, como no código e no "sem contato" — antes ouvia
    // "ok", e a tela dela dizia "Cliente avisado" de um aviso que ninguém recebeu.
    if (r && !r.saiu) {
      this.avisosQueNaoSairam.set(chave, r.motivo ?? 'o aviso não saiu');
      return { ok: true, resultado: 'nao_enviado', motivo: r.motivo ?? null };
    }
    return { ok: true };
  }

  // Monta e envia o aviso (n8n / WhatsApp oficial / notificação no cardápio). `soNoCardapio`: só a notificação do cardápio
  // online — o cliente já foi avisado por outra mensagem (o resumo do atendente: um aviso só no aceite, 05/12/2026).
  // Devolve o que aconteceu no WhatsApp; `null` = não havia aviso a mandar (status sem aviso, ou o cliente já o recebeu).
  private async enviarAvisoStatus(
    tenantId: string,
    ped: any,
    evento = 'status',
    opcoes: { soNoCardapio?: boolean; aguardaAVez?: boolean } = {},
  ): Promise<{ saiu: boolean; motivo?: string } | null> {
    // Cancelamento vira evento dedicado 'cancelado' e leva o MOTIVO — o cliente
    // precisa saber por que o pedido foi cancelado (o fluxo n8n trata esse ramo).
    const cancelado = ped.status === 'cancelado';
    let eventoFinal = evento === 'status' && cancelado ? 'cancelado' : evento;
    // PEDIDO AGENDADO (mig 455, D4): no aceite, antes de o preparo começar, o aviso é a CONFIRMAÇÃO do agendamento — o
    // "em produção" sai na hora do preparo (`AvisoAgendadoProcessor`). Aceito já depois do começo (o Pix caiu tarde): vai o
    // "em produção" agora e a marca de "já avisei" fica gravada, para a rotina não repetir.
    if (eventoFinal === 'status' && ped.status === 'confirmado' && ped.retiradaTipo === 'agendado' && ped.agendamento && !ped.agendadoPreparoAvisadoEm) {
      const comeca = await this.comecaDoAgendado(tenantId, ped);
      if (comeca.getTime() > Date.now()) {
        eventoFinal = 'agendado';
        ped = { ...ped, agendadoComeca: comeca.toISOString() };
      } else {
        await this.db.execute(sql`update pedido_externo set agendado_preparo_avisado_em = now() where id = ${ped.id}::uuid and agendado_preparo_avisado_em is null`);
      }
    }
    const eventoStatus = DeliveryService.eventoDeStatus(ped.status, ped.tipo, eventoFinal);
    // O "PEDIDO ENTREGUE" É UM SÓ (ERR-1890): o "entregue" e o "concluído" dão o mesmo aviso, e a loja que ainda não tem a correção
    // no servidor dela pede os dois — às vezes minutos depois. O que já chegou ao cliente (WhatsApp, cardápio online) não sai de
    // novo. E a ENTREGA MARCADA TARDE (ERR-1891, `entrega-marcada-tarde.ts`): marcada no acerto, horas depois da saída, o cliente
    // já recebeu — o WhatsApp não sai; o aviso no cardápio online fica (é o histórico).
    let jaAvisado = new Set<string>();
    let marcadaTarde = false;
    let motivoDoTarde = MOTIVO_ENTREGA_MARCADA_TARDE;
    if (eventoStatus === 'entregue') {
      jaAvisado = await destinosJaAvisados(this.db, tenantId, String(ped.id), 'entregue');
      if (jaAvisado.has('cliente_whatsapp') && jaAvisado.has('cliente_cardapio')) return null;
      marcadaTarde = entregaMarcadaTarde(ped.despachadoEm ?? ped.despachado_em, new Date());
    } else if (eventoStatus === 'cancelado') {
      // O CANCELAMENTO DO ACERTO (ERR-1899): a retirada que ninguém buscou, cancelada no fechamento horas depois do pronto — o
      // "Pedido cancelado" não sai de madrugada pelo WhatsApp; o cardápio online fica.
      marcadaTarde = canceladoTardeDepoisDoPronto(
        ped.prontoEm ?? ped.pronto_em,
        ped.canceladoEm ?? ped.cancelado_em ?? new Date(),
        ped.despachadoEm ?? ped.despachado_em, // quem já saiu conta da saída (ERR-2037)
      );
      motivoDoTarde = MOTIVO_CANCELADO_TARDE;
      // O PIX QUE VENCEU com o cliente já noutro pedido (ERR-2108): "Pedido cancelado" parecia o pedido novo dele. A leitura que
      // falha não cala o aviso.
      if (!marcadaTarde) {
        const comOutro = await venceuComOutroPedidoDepois(this.db, tenantId, ped).catch((e: any) => {
          this.logger.warn(`[aviso-status] pedido ${ped?.id ?? '?'}: não deu para ver se o cliente já fez outro pedido — vai o aviso de sempre (${e?.message ?? e})`);
          return false;
        });
        if (comOutro) {
          marcadaTarde = true;
          motivoDoTarde = MOTIVO_CANCELADO_COM_OUTRO;
        }
      }
    }
    // O resumo do atendente já avisou (com a situação e o código): nem o n8n nem o WhatsApp oficial mandam de novo.
    if (opcoes.soNoCardapio) {
      if (eventoStatus) await this.gravarNotificacaoPedido(tenantId, ped, eventoStatus);
      return null;
    }
    // A VEZ DO CLIENTE (pedido do dono, 07/12/2026 — `vez-do-cliente.ts`): o pedido que saiu com o entregador da loja junto com
    // outros e ainda não é o próximo recebe o "saiu" sem a previsão e sem prometer o entregador no mapa — e fica esperando o
    // aviso "o entregador está indo até você" (`avisarQueEstaIndo`). Nunca se diz quantas entregas há antes. Esse segundo aviso é o
    // entregador quem dispara, no app: com quem não usa o app, o "saiu" não o promete (ERR-1950).
    // O ENTREGADOR DE FORA (mig 656): quem leva é o do serviço, com a hora que ele previu, e só com este pedido.
    const deFora = eventoStatus === 'saiu_entrega' && !ehServidorLocal() ? await corridaDoPedido(this.db, tenantId, String(ped.id)) : null;
    const aguardaAVez = !deFora && eventoStatus === 'saiu_entrega' && evento === 'status' && (await this.esperaAVez(tenantId, ped, opcoes.aguardaAVez));
    if (deFora) ped = { ...ped, deFora, previsaoChegada: deFora.chegaEm ? DeliveryService.horaPorVolta(deFora.chegaEm) : null };
    else if (aguardaAVez) ped = { ...ped, aguardaAVez: true, avisaNaVez: await entregadorUsaOAppNoTurno(this.db, tenantId, ped.entregadorId ?? ped.entregador_id) };
    // O "saiu para entrega" diz quando chega (Onda 0, 01/11/2026): a mesma conta do rastreio, na hora do aviso.
    else if (eventoStatus === 'saiu_entrega') ped = { ...ped, previsaoChegada: await this.horaPrevistaDeChegada(tenantId, ped) };
    // "Cheguei" (mig 354): com o ajuste ligado, o aviso de pronto da retirada ensina o cliente a avisar que chegou.
    const cheguei = eventoStatus === 'pronto_retirada' && (await this.chegueiLigado(tenantId, ped));

    const payload = {
      evento: eventoFinal,
      eventoStatus, // gatilho do modelo de utilidade (null = status sem aviso ao cliente)
      pedidoId: ped.id,
      numero: ped.numero,
      displayId: ped.displayId,
      status: ped.status,
      tipo: ped.tipo,
      cliente: ped.clienteNome,
      telefone: ped.clienteTelefone,
      total: Number(ped.total),
      canal: ped.canal,
      entregadorNome: ped.entregadorNome ?? null,
      ...(cancelado ? { motivoCancelamento: ped.motivoCancelamento ?? null } : {}),
      // O "saiu para entrega" lembra o código de entrega (01/11/2026): o fluxo do n8n da loja por QR põe na mensagem.
      ...(eventoStatus === 'saiu_entrega' && DeliveryService.codigoParaLembrar(ped)
        ? { codigoEntrega: DeliveryService.codigoParaLembrar(ped) }
        : {}),
      // A hora prevista de chegada ("20h15"), quando dá para prever: o fluxo do n8n da loja por QR põe na mensagem.
      ...(ped.previsaoChegada ? { previsaoChegada: ped.previsaoChegada } : {}),
      // A vez do cliente (07/12/2026): o entregador tem outra entrega antes desta — o fluxo do n8n não promete a chegada; o link
      // do rastreio (evento `rastreio`) vai quando ele vier até este cliente.
      ...(aguardaAVez ? { aguardaAVez: true } : {}),
      // "Cheguei" (mig 354): a frase pronta que o fluxo do n8n da loja por QR põe no fim do aviso de pronto.
      ...(cheguei ? { cheguei: 'Quando chegar, responda CHEGUEI.' } : {}),
    };

    // Provedor do PRINCIPAL decide o canal do aviso. No EVOLUTION (grátis) mantém o
    // comportamento de hoje: sempre WhatsApp via n8n. Na API OFICIAL a Meta trava o
    // início de conversa; então quem NÃO iniciou conversa recebe a notificação IN-APP no
    // cardápio (sem iniciarmos conversa), e quem JÁ conversou recebe pelo n8n (o fluxo
    // manda texto na janela de 24h ou o template de utilidade fora dela).
    const [cfg] = await this.db
      .select({ provedor: cardapioConfig.provedor, waCloudPhoneId: cardapioConfig.waCloudPhoneId })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    const provedor = (cfg?.provedor ?? 'evolution') as string;

    if (provedor !== 'cloud') {
      // O "entregue" que já saiu, ou a marca tardia (ERR-1890/1891/1899): o robô da loja não manda de novo nem de madrugada.
      if (jaAvisado.has('cliente_whatsapp')) return null;
      if (marcadaTarde) {
        this.registrarAviso(tenantId, ped.id, 'cliente_whatsapp', eventoStatus ?? eventoFinal, 'nao_enviado', motivoDoTarde);
        return { saiu: false, motivo: motivoDoTarde };
      }
      const r = await this.notificarN8n(tenantId, payload);
      await this.registrarEsperaDaVez(tenantId, ped, eventoStatus, aguardaAVez);
      return eventoStatus ? r : null;
    }
    // WhatsApp OFICIAL depende do histórico de conversas e dos modelos — só existem na nuvem.
    // Aqui só se chega no servidor local quando a nuvem não atendeu (encaminharAvisoParaNuvem).
    if (ehServidorLocal()) {
      this.logger.warn(`[aviso-status] pedido ${ped.id}: WhatsApp oficial precisa da nuvem — cliente ficou sem este aviso`);
      const motivo = 'o WhatsApp oficial só sai pela nuvem, e ela não atendeu — o cliente ficou sem este aviso';
      this.registrarAviso(tenantId, ped.id, 'cliente_whatsapp', eventoStatus ?? eventoFinal, 'nao_enviado', motivo);
      return { saiu: false, motivo };
    }

    // API OFICIAL (31/10/2026, ERR-337): o PRÓPRIO Regem manda, pelo número oficial — como o código de entrega
    // (ERR-332). Antes a conferência "o cliente já conversou?" comparava o telefone do pedido (sem o 55) com o da conversa
    // (com o 55) por igualdade: nunca casava, e NENHUM aviso de status da loja oficial saía por WhatsApp (só no cardápio).
    // O aviso no cardápio online fica sempre (é o histórico do cliente); o WhatsApp vai junto quando dá.
    if (!eventoStatus) return null; // status sem aviso ao cliente ('novo'; 'pronto' de entrega — o aviso é o "saiu")
    if (!jaAvisado.has('cliente_cardapio')) await this.gravarNotificacaoPedido(tenantId, ped, eventoStatus);
    if (jaAvisado.has('cliente_whatsapp')) return null;
    if (marcadaTarde) {
      this.registrarAviso(tenantId, ped.id, 'cliente_whatsapp', eventoStatus, 'nao_enviado', motivoDoTarde);
      return { saiu: false, motivo: motivoDoTarde };
    }
    // O "PODE VIR BUSCAR" chega também a quem NUNCA escreveu para a loja (31/12/2026): é o aviso que faz o cliente sair de casa, e
    // sem ele o pedido espera no balcão — 4 de 107 retiradas em 7 dias ficaram só com a notificação do cardápio, que ninguém vê com
    // o celular no bolso. Vai pelo modelo de utilidade que a Meta já aprovou, ao celular do pedido. Os outros avisos seguem como são.
    const r = await this.avisoPelaOficial(tenantId, ped, eventoStatus, { cheguei, paraOTelefone: eventoStatus === 'pronto_retirada' });
    await this.registrarEsperaDaVez(tenantId, ped, eventoStatus, aguardaAVez);
    return r;
  }

  /**
   * O "saiu" desta entrega espera a vez do cliente? Só a entrega do entregador da LOJA (a plataforma acompanha pelo app dela; a
   * retirada não tem entregador). `daLoja` = o que o servidor da loja viu (vale); sem ele, a conta desta base. Não deu para ler:
   * o aviso de sempre (a página do rastreio confere a vez de novo antes de mostrar o entregador).
   */
  private async esperaAVez(tenantId: string, ped: any, daLoja?: boolean): Promise<boolean> {
    if (ped?.tipo === 'retirada' || modoEntrega({ tipo: ped?.tipo, canal: ped?.canal, raw: ped?.raw }) === 'logistica_canal') return false;
    if (typeof daLoja === 'boolean') return daLoja;
    try {
      return !(await estaNaVez(this.db, tenantId, String(ped?.id ?? '')));
    } catch (e: any) {
      this.logger.warn(`[aviso-status] pedido ${ped?.id ?? '?'}: a vez do cliente não foi lida — vai o aviso de sempre (${e?.message ?? e})`);
      return false;
    }
  }

  /**
   * NUVEM, no "saiu para entrega": o pedido que saiu fora da vez fica esperando o aviso "está indo até você" (`pedido_aviso_vez`,
   * mig 568). Gravado DEPOIS do "saiu" — o "está indo" nunca chega antes dele. Saiu já na vez (voltou para a loja e saiu de novo):
   * a espera de antes acaba, o "saiu" de agora já disse que ele está indo. Nunca rejeita (sem o registro, o cliente fica sem o
   * segundo aviso; a página do rastreio mostra o entregador quando for a vez do mesmo jeito).
   */
  private async registrarEsperaDaVez(tenantId: string, ped: any, eventoStatus: string | null, aguardaAVez: boolean): Promise<void> {
    if (eventoStatus !== 'saiu_entrega' || ehServidorLocal()) return;
    try {
      if (aguardaAVez) await esperarAVez(this.db, tenantId, String(ped.id));
      else await encerrarAEsperaDaVez(this.db, tenantId, String(ped.id), 'saiu de novo, já na vez do cliente');
    } catch (e: any) {
      this.logger.warn(`[aviso-vez] pedido ${ped?.id ?? '?'}: a espera da vez não foi gravada — ${e?.message ?? e}`);
      if (aguardaAVez)
        this.registrarAviso(tenantId, ped?.id, 'cliente_whatsapp', 'indo_ate_voce', 'falhou', 'a espera da vez não foi gravada: o aviso "está indo até você" não vai sair');
    }
  }

  /**
   * "O ENTREGADOR ESTÁ INDO ATÉ VOCÊ" (pedido do dono, 07/12/2026 — `vez-do-cliente.ts`): o pedido saiu com o entregador da loja
   * junto com outros e agora é a vez deste cliente (o entregador terminou a entrega de antes). Só a NUVEM manda (o WhatsApp
   * oficial e o registro da vez moram lá). Loja da API oficial: o aviso no cardápio online e, no WhatsApp, o texto na janela de 24 h
   * (com o botão do rastreio, que agora mostra o entregador) ou o modelo `pedido_indo_ate_voce` fora dela — sem o modelo aprovado,
   * fica só no cardápio e o registro diz o motivo. `null` = a loja não é da oficial: o chamador manda o link pelo evento `rastreio`
   * do n8n, como a saída de várias paradas sempre fez. Nunca rejeita.
   */
  async avisarQueEstaIndo(tenantId: string, pedidoId: string): Promise<{ saiu: boolean; motivo?: string } | null> {
    try {
      const [cfg] = await this.db.select({ provedor: cardapioConfig.provedor }).from(cardapioConfig).where(eq(cardapioConfig.tenantId, tenantId));
      if ((cfg?.provedor ?? 'evolution') !== 'cloud') return null;
      if (ehServidorLocal()) return { saiu: false, motivo: 'este aviso sai pela nuvem' };
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      if (ped.status !== 'despachado') return { saiu: false, motivo: 'o pedido não está mais na rua' };
      // O aviso de status é só do Cardápio Regem (o iFood, a 99 e os integrados avisam o próprio cliente — ERR-342).
      if (DeliveryService.grupoCanal(String(ped.canal ?? '')) !== 'regem') return { saiu: false, motivo: 'pedido de outro canal: o cliente acompanha pelo app do canal' };
      const previsaoChegada = await this.horaPrevistaDeChegada(tenantId, ped);
      const link = ped.rastreioToken ? { url: `${this.basePublica()}/r/${ped.rastreioToken}`, rotulo: 'Acompanhar entrega' } : null;
      return await this.avisoDoEntregador(tenantId, { ...ped, previsaoChegada }, 'indo_ate_voce', link);
    } catch (e: any) {
      this.logger.warn(`[aviso-vez] pedido ${pedidoId}: "está indo até você" não conferido — ${e?.message ?? e}`);
      return { saiu: false, motivo: 'não deu para conferir o WhatsApp da loja agora' };
    }
  }

  /** O "Cheguei" está ligado na loja do pedido? Na dúvida (erro de leitura), não — o aviso sai como sempre. */
  private async chegueiLigado(tenantId: string, ped: any): Promise<boolean> {
    try {
      return (await this.chegada.ajusteDaLoja(tenantId, ped?.unidadeId ?? null)).ativo;
    } catch (e: any) {
      this.logger.warn(`[aviso-status] pedido ${ped?.id ?? '?'}: ajuste do "Cheguei" não lido (${e?.message ?? e}) — aviso sem o botão`);
      return false;
    }
  }

  /**
   * O aviso de status pelo WhatsApp OFICIAL, para o número em que o cliente conversa (achado pela CHAVE do telefone —
   * com/sem 55, com/sem o nono dígito): dentro da janela de 24 h, o texto (no "saiu", com o botão "Acompanhar entrega");
   * fora dela, o modelo de utilidade aprovado do evento; sem modelo ou sem conversa, não sai por WhatsApp e o registro diz
   * o motivo (V37). Nunca rejeita (V3).
   *
   * Opções do entregador (09/11/2026): `paraOTelefone` — o cliente da 99 (mig 388) nunca conversou com a loja: fora da
   * conversa, o modelo aprovado vai ao celular que a 99 mandou (desde 31/12/2026, também o "pronto" da retirada do cardápio); `link` — o botão do texto na janela (a posição do
   * entregador no mapa); `eventoDoModelo` — o modelo aprovado de outro aviso quando este não tem o seu.
   */
  private async avisoPelaOficial(
    tenantId: string,
    ped: any,
    evento: string,
    opcoes: { cheguei?: boolean; paraOTelefone?: boolean; link?: { url: string; rotulo: string }; eventoDoModelo?: string } = {},
  ): Promise<{ saiu: boolean; motivo?: string }> {
    const nao = (motivo: string, resultado: 'nao_enviado' | 'falhou' = 'nao_enviado') => {
      this.registrarAviso(tenantId, ped.id, 'cliente_whatsapp', evento, resultado, motivo);
      return { saiu: false, motivo };
    };
    // O cliente da 99 e o do Anota AI não acompanham pelo cardápio online: o motivo não promete que o aviso "ficou" lá.
    // No pedido do Regem que vai ao celular (o "pronto" da retirada), só promete quando há cliente identificado (é na conta dele).
    const doRegem = DeliveryService.grupoCanal(ped.canal) === 'regem';
    const fica = opcoes.paraOTelefone && !(doRegem && ped.clienteId) ? '' : ': o aviso ficou no cardápio online';
    try {
      if (!this.whatsappOficial) return nao('o WhatsApp oficial não está disponível neste servidor');
      const formas = formasDaChaveTelefone(chaveTelefone(ped.clienteTelefone));
      if (!formas.length) return nao('o pedido não tem o telefone do cliente');
      const [ultima] = await this.db
        .select({ telefone: whatsappMensagem.telefone, criadoEm: whatsappMensagem.criadoEm })
        .from(whatsappMensagem)
        .where(and(eq(whatsappMensagem.tenantId, tenantId), inArray(whatsappMensagem.telefone, formas), eq(whatsappMensagem.direcao, 'entrada')))
        .orderBy(desc(whatsappMensagem.criadoEm))
        .limit(1);
      let para: string | null = ultima?.telefone ? String(ultima.telefone) : null;
      if (!para) {
        // Sem conversa: só o cliente da 99 e o do Anota AI recebem, pelo celular do pedido (o modelo — fora da janela por definição).
        const e164 = opcoes.paraOTelefone ? telefoneE164(ped.clienteTelefone) : null;
        if (!opcoes.paraOTelefone) return nao(`o cliente nunca escreveu para a loja no WhatsApp${fica}`);
        // O fixo do cardápio passa na conferência do telefone, mas a Meta aceita o envio e não entrega: a tela diria "avisado".
        if (!e164 || (doRegem && e164.length !== '+5521987654321'.length)) return nao(`o telefone do cliente não é um celular do Brasil${fica}`);
        para = e164.slice(1);
      }
      let rastreio: string | null = ped.rastreioToken ?? null;
      if (!rastreio && evento === 'saiu_entrega') {
        const [pe] = await this.db.select({ t: pedidoExterno.rastreioToken }).from(pedidoExterno).where(eq(pedidoExterno.id, ped.id));
        rastreio = pe?.t ?? null;
      }
      const dentro = !!ultima?.telefone && !!ultima.criadoEm && Date.now() - new Date(ultima.criadoEm as any).getTime() < 24 * 60 * 60 * 1000;
      if (dentro) {
        const t = DeliveryService.textoNotificacao(evento, ped);
        const texto = `*${t.titulo}*\n${t.texto}`;
        if (opcoes.link) await this.whatsappOficial.enviarLink(tenantId, para, texto, opcoes.link.url, opcoes.link.rotulo);
        else if ((evento === 'saiu_entrega' || evento === 'sem_contato') && rastreio)
          await this.whatsappOficial.enviarLink(
            tenantId,
            para,
            texto,
            `${this.basePublica()}/r/${rastreio}`,
            evento === 'sem_contato' ? 'Ver onde ele está' : 'Acompanhar entrega',
          );
        // O aviso da portaria (mig 527): "Aguardo na portaria" e, só no pedido já pago, "Deixe na portaria" — o toque volta como
        // a resposta e vai ao app do entregador.
        else if (evento === 'chegando_portaria')
          await this.whatsappOficial.enviarOpcoes(tenantId, para, texto, botoesDaPortaria(pedidoJaPago(ped)));
        else if (evento === 'retirada_esperando') await this.whatsappOficial.enviarOpcoes(tenantId, para, texto, BOTOES_DO_AVISO);
        else if (evento === 'oferta_pix')
          await this.whatsappOficial.enviarOpcoes(tenantId, para, texto, [
            { id: 'pagar_no_pix', titulo: 'Pagar no Pix' },
            { id: 'prefiro_esperar', titulo: 'Prefiro esperar' },
          ]);
        // "Cheguei" (mig 354): o aviso de pronto da retirada vai com o botão — o toque volta como "Cheguei".
        else if (evento === 'pronto_retirada' && opcoes.cheguei)
          await this.whatsappOficial.enviarOpcoes(tenantId, para, `${texto}\nQuando chegar, toque em Cheguei.`, [
            { id: 'cheguei', titulo: 'Cheguei' },
          ]);
        else await this.whatsappOficial.enviarTexto(tenantId, para, texto);
      } else {
        // Com o "Cheguei", o modelo com o botão (se a Meta já aprovou); senão, o de sempre.
        const modelo =
          (evento === 'pronto_retirada' && opcoes.cheguei
            ? await this.templateDoEvento(tenantId, 'pronto_retirada_cheguei')
            : null) ?? (await this.templateDoEvento(tenantId, opcoes.eventoDoModelo ?? evento));
        if (!modelo)
          return nao(
            ultima?.telefone
              ? `fora da janela de 24 h e sem modelo aprovado para este aviso${fica ? ': ficou no cardápio online' : ''}`
              : `o cliente nunca escreveu para a loja e não há modelo aprovado pela Meta para este aviso${fica}`,
          );
        await this.whatsappOficial.enviarTemplate(tenantId, para, modelo, 'pt_BR', [DeliveryService.primeiroNome(ped.clienteNome)], {
          rastreio,
        });
      }
      this.registrarAviso(tenantId, ped.id, 'cliente_whatsapp', evento, 'enviado');
      return { saiu: true };
    } catch (e: any) {
      this.logger.warn(`[aviso-status] pedido ${ped?.id ?? '?'}: o WhatsApp oficial recusou — ${e?.message ?? e}`);
      return nao(`o WhatsApp oficial recusou: ${String(e?.message ?? e).slice(0, 160)}`, 'falhou');
    }
  }

  /**
   * O "ESTOU CHEGANDO" do entregador (Bloco 5 do plano de 31/10/2026) na loja da API OFICIAL: pelo próprio número
   * oficial, como os avisos de status (ERR-337) — antes ia ao n8n com a "janela aberta" medida comparando o telefone do
   * pedido (sem o 55) com o da conversa (com o 55): nunca casava, e o cliente da loja oficial não recebia o aviso (ERR-341).
   * Dentro da janela, o texto (com o nome e o contato do entregador só se ELE autorizou no app); fora dela, o modelo
   * aprovado do evento 'chegando'; o aviso também fica no cardápio online. `null` = a loja não é da oficial (o chamador
   * segue pelo n8n, como sempre). Nunca rejeita.
   */
  async avisarChegada(
    tenantId: string,
    pedidoId: string,
    entregador: { nome: string | null; telefone: string | null },
  ): Promise<{ saiu: boolean; motivo?: string } | null> {
    try {
      const [cfg] = await this.db.select({ provedor: cardapioConfig.provedor }).from(cardapioConfig).where(eq(cardapioConfig.tenantId, tenantId));
      if ((cfg?.provedor ?? 'evolution') !== 'cloud') return null;
      if (ehServidorLocal()) {
        const motivo = 'o WhatsApp oficial só sai pela nuvem: o aviso de chegada não saiu deste servidor';
        this.registrarAviso(tenantId, pedidoId, 'cliente_whatsapp', 'chegando', 'nao_enviado', motivo);
        return { saiu: false, motivo };
      }
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      if (!DeliveryService.podeAvisarPeloWhatsapp(ped.canal)) return { saiu: false, motivo: 'pedido de outro canal: o cliente acompanha pelo app do canal' };
      const p = { ...ped, chegandoEntregadorNome: entregador.nome, chegandoEntregadorTelefone: entregador.telefone };
      await this.gravarNotificacaoPedido(tenantId, p, 'chegando');
      return await this.avisoPelaOficial(tenantId, p, 'chegando');
    } catch (e: any) {
      this.logger.warn(`[aviso-chegada] pedido ${pedidoId}: não conferido — ${e?.message ?? e}`);
      return { saiu: false, motivo: 'não deu para conferir o WhatsApp oficial da loja agora' };
    }
  }

  /**
   * O AVISO DA PORTARIA (Q5 do `docs/plano-atendente-qualidade.md`, mig 527 — quem chama é o `EntregadorService`, que já
   * marcou o pedido): o entregador está chegando a um endereço de PRÉDIO — o cliente fica sabendo uns minutos antes e a
   * mensagem pergunta se ele pode aguardar na portaria (pedido do dono, 29/11/2026). Na janela de 24 h, o texto com o botão
   * "Aguardo na portaria" e, só no pedido JÁ PAGO, "Deixe na portaria" (o dono, 30/11: o entregador não é obrigado a subir —
   * deixar na portaria só se já está pago; a resposta vai ao app do entregador — `common/aviso-da-portaria.ts`); fora dela, o
   * modelo `pedido_chegando_portaria_pago` (pago) ou `pedido_chegando_portaria` e, enquanto a Meta não aprovou, o
   * `pedido_chegando` de sempre. O aviso também fica no cardápio online. `null` = a loja não é da oficial (quem chama manda o
   * aviso de chegada de sempre). Nunca rejeita.
   */
  async avisarChegadaNaPortaria(
    tenantId: string,
    pedidoId: string,
    entregador: { nome: string | null; telefone: string | null },
    minutos: number,
  ): Promise<{ saiu: boolean; motivo?: string } | null> {
    try {
      const [cfg] = await this.db.select({ provedor: cardapioConfig.provedor }).from(cardapioConfig).where(eq(cardapioConfig.tenantId, tenantId));
      if ((cfg?.provedor ?? 'evolution') !== 'cloud') return null;
      if (ehServidorLocal()) return null;
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      if (!DeliveryService.podeAvisarPeloWhatsapp(ped.canal)) return { saiu: false, motivo: 'pedido de outro canal: o cliente acompanha pelo app do canal' };
      const p = { ...ped, chegandoEntregadorNome: entregador.nome, chegandoEntregadorTelefone: entregador.telefone, chegandoMinutos: minutos };
      await this.gravarNotificacaoPedido(tenantId, p, 'chegando_portaria');
      // Fora da janela: o modelo da portaria que a Meta já aprovou — o com "Deixe na portaria" só no pedido pago; o de um botão
      // serve aos dois —, senão o de chegada de sempre (o cliente não fica sem aviso).
      const pago = pedidoJaPago(ped);
      const modeloPago = pago ? await this.templateDoEvento(tenantId, 'chegando_portaria_pago') : null;
      const modeloDaPortaria = modeloPago ? null : await this.templateDoEvento(tenantId, 'chegando_portaria');
      const eventoDoModelo = modeloPago ? 'chegando_portaria_pago' : modeloDaPortaria ? 'chegando_portaria' : 'chegando';
      return await this.avisoPelaOficial(tenantId, p, 'chegando_portaria', { eventoDoModelo });
    } catch (e: any) {
      this.logger.warn(`[aviso-portaria] pedido ${pedidoId}: não conferido — ${e?.message ?? e}`);
      return { saiu: false, motivo: 'não deu para conferir o WhatsApp oficial da loja agora' };
    }
  }

  /**
   * O AVISO AUTOMÁTICO DE ATRASO (Bloco 5, mig 347 — quem chama é o `AvisoDeAtrasoProcessor`, que já marcou o pedido
   * como avisado): pelo número oficial, como os avisos de status — na janela de 24 h, o texto "Pedido atrasando"; fora
   * dela, o modelo `pedido_atrasado`; sem modelo, o registro do pedido diz o motivo. O aviso também fica no cardápio
   * online. Só nuvem. Nunca rejeita.
   */
  async avisarAtraso(tenantId: string, pedidoId: string): Promise<{ saiu: boolean; motivo?: string }> {
    try {
      if (ehServidorLocal()) return { saiu: false, motivo: 'o WhatsApp oficial só sai pela nuvem' };
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      await this.gravarNotificacaoPedido(tenantId, ped, 'atrasado');
      return await this.avisoPelaOficial(tenantId, ped, 'atrasado');
    } catch (e: any) {
      this.logger.warn(`[aviso-atraso] pedido ${pedidoId}: não avisado — ${e?.message ?? e}`);
      return { saiu: false, motivo: 'não deu para avisar pelo WhatsApp oficial agora' };
    }
  }

  /**
   * OS DOIS AVISOS DE QUEM LEVA (mig 656 — quem chama é o módulo do entregador de fora, no toque da pessoa): a HORA NOVA, quando a loja
   * resolve esperar o entregador dela, e a OFERTA DO PIX ao cliente que ia pagar na porta. Pela via da loja e no cardápio online. Fora da
   * janela de 24 h, a hora nova vai pelo modelo do atraso, e a oferta não sai (não há modelo para ela): a tela diz. A oferta é uma por
   * pedido. Só nuvem. Nunca rejeita.
   */
  async avisarDeQuemLeva(
    tenantId: string,
    pedidoId: string,
    o: { aviso: 'hora_nova'; chega: Date } | { aviso: 'oferta_pix' },
  ): Promise<{ saiu: boolean; jaFoi?: boolean; motivo?: string }> {
    try {
      if (ehServidorLocal()) return { saiu: false, motivo: 'o aviso ao cliente só sai pela nuvem' };
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      if (DeliveryService.grupoCanal(String(ped.canal ?? '')) !== 'regem') return { saiu: false, motivo: 'pedido de outro canal: o cliente acompanha pelo app do canal' };
      if (o.aviso === 'oferta_pix') {
        if ((await destinosJaAvisados(this.db, tenantId, pedidoId, 'oferta_pix')).has('cliente_whatsapp')) return { saiu: false, jaFoi: true, motivo: 'a oferta já foi mandada' };
        return await this.enviarPeloWhatsappDaLoja(tenantId, ped, 'oferta_pix', null);
      }
      const r = await this.enviarPeloWhatsappDaLoja(tenantId, { ...ped, previsaoChegada: DeliveryService.horaPorVolta(o.chega) }, 'hora_nova', null, 'atrasado');
      // O cliente já sabe da demora: o aviso automático de atraso (mig 347) não repete.
      if (r.saiu) await this.db.execute(sql`insert into pedido_aviso_atraso (pedido_id, tenant_id) values (${pedidoId}::uuid, ${tenantId}::uuid) on conflict do nothing`);
      return r;
    } catch (e: any) {
      this.logger.warn(`[quem-leva] pedido ${pedidoId}: o cliente não foi avisado — ${e?.message ?? e}`);
      return { saiu: false, motivo: 'não deu para avisar pelo WhatsApp da loja agora' };
    }
  }

  /**
   * A RETIRADA QUE NINGUÉM BUSCA (mig 629 — quem chama é o `RetiradaEsperandoProcessor`, que já pegou a vez): o pedido está pronto
   * e esperando, guardado até `ate`. Pela via da loja (oficial ou QR) e no cardápio online. Fora da janela de 24 h: o modelo
   * `pedido_esperando_retirada` no pedido a pagar; no já pago, ou enquanto a Meta não aprovou, o do "pronto" outra vez — que não
   * fala em cancelamento (RS-4). Nunca rejeita.
   */
  async avisarRetiradaEsperando(tenantId: string, pedidoId: string, ate: Date): Promise<{ saiu: boolean; motivo?: string }> {
    try {
      if (ehServidorLocal()) return { saiu: false, motivo: 'o aviso ao cliente só sai pela nuvem' };
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      const aprovado = await this.templateDoEvento(tenantId, 'retirada_esperando');
      // A loja que ligou o aviso depois de semear os modelos: o pedido à Meta sai daqui, uma vez (o já pedido não é reenviado).
      if (!aprovado && this.whatsappOficial && (await this.lojaNaOficial(tenantId)))
        void this.whatsappOficial
          .garantirModeloUtilidade(tenantId, 'pedido_esperando_retirada')
          .catch((e: any) => this.logger.warn(`[retirada-esperando] o modelo não foi pedido à Meta: ${e?.message ?? e}`));
      const modelo = aprovado && !pedidoJaPago(ped as any) ? undefined : 'pronto_retirada';
      return await this.enviarPeloWhatsappDaLoja(tenantId, { ...ped, guardadoAte: ate }, 'retirada_esperando', null, modelo);
    } catch (e: any) {
      this.logger.warn(`[retirada-esperando] pedido ${pedidoId}: não avisado — ${e?.message ?? e}`);
      return { saiu: false, motivo: 'não deu para avisar pelo WhatsApp da loja agora' };
    }
  }

  /** A empresa usa a API oficial do WhatsApp? */
  private async lojaNaOficial(tenantId: string): Promise<boolean> {
    const [cfg] = await this.db.select({ provedor: cardapioConfig.provedor }).from(cardapioConfig).where(eq(cardapioConfig.tenantId, tenantId));
    return cfg?.provedor === 'cloud';
  }

  /**
   * "O ENTREGADOR NÃO CONSEGUE FALAR COM O CLIENTE" (Bloco 3 do plano do robô, pedido do dono de 31/10/2026): o botão do
   * app do entregador ou o do painel. O cliente recebe pelo WhatsApp que o entregador está com o pedido e não conseguiu
   * falar com ele, com o link de onde o entregador está — o nome e o telefone do entregador só se ELE autorizou no app
   * ("Compartilhar meu contato"). Loja oficial: pelo `avisoPelaOficial` (na janela, o texto com o link; fora dela, o
   * modelo `pedido_sem_contato`). Loja com o WhatsApp por QR: o próprio Regem manda o texto pela Evolution (o n8n não
   * trata este aviso). Fica também no cardápio online. Sem chamado: o chamado aberto calaria o robô justo quando o
   * cliente responde. Só a nuvem manda (a loja pede à nuvem pelo `aviso-da-loja`). Só pedido de entrega a caminho.
   */
  async avisarSemContato(tenantId: string, pedidoId: string): Promise<{ saiu: boolean; motivo?: string }> {
    const ped = await this.pedidoParaOEntregadorAvisar(tenantId, pedidoId);
    return this.avisoDoEntregador(tenantId, ped, 'sem_contato', null);
  }

  /**
   * "COMPARTILHAR A MINHA POSIÇÃO" (pedido do dono, 09/11/2026): o entregador chegou e não acha o endereço (ou o endereço
   * veio errado) — o cliente do cardápio digital e o da 99 (com o ajuste ligado, mig 388) recebem pelo WhatsApp da loja
   * onde o entregador está, no mapa. Na janela de 24 h da oficial e pelo QR, o link do mapa da posição DO TOQUE (a que o
   * app mandou); fora da janela, o modelo `pedido_sem_contato` (o botão abre o rastreio, que mostra o entregador ao vivo).
   * As mesmas travas do "sem contato". Só a nuvem manda. Nunca rejeita depois das travas.
   */
  async avisarPosicaoDoEntregador(tenantId: string, pedidoId: string, pos: { lat: number; lng: number }): Promise<{ saiu: boolean; motivo?: string }> {
    const ped = await this.pedidoParaOEntregadorAvisar(tenantId, pedidoId);
    const mapa = `https://www.google.com/maps/search/?api=1&query=${pos.lat.toFixed(6)},${pos.lng.toFixed(6)}`;
    return this.avisoDoEntregador(tenantId, ped, 'posicao_entregador', { url: mapa, rotulo: 'Ver onde ele está' }, 'sem_contato');
  }

  /**
   * A RESPOSTA DO ENTREGADOR A UM AVISO DO ATENDIMENTO pelo WhatsApp da loja (mig 391): "estou a caminho", "cheguei",
   * "tive um imprevisto" — o cliente do cardápio digital (o do iFood/99 recebe pelo chat da plataforma, no módulo do
   * entregador). Vale com o pedido a caminho, entregue ou concluído (o "faltou bebida" chega depois da entrega:
   * `depoisDaEntrega` = "está voltando com o que faltou"). Fora da janela de 24 h, o modelo aprovado do "saiu" (a caminho)
   * ou do "chegando" (cheguei, imprevisto); sem ele, não sai e diz por quê — o app oferece o WhatsApp do entregador.
   * Nunca rejeita.
   */
  async mensagemDoEntregadorAoCliente(
    tenantId: string,
    pedidoId: string,
    acao: RespostaAoCliente,
    depoisDaEntrega: boolean,
  ): Promise<{ saiu: boolean; motivo?: string }> {
    try {
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      if (!ped.clienteTelefone) return { saiu: false, motivo: 'o pedido não tem o telefone do cliente' };
      if (!(await this.podeFalarComOCliente(tenantId, ped)))
        return { saiu: false, motivo: 'o cliente deste pedido não recebe pelo WhatsApp da loja' };
      const modelo = acao === 'a_caminho' && !depoisDaEntrega ? 'saiu_entrega' : 'chegando';
      return await this.avisoDoEntregador(tenantId, { ...ped, depoisDaEntrega }, `entregador_${acao}`, null, modelo);
    } catch (e: any) {
      this.logger.warn(`[resposta-do-entregador] pedido ${pedidoId}: não avisado — ${e?.message ?? e}`);
      return { saiu: false, motivo: 'não deu para avisar pelo WhatsApp da loja agora' };
    }
  }

  /**
   * O "ESTOU CHEGANDO" ao cliente da 99 pelo WhatsApp da loja (mig 388, 09/11/2026) — a cerca de 70 m e o botão do app.
   * Só com o ajuste ligado e na entrega da loja; fora da janela, o modelo `pedido_chegando` (enquanto a Meta não aprova,
   * não sai — e quem chama cai no chat da 99 pela ponte). Nunca rejeita.
   */
  async avisarChegadaDa99(
    tenantId: string,
    pedidoId: string,
    entregador: { nome: string | null; telefone: string | null },
  ): Promise<{ saiu: boolean; motivo?: string }> {
    try {
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      if (String(ped.canal) !== '99food' || !(await this.podeFalarComOCliente(tenantId, ped)))
        return { saiu: false, motivo: 'o cliente da 99 não recebe pelo WhatsApp da loja (o ajuste está desligado)' };
      const p = { ...ped, chegandoEntregadorNome: entregador.nome, chegandoEntregadorTelefone: entregador.telefone };
      return await this.enviarPeloWhatsappDaLoja(tenantId, p, 'chegando', null);
    } catch (e: any) {
      this.logger.warn(`[aviso-chegada-99] pedido ${pedidoId}: não avisado — ${e?.message ?? e}`);
      const motivo = `o WhatsApp recusou: ${String(e?.message ?? e).slice(0, 160)}`;
      this.registrarAviso(tenantId, pedidoId, 'cliente_whatsapp', 'chegando', 'falhou', motivo);
      return { saiu: false, motivo };
    }
  }

  /**
   * O "SAIU PARA ENTREGA" com o link de rastreio ao cliente da 99 pelo WhatsApp da loja (mig 388, 09/11/2026: "como no
   * cardápio digital"). Quem chama é a rotina da nuvem (`AvisoDa99Processor`), que já marcou "mandei" em
   * `pedido_aviso_99`: o despacho feito no servidor da loja ou pelo app da 99 não gera evento na nuvem. Nunca rejeita.
   */
  async avisarSaiuDa99(tenantId: string, pedidoId: string): Promise<{ saiu: boolean; motivo?: string }> {
    try {
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      if (ped.status !== 'despachado') return { saiu: false, motivo: 'o pedido já não está a caminho' };
      // Só para o CELULAR do cliente: o número virtual da 99 não é dele nem tem WhatsApp (`common/telefone-da-99.ts`).
      if (semCelularDa99(ped.raw)) return { saiu: false, motivo: 'a 99 não mandou o celular do cliente (só o número virtual)' };
      const p = { ...ped, previsaoChegada: await this.horaPrevistaDeChegada(tenantId, ped) };
      const link = ped.rastreioToken ? { url: `${this.basePublica()}/r/${ped.rastreioToken}`, rotulo: 'Acompanhar entrega' } : null;
      return await this.enviarPeloWhatsappDaLoja(tenantId, p, 'saiu_entrega', link);
    } catch (e: any) {
      this.logger.warn(`[aviso-saiu-99] pedido ${pedidoId}: não avisado — ${e?.message ?? e}`);
      const motivo = `o WhatsApp recusou: ${String(e?.message ?? e).slice(0, 160)}`;
      this.registrarAviso(tenantId, pedidoId, 'cliente_whatsapp', 'saiu_entrega', 'falhou', motivo);
      return { saiu: false, motivo };
    }
  }

  /**
   * O "FICOU PRONTO" da retirada feita pelo Anota AI, pelo WhatsApp da loja (mig 652, o "sim" do dono de 28/12/2026). Quem chama é a
   * rotina da nuvem (`AvisoProntoAnotaAiProcessor`), que já pegou a vez e conferiu o ajuste da loja. Nunca rejeita.
   */
  async avisarProntoDoAnotaAi(tenantId: string, pedidoId: string): Promise<{ saiu: boolean; motivo?: string }> {
    try {
      const [ped] = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
      if (!ped) return { saiu: false, motivo: 'pedido não encontrado' };
      if (ped.canal !== 'anotaai' || ped.tipo !== 'retirada' || ped.status !== 'pronto')
        return { saiu: false, motivo: 'o pedido já não está esperando a retirada' };
      return await this.enviarPeloWhatsappDaLoja(tenantId, ped, 'pronto_retirada', null);
    } catch (e: any) {
      this.logger.warn(`[aviso-pronto-anotaai] pedido ${pedidoId}: não avisado — ${e?.message ?? e}`);
      const motivo = `o WhatsApp recusou: ${String(e?.message ?? e).slice(0, 160)}`;
      this.registrarAviso(tenantId, pedidoId, 'cliente_whatsapp', 'pronto_retirada', 'falhou', motivo);
      return { saiu: false, motivo };
    }
  }

  /** O pedido de um aviso do entregador, com as travas: existe, é entrega a caminho, tem telefone, o canal pode receber. */
  private async pedidoParaOEntregadorAvisar(tenantId: string, pedidoId: string): Promise<any> {
    const [ped] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.tipo !== 'entrega' || ped.status !== 'despachado') throw new BadRequestException('O pedido não está a caminho do cliente.');
    if (!ped.clienteTelefone) throw new BadRequestException('O pedido não tem o telefone do cliente.');
    // iFood e os integrados não podem receber mensagem pelo WhatsApp do Regem (o mesmo motivo do #391, ERR-342); a 99 só
    // com o ajuste "Falar com o cliente da 99 pelo WhatsApp" ligado (mig 388).
    if (!(await this.podeFalarComOCliente(tenantId, ped)))
      throw new BadRequestException(
        String(ped.canal) === '99food'
          ? 'A loja não fala com o cliente da 99 pelo WhatsApp (Delivery › Configurações › Robô de atendimento). Use o chat do pedido.'
          : 'Pedido de outro canal: fale com o cliente pelo app do canal.',
      );
    return ped;
  }

  /**
   * O aviso do ENTREGADOR com o nome e o telefone dele só se ELE autorizou no app ("Compartilhar meu contato"), pela via
   * da loja. Só a nuvem manda (a preferência e o WhatsApp oficial moram lá; a loja pede à nuvem — o painel faz isso).
   */
  private async avisoDoEntregador(
    tenantId: string,
    ped: any,
    evento: string,
    link: { url: string; rotulo: string } | null,
    eventoDoModelo?: string,
  ): Promise<{ saiu: boolean; motivo?: string }> {
    if (ehServidorLocal()) {
      const motivo = 'este aviso sai pela nuvem';
      this.registrarAviso(tenantId, ped.id, 'cliente_whatsapp', evento, 'nao_enviado', motivo);
      return { saiu: false, motivo };
    }
    try {
      // O entregador do pedido e o que ele autorizou mostrar.
      let nome: string | null = null;
      let telefone: string | null = null;
      if (ped.entregadorId) {
        const r: any = await this.db.execute(sql`
          select c.nome, c.telefone, coalesce(p.compartilha_contato, false) as compartilha
            from colaborador c
            left join entregador_preferencia p on p.colaborador_id = c.id
           where c.id = ${ped.entregadorId}::uuid and c.tenant_id = ${tenantId}::uuid`);
        const e = (r?.rows ?? r ?? [])[0];
        if (e?.compartilha === true) {
          nome = String(e.nome ?? ped.entregadorNome ?? '').trim() || null;
          telefone = e.telefone ? String(e.telefone) : null;
        }
      }
      const p = { ...ped, chegandoEntregadorNome: nome, chegandoEntregadorTelefone: telefone };
      return await this.enviarPeloWhatsappDaLoja(tenantId, p, evento, link, eventoDoModelo);
    } catch (e: any) {
      this.logger.warn(`[aviso-${evento}] pedido ${ped?.id ?? '?'}: não avisado — ${e?.message ?? e}`);
      const motivo = `o WhatsApp recusou: ${String(e?.message ?? e).slice(0, 160)}`;
      this.registrarAviso(tenantId, ped.id, 'cliente_whatsapp', evento, 'nao_enviado', motivo);
      return { saiu: false, motivo };
    }
  }

  /**
   * Um aviso ao cliente pela via da LOJA: oficial → `avisoPelaOficial` (o cliente da 99, que nunca conversou com a loja,
   * recebe o modelo no celular que a 99 mandou); WhatsApp por QR → o próprio Regem manda o texto pela Evolution com o link
   * escrito no fim (o n8n não trata estes avisos). O cliente do cardápio digital também vê o aviso no cardápio online; o da
   * 99 e o do Anota AI não têm cardápio online. `link` = o botão/link do aviso; sem ele, o rastreio do pedido.
   */
  private async enviarPeloWhatsappDaLoja(
    tenantId: string,
    p: any,
    evento: string,
    link: { url: string; rotulo: string } | null,
    eventoDoModelo?: string,
  ): Promise<{ saiu: boolean; motivo?: string }> {
    const semCardapioOnline = ['99food', 'anotaai'].includes(String(p.canal ?? ''));
    const nao = (motivo: string) => {
      this.registrarAviso(tenantId, p.id, 'cliente_whatsapp', evento, 'nao_enviado', motivo);
      return { saiu: false, motivo };
    };
    const [cfg] = await this.db.select({ provedor: cardapioConfig.provedor }).from(cardapioConfig).where(eq(cardapioConfig.tenantId, tenantId));
    if ((cfg?.provedor ?? 'evolution') === 'cloud') {
      if (!semCardapioOnline) await this.gravarNotificacaoPedido(tenantId, p, evento);
      return this.avisoPelaOficial(tenantId, p, evento, { paraOTelefone: semCardapioOnline, link: link ?? undefined, eventoDoModelo });
    }
    if (!this.whatsappQr) return nao('o WhatsApp da loja não está disponível neste servidor');
    const para = telefoneE164(p.clienteTelefone);
    if (!para) return nao('o telefone do cliente não é um celular do Brasil');
    const t = DeliveryService.textoNotificacao(evento, { ...p, semBotao: true });
    const url = link?.url ?? (p.rastreioToken ? `${this.basePublica()}/r/${p.rastreioToken}` : null);
    const rotulo = evento === 'saiu_entrega' ? 'Acompanhe aqui' : 'Veja onde ele está';
    // A resposta do entregador a um aviso (mig 391) vai sem link: o "cheguei" e o "voltando com o que faltou" não pedem
    // o rastreio (depois da entrega ele já mostra "entregue").
    const fim = url && !['chegando', 'retirada_esperando', 'pronto_retirada', 'hora_nova', 'oferta_pix'].includes(evento) && !evento.startsWith('entregador_') ? `\n\n${rotulo}: ${url}` : '';
    await this.whatsappQr.enviar(tenantId, para.slice(1), `*${t.titulo}*\n${t.texto}${fim}`);
    if (!semCardapioOnline) await this.gravarNotificacaoPedido(tenantId, p, evento);
    this.registrarAviso(tenantId, p.id, 'cliente_whatsapp', evento, 'enviado');
    return { saiu: true };
  }

  /**
   * O botão "Entregador sem contato" do painel: na nuvem, avisa na hora; no servidor da loja, pede à nuvem (a mesma fila
   * do aviso de status, `aviso-da-loja`) e responde que foi pedido — o resultado fica na linha do tempo do pedido.
   */
  async avisarSemContatoPeloPainel(tenantId: string, pedidoId: string): Promise<{ ok: boolean; saiu?: boolean; motivo?: string; pelaNuvem?: boolean }> {
    if (!ehServidorLocal()) {
      const r = await this.avisarSemContato(tenantId, pedidoId);
      return { ok: true, ...r };
    }
    const [ped] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.tipo !== 'entrega' || ped.status !== 'despachado') throw new BadRequestException('O pedido não está a caminho do cliente.');
    if (DeliveryService.grupoCanal(String(ped.canal ?? '')) !== 'regem')
      throw new BadRequestException('Pedido de outro canal: fale com o cliente pelo app do canal.');
    // A nuvem tenta por alguns minutos (quando a internet volta); o botão não espera por isso.
    void this.encaminharAvisoParaNuvem(tenantId, ped, 'sem_contato').catch((e: any) =>
      this.logger.warn(`[aviso-sem-contato] pedido ${pedidoId}: o pedido à nuvem falhou — ${e?.message ?? e}`),
    );
    return { ok: true, pelaNuvem: true };
  }

  /** O primeiro nome para o modelo ("Oi {{1}}"); sem nome, "Cliente". */
  static primeiroNome(nome: unknown): string {
    return String(nome ?? '').trim().split(/\s+/)[0] || 'Cliente';
  }

  // Mapeia o status do pedido para o EVENTO de aviso ao cliente (= evento do template de
  // utilidade). Retorna null quando o status não gera aviso (ex.: 'novo', ou 'pronto' de
  // ENTREGA — aí o cliente é avisado no 'despachado'/saiu para entrega).
  private static eventoDeStatus(status: string, tipo: string, evento: string): string | null {
    if (evento === 'atrasado') return 'atrasado';
    // A confirmação do pedido agendado (mig 455): no aceite, antes do preparo.
    if (evento === 'agendado') return 'agendado';
    // O horário do pedido agendado mudou (mig 455, G6).
    if (evento === 'agendado_horario') return 'agendado_horario';
    switch (status) {
      case 'confirmado': return 'confirmado';
      case 'pronto': return tipo === 'retirada' ? 'pronto_retirada' : null;
      case 'despachado': return 'saiu_entrega';
      case 'concluido':
      case 'entregue': return 'entregue';
      case 'cancelado': return 'cancelado';
      default: return null;
    }
  }

  // Nome do template de UTILIDADE aprovado para um evento de status (ou null).
  private async templateDoEvento(tenantId: string, evento: string): Promise<string | null> {
    const [row] = await this.db
      .select({ nome: whatsappTemplate.nome })
      .from(whatsappTemplate)
      .where(and(eq(whatsappTemplate.tenantId, tenantId), eq(whatsappTemplate.evento, evento), eq(whatsappTemplate.status, 'aprovado')))
      .limit(1);
    return row?.nome ?? null;
  }

  private basePublica(): string {
    return (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/$/, '');
  }

  // Grava a notificação IN-APP do status no histórico do cliente (cardápio). Cloud-only:
  // no edge a tabela não existe e o cliente não acompanha por lá. Best-effort.
  private async gravarNotificacaoPedido(
    tenantId: string,
    ped: any,
    eventoStatus: string | null,
    pronto?: { titulo: string; texto: string }, // o aviso que já chega escrito (`avisoLivrePelaOficial`)
  ): Promise<void> {
    if (ehServidorLocal()) return; // era `EDGE_MODE === '1'` — nunca verdadeiro (o instalador grava 'true')
    if (!eventoStatus) return;
    try {
      const [row] = await this.db
        .select({ clienteId: pedidoExterno.clienteId, rastreioToken: pedidoExterno.rastreioToken })
        .from(pedidoExterno)
        .where(eq(pedidoExterno.id, ped.id));
      if (!row?.clienteId) {
        // pedido sem cliente identificado — não há onde mostrar
        this.registrarAviso(tenantId, ped.id, 'cliente_cardapio', eventoStatus, 'nao_enviado', 'pedido sem cliente identificado: não há onde mostrar o aviso');
        return;
      }
      const t = pronto ?? DeliveryService.textoNotificacao(eventoStatus, ped);
      // A posição do entregador (09/11/2026) também leva ao rastreio: lá o cliente vê o entregador ao vivo no mapa.
      // O "está indo até você" (a vez do cliente, 07/12/2026) também: agora a página mostra o entregador.
      const rastreioUrl =
        (eventoStatus === 'saiu_entrega' || eventoStatus === 'posicao_entregador' || eventoStatus === 'indo_ate_voce') && row.rastreioToken
          ? `${this.basePublica()}/r/${row.rastreioToken}`
          : null;
      await this.db.insert(pedidoNotificacao).values({
        tenantId,
        pedidoExternoId: ped.id,
        clienteId: row.clienteId,
        evento: eventoStatus,
        titulo: t.titulo,
        texto: t.texto,
        rastreioUrl,
      });
      this.registrarAviso(tenantId, ped.id, 'cliente_cardapio', eventoStatus, 'enviado');
    } catch (e: any) {
      /* best-effort: um aviso in-app não pode quebrar a mudança de status */
      this.registrarAviso(tenantId, ped.id, 'cliente_cardapio', eventoStatus, 'falhou', `aviso no cardápio não gravado (${e?.code ?? 'erro'})`);
    }
  }

  // Texto pt-BR do aviso in-app por evento. #NNN = displayId do pedido quando houver.
  private static textoNotificacao(evento: string, ped: any): { titulo: string; texto: string } {
    // O número que já vem com "#" (o `#${numero}` do ingest sem número do canal) não ganha outro: "pedido ##23" (C10 da 16ª rodada).
    const numeroDoPedido = String(ped.displayId ?? '').replace(/^#+/, '').trim();
    const ref = numeroDoPedido ? ` #${numeroDoPedido}` : '';
    // Quem autorizou (o gestor, pela senha) é da loja: não vai para o cliente.
    const motivoLimpo = String(ped.motivoCancelamento ?? '')
      .replace(/\s*\(?autorizado por [^)]*\)?\s*$/i, '')
      .trim();
    const motivo = motivoLimpo ? ` Motivo: ${motivoLimpo.replace(/[.!]+$/, '')}.` : '';
    // O código de entrega lembrado a quem vai receber o pedido (01/11/2026). Sem asterisco: o texto também vai ao
    // cardápio online, que não formata.
    const codigo = DeliveryService.codigoParaLembrar(ped);
    // O cliente da 99 pelo WhatsApp da loja (mig 388): o código de entrega é o que a 99 mostra no app dela — o Regem não o
    // conhece (a 99 não manda); o aviso lembra onde ele está.
    const lembrete99 = String(ped.canal ?? '') === '99food' ? '\n🔑 Na entrega, informe ao entregador o código que aparece no app da 99.' : '';
    // Pela via por QR o link vai escrito no fim (não há botão).
    const abaixo = ped.semBotao ? 'pelo link abaixo' : 'pelo botão abaixo';
    // UM AVISO SÓ NO ACEITE (regra do dono, 05/12/2026): o código de entrega vai no próprio aviso de pedido aceito ("em
    // produção" ou "agendado") — antes ia numa segunda mensagem, 1 s depois (`enviarCodigoDeEntrega`).
    const guardeOCodigo = codigo ? `\n🔑 Código de entrega: ${codigo}. Informe ao entregador quando ele chegar.` : '';
    switch (evento) {
      case 'confirmado': return { titulo: 'Pedido em produção', texto: `Recebemos seu pedido${ref} e ele já está em produção. 👨‍🍳${guardeOCodigo}` };
      // O pedido agendado (mig 455): a confirmação no aceite — o horário, o começo do preparo e como mudar.
      case 'agendado': {
        const quando = ped.agendamento ? quandoDoAgendado(new Date(ped.agendamento)) : null;
        const comeca = ped.agendadoComeca ? emSaoPaulo(new Date(ped.agendadoComeca)).hora : null;
        return {
          titulo: 'Pedido agendado 🗓️',
          texto:
            `Seu pedido${ref} está agendado${quando ? ` para ${quando.texto} (chega entre ${quando.hora} e ${quando.ate})` : ''}.` +
            `${comeca ? ` A cozinha começa às ${comeca} e avisamos quando entrar em preparo.` : ''} Para mudar o horário ou cancelar, fale com a gente por aqui.` +
            guardeOCodigo,
        };
      }
      // O horário do pedido agendado mudou (mig 455, G6).
      case 'agendado_horario': {
        const quando = ped.agendamento ? quandoDoAgendado(new Date(ped.agendamento)) : null;
        const comeca = ped.agendadoComeca ? emSaoPaulo(new Date(ped.agendadoComeca)).hora : null;
        return {
          titulo: 'Horário do pedido mudou 🗓️',
          texto: `Pronto! Seu pedido${ref} agora está agendado${quando ? ` para ${quando.texto} (chega entre ${quando.hora} e ${quando.ate})` : ''}.${comeca ? ` A cozinha começa às ${comeca}.` : ''}`,
        };
      }
      case 'pronto_retirada': return { titulo: 'Pedido pronto', texto: `Seu pedido${ref} está pronto para retirada! 🎉` };
      // Pronto e ninguém buscou (mig 629): até quando fica guardado; quem já pagou não ouve que vai ser cancelado.
      case 'retirada_esperando':
        return {
          titulo: 'Seu pedido está esperando',
          texto: textoDoAviso({
            nome: ped.clienteNome,
            numero: ped.displayId,
            ate: horaNoFuso(new Date(ped.guardadoAte ?? Date.now())),
            pago: pedidoJaPago(ped),
            semBotao: ped.semBotao === true,
          }),
        };
      case 'saiu_entrega': {
        // O entregador de fora (mig 656): o cliente sabe quem leva, a que horas e o que ele vai pedir na porta.
        if (ped.deFora) {
          const chega = ped.previsaoChegada ? ` Chega por volta das ${ped.previsaoChegada}.` : '';
          return {
            titulo: 'Saiu para entrega',
            texto: `Seu pedido${ref} saiu para entrega com um entregador parceiro, ${ped.deFora.doServico}! 🛵${chega} Acompanhe a chegada ${abaixo}.${ped.deFora.codigo ? '\n🔑 Na porta, ele pede os 4 últimos números do seu telefone.' : ''}`,
          };
        }
        const lembrete = codigo ? `\n🔑 Código de entrega: ${codigo}. Informe ao entregador para liberar o pedido.` : lembrete99;
        // A VEZ DO CLIENTE (07/12/2026): o entregador tem outra entrega antes desta — sem previsão e sem prometer o mapa agora;
        // nunca quantas entregas nem em que lugar da fila. O segundo aviso e o mapa, só com o entregador que usa o app (ERR-1950).
        if (ped.aguardaAVez) {
          const depois = ped.avisaNaVez ? ' Quando ele estiver vindo até você, avisamos por aqui e o mapa mostra onde ele está.' : '';
          return { titulo: 'Saiu para entrega', texto: `Seu pedido${ref} já está na rua com o entregador! 🛵${depois} Acompanhe o pedido ${abaixo}.${lembrete}` };
        }
        // A hora prevista (`horaPrevistaDeChegada`), quando deu para prever na hora do aviso.
        const chega = ped.previsaoChegada ? ` Chega por volta das ${ped.previsaoChegada}.` : '';
        return { titulo: 'Saiu para entrega', texto: `Seu pedido${ref} saiu para entrega! 🛵${chega} Acompanhe a chegada ${abaixo}.${lembrete}` };
      }
      // A vez do cliente chegou (07/12/2026): o entregador terminou a entrega de antes e vem para cá. O nome, só se ELE autorizou.
      case 'indo_ate_voce': {
        const nome = String(ped.chegandoEntregadorNome ?? '').trim();
        const quem = nome ? `O entregador ${nome}` : 'O entregador';
        const lembrete = codigo ? `\n🔑 Código de entrega: ${codigo}. Informe ao entregador para liberar o pedido.` : lembrete99;
        const chega = ped.previsaoChegada ? ` Chega por volta das ${ped.previsaoChegada}.` : '';
        return { titulo: 'O entregador está indo até você', texto: `${quem} está indo até você com o seu pedido${ref}! 🛵${chega} Acompanhe a chegada ${abaixo}.${lembrete}` };
      }
      // A resposta do entregador a um aviso do atendimento (mig 391): o mesmo texto do chat do iFood/99.
      case 'entregador_a_caminho':
      case 'entregador_cheguei':
      case 'entregador_imprevisto':
        return textoDaResposta(evento.slice('entregador_'.length) as RespostaAoCliente, { ref, depoisDaEntrega: ped.depoisDaEntrega === true });
      case 'posicao_entregador': {
        // O entregador chegou perto e não acha o endereço (pedido do dono, 09/11/2026): manda a posição dele. O nome, só
        // se ELE autorizou no app ("Compartilhar meu contato").
        const nome = String(ped.chegandoEntregadorNome ?? '').trim();
        const quem = nome ? `O entregador ${nome}` : 'O entregador';
        const lembrete = codigo ? `\n🔑 Não esqueça do código ${codigo} para liberar o pedido.` : lembrete99;
        return {
          titulo: 'O entregador está perto de você',
          texto: `${quem} está com o seu pedido${ref} perto do endereço e não está encontrando o local. Veja onde ele está ${abaixo} e responda esta mensagem para ajudar.${lembrete}`,
        };
      }
      case 'entregue': return { titulo: 'Pedido entregue', texto: `Seu pedido${ref} foi entregue. Bom apetite! 💛` };
      case 'cancelado': {
        // Pago no Pix ONLINE (o cardápio, o robô): o estorno é automático — todo cancelado pago assim entra na fila do
        // `EstornoPixService` (a cada minuto, sem ajuste; o cancelamento já trava depois de 89 dias). O cliente fica sabendo
        // no mesmo aviso (pedido do dono, 26/11/2026). O modelo da Meta (fora das 24 h) tem o texto fixo e não leva.
        const estorno = pagoNoPixOnline(ped) ? ' O valor pago no Pix será estornado automaticamente, para a mesma conta de onde saiu.' : '';
        return { titulo: 'Pedido cancelado', texto: `Seu pedido${ref} foi cancelado.${motivo}${estorno}` };
      }
      case 'atrasado': return { titulo: 'Pedido atrasando', texto: `Seu pedido${ref} está levando mais tempo que o previsto. Pedimos desculpas — já estamos correndo para concluir. 🙏` };
      // A loja vai esperar o entregador dela voltar (mig 656): a hora nova, dita antes de a prometida passar.
      case 'hora_nova':
        return { titulo: 'Seu pedido vai chegar um pouco depois', texto: `Seu pedido${ref} está pronto e vai chegar por volta das ${ped.previsaoChegada}. Desculpe a demora.` };
      // Pago, um entregador parceiro pode levar (mig 656): o toque volta como a resposta do cliente.
      case 'oferta_pix':
        return {
          titulo: 'Quer receber mais cedo?',
          texto: `O nosso entregador vai demorar com o seu pedido${ref}. Se você pagar agora no Pix, ele pode ir com um entregador parceiro e chegar mais cedo. O valor é o mesmo.${ped.semBotao ? ' Responda "Pagar no Pix" ou "Prefiro esperar".' : ''}`,
        };
      case 'chegando': {
        // O nome e o contato do entregador só vêm quando ELE autorizou no app ("Compartilhar meu contato").
        const nome = String(ped.chegandoEntregadorNome ?? '').trim();
        const tel = String(ped.chegandoEntregadorTelefone ?? '').replace(/\D/g, '');
        const quem = nome ? `O entregador ${nome}${tel ? ` (${tel})` : ''}` : 'O entregador';
        const lembrete = codigo ? `\n🔑 Tenha em mãos o código ${codigo} para liberar o pedido.` : lembrete99;
        return { titulo: 'Pedido chegando', texto: `Seu pedido${ref} está chegando! 🛵 ${quem} está a poucos minutos daí.${lembrete}` };
      }
      case 'chegando_portaria': {
        // O aviso da portaria (mig 527): o endereço é de prédio — o cliente fica sabendo antes e a mensagem pergunta se ele
        // pode aguardar na portaria. O nome e o contato do entregador, só se ELE autorizou no app.
        const nome = String(ped.chegandoEntregadorNome ?? '').trim();
        const tel = String(ped.chegandoEntregadorTelefone ?? '').replace(/\D/g, '');
        const quem = nome ? `O entregador ${nome}${tel ? ` (${tel})` : ''}` : 'O entregador';
        const min = Math.round(Number(ped.chegandoMinutos));
        const quando = Number.isFinite(min) && min > 0 ? `chega em cerca de ${min} ${min === 1 ? 'minuto' : 'minutos'}` : 'chega em poucos minutos';
        const lembrete = codigo ? `\n🔑 Tenha em mãos o código ${codigo} para liberar o pedido.` : lembrete99;
        // Pago: ele pode deixar na portaria (o botão "Deixe na portaria"); a pagar: o entregador precisa encontrar o cliente.
        const pergunta = pedidoJaPago(ped)
          ? 'Você pode aguardar na portaria? Se preferir, ele deixa o pedido lá.'
          : 'Você pode aguardar na portaria? O pagamento é na entrega.';
        return { titulo: 'Pedido chegando', texto: `Seu pedido${ref} está chegando! 🛵 ${quem} ${quando}. ${pergunta}${lembrete}` };
      }
      case 'sem_contato': {
        // Bloco 3: o entregador não conseguiu falar com o cliente. O nome e o contato, só se ELE autorizou no app.
        const nome = String(ped.chegandoEntregadorNome ?? '').trim();
        const tel = String(ped.chegandoEntregadorTelefone ?? '').replace(/\D/g, '');
        const quem = nome ? `O entregador ${nome}` : 'O entregador';
        const contato = tel ? ` O telefone dele é ${tel}.` : '';
        const lembrete = codigo ? `\n🔑 Não esqueça do código ${codigo} para liberar o pedido.` : lembrete99;
        return {
          titulo: 'O entregador está tentando falar com você',
          texto: `${quem} está com o seu pedido${ref} e não conseguiu falar com você.${contato} Responda esta mensagem para combinar a entrega.${lembrete}`,
        };
      }
      default: return { titulo: 'Atualização do pedido', texto: `Seu pedido${ref} teve uma atualização.` };
    }
  }

  /** O título, no cardápio online, dos avisos que chegam com o texto pronto (as encomendas com sinal). */
  private static readonly TITULO_DO_AVISO_LIVRE: Record<string, string> = {
    encomenda_sinal_pago: 'Encomenda confirmada',
    encomenda_lembrete_cancelamento: 'Prazo para cancelar a encomenda',
    encomenda_sinal_link: 'Pague o sinal da encomenda',
  };

  /**
   * O aviso que ia pelo n8n, na loja da API oficial (30/12/2026, ERR-2115): o n8n manda pelo número de antes da troca, que o cliente
   * não conhece. O texto pronto (encomenda com sinal) fica no cardápio online e vai pelo número oficial a quem escreveu para a loja nas
   * últimas 24 h; fora delas, a Meta só aceita modelo aprovado, e estes avisos não têm. Sem texto pronto, não há o que mandar.
   */
  private async avisoLivrePelaOficial(
    tenantId: string,
    payload: Record<string, unknown>,
    registrar: (resultado: 'enviado' | 'falhou' | 'nao_enviado', motivo?: string | null) => void,
  ): Promise<{ saiu: boolean; motivo?: string }> {
    const nao = (motivo: string, resultado: 'falhou' | 'nao_enviado' = 'nao_enviado') => {
      registrar(resultado, motivo);
      return { saiu: false, motivo };
    };
    if (ehServidorLocal() || !this.whatsappOficial) return nao('o WhatsApp oficial só sai pela nuvem, e ela não atendeu — o cliente ficou sem este aviso');
    const evento = String(payload?.evento ?? '');
    const texto = String(payload?.texto ?? '').trim();
    if (!texto) return nao('a loja usa a API oficial, e este aviso só existe no robô antigo');
    const titulo = DeliveryService.TITULO_DO_AVISO_LIVRE[evento] ?? 'Aviso da loja';
    if (payload.pedidoId) await this.gravarNotificacaoPedido(tenantId, { id: String(payload.pedidoId) }, evento, { titulo, texto });
    const para = await conversaAbertaCom(this.db, tenantId, String(payload.telefone ?? ''));
    if (!para) return nao('o cliente não escreveu para a loja nas últimas 24 h: o aviso ficou no cardápio online');
    try {
      await this.whatsappOficial.enviarTexto(tenantId, para, texto);
    } catch (e: any) {
      return nao(`o WhatsApp oficial recusou: ${String(e?.message ?? e).slice(0, 160)}`, 'falhou');
    }
    registrar('enviado');
    return { saiu: true };
  }

  // Envia um payload arbitrário ao webhook n8n da loja (canal 'n8n', URL em
  // merchant_id, HMAC em client_secret). Público: outros módulos (encomenda/sinal)
  // reusam para avisos de WhatsApp. Sempre carimba `em`. No-op se não configurado.
  // Responde se o aviso SAIU para o robô (`saiu`), ou por que não saiu — a resposta do robô fica no registro.
  // Na loja da API oficial nada vai ao n8n (ERR-2115): o aviso sai pelo número oficial (`avisoLivrePelaOficial`).
  async notificarN8n(tenantId: string, payload: Record<string, unknown>): Promise<{ saiu: boolean; motivo?: string }> {
    const evento = String(payload?.evento ?? 'status');
    // Registro na linha do tempo do pedido (mig 305): só quando o aviso é de um pedido e o status
    // gera aviso ao cliente (`eventoStatus: null` = o robô recebe, mas não fala com o cliente).
    const semAviso = 'eventoStatus' in (payload ?? {}) && payload.eventoStatus == null;
    const registrar = (resultado: 'enviado' | 'falhou' | 'nao_enviado', motivo?: string | null, http?: number | null) => {
      if (!semAviso) this.registrarAviso(tenantId, payload?.pedidoId, 'cliente_whatsapp', String(payload?.eventoStatus ?? evento), resultado, motivo, http);
    };
    // A AVALIAÇÃO DO ATENDENTE (Q1, `common/avaliacao-do-atendente.ts`): a empresa de avaliação não tem n8n — sem esta trava, o
    // aviso cairia no webhook GLOBAL (`OTP_WEBHOOK_URL`) e iria ao telefone simulado. Nada sai.
    if (ehEmpresaDeAvaliacao(tenantId)) {
      registrar('nao_enviado', 'empresa de avaliação do atendente: nada sai');
      return { saiu: false, motivo: 'avaliacao' };
    }
    try {
      if (await this.lojaNaOficial(tenantId)) return await this.avisoLivrePelaOficial(tenantId, payload, registrar);
      const [row] = await this.db
        .select()
        .from(integracao)
        .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, 'n8n')));
      // URL do webhook: integração n8n da loja (com secret p/ HMAC) OU fallback global
      // OTP_WEBHOOK_URL — ESSENCIAL no EDGE, que NÃO sincroniza a tabela `integracao`.
      // Sem isto, status/código/cancelado disparados no edge (modo local) nunca chegam
      // ao n8n → cliente fica sem WhatsApp. (o cliente.service já usa o mesmo fallback.)
      const temIntegracao = !!(row?.ativo && row.merchantId);
      const url = temIntegracao ? row!.merchantId : process.env.OTP_WEBHOOK_URL;
      const fonte = temIntegracao ? 'integracao' : 'env';
      const host = (() => {
        try {
          return new URL(String(url)).host;
        } catch {
          return String(url);
        }
      })();
      if (!url) {
        this.logger.warn(`[n8n-aviso] evento=${evento} SEM URL (integração n8n inativa e OTP_WEBHOOK_URL vazio)`);
        const motivo = 'o robô de WhatsApp não está configurado para esta loja';
        registrar('nao_enviado', motivo);
        return { saiu: false, motivo };
      }
      // Anti-SSRF: a URL vem do lojista — bloqueia IP privado/local/metadata cloud.
      if (!(await urlPublicaSegura(url))) {
        this.logger.warn(`[n8n-aviso] evento=${evento} BLOQUEADO (URL não-pública): ${host}`);
        const motivo = 'o endereço do robô de WhatsApp foi bloqueado (não é público)';
        registrar('nao_enviado', motivo);
        return { saiu: false, motivo };
      }
      // O aviso pode sair pela Evolution no número em coexistência: o eco dele não é a loja assumindo a conversa
      // (não pausa o robô — ERR-332). Só o aviso que fala com o cliente (`eventoStatus: null` não fala).
      if (!semAviso && payload?.telefone) marcarAvisoAutomatico(tenantId, payload.telefone);
      const body = JSON.stringify({ em: new Date().toISOString(), ...payload });
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const secret = temIntegracao ? row!.clientSecret : undefined;
      if (secret)
        headers['X-Regem-Signature'] = createHmac('sha256', secret).update(body).digest('hex');
      // Telemetria: loga pra ONDE foi (host + fonte) e o que o n8n RESPONDEU, sem
      // bloquear o fluxo do pedido. Aparece no log do regem-api (Dokploy → aba Logs).
      // `redirect: 'manual'`: a trava confere só o endereço cadastrado — um redirecionamento do destino
      // levaria o aviso para a rede interna sem passar por ela.
      fetchNoIpConferido(url, { method: 'POST', headers, body })
        .then(async (res) => {
          const txt = await res.text().catch(() => '');
          const linha = `[n8n-aviso] evento=${evento} fonte=${fonte} → ${host} status=${res.status} ${txt.slice(0, 200)}`;
          if (res.ok) this.logger.log(linha);
          else this.logger.warn(linha);
          // "enviado" = o robô RECEBEU o aviso; a entrega no WhatsApp é com ele.
          if (res.ok) registrar('enviado', null, res.status);
          else registrar('falhou', `o robô de WhatsApp respondeu HTTP ${res.status}`, res.status);
        })
        .catch((e: any) => {
          this.logger.warn(`[n8n-aviso] evento=${evento} fonte=${fonte} → ${host} FALHOU: ${e?.message ?? e}`);
          registrar('falhou', 'o robô de WhatsApp não respondeu');
        });
      return { saiu: true };
    } catch (e: any) {
      this.logger.warn(`[n8n-aviso] evento=${evento} erro interno: ${e?.message ?? e}`);
      return { saiu: false, motivo: 'erro ao montar o aviso' };
    }
  }

  // Lista as integrações — SECRETS MASCARADOS (nunca voltam em texto).
  async listarIntegracoes(tenantId: string) {
    const rows = await this.db
      .select()
      .from(integracao)
      .where(eq(integracao.tenantId, tenantId));
    const porCanal = new Map(rows.map((r) => [r.canal, r]));
    // Sempre devolve os canais conhecidos (mesmo sem config), + extras salvos.
    const canais = [
      ...DeliveryService.CANAIS_INTEGRACAO,
      ...rows.map((r) => r.canal).filter((c) => !DeliveryService.CANAIS_INTEGRACAO.includes(c)),
    ];
    return canais.map((canal) => {
      const r: any = porCanal.get(canal);
      return {
        canal,
        ativo: !!r?.ativo,
        unidadeId: r?.unidadeId ?? null,
        merchantId: r?.merchantId ?? null,
        clientId: r?.clientId ?? null,
        cor: r?.config?.cor ?? null, // cor de identificação no kanban
        temSecret: !!r?.clientSecret,
        temToken: !!r?.token,
        // Estado do pedido de integração (Anota Aí/iFood): pendente | conectado |
        // recusado | pendente_remocao | removido — usado pelo card do cliente.
        // iFood ativo com merchant, mas sem pedido formal (conectado "por fora"),
        // conta como 'conectado' — senão o card mostra "Solicitar" com a integração no ar.
        pedidoStatus:
          r?.config?.pedidoIntegracao?.status ??
          (canal === 'ifood' && r?.ativo && r?.merchantId ? 'conectado' : null),
        updatedAt: r?.updatedAt ?? null,
      };
    });
  }

  // Upsert por (tenant, canal). Secret/token só são alterados quando um NOVO
  // valor não-vazio é enviado — senão o valor atual é preservado.
  async salvarIntegracao(tenantId: string, dto: any) {
    const canal = String(dto?.canal ?? '').trim();
    if (!canal) throw new BadRequestException('Canal obrigatório.');
    const [atual] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, canal)));
    const secretNovo = typeof dto.clientSecret === 'string' && dto.clientSecret.trim() ? dto.clientSecret.trim() : undefined;
    const tokenNovo = typeof dto.token === 'string' && dto.token.trim() ? dto.token.trim() : undefined;
    // Cor de identificação (kanban) — guardada no config jsonb, preservando o resto.
    // dto.cor: string preenchida = definir; '' = usar padrão (limpar); ausente = manter.
    const corDef = typeof dto.cor === 'string' ? dto.cor.trim() : undefined;
    // Só a chave da cor, mesclada no banco (ERR-475): regravar a cópia apagava o que o poller do canal gravou no meio
    // (um cancelamento pendente, o token renovado, o cursor).
    const config: Record<string, unknown> = corDef ? { cor: corDef } : {};
    const tirarDoConfig = corDef === '' ? ['cor'] : [];
    // iFood tem fluxo PRÓPRIO (parceiro): ativação/merchant só via
    // /integracoes/ifood/solicitar + /distribuicao/.../resolver. Pela rota genérica
    // só deixamos ajustar campos benignos (ex.: cor no kanban) — ativar por fora
    // deixaria a integração invisível na distribuição (sem pedidoIntegracao).
    const fluxoProprio = canal === 'ifood';
    // A loja da 99 é de UMA empresa: o app é global e o id basta para pegar o token dela (S2-02).
    if (canal === '99food' && dto.merchantId) {
      const [outra] = await foraDaEmpresa(this.db, this.db, (db) =>
        db
          .select({ id: integracao.id })
          .from(integracao)
          .where(and(eq(integracao.canal, canal), eq(integracao.merchantId, String(dto.merchantId)), ne(integracao.tenantId, tenantId))),
      );
      if (outra) throw new BadRequestException('Esta loja da 99 já está ligada a outra empresa.');
    }
    const vals: any = {
      ativo: fluxoProprio
        ? atual?.ativo ?? false
        : dto.ativo != null
          ? !!dto.ativo
          : atual?.ativo ?? false,
      merchantId: fluxoProprio ? atual?.merchantId ?? null : dto.merchantId ?? atual?.merchantId ?? null,
      clientId: fluxoProprio ? atual?.clientId ?? null : dto.clientId ?? atual?.clientId ?? null,
      clientSecret: fluxoProprio ? atual?.clientSecret ?? null : secretNovo ?? atual?.clientSecret ?? null,
      token: fluxoProprio ? atual?.token ?? null : tokenNovo ?? atual?.token ?? null,
    };
    if (canal === CANAL_REDE) Object.assign(vals, DeliveryService.valoresDaRede(dto, atual, secretNovo));
    // iFood: as colunas são do fluxo próprio e só voltariam com o valor da cópia — o token renovado pelo poller no meio
    // voltaria ao velho. Não se regravam.
    if (fluxoProprio) for (const k of ['ativo', 'merchantId', 'clientId', 'clientSecret', 'token']) delete vals[k];
    if (atual) {
      await mesclarNoConfigDaIntegracao(this.db, atual.id, config, { tirar: tirarDoConfig, colunas: vals });
    } else {
      await this.db.insert(integracao).values({
        tenantId,
        unidadeId: dto.unidadeId ?? null,
        canal,
        ativo: false,
        ...vals,
        config,
        updatedAt: new Date(),
      });
    }
    return { ok: true };
  }

  // Rede (e.Rede): PV só com números; a chave de integração NUNCA em texto puro — cifrada (LIC-350), e recusada se o
  // servidor não tem a chave de proteção; liga/desliga só true/false (V15); ligar exige PV e chave. Toda recusa
  // acontece antes da gravação. O `token` não é usado.
  static valoresDaRede(dto: any, atual: any, chaveNova?: string) {
    const pvDigitado = dto.clientId != null ? String(dto.clientId).replace(/[\s.\-/]/g, '') : '';
    if (pvDigitado && !PV_VALIDO.test(pvDigitado))
      throw new BadRequestException('Informe o PV (número do estabelecimento na Rede) só com números.');
    const pv: string | null = pvDigitado || atual?.clientId || null;
    let guardada: string | null = atual?.clientSecret ?? null;
    if (chaveNova) {
      try {
        guardada = cifrarChaveRede(chaveNova);
      } catch (e) {
        if (e instanceof ChaveSegredosAusente) throw new ServiceUnavailableException(e.message);
        throw e;
      }
    }
    const ativo = dto.ativo != null ? exigirBooleano(dto.ativo, 'ativo') : !!atual?.ativo;
    if (ativo && (!pv || !guardada))
      throw new BadRequestException('Para ligar a Rede, informe o PV e a chave de integração.');
    return { ativo, clientId: pv, clientSecret: guardada, token: null };
  }

  // Testa a conexão de um gateway de PIX validando o token na API do provedor.
  // Usa o token do corpo (o que está no campo, ainda não salvo) ou, se vazio, o salvo.
  async testarGatewayPix(tenantId: string, canal: string, tokenBody?: string, clientIdBody?: string) {
    if (canal === CANAL_REDE) return this.testarRede(tenantId, tokenBody, clientIdBody);
    if (canal !== 'mercadopago' && canal !== 'pagseguro')
      throw new BadRequestException('Canal inválido para teste de PIX.');
    let token = String(tokenBody ?? '').trim();
    if (!token) {
      const [row] = await this.db
        .select({ token: integracao.token })
        .from(integracao)
        .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, canal)));
      token = row?.token ?? '';
    }
    if (!token)
      throw new BadRequestException('Cole o token no campo antes de testar (ou salve-o primeiro).');
    try {
      const r = canal === 'pagseguro' ? await validarTokenPagBank(token) : await validarTokenMP(token);
      return { ok: true as const, conta: r.conta ?? null };
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Token inválido');
    }
  }

  // "Testar conexão" da Rede: faz o login com o PV e a chave do campo (ou os salvos). Não cobra nada.
  private async testarRede(tenantId: string, chaveBody?: string, pvBody?: string) {
    const [row] = await this.db
      .select({ pv: integracao.clientId, guardada: integracao.clientSecret })
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL_REDE)));
    const pv = String(pvBody ?? '').replace(/[\s.\-/]/g, '') || row?.pv || '';
    if (!PV_VALIDO.test(pv)) throw new BadRequestException('Informe o PV (número do estabelecimento na Rede) só com números.');
    let chave = String(chaveBody ?? '').trim();
    if (!chave && row?.guardada) {
      try {
        chave = abrirChaveRede(row.guardada);
      } catch (e) {
        throw new ServiceUnavailableException(e instanceof Error ? e.message : 'Chave guardada indisponível.');
      }
    }
    if (!chave) throw new BadRequestException('Cole a chave de integração no campo antes de testar (ou salve-a primeiro).');
    try {
      const r = await validarCredencialRede({ pv, chave });
      return { ok: true as const, conta: r.conta };
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'PV ou chave inválidos');
    }
  }

  // Gateway de PIX primário (os outros são fallback). null = mercadopago (incumbente).
  async getPixPrioritario(tenantId: string) {
    const [row] = await this.db
      .select({ prio: cardapioConfig.pixGatewayPrioritario })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId))
      .limit(1);
    const g = DeliveryService.GATEWAYS_PIX.find((x) => x === row?.prio);
    return { gateway: g ?? 'mercadopago' };
  }

  async setPixPrioritario(tenantId: string, gateway: string) {
    // Ausente/desconhecido virava 'mercadopago' em silêncio (trocava o gateway da loja — ERR-042).
    if (!DeliveryService.GATEWAYS_PIX.some((x) => x === gateway))
      throw new BadRequestException('Informe o gateway: mercadopago, pagseguro ou rede.');
    const g = gateway;
    await this.db
      .update(cardapioConfig)
      .set({ pixGatewayPrioritario: g })
      .where(eq(cardapioConfig.tenantId, tenantId));
    return { gateway: g };
  }

  // Entregadores = colaboradores ativos com função cujo nome contém "entregador".
  // O entregador do pedido é desta empresa: com o id de outra, o rastreio mostrava o GPS ao vivo dele (S3-01).
  //
  // E o MEI PRESTADOR NÃO É MANDADO (frente 5 da contratação, CI-10): nenhuma porta da loja despacha direto com ele — 409
  // `PRESTADOR_ESCOLHE`, a loja oferece o pedido e ele aceita ou recusa. Passam só as portas em que ELE escolheu (o aceite da
  // oferta e o QR lido pelo app dele) e a correção de quem já levou (`trocarEntregador`): `oPrestadorEscolheu`, que nunca vem do
  // corpo da chamada.
  private async conferirEntregador(tenantId: string, id?: string | null, o: { oPrestadorEscolheu?: boolean } = {}) {
    if (!id) return;
    const ehUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id));
    const achados = ehUuid
      ? await this.db
          .select({ id: colaborador.id, nome: colaborador.nome, vinculo: colaborador.vinculo })
          .from(colaborador)
          .where(and(eq(colaborador.id, String(id)), eq(colaborador.tenantId, tenantId)))
      : [];
    if (!achados.length) throw new BadRequestException('Este entregador não é desta empresa.');
    if (!o.oPrestadorEscolheu && ehPrestador(achados[0].vinculo))
      throw new ConflictException({ code: CODIGO_PRESTADOR_ESCOLHE, message: msgPrestadorEscolhe(achados[0].nome) });
  }

  /**
   * AE-8 ("Quem leva?"): o pedido A RECEBER na porta, entregue pela loja, só sai com o entregador escolhido — senão o dinheiro
   * dele não cai no acerto de ninguém. Não pede: retirada, entrega da plataforma (iFood/99 levam), pedido pago (nada a acertar)
   * e a loja sem nenhum entregador cadastrado (a loja pequena despacha como sempre).
   */
  private async exigirQuemLeva(tenantId: string, ped: any, entregadorId?: string | null) {
    if (entregadorId || ped?.entregadorId) return;
    // A régua é a mesma que o KDS de despacho mostra (`pedeQuemLeva`, V74).
    if (!pedeQuemLeva(ped)) return;
    if (!(await this.temEntregadorCadastrado(tenantId))) return;
    throw new BadRequestException({
      code: 'QUEM_LEVA',
      message: 'Escolha quem leva este pedido: o pedido a receber na porta só sai com um entregador.',
    });
  }

  private async temEntregadorCadastrado(tenantId: string): Promise<boolean> {
    const r = await this.db.execute(sql`
      select 1
        from colaborador c
        join funcao f on f.id = c.funcao_id
       where c.tenant_id = ${tenantId} and c.status = 'ativo' and f.nome ilike '%entregador%'
       limit 1`);
    return ((r as any).rows ?? r).length > 0;
  }

  async listarEntregadores(tenantId: string) {
    return this.db
      .select({
        id: colaborador.id,
        nome: colaborador.nome,
        telefone: colaborador.telefone,
      })
      .from(colaborador)
      .innerJoin(funcao, eq(funcao.id, colaborador.funcaoId))
      .where(
        and(
          eq(colaborador.tenantId, tenantId),
          eq(colaborador.status, 'ativo'),
          ilike(funcao.nome, '%entregador%'),
        ),
      )
      .orderBy(colaborador.nome);
  }

  /**
   * O "QUEM LEVA?" (AE-8): os entregadores da empresa (a mesma régua do `listarEntregadores`), cada um com o que está EM ROTA
   * com ele agora — os pedidos que saíram com ele nas últimas 12 h e ainda não foram entregues — e a hora da saída mais antiga
   * deles ("em rota com 2 pedidos (saiu 18:30)"); sem nenhum, "na loja". A conta é uma só, agrupada, e unida aos nomes (V39).
   */
  async entregadoresParaDespacho(
    tenantId: string,
  ): Promise<{ id: string; nome: string; emRota: number; saiuEm: string | null; vinculo: string | null }[]> {
    const r: any = await this.db.execute(sql`
      with rota as (
        select p.entregador_id, count(*)::int as em_rota, min(p.despachado_em) as saiu_em
          from pedido_externo p
         where p.tenant_id = ${tenantId}::uuid and p.status = 'despachado' and p.entregador_id is not null
           and p.despachado_em > now() - interval '12 hours'
         group by p.entregador_id)
      select c.id::text as id, c.nome, c.vinculo::text as vinculo, coalesce(r.em_rota, 0)::int as em_rota, r.saiu_em
        from colaborador c
        join funcao f on f.id = c.funcao_id
        left join rota r on r.entregador_id = c.id
       where c.tenant_id = ${tenantId}::uuid and c.status = 'ativo' and f.nome ilike '%entregador%'
       order by c.nome, c.id`);
    return ((r.rows ?? r) as any[]).map((x) => ({
      id: String(x.id),
      nome: String(x.nome ?? ''),
      emRota: Number(x.em_rota) || 0,
      saiuEm: x.saiu_em ? new Date(x.saiu_em).toISOString() : null,
      vinculo: x.vinculo ?? null,
    }));
  }

  // A disponibilidade do MEI e a pasta do motofrete moram no `OfertaAoPrestadorService` (que depende deste): ele entrega a leitura
  // quando sobe. Sem ela (testes), ou sem resposta da nuvem no servidor da loja: `null` — a tela diz que não leu.
  private situacaoDosPrestadores?: (
    tenantId: string,
    pessoas: { id: string; vinculo: string | null }[],
  ) => Promise<Map<string, SituacaoNoDespacho> | null>;

  definirSituacaoDosPrestadores(fn: NonNullable<DeliveryService['situacaoDosPrestadores']>): void {
    this.situacaoDosPrestadores = fn;
  }

  /**
   * O "QUEM LEVA?" DO PAINEL E DO KDS com o que muda no MEI prestador (frente 5 da contratação): o vínculo, se ele está disponível
   * (só do MEI; `null` = não li) e a situação da pasta do motofrete. A lista nunca deixa de sair por causa disto (V37: o despacho
   * é o que importa): a falha vira aviso no log e `null` na tela.
   */
  async entregadoresDoQuemLeva(tenantId: string) {
    const pessoas = await this.entregadoresParaDespacho(tenantId);
    let situacao: Map<string, SituacaoNoDespacho> | null = null;
    try {
      situacao = (await this.situacaoDosPrestadores?.(tenantId, pessoas)) ?? null;
    } catch (e: any) {
      this.logger.warn(`"Quem leva?": a situação dos entregadores não foi lida — ${e?.message ?? e}`);
    }
    return pessoas.map((p) => {
      const s = situacao?.get(p.id);
      return { ...p, disponivel: disponivelNaTela(p.vinculo, s?.disponivel), pasta: s?.pasta ?? null };
    });
  }

  /**
   * O "QUEM LEVA?" DO PAINEL (AE-8): o que cada pedido escolhido tem a receber na porta — a MESMA comanda do acerto e do cartão do
   * KDS de despacho (`aReceberNoPainel`, V74) —, para o diálogo dizer "a receber R$ 55,00 em dinheiro · troco para R$ 100,00 ·
   * levar troco R$ 45,00" e se o pedido pode sair "Sem entregador (de fora)" (`pedeQuemLeva`, a régua do "Despachar"). Da loja em
   * uso (V4), até 50 de uma vez (o despacho de vários). Uma leitura só, com o `raw` enxuto. Sem nome de pessoa.
   */
  async aReceberParaDespacho(
    tenantId: string,
    atual: string | null,
    ids: string[],
  ): Promise<{
    pedidos: {
      pedidoId: string;
      numero: number | null;
      displayId: string | null;
      status: string;
      pago: boolean;
      pedeQuemLeva: boolean;
      aReceber: number;
      troco: number;
      partes: ParteNoDespacho[];
      semCusto?: true;
    }[];
  }> {
    const unicos = [...new Set(ids.filter(Boolean).map(String))];
    if (!unicos.length) return { pedidos: [] };
    const linhas = await this.db
      .select({
        id: pedidoExterno.id,
        numero: pedidoExterno.numero,
        displayId: pedidoExterno.displayId,
        tipo: pedidoExterno.tipo,
        canal: pedidoExterno.canal,
        status: pedidoExterno.status,
        pago: pedidoExterno.pago,
        total: pedidoExterno.total,
        desconto: pedidoExterno.desconto,
        descontos: pedidoExterno.descontos,
        valorPagoCliente: pedidoExterno.valorPagoCliente,
        trocoPara: pedidoExterno.trocoPara,
        pagamentos: pedidoExterno.pagamentos,
        formaPagamento: pedidoExterno.formaPagamento,
        bandeira: pedidoExterno.bandeira,
        sinalValor: pedidoExterno.sinalValor,
        sinalStatus: pedidoExterno.sinalStatus,
        raw: rawDoPagamento(),
      })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          inArray(pedidoExterno.id, unicos),
          isNull(pedidoExterno.deletedAt),
          condUnidadeOuRede(pedidoExterno.unidadeId, atual),
        ),
      );
    const porId = new Map(linhas.map((p) => [String(p.id), p]));
    // Na ordem que a tela pediu; o pedido de outra loja ou apagado não volta (a tela diz "não li").
    return {
      pedidos: unicos
        .filter((id) => porId.has(id))
        .map((id) => {
          const p = porId.get(id)!;
          return {
            pedidoId: id,
            numero: p.numero != null ? Number(p.numero) : null,
            displayId: p.displayId ?? null,
            status: String(p.status),
            pago: p.pago === true,
            ...aReceberNoPainel(p),
          };
        }),
    };
  }

  /**
   * O KDS DE DESPACHO (AE-8): o cartão de cada pedido de entrega da loja mostra o que há a receber na porta, as formas e o troco a
   * levar, e se o "Entregue ao entregador" pergunta quem leva — a MESMA comanda do acerto (`aReceberNoDespacho`). A fila do
   * despacho é lida a toda hora e o `raw` do iFood é grande: vêm só as colunas da conta e o `raw` enxuto (`rawDoPagamento`, o
   * mesmo do relatório dos pedidos). Uma leitura para a fila inteira (V39). Ficam fora: a retirada, a entrega da plataforma e a
   * comanda com dois pedidos de entrega vivos (o Painel despacha cada um; o KDS só entrega os cartões). Sem nome de pessoa.
   */
  async entregasDasComandas(tenantId: string, comandaIds: string[]): Promise<Map<string, EntregaNoDespacho>> {
    const ids = [...new Set(comandaIds.filter(Boolean).map(String))];
    const m = new Map<string, EntregaNoDespacho>();
    if (!ids.length) return m;
    const linhas = await this.db
      .select({
        id: pedidoExterno.id,
        comandaId: pedidoExterno.comandaId,
        tipo: pedidoExterno.tipo,
        canal: pedidoExterno.canal,
        status: pedidoExterno.status,
        entregadorId: pedidoExterno.entregadorId,
        pago: pedidoExterno.pago,
        total: pedidoExterno.total,
        desconto: pedidoExterno.desconto,
        descontos: pedidoExterno.descontos,
        valorPagoCliente: pedidoExterno.valorPagoCliente,
        trocoPara: pedidoExterno.trocoPara,
        pagamentos: pedidoExterno.pagamentos,
        formaPagamento: pedidoExterno.formaPagamento,
        bandeira: pedidoExterno.bandeira,
        sinalValor: pedidoExterno.sinalValor,
        sinalStatus: pedidoExterno.sinalStatus,
        raw: rawDoPagamento(),
      })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          inArray(pedidoExterno.comandaId, ids),
          isNull(pedidoExterno.deletedAt),
          inArray(pedidoExterno.status, ['confirmado', 'pronto', 'despachado']),
        ),
      );
    const porComanda = new Map<string, any[]>();
    for (const p of linhas) {
      const modo = modoEntrega(p);
      if (modo === 'retirada' || modo === 'logistica_canal') continue;
      const c = String(p.comandaId);
      porComanda.set(c, [...(porComanda.get(c) ?? []), p]);
    }
    for (const [comandaId, ps] of porComanda) {
      if (ps.length !== 1) continue;
      // `jaTemQuemLeva`: o entregador leu o QR antes do despacho (a reserva da fila) — o KDS não pergunta, como o Painel (AE-8).
      m.set(comandaId, { status: String(ps[0].status), jaTemQuemLeva: !!ps[0].entregadorId, ...aReceberNoDespacho(ps[0]) });
    }
    return m;
  }

  /**
   * O "QUEM LEVA?" DO KDS, ANTES DE O KDS GRAVAR (AE-8, V86): o pedido de entrega da loja desta comanda, com as MESMAS recusas do
   * "Despachar" do Painel — a trava do cliente (mig 517), o entregador de outra empresa (S3-01) e o pedido a receber sem quem leva.
   * `null` = nada a despachar por aqui (retirada, a plataforma leva, comanda do balcão, pedido já concluído): o KDS só entrega os
   * cartões, como antes. O pedido que já saiu (o QR do entregador) não recusa: o despacho depois diz com quem ele foi. Dois pedidos
   * de entrega vivos na mesma comanda: 409 — o Painel despacha cada um.
   */
  async conferirQuemLevaDoKds(tenantId: string, comandaId: string, entregadorId: string | null): Promise<{ pedidoId: string } | null> {
    const lidos = await this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          eq(pedidoExterno.comandaId, comandaId),
          isNull(pedidoExterno.deletedAt),
          inArray(pedidoExterno.status, ['confirmado', 'pronto', 'despachado']),
        ),
      );
    const daLoja = lidos.filter((p) => {
      const modo = modoEntrega(p);
      return modo !== 'retirada' && modo !== 'logistica_canal';
    });
    if (!daLoja.length) return null;
    if (daLoja.length > 1)
      throw new ConflictException({ code: 'DOIS_PEDIDOS', message: 'Esta comanda tem dois pedidos de entrega: despache cada um pelo Painel.' });
    const ped = daLoja[0];
    await this.conferirEntregador(tenantId, entregadorId);
    if (ped.status === 'despachado') return { pedidoId: String(ped.id) };
    // O entregador leu o QR deste pedido depois que o KDS mostrou o cartão (a reserva da fila): ele está com o pedido na mão — a
    // escolha não o troca (o débito iria para quem não levou). Recusa ANTES de gravar os cartões (V86); a fila relida não pergunta.
    if (entregadorId && ped.entregadorId && String(ped.entregadorId) !== entregadorId)
      throw new ConflictException({ code: 'JA_TEM_QUEM_LEVA', message: fraseJaTemQuemLeva(ped.entregadorNome) });
    await this.travas?.exigirSemTrava(tenantId, ped.id);
    await this.exigirQuemLeva(tenantId, ped, entregadorId);
    return { pedidoId: String(ped.id) };
  }

  /**
   * O "ENTREGUE AO ENTREGADOR" DO KDS COM QUEM LEVA (AE-8), depois de o KDS entregar os cartões: o MESMO `despachar` do Painel (a
   * trava, a gravação condicional, os avisos ao cliente e ao canal), com o nome e o telefone lidos do cadastro — nunca do corpo.
   * O pedido que já saiu com outro (o QR do entregador chegou antes) fica com ele: a resposta diz com quem, e a troca é pelo Painel
   * (AE-9). Nunca lança: os cartões já saíram do KDS, então o que não deu volta com o motivo (o Painel despacha); o erro que não
   * é de regra vai ao log (V11) e à tela com a frase comum.
   */
  async despacharPeloKds(tenantId: string, pedidoId: string, entregadorId: string | null): Promise<ResultadoDoDespachoNoKds> {
    const jaSaiu = (nome: string | null): ResultadoDoDespachoNoKds => ({
      ok: false,
      code: 'JA_SAIU',
      erro: `O pedido já tinha saído${nome ? ` com ${nome}` : ''}. Para trocar quem leva, use o Painel.`,
      entregadorNome: nome,
    });
    try {
      let ent: { nome: string; telefone: string | null } | null = null;
      if (entregadorId) {
        const [c] = await this.db
          .select({ nome: colaborador.nome, telefone: colaborador.telefone })
          .from(colaborador)
          .where(and(eq(colaborador.id, entregadorId), eq(colaborador.tenantId, tenantId)));
        if (!c) throw new BadRequestException('Este entregador não é desta empresa.');
        ent = { nome: String(c.nome ?? ''), telefone: c.telefone ?? null };
      }
      const antes = await this.carregar(tenantId, pedidoId);
      if (antes.status === 'despachado') {
        if (!entregadorId || (antes.entregadorId ?? null) === entregadorId)
          return { ok: true, jaFeito: true, entregadorNome: antes.entregadorNome ?? null };
        return jaSaiu(antes.entregadorNome ?? null);
      }
      // O entregador que leu o QR depois da conferência (a reserva da fila) fica com o pedido: a resposta diz com quem (V150).
      if (entregadorId && antes.entregadorId && String(antes.entregadorId) !== entregadorId)
        return { ok: false, code: 'JA_TEM_QUEM_LEVA', erro: fraseJaTemQuemLeva(antes.entregadorNome), entregadorNome: antes.entregadorNome ?? null };
      const row: any = await this.despachar(tenantId, pedidoId, {
        entregadorId,
        entregadorNome: ent?.nome ?? null,
        entregadorTelefone: ent?.telefone ?? null,
      });
      // O `despachar` devolve o pedido que OUTRO despacho levou no meio (o QR): com outro entregador, ele fica com quem o levou.
      if (entregadorId && (row?.entregadorId ?? null) !== entregadorId) return jaSaiu(row?.entregadorNome ?? null);
      return { ok: true, entregadorNome: row?.entregadorNome ?? ent?.nome ?? null };
    } catch (e: any) {
      if (e instanceof HttpException) {
        const resp: any = e.getResponse();
        return { ok: false, code: (resp && typeof resp === 'object' ? resp.code : null) ?? null, erro: String(e.message), entregadorNome: null };
      }
      this.logger.error(`despacho pelo KDS do pedido ${pedidoId}: ${e?.message ?? e}`, e?.stack);
      return { ok: false, code: 'FALHA', erro: 'Não deu para despachar agora. Despache pelo Painel.', entregadorNome: null };
    }
  }

  /**
   * DESPACHAR VÁRIOS de uma vez (AE-8): uma chamada só, com quem leva. As recusas do lote inteiro vêm antes da primeira
   * gravação (V86): nenhum pedido, mais de 50, o mesmo pedido duas vezes, o entregador de outra empresa (S3-01) e o pedido a
   * receber sem quem leva. Depois, cada pedido é gravado como o "Despachar" de um (`despachar`: a trava do cliente, a gravação
   * condicional e os avisos), conferido contra a etapa que a tela viu (`de`, V141); o que não saiu volta com o motivo e os
   * outros seguem. O nome e o telefone de quem leva saem do cadastro, nunca do corpo da chamada.
   */
  async despacharVarios(
    tenantId: string,
    pedidos: { id: string; de: string }[],
    entregadorId: string | null,
  ): Promise<{ despachados: number; resultados: { id: string; ok: boolean; jaFeito?: boolean; code?: string | null; erro?: string }[] }> {
    if (!pedidos.length) throw new BadRequestException('Escolha os pedidos a despachar.');
    if (pedidos.length > 50) throw new BadRequestException('Despache até 50 pedidos de uma vez.');
    if (new Set(pedidos.map((p) => p.id)).size !== pedidos.length) throw new BadRequestException('O mesmo pedido veio duas vezes.');
    let ent: { id: string; nome: string; telefone: string | null } | null = null;
    if (entregadorId) {
      await this.conferirEntregador(tenantId, entregadorId);
      const [c] = await this.db
        .select({ id: colaborador.id, nome: colaborador.nome, telefone: colaborador.telefone })
        .from(colaborador)
        .where(and(eq(colaborador.id, entregadorId), eq(colaborador.tenantId, tenantId)));
      ent = c ? { id: String(c.id), nome: String(c.nome ?? ''), telefone: c.telefone ?? null } : null;
    } else {
      // "Sem entregador (de fora)" só serve ao pedido pago: o a receber recusa o lote inteiro antes de gravar (V86).
      const lidos = await this.db
        .select()
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), inArray(pedidoExterno.id, pedidos.map((p) => p.id))));
      for (const p of lidos) await this.exigirQuemLeva(tenantId, p, null);
    }
    const resultados: { id: string; ok: boolean; jaFeito?: boolean; code?: string | null; erro?: string }[] = [];
    // O pedido que já saiu com OUTRO (o QR do entregador chegou antes): fica com quem o levou — a resposta diz com quem (V150),
    // nunca "despachado" calado. A mesma regra do "Quem leva?" do KDS (`despacharPeloKds`); a troca é pelo acerto (AE-9).
    const jaSaiu = (id: string, nome: string | null) => ({
      id,
      ok: false,
      code: 'JA_SAIU',
      erro: `O pedido já tinha saído${nome ? ` com ${nome}` : ''}: ele fica com quem o levou.`,
    });
    for (const p of pedidos) {
      try {
        const atual = await this.carregar(tenantId, p.id);
        if (atual.status !== p.de) {
          if (atual.status === 'despachado') {
            // Já saiu com quem a tela escolheu (outro toque, o mesmo lote repetido) ou "sem entregador" e ele saiu: a mesma
            // intenção, já cumprida.
            if (!ent || (atual.entregadorId ?? null) === ent.id) resultados.push({ id: p.id, ok: true, jaFeito: true });
            else resultados.push(jaSaiu(p.id, atual.entregadorNome ?? null));
            continue;
          }
          throw new ConflictException('O pedido mudou de etapa enquanto você despachava. A tela vai atualizar.');
        }
        // O entregador leu o QR deste pedido depois que a tela abriu o "Quem leva?" (a reserva da fila): ele está com o pedido na
        // mão — a escolha não o troca (o débito iria para quem não levou). A tela relê e o pedido sai sem o diálogo (AE-8).
        if (ent && atual.entregadorId && String(atual.entregadorId) !== ent.id) {
          resultados.push({ id: p.id, ok: false, code: 'JA_TEM_QUEM_LEVA', erro: fraseJaTemQuemLeva(atual.entregadorNome) });
          continue;
        }
        const row: any = await this.despachar(tenantId, p.id, {
          entregadorId: ent?.id ?? null,
          entregadorNome: ent?.nome ?? null,
          entregadorTelefone: ent?.telefone ?? null,
        });
        // O `despachar` devolve o pedido que OUTRO despacho levou no meio (o QR entre a leitura e a gravação).
        if (ent && (row?.entregadorId ?? null) !== ent.id) {
          resultados.push(jaSaiu(p.id, row?.entregadorNome ?? null));
          continue;
        }
        resultados.push({ id: p.id, ok: true });
      } catch (e: any) {
        const resp = e?.getResponse?.();
        resultados.push({ id: p.id, ok: false, code: (resp && typeof resp === 'object' ? resp.code : null) ?? null, erro: String(e?.message ?? e) });
      }
    }
    return { despachados: resultados.filter((r) => r.ok).length, resultados };
  }

  /**
   * "É DO CARLOS" / "NÃO ESTÁ COM O CARLOS" (AE-9) e o "TROCAR O ENTREGADOR" do Painel (pedido do dono, 29/12/2026: "em situações
   * de erro ou selecionar errado"): marca ou troca quem levou um pedido que já saiu (em rota ou entregue, ainda não finalizado). No
   * pedido a receber, é por ele que o débito cai no acerto certo; no PAGO, é por ele que saem o nome que o cliente vê, o app e o
   * relatório de entregas — até 29/12 o pago era recusado aqui. Conferido contra o entregador que a tela viu
   * (`de`, V141): outro já trocou → 409 com o motivo. O novo é desta empresa (S3-01); o nome e o telefone saem do cadastro; a
   * auditoria guarda o de e o para. A saída de várias paradas do app fica como está: quem monta a saída é o próprio entregador,
   * pelo QR, e ela já leva o nome dele.
   */
  async trocarEntregador(
    tenantId: string,
    quem: QuemConclui,
    id: string,
    dados: { entregadorId: string; de: string | null },
  ): Promise<{ ok: true; jaFeito?: boolean; pedidoId: string; entregadorId: string; entregadorNome: string | null }> {
    // A correção de quem levou vale para o MEI também: o pedido já saiu com ele.
    await this.conferirEntregador(tenantId, dados.entregadorId, { oPrestadorEscolheu: true });
    const ped = await this.carregar(tenantId, id);
    if (ped.tipo === 'retirada' || modoEntrega(ped) === 'logistica_canal')
      throw new BadRequestException('Este pedido não é entregue pelo entregador da loja.');
    if (ped.status !== 'despachado' && ped.status !== 'entregue')
      throw new BadRequestException('Só o pedido em rota ou entregue, ainda não finalizado, muda de entregador.');
    const [ent] = await this.db
      .select({ nome: colaborador.nome, telefone: colaborador.telefone })
      .from(colaborador)
      .where(and(eq(colaborador.id, dados.entregadorId), eq(colaborador.tenantId, tenantId)));
    const feito = (p: any) => ({ ok: true as const, jaFeito: true, pedidoId: String(p.id), entregadorId: dados.entregadorId, entregadorNome: p.entregadorNome ?? null });
    if ((ped.entregadorId ?? null) === dados.entregadorId) return feito(ped);
    const mudou = () => new ConflictException({ code: 'ENTREGADOR_MUDOU', message: 'O pedido já passou para outro entregador. A tela vai atualizar.' });
    if ((ped.entregadorId ?? null) !== (dados.de ?? null)) throw mudou();
    const [row] = await this.db
      .update(pedidoExterno)
      .set({ entregadorId: dados.entregadorId, entregadorNome: ent?.nome ?? null, entregadorTelefone: ent?.telefone ?? null, updatedAt: new Date() })
      .where(
        and(
          eq(pedidoExterno.id, id),
          eq(pedidoExterno.tenantId, tenantId),
          inArray(pedidoExterno.status, ['despachado', 'entregue']),
          dados.de ? eq(pedidoExterno.entregadorId, dados.de) : isNull(pedidoExterno.entregadorId),
        ),
      )
      .returning();
    if (!row) {
      const agora = await this.carregar(tenantId, id);
      if ((agora.entregadorId ?? null) === dados.entregadorId) return feito(agora);
      if (agora.status !== 'despachado' && agora.status !== 'entregue')
        throw new ConflictException('O pedido mudou de etapa enquanto você trocava o entregador. A tela vai atualizar.');
      throw mudou();
    }
    await this.auditoria?.registrar({
      tenantId,
      unidadeId: row.unidadeId ?? null,
      atorId: quem.colaboradorId ?? null,
      atorPerfil: quem.nivel ?? null,
      tipo: 'delivery',
      acao: 'trocou_entregador',
      entidadeTipo: 'pedido_externo',
      entidadeId: row.id,
      detalhe: {
        pedido: row.numero ?? null,
        de: { id: ped.entregadorId ?? null, nome: ped.entregadorNome ?? null },
        para: { id: dados.entregadorId, nome: ent?.nome ?? null },
      },
      origem: 'web',
    });
    void this.flash.flashPedidos([row.id]); // o app do entregador vê a troca em segundos
    return { ok: true, pedidoId: String(row.id), entregadorId: dados.entregadorId, entregadorNome: row.entregadorNome ?? null };
  }

  /**
   * O PAGO ENTREGUE HÁ 30 MINUTOS FINALIZA SOZINHO (AE-14, pedido do dono de 07/12/2026): não há o que conferir, então a rotina
   * chama o MESMO "Finalizar" da tela (a baixa do estoque, a venda e o aviso ao canal). O que saiu DE GRAÇA também (o prêmio cobriu
   * tudo, 25/12/2026): não há o que receber, e sem isto a entrega sem custo ficava "entregue" para sempre, esperando uma
   * conferência de R$ 0,00. Só o pago (ou de graça) e só o "entregue": o em rota
   * não, porque o código do cliente continua valendo. Os 30 minutos se contam pela hora do banco (V144). Na NUVEM, a loja com o
   * servidor ligado fica com ele (V53) — o pulo vai no `where` (V84), a mesma régua do `edgeAtivo`. A empresa vai na frente da
   * consulta: o índice dos pedidos começa por ela (`idx_pedext_tenant_status`). Na ordem da entrega, até `limite` por volta;
   * `pular` são os que falharam há pouco (a falha não segura a fila — V84) — o pedido continua "entregue" e pago no banco, que é
   * a pendência durável (V147). O que mudou no meio (cancelado, finalizado por alguém) fica como está e não conta como falha.
   * Cada um finalizado fica na auditoria (`finalizou_sozinho`), que o relatório dos pedidos lê.
   */
  // `soEmpresas`: só para o teste (no CI as specs dividem o banco); a rotina não passa nada.
  async finalizarPagosEntregues(
    o: { limite?: number; soEmpresas?: string[]; pular?: string[] } = {},
  ): Promise<{ finalizados: string[]; falhas: { id: string; tenantId: string; erro: string }[] }> {
    const limite = Math.min(Math.max(Math.trunc(Number(o.limite ?? 50)) || 50, 1), 200);
    const ehUuid = (x: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x));
    const pular = (o.pular ?? []).filter(ehUuid);
    const linhas: any = await this.db.execute(sql`
      select p.tenant_id::text as tenant_id, p.id::text as id, p.unidade_id::text as unidade_id, p.numero
        from empresa e
        join pedido_externo p on p.tenant_id = e.id and p.status = 'entregue'
       where ${sqlPagoOuSemCusto('p')}
         and p.deleted_at is null
         and p.entregue_em is not null
         and p.entregue_em <= now() - make_interval(mins => ${MINUTOS_PARA_FINALIZAR_O_PAGO})
         ${o.soEmpresas?.length ? sql`and e.id in (${sql.join(o.soEmpresas.filter(ehUuid).map((t) => sql`${t}::uuid`), sql`, `)})` : sql``}
         ${pular.length ? sql`and p.id not in (${sql.join(pular.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
         ${
           ehServidorLocal()
             ? sql``
             : sql`and not exists (select 1 from edge_status es
                                    where es.tenant_id = p.tenant_id and es.recebido_em >= now() - make_interval(mins => ${EDGE_JANELA_MIN})
                                      and (p.unidade_id is null or es.unidade_id = p.unidade_id or es.unidade_id is null))
                   and not exists (select 1 from edge_heartbeat h
                                    where h.tenant_id = p.tenant_id and h.recebido_em >= now() - make_interval(mins => ${EDGE_JANELA_MIN})
                                      and (p.unidade_id is null or h.unidade_id = p.unidade_id or h.unidade_id is null))`
         }
       order by p.entregue_em, p.id
       limit ${limite}`);
    const finalizados: string[] = [];
    const falhas: { id: string; tenantId: string; erro: string }[] = [];
    for (const l of (linhas.rows ?? linhas) as any[]) {
      const tenantId = String(l.tenant_id);
      const id = String(l.id);
      try {
        // A gravação do "Finalizar" do pago (`finalizar` → `avancar`: entregue → concluído, condicional à etapa lida), feita
        // aqui para saber se foi ESTA volta que concluiu — o pedido concluído por alguém no meio não vira "finalizou sozinho".
        const concluir = { status: 'concluido', concluidoEm: new Date(), updatedAt: new Date() };
        const [pago] = await this.db
          .update(pedidoExterno)
          .set(concluir)
          .where(and(eq(pedidoExterno.id, id), eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.status, 'entregue'), eq(pedidoExterno.pago, true)))
          .returning();
        // O que saiu de graça ainda não está pago: conclui já quitado, na mesma gravação.
        const row = pago ?? (await this.concluirSemReceber(tenantId, id, 'entregue', concluir));
        if (!row) continue; // mudou no meio (cancelado, finalizado por alguém): fica como está
        finalizados.push(id);
        await this.auditoria
          ?.registrar({
            tenantId,
            unidadeId: row.unidadeId ?? null,
            atorId: null,
            atorPerfil: null,
            tipo: 'delivery',
            acao: 'finalizou_sozinho',
            entidadeTipo: 'pedido_externo',
            entidadeId: id,
            detalhe: { pedido: row.numero ?? null, minutosDepoisDeEntregue: MINUTOS_PARA_FINALIZAR_O_PAGO },
            origem: 'sistema',
          })
          .catch((e: any) => this.logger.warn(`pedido ${id} finalizou sozinho, mas a auditoria falhou: ${e?.message ?? e}`));
        // Os MESMOS efeitos do "Finalizar" (`depoisDoAvanco`): a baixa do estoque, a gaveta, o envio à nuvem e o aviso a cada canal.
        await this.depoisDoAvanco(tenantId, 'entregue', row, 'concluido');
      } catch (e: any) {
        // O que mudou no meio (cancelado, finalizado por alguém) fica como está: não é falha.
        const [agora] = await this.db
          .select()
          .from(pedidoExterno)
          .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, id)))
          .catch(() => [] as any[]);
        if (agora && (agora.status !== 'entregue' || !nadaAReceberNaPorta(agora))) continue;
        falhas.push({ id, tenantId, erro: String(e?.message ?? e) });
      }
    }
    return { finalizados, falhas };
  }

  // ===== Config =====
  private async configRaw(tenantId: string, unidadeId?: string | null) {
    // Config por unidade COM herança da rede: usa a config específica da unidade
    // quando existe; senão cai na config padrão da rede (unidade_id null). Sem
    // isso, um pedido de uma unidade sem config própria não enxerga o
    // "aceitar automático" ligado na rede.
    const rows = await this.db
      .select()
      .from(deliveryConfig)
      .where(
        and(
          eq(deliveryConfig.tenantId, tenantId),
          unidadeId
            ? or(eq(deliveryConfig.unidadeId, unidadeId), sql`unidade_id is null`)
            : sql`unidade_id is null`,
        ),
      );
    return (
      rows.find((r) => r.unidadeId === unidadeId) ??
      rows.find((r) => r.unidadeId == null) ??
      rows[0]
    );
  }

  async getConfig(tenantId: string, unidadeId?: string | null) {
    const row = await this.configRaw(tenantId, unidadeId);
    const base =
      row ?? {
        ativo: false,
        autoAceitar: false,
        colunas: DeliveryService.COLUNAS_PADRAO,
        cupomLayout: {},
        prepBalcaoMin: 15,
        prepBalcaoMax: 25,
        prepDeliveryMin: 45,
        prepDeliveryMax: 55,
        setorId: null,
        finalizadoHoras: 5,
        qrDespacho: false,
        adiarProducaoAteKds: false,
        imprimirQrComanda: true,
        kdsMapaEntregadores: false,
        impressaoRegras: {},
        pausadoAte: null,
        pausaMotivo: null,
      };
    // O "Caixa do delivery" mora na linha da REDE (achado 1 da revisão de 22/12/2026): o caixa do delivery é um só por empresa,
    // e a impressão lê a regra dele só lá (`lojaDaRegra`). A loja com linha própria mostra a da rede — a tela relê o que gravou.
    let impressaoRegras: unknown = base.impressaoRegras;
    if (row?.unidadeId) {
      const [rede] = await this.db
        .select({ regras: deliveryConfig.impressaoRegras })
        .from(deliveryConfig)
        .where(and(eq(deliveryConfig.tenantId, tenantId), isNull(deliveryConfig.unidadeId)))
        .limit(1); // uma linha da rede por empresa (o índice único `uq_delivery_config_tenant_unidade`)
      impressaoRegras = comOCaixaDaRede(row.impressaoRegras, rede?.regras);
    }
    // Pausa reativa sozinha: 'pausado' é computado (janela ainda válida?).
    const pausado = !!base.pausadoAte && new Date(base.pausadoAte) > new Date();
    return { ...base, impressaoRegras, pausado, pausadoAte: pausado ? base.pausadoAte : null };
  }

  // ===== QR do entregador (Fase 4) — despacho self-service pelo cupom =====
  // Garante o token de despacho do pedido (curto). O QR do cupom do entregador leva
  // {base}/e/{token}. Idempotente.
  async tokenDespacho(tenantId: string, pedidoId: string): Promise<string> {
    const [row] = await this.db
      .select({ token: pedidoExterno.despachoToken })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
    if (row?.token) return row.token;
    const token = randomBytes(6).toString('hex'); // 12 chars — curto, imprime bem no QR
    await this.db.update(pedidoExterno).set({ despachoToken: token }).where(eq(pedidoExterno.id, pedidoId));
    return token;
  }

  // Público (só pelo token do QR): dados do pedido + entregadores da loja p/ a tela.
  async despachoInfo(token: string) {
    const [ped] = await this.db.select().from(pedidoExterno).where(eq(pedidoExterno.despachoToken, token));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    const endereco = [ped.endereco, ped.enderecoNumero, ped.enderecoBairro, ped.enderecoReferencia]
      .filter(Boolean)
      .join(', ');
    const entregadores = await this.listarEntregadores(ped.tenantId).catch(() => []);
    return {
      numero: ped.numero,
      cliente: ped.clienteNome,
      telefone: ped.clienteTelefone,
      endereco: endereco || null,
      // A observação GERAL do pedido (mig 346): o recado para quem entrega ("interfone ruim, ligar ao chegar").
      observacao: ped.observacao ?? null,
      itens: ped.itens ?? [],
      status: ped.status,
      jaDespachado: ['despachado', 'entregue', 'concluido'].includes(String(ped.status)),
      cancelado: ped.status === 'cancelado',
      entregadorNome: ped.entregadorNome,
      entregadores,
    };
  }

  // Público (token): o entregador se identifica e o pedido sai para entrega (despachado),
  // atrelado a ele. Idempotente (se já saiu, devolve ok).
  async despachoConfirmar(token: string, dados: { entregadorId?: string; entregadorNome?: string }) {
    const [ped] = await this.db.select().from(pedidoExterno).where(eq(pedidoExterno.despachoToken, token));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (['despachado', 'entregue', 'concluido'].includes(String(ped.status)))
      return { ok: true, status: ped.status, jaFeito: true };
    if (ped.status === 'cancelado') throw new BadRequestException('Pedido cancelado.');
    if (ped.status !== 'pronto')
      throw new BadRequestException('O pedido ainda não está pronto para sair.');
    let nome = (dados.entregadorNome ?? '').trim();
    const id = dados.entregadorId || null;
    if (id) {
      const e = (await this.listarEntregadores(ped.tenantId).catch(() => [])).find((x: any) => x.id === id);
      if (e) nome = e.nome;
    }
    if (!nome) throw new BadRequestException('Informe o entregador.');
    // A página é pública: escolher o nome na lista não prova que foi ele. O MEI sai com o pedido pelo app, com o login dele.
    await this.conferirEntregador(ped.tenantId, id).catch((e: any) => {
      if (e?.getResponse?.()?.code !== CODIGO_PRESTADOR_ESCOLHE) throw e;
      throw new ConflictException({ code: CODIGO_PRESTADOR_ESCOLHE, message: msgPrestadorLePeloApp(nome) });
    });
    await this.avancar(ped.tenantId, ped.id, { entregadorId: id, entregadorNome: nome });
    return { ok: true, status: 'despachado' };
  }

  // Imprime o CUPOM DO ENTREGADOR (perfil 'entregador') com o QR de despacho. Gera o
  // token e monta o QR {base público}/e/{token}. Base pública (celular do entregador
  // escaneia fora da LAN) = sempre a nuvem.
  async imprimirCupomEntregador(tenantId: string, unidadeId: string | null, pedidoId: string, terminalId?: string | null) {
    const ped: any = await this.carregar(tenantId, pedidoId);
    if (ped.tipo === 'retirada') throw new BadRequestException('Retirada não tem cupom de entregador.');
    const token = await this.tokenDespacho(tenantId, pedidoId);
    const cfg: any = await this.getConfig(tenantId, unidadeId);
    const perfil = perfilEfetivo('entregador', (cfg?.cupomPerfis ?? {})?.entregador);
    const base = (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/$/, '');
    // A senha é a da venda (a do KDS); o pedido ainda sem venda sai sem ela.
    const [venda] = ped.comandaId
      ? await this.db
          .select({ senha: comanda.senha, senhaPrefixo: comanda.senhaPrefixo })
          .from(comanda)
          .where(and(eq(comanda.tenantId, tenantId), eq(comanda.id, ped.comandaId)))
      : [];
    // Pedido IGUAL ainda sem o "São dois pedidos" (mig 360): o aviso no ALTO da comanda do entregador também.
    const repetido = await marcaAbertaDoPedido(this.db, tenantId, ped);
    // O que o pacote contém e o lacre, na loja que ligou (mig 628): o mesmo bloco da via do aceite. Com etiquetadora, sai a etiqueta que
    // esta venda ainda não tem: a do aceite já está no pacote.
    const pacote = await blocoDaVia(this.db, { tenantId, unidadeId: ped.unidadeId ?? unidadeId, pedido: ped, comandaId: ped.comandaId ?? null, semRepetirEtiqueta: true });
    // Os mesmos dados da via do delivery (`via-do-delivery.ts`): endereço sem repetição, total com a taxa e o desconto,
    // valor a cobrar e troco pela conta do app do entregador. Antes o endereço repetia número e bairro (o texto inteiro
    // mais os campos separados) e o subtotal era o total do pedido.
    const conteudo = (repetido ? linhasDaViaDoRepetido(repetido) : '') + this.producao.renderCupomPerfil(
      perfil,
      dadosDaViaDoDelivery(
        ped,
        ((ped.itens as any[]) ?? []).map((it: any) => ({
          quantidade: Number(it.quantidade) || 1,
          descricao: String(it.descricao ?? ''),
          precoUnitario: Number(it.precoUnitario) || 0,
          complementosTexto: typeof it.complementos === 'string' ? it.complementos : null,
          observacao: it.observacao ?? null,
        })),
        {
          senha: venda?.senha ?? null,
          senhaPrefixo: venda?.senhaPrefixo ?? null,
          forma: normalizarFormaPagamento(ped.formaPagamento, ped.raw).label,
          nomeLoja: (typeof cfg?.cupomLayout?.cabecalho === 'string' && cfg.cupomLayout.cabecalho.trim()) || undefined,
          qrData: `${base}/e/${token}`,
          mostrarValoresItem: cfg?.cupomLayout?.mostrarValoresItem !== false,
          documento: await documentoDaVia(this.db, { tenantId, pedido: ped, comandaId: ped.comandaId ?? null, cupomLayout: cfg?.cupomLayout }),
          pacote: pacote.naVia,
        },
      ),
      undefined,
      typeof cfg?.cupomLayout?.rodape === 'string' ? cfg.cupomLayout.rodape : undefined,
    );
    // Comanda do entregador: as impressoras da regra (padrão: as mesmas da via do delivery, decisão
    // 2A; mig 327). Sem regra, como sempre.
    const res = await this.producao.enfileirarViaCliente(tenantId, unidadeId, ped.comandaId, conteudo, terminalId, null, 'cliente', null, {
      documento: 'entregador',
      ...(pacote.etiquetas.length ? { junto: pacote.etiquetas } : {}),
    });
    return { ok: true, token, ...res };
  }

  // Perfis de cupom EFETIVOS (padrão + override salvo). Fase 1 — o editor (Fase 2)
  // consome isto para montar a UI e a pré-visualização.
  async getCupomPerfis(
    tenantId: string,
    unidadeId?: string | null,
  ): Promise<{ perfis: PerfilCupom[]; campos: typeof CAMPOS_CATALOGO; pacoteLigado: boolean; documentoLigado: boolean }> {
    const cfg = await this.getConfig(tenantId, unidadeId);
    // O bloco do pacote (mig 628) liga em Configurações › Cozinha e alimentos: a prévia do modelo só o mostra quando ele sai no papel.
    const { ligado, impressora } = await lerAjusteDoPacote(this.db, tenantId, unidadeId ?? null);
    const ov = ((cfg?.cupomPerfis as any) ?? {}) as Record<string, any>;
    // Padrão (com override) + perfis personalizados da loja (Fase 3a).
    return { perfis: listarPerfis(ov), campos: CAMPOS_CATALOGO, pacoteLigado: ligado && !impressora, documentoLigado: pedeDocumentoNaVia(cfg?.cupomLayout) };
  }

  // A pausa da loja saiu daqui (mig 392): é por canal e por loja, em `pausa-do-canal.service.ts`. As colunas
  // `pausado_ate`/`pausa_motivo` da `delivery_config` ficam no banco (migration não se desfaz), sem uso.

  // ===== Novo pedido manual (delivery ou retirada) =====
  // Preço SEMPRE calculado no servidor a partir do cadastro do produto.
  async criarManual(
    tenantId: string,
    unidadeId: string | null,
    dto: {
      tipo?: 'entrega' | 'retirada';
      clienteNome?: string;
      clienteTelefone?: string;
      enderecoRua?: string;
      enderecoNumero?: string;
      enderecoBairro?: string;
      enderecoReferencia?: string;
      formaPagamento?: string;
      trocoPara?: number;
      itens?: {
        produtoId: string;
        quantidade?: number;
        observacao?: string;
        variacaoId?: string | null; // variação escolhida no seletor
        complementos?: string[] | null; // ids das opções escolhidas (repetida = mais de uma vez)
      }[];
    },
  ) {
    const linhas = dto.itens ?? [];
    if (linhas.length === 0)
      throw new BadRequestException('Inclua ao menos um item.');
    // O operador escolhe variação e adicionais no seletor e vê o preço somado. Antes só o
    // produto e a quantidade chegavam aqui: o pedido nascia com o preço-base e o nome do
    // produto. Agora preço, descrição e escolhas saem do banco (o servidor manda no preço).
    const itens: any[] = [];
    // O preço de cada lugar (mig 609, P-2): a ENTREGA lançada à mão cobra o preço do cardápio digital (vazio = o do balcão); a
    // retirada, o do balcão. A mesma regra decide o item acrescentado depois (`canalDoPedidoDoDelivery`).
    const tipoDoPedido = dto.tipo === 'retirada' ? 'retirada' : 'entrega';
    const canalDoPreco = canalDoPedidoDoDelivery('manual', tipoDoPedido);
    for (const l of linhas) {
      const escolhido = l.produtoId ? await this.vendas.itemDeOrigemInterna(this.db, tenantId, l, canalDoPreco) : null;
      if (!escolhido) throw new BadRequestException('Produto inválido no pedido.');
      itens.push({
        produtoId: escolhido.produto.id,
        variacaoId: escolhido.variacaoId ?? undefined,
        codigo: escolhido.produto.codigo ?? undefined,
        descricao: escolhido.descricao,
        quantidade: Number(l.quantidade) || 1,
        precoUnitario: escolhido.precoUnitario,
        observacao: l.observacao,
        opcaoIds: escolhido.opcaoIds, // gravadas na venda no aceite (baixa de estoque)
      });
    }
    // O tirado de venda não entra no pedido lançado à mão (`common/fora-de-venda.ts`).
    await exigirEmVenda(this.db, tenantId, unidadeId, itens.map((i) => i.produtoId), itens.flatMap((i) => i.opcaoIds ?? []));
    const total = itens.reduce((s, i) => s + i.precoUnitario * i.quantidade, 0);
    const tipo = tipoDoPedido;
    const enderecoStr = [dto.enderecoRua, dto.enderecoNumero, dto.enderecoBairro]
      .filter(Boolean)
      .join(', ');
    // Reaproveita a ingestão (canal 'manual') — cai como 'novo' no quadro.
    return this.ingest(
      tenantId,
      unidadeId,
      'manual',
      {
        clienteNome: dto.clienteNome,
        clienteTelefone: dto.clienteTelefone,
        tipo,
        endereco: tipo === 'entrega' ? enderecoStr : undefined,
        itens,
        total,
        formaPagamento: dto.formaPagamento ?? 'dinheiro',
      },
      {
        trocoPara: dto.trocoPara,
        enderecoRua: dto.enderecoRua,
        enderecoNumero: dto.enderecoNumero,
        enderecoBairro: dto.enderecoBairro,
        enderecoReferencia: dto.enderecoReferencia,
      },
    );
  }

  // Pedido de TOTEM RETIDO — nasce sem pagamento confirmado e NÃO vai para a produção.
  // Dois usos, mesma mecânica:
  //  • DINHEIRO: "a pagar no balcão" — o cupom do cliente diz isso, e o operador cobra;
  //  • CARTÃO/PIX (R4): fica aguardando a maquininha responder. Liberado pelo
  //    `liberarPagamentoTotem`, cancelado pelo cliente, ou expirado pelo tempo.
  // Em ambos o estoque e o caixa só entram quando a venda de fato fecha.
  async criarPedidoTotemRetido(
    tenantId: string,
    ctx: { unidadeId: string | null; equipamentoId?: string | null },
    dto: {
      idempotencyKey?: string;
      itens?: { codigoPdv?: string; quantidade?: number; observacao?: string }[];
      cliente?: string;
      senhaPlataforma?: string;
      /** O que o totem mostra ao cliente, em centavos. No cartão/PIX é o que ele vai cobrar em seguida. */
      totalCentavos?: number;
      /** 'dinheiro' (padrão) | 'cartao' | 'pix' — só rotula o pedido; nada é cobrado aqui. */
      formaPagamento?: string;
      /** CPF/CNPJ que o cliente digitou no totem PARA A NOTA (só dígitos). */
      cpf?: string;
      /** 'local' (comer aqui) | 'viagem' — a cozinha precisa saber (`marcaDoConsumo`). */
      consumo?: string;
    },
  ) {
    if (!dto.idempotencyKey?.trim())
      throw new BadRequestException('idempotencyKey é obrigatória.');
    const forma = (dto.formaPagamento ?? 'dinheiro').toLowerCase();
    // Pagamento ELETRÔNICO nunca vai para a produção antes de aprovar — não existe
    // "cobra depois" com maquininha. Já o dinheiro respeita a config da loja.
    const eletronico = forma !== 'dinheiro';

    // REPETIÇÃO: a fila do totem manda de novo quando a resposta se perde. O pedido é o mesmo, com a senha que está no papel
    // do cliente — antes cada repetição tirava outra senha e respondia um número que não existia na loja.
    const [ja] = await this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          eq(pedidoExterno.canal, 'totem'),
          eq(pedidoExterno.externalId, dto.idempotencyKey),
        ),
      );
    if (ja) {
      // No cartão/PIX, quem chama vai COBRAR em seguida: pedido cancelado ou que já virou venda não se cobra.
      if (eletronico && ja.status === 'cancelado')
        throw new BadRequestException('Este pedido foi cancelado — refaça o pedido no totem.');
      if (eletronico && ja.comandaId)
        throw new BadRequestException('Este pedido já foi pago — não pague de novo, fale com um atendente.');
      return { ...ja, senha: null, senhaPrefixo: null, ...senhaImpressaNoTotem(ja) };
    }
    // As linhas do totem viram itens com os adicionais dentro (a opção com código vem como uma
    // linha depois do produto — ver `VendasService.itensDoTotem`). Os adicionais ficam no pedido
    // por CÓDIGO: é por eles que a liberação do pagamento e o aceite no balcão os gravam na venda.
    const linhas = await this.vendas.itensDoTotem(this.db, tenantId, dto.itens ?? []);
    // O que faria a venda ser recusada DEPOIS de o cliente pagar (o total não é o do cadastro, a nota não sairia) barra o
    // pedido agora, antes da senha e da cobrança. O dinheiro não passa por aqui: quem cobra é o caixa, pelo cadastro.
    const vaiCobrar = Math.round(Number(dto.totalCentavos) || 0);
    const lojaDoPedido = ctx.unidadeId ?? (await this.unidadePadrao(tenantId));
    // O tirado de venda barra também o pedido em dinheiro: nada foi pago ainda, e o caixa não poderia vendê-lo.
    const recusa =
      eletronico && vaiCobrar > 0
        ? await this.vendas.impedimentoDaVendaTotem(
            tenantId,
            { unidadeId: lojaDoPedido, equipamentoId: ctx.equipamentoId ?? null },
            linhas,
            { totalCentavos: vaiCobrar },
          )
        : await this.vendas.foraDeVendaAntesDoTotem(tenantId, lojaDoPedido, linhas);
    if (recusa) {
      this.logger.warn(
        `pedido do totem barrado antes de cobrar: ${recusa.code} — ${recusa.message} (tenant ${tenantId}, equipamento ${ctx.equipamentoId ?? '-'})`,
      );
      throw new BadRequestException(recusa);
    }
    const itens = linhas.map((it) => ({
      produtoId: it.produto.id,
      codigo: it.produto.codigo ?? undefined,
      descricao: it.produto.nome,
      quantidade: it.quantidade,
      precoUnitario: it.precoUnitario, // preço do servidor (nunca do cliente): produto + adicionais
      observacao: it.observacao ?? undefined,
      complementos: textoDasEscolhas(it.escolhas) ?? undefined, // para a cozinha
      complementosItens: it.escolhidos.length ? it.escolhidos : undefined,
    }));
    const total = itens.reduce((s, i) => s + i.precoUnitario * i.quantidade, 0);
    // No modo "após pagamento", o pedido NÃO vai pra produção na chegada — fica
    // aguardando o "Receber pagamento" no balcão. Por isso pula o auto-aceitar
    // (senão o delivery com "aceitar automático" mandava pra cozinha antes de pagar).
    const aposPagamento = eletronico || (await this.totemAposPagamento(tenantId));

    // R6 — SENHA DO TOTEM, tirada aqui, na série T (só dele — `common/senha-origem.ts`). Antes o totem em dinheiro
    // exibia o sequencial do `pedido_externo` (série do delivery) e, ao ser cobrado, ganhava uma senha D — dois números
    // diferentes para o mesmo pedido; depois passou à série B do PDV, que repetia no pico (o totem vende pela nuvem e o
    // PDV pelo servidor da loja, cada um com o seu contador — turno de 23/12/2026).
    // Sai numa transação própria porque o contador é ler-somar-gravar: fora dela, dois
    // totens pedindo ao mesmo tempo levariam o mesmo número.
    const senha = await this.db.transaction((tx) =>
      this.producao.proximaSenha(tx, tenantId, ctx.unidadeId ?? null, PREFIXO_TOTEM),
    );

    const consumo = consumoNoTotem(dto.consumo);
    // canal 'totem' → grupoCanal 'totem'; pago=false → "A pagar" (cobra no balcão).
    // externalId = idempotencyKey → dedup. displayId = a SENHA que o cliente leva
    // impressa — agora a do Regem, que é a mesma que a cozinha vai chamar.
    const pedido: any = await this.ingest(
      tenantId,
      ctx.unidadeId ?? null,
      'totem',
      {
        externalId: dto.idempotencyKey,
        displayId: String(senha),
        clienteNome: dto.cliente ?? null,
        tipo: 'retirada',
        itens,
        total,
        formaPagamento: forma,
        pago: false,
        ...(consumo ? { consumo } : {}), // fica no `raw`; a venda o lê por `consumoDoPedido`
      },
      // O CPF fica no pedido (`documento_cliente`, mig 285): é de lá que a liberação o leva
      // para a venda — e, no dinheiro, de lá que a nota do balcão o lê.
      { naoAutoAceitar: aposPagamento, documentoCliente: dto.cpf },
    );
    // `senha` explícita na resposta: o totem imprime ESTE número no cupom. Sai do pedido GRAVADO: se outra chamada com a
    // mesma chave gravou primeiro, vale a senha dela, e a tirada aqui fica sem uso.
    return { ...pedido, senha, senhaPrefixo: PREFIXO_TOTEM, ...senhaImpressaNoTotem(pedido) };
  }

  /**
   * R4 — PAGAMENTO APROVADO: o pedido retido vira venda.
   *
   * Só aqui entram comanda, caixa, estoque e produção. A senha é a MESMA que o cliente
   * levou impressa (reservada na criação), e a idempotência é a chave do totem: se o
   * aviso de aprovação chegar duas vezes, a venda é uma só.
   */
  async liberarPagamentoTotem(
    tenantId: string,
    ctx: { unidadeId: string | null; equipamentoId: string },
    pedidoId: string,
    pagamentos: { forma?: string; valor?: number; nsu?: string; autorizacao?: string }[],
  ) {
    const [ped] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.canal !== 'totem')
      throw new BadRequestException('Este pedido não é de totem.');
    // REPETIÇÃO da liberação: a venda já existe (ou já foi desfeita porque a nota não saiu). O
    // totem chama de novo quando a primeira resposta se perdeu — e tem de receber a MESMA
    // `nfce`, com o DANFE, ou a mesma `nao_emitida`. Vem antes do "cancelado" de propósito: o
    // pedido cancelado pelo fiscal tem comanda, e o totem precisa saber por quê.
    if (ped.comandaId) {
      const r = await this.vendas.retomarVendaTotem(
        tenantId,
        ped.comandaId,
        { unidadeId: ped.unidadeId ?? ctx.unidadeId, equipamentoId: ctx.equipamentoId },
        ped.unidadeId ?? ctx.unidadeId,
      );
      return { ...r, senha: Number(ped.displayId) || r.senha, pedidoId: ped.id };
    }
    if (ped.status === 'cancelado')
      throw new BadRequestException(
        'Pedido cancelado — não dá para liberar. Refaça o pedido no totem.',
      );
    if (!pagamentos?.length)
      throw new BadRequestException('Informe o pagamento aprovado.');

    // De volta ao formato do totem: o produto e, em seguida, uma linha por adicional (com a
    // quantidade do item × as vezes escolhidas) — é assim que `venderTotem` os reconhece.
    const itens = (ped.itens as any[]).flatMap((i) => {
      const quantidade = Number(i.quantidade) || 1;
      return [
        { codigoPdv: String(i.codigo ?? ''), quantidade, observacao: i.observacao ?? undefined },
        ...((i.complementosItens ?? []) as any[]).map((c) => ({
          codigoPdv: String(c.codigo ?? ''),
          quantidade: quantidade * (Number(c.quantidade) || 1),
        })),
      ];
    });
    const venda: any = await this.vendas.venderTotem(
      tenantId,
      { unidadeId: ped.unidadeId ?? ctx.unidadeId, equipamentoId: ctx.equipamentoId },
      {
        idempotencyKey: String(ped.externalId),
        itens,
        pagamentos: pagamentos as any,
        cliente: ped.clienteNome ?? undefined,
        // O CPF vai para a VENDA (vira `comanda.cpf`). Não basta estar no pedido: a nota é
        // emitida dentro do `venderTotem`, ANTES de o pedido ser ligado à comanda logo
        // abaixo — o fiscal ainda não acha o pedido e usa o CPF da comanda. Sem esta linha
        // a nota saía sem o CPF que o cliente digitou, e acima do limite de identificação
        // da UF a emissão era recusada.
        cpf: ped.documentoCliente ?? undefined,
        consumo: consumoDoPedido(ped) ?? undefined, // MESA/VIAGEM na via da cozinha
        plataforma: 'GoGeM Totem',
        senhaPlataforma: ped.displayId ?? undefined,
        // Reaproveita a senha impressa: a cozinha chama o número que está na mão do cliente.
        senhaReservada: Number(ped.displayId) || undefined,
      } as any,
    );
    if (venda?.nfce?.status === 'nao_emitida') {
      // A nota não saiu e a venda foi desfeita (no totem, sem cupom fiscal não há compra — o
      // totem estorna o pagamento). O pedido fica CANCELADO com o motivo fiscal, ligado à
      // comanda desfeita: é por ela que a repetição devolve o mesmo resultado.
      await this.cancelarSistema(tenantId, ped.id, motivoVendaDesfeita(venda.nfce.erro));
      await this.db
        .update(pedidoExterno)
        .set({ comandaId: venda.comandaId, updatedAt: new Date() })
        .where(eq(pedidoExterno.id, ped.id));
      void this.flash.flashPedidos([ped.id]);
      return { ...venda, senha: Number(ped.displayId) || venda.senha, pedidoId: ped.id };
    }
    await this.db
      .update(pedidoExterno)
      .set({
        pago: true,
        status: 'confirmado',
        comandaId: venda.comandaId,
        confirmadoEm: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(pedidoExterno.id, ped.id));
    void this.flash.flashPedidos([ped.id]);
    return { ...venda, senha: Number(ped.displayId) || venda.senha, pedidoId: ped.id };
  }

  /**
   * F — o DANFE não saiu no papel do totem. A compra só termina com o cupom fiscal na mão do
   * cliente: a nota é cancelada (ou fica agendada, se ainda está na fila da contingência), a venda
   * é desfeita e o pedido fica cancelado com o motivo. O ESTORNO do pagamento é o totem que pede
   * à nuvem do GoGeM (pelo repasse `pagamentos/estorno`) — o Regem não tem as credenciais.
   * Idempotente: repetir devolve a mesma situação.
   */
  async falhaImpressaoTotem(tenantId: string, pedidoId: string, motivo?: string | null) {
    const [ped] = await this.db
      .select({ id: pedidoExterno.id, canal: pedidoExterno.canal, comandaId: pedidoExterno.comandaId })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.canal !== 'totem') throw new BadRequestException('Este pedido não é de totem.');
    if (!ped.comandaId)
      throw new BadRequestException('Este pedido ainda não virou venda — não há cupom fiscal a desfazer.');
    const r = await this.vendas.desfazerVendaTotemSemCupom(tenantId, ped.comandaId, motivo);
    await this.cancelarSistema(
      tenantId,
      ped.id,
      `Cupom fiscal não impresso no totem${motivo?.trim() ? `: ${motivo.trim()}` : ''}`.slice(0, 400),
    );
    return { ok: true, notaCancelada: r.notaCancelada, cancelamentoPendente: r.cancelamentoPendente };
  }

  /**
   * R4 — o pedido retido acabou sem venda: cliente desistiu, pagamento recusado e ele
   * não quis tentar de novo, ou o tempo esgotou. Fica registrado com o MOTIVO — pedido
   * abandonado não pode sumir sem rastro nem ficar de enfeite na tela da loja.
   */
  async cancelarPedidoTotem(tenantId: string, pedidoId: string, motivo: string) {
    const [ped] = await this.db
      .select({ id: pedidoExterno.id, canal: pedidoExterno.canal, comandaId: pedidoExterno.comandaId })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.id, pedidoId)));
    if (!ped) throw new NotFoundException('Pedido não encontrado.');
    if (ped.canal !== 'totem') throw new BadRequestException('Este pedido não é de totem.');
    if (ped.comandaId)
      throw new BadRequestException(
        'A venda já foi fechada — o cancelamento passa pelo caixa (e pela nota, se houver).',
      );
    return this.cancelarSistema(tenantId, pedidoId, motivo || 'cancelado no totem');
  }

  /**
   * R4 — expira pedido retido de pagamento ELETRÔNICO parado há mais de 5 minutos.
   * Cliente que sai do totem no meio do pagamento não cancela nada; sem isto, o pedido
   * fica para sempre na tela da loja. O DINHEIRO fica de fora de propósito: ali o
   * cliente está indo até o caixa, e a fila pode demorar mais que isso.
   */
  async expirarRetidosTotem(minutos = 5): Promise<number> {
    const vencidos = await retidosVencidos(this.db, minutos);
    let n = 0;
    for (const v of vencidos) {
      const r = await this.cancelarSistema(
        v.tenantId,
        v.id,
        `Pagamento não confirmado em ${minutos} min — pedido encerrado automaticamente`,
      ).catch(() => ({ ok: false }));
      if ((r as any)?.ok !== false) n++;
    }
    if (n) this.logger.log(`${n} pedido(s) de totem expirado(s) por falta de pagamento`);
    return n;
  }

  /** Compatibilidade: o caminho do dinheiro é o retido com forma 'dinheiro'. */
  async criarPedidoTotemDinheiro(
    tenantId: string,
    ctx: { unidadeId: string | null },
    dto: Parameters<DeliveryService['criarPedidoTotemRetido']>[2],
  ) {
    return this.criarPedidoTotemRetido(tenantId, ctx, {
      ...dto,
      formaPagamento: 'dinheiro',
    });
  }

  async emitirNf(tenantId: string, atorId: string, id: string) {
    const ped = await this.carregar(tenantId, id);
    if (!ped.comandaId)
      throw new BadRequestException('Aceite o pedido antes de emitir a NF.');
    return this.vendas.emitirNf(tenantId, atorId, ped.comandaId);
  }

  private static readonly COLUNAS_PADRAO = {
    chegada: true,
    producao: true,
    pronto: true,
    rota: true,
    finalizado: true,
  };

  // IMP-R4-10 e IMP-R4-02 (auditoria da Impressão, rodada 4, 30/11/2026): os campos que não vieram, o cabeçalho/rodapé
  // (`cupomLayout`) e os perfis eram mesclados sobre a cópia LIDA antes da gravação — o rodapé "Volte sempre!" salvo numa tela e o
  // cabeçalho "Loja Penha" salvo na outra ao mesmo tempo deixavam o rodapé ANTIGO. Agora toda recusa acontece antes (V86), e a
  // gravação relê a linha TRAVADA (`for update`) na transação e mescla sobre ela (V82); a linha que nasce agora entra pela chave
  // e, se outro salvamento a criou junto, a gravação segue pela linha travada.
  async setConfig(tenantId: string, unidadeId: string | null, dto: any) {
    // Onde cada documento sai (mig 327): ausente mantém (V16); mescla por documento; `null` num documento volta a "sem regra". As
    // impressoras são conferidas (desta empresa, em uso) — antes de qualquer gravação.
    let regrasEnviadas: { removidas: string[]; conferidas: Record<string, unknown> } | null = null;
    if (dto.impressaoRegras !== undefined) {
      const enviadas = dto.impressaoRegras;
      if (!enviadas || typeof enviadas !== 'object' || Array.isArray(enviadas))
        throw new BadRequestException('Regras de impressão inválidas.');
      const removidas: string[] = [];
      const postas: Record<string, unknown> = {};
      for (const [doc, regra] of Object.entries(enviadas)) {
        if (regra === null) removidas.push(doc);
        else postas[doc] = regra;
      }
      regrasEnviadas = { removidas, conferidas: await conferirRegras(this.db, tenantId, postas) };
    }
    // O "Caixa do delivery" mora na linha da REDE (achado 1 da revisão de 22/12/2026): o caixa do delivery é um só por empresa e
    // a impressão lê a regra dele só lá (`lojaDaRegra`). A tela de uma loja (o gerente; o presidente com a loja escolhida) manda o
    // documento junto com os outros: ele vai para a linha da rede, na MESMA transação, e sai da linha da loja (a cópia que ela
    // herdou ao nascer não vale). Só ele na gravação: a linha da loja nem nasce por ele (V59, ERR-450).
    let caixaNaRede: { valor: unknown } | null = null;
    if (unidadeId != null && regrasEnviadas) {
      const conferidas: Record<string, unknown> = { ...regrasEnviadas.conferidas };
      if (regrasEnviadas.removidas.includes('caixa_delivery') || Object.prototype.hasOwnProperty.call(conferidas, 'caixa_delivery'))
        caixaNaRede = { valor: conferidas.caixa_delivery ?? null };
      delete conferidas.caixa_delivery;
      regrasEnviadas = { removidas: [...regrasEnviadas.removidas.filter((d) => d !== 'caixa_delivery'), 'caixa_delivery'], conferidas };
    }
    const soOCaixa =
      !!caixaNaRede &&
      Object.keys(dto).every((k) => k === 'impressaoRegras' || k === 'unidadeId') &&
      Object.keys(dto.impressaoRegras).every((d) => d === 'caixa_delivery');
    // O assistente "Novo PC com impressora" manda só o que ACRESCENTA (IMP-R4-02): a união por id é feita sobre a regra travada.
    const acrescimo = dto.impressaoAcrescentar !== undefined ? lerAcrescimo(dto.impressaoAcrescentar) : null;
    if (acrescimo) await conferirRegras(this.db, tenantId, regrasDoAcrescimo(acrescimo));
    // UM perfil personalizado pelo id (IMP-R6-08): conferido antes; aplicado sobre a lista da linha TRAVADA (`valoresDaConfig`).
    let perfilOp: OperacaoNoPersonalizado | null = null;
    if (dto.cupomPerfilPersonalizado !== undefined) {
      const lida = lerOperacaoNoPersonalizado(dto.cupomPerfilPersonalizado);
      if ('recusa' in lida) throw new BadRequestException(lida.recusa);
      perfilOp = lida;
    }
    const row = await this.configRaw(tenantId, unidadeId);
    // IMP-R1-10 (rodada 3): a loja SEM linha própria herda a da rede — a linha da rede só muda na escolha da rede; para a loja,
    // nasce a linha DELA, com a herdada por base (os campos que não vieram ficam como ela via) — V59.
    const herdada = !!row && unidadeId != null && row.unidadeId !== unidadeId;
    // A linha da escolha (a da loja, ou a da rede), como sempre.
    const gravarALinha = async (tx: any): Promise<void> => {
      if (!row || herdada) {
        const base: any = {};
        if (herdada) {
          const { id: _id, tenantId: _t, unidadeId: _u, createdAt: _c, updatedAt: _a, ...daRede } = row as any;
          Object.assign(base, daRede);
          // O "Caixa do delivery" da rede não vira cópia na linha da loja que nasce (achado 1: ele só vale na rede).
          if (base.impressaoRegras && typeof base.impressaoRegras === 'object') {
            const { caixa_delivery: _cx, ...semOCaixa } = base.impressaoRegras;
            base.impressaoRegras = semOCaixa;
          }
        }
        // id pela chave (mig 339): a linha que a nuvem e o servidor da loja criam é a MESMA. Outro salvamento pode criá-la ao
        // mesmo tempo (dois únicos — ERR-391): "não faz nada" e segue para a gravação sobre a linha travada.
        const criada = await tx
          .insert(deliveryConfig)
          .values({ id: idConfigDaLoja('delivery_config', tenantId, unidadeId), tenantId, unidadeId, ...base, ...this.valoresDaConfig(row, dto, regrasEnviadas, acrescimo, perfilOp) })
          .onConflictDoNothing()
          .returning({ id: deliveryConfig.id });
        if (criada.length) return;
      }
      const [atual] = await tx
        .select()
        .from(deliveryConfig)
        .where(and(eq(deliveryConfig.tenantId, tenantId), unidadeId ? eq(deliveryConfig.unidadeId, unidadeId) : isNull(deliveryConfig.unidadeId)))
        .orderBy(deliveryConfig.createdAt, deliveryConfig.id)
        .limit(1)
        .for('update');
      if (!atual) throw new ConflictException('A configuração mudou durante a gravação. Atualize a tela e tente de novo.');
      await tx
        .update(deliveryConfig)
        .set({ ...this.valoresDaConfig(atual, dto, regrasEnviadas, acrescimo, perfilOp), updatedAt: new Date() })
        .where(eq(deliveryConfig.id, atual.id));
    };
    await this.db.transaction(async (tx: any) => {
      if (!soOCaixa) await gravarALinha(tx);
      if (caixaNaRede) await this.gravarCaixaDoDeliveryNaRede(tx, tenantId, caixaNaRede.valor);
    });
    return this.getConfig(tenantId, unidadeId);
  }

  /**
   * "PEDIR DOCUMENTO" na via do entregador (`documento-da-via.ts`): vale para a empresa inteira. A loja com linha própria não herda a da rede,
   * e por isso a chave vai em todas as linhas que existem; nenhuma nasce por causa dela (V59, ERR-450). Sem linha nenhuma, nasce a da rede.
   */
  async pedirDocumentoNaVia(tenantId: string, ligado: boolean): Promise<void> {
    const mudadas = await this.db
      .update(deliveryConfig)
      .set({ cupomLayout: sql`${deliveryConfig.cupomLayout} || ${JSON.stringify({ pedirDocumento: ligado })}::jsonb`, updatedAt: new Date() })
      .where(eq(deliveryConfig.tenantId, tenantId))
      .returning({ id: deliveryConfig.id });
    if (!mudadas.length) await this.setConfig(tenantId, null, { cupomLayout: { pedirDocumento: ligado } });
  }

  /**
   * O "Caixa do delivery" na linha da REDE (achado 1 da revisão de 22/12/2026), mesclado sobre a linha TRAVADA (V82: só a chave
   * dele muda). Sem a linha da rede, ela nasce pela chave (a mesma na nuvem e no servidor da loja — mig 339) só com a regra: os
   * outros campos ficam com os padrões do banco, os mesmos do código para quem não tinha linha — a loja que herdava o padrão
   * continua igual. `null` tira o documento ("sem regra": o caminho de sempre).
   */
  private async gravarCaixaDoDeliveryNaRede(tx: any, tenantId: string, valor: unknown): Promise<void> {
    const travar = () =>
      tx
        .select()
        .from(deliveryConfig)
        .where(and(eq(deliveryConfig.tenantId, tenantId), isNull(deliveryConfig.unidadeId)))
        .limit(1) // uma linha da rede por empresa (`uq_delivery_config_tenant_unidade`)
        .for('update');
    let [rede] = await travar();
    if (!rede) {
      await tx
        .insert(deliveryConfig)
        .values({ id: idConfigDaLoja('delivery_config', tenantId, null), tenantId, unidadeId: null })
        .onConflictDoNothing();
      [rede] = await travar();
    }
    if (!rede) throw new ConflictException('A configuração mudou durante a gravação. Atualize a tela e tente de novo.');
    const regras: Record<string, unknown> = { ...((rede.impressaoRegras as any) ?? {}) };
    if (valor === null || valor === undefined) delete regras.caixa_delivery;
    else regras.caixa_delivery = valor;
    await tx.update(deliveryConfig).set({ impressaoRegras: regras, updatedAt: new Date() }).where(eq(deliveryConfig.id, rede.id));
  }

  /** Os valores a gravar: o que veio sobre a linha `row` (a travada; na linha que nasce, a herdada). Sem efeito — só a conta. */
  private valoresDaConfig(
    row: any,
    dto: any,
    regrasEnviadas: { removidas: string[]; conferidas: Record<string, unknown> } | null,
    acrescimo: ReturnType<typeof lerAcrescimo> | null,
    perfilOp: OperacaoNoPersonalizado | null = null,
  ) {
    // Colunas: mescla o que veio com o atual (ou o padrão), só chaves conhecidas.
    const colunasAtuais: any =
      (row?.colunas as any) ?? DeliveryService.COLUNAS_PADRAO;
    const colunas = { ...colunasAtuais };
    if (dto.colunas && typeof dto.colunas === 'object') {
      for (const k of Object.keys(DeliveryService.COLUNAS_PADRAO)) {
        if (dto.colunas[k] != null) colunas[k] = !!dto.colunas[k];
      }
    }
    const numOr = (v: any, atual: any, def: number) =>
      v != null && Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : atual ?? def;
    const vals: any = {
      ativo: dto.ativo != null ? !!dto.ativo : row?.ativo ?? false,
      autoAceitar: dto.autoAceitar != null ? !!dto.autoAceitar : row?.autoAceitar ?? false,
      merchantId: dto.merchantId ?? row?.merchantId ?? null,
      colunas,
      prepBalcaoMin: numOr(dto.prepBalcaoMin, row?.prepBalcaoMin, 15),
      prepBalcaoMax: numOr(dto.prepBalcaoMax, row?.prepBalcaoMax, 25),
      prepDeliveryMin: numOr(dto.prepDeliveryMin, row?.prepDeliveryMin, 45),
      prepDeliveryMax: numOr(dto.prepDeliveryMax, row?.prepDeliveryMax, 55),
      setorId:
        dto.setorId !== undefined ? dto.setorId || null : row?.setorId ?? null,
      // Horas na coluna "Finalizado" (1..240, padrão 5).
      finalizadoHoras: Math.min(
        240,
        Math.max(1, numOr(dto.finalizadoHoras, row?.finalizadoHoras, 5)),
      ),
      qrDespacho:
        dto.qrDespacho != null ? !!dto.qrDespacho : row?.qrDespacho ?? false,
      adiarProducaoAteKds:
        dto.adiarProducaoAteKds != null ? !!dto.adiarProducaoAteKds : row?.adiarProducaoAteKds ?? false,
      // QR na 1ª via do caixa dos pedidos externos (padrão ligado).
      imprimirQrComanda:
        dto.imprimirQrComanda != null ? !!dto.imprimirQrComanda : row?.imprimirQrComanda ?? true,
      // Mapa dos entregadores no KDS (mig 293): ausente mantém (V16); presente tem de ser
      // booleano de verdade (V15) — "false" em texto não pode virar true.
      kdsMapaEntregadores:
        dto.kdsMapaEntregadores !== undefined && dto.kdsMapaEntregadores !== null
          ? exigirBooleano(dto.kdsMapaEntregadores, 'kdsMapaEntregadores')
          : row?.kdsMapaEntregadores ?? false,
    };
    // Pausa: só sobrescreve quando explicitamente enviado (undefined = mantém).
    if (dto.pausadoAte !== undefined) vals.pausadoAte = dto.pausadoAte;
    if (dto.pausaMotivo !== undefined) vals.pausaMotivo = dto.pausaMotivo;
    // Layout do cupom: mescla com o atual (só as chaves enviadas mudam).
    if (dto.cupomLayout && typeof dto.cupomLayout === 'object') {
      vals.cupomLayout = { ...((row?.cupomLayout as any) ?? {}), ...dto.cupomLayout };
    }
    // Perfis de cupom (Fase 1): mescla por perfil (caixa/entregador/producao).
    if (dto.cupomPerfis && typeof dto.cupomPerfis === 'object') {
      vals.cupomPerfis = { ...((row?.cupomPerfis as any) ?? {}), ...dto.cupomPerfis };
    }
    // UM perfil personalizado pelo id (IMP-R6-08), sobre a lista da linha travada: os outros ficam como estão; o excluído em
    // outra tela não volta (409, nada gravado — a transação desfaz).
    if (perfilOp) {
      const perfis: any = { ...((vals.cupomPerfis ?? row?.cupomPerfis ?? {}) as any) };
      const feito = aplicarNoPersonalizado(perfis._custom, perfilOp);
      if ('conflito' in feito) throw new ConflictException(feito.conflito);
      vals.cupomPerfis = { ...perfis, _custom: feito.lista };
    }
    // Onde cada documento sai: tira os documentos com `null` e põe só os enviados, sobre a regra da linha (IMP-R3-06: dois
    // salvamentos de documentos diferentes ao mesmo tempo ficam os dois — a linha é a travada); depois, o acréscimo (IMP-R4-02).
    if (regrasEnviadas || acrescimo) {
      const juntas: Record<string, unknown> = { ...((row?.impressaoRegras as any) ?? {}) };
      if (regrasEnviadas) {
        for (const doc of regrasEnviadas.removidas) delete juntas[doc];
        Object.assign(juntas, regrasEnviadas.conferidas);
      }
      if (acrescimo) Object.assign(juntas, acrescentarNasRegras(juntas, acrescimo));
      vals.impressaoRegras = juntas;
    }
    return vals;
  }
}
