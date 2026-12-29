// OS BOTÕES DA COZINHA ("coz:<o que faz>:<de quem é>[:<o que ele mostrou>]"), num arquivo à parte: o catálogo dos avisos e a conversa usam
// os dois lados, e um não pode importar o outro.
//
//  • Os três do destino ("Segue em uso", "Separei", "Descartei") levam o id da PROPOSTA que perguntou.
//  • Os outros levam o id do AVISO: quem toca é conferido de novo, e o botão faz só o que aquela mensagem mostrou. O aviso aberto muda depois
//    dela (outro prazo, outra pessoa para conferir): por isso a pessoa e os números que o botão diz vão nele, e não se releem do aviso.

/** O que um botão da cozinha faz. */
export const TOQUES_DA_COZINHA = ['segue', 'separei', 'descartei', 'pedir', 'pratos', 'juntei', 'tirar', 'rascunhos', 'lembrar', 'mudar', 'outros', 'abrir'] as const;
export type ToqueDaCozinha = (typeof TOQUES_DA_COZINHA)[number];
export const PREFIXO_DA_COZINHA = 'coz:';
const FORMATO = new RegExp(`^${PREFIXO_DA_COZINHA}(${TOQUES_DA_COZINHA.join('|')}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?::([0-9a-f-]{1,40}))?$`);
export const botaoDaCozinha = (toque: ToqueDaCozinha, alvo: string, titulo: string, mostrou?: string): { id: string; titulo: string } => ({
  id: `${PREFIXO_DA_COZINHA}${toque}:${alvo}${mostrou ? `:${mostrou}` : ''}`, titulo,
});
export interface BotaoDaCozinha {
  toque: ToqueDaCozinha;
  alvo: string;
  /** O que o título dizia: em "Pedir para Marina", o id dela; em "Mudar para 3 dias", `prazosMostrados`. */
  mostrou?: string;
}
export function lerBotaoDaCozinha(id: string): BotaoDaCozinha | null {
  const m = FORMATO.exec(id);
  return m ? { toque: m[1] as ToqueDaCozinha, alvo: m[2], ...(m[3] ? { mostrou: m[3] } : {}) } : null;
}
/** Os dias de agora e os da mudança, como a mensagem os disse. */
export const prazosMostrados = (de: unknown, para: unknown): string => `${Number(de)}-${Number(para)}`;
