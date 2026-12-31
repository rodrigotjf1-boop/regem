import { quandoFoi } from '../dados-da-loja/dados.frases';
import { MESES } from '../vencimento-regras/vencimento-regras';
import type { EventoLido } from './contratos.comum';
import { diaBr, mesNaFrase, plural } from './contratos.textos';
import { NOME_DO_RECADO, type QualRecado } from './recados.textos';

// O QUE ACONTECEU com um contrato, em frase. A história guarda escolha fechada, número e dia: o valor em reais e o texto do recado não estão nela.
// Puro.

export interface NaHistoria {
  quando: string;
  quem: string | null;
  frase: string;
}

export const NOME_DA_DATA = { fim: 'o fim do contrato', comeco: 'o começo do contrato', mes_reajuste: 'o mês do reajuste' } as const;
export type QualData = keyof typeof NOME_DA_DATA;

export const mesDoAno = (mes: number): string => MESES[mes - 1] ?? '';

function fraseDe(e: EventoLido, hoje: string): string {
  const d = e.detalhe;
  const dia = (v: unknown): string => diaBr(String(v));
  switch (e.acao) {
    case 'guardou':
      return d.papel ? 'Guardou o papel' : 'Guardou o contrato';
    case 'mudou':
      return 'Mudou os dados';
    case 'conferiu':
      return `Conferiu a data com o papel: ${dia(d.dia)}`;
    case 'corrigiu_data':
      return `Corrigiu ${NOME_DA_DATA[d.qual as QualData] ?? 'uma data'} para ${d.dia ? dia(d.dia) : mesDoAno(Number(d.mes))}`;
    case 'anotou_boleto':
      return `Conferiu o boleto de ${mesNaFrase(String(d.mes), hoje)}`;
    case 'desfez_boleto':
      return `Tirou a conta do boleto de ${mesNaFrase(String(d.mes), hoje)}`;
    case 'fez_conta':
      return 'Fez a conta de um mês';
    case 'anotou_queda':
      return `Anotou a queda de ${dia(d.dia)}, das ${d.das} às ${d.ate}`;
    case 'tirou_queda':
      return `Tirou a queda de ${dia(d.dia)}, das ${d.das} às ${d.ate}`;
    case 'certificado':
      return `Anotou o certificado, que vale até ${dia(d.dia)}`;
    case 'lembrete':
      return d.dia ? `Pediu para lembrar em ${dia(d.dia)}` : 'Tirou o lembrete';
    case 'mandou_recado':
      return `Mandou: ${NOME_DO_RECADO[d.qual as QualRecado] ?? 'um recado'}`;
    case 'mandou_pasta':
      return `Mandou a pasta ao advogado, com ${plural(Number(d.papeis), 'papel', 'papéis')}`;
    case 'baixou_pasta':
      return `Baixou a pasta, com ${plural(Number(d.papeis), 'papel', 'papéis')}`;
    case 'encerrou':
      return 'Disse que acabou para a loja';
    default:
      return 'Disse que voltou a valer';
  }
}

/** Do mais novo para o mais antigo, no relógio da loja. */
export const historiaEscrita = (L: readonly EventoLido[], fuso: string | null, hoje: string): NaHistoria[] =>
  L.map((e) => ({ quando: quandoFoi(e.em, fuso, hoje), quem: e.quem, frase: fraseDe(e, hoje) }));
