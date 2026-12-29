/** No máximo estas empresas se releem de cada vez: ninguém espera por uma volta que lê todas. */
const EMPRESAS_POR_VOLTA = 40;

type Guardado<T> = { em: number; marca: string; dado: T | null };
export type ParaLer<T> = {
  agora: Date;
  /** Esta volta é a de todas as empresas: quem não está nela sai da memória. */
  todas: boolean;
  ler: (tenantId: string) => Promise<T>;
  falhou: (e: unknown) => void;
};

/**
 * O QUE SE LEU DE CADA EMPRESA, para quem olha todas de minuto em minuto. Relê a que mudou (a `marca`, que uma consulta barata de todas traz) e a que
 * passou da validade, a mais antiga na frente. A que ainda não coube, ou falhou, volta em `naoLidas`: ninguém conclui nada dela.
 */
export class MemoriaPorEmpresa<T> {
  private readonly guardados = new Map<string, Guardado<T>>();

  constructor(private readonly valeMs: number) {}

  async ler(marcas: ReadonlyMap<string, string>, o: ParaLer<T>): Promise<{ lidas: Map<string, T>; naoLidas: string[] }> {
    const agora = o.agora.getTime();
    const mesma = (t: string): Guardado<T> | undefined => {
      const g = this.guardados.get(t);
      return g && g.marca === marcas.get(t) ? g : undefined;
    };
    // O relógio que andou para trás (o do teste, o do servidor corrigido) também vence a leitura.
    const vale = (t: string): boolean => Math.abs(agora - (mesma(t)?.em ?? Number.NEGATIVE_INFINITY)) < this.valeMs;
    const lidaEm = (t: string): number => this.guardados.get(t)?.em ?? 0;
    const daVez = [...marcas.keys()].filter((t) => !vale(t)).sort((a, b) => lidaEm(a) - lidaEm(b)).slice(0, EMPRESAS_POR_VOLTA);
    for (const t of daVez) this.guardados.set(t, { em: agora, marca: marcas.get(t) as string, dado: await this.semDerrubar(t, o) });
    if (o.todas) for (const t of [...this.guardados.keys()]) if (!marcas.has(t)) this.guardados.delete(t);

    const lidas = new Map<string, T>();
    const naoLidas: string[] = [];
    for (const t of marcas.keys()) {
      const dado = mesma(t)?.dado ?? null;
      if (dado === null) naoLidas.push(t);
      else lidas.set(t, dado);
    }
    return { lidas, naoLidas };
  }

  /** A que falha espera a validade como as outras: tentada a cada volta, ela tomaria a vez de quem lê (V84). */
  private async semDerrubar(tenantId: string, o: ParaLer<T>): Promise<T | null> {
    try {
      return await o.ler(tenantId);
    } catch (e) {
      o.falhou(e);
      return null;
    }
  }
}
