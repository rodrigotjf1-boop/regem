import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { marcacaoGravada, type MarcacaoDeAlergenos } from '../../common/alergenos';
import { type Alcool, alcoolDoPrato, type AvisosDoPrato, avisosDoPrato, type FolhaDoPrato, lerAlcool, lerCru, type RespostaDoAlcool } from '../../common/avisos-do-prato';
import { retratoGravado, trocaDoInsumo } from '../../common/rotulo-do-insumo';
import { nomeComCaraDeAlcool } from './cara-de-alcool';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEITURA DOS ALÉRGENOS DO CARDÁPIO (D2, 18/11/2026 — a regra em `common/alergenos.ts`). Uma consulta por empresa,
// set-based (nunca uma por produto): as folhas de cada produto — os insumos da ficha técnica (sub-receitas e o insumo
// "feito na loja" sem marcação própria descem pela ficha deles; as linhas só de delivery ou só de balcão são embalagem e
// ficam fora), o item de revenda do produto sem ficha e, no combo sem ficha, as folhas dos produtos que ele leva.
// Quem chama: o cardápio online (o bloco da página do produto), a busca do robô, a conferência de Cadastros › Cardápio
// e a gaveta do produto (A6). Empresa sem nenhuma marcação = mapa vazio, sem a consulta grande.
//
// O ÁLCOOL (mig 628) vem pelo mesmo caminho, com uma diferença: a parada é outra. O insumo feito na loja com os alérgenos marcados e o
// álcool em branco encerra a conta dos alérgenos nele, e a do álcool continua descendo pela ficha dele até o bourbon. Por isso a árvore
// carrega as duas marcas (`pelo_alergeno`, `pelo_alcool`), e as respostas do álcool são uma lista à parte das folhas dos alérgenos.
// O insumo feito na loja que respondeu "não" vale até a receita dele o desmentir (`sob_um_nao`): a árvore abre também a receita dele, e de
// lá só fala o ingrediente marcado "sim" e o de nome de bebida que ninguém respondeu (o rum que entrou no molho depois da resposta).
// Vendido sozinho (o produto sem ficha ligado a ele), o insumo feito na loja segue o mesmo caminho na conta do álcool.
// QUEM DECIDE PELA MARCA DE ÁLCOOL lê `alcool` daqui: 'sim', 'nao' ou nulo — e nulo é "ninguém disse", nunca "sem álcool".

export type FolhaDoProduto = FolhaDoPrato & {
  /** Quem conferiu o rótulo deste insumo, e quando (nulo na conferência de antes da mig 628). */
  conferidoPor: string | null;
  conferidoEm: string | null;
  marcas: string[];
};
/** Quem responde pelo álcool, com as marcas do insumo no cadastro: a resposta volta com elas, e diz de qual rótulo é a conferência. */
export type RespostaDoInsumo = RespostaDoAlcool & { marcas: string[] };
export type AlergenosLidos = AvisosDoPrato & {
  folhas: FolhaDoProduto[];
  ajuste: MarcacaoDeAlergenos | null;
  respostasDoAlcool: RespostaDoInsumo[];
  /** As duas marcas do PRÓPRIO produto, como estão gravadas (a resposta do prato é `alcool` e `cru`). */
  proprio: { alcool: Alcool; cru: boolean | null };
  /** A empresa já marcou o álcool em algum lugar? Só aí o "não informado" dele faz sentido para quem responde ao cliente. */
  usaAlcool: boolean;
};

const linhasDe = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
/** Profundidade máxima da árvore da ficha (a mesma da busca do robô). A linha que ficaria por abrir vira folha "não conferida". */
const NIVEL_MAX = 5;
/** O que está dentro de um insumo feito na loja que respondeu "não" e o desmente. O resto fica calado: uma pessoa já respondeu por ele. */
const desmenteONao = (r: RespostaDoAlcool): boolean => r.alcool === 'sim' || (r.alcool === null && nomeComCaraDeAlcool(r.nome));

/** O que a empresa já marcou, no insumo ou no produto: alguma coisa, e o álcool. */
async function marcasDaEmpresa(db: DrizzleDB, tenantId: string): Promise<{ tem: boolean; alcool: boolean }> {
  const r = await db.execute(sql`
    select coalesce(bool_or(true), false) as tem, coalesce(bool_or(x.alcool), false) as alcool
      from (select alcool is not null as alcool from item_estoque
             where tenant_id = ${tenantId}::uuid and deleted_at is null and (alergenos is not null or alcool is not null)
            union all
            select alcool is not null from produto
             where tenant_id = ${tenantId}::uuid and deleted_at is null and (alergenos_ajuste is not null or alcool is not null or cru)) x`);
  const [l] = linhasDe(r);
  return { tem: l?.tem === true, alcool: l?.alcool === true };
}

/** A empresa já marcou algum aviso (alérgeno, álcool ou prato cru)? Sem isso, nada a ler: o cardápio fica como é hoje. */
export const empresaTemAlergenos = async (db: DrizzleDB, tenantId: string): Promise<boolean> => (await marcasDaEmpresa(db, tenantId)).tem;

/**
 * Os alérgenos de cada produto da empresa (ou só dos `produtoIds`). `sempre` = lê mesmo sem nenhuma marcação (a conferência
 * e a gaveta mostram "não informado" com o que falta); sem ele, a empresa que nunca marcou recebe o mapa vazio.
 */
export async function lerAlergenosDoCardapio(
  db: DrizzleDB,
  tenantId: string,
  opcoes: { produtoIds?: string[]; sempre?: boolean } = {},
): Promise<Map<string, AlergenosLidos>> {
  const resultado = new Map<string, AlergenosLidos>();
  if (opcoes.produtoIds && !opcoes.produtoIds.length) return resultado;
  const { tem, alcool: usaAlcool } = await marcasDaEmpresa(db, tenantId);
  if (!opcoes.sempre && !tem) return resultado;
  // Com a lista: os produtos pedidos E os componentes dos combos deles (o ajuste do componente entra na herança do combo).
  const pedidos = opcoes.produtoIds ? sql.join(opcoes.produtoIds.map((id) => sql`${id}::uuid`), sql`, `) : null;
  const filtro = pedidos
    ? sql`and (p.id in (${pedidos}) or p.id in (select x.componente_produto_id from produto_combo_item x
                                               where x.tenant_id = ${tenantId}::uuid and x.deleted_at is null and x.combo_produto_id in (${pedidos})))`
    : sql``;
  // Os produtos (com o ajuste) e os combos: o combo sem ficha herda dos produtos que leva (que entram na leitura).
  const [prodsR, combosR] = await Promise.all([
    db.execute(sql`
      select p.id, p.nome, p.ficha_id, p.item_id, p.alergenos_ajuste, p.alcool, p.cru
        from produto p
       where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null ${filtro}`),
    db.execute(sql`
      select pci.combo_produto_id, pci.componente_produto_id, c.nome as componente_nome
        from produto_combo_item pci
        join produto c on c.id = pci.componente_produto_id and c.tenant_id = pci.tenant_id
       where pci.tenant_id = ${tenantId}::uuid and pci.deleted_at is null and c.deleted_at is null`),
  ]);
  const prods = linhasDe(prodsR);
  const componentes = new Map<string, Array<{ id: string; nome: string }>>();
  for (const r of linhasDe(combosR)) {
    const id = String(r.combo_produto_id);
    componentes.set(id, [...(componentes.get(id) ?? []), { id: String(r.componente_produto_id), nome: String(r.componente_nome ?? '') }]);
  }
  // Os ids que precisam das folhas: os produtos pedidos e os componentes dos combos deles.
  const ids = new Set<string>(prods.map((p) => String(p.id)));
  for (const p of prods) for (const c of componentes.get(String(p.id)) ?? []) ids.add(c.id);
  if (!ids.size) return resultado;
  const listaIds = sql.join([...ids].map((id) => sql`${id}::uuid`), sql`, `);

  const [folhasR, extrasR] = await Promise.all([
    // A árvore da ficha: a linha com sub-receita desce pela sub-receita; a linha com insumo "feito na loja" (item com ficha)
    // SEM marcação própria desce pela ficha dele. O resto é folha. A falta de marcação é de cada conta: a dos alérgenos e a do álcool.
    db.execute(sql`
      with recursive arvore as (
        select p.id as produto_id, fi.item_id, fi.sub_ficha_id, fi.insumo_nome, 0 as nivel, true as pelo_alergeno, true as pelo_alcool, false as sob_um_nao
          from produto p
          join ficha_ingrediente fi on fi.ficha_id = p.ficha_id and fi.tenant_id = p.tenant_id
         where p.tenant_id = ${tenantId}::uuid and p.id in (${listaIds}) and p.ficha_id is not null
           and fi.deleted_at is null and not fi.somente_delivery and not fi.somente_balcao
        union all
        select p.id, p.item_id, null, null, 0, false, true, false
          from produto p
          join item_estoque i on i.id = p.item_id and i.tenant_id = p.tenant_id and i.ficha_id is not null
         where p.tenant_id = ${tenantId}::uuid and p.id in (${listaIds}) and p.ficha_id is null
        union all
        select a.produto_id, fi.item_id, fi.sub_ficha_id, fi.insumo_nome, a.nivel + 1,
               a.pelo_alergeno and (a.sub_ficha_id is not null or ie.alergenos is null),
               a.pelo_alcool and (a.sub_ficha_id is not null or ie.alcool is distinct from 'sim'),
               a.sob_um_nao or (a.sub_ficha_id is null and ie.alcool is not distinct from 'nao')
          from arvore a
          left join item_estoque ie on ie.id = a.item_id and ie.tenant_id = ${tenantId}::uuid
          join ficha_ingrediente fi
            on fi.tenant_id = ${tenantId}::uuid
           and fi.ficha_id = coalesce(a.sub_ficha_id, case when (a.pelo_alergeno and ie.alergenos is null) or (a.pelo_alcool and ie.alcool is distinct from 'sim') then ie.ficha_id end)
         where a.nivel < ${NIVEL_MAX} and fi.deleted_at is null and not fi.somente_delivery and not fi.somente_balcao
      )
      select a.produto_id, a.item_id, a.sub_ficha_id, a.nivel, coalesce(ie.nome, a.insumo_nome) as nome,
             ie.alergenos, ie.alcool, ie.rotulo, ie.marcas, ie.fornecedor_id, ie.ficha_id as item_ficha_id, a.pelo_alergeno, a.pelo_alcool, a.sob_um_nao,
             exists (select 1 from ficha_ingrediente x
                      where x.tenant_id = ${tenantId}::uuid and x.deleted_at is null
                        and not x.somente_delivery and not x.somente_balcao
                        and x.ficha_id = coalesce(a.sub_ficha_id, case when ie.alergenos is null then ie.ficha_id end)) as abre,
             exists (select 1 from ficha_ingrediente x
                      where x.tenant_id = ${tenantId}::uuid and x.deleted_at is null
                        and not x.somente_delivery and not x.somente_balcao
                        and x.ficha_id = coalesce(a.sub_ficha_id, case when ie.alcool is null then ie.ficha_id end)) as abre_alcool
        from arvore a
        left join item_estoque ie on ie.id = a.item_id and ie.tenant_id = ${tenantId}::uuid`),
    // O produto de revenda (sem ficha, ligado a um item do estoque): a folha é o próprio item.
    db.execute(sql`
      select p.id as produto_id, ie.id as item_id, ie.nome, ie.alergenos, ie.alcool, ie.rotulo, ie.marcas, ie.fornecedor_id, ie.ficha_id as item_ficha_id
        from produto p
        join item_estoque ie on ie.id = p.item_id and ie.tenant_id = p.tenant_id
       where p.tenant_id = ${tenantId}::uuid and p.id in (${listaIds}) and p.ficha_id is null`),
  ]);
  const folhas = new Map<string, FolhaDoProduto[]>();
  const por = (produtoId: string, f: FolhaDoProduto) => folhas.set(produtoId, [...(folhas.get(produtoId) ?? []), f]);
  const respostas = new Map<string, RespostaDoInsumo[]>();
  const responde = (produtoId: string, r: RespostaDoInsumo) => respostas.set(produtoId, [...(respostas.get(produtoId) ?? []), r]);
  /** O insumo como folha dos alérgenos e como resposta do álcool. */
  const doInsumo = (r: any, nome: string, itemId: string | null): { folha: FolhaDoProduto; resposta: RespostaDoInsumo } => {
    const marcacao = marcacaoGravada(r.alergenos);
    const alcool = lerAlcool(r.alcool);
    const troca = trocaDoInsumo({ marcacao, alcool, rotulo: r.rotulo, marcas: r.marcas, fornecedorId: r.fornecedor_id });
    const retrato = marcacao?.conferido ? retratoGravado(r.rotulo) : null;
    const marcas = Array.isArray(r.marcas) ? r.marcas.map(String) : [];
    return {
      folha: { nome, itemId, marcacao, troca, conferidoPor: retrato?.porNome ?? null, conferidoEm: retrato?.em ?? null, marcas },
      resposta: { nome, itemId, alcool, troca, marcas },
    };
  };
  for (const r of linhasDe(folhasR)) {
    // A linha que abre (sub-receita, ou insumo feito na loja sem marcação com ficha que tem linhas) não é folha — os filhos
    // dela são; no nível máximo, o que ainda abriria fica como folha não conferida (nunca "não contém" por falta de leitura).
    const produtoId = String(r.produto_id);
    const { folha, resposta } = doInsumo(r, String(r.nome ?? 'insumo sem nome'), r.item_id ? String(r.item_id) : null);
    const noLimite = Number(r.nivel) >= NIVEL_MAX;
    if (r.pelo_alergeno === true && (r.abre !== true || noLimite))
      por(produtoId, r.abre === true ? { ...folha, marcacao: null, troca: null, conferidoPor: null, conferidoEm: null } : folha);
    if (r.pelo_alcool === true && (r.abre_alcool !== true || noLimite)) {
      const dela: RespostaDoInsumo = r.abre_alcool === true ? { ...resposta, alcool: null, troca: null } : resposta;
      if (r.sob_um_nao !== true || desmenteONao(dela)) responde(produtoId, dela);
    }
  }
  for (const r of linhasDe(extrasR)) {
    const { folha, resposta } = doInsumo(r, String(r.nome ?? 'item sem nome'), String(r.item_id));
    por(String(r.produto_id), folha);
    if (!r.item_ficha_id) responde(String(r.produto_id), resposta); // o feito na loja já respondeu pela árvore
  }

  const ajustes = new Map<string, MarcacaoDeAlergenos | null>(prods.map((p) => [String(p.id), marcacaoGravada(p.alergenos_ajuste)]));
  const proprios = new Map<string, { alcool: Alcool; cru: boolean | null }>(prods.map((p) => [String(p.id), { alcool: lerAlcool(p.alcool), cru: lerCru(p.cru) }]));
  /**
   * O que o produto do combo responde sobre o álcool: a conta dele, já feita. O combo dentro do combo responde só pelo "sim" dele: o que
   * ele leva não foi lido, e um "não" marcado no combo não fala pelos produtos.
   */
  const alcoolDoComponente = (id: string): Alcool => {
    const conta = alcoolDoPrato(respostas.get(id) ?? [], proprios.get(id)?.alcool ?? null).alcool;
    return componentes.has(id) && conta === 'nao' ? null : conta;
  };
  for (const p of prods) {
    const id = String(p.id);
    let doProduto = folhas.get(id) ?? [];
    // O combo sem ficha: as folhas dos produtos que leva (com o ajuste de cada um, que só soma); o componente sem folhas usa
    // o ajuste dele como marcação — conferido, responde; senão é uma folha não conferida com o nome dele.
    if (!doProduto.length && !p.ficha_id && componentes.has(id)) {
      doProduto = (componentes.get(id) ?? []).flatMap((c) => {
        const ajusteDoComponente = ajustes.get(c.id) ?? null;
        const dele = folhas.get(c.id);
        const doProprio = { nome: c.nome, itemId: null, troca: null, conferidoPor: null, conferidoEm: null, marcas: [] };
        if (!dele?.length) return [{ ...doProprio, marcacao: ajusteDoComponente }];
        // Componente com folhas: o ajuste dele só soma — entra como folha conferida só pelo que diz (contém/pode conter).
        return ajusteDoComponente
          ? [...dele, { ...doProprio, marcacao: { ...ajusteDoComponente, conferido: true, gluten: null, lactose: null } }]
          : dele;
      });
    }
    const ajuste = ajustes.get(id) ?? null;
    const proprio = proprios.get(id)!;
    // As duas marcas novas passam pelo combo também quando ele tem ficha própria: a bebida que ele leva não está na ficha dele.
    const leva = componentes.get(id) ?? [];
    const respostasDoAlcool = [...(respostas.get(id) ?? []), ...leva.map((c) => ({ nome: c.nome, itemId: null, alcool: alcoolDoComponente(c.id), troca: null, marcas: [] }))];
    const avisos = avisosDoPrato({ folhas: doProduto, ajuste, respostasDoAlcool, ...proprio, cruNoCombo: leva.some((c) => proprios.get(c.id)?.cru === true) });
    resultado.set(id, { ...avisos, folhas: doProduto, ajuste, respostasDoAlcool, proprio, usaAlcool });
  }
  return resultado;
}
