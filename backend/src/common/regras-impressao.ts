import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { grupoDoCanal } from './grupo-do-canal';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ONDE CADA DOCUMENTO SAI (central de impressão, fase 2; mig 327). Teste do dono na loja
// (17/10/2026): sem impressora escolhida, a via ia para TODAS as impressoras de cupom. Decisões do
// mesmo dia ("1A 2A 3A" e "mais de um local para sair"): cada documento tem a sua lista de
// impressoras, com as vias de cada uma; documento sem regra continua como sempre.
//
//  • balcao     — via do cliente da venda de balcão e da conta da mesa: a impressora do PDV que
//                 vendeu (`pdv`, com `pdvVias`) e/ou as impressoras da lista.
//  • delivery   — via do caixa do pedido externo (iFood, 99, cardápio, telefone; o totem não).
//  • retirada   — via do pedido de canal PARA RETIRAR no balcão (o cliente busca no caixa): as
//                 mesmas do delivery (padrão — nada muda até a loja escolher) ou a sua lista.
//                 Pedido do dono (20/10/2026): "direcionar a impressão desse à parte e não tratar
//                 somente como delivery".
//                 NA ENTREGA (`naEntrega`, pedido do dono de 24/12/2026: "a via só sai depois que o atendente de qualquer
//                 PDV clica em entregue ou recebe o pagamento"): nada sai na chegada do pedido — a via sai na impressora do
//                 PDV que entregou ou cobrou (PDV › Balcão › Retirada / Encomendas) e a via completa da produção espera o KDS
//                 do balcão que imprime ao avançar (`completaDaRetiradaEsperaOKds`). Com ela, a lista não é usada.
//  • entregador — comanda do entregador: as mesmas do delivery (padrão, decisão 2A) ou a sua lista.
//  • cancelamento_delivery — o COMPROVANTE DO CANCELAMENTO de pedido de entrega (pedido do dono, 02/01/2027: "muitos
//                 cancelamentos no delivery nao saiu comprovante na impressora"): onde sai a via do delivery, uma via em cada
//                 impressora (o padrão), ou a sua lista. Até 02/01/2027 ele ia na lista do "Caixa do delivery", que a loja pôs no
//                 balcão por causa do fechamento: quem cancelava no delivery não via o papel. Sem a lista dele e sem a da via do
//                 delivery, continua na do "Caixa do delivery" (`enfileirarViaCliente`), e sem ela, no caminho de sempre.
//  • caixa_delivery — o papel do CAIXA DO DELIVERY: o fechamento do turno, o acerto do entregador e a lista dos pedidos de
//                 entrega. Pedido do dono (22/12/2026): "via que cancela no pdv delivery e de fechamento no pdv
//                 delivery saia no pdv atendimento 1". O caixa do delivery não tem terminal
//                 (é da empresa) e os perfis do comprovante valem também para o balcão — por isso um documento próprio. Sem a
//                 lista, o caminho de sempre (as impressoras do perfil → a do PC que pediu → as de cupom), nunca "não imprime".
//                 A regra MORA NA LINHA DA REDE (revisão de 22/12/2026, achado 1): o caixa do delivery é um só por empresa e
//                 nasce sem loja; a tela de uma loja gravava na linha DELA e o fechamento (loja nula) lia a da rede — a escolha
//                 valia no cancelamento e não no fechamento. Agora lê-se (`lojaDaRegra`) e grava-se (`setConfig`) só na rede.
//  • sangria_delivery — a SANGRIA e o SUPRIMENTO do caixa do delivery (pedido do dono, 26/12/2026: "a sangria feita no atendimento
//                 delivery está saindo agora nos pdvs atendimento balcão"; ERR-2023). Quem tira o dinheiro da gaveta está no
//                 delivery e guarda o papel ali: sai onde sai a via do delivery, uma via em cada impressora — nunca na lista do
//                 "Caixa do delivery", que a loja pode ter posto no balcão. Não é escolha da tela nem se grava: é interno. Sem a
//                 regra do delivery, o caminho de sempre (o perfil → o PC que pediu → as de cupom).
//
// A reimpressão NÃO passa por aqui: sai num lugar só (ERR-247).

/** Os documentos que a tela "Onde cada documento sai" mostra e grava. */
export type DocumentoImpressao = 'balcao' | 'delivery' | 'retirada' | 'entregador' | 'cancelamento_delivery' | 'caixa_delivery';
/** O que se manda imprimir: os da tela e o interno, que segue a regra de outro. */
export type DocumentoParaImprimir = DocumentoImpressao | 'sangria_delivery';
export type AlvoDaRegra = { id: string; vias: number };
export type RegrasDeImpressao = {
  balcao?: { pdv: boolean; pdvVias: number; impressoras: AlvoDaRegra[] };
  delivery?: { impressoras: AlvoDaRegra[] };
  // `naEntrega` só existe ligado (a regra de antes, sem a chave, continua igual — o formato guardado não muda).
  retirada?: { mesmasDoDelivery: boolean; impressoras: AlvoDaRegra[]; naEntrega?: true };
  entregador?: { mesmasDoDelivery: boolean; impressoras: AlvoDaRegra[] };
  cancelamento_delivery?: { mesmasDoDelivery: boolean; impressoras: AlvoDaRegra[] };
  caixa_delivery?: { impressoras: AlvoDaRegra[] };
};

export const VIAS_MAX = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const vias = (v: unknown): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(VIAS_MAX, n) : 1;
};
const objeto = (v: unknown): Record<string, any> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);

/** Lista de impressoras sem repetir (a repetida soma as vias, até o máximo), na ordem em que veio. */
function lista(v: unknown): AlvoDaRegra[] {
  const porId = new Map<string, number>();
  for (const x of Array.isArray(v) ? v : []) {
    const o = objeto(x);
    const id = typeof o?.id === 'string' ? o.id : typeof x === 'string' ? x : '';
    if (!id) continue;
    porId.set(id, Math.min(VIAS_MAX, (porId.get(id) ?? 0) + vias(o?.vias)));
  }
  return [...porId].map(([id, n]) => ({ id, vias: n }));
}

/** O formato guardado, a partir do que veio (da tela ou do banco). Chave ausente = documento sem regra. */
export function normalizarRegras(bruto: unknown): RegrasDeImpressao {
  const r = objeto(bruto) ?? {};
  const saida: RegrasDeImpressao = {};
  const b = objeto(r.balcao);
  if (b) saida.balcao = { pdv: b.pdv !== false, pdvVias: vias(b.pdvVias), impressoras: lista(b.impressoras) };
  const d = objeto(r.delivery);
  if (d) saida.delivery = { impressoras: lista(d.impressoras) };
  const ret = objeto(r.retirada);
  if (ret)
    saida.retirada = {
      mesmasDoDelivery: ret.mesmasDoDelivery !== false,
      impressoras: lista(ret.impressoras),
      ...(ret.naEntrega === true ? { naEntrega: true as const } : {}),
    };
  const e = objeto(r.entregador);
  if (e) saida.entregador = { mesmasDoDelivery: e.mesmasDoDelivery !== false, impressoras: lista(e.impressoras) };
  const canc = objeto(r.cancelamento_delivery);
  if (canc) saida.cancelamento_delivery = { mesmasDoDelivery: canc.mesmasDoDelivery !== false, impressoras: lista(canc.impressoras) };
  const cx = objeto(r.caixa_delivery);
  if (cx) saida.caixa_delivery = { impressoras: lista(cx.impressoras) };
  return saida;
}

/**
 * Para salvar: normaliza e confere as impressoras — só IMPRESSORA desta empresa e EM USO, numa
 * consulta só. O fora de uso é recusado pelo nome (como os destinos de produção, ERR-241).
 */
export async function conferirRegras(db: any, tenantId: string, bruto: unknown): Promise<RegrasDeImpressao> {
  const regras = normalizarRegras(bruto);
  const ids = [
    ...new Set(
      [
        ...(regras.balcao?.impressoras ?? []),
        ...(regras.delivery?.impressoras ?? []),
        ...(regras.retirada?.impressoras ?? []),
        ...(regras.entregador?.impressoras ?? []),
        ...(regras.cancelamento_delivery?.impressoras ?? []),
        ...(regras.caixa_delivery?.impressoras ?? []),
      ].map((a) => a.id),
    ),
  ];
  if (!ids.length) return regras;
  if (!ids.every((x) => UUID.test(x))) throw new BadRequestException('Impressora inválida.');
  const r: any = await db.execute(sql`
    select id, nome, tipo, ativo from equipamento
     where tenant_id = ${tenantId} and id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
  const porId = new Map<string, { nome: string; tipo: string; ativo: boolean }>((r.rows ?? r).map((x: any) => [String(x.id), x]));
  if (ids.some((id) => porId.get(id)?.tipo !== 'impressora'))
    throw new BadRequestException('Impressora não encontrada. Atualize a tela e tente de novo.');
  const fora = ids.filter((id) => !porId.get(id)!.ativo).map((id) => `"${porId.get(id)!.nome}"`);
  if (fora.length === 1) throw new BadRequestException(`A impressora ${fora[0]} está fora de uso (revogada ou desligada): desmarque-a para salvar.`);
  if (fora.length > 1) throw new BadRequestException(`As impressoras ${fora.join(', ')} estão fora de uso (revogadas ou desligadas): desmarque-as para salvar.`);
  return regras;
}

/**
 * A loja de onde se lê a regra de um documento: a da operação; o "Caixa do delivery", SEMPRE a rede (`null`) — o caixa do
 * delivery é um só por empresa, e o `setConfig` grava essa chave só na linha da rede (achado 1 da revisão de 22/12/2026: a
 * tela de uma loja gravava na linha dela, o fechamento lia a da rede e o papel saía no lugar de antes).
 */
export function lojaDaRegra(documento: DocumentoParaImprimir | undefined, unidadeId: string | null): string | null {
  return documento === 'caixa_delivery' ? null : unidadeId;
}

/**
 * O que a tela de uma loja vê das regras: as da linha dela, com o "Caixa do delivery" da linha da REDE (a cópia velha que a
 * linha da loja herdou ao nascer não vale — nunca é lida). Sem a regra na rede, sem o documento.
 */
export function comOCaixaDaRede(daLinha: unknown, daRede: unknown): Record<string, unknown> {
  const { caixa_delivery: _velha, ...resto } = objeto(daLinha) ?? {};
  const daEmpresa = objeto(daRede)?.caixa_delivery;
  return daEmpresa !== undefined && daEmpresa !== null ? { ...resto, caixa_delivery: daEmpresa } : resto;
}

/**
 * O documento do comprovante do cancelamento de um pedido de canal (achado 2 da revisão de 22/12/2026): só o pedido de ENTREGA sai
 * como "Cancelamento do delivery". A retirada, a encomenda para retirar e o consumo no local são cobrados no caixa do BALCÃO (o aceite já os
 * manda à produção do balcão) e a tela PDV · Balcão › Retirada cancela por esta mesma rota; o totem também é do balcão. Esses
 * seguem o caminho de antes (o perfil do cancelamento → o PC que cancelou → as de cupom).
 */
export function documentoDoCancelamento(ped: { tipo?: string | null; canal?: string | null }): DocumentoImpressao | undefined {
  const tipo = String(ped?.tipo ?? '').trim().toLowerCase() || 'entrega'; // a coluna nasce 'entrega' (o `tipoDoPedido` também)
  if (grupoDoCanal(String(ped?.canal ?? '').trim()) === 'totem') return undefined; // 'totem' e 'gogem' — a régua da via
  return tipo === 'entrega' ? 'cancelamento_delivery' : undefined;
}

/**
 * A via da RETIRADA sai na ENTREGA (pedido do dono, 24/12/2026)? Com ela, nada da retirada de canal sai na chegada do pedido: a via
 * do caixa sai na impressora do PDV que entregou ou cobrou (`enfileirarViaCliente`) e a via completa da produção espera o KDS do
 * balcão que imprime ao avançar. Sem ela, como sempre (a via sai ao aceitar o pedido).
 */
export function viaDaRetiradaNaEntrega(regras: RegrasDeImpressao): boolean {
  return regras.retirada?.naEntrega === true;
}

/** As regras da loja: a da unidade; sem ela, a da rede (unidade nula) — como os perfis de cupom. */
export async function regrasDaLoja(db: any, tenantId: string, unidadeId: string | null): Promise<RegrasDeImpressao> {
  const r: any = await db.execute(sql`
    select impressao_regras as regras from delivery_config
     where tenant_id = ${tenantId} and (unidade_id is null ${unidadeId ? sql`or unidade_id = ${unidadeId}::uuid` : sql``})
     order by (unidade_id is null) asc
     limit 1`);
  return normalizarRegras((r.rows ?? r)[0]?.regras);
}

/**
 * Para onde vai este documento: a lista (impressora + vias), ou `null` = sem regra (o caminho de
 * sempre). `impressoraDoPdv` = a impressora de cupom do terminal que vendeu (só o balcão usa).
 */
export function alvosDoDocumento(regras: RegrasDeImpressao, documento: DocumentoParaImprimir, impressoraDoPdv: string | null): AlvoDaRegra[] | null {
  if (documento === 'entregador' || documento === 'retirada') {
    const e = regras[documento];
    if (!e || e.mesmasDoDelivery) return alvosDoDocumento(regras, 'delivery', null);
    return e.impressoras.length ? e.impressoras : null;
  }
  if (documento === 'delivery') return regras.delivery?.impressoras.length ? regras.delivery.impressoras : null;
  // O caixa do delivery tem a lista dele, sem herdar a do delivery: a via do pedido e o papel do caixa saem em lugares diferentes.
  if (documento === 'caixa_delivery') return regras.caixa_delivery?.impressoras.length ? regras.caixa_delivery.impressoras : null;
  // O comprovante do cancelamento com a lista dele.
  const canc = documento === 'cancelamento_delivery' ? regras.cancelamento_delivery : undefined;
  if (canc && !canc.mesmasDoDelivery && canc.impressoras.length) return canc.impressoras;
  // Ele sem a lista, a sangria e o suprimento do delivery: nas impressoras da via do delivery, uma via (as vias da regra são as do pedido).
  if (documento === 'cancelamento_delivery' || documento === 'sangria_delivery')
    return regras.delivery?.impressoras.length ? regras.delivery.impressoras.map((a) => ({ id: a.id, vias: 1 })) : null;
  const b = regras.balcao;
  if (!b) return null;
  const todos = lista([...(b.pdv && impressoraDoPdv ? [{ id: impressoraDoPdv, vias: b.pdvVias }] : []), ...b.impressoras]);
  return todos.length ? todos : null;
}

// ACRESCENTAR impressoras a um documento (assistente "Novo PC com impressora"). IMP-R4-02 (auditoria da Impressão, rodada 4,
// 30/11/2026): o assistente lia a regra, somava a impressora dele e mandava a LISTA inteira — dois assistentes ao mesmo tempo
// (regra vazia na leitura dos dois) gravavam cada um a sua lista e só uma impressora ficava. Agora o assistente manda só o que
// ACRESCENTA (`impressaoAcrescentar`), e o servidor une por id sobre a regra vigente, lida com a linha travada. A edição manual
// da lista (`impressaoRegras`) continua substituindo o documento.
export type DocumentoDoAcrescimo = 'delivery' | 'retirada' | 'balcao';
export type AcrescimoDeImpressao = Partial<Record<DocumentoDoAcrescimo, string[]>>;
const DOCUMENTOS_DO_ACRESCIMO: DocumentoDoAcrescimo[] = ['delivery', 'retirada', 'balcao'];

/** O pedido de acrescentar, conferido na forma: `{ delivery?: ids, retirada?: ids, balcao?: ids }` (ids sem repetir). */
export function lerAcrescimo(bruto: unknown): AcrescimoDeImpressao {
  const r = objeto(bruto);
  if (!r) throw new BadRequestException('Impressoras a acrescentar inválidas.');
  const saida: AcrescimoDeImpressao = {};
  for (const [doc, v] of Object.entries(r)) {
    if (!DOCUMENTOS_DO_ACRESCIMO.includes(doc as DocumentoDoAcrescimo) || !Array.isArray(v) || v.some((x) => typeof x !== 'string' || !UUID.test(x)))
      throw new BadRequestException('Impressoras a acrescentar inválidas.');
    if (v.length) saida[doc as DocumentoDoAcrescimo] = [...new Set(v as string[])];
  }
  return saida;
}

/** Todos os ids do acréscimo, para conferir (impressora desta empresa e em uso) com `conferirRegras`. */
export function regrasDoAcrescimo(acrescimo: AcrescimoDeImpressao): RegrasDeImpressao {
  const ids = [...new Set(DOCUMENTOS_DO_ACRESCIMO.flatMap((d) => acrescimo[d] ?? []))];
  return ids.length ? { delivery: { impressoras: ids.map((id) => ({ id, vias: 1 })) } } : {};
}

/**
 * Os documentos que mudam com o acréscimo, sobre a regra VIGENTE: a união por id — a impressora que já está fica como estava
 * (com as vias dela, na mesma posição); a nova entra no fim com 1 via. Retirada que saía "nas mesmas do delivery" passa a ter
 * a lista própria (o que o assistente sempre fez); balcão sem regra nasce com a impressora do PDV, 1 via.
 */
export function acrescentarNasRegras(vigente: unknown, acrescimo: AcrescimoDeImpressao): RegrasDeImpressao {
  const regras = normalizarRegras(vigente);
  const unir = (atual: AlvoDaRegra[], ids: string[]) => [...atual, ...ids.filter((id) => !atual.some((a) => a.id === id)).map((id) => ({ id, vias: 1 }))];
  const saida: RegrasDeImpressao = {};
  if (acrescimo.delivery?.length) saida.delivery = { impressoras: unir(regras.delivery?.impressoras ?? [], acrescimo.delivery) };
  if (acrescimo.retirada?.length) {
    const antes = regras.retirada && !regras.retirada.mesmasDoDelivery ? regras.retirada.impressoras : [];
    // A escolha "na entrega" fica: o assistente só acrescenta impressoras, nunca muda QUANDO a via sai.
    saida.retirada = { mesmasDoDelivery: false, impressoras: unir(antes, acrescimo.retirada), ...(regras.retirada?.naEntrega ? { naEntrega: true as const } : {}) };
  }
  if (acrescimo.balcao?.length) {
    const base = regras.balcao ?? { pdv: true, pdvVias: 1, impressoras: [] };
    saida.balcao = { ...base, impressoras: unir(base.impressoras, acrescimo.balcao) };
  }
  return saida;
}
