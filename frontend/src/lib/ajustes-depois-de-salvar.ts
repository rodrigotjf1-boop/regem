// OS AJUSTES DEPOIS DE SALVAR, SEM PERDER O QUE A PESSOA MUDOU NO MEIO — PROMO-R1-48, auditoria de Promoções R1b (06/12/2026).
// Delivery › Marketing › Automáticas: com o salvar do "Aniversário ligado" ainda no caminho, a pessoa ligava o aviso do cashback;
// a resposta chegava e a tela trocava TODOS os campos pelo que o servidor devolveu — o cashback voltava a desligado e o contador
// dizia "0 alterações", sem ele ter ido a lugar nenhum. O `Ajustes` só trava os botões durante o salvar, não os campos; então a
// escolha é PRESERVAR: o campo que mudou DEPOIS do envio fica com o valor da pessoa (e segue como alteração pendente, contra o
// gravado); os outros ficam com o que o servidor gravou.

const igual = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Os valores da tela quando a resposta do salvar chega. `enviados` = os valores da tela no momento do envio; `agora` = os de
 * agora (com o que a pessoa mudou enquanto esperava); `gravados` = o que o servidor devolveu.
 */
export function valoresDepoisDeSalvar<V>(enviados: Record<string, V>, agora: Record<string, V>, gravados: Record<string, NoInfer<V>>): Record<string, V> {
  const saida: Record<string, V> = { ...gravados };
  for (const k of Object.keys(agora)) if (!igual(agora[k], enviados[k])) saida[k] = agora[k];
  return saida;
}
