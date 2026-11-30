// A TENTATIVA DE LEITURA do código da etiqueta (EST-R3-04 da auditoria do Estoque, rodada 3) — fora do componente para o
// verificador (`npm run check:estoque-telas`) conferir sem navegador.
//
// A resposta da 1ª leitura se perdia e o leitor mandava o MESMO código de novo: a 2ª chamada baixava (consumido) o pote que a
// 1ª tinha acabado de abrir. Agora cada tentativa leva uma chave: repetir o envio do mesmo código (a resposta não chegou) leva a
// MESMA chave — o servidor devolve o que a 1ª fez; depois da resposta boa a tentativa acaba, e a próxima leitura (mesmo que do
// mesmo código, de propósito) leva outra chave.

export type TentativaDeLeitura = { codigo: string; chave: string };

/** A tentativa deste envio: a mesma de antes se o código é o mesmo e ela não terminou; senão, uma nova. */
export function tentativaDaLeitura(anterior: TentativaDeLeitura | null, codigo: string, novaChave: () => string): TentativaDeLeitura {
  const c = codigo.trim();
  return anterior && anterior.codigo === c ? anterior : { codigo: c, chave: novaChave() };
}
