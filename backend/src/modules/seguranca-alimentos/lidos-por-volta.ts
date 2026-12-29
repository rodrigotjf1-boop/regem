// O QUE A VOLTA DOS AVISOS DO MISTER JÁ LEU (fase S5). Ela passa de minuto em minuto por todas as empresas: aqui se guarda o que foi lido de
// cada loja, caso ou empresa, e só se lê de novo o que mudou ou envelheceu. Sem banco: quem lê é quem chama.
//
//  • É memória deste processo: some no reinício, e a volta seguinte lê de novo.
//  • Há um teto por volta, e quem espera há mais tempo vai primeiro: nem a que muda toda hora nem a que falha sempre segura as outras (V84).
//  • O que não está em dia volta como "não lido": quem avisa deixa o aviso dele como estava (V37).

export interface ALer {
  /** A loja, o caso ou a empresa. */
  chave: string;
  /** O que muda quando ela muda: com outra marca, lê de novo. */
  marca: string;
  /** Por quanto tempo vale o que foi lido, quando não é o de todas. */
  valeMs?: number;
}
export interface Lidos<T> {
  lidos: Map<string, T>;
  naoLidos: string[];
}
/** A que falhou espera isto antes de tentar outra vez. */
export const ESPERA_DA_FALHA_MS = 10 * 60_000;

export class LidosPorVolta<T> {
  private readonly guardados = new Map<string, { marca: string; em: number; dado: T }>();
  /** A fila: quando cada uma foi tentada por último, da mais antiga à mais nova. */
  private readonly tentativas = new Map<string, { em: number; falhou: boolean }>();
  /** Quantas vezes cada uma foi esquecida: o que se leu enquanto ela mudava não vale. */
  private readonly esquecidas = new Map<string, number>();

  constructor(private readonly ritmo: { valeMs: number; porVolta: number }) {}

  /** Mudou agora: a volta seguinte lê de novo. */
  esquecer(chave: string): void {
    this.guardados.delete(chave);
    this.tentativas.delete(chave);
    this.esquecidas.set(chave, (this.esquecidas.get(chave) ?? 0) + 1);
  }

  /** `todas`: esta volta é de todas as empresas, e o que não veio na lista não existe mais. */
  async volta(p: { itens: readonly ALer[]; agora: number; todas: boolean; ler: (chave: string) => Promise<T>; falhou: (chave: string, erro: unknown) => void }): Promise<Lidos<T>> {
    const { itens, agora } = p;
    if (p.todas) {
      const daqui = new Set(itens.map((i) => i.chave));
      for (const memoria of [this.guardados, this.tentativas, this.esquecidas]) for (const chave of memoria.keys()) if (!daqui.has(chave)) memoria.delete(chave);
    }
    const emDia = (i: ALer): boolean => {
      const g = this.guardados.get(i.chave);
      return !!g && g.marca === i.marca && agora - g.em < (i.valeMs ?? this.ritmo.valeMs);
    };
    const esperando = ({ chave }: ALer): boolean => {
      const t = this.tentativas.get(chave);
      return !!t?.falhou && agora - t.em < ESPERA_DA_FALHA_MS;
    };
    const vez = new Map([...this.tentativas.keys()].map((chave, n) => [chave, n]));
    const naFila = itens.filter((i) => !emDia(i) && !esperando(i)).sort((a, b) => (vez.get(a.chave) ?? -1) - (vez.get(b.chave) ?? -1));
    for (const { chave, marca } of naFila.slice(0, this.ritmo.porVolta)) {
      const antes = this.esquecidas.get(chave);
      let falhou = false;
      try {
        const dado = await p.ler(chave);
        if (this.esquecidas.get(chave) === antes) this.guardados.set(chave, { marca, em: agora, dado });
      } catch (erro) {
        falhou = true;
        p.falhou(chave, erro);
      }
      this.tentativas.delete(chave);
      this.tentativas.set(chave, { em: agora, falhou });
    }
    const lidos = new Map<string, T>();
    const naoLidos: string[] = [];
    for (const i of itens) {
      if (emDia(i)) lidos.set(i.chave, this.guardados.get(i.chave)!.dado);
      else naoLidos.push(i.chave);
    }
    return { lidos, naoLidos };
  }
}
