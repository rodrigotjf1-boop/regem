import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { sqlTemOSinal } from '../../common/passou-mal';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ehExposto, pontasDoMes, relogioDaLoja, vezesForaDaFaixa } from '../cozinha/cozinha-contas';
import { lerRetrato, type RetratoDaCozinha } from '../cozinha/cozinha-dados';
import { type CozinhaMudou, EVENTO_DA_COZINHA, EVENTO_DA_MEDIDA } from '../cozinha/cozinha.comum';
import type { PrazoNaTela } from '../etiqueta-validade/prazos-da-etiqueta.service';
import { ProdutoService } from '../produto/produto.service';
import { instante, linhas, listaPg, oErro, ufDaLoja, ufsDasLojas, type LojaDaCozinha } from './alimentos.comum';
import { AlimentosMisterService } from './alimentos-mister.service';
import type { TudoDoCaso } from './caso-tela';
import { oQueFalta, regraDoEstado, type LinhaDoQueFalta, type RegraDoEstado } from './equipe-contas';
import { lerEquipeDaLoja } from './equipe.leitura';
import { LidosPorVolta, type Lidos } from './lidos-por-volta';
import { OQueFaltaService } from './o-que-falta.service';
import { lerPias } from './pias.leitura';
import { lerProcedimentos, paraAssinar } from './procedimentos.leitura';
import { lerRecolhidosDaLoja, type RecolhidoLido } from './recolhidos.leitura';

const MINUTO = 60_000;
const DIA_MS = 24 * 60 * MINUTO;
/** Quanto para trás se lê das medidas: a mesma janela do pedido no KDS. */
const JANELA_DAS_MEDIDAS_MS = 8 * DIA_MS;
/** Depois disso o aviso do caso sai da lista; o caso continua em Atendimento. */
const DIAS_DO_CASO = 30;
const PRATOS_NO_MAXIMO = 300;

export interface LojaQueAvisa extends LojaDaCozinha {
  tenantId: string;
  /** As medidas da cozinha estão ligadas nela. */
  mede: boolean;
}
export interface EmpresaQueAvisa {
  id: string;
  /** Pelo nome. */
  lojas: LojaQueAvisa[];
}
export interface RecolhidosParaAvisar {
  recolhidos: RecolhidoLido[];
  /** Quem responde pela cozinha da loja. Nulo: ninguém foi escolhido, ou a pessoa saiu. */
  quemConfere: { id: string; nome: string } | null;
}
export interface CasoParaAvisar {
  tenantId: string;
  t: TudoDoCaso;
  /** Quem o Atendimento já chamou, e quem está com o caso. */
  jaSabe: string[];
}
export interface RegraParaAvisar {
  uf: string | null;
  regra: RegraDoEstado | null;
  /** Só quantos: os nomes ficam na tela. */
  falta: Pick<LinhaDoQueFalta, 'chave' | 'titulo'>[];
  comRascunho: number;
}
/** Os prazos que pedem atenção, na loja cuja regra vale para eles. */
export type EtiquetasParaAvisar = { loja: LojaDaCozinha; prazos: PrazoNaTela[] } | null;
export type PratosParaAvisar = { id: string; nome: string; falta: string | null }[];

export interface Volta {
  agora: number;
  /** A volta de todas as empresas; falso, só das pedidas. */
  todas: boolean;
}

/**
 * O QUE O MISTER PRECISA LER PARA AVISAR (fase S5): as medidas, os recolhidos, os casos do "passei mal", a regra nova do estado e o cadastro. A
 * volta dos avisos é de minuto em minuto, para todas as empresas: cada assunto tem o seu ritmo e só relê o que mudou (`LidosPorVolta`). O que
 * não deu para ler sai em `naoLidos`, e o aviso dele fica como estava.
 *
 * O que cada aviso diz e quando sai é do Mister (`modules/mister/mister-cozinha-avisos-*.ts`): aqui só se lê, pelas mesmas leituras das telas.
 */
@Injectable()
export class AlimentosParaAvisarService {
  private readonly log = new Logger('SegurancaDosAlimentos');
  private readonly retratos = new LidosPorVolta<RetratoDaCozinha>({ valeMs: 5 * MINUTO, porVolta: 30 });
  private readonly daAnvisa = new LidosPorVolta<RecolhidosParaAvisar>({ valeMs: 15 * MINUTO, porVolta: 20 });
  private readonly dosCasos = new LidosPorVolta<TudoDoCaso>({ valeMs: 15 * MINUTO, porVolta: 20 });
  private readonly dasRegras = new LidosPorVolta<RegraParaAvisar>({ valeMs: 60 * MINUTO, porVolta: 10 });
  private readonly dasEtiquetas = new LidosPorVolta<EtiquetasParaAvisar>({ valeMs: 60 * MINUTO, porVolta: 10 });
  private readonly dosPratos = new LidosPorVolta<PratosParaAvisar>({ valeMs: 60 * MINUTO, porVolta: 10 });
  /** Com um aviso aberto, relê antes: quem resolveu na tela vê o aviso fechar. */
  private static readonly COM_AVISO_MS = 15 * MINUTO;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly alimentos: AlimentosMisterService,
    private readonly falta: OQueFaltaService,
    private readonly produtos: ProdutoService,
  ) {}

  /** As empresas no ar com alguém ligado ao Mister, e as lojas delas. As outras não têm a quem avisar: nada delas é lido. */
  async empresas(soEmpresas?: readonly string[]): Promise<EmpresaQueAvisa[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select e.id::text as empresa, u.id::text as id, u.nome, u.timezone as fuso, coalesce(c.ligada, false) as mede
          from empresa e
          left join unidade u on u.tenant_id = e.id and u.deleted_at is null
          left join cozinha_config c on c.tenant_id = e.id and c.unidade_id = u.id
         where e.deleted_at is null
           and exists (select 1 from mister_vinculo g where g.tenant_id = e.id and g.ligado_em is not null and g.telefone is not null)
           ${soEmpresas ? sql`and e.id = any(${listaPg(soEmpresas)}::uuid[])` : sql``}
         order by e.id, lower(u.nome), u.id`),
    );
    const todas = new Map<string, EmpresaQueAvisa>();
    for (const l of lidas) {
      const e = todas.get(l.empresa) ?? { id: String(l.empresa), lojas: [] };
      if (l.id) e.lojas.push({ tenantId: e.id, id: String(l.id), nome: String(l.nome ?? ''), fuso: l.fuso ?? null, mede: l.mede === true });
      todas.set(e.id, e);
    }
    return [...todas.values()];
  }

  // ─── As medidas ────────────────────────────────────────────────────────────

  /** A medida que acabou de entrar por aqui. A que vem do servidor da loja não avisa: ela espera os cinco minutos do retrato. */
  @OnEvent(EVENTO_DA_MEDIDA)
  aoMedir({ unidadeId }: CozinhaMudou): void {
    this.retratos.esquecer(unidadeId);
  }
  @OnEvent(EVENTO_DA_COZINHA)
  aoMudarACozinha({ unidadeId }: CozinhaMudou): void {
    this.retratos.esquecer(unidadeId);
  }

  /** O retrato de cada loja que mede, com o relógio de agora: a hora de medir chega sem ninguém gravar nada. */
  async cozinhas(lojas: readonly LojaQueAvisa[], v: Volta): Promise<Lidos<RetratoDaCozinha>> {
    const daqui = porId(lojas.filter((l) => l.mede));
    const r = await this.retratos.volta({
      ...v, itens: [...daqui.values()].map((l) => ({ chave: l.id, marca: `${l.nome}|${l.fuso}` })), falhou: this.naoLi('as medidas'),
      ler: (id) => lerRetrato(this.db, daqui.get(id)!.tenantId, daqui.get(id)!, v.agora, { de: v.agora - JANELA_DAS_MEDIDAS_MS, ate: v.agora + 1, comAsUltimas: true }),
    });
    for (const [id, x] of r.lidos) r.lidos.set(id, { ...x, agora: v.agora, hoje: x.relogio.dia(v.agora) });
    return r;
  }

  /** Quantas vezes cada um destes equipamentos saiu da faixa neste mês: a mesma conta da gaveta dele. */
  async vezesNoMes(loja: LojaQueAvisa, equipamentos: readonly string[], agora: number): Promise<Map<string, number>> {
    const r = await lerRetrato(this.db, loja.tenantId, loja, agora);
    const { de } = pontasDoMes(r.hoje.slice(0, 7), r.relogio);
    return new Map(
      r.equipamentos.filter((e) => equipamentos.includes(e.id))
        .map((e) => [e.id, vezesForaDaFaixa(e.medidas, ehExposto(e.tipo), r.relogio).filter((x) => x.medidas[x.medidas.length - 1].em >= de).length]),
    );
  }

  // ─── Os recolhidos ─────────────────────────────────────────────────────────

  /** Só as lojas que compraram algum produto da lista. */
  async recolhidos(lojas: readonly LojaQueAvisa[], v: Volta): Promise<Lidos<RecolhidosParaAvisar>> {
    if (!lojas.length) return nada();
    const daqui = porId(lojas);
    const marcas = linhas(
      await this.db.execute(sql`
        select r.unidade_id::text as loja,
               md5(string_agg(concat_ws(':', r.id, r.publicado_em, r.marca, r.medida,
                                        (select max(c.ordem) from alimentos_lote c where c.recolhido_id = r.id and c.tenant_id = r.tenant_id)), ',' order by r.id)) as marca
          from alimentos_recolhido r
         where r.tenant_id = any(${listaPg([...new Set(lojas.map((l) => l.tenantId))])}::uuid[]) and r.unidade_id = any(${listaPg([...daqui.keys()])}::uuid[])
         group by r.unidade_id`),
    );
    return this.daAnvisa.volta({
      ...v, itens: marcas.map((m) => ({ chave: String(m.loja), marca: String(m.marca) })), falhou: this.naoLi('os recolhidos'),
      ler: async (id) => {
        const loja = daqui.get(id)!;
        const { recolhidos } = await lerRecolhidosDaLoja(this.db, loja.tenantId, loja, v.agora);
        const quem = recolhidos.length ? (await this.alimentos.quemRecebeTarefa(loja.tenantId, loja, v.agora)).find((p) => p.responde) : undefined;
        return { recolhidos, quemConfere: quem ? { id: quem.id, nome: quem.nome } : null };
      },
    });
  }

  // ─── Os casos ──────────────────────────────────────────────────────────────

  /** Os casos do "passei mal" abertos. Relê quando alguém escreve, anota, é chamado ou tira um prato de venda. */
  async casos(empresas: readonly string[], v: Volta): Promise<{ lidos: CasoParaAvisar[]; naoLidos: string[] }> {
    if (!empresas.length) return { lidos: [], naoLidos: [] };
    const abertos = linhas(
      await this.db.execute(sql`
        select c.tenant_id::text as empresa, c.id::text as id,
               array(select a.colaborador_id::text from aviso_gestor_whatsapp a where a.tenant_id = c.tenant_id and a.chamado_id = c.id and a.enviado_em is not null
                     union select c.responsavel_id::text where c.responsavel_id is not null
                     order by 1) as sabe,
               md5(concat_ws('|', c.unidade_id, c.pedido_id, c.pedido_numero, c.telefone, c.sinais, c.detalhe -> 'robo',
                 (select string_agg(a.colaborador_id::text, ',' order by a.colaborador_id) from aviso_gestor_whatsapp a
                   where a.tenant_id = c.tenant_id and a.chamado_id = c.id and a.enviado_em is not null),
                 (select string_agg(concat_ws(':', p.id, p.desfeito_em is null), ',' order by p.id) from alimentos_caso_passo p where p.tenant_id = c.tenant_id and p.chamado_id = c.id),
                 (select concat_ws(':', count(*), max(o.criado_em)) from atendimento_chamado o
                   where o.tenant_id = c.tenant_id and ${sqlTemOSinal(sql`o.sinais`)} and o.criado_em >= c.criado_em - interval '10 days' and o.criado_em <= c.criado_em + interval '10 days'),
                 (select concat_ws(':', count(*), count(f.voltou_em)) from alimentos_fora_de_venda f where f.tenant_id = c.tenant_id))) as marca
          from atendimento_chamado c
         where c.tenant_id = any(${listaPg(empresas)}::uuid[]) and c.status = 'aberto' and ${sqlTemOSinal(sql`c.sinais`)}
           and c.criado_em > ${instante(v.agora - DIAS_DO_CASO * DIA_MS)}
         order by c.criado_em desc, c.id`),
    );
    const daqui = new Map(abertos.map((c) => [String(c.id), { empresa: String(c.empresa), sabe: (c.sabe ?? []) as string[] }]));
    const { lidos, naoLidos } = await this.dosCasos.volta({
      ...v, itens: abertos.map((c) => ({ chave: String(c.id), marca: String(c.marca) })), falhou: this.naoLi('o caso'),
      ler: (id) => this.alimentos.casos.paraAvisar(daqui.get(id)!.empresa, id, v.agora),
    });
    return { lidos: [...lidos].map(([id, t]) => ({ tenantId: daqui.get(id)!.empresa, t: { ...t, agora: v.agora }, jaSabe: daqui.get(id)!.sabe })), naoLidos };
  }

  // ─── A regra nova do estado ────────────────────────────────────────────────

  /** O que falta em cada loja para a regra do estado dela. `comAviso`: as lojas que têm um aberto. */
  regras(lojas: readonly LojaQueAvisa[], comAviso: ReadonlySet<string>, v: Volta): Promise<Lidos<RegraParaAvisar>> {
    const daqui = porId(lojas);
    return this.dasRegras.volta({
      ...v, falhou: this.naoLi('o que falta para a regra do estado'),
      // O dia entra na marca: os exames e os cursos vencem com ele.
      itens: lojas.map((l) => ({ chave: l.id, marca: `${l.nome}|${l.fuso}|${relogioDaLoja(l.fuso).dia(v.agora)}`, valeMs: comAviso.has(l.id) ? AlimentosParaAvisarService.COM_AVISO_MS : undefined })),
      ler: async (id) => {
        const loja = daqui.get(id)!;
        const uf = await ufDaLoja(this.db, loja.tenantId, loja.id);
        if (!regraDoEstado(uf, relogioDaLoja(loja.fuso).dia(v.agora))) return { uf, regra: null, falta: [], comRascunho: 0 };
        const quando = new Date(v.agora);
        const e = await lerEquipeDaLoja(this.db, { tenantId: loja.tenantId, presidente: true }, loja, quando);
        const procedimentos = await lerProcedimentos(this.db, loja.tenantId, e, quando);
        const tem = await this.falta.ler(loja.tenantId, e, procedimentos, await lerPias(this.db, loja.tenantId, loja.id));
        // Na tela, a parte que não se leu vira a linha que diz isso; aqui, contaria como coisa que falta.
        if (tem.pratosSemAviso === null || tem.etiquetasAcima === null) throw new Error('uma das partes não foi lida');
        return { uf: e.uf, regra: regraDoEstado(e.uf, e.hoje), falta: oQueFalta(tem).map(({ chave, titulo }) => ({ chave, titulo })), comRascunho: paraAssinar(procedimentos).comRascunho };
      },
    });
  }

  // ─── O cadastro ────────────────────────────────────────────────────────────

  /** Os prazos da etiqueta que passam da regra. O cadastro é da empresa; a regra, a da primeira loja em que algum passa. */
  etiquetas(empresas: readonly EmpresaQueAvisa[], comAviso: ReadonlySet<string>, v: Volta): Promise<Lidos<EtiquetasParaAvisar>> {
    return this.doCadastro(this.dasEtiquetas, 'os prazos das etiquetas', empresas, comAviso, v, async (e) => {
      const ufs = await ufsDasLojas(this.db, e.id, e.lojas.map((l) => l.id));
      // As lojas do mesmo estado têm a mesma regra: uma leitura por estado.
      for (const loja of e.lojas.filter((_, n) => ufs.indexOf(ufs[n]) === n)) {
        const prazos = (await this.alimentos.prazos.ler(e.id, loja.id)).prazos.filter((p) => p.pedeAtencao);
        if (prazos.length) return { loja, prazos };
      }
      return null;
    });
  }

  /** Os pratos que esperam alguém informar, na ordem do cardápio: só da empresa que já começou, ou que tem uma regra do estado. */
  pratos(empresas: readonly EmpresaQueAvisa[], comAviso: ReadonlySet<string>, v: Volta): Promise<Lidos<PratosParaAvisar>> {
    return this.doCadastro(this.dosPratos, 'os avisos dos pratos', empresas, comAviso, v, async (e) => {
      const { produtos } = await this.produtos.alergenosDoCardapio(e.id, null);
      if (!produtos.some((p) => p.aviso !== 'sem')) {
        const ufs = await ufsDasLojas(this.db, e.id, e.lojas.map((l) => l.id));
        if (!e.lojas.some((l, n) => regraDoEstado(ufs[n], relogioDaLoja(l.fuso).dia(v.agora)))) return [];
      }
      return produtos.filter((p) => p.aviso !== 'ok').slice(0, PRATOS_NO_MAXIMO).map((p) => ({ id: String(p.id), nome: String(p.nome ?? ''), falta: p.falta ?? null }));
    });
  }

  private doCadastro<T>(memoria: LidosPorVolta<T>, oQue: string, empresas: readonly EmpresaQueAvisa[], comAviso: ReadonlySet<string>, v: Volta, ler: (e: EmpresaQueAvisa) => Promise<T>): Promise<Lidos<T>> {
    const daqui = porId(empresas);
    return memoria.volta({
      ...v, falhou: this.naoLi(oQue), ler: (id) => ler(daqui.get(id)!),
      itens: empresas.map((e) => ({ chave: e.id, marca: e.lojas.map((l) => l.id).join(), valeMs: comAviso.has(e.id) ? AlimentosParaAvisarService.COM_AVISO_MS : undefined })),
    });
  }

  private naoLi = (oQue: string) => (chave: string, erro: unknown): void => this.log.warn(`Avisos do Mister: ${oQue} (${chave}) não foi lido, tento de novo daqui a pouco: ${oErro(erro)}`);
}

const porId = <T extends { id: string }>(itens: readonly T[]): Map<string, T> => new Map(itens.map((i) => [i.id, i]));
const nada = <T>(): Lidos<T> => ({ lidos: new Map(), naoLidos: [] });
