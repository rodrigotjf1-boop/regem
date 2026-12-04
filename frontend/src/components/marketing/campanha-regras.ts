import { diasAtrasNaLoja } from '@/lib/hoje-na-loja';

// As regras do cadastro de campanha na tela de Marketing (auditoria de Promoções R1, 04/12/2026). As mesmas do servidor
// (`backend/src/modules/campanha/regras-da-campanha.ts`; o `check:campanhas` compara os tetos): a tela aponta o campo
// antes de liberar "Criar campanha", e o servidor recusa de novo com 400.

/** O teto do "há mais de N dias" da Recuperação de clientes (o mesmo do servidor). */
export const RECUPERACAO_MAX_DIAS = 3650;
/** O teto da validade do cupom automático, em dias (o mesmo do servidor). */
export const CUPOM_MAX_DIAS = 365;

const inteiroDoCampo = (v: string): number | null => (/^\d+$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : null);

/** PROMO-R1-18: os dias da Recuperação — inteiro de 1 ao teto. −1, 0, vazio e fração mostram o erro no campo. */
export function erroDosDiasDeRecuperacao(valor: string): string | null {
  const n = inteiroDoCampo(valor);
  return n == null || n < 1 || n > RECUPERACAO_MAX_DIAS ? `Informe um número inteiro de dias, de 1 a ${RECUPERACAO_MAX_DIAS}.` : null;
}

/** PROMO-R1-16: a validade do cupom automático — inteiro de 1 ao teto. */
export function erroDaValidadeDoCupom(valor: string): string | null {
  const n = inteiroDoCampo(valor);
  return n == null || n < 1 || n > CUPOM_MAX_DIAS ? `A validade precisa ser um número inteiro de dias, de 1 a ${CUPOM_MAX_DIAS}.` : null;
}

/** O último dia de validade do cupom de N dias criado agora (DD/MM/AAAA), contado do dia da loja — como o servidor grava. */
export function validadeDoCupomNaLoja(dias: number, agora: Date = new Date()): string {
  const [a, m, d] = diasAtrasNaLoja(-dias, agora).split('-');
  return `${d}/${m}/${a}`;
}

/**
 * PROMO-R1-17 (decisão do dono, 04/12/2026): os dois horários vazios = o dia todo; só um deles é recusado — o erro aponta o
 * campo que falta.
 */
export function erroDoHorarioDaCampanha(inicio: string, fim: string): { campo: 'inicio' | 'fim'; texto: string } | null {
  if (inicio && !fim) return { campo: 'fim', texto: 'Informe também o horário de fim (ou deixe os dois vazios para mandar o dia todo).' };
  if (fim && !inicio) return { campo: 'inicio', texto: 'Informe também o horário de início (ou deixe os dois vazios para mandar o dia todo).' };
  return null;
}

/** A faixa passa da meia-noite (22:00 → 02:00)? A madrugada conta para o dia em que ela começou. */
export const faixaPassaDaMeiaNoite = (inicio: string, fim: string): boolean => !!inicio && !!fim && inicio > fim;
