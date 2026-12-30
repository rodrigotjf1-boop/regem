import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { lerCustosMedios } from '../../common/custo-loja';
import { dataNoFuso, somarDias } from '../../common/data';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { MemoriaPorEmpresa } from '../compras-prontas/memoria-por-empresa';
import { juntarPorDocumento, sqlDasNotas } from '../compras-prontas/precos-do-insumo.leitura';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { carregarEstruturaDasFichas } from '../fichas/fichas-carga';
import { composicaoDosPratos, decidir, olharOCusto, type Base, type NotaDoInsumo, type Subiu } from './custo-que-mudou';
import { lerCadastro, lerCombos } from './custos-dos-pratos';
import { ConferirNotaDto } from './dto/lucro.dto';
import { lerAjuste, type Ajuste } from './lucro-ajustes.service';
import {
  ehPresidente, exigirLigado, exigirLojas, linhas, listaPg, lojasDaEmpresa, naAuditoria, naoAchei, proibido, semOsDados, semTabela, uuids, type Executor, type Loja,
} from './lucro.comum';
import { DIAS_DO_LUCRO } from './lucro.leitura';
import { QuadroDoLucroService } from './quadro-do-lucro.service';
import type { Causa, MudouNaLoja } from './tela-do-lucro';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Onde o custo de um prato muda: o cadastro, a receita e o custo médio. A venda não mexe em nenhuma delas. */
export const TABELAS_DO_CUSTO = ['item_estoque', 'item_estoque_unidade', 'ficha_tecnica', 'ficha_ingrediente', 'produto', 'produto_variacao', 'produto_combo_item', 'unidade'];
/** Sem mudança nenhuma, relê de hora em hora: é também a segunda chance da leitura que falhou. */
const VALE = 60 * 60_000;
const RETRATO = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

type NaLoja = { loja: Loja; bases: Map<string, Base>; notas: Map<string, NotaDoInsumo[]> };
type BaseNova = { prato: string; antes: Base | null; depois: Base };
type Mudou = { prato: string } & Omit<MudouNaLoja, 'dia' | 'lojaId'>;

/**
 * O CUSTO QUE MUDOU NA NOTA (LP-7): quando o recebimento muda o custo de um insumo, os pratos que levam ele são comparados com o que estava
 * guardado, e o que apertou ganha a linha com o antes e o depois. É dela que a tela e o aviso do Mister leem.
 *
 * Uma consulta barata diz em que empresa algo mudou, e só essa é lida. O custo e as notas vêm do MESMO retrato do banco: lidos em momentos
 * diferentes, a nota nova com o custo velho pareceria um custo corrigido à mão, e o aviso se perderia. O prato que já foi comparado por outra
 * cópia da API não anda duas vezes: cada base só muda se ainda for a que esta volta leu.
 */
@Injectable()
export class CustoQueMudouService {
  private readonly log = new Logger('CustoQueMudou');
  private readonly olhadas = new MemoriaPorEmpresa<true>(VALE);
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly quadro: QuadroDoLucroService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 645; a chave única `lucroDoPratoLigado` é sempre "não" no servidor da loja).
  // De 5 em 5 minutos, para a tela ter o antes e o depois também em quem não usa o Mister.
  @Cron('35 */5 * * * *')
  async rodar(): Promise<void> {
    if (!lucroDoPratoLigado() || this.rodando) return;
    this.rodando = true;
    try {
      await this.conferir(null);
    } catch (e) {
      if (!semTabela(e)) this.log.warn(`O custo dos pratos não foi comparado agora: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** `empresas` nulo: todas. Devolve as que não deu para olhar agora: ninguém conclui nada delas. */
  async conferir(empresas: readonly string[] | null, agora = new Date()): Promise<string[]> {
    // A mudança de há pouco se relê por dois minutos: a transação longa pode aparecer depois de outra que já andou a marca.
    const lidas = linhas(await this.db.execute(sql`
      select m.tenant_id::text as empresa,
             concat_ws('|', max(m.mudou_em)::text, max(a.versao)::text, case when max(m.mudou_em) > now() - interval '2 minutes' then date_trunc('minute', now())::text end) as marca
        from sync_marcador m
        join empresa e on e.id = m.tenant_id and e.deleted_at is null
        left join lucro_ajuste a on a.tenant_id = m.tenant_id
       where m.tabela = any(${listaPg(TABELAS_DO_CUSTO)}::text[]) ${empresas ? sql`and m.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
       group by m.tenant_id`));
    const { naoLidas } = await this.olhadas.ler(new Map(lidas.map((l) => [l.empresa, l.marca])), {
      agora, todas: !empresas, ler: (tenantId) => this.daEmpresa(tenantId, dataNoFuso(agora)),
      falhou: (e) => { if (!semTabela(e)) this.log.warn(`O custo dos pratos de uma empresa não foi comparado agora: ${semOsDados(e)}`); },
    });
    return naoLidas;
  }

  private async daEmpresa(tenantId: string, hoje: string): Promise<true> {
    const lido = await this.db.transaction(async (tx) => {
      const lojas = await lojasDaEmpresa(tx, tenantId);
      const cadastro = await lerCadastro(tx, tenantId);
      const combos = await lerCombos(tx, tenantId);
      const estrutura = await carregarEstruturaDasFichas(tx, tenantId);
      const custoMedio = await lerCustosMedios(umaPorVez(tx), tenantId);
      const composicao = composicaoDosPratos(estrutura, cadastro, combos);
      const daConta: NaLoja[] = [];
      for (const loja of lojas) {
        const insumos = new Set(cadastro.filter((p) => p.ativo && (!p.lojaId || p.lojaId === loja.id)).flatMap((p) => composicao(p).insumos));
        daConta.push({ loja, bases: await lerBases(tx, loja.id), notas: await lerNotasDosInsumos(tx, tenantId, loja, [...insumos]) });
      }
      return { cadastro, combos, estrutura, custoMedio, composicao, daConta, ajuste: await lerAjuste(tx, tenantId) };
    }, RETRATO);

    for (const { loja, bases, notas } of lido.daConta) {
      const { cadastro, combos, estrutura } = lido;
      const custo = (itemId: string): number => lido.custoMedio(itemId, loja.sozinha ? null : loja.id);
      const olhada = olharOCusto({ id: loja.id, estrutura, cadastro, combos, custo, notas, bases }, lido.composicao);
      const novas: BaseNova[] = [...olhada.andam].map(([prato, depois]) => ({ prato, antes: bases.get(prato) ?? null, depois }));
      const { mudaram, decididas } = await this.decidirOsQueSubiram(tenantId, loja, olhada.subiram, lido.ajuste, hoje);
      novas.push(...decididas.map(([prato, depois]) => ({ prato, antes: bases.get(prato) ?? null, depois })));
      if (novas.length || olhada.saem.length) await this.gravar(tenantId, loja.id, hoje, novas, olhada.saem, mudaram);
    }
    return true;
  }

  /** A conta do prato só é lida quando algum subiu. Se ela falha, nada desta loja é gravado, e a comparação se refaz. */
  private async decidirOsQueSubiram(tenantId: string, loja: Loja, subiram: readonly Subiu[], ajuste: Ajuste, hoje: string): Promise<{ mudaram: Mudou[]; decididas: [string, Base][] }> {
    if (!subiram.length) return { mudaram: [], decididas: [] };
    const noQuadro = new Map((await this.quadro.ler(tenantId, [loja], hoje)).pratos.map((p) => [p.id, p]));
    const decisoes = subiram.map((s) => ({ prato: s.prato, ...decidir(s, noQuadro.get(s.prato), ajuste) }));
    const nomes = await lerNomes(this.db, tenantId, decisoes.flatMap((d) => d.apertou?.causas.map((c) => c.itemId) ?? []));
    return {
      decididas: decisoes.map((d) => [d.prato, d.base]),
      mudaram: decisoes.flatMap(({ prato, apertou }) =>
        apertou ? [{ prato, ...apertou, causas: apertou.causas.map(({ itemId, ...c }): Causa => ({ itemId, nome: nomes.get(itemId) ?? 'um insumo', ...c })) }] : []),
    };
  }

  /** Uma instrução só: a base que outra cópia da API já moveu fica como está, e o prato dela não ganha a segunda linha. */
  private async gravar(tenantId: string, lojaId: string, dia: string, novas: readonly BaseNova[], saem: readonly string[], mudaram: readonly Mudou[]): Promise<void> {
    await repetirNoImpasse(() => this.db.execute(sql`
      with nova as (
        select x.prato, x.antes, x.depois from jsonb_to_recordset(${JSON.stringify(novas)}::jsonb) as x(prato text, antes jsonb, depois jsonb)
      ), andou as (
        insert into lucro_custo_base as b (unidade_id, prato, tenant_id, insumos, updated_at)
        select ${lojaId}::uuid, n.prato, ${tenantId}::uuid, n.depois, clock_timestamp() from nova n order by n.prato
        on conflict (unidade_id, prato) do update set insumos = excluded.insumos, updated_at = excluded.updated_at
          where b.insumos = (select n.antes from nova n where n.prato = b.prato)
        returning b.prato
      ), saiu as (
        delete from lucro_custo_base b where b.unidade_id = ${lojaId}::uuid and b.prato in (select value from jsonb_array_elements_text(${JSON.stringify(saem)}::jsonb))
      )
      insert into lucro_custo_mudou (tenant_id, unidade_id, prato, dia, canal, de_centavos, para_centavos, causas, perde_em)
      select ${tenantId}::uuid, ${lojaId}::uuid, m.prato, ${dia}::date, m.canal, m.de, m.para, m.causas, array(select jsonb_array_elements_text(m."perdeEm"))
        from jsonb_to_recordset(${JSON.stringify(mudaram)}::jsonb) as m(prato text, canal text, de integer, para integer, causas jsonb, "perdeEm" jsonb)
        join andou a on a.prato = m.prato`));
  }

  /**
   * "Está certo": quem cuida da loja olhou a nota, e o preço do insumo é aquele mesmo. Vale para todos os pratos que a nota apertou nesta
   * loja; o custo deles não muda, porque já é o da nota. Dizer de novo dá no mesmo.
   */
  async conferirNota(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ itemId: string; dia: string }> {
    exigirLigado();
    if (!ehPresidente(u) && u.categoria !== 'gerente') throw proibido('O lucro de cada prato é do presidente e do gerente.', 'SO_GESTAO');
    const { itemId, dia } = lerPelaPorta(ConferirNotaDto, corpo);
    const lojas = await exigirLojas(this.db, u, unidade);
    const [achada] = linhas(await this.db.execute(sql`
      with da_nota as (
        select m.id, m.causas from lucro_custo_mudou m
         where m.tenant_id = ${u.tenantId}::uuid and m.unidade_id in (${uuids(lojas.map((l) => l.id))}) and m.dia >= ${somarDias(dataNoFuso(agora), 1 - DIAS_DO_LUCRO)}::date
           and m.causas @> ${JSON.stringify([{ itemId, dia }])}::jsonb
      ), conferiu as (
        update lucro_custo_mudou m
           set causas = (select jsonb_agg(case when c.causa @> ${JSON.stringify({ itemId, dia })}::jsonb then c.causa || '{"certo": true}'::jsonb else c.causa end order by c.n)
                           from jsonb_array_elements(m.causas) with ordinality as c(causa, n)),
               conferido_em = clock_timestamp(), conferido_por = ${u.colaboradorId ?? null}::uuid, conferido_por_nome = ${u.nome ?? null}
          from da_nota d
         where m.id = d.id and not m.causas @> ${JSON.stringify([{ itemId, dia, certo: true }])}::jsonb
        returning m.id
      )
      select d.causas, (select count(*) from conferiu)::int as conferiu from da_nota d limit 1`));
    if (!achada) throw naoAchei('Esta nota não está mais na lista. Abra a tela de novo.', 'NOTA_NAO_ENCONTRADA');
    const { nome } = (achada.causas as Causa[]).find((c) => c.itemId === itemId && c.dia === dia)!;
    if (achada.conferiu) await this.auditoria.registrar(naAuditoria(u, 'conferiu_nota_no_lucro', { insumo: nome, dia }, 'item_estoque', itemId));
    return { itemId, dia };
  }
}

/** A conexão de uma transação faz uma consulta por vez, e `lerCustosMedios` pede duas juntas: a segunda espera a primeira. */
function umaPorVez(tx: Executor): Executor {
  let vez: Promise<unknown> = Promise.resolve();
  return { execute: ((consulta: any) => (vez = vez.then(() => tx.execute(consulta)))) as any };
}

/** Prato → o que estava guardado de cada insumo dele nesta loja. */
async function lerBases(ex: Executor, lojaId: string): Promise<Map<string, Base>> {
  return new Map(linhas(await ex.execute(sql`select prato, insumos from lucro_custo_base where unidade_id = ${lojaId}::uuid`)).map((l) => [l.prato, l.insumos]));
}

/** Insumo → as últimas entradas com preço, da mais antiga para a mais nova. A nota da SEFAZ que ainda não entrou no estoque não mudou custo nenhum. */
async function lerNotasDosInsumos(ex: Executor, tenantId: string, loja: Loja, itens: readonly string[]): Promise<Map<string, NotaDoInsumo[]>> {
  if (!itens.length) return new Map();
  const cruas = new Map<string, Parameters<typeof juntarPorDocumento>[0][number][]>();
  for (const { item, dia, quantidade, preco, documento } of linhas(await ex.execute(sqlDasNotas(tenantId, loja, itens)))) {
    const n = { dia, quantidade, preco, documento, fornecedorId: null, fornecedor: null, marca: null, origem: 'entrada' as const };
    if (cruas.has(item)) cruas.get(item)!.push(n);
    else cruas.set(item, [n]);
  }
  return new Map([...cruas].map(([item, notas]) => [item, juntarPorDocumento(notas)]));
}

/** O nome com que o insumo é comprado: é o que está na nota que a pessoa vai olhar. */
async function lerNomes(ex: Executor, tenantId: string, itens: readonly string[]): Promise<Map<string, string>> {
  if (!itens.length) return new Map();
  const r = await ex.execute(sql`
    select id::text as id, coalesce(nullif(btrim(nome_comercial), ''), nome) as nome from item_estoque where tenant_id = ${tenantId}::uuid and id = any(${listaPg([...new Set(itens)])}::uuid[])`);
  return new Map(linhas(r).map((l) => [l.id, l.nome]));
}
