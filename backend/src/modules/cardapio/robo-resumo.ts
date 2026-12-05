/* eslint-disable @typescript-eslint/no-explicit-any */
import { paraCentavos, paraReais } from '../../util/dinheiro';
import { inicioDoPreparo, preparoDoTipo, quandoDaCozinha, quandoDoAgendado } from '../../common/pedido-agendado';
import { reais } from './robo-consultas';

// O RESUMO DO PEDIDO REGISTRADO PELO ROBÔ (Fase 5, F4 — pedido do dono de 30/10/2026): o texto que o cliente recebe no
// WhatsApp quando o pedido entra no Regem. Sai do pedido GRAVADO (`pedido_externo`), nunca do que a IA lembra: número,
// itens com as escolhas e as observações, subtotal, entrega, desconto, TOTAL, forma de pagamento e troco. Uma informação
// por linha, com espaço entre os blocos e o que importa em negrito (o *texto* do WhatsApp), para não cansar a vista.
// Sempre por ESCRITO, também na conversa por áudio (resumo em áudio fica longo e difícil de acompanhar — o dono).

/** "X-Bacon · Grande (Bacon extra, Coca-Cola)" → o nome e as escolhas, cada uma na sua linha. */
export function partesDoItem(descricao: unknown): { nome: string; escolhas: string[] } {
  const d = String(descricao ?? '').trim();
  const m = d.match(/^(.*\S)\s\((.+)\)$/);
  if (!m) return { nome: d, escolhas: [] };
  return { nome: m[1], escolhas: m[2].split(', ').map((s) => s.trim()).filter(Boolean) };
}

const SITUACAO: Record<string, { texto: string; aceito: boolean }> = {
  novo: { texto: 'recebido — a loja vai aceitar em instantes', aceito: false },
  confirmado: { texto: 'aceito e em produção', aceito: true },
  pronto: { texto: 'pronto', aceito: true },
  despachado: { texto: 'saiu para entrega', aceito: true },
  concluido: { texto: 'entregue', aceito: true },
  cancelado: { texto: 'cancelado', aceito: false },
};

/** Os dados do resumo PARA CONFERIR (antes de registrar), tirados do carrinho com as contas do cardápio. */
export type ParaConferir = {
  itens: { quantidade: number; descricao: string; observacao: string | null; totalCent: number | null }[];
  subtotal: number;
  tipo: 'entrega' | 'retirada' | null;
  endereco?: { rua: string; numero: string; bairro: string | null; referencia: string | null } | null;
  taxa: number;
  /** Bloco 1b: os descontos do pedido (cupom, prêmio da fidelidade, cashback), já rateados como o pedido grava. */
  descontos?: { rotulo: string; valor: number }[];
  total: number;
  /** O cashback (em reais) e os pontos que o pedido dá na confirmação (a conta do crédito). */
  cashbackGanho?: number;
  pontosGanhos?: number;
  formaNome: string | null;
  trocoPara: number | null;
  semTroco: boolean;
  observacao: string | null;
  /** Pedido agendado (D4c): "amanhã (sexta), 19:30" — a linha "🕒 Agendado para" no resumo. */
  agendadoPara?: string | null;
};

/** As opções do resumo para conferir (os três botões). */
export const OPCOES_DA_CONFERENCIA = ['Pode registrar', 'Pôr observação', 'Quero mudar algo'];

/**
 * PEDIDO IGUAL (mig 360; pedido do dono, 03/11/2026): com um pedido igual do mesmo cliente há pouco, o resumo para
 * conferir pergunta se são dois — o "Pode registrar" dá lugar a estes botões.
 */
export const OPCOES_DO_REPETIDO = ['Sim, quero os dois', 'Não, foi repetido', 'Quero mudar algo'];

/** A resposta do cliente sem acento, sem pontuação nem emoji, em minúsculas e com um espaço entre as palavras. */
export function normalizarResposta(texto: unknown): string {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// A CONFIRMAÇÃO DO RESUMO (mig 431 — o documento do dono de 16/11/2026): só conta o que o CLIENTE mandou, sozinho na
// mensagem — o 1º botão de cada conferência ("Pode registrar", "Sim, quero os dois"), o "1" do menu numerado (Evolution) ou
// um sim claro. "Obrigado", figurinha, emoji, áudio e "sim, mas tira a cebola" NÃO confirmam (o último muda o pedido, que
// manda outro resumo). A cortesia em volta ("sim, pode registrar por favor", "ok obrigado") não atrapalha.
const CONFIRMACOES = new Set(
  [
    OPCOES_DA_CONFERENCIA[0],
    OPCOES_DO_REPETIDO[0],
    '1', 'sim', 's', 'ss', 'sim sim', 'sim pode', 'sim pode registrar', 'sim pode confirmar', 'sim esta certo', 'sim ta certo', 'sim tudo certo', 'sim quero',
    'pode', 'pode sim', 'pode registrar', 'pode confirmar', 'pode mandar', 'pode fazer', 'pode fechar', 'pode seguir',
    'confirmo', 'confirma', 'confirmar', 'confirmado', 'confirmadissimo',
    'isso', 'isso mesmo', 'isso ai', 'exato', 'certo', 'certinho', 'correto', 'ta certo', 'esta certo', 'tudo certo', 'ta tudo certo', 'esta tudo certo', 'tudo certinho',
    // "tá certinho" e "tá bom" (a 13ª rodada da avaliação, 03/12/2026 — F3: "Ah meu filho, tá certinho sim. Pode registrar." não registrou).
    'ta certinho', 'esta certinho', 'ta tudo certinho', 'esta tudo certinho', 'ta bom', 'esta bom', 'ta otimo', 'ta perfeito', 'tudo ok',
    'ok', 'okay', 'blz', 'beleza', 'fechado', 'fechou', 'perfeito', 'show', 'positivo', 'yes', 'aham', 'uhum',
    // A OPÇÃO 1 dita com a palavra (a 16ª rodada da avaliação, 04/12/2026 — F3: "Pode registrar, meu filho. Opção 1" três vezes e o
    // pedido não saiu; o 1º botão da conferência é sempre o sim: "Pode registrar" ou "Sim, quero os dois").
    'opcao 1', 'opcao um', 'a opcao 1', 'opcao numero 1', 'numero 1', 'o numero 1', 'o 1', 'a 1', 'a primeira', 'primeira opcao', 'a primeira opcao',
    // O "número um" por extenso (a 25ª rodada — ver o "pode ser" logo abaixo).
    'numero um', 'o numero um', 'a opcao um',
  ].map(normalizarResposta),
);
// A cortesia e o jeito de chamar quem atende (a 5ª rodada da avaliação, 03/12/2026 — F3: o cliente idoso mandou "Pode registrar meu
// filho" três vezes e o pedido não saiu; "já falei" também é só a impaciência em volta do sim). A interjeição do começo ("ah", "opa",
// "oi") também (a 13ª rodada, F3 de novo).
const CORTESIA = new Set([
  'por', 'favor', 'pfv', 'pf', 'pfvr', 'obrigado', 'obrigada', 'obg', 'brigado', 'valeu', 'vlw', 'entao', 'ja', 'agora',
  'moco', 'moca', 'amigo', 'amiga', 'meu', 'minha', 'filho', 'filha', 'querido', 'querida', 'senhor', 'senhora', 'dona',
  'amor', 'flor', 'parceiro', 'parceira', 'mano', 'irmao', 'chefe', 'patrao', 'falei', 'viu',
  'ah', 'ahh', 'aah', 'oh', 'opa', 'oi', 'ola',
]);
/** Até quantas palavras a mensagem inteira (com a cortesia) e o que sobra dela (sem a cortesia) podem ter. */
const PALAVRAS_DA_MENSAGEM = 14;
const PALAVRAS_SEM_CORTESIA = 8;
/** O maior número de palavras de uma confirmação conhecida (para juntar as seguidas). */
const PALAVRAS_DA_MAIOR = Math.max(...[...CONFIRMACOES].map((c) => c.split(' ').length));

/**
 * As palavras são uma confirmação conhecida — ou várias seguidas, "pode registrar, tá tudo certo" (F3 da 5ª rodada) e "1) Pode
 * registrar", a opção 1 copiada inteira do menu numerado (B2 da 1ª rodada)? Qualquer palavra fora delas ("sem cebola", "mas",
 * "não") e não é: o que muda o pedido manda outro resumo.
 */
function soConfirmacoes(palavras: readonly string[]): boolean {
  const n = palavras.length;
  if (!n) return false;
  const chega = new Array<boolean>(n + 1).fill(false);
  chega[0] = true;
  for (let i = 0; i < n; i++) {
    if (!chega[i]) continue;
    for (let k = 1; k <= PALAVRAS_DA_MAIOR && i + k <= n; k++) if (CONFIRMACOES.has(palavras.slice(i, i + k).join(' '))) chega[i + k] = true;
  }
  return chega[n];
}

/**
 * A mensagem do cliente confirma o resumo para conferir? Só texto (o botão chega como texto); a cortesia em volta é
 * tirada; o que sobra tem de ser confirmação conhecida (uma ou várias seguidas). Áudio, foto e figurinha nunca (quem chama passa
 * o tipo). O limite de palavras conta o que sobra sem a cortesia (o idoso fala mais em volta do sim — F3 da 13ª rodada), com um teto
 * para a mensagem inteira.
 */
export function ehConfirmacaoDoResumo(texto: unknown): boolean {
  const palavras = normalizarResposta(texto).split(' ').filter(Boolean);
  if (!palavras.length || palavras.length > PALAVRAS_DA_MENSAGEM) return false;
  const semCortesia = palavras.filter((p) => !CORTESIA.has(p));
  if (semCortesia.length > PALAVRAS_SEM_CORTESIA) return false;
  const semPodeSer = semOPodeSer(semCortesia);
  return soConfirmacoes(semPodeSer.length ? semPodeSer : semCortesia);
}

/**
 * O "PODE SER" JUNTO DE UMA CONFIRMAÇÃO (a 25ª rodada da avaliação, 05/12/2026 — F3, ERR-1456: "Pode registrar meu filho, pode ser o
 * número 1" duas vezes e o pedido não saiu). Sozinho ele continua fora — responde a qualquer pergunta, não é o sim do resumo (decisão
 * da 16ª rodada) —, mas no meio de um sim ("pode registrar, pode ser o número 1", "pode ser a primeira") não atrapalha: sai antes da
 * conferência, e o que sobra tem de ser confirmação.
 */
function semOPodeSer(palavras: readonly string[]): string[] {
  const fica: string[] = [];
  for (let i = 0; i < palavras.length; i++) {
    if (palavras[i] === 'pode' && palavras[i + 1] === 'ser') {
      i++;
      continue;
    }
    fica.push(palavras[i]);
  }
  return fica;
}

/** O outro pedido como o cliente entende: o número que ele recebeu, a hora e a situação. */
export type PedidoIgualNaConversa = { numero: string | null; hora: string | null; situacao: string };

/**
 * O resumo para conferir COM a pergunta do pedido igual: o aviso no alto e, no lugar do "Está tudo certo?", a pergunta
 * (é a última linha — a que vira o texto dos botões quando o resumo passa do limite da mensagem).
 */
export function textoParaConferirRepetido(texto: string, outro: PedidoIgualNaConversa): string {
  const linhas = String(texto ?? '').split('\n');
  if (/^Está tudo certo/.test(linhas[linhas.length - 1] ?? '')) linhas.pop();
  while (linhas.length && !linhas[linhas.length - 1].trim()) linhas.pop();
  const quando = outro.hora ? ` às ${outro.hora}` : '';
  const numero = outro.numero ? ` (nº ${outro.numero})` : '';
  return [
    `⚠️ *Você já fez um pedido igual hoje${quando}*${numero}, e ele está *${outro.situacao}*.`,
    '',
    ...linhas,
    '',
    'Quer que a gente produza e envie *os dois* pedidos? 👇',
  ].join('\n');
}

/** "Troco para R$ 100,00 → troco de R$ 30,00" (ou só "Troco para…" quando a nota não passa do total). */
function linhaDoTroco(trocoPara: number, total: number): string {
  const volta = paraReais(paraCentavos(trocoPara) - paraCentavos(total));
  return volta > 0 ? `Troco para ${reais(trocoPara)} → *troco de ${reais(volta)}*` : `Troco para ${reais(trocoPara)}`;
}

/** "🎁 Com este pedido você ganha R$ 2,50 de cashback" (e/ou os pontos) — nada quando o pedido não dá cashback. */
export function linhaDoGanho(valor?: number | null, pontos?: number | null, registrado = false): string | null {
  const partes = [Number(valor) > 0 ? `*${reais(Number(valor))}* de cashback` : '', Number(pontos) > 0 ? `*${Number(pontos)} pontos*` : ''].filter(Boolean);
  if (!partes.length) return null;
  return registrado
    ? `🎁 Você ganha ${partes.join(' e ')} com este pedido (entra no seu saldo quando a loja aceitar).`
    : `🎁 Com este pedido você ganha ${partes.join(' e ')}.`;
}

/**
 * O RESUMO PARA CONFERIR (F5 — teste do dono, 31/10/2026): antes de registrar, o Regem manda ao cliente o pedido inteiro
 * — itens com as escolhas e as observações, entrega, pagamento, troco, a observação do pedido e o total — com os botões
 * "Pode registrar / Pôr observação / Quero mudar algo". No teste, o robô montava esse resumo sozinho e mandava só
 * "Pedido de 3 itens… Total: R$ 101,00", sem dizer os itens. O mesmo jeito do resumo final, para não cansar a vista.
 */
export function textoParaConferir(c: ParaConferir): string {
  const l: string[] = ['🧾 *Confere o seu pedido:*', ''];
  for (const it of c.itens) {
    const { nome, escolhas } = partesDoItem(it.descricao);
    l.push(`*${it.quantidade}x ${nome}*${it.totalCent != null ? ` — ${reais(paraReais(it.totalCent))}` : ''}`);
    for (const e of escolhas) l.push(`   + ${e}`);
    if (it.observacao) l.push(`   📝 _${String(it.observacao).trim()}_`);
  }
  l.push('');
  l.push(`Subtotal: ${reais(c.subtotal)}`);
  if (c.tipo === 'entrega') l.push(c.taxa > 0 ? `Taxa de entrega: ${reais(c.taxa)}` : 'Entrega: *grátis* 🎉');
  for (const d of c.descontos ?? []) if (d.valor > 0) l.push(`${d.rotulo}: −${reais(d.valor)}`);
  l.push(`💰 *Total: ${reais(c.total)}*`);
  const ganho = linhaDoGanho(c.cashbackGanho, c.pontosGanhos);
  if (ganho) l.push(ganho);
  l.push('');
  if (c.tipo === 'entrega' && c.endereco) {
    l.push('🛵 *Entrega*');
    const rua = [c.endereco.rua, c.endereco.numero].filter(Boolean).join(', ');
    if (rua) l.push(rua);
    if (c.endereco.bairro) l.push(String(c.endereco.bairro));
    if (c.endereco.referencia) l.push(`Ref.: ${c.endereco.referencia}`);
  } else if (c.tipo === 'retirada') l.push('🏪 *Retirada na loja*');
  if (c.agendadoPara) l.push(`🕒 *Agendado para ${c.agendadoPara}*`);
  l.push('');
  l.push('💳 *Pagamento*');
  l.push(c.formaNome || 'a combinar');
  if (c.trocoPara != null && c.trocoPara > 0) l.push(linhaDoTroco(c.trocoPara, c.total));
  else if (c.semTroco) l.push('Sem troco');
  if (c.observacao) {
    l.push('');
    l.push('📝 *Observação do pedido*');
    l.push(String(c.observacao).trim());
  }
  l.push('');
  l.push('Está tudo certo? 👇');
  return l.join('\n');
}

/**
 * O PEDIDO AGENDADO no resumo do registro (a 8ª rodada da avaliação do atendente, 03/12/2026 — B11, ERR-1248): aceito pela loja,
 * o agendado fica "confirmado" até a cozinha começar, e o resumo dizia "Seu pedido foi aceito e já está em produção!" sem o
 * horário — o cliente que agendou para amanhã lia que o lanche já estava sendo feito. A MESMA conta do
 * `situacaoDoAgendadoParaOAtendente` (o horário menos o preparo do tipo); null = não é um agendado por acontecer.
 */
function agendadoDoResumo(
  ped: any,
  tempoMin: number | null | undefined,
  agora: Date,
): { quando: string; linhaFinal: string; situacao: string } | null {
  if (ped?.retiradaTipo !== 'agendado' || !ped?.agendamento) return null;
  const ag = new Date(ped.agendamento);
  if (isNaN(ag.getTime())) return null;
  const quando = quandoDoAgendado(ag, agora).texto;
  const status = String(ped?.status ?? 'novo');
  const comeca = inicioDoPreparo(ag, preparoDoTipo({ tempoEntregaMin: tempoMin, tempoRetiradaMin: tempoMin }, ped?.tipo));
  if (status === 'confirmado' && agora.getTime() >= comeca.getTime()) return null; // a cozinha já começou: vale o de sempre
  if (status === 'confirmado') {
    const cozinha = quandoDaCozinha(comeca, agora);
    return {
      quando,
      linhaFinal: `📅 *Seu pedido está agendado para ${quando}!* A loja já aceitou, e a cozinha começa a preparar ${cozinha}.`,
      situacao: `aceito e AGENDADO para ${quando} — ainda não está em produção: a cozinha começa ${cozinha}`,
    };
  }
  if (status !== 'novo') return null;
  const depois = ped?.statusPagamento === 'aguardando' ? 'Assim que o Pix cair, ele fica garantido no horário.' : 'Assim que a loja aceitar, ele fica garantido no horário.';
  return {
    quando,
    linhaFinal: `📩 *Recebemos seu pedido agendado para ${quando}!* ${depois}`,
    situacao: `recebido e AGENDADO para ${quando} — a loja ainda vai aceitar`,
  };
}

export function resumoDoPedido(
  ped: any,
  opts: {
    formaNome?: string | null;
    tempoMin?: number | null;
    observacao?: string | null;
    ganho?: { valor: number; pontos: number } | null;
    agora?: Date;
  } = {},
): { texto: string; situacao: string; aceito: boolean; aviso: 'confirmado' | 'agendado' | null } {
  const itens: any[] = Array.isArray(ped?.itens) ? ped.itens : [];
  const sit = SITUACAO[String(ped?.status ?? 'novo')] ?? SITUACAO.novo;
  const agendado = agendadoDoResumo(ped, opts.tempoMin, opts.agora ?? new Date());
  const numero = ped?.displayId ?? ped?.numero ?? '';
  const l: string[] = [];
  l.push(`✅ *Pedido nº ${numero} registrado!*`);
  if (ped?.clienteNome && !['Cliente', 'Cardápio'].includes(ped.clienteNome)) l.push(`Obrigado, ${String(ped.clienteNome).split(' ')[0]}!`);
  l.push('');
  l.push('🧾 *Itens*');
  let somaCent = 0;
  for (const it of itens) {
    const qtd = Number(it?.quantidade) || 1;
    const linhaCent = paraCentavos(Number(it?.precoUnitario) || 0) * qtd;
    somaCent += linhaCent;
    const { nome, escolhas } = partesDoItem(it?.descricao);
    l.push(`*${qtd}x ${nome}* — ${reais(paraReais(linhaCent))}`);
    for (const e of escolhas) l.push(`   + ${e}`);
    if (it?.observacao) l.push(`   📝 _${String(it.observacao).trim()}_`);
  }
  l.push('');
  const subtotal = ped?.valorBruto != null ? Number(ped.valorBruto) : paraReais(somaCent);
  const taxa = Number(ped?.taxaEntrega) || 0;
  const desconto = Number(ped?.desconto) || 0;
  const total = Number(ped?.total) || 0;
  l.push(`Subtotal: ${reais(subtotal)}`);
  if (ped?.tipo === 'entrega') l.push(taxa > 0 ? `Taxa de entrega: ${reais(taxa)}` : 'Entrega: *grátis* 🎉');
  if (desconto > 0) l.push(`Desconto: −${reais(desconto)}`);
  l.push(`💰 *Total: ${reais(total)}*`);
  const ganho = linhaDoGanho(opts.ganho?.valor, opts.ganho?.pontos, true);
  if (ganho) l.push(ganho);
  l.push('');
  if (ped?.tipo === 'entrega') {
    l.push('🛵 *Entrega*');
    const rua = [ped?.enderecoRua, ped?.enderecoNumero].filter(Boolean).join(', ');
    if (rua) l.push(rua);
    if (ped?.enderecoBairro && !String(ped.enderecoBairro).startsWith('~')) l.push(String(ped.enderecoBairro));
    if (!rua && ped?.endereco) l.push(String(ped.endereco));
    if (ped?.enderecoReferencia) l.push(`Ref.: ${ped.enderecoReferencia}`);
  } else {
    l.push('🏪 *Retirada na loja*');
  }
  if (agendado) l.push(`🕒 *Agendado para ${agendado.quando}*`);
  else if (opts.tempoMin != null && Number(opts.tempoMin) > 0)
    l.push(`⏱️ ${ped?.tipo === 'entrega' ? 'Previsão de entrega' : 'Fica pronto em'}: até ${Number(opts.tempoMin)} min`);
  l.push('');
  l.push('💳 *Pagamento*');
  l.push(opts.formaNome || String(ped?.formaPagamento ?? 'a combinar'));
  const troco = ped?.trocoPara != null ? Number(ped.trocoPara) : null;
  if (troco != null && troco > 0) l.push(linhaDoTroco(troco, total));
  // A observação geral do pedido (F5): a gravada, quando o pedido tiver o campo; senão a do carrinho.
  const obs = String(ped?.observacao ?? opts.observacao ?? '').trim();
  if (obs) {
    l.push('');
    l.push('📝 *Observação do pedido*');
    l.push(obs);
  }
  l.push('');
  if (agendado) l.push(agendado.linhaFinal);
  else l.push(sit.aceito ? '👨‍🍳 *Seu pedido foi aceito e já está em produção!*' : '📩 *Recebemos seu pedido!* Assim que a loja aceitar, ele entra em produção.');
  // UM AVISO SÓ NO ACEITE (regra do dono, 05/12/2026): o pedido aceito na hora é avisado por ESTE resumo — o código de entrega
  // vem aqui, e o Delivery não manda o "em produção" nem o código à parte (`OpcoesDoAceite.avisoNoResumo`). Ainda não aceito,
  // o código vai no aviso do aceite.
  const codigo = codigoDoResumo(ped, sit.aceito);
  if (codigo) l.push(`🔑 Código de entrega: *${codigo}*. Informe ao entregador quando ele chegar.`);
  return {
    texto: l.join('\n'),
    situacao: agendado?.situacao ?? sit.texto,
    aceito: sit.aceito,
    // O aviso de aceite que este resumo levou (para a linha do tempo do pedido): o "agendado" ou o "em produção".
    aviso: sit.aceito ? (agendado ? 'agendado' : 'confirmado') : null,
  };
}

/**
 * O código de entrega que o resumo do registro mostra: o pedido de ENTREGA já aceito e ainda não entregue, com código (a loja
 * pode ter desligado o código — mig 348). As mesmas condições do `DeliveryService.codigoParaLembrar` (o pedido do robô é
 * sempre do canal do Regem). Null = nada a mostrar.
 */
export function codigoDoResumo(ped: any, aceito: boolean): string | null {
  if (!aceito || ped?.tipo !== 'entrega') return null;
  if (!['confirmado', 'pronto', 'despachado'].includes(String(ped?.status ?? ''))) return null;
  const codigo = String(ped?.codigoEntrega ?? '').trim();
  return codigo || null;
}
