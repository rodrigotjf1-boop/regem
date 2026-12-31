import { diaEscrito, mesEscrito } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { mesSeguinte } from '../campanhas-com-teto/teto.service';
import { naHoraDeAvisar } from './mister-avisos-saude';
import type { Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// O TETO DAS CAMPANHAS CHEGOU (CV-3; protótipo `mockups/regem-campanhas-e-vagas.html`). A regra pura: quem lê o teto é `mister-avisos-campanhas.leitura.ts`.
//
//  • Um tipo só, `campanhas_teto`, e só ao presidente: o teto é dele. Uma vez por teto e por mês; mudou o teto, o aviso fecha calado.
//  • A mensagem não leva o valor: ele está na tela.
//  • Não é obrigatório: liga e desliga em Mister › Avisos e relatórios.

export const TIPOS_DAS_CAMPANHAS = ['campanhas_teto'] as const;
export type TipoDasCampanhas = (typeof TIPOS_DAS_CAMPANHAS)[number];
export const ehAvisoDasCampanhas = (t: unknown): t is TipoDasCampanhas => (TIPOS_DAS_CAMPANHAS as readonly unknown[]).includes(t);
export const campanhasPodeIrA = (a: { tipo: string }, nivel: string | null | undefined): boolean => !ehAvisoDasCampanhas(a.tipo) || nivel === 'presidente';

export const ONDE_FICA_O_TETO = 'Delivery › Marketing › Propostas';

/** `mes`: o primeiro dia dele. `centavos`: o teto que chegou, só para a mesma mensagem não se repetir. */
export type TetoQueChegou = { tenantId: string; fuso: string | null; mes: string; centavos: number };

export function situacaoDoTeto(t: TetoQueChegou, vistos: readonly VistoDaEmpresa[], agora: Date): Situacao | null {
  const chave = `teto:${t.mes.slice(0, 7)}:${t.centavos}`;
  // De madrugada nada se abre: o que chegou à noite fala de manhã. O que já está aberto continua.
  if (!vistos.some((v) => v.tenantId === t.tenantId && v.aberto && v.chave === chave) && !naHoraDeAvisar(agora, t.fuso)) return null;
  return {
    tenantId: t.tenantId, unidadeId: null, tipo: 'campanhas_teto', chave, titulo: `O teto das campanhas de ${mesEscrito(t.mes.slice(0, 7))} chegou`,
    detalhe: `Nenhuma campanha nem mensagem automática sai até ${diaEscrito(mesSeguinte(t.mes))}. As propostas ficam guardadas.\n\nPara mandar mais este mês, mude o teto em ${ONDE_FICA_O_TETO}, com o PIN.`,
    dados: { marco: chave, soPresidente: true, semResolvido: true },
  };
}

/** O que acontece se ninguém responder, no "Para você". `null` = o aviso não é das campanhas. */
export const semRespostaDasCampanhas = (a: { tipo: string }): string | null => (ehAvisoDasCampanhas(a.tipo) ? 'nenhuma campanha nem automática sai até o dia 1º' : null);
