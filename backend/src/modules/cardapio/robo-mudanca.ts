/* eslint-disable @typescript-eslint/no-explicit-any */
import { normalizar, reais } from './robo-consultas';
import { sugestoesDeTroco } from './robo-pedido';
import { STATUS_ALTERAVEL, valoresDepois, type RecusaDosValores } from '../pedido-alterado/pedido-alterado';
import { OPCAO_MANDAR_PIX, VALIDADE_DO_PIX_DO_ADICIONAL_MIN, avisoDoPixNaConferencia } from './adicional-pix';
import { type BaseDaDevolucao, type MotivoDaDevolucao, devolucaoDaSaida, motivoDaBase, reaisDe } from '../pedido-alterado/devolucao-pix';
import { numeroParaOCliente, pediuPorDoCanal } from '../whatsapp/pedidos-do-robo';
import type { MudancaDoCliente } from '../pedido-alterado/mudancas-do-cliente';

// O ROBÔ MUDA O PEDIDO JÁ FEITO (PR 3 do pedido repetido/alterado; pedido do dono de 03/11/2026 — protótipo
// `mockups/regem-alteracao-pedido.html`, vista "Robô do WhatsApp"; decisões 3A, 4A, 7 e 8 aprovadas no mesmo dia).
// As regras puras: quando o robô pode mudar, a conta da mudança e os textos e botões que o cliente recebe. Quem aplica é
// o MESMO `DeliveryService.alterar` da equipe (origem "robo"); na loja com servidor ligado a alteração vai como "pedida"
// e o servidor da loja decide — o cliente recebe "Pedi a mudança à loja ⏳" e, depois, a decisão.
//
// O que o robô muda sozinho (3A; o limite de UMA por pedido caiu na C15, decisão do dono de 01/12/2026 — quantas vezes o
// cliente pedir, uma de cada vez com a conferência): pôr, tirar ou trocar um item (a troca também muda a
// quantidade, a versão, um adicional ou a observação de um item) —, com o pedido aceito e ainda na loja, e o item que
// sai ainda não pronto na cozinha. Pedido pago pelo link ou com nota fiscal vai para a equipe (4A, 7), como o resto
// ("Mudança no pedido" em Atendimento). As regras de status, de pago e de troco são as do
// `valoresDepois`/`STATUS_ALTERAVEL` da alteração (V74): a conferência que o cliente vê nunca promete o que a gravação
// recusaria.

export type ItemDoPedidoFeito = {
  /** O número do item para o cliente e para o robô (a ordem em que entrou na venda). */
  linha: number;
  comandaItemId: string;
  produtoId: string | null;
  variacaoId: string | null;
  /** As opções escolhidas (`comanda_item_complemento.opcao_id`): a troca da quantidade repete o item com elas. */
  opcaoIds: string[];
  descricao: string;
  quantidade: number;
  precoUnitario: number;
  observacao: string | null;
  /** A cozinha já deixou este item pronto (o cartão dele está pronto ou entregue): não sai nem troca por aqui. */
  pronto: boolean;
};

export type PedidoFeito = {
  id: string;
  /** O número que o cliente recebeu (o do resumo do pedido). */
  numero: string | null;
  status: string;
  tipo: string;
  total: number;
  trocoPara: number | null;
  /** Pago na entrega numa forma que pode ser dinheiro ("pagar na entrega" ou uma forma de dinheiro): o troco conta. */
  trocoPossivel: boolean;
  /** Já pago fora da entrega (link, canal): mudar o valor vai para a equipe (decisão 4A) — fora o "pôr item" pelo Pix. */
  pagoAntes: boolean;
  /**
   * Pago online pelo gateway da loja (o Pix do cardápio — `pagoNoPixOnline`): PÔR item cobra a diferença num Pix de 5
   * minutos (mig 373), com o ajuste `cobraNoPix` ligado. Tirar e trocar continuam com a equipe (devolver parte).
   */
  pagoNoPix: boolean;
  /** "O robô cobra no Pix o item posto em pedido já pago" (`robo_config.cobra_adicional_pix`, mig 373; nasce desligado). */
  cobraNoPix: boolean;
  /**
   * A devolução PARCIAL do Pix (mig 557 — `mockups/regem-estorno-parcial-pix.html`): a base lida do pedido, da loja e do ajuste
   * "O atendente devolve no Pix o item tirado de pedido pago" (nasce desligado — EP-10). Só no pedido pago no Pix online; null
   * (ou desligado) = tirar e trocar no pedido pago seguem com a equipe, como antes.
   */
  devolucao?: BaseDaDevolucao | null;
  /** Um Pix de item novo deste pedido espera o pagamento (ou o pago está entrando): uma mudança por vez. */
  pixDoAdicionalAberto: boolean;
  /** O Pix que o atendente mandou para este pedido (o aberto, ou o que fechou há pouco), com o que dizer (`pix-do-pedido.ts`). */
  pixParaOAtendente?: string | null;
  /** Tem nota fiscal emitida, enviada ou em contingência: mudar o valor vai para a equipe (decisão 7). */
  comNota: boolean;
  // C15 (decisão do dono, 01/12/2026: "o contexto que importa é mudar o pedido, não importa a quantidade ou conteúdo"): o
  // robô muda o pedido quantas vezes o cliente pedir — uma de cada vez, com a conferência. Saíram as marcas "já mudou os
  // itens" (3A), "já mudou o endereço" (decisão 8) e "já trocou o tipo" (RE-5); a "uma por vez" (`mudancaPendente`) fica.
  /** Pedido agendado ou encomenda: trocar entre retirada e entrega é com a equipe (a hora de começar depende do tipo). */
  agendado: boolean;
  /**
   * A loja tem o servidor ligado numa versão que ainda não aplica a TROCA DE TIPO (`quemAplicaAlteracao` com `trocaOTipo` =
   * 'servidor_antigo' — a MESMA regra da gravação, que recusaria com `LOJA_COM_SERVIDOR`): a troca fica com a equipe.
   */
  lojaSemVersaoDoTipo: boolean;
  /** Para onde o pedido vai (entrega) e a taxa que ele pagou. */
  endereco: EnderecoDoPedido;
  taxaEntrega: number;
  /** Uma mudança do robô está com o servidor da loja, ainda dentro do prazo. */
  mudancaPendente: boolean;
  /** A loja desligou "O robô faz mudanças simples" (`robo_config.muda_pedido`, mig 363). */
  desligado: boolean;
  /** C14: "O cliente muda a forma de pagamento pelo atendente" (`robo_config.muda_forma`, mig 539; nasce ligado). */
  mudaForma: boolean;
  /**
   * FIN-R14-01: nada a pagar na porta pelo SALDO reconciliado (o mesmo do recebimento — `quitadoNaPorta`). A encomenda antiga
   * com o sinal numa parcela só não é "já pago" (o resto está em aberto); para a forma vale isto, não o `pagoAntes`.
   */
  quitado: boolean;
  /**
   * O pedido saiu de graça (o prêmio do plano, o cupom ou o cashback cobriu tudo — `pedidoSemCusto`): também não falta pagar nada,
   * mas ninguém pagou. Não é "já está pago", nem caso de devolução com a equipe.
   */
  semCusto?: boolean;
  /**
   * C14 P1b-2 (FP-3): o pedido do cardápio no Pix AINDA NÃO PAGO (situação "novo", pagamento "aguardando", sem sinal): ele espera
   * o Pix para ir à loja. `pixCancelavel`: o Pix pode ser cancelado no banco ANTES da troca (o Mercado Pago, ou nenhum Pix
   * gerado ainda) — o PagBank e a Rede não deixam, e o Pix antigo pago depois cobraria em dobro: a troca fica com a equipe.
   */
  pixAguardando?: boolean;
  pixCancelavel?: boolean;
  /** Até quando o Pix do pedido vale ("22h31"), só enquanto ele espera o pagamento e o prazo não acabou (`pixDoPedidoValeAte`). */
  pixValeAte?: string | null;
  /**
   * ERR-1909 (24/12/2026): a situação na nuvem ainda é "novo", mas o servidor da loja JÁ ACEITOU — o aviso do aceite passou pela
   * nuvem (`aceiteJaAvisado`) e a situação, a venda e os itens sobem no ciclo do sync. Não está "chegando à loja": está entrando
   * no sistema. A mudança espera a venda chegar (a conferência e a gravação leem os itens dela).
   */
  aceitoNaLoja?: boolean;
  /** O cliente já recebeu "pedido aceito" deste pedido ainda "novo" (o aviso saiu daqui): a situação que ele ouve é a de aceito. */
  aceiteAvisado?: boolean;
  /**
   * ERR-1921 (24/12/2026): o "novo" que JÁ ESTÁ no servidor da loja, e a loja está sem sinal com a nuvem (`pedido-na-loja.ts`): quem
   * aceita é ela, e nada do que se mude aqui chega lá até o sinal voltar. Não é "em 1 minuto dá para mudar": é com a equipe.
   */
  lojaSemSinal?: boolean;
  /** O que o cliente já mudou neste pedido por esta conversa, com o desfecho de cada mudança (`mudancas-do-cliente.ts`). */
  mudancas?: MudancaDoCliente[];
  /** Há outro pedido em andamento deste número (o pedido igual, por exemplo): qual mudar, a equipe confere com o cliente. */
  outroEmAndamento: boolean;
  /**
   * A loja tem o servidor ligado numa versão que ainda não aplica a alteração pedida pela nuvem (`quemAplicaAlteracao` =
   * 'servidor_antigo' — a MESMA regra da gravação, que recusaria com `LOJA_COM_SERVIDOR`): a mudança fica com a equipe.
   */
  lojaSemVersao: boolean;
  itens: ItemDoPedidoFeito[];
};

export type Entra = {
  produtoId: string;
  variacaoId: string | null;
  complementos: string[];
  quantidade: number;
  observacao: string | null;
  descricao: string;
  /** O preço de UMA unidade: o do cardápio (promoção e atacado — o que o cliente confere) ou o que ele já pagou. */
  precoUnitario: number;
};
export type Sai = { comandaItemId: string; descricao: string; quantidade: number; precoUnitario: number };
/** O endereço de entrega como o cliente vê: rua, número, bairro e o complemento ou ponto de referência. */
export type EnderecoDoPedido = { rua: string | null; numero: string | null; bairro: string | null; referencia: string | null };
/** O endereço novo pronto para gravar: o bairro da lista de entrega (`bairroId`) ou o ponto no mapa (entrega por distância). */
export type EnderecoNovo = EnderecoDoPedido & { bairroId: string | null; lat: number | null; lng: number | null };
export type OperacaoDoRobo =
  | { tipo: 'por'; entra: Entra }
  | { tipo: 'tirar'; sai: Sai }
  | { tipo: 'trocar'; sai: Sai; entra: Entra }
  // A mudança de ENDEREÇO (PR 3b, decisão 8): `para` nulo enquanto o cliente não disse o endereço novo; a taxa nova é a
  // da área nova pela MESMA conta do cardápio (`taxaDeEntrega`) — a que o cliente confere e a que se grava (V74).
  // `virarEntrega` (C9): a RETIRADA que vira entrega — o mesmo caminho do endereço (a referência, a área e a taxa), e a
  // gravação troca o tipo junto.
  | { tipo: 'endereco'; de: EnderecoDoPedido; para: EnderecoNovo | null; taxaAntes: number; taxaNova: number; virarEntrega?: boolean }
  // A ENTREGA que vira retirada (C9): o endereço e a taxa de entrega saem. `enderecoDaLoja`: onde retirar (o do cardápio).
  | { tipo: 'retirada'; de: EnderecoDoPedido; taxaAntes: number; enderecoDaLoja: string | null }
  // A OBSERVAÇÃO PARA O ENTREGADOR dita depois de pedir (C9, RE-7): soma à do pedido; não mexe no valor.
  | { tipo: 'obs'; texto: string }
  // C14 (FP-1, FP-7): a FORMA DE PAGAR NA PORTA — uma ou duas partes com o valor de cada uma (a soma = o que falta pagar); o
  // troco da parte em dinheiro mora em `MudancaDoRobo.trocoPara`. `de`/`para`: os textos pela MESMA conta da gravação.
  // P1b (FP-2, FP-7b): `pix` = a parte paga AGORA no Pix (o Pix de 10 minutos do adicional); `partes` = a porta com o resto
  // (vazia = tudo no Pix). Sem pagar, o pedido continua como estava.
  | {
      tipo: 'forma';
      partes: { forma: string; meio: 'dinheiro' | 'cartao' | null; valor: number }[];
      de: string;
      para: string;
      maquininha: boolean;
      aReceber: number;
      pix?: number;
      // P1b-2 (FP-3): o Pix ainda não pago vira a porta — `doPix` = a troca cancela o Pix no banco e solta o pedido para a loja.
      doPix?: true;
      // ERR-1460: o pedido é de RETIRADA — sem entregador, nada de "o entregador leva a maquininha".
      retirada?: true;
    };

/** A operação troca o pedido entre retirada e entrega (C9)? */
export const trocaOTipo = (op: OperacaoDoRobo | null | undefined): boolean =>
  !!op && (op.tipo === 'retirada' || (op.tipo === 'endereco' && op.virarEntrega === true));

/** O tipo que a operação pede ao pedido (C9): 'entrega', 'retirada' ou nenhum (não troca). */
export const tipoNovoDaOperacao = (op: OperacaoDoRobo | null | undefined): 'entrega' | 'retirada' | null =>
  !op ? null : op.tipo === 'retirada' ? 'retirada' : op.tipo === 'endereco' && op.virarEntrega === true ? 'entrega' : null;

/** A mudança em andamento na conversa (`robo_carrinho.mudanca`, mig 363). */
export type MudancaDoRobo = {
  /** O id da alteração (idempotência: o "Pode alterar" repetido não muda duas vezes). */
  id: string;
  pedidoId: string;
  numero: string | null;
  op: OperacaoDoRobo;
  /** O troco dito nesta mudança (null = sem troco); ausente = fica o do pedido. */
  trocoPara?: number | null;
  /** A pergunta do troco saiu e espera a resposta. */
  aguardaTroco?: boolean;
  /** A conferência saiu ao cliente: o "Pode alterar" só vale depois dela. */
  conferida?: boolean;
  /**
   * "Pode alterar": aplicada na hora, ou pedida ao servidor da loja (a rotina da nuvem avisa a decisão). `pix` (mig 373):
   * o Pix da diferença saiu e a mudança espera o pagamento — quem segue daí é a rotina do Pix do adicional, que grava aqui
   * o que aconteceu (`aplicada`, `pedida` ou `recusada`, já avisada).
   */
  situacao?: 'aplicada' | 'pedida' | 'pix' | 'recusada' | null;
  pedidaEm?: string | null;
  /** O cliente já soube da decisão da loja (a rotina marca antes de mandar). */
  avisada?: boolean;
  /** A via do WhatsApp da conversa (a da loja que atendeu): a rotina responde pela mesma. */
  via?: 'cloud' | 'evolution';
  /** A mudança de endereço aberta (`pedido_endereco`) espera o endereço novo, que vem pelo `definir_entrega`. */
  aguardaEndereco?: boolean;
  /** O endereço novo já dito, esperando só o complemento ou ponto de referência. */
  enderecoParcial?: EnderecoNovo | null;
  /**
   * O pedido JÁ SAIU para a entrega (PR 3b-2, decisão 8): o robô não muda o endereço — pega o novo e abre o caso urgente
   * em Atendimento (a equipe avisa o entregador e confere a distância). Sem a pergunta da referência.
   */
  depoisQueSaiu?: boolean;
  /**
   * O pedido tinha saído SEM CUSTO e esta mudança pode pôr um valor a pagar (`perguntaAFormaDepois`): a confirmação pergunta como o
   * cliente quer pagar — também a que chega depois, com a decisão do servidor da loja.
   */
  perguntaAForma?: boolean;
  criadaEm: string;
};

/**
 * A MUDANÇA QUE ESPERA O PEDIDO ENTRAR (a noite de 29/12/2026, ERR-2107): a cliente pediu o troco 20 segundos depois do pedido, o Regem
 * esperou os 40 segundos dele, o pedido ainda subia da loja e a mudança se perdeu. Passou da espera, o que ela pediu fica guardado na
 * conversa (`robo_carrinho.mudanca.esperaEntrar`) e a rotina da nuvem o faz assim que o pedido entra — a conferência chega sozinha.
 */
export type MudancaQueEspera = {
  id: string;
  pedidoId: string;
  numero: string | null;
  /** O cardápio da conversa (o código do link): a rotina monta a conversa por ele. */
  token: string;
  ferramenta: 'mexer_no_pedido' | 'definir_entrega';
  dto: Record<string, unknown>;
  /** O que o cliente quer, em palavras: para a IA não perder o assunto e para a equipe, se a mudança não der certo. */
  quer: string;
  criadaEm: string;
};
/** Passou disto e o pedido não entrou: quem vê é a equipe. */
export const MINUTOS_DA_MUDANCA_QUE_ESPERA = 20;
export function lerMudancaQueEspera(v: unknown): MudancaQueEspera | null {
  const e = (v as any)?.esperaEntrar as MudancaQueEspera | undefined;
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || typeof e.pedidoId !== 'string' || typeof e.token !== 'string') return null;
  if (e.ferramenta !== 'mexer_no_pedido' && e.ferramenta !== 'definir_entrega') return null;
  return e.dto && typeof e.dto === 'object' ? e : null;
}

export const r2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const valor = (v: number) => reais(r2(v)) ?? `R$ ${r2(v).toFixed(2).replace('.', ',')}`;
const qtd = (n: number) => String(Number(n) || 1).replace('.', ',');
/** "pedido nº 57" — ou só "pedido", quando não tem número. */
export const noPedido = (numero: string | null | undefined) => (numero ? `pedido nº ${numero}` : 'pedido');

/**
 * A ORDEM DOS ITENS como o cliente viu no resumo do pedido: os itens da venda nascem na MESMA transação (o mesmo
 * `created_at`) e o id é aleatório — numerar por eles dava "item 2" ao X-Bacon que o cliente leu em primeiro. Os que
 * nasceram juntos seguem a lista do pedido (`pedido_externo.itens`: pelo produto, senão pelo nome); os que entraram
 * depois (numa mudança) vêm depois. Determinística: o `ver_pedido` e a ação numeram igual.
 */
export function ordemDoPedido<T extends { id: string; produtoId: string | null; descricao: string; criadoEm: number }>(itens: T[], lista: unknown): T[] {
  const doPedido: any[] = Array.isArray(lista) ? lista : [];
  const usados = new Set<number>();
  const lugar = new Map<string, number>();
  const pelaOrdem = [...itens].sort((a, b) => a.criadoEm - b.criadoEm || a.id.localeCompare(b.id));
  for (const it of pelaOrdem) {
    let i = doPedido.findIndex((x, k) => !usados.has(k) && !!it.produtoId && String(x?.produtoId ?? '') === it.produtoId);
    if (i < 0) i = doPedido.findIndex((x, k) => !usados.has(k) && normalizar(x?.descricao) === normalizar(it.descricao));
    if (i >= 0) {
      usados.add(i);
      lugar.set(it.id, i);
    }
  }
  const sem = Number.MAX_SAFE_INTEGER;
  return pelaOrdem.sort((a, b) => a.criadoEm - b.criadoEm || (lugar.get(a.id) ?? sem) - (lugar.get(b.id) ?? sem) || a.id.localeCompare(b.id));
}

/** "Rua das Flores, 120 · Centro" — o endereço numa linha, como o painel e a via mostram. */
export function enderecoCurto(e: Partial<EnderecoDoPedido> | null | undefined): string {
  if (!e) return '';
  return [[e.rua, e.numero].filter((x) => x && String(x).trim()).join(', '), e.bairro].filter((x) => x && String(x).trim()).join(' · ');
}

/** A diferença no valor dos itens (positivo = sobe), em reais. A mudança de endereço não mexe nos itens (só na taxa). */
export function deltaDaMudanca(op: OperacaoDoRobo): number {
  if (op.tipo === 'endereco' || op.tipo === 'retirada' || op.tipo === 'obs' || op.tipo === 'forma') return 0;
  const entra = op.tipo === 'tirar' ? 0 : r2(op.entra.precoUnitario * op.entra.quantidade);
  const sai = op.tipo === 'por' ? 0 : r2(op.sai.precoUnitario * op.sai.quantidade);
  return r2(entra - sai);
}

export type MotivoParaNaoMudar = {
  motivo: string;
  /** O que dizer ao cliente (com as palavras do robô). */
  mensagem: string;
  /** Oferecer a equipe ("Sim, quero ajuda | Não, obrigado") — a mudança que o robô não faz, a equipe faz. */
  chamaEquipe: boolean;
};

/** Os canais em que o próprio cliente cancela ou fala do pedido pelo app da plataforma — a loja não muda o pedido por aqui. */
const CANAIS_DO_APP = new Set(['ifood', '99food', 'keeta', 'rappi']);

/** O pedido em andamento desta conversa feito FORA do cardápio online (Anota Aí, iFood, 99, lançado na loja…). */
export type PedidoDeOutroCanal = { canal?: unknown; displayId?: unknown; numero?: unknown };

/**
 * Sem pedido do cardápio online em andamento para cancelar ou mudar: o motivo EXATO (V131). Noite de 22/12/2026 (ERR-1892):
 * o cliente quis cancelar o pedido do Anota Aí pelo WhatsApp; a ferramenta só olhava o cardápio online e respondia "não achei,
 * se foi pelo iFood ou pela 99 é pelo app" — e a IA, sem o motivo certo, se contradisse ("foi pelo nosso cardápio"). Com o
 * pedido de outro canal achado, diz qual é, de onde veio e quem resolve: o app (iFood, 99, Keeta, Rappi) ou a equipe da loja.
 */
export function semPedidoFeitoPorAqui(outro: PedidoDeOutroCanal | null, quer: 'cancelar' | 'mudar', venceuNoPix: { numero: string | null } | null = null): MotivoParaNaoMudar {
  // O pedido que o cliente quer mudar já não existe: o Pix dele venceu (ERR-2050). "Não achei pedido" deixava a venda morrer ali.
  if (!outro && venceuNoPix)
    return {
      motivo: 'pix_venceu',
      mensagem:
        quer === 'cancelar'
          ? `O ${noPedido(venceuNoPix.numero)} já está cancelado: o Pix não foi pago no prazo de 10 minutos. Nada foi cobrado.`
          : `O ${noPedido(venceuNoPix.numero)} foi cancelado porque o Pix não foi pago no prazo de 10 minutos. ${REFAZER_O_QUE_VENCEU}`,
      chamaEquipe: false,
    };
  if (!outro) {
    return quer === 'cancelar'
      ? {
          motivo: 'sem_pedido',
          mensagem:
            'Não achei pedido em andamento deste número no cardápio da loja. Se o pedido foi pelo iFood ou pela 99, o cancelamento é pelo app da plataforma.',
          chamaEquipe: false,
        }
      : { motivo: 'sem_pedido_feito', mensagem: 'Não achei pedido em andamento deste número nas últimas 12 horas.', chamaEquipe: true };
  }
  const canal = String(outro.canal ?? '').trim().toLowerCase();
  const origem = pediuPorDoCanal(canal);
  const codigo = numeroParaOCliente(outro);
  const senha = String(outro.numero ?? '').trim();
  const oPedido = codigo ? `O pedido ${codigo}${senha && senha !== codigo ? ` (senha ${senha} na loja)` : ''}` : 'O pedido em andamento';
  const fazer = quer === 'cancelar' ? 'cancelar' : 'mudar';
  if (CANAIS_DO_APP.has(canal)) {
    return {
      motivo: 'pedido_de_outro_canal',
      mensagem: `${oPedido} foi feito ${pelo(origem)}: para ${fazer}, o cliente usa o app onde pediu, no chat do pedido. Por aqui não dá para ${fazer} esse pedido — diga isso, sem acrescentar outro motivo.`,
      chamaEquipe: false,
    };
  }
  return {
    motivo: 'pedido_de_outro_canal',
    mensagem: `${oPedido} veio ${pelo(origem)}, não pelo cardápio online, e por aqui eu não consigo ${fazer} esse pedido: quem faz é a equipe da loja. Diga isso, sem acrescentar outro motivo, e ofereça a equipe.`,
    chamaEquipe: true,
  };
}

/** O que fazer com o pedido que o prazo do Pix cancelou: os mesmos itens, com outra forma de pagar (ou um Pix novo). */
export const REFAZER_O_QUE_VENCEU =
  'Diga isso e ofereça refazer igual: se o cliente quiser, mexer_no_pedido com acao = repetir põe os mesmos itens, e ele escolhe a forma de pagar (na entrega ou na retirada, ou um Pix novo).';

/** "pelo Anota Aí", "pela 99", "por novo_canal" — a origem com o artigo (`pediuPorDoCanal`) contraída. */
function pelo(origem: string): string {
  if (origem.startsWith('o ')) return `pelo ${origem.slice(2)}`;
  if (origem.startsWith('a ')) return `pela ${origem.slice(2)}`;
  return `por ${origem}`;
}

/**
 * O pedido PAGO aceita a mudança pelo Pix do adicional (mig 373)? Só pôr item, no pedido pago no Pix do cardápio, com o
 * ajuste ligado. Sem a operação (o `ver_pedido`, a primeira conferência), vale enquanto der para pôr.
 */
export function podePorPeloPix(p: PedidoFeito, quer: 'itens' | 'endereco', op?: OperacaoDoRobo | null): boolean {
  if (!p.pagoAntes || !p.pagoNoPix || !p.cobraNoPix || quer !== 'itens') return false;
  return !op || op.tipo === 'por';
}

/**
 * A diferença total da mudança (os itens e a taxa de entrega), em reais — o que o Pix do adicional cobra e o que a gravação
 * confere centavo a centavo (`pagoNaHora`, `valoresDepois`).
 */
export function diferencaDaMudanca(op: OperacaoDoRobo): number {
  if (op.tipo === 'endereco') return r2(op.taxaNova - op.taxaAntes);
  if (op.tipo === 'retirada') return r2(-op.taxaAntes);
  return deltaDaMudanca(op);
}

/**
 * C9 (RE-2): a retirada JÁ PAGA no Pix do cardápio que vira entrega paga a taxa num Pix (o mesmo do item novo, com o ajuste
 * `cobraNoPix` ligado); sem taxa (frete grátis), muda direto.
 */
function vaiPeloPixDaTaxa(p: PedidoFeito, op: OperacaoDoRobo): boolean {
  return op.tipo === 'endereco' && op.virarEntrega === true && p.pagoAntes && p.pagoNoPix && p.cobraNoPix && diferencaDaMudanca(op) > 0;
}

/** A mudança vai pelo Pix do adicional: pôr item com valor, no pedido pago (a de valor zero entra direto, sem Pix). */
export function vaiPeloPix(p: PedidoFeito, op: OperacaoDoRobo): boolean {
  return (podePorPeloPix(p, 'itens', op) && deltaDaMudanca(op) > 0) || vaiPeloPixDaTaxa(p, op);
}

/**
 * A operação SÓ TIRA (mig 557, EP-1): o item inteiro sai, ou fica o MESMO item com menos (o "tirar parcial" = `trocar` pela
 * mesma coisa — produto, variação e preço — com quantidade menor). A mesma régua da gravação (`soTiraItem`, V74).
 */
export function saidaDoPedido(p: PedidoFeito, op: OperacaoDoRobo | null | undefined): boolean {
  if (!op) return false;
  if (op.tipo === 'tirar') return true;
  if (op.tipo !== 'trocar') return false;
  const item = p.itens.find((i) => i.comandaItemId === op.sai.comandaItemId);
  if (!item) return false;
  const q = Number(op.entra.quantidade) || 0;
  return (
    op.entra.produtoId === item.produtoId &&
    (op.entra.variacaoId ?? null) === (item.variacaoId ?? null) &&
    Math.round(op.entra.precoUnitario * 100) === Math.round(op.sai.precoUnitario * 100) &&
    q > 0 &&
    q < (Number(op.sai.quantidade) || 0)
  );
}

/**
 * Quanto volta ao cliente nesta saída (mig 557, EP-2): o valor do que sai menos a parte dele no cupom — as regras de
 * `devolucaoDaSaida` com a base lida do pedido. `ok: false` traz o motivo (a equipe, ou o último item = cancelar).
 */
export function devolucaoDaMudanca(p: PedidoFeito, op: OperacaoDoRobo): ReturnType<typeof devolucaoDaSaida> {
  return devolucaoDaSaida(p.devolucao, p.numero, -Math.round(deltaDaMudanca(op) * 100));
}

/** A mudança vai pela devolução no Pix: a saída de item do pedido pago no Pix, com o ajuste ligado e a conta possível. */
export function vaiPelaDevolucao(p: PedidoFeito, op: OperacaoDoRobo): boolean {
  return !!p.devolucao?.ligado && p.pagoAntes && p.pagoNoPix && saidaDoPedido(p, op) && devolucaoDaMudanca(p, op).ok;
}

/**
 * ERR-1909: o pedido que a loja JÁ ACEITOU e ainda sobe pelo sync (`aceitoNaLoja`). Nunca "está chegando à loja" (o cliente acabou de
 * receber "pedido aceito") nem "ainda não aceita mudanças"; a mudança é por aqui, daqui a pouco — sem chamar a equipe.
 */
const registrando = (n: string) =>
  `A loja já aceitou o ${n} e ele está entrando no sistema agora: em 1 ou 2 minutos dá para mudar por aqui. Peça ao cliente para mandar de novo o que quer mudar daqui a pouquinho.`;

/**
 * O PEDIDO QUE ESTÁ ENTRANDO AGORA (as noites de 26 a 28/12/2026): quatro clientes pediram o troco ou outra mudança de 15 a 50
 * segundos depois de pedir, ouviram "mande de novo daqui a pouquinho" e um deles nunca voltou — o entregador saiu sem o troco. Quem
 * espera agora é o Regem (`esperarOPedidoEntrar`), não o cliente: a ferramenta segura uns segundos, o pedido entra e a conferência sai.
 */
export const MOTIVOS_DE_QUEM_ENTRA: readonly string[] = ['registrando', 'chegando'];
const textoDeQuemEntra = (p: PedidoFeito) =>
  p.aceitoNaLoja
    ? `A loja já aceitou o ${noPedido(p.numero)} e ele está entrando no sistema agora.`
    : `O ${noPedido(p.numero)} está chegando à loja agora.`;
/** ERR-2107: "podeMudar: false" junto de "chame a ferramenta agora" — a IA ficou com o "não" e disse que não dava para trocar o endereço. */
const COMO_MUDAR_QUEM_ENTRA =
  'Dá para mudar: se o cliente já disse o que quer (item, troco, forma de pagar, endereço, observação), chame a ferramenta AGORA com a mudança. O sistema espera o pedido entrar e manda a conferência sozinho; se ele demorar, a mudança fica anotada e a conferência vai depois. Não peça para o cliente mandar de novo.';

/** ERR-1921: o pedido está na loja e a loja está sem sinal (`lojaSemSinal`) — sem hora para voltar: a equipe confere. */
const naLojaSemSinal = (n: string) =>
  `O ${n} já está com a loja, mas o sistema dela está sem conexão agora: a mudança não chega lá por aqui. Precisa de alguém da equipe.`;

/**
 * Por que o robô NÃO muda este pedido agora (null = muda). Com a operação, também o item pronto. `quer`: a mudança de
 * itens, a de endereço ou a troca de tipo (a da operação, quando vem) — quantas vezes o cliente pedir, uma de cada vez (C15,
 * 01/12/2026); o endereço só no pedido de entrega. A troca de tipo (C9, RE-1): retirada → entrega até o cliente retirar e entrega → retirada até o
 * pedido sair — as situações que a alteração aceita (`STATUS_ALTERAVEL`).
 */
export function motivoParaNaoMudar(p: PedidoFeito, op?: OperacaoDoRobo | null, quer?: 'itens' | 'endereco' | 'tipo' | 'obs' | 'forma'): MotivoParaNaoMudar | null {
  const querQue =
    quer ?? (trocaOTipo(op) ? 'tipo' : op?.tipo === 'obs' ? 'obs' : op?.tipo === 'endereco' ? 'endereco' : op?.tipo === 'forma' ? 'forma' : 'itens');
  const n = noPedido(p.numero);
  const nao = (motivo: string, mensagem: string, chamaEquipe = true): MotivoParaNaoMudar => ({ motivo, mensagem, chamaEquipe });
  if (p.desligado) return nao('desligado', `A mudança no ${n} é feita pela equipe da loja.`);
  if (querQue === 'forma') return motivoParaNaoMudarAForma(p, n, nao);
  // O servidor da loja ainda não aplica a mudança pedida pela nuvem: dizer ANTES da conferência — não depois do "Pode
  // alterar" (a conferência nunca promete o que a gravação recusaria — V74).
  if (p.lojaSemVersao) return nao('loja_sem_versao', `A mudança no ${n} é feita pela equipe da loja.`);
  if (p.outroEmAndamento)
    return nao('dois_pedidos', 'Há mais de um pedido em andamento deste número: para não mudar o pedido errado, alguém da equipe confere com você.');
  if (!STATUS_ALTERAVEL.includes(p.status)) {
    if (p.status === 'cancelado') return nao('cancelado', `O ${n} foi cancelado.`, false);
    if (p.status === 'novo' && p.aceitoNaLoja) return nao('registrando', registrando(n), false);
    // P1b-2: o pedido no Pix ainda não pago não está "chegando" — ele espera o pagamento para ir à loja.
    if (p.status === 'novo' && p.pixAguardando)
      return nao('pix_esperando', `O ${n} está esperando o pagamento do Pix: assim que ele cair, o pedido vai para a loja e dá para mudar por aqui.`, false);
    if (p.status === 'novo' && p.lojaSemSinal) return nao('loja_sem_sinal', naLojaSemSinal(n));
    if (p.status === 'novo') return nao('chegando', `O ${n} está chegando à loja agora: em 1 minuto dá para mudar por aqui.`, false);
    if (p.status === 'despachado') return nao('saiu', `O ${n} já saiu para a entrega: não dá para mudar por aqui.`);
    if (p.status === 'concluido' || p.status === 'entregue') return nao('entregue', `O ${n} já foi entregue.`);
    return nao('situacao', `O ${n} não dá para mudar por aqui agora.`);
  }
  if (p.mudancaPendente) return nao('uma_por_vez', `A mudança do ${n} ainda está com a loja: a confirmação chega aqui em instantes.`, false);
  // C14 P1b: um Pix do pedido esperando o pagamento (o do pagamento agora, no pedido pago na entrega) — uma mudança por vez.
  if (p.pixDoAdicionalAberto && !p.pagoAntes)
    return nao('pix_aberto', `Um Pix do ${n} está esperando o pagamento: assim que cair (ou vencer), dá para mudar de novo.`, false);
  // C9 (RE-7): a observação para o entregador não mexe no valor — o pago, a nota e o "uma por pedido" não contam. A retirada
  // não tem entregador; o servidor da loja antes da 1.30.17 não a conhece.
  if (querQue === 'obs') {
    if (p.tipo !== 'entrega') return nao('retirada', `O ${n} é para retirar na loja: não tem entregador para o recado.`, false);
    if (p.lojaSemVersaoDoTipo) return nao('loja_sem_versao', `A observação do ${n} é passada pela equipe da loja.`);
    return null;
  }
  if (querQue === 'tipo') {
    if (p.tipo !== 'entrega' && p.tipo !== 'retirada') return nao('tipo', `O ${n} não troca entre retirada e entrega por aqui.`);
    if (p.agendado) return nao('agendado', `O ${n} é agendado: para trocar entre retirada e entrega, alguém da equipe ajuda.`);
    if (p.lojaSemVersaoDoTipo) return nao('loja_sem_versao', `A troca do ${n} entre retirada e entrega é feita pela equipe da loja.`);
    // Já pago (C9): a entrega paga que vira retirada vai para a equipe, que muda e devolve a taxa (RE-3 — a devolução parcial
    // automática não existe); a entrega paga sem taxa (frete grátis) muda sozinha: nada a devolver. A retirada paga que vira
    // entrega: no Pix do cardápio, com "O robô cobra no Pix" ligado, a taxa vai num Pix (RE-2); pelo link ou com o ajuste
    // desligado, a equipe cobra a taxa.
    if (p.pagoAntes) {
      if (p.tipo === 'entrega' && r2(p.taxaEntrega) > 0)
        return nao('pago_taxa', `A entrega do ${n} já foi paga: para virar retirada, a equipe da loja muda o pedido e devolve os ${valor(p.taxaEntrega)} da taxa.`);
      if (p.tipo === 'retirada') {
        if (!p.pagoNoPix || !p.cobraNoPix) return nao('pago', `O ${n} já foi pago: para virar entrega, alguém da equipe cobra a taxa de entrega.`);
        if (p.pixDoAdicionalAberto)
          return nao('pix_aberto', `O Pix do ${n} está esperando o pagamento: assim que cair, a mudança entra no pedido.`, false);
      }
    }
  } else if (querQue === 'endereco') {
    // O pedido de retirada não tem endereço: virar entrega é a troca de tipo (C9 — antes, a decisão 8 mandava à equipe).
    if (p.tipo !== 'entrega') return nao('retirada', `O ${n} é para retirar na loja: para receber em casa, ele vira entrega.`, false);
  }
  // Decisões 4A e 7 (aprovadas em 03/11): o pedido pago pelo link e o pedido com nota fiscal vão para a equipe — qualquer
  // mudança, também a que não mexe no valor (o ajuste da tela diz "com o pedido em produção e pago na entrega"). A
  // exceção (mig 373, pedido do dono de 06/11): PÔR item no pedido pago no Pix do cardápio, com o ajuste ligado — o robô
  // cobra a diferença num Pix. Sem a operação ainda (o `ver_pedido`), vale se der para pôr.
  // Mig 557 (EP-1 a EP-11): com "O atendente devolve no Pix" ligado, TIRAR item do pedido pago no Pix do cardápio também vai pelo
  // atendente — o item sai e o valor dele (menos a parte no cupom) volta no Pix. Os casos da equipe (pronto, nota, dois Pix,
  // cashback ou fidelidade, abaixo de um mínimo) saem com o motivo de cada um; desligado, tudo como antes.
  const pelaDevolucao = p.pagoAntes && querQue === 'itens' && p.pagoNoPix && !!p.devolucao?.ligado && (!op || saidaDoPedido(p, op));
  if (p.pagoAntes && querQue !== 'tipo' && pelaDevolucao) {
    if (p.pixDoAdicionalAberto)
      return nao('pix_aberto', `O Pix do item novo do ${n} está esperando o pagamento: assim que cair (ou vencer), dá para mudar de novo.`, false);
    if (op) {
      const d = devolucaoDaMudanca(p, op);
      if (!d.ok) return nao(d.motivo.motivo, d.motivo.mensagem, d.motivo.chamaEquipe);
    } else if (!podePorPeloPix(p, querQue, op)) {
      const b = motivoDaBase(p.devolucao, p.numero);
      if (b) return nao(b.motivo, b.mensagem, b.chamaEquipe);
    }
  } else if (p.pagoAntes && querQue !== 'tipo') {
    if (!podePorPeloPix(p, querQue, op)) return nao('pago', `O ${n} já foi pago pelo link: a mudança precisa de alguém da equipe.`);
    if (p.pixDoAdicionalAberto)
      return nao('pix_aberto', `O Pix do item novo do ${n} está esperando o pagamento: assim que cair, o item entra no pedido.`, false);
  }
  if (p.comNota) return nao('nota', `O ${n} já tem nota fiscal: a mudança precisa de alguém da equipe.`);
  if (op) {
    if (op.tipo === 'tirar' || op.tipo === 'trocar') {
      const sai = op.sai;
      const item = p.itens.find((i) => i.comandaItemId === sai.comandaItemId);
      if (item?.pronto)
        return nao('item_pronto', `O ${item.descricao} já ficou pronto na cozinha: não dá para ${op.tipo === 'tirar' ? 'tirar' : 'trocar'} por aqui.`);
    }
  }
  return null;
}

/**
 * C14 (FP-1, FP-4, FP-5, FP-6 — `mockups/regem-forma-pagamento-cpf.html`): por que o atendente NÃO muda a forma de pagar na
 * porta (null = muda). Vale com o pedido na loja e também já na rua (grava e o recado vai ao app do entregador — FP-1); o
 * pedido já pago "não precisa pagar de novo" (FP-4: devolver é com a equipe); a nota emitida não barra (FP-5: a nota não
 * muda com o pagamento); o servidor da loja antes da 1.30.17 não aplica (FP-6); o ajuste `muda_forma` desligado: a equipe.
 */
function motivoParaNaoMudarAForma(p: PedidoFeito, n: string, nao: (motivo: string, mensagem: string, chamaEquipe?: boolean) => MotivoParaNaoMudar): MotivoParaNaoMudar | null {
  // O pedido que saiu de graça: não há o que pagar nem o que devolver — vale antes do ajuste da loja e da versão do servidor dela (não
  // é caso para a equipe). Com dois pedidos do mesmo número, antes a equipe confere qual é.
  if (p.semCusto && !p.outroEmAndamento) return nao('sem_custo', `O ${n} saiu sem custo: não há nada a pagar.`, false);
  if (!p.mudaForma) return nao('forma_desligado', `A forma de pagamento do ${n} é mudada pela equipe da loja.`);
  if (p.outroEmAndamento)
    return nao('dois_pedidos', 'Há mais de um pedido em andamento deste número: para não mudar o pedido errado, alguém da equipe confere com você.');
  // P1b-2 (FP-3): o Pix AINDA NÃO PAGO vira pagamento na entrega — a troca cancela o Pix no banco antes (o pedido ainda não foi à
  // loja: nada de alteração "pedida" ao servidor dela). O Pix que o banco não deixa cancelar fica com a equipe.
  if (p.pixAguardando) {
    if (p.tipo !== 'entrega' && p.tipo !== 'retirada') return nao('forma', `A forma de pagamento do ${n} é com a equipe da loja.`);
    if (!p.pixCancelavel) return nao('pix_sem_cancelar', `O Pix do ${n} ainda não foi pago: para pagar na entrega, alguém da equipe troca a forma.`);
    return null;
  }
  if (p.lojaSemVersao || p.lojaSemVersaoDoTipo) return nao('loja_sem_versao', `A forma de pagamento do ${n} é mudada pela equipe da loja.`);
  if (!STATUS_ALTERAVEL.includes(p.status) && p.status !== 'despachado') {
    if (p.status === 'cancelado') return nao('cancelado', `O ${n} foi cancelado.`, false);
    if (p.status === 'novo' && p.aceitoNaLoja) return nao('registrando', registrando(n), false);
    if (p.status === 'novo' && p.lojaSemSinal) return nao('loja_sem_sinal', naLojaSemSinal(n));
    if (p.status === 'novo') return nao('chegando', `O ${n} está chegando à loja agora: em 1 minuto dá para mudar por aqui.`, false);
    if (p.status === 'concluido' || p.status === 'entregue') return nao('entregue', `O ${n} já foi entregue.`);
    return nao('situacao', `O ${n} não dá para mudar por aqui agora.`);
  }
  if (p.tipo !== 'entrega' && p.tipo !== 'retirada') return nao('forma', `A forma de pagamento do ${n} é com a equipe da loja.`);
  if (p.mudancaPendente) return nao('uma_por_vez', `A mudança do ${n} ainda está com a loja: a confirmação chega aqui em instantes.`, false);
  if (p.pixDoAdicionalAberto)
    return nao('pix_aberto', `Um Pix do ${n} está esperando o pagamento: assim que cair (ou vencer), dá para mudar de novo.`, false);
  if (p.quitado)
    return nao(
      'ja_pago',
      `O ${n} já está pago: não precisa pagar de novo. Se quiser pagar de outro jeito e receber o valor de volta, alguém da equipe resolve.`,
    );
  return null;
}

/**
 * C14 P1b (FP-2): o Pix AGORA (de tudo ou de uma parte) só vale com o pedido ainda na loja, com "O robô cobra no Pix" ligado e
 * sem outro Pix do pedido esperando — o mesmo Pix de 10 minutos do item novo (mig 373). Já na rua, paga na entrega.
 */
export function motivoDoPixAgora(p: PedidoFeito): MotivoParaNaoMudar | null {
  const n = noPedido(p.numero);
  if (p.status === 'despachado')
    return { motivo: 'pix_na_rua', mensagem: `O ${n} já saiu para a entrega: o pagamento fica na entrega (dinheiro ou cartão).`, chamaEquipe: false };
  if (p.status === 'novo' && p.aceitoNaLoja) return { motivo: 'registrando', mensagem: registrando(n), chamaEquipe: false };
  if (p.status === 'novo' && p.lojaSemSinal) return { motivo: 'loja_sem_sinal', mensagem: naLojaSemSinal(n), chamaEquipe: true };
  if (!STATUS_ALTERAVEL.includes(p.status)) return { motivo: 'situacao', mensagem: `O ${n} não dá para mudar por aqui agora.`, chamaEquipe: true };
  if (!p.cobraNoPix) return { motivo: 'pix_agora', mensagem: `O Pix agora do ${n} é com a equipe da loja.`, chamaEquipe: true };
  if (p.pixDoAdicionalAberto)
    return { motivo: 'pix_aberto', mensagem: `Um Pix do ${n} já está esperando o pagamento: assim que cair, eu te aviso aqui.`, chamaEquipe: false };
  return null;
}

/**
 * O endereço do pedido que JÁ SAIU (PR 3b-2, decisão 8): o robô leva à equipe como caso urgente (null = leva). O que
 * barra: a loja desligou "O robô faz mudanças simples", dois pedidos em andamento (qual mudar, a equipe confere) e o pedido
 * de retirada (virar entrega é com a equipe) — a mesma resposta de sempre, com a oferta da equipe.
 */
export function motivoDoEnderecoDepoisQueSaiu(p: PedidoFeito): MotivoParaNaoMudar | null {
  const n = noPedido(p.numero);
  if (p.status !== 'despachado') return { motivo: 'situacao', mensagem: `O ${n} não saiu para a entrega.`, chamaEquipe: false };
  if (p.desligado) return { motivo: 'desligado', mensagem: `A mudança no ${n} é feita pela equipe da loja.`, chamaEquipe: true };
  if (p.outroEmAndamento)
    return {
      motivo: 'dois_pedidos',
      mensagem: 'Há mais de um pedido em andamento deste número: para não mudar o pedido errado, alguém da equipe confere com você.',
      chamaEquipe: true,
    };
  if (p.tipo !== 'entrega') return { motivo: 'retirada', mensagem: `O ${n} é de retirada na loja: para virar entrega, alguém da equipe ajuda.`, chamaEquipe: true };
  return null;
}

export type ContaDaMudanca =
  | { ok: true; total: number; aReceber: number; troco: number | null }
  | { ok: false; code: RecusaDosValores['code']; message: string };

/**
 * Os valores do pedido depois da mudança pela MESMA conta da gravação (`valoresDepois`, V74): o total, o que o
 * entregador recebe e o troco. `trocoPara` ausente = fica o do pedido; null = sem troco. A taxa só muda na mudança de
 * endereço (a da área nova). `peloPix` (mig 373): a diferença vai paga no Pix do adicional (`pagoNaHora`) — a mesma
 * conta que a gravação faz quando o Pix cair.
 */
export function contaDaMudanca(
  ped: any,
  op: OperacaoDoRobo,
  trocoPara?: number | null,
  o: { peloPix?: boolean; devolvidoNoPix?: number | null } = {},
): ContaDaMudanca {
  // A entrega que vira retirada (C9) fica sem taxa de entrega — a mesma conta da gravação.
  const taxaNova = op.tipo === 'endereco' ? op.taxaNova : op.tipo === 'retirada' ? 0 : Number(ped?.taxaEntrega ?? 0);
  // Mig 557: na devolução no Pix, o total cai pelo que VOLTA (a mesma conta da gravação, com o valor conferido).
  const v = valoresDepois(ped, {
    deltaItens: deltaDaMudanca(op),
    taxaNova,
    trocoPara,
    pagoNaHora: o.peloPix ? diferencaDaMudanca(op) : null,
    devolvidoNoPix: o.devolvidoNoPix ?? null,
  });
  if (!v.ok) return { ok: false, code: v.recusa.code, message: v.recusa.message };
  return {
    ok: true,
    total: r2(Number(v.valores.total)),
    aReceber: r2(v.aReceber),
    troco: v.valores.trocoPara != null ? r2(Number(v.valores.trocoPara)) : null,
  };
}

const comObs = (descricao: string, obs: string | null) => (obs ? `${descricao} (${obs})` : descricao);

/**
 * As linhas da mudança: ➕ põe, ➖ tira, 🔄 troca, 📍 endereço (com a entrega de antes → agora, quando muda). A troca de tipo
 * (C9): "🏪 Retirada → 🛵 Entrega" com o endereço e a taxa, ou "🛵 Entrega → 🏪 Retirada na loja" sem a taxa.
 */
export function linhasDaMudanca(op: OperacaoDoRobo): string[] {
  if (op.tipo === 'obs') return [`📝 Para o entregador: ${op.texto}`];
  // C14: a forma de pagar na porta (o texto de antes → o de agora, com o troco da parte em dinheiro)
  if (op.tipo === 'forma') return [`💳 Pagamento: ${op.de} → ${op.para}`];
  if (op.tipo === 'retirada') {
    const linhas = [`🛵 Entrega → 🏪 Retirada na loja${op.enderecoDaLoja ? ` (${op.enderecoDaLoja})` : ''}`];
    if (r2(op.taxaAntes) > 0) linhas.push(`Sem a taxa de entrega: − ${valor(op.taxaAntes)}`);
    return linhas;
  }
  if (op.tipo === 'endereco') {
    if (!op.para) return [];
    const ref = op.para.referencia ? ` (${op.para.referencia})` : '';
    if (op.virarEntrega) {
      const taxa = r2(op.taxaNova - op.taxaAntes);
      return ['🏪 Retirada → 🛵 Entrega', `📍 ${enderecoCurto(op.para)}${ref}`, taxa > 0 ? `Entrega: + ${valor(taxa)}` : 'Entrega: grátis'];
    }
    const linhas = [`📍 ${enderecoCurto(op.de)} → ${enderecoCurto(op.para)}${ref}`];
    if (r2(op.taxaAntes) !== r2(op.taxaNova)) linhas.push(`Entrega: ${valor(op.taxaAntes)} → ${valor(op.taxaNova)}`);
    return linhas;
  }
  if (op.tipo === 'por') return [`➕ ${qtd(op.entra.quantidade)} ${comObs(op.entra.descricao, op.entra.observacao)} — ${valor(op.entra.precoUnitario * op.entra.quantidade)}`];
  if (op.tipo === 'tirar') return [`➖ ${qtd(op.sai.quantidade)} ${op.sai.descricao} — ${valor(op.sai.precoUnitario * op.sai.quantidade)}`];
  return [`🔄 ${qtd(op.sai.quantidade)} ${op.sai.descricao} → ${qtd(op.entra.quantidade)} ${comObs(op.entra.descricao, op.entra.observacao)}`];
}

/** "Total: R$ 45,00 → R$ 59,00" ou "Total: R$ 45,00 (não muda)". */
export function linhaDoTotal(antes: number, depois: number): string {
  return r2(antes) === r2(depois) ? `Total: ${valor(antes)} (não muda)` : `Total: ${valor(antes)} → ${valor(depois)}`;
}

const cabecalho = (numero: string | null, op: OperacaoDoRobo, antes: number, depois: number) => [
  `Mudança no ${noPedido(numero)}`,
  ...linhasDaMudanca(op),
  linhaDoTotal(antes, depois),
];

/**
 * A pergunta do troco: o troco do pedido não cobre o valor novo (`naoCobre`), ou o cliente tocou em "Mudar o troco".
 * As opções são as da pergunta do troco do pedido (`sugestoesDeTroco` + "Não preciso de troco").
 */
export function textoDaPerguntaDoTroco(
  numero: string | null,
  op: OperacaoDoRobo,
  totalAntes: number,
  totalDepois: number,
  o: { naoCobre: boolean; trocoAntes: number | null },
): string {
  const pergunta = o.naoCobre
    ? `O troco para ${valor(o.trocoAntes ?? 0)} não cobre o valor novo. Vai precisar de troco para quanto?`
    : 'Vai precisar de troco para quanto?';
  return [...cabecalho(numero, op, totalAntes, totalDepois), '', pergunta].join('\n');
}

export const opcoesDoTroco = (aReceber: number) => [...sugestoesDeTroco(aReceber), 'Não preciso de troco'];

/** A conferência da mudança, com os botões. O troco aparece quando há troco ou quando ele muda. */
export function textoDaConferencia(
  numero: string | null,
  op: OperacaoDoRobo,
  totalAntes: number,
  totalDepois: number,
  troco: { antes: number | null; depois: number | null; possivel: boolean },
): string {
  const linhas = cabecalho(numero, op, totalAntes, totalDepois);
  if (troco.possivel) {
    if (troco.depois !== troco.antes) linhas.push(troco.depois != null ? `Troco para ${valor(troco.depois)} (novo)` : 'Sem troco (novo)');
    else if (troco.depois != null) linhas.push(`Troco para ${valor(troco.depois)} (continua)`);
  }
  return [...linhas, '', 'Confere a mudança 👇'].join('\n');
}

export const OPCAO_PODE_ALTERAR = 'Pode alterar';
export const OPCAO_MUDAR_TROCO = 'Mudar o troco';
export const OPCAO_DEIXAR = 'Deixar como estava';
export const opcoesDaConferencia = (trocoPossivel: boolean) =>
  trocoPossivel ? [OPCAO_PODE_ALTERAR, OPCAO_MUDAR_TROCO, OPCAO_DEIXAR] : [OPCAO_PODE_ALTERAR, OPCAO_DEIXAR];

/**
 * A conferência da mudança no pedido JÁ PAGO no Pix (mig 373): as linhas da mudança, o total de antes → depois e o aviso
 * do Pix da diferença (`VALIDADE_DO_PIX_DO_ADICIONAL_MIN`; sem pagar, o pedido pode sair sem o item). Sem troco: o pedido está pago.
 */
export function textoDaConferenciaPeloPix(numero: string | null, op: OperacaoDoRobo, totalAntes: number, totalDepois: number): string {
  return [
    ...cabecalho(numero, op, totalAntes, totalDepois),
    '',
    avisoDoPixNaConferencia(diferencaDaMudanca(op), { entrega: trocaOTipo(op) }),
    '',
    'Mando o Pix? 👇',
  ].join('\n');
}
export const OPCOES_DA_CONFERENCIA_PELO_PIX = [OPCAO_MANDAR_PIX, OPCAO_DEIXAR];

/**
 * O botão da devolução (mig 557). O protótipo pede o valor no botão ("Tirar e devolver R$ 32,00"), mas o botão do WhatsApp
 * aceita até 20 letras (`LIMITE_DO_BOTAO`): vai "Devolver R$ 32,00" quando cabe, e "Tirar e devolver" (o valor fica no texto)
 * quando não cabe. Os dois são o mesmo sim (o atendente reconhece os dois — `dicaDaConfirmacaoDaMudanca`).
 */
export const OPCAO_TIRAR_E_DEVOLVER = 'Tirar e devolver';
export const LIMITE_DO_BOTAO = 20;
export function opcaoDeDevolver(valorCent: number): string {
  const comValor = `Devolver ${reaisDe(valorCent)}`;
  return Number.isFinite(valorCent) && valorCent > 0 && comValor.length <= LIMITE_DO_BOTAO ? comValor : OPCAO_TIRAR_E_DEVOLVER;
}
export function opcoesDaConferenciaPelaDevolucao(valorCent: number): string[] {
  return [opcaoDeDevolver(valorCent), OPCAO_DEIXAR];
}

/** "1 X-Bacon": o que sai do pedido na devolução (a linha inteira, ou o que sai dela quando fica o mesmo item com menos). */
export function oQueSaiDaMudanca(op: OperacaoDoRobo): string | null {
  if (op.tipo === 'tirar') return `${qtd(op.sai.quantidade)} ${op.sai.descricao}`;
  if (op.tipo === 'trocar') return `${qtd(op.sai.quantidade - op.entra.quantidade)} ${op.sai.descricao}`;
  return null;
}

/** "➖ 1 X-Bacon — R$ 32,00": o que sai (a linha inteira, ou o que sai dela quando fica o mesmo item com menos). */
function linhaDaSaida(op: OperacaoDoRobo): string {
  const saiCent = -Math.round(deltaDaMudanca(op) * 100);
  if (op.tipo === 'tirar') return `➖ ${qtd(op.sai.quantidade)} ${op.sai.descricao} — ${reaisDe(saiCent)}`;
  if (op.tipo === 'trocar') return `➖ ${qtd(op.sai.quantidade - op.entra.quantidade)} ${op.sai.descricao} — ${reaisDe(saiCent)}`;
  return linhasDaMudanca(op).join('\n');
}

/**
 * A conferência da DEVOLUÇÃO NO PIX (mig 557 — a bolha "conferência" do protótipo): o que sai com o valor, a parte do cupom (quando
 * há), "Volta para você no Pix", o total de antes → depois (a MESMA conta da gravação) e para onde vai o dinheiro.
 */
export function textoDaConferenciaPelaDevolucao(
  numero: string | null,
  op: OperacaoDoRobo,
  totalAntes: number,
  totalDepois: number,
  d: { valorCent: number; descontoCent: number },
): string {
  const linhas = [`Mudança no ${noPedido(numero)}`, linhaDaSaida(op)];
  if (d.descontoCent > 0) linhas.push(`   parte do cupom: − ${reaisDe(d.descontoCent)}`);
  linhas.push(`💠 Volta para você no Pix: ${reaisDe(d.valorCent)}`, `Total do pedido: ${valor(totalAntes)} → ${valor(totalDepois)}`);
  return [
    ...linhas,
    '',
    `Como o pedido já está pago, eu devolvo ${reaisDe(d.valorCent)} para a mesma conta que pagou o Pix` +
      (d.descontoCent > 0 ? ', que é o valor que você pagou por esse item com o desconto.' : '.'),
  ].join('\n');
}

/** A devolução com o servidor da loja ligado: a loja aplica e, aplicada, a devolução sai (a rotina avisa quando cair). */
export const TEXTO_DA_DEVOLUCAO_PEDIDA = 'Pedi a mudança à loja ⏳ Assim que ela confirmar, tiro o item e faço a devolução no Pix.';

/** As opções para perguntar se o cliente quer a equipe (a regra 9 das instruções: nunca "atendente" nos botões). */
export const OPCOES_DE_AJUDA = ['Sim, quero ajuda', 'Não, obrigado'];

const linhaDoValor = (total: number, troco: number | null) => `Total: ${valor(total)}${troco != null ? ` · troco para ${valor(troco)}` : ''}.`;

/** "A entrega vai para: Rua Ipê, 45 · Jardim América." — na mudança de endereço. */
const fraseDoEndereco = (e: EnderecoDoPedido | null | undefined) => (e ? ` A entrega vai para: ${enderecoCurto(e)}.` : '');

/** Mudou na hora (loja sem servidor ligado: a nuvem aplica). Na mudança de endereço, para onde a entrega vai agora. */
export function textoDoFeito(numero: string | null, total: number, troco: number | null, endereco?: EnderecoDoPedido | null): string {
  return [`✅ Pronto! ${noPedido(numero).replace(/^p/, 'P')} alterado.${fraseDoEndereco(endereco)}`, linhaDoValor(total, troco)].join('\n');
}

/**
 * O PEDIDO SEM CUSTO QUE GANHOU ALGO À PARTE (o dono, 25/12/2026: "como não tem custo, não tem forma de pagamento nesses casos, só se
 * ele adicionar algo à parte"): o prêmio cobriu tudo, então ninguém perguntou a forma. Agora tem o que pagar, e a pergunta vai junto
 * da confirmação; a resposta entra pelo `pedido_pagamento` (C14). Com a forma mudada só pela equipe, o atendente não pergunta o que não
 * pode gravar.
 */
export const PERGUNTA_DA_FORMA = 'Agora tem um valor a pagar: como você quer pagar?';

export function perguntaAFormaDepois(p: PedidoFeito): boolean {
  // O pedido de graça também vem `quitado` (não há nada a receber dele): com algo a pagar, deixa de ser.
  return p.semCusto === true && !motivoParaNaoMudar({ ...p, semCusto: false, quitado: false }, null, 'forma');
}

/** A confirmação com a pergunta no fim — só quando o total novo passou de zero. */
export function comAPerguntaDaForma(texto: string, perguntar: boolean | undefined, total: unknown): string {
  return perguntar && Math.round((Number(total) || 0) * 100) > 0 ? `${texto}\n\n${PERGUNTA_DA_FORMA}` : texto;
}

/**
 * O pedido que trocou de tipo (C9): "agora é entrega na Rua Ipê, 45" ou "agora é para retirar aqui na loja (Rua Central,
 * 10)". `confirmou`: a decisão do servidor da loja (a rotina da nuvem) — "A loja confirmou".
 */
function fraseDoTipo(numero: string | null, op: OperacaoDoRobo, confirmou: boolean): string {
  const n = noPedido(numero);
  const inicio = confirmou ? `✅ A loja confirmou: o ${n}` : `✅ Pronto! O ${n}`;
  if (op.tipo === 'retirada') return `${inicio} agora é para retirar aqui na loja${op.enderecoDaLoja ? ` (${op.enderecoDaLoja})` : ''}.`;
  const e = op.tipo === 'endereco' ? op.para : null;
  return `${inicio} agora é entrega${e ? ` na ${[e.rua, e.numero].filter((x) => x && String(x).trim()).join(', ')}` : ''}.`;
}

/** A observação para o entregador entrou (C9, RE-7): na hora, ou a loja confirmou. */
export function textoDaObservacaoAnotada(numero: string | null, texto: string, o: { confirmou?: boolean } = {}): string {
  const anotei = `anotei no ${noPedido(numero)} para o entregador: "${texto}".`;
  return o.confirmou ? `✅ A loja confirmou: ${anotei}` : `✅ Pronto! ${anotei.charAt(0).toUpperCase()}${anotei.slice(1)}`;
}

/** Mudou na hora o TIPO do pedido (C9; loja sem servidor ligado: a nuvem aplica). */
export function textoDoFeitoDoTipo(numero: string | null, op: OperacaoDoRobo, total: number, troco: number | null): string {
  return [fraseDoTipo(numero, op, false), linhaDoValor(total, troco)].join('\n');
}

// ───────────── C14: a forma de pagar na porta (FP-1, FP-7) ─────────────

/** O entregador leva a maquininha: a forma nova tem cartão (ou vale) e o pedido é de entrega (ERR-1460: na retirada, não há entregador). */
export const entregadorLevaAMaquininha = (op: OperacaoDoRobo) => op.tipo === 'forma' && op.maquininha && !op.retirada;

/** A parte em dinheiro da forma (a que leva o troco), ou null. */
export const parteEmDinheiro = (op: OperacaoDoRobo) => (op.tipo === 'forma' ? (op.partes.find((x) => x.meio === 'dinheiro') ?? null) : null);

/**
 * A conferência da forma nova: de → para (o troco da parte em dinheiro já no texto), o total que NÃO muda e, com o pedido já
 * na rua, que o entregador recebe o recado pelo app. A cozinha não muda nada; só o Pix agora segura a saída do pedido (TR-9).
 */
export function textoDaConferenciaDaForma(numero: string | null, op: OperacaoDoRobo, total: number, o: { naRua: boolean }): string {
  const linhas = cabecalho(numero, op, total, total);
  if (entregadorLevaAMaquininha(op)) linhas.push('O entregador leva a maquininha.');
  if (o.naRua) linhas.push('O pedido já saiu: aviso o entregador pelo app.');
  // P1b-2 (FP-3): o Pix ainda não pago vira a porta — ele é cancelado no banco (não dá mais para pagar por ele) e o pedido vai à loja.
  if (op.tipo === 'forma' && op.doPix) linhas.push('O Pix do pedido fica cancelado (não dá mais para pagar por ele) e o pedido vai para a loja.');
  // P1b (FP-2): o Pix agora — o valor, os 10 minutos e o que acontece sem pagar; o botão é "Mandar o Pix".
  if (op.tipo === 'forma' && Number(op.pix) > 0)
    return [
      ...linhas,
      '',
      `Eu te mando um Pix de ${valor(Number(op.pix))}. Ele vale ${VALIDADE_DO_PIX_DO_ADICIONAL_MIN} minutos: se não for pago a tempo, o pedido continua como estava, para pagar na entrega.`,
      '',
      'Mando o Pix? 👇',
    ].join('\n');
  return [...linhas, '', 'Confere a mudança 👇'].join('\n');
}

/** A pergunta do troco da parte em dinheiro ("Vai pagar R$ 20,00 em dinheiro: precisa de troco para quanto?"). */
export function textoDaPerguntaDoTrocoDaForma(numero: string | null, op: OperacaoDoRobo, total: number, o: { naoCobre: number | null } = { naoCobre: null }): string {
  const dinheiro = parteEmDinheiro(op);
  const parte = dinheiro ? valor(dinheiro.valor) : valor(total);
  const pergunta =
    o.naoCobre != null
      ? `O troco para ${valor(o.naoCobre)} não cobre os ${parte} em dinheiro. Vai precisar de troco para quanto?`
      : `Vai pagar ${parte} em dinheiro: precisa de troco para quanto?`;
  return [`Mudança no ${noPedido(numero)}`, ...linhasDaMudanca(op), '', pergunta].join('\n');
}

/** A recusa da forma (a da gravação — V74) dita ao cliente: o pago "não precisa pagar de novo"; a soma e o troco, como vieram. */
export function textoDaRecusaDaForma(numero: string | null, code: string | null | undefined, mensagem: string): string {
  if (code === 'PAGO_ONLINE')
    return `O ${noPedido(numero)} já está pago: não precisa pagar de novo. Se quiser pagar de outro jeito e receber o valor de volta, alguém da equipe resolve.`;
  return mensagem || `Não consegui mudar a forma de pagamento do ${noPedido(numero)} agora.`;
}

/** O recado ao app do entregador quando a forma muda com o pedido na rua (FP-1). */
export function textoDoRecadoDaForma(numero: string | null, op: OperacaoDoRobo): string {
  if (op.tipo !== 'forma') return '';
  return `O pagamento do ${noPedido(numero)} mudou: ${op.para}.${op.maquininha ? ' Leve a maquininha.' : ''}`;
}

/** A forma nova entrou (na hora, ou a loja confirmou); na rua, o recado ao entregador foi (ou não). */
export function textoDoFeitoDaForma(numero: string | null, op: OperacaoDoRobo, o: { confirmou?: boolean; recado?: 'foi' | 'nao_foi' | null } = {}): string {
  const n = noPedido(numero);
  const para = op.tipo === 'forma' ? op.para : '';
  // P1b-2 (FP-3): o Pix foi cancelado no banco e o pedido foi à loja.
  if (op.tipo === 'forma' && op.doPix)
    return `✅ Pronto! Cancelei o Pix do ${n}: o pagamento agora é ${para}, na ${op.retirada ? 'retirada' : 'entrega'}, e o pedido já foi para a loja.${entregadorLevaAMaquininha(op) ? ' O entregador leva a maquininha.' : ''}`;
  const inicio = o.confirmou ? `✅ A loja confirmou: o pagamento do ${n} agora é ${para}.` : `✅ Pronto! O pagamento do ${n} agora é ${para}.`;
  const maquininha = entregadorLevaAMaquininha(op) ? ' O entregador leva a maquininha.' : '';
  const recado =
    o.recado === 'foi' ? ' Avisei o entregador pelo app.' : o.recado === 'nao_foi' ? ' Não consegui avisar o entregador pelo app: a equipe avisa.' : '';
  return `${inicio}${maquininha}${recado}`;
}

/**
 * P1b-2 (FP-3): o que o banco disse do Pix na hora da troca. `ja_pago`: ele caiu antes (o pedido segue pago, sem cobrança na
 * porta); `cancelado`: o pedido foi cancelado antes (o Pix venceu); `sem_resposta`: o banco não confirmou o cancelamento — nada
 * mudou e o Pix continua valendo.
 */
export function textoDoPixNaTroca(numero: string | null, situacao: 'ja_pago' | 'cancelado' | 'sem_resposta'): string {
  const n = noPedido(numero);
  if (situacao === 'ja_pago') return `O Pix do ${n} já caiu ✅ Não precisa pagar na entrega: o pedido já foi para a loja.`;
  if (situacao === 'cancelado') return `O ${n} foi cancelado porque o Pix não foi pago a tempo. Se quiser, monto o pedido de novo por aqui, para pagar na entrega.`;
  return `Não consegui confirmar com o banco o cancelamento do Pix do ${n} agora, então nada mudou: o Pix continua valendo. Já chamei alguém da equipe para trocar a forma.`;
}

/** Pedida ao servidor da loja (a decisão chega em instantes, pela rotina da nuvem). */
export const TEXTO_DA_PEDIDA = 'Pedi a mudança à loja ⏳ Te confirmo aqui em instantes.';

/**
 * A decisão do servidor da loja, para o cliente. O motivo da recusa é da EQUIPE (o texto da regra da tela) — ao cliente
 * vai só "não conseguiu" e a oferta da equipe; "vencida" já abre o chamado (a rotina chama a equipe).
 */
export function textoDaDecisao(
  numero: string | null,
  situacao: 'aplicada' | 'recusada' | 'vencida',
  o: { total?: number | null; troco?: number | null; endereco?: EnderecoDoPedido | null; op?: OperacaoDoRobo | null } = {},
): string {
  const n = noPedido(numero);
  // C9 (RE-7): a observação para o entregador confirmada.
  if (situacao === 'aplicada' && o.op?.tipo === 'obs') return textoDaObservacaoAnotada(numero, o.op.texto, { confirmou: true });
  // C14: a forma de pagar na porta confirmada.
  if (situacao === 'aplicada' && o.op?.tipo === 'forma') return textoDoFeitoDaForma(numero, o.op, { confirmou: true });
  // C9: a troca de tipo confirmada diz o tipo novo (e onde: a rua da entrega ou a loja).
  if (situacao === 'aplicada' && trocaOTipo(o.op))
    return [fraseDoTipo(numero, o.op as OperacaoDoRobo, true), ...(o.total != null ? [linhaDoValor(o.total, o.troco ?? null)] : [])].join('\n');
  if (situacao === 'aplicada')
    return [`✅ A loja confirmou: ${n} alterado.${fraseDoEndereco(o.endereco)}`, ...(o.total != null ? [linhaDoValor(o.total, o.troco ?? null)] : [])].join('\n');
  if (situacao === 'vencida') return `A loja não respondeu à mudança do ${n}. Já chamei alguém da equipe — te respondem aqui em instantes 🙋`;
  return `A loja não conseguiu mudar o ${n} agora. Quer ajuda de alguém da equipe?`;
}

/** A recusa da gravação (o código da alteração) dita ao cliente. Sem código conhecido: a oferta da equipe. */
export function textoDaRecusaDaGravacao(numero: string | null, code: string | null | undefined): MotivoParaNaoMudar {
  const n = noPedido(numero);
  if (code === 'PAGO_ONLINE') return { motivo: 'pago', mensagem: `O ${n} já foi pago pelo link: a mudança precisa de alguém da equipe.`, chamaEquipe: true };
  if (code === 'NOTA_FISCAL') return { motivo: 'nota', mensagem: `O ${n} já tem nota fiscal: a mudança precisa de alguém da equipe.`, chamaEquipe: true };
  // Mig 557: a conta da devolução mudou entre a conferência e o "Tirar e devolver" (outra mudança, o cupom): nada saiu.
  if (code === 'VALOR_DA_DEVOLUCAO')
    return { motivo: 'devolucao_mudou', mensagem: `O valor a devolver do ${n} mudou enquanto você conferia: nada foi alterado. Quer que eu confira de novo?`, chamaEquipe: false };
  if (code === 'DEVOLUCAO_PIX') return { motivo: 'devolucao_equipe', mensagem: `A devolução do ${n} precisa de alguém da equipe.`, chamaEquipe: true };
  return { motivo: 'nao_mudou', mensagem: `Não consegui mudar o ${n} agora.`, chamaEquipe: true };
}

/** As ações do robô para a mudança do pedido feito, pelo `mexer_no_pedido` (a ferramenta do n8n não muda). */
export const ACOES_DA_MUDANCA = {
  por: ['pedido_por', 'por_no_pedido', 'adicionar_no_pedido', 'acrescentar_no_pedido', 'pedido_adicionar'],
  tirar: ['pedido_tirar', 'tirar_do_pedido', 'remover_do_pedido', 'pedido_remover'],
  trocar: ['pedido_trocar', 'trocar_no_pedido', 'pedido_alterar', 'alterar_item_do_pedido', 'mudar_item_do_pedido'],
  troco: ['troco_da_mudanca', 'pedido_troco', 'mudar_o_troco', 'mudar_troco'],
  // A mudança de endereço (PR 3b): abre aqui; o endereço novo vem pelo `definir_entrega` (a ferramenta que tem os campos).
  endereco: ['pedido_endereco', 'mudar_endereco', 'endereco_do_pedido', 'trocar_endereco', 'mudar_o_endereco'],
  // A troca entre retirada e entrega (C9): virar entrega abre como a do endereço (o endereço vem pelo `definir_entrega`);
  // virar retirada manda a conferência direto.
  entrega: ['pedido_virar_entrega', 'virar_entrega', 'trocar_para_entrega', 'mudar_para_entrega'],
  retirada: ['pedido_virar_retirada', 'virar_retirada', 'trocar_para_retirada', 'mudar_para_retirada'],
  // A observação para o entregador depois de pedir (C9, RE-7): na loja, a conferência; já saiu, o recado no app dele.
  obs: ['pedido_observacao', 'observacao_do_pedido_feito', 'recado_ao_entregador', 'obs_para_entregador'],
  // C14 (FP-1, FP-7): a forma de pagar na porta (em observacao: "cartão", "dinheiro troco 100", "cartão 30 + dinheiro").
  forma: ['pedido_pagamento', 'pedido_forma', 'mudar_pagamento', 'mudar_forma_de_pagamento', 'forma_de_pagamento_do_pedido'],
  confirmar: ['confirmar_mudanca', 'pode_alterar', 'confirmar_alteracao'],
  desistir: ['desistir_da_mudanca', 'deixar_como_estava', 'cancelar_mudanca', 'nao_alterar'],
};

/**
 * A LINHA DA IA ANTES DA CONFERÊNCIA (o dono aprovou em 03/12/2026 — a "cara de formulário" da 10ª rodada: C4, C5, C6, C14 com
 * nota 8, "sem reconhecer o pedido"). Na mudança do pedido já feito, a IA manda em `abertura` UMA frase curta dela que reconhece
 * o que o cliente pediu ("Claro, Marina! Com o bebê dormindo, o entregador não buzina.") e o Regem a põe ANTES do bloco fixo da
 * conferência — os dados, os botões e a ordem ficam como aprovados. O bloco é a fonte do que muda: a frase não leva número
 * (item, valor, hora, nº do pedido), pergunta (quem pergunta são os botões), link, "R$" nem a cozinha (a trava só vale em parte
 * das mudanças, e a linha dela já está no bloco). Fora disso — ou vazia, o "não disse" da ferramenta (V134) —, o bloco sai
 * sozinho, como antes. Só nas ações que mandam a conferência na mesma chamada (o endereço e o "virar entrega" pedem o endereço
 * antes, pelo `definir_entrega`).
 */
export const ACOES_COM_ABERTURA: readonly string[] = [
  ...ACOES_DA_MUDANCA.por,
  ...ACOES_DA_MUDANCA.tirar,
  ...ACOES_DA_MUDANCA.trocar,
  ...ACOES_DA_MUDANCA.obs,
  ...ACOES_DA_MUDANCA.forma,
  ...ACOES_DA_MUDANCA.retirada,
];
export const MAX_LETRAS_DA_ABERTURA = 120;
const FORA_DA_ABERTURA = /\d|\?|R\$|https?:|www\.|OPCOES|cozinha/iu;

/** A frase da IA que vai antes da conferência, conferida — `null` quando não serve (o bloco sai sozinho). */
export function aberturaDaConferencia(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  if (t.length < 2 || t.length > MAX_LETRAS_DA_ABERTURA || FORA_DA_ABERTURA.test(t)) return null;
  return t;
}

/** O texto que sai: a frase da IA, uma linha em branco e o bloco da conferência; sem frase, o bloco como era. */
export const comAbertura = (abertura: string | null | undefined, texto: string): string => (abertura ? `${abertura}\n\n${texto}` : texto);

/** A mudança da conversa (a coluna jsonb) — o que não tem a forma certa conta como nenhuma. */
export function lerMudanca(v: unknown): MudancaDoRobo | null {
  if (!v || typeof v !== 'object') return null;
  // A que espera o pedido entrar é lida à parte (`lerMudancaQueEspera`): nunca vai junto quando esta é regravada.
  const { esperaEntrar: _espera, ...m } = v as MudancaDoRobo & { esperaEntrar?: unknown };
  if (typeof m.id !== 'string' || typeof m.pedidoId !== 'string' || !m.op || typeof (m.op as any).tipo !== 'string') return null;
  return m;
}

/**
 * O pedido pago no Pix em que dá só para PÔR item (mig 373 — o Regem cobra a diferença num Pix). Tirar ou trocar fica com a
 * equipe, e a IA recebe o MOTIVO exato: o mesmo da gravação (`motivoDaBase`, o que a mexer_no_pedido responderia). Sem ele, a
 * IA inventava um — no pedido nº 84 (06/12/2026) a devolução no Pix estava ligada e o servidor da loja ainda na 1.30.17, e o
 * atendente disse ao cliente que o pedido "já estava em produção" (ERR-1537).
 */
function comoMudarSoPondo(p: PedidoFeito) {
  // Aqui a devolução está desligada ou tem um motivo (ligada e sem motivo, o ramo é o da devolução). Sem a base, o motivo é o
  // da devolução desligada — o `??` só fecha o tipo.
  const tirar = motivoDaBase(p.devolucao, p.numero) ?? (motivoDaBase(null, p.numero) as MotivoDaDevolucao);
  return {
    soPor: true,
    motivoTirar: tirar.motivo,
    comoMudar: [
      `O pedido já foi pago no Pix: dá só para PÔR item — mexer_no_pedido com acao = pedido_por (produto, quantidade, versão, adicionais, observação). O Regem manda ao cliente a conferência com o valor do Pix da diferença, que vale ${VALIDADE_DO_PIX_DO_ADICIONAL_MIN} minutos.`,
      `Tirar ou trocar item deste pedido é com a equipe, por este motivo: "${tirar.mensagem}" Se o cliente pedir, diga esse motivo com as suas palavras, sem acrescentar outro, e pergunte se ele quer ajuda da equipe, terminando com OPCOES: Sim, quero ajuda | Não, obrigado.`,
      'Trocar entre retirada e entrega: veja podeTrocarOTipo.',
    ].join(' '),
  };
}

/** Como o robô vê o pedido feito (`ver_pedido`): os itens numerados, o que dá para mudar e como pedir a mudança. */
export function visaoDoPedidoFeito(p: PedidoFeito, situacaoParaOCliente: string, m: MudancaDoRobo | null, espera: MudancaQueEspera | null = null) {
  // O pedido que está entrando agora já aceita a mudança (quem espera é o Regem): o que dá para mudar é o que daria com ele na loja.
  const entrando = MOTIVOS_DE_QUEM_ENTRA.includes(motivoParaNaoMudar(p)?.motivo ?? '');
  return {
    ...visaoDoPedidoNaLoja(entrando ? { ...p, status: 'confirmado', aceitoNaLoja: false } : p, situacaoParaOCliente, m),
    ...(entrando ? { estaEntrando: `${textoDeQuemEntra(p)} ${COMO_MUDAR_QUEM_ENTRA}` } : {}),
    ...(espera?.pedidoId === p.id
      ? { mudancaAnotada: { mudanca: espera.quer, situacao: 'anotada: assim que o pedido entrar no sistema da loja, o Regem manda a conferência sozinho' } }
      : {}),
  };
}

function visaoDoPedidoNaLoja(p: PedidoFeito, situacaoParaOCliente: string, m: MudancaDoRobo | null) {
  const motivo = motivoParaNaoMudar(p);
  const motivoEnd = motivoParaNaoMudar(p, null, 'endereco');
  // C9: a troca entre retirada e entrega tem a regra dela (uma por pedido; pago, agendado e o servidor antigo: a equipe).
  const motivoTipo = motivoParaNaoMudar(p, null, 'tipo');
  // C14: a forma de pagar na porta tem a regra dela (vale na rua; o pago e o ajuste desligado: a equipe).
  const motivoForma = motivoParaNaoMudar(p, null, 'forma');
  // O pedido que já saiu: o endereço novo vai para a equipe como urgente (o robô pega o endereço e chama — PR 3b-2).
  const enderecoPelaEquipe = p.status === 'despachado' && !motivoDoEnderecoDepoisQueSaiu(p);
  const emAndamento = m && m.pedidoId === p.id && !m.situacao ? m : null;
  return {
    numero: p.numero,
    situacao: situacaoParaOCliente,
    ...(p.tipo === 'entrega' ? { endereco: enderecoCurto(p.endereco) + (p.endereco.referencia ? ` (${p.endereco.referencia})` : '') } : { retirada: true }),
    itens: p.itens.map((i) => ({
      linha: i.linha,
      item: `${qtd(i.quantidade)}x ${comObs(i.descricao, i.observacao)}`,
      valor: valor(i.precoUnitario * i.quantidade),
      ...(i.pronto ? { prontoNaCozinha: true } : {}),
    })),
    total: valor(p.total),
    ...(p.mudancas?.length ? { mudancasDoCliente: p.mudancas } : {}),
    podeMudar: !motivo,
    ...(motivo ? { motivo: motivo.motivo, mensagem: motivo.mensagem, chamaEquipe: motivo.chamaEquipe } : {}),
    ...(motivo
      ? {}
      : p.pagoAntes && p.pagoNoPix && !!p.devolucao?.ligado && !motivoDaBase(p.devolucao, p.numero)
        ? {
            // Mig 557: pago no Pix com "O atendente devolve no Pix" ligado — tirar item vai pela devolução (e pôr, pelo Pix da
            // diferença, quando a loja cobra no Pix).
            comoMudar: [
              'O pedido já foi pago no Pix.',
              p.cobraNoPix
                ? `PÔR item: mexer_no_pedido com acao = pedido_por (produto, quantidade, versão, adicionais, observação) — o Regem manda a conferência com o valor do Pix da diferença, que vale ${VALIDADE_DO_PIX_DO_ADICIONAL_MIN} minutos.`
                : 'Pôr item deste pedido é com a equipe.',
              'TIRAR item (ou diminuir a quantidade de um item): mexer_no_pedido com acao = pedido_tirar (linha) ou pedido_trocar (linha e a quantidade menor) — o Regem manda a conferência com o valor que VOLTA no Pix e o botão de devolver ("Devolver R$ …", ou "Tirar e devolver" quando o valor não cabe no botão). Não calcule nem prometa valor: quem diz é a conferência.',
              'Trocar por outro produto é com a equipe. Trocar entre retirada e entrega: veja podeTrocarOTipo.',
            ].join(' '),
          }
        : p.pagoAntes
        ? comoMudarSoPondo(p)
        : {
            comoMudar:
              'mexer_no_pedido com acao = pedido_por (produto, quantidade, versão, adicionais, observação), pedido_tirar (linha) ou pedido_trocar (linha e o que muda: produto, quantidade, versão, adicionais ou observação).',
          }),
    ...(p.pixParaOAtendente ? { pixDoPedido: p.pixParaOAtendente } : {}),
    // O endereço tem a regra dele (só na entrega): pode dar para mudar o endereço e não os itens.
    podeMudarEndereco: !motivoEnd,
    ...(enderecoPelaEquipe
      ? {
          enderecoPelaEquipe: true,
          comoMudarEndereco:
            'O pedido já saiu: mexer_no_pedido com acao = pedido_endereco e o endereço novo em definir_entrega — o Regem chama a equipe como urgente (ela avisa o entregador). Não prometa a mudança.',
        }
      : motivoEnd
        ? motivoEnd.motivo !== motivo?.motivo
          ? { motivoEndereco: motivoEnd.motivo, mensagemEndereco: motivoEnd.mensagem }
          : {}
        : { comoMudarEndereco: 'mexer_no_pedido com acao = pedido_endereco; depois o endereço novo em definir_entrega (rua, número, bairro e referência).' }),
    // C9 (RE-7): a observação para o entregador — na loja, pela conferência; já saiu, o recado vai ao app dele.
    ...(p.tipo === 'entrega' && (STATUS_ALTERAVEL.includes(p.status) || p.status === 'despachado')
      ? {
          comoPorObservacao:
            'Observação para o entregador (não buzinar, interfone, ligar ao chegar): mexer_no_pedido com acao = pedido_observacao e observacao = o texto, como o cliente disse.',
        }
      : {}),
    // O cliente que não achou, não copiou ou perdeu o código (a noite de 26/12/2026 — ERR-2050): o mesmo Pix, de novo.
    ...(p.pixAguardando && p.pixValeAte
      ? {
          comoMandarOPixDeNovo: `O cliente pediu o Pix, o código ou a chave deste pedido: mexer_no_pedido com acao = pedido_pagamento e observacao = "pix" — o Regem manda o MESMO código de novo, sem conferência. Ele vale até ${p.pixValeAte}; sem o pagamento, o pedido é cancelado sozinho.`,
        }
      : {}),
    // C14 (FP-1, FP-7): mudar a forma de pagar na porta (também com o pedido na rua).
    podeMudarPagamento: !motivoForma,
    ...(motivoForma
      ? motivoForma.motivo !== motivo?.motivo
        ? { motivoPagamento: motivoForma.motivo, mensagemPagamento: motivoForma.mensagem }
        : {}
      : {
          comoMudarPagamento: p.pixAguardando
            ? 'O Pix deste pedido ainda NÃO FOI PAGO (o pedido espera o Pix para ir à loja). Se o cliente quer pagar NA ENTREGA: mexer_no_pedido com acao = pedido_pagamento e observacao = a forma (ex.: "dinheiro troco 50", "cartão", "cartão 30 + dinheiro"). O Regem manda a conferência; no "Pode alterar", cancela o Pix no banco e o pedido vai para a loja.'
            : motivoDoPixAgora(p)
            ? 'Forma de pagar na entrega (dinheiro, cartão na maquininha, vale-refeição ou as da loja), ou em duas formas: mexer_no_pedido com acao = pedido_pagamento e observacao = a forma (ex.: "cartão", "dinheiro troco 100", "cartão 30 + dinheiro"). O Pix agora é com a equipe.'
            : 'Forma de pagar na entrega (dinheiro, cartão na maquininha, vale-refeição ou as da loja), em duas formas, ou o PIX AGORA (de tudo ou de uma parte): mexer_no_pedido com acao = pedido_pagamento e observacao = a forma (ex.: "cartão", "dinheiro troco 100", "cartão 30 + dinheiro", "pix", "pix 20 + dinheiro"). O Pix agora: o Regem manda a conferência com "Mandar o Pix" e, depois, o código de 10 minutos.',
        }),
    // C9: trocar entre retirada e entrega (o pedido ainda na loja).
    podeTrocarOTipo: !motivoTipo,
    ...(motivoTipo
      ? motivoTipo.motivo !== motivo?.motivo
        ? { motivoTipo: motivoTipo.motivo, mensagemTipo: motivoTipo.mensagem }
        : {}
      : {
          comoTrocarOTipo:
            p.tipo === 'retirada'
              ? 'Virar ENTREGA: mexer_no_pedido com acao = pedido_virar_entrega; depois o endereço em definir_entrega (rua, número, bairro e referência).'
              : 'Virar RETIRADA na loja: mexer_no_pedido com acao = pedido_virar_retirada (o Regem manda a conferência sem a taxa de entrega).',
        }),
    ...(emAndamento
      ? {
          mudancaEmConferencia: {
            mudanca:
              emAndamento.op.tipo === 'endereco' && !emAndamento.op.para
                ? [
                    emAndamento.op.virarEntrega
                      ? '🛵 virar entrega: esperando o endereço'
                      : emAndamento.depoisQueSaiu
                        ? '📍 esperando o endereço novo (o pedido já saiu: vai para a equipe)'
                        : '📍 esperando o endereço novo',
                  ]
                : linhasDaMudanca(emAndamento.op),
            ...(emAndamento.aguardaTroco ? { esperandoOTroco: true } : {}),
            ...(emAndamento.aguardaEndereco ? { esperandoOEndereco: true } : {}),
          },
        }
      : {}),
    dica: 'Só fale deste pedido se o cliente quiser saber dele ou mudar algo nele.',
  };
}
