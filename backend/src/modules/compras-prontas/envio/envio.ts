import { chaveTelefone } from '../../../common/telefone-chave';
import { diaDaSemana, somarDias } from '../../perfil-cliente/calendario-regra';
import type { Agora } from '../compras-prontas.comum';

// MANDAR AO FORNECEDOR PELO REGEM: só as regras, sem banco e sem rede. A mesma função responde a tela (antes), a porta (antes do PIN) e a
// reserva do envio (com a loja travada): as três nunca dizem coisas diferentes (V74).

export type Canal = 'email' | 'whatsapp';

/** O WhatsApp aceita texto até este tamanho; maior que isso, a mensagem vai em PDF. */
export const MAXIMO_DO_TEXTO = 4096;

// ─── O que a pessoa digita ───────────────────────────────────────────────────

/** Os mesmos números, em qualquer ordem. Nenhum não é igual a nenhum: sem número, não há o que mandar. */
export const mesmosNumeros = (a: readonly number[], b: readonly number[]): boolean => b.length > 0 && a.length === b.length && b.every((n) => a.includes(n));

/** Ela digitou "enviar" e exatamente estes números? Maiúscula, espaço, vírgula e "e" não contam. */
export function digitouEnviar(texto: string, numeros: readonly number[]): boolean {
  const m = /^\s*enviar\s+([\d\s,e]+)$/i.exec(texto);
  return mesmosNumeros((m?.[1].match(/\d+/g) ?? []).map(Number), numeros);
}

// ─── O texto que vai ─────────────────────────────────────────────────────────

const limpo = (t: string): string => t.replace(/\s+/g, ' ').trim();
/** Uma linha de produto: a que começa com o ponto da lista, seja qual for o sinal que a pessoa usou. */
const linhaDeProduto = (l: string): string | null => {
  const m = /^[•·*–—-]\s*(.+)$/.exec(limpo(l));
  return m ? m[1] : null;
};

/**
 * A pessoa muda a mensagem, menos o que é o pedido: a primeira linha (quem pede e o número) e cada produto com a quantidade. Quantidade e
 * produto mudam no pedido, nunca no texto: senão, o que o fornecedor lê não é o que a loja espera receber.
 */
export function conferirTextoDoPedido(certo: string, escrito: string): { faltam: string[]; sobram: string[] } {
  const [titulo, ...resto] = certo.split('\n');
  const doPedido = resto.map(linhaDeProduto).filter((l): l is string => !!l);
  const linhas = escrito.split(/\r?\n/);
  const sobram = linhas.map(linhaDeProduto).filter((l): l is string => !!l);
  const faltam: string[] = linhas.some((l) => limpo(l) === limpo(titulo)) ? [] : [limpo(titulo)];
  for (const l of doPedido) {
    const i = sobram.indexOf(l);
    if (i < 0) faltam.push(l);
    else sobram.splice(i, 1);
  }
  return { faltam, sobram };
}

/** Na cotação, o que não muda é a quantidade com o produto: todos cotam a mesma coisa, ou a comparação não vale. */
export const conferirTextoDaCotacao = (oQueCota: string, escrito: string): boolean => limpo(escrito).includes(limpo(oQueCota));

// ─── O teto do dia (CF-4) ────────────────────────────────────────────────────

export type NoTeto = {
  situacao: 'sem_teto' | 'cabe' | 'passa' | 'sem_preco';
  /** O que o Regem já mandou hoje nesta loja mais este pedido. */
  somaCentavos: number;
  passaCentavos: number;
};

/** `semPreco`: quantos produtos vão sem preço de nota. O valor deles ninguém sabe, e por isso o pedido não cabe em teto nenhum. */
export function noTeto(tetoCentavos: number, jaFoiCentavos: number, valorCentavos: number, semPreco: number): NoTeto {
  const somaCentavos = jaFoiCentavos + valorCentavos;
  const passaCentavos = tetoCentavos > 0 ? Math.max(0, somaCentavos - tetoCentavos) : 0;
  return { situacao: tetoCentavos <= 0 ? 'sem_teto' : passaCentavos > 0 ? 'passa' : semPreco > 0 ? 'sem_preco' : 'cabe', somaCentavos, passaCentavos };
}

// ─── Quem manda, e com quê (CF-3) ────────────────────────────────────────────

export type PorQuePin = 'sem_teto' | 'passa' | 'sem_preco' | 'novo' | 'mudou' | 'cobranca';
export type Decisao =
  | { quem: 'manda'; pin: boolean; porque: PorQuePin[] }
  /** O gerente passa do teto (ou a loja não tem teto): ele pede ao presidente. */
  | { quem: 'pede'; porque: 'sem_teto' | 'passa' | 'sem_preco' | 'desligado' }
  | { quem: 'ninguem'; porque: 'desligado' | 'perfil' | 'cobranca' };

export type ParaDecidir = {
  categoria: string;
  gerenteManda: boolean;
  /** Nulo: a mensagem não compra nada (a cotação), e o teto não entra. */
  teto: NoTeto | null;
  /** O fornecedor nunca entregou nada a esta empresa. */
  novo: boolean;
  /** O contato do cadastro não é o do último envio. */
  mudou: boolean;
  /** É a cobrança de uma diferença: só o presidente, e sempre com o PIN (CF-10). */
  cobranca?: boolean;
};

export function quemManda(p: ParaDecidir): Decisao {
  const presidente = p.categoria === 'presidente';
  if (!presidente && p.cobranca) return { quem: 'ninguem', porque: 'cobranca' };
  if (!presidente && p.categoria !== 'gerente') return { quem: 'ninguem', porque: 'perfil' };
  const fora = p.teto && p.teto.situacao !== 'cabe' ? p.teto.situacao : null;
  if (!presidente) {
    if (!p.gerenteManda) return p.teto ? { quem: 'pede', porque: 'desligado' } : { quem: 'ninguem', porque: 'desligado' };
    if (fora) return { quem: 'pede', porque: fora };
  }
  const porque: PorQuePin[] = [...(p.cobranca ? (['cobranca'] as const) : []), ...(fora ? [fora] : []), ...(p.novo ? (['novo'] as const) : []), ...(p.mudou ? (['mudou'] as const) : [])];
  return { quem: 'manda', pin: porque.length > 0, porque };
}

/** O contato do cadastro como estava no último envio a este fornecedor. */
export type ContatoDeAntes = { email: string | null; telefone: string | null };

/** Sem nenhum envio antes, não há com o que comparar. O endereço que não existia no último envio também é contato novo. */
export function contatoMudou(canal: Canal, para: string, antes: ContatoDeAntes | null): boolean {
  if (!antes) return false;
  return canal === 'email' ? (antes.email ?? '').trim().toLowerCase() !== para.trim().toLowerCase() : chaveTelefone(antes.telefone) !== chaveTelefone(para);
}

// ─── Por onde vai ────────────────────────────────────────────────────────────

/** Um canal para este fornecedor, agora: o endereço, ou por que não dá. */
export type Via<Impede extends string = string> = { canal: Canal; para: string } | { canal: Canal; para: null; impede: Impede };
export type MandarPor = 'email' | 'whatsapp' | 'so_email';

/** O canal do ajuste; se ele não dá, o outro. Sem nenhum, o texto só se copia, e `impede` diz o que falta em cada um. */
export function porOndeVai<I extends string>(
  mandarPor: MandarPor, email: Via<I>, whatsapp: Via<I>,
): { via: { canal: Canal; para: string } | null; impede: I[] } {
  const impede: I[] = [];
  for (const v of mandarPor === 'whatsapp' ? [whatsapp, email] : mandarPor === 'so_email' ? [email] : [email, whatsapp]) {
    if (v.para !== null) return { via: { canal: v.canal, para: v.para }, impede: [] };
    impede.push(v.impede);
  }
  return { via: null, impede };
}

// ─── A resposta ──────────────────────────────────────────────────────────────

export type ResponderEm = '2h' | '4h' | '1d';
const ABRE = 8 * 60;
const FECHA = 18 * 60;
/** "1 dia" é um dia comercial inteiro: a mesma hora do dia útil seguinte. */
const MINUTOS: Readonly<Record<ResponderEm, number>> = { '2h': 120, '4h': 240, '1d': FECHA - ABRE };
export const minutosDe = (hora: string): number => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
const horaDe = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Até quando esperar a resposta, contando só das 8h às 18h de segunda a sexta. `feriados`: os dias em que o comércio não atende. */
export function responderAte(mandadoEm: Agora, em: ResponderEm, feriados: ReadonlySet<string>): Agora {
  let falta = MINUTOS[em];
  let { dia } = mandadoEm;
  let minuto = Math.max(ABRE, minutosDe(mandadoEm.hora));
  // Um mês de feriados seguidos não existe: o laço sempre acaba antes.
  for (let i = 0; i < 40; i++) {
    const util = diaDaSemana(dia) >= 1 && diaDaSemana(dia) <= 5 && !feriados.has(dia);
    if (util && minuto < FECHA) {
      if (falta <= FECHA - minuto) return { dia, hora: horaDe(minuto + falta) };
      falta -= FECHA - minuto;
    }
    dia = somarDias(dia, 1);
    minuto = ABRE;
  }
  return { dia, hora: horaDe(ABRE) };
}

// ─── A situação de um envio ──────────────────────────────────────────────────

export type SituacaoGravada = 'mandando' | 'mandado' | 'nao_saiu' | 'nao_sei' | 'nao_entregue';
export type SituacaoDoEnvio = SituacaoGravada | 'sem_resposta' | 'respondido';

/** O envio mais demorado (subir o PDF, mandar e ouvir a resposta) cabe em um minuto e meio. Passou disso, o processo caiu no meio. */
export const PRAZO_DO_ENVIO_MS = 2 * 60_000;

export type ParaSituacao = { situacao: SituacaoGravada; reservadoEm: string; responderAte: string | null; respondidoEm: string | null };

/** A situação que a lista, a gaveta, a contagem e o aviso mostram: uma só. Instantes em ISO. */
export function situacaoDoEnvio(e: ParaSituacao, agora: Date): SituacaoDoEnvio {
  if (e.situacao === 'mandando') return agora.getTime() - Date.parse(e.reservadoEm) > PRAZO_DO_ENVIO_MS ? 'nao_sei' : 'mandando';
  if (e.situacao !== 'mandado') return e.situacao;
  if (e.respondidoEm) return 'respondido';
  return e.responderAte && agora.getTime() > Date.parse(e.responderAte) ? 'sem_resposta' : 'mandado';
}

/** De pé: está saindo, foi, ou não se sabe. Um só por rascunho, e com ele o rascunho não muda: o que o fornecedor pode ter lido é aquilo. */
export const DE_PE: readonly SituacaoGravada[] = ['mandando', 'mandado', 'nao_sei'];
