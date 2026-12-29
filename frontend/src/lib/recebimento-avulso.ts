// O recebimento avulso (a nota sem pedido) na aba Recebimento — auditoria do Estoque, rodada 2 (29/11/2026).
//
// EST-R2-19: a confirmação dizia "estoque atualizado" sempre, mesmo quando nada chegou (a quantidade recebida em branco vira
// zero, o documento fica conferido e o estoque não muda). A mensagem agora sai do `entradas` que a API devolve: com zero,
// diz que o documento foi conferido e que nenhuma unidade entrou no estoque.
//
// Decisão do dono "Nota avulsa repetida" (seguida a recomendada): o mesmo número de nota digitado à mão para o mesmo fornecedor
// não é uma chave inequívoca (duas notas diferentes podem ter o mesmo número), então não bloqueia — o diálogo de confirmar
// MOSTRA a coincidência, para a pessoa conferir antes de dar a segunda entrada.

/**
 * A validade de uma linha da nota avulsa como vai ao servidor (EST-R3-01, auditoria do Estoque, rodada 3): o produto com
 * "Validade obrigatória no recebimento" leva a data, "sem validade" ou "não sei" (a validade fica pendente no lote) — a mesma regra
 * do pedido de compra. Antes a nota avulsa confirmava esse produto sem data, sem lote e sem pendência. Nos outros, a data é opcional.
 */
export function validadeDaLinha(
  l: { validade: string; escolhaValidade?: 'data' | 'sem' | 'naoSei' },
  obrigatoria: boolean,
): { validade?: string; validadeIndefinida?: true; validadePendente?: true } {
  if (obrigatoria && l.escolhaValidade === 'sem') return { validadeIndefinida: true };
  if (obrigatoria && l.escolhaValidade === 'naoSei') return { validadePendente: true };
  return l.validade ? { validade: l.validade } : {};
}

/**
 * Os números da nota antes de salvar (EST-R1-41, auditoria do Estoque, prompt único): o custo −R$ 30 deixava o custo médio em
 * −R$ 10 e a quantidade −10 fechava a nota sem movimento. Esperado, recebido e custo: em branco ou número ≥ 0 — o zero vale (o "não
 * veio" e a bonificação, R$ 0). Devolve a frase do primeiro problema, ou null. O servidor confere de novo (DTO e serviço).
 */
export function problemaNosNumeros(linhas: { qtdEsperada: string; qtdRecebida: string; custoUnitario: string }[]): string | null {
  const campos = [
    ['qtdEsperada', 'a quantidade esperada'],
    ['qtdRecebida', 'a quantidade recebida'],
    ['custoUnitario', 'o custo unitário'],
  ] as const;
  for (const [i, l] of linhas.entries()) {
    for (const [campo, rotulo] of campos) {
      const v = String(l[campo] ?? '').trim();
      if (!v) continue;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0)
        return `Na linha ${i + 1}, ${rotulo} está com valor negativo ou inválido. Quantidade e custo não podem ser negativos (custo R$ 0 vale para bonificação).`;
    }
  }
  return null;
}

/** A frase do aviso depois de confirmar, pelo número de entradas que o servidor gravou. `devolvidas`: as bebidas que voltaram ao vendedor. */
export function mensagemDaConfirmacao(entradas: unknown, devolvidas: unknown = 0): string {
  const n = Number(entradas);
  if (Number(devolvidas) > 0) return `${n > 0 ? `Recebimento confirmado: ${n} ${n === 1 ? 'entrada' : 'entradas'} no estoque.` : 'Nada entrou no estoque.'} Deixe separado o que volta ao vendedor.`;
  if (!Number.isFinite(n)) return 'Recebimento confirmado.';
  if (n <= 0) return 'Recebimento conferido — nenhuma unidade chegou, o estoque não mudou.';
  return `Recebimento confirmado — ${n} ${n === 1 ? 'entrada' : 'entradas'} no estoque.`;
}

/** O número da nota como chave de comparação: só os dígitos sem os zeros da frente; sem dígito nenhum, o texto sem espaço. */
export function chaveDoNumero(ref: unknown): string {
  const texto = String(ref ?? '').trim();
  if (!texto) return '';
  const digitos = texto.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  return digitos || texto.toLowerCase().replace(/\s+/g, '');
}

type NotaParecida = { id: string; notaRef?: string | null; data?: string | null; status?: string | null };

/**
 * A outra nota avulsa do mesmo fornecedor com o mesmo número, ou null — a que o SERVIDOR achou (`parecida` da lista de
 * `GET /recebimentos`). EST-R1-42 (auditoria do Estoque, prompt único): antes a tela procurava só nas notas da lista que tinha,
 * filtrada pelo período (a nota 000702 de 30/11 sumia com o filtro de dezembro) e pelo NOME do fornecedor (dois fornecedores com o
 * mesmo nome davam o aviso à toa). O servidor procura em qualquer data, pelo id do fornecedor e pelo número normalizado
 * (`chaveDoNumeroSql`, a mesma régua do `chaveDoNumero` acima). Servidor antigo (sem o campo): nenhum aviso — nunca o da lista.
 */
export function notaParecida(alvo: { parecida?: NotaParecida | null }): NotaParecida | null {
  const p = alvo?.parecida;
  return p && typeof p === 'object' && p.id ? p : null;
}

/**
 * A validade de uma linha no DETALHE da nota (EST-R1-86, auditoria do Estoque, rodada 1 de 06/12/2026): "não sei" e "sem validade"
 * são diferentes no banco, mas o detalhe devolvia só a data nula e a tela mostrava o mesmo traço nas duas. Agora o servidor manda
 * os dois estados e a linha diz qual item ainda precisa de conferência: "validade a confirmar" (o texto aprovado pelo dono em 04/12,
 * o mesmo da aba Validades e da aba Pedidos) ou "sem validade" (a escolha explícita). Com a data, ou sem nada escolhido: `null` (a
 * tela mostra a data, ou o traço).
 */
export function seloDaValidadeNaNota(l: { validade?: unknown; validadePendente?: unknown; validadeIndefinida?: unknown }): {
  texto: string;
  tom: 'aviso' | 'neutro';
} | null {
  if (l?.validade) return null;
  if (l?.validadePendente === true) return { texto: 'validade a confirmar', tom: 'aviso' };
  if (l?.validadeIndefinida === true) return { texto: 'sem validade', tom: 'neutro' };
  return null;
}
