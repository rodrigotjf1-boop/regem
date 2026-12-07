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

// ─── Auditoria de Promoções R1b (06/12/2026, frente E) ────────────────────────────────────────────────────────────────────

/** Um código novo de cupom para a campanha ("PROMO" + 4 algarismos). */
export const codigoDeCupomNovo = (sorteio: () => number = Math.random): string => `PROMO${Math.floor(1000 + sorteio() * 9000)}`;

/**
 * PROMO-R1-32: o código do cupom ao escolher um modelo de cupom. Vazio, ou o que a TELA gerou (a pessoa não digitou), vira um
 * código novo; o que a pessoa digitou fica. Antes o código ficava o da campanha anterior (`if (!cupomCodigo)`) e a campanha de 10%
 * reaproveitava o cupom de frete grátis.
 */
export function codigoAoEscolherModelo(atual: string, gerado: string | null, novo: () => string = codigoDeCupomNovo): { codigo: string; gerado: string | null } {
  if (!atual.trim() || (gerado && atual === gerado)) {
    const c = novo();
    return { codigo: c, gerado: c };
  }
  return { codigo: atual, gerado };
}

type DivergenciaDoCupom = { campo: string; gravado: string; pedido: string };
/** A resposta de `GET /campanhas/cupom` (a mesma decisão do criar no servidor). */
export type ConferenciaDoCupom = {
  acao: 'nenhum' | 'criar' | 'usar' | 'recusar';
  cupom: { codigo: string; descricao: string } | null;
  recusa: { status: number; code: string; message: string; divergencias: DivergenciaDoCupom[] } | null;
};

const ROTULO_DO_CAMPO: Record<string, string> = { tipo: 'Tipo', valor: 'Desconto', validade: 'Validade' };

/**
 * PROMO-R1-32/54: o que a tela diz sobre o cupom ANTES de criar — o servidor confere de novo no criar, com a mesma decisão.
 * `bloqueia` = "Criar campanha" fica travado (a recusa: o código não existe, não vale ou é de um cupom com outros dados).
 */
export function avisoDoCupom(c: ConferenciaDoCupom | null): { tom: 'ok' | 'erro'; texto: string; diferencas: string[]; bloqueia: boolean } | null {
  if (!c || c.acao === 'nenhum') return null;
  if (c.acao === 'criar') return { tom: 'ok', texto: `O cupom ${c.cupom?.codigo ?? ''} será criado: ${c.cupom?.descricao ?? ''}.`, diferencas: [], bloqueia: false };
  if (c.acao === 'usar')
    return { tom: 'ok', texto: `O código ${c.cupom?.codigo ?? ''} já existe e a campanha usa o cupom como ele está: ${c.cupom?.descricao ?? ''}.`, diferencas: [], bloqueia: false };
  const diferencas = (c.recusa?.divergencias ?? []).map((d) => `${ROTULO_DO_CAMPO[d.campo] ?? d.campo}: o cupom tem ${d.gravado}; a campanha pede ${d.pedido}`);
  return { tom: 'erro', texto: c.recusa?.message ?? 'O cupom não pode ser usado nesta campanha.', diferencas, bloqueia: true };
}

/** Uma página das listas do Marketing (o histórico de campanhas e a lista de SAIR) — PROMO-R1-55/56. */
export type PaginaDaLista<T> = {
  itens: T[];
  /** Quantos a consulta acha (a situação ou a busca de agora), contado no servidor. */
  total: number;
  /** A posição para o "Carregar mais" (null = acabou). */
  proxima: string | null;
  /** As contagens por situação (só o histórico). */
  situacoes: Record<string, number> | null;
  /** Quantos números estão na lista de SAIR, sem a busca (só a lista de SAIR). */
  naLista: number | null;
};

const contagem = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);

/**
 * A resposta do servidor como página: o formato em páginas (`{ itens, total, proxima }`) ou a lista antiga (um array, tudo numa
 * página — o servidor antes do deploy). Outra coisa é `null`: fora do formato é FALHA, nunca lista vazia (V37, PROMO-R1-40).
 */
export function paginaDaResposta<T>(r: unknown): PaginaDaLista<T> | null {
  if (Array.isArray(r)) return { itens: r as T[], total: r.length, proxima: null, situacoes: null, naLista: null };
  const o = r as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || !Array.isArray(o.itens)) return null;
  const total = contagem(o.total);
  if (total == null) return null;
  const s = o.situacoes as Record<string, unknown> | null | undefined;
  const situacoes =
    s && typeof s === 'object'
      ? Object.fromEntries(Object.entries(s).map(([k, v]) => [k, contagem(v) ?? 0]))
      : null;
  return {
    itens: o.itens as T[],
    total,
    proxima: typeof o.proxima === 'string' && o.proxima ? o.proxima : null,
    situacoes,
    naLista: contagem(o.naLista),
  };
}

/** "Carregar mais": as linhas da página seguinte no fim, sem repetir uma que já está na tela (pela chave). */
export function juntarPaginas<T>(atual: T[], novas: T[], chave: (x: T) => string): T[] {
  const vistas = new Set(atual.map(chave));
  return [...atual, ...novas.filter((x) => !vistas.has(chave(x)))];
}
