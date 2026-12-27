import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { FUSO_OPERACAO } from '../../common/data';
import { fusoDaLojaDoEstoque } from '../../common/dia-do-estoque';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { juntarPorDocumento, sqlDasNotas } from '../compras-prontas/precos-do-insumo.leitura';
import { gerarFolha } from '../dados-da-loja/copia-pdf';
import { MidiaService } from '../midia/midia.service';
import { type Drinque, type EntradaLida, folhaDaSuspeita, type Suspeita } from './destilado-suspeita';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
/** A mesma régua das outras telas do estoque: sem ela, nenhum número em reais sai daqui. */
const veValores = (u: AuthUser): boolean => !!u.permissoes?.ver_financeiro;

/** Quantas entradas a suspeita oferece: a garrafa que está no bar é de uma das últimas. */
const ENTRADAS_NA_SUSPEITA = 5;
const TETO_DAS_FOTOS = 8 * 1024 * 1024;
/** Uma receita dentro de outra, até aqui. */
const NIVEIS_DA_FICHA = 5;

export interface ProvaDeAntes {
  chave: string;
  lote: string;
  fotoLacre: string;
  fotoRotulo: string;
  pessoas: [string, string];
}
export interface LinhaDoDestilado {
  linhaId: string;
  itemId: string;
  nome: string;
  unidade: string;
  /** O que o documento diz que veio, e a que preço. O preço só vai a quem vê valores em R$. */
  quantidade: number;
  custo: number | null;
  anterior: { dia: string; custo: number } | null;
  /** O recebimento foi desfeito: a prova que já estava guardada volta preenchida, para conferir. */
  prova: ProvaDeAntes | null;
}
export interface EntradaDoDestilado {
  eu: string | null;
  pessoas: { id: string; nome: string }[];
  vendedor: { nome: string; cnpj: string | null; jaVendeu: boolean } | null;
  linhas: LinhaDoDestilado[];
}

/**
 * AS TELAS DO DESTILADO (CF-12, mig 635), na nuvem e no servidor da loja: o que a entrada precisa mostrar para quem confere, e o que juntar quando
 * alguém desconfia de uma garrafa. Só lê. A trava da entrada mora em `common/destilado.ts`, e nenhuma resposta daqui diz se a bebida é boa.
 */
@Injectable()
export class DestiladosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly midia: MidiaService,
  ) {}

  /** Os destilados de um pedido ou de uma nota avulsa que vai entrar, quem pode ter aberto a caixa e de quem ela veio. */
  async daEntrada(u: AuthUser, tipo: unknown, id: string, atual: string | null): Promise<EntradaDoDestilado> {
    if (tipo !== 'compra' && tipo !== 'recebimento') throw new BadRequestException({ statusCode: 400, code: 'CORPO_INVALIDO', message: 'Diga se é um pedido ou uma nota.' });
    const t = u.tenantId;
    const [doc] = linhas(
      await this.db.execute(
        tipo === 'compra'
          ? sql`select d.unidade_id::text as loja, d.fornecedor_id::text as fornecedor from compra_lista d
                 where d.id = ${id}::uuid and d.tenant_id = ${t} and d.deleted_at is null ${sqlUnidadeOuRede('d.unidade_id', atual)}`
          : sql`select d.unidade_id::text as loja, d.fornecedor_id::text as fornecedor from recebimento d
                 where d.id = ${id}::uuid and d.tenant_id = ${t} and d.deleted_at is null ${sqlUnidadeOuRede('d.unidade_id', atual)}`,
      ),
    );
    if (!doc) throw new NotFoundException({ statusCode: 404, code: 'DOCUMENTO_NAO_ENCONTRADO', message: 'Este recebimento não existe mais.' });
    const loja: string | null = doc.loja ?? atual;
    const dele = linhas(
      await this.db.execute(sql`
        select l.id::text as linha, i.id::text as item, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, coalesce(i.unidade_medida, '') as unidade,
               ${tipo === 'compra' ? sql`l.quantidade` : sql`l.qtd_recebida`}::float8 as quantidade, l.custo_unitario::float8 as custo,
               p.chave, p.lote, p.foto_lacre_ref, p.foto_rotulo_ref, p.pessoa1_id::text as pessoa1, p.pessoa2_id::text as pessoa2
          from ${tipo === 'compra' ? sql`compra_item` : sql`recebimento_item`} l
          join item_estoque i on i.id = l.item_id and i.tenant_id = l.tenant_id and i.destilado = 'sim'
          left join lateral (select * from destilado_entrada d where d.tenant_id = l.tenant_id and d.linha_id = l.id order by d.conferida_em desc, d.id limit 1) p on true
         where ${tipo === 'compra' ? sql`l.lista_id` : sql`l.recebimento_id`} = ${id}::uuid and l.tenant_id = ${t}
         order by 3, l.id`),
    );
    const [pessoas, vendedor, notas] = await Promise.all([
      this.equipe(t, loja),
      this.quemVendeu(t, doc.fornecedor ?? null, id),
      veValores(u) && dele.length ? this.db.execute(sqlDasNotas(t, null, dele.map((l) => l.item))).then(linhas) : [],
    ]);
    return {
      eu: pessoas.some((p) => p.id === u.colaboradorId) ? u.colaboradorId : null,
      pessoas,
      vendedor,
      linhas: dele.map((l) => {
        const antes = juntarPorDocumento(
          notas
            .filter((n) => n.item === l.item && n.documento !== id)
            .map((n) => ({ documento: String(n.documento), dia: n.dia, preco: Number(n.preco), quantidade: Number(n.quantidade), fornecedorId: null, fornecedor: null, marca: null, origem: 'entrada' as const })),
        ).pop();
        return {
          linhaId: l.linha,
          itemId: l.item,
          nome: l.nome,
          unidade: l.unidade,
          quantidade: Number(l.quantidade),
          custo: veValores(u) && l.custo != null ? Number(l.custo) : null,
          anterior: antes ? { dia: antes.dia, custo: antes.preco } : null,
          prova: l.chave ? { chave: l.chave, lote: l.lote, fotoLacre: l.foto_lacre_ref, fotoRotulo: l.foto_rotulo_ref, pessoas: [l.pessoa1, l.pessoa2] } : null,
        };
      }),
    };
  }

  /** Quem está na equipe da loja hoje. Sem loja escolhida, a empresa inteira. */
  private async equipe(tenantId: string, loja: string | null): Promise<{ id: string; nome: string }[]> {
    return linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome from colaborador c
         where c.tenant_id = ${tenantId} and c.deleted_at is null and c.status = 'ativo' ${loja ? sql`and (c.unidade_id = ${loja}::uuid or c.unidade_id is null)` : sql``}
         order by c.nome, c.id limit 500`),
    ).map((c) => ({ id: String(c.id), nome: String(c.nome) }));
  }

  private async quemVendeu(tenantId: string, fornecedorId: string | null, documentoId: string): Promise<EntradaDoDestilado['vendedor']> {
    if (!fornecedorId) return null;
    const [f] = linhas(
      await this.db.execute(sql`
        select f.nome, nullif(btrim(f.cnpj), '') as cnpj,
               exists (select 1 from compra_lista c where c.tenant_id = f.tenant_id and c.fornecedor_id = f.id and c.status = 'recebida' and c.id <> ${documentoId}::uuid)
               or exists (select 1 from compra_item ci join compra_lista c on c.id = ci.lista_id and c.tenant_id = ci.tenant_id
                           where ci.tenant_id = f.tenant_id and ci.fornecedor_id = f.id and c.status = 'recebida' and c.id <> ${documentoId}::uuid)
               or exists (select 1 from recebimento r where r.tenant_id = f.tenant_id and r.fornecedor_id = f.id and r.status = 'conferido' and r.id <> ${documentoId}::uuid) as ja
          from fornecedor f where f.id = ${fornecedorId}::uuid and f.tenant_id = ${tenantId}`),
    );
    return f ? { nome: String(f.nome), cnpj: f.cnpj ?? null, jaVendeu: f.ja === true } : null;
  }

  // ─── Alguém desconfiou de uma garrafa ──────────────────────────────────────

  /**
   * O que o Regem já tem de um destilado: as últimas entradas com a prova de cada uma, o que se vendeu desde a escolhida, dia a dia, e os pratos e
   * drinques que o levam. Sem `entrada`, a mais nova.
   */
  async suspeita(u: AuthUser, itemId: string, entrada: string | null, atual: string | null): Promise<Suspeita> {
    const t = u.tenantId;
    const [i] = linhas(
      await this.db.execute(sql`
        select i.id::text as id, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, coalesce(i.unidade_medida, '') as unidade,
               (select coalesce(sum(case m.tipo when 'saida' then -m.quantidade else m.quantidade end), 0)::float8 from movimento_estoque m
                 where m.tenant_id = i.tenant_id and m.item_id = i.id ${atual ? sql`and m.unidade_id = ${atual}::uuid` : sql``}) as saldo
          from item_estoque i
         where i.id = ${itemId}::uuid and i.tenant_id = ${t} and i.deleted_at is null and i.destilado = 'sim' ${sqlUnidadeOuRede('i.unidade_id', atual)}`),
    );
    if (!i) throw new NotFoundException({ statusCode: 404, code: 'PRODUTO_NAO_ENCONTRADO', message: 'Este produto não existe mais, ou não está marcado como destilado.' });
    const fuso = (await fusoDaLojaDoEstoque(this.db, t, atual)) ?? FUSO_OPERACAO;
    const entradas = await this.entradas(t, itemId, atual, fuso);
    const escolhida = (entrada ? entradas.find((e) => e.id === entrada) : null) ?? entradas[0] ?? null;
    const [vendido, drinques, complementos] = await Promise.all([this.vendido(t, itemId, atual, escolhida), this.drinques(t, itemId), this.complementos(t, itemId)]);
    return { produto: { id: i.id, nome: i.nome, unidade: i.unidade }, saldo: Number(i.saldo), entradas, escolhida: escolhida?.id ?? null, vendido, drinques, complementos };
  }

  /** A pasta para a Vigilância, a polícia e o Procon: os mesmos dados, com as fotos. Quem entrega é a pessoa. */
  async pasta(u: AuthUser, itemId: string, entrada: string | null, atual: string | null, agora = new Date()): Promise<{ nome: string; bytes: Buffer }> {
    const s = await this.suspeita(u, itemId, entrada, atual);
    const [loja] = linhas(
      await this.db.execute(sql`
        select coalesce(nullif(btrim(e.nome), ''), 'Loja') || coalesce((select ', ' || u.nome from unidade u where u.tenant_id = e.id and u.id = ${atual}::uuid), '') as nome
          from empresa e where e.id = ${u.tenantId}`),
    );
    const fuso = (await fusoDaLojaDoEstoque(this.db, u.tenantId, atual)) ?? FUSO_OPERACAO;
    const folha = folhaDaSuspeita(s, { loja: String(loja?.nome ?? 'Loja'), quem: u.nome ?? null, em: agora, fuso });
    const imagens = new Map<string, Buffer>();
    const daFoto = s.entradas.find((e) => e.id === s.escolhida);
    for (const ref of daFoto ? [daFoto.fotoLacre, daFoto.fotoRotulo] : []) {
      // A foto que não abre não segura a pasta: no lugar dela, o papel diz que ela não abriu.
      const lida = await this.midia.abrirDaEmpresa(u.tenantId, ref, TETO_DAS_FOTOS).catch(() => null);
      imagens.set(ref, lida?.buffer ?? Buffer.alloc(0));
    }
    return { nome: folha.arquivo, bytes: await gerarFolha(folha.papel, imagens) };
  }

  private async entradas(tenantId: string, itemId: string, loja: string | null, fuso: string): Promise<EntradaLida[]> {
    return linhas(
      await this.db.execute(sql`
        select d.id::text as id, to_char(d.conferida_em at time zone ${fuso}, 'YYYY-MM-DD') as dia, to_char(d.conferida_em at time zone ${fuso}, 'HH24:MI') as hora,
               d.conferida_em::text as em, d.chave, d.lote, d.foto_lacre_ref, d.foto_rotulo_ref,
               (select coalesce(sum(m.quantidade), 0)::float8 from movimento_estoque m
                 where m.tenant_id = d.tenant_id and (m.id = d.movimento_id or m.corrige_id = d.movimento_id)) as quantidade,
               (select array_agg(c.nome order by c.nome, c.id) from colaborador c where c.tenant_id = d.tenant_id and c.id in (d.pessoa1_id, d.pessoa2_id)) as pessoas,
               (select c.nome from colaborador c where c.tenant_id = d.tenant_id and c.id = d.conferida_por) as recebeu,
               coalesce(cl.nota_ref, rc.nota_ref) as nota,
               (select f.nome from fornecedor f where f.tenant_id = d.tenant_id and f.id = coalesce(ci.fornecedor_id, cl.fornecedor_id, rc.fornecedor_id)) as vendedor
          from destilado_entrada d
          left join compra_item ci on d.origem = 'compra' and ci.id = d.linha_id and ci.tenant_id = d.tenant_id
          left join compra_lista cl on d.origem = 'compra' and cl.id = d.origem_id and cl.tenant_id = d.tenant_id
          left join recebimento rc on d.origem = 'recebimento' and rc.id = d.origem_id and rc.tenant_id = d.tenant_id
         where d.tenant_id = ${tenantId} and d.item_id = ${itemId}::uuid and d.desfeita_em is null ${loja ? sql`and (d.unidade_id = ${loja}::uuid or d.unidade_id is null)` : sql``}
         order by d.conferida_em desc, d.id limit ${ENTRADAS_NA_SUSPEITA}`),
    ).map((e) => ({
      id: e.id, dia: e.dia, hora: e.hora, em: e.em, quantidade: Number(e.quantidade), nota: e.nota ?? null, chave: e.chave, lote: e.lote, fotoLacre: e.foto_lacre_ref,
      fotoRotulo: e.foto_rotulo_ref, pessoas: e.pessoas ?? [], recebeu: e.recebeu ?? null, vendedor: e.vendedor ?? null,
    }));
  }

  /** O que saiu por venda desde a entrada, no dia de cada venda. A venda cancelada devolveu o que tinha saído: conta só o que ficou. */
  private async vendido(tenantId: string, itemId: string, loja: string | null, desde: EntradaLida | null): Promise<Suspeita['vendido']> {
    if (!desde) return { porDia: [], total: 0 };
    const porDia = linhas(
      await this.db.execute(sql`
        select v.dia, sum(v.q)::float8 as quantidade from (
          select to_char(min(m.data) filter (where m.tipo = 'saida'), 'YYYY-MM-DD') as dia, sum(case m.tipo when 'saida' then m.quantidade else -m.quantidade end) as q
            from movimento_estoque m
           where m.tenant_id = ${tenantId} and m.item_id = ${itemId}::uuid and m.ref_tipo in ('venda', 'estorno') and m.ref_id is not null
             and m.created_at >= ${desde.em}::timestamptz ${loja ? sql`and m.unidade_id = ${loja}::uuid` : sql``}
           group by m.ref_id
        ) v where v.q > 0 and v.dia is not null group by v.dia order by v.dia`),
    ).map((d) => ({ dia: String(d.dia), quantidade: Number(d.quantidade) }));
    return { porDia, total: porDia.reduce((s, d) => s + d.quantidade, 0) };
  }

  /** As receitas que levam o destilado, direto, por uma sub-receita ou por um preparo da casa. */
  private fichasQueLevam(tenantId: string, itemId: string) {
    return sql`
      with recursive leva as (
        select fi.ficha_id, 1 as nivel from ficha_ingrediente fi
         where fi.tenant_id = ${tenantId} and fi.item_id = ${itemId}::uuid and fi.deleted_at is null and fi.ficha_id is not null
        union
        select fi.ficha_id, l.nivel + 1
          from leva l
          join ficha_ingrediente fi on fi.tenant_id = ${tenantId} and fi.deleted_at is null and fi.ficha_id is not null
           and (fi.sub_ficha_id = l.ficha_id
                or fi.item_id in (select x.id from item_estoque x where x.tenant_id = ${tenantId} and x.ficha_id = l.ficha_id and x.deleted_at is null))
         where l.nivel < ${NIVEIS_DA_FICHA}
      )`;
  }

  /** O que se vende com ele: pela receita, a garrafa ou a dose ligada direto, e o combo que leva um desses. */
  private async drinques(tenantId: string, itemId: string): Promise<Drinque[]> {
    return linhas(
      await this.db.execute(sql`
        ${this.fichasQueLevam(tenantId, itemId)}, direto as (
          select p.id from produto p
           where p.tenant_id = ${tenantId} and p.deleted_at is null
             and (p.item_id = ${itemId}::uuid or p.ficha_id in (select ficha_id from leva)
                  or p.item_id in (select x.id from item_estoque x where x.tenant_id = ${tenantId} and x.ficha_id in (select ficha_id from leva) and x.deleted_at is null))
        )
        select p.id::text as id, p.nome, p.codigo, p.disponivel_balcao, p.disponivel_cardapio, p.canais_pausados, p.no_ifood, p.na_99, p.pausado_estoque, p.permite_negativo
          from produto p
         where p.tenant_id = ${tenantId} and p.deleted_at is null and p.ativo
           and (p.id in (select id from direto)
                or p.id in (select c.combo_produto_id from produto_combo_item c
                             where c.tenant_id = ${tenantId} and c.deleted_at is null and c.componente_produto_id in (select id from direto)))
         order by p.nome, p.id`),
    ).map((p) => ({
      id: p.id, nome: p.nome, codigo: p.codigo ?? null, disponivelBalcao: p.disponivel_balcao === true, disponivelCardapio: p.disponivel_cardapio === true,
      canaisPausados: Array.isArray(p.canais_pausados) ? p.canais_pausados.map(String) : [], noIfood: p.no_ifood === true, na99: p.na_99 === true,
      pausadoEstoque: p.pausado_estoque === true, permiteNegativo: p.permite_negativo === true,
    }));
  }

  /** A opção que soma o destilado a um prato ("Dose extra"): a pausa dela é em Gestão do catálogo › Complementos. */
  private async complementos(tenantId: string, itemId: string): Promise<string[]> {
    return linhas(
      await this.db.execute(sql`
        ${this.fichasQueLevam(tenantId, itemId)}
        select distinct o.nome from opcao o
         where o.tenant_id = ${tenantId} and o.deleted_at is null and o.ativo and (o.item_id = ${itemId}::uuid or o.ficha_id in (select ficha_id from leva))
         order by o.nome`),
    ).map((o) => String(o.nome));
  }
}
