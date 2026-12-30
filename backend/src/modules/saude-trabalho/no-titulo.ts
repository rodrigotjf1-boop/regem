import type { MAQUINAS } from './regras-da-saude';

// O QUE UM TÍTULO DIZ. A tarefa e o item da lista de abertura não têm um campo "é do moedor": a loja escreve o nome com as palavras dela, e
// é por ele que a saúde e segurança sabe do que se fala. Puro, e um lugar só: a tarefa que não cai para quem não tem o treino, "usou sem o
// treino" e a foto da saída livre leem por aqui (V74).
//
// Na dúvida, a resposta é "não é": o moedor de pimenta da mesa não pede treino de ninguém.

export type Maquina = (typeof MAQUINAS)[number];

const simples = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** O que mói e não é carne. */
const NAO_E_CARNE = '(?:de |da |do )?(?:pimenta|cafe|sal|gelo|graos?|temperos?|especiarias?|lixo|alho|nozes|castanhas?|queijo|trigo|milho)';
const DE_QUE: ReadonlyArray<{ maquina: Maquina; sim: RegExp; nao: RegExp | null }> = [
  { maquina: 'moedor', sim: /\b(?:moedor(?:es)?|moer (?:a |as )?carnes?|moagem (?:da |de )?carnes?)\b/, nao: new RegExp(`\\bmoedor(?:es)? ${NAO_E_CARNE}\\b`) },
  { maquina: 'serra_fita', sim: /\bserras? ?(?:de )?fitas?\b/, nao: null },
  { maquina: 'amaciador', sim: /\b(?:amaciador(?:es)?|amaciar (?:o |os )?bifes?)\b/, nao: /\bamaciador(?:es)? (?:de |da )?roupas?\b/ },
];
/** A máquina de que o título fala. Nula: nenhuma das três da norma. */
export function maquinaNoTexto(titulo: string | null | undefined): Maquina | null {
  const t = simples(titulo ?? '');
  return DE_QUE.find((x) => x.sim.test(t) && !x.nao?.test(t))?.maquina ?? null;
}
/** Para o banco trazer só as linhas que podem falar de uma máquina. Quem decide é `maquinaNoTexto`. */
export const PODE_SER_MAQUINA = 'mo(er|edor|agem)|serra|amacia';

/** "Foto da saída livre", "conferir a saída de emergência", "extintor". "Saída dos entregadores" não é. */
export function falaDaSaida(titulo: string | null | undefined): boolean {
  return /\b(?:saidas? (?:livres?|de emergencia|dos fundos|desobstruidas?|sem nada na frente)|rotas? de fuga|extintor(?:es)?)\b/.test(simples(titulo ?? ''));
}
export const PODE_SER_A_SAIDA = 'sa[ií]da|rota|extintor';

/** O aparelho de frio em que se entra: a geladeira não pede pausa, a câmara pede. */
export const ehCamaraFria = (nome: string | null | undefined): boolean => /\bcamaras?\b/.test(simples(nome ?? ''));
