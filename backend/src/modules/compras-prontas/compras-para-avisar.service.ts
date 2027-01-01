import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { notasSefazDisponivel } from '../notas-compra/notas-compra.regras';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { lerAjuste } from './compras-ajustes.service';
import { agoraNaLoja, linhas, listaPg, semOsDados, semTabela, sqlInstante, type Loja } from './compras-prontas.comum';
import {
  DIAS_DA_ENTREGA, DIAS_DO_PRECO, FIM_DA_MADRUGADA, respostaDele, type CobrancaPronta, type ComprasParaAvisar, type CreditoQueNaoVeio, type EntregaQueAtrasa,
  type LicencaQueVence, type Lidos, type MensagemMandada, type PedidoParaMandar, type PrecoQueMudou,
} from './compras-para-avisar';
import { DiferencasService, type Achada } from './entregas/diferencas.service';
import { oFato, tituloDaDiferenca } from './entregas/diferenca.textos';
import { oQueHouve } from './entregas/diferencas.telas';
import { atrasadas, DIAS_PARA_PEDIR, mediaDoAtraso, umaHoraAntes } from './entregas/fornecedor';
import { FornecedoresDasComprasService } from './entregas/fornecedores.service';
import { daCobranca } from './entregas/mensagens-da-entrega';
import { lerCanais, lerVias } from './envio/canais';
import { lerDoEnvio } from './envio/do-envio.leitura';
import { porOndeVai, situacaoDoEnvio } from './envio/envio';
import { lerQuemRecebe, type Resposta } from './envio/envio.banco';
import type { Acao } from './envio/envio.telas';
import { oQueImpede, type Impede } from './envio/envio.textos';
import { mensagemDoPedido } from './envio/mensagens';
import { MemoriaPorEmpresa } from './memoria-por-empresa';
import { oQueVai } from './pedido-que-vai';
import { passouDaHora } from './pedidos-prontos';
import { eventosPorExtenso } from './pedidos-prontos.telas';
import { PrecosService } from './precos.service';
import { emLista } from './quanto-pedir.textos';
import { lerRascunhos } from './rascunhos.banco';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE AS COMPRAS TÊM A AVISAR: a leitura de todas as empresas, para a rotina de avisos do Mister, de minuto em minuto. Não conhece o Mister
// (ERR-625): devolve os fatos, com as contas e as frases que as telas mostram, e é ele quem escreve a mensagem e escolhe a quem vai.
//
//  • Uma leitura por assunto, cada uma com o seu erro. O que não se leu volta nulo (ou com a empresa em `naoLidas`), e ninguém conclui nada disso.
//  • Uma consulta barata de todas as empresas diz em qual há o que ler; só nessas a conta da tela roda, e fica na memória até algo mudar.
//  • Os itens levam valor e o texto do fornecedor. Quem os entrega confere, a cada pessoa, o que ela pode ver.

const MINUTO = 60_000;
/** O pedido e a diferença se releem quando mudam, e a cada 10 minutos: o teto do dia e o cadastro também mudam a resposta. */
const VALE = 10 * MINUTO;
/** O preço e o atraso são contas maiores, e só mudam com outra entrega. */
const VALE_UMA_HORA = 60 * MINUTO;

const PRECOS_POR_LOJA = 6;
/** Quando se olha: o preço e a véspera da entrega são contas caras, e fora destas horas ninguém as recebe. */
const HORA_DO_PRECO = { de: '08:00', ate: '21:00' };
const HORA_DA_VESPERA = { de: '17:00', ate: '21:00' };
const HORA_DA_LICENCA = { de: '09:00', ate: '18:00' };
/** Da que venceu se avisa até tantos dias depois: a mais velha fica na tela. */
const DIAS_DEPOIS_DE_VENCER = 7;
/** O pedido de entrega para amanhã foi feito há até tantos dias. */
const DIAS_DO_PEDIDO = 15;
/** O pedido de outra hora já saiu há menos do que isto: não se pede de novo. */
const DIAS_DO_RECADO = 14;
/** Quem não respondeu entra até dois dias depois do prazo; o que ele respondeu, no dia em que respondeu. */
const DIAS_SEM_RESPOSTA = 2;
const HORAS_DA_RESPOSTA = 24;
/** A resposta entra até 7 dias depois da mensagem, e a conversa segue por mais um. */
const DIAS_DO_ENVIO = 9;

const naHora = (loja: Loja, agora: Date, h: { de: string; ate: string }): boolean => {
  const { hora } = agoraNaLoja(loja.fuso, agora);
  return hora >= h.de && hora < h.ate;
};
/** A mesma marca para o mesmo conjunto, seja qual for a ordem em que o banco o devolveu. */
const marcaDe = (partes: readonly string[]): string => [...partes].sort().join(',');
const marcas = <T>(dela: ReadonlyMap<string, readonly T[]>, de: (x: T) => string): Map<string, string> => new Map([...dela].map(([t, xs]) => [t, marcaDe(xs.map(de))]));
function porEmpresa<T>(lidas: readonly T[], tenantDe: (x: T) => string): Map<string, T[]> {
  const mapa = new Map<string, T[]>();
  for (const x of lidas) mapa.set(tenantDe(x), [...(mapa.get(tenantDe(x)) ?? []), x]);
  return mapa;
}

type Volta = { lojas: Map<string, Loja[]>; agora: Date; todas: boolean };
/** Por empresa, as lojas em que chegou mercadoria, com a marca do que mudou por último em cada uma. */
type Chegou = Map<string, Map<string, string>>;
type DasDiferencas = { cobrancas: CobrancaPronta[]; creditos: CreditoQueNaoVeio[] };

/** As cobranças prontas, com as diferenças de cada uma juntas, e as promessas que não vieram. */
function separar(tenantId: string, achadas: readonly Achada[]): DasDiferencas {
  const cobrancas = new Map<string, CobrancaPronta>();
  const creditos: CreditoQueNaoVeio[] = [];
  for (const { v, loja } of achadas) {
    if (!v.fornecedor) continue;
    const quem = { tenantId, loja, fornecedor: v.fornecedor.nome, contato: v.fornecedor.contato };
    if (v.situacao === 'nao_veio' && v.entregouDepois)
      creditos.push({
        ...quem, id: v.id, versao: v.versao, titulo: tituloDaDiferenca(oQueHouve(v)), produto: v.produto, centavos: v.valorCentavos, entregouDepois: v.entregouDepois,
        rascunho: v.rascunho ? { id: v.rascunho.id, numero: v.rascunho.numero } : null,
      });
    if (v.situacao !== 'cobrar' || !v.rascunho) continue;
    const dela = cobrancas.get(v.rascunho.id) ?? { ...quem, ...v.rascunho, centavos: 0, conferidaEm: '', diferencas: [] };
    dela.centavos += v.valorCentavos ?? 0;
    dela.conferidaEm = dela.conferidaEm > v.conferidaEm ? dela.conferidaEm : v.conferidaEm;
    dela.diferencas.push({ id: v.id, versao: v.versao, oQue: oFato(daCobranca(v)), conferiu: v.conferiu, conferidaEm: v.conferidaEm, comFoto: !!v.fotoRef });
    cobrancas.set(v.rascunho.id, dela);
  }
  return { cobrancas: [...cobrancas.values()], creditos };
}

@Injectable()
export class ComprasParaAvisarService {
  private readonly log = new Logger('ComprasParaAvisar');
  private readonly dosPedidos = new MemoriaPorEmpresa<PedidoParaMandar[]>(VALE);
  private readonly dasDiferencas = new MemoriaPorEmpresa<DasDiferencas>(VALE);
  private readonly dosPrecos = new MemoriaPorEmpresa<PrecoQueMudou[]>(VALE_UMA_HORA);
  private readonly dosAtrasos = new MemoriaPorEmpresa<EntregaQueAtrasa[]>(VALE_UMA_HORA);
  private readonly dasLicencas = new MemoriaPorEmpresa<LicencaQueVence[]>(VALE_UMA_HORA);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly precos: PrecosService,
    private readonly diferencas: DiferencasService,
    private readonly fornecedores: FornecedoresDasComprasService,
  ) {}

  /**
   * `empresas` nulo: todas. Nulo: as compras prontas estão desligadas, e não há nada a dizer. `mudou`: por empresa, algo que quem chama viu mudar
   * com uma nota (o custo de um prato); quando muda, os preços dela são lidos de novo já nesta volta.
   */
  async ler(empresas: readonly string[] | null, agora = new Date(), mudou: ReadonlyMap<string, string> = new Map()): Promise<ComprasParaAvisar | null> {
    if (!comprasProntasLigada()) return null;
    const lojas = await this.lojas(empresas);
    const o = { lojas, agora, todas: !empresas };
    const chegou = await this.semParar('o que chegou', () => this.oQueChegou(lojas, agora));
    const diferencas = chegou && (await this.semParar('o que veio diferente', () => this.lerDiferencas(chegou, o)));
    return {
      pedidos: await this.semParar('os pedidos prontos', () => this.lerPedidos(o)),
      precos: chegou && (await this.semParar('os preços', () => this.lerPrecos(chegou, o, mudou))),
      cobrancas: diferencas && { itens: diferencas.itens.flatMap((d) => d.cobrancas), naoLidas: diferencas.naoLidas },
      creditos: diferencas && { itens: diferencas.itens.flatMap((d) => d.creditos), naoLidas: diferencas.naoLidas },
      mandadas: await this.semParar('as mensagens mandadas', () => this.lerMandadas(o)),
      atrasos: await this.semParar('as entregas de amanhã', () => this.lerAtrasos(o)),
      licencas: await this.semParar('as licenças dos fornecedores', () => this.lerLicencas(o)),
    };
  }

  private async semParar<T>(oQue: string, ler: () => Promise<T>): Promise<T | null> {
    try {
      return await ler();
    } catch (e) {
      this.falhou(oQue)(e);
      return null;
    }
  }
  private falhou(oQue: string): (e: unknown) => void {
    return (e) => {
      if (!semTabela(e)) this.log.warn(`Avisos: não deu para ler ${oQue}: ${semOsDados(e)}`);
    };
  }

  /** As lojas vivas de cada empresa viva. */
  private async lojas(empresas: readonly string[] | null): Promise<Map<string, Loja[]>> {
    const lidas = linhas(
      await this.db.execute(sql`
        select u.tenant_id::text as tenant, u.id::text as id, u.nome, u.timezone as fuso
          from unidade u join empresa e on e.id = u.tenant_id and e.deleted_at is null
         where u.deleted_at is null ${empresas ? sql`and u.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
         order by u.nome, u.id`),
    );
    return new Map(
      [...porEmpresa(lidas, (l: any) => String(l.tenant))].map(([t, dela]) => [
        t, dela.map((l: any) => ({ id: String(l.id), nome: String(l.nome ?? ''), fuso: l.fuso ?? null, sozinha: dela.length === 1 })),
      ]),
    );
  }

  // ─── O pedido que sai hoje ─────────────────────────────────────────────────

  private async lerPedidos({ lojas, agora, todas }: Volta): Promise<Lidos<PedidoParaMandar>> {
    const lidos = linhas(
      await this.db.execute(sql`
        select r.tenant_id::text as tenant, r.unidade_id::text as loja, r.id::text as id, r.versao, to_char(r.limite_dia, 'YYYY-MM-DD') as limite_dia,
               to_char(r.limite_hora, 'HH24:MI') as limite_hora, r.pediu_em is not null as pediu
          from compra_rascunho r left join compra_ajuste a on a.tenant_id = r.tenant_id
         where r.tipo = 'pedido' and r.situacao = 'aberto' and coalesce(a.deixar_pronto, true) and r.tenant_id = any(${listaPg([...lojas.keys()])}::uuid[])
           and (r.pediu_em is not null or r.limite_dia between ${agora.toISOString()}::timestamptz::date - 1 and ${agora.toISOString()}::timestamptz::date + 1)
           and not exists (select 1 from compra_envio e where e.rascunho_id = r.id and e.situacao in ('mandando', 'mandado', 'nao_sei'))`),
    );
    const daVez = lidos.filter((r) => {
      const loja = lojas.get(r.tenant)?.find((l) => l.id === r.loja);
      if (!loja) return false;
      const naLoja = agoraNaLoja(loja.fuso, agora);
      const nestaMadrugada = r.limite_dia === somarDias(naLoja.dia, 1) && !!r.limite_hora && r.limite_hora < FIM_DA_MADRUGADA;
      return !passouDaHora({ limiteDia: r.limite_dia, limiteHora: r.limite_hora ?? null }, naLoja) && (r.pediu || r.limite_dia === naLoja.dia || nestaMadrugada);
    });
    const dela = porEmpresa(daVez, (r: any) => String(r.tenant));
    const { lidas, naoLidas } = await this.dosPedidos.ler(marcas(dela, (r: any) => `${r.id}.${r.versao}.${r.pediu}`), {
      agora, todas, falhou: this.falhou('os pedidos prontos de uma empresa'),
      ler: (t) => this.pedidosDela(t, lojas.get(t) as Loja[], new Set((dela.get(t) as any[]).map((r) => String(r.id))), agora),
    });
    return { itens: [...lidas.values()].flat(), naoLidas };
  }

  private async pedidosDela(tenantId: string, lojas: readonly Loja[], ids: ReadonlySet<string>, agora: Date): Promise<PedidoParaMandar[]> {
    const abertos = (await lerRascunhos(this.db, tenantId, lojas)).filter((r) => ids.has(r.id) && !r.preso && oQueVai(r).length > 0);
    if (!abertos.length) return [];
    const daLoja = new Map(lojas.map((l) => [l.id, l]));
    const ajuste = await lerAjuste(this.db, tenantId);
    const recebem = await lerQuemRecebe(this.db, tenantId, abertos.map((r) => r.fornecedorId));
    const doGerente = await lerDoEnvio(this.db, { tenantId, categoria: 'gerente' }, ajuste, abertos, daLoja, agora);
    // Sem pessoa: o que depende de quem manda (o e-mail dela) só se sabe na hora.
    const canais = await lerCanais(this.db, { tenantId, colaboradorId: '' });
    const prontos: PedidoParaMandar[] = [];
    for (const r of abertos) {
      const m = mensagemDoPedido(r, '', []);
      const f = recebem.get(r.fornecedorId);
      const vias = f ? await lerVias(this.db, tenantId, canais, f) : null;
      const { via, impede } = vias ? porOndeVai(ajuste.mandarPor, vias.email, vias.whatsapp) : { via: null, impede: [] as Impede[] };
      const semCanal = !via && !impede.includes('sem_o_seu_email') ? impede.map((i) => oQueImpede(i, false)).join(' ') : '';
      const semMarca = m.semMarca.length ? `Falta escolher a marca de ${emLista(m.semMarca.map((l) => l.nome))}, em Estoque › Pedidos, no pedido pronto.` : '';
      const { acao, porque } = doGerente.get(r.id) as { acao: Acao; porque: string | null };
      prontos.push({
        tenantId, loja: daLoja.get(r.loja.id) as Loja, id: r.id, numero: r.numero, versao: r.versao, fornecedor: r.fornecedor.nome,
        limiteDia: r.limiteDia, limiteHora: r.limiteHora, texto: m.texto, eventos: eventosPorExtenso(oQueVai(r)), centavos: m.valorCentavos ?? 0,
        semPreco: m.semPreco.length, falta: semMarca || semCanal || null, gerente: { acao, porque }, pediu: r.pediu,
      });
    }
    return prontos;
  }

  // ─── O que chegou: a diferença, o crédito e o preço ────────────────────────

  /**
   * Em que lojas chegou mercadoria nestes dias, com a marca do que mudou por último. O carimbo da linha é o do banco, e serve para o índice; o dia
   * do recebimento é o que decide.
   */
  private async oQueChegou(lojas: ReadonlyMap<string, readonly Loja[]>, agora: Date): Promise<Chegou> {
    const desde = sql`${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DA_ENTREGA}::int)`;
    const recente = (carimbo: SQL): SQL => sql`${carimbo} >= least(${desde}, now() - make_interval(days => ${DIAS_DA_ENTREGA}::int))`;
    const lidas = linhas(
      await this.db.execute(sql`
        select emp.id::text as tenant, x.loja::text as loja, max(x.em)::text as em
          from unnest(${listaPg([...lojas.keys()])}::uuid[]) as emp(id)
          cross join lateral (
            select l.unidade_id as loja, l.updated_at as em from compra_lista l
             where l.tenant_id = emp.id and ${recente(sql`l.updated_at`)} and l.status = 'recebida' and l.deleted_at is null and l.recebida_em >= ${desde}
            union all
            select r.unidade_id, r.updated_at from recebimento r
             where r.tenant_id = emp.id and ${recente(sql`r.updated_at`)} and r.status = 'conferido' and r.deleted_at is null and r.conferido_em >= ${desde}
            ${notasSefazDisponivel() ? sql`union all select n.unidade_id, n.updated_at from nota_compra n where n.tenant_id = emp.id and n.emitida_em >= ${desde}` : sql``}
          ) x
         group by emp.id, x.loja`),
    );
    const chegou: Chegou = new Map();
    for (const l of lidas) {
      const dela = lojas.get(l.tenant) as readonly Loja[];
      const loja = l.loja ?? (dela.length === 1 ? dela[0].id : null);
      if (!loja || !dela.some((x) => x.id === loja)) continue;
      const porLoja = chegou.get(l.tenant) ?? new Map<string, string>();
      porLoja.set(loja, marcaDe([porLoja.get(loja) ?? '', String(l.em)]));
      chegou.set(l.tenant, porLoja);
    }
    return chegou;
  }

  /** As empresas com alguma diferença aberta, e as que receberam mercadoria nestes dias: nelas uma pode nascer agora. */
  private async lerDiferencas(chegou: Chegou, { lojas, agora, todas }: Volta): Promise<Lidos<DasDiferencas>> {
    const abertas = linhas(
      await this.db.execute(sql`
        select d.tenant_id::text as tenant, string_agg(d.id::text || '.' || d.versao || '.' || coalesce(d.rascunho_id::text, ''), ',' order by d.id) as marca
          from compra_diferenca d where d.acertada_em is null and d.tenant_id = any(${listaPg([...lojas.keys()])}::uuid[]) group by d.tenant_id`),
    );
    const daVez = new Map<string, string>([...chegou].map(([t, dela]) => [t, marcaDe([...dela.values()])]));
    for (const a of abertas) daVez.set(a.tenant, `${daVez.get(a.tenant) ?? ''}|${a.marca}`);
    const { lidas, naoLidas } = await this.dasDiferencas.ler(daVez, {
      agora, todas, falhou: this.falhou('o que veio diferente de uma empresa'),
      ler: async (t) => separar(t, await this.diferencas.paraAvisar(t, lojas.get(t) as Loja[], agora)),
    });
    return { itens: [...lidas.values()], naoLidas };
  }

  /** Só as lojas em que chegou mercadoria e em que ainda é hora de avisar: fora dela, a empresa fica sem leitura, e o aviso dela como está. */
  private async lerPrecos(chegou: Chegou, { lojas, agora, todas }: Volta, mudou: ReadonlyMap<string, string>): Promise<Lidos<PrecoQueMudou>> {
    const daVez = new Map<string, Loja[]>();
    const foraDaHora: string[] = [];
    for (const [t, porLoja] of chegou) {
      const dela = (lojas.get(t) as Loja[]).filter((l) => porLoja.has(l.id));
      if (dela.some((l) => naHora(l, agora, HORA_DO_PRECO))) daVez.set(t, dela);
      else foraDaHora.push(t);
    }
    const doQueChegou = new Map([...daVez].map(([t, dela]) => [t, `${marcaDe(dela.map((l) => `${l.id}.${chegou.get(t)?.get(l.id)}`))}|${mudou.get(t) ?? ''}`]));
    const { lidas, naoLidas } = await this.dosPrecos.ler(doQueChegou, {
      agora, todas, falhou: this.falhou('os preços de uma empresa'),
      ler: async (tenantId) => {
        const dela: PrecoQueMudou[] = [];
        for (const loja of daVez.get(tenantId) as Loja[])
          for (const p of await this.precos.paraAvisar(tenantId, loja, { dias: DIAS_DO_PRECO, ate: PRECOS_POR_LOJA }, agora)) dela.push({ tenantId, loja, ...p });
        return dela;
      },
    });
    return { itens: [...lidas.values()].flat(), naoLidas: [...naoLidas, ...foraDaHora] };
  }

  // ─── Quem não respondeu, e quem acabou de responder ────────────────────────

  /** `resolvida`: a pessoa já sabe a resposta por outro lado (anotou, recebeu, conversou), e não há o que avisar. */
  private async lerMandadas({ lojas, agora }: Volta): Promise<Lidos<MensagemMandada>> {
    const em = sql`${agora.toISOString()}::timestamptz`;
    const desde = new Date(agora.getTime() - HORAS_DA_RESPOSTA * 60 * MINUTO).toISOString();
    const lidas = linhas(
      await this.db.execute(sql`
        select e.id::text as id, e.tenant_id::text as tenant, e.unidade_id::text as loja, coalesce(r.dados ->> 'recado', r.tipo) as tipo, r.numero, e.canal,
               e.fornecedor_id::text as fornecedor_id, f.nome as fornecedor, f.contato, f.telefone, c.id::text as cotacao_id,
               coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as produto, e.situacao, e.respostas,
               ${sqlInstante(sql`e.reservado_em`)} as reservado_em, ${sqlInstante(sql`e.terminou_em`)} as terminou_em, ${sqlInstante(sql`e.responder_ate`)} as responder_ate,
               ${sqlInstante(sql`e.respondido_em`)} as respondido_em,
               case r.tipo
                 when 'pedido' then r.compra_lista_id is not null and not exists (
                   select 1 from compra_lista l where l.id = r.compra_lista_id and l.tenant_id = r.tenant_id and l.status = 'aberta' and l.deleted_at is null)
                 when 'cotacao' then c.id is null or c.situacao <> 'aberta' or c.vence_em <= ${em}
                   or coalesce((r.dados -> 'proposta' ->> 'em')::timestamptz >= coalesce(e.respondido_em, e.terminou_em), false)
                 when 'cobranca' then not exists (
                   select 1 from compra_diferenca d where d.tenant_id = r.tenant_id and d.cobranca_id = r.id and d.acertada_em is null
                      and coalesce(d.resposta_lida_em < e.terminou_em, true) and coalesce(d.falou_em < e.terminou_em, true))
                 else r.dados ->> 'recado' = 'licenca' and exists (
                   select 1 from compra_licenca k where k.fornecedor_id = e.fornecedor_id and k.tenant_id = e.tenant_id and k.tirada_em is null and k.guardada_em >= e.terminou_em)
               end as resolvida
          from compra_envio e
          join compra_rascunho r on r.id = e.rascunho_id and r.tenant_id = e.tenant_id
          join fornecedor f on f.id = e.fornecedor_id and f.tenant_id = e.tenant_id
          left join compra_cotacao c on c.id = r.cotacao_id and c.tenant_id = r.tenant_id
          left join item_estoque i on i.id = c.item_id and i.tenant_id = c.tenant_id
         where e.situacao = 'mandado' and e.terminou_em >= ${em} - make_interval(days => ${DIAS_DO_ENVIO}::int) and e.tenant_id = any(${listaPg([...lojas.keys()])}::uuid[])
           and ((e.respondido_em is null and e.responder_ate between ${em} - make_interval(days => ${DIAS_SEM_RESPOSTA}::int) and ${em})
             or exists (select 1 from jsonb_array_elements(e.respostas) x where x ->> 'quem' is null and x ->> 'em' >= ${desde}))
         order by e.terminou_em, e.id`),
    );
    const itens = lidas.flatMap((l): MensagemMandada[] => {
      const loja = lojas.get(l.tenant)?.find((x) => x.id === l.loja);
      if (!loja || l.resolvida) return [];
      const situacao = situacaoDoEnvio({ situacao: l.situacao, reservadoEm: l.reservado_em, responderAte: l.responder_ate, respondidoEm: l.respondido_em }, agora);
      const dele = respostaDele((l.respostas ?? []) as Resposta[], agora);
      const resposta = dele && dele.ultimaEm >= desde ? dele : null;
      // O aviso ao contato antigo não espera resposta nenhuma; a que vem, importa.
      const semResposta = situacao === 'sem_resposta' && l.tipo !== 'contato';
      if (!semResposta && !resposta) return [];
      return [{
        tenantId: l.tenant, loja, id: l.id, tipo: l.tipo, numero: Number(l.numero), fornecedorId: l.fornecedor_id, fornecedor: String(l.fornecedor ?? ''),
        contato: l.contato ?? null, telefone: l.telefone ?? null, canal: l.canal, cotacaoId: l.cotacao_id ?? null, produto: l.produto ?? null, mandadaEm: l.terminou_em,
        responderAte: l.responder_ate ?? null, semResposta, resposta,
      }];
    });
    return { itens, naoLidas: [] };
  }

  // ─── A entrega de amanhã de quem costuma atrasar ───────────────────────────

  private async lerAtrasos({ lojas, agora, todas }: Volta): Promise<Lidos<EntregaQueAtrasa>> {
    const daVez = [...lojas].flatMap(([tenantId, dela]) =>
      dela.filter((l) => naHora(l, agora, HORA_DA_VESPERA)).map((loja) => ({ tenantId, loja, amanha: somarDias(agoraNaLoja(loja.fuso, agora).dia, 1) })),
    );
    if (!daVez.length) return { itens: [], naoLidas: [...lojas.keys()] };
    const [daHora, dias] = [[...new Set(daVez.map((x) => x.tenantId))], [...new Set(daVez.map((x) => x.amanha))]];
    const atras = sql`make_interval(days => ${DIAS_DO_PEDIDO}::int)`;
    const esperadas = linhas(
      await this.db.execute(sql`
        select l.tenant_id::text as tenant, l.unidade_id::text as loja, l.fornecedor_id::text as fornecedor, to_char(l.data_recebimento, 'YYYY-MM-DD') as dia
          from compra_lista l
         where l.tenant_id = any(${listaPg(daHora)}::uuid[]) and l.updated_at >= least(${agora.toISOString()}::timestamptz, now()) - ${atras}
           and l.status = 'aberta' and l.deleted_at is null and l.fornecedor_id is not null and l.data_recebimento = any(${listaPg(dias)}::date[])`),
    );
    const dela = porEmpresa(
      daVez.flatMap((x) => {
        const quem = new Set(esperadas.filter((e) => e.tenant === x.tenantId && e.loja === x.loja.id && e.dia === x.amanha).map((e) => String(e.fornecedor)));
        return quem.size ? [{ ...x, quem }] : [];
      }),
      (x) => x.tenantId,
    );
    const { lidas, naoLidas } = await this.dosAtrasos.ler(marcas(dela, (x) => `${x.loja.id}.${x.amanha}.${marcaDe([...x.quem])}`), {
      agora, todas, falhou: this.falhou('quem costuma atrasar em uma empresa'),
      ler: async (t) => {
        const achadas: EntregaQueAtrasa[] = [];
        for (const { loja, amanha, quem } of dela.get(t) ?? []) achadas.push(...(await this.atrasosDaLoja(t, loja, amanha, quem, agora)));
        return achadas;
      },
    });
    return { itens: [...lidas.values()].flat(), naoLidas: [...naoLidas, ...[...lojas.keys()].filter((t) => !daHora.includes(t))] };
  }

  // ─── A licença que vence ───────────────────────────────────────────────────

  /** A licença é da empresa inteira: o dia e a hora são os da primeira loja, como na tela. */
  private async lerLicencas({ lojas, agora, todas }: Volta): Promise<Lidos<LicencaQueVence>> {
    const daHora = [...lojas].filter(([, dela]) => naHora(dela[0], agora, HORA_DA_LICENCA)).map(([t]) => t);
    const foraDaHora = [...lojas.keys()].filter((t) => !daHora.includes(t));
    if (!daHora.length) return { itens: [], naoLidas: foraDaHora };
    // A que vale é a última guardada. Um dia de folga de cada lado: o dia certo é o da loja, e quem o conta é a regra da tela.
    const aVencer = linhas(
      await this.db.execute(sql`
        select x.tenant, x.id, to_char(x.validade, 'YYYY-MM-DD') as validade
          from (select distinct on (k.fornecedor_id) k.tenant_id::text as tenant, k.id::text as id, k.validade
                  from compra_licenca k where k.tenant_id = any(${listaPg(daHora)}::uuid[]) and k.tirada_em is null
                 order by k.fornecedor_id, k.guardada_em desc, k.id desc) x
         where x.validade between ${agora.toISOString()}::timestamptz::date - ${DIAS_DEPOIS_DE_VENCER + 1}::int and ${agora.toISOString()}::timestamptz::date + ${DIAS_PARA_PEDIR + 1}::int`),
    );
    const dela = porEmpresa(aVencer, (l: any) => String(l.tenant));
    const hojeDe = (t: string): string => agoraNaLoja((lojas.get(t) as Loja[])[0].fuso, agora).dia;
    const { lidas, naoLidas } = await this.dasLicencas.ler(marcas(dela, (l: any) => `${l.id}.${l.validade}.${hojeDe(l.tenant)}`), {
      agora, todas, falhou: this.falhou('as licenças dos fornecedores de uma empresa'), ler: (t) => this.licencasDela(t, lojas.get(t) as Loja[], agora),
    });
    return { itens: [...lidas.values()].flat(), naoLidas: [...naoLidas, ...foraDaHora] };
  }

  private async licencasDela(tenantId: string, lojas: readonly Loja[], agora: Date): Promise<LicencaQueVence[]> {
    return (await this.fornecedores.comLicencaVencendo(tenantId, lojas, agora)).flatMap((v) => {
      const { validade, dias } = v.licenca;
      const loja = lojas.find((l) => l.id === v.entregas[v.entregas.length - 1]?.lojaId);
      if (!loja || !v.f.licenca || !validade || dias === null || dias < -DIAS_DEPOIS_DE_VENCER) return [];
      const pedidaEm = v.pedidaEm && agoraNaLoja(loja.fuso, new Date(v.pedidaEm)).dia;
      return [{ tenantId, loja, id: v.f.licenca.id, fornecedorId: v.f.id, fornecedor: v.f.nome, validade, dias, pedidaEm }];
    });
  }

  private async atrasosDaLoja(tenantId: string, loja: Loja, amanha: string, quem: ReadonlySet<string>, agora: Date): Promise<EntregaQueAtrasa[]> {
    const desde = agora.getTime() - DIAS_DO_RECADO * 24 * 60 * MINUTO;
    return (await this.fornecedores.queAtrasam(tenantId, loja, agora))
      .filter((v) => quem.has(v.f.id) && !v.recados.some((r) => r.recado === 'hora' && r.situacao === 'mandado' && Date.parse(r.em) >= desde))
      .map((v) => {
        const combinadaAs = v.f.entrega?.entregaAs as string;
        return {
          tenantId, loja, fornecedorId: v.f.id, fornecedor: v.f.nome, entregaEm: amanha, combinadaAs, pedeAs: umaHoraAntes(combinadaAs),
          atrasos: atrasadas(v.medidas).length, de: v.medidas.length, mediaMin: mediaDoAtraso(v.medidas),
        };
      });
  }
}
