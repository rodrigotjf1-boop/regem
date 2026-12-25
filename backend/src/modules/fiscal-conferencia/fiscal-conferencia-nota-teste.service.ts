import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { produto } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { limiteIdentificacao } from '../fiscal/destinatario';
import { FiscalService } from '../fiscal/fiscal.service';
import { COLUNAS_DO_PRODUTO_NA_NOTA, itemDaNota } from '../fiscal/item-da-nota';
import type { NfceItem } from '../fiscal/nfce-xml.builder';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { FazerNotaDeTesteDto } from './dto/fiscal-conferencia.dto';
import { periodoDaVenda } from './fiscal-conferencia.bebida';
import {
  conflito, exigirDisponivel, exigirPresidente, linhas, lojasVisiveis, naVezDaEmpresa, pegarAVez, type Executor, type Loja,
} from './fiscal-conferencia.comum';
import { anotar } from './fiscal-conferencia.gravacao';
import { dadosDaLoja, lerConferencia, lerDadosDasLojas } from './fiscal-conferencia.leitura';
import {
  deOndeSaiAAliquota, EM_CURSO, escolherOsItens, lerResultado, linhasDoTeste, montarANotaDeTeste, parouAntes, porQueNaoSai, precosDoTeste,
  SEGUNDOS_DA_VEZ, type NotaDeTeste, type NotaEmitida, type Resultado, type TesteGuardado, type TipoDoItem,
} from './fiscal-conferencia.nota-teste';
import {
  aliquotaDaLoja, baseDoTeste, contextoNoMarco, mudouDesdeOTeste, oQueImpedeOTeste, type ConfigDaLoja,
} from './fiscal-conferencia.prontidao';
import { contextoDaLoja } from './fiscal-conferencia.regras';

/** Quanto a SEFAZ tem para responder: a pessoa espera na tela. */
const PRAZO_MS = 45_000;

type ItemDoTeste = { id: string; nome: string; tipo: TipoDoItem; porQue: string | null; item: NfceItem };
type Dados = Awaited<ReturnType<FiscalConferenciaNotaTesteService['dados']>>;

/**
 * A NOTA DE TESTE com os impostos novos (FR-8): uma nota no ambiente de teste da SEFAZ, com um produto de cada tipo do cadastro da loja, no
 * toque do presidente. É a única coisa que a conferência emite.
 *
 * O que ela NÃO toca: a configuração fiscal (o ambiente muda só na cópia da emissão), a numeração das notas de verdade (a série é só de
 * teste, com o contador em `fiscal_conferencia_loja`), as notas da loja, o caixa e a impressora.
 */
@Injectable()
export class FiscalConferenciaNotaTesteService {
  private readonly log = new Logger('ConferenciaFiscal');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly fiscal: FiscalService,
    private readonly relatorios: RelatoriosService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A última nota de teste da loja ou, antes da primeira, o que iria nela. Só lê. */
  async ler(u: AuthUser, lojaId: string, agora = new Date()): Promise<NotaDeTeste> {
    exigirDisponivel();
    exigirPresidente(u);
    return montar(await this.dados(u, lojaId, agora));
  }

  /** "Fazer a nota de teste": uma por vez na loja. A mesma tentativa repetida devolve o que a primeira fez (V149). */
  async fazer(u: AuthUser, lojaId: string, corpo: unknown, agora = new Date()): Promise<NotaDeTeste> {
    exigirDisponivel();
    exigirPresidente(u);
    const chave = lerPelaPorta(FazerNotaDeTesteDto, corpo ?? {}).chave.toLowerCase();
    const d = await this.dados(u, lojaId, agora);
    if (d.guardado?.chave === chave) return montar(d);
    if (d.impede) throw conflito(d.impede.texto, 'TESTE_IMPEDIDO');
    if (!(await this.pegarAVezDaLoja(u.tenantId, d.loja, chave))) {
      // Alguém está fazendo agora — ou foi esta mesma tentativa, que acabou de terminar.
      const depois = await this.dados(u, lojaId, agora);
      if (depois.guardado?.chave === chave) return montar(depois);
      throw conflito(EM_CURSO, 'TESTE_EM_CURSO');
    }
    try {
      const { nota, resultado } = await this.emitir(u.tenantId, d);
      await this.guardar(u, d, chave, nota, resultado, agora);
    } catch (e) {
      await this.largarAVez(u.tenantId, d.loja, chave).catch((x) => this.log.warn(`A vez da nota de teste ficou presa: ${x?.message ?? x}`));
      throw e;
    }
    return montar(await this.dados(u, lojaId, agora));
  }

  // ─── Ler ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async dados(u: AuthUser, lojaId: string, agora: Date) {
    const [loja] = await lojasVisiveis(this.db, u, lojaId);
    const { config, credencial, teste, gravado } = dadosDaLoja(await lerDadosDasLojas(this.db, u.tenantId), loja.id);
    const hoje = dataNoFuso(agora);
    const aliquota = aliquotaDaLoja(config, agora);
    // Fora do Simples não há nota de teste: nada a escolher.
    const itens = config && aliquota ? await this.itensDaLoja(u.tenantId, loja, config, hoje, agora) : [];
    const { emCurso, ...guardado } = (gravado?.nota ?? {}) as Partial<TesteGuardado> & { emCurso?: { desde?: string } };
    const desde = emCurso?.desde ? Date.parse(emCurso.desde) : NaN;
    return {
      loja, hoje, config, aliquota, itens, teste,
      guardado: teste && guardado.chave ? (guardado as TesteGuardado) : null,
      emCurso: Date.now() - desde < SEGUNDOS_DA_VEZ * 1000,
      impede: oQueImpedeOTeste({ config, credencial }, itens.length > 0, agora),
      base: baseDoTeste(config, agora),
    };
  }

  /** Um produto de cada tipo, o mais vendido na loja no mês, como a venda o põe na nota. */
  private async itensDaLoja(tenantId: string, loja: Loja, config: ConfigDaLoja, hoje: string, agora: Date): Promise<ItemDoTeste[]> {
    const { produtos } = await lerConferencia(this.db, tenantId, agora);
    const { inicio, fim } = periodoDaVenda(hoje);
    const vendido = new Map<string, number>();
    for (const i of (await this.relatorios.rankingProdutos(tenantId, inicio, fim, true, loja.id)).itens)
      if (i.produtoId) vendido.set(i.produtoId, (vendido.get(i.produtoId) ?? 0) + Math.round(Number(i.faturamento ?? 0) * 100));
    const escolhidos = escolherOsItens(
      produtos.filter((p) => p.aVenda).map(({ id, nome, cadastro }) => ({ id, nome, cadastro, vendidoCentavos: vendido.get(id) ?? 0 })),
    );
    if (!escolhidos.length) return [];
    const lidos = await this.db
      .select({ id: produto.id, precoVenda: produto.precoVenda, ...COLUNAS_DO_PRODUTO_NA_NOTA })
      .from(produto)
      .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, escolhidos.map((e) => e.id))));
    const porId = new Map(lidos.map((p) => [p.id, p]));
    const prontos = escolhidos.flatMap((e) => {
      const p = porId.get(e.id);
      return p ? [{ ...e, p }] : [];
    });
    const precos = precosDoTeste(prontos.map((x) => x.p.precoVenda), limiteIdentificacao(String(config.uf ?? ''), config.limiteIdentificacao));
    const contexto = contextoNoMarco(contextoDaLoja(config, agora));
    return prontos.map(({ id, nome, tipo, cadastro, p }, i) => ({
      id, nome, tipo, porQue: porQueNaoSai(cadastro, contexto),
      item: itemDaNota(p, { descricao: nome, quantidade: 1, precoUnitario: precos[i] }, i),
    }));
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Emite no ambiente de teste e lê a resposta. O que a emissão recusaria nem chega nela: o Regem para antes, sem gastar número. */
  private async emitir(tenantId: string, d: Dados): Promise<{ nota: NotaEmitida | null; resultado: Resultado }> {
    const param = d.itens.filter((i) => i.porQue);
    if (param.length)
      return {
        nota: null,
        resultado: parouAntes(
          `${param.map((i) => `${i.nome} ${i.porQue}`).join('; ')}: a SEFAZ recusaria. ` +
            `Corrija ${param.length === 1 ? 'o produto' : 'os produtos'} e teste de novo.`,
          d.itens, param[0],
        ),
      };
    const itens = d.itens.map((i) => i.item);
    const receita = d.aliquota?.vale ? d.aliquota.rbt12 ?? '' : '';
    try {
      const r = await this.fiscal.emitirNotaDeTeste({
        tenantId, unidadeId: d.loja.id, itens, prazoMs: PRAZO_MS, reservar: (tx) => this.reservarNumero(tx, tenantId, d.loja.id),
      });
      return { nota: r.nota, resultado: lerResultado(r, { classificacoes: itens.map((i) => i.cClassTrib ?? ''), receita }, d.itens) };
    } catch (e) {
      // A recusa da emissão antes de mandar (a configuração, o certificado, o cadastro), com a frase dela.
      if (e instanceof HttpException && e.getStatus() < 500) return { nota: null, resultado: parouAntes(e.message, d.itens) };
      throw e;
    }
  }

  /**
   * A série e o número SÓ do teste. A série é a primeira livre de 889 para baixo — nenhuma nota, contador, configuração nem outra loja da
   * empresa a usa — e continua a mesma enquanto estiver livre (ERR-085: teste e produção nunca dividem série).
   */
  private async reservarNumero(tx: Executor, tenantId: string, lojaId: string): Promise<{ serie: number; numero: number }> {
    await pegarAVez(tx, tenantId);
    const [de] = linhas(await tx.execute(sql`
      select teste_serie as serie, teste_numero as numero from fiscal_conferencia_loja
       where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid`));
    const [livre] = linhas(await tx.execute(sql`
      select s.serie
        from generate_series(700, 889) as s(serie)
       where not exists (select 1 from nota_fiscal n where n.tenant_id = ${tenantId}::uuid and n.serie = s.serie)
         and not exists (select 1 from fiscal_serie f where f.tenant_id = ${tenantId}::uuid and f.serie = s.serie)
         and not exists (select 1 from fiscal_config c where c.tenant_id = ${tenantId}::uuid and s.serie in (c.serie, c.serie_nuvem))
         and not exists (select 1 from fiscal_conferencia_loja o
                          where o.tenant_id = ${tenantId}::uuid and o.unidade_id <> ${lojaId}::uuid and o.teste_serie = s.serie)
       order by (s.serie = ${de?.serie ?? null}::int) desc nulls last, s.serie desc
       limit 1`));
    if (!livre) throw conflito('Não há série livre para a nota de teste. Fale com o suporte da DMS.', 'TESTE_SEM_SERIE');
    const serie = Number(livre.serie);
    const numero = serie === Number(de?.serie ?? 0) ? Number(de.numero ?? 0) + 1 : 1;
    await tx.execute(sql`
      update fiscal_conferencia_loja set teste_serie = ${serie}, teste_numero = ${numero}, updated_at = clock_timestamp()
       where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid`);
    return { serie, numero };
  }

  // ─── A vez da loja ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Uma nota de teste por vez em cada loja, numa gravação condicional (V151). A tentativa que já terminou não roda de novo. */
  private async pegarAVezDaLoja(tenantId: string, loja: Loja, chave: string): Promise<boolean> {
    const pegou = linhas(await this.db.execute(sql`
      insert into fiscal_conferencia_loja as l (unidade_id, tenant_id, nota_teste)
      values (${loja.id}::uuid, ${tenantId}::uuid,
              jsonb_build_object('emCurso', jsonb_build_object('chave', ${chave}::text, 'desde', clock_timestamp())))
      on conflict (unidade_id) do update
         set nota_teste = coalesce(l.nota_teste, '{}'::jsonb) || excluded.nota_teste, updated_at = clock_timestamp()
       where l.tenant_id = excluded.tenant_id
         and l.nota_teste->>'chave' is distinct from ${chave}::text
         and coalesce((l.nota_teste#>>'{emCurso,desde}')::timestamptz < clock_timestamp() - make_interval(secs => ${SEGUNDOS_DA_VEZ}), true)
      returning 1 as ok`));
    return pegou.length > 0;
  }

  /** O erro que ninguém previu não deixa a loja esperando a validade da vez. */
  private async largarAVez(tenantId: string, loja: Loja, chave: string): Promise<void> {
    await this.db.execute(sql`
      update fiscal_conferencia_loja set nota_teste = nullif(nota_teste - 'emCurso', '{}'::jsonb), updated_at = clock_timestamp()
       where unidade_id = ${loja.id}::uuid and tenant_id = ${tenantId}::uuid and nota_teste#>>'{emCurso,chave}' = ${chave}`);
  }

  /** O resultado e a trilha, juntos — só de quem ainda tem a vez: o que passou da validade não escreve por cima do mais novo. */
  private async guardar(
    u: AuthUser, d: Dados, chave: string, nota: NotaEmitida | null, r: Resultado, agora: Date,
  ): Promise<void> {
    const { linhas: naNota, total } = linhasDoTeste(d.itens.map((i) => i.item), r.conta);
    const guardar: TesteGuardado = {
      chave, frase: r.frase, cstat: r.cstat, produto: r.produto, onde: r.onde, linhas: naNota, total,
      aliquota: d.aliquota?.vale ? deOndeSaiAAliquota(d.aliquota) : [],
      nota: nota?.serie && nota.numero ? { serie: nota.serie, numero: nota.numero, chave: nota.chave ?? null } : null,
      problemas: r.conta?.problemas ?? [],
    };
    if (r.situacao === 'conta_nao_bate')
      this.log.error(`NOTA DE TESTE: a SEFAZ aceitou e a conta não é a da regra oficial (empresa ${u.tenantId}): ${guardar.problemas.join(' · ')}`);
    await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [gravou] = linhas(await tx.execute(sql`
        update fiscal_conferencia_loja
           set nota_teste_situacao = ${r.situacao}, nota_teste_em = ${agora.toISOString()}::timestamptz,
               nota_teste = ${JSON.stringify(guardar)}::jsonb, nota_teste_base = ${JSON.stringify(d.base)}::jsonb, updated_at = clock_timestamp()
         where unidade_id = ${d.loja.id}::uuid and tenant_id = ${u.tenantId}::uuid and nota_teste#>>'{emCurso,chave}' = ${chave}
        returning 1 as ok`));
      if (!gravou) return;
      await anotar(this.auditoria, tx, u, 'nota_de_teste', {
        loja: d.loja.nome, unidadeId: d.loja.id, situacao: r.situacao, cstat: r.cstat, serie: guardar.nota?.serie ?? null, numero: guardar.nota?.numero ?? null,
      });
    });
  }
}

const montar = (d: Dados): NotaDeTeste =>
  montarANotaDeTeste({
    loja: d.loja, hoje: d.hoje, uf: String(d.config?.uf ?? '').trim().toUpperCase() || null, impede: d.impede, emCurso: d.emCurso,
    ultima: d.teste && d.guardado ? { situacao: d.teste.situacao, em: d.teste.em, nota: d.guardado } : null,
    mudou: mudouDesdeOTeste(d.teste?.base, d.base),
    itens: d.itens, aliquota: d.aliquota,
  });
