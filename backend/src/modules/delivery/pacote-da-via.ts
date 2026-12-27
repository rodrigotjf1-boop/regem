import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { escolhasDoTexto } from '../../common/adicionais';
import { codigoDoCanal, pedidoNoCanal } from '../../common/via-do-pedido';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { impressaoJob } from '../../db/schema';
import { lerAlergenosDoCardapio } from '../cardapio/alergenos-do-cardapio';
import { linguagemDaImpressora, type LinguagemDaImpressora } from '../producao-pedido/documento-da-impressora';
import { blocoDoPacote, etiquetasDoPacote, type PratoDoPacote } from './bloco-do-pacote';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PACOTE NA VIA DO PEDIDO (fase S2 da "Segurança dos alimentos", mig 628). A via que já vai no pacote, a do delivery, ganha o que os
// pratos dele contêm e as duas frases, na loja que ligou isso em Configurações › Cozinha e alimentos. Quem monta a via é a venda (o
// aceite, a reimpressão e o "PEDIDO ALTERADO") e a comanda do entregador: os dois pedem o bloco aqui, na nuvem e no servidor da loja.
//
// Só na ENTREGA: a Portaria CVS 3/2026 fala do alimento "entregue em domicílio" e "transportado" (arts. 112 e 113). Desligado, a via sai
// como sempre. Nada daqui segura a via: sem conseguir ler os avisos, o pacote diz "não informado", que é o que se sabe naquela hora.

const log = new Logger('PacoteDaEntrega');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const motivo = (e: any) => String(e?.message ?? e).slice(0, 300);
type ViaNaFila = typeof impressaoJob.$inferInsert;

export interface ImpressoraDoPacote {
  id: string;
  nome: string;
  linguagem: LinguagemDaImpressora;
}

export interface AjusteDoPacote {
  /** A loja de que o ajuste fala; nula quando não se sabe qual é (a venda sem loja numa empresa com mais de uma). */
  lojaId: string | null;
  ligado: boolean;
  /** A impressora escolhida para a etiqueta do pacote, quando pode imprimir. Sem ela, o bloco sai na própria via. */
  impressora: ImpressoraDoPacote | null;
  /** Havia uma escolhida, mas ela saiu de uso (desligada, excluída ou sem endereço): o bloco volta para a via. */
  foraDeUso: boolean;
}

/** A impressora `e` imprime agora: em uso e com endereço (o mesmo que a fila exige para mandar o papel). */
const EM_USO = sql.raw(`e.ativo and coalesce(case when e.conexao = 'local' then e.dispositivo else e.host end, '') <> ''`);

/** As impressoras que podem receber a etiqueta do pacote nesta loja (as dela e as da rede) e a escolhida, mesmo que tenha saído de uso. */
export async function impressorasDoPacote(
  db: Pick<DrizzleDB, 'execute'>,
  tenantId: string,
  lojaId: string,
  escolhida: string | null,
): Promise<{ id: string; nome: string; emUso: boolean }[]> {
  return linhas(
    await db.execute(sql`
      select e.id::text as id, e.nome, (${EM_USO}) as "emUso"
        from equipamento e
       where e.tenant_id = ${tenantId}::uuid and e.tipo = 'impressora' and (e.unidade_id = ${lojaId}::uuid or e.unidade_id is null)
         and ((${EM_USO}) or e.id = ${escolhida}::uuid)
       order by e.faz_etiqueta desc, lower(e.nome) collate "C", e.id`),
  ).map((e) => ({ id: e.id, nome: String(e.nome ?? ''), emUso: e.emUso === true }));
}

/** O ajuste do pacote da loja. A venda sem loja usa a única da empresa; com mais de uma, não se sabe qual, e a frase não sai. */
export async function lerAjusteDoPacote(db: Pick<DrizzleDB, 'execute'>, tenantId: string, unidadeId: string | null): Promise<AjusteDoPacote> {
  const lojas = linhas(
    await db.execute(sql`
      select u.id::text as loja, c.frase_pacote as ligado, c.pacote_impressora_id::text as escolhida,
             e.id::text as impressora, e.nome, e.linguagem_etiqueta as linguagem
        from unidade u
        left join cozinha_config c on c.tenant_id = u.tenant_id and c.unidade_id = u.id
        left join equipamento e on e.id = c.pacote_impressora_id and e.tenant_id = u.tenant_id and e.tipo = 'impressora'
             and (e.unidade_id is null or e.unidade_id = u.id) and ${EM_USO}
       where u.tenant_id = ${tenantId}::uuid and ${unidadeId ? sql`u.id = ${unidadeId}::uuid` : sql`u.deleted_at is null`}
       limit 2`),
  );
  if (lojas.length !== 1) return { lojaId: null, ligado: false, impressora: null, foraDeUso: false };
  const [l] = lojas;
  return {
    lojaId: l.loja,
    ligado: l.ligado === true,
    impressora: l.impressora ? { id: l.impressora, nome: String(l.nome ?? ''), linguagem: linguagemDaImpressora(l.linguagem) } : null,
    foraDeUso: l.escolhida != null && !l.impressora,
  };
}

/** O que o pacote leva: cada prato com os avisos dele, e se algum tem adicional escolhido. */
interface ConteudoDoPacote {
  pratos: PratoDoPacote[];
  comAdicionais: boolean;
}

const nomeDoItem = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Item do pedido';
/** "Sem cebola" tira; o resto põe, e o que se põe pode ter alérgeno que o prato não tem. */
const poe = (tipo: unknown, nome: unknown) => tipo !== 'remover' && escolhasDoTexto(String(nome ?? '')).some((e) => e.tipo === 'adicionar');

/**
 * Os pratos do pacote, pela venda; sem ela (o pedido ainda não aceito), pelos itens do pedido. O que o cliente escolheu dentro do combo
 * e é um produto da loja conta como prato. O item que não está ligado a produto nenhum fica sem aviso: sai "não informado", com o nome.
 */
async function lerConteudo(db: DrizzleDB, tenantId: string, pedido: any, comandaId: string | null): Promise<ConteudoDoPacote> {
  const doPedido: any[] = Array.isArray(pedido?.itens) ? pedido.itens : [];
  const daVenda = comandaId
    ? linhas(
        await db.execute(sql`
          select ci.produto_id::text as "produtoId", ci.descricao,
                 (select jsonb_agg(jsonb_build_object('tipo', x.tipo, 'nome', x.nome, 'produtoId', x.produto_ref_id) order by x.id)
                    from comanda_item_complemento x where x.comanda_item_id = ci.id and x.tenant_id = ci.tenant_id) as escolhas
            from comanda_item ci
           where ci.tenant_id = ${tenantId}::uuid and ci.comanda_id = ${comandaId}::uuid
           order by ci.created_at, ci.id`),
      )
    : [];
  const itens: { produtoId: string | null; nome: string }[] = daVenda.length
    ? daVenda.flatMap((i) => [
        { produtoId: i.produtoId, nome: i.descricao },
        ...((i.escolhas ?? []) as any[]).filter((e) => e.produtoId && poe(e.tipo, e.nome)).map((e) => ({ produtoId: String(e.produtoId), nome: e.nome })),
      ])
    : doPedido.map((i) => ({ produtoId: UUID.test(String(i?.produtoId ?? '')) ? String(i.produtoId) : null, nome: i?.descricao }));
  const comAdicionais =
    daVenda.some((i) => ((i.escolhas ?? []) as any[]).some((e) => poe(e.tipo, e.nome))) ||
    doPedido.some((i) => (typeof i?.complementos === 'string' && poe(null, i.complementos)) || (!daVenda.length && Array.isArray(i?.opcaoIds) && i.opcaoIds.length > 0));

  const ids = [...new Set(itens.flatMap((i) => (i.produtoId ? [i.produtoId] : [])))];
  const nomes = new Map<string, string>(
    ids.length
      ? linhas(await db.execute(sql`select id::text as id, nome from produto where tenant_id = ${tenantId}::uuid and id = any(${`{${ids.join(',')}}`}::uuid[])`)).map((p) => [p.id, p.nome])
      : [],
  );
  const avisos = await lerAlergenosDoCardapio(db, tenantId, { produtoIds: ids });
  return {
    pratos: itens.map((i) => ({ nome: nomeDoItem((i.produtoId && nomes.get(i.produtoId)) || i.nome), avisos: (i.produtoId && avisos.get(i.produtoId)) || null })),
    comAdicionais,
  };
}

/** O nome da loja como o cliente a conhece e o papel da etiqueta: as mesmas escolhas da etiqueta de validade. */
export async function cabecaDaEtiqueta(db: Pick<DrizzleDB, 'execute'>, tenantId: string, lojaId: string | null): Promise<{ loja: string | null; tamanho: string | null }> {
  const [l] = linhas(
    await db.execute(sql`
      select (select nullif(btrim(nome_publico), '') from cardapio_config where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid order by id limit 1) as da_loja,
             (select nullif(btrim(nome_publico), '') from cardapio_config where tenant_id = ${tenantId}::uuid and unidade_id is null order by id limit 1) as da_rede,
             (select nullif(btrim(nome), '') from empresa where id = ${tenantId}::uuid) as da_empresa,
             (select tamanho from etiqueta_template where tenant_id = ${tenantId}::uuid and padrao order by id limit 1) as tamanho`),
  );
  return { loja: l?.da_loja ?? l?.da_rede ?? l?.da_empresa ?? null, tamanho: l?.tamanho ?? null };
}

export interface BlocoDaVia {
  /** As linhas para a própria via; vazio = a via sai como sempre. */
  naVia: string[];
  /** As etiquetas para gravar junto com a via, quando a loja escolheu uma impressora para elas. */
  etiquetas: ViaNaFila[];
}
const SEM_BLOCO: BlocoDaVia = { naVia: [], etiquetas: [] };

/** Esta venda já tem a etiqueta do pacote na fila deste banco, esperando ou impressa. A que falhou e a descartada não contam. */
const jaTemEtiqueta = async (db: DrizzleDB, tenantId: string, comandaId: string): Promise<boolean> =>
  linhas(
    await db.execute(sql`
      select 1 from impressao_job
       where tenant_id = ${tenantId}::uuid and comanda_id = ${comandaId}::uuid and via = 'etiqueta' and status not in ('erro', 'descartado')
       limit 1`),
  ).length > 0;

/**
 * O bloco do pacote deste pedido, pronto para quem monta a via. Nunca lança. `semRepetirEtiqueta`: a comanda do entregador, que sai depois
 * do aceite, só manda a etiqueta que ainda falta; a reimpressão pedida e o "PEDIDO ALTERADO" mandam sempre.
 */
export async function blocoDaVia(
  db: DrizzleDB,
  o: { tenantId: string; unidadeId: string | null; pedido: any; comandaId: string | null; semRepetirEtiqueta?: boolean },
): Promise<BlocoDaVia> {
  const tipo = String(o.pedido?.tipo ?? '').trim().toLowerCase();
  if (!o.pedido || (tipo && tipo !== 'entrega')) return SEM_BLOCO;
  let ajuste: AjusteDoPacote;
  try {
    ajuste = await lerAjusteDoPacote(db, o.tenantId, o.unidadeId);
  } catch (e) {
    log.error(`o ajuste do pacote não foi lido; a via sai sem o bloco: ${motivo(e)}`);
    return SEM_BLOCO;
  }
  if (!ajuste.ligado) return SEM_BLOCO;
  let conteudo: ConteudoDoPacote;
  try {
    conteudo = await lerConteudo(db, o.tenantId, o.pedido, o.comandaId);
  } catch (e) {
    log.error(`os avisos do pacote não foram lidos; sai "não informado": ${motivo(e)}`);
    conteudo = { pratos: [{ nome: 'Pedido', avisos: null }], comAdicionais: false };
  }
  const bloco = blocoDoPacote(conteudo.pratos, conteudo);
  if (!ajuste.impressora) return { naVia: bloco, etiquetas: [] };
  try {
    if (o.semRepetirEtiqueta && o.comandaId && (await jaTemEtiqueta(db, o.tenantId, o.comandaId))) return SEM_BLOCO;
    const p = o.pedido;
    const { loja, tamanho } = await cabecaDaEtiqueta(db, o.tenantId, ajuste.lojaId);
    const etiquetas = etiquetasDoPacote({
      titulo: p.numero != null ? `Pedido ${p.numero}` : 'Pedido da entrega',
      loja,
      canal: codigoDoCanal(p.canal, p.displayId, p.numero) ? (pedidoNoCanal(p.canal, p.displayId, p.numero) ?? null) : null,
      pratos: conteudo.pratos.map((x) => x.nome),
      linhas: bloco,
      tamanho,
      linguagem: ajuste.impressora.linguagem,
    });
    const { id: equipamentoId } = ajuste.impressora;
    return {
      naVia: [],
      etiquetas: etiquetas.map((texto) => ({ tenantId: o.tenantId, unidadeId: o.unidadeId ?? ajuste.lojaId, equipamentoId, pedidoId: null, comandaId: o.comandaId, via: 'etiqueta', conteudo: texto })),
    };
  } catch (e) {
    log.error(`a etiqueta do pacote não foi montada; o bloco sai na via: ${motivo(e)}`);
    return { naVia: bloco, etiquetas: [] };
  }
}
