// OS DOIS AVISOS DA IA LIGADA (fase VI3; protótipo `mockups/regem-ia-do-dono.html`, "No celular"). O que a volta dos avisos do Mister precisa saber deles;
// quem lê é `aviso.leitura.ts`.
//
//  • `ia_ligada_parou`: passou do limite de consultas por hora, ou um código dela apareceu duas vezes. Uma vez por parada.
//  • `ia_ligada_vencendo`: faltam 7 dias ou menos. Uma vez por prazo: renovou, o aviso fecha calado.
//
// Só ao presidente: é quem liga, renova e religa, com o PIN. Os dois são comuns, ligados de fábrica, e se desligam em Mister › Avisos e relatórios. Se o dono
// quiser a parada como obrigatória, a troca é uma linha: pôr 'ia_ligada_parou' em `AVISOS_OBRIGATORIOS` (`mister/mister-travas.ts`).

export const TIPOS_DAS_IAS = ['ia_ligada_parou', 'ia_ligada_vencendo'] as const;
export type TipoDasIas = (typeof TIPOS_DAS_IAS)[number];
export const ehAvisoDasIas = (t: unknown): t is TipoDasIas => (TIPOS_DAS_IAS as readonly unknown[]).includes(t);
export const iasPodeIrA = (a: { tipo: string }, nivel: string | null | undefined): boolean => !ehAvisoDasIas(a.tipo) || nivel === 'presidente';

/** O último dia em que ela lê, no "Para você". `null` = não é prazo deste aviso. */
export const prazoDasIas = (a: { tipo: string; dados?: Record<string, any> | null }): string | null =>
  a.tipo === 'ia_ligada_vencendo' && typeof a.dados?.ate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.dados.ate) ? a.dados.ate : null;

/** O que acontece se ninguém responder. `null` = o aviso não é daqui. */
export function semRespostaDasIas(a: { tipo: string; dados?: Record<string, any> | null }): string | null {
  if (!ehAvisoDasIas(a.tipo)) return null;
  return a.tipo === 'ia_ligada_parou' ? 'ela continua parada, sem ler nada' : 'a ligação vence, e ela não lê mais nada';
}
