import { daLoja, naLoja } from '../vencimentos/leitor/ao-guardar';
import { diaCurto, type Faixa } from './fiscalizacao.frases';
import { NOME_DO_ORGAO, type Orgao } from './fiscalizacao.regras';

// "O FISCAL ESTÁ AQUI" (fase QF2): as frases da visita que ainda não acabou, e o que se sabe do aviso ao presidente. Funções puras: a tela, as duas listas e o aviso
// do Mister dizem o que sai daqui. O que fazer e o que não fazer em cada momento mora na tela: aparece mesmo se a leitura falhar.

const QUEM_VEIO: Record<Orgao, string> = {
  vigilancia: 'O fiscal da Vigilância', procon: 'O fiscal do Procon', trabalho: 'O fiscal do trabalho', bombeiros: 'O bombeiro', prefeitura: 'O fiscal da prefeitura',
  balanca: 'O fiscal da balança', outro: 'Um fiscal',
};
/** "O fiscal da Vigilância", "O bombeiro". */
export const quemVeio = (o: Orgao): string => QUEM_VEIO[o];

const COSTUMA: Partial<Record<Orgao, string>> = { vigilancia: 'A Vigilância', procon: 'O Procon', trabalho: 'O fiscal do trabalho', bombeiros: 'O bombeiro' };
/** O começo da lista de papéis. Os outros órgãos não têm um costume que se possa citar. */
export const oQueCostumaPedir = (o: Orgao): string => (COSTUMA[o] ? `${COSTUMA[o]} costuma pedir:` : 'Tenha à mão:');

// ── o aviso ao presidente ──────────────────────────────────────────────────────────────────────────────────

/** Uma entrega do aviso, como o Mister a gravou (`mister_aviso.entregas`). */
export interface EntregaDoAviso {
  destino?: string;
  em?: string;
  ok?: boolean;
}
/** Quanto tempo se espera o Mister, que olha a cada minuto. Passou disto sem entrega nenhuma, alguém precisa ligar. */
export const ESPERA_DO_AVISO_MS = 3 * 60_000;

export type EstadoDoAviso = 'avisado' | 'avisando' | 'nao_saiu';
export interface ComoVaiOAviso {
  estado: EstadoDoAviso;
  /** Quando chegou ao presidente. */
  em: Date | null;
}
/**
 * O presidente já sabe? Só conta a mensagem que saiu para ele: a faixa na tela do Regem e o suporte da DMS não contam, porque ninguém garante que ele olhou.
 * `sai`: o Mister leva este aviso a algum presidente agora (`presidenteRecebe`). Sem isso, a tela diz na hora que não saiu: nunca que ele foi avisado.
 * `desde`: quando o Regem soube quem veio.
 */
export function comoVaiOAviso(o: { desde: Date; agora: Date; sai: boolean; entregas: readonly EntregaDoAviso[] | null }): ComoVaiOAviso {
  const dele = (o.entregas ?? []).filter((e) => e.destino === 'presidente');
  const chegou = dele.find((e) => e.ok === true && !!e.em);
  if (chegou) return { estado: 'avisado', em: new Date(chegou.em as string) };
  const cedo = o.agora.getTime() - o.desde.getTime() < ESPERA_DO_AVISO_MS;
  return { estado: o.sai && !dele.length && cedo ? 'avisando' : 'nao_saiu', em: null };
}

/** `outroDia`: o dia virou, e ninguém disse como ela acabou. `corrigida`: trocaram quem veio depois do primeiro aviso. `soOrientou`: ela acabou antes de o aviso sair. */
export interface MomentoDoAviso { outroDia: boolean; corrigida: boolean; soOrientou: boolean }
/**
 * O que o presidente lê no WhatsApp. Fora das 24 horas da conversa vai só o título: por isso é ele que diz quem veio e em qual loja. O nome do fiscal, o que ele
 * perguntou e o que há no papel ficam na tela.
 */
export function avisoDaVisita(v: VisitaDita, o: MomentoDoAviso): { titulo: string; texto: string } {
  const quem = quemVeio(v.orgao);
  const avisou = `${v.quem} avisou ${quando(v.comecou, v.hoje)}.`;
  if (o.soOrientou) return { titulo: `${quem} esteve ${naLoja(v.loja)}`, texto: `${avisou} A visita já acabou: foi só orientação, sem papel.` };
  if (v.saiu) return { titulo: `${quem} já saiu ${daLoja(v.loja)}`, texto: `Ele saiu ${quando(v.saiu, v.hoje)}. Falta dizer se deixou papel: se deixou, o prazo já está correndo.` };
  if (o.outroDia)
    return {
      titulo: `Uma visita ficou aberta ${naLoja(v.loja)}: ${NOME_DO_ORGAO[v.orgao]}`,
      texto: `Ela começou ${quando(v.comecou, v.hoje)}. Falta dizer como terminou: se ele deixou papel, o prazo já está correndo.`,
    };
  return {
    titulo: `${quem} está ${naLoja(v.loja)}`,
    texto: `${avisou}${o.corrigida ? ' É a mesma visita de antes: quem veio foi corrigido.' : ''} Quem está na loja tem na tela o que fazer e o que não fazer.`,
  };
}

// ── a visita ───────────────────────────────────────────────────────────────────────────────────────────────

export interface VisitaDita {
  orgao: Orgao;
  loja: string;
  comecou: { dia: string; hora: string };
  /** Quem abriu a visita: "Você", "Paulo". */
  quem: string;
  saiu: { dia: string; hora: string } | null;
  hoje: string;
}
export type MomentoDaVisita = 'chegou' | 'olhando' | 'foi';

const quando = (q: { dia: string; hora: string }, hoje: string): string => (q.dia === hoje ? `às ${q.hora}` : `em ${diaCurto(q.dia, hoje)}, às ${q.hora}`);
/** Começou em outro dia e ninguém disse como acabou. */
export const ficouAberta = (v: Pick<VisitaDita, 'comecou' | 'hoje'>): boolean => v.comecou.dia < v.hoje;

/**
 * A faixa de cada momento. Quem está na loja vê se o presidente já sabe; o presidente vê quem avisou, porque ele é o avisado. `avisado` é a hora em que o aviso
 * chegou a ele.
 */
export function faixasDaVisita(v: VisitaDita, o: { presidente: boolean; aviso: EstadoDoAviso; avisado: { dia: string; hora: string } | null }): Record<MomentoDaVisita, Faixa> {
  const chegou: Faixa = o.presidente
    ? { tom: 'info', titulo: `${v.quem === 'Você' ? 'Você abriu esta visita' : `${v.quem} avisou`} ${quando(v.comecou, v.hoje)}`, texto: `${NOME_DO_ORGAO[v.orgao]}, ${v.loja}.` }
    : o.aviso === 'avisado' && o.avisado
      ? { tom: 'info', titulo: `Avisei o presidente ${quando(o.avisado, v.hoje)}`, texto: 'Ele já sabe quem veio e em qual loja.' }
      : o.aviso === 'avisando'
        ? { tom: 'info', titulo: 'Estou avisando o presidente', texto: 'Fique com o fiscal. Esta faixa muda quando o aviso sair.' }
        : { tom: 'crit', titulo: 'O aviso ao presidente não saiu', texto: 'Ligue para ele agora e diga quem veio.' };
  const foi: Faixa = v.saiu
    ? { tom: 'warn', titulo: `Ele saiu ${quando(v.saiu, v.hoje)}`, texto: 'Se deixou papel, o prazo já está correndo.' }
    : ficouAberta(v)
      ? { tom: 'warn', titulo: 'Esta visita ficou aberta', texto: `Ela começou ${quando(v.comecou, v.hoje)}. Diga como terminou.` }
      : { tom: 'info', titulo: 'Ele já foi embora?', texto: 'Toque em "Ele saiu agora", e a hora fica anotada.' };
  return { chegou, olhando: { tom: 'info', titulo: `A visita começou ${quando(v.comecou, v.hoje)}`, texto: 'Cada foto e cada anotação fica com a hora.' }, foi };
}

/** A visita que ainda não acabou, no alto das duas listas: o presidente e a loja voltam para ela por aqui. */
export function visitaNoAlto(v: VisitaDita): Pick<Faixa, 'titulo' | 'texto'> {
  if (v.saiu) return { titulo: `${quemVeio(v.orgao)} já foi embora`, texto: `${v.loja}. Falta dizer se ele deixou papel.` };
  if (ficouAberta(v)) return { titulo: `Uma visita ficou aberta: ${NOME_DO_ORGAO[v.orgao]}`, texto: `${v.loja}, desde ${diaCurto(v.comecou.dia, v.hoje)}. Falta dizer como ela terminou.` };
  return { titulo: `${quemVeio(v.orgao)} está na loja`, texto: `${v.loja}. ${v.quem === 'Você' ? 'Você abriu a visita' : `${v.quem} avisou`} ${quando(v.comecou, v.hoje)}.` };
}

/** "Avisar também o advogado": só que o fiscal está na loja. Quem manda é o presidente. */
export const recadoAoAdvogado = (v: Pick<VisitaDita, 'orgao' | 'loja'>): string => `${quemVeio(v.orgao)} está na loja agora (${v.loja}). Ainda não há papel nenhum; se ele deixar um, eu mando.`;
