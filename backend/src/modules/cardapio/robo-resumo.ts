/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException } from '@nestjs/common';
import { paraCentavos, paraReais } from '../../util/dinheiro';
import { inicioDoPreparo, preparoDoTipo, quandoDaCozinha, quandoDoAgendado } from '../../common/pedido-agendado';
import { reais } from './robo-consultas';
import { linhasDeDesconto } from '../../common/desconto-da-fidelidade';
import { nomeDaForma } from '../../common/via-paga-no-caixa';
import { pedidoSemCusto } from '../delivery/valor-na-porta';
import { linhasDoMeio } from '../delivery/via-do-delivery';
import { motivoDoCancelamentoParaOCliente } from './motivo-do-cancelamento';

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
  entregue: { texto: 'entregue', aceito: true },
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
  /** A frase de ciência (`perfil-cliente/ciencia-no-pedido.ts`), só para quem ainda não a recebeu. */
  ciencia?: string | null;
};

/** No lugar da forma de pagamento, quando o desconto cobriu o pedido inteiro (ERR-1978). */
export const NADA_A_PAGAR = 'Nada a pagar neste pedido 🎉';

/** O desconto do pedido gravado, uma linha por nome: "Desconto plano fidelidade" separado do cupom e do cashback. */
const linhasDoDesconto = (ped: any): string[] => linhasDeDesconto(ped).map((d) => `${d.rotulo}: −${reais(d.valor)}`);

/**
 * O que fica entre o subtotal com a entrega e o total, no pedido JÁ FEITO: a conta que o cliente confere tem de fechar. O pedido de
 * canal (Anota Aí, iFood, 99) guarda o desconto e a taxa de serviço só no detalhe: em 25/12/2026 o resumo de um pedido do Anota Aí
 * saiu com subtotal R$ 88,00, entrega R$ 14,00 e total R$ 94,50, sem o frete grátis de R$ 7,50. Quando as linhas de sempre não
 * fecham, valem as da via do entregador (`linhasDoMeio`), que só voltam quando fecham. O desconto da entrega vem primeiro, logo
 * abaixo da linha da taxa, como na via (pedido do dono, 26/12/2026) — só quando a taxa escrita é a cheia: a líquida já saiu com ele.
 */
function linhasEntreSubtotalETotal(ped: any, subtotal: number, taxa: number, total: number): string[] {
  const somaCent = linhasDeDesconto(ped).reduce((s, d) => s + paraCentavos(d.valor), 0);
  if (paraCentavos(subtotal) + paraCentavos(taxa) - somaCent === paraCentavos(total)) return linhasDoDesconto(ped);
  const meio = linhasDoMeio(ped, subtotal, taxa, total);
  if (!meio) return linhasDoDesconto(ped);
  const menos = (d: { rotulo: string; valor: number }) => `${d.rotulo}: −${reais(d.valor)}`;
  const daEntrega = meio.entrega && paraCentavos(meio.entrega.cheia) === paraCentavos(taxa) ? meio.entrega.descontos : [];
  return [...daEntrega.map(menos), ...meio.taxas.map((t) => `${t.rotulo}: ${reais(t.valor)}`), ...meio.descontos.map(menos)];
}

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
// O SIM DEPOIS DE UMA PERGUNTA (a rodada da .f108, 31/12/2026 — B22, ERR-2149): o cliente perguntou do aviso, entendeu e escreveu
// "Entendi. Então tá, pode registrar." — o "entendi" e o "tá" ficavam fora da lista, o pedido não saiu e ele teve de confirmar outra
// vez. Junto de quem PEDE o registro com todas as letras, estas não atrapalham; sozinhas ("entendi", "tá", "tudo bem", "ok, entendi")
// continuam não confirmando: podem ser só a resposta à explicação.
const PEDE_O_REGISTRO = new Set(
  ['pode registrar', 'pode registra', 'pode confirmar', 'pode mandar', 'pode fazer', 'pode fechar', 'pode seguir', 'registra', 'registrar', 'registre', 'confirmo', 'confirma', 'confirmar', 'confirmado'].map(
    normalizarResposta,
  ),
);
const JUNTO_DE_QUEM_PEDE = new Set(
  ['entendi', 'entendido', 'ta', 'ata', 'tudo bem', 'tranquilo', 'legal', 'bom', 'otimo', 'sem problema', 'sem problemas', 'o pedido', 'pedido', 'esse pedido', 'assim', 'assim mesmo', 'ai', 'so isso', 'so isso mesmo', 'e so isso', 'e so isso mesmo', 'e isso', 'e isso mesmo', 'e isso ai'].map(
    normalizarResposta,
  ),
);
/** Até quantas palavras a mensagem inteira (com a cortesia) e o que sobra dela (sem a cortesia) podem ter. */
const PALAVRAS_DA_MENSAGEM = 14;
const PALAVRAS_SEM_CORTESIA = 8;
/** O maior número de palavras de uma confirmação conhecida (para juntar as seguidas). */
const PALAVRAS_DA_MAIOR = Math.max(...[...CONFIRMACOES, ...PEDE_O_REGISTRO, ...JUNTO_DE_QUEM_PEDE].map((c) => c.split(' ').length));

/**
 * As palavras são uma confirmação conhecida — ou várias seguidas, "pode registrar, tá tudo certo" (F3 da 5ª rodada) e "1) Pode
 * registrar", a opção 1 copiada inteira do menu numerado (B2 da 1ª rodada)? Qualquer palavra fora delas ("sem cebola", "mas",
 * "não") e não é: o que muda o pedido manda outro resumo. Com o pedido de registrar escrito ("pode registrar"), o "entendi" e o "tá"
 * em volta também passam (`JUNTO_DE_QUEM_PEDE`).
 */
function soConfirmacoes(palavras: readonly string[]): boolean {
  const n = palavras.length;
  if (!n) return false;
  // Dois caminhos: `chega` só com confirmações; `comPedido` também com o que vai junto, e vale só com o pedido de registrar no meio.
  const chega = new Array<boolean>(n + 1).fill(false);
  const semPedido = new Array<boolean>(n + 1).fill(false);
  const comPedido = new Array<boolean>(n + 1).fill(false);
  chega[0] = semPedido[0] = true;
  for (let i = 0; i < n; i++) {
    for (let k = 1; k <= PALAVRAS_DA_MAIOR && i + k <= n; k++) {
      const trecho = palavras.slice(i, i + k).join(' ');
      const confirma = CONFIRMACOES.has(trecho);
      const pede = PEDE_O_REGISTRO.has(trecho);
      if (!confirma && !pede && !JUNTO_DE_QUEM_PEDE.has(trecho)) continue;
      if (chega[i] && (confirma || pede)) chega[i + k] = true;
      if (semPedido[i]) (pede ? comPedido : semPedido)[i + k] = true;
      if (comPedido[i]) comPedido[i + k] = true;
    }
  }
  return chega[n] || comPedido[n];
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

/**
 * A EXPLICAÇÃO E O SIM NA MESMA FALA (B22 da 2ª rodada da .f108, 31/12/2026 — ERR-2149): "Ah, entendi. Então é só guardar o histórico
 * e mandar oferta. Tudo bem, pode registrar." Quem perguntou do aviso repete o que entendeu antes do sim, com palavras que lista
 * nenhuma cobre. Vale quando o FIM da fala é só confirmação e pede o registro com todas as letras ("Tá bom, pode registrar." e, na linha
 * de baixo, o "1" do botão — a rodada das 19h37 do mesmo dia), uma frase de antes diz que entendeu, e nada antes lembra mudança no
 * pedido (item, quantidade, endereço, pagamento), negação ou pergunta. Só para anotar a confirmação do resumo: quem
 * registra continua sendo o atendente, e a mudança que ele fizer troca a versão e manda outro resumo.
 */
const PALAVRAS_DE_QUEM_ENTENDEU = 30;
/**
 * O que responde ao AVISO e não ao pedido (B22 da rodada das 21h49 de 31/12/2026 — ERR-2149): "Não quero receber oferta, mas o pedido pode
 * ir. Pode registrar." O "não", o "quero" e o "mas" dali contavam como mudança, e o cliente teve de mandar só "sim".
 */
const RECUSA_A_OFERTA =
  /(^| )(?:so )?nao (?:quero|queria|preciso|gosto)(?: (?:de|receber|participar|mais|nenhuma?|ess[ae]s?|as|os|d[ae]s?))* (?:ofertas?|promoc[a-z]*|propagandas?|anuncios?|mensage[a-z]*|novidades?)(?: d[aeo] (?:voces|vcs|loja|promocao|oferta))?(?= |$)/g;
const O_PEDIDO_PODE_IR = /(^| )(?:mas |porem |so que )?(?:o |meu |o meu )?pedido pode (?:ir|seguir|continuar)(?= |$)/g;
/**
 * A PARTE DA FALA QUE É SÓ SOBRE O AVISO (B22 da rodada das 22h35 de 31/12/2026 — ERR-2149): "não vou mandar privacidade, pode
 * registrar". Com a palavra do aviso e sem nada que lembre o pedido (`MEXE_NO_PEDIDO`), o trecho entre vírgulas responde ao aviso.
 */
const PALAVRA_DO_AVISO = /(?:^| )(?:privacidade|dados|historico|politica|termos|lgpd)(?= |$)/;
const MEXE_NO_PEDIDO =
  /(?:^| )(?:rua|endereco|telefone|nome|numero|casa|apto|apartamento|dinheiro|cartao|pix|cupom|dois|duas|tres|(?:tir|retir|troc|mud|coloc|bot|adicion|acrescent|inclu|outr|entreg|busc|observ|falt|esquec|cancel|esper|desist|errad|incorret|corrig|corrij|alter|atualiz)[a-z]*|poe|ponha|[0-9]+[a-z]*)(?= |$)/;
const soDoAviso = (trecho: string) => PALAVRA_DO_AVISO.test(trecho) && !MEXE_NO_PEDIDO.test(trecho);
const LEMBRA_MUDANCA =
  /(?:^| )(?:mas|porem|so que|sem|com|mais|menos|tambem|nao|nem|um|uma|dois|duas|tres|rua|endereco|numero|casa|apto|apartamento|dinheiro|cartao|pix|cupom|quero|queria|prefiro|antes|depois|(?:tir|retir|troc|mud|coloc|bot|adicion|acrescent|inclu|outr|entreg|busc|observ|falt|esquec|cancel|esper|desist|errad|incorret|corrig|corrij|alter|atualiz)[a-z]*|poe|ponha|[0-9]+[a-z]*)(?= |$)/;
export function confirmaDepoisDeEntender(texto: unknown): boolean {
  const cru = String(texto ?? '');
  if (cru.includes('?')) return false;
  // A frase com a parte do aviso entre vírgulas ("não vou mandar privacidade, pode registrar") conta por trechos; as outras, inteiras.
  const frases = cru
    .split(/[.!;…\n]+/)
    .flatMap((f) => {
      const trechos = f.split(',').map(normalizarResposta).filter(Boolean);
      return trechos.length > 1 && trechos.some((t) => soDoAviso(t) || t.replace(RECUSA_A_OFERTA, '$1') !== t) ? trechos : [normalizarResposta(f)];
    })
    .filter(Boolean);
  const fim: string[] = [];
  // A cortesia sozinha no fim ("Pode registrar. Obrigado!") não tira o sim de antes dela.
  const doFim = (f: string) => ehConfirmacaoDoResumo(f) || f.split(' ').every((p) => CORTESIA.has(p));
  while (frases.length && doFim(frases[frases.length - 1])) fim.push(frases.pop() as string);
  if (!frases.length || !fim.some((f) => [...PEDE_O_REGISTRO].some((p) => ` ${f} `.includes(` ${p} `)))) return false;
  // "então vocês não vendem": é o que ele entendeu do aviso, não é um "não" ao pedido.
  const dito = frases.join(' ');
  const semOferta = frases
    .filter((f) => !soDoAviso(f))
    .join(' ')
    .replace(RECUSA_A_OFERTA, '$1');
  const antes = semOferta.replace(O_PEDIDO_PODE_IR, '$1').replace(/(^| )nao (?:vao |vai )?(?:vend|compartilh|repass|pass)[a-z]*/g, '$1');
  if (dito.split(' ').length > PALAVRAS_DE_QUEM_ENTENDEU) return false;
  const falaDoAviso = semOferta !== dito || /(?:^| )entendi(?:do)?(?= |$)/.test(antes);
  return falaDoAviso && !LEMBRA_MUDANCA.test(antes);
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
  if (c.ciencia) l.push(c.ciencia, '');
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
  const total = Number(ped?.total) || 0;
  l.push(`Subtotal: ${reais(subtotal)}`);
  if (ped?.tipo === 'entrega') l.push(taxa > 0 ? `Taxa de entrega: ${reais(taxa)}` : 'Entrega: *grátis* 🎉');
  l.push(...linhasDoDesconto(ped));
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
  const deGraca = pedidoSemCusto(ped);
  l.push(deGraca ? NADA_A_PAGAR : opts.formaNome || String(ped?.formaPagamento ?? 'a combinar'));
  const troco = ped?.trocoPara != null ? Number(ped.trocoPara) : null;
  if (!deGraca && troco != null && troco > 0) l.push(linhaDoTroco(troco, total));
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

// O RESUMO DO PEDIDO JÁ FEITO (o dono, 24/12/2026: "assim que o cliente faz o pedido e vem para o whatsapp, enviar o resumo do
// pedido dele"). O cliente que pediu pelo cardápio toca em "Falar com a loja no WhatsApp" e chega com "acabei de fazer o pedido
// Nº 98 e queria saber sobre o pedido"; na terceira noite em produção ele recebia "seu pedido está em produção" sem os itens — e
// um "Onde vejo os itens do meu pedido?" ouviu que o atendente não via os itens. Este texto sai do pedido GRAVADO (os itens já com
// as mudanças aplicadas), de qualquer canal que casou pelo telefone da conversa (o cardápio, o Anota Aí, o pedido lançado na loja),
// e nunca do que a IA lembra.

/** Os canais em que o cliente pediu no próprio Regem (o resumo não diz "feito pelo…"). */
const CANAIS_DO_REGEM = new Set(['cardapio', 'n8n', 'manual', 'totem', 'gogem']);

/** De onde o pedido veio, quando não foi pelo Regem ("Pedido feito pelo Anota Aí"). */
const CANAL_PARA_O_CLIENTE: Record<string, string> = {
  anotaai: 'Pedido feito pelo Anota Aí',
  ifood: 'Pedido feito pelo iFood',
  '99food': 'Pedido feito pela 99',
  keeta: 'Pedido feito pelo Keeta',
  rappi: 'Pedido feito pelo Rappi',
  cardapio_web: 'Pedido feito pelo Cardápio Web',
};

/**
 * A forma de pagamento como o cliente lê, a partir do que o canal gravou ("dinheiro", "Cartão de débito", "cartao + dinheiro",
 * "Ifood-online-pix-payin", "OTHER"): o pago online diz que está pago, o Pix diz se caiu, o código cru nunca aparece.
 */
export function formaDoPedidoParaOCliente(ped: any): string {
  if (pedidoSemCusto(ped)) return NADA_A_PAGAR;
  const f = String(ped?.formaPagamento ?? '').trim();
  if (!f) return 'a combinar';
  // O online que ainda não caiu (o Pix automático do Cardápio Web) não está pago.
  if (/online/i.test(f) && esperaOPagamentoOnline(ped)) return 'Pagamento online — aguardando a confirmação';
  if (/online/i.test(f)) return /pix/i.test(f) ? 'Pago online (Pix)' : 'Pago online';
  if (/^other$/i.test(f)) return 'Pago pelo aplicativo';
  if (/^pix$/i.test(f)) {
    if (ped?.pago === true || ped?.statusPagamento === 'aprovado') return 'Pix — pago ✅';
    if (ped?.statusPagamento === 'aguardando') return 'Pix — aguardando o pagamento';
    return 'Pix';
  }
  return f
    .split(/\s*\+\s*/)
    .filter(Boolean)
    .map((p) => nomeDaForma(p))
    .join(' + ');
}

/**
 * O pagamento do pedido JÁ FEITO para o atendente (`ver_pedido`, ERR-2074): a forma como o cliente lê e o troco que ele pediu. Sem isto,
 * "o troco de R$ 100 está certo?" ouvia "não consigo ver o valor aqui", logo depois do resumo que o mostrava. O troco só vai quando ainda
 * conta (`trocoPossivel`: a forma mudou para cartão, não há troco).
 */
export function pagamentoDoPedidoFeito(ped: any, p: { trocoPara: number | null; trocoPossivel: boolean }): { forma: string; trocoPara?: string } {
  const troco = p.trocoPossivel && !pedidoSemCusto(ped) && p.trocoPara != null && p.trocoPara > 0 ? reais(p.trocoPara) : null;
  return { forma: formaDoPedidoParaOCliente(ped), ...(troco ? { trocoPara: troco } : {}) };
}

/** O pedido ainda espera o pagamento online — o Pix ou o sinal da encomenda (a régua do `sqlEsperaOPagamentoOnline`, V170). */
function esperaOPagamentoOnline(ped: any): boolean {
  return ped?.pago !== true && (ped?.statusPagamento === 'aguardando' || ped?.sinalStatus === 'pendente');
}

/**
 * A situação do pedido JÁ FEITO, nos mesmos casos do `textoStatusPedido` (o "cadê meu pedido?"). O "novo" que ainda espera o
 * pagamento online NÃO chegou à loja: "a loja vai aceitar em instantes" era falso — ele entra quando o Pix cair, e o que vence sem
 * pagar é cancelado sozinho. O cancelado diz o que houve com o dinheiro; a retirada não "sai para entrega".
 */
function situacaoDoPedidoFeito(ped: any, agendado: { quando: string; situacao: string } | null): string {
  const status = String(ped?.status ?? 'novo');
  const entrega = ped?.tipo === 'entrega';
  if (status === 'cancelado') {
    // Por que (ERR-2054), sempre por uma frase da lista — nunca o texto da equipe.
    const porque = motivoDoCancelamentoParaOCliente(ped?.motivoCancelamento) ?? '';
    // Só o Pix que o REGEM cobrou volta sozinho (`estorno-pix.service.ts`); o pago no aplicativo é com o aplicativo.
    if (ped?.pago === true && ped?.statusPagamento === 'aprovado' && ped?.gatewayPaymentId) return `cancelado${porque} — o valor pago no Pix volta sozinho para a mesma conta`;
    // "No prazo" só quando foi o prazo do Pix que cancelou (`expirarPixNaoPagos` grava o motivo).
    return esperaOPagamentoOnline(ped) && /no prazo/i.test(String(ped?.motivoCancelamento ?? '')) ? 'cancelado — o Pix não foi pago no prazo' : `${SITUACAO.cancelado.texto}${porque}`;
  }
  if (status === 'novo' && esperaOPagamentoOnline(ped)) {
    const oQue =
      ped?.sinalStatus === 'pendente' ? 'o pagamento do sinal' : /^pix$/i.test(String(ped?.formaPagamento ?? '').trim()) ? 'o pagamento do Pix' : 'o pagamento online';
    return `aguardando ${oQue} — ${agendado ? `assim que ele cair, fica garantido para ${agendado.quando}` : 'assim que ele cair, o pedido vai para a loja'}`;
  }
  if (agendado) return agendado.situacao;
  if (status === 'pronto') return entrega ? 'pronto — logo sai para a entrega' : 'pronto para retirada';
  if (status === 'despachado' && !entrega) return 'aguardando a retirada no balcão';
  return (SITUACAO[status] ?? SITUACAO.novo).texto;
}

/**
 * O texto do resumo do pedido já feito: o número que o cliente recebeu, de onde veio (fora do Regem), os itens com as escolhas e as
 * observações, os valores, a entrega ou a retirada, o pagamento com o troco, a observação do pedido, a situação de agora e — no
 * pedido de entrega do Regem já aceito — o código de entrega. O mesmo jeito do resumo do registro (uma informação por linha, o que
 * importa em negrito). `situacao` = a frase da situação, para a IA (`situacaoDoPedidoFeito`).
 */
export function textoDoPedidoFeito(ped: any, opts: { tempoMin?: number | null; agora?: Date } = {}): { texto: string; situacao: string; numero: string | null } {
  const agora = opts.agora ?? new Date();
  const itens: any[] = Array.isArray(ped?.itens) ? ped.itens : [];
  const sit = SITUACAO[String(ped?.status ?? 'novo')] ?? SITUACAO.novo;
  const agendado = agendadoDoResumo(ped, opts.tempoMin, agora);
  const situacao = situacaoDoPedidoFeito(ped, agendado);
  const numero = String(ped?.displayId ?? '').trim().replace(/^#+/, '') || String(ped?.numero ?? '').trim() || null;
  const canal = String(ped?.canal ?? '').trim().toLowerCase();
  const l: string[] = [`🧾 *Resumo do seu pedido${numero ? ` nº ${numero}` : ''}*`];
  if (!CANAIS_DO_REGEM.has(canal) && CANAL_PARA_O_CLIENTE[canal]) l.push(CANAL_PARA_O_CLIENTE[canal]);
  l.push('');
  let somaCent = 0;
  for (const it of itens) {
    const qtd = Number(it?.quantidade) || 1;
    const linhaCent = paraCentavos(Number(it?.precoUnitario) || 0) * qtd;
    somaCent += linhaCent;
    const { nome, escolhas } = partesDoItem(it?.descricao);
    l.push(`*${qtd}x ${nome}*${linhaCent > 0 ? ` — ${reais(paraReais(linhaCent))}` : ''}`);
    for (const e of escolhas) l.push(`   + ${e}`);
    if (it?.observacao) l.push(`   📝 _${String(it.observacao).trim()}_`);
  }
  if (!itens.length) l.push('_(os itens não estão no pedido gravado)_');
  l.push('');
  const subtotal = ped?.valorBruto != null ? Number(ped.valorBruto) : paraReais(somaCent);
  const taxa = Number(ped?.taxaEntrega) || 0;
  const total = Number(ped?.total) || 0;
  if (subtotal > 0) l.push(`Subtotal: ${reais(subtotal)}`);
  if (ped?.tipo === 'entrega') l.push(taxa > 0 ? `Taxa de entrega: ${reais(taxa)}` : 'Entrega: *grátis* 🎉');
  l.push(...linhasEntreSubtotalETotal(ped, subtotal, ped?.tipo === 'entrega' ? taxa : 0, total));
  l.push(`💰 *Total: ${reais(total)}*`);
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
  l.push('');
  l.push('💳 *Pagamento*');
  l.push(formaDoPedidoParaOCliente(ped));
  const troco = ped?.trocoPara != null ? Number(ped.trocoPara) : null;
  if (!pedidoSemCusto(ped) && troco != null && troco > 0) l.push(linhaDoTroco(troco, total));
  const obs = String(ped?.observacao ?? '').trim();
  if (obs) {
    l.push('');
    l.push('📝 *Observação do pedido*');
    l.push(obs);
  }
  l.push('');
  l.push(`📍 *Situação:* ${situacao}`);
  // O código de entrega só no pedido do PRÓPRIO Regem (o do Anota Aí e o das plataformas é do canal: ele avisa o dele).
  const codigo = CANAIS_DO_REGEM.has(canal) ? codigoDoResumo(ped, sit.aceito) : null;
  if (codigo) l.push(`🔑 Código de entrega: *${codigo}*. Informe ao entregador quando ele chegar.`);
  return { texto: l.join('\n'), situacao, numero };
}

/**
 * A ação do registro de envio (`pedido_envio`) do resumo do pedido já feito — a mesma chave do "já mandei há pouco". O nome por
 * extenso: a linha do tempo do pedido escreve a ação que não conhece trocando o sublinhado por espaço ("resumo do pedido").
 */
export const ACAO_DO_RESUMO = 'resumo_do_pedido';

const CAMPOS_DO_CORPO_DO_RESUMO = new Set(['numero', 'chegada', 'instancia', 'phoneNumberId']);

/**
 * O corpo da rota do resumo (V158): só o que a ferramenta `resumo_do_pedido` manda — o `numero` ("" = o pedido mais recente do
 * telefone), a `chegada` (true só pela mensagem pronta do cardápio, que o atendente trata antes da IA) e a loja (`instancia`,
 * `phoneNumberId`). Campo a mais, tipo errado ou número comprido demais = 400 antes de ler.
 */
export function conferirCorpoDoResumo(dto: unknown): { numero: string; chegada: boolean } {
  if (dto != null && (typeof dto !== 'object' || Array.isArray(dto))) throw new BadRequestException('Corpo do resumo inválido.');
  const b: Record<string, unknown> = (dto as Record<string, unknown>) ?? {};
  const demais = Object.keys(b).filter((k) => !CAMPOS_DO_CORPO_DO_RESUMO.has(k));
  if (demais.length) throw new BadRequestException(`Campos que o resumo não aceita: ${demais.join(', ')}.`);
  if (b.numero != null && typeof b.numero !== 'string' && typeof b.numero !== 'number')
    throw new BadRequestException('numero: tem de ser o número do pedido.');
  if (b.chegada != null && typeof b.chegada !== 'boolean') throw new BadRequestException('chegada: tem de ser sim ou não (true/false).');
  if (b.instancia != null && typeof b.instancia !== 'string') throw new BadRequestException('instancia: tem de ser texto.');
  if (b.phoneNumberId != null && typeof b.phoneNumberId !== 'string') throw new BadRequestException('phoneNumberId: tem de ser texto.');
  const numero = b.numero == null ? '' : String(b.numero).trim();
  if (numero.length > 30) throw new BadRequestException('numero: no máximo 30 letras.');
  return { numero, chegada: b.chegada === true };
}

const ARTIGO = '(?: (?:o|um|meu|o meu))?(?: (?:novo|outro))?';
/** O número do pedido com a marca dele: "nº 98", "nº #98", "n. 98", "no 98", "numero 0189", "#T5". */
const NUMERO_MARCADO = '(?:(?:de )?(?:numero|num|nro|n[oº°]?)\\.? ?#?|# ?)([a-z]?\\d[a-z0-9-]{0,19})\\b';
/** O número solto ("o pedido 98 e queria…"): só quando depois dele a frase acaba ou segue — "10 minutos atrás" e "2x bacon" não são. */
const NUMERO_SOLTO =
  '([a-z]?\\d{1,12})(?=$|[.,;:!?)](?!\\d)| (?:e|agora|ainda|pelo|pela|no|na|aqui|mas|que|queria|quero|gostaria|pra|para|hoje|ja|por)\\b)';

/**
 * As frases de quem ACABOU de pedir. O "agora" vem colado no pedido ("fiz o pedido 98 agora"): em "fiz um pedido e até agora não
 * chegou", o pedido já está atrasado — é o "cadê meu pedido?". "Ainda não acabei de fazer o pedido" e "acabei de pedir para mudar"
 * também não são a chegada.
 */
const FRASES_DA_CHEGADA = [
  new RegExp(`(?<!\\bnao )\\b(?:acabei|acabo) de (?:fazer|finalizar|mandar|enviar|realizar|concluir|fechar|confirmar)${ARTIGO} pedido\\b`),
  /(?<!\bnao )\bacabei de pedir\b(?! (?:para|pra|pro|que|ajuda|informac))/,
  new RegExp(`(?<!\\bnao )\\bfiz agora(?: mesmo)?${ARTIGO} pedido\\b`),
  new RegExp(`(?<!\\bnao )\\bfiz${ARTIGO} pedido\\b(?=(?: (?:${NUMERO_MARCADO}|[a-z]?\\d{1,12}))?,? agora\\b)`),
];

/**
 * O pedido feito num aplicativo que não passa o telefone do cliente (o iFood dá o da central; a 99, um número virtual): por este
 * telefone só se acharia OUTRO pedido dele. "no 99" fica de fora: é também "nº 99". O do Anota Aí traz o telefone.
 */
const PELO_APLICATIVO = /\b(?:i ?food|99 ?food|keeta|rappi|aiq ?fome|(?:pela|na|da|pelo|app|aplicativo) 99)\b/;

/**
 * A MENSAGEM PRONTA DO CARDÁPIO (o botão "Falar com a loja no WhatsApp" da confirmação — `confirmacao.tsx`): "Olá, acabei de fazer
 * o pedido Nº 98 e queria saber sobre o pedido." — e as variações de quem escreve à mão ("acabei de fazer um pedido", "fiz o
 * pedido 98 agora"). Devolve o número dito ("" = sem número: o mais recente do telefone) ou null quando a fala não é a chegada
 * de quem acabou de pedir. Só a FRASE da chegada: "quero fazer um pedido" e "posso fazer o pedido?" não são.
 */
export function chegadaDeQuemAcabouDePedir(texto: unknown): { numero: string } | null {
  const t = String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (!t || t.length > 400 || PELO_APLICATIVO.test(t)) return null;
  const m = FRASES_DA_CHEGADA.map((f) => f.exec(t)).find(Boolean);
  if (!m) return null;
  const depois = t.slice(m.index + m[0].length).trimStart();
  // O número solto só logo depois de "pedido": em "acabei de pedir 2", o 2 é a quantidade.
  const solto = m[0].endsWith('pedido') ? new RegExp(`^${NUMERO_SOLTO}`).exec(depois) : null;
  const n = new RegExp(`^${NUMERO_MARCADO}`).exec(depois) ?? solto;
  return { numero: n ? n[1].toUpperCase() : '' };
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
