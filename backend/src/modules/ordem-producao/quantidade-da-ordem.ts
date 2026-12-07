import { chaveUnidade, fatorParaEstoque, porcaoNoRendimento, type Conversao } from '../../common/conversao-unidade';

// A QUANTIDADE DA ORDEM DE PRODUÇÃO NA UNIDADE DO RENDIMENTO DA FICHA (EST-R1-82 da auditoria do Estoque).
//
// A ordem guarda a quantidade E a unidade escolhida na gaveta ("1 kg", "2 porção"). A conta tratava a quantidade como PORÇÕES
// sempre que a ficha tinha porção, sem olhar a unidade: a ficha que rende 1 kg com porção de 100 g, numa ordem de "1 kg", dizia
// 1 kg produzido e baixava e dava entrada de 0,1 kg (1 porção). Agora a unidade entra na conta (V40):
//  • "porção" numa ficha com porção → a quantidade × a porção (100 g = 0,1 kg — `porcaoNoRendimento`, EST-R1-36);
//  • a unidade do rendimento ou uma que se converte nela (kg ↔ grama, litro ↔ ml, as conversões do rendimento da ficha) → a
//    quantidade × o fator (1 kg = 1 kg; 500 grama = 0,5 kg);
//  • "unidade" (o padrão de quem não escolhe — a ordem do atacado, a API, a tela antiga) e "porção" numa ficha sem porção, quando
//    não se convertem: o que sempre valeu — com porção, porções; sem porção, fichas inteiras (× o rendimento);
//  • qualquer outra unidade que não se converte no rendimento ("litro" numa ficha em kg) → recusa: não há conta certa.
//
// ⚠️ A MESMA regra vive em `frontend/src/lib/ordem-de-producao.ts` (a gaveta mostra a conta e só oferece as unidades que entram
//    nela). Mude os dois juntos: `frontend/scripts/check-ordem-de-producao.mjs` roda os mesmos casos nos dois e falha se diferirem.

/** O que a conta precisa da ficha: a unidade e o tamanho do rendimento, as conversões dele e a porção. */
export type FichaDaOrdem = {
  rendeEm: string;
  conversoes: Conversao[];
  rendimento: number;
  porcaoTamanho?: unknown;
  porcaoUnidade?: unknown;
};

/** O resultado: a quantidade no rendimento (e por qual caminho), ou o motivo da recusa. */
export type QuantidadeNoRendimento =
  | { quantidade: number; como: 'porcao' | 'medida' | 'fichas' }
  | { erro: 'porcao_sem_conversao' | 'unidade_sem_conversao' };

/** 12 algarismos significativos: tira o ruído do binário (0,1 × 3 = 0,30000000000000004) — V157. */
const limpa = (x: number) => Number(x.toPrecision(12));

export function quantidadeNoRendimento(quantidade: number, unidadeDaOrdem: unknown, ficha: FichaDaOrdem): QuantidadeNoRendimento {
  const porcao = porcaoNoRendimento(ficha.porcaoTamanho, ficha.porcaoUnidade, ficha.rendeEm, ficha.conversoes);
  if (porcao == null) return { erro: 'porcao_sem_conversao' };
  const u = chaveUnidade(unidadeDaOrdem) || 'unidade';
  if (u === 'porcao' && porcao > 0) return { quantidade: limpa(quantidade * porcao), como: 'porcao' };
  const fator = fatorParaEstoque(u, ficha.rendeEm, ficha.conversoes);
  if (fator != null) return { quantidade: limpa(quantidade * fator), como: 'medida' };
  if (u === 'unidade' || u === 'porcao') {
    if (porcao > 0) return { quantidade: limpa(quantidade * porcao), como: 'porcao' };
    const rend = Number(ficha.rendimento) || 0;
    return { quantidade: limpa(rend > 0 ? quantidade * rend : quantidade), como: 'fichas' };
  }
  return { erro: 'unidade_sem_conversao' };
}
