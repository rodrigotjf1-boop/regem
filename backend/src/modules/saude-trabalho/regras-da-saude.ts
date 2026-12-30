import { DIAS_DA_EMPRESA, DIAS_DO_RETORNO } from '../ponto/afastamento';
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
/** O mesmo, para o que é da loja e do acidente (fases SS2 e SS3). */
const LIDAS_DEPOIS = '2026-12-29';
const ARQUIVOS = `${NORMAS}/arquivos/normas-regulamentadoras`;
const NR_7 = `${VIGENTES}/nr-07-atualizada-2022-1.pdf`;
const NR_1 = `${VIGENTES}/nr-01-atualizada-2025-i.pdf`;
const NR_5 = `${ARQUIVOS}/nr-05-atualizada-2022.pdf`;
const NR_24 = `${ARQUIVOS}/nr-24-atualizada-2022.pdf`;
const CLT = 'https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm';
const PREVIDENCIA = 'https://www.planalto.gov.br/ccivil_03/leis/l8213cons.htm';

export const FONTES = {
  exameDeEntrada: { nome: 'NR-7, item 7.5.8, I', url: NR_7, lidaEm: LIDAS },
  exameDeRotina: { nome: 'NR-7, item 7.5.8, II', url: NR_7, lidaEm: LIDAS },
  exameDaVolta: { nome: 'NR-7, item 7.5.9', url: NR_7, lidaEm: LIDAS },
  exameDeMudanca: { nome: 'NR-7, item 7.5.10', url: NR_7, lidaEm: LIDAS },
  exameDeSaida: { nome: 'NR-7, item 7.5.11', url: NR_7, lidaEm: LIDAS },
  equipamento: { nome: 'NR-6, itens 6.4.1 e 6.5.1', url: `${VIGENTES}/nr-06-atualizada-2025-ii.pdf`, lidaEm: LIDAS },
  maquinas: { nome: 'NR-12, item 12.16 e Anexo VII', url: `${VIGENTES}/nr-12-atualizada-2025.pdf`, lidaEm: LIDAS },
  fogo: { nome: 'NR-23, item 23.3.2', url: `${NORMAS}/arquivos/normas-regulamentadoras/nr-23-atualizada-2022.pdf`, lidaEm: LIDAS },
  // A loja.
  programa: { nome: 'NR-1, item 1.5.4.4.6', url: NR_1, lidaEm: LIDAS_DEPOIS },
  saudeMental: { nome: 'NR-1, item 1.5.3.1.4', url: NR_1, lidaEm: LIDAS_DEPOIS },
  nomeacao: { nome: 'NR-5, itens 5.4.13 e 5.4.14', url: NR_5, lidaEm: LIDAS_DEPOIS },
  treinoDaPrevencao: { nome: 'NR-5, itens 5.7.3 e 5.7.4', url: NR_5, lidaEm: LIDAS_DEPOIS },
  comissao: { nome: 'NR-5, Quadro I', url: NR_5, lidaEm: LIDAS_DEPOIS },
  banheiro: { nome: 'NR-24, item 24.2.2', url: NR_24, lidaEm: LIDAS_DEPOIS },
  vestiario: { nome: 'NR-24, itens 24.4.1 e 24.5.1', url: NR_24, lidaEm: LIDAS_DEPOIS },
  saidaLivre: { nome: 'NR-23, itens 23.3.4.1 e 23.3.5', url: `${ARQUIVOS}/nr-23-atualizada-2022.pdf`, lidaEm: LIDAS_DEPOIS },
  camaraFria: { nome: 'CLT, art. 253', url: CLT, lidaEm: LIDAS_DEPOIS },
  moto: { nome: 'CLT, art. 193, e NR-16, Anexo V', url: CLT, lidaEm: LIDAS_DEPOIS },
  pressa: { nome: 'Lei 12.436/2011, art. 1º', url: 'https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2011/lei/l12436.htm', lidaEm: LIDAS_DEPOIS },
  vacina: { nome: 'CLT, arts. 169-A e 473, XII', url: CLT, lidaEm: LIDAS_DEPOIS },
  // O acidente.
  comunicar: { nome: 'Lei 8.213/1991, art. 22', url: PREVIDENCIA, lidaEm: LIDAS_DEPOIS },
  diasParados: { nome: 'Lei 8.213/1991, art. 60', url: PREVIDENCIA, lidaEm: LIDAS_DEPOIS },
  emprego: { nome: 'Lei 8.213/1991, art. 118', url: PREVIDENCIA, lidaEm: LIDAS_DEPOIS },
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
  /** A tarefa de uma máquina não cai para quem não tem o treino dela. */
  maquinaSoTreinado: boolean;
  /** A pausa de quem entrou na câmara fria, na tela da cozinha. */
  lembrarPausa: boolean;
  /** Desligado, os acidentes são só do presidente: nem a contagem chega ao gerente. */
  gerenteVeAcidentes: boolean;
  /** O texto que promete pressa espera o presidente antes de ir ao ar. */
  segurarPressa: boolean;
  /** Por onde se faz uma reclamação que não passa pelo gerente nem pelo Mister. Nulo: ninguém cadastrou. */
  canalDenuncia: string | null;
}
/** Os mesmos `default` das migs 632 e 642. */
export const AJUSTES_DE_FABRICA: AjustesDaSaude = {
  ...AJUSTE_DE_FABRICA, lembrar: false, confirma: 'celular', guardarAnos: 5, maquinaSoTreinado: true, lembrarPausa: true, gerenteVeAcidentes: true, segurarPressa: true,
  canalDenuncia: null,
};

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

// ─── A loja (SS2) ────────────────────────────────────────────────────────────

/** Os números do que é da loja, e não de uma pessoa. */
export const LOJA = {
  /** O programa de riscos é revisto a cada 2 anos, ou antes, quando algo muda e depois de um acidente (NR-1, 1.5.4.4.6). */
  mesesDoPrograma: 24,
  /** A nomeação da pessoa da prevenção é por escrito, todo ano (NR-5, 5.4.14). */
  mesesDaNomeacao: 12,
  /** O treino dela, no grau de risco do restaurante, que é 2 (NR-5, 5.7.4, "b"). */
  horasDaPrevencao: 12,
  /** O feito há menos de 2 anos ainda vale (NR-5, 5.7.3). */
  mesesDoTreinoDaPrevencao: 24,
  /** Um descanso de 20 minutos depois de cada 1 hora e 40 na câmara fria, que conta como trabalho (CLT, art. 253). */
  minutosNaCamara: 100,
  minutosDaPausa: 20,
  /** O adicional de quem trabalha de moto (CLT, art. 193, §§ 1º e 4º). */
  adicionalDaMoto: 30,
  /** Os dias por ano para o exame preventivo, sem desconto (CLT, art. 473, XII). */
  diasDoPreventivo: 3,
  /** Um conjunto de banheiros para cada 20 pessoas (NR-24, 24.2.2); até 10, no comércio, basta um com privacidade (24.2.2.2). */
  pessoasPorBanheiro: 20,
  pessoasComUmBanheiro: 10,
  /** A comissão eleita, no grau de risco 2 (NR-5, Quadro I). */
  pessoasDaComissao: 51,
} as const;
export const FONTE_DO_NUMERO_DA_LOJA: Record<keyof typeof LOJA, ChaveDaFonte> = {
  mesesDoPrograma: 'programa', mesesDaNomeacao: 'nomeacao', horasDaPrevencao: 'treinoDaPrevencao', mesesDoTreinoDaPrevencao: 'treinoDaPrevencao',
  minutosNaCamara: 'camaraFria', minutosDaPausa: 'camaraFria', adicionalDaMoto: 'moto', diasDoPreventivo: 'vacina', pessoasPorBanheiro: 'banheiro',
  pessoasComUmBanheiro: 'banheiro', pessoasDaComissao: 'comissao',
};
/** O dia em que a parte da saúde mental entrou no programa de riscos (NR-1, 1.5.3.1.4). */
export const SAUDE_MENTAL_DESDE = '2026-05-26';

/** Com quantos dias a loja fica sabendo. São escolhas nossas, não da norma. */
export const ANTES_NA_LOJA = {
  /** O programa e a parte "Rever agora": conseguir quem o fez leva tempo. */
  programa: 60,
  nomeacao: 30,
  /** Quantas pessoas antes de a equipe chegar ao tamanho que muda a regra. */
  pessoas: 3,
} as const;
/** Quando o Mister fala de cada um, em dias antes da data. O `-1` é a ação que passou do dia dela. */
export const LEMBRAR_DA_LOJA = { programa: [ANTES_NA_LOJA.programa, 15], nomeacao: [ANTES_NA_LOJA.nomeacao, 7], acao: [3, -1] } as const satisfies Record<string, readonly number[]>;

/** O que muda quando a equipe do ENDEREÇO cresce. */
export const QUANDO_CRESCE = [
  { pessoas: LOJA.pessoasComUmBanheiro + 1, oQue: 'Banheiros separados por sexo', fonte: 'banheiro' },
  { pessoas: LOJA.pessoasPorBanheiro + 1, oQue: 'Mais um conjunto de banheiros', fonte: 'banheiro' },
  { pessoas: LOJA.pessoasDaComissao, oQue: 'Comissão de prevenção eleita (CIPA)', fonte: 'comissao' },
] as const satisfies readonly { pessoas: number; oQue: string; fonte: ChaveDaFonte }[];

// ─── O acidente (SS3) ────────────────────────────────────────────────────────

export const ACIDENTE = {
  /** Os dias que a loja paga (Lei 8.213, art. 60, § 3º). O número mora no ponto, que já soma os afastamentos. */
  diasDaLoja: DIAS_DA_EMPRESA,
  /** O exame da volta (NR-7, 7.5.9). */
  diasDoExameDaVolta: DIAS_DO_RETORNO,
  /** O emprego garantido depois que o auxílio da Previdência acaba (Lei 8.213, art. 118). */
  mesesDeEmprego: 12,
} as const;
export const FONTE_DO_NUMERO_DO_ACIDENTE: Record<keyof typeof ACIDENTE, ChaveDaFonte> = {
  diasDaLoja: 'diasParados', diasDoExameDaVolta: 'exameDaVolta', mesesDeEmprego: 'emprego',
};

/**
 * A parte do corpo. É lista fechada: a ficha diz onde, e o que aconteceu com ela é do médico. As palavras seguem as da tabela da
 * comunicação de acidente, só que mais simples; quem escolhe o código oficial é o contador.
 */
export const PARTES_DO_CORPO = {
  cabeca: 'Cabeça', rosto: 'Rosto', olho: 'Olho', pescoco: 'Pescoço', ombro: 'Ombro', braco_direito: 'Braço direito', braco_esquerdo: 'Braço esquerdo',
  mao_direita: 'Mão direita', mao_esquerda: 'Mão esquerda', dedo_direita: 'Dedo da mão direita', dedo_esquerda: 'Dedo da mão esquerda', costas: 'Costas', peito: 'Peito',
  barriga: 'Barriga', quadril: 'Quadril', perna_direita: 'Perna direita', perna_esquerda: 'Perna esquerda', joelho: 'Joelho', pe_direito: 'Pé direito', pe_esquerdo: 'Pé esquerdo',
  varias: 'Mais de uma parte',
} as const;
export type ParteDoCorpo = keyof typeof PARTES_DO_CORPO;
export const ehParteDoCorpo = (v: unknown): v is ParteDoCorpo => typeof v === 'string' && Object.prototype.hasOwnProperty.call(PARTES_DO_CORPO, v);

/** Estava com o equipamento? Serve para mudar o que falhou, nunca para dizer de quem foi a culpa. */
export const COM_O_EQUIPAMENTO = { estava: 'Estava', sem: 'Estava sem', nao_sei: 'Não sei' } as const;
export type ComOEquipamento = keyof typeof COM_O_EQUIPAMENTO;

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
  {
    assunto: 'Programa de riscos', fonte: 'programa',
    regra: `A lista dos riscos e as ações, com dono e data. Rever ${deQuantoEmQuanto(LOJA.mesesDoPrograma)}, quando algo muda e depois de um acidente.`,
  },
  { assunto: 'Saúde mental', regra: 'Entra no mesmo programa: excesso de trabalho, humilhação, cliente agressivo. Desde 26/05/2026.', fonte: 'saudeMental' },
  { assunto: 'Pessoa da prevenção', regra: 'Uma pessoa da equipe, nomeada por escrito, todo ano.', fonte: 'nomeacao' },
  {
    assunto: 'O treino dela', fonte: 'treinoDaPrevencao',
    regra: `${LOJA.horasDaPrevencao} horas. O curso feito há menos de ${LOJA.mesesDoTreinoDaPrevencao / 12} anos ainda vale.`,
  },
  { assunto: 'Comissão de prevenção', regra: `Com ${LOJA.pessoasDaComissao} pessoas no endereço, ela é eleita (CIPA).`, fonte: 'comissao' },
  {
    assunto: 'Banheiro', fonte: 'banheiro',
    regra: `Um conjunto para cada ${LOJA.pessoasPorBanheiro} pessoas, separado por sexo. Até ${LOJA.pessoasComUmBanheiro}, um banheiro com privacidade basta.`,
  },
  { assunto: 'Vestiário e lugar para comer', regra: 'Armário que tranca, se a equipe troca de uniforme na loja. Lugar limpo para comer.', fonte: 'vestiario' },
  { assunto: 'Saída', regra: 'Livre, e nunca trancada durante o trabalho.', fonte: 'saidaLivre' },
  { assunto: 'Câmara fria', regra: `${LOJA.minutosDaPausa} minutos de descanso depois de cada 1 hora e 40, que contam como trabalho.`, fonte: 'camaraFria' },
  { assunto: 'Entregador de moto registrado', regra: `${LOJA.adicionalDaMoto}% a mais no salário, com laudo.`, fonte: 'moto' },
  { assunto: 'Pressa na entrega', regra: 'Prêmio por número de entregas, disputa e produto grátis por atraso são proibidos.', fonte: 'pressa' },
  {
    assunto: 'Vacina e exame preventivo', fonte: 'vacina',
    regra: `Avisar das campanhas e dos ${LOJA.diasDoPreventivo} dias por ano para o exame preventivo, sem desconto.`,
  },
  { assunto: 'Acidente', regra: 'Comunicar à Previdência até o dia útil seguinte, mesmo que a pessoa não fique fora.', fonte: 'comunicar' },
  { assunto: 'Dias parados', regra: `A loja paga até ${ACIDENTE.diasDaLoja} dias. Do seguinte em diante, é a Previdência.`, fonte: 'diasParados' },
  {
    assunto: 'Emprego garantido', fonte: 'emprego',
    regra: `${ACIDENTE.mesesDeEmprego} meses depois que o auxílio da Previdência pelo acidente acaba.`,
  },
];
function comecaCom(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
