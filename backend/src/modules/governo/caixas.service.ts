import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import {
  BC_PROTEGE, CAIXAS, CONTA_DESCONHECIDA, contaDaCaixa, faixaDaCaixa, fichaDaCaixa, O_SITE_E_SEU, POR_QUE_NAO_ABRE, quemMaisAbre, resultadosDe,
  SITUACOES_DA_CAIXA, type Caixa, type ContaDaCaixa, type FichaDaCaixa, type QuemOlha, type ResultadoDaOlhada, type SituacaoDaCaixa,
} from './caixas.regras';
import { nomeParaComparar } from './diario.regras';
import { ListarCaixasDto, lerItensDoRelatorio, nadaNoCorpo, OlhadaDto, RelatorioDto, type ItemDoRelatorio } from './dto/governo.dto';
import {
  advogadoNaTela, anotar, auditar, conflito, contadorNaTela, empresaEContador, exigirDisponivel, exigirPresidente, lerAdvogado, linhas,
  mensagemPronta, naoAchei, naVezDaEmpresa, quemFaz, recusa, semAdvogado, semContador, trilhaDe, type Advogado, type Contador, type Executor,
} from './governo.comum';
import { lerAjustes, quemOlhaDe, type Ajustes } from './governo-ajustes.service';
import { abrirTarefa, lerTarefas } from './governo-tarefas.service';
import { noMeio } from './governo.textos';
import { emFrases } from './governo.trilha';

/**
 * A empresa deu a procuração eletrônica, e o Regem sabe quando chega mensagem na Receita? Nesta fase nunca: a consulta oficial é a da
 * agenda de impostos (CG-8), e vem depois.
 */
const PROCURACAO = false;

const O_QUE_GUARDA = 'Só a lista das contas e das dívidas: o banco, o tipo e desde quando, sem os saldos. O BC Protege+ só você liga.';
const chaveUsada = () => conflito('Este pedido já foi usado para outra coisa. Feche, abra de novo e anote.', 'CHAVE_USADA');

type Ultima = { dia: string; resultado: ResultadoDaOlhada; prazo: string | null; quem: QuemOlha; nome: string | null };
type CaixaDeAgora = { caixa: Caixa; quem: QuemOlha; ultima: Ultima | null; conta: ContaDaCaixa };
type Pessoas = { empresa: string; contador: Contador | null; advogado: Advogado | null };

/**
 * AS CAIXAS DO GOVERNO (CG-5, CG-6, CG-11, CG-16). ⚠️ O Regem NÃO abre, não lê e não responde mensagem nenhuma, nem com o PIN: abrir vale
 * como "recebi", e o prazo começa no dia. Aqui só se anota o que a pessoa diz que viu, se conta o pior caso e se mostra o caminho. Nenhuma
 * função deste arquivo chama a rede, e a mensagem do governo não tem onde ser gravada.
 */
@Injectable()
export class CaixasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ─── A lista e a gaveta ──────────────────────────────────────────────────────────────────────────────────────────────

  async listar(u: AuthUser, consulta: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const q = lerPelaPorta(ListarCaixasDto, consulta ?? {});
    const hoje = dataNoFuso(agora);
    const { caixas } = await this.carregar(this.db, u.tenantId, hoje);
    const pessoas = await this.pessoas(this.db, u.tenantId);
    const busca = nomeParaComparar(q.busca ?? '');
    const comFicha = caixas.map((c) => ({ c, f: fichaDaCaixa(c.caixa, c.quem) }));
    const comFiltros = comFicha.filter(({ c, f }) => (!q.quem || c.quem === q.quem) && (!busca || nomeParaComparar(`${f.nome} ${f.sistema}`).includes(busca)));
    const contagens = { todos: comFiltros.length, ...(Object.fromEntries(SITUACOES_DA_CAIXA.map((s) => [s, 0])) as Record<SituacaoDaCaixa, number>) };
    for (const { c } of comFiltros) contagens[c.conta.situacao]++;
    const itens = comFiltros.filter(({ c }) => !q.situacao || c.conta.situacao === q.situacao);
    return {
      hoje,
      procuracao: PROCURACAO,
      itens: itens.map(({ c, f }) => this.linha(c, f, pessoas)),
      total: itens.length,
      contagens,
      /** No alto da tela, com qualquer filtro: a caixa em que alguém disse que há mensagem e falta abrir. */
      chegou: comFicha
        .filter(({ c }) => c.conta.situacao === 'chegou')
        .map(({ c, f }) => ({ caixa: c.caixa, nome: f.nome, faixa: this.faixa(c, hoje) })),
      contador: contadorNaTela(pessoas.contador),
      advogado: advogadoNaTela(pessoas.advogado),
    };
  }

  async detalhe(u: AuthUser, caixa: string, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    return this.gaveta(u.tenantId, this.achar(caixa), dataNoFuso(agora));
  }

  private linha(c: CaixaDeAgora, f: FichaDaCaixa, p: Pessoas) {
    return {
      caixa: c.caixa,
      nome: f.nome,
      sistema: f.sistema,
      /** O do Banco Central é um relatório: não há mensagem, nem pior caso. */
      relatorio: c.caixa === 'banco_central',
      situacao: c.conta.situacao,
      quem: c.quem,
      /** `null` = o presidente, ou o cadastro ainda não tem o nome. */
      quemNome: this.nomeDe(c.quem, p),
      ultima: c.ultima,
      piorCaso: c.conta.piorCaso,
      diaSeguro: c.conta.diaSeguro,
      diaSeguroChegou: c.conta.diaSeguroChegou,
      lembrete: c.conta.lembrete,
    };
  }

  private async gaveta(tenantId: string, caixa: Caixa, hoje: string) {
    const { caixas, ajustes } = await this.carregar(this.db, tenantId, hoje);
    const c = caixas.find((x) => x.caixa === caixa)!;
    const p = await this.pessoas(this.db, tenantId);
    const f = fichaDaCaixa(caixa, c.quem);
    const relatorio = caixa === 'banco_central';
    const outro = quemMaisAbre(caixa);
    return {
      ...this.linha(c, f, p),
      hoje,
      faixa: this.faixa(c, hoje),
      regra: f.regra,
      sabe: f.sabe,
      recesso: f.recesso,
      porQueNaoAbre: relatorio ? null : POR_QUE_NAO_ABRE,
      comoOlhar: { endereco: f.endereco, passos: f.passos, aviso: O_SITE_E_SEU },
      /** O que dá para responder em "Já olhei" (ou em "Já li o relatório"). */
      resultados: resultadosDe(caixa),
      outroAbre: relatorio ? null : { quem: outro, nome: this.nomeDe(outro, p) },
      tarefas: await lerTarefas(this.db, tenantId, sql`t.situacao = 'aberta' and o.caixa = ${caixa}`),
      historico: emFrases('caixa', await trilhaDe(this.db, tenantId, 'caixa', caixa)),
      bancoCentral: relatorio ? await this.bancoCentral(tenantId, c, ajustes) : null,
      contador: contadorNaTela(p.contador),
      advogado: advogadoNaTela(p.advogado),
    };
  }

  private faixa(c: CaixaDeAgora, hoje: string) {
    return faixaDaCaixa(c.caixa, c.conta, c.ultima?.dia ?? null, quemMaisAbre(c.caixa) === 'advogado' ? 'o advogado' : 'o contador', hoje);
  }

  /** A última lista que alguém anotou: só o banco, o tipo e desde quando (CG-11). */
  private async bancoCentral(tenantId: string, c: CaixaDeAgora, a: Ajustes) {
    const r = linhas(await this.db.execute(sql`
      select o.olhada_em::text as dia, i.especie, i.banco, i.tipo, i.desde::text as desde, i.conhecida
        from (select id, olhada_em from governo_caixa_olhada
               where tenant_id = ${tenantId}::uuid and caixa = 'banco_central' and com_lista order by ordem desc limit 1) o
        left join governo_bc_item i on i.olhada_id = o.id and i.tenant_id = ${tenantId}::uuid
       order by i.posicao`));
    const itens: ItemDoRelatorio[] = r
      .filter((l) => l.especie)
      .map((l) => ({ especie: l.especie, banco: String(l.banco), tipo: String(l.tipo), desde: l.desde ?? null, conhecida: !!l.conhecida }));
    const estranha = c.ultima?.resultado === 'estranho' || itens.some((i) => !i.conhecida);
    return {
      listaDe: (r[0]?.dia ?? null) as string | null,
      itens,
      guarda: O_QUE_GUARDA,
      /** O que fazer com a conta que ele não conhece; vazio = nenhuma. */
      passosDaDesconhecida: estranha ? CONTA_DESCONHECIDA : [],
      protege: { ligadoEm: a.bcProtegeEm, endereco: BC_PROTEGE },
      /** De quantos em quantos meses lembrar. */
      meses: a.bcMeses,
    };
  }

  // ─── "Já olhei" ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Cada vez é uma linha nova, e nenhuma muda depois. O que se guarda é a palavra de quem olhou: nada novo, abriu (com o prazo que a
   * mensagem dá), ou falta alguém abrir.
   */
  async olhada(u: AuthUser, qual: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const caixa = this.achar(qual);
    if (caixa === 'banco_central') throw recusa('O relatório do Banco Central se anota em "Já li o relatório".', 'CAIXA_NAO_CABE');
    const d = lerPelaPorta(OlhadaDto, corpo);
    const [quem, prazo, hoje] = [d.quem ?? 'presidente', d.prazo ?? null, dataNoFuso(agora)];
    if (quem !== 'presidente' && quem !== quemMaisAbre(caixa))
      throw recusa(`Nesta caixa, a resposta é sua ou ${quemMaisAbre(caixa) === 'advogado' ? 'do advogado' : 'do contador'}.`, 'QUEM_NAO_CABE');
    if (prazo && d.resultado !== 'abri') throw recusa('O prazo só vem com a mensagem aberta.', 'PRAZO_NAO_CABE');

    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const igual = await this.daChave(tx, u.tenantId, d.chave);
      if (igual) {
        if (igual.caixa === caixa && igual.resultado === d.resultado && igual.prazo === prazo && igual.quem === quem) return true;
        throw chaveUsada();
      }
      if (prazo && prazo < hoje) throw recusa('Este prazo já passou. Confira a data na mensagem.', 'PRAZO_PASSOU');
      const { valores } = await lerAjustes(tx, u.tenantId);
      if (quem === 'contador' && !valores.respostaDoContador)
        throw conflito('Nos ajustes, a resposta do contador não conta como "Já olhei".', 'RESPOSTA_DESLIGADA');

      const nome = this.nomeDe(quem, await this.pessoas(tx, u.tenantId));
      const id = await this.inserir(tx, u, { chave: d.chave, caixa, hoje, resultado: d.resultado, prazo, quem, nome, comLista: false });
      // Com o prazo, a mensagem vira tarefa: quem responde ao governo é a pessoa.
      if (prazo)
        await abrirTarefa(tx, u, { origem: 'caixa', origemId: id, titulo: `Cuidar da mensagem da ${noMeio(fichaDaCaixa(caixa, 'presidente').nome)}`, prazo });
      await anotar(tx, u, 'caixa', caixa, 'olhou', { quem, nome, resultado: d.resultado, prazo });
      return false;
    });
    return this.depoisDeGravar(u, caixa, repetido, hoje);
  }

  /** CG-11: "Já li o relatório". Sem a lista no pedido, a de antes continua valendo; a lista vazia quer dizer "não há nenhuma". */
  async relatorio(u: AuthUser, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(RelatorioDto, corpo);
    const hoje = dataNoFuso(agora);
    const itens = d.itens ? lerItensDoRelatorio(d.itens, hoje) : null;
    if (d.resultado === 'nada' && itens?.some((i) => !i.conhecida))
      throw recusa('A lista tem uma conta ou dívida que você não conhece. Marque isso em "O que tinha".', 'RESULTADO_NAO_BATE');

    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const igual = await this.daChave(tx, u.tenantId, d.chave);
      if (igual) {
        if (igual.caixa === 'banco_central' && igual.resultado === d.resultado && igual.comLista === !!itens && igual.itens === paraComparar(itens ?? [])) return true;
        throw chaveUsada();
      }
      const id = await this.inserir(tx, u, {
        chave: d.chave, caixa: 'banco_central', hoje, resultado: d.resultado, prazo: null, quem: 'presidente', nome: null, comLista: !!itens,
      });
      if (itens?.length)
        await tx.execute(sql`
          insert into governo_bc_item (tenant_id, olhada_id, posicao, especie, banco, tipo, desde, conhecida)
          select ${u.tenantId}::uuid, ${id}::uuid, x.posicao, x.especie, x.banco, x.tipo, x.desde, x.conhecida
            from jsonb_to_recordset(${JSON.stringify(itens.map((i, posicao) => ({ posicao, ...i })))}::jsonb)
              as x(posicao int, especie text, banco text, tipo text, desde date, conhecida boolean)`);
      await anotar(tx, u, 'caixa', 'banco_central', 'relatorio', { resultado: d.resultado, itens: itens?.length ?? 0 });
      return false;
    });
    return this.depoisDeGravar(u, 'banco_central', repetido, hoje);
  }

  /** A pergunta pronta para quem abre a mensagem: o contador, ou o advogado na caixa da Justiça. Quem manda é a pessoa. */
  async perguntar(u: AuthUser, qual: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const caixa = this.achar(qual);
    if (caixa === 'banco_central') throw recusa('O relatório do Banco Central, só o presidente lê.', 'CAIXA_NAO_CABE');
    nadaNoCorpo(corpo);
    const para = quemMaisAbre(caixa);
    const p = await this.pessoas(this.db, u.tenantId);
    const pessoa = para === 'advogado' ? p.advogado : p.contador;
    if (!pessoa) throw para === 'advogado' ? semAdvogado() : semContador();
    const { caixas } = await this.carregar(this.db, u.tenantId, dataNoFuso(agora));
    const chegou = caixas.find((c) => c.caixa === caixa)!.conta.situacao === 'chegou';
    const onde = `${noMeio(fichaDaCaixa(caixa, para).nome)} da ${p.empresa}`;
    const nome = this.nomeDe(para, p);
    await anotar(this.db, u, 'caixa', caixa, 'perguntou', { para, nome });
    await auditar(this.auditoria, u, 'caixa');
    return mensagemPronta(
      para, nome, pessoa.whatsapp,
      chegou ? `Chegou mensagem nova na ${onde}. Você abre e me diz o assunto e o prazo?` : `Você olhou a ${onde}? Se tinha mensagem, me diga o assunto e o prazo.`,
    );
  }

  // ─── As peças ────────────────────────────────────────────────────────────────────────────────────────────────────────

  private achar(caixa: string): Caixa {
    const c = CAIXAS.find((x) => x === caixa);
    if (!c) throw naoAchei('Caixa não encontrada.', 'CAIXA_NAO_ENCONTRADA');
    return c;
  }

  private async pessoas(ex: Executor, tenantId: string): Promise<Pessoas> {
    return { ...(await empresaEContador(ex, tenantId)), advogado: await lerAdvogado(ex, tenantId) };
  }

  private nomeDe(quem: QuemOlha, p: Pessoas): string | null {
    if (quem === 'presidente') return null;
    return (quem === 'contador' ? p.contador?.nome : p.advogado?.escritorio) ?? null;
  }

  private async carregar(ex: Executor, tenantId: string, hoje: string): Promise<{ caixas: CaixaDeAgora[]; ajustes: Ajustes }> {
    const { valores: ajustes } = await lerAjustes(ex, tenantId);
    const gravadas = new Map(
      linhas(await ex.execute(sql`
        select distinct on (caixa) caixa, olhada_em::text as dia, resultado, prazo::text as prazo, quem,
               case when quem = 'presidente' then por_nome else quem_nome end as nome,
               (max(olhada_em) filter (where resultado in ('nada', 'abri')) over (partition by caixa))::text as "limpaAntes"
          from governo_caixa_olhada where tenant_id = ${tenantId}::uuid order by caixa, ordem desc`)).map((l) => [l.caixa as Caixa, l]),
    );
    const caixas = CAIXAS.map((caixa): CaixaDeAgora => {
      const l = gravadas.get(caixa);
      const ultima: Ultima | null = l ? { dia: l.dia, resultado: l.resultado, prazo: l.prazo ?? null, quem: l.quem, nome: l.nome ?? null } : null;
      const conta = contaDaCaixa(caixa, { ultima, limpaAntes: l?.limpaAntes ?? null, bcMeses: ajustes.bcMeses, procuracao: PROCURACAO }, hoje);
      return { caixa, quem: quemOlhaDe(ajustes, caixa), ultima, conta };
    });
    return { caixas, ajustes };
  }

  /** A mesma tentativa da tela, com tudo o que ela gravou (V149). */
  private async daChave(tx: Executor, tenantId: string, chave: string) {
    const [l] = linhas(await tx.execute(sql`
      select id::text as id, caixa, resultado, prazo::text as prazo, quem, com_lista as "comLista" from governo_caixa_olhada
       where tenant_id = ${tenantId}::uuid and chave = ${chave}::uuid`));
    if (!l) return null;
    const itens = linhas(await tx.execute(sql`
      select especie, banco, tipo, desde::text as desde, conhecida from governo_bc_item
       where tenant_id = ${tenantId}::uuid and olhada_id = ${l.id}::uuid order by posicao`)) as ItemDoRelatorio[];
    return { caixa: l.caixa as Caixa, resultado: l.resultado, prazo: (l.prazo ?? null) as string | null, quem: l.quem, comLista: !!l.comLista, itens: paraComparar(itens) };
  }

  private async inserir(
    tx: Executor, u: AuthUser,
    o: { chave: string; caixa: Caixa; hoje: string; resultado: ResultadoDaOlhada; prazo: string | null; quem: QuemOlha; nome: string | null; comLista: boolean },
  ): Promise<string> {
    const por = quemFaz(u);
    const [l] = linhas(await tx.execute(sql`
      insert into governo_caixa_olhada (tenant_id, chave, caixa, olhada_em, resultado, prazo, quem, quem_nome, por_id, por_nome, com_lista)
      values (${u.tenantId}::uuid, ${o.chave}::uuid, ${o.caixa}, ${o.hoje}::date, ${o.resultado}, ${o.prazo}::date, ${o.quem}, ${o.nome},
              ${por.id}::uuid, ${por.nome}, ${o.comLista})
      returning id::text as id`));
    return String(l.id);
  }

  private async depoisDeGravar(u: AuthUser, caixa: Caixa, repetido: boolean, hoje: string) {
    if (!repetido) await auditar(this.auditoria, u, 'caixa');
    return { caixa: await this.gaveta(u.tenantId, caixa, hoje), repetido };
  }
}

const paraComparar = (itens: readonly ItemDoRelatorio[]): string => JSON.stringify(itens.map((i) => [i.especie, i.banco, i.tipo, i.desde ?? null, i.conhecida]));
