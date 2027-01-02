import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { cardapioConfig, cliente, clienteEndereco, pedidoAlteracao, pedidoExterno, roboCarrinho } from '../../db/schema';
import { Conversa, ehChaveDoChat, lerConversa } from '../../common/conversa-do-robo';
import { segredoDoRoboOk } from '../../common/segredo-robo';
import { LINHA_DO_PEDIDO, RESPOSTA_DO_PEDIDO_NO_TESTE, gravarUmaVezPorFala, testeDaChave } from '../atendimento/teste-do-atendente';
import { conversaDaChave } from '../ponte-chat/atendente-no-chat';
import { conferirCorpoDoRecado, recadoDaEntregaNoChat } from '../ponte-chat/recado-da-entrega';
import { conferirCorpoDoRecadoACozinha, recadoDaCozinhaNoChat } from '../ponte-chat/recado-da-cozinha';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { comentarioDaChave } from '../instagram/comentarios.service';

/**
 * O que as rotas do pedido devolvem ao robô no COMENTÁRIO de um post do Instagram (F6, mig 384): 200, a forma das recusas de
 * regra, para o robô explicar em vez de tropeçar num erro.
 */
export const RESPOSTA_DO_PEDIDO_NO_COMENTARIO = {
  ok: false as const,
  motivo: 'comentario_do_instagram',
  mensagem:
    'No comentário de um post do Instagram não se monta, não se muda e não se cancela pedido (é público). Para pedir, diga que é só chamar no Direct; para um problema com pedido, chame a equipe (chamar_atendente).',
};

/**
 * O que as rotas do pedido devolvem ao robô no CHAT DO iFOOD E DA 99 (F5, mig 383): 200, a forma das recusas de regra
 * (`ok: false` com a mensagem), para o robô explicar em vez de tropeçar num erro.
 */
export const RESPOSTA_DO_PEDIDO_NO_CHAT = {
  ok: false as const,
  motivo: 'chat_da_plataforma',
  mensagem:
    'No chat do iFood e da 99 o cliente já tem o pedido feito pela plataforma: não se monta, não se muda e não se cancela pedido aqui. Use o campo pedido da mensagem para dizer a situação; para mudar, trocar ou cancelar, chame a equipe (chamar_atendente).',
};
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import { horaNoFuso } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { definirAnotadorDaConfirmacao } from '../whatsapp/juntar-mensagens';
import { DeliveryService } from '../delivery/delivery.service';
import { AtendimentoService } from '../atendimento/atendimento.service';
import { pagamentoNaPorta, pagoAntes, pedidaVencida, quitadoNaPorta, TAMANHO_DA_OBSERVACAO_NOVA, VALIDADE_DA_PEDIDA_MIN } from '../pedido-alterado/pedido-alterado';
import { centavosDevidosNaPorta, pedidoSemCusto } from '../delivery/valor-na-porta';
import { DESCONTO_DA_FIDELIDADE } from '../../common/desconto-da-fidelidade';
import { ESPERA_DA_DECISAO_EXECUTADA_MIN, sqlServidorExecutouAPedida } from '../pedido-alterado/servidor-executou';
import { aceiteJaAvisado, enviadoHaPouco, gravarEnvio } from '../delivery/pedido-envio';
import { pedidoNaLojaDesde } from '../delivery/pedido-na-loja';
import { textoDaObservacao } from '../../common/observacao-do-pedido';
import { ratearCentavos } from '../../common/rateio';
import { textoDaRecusa } from '../../common/pausa-do-canal';
import { paraCentavos, paraReais } from '../../util/dinheiro';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { menuNumerado } from '../whatsapp/robo-resposta.service';
import { estadoDaPausa } from '../whatsapp/robo-pausa';
import { CardapioService } from './cardapio.service';
import { marcaDoBairro } from './area-de-entrega';
import { PEDIR_LOCALIZACAO_PELO_BOTAO, bairroSoEmParte, fraseDaCoberturaDoBairro, nomeDoBairroLimpo, normalizar, promocoesParaOCliente, reais, vitrineDoCardapio } from './robo-consultas';
import { GRUPOS, nucleoDoNome, palavrasDe, papelDaCategoria } from './robo-busca';
import { BEBIDA_SO_NA_LOJA_AO_ATENDENTE, BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE, bebidaQueSaiu, linhaDaBebida, motivoDaBebida, soParaRetirar } from './robo-bebida';
import {
  EntregaDoCarrinho,
  EstadoDaConducao,
  Falta,
  Linha,
  MAX_LINHAS,
  Meio,
  PagamentoDoCarrinho,
  acharBairro,
  acharForma,
  bairroForaDaLista,
  querDuasFormas,
  acharProduto,
  acharVariacao,
  adicionaisDoItem,
  alterarEscolhas,
  beneficiosDe,
  carimbarLinhas,
  comBeneficios,
  comoDizerOMinimo,
  conducaoDoPedido,
  itemQueCompletaOMinimo,
  escolhasQueFaltam,
  formasDoRobo,
  formasSoPeloLink,
  itensDoPedido,
  montarEscolhas,
  nomeDoCliente,
  opcaoComDetalhe,
  opcoesDePagamento,
  pedeExtras,
  pedeTroco,
  precisaDeTroco,
  premiosParaPerguntar,
  quantidadeDoPedido,
  referenciaDoPedido,
  referenciaParaOPedido,
  SEM_REFERENCIA,
  semCarimbo,
  semTrocoNoTexto,
  temAdicionalOpcional,
  temOpcao,
  textoDoEndereco,
  valorDoTroco,
  ditoNaFerramenta,
  primeiroDito,
  quandoEntraram,
  formaDitaNaPorta,
  perguntaDaForma,
  soOPix,
} from './robo-pedido';
import {
  ACAO_DO_RESUMO,
  NADA_A_PAGAR,
  OPCOES_DA_CONFERENCIA,
  OPCOES_DO_REPETIDO,
  type PedidoIgualNaConversa,
  conferirCorpoDoResumo,
  confirmaDepoisDeEntender,
  ehConfirmacaoDoResumo,
  pagamentoDoPedidoFeito,
  resumoDoPedido,
  textoDoPedidoFeito,
  textoParaConferir,
  textoParaConferirRepetido,
} from './robo-resumo';
import { numeroDoClienteDito } from '../whatsapp/pedido-pelo-numero-do-cliente';
import { colunasDaTabela, procurarPeloNumero } from '../../common/pedido-pelo-numero';
import {
  ajusteRepetidoDaLinha,
  horaDoPedido,
  procurarPedidoIgual,
  situacaoParaOCliente,
} from '../pedido-repetido/pedido-repetido';
import {
  ACOES_DA_MUDANCA,
  type EnderecoNovo,
  type Entra,
  type ItemDoPedidoFeito,
  type MotivoParaNaoMudar,
  type MudancaDoRobo,
  type OperacaoDoRobo,
  type PedidoFeito,
  OPCOES_DE_AJUDA,
  OPCOES_DA_CONFERENCIA_PELO_PIX,
  TEXTO_DA_PEDIDA,
  contaDaMudanca,
  diferencaDaMudanca,
  enderecoCurto,
  lerMudanca,
  linhasDaMudanca,
  motivoDoEnderecoDepoisQueSaiu,
  motivoParaNaoMudar,
  noPedido,
  opcoesDaConferencia,
  ordemDoPedido,
  opcoesDoTroco,
  r2,
  comAPerguntaDaForma,
  perguntaAFormaDepois,
  textoDaConferencia,
  textoDaConferenciaPeloPix,
  textoDaDecisao,
  textoDaPerguntaDoTroco,
  textoDaRecusaDaGravacao,
  textoDoFeito,
  textoDoFeitoDoTipo,
  textoDaObservacaoAnotada,
  tipoNovoDaOperacao,
  trocaOTipo,
  vaiPeloPix,
  visaoDoPedidoFeito,
  parteEmDinheiro,
  OPCAO_DEIXAR,
  motivoDoPixAgora,
  OPCAO_PODE_ALTERAR,
  textoDaConferenciaDaForma,
  textoDaPerguntaDoTrocoDaForma,
  textoDaRecusaDaForma,
  textoDoFeitoDaForma,
  textoDoPixNaTroca,
  textoDoRecadoDaForma,
  ACOES_COM_ABERTURA,
  aberturaDaConferencia,
  comAbertura,
  opcoesDaConferenciaPelaDevolucao,
  oQueSaiDaMudanca,
  TEXTO_DA_DEVOLUCAO_PEDIDA,
  devolucaoDaMudanca,
  textoDaConferenciaPelaDevolucao,
  vaiPelaDevolucao,
  semPedidoFeitoPorAqui,
  MINUTOS_DA_MUDANCA_QUE_ESPERA,
  MOTIVOS_DE_QUEM_ENTRA,
  type MudancaQueEspera,
  lerMudancaQueEspera,
  REFAZER_O_QUE_VENCEU,
  type PedidoDeOutroCanal,
} from './robo-mudanca';
import { mudancasDoCliente } from '../pedido-alterado/mudancas-do-cliente';
import { DevolucaoPixService } from './devolucao-pix.service';
import {
  type BaseDaDevolucao,
  type DoQueSaiu,
  textoDaDevolucaoConfirmadaPelaLoja,
  textoDaDevolucaoFeita,
  textoDaDevolucaoNaoSaiuNaHora,
  textoDaDevolucaoPedida,
} from '../pedido-alterado/devolucao-pix';
import { devolveItemNoPix, lerBaseDaDevolucao } from '../pedido-alterado/devolucao-pix-base';
import { TETO_NAO_LIDO, type OQueTemTeto, devolucoesDoAtendente, motivoDoTeto, trocasDeNotaDoAtendente } from './teto-do-atendente';
import { guardarLugar } from './limite-de-cancelamentos';
import { textoDoPix } from './adicional-pix';
import { AdicionalPixService } from './adicional-pix.service';
import { pixDosPedidos } from './pix-do-pedido';
import { type CpfNaNota, documentoDoTexto, documentoEscondido } from '../delivery/cpf-na-nota';
import {
  ACOES_DO_CPF,
  casoDoCpf,
  casoDoCpfNaMontagem,
  textoDoCpfNaMontagem,
  textoDoCpfNoPedido,
  textoDoDocumentoRecusado,
  textoDoLinkDaNota,
} from './robo-cpf';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { linhaDaTravaDoPagamento, linhaDaTravaNaConferencia, textoDaTravaVencida, textoDoPedidoLiberado } from '../pedido-trava/pedido-trava';
import { FOLGA_DEPOIS_DO_PIX_MIN, querPagarNoPix } from '../../common/pagamento-pelo-cliente';
import { cartaoDoCliente } from '../perfil-cliente/cartao-do-cliente';
import { CIENCIA_NA_CONVERSA, faltaACiencia } from '../perfil-cliente/ciencia-no-pedido';
import { pagoNoPixOnline } from '../../common/prazo-estorno-pix';
import { acompanharPedido, basePublicaDoApp, situacaoComAVolta, type Acompanhar } from '../whatsapp/acompanhar-pedido';
import { pedidosQueVoltaram } from '../entregador-de-fora/corrida-do-pedido.leitura';
import { entregadorParaOAcompanhar } from '../../common/entregador-para-o-cliente';
import { avisoDeChegadaDosPedidos } from '../../common/aviso-de-chegada';
import { prontoAvisadoPeloRegem } from '../cuidados-anotaai/pronto-do-anotaai';
import { avisarEntregador } from '../../common/aviso-ao-entregador';
import { uuidDeChave } from '../../common/id-deterministico';
import {
  HORAS_DA_PAUSA_DE_CANCELAR,
  QUER_CANCELAR,
  MINUTOS_QUE_O_CLIENTE_CANCELA,
  SITUACOES_QUE_O_CLIENTE_CANCELA,
  caminhoDoCancelamento,
  motivoDoCancelamentoPeloCliente,
  naCozinhaDesde,
  passouDaHoraDeCancelar,
  textoDoNaoVaiReceber,
  textoDoRecadoDoCliente,
  textoDoSeguirComOPedido,
} from '../../common/cancelamento-pelo-cliente';
import { prazoParaOAcompanhar } from '../../common/prazo-do-pedido';
import { ruaPeloMapa } from '../../common/rua-pelo-mapa';
import { modoEntrega } from '../entregador/modo-entrega';
import { estaNaVez } from '../delivery/vez-do-cliente';
import { comODiaDoAgendado, emSaoPaulo, horarioDoTexto, instanteDeSaoPaulo, quandoDoAgendado, rotuloDaJanela, situacaoDoAgendadoParaOAtendente } from '../../common/pedido-agendado';
import {
  type EnderecoDoCaso,
  enderecoEmUmaLinha,
  resumoDoCasoDoEndereco,
  textoAoClienteDepoisQueSaiu,
} from '../atendimento/endereco-depois-que-saiu';

/** A loja acha a entrega pelo PONTO do cliente (distância ou área desenhada no mapa — mig 425), não pela lista de bairros. */
const porPonto = (menu: any): boolean => menu?.loja?.areaModo === 'raio' || menu?.loja?.areaModo === 'mapa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO PELO WHATSAPP (Fase 5, F3 e F4 — pedido do dono de 30/10/2026). O robô monta o pedido na conversa e o Regem
// guarda o carrinho (`robo_carrinho`, mig 344), confere cada passo e, quando o cliente confirma o resumo, registra pelo
// MESMO caminho do cardápio online (`receberPedido`): preço, taxa, horário, estoque e a entrada na loja são os de sempre.
// Quem é o cliente vem da FICHA DA CONVERSA (`x-regem-conversa`, assinada pelo Regem a cada mensagem): a loja e o
// telefone saem dela, nunca de um parâmetro que a IA preencha (V79).
//
// F5 (teste do dono no celular, 31/10/2026 — ERR-333): o Regem CONDUZ. Toda resposta traz `pedido.proximo` — a próxima
// pergunta, as opções para o cliente tocar e como mandar a resposta (robo-pedido.ts, `conducaoDoPedido`). Nada que o
// Regem precise depende de a IA LEMBRAR entre mensagens (a memória do n8n guarda só o texto da conversa, não o que as
// ferramentas devolveram): com o pedido completo, o PRÓPRIO Regem manda o resumo para conferir, com os botões, e marca a
// versão que o cliente viu (`resumo_versao`, mig 345) — registrar não pede mais a versão à IA (era o ciclo do "Pode
// registrar"). A escolha que completa um item vai para o item que esperava por ela (não abre um segundo trio), e "sem
// troco" só vale como resposta à pergunta do troco.

/** `abertura`: a frase da IA que vai antes da conferência da mudança (só nas ações de `ACOES_COM_ABERTURA`, já conferida). */
type Contexto = { token: string; cfg: any; conversa: Conversa; abertura?: string | null };
type Carrinho = typeof roboCarrinho.$inferSelect;
type ClienteDaConversa = { id: string; nome: string | null; telefone: string | null; enderecos: any[]; ultimo: number | null } | null;
type Recusa = { ok: false; motivo: string; mensagem: string; [k: string]: unknown };
type Mudanca = Partial<Pick<Carrinho, 'itens' | 'entrega' | 'pagamento' | 'clienteNome' | 'itensFechados' | 'observacao'>>;
type Mudou = { carrinho: Carrinho; recusa: Recusa | null; mudou: boolean };

const linhasDe = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/**
 * O troco conta neste pedido? Com as partes da porta já com o meio (a forma mudada pelo atendente — C14), só se uma delas é em
 * dinheiro; sem o meio gravado, pela forma do pedido ("pagar na entrega" ou uma forma de dinheiro), como antes.
 */
function trocoPossivelNaPorta(ped: any): boolean {
  const naPorta = (Array.isArray(ped?.pagamentos) ? ped.pagamentos : []).filter((x: any) => x && !x.prepago);
  if (naPorta.length && naPorta.every((x: any) => x.meio === 'dinheiro' || x.meio === 'cartao')) return naPorta.some((x: any) => x.meio === 'dinheiro');
  return pedeTroco(ped?.formaPagamento);
}

/** A mudança é "pagar no Pix agora" (de tudo ou de uma parte)? A trava, os avisos e os textos dela são os do pagamento (TR-9). */
const ehPagarNoPix = (m: MudancaDoRobo | null | undefined): boolean => m?.op?.tipo === 'forma' && Number(m.op.pix ?? 0) > 0;

/** O que acompanha a conta dos pontos de um plano que o cliente já completou (ERR-2081): sem isso, "0 de 10" parecia "ainda não ganhou". */
const PONTOS_DO_PROXIMO_PREMIO = 'ele já completou este plano e o prêmio está em premiosParaUsar, pronto para usar; estes pontos já são do PRÓXIMO prêmio';

/**
 * TR-8 (mig 517): o que a IA ouve quando a conferência saiu com a trava — "pedi", nunca "a cozinha parou". Sem a frase proibida
 * escrita (LIC-758: a orientação que vai junto do dado e traz "nunca diga X" faz a IA passar o X ao cliente — o C13 da 10ª rodada).
 */
const ORIENTACAO_DA_TRAVA =
  'A mensagem do Regem já diz que ele PEDIU para a cozinha segurar o pedido enquanto o cliente confere: não repita isso nem fale da cozinha.';
const VALIDADE_DO_CARRINHO = sql`interval '12 hours'`;

/** As formas do número no cadastro: com/sem o 55 e com/sem o nono dígito (a chave sempre tem o 9 — ERR-134). */
export function formasDaChave(chave: string): string[] {
  const f = new Set([chave, `55${chave}`]);
  if (/^[1-9][0-9]9[6-9][0-9]{7}$/.test(chave)) {
    const sem9 = `${chave.slice(0, 2)}${chave.slice(3)}`;
    f.add(sem9);
    f.add(`55${sem9}`);
  }
  return [...f];
}

/**
 * O pedido que começou antes do fechamento (D3 da noite de 22/12/2026) ou da PAUSA (02/01/2027): o que o atendente diz ao cliente — a
 * hora em que a loja fechou ou pausou e o último minuto para terminar (`fechouEm` é o fim do minuto do fechamento, ou o instante da
 * pausa; `ate`, o fim da tolerância).
 */
export function textoDoFechamento(t: { fechouEm: Date; ate: Date; pausa?: boolean }): string {
  const fechou = emSaoPaulo(t.pausa ? t.fechouEm : new Date(t.fechouEm.getTime() - 60_000)).hora;
  const ultimo = emSaoPaulo(new Date(t.ate.getTime() - 60_000)).hora;
  return (
    `A loja ${t.pausa ? 'pausou os pedidos' : 'fechou'} às ${fechou}, mas este pedido começou antes: dá para terminar até ${ultimo}. ` +
    'Diga isso ao cliente numa frase e siga sem demora para fechar o pedido.'
  );
}

/** JSON com as chaves em ordem: o jsonb do banco devolve as chaves em outra ordem, e "igual" tem de dar igual. */
export function estavel(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(estavel).join(',')}]`;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${estavel(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

const recusa = (motivo: string, mensagem: string, extra: Record<string, unknown> = {}): Recusa => ({ ok: false, motivo, mensagem, ...extra });

/**
 * A RUA NÃO ESTÁ NO MAPA e o bairro não confirmou a área (22/12/2026, a primeira noite em produção — ERR-1873: 5 pedidos
 * perdidos no endereço). Sem o bairro: perguntar o bairro (com ele a área se confere) e pedir a localização pelo botão. Com o
 * bairro dito e fora da lista: a localização pelo botão e, se o cliente não conseguir, a equipe — ele quer pedir e não
 * consegue (venda em risco, a triagem dá Urgente). O bairro cortado pelas áreas ou com taxas diferentes por rua (22/12/2026,
 * `coberturaDoBairro`): a frase diz isso — a mesma da pergunta "entregam no bairro X?" (`fraseDaCoberturaDoBairro`).
 */
export function recusaDaLocalizacao(bairro: string | null | undefined, cobertura?: unknown): Recusa {
  const sobreOBairro = bairro ? fraseDaCoberturaDoBairro(cobertura, bairro) : null;
  return bairro
    ? recusa(
        'localizacao',
        `Não achei essa rua no mapa, e ${sobreOBairro ? sobreOBairro.charAt(0).toLowerCase() + sobreOBairro.slice(1) : `pelo bairro "${bairro}" não dá para confirmar a área de entrega.`} ${PEDIR_LOCALIZACAO_PELO_BOTAO} Se o cliente não conseguir mandar a localização, chame a equipe (chamar_atendente): ele quer pedir e não consegue — nunca diga que não entregamos.`,
        { precisa: 'localizacao', ...(sobreOBairro ? { coberturaDoBairro: cobertura } : {}) },
      )
    : recusa(
        'localizacao',
        `Não achei essa rua no mapa. Pergunte o BAIRRO (com o bairro eu confiro a área de entrega e dá para registrar) e, na mesma mensagem, peça a localização. ${PEDIR_LOCALIZACAO_PELO_BOTAO} Com o bairro, definir_entrega de novo com a rua, o número e o bairro.`,
        { precisa: ['bairro', 'localizacao'] },
      );
}
const acaoDe = (v: unknown) => normalizar(v).replace(/ /g, '_');
/**
 * "Não, obrigado", "nada", "só isso" — a resposta NEGATIVA à pergunta dos extras do item. A ferramenta do n8n descreve só
 * adicionar/alterar/remover/limpar: a IA pode mandar isso como observação ou como adicional; o Regem entende "concluir".
 */
export const respostaNegativa = (v: unknown): boolean =>
  /^(nao( obrigad[oa])?|nada|nenhum[a]?|sem (observacao|adicional|extras?)|nao precisa|nao quero|ta (bom|otimo)|so isso|pode seguir|esta otimo)$/.test(
    normalizar(v),
  );

/**
 * O HORÁRIO DO PEDIDO escrito como observação (B11 da 11ª rodada, 03/12/2026 — ERR-1269): a IA mandou "agendar: sexta 10:00"
 * como observação do X-Bacon, e o resumo e a via saíram com "📝 agendar: sexta 10:00" debaixo do lanche e "Agendado para
 * amanhã, 10:45" embaixo. O horário vai pela acao = agendar (o Regem confere a vaga); na observação do item ou do pedido ele
 * não entra. Só o que COMEÇA por "agend…" ou é "para <dia> <hora>" — "para viagem", "hoje sem cebola" seguem como observação.
 */
const HORARIO_NA_OBSERVACAO = /^(agend|para (hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b.*\b\d{1,2}( ?h(oras?|s)?(\d{2})?| \d{2})\b)/;
export const pareceHorarioDoPedido = (v: unknown): boolean => HORARIO_NA_OBSERVACAO.test(normalizar(v));
const AVISO_DO_HORARIO_NO_ITEM =
  'O dia e a hora do pedido não entram na observação do item (ficou sem ela): marque com mexer_no_pedido, acao = agendar e observacao = o dia e a hora, se ainda não marcou.';
const AVISO_DO_HORARIO_NO_PEDIDO =
  'O dia e a hora do pedido não entram na observação do pedido: marque com mexer_no_pedido, acao = agendar e observacao = o dia e a hora, se ainda não marcou.';
const juntarAvisos = (...avisos: Array<string | null | undefined>): string | null => avisos.filter(Boolean).join(' ') || null;
/**
 * As mudanças do pedido já feito que esperam ele entrar (`esperarOPedidoEntrar`), com o que cada uma muda — o "sim" e o "deixar como
 * estava" não esperam. A do endereço e a de virar entrega abrem na hora e esperam depois, com o endereço dito (`enderecoDaMudanca`).
 */
const ESPERAM_ENTRAR = {
  por: 'itens',
  tirar: 'itens',
  trocar: 'itens',
  troco: 'forma',
  retirada: 'tipo',
  obs: 'obs',
  forma: 'forma',
} as const;
type QueEspera = keyof typeof ESPERAM_ENTRAR;
const mudancaQueEsperaEntrar = (acao: string): QueEspera | null =>
  (Object.keys(ESPERAM_ENTRAR) as QueEspera[]).find((k) => ACOES_DA_MUDANCA[k].includes(acao)) ?? null;
/** O que o cliente pediu, em palavras: para a IA e para a equipe. */
function oQueEleQuerMudar(que: QueEspera, dto: any): string {
  const dito = [dto?.observacao, dto?.quantidade].map((v) => String(v ?? '').trim()).find(Boolean) ?? '';
  const item = [Number(dto?.quantidade) > 1 ? `${dto.quantidade}x` : '', String(dto?.produto ?? '').trim()].filter(Boolean).join(' ');
  const comItem = (verbo: string) => `${verbo} ${item || (Number(dto?.linha) > 0 ? `o item ${dto.linha}` : 'um item')}${dto?.observacao ? ` (${String(dto.observacao).trim()})` : ''}`;
  if (que === 'troco') return dito ? `o troco: ${dito}` : 'mudar o troco';
  if (que === 'forma') return `a forma de pagar: ${dito}`;
  if (que === 'obs') return `o recado ao entregador: ${dito}`;
  if (que === 'retirada') return 'retirar na loja em vez de receber em casa';
  return comItem(que === 'por' ? 'pôr' : que === 'tirar' ? 'tirar' : 'trocar');
}

const ACOES = {
  adicionar: ['adicionar', 'incluir', 'add'],
  escolher: ['escolher', 'escolha', 'completar', 'responder'],
  concluir: ['concluir', 'pronto', 'nao', 'nao_obrigado', 'sem_extras', 'seguir', 'nenhum', 'nada', 'pular', 'nao_quero'],
  fechar: ['fechar', 'so_isso', 'finalizar', 'fechar_itens'],
  obsDoPedido: ['observacao_do_pedido', 'observacao_geral', 'observacao_pedido', 'obs_pedido', 'obs_do_pedido'],
  limpar: ['limpar', 'esvaziar'],
  mexer: ['remover', 'tirar', 'alterar', 'mudar', 'observacao'],
  // Bloco 1 do plano de 31/10/2026: repetir o último pedido do cliente; trocar o lanche pelo trio dele.
  repetir: ['repetir', 'repetir_pedido', 'repetir_ultimo', 'repetir_o_ultimo_pedido', 'pedir_de_novo', 'mesmo_pedido'],
  trocarPeloTrio: ['trocar_pelo_trio', 'virar_trio', 'trocar_por_trio', 'no_trio', 'fazer_trio'],
  // Bloco 1b: os benefícios — o cashback e o prêmio perguntados antes do pagamento; o cupom, só quando o cliente diz.
  usarCashback: ['usar_cashback', 'usar_meu_cashback', 'usar_saldo', 'usar_o_cashback'],
  guardarCashback: ['guardar_cashback', 'guardar_para_depois', 'nao_usar_cashback', 'guardar_o_cashback'],
  usarCupom: ['usar_cupom', 'cupom', 'aplicar_cupom'],
  tirarCupom: ['tirar_cupom', 'remover_cupom', 'sem_cupom'],
  usarPremio: ['usar_premio', 'usar_o_premio', 'resgatar_premio'],
  guardarPremio: ['guardar_premio', 'deixar_para_depois', 'nao_usar_premio'],
  // D4c (mig 455): o pedido AGENDADO — o horário que o cliente disse (observacao = "hoje 19:30"), ou "o quanto antes".
  agendar: ['agendar', 'agendar_pedido', 'marcar_horario', 'agendar_horario', 'horario'],
  // D4c (G6): o pedido agendado JÁ REGISTRADO — mudar o horário (até o preparo começar) e cancelar (com o "Sim, cancelar").
  horarioDoAgendado: ['pedido_horario', 'mudar_horario', 'mudar_horario_do_pedido', 'horario_do_pedido'],
  cancelarAgendado: ['cancelar_agendado', 'pedido_cancelar_agendado', 'cancelar_pedido_agendado'],
  // C12 (30/11/2026): o cliente cancela o pedido JÁ FEITO pelo atendente (`common/cancelamento-pelo-cliente.ts`).
  cancelarPedido: ['cancelar_pedido_feito', 'cancelar_o_pedido_feito', 'pedido_cancelar', 'nao_vou_receber'],
};

/** G5 (D4c): o pedido em montagem está AGENDADO e a loja tem o Pix online no cardápio — só o Pix, pago na hora. */
const soPixNoPedido = (menu: any, c: { entrega?: unknown } | null | undefined): boolean =>
  !!agendamentoDoCarrinho(c) && menu?.loja?.agendado?.pixObrigatorio === true;

/** O pedaço da entrega que guarda o horário agendado (para não perdê-lo quando a entrega é trocada). */
const comAgendamento = (c: { entrega?: unknown } | null | undefined): { agendamento?: string } => {
  const v = agendamentoDoCarrinho(c);
  return v ? { agendamento: v } : {};
};

/** O horário agendado do pedido em montagem (guardado em `entrega.agendamento`, "AAAA-MM-DDTHH:MM" de São Paulo). */
export const agendamentoDoCarrinho = (c: { entrega?: unknown } | null | undefined): string | null => {
  const v = (c?.entrega as any)?.agendamento;
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? v : null;
};

/**
 * Como o robô fala do último pedido (teste do dono, 19/11/2026): SEMPRE com a data — "o seu último pedido, de 02/09, foi
 * 1x COMBO KIDS" —, e "o último que chegou a sair" quando os pedidos mais novos do cliente foram cancelados (sem isso, o
 * pedido de 2 meses atrás pareceu outro pedido).
 */
export function comoFalarDoUltimo(u: { numero?: string; quando: string; itens: string[]; canceladosDepois?: number; venceuNoPix?: boolean }): string {
  const itens = u.itens.join(', ');
  if (u.venceuNoPix) return `O pedido nº ${u.numero ?? ''} (${itens}) foi cancelado porque o Pix não foi pago no prazo de 10 minutos. ${REFAZER_O_QUE_VENCEU}`;
  const de = u.quando ? `, de ${u.quando},` : '';
  return u.canceladosDepois
    ? `Diga a data e que é o último que chegou a sair (os mais novos foram cancelados): "O último pedido seu que chegou a sair${de} foi ${itens}. Quer repetir ou fazer outro?"`
    : `Diga a data: "O seu último pedido${de} foi ${itens}. Quer repetir ou fazer outro?"`;
}

/** O pedido que o prazo do Pix cancelou (`expirarPixNaoPagos` grava "…não recebido no prazo (10 min)") nas últimas 3 horas. */
const VENCEU_NO_PIX = sql`coalesce(${pedidoExterno.status} = 'cancelado' and ${pedidoExterno.statusPagamento} = 'aguardando'
  and ${pedidoExterno.motivoCancelamento} ilike '%no prazo%' and ${pedidoExterno.criadoEm} > now() - interval '3 hours', false)`;

/**
 * Até quando o Pix do pedido vale ("22h31"): os 10 minutos contam da criação do pedido (`expirarPixNaoPagos`). Faltando menos de
 * 1 minuto, null — o cliente não chega a abrir o banco, e o código que ele pagasse depois cairia num pedido cancelado.
 */
export function pixDoPedidoValeAte(criadoEm: unknown, agora: Date = new Date()): string | null {
  const c = criadoEm instanceof Date ? criadoEm : new Date(String(criadoEm ?? ''));
  if (Number.isNaN(c.getTime())) return null;
  const vence = new Date(c.getTime() + 10 * 60_000);
  return vence.getTime() - agora.getTime() >= 60_000 ? horaNoFuso(vence).replace(':', 'h') : null;
}

/** "amanhã (sexta), 19:30" — o horário agendado do pedido em montagem como o cliente lê (ou nada, sem agendamento). */
export const agendadoParaTexto = (c: { entrega?: unknown } | null | undefined, agora: Date = new Date()): string | null => {
  const v = instanteDeSaoPaulo(agendamentoDoCarrinho(c));
  return v ? quandoDoAgendado(v, agora).texto : null;
};

/** O trio (ou combo) do lanche — "TRIO 08" do "Numero 08", "Trio X-Bacon" do "X-Bacon" —, à venda; da cópia com mais etapas. */
export function trioDoLanche(menu: any, lanche: any): any | null {
  if (!lanche || /^(trio|combo)\b/.test(normalizar(lanche.nome))) return null;
  const nucleo = nucleoDoNome(lanche.nome);
  if (!nucleo) return null;
  const etapas = (p: any) => (Array.isArray(p?.grupos) ? p.grupos.length : 0);
  return (
    (menu?.produtos ?? [])
      .filter((p: any) => !p.esgotado && p.id !== lanche.id && /^(trio|combo)\b/.test(normalizar(p.nome)) && nucleoDoNome(p.nome) === nucleo)
      .sort((a: any, b: any) => etapas(b) - etapas(a))[0] ?? null
  );
}

/** Os tipos de mensagem que podem confirmar o resumo: texto e o toque num botão ou numa opção. Áudio, foto e figurinha não. */
const TIPOS_QUE_CONFIRMAM = new Set(['text', 'interactive', 'button', 'poll']);

/**
 * O REGEM JÁ MANDOU A MENSAGEM DO PASSO (Q3 do `docs/plano-atendente-qualidade.md`, o jeito — a 3ª rodada da avaliação,
 * 02/12/2026): a juíza descontou em quase todas as conversas "repetiu o que o sistema já tinha mandado" — a orientação antiga
 * ("responda só algo curto") virava "Pronto! Pedido nº 15 alterado…" logo depois do "✅ Pronto! Pedido nº 15 alterado". Agora a
 * IA não escreve nada sobre o passo, e o retorno leva `jaMandou` com o texto que saiu: o atendente tira da resposta o que só o
 * repete (`tirarOEcoDoPasso`) e não manda nada quando não sobra nada.
 */
export const ORIENTACAO_JA_MANDOU =
  'O Regem JÁ MANDOU a mensagem deste passo ao cliente: não escreva nada sobre ela (nem "Pronto", nem "Confere aí", nem o que mudou) — a sua resposta pode ficar vazia. Só escreva se o cliente perguntou outra coisa na mesma mensagem, e aí responda só a ela.';

/** A recusa do registro sem a confirmação do cliente (mig 431): o que a IA diz e o que espera. */
export const MENSAGEM_SEM_CONFIRMACAO =
  'O cliente ainda não confirmou este resumo: nada foi registrado. Diga só "Confere aí e me diz se posso registrar 👆" e espere ele tocar em "Pode registrar" (ou responder que sim). Se ele respondeu por áudio, peça para tocar no botão do resumo. Se ele JÁ respondeu que sim e mesmo assim não valeu (ou disse que não vê o botão), não repita o "Confere aí": peça, com gentileza, para ele mandar só a palavra "sim", sozinha numa mensagem — e nunca diga que o sistema não reconheceu o que ele mandou.';

@Injectable()
export class RoboPedidoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('RoboPedido');

  // O anotador da confirmação (mig 431) só na nuvem: é lá que o WhatsApp chega e que existe o carrinho do robô.
  onModuleInit(): void {
    if (!ehServidorLocal()) definirAnotadorDaConfirmacao((m) => this.anotarConfirmacao(m));
  }

  onModuleDestroy(): void {
    definirAnotadorDaConfirmacao(null);
  }

  /**
   * A CONFIRMAÇÃO DO CLIENTE (mig 431 — o documento do dono de 16/11/2026): chamada com CADA mensagem do WhatsApp, antes de
   * ela ir à IA (`juntar-mensagens.ts`). Quando o cliente responde ao resumo para conferir com "Pode registrar" (ou "Sim,
   * quero os dois"), o "1" do menu numerado ou um sim claro, e o resumo DESTA versão já foi enviado, anota
   * `confirmado_versao = versao`. O registro exige essa anotação: quem confirma é o cliente, não a leitura que a IA faz da
   * conversa ("obrigado", figurinha, áudio ou um "sim" a outra pergunta não registram pedido). Devolve se anotou.
   */
  async anotarConfirmacao(msg: any): Promise<boolean> {
    if (!TIPOS_QUE_CONFIRMAM.has(String(msg?.tipo ?? ''))) return false;
    if (!ehConfirmacaoDoResumo(msg?.texto) && !confirmaDepoisDeEntender(msg?.texto)) return false;
    const de = String(msg?.de ?? '');
    // As conversas que não são de telefone (o teste do atendente, o chat do iFood/99, o Direct, o comentário) não têm carrinho.
    if (/^[a-z]+:/i.test(de)) return false;
    const tenantId = String(msg?.tenantId ?? '');
    const chave = chaveTelefone(de);
    if (!/^[0-9a-f-]{36}$/i.test(tenantId) || !chave) return false;
    const r = linhasDe(
      await this.db.execute(sql`
        update robo_carrinho set confirmado_versao = versao
         where tenant_id = ${tenantId}::uuid and telefone_chave = ${chave} and status = 'aberto'
           and resumo_versao = versao and confirmado_versao is distinct from versao
        returning id`),
    );
    return r.length > 0;
  }

  /**
   * O "1" ERA DE OUTRO MENU (ERR-2158): o anotador vê a mensagem sozinha e conta o "1" como o sim do resumo; quem sabe que o último menu da
   * conversa era outro é o atendente, que lê a memória. Ele desfaz a anotação antes de a IA responder. Devolve se havia o que desfazer.
   */
  async naoEraConfirmacao(tenantId: string, de: string): Promise<boolean> {
    const chave = chaveTelefone(de);
    if (/^[a-z]+:/i.test(de) || !/^[0-9a-f-]{36}$/i.test(tenantId) || !chave) return false;
    const r = linhasDe(
      await this.db.execute(sql`
        update robo_carrinho set confirmado_versao = null
         where tenant_id = ${tenantId}::uuid and telefone_chave = ${chave} and status = 'aberto' and confirmado_versao is not null
        returning id`),
    );
    return r.length > 0;
  }

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly cardapio: CardapioService,
    private readonly evolution: WhatsappService,
    private readonly cloud: WhatsappCloudService,
    // A mudança do pedido já feito (PR 3): a MESMA alteração da equipe e o chamado quando a loja não responde. Opcionais:
    // os testes que só montam o pedido criam o serviço sem elas (a mudança responde "indisponível").
    @Optional() private readonly delivery?: DeliveryService,
    @Optional() private readonly atendimento?: AtendimentoService,
    // O Pix do item que o robô põe no pedido já pago (mig 373). Opcional como as duas de cima.
    @Optional() private readonly adicionalPix?: AdicionalPixService,
    // A trava do pedido enquanto o cliente altera (mig 517). Opcional: sem ela, a mudança segue como antes (sem segurar).
    @Optional() private readonly travas?: PedidoTravaService,
    // A devolução parcial do Pix (mig 557): o "Tirar e devolver" pede ao banco na hora (com prazo) e a rotina segue. Opcional.
    @Optional() private readonly devolucoes?: DevolucaoPixService,
    // O sinal de tempo real do recado à entrega na tela da loja (F2b da Q9). Opcional: sem ele, a tela lê de tempo em tempo.
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /** A loja (pela chave do número, com a senha do robô) e o cliente (pela ficha da conversa, da mesma loja). */
  async contexto(segredo: string, ficha: unknown, instancia?: string, phoneNumberId?: string): Promise<Contexto> {
    const token = await this.cardapio.tokenDaLojaDoRobo(segredo, instancia, phoneNumberId);
    const conversa = lerConversa(ficha);
    const cfg = await this.cardapio.resolver(token);
    if (!conversa || conversa.tenantId !== cfg.tenantId)
      throw new UnauthorizedException('Conversa não reconhecida: use a ficha que veio com a mensagem do cliente.');
    return { token, cfg, conversa };
  }

  /**
   * As rotas do pedido na conversa de TESTE do atendente (`teste:<id>` na instância, mig 382): NUNCA mexem em carrinho,
   * comanda, cliente, pagamento, Pix nem impressão — o pedido não é montado no teste (o rascunho é por telefone e as
   * ferramentas mandam mensagens direto ao cliente). Com a senha do robô e a conversa de teste que existe, a resposta é a
   * recusa de regra (`ok: false`, `motivo: 'teste'`) e a conversa de teste ganha UMA linha 'sistema' por fala do "cliente".
   */
  async pedidoNoTeste(segredo: string, instancia: string) {
    if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
    const teste = await testeDaChave(this.db, instancia);
    if (!teste) throw new NotFoundException('Conversa de teste não encontrada.');
    await gravarUmaVezPorFala(this.db, teste, LINHA_DO_PEDIDO.texto, LINHA_DO_PEDIDO.simulado);
    return { ...RESPOSTA_DO_PEDIDO_NO_TESTE };
  }

  /**
   * As rotas do pedido na fala do CHAT DO iFOOD E DA 99 (`chat:<id>` na instância, F5 — mig 383): NUNCA mexem em carrinho,
   * comanda, cliente, pagamento, Pix nem impressão — o pedido é da plataforma. Com a senha do robô e a fala que existe, a
   * recusa de regra (`ok: false`, `motivo: 'chat_da_plataforma'`); fala que não existe = 404.
   */
  async pedidoNoChat(segredo: string, instancia: string) {
    if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
    if (!(await conversaDaChave(this.db, instancia))) throw new NotFoundException('Conversa do chat não encontrada.');
    return { ...RESPOSTA_DO_PEDIDO_NO_CHAT };
  }

  /**
   * O recado do cliente à entrega pelo CHAT DO iFOOD E DA 99 (F2a/F2b da Q9, `ponte-chat/recado-da-entrega.ts`): só na chave
   * `chat:` — fora dela não há o que fazer (o WhatsApp tem o caminho dele); com a senha errada, 401 antes de tudo. O corpo
   * só com os campos da ferramenta (V158), conferido antes de qualquer leitura.
   */
  async recadoDaEntrega(segredo: string, instancia: string, dto: unknown) {
    if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
    if (!ehChaveDoChat(instancia)) throw new NotFoundException('O recado à entrega é só no chat do iFood e da 99.');
    const corpo = conferirCorpoDoRecado(dto);
    return recadoDaEntregaNoChat(this.db, this.events ? (e, d) => this.events?.emit(e, d) : undefined, segredo, instancia, corpo);
  }

  /** O que o cliente pede à cozinha pelo chat do iFood e da 99 (CH-9, `ponte-chat/recado-da-cozinha.ts`): as travas do recado à entrega. */
  async recadoDaCozinha(segredo: string, instancia: string, dto: unknown) {
    if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
    if (!ehChaveDoChat(instancia)) throw new NotFoundException('O recado à cozinha é só no chat do iFood e da 99.');
    const corpo = conferirCorpoDoRecadoACozinha(dto);
    return recadoDaCozinhaNoChat(
      this.db,
      this.events ? (e, d) => this.events?.emit(e, d) : undefined,
      this.delivery ? (o) => this.delivery!.recadoNaCozinha(o) : undefined,
      segredo,
      instancia,
      corpo,
    );
  }

  /**
   * As rotas do pedido no COMENTÁRIO de um post do Instagram (`cm:<conversa>` na instância, F6 — mig 384): NUNCA mexem em
   * carrinho, comanda, cliente, pagamento, Pix nem impressão (o comentário é público e não tem telefone). Com a senha do
   * robô e a conversa que existe, a recusa de regra (`ok: false`, `motivo: 'comentario_do_instagram'`); senão 404.
   */
  async pedidoNoComentario(segredo: string, instancia: string) {
    if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
    if (!(await comentarioDaChave(this.db, instancia))) throw new NotFoundException('Comentário do Instagram não encontrado.');
    return { ...RESPOSTA_DO_PEDIDO_NO_COMENTARIO };
  }

  // ───────────────────────── leitura ─────────────────────────

  /**
   * O cliente da conversa no cadastro da loja (pelo telefone, em qualquer das formas), os endereços dele (até 5) e qual
   * deles foi o ÚLTIMO usado (o do pedido de entrega mais recente) — é o que o robô oferece primeiro (pedido do dono).
   */
  private async clienteDaConversa(ctx: Contexto): Promise<ClienteDaConversa> {
    const [c] = await this.db
      .select({ id: cliente.id, nome: cliente.nome, telefone: cliente.telefone })
      .from(cliente)
      .where(and(eq(cliente.tenantId, ctx.cfg.tenantId), inArray(cliente.telefone, formasDaChave(ctx.conversa.chave))))
      .orderBy(desc(cliente.totalPedidos), cliente.criadoEm)
      .limit(1);
    if (!c) return null;
    const enderecos = await this.db
      .select()
      .from(clienteEndereco)
      .where(and(eq(clienteEndereco.tenantId, ctx.cfg.tenantId), eq(clienteEndereco.clienteId, c.id)))
      .orderBy(desc(clienteEndereco.principal), desc(clienteEndereco.criadoEm))
      .limit(5);
    let ultimo: number | null = enderecos.length ? 1 : null;
    if (enderecos.length > 1) {
      const [ped] = await this.db
        .select({ rua: pedidoExterno.enderecoRua, numero: pedidoExterno.enderecoNumero })
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, ctx.cfg.tenantId), eq(pedidoExterno.clienteId, c.id), eq(pedidoExterno.tipo, 'entrega')))
        .orderBy(desc(pedidoExterno.criadoEm))
        .limit(1);
      const chave = (r: unknown, n: unknown) => `${normalizar(r)}|${normalizar(n)}`;
      const i = ped ? enderecos.findIndex((e) => chave(e.logradouro, e.numero) === chave(ped.rua, ped.numero)) : -1;
      if (i >= 0) ultimo = i + 1;
    }
    return { ...c, enderecos, ultimo };
  }

  /** O carrinho aberto da conversa (o que passou de 12 h sem mudar é cancelado antes). */
  private async carrinhoAberto(ctx: Contexto): Promise<Carrinho | null> {
    await this.vencer(this.db, ctx);
    const [c] = await this.db
      .select()
      .from(roboCarrinho)
      .where(
        and(
          eq(roboCarrinho.tenantId, ctx.cfg.tenantId),
          eq(roboCarrinho.telefoneChave, ctx.conversa.chave),
          eq(roboCarrinho.status, 'aberto'),
        ),
      );
    return c ?? null;
  }

  private async vencer(db: any, ctx: Contexto) {
    await db.execute(sql`
      update robo_carrinho set status = 'cancelado', atualizado_em = now()
       where tenant_id = ${ctx.cfg.tenantId}::uuid and telefone_chave = ${ctx.conversa.chave}
         and status = 'aberto' and atualizado_em < now() - ${VALIDADE_DO_CARRINHO}`);
  }

  /**
   * Quem é o cliente, os endereços salvos (numerados para o robô escolher), o último usado e o pedido em montagem. Bloco 1
   * do plano de 31/10/2026: `emCurso` (há pedido em montagem — continuar, sem mandar o link) e `ultimoPedido` (o cliente
   * conhecido pode repetir: os itens que ainda estão à venda).
   */
  /**
   * "TEM PROMOÇÃO? TEM CUPOM?" (item 5 do plano das leituras do Mister, 27/11): os cupons que ESTE cliente pode usar agora —
   * o mesmo filtro da sugestão do fechamento do cardápio (`cuponsDisponiveis`: sem os pessoais e os "só aniversariantes"; as
   * condições — só novos, dias sem comprar, limite por cliente — conferidas pelo telefone da conversa, nunca um número que a
   * IA mande) — e os planos da fidelidade da loja. Só leitura.
   */
  async promocoes(ctx: Contexto) {
    const cli = await this.clienteDaConversa(ctx);
    // A vitrine do cardápio (04/12/2026): os produtos em promoção e os banners, do menu público. Sem o menu, os cupons e a
    // fidelidade respondem sozinhos (a vitrine fica vazia, com o log).
    const [cupons, promos, menu] = await Promise.all([
      this.cardapio.cuponsDisponiveis(ctx.token, cli?.telefone ?? ctx.conversa.chave, 0),
      this.cardapio.promosPublico(ctx.token),
      this.cardapio.menu(ctx.token).catch((e: any) => {
        this.logger.warn(`promoções sem a vitrine do cardápio (só cupons e fidelidade): ${e?.message ?? e}`);
        return null;
      }),
    ]);
    return promocoesParaOCliente(cupons, { ativa: !!promos?.fidelidadeAtiva, planos: promos?.planos ?? [] }, vitrineDoCardapio(menu));
  }

  /**
   * A chave da memória da conversa (27/11, ERR-629): o fluxo do n8n (2.6) junta este valor à chave da memória do atendente.
   * É o começo do id do último pedido do cliente — não muda enquanto ele monta um pedido e muda quando um pedido novo entra
   * (pelo robô, pelo cardápio ou por um aplicativo). Assim o pedido seguinte começa sem as mensagens do anterior (o
   * atendente repetiu as formas de pagamento de um pedido de 5 horas antes). Cliente sem cadastro = sem chave (a de sempre).
   */
  private async chaveDaMemoria(ctx: Contexto, cli: ClienteDaConversa): Promise<string | null> {
    if (!cli?.id) return null;
    const [p] = await this.db
      .select({ id: pedidoExterno.id })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, ctx.cfg.tenantId), eq(pedidoExterno.clienteId, cli.id)))
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(1);
    return p?.id ? String(p.id).replace(/-/g, '').slice(0, 12) : null;
  }

  async ver(ctx: Contexto) {
    const [menu, cli, c] = await Promise.all([this.cardapio.menu(ctx.token), this.clienteDaConversa(ctx), this.carrinhoAberto(ctx)]);
    const produtos = new Map<string, any>((menu?.produtos ?? []).map((p: any) => [p.id, p]));
    const visao = (await this.calcular(ctx, menu, c, cli)).visao;
    const emCurso = Array.isArray(c?.itens) && (c!.itens as Linha[]).length > 0;
    const ultimo = emCurso ? null : await this.ultimoPedidoDoCliente(ctx, cli, produtos);
    const beneficios = await this.beneficiosParaVer(ctx, cli);
    // O pedido JÁ FEITO em andamento (PR 3): o robô vê os itens numerados e se dá para mudar. Falhou a leitura: a conversa
    // segue sem ele (o robô só não oferece a mudança agora) e o motivo fica no log.
    const feito = await this.pedidoFeitoDaConversa(ctx, cli).catch((e: any) => {
      this.logger.warn(`pedido feito da conversa não lido: ${e?.message ?? e}`);
      return null;
    });
    // O cartão do cliente (F6 do plano do perfil): só com o módulo "Perfil do cliente" ligado e sem o "não analisar".
    // Falhou a leitura: a conversa segue sem ele.
    const cartao = cli?.id
      ? await cartaoDoCliente(this.db, ctx.cfg.tenantId, cli.id).catch((e: any) => {
          this.logger.warn(`cartão do cliente não lido: ${e?.message ?? e}`);
          return null;
        })
      : null;
    const chaveDaMemoria = await this.chaveDaMemoria(ctx, cli).catch((e: any) => {
      this.logger.warn(`chave da memória não lida: ${e?.message ?? e}`);
      return null;
    });
    const bebida = ehChaveDoChat(ctx.conversa.chave) ? '' : linhaDaBebida(menu);
    // "Cadê meu pedido?" com a previsão real (26/11): as horas, quem entrega, a vez do cliente e o link de acompanhar.
    const acompanhar = feito ? await this.acompanharDoFeito(ctx.cfg.tenantId, feito.ped) : null;
    return {
      ...(chaveDaMemoria ? { chaveDaMemoria } : {}),
      ...(bebida ? { bebidaAlcoolica: bebida } : {}),
      cliente: cli
        ? { conhecido: true, nome: cli.nome ?? null }
        : { conhecido: false, nome: null, dica: 'Cliente novo: pergunte o nome para o pedido.' },
      enderecosSalvos: (cli?.enderecos ?? []).map((e, i) => ({ n: i + 1, endereco: this.textoDoSalvo(e) })),
      ultimoEndereco: cli?.ultimo ?? null,
      emCurso,
      ...(emCurso ? { dicaEmCurso: 'Há um pedido em montagem: pergunte se quer continuar ou acrescentar algo — não mande o link do cardápio.' } : {}),
      // O pedido AGENDADO (teste do dono, 29/11/2026): o atendente leu "onze e meia" como 11:30 da manhã e respondeu "essa
      // hora já passou" sem perguntar ao sistema. Com a loja aceitando agendar e nada marcado, a regra vem junto da consulta.
      ...(menu?.loja?.agendado?.ativo && !agendamentoDoCarrinho(c)
        ? {
            comoAgendar:
              // LIC-758 (.f65): a orientação diz o que fazer — sem as frases proibidas escritas, que a IA passava ao cliente.
              'Se o cliente disser um horário para o pedido, mande mexer_no_pedido com acao = agendar e observacao = o horário como ele disse, AGORA, antes de responder sobre o horário: quem diz se o horário serve (e se é de dia ou de noite) é a resposta do sistema.',
          }
        : {}),
      ...(ultimo
        ? {
            ultimoPedido: {
              numero: ultimo.numero,
              quando: ultimo.quando,
              itens: ultimo.itens,
              ...(ultimo.foraDoCardapio.length ? { foraDoCardapio: ultimo.foraDoCardapio } : {}),
              ...(ultimo.canceladosDepois ? { canceladosDepois: ultimo.canceladosDepois } : {}),
              comoFalar: comoFalarDoUltimo(ultimo),
              comoRepetir: 'mexer_no_pedido com acao = repetir',
            },
          }
        : {}),
      ...(beneficios ? { beneficios } : {}),
      ...(cartao ? { cartao } : {}),
      ...(feito
        ? {
            pedidoFeito: {
              // O "novo" de que o cliente já recebeu "pedido aceito" é "em produção" aqui também (a mesma regra do "cadê meu pedido?").
              ...visaoDoPedidoFeito(feito.p, situacaoComAVolta(acompanhar, this.situacaoDoFeito(ctx, feito)), lerMudanca(c?.mudanca), lerMudancaQueEspera(c?.mudanca)),
              pagamento: pagamentoDoPedidoFeito(feito.ped, feito.p),
              ...(acompanhar ? { acompanhar } : {}),
            },
          }
        : {}),
      pedido: visao,
    };
  }

  /**
   * O que o cliente tem de benefício (Bloco 1b): o saldo de cashback e os vales, os pontos da fidelidade (quanto falta
   * para o prêmio) e os prêmios para usar — para responder "quanto tenho de cashback?". O robô não abre a conversa com
   * isso: o Regem pergunta do cashback e do prêmio antes do pagamento. Nada = não vem.
   */
  private async beneficiosParaVer(ctx: Contexto, cli: ClienteDaConversa) {
    try {
      const tel = this.telefoneDosBeneficios(ctx, cli);
      const b = await this.cardapio.beneficiosDoCliente(ctx.cfg, tel, 0, { saldo: true, clienteId: cli?.id });
      const fid = b.fidelidade ?? [];
      const saldo = Number(b.saldoCashback) || 0;
      const pontos = Number(b.pontosCashback) || 0;
      const r: Record<string, unknown> = {};
      if (saldo > 0) r.saldoCashback = reais(saldo);
      // "Até quando vale?" (A12, 04/12/2026): o dia em que o saldo vence, na hora de São Paulo — a leitura já zerou o vencido.
      if (saldo > 0 && b.cashbackVenceEm)
        r.cashbackVenceEm = new Date(b.cashbackVenceEm).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' });
      if (pontos > 0) r.pontosCashback = pontos;
      if (b.vales.length) r.vales = b.vales.map((v: any) => `${v.descricao ?? 'Vale'} — ${reais(Number(v.valor) || 0)}`);
      // O prêmio pronto vem ANTES dos pontos, e o plano que ele completou diz isso (ERR-2081): quando o prêmio sai, os pontos recomeçam —
      // com "0 de 10" e o prêmio soltos, a IA leu só o número e disse a quem tinha o prêmio que ele não estava disponível.
      if (b.premios.length)
        r.premiosParaUsar = b.premios.map((p) => ({
          premio: p.nome,
          ...(p.escolhaEntre.length ? { escolhaEntre: p.escolhaEntre } : {}),
          ...(p.prazoEm
            ? { valeAte: new Date(p.prazoEm).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' }) }
            : {}),
        }));
      const completos = new Set(b.premios.map((p) => p.plano));
      if (fid.length) r.fidelidade = fid.map((f) => (completos.has(f.plano) ? { ...f, jaGanhou: PONTOS_DO_PROXIMO_PREMIO } : f));
      // "Cadê os meus pontos?" (ERR-1914, a noite de 23/12/2026): só com o número, a IA o repetiu três vezes a um cliente e disse a outro
      // que "pode ser uma diferença no cadastro" — os pedidos deles eram do Anota Aí, um cancelado e um sem item do plano.
      if (b.fidelidadeNaoContou) r.fidelidadeNaoContou = b.fidelidadeNaoContou;
      if (!Object.keys(r).length) return null;
      const dicas = ['Só fale disto se o cliente perguntar; o Regem pergunta do cashback e do prêmio antes do pagamento.'];
      if (b.premios.length) dicas.push('Ele JÁ TEM prêmio para usar (premiosParaUsar): comece por ele. A conta dos pontos que vem depois já é do próximo prêmio.');
      // O prêmio como ele é (ERR-1977): "1 trio à sua escolha, por nossa conta", com os trios que ele pode escolher.
      if (fid.length || b.premios.length)
        dicas.push(
          'O prêmio da fidelidade se conta como veio (recompensa ou premio), nunca virado em um valor em reais. Com escolhaEntre, diga que ele escolhe um deles, cite dois ou três e mande a lista inteira só se ele pedir.',
        );
      // A regra do `descontosDoPedido`, com o escopo escrito (ERR-1235): sem ela, "posso pedir só o prêmio?" ficava sem resposta.
      const minimo = Number(ctx.cfg?.pedidoMinimo) || 0;
      if (b.premios.length && minimo > 0)
        dicas.push(`Na entrega, usar o prêmio pede ${reais(minimo)} em itens (o produto do prêmio conta); na retirada, não há mínimo.`);
      if (r.fidelidadeNaoContou) dicas.push('Se ele achar que falta ponto, o motivo é o fidelidadeNaoContou: explique por ele, nunca por outro.');
      // "E os que eu fiz aqui mesmo?" (A16): o Regem sabe que nenhum daqui ficou de fora — é resposta, não caso para a equipe.
      if (b.fidelidadeNaoContou?.feitosAqui) dicas.push('Se ele perguntar dos pedidos que fez aqui, responda pelo feitosAqui: é o que o sistema conferiu, não precisa da equipe.');
      return { ...r, dica: dicas.join(' ') };
    } catch (e: any) {
      // Benefício que não se leu não derruba a conversa: o robô só não sabe o saldo agora.
      this.logger.warn(`benefícios do cliente não lidos: ${e?.message ?? e}`);
      return null;
    }
  }

  private textoDoSalvo(e: any): string {
    const ref = e?.referencia || e?.complemento;
    return [[e?.logradouro, e?.numero].filter(Boolean).join(', '), e?.bairro, ref ? `ref: ${ref}` : ''].filter((s) => s && String(s).trim()).join(' · ');
  }

  // ───────────────────────── gravação ─────────────────────────

  /**
   * Muda o carrinho aberto (cria se não houver) numa transação curta: trava a linha, aplica a mudança e sobe a versão.
   * A mudança recebe o carrinho como está AGORA (duas mensagens ao mesmo tempo não se atropelam) e pode recusar. Mudança
   * que não muda nada (a IA repetiu a chamada) não sobe a versão: o resumo que o cliente viu continua valendo.
   *
   * IMPASSE (achado do vigia de 10/12/2026, ERR-481): duas mensagens do mesmo cliente ao mesmo tempo podem se cruzar nas
   * travas (o `vencer` e o `insert … on conflict` antes do `for update`) e o Postgres derruba uma com 40P01 — a ferramenta
   * da IA falhava ("mexer_no_pedido falhou: deadlock detected"). A transação só grava no banco, com chave e `on conflict`,
   * e a mudança é pura (recebe o carrinho de AGORA): refeita do começo, dá o mesmo resultado que daria sem o cruzamento.
   */
  private async mudar(ctx: Contexto, mudanca: (c: Carrinho) => Mudanca | Recusa): Promise<Mudou> {
    return repetirNoImpasse(() => this.mudarUmaVez(ctx, mudanca), {
      aoRepetir: (tentativa, e: any) =>
        this.logger.warn(`carrinho: ${e?.code ?? ''} ${String(e?.message ?? e).slice(0, 120)} — refazendo (tentativa ${tentativa + 1})`),
    });
  }

  private async mudarUmaVez(ctx: Contexto, mudanca: (c: Carrinho) => Mudanca | Recusa): Promise<Mudou> {
    return this.db.transaction(async (tx: any) => {
      await this.vencer(tx, ctx);
      // Um aberto por cliente (índice único parcial): a corrida de duas mensagens cai no "do nothing".
      await tx.execute(sql`
        insert into robo_carrinho (tenant_id, telefone, telefone_chave)
        values (${ctx.cfg.tenantId}::uuid, ${ctx.conversa.telefone}, ${ctx.conversa.chave})
        on conflict (tenant_id, telefone_chave) where status = 'aberto' do nothing`);
      const [c] = linhasDe(
        await tx.execute(sql`
          select * from robo_carrinho
           where tenant_id = ${ctx.cfg.tenantId}::uuid and telefone_chave = ${ctx.conversa.chave} and status = 'aberto'
           for update`),
      );
      const atual = this.carrinhoDaLinha(c);
      const r = mudanca(atual);
      if ((r as Recusa).ok === false) return { carrinho: atual, recusa: r as Recusa, mudou: false };
      // O carimbo de quando cada item entrou (`em`, D3) não é mudança: a conferência do "nada mudou" não o vê.
      const igual = Object.entries(r as Mudanca).every(([k, v]) =>
        k === 'itens' ? estavel(semCarimbo(v)) === estavel(semCarimbo(atual.itens)) : estavel(v) === estavel((atual as any)[k]),
      );
      if (igual) return { carrinho: atual, recusa: null, mudou: false };
      const dados: any = Array.isArray((r as any).itens)
        ? { ...(r as any), itens: carimbarLinhas((r as any).itens, (atual.itens ?? []) as Linha[], new Date()) }
        : r;
      const [novo] = await tx
        .update(roboCarrinho)
        .set({ ...dados, versao: sql`${roboCarrinho.versao} + 1`, atualizadoEm: new Date() })
        .where(eq(roboCarrinho.id, atual.id))
        .returning();
      return { carrinho: novo as Carrinho, recusa: null, mudou: true };
    });
  }

  /** A linha crua (snake_case, do `execute`) no formato do Drizzle. */
  private carrinhoDaLinha(r: any): Carrinho {
    return {
      id: r.id,
      tenantId: r.tenant_id,
      telefone: r.telefone,
      telefoneChave: r.telefone_chave,
      clienteNome: r.cliente_nome,
      itens: r.itens ?? [],
      entrega: r.entrega ?? null,
      pagamento: r.pagamento ?? null,
      versao: Number(r.versao) || 0,
      status: r.status,
      pedidoId: r.pedido_id,
      resumoVersao: r.resumo_versao != null ? Number(r.resumo_versao) : null,
      repetidoVersao: r.repetido_versao != null ? Number(r.repetido_versao) : null,
      confirmadoVersao: r.confirmado_versao != null ? Number(r.confirmado_versao) : null,
      itensFechados: !!r.itens_fechados,
      observacao: r.observacao ?? null,
      mudanca: r.mudanca ?? null,
      criadoEm: r.criado_em,
      atualizadoEm: r.atualizado_em,
    } as Carrinho;
  }

  /** A resposta de toda ferramenta que muda: o pedido como ficou e, se ficou completo, o resumo para conferir enviado. */
  private async responder(ctx: Contexto, menu: any, r: Mudou, feito?: string, aviso?: string | null) {
    const calc = await this.calcular(ctx, menu, r.carrinho, await this.clienteDaConversa(ctx));
    let pedido = calc.visao;
    if (!r.recusa && r.mudou && calc.podeRegistrar) pedido = (await this.mandarParaConferir(ctx, r.carrinho, calc)).visao;
    return r.recusa ? { ...r.recusa, pedido } : { ok: true, feito: feito ?? null, ...(aviso ? { aviso } : {}), pedido };
  }

  /**
   * O adicional que o cliente pediu mais de uma vez numa etapa que não repete (caminho A, 31/10/2026): entrou uma vez — o
   * robô avisa, em vez de dizer "2 ovos" com o pedido indo com 1.
   */
  private avisoDoQueNaoRepete(produto: any, naoRepete: string[], entrouSozinha: string[] = []): string | null {
    // A etapa obrigatória de uma opção só entrou sem perguntar (C7, 22/12/2026): o cliente sabe pelo aviso, não calado.
    const sozinha = entrouSozinha?.length
      ? `No ${produto?.nome ?? 'item'}, já pus ${entrouSozinha.join(' e ')} — não precisa perguntar; diga isso numa frase junto do resto.`
      : null;
    if (!naoRepete?.length) return sozinha;
    const nomes = naoRepete.join(', ');
    const repete = `Avise o cliente: no ${produto?.nome ?? 'item'}, ${nomes} ${naoRepete.length > 1 ? 'vão' : 'vai'} uma vez só (a loja não deixa repetir ${naoRepete.length > 1 ? 'esses adicionais' : 'esse adicional'}). Entrou uma vez.`;
    return sozinha ? `${repete} ${sozinha}` : repete;
  }

  /**
   * O PEDIDO AGENDADO pelo atendente (D4c, mig 455 — protótipo, parte 2, "WhatsApp da loja"): o horário que o cliente
   * disse, conferido pelas mesmas regras das janelas do cardápio (`horarioParaORobo`), fica no pedido em montagem
   * (`entrega.agendamento`); "o quanto antes" tira. A janela cheia volta com as duas livres mais perto para oferecer. O
   * registro confere tudo de novo.
   */
  private async agendarPedido(ctx: Contexto, menu: any, texto: unknown) {
    const atual = await this.carrinhoAberto(ctx);
    const tipo = (atual?.entrega as any)?.tipo ?? null;
    const conf: any = await this.cardapio.horarioParaORobo(ctx.token, texto, tipo);
    if (!conf.ok)
      return this.semMudar(
        ctx,
        menu,
        recusa(
          'horario',
          conf.mensagem,
          conf.sugestoes?.length
            ? {
                sugestoes: conf.sugestoes,
                comoResponder:
                  conf.motivo === 'duvida'
                    ? 'pergunte se é de manhã ou à noite com as opções (sugestoes) como vieram — o horário de cada uma tem vaga — e, escolhida, mexer_no_pedido com acao = agendar e observacao = a opção como veio'
                    : 'ofereça as duas mais perto como opções e, escolhida, mexer_no_pedido com acao = agendar e observacao = o dia e a hora',
              }
            : {},
        ),
      );
    if (conf.tirar) {
      const r = await this.mudar(ctx, (c) => {
        const e: any = { ...((c.entrega as any) ?? {}) };
        delete e.agendamento;
        return { entrega: Object.keys(e).length ? e : null } as any;
      });
      return this.responder(ctx, menu, r, 'agendamento tirado: o pedido é para o quanto antes');
    }
    const r = await this.mudar(ctx, (c) => ({ entrega: { ...((c.entrega as any) ?? {}), agendamento: conf.valor } }) as any);
    return this.responder(
      ctx,
      menu,
      r,
      `agendado para ${conf.quando.texto} (chega entre ${conf.quando.hora} e ${conf.quando.ate})` +
        // A hora em que a cozinha começa depende do tipo (a entrega tem mais preparo): sem "entrega ou retirada" ainda, não vai —
        // o B11 da 10ª rodada (03/12/2026) ouviu "começa às 10:05" e, no registro da retirada, "às 10:25".
        (tipo ? `; a cozinha começa às ${conf.comeca}` : '') +
        // "8 horas" numa loja que atende à noite (regra do dono, 28/11/2026): o atendente diz o horário ENTENDIDO.
        (conf.entendido
          ? `. O cliente disse ${conf.entendido.disse}; pelo horário de atendimento da loja, ficou ${conf.entendido.ficou} — diga ao cliente o horário entendido (ex.: "vou agendar para as ${conf.entendido.ficou}, no nosso horário de atendimento")`
          : '') +
        // Ainda sem "entrega ou retirada" (teste do dono, 29/11/2026): o horário serve só para RETIRAR — a entrega leva mais
        // tempo de preparo. O atendente diz isso ao perguntar entrega ou retirada; escolhida a entrega, o Regem recusa este
        // horário e devolve os da entrega.
        (conf.soRetirada
          ? `. ATENÇÃO: este horário serve só para RETIRAR na loja (a entrega leva mais tempo de preparo)${conf.entregaMaisPerto?.length ? `; para entrega, os mais perto são ${conf.entregaMaisPerto.join(' e ')}` : ''} — ao perguntar entrega ou retirada, diga isso ao cliente`
          : '') +
        (conf.pixObrigatorio ? '. O pedido agendado é pago no Pix, na hora: o Regem manda o código depois de registrar' : ''),
    );
  }

  /**
   * Os pedidos AGENDADOS ainda por acontecer desta conversa (D4c, G6): novo ou aceito, do telefone da FICHA da conversa ou
   * do cadastro achado por ele (V79 — nunca um número que a IA mande). O agendado pode ter sido feito dias antes: não
   * entra na janela de 12 h do pedido feito.
   */
  private async agendadosDaConversa(ctx: Contexto): Promise<any[]> {
    const cli = await this.clienteDaConversa(ctx);
    const peloTelefone = sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${ctx.conversa.chave}`;
    const doCliente = cli?.id ? or(peloTelefone, eq(pedidoExterno.clienteId, cli.id)) : peloTelefone;
    return this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, ctx.cfg.tenantId),
          eq(pedidoExterno.canal, 'cardapio'),
          eq(pedidoExterno.retiradaTipo, 'agendado'),
          inArray(pedidoExterno.status, ['novo', 'confirmado']),
          isNull(pedidoExterno.deletedAt),
          gte(pedidoExterno.agendamento, sql`now() - interval '1 hour'`),
          doCliente,
        ),
      )
      .orderBy(pedidoExterno.agendamento)
      .limit(5);
  }

  /** O agendado de que se fala: o único, ou o do número em `linha` (o número do pedido); vários sem número, a lista. */
  private async agendadoEscolhido(ctx: Contexto, dto: any): Promise<{ ok: true; p: any; numero: string } | Recusa> {
    const lista = await this.agendadosDaConversa(ctx);
    const numeroDe = (x: any) => String(x.displayId ?? x.numero ?? '');
    if (!lista.length) return recusa('sem_agendado', 'Não achei pedido agendado deste número para mudar ou cancelar.');
    const n = String(dto?.linha ?? '').replace(/\D/g, '');
    const p = n ? lista.find((x) => numeroDe(x).replace(/\D/g, '') === n) : lista.length === 1 ? lista[0] : null;
    if (!p)
      return recusa('qual_pedido', 'O cliente tem mais de um pedido agendado: pergunte qual e mande o número dele em linha.', {
        pedidos: lista.map((x) => `nº ${numeroDe(x)} — ${quandoDoAgendado(new Date(x.agendamento)).texto}`),
      });
    return { ok: true, p, numero: numeroDe(p) };
  }

  /**
   * MUDAR O HORÁRIO do agendado já registrado pela conversa (D4c, G6): pelo MESMO serviço da página do pedido e do painel
   * (`mudarHorarioDoAgendado`, origem `robo`) — só até o preparo começar, as mesmas regras e o limite da janela; o
   * aviso "horário mudou" sai de lá. O robô confirma com o cliente ANTES de chamar (as instruções).
   */
  private async mudarHorarioDoRegistrado(ctx: Contexto, dto: any) {
    const e = await this.agendadoEscolhido(ctx, dto);
    if (e.ok === false) return e;
    // A hora dita sem o dia é a do dia do pedido, nunca a de hoje (C11 da rodada das 22h35 de 31/12/2026).
    const dito = comODiaDoAgendado(dto?.observacao, new Date(e.p.agendamento));
    const lido = horarioDoTexto(dito);
    if (!lido || 'tirar' in lido) return recusa('horario', 'Pergunte o novo dia e a hora (ex.: hoje 20:00, amanhã 12:30).');
    // "8 horas" vale pelo horário de atendimento da loja (regra do dono, 28/11/2026): a mesma escolha do agendar; com a loja
    // atendendo nos dois horários, pergunta-se. A conferência de verdade (janela, limite, preparo) é a do mudarHorarioDoAgendado.
    const esc: any = await this.cardapio.horarioParaORobo(ctx.token, dito, e.p.tipo).catch(() => null);
    if (esc && !esc.ok && esc.motivo === 'duvida')
      return recusa('horario', esc.mensagem, {
        sugestoes: esc.sugestoes,
        comoResponder: `pergunte se é de manhã ou à noite com as opções (sugestoes) como vieram — o horário de cada uma tem vaga — e, escolhida, mexer_no_pedido com acao = pedido_horario, linha = ${e.numero} e observacao = a opção como veio`,
      });
    const valor: string = typeof esc?.valor === 'string' ? esc.valor : lido.valor;
    try {
      const r: any = await this.cardapio.mudarHorarioDoAgendado(ctx.cfg, e.p.id, valor, { origem: 'robo' });
      if (!r.mudou) return { ok: true, numero: e.numero, mudou: false, agendadoPara: quandoDoAgendado(new Date(e.p.agendamento)).texto };
      return {
        ok: true,
        numero: e.numero,
        mudou: true,
        agendadoPara: r.quando.texto,
        chegaEntre: `${r.quando.hora} e ${r.quando.ate}`,
        // C11 da 21ª rodada (ERR-1407): o aviso já levou o dia, a janela e a hora da cozinha — sem o dado, a IA dizia outra hora.
        cozinhaComecaAs: r.comeca,
        orientacao:
          'O Regem já mandou ao cliente o aviso do horário novo (o dia, a hora, a janela de chegada e a hora em que a cozinha começa — cozinhaComecaAs). Escreva só uma despedida curta, sem número, dia nem hora (ex.: "Combinado! 😊"), a não ser que ele tenha perguntado outra coisa.',
      };
    } catch (err: any) {
      if (err instanceof BadRequestException || err instanceof ConflictException || err instanceof NotFoundException)
        return recusa('nao_mudou', err.message);
      throw err;
    }
  }

  /**
   * CANCELAR o agendado já registrado pela conversa (D4c, G6): só com a confirmação do cliente ("Sim, cancelar" em
   * observacao — sem ela, a pergunta com os botões) e pelo MESMO serviço da página do pedido (`cancelarEncomendaPublico`,
   * com a prova de dono do pedido achado pelo telefone da ficha): só até o preparo começar; o Pix pago volta sozinho.
   */
  private async cancelarAgendadoRegistrado(ctx: Contexto, dto: any) {
    const e = await this.agendadoEscolhido(ctx, dto);
    if (e.ok === false) return e;
    const quando = quandoDoAgendado(new Date(e.p.agendamento)).texto;
    if (!/^sim\b.*cancel/i.test(normalizar(dto?.observacao)))
      return recusa('confirmar_cancelamento', `Pergunte se o cliente quer mesmo cancelar o pedido nº ${e.numero} (agendado para ${quando}).`, {
        opcoes: ['Sim, cancelar', 'Não, manter'],
        comoResponder: `"Sim, cancelar": mexer_no_pedido com acao = cancelar_agendado, linha = ${e.numero} e observacao = "Sim, cancelar"; "Não, manter": nada a fazer`,
      });
    try {
      const r: any = await this.cardapio.cancelarEncomendaPublico(ctx.token, e.p.id, undefined, e.p.clientRef ?? undefined);
      return {
        ok: true,
        numero: e.numero,
        cancelado: true,
        pixDevolvido: r?.reembolso ?? (e.p.pago ? 'estorno automático' : null),
        orientacao: e.p.pago
          ? 'Diga que o pedido foi cancelado e que o Pix volta para a conta dele automaticamente.'
          : 'Diga que o pedido foi cancelado.',
      };
    } catch (err: any) {
      if (err instanceof BadRequestException || err instanceof NotFoundException) return recusa('nao_cancelou', err.message);
      throw err;
    }
  }

  /**
   * O CLIENTE CANCELA O PEDIDO JÁ FEITO PELO ATENDENTE (C12, protótipo aprovado em 30/11/2026 —
   * `common/cancelamento-pelo-cliente.ts`). O agendado segue o caminho dele. A decisão é pela situação do pedido e pelo
   * ajuste "O cliente cancela pelo atendente" (ligado de fábrica): em análise ou em produção há até 20 minutos (regra do dono,
   * 29/12/2026), cancela pelo serviço do sistema (com o estorno do Pix pela rotina de sempre); passou dos 20, pronto ou com o
   * ajuste desligado, a cozinha segura e a equipe decide; em rota, o que dá para dizer e, no "não vou receber", o aviso ao entregador e a equipe. Sempre com o "Sim,
   * cancelar" do cliente antes de cancelar ou de segurar (CP-2).
   */
  private async cancelarPedidoFeito(ctx: Contexto, dto: any) {
    const cli = await this.clienteDaConversa(ctx);
    const f = await this.pedidoFeitoDaConversa(ctx, cli);
    // Sem pedido do cardápio online: o de outro canal (Anota Aí, iFood, 99…) tem o motivo certo (ERR-1892).
    if (!f) return this.cancelarOQueEstavaEmMontagem(ctx, await this.semPedidoFeito(ctx, cli, 'cancelar'));
    if (f.ped.retiradaTipo === 'agendado' && f.ped.agendamento) return this.cancelarAgendadoRegistrado(ctx, { ...dto, linha: f.p.numero });
    const tenantId = ctx.cfg.tenantId;
    const numero = f.p.numero ?? '';
    const liga = await this.clienteCancela(tenantId);
    const desde = naCozinhaDesde(f.ped, f.p.pixAguardando);
    const caminho = caminhoDoCancelamento(f.ped.status, f.ped.tipo, liga, desde);
    const dito = String(dto?.observacao ?? '').trim();
    if (caminho === 'encerrado') return recusa('encerrado', `O pedido nº ${numero} já foi entregue ou encerrado: não há o que cancelar por aqui.`);
    if (caminho === 'rota') return this.cancelarEmRota(ctx, f, cli, dito);
    const motivoDoCliente = dito.replace(/^\s*sim\s*,?\s*cancel\w*\s*[:—–-]?\s*/i, '').trim();
    if (!/^sim\b.*cancel/i.test(normalizar(dito))) {
      const itens = f.p.itens.map((i) => `${i.quantidade > 1 ? `${i.quantidade} ` : ''}${i.descricao}`).join(', ');
      return recusa(
        'confirmar_cancelamento',
        `Pergunte se o cliente quer mesmo cancelar o pedido nº ${numero}${itens ? ` (${itens}, ${reais(f.p.total)})` : ''}.`,
        {
          opcoes: ['Sim, cancelar', 'Não, manter'],
          comoResponder:
            '"Sim, cancelar": mexer_no_pedido com acao = cancelar_pedido_feito e observacao = "Sim, cancelar" seguido do motivo, se o cliente disse (ex.: "Sim, cancelar: tive um imprevisto"); "Não, manter": nada a fazer.',
        },
      );
    }
    // O teto (Q12): cancelar o pedido pago no Pix devolve dinheiro — passou do limite do atendente, a cozinha segura e a equipe
    // decide, pelo mesmo caminho do ajuste desligado. O pedido que se paga na entrega não devolve nada e não conta.
    const doTeto = caminho === 'cancela' && f.p.pagoNoPix ? await this.passouDoTeto(ctx, 'devolucoes', f.ped) : null;
    // O limite de cancelamentos por dia (SQ-12), quando a loja escolheu um: o lugar deste fica guardado antes de cancelar.
    const lugar =
      caminho === 'cancela' && !doTeto && this.delivery
        ? await guardarLugar(this.db, { tenantId, unidadeId: f.ped.unidadeId ?? null, pedidoId: f.p.id })
        : null;
    const teto = doTeto ?? lugar?.porque ?? null;
    if (caminho === 'cancela' && !teto && this.delivery) {
      const devolver = () => lugar?.devolver().catch((e: any) => this.logger.warn(`limite de cancelamentos: o lugar do pedido ${f.p.id} não voltou (${e?.message ?? e})`));
      const r = await this.delivery
        .cancelarSistema(tenantId, f.p.id, motivoDoCancelamentoPeloCliente(motivoDoCliente), {
          soNasSituacoes: SITUACOES_QUE_O_CLIENTE_CANCELA,
        })
        .catch(async (e: any) => {
          await devolver();
          throw e;
        });
      if (!r?.ok) await devolver();
      if (r?.ok)
        return {
          ok: true,
          numero,
          cancelado: true,
          pixDevolvido: f.p.pagoNoPix ? 'estorno automático' : null,
          // C12 da 24ª rodada (.f81, ERR-1455): o aviso "Pedido cancelado" do Regem (o número e o motivo) sai logo antes quando o
          // aviso está ligado, e a resposta repetia "o pedido nº 19 foi cancelado". Uma frase curta, sem o número nem o motivo.
          orientacao: f.p.pagoNoPix
            ? 'O Regem pode ter mandado agora o aviso "Pedido cancelado" com o número e o motivo: confirme em uma frase curta e acolhedora, sem repetir o número nem o motivo, que está cancelado, que a cozinha já foi avisada e que o Pix volta para a conta dele automaticamente.'
            : 'O Regem pode ter mandado agora o aviso "Pedido cancelado" com o número e o motivo: confirme em uma frase curta e acolhedora, sem repetir o número nem o motivo, que está cancelado e que a cozinha já foi avisada.',
        };
      // Não cancelou: o pedido andou no meio (ficou pronto, saiu) ou outro caminho já cancelou — relê e decide de novo.
      const [agora] = linhasDe(
        await this.db.execute(sql`select status, tipo from pedido_externo where tenant_id = ${tenantId}::uuid and id = ${f.p.id}::uuid`),
      );
      if (agora?.status === 'cancelado') return { ok: true, numero, cancelado: true, orientacao: 'Diga que o pedido já está cancelado.' };
      const depois = caminhoDoCancelamento(agora?.status, agora?.tipo, true);
      if (depois === 'rota') return this.cancelarEmRota(ctx, f, cli, '');
      if (depois === 'encerrado') return recusa('encerrado', `O pedido nº ${numero} acabou de ser entregue: não há o que cancelar por aqui.`);
    }
    if (teto) return this.pausarParaCancelar(ctx, f, cli, motivoDoCliente, teto);
    const porque =
      caminho === 'cancela'
        ? 'ficou pronto enquanto o cliente confirmava'
        : f.ped.status === 'pronto'
          ? 'já estava pronto'
          : !liga
            ? 'o ajuste "O cliente cancela pelo atendente" está desligado'
            : passouDaHoraDeCancelar(desde)
              ? `está em produção há mais de ${MINUTOS_QUE_O_CLIENTE_CANCELA} minutos`
              : 'a situação do pedido é com a equipe';
    return this.pausarParaCancelar(ctx, f, cli, motivoDoCliente, porque);
  }

  /**
   * O atendente passou do limite do que faz sozinho em 24 horas (`teto-do-atendente.ts`)? Devolve o porquê, que só a equipe lê.
   * A conta que não se lê também vai para a equipe: dinheiro e nota não seguem sem a conferência.
   */
  private async passouDoTeto(ctx: Contexto, oQue: OQueTemTeto, ped: { unidadeId?: string | null; clienteId?: string | null }): Promise<string | null> {
    const deQuem = { tenantId: ctx.cfg.tenantId, unidadeId: ped.unidadeId ?? null, chave: ctx.conversa.chave, clienteId: ped.clienteId ?? null };
    try {
      return motivoDoTeto(oQue, await (oQue === 'devolucoes' ? devolucoesDoAtendente(this.db, deQuem) : trocasDeNotaDoAtendente(this.db, deQuem)));
    } catch (e: any) {
      this.logger.warn(`teto do atendente (${oQue}): a conta não foi lida (${e?.message ?? e})`);
      return TETO_NAO_LIDO;
    }
  }

  /**
   * A PAUSA (CP-3, CP-4): a cozinha segura o pedido (a trava da mig 517 com o "quer" = QUER_CANCELAR, sem prazo de verdade)
   * e o caso vai urgente para a equipe, que cancela ou segue com o pedido. Na loja com servidor numa versão sem a trava,
   * nada de prometer que segurou: só a equipe.
   */
  private async pausarParaCancelar(ctx: Contexto, f: { p: PedidoFeito; ped: any }, cli: ClienteDaConversa, motivoDoCliente: string, porque: string) {
    const tenantId = ctx.cfg.tenantId;
    const numero = f.p.numero ?? '';
    let segurou = false;
    if (this.travas) {
      try {
        const vale = !this.delivery || (await this.delivery.travaValeNaLoja(tenantId, f.ped.unidadeId ?? null));
        if (vale)
          segurou = !!(await this.travas.travar({
            id: uuidDeChave('cancelar-pedido:', f.p.id),
            tenantId,
            unidadeId: f.ped.unidadeId ?? null,
            pedidoId: f.p.id,
            quer: QUER_CANCELAR,
            ate: new Date(Date.now() + HORAS_DA_PAUSA_DE_CANCELAR * 3600_000),
          }));
      } catch (e: any) {
        this.logger.warn(`pausa do cancelamento do pedido ${f.p.id}: não travou — ${e?.message ?? e}`);
      }
    }
    const motivo = `quer cancelar o pedido nº ${numero} (${porque})${motivoDoCliente ? ` — "${motivoDoCliente.slice(0, 120)}"` : ''}`;
    const jaFez = segurou ? 'pedi para a cozinha segurar o pedido' : 'não deu para segurar o pedido na cozinha (o servidor da loja não tem a versão da pausa)';
    const chamado: any = this.atendimento
      ? await this.atendimento
          .abrirPeloRobo(tenantId, f.ped.unidadeId ?? null, {
            tipo: 'cancelamento',
            prioridade: 'urgente',
            cliente: cli?.nome ?? f.ped.clienteNome ?? undefined,
            telefone: ctx.conversa.telefone,
            pedidoNumero: numero || undefined,
            pedidoId: f.p.id,
            mensagem: `Motivo: ${motivo}\nQuer: o cancelamento\nJá fiz: ${jaFez}`,
            resumo: { motivo, quer: 'o cancelamento', jaFez, humor: null },
          })
          .catch((e: any) => {
            this.logger.warn(`caso do cancelamento do pedido ${f.p.id}: não abriu — ${e?.message ?? e}`);
            return null;
          })
      : null;
    return {
      ok: true,
      numero,
      pausado: segurou,
      chamouEquipe: !!chamado,
      ...(chamado?.foraDoHorario ? { foraDoHorario: true, paraOCliente: chamado.paraOCliente ?? null } : {}),
      // C13 da 10ª rodada (03/12/2026): o "Nunca diga que já cancelou…" ia junto da orientação e a IA o passou ao cliente
      // ("então não diga à cozinha que já foi cancelado"). A orientação diz só o que falar; o "nunca" fica nas instruções.
      orientacao: segurou
        ? `Diga, com as suas palavras e com empatia (cancelar a essa altura é chato), que você PEDIU para a cozinha segurar o pedido nº ${numero} e que a equipe da loja confirma o cancelamento com ele por aqui.`
        : `Diga, com as suas palavras e com empatia, que você passou o pedido de cancelamento do nº ${numero} para a equipe da loja, que confirma com ele por aqui.`,
    };
  }

  /**
   * EM ROTA: o atendente diz que já saiu, a previsão e — só com a permissão do entregador (ERR-623) — o nome e o contato.
   * "Não vou receber": o entregador é avisado no app para segurar e aguardar a loja, e o caso vai urgente para a equipe. O aviso
   * vem ANTES do caso: o caso diz à equipe o que aconteceu de verdade — com o app dele fechado, é ela quem liga (ERR-1943).
   */
  private async cancelarEmRota(ctx: Contexto, f: { p: PedidoFeito; ped: any }, cli: ClienteDaConversa, dito: string) {
    const tenantId = ctx.cfg.tenantId;
    const numero = f.p.numero ?? '';
    const a = await this.acompanharDoFeito(tenantId, f.ped);
    const contato = a?.contatoDoEntregador ?? null;
    // O que o entregador de fora não conseguiu entregar (mig 656) já não está na rua: não há quem avisar nem o que perguntar.
    const voltou = !!a?.naoFoiEntregue;
    if (!voltou && !/n[aã]o\s+(vou|vamos|irei|poderei|consigo)\s+(receber|estar)/i.test(dito)) {
      return recusa(
        'em_rota',
        `O pedido nº ${numero} já saiu para entrega${a?.chegaPorVoltaDe ? ` e deve chegar por volta de ${a.chegaPorVoltaDe}` : ''}: como já está na rua, o cancelamento agora é com a equipe da loja.`,
        {
          contatoDoEntregador: contato,
          opcoes: contato ? ['Quero o contato dele', 'Não vou receber', 'Vou receber'] : ['Não vou receber', 'Vou receber'],
          comoResponder:
            '"Não vou receber": mexer_no_pedido com acao = cancelar_pedido_feito e observacao = "Não vou receber"; "Quero o contato dele": passe o nome e o telefone de contatoDoEntregador como vieram; "Vou receber": nada a fazer.',
        },
      );
    }
    const motivo = voltou
      ? `o cliente quer cancelar o pedido nº ${numero}, que o entregador de fora não conseguiu entregar`
      : `o cliente diz que não vai receber o pedido nº ${numero}, que já saiu para entrega`;
    const aviso = voltou
      ? { estado: 'fora' as const, id: undefined }
      : await avisarEntregador(this.db, {
          tenantId,
          pedidoId: f.p.id,
          origem: 'atendimento',
          motivo: 'outro',
          texto: textoDoNaoVaiReceber(numero),
        }).catch((e: any) => {
          this.logger.warn(`aviso "não vai receber" ao entregador do pedido ${f.p.id}: ${e?.message ?? e}`);
          return { estado: 'fora' as const, id: undefined };
        });
    const avisou = aviso.estado === 'avisado';
    const jaFez = voltou
      ? 'só passei para a equipe. Falta cancelar e, se foi pago, devolver'
      : avisou
      ? 'avisei o entregador pelo app para segurar e aguardar a loja'
      : aviso.estado === 'sem_app'
        ? 'deixei o recado no app do entregador, mas o app dele não está aberto. Falta ligar para ele segurar e aguardar a loja'
        : 'só passei para a equipe. Falta avisar quem está levando para segurar e aguardar a loja';
    const chamado: any = this.atendimento
      ? await this.atendimento
          .abrirPeloRobo(tenantId, f.ped.unidadeId ?? null, {
            tipo: 'cancelamento',
            prioridade: 'urgente',
            cliente: cli?.nome ?? f.ped.clienteNome ?? undefined,
            telefone: ctx.conversa.telefone,
            pedidoNumero: numero || undefined,
            pedidoId: f.p.id,
            mensagem: `Motivo: ${motivo}\nQuer: cancelar\nJá fiz: ${jaFez}`,
            resumo: { motivo, quer: 'cancelar', jaFez, humor: null },
          })
          .catch((e: any) => {
            this.logger.warn(`caso do pedido em rota ${f.p.id}: não abriu — ${e?.message ?? e}`);
            return null;
          })
      : null;
    // O aviso ligado ao caso: a tela do caso muda na hora em que o entregador abrir ou responder.
    if (chamado?.id && aviso.id)
      await this.db
        .execute(sql`update entregador_aviso set chamado_id = ${chamado.id}::uuid where id = ${aviso.id}::uuid and tenant_id = ${tenantId}::uuid`)
        .catch((e: any) => this.logger.warn(`aviso "não vai receber" do pedido ${f.p.id}: não liguei ao caso — ${e?.message ?? e}`));
    return {
      ok: true,
      numero,
      emRota: !voltou,
      avisouEntregador: avisou,
      chamouEquipe: !!chamado,
      orientacao: voltou
        ? 'Diga, com um pedido de desculpas, que o entregador não conseguiu entregar e que você passou o cancelamento para a equipe da loja, que responde aqui.'
        : avisou
        ? 'Diga que já avisou o entregador pelo app para ele não seguir à toa e que passou o cancelamento para a equipe da loja, que responde aqui.'
        : // LIC-758 (.f65): sem o "não diga que avisou" — o avisouEntregador = false já está no dado.
          'Diga que passou o cancelamento para a equipe da loja, que avisa o entregador e responde aqui.',
    };
  }

  /** "O cliente cancela pelo atendente" (mig 529; nasce LIGADO — pedido do dono). Banco sem a 529: ligado. */
  private async clienteCancela(tenantId: string): Promise<boolean> {
    try {
      const [l] = linhasDe(await this.db.execute(sql`select cliente_cancela from robo_config where tenant_id = ${tenantId}::uuid`));
      return l ? l.cliente_cancela !== false : true;
    } catch (e: any) {
      if (e?.code === '42P01' || e?.code === '42703') return true;
      throw e;
    }
  }

  private async semMudar(ctx: Contexto, menu: any, r: Recusa) {
    return { ...r, pedido: (await this.calcular(ctx, menu, await this.carrinhoAberto(ctx), await this.clienteDaConversa(ctx))).visao };
  }

  // ───────────────────────── itens ─────────────────────────

  async mexerNosItens(
    ctx: Contexto,
    dto: {
      acao?: string;
      produto?: string;
      versao?: string;
      adicionais?: unknown;
      tirarAdicionais?: unknown;
      quantidade?: unknown;
      observacao?: string;
      linha?: unknown;
      abertura?: unknown;
    },
  ) {
    const menu = await this.cardapio.menu(ctx.token);
    const acao = acaoDe(dto?.acao);
    // A frase da IA antes da conferência (o dono, 03/12/2026): só nas mudanças que mandam a conferência nesta chamada.
    if (ACOES_COM_ABERTURA.includes(acao)) ctx = { ...ctx, abertura: aberturaDaConferencia(dto?.abertura) };
    const obsDita = String(dto?.observacao ?? '').trim().slice(0, 140) || null;
    // B11 da 11ª rodada (ERR-1269): o horário do pedido nunca vira observação do item — ele vai pela acao = agendar.
    const horarioNaObs = !!obsDita && pareceHorarioDoPedido(obsDita);
    const obs = horarioNaObs ? null : obsDita;
    const produtos = new Map<string, any>((menu?.produtos ?? []).map((p: any) => [p.id, p]));
    const temLinha = Number(dto?.linha) > 0;

    // Pedida segundos depois de pedir, com o pedido ainda entrando: quem espera é o Regem — e, se ele demora, a mudança fica anotada.
    const queEspera = mudancaQueEsperaEntrar(acao);
    const entrando = queEspera ? await this.esperarOPedidoEntrar(ctx) : null;
    if (queEspera && entrando)
      return this.anotarAMudanca(ctx, entrando, { ferramenta: 'mexer_no_pedido', dto: { ...dto }, sobre: ESPERAM_ENTRAR[queEspera], quer: oQueEleQuerMudar(queEspera, dto) });
    // O pedido entrou e o cliente repetiu a que estava anotada, antes de a rotina passar: vale a de agora.
    if (queEspera) await this.tirarAAnotada(ctx, 'mexer_no_pedido', acao);
    // A mudança do pedido JÁ FEITO (PR 3) — ações próprias, para nunca se confundirem com o pedido em montagem.
    if (ACOES_DA_MUDANCA.por.includes(acao)) return this.mudarPedidoFeito(ctx, menu, 'por', dto, produtos);
    if (ACOES_DA_MUDANCA.tirar.includes(acao)) return this.mudarPedidoFeito(ctx, menu, 'tirar', dto, produtos);
    if (ACOES_DA_MUDANCA.trocar.includes(acao)) return this.mudarPedidoFeito(ctx, menu, 'trocar', dto, produtos);
    if (ACOES_DA_MUDANCA.troco.includes(acao)) return this.trocoDaMudanca(ctx, menu, [dto?.observacao, dto?.quantidade].map((v) => String(v ?? '').trim()).find(Boolean) ?? '');
    if (ACOES_DA_MUDANCA.endereco.includes(acao)) return this.abrirMudancaDeEndereco(ctx);
    // C9: retirada ↔ entrega depois do pedido feito.
    if (ACOES_DA_MUDANCA.entrega.includes(acao)) return this.abrirMudancaDeEndereco(ctx, { virarEntrega: true });
    if (ACOES_DA_MUDANCA.retirada.includes(acao)) return this.virarRetirada(ctx, menu);
    if (ACOES_DA_MUDANCA.obs.includes(acao)) return this.observacaoDoPedidoFeito(ctx, dto?.observacao);
    // C14 (FP-1, FP-7): a forma de pagar na porta do pedido já feito.
    if (ACOES_DA_MUDANCA.forma.includes(acao)) return this.formaDoPedidoFeito(ctx, menu, primeiroDito(dto?.observacao, dto?.produto));
    // C14/E4 (P1c): o CPF na nota — no pedido em montagem; no já feito com `pedido_cpf` (ou sem montagem).
    if (ACOES_DO_CPF.includes(acao)) return this.cpfNaNota(ctx, menu, primeiroDito(dto?.observacao, dto?.produto), { doPedidoFeito: acao === 'pedido_cpf' });
    if (ACOES_DA_MUDANCA.confirmar.includes(acao)) return this.confirmarMudanca(ctx);
    if (ACOES_DA_MUDANCA.desistir.includes(acao)) return this.desistirDaMudanca(ctx);

    if (ACOES.horarioDoAgendado.includes(acao)) return this.mudarHorarioDoRegistrado(ctx, dto);
    if (ACOES.cancelarAgendado.includes(acao)) return this.cancelarAgendadoRegistrado(ctx, dto);
    if (ACOES.cancelarPedido.includes(acao)) return this.cancelarPedidoFeito(ctx, acao === 'nao_vou_receber' ? { ...dto, observacao: 'Não vou receber' } : dto);
    if (ACOES.agendar.includes(acao)) return this.agendarPedido(ctx, menu, primeiroDito(dto?.observacao, dto?.produto));
    if (ACOES.adicionar.includes(acao)) return this.adicionar(ctx, menu, dto, obs, produtos, horarioNaObs ? AVISO_DO_HORARIO_NO_ITEM : null);
    if (ACOES.escolher.includes(acao)) return this.escolher(ctx, menu, dto, produtos);
    if (ACOES.repetir.includes(acao)) return this.repetirUltimo(ctx, menu, produtos);
    if (ACOES.trocarPeloTrio.includes(acao)) return this.trocarPeloTrio(ctx, menu, dto, produtos);
    if (ACOES.usarCashback.includes(acao) || ACOES.guardarCashback.includes(acao))
      return this.decidirCashback(ctx, menu, ACOES.usarCashback.includes(acao));
    if (ACOES.usarCupom.includes(acao)) return this.usarCupom(ctx, menu, primeiroDito(dto?.observacao, dto?.produto));
    if (ACOES.tirarCupom.includes(acao)) {
      const r = await this.mudar(ctx, (c) => ({ pagamento: comBeneficios(c.pagamento, { cupom: null }) }));
      return this.responder(ctx, menu, r, 'cupom tirado');
    }
    if (ACOES.usarPremio.includes(acao)) return this.usarPremio(ctx, menu, dto);
    if (ACOES.guardarPremio.includes(acao)) {
      const r = await this.mudar(ctx, (c) => ({ pagamento: comBeneficios(c.pagamento, { premioDecidido: true, resgateId: null }) }));
      return this.responder(ctx, menu, r, 'prêmio guardado para depois');
    }
    if (ACOES.concluir.includes(acao)) {
      const r = await this.mudar(ctx, (c) => {
        const linhas = this.linhasDe(c);
        const alvo = temLinha ? linhas.find((l) => Number(l.linha) === Number(dto.linha)) : this.linhaNosExtras(linhas, produtos, menu);
        if (!alvo) return recusa('linha', 'Não há item esperando adicional ou observação.');
        return { itens: linhas.map((l) => (l === alvo ? { ...l, extras: true } : l)) };
      });
      return this.responder(ctx, menu, r, r.recusa ? undefined : 'item concluído');
    }
    if (ACOES.fechar.includes(acao)) {
      const r = await this.mudar(ctx, (c) => {
        const linhas = this.linhasDe(c);
        if (!linhas.length) return recusa('itens', 'O pedido ainda não tem itens.');
        return { itensFechados: true, itens: linhas.map((l) => (l.extras ? l : { ...l, extras: true })) };
      });
      return this.responder(ctx, menu, r, r.recusa ? undefined : 'itens fechados: siga para a entrega');
    }
    if (ACOES.obsDoPedido.includes(acao) || (acao === 'observacao' && !temLinha)) {
      if (horarioNaObs) return this.semMudar(ctx, menu, recusa('horario_na_observacao', AVISO_DO_HORARIO_NO_PEDIDO));
      return this.observacaoDoPedido(ctx, menu, dto?.observacao);
    }
    if (ACOES.limpar.includes(acao)) {
      const r = await this.mudar(ctx, () => ({ itens: [], itensFechados: false }));
      return this.responder(ctx, menu, r, 'itens apagados');
    }
    if (ACOES.mexer.includes(acao)) {
      const remover = acao === 'remover' || acao === 'tirar';
      let n = Number(dto?.linha);
      let aviso: string | null = null;
      const r = await this.mudar(ctx, (c) => {
        const linhas = this.linhasDe(c);
        // Sem o número do item: o que está na pergunta dos extras, ou o único.
        const l = temLinha
          ? linhas.find((x) => Number(x.linha) === n)
          : !remover
            ? (this.linhaNosExtras(linhas, produtos, menu) ?? (linhas.length === 1 ? linhas[0] : undefined))
            : undefined;
        if (!l) return recusa('linha', `Diga em qual item (o número da linha no pedido)${dto?.linha ? `: não há o item ${dto.linha}` : ''}.`);
        n = Number(l.linha);
        if (remover) return { itens: linhas.filter((x) => x !== l) };
        const p = produtos.get(l.produtoId);
        if (!p) return recusa('produto_fora', 'Esse item saiu do cardápio: tire do pedido.');
        let mudou: Linha = { ...l };
        // Vazio ou 0 = não muda a quantidade (a ferramenta manda todos os campos); para tirar o item, acao = remover.
        if (dto?.quantidade != null && dto?.quantidade !== '' && Number(dto.quantidade) !== 0) {
          const qtd = quantidadeDoPedido(dto.quantidade);
          if (qtd == null) return recusa('quantidade', 'A quantidade vai de 1 a 50.');
          mudou.quantidade = qtd;
        }
        if (dto?.versao) {
          const v = acharVariacao(p, dto.versao);
          if (!v.ok) return recusa('versao', `${p.nome} não tem a versão "${dto.versao}".`, { opcoes: v.opcoes });
          mudou.variacaoId = v.variacao?.id ?? null;
        }
        if (dto?.adicionais != null || dto?.tirarAdicionais != null) {
          const esc = alterarEscolhas(p, l.complementos ?? [], dto?.adicionais, dto?.tirarAdicionais);
          if (esc.naoAchei.length)
            return recusa('adicional', `Não achei em ${p.nome}: ${esc.naoAchei.join(', ')}.`, { opcoesDoProduto: this.opcoesDoProduto(p) });
          if (esc.passouDoLimite.length)
            return recusa('limite', esc.passouDoLimite.map((g) => `${g.grupo}: no máximo ${g.maximo} (tire um antes)`).join('; '));
          mudou.complementos = esc.complementos;
          aviso = this.avisoDoQueNaoRepete(p, esc.naoRepete, esc.entrouSozinha);
        }
        // Observação vazia não apaga a que havia; "nenhuma"/"sem observação" apaga. "Não, obrigado" (a resposta à pergunta
        // dos extras que veio como observação) não vira observação: só conclui o item. Observação dada também conclui.
        if (obs) {
          if (/^(nenhuma|sem observa)/i.test(obs)) mudou = { ...mudou, observacao: null, extras: true };
          else if (respostaNegativa(obs)) mudou = { ...mudou, extras: true };
          else mudou = { ...mudou, observacao: obs, extras: true };
        }
        return { itens: linhas.map((x) => (x === l ? mudou : x)) };
      });
      return this.responder(
        ctx,
        menu,
        r,
        r.recusa ? undefined : `item ${n} ${remover ? 'removido' : 'alterado'}`,
        juntarAvisos(aviso, horarioNaObs && !remover ? AVISO_DO_HORARIO_NO_ITEM : null),
      );
    }
    // Ação que o Regem não conhece: recusa explicada (200), para a IA corrigir — um erro 400 ela não sabe ler.
    return this.semMudar(
      ctx,
      menu,
      recusa(
        'acao',
        'Ação desconhecida: use adicionar, escolher, concluir, fechar, alterar, remover, observacao_do_pedido, repetir, trocar_pelo_trio, usar_cashback, guardar_cashback, usar_cupom, tirar_cupom, usar_premio, guardar_premio ou limpar (veja proximo.comoResponder). No pedido JÁ FEITO: pedido_por, pedido_tirar, pedido_trocar, troco_da_mudanca, confirmar_mudanca ou desistir_da_mudanca.',
      ),
    );
  }

  // ───────────────────────── a mudança do pedido já feito (PR 3) ─────────────────────────

  /** Margem sobre a validade da "pedida": o "aplicada" do servidor da loja ainda pode estar subindo pelo sincronismo. */
  static readonly MARGEM_DA_DECISAO_MIN = 3;

  /**
   * O pedido JÁ FEITO desta conversa: o mais recente do cardápio nas últimas 12 h, ainda não entregue nem cancelado —
   * SEMPRE do telefone da conversa (a ficha assinada, nunca um número que a IA mande — V79): pelo telefone do pedido ou
   * pelo cadastro achado. Vem com os itens da venda numerados (e se a cozinha já deixou cada um pronto), se foi pago antes,
   * se tem nota, se há mudança ainda com a loja e se a loja deixa o robô mudar. Dois em andamento: a equipe confere qual.
   */
  /**
   * O ACOMPANHAMENTO do pedido feito (26/11 — "cadê meu pedido?" com a previsão real, `whatsapp/acompanhar-pedido.ts`): as
   * horas, quem entrega, a vez do cliente (07/12 — `delivery/vez-do-cliente.ts`: com outra entrega do entregador antes, sem a
   * previsão nem o contato, e nunca as paradas), o link de acompanhar e a previsão pelo GPS do entregador (o Delivery; sem ele,
   * sem previsão). Nunca derruba o `ver`: falhou, vai sem.
   */
  private async acompanharDoFeito(tenantId: string, ped: any): Promise<Acompanhar | null> {
    try {
      const daLoja = ped?.status === 'despachado' && ped?.tipo !== 'retirada' && modoEntrega(ped) !== 'logistica_canal';
      // A vez não lida: nada do entregador (V37) — nem a previsão, nem o contato, nem a promessa do aviso da vez.
      let vezNaoLida = false;
      const esperaAVez = daLoja
        ? !(await estaNaVez(this.db, tenantId, String(ped.id)).catch((e: any) => {
            vezNaoLida = true;
            this.logger.warn(`a vez do cliente no pedido ${ped?.id ?? '?'} não foi lida: ${e?.message ?? e}`);
            return true;
          }))
        : false;
      const semOEntregador = vezNaoLida || esperaAVez;
      const chega =
        daLoja && !semOEntregador && this.delivery ? await this.delivery.horaPrevistaDoPedido(tenantId, String(ped.id)).catch(() => null) : null;
      // O entregador da loja que levou (Q6, 30/11): o contato só com a permissão dele e se ele já foi avisado pelo app. Esperando a
      // vez, o `acompanharPedido` tira o contato; a vez não lida, tira-se aqui.
      const doEntregador = daLoja ? (await entregadorParaOAcompanhar(this.db, tenantId, [ped])).get(String(ped.id)) : undefined;
      // O prazo da loja e o atraso (Q3 / C3, 30/11): a mesma conta do aviso automático de atraso (mig 347).
      const prazo = (await prazoParaOAcompanhar(this.db, tenantId, [ped])).get(String(ped.id)) ?? null;
      // O aviso "chegando" (F6 da 10ª rodada, 03/12): sai sozinho só com o app do entregador ligado e em rota. Nunca rejeita.
      const avisoDeChegada = (await avisoDeChegadaDosPedidos(this.db, tenantId, [ped])).get(String(ped.id)) ?? null;
      const prontoAvisado = (await prontoAvisadoPeloRegem(this.db, tenantId, [ped])).has(String(ped.id));
      // O que voltou com o entregador de fora (mig 656): no Painel segue em rota. Nunca rejeita.
      const volta = daLoja ? ((await pedidosQueVoltaram(this.db, tenantId, [String(ped.id)])).get(String(ped.id)) ?? null) : null;
      return acompanharPedido(ped, {
        basePublica: basePublicaDoApp(),
        chegaPorVoltaDe: chega,
        esperaAVez: esperaAVez && !vezNaoLida,
        prazo,
        avisoDeChegada,
        prontoAvisado,
        volta,
        ...(doEntregador ?? {}),
        ...(vezNaoLida ? { contatoDoEntregador: null } : {}),
      });
    } catch (e: any) {
      this.logger.warn(`acompanhamento do pedido ${ped?.id ?? '?'} não montado: ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * Sem pedido do cardápio online em andamento para cancelar ou mudar: o motivo exato, com o pedido desta conversa feito por
   * OUTRO canal nas mesmas 12 horas, se houver (ERR-1892, `semPedidoFeitoPorAqui`). A leitura que falha: o motivo de sempre.
   */
  private async semPedidoFeito(ctx: Contexto, cli: ClienteDaConversa, quer: 'cancelar' | 'mudar') {
    let outro: PedidoDeOutroCanal | null = null;
    try {
      const peloTelefone = sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${ctx.conversa.chave}`;
      const doCliente = cli?.id ? or(peloTelefone, eq(pedidoExterno.clienteId, cli.id)) : peloTelefone;
      const [p] = await this.db
        .select({ canal: pedidoExterno.canal, displayId: pedidoExterno.displayId, numero: pedidoExterno.numero })
        .from(pedidoExterno)
        .where(
          and(
            eq(pedidoExterno.tenantId, ctx.cfg.tenantId),
            sql`${pedidoExterno.canal} <> 'cardapio'`,
            gte(pedidoExterno.criadoEm, sql`now() - interval '12 hours'`),
            sql`${pedidoExterno.status} not in ('concluido', 'entregue', 'cancelado')`,
            isNull(pedidoExterno.deletedAt),
            doCliente,
          ),
        )
        .orderBy(desc(pedidoExterno.criadoEm))
        .limit(1);
      outro = p ?? null;
    } catch (e: any) {
      this.logger.warn(`[robo-pedido] o pedido de outro canal não foi lido — vai o motivo de sempre (${e?.message ?? e})`);
    }
    const m = semPedidoFeitoPorAqui(outro, quer, outro ? null : await this.pedidoQueVenceuNoPix(ctx, cli));
    return quer === 'cancelar' && !m.chamaEquipe ? recusa(m.motivo, m.mensagem) : this.naoMuda(m);
  }

  /** O último pedido do cardápio deste cliente, quando foi o prazo do Pix que o cancelou há pouco (ERR-2050). Falhou a leitura: null. */
  private async pedidoQueVenceuNoPix(ctx: Contexto, cli: ClienteDaConversa): Promise<{ numero: string | null } | null> {
    try {
      const peloTelefone = sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${ctx.conversa.chave}`;
      const [p] = await this.db
        .select({ displayId: pedidoExterno.displayId, numero: pedidoExterno.numero, venceu: sql<boolean>`${VENCEU_NO_PIX}` })
        .from(pedidoExterno)
        .where(
          and(
            eq(pedidoExterno.tenantId, ctx.cfg.tenantId),
            eq(pedidoExterno.canal, 'cardapio'),
            isNull(pedidoExterno.deletedAt),
            cli?.id ? or(peloTelefone, eq(pedidoExterno.clienteId, cli.id)) : peloTelefone,
          ),
        )
        .orderBy(desc(pedidoExterno.criadoEm))
        .limit(1);
      return p?.venceu === true ? { numero: String(p.displayId ?? p.numero ?? '').replace(/^#/, '').trim() || null } : null;
    } catch (e: any) {
      this.logger.warn(`[robo-pedido] o pedido que venceu no Pix não foi lido (${e?.message ?? e})`);
      return null;
    }
  }

  /** Os pedidos do cardápio em andamento desta conversa (as últimas 12 horas), pelo telefone ou pelo cadastro. */
  private pedidosEmAndamentoDaConversa(ctx: Contexto, cli: ClienteDaConversa) {
    const peloTelefone = sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${ctx.conversa.chave}`;
    return and(
      eq(pedidoExterno.tenantId, ctx.cfg.tenantId),
      eq(pedidoExterno.canal, 'cardapio'),
      gte(pedidoExterno.criadoEm, sql`now() - interval '12 hours'`),
      sql`${pedidoExterno.status} not in ('concluido', 'entregue', 'cancelado')`,
      isNull(pedidoExterno.deletedAt),
      cli?.id ? or(peloTelefone, eq(pedidoExterno.clienteId, cli.id)) : peloTelefone,
    );
  }

  /**
   * A MUDANÇA PEDIDA SEGUNDOS DEPOIS DO PEDIDO (as noites de 26 a 28/12/2026): entre o cliente fechar o pedido e ele poder mudar aqui
   * passam uns 70 segundos (a loja aceita e a situação sobe no ciclo do sync). Em vez de mandar o cliente voltar depois, o Regem espera
   * o pedido entrar — só o pedido feito há poucos minutos, e nunca além do prazo da resposta (75 s — `TETOS.prazoMs`). Nunca rejeita.
   * Devolve o pedido que CONTINUA entrando (passou da espera, ou é o de minutos atrás que a loja ainda não aceitou): a mudança fica
   * anotada (`anotarAMudanca`). `null`: ele já entrou, ou o motivo é outro — quem responde é a mudança de sempre.
   */
  static ESPERA_DE_ENTRAR = { totalMs: 40_000, cadaMs: 3_000, ateMin: 3 };
  private async esperarOPedidoEntrar(ctx: Contexto): Promise<PedidoFeito | null> {
    const { totalMs, cadaMs, ateMin } = RoboPedidoService.ESPERA_DE_ENTRAR;
    const fim = Date.now() + totalMs;
    try {
      const cli = await this.clienteDaConversa(ctx);
      for (;;) {
        const [ultimo] = await this.db
          .select({ status: pedidoExterno.status, agora: sql<boolean>`${pedidoExterno.criadoEm} > now() - make_interval(mins => ${ateMin})` })
          .from(pedidoExterno)
          .where(this.pedidosEmAndamentoDaConversa(ctx, cli))
          .orderBy(desc(pedidoExterno.criadoEm))
          .limit(1);
        if (ultimo?.status !== 'novo') return null;
        const f = await this.pedidoFeitoDaConversa(ctx, cli);
        if (!f || !MOTIVOS_DE_QUEM_ENTRA.includes(motivoParaNaoMudar(f.p)?.motivo ?? '')) return null;
        if (!ultimo.agora || Date.now() + cadaMs > fim) return f.p;
        await new Promise((ok) => setTimeout(ok, cadaMs));
      }
    } catch (e: any) {
      this.logger.warn(`[robo-pedido] a espera do pedido que está entrando parou (${e?.message ?? e})`);
      return null;
    }
  }

  /**
   * O pedido demorou mais que a espera (ERR-2107): a mudança fica guardada na conversa e a rotina a faz quando ele entrar
   * (`fazerAsMudancasQueEsperavam`). O que não daria nem com o pedido na loja (já pago, a loja desligou) volta com o motivo agora. Uma de
   * cada vez: a mesma mudança dita de novo substitui a guardada; outra, espera a vez.
   */
  private async anotarAMudanca(
    ctx: Contexto,
    p: PedidoFeito,
    o: { ferramenta: MudancaQueEspera['ferramenta']; dto: Record<string, unknown>; sobre: 'itens' | 'endereco' | 'tipo' | 'obs' | 'forma'; quer: string; aberta?: MudancaDoRobo },
  ) {
    const nao = motivoParaNaoMudar({ ...p, status: 'confirmado', aceitoNaLoja: false }, null, o.sobre);
    if (nao) return this.naoMuda(nao);
    const guardada = lerMudancaQueEspera((await this.carrinhoAberto(ctx))?.mudanca);
    const mesma = !guardada || guardada.pedidoId !== p.id || (guardada.ferramenta === o.ferramenta && acaoDe(guardada.dto.acao as any) === acaoDe(o.dto.acao as any));
    if (guardada && !mesma)
      return this.naoMuda({
        motivo: 'uma_por_vez',
        mensagem: `Já está anotado no ${noPedido(p.numero)}: ${guardada.quer}. Assim que o pedido entrar no sistema, a conferência dessa chega aqui; com ela resolvida, o cliente diz a outra mudança e ela é feita na hora.`,
        chamaEquipe: false,
      });
    const espera: MudancaQueEspera = {
      id: randomUUID(),
      pedidoId: p.id,
      numero: p.numero,
      token: ctx.token,
      ferramenta: o.ferramenta,
      dto: o.dto,
      quer: o.quer,
      criadaEm: new Date().toISOString(),
    };
    const gravou = await this.gravarMudanca(ctx, { ...(o.aberta ?? {}), esperaEntrar: espera }, (a) => !(a?.situacao === 'pedida' && !a.avisada));
    if (!gravou)
      return this.naoMuda({
        motivo: 'uma_por_vez',
        mensagem: `A mudança anterior do ${noPedido(p.numero)} ainda está com a loja: a confirmação chega aqui em instantes.`,
        chamaEquipe: false,
      });
    return {
      ok: true,
      anotada: true,
      feito: `anotado (${o.quer}): o ${noPedido(p.numero)} ainda está entrando no sistema da loja; quando entrar, o Regem manda a conferência ao cliente sozinho`,
      orientacao:
        'Diga ao cliente, numa frase, que você anotou o que ele pediu e que daqui a pouco chega aqui a conferência para ele tocar em "Pode alterar". Não diga que a mudança já foi feita, não peça para ele mandar de novo e não ofereça a equipe.',
    };
  }

  /** Tira da conversa a mudança anotada (a mesma, quando dita): gravação condicional pelo id — a rotina que já pegou fica com ela. */
  private async tirarAAnotada(ctx: Contexto, ferramenta?: MudancaQueEspera['ferramenta'], acao?: string): Promise<MudancaQueEspera | null> {
    const e = lerMudancaQueEspera((await this.carrinhoAberto(ctx))?.mudanca);
    if (!e || (ferramenta && (e.ferramenta !== ferramenta || acaoDe(e.dto.acao as any) !== (acao ?? '')))) return null;
    return (await this.pegarAAnotada(sql`tenant_id = ${ctx.cfg.tenantId}::uuid and telefone_chave = ${ctx.conversa.chave}`, e.id)) ? e : null;
  }

  /** Quem tira a mudança anotada é quem a faz: uma vez só, também com duas réplicas da API. */
  private async pegarAAnotada(onde: any, id: string): Promise<boolean> {
    const r = await this.db.execute(sql`
      update robo_carrinho set mudanca = nullif(mudanca - 'esperaEntrar', '{}'::jsonb)
       where ${onde} and mudanca->'esperaEntrar'->>'id' = ${id}
      returning id`);
    return linhasDe(r).length > 0;
  }

  /**
   * AS MUDANÇAS QUE ESPERAVAM O PEDIDO ENTRAR (ERR-2107; rotina da nuvem — `AvisoDaMudancaProcessor`): o pedido entrou, e o que o
   * cliente pediu vai pela MESMA ferramenta da conversa — a conferência sai com os botões. O que não deu (o item pronto, a escolha que
   * falta) e o pedido que não entrou em 20 minutos vão para a equipe, com o que ele quer escrito, e o cliente fica sabendo. Uma vez
   * só: sai da conversa por gravação condicional ANTES (duas réplicas nunca fazem duas vezes). Até 50 por volta, todas as lojas numa
   * consulta; quem ainda espera fica fora do `where` (V84): o pedido por entrar, a mudança que está com a loja, e a conferência de
   * outra mudança aberta há menos de MINUTOS_DA_OUTRA_CONFERENCIA (a nova passaria por cima dela).
   */
  static readonly MINUTOS_DA_OUTRA_CONFERENCIA = 3;
  async fazerAsMudancasQueEsperavam(): Promise<number> {
    const r: any = await this.db.execute(sql`
      select c.id as carrinho_id, c.tenant_id, c.telefone, c.telefone_chave, c.cliente_nome, c.mudanca, p.status, p.unidade_id
        from robo_carrinho c
        join pedido_externo p
          on p.tenant_id = c.tenant_id
         and p.id = (case when c.mudanca->'esperaEntrar'->>'pedidoId' ~ '^[0-9a-fA-F-]{36}$' then (c.mudanca->'esperaEntrar'->>'pedidoId')::uuid end)
       where c.status = 'aberto'
         and c.mudanca->'esperaEntrar' is not null
         and ((c.mudanca->'esperaEntrar'->>'criadaEm')::timestamptz < now() - make_interval(mins => ${MINUTOS_DA_MUDANCA_QUE_ESPERA})
              or (p.status <> 'novo'
                  and not (coalesce(c.mudanca->>'situacao', '') = 'pedida' and coalesce(c.mudanca->>'avisada', 'false') <> 'true')
                  and (c.mudanca->>'id' is null
                       or coalesce(c.mudanca->>'situacao', '') <> ''
                       or c.mudanca->'esperaEntrar'->>'ferramenta' = 'definir_entrega'
                       or (c.mudanca->'esperaEntrar'->>'criadaEm')::timestamptz < now() - make_interval(mins => ${RoboPedidoService.MINUTOS_DA_OUTRA_CONFERENCIA}))))
       order by c.mudanca->'esperaEntrar'->>'criadaEm'
       limit 50`);
    let n = 0;
    for (const x of linhasDe(r)) {
      const e = lerMudancaQueEspera(x.mudanca);
      if (!e) continue;
      try {
        const pegou = await this.pegarAAnotada(sql`id = ${x.carrinho_id}::uuid`, e.id);
        // Outra volta (ou réplica) já fez; ou o pedido acabou no meio: não há mais o que mudar.
        if (!pegou || ['cancelado', 'concluido', 'entregue'].includes(String(x.status))) continue;
        // O endereço anotado só vale com a mudança de endereço dele ainda aberta: resolvida na conversa, não há o que fazer.
        const aberta = lerMudanca(x.mudanca);
        if (e.ferramenta === 'definir_entrega' && !(aberta?.pedidoId === e.pedidoId && !aberta.situacao && aberta.aguardaEndereco)) continue;
        n++;
        const ctx: Contexto = {
          token: e.token,
          cfg: await this.cardapio.resolver(e.token),
          conversa: { tenantId: String(x.tenant_id), telefone: String(x.telefone), chave: String(x.telefone_chave) },
        };
        await this.fazerAMudancaQueEsperava(ctx, x, e);
      } catch (erro: any) {
        this.logger.error(`a mudança que esperava o pedido entrar (carrinho ${x?.carrinho_id}) falhou: ${erro?.message ?? erro}`);
      }
    }
    return n;
  }

  private async fazerAMudancaQueEsperava(ctx: Contexto, x: any, e: MudancaQueEspera): Promise<void> {
    const n = noPedido(e.numero);
    let feito: any = null;
    // Com alguém da equipe na conversa, o Regem não fala por cima: a pessoa recebe no caso o que falta fazer.
    const comAEquipe = await estadoDaPausa(this.db, ctx.cfg.tenantId, ctx.conversa.telefone)
      .then((s) => s.pausado)
      .catch(() => false);
    if (x.status !== 'novo' && !comAEquipe)
      try {
        feito = e.ferramenta === 'definir_entrega' ? await this.definirEntrega(ctx, e.dto as any) : await this.mexerNosItens(ctx, e.dto as any);
      } catch (erro: any) {
        this.logger.warn(`a mudança anotada do pedido ${e.pedidoId} não saiu: ${erro?.message ?? erro}`);
      }
    // A conferência pronta que não saiu: mais uma vez — sem ela, o cliente não sabe que falta o "Pode alterar".
    if (feito?.ok && !feito.jaMandou && feito.mensagemParaOCliente && !(await this.enviarAoCliente(ctx, String(feito.mensagemParaOCliente), feito.proximo?.opcoes ?? null)))
      feito = { ok: false, mensagem: 'a conferência da mudança não saiu pelo WhatsApp' };
    if (feito?.ok) {
      // A conferência (ou a pergunta do troco) já saiu. O recado de quem já está na rua vai direto ao app do entregador: diz que foi.
      if (x.status === 'despachado' && ACOES_DA_MUDANCA.obs.includes(acaoDe(e.dto.acao as any)))
        await this.enviarAoCliente(ctx, `Mandei o seu recado ao entregador do ${n} pelo app.`, null);
      return;
    }
    if (feito?.motivo === 'igual' || feito?.motivo === 'ja_e_retirada') return void (await this.enviarAoCliente(ctx, String(feito.mensagem), null));
    const motivo =
      x.status === 'novo'
        ? `o ${n} não entrou no sistema em ${MINUTOS_DA_MUDANCA_QUE_ESPERA} minutos`
        : comAEquipe
          ? `o cliente pediu a mudança antes de o ${n} entrar no sistema, e a conversa já está com a equipe`
          : String(feito?.mensagem ?? 'a mudança não saiu pelo sistema');
    if (this.atendimento) {
      const jaFez = comAEquipe ? 'anotei o que ele quer; a mudança não foi feita' : 'anotei o que ele quer e avisei que a equipe responde por aqui';
      await this.atendimento.abrirPeloRobo(String(x.tenant_id), x.unidade_id ?? null, {
        tipo: 'mudanca',
        cliente: x.cliente_nome ?? undefined,
        telefone: String(x.telefone),
        pedidoNumero: e.numero ?? undefined,
        pedidoId: e.pedidoId,
        mensagem: `Motivo: ${motivo}\nQuer: ${e.quer}\nJá fiz: ${jaFez}`,
        resumo: { motivo, quer: e.quer, jaFez, humor: null },
      });
    }
    // O caso aberto acima cala o robô: vale a pausa lida ANTES dele (V83), senão o próprio aviso não sairia.
    if (!comAEquipe)
      await this.enviarResumo(ctx, `Não consegui fazer daqui a mudança do ${n} (${e.quer}). Já chamei alguém da equipe da loja, que te responde por aqui 🙋`);
  }

  /**
   * A situação do pedido feito, como o atendente a diz. O agendado que a loja já aceitou só está "em produção" quando o preparo começa: até
   * lá, a MESMA frase da consulta de pedidos (C11 da rodada das 19h37 de 31/12/2026 — o `ver_pedido` dizia "em produção", e o atendente
   * recusou mudar um horário que ainda mudava).
   */
  private situacaoDoFeito(ctx: Contexto, feito: { p: PedidoFeito; ped: any }): string {
    const status = feito.p.aceiteAvisado ? 'confirmado' : feito.p.status;
    return situacaoDoAgendadoParaOAtendente({ ...feito.ped, status }, ctx.cfg) ?? situacaoParaOCliente(status);
  }

  private async pedidoFeitoDaConversa(ctx: Contexto, cli: ClienteDaConversa): Promise<{ p: PedidoFeito; ped: any } | null> {
    const tenantId = ctx.cfg.tenantId;
    const pedidos = await this.db
      .select()
      .from(pedidoExterno)
      .where(this.pedidosEmAndamentoDaConversa(ctx, cli))
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(2);
    const ped: any = pedidos[0];
    if (!ped) return null;
    const [itens, alteracoes, desligado, comNota, quemAplica, cobraNoPix, pixDaMudanca, quemTrocaOTipo, mudaForma, aceiteAvisado, naLojaDesde] = await Promise.all([
      ped.comandaId ? this.itensDoPedidoFeito(tenantId, ped.comandaId, ped.itens) : Promise.resolve([] as ItemDoPedidoFeito[]),
      this.db
        .select({ situacao: pedidoAlteracao.situacao, createdAt: pedidoAlteracao.createdAt, mudanca: pedidoAlteracao.mudanca, pedidoDoCliente: pedidoAlteracao.pedidoDoCliente })
        .from(pedidoAlteracao)
        .where(and(eq(pedidoAlteracao.tenantId, tenantId), eq(pedidoAlteracao.pedidoId, ped.id), eq(pedidoAlteracao.origem, 'robo'))),
      this.mudancaDesligada(tenantId),
      ped.comandaId && this.delivery ? this.delivery.temNotaFiscal(this.db, tenantId, ped.comandaId) : Promise.resolve(false),
      // Quem aplicaria a mudança agora — a regra da gravação: o servidor da loja numa versão antiga recusaria.
      this.delivery ? this.delivery.quemAplicaAlteracao(tenantId, ped.unidadeId ?? null) : Promise.resolve('nuvem' as const),
      // O Pix do item novo no pedido já pago (mig 373): o ajuste e o Pix que já está aberto.
      this.adicionalPix ? this.cobraAdicionalNoPix(tenantId) : Promise.resolve(false),
      this.adicionalPix ? pixDosPedidos(this.db, tenantId, [ped.id]).then((x) => x.get(String(ped.id)) ?? null) : Promise.resolve(null),
      // C9: quem aplicaria a TROCA DE TIPO agora (o servidor da loja precisa da versão que a conhece).
      this.delivery ? this.delivery.quemAplicaAlteracao(tenantId, ped.unidadeId ?? null, { trocaOTipo: true }) : Promise.resolve('nuvem' as const),
      // C14: "O cliente muda a forma de pagamento pelo atendente" (mig 539; nasce ligado).
      this.mudaFormaLigada(tenantId),
      // ERR-1909: o "novo" que o servidor da loja já aceitou (o aviso do aceite passou por aqui; a situação sobe no ciclo do sync).
      ped.status === 'novo' ? aceiteJaAvisado(this.db, tenantId, ped.id) : Promise.resolve(false),
      // ERR-1921: o "novo" que já está no servidor da loja. Só muda o que se responde: sem conseguir ler, vale o de antes.
      ped.status === 'novo'
        ? pedidoNaLojaDesde(this.db, tenantId, ped.id).catch((e: any) => {
            this.logger.warn(`pedido ${ped.id}: não li se ele está no servidor da loja (${e?.message ?? e})`);
            return null;
          })
        : Promise.resolve(null),
    ]);
    // Mig 557: a base da devolução parcial do Pix — só no pedido pago no Pix online (o resto nem lê). A leitura que falha deixa
    // a base vazia: tirar e trocar no pedido pago seguem com a equipe, como antes.
    const devolucao = pagoAntes(ped) && pagoNoPixOnline(ped) ? await this.baseDaDevolucao(ctx, ped, comNota) : null;
    const p: PedidoFeito = {
      id: ped.id,
      devolucao,
      // O número que o cliente recebeu: a senha do cardápio (sem o "#" que a entrada põe quando não há senha).
      numero: String(ped.displayId ?? ped.numero ?? '').replace(/^#/, '').trim() || null,
      status: ped.status,
      tipo: ped.tipo,
      total: r2(Number(ped.total ?? 0)),
      trocoPara: ped.trocoPara != null && Number(ped.trocoPara) > 0 ? r2(Number(ped.trocoPara)) : null,
      // C14: depois que a forma mudou, o meio gravado em cada parte da porta diz (o cartão não tem troco); senão, a forma.
      trocoPossivel: !pagoAntes(ped) && trocoPossivelNaPorta(ped),
      pagoAntes: pagoAntes(ped),
      pagoNoPix: pagoNoPixOnline(ped),
      cobraNoPix,
      pixDoAdicionalAberto: !!pixDaMudanca?.aberto,
      pixParaOAtendente: pixDaMudanca?.texto ?? null,
      comNota,
      // C15 (01/12/2026): sem limite de mudanças por pedido — as marcas "já mudou" (3A, 8, RE-5) saíram.
      agendado: ped.retiradaTipo === 'agendado' || ped.retiradaTipo === 'encomenda' || ped.agendamento != null,
      endereco: {
        rua: ped.enderecoRua ?? null,
        numero: ped.enderecoNumero ?? null,
        bairro: ped.enderecoBairro ?? null,
        referencia: ped.enderecoReferencia ?? null,
      },
      taxaEntrega: r2(Number(ped.taxaEntrega ?? 0)),
      mudancaPendente: alteracoes.some((a) => a.situacao === 'pedida' && !pedidaVencida(a.createdAt)),
      desligado,
      mudaForma,
      // FIN-R14-01: a quitação pelo SALDO reconciliado (o mesmo do recebimento), não pelas parcelas cruas.
      quitado: quitadoNaPorta(ped, centavosDevidosNaPorta(ped.total, ped.pagamentos, ped)),
      semCusto: pedidoSemCusto(ped),
      // P1b-2 (FP-3): o Pix ainda não pago (o pedido espera o Pix para ir à loja) — a MESMA condição de `trocarPixPelaEntrega`.
      pixAguardando: ped.status === 'novo' && ped.statusPagamento === 'aguardando' && !ped.pago && (!ped.sinalStatus || ped.sinalStatus === 'nao'),
      pixCancelavel: !ped.gatewayPaymentId || ped.gatewayProvider === 'mercadopago',
      pixValeAte: pixDoPedidoValeAte(ped.criadoEm),
      // Só com o servidor da loja ligado: sem ele, ou a nuvem aceita (e a situação daqui já é a verdadeira) ou o pedido está lá, sem
      // sinal (`lojaSemSinal`).
      aceitoNaLoja: ped.status === 'novo' && aceiteAvisado && quemAplica !== 'nuvem',
      aceiteAvisado,
      lojaSemSinal: ped.status === 'novo' && naLojaDesde !== null && quemAplica === 'nuvem',
      mudancas: mudancasDoCliente(alteracoes),
      outroEmAndamento: pedidos.length > 1,
      lojaSemVersao: quemAplica === 'servidor_antigo',
      lojaSemVersaoDoTipo: quemTrocaOTipo === 'servidor_antigo',
      itens,
    };
    return { p, ped };
  }

  /**
   * A base da devolução parcial do Pix (mig 557) deste pedido: o ajuste da loja, quem aplicaria a alteração (o servidor da loja
   * precisa da versão que devolve) e o que o pedido e a loja dizem (`lerBaseDaDevolucao`). Falhou: null (a equipe, como antes).
   */
  private async baseDaDevolucao(ctx: Contexto, ped: any, comNota: boolean): Promise<BaseDaDevolucao | null> {
    if (!this.delivery || !this.devolucoes) return null;
    try {
      const [ligado, quem] = await Promise.all([
        devolveItemNoPix(this.db, ped.tenantId),
        this.delivery.quemAplicaAlteracao(ped.tenantId, ped.unidadeId ?? null, { devolveNoPix: true }),
      ]);
      // Desligado (EP-10, o padrão): nada a ler — tudo segue como antes da devolução.
      if (!ligado) return null;
      // O teto entra na base: o ver_pedido, a conferência e o "Tirar e devolver" respondem todos a mesma coisa (V74).
      const [base, passouDoTeto] = await Promise.all([
        lerBaseDaDevolucao(this.db, ped, { ligado, temNota: comNota, lojaSemVersao: quem === 'servidor_antigo' }),
        this.passouDoTeto(ctx, 'devolucoes', ped),
      ]);
      return { ...base, passouDoTeto };
    } catch (e: any) {
      this.logger.warn(`pedido ${ped.id}: a base da devolução do Pix não foi lida (${e?.message ?? e})`);
      return null;
    }
  }

  /**
   * Os itens da venda do pedido, na ordem do resumo que o cliente recebeu (`ordemDoPedido`), com as opções e se a cozinha
   * já deixou cada um pronto.
   */
  private async itensDoPedidoFeito(tenantId: string, comandaId: string, listaDoPedido: unknown): Promise<ItemDoPedidoFeito[]> {
    const r: any = await this.db.execute(sql`
      select ci.id, ci.produto_id, ci.variacao_id, ci.descricao, ci.quantidade, ci.preco_unitario, ci.observacao, ci.created_at,
             coalesce((select array_agg(cc.opcao_id::text)
                         from comanda_item_complemento cc
                        where cc.comanda_item_id = ci.id and cc.opcao_id is not null), '{}') as opcao_ids,
             exists (select 1
                       from producao_pedido_item ppi
                       join producao_pedido pp on pp.id = ppi.pedido_id
                      where ppi.tenant_id = ci.tenant_id and ppi.comanda_item_id = ci.id and ppi.status <> 'removido'
                        and pp.status in ('pronto', 'entregue')) as pronto
        from comanda_item ci
       where ci.tenant_id = ${tenantId}::uuid and ci.comanda_id = ${comandaId}::uuid`);
    const brutos = linhasDe(r).map((x: any) => ({
      id: String(x.id),
      produtoId: (x.produto_id as string | null) ?? null,
      descricao: String(x.descricao),
      criadoEm: new Date(x.created_at).getTime() || 0,
      x,
    }));
    return ordemDoPedido(brutos, listaDoPedido).map(({ x }, i) => ({
      linha: i + 1,
      comandaItemId: String(x.id),
      produtoId: x.produto_id ?? null,
      variacaoId: x.variacao_id ?? null,
      opcaoIds: Array.isArray(x.opcao_ids) ? x.opcao_ids.map(String) : [],
      descricao: String(x.descricao),
      quantidade: Number(x.quantidade) || 1,
      precoUnitario: r2(Number(x.preco_unitario) || 0),
      observacao: x.observacao ?? null,
      pronto: !!x.pronto,
    }));
  }

  /** "O robô faz mudanças simples" desligado na loja (Atendimento › Ajustes do robô, mig 363; nasce ligado). */
  private async mudancaDesligada(tenantId: string): Promise<boolean> {
    try {
      const [l] = linhasDe(await this.db.execute(sql`select muda_pedido from robo_config where tenant_id = ${tenantId}::uuid`));
      return l ? l.muda_pedido === false : false;
    } catch (e: any) {
      if (e?.code === '42P01' || e?.code === '42703') return false; // banco sem a mig 363: como nasce, ligado
      throw e;
    }
  }

  /** C14: "O cliente muda a forma de pagamento pelo atendente" (mig 539; nasce LIGADO). Banco sem a 539: ligado. */
  private async mudaFormaLigada(tenantId: string): Promise<boolean> {
    try {
      const [l] = linhasDe(await this.db.execute(sql`select muda_forma from robo_config where tenant_id = ${tenantId}::uuid`));
      return l ? l.muda_forma !== false : true;
    } catch (e: any) {
      if (e?.code === '42P01' || e?.code === '42703') return true;
      throw e;
    }
  }

  /** C14/E4 (CPF-3, mig 539): "O atendente troca a nota para pôr o CPF" — ligado de fábrica; banco sem a 539: ligado. */
  private async trocaNotaCpfLigada(tenantId: string): Promise<boolean> {
    try {
      const [l] = linhasDe(await this.db.execute(sql`select troca_nota_cpf from robo_config where tenant_id = ${tenantId}::uuid`));
      return l ? l.troca_nota_cpf !== false : true;
    } catch (e: any) {
      if (e?.code === '42P01' || e?.code === '42703') return true;
      throw e;
    }
  }

  /** "O robô cobra no Pix o item posto em pedido já pago" (mig 373; nasce DESLIGADO). Banco sem a 373: desligado. */
  private async cobraAdicionalNoPix(tenantId: string): Promise<boolean> {
    try {
      const [l] = linhasDe(await this.db.execute(sql`select cobra_adicional_pix from robo_config where tenant_id = ${tenantId}::uuid`));
      return l?.cobra_adicional_pix === true;
    } catch (e: any) {
      if (e?.code === '42P01' || e?.code === '42703') return false;
      throw e;
    }
  }

  /** A recusa da mudança para o robô: o que dizer e, quando a equipe resolve, os botões da oferta da equipe. */
  private naoMuda(x: MotivoParaNaoMudar) {
    return { ok: false, motivo: x.motivo, mensagem: x.mensagem, chamaEquipe: x.chamaEquipe, ...(x.chamaEquipe ? { opcoes: OPCOES_DE_AJUDA } : {}) };
  }

  /**
   * Grava a mudança da conversa no carrinho aberto (cria o carrinho vazio se não houver), com a linha presa — sem subir a
   * versão do pedido em montagem (o resumo dele continua valendo). `quando`: só grava se a mudança atual deixar. A que espera o
   * pedido entrar (ERR-2107) continua guardada ao lado: quem a tira é a rotina, a desistência ou a própria mudança feita na hora.
   */
  private async gravarMudanca(ctx: Contexto, m: MudancaDoRobo | { esperaEntrar: MudancaQueEspera } | null, quando?: (atual: MudancaDoRobo | null) => boolean): Promise<boolean> {
    return this.db.transaction(async (tx: any) => {
      await this.vencer(tx, ctx);
      await tx.execute(sql`
        insert into robo_carrinho (tenant_id, telefone, telefone_chave)
        values (${ctx.cfg.tenantId}::uuid, ${ctx.conversa.telefone}, ${ctx.conversa.chave})
        on conflict (tenant_id, telefone_chave) where status = 'aberto' do nothing`);
      const [c] = linhasDe(
        await tx.execute(sql`
          select id, mudanca from robo_carrinho
           where tenant_id = ${ctx.cfg.tenantId}::uuid and telefone_chave = ${ctx.conversa.chave} and status = 'aberto'
           for update`),
      );
      if (!c || (quando && !quando(lerMudanca(c.mudanca)))) return false;
      const espera = lerMudancaQueEspera(c.mudanca);
      const nova = espera ? { esperaEntrar: espera, ...(m ?? {}) } : m;
      await tx.execute(sql`update robo_carrinho set mudanca = ${nova ? JSON.stringify(nova) : null}::jsonb where id = ${c.id}::uuid`);
      return true;
    });
  }

  /** O texto (com os botões) ao cliente pela via da loja — conversa com atendente (pausada): não manda. */
  private async enviarAoCliente(ctx: Contexto, texto: string, opcoes: string[] | null): Promise<boolean> {
    const pausado = await estadoDaPausa(this.db, ctx.cfg.tenantId, ctx.conversa.telefone)
      .then((e) => e.pausado)
      .catch(() => false);
    if (pausado) return false;
    return opcoes?.length ? this.enviarComBotoes(ctx, texto, opcoes) : this.enviarResumo(ctx, texto);
  }

  /**
   * TR-1 (mig 517): a conferência da mudança (ou a pergunta do troco dela) vai sair — trava o pedido na cozinha. Devolve a
   * linha "⏸ Pedi para a cozinha segurar…" para o fim do texto (TR-8), ou '' sem a trava. Nunca lança: sem a trava, a
   * mudança segue como antes.
   */
  private async travarPedido(ctx: Contexto, f: { p: PedidoFeito; ped: any }, m: MudancaDoRobo, pix: { expiraEm: string } | null = null): Promise<string> {
    if (!this.travas) return '';
    // TR-9: quem vai pagar no Pix agora segura a SAÍDA do pedido — da conferência até o código vencer (com a folga da última volta).
    const pagaNoPix = m.op.tipo === 'forma' ? Number(m.op.pix ?? 0) : 0;
    try {
      // A loja com servidor numa versão sem a trava não segura o pedido: nada de travar pela metade nem de prometer.
      if (this.delivery && !(await this.delivery.travaValeNaLoja(ctx.cfg.tenantId, f.ped.unidadeId ?? null))) return '';
      const t = await this.travas.travar({
        id: m.id,
        tenantId: ctx.cfg.tenantId,
        unidadeId: f.ped.unidadeId ?? null,
        pedidoId: f.p.id,
        quer: pagaNoPix > 0 ? querPagarNoPix(pagaNoPix) : linhasDaMudanca(m.op).join(' · '),
        ...(pix ? { ate: new Date(new Date(pix.expiraEm).getTime() + FOLGA_DEPOIS_DO_PIX_MIN * 60_000) } : {}),
      });
      if (!t) return '';
      return `\n\n${pagaNoPix > 0 ? linhaDaTravaDoPagamento(pix ? pix.expiraEm : t.ate, !!pix) : linhaDaTravaNaConferencia(t.ate)}`;
    } catch (e: any) {
      this.logger.warn(`trava do pedido ${f.p.id} (mudança ${m.id}): não travou — ${e?.message ?? e}`);
      return '';
    }
  }

  /** O fim da trava da mudança `id` (o id da trava é o da mudança). Nunca lança (V3). */
  private async fimDaTrava(tenantId: string, id: string, situacao: 'confirmada' | 'desistiu' | 'vencida' | 'descartada'): Promise<void> {
    await this.travas
      ?.encerrar(tenantId, id, situacao)
      .catch((e: any) => this.logger.warn(`trava da mudança ${id}: não acabou — ${e?.message ?? e}`));
  }

  /** "Pôr", "tirar" ou "trocar" no pedido já feito: confere, monta a mudança e manda a conferência (ou a pergunta do troco). */
  private async mudarPedidoFeito(ctx: Contexto, menu: any, tipo: 'por' | 'tirar' | 'trocar', dto: any, produtos: Map<string, any>) {
    if (!this.delivery)
      return this.naoMuda({ motivo: 'indisponivel', mensagem: 'A mudança do pedido não está disponível agora.', chamaEquipe: true });
    const f = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx));
    if (!f) return this.semPedidoFeito(ctx, await this.clienteDaConversa(ctx), 'mudar'); // o de outro canal: o motivo certo (ERR-1892)
    const antes = motivoParaNaoMudar(f.p);
    if (antes) return this.naoMuda(antes);
    const op = await this.operacaoDoRobo(ctx, menu, tipo, dto, f.p, produtos);
    if ((op as Recusa).ok === false) return op;
    const motivo = motivoParaNaoMudar(f.p, op as OperacaoDoRobo);
    if (motivo) return this.naoMuda(motivo);
    const m: MudancaDoRobo = {
      id: randomUUID(),
      pedidoId: f.p.id,
      numero: f.p.numero,
      op: op as OperacaoDoRobo,
      via: (ctx.cfg.provedor ?? 'evolution') === 'cloud' ? 'cloud' : 'evolution',
      criadaEm: new Date().toISOString(),
    };
    return this.seguirMudanca(ctx, f, m, { nova: true });
  }

  /** O item do pedido feito de que se fala: pelo número da linha; para tirar, também pelo nome; o único, sem dizer. */
  private itemDoPedidoFeito(p: PedidoFeito, dto: any, tipo: 'tirar' | 'trocar'): ItemDoPedidoFeito | Recusa {
    const lista = { itens: p.itens.map((i) => `${i.linha}. ${i.quantidade}x ${i.descricao}`) };
    const n = Number(dto?.linha);
    if (n > 0) return p.itens.find((i) => i.linha === n) ?? recusa('linha', `O pedido não tem o item ${n}: confira a lista.`, lista);
    // Tirar pelo nome ("tira a coca"): o item com esse nome, se for um só. Na troca, o nome é o do produto NOVO.
    const nome = tipo === 'tirar' ? normalizar(dto?.produto) : '';
    if (nome) {
      const achados = p.itens.filter((i) => normalizar(i.descricao).includes(nome));
      if (achados.length === 1) return achados[0];
      if (achados.length > 1) return recusa('linha', 'Mais de um item com esse nome: pergunte qual (o número da linha).', lista);
    }
    if (p.itens.length === 1) return p.itens[0];
    return recusa('linha', 'Diga qual item do pedido (o número da linha em pedidoFeito.itens).', lista);
  }

  /**
   * A operação que o cliente pediu. Pôr e trocar por outro produto (ou mudar a versão ou um adicional) seguem as regras do
   * `adicionar` — as escolhas obrigatórias completas — com o preço do cardápio (promoção e atacado: o que o cliente
   * confere). Mudar só a quantidade ou a observação, ou tirar só parte, repete o item pelo preço que o cliente já pagou.
   */
  private async operacaoDoRobo(
    ctx: Contexto,
    menu: any,
    tipo: 'por' | 'tirar' | 'trocar',
    dto: any,
    p: PedidoFeito,
    produtos: Map<string, any>,
  ): Promise<OperacaoDoRobo | Recusa> {
    const qtdDita =
      dto?.quantidade != null && String(dto.quantidade).trim() !== '' && Number(dto.quantidade) !== 0 ? quantidadeDoPedido(dto.quantidade) : undefined;
    if (qtdDita === null) return recusa('quantidade', 'A quantidade vai de 1 a 50.');
    const ehRecusa = (x: unknown): x is Recusa => (x as Recusa)?.ok === false;
    if (tipo === 'por') {
      const entra = await this.itemQueEntra(ctx, menu, dto, null, produtos, p.tipo);
      return ehRecusa(entra) ? entra : { tipo: 'por', entra };
    }
    const item = this.itemDoPedidoFeito(p, dto, tipo);
    if (ehRecusa(item)) return item;
    const sai = { comandaItemId: item.comandaItemId, descricao: item.descricao, quantidade: item.quantidade, precoUnitario: item.precoUnitario };
    const avulso = () =>
      recusa('item_avulso', `O ${item.descricao} não dá para mudar por aqui.`, { chamaEquipe: true, opcoes: OPCOES_DE_AJUDA });
    // Mais uma da bebida que saiu do cardápio digital é uma venda nova; a que já estava no pedido fica.
    const maisBebida = (quantidade: number): Recusa | null => {
      if (quantidade <= item.quantidade || !item.produtoId) return null;
      if (bebidaQueSaiu(menu, item.produtoId)) return recusa('bebida', BEBIDA_SO_NA_LOJA_AO_ATENDENTE);
      return p.tipo === 'entrega' && soParaRetirar(produtos.get(item.produtoId)) ? recusa('bebida', BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE) : null;
    };
    const mesmo = (quantidade: number, observacao: string | null): Entra | Recusa =>
      maisBebida(quantidade) ??
      (item.produtoId
        ? {
            produtoId: item.produtoId,
            variacaoId: item.variacaoId,
            complementos: item.opcaoIds,
            quantidade,
            observacao,
            descricao: item.descricao,
            precoUnitario: item.precoUnitario,
          }
        : avulso());
    if (tipo === 'tirar') {
      // Tirar só parte ("tira uma das cocas"): o item fica com o resto, pelo preço que o cliente já pagou.
      if (qtdDita != null && qtdDita < item.quantidade) {
        const e = mesmo(item.quantidade - qtdDita, item.observacao);
        return ehRecusa(e) ? e : { tipo: 'trocar', sai, entra: e };
      }
      return { tipo: 'tirar', sai };
    }
    // Trocar por OUTRO produto ("troca a coca por guaraná").
    const achado = String(dto?.produto ?? '').trim() ? acharProduto(menu, dto.produto) : null;
    if (achado && (!achado.ok || achado.produto.id !== item.produtoId)) {
      const entra = await this.itemQueEntra(ctx, menu, { ...dto, quantidade: qtdDita ?? item.quantidade }, null, produtos, p.tipo);
      return ehRecusa(entra) ? entra : { tipo: 'trocar', sai, entra };
    }
    // O mesmo produto: a quantidade, a observação, a versão ou os adicionais.
    const obsDita = String(dto?.observacao ?? '').trim().slice(0, 140);
    const obsNova = obsDita && !respostaNegativa(obsDita) ? (/^(nenhuma|sem observa)/i.test(obsDita) ? null : obsDita) : item.observacao;
    const qtdNova = qtdDita ?? item.quantidade;
    const dito = (v: unknown) => v != null && String(v).trim() !== '';
    if (!dito(dto?.versao) && !dito(dto?.adicionais) && !dito(dto?.tirarAdicionais)) {
      if (qtdNova === item.quantidade && (obsNova ?? null) === (item.observacao ?? null))
        return recusa('nada_muda', 'Diga o que muda no item: outro produto, a quantidade, a versão, um adicional ou a observação.');
      const e = mesmo(qtdNova, obsNova);
      return ehRecusa(e) ? e : { tipo: 'trocar', sai, entra: e };
    }
    if (!item.produtoId) return avulso();
    const base = { produtoId: item.produtoId, variacaoId: item.variacaoId, complementos: item.opcaoIds, quantidade: qtdNova, observacao: obsNova };
    const entra = await this.itemQueEntra(ctx, menu, dto, base, produtos, p.tipo);
    return ehRecusa(entra) ? entra : { tipo: 'trocar', sai, entra };
  }

  /**
   * O item que ENTRA com preço do cardápio: um produto novo pelo nome (as regras do `adicionar`), ou o produto do item
   * (`base`) com a versão e os adicionais mudados. Escolha obrigatória que falta volta para o robô perguntar.
   */
  private async itemQueEntra(
    ctx: Contexto,
    menu: any,
    dto: any,
    base: { produtoId: string; variacaoId: string | null; complementos: string[]; quantidade: number; observacao: string | null } | null,
    produtos: Map<string, any>,
    tipo?: string | null,
  ): Promise<Entra | Recusa> {
    let p: any;
    if (base) {
      p = produtos.get(base.produtoId);
      if (!p && bebidaQueSaiu(menu, base.produtoId)) return recusa('bebida', BEBIDA_SO_NA_LOJA_AO_ATENDENTE);
      if (!p)
        return recusa('produto_fora', 'Esse item saiu do cardápio: a versão e os adicionais dele não mudam por aqui.', { chamaEquipe: true, opcoes: OPCOES_DE_AJUDA });
    } else {
      const achado = acharProduto(menu, dto?.produto);
      if (!achado.ok)
        return achado.motivo === 'varios'
          ? recusa('varios_produtos', 'Mais de um produto com esse nome: pergunte qual o cliente quer.', { opcoes: achado.opcoes })
          : achado.motivo === 'esgotado'
            ? recusa('esgotado', `${achado.produto.nome} está esgotado agora. Ofereça outra opção.`)
            : this.naoAcheiOProduto(menu, dto?.produto);
      p = achado.produto;
      if (tipo === 'entrega' && soParaRetirar(p)) return recusa('bebida', BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE);
    }
    if (p.esgotado) return recusa('esgotado', `${p.nome} está esgotado agora. Ofereça outra opção.`);
    const qtd = base ? base.quantidade : quantidadeDoPedido(dto?.quantidade);
    if (qtd == null) return recusa('quantidade', 'A quantidade vai de 1 a 50.');
    let variacaoId: string | null = base?.variacaoId ?? null;
    if (!base || String(dto?.versao ?? '').trim()) {
      const v = acharVariacao(p, dto?.versao);
      if (!v.ok && v.motivo === 'nenhuma') return recusa('versao', `${p.nome} não tem a versão "${dto?.versao}". As versões são estas.`, { opcoes: v.opcoes });
      variacaoId = v.ok ? (v.variacao?.id ?? null) : (base?.variacaoId ?? null);
    }
    const esc = base ? alterarEscolhas(p, base.complementos, dto?.adicionais, dto?.tirarAdicionais) : montarEscolhas(p, dto?.adicionais);
    if (esc.naoAchei.length)
      return recusa('adicional', `Não achei em ${p.nome}: ${esc.naoAchei.join(', ')}. Estas são as opções dele.`, { opcoesDoProduto: this.opcoesDoProduto(p) });
    if (esc.passouDoLimite.length) return recusa('limite', esc.passouDoLimite.map((g) => `${g.grupo}: no máximo ${g.maximo}`).join('; '));
    const obsDita = String(dto?.observacao ?? '').trim().slice(0, 140);
    const observacao = base ? base.observacao : obsDita && !respostaNegativa(obsDita) && !/^(nenhuma|sem observa)/i.test(obsDita) ? obsDita : null;
    const linha: Linha = { linha: 1, produtoId: p.id, variacaoId, complementos: esc.complementos, quantidade: qtd, observacao, extras: true };
    const faltam = escolhasQueFaltam(p, linha);
    if (faltam.length)
      return recusa(
        'escolha',
        `Falta escolher no ${p.nome}: ${faltam.map((x) => x.grupo).join(', ')}. Pergunte ao cliente e mande de novo com a escolha em adicionais (ou a versão).`,
        { faltaEscolher: faltam.map((x) => ({ grupo: x.grupo, opcoes: x.opcoes })) },
      );
    try {
      const { porId, faixasAtacado } = await this.cardapio.conferirProdutosDoPedido(ctx.cfg, itensDoPedido([linha]), { tipo });
      const { itensOut } = await this.cardapio.precificarItensDoPedido(ctx.cfg, itensDoPedido([linha]), porId, faixasAtacado);
      const it = itensOut[0];
      return {
        produtoId: p.id,
        variacaoId,
        complementos: esc.complementos,
        quantidade: qtd,
        observacao,
        descricao: String(it?.descricao ?? p.nome),
        precoUnitario: r2(Number(it?.precoUnitario) || 0),
      };
    } catch (e: any) {
      return recusa('produto', e?.message ?? 'Não deu para conferir esse produto agora.');
    }
  }

  /** Não está no cardápio: a bebida que saiu dele tem o motivo dela, que nunca é "acabou" (AP4, V131). */
  private naoAcheiOProduto(menu: any, pedido: unknown): Recusa {
    const bebida = motivoDaBebida(menu, pedido);
    return bebida ? recusa('bebida', bebida) : recusa('produto_nao_encontrado', 'Não achei esse produto no cardápio: use a busca do cardápio e confira o nome.');
  }

  /**
   * O passo seguinte da mudança: a pergunta do troco (o troco do pedido não cobre o valor novo, ou o cliente quer mudar o
   * troco) ou a conferência com os botões — pela MESMA conta da gravação (`contaDaMudanca`). O Regem grava a mudança e
   * manda ao cliente; o robô recebe o que já saiu (`proximo`). `nova`: não passa por cima de uma mudança que está com a
   * loja e o cliente ainda não soube a decisão.
   */
  private async seguirMudanca(ctx: Contexto, f: { p: PedidoFeito; ped: any }, m: MudancaDoRobo, o: { perguntarTroco?: boolean; nova?: boolean } = {}) {
    const { ped } = f;
    // C9 (RE-7): a observação para o entregador não muda o valor — a conferência sai sem o troco e sem "Mudar o troco".
    const p = m.op.tipo === 'obs' ? { ...f.p, trocoPossivel: false } : f.p;
    if (vaiPeloPix(p, m.op)) return this.conferenciaPeloPix(ctx, f, m, o);
    // Mig 557: tirar item do pedido pago no Pix — a conferência com o valor que volta e o "Tirar e devolver".
    if (vaiPelaDevolucao(p, m.op)) return this.conferenciaPelaDevolucao(ctx, f, m, o);
    const semTroco = contaDaMudanca(ped, m.op, null);
    if (!semTroco.ok) return this.naoMuda(textoDaRecusaDaGravacao(p.numero, semTroco.code));
    const conta = contaDaMudanca(ped, m.op, m.trocoPara);
    const naoCobre = !conta.ok && conta.code === 'TROCO_INSUFICIENTE';
    if (!conta.ok && !naoCobre) return this.naoMuda(textoDaRecusaDaGravacao(p.numero, conta.code));
    const perguntaTroco = naoCobre || (!!o.perguntarTroco && p.trocoPossivel);
    let texto: string;
    let opcoes: string[];
    let novo: MudancaDoRobo;
    let proximo: Falta;
    if (perguntaTroco) {
      texto = textoDaPerguntaDoTroco(p.numero, m.op, p.total, semTroco.total, { naoCobre, trocoAntes: p.trocoPara });
      opcoes = opcoesDoTroco(semTroco.aReceber);
      novo = { ...m, aguardaTroco: true, conferida: false };
      proximo = {
        campo: 'troco_da_mudanca',
        pergunta:
          'A PERGUNTA DO TROCO DA MUDANÇA JÁ FOI ENVIADA ao cliente pelo Regem, com os botões. Não repita a pergunta nem ponha OPCOES: não escreva nada sobre ela (a sua resposta pode ficar vazia).',
        opcoes,
        comoResponder: 'mexer_no_pedido com acao = troco_da_mudanca e observacao = o valor (ex.: 100) ou "não preciso"',
      };
    } else {
      const c = conta as Extract<typeof conta, { ok: true }>;
      texto = textoDaConferencia(p.numero, m.op, p.total, c.total, { antes: p.trocoPara, depois: c.troco, possivel: p.trocoPossivel });
      opcoes = opcoesDaConferencia(p.trocoPossivel);
      novo = { ...m, aguardaTroco: false, conferida: true };
      proximo = {
        campo: 'confirmar_mudanca',
        pergunta:
          'A CONFERÊNCIA DA MUDANÇA JÁ FOI ENVIADA ao cliente pelo Regem, com os botões. Não repita a mudança nem ponha OPCOES: não escreva nada sobre ela (a sua resposta pode ficar vazia).',
        opcoes,
        comoResponder:
          '"Pode alterar": mexer_no_pedido com acao = confirmar_mudanca; "Mudar o troco": acao = troco_da_mudanca sem valor (o Regem pergunta o troco); "Deixar como estava": acao = desistir_da_mudanca.',
      };
    }
    const gravou = await this.gravarMudanca(ctx, novo, (atual) =>
      o.nova ? !(atual?.situacao === 'pedida' && !atual.avisada) : !!atual && atual.id === m.id && !atual.situacao,
    );
    if (!gravou)
      return this.naoMuda(
        o.nova
          ? { motivo: 'uma_por_vez', mensagem: `A mudança anterior do ${noPedido(p.numero)} ainda está com a loja: a confirmação chega aqui em instantes.`, chamaEquipe: false }
          : { motivo: 'mudanca_mudou', mensagem: 'A mudança mudou enquanto o cliente respondia: pergunte de novo o que ele quer mudar.', chamaEquipe: false },
      );
    // TR-1: a cozinha segura o pedido enquanto o cliente confere (mig 517). TR-8: a IA não promete mais do que isso.
    // C9 (RE-7): a observação para o entregador não muda nada para a cozinha — sem trava.
    const linhaDaTrava = m.op.tipo === 'obs' ? '' : await this.travarPedido(ctx, f, m);
    texto = comAbertura(ctx.abertura, texto + linhaDaTrava);
    if (linhaDaTrava) proximo = { ...proximo, pergunta: `${proximo.pergunta} ${ORIENTACAO_DA_TRAVA}` };
    const enviado = await this.enviarAoCliente(ctx, texto, opcoes);
    const feito = perguntaTroco ? 'pergunta do troco da mudança enviada' : 'conferência da mudança enviada';
    return enviado
      ? { ok: true, feito, proximo, jaMandou: texto }
      : {
          ok: true,
          feito: `${feito.replace(' enviada', '')} pronta (não saiu por aqui)`,
          proximo: { ...proximo, pergunta: `Mande ao cliente o texto de mensagemParaOCliente exatamente como veio, terminando com OPCOES: ${opcoes.join(' | ')}` },
          mensagemParaOCliente: texto,
        };
  }

  /**
   * A conferência da mudança no pedido JÁ PAGO no Pix (mig 373): as linhas, o total de antes → depois (pela MESMA conta da
   * gravação com a diferença paga — V74) e o aviso do Pix de 5 minutos, com "Mandar o Pix | Deixar como estava". Sem troco.
   */
  private async conferenciaPeloPix(ctx: Contexto, f: { p: PedidoFeito; ped: any }, m: MudancaDoRobo, o: { nova?: boolean }) {
    const { p, ped } = f;
    const conta = contaDaMudanca(ped, m.op, null, { peloPix: true });
    if (!conta.ok) return this.naoMuda(textoDaRecusaDaGravacao(p.numero, conta.code));
    let texto = textoDaConferenciaPeloPix(p.numero, m.op, p.total, conta.total);
    const opcoes = OPCOES_DA_CONFERENCIA_PELO_PIX;
    let proximo: Falta = {
      campo: 'confirmar_mudanca',
      pergunta:
        'A CONFERÊNCIA DA MUDANÇA (COM O VALOR DO PIX) JÁ FOI ENVIADA ao cliente pelo Regem, com os botões. Não repita a mudança nem ponha OPCOES: não escreva nada sobre ela (a sua resposta pode ficar vazia).',
      opcoes,
      comoResponder: '"Mandar o Pix": mexer_no_pedido com acao = confirmar_mudanca; "Deixar como estava": acao = desistir_da_mudanca.',
    };
    const gravou = await this.gravarMudanca(ctx, { ...m, aguardaTroco: false, conferida: true }, (atual) =>
      o.nova ? !(atual?.situacao === 'pedida' && !atual.avisada) : !!atual && atual.id === m.id && !atual.situacao,
    );
    if (!gravou)
      return this.naoMuda(
        o.nova
          ? { motivo: 'uma_por_vez', mensagem: `A mudança anterior do ${noPedido(p.numero)} ainda está com a loja: a confirmação chega aqui em instantes.`, chamaEquipe: false }
          : { motivo: 'mudanca_mudou', mensagem: 'A mudança mudou enquanto o cliente respondia: pergunte de novo o que ele quer mudar.', chamaEquipe: false },
      );
    // TR-1: a cozinha segura o pedido enquanto o cliente confere (mig 517); com o Pix, até ele ser pago ou vencer.
    const linhaDaTrava = await this.travarPedido(ctx, f, m);
    texto = comAbertura(ctx.abertura, texto + linhaDaTrava);
    if (linhaDaTrava) proximo = { ...proximo, pergunta: `${proximo.pergunta} ${ORIENTACAO_DA_TRAVA}` };
    const enviado = await this.enviarAoCliente(ctx, texto, opcoes);
    return enviado
      ? { ok: true, feito: 'conferência da mudança (com o Pix da diferença) enviada', proximo, jaMandou: texto }
      : {
          ok: true,
          feito: 'conferência da mudança (com o Pix da diferença) pronta (não saiu por aqui)',
          proximo: { ...proximo, pergunta: `Mande ao cliente o texto de mensagemParaOCliente exatamente como veio, terminando com OPCOES: ${opcoes.join(' | ')}` },
          mensagemParaOCliente: texto,
        };
  }

  /**
   * A conferência da DEVOLUÇÃO NO PIX (mig 557; protótipo `mockups/regem-estorno-parcial-pix.html`): o que sai, a parte do cupom,
   * "Volta para você no Pix" e o total de antes → depois — pela MESMA conta da gravação (`devolucaoDaSaida` + `valoresDepois` com
   * o valor que volta, V74) — com "Devolver R$ X | Deixar como estava" ("Tirar e devolver" quando o valor não cabe nas 20 letras do
   * botão — `opcaoDeDevolver`). Sem troco: o pedido está pago.
   */
  private async conferenciaPelaDevolucao(ctx: Contexto, f: { p: PedidoFeito; ped: any }, m: MudancaDoRobo, o: { nova?: boolean }) {
    const { p, ped } = f;
    const d = devolucaoDaMudanca(p, m.op);
    if (!d.ok) return this.naoMuda(d.motivo);
    const conta = contaDaMudanca(ped, m.op, null, { devolvidoNoPix: d.valorCent / 100 });
    if (!conta.ok) return this.naoMuda(textoDaRecusaDaGravacao(p.numero, conta.code));
    let texto = textoDaConferenciaPelaDevolucao(p.numero, m.op, p.total, conta.total, d);
    const opcoes = opcoesDaConferenciaPelaDevolucao(d.valorCent);
    let proximo: Falta = {
      campo: 'confirmar_mudanca',
      pergunta:
        'A CONFERÊNCIA DA MUDANÇA (COM O VALOR QUE VOLTA NO PIX) JÁ FOI ENVIADA ao cliente pelo Regem, com os botões. Não repita a mudança nem o valor, e não ponha OPCOES: não escreva nada sobre ela (a sua resposta pode ficar vazia).',
      opcoes,
      comoResponder: `"${opcoes[0]}" (ou "Tirar e devolver", ou 1, ou um sim claro): mexer_no_pedido com acao = confirmar_mudanca; "Deixar como estava": acao = desistir_da_mudanca.`,
    };
    const gravou = await this.gravarMudanca(ctx, { ...m, trocoPara: undefined, aguardaTroco: false, conferida: true }, (atual) =>
      o.nova ? !(atual?.situacao === 'pedida' && !atual.avisada) : !!atual && atual.id === m.id && !atual.situacao,
    );
    if (!gravou)
      return this.naoMuda(
        o.nova
          ? { motivo: 'uma_por_vez', mensagem: `A mudança anterior do ${noPedido(p.numero)} ainda está com a loja: a confirmação chega aqui em instantes.`, chamaEquipe: false }
          : { motivo: 'mudanca_mudou', mensagem: 'A mudança mudou enquanto o cliente respondia: pergunte de novo o que ele quer mudar.', chamaEquipe: false },
      );
    // TR-1: a cozinha segura o pedido enquanto o cliente confere (mig 517).
    const linhaDaTrava = await this.travarPedido(ctx, f, m);
    texto = comAbertura(ctx.abertura, texto + linhaDaTrava);
    if (linhaDaTrava) proximo = { ...proximo, pergunta: `${proximo.pergunta} ${ORIENTACAO_DA_TRAVA}` };
    const enviado = await this.enviarAoCliente(ctx, texto, opcoes);
    return enviado
      ? { ok: true, feito: 'conferência da mudança (com a devolução no Pix) enviada', proximo, jaMandou: texto }
      : {
          ok: true,
          feito: 'conferência da mudança (com a devolução no Pix) pronta (não saiu por aqui)',
          proximo: { ...proximo, pergunta: `Mande ao cliente o texto de mensagemParaOCliente exatamente como veio, terminando com OPCOES: ${opcoes.join(' | ')}` },
          mensagemParaOCliente: texto,
        };
  }

  /**
   * "Mandar o Pix" (mig 373): gera o Pix da diferença (`AdicionalPixService.gerar` — pelo gateway que recebeu o pedido, 5
   * minutos) e manda ao cliente o aviso e o código copia-e-cola SOZINHO na mensagem seguinte. A mudança só entra quando o
   * pagamento cair (a rotina do Pix aplica pela MESMA alteração e avisa o cliente); a Central recebe o alerta "segure o
   * pedido". O Pix não saiu: a mudança fecha e a equipe é oferecida.
   */
  private async mandarPixDoAdicional(ctx: Contexto, f: { p: PedidoFeito; ped: any }, m: MudancaDoRobo) {
    if (!this.adicionalPix)
      return this.naoMuda({ motivo: 'indisponivel', mensagem: 'O Pix do item novo não está disponível agora.', chamaEquipe: true });
    // A forma (C14 P1b) não muda o valor: a conta dela já foi conferida na conferência (`pagamentoNaPorta`).
    const doPagamento = m.op.tipo === 'forma';
    const conta = doPagamento ? ({ ok: true } as const) : contaDaMudanca(f.ped, m.op, null, { peloPix: true });
    if (!conta.ok) {
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
      return this.naoMuda(textoDaRecusaDaGravacao(f.p.numero, conta.code));
    }
    const via = (ctx.cfg.provedor ?? 'evolution') === 'cloud' ? 'cloud' : 'evolution';
    let pix: Awaited<ReturnType<AdicionalPixService['gerar']>>;
    try {
      pix = await this.adicionalPix.gerar({
        tenantId: ctx.cfg.tenantId,
        unidadeId: f.ped.unidadeId ?? null,
        pedidoId: f.p.id,
        telefone: ctx.conversa.telefone,
        via,
        nome: f.ped.clienteNome ?? null,
        mudanca: { ...m, via },
        // os itens e a taxa (C9, RE-2: o Pix só da taxa da retirada que vira entrega); na forma (C14 P1b), o Pix agora
        valor: m.op.tipo === 'forma' ? Number(m.op.pix ?? 0) : diferencaDaMudanca(m.op),
        gatewayDoPedido: f.ped.gatewayProvider ?? null,
      });
    } catch (e: any) {
      this.logger.warn(`Pix do item novo do pedido ${m.pedidoId}: não saiu — ${e?.message ?? e}`);
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
      const code = e instanceof HttpException ? (e.getResponse() as any)?.code : null;
      if (code === 'ADICIONAL_ABERTO')
        return this.naoMuda({
          motivo: 'pix_aberto',
          mensagem: `Um Pix do ${noPedido(m.numero)} já está esperando o pagamento: assim que cair, a confirmação chega aqui.`,
          chamaEquipe: false,
        });
      return this.naoMuda({ motivo: 'pix_falhou', mensagem: `Não consegui gerar o Pix ${doPagamento ? '' : 'do item novo '}do ${noPedido(m.numero)} agora.`, chamaEquipe: true });
    }
    await this.gravarMudanca(ctx, { ...m, via, situacao: 'pix', avisada: true }, (a) => a?.id === m.id);
    // TR-3 (mig 517): a trava acompanha o Pix — até ele ser pago (a rotina do Pix encerra) ou vencer. A do pagamento (TR-9) é
    // renovada pela mesma porta que a criou: a da conferência pode não ter nascido (o pedido ainda entrando na loja).
    let linhaDaTrava = '';
    if (doPagamento) linhaDaTrava = (await this.travarPedido(ctx, f, m, pix)).trim();
    else
      await this.travas
        ?.estender(ctx.cfg.tenantId, m.id, new Date(pix.expiraEm))
        .catch((e: any) => this.logger.warn(`trava da mudança ${m.id}: o prazo do Pix não entrou — ${e?.message ?? e}`));
    const texto = textoDoPix(m.numero, pix.descricao, pix.valor, linhaDaTrava);
    const pausado = await estadoDaPausa(this.db, ctx.cfg.tenantId, ctx.conversa.telefone)
      .then((x) => x.pausado)
      .catch(() => false);
    let enviado = false;
    if (!pausado) {
      try {
        await this.adicionalPix.enviarCodigo(ctx.cfg.tenantId, ctx.conversa.telefone, via, texto, pix.copiaECola);
        enviado = true;
      } catch (e: any) {
        this.logger.warn(`Pix do item novo do pedido ${m.pedidoId}: a mensagem não saiu (o robô manda) — ${e?.message ?? e}`);
      }
    }
    const feito = doPagamento
      ? `Pix de ${reais(pix.valor)} do pagamento enviado: quando cair, o Regem registra o pagamento no pedido e avisa o cliente; sem pagar, o pedido continua para pagar na entrega`
      : trocaOTipo(m.op)
        ? `Pix de ${reais(pix.valor)} da taxa de entrega enviado: quando o pagamento cair, o Regem muda o pedido para entrega e avisa o cliente`
        : `Pix de ${reais(pix.valor)} do item novo enviado: quando o pagamento cair, o Regem põe o item no pedido e avisa o cliente`;
    return enviado
      ? {
          ok: true,
          feito,
          jaMandou: texto,
          orientacao: 'O Regem JÁ MANDOU o Pix (o aviso e o código) ao cliente. Não repita o código nem o aviso: não escreva nada sobre ele (a sua resposta pode ficar vazia).',
        }
      : {
          ok: true,
          feito: `${feito} (a mensagem não saiu por aqui)`,
          mensagemParaOCliente: `${texto}\n\n${pix.copiaECola}`,
          orientacao: 'Mande ao cliente o texto de mensagemParaOCliente exatamente como veio — o código Pix inteiro, sem mudar nada.',
        };
  }

  /**
   * "TROCO PRA 50" COM O PEDIDO JÁ FEITO (a noite de 29/12/2026, ERR-2106): a IA manda `troco_da_mudanca` — é a ação do troco —, não
   * havia mudança aberta e a resposta era "pergunte o que o cliente quer mudar"; a cliente ouviu que não dava, e o entregador saiu sem
   * o troco. O troco dito sozinho É a mudança: o dinheiro com a nota dela, pela mesma conferência da forma de pagar.
   */
  private async trocoDoPedidoFeito(ctx: Contexto, menu: any, dito: string) {
    const f = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx));
    if (!f) return recusa('sem_mudanca', 'Não há mudança de pedido esperando o troco: pergunte o que o cliente quer mudar.');
    const naPorta = (Array.isArray(f.ped.pagamentos) ? f.ped.pagamentos : []).filter((x: any) => x && !x.prepago);
    if (naPorta.length > 1)
      return recusa(
        'forma',
        `O ${noPedido(f.p.numero)} é pago em duas formas na entrega: mexer_no_pedido com acao = pedido_pagamento e observacao = as duas partes, com o troco na do dinheiro (ex.: "cartão 30 + dinheiro troco 50").`,
      );
    const t = String(dito ?? '').trim();
    // Sem um valor, só o pedido que já é em dinheiro muda o troco: o "não preciso" de quem paga no cartão não troca a forma dele.
    if ((!t || semTrocoNoTexto(t)) && !trocoPossivelNaPorta(f.ped))
      return recusa('sem_mudanca', `O ${noPedido(f.p.numero)} não é pago em dinheiro: não há troco para mudar.`);
    if (!t) return this.formaDoPedidoFeito(ctx, menu, 'dinheiro');
    if (semTrocoNoTexto(t)) return this.formaDoPedidoFeito(ctx, menu, 'dinheiro sem troco');
    const v = valorDoTroco(t);
    if (v == null) return recusa('troco', 'Não entendi o valor do troco: peça só o número (ex.: 100), ou "não preciso".');
    return this.formaDoPedidoFeito(ctx, menu, `dinheiro troco ${String(v).replace('.', ',')}`);
  }

  /** O troco da mudança: o valor dito ("100", "não preciso") — ou, sem valor, a pergunta do troco ("Mudar o troco"). */
  private async trocoDaMudanca(ctx: Contexto, menu: any, dito: string) {
    const m = lerMudanca((await this.carrinhoAberto(ctx))?.mudanca);
    if (!m || m.situacao) return this.trocoDoPedidoFeito(ctx, menu, dito);
    const f = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx));
    if (!f || f.p.id !== m.pedidoId) return recusa('sem_pedido_feito', 'O pedido dessa mudança não está mais em andamento.', { chamaEquipe: true, opcoes: OPCOES_DE_AJUDA });
    if (m.op.tipo === 'endereco' && !m.op.para) return this.faltaOEndereco(m);
    const t = String(dito ?? '').trim();
    // C14: o troco da parte em dinheiro da forma nova (o "Mudar o troco" sem valor pergunta de novo).
    if (m.op.tipo === 'forma') {
      if (!t) return this.seguirForma(ctx, f, { ...m, trocoPara: undefined, conferida: false });
      if (semTrocoNoTexto(t)) return this.seguirForma(ctx, f, { ...m, trocoPara: null, aguardaTroco: false });
      const v = valorDoTroco(t);
      if (v == null) return recusa('troco', 'Não entendi o valor do troco: peça só o número (ex.: 100), ou "não preciso".');
      return this.seguirForma(ctx, f, { ...m, trocoPara: v, aguardaTroco: false });
    }
    if (!t) return this.seguirMudanca(ctx, f, m, { perguntarTroco: true });
    let troco: number | null = null;
    if (!semTrocoNoTexto(t)) {
      const v = valorDoTroco(t);
      if (v == null) return recusa('troco', 'Não entendi o valor do troco: peça só o número (ex.: 100), ou "não preciso".');
      troco = v;
    }
    const conta = contaDaMudanca(f.ped, m.op, troco);
    if (!conta.ok && conta.code === 'TROCO_INSUFICIENTE') {
      const sem = contaDaMudanca(f.ped, m.op, null);
      return recusa('troco', `O troco para ${reais(troco)} não cobre o valor novo${sem.ok ? ` (${reais(sem.aReceber)})` : ''}: peça outro valor.`);
    }
    return this.seguirMudanca(ctx, f, { ...m, trocoPara: troco, aguardaTroco: false });
  }

  /**
   * "Pode alterar": a mudança conferida vai pela MESMA alteração da equipe (`DeliveryService.alterar`, origem "robo", com
   * o id da mudança — repetir não muda duas vezes —, e o preço do cardápio que o cliente conferiu). Loja sem servidor
   * ligado: aplica na hora (via "PEDIDO ALTERADO", KDS, troco, cashback) e o cliente recebe o "✅ Pronto!". Loja com
   * servidor: vai como "pedida" — o cliente recebe "Pedi a mudança à loja ⏳" e a rotina da nuvem avisa a decisão.
   */
  private async confirmarMudanca(ctx: Contexto) {
    if (!this.delivery)
      return this.naoMuda({ motivo: 'indisponivel', mensagem: 'A mudança do pedido não está disponível agora.', chamaEquipe: true });
    const m = lerMudanca((await this.carrinhoAberto(ctx))?.mudanca);
    if (!m) return recusa('sem_mudanca', 'Não há mudança esperando o "Pode alterar": pergunte o que o cliente quer mudar no pedido.');
    if (m.situacao === 'pix')
      return {
        ok: true,
        feito: m.op.tipo === 'forma' ? 'o Pix do pagamento já foi mandado: o pedido fica pago quando ele cair' : 'o Pix do item novo já foi mandado: o item entra quando o pagamento cair',
        jaFeita: true,
        orientacao:
          m.op.tipo === 'forma'
            ? 'Diga só que, assim que o Pix cair, a confirmação chega aqui. Se ele quer o código de novo: acao = pedido_pagamento e observacao = "pix".'
            : 'Diga só que, assim que o Pix for pago, o item entra no pedido e o Regem avisa aqui.',
      };
    if (m.situacao === 'recusada')
      return {
        ok: true,
        feito: 'esta mudança não entrou no pedido (o cliente já foi avisado)',
        jaFeita: true,
        orientacao: 'Diga só que essa mudança não entrou e pergunte se ele quer outra coisa.',
      };
    if (m.situacao)
      return {
        ok: true,
        feito: m.situacao === 'aplicada' ? 'esta mudança já foi feita' : 'esta mudança já foi pedida à loja',
        jaFeita: true,
        orientacao: m.situacao === 'aplicada' ? 'Diga só que a mudança já está feita.' : 'Diga só que a loja confirma aqui em instantes.',
      };
    const f = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx));
    if (!f || f.p.id !== m.pedidoId) {
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
      return this.naoMuda({ motivo: 'sem_pedido_feito', mensagem: `O ${noPedido(m.numero)} não está mais em andamento.`, chamaEquipe: true });
    }
    // A mudança de endereço ainda sem o endereço novo: falta ele (nada para confirmar).
    if (m.op.tipo === 'endereco' && !m.op.para) return this.faltaOEndereco(m);
    // Sem a conferência (ou com a pergunta do troco aberta — o "Mudar o troco" seguido do botão antigo "Pode alterar"), o
    // cliente não confirmou o que vai mudar: manda de novo o passo que falta.
    if (!m.conferida || m.aguardaTroco)
      return m.op.tipo === 'forma' ? this.seguirForma(ctx, f, m) : this.seguirMudanca(ctx, f, m, { perguntarTroco: !!m.aguardaTroco });
    const motivo = motivoParaNaoMudar(f.p, m.op);
    if (motivo) {
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
      return this.naoMuda(motivo);
    }
    // C14: a forma de pagar na porta vai pelo caminho dela (a alteração só da forma; na rua, o recado ao entregador).
    if (m.op.tipo === 'forma') return this.confirmarForma(ctx, f, m);
    // O pedido já pago no Pix (mig 373): o "Mandar o Pix" gera o Pix da diferença — a mudança entra quando ele for pago.
    if (vaiPeloPix(f.p, m.op)) return this.mandarPixDoAdicional(ctx, f, m);
    const op = m.op;
    // Mig 557: o "Tirar e devolver" — o valor que o cliente conferiu vai à gravação, que refaz a conta com o pedido travado e
    // recusa se não bater (nada sai). O contato é o da conversa (o aviso "caiu" volta por ela).
    const dev = vaiPelaDevolucao(f.p, op) ? devolucaoDaMudanca(f.p, op) : null;
    const devolucaoCent = dev && dev.ok ? dev.valorCent : null;
    const dto = {
      idAlteracao: m.id,
      adicionar:
        op.tipo === 'por' || op.tipo === 'trocar'
          ? [
              {
                produtoId: op.entra.produtoId,
                variacaoId: op.entra.variacaoId,
                complementos: op.entra.complementos,
                quantidade: op.entra.quantidade,
                observacao: op.entra.observacao ?? undefined,
                precoUnitario: op.entra.precoUnitario,
              },
            ]
          : [],
      remover: op.tipo === 'tirar' || op.tipo === 'trocar' ? [op.sai.comandaItemId] : [],
      // O endereço novo com a taxa da área nova que o cliente conferiu (só vale por esta chamada interna — `precoInformado`);
      // sem referência, a do endereço antigo sai.
      ...(op.tipo === 'endereco' && op.para
        ? {
            endereco: {
              rua: op.para.rua ?? undefined,
              numero: op.para.numero ?? undefined,
              bairro: op.para.bairro ?? undefined,
              bairroId: op.para.bairroId ?? undefined,
              referencia: op.para.referencia ?? '',
              taxa: op.taxaNova,
            },
          }
        : {}),
      // C9: a troca entre retirada e entrega — a gravação troca o tipo, a taxa e os cartões de KDS (RE-8).
      ...(tipoNovoDaOperacao(op) ? { tipo: tipoNovoDaOperacao(op) as 'entrega' | 'retirada' } : {}),
      // C9 (RE-7): a observação para o entregador soma à do pedido.
      ...(op.tipo === 'obs' ? { observacao: op.texto } : {}),
      // O pedido pago não tem troco (a devolução recusa qualquer outra mudança junto).
      ...(m.trocoPara !== undefined && devolucaoCent == null ? { trocoPara: m.trocoPara } : {}),
      origem: 'robo' as const,
      pedidoDoCliente: linhasDaMudanca(op).join(' / '),
    };
    let r: any;
    try {
      r = await this.delivery.alterar({ tenantId: ctx.cfg.tenantId, colaboradorId: null as any, nome: 'Robô do WhatsApp' }, m.pedidoId, dto, {
        precoInformado: true,
        ...(devolucaoCent != null
          ? { devolverNoPix: devolucaoCent / 100, contatoDaDevolucao: { telefone: ctx.conversa.telefone ?? null, via: m.via ?? null } }
          : {}),
      });
    } catch (e: any) {
      if (!(e instanceof HttpException)) throw e;
      const code = (e.getResponse() as any)?.code ?? null;
      // O troco deixou de cobrir (o pedido mudou por outro caminho no meio): pergunta o troco de novo.
      if (code === 'TROCO_INSUFICIENTE') return this.seguirMudanca(ctx, f, { ...m, trocoPara: undefined }, { perguntarTroco: true });
      this.logger.warn(`mudança ${m.id} do pedido ${m.pedidoId} pelo robô recusada: ${e.message}`);
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
      // O pedido andou (saiu, ficou pronto…): o motivo de agora; senão, o código da gravação.
      const f2 = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx)).catch(() => null);
      const agora = f2 && f2.p.id === m.pedidoId ? motivoParaNaoMudar(f2.p, op) : null;
      return this.naoMuda(agora ?? textoDaRecusaDaGravacao(m.numero, code));
    }
    const pedida = r?.pedida === true || r?.alteracao?.situacao === 'pedida';
    const agora = new Date().toISOString();
    // O pedido que tinha saído sem custo (25/12/2026): se a mudança pôs um valor a pagar, a confirmação pergunta a forma.
    const perguntaAForma = perguntaAFormaDepois(f.p);
    await this.gravarMudanca(
      ctx,
      { ...m, situacao: pedida ? 'pedida' : 'aplicada', pedidaEm: pedida ? agora : null, avisada: !pedida, ...(perguntaAForma ? { perguntaAForma } : {}) },
      (a) => a?.id === m.id,
    );
    // A mudança entrou: a cozinha segue (mig 517). "Pedida" (loja com servidor): a trava para de segurar assim que o
    // servidor decide (a conferência da trava olha a alteração), e a rotina da decisão grava o fim.
    if (!pedida) await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'confirmada');
    if (r?.repetida)
      return { ok: true, feito: pedida ? 'mudança já pedida à loja' : 'mudança já feita', jaFeita: true, orientacao: 'O cliente já recebeu a mensagem: diga só algo curto.' };
    const troco = r?.trocoPara != null && Number(r.trocoPara) > 0 ? Number(r.trocoPara) : null;
    const enderecoNovo = op.tipo === 'endereco' ? op.para : null;
    const texto = devolucaoCent != null
      ? pedida
        ? TEXTO_DA_DEVOLUCAO_PEDIDA
        : await this.textoDaDevolucaoNaHora(ctx.cfg.tenantId, m, devolucaoCent, {
            oQueSai: oQueSaiDaMudanca(op),
            totalCent: r?.total != null && Number.isFinite(Number(r.total)) ? Math.round(Number(r.total) * 100) : null,
          })
      : pedida
      ? TEXTO_DA_PEDIDA
      : op.tipo === 'obs'
        ? textoDaObservacaoAnotada(m.numero, op.texto)
        : comAPerguntaDaForma(
            trocaOTipo(op)
              ? textoDoFeitoDoTipo(m.numero, op, Number(r?.total ?? 0), troco)
              : textoDoFeito(m.numero, Number(r?.total ?? 0), troco, enderecoNovo),
            perguntaAForma,
            r?.total,
          );
    // O endereço novo vai para o cadastro do cliente (sem repetir o que ele já tem): o próximo pedido já o oferece.
    if (enderecoNovo) await this.guardarEndereco(ctx, f.ped, enderecoNovo);
    const enviado = await this.enviarAoCliente(ctx, texto, null);
    return {
      ok: true,
      feito: pedida ? 'mudança pedida ao servidor da loja (a decisão chega ao cliente por aqui)' : 'mudança feita no pedido',
      ...(enviado
        ? { jaMandou: texto, orientacao: ORIENTACAO_JA_MANDOU }
        : { mensagemParaOCliente: texto, orientacao: 'Mande ao cliente o texto de mensagemParaOCliente exatamente como veio.' }),
    };
  }

  /**
   * Mig 557 (EP-5): o que dizer depois do "Tirar e devolver" aplicado na nuvem — a devolução é pedida ao banco NA HORA (até 10 s):
   * "devolvi" só com o banco confirmando; em processamento ou sem resposta no prazo, "já pedi ao banco… te aviso quando cair" (a
   * rotina avisa); não saiu (o caso urgente já abriu), "a equipe devolve". A mensagem de desfecho é UMA (`pegarOAviso`). `t`: o que
   * saiu e o total que a gravação devolveu ("Tirei 1 X-Bacon do pedido nº 123, que agora fica em R$ 47,00" — o protótipo).
   */
  private async textoDaDevolucaoNaHora(tenantId: string, m: MudancaDoRobo, valorCent: number, t: DoQueSaiu): Promise<string> {
    if (!this.devolucoes) return textoDaDevolucaoPedida(m.numero, valorCent, t);
    const situacao = await this.devolucoes.tentarAgora(tenantId, m.id);
    if (situacao === 'feito') {
      await this.devolucoes.pegarOAviso(tenantId, m.id);
      return textoDaDevolucaoFeita(m.numero, valorCent, t);
    }
    if (situacao === 'falhou') {
      await this.devolucoes.pegarOAviso(tenantId, m.id);
      return textoDaDevolucaoNaoSaiuNaHora(m.numero, valorCent, t);
    }
    return textoDaDevolucaoPedida(m.numero, valorCent, t);
  }

  /**
   * C14: o "Pode alterar" da forma de pagar na porta — pela MESMA alteração da equipe, numa alteração só da forma (o valor não
   * muda; o servidor da loja aplica a "pedida" igual). Com o pedido já na rua (FP-1): grava e manda o recado ao app do entregador;
   * sem o app, abre o caso para a equipe avisar (o cliente fica sabendo).
   */
  private async confirmarForma(ctx: Contexto, f: { p: PedidoFeito; ped: any }, m: MudancaDoRobo) {
    const op = m.op;
    if (op.tipo !== 'forma' || !this.delivery) return recusa('sem_mudanca', 'Não há mudança de forma de pagamento para confirmar.');
    // P1b (FP-2, FP-7b): "Mandar o Pix" — o Pix de 10 minutos do item novo, do valor do Pix agora; a forma entra quando ele cair
    // (a rotina do Pix aplica pela alteração com `pagoNaHora`). O pedido que saiu no meio paga na entrega, como estava.
    if (Number(op.pix) > 0) {
      const semPix = motivoDoPixAgora(f.p);
      if (semPix) {
        await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
        await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
        return this.naoMuda(semPix);
      }
      return this.mandarPixDoAdicional(ctx, f, m);
    }
    // P1b-2 (FP-3): o Pix ainda não pago vira a porta — cancela o Pix no banco e solta o pedido para a loja.
    if (op.doPix) return this.confirmarPixPelaEntrega(ctx, f, m);
    const parcelas = op.partes.map((x) => ({
      forma: x.forma,
      meio: x.meio,
      valor: op.partes.length > 1 ? x.valor : null,
      troco: x.meio === 'dinheiro' ? (m.trocoPara ?? null) : null,
    }));
    let r: any;
    try {
      r = await this.delivery.alterar(
        { tenantId: ctx.cfg.tenantId, colaboradorId: null as any, nome: 'Robô do WhatsApp' },
        m.pedidoId,
        { idAlteracao: m.id, pagamento: { parcelas }, origem: 'robo', pedidoDoCliente: linhasDaMudanca(op).join(' / ') },
        { precoInformado: true, ...(m.depoisQueSaiu ? { depoisQueSaiu: true } : {}) },
      );
    } catch (e: any) {
      if (!(e instanceof HttpException)) throw e;
      const code = (e.getResponse() as any)?.code ?? null;
      // A nota deixou de cobrir a parte em dinheiro (o pedido mudou por outro caminho no meio): pergunta o troco de novo.
      if (code === 'TROCO_INSUFICIENTE') return this.seguirForma(ctx, f, { ...m, trocoPara: undefined, conferida: false });
      this.logger.warn(`forma de pagamento ${m.id} do pedido ${m.pedidoId} pelo robô recusada: ${e.message}`);
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      const f2 = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx)).catch(() => null);
      const agora = f2 && f2.p.id === m.pedidoId ? motivoParaNaoMudar(f2.p, op) : null;
      return this.naoMuda(agora ?? { motivo: 'nao_mudou', mensagem: textoDaRecusaDaForma(m.numero, code, e.message), chamaEquipe: true });
    }
    const pedida = r?.pedida === true || r?.alteracao?.situacao === 'pedida';
    await this.gravarMudanca(ctx, { ...m, situacao: pedida ? 'pedida' : 'aplicada', pedidaEm: pedida ? new Date().toISOString() : null, avisada: !pedida }, (a) => a?.id === m.id);
    if (r?.repetida)
      return { ok: true, feito: pedida ? 'mudança já pedida à loja' : 'mudança já feita', jaFeita: true, orientacao: 'O cliente já recebeu a mensagem: diga só algo curto.' };
    // FP-1: com o pedido na rua, o entregador fica sabendo pelo app; sem o app, a equipe avisa. FIN-R14-06 (auditoria do
    // Financeiro, rodada 14): o recado só sai com a forma JÁ GRAVADA — "pedida" ao servidor da loja, ele espera a decisão
    // (`avisarDecisoesDasMudancas`: aplicada → recado; recusada ou vencida → nenhum, a forma de antes continua).
    const recado = m.depoisQueSaiu && !pedida ? await this.recadoDaFormaAoEntregador(ctx.cfg.tenantId, m) : null;
    const texto = pedida ? TEXTO_DA_PEDIDA : textoDoFeitoDaForma(m.numero, op, { recado });
    // O cliente fica sabendo ANTES do caso: o caso aberto cala o atendente nesta conversa.
    const enviado = await this.enviarAoCliente(ctx, texto, null);
    if (recado === 'nao_foi') await this.casoDoRecadoDaForma(ctx.cfg.tenantId, f.ped.unidadeId ?? null, ctx.conversa.chave, m);
    return {
      ok: true,
      feito: pedida ? 'forma de pagamento pedida ao servidor da loja (a decisão chega ao cliente por aqui)' : 'forma de pagamento mudada no pedido',
      ...(enviado
        ? { jaMandou: texto, orientacao: ORIENTACAO_JA_MANDOU }
        : { mensagemParaOCliente: texto, orientacao: 'Mande ao cliente o texto de mensagemParaOCliente exatamente como veio.' }),
    };
  }

  /**
   * P1b-2 (FP-3): o "Pode alterar" do Pix ainda não pago — `CardapioService.trocarPixPelaEntrega` cancela o Pix no banco, grava a
   * forma da porta e solta o pedido para a loja. O Pix que caiu antes vale (o pedido segue pago); o pedido cancelado pelo prazo fica
   * cancelado; o banco que não confirma o cancelamento deixa tudo como estava e chama a equipe.
   */
  private async confirmarPixPelaEntrega(ctx: Contexto, f: { p: PedidoFeito; ped: any }, m: MudancaDoRobo) {
    const op = m.op;
    if (op.tipo !== 'forma') return recusa('sem_mudanca', 'Não há mudança de forma de pagamento para confirmar.');
    const parcelas = op.partes.map((x) => ({
      forma: x.forma,
      meio: x.meio,
      valor: op.partes.length > 1 ? x.valor : null,
      troco: x.meio === 'dinheiro' ? (m.trocoPara ?? null) : null,
    }));
    let r: Awaited<ReturnType<CardapioService['trocarPixPelaEntrega']>>;
    try {
      r = await this.cardapio.trocarPixPelaEntrega(ctx.cfg.tenantId, m.pedidoId, { parcelas });
    } catch (e: any) {
      if (!(e instanceof HttpException)) throw e;
      const code = (e.getResponse() as any)?.code ?? null;
      if (code === 'TROCO_INSUFICIENTE') return this.seguirForma(ctx, f, { ...m, trocoPara: undefined, conferida: false });
      this.logger.warn(`Pix trocado pela entrega ${m.id} do pedido ${m.pedidoId} recusado: ${e.message}`);
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      return this.naoMuda({ motivo: code === 'PIX_SEM_CANCELAR' ? 'pix_sem_cancelar' : 'nao_mudou', mensagem: textoDaRecusaDaForma(m.numero, code, e.message), chamaEquipe: true });
    }
    if (r.situacao === 'trocada') {
      await this.gravarMudanca(ctx, { ...m, op: { ...op, de: r.de, para: r.para, maquininha: r.maquininha }, situacao: 'aplicada', pedidaEm: null, avisada: true }, (a) => a?.id === m.id);
      const texto = textoDoFeitoDaForma(m.numero, { ...op, para: r.para, maquininha: r.maquininha });
      const enviado = await this.enviarAoCliente(ctx, texto, null);
      return {
        ok: true,
        feito: 'Pix cancelado no banco: o pagamento agora é na entrega e o pedido foi para a loja',
        ...(enviado
          ? { jaMandou: texto, orientacao: ORIENTACAO_JA_MANDOU }
          : { mensagemParaOCliente: texto, orientacao: 'Mande ao cliente o texto de mensagemParaOCliente exatamente como veio.' }),
      };
    }
    await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
    const texto = textoDoPixNaTroca(m.numero, r.situacao);
    // O cliente fica sabendo ANTES do caso: o caso aberto cala o atendente nesta conversa.
    const enviado = await this.enviarAoCliente(ctx, texto, null);
    if (r.situacao === 'sem_resposta' && this.atendimento)
      await this.atendimento
        .abrirPeloRobo(ctx.cfg.tenantId, f.ped.unidadeId ?? ctx.cfg.unidadeId ?? null, {
          tipo: 'mudanca',
          telefone: ctx.conversa.telefone,
          pedidoId: m.pedidoId,
          pedidoNumero: m.numero ?? undefined,
          mensagem: `O cliente quer pagar o ${noPedido(m.numero)} na entrega (${op.para}), mas o banco não confirmou o cancelamento do Pix: confira o Pix e troque a forma.`,
          resumo: {
            motivo: 'O Pix ainda não pago: o cliente quer pagar na entrega',
            quer: `Pagar na entrega: ${op.para}`,
            jaFez: 'Pedi o cancelamento do Pix ao banco; ele não confirmou (nada mudou no pedido)',
            humor: null,
          },
        } as any)
        .catch((e: any) => this.logger.warn(`caso do Pix trocado pela entrega (pedido ${m.pedidoId}): ${e?.message ?? e}`));
    return {
      ok: r.situacao !== 'sem_resposta',
      motivo: r.situacao,
      feito: r.situacao === 'ja_pago' ? 'o Pix já tinha caído: o pedido segue pago' : r.situacao === 'cancelado' ? 'o pedido já estava cancelado pelo prazo do Pix' : 'o banco não confirmou o cancelamento do Pix: nada mudou e a equipe foi chamada',
      ...(enviado
        ? { jaMandou: texto, orientacao: ORIENTACAO_JA_MANDOU }
        : { mensagemParaOCliente: texto, orientacao: 'Mande ao cliente o texto de mensagemParaOCliente exatamente como veio.' }),
    };
  }

  /**
   * O recado da forma nova ao app do entregador (FP-1) — chamado SÓ com a forma gravada no pedido (FIN-R14-06). Nunca rejeita:
   * 'nao_foi' (o app dele fechado, sem entregador da loja, erro) leva ao caso da equipe.
   */
  private async recadoDaFormaAoEntregador(tenantId: string, m: MudancaDoRobo): Promise<'foi' | 'nao_foi'> {
    if (m.op.tipo !== 'forma') return 'nao_foi';
    const aviso = await avisarEntregador(this.db, {
      tenantId,
      pedidoId: m.pedidoId,
      origem: 'atendimento',
      motivo: 'outro',
      texto: textoDoRecadoDaForma(m.numero, m.op),
    }).catch((e: any) => {
      this.logger.warn(`recado da forma de pagamento ao entregador do pedido ${m.pedidoId}: ${e?.message ?? e}`);
      return { estado: 'fora' as const };
    });
    return aviso.estado === 'avisado' ? 'foi' : 'nao_foi';
  }

  /** O recado não chegou ao app do entregador: o caso para a equipe avisar (a forma já está gravada). Nunca rejeita. */
  private async casoDoRecadoDaForma(tenantId: string, unidadeId: string | null, telefone: string, m: MudancaDoRobo): Promise<void> {
    if (!this.atendimento || m.op.tipo !== 'forma') return;
    const para = m.op.para;
    await this.atendimento
      .abrirPeloRobo(tenantId, unidadeId, {
        tipo: 'mudanca',
        telefone,
        pedidoId: m.pedidoId,
        pedidoNumero: m.numero,
        mensagem: `O ${noPedido(m.numero)} já saiu e o pagamento mudou para ${para}: avise o entregador (o app dele não recebeu o recado).`,
        resumo: { motivo: 'O pagamento mudou com o pedido na rua', quer: `Avisar o entregador: ${para}`, jaFez: 'Mudei a forma no pedido', humor: null },
      } as any)
      .catch((e: any) => this.logger.warn(`caso do recado da forma de pagamento (pedido ${m.pedidoId}): ${e?.message ?? e}`));
  }

  /**
   * "Errei o endereço" com o pedido em produção (PR 3b, decisão 8): abre a mudança de ENDEREÇO — o endereço novo vem pelo
   * `definir_entrega` (a ferramenta que tem os campos), conferido pela área de entrega como no pedido; a taxa é a da área
   * nova. Uma por pedido, à parte da mudança de item; pedido de retirada, fora da área e o que o robô não muda: a equipe.
   */
  private async abrirMudancaDeEndereco(ctx: Contexto, o: { virarEntrega?: boolean } = {}) {
    if (!this.delivery)
      return this.naoMuda({ motivo: 'indisponivel', mensagem: 'A mudança do pedido não está disponível agora.', chamaEquipe: true });
    const f = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx));
    if (!f) return this.semPedidoFeito(ctx, await this.clienteDaConversa(ctx), 'mudar'); // o de outro canal: o motivo certo (ERR-1892)
    // C9: o pedido de RETIRADA que o cliente quer receber em casa vira entrega — também quando a IA pediu "mudar o endereço"
    // (a retirada não tem endereço para mudar). O pedido que já é de entrega, pela ação de virar entrega: nada a trocar.
    if (o.virarEntrega && f.p.tipo === 'entrega')
      return recusa('ja_e_entrega', `O ${noPedido(f.p.numero)} já é de entrega. Para outro endereço, use acao = pedido_endereco.`);
    const virarEntrega = f.p.tipo === 'retirada';
    if (virarEntrega) {
      const menu = await this.cardapio.menu(ctx.token);
      const daRetirada = new Set((menu?.produtos ?? []).filter(soParaRetirar).map((p: any) => p.id));
      if (f.p.itens.some((i) => i.produtoId && daRetirada.has(i.produtoId))) return recusa('bebida', `${BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE} O pedido continua para retirar, como estava.`);
    }
    // O pedido JÁ SAIU (PR 3b-2, decisão 8): o robô pega o endereço novo e chama a equipe como urgente — não muda.
    const depoisQueSaiu = !virarEntrega && f.p.status === 'despachado';
    const motivo = depoisQueSaiu
      ? motivoDoEnderecoDepoisQueSaiu(f.p)
      : motivoParaNaoMudar(f.p, null, virarEntrega ? 'tipo' : 'endereco');
    // O pedido que está entrando (ERR-2107) abre a mudança já: a espera vem depois, com o endereço dito (`enderecoDaMudanca`).
    if (motivo && !MOTIVOS_DE_QUEM_ENTRA.includes(motivo.motivo)) return this.naoMuda(motivo);
    if (depoisQueSaiu && !this.atendimento)
      return this.naoMuda({ motivo: 'indisponivel', mensagem: `O ${noPedido(f.p.numero)} já saiu para a entrega: a mudança precisa de alguém da equipe.`, chamaEquipe: true });
    const m: MudancaDoRobo = {
      id: randomUUID(),
      pedidoId: f.p.id,
      numero: f.p.numero,
      op: {
        tipo: 'endereco',
        de: f.p.endereco,
        para: null,
        taxaAntes: f.p.taxaEntrega,
        taxaNova: f.p.taxaEntrega,
        ...(virarEntrega ? { virarEntrega: true } : {}),
      },
      aguardaEndereco: true,
      enderecoParcial: null,
      via: (ctx.cfg.provedor ?? 'evolution') === 'cloud' ? 'cloud' : 'evolution',
      ...(depoisQueSaiu ? { depoisQueSaiu: true } : {}),
      criadaEm: new Date().toISOString(),
    };
    const gravou = await this.gravarMudanca(ctx, m, (atual) => !(atual?.situacao === 'pedida' && !atual.avisada));
    if (!gravou)
      return this.naoMuda({
        motivo: 'uma_por_vez',
        mensagem: `A mudança anterior do ${noPedido(f.p.numero)} ainda está com a loja: a confirmação chega aqui em instantes.`,
        chamaEquipe: false,
      });
    if (depoisQueSaiu)
      return {
        ok: true,
        feito: `o ${noPedido(f.p.numero)} já saiu para a entrega: falta o endereço novo para chamar a equipe`,
        proximo: {
          campo: 'endereco_da_mudanca',
          pergunta: `O ${noPedido(f.p.numero)} já saiu para a entrega: peça o endereço novo (rua, número e bairro) — a equipe avisa o entregador. Se o cliente já disse, mande direto. Não prometa a mudança.`,
          comoResponder:
            'definir_entrega com rua, numero e bairro (e referencia, se o cliente disse); um endereço salvo pelo número (endereco) ou a localização do WhatsApp (localizacao) também valem',
        },
      };
    if (virarEntrega)
      return {
        ok: true,
        feito: `o ${noPedido(f.p.numero)} vai virar entrega: falta o endereço`,
        proximo: {
          campo: 'endereco_da_mudanca',
          pergunta: `Peça o endereço da entrega do ${noPedido(f.p.numero)} (rua, número e bairro — ou a localização) e o complemento ou ponto de referência (apto, bloco, casa, perto de quê). Se o cliente já disse, mande direto. O Regem confere a área e manda a conferência com a taxa.`,
          comoResponder: 'definir_entrega com rua, numero, bairro e referencia (ou "sem referência"); um endereço salvo pelo número (endereco) ou a localização do WhatsApp (localizacao) também valem',
        },
      };
    return {
      ok: true,
      feito: `mudança de endereço do ${noPedido(f.p.numero)} aberta: falta o endereço novo`,
      proximo: {
        campo: 'endereco_da_mudanca',
        pergunta: `Peça o endereço novo do ${noPedido(f.p.numero)} (rua, número e bairro) e o complemento ou ponto de referência (apto, bloco, casa, perto de quê). Se o cliente já disse, mande direto.`,
        comoResponder: 'definir_entrega com rua, numero, bairro e referencia (ou "sem referência"); um endereço salvo pelo número (endereco) ou a localização do WhatsApp (localizacao) também valem',
      },
    };
  }

  /**
   * A OBSERVAÇÃO PARA O ENTREGADOR DEPOIS DE PEDIR (C9, RE-7 — protótipo `mockups/regem-retirada-entrega.html`, recomendada e
   * aprovada): com o pedido ainda na loja, entra na observação do pedido pela MESMA alteração (a conferência e o "Pode
   * alterar"; a via de quem leva com "OBS PARA O ENTREGADOR"; a cozinha nem a trava são chamadas — não muda nada para ela).
   * Já saiu: vai como recado ao app do entregador da loja; sem o app (fechado agora, entregador da plataforma, sem entregador), a
   * equipe avisa.
   */
  private async observacaoDoPedidoFeito(ctx: Contexto, dito: unknown) {
    const texto = String(dito ?? '').replace(/\s+/g, ' ').trim();
    if (!texto) return recusa('observacao', 'Diga a observação para o entregador em observacao, como o cliente disse (ex.: "não buzinar").');
    if (texto.length > TAMANHO_DA_OBSERVACAO_NOVA)
      return recusa('observacao', `A observação tem até ${TAMANHO_DA_OBSERVACAO_NOVA} letras: resuma o que o cliente pediu.`);
    if (!this.delivery)
      return this.naoMuda({ motivo: 'indisponivel', mensagem: 'A mudança do pedido não está disponível agora.', chamaEquipe: true });
    const f = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx));
    if (!f) return this.semPedidoFeito(ctx, await this.clienteDaConversa(ctx), 'mudar'); // o de outro canal: o motivo certo (ERR-1892)
    const n = noPedido(f.p.numero);
    if (f.p.status === 'despachado') {
      if (f.p.desligado) return this.naoMuda({ motivo: 'desligado', mensagem: `A mudança no ${n} é feita pela equipe da loja.`, chamaEquipe: true });
      if (f.p.outroEmAndamento)
        return this.naoMuda({
          motivo: 'dois_pedidos',
          mensagem: 'Há mais de um pedido em andamento deste número: para não mandar o recado ao entregador errado, alguém da equipe confere com você.',
          chamaEquipe: true,
        });
      const aviso = await avisarEntregador(this.db, {
        tenantId: ctx.cfg.tenantId,
        pedidoId: f.p.id,
        origem: 'atendimento',
        motivo: 'outro',
        texto: textoDoRecadoDoCliente(f.p.numero, texto),
      }).catch((e: any) => {
        this.logger.warn(`recado do cliente ao entregador do pedido ${f.p.id}: ${e?.message ?? e}`);
        return { estado: 'fora' as const };
      });
      if (aviso.estado !== 'avisado')
        return this.naoMuda({ motivo: 'sem_app', mensagem: `O ${n} já saiu e não consigo mandar o recado pelo app do entregador: alguém da equipe avisa.`, chamaEquipe: true });
      return {
        ok: true,
        feito: `recado mandado ao app do entregador do ${n}: "${texto}"`,
        orientacao: 'Diga que mandou o recado ao entregador pelo app. Não prometa que ele já leu.',
      };
    }
    const op: OperacaoDoRobo = { tipo: 'obs', texto };
    const motivo = motivoParaNaoMudar(f.p, op);
    if (motivo) return this.naoMuda(motivo);
    const m: MudancaDoRobo = {
      id: randomUUID(),
      pedidoId: f.p.id,
      numero: f.p.numero,
      op,
      via: (ctx.cfg.provedor ?? 'evolution') === 'cloud' ? 'cloud' : 'evolution',
      criadaEm: new Date().toISOString(),
    };
    return this.seguirMudanca(ctx, f, m, { nova: true });
  }

  /**
   * C14/E4, P1c — O CPF NA NOTA (CPF-1 a CPF-5 do `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026): só
   * quando o cliente pede, conferido pelos dígitos. Com o pedido em MONTAGEM, fica no carrinho (sem versão nova: o resumo que o
   * cliente confere não muda) e vai no `receberPedido`, como o CPF do checkout do cardápio. Com o pedido JÁ FEITO (`pedido_cpf`,
   * ou sem pedido em montagem), pelo `DeliveryService.cpfNaNota`. O Regem manda a resposta (o documento sempre escondido) e, quando
   * a equipe precisa fazer algo, abre o aviso que NÃO cala o atendente (`common/caso-que-nao-cala.ts`).
   */
  private async cpfNaNota(ctx: Contexto, menu: any, dito: string, o: { doPedidoFeito: boolean }) {
    const lido = documentoDoTexto(dito);
    if (!lido.ok)
      return this.respostaDoCpf(ctx, textoDoDocumentoRecusado(lido.motivo), {
        ok: false,
        motivo: 'cpf',
        // V131: o motivo exato, para a IA não inventar outro.
        feito:
          lido.motivo === 'cnpj_com_letras'
            ? 'o CNPJ dito tem letras e a nota fiscal ainda não sai com CNPJ com letras: pedido o CPF (sem acrescentar outro motivo)'
            : 'o CPF dito não serve: pedido de novo',
      });
    if (!o.doPedidoFeito) {
      const c = await this.carrinhoAberto(ctx);
      if (c && this.linhasDe(c).length) return this.cpfNoCarrinho(ctx, menu, c, lido.documento);
    }
    return this.cpfDoPedidoFeito(ctx, lido.documento);
  }

  /** A mensagem do CPF sai pelo Regem; não saindo (robô calado, falha do canal), a IA manda o texto como veio. */
  private async respostaDoCpf(ctx: Contexto, texto: string, r: Record<string, unknown>, extra?: string | null) {
    const enviado = await this.enviarAoCliente(ctx, texto, null);
    if (enviado && extra) await this.enviarAoCliente(ctx, extra, null);
    return {
      ...r,
      ...(enviado
        ? {
            jaMandou: extra ? `${texto}\n${extra}` : texto,
            proximo: { campo: 'cpf_na_nota', pergunta: 'A MENSAGEM DO CPF JÁ FOI ENVIADA pelo Regem. Não repita e NUNCA escreva o CPF: siga a conversa.' },
          }
        : { mensagemParaOCliente: extra ? `${texto}\n${extra}` : texto }),
    };
  }

  /** O CPF no pedido em montagem: no `pagamento` do carrinho, sem subir a versão (o resumo que o cliente confere continua valendo). */
  private async cpfNoCarrinho(ctx: Contexto, menu: any, c: Carrinho, documento: string) {
    await this.db.execute(sql`
      update robo_carrinho
         set pagamento = coalesce(pagamento, ${JSON.stringify({ forma: '', trocoPara: null, semTroco: false })}::jsonb)
                         || jsonb_build_object('cpf', ${documento}::text),
             atualizado_em = now()
       where id = ${c.id}::uuid and status = 'aberto'`);
    const atual = await this.carrinhoAberto(ctx);
    const calc = await this.calcular(ctx, menu, atual, await this.clienteDaConversa(ctx));
    const resumoNaMao = !!atual && atual.resumoVersao === atual.versao && calc.podeRegistrar;
    const texto = textoDoCpfNaMontagem(documento) + (resumoNaMao ? '\nConfere o pedido aí em cima e toque em "Pode registrar".' : '');
    return this.respostaDoCpf(ctx, texto, {
      ok: true,
      feito: `CPF na nota anotado (${documentoEscondido(documento)}): vai com o pedido quando ele for registrado`,
      pedido: calc.visao,
    });
  }

  /**
   * O pedido do cliente para a nota: o mais recente do cardápio nas últimas 12 h que não foi cancelado — também o já entregue (o
   * prazo da troca é o da nota, 30 min, não o da entrega). O número é o que o cliente recebeu (a senha do cardápio).
   */
  private async pedidoDaNota(
    ctx: Contexto,
    cli: ClienteDaConversa,
  ): Promise<{ id: string; numero: string | null; unidadeId: string | null; clienteId: string | null } | null> {
    const peloTelefone = sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${ctx.conversa.chave}`;
    const [ped] = await this.db
      .select({
        id: pedidoExterno.id,
        displayId: pedidoExterno.displayId,
        numero: pedidoExterno.numero,
        unidadeId: pedidoExterno.unidadeId,
        clienteId: pedidoExterno.clienteId,
      })
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, ctx.cfg.tenantId),
          eq(pedidoExterno.canal, 'cardapio'),
          gte(pedidoExterno.criadoEm, sql`now() - interval '12 hours'`),
          ne(pedidoExterno.status, 'cancelado'),
          isNull(pedidoExterno.deletedAt),
          cli?.id ? or(peloTelefone, eq(pedidoExterno.clienteId, cli.id)) : peloTelefone,
        ),
      )
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(1);
    if (!ped) return null;
    return {
      id: ped.id,
      numero: String(ped.displayId ?? ped.numero ?? '').replace(/^#/, '').trim() || null,
      unidadeId: ped.unidadeId ?? null,
      clienteId: ped.clienteId ?? null,
    };
  }

  /** O CPF no pedido já feito: grava, troca a nota quando dá (CPF-3), explica o prazo (CPF-4) ou avisa a equipe (CPF-5). */
  private async cpfDoPedidoFeito(ctx: Contexto, documento: string) {
    if (!this.delivery)
      return this.naoMuda({ motivo: 'indisponivel', mensagem: 'O CPF na nota do pedido feito não está disponível agora.', chamaEquipe: true });
    const cli = await this.clienteDaConversa(ctx);
    const f = await this.pedidoDaNota(ctx, cli);
    if (!f)
      return recusa(
        'sem_pedido',
        'Não há pedido em montagem nem pedido feito deste número nas últimas 12 horas: pergunte de qual pedido é a nota (ou anote o CPF quando ele montar o pedido).',
      );
    let r: CpfNaNota;
    try {
      const trocarANota = await this.trocaNotaCpfLigada(ctx.cfg.tenantId);
      r = await this.delivery.cpfNaNota(ctx.cfg.tenantId, f.id, {
        documento,
        trocarANota,
        passouDoTeto: trocarANota ? await this.passouDoTeto(ctx, 'trocasDeNota', f) : null,
        origem: 'robo',
      });
    } catch (e: any) {
      const code = (e?.getResponse?.() as any)?.code;
      if (code === 'DOCUMENTO_INVALIDO') return this.respostaDoCpf(ctx, textoDoDocumentoRecusado('invalido'), { ok: false, motivo: 'cpf', feito: 'o CPF não confere' });
      if (code === 'CNPJ_COM_LETRAS')
        return this.respostaDoCpf(ctx, textoDoDocumentoRecusado('cnpj_com_letras'), {
          ok: false,
          motivo: 'cpf',
          feito: 'o CNPJ dito tem letras e a nota fiscal ainda não sai com CNPJ com letras: pedido o CPF (sem acrescentar outro motivo)',
        });
      if (code === 'CANAL_SEM_ALTERACAO' || code === 'PEDIDO_CANCELADO')
        return this.naoMuda({ motivo: 'cpf', mensagem: `A nota do ${noPedido(f.numero)} não é por aqui: ${e?.message ?? ''}`.trim(), chamaEquipe: true });
      throw e;
    }
    r = { ...r, numero: f.numero }; // o número que o cliente conhece
    const resposta = await this.respostaDoCpf(
      ctx,
      textoDoCpfNoPedido(r),
      { ok: true, feito: `CPF na nota do ${noPedido(f.numero)}: ${r.situacao}${r.situacao === 'equipe' ? ` (${r.motivo})` : ''}` },
      textoDoLinkDaNota(r),
    );
    const caso = casoDoCpf(r, documento);
    if (caso && this.atendimento)
      await this.atendimento
        .abrirPeloRobo(ctx.cfg.tenantId, f.unidadeId ?? ctx.cfg.unidadeId ?? null, {
          tipo: 'outro',
          cliente: cli?.nome ?? undefined,
          telefone: ctx.conversa.telefone,
          pedidoId: f.id,
          pedidoNumero: f.numero ?? undefined,
          mensagem: caso.mensagem,
          resumo: { ...caso.resumo, humor: null },
          nivel: caso.nivel,
          nivelMotivo: 'CPF na nota pedido pelo cliente',
          naoCala: true,
        } as any)
        .catch((e: any) => this.logger.warn(`aviso do CPF na nota (pedido ${f.id}) não abriu: ${e?.message ?? e}`));
    return resposta;
  }

  /**
   * C14 — A FORMA DE PAGAR NA PORTA do pedido já feito (FP-1, FP-7 — `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo
   * dono em 01/12/2026: "é coisa que o atendente virtual resolve"). A IA manda a forma no formato das instruções ("cartão",
   * "dinheiro troco 100", "cartão 30 + dinheiro"); o Regem lê cada forma pela mesma regra do pedido em montagem, monta as partes
   * contra o que falta pagar (a conta da gravação — `pagamentoNaPorta`, V74), pergunta o troco da parte em dinheiro e manda a
   * conferência ("Pode alterar | Deixar como estava"). Não segura a cozinha (o valor não muda). Já na rua: grava e avisa o
   * entregador pelo app. O pedido já pago, o ajuste desligado e o servidor da loja antigo: a equipe (`motivoParaNaoMudar`).
   */
  private async formaDoPedidoFeito(ctx: Contexto, menu: any, dito: string) {
    if (!this.delivery)
      return this.naoMuda({ motivo: 'indisponivel', mensagem: 'A mudança do pedido não está disponível agora.', chamaEquipe: true });
    const f = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx));
    if (!f) return this.semPedidoFeito(ctx, await this.clienteDaConversa(ctx), 'mudar'); // o de outro canal: o motivo certo (ERR-1892)
    // O código de novo (ERR-2050): não muda nada no pedido — vale também com o ajuste desligado e no banco que não deixa cancelar.
    if (f.p.pixAguardando && soOPix(dito)) return this.pixDeNovo(ctx, f);
    if (f.p.pixDoAdicionalAberto && soOPix(dito)) {
      const deNovo = await this.pixDaMudancaDeNovo(ctx, f);
      if (deNovo) return deNovo;
    }
    const motivo = motivoParaNaoMudar(f.p, null, 'forma');
    if (motivo) return this.naoMuda(motivo);
    // Quem só retira pagando antes (mig 629) não troca o Pix que ainda espera pelo pagamento no balcão.
    if (f.p.tipo === 'retirada' && f.p.pixAguardando) {
      const naRetirada = await this.recusaDaRetirada(ctx, false);
      if (naRetirada) return this.naoMuda({ motivo: 'retirada_paga_antes', mensagem: naRetirada.message, chamaEquipe: false });
    }
    // P1b (FP-2, FP-7b): o Pix AGORA vale com o pedido na loja, "O robô cobra no Pix" ligado e o serviço do Pix do item novo.
    // P1b-2: o pedido que ainda espera o Pix dele não ganha outro — o código que já saiu vale.
    const semPix = f.p.pixAguardando
      ? {
          motivo: 'pix_esperando',
          mensagem: `O ${noPedido(f.p.numero)} já espera o Pix do valor inteiro (${reais(f.p.total)}): não dá para pagar só uma parte dele no Pix. As saídas: pagar esse Pix (observacao = "pix" manda o código de novo) ou passar tudo para a ${f.p.tipo === 'retirada' ? 'retirada' : 'entrega'}, em uma ou em duas formas (ex.: cartão e dinheiro).`,
          chamaEquipe: false,
        }
      : (motivoDoPixAgora(f.p) ?? (this.adicionalPix ? null : { motivo: 'pix_agora', mensagem: `O Pix agora do ${noPedido(f.p.numero)} é com a equipe da loja.`, chamaEquipe: true }));
    const lido = formaDitaNaPorta(menu, f.p.tipo === 'retirada' ? 'retirada' : 'entrega', dito, { comPix: !semPix });
    if (!lido.ok) {
      // Pediu o Pix e ele não vale agora: o motivo dele (na rua, desligado, outro Pix esperando).
      if (lido.motivo === 'pix' && semPix && /\bpix\b/i.test(dito)) return this.naoMuda(semPix);
      return recusa(lido.motivo === 'pix' ? 'pix_agora' : 'forma', lido.mensagem, { formas: lido.opcoes, ...(lido.motivo === 'pix' ? { chamaEquipe: true, opcoes: OPCOES_DE_AJUDA } : {}) });
    }
    const { atual: base, devido } = this.baseDaPorta(f);
    // Duas formas com o valor de uma só: a outra fica com o resto (o que falta pagar menos a dita).
    const partes = lido.partes.map((x) => ({ ...x }));
    if (partes.length === 2) {
      const dita = partes.find((x) => x.valor != null)!;
      const outra = partes.find((x) => x !== dita && x.valor == null);
      if (outra) outra.valor = Math.round(devido - Math.round(Number(dita.valor) * 100)) / 100;
    }
    if (partes.some((x) => x.valor != null && !(x.valor > 0)))
      return recusa('forma', `O que falta pagar no ${noPedido(f.p.numero)} é ${reais(devido / 100)}: a parte dita não pode passar disso. Pergunte de novo quanto vai em cada forma.`);
    // O Pix agora fica fora da porta (pré-pago ao cair); sem valor e sozinho, ele é tudo o que falta pagar.
    const pixParte = partes.find((x) => x.forma === 'pix');
    const porta = partes.filter((x) => x.forma !== 'pix');
    const pixCent = pixParte ? (pixParte.valor != null ? Math.round(pixParte.valor * 100) : devido) : 0;
    const conta = pagamentoNaPorta(
      base,
      porta.map((x) => ({ ...x, valor: partes.length > 1 ? x.valor : null, troco: null })),
      devido,
      { pixCent },
    );
    if (!conta.ok) return recusa('forma', textoDaRecusaDaForma(f.p.numero, conta.recusa.code, conta.recusa.message));
    const novas = conta.valores.pagamentos.filter((x: any) => !x.prepago);
    const op: OperacaoDoRobo = {
      tipo: 'forma',
      partes: novas.map((x: any) => ({ forma: x.forma, meio: x.meio, valor: x.valor })),
      de: conta.valores.mudanca.de,
      para: conta.valores.mudanca.para,
      maquininha: conta.valores.mudanca.maquininha,
      aReceber: devido / 100,
      ...(pixCent ? { pix: pixCent / 100 } : {}),
      // P1b-2 (FP-3): o Pix ainda não pago vira a porta (o "Pode alterar" cancela o Pix no banco e solta o pedido para a loja).
      ...(f.p.pixAguardando ? { doPix: true as const } : {}),
      // ERR-1460: na retirada não há entregador — os textos não dizem "o entregador leva a maquininha".
      ...(f.p.tipo === 'retirada' ? { retirada: true as const } : {}),
    };
    const m: MudancaDoRobo = {
      id: randomUUID(),
      pedidoId: f.p.id,
      numero: f.p.numero,
      op,
      ...(lido.troco !== undefined ? { trocoPara: lido.troco } : {}),
      via: (ctx.cfg.provedor ?? 'evolution') === 'cloud' ? 'cloud' : 'evolution',
      ...(f.p.status === 'despachado' ? { depoisQueSaiu: true } : {}),
      criadaEm: new Date().toISOString(),
    };
    return this.seguirForma(ctx, f, m, { nova: true });
  }

  /**
   * O PIX DO PEDIDO DE NOVO (ERR-2050, a noite de 26/12/2026: um cliente pediu o código três vezes e o pedido venceu): o pedido
   * ainda espera o pagamento → o MESMO código, pelo caminho da página do pedido (`pagarPedidoPublico`: a chave de idempotência é a
   * do pedido, nunca uma segunda cobrança). Com o prazo acabado, o código não vai: as saídas que ainda valem.
   */
  private async pixDeNovo(ctx: Contexto, f: { p: PedidoFeito; ped: any }) {
    const n = noPedido(f.p.numero);
    if (!f.p.pixValeAte) {
      const naPorta = !motivoParaNaoMudar(f.p, null, 'forma');
      return recusa(
        'pix_venceu',
        `O prazo do Pix do ${n} acabou (10 minutos) e o sistema vai cancelar o pedido sozinho. ${naPorta ? `Ofereça pagar na ${f.p.tipo === 'retirada' ? 'retirada' : 'entrega'}, que o pedido segue para a loja (acao = pedido_pagamento com a forma), ou refazer o pedido.` : 'Ofereça refazer o pedido.'}`,
      );
    }
    const pix = await this.mandarPixDoPedido(ctx, f.ped, f.p.pixValeAte);
    return { ok: true, feito: pix?.pixEnviado ? 'o código do Pix foi mandado de novo' : 'o Pix do pedido', numero: f.p.numero, ...(pix ?? {}), orientacao: pix?.orientacaoDoPix ?? null };
  }

  /**
   * O PIX DA MUDANÇA DE NOVO (31/12/2026): a cliente que não conseguia pagar no banco pediu o código três vezes, e cada pedido esperava
   * o anterior vencer. Com um Pix deste pedido aberto, vai o MESMO código — nunca uma segunda cobrança. Null = o aberto não é desta conversa.
   */
  private async pixDaMudancaDeNovo(ctx: Contexto, f: { p: PedidoFeito; ped: any }) {
    const m = lerMudanca((await this.carrinhoAberto(ctx))?.mudanca);
    if (!this.adicionalPix || !m || m.situacao !== 'pix' || m.pedidoId !== f.p.id) return null;
    const pix = await this.adicionalPix.abertoDaMudanca(ctx.cfg.tenantId, m.id);
    if (!pix) return null;
    const texto = `Aqui está o mesmo código do Pix de ${reais(pix.valor)} do ${noPedido(m.numero)} 👇\nVale até ${horaNoFuso(new Date(pix.expiraEm))}. Assim que o pagamento cair, eu te aviso aqui.`;
    const pausado = await estadoDaPausa(this.db, ctx.cfg.tenantId, ctx.conversa.telefone)
      .then((x) => x.pausado)
      .catch(() => false);
    if (!pausado)
      try {
        await this.adicionalPix.enviarCodigo(ctx.cfg.tenantId, ctx.conversa.telefone, m.via ?? 'cloud', texto, pix.copiaECola);
        return { ok: true, feito: 'o MESMO código do Pix foi mandado de novo', numero: f.p.numero, jaMandou: texto, orientacao: ORIENTACAO_JA_MANDOU };
      } catch (e: any) {
        this.logger.warn(`Pix de novo do pedido ${f.p.id}: a mensagem não saiu (o robô manda) — ${e?.message ?? e}`);
      }
    return {
      ok: true,
      feito: 'o MESMO código do Pix (a mensagem não saiu por aqui)',
      mensagemParaOCliente: `${texto}\n\n${pix.copiaECola}`,
      orientacao: 'Mande ao cliente o texto de mensagemParaOCliente exatamente como veio — o código Pix inteiro, sem mudar nada.',
    };
  }

  /**
   * A base da conta da porta: o pedido como está (o que falta pagar pelo saldo reconciliado) ou, no Pix ainda NÃO PAGO (P1b-2), o
   * pedido sem nada pago, contra o total inteiro — a MESMA base de `CardapioService.trocarPixPelaEntrega` (V74): lá a conferência
   * e a gravação saem da mesma conta.
   */
  private baseDaPorta(f: { p: PedidoFeito; ped: any }): { atual: any; devido: number } {
    if (f.p.pixAguardando)
      return {
        atual: { total: f.ped.total, pagamentos: [], pago: false, pagoOnline: false, statusPagamento: 'na_entrega', formaPagamento: 'pix', trocoPara: null },
        devido: paraCentavos(Number(f.ped.total ?? 0)),
      };
    return { atual: f.ped, devido: centavosDevidosNaPorta(f.ped.total, f.ped.pagamentos, f.ped) };
  }

  /**
   * A forma depois de cada passo: a parte em dinheiro sem o troco dito → a pergunta do troco; senão a conferência, com os textos
   * pela MESMA conta da gravação (a parte em dinheiro com a nota). Grava a mudança da conversa e manda ao cliente.
   */
  private async seguirForma(ctx: Contexto, f: { p: PedidoFeito; ped: any }, m: MudancaDoRobo, o: { nova?: boolean; naoCobre?: number | null } = {}) {
    const op = m.op;
    if (op.tipo !== 'forma') return recusa('sem_mudanca', 'Não há mudança de forma de pagamento aberta.');
    const dinheiro = parteEmDinheiro(op);
    const { atual: base, devido } = this.baseDaPorta(f);
    let texto: string;
    let opcoes: string[];
    let novo: MudancaDoRobo;
    let proximo: Falta;
    if (dinheiro && m.trocoPara === undefined) {
      texto = textoDaPerguntaDoTrocoDaForma(m.numero, op, f.p.total, { naoCobre: o.naoCobre ?? null });
      opcoes = opcoesDoTroco(dinheiro.valor);
      novo = { ...m, aguardaTroco: true, conferida: false };
      proximo = {
        campo: 'troco_da_mudanca',
        pergunta:
          'A PERGUNTA DO TROCO JÁ FOI ENVIADA ao cliente pelo Regem, com os botões. Não repita a pergunta nem ponha OPCOES: não escreva nada sobre ela (a sua resposta pode ficar vazia).',
        opcoes,
        comoResponder: 'mexer_no_pedido com acao = troco_da_mudanca e observacao = o valor (ex.: 100) ou "não preciso"',
      };
    } else {
      // A conta com a nota: o texto "para" leva o troco; a recusa (a nota não cobre a parte) pergunta de novo.
      const conta = pagamentoNaPorta(
        base,
        op.partes.map((x) => ({ ...x, valor: op.partes.length > 1 ? x.valor : null, troco: x.meio === 'dinheiro' ? (m.trocoPara ?? null) : null })),
        devido,
        { pixCent: Math.round(Number(op.pix ?? 0) * 100) },
      );
      if (!conta.ok && conta.recusa.code === 'TROCO_INSUFICIENTE')
        return this.seguirForma(ctx, f, { ...m, trocoPara: undefined }, { ...o, naoCobre: m.trocoPara ?? null });
      if (!conta.ok) return this.naoMuda({ motivo: 'nao_mudou', mensagem: textoDaRecusaDaForma(m.numero, conta.recusa.code, conta.recusa.message), chamaEquipe: true });
      // ERR-1460: "Cartão" gravado cru e "Cartão (maquininha)" são o mesmo pagamento — nada a conferir.
      if (conta.igual || conta.mesmoSentido) {
        await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
        return recusa('igual', `O ${noPedido(m.numero)} já está assim (${conta.valores.mudanca.para}): nada a mudar.`);
      }
      const opConferida: OperacaoDoRobo = { ...op, de: conta.valores.mudanca.de, para: conta.valores.mudanca.para };
      texto = textoDaConferenciaDaForma(m.numero, opConferida, f.p.total, { naRua: !!m.depoisQueSaiu });
      // P1b: com o Pix agora, o botão é "Mandar o Pix" (o código sai depois, como no item novo).
      const comPix = Number(op.pix) > 0;
      opcoes = comPix ? OPCOES_DA_CONFERENCIA_PELO_PIX : [OPCAO_PODE_ALTERAR, OPCAO_DEIXAR];
      novo = { ...m, op: opConferida, aguardaTroco: false, conferida: true };
      proximo = {
        campo: 'confirmar_mudanca',
        pergunta:
          'A CONFERÊNCIA DA MUDANÇA JÁ FOI ENVIADA ao cliente pelo Regem, com os botões. Não repita a mudança nem ponha OPCOES: não escreva nada sobre ela (a sua resposta pode ficar vazia).',
        opcoes,
        comoResponder: comPix
          ? '"Mandar o Pix": mexer_no_pedido com acao = confirmar_mudanca (o Regem manda o código); "Deixar como estava": acao = desistir_da_mudanca.'
          : '"Pode alterar": mexer_no_pedido com acao = confirmar_mudanca; "Deixar como estava": acao = desistir_da_mudanca.',
      };
    }
    const gravou = await this.gravarMudanca(ctx, novo, (atual) =>
      o.nova ? !(atual?.situacao === 'pedida' && !atual.avisada) : !!atual && atual.id === m.id && !atual.situacao,
    );
    if (!gravou)
      return this.naoMuda(
        o.nova
          ? { motivo: 'uma_por_vez', mensagem: `A mudança anterior do ${noPedido(m.numero)} ainda está com a loja: a confirmação chega aqui em instantes.`, chamaEquipe: false }
          : { motivo: 'mudanca_mudou', mensagem: 'A mudança mudou enquanto o cliente respondia: pergunte de novo o que ele quer mudar.', chamaEquipe: false },
      );
    // TR-9 (31/12/2026): com o Pix agora no meio, o pedido espera na loja desde já — a trava leva até um minuto e meio para chegar ao
    // KDS, e a cliente que pagou 24 segundos depois do "Despachar" recebeu o dinheiro de volta e pagou na porta. O cartão e o dinheiro
    // continuam sem segurar nada (o entregador recebe do mesmo jeito).
    if (Number(op.pix) > 0 && !op.doPix && !m.depoisQueSaiu) texto += await this.travarPedido(ctx, f, novo);
    texto = comAbertura(ctx.abertura, texto);
    const enviado = await this.enviarAoCliente(ctx, texto, opcoes);
    const feito = novo.aguardaTroco ? 'pergunta do troco da forma de pagamento enviada' : 'conferência da forma de pagamento enviada';
    return enviado
      ? { ok: true, feito, proximo, jaMandou: texto }
      : {
          ok: true,
          feito: `${feito.replace(' enviada', '')} pronta (não saiu por aqui)`,
          proximo: { ...proximo, pergunta: `Mande ao cliente o texto de mensagemParaOCliente exatamente como veio, terminando com OPCOES: ${opcoes.join(' | ')}` },
          mensagemParaOCliente: texto,
        };
  }

  /**
   * A ENTREGA QUE VIRA RETIRADA (C9 — protótipo `mockups/regem-retirada-entrega.html`, aprovado pelo dono em 30/11/2026): sem
   * endereço, a conferência vai direto ("🛵 Entrega → 🏪 Retirada na loja", sem a taxa de entrega, o total novo), com a cozinha
   * segurando o pedido (mig 517) e o mesmo "Pode alterar" das outras mudanças. Pago com taxa (RE-3), agendado, uma vez por
   * pedido e o servidor da loja antigo: a equipe (`motivoParaNaoMudar`, 'tipo').
   */
  private async virarRetirada(ctx: Contexto, menu: any) {
    if (!this.delivery)
      return this.naoMuda({ motivo: 'indisponivel', mensagem: 'A mudança do pedido não está disponível agora.', chamaEquipe: true });
    const f = await this.pedidoFeitoDaConversa(ctx, await this.clienteDaConversa(ctx));
    if (!f) return this.semPedidoFeito(ctx, await this.clienteDaConversa(ctx), 'mudar'); // o de outro canal: o motivo certo (ERR-1892)
    if (f.p.tipo === 'retirada') return recusa('ja_e_retirada', `O ${noPedido(f.p.numero)} já é para retirar na loja.`);
    const motivo = motivoParaNaoMudar(f.p, null, 'tipo');
    if (motivo) return this.naoMuda(motivo);
    // Quem não busca os pedidos (migs 629 e 630): não vira retirada. Na loja que ligou o ajuste, o que já está pago vira.
    const naRetirada = await this.recusaDaRetirada(ctx, f.p.quitado);
    if (naRetirada)
      return this.naoMuda({ motivo: 'retirada_bloqueada', mensagem: `${naRetirada.message} O ${noPedido(f.p.numero)} continua para entregar.`, chamaEquipe: false });
    const enderecoDaLoja = String(menu?.loja?.endereco?.texto ?? '').trim() || null;
    const m: MudancaDoRobo = {
      id: randomUUID(),
      pedidoId: f.p.id,
      numero: f.p.numero,
      op: { tipo: 'retirada', de: f.p.endereco, taxaAntes: f.p.taxaEntrega, enderecoDaLoja },
      via: (ctx.cfg.provedor ?? 'evolution') === 'cloud' ? 'cloud' : 'evolution',
      criadaEm: new Date().toISOString(),
    };
    return this.seguirMudanca(ctx, f, m, { nova: true });
  }

  /**
   * O endereço novo da mudança (o `definir_entrega` com a mudança de endereço aberta): conferido pela MESMA regra do
   * pedido (`enderecoConferido` — o bairro da lista ou a distância); sem o complemento ou ponto de referência, pergunta
   * antes da conferência (como no pedido). A taxa é a da área nova pela conta do cardápio (`taxaDeEntrega`, com o frete
   * grátis acima de X) — a que o cliente confere e a que se grava (V74). Fora da área ou virar retirada: a equipe.
   */
  private async enderecoDaMudanca(ctx: Contexto, menu: any, dto: any, m: MudancaDoRobo, jaEsperou = false) {
    const cli = await this.clienteDaConversa(ctx);
    const f = await this.pedidoFeitoDaConversa(ctx, cli);
    if (!f || f.p.id !== m.pedidoId) {
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
      return this.naoMuda({ motivo: 'sem_pedido_feito', mensagem: `O ${noPedido(m.numero)} não está mais em andamento.`, chamaEquipe: true });
    }
    // C9: a retirada que vira entrega (o mesmo caminho do endereço). O pedido que deixou de ser retirada no meio (outra
    // mudança): esta não vale mais.
    const virarEntrega = m.op.tipo === 'endereco' && m.op.virarEntrega === true;
    if (virarEntrega && f.p.tipo !== 'retirada') {
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
      return this.naoMuda({ motivo: 'mudanca_mudou', mensagem: `O ${noPedido(m.numero)} já não é de retirada: pergunte de novo o que o cliente quer.`, chamaEquipe: false });
    }
    // O pedido já saiu (quando o cliente pediu, ou enquanto ele dizia o endereço): o caso urgente para a equipe.
    if (!virarEntrega && (m.depoisQueSaiu || f.p.status === 'despachado')) return this.enderecoDepoisQueSaiu(ctx, menu, dto, m, f, cli);
    const motivo = motivoParaNaoMudar(f.p, null, virarEntrega ? 'tipo' : 'endereco');
    // O pedido ainda entrando: o endereço é conferido agora, e a espera vem com ele pronto (abaixo).
    const entrando = !jaEsperou && MOTIVOS_DE_QUEM_ENTRA.includes(motivo?.motivo ?? '');
    if (motivo && !entrando) {
      await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
      return this.naoMuda(motivo);
    }
    if (/retir|buscar|balcao|pegar/.test(normalizar(dto?.tipo))) {
      // C9: o cliente desistiu da entrega no meio — o pedido continua para retirar (nada mudou).
      if (virarEntrega) {
        await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
        await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada');
        return { ok: true, feito: `o ${noPedido(m.numero)} continua para retirar na loja (nada mudou)`, orientacao: 'Diga que o pedido continua para retirar na loja.' };
      }
      // A entrega que vira retirada é outra ação (C9): pedido_virar_retirada.
      return recusa('virar_retirada', `Para o ${noPedido(m.numero)} virar retirada, use acao = pedido_virar_retirada (sem endereço).`);
    }
    const { oferecidos, abertos } = this.tipos(menu);
    const antes = m.enderecoParcial ? { tipo: 'entrega', ...m.enderecoParcial, enderecoId: null } : null;
    const conferido = await this.enderecoConferido(ctx, menu, dto, antes, cli, oferecidos, abertos);
    if (conferido.ok === false) {
      // Fora da área: a equipe decide (decisão 8) — o resto (falta o número, o bairro parecido) o robô pergunta.
      if (conferido.motivo === 'fora_da_area')
        return this.naoMuda({
          motivo: 'fora_da_area',
          // C9 (RE-4): fora da área, a retirada segue como estava — e a equipe, se o cliente quiser.
          mensagem: virarEntrega
            ? `O endereço fica fora da nossa área de entrega: o ${noPedido(m.numero)} continua para retirar aqui na loja. Se quiser, alguém da equipe vê uma solução.`
            : `O endereço novo fica fora da nossa área de entrega: para o ${noPedido(m.numero)}, alguém da equipe confere com você.`,
          chamaEquipe: true,
        });
      return conferido;
    }
    const e = conferido.e;
    const novo: EnderecoNovo = {
      rua: e.rua || null,
      numero: e.numero || null,
      bairro: e.bairro ?? null,
      bairroId: e.bairroId ?? null,
      referencia: referenciaParaOPedido(e.referencia) ?? null,
      lat: e.lat ?? null,
      lng: e.lng ?? null,
    };
    if (!e.referencia) {
      await this.gravarMudanca(ctx, { ...m, enderecoParcial: novo }, (a) => a?.id === m.id && !a.situacao);
      return {
        ok: true,
        feito: `endereço novo anotado (${enderecoCurto(novo)}): falta o complemento ou ponto de referência`,
        proximo: {
          campo: 'referencia_da_mudanca',
          pergunta: 'Pergunte o complemento ou ponto de referência do endereço novo (apto, bloco, casa, perto de quê).',
          opcoes: ['Sem referência'],
          comoResponder: 'definir_entrega com referencia = o texto (ou "sem referência")',
        },
      };
    }
    if (entrando) {
      const ainda = await this.esperarOPedidoEntrar(ctx);
      if (!ainda) return this.enderecoDaMudanca(ctx, menu, dto, m, true); // entrou: a conferência de sempre
      return this.anotarAMudanca(ctx, ainda, {
        ferramenta: 'definir_entrega',
        dto: { referencia: e.referencia },
        sobre: virarEntrega ? 'tipo' : 'endereco',
        quer: `${virarEntrega ? 'receber em casa, em' : 'entregar em'} ${enderecoCurto(novo)}`,
        aberta: { ...m, enderecoParcial: novo },
      });
    }
    await this.tirarAAnotada(ctx, 'definir_entrega');
    // A taxa da área nova pela conta do cardápio, sobre os itens do pedido (o frete grátis acima de X vale igual); o frete
    // grátis que o pedido ganhou (cupom ou valor mínimo — a linha "frete" dos descontos) continua valendo no endereço novo.
    const subtotal = r2(Number(f.ped.valorBruto ?? Number(f.ped.total ?? 0) - Number(f.ped.taxaEntrega ?? 0)));
    const t = await this.cardapio.taxaDeEntrega(
      ctx.cfg,
      { bairroId: novo.bairroId ?? undefined, rua: novo.rua ?? undefined, numero: novo.numero ?? undefined, bairro: novo.bairro ?? undefined, lat: novo.lat ?? undefined, lng: novo.lng ?? undefined },
      subtotal,
    );
    const freteGratisNoPedido = Array.isArray(f.ped.descontos) && f.ped.descontos.some((d: any) => d?.origem === 'frete');
    const op: OperacaoDoRobo = {
      tipo: 'endereco',
      de: f.p.endereco,
      // A rua fora do mapa e a área pelo bairro: o pedido mudado leva a mesma marca do pedido novo — "(conferir o
      // endereço)" no bairro (a revisão de 22/12). O `enderecoParcial` acima fica sem a marca: ele volta à busca do mapa.
      para: t.peloBairro ? { ...novo, bairro: marcaDoBairro(t.peloBairro.nome) } : novo,
      taxaAntes: f.p.taxaEntrega,
      taxaNova: freteGratisNoPedido ? 0 : r2(t.taxa),
      ...(virarEntrega ? { virarEntrega: true } : {}),
    };
    return this.seguirMudanca(ctx, f, { ...m, op, aguardaEndereco: false, enderecoParcial: null });
  }

  /**
   * O endereço novo do pedido que JÁ SAIU (PR 3b-2, decisão 8 — "após é necessário atendimento para alertar entregador e
   * avaliar a distância dos endereços"): o robô NÃO muda. Confere o endereço pela mesma regra do pedido (fora da área
   * também vai — a equipe decide), abre o caso URGENTE em Atendimento com o endereço do pedido, o novo, a taxa da área
   * nova, o pagamento e o entregador (`detalhe.endereco`) e diz ao cliente que a equipe avisa o entregador e confere a
   * distância. A distância entre os dois endereços é medida depois (não segura a resposta) e entra no caso. Sem a
   * pergunta da referência: o que o cliente disse basta para a equipe.
   */
  private async enderecoDepoisQueSaiu(ctx: Contexto, menu: any, dto: any, m: MudancaDoRobo, f: { p: PedidoFeito; ped: any }, cli: ClienteDaConversa) {
    const fim = async () => {
      const r = await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
      await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'descartada'); // o pedido já saiu: nenhuma trava segura (mig 517)
      return r;
    };
    const nao = motivoDoEnderecoDepoisQueSaiu(f.p);
    if (nao) {
      await fim();
      return this.naoMuda(nao);
    }
    if (!this.atendimento) {
      await fim();
      return this.naoMuda({ motivo: 'indisponivel', mensagem: `O ${noPedido(f.p.numero)} já saiu para a entrega: a mudança precisa de alguém da equipe.`, chamaEquipe: true });
    }
    const { oferecidos, abertos } = this.tipos(menu);
    const antes = m.enderecoParcial ? { tipo: 'entrega', ...m.enderecoParcial, enderecoId: null } : null;
    const conferido = await this.enderecoConferido(ctx, menu, dto, antes, cli, oferecidos, abertos, { aceitaForaDaArea: true });
    if (conferido.ok === false) return conferido; // falta a rua, o número ou o bairro: o robô pergunta
    const e = conferido.e;
    const novo: EnderecoNovo = {
      rua: e.rua || null,
      numero: e.numero || null,
      bairro: e.bairro ?? null,
      bairroId: e.bairroId ?? null,
      referencia: referenciaParaOPedido(e.referencia) ?? null,
      lat: e.lat ?? null,
      lng: e.lng ?? null,
    };
    // A taxa da área nova pela conta do cardápio (a mesma da mudança em produção); fora da área, nenhuma.
    let taxaNova: number | null = null;
    if (!conferido.foraDaArea) {
      const subtotal = r2(Number(f.ped.valorBruto ?? Number(f.ped.total ?? 0) - Number(f.ped.taxaEntrega ?? 0)));
      const t = await this.cardapio.taxaDeEntrega(
        ctx.cfg,
        { bairroId: novo.bairroId ?? undefined, rua: novo.rua ?? undefined, numero: novo.numero ?? undefined, bairro: novo.bairro ?? undefined, lat: novo.lat ?? undefined, lng: novo.lng ?? undefined },
        subtotal,
      );
      const freteGratisNoPedido = Array.isArray(f.ped.descontos) && f.ped.descontos.some((d: any) => d?.origem === 'frete');
      taxaNova = freteGratisNoPedido ? 0 : r2(t.taxa);
    }
    const ped = f.ped;
    // A rua fora do mapa e a área pelo bairro: o caso leva o bairro com a marca "(conferir o endereço)", como o pedido novo
    // (a revisão de 22/12) — a busca da taxa acima usou o bairro sem ela.
    const para: EnderecoNovo = conferido.peloBairro ? { ...novo, bairro: marcaDoBairro(conferido.peloBairro) } : novo;
    // As contas pela MESMA função da gravação (V74): o que o entregador recebe hoje e com a taxa da área nova (ou por que
    // a nova não dá — o troco não cobre, pago pelo link). A gaveta só oferece o que a gravação aceita.
    const comATaxa = (taxa: number) =>
      contaDaMudanca(ped, { tipo: 'endereco', de: f.p.endereco, para, taxaAntes: f.p.taxaEntrega, taxaNova: taxa });
    const hoje = comATaxa(f.p.taxaEntrega);
    const nova = taxaNova == null ? null : comATaxa(taxaNova);
    const endereco: EnderecoDoCaso = {
      pedidoId: f.p.id,
      numero: f.p.numero,
      de: f.p.endereco,
      para,
      taxaAntes: f.p.taxaEntrega,
      taxaNova,
      total: f.p.total,
      aReceber: hoje.ok ? hoje.aReceber : f.p.total,
      comANova: nova == null ? null : nova.ok ? { total: nova.total, aReceber: nova.aReceber } : { recusa: nova.message },
      pagoAntes: f.p.pagoAntes,
      formaPagamento: ped.formaPagamento ?? null,
      trocoPara: f.p.trocoPara,
      entregador:
        ped.entregadorNome || ped.entregadorTelefone
          ? {
              nome: ped.entregadorNome ?? null,
              telefone: ped.entregadorTelefone ?? null,
              saiuEm: ped.despachadoEm ? new Date(ped.despachadoEm).toISOString() : null,
            }
          : null,
      via: m.via ?? null,
      em: new Date().toISOString(),
    };
    const resumo = resumoDoCasoDoEndereco(endereco);
    // A conversa já estava com a equipe ANTES deste caso (pausada)? Então o robô não fala — quem fala é a equipe.
    const comAEquipeAntes = await estadoDaPausa(this.db, ctx.cfg.tenantId, ctx.conversa.telefone)
      .then((x) => x.pausado)
      .catch(() => false);
    // O caso ANTES da mensagem: o "Já chamei" só sai com o caso aberto (ou somado ao que o cliente já tinha aberto).
    const caso = await this.atendimento.abrirPeloRobo(ctx.cfg.tenantId, ped.unidadeId ?? ctx.cfg.unidadeId ?? null, {
      tipo: 'mudanca',
      prioridade: 'urgente',
      cliente: cli?.nome ?? ped.clienteNome ?? undefined,
      telefone: ctx.conversa.telefone,
      pedidoNumero: f.p.numero ?? undefined,
      pedidoId: f.p.id,
      mensagem: `Motivo: ${resumo.motivo}\nQuer: ${resumo.quer}\nJá fiz: ${resumo.jaFez}`,
      resumo: { ...resumo, humor: null },
      endereco,
    });
    await fim();
    void this.medirDistanciaDoCaso(ctx.cfg, String(caso.id), endereco);
    const texto = textoAoClienteDepoisQueSaiu(f.p.numero);
    const feito = `o ${noPedido(f.p.numero)} já saiu: caso urgente aberto para a equipe avisar o entregador (endereço novo: ${enderecoEmUmaLinha(novo)})`;
    const proximo = {
      campo: 'equipe_chamada',
      pergunta:
        'A MENSAGEM AO CLIENTE JÁ FOI ENVIADA pelo Regem ("já chamei a equipe"). Não repita nem prometa a mudança: responda só algo curto, como "Só um instante 🙏".',
    };
    // O caso que o Regem acabou de abrir cala o robô neste número (robo-pausa.ts): o aviso de que a equipe foi chamada é a
    // última fala do robô e sai assim mesmo (como a resposta logo depois de abrir o chamado — `avisoDoChamadoLiberado`).
    return !comAEquipeAntes && (await this.enviarResumo(ctx, texto))
      ? { ok: true, feito, proximo }
      : {
          ok: true,
          feito: `${feito} (a mensagem não saiu por aqui)`,
          proximo: { ...proximo, pergunta: 'Mande ao cliente o texto de mensagemParaOCliente exatamente como veio.' },
          mensagemParaOCliente: texto,
        };
  }

  /**
   * A distância entre o endereço do pedido e o novo, medida DEPOIS de abrir o caso (o geocodificador e o OSRM levam
   * segundos — o cliente não espera por eles) e anotada no caso. Nunca rejeita (é chamada com `void` — V3): sem medir,
   * o caso fica com "não deu para medir".
   */
  private async medirDistanciaDoCaso(cfg: any, chamadoId: string, e: EnderecoDoCaso): Promise<void> {
    try {
      const d = await this.cardapio.distanciaEntreEnderecos(cfg, e.pedidoId, e.de, e.para);
      await this.atendimento?.anotarDistanciaDoEndereco(cfg.tenantId, chamadoId, d);
    } catch (err: any) {
      this.logger.warn(`distância do caso ${chamadoId}: não medida — ${err?.message ?? err}`);
    }
  }

  /** A mudança de endereço aberta ainda sem o endereço novo: o robô pede o endereço (nada sai ao cliente pelo Regem). */
  private faltaOEndereco(m: MudancaDoRobo) {
    return {
      ...recusa('falta_endereco', `Falta o endereço novo do ${noPedido(m.numero)}: peça ao cliente e mande em definir_entrega.`),
      proximo: {
        campo: 'endereco_da_mudanca',
        pergunta: `Peça o endereço novo do ${noPedido(m.numero)} (rua, número e bairro) e o complemento ou ponto de referência.`,
        comoResponder: 'definir_entrega com rua, numero, bairro e referencia (ou "sem referência")',
      },
    };
  }

  /** "Deixar como estava": a mudança em conferência sai; o pedido fica como estava. */
  private async desistirDaMudanca(ctx: Contexto) {
    const m = lerMudanca((await this.carrinhoAberto(ctx))?.mudanca);
    // A que estava anotada, esperando o pedido entrar (ERR-2107): sai também — a conferência não chega depois da desistência.
    const anotada = await this.tirarAAnotada(ctx);
    if (anotada && (!m || m.situacao)) return { ok: true, feito: `mudança desfeita (${anotada.quer}): o ${noPedido(anotada.numero)} continua como estava` };
    // Desistiu com o código na mão (31/12/2026): o Pix fecha agora e o pedido segue, em vez de esperar o código vencer.
    if (m?.situacao === 'pix' && this.adicionalPix) {
      const fim = await this.adicionalPix.fechar(ctx.cfg.tenantId, m.id, 'o cliente desistiu do Pix');
      if (fim === 'pago')
        return {
          ok: true,
          feito: `o Pix do ${noPedido(m.numero)} já tinha caído: a mudança vale`,
          orientacao: 'Diga que o Pix já caiu, por isso a mudança vale, e que a confirmação chega aqui. Se ele quer o dinheiro de volta, chame a equipe.',
        };
      if (fim === 'fechado') {
        await this.gravarMudanca(ctx, null, (a) => a?.id === m.id);
        await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'desistiu');
        return { ok: true, feito: `o Pix foi cancelado (não dá mais para pagar por ele): o ${noPedido(m.numero)} continua como estava` };
      }
    }
    if (!m || m.situacao) return { ok: true, feito: 'não havia mudança esperando: o pedido continua como estava' };
    await this.gravarMudanca(ctx, null, (a) => a?.id === m.id && !a.situacao);
    // "Deixar como estava": a cozinha segue (mig 517).
    await this.fimDaTrava(ctx.cfg.tenantId, m.id, 'desistiu');
    return { ok: true, feito: `mudança desfeita: o ${noPedido(m.numero)} continua como estava` };
  }

  /**
   * A DECISÃO DA LOJA chega ao cliente (rotina da nuvem — `AvisoDaMudancaProcessor`): a mudança pedida ao servidor da loja
   * que voltou "aplicada" ou "recusada" pelo sincronismo, ou que passou da validade sem resposta ("vencida" — o Regem já
   * chama a equipe, tipo "mudança"). Uma vez só por mudança: "avisada" é gravado ANTES do envio, numa troca condicional
   * (duas réplicas da API nunca mandam duas vezes — V24/V42). Até 50 por volta, todas as lojas numa consulta (set-based).
   */
  async avisarDecisoesDasMudancas(): Promise<number> {
    const r: any = await this.db.execute(sql`
      select c.id as carrinho_id, c.tenant_id, c.telefone, c.cliente_nome, c.mudanca,
             a.situacao, a.depois, a.unidade_id, (a.pedido ->> 'devolverNoPix') as devolver_no_pix
        from robo_carrinho c
        join pedido_alteracao a
          on a.tenant_id = c.tenant_id
         and a.id = (case when c.mudanca->>'id' ~ '^[0-9a-fA-F-]{36}$' then (c.mudanca->>'id')::uuid end)
       where c.mudanca->>'situacao' = 'pedida'
         and coalesce(c.mudanca->>'avisada', 'false') <> 'true'
         and (a.situacao <> 'pedida'
              or (a.created_at < now() - make_interval(mins => ${VALIDADE_DA_PEDIDA_MIN + RoboPedidoService.MARGEM_DA_DECISAO_MIN})
                  -- O servidor da loja já executou: a decisão está subindo pelo sincronismo — espera por ela (a noite de 23/12).
                  and (a.created_at < now() - make_interval(mins => ${ESPERA_DA_DECISAO_EXECUTADA_MIN})
                       or not ${sqlServidorExecutouAPedida(sql`a.tenant_id`, sql`a.id`)})))
       order by a.created_at
       limit 50`);
    let n = 0;
    for (const x of linhasDe(r)) {
      try {
        const m = lerMudanca(x.mudanca);
        if (!m) continue;
        const situacao = x.situacao === 'aplicada' ? 'aplicada' : x.situacao === 'recusada' ? 'recusada' : 'vencida';
        const marcou = linhasDe(
          await this.db.execute(sql`
            update robo_carrinho set mudanca = mudanca || '{"avisada": true}'::jsonb
             where id = ${x.carrinho_id}::uuid and mudanca->>'id' = ${m.id} and coalesce(mudanca->>'avisada', 'false') <> 'true'
            returning id`),
        );
        if (!marcou.length) continue; // outra volta (ou réplica) já avisou
        const tenantId = String(x.tenant_id);
        // A loja decidiu (ou não respondeu): a trava do pedido acaba (mig 517).
        await this.fimDaTrava(tenantId, m.id, situacao === 'aplicada' ? 'confirmada' : situacao === 'recusada' ? 'descartada' : 'vencida');
        if (situacao === 'vencida') await this.chamarEquipeDaMudanca(tenantId, x, m);
        const depois = x.depois ?? {};
        // FIN-R14-06: a forma nova com o pedido NA RUA — o recado ao entregador só agora, com a forma APLICADA pela loja (a
        // marca "avisada" acima, gravada antes, faz sair uma vez só); recusada ou vencida, nenhum recado.
        const recado = situacao === 'aplicada' && m.op.tipo === 'forma' && m.depoisQueSaiu ? await this.recadoDaFormaAoEntregador(tenantId, m) : null;
        // Mig 557: a mudança aplicada com devolução no Pix — o valor que a LOJA gravou (`depois.devolucaoPix`), senão o que o cliente
        // conferiu (`pedido.devolverNoPix`); a devolução entra na fila da nuvem quando a aplicada sobe ("peço ao banco", EP-5).
        const devolveCent =
          situacao === 'aplicada'
            ? Math.round(Number(depois?.devolucaoPix?.valor ?? x.devolver_no_pix ?? 0) * 100)
            : 0;
        const texto =
          devolveCent > 0
            ? textoDaDevolucaoConfirmadaPelaLoja(m.numero, devolveCent, {
                oQueSai: oQueSaiDaMudanca(m.op),
                totalCent: depois.total != null && Number.isFinite(Number(depois.total)) ? Math.round(Number(depois.total) * 100) : null,
              })
            : m.op.tipo === 'forma' && situacao === 'aplicada'
            ? textoDoFeitoDaForma(m.numero, m.op, { confirmou: true, recado })
            : comAPerguntaDaForma(
                textoDaDecisao(m.numero, situacao, {
                  total: depois.total != null ? Number(depois.total) : null,
                  troco: depois.trocoPara != null && Number(depois.trocoPara) > 0 ? Number(depois.trocoPara) : null,
                  endereco: m.op.tipo === 'endereco' ? m.op.para : null,
                  op: m.op, // C9: a troca de tipo confirmada diz o tipo novo
                }),
                situacao === 'aplicada' && m.op.tipo !== 'obs' && m.perguntaAForma, // o pedido que tinha saído sem custo
                depois.total,
              );
        await this.enviarDaRotina(tenantId, String(x.telefone), texto, situacao === 'recusada' ? OPCOES_DE_AJUDA : null, m.via ?? null);
        if (recado === 'nao_foi') await this.casoDoRecadoDaForma(tenantId, x.unidade_id ?? null, String(x.telefone), m);
        n++;
      } catch (e: any) {
        this.logger.warn(`aviso da decisão da mudança (carrinho ${x?.carrinho_id}): não saiu — ${e?.message ?? e}`);
      }
    }
    return n;
  }

  /**
   * O FIM DA TRAVA SEM CONVERSA ABERTA (mig 517; rotina da nuvem — `AvisoDaMudancaProcessor`):
   * - TR-5, VENCIDA: a trava ativa passou do prazo sem resposta (sem Pix do item — o Pix vencido tem a rotina e o aviso
   *   dele; sem alteração pedida — a decisão da loja tem a dela): encerra como "vencida", tira a mudança da conversa e diz
   *   ao cliente que o pedido segue como estava.
   * - TR-4, LIBERADA: a loja usou "Liberar o pedido" (aqui ou no servidor da loja, que sobe): tira a mudança da conversa,
   *   cancela o Pix aberto do item e avisa o cliente.
   * Uma vez só por trava: a mudança sai da conversa por gravação condicional ANTES do envio (duas réplicas nunca mandam
   * duas vezes). Até 50 de cada por volta, todas as lojas numa consulta (set-based). Devolve quantos avisos saíram.
   */
  async avisarFimDasTravas(): Promise<number> {
    if (!this.travas) return 0;
    let n = 0;
    const vencidas = linhasDe(
      await this.db.execute(sql`
        select t.id, t.tenant_id from pedido_trava t
         where t.situacao = 'ativa' and t.ate < clock_timestamp()
           and not exists (select 1 from pedido_adicional_pix x where x.id = t.id)
           and not exists (select 1 from pedido_alteracao a where a.tenant_id = t.tenant_id and a.id = t.id)
         order by t.ate
         limit 50`),
    );
    for (const v of vencidas) {
      try {
        const fim = await this.travas.encerrar(String(v.tenant_id), String(v.id), 'vencida');
        if (!fim) continue; // outra volta (ou réplica) já encerrou
        const c = await this.tirarMudancaDaConversa(String(v.tenant_id), String(v.id), ['']);
        if (!c) continue; // a conversa já não espera esta mudança (desistiu, outra mudança): nada a dizer
        await this.enviarDaRotina(String(v.tenant_id), c.telefone, textoDaTravaVencida(c.m.numero ?? null, ehPagarNoPix(c.m)), null, c.m.via ?? null);
        n++;
      } catch (e: any) {
        this.logger.warn(`fim da trava vencida ${v?.id}: ${e?.message ?? e}`);
      }
    }
    const liberadas = linhasDe(
      await this.db.execute(sql`
        select t.id, t.tenant_id from pedido_trava t
         where t.situacao = 'liberada' and t.encerrada_em > now() - interval '1 day'
           and exists (select 1 from robo_carrinho c
                        where c.tenant_id = t.tenant_id and c.mudanca->>'id' = t.id::text
                          and coalesce(c.mudanca->>'situacao', '') in ('', 'pix'))
         order by t.encerrada_em
         limit 50`),
    );
    for (const l of liberadas) {
      try {
        const tenantId = String(l.tenant_id);
        // O Pix aberto: fecha AQUI (aguardando → expirado) antes de tirar a mudança — pago no meio do caminho, a mudança entra (ou o
        // valor volta) pela rotina do Pix, e este aviso não sai.
        const fim = this.adicionalPix ? await this.adicionalPix.fechar(tenantId, String(l.id), 'a loja liberou o pedido') : 'nada';
        const c = await this.tirarMudancaDaConversa(tenantId, String(l.id), fim === 'fechado' ? ['pix'] : ['']);
        if (!c) continue;
        await this.enviarDaRotina(tenantId, c.telefone, textoDoPedidoLiberado(c.m.numero ?? null, fim === 'fechado', ehPagarNoPix(c.m)), null, c.m.via ?? null);
        n++;
      } catch (e: any) {
        this.logger.warn(`aviso do pedido liberado (trava ${l?.id}): ${e?.message ?? e}`);
      }
    }
    n += await this.avisarSeguirComOPedido();
    return n;
  }

  /**
   * C12, "SEGUIR COM O PEDIDO" (CP-5): a equipe liberou a pausa do cancelamento pedido pelo cliente (aqui ou no servidor
   * da loja, que sobe) — o cliente recebe a mensagem que ela escreveu. Uma vez: a marca vai no caso do cancelamento, por
   * gravação condicional ANTES do envio; o pulo (caso já avisado) fica no `where` (V84). Nunca rejeita.
   */
  private async avisarSeguirComOPedido(): Promise<number> {
    let n = 0;
    try {
      const seguiu = linhasDe(
        await this.db.execute(sql`
          select t.id, t.tenant_id, t.pedido_id, t.motivo from pedido_trava t
           where t.situacao = 'liberada' and t.quer = ${QUER_CANCELAR} and t.encerrada_em > now() - interval '1 day'
             and exists (select 1 from atendimento_chamado c
                          where c.tenant_id = t.tenant_id and c.pedido_id = t.pedido_id and c.tipo = 'cancelamento'
                            and (c.detalhe->>'seguiuAvisado') is null)
           order by t.encerrada_em
           limit 50`),
      );
      for (const s of seguiu) {
        try {
          const tenantId = String(s.tenant_id);
          const [caso] = linhasDe(
            await this.db.execute(sql`
              update atendimento_chamado
                 set detalhe = coalesce(detalhe, '{}'::jsonb) || jsonb_build_object('seguiuAvisado', ${String(s.id)}::text)
               where id = (select c.id from atendimento_chamado c
                            where c.tenant_id = ${tenantId}::uuid and c.pedido_id = ${String(s.pedido_id)}::uuid
                              and c.tipo = 'cancelamento' and (c.detalhe->>'seguiuAvisado') is null
                            order by c.criado_em desc limit 1)
                 and (detalhe->>'seguiuAvisado') is null
              returning telefone, pedido_numero`),
          );
          if (!caso?.telefone) continue; // outra volta (ou réplica) já avisou
          await this.enviarDaRotina(tenantId, String(caso.telefone), textoDoSeguirComOPedido(caso.pedido_numero, s.motivo), null, null);
          n++;
        } catch (e: any) {
          this.logger.warn(`aviso do "seguir com o pedido" (trava ${s?.id}): ${e?.message ?? e}`);
        }
      }
    } catch (e: any) {
      if (e?.code !== '42P01') this.logger.warn(`avisos do "seguir com o pedido": ${e?.message ?? e}`); // servidor da loja: sem o caso
    }
    return n;
  }

  /**
   * Tira da conversa a mudança `id` que ainda está numa das `situacoes` ('' = em conferência; 'pix' = esperando o Pix) —
   * gravação condicional (a mudança que andou não sai). Devolve o telefone e a mudança, ou null.
   */
  private async tirarMudancaDaConversa(tenantId: string, id: string, situacoes: string[]): Promise<{ telefone: string; m: MudancaDoRobo } | null> {
    const [r] = linhasDe(
      await this.db.execute(sql`
        with alvo as (
          select id, telefone, mudanca from robo_carrinho
           where tenant_id = ${tenantId}::uuid and mudanca->>'id' = ${id}
             and coalesce(mudanca->>'situacao', '') in (${sql.join(situacoes.map((s) => sql`${s}`), sql`, `)})
           for update
        )
        update robo_carrinho c set mudanca = nullif(jsonb_strip_nulls(jsonb_build_object('esperaEntrar', c.mudanca->'esperaEntrar')), '{}'::jsonb)
          from alvo where c.id = alvo.id
        returning alvo.telefone, alvo.mudanca`),
    );
    const m = r ? lerMudanca(r.mudanca) : null;
    return r && m ? { telefone: String(r.telefone), m } : null;
  }

  /** A loja não respondeu à mudança: o caso vai para a equipe (tipo "mudança", ligado ao pedido), com o resumo. */
  private async chamarEquipeDaMudanca(tenantId: string, x: any, m: MudancaDoRobo) {
    if (!this.atendimento) return;
    const motivo = `a loja não respondeu à mudança do ${noPedido(m.numero)} pedida pelo robô`;
    const quer = linhasDaMudanca(m.op).join('; ');
    const jaFez = 'pedi a mudança ao servidor da loja e avisei o cliente que a equipe responde por aqui';
    await this.atendimento.abrirPeloRobo(tenantId, x.unidade_id ?? null, {
      tipo: 'mudanca',
      cliente: x.cliente_nome ?? undefined,
      telefone: String(x.telefone),
      pedidoNumero: m.numero ?? undefined,
      pedidoId: m.pedidoId,
      mensagem: `Motivo: ${motivo}\nQuer: ${quer}\nJá fiz: ${jaFez}`,
      resumo: { motivo, quer, jaFez, humor: null },
    });
  }

  /**
   * Mensagem da rotina (sem a conversa aberta): pela MESMA via da conversa em que a mudança nasceu (`via`) — a API
   * oficial (com botões) ou a Evolution (menu numerado). Sem a via guardada, a do cardápio da empresa.
   */
  private async enviarDaRotina(tenantId: string, telefone: string, texto: string, opcoes: string[] | null, via: 'cloud' | 'evolution' | null) {
    let provedor: string | null = via;
    if (!provedor) {
      const [cfg] = await this.db
        .select({ provedor: cardapioConfig.provedor })
        .from(cardapioConfig)
        .where(and(eq(cardapioConfig.tenantId, tenantId), sql`unidade_id is null`));
      provedor = cfg?.provedor ?? 'evolution';
    }
    const ops = (opcoes ?? []).map((titulo) => ({ titulo }));
    if (provedor === 'cloud') {
      if (ops.length) await this.cloud.enviarOpcoes(tenantId, telefone, texto, ops);
      else await this.cloud.enviarTexto(tenantId, telefone, texto);
    } else await this.evolution.enviar(tenantId, telefone, ops.length ? menuNumerado(texto, ops) : texto);
  }

  // ───────────────────────── benefícios (Bloco 1b) ─────────────────────────

  /** O telefone dos benefícios: o do cadastro achado (como o pedido grava), senão a chave da conversa — o do `registrar`. */
  private telefoneDosBeneficios(ctx: Contexto, cli: ClienteDaConversa): string {
    return cli?.telefone ?? ctx.conversa.chave;
  }

  /** "Usar meu cashback" / "Guardar para depois": a decisão fica no carrinho e o total muda (ou não). */
  private async decidirCashback(ctx: Contexto, menu: any, usar: boolean) {
    const r = await this.mudar(ctx, (c) => {
      if (!this.linhasDe(c).length) return recusa('itens', 'O pedido ainda não tem itens.');
      return { pagamento: comBeneficios(c.pagamento, { usarCashback: usar }) };
    });
    return this.responder(ctx, menu, r, r.recusa ? undefined : usar ? 'cashback usado no pedido' : 'cashback guardado para depois');
  }

  /**
   * O cupom que o CLIENTE disse (o robô não oferece cupom): confere agora, pelas regras do cardápio (validade, mínimo,
   * primeiro pedido, uso por cliente), e explica a recusa. O desconto e as regras de empilhamento entram no total pela
   * mesma conta do pedido (`descontosDoPedido`).
   */
  private async usarCupom(ctx: Contexto, menu: any, codigoDito: unknown) {
    const codigo = String(codigoDito ?? '')
      .trim()
      .replace(/^cupom\s+/i, '')
      .replace(/\s+/g, '')
      .slice(0, 40);
    if (!codigo) return this.semMudar(ctx, menu, recusa('cupom', 'Peça o código do cupom e mande em observacao.'));
    const cli = await this.clienteDaConversa(ctx);
    const c = await this.carrinhoAberto(ctx);
    if (!c || !this.linhasDe(c).length) return this.semMudar(ctx, menu, recusa('itens', 'Monte o pedido antes: o cupom vale sobre os itens.'));
    const { subtotal } = await this.calcular(ctx, menu, c, cli);
    // O número é o da conversa: o WhatsApp prova (o cupom pessoal e o "só aniversariantes" valem por ele — mig 357). O tipo já
    // escolhido vai junto: o cupom de frete na retirada não tira nada e não entra (PROMO-R1-45; a taxa, o resumo confere).
    const tipoDoCarrinho = (c.entrega as any)?.tipo;
    const tipoEscolhido: 'entrega' | 'retirada' | null = tipoDoCarrinho === 'entrega' || tipoDoCarrinho === 'retirada' ? tipoDoCarrinho : null;
    const v: any = await this.cardapio.validarCupomPublico(
      ctx.token,
      codigo,
      subtotal,
      this.telefoneDosBeneficios(ctx, cli),
      { telefoneVerificado: true },
      { tipo: tipoEscolhido, taxa: null },
    );
    if (!v?.valido)
      return this.semMudar(ctx, menu, recusa('cupom', `O cupom ${codigo.toUpperCase()} não vale neste pedido${v?.motivo ? `: ${v.motivo}` : '.'}`));
    const r = await this.mudar(ctx, (atual) => ({ pagamento: comBeneficios(atual.pagamento, { cupom: String(v.codigo ?? codigo) }) }));
    return this.responder(ctx, menu, r, `cupom ${String(v.codigo ?? codigo).toUpperCase()} aplicado`);
  }

  /** "Usar o prêmio": o prêmio da fidelidade (o número dele na pergunta, ou o nome; o único, sem dizer) entra no pedido. */
  private async usarPremio(ctx: Contexto, menu: any, dto: { linha?: unknown; produto?: string; observacao?: string }) {
    const cli = await this.clienteDaConversa(ctx);
    const tel = this.telefoneDosBeneficios(ctx, cli);
    const { premios } = await this.cardapio.beneficiosDoCliente(ctx.cfg, tel, 0);
    if (!premios.length) return this.semMudar(ctx, menu, recusa('premio', 'O cliente não tem prêmio da fidelidade para usar agora.'));
    const n = Number(dto?.linha);
    const dito = normalizar(primeiroDito(dto?.produto, dto?.observacao));
    // O prêmio pelo que ele dá ou por um dos produtos dele ("quero usar no trio 5").
    const ehEste = (x: (typeof premios)[number]) =>
      [x.nome, ...x.escolhaEntre].map(normalizar).some((nome) => !!nome && (nome.includes(dito) || dito.includes(nome)));
    // Um prêmio só é ele, venha o que vier escrito junto (o produto que o cliente escolheu, o nome do plano).
    const p = premios.length === 1 ? premios[0] : n > 0 && n <= premios.length ? premios[n - 1] : dito ? premios.find(ehEste) : undefined;
    if (!p)
      return this.semMudar(
        ctx,
        menu,
        recusa('premio', 'Diga qual prêmio (o número dele na pergunta).', { premios: premios.map((x, i) => `${i + 1}. ${x.nome}`) }),
      );
    try {
      await this.cardapio.prepararPremioDoRobo(ctx.cfg, p.id, tel);
    } catch (e: any) {
      return this.semMudar(ctx, menu, recusa('premio', e?.message ?? 'Esse prêmio não está disponível.'));
    }
    const r = await this.mudar(ctx, (c) => ({ pagamento: comBeneficios(c.pagamento, { resgateId: p.id, premioDecidido: true }) }));
    return this.responder(ctx, menu, r, `prêmio escolhido: ${p.nome}`);
  }

  /**
   * A conversa já passou para a entrega ou o pagamento e o único passo dos itens que faltava era o "mais alguma coisa?":
   * conta como respondido ("só isso"). A ferramenta do n8n descreve só adicionar/alterar/remover/limpar — a IA que não
   * chama `fechar` faria a pergunta voltar em ciclo. As escolhas e os extras de cada item continuam exigidos.
   */
  private fechaSeSoFaltaOMaisAlgo(c: Carrinho, menu: any): Pick<Mudanca, 'itensFechados'> | Record<string, never> {
    if (c.itensFechados) return {};
    const linhas = this.linhasDe(c);
    if (!linhas.length) return {};
    const produtos = new Map<string, any>((menu?.produtos ?? []).map((p: any) => [p.id, p]));
    const prontas = linhas.every((l) => {
      const p = produtos.get(l.produtoId);
      return !!p && !escolhasQueFaltam(p, l).length && (!!l.extras || !pedeExtras(p, this.nomeDaCategoria(menu, p)));
    });
    return prontas ? { itensFechados: true } : {};
  }

  private linhasDe(c: Carrinho): Linha[] {
    return Array.isArray(c.itens) ? (c.itens as Linha[]) : [];
  }

  private nomeDaCategoria(menu: any, p: any): string | null {
    return (menu?.categorias ?? []).find((c: any) => c.id === p?.categoriaId)?.nome ?? null;
  }

  /** O item na pergunta dos extras: o primeiro com as escolhas obrigatórias feitas e os extras ainda por perguntar. */
  private linhaNosExtras(linhas: Linha[], produtos: Map<string, any>, menu: any): Linha | undefined {
    return linhas.find((l) => {
      const p = produtos.get(l.produtoId);
      return !!p && !l.extras && !escolhasQueFaltam(p, l).length && pedeExtras(p, this.nomeDaCategoria(menu, p));
    });
  }

  private async adicionar(ctx: Contexto, menu: any, dto: any, obs: string | null, produtos: Map<string, any>, avisoDoHorario: string | null = null) {
    const achado = acharProduto(menu, dto?.produto);
    if (!achado.ok) {
      const r =
        achado.motivo === 'varios'
          ? recusa('varios_produtos', 'Mais de um produto com esse nome: pergunte qual o cliente quer.', { opcoes: achado.opcoes })
          : achado.motivo === 'esgotado'
            ? recusa('esgotado', `${achado.produto.nome} está esgotado agora. Ofereça outra opção.`)
            : this.naoAcheiOProduto(menu, dto?.produto);
      return this.semMudar(ctx, menu, r);
    }
    const p = achado.produto;
    // A escolha que COMPLETA um item que esperava por ela vai para ele: no teste, "Batata Frita - Media" chegou como um
    // novo "adicionar Trio X-Bacon" e o pedido ganhou um segundo trio que o cliente não pediu.
    const temEscolha = (dto?.adicionais != null && String(dto.adicionais).trim() !== '') || !!dto?.versao;
    if (temEscolha) {
      const r0 = await this.carrinhoAberto(ctx);
      const esperando = r0
        ? this.linhasDe(r0).find((l) => l.produtoId === p.id && escolhasQueFaltam(p, l).length > 0)
        : undefined;
      if (esperando) return this.escolher(ctx, menu, { ...dto, linha: esperando.linha }, produtos);
    }
    const qtd = quantidadeDoPedido(dto?.quantidade);
    if (qtd == null) return this.semMudar(ctx, menu, recusa('quantidade', 'A quantidade vai de 1 a 50.'));
    const v = acharVariacao(p, dto?.versao);
    if (!v.ok && v.motivo === 'nenhuma')
      return this.semMudar(ctx, menu, recusa('versao', `${p.nome} não tem a versão "${dto?.versao}". As versões são estas.`, { opcoes: v.opcoes }));
    const esc = montarEscolhas(p, dto?.adicionais);
    if (esc.naoAchei.length)
      return this.semMudar(
        ctx,
        menu,
        recusa('adicional', `Não achei em ${p.nome}: ${esc.naoAchei.join(', ')}. Estas são as opções dele.`, { opcoesDoProduto: this.opcoesDoProduto(p) }),
      );
    if (esc.passouDoLimite.length)
      return this.semMudar(ctx, menu, recusa('limite', esc.passouDoLimite.map((g) => `${g.grupo}: no máximo ${g.maximo}`).join('; ')));
    const variacaoId = v.ok ? (v.variacao?.id ?? null) : null;
    // Os extras (adicional e observação) só se perguntam no lanche — e não quando o cliente já pediu com eles.
    const extras = !pedeExtras(p, this.nomeDaCategoria(menu, p)) || !!obs || temAdicionalOpcional(p, dto?.adicionais);
    const r = await this.mudar(ctx, (c) => {
      if (soParaRetirar(p) && (c.entrega as any)?.tipo === 'entrega') return recusa('bebida', BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE);
      const linhas = this.linhasDe(c);
      const chave = (l: Pick<Linha, 'produtoId' | 'variacaoId' | 'complementos' | 'observacao'>) =>
        `${l.produtoId}|${l.variacaoId ?? ''}|${[...(l.complementos ?? [])].sort().join(',')}|${l.observacao ?? ''}`;
      const nova = { produtoId: p.id, variacaoId, complementos: esc.complementos, observacao: obs };
      const igual = linhas.find((l) => chave(l) === chave(nova));
      if (igual) {
        if (igual.quantidade + qtd > 50) return recusa('quantidade', 'A quantidade de um item vai até 50.');
        return { itens: linhas.map((l) => (l === igual ? { ...l, quantidade: l.quantidade + qtd } : l)) };
      }
      if (linhas.length >= MAX_LINHAS) return recusa('itens', `O pedido pelo WhatsApp vai até ${MAX_LINHAS} itens.`);
      const n = linhas.reduce((m, l) => Math.max(m, Number(l.linha) || 0), 0) + 1;
      return { itens: [...linhas, { linha: n, ...nova, quantidade: qtd, extras }] };
    });
    return this.responder(ctx, menu, r, `adicionado: ${qtd}x ${p.nome}`, juntarAvisos(this.avisoDoQueNaoRepete(p, esc.naoRepete, esc.entrouSozinha), avisoDoHorario));
  }

  /**
   * A resposta do cliente a uma pergunta do item: a opção de uma etapa obrigatória ("Batata Frita - Media"), a versão,
   * ou um adicional na pergunta dos extras ("Bacon"). Sem o número do item, vai para o item que espera por ela.
   */
  private async escolher(ctx: Contexto, menu: any, dto: any, produtos: Map<string, any>) {
    const nomes = dto?.adicionais;
    // "Não, obrigado" tocado na pergunta dos extras e mandado como adicional: conclui o item (não é opção do produto).
    if (!dto?.versao && respostaNegativa(nomes)) return this.mexerNosItens(ctx, { ...dto, acao: 'concluir', adicionais: undefined });
    const temLinha = Number(dto?.linha) > 0;
    let alvoN = 0;
    let aviso: string | null = null;
    const r = await this.mudar(ctx, (c) => {
      const linhas = this.linhasDe(c);
      const prod = (l: Linha) => produtos.get(l.produtoId);
      const primeiroNome = String(Array.isArray(nomes) ? (nomes[0] ?? '') : (nomes ?? '')).split(/[,;]/)[0];
      const aceita = (l: Linha) => !!prod(l) && (dto?.versao ? (prod(l).variacoes ?? []).length > 0 : temOpcao(prod(l), primeiroNome));
      const l = temLinha
        ? linhas.find((x) => Number(x.linha) === Number(dto.linha))
        : (linhas.find((x) => !!prod(x) && escolhasQueFaltam(prod(x), x).length > 0 && aceita(x)) ??
          linhas.find((x) => x === this.linhaNosExtras(linhas, produtos, menu) && aceita(x)) ??
          [...linhas].reverse().find(aceita));
      if (!l) return recusa('linha', 'Não achei o item dessa escolha: diga o número do item (linha) ou confira a opção.');
      alvoN = Number(l.linha);
      const p = prod(l);
      if (!p) return recusa('produto_fora', 'Esse item saiu do cardápio: tire do pedido.');
      let mudou: Linha = { ...l };
      if (dto?.versao) {
        const v = acharVariacao(p, dto.versao);
        if (!v.ok) return recusa('versao', `${p.nome} não tem a versão "${dto.versao}".`, { opcoes: v.opcoes });
        mudou.variacaoId = v.variacao?.id ?? null;
      }
      if (nomes != null && String(nomes).trim() !== '') {
        const esc = alterarEscolhas(p, l.complementos ?? [], nomes, []);
        if (esc.naoAchei.length)
          return recusa('adicional', `Não achei em ${p.nome}: ${esc.naoAchei.join(', ')}.`, { opcoesDoProduto: this.opcoesDoProduto(p) });
        if (esc.passouDoLimite.length)
          return recusa('limite', esc.passouDoLimite.map((g) => `${g.grupo}: no máximo ${g.maximo} (tire um antes)`).join('; '));
        mudou = { ...mudou, complementos: esc.complementos };
        aviso = this.avisoDoQueNaoRepete(p, esc.naoRepete, esc.entrouSozinha);
      }
      return { itens: linhas.map((x) => (x === l ? mudou : x)) };
    });
    return this.responder(ctx, menu, r, r.recusa ? undefined : `item ${alvoN}: escolha anotada`, aviso);
  }

  /**
   * O ÚLTIMO pedido do cliente, pronto para repetir (pedido do dono, 31/10/2026: "no primeiro contato, verificar se o
   * cliente já está no sistema e os últimos pedidos para indicar repetir"): o mais recente não cancelado. Só entra o que
   * ainda está à venda, com as opções que o produto ainda tem; o que saiu fica em `foraDoCardapio`. Sem nada: null.
   * O que o prazo do Pix cancelou há pouco conta (ERR-2050): o cliente quis esse pedido — é ele que se refaz, não o de antes.
   */
  private async ultimoPedidoDoCliente(
    ctx: Contexto,
    cli: ClienteDaConversa,
    produtos: Map<string, any>,
  ): Promise<{
    numero: string;
    quando: string;
    itens: string[];
    foraDoCardapio: string[];
    linhas: Omit<Linha, 'linha'>[];
    canceladosDepois: number;
    venceuNoPix: boolean;
  } | null> {
    if (!cli?.id) return null;
    const [p] = await this.db
      .select({
        displayId: pedidoExterno.displayId,
        numero: pedidoExterno.numero,
        itens: pedidoExterno.itens,
        criadoEm: pedidoExterno.criadoEm,
        venceuNoPix: sql<boolean>`${VENCEU_NO_PIX}`,
      })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, ctx.cfg.tenantId), eq(pedidoExterno.clienteId, cli.id), or(ne(pedidoExterno.status, 'cancelado'), VENCEU_NO_PIX)))
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(1);
    // Teste do dono (19/11/2026): o último que chegou a sair era de 02/09 e os 58 depois dele, cancelados — o robô disse
    // "o seu último pedido foi COMBO KIDS" e pareceu outro pedido. Os cancelados mais novos que ele entram na conta para o
    // robô dizer "o último que chegou a sair" (com a data).
    const [depois] = p?.criadoEm
      ? await this.db
          .select({ n: sql<number>`count(*)::int` })
          .from(pedidoExterno)
          .where(
            and(
              eq(pedidoExterno.tenantId, ctx.cfg.tenantId),
              eq(pedidoExterno.clienteId, cli.id),
              eq(pedidoExterno.status, 'cancelado'),
              sql`${pedidoExterno.criadoEm} > ${p.criadoEm}`,
            ),
          )
      : [{ n: 0 }];
    const itens: any[] = Array.isArray(p?.itens) ? (p!.itens as any[]) : [];
    if (!itens.length) return null;
    const linhas: Omit<Linha, 'linha'>[] = [];
    const textos: string[] = [];
    const fora: string[] = [];
    for (const it of itens) {
      const prod = produtos.get(String(it?.produtoId ?? ''));
      if (!prod || prod.esgotado) {
        if (it?.descricao) fora.push(String(it.descricao).slice(0, 60));
        continue;
      }
      const qtd = quantidadeDoPedido(it?.quantidade) ?? 1;
      const daOpcao = new Set<string>(
        (Array.isArray(prod.grupos) ? prod.grupos : []).flatMap((g: any) => (Array.isArray(g?.opcoes) ? g.opcoes : []).map((o: any) => String(o.id))),
      );
      const variacao = (prod.variacoes ?? []).find((v: any) => v.id === it?.variacaoId) ?? null;
      linhas.push({
        produtoId: prod.id,
        variacaoId: variacao?.id ?? null,
        complementos: (Array.isArray(it?.opcaoIds) ? it.opcaoIds : []).map(String).filter((id: string) => daOpcao.has(id)),
        quantidade: qtd,
        observacao: it?.observacao ? String(it.observacao).slice(0, 140) : null,
        // Repetir é pedir igual: os adicionais e a observação já vêm dele (a etapa obrigatória que faltar, o Regem pergunta).
        extras: true,
      });
      textos.push(`${qtd}x ${prod.nome}${variacao ? ` ${variacao.nome}` : ''}`);
    }
    if (!linhas.length) return null;
    const d = p!.criadoEm ? new Date(p!.criadoEm as any) : null;
    const quando = d ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }) : '';
    return {
      numero: String(p!.displayId ?? p!.numero ?? ''),
      quando,
      itens: textos,
      foraDoCardapio: fora,
      linhas,
      canceladosDepois: Number(depois?.n) || 0,
      venceuNoPix: p!.venceuNoPix === true,
    };
  }

  /** "Repetir o último pedido": os itens dele entram no pedido em montagem (depois do que já houver). */
  private async repetirUltimo(ctx: Contexto, menu: any, produtos: Map<string, any>) {
    const ultimo = await this.ultimoPedidoDoCliente(ctx, await this.clienteDaConversa(ctx), produtos);
    if (!ultimo) return this.semMudar(ctx, menu, recusa('repetir', 'Este cliente não tem pedido anterior para repetir: siga com o pedido novo.'));
    const r = await this.mudar(ctx, (c) => {
      const linhas = this.linhasDe(c);
      if (linhas.length + ultimo.linhas.length > MAX_LINHAS) return recusa('itens', `O pedido pelo WhatsApp vai até ${MAX_LINHAS} itens.`);
      let n = linhas.reduce((m, l) => Math.max(m, Number(l.linha) || 0), 0);
      return { itens: [...linhas, ...ultimo.linhas.map((l) => ({ ...l, linha: ++n }))], itensFechados: false };
    });
    const fora = ultimo.foraDoCardapio.length ? ` (fora do cardápio agora: ${ultimo.foraDoCardapio.join(', ')})` : '';
    return this.responder(
      ctx,
      menu,
      r,
      r.recusa ? undefined : `último pedido repetido (o nº ${ultimo.numero}, de ${ultimo.quando}): ${ultimo.itens.join(', ')}${fora}`,
    );
  }

  /**
   * "Trocar pelo trio" (a oferta do "mais alguma coisa?"): o lanche vira o trio dele, com a mesma quantidade e observação;
   * os adicionais que o trio também tem continuam. A batata e a bebida do trio, o Regem pergunta em seguida.
   */
  private async trocarPeloTrio(ctx: Contexto, menu: any, dto: any, produtos: Map<string, any>) {
    let trioNome = '';
    let aviso: string | null = null;
    const r = await this.mudar(ctx, (c) => {
      const linhas = this.linhasDe(c);
      const l = Number(dto?.linha) > 0 ? linhas.find((x) => Number(x.linha) === Number(dto.linha)) : linhas.find((x) => !!trioDoLanche(menu, produtos.get(x.produtoId)));
      if (!l) return recusa('linha', 'Diga em qual item (linha) trocar pelo trio.');
      const lanche = produtos.get(l.produtoId);
      const trio = trioDoLanche(menu, lanche);
      if (!trio) return recusa('trio', `${lanche?.nome ?? 'Este item'} não tem trio à venda agora.`);
      trioNome = String(trio.nome);
      const nomes = (l.complementos ?? [])
        .map((id) => (lanche?.grupos ?? []).flatMap((g: any) => g?.opcoes ?? []).find((o: any) => o.id === id)?.nome)
        .filter(Boolean);
      const esc = montarEscolhas(trio, nomes);
      // O item mudou de produto: o que entrou sozinho, o que não repete e o adicional que o trio não tem (e por isso saiu) vão no
      // aviso, como no adicionar e no alterar (ERR-2036) — o cliente não descobre na entrega.
      const saiu = [...new Set(esc.naoAchei)];
      aviso = juntarAvisos(
        saiu.length ? `Avise o cliente: o ${trioNome} não tem ${saiu.join(', ')} — com a troca, ${saiu.length > 1 ? 'saíram' : 'saiu'} do item.` : null,
        this.avisoDoQueNaoRepete(trio, esc.naoRepete, esc.entrouSozinha),
      );
      return { itens: linhas.map((x) => (x === l ? { ...l, produtoId: trio.id, variacaoId: null, complementos: esc.complementos, extras: true } : x)) };
    });
    return this.responder(ctx, menu, r, r.recusa ? undefined : `trocado pelo ${trioNome}`, aviso);
  }

  /** A observação GERAL do pedido ("interfone ruim, ligar ao chegar") — pedido do dono. "Nenhuma" apaga. */
  private async observacaoDoPedido(ctx: Contexto, menu: any, texto: unknown) {
    // Limpa como o pedido grava (uma linha, até 300 letras — mig 346): o resumo mostra o que vai ser gravado.
    const t = textoDaObservacao(texto);
    if (!t) return this.semMudar(ctx, menu, recusa('observacao', 'Qual é a observação? Mande o texto em observacao.'));
    const valor = /^(nenhuma|sem observa|nao|não)\.?$/i.test(t) ? null : t;
    const r = await this.mudar(ctx, () => ({ observacao: valor }));
    return this.responder(ctx, menu, r, valor ? 'observação do pedido anotada' : 'observação do pedido apagada');
  }

  /** As etapas do produto com as opções (para o robô dizer o que dá para escolher). */
  private opcoesDoProduto(p: any) {
    return (Array.isArray(p?.grupos) ? p.grupos : []).map((g: any) => ({
      etapa: g.nome,
      obrigatoria: g.obrigatorio === true || Number(g.min) > 0,
      maximo: g.max ?? null,
      opcoes: (g.opcoes ?? []).slice(0, 25).map((o: any) => (Number(o.precoDelta) > 0 ? `${o.nome} (+${reais(o.precoDelta)})` : o.nome)),
    }));
  }

  // ───────────────────────── nome ─────────────────────────

  async definirNome(ctx: Contexto, dto: { nome?: string }) {
    const menu = await this.cardapio.menu(ctx.token);
    const nome = nomeDoCliente(dto?.nome);
    const r = await this.mudar(ctx, () => (nome ? { clienteNome: nome } : recusa('nome', 'Nome inválido: pergunte de novo.')));
    return this.responder(ctx, menu, r, nome ? `nome: ${nome}` : undefined);
  }

  // ───────────────────────── entrega ─────────────────────────

  /** Os tipos que a loja faz pelo cardápio e os que estão abertos agora. */
  private tipos(menu: any) {
    const oferecidos: ('entrega' | 'retirada')[] = [];
    if (menu?.tipos?.delivery !== false) oferecidos.push('entrega');
    if (menu?.tipos?.retirada) oferecidos.push('retirada');
    const abertos = oferecidos.filter((t) => menu?.abertoPorTipo?.[t] !== false && menu?.loja?.aberto !== false);
    return { oferecidos, abertos };
  }

  /** Quem não busca os pedidos (mig 629): este cliente pode pedir para retirar? A MESMA regra do registro (`receberPedido`). */
  private recusaDaRetirada(ctx: Contexto, pagaAntes: boolean) {
    return this.cardapio.recusaDaRetirada(ctx.cfg, ctx.conversa.chave, { pagaAntes, provado: true });
  }

  async definirEntrega(
    ctx: Contexto,
    dto: { tipo?: string; endereco?: unknown; rua?: string; numero?: string; bairro?: string; referencia?: string; localizacao?: string; lat?: unknown; lng?: unknown },
  ) {
    const menu = await this.cardapio.menu(ctx.token);
    // A mudança de ENDEREÇO do pedido já feito (PR 3b) está aberta: o endereço dito é o novo endereço DELE (a ferramenta
    // com os campos do endereço é esta — o `mexer_no_pedido` com acao = pedido_endereco só abre).
    const mudancaAberta = lerMudanca((await this.carrinhoAberto(ctx))?.mudanca);
    if (mudancaAberta && !mudancaAberta.situacao && mudancaAberta.op.tipo === 'endereco' && mudancaAberta.aguardaEndereco)
      return this.enderecoDaMudanca(ctx, menu, dto, mudancaAberta);
    const { oferecidos, abertos } = this.tipos(menu);
    const t = normalizar(dto?.tipo);
    let tipo: 'entrega' | 'retirada' | null = /retir|buscar|balcao|pegar/.test(t) ? 'retirada' : /entreg|delivery|casa/.test(t) ? 'entrega' : null;
    if (!tipo && oferecidos.length === 1) tipo = oferecidos[0];
    if (!tipo && (Number(dto?.endereco) > 0 || dto?.rua || dto?.bairro || dto?.localizacao || dto?.referencia)) tipo = 'entrega';
    if (!tipo) {
      // Só a referência, num pedido que já é de entrega (o passo do complemento): vale para ele.
      const atual0 = await this.carrinhoAberto(ctx);
      if ((atual0?.entrega as any)?.tipo === 'entrega') tipo = 'entrega';
    }
    if (!tipo) return this.semMudar(ctx, menu, recusa('tipo', 'Diga se é entrega ou retirada.', { tipos: oferecidos }));
    if (!oferecidos.includes(tipo))
      return this.semMudar(ctx, menu, recusa('tipo', tipo === 'retirada' ? 'A loja não faz retirada pelo cardápio.' : 'A loja não faz entrega pelo cardápio.'));
    // O pedido AGENDADO (D4c, mig 455): com o horário marcado, a loja fechada (ou pausada) não barra — ele é para depois.
    const agendadoAqui = agendamentoDoCarrinho(await this.carrinhoAberto(ctx));
    // O horário foi marcado ANTES de o cliente dizer o tipo (teste do dono, 29/11/2026): ele confere de novo para o tipo
    // escolhido — a entrega leva mais tempo de preparo (e pode ter outro horário) que a retirada. Não serve: nada muda e o
    // atendente oferece os horários livres deste tipo ou o outro tipo.
    if (agendadoAqui) {
      const serve = await this.cardapio.horarioGuardadoServe(ctx.token, agendadoAqui, tipo);
      if (serve.ok === false) {
        const outro = tipo === 'entrega' ? 'retirada' : 'entrega';
        // O outro tipo só é oferecido no horário marcado quando ele SERVE de fato (conferido agora, pelas mesmas regras).
        const outroServe = oferecidos.includes(outro) && (await this.cardapio.horarioGuardadoServe(ctx.token, agendadoAqui, outro)).ok;
        const mensagem = / Escolha outro\.$/.test(serve.mensagem)
          ? serve.mensagem.replace(/\. Escolha outro\.$/, ` para ${tipo}.`)
          : serve.mensagem;
        const comoOutro = outro === 'retirada' ? 'retirar na loja' : 'receber em casa';
        return this.semMudar(
          ctx,
          menu,
          recusa('horario', mensagem, {
            ...(serve.sugestoes.length ? { sugestoes: serve.sugestoes } : {}),
            comoResponder:
              `diga que o horário marcado não serve para ${tipo}${outroServe ? ` (serve para ${outro})` : ''} e ofereça, como opções, ` +
              `os horários das sugestoes${outroServe ? ` ou ${comoOutro} no horário marcado` : ''}; escolhido um horário, ` +
              'mexer_no_pedido com acao = agendar e observacao = o dia e a hora, e depois o tipo de novo',
          }),
        );
      }
    }
    // O pedido que começou antes do fechamento (D3 da noite de 22/12/2026): os itens entraram antes de a loja fechar pelo
    // horário, ou de pausar os pedidos — termina até 10 min depois, pela MESMA regra do registro (`receberPedido`). A loja
    // fechada à mão não tem tolerância.
    const tolerancia =
      !abertos.includes(tipo) && !agendadoAqui
        ? await this.cardapio.terminaDepoisDoFechamento(ctx.token, tipo, quandoEntraram((await this.carrinhoAberto(ctx))?.itens as Linha[]))
        : null;
    if (!abertos.includes(tipo) && !agendadoAqui && !tolerancia) {
      const volta = menu?.proximaAbertura?.[tipo];
      // Pausa do painel (mig 392): o motivo e a volta, o mesmo texto que o cardápio recusa.
      const texto = menu?.pausa
        ? textoDaRecusa(menu.pausa)
        : `${tipo === 'entrega' ? 'A entrega' : 'A retirada'} está fechada agora${volta ? ` (volta ${String(volta).includes(' ') ? volta : `às ${volta}`})` : ''}.`;
      return this.semMudar(ctx, menu, recusa('fechado', texto));
    }
    const avisoDoFechamento = tolerancia ? textoDoFechamento(tolerancia) : null;
    if (tipo === 'retirada') {
      const naRetirada = await this.recusaDaRetirada(ctx, false);
      if (naRetirada?.code === 'RETIRADA_INDISPONIVEL') return this.semMudar(ctx, menu, recusa('retirada_indisponivel', naRetirada.message));
      const r = await this.mudar(ctx, (c) => ({ entrega: { tipo: 'retirada', ...comAgendamento(c) }, ...this.fechaSeSoFaltaOMaisAlgo(c, menu) }));
      return this.responder(ctx, menu, r, 'retirada na loja', avisoDoFechamento);
    }

    // Entrega: o endereço salvo escolhido, ou o que já estava no pedido com o que veio agora por cima.
    const cli = await this.clienteDaConversa(ctx);
    const atual = await this.carrinhoAberto(ctx);
    const antes: any = atual?.entrega && (atual.entrega as any).tipo === 'entrega' ? atual.entrega : null;
    const conferido = await this.enderecoConferido(ctx, menu, dto, antes, cli, oferecidos, abertos);
    if (conferido.ok === false) return this.semMudar(ctx, menu, conferido);
    const e = conferido.e;
    const r = await this.mudar(ctx, (c) => ({ entrega: { ...e, ...comAgendamento(c) }, ...this.fechaSeSoFaltaOMaisAlgo(c, menu) }));
    // Pela área do bairro (ERR-1873): o cliente fica sabendo que a equipe pode ligar para achar a casa.
    const peloBairro = conferido.peloBairro
      ? ` (a rua não aparece no mapa: a entrega vai pela área do bairro ${conferido.peloBairro} e o pedido sai marcado para a equipe conferir o endereço — diga ao cliente que, se precisar, a loja liga para achar a casa)`
      : '';
    const soEmParte = conferido.soEmParte
      ? ` (a loja entrega só em parte do bairro ${conferido.soEmParte}: diga ao cliente que a equipe confere o endereço e avisa se estiver fora da parte atendida)`
      : '';
    return this.responder(ctx, menu, r, `entrega: ${textoDoEndereco(e)}${peloBairro}${soEmParte}`, avisoDoFechamento);
  }

  /**
   * O endereço de ENTREGA que o cliente disse — o salvo pelo número, ou rua, número e bairro com o que já havia por baixo
   * (`antes`) — conferido pela área de entrega da loja: o bairro da lista ou a distância pelas faixas, a mesma conta do
   * cardápio. Uma regra só para o pedido em montagem e para a mudança de endereço do pedido já feito (PR 3b). Fora da
   * área: a recusa "não cobre a região" (com a retirada como saída, quando a loja faz).
   */
  private async enderecoConferido(
    ctx: Contexto,
    menu: any,
    dto: { endereco?: unknown; rua?: string; numero?: string; bairro?: string; referencia?: string; localizacao?: string; lat?: unknown; lng?: unknown },
    antes: any | null,
    cli: ClienteDaConversa,
    oferecidos: string[],
    abertos: string[],
    // `aceitaForaDaArea`: o endereço do pedido que já saiu (PR 3b-2) vai para a equipe mesmo fora da área — volta com a marca.
    o: { aceitaForaDaArea?: boolean } = {},
  ): Promise<{ ok: true; e: Extract<EntregaDoCarrinho, { tipo: 'entrega' }>; foraDaArea?: boolean; peloBairro?: string; soEmParte?: string } | Recusa> {
    let e: Extract<EntregaDoCarrinho, { tipo: 'entrega' }>;
    if (Number(dto?.endereco) > 0) {
      const salvo = (cli?.enderecos ?? [])[Number(dto.endereco) - 1];
      if (!salvo) return recusa('endereco', 'Esse endereço salvo não existe: confira o número na lista.');
      e = {
        tipo: 'entrega',
        rua: salvo.logradouro ?? '',
        numero: salvo.numero ?? '',
        bairro: salvo.bairro ?? null,
        bairroId: salvo.bairroId ?? null,
        referencia: salvo.referencia || salvo.complemento || null,
        lat: salvo.lat != null ? Number(salvo.lat) : null,
        lng: salvo.lng != null ? Number(salvo.lng) : null,
        enderecoId: salvo.id,
      };
    } else {
      // O "" da ferramenta é "não disse" (`ditoNaFerramenta`): a referência dita sozinha mantém a rua e o número de antes.
      const ruaDita = ditoNaFerramenta(dto?.rua);
      const numeroDito = ditoNaFerramenta(dto?.numero);
      const novoEndereco = !!(ruaDita || numeroDito);
      e = {
        tipo: 'entrega',
        rua: (ruaDita || (novoEndereco ? '' : String(antes?.rua ?? '').trim())).slice(0, 120),
        numero: (numeroDito || (novoEndereco ? '' : String(antes?.numero ?? '').trim())).slice(0, 20),
        bairro: dto?.bairro ? String(dto.bairro).trim().slice(0, 80) : novoEndereco ? null : (antes?.bairro ?? null),
        bairroId: dto?.bairro || novoEndereco ? null : (antes?.bairroId ?? null),
        referencia: novoEndereco ? null : (antes?.referencia ?? null),
        lat: novoEndereco ? null : (antes?.lat ?? null),
        lng: novoEndereco ? null : (antes?.lng ?? null),
        enderecoId: novoEndereco ? null : (antes?.enderecoId ?? null),
      };
    }
    if (dto?.referencia != null && String(dto.referencia).trim()) e.referencia = referenciaDoPedido(dto.referencia);
    const ponto = this.pontoDe(dto);
    if (ponto) {
      e.lat = ponto.lat;
      e.lng = ponto.lng;
    }
    if (!e.rua && ponto) return this.enderecoPelaLocalizacao(ctx, menu, ponto, e, oferecidos, abertos, o);
    if (!e.rua || !e.numero)
      return recusa('endereco', 'Falta a rua e o número do endereço de entrega.', { tem: { rua: e.rua || null, numero: e.numero || null } });

    // A área: bairro da lista (modo bairro) ou a distância pelas faixas (modo distância) — a mesma conta do cardápio.
    if (porPonto(menu)) {
      // O bairro que o cliente disse entra na busca da rua e, sem a rua no mapa, decide a área (ERR-1873).
      const taxa = await this.cardapio.taxaDeEntrega(
        ctx.cfg,
        { rua: e.rua, numero: e.numero, bairro: e.bairro ?? undefined, lat: e.lat ?? undefined, lng: e.lng ?? undefined },
        0,
      );
      if (taxa.semLocalizacao) return recusaDaLocalizacao(e.bairro, taxa.coberturaDoBairro);
      if (taxa.peloBairro) {
        // A rua não está no mapa e a área saiu do BAIRRO: o entregador não tem o ponto — o ponto de referência é obrigatório
        // (o "sem referência" não vale aqui) e o pedido sai marcado "conferir o endereço".
        // A recusa não grava o endereço no carrinho: a próxima chamada leva a rua, o número e o bairro DE NOVO, escritos aqui
        // (a revisão de 22/12 — só com a referência, voltava "Falta a rua e o número" e o cliente repetia tudo).
        if (!e.referencia || e.referencia === SEM_REFERENCIA)
          return recusa(
            'referencia',
            `A rua não aparece no mapa, mas o bairro ${taxa.peloBairro.nome} está na área de entrega: dá para registrar. Pergunte o ponto de referência (perto de quê, cor do portão, comércio na esquina) — sem ele o entregador não acha a casa.`,
            {
              peloBairro: taxa.peloBairro.nome,
              tem: { rua: e.rua, numero: e.numero, bairro: e.bairro ?? null },
              comoResponder: `definir_entrega com rua = ${JSON.stringify(e.rua)}, numero = ${JSON.stringify(e.numero)}, bairro = ${JSON.stringify(e.bairro ?? '')} e referencia = o que o cliente disser`,
            },
          );
        return { ok: true, e, peloBairro: taxa.peloBairro.nome };
      }
      if (taxa.ponto) {
        e.lat = taxa.ponto.lat;
        e.lng = taxa.ponto.lng;
      }
      if (taxa.alemDaUltimaFaixa) return o.aceitaForaDaArea ? { ok: true, e, foraDaArea: true } : this.foraDaArea(oferecidos, abertos, taxa.km);
    } else {
      const lista: any[] = Array.isArray(menu?.bairros) ? menu.bairros : [];
      const pelaLista = e.bairroId ? lista.find((b) => b.id === e.bairroId) : null;
      if (pelaLista) e.bairro = nomeDoBairroLimpo(pelaLista.nome);
      else {
        if (!e.bairro) return recusa('bairro', 'Falta o bairro do endereço de entrega.');
        const b = acharBairro(menu, e.bairro);
        if (!b.ok)
          return b.parecidos.length
            ? recusa('bairro', `Não achei o bairro "${e.bairro}" na lista de entrega. Pergunte se é um destes.`, { parecidos: b.parecidos })
            : o.aceitaForaDaArea
              ? { ok: true, e, foraDaArea: true }
              : this.foraDaArea(oferecidos, abertos, null, bairroForaDaLista(e.bairro, lista));
        e.bairro = nomeDoBairroLimpo(b.bairro.nome);
        e.bairroId = b.bairro.id;
      }
      // A loja marcou, no nome do bairro, que entrega só em PARTE dele ("Ramos (Parcial Consultar area)" — 25/12/2026). Sem a taxa no
      // cadastro, a entrega não é grátis: quem diz se o endereço entra e quanto fica é a equipe. Com a taxa, o pedido segue.
      const daLista = lista.find((b) => b.id === e.bairroId);
      if (daLista && bairroSoEmParte(daLista.nome)) {
        if (!(Number(daLista.taxa) > 0) && !o.aceitaForaDaArea)
          return recusa(
            'bairro_a_confirmar',
            `A loja entrega só em parte do bairro ${e.bairro}, e a taxa desse bairro é a equipe que confirma.`,
            {
              bairro: e.bairro,
              tem: { rua: e.rua, numero: e.numero },
              comoResponder: `diga isso ao cliente e use chamar_atendente (tipo outro) com o endereço (${e.rua}, ${e.numero}, ${e.bairro}) e os itens do pedido, para a equipe confirmar se o endereço entra e a taxa${oferecidos.includes('retirada') && abertos.includes('retirada') ? '; se ele preferir, ofereça retirar na loja' : ''}`,
            },
          );
        return { ok: true, e, soEmParte: e.bairro ?? undefined };
      }
    }
    return { ok: true, e };
  }

  /**
   * SÓ A LOCALIZAÇÃO, sem a rua (Q4 do `docs/plano-atendente-qualidade.md`, 30/11/2026): antes de perguntar o resto, a área
   * pelo ponto (loja por distância ou por área no mapa — fora dela, o "não cobre" de sempre, sem fazer o cliente digitar o
   * número à toa) e a rua mais perto pelo NOSSO OSRM (`common/rua-pelo-mapa.ts`). Nada fica gravado: volta a recusa com o que
   * o mapa deu e o que falta perguntar — o número, o complemento, o ponto de referência (sempre) e, na loja por bairro, o
   * bairro; a rua do mapa se confere com o cliente. O endereço inteiro aparece no resumo antes de registrar.
   */
  private async enderecoPelaLocalizacao(
    ctx: Contexto,
    menu: any,
    ponto: { lat: number; lng: number },
    e: Extract<EntregaDoCarrinho, { tipo: 'entrega' }>,
    oferecidos: string[],
    abertos: string[],
    o: { aceitaForaDaArea?: boolean },
  ): Promise<Recusa> {
    let atende: boolean | null = null;
    if (porPonto(menu)) {
      const taxa = await this.cardapio.taxaDeEntrega(ctx.cfg, { lat: ponto.lat, lng: ponto.lng }, 0);
      if (taxa.alemDaUltimaFaixa && !o.aceitaForaDaArea) return this.foraDaArea(oferecidos, abertos, taxa.km);
      atende = taxa.semLocalizacao ? null : !taxa.alemDaUltimaFaixa; // sem a conta (loja sem o ponto dela): não se sabe
    }
    const rua = await ruaPeloMapa(ponto);
    const perguntar = [
      rua ? `se é na ${rua}` : 'a rua',
      'o número',
      'o complemento (apartamento, bloco, casa dos fundos), se tiver',
      'o ponto de referência',
      ...(porPonto(menu) || e.bairro ? [] : ['o bairro']),
    ];
    return recusa(
      'endereco',
      rua
        ? `Recebi a localização: fica na ${rua} (a rua mais perto do ponto, pelo mapa). Falta o número, o complemento e o ponto de referência.`
        : 'Recebi a localização, mas o mapa não deu o nome da rua. Falta a rua, o número, o complemento e o ponto de referência.',
      {
        tem: { rua: null, numero: null },
        pelaLocalizacao: { rua, ...(atende != null ? { atende } : {}) },
        perguntar,
        depois:
          'Com as respostas, mostre o endereço inteiro e pergunte se está certo; com o sim, definir_entrega com rua, numero, bairro, referencia (o complemento junto) e a MESMA localizacao.',
      },
    );
  }

  /** "Infelizmente nosso delivery não cobre a região" — e a retirada, quando a loja faz e está aberta. */
  private foraDaArea(oferecidos: string[], abertos: string[], km: number | null, extra: Record<string, unknown> = {}): Recusa {
    const retirada = oferecidos.includes('retirada') && abertos.includes('retirada');
    return recusa('fora_da_area', 'Infelizmente nosso delivery não cobre a região.', {
      ...(km != null ? { distanciaKm: Math.round(km * 10) / 10 } : {}),
      ...extra,
      alternativa: retirada ? 'O cliente pode retirar na loja.' : null,
    });
  }

  /** A localização que o cliente mandou: "lat,lng" (o texto "[localização] -22.9,-43.2") ou os dois campos. */
  private pontoDe(dto: { localizacao?: string; lat?: unknown; lng?: unknown }): { lat: number; lng: number } | null {
    const m = String(dto?.localizacao ?? '').match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
    const lat = m ? Number(m[1]) : Number(dto?.lat);
    const lng = m ? Number(m[2]) : Number(dto?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
    return { lat, lng };
  }

  // ───────────────────────── pagamento ─────────────────────────

  /**
   * "PIX 20 E O RESTO EM DINHEIRO" NA MONTAGEM (a noite de 28/12/2026): o atendente ofereceu a divisão e, na hora de gravar, disse que
   * não dava. O pedido em montagem leva uma forma só; quem divide é a mudança do pedido já feito (FP-7). A resposta diz o caminho
   * inteiro de uma vez — ou que é com a equipe, quando a loja desligou a troca da forma.
   */
  private async duasFormasNaMontagem(tenantId: string): Promise<Recusa> {
    const [mudaForma, cobraNoPix] = await Promise.all([this.mudaFormaLigada(tenantId), this.adicionalPix ? this.cobraAdicionalNoPix(tenantId) : Promise.resolve(false)]);
    return recusa(
      'duas_formas',
      'O pedido é registrado com uma forma de pagamento; dividir em duas vem logo depois.',
      {
        comoResponder: mudaForma
          ? `diga numa frase que dá para dividir: primeiro o pedido entra com a parte que ele paga na entrega (dinheiro ou cartão — chame definir_pagamento com ela agora; o pedido pago inteiro no Pix não se divide) e, assim que for registrado, você já divide. Depois do registro, chame mexer_no_pedido com acao = pedido_pagamento e observacao = as duas partes como ele disse ("cartão 30 + dinheiro"${cobraNoPix ? ', "pix 20 + dinheiro"' : ''}), sem ele precisar pedir de novo${cobraNoPix ? '' : '. Nesta loja a parte no Pix é com a equipe'}`
          : 'diga que o pedido entra com uma forma só e que dividir em duas é com a equipe da loja; pergunte com qual ele quer registrar',
      },
    );
  }

  /**
   * A forma de pagamento e o troco. "Dinheiro" e "Cartão na entrega" são o "pagar na entrega" do cardápio com o MEIO
   * dito (só o dinheiro pede troco). "Sem troco" só vale como resposta à pergunta do troco — no teste, a IA mandou
   * `semTroco = true` sozinha e o Regem aceitou sem perguntar. O troco em texto ("não preciso", "100") vale sempre.
   */
  async definirPagamento(ctx: Contexto, dto: { forma?: string; troco?: unknown; semTroco?: unknown }) {
    const menu = await this.cardapio.menu(ctx.token);
    const atual = await this.carrinhoAberto(ctx);
    // A pergunta do troco da MUDANÇA do pedido já feito (PR 3) está aberta: o troco dito é a resposta a ela (a IA pode
    // mandar pelo definir_pagamento, a ferramenta de sempre do troco).
    const mudancaAberta = lerMudanca(atual?.mudanca);
    const trocoNaMudanca = String(dto?.troco ?? '').trim();
    const semTrocoNaMudanca = dto?.semTroco === true || String(dto?.semTroco ?? '').toLowerCase() === 'true';
    if (mudancaAberta && !mudancaAberta.situacao && mudancaAberta.aguardaTroco && (trocoNaMudanca || semTrocoNaMudanca))
      return this.trocoDaMudanca(ctx, menu, trocoNaMudanca || 'não preciso');
    const { oferecidos } = this.tipos(menu);
    const tipo = ((atual?.entrega as any)?.tipo as 'entrega' | 'retirada' | undefined) ?? (oferecidos.length === 1 ? oferecidos[0] : null);
    const antes = (atual?.pagamento as PagamentoDoCarrinho | null) ?? null;
    if (querDuasFormas(dto?.forma)) return this.semMudar(ctx, menu, await this.duasFormasNaMontagem(ctx.cfg.tenantId));
    let forma: string;
    let meio: Meio | null;
    if (!String(dto?.forma ?? '').trim() && antes?.forma) {
      // Só o troco (a forma já estava escolhida).
      forma = antes.forma;
      meio = antes.meio ?? null;
    } else {
      // O pedido AGENDADO com o Pix online (D4c, G5): só o Pix.
      // Quem só retira pagando antes (mig 629): também só o Pix, com o motivo.
      const naRetirada = tipo === 'retirada' ? await this.recusaDaRetirada(ctx, false) : null;
      const f = acharForma(menu, tipo, dto?.forma, soPixNoPedido(menu, atual) || naRetirada?.code === 'RETIRADA_PAGAR_ANTES');
      if (!f.ok && naRetirada?.code === 'RETIRADA_PAGAR_ANTES') return this.semMudar(ctx, menu, recusa('forma', naRetirada.message, { formas: f.opcoes }));
      // "Cartão" na loja com crédito e débito: a pergunta é qual, não "não está no cardápio" (ERR-2049).
      if (!f.ok && f.motivo === 'qual') return this.semMudar(ctx, menu, recusa('qual_forma', perguntaDaForma(f.opcoes), { formas: f.opcoes }));
      if (!f.ok) {
        const link = this.cardapio.linkDoCardapio(ctx.token);
        return this.semMudar(
          ctx,
          menu,
          f.motivo === 'so_pelo_link'
            ? recusa('so_pelo_link', `Cartão online só pelo link do cardápio (${link}). Pelo WhatsApp, as formas são as da lista.`, { formas: f.opcoes })
            : recusa(
                'forma',
                // Pediu Pix e a loja não cobra Pix agora (sem gateway, o menu não traz a chave — ERR-581): diga isso, não "não existe".
                /\bpix\b/.test(normalizar(dto?.forma))
                  ? 'A loja não está recebendo Pix agora. Ofereça as formas da lista.'
                  : 'Essa forma de pagamento não está no cardápio. Ofereça as da lista.',
                { formas: f.opcoes, soPeloLink: formasSoPeloLink(menu) },
              ),
        );
      }
      forma = f.forma;
      // A forma de novo sem dizer o meio ("pagar na entrega") não apaga o "dinheiro" que o cliente já tinha dito.
      meio = f.meio ?? (antes && antes.forma === f.forma ? (antes.meio ?? null) : null);
    }
    const mesma = !!antes && antes.forma === forma && (antes.meio ?? null) === meio;
    const pg: PagamentoDoCarrinho = {
      forma,
      meio,
      trocoPara: mesma ? antes!.trocoPara : null,
      semTroco: mesma ? antes!.semTroco : false,
    };
    const trocoDito = dto?.troco != null && String(dto.troco).trim() !== '' && String(dto.troco).trim() !== '0';
    if (meio === 'cartao') {
      pg.trocoPara = null;
      pg.semTroco = false;
    } else if (trocoDito) {
      if (semTrocoNoTexto(dto.troco)) {
        pg.semTroco = true;
        pg.trocoPara = null;
      } else {
        const v = valorDoTroco(dto.troco);
        if (v == null) return this.semMudar(ctx, menu, recusa('troco', 'Não entendi o valor do troco: peça só o número (ex.: 100), ou "não preciso".'));
        pg.trocoPara = v;
        pg.semTroco = false;
        if (pg.forma === 'entrega' && !pg.meio) pg.meio = 'dinheiro'; // troco é de dinheiro
      }
    } else if (dto?.semTroco === true || String(dto?.semTroco ?? '').toLowerCase() === 'true') {
      if (mesma && precisaDeTroco(antes)) {
        pg.semTroco = true;
        pg.trocoPara = null;
      }
    }
    // As decisões dos benefícios valem as do carrinho travado (uma resposta do cashback ao mesmo tempo não se perde).
    const r = await this.mudar(ctx, (c) => {
      const antes = c.pagamento as PagamentoDoCarrinho | null;
      const ben = antes?.beneficios;
      // O CPF da nota (P1c) também fica: ele não é da forma.
      return { pagamento: { ...pg, ...(ben ? { beneficios: ben } : {}), ...(antes?.cpf ? { cpf: antes.cpf } : {}) }, ...this.fechaSeSoFaltaOMaisAlgo(c, menu) };
    });
    return this.responder(ctx, menu, r, `pagamento: ${this.nomeDaForma(menu, tipo, pg)}`);
  }

  /** O nome da forma para o cliente e para a loja: "Dinheiro (pago na entrega)", "Cartão na entrega (maquininha)". */
  private nomeDaForma(menu: any, tipo: 'entrega' | 'retirada' | null, pg: PagamentoDoCarrinho): string {
    const op = opcoesDePagamento(menu, tipo, pg.forma === 'pix').find((o) => o.forma === pg.forma && (o.meio ?? null) === (pg.meio ?? null));
    if (op && pg.forma === 'entrega') return op.meio === 'dinheiro' ? `Dinheiro (${op.detalhe})` : `${op.titulo} (maquininha)`;
    if (op) return op.detalhe ? `${op.titulo} (${op.detalhe})` : op.titulo;
    return formasDoRobo(menu, tipo, pg.forma === 'pix').find((f) => f.forma === pg.forma)?.nome ?? pg.forma;
  }

  // ───────────────────────── cancelar ─────────────────────────

  async cancelar(ctx: Contexto) {
    const c = await this.carrinhoAberto(ctx);
    if (c)
      await this.db
        .update(roboCarrinho)
        .set({ status: 'cancelado', atualizadoEm: new Date() })
        .where(and(eq(roboCarrinho.id, c.id), eq(roboCarrinho.status, 'aberto')));
    return { ok: true, feito: c ? 'pedido em montagem cancelado' : 'não havia pedido em montagem' };
  }

  /**
   * "DESISTI" DE QUEM SÓ TEM PEDIDO EM MONTAGEM (B16 da rodada das 22h35 de 31/12/2026): a IA pediu para cancelar o pedido JÁ
   * FEITO, o Regem respondeu "não achei pedido", ela disse "cancelei" ao cliente, e o pedido em montagem ficou aberto com os itens
   * — a próxima mensagem dele continuaria dali. Sem pedido feito (nem de outro canal), o que há para cancelar é o que está em
   * montagem: cancela, pela mesma ação de sempre, e diz à IA o que foi cancelado. Sem itens em montagem: a recusa como veio.
   */
  private async cancelarOQueEstavaEmMontagem<T>(ctx: Contexto, semPedido: T) {
    const motivo = (semPedido as any)?.motivo;
    if (motivo !== 'sem_pedido' && motivo !== 'pix_venceu') return semPedido;
    const c = await this.carrinhoAberto(ctx);
    if (!c || !Array.isArray(c.itens) || !c.itens.length) return semPedido;
    const r = await this.cancelar(ctx);
    return {
      ...r,
      cancelado: true,
      orientacao:
        'Não há pedido feito deste número: o que foi cancelado agora é o pedido EM MONTAGEM, que não tinha ido para a loja. Diga em uma frase curta e acolhedora que cancelou e que nada foi cobrado, sem número de pedido. Se ele falava de um pedido que já tinha feito, peça o número dele.',
    };
  }

  // ───────────────────────── o resumo do pedido já feito ─────────────────────────

  /**
   * O RESUMO DO PEDIDO JÁ FEITO, mandado pelo Regem (o dono, 24/12/2026 — `textoDoPedidoFeito`): o cliente chega do cardápio com
   * "acabei de fazer o pedido Nº 98" ou pergunta "o que eu pedi?", "qual endereço está no pedido?". O pedido é SÓ um deste
   * telefone (ou da ficha do cliente da conversa) — nunca o de outro telefone pelo número: os itens, o endereço e os valores são
   * dele (o pedido de outro telefone, só a situação, pelo `pedidos_do_cliente`). Com o número, o pedido do número (a ordem do
   * dono: o código do resumo → a senha → o código do canal, nos últimos 3 dias); sem ele, o mais recente das últimas 24 horas
   * ainda em andamento, senão o mais recente delas. `chegada` (a mensagem pronta do cardápio, antes da IA): o mesmo resumo
   * mandado há menos de 10 minutos não sai de novo (a mensagem pronta repetida); a pedido da IA, 2 minutos. E, sem número, só o
   * pedido da ÚLTIMA HORA: quem "acabou de pedir" por outro telefone recebia o resumo do pedido de ontem deste.
   */
  async resumoDoPedidoFeito(ctx: Contexto, dto: unknown) {
    const corpo = conferirCorpoDoResumo(dto);
    const cli = await this.clienteDaConversa(ctx);
    const ped = await this.pedidoParaOResumo(ctx, cli, corpo);
    if (!ped)
      return recusa(
        'sem_pedido',
        corpo.numero
          ? `Não há pedido nº ${corpo.numero} deste telefone nos últimos 3 dias: nada foi mandado. Se o cliente pediu de outro telefone, use pedidos_do_cliente com o numero (e o nome, se ele disse) e siga o comoResponder — de outro telefone só se diz a situação.`
          : `Este telefone não tem pedido ${corpo.chegada ? 'feito na última hora' : 'nas últimas 24 horas'}: nada foi mandado. Pergunte o número do pedido (o do resumo ou da página do pedido) ou, se ele não souber, um produto que pediu e o valor total, e use pedidos_do_cliente com o que ele disser.`,
      );
    const tenantId = ctx.cfg.tenantId;
    // O tempo de preparo só pesa no agendado ("a cozinha começa às…"): o cardápio só é lido para ele (na resposta do atendente,
    // o cardápio é montado uma vez — `comMemoDaResposta`).
    const menu = ped.retiradaTipo === 'agendado' ? await this.cardapio.menu(ctx.token).catch(() => null) : null;
    const tempoMin = ped.tipo === 'entrega' ? menu?.loja?.tempoEntregaMin : menu?.loja?.tempoRetiradaMin;
    // ERR-1909: o "novo" que a loja já aceitou (o aviso do aceite passou por aqui) aparece como aceito — o cliente acabou de receber
    // "pedido aceito"; a situação daqui só muda no ciclo do sync.
    const aceito = ped.status === 'novo' && (await aceiteJaAvisado(this.db, tenantId, String(ped.id)));
    const resumo = textoDoPedidoFeito(aceito ? { ...ped, status: 'confirmado' } : ped, { tempoMin: tempoMin ?? null });
    if (await enviadoHaPouco(this.db, tenantId, String(ped.id), 'cliente_whatsapp', ACAO_DO_RESUMO, corpo.chegada ? 10 : 2))
      return {
        ok: true,
        numero: resumo.numero,
        situacao: resumo.situacao,
        jaMandadoHaPouco: true,
        // O que o cliente já tem na tela: "qual endereço está no pedido?" se responde daqui, sem mandar o resumo outra vez.
        resumoJaMandado: resumo.texto,
        // Nada saiu nesta vez: a resposta da IA não pode ficar vazia (o cliente ficaria sem resposta).
        orientacao: `O resumo do pedido${resumo.numero ? ` nº ${resumo.numero}` : ''} já foi mandado há poucos minutos (está logo acima na conversa): não mande de novo e não repita os itens — responda só ao que o cliente perguntou; se não houver outra pergunta, diga numa frase que o resumo está logo acima e a situação do pedido.`,
      };
    const enviado = await this.enviarResumo(ctx, resumo.texto);
    // Gravado ANTES de responder (nunca lança): a mensagem pronta repetida logo depois já acha o "mandei há pouco".
    await gravarEnvio(this.db, {
      tenantId,
      pedidoId: String(ped.id),
      destino: 'cliente_whatsapp',
      acao: ACAO_DO_RESUMO,
      resultado: enviado ? 'enviado' : 'nao_enviado',
      motivo: enviado
        ? corpo.chegada
          ? 'o resumo do pedido, na chegada do cliente pelo cardápio'
          : 'o resumo do pedido, a pedido do cliente na conversa'
        : 'o resumo não saiu pelo envio direto: o atendente manda o texto na resposta',
    });
    return enviado
      ? { ok: true, numero: resumo.numero, situacao: resumo.situacao, jaMandou: resumo.texto, orientacao: ORIENTACAO_JA_MANDOU }
      : {
          ok: true,
          numero: resumo.numero,
          situacao: resumo.situacao,
          resumo: resumo.texto,
          orientacao: 'O resumo não saiu pelo envio direto: mande o texto de resumo exatamente como veio, numa mensagem só.',
        };
  }

  /** O pedido deste telefone (ou da ficha do cliente) para o resumo — ver `resumoDoPedidoFeito`. */
  private async pedidoParaOResumo(ctx: Contexto, cli: ClienteDaConversa, { numero, chegada }: { numero: string; chegada: boolean }): Promise<any | null> {
    const tenantId = ctx.cfg.tenantId;
    const chave = ctx.conversa.chave;
    const doTelefone = or(
      sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone}`)} = ${chave}`,
      sql`${sqlChaveTelefone(sql`${pedidoExterno.clienteTelefone2}`)} = ${chave}`,
      ...(cli?.id ? [eq(pedidoExterno.clienteId, cli.id)] : []),
    );
    // Sem algarismo no que a IA mandou ("o último", "meu pedido"): o mais recente, como sem número.
    const dito = numero ? numeroDoClienteDito(numero) : null;
    if (dito) {
      const achado = await procurarPeloNumero(
        dito.procurado,
        colunasDaTabela(pedidoExterno),
        (onde) =>
          this.db
            .select()
            .from(pedidoExterno)
            .where(
              and(
                eq(pedidoExterno.tenantId, tenantId),
                onde,
                doTelefone,
                isNull(pedidoExterno.deletedAt),
                gte(pedidoExterno.criadoEm, sql`now() - interval '3 days'`),
              ),
            )
            .orderBy(desc(pedidoExterno.criadoEm))
            .limit(1),
        { codigoPrimeiro: true },
      );
      return achado.linhas[0] ?? null;
    }
    // O em andamento vem antes do encerrado na ORDEM (V39: a escolha no SQL, não depois do `limit`); entre eles, o mais novo.
    const [recente] = await this.db
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.tenantId, tenantId),
          doTelefone,
          isNull(pedidoExterno.deletedAt),
          gte(pedidoExterno.criadoEm, chegada ? sql`now() - interval '1 hour'` : sql`now() - interval '24 hours'`),
        ),
      )
      .orderBy(sql`(${pedidoExterno.status} in ('concluido', 'entregue', 'cancelado'))`, desc(pedidoExterno.criadoEm), desc(pedidoExterno.id))
      .limit(1);
    return recente ?? null;
  }

  // ───────────────────────── o estado ─────────────────────────

  /**
   * Os produtos que o cliente mais pede (os itens dos últimos 10 pedidos não cancelados, do mais pedido para o menos) —
   * a sugestão do "mais alguma coisa?" oferece primeiro o que ele costuma levar (Bloco 1 do plano de 31/10/2026).
   */
  private async preferidosDoCliente(ctx: Contexto, clienteId: string): Promise<string[]> {
    const rows = await this.db
      .select({ itens: pedidoExterno.itens })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, ctx.cfg.tenantId), eq(pedidoExterno.clienteId, clienteId), ne(pedidoExterno.status, 'cancelado')))
      .orderBy(desc(pedidoExterno.criadoEm))
      .limit(10);
    const conta = new Map<string, number>();
    for (const r of rows)
      for (const it of Array.isArray(r.itens) ? (r.itens as any[]) : [])
        if (it?.produtoId) conta.set(String(it.produtoId), (conta.get(String(it.produtoId)) ?? 0) + (Number(it.quantidade) || 1));
    return [...conta.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }

  /**
   * A sugestão do fim dos itens: bebida se o pedido não tem (o trio com refri tem); senão sobremesa; senão porção. Do papel
   * escolhido, primeiro o que o cliente costuma pedir (`preferidos`), depois os destaques da loja.
   */
  private sugestao(menu: any, linhas: Linha[], produtos: Map<string, any>, preferidos: string[] = []): EstadoDaConducao['sugestao'] {
    const lugar = (id: string) => {
      const i = preferidos.indexOf(id);
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    const cats = new Map<string, string>((menu?.categorias ?? []).map((c: any) => [c.id, c.nome]));
    const papelDo = (p: any) => papelDaCategoria(cats.get(p?.categoriaId));
    const tem = { bebida: false, sobremesa: false, porcao: false };
    for (const l of linhas) {
      const p = produtos.get(l.produtoId);
      if (!p) continue;
      const papel = papelDo(p);
      if (papel) tem[papel] = true;
      // O trio leva a bebida escolhida numa etapa de bebida ("Escolha a Bebida").
      for (const g of Array.isArray(p.grupos) ? p.grupos : []) {
        const ws = palavrasDe(g?.nome);
        if (GRUPOS.bebida.some((w) => ws.has(w)) && (g.opcoes ?? []).some((o: any) => (l.complementos ?? []).includes(o.id))) tem.bebida = true;
      }
    }
    for (const papel of ['bebida', 'sobremesa', 'porcao'] as const) {
      if (tem[papel]) continue;
      const ofertas = (menu?.produtos ?? [])
        .filter((p: any) => !p.esgotado && papelDo(p) === papel)
        .sort((a: any, b: any) => lugar(a.id) - lugar(b.id) || Number(!!b.destaque) - Number(!!a.destaque))
        .slice(0, 3)
        .map((p: any) => opcaoComDetalhe(String(p.nome), reais(p.precoVenda)));
      if (ofertas.length) return { papel, opcoes: ofertas };
    }
    return null;
  }

  /**
   * O passo final: o resumo para conferir (com os botões) e o que fazer com cada resposta. `repetido`: o resumo desta
   * versão perguntou do PEDIDO IGUAL (mig 360) — os botões são outros. `confirmado`: o cliente já confirmou ESTA versão
   * (B13 da 2ª rodada da .f108, ERR-2150: o "1" estava anotado, o pedido dizia só "falta confirmar", e o atendente perguntou de novo).
   */
  private passoDeConfirmar(enviado: boolean, repetido = false, confirmado = false): Falta {
    if (enviado && confirmado)
      return {
        campo: 'confirmar',
        pergunta:
          'O CLIENTE JÁ CONFIRMOU este resumo. Chame registrar_pedido AGORA, sem perguntar de novo e sem escrever nada antes. Só não registre se a última mensagem dele pede para mudar alguma coisa ou desistir: aí faça o que ele pediu.',
        opcoes: repetido ? OPCOES_DO_REPETIDO : OPCOES_DA_CONFERENCIA,
        comoResponder: 'registrar_pedido agora.',
        confirmado: true,
      };
    if (repetido)
      return {
        campo: 'confirmar',
        pergunta: enviado
          ? 'O RESUMO PARA CONFERIR JÁ FOI ENVIADO ao cliente pelo Regem, com o AVISO DE PEDIDO IGUAL (ele já fez um pedido igual há pouco) e os botões "Sim, quero os dois", "Não, foi repetido" e "Quero mudar algo". Não repita o resumo nem ponha OPCOES: não escreva nada sobre ele (a sua resposta pode ficar vazia) — só responda ao que o cliente perguntou de outro assunto.'
          : 'O pedido está completo e o cliente já fez um pedido igual há pouco: o Regem manda o resumo com a pergunta.',
        opcoes: OPCOES_DO_REPETIDO,
        comoResponder:
          '"Sim, quero os dois" (ou 1): registrar_pedido; "Não, foi repetido" (ou 2) — e também "foi engano", "não quero outro", "já pedi", mesmo com "registra só este" junto: cancelar_pedido com motivo = "pedido repetido", sem perguntar de novo, e diga que não registrou de novo e que o pedido anterior — o mesmo, com os mesmos itens — segue normalmente (B15 da 22ª rodada, ERR-1446); "Quero mudar algo" (ou 3): pergunte o que mudar.',
      };
    return {
      campo: 'confirmar',
      pergunta: enviado
        ? 'O RESUMO PARA CONFERIR JÁ FOI ENVIADO ao cliente pelo Regem, com os botões "Pode registrar", "Pôr observação" e "Quero mudar algo". Não repita o resumo nem ponha OPCOES: não escreva nada sobre ele (a sua resposta pode ficar vazia) — só responda ao que o cliente perguntou de outro assunto.'
        : 'O pedido está completo: o Regem manda o resumo para conferir com os botões.',
      opcoes: OPCOES_DA_CONFERENCIA,
      comoResponder:
        '"Pode registrar" (ou 1): registrar_pedido; "Pôr observação" (ou 2): pergunte a observação (ex.: interfone ruim, ligar ao chegar, não buzinar) e use mexer_no_pedido com acao = observacao_do_pedido e observacao = o texto; "Quero mudar algo" (ou 3): pergunte o que mudar.',
    };
  }

  /**
   * O pedido como está: cada item com o preço (as contas do cardápio), a entrega com a taxa, o pagamento com o troco, o
   * total, o que falta (na ordem) e a PRÓXIMA pergunta (`proximo`). Também devolve o resumo para conferir.
   */
  private async calcular(ctx: Contexto, menu: any, c: Carrinho | null, cli: ClienteDaConversa) {
    const linhas: Linha[] = Array.isArray(c?.itens) ? (c!.itens as Linha[]) : [];
    const produtos = new Map<string, any>((menu?.produtos ?? []).map((p: any) => [p.id, p]));
    const avisos: string[] = [];
    const conducao: EstadoDaConducao['linhas'] = [];
    const prontas: Linha[] = [];
    let bloqueado = false;
    for (const l of linhas) {
      const p = produtos.get(l.produtoId);
      if (!p) {
        const bebida = bebidaQueSaiu(menu, l.produtoId);
        avisos.push(bebida ? `O item ${l.linha} (${bebida.nome}) sai do pedido. ${BEBIDA_SO_NA_LOJA_AO_ATENDENTE}` : `O item ${l.linha} saiu do cardápio: tire do pedido.`);
        bloqueado = true;
      } else if (p.esgotado) {
        avisos.push(`O item ${l.linha} (${p.nome}) esgotou agora: tire do pedido ou troque.`);
        bloqueado = true;
      } else {
        const faltam = escolhasQueFaltam(p, l);
        if (!faltam.length) prontas.push(l);
        conducao.push({
          linha: l.linha,
          produto: String(p.nome),
          faltaEscolher: faltam.map((x) => ({ grupo: x.grupo, opcoes: x.opcoes })),
          extrasPendentes: !l.extras && pedeExtras(p, this.nomeDaCategoria(menu, p)),
          adicionais: adicionaisDoItem(p, l.complementos),
        });
      }
    }
    // O preço das linhas prontas pelas contas do pedido do cardápio. Falhou todo junto: confere uma a uma para dizer qual.
    const precos = new Map<number, { descricao: string; unitario: number; quantidade: number }>();
    let subtotalCent = 0;
    // Os itens precificados (o formato do pedido do cardápio): o prêmio de produto da fidelidade confere por eles.
    let itensPrecificados: any[] = [];
    if (prontas.length) {
      const precificar = async (ls: Linha[]) => {
        const { porId, faixasAtacado } = await this.cardapio.conferirProdutosDoPedido(ctx.cfg, itensDoPedido(ls), { tipo: (c?.entrega as any)?.tipo ?? null });
        return this.cardapio.precificarItensDoPedido(ctx.cfg, itensDoPedido(ls), porId, faixasAtacado);
      };
      try {
        const { itensOut, totalCent } = await precificar(prontas);
        subtotalCent = totalCent;
        itensPrecificados = itensOut;
        itensOut.forEach((it: any, i: number) => precos.set(prontas[i].linha, { descricao: it.descricao, unitario: it.precoUnitario, quantidade: it.quantidade }));
      } catch {
        bloqueado = true;
        for (const l of prontas) {
          try {
            const { itensOut, totalCent } = await precificar([l]);
            subtotalCent += totalCent;
            precos.set(l.linha, { descricao: itensOut[0].descricao, unitario: itensOut[0].precoUnitario, quantidade: itensOut[0].quantidade });
          } catch (e: any) {
            avisos.push(`Item ${l.linha}: ${e?.message ?? 'não deu para conferir'}`);
          }
        }
      }
    }
    const subtotal = paraReais(subtotalCent);

    // Entrega e taxa (a mesma conta do cardápio); fora da área de novo (a loja mudou a lista ou as faixas) → falta.
    const { oferecidos, abertos: abertosAgora } = this.tipos(menu);
    // O pedido AGENDADO (D4c): os tipos que a loja oferece valem — ele é para depois, não importa se fecha agora.
    const abertos = agendamentoDoCarrinho(c) ? oferecidos : abertosAgora;
    const agendadoPara = agendadoParaTexto(c);
    const en: any = c?.entrega ?? null;
    let tipo: 'entrega' | 'retirada' | null = en?.tipo === 'entrega' || en?.tipo === 'retirada' ? en.tipo : null;
    if (!tipo && oferecidos.length === 1) tipo = oferecidos[0];
    // O pedido que começou antes do fechamento (D3) ou da pausa: o resumo segue até 10 min depois, pela MESMA regra do registro. O tipo na
    // tolerância conta como ABERTO em tudo o que vem depois: na noite de 25/12/2026, com o pedido agendado ligado, a condução via
    // "nenhum tipo aberto" e trocava o "Pode registrar" de um pedido pronto por horários do dia seguinte. Sem o tipo dito, vale o
    // que estiver na tolerância (o cliente ainda escolhe entre entrega e retirada).
    let tolerancia: { fechouEm: Date; ate: Date; pausa?: true } | null = null;
    const naTolerancia: ('entrega' | 'retirada')[] = [];
    if (linhas.length)
      for (const t of tipo ? [tipo] : oferecidos) {
        if (abertos.includes(t)) continue;
        const ate = await this.cardapio.terminaDepoisDoFechamento(ctx.token, t, quandoEntraram(c?.itens as Linha[]));
        if (!ate) continue;
        naTolerancia.push(t);
        if (!tolerancia || ate.ate < tolerancia.ate) tolerancia = ate;
      }
    const abertosDoPedido = [...abertos, ...naTolerancia];
    // Quem não busca os pedidos (mig 629): só o Pix agora, ou a retirada não vale — a mesma regra do registro, dita aqui antes.
    const naRetirada = tipo === 'retirada' ? await this.recusaDaRetirada(ctx, false) : null;
    const soPix = soPixNoPedido(menu, c) || naRetirada?.code === 'RETIRADA_PAGAR_ANTES';
    if (naRetirada?.code === 'RETIRADA_INDISPONIVEL') {
      avisos.push(naRetirada.message);
      bloqueado = true;
    }
    if (tipo && !abertosDoPedido.includes(tipo)) {
      avisos.push(menu?.pausa ? textoDaRecusa(menu.pausa) : `${tipo === 'entrega' ? 'A entrega' : 'A retirada'} está fechada agora.`);
      bloqueado = true;
    }
    let taxa = 0;
    let taxaCheia = 0;
    let foraDaArea = false;
    // A taxa já se sabe (o endereço dentro da área)? Sem ela, o cupom de frete segue valendo no resumo (PROMO-R1-45).
    let taxaConhecida = false;
    if (tipo === 'entrega' && en?.tipo === 'entrega' && en.rua && en.numero) {
      if (porPonto(menu) || (en.bairroId && (menu?.bairros ?? []).some((b: any) => b.id === en.bairroId))) {
        const t = await this.cardapio.taxaDeEntrega(
          ctx.cfg,
          { bairroId: en.bairroId ?? undefined, rua: en.rua, numero: en.numero, bairro: en.bairro ?? undefined, lat: en.lat ?? undefined, lng: en.lng ?? undefined },
          subtotal,
        );
        taxa = t.taxa;
        taxaCheia = t.taxaCheia;
        foraDaArea = t.alemDaUltimaFaixa || (porPonto(menu) && t.semLocalizacao);
        taxaConhecida = !foraDaArea && !t.semLocalizacao;
      } else foraDaArea = true;
    }

    // Bloco 1b (pedido do dono, 31/10/2026): prêmio, cupom e cashback pela MESMA conta do pedido do cardápio
    // (`descontosDoPedido`), só o que o cliente escolheu — o total que ele confere é o que o pedido grava (V74). Com os
    // itens fechados, os benefícios que ele tem e ainda não decidiu viram a pergunta antes do pagamento.
    const ben = beneficiosDe(c?.pagamento);
    const telBen = this.telefoneDosBeneficios(ctx, cli);
    const itensFechadosEProntos = !!c?.itensFechados && linhas.length > 0 && !bloqueado && prontas.length === linhas.length;
    let descontoCent = 0;
    const descontos: { rotulo: string; valor: number }[] = [];
    if (itensFechadosEProntos && (ben.usarCashback === true || ben.cupom || ben.resgateId)) {
      const d = await this.cardapio
        .descontosDoPedido(ctx.cfg, {
          telefone: telBen,
          resgateId: ben.resgateId ?? undefined,
          cupom: ben.cupom ?? undefined,
          usarCashback: ben.usarCashback === true,
          tipo: tipo ?? 'retirada',
          itensOut: itensPrecificados,
          totalCent: subtotalCent,
          telefoneVerificado: true, // o número da conversa (mig 357)
          // O cupom de frete: na retirada não dá nada; na entrega, só com a taxa conhecida e maior que zero (PROMO-R1-45).
          frete: { tipo, taxa: taxaConhecida ? taxa : null },
        })
        .catch((e: any) => {
          // Sem a conta do desconto que o cliente escolheu, o total do resumo não seria o gravado: não registra agora.
          this.logger.warn(`descontos do pedido do robô não calculados: ${e?.message ?? e}`);
          return null;
        });
      if (!d) {
        bloqueado = true;
        avisos.push('Não deu para calcular o desconto agora: peça um instante ao cliente e tente de novo.');
      } else {
        descontoCent = d.descontoCent;
        if (d.freteGratis) taxa = 0; // cupom de frete grátis zera a entrega
        avisos.push(...d.avisos);
        if (ben.cupom && !d.cup.valido && !d.avisos.some((a) => /cupom/i.test(a)))
          avisos.push(`O cupom ${String(ben.cupom).toUpperCase()} não vale neste pedido${d.cup.motivo ? `: ${d.cup.motivo}` : '.'}`);
        // O produto do prêmio que ainda não está no pedido não é recusa: vira a pergunta de qual ele quer (`premioSemProduto`).
        if (ben.resgateId && !((d.premio.desconto || 0) > 0) && !d.premio.semProduto && !d.avisos.some((a) => /fidelidade/i.test(a)))
          avisos.push('O prêmio da fidelidade não vale mais (já foi usado ou venceu): diga ao cliente. O pedido segue sem ele.');
        // O detalhe por benefício, rateado sobre o desconto final como o pedido grava (a soma fecha com o total).
        const partes = [
          { rotulo: `Cupom ${String(d.cup.codigo ?? ben.cupom ?? '').toUpperCase()}`.trim(), cent: d.cup.valido ? paraCentavos(d.cup.desconto || 0) : 0 },
          // O que saiu por conta da loja, e não o nome do plano: ele chega a uma frase inteira (ERR-1977).
          { rotulo: d.premio.produto ? `${DESCONTO_DA_FIDELIDADE} (${d.premio.produto})` : DESCONTO_DA_FIDELIDADE, cent: paraCentavos(d.premio.desconto || 0) },
          { rotulo: 'Cashback', cent: paraCentavos(d.cb.desconto || 0) },
        ].filter((p) => p.cent > 0);
        const rateio = ratearCentavos(
          partes.map((p) => p.cent),
          descontoCent,
        );
        partes.forEach((p, i) => rateio[i] > 0 && descontos.push({ rotulo: p.rotulo, valor: paraReais(rateio[i]) }));
      }
    }
    // Os benefícios que o cliente tem e ainda não decidiu. Se a leitura falhar, a conversa segue sem a pergunta (o
    // cliente só não vê a oferta agora) e o motivo fica no log.
    let beneficiosPendentes: EstadoDaConducao['beneficios'] = null;
    const premioPendente = !ben.premioDecidido && !ben.resgateId;
    if (itensFechadosEProntos && !bloqueado && (ben.usarCashback === undefined || premioPendente)) {
      const restanteCent = Math.max(0, subtotalCent - descontoCent);
      const b = await this.cardapio.beneficiosDoCliente(ctx.cfg, telBen, paraReais(restanteCent)).catch((e: any) => {
        this.logger.warn(`benefícios do cliente não lidos (a pergunta do cashback e do prêmio fica para depois): ${e?.message ?? e}`);
        return null;
      });
      const premios = b && premioPendente ? premiosParaPerguntar(b.premios, itensPrecificados, subtotal, menu?.produtos ?? []) : [];
      const cash = b && ben.usarCashback === undefined ? b.cashbackParaUsar : 0;
      if (premios.length || cash > 0)
        beneficiosPendentes = {
          premios,
          cashbackParaUsar: cash,
          totalComCashback: paraReais(Math.max(0, restanteCent - paraCentavos(cash)) + paraCentavos(taxa)),
        };
    }
    // O prêmio que ele quis usar é de um produto que ainda não está no pedido (ERR-1977)? Vale com os itens abertos também ("quero usar
    // o meu prêmio" na primeira mensagem). A leitura que falha só não faz a pergunta: o desconto se confere no fechamento.
    const produtoQueFalta = ben.resgateId
      ? await this.cardapio.produtoDoPremioQueFalta(ctx.cfg, ben.resgateId, telBen, linhas).catch((e: any) => {
          this.logger.warn(`produto do prêmio não conferido: ${e?.message ?? e}`);
          return null;
        })
      : null;
    const premioSemProduto = produtoQueFalta
      ? {
          recompensa: produtoQueFalta.recompensa,
          opcoes: produtoQueFalta.produtos.map((p) => produtos.get(p.id)).flatMap((p) => (p && !p.esgotado ? [String(p.nome)] : [])),
        }
      : null;
    const totalCent = Math.max(0, subtotalCent - descontoCent) + paraCentavos(taxa);
    const total = paraReais(totalCent);
    // O desconto cobriu o pedido inteiro, com a entrega já calculada (ERR-1978): não há o que pagar, nem forma nem troco a perguntar.
    const nadaAPagar = itensFechadosEProntos && descontoCent > 0 && totalCent <= 0 && (tipo === 'retirada' || (tipo === 'entrega' && taxaConhecida));
    // O cashback que o pedido vai dar (a mesma conta do crédito na confirmação): só com os itens fechados. Só informa: a
    // previsão que falha não aparece, e o crédito de verdade acontece na confirmação do pedido do mesmo jeito.
    const ganho = itensFechadosEProntos
      ? await this.cardapio.previsaoDoCashback(ctx.cfg.tenantId, total, taxa).catch((e: any) => {
          this.logger.warn(`previsão do cashback do pedido não calculada: ${e?.message ?? e}`);
          return { valor: 0, pontos: 0 };
        })
      : { valor: 0, pontos: 0 };

    // Pagamento: a forma ainda é do cardápio? O troco ainda cobre o total?
    const pg = (c?.pagamento as PagamentoDoCarrinho | null) ?? null;
    const formas = formasDoRobo(menu, tipo, soPix);
    const formaServe = !!pg && formas.some((f) => f.forma === pg.forma);
    if (naRetirada?.code === 'RETIRADA_PAGAR_ANTES' && !formaServe && !nadaAPagar) avisos.push(naRetirada.message);
    let trocoRuim = false;
    if (pg && formaServe && !nadaAPagar && pg.trocoPara != null && pg.trocoPara < total) {
      avisos.push(`O troco para ${reais(pg.trocoPara)} não cobre o total de ${reais(total)}: pergunte de novo.`);
      trocoRuim = true;
    }
    const nome = c?.clienteNome ?? cli?.nome ?? null;
    const ultimo = cli?.ultimo ? { n: cli.ultimo, texto: this.textoDoSalvo(cli.enderecos[cli.ultimo - 1]) } : null;
    // O "mais alguma coisa?" (Bloco 1 do plano de 31/10/2026): a troca do lanche pelo trio dele e a sugestão pelo que o
    // cliente costuma pedir — só se lê o histórico quando a pergunta ainda vai ser feita.
    const ofereceMais = linhas.length > 0 && !c?.itensFechados;
    const preferidos = ofereceMais && cli?.id ? await this.preferidosDoCliente(ctx, cli.id) : [];
    const ehTrio = (p: any) => /^(trio|combo)\b/.test(normalizar(p?.nome));
    let trocaPorTrio: EstadoDaConducao['trocaPorTrio'] = null;
    for (const l of ofereceMais ? linhas : []) {
      const lanche = produtos.get(l.produtoId);
      const trio = trioDoLanche(menu, lanche);
      if (!trio) continue;
      const jaTemOTrio = linhas.some((x) => {
        const p = produtos.get(x.produtoId);
        return ehTrio(p) && nucleoDoNome(p?.nome) === nucleoDoNome(trio.nome);
      });
      const dif = paraReais(paraCentavos(Number(trio.precoVenda) || 0) - paraCentavos(Number(lanche.precoVenda) || 0));
      if (jaTemOTrio || dif <= 0) continue;
      trocaPorTrio = { linha: Number(l.linha), opcao: opcaoComDetalhe(`Trocar pelo ${trio.nome}`, `+${reais(dif)}`) };
      break;
    }
    // A loja FECHADA agora que aceita agendamento (D4c, G4): os horários livres mais perto viram a pergunta "para quando?".
    // Só lê as janelas quando a pergunta pode sair (itens no pedido, sem horário, nenhum tipo aberto).
    let horariosParaAgendar: string[] | null = null;
    if (linhas.length && !abertosDoPedido.length && !agendamentoDoCarrinho(c) && menu?.loja?.agendado?.ativo) {
      const j = await this.cardapio.janelasLivresParaORobo(ctx.token, tipo ?? oferecidos[0] ?? 'entrega', 9).catch((e: any) => {
        this.logger.warn(`horários do agendado não lidos (o robô diz que a loja está fechada): ${e?.message ?? e}`);
        return null;
      });
      const rotulos = (j?.dias ?? []).flatMap((d) => d.horas.map((h) => rotuloDaJanela(`${d.dia}T${h}`))).slice(0, 9);
      horariosParaAgendar = rotulos.length ? rotulos : null;
    }
    // O MÍNIMO DA ENTREGA com o item que completa (B10 da 14ª rodada da avaliação, 04/12/2026): já na primeira anotação, sem esperar o
    // endereço — o atendente lê `minimoDaEntrega` e sugere o item que o Regem escolheu (`itemQueCompletaOMinimo`).
    const pedidoMinimo = menu?.loja?.pedidoMinimo != null ? Number(menu.loja.pedidoMinimo) : null;
    const faltaMinimoCent = pedidoMinimo != null && pedidoMinimo > 0 ? paraCentavos(pedidoMinimo) - subtotalCent : 0;
    const minimoAberto = linhas.length > 0 && faltaMinimoCent > 0 && (tipo === 'entrega' || (tipo == null && abertosDoPedido.includes('entrega')));
    const catsDoMinimo = new Map<string, string>((menu?.categorias ?? []).map((x: any) => [x.id, x.nome]));
    const completa = minimoAberto
      ? itemQueCompletaOMinimo(
          (menu?.produtos ?? []).map((p: any) => ({
            nome: String(p.nome),
            precoVenda: p.precoVenda,
            esgotado: !!p.esgotado,
            destaque: !!p.destaque,
            papel: papelDaCategoria(catsDoMinimo.get(p.categoriaId)),
          })),
          faltaMinimoCent,
        )
      : null;
    const completaOMinimo = completa
      ? `${opcaoComDetalhe(completa.nome, reais(completa.preco))} (o pedido fica ${reais(paraReais(subtotalCent + paraCentavos(completa.preco)))})`
      : null;
    const falta: Falta[] = conducaoDoPedido({
      linhas: conducao,
      itensFechados: !!c?.itensFechados,
      sugestao: this.sugestao(menu, linhas, produtos, preferidos),
      trocaPorTrio,
      tipo,
      tiposAbertos: abertosDoPedido,
      entrega: en,
      enderecoForaDaArea: foraDaArea,
      ultimoEndereco: ultimo,
      enderecosSalvos: cli?.enderecos.length ?? 0,
      subtotal,
      pedidoMinimo,
      completaOMinimo,
      completaOMinimoOpcao: completa ? opcaoComDetalhe(completa.nome, reais(completa.preco)) : null,
      nome,
      pagamento: pg && !trocoRuim ? pg : pg ? { ...pg, trocoPara: null, semTroco: false } : null,
      pagamentoServe: formaServe,
      opcoesDePagamento: opcoesDePagamento(menu, tipo, soPix).map((o) => opcaoComDetalhe(o.titulo, o.detalhe)),
      total,
      beneficios: beneficiosPendentes,
      premioSemProduto,
      nadaAPagar,
      horariosParaAgendar,
    });
    const podeRegistrar = !falta.length && !bloqueado && linhas.length > 0;
    const formaNome = nadaAPagar ? NADA_A_PAGAR : pg && formaServe ? this.nomeDaForma(menu, tipo, pg) : null;
    const proximo = podeRegistrar
      ? this.passoDeConfirmar(
          !!c && c.resumoVersao === c.versao,
          !!c && c.resumoVersao === c.versao && c.repetidoVersao === c.versao,
          !!c && c.confirmadoVersao === c.versao,
        )
      : (falta[0] ?? null);
    const outros =
      proximo?.campo === 'endereco' && (cli?.enderecos.length ?? 0) > 1
        ? [...cli!.enderecos.map((e, i) => opcaoComDetalhe(`Endereço ${i + 1}`, this.textoDoSalvo(e))), 'Cadastrar novo endereço']
        : null;

    // A frase de ciência entra no resumo de quem ainda não a recebeu; o registro confere de novo antes de gravar.
    const ciencia = podeRegistrar && (await faltaACiencia(this.db, ctx.cfg.tenantId, cli?.id)) ? CIENCIA_NA_CONVERSA.texto : null;
    const paraConferir = textoParaConferir({
      itens: linhas.map((l) => {
        const pr = precos.get(l.linha);
        return {
          quantidade: l.quantidade,
          descricao: pr?.descricao ?? produtos.get(l.produtoId)?.nome ?? '(fora do cardápio)',
          observacao: l.observacao ?? null,
          totalCent: pr ? paraCentavos(pr.unitario) * pr.quantidade : null,
        };
      }),
      subtotal,
      tipo,
      endereco: en?.tipo === 'entrega' ? { rua: en.rua, numero: en.numero, bairro: en.bairro ?? null, referencia: referenciaParaOPedido(en.referencia) ?? null } : null,
      taxa,
      descontos,
      total,
      cashbackGanho: ganho.valor,
      pontosGanhos: ganho.pontos,
      formaNome,
      trocoPara: nadaAPagar ? null : (pg?.trocoPara ?? null),
      semTroco: !nadaAPagar && !!pg?.semTroco,
      observacao: c?.observacao ?? null,
      agendadoPara,
      ciencia,
    });

    const visao = {
      versao: c?.versao ?? 0,
      proximo,
      itens: linhas.map((l) => {
        const p = produtos.get(l.produtoId);
        const pr = precos.get(l.linha);
        return {
          linha: l.linha,
          quantidade: l.quantidade,
          item: pr?.descricao ?? p?.nome ?? '(fora do cardápio)',
          observacao: l.observacao ?? null,
          precoUnitario: pr ? reais(pr.unitario) : null,
          total: pr ? reais(paraReais(paraCentavos(pr.unitario) * pr.quantidade)) : null,
          faltaEscolher: conducao.find((x) => x.linha === l.linha)?.faltaEscolher.map((x) => x.grupo) ?? [],
        };
      }),
      subtotal: reais(subtotal),
      ...(minimoAberto
        ? {
            minimoDaEntrega: {
              pedidoMinimo: reais(pedidoMinimo!),
              faltam: reais(paraReais(faltaMinimoCent)),
              ...(completaOMinimo ? { completa: completaOMinimo } : {}),
              ...(abertosDoPedido.includes('retirada') ? { retiradaSemMinimo: true } : {}),
              comoDizer: comoDizerOMinimo(abertosDoPedido.includes('retirada')),
            },
          }
        : {}),
      entrega:
        tipo === 'retirada'
          ? { tipo: 'retirada', texto: 'Retirada na loja' }
          : tipo === 'entrega'
            ? {
                tipo: 'entrega',
                endereco: textoDoEndereco(en),
                taxa: reais(taxa),
                freteGratis: taxaCheia > 0 && taxa === 0,
                foraDaArea,
              }
            : null,
      nome,
      pagamento:
        pg?.forma && !nadaAPagar
          ? {
              forma: formaNome ?? pg.forma,
              troco: pg.trocoPara != null ? `troco para ${reais(pg.trocoPara)}` : pg.semTroco ? 'sem troco' : null,
            }
          : null,
      ...(nadaAPagar ? { nadaAPagar: 'O desconto cobriu o pedido inteiro: não há o que pagar. Não pergunte a forma de pagamento nem o troco.' } : {}),
      observacao: c?.observacao ?? null,
      // C14/E4 (P1c): o CPF que o cliente pediu na nota — SEMPRE escondido (o documento inteiro nunca vai à IA de volta).
      ...(pg?.cpf ? { cpfNaNota: documentoEscondido(pg.cpf) } : {}),
      ...(agendadoPara ? { agendadoPara } : {}),
      ...(descontos.length ? { descontos: descontos.map((d) => ({ rotulo: d.rotulo, valor: `−${reais(d.valor)}` })) } : {}),
      ...(ben.cupom ? { cupom: String(ben.cupom).toUpperCase() } : {}),
      // B13 da 10ª rodada (03/12/2026): o desconto escolhido (cupom, prêmio, cashback) só entra na conta com os itens fechados;
      // antes, o `total` ainda vem sem ele e o atendente disse "o total ainda aparece R$ 25,90" — e depois se corrigiu.
      ...(!itensFechadosEProntos && (ben.cupom || ben.resgateId || ben.usarCashback === true)
        ? { descontoEntraNoFechamento: 'O desconto escolhido entra no total quando o cliente fechar os itens: até lá, não fale do total nem diga que o desconto não entrou.' }
        : {}),
      ...(ganho.valor > 0 ? { cashbackGanho: reais(ganho.valor) } : {}),
      ...(ganho.pontos > 0 ? { pontosGanhos: ganho.pontos } : {}),
      total: reais(total),
      // A loja acabou de fechar e ESTE pedido ainda termina: a situação da loja, nas instruções, diz "fechada".
      ...(tolerancia ? { terminaDepoisDoFechamento: textoDoFechamento(tolerancia) } : {}),
      falta: falta.map((f) => ({ campo: f.campo, pergunta: f.pergunta })),
      podeRegistrar,
      avisos,
      ...(outros ? { enderecosParaEscolher: outros } : {}),
      ...(falta.some((x) => x.campo === 'pagamento') ? { soPeloLink: formasSoPeloLink(menu) } : {}),
    };
    return { visao, total, subtotal, paraConferir, podeRegistrar, formaNome, nadaAPagar, ganho, itensOut: itensPrecificados };
  }

  // ───────────────────────── o resumo para conferir ─────────────────────────

  /**
   * O PEDIDO IGUAL recente do cliente desta conversa (mig 360; pedido do dono, 03/11/2026), como o cliente entende — o
   * número que ele recebeu, a hora e a situação — ou nada. "Mesmo cliente" = o cadastro achado pelo número da conversa.
   * Falha de leitura nunca impede o pedido (fica no log).
   */
  private async pedidoIgualDaConversa(ctx: Contexto, itensOut: unknown): Promise<PedidoIgualNaConversa | null> {
    const aj = ajusteRepetidoDaLinha(ctx.cfg);
    if (!aj.ativo || !Array.isArray(itensOut) || !itensOut.length) return null;
    try {
      const cli = await this.clienteDaConversa(ctx);
      const igual = await procurarPedidoIgual(this.db, {
        tenantId: ctx.cfg.tenantId,
        unidadeId: ctx.cfg.unidadeId ?? null,
        clienteId: cli?.id ?? null,
        itens: itensOut,
        minutos: aj.minutos,
      });
      if (!igual) return null;
      return {
        numero: igual.displayId ?? (igual.numero != null ? String(igual.numero) : null),
        hora: horaDoPedido(igual.criadoEm),
        situacao: situacaoParaOCliente(igual.status),
      };
    } catch (e: any) {
      this.logger.warn(`pedido igual (robô): ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * Manda ao cliente o RESUMO PARA CONFERIR, com os botões "Pode registrar / Pôr observação / Quero mudar algo", e marca
   * a versão que ele recebeu (`resumo_versao`). Conversa pausada (o atendente assumiu): não manda. O envio que falha
   * devolve o texto para o robô mandar (e a versão fica marcada do mesmo jeito: o robô é quem mostra).
   * PEDIDO IGUAL (mig 360): com um pedido igual do mesmo cliente há pouco, o resumo já vem com o aviso e a pergunta
   * ("Sim, quero os dois" / "Não, foi repetido" / "Quero mudar algo"), e a versão fica marcada em `repetido_versao` —
   * o registro só confirma o segundo pedido para a versão em que o cliente VIU a pergunta.
   */
  private async mandarParaConferir(
    ctx: Contexto,
    c: Carrinho,
    calc: { visao: any; paraConferir: string; itensOut?: unknown },
  ): Promise<{ visao: any; enviado: boolean }> {
    if (c.resumoVersao === c.versao) return { visao: calc.visao, enviado: true };
    const pausado = await estadoDaPausa(this.db, ctx.cfg.tenantId, ctx.conversa.telefone)
      .then((e) => e.pausado)
      .catch(() => false);
    if (pausado) return { visao: calc.visao, enviado: false };
    const igual = await this.pedidoIgualDaConversa(ctx, calc.itensOut);
    const texto = igual ? textoParaConferirRepetido(calc.paraConferir, igual) : calc.paraConferir;
    const opcoes = igual ? OPCOES_DO_REPETIDO : OPCOES_DA_CONFERENCIA;
    // Marca ANTES de enviar (mig 431): o "Pode registrar" pode chegar antes de este update terminar, e o anotador só anota a
    // confirmação de um resumo marcado. Um resumo novo zera a confirmação: o cliente confirma o que está vendo AGORA (o
    // reenvio com o aviso do pedido igual pede o "Sim, quero os dois", nunca o "sim" dado antes do aviso).
    await this.db.execute(
      sql`update robo_carrinho set resumo_versao = ${c.versao}, repetido_versao = ${igual ? c.versao : null}, confirmado_versao = null
           where id = ${c.id}::uuid and versao = ${c.versao} and status = 'aberto'`,
    );
    const enviado = await this.enviarComBotoes(ctx, texto, opcoes);
    const visao = enviado
      ? { ...calc.visao, proximo: this.passoDeConfirmar(true, !!igual), resumoEnviado: true, jaMandou: texto, ...(igual ? { pedidoIgual: igual } : {}) }
      : {
          ...calc.visao,
          resumoEnviado: false,
          resumoParaConferir: texto,
          ...(igual ? { pedidoIgual: igual } : {}),
          orientacao: `O resumo não saiu por aqui: mande o texto de resumoParaConferir exatamente como veio, terminando com OPCOES: ${opcoes.join(' | ')}`,
        };
    return { visao, enviado };
  }

  /** Texto com botões pela via da loja (oficial: botões, e texto + botões quando passa do limite; QR: menu numerado). */
  private async enviarComBotoes(ctx: Contexto, texto: string, opcoes: string[]): Promise<boolean> {
    try {
      const ops = opcoes.map((titulo) => ({ titulo }));
      if ((ctx.cfg.provedor ?? 'evolution') === 'cloud') {
        if (texto.length <= 1000) await this.cloud.enviarOpcoes(ctx.cfg.tenantId, ctx.conversa.telefone, texto, ops);
        else {
          const corpo = texto.split('\n');
          const pergunta = corpo.pop() || 'Está tudo certo? 👇';
          await this.cloud.enviarTexto(ctx.cfg.tenantId, ctx.conversa.telefone, corpo.join('\n').trim());
          await this.cloud.enviarOpcoes(ctx.cfg.tenantId, ctx.conversa.telefone, pergunta, ops);
        }
      } else await this.evolution.enviar(ctx.cfg.tenantId, ctx.conversa.telefone, menuNumerado(texto, ops));
      return true;
    } catch (e: any) {
      this.logger.warn(`resumo para conferir não enviado (o robô manda o texto): ${e?.message ?? e}`);
      return false;
    }
  }

  // ───────────────────────── registrar (F4) ─────────────────────────

  /**
   * Registra o pedido que o cliente confirmou: pelo MESMO caminho do cardápio online (`receberPedido`, com o id do
   * carrinho de chave de idempotência — repetir não cria outro). Só registra a versão cujo resumo o cliente RECEBEU
   * (`resumo_versao`); a versão que a IA manda não conta mais (F5). Manda ao cliente o RESUMO por escrito (sempre
   * texto, mesmo na conversa por áudio) e devolve o número e a situação real do pedido.
   */
  async registrar(ctx: Contexto, _dto: { versao?: unknown }) {
    const menu = await this.cardapio.menu(ctx.token);
    const cli = await this.clienteDaConversa(ctx);
    const c = await this.carrinhoAberto(ctx);
    if (!c) return { ...recusa('sem_pedido', 'Não há pedido em montagem.'), pedido: (await this.calcular(ctx, menu, null, cli)).visao };
    const calc = await this.calcular(ctx, menu, c, cli);
    const est = calc.visao;
    if (!calc.podeRegistrar)
      return { ...recusa('falta', 'O pedido ainda não está completo: siga o proximo.', { proximo: est.proximo, avisos: est.avisos }), pedido: est };
    // O cliente ainda não recebeu o resumo DESTA versão: manda agora e espera ele tocar em "Pode registrar".
    if (c.resumoVersao !== c.versao) {
      const m = await this.mandarParaConferir(ctx, c, calc);
      return {
        ...recusa(
          'conferir',
          m.enviado
            ? 'O cliente ainda não tinha recebido o resumo deste pedido: o Regem mandou agora, com os botões. Não escreva nada sobre ele (a sua resposta pode ficar vazia) e espere ele tocar em "Pode registrar".'
            : 'O cliente ainda não recebeu o resumo deste pedido: mande o resumoParaConferir e espere a confirmação.',
        ),
        pedido: m.visao,
      };
    }
    // O CLIENTE confirmou ESTE resumo? (mig 431 — o documento do dono de 16/11/2026): o Regem anotou ao RECEBER a mensagem
    // dele ("Pode registrar", "1", um sim claro) — a leitura que a IA faz da conversa não basta.
    if (c.confirmadoVersao !== c.versao) return { ...recusa('confirmar', MENSAGEM_SEM_CONFIRMACAO), pedido: est };

    // Trava o carrinho até o fim (outra mensagem do mesmo cliente espera) e confere a versão e a confirmação de novo, já
    // travado.
    const falha: { msg: string | null; repetido?: boolean; semConfirmacao?: boolean } = { msg: null };
    const cienciaNaConversa = calc.paraConferir.includes(CIENCIA_NA_CONVERSA.texto);
    const resultado = await this.db.transaction(async (tx: any) => {
      const [linha] = linhasDe(
        await tx.execute(sql`select * from robo_carrinho where id = ${c.id}::uuid and status = 'aberto' for update`),
      );
      if (!linha || Number(linha.versao) !== c.versao) return null;
      if (Number(linha.confirmado_versao) !== c.versao) {
        falha.semConfirmacao = true;
        return null;
      }
      const en: any = c.entrega ?? {};
      // Vazio só no pedido que o desconto cobriu inteiro (ERR-1978): ele não pergunta a forma, e o `receberPedido` confere de novo.
      const pg = c.pagamento as PagamentoDoCarrinho | null;
      const r: any = await this.cardapio.receberPedido(ctx.token, {
        clientRef: `robo-whatsapp-${c.id}`,
        // PEDIDO IGUAL (mig 360): o "Sim, quero os dois" só vale para a versão em que o cliente VIU a pergunta.
        confirmarRepetido: Number(linha.repetido_versao) === c.versao,
        cliente: est.nome ?? 'Cliente',
        // O telefone como o cadastro guarda (o do cadastro achado; senão a chave, com o nono dígito): sem isso o
        // número sem o 9 do WhatsApp criava um segundo cadastro (ERR-134/135).
        telefone: cli?.telefone ?? ctx.conversa.chave,
        // O tipo do resumo (a loja que só faz um tipo não pergunta: vem dele).
        tipo: en.tipo ?? est.entrega?.tipo,
        rua: en.tipo === 'entrega' ? en.rua : undefined,
        numero: en.tipo === 'entrega' ? en.numero : undefined,
        referencia: en.tipo === 'entrega' ? referenciaParaOPedido(en.referencia) : undefined,
        bairroId: en.tipo === 'entrega' && !porPonto(menu) ? (en.bairroId ?? undefined) : undefined,
        // O bairro que o cliente disse (ERR-1873): na loja por ponto, sem a rua no mapa, a área sai dele — a MESMA conta da conversa.
        bairro: en.tipo === 'entrega' && porPonto(menu) ? (en.bairro ?? undefined) : undefined,
        lat: en.tipo === 'entrega' && en.lat != null ? Number(en.lat) : undefined,
        lng: en.tipo === 'entrega' && en.lng != null ? Number(en.lng) : undefined,
        formaPagamento: calc.nadaAPagar ? undefined : pg?.forma,
        trocoPara: calc.nadaAPagar ? undefined : (pg?.trocoPara ?? undefined),
        // C14/E4 (P1c, CPF-2): o CPF que o cliente pediu na nota — o MESMO campo do checkout do cardápio (confere os dígitos e
        // grava no pedido e no cadastro).
        ...(pg?.cpf ? { cpf: pg.cpf } : {}),
        // Os benefícios que o cliente escolheu na conversa (Bloco 1b): o total gravado sai da mesma conta do resumo que
        // ele confirmou (`descontosDoPedido`). Sem "usar", o saldo fica guardado.
        usarCashback: beneficiosDe(pg).usarCashback === true,
        cupom: beneficiosDe(pg).cupom ?? undefined,
        resgateId: beneficiosDe(pg).resgateId ?? undefined,
        // A observação GERAL do pedido ("Pôr observação" no resumo) vai para o pedido (mig 346): painel, via, entregador.
        observacao: c.observacao ?? undefined,
        // O pedido AGENDADO (D4c, mig 455): o mesmo "Para quando?" do cardápio — o `receberPedido` confere a janela de novo
        // (antecedência, dia, horário da loja, limite) e grava `agendamento` + `retirada_tipo = 'agendado'`.
        ...(en.agendamento ? { agendamento: String(en.agendamento), modoAgendamento: 'agendado' } : {}),
        itens: itensDoPedido(c.itens as Linha[]),
        // O número é o da conversa: o WhatsApp prova (o cupom pessoal e o "só aniversariantes" — mig 357).
        // `avisoNoResumo`: o aceite na hora não manda o "em produção" nem o código à parte — o resumo abaixo é o aviso (um
        // aviso só no aceite, regra do dono de 05/12/2026).
      }, { telefoneVerificado: true, avisoNoResumo: true, itensEm: quandoEntraram(c.itens as Linha[]), cienciaNaConversa }).catch((e: any) => {
        // Recusa do pedido (loja fechou, item esgotou no meio): o carrinho fica aberto e o robô explica.
        if (e instanceof BadRequestException) {
          falha.msg = e.message;
          return null;
        }
        // Um pedido IGUAL apareceu depois do resumo (feito pelo cardápio, por exemplo): pergunta agora (abaixo).
        if (e instanceof ConflictException && (e.getResponse() as any)?.code === 'PEDIDO_REPETIDO') {
          falha.repetido = true;
          return null;
        }
        throw e;
      });
      if (!r) return null;
      await tx
        .update(roboCarrinho)
        .set({ status: 'registrado', pedidoId: r.pedidoId, atualizadoEm: new Date() })
        .where(eq(roboCarrinho.id, c.id));
      return r;
    });
    // PEDIDO IGUAL que apareceu DEPOIS do resumo (mig 360): o Regem manda o resumo de novo, agora com o aviso e a
    // pergunta — nada foi gravado; o "Sim, quero os dois" registra esta versão.
    if (!resultado && falha.repetido) {
      const m = await this.mandarParaConferir(ctx, { ...c, resumoVersao: null } as Carrinho, calc);
      return {
        ...recusa(
          'repetido',
          m.enviado
            ? 'O cliente já fez um pedido IGUAL há pouco: o Regem mandou agora o resumo com o aviso e a pergunta ("Sim, quero os dois" / "Não, foi repetido"). Nada foi registrado. Não escreva nada sobre ele (a sua resposta pode ficar vazia) e espere a resposta.'
            : 'O cliente já fez um pedido IGUAL há pouco: mande o resumoParaConferir exatamente como veio e espere a resposta. Nada foi registrado.',
        ),
        pedido: m.visao,
      };
    }
    if (!resultado && falha.semConfirmacao) return { ...recusa('confirmar', MENSAGEM_SEM_CONFIRMACAO), pedido: est };
    // Recusado (a loja fechou, o item esgotou): a confirmação valia para aquela tentativa. Sem apagar, o pedido voltaria dizendo
    // "o cliente já confirmou, registre agora" ao lado do motivo da recusa, e o atendente insistiria (ERR-2150).
    if (!resultado && falha.msg)
      await this.db.execute(
        sql`update robo_carrinho set confirmado_versao = null where id = ${c.id}::uuid and versao = ${c.versao} and status = 'aberto'`,
      );
    if (!resultado)
      return {
        ...(falha.msg ? recusa('nao_registrado', falha.msg) : recusa('versao', 'O pedido mudou agora: o Regem manda o resumo de novo.')),
        pedido: (await this.calcular(ctx, menu, await this.carrinhoAberto(ctx), cli)).visao,
      };

    const [ped] = await this.db.select().from(pedidoExterno).where(eq(pedidoExterno.id, resultado.pedidoId));
    if ((c.entrega as any)?.tipo === 'entrega' && !(c.entrega as any)?.enderecoId) await this.guardarEndereco(ctx, ped, c.entrega as any);
    const resumo = resumoDoPedido(ped, {
      formaNome: calc.formaNome,
      tempoMin: (c.entrega as any)?.tipo === 'entrega' ? menu?.loja?.tempoEntregaMin : menu?.loja?.tempoRetiradaMin,
      observacao: c.observacao ?? null,
      // O cashback do pedido pela conta do crédito, sobre o total GRAVADO (o que a confirmação credita).
      ganho: await this.cardapio.previsaoDoCashback(ctx.cfg.tenantId, Number(ped?.total ?? 0), Number(ped?.taxaEntrega ?? 0)).catch(() => calc.ganho),
    });
    // As contas são as mesmas: um total diferente do que o cliente viu é defeito a investigar (o gravado vale).
    if (paraCentavos(Number(ped?.total ?? 0)) !== paraCentavos(calc.total))
      this.logger.warn(`pedido do robô ${ped?.id}: total gravado ${ped?.total} diferente do resumo ${calc.total}`);
    const enviado = await this.enviarResumo(ctx, resumo.texto);
    // O aceite que este resumo avisou (um aviso só no aceite, 05/12/2026) fica na linha do tempo do pedido, como o aviso que o
    // Delivery mandaria. Sem o envio direto, o atendente manda o texto na resposta dele.
    if (resumo.aviso && ped?.id)
      void gravarEnvio(this.db, {
        tenantId: ctx.cfg.tenantId,
        pedidoId: String(ped.id),
        destino: 'cliente_whatsapp',
        acao: resumo.aviso,
        resultado: enviado ? 'enviado' : 'nao_enviado',
        motivo: enviado ? 'no resumo do pedido, pelo atendente' : 'o resumo não saiu pelo envio direto: o atendente manda o texto na resposta',
      });
    const pix = !calc.nadaAPagar && (c.pagamento as PagamentoDoCarrinho)?.forma === 'pix' ? await this.mandarPixDoPedido(ctx, ped) : null;
    await this.avisarCpfSemNotaPeloRegem(ctx, ped, (c.pagamento as PagamentoDoCarrinho)?.cpf ?? null, cli);
    return {
      ok: true,
      numero: ped?.displayId ?? resultado.displayId ?? null,
      situacao: resumo.situacao,
      aceito: resumo.aceito,
      resumoEnviado: enviado,
      // Se o resumo não saiu, o robô manda este texto como está.
      resumo: enviado ? null : resumo.texto,
      // Q3 (o jeito): o que saiu, para o atendente tirar da resposta o que só repete o registro.
      ...(enviado ? { jaMandou: resumo.texto } : {}),
      ...(pix ?? {}),
      orientacao:
        (enviado
          ? 'O pedido registrado JÁ FOI ENVIADO ao cliente por escrito (o número, os itens, o total e a situação): não repita nada dele — a sua resposta pode ficar vazia, ou só uma despedida curta que não repita (ex.: "Bom lanche! 🍔").'
          : 'Envie o resumo exatamente como veio.') + (pix?.orientacaoDoPix ? ` ${pix.orientacaoDoPix}` : ''),
    };
  }

  /**
   * CPF-5 (C14/E4, P1c): o pedido registrado com o CPF na nota numa loja que NÃO emite a nota pelo Regem — o CPF já está no pedido
   * e no cadastro; a equipe é avisada pelo aviso que não cala o atendente. A loja que emite: nada (a nota do aceite lê o pedido).
   * Nunca derruba o registro.
   */
  private async avisarCpfSemNotaPeloRegem(ctx: Contexto, ped: any, cpf: string | null, cli: ClienteDaConversa) {
    if (!cpf || !ped?.id || !this.atendimento || !this.delivery) return;
    try {
      if (await this.delivery.lojaEmiteNota(ctx.cfg.tenantId, ped.unidadeId ?? null)) return;
      const numero = String(ped.displayId ?? ped.numero ?? '').replace(/^#/, '').trim() || null;
      const caso = casoDoCpfNaMontagem(numero, cpf);
      await this.atendimento.abrirPeloRobo(ctx.cfg.tenantId, ped.unidadeId ?? ctx.cfg.unidadeId ?? null, {
        tipo: 'outro',
        cliente: cli?.nome ?? ped.clienteNome ?? undefined,
        telefone: ctx.conversa.telefone,
        pedidoId: ped.id,
        pedidoNumero: numero ?? undefined,
        mensagem: caso.mensagem,
        resumo: { ...caso.resumo, humor: null },
        nivel: caso.nivel,
        nivelMotivo: 'CPF na nota pedido pelo cliente',
        naoCala: true,
      } as any);
    } catch (e: any) {
      this.logger.warn(`aviso do CPF na nota (pedido ${ped.id}) não abriu: ${e?.message ?? e}`);
    }
  }

  /**
   * O PIX DO PEDIDO (D4c, G5; desde 26/11/2026 também o pedido NORMAL, não só o agendado): o pedido foi registrado no Pix,
   * aguardando o pagamento — gera a cobrança pelo MESMO caminho da página do pedido (`pagarPedidoPublico`: o gateway da
   * loja, 10 minutos, o cancelamento do não pago) e manda ao cliente o texto e, numa mensagem só, o código copia e cola
   * (como o Pix do adicional). Não saiu? O robô recebe o código para mandar; sem código, a orientação de chamar a equipe.
   * `valeAte` ("22h31"): é a SEGUNDA vez do mesmo código — o prazo é o que resta, não outros 10 minutos.
   */
  private async mandarPixDoPedido(
    ctx: Contexto,
    ped: any,
    valeAte?: string,
  ): Promise<{ pixEnviado: boolean; pixCopiaECola?: string; orientacaoDoPix: string } | null> {
    if (!ped?.id || ped.pago === true) return null;
    // O agendado fica GARANTIDO no horário; o normal SEGUE PARA A LOJA (o pedido Pix nasce "aguardando" o pagamento).
    const agendado = ped.retiradaTipo === 'agendado' || !!ped.agendamento;
    const depoisDoPix = agendado ? 'o pedido fica garantido no horário marcado' : 'o pedido segue para a loja';
    try {
      const r: any = await this.cardapio.pagarPedidoPublico(ctx.token, ped.id);
      if (r?.jaPago || r?.statusPagamento === 'aprovado') return { pixEnviado: false, orientacaoDoPix: 'O pagamento já está aprovado.' };
      const codigo = String(r?.pix?.qrCode ?? '').trim();
      if (!codigo) throw new Error('a cobrança voltou sem o código');
      const texto = [
        `Aqui está ${valeAte ? 'de novo ' : ''}o Pix de ${reais(Number(ped.total ?? 0))} do pedido nº ${ped.displayId ?? ped.numero ?? ''} 👇`,
        `Vale ${valeAte ? `até ${valeAte}` : 'por 10 minutos'}. Assim que o pagamento cair, ${depoisDoPix}.`,
      ].join('\n');
      const ok = (await this.enviarResumo(ctx, texto)) && (await this.enviarResumo(ctx, codigo));
      return ok
        ? { pixEnviado: true, orientacaoDoPix: `O código Pix JÁ FOI ENVIADO: diga só que ${depoisDoPix} quando o Pix entrar, ${valeAte ? `até ${valeAte}` : 'em até 10 minutos'}.` }
        : { pixEnviado: false, pixCopiaECola: codigo, orientacaoDoPix: `Mande o pixCopiaECola numa mensagem só com ele e diga que vale ${valeAte ? `até ${valeAte}` : 'por 10 minutos'}.` };
    } catch (e: any) {
      this.logger.warn(`Pix do pedido ${ped.id} não gerado: ${e?.message ?? e}`);
      return {
        pixEnviado: false,
        orientacaoDoPix: 'O código Pix não saiu agora: diga que o pedido está registrado e que a equipe manda o Pix em instantes, e chame a equipe.',
      };
    }
  }

  /** O endereço novo da entrega vai para o cadastro do cliente (sem repetir rua e número que ele já tem). */
  private async guardarEndereco(ctx: Contexto, ped: any, e: any) {
    try {
      if (!ped?.clienteId) return;
      const ja = await this.db
        .select({ logradouro: clienteEndereco.logradouro, numero: clienteEndereco.numero })
        .from(clienteEndereco)
        .where(and(eq(clienteEndereco.tenantId, ctx.cfg.tenantId), eq(clienteEndereco.clienteId, ped.clienteId)));
      const chave = (r: unknown, n: unknown) => `${normalizar(r)}|${normalizar(n)}`;
      if (ja.some((x) => chave(x.logradouro, x.numero) === chave(e.rua, e.numero))) return;
      await this.db.insert(clienteEndereco).values({
        tenantId: ctx.cfg.tenantId,
        clienteId: ped.clienteId,
        logradouro: e.rua || null,
        numero: e.numero || null,
        bairro: e.bairro || null,
        bairroId: e.bairroId || null,
        referencia: referenciaParaOPedido(e.referencia) ?? null,
        lat: e.lat != null ? String(e.lat) : null,
        lng: e.lng != null ? String(e.lng) : null,
        principal: ja.length === 0,
      });
    } catch (err: any) {
      // O pedido já está gravado: o endereço que não entrou no cadastro só não aparece na próxima vez.
      this.logger.warn(`endereço do pedido ${ped?.id} não guardado no cadastro: ${err?.message ?? err}`);
    }
  }

  /** O resumo por escrito, pela via da loja (API oficial ou Evolution). Falhou: o robô manda o texto (devolvido). */
  private async enviarResumo(ctx: Contexto, texto: string): Promise<boolean> {
    try {
      if ((ctx.cfg.provedor ?? 'evolution') === 'cloud') await this.cloud.enviarTexto(ctx.cfg.tenantId, ctx.conversa.telefone, texto);
      else await this.evolution.enviar(ctx.cfg.tenantId, ctx.conversa.telefone, texto);
      return true;
    } catch (e: any) {
      this.logger.warn(`resumo do pedido não enviado ao cliente (o robô manda): ${e?.message ?? e}`);
      return false;
    }
  }
}
