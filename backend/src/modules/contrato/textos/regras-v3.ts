import { aceite } from './clausulas-v3';
import { DocumentoMontado } from './comum';
import { DadosDasRegrasV2, regulamentoInternoV2 } from './regras-v2';

// O REGULAMENTO INTERNO, versão 3 (20/12/2026): o mesmo da versão 2 — o texto da loja, "Como este regulamento vale" e o resumo
// —, com o aviso de aceite da versão 3: de quem tem menos de 18 anos, também a frase do responsável legal, que assina junto
// (`clausulas-v3.ts`). NÃO MUDE ESTE ARQUIVO: texto novo = `regras-v4.ts`.

export const VERSAO_REGRAS_V3 = 'regras-v3';

export interface DadosDasRegrasV3 extends DadosDasRegrasV2 {
  menor18: boolean;
}

export function regulamentoInternoV3(d: DadosDasRegrasV3): DocumentoMontado {
  return { ...regulamentoInternoV2(d), versao: VERSAO_REGRAS_V3, aceite: aceite('regulamento', d.nome, d.menor18) };
}
