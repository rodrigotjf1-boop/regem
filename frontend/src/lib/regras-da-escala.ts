// AS REGRAS DA ESCALA DA LOJA E A CONFERÊNCIA (fase E1 da escala montada pela conversa; protótipo
// `mockups/regem-escala-pela-conversa.html`, abas "Regras da escala" e "Mudou alguma coisa"; mig 604, só nuvem): os formatos que o
// servidor devolve (`GET /escala/regras-da-loja` e `GET /escala/conferir`) e as contas de texto da tela, sem React.

export type TipoDeRegra =
  | 'horario'
  | 'tipo_escala'
  | 'folga_dias_proibidos'
  | 'folga_domingo_emenda'
  | 'domingo_rodizio'
  | 'nunca_juntas'
  | 'minimo_do_dia'
  | 'quem_cobre'
  | 'pausas'
  | 'dia_fechado'
  | 'fato'
  | 'preferencia';

export type Forca = 'obrigatoria' | 'preferencia';
export type Situacao = 'valendo' | 'pausada';

export type RegraDaEscala = {
  id: string;
  tipo: string;
  nomeDoTipo: string;
  params: Record<string, unknown>;
  /** "O Regem entendeu" — nulo só no tipo de uma versão mais nova. */
  resumo: string | null;
  forca: Forca;
  valeDe: string | null;
  valeAte: string | null;
  frase: string | null;
  origem: string;
  situacao: Situacao;
  criadoPorNome: string | null;
  mudadoPorNome: string | null;
  criadoEm: string;
  mudadoEm: string;
  versao: string;
};

export type Opcao = { id: string; nome: string };
export type OpcaoDeTurno = Opcao & { horaInicio: string; horaFim: string };
export type OpcoesDaRegra = { pessoas: Opcao[]; funcoes: Opcao[]; turnos: OpcaoDeTurno[] };

export type RegrasDaEscala = {
  loja: Opcao;
  regras: RegraDaEscala[];
  lei: string[];
  tipos: { tipo: TipoDeRegra; nome: string; forca: Forca; forcaFixa: boolean }[];
  limite: number;
  opcoes: OpcoesDaRegra;
};

export type Violacao = { regra: string; nivel: 'bloqueio' | 'aviso'; msg: string };
export type RegraConferida = {
  regraId: string;
  tipo: string;
  forca: Forca;
  semConferencia: boolean;
  cumprida: boolean;
  total: number;
  ocorrencias: { data: string | null; pessoas: string[]; msg: string }[];
  nomeDoTipo: string;
  resumo: string;
  frase: string | null;
};
export type Conferencia = {
  loja: Opcao;
  de: string;
  ate: string;
  pessoas: Record<string, string>;
  lei: { colaboradorId: string; nome: string; violacoes: Violacao[] }[];
  regras: RegraConferida[];
  semSexo: Opcao[];
  fechados: string[];
  foraDaConferencia: number;
  resumo: {
    pessoas: number;
    bloqueios: number;
    avisosDaLei: number;
    regrasNaoCumpridas: number;
    preferenciasNaoCumpridas: number;
    tudoCerto: boolean;
  };
};

/** Quantos dias a conferência lê de uma vez (o teto do servidor). */
export const MAX_DIAS_DA_CONFERENCIA = 100;

export const DIAS_DA_SEMANA = [
  { v: 1, curto: 'seg', nome: 'segunda' },
  { v: 2, curto: 'ter', nome: 'terça' },
  { v: 3, curto: 'qua', nome: 'quarta' },
  { v: 4, curto: 'qui', nome: 'quinta' },
  { v: 5, curto: 'sex', nome: 'sexta' },
  { v: 6, curto: 'sáb', nome: 'sábado' },
  { v: 0, curto: 'dom', nome: 'domingo' },
];

export function dataCurta(iso: string | null | undefined): string {
  return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '';
}
export function dataLonga(iso: string | null | undefined): string {
  return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';
}
export function periodo(de: string, ate: string): string {
  return de === ate ? dataLonga(de) : `${dataCurta(de)} a ${dataLonga(ate)}`;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** De onde a regra veio e quem a disse: "formulário, Paulo, em 21/12/2026". */
export function origemDaRegra(r: RegraDaEscala): string {
  const de: Record<string, string> = {
    formulario: 'pelo formulário',
    conversa: 'pela conversa',
    mister: 'pelo Mister',
    sugestao: 'sugerida pelo Regem',
  };
  const dia = new Date(r.criadoEm).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return `${de[r.origem] ?? 'criada'}${r.criadoPorNome ? `, ${r.criadoPorNome}` : ''}, em ${dia}`;
}

/** "vale de 01/01/2027 a 28/02/2027", ou nada quando vale sempre. */
export function valeDaRegra(r: Pick<RegraDaEscala, 'valeDe' | 'valeAte'>): string | null {
  if (r.valeDe && r.valeAte) return `vale de ${dataLonga(r.valeDe)} a ${dataLonga(r.valeAte)}`;
  if (r.valeDe) return `vale a partir de ${dataLonga(r.valeDe)}`;
  if (r.valeAte) return `vale até ${dataLonga(r.valeAte)}`;
  return null;
}

/** O resumo da conferência numa frase: "1 regra da loja não cumprida e 2 avisos da lei". Vazio = tudo certo. */
export function resumoDaConferencia(c: Conferencia): string {
  const partes: string[] = [];
  const r = c.resumo;
  if (r.bloqueios) partes.push(plural(r.bloqueios, 'impedimento da lei', 'impedimentos da lei'));
  if (r.regrasNaoCumpridas) partes.push(plural(r.regrasNaoCumpridas, 'regra da loja não cumprida', 'regras da loja não cumpridas'));
  if (r.avisosDaLei) partes.push(plural(r.avisosDaLei, 'aviso da lei', 'avisos da lei'));
  if (r.preferenciasNaoCumpridas)
    partes.push(plural(r.preferenciasNaoCumpridas, 'preferência que não deu', 'preferências que não deram'));
  if (partes.length < 2) return partes.join('');
  return `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}
