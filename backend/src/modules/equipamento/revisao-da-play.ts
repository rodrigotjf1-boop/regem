import { createHmac, timingSafeEqual } from 'crypto';

/**
 * O ACESSO DO REVISOR DO GOOGLE PLAY ao app "Regem Atendimento" (12/2026). O app pareia com um código de 6 números que vale
 * 15 min e uma vez só — o revisor da Play, que testa dias depois e em vários aparelhos, não consegue usar. A distribuição
 * liga, numa variável do serviço `regem-api` (nunca da loja), um código FIXO preso a UM celular de atendimento cadastrado
 * na empresa de teste da DMS:
 *
 *     PLAY_REVISAO_ATENDIMENTO=0NNNNN:<id do equipamento>
 *
 * - o código começa por 0: os códigos gerados vão de 100000 a 999999 (`equipamento.service`), então nunca coincidem;
 * - não vence e não se gasta; cada pareamento devolve o MESMO segredo (derivado do segredo do servidor, nunca guardado em
 *   claro), e o revisor que pareou antes continua entrando;
 * - só na nuvem, só para um equipamento do tipo `atendimento` ativo; o resto responde como código desconhecido;
 * - sem a variável (o padrão), nada disto existe. Depois de entrar no app, o revisor ainda precisa do PIN de uma pessoa
 *   da empresa de teste — o código sozinho não abre a fila.
 */
export const VARIAVEL_DA_REVISAO = 'PLAY_REVISAO_ATENDIMENTO';

export type RevisaoDaPlay = { codigo: string; equipamentoId: string };

const FORMATO = /^\s*(0\d{5})\s*:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/i;

/** A revisão ligada, ou null (variável ausente ou fora do formato — `invalida` diz se havia algo escrito errado). */
export function lerRevisaoDaPlay(valor: string | undefined = process.env[VARIAVEL_DA_REVISAO]): {
  revisao: RevisaoDaPlay | null;
  invalida: boolean;
} {
  if (!valor || !valor.trim()) return { revisao: null, invalida: false };
  const m = FORMATO.exec(valor);
  if (!m) return { revisao: null, invalida: true };
  return { revisao: { codigo: m[1], equipamentoId: m[2].toLowerCase() }, invalida: false };
}

/** O código digitado (só os 6 números) é o da revisão? Comparação em tempo constante. */
export function ehCodigoDaRevisao(digitado: string, revisao: RevisaoDaPlay | null): revisao is RevisaoDaPlay {
  if (!revisao) return false;
  const a = Buffer.from(String(digitado));
  const b = Buffer.from(revisao.codigo);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * O segredo do celular do revisor: o mesmo a cada pareamento, derivado do segredo do servidor (`JWT_SECRET`) com o
 * equipamento e o código — trocar o código na variável troca o segredo (os aparelhos antigos param de entrar). Null sem o
 * segredo do servidor (a API nem sobe sem ele; o null protege o teste e o ambiente montado errado).
 */
export function segredoDaRevisao(revisao: RevisaoDaPlay, chave: string | undefined = process.env.JWT_SECRET): string | null {
  if (!chave || chave.length < 16) return null;
  return createHmac('sha256', chave).update(`play-revisao:${revisao.equipamentoId}:${revisao.codigo}`).digest('hex');
}
