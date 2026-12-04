/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O CATÁLOGO DO CARDÁPIO WEB no Regem — as regras puras do importador (`CardapioWebService.importarCatalogo`) e a chave que a
 * entrada do pedido (`adaptarCardapioWeb`) divide com ele. Nada aqui fala com banco ou rede.
 *
 * Contrato (docs.cardapioweb.com › API Reference › Catálogo › "Consultar catálogo completo", `GET /api/partner/v1/catalog`,
 * lido em 03/12/2026): `categories[].items[].option_groups[]` com `id`, `name`, `choice_type` (`SINGLE` | `MULTIPLE` |
 * `SUMMABLE`), `minimum_quantity` (inteiro ≥ 0), `maximum_quantity` (inteiro ≥ 1) e `options[]` (`id`, `name`,
 * `external_code` ou null, `price`…). Não há campo `required`: a obrigatoriedade é o mínimo. No pedido ("Consultar detalhes do
 * pedido"), `items[].options[]` traz `option_id` (o id ÚNICO da opção), `external_code` (pode ser null), `option_group_id` e
 * `option_group_name` — "uma opção pode estar em mais de um grupo", por isso a chave leva o grupo também.
 */

/** Código que a loja escreveu no Cardápio Web: texto vazio ou só espaços = sem código. */
export function codigoExplicitoCW(v: unknown): string | null {
  if (typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) return null;
  const s = String(v);
  return s.trim() ? s : null;
}

/** Um id do Cardápio Web (inteiro no contrato; aceita o mesmo número escrito em texto). */
function idDoCW(v: unknown): string | null {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
  if (typeof v === 'string' && /^\s*\d+\s*$/.test(v)) return v.trim().replace(/^0+(?=\d)/, '');
  return null;
}

/** O código do item no Regem: o código PDV da loja (`external_code`) ou o id do Cardápio Web com "cw" — a mesma regra nos dois lados. */
export function codigoDoItemCW(externalCode: unknown, id: unknown): string | null {
  const explicito = codigoExplicitoCW(externalCode);
  if (explicito) return explicito;
  const i = idDoCW(id);
  return i != null ? `cw${i}` : null;
}

/**
 * A chave ESTÁVEL de uma opção sem código PDV (INT-R1-51): o código do item + o id do grupo + o id da opção na origem. É o que
 * o importador grava em `complemento_opcao.codigo_pdv` e o que a entrada do pedido manda — `option_group_id` e `option_id`
 * chegam no pedido, então as duas pontas casam sem cadastro manual. Antes o importador gravava pela POSIÇÃO
 * (`<item>c<grupo>o<opção>`) e o pedido procurava um `item_id` que a opção não tem: duas opções "Molho" de grupos diferentes
 * chegavam iguais, sem código.
 */
export function codigoDaOpcaoCW(codigoItem: string | null, grupoId: unknown, opcaoId: unknown): string | null {
  const g = idDoCW(grupoId);
  const o = idDoCW(opcaoId);
  return codigoItem && g != null && o != null ? `${codigoItem}g${g}o${o}` : null;
}

/**
 * A IDENTIDADE da opção no Cardápio Web (INT-R1-51, rodada 2): `cardapio_web:<option_group_id>:<option_id>` — os ids do contrato,
 * que não mudam quando a loja preenche, troca ou tira o `external_code`. O importador grava em `complemento_opcao.origem_externa`
 * (mig 552) e o pedido manda no adicional (`ComplementoCanal.origem`); a venda casa por ela antes do código. O código do item não
 * entra: a busca já é dentro do produto.
 */
export function origemDaOpcaoCW(grupoId: unknown, opcaoId: unknown): string | null {
  const g = idDoCW(grupoId);
  const o = idDoCW(opcaoId);
  return g != null && o != null ? `cardapio_web:${g}:${o}` : null;
}

/**
 * A identidade escondida numa chave estável (`<item>g<grupo>o<opção>`): o pedido recebido ANTES da mig 552 trazia só o código, e a
 * chave dele ainda diz qual é a opção — a venda casa por ela mesmo depois que a reimportação trocou o código (os pedidos já
 * recebidos não perdem o vínculo).
 */
export function origemDaChaveCW(codigo: string | null | undefined): string | null {
  const m = typeof codigo === 'string' ? /g(\d+)o(\d+)$/.exec(codigo) : null;
  return m ? `cardapio_web:${m[1].replace(/^0+(?=\d)/, '')}:${m[2].replace(/^0+(?=\d)/, '')}` : null;
}

/** O código posicional das versões antigas do importador — só para reconhecer o que já está gravado. */
export const codigoPosicionalCW = (codigoItem: string, gi: number, oi: number): string => `${codigoItem}c${gi}o${oi}`;

/** O código gravado é o posicional antigo deste item (`<item>c<n>o<n>`)? Com `gi`, só o daquele grupo. */
export function ehCodigoPosicionalCW(codigoItem: string, codigo: string | null | undefined, gi?: number): boolean {
  if (!codigo || !codigo.startsWith(codigoItem)) return false;
  const resto = codigo.slice(codigoItem.length);
  return gi == null ? /^c\d+o\d+$/.test(resto) : new RegExp(`^c${gi}o\\d+$`).test(resto);
}

const inteiroDoCW = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) ? n : null;
};

export type LimitesDoGrupo = { min: number; max: number | null; obrigatorio: boolean };

/**
 * Os limites do grupo pelos nomes do contrato (INT-R1-49): `minimum_quantity` e `maximum_quantity`, e a escolha única
 * (`choice_type: SINGLE`) vale no máximo uma. Antes o importador lia `min`/`min_quantity`/`minimum` e `max`/`max_quantity`/
 * `maximum` — nenhum é do contrato — e o "Tamanho" de escolha obrigatória (mínimo 1, máximo 1) entrava com mínimo 0, sem máximo
 * e opcional. Valor fora do contrato não vira limite: mínimo inválido = 0, máximo inválido = sem limite; mínimo acima do máximo
 * desce ao máximo (o grupo continua possível de escolher).
 */
export function limitesDoGrupoCW(g: any): LimitesDoGrupo {
  const minLido = inteiroDoCW(g?.minimum_quantity);
  let min = minLido != null && minLido >= 0 ? minLido : 0;
  const maxLido = inteiroDoCW(g?.maximum_quantity);
  let max = maxLido != null && maxLido >= 1 ? maxLido : null;
  if (String(g?.choice_type ?? '').toUpperCase() === 'SINGLE') max = 1;
  if (max != null && min > max) min = max;
  return { min, max, obrigatorio: min > 0 };
}

/** Os grupos de complemento de um item: `option_groups` (contrato) primeiro; os outros nomes só como reserva. */
export function gruposDoItemCW(it: any): any[] {
  const g =
    it?.option_groups ?? it?.optionGroups ?? it?.complement_categories ?? it?.complementCategories ?? it?.complement_groups ??
    it?.complementGroups ?? it?.complements ?? it?.modifiers ?? it?.groups ?? it?.complementos ?? [];
  return Array.isArray(g) ? g : [];
}

/** As opções de um grupo: `options` (contrato) primeiro. */
export function opcoesDoGrupoCW(g: any): any[] {
  const o = g?.options ?? g?.complements ?? g?.items ?? g?.complement_items ?? g?.optionItems ?? g?.opcoes ?? g?.itens ?? [];
  return Array.isArray(o) ? o : [];
}

/** Para comparar nomes: sem acento, sem caixa, espaços juntados. */
const normalizar = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

// ── a reimportação ─────────────────────────────────────────────────────────────────────────────────────────

/** Uma opção já gravada no produto. `daCatalogo` = cópia de uma opção reutilizável (`origem_opcao_id`): o código é de lá. */
export type OpcaoLocalCW = { id: string; nome: string; codigoPdv: string | null; daCatalogo?: boolean; origem?: string | null };
/** Um grupo já gravado no produto. `daEtapa` = montado da etapa do catálogo (`origem_complemento_id`): não se edita aqui (V49). */
export type GrupoLocalCW = {
  id: string;
  nome: string;
  min: number;
  max: number | null;
  obrigatorio: boolean;
  daEtapa?: boolean;
  opcoes: OpcaoLocalCW[];
};

export type OpcaoNovaCW = { nome: string; precoDelta: number; codigoPdv: string; ordem: number; origem: string | null };
export type TrocaDeCodigoCW = { opcaoId: string; nome: string; de: string; para: string };
/** A identidade da origem a gravar numa opção que já existe (mig 552): a mesma linha, sem mexer no código. */
export type OrigemDaOpcaoCW = { opcaoId: string; origem: string };
export type PlanoDosComplementosCW = {
  /** Grupos que o produto ainda não tem: o grupo e todas as opções. */
  criar: (LimitesDoGrupo & { nome: string; ordem: number; opcoes: OpcaoNovaCW[] })[];
  /**
   * Grupos que já existem: os limites do contrato (null = já iguais), as opções que faltam, os códigos sintéticos a trocar e a
   * identidade da origem a gravar nas opções que ainda não a têm.
   */
  acertar: {
    grupoId: string;
    nome: string;
    limites: LimitesDoGrupo | null;
    novas: OpcaoNovaCW[];
    codigos: TrocaDeCodigoCW[];
    origens: OrigemDaOpcaoCW[];
  }[];
  /** Grupos do Cardápio Web que já estão num grupo montado da etapa: ficam como estão (o cadastro é em Cadastros › Cardápio › Opções). */
  daEtapa: number;
};

/**
 * O plano da (re)importação dos complementos de UM produto (INT-R1-50): casar cada grupo e cada opção do Cardápio Web com o
 * que o produto já tem, pela identidade na origem, e acertar o resto — nunca pular o produto só porque ele já tem algum grupo
 * (era assim: um grupo gravado pela metade ficava pela metade para sempre).
 *
 * Grupos, da prova mais forte à mais fraca (cada grupo do produto casa com um só): uma opção com a chave estável de uma opção
 * do grupo; uma opção com o código PDV da loja (`external_code`); o mesmo nome com uma opção no código posicional daquele grupo;
 * o mesmo nome. Opções, dentro do grupo: a chave estável; o código PDV da loja; o código posicional da mesma posição com o mesmo
 * nome; o mesmo nome.
 *
 * O que muda: os limites do grupo (pelo contrato), as opções que faltam (com a chave estável, ou o código da loja) e o código
 * POSICIONAL antigo, que vira a chave estável (ou o código da loja, se ela escreveu um no Cardápio Web). O código que a loja pôs
 * no Regem (a 513 trocou vários pelo do Anota Aí) fica; a cópia de opção reutilizável e o grupo montado da etapa ficam; nada é
 * apagado. Um código que já está noutra opção do produto não é usado na troca (o pedido acha a opção pelo código dentro do
 * produto).
 *
 * INT-R1-51, rodada 2 (04/12/2026): a loja preencheu, trocou ou tirou o `external_code` de um adicional no Cardápio Web e
 * reimportou — o Regem ficava com o código de antes, o pedido chegava com o novo e a venda não achava a opção. Agora:
 *   - a IDENTIDADE da opção lá (`origemDaOpcaoCW`: grupo + opção) é a prova mais forte, para o grupo e para a opção, e vai
 *     gravada em toda opção casada ou criada (`origens`, `OpcaoNovaCW.origem`) — a venda casa por ela, então o código pode mudar
 *     dos dois lados sem desligar nada; uma opção que já tem OUTRA identidade nunca casa com esta pelas provas fracas;
 *   - o código SINTÉTICO (o posicional antigo ou a chave estável) segue o Cardápio Web: vira o `external_code` quando a loja põe
 *     um; o código que não é sintético é do dono (V57) e fica — o vínculo com o Cardápio Web é a identidade;
 *   - a opção é sempre a MESMA linha (atualizada no lugar): os pedidos já recebidos seguem apontando para ela.
 */
export function planoDosComplementosCW(codigoItem: string, it: any, locais: readonly GrupoLocalCW[]): PlanoDosComplementosCW {
  const doCW = gruposDoItemCW(it)
    .map((g: any, gi: number) => {
      const nome = String(g?.name ?? g?.nome ?? g?.title ?? 'Complemento').slice(0, 200);
      const opcoes = opcoesDoGrupoCW(g)
        .map((o: any, oi: number) => {
          const onome = String(o?.name ?? o?.nome ?? o?.title ?? '').slice(0, 200);
          const explicito = codigoExplicitoCW(o?.external_code);
          const chave = codigoDaOpcaoCW(codigoItem, g?.id, o?.id);
          const posicional = codigoPosicionalCW(codigoItem, gi, oi);
          return {
            oi,
            nome: onome,
            n: normalizar(onome),
            preco: Number(o?.price ?? o?.preco ?? o?.additional_price ?? o?.value ?? o?.preco_delta ?? 0) || 0,
            explicito,
            chave,
            posicional,
            origem: origemDaOpcaoCW(g?.id, o?.id),
            // O código que a opção deve ter: o da loja; sem ele, a chave estável; sem os ids (fora do contrato), a posição.
            codigo: explicito ?? chave ?? posicional,
          };
        })
        .filter((o) => o.nome);
      return { gi, nome, n: normalizar(nome), limites: limitesDoGrupoCW(g), opcoes };
    })
    .filter((g) => g.opcoes.length);

  type DoCW = (typeof doCW)[number];
  const par = new Map<number, GrupoLocalCW>();
  const usados = new Set<string>();
  const temCodigo = (l: GrupoLocalCW, codigos: (string | null)[]) =>
    l.opcoes.some((o) => o.codigoPdv != null && codigos.includes(o.codigoPdv));
  const passada = (casa: (g: DoCW, l: GrupoLocalCW) => boolean) => {
    for (const g of doCW) {
      if (par.has(g.gi)) continue;
      const l = locais.find((x) => !usados.has(x.id) && casa(g, x));
      if (l) {
        par.set(g.gi, l);
        usados.add(l.id);
      }
    }
  };
  // INT-R1-51: a identidade da origem gravada (mig 552) antes de qualquer código.
  passada((g, l) => l.opcoes.some((o) => o.origem != null && g.opcoes.some((c) => c.origem === o.origem)));
  passada((g, l) => temCodigo(l, g.opcoes.map((o) => o.chave)));
  passada((g, l) => temCodigo(l, g.opcoes.map((o) => o.explicito)));
  passada((g, l) => normalizar(l.nome) === g.n && l.opcoes.some((o) => ehCodigoPosicionalCW(codigoItem, o.codigoPdv, g.gi)));
  passada((g, l) => normalizar(l.nome) === g.n);

  // Os códigos já usados no produto: a troca nunca põe um código que já está noutra opção.
  const ocupados = new Set<string>();
  for (const l of locais) for (const o of l.opcoes) if (o.codigoPdv) ocupados.add(o.codigoPdv);

  const plano: PlanoDosComplementosCW = { criar: [], acertar: [], daEtapa: 0 };
  const nova = (o: DoCW['opcoes'][number]): OpcaoNovaCW => ({ nome: o.nome, precoDelta: o.preco, codigoPdv: o.codigo, ordem: o.oi, origem: o.origem });
  for (const g of doCW) {
    const l = par.get(g.gi);
    if (!l) {
      plano.criar.push({ nome: g.nome, ...g.limites, ordem: g.gi, opcoes: g.opcoes.map(nova) });
      continue;
    }
    if (l.daEtapa) {
      plano.daEtapa++;
      continue;
    }
    const parO = new Map<number, OpcaoLocalCW>();
    const usadas = new Set<string>();
    const passadaO = (casa: (o: DoCW['opcoes'][number], x: OpcaoLocalCW) => boolean) => {
      for (const o of g.opcoes) {
        if (parO.has(o.oi)) continue;
        const x = l.opcoes.find((y) => !usadas.has(y.id) && casa(o, y));
        if (x) {
          parO.set(o.oi, x);
          usadas.add(x.id);
        }
      }
    };
    // A opção que já é de OUTRA opção do Cardápio Web (identidade gravada diferente) nunca casa pelas provas fracas.
    const livre = (o: DoCW['opcoes'][number], x: OpcaoLocalCW) => !x.origem || x.origem === o.origem;
    passadaO((o, x) => o.origem != null && x.origem === o.origem);
    passadaO((o, x) => livre(o, x) && o.chave != null && x.codigoPdv === o.chave);
    passadaO((o, x) => livre(o, x) && o.explicito != null && x.codigoPdv === o.explicito);
    passadaO((o, x) => livre(o, x) && x.codigoPdv === o.posicional && normalizar(x.nome) === o.n);
    passadaO((o, x) => livre(o, x) && normalizar(x.nome) === o.n);

    const codigos: TrocaDeCodigoCW[] = [];
    const novas: OpcaoNovaCW[] = [];
    const origens: OrigemDaOpcaoCW[] = [];
    for (const o of g.opcoes) {
      const x = parO.get(o.oi);
      if (!x) {
        novas.push(nova(o));
        continue;
      }
      if (o.origem && x.origem !== o.origem) origens.push({ opcaoId: x.id, origem: o.origem });
      const para = o.explicito ?? o.chave;
      if (!para || x.daCatalogo || !x.codigoPdv || x.codigoPdv === para) continue;
      // Só o código SINTÉTICO segue o Cardápio Web: o posicional antigo e a chave estável (que vira o código da loja quando ela
      // põe um). O resto é do dono (V57) — o vínculo segue pela identidade.
      const sintetico = ehCodigoPosicionalCW(codigoItem, x.codigoPdv) || (o.chave != null && x.codigoPdv === o.chave);
      if (!sintetico || ocupados.has(para)) continue;
      codigos.push({ opcaoId: x.id, nome: x.nome, de: x.codigoPdv, para });
      ocupados.add(para);
    }
    const mudouLimite = l.min !== g.limites.min || (l.max ?? null) !== g.limites.max || l.obrigatorio !== g.limites.obrigatorio;
    if (mudouLimite || novas.length || codigos.length || origens.length)
      plano.acertar.push({ grupoId: l.id, nome: l.nome, limites: mudouLimite ? g.limites : null, novas, codigos, origens });
  }
  return plano;
}
