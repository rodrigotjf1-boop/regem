/**
 * A INTENÇÃO de uma operação de dinheiro aberta na tela (auditoria do Financeiro, rodada 2 — 29/11/2026).
 *
 * - O TURNO é o de quando a pessoa ABRIU o diálogo (FIN-R2-01): a tela de Retirada e a do Delivery recarregam o caixa a
 *   cada 15 s; se o turno A fecha e o B abre com o diálogo aberto, a confirmação mandava o id do B e o suprimento (ou a
 *   contagem do A) caía no B. Agora vai o id do A — o servidor recusa com "turno já fechado" — e a tela fecha o diálogo
 *   quando o turno muda.
 * - A CHAVE é uma por diálogo aberto (FIN-R2-02, 05, 06): o reenvio depois de a resposta se perder manda a mesma chave, e
 *   o servidor devolve o resultado do primeiro em vez de lançar de novo. Outra operação de verdade = outro diálogo, outra
 *   chave.
 *
 * Sem dependência de outros arquivos (o verificador `check:turno` carrega este arquivo sozinho): quem chama passa o gerador.
 */
export type IntencaoDoCaixa = { sessaoId: string | null; chave: string };

export function novaIntencao(sessaoId: string | null | undefined, gerarChave: () => string): IntencaoDoCaixa {
  return { sessaoId: sessaoId ?? null, chave: gerarChave() };
}

/** A intenção ainda vale para o turno que a tela mostra agora? (O turno mudou ou fechou → não.) */
export function intencaoValeParaOTurno(intencao: IntencaoDoCaixa | null | undefined, sessaoAtual: string | null | undefined): boolean {
  return !!intencao && !!intencao.sessaoId && intencao.sessaoId === (sessaoAtual ?? null);
}

/**
 * O RASCUNHO dos diálogos do caixa (valor, motivo, senha de quem libera, contagem, observação) é do turno em que foi
 * digitado (FIN-R2-01, rodada 3 — 29/11/2026). O diálogo já fechava quando o turno mudava, mas os campos guardavam o que
 * foi digitado para o A: reaberto no B, a confirmação mandava ao B o valor do A. Rascunho de outro turno (ou de quando não
 * havia turno) se descarta INTEIRO antes de abrir qualquer diálogo.
 */
export function rascunhoServeParaOTurno(turnoDoRascunho: string | null | undefined, turnoAtual: string | null | undefined): boolean {
  return !!turnoDoRascunho && turnoDoRascunho === (turnoAtual ?? null);
}

/**
 * Chaves que ficam até a operação dar certo, por alvo (o título do estorno): o clique de novo depois de uma falha de rede
 * reusa a chave (o servidor reconhece a repetição); depois do sucesso, o próximo clique é outra operação.
 */
export function chavesAteDarCerto(gerarChave: () => string) {
  const pendentes = new Map<string, string>();
  return {
    de(alvo: string): string {
      const ja = pendentes.get(alvo);
      if (ja) return ja;
      const nova = gerarChave();
      pendentes.set(alvo, nova);
      return nova;
    },
    concluir(alvo: string): void {
      pendentes.delete(alvo);
    },
  };
}
