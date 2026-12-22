// O PEDIDO QUE TROCOU DE CANAL TROCA DE KDS (21/12/2026, sobre a RE-8 da C9). Com um KDS por canal, mudar só a origem do
// cartão não bastava: a retirada que virou entrega ficava parada na Fritadeira do balcão, que não mostra entrega — escondida e
// segurando o "pronto" do pedido. Aqui mora a CONTA, pura (sem banco): dados os cartões abertos da venda e para onde cada linha
// vai no canal novo, diz qual cartão vai para qual KDS. Quem lê, trava e grava é `ProducaoPedidoService.trocarOrigemDaVenda`.
//
// • Cada cartão que precisa sair vai para o KDS EQUIVALENTE: o que marcou os mesmos produtos (Montagem do balcão → Montagem do
//   delivery); no empate, o que divide mais linhas do pedido. Assim ele leva a etapa em que estava ("em preparo" não volta).
// • Nenhuma linha se perde nem se repete num KDS: o destino que ficou sem cartão ganha uma cópia; o cartão que ficou sem destino
//   é absorvido pelos que receberam as linhas dele, e quem absorve fica na etapa MENOS adiantada (o que falta fazer, falta).
// • O cartão que pode ficar (o KDS atende os dois canais) não se mexe, e o que ele já cobre não se repete.

export type EtapaDoCartao = 'recebido' | 'preparo' | 'pronto';
const ORDEM: EtapaDoCartao[] = ['recebido', 'preparo', 'pronto'];
const menosAdiantada = (a: EtapaDoCartao, b: EtapaDoCartao) => (ORDEM.indexOf(a) <= ORDEM.indexOf(b) ? a : b);

/** Para onde a linha vai no canal novo: o id de um KDS, o cartão comum (sem destino) ou o papel. */
export const COMUM = 'comum';
export const PAPEL = 'papel';

export interface CartaoNaTroca {
  id: string;
  /** Precisa sair de onde está (o KDS não atende o canal novo, ou o canal novo é por estações e ele é o cartão comum). */
  sai: boolean;
  etapa: EtapaDoCartao;
  /** A PRIMEIRA estação dele no canal antigo (a do produto), para achar a equivalente. Nula = o cartão comum. */
  estacao: string | null;
  /** O que este cartão, ficando, já cobre no canal novo (o KDS dele, os que ele já passou, ou o cartão comum). */
  cobre: string[];
  /** As linhas vivas dele. */
  linhas: string[];
}

export interface PassoDaTroca {
  destino: string;
  /** O cartão que vai para lá; com `copia`, ele fica (ou vai a outro destino) e nasce um cartão novo a partir dele. */
  cartao: string;
  copia: boolean;
  etapa: EtapaDoCartao;
  /** As linhas que o cartão do destino leva e de qual cartão cada uma vem. */
  linhas: { linha: string; de: string }[];
}

export function planejarTrocaDeCanal(o: {
  cartoes: CartaoNaTroca[];
  destinos: Map<string, string[]>;
  /** O quanto o KDS novo equivale ao antigo (0 a 1). */
  semelhanca: (antigo: string | null, novo: string) => number;
}): { passos: PassoDaTroca[]; absorvidos: string[] } {
  // 1. O que cada destino precisa receber: as linhas roteadas para ele, menos as que um cartão que fica já cobre.
  const precisa = new Map<string, Set<string>>();
  for (const c of o.cartoes)
    for (const linha of c.linhas)
      for (const destino of o.destinos.get(linha) ?? []) {
        if (o.cartoes.some((x) => !x.sai && x.cobre.includes(destino) && x.linhas.includes(linha))) continue;
        // O papel e o cartão comum são a reserva do que SAI do KDS: o cartão que fica já tem onde ser feito.
        if (!c.sai && (destino === PAPEL || destino === COMUM)) continue;
        precisa.set(destino, (precisa.get(destino) ?? new Set<string>()).add(linha));
      }

  // 2. Quem vai para onde: o melhor par primeiro, um destino por cartão. A ordem é total (V168): a semelhança, as linhas em
  // comum, a ordem dos cartões e a dos destinos.
  const ordemDestino = [...precisa.keys()];
  const pares = o.cartoes.flatMap((c, i) =>
    ordemDestino.flatMap((destino, j) => {
      const comuns = c.linhas.filter((l) => precisa.get(destino)!.has(l)).length;
      const semelhanca = destino === PAPEL ? -1 : destino === COMUM ? 0 : o.semelhanca(c.estacao, destino);
      return comuns ? [{ c, destino, comuns, semelhanca, i, j }] : [];
    }),
  );
  pares.sort((a, b) => b.semelhanca - a.semelhanca || b.comuns - a.comuns || a.i - b.i || a.j - b.j);
  const dono = new Map<string, { cartao: CartaoNaTroca; copia: boolean }>();
  const usados = new Set<string>();
  for (const p of pares)
    if (p.c.sai && !dono.has(p.destino) && !usados.has(p.c.id)) {
      dono.set(p.destino, { cartao: p.c, copia: false });
      usados.add(p.c.id);
    }
  // O destino que sobrou nasce de uma cópia do melhor par (de preferência, de um cartão que sai).
  for (const p of [...pares.filter((x) => x.c.sai), ...pares]) if (!dono.has(p.destino)) dono.set(p.destino, { cartao: p.c, copia: true });

  // 3. O que cada um leva e em que etapa fica.
  const absorvidos = o.cartoes.filter((c) => c.sai && !usados.has(c.id));
  const passos = ordemDestino.map((destino): PassoDaTroca => {
    const { cartao, copia } = dono.get(destino)!;
    const linhas = [...precisa.get(destino)!].map((linha) => ({
      linha,
      de: cartao.linhas.includes(linha) ? cartao.id : o.cartoes.find((c) => c.linhas.includes(linha))!.id,
    }));
    const deQuem = new Set(linhas.map((l) => l.de));
    // A linha que vem de um cartão que FICA (o KDS novo que o canal antigo não tinha) começa do zero: ninguém fez a parte dele.
    const etapaDe = (c: CartaoNaTroca): EtapaDoCartao => (c.sai ? c.etapa : 'recebido');
    let etapa = etapaDe(cartao);
    for (const c of o.cartoes)
      if (deQuem.has(c.id) || (absorvidos.includes(c) && c.linhas.some((l) => precisa.get(destino)!.has(l)))) etapa = menosAdiantada(etapa, etapaDe(c));
    return { destino, cartao: cartao.id, copia, etapa, linhas };
  });
  return { passos, absorvidos: absorvidos.map((c) => c.id) };
}

/** O quanto duas listas marcadas (produtos e setores de dois KDS) coincidem: o que têm em comum sobre o total. */
export function semelhancaDasMarcas(a: ReadonlySet<string> | undefined, b: ReadonlySet<string> | undefined): number {
  if (!a?.size || !b?.size) return 0;
  const comuns = [...a].filter((x) => b.has(x)).length;
  return comuns / (a.size + b.size - comuns);
}
