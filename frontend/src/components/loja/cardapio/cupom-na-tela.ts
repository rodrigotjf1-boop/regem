// O CUPOM NA TELA DO CARDÁPIO — auditoria de Promoções R1b, frente C (06/12/2026). Funções puras: o `npm run check:cupom-na-tela`
// confere sem navegador.
//
//  · PROMO-R1-50 — um rótulo só (`rotuloDoCupom`) para a vitrine, Benefícios e o fechamento: a vitrine dizia "50% off" e o
//    fechamento "50% off (até R$ 5,00)" — e abatia R$ 5,00. A conta é a do servidor (`descontoDoCupomCent`): 'valor' = valor fixo,
//    'fretegratis' = frete, o resto = percentual com o teto.
//  · PROMO-R1-42 — a validade "AAAA-MM-DD" é data CIVIL (o último dia de uso, inteiro, no fuso da operação): `new Date('2026-12-31')`
//    é meia-noite em UTC e, em São Paulo, a tela mostrava 30/12/2026. `dataCivil` lê os três números, sem `Date` nem fuso.
//  · PROMO-R1-41 — o cupom que o cliente PEDIU (o banner, o link, o "Usar" de Benefícios, a sugestão, o "Aplicar") fica guardado
//    até ele tirar ou digitar outro: abaixo do mínimo (o do banner com a sacola vazia) ele espera, a tela diz quanto falta, e é
//    conferido de novo quando a sacola, o tipo ou a taxa mudam e antes de enviar. Antes, o do banner sumia: nem relido aos R$ 60,
//    nem enviado. A conferência leva a chave do que ela conferiu (subtotal, tipo, taxa): no envio, a que não é a de agora (ainda
//    em voo, ou de antes da última mudança) se faz de novo.

const reais = (n: number) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const centavos = (n: unknown) => Math.round((Number(n) || 0) * 100);

/** "Frete grátis", "R$ 10,00 off" ou "50% off (até R$ 5,00)" — o mesmo texto em toda tela do cardápio. */
export function rotuloDoCupom(
  c: { tipo?: unknown; valor?: unknown; tetoDesconto?: unknown } | null | undefined,
  freteGratis = 'Frete grátis',
): string {
  if (!c) return '';
  if (c.tipo === 'fretegratis') return freteGratis;
  const valor = Number(c.valor) || 0;
  if (c.tipo === 'valor') return `${reais(valor)} off`;
  const teto = c.tetoDesconto == null || c.tetoDesconto === '' ? null : Number(c.tetoDesconto);
  const ate = teto != null && Number.isFinite(teto) && teto > 0 ? ` (até ${reais(teto)})` : '';
  return `${valor.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% off${ate}`;
}

/** "2026-12-31" → "31/12/2026" (data civil, sem `Date` e sem fuso). O que não é data → "". */
export function dataCivil(v: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? '').trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** O código como o servidor compara (sem espaço nas pontas, em maiúsculas). */
export const codigoDoCupom = (v: unknown) => String(v ?? '').trim().toUpperCase();

/** O cupom guardado ainda é o do campo? (o cliente não digitou outro por cima) */
export function guardadoNoCampo(guardado: unknown, campo: unknown): boolean {
  const g = codigoDoCupom(guardado);
  return g !== '' && g === codigoDoCupom(campo);
}

/** A chave do que uma conferência conferiu: o subtotal (em centavos), o tipo e a taxa sem o cupom (ou "não se sabe"). */
export function chaveDaConferencia(subtotal: number, tipo: string, taxa: number | null): string {
  return `${centavos(subtotal)}|${tipo}|${taxa == null || !Number.isFinite(Number(taxa)) ? '-' : centavos(taxa)}`;
}

/** O resultado de uma conferência, como a tela o guarda (a resposta do servidor + a chave + "não conferi"). */
export type CupomConferido = {
  valido?: boolean;
  desconto?: number;
  freteGratis?: boolean;
  motivo?: string;
  minimo?: number | null;
  chave?: string;
  naoConferido?: boolean;
} | null;

/** O cupom guardado espera o pedido mínimo: o mínimo e quanto falta (só com o `minimo` que o servidor manda nessa recusa). */
export function esperaDoMinimo(c: CupomConferido | undefined, subtotal: number): { minimo: number; falta: number } | null {
  if (!c || c.valido || c.minimo == null) return null;
  const minimo = Number(c.minimo);
  if (!Number.isFinite(minimo) || minimo <= 0) return null;
  const falta = centavos(minimo) - centavos(subtotal);
  return falta > 0 ? { minimo, falta: falta / 100 } : null;
}

/** A frase do cupom guardado que espera o mínimo (no lugar do "Mínimo de R$ 50.00." do servidor). */
export function textoDaEspera(codigo: string, espera: { minimo: number; falta: number }): string {
  return `Cupom ${codigoDoCupom(codigo)} guardado: entra no pedido quando os itens chegarem a ${reais(espera.minimo)} (faltam ${reais(espera.falta)}).`;
}

/**
 * No envio, o cupom guardado precisa de uma conferência nova? Sim quando a última não foi com o que está na tela agora (subtotal,
 * tipo, taxa — ainda em voo, ou de antes da última mudança) ou não chegou a conferir (falha de rede).
 */
export function conferirNoEnvio(mostrado: CupomConferido | undefined, chaveAgora: string): boolean {
  return !mostrado || mostrado.naoConferido === true || mostrado.chave !== chaveAgora;
}

const efeito = (c: CupomConferido | undefined) => (!c?.valido ? 'nada' : c.freteGratis ? 'frete' : `desconto:${centavos(c.desconto)}`);

/**
 * O que o envio faz com o cupom guardado, dada a conferência de agora (`conferido`; `undefined` = não conferiu — sem resposta):
 *  · o mesmo efeito que a tela mostrava → vai se vale (o total que o cliente viu é o que ele paga);
 *  · efeito diferente (entrou, saiu ou mudou o desconto) → NÃO envia: o aviso pede para conferir o total e tocar de novo;
 *  · sem resposta → vai o código se a tela o mostrava valendo; o fechamento confere de novo com o pedido de verdade.
 */
export function cupomNoEnvio(
  codigo: string,
  mostrado: CupomConferido | undefined,
  conferido: CupomConferido | undefined,
): { enviar: boolean; aviso: string | null } {
  const cod = codigoDoCupom(codigo);
  if (!conferido || conferido.naoConferido) return { enviar: !!mostrado?.valido && !mostrado.naoConferido, aviso: null };
  if (efeito(mostrado) === efeito(conferido)) return { enviar: !!conferido.valido, aviso: null };
  if (conferido.valido)
    return {
      enviar: false,
      aviso: `O cupom ${cod} entrou no pedido (${conferido.freteGratis ? 'frete grátis' : `− ${reais(Number(conferido.desconto) || 0)}`}). Confira o total e toque de novo para enviar.`,
    };
  const motivo = String(conferido.motivo ?? '').trim();
  return {
    enviar: false,
    aviso: `O cupom ${cod} não vale para este pedido agora${motivo ? ` (${motivo.replace(/\.$/, '')})` : ''}. Confira o total e toque de novo para enviar.`,
  };
}
