import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { raizDoCnpj } from '../../common/cnpj';
import { sqlEntradaDeCompra } from '../../common/custo-loja';
import { dataNoFuso } from '../../common/data';
import { noPeriodoDeDias } from '../../common/fuso-sql';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { classificarSaidas } from '../mister/mister-indicadores';
import { lerSaidas, lerSaldoEFolha } from '../mister/mister-indicadores.leitura';
import { RelatoriosService } from '../relatorios/relatorios.service';
import {
  conflito, empresaEContador, exigirDisponivel, exigirPresidente, linhas, linkParaOContador, listaPg, lojasVisiveis,
} from './fiscal-conferencia.comum';
import {
  empresaDaConta, montarAConta, naMediaDoMes, partesDaVenda, periodoDaConta, semVenda,
  type DentroOuFora, type NumerosDaEmpresa, type PartesDaVenda, type Periodo,
} from './fiscal-conferencia.dentro-fora';
import { dadosDaLoja, lerConferencia, lerDadosDasLojas } from './fiscal-conferencia.leitura';
import { planilhaDaConta } from './fiscal-conferencia.planilha';
import { aliquotaDaLoja } from './fiscal-conferencia.prontidao';
import { comoChamar } from './fiscal-conferencia.telas';
import { diaBr } from './fiscal-conferencia.textos';

/**
 * POR DENTRO × POR FORA (FR-7), só do presidente: a conta do IBS e da CBS dos dois jeitos, com a venda, as compras, a comissão e a alíquota
 * da empresa. Só lê, e nada é guardado: a conta é refeita cada vez que a tela abre.
 *
 * Nenhuma venda é somada aqui: o total é o da conta oficial (`linhasDaVendaOficial`), e a parte de cada produto, a do relatório de produtos.
 */
@Injectable()
export class FiscalConferenciaDentroForaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relatorios: RelatoriosService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, agora = new Date()): Promise<DentroOuFora> {
    exigirDisponivel();
    exigirPresidente(u);
    const hoje = dataNoFuso(agora);
    const todas = await lojasVisiveis(this.db, u, null);
    const vistas = unidade ? await lojasVisiveis(this.db, u, unidade) : todas;
    const dados = await lerDadosDasLojas(this.db, u.tenantId);
    const daLoja = todas.map((loja) => ({ loja, ...dadosDaLoja(dados, loja.id) }));
    const empresa = empresaDaConta(
      daLoja.map(({ loja, config }) => ({
        ...loja, temConfiguracao: !!config, raiz: raizDoCnpj(config?.cnpj), aliquota: config ? aliquotaDaLoja(config, agora) : null,
      })),
      vistas.map((l) => l.id), hoje,
    );
    if ('situacao' in empresa) return empresa;

    // A empresa inteira numa leitura só, com a venda que não tem loja; senão, uma por loja do mesmo CNPJ.
    const ids = empresa.lojas.map((l) => l.id);
    const recorte = ids.length === todas.length ? null : ids;
    const { venda, gorjeta, periodo } = await this.vendaOficial(u.tenantId, recorte, hoje);
    if (venda <= 0) return semVenda(hoje);
    const canais = new Set(daLoja.filter((x) => ids.includes(x.loja.id)).flatMap((x) => x.canais));
    const da99 = canais.has('99food') ? await this.comissaoDa99(u.tenantId, recorte, periodo) : null;
    const { empresa: nome, contador } = await empresaEContador(this.db, u.tenantId);
    const conta = montarAConta(
      {
        lojas: { nomes: empresa.lojas.map((l) => l.nome), todas: !recorte }, periodo, aliquota: empresa.aliquota, venda, gorjeta,
        partes: await this.partes(u.tenantId, recorte, periodo, agora),
        compras: await this.compras(u.tenantId, recorte, periodo),
        aplicativos: {
          da99, semComissao: (['ifood', '99food'] as const).filter((c) => canais.has(c) && (c === 'ifood' || da99 === null)),
        },
        folha: await this.folha(u.tenantId, periodo),
        empresa: nome, contador, chamado: comoChamar(contador?.nome),
      },
      hoje,
    );
    return { ...conta, whatsapp: linkParaOContador(contador, conta.mensagem) };
  }

  /** A mesma conta em planilha, para anexar na conversa com o contador. */
  async planilha(u: AuthUser, unidade: string | null, agora = new Date()) {
    const d = await this.ler(u, unidade, agora);
    if (d.situacao !== 'pronta') throw conflito(`${d.titulo}. ${d.texto}`, 'SEM_CONTA');
    return planilhaDaConta(d, dataNoFuso(agora));
  }

  // ─── Os números, sempre da empresa e das lojas do mesmo CNPJ ───────────────────────────────────────────────────────────

  private readonly recortes = (lojas: string[] | null): (string | null)[] => lojas ?? [null];
  private readonly soDas = (coluna: SQL, lojas: string[] | null): SQL => (lojas ? sql`and ${coluna} = any(${listaPg(lojas)}::uuid[])` : sql``);

  /** A venda e a gorjeta da conta oficial, desde o primeiro dia de venda dentro das 13 semanas. */
  private async vendaOficial(tenantId: string, lojas: string[] | null, hoje: string) {
    const { inicio, fim } = periodoDaConta(hoje);
    let venda = 0;
    let gorjeta = 0;
    let primeira: string | null = null;
    for (const loja of this.recortes(lojas))
      for (const l of await this.relatorios.linhasDaVendaOficial(tenantId, inicio, fim, loja)) {
        venda += Math.round(Number(l.fat) * 100);
        gorjeta += Math.round(Number(l.gorj) * 100);
        if (!primeira || l.chave < primeira) primeira = String(l.chave);
      }
    return { venda, gorjeta, periodo: periodoDaConta(hoje, primeira) };
  }

  /** De que é feita a venda: cada produto vendido, com o cadastro dele de agora (também o que saiu do cardápio). */
  private async partes(tenantId: string, lojas: string[] | null, p: Periodo, agora: Date): Promise<PartesDaVenda> {
    const vendido = new Map<string, number>();
    for (const loja of this.recortes(lojas))
      for (const i of (await this.relatorios.rankingProdutos(tenantId, p.inicio, p.fim, true, loja)).itens)
        if (i.produtoId) vendido.set(i.produtoId, (vendido.get(i.produtoId) ?? 0) + Math.round(Number(i.faturamento ?? 0) * 100));
    const { produtos } = await lerConferencia(this.db, tenantId, agora, { ids: [...vendido.keys()] });
    return partesDaVenda(produtos.map((x) => ({ cadastro: x.cadastro, centavos: vendido.get(x.id) ?? 0 })));
  }

  /** O valor das entradas de compra: a nota ou o pedido recebido, com as correções; sem o custo na linha, o custo médio da loja. */
  private async compras(tenantId: string, lojas: string[] | null, p: Periodo): Promise<number> {
    const [l] = linhas(await this.db.execute(sql`
      select coalesce(round(sum(m.quantidade * coalesce(m.custo_unitario, iu.custo_medio, i.custo_medio)) * 100), 0)::bigint as centavos
        from movimento_estoque m
        join item_estoque i on i.id = m.item_id and i.tenant_id = m.tenant_id
        left join item_estoque_unidade iu on iu.item_id = m.item_id and iu.unidade_id = m.unidade_id and iu.deleted_at is null
       where m.tenant_id = ${tenantId}::uuid and m.data between ${p.inicio}::date and ${p.fim}::date
         and ${sqlEntradaDeCompra('m')} ${this.soDas(sql`m.unidade_id`, lojas)}`));
    return Number(l?.centavos ?? 0);
  }

  /** A comissão e a entrega que a 99 cobrou (ela manda negativo), já com o que ela devolveu. Nulo: nenhum repasse informado no período. */
  private async comissaoDa99(tenantId: string, lojas: string[] | null, p: Periodo): Promise<number | null> {
    const [l] = linhas(await this.db.execute(sql`
      select count(*)::int as linhas,
             coalesce(-sum(coalesce(r.comissao_centavos, 0) + coalesce(r.comissao_subsidio_centavos, 0) + coalesce(r.logistica_centavos, 0)), 0)::bigint as centavos
        from repasse_99_pedido r
       where r.tenant_id = ${tenantId}::uuid and ${noPeriodoDeDias(sql`r.ocorrido_em`, p.inicio, p.fim)} ${this.soDas(sql`r.unidade_id`, lojas)}`));
    return Number(l?.linhas) ? Math.max(Number(l.centavos), 0) : null;
  }

  /** A folha de um mês: a que a pessoa informou ao Mister; senão, a que saiu do caixa. É da empresa inteira, e não entra na conta. */
  private async folha(tenantId: string, p: Periodo): Promise<NumerosDaEmpresa['folha']> {
    const { folha } = await lerSaldoEFolha(this.db, tenantId);
    if (folha) return { centavos: folha.centavos, deOnde: `A folha informada ao Mister em ${diaBr(folha.dia)}.` };
    const { folhaLancadaCentavos } = classificarSaidas(await lerSaidas(this.db, { tenantId, de: p.inicio, ate: p.fim }));
    return folhaLancadaCentavos > 0
      ? { centavos: naMediaDoMes(folhaLancadaCentavos, p.dias), deOnde: 'As saídas do caixa lançadas como folha ou salário.' }
      : null;
  }
}
