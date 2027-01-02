// Adicionais (opções) escolhidos num item vendido — as duas regras que precisam ser UMA só em
// todo caminho de venda (balcão, mesa, cardápio, canal):
//
//  1. Repetição. "+1 fatia de bacon" duas vezes são DUAS fatias: dois preços, duas baixas. Só vale
//     onde a etapa permite (`complemento.regra = 'varias_com_repeticao'`); fora dela, uma vez.
//  2. Texto. "+ 2x Bacon · sem Cebola" para o cupom e a cozinha. O pedido do NOSSO cardápio já
//     escreve as escolhas na descrição do item ("X-Burger (2x Bacon, Sem cebola)"): ali o texto
//     não é repetido.

export const REGRA_COM_REPETICAO = 'varias_com_repeticao';

/** Etapa com repetição e sem máximo cadastrado: quantas vezes a mesma opção conta, no máximo (a venda e o totem). */
export const MAX_REPETICAO_SEM_LIMITE = 99;

export type Escolha = { tipo?: string | null; nome: string };

// Quantas vezes cada opção foi escolhida, na ordem em que aparece pela primeira vez.
// `permiteRepetir(id)` = a etapa daquela opção aceita repetição; se não, a opção conta uma vez.
export function vezesPorOpcao(
  ids: (string | null | undefined)[],
  permiteRepetir: (id: string) => boolean,
): Map<string, number> {
  const vezes = new Map<string, number>();
  for (const id of ids ?? []) {
    if (!id) continue;
    vezes.set(id, (vezes.get(id) ?? 0) + 1);
  }
  for (const [id, n] of vezes) if (n > 1 && !permiteRepetir(id)) vezes.set(id, 1);
  return vezes;
}

// A regra de uma etapa do produto: `complemento_grupo` não a guarda — vem do complemento reutilizável de origem
// (materializado); sem origem (ou sem regra nela), deriva do máximo.
export function regraDaEtapa(regraDaOrigem: string | null | undefined, max: number | null | undefined): string {
  return regraDaOrigem || (max === 1 ? 'uma' : 'varias_sem_repeticao');
}

export interface EtapaDaLinha {
  id: string;
  nome: string;
  min: number | null;
  max: number | null;
  obrigatorio: boolean | null;
  /** `regraDaEtapa`: só 'varias_com_repeticao' conta a mesma escolha mais de uma vez. */
  regra: string | null | undefined;
}

/** Quantas escolhas a etapa exige do cliente (`obrigatorio` = ao menos 1; 0 = pode pular). */
export function minimoDaEtapa(e: Pick<EtapaDaLinha, 'min' | 'obrigatorio'>): number {
  return e.obrigatorio ? Math.max(1, e.min ?? 1) : (e.min ?? 0);
}

/**
 * A etapa que NINGUÉM consegue completar com as opções à venda agora — o produto sai como "Esgotado" (o combo que pede 4
 * sanduíches diferentes e tem 3 à venda). Sem repetição, precisa de tantas opções quantas exige; com repetição, basta uma.
 * A ÚNICA conta: o cardápio digital (`menu`), a Gestão do catálogo (`produtosQueNaoFecham`) e, pelo `regra` do catálogo, o
 * totem. `null` = dá para completar (ou a etapa não exige nada).
 */
export function etapaSemComoFechar(
  e: Pick<EtapaDaLinha, 'min' | 'obrigatorio' | 'regra'>,
  opcoesAVenda: number,
): { pede: number; tem: number } | null {
  const pede = minimoDaEtapa(e);
  if (pede <= 0) return null;
  const bastam = e.regra === REGRA_COM_REPETICAO ? 1 : pede;
  return opcoesAVenda >= bastam ? null : { pede, tem: opcoesAVenda };
}

/** A primeira etapa que não fecha, na ordem das etapas: o mínimo (`obrigatorio` = ao menos 1) ou o máximo. */
export type EtapaQueNaoFecha = { tipo: 'minimo'; etapa: EtapaDaLinha; min: number } | { tipo: 'maximo'; etapa: EtapaDaLinha; max: number };

// A conferência das escolhas de UMA linha nas etapas do produto — a ÚNICA conta: a venda pelo cardápio (`conferirEscolhas`,
// que a rotina das encomendas recorrentes também usa) e o "Juntar a cópia ao original" (`trocaDaRecorrencia`). Quantas vezes
// cada opção conta (a repetição só onde a etapa dela é 'varias_com_repeticao') e, em cada etapa, a SOMA dessas vezes contra o
// mínimo e o máximo. `etapaDaOpcao`: o id da etapa de cada escolha (todas já conferidas como do produto).
export function conferirEtapasDaLinha(
  etapas: readonly EtapaDaLinha[],
  escolhas: (string | null | undefined)[],
  etapaDaOpcao: (id: string) => string | undefined,
): { vezes: Map<string, number>; naoFecha: EtapaQueNaoFecha | null } {
  const regraPorEtapa = new Map(etapas.map((g) => [g.id, g.regra]));
  const vezes = vezesPorOpcao(escolhas, (id) => regraPorEtapa.get(etapaDaOpcao(id) ?? '') === REGRA_COM_REPETICAO);
  // A soma de cada etapa sai de UMA passada pelas escolhas (DES-R1-35).
  const somaDaEtapa = new Map<string, number>();
  for (const [id, q] of vezes) {
    const etapa = etapaDaOpcao(id) ?? '';
    somaDaEtapa.set(etapa, (somaDaEtapa.get(etapa) ?? 0) + q);
  }
  for (const g of etapas) {
    const n = somaDaEtapa.get(g.id) ?? 0;
    const min = minimoDaEtapa(g);
    if (n < min) return { vezes, naoFecha: { tipo: 'minimo', etapa: g, min } };
    if (g.max != null && n > g.max) return { vezes, naoFecha: { tipo: 'maximo', etapa: g, max: g.max } };
  }
  return { vezes, naoFecha: null };
}

// "2x Bacon" — o rótulo que o cardápio escreve na descrição do item e o cupom imprime.
export function rotuloDaEscolha(nome: string, vezes: number): string {
  return vezes > 1 ? `${vezes}x ${nome}` : nome;
}

// Junta as repetições da mesma escolha (mesmo tipo e nome), na ordem em que aparecem.
export function agruparEscolhas(comps: Escolha[]): { tipo: string; nome: string; vezes: number }[] {
  const grupos = new Map<string, { tipo: string; nome: string; vezes: number }>();
  for (const c of comps ?? []) {
    const tipo = c.tipo === 'remover' ? 'remover' : 'adicionar';
    const nome = String(c.nome ?? '');
    const chave = `${tipo}\u0000${nome}`;
    const g = grupos.get(chave);
    if (g) g.vezes += 1;
    else grupos.set(chave, { tipo, nome, vezes: 1 });
  }
  return [...grupos.values()];
}

// A descrição do item JÁ traz as escolhas? Verdade só quando ela termina com a lista exata das
// escolhas gravadas, no formato do cardápio — "Produto (2x Bacon, Sem cebola)". A ordem não
// importa (a do banco não é garantida); a lista, sim: uma escolha a mais ou a menos e o texto
// volta a ser escrito.
export function descricaoTrazEscolhas(descricao: string | null | undefined, comps: Escolha[]): boolean {
  const grupos = agruparEscolhas(comps);
  if (!grupos.length) return false;
  const texto = String(descricao ?? '').trimEnd();
  if (!texto.endsWith(')')) return false;
  const rotulos = grupos.map((g) => rotuloDaEscolha(g.nome, g.vezes));
  const esperado = rotulos.join(', ');
  // A lista ocupa o fim da descrição, logo depois de " (": acha-se o parêntese pelo tamanho dela.
  const inicio = texto.length - 1 - esperado.length;
  if (inicio < 2 || texto.slice(inicio - 2, inicio) !== ' (') return false;
  const partes = (s: string) => s.split(', ').sort().join('\u0000');
  return partes(texto.slice(inicio, texto.length - 1)) === partes(esperado);
}

// Separador das escolhas no texto de uma linha só — o nosso ("+ 2x Bacon · sem Cebola") e o dos canais (`adapters.ts`).
export const SEPARADOR_ESCOLHAS = ' · ';

// "+ 2x Bacon · sem Cebola" — o texto das escolhas agrupadas.
function textoDosGrupos(grupos: { tipo: string; nome: string; vezes: number }[]): string {
  return grupos.map((g) => `${g.tipo === 'remover' ? 'sem' : '+'} ${rotuloDaEscolha(g.nome, g.vezes)}`).join(SEPARADOR_ESCOLHAS);
}

/**
 * As escolhas do item UMA POR LINHA, para a via impressa (pedido do dono, 28/10/2026): no combo, a batata e a bebida
 * cada uma na sua linha, embaixo do produto — numa linha só, a bebida passava batida. Aceita o texto do nosso cardápio
 * ("+ Batata média · sem Cebola") e o dos canais ("Batata média · 2x Coca-Cola"); o que vem sem sinal ganha o "+".
 * O KDS e o cupom de uma linha seguem com o texto inteiro.
 *
 * `quantidade`: a do ITEM. Com mais de uma unidade, a linha diz quantos são ao todo e quantos vão em cada uma (`escolhaNoItem`).
 */
export function linhasDasEscolhas(texto: string | null | undefined, quantidade?: unknown): string[] {
  return String(texto ?? '')
    .split(SEPARADOR_ESCOLHAS)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (/^(\+|-|sem\b)/i.test(s) ? s : `+ ${s}`))
    .map((s) => escolhaNoItem(s, quantidade));
}

/**
 * A ESCOLHA NO ITEM COM MAIS DE UMA UNIDADE (pedido do dono, 02/01/2027: "colocar a quantidade de blends para saber se os dois têm
 * adicional, ficou agrupado"): "2x X-Salada" com "+ blend 150gr" não dizia se era um blend em cada lanche ou um só para os dois. A escolha
 * gravada é sempre POR UNIDADE, em todo canal (o preço da linha é quantidade × (produto + adicionais)): dois lanches com adicionais
 * diferentes são duas linhas do pedido. Então a linha diz os dois números: "+ 2x blend 150gr (1 em cada)", "sem Cebola (nos 2)". Um item
 * só, ou vendido por peso, fica como está. O que a via manda CONFERIR no pedido (`PREFIXO_CONFERIR`) também.
 * A MESMA regra está em `frontend/src/lib/escolha-no-item.ts` (o `check:kds` confere os mesmos exemplos nos dois).
 */
export function escolhaNoItem(linha: string, quantidade: unknown): string {
  const q = Number(quantidade);
  if (!Number.isInteger(q) || q < 2 || linha.includes(PREFIXO_CONFERIR)) return linha;
  const m = /^\+\s*(?:(\d+)\s*x\s+)?(.+)$/i.exec(linha);
  if (!m) return `${linha} (nos ${q})`;
  const cada = Math.max(1, Number(m[1] ?? 1));
  return `+ ${cada * q}x ${m[2]} (${cada} em cada)`;
}

/** As escolhas do item num texto só, com a mesma conta ("+ 2x Bacon (1 em cada) · sem Cebola (nos 2)"). */
export const textoDasEscolhasNoItem = (texto: string | null | undefined, quantidade: unknown): string =>
  linhasDasEscolhas(texto, quantidade).join(SEPARADOR_ESCOLHAS);

// IMP-R2-06 + IMP-R1-13 (auditoria da Impressão, rodada 4, 30/11/2026): a chave tirava o "sem" ANTES de comparar — com as opções
// "Sem cebola" (sem código) e "Cebola" (com código, gravada), o "Sem cebola" do canal consumia a "Cebola" gravada, e o "Cebola"
// do canal sobrava: a via refeita, a do caixa e a reimpressão saíam "+ 2x Cebola" (o aceite tinha "SEM CEBOLA" e "+ CEBOLA").
// Agora a chave é o SENTIDO (pôr × tirar) e o nome: a escolha gravada só cobre a ocorrência do canal de mesmo sentido.
const TIRAR = /^(-|sem\b)\s*/i;
const chaveDaEscolha = (s: string, tipo?: string | null) => {
  const t = s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/^\+\s*/, '')
    .replace(/^\d+\s*x\s+/i, '');
  const sentido = tipo === 'remover' || TIRAR.test(t) ? 'remover' : 'adicionar';
  return `${sentido}\u0000${t.replace(TIRAR, '').trim().toLowerCase()}`;
};

/**
 * As escolhas do texto do canal que FALTAM (`escolhasDoCanalQueFaltam`), para juntar às gravadas na via — cada uma com o seu
 * sentido: "Sem cebola" é TIRAR a cebola (sai "sem cebola"), nunca "+ Sem cebola" (IMP-R2-06/IMP-R1-13, rodada 4).
 */
export function escolhasDoTexto(texto: string | null | undefined): { tipo: string; nome: string }[] {
  return String(texto ?? '')
    .split(SEPARADOR_ESCOLHAS)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((parte) => {
      const m = /^(?:-|sem\b)\s*(.+)$/i.exec(parte);
      return m ? { tipo: 'remover', nome: m[1].trim() } : { tipo: 'adicionar', nome: parte.replace(/^\+\s*/, '') };
    });
}

/** A escolha gravada na venda com o que a liga ao canal: o código PDV e a identidade da opção no canal (mig 552). */
export type EscolhaGravada = Escolha & { codigo?: string | null; origem?: string | null };

type LigacaoDoCanal = { nome: string; codigos: Set<string>; dentro: { nome: string; vezes: number; codigos: string[] }[] };
/** O nome da escolha como o canal escreveu → os códigos dela no pedido. */
export type CodigosDoCanal = Map<string, LigacaoDoCanal>;

const codigosDe = (codigo?: unknown, origem?: unknown): string[] =>
  [
    codigo != null && String(codigo).trim() ? `c:${String(codigo).trim()}` : null,
    origem != null && String(origem).trim() ? `o:${String(origem).trim()}` : null,
  ].filter((x): x is string => !!x);

/**
 * Os códigos de cada escolha do pedido do canal, pelo nome que ele usa (`complementosItens` de cada item, `adapters.ts`). O pedido
 * sem a lista (o antigo, o do nosso cardápio) devolve o mapa vazio: a comparação segue só pelo nome.
 */
export function codigosDasEscolhasDoCanal(itensDoPedido: unknown): CodigosDoCanal {
  const mapa: CodigosDoCanal = new Map();
  const juntar = (rotulo: string, nome: string, codigos: string[], dentro: LigacaoDoCanal['dentro']) => {
    const k = chaveDaEscolha(rotulo);
    const l = mapa.get(k) ?? { nome, codigos: new Set<string>(), dentro };
    for (const c of codigos) l.codigos.add(c);
    mapa.set(k, l);
  };
  for (const it of Array.isArray(itensDoPedido) ? itensDoPedido : []) {
    const lista: any[] = Array.isArray(it?.complementosItens) ? it.complementosItens.filter((c: any) => typeof c?.nome === 'string') : [];
    for (let i = 0; i < lista.length; i++) {
      const c = lista[i];
      if (c.dentroDe) continue;
      // As personalizações vêm logo depois da opção, e o texto as põe entre parênteses (`textoComplementos`).
      const dentro: LigacaoDoCanal['dentro'] = [];
      for (let j = i + 1; j < lista.length && lista[j].dentroDe === c.nome; j++)
        dentro.push({ nome: lista[j].nome, vezes: Math.max(1, Number(lista[j].quantidade) || 1), codigos: codigosDe(lista[j].codigo, lista[j].origem) });
      const rotulo = dentro.length ? `${c.nome} (${dentro.map((d) => rotuloDaEscolha(d.nome, d.vezes)).join(', ')})` : c.nome;
      juntar(rotulo, c.nome, codigosDe(c.codigo, c.origem), dentro);
    }
  }
  return mapa;
}

/**
 * O que o texto do CANAL tem e as escolhas gravadas na venda não (IMP-R1-13 da auditoria da Impressão, 28/11/2026): o adicional
 * sem vínculo de código PDV não vira escolha gravada, e a via do CAIXA — remontada da venda — o perdia, enquanto a do entregador
 * (do texto do pedido) o mostrava. Devolve só as partes que faltam, no formato do canal ("Queijo extra · 2x Cebola"), ou null.
 */
//
// Rodada 3 (IMP-R2-06 e IMP-R1-13, 30/11/2026): a conta era por NOME — o combo do iFood com dois "Bacon" (um com código PDV,
// gravado como escolha; o outro sem) imprimia duas linhas na via da cozinha do aceite e UMA na via refeita da venda (e na 1ª e 2ª
// via do caixa): o "Bacon" gravado escondia os dois do canal. Agora confronta as OCORRÊNCIAS e as quantidades: cada escolha
// gravada (uma linha por vez — `linhasPorVez`) cobre UMA vez do canal; "2x Bacon" no canal são duas vezes; o que sobra falta.
//
// O NOME NÃO BASTA (ERR-2018, 26/12/2026): a loja chama de "Coca cola" no iFood e na 99 a opção que no Regem é "Coca Cola - Lata",
// e de "Média" a "Batata Frita - Media" — o elo é o código PDV, o mesmo que ligou a escolha no aceite. Comparando só o nome, a via
// do entregador e a do caixa imprimiam a bebida duas vezes ("+ 2X COCA COLA - LATA" e "+ 2X COCA COLA"): 10 das 14 vias do iFood
// e 3 das 10 da 99 na noite de 25/12. Agora: primeiro o nome, depois o código (`codigosDasEscolhasDoCanal`, dos itens do pedido).
// Escolha do canal sem código, ou com um que não ligou, continua faltando — e sai na via, como antes.
export function escolhasDoCanalQueFaltam(
  textoDoCanal: string | null | undefined,
  gravadas: EscolhaGravada[],
  doCanal?: CodigosDoCanal,
): string | null {
  const livres = gravadas.map((c) => ({ chave: chaveDaEscolha(c.nome, c.tipo), codigos: codigosDe(c.codigo, c.origem) }));
  const tomar = (serve: (g: (typeof livres)[number]) => boolean, ate: number): number => {
    let n = 0;
    for (let i = 0; i < livres.length && n < ate; )
      if (serve(livres[i])) {
        livres.splice(i, 1);
        n += 1;
      } else i += 1;
    return n;
  };
  const faltam: string[] = [];
  for (const parte of String(textoDoCanal ?? '').split(SEPARADOR_ESCOLHAS.trim()).map((s) => s.trim())) {
    if (!parte) continue;
    const chave = chaveDaEscolha(parte);
    const m = /^(\+\s*)?(\d+)\s*x\s+(.+)$/i.exec(parte);
    const vezes = m ? Math.max(1, Number(m[2])) : 1;
    const ligada = doCanal?.get(chave);
    let cobertas = tomar((g) => g.chave === chave, vezes);
    if (ligada) cobertas += tomar((g) => g.codigos.some((x) => ligada.codigos.has(x)), vezes - cobertas);
    const falta = vezes - cobertas;
    if (!falta) {
      // A opção do iFood com personalização ("Hambúrguer (Bem passado)"): a opção já está gravada, a de dentro não.
      for (const d of ligada?.dentro ?? []) {
        const jaGravada = tomar((g) => g.chave === chaveDaEscolha(d.nome) || g.codigos.some((x) => d.codigos.includes(x)), d.vezes);
        if (jaGravada < d.vezes) faltam.push(`${rotuloDaEscolha(d.nome, d.vezes - jaGravada)} (${ligada!.nome})`);
      }
      continue;
    }
    // Faltou tudo: a parte como o canal escreveu; faltou só parte das vezes: "Nx Nome" com o que falta.
    faltam.push(falta === vezes ? parte : rotuloDaEscolha(m ? m[3].trim() : parte, falta));
  }
  return faltam.length ? faltam.join(SEPARADOR_ESCOLHAS) : null;
}

/**
 * O texto dos adicionais que o CANAL mandou para cada item da venda — uma regra só para a via do caixa, a reimpressão e a via
 * de produção remontada (IMP-R2-05, IMP-R2-06 e IMP-R1-13 da auditoria da Impressão, rodada 2, 29/11/2026). Os itens da
 * venda vêm na ordem em que foram gravados (o chamador ordena por `created_at, id` — sem ordem, a edição de uma observação
 * invertia a leitura e o "1x com Queijo A" ganhava o adicional do "2x com Molho B"). Cada item do canal casa uma vez só:
 * primeiro o de mesma descrição, quantidade e observação; depois o de mesma descrição e quantidade; por fim o de mesma
 * descrição. Devolve, na ordem dos itens, o texto do canal (ou null). Feito em duas passadas: as casas exatas primeiro, para
 * o item lido antes não tomar o par certo do item lido depois.
 *
 * Conferência da rodada 2 (30/11/2026, IMP-R2-05 e a ressalva do IMP-R2-06): com DOIS itens de mesmo nome e MESMA quantidade
 * (gravados juntos no aceite — `created_at` empatado, a ordem é a do id), a edição da observação de um deles ainda trocava os
 * adicionais: a observação editada não casava mais, o OUTRO item tomava a 1ª linha do canal no 1º degrau e o editado ficava
 * com a 2ª. O vínculo linha do canal → item da venda não foi gravado no aceite; sem ele, a regra agora é por GRUPO, degrau a
 * degrau (descrição+quantidade+observação → descrição+quantidade → descrição), e nunca troca:
 *  - as linhas livres do grupo têm o MESMO adicional → cada item leva o seu, na ordem (qualquer ordem dá o mesmo papel);
 *  - os itens do grupo são iguais (mesma quantidade e observação) e há linhas que bastam → na ordem (itens iguais saem iguais
 *    no papel; a ordem de leitura é estável);
 *  - itens iguais e MAIS linhas que itens, com adicionais diferentes → não escolhe aqui: o próximo degrau decide;
 *  - itens diferentes (a observação ou a quantidade mudou) e linhas diferentes → AMBÍGUO: cada item do grupo leva
 *    "conferir no pedido: Queijo A ou Molho B" (`PREFIXO_CONFERIR`) — a via manda conferir, nunca põe o adicional do outro.
 */
//
// Rodada 3 (IMP-R2-05, 30/11/2026): dois "1x Sanduiche" de mesma observação, gravados juntos (o `created_at` empatado até o µs,
// a ordem é a do id) — o 1º de R$ 20 com Queijo A, o 2º de R$ 29 com Molho B: o grupo os via como IGUAIS e dava as linhas na
// ordem do id, e a via do caixa e a reimpressão trocavam os adicionais. O PREÇO da linha (o do canal é gravado no item da venda,
// `venderExterno`) entra nos degraus: os dois primeiros casam também pelo preço; sem ele (o item cujo preço mudou), os de antes.
// Itens iguais em tudo (nome, quantidade, preço e observação) seguem na ordem — no papel dá o mesmo.
export const PREFIXO_CONFERIR = 'conferir no pedido: ';
export function adicionaisDoCanalPorItem(
  itens: { descricao: string | null | undefined; quantidade: unknown; observacao?: string | null; precoUnitario?: unknown }[],
  doCanal: unknown,
): (string | null)[] {
  const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
  // Em centavos (o unitário do canal pode ter 6 casas — `unitarioDaLinha`); sem preço válido, nunca casa por ele.
  const centavos = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 100)) : '?');
  const canal = (Array.isArray(doCanal) ? doCanal : []).map((x: any) => ({
    descricao: norm(x?.descricao),
    quantidade: Number(x?.quantidade),
    observacao: norm(x?.observacao),
    preco: centavos(x?.precoUnitario),
    complementos: typeof x?.complementos === 'string' ? (x.complementos as string) : null,
    usado: false,
  }));
  const resposta: (string | null | undefined)[] = itens.map(() => undefined);
  type Partes = { descricao: string; quantidade: number; observacao: string; preco: string };
  // O preço desconhecido ('?') não entra nos degraus com preço (null = fica para o degrau seguinte).
  const comPreco = (p: Partes, resto: string) => (p.preco === '?' ? null : `${resto}\u0000${p.preco}`);
  const degraus: ((p: Partes) => string | null)[] = [
    (p) => comPreco(p, `${p.descricao}\u0000${p.quantidade}\u0000${p.observacao}`),
    (p) => comPreco(p, `${p.descricao}\u0000${p.quantidade}`),
    (p) => `${p.descricao}\u0000${p.quantidade}\u0000${p.observacao}`,
    (p) => `${p.descricao}\u0000${p.quantidade}`,
    (p) => p.descricao,
  ];
  const doItem = (it: (typeof itens)[number]): Partes => ({
    descricao: norm(it.descricao),
    quantidade: Number(it.quantidade),
    observacao: norm(it.observacao),
    preco: centavos(it.precoUnitario),
  });
  const mesmoAdicional = (s: string | null) => norm(s).replace(/\s+/g, ' ');
  for (const [n, chave] of degraus.entries()) {
    const ultimo = n === degraus.length - 1;
    const grupos = new Map<string, number[]>();
    itens.forEach((it, i) => {
      if (resposta[i] !== undefined) return;
      const k = chave(doItem(it));
      if (k === null) return;
      grupos.set(k, [...(grupos.get(k) ?? []), i]);
    });
    for (const [k, idx] of grupos) {
      const livres = canal.filter((c) => !c.usado && chave(c) === k);
      if (!livres.length) continue;
      const opcoes = new Set(livres.map((c) => mesmoAdicional(c.complementos)));
      // Iguais = mesma quantidade, observação E preço (rodada 3): o de R$ 20 e o de R$ 29 não são o mesmo item.
      const iguais = new Set(idx.map((i) => { const p = doItem(itens[i]); return `${p.quantidade}\u0000${p.observacao}\u0000${p.preco}`; })).size === 1;
      if (opcoes.size <= 1 || (iguais && livres.length <= idx.length)) {
        idx.forEach((i, j) => {
          if (j >= livres.length) return;
          livres[j].usado = true;
          resposta[i] = livres[j].complementos;
        });
        continue;
      }
      if (iguais && !ultimo) continue; // mais linhas que itens, com adicionais diferentes: o próximo degrau decide
      const texto = textoParaConferir(livres.map((c) => c.complementos));
      for (const i of idx) resposta[i] = texto;
      for (const c of livres) c.usado = true;
    }
  }
  return resposta.map((r) => r ?? null);
}

// "conferir no pedido: Queijo A ou Bacon, Cebola ou nenhum" — sem o separador " · " (cada parte do texto do canal viraria uma
// linha e o "faltam" a cortaria).
function textoParaConferir(opcoes: (string | null)[]): string {
  const vistas = new Set<string>();
  const partes: string[] = [];
  for (const o of opcoes) {
    const t =
      String(o ?? '')
        .split(SEPARADOR_ESCOLHAS.trim())
        .map((s) => s.trim())
        .filter(Boolean)
        .join(', ') || 'nenhum';
    if (vistas.has(t.toLowerCase())) continue;
    vistas.add(t.toLowerCase());
    partes.push(t);
  }
  return `${PREFIXO_CONFERIR}${partes.join(' ou ')}`;
}

// Texto das escolhas para o cupom e para a cozinha: "+ 2x Bacon · sem Cebola".
// Com `descricao`, devolve null quando ela já traz as escolhas (pedido do nosso cardápio).
export function textoDasEscolhas(comps: Escolha[], descricao?: string | null): string | null {
  const grupos = agruparEscolhas(comps);
  if (!grupos.length) return null;
  if (descricao != null && descricaoTrazEscolhas(descricao, comps)) return null;
  return textoDosGrupos(grupos);
}

// Para a via que DESTACA os adicionais (produção e via do delivery): a descrição SEM a lista de escolhas que o nosso
// cardápio escreve no fim ("X-Burger (2x Bacon, Sem cebola)" → "X-Burger") e o texto das escolhas numa linha própria.
// Quando a descrição não traz a lista (balcão, canal), ela volta inteira e as escolhas vêm à parte, como sempre.
export function separarEscolhas(
  descricao: string | null | undefined,
  comps: Escolha[],
): { descricao: string; escolhas: string | null } {
  const desc = String(descricao ?? '');
  const grupos = agruparEscolhas(comps);
  if (!grupos.length) return { descricao: desc, escolhas: null };
  const escolhas = textoDosGrupos(grupos);
  if (!descricaoTrazEscolhas(desc, comps)) return { descricao: desc, escolhas };
  // Mesma conta de `descricaoTrazEscolhas`: a lista ocupa o fim, logo depois de " (".
  const texto = desc.trimEnd();
  const lista = grupos.map((g) => rotuloDaEscolha(g.nome, g.vezes)).join(', ');
  const inicio = texto.length - 1 - lista.length;
  return { descricao: texto.slice(0, inicio - 2).trimEnd(), escolhas };
}
