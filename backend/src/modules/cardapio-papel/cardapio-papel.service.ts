import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import type { AuthUser } from '../../auth/auth-user';
import { fraseDeCautela } from '../../common/alergenos';
import { dataNoFuso, hojeISO } from '../../common/data';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { empresaTemAlergenos, lerAlergenosDoCardapio } from '../cardapio/alergenos-do-cardapio';
import { ehUuid } from '../cardapio/pedir-de-novo';
import { baixarImagem } from '../whatsapp/cardapio-pdf';
import {
  avisoNaFolha,
  avisosDoCadastro,
  cadastroDasLinhas,
  CATEGORIA_OUTROS,
  chaveDaFolha,
  lerOpcoesDaFolha,
  montarFolha,
  mudancasDaFolha,
  oQueMudou,
  peDoAsterisco,
  peDosAlergenos,
  precosGravados,
  textoParaBraile,
  type AvisoNaFolha,
  type CadastroLido,
  type LinhasDoCadastro,
  type MudancasDaFolha,
  type OpcoesDaFolha,
  type PrecoNaFolha,
  type TipoDaFolha,
} from './folha';
import { desenharFolha } from './pdf-da-folha';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CARDÁPIO DE PAPEL (protótipo `mockups/regem-cardapio-de-papel.html`, PA-1 a PA-12; mig 616, só nuvem). O cadastro é da
// EMPRESA — a lista de Cadastros › Cardápio, o PDV e o cardápio digital leem os mesmos produtos em todas as lojas —, então a
// folha também; só o nome, o logotipo e a frase de cautela saem da loja em uso.

const linhasDe = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
/** Quantas linhas da faixa a tela recebe de cada lista; o total vai ao lado. */
const NA_FAIXA = 5;
const NOME_DO_ARQUIVO: Readonly<Record<TipoDaFolha, string>> = { mesa: 'cardapio-de-papel', porta: 'lista-de-precos', braile: 'cardapio-para-braile' };

export type ArquivoDaFolha = { nome: string; tipo: string; bytes: Buffer };

@Injectable()
export class CardapioPapelService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * A faixa de Cadastros › Cardápio (PA-7): as folhas com preço antigo ou com produto que saiu. A empresa que nunca baixou uma
   * folha não lê o cadastro.
   */
  async situacao(user: AuthUser) {
    const folhas = (await this.ultimasFolhas(user.tenantId)).filter((f) => !f.dispensada);
    if (!folhas.length) return { folhas: [] };
    const cadastro = await this.lerCadastro(user.tenantId);
    const nomes = new Map([...cadastro.categorias, CATEGORIA_OUTROS].map((c) => [c.id, c.nome]));
    return {
      folhas: folhas
        .map((f) => {
          const m = mudancasDaFolha(f.precos, cadastro, f.opcoes);
          return {
            id: f.id,
            opcoes: f.opcoes,
            // Só a folha de algumas categorias diz quais; a de todas não precisa.
            categorias: f.opcoes.categorias ? f.opcoes.categorias.map((c) => nomes.get(c)).filter((n): n is string => !!n) : null,
            saiuEm: f.saiuEm,
            precos: m.precos.slice(0, NA_FAIXA),
            quantosPrecos: m.precos.length,
            sairam: m.sairam.slice(0, NA_FAIXA),
            quantosSairam: m.sairam.length,
            entraram: m.entraram.slice(0, NA_FAIXA),
            quantosEntraram: m.entraram.length,
          };
        })
        .filter((f) => papelErrado(f)),
    };
  }

  /** O que a gaveta mostra antes de imprimir: as categorias com produto, o que fica de fora e a última folha. */
  async opcoes(user: AuthUser) {
    const [cadastro, temAlergenos, folhas] = await Promise.all([
      this.lerCadastro(user.tenantId),
      empresaTemAlergenos(this.db, user.tenantId),
      this.ultimasFolhas(user.tenantId),
    ]);
    const ultima = folhas.sort((a, b) => (a.instante < b.instante ? 1 : -1))[0];
    return {
      ...avisosDoCadastro(cadastro),
      temAlergenos,
      ultima: ultima
        ? { saiuEm: ultima.saiuEm, quem: ultima.quem, opcoes: ultima.opcoes, mudou: papelErrado(mudancasDaFolha(ultima.precos, cadastro, ultima.opcoes)) }
        : null,
    };
  }

  /**
   * O cardápio que está na mesa, para quem precisa saber se ele está em dia (o fiscal do Procon pede): as folhas que a loja ainda usa. Com uma delas errada, é a data
   * dela que volta. A empresa que nunca imprimiu não lê o cadastro.
   */
  async folhaEmUso(tenantId: string): Promise<{ saiuEm: string; mudou: boolean; taxaServico: boolean } | null> {
    const folhas = (await this.ultimasFolhas(tenantId)).filter((f) => f.opcoes.tipo === 'mesa' && !f.dispensada).sort((a, b) => (a.instante < b.instante ? 1 : -1));
    if (!folhas.length) return null;
    const cadastro = await this.lerCadastro(tenantId);
    const errada = folhas.find((f) => papelErrado(mudancasDaFolha(f.precos, cadastro, f.opcoes)));
    return { saiuEm: (errada ?? folhas[0]).saiuEm, mudou: !!errada, taxaServico: folhas.some((f) => f.opcoes.taxaServico) };
  }

  /** Monta e devolve o arquivo da folha, e guarda os preços que ela escreveu. */
  async gerar(user: AuthUser, unidadeId: string | null, corpo: unknown): Promise<ArquivoDaFolha> {
    const opcoes = lerOpcoesDaFolha(corpo);
    const [cadastro, loja, avisos] = await Promise.all([
      this.lerCadastro(user.tenantId),
      this.dadosDaLoja(user.tenantId, unidadeId),
      // A lista da porta é só o nome e o preço. As outras leem também com os alérgenos desligados: o asterisco sai sempre (SA-9).
      opcoes.tipo === 'porta' ? new Map<string, AvisoNaFolha>() : this.avisosDosProdutos(user.tenantId),
    ]);
    const folha = montarFolha(cadastro, opcoes, avisos);
    if (!folha.produtos) {
      throw new BadRequestException(
        opcoes.categorias
          ? 'As categorias marcadas não têm produto com preço à venda no balcão.'
          : 'Nada para imprimir: nenhum produto ativo tem preço e está à venda no balcão.',
      );
    }
    const hoje = hojeISO();
    const data = hoje.split('-').reverse().join('/');
    const cautela = peDosAlergenos(folha, fraseDeCautela(loja.cautela));
    const asterisco = peDoAsterisco(folha);
    const nome = `${NOME_DO_ARQUIVO[opcoes.tipo]}-${hoje}`;
    const arquivo: ArquivoDaFolha =
      opcoes.tipo === 'braile'
        ? { nome: `${nome}.txt`, tipo: 'text/plain; charset=utf-8', bytes: Buffer.from(textoParaBraile(folha, { loja: loja.nome, data, cautela, asterisco, taxaServico: opcoes.taxaServico }), 'utf8') }
        : {
            nome: `${nome}.pdf`,
            tipo: 'application/pdf',
            bytes: await desenharFolha(
              folha,
              { loja: loja.nome, titulo: opcoes.tipo === 'porta' ? 'Lista de preços' : 'Cardápio', logo: await baixarImagem(loja.logo, 200), data, cautela, asterisco, taxaServico: opcoes.taxaServico },
              opcoes.letra,
            ),
          };
    await this.guardar(user, opcoes, folha.precos, hoje);
    return arquivo;
  }

  /** "Não uso mais o papel": as folhas que a tela mostrou param de avisar (a próxima que sair volta a contar). */
  async dispensar(user: AuthUser, corpo: unknown): Promise<{ dispensadas: number }> {
    const ids = (corpo as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(ehUuid)) throw new BadRequestException('Diga qual folha a loja não usa mais.');
    const r = await this.db.execute(sql`
      update cardapio_papel set dispensado_em = now(), dispensado_por = ${user.colaboradorId ?? null}
       where tenant_id = ${user.tenantId}::uuid and dispensado_em is null
         and id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
      returning id`);
    const mudadas = linhasDe(r).map((x) => String(x.id));
    if (mudadas.length) await this.auditar(user, 'cardapio_papel.dispensar', mudadas[0], { folhas: mudadas });
    return { dispensadas: mudadas.length };
  }

  // ───────────────────────────── as leituras ─────────────────────────────

  /**
   * O cadastro que a folha escreve, em quatro consultas da empresa inteira (nunca uma por produto): as categorias ligadas na
   * ordem do cadastro; os produtos ativos do balcão — e os pausados à mão, que a tela nomeia —; as variações ativas; e as opções
   * que não são de tirar ingrediente, com a situação da opção de origem.
   */
  private async lerCadastro(tenantId: string): Promise<CadastroLido> {
    const t = sql`${tenantId}::uuid`;
    // O produto só do cardápio digital (balcão desligado, cardápio ligado) não é do papel. Os dois desligados com o produto
    // ativo = a pausa à mão no Regem (`produto-canais.ts`, decisão 12 da Gestão do catálogo).
    const doBalcao = sql`p.tenant_id = ${t} and p.deleted_at is null and coalesce(p.ativo, true) = true
                         and (p.disponivel_balcao or not p.disponivel_cardapio)`;
    const [categorias, produtos, variacoes, opcoes] = await Promise.all([
      this.db.execute(sql`
        select id::text as id, nome, disponibilidade from categoria_produto
         where tenant_id = ${t} and coalesce(ativo, true) = true and deleted_at is null
         order by ordem, nome, id`),
      this.db.execute(sql`
        select p.id::text as id, p.nome, p.descricao, p.preco_venda, p.disponivel_balcao, p.categoria_id::text as categoria_id,
               (select array_agg(e.categoria_id::text order by e.categoria_id) from produto_categoria_extra e
                 where e.tenant_id = p.tenant_id and e.produto_id = p.id and e.deleted_at is null) as extras
          from produto p where ${doBalcao}
         order by p.nome, p.id`),
      this.db.execute(sql`
        select v.id::text as id, v.produto_id::text as produto_id, v.nome, v.preco_venda
          from produto_variacao v join produto p on p.id = v.produto_id and p.tenant_id = v.tenant_id
         where v.tenant_id = ${t} and v.deleted_at is null and v.ativo and ${doBalcao}
         order by v.preco_venda, v.nome, v.id`),
      this.db.execute(sql`
        select g.produto_id::text as produto_id, g.id::text as grupo_id, g.nome as grupo, g.min, g.obrigatorio,
               o.nome, o.preco_delta, o.codigo_pdv, o.origem_opcao_id::text as origem_id,
               og.ativo as origem_ativo, og.esgotado as origem_esgotado, og.deleted_at is not null as origem_apagada,
               og.canais_pausados as origem_pausas
          from complemento_grupo g
          join produto p on p.id = g.produto_id and p.tenant_id = g.tenant_id
          join complemento_opcao o on o.grupo_id = g.id and o.tenant_id = g.tenant_id and o.deleted_at is null
          left join opcao og on og.id = o.origem_opcao_id and og.tenant_id = o.tenant_id
         where g.tenant_id = ${t} and g.deleted_at is null and g.tipo <> 'remover' and ${doBalcao}
         order by g.produto_id, g.ordem, g.id, o.ordem, o.nome, o.id`),
    ]);
    return cadastroDasLinhas({
      categorias: linhasDe(categorias),
      produtos: linhasDe(produtos),
      variacoes: linhasDe(variacoes),
      opcoes: linhasDe(opcoes),
    } as LinhasDoCadastro);
  }

  /** O que a folha escreve dos avisos de cada produto. A empresa que nunca marcou nada recebe o mapa vazio: a folha de sempre. */
  private async avisosDosProdutos(tenantId: string): Promise<Map<string, AvisoNaFolha>> {
    const lidos = await lerAlergenosDoCardapio(this.db, tenantId);
    return new Map([...lidos].map(([id, a]) => [id, avisoNaFolha(a)]));
  }

  /** O nome, o logotipo e a frase de cautela: da loja em uso, senão os da empresa inteira — nunca os de OUTRA loja (V59). */
  private async dadosDaLoja(tenantId: string, unidadeId: string | null): Promise<{ nome: string; logo: string | null; cautela: string | null }> {
    const daLoja = unidadeId && ehUuid(unidadeId) ? sql`${unidadeId}::uuid` : sql`null::uuid`;
    const r = linhasDe(
      await this.db.execute(sql`
        select e.nome as empresa, c.nome_publico, c.logo_ref, c.alergenos_cautela
          from empresa e
          left join lateral (
            select nome_publico, logo_ref, alergenos_cautela from cardapio_config x
             where x.tenant_id = e.id
               and (x.unidade_id is null or x.unidade_id = ${daLoja}
                    or (${daLoja} is null and (select count(*) from cardapio_config y where y.tenant_id = e.id) = 1))
             order by (x.unidade_id is not distinct from ${daLoja}) desc, x.id limit 1
          ) c on true
         where e.id = ${tenantId}::uuid`),
    )[0];
    return { nome: String(r?.nome_publico ?? '').trim() || String(r?.empresa ?? '').trim() || 'Cardápio', logo: r?.logo_ref ?? null, cautela: r?.alergenos_cautela ?? null };
  }

  /**
   * A última folha de cada chave (o tipo e as categorias marcadas). A ordem vai pela coluna da TABELA (`p.`) e o instante sai com
   * os microssegundos: o nome solto no `order by` seria a coluna de saída, e duas folhas no mesmo segundo sairiam por sorteio
   * (LIC-461).
   */
  private async ultimasFolhas(tenantId: string) {
    const r = await this.db.execute(sql`
      select distinct on (p.chave) p.id::text as id, p.opcoes, p.precos, p.gerado_por_nome, p.dispensado_em is not null as dispensada,
             to_char(p.criado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as instante
        from cardapio_papel p where p.tenant_id = ${tenantId}::uuid
       order by p.chave, p.criado_em desc, p.id desc`);
    return linhasDe(r).map((x) => ({
      id: String(x.id),
      opcoes: x.opcoes as OpcoesDaFolha,
      precos: precosGravados(x.precos),
      quem: (x.gerado_por_nome as string | null) ?? null,
      instante: String(x.instante),
      saiuEm: `${String(x.instante).slice(0, 19)}Z`,
      dispensada: x.dispensada === true,
    }));
  }

  // ───────────────────────────── o que se guarda ─────────────────────────────

  /** Guarda a folha que saiu. A mesma folha baixada de novo no mesmo dia, sem nada mudado, não vira outra linha. */
  private async guardar(user: AuthUser, opcoes: OpcoesDaFolha, precos: PrecoNaFolha[], hoje: string) {
    const chave = chaveDaFolha(opcoes);
    const anterior = (await this.ultimasFolhas(user.tenantId)).find((f) => chaveDaFolha(f.opcoes) === chave && !f.dispensada);
    const igual =
      !!anterior && dataNoFuso(new Date(anterior.saiuEm)) === hoje && JSON.stringify(ordenado(anterior.opcoes)) === JSON.stringify(ordenado(opcoes)) && !temMudanca(oQueMudou(anterior.precos, precos));
    if (igual) return;
    const r = await this.db.execute(sql`
      insert into cardapio_papel (tenant_id, tipo, chave, opcoes, precos, gerado_por, gerado_por_nome)
      values (${user.tenantId}::uuid, ${opcoes.tipo}, ${chave}, ${JSON.stringify(opcoes)}::jsonb, ${JSON.stringify(precos)}::jsonb,
              ${user.colaboradorId ?? null}, ${user.nome ?? null})
      returning id::text as id`);
    await this.auditar(user, 'cardapio_papel.baixar', String(linhasDe(r)[0]?.id ?? ''), { folha: opcoes.tipo, letra: opcoes.letra, precos: precos.length });
  }

  private async auditar(user: AuthUser, acao: string, entidadeId: string, detalhe: Record<string, unknown>) {
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId: null,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'gestao',
      acao,
      entidadeTipo: 'cardapio_papel',
      entidadeId: entidadeId || null,
      detalhe,
      origem: 'web',
    });
  }
}

/** Só produto novo não conta: o papel está incompleto, não errado. Ele aparece na faixa junto do que mudou. */
const papelErrado = (m: Pick<MudancasDaFolha, 'precos' | 'sairam'>) => m.precos.length + m.sairam.length > 0;
const temMudanca = (m: MudancasDaFolha) => papelErrado(m) || m.entraram.length > 0;
/** As opções com as chaves em ordem: o `jsonb` devolve em outra ordem. */
const ordenado = (o: OpcoesDaFolha) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
