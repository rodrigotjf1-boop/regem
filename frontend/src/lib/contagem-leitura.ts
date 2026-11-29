// A leitura de cada produto na tela "Contar" e o aviso depois de salvar — fora do componente para o verificador
// (`npm run check:estoque-telas`) conferir sem navegador. Auditoria do Estoque, rodada 2 (29/11/2026).

/**
 * O intervalo da leitura de um produto (EST-R2-13). Contado marca a marca, a leitura vai da 1ª marca informada à última:
 * `contadoDesde` e `contadoEm`. Antes ia só a hora da última marca, e a venda entre as marcas voltava ao saldo — agora
 * o servidor vê o intervalo e pede a recontagem se algo se moveu nele. Sem marcas, vale a hora do último toque.
 */
export function intervaloDaLeitura(
  marcas: string[],
  digitado: Record<string, string> | undefined,
  marcaEm: Record<string, string> | undefined,
  contadoEm: string | undefined,
): { contadoDesde?: string; contadoEm?: string } {
  if (marcas.length < 2) return { contadoEm };
  const horas = marcas
    .filter((m) => (digitado?.[m] ?? '').trim() !== '' && !!marcaEm?.[m])
    .map((m) => marcaEm![m])
    .sort();
  if (!horas.length) return { contadoEm };
  return { contadoDesde: horas[0], contadoEm: horas[horas.length - 1] };
}

export type ItemParaRecontar = { itemId: string; motivo: 'leitura_mais_nova' | 'movimento_entre_marcas' | string };

/**
 * O aviso depois de salvar (EST-R2-12 e EST-R2-13): o produto que ficou SEM ajuste é dito pelo nome, com o porquê — é a
 * hora em que quem contou ainda pode recontar. Sem nada a recontar, o aviso de sempre (movimento durante a contagem).
 */
export function avisoDaContagem(
  r: { recontar?: ItemParaRecontar[]; itensComMovimento?: number } | null | undefined,
  ajuste: boolean,
  nomeDe: (itemId: string) => string,
): { tipo: 'sucesso' | 'atencao'; texto: string } {
  const recontar = Array.isArray(r?.recontar) ? r!.recontar! : [];
  if (recontar.length) {
    const partes = recontar.map((x) =>
      `${nomeDe(x.itemId)} (${x.motivo === 'leitura_mais_nova' ? 'outra contagem mais nova já conferiu este produto' : 'houve venda ou produção entre as marcas'})`,
    );
    return {
      tipo: 'atencao',
      texto: `Contagem salva, mas ${recontar.length === 1 ? 'este produto ficou' : `${recontar.length} produtos ficaram`} sem ajuste — conte de novo: ${partes.join('; ')}.`,
    };
  }
  const moveram = Number(r?.itensComMovimento) || 0;
  if (ajuste && moveram > 0)
    return {
      tipo: 'atencao',
      texto: `Contagem salva, mas ${moveram} item(ns) tiveram venda ou produção durante a contagem. O ajuste desses pode estar errado — confira o saldo.`,
    };
  return { tipo: 'sucesso', texto: ajuste ? 'Contagem salva e estoque ajustado.' : 'Contagem salva.' };
}
