import { diaCurto } from '../../common/horario-da-data';
import { diasEntre } from '../../common/regras-escala';
import {
  CADASTRO_DO_CONTADOR, comMaiuscula, deFora, diaBr, diaComSemana, emReais, mesEscrito, noDia, nomes, plural, type OndeFica,
} from '../fiscal-conferencia/fiscal-conferencia.textos';

// AS PALAVRAS dos prazos das pessoas: a data como a pessoa lê, quanto falta e os caminhos do menu. As que já existiam vêm da conferência
// fiscal; ninguém monta a frase de novo (V74).

export { CADASTRO_DO_CONTADOR, comMaiuscula, deFora, diaBr, diaComSemana, diaCurto, emReais, mesEscrito, noDia, nomes, plural };

export const NOS_AVISOS_DO_MISTER: OndeFica = { texto: 'Mister › Avisos e relatórios', rota: '/mister?parte=avisos' };

export const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'] as const;

/** "Bruno", de "Bruno Nunes". */
export const primeiroNome = (nome: string): string => nome.trim().split(/\s+/)[0] ?? '';

/** "hoje", "amanhã", "em 12 dias", "há 3 dias", "em 5 meses". */
export function quantoFalta(dia: string, hoje: string): string {
  const n = diasEntre(hoje, dia);
  if (n < 0) return `há ${plural(-n, 'dia', 'dias')}`;
  if (n === 0) return 'hoje';
  if (n === 1) return 'amanhã';
  return n > 60 ? `em ${Math.round(n / 30.4)} meses` : `em ${plural(n, 'dia', 'dias')}`;
}

/** "1º de março". */
export const diaDoAno = (dia: number, mes: number): string =>
  `${dia === 1 ? '1º' : dia} de ${mesEscrito(`2026-${String(mes).padStart(2, '0')}-01`)}`;

/** Onde cada coisa se resolve, como o menu escreve (`components/app-shell/shell.tsx`), e a rota. */
export const ONDE = {
  escala: { texto: 'Escalas', rota: '/escala' },
  desligamento: { texto: 'Pessoas › Gerenciamento de ponto › Registrar desligamento', rota: '/pessoas' },
  colaboradores: { texto: 'Cadastros › Colaboradores', rota: '/cadastros' },
  contratacao: { texto: 'Pessoas › Contratação', rota: '/contratacao' },
  pisos: { texto: 'Pessoas › Contratação › Ajustes', rota: '/contratacao?parte=ajustes' },
  vencimentos: { texto: 'Vencimentos', rota: '/vencimentos' },
  prazos: { texto: 'Pessoas › Prazos e sindicato', rota: '/prazos-pessoas' },
} as const;
