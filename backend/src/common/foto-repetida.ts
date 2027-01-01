// A FOTO REPETIDA (fase OL1, OL-11; mig 654): a mesma foto mandada de novo na mesma tarefa, vista antes de a tarefa fechar. Funções puras, sem
// banco, sem rede e sem IA: valem igual na nuvem e no servidor da loja sem internet.
//
//  • A IMPRESSÃO DO ARQUIVO é o sha256 dos bytes, e quem a faz é o servidor, no envio da foto. Pega o mesmo arquivo mandado duas vezes.
//  • A IMPRESSÃO DA IMAGEM são 256 bits, e quem a faz é a tela: a imagem em cinza, com 17 colunas e 16 linhas, cada ponto comparado com o vizinho
//    da direita. Pega a foto que o celular gravou de novo com outro tamanho. A imagem lisa ou escura quase não acende bit nenhum e não se compara.
//  • Só a de OUTRA tarefa conta como repetida: a tarefa reaberta e fechada com a mesma foto é a mesma foto, no lugar dela.

/** O que se guarda de cada foto da tarefa, em `tarefa_instancia.fotos_marcas`. */
export interface MarcaDaFoto {
  /** O endereço da foto, como em `fotos`: é por ele que a marca acha a foto, e nunca pela posição (o prazo dos 30 dias tira fotos da lista). */
  foto: string;
  arquivo: string | null;
  imagem: string | null;
  /** O dia da outra, quando a pessoa disse "é esta mesmo", ou quando a tarefa já tinha fechado sem internet. */
  repetida?: string;
}

/** A foto da tarefa sai em 30 dias; depois disso, não há com o que comparar. */
export const DIAS_DA_REPETIDA = 30;
/** De 256. A mesma imagem, gravada de novo pelo celular, muda poucos bits; duas fotos da mesma bancada mudam dezenas. */
export const BITS_DE_DIFERENCA = 8;
/** Menos que isso aceso (ou apagado), a imagem é lisa ou escura: não diz nada. */
const BITS_MINIMOS = 24;
const BITS = 256;

const HEX_64 = /^[0-9a-f]{64}$/;
export const ehImpressao = (v: unknown): v is string => typeof v === 'string' && HEX_64.test(v);
const DIA = /^\d{4}-\d{2}-\d{2}$/;

const ACESOS = Array.from({ length: 16 }, (_, n) => [1, 2, 4, 8].filter((b) => n & b).length);
const acesos = (hex: string): number => [...hex].reduce((t, c) => t + ACESOS[parseInt(c, 16)], 0);
/** Quantos dos 256 pontos são diferentes. */
export const bitsDiferentes = (a: string, b: string): number => [...a].reduce((t, c, i) => t + ACESOS[parseInt(c, 16) ^ parseInt(b[i], 16)], 0);
/** A imagem lisa ou escura não serve para comparar. */
export const dizAlgo = (imagem: string): boolean => {
  const n = acesos(imagem);
  return n >= BITS_MINIMOS && n <= BITS - BITS_MINIMOS;
};

export function mesmaFoto(a: Pick<MarcaDaFoto, 'arquivo' | 'imagem'>, b: Pick<MarcaDaFoto, 'arquivo' | 'imagem'>): boolean {
  if (a.arquivo && a.arquivo === b.arquivo) return true;
  return !!a.imagem && !!b.imagem && dizAlgo(a.imagem) && dizAlgo(b.imagem) && bitsDiferentes(a.imagem, b.imagem) <= BITS_DE_DIFERENCA;
}

/** O que veio do banco ou da tela, limpo: só as fotos que estão na tarefa, uma marca por foto, e só o que tem a forma de uma impressão. */
export function asMarcas(v: unknown, fotos?: readonly string[]): MarcaDaFoto[] {
  const vistas = new Set<string>();
  const saida: MarcaDaFoto[] = [];
  for (const m of Array.isArray(v) ? v : []) {
    const foto = typeof m?.foto === 'string' ? m.foto : '';
    if (!foto || vistas.has(foto) || (fotos && !fotos.includes(foto))) continue;
    const arquivo = ehImpressao(m.arquivo) ? m.arquivo : null;
    const imagem = ehImpressao(m.imagem) ? m.imagem : null;
    if (!arquivo && !imagem) continue;
    vistas.add(foto);
    saida.push({ foto, arquivo, imagem, ...(DIA.test(String(m.repetida ?? '')) ? { repetida: String(m.repetida) } : {}) });
  }
  return saida;
}

export interface OutraFoto {
  /** O dia da tarefa em que ela apareceu. */
  dia: string;
  marca: Pick<MarcaDaFoto, 'arquivo' | 'imagem'>;
}
/** Para cada foto que já apareceu, o dia da outra: o mais recente. */
export function asRepetidas(novas: readonly MarcaDaFoto[], outras: readonly OutraFoto[]): Map<string, string> {
  const dias = new Map<string, string>();
  for (const n of novas)
    for (const o of outras) if (mesmaFoto(n, o.marca) && o.dia > (dias.get(n.foto) ?? '')) dias.set(n.foto, o.dia);
  return dias;
}
