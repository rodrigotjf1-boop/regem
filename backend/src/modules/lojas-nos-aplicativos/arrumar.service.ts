import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { sqlForaDeVenda } from '../../common/fora-de-venda';
import { instanteDoCanal } from '../../common/hora-do-canal';
import { ERRNO_FORA_DO_HORARIO_DA_99, recusaDa99 } from '../../common/pausa-do-canal';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { Food99Service } from '../integracoes/food99/food99.service';
import { OrzuniPausaService } from '../orzuni/orzuni-pausa.service';
import { ProdutoService } from '../produto/produto.service';
import { PublicarIntegracoesService } from '../publicar-integracoes/publicar-integracoes.service';
import { nivelDo } from './achado';
import type { Acao, Vivo } from './achados-guardados';
import { AchadosDaPessoaService } from './achados-da-pessoa.service';
import { andamentoDoAchado, envioDo, type Resultado } from './andamento';
import { atorDe, conflito, exigirLigado, exigirPresidente, linhas, naAuditoria, recusa, type Loja } from './comum';
import { IdsDto } from './dto/aplicativos.dto';
import { lerEnviosDaLoja, lerUso } from './fatos-da-loja';
import { LeituraDosAplicativosService } from './leitura-dos-aplicativos.service';
import { lerLeituras } from './leituras-guardadas';
import type { AppDeEntrega } from './perceber';
import { RespostaDasAcoesService, type Resposta } from './resposta-das-acoes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Enquanto a pessoa espera, a loja é lida de novo no aplicativo no máximo a cada tanto. */
const LE_DE_NOVO_MS = 4_000;

/**
 * ARRUMAR COM UM TOQUE: abrir a loja, pausar e religar um produto, tirar da TV. Sempre pelos serviços que já fazem isso na Gestão do catálogo e
 * no Painel do Delivery: aqui se escolhe qual, e se espera a resposta do aplicativo para dizer que está feito.
 */
@Injectable()
export class ArrumarService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pessoa: AchadosDaPessoaService,
    private readonly respostas: RespostaDasAcoesService,
    private readonly leitura: LeituraDosAplicativosService,
    private readonly conferencia: ConferenciaService,
    private readonly produto: ProdutoService,
    private readonly orzuni: OrzuniPausaService,
    private readonly food99: Food99Service,
    private readonly publicar: PublicarIntegracoesService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async arrumar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    const { ids } = lerPelaPorta(IdsDto, corpo);
    const linha = await this.pessoa.pegar(u, unidade, ids);
    if (nivelDo(linha.assunto) !== 'toque') throw recusa('Isto não se arruma com um toque.', 'NAO_E_DE_UM_TOQUE');
    const abertos = await this.pessoa.pendentes(u, linha, agora);
    const { la } = abertos[0].visto;
    if (linha.assunto === 'loja_fechada' && (la === 'indisponivel' || la === 'fora_do_horario'))
      throw conflito(la === 'indisponivel' ? 'A ligação da loja com o aplicativo caiu, e por aqui não dá para abrir.' : 'O horário da loja lá é outro, e por aqui não dá para abrir.', 'NAO_ABRE_POR_AQUI');

    const daVez = await this.pessoa.pegarAVez(u, linha.loja, abertos.map((a) => ({ id: a.id, acao: acaoDe(a) })));
    const meus = abertos.filter((a) => daVez.includes(a.id));
    // Alguém tocou antes, e ainda se espera a resposta: a tela acompanha o pedido dele.
    if (!meus.length) return this.respostas.de(u, unidade, linha, agora);

    const desde = await this.respostas.horaDoBanco();
    let feito: { recusas: Map<string, string>; doTotem?: string | null };
    try {
      feito = linha.assunto === 'loja_fechada' ? await this.abrir(u.tenantId, linha.loja, meus[0], agora) : await this.noProduto(u, linha.loja, meus, desde);
    } catch (e) {
      await this.pessoa.soltar(u, linha.loja, daVez);
      throw e;
    }
    await this.auditoria.registrar(
      naAuditoria(u, 'arrumou_no_aplicativo', { ...RespostaDasAcoesService.oQue(meus), acao: acaoDe(meus[0]), ...(feito.recusas.size ? { naoFoi: [...feito.recusas.values()] } : {}) }, linha.loja.id, 'aplicativo_achado', meus[0].id),
    );
    return this.respostas.de(u, unidade, linha, agora, feito);
  }

  /** De tempos em tempos, enquanto o aplicativo não responde. Aqui nada se pede de novo: só se olha onde o pedido chegou. */
  async acompanhar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    const { ids } = lerPelaPorta(IdsDto, corpo);
    const linha = await this.pessoa.pegar(u, unidade, ids);
    if (nivelDo(linha.assunto) === 'pin') exigirPresidente(u);
    const { loja } = linha;
    const envios = await lerEnviosDaLoja(this.db, u.tenantId, loja.id);
    const lidos = await this.pessoa.deNovo(u, linha);
    const indo = lidos.map((a) => [a, andamentoDoAchado(a, envios)] as const).filter(([, x]) => x?.como === 'indo');
    const chegou = await Promise.all(indo.map(([a]) => this.chegou(u.tenantId, loja.id, a as Vivo, agora)));
    if (indo.length && !chegou.some(Boolean)) return { resultado: { como: 'indo', frase: indo[0][1]!.frase, acompanhar: ids } satisfies Resultado, quadro: null };

    // O preço que saiu daqui: antes de dizer que está certo, o cardápio de lá é lido de novo.
    const [um] = lidos;
    const saiu = um.assunto === 'preco' ? envioDo(um, envios) : null;
    if (saiu?.foi) {
      const app = um.aplicativo as AppDeEntrega;
      const { lidoEm } = (await this.conferencia.itensGuardados(u.tenantId, loja.id, false))[app];
      if (!lidoEm || Date.parse(lidoEm) <= Date.parse(saiu.em)) await this.leitura.lerCardapio(u.tenantId, loja.id, app).catch(() => undefined);
    }
    const r = await this.respostas.de(u, unidade, linha, agora);
    return r.resultado.como === 'indo' ? { ...r, quadro: null } : r;
  }
  /** Há o que ver de novo? A fila do iFood e da 99 responde por ela mesma, e por isso aqui é sempre "não". */
  private async chegou(tenantId: string, lojaId: string, a: Vivo, agora: Date): Promise<boolean> {
    if (a.acao === 'abrir') {
      const app = a.aplicativo as AppDeEntrega;
      const { lidoEm, tentadoEm } = (await lerLeituras(this.db, tenantId, [lojaId]))(lojaId).de(app, 'loja');
      const ultima = Math.max(lidoEm ? Date.parse(lidoEm) : 0, tentadoEm ? Date.parse(tentadoEm) : 0);
      if (agora.getTime() - ultima < LE_DE_NOVO_MS) return false;
      return (await this.leitura.lerLoja(tenantId, lojaId, app, agora))?.situacao === 'aberta';
    }
    if (a.aplicativo !== 'regemboard' || !a.acaoEm) return false;
    const leuEm = await lerUso(this.db, tenantId, lojaId, 'regemboard');
    return !!leuEm && leuEm > a.acaoEm;
  }

  // ─── Abrir a loja ──────────────────────────────────────────────────────────

  private async abrir(tenantId: string, loja: Loja, a: Vivo, agora: Date): Promise<{ recusas: Map<string, string> }> {
    const app = a.aplicativo as AppDeEntrega;
    const motivo = app === 'ifood' ? await this.abrirNoIfood(tenantId, loja.id, agora) : await this.abrirNa99(tenantId, loja.id);
    // A loja se lê de novo mesmo com a recusa: alguém pode ter aberto por lá enquanto isso.
    await this.leitura.lerLoja(tenantId, loja.id, app, agora);
    return { recusas: new Map(motivo ? [[a.id, motivo]] : []) };
  }
  /** Tira de lá as pausas que estão valendo. Nulo: pedido. */
  private async abrirNoIfood(tenantId: string, lojaId: string, agora: Date): Promise<string | null> {
    const s = (await this.orzuni.situacaoAgora(tenantId, lojaId)) as { painel: any; pausas: any[] | null } | null;
    if (!s || !Array.isArray(s.pausas)) return 'O iFood não respondeu agora. Tente de novo em instantes.';
    if (s.painel?.status?.aberta === true) return null;
    const vale = (p: any): boolean => {
      const [inicio, fim] = [instanteDoCanal(p?.inicio)?.getTime(), instanteDoCanal(p?.fim)?.getTime()];
      return p?.id != null && inicio !== undefined && fim !== undefined && inicio <= agora.getTime() && fim > agora.getTime();
    };
    const pausas = s.pausas.filter(vale);
    if (!pausas.length) return 'O iFood não tem pausa para tirar. Confira se o programa do iFood está aberto no computador da loja.';
    for (const p of pausas) {
      const r = await this.orzuni.remover(tenantId, lojaId, String(p.id));
      if (!r.ok) return r.repetir ? 'O iFood não respondeu agora. Tente de novo em instantes.' : r.erro;
    }
    return null;
  }
  private async abrirNa99(tenantId: string, lojaId: string): Promise<string | null> {
    const ig = await this.food99.integracaoDoTenant(tenantId);
    if (!ig || (ig.unidadeId && ig.unidadeId !== lojaId)) return 'A 99 não está ligada nesta loja.';
    const r = await this.food99.situacaoDaLoja(tenantId, { reabrir: true }, { unidadeId: ig.unidadeId ?? null });
    if (r.ok) return null;
    if (r.errno === ERRNO_FORA_DO_HORARIO_DA_99) return 'Pelo horário da 99, a loja está fechada agora. Confira o horário no aplicativo dela.';
    const { repetir, erro } = recusaDa99(r.errno, r.errmsg);
    return repetir ? 'A 99 não respondeu agora. Tente de novo em instantes.' : erro;
  }

  // ─── O produto ─────────────────────────────────────────────────────────────

  private async noProduto(u: AuthUser, loja: Loja, meus: readonly Vivo[], desde: string): Promise<{ recusas: Map<string, string>; doTotem: string | null }> {
    const religa = meus[0].assunto === 'voltou';
    let doTotem: string | null = null;
    for (const a of meus) {
      const produtoId = a.produtoId!;
      const jaEsta = religa ? !(await this.pausadoAMao(u.tenantId, produtoId, a.aplicativo)) : a.aplicativo === 'regemboard' || (await this.filaPausaria(u.tenantId, loja.id, a.aplicativo as AppDeEntrega, produtoId));
      const mudou = jaEsta ? false : (await this.produto.pausaDoCanal(u.tenantId, produtoId, a.aplicativo, !religa, atorDe(u), loja.id)).mudou;
      if (a.aplicativo === 'gogem') {
        const p = await this.publicar.publicarNoTotem(u.tenantId, loja.id);
        if (!p.publicado) doTotem = p.frase;
      } else if (a.aplicativo === 'regemboard')
        await this.db.execute(sql`insert into integracao_retrato_mudanca (tenant_id, unidade_id, recurso) values (${u.tenantId}::uuid, ${loja.id}::uuid, 'disponibilidade')`);
      // O cadastro já estava como devia, e só o aplicativo ficou para trás: a fila leva de novo.
      else if (!mudou) await this.db.execute(sql`select ${sql.raw(a.aplicativo === 'ifood' ? 'orzuni_marcar' : 'food99_marcar')}(${u.tenantId}::uuid, ${loja.id}::uuid, 'status_item', ${produtoId}::uuid)`);
    }
    return { recusas: await this.respostas.semFila(u.tenantId, loja.id, meus, desde), doTotem };
  }

  private async pausadoAMao(tenantId: string, produtoId: string, canal: string): Promise<boolean> {
    const [p] = linhas(await this.db.execute(sql`select jsonb_exists(coalesce(canais_pausados, '[]'::jsonb), ${canal}) as sim from produto where id = ${produtoId}::uuid and tenant_id = ${tenantId}::uuid`));
    return p?.sim === true;
  }
  /**
   * O que a fila leria deste produto agora já é "pausado"? Ela lê a pausa por canal e a do estoque desta loja; na 99 ligada à empresa, sem
   * dizer a loja, só a de todas. O combo que leva um prato tirado de venda não tem pausa dele: o canal é que precisa ser pausado.
   */
  private async filaPausaria(tenantId: string, lojaId: string, app: AppDeEntrega, produtoId: string): Promise<boolean> {
    const daLoja = sql`exists (select 1 from produto_pausa_estoque pe where pe.produto_id = p.id and pe.tenant_id = p.tenant_id and pe.unidade_id = ${lojaId}::uuid and pe.pausado and pe.deleted_at is null)`;
    const na99 = sql`case when exists (select 1 from integracao i where i.tenant_id = p.tenant_id and i.canal = '99food' and i.ativo and i.unidade_id = ${lojaId}::uuid) then ${daLoja} else ${sqlForaDeVenda('p', null)} end`;
    const [p] = linhas(
      await this.db.execute(sql`
        select (jsonb_exists(coalesce(p.canais_pausados, '[]'::jsonb), ${app}) or coalesce(p.pausado_estoque, false) or ${app === 'ifood' ? daLoja : na99}) as sim
          from produto p where p.id = ${produtoId}::uuid and p.tenant_id = ${tenantId}::uuid`),
    );
    return p?.sim === true;
  }
}

function acaoDe(a: Pick<Vivo, 'assunto' | 'aplicativo'>): Acao {
  if (a.assunto === 'loja_fechada') return 'abrir';
  if (a.assunto === 'voltou') return 'religar';
  return a.aplicativo === 'regemboard' ? 'tirar_da_tv' : 'pausar';
}
