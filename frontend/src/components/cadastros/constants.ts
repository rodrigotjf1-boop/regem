// Constantes + tipos da tela de Cadastros (extraídos de app/cadastros/page.tsx).

import { DATA_FIM_44H } from '@/lib/regras-escala';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Lists = {
  unidades: any[];
  setores: any[];
  funcoes: any[];
  colaboradores: any[];
  turnos: any[];
  etiquetas: any[];
  janelasPico: any[];
  fornecedores: any[];
  diasEspeciais: any[];
};

export const CATEGORIAS = [
  { value: 'execucao', label: 'Execução' },
  { value: 'supervisao', label: 'Supervisão' },
  { value: 'gerente', label: 'Gerente' },
  { value: 'presidente', label: 'Presidente' },
];

// O vínculo do cadastro (frente 2 da contratação, mig 582; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Admissão", linhas 2331–2341). "Diarista" sai do cadastro novo: só aparece na edição de quem já é (`vinculosDaLinha`). O
// servidor confere de novo (criar com diarista → 400; CLT → intermitente → 409, CI-2): a tela mostra o texto dele.
export const VINCULOS = [
  { value: 'clt', label: 'CLT' },
  { value: 'intermitente', label: 'Intermitente (não serve para quem já é CLT)' },
  { value: 'horista', label: 'Horista' },
  // Frente 5 da contratação (mig 593): o entregador que escolhe os pedidos. O servidor recusa o MEI em outra função.
  { value: 'mei', label: 'MEI (prestador, só entregador)' },
  { value: 'pj', label: 'Prestador de serviço' },
  { value: 'autonomo', label: 'Autônomo' },
];

/** As opções na edição: as de sempre e, para quem já está como diarista, o "Diarista" (fica como está). */
export function vinculosDaLinha(row: Record<string, unknown>) {
  return row.vinculo === 'diarista' ? [...VINCULOS, { value: 'diarista', label: 'Diarista' }] : VINCULOS;
}

export const AJUDA_DO_VINCULO = [
  {
    texto:
      '"Diarista" sai do cadastro novo: para a contabilidade da loja, a empresa não pode contratar diarista. Quem já está como diarista fica como está.',
  },
  {
    titulo: 'Quem já é registrado não vira intermitente (CI-2)',
    texto:
      'Mudar o contrato pede o acordo do empregado e não pode prejudicar ele (CLT, art. 468); a contabilidade da loja diz o mesmo. O caminho ao contrário existe: o intermitente passa a CLT por termo aditivo, no mesmo contrato (CI-9).',
  },
];

// Tipo de escala/jornada do colaborador (regras CLT na montagem da escala). 6x1 e 5x1 ficam na lista para o
// cadastro antigo aparecer como está, com a data em que deixam de valer: a partir de 16/12/2026 são 2 folgas
// por semana (Emenda Constitucional 141/2026) e a escala não os gera mais (lib/regras-escala.ts).
export const JORNADAS = [
  { value: 'outro', label: 'Outro / não definido' },
  { value: '5x2', label: '5x2 (5 dias, 2 folgas)' },
  { value: '6x1', label: `6x1 (6 dias, 1 folga) — só até ${DATA_FIM_44H}` },
  { value: '5x1', label: `5x1 (5 dias, 1 folga) — só até ${DATA_FIM_44H}` },
  { value: '12x36', label: '12x36 (12h, folga 36h)' },
  { value: '4x3', label: '4x3 (4 dias, 3 folgas)' },
  { value: 'horista', label: 'Horista' },
];

export const DIAS_SEMANA = [
  { value: '', label: 'Todos os dias' },
  { value: '0', label: 'Domingo' },
  { value: '1', label: 'Segunda' },
  { value: '2', label: 'Terça' },
  { value: '3', label: 'Quarta' },
  { value: '4', label: 'Quinta' },
  { value: '5', label: 'Sexta' },
  { value: '6', label: 'Sábado' },
];

export const DIA_ABREV: Record<string, string> = {
  '0': 'dom',
  '1': 'seg',
  '2': 'ter',
  '3': 'qua',
  '4': 'qui',
  '5': 'sex',
  '6': 'sáb',
};

// Metadados visuais por seção (passo na ordem de dependência + ícone + dica de vazio).
export const META: Record<string, { step: number; icon: string; nudge?: string }> = {
  unidade: { step: 1, icon: '🏪' },
  setor: { step: 2, icon: '🧩' },
  funcao: { step: 3, icon: '🎯' },
  colaborador: { step: 4, icon: '👥' },
  turno: { step: 5, icon: '🕐' },
  pico: {
    step: 6,
    icon: '🔥',
    nudge:
      'Cadastre os horários de pico (ex.: almoço 11:30–14:30) para o KDS disparar alertas e a escala de limpeza sugerir as janelas certas.',
  },
  fornecedor: {
    step: 7,
    icon: '📦',
    nudge:
      'Com fornecedores cadastrados, cada recebimento alimenta o histórico de preços e o índice de faltas automaticamente.',
  },
  etiqueta: { step: 8, icon: '🏷️' },
};
