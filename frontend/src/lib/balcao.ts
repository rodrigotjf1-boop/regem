// Regras puras da venda do balcão (sem tela): busca de produto, divisão da conta e troco.
// Todo dinheiro é contado em CENTAVOS inteiros — R$ 100,00 por 3 pessoas tem de fechar em
// 33,34 + 33,33 + 33,33, nunca em três 33,33. Conferido por `scripts/check-balcao.mjs`.

import type { AvisoQueSeguiu } from './aviso-da-conta';

export const centavos = (n: number | string | null | undefined): number => Math.round(Number(n || 0) * 100);

// "50" · "50,5" · "1.250,00" · "1.250" → número. O que não dá para ler (ou é negativo) vira 0. A MESMA regra de
// `lib/valor-digitado.ts` (o `check:valor` compara os dois): ponto de milhar só em grupos de 3, vírgula decimal — antes,
// "1.250" virava R$ 1,25 e "12.34,56" virava R$ 1.234,56 no dividir conta (PDV-C-04 da revisão de 25/11/2026).
export function valorDigitado(txt: string | number | null | undefined): number {
  if (typeof txt === 'number') return Number.isFinite(txt) && txt > 0 ? Math.round(txt * 100) / 100 : 0;
  const s = String(txt ?? '').replace(/R\$/gi, '').replace(/\s+/g, '');
  if (!s) return 0;
  let normal: string;
  if (s.includes(',')) {
    const [inteira, ...resto] = s.split(',');
    if (resto.length !== 1 || (inteira.includes('.') && !/^-?\d{1,3}(\.\d{3})+$/.test(inteira))) return 0;
    normal = `${inteira.replace(/\./g, '')}.${resto[0]}`;
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) normal = s.replace(/\./g, '');
  else normal = s;
  if (!/^-?\d+(\.\d+)?$/.test(normal)) return 0;
  const n = Math.round(Number(normal) * 100) / 100;
  return n > 0 ? n : 0;
}

/**
 * A forma de pagamento que a tela de cobrar já traz marcada (ERR-2124, 30/12/2026): NENHUMA — quem cobra diz a de cada cliente. Antes o
 * Balcão guardava a forma da venda anterior, e o "Dividir conta" por valor abria com as duas primeiras do cadastro (Dinheiro e Voucher na
 * loja piloto): quem só confirmava gravava a forma errada, e o fechamento não batia forma por forma. Com uma forma só no cadastro não há
 * o que escolher, e ela vem marcada.
 */
export function formaDeInicio<T>(formas: readonly T[]): T | undefined {
  return formas.length === 1 ? formas[0] : undefined;
}

// Partes iguais: o centavo que sobra fica com as primeiras pessoas.
export function partesIguais(total: number, pessoas: number): number[] {
  const n = Math.max(1, Math.floor(pessoas));
  const c = centavos(total);
  const base = Math.floor(c / n);
  const sobra = c - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < sobra ? 1 : 0)) / 100);
}

// Por item: `linhas[i]` é o valor da linha i do pedido e `donos[i]` quem a paga (índice da pessoa),
// ou null = todos (a linha é dividida por igual). A taxa de serviço entra na proporção do que cada
// um consumiu; o centavo que sobra dela vai para quem consumiu mais. A soma fecha em linhas + serviço.
export function partesPorItem(linhas: number[], donos: (number | null)[], pessoas: number, servico = 0): number[] {
  const n = Math.max(1, Math.floor(pessoas));
  const c: number[] = Array(n).fill(0);
  linhas.forEach((valor, i) => {
    const dono = donos[i];
    if (dono == null || dono < 0 || dono >= n) partesIguais(valor, n).forEach((x, p) => (c[p] += centavos(x)));
    else c[dono] += centavos(valor);
  });
  const s = centavos(servico);
  const base = c.reduce((a, x) => a + x, 0);
  if (s > 0 && base > 0) {
    let dado = 0;
    const extra = c.map((x) => {
      const y = Math.floor((s * x) / base);
      dado += y;
      return y;
    });
    const ordem = c.map((x, i) => [x, i] as const).sort((a, b) => b[0] - a[0]);
    for (let i = 0, resto = s - dado; resto > 0; i = (i + 1) % ordem.length, resto--) extra[ordem[i][1]]++;
    extra.forEach((x, i) => (c[i] += x));
  }
  return c.map((x) => x / 100);
}

// Notas que o cliente costuma entregar para pagar `total` (no máximo 4, sem repetir).
export function notasSugeridas(total: number): number[] {
  if (!(total > 0)) return [];
  const s = new Set<number>();
  for (const nota of [5, 10, 20, 50, 100, 200]) s.add(Math.ceil(total / nota) * nota);
  return [...s].sort((a, b) => a - b).slice(0, 4);
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const junto = (s: string) => semAcento(s).replace(/[^a-z0-9]/g, '');

// Busca do balcão. Ordem: código exato · começo do nome · começo do código · iniciais ("xb" acha
// "X-Burger") · trecho no meio do nome. Empate fica na ordem do cadastro (a busca não reordena).
export function buscarProdutos<T extends { nome: string; codigo?: string | null }>(produtos: T[], texto: string, limite = 60): T[] {
  const q = junto(texto);
  if (!q) return [];
  const pontos = (p: T): number => {
    const nome = junto(p.nome);
    const cod = junto(p.codigo ?? '');
    if (cod && cod === q) return 0;
    if (nome.startsWith(q)) return 1;
    if (cod && cod.startsWith(q)) return 2;
    const iniciais = semAcento(p.nome).split(/[^a-z0-9]+/).filter(Boolean).map((w) => w[0]).join('');
    if (iniciais.startsWith(q)) return 3;
    if (nome.includes(q)) return 4;
    return 99;
  };
  return produtos
    .map((p, i) => [pontos(p), i, p] as const)
    .filter(([s]) => s < 99)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .slice(0, limite)
    .map(([, , p]) => p);
}

// Identidade de uma linha do pedido: mesmo produto, tamanho, escolhas e observação = mesma linha
// (as quantidades somam). A ordem em que os adicionais foram tocados não muda a linha.
export function chaveDoItem(i: { produtoId: string; variacaoId?: string | null; complementos?: string[]; observacao?: string | null }): string {
  return `${i.produtoId}:${i.variacaoId ?? ''}:${(i.complementos ?? []).slice().sort().join(',')}:${i.observacao ?? ''}`;
}

/**
 * Onde o cliente come (mig 310), pelos botões Mesa e Viagem do Balcão: "local" (comer na loja) ou "viagem" — a tela liga um
 * e desliga o outro; se os dois chegassem ligados, vale a viagem (a embalagem muda). O botão Mesa existe com ou sem o módulo
 * "Mesas e comandas" (pedido do dono, 22/12/2026); o número da mesa é à parte e só com o módulo. O servidor aceita os dois
 * valores (`VendaBalcaoDto.consumo`) e põe MESA ou VIAGEM no alto da via da cozinha (`marcaDoConsumo`).
 */
export function consumoDoPedido(o: { naMesa: boolean; viagem: boolean }): 'local' | 'viagem' | undefined {
  return o.viagem ? 'viagem' : o.naMesa ? 'local' : undefined;
}

/** O nome do pedido em espera: "Mesa 12" (com o módulo de mesas e o número), "Mesa", "Viagem" ou "Balcão". */
export function rotuloDoPedidoGuardado(p: { naMesa: boolean; mesa?: string | null; viagem?: boolean }, mesasAtivo: boolean): string {
  if (p.naMesa) return mesasAtivo && p.mesa?.trim() ? `Mesa ${p.mesa.trim()}` : 'Mesa';
  return p.viagem ? 'Viagem' : 'Balcão';
}

/** A pílula dos produtos sem categoria (ou de categoria que não existe mais). */
export const SEM_CATEGORIA = '_sem';

/** O produto com a categoria principal e o "Também aparece em" (mig 610) — o que `GET /produtos` devolve. */
export type ProdutoComCategorias = { categoriaId?: string | null; categoriasExtras?: string[] | null; categoriaNome?: string | null };

/**
 * As categorias em que o produto aparece no balcão (PDV, garçom, mesas, novo pedido): a principal primeiro e depois as do
 * "Também aparece em" (mig 610) — o MESMO produto em cada uma (mesmo código, preço e estoque; a venda é dele).
 */
export function categoriasDoProduto(p: ProdutoComCategorias): (string | null)[] {
  const principal = p.categoriaId ?? null;
  const extras = Array.isArray(p.categoriasExtras) ? p.categoriasExtras.filter((c) => !!c && c !== principal) : [];
  return [principal, ...extras];
}

/**
 * A grade do balcão agrupada pela categoria em que cada produto aparece, na ordem dos produtos: o produto com "Também aparece
 * em" entra no grupo de cada categoria dele que a pílula mostra (`naPilula`); o mesmo grupo nunca o repete.
 */
export function gruposPorCategoria<P extends ProdutoComCategorias>(
  produtos: P[],
  nomePorId: ReadonlyMap<string, string>,
  naPilula: (categoriaId: string | null) => boolean,
): { nome: string; itens: P[] }[] {
  const grupos = new Map<string, { nome: string; itens: P[] }>();
  for (const p of produtos) {
    for (const c of categoriasDoProduto(p)) {
      // A extra que esta tela não conhece (categoria desligada, fora da lista) não abre grupo nem cai em "Sem categoria":
      // só a principal desconhecida vai para lá, como sempre foi.
      if (c !== (p.categoriaId ?? null) && (!c || !nomePorId.has(c))) continue;
      if (!naPilula(c)) continue;
      const chave = c ?? SEM_CATEGORIA;
      let g = grupos.get(chave);
      if (!g) {
        const nome = c ? nomePorId.get(c) ?? (c === p.categoriaId ? p.categoriaNome : null) ?? 'Categoria' : 'Sem categoria';
        g = { nome, itens: [] };
        grupos.set(chave, g);
      }
      if (!g.itens.includes(p)) g.itens.push(p);
    }
  }
  return [...grupos.values()];
}

/**
 * As categorias do balcão SEM o "Todos" (pedido do dono, 16/11/2026): a tela abre na PRIMEIRA categoria — na ordem dada
 * (a ordem pessoal do PDV) — que tem produto, e a escolhida vale enquanto existir. O produto de SUBcategoria conta na
 * categoria de cima dela (antes só o "Todos" o mostrava); o produto sem categoria, ou de categoria apagada, vai para
 * `SEM_CATEGORIA` — a tela mostra essa pílula só quando há algum (senão ele só sairia na busca).
 * `topo`: as categorias de topo, na ordem da tela; `todas`: todas, com o pai; `escolhida`: a clicada ('' = nenhuma ainda).
 */
export function categoriasDoBalcao(
  topo: { id: string }[],
  todas: { id: string; parentId?: string | null }[],
  produtos: ProdutoComCategorias[],
  escolhida: string,
): { atual: string; semCategoria: boolean; topoDe: (categoriaId: string | null | undefined) => string } {
  const idsDeTopo = new Set(topo.map((c) => c.id));
  const paiDe = new Map(todas.map((c) => [c.id, c.parentId ?? null] as const));
  const topoDe = (categoriaId: string | null | undefined): string => {
    let atual = categoriaId ?? null;
    for (let i = 0; i < 10 && atual && paiDe.get(atual); i++) atual = paiDe.get(atual) ?? null;
    return atual && idsDeTopo.has(atual) ? atual : SEM_CATEGORIA;
  };
  // O produto conta em cada categoria em que aparece — a principal e as do "Também aparece em" (mig 610).
  // A extra que não chega a uma categoria de cima desta tela não conta (nunca abre a pílula "Sem categoria").
  const comProduto = new Set(
    produtos.flatMap((p) => [
      topoDe(p.categoriaId),
      ...categoriasDoProduto(p).slice(1).map(topoDe).filter((t) => t !== SEM_CATEGORIA),
    ]),
  );
  const semCategoria = comProduto.has(SEM_CATEGORIA);
  const vale = escolhida === SEM_CATEGORIA ? semCategoria : idsDeTopo.has(escolhida);
  const atual = escolhida && vale
    ? escolhida
    : (topo.find((c) => comProduto.has(c.id))?.id ?? (semCategoria ? SEM_CATEGORIA : (topo[0]?.id ?? '')));
  return { atual, semCategoria, topoDe };
}

// ── TEF (a maquininha) na venda do balcão — auditoria do Financeiro, rodada 1 (28/11/2026) ──

/** A forma que vai à maquininha: o TIPO da forma escolhida (FIN-R1-05 — o "Cartão de débito" saía como crédito). */
export function formaDaMaquininha(tipo?: string | null): 'credito' | 'debito' | 'pix' {
  return tipo === 'debito' || tipo === 'pix' ? tipo : 'credito';
}

/** A forma vai à maquininha (TEF)? Cartão de crédito, débito e Pix, com o TEF ligado. */
export const vaiAMaquininha = (tipo?: string | null): boolean => tipo === 'credito' || tipo === 'debito' || tipo === 'pix';

/**
 * A cobrança SEM VENDA (de antes da atualização do sistema): sem a chave da venda e sem comanda — a MESMA regra do servidor
 * (`backend/src/modules/tef/cobranca-sem-venda.ts`, V74). Rodada 13 (FIN-R13-01): a que volta na criação (a repetição de uma chave
 * antiga) ou no tempo esgotado (`cancelado: false`) não é desta venda — o PDV para e mostra o aviso do painel TEF, nunca espera por ela.
 * Rodada 14 (FIN-R14-05): também a que volta na CONSULTA da sessão restaurada (`conferirCobrancasDaVenda`, por id e por chave). Só a
 * linha que o servidor devolve (com o campo `chaveVenda`, mesmo nulo) — o objeto sem o campo não é a cobrança do servidor.
 */
export const cobrancaSemVenda = (c: { chaveVenda?: string | null; comandaId?: string | null } | null | undefined): boolean =>
  !!c && typeof c === 'object' && 'chaveVenda' in c && !c.chaveVenda && !c.comandaId;

/** O que o aviso "sem venda → painel TEF" mostra de uma cobrança sem venda (a mesma forma do `details.cobrancas` do servidor). */
export type CobrancaSemVendaNaTela = { id: string; valor: number; forma: string; status: string; criadoEm?: string; nsu: string | null };
export const resumoDaSemVenda = (x: any): CobrancaSemVendaNaTela => ({
  id: String(x?.id ?? ''),
  valor: Number(x?.valor),
  forma: String(x?.forma ?? ''),
  status: String(x?.status ?? ''),
  criadoEm: x?.criadoEm ?? undefined,
  nsu: x?.nsu ?? null,
});

/**
 * O erro que a tela levanta quando ACHA uma cobrança sem venda (na criação, na consulta, no tempo esgotado ou na sessão restaurada): o
 * mesmo formato do 409 `TEF_COBRANCA_SEM_VENDA` do servidor — o `catch` do recebimento abre o mesmo aviso do painel TEF.
 */
export function erroDaCobrancaSemVenda(cobrancas: CobrancaSemVendaNaTela[]): Error & { code: string; details: { cobrancas: CobrancaSemVendaNaTela[] } } {
  return Object.assign(
    new Error(
      'Há cobrança na maquininha de antes da atualização do sistema, sem venda ligada. Um gestor confere em Financeiro › TEF / maquininha. Nada foi cobrado agora.',
    ),
    { code: 'TEF_COBRANCA_SEM_VENDA', details: { cobrancas } },
  );
}

/**
 * Uma cobrança da maquininha que já existe para a venda em curso — uma por PARTE eletrônica do pagamento (a forma única é a
 * parte 0; na conta dividida, cada cartão/Pix tem a sua, decisão do dono "TEF na venda dividida", 29/11/2026).
 * `aprovado` = conferida na API; `desconhecida` = a espera acabou sem dar para conferir o resultado (rede): ninguém sabe se o
 * cliente foi cobrado, então a venda não segue até conferir (FIN-R2-25).
 */
export type CobrancaDaMaquininha = {
  /** '' = a criação foi enviada e a resposta não chegou (FIN-R3-01): só a `chave` a acha no servidor. */
  id: string;
  /** A chave que o PDV gerou ANTES da primeira requisição (venda + parte + tentativa): a repetição devolve a mesma cobrança. */
  chave?: string;
  parte: number;
  centavos: number;
  formaId: string;
  situacao: 'aprovado' | 'desconhecida';
  /**
   * A consulta achou uma cobrança SEM VENDA (FIN-R14-05): ela não é desta venda — a tela a tira da lista e abre o aviso do painel TEF
   * (nunca o genérico "pagamento sem resposta"). Nunca vai à sessão da aba.
   */
  semVenda?: CobrancaSemVendaNaTela;
};

/** A chave de uma tentativa de cobrança: a da venda, a parte e um sufixo novo a cada tentativa (FIN-R3-01). */
export const chaveDaCobranca = (chaveDaVenda: string, parte: number, sufixo: string): string =>
  `${chaveDaVenda}:p${parte}:${sufixo}`.replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 120);

/**
 * Confere na API as cobranças que já existem para a venda em curso (FIN-R1-04, FIN-R2-09/25, FIN-R3-01). A aprovada vale; a
 * negada ou cancelada sai; a que ainda está na maquininha, ou que não deu para ler, fica "sem resposta conferida". A que só
 * tem a CHAVE (a resposta da criação se perdeu) é procurada por ela, sem criar nada: achou → segue como as outras, com o id;
 * a API diz que não existe → a criação não chegou e nada foi à maquininha (sai); não deu para perguntar → sem resposta.
 */
export async function conferirCobrancasDaVenda(
  cobrancas: CobrancaDaMaquininha[],
  lerPorId: (id: string) => Promise<{ id?: string; status?: string; [campo: string]: unknown } | null>,
  lerPorChave: (chave: string) => Promise<{ cobranca: { id: string; status?: string; [campo: string]: unknown } | null }>,
): Promise<CobrancaDaMaquininha[]> {
  const lista: CobrancaDaMaquininha[] = [];
  for (const c of cobrancas) {
    let at: { id?: string; status?: string; [campo: string]: unknown } | null = null;
    if (!c.id) {
      if (!c.chave) continue; // sem id nem chave não há o que conferir (não acontece)
      const r = await lerPorChave(c.chave).catch(() => undefined);
      if (r === undefined) {
        lista.push({ ...c, situacao: 'desconhecida' });
        continue;
      }
      if (!r?.cobranca) continue; // a criação não chegou ao servidor
      at = r.cobranca;
    } else {
      at = await lerPorId(c.id).catch(() => null);
    }
    const id = at?.id || c.id;
    // A recuperação pela PARCELA (FIN-R11-01): a tentativa desta aba pode voltar com a cobrança de outra tentativa da mesma parcela
    // (`reaproveitada`) — a tela passa a acompanhar ESSA, uma vez só (duas tentativas da mesma parcela não viram duas cobranças).
    if (id && lista.some((x) => x.id === id)) continue;
    if (at && (at.status === 'negado' || at.status === 'cancelado')) continue;
    // A SEM VENDA (FIN-R14-05, rodada 14): a sessão restaurada consulta (por id ou pela chave) e o servidor devolve uma cobrança sem a
    // chave da venda e sem comanda (pendente, processando ou aprovada). Ela não é desta venda: vai marcada, e a tela abre o aviso do
    // painel TEF — a mesma regra da criação (`cobrancaSemVenda`), nunca o genérico "pagamento sem resposta".
    else if (cobrancaSemVenda(at as any)) lista.push({ ...c, id, situacao: 'desconhecida', semVenda: resumoDaSemVenda(at) });
    else if (at?.status === 'aprovado') lista.push({ ...c, id, situacao: 'aprovado' });
    else lista.push({ ...c, id, situacao: 'desconhecida' });
  }
  return lista;
}

/**
 * As cobranças que o SERVIDOR diz serem desta venda (FIN-R11-01): o 409 `TEF_APROVACAO_SEM_VINCULO` (aprovada que não estava no
 * recebimento — a parte foi trocada para dinheiro) ou `TEF_COBRANCA_EM_CURSO` (ainda na maquininha) traz a lista. Elas entram na lista
 * da venda da tela: a aprovada como aprovada (o plano exige receber com ela na MESMA parte, ou estorná-la), a na maquininha como "sem
 * resposta conferida" (o plano para até conferir). As que a tela já tinha (pelo id) ficam como estão. `formaIdDa(parte, forma)`: a forma
 * do cadastro desta parte que corresponde à forma da maquininha (`credito`, `debito`, `pix`).
 */
export function juntarCobrancasDoServidor(
  atuais: CobrancaDaMaquininha[],
  doServidor: { id?: unknown; parcela?: unknown; valor?: unknown; forma?: unknown; status?: unknown }[],
  formaIdDa: (parte: number, forma: string) => string,
): CobrancaDaMaquininha[] {
  const ja = new Set(atuais.map((c) => c.id).filter(Boolean));
  const novas: CobrancaDaMaquininha[] = [];
  for (const c of doServidor) {
    if (!c || typeof c.id !== 'string' || !c.id || ja.has(c.id)) continue;
    ja.add(c.id);
    const parte = Number.isInteger(c.parcela) ? Number(c.parcela) : 0;
    novas.push({
      id: c.id,
      parte,
      centavos: Math.round(Number(c.valor) * 100),
      formaId: formaIdDa(parte, String(c.forma ?? '')),
      situacao: c.status === 'aprovado' ? 'aprovado' : 'desconhecida',
    });
  }
  return [...atuais, ...novas];
}

/** Uma parte do pagamento da venda: a forma (cadastro), o valor em centavos e se vai à maquininha. */
export type ParteDoPagamento = { formaId: string; centavos: number; eletronica: boolean };

/**
 * As partes de cartão/Pix que vão SEM a maquininha numa venda que já tem OUTRA parte aprovada nela (FIN-R5-03, rodada 8): R$ 20,00
 * aprovados e o TEF desligado antes do crédito de R$ 25,90 — a aba relia a configuração e repetia a finalização sozinha, e a venda
 * entrava com a 2ª parte sem aprovação e sem ninguém ter recebido. Essas partes só seguem com a confirmação explícita do operador
 * ("Recebi por outro meio"); o servidor recusa a mesma combinação sem ela (`partesSemMaquininhaSemConfirmacao` em
 * `backend/src/modules/tef/pagamentos-da-venda.ts` — a MESMA regra dos dois lados, V74). `usar` é o do `planoDaMaquininha`;
 * `tipos[i]` é o tipo da forma da parte i no cadastro. Devolve os índices.
 */
export function partesSemMaquininhaParaConfirmar(
  usar: (CobrancaDaMaquininha | null)[],
  partes: ParteDoPagamento[],
  tipos: (string | null | undefined)[],
): number[] {
  if (!usar.some(Boolean)) return [];
  return partes.map((_, i) => i).filter((i) => !usar[i] && !partes[i].eletronica && vaiAMaquininha(tipos[i]));
}

/**
 * Uma parte da venda que o operador confirmou ter RECEBIDO POR FORA da maquininha (FIN-R5-03, rodada 9) — presa à chave da venda,
 * à posição da parte, à forma e ao valor. Enquanto existe, essa parte NÃO vai à maquininha: o TEF religado antes de a venda fechar
 * fazia o "Receber" seguinte cobrar R$ 25,90 de novo (o cliente pagava R$ 71,80 por R$ 45,90). Só sai por decisão explícita
 * ("Não recebi — cobrar na maquininha" ou "desfazer") ou com a venda gravada.
 */
export type RecebidoFora = { chave: string; parte: number; formaId: string; centavos: number };

/**
 * As partes recebidas por fora (`marcas`, desta venda) contra o pagamento de agora: cada marca vale só para a MESMA parte (posição,
 * forma e valor). Outra arrumação — dividir diferente, trocar a forma, mudar o valor — para a venda até o operador receber igual
 * ou desfazer a marca (nunca a cobra por engano). `fora[i]`: a parte i foi recebida por fora.
 */
export function planoDoRecebidoFora(
  marcas: RecebidoFora[],
  partes: ParteDoPagamento[],
): { tipo: 'bloquear'; motivo: string; divergentes: RecebidoFora[] } | { tipo: 'seguir'; fora: boolean[] } {
  const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const divergentes = marcas.filter((m) => {
    const p = partes[m.parte];
    return !p || p.formaId !== m.formaId || p.centavos !== m.centavos;
  });
  if (divergentes.length)
    return {
      tipo: 'bloquear',
      motivo: `${divergentes.map((m) => brl(m.centavos)).join(' e ')} desta venda já ${divergentes.length > 1 ? 'foram recebidos' : 'foi recebido'} por fora da maquininha, e o pagamento mudou. Receba com a mesma divisão; se esse valor NÃO foi recebido, desfaça a marca.`,
      divergentes,
    };
  return { tipo: 'seguir', fora: partes.map((_, i) => marcas.some((m) => m.parte === i)) };
}

/**
 * As partes recebidas por fora que, com o TEF LIGADO (ele voltou antes de a venda fechar), só seguem com a senha de um gestor
 * (FIN-R5-03, rodada 9) — nunca voltam à maquininha. A MESMA regra do servidor (`partesForaQuePedemGestor` em
 * `backend/src/modules/tef/pagamentos-da-venda.ts` — V74). `fora` é o do `planoDoRecebidoFora`; `usar`, o do `planoDaMaquininha`.
 */
export function partesForaQuePedemGestor(
  fora: boolean[],
  tipos: (string | null | undefined)[],
  usar: (CobrancaDaMaquininha | null)[],
  tefLigado: boolean,
): number[] {
  if (!tefLigado) return [];
  return fora.map((_, i) => i).filter((i) => fora[i] && !usar[i] && vaiAMaquininha(tipos[i]));
}

/**
 * O PEDIDO EM RECEBIMENTO guardado na sessão desta aba (FIN-R5-03, rodada 9 — V149): a chave da venda, os itens, as cobranças da
 * maquininha e as partes recebidas por fora. Recarregar a página perdia tudo isso — a aprovação ficava solta e a parte recebida por
 * fora era cobrada de novo no pedido refeito. Preso à pessoa e à loja (`donoDoRecebimento`); vale 12 h; volta para "Em espera".
 */
export type PedidoEmRecebimento<I = unknown> = {
  chave: string;
  carrinho: I[];
  taxa: boolean;
  /** Por que os 10% foram cobrados no balcão, com o aviso à vista (`lib/aviso-da-conta.ts`). */
  avisoDaTaxa?: AvisoQueSeguiu | null;
  naMesa: boolean;
  mesa: string;
  viagem: boolean;
  tef: CobrancaDaMaquininha[];
  fora: RecebidoFora[];
};
export type ArmazemDaAba = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
export const CHAVE_DOS_RECEBIMENTOS = 'regem:pdv:recebimentos';
export const VALIDADE_DO_RECEBIMENTO_MS = 12 * 60 * 60 * 1000;

export const donoDoRecebimento = (colaboradorId: string | null | undefined, unidadeId: string | null | undefined) =>
  `${colaboradorId ?? ''}|${unidadeId ?? ''}`;

// Um registro por dono (pessoa|loja): quem entra depois na mesma aba não apaga o pedido em recebimento de quem saiu.
function lerTodos(armazem: ArmazemDaAba): Record<string, { em: number; pedidos: unknown[] }> {
  try {
    const g = JSON.parse(armazem.getItem(CHAVE_DOS_RECEBIMENTOS) || 'null');
    return g && typeof g === 'object' && !Array.isArray(g) ? g : {};
  } catch {
    return {};
  }
}

/** Os pedidos em recebimento guardados para este dono, se ainda valem; os de outro dono (outra pessoa, outra loja) não voltam. */
export function recebimentosGuardados<I = unknown>(armazem: ArmazemDaAba | null, dono: string, agora: number = Date.now()): PedidoEmRecebimento<I>[] {
  if (!armazem) return [];
  const g = lerTodos(armazem)[dono];
  if (!g || !(agora - Number(g.em) < VALIDADE_DO_RECEBIMENTO_MS) || !Array.isArray(g.pedidos)) return [];
  return g.pedidos.filter(
    (p: any) => p && typeof p.chave === 'string' && Array.isArray(p.carrinho) && Array.isArray(p.tef) && Array.isArray(p.fora) && (p.tef.length || p.fora.length),
  ) as PedidoEmRecebimento<I>[];
}

/** Guarda os pedidos deste dono que têm cobrança na maquininha ou parte recebida por fora; sem nenhum, tira só os dele. */
export function guardarRecebimentos(armazem: ArmazemDaAba | null, dono: string, pedidos: PedidoEmRecebimento[], agora: number = Date.now()): void {
  if (!armazem) return;
  try {
    const todos = lerTodos(armazem);
    const valem = pedidos.filter((p) => p.chave && (p.tef.length || p.fora.length));
    if (valem.length) todos[dono] = { em: agora, pedidos: valem };
    else delete todos[dono];
    if (Object.keys(todos).length) armazem.setItem(CHAVE_DOS_RECEBIMENTOS, JSON.stringify(todos));
    else armazem.removeItem(CHAVE_DOS_RECEBIMENTOS);
  } catch {
    /* sessão cheia ou bloqueada: o PDV segue sem a proteção do recarregar */
  }
}

/** A sessão do navegador (só desta aba), ou `null` fora dele / bloqueada. */
export function sessaoDaAba(): ArmazemDaAba | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * O que fazer na maquininha ao receber (FIN-R1-04, FIN-R2-09/10/25). As cobranças que já existem para ESTA venda (conferidas
 * na API logo antes) nunca ficam soltas:
 *  • a de resultado desconhecido para tudo — confira a maquininha antes de cobrar de novo;
 *  • a aprovada só serve para a MESMA parte (posição, forma e valor); qualquer outra arrumação — trocar para dinheiro,
 *    dividir a conta, mudar o carrinho — para a venda até a pessoa receber igual ou estornar o pagamento (antes, trocar para
 *    dinheiro registrava a venda e o débito aprovado ficava sem venda);
 *  • o resto: a parte eletrônica sem cobrança é cobrada; a outra não passa pela maquininha.
 * A ELEGIBILIDADE da aprovação que já existe não depende de a parte ir à maquininha AGORA (FIN-R5-03, reteste da rodada 7): com
 * R$ 20,00 aprovados na 1ª parcela e o TEF desligado antes da 2ª, a releitura marcava todas as partes como não eletrônicas e o
 * plano recusava até a parcela aprovada — repetir com a mesma forma e o mesmo valor seguia recusado. A aprovação vale para a MESMA
 * parte (posição, forma e valor); `eletronica` decide só se a parte SEM cobrança abre uma nova (a política de agora).
 * `usar[i]` é a cobrança aprovada da parte i (ou null).
 */
export function planoDaMaquininha(
  cobrancas: CobrancaDaMaquininha[],
  partes: ParteDoPagamento[],
): { tipo: 'bloquear'; motivo: string } | { tipo: 'seguir'; usar: (CobrancaDaMaquininha | null)[] } {
  const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const incerta = cobrancas.find((c) => c.situacao === 'desconhecida');
  if (incerta)
    return {
      tipo: 'bloquear',
      motivo: `Há um pagamento de ${brl(incerta.centavos)} na maquininha sem resposta conferida. Confira a maquininha (e o painel TEF) antes de receber de novo.`,
    };
  const usar: (CobrancaDaMaquininha | null)[] = partes.map(() => null);
  for (const c of cobrancas) {
    const p = partes[c.parte];
    if (!p || p.formaId !== c.formaId || p.centavos !== c.centavos || usar[c.parte])
      return {
        tipo: 'bloquear',
        motivo: `Já há um pagamento APROVADO na maquininha para esta venda (${brl(c.centavos)}). Receba com a mesma forma e o mesmo valor, ou estorne esse pagamento na maquininha e marque-o cancelado no painel TEF.`,
      };
    usar[c.parte] = c;
  }
  return { tipo: 'seguir', usar };
}
