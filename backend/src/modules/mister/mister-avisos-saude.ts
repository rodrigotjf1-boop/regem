import { diasEntre } from '../../common/regras-escala';
import { naLoja } from '../dados-da-loja/dados.frases';
import type { AvisoDaSaude } from '../saude-trabalho/avisos-da-saude';
import type { Situacao } from './mister-avisos.regras';

// O AVISO DA SAÚDE E SEGURANÇA (SS1; protótipo `mockups/regem-saude-e-seguranca.html`, Ajustes). As regras puras de como ele entra na volta
// dos avisos: quem lê o banco é o `mister-avisos-saude.leitura.ts`, e o que avisar, com o texto, é o `saude-trabalho/avisos-da-saude.ts`.
//
//  • Um por pessoa e por data, ao gerente da loja e ao presidente, das 9h às 20h da loja; de novo em cada marca do ajuste "Avisar antes de o
//    exame vencer". Só a marca mais perto da data do que a última mensagem manda outra: mudar o ajuste com o aviso aberto não repete.
//  • Com o horário pedido à clínica, em tempo, ele fica quieto até o dia passar.
//  • Fecha calado, quando a data nova é anotada. Desfeita em poucos dias, reabre sem outra mensagem (`semResolvido`).
//
// Nasce desligado, em Configurações › Saúde e segurança. O texto nunca diz o porquê do exame, e nunca é escrito pela IA.

export const AVISOS_DA_SAUDE = ['saude_lembrete'] as const;
export type TipoDaSaude = (typeof AVISOS_DA_SAUDE)[number];
export const ehAvisoDaSaude = (t: unknown): t is TipoDaSaude => (AVISOS_DA_SAUDE as readonly unknown[]).includes(t);

const DAS = '09:00';
const ATE_AS = '20:00';
/** De noite ninguém precisa saber que um exame vence: o aviso espera a manhã da loja. */
export function naHoraDeAvisar(agora: Date, fuso: string | null): boolean {
  const { hora } = naLoja(agora, fuso);
  return hora >= DAS && hora < ATE_AS;
}

/** O que está aberto agora, com a marca que a última mensagem levou e quantos dias faltavam nela. */
export type AvisoAbertoDaSaude = Pick<Situacao, 'dados'>;

/** A situação deste aviso agora. Nula: ele é novo, e espera a hora ou o dia da clínica. */
export function situacaoDaSaude(tenantId: string, a: AvisoDaSaude, aberto: AvisoAbertoDaSaude | undefined, agora: Date): Situacao | null {
  const quieto = a.esperaAClinica || !naHoraDeAvisar(agora, a.fuso);
  if (!aberto && quieto) return null;
  const foi = aberto?.dados as { marco?: string; faltavam?: number } | undefined;
  const anda = foi?.marco === undefined || (!quieto && Number(a.marco) < Number(foi.faltavam));
  const faltavam = anda ? diasEntre(naLoja(agora, a.fuso).dia, a.dia) : foi.faltavam;
  return {
    tenantId, unidadeId: a.unidadeId, tipo: 'saude_lembrete', chave: a.chave, titulo: a.titulo, detalhe: a.detalhe,
    dados: { marco: anda ? a.marco : foi.marco, pessoaId: a.pessoa, ...(a.marco === 'trocar' ? {} : { dia: a.dia, faltavam }), semResolvido: true, ...(a.soPresidente ? { soPresidente: true } : {}) },
  };
}

type AvisoGravado = { tipo: string; dados?: any };

/** Este aviso pode ir a esta pessoa? O exame de quem é gerente só o presidente vê. A mesma régua na entrega, no toque e no "Para você". */
export const saudePodeIrA = (a: AvisoGravado, nivel: string | null | undefined): boolean => !ehAvisoDaSaude(a.tipo) || a.dados?.soPresidente !== true || nivel === 'presidente';

/** Até quando faz diferença responder. A peça para trocar não tem prazo. */
export const prazoDoAvisoDaSaude = (a: AvisoGravado): string | null => (typeof a.dados?.dia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.dados.dia) ? a.dados.dia : null);

/** O que acontece se ninguém responder. Nulo: o aviso não é daqui. */
export function semRespostaNaSaude(a: AvisoGravado): string | null {
  if (!ehAvisoDaSaude(a.tipo)) return null;
  return `nada é marcado sozinho, e o aviso continua aberto até ${prazoDoAvisoDaSaude(a) ? 'a data nova' : 'a entrega nova'} ser anotada`;
}
