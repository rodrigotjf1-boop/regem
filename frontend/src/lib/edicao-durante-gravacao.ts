// A EDIÇÃO FEITA DURANTE A GRAVAÇÃO NÃO SE PERDE (IMP-R3-10 da auditoria da Impressão, rodada 3, 30/11/2026). Em "Onde cada
// documento sai": marcar Delivery e Salvar; com a resposta ainda a caminho, marcar Balcão — a resposta (que confirma só o
// Delivery) substituía a tela inteira: o Balcão voltava desmarcado e o painel dizia que salvou.
//
// `naHora` = os valores da tela no clique de salvar; `agora` = os valores da tela quando a resposta chega; `gravados` = o que o
// servidor devolveu. O que a pessoa mudou DEPOIS do clique fica como ela deixou (e continua "ainda não salvo"); o resto passa a
// ser o gravado.

export function depoisDaGravacao<T>(chaves: readonly string[], naHora: Record<string, T>, agora: Record<string, T>, gravados: Record<string, T>): Record<string, T> {
  return Object.fromEntries(chaves.map((k) => [k, agora[k] !== naHora[k] ? agora[k] : gravados[k]]));
}
