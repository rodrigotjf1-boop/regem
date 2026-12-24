import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, FUSO_OPERACAO } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { fiscalConfig } from '../../db/schema';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { BuscarNcmDto, ListarConferenciaDto } from './dto/fiscal-conferencia.dto';
import { contaDaBebida, periodoDaVenda, type ProdutoDaBebida, type VendaDoGrupo } from './fiscal-conferencia.bebida';
import {
  conferenciaFiscalDisponivel, ehPresidente, empresaEContador, exigirDisponivel, exigirPresidente, linhas, linkParaOContador, listaPg,
  lojasVisiveis, naoAchei, podeConfigurar, UUID,
} from './fiscal-conferencia.comum';
import { daLojaOuDaEmpresa, lerConferencia, lerContextos, naRegraDaLoja, type ProdutoConferido } from './fiscal-conferencia.leitura';
import { buscarNcm } from './fiscal-conferencia.ncm';
import { planilhaDaBebida } from './fiscal-conferencia.planilha';
import {
  aliquotaDaLoja, contarNaLoja, contextoNoMarco, faltaParaOMarco, prontidaoDaLoja,
  type ConfigDaLoja, type ContagemDosProdutos, type CredencialDaLoja, type LojaDaProntidao,
} from './fiscal-conferencia.prontidao';
import {
  avaliar, CAMPOS, contextoDaLoja, fontesPorId, fraseDoImposto, podeIrAoContador, REGRAS, REGRAS_LIDAS_EM, SEM_CONFIGURACAO,
  type Contexto,
} from './fiscal-conferencia.regras';
import {
  confirmadosParaCorrigir, doFiltro, filtrarLista, linhaDaLista, mensagemAoContador, mudancasDoProduto, produtoAberto, resumoDaConferencia,
  type EventoGravado,
} from './fiscal-conferencia.telas';
import { emReais } from './fiscal-conferencia.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Quantas linhas da lista vêm de cada vez. A contagem é sempre a do conjunto inteiro. */
export const POR_PAGINA = 50;

const VAI_JUNTO = 'A planilha: produto, código de hoje, proposto e a regra. Sem os valores de venda.';
/** Onde o contador é cadastrado hoje: o cartão "Contador", ao lado do desligamento (`components/pessoas/desligamento-card.tsx`). */
const CADASTRO_DO_CONTADOR = { texto: 'Pessoas › Gerenciamento de ponto › Desligamento de colaborador', rota: '/pessoas' };

const dataOuNada = (v: unknown): Date | null => (v ? new Date(v as string) : null);

/**
 * As LEITURAS da conferência fiscal (fase FR1): a lista, o produto aberto, o que cada loja precisa ter até 01/03/2027, a bebida em janeiro
 * e a busca do NCM. Nada aqui grava, emite nem chama a SEFAZ.
 *
 * O gerente vê a loja dele, sem nenhum valor: a venda, a receita, a faixa e a alíquota não saem daqui para ele (FR-12).
 */
@Injectable()
export class FiscalConferenciaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relatorios: RelatoriosService,
  ) {}

  /** Sem banco: a aba só aparece com a conferência ligada neste ambiente. */
  disponibilidade() {
    return { disponivel: conferenciaFiscalDisponivel() };
  }

  // ─── A lista ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  async lista(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()) {
    exigirDisponivel();
    const q = lerPelaPorta(ListarConferenciaDto, consulta ?? {});
    const lida = await this.conferencia(u, unidade, agora);
    const presidente = ehPresidente(u);
    const aVenda = lida.produtos.filter((p) => p.aVenda);
    const foraDeVenda = lida.produtos.filter((p) => !p.aVenda);
    const venda = presidente ? await this.vendaDoMes(u.tenantId, unidade, lida.hoje) : null;
    const vendas = venda?.porProduto ?? null;

    const f = filtrarLista(aVenda, { situacao: q.situacao ?? 'todos', campo: q.campo ?? null, busca: q.busca ?? '' }, vendas);
    const paginas = Math.max(Math.ceil(f.itens.length / POR_PAGINA), 1);
    const pagina = Math.min(Number(q.pagina ?? 1), paginas);
    return {
      conferidoEm: lida.hoje,
      regrasLidasEm: REGRAS_LIDAS_EM,
      produtosAVenda: aVenda.length,
      /** Os ativos que não estão em nenhum canal: não entram na lista nem na contagem. */
      foraDeVenda: { total: foraDeVenda.length, travam: foraDeVenda.filter((p) => p.trava).length },
      /** De quando é o `vendeuNoMes` de cada linha. `null` para quem não vê valores. */
      venda: venda?.periodo ?? null,
      podeCorrigir: presidente,
      situacoes: f.situacoes,
      campos: f.campos,
      total: f.itens.length, pagina, porPagina: POR_PAGINA, paginas,
      itens: f.itens.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map(({ p, mudancas }) => linhaDaLista(p, mudancas, vendas)),
      resumo: resumoDaConferencia(aVenda, { presidente }, lida.hoje),
      ...(presidente ? await this.comOContador(u.tenantId, aVenda, vendas) : { corrigirJunto: null, mandarAgora: null, contador: null }),
    };
  }

  /** O que só o presidente faz a partir da lista: corrigir os confirmados e mandar o que falta. */
  private async comOContador(tenantId: string, aVenda: ProdutoConferido[], vendas: ReadonlyMap<string, number> | null) {
    const naOrdem = filtrarLista(aVenda, { situacao: 'todos', campo: null, busca: '' }, vendas).itens.map((x) => x.p);
    const confirmados = confirmadosParaCorrigir(naOrdem);
    const aMandar = naOrdem.filter(podeIrAoContador);
    const para = await empresaEContador(this.db, tenantId);
    const [ultima] = linhas(await this.db.execute(sql`
      select id::text as id, criado_em as em, to_char(criado_em at time zone ${FUSO_OPERACAO}, 'YYYY-MM-DD') as dia, quantos,
             pedido->>'por' as por, contador, quem_nome
        from fiscal_conferencia_lote where tenant_id = ${tenantId}::uuid and tipo = 'contador'
       order by criado_em desc, id limit 1`));
    return {
      /** Os N do `enviar N`: a tela devolve estes mesmos ids e versões. */
      corrigirJunto: confirmados.length
        ? {
            total: confirmados.length,
            travam: confirmados.filter((p) => p.trava).length,
            itens: confirmados.map((p) => ({ id: p.id, nome: p.nome, versao: p.versao, mudancas: mudancasDoProduto(p) })),
          }
        : null,
      mandarAgora: aMandar.length
        ? {
            total: aMandar.length,
            itens: aMandar.map(({ id, versao }) => ({ id, versao })),
            mensagem: mensagemAoContador(para, aMandar.map((p) => p.nome)),
          }
        : null,
      contador: {
        nome: para.contador?.nome ?? null,
        temWhatsapp: !!para.contador?.whatsapp,
        /** Só quando falta: onde ele é cadastrado. */
        onde: para.contador ? null : CADASTRO_DO_CONTADOR,
        vaiJunto: VAI_JUNTO,
        esperando: doFiltro(aVenda, 'contador').length,
        ultimaLista: ultima
          ? {
              id: ultima.id, em: new Date(ultima.em).toISOString(), dia: ultima.dia, quantos: Number(ultima.quantos), por: ultima.por,
              contador: ultima.contador ?? null, quem: ultima.quem_nome ?? null,
            }
          : null,
      },
    };
  }

  // ─── O produto aberto ──────────────────────────────────────────────────────────────────────────────────────────────────

  async produto(u: AuthUser, unidade: string | null, id: string, agora = new Date()) {
    exigirDisponivel();
    const lida = UUID.test(id) ? await this.conferencia(u, unidade, agora, [id.toLowerCase()]) : null;
    const p = lida?.produtos[0];
    // De outra empresa, excluído ou que nunca existiu: a mesma resposta.
    if (!lida || !p) throw naoAchei('Produto não encontrado.', 'PRODUTO_NAO_ENCONTRADO');
    const presidente = ehPresidente(u);
    const aberto = produtoAberto(
      p, await this.historico(u.tenantId, p.id),
      { id: u.colaboradorId, presidente, lojas: presidente ? lida.lojas.length : 1 }, lida.contextos, lida.hoje,
    );
    if (!presidente) return aberto;

    const { periodo, porProduto } = await this.vendaDoMes(u.tenantId, unidade, lida.hoje);
    const centavos = porProduto.get(p.id) ?? 0;
    const podeMandar = aberto.acoes.some((a) => a.chave === 'mandar');
    return {
      ...aberto,
      venda: { ...periodo, centavos, frase: `Vendeu ${emReais(centavos)} ${periodo.texto}.` },
      /** A mensagem do "Mandar ao contador" só com este produto. */
      mandar: podeMandar ? { mensagem: mensagemAoContador(await empresaEContador(this.db, u.tenantId), [p.nome]) } : null,
    };
  }

  /** Tudo o que aconteceu com o produto, do mais antigo ao mais novo. Só pessoas gravam aqui: são poucas linhas por produto. */
  private async historico(tenantId: string, produtoId: string): Promise<EventoGravado[]> {
    const lidos = linhas(await this.db.execute(sql`
      select e.acao, e.versao, e.resposta, to_char(e.criado_em at time zone ${FUSO_OPERACAO}, 'YYYY-MM-DD') as dia, e.motivo, e.contador,
             e.respondido_em::text as respondido_em, e.de, e.para, e.quem_id::text as quem_id, e.quem_nome, l.quantos, l.pedido->>'por' as por
        from fiscal_conferencia_evento e
        left join fiscal_conferencia_lote l on l.id = e.lote_id and l.tenant_id = e.tenant_id and l.tipo = 'contador'
       where e.tenant_id = ${tenantId}::uuid and e.produto_id = ${produtoId}::uuid
       order by e.ordem`));
    return lidos.map((e) => ({
      acao: e.acao, versao: e.versao, resposta: e.resposta ?? null, dia: e.dia, motivo: e.motivo ?? null, contador: e.contador ?? null,
      respondidoEm: e.respondido_em ?? null, de: e.de ?? null, para: e.para ?? null, quemId: e.quem_id ?? null, quemNome: e.quem_nome ?? null,
      quantos: e.quantos === null || e.quantos === undefined ? null : Number(e.quantos), por: e.por ?? null,
    }));
  }

  // ─── "A nota de 01/03/2027", loja por loja ─────────────────────────────────────────────────────────────────────────────

  async lojas(u: AuthUser, unidade: string | null, agora = new Date()) {
    exigirDisponivel();
    const visiveis = await lojasVisiveis(this.db, u, unidade);
    const lida = await lerConferencia(this.db, u.tenantId, agora);
    const aVenda = lida.produtos.filter((p) => p.aVenda);
    const { configs, credenciais, canais, testes } = await this.dadosDasLojas(u.tenantId);

    const contagens = new Map<string, ContagemDosProdutos>();
    const contar = (ctx: Contexto): ContagemDosProdutos => {
      const chave = JSON.stringify(ctx);
      const pronta =
        contagens.get(chave) ??
        // O que alguém deixou como está, ou corrigiu com o código que o contador deu, não volta a pedir ninguém.
        contarNaLoja(aVenda.map((p) => ({ ...avaliar(p.cadastro, [ctx]), fica: p.situacao === 'naplica' || p.situacao === 'corrigido' })));
      contagens.set(chave, pronta);
      return pronta;
    };
    const quem = { verValores: ehPresidente(u), podeConfigurar: podeConfigurar(u) };
    return {
      marco: faltaParaOMarco(lida.hoje),
      lojas: visiveis.map((l) => {
        const config: ConfigDaLoja | null = daLojaOuDaEmpresa(configs, l.id, (c) => c.unidadeId);
        const loja: LojaDaProntidao = {
          config,
          credencial: daLojaOuDaEmpresa(credenciais, l.id, (c) => c.unidadeId),
          canais: canais.filter((c) => !c.unidadeId || c.unidadeId === l.id).map((c) => c.canal),
          teste: testes.get(l.id) ?? null,
          produtos: contar(contextoNoMarco(config ? contextoDaLoja(config, agora) : SEM_CONFIGURACAO)),
        };
        return { id: l.id, nome: l.nome, ...prontidaoDaLoja(loja, agora, quem) };
      }),
    };
  }

  /** O que a Configuração fiscal, o certificado e os aplicativos dizem. Do segredo, só se existe: nenhuma coluna cifrada é lida. */
  private async dadosDasLojas(tenantId: string) {
    const configs = await this.db.select().from(fiscalConfig).where(eq(fiscalConfig.tenantId, tenantId)).orderBy(fiscalConfig.id);
    const credenciais = linhas(await this.db.execute(sql`
      select unidade_id::text as unidade_id, cert_cnpj, (cert_pfx_cifrado is not null) as tem_certificado, cert_valido_de, cert_valido_ate,
             (csc_prod_cifrado is not null) as tem_csc_prod, (csc_homolog_cifrado is not null) as tem_csc_teste
        from fiscal_credencial where tenant_id = ${tenantId}::uuid order by id`));
    const canais = linhas(await this.db.execute(sql`
      select unidade_id::text as unidade_id, canal from integracao where tenant_id = ${tenantId}::uuid and ativo order by canal, id`));
    const testes = linhas(await this.db.execute(sql`
      select unidade_id::text as unidade_id, nota_teste_situacao as situacao, nota_teste_em as em
        from fiscal_conferencia_loja
       where tenant_id = ${tenantId}::uuid and nota_teste_situacao is not null and nota_teste_em is not null`));
    return {
      configs,
      credenciais: credenciais.map((c): CredencialDaLoja & { unidadeId: string | null } => ({
        unidadeId: c.unidade_id ?? null, cnpj: c.cert_cnpj ?? null,
        validoDe: c.tem_certificado ? dataOuNada(c.cert_valido_de) : null, validoAte: c.tem_certificado ? dataOuNada(c.cert_valido_ate) : null,
        temCscDeProducao: !!c.tem_csc_prod, temCscDeTeste: !!c.tem_csc_teste,
      })),
      canais: canais.map((c) => ({ unidadeId: (c.unidade_id as string) ?? null, canal: String(c.canal) })),
      testes: new Map(testes.map((t): [string, LojaDaProntidao['teste']] => [t.unidade_id, { situacao: t.situacao, em: new Date(t.em) }])),
    };
  }

  // ─── A bebida em janeiro ───────────────────────────────────────────────────────────────────────────────────────────────

  /** Só o presidente: é venda e imposto. A venda de cada bebida é a do relatório de produtos, no mesmo período e nas mesmas lojas. */
  async bebidas(u: AuthUser, unidade: string | null, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const conta = await this.contaDaBebidaDe(u, unidade, agora);
    if (!conta)
      return { aplica: false as const, motivo: 'A separação do PIS e da Cofins da bebida é do Simples Nacional. Fora dele, fale com o contador.' };
    const { contador } = await empresaEContador(this.db, u.tenantId);
    return { aplica: true as const, ...conta, contador: contador?.nome ?? null, whatsapp: linkParaOContador(contador, conta.pergunta) };
  }

  /** A venda de cada bebida em planilha: acompanha a pergunta. */
  async planilhaDasBebidas(u: AuthUser, unidade: string | null, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const conta = await this.contaDaBebidaDe(u, unidade, agora);
    if (!conta?.itens.length) throw naoAchei('Nenhuma bebida vendida no período.', 'SEM_BEBIDA_VENDIDA');
    return planilhaDaBebida(conta);
  }

  private async contaDaBebidaDe(u: AuthUser, unidade: string | null, agora: Date) {
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const hoje = dataNoFuso(agora);
    const configs = await this.db.select().from(fiscalConfig).where(eq(fiscalConfig.tenantId, u.tenantId)).orderBy(fiscalConfig.id);
    const doSimples = lojas.flatMap((loja) => {
      const a = aliquotaDaLoja(daLojaOuDaEmpresa(configs, loja.id, (c) => c.unidadeId), agora);
      return a ? [{ loja, efetiva: a.vale ? a.efetiva : null }] : [];
    });
    if (!doSimples.length) return null;

    // Todas do Simples e com a mesma alíquota: uma leitura só, a do recorte da tela. Senão, uma por loja, cada uma com a sua.
    const juntas = doSimples.length === lojas.length && new Set(doSimples.map((x) => x.efetiva)).size === 1;
    const recortes = juntas
      ? [{ lojas, efetiva: doSimples[0].efetiva, unidade }]
      : doSimples.map((x) => ({ lojas: [x.loja], efetiva: x.efetiva, unidade: x.loja.id }));
    const { inicio, fim } = periodoDaVenda(hoje);
    const grupos: VendaDoGrupo[] = [];
    for (const r of recortes) {
      const { itens } = await this.relatorios.rankingProdutos(u.tenantId, inicio, fim, true, r.unidade);
      grupos.push({ lojas: r.lojas, efetiva: r.efetiva, itens });
    }
    const vendidos = [...new Set(grupos.flatMap((g) => g.itens.flatMap((i) => (i.produtoId ? [i.produtoId] : []))))];
    return contaDaBebida(await this.produtosPeloId(u.tenantId, vendidos), grupos, hoje);
  }

  /** O cadastro dos vendidos, também o que saiu do cardápio depois: a venda dele aconteceu. */
  private async produtosPeloId(tenantId: string, ids: string[]): Promise<ProdutoDaBebida[]> {
    if (!ids.length) return [];
    return linhas(await this.db.execute(sql`
      select p.id::text as id, p.nome, c.nome as categoria, p.ncm
        from produto p left join categoria_produto c on c.id = p.categoria_id and c.tenant_id = p.tenant_id
       where p.tenant_id = ${tenantId}::uuid and p.id = any(${listaPg(ids)}::uuid[])`));
  }

  // ─── A busca do NCM e as regras ────────────────────────────────────────────────────────────────────────────────────────

  async ncm(u: AuthUser, consulta: unknown, agora = new Date()) {
    exigirDisponivel();
    const q = lerPelaPorta(BuscarNcmDto, consulta ?? {});
    const { contextos } = await lerContextos(this.db, u.tenantId, agora);
    return buscarNcm(this.db, u.tenantId, contextos, { busca: q.busca ?? '', produtoId: q.produtoId ?? null }, agora);
  }

  /** Todas as regras, com a norma e o dia em que foram lidas ("Ajustes › As regras"). */
  async regras(u: AuthUser, agora = new Date()) {
    exigirDisponivel();
    const { contextos } = await lerContextos(this.db, u.tenantId, agora);
    return {
      lidasEm: REGRAS_LIDAS_EM,
      campos: CAMPOS,
      regras: Object.values(REGRAS).map((r) => ({ ...r, muda: r.muda ?? fraseDoImposto(contextos), fontes: fontesPorId(r.fontes) })),
    };
  }

  // ─── De dentro ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A conferência que a pessoa vê: o presidente, com a regra de todas as lojas; o gerente, só com a da loja dele. */
  private async conferencia(u: AuthUser, unidade: string | null, agora: Date, ids?: string[]) {
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const lida = await lerConferencia(this.db, u.tenantId, agora, { ids });
    return ehPresidente(u) ? lida : naRegraDaLoja(lida, lojas[0].id);
  }

  /** A venda do mês de cada produto, em centavos: a do relatório de produtos, na loja da tela (ou em todas). */
  private async vendaDoMes(tenantId: string, unidade: string | null, hoje: string) {
    const periodo = periodoDaVenda(hoje);
    const { itens } = await this.relatorios.rankingProdutos(tenantId, periodo.inicio, periodo.fim, true, unidade);
    const porProduto = new Map<string, number>();
    for (const i of itens)
      if (i.produtoId) porProduto.set(i.produtoId, (porProduto.get(i.produtoId) ?? 0) + Math.round(Number(i.faturamento ?? 0) * 100));
    return { periodo, porProduto };
  }
}
