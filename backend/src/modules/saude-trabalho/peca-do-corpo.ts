import { mesmaPeca } from './contas-da-saude';
import type { ParteDoCorpo } from './regras-da-saude';

// QUE PEÇA PROTEGE AQUELA PARTE DO CORPO, entre as que a pessoa recebeu e as que o grupo dela pede. Serve para a pergunta dizer o nome do que
// ela tem ("Estava com a luva térmica?") em vez de "o equipamento". Sem banco, pelas palavras do nome da peça.

const PROTEGE: Partial<Record<ParteDoCorpo, readonly string[]>> = {
  cabeca: ['capacete'], rosto: ['viseira', 'mascara', 'oculos', 'capacete'], olho: ['oculos', 'viseira', 'capacete'], ombro: ['jaqueta', 'casaco'], costas: ['jaqueta', 'casaco'],
  braco_direito: ['mangote', 'luva', 'jaqueta', 'casaco'], braco_esquerdo: ['mangote', 'luva', 'jaqueta', 'casaco'],
  mao_direita: ['luva', 'mangote'], mao_esquerda: ['luva', 'mangote'], dedo_direita: ['luva'], dedo_esquerda: ['luva'],
  peito: ['avental', 'jaqueta', 'casaco'], barriga: ['avental', 'jaqueta', 'casaco'], quadril: ['avental', 'calca'], joelho: ['calca', 'joelheira', 'avental'],
  perna_direita: ['calca', 'avental'], perna_esquerda: ['calca', 'avental'], pe_direito: ['bota', 'sapato'], pe_esquerdo: ['bota', 'sapato'],
};
const NO_FEMININO = new Set(['luva', 'jaqueta', 'viseira', 'mascara', 'calca', 'joelheira', 'bota', 'touca', 'bandana', 'capa']);

export interface PecaDoCaso {
  /** "Luva térmica". */
  nome: string;
  /** "a luva térmica", "os óculos". */
  comArtigo: string;
  /** O dia da última entrega até o acidente. Nulo: a loja pede e não há entrega anotada. */
  entregueEm: string | null;
}
export function comArtigo(peca: string): string {
  const [primeira] = mesmaPeca(peca).split(' ');
  const artigo = primeira === 'oculos' ? 'os' : NO_FEMININO.has(primeira) ? 'a' : 'o';
  return `${artigo} ${peca.charAt(0).toLowerCase()}${peca.slice(1)}`;
}

/** `entregues`: a última entrega de cada peça até o dia. `pedidas`: as do grupo dela, na ordem dele. Nula: nenhuma das duas protege ali. */
export function pecaDaParte(parte: ParteDoCorpo | null, entregues: readonly { peca: string; dia: string }[], pedidas: readonly string[]): PecaDoCaso | null {
  const ordem = pedidas.map(mesmaPeca);
  const lugar = (peca: string): number => (ordem.includes(mesmaPeca(peca)) ? ordem.indexOf(mesmaPeca(peca)) : ordem.length);
  const dela = [...entregues].sort((a, b) => lugar(a.peca) - lugar(b.peca)).map((x) => ({ nome: x.peca, entregueEm: x.dia as string | null }));
  const falta = pedidas.filter((p) => !entregues.some((x) => mesmaPeca(x.peca) === mesmaPeca(p))).map((p) => ({ nome: p, entregueEm: null }));
  for (const palavra of (parte && PROTEGE[parte]) || []) {
    const achou = [...dela, ...falta].find((x) => mesmaPeca(x.nome).split(' ')[0] === palavra);
    if (achou) return { ...achou, comArtigo: comArtigo(achou.nome) };
  }
  return null;
}
