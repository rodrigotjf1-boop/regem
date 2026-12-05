// O ENVIO À 99 ITEM A ITEM (R3 da Gestão do catálogo, fase F2; mig 402) — as regras puras, sem banco nem rede.
//
// A API da 99 (doc 1967 "Update One Item", 1969 "Update Item Status", 1961 "Get Store Menu Details"):
//   • `updateItem` exige o item INTEIRO em toda chamada — nome, preço, situação e "vende separado" (os quatro
//     obrigatórios) — e troca o que vier. Então o Regem lê o item como a 99 tem (`item/list`) e devolve tudo igual,
//     mudando só o que é dele (o preço, o nome, a descrição). A foto, os horários, a ordem e o campo livre do PDV voltam
//     como estavam; a promoção (`activity_price`) NÃO vai: a doc diz que esta chamada não muda promoção;
//   • `updateItemStatus` muda só a situação (1 disponível, 2 indisponível) e diz item a item o que deu certo;
//   • preço SEMPRE em centavos, inteiro.

/** Os limites da 99 (doc 1967): o que passa disso não vai — o motivo fica no "último envio à 99". */
export const LIMITE_NOME_99 = 180;
export const LIMITE_DESCRICAO_99 = 1500;

/**
 * A foto que a 99 aceita no `head_img` (doc 1963 e 1967, conferidas em 03/12/2026): "JPEG, JPG or PNG", em HTTPS. Foto fora
 * disso a 99 NÃO recusa — "the image will not be updated" — e o Regem mostrava "enviado" sem a foto mudar lá (ERR-1228).
 * O Regem aceita subir WebP e GIF: esses não vão, com o motivo. Endereço sem extensão passa (não dá para saber).
 * Devolve o motivo de não mandar, ou null.
 */
export function motivoDaFotoQueA99NaoAceita(url: string): string | null {
  let caminho = url;
  try {
    caminho = new URL(url).pathname;
  } catch {
    /* fica o texto inteiro */
  }
  const ext = (/\.([a-z0-9]+)$/i.exec(caminho)?.[1] ?? '').toLowerCase();
  if (!ext || ['jpg', 'jpeg', 'png'].includes(ext)) return null;
  return `a 99 só aceita foto JPG ou PNG, e esta é ${ext.toUpperCase()}: troque a foto no Regem por uma JPG ou PNG e mande de novo`;
}

/** O que mudar no item (o resto volta como a 99 tem). Preço em centavos; `foto` = o endereço público da foto do Regem (F6). */
export type MudancaNoItem = { preco?: number; nome?: string; descricao?: string; foto?: string };

/** Os campos que a doc 1967 aceita no `updateItem` (fora o `auth_token`, que o serviço põe). */
const CAMPOS_QUE_VOLTAM = ['app_external_id', 'sold_info_intl', 'head_img', 'priority'] as const;

const tem = (v: unknown) => v !== undefined && v !== null;

/**
 * O corpo do `updateItem` (sem o `auth_token`): o item como a 99 devolveu na leitura, com a mudança do Regem por cima.
 * A situação e o "vende separado" voltam como lá estão (uma mudança de preço não reativa nem pausa o item).
 */
export function itemParaAtualizar(daLista: Record<string, any>, mudar: MudancaNoItem): Record<string, unknown> {
  const corpo: Record<string, unknown> = {
    app_item_id: String(daLista.app_item_id),
    item_name: mudar.nome ?? String(daLista.item_name ?? ''),
    price: mudar.preco ?? Number(daLista.price),
    status: Number(daLista.status) === 2 ? 2 : 1,
    is_sold_separately: daLista.is_sold_separately !== false,
  };
  if (mudar.descricao !== undefined) corpo.short_desc = mudar.descricao;
  else if (tem(daLista.short_desc)) corpo.short_desc = daLista.short_desc;
  for (const k of CAMPOS_QUE_VOLTAM) if (tem(daLista[k])) corpo[k] = daLista[k];
  // "Mandar esta foto à 99" (R3 F6): a 99 baixa a foto pelo endereço (doc 1967, `head_img`).
  if (mudar.foto !== undefined) corpo.head_img = mudar.foto;
  return corpo;
}

// ── O COMPLEMENTO (R3 F3b; mig 404) ─────────────────────────────────────────────────────────────────────────────
// Na 99, o complemento é um item que entra nos grupos (`modifier_groups`) com um preço POR GRUPO. O "Update Modifier
// Group" (doc 1971) troca o grupo inteiro: nome e `buy_mode` obrigatórios, a regra (obrigatório, mínimo, máximo) e a lista
// das opções com o preço de cada uma. Então o Regem devolve o grupo como a 99 tem, trocando SÓ o preço da opção dele.

/** Os campos do grupo que voltam como a 99 tem (doc 1971, fora o `auth_token` e os montados abaixo). */
const CAMPOS_DO_GRUPO_QUE_VOLTAM = ['app_external_id', 'is_required', 'quantity_min_permitted', 'quantity_max_permitted'] as const;

/** Os grupos da 99 que têm a opção com este código. */
export function gruposComOItem(grupos: unknown[], codigo: string): Record<string, any>[] {
  return (Array.isArray(grupos) ? grupos : []).filter(
    (g: any) => Array.isArray(g?.app_mg_items) && g.app_mg_items.some((it: any) => String(it?.app_item_id) === codigo),
  ) as Record<string, any>[];
}

/**
 * O corpo do `updateModifierGroup` (sem o `auth_token`): o grupo como a 99 devolveu na leitura, com o preço da opção do
 * código trocado (em centavos). As outras opções e a regra de escolha voltam iguais.
 */
export function grupoParaAtualizar(daLista: Record<string, any>, codigo: string, preco: number): Record<string, unknown> {
  const corpo: Record<string, unknown> = {
    modifier_group_name: String(daLista.modifier_group_name ?? ''),
    app_modifier_group_id: String(daLista.app_modifier_group_id),
    buy_mode: Number(daLista.buy_mode) === 1 ? 1 : 0,
    app_mg_items: (Array.isArray(daLista.app_mg_items) ? daLista.app_mg_items : []).map((it: any) => {
      const id = String(it?.app_item_id);
      const valor = id === codigo ? preco : it?.price;
      return tem(valor) ? { app_item_id: id, price: Number(valor) } : { app_item_id: id };
    }),
  };
  for (const k of CAMPOS_DO_GRUPO_QUE_VOLTAM) if (tem(daLista[k])) corpo[k] = daLista[k];
  return corpo;
}

/** Reais (texto ou número do banco) → centavos inteiros (o que a 99 recebe). */
export const centavos = (v: unknown): number => Math.round(Number(v) * 100);

/** O que fazer com a resposta da 99 (o `errno`). */
export type Desfecho99 = {
  /** aplicado | nao_encontrado | recusado | dispensado */
  resultado: string;
  /** Tentar de novo mais tarde. */
  repetir: boolean;
  resposta: Record<string, unknown>;
  erro: string | null;
};

/**
 * O `errno` da 99 vira o desfecho: 0 = aplicado; sem resposta (-1), sem token (-2), erro de sistema (10000, 10001) e
 * autorização expirada (10102, que já tentou com token novo) = tentar de novo; o resto (10002 parâmetro, e os que a doc
 * não lista) = recusado, com a mensagem da 99 — repetir não resolve.
 */
export function desfechoDoErrno(errno: number, errmsg: string | null, extra: Record<string, unknown> = {}): Desfecho99 {
  if (errno === 0) return { resultado: 'aplicado', repetir: false, resposta: { errno, ...extra }, erro: null };
  const frase = errmsg ? `A 99 respondeu: ${errmsg}` : `A 99 recusou (código ${errno}).`;
  if ([-1, -2, -3, 10000, 10001, 10102].includes(errno))
    return { resultado: 'erro', repetir: true, resposta: { errno, mensagem: errmsg, ...extra }, erro: `errno ${errno}${errmsg ? `: ${errmsg}` : ''}` };
  return { resultado: 'recusado', repetir: false, resposta: { errno, mensagem: errmsg, frase, ...extra }, erro: `errno ${errno}${errmsg ? `: ${errmsg}` : ''}` };
}

/** Espera antes da próxima tentativa (1, 2, 5, 10, 30 e depois 60 minutos) — a régua do Orzuni. */
export function recuoMinutos99(tentativas: number): number {
  const passos = [1, 2, 5, 10, 30];
  return passos[Math.max(0, tentativas - 1)] ?? 60;
}

/** Desiste depois de 24 h sem conseguir (a tela diz para salvar de novo). */
export const DESISTIR_99_DEPOIS_HORAS = 24;
/** Reserva de um envio em andamento: se o processo morrer no meio, ele volta à fila sozinho. */
export const RESERVA_99_MINUTOS = 2;

/**
 * O desfecho do `updateItemStatus` (doc 1969) para UM código: ela responde item a item o que deu certo (`data.success`)
 * e o que não (`data.failed`). Só é "aplicado" com o código na lista do que deu certo; no que não deu certo, "não
 * encontrado" (código que a loja não tem lá). O `errno` 0 SEM o código em nenhuma das listas (resposta sem o resultado
 * do item, ou só com OUTRO item) não confirma nada: fica para tentar de novo, com a mesma linha (INT-R1-19).
 */
export function desfechoDaSituacao99(
  r: { errno: number; errmsg: string | null; sucesso: string[]; falha: string[] },
  codigo: string,
  status: 1 | 2,
): Desfecho99 {
  if (r.errno !== 0) return desfechoDoErrno(r.errno, r.errmsg, { status });
  if (r.sucesso.includes(codigo)) return desfechoDoErrno(0, r.errmsg, { status });
  if (r.falha.includes(codigo))
    return {
      resultado: 'nao_encontrado',
      repetir: false,
      resposta: { errno: 0, status, frase: `A 99 não mudou o item com o código ${codigo}: confira se ele existe no cardápio desta loja na 99.` },
      erro: null,
    };
  return {
    resultado: 'erro',
    repetir: true,
    resposta: { errno: 0, status, frase: `A 99 respondeu sem dizer se o item com o código ${codigo} mudou: o Regem tenta de novo.` },
    erro: `a 99 não confirmou o item ${codigo}`,
  };
}

/** O produto como a leitura do "Exportar catálogo" traz (o SELECT de `lerCatalogoParaExport` com as colunas da 99). */
export type ProdutoParaA99 = {
  id: string;
  codigo?: string | null;
  categoria_id?: string | null;
  na_99?: boolean | null;
  canais_pausados?: unknown;
  pausado_estoque?: boolean | null;
  esgotado_na_loja?: boolean | null;
};

/**
 * O que o "Exportar catálogo" manda à 99 — a MESMA régua do envio item a item (`montarChamada` do
 * `Food99CatalogoEnvioService`), para os dois caminhos não discordarem (INT-R1-16 e 17):
 *  • só com CÓDIGO PDV: o código é a identidade do item na 99 — a conferência, o preço, a pausa e o pedido de volta ligam
 *    por ele. Antes, sem código, o produto ia com o id do Regem e ficava sem preço e pausa pela fila (que só anda por
 *    código);
 *  • com o direito `precos_na_99`, só o marcado "Está na 99" (`na_99`); sem o direito (o de sempre), todo produto do
 *    cardápio;
 *  • só o disponível: o esgotado (no produto ou na loja da 99) e o pausado na 99 não vão, como o pausado já não ia.
 * O que ficou de fora e tem código vai em `pausarLa`: o item que a 99 já tenha fica INDISPONÍVEL lá (o envio item a item
 * também pausa, nunca apaga).
 */
export function selecaoDaExportacao99(produtos: ProdutoParaA99[], o: { comDireito: boolean }) {
  const enviar: ProdutoParaA99[] = [];
  const pausarLa: string[] = [];
  let semCodigo = 0;
  let foraDa99 = 0;
  let indisponiveis = 0;
  for (const p of produtos) {
    const codigo = String(p.codigo ?? '').trim();
    if (!codigo) {
      semCodigo++;
      continue;
    }
    const pausados = Array.isArray(p.canais_pausados) ? (p.canais_pausados as unknown[]).map(String) : [];
    if (o.comDireito && p.na_99 !== true) {
      foraDa99++;
      pausarLa.push(codigo);
    } else if (pausados.includes('99food') || p.pausado_estoque === true || p.esgotado_na_loja === true) {
      indisponiveis++;
      pausarLa.push(codigo);
    } else enviar.push(p);
  }
  return { enviar, pausarLa: [...new Set(pausarLa)], semCodigo, foraDa99, indisponiveis };
}

/**
 * A pausa do "Exportar catálogo" conciliada CÓDIGO A CÓDIGO com a resposta do `updateItemStatus` (INT-R2-06 e 10, auditoria
 * de Integrações R2/R3): `pedidos` = quantos o Regem pediu para ficar indisponíveis lá; `confirmados` = na lista do que deu
 * certo; `recusados` = na lista do que não deu (a 99 não tem o item) ou recusa que repetir não resolve; `pendentes` = sem o
 * resultado do código (resposta sem ele, a 99 fora ou sem token) — ficam para a próxima tentativa. A mesma régua do envio
 * item a item (`desfechoDaSituacao99`): só o código na lista do sucesso confirma.
 */
export type PausaDaExportacao99 = { pedidos: number; confirmados: string[]; recusados: string[]; pendentes: string[] };

export function conciliarPausaDa99(
  codigos: string[],
  r: { errno: number; errmsg: string | null; sucesso: string[]; falha: string[] } | null,
): PausaDaExportacao99 {
  const out: PausaDaExportacao99 = { pedidos: codigos.length, confirmados: [], recusados: [], pendentes: [] };
  for (const codigo of codigos) {
    const d = r ? desfechoDaSituacao99(r, codigo, 2) : null;
    if (d?.resultado === 'aplicado') out.confirmados.push(codigo);
    else if (d && !d.repetir) out.recusados.push(codigo);
    else out.pendentes.push(codigo);
  }
  return out;
}
