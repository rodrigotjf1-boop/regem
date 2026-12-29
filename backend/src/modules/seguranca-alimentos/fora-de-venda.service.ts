import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { ondeEstaTravado, type OndeEstaTravado } from '../../common/fora-de-venda';
import { sqlTemOSinal } from '../../common/passou-mal';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CardapioService } from '../cardapio/cardapio.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { quandoDito } from '../cozinha/cozinha-textos';
import type { PublicacaoNoTotem } from '../publicar-integracoes/publicar-integracoes.regras';
import { PublicarIntegracoesService } from '../publicar-integracoes/publicar-integracoes.service';
import { AlimentosPinService } from './alimentos-pin.service';
import {
  anotar, asLojasDe, conflito, ehPresidente, emMs, exigirDisponivel, exigirPresidente, exigirQueGrave, instante, linhas, listaPg, lojaDaTela, naoAchei, naVezDaEmpresa, podeGravar, quemFaz,
  recusar, segurancaDosAlimentosDisponivel, versaoDoQueViu, type Executor, type LojaDaCozinha,
} from './alimentos.comum';
import { canaisDoPrato, fraseDaRetirada, fraseDaVolta, lerCanaisLigados, lerEnviosDaPausa, religarLa, type CanalDoPrato } from './canais-do-prato';
import { combosQueLevam, partesForaDeVenda } from './combos-do-prato';

import { pedidosComOPrato, type PedidoComOPrato } from './pedidos-com-o-prato';
import { nomeEMarca } from './recolhidos-contas';

/** Por causa de quê o prato sai: o caso de quem passou mal, o aviso da Anvisa, ou a pessoa, à mão. */
export const ORIGENS_DA_RETIRADA = ['caso', 'recolhido', 'a_mao'] as const;
export type OrigemDaRetirada = (typeof ORIGENS_DA_RETIRADA)[number];

/** De onde vem o pedido. O caso e o aviso já dizem a loja; à mão, é a escolhida, a que está em uso ou, só o presidente, todas. */
export interface DeOnde {
  origem: OrigemDaRetirada;
  origemId?: string | null;
  lojaId?: string | null;
  todas?: boolean;
}

export interface ForaNaLoja {
  desde: string | null;
  quem: string | null;
  porQue: string | null;
}
export interface LojaDoPrato {
  /** Nulos: a empresa não tem loja cadastrada. */
  id: string | null;
  nome: string | null;
  /** Nulo: está à venda. */
  fora: ForaNaLoja | null;
}

/** O diálogo e o resultado têm a mesma forma: antes, o que vai acontecer; depois, o que aconteceu. */
export interface RetratoDoPrato {
  produto: { id: string; nome: string };
  lojas: LojaDoPrato[];
  /** Fora de venda em todas as lojas acima. */
  fora: boolean;
  /** Os combos que levam o prato: saem e voltam junto com ele. */
  combos: string[];
  canais: CanalDoPrato[];
  pedidos: PedidoComOPrato[];
  aviso: string | null;
  podeTirar: boolean;
}
export type Retirada = RetratoDoPrato & { repetido: boolean; frase: string };

export interface ItemForaDeVenda {
  produto: { id: string; nome: string };
  lojas: (Omit<LojaDoPrato, 'fora'> & ForaNaLoja)[];
  combos: string[];
  /** O que a pessoa está vendo: volta no "Voltar a vender", e o que mudou no meio tempo é recusado com o de agora. */
  visto: string;
}
export interface Volta {
  repetido: boolean;
  frase: string;
}

/** Uma linha aberta do registro: quem tirou, quando e por quê. */
interface Aberta {
  id: string;
  loja: string | null;
  produto: string;
  nome: string;
  porCausaDe: string | null;
  quem: string | null;
  em: number;
  porQue: string;
}
interface Alvo {
  /** Nulas: a empresa não tem loja cadastrada, e a trava fica no próprio produto. */
  lojas: LojaDaCozinha[] | null;
  aviso: string | null;
}

/** Quanto a tela espera o totem confirmar. O prato já está fora para ele: sem resposta, ele lê sozinho em até 5 minutos. */
const PRAZO_DO_TOTEM_MS = 8_000;
const SEM_RESPOSTA: PublicacaoNoTotem = { publicado: false, frase: '', semConexao: false };

const travadoAqui = (onde: OndeEstaTravado | undefined, loja: string | null): boolean => !!onde && (onde.todas || onde.lojas.some((l) => l.id === loja));
/** A linha da loja; a que foi gravada antes de a empresa ter loja vale para todas. */
const daLoja = (abertas: readonly Aberta[], produtoId: string, loja: string | null): Aberta | undefined =>
  abertas.find((a) => a.produto === produtoId && a.loja === loja) ?? abertas.find((a) => a.produto === produtoId && a.loja === null);

/**
 * TIRAR DE VENDA E VOLTAR A VENDER (SA-13; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Quando dá problema"; mig 637). A trava em
 * si é a pausa do produto com motivo próprio (`common/fora-de-venda.ts`), a que todo canal e o servidor da loja já respeitam. Aqui mora quem
 * a põe, quem a tira e o registro disso.
 *
 *  · Tirar é um toque do gerente ou do presidente, sem PIN: a pressa é de quem está protegendo alguém. Depende de a peça estar ligada.
 *  · Voltar pede o PIN de aprovação e funciona sempre que há trava, também com a peça desligada: ninguém fica com um prato preso.
 *  · Nenhum pedido é cancelado: a tela mostra quais levam o prato.
 *
 * A vez é a da empresa (`alimentos:`), e dentro dela a da pausa por estoque (`pausa-estoque:`), sempre nesta ordem. O totem só é avisado
 * depois de gravado (V167).
 */
@Injectable()
export class ForaDeVendaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly cardapio: CardapioService,
    private readonly publicar: PublicarIntegracoesService,
    private readonly pin: AlimentosPinService,
  ) {}

  /** O diálogo "Tirar de venda": em que lojas, de que canais, que combos vão junto e que pedidos já levam o prato. */
  async retrato(u: AuthUser, unidade: string | null, produtoId: string, de: DeOnde): Promise<RetratoDoPrato> {
    exigirDisponivel();
    return this.montar(u, await this.alvo(this.db, u, unidade, de), produtoId);
  }

  async tirar(u: AuthUser, unidade: string | null, p: DeOnde & { produtoId: string; pedido: string }): Promise<Retirada> {
    exigirDisponivel();
    exigirQueGrave(u);
    const T = u.tenantId;
    const quem = quemFaz(u);
    const feito = await naVezDaEmpresa(this.db, T, async (tx) => {
      const alvo = await this.alvo(tx, u, unidade, p);
      const prato = await this.oPrato(tx, T, p.produtoId);
      const [usado] = linhas(
        await tx.execute(sql`
          select produto_id::text as produto from alimentos_fora_de_venda where tenant_id = ${T}::uuid and pedido = ${p.pedido}::uuid and por_causa_de is null limit 1`),
      );
      if (usado && usado.produto !== prato.id) throw conflito('Este toque já tirou outro prato de venda. Feche e abra de novo.', 'PEDIDO_USADO');
      if (usado) return { alvo, mudou: null, novas: 0, repetido: true };

      const combos = await combosQueLevam(tx, T, [prato.id]);
      const produtos = [prato.id, ...combos.map((c) => c.id)];
      const mudou = await this.cardapio.travarForaDeVenda(tx, T, alvo.lojas && alvo.lojas.map((l) => l.id), produtos);
      const pares = (alvo.lojas ?? [null]).flatMap((l) => produtos.map((id) => ({ loja: l?.id ?? null, produto: id, por: id === prato.id ? null : prato.id })));
      const novas = linhas(
        await tx.execute(sql`
          insert into alimentos_fora_de_venda (tenant_id, unidade_id, produto_id, por_causa_de, origem, origem_id, pedido, tirado_por, tirado_por_nome, tirado_em)
          select ${T}::uuid, x.loja, x.produto, x.por, ${p.origem}, ${p.origem === 'a_mao' ? null : (p.origemId ?? null)}::uuid, ${p.pedido}::uuid, ${quem.id}::uuid, ${quem.nome},
                 ${instante(Date.now())}
            from jsonb_to_recordset(${JSON.stringify(pares)}::jsonb) as x(loja uuid, produto uuid, por uuid)
          on conflict do nothing
          returning produto_id::text as produto`),
      );
      if (novas.length)
        await anotar(
          this.auditoria, tx, u, 'tirou_de_venda',
          { produto: prato.nome, lojas: (alvo.lojas ?? []).map((l) => l.nome), combos: combos.map((c) => c.nome), origem: p.origem, origemId: p.origemId ?? null },
          { unidadeId: alvo.lojas?.length === 1 ? alvo.lojas[0].id : null, tipo: 'produto', id: prato.id },
        );
      return { alvo, mudou, novas: novas.length, repetido: false };
    });

    if (feito.mudou) this.cardapio.pausaMudada(T, feito.mudou);
    const retrato = await this.montar(u, feito.alvo, p.produtoId, feito.novas > 0);
    // O toque refeito depois de alguém ter voltado a vender não tira de novo, nem diz que está fora.
    if (!retrato.fora) return { ...retrato, repetido: true, frase: `${retrato.produto.nome} já voltou à venda depois deste toque.` };
    const jaEstava = !feito.repetido && !feito.novas;
    return { ...retrato, repetido: feito.repetido || jaEstava, frase: `${jaEstava ? 'Já estava fora de venda. ' : ''}${fraseDaRetirada(retrato.canais, retrato.pedidos.length)}` };
  }

  /** O que está fora de venda nas lojas que a pessoa vê. Quem lê é o gerente e o presidente: o porquê fala de quem passou mal. */
  async lista(u: AuthUser, unidade: string | null): Promise<{ itens: ItemForaDeVenda[]; podeVoltar: boolean }> {
    const T = u.tenantId;
    const minhas = await this.minhas(this.db, u, unidade);
    const travados = await ondeEstaTravado(this.db, T);
    if (!travados.size) return { itens: [], podeVoltar: podeGravar(u) };
    const ids = [...travados.keys()];
    const abertas = await this.abertas(this.db, T, ids);
    const levam = await combosQueLevam(this.db, T, ids);
    const agora = Date.now();
    const em = new Map(ids.map((id) => [id, (minhas ?? [null]).filter((l) => travadoAqui(travados.get(id), l?.id ?? null))]));

    /** O combo que saiu com este prato e continua preso a ele nesta loja. */
    const vaiCom = (combo: string, prato: string, loja: string | null): boolean => {
      const linha = daLoja(abertas, combo, loja);
      return combo !== prato && !!linha?.porCausaDe && (linha.porCausaDe === prato || levam.some((c) => c.de === prato && c.id === combo)) && (em.get(prato) ?? []).some((l) => (l?.id ?? null) === loja);
    };
    const dentroDeOutro = (id: string): boolean => (em.get(id) ?? []).every((l) => ids.some((prato) => vaiCom(id, prato, l?.id ?? null)));

    const itens = ids
      .filter((id) => (em.get(id) ?? []).length && !dentroDeOutro(id))
      .map((id): ItemForaDeVenda => {
        const lojas = em.get(id) ?? [];
        return {
          produto: { id, nome: travados.get(id)?.nome ?? '' },
          lojas: lojas.map((l) => ({ id: l?.id ?? null, nome: l?.nome ?? null, ...this.dita(daLoja(abertas, id, l?.id ?? null), l, agora) })),
          combos: ids.filter((c) => lojas.some((l) => vaiCom(c, id, l?.id ?? null))).map((c) => travados.get(c)?.nome ?? ''),
          visto: this.visto(abertas, id, lojas),
        };
      });
    return { itens: itens.sort((a, b) => a.produto.nome.localeCompare(b.produto.nome, 'pt-BR')), podeVoltar: podeGravar(u) };
  }

  /** Volta a vender, com o PIN. O combo que saiu por causa do prato volta junto, menos o que leva outra parte ainda fora. */
  async voltar(u: AuthUser, unidade: string | null, p: { produtoId: string; lojaIds: string[]; visto: string; pin: string }): Promise<Volta> {
    exigirQueGrave(u);
    const T = u.tenantId;
    const antes = await this.paraVoltar(this.db, u, unidade, p);
    if (!antes.lojas.length) return { repetido: true, frase: `${antes.nome} já está à venda.` };
    await this.pin.conferir(u, 'voltar_a_vender', p.pin);

    const quem = quemFaz(u);
    const feito = await naVezDaEmpresa(this.db, T, async (tx) => {
      const { lojas, nome } = await this.paraVoltar(tx, u, unidade, p);
      if (!lojas.length) return null;
      const levam = new Set((await combosQueLevam(tx, T, [p.produtoId])).map((c) => c.id));
      const abertas = await this.abertas(tx, T, null);
      const mudou = { pausas: [] as string[], produtos: [] as string[] };
      const [combos, esgotados, ficam] = [new Map<string, string>(), new Set<string>(), new Map<string, string>()];
      for (const l of lojas) {
        const loja = l?.id ?? null;
        const candidatos = abertas.filter((a) => a.produto !== p.produtoId && a.porCausaDe && (a.loja === loja || a.loja === null) && (a.porCausaDe === p.produtoId || levam.has(a.produto)));
        const partes = await partesForaDeVenda(tx, T, loja, candidatos.map((c) => c.produto));
        const junto = new Set([p.produtoId, ...candidatos.map((c) => c.produto)]);
        const presos = new Map(candidatos.flatMap((c) => (partes.get(c.produto) ?? []).filter((x) => !junto.has(x.id)).slice(0, 1).map((x) => [c.produto, x.nome] as const)));
        const livres = candidatos.filter((c) => !presos.has(c.produto));
        for (const c of candidatos) (presos.has(c.produto) ? ficam : combos).set(c.nome, presos.get(c.produto) ?? '');

        const voltam = [p.produtoId, ...livres.map((c) => c.produto)];
        const r = await this.cardapio.destravarForaDeVenda(tx, T, loja, voltam);
        mudou.pausas.push(...r.pausas);
        mudou.produtos.push(...r.produtos);
        for (const id of r.esgotados) esgotados.add(id === p.produtoId ? nome : (livres.find((c) => c.produto === id)?.nome ?? ''));
        await tx.execute(sql`
          update alimentos_fora_de_venda set voltou_em = ${instante(Date.now())}, voltou_por = ${quem.id}::uuid, voltou_por_nome = ${quem.nome}
           where tenant_id = ${T}::uuid and voltou_em is null and produto_id = any(${listaPg(voltam)}::uuid[])
             and (unidade_id is null or unidade_id = ${loja}::uuid)`);
      }
      await anotar(
        this.auditoria, tx, u, 'voltou_a_vender', { produto: nome, lojas: lojas.map((l) => l?.nome ?? null).filter(Boolean), combos: [...combos.keys()], esgotados: [...esgotados] },
        { unidadeId: lojas.length === 1 ? (lojas[0]?.id ?? null) : null, tipo: 'produto', id: p.produtoId },
      );
      return { nome, lojas, mudou, combos: [...combos.keys()], esgotados: [...esgotados].filter(Boolean), ficam: [...ficam].map(([combo, por]) => ({ nome: combo, por })) };
    });
    if (!feito) return { repetido: true, frase: `${antes.nome} já está à venda.` };

    this.cardapio.pausaMudada(T, feito.mudou);
    await this.cardapio.recalcularPausa(T); // nunca rejeita (V3)
    const lojas = feito.lojas.flatMap((l) => (l ? [l.id] : []));
    const ligados = await lerCanaisLigados(this.db, this.publicar, T, lojas);
    await this.avisarOTotem(T, ligados.lojasComTotem);
    const prato = await this.oPrato(this.db, T, p.produtoId);
    return { repetido: false, frase: fraseDaVolta({ ...feito, la: religarLa(canaisDoPrato({ ligados, prato, saiu: false })) }) };
  }

  // ─── Por dentro ───────────────────────────────────────────────────────────────────

  /** As lojas que quem pede alcança. Nulas: a empresa não tem loja cadastrada. */
  private async minhas(ex: Executor, u: AuthUser, unidade: string | null): Promise<LojaDaCozinha[] | null> {
    if (unidade !== NIL_UUID) {
      const [{ n }] = linhas(await ex.execute(sql`select count(*)::int as n from unidade where tenant_id = ${u.tenantId}::uuid and deleted_at is null`));
      if (Number(n) === 0) return null;
    }
    return asLojasDe(ex, u, unidade);
  }

  /** As lojas que a retirada pega. */
  private async alvo(ex: Executor, u: AuthUser, unidade: string | null, de: DeOnde): Promise<Alvo> {
    const T = u.tenantId;
    if (de.origem === 'a_mao') {
      if (de.todas) exigirPresidente(u);
      const minhas = await this.minhas(ex, u, ehPresidente(u) && (de.todas || de.lojaId) ? null : unidade);
      if (!minhas || de.todas) return { lojas: minhas, aviso: null };
      if (!de.lojaId && minhas.length > 1) recusar('Escolha a loja.', 'ESCOLHA_A_LOJA');
      return { lojas: [lojaDaTela(minhas, de.lojaId)], aviso: null };
    }
    // O caso e o aviso dizem a loja. O presidente alcança todas, mesmo com outra no seletor.
    const minhas = await this.minhas(ex, u, ehPresidente(u) ? null : unidade);
    const [veio] = linhas(
      await ex.execute(
        de.origem === 'caso'
          ? sql`select unidade_id::text as loja from atendimento_chamado where tenant_id = ${T}::uuid and id = ${de.origemId ?? null}::uuid and ${sqlTemOSinal(sql`sinais`)}`
          : sql`select unidade_id::text as loja from alimentos_recolhido where tenant_id = ${T}::uuid and id = ${de.origemId ?? null}::uuid`,
      ),
    );
    const naoTem = () => (de.origem === 'caso' ? naoAchei('Caso não encontrado.', 'CASO_NAO_ENCONTRADO') : naoAchei('Aviso não encontrado.', 'RECOLHIDO_NAO_ENCONTRADO'));
    if (!veio) throw naoTem();
    if (!minhas || !veio.loja) {
      const sozinha = !minhas || (minhas.length === 1 && ehPresidente(u));
      return { lojas: minhas, aviso: sozinha ? null : `O caso não diz de que loja é: o prato sai de venda ${minhas.length > 1 ? 'em todas as lojas' : 'na sua loja'}.` };
    }
    const loja = minhas.find((l) => l.id === veio.loja);
    if (!loja) throw naoTem();
    return { lojas: [loja], aviso: null };
  }

  private async oPrato(ex: Executor, tenantId: string, id: string): Promise<{ id: string; nome: string; noIfood: boolean; na99: boolean; temCodigo: boolean }> {
    const [p] = linhas(
      await ex.execute(sql`
        select id::text as id, nome, coalesce(no_ifood, false) as "noIfood", coalesce(na_99, false) as "na99", coalesce(codigo, '') <> '' as "temCodigo"
          from produto where tenant_id = ${tenantId}::uuid and id = ${id}::uuid and deleted_at is null`),
    );
    if (!p) throw naoAchei('Prato não encontrado.', 'PRATO_NAO_ENCONTRADO');
    return p as { id: string; nome: string; noIfood: boolean; na99: boolean; temCodigo: boolean };
  }

  /** As linhas abertas do registro. `produtoIds` nulo: todas as da empresa. */
  private async abertas(ex: Executor, tenantId: string, produtoIds: readonly string[] | null): Promise<Aberta[]> {
    return linhas(
      await ex.execute(sql`
        select f.id::text as id, f.unidade_id::text as loja, f.produto_id::text as produto, f.por_causa_de::text as por, p.nome, f.tirado_por_nome as quem, ${emMs(sql`f.tirado_em`)} as em, f.origem,
               c.pedido_numero as pedido, r.marca, i.nome as insumo, i.unidade_medida as unidade
          from alimentos_fora_de_venda f
          join produto p on p.id = f.produto_id and p.tenant_id = f.tenant_id
          left join atendimento_chamado c on f.origem = 'caso' and c.id = f.origem_id and c.tenant_id = f.tenant_id
          left join alimentos_recolhido r on f.origem = 'recolhido' and r.id = f.origem_id and r.tenant_id = f.tenant_id
          left join item_estoque i on i.id = r.item_id and i.tenant_id = r.tenant_id
         where f.tenant_id = ${tenantId}::uuid and f.voltou_em is null ${produtoIds ? sql`and f.produto_id = any(${listaPg(produtoIds)}::uuid[])` : sql``}
         order by f.ordem`),
    ).map((x) => ({
      id: x.id, loja: x.loja ?? null, produto: x.produto, nome: String(x.nome), porCausaDe: x.por ?? null, quem: x.quem ?? null, em: Number(x.em),
      porQue:
        x.origem === 'caso' ? (x.pedido ? `Caso do pedido ${x.pedido}, no Atendimento` : 'Um caso do Atendimento')
        : x.origem === 'recolhido' ? (x.insumo ? `Recolhido pela Anvisa: ${nomeEMarca({ nome: String(x.insumo), marca: String(x.marca) })}` : 'Recolhido pela Anvisa')
        : 'Tirado à mão',
    }));
  }

  private dita(a: Aberta | undefined, loja: LojaDaCozinha | null, agora: number): ForaNaLoja {
    return a ? { desde: quandoDito(a.em, agora, relogioDaLoja(loja?.fuso ?? null)), quem: a.quem, porQue: a.porQue } : { desde: null, quem: null, porQue: null };
  }

  private visto(abertas: readonly Aberta[], produtoId: string, lojas: readonly (LojaDaCozinha | null)[]): string {
    return versaoDoQueViu([produtoId, lojas.map((l) => [l?.id ?? null, daLoja(abertas, produtoId, l?.id ?? null)?.id ?? null]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]);
  }

  /** O que impede a volta, lido antes do PIN e de novo na vez. Nenhuma loja: já voltou. */
  private async paraVoltar(ex: Executor, u: AuthUser, unidade: string | null, p: { produtoId: string; lojaIds: string[]; visto: string }): Promise<{ nome: string; lojas: (LojaDaCozinha | null)[] }> {
    const T = u.tenantId;
    const minhas = await this.minhas(ex, u, unidade);
    const { nome } = await this.oPrato(ex, T, p.produtoId);
    if (minhas && !p.lojaIds.length) recusar('Escolha a loja.', 'ESCOLHA_A_LOJA');
    const escolhidas: (LojaDaCozinha | null)[] = minhas ? p.lojaIds.map((id) => lojaDaTela(minhas, id)) : [null];
    const onde = (await ondeEstaTravado(ex, T, [p.produtoId])).get(p.produtoId);
    const lojas = escolhidas.filter((l) => travadoAqui(onde, l?.id ?? null));
    if (!lojas.length) return { nome, lojas };

    const abertas = await this.abertas(ex, T, [p.produtoId]);
    if (this.visto(abertas, p.produtoId, (minhas ?? [null]).filter((l) => travadoAqui(onde, l?.id ?? null))) !== p.visto)
      throw conflito('Isto mudou enquanto a tela estava aberta. Confira de novo.', 'MUDOU');
    for (const l of lojas) {
      const partes = (await partesForaDeVenda(ex, T, l?.id ?? null, [p.produtoId])).get(p.produtoId);
      if (partes?.length)
        throw conflito(`${nome} leva ${partes[0].nome}, que está fora de venda. Volte a vender ${partes[0].nome} primeiro.`, 'PARTE_FORA_DE_VENDA', { produtos: partes });
    }
    return { nome, lojas };
  }

  private async montar(u: AuthUser, { lojas, aviso }: Alvo, produtoId: string, avisarOTotem = false): Promise<RetratoDoPrato> {
    const T = u.tenantId;
    const agora = Date.now();
    const { id, nome, ...prato } = await this.oPrato(this.db, T, produtoId);
    const combos = await combosQueLevam(this.db, T, [id]);
    const onde = (await ondeEstaTravado(this.db, T, [id])).get(id);
    const abertas = onde ? await this.abertas(this.db, T, [id]) : [];
    const estado = (lojas ?? [null]).map((l): LojaDoPrato => ({
      id: l?.id ?? null, nome: l?.nome ?? null, fora: travadoAqui(onde, l?.id ?? null) ? this.dita(daLoja(abertas, id, l?.id ?? null), l, agora) : null,
    }));
    const fora = estado.every((l) => l.fora);
    const ids = (lojas ?? []).map((l) => l.id);
    const ligados = await lerCanaisLigados(this.db, this.publicar, T, ids);
    const totem = avisarOTotem ? await this.avisarOTotem(T, ligados.lojasComTotem) : null;
    const envios = fora ? await lerEnviosDaPausa(this.db, T, ids, id, ligados) : undefined;
    return {
      produto: { id, nome }, lojas: estado, fora, combos: combos.filter((c) => c.ativo).map((c) => c.nome), canais: canaisDoPrato({ ligados, prato, saiu: fora, envios, totem }),
      pedidos: await pedidosComOPrato(this.db, T, lojas ?? [], [id, ...combos.map((c) => c.id)], agora), aviso,
      podeTirar: !fora && podeGravar(u) && segurancaDosAlimentosDisponivel(),
    };
  }

  /** O totem lê o cardápio de novo agora. Nunca lança; de várias lojas, vale a que não confirmou. */
  private async avisarOTotem(tenantId: string, lojas: readonly (string | null)[]): Promise<PublicacaoNoTotem | null> {
    if (!lojas.length) return null;
    let relogio: NodeJS.Timeout | undefined;
    const prazo = new Promise<PublicacaoNoTotem[]>((ok) => {
      relogio = setTimeout(() => ok([SEM_RESPOSTA]), PRAZO_DO_TOTEM_MS);
    });
    const avisos = Promise.all(lojas.map((l) => this.publicar.publicarNoTotem(tenantId, l).catch(() => SEM_RESPOSTA)));
    const r = await Promise.race([avisos, prazo]).finally(() => clearTimeout(relogio));
    return r.find((x) => !x.publicado) ?? r[0];
  }
}
