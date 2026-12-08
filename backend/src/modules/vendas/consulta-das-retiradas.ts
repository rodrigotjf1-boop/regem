import { BadRequestException } from '@nestjs/common';

// CANCELAMENTOS DE ITENS EM PÁGINAS (REL-R1-19 da auditoria de Relatórios, 07/12/2026; V39, V158, V168).
//
// A rota devolvia as 300 retiradas mais recentes do período e a tela buscava, filtrava a situação e o operador SÓ nelas: com 301
// retiradas, o nome que estava só na mais antiga não aparecia na tela nem no CSV. Agora a busca, a situação e quem retirou são
// aplicados no SERVIDOR, antes da página; a resposta traz o total, as contagens de cada situação e onde a próxima página começa.
// A posição é o instante EXATO da retirada (microssegundos, em UTC) mais o id: duas retiradas no mesmo instante não se repetem nem
// somem entre as páginas (ordem total: `created_at desc, id desc`).

/** As situações das fichas da tela ("Sem justificativa", "Com justificativa"). */
export const SITUACOES_DAS_RETIRADAS = ['sem_justificativa', 'com_justificativa'] as const;
export type SituacaoDaRetirada = (typeof SITUACOES_DAS_RETIRADAS)[number];
/** O tamanho padrão e o teto de uma página (a tela pede o padrão; o CSV pede o teto, página a página). */
export const PAGINA_DAS_RETIRADAS = 100;
export const PAGINA_MAX_DAS_RETIRADAS = 1000;
/** O teto da busca (a tela usa o mesmo número). */
export const BUSCA_MAX_DAS_RETIRADAS = 80;
/** "Sem operador": a retirada gravada sem quem retirou (ou de quem já não está no cadastro). */
export const SEM_OPERADOR = 'sem';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORMA_DA_POSICAO = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export type PosicaoDaRetirada = { criado: string; id: string };
export type ConsultaDasRetiradas = {
  busca: string | null;
  situacao: SituacaoDaRetirada | null;
  /** O id de quem retirou, ou `SEM_OPERADOR`. */
  operador: string | null;
  apos: PosicaoDaRetirada | null;
  limite: number;
};

const vazio = (v: unknown) => v === undefined || v === null || v === '';

/**
 * A consulta da lista de retiradas (`GET /vendas/remocoes?busca=&situacao=&operador=&apos=&limite=`): só os valores que a tela
 * manda, cada um conferido — o resto é 400 com o motivo (V158).
 */
export function lerConsultaDasRetiradas(q: { busca?: unknown; situacao?: unknown; operador?: unknown; apos?: unknown; limite?: unknown } = {}): ConsultaDasRetiradas {
  let busca: string | null = null;
  if (!vazio(q.busca)) {
    if (typeof q.busca !== 'string') throw new BadRequestException('Busca inválida.');
    const b = q.busca.trim();
    if (b.length > BUSCA_MAX_DAS_RETIRADAS) throw new BadRequestException(`A busca tem no máximo ${BUSCA_MAX_DAS_RETIRADAS} caracteres.`);
    busca = b || null;
  }
  let situacao: SituacaoDaRetirada | null = null;
  if (!vazio(q.situacao)) {
    if (!(SITUACOES_DAS_RETIRADAS as readonly unknown[]).includes(q.situacao))
      throw new BadRequestException('Situação inválida: use sem_justificativa ou com_justificativa.');
    situacao = q.situacao as SituacaoDaRetirada;
  }
  let operador: string | null = null;
  if (!vazio(q.operador)) {
    if (typeof q.operador !== 'string' || (q.operador !== SEM_OPERADOR && !UUID.test(q.operador)))
      throw new BadRequestException('Quem retirou: escolha uma pessoa da lista.');
    operador = q.operador.toLowerCase();
  }
  let apos: PosicaoDaRetirada | null = null;
  if (!vazio(q.apos)) {
    const m = typeof q.apos === 'string' ? FORMA_DA_POSICAO.exec(q.apos.trim()) : null;
    if (!m || Number.isNaN(Date.parse(m[1]))) throw new BadRequestException('Posição da lista inválida: atualize a tela.');
    apos = { criado: m[1], id: m[2].toLowerCase() };
  }
  let limite = PAGINA_DAS_RETIRADAS;
  if (!vazio(q.limite)) {
    const n = typeof q.limite === 'number' ? q.limite : typeof q.limite === 'string' && /^\d{1,5}$/.test(q.limite) ? Number(q.limite) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > PAGINA_MAX_DAS_RETIRADAS)
      throw new BadRequestException(`Página inválida: peça de 1 a ${PAGINA_MAX_DAS_RETIRADAS} linhas.`);
    limite = n;
  }
  return { busca, situacao, operador, apos, limite };
}

/** A consulta pede a lista em páginas? (Sem nenhum destes, a rota devolve a lista de sempre — o Mister e a tela antiga.) */
export const pedePagina = (q: { busca?: unknown; situacao?: unknown; operador?: unknown; apos?: unknown; limite?: unknown }) =>
  [q.busca, q.situacao, q.operador, q.apos, q.limite].some((v) => !vazio(v));

/** O texto da busca como o banco compara: sem acento, em minúsculas, com os espaços juntados (o mesmo `semAcento` da tela). */
export const termoDaBusca = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
