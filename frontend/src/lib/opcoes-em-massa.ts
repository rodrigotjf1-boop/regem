// A alteração em MASSA das opções do catálogo (custo e exclusão) em lotes do tamanho que o servidor aceita — fora do componente
// para o verificador (`npm run check:estoque-telas`) conferir sem navegador. Auditoria do Estoque, EST-R1-49 (04/12/2026).

/** O teto de uma chamada em massa — o MESMO do servidor (`OPCOES_MASSA_MAX` em `produto.service.ts`; o verificador compara). */
export const OPCOES_MASSA_MAX = 5000;

export type ResultadoEmLotes = {
  /** Quantas o servidor disse que alterou, somando os lotes que deram certo. */
  feitas: number;
  /** Os ids dos lotes que deram certo (a tela tira só estes da seleção). */
  enviados: string[];
  /** Os ids que NÃO foram enviados por causa do erro (seguem selecionados). */
  faltaram: string[];
  erro?: string;
};

/**
 * Manda os ids em lotes de até `OPCOES_MASSA_MAX`, um depois do outro. O servidor recusa a lista acima do teto (400, sem alterar
 * nada); antes ele cortava calado em 5.000 e a 5.001ª ficava intacta com "sucesso". Um lote que falha para o envio: o que já foi
 * feito fica feito e a resposta diz quanto foi e quanto faltou.
 */
export async function emLotesDeOpcoes(ids: string[], enviar: (lote: string[]) => Promise<number>, tamanho = OPCOES_MASSA_MAX): Promise<ResultadoEmLotes> {
  const unicos = [...new Set(ids)];
  const enviados: string[] = [];
  let feitas = 0;
  for (let i = 0; i < unicos.length; i += tamanho) {
    const lote = unicos.slice(i, i + tamanho);
    try {
      feitas += await enviar(lote);
      enviados.push(...lote);
    } catch (e) {
      return { feitas, enviados, faltaram: unicos.slice(i), erro: e instanceof Error ? e.message : 'Erro ao aplicar' };
    }
  }
  return { feitas, enviados, faltaram: [] };
}

/** A frase do resultado: o que concluiu e, se parou no meio, quantas ficaram de fora e por quê. */
export function avisoDosLotes(r: ResultadoEmLotes, feito: string): { ok: boolean; texto: string } {
  if (!r.erro) return { ok: true, texto: `${r.feitas} opção(ões) ${feito}.` };
  const antes = r.enviados.length ? `${r.feitas} opção(ões) ${feito}; ` : '';
  return { ok: false, texto: `${antes}${r.faltaram.length} não foram alteradas (seguem selecionadas): ${r.erro}` };
}
