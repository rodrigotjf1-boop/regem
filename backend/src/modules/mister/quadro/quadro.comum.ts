import type { Type } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso } from '../../../common/data';
import type { DrizzleDB } from '../../../db/drizzle.module';
import type { Area } from '../mister-areas';

// O QUADRO DAS ÁREAS DA LOJA (PV2a; protótipo `regem-mister-para-voce.html`): o que cada leitor recebe, o que devolve e como as partes de
// uma área viram uma linha só. Cada leitor chama o serviço da TELA daquela área: o número daqui é o de lá, e nada é contado de novo.
//
// As três respostas não se misturam. "Pede você": alguma fonte achou algo pendente. "Em dia": todas responderam e nenhuma achou nada.
// "Sem dado": falta a loja dizer algo, a peça não está ligada ou a pessoa não abre aquela tela. A fonte que não respondeu nunca vira "em
// dia": sem nada pendente nas outras, a área inteira diz que não conseguiu ler.

export type SituacaoDaArea = 'pede' | 'ok' | 'sem' | 'nao_li';

export interface DataDaArea {
  /** AAAA-MM-DD, para ordenar. Nulo: a tela da área só diz a data por extenso. */
  dia: string | null;
  /** "qui, 21/01 · último dia do pedido". */
  texto: string;
}
export interface OQueFalta {
  texto: string;
  /** O que o botão diz e aonde leva. Nulo: a loja não completa isso sozinha, e a tela não mostra botão. */
  completar: { rotulo: string; href: string } | null;
}
export interface LinhaDoQuadro {
  area: Area;
  situacao: SituacaoDaArea;
  /** A frase da linha: o que pede, ou o número da área. */
  numero: string;
  proxima: DataDaArea | null;
  falta: OQueFalta | null;
  /** A tela da área. Nulo: ela ainda não existe, ou esta pessoa não a abre. */
  href: string | null;
  /** O que foi lido, para a gaveta: primeiro o que pede, depois os números. */
  leu: string[];
  /** Uma parte da área não respondeu. A linha vale pelo que foi lido, e a gaveta avisa. */
  incompleta: boolean;
}

/** O que uma fonte (o serviço de uma tela) disse. */
export interface Parte {
  pede?: string[];
  fatos?: string[];
  datas?: DataDaArea[];
  /** Falta a loja dizer algo, e sem isso a área não se responde. */
  falta?: OQueFalta;
}

export interface ContextoDoQuadro {
  db: DrizzleDB;
  user: AuthUser;
  tenantId: string;
  presidente: boolean;
  /** O que a tela receberia do cabeçalho: a loja escolhida, a do gerente, ou nula (todas, só o presidente). */
  unidade: string | null;
  /** As lojas que esta leitura olha. */
  lojas: readonly { id: string; nome: string }[];
  agora: Date;
  /** O dia da operação. */
  hoje: string;
  verValores: boolean;
  /** O serviço da tela, achado na hora. Os módulos só da nuvem não entram no do Mister (ERR-321). */
  achar<T>(classe: Type<T>): T;
}

export interface Fonte {
  /** A permissão que a tela pede do gerente. Sem ela, a parte não é lida para ele. */
  chave?: string;
  /** Só o presidente abre esta tela. */
  soPresidente?: boolean;
  /** A peça está ligada neste ambiente? Sem a pergunta, está. */
  ligada?: () => boolean;
  ler(c: ContextoDoQuadro): Promise<Parte>;
}
export interface LeitorDaArea {
  area: Area;
  href: string | null;
  fontes: readonly Fonte[];
  /** O que dizer quando todas responderam e nenhuma tinha nada. */
  vazio: OQueFalta;
}

export const PRAZO_DA_AREA_MS = 4_000;
/** O que uma fonte pode gastar do prazo da área: a lenta não leva junto o que as outras já acharam. */
const PRAZO_DA_FONTE_MS = 2_500;

export const NAO_LIGADA = 'Ainda não está ligado nesta loja';
/** O que o gerente lê no lugar: ligar é conversa do presidente com a DMS. */
export const NADA_A_MOSTRAR = 'Ainda não há o que mostrar desta área';
export const SEM_ACESSO = 'O seu acesso não abre esta tela. Quem libera é o presidente.';
export const NAO_LI = 'Não consegui ler agora';
export const UMA_PARTE_FALTOU = 'Uma parte desta área não respondeu agora. Tente de novo daqui a pouco.';

const SEMANA_CURTA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
/** "qui, 21/01"; em outro ano, "qui, 21/01/2028". */
export function diaCurto(dia: string, hoje: string): string {
  const [ano, mes, d] = dia.slice(0, 10).split('-');
  return `${SEMANA_CURTA[new Date(`${dia.slice(0, 10)}T12:00:00Z`).getUTCDay()]}, ${d}/${mes}${ano === hoje.slice(0, 4) ? '' : `/${ano}`}`;
}
export const naData = (c: Pick<ContextoDoQuadro, 'hoje'>, dia: string, oQue: string): DataDaArea => ({
  dia: dia.slice(0, 10), texto: `${diaCurto(dia, c.hoje)} · ${oQue}`,
});
/** A data de uma coluna `date` ou de um instante, no dia da operação. */
export const diaDe = (v: string | Date): string => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : dataNoFuso(new Date(v)));
export const plural = (n: number, um: string, muitos: string): string => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : muitos}`;
export const reaisDe = (centavos: number): string =>
  `R$ ${(centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Só entra quando há: `se(n > 0, …)`. */
export const se = (vale: unknown, texto: string): string[] => (vale ? [texto] : []);
export const completar = (texto: string, rotulo: string, href: string): OQueFalta => ({ texto, completar: { rotulo, href } });
/** O nome do cadastro numa frase curta: o comprido não estica a linha. */
export const nomeCurto = (nome: unknown, max = 60): string => {
  const n = String(nome ?? '').replace(/\s+/g, ' ').trim();
  return n.length > max ? `${n.slice(0, max - 1).trimEnd()}…` : n;
};
export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/** Espera até o prazo. Passou: recusa, e o que ainda corre termina sozinho, sem derrubar ninguém. */
export async function comPrazo<T>(ms: number, fazer: () => Promise<T>): Promise<T> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const feito = Promise.resolve().then(fazer);
  feito.catch(() => undefined);
  try {
    return await Promise.race([
      feito,
      new Promise<never>((_, recusa) => {
        relogio = setTimeout(() => recusa(new Error(`passou do prazo de ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(relogio);
  }
}

const base = (l: LeitorDaArea) => ({ area: l.area, proxima: null, falta: null, href: l.href, leu: [] as string[], incompleta: false });
export const semDado = (l: LeitorDaArea, falta: OQueFalta, href: string | null = l.href): LinhaDoQuadro => ({ ...base(l), situacao: 'sem', numero: falta.texto, falta, href });
export const naoLi = (l: LeitorDaArea, leu: string[] = []): LinhaDoQuadro => ({ ...base(l), situacao: 'nao_li', numero: NAO_LI, leu, incompleta: true });

/** A data mais perto, de hoje em diante; sem nenhuma com dia, a que a tela só diz por extenso. */
export function aMaisPerto(datas: readonly DataDaArea[], hoje: string): DataDaArea | null {
  const comDia = datas.filter((d) => d.dia !== null && d.dia >= hoje).sort((a, b) => (a.dia! < b.dia! ? -1 : a.dia! > b.dia! ? 1 : 0));
  return comDia[0] ?? datas.find((d) => d.dia === null) ?? null;
}

/** As partes lidas numa linha só. `falharam`: quantas não responderam. */
export function juntar(l: LeitorDaArea, partes: readonly Parte[], falharam: number, hoje: string): LinhaDoQuadro {
  const pede = partes.flatMap((p) => p.pede ?? []);
  const fatos = partes.flatMap((p) => p.fatos ?? []);
  const proxima = aMaisPerto(partes.flatMap((p) => p.datas ?? []), hoje);
  const leu = [...pede, ...fatos, ...se(falharam, UMA_PARTE_FALTOU)];
  if (pede.length) return { ...base(l), situacao: 'pede', numero: pede[0], proxima, leu, incompleta: falharam > 0 };
  if (falharam) return { ...naoLi(l, leu), proxima };
  const falta = partes.find((p) => p.falta)?.falta ?? (fatos.length ? null : l.vazio);
  if (falta) return { ...semDado(l, falta), proxima, leu };
  return { ...base(l), situacao: 'ok', numero: fatos[0], proxima, leu };
}

/** Lê uma área: só as fontes que a pessoa abre e que estão ligadas, uma depois da outra, dentro do prazo dela. Nunca recusa. */
export async function lerArea(
  l: LeitorDaArea, c: ContextoDoQuadro, pode: (chave: string) => boolean, falhou: (erro: unknown) => void, relogio: () => number = Date.now,
): Promise<LinhaDoQuadro> {
  const abre = l.fontes.filter((f) => c.presidente || (!f.soPresidente && (!f.chave || pode(f.chave))));
  if (l.fontes.length && !abre.length) return semDado(l, { texto: SEM_ACESSO, completar: null }, null);
  const ligadas = abre.filter((f) => f.ligada?.() ?? true);
  if (l.fontes.length && !ligadas.length) return semDado(l, { texto: c.presidente ? NAO_LIGADA : NADA_A_MOSTRAR, completar: null }, null);
  const fim = relogio() + PRAZO_DA_AREA_MS;
  const partes: Parte[] = [];
  let falharam = 0;
  for (const f of ligadas) {
    try {
      const resta = Math.min(PRAZO_DA_FONTE_MS, fim - relogio());
      if (resta <= 0) throw new Error('acabou o prazo da área');
      partes.push(await comPrazo(resta, () => f.ler(c)));
    } catch (e) {
      falharam++;
      falhou(e);
    }
  }
  return juntar(l, partes, falharam, c.hoje);
}
