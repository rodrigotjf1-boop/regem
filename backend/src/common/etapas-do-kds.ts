// AS ETAPAS DO CARTÃO DA COZINHA — a próxima etapa de um cartão na loja (auditoria do KDS, prompt único, rodada 1, KDS-R1-44).
//
// Desligar a etapa "Em preparo" (Configurações › Produção) deixava preso o cartão que já estava nela: o avanço procurava a
// etapa dele no fluxo da loja, não achava e respondia "Pedido já concluído." — o cartão só saía religando a etapa. A tela já
// mostrava "Pronto" nele (`proximaAcaoNaEstacao`, `frontend/src/lib/kds-fila.ts`). Agora a próxima etapa segue a ORDEM fixa e
// para na seguinte que a loja usa — a mesma regra dos dois lados (V74); o `check:kds` compara as duas em todas as combinações.
// Puro, sem dependências: a tela importa este arquivo no check.

/** As etapas do cartão da cozinha, na ordem. `recebido` e `pronto` sempre existem; `preparo` e `entregue` a loja escolhe. */
export const ORDEM_DAS_ETAPAS = ['recebido', 'preparo', 'pronto', 'entregue'] as const;

/** O fluxo da loja: as etapas que ela usa, na ordem (ausente = usa). */
export function fluxoDaLoja(o: { usaPreparo?: boolean | null; usaEntregue?: boolean | null }): string[] {
  return ORDEM_DAS_ETAPAS.filter((e) => (e === 'preparo' ? o.usaPreparo !== false : e === 'entregue' ? o.usaEntregue !== false : true));
}

/**
 * A próxima etapa do cartão: a primeira DEPOIS da etapa dele, na ordem fixa, que a loja usa. O cartão numa etapa que a loja
 * desligou depois (o "em preparo" desligado com cartões nele) sai para a seguinte ligada. null = não há próxima (concluído) ou
 * a etapa é desconhecida (o cancelado, por exemplo).
 */
export function proximaEtapa(fluxo: readonly string[], status: string): string | null {
  const pos = (ORDEM_DAS_ETAPAS as readonly string[]).indexOf(status);
  if (pos < 0) return null;
  return ORDEM_DAS_ETAPAS.slice(pos + 1).find((e) => fluxo.includes(e)) ?? null;
}

/** O motivo de o cartão não ter próxima etapa — o real (antes era sempre "Pedido já concluído."). */
export function motivoSemProximaEtapa(status: string): string {
  return (ORDEM_DAS_ETAPAS as readonly string[]).includes(status)
    ? 'Pedido já concluído.'
    : `O cartão está numa etapa que o KDS não conhece (${String(status).slice(0, 40)}).`;
}
