import { diaCurto } from '../avaliacoes.comum';

// O MOTIVO QUE SE REPETE, DEPOIS QUE ALGUÉM OLHOU (RC5; protótipo `mockups/regem-avaliacoes-e-clientes.html`, "A ideia" e "Como vamos saber").
// Puro: a tela e o Mister perguntam a estas funções se o motivo ainda pede alguém.

export const MOTIVOS_COM_IDEIA = ['murcha', 'faltou', 'atraso', 'frio'] as const;
export type MotivoComIdeia = (typeof MOTIVOS_COM_IDEIA)[number];
export const DECISOES_DO_MOTIVO = ['avisada', 'agora_nao'] as const;
export type DecisaoDoMotivo = (typeof DECISOES_DO_MOTIVO)[number];
/** Por quantos dias se olham as notas depois do aviso. */
export const DIAS_PARA_OLHAR = 7;

export interface Decidido {
  id: string;
  lojaId: string | null;
  motivo: MotivoComIdeia;
  decisao: DecisaoDoMotivo;
  dia: string;
  olharAte: string;
  emMs: number;
  por: string | null;
  /** O recado vai a quem cuida da loja, pelo Mister. */
  recado: boolean;
}

/** `pede`: ninguém decidiu, ou a queixa voltou depois. `olhando`: a equipe foi avisada. `quieto`: "Agora não", até aparecer mais uma. */
export type EstadoDoMotivo = 'pede' | 'olhando' | 'quieto';
export const chaveDoMotivo = (m: { lojaId: string | null; motivo: string }): string => `${m.lojaId ?? ''}:${m.motivo}`;

/** `quando`: a hora de cada nota do grupo. */
export function estadoDoMotivo(d: Decidido | undefined, quando: readonly number[], hoje: string): EstadoDoMotivo {
  if (!d) return 'pede';
  if (d.decisao === 'agora_nao') return quando.some((em) => em > d.emMs) ? 'pede' : 'quieto';
  return hoje <= d.olharAte ? 'olhando' : 'pede';
}

/** " da Loja Norte", " da loja Centro"; nada, quando a empresa tem uma só. */
export const daLoja = (loja: string | null): string => (loja ? ` ${/^loja\b/i.test(loja) ? 'da' : 'da loja'} ${loja}` : '');
/** "Como vamos saber". */
export const comoVamosSaber = (loja: string | null, ate: string): string => `Olho as notas${daLoja(loja)} até ${diaCurto(ate)} e conto se a reclamação parou.`;

/** O que a pessoa lê depois de decidir. `recado`: vai a quem cuida da loja, e só se diz "avisado" quando chegar. */
export function oQueSeFez(d: Pick<Decidido, 'decisao' | 'olharAte' | 'recado'>, quem: string | null): string {
  if (d.decisao === 'agora_nao') return 'Combinado. Se aparecer mais uma, eu falo de novo.';
  return `${d.recado ? `O recado vai para ${quem ?? 'a gerência'} pelo Mister.` : 'Anotado.'} Em ${diaCurto(d.olharAte)} eu conto como ficou.`;
}
