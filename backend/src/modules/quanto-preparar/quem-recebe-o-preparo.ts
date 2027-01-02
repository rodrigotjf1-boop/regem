import { comODestino, gravarAsRegras, lerAsRegras, regrasDeFabrica, vaiPara, type RegrasDosAvisos } from '../mister/regras-na-tela-da-area';
import type { Executor } from './preparo.comum';
import type { PRESIDENTE_RECEBE } from './preparo.nomes';

// PEDIDOS DE PRODUÇÃO › AJUSTES › "QUEM RECEBE" (QP4 e QP3): a mesma escolha de Mister › Avisos e relatórios, dita do jeito desta tela.

type PresidenteRecebe = (typeof PRESIDENTE_RECEBE)[number];
export type QuemRecebe = { gerenteRecebe: boolean; presidenteRecebe: PresidenteRecebe };

/** Os que a loja resolve na hora. O presidente só os recebe se escolher, um por um, em Mister › Avisos e relatórios. */
const DO_GERENTE = ['preparo_lista', 'preparo_vai_acabar', 'lixo_vence', 'lixo_sobrou'] as const;
const TIPOS = [...DO_GERENTE, 'preparo_semana'] as const;
type Regras = RegrasDosAvisos<(typeof TIPOS)[number]>;

/** O que a tela mostra. O gerente que recebe um destes avisos recebe; o presidente com a lista e o resumo aparece com a lista, que é todo dia. */
export const quemRecebe = (r: Regras): QuemRecebe => ({
  gerenteRecebe: DO_GERENTE.some((t) => vaiPara(r[t], 'gerente')),
  presidenteRecebe: vaiPara(r.preparo_lista, 'presidente') ? 'lista' : vaiPara(r.preparo_semana, 'presidente') ? 'semana' : 'nada',
});

/** As regras depois da escolha. O que a pessoa não escolheu não muda. */
export function comAEscolha(r: Regras, e: Partial<QuemRecebe>): Regras {
  const depois = { ...r };
  if (e.gerenteRecebe !== undefined) for (const t of DO_GERENTE) depois[t] = comODestino(depois[t], 'gerente', e.gerenteRecebe);
  if (e.presidenteRecebe !== undefined) {
    depois.preparo_lista = comODestino(depois.preparo_lista, 'presidente', e.presidenteRecebe === 'lista');
    depois.preparo_semana = comODestino(depois.preparo_semana, 'presidente', e.presidenteRecebe === 'semana');
  }
  return depois;
}

export const RECEBEM_DE_FABRICA: Readonly<QuemRecebe> = quemRecebe(regrasDeFabrica(TIPOS));
export const lerQuemRecebe = async (ex: Executor, tenantId: string): Promise<QuemRecebe> => quemRecebe(await lerAsRegras(ex, tenantId, TIPOS));

/** Grava só a regra que mudou e devolve o que valia e o que vale. */
export async function gravarQuemRecebe(tx: Executor, u: { tenantId: string; colaboradorId?: string | null }, escolha: Partial<QuemRecebe>): Promise<{ antes: QuemRecebe; valem: QuemRecebe }> {
  const antes = await lerAsRegras(tx, u.tenantId, TIPOS, true);
  const depois = comAEscolha(antes, escolha);
  await gravarAsRegras(tx, u, antes, depois);
  return { antes: quemRecebe(antes), valem: quemRecebe(depois) };
}
