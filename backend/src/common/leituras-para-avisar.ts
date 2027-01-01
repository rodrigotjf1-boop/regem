import type { AreaQueAvisa, AvisoPeloMister, AvisosDaEmpresa } from './pelo-mister';

// O RITMO DE QUEM LÊ PARA AVISAR. A volta dos avisos passa a cada minuto, e a leitura de uma área pode ser pesada: a de cada empresa vale por 10 minutos, e no
// máximo 10 empresas são lidas por volta, a mais antiga primeiro. Ninguém fica para trás, e uma empresa que falhou não segura as outras.

const VALE_POR_MS = 10 * 60_000;
const EMPRESAS_POR_VOLTA = 10;

export class LeiturasParaAvisar<T> {
  private readonly guardadas = new Map<string, { em: number; dela: AvisosDaEmpresa | null }>();

  constructor(
    private readonly daEmpresa: (tenantId: string, dados: T, agora: Date) => Promise<AvisoPeloMister[]>,
    private readonly naoLeu: (e: unknown) => void,
  ) {}

  /** `empresas`: as que têm o que ler. `inteira`: a lista é de todas, e as que saíram dela são esquecidas. */
  async ler(empresas: ReadonlyMap<string, T>, inteira: boolean, agora: Date): Promise<NonNullable<Awaited<ReturnType<AreaQueAvisa['ler']>>>> {
    const todas = [...empresas.keys()];
    const em = (t: string): number => this.guardadas.get(t)?.em ?? 0;
    const precisa = (t: string): boolean => Math.abs(agora.getTime() - em(t)) >= VALE_POR_MS;
    const daVez = todas.filter(precisa).sort((a, b) => em(a) - em(b)).slice(0, EMPRESAS_POR_VOLTA);
    for (const t of daVez) await this.reler(t, empresas.get(t)!, agora);
    if (inteira) for (const t of [...this.guardadas.keys()]) if (!empresas.has(t)) this.guardadas.delete(t);
    const vale = (t: string): AvisosDaEmpresa | null => (precisa(t) ? null : this.guardadas.get(t)!.dela);
    return { empresas: todas.flatMap((t) => vale(t) ?? []), naoLidas: todas.filter((t) => !vale(t)) };
  }

  /** A empresa lida agora. Nulo: não deu para ler, e os avisos dela ficam como estão. */
  async reler(tenantId: string, dados: T, agora: Date): Promise<AvisosDaEmpresa | null> {
    let dela: AvisosDaEmpresa | null = null;
    try {
      dela = { tenantId, lidaEm: agora.getTime(), avisos: await this.daEmpresa(tenantId, dados, agora) };
    } catch (e) {
      this.naoLeu(e);
    }
    this.guardadas.set(tenantId, { em: agora.getTime(), dela });
    return dela;
  }

  /** As provas andam com o relógio, e a guardada de antes não serve. */
  esquecer(): void {
    this.guardadas.clear();
  }
}
