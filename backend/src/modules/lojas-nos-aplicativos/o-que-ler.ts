import { aberturasDoDia, agoraEmSaoPaulo, especiaisDoTipo } from '../../common/horario-da-data';
import type { Assunto } from './achado';
import type { Relogio } from './fatos-da-loja';
import type { Ligados } from './leitura-dos-aplicativos.service';
import type { Leituras } from './leituras-guardadas';
import { aberturaAgora, APPS_DE_ENTREGA, DO_CARDAPIO, ESPERA_DA_ABERTURA_MIN, type Ajuste, type AppDeEntrega } from './perceber';

// O QUE VALE A PENA LER AGORA de cada aplicativo: a loja, na hora de abrir e enquanto algo está errado; o cardápio, uma vez por dia e quando o
// produto mudou; o horário da semana, uma vez por dia. Cada volta da rotina pergunta aqui, e na dúvida se lê menos. Função pura.

const MIN = 60_000;
/** A volta sai de 5 em 5 minutos, e nunca no mesmo segundo. */
const FOLGA = 1 * MIN;
const LOJA_CERTA_A_CADA = 30 * MIN;
const PERTO_DE_FECHAR_MIN = 10;
const CARDAPIO_NO_MINIMO = 30 * MIN;
const CARDAPIO_COM_ERRO_A_CADA = 60 * MIN;
const DEPOIS_DE_MUDAR = 10 * MIN;
const DIA = 24 * 60 * MIN;
const HORARIO_DE_NOVO = 60 * MIN;

export type EstadoDaLoja = {
  ligados: Ligados;
  ajuste: Ajuste;
  relogio: Relogio;
  leituras: Leituras;
  cardapio: Record<AppDeEntrega, { ligado: boolean; lidoEm: string | null; falhouEm: string | null }>;
  /** A última mudança num produto ou numa pausa do estoque desta loja. */
  mexeuEm: string | null;
  /** O que ainda pede alguém, ou foi mudado no Portal e falta conferir. */
  pendentes: readonly { aplicativo: string; assunto: Assunto }[];
};
export type OQueLer = { loja: AppDeEntrega[]; cardapio: AppDeEntrega[]; horario: boolean; vendas: boolean };

const ms = (iso: string | null): number => (iso ? Date.parse(iso) : Number.NEGATIVE_INFINITY);

export function oQueLer(e: EstadoDaLoja, agora: Date): OQueLer {
  const ja = agora.getTime();
  const passou = (desde: number, quanto: number): boolean => ja - desde >= quanto - FOLGA;
  const aberta = aberturaAgora(e.relogio, agora);
  const abriuEm = aberta ? ja - aberta.ha * MIN : null;
  const pende = (app: AppDeEntrega, assunto: (a: Assunto) => boolean): boolean => e.pendentes.some((p) => p.aplicativo === app && assunto(p.assunto));

  const loja = APPS_DE_ENTREGA.filter((app) => {
    if (e.ligados[app] !== true) return false;
    const l = e.leituras.de(app, 'loja');
    const daHora = e.ajuste.lojaFechada && !!aberta && aberta.ha >= ESPERA_DA_ABERTURA_MIN && aberta.falta >= PERTO_DE_FECHAR_MIN && !e.relogio.pausados.has(app);
    if (daHora) {
      const vale = Math.max(abriuEm! + ESPERA_DA_ABERTURA_MIN * MIN - FOLGA, ms(e.relogio.pausaAcabou[app] ?? null));
      return ms(l.lidoEm) < vale || l.falhou || pende(app, (a) => a === 'loja_fechada') || passou(ms(l.lidoEm), LOJA_CERTA_A_CADA);
    }
    // No dia especial em que a loja fecha antes, ou não abre, o iFood ainda está aberto? É o que diz se o feriado chegou lá.
    return app === 'ifood' && e.ajuste.horario && !aberta && seriaHora(e.relogio, agora) && passou(Math.max(ms(l.lidoEm), l.falhou ? ms(l.tentadoEm) : ms(null)), LOJA_CERTA_A_CADA);
  });

  const cardapio = APPS_DE_ENTREGA.filter((app) => {
    const c = e.cardapio[app];
    if (e.ligados[app] !== true || !c.ligado || !passou(Math.max(ms(c.lidoEm), ms(c.falhouEm)), CARDAPIO_NO_MINIMO)) return false;
    const lido = ms(c.lidoEm);
    if (passou(lido, DIA)) return true;
    // Fora do horário, o que está diferente no cardápio espera a loja abrir.
    if (!aberta && e.relogio.semana.length) return false;
    return (
      (abriuEm !== null && lido < abriuEm) || (ms(e.mexeuEm) > lido && (passou(ms(e.mexeuEm), DEPOIS_DE_MUDAR) || passou(lido, CARDAPIO_COM_ERRO_A_CADA)))
      || (pende(app, (a) => !!DO_CARDAPIO[a]) && passou(lido, CARDAPIO_COM_ERRO_A_CADA))
    );
  });

  const h = e.leituras.de('ifood', 'horario');
  const horario = e.ligados.ifood === true && e.ajuste.horario && e.relogio.semana.length > 0
    && passou(Math.max(ms(h.lidoEm), h.falhou ? ms(h.tentadoEm) : ms(null)), h.falhou || pende('ifood', (a) => a === 'horario') ? HORARIO_DE_NOVO : DIA);
  const v = e.leituras.de('regem', 'vendas').lidoEm;
  return { loja, cardapio, horario, vendas: !v || agoraEmSaoPaulo(new Date(v)).dia < agoraEmSaoPaulo(agora).dia };
}

/** A loja está fechada por um dia especial, numa hora em que ela costuma estar aberta? */
function seriaHora(r: Relogio, agora: Date): boolean {
  const { dia } = agoraEmSaoPaulo(agora);
  const especiais = especiaisDoTipo(r.especiais, 'entrega');
  const [hoje, deSempre] = [aberturasDoDia(r.semana as any[], especiais, dia), aberturasDoDia(r.semana as any[], [], dia)];
  return JSON.stringify(hoje) !== JSON.stringify(deSempre) && !!aberturaAgora({ semana: r.semana, especiais: [] }, agora);
}
