import { DIAS_DO_RETORNO } from '../ponto/afastamento';
import type { Fonte } from '../prazos-pessoas/regras-dos-prazos';

// AS REGRAS DA SAÚDE E SEGURANÇA DO TRABALHO (protótipo `mockups/regem-saude-e-seguranca.html`, "O que a lei pede"): cada número, a norma
// e o item de onde ele vem e o dia em que o texto foi lido. Quem calcula usa os números daqui, e quem mostra usa as frases e as fontes
// daqui: a conta e o que está escrito ao lado dela não se separam (V74).
//
// Aqui só tem DATA. O motivo de um afastamento, o resultado de um exame, remédio, gravidez e deficiência não têm nome, coluna nem campo
// nesta área: `so-datas.spec.ts` confere os textos, as colunas e os corpos.

const NORMAS =
  'https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente';
const VIGENTES = `${NORMAS}/normas-regulamentadora/normas-regulamentadoras-vigentes`;
/** O dia em que o texto de cada norma foi aberto e os itens abaixo, conferidos palavra por palavra. */
const LIDAS = '2026-12-27';
const NR_7 = `${VIGENTES}/nr-07-atualizada-2022-1.pdf`;

export const FONTES = {
  exameDeEntrada: { nome: 'NR-7, item 7.5.8, I', url: NR_7, lidaEm: LIDAS },
  exameDeRotina: { nome: 'NR-7, item 7.5.8, II', url: NR_7, lidaEm: LIDAS },
  exameDaVolta: { nome: 'NR-7, item 7.5.9', url: NR_7, lidaEm: LIDAS },
  exameDeMudanca: { nome: 'NR-7, item 7.5.10', url: NR_7, lidaEm: LIDAS },
  exameDeSaida: { nome: 'NR-7, item 7.5.11', url: NR_7, lidaEm: LIDAS },
  equipamento: { nome: 'NR-6, itens 6.4.1 e 6.5.1', url: `${VIGENTES}/nr-06-atualizada-2025-ii.pdf`, lidaEm: LIDAS },
  maquinas: { nome: 'NR-12, item 12.16 e Anexo VII', url: `${VIGENTES}/nr-12-atualizada-2025.pdf`, lidaEm: LIDAS },
  fogo: { nome: 'NR-23, item 23.3.2', url: `${NORMAS}/arquivos/normas-regulamentadoras/nr-23-atualizada-2022.pdf`, lidaEm: LIDAS },
} as const satisfies Record<string, Fonte>;
export type ChaveDaFonte = keyof typeof FONTES;

// ─── O exame ─────────────────────────────────────────────────────────────────

/** Os números dos exames. É a única tabela deles: a tela, o aviso e a conta da Escala leem daqui. */
export const EXAME = {
  /** Quem tem risco no programa de riscos: todo ano, ou em menos tempo, se o médico disser (NR-7, 7.5.8, II, "a"). */
  mesesComRisco: 12,
  /** Os demais: a cada 2 anos (NR-7, 7.5.8, II, "b"). */
  mesesSemRisco: 24,
  /** Fora tantos dias ou mais, o exame é antes da volta (NR-7, 7.5.9). O número mora no ponto, que já o dizia ao anotar o afastamento. */
  diasForaQuePedemOExame: DIAS_DO_RETORNO,
  /** O de saída: até tantos dias do fim do contrato (NR-7, 7.5.11). */
  diasParaODeSaida: 10,
  /** O de saída é dispensado quando o último tem menos de tantos dias, nos graus de risco 1 e 2: o restaurante é 2 (NR-7, 7.5.11; NR-4, Quadro I). */
  diasQueDispensamODeSaida: 135,
} as const;

/** De onde sai cada número da tabela. Número novo sem a fonte não compila. */
export const FONTE_DO_NUMERO: Record<keyof typeof EXAME, ChaveDaFonte> = {
  mesesComRisco: 'exameDeRotina', mesesSemRisco: 'exameDeRotina', diasForaQuePedemOExame: 'exameDaVolta', diasParaODeSaida: 'exameDeSaida', diasQueDispensamODeSaida: 'exameDeSaida',
};

/** De quanto em quanto tempo um grupo pode pedir: nunca mais que os 2 anos da norma. */
export const MESES_DO_EXAME = { menor: 1, maior: EXAME.mesesSemRisco } as const;

export const TIPOS_DE_EXAME = ['entrada', 'rotina', 'volta', 'mudanca', 'saida'] as const;
export type TipoDeExame = (typeof TIPOS_DE_EXAME)[number];
export const NOME_DO_EXAME: Record<TipoDeExame, string> = {
  entrada: 'de entrada', rotina: 'de rotina', volta: 'da volta', mudanca: 'de mudança de função', saida: 'de saída',
};

// ─── Os treinos ──────────────────────────────────────────────────────────────

/** O extintor é de todos (NR-23, 23.3.2). As máquinas são as três que a norma nomeia para bar e restaurante (NR-12, Anexo VII). */
export const TREINOS = ['extintor', 'moedor', 'serra_fita', 'amaciador'] as const;
export type Treino = (typeof TREINOS)[number];
export const MAQUINAS = ['moedor', 'serra_fita', 'amaciador'] as const satisfies readonly Treino[];
export const ehMaquina = (t: Treino): boolean => t !== 'extintor';

interface Palavras {
  /** O nome inteiro: "Moedor de carne". */
  nome: string;
  /** No meio de uma lista: "moedor". */
  curto: string;
  /** "o moedor", "a serra fita". */
  comArtigo: string;
  /** "do moedor", "da serra fita". */
  de: string;
}
export const PALAVRAS_DO_TREINO: Record<Treino, Palavras> = {
  extintor: { nome: 'Extintor e saída', curto: 'extintor', comArtigo: 'o extintor', de: 'do extintor' },
  moedor: { nome: 'Moedor de carne', curto: 'moedor', comArtigo: 'o moedor', de: 'do moedor' },
  serra_fita: { nome: 'Serra fita', curto: 'serra fita', comArtigo: 'a serra fita', de: 'da serra fita' },
  amaciador: { nome: 'Amaciador de bife', curto: 'amaciador', comArtigo: 'o amaciador', de: 'do amaciador' },
};

/**
 * O texto do treino do extintor que a pessoa lê no celular, por versão. O que ela leu fica guardado pelo número: mudar as palavras é pôr uma
 * versão nova embaixo, nunca mexer numa que alguém já leu.
 */
export const LICOES: Record<number, readonly string[]> = {
  1: ['Onde ficam os extintores e qual serve para o quê.', 'Por onde sair, e onde a equipe se encontra.', 'Nunca apagar fogo de óleo com água.'],
};
export const LICAO_DE_HOJE = Math.max(...Object.keys(LICOES).map(Number));

// ─── O que cada função pede ──────────────────────────────────────────────────

export const GRUPOS = ['cozinha', 'limpeza', 'moto', 'salao'] as const;
export type Grupo = (typeof GRUPOS)[number];
export const ehGrupo = (v: unknown): v is Grupo => typeof v === 'string' && (GRUPOS as readonly string[]).includes(v);

/** De onde veio o prazo: do programa de riscos da loja ou, sem ele, do caminho mais seguro da norma (SST-5). */
export type OrigemDoPrazo = 'programa' | 'seguro';

export interface OQueOGrupoPede {
  nome: string;
  /** De quantos em quantos meses é o exame de rotina. */
  meses: number;
  origem: OrigemDoPrazo;
  treinos: readonly Treino[];
  /** O equipamento de proteção, na ordem em que aparece. */
  equipamento: readonly string[];
}

/** Como nasce, antes de alguém dizer o que o programa de riscos da loja pede. O moedor é de quem corta ou mói carne: a loja marca. */
export const DE_FABRICA: Record<Grupo, OQueOGrupoPede> = {
  cozinha: {
    nome: 'Cozinha e chapa', meses: EXAME.mesesComRisco, origem: 'seguro', treinos: ['extintor'], equipamento: ['Luva térmica', 'Avental', 'Bota antiderrapante'],
  },
  limpeza: {
    nome: 'Limpeza', meses: EXAME.mesesComRisco, origem: 'seguro', treinos: ['extintor'], equipamento: ['Luva de borracha', 'Óculos', 'Bota antiderrapante'],
  },
  moto: {
    nome: 'Entregador de moto', meses: EXAME.mesesComRisco, origem: 'seguro', treinos: ['extintor'], equipamento: ['Capacete', 'Jaqueta com proteção', 'Bota'],
  },
  salao: { nome: 'Caixa e salão', meses: EXAME.mesesSemRisco, origem: 'seguro', treinos: ['extintor'], equipamento: ['Sapato antiderrapante'] },
};

/** O equipamento de proteção que só alguns usam: quem corta ou mói carne, quem entra na câmara fria. Grupo nenhum o pede de todos. */
export const PECAS_DE_ALGUNS = ['Luva de aço', 'Casaco da câmara fria', 'Calça da câmara fria', 'Bota da câmara fria', 'Mangote térmico', 'Protetor de ouvido'] as const;

/** Por que uma peça é trocada. É uma lista fechada: texto livre aqui viraria o relato de um acidente ou de um problema de saúde. */
export const MOTIVOS_DA_TROCA = { furou: 'Furou', rasgou: 'Rasgou', quebrou: 'Quebrou', gastou: 'Gastou', perdeu: 'Perdeu', tamanho: 'O tamanho não serviu' } as const;
export type MotivoDaTroca = keyof typeof MOTIVOS_DA_TROCA;

// ─── Os ajustes da empresa ───────────────────────────────────────────────────

/** Quantos dias antes o Mister lembra. O maior é também quando a pessoa passa a "Vence logo". */
export const AVISOS = { '45_15_3': [45, 15, 3], '30_7': [30, 7], '15': [15] } as const satisfies Record<string, readonly number[]>;
export type AvisarAntes = keyof typeof AVISOS;

/** O exame de rotina: o que o grupo pede, ou todo ano para todos. */
export type PrazoDosExames = 'programa' | 'anual';
/** O treino da máquina: a norma pede antes de usar e quando a máquina muda (NR-12, 12.16.3 e 12.16.8). O prazo é escolha da loja. */
export type PrazoDasMaquinas = 'anual' | 'dois_anos' | 'quando_mudar';
export const MESES_DAS_MAQUINAS: Record<PrazoDasMaquinas, number | null> = { anual: 12, dois_anos: 24, quando_mudar: null };

export interface AjusteDasContas {
  avisar: AvisarAntes;
  exames: PrazoDosExames;
  maquinas: PrazoDasMaquinas;
}
export const AJUSTE_DE_FABRICA: AjusteDasContas = { avisar: '45_15_3', exames: 'programa', maquinas: 'anual' };

/** Como a pessoa confirma o que recebeu e o treino que fez: no celular dela, ou no papel que ela assinou, com a foto. */
export type ComoConfirma = 'celular' | 'papel';
/** Por quantos anos, depois da saída da pessoa, as datas dela ficam guardadas. */
export const ANOS_GUARDADOS = [2, 5, 20] as const;
export type AnosGuardados = (typeof ANOS_GUARDADOS)[number];

export interface AjustesDaSaude extends AjusteDasContas {
  /** O aviso pelo Mister. Nasce desligado: sem as datas preenchidas, ele só faria barulho. */
  lembrar: boolean;
  confirma: ComoConfirma;
  guardarAnos: AnosGuardados;
}
/** Os mesmos `default` da mig 632. */
export const AJUSTES_DE_FABRICA: AjustesDaSaude = { ...AJUSTE_DE_FABRICA, lembrar: false, confirma: 'celular', guardarAnos: 5 };

/** A quantos dias do vencimento a pessoa passa a "Vence logo". */
export const diasDeAviso = (a: AvisarAntes): number => AVISOS[a][0];

/** "todo ano", "a cada 2 anos", "a cada 6 meses". */
export function deQuantoEmQuanto(meses: number): string {
  if (meses === 12) return 'todo ano';
  if (meses % 12 === 0) return `a cada ${meses / 12} anos`;
  return meses === 1 ? 'todo mês' : `a cada ${meses} meses`;
}
/** De onde veio o prazo de um grupo, como a tela escreve ao lado dele. */
export const DE_ONDE_VEIO: Record<OrigemDoPrazo, string> = {
  programa: 'do programa de riscos',
  seguro: 'o caminho mais seguro, sem o programa',
};

// ─── "O que a lei pede", como a tela mostra ──────────────────────────────────

export interface RegraDaSaude {
  assunto: string;
  regra: string;
  fonte: ChaveDaFonte;
}
export const REGRAS: readonly RegraDaSaude[] = [
  { assunto: 'Exame de entrada', regra: 'Antes do primeiro dia.', fonte: 'exameDeEntrada' },
  {
    assunto: 'Exame de rotina', fonte: 'exameDeRotina',
    regra: `${comecaCom(deQuantoEmQuanto(EXAME.mesesComRisco))} para quem tem risco no programa de riscos. ${comecaCom(deQuantoEmQuanto(EXAME.mesesSemRisco))} para os demais.`,
  },
  { assunto: 'Exame da volta', regra: `Antes de voltar ao posto, para quem ficou ${EXAME.diasForaQuePedemOExame} dias ou mais fora.`, fonte: 'exameDaVolta' },
  { assunto: 'Exame de mudança', regra: 'Antes de ir para uma função com outro risco.', fonte: 'exameDeMudanca' },
  {
    assunto: 'Exame de saída', fonte: 'exameDeSaida',
    regra: `Até ${EXAME.diasParaODeSaida} dias da saída. Dispensado se o último tem menos de ${EXAME.diasQueDispensamODeSaida} dias.`,
  },
  { assunto: 'Extintor e saída', regra: 'Todos sabem usar o extintor e por onde sair.', fonte: 'fogo' },
  { assunto: 'Moedor, serra fita e amaciador', regra: 'Treino com registro antes de usar, e de novo quando a máquina muda.', fonte: 'maquinas' },
  { assunto: 'Equipamento de proteção', regra: 'De graça, com o certificado (CA), e com a entrega registrada.', fonte: 'equipamento' },
];
function comecaCom(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
