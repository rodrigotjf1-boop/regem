import { diaEscrito, mesEscrito } from '../agenda-obrigacoes/datas-das-obrigacoes';
import type { NoAviso } from '../campanhas-com-teto/campanhas-na-conversa';
import type { PropostaQueEspera, VerbaQueAcaba } from '../campanhas-com-teto/campanhas-para-avisar.service';
import { mesSeguinte } from '../campanhas-com-teto/teto.service';
import { naHoraDeAvisar } from './mister-avisos-saude';
import type { Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// OS AVISOS DAS CAMPANHAS (CV1 e CV5; protótipo `mockups/regem-campanhas-e-vagas.html`). Regras puras: quem lê é `mister-avisos-campanhas.leitura.ts`.
//
//  • `campanhas_teto`: o teto do mês chegou (CV-3). Uma vez por teto e por mês; mudou o teto, o aviso fecha calado. A mensagem não leva o valor.
//  • `campanha_proposta`: a proposta que espera, com quanto custa e o que digitar. Uma vez por proposta; fecha calada quando alguém decide ou a hora passa.
//  • `anuncio_verba`: a verba do anúncio pago acaba antes do dia marcado. Uma vez por anúncio. Quem muda é a pessoa, no Liame.
//  • Os três são só do presidente: o teto, o custo e a sobra são dele. Nenhum é obrigatório: se um dia o do teto virar obrigatório, é com o sim do dono, em
//    `mister-travas.ts`.

export const TIPOS_DAS_CAMPANHAS = ['campanhas_teto', 'campanha_proposta', 'anuncio_verba'] as const;
export type TipoDasCampanhas = (typeof TIPOS_DAS_CAMPANHAS)[number];
export const ehAvisoDasCampanhas = (t: unknown): t is TipoDasCampanhas => (TIPOS_DAS_CAMPANHAS as readonly unknown[]).includes(t);
export const campanhasPodeIrA = (a: { tipo: string }, nivel: string | null | undefined): boolean => !ehAvisoDasCampanhas(a.tipo) || nivel === 'presidente';

export const ONDE_FICA_O_TETO = 'Delivery › Marketing › Propostas';

const SO_DELE = { soPresidente: true, semResolvido: true } as const;
const DIA_MS = 86_400_000;

/** O mesmo aviso, se ele já foi dado: o aberto, senão o mais novo dos fechados. */
export function oQueJaDei(vistos: readonly VistoDaEmpresa[], tenantId: string, tipo: TipoDasCampanhas, chave: string): VistoDaEmpresa | undefined {
  const dele = vistos.filter((v) => v.tenantId === tenantId && v.tipo === tipo && v.chave === chave);
  return dele.find((v) => v.aberto) ?? dele.sort((a, b) => b.abertoEm.localeCompare(a.abertoEm))[0];
}
/** Um aviso novo pode sair agora? De madrugada, não; e o que já fechou há mais de `reabreDias` não se conta de novo. O que fechou há pouco volta calado. */
export const podeAbrir = (antes: VistoDaEmpresa | undefined, fuso: string | null, agora: Date, reabreDias: number): boolean =>
  naHoraDeAvisar(agora, fuso) && (!antes || agora.getTime() - Date.parse(antes.abertoEm) < reabreDias * DIA_MS);

/** `mes`: o primeiro dia dele. `centavos`: o teto que chegou, só para a mesma mensagem não se repetir. */
export type TetoQueChegou = { tenantId: string; fuso: string | null; mes: string; centavos: number };

export function situacaoDoTeto(t: TetoQueChegou, vistos: readonly VistoDaEmpresa[], agora: Date): Situacao | null {
  const chave = `teto:${t.mes.slice(0, 7)}:${t.centavos}`;
  // De madrugada nada se abre: o que chegou à noite fala de manhã. O que já está aberto continua.
  if (!vistos.some((v) => v.tenantId === t.tenantId && v.aberto && v.chave === chave) && !naHoraDeAvisar(agora, t.fuso)) return null;
  return {
    tenantId: t.tenantId, unidadeId: null, tipo: 'campanhas_teto', chave, titulo: `O teto das campanhas de ${mesEscrito(t.mes.slice(0, 7))} chegou`,
    detalhe: `Nenhuma campanha nem mensagem automática sai até ${diaEscrito(mesSeguinte(t.mes))}. As propostas ficam guardadas.\n\nPara mandar mais este mês, mude o teto em ${ONDE_FICA_O_TETO}, com o PIN.`,
    dados: { marco: chave, ...SO_DELE },
  };
}

export const chaveDaProposta = (id: string): string => `proposta:${id}`;
export const situacaoDaProposta = (p: PropostaQueEspera, diz: NoAviso): Situacao => ({
  tenantId: p.tenantId, unidadeId: p.lojaId, tipo: 'campanha_proposta', chave: chaveDaProposta(p.id), ...diz,
  dados: { marco: chaveDaProposta(p.id), propostaId: p.id, numero: p.numero, versao: p.versao, dia: p.dia, ...SO_DELE },
});

export function situacaoDaVerba(v: VerbaQueAcaba, vistos: readonly VistoDaEmpresa[], agora: Date, reabreDias: number): Situacao | null {
  const chave = `verba:${v.chave}`;
  const antes = oQueJaDei(vistos, v.tenantId, 'anuncio_verba', chave);
  if (!antes?.aberto && !podeAbrir(antes, v.fuso, agora, reabreDias)) return null;
  return {
    tenantId: v.tenantId, unidadeId: v.lojaId, tipo: 'anuncio_verba', chave, titulo: v.titulo, detalhe: v.detalhe,
    dados: { marco: chave, dia: v.dia, ...(v.link ? { link: v.link } : {}), ...SO_DELE },
  };
}

// ─── em Mister › Para você ─────────────────────────────────────────────────

const SEM_RESPOSTA: Readonly<Record<TipoDasCampanhas, string>> = {
  campanhas_teto: 'nenhuma campanha nem automática sai até o dia 1º',
  campanha_proposta: 'ela não sai, e deixa a lista quando a hora passar',
  anuncio_verba: 'o anúncio para quando a verba acabar',
};
/** O que acontece se ninguém responder. `null` = o aviso não é das campanhas. */
export const semRespostaDasCampanhas = (a: { tipo: string }): string | null => (ehAvisoDasCampanhas(a.tipo) ? SEM_RESPOSTA[a.tipo] : null);
/** O dia em que a campanha sai, ou em que a verba acaba. */
export const prazoDasCampanhas = (a: { tipo: string; dados?: any }): unknown => (ehAvisoDasCampanhas(a.tipo) ? a.dados?.dia : null);
