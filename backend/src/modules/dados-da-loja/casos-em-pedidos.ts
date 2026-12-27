import type { SQL } from 'drizzle-orm';
import { CasoComConta, casosComConta, casosInteiros, lerCasos } from './caso-lido';
import { casoNaLoja, faixaEmPedidos, faltamPassos, oQueOCasoPede, quantosFaltam } from './caso.frases';
import type { Executor } from './dados.comum';
import type { Faixa } from './dados.frases';
import { EventoDoCaso, compararCasos, eventosDoCaso } from './vazamento.regras';

// O QUE OS CASOS DE VAZAMENTO PÕEM NA PARTE PEDIDOS (CD3): a tela abre nela, e o prazo mais curto da área é o do caso. Só o caso com algo a fazer
// aparece. À gerência vão só os passos que faltam: nem o prazo, nem a decisão (CD-13).

export interface CasoQuePede { id: string; nome: string; texto: string }
export interface CasosDoPresidente {
  /** A do caso que vence primeiro. */
  faixa: Faixa | null;
  pede: CasoQuePede[];
}
/** `onde`: o recorte da pessoa, o mesmo dos pedidos. */
export async function casosDoPresidente(
  ex: Executor, u: { tenantId: string; colaboradorId: string }, onde: SQL, agora: Date,
): Promise<CasosDoPresidente & { eventos: EventoDoCaso[]; porId: ReadonlyMap<string, CasoComConta> }> {
  const casos = await casosComConta(ex, u.tenantId, await lerCasos(ex, u.tenantId, onde), agora);
  const paraComparar = (c: CasoComConta) => ({ id: c.id, situacao: c.situacao, soubeDia: c.soubeDia, seguro: c.prazos.seguro });
  casos.sort((a, b) => compararCasos(paraComparar(a), paraComparar(b)));
  return {
    faixa: casos.map((c) => faixaEmPedidos(c, u.colaboradorId)).find((f) => f) ?? null,
    pede: casos.flatMap((c) => {
      const texto = oQueOCasoPede(c);
      return texto ? [{ id: c.id, nome: casoNaLoja(c), texto }] : [];
    }),
    eventos: casos.flatMap((c) => eventosDoCaso(c.id, c, c.prazos, c.hoje)),
    porId: new Map(casos.map((c) => [c.id, c])),
  };
}

/** Os casos da loja com passo por fazer. */
export async function casosDaGerencia(ex: Executor, tenantId: string, onde: SQL, agora: Date): Promise<CasoQuePede[]> {
  const xs = await casosInteiros(ex, tenantId, await lerCasos(ex, tenantId, onde), agora);
  return xs.flatMap(({ c, feitos }) => {
    const faltam = quantosFaltam(c, feitos);
    return faltam ? [{ id: c.id, nome: casoNaLoja(c), texto: faltamPassos(faltam) }] : [];
  });
}
