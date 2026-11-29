import { createHash } from 'crypto';
import { ProblemaException } from './problema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CURSOR OPACO da API de integração (contrato de cupons §2, que o de vendas segue): a ordem é
// estável por (`atualizado_em`, `id`). Por dentro, base64url de um JSON curto:
//   k — a rota ('venda' | 'cliente' | 'cupom' | 'uso' | 'contato'): cursor de uma rota não vale na
//       outra ('cliente' = os anonimizados do Liame; 'contato' = a lista de clientes do RegemCast);
//   l — o vínculo com a EMPRESA e a LOJA do token (hash curto): cursor de uma loja não vale em
//       outra — nem de outra empresa. É ligado à loja, não ao token: o token novo da MESMA loja
//       (trocar escopos = emitir outro e revogar o antigo) segue do mesmo ponto;
//   t — o carimbo em texto com MICROSSEGUNDOS (o `Date` do JS perderia o µs e repetiria ou
//       pularia linhas);
//   i — o id do último item entregue;
//   d — o `confirmados_desde` (pedidos) / `desde` (usos de cupom) da carga inicial, que fica
//       dentro do cursor.
// Nada disso é segredo: todo filtro de empresa e loja vem SEMPRE do token, nunca do cursor.

export type RotaCursor = 'venda' | 'cliente' | 'cupom' | 'uso' | 'contato';
export type PosicaoCursor = { t: string; i: string } | null;
export type Cursor = { posicao: PosicaoCursor; desde: string | null };

const INSTANTE_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSTANTE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const TAMANHO_MAX = 1000;

/**
 * Vínculo do cursor com a empresa e a loja do token (não revela os ids). Token da EMPRESA
 * (RegemCast, sem loja): o vínculo é da empresa — o token novo da mesma empresa segue do mesmo
 * cursor. O de loja continua o de sempre (os cursores já entregues seguem valendo).
 */
export function vinculoCursor(tenantId: string, unidadeId: string | null): string {
  return createHash('sha256')
    .update(`${tenantId}:${unidadeId ?? 'empresa'}`, 'utf8')
    .digest('base64url')
    .slice(0, 16);
}

export function codificarCursor(rota: RotaCursor, vinculo: string, c: Cursor): string {
  const corpo = { k: rota, l: vinculo, t: c.posicao?.t ?? null, i: c.posicao?.i ?? null, d: c.desde };
  return Buffer.from(JSON.stringify(corpo), 'utf8').toString('base64url');
}

function invalido(): never {
  throw new ProblemaException(400, 'cursor-invalido', 'Cursor inválido para esta rota e esta loja — recomece sem cursor.');
}

/** Lê o cursor que o cliente devolveu. Qualquer coisa fora do formato → 400 `cursor-invalido`. */
export function lerCursor(texto: unknown, rota: RotaCursor, vinculo: string): Cursor {
  if (typeof texto !== 'string' || !texto || texto.length > TAMANHO_MAX || !/^[A-Za-z0-9_-]+$/.test(texto)) invalido();
  let corpo: any;
  try {
    corpo = JSON.parse(Buffer.from(texto, 'base64url').toString('utf8'));
  } catch {
    invalido();
  }
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) invalido();
  if (corpo.k !== rota || corpo.l !== vinculo) invalido();
  const temT = corpo.t !== null && corpo.t !== undefined;
  const temI = corpo.i !== null && corpo.i !== undefined;
  if (temT !== temI) invalido();
  if (temT && (typeof corpo.t !== 'string' || !INSTANTE_US.test(corpo.t))) invalido();
  if (temI && (typeof corpo.i !== 'string' || !UUID.test(corpo.i))) invalido();
  const d = corpo.d ?? null;
  // O `d` gravado até 29/11/2026 tem milissegundos (.123Z); o de agora, microssegundos (.123000Z). Os dois valem, e o
  // de antes é lido na forma nova — o cliente que reenvia o mesmo `confirmados_desde` junto do cursor velho não toma 400.
  if (d !== null && (typeof d !== 'string' || !(INSTANTE_ISO.test(d) || INSTANTE_US.test(d)) || Number.isNaN(Date.parse(d)))) invalido();
  return {
    posicao: temT ? { t: corpo.t, i: corpo.i.toLowerCase() } : null,
    desde: d === null ? null : INSTANTE_ISO.test(d) ? `${d.slice(0, -1)}000Z` : d,
  };
}

const RE_INSTANTE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * `confirmados_desde` / `desde` (instante ISO 8601 COM fuso: `Z` ou `±hh:mm`) → UTC com MICROSSEGUNDOS
 * (`2026-07-01T00:00:00.123456Z`). Sem fuso seria ambíguo (hora de quem?) → 400.
 *
 * Auditoria de Integrações, rodada 1 (28/11/2026):
 *  - INT-R1-31: o `Date` do JS guarda só milissegundos — `.123900` virava `.123000`, e a primeira página trazia a venda
 *    de `.123450`, anterior ao instante pedido. Agora a conta é feita nos campos, sem perder o µs; mais de 6 casas
 *    arredonda PARA CIMA (o banco guarda µs: "a partir de .1234567" não inclui `.123456`).
 *  - INT-R1-32: `Date.parse` aceitava 30/02 e consultava 02/03. Agora a data e a hora têm de existir (o mês com o dia, a
 *    hora até 23:59:59, o fuso até ±23:59) — senão 400, como os outros parâmetros da porta.
 */
export function lerInstante(v: unknown, campo: string): string {
  const invalidoInstante = (): never => {
    throw new ProblemaException(400, 'parametro-invalido', `"${campo}" tem de ser um instante ISO 8601 com fuso (ex.: 2026-07-01T00:00:00Z).`);
  };
  if (typeof v !== 'string' || v.length > 40) invalidoInstante();
  const m = RE_INSTANTE.exec(v as string);
  if (!m) return invalidoInstante();
  const [, a, me, di, h, mi, s = '00', frac = '', tz] = m;
  const ano = Number(a), mes = Number(me), dia = Number(di), hora = Number(h), min = Number(mi), seg = Number(s);
  if (ano < 1970 || mes < 1 || mes > 12 || dia < 1 || hora > 23 || min > 59 || seg > 59) invalidoInstante();
  if (dia > new Date(Date.UTC(ano, mes, 0)).getUTCDate()) invalidoInstante(); // 30/02, 31/04…
  let deslocamentoMin = 0;
  if (tz !== 'Z') {
    const oh = Number(tz.slice(1, 3)), om = Number(tz.slice(4, 6));
    if (oh > 23 || om > 59) invalidoInstante();
    deslocamentoMin = (tz[0] === '+' ? 1 : -1) * (oh * 60 + om);
  }
  const segundosUtc = Date.UTC(ano, mes - 1, dia, hora, min, seg) / 1000 - deslocamentoMin * 60;
  const nove = (frac + '000000000').slice(0, 9);
  const micro = Number(nove.slice(0, 6)) + (Number(nove.slice(6)) > 0 ? 1 : 0);
  const total = segundosUtc * 1_000_000 + micro; // inteiro exato até o ano 2255 (< 2^53)
  const inteiros = Math.floor(total / 1_000_000);
  const resto = total - inteiros * 1_000_000;
  return `${new Date(inteiros * 1000).toISOString().slice(0, 19)}.${String(resto).padStart(6, '0')}Z`;
}

/** `limite` da página: padrão 200, de 1 a 500. */
export function lerLimite(v: unknown): number {
  if (v === undefined || v === null || v === '') return 200;
  if (typeof v !== 'string' || !/^\d{1,4}$/.test(v)) {
    throw new ProblemaException(400, 'parametro-invalido', '"limite" tem de ser um número inteiro de 1 a 500.');
  }
  const n = Number(v);
  if (n < 1 || n > 500) {
    throw new ProblemaException(400, 'parametro-invalido', '"limite" tem de ser um número inteiro de 1 a 500.');
  }
  return n;
}
