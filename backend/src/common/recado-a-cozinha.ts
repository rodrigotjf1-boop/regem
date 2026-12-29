import { textoNaVia } from './texto-na-via';

// O RECADO DO CLIENTE À COZINHA (CH-9 a CH-13 do `mockups/regem-chat-ponte-como-whatsapp.html`; pedido do dono de 09/11 e de
// 24/12/2026 — "a mesma dinâmica e recursos de quando atende no WhatsApp"). No chat do iFood e da 99 o Regem não muda o pedido
// (o iFood não tem essa porta: só o cliente pede pelo app e a loja aceita no Gestor), mas o que não muda preço nem item —
// "sem cebola", "manda ketchup" — é recado para quem prepara. Ele vai ao cartão da cozinha, à via impressa e ao Painel.
//
// Onde o recado mora: SÓ no item do CARTÃO (`producao_pedido_item.observacao`), depois do que já estava escrito. A venda
// (`comanda_item`) e o pedido são do servidor da loja — a nuvem escrever neles é a venda em dobro do ERR-1921. Por isso toda
// via refeita soma as notas do cartão (`notasDoRecado`): ela manda "Descarte TODAS as vias anteriores", e a anterior era a
// única que tinha o recado.
//
// O texto vira linha da impressora: passa pelo `textoNaVia`, e o que é nosso é ASCII (o "·" e o "…" somem na impressora sem
// página de código).

/** O recado à cozinha tem no máximo tantas letras — a observação de um item, como no WhatsApp. */
export const RECADO_A_COZINHA_MAX = 140;

/** O começo da nota no item do cartão. A via refeita acha as notas por ele. */
export const MARCA_DO_RECADO = 'CLIENTE PEDIU';

/** O que a cozinha recebe (`ProducaoPedidoService.recadoDoClienteNaCozinha`). */
export type RecadoParaACozinha = {
  tenantId: string;
  /** A venda do pedido (`pedido_externo.comanda_id`); sem ela não há cartão, e o recado fica na tela da loja. */
  comandaId: string | null;
  /** De qual item o cliente falou, com as palavras dele; vazio = o pedido todo. */
  item: string | null;
  /** O recado já limpo (`recadoACozinhaLimpo`). */
  texto: string;
  agora: Date;
  /** Grava o recado na tela da loja (`entrega_recado`) pela conexão recebida. `false` = ele já estava lá. */
  gravar: (tx: any) => Promise<boolean>;
};

/** Onde o recado ficou de verdade — a frase ao cliente sai daqui, nunca do que se esperava. */
export type RecadoNaCozinha = {
  /** `cozinha` = no cartão, e a cozinha tem como ver (o KDS ligado ou o papel mandado); `loja` = só na tela da loja. */
  onde: 'cozinha' | 'loja';
  jaEstava: boolean;
  papel: 'enviado' | 'nao_saiu' | 'sem_impressora';
};

/** O recado limpo: uma linha, sem comando de impressora, até o limite. */
export function recadoACozinhaLimpo(v: unknown, max = RECADO_A_COZINHA_MAX): string {
  const t = textoNaVia(typeof v === 'string' ? v : '');
  return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t;
}

/** A nota no item: "CLIENTE PEDIU 20:41: sem picles" — com "(pedido todo)" quando o cliente não disse de qual item é. */
export function notaDoRecado(o: { hora: string; texto: string; pedidoTodo: boolean }): string {
  return `${MARCA_DO_RECADO} ${o.hora}${o.pedidoTodo ? ' (pedido todo)' : ''}: ${o.texto}`;
}

/** As notas que já estão na observação do item do cartão, na ordem em que chegaram. */
export function notasDoRecado(observacao: unknown): string[] {
  return String(observacao ?? '')
    .split(/; (?=CLIENTE PEDIU \d{2}:\d{2})/)
    .map((p) => p.trim())
    .filter((p) => /^CLIENTE PEDIU \d{2}:\d{2}/.test(p));
}

/** A observação do item com as notas no fim; a que já está lá não entra de novo. */
export function comAsNotas(observacao: string | null | undefined, notas: Iterable<string>): string | null {
  let t = String(observacao ?? '').trim();
  for (const n of notas) if (!t.includes(n)) t = t ? `${t}; ${n}` : n;
  return t || null;
}

const semAcento = (v: unknown): string =>
  String(v ?? '')
    .toLocaleLowerCase('pt-BR')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** `a` tem `b` em palavras inteiras ("coca cola lata" tem "coca", não "cola la"). */
const temAsPalavras = (a: string, b: string) => !!a && !!b && ` ${a} `.includes(` ${b} `);

/**
 * De quais itens do cartão é o recado: o nome igual; senão, o nome que contém o que o cliente disse (ou o contrário); senão, o
 * que tem todas as palavras ditas. Dois itens com o nome ("hambúrguer" com o simples e o duplo): os dois. Nada disso, ou o
 * cliente não disse: o pedido todo — a cozinha vê em todos os itens, nunca o recado perdido por um nome escrito de outro jeito.
 */
export function itensDoRecado<T extends { descricao: string; complementosTexto?: string | null }>(
  itens: T[],
  item: unknown,
): { itens: T[]; pedidoTodo: boolean } {
  const q = semAcento(item);
  if (!q) return { itens, pedidoTodo: true };
  const palavras = q.split(' ').filter((p) => p.length >= 3);
  const regras: ((nome: string) => boolean)[] = [
    (n) => n === q,
    (n) => temAsPalavras(n, q) || temAsPalavras(q, n),
    (n) => palavras.length > 0 && palavras.every((p) => temAsPalavras(n, p)),
  ];
  // Primeiro pelo nome; depois pelo nome com as escolhas, que ficam em linha própria no cartão ("a batata" é a do TRIO).
  const nomes = [
    itens.map((i) => semAcento(i.descricao)),
    itens.map((i) => semAcento([i.descricao, i.complementosTexto].filter(Boolean).join(' '))),
  ];
  for (const lista of nomes)
    for (const regra of regras) {
      const achados = itens.filter((_, k) => regra(lista[k]));
      if (achados.length) return { itens: achados, pedidoTodo: false };
    }
  return { itens, pedidoTodo: true };
}

/**
 * A restrição de saúde no recado ("sou alérgico a camarão", "tenho intolerância à lactose"): o recado vai à cozinha e a EQUIPE
 * também entra — o Regem nunca garante a ausência do ingrediente nem do contato (a mesma regra do WhatsApp). Só a PALAVRA.
 */
export const falaDeRestricaoDeSaude = (texto: unknown): boolean => /\b(alerg|intoleran|celiac|anafila)/.test(semAcento(texto));

/** O começo do recado à cozinha na tela da loja. A avaliação do atendente o separa do recado à entrega por ele. */
export const COMECO_NA_TELA = 'PARA A COZINHA';

/** O recado como ele fica na tela da loja (Painel do Delivery e "Quem leva?"): diz para quem é, sem depender da tela. */
export function recadoNaTelaDaLoja(o: { texto: string; item?: string | null; peloAppDoIfood?: boolean }): string {
  const item = textoNaVia(o.item ?? '');
  return `${COMECO_NA_TELA}${o.peloAppDoIfood ? ' (o cliente pediu pelo app do iFood)' : ''}: ${item ? `${item}: ` : ''}${o.texto}`;
}
