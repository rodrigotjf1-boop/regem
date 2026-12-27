import { ASTERISCO } from '../../common/avisos-do-prato';
import { dataNoFusoDaLoja } from '../../common/data';
import type { Executor } from '../cozinha/cozinha.comum';
import { estadoDaTela } from '../cozinha/estado-da-tela';
import { exigencia } from '../cozinha/regras-da-cozinha';
import { faixaDosAvisos, type FaixaDosAvisos } from './faixa-dos-avisos';

// O que a tela "Avisos ao cliente" precisa saber da LOJA: o dia (para as datas) e a regra do estado dela (para a faixa, a frase do
// asterisco e a parte dos aplicativos).

export interface EstadoDaConferencia {
  /** O dia do instante no fuso da loja (AAAA-MM-DD). */
  dia: (iso: string) => string;
  faixa: (n: { sem: number; conferir: number }) => FaixaDosAvisos;
  paraATela: {
    /** A frase do pé do cardápio, com a letra da regra, e onde ela está escrita (nulo onde a regra não pede). */
    asterisco: { texto: string; fonte: string | null };
    /** O que a tela diz sobre o iFood e a 99, só onde a regra pede o aviso também neles. Nada é mandado sozinho. */
    nosAplicativos: string | null;
  };
}

const NOS_APLICATIVOS = 'A regra vale também para o iFood e a 99. Enquanto não houver campo próprio, o texto vai na descrição do prato.';

export async function estadoDaConferencia(ex: Executor, tenantId: string, unidadeAtual: string | null): Promise<EstadoDaConferencia> {
  const { uf, hoje, fuso } = await estadoDaTela(ex, tenantId, unidadeAtual);
  return {
    dia: (iso) => dataNoFusoDaLoja(new Date(iso), fuso),
    faixa: ({ sem, conferir }) => faixaDosAvisos({ sem, conferir, uf, hoje }),
    paraATela: {
      asterisco: { texto: ASTERISCO, fonte: exigencia('avisar_cru', uf, hoje).fonte },
      nosAplicativos: exigencia('avisar_alergenos', uf, hoje).situacao === 'nao_pede' ? null : NOS_APLICATIVOS,
    },
  };
}
