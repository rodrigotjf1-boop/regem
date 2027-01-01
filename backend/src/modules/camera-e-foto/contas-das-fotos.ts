import { somarDias } from '../../common/data';

// AS CONTAS DAS FOTOS (fase OL1; protótipo `mockups/regem-camera-e-foto.html`). Funções puras, sem banco e sem relógio: as mesmas na lista, na
// gaveta, em "O que pede você" e na rotina. A prova é o script do próprio desenho (`contas-das-fotos.spec.ts`).
//
//  • A comparação é pelos PONTOS que a casa escreveu. Na dúvida, "não dá para ver": nunca "diferente", e nunca se a comida está boa.
//  • A SEMANA conta só a foto que deu para comparar. A repetida, a que não dá para ver e a que ele leu errado ficam fora da conta.
//  • AS FOTOS DO MÊS são as mesmas do atendente e do Mister: uma parte fica sempre para eles, e o ritmo decide antes de acabar.

export const TIPOS_DA_FOTO = ['prato', 'vitrine', 'limpeza', 'salao'] as const;
export type TipoDaFoto = (typeof TIPOS_DA_FOTO)[number];
export const NOME_DO_TIPO: Record<TipoDaFoto, string> = { prato: 'Prato', vitrine: 'Vitrine', limpeza: 'Limpeza', salao: 'Salão' };

/** O que o Graph diz de cada ponto. */
export const RESPOSTAS = ['sim', 'nao', 'nao_da_para_ver'] as const;
export type Resposta = (typeof RESPOSTAS)[number];

export type SituacaoDaFoto = 'diferente' | 'repetida' | 'escura' | 'igual' | 'esperando' | 'sem_leitura' | 'fora';
export const ORDEM_DAS_FOTOS: Record<SituacaoDaFoto, number> = { diferente: 0, repetida: 1, escura: 2, igual: 3, esperando: 4, sem_leitura: 5, fora: 6 };

export interface FotoConferida {
  pontos: readonly string[];
  /** Nulo: ainda não foi lida. Um valor por ponto, na ordem. */
  respostas: readonly Resposta[] | null;
  /** O dia da outra. */
  repetida: string | null;
  /** As tentativas acabaram, ou a leitura não estava disponível a tempo. */
  desistiu?: boolean;
  /** "Está certo assim": a foto sai da conta. */
  estaCerta?: boolean;
}

export const faltaNa = (f: FotoConferida): string[] => (f.respostas ? f.pontos.filter((_, i) => f.respostas![i] === 'nao') : []);
export function situacaoDaFoto(f: FotoConferida): SituacaoDaFoto {
  if (f.estaCerta) return 'fora';
  if (f.repetida) return 'repetida';
  if (!f.respostas) return f.desistiu ? 'sem_leitura' : 'esperando';
  if (f.respostas.includes('nao')) return 'diferente';
  return f.respostas.includes('nao_da_para_ver') ? 'escura' : 'igual';
}

export const minha = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
export const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
export const junta = (L: readonly string[]): string => (L.length < 2 ? L.join('') : `${L.slice(0, -1).join(', ')} e ${L[L.length - 1]}`);
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
/** Só a primeira palavra da frase fica maiúscula. */
export const frase = (L: readonly string[]): string => junta(L.map((x, i) => (i ? minha(x) : x)));

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export const diaDaSemana = (iso: string): string => SEMANA[new Date(`${iso}T12:00:00Z`).getUTCDay()];
/** "sábado, 10/07"; com o ano quando ele não é o de agora. */
export const brs = (iso: string, hoje: string): string => `${diaDaSemana(iso)}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}${iso.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${iso.slice(0, 4)}`}`;

/** O que não bate, numa frase. O Regem não sabe se a foto saiu escura, torta ou de longe: diz só que não deu para ver, e o quê. */
export function oQueNaoBate(f: FotoConferida, hoje: string): string {
  const s = situacaoDaFoto(f);
  if (s === 'repetida') return `É a mesma de ${brs(f.repetida!, hoje)}`;
  if (s === 'igual') return f.pontos.length === 1 ? 'Nada, no único ponto' : `Nada, nos ${f.pontos.length} pontos`;
  if (s === 'diferente') return frase(faltaNa(f));
  if (s === 'escura') {
    const naoDeu = f.pontos.filter((_, i) => f.respostas![i] === 'nao_da_para_ver');
    return naoDeu.length === f.pontos.length ? 'Não deu para ver nenhum ponto' : `Não deu para ver: ${minha(frase(naoDeu))}`;
  }
  return s === 'fora' ? 'Alguém disse que está certo assim' : s === 'esperando' ? 'Ainda não foi lida' : 'A leitura não saiu';
}

// ───────────────────────────── a semana ─────────────────────────────

export const SEMANAS_NA_TELA = 4;
/** Abaixo disto, a barra pede atenção. */
export const PARTE_RUIM = 75;
/** Caindo há tantas semanas, a tela diz. */
export const CAI_HA_QUANTAS = 3;
export interface Semana {
  iguais: number;
  total: number;
}
/** Quantas em cada cem ficaram iguais à certa. Sem foto, não há conta. */
export const parte = (s: Semana): number | null => (s.total > 0 ? Math.round((s.iguais * 100) / s.total) : null);
/** Há quantas semanas a parte cai, da última para trás. A semana sem foto interrompe: não se compara com nada. */
export function caiHa(L: readonly Semana[]): number {
  let n = 0;
  for (let i = L.length - 1; i > 0; i--) {
    const [esta, antes] = [parte(L[i]), parte(L[i - 1])];
    if (esta === null || antes === null || esta >= antes) break;
    n++;
  }
  return n;
}
/** De sete em sete dias, terminando hoje: a semana do calendário começaria a segunda sem foto nenhuma. A primeira da lista é a mais antiga. */
export function asSemanas(fotos: readonly { dia: string; situacao: SituacaoDaFoto }[], hoje: string, quantas = SEMANAS_NA_TELA): Semana[] {
  return Array.from({ length: quantas }, (_, i) => {
    const ate = somarDias(hoje, -7 * (quantas - 1 - i));
    const de = somarDias(ate, -6);
    const nela = fotos.filter((f) => f.dia >= de && f.dia <= ate && (f.situacao === 'igual' || f.situacao === 'diferente'));
    return { iguais: nela.filter((f) => f.situacao === 'igual').length, total: nela.length };
  });
}

// ───────────────────────────── as fotos do mês ─────────────────────────────

export interface FranquiaDoMes {
  /** AAAA-MM. */
  mes: string;
  usados: number;
  total: number;
}
/** Sempre ficam para o atendente e o Mister. No plano pequeno, no máximo a quinta parte: senão nada seria comparado. */
export const RESERVA = 100;
export const reservaDe = (total: number): number => Math.min(RESERVA, Math.floor(total / 5));
export const ultimoDiaDoMes = (iso: string): string => {
  const [ano, mes] = iso.split('-').map(Number);
  return `${iso.slice(0, 8)}${String(new Date(Date.UTC(ano, mes, 0)).getUTCDate()).padStart(2, '0')}`;
};
/** A do mês passado já virou: neste, nada foi usado ainda. */
export const doMesDeAgora = (f: FranquiaDoMes, hoje: string): FranquiaDoMes => (f.mes === hoje.slice(0, 7) ? f : { mes: hoje.slice(0, 7), usados: 0, total: f.total });

/** O dia em que as fotos acabam nesse ritmo. Nulo: não dá para dizer (o dia 1º, ou nada usado). */
export function acabam(f: FranquiaDoMes, hoje: string): string | null {
  const dias = Number(hoje.slice(8, 10)) - 1;
  if (dias <= 0 || f.usados <= 0) return null;
  return somarDias(hoje, Math.floor((Math.max(0, f.total - f.usados) * dias) / f.usados));
}
/** O dia em que acabam, só quando é antes de o mês virar. */
export function acabamAntes(f: FranquiaDoMes, hoje: string): string | null {
  const dia = acabam(f, hoje);
  return dia && dia < ultimoDiaDoMes(hoje) ? dia : null;
}

export const QUANDO_ACABANDO = ['prato_vitrine', 'parar'] as const;
export type QuandoAcabando = (typeof QUANDO_ACABANDO)[number];
/** `espera`: esta foto não vai agora, e outra pode ir. `nada`: nenhuma vai até o mês virar. */
export type PodeLer = 'pode' | 'espera' | 'nada';
/** A conta que vem ANTES de gastar uma foto do mês. */
export function podeLer(tipo: TipoDaFoto, franquia: FranquiaDoMes, hoje: string, quando: QuandoAcabando): PodeLer {
  const f = doMesDeAgora(franquia, hoje);
  if (f.total - f.usados <= reservaDe(f.total)) return 'nada';
  if (!acabamAntes(f, hoje)) return 'pode';
  if (quando === 'parar') return 'nada';
  return tipo === 'prato' || tipo === 'vitrine' ? 'pode' : 'espera';
}
