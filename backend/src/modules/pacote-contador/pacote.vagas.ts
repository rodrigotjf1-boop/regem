// QUANTOS ARQUIVOS SE MONTAM AO MESMO TEMPO: o "Baixar tudo", os XML e o PDF dos cupons nascem na hora, no mesmo processo que atende as lojas. Um link
// aberto muitas vezes não pode encher a memória de quem está vendendo: há um teto geral, um arquivo por vez para cada link e um limite por minuto.
//
//  • A conta mora na memória deste processo. Reiniciar a zera, e não faz falta: ela protege a máquina, não é regra de negócio.
//  • A vaga volta quando o arquivo termina de sair ou a conexão cai. A de quem sumiu sem avisar volta sozinha, pelo prazo.
import { conflito } from '../governo/governo.comum';

export type Limites = { aoMesmoTempo: number; porMinuto: number; prazoMs: number };
export const LIMITES: Limites = { aoMesmoTempo: 2, porMinuto: 5, prazoMs: 10 * 60_000 };
const UM_MINUTO = 60_000;

export class VagasDeBaixar {
  private readonly tomadas = new Map<symbol, { de: string; ate: number }>();
  private readonly pedidos = new Map<string, number[]>();

  /** `agora`: em milissegundos, de um relógio que só anda para a frente (V144). */
  constructor(
    private readonly limites: Limites = LIMITES,
    private readonly agora: () => number = () => performance.now(),
  ) {}

  /** `de`: o link ou a empresa que pede. Devolve como soltar a vaga: soltar duas vezes é o mesmo que uma. */
  tomar(de: string): () => void {
    const agora = this.agora();
    this.esquecer(agora);
    const doMinuto = this.pedidos.get(de) ?? [];
    if ([...this.tomadas.values()].some((v) => v.de === de)) throw conflito('Um arquivo ainda está baixando. Espere ele terminar.', 'JA_BAIXANDO');
    if (doMinuto.length >= this.limites.porMinuto) throw conflito('Foram muitos arquivos de uma vez. Espere um minuto e tente de novo.', 'ESPERE');
    if (this.tomadas.size >= this.limites.aoMesmoTempo) throw conflito('O Regem está montando outros arquivos agora. Tente de novo em um minuto.', 'MUITOS_BAIXANDO');
    const vaga = Symbol(de);
    this.tomadas.set(vaga, { de, ate: agora + this.limites.prazoMs });
    this.pedidos.set(de, [...doMinuto, agora]);
    return () => void this.tomadas.delete(vaga);
  }

  /** A vaga que passou do prazo e o pedido de mais de um minuto. */
  private esquecer(agora: number): void {
    for (const [vaga, v] of this.tomadas) if (v.ate <= agora) this.tomadas.delete(vaga);
    for (const [de, L] of this.pedidos) {
      const doMinuto = L.filter((t) => t > agora - UM_MINUTO);
      if (doMinuto.length) this.pedidos.set(de, doMinuto);
      else this.pedidos.delete(de);
    }
  }
}
