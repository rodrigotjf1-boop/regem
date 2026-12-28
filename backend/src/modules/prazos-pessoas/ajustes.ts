// OS AJUSTES dos prazos das pessoas: os valores que cada um aceita e os de fábrica (protótipo, aba "Ajustes"). Um conjunto por empresa. O
// que não se desliga (o último dia seguro da rescisão e do papel das férias, o PIN, quem vê salário e piso) não é ajuste: não tem campo.

export const AVISO_DA_EXPERIENCIA = [15, 10, 3] as const;
export const PRIMEIRO_AVISO_DE_FERIAS = [120, 90, 60] as const;
export const AFASTAMENTO_COM = [10, 13] as const;
/** Zero: sem limite. */
export const FERIAS_JUNTAS = [0, 1, 2] as const;

export interface AjustesDosPrazos {
  /** Quantos dias antes do 45º e do 90º dia sai o primeiro aviso. */
  avisoDaExperiencia: (typeof AVISO_DA_EXPERIENCIA)[number];
  /** Quantos dias antes do último dia do papel sai o primeiro aviso. Depois vêm mais dois. */
  primeiroAvisoDeFerias: (typeof PRIMEIRO_AVISO_DE_FERIAS)[number];
  /** Com quantos dias somados o afastamento entra na lista e avisa. */
  afastamentoCom: (typeof AFASTAMENTO_COM)[number];
  lembrarDoReajuste: boolean;
  mostrarOsMeses: boolean;
  /** Pessoas de férias ao mesmo tempo, por loja. */
  feriasJuntas: (typeof FERIAS_JUNTAS)[number];
  gerenciaVe: boolean;
  prepararRecado: boolean;
  /** Cada pessoa vê a parte dela da gorjeta, depois de o mês fechar. */
  gorjetaPessoaVe: boolean;
  /** O gerente vê a parte de cada um da loja dele. Desligado, só confere as horas e os pontos. */
  gorjetaGerenciaVe: boolean;
}

/** Os que moram em `gorjeta_ajuste` (mig 636). Os outros, em `prazo_pessoa_ajuste` (mig 625). */
export const AJUSTES_DA_GORJETA: ReadonlySet<keyof AjustesDosPrazos> = new Set(['gorjetaPessoaVe', 'gorjetaGerenciaVe']);

/** Sem a linha da empresa, valem estes: os mesmos `default` das migrations 625 e 636. */
export const DE_FABRICA: Readonly<AjustesDosPrazos> = {
  avisoDaExperiencia: 10, primeiroAvisoDeFerias: 90, afastamentoCom: 13, lembrarDoReajuste: true, mostrarOsMeses: true, feriasJuntas: 1,
  gerenciaVe: true, prepararRecado: true, gorjetaPessoaVe: true, gorjetaGerenciaVe: false,
};
