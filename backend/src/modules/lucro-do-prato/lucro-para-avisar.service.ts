import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { DIAS_DO_PRECO, type Lidos } from '../compras-prontas/compras-para-avisar';
import { MemoriaPorEmpresa } from '../compras-prontas/memoria-por-empresa';
import { ContasParaAvisarService, type ContasParaAvisar } from './contas-para-avisar.service';
import { CustoQueMudouService, TABELAS_DO_CUSTO } from './custo-que-mudou.service';
import { lerAdiados, lerCustosQueMudaram, porPrato, type MudouGuardado } from './lucro-guardado.leitura';
import { linhas, listaPg, lojasDaEmpresa, semOsDados, semTabela, type Loja } from './lucro.comum';
import { corteDe, sugestaoDe, type Sugestao } from './quadro-do-lucro';
import { QuadroDoLucroService } from './quadro-do-lucro.service';
import { aindaAperta } from './tela-do-lucro';

/**
 * Um prato que a nota apertou e que ainda está apertado, com o preço que resolve. `id`: a linha guardada, que é o nome desta mudança. `velho`:
 * já passou de um quarto de hora, e o aviso dele não espera mais por ninguém. Leva custo: quem entrega confere a pessoa.
 */
export type PratoQueApertou = Pick<MudouGuardado, 'id' | 'prato' | 'dia' | 'de' | 'para' | 'causas' | 'perdeEm'> & {
  tenantId: string;
  loja: Loja;
  nome: string;
  sugestao: Extract<Sugestao, { para: number }> | null;
  velho: boolean;
};
/** `pratos` nulo: não deu para ler agora, e ninguém conclui nada disso. */
export type LucroParaAvisar = { pratos: Lidos<PratoQueApertou> | null };

/** Sem nada mudar, a conta se refaz de hora em hora: a venda também muda quanto volta por mês. */
const VALE = 60 * 60_000;
const MINUTOS_DE_ESPERA = 15;
type Recente = { ids: Set<string>; velhos: Set<string>; marca: string };

/**
 * O QUE O LUCRO DE CADA PRATO TEM A AVISAR (LP-7), para a rotina de avisos do Mister, de minuto em minuto. Não conhece o Mister (ERR-625):
 * devolve os fatos, com a conta da tela, e é ele quem escreve a mensagem e escolhe a quem vai. Uma consulta barata de todas as empresas diz em
 * qual algo mudou, e só nessa a conta roda. Nunca lança.
 */
@Injectable()
export class LucroParaAvisarService {
  private readonly log = new Logger('LucroParaAvisar');
  private readonly dasEmpresas = new MemoriaPorEmpresa<Omit<PratoQueApertou, 'velho'>[]>(VALE);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly custos: CustoQueMudouService,
    private readonly quadro: QuadroDoLucroService,
    @Optional() private readonly dasContas?: ContasParaAvisarService,
  ) {}

  /** O que o vale, a maquininha e as contas de consumo têm a avisar. Nulo: a chave está desligada. */
  async contas(empresas: readonly string[] | null, agora = new Date()): Promise<ContasParaAvisar | null> {
    return (await this.dasContas?.ler(empresas, agora)) ?? null;
  }

  /** Empresa → as mudanças destes dias que já estão guardadas. Com a chave desligada, ou sem conseguir ler, nenhuma. */
  async jaGuardadas(empresas: readonly string[] | null, agora = new Date()): Promise<Map<string, ReadonlySet<string>>> {
    const recentes = lucroDoPratoLigado() ? await this.semParar(() => this.recentes(empresas, agora)) : null;
    return new Map([...(recentes ?? [])].map(([t, r]) => [t, r.ids]));
  }

  /** `empresas` nulo: todas. Nulo: o lucro de cada prato está desligado, e não há nada a dizer. */
  async ler(empresas: readonly string[] | null, agora = new Date()): Promise<LucroParaAvisar | null> {
    if (!lucroDoPratoLigado()) return null;
    // A comparação que falha não esconde o que já está guardado.
    await this.semParar(() => this.custos.conferir(empresas, agora));
    const hoje = dataNoFuso(agora);
    return {
      pratos: await this.semParar(async () => {
        const recentes = await this.recentes(empresas, agora);
        const { lidas, naoLidas } = await this.dasEmpresas.ler(new Map([...recentes].map(([t, r]) => [t, r.marca])), {
          agora, todas: !empresas, ler: (tenantId) => this.daEmpresa(tenantId, hoje), falhou: (e) => this.falhou(e),
        });
        return { itens: [...lidas].flatMap(([t, dela]) => dela.map((p) => ({ ...p, velho: recentes.get(t)!.velhos.has(p.id) }))), naoLidas };
      }),
    };
  }

  private async semParar<T>(ler: () => Promise<T>): Promise<T | null> {
    try {
      return await ler();
    } catch (e) {
      this.falhou(e);
      return null;
    }
  }
  private falhou(e: unknown): void {
    if (!semTabela(e)) this.log.warn(`Avisos: não deu para ler os pratos que apertaram: ${semOsDados(e)}`);
  }

  /**
   * As mudanças destes dias, e a marca do que muda a conta delas: o custo, a receita, o preço e o "Deixar assim". O dia da mudança decide; o
   * carimbo é o do banco, e serve para o índice.
   */
  private async recentes(empresas: readonly string[] | null, agora: Date): Promise<Map<string, Recente>> {
    const desde = somarDias(dataNoFuso(agora), -DIAS_DO_PRECO);
    const lidas = linhas(await this.db.execute(sql`
      select e.id::text as empresa, m.ids, m.velhos,
             concat_ws('|', (select max(d.em)::text from lucro_adiado d where d.tenant_id = e.id),
               (select concat_ws('|', max(k.mudou_em)::text, case when max(k.mudou_em) > now() - interval '2 minutes' then date_trunc('minute', now())::text end)
                  from sync_marcador k where k.tenant_id = e.id and k.tabela = any(${listaPg(TABELAS_DO_CUSTO)}::text[]))) as mudou
        from empresa e
        cross join lateral (
          select string_agg(m.id::text, ',' order by m.id) as ids,
                 string_agg(m.id::text, ',') filter (where m.criado_em < now() - make_interval(mins => ${MINUTOS_DE_ESPERA}::int)) as velhos
            from lucro_custo_mudou m
           where m.tenant_id = e.id and m.criado_em >= least(${desde}::timestamptz, now() - make_interval(days => ${DIAS_DO_PRECO + 2}::int)) and m.dia >= ${desde}::date
        ) m
       where m.ids is not null and e.deleted_at is null ${empresas ? sql`and e.id = any(${listaPg(empresas)}::uuid[])` : sql``}`));
    const conjunto = (ids: string | null): Set<string> => new Set(ids ? ids.split(',') : []);
    return new Map(lidas.map((l) => [l.empresa, { ids: conjunto(l.ids), velhos: conjunto(l.velhos), marca: `${l.ids}|${l.mudou}` }]));
  }

  private async daEmpresa(tenantId: string, hoje: string): Promise<Omit<PratoQueApertou, 'velho'>[]> {
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    const adiados = await lerAdiados(this.db, tenantId, hoje);
    const mudaram = (await lerCustosQueMudaram(this.db, tenantId, lojas.map((l) => l.id), somarDias(hoje, -DIAS_DO_PRECO))).filter((m) => !adiados.has(m.prato));
    const saem: Omit<PratoQueApertou, 'velho'>[] = [];
    for (const loja of lojas) {
      const daqui = porPrato(mudaram.filter((m) => m.lojaId === loja.id));
      if (!daqui.size) continue;
      const q = await this.quadro.ler(tenantId, [loja], hoje);
      for (const p of q.pratos) {
        const m = daqui.get(p.id)?.find((x) => aindaAperta(p, x, q.trocas.get(p.id)));
        if (!m) continue;
        const s = sugestaoDe(p, corteDe(q, p), q.arredonda);
        const { id, prato, dia, de, para, causas } = m;
        // Só o lugar em que ele perde ainda hoje.
        const perdeEm = m.perdeEm.filter((lugar) => p.lugares.some((l) => l.lugar === lugar && l.conta.sobra < 0));
        saem.push({ tenantId, loja, nome: p.linha.nome, id, prato, dia, de, para, causas, perdeEm, sugestao: s && 'para' in s ? s : null });
      }
    }
    return saem;
  }
}
