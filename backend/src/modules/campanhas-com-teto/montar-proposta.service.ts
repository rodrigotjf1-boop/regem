import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import { dataNoFuso, dataNoFusoDaLoja, somarDias } from '../../common/data';
import { FUSO_SQL } from '../../common/fuso-sql';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerAlergenosDoCardapio } from '../cardapio/alergenos-do-cardapio';
import { instanteNaLoja, lojasDaEmpresa, type Loja as LojaDaEmpresa } from '../compras-prontas/compras-prontas.comum';
import { lerUso } from '../compras-prontas/consumo-do-insumo.leitura';
import { lerDiasFechados, lerEventosDaLoja } from '../compras-prontas/eventos-da-loja.leitura';
import { mediaDaSemana, usoPorDia } from '../compras-prontas/quanto-pedir';
import { QuadroDoLucroService } from '../lucro-do-prato/quadro-do-lucro.service';
import { CalendarioDaLojaService } from '../perfil-cliente/calendario-da-loja.service';
import { instante, linhas, oErro, proximoNumero } from './campanhas.comum';
import { diaFraco, SEMANAS_DO_DIA_FRACO, sobraDoLote, type DiaDeVenda, type DiaFraco } from './campanhas.contas';
import { citaOPreco, foraDoCardapio } from './oferta-de-agora';
import { diasDe, lotesQueVencem, produtosComOItem, vendaDeCadaDia, type Publico } from './proposta.leitura';
import {
  ALTA_DA_DATA, contaDoPedido, diaDaSobra, DIAS_ANTES_DA_DATA, DO_REGEM, escolherPrato, horaDeSair, propostaDaData, propostaDaSobra, propostaDoDiaFraco, proximoDia, quandoDaData, semanaDe,
  valeDivulgar, type ContaDoPedido, type PorqueDaSobra, type PratoDaOferta, type Rascunho,
} from './proposta.montagem';
import { QuemRecebeService, type Contexto } from './quem-recebe.service';

// A PROPOSTA DA SEMANA (CV-2): uma vez por dia, o Regem olha o estoque, a venda e o calendário de cada loja e deixa pronta a campanha que faz mais
// falta. A ordem é a do que se perde primeiro: o que vai vencer, o dia fraco, a data que vem aí. Nada sai daqui: a proposta espera o presidente.

const HORA_MS = 60 * 60_000;
/** Com menos gente que isto, a campanha não diz nada nem paga o trabalho. */
export const GENTE_MINIMA = 10;
/** Depois de mandada ou desmarcada, a mesma ideia descansa. */
const DIAS_DE_DESCANSO = 14;
const DIAS_DE_VENDA = 7 * (SEMANAS_DO_DIA_FRACO + 4);
/** O uso de um insumo se conhece por estas semanas, e só com metade delas medida. */
const SEMANAS_DE_USO = 4;
/** Até quantos dias à frente se procura o que vai vencer. */
const DIAS_DO_LOTE = 14;

const QUEM_PEDIU: Publico = { produtoIds: [], nome: 'Pediram', dias: 90 };
const NO_ANO: Publico = { produtoIds: [], nome: 'Pediram', dias: 365 };

/** O que se sabe de uma loja antes de procurar o motivo. */
type DaLoja = { loja: LojaDaEmpresa; hoje: string; comEvento: ReadonlySet<string>; feriados: ReadonlySet<string>; fechados: ReadonlySet<string> };
type Ideia = { chave: string; montar: () => Promise<Rascunho | null> };

@Injectable()
export class MontarPropostaService {
  private readonly log = new Logger('CampanhasComTeto');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly quem: QuemRecebeService,
    private readonly lucro: QuadroDoLucroService,
    private readonly calendario: CalendarioDaLojaService,
  ) {}

  /**
   * Procura uma proposta. A vez é da empresa e mora no banco: uma volta por dia, e uma hora de espera depois de uma que falhou. `pediram`: a pessoa
   * tocou em "Tentar de novo", e só se espera um minuto entre dois toques.
   */
  async olhar(tenantId: string, agora = Date.now(), pediram = false): Promise<{ olhou: boolean; criadas: number; falhou: boolean }> {
    if (!campanhasComTeto()) return { olhou: false, criadas: 0, falhou: false };
    const hoje = dataNoFuso(new Date(agora));
    const espera = pediram
      ? sql`olhou_em < ${instante(agora - 60_000)}`
      : sql`olhou_em < (${hoje}::date::timestamp at time zone ${FUSO_SQL}) or (olhar_falhou and olhou_em < ${instante(agora - HORA_MS)})`;
    const [vez] = linhas(await this.db.execute(sql`
      update campanha_teto set olhou_em = ${instante(agora)}
       where tenant_id = ${tenantId}::uuid and teto_centavos is not null and (olhou_em is null or ${espera}) returning 1 as minha`));
    if (!vez) return { olhou: false, criadas: 0, falhou: false };
    let criadas = 0;
    let falhou = false;
    try {
      criadas = await this.montar(tenantId, agora);
    } catch (e) {
      falhou = true;
      this.log.error(`a proposta da semana não foi montada (empresa ${tenantId.slice(0, 8)}): ${oErro(e)}`);
    }
    await this.db.execute(sql`update campanha_teto set olhar_falhou = ${falhou} where tenant_id = ${tenantId}::uuid`);
    return { olhou: true, criadas, falhou };
  }

  private async montar(tenantId: string, agora: number): Promise<number> {
    const c = await this.quem.contexto(tenantId, agora);
    let falta = c.ajustes.porSemana - (await this.propostasDaSemana(tenantId, agora));
    if (falta <= 0 || !c.lojas.length) return 0;
    const lojas = await Promise.all(c.lojas.map((l) => this.conhecer(tenantId, l, agora)));
    const ideias = [...(await this.oQueVaiSobrar(c, lojas)), ...(await this.osDiasFracos(c, lojas)), ...(await this.asDatas(c, lojas))];
    const descansam = await this.asQueDescansam(tenantId, ideias.map((i) => i.chave), agora);
    let criadas = 0;
    for (const ideia of ideias) {
      if (falta <= 0) break;
      if (descansam.has(ideia.chave)) continue;
      const r = await ideia.montar();
      if (!r || !(await this.guardar(c, r))) continue;
      falta--;
      criadas++;
    }
    return criadas;
  }

  /** As que o Regem propôs desde segunda-feira, qualquer que seja o destino delas: a cota é da semana, e não da fila. */
  private async propostasDaSemana(tenantId: string, agora: number): Promise<number> {
    const hoje = dataNoFuso(new Date(agora));
    const segunda = somarDias(hoje, -((semanaDe(hoje) + 6) % 7));
    const [l] = linhas(await this.db.execute(sql`
      select count(*)::int as n from campanha_proposta
       where tenant_id = ${tenantId}::uuid and criada_por is null and motivo in (${sql.join(DO_REGEM.map((m) => sql`${m}`), sql`, `)})
         and criada_em >= (${segunda}::date::timestamp at time zone ${FUSO_SQL})`));
    return Number(l.n);
  }

  /** As ideias que ainda esperam, as que alguém pediu para não insistir e as que acabaram de sair. */
  private async asQueDescansam(tenantId: string, chaves: string[], agora: number): Promise<Set<string>> {
    if (!chaves.length) return new Set();
    const r = linhas(await this.db.execute(sql`
      select distinct chave from campanha_proposta
       where tenant_id = ${tenantId}::uuid and chave in (${sql.join(chaves.map((k) => sql`${k}`), sql`, `)})
         and (situacao = 'esperando' or nao_antes_de > ${dataNoFuso(new Date(agora))}::date
              or (situacao in ('marcada', 'desistida', 'nao_saiu') and coalesce(decidida_em, criada_em) > ${instante(agora - DIAS_DE_DESCANSO * 24 * HORA_MS)}))`));
    return new Set(r.map((l) => String(l.chave)));
  }

  private async conhecer(tenantId: string, loja: LojaDaEmpresa, agora: number): Promise<DaLoja> {
    const hoje = dataNoFusoDaLoja(new Date(agora), loja.fuso);
    const [eventos, fechados] = await Promise.all([
      lerEventosDaLoja(this.db, tenantId, loja, hoje), lerDiasFechados(this.db, tenantId, loja, hoje, somarDias(hoje, DIAS_ANTES_DA_DATA + 1)),
    ]);
    return { loja, hoje, fechados, comEvento: eventos.passados, feriados: new Set(eventos.proximos.filter((e) => e.tipo === 'feriado').map((e) => e.dia)) };
  }

  // ─── os motivos ────────────────────────────────────────────────────────

  private async oQueVaiSobrar(c: Contexto, lojas: DaLoja[]): Promise<Ideia[]> {
    const achadas: { vence: string; ideia: Ideia }[] = [];
    for (const l of lojas) {
      const lotes = await lotesQueVencem(this.db, c.tenantId, l.loja, l.hoje, somarDias(l.hoje, DIAS_DO_LOTE));
      if (!lotes.length) continue;
      const usos = await lerUso(this.db, c.tenantId, l.loja, { hoje: l.hoje, semanas: SEMANAS_DE_USO, eventos: [] });
      for (const itemId of new Set(lotes.map((x) => x.itemId))) {
        const lido = usos.get(itemId);
        const uso = lido && usoPorDia(lido, { hoje: l.hoje, semanas: SEMANAS_DE_USO, comEvento: l.comEvento, fechados: l.fechados });
        if (!uso || uso.dias < (SEMANAS_DE_USO * 7) / 2) continue;
        // O lote mais velho sai primeiro: o que se usa até um vencer já conta com os que vencem antes.
        let tem = 0;
        for (const lote of lotes.filter((x) => x.itemId === itemId)) {
          tem = Number((tem + lote.saldo).toPrecision(12));
          const sobra: PorqueDaSobra = {
            item: lote.nome, unidade: lote.unidade, tem, usaPorDia: mediaDaSemana(uso), vence: lote.validade,
            sobra: sobraDoLote(tem, diasDe(l.hoje, lote.validade).map((d) => (l.fechados.has(d) ? 0 : uso.porDia[semanaDe(d)]))),
          };
          if (!valeDivulgar(sobra)) continue;
          achadas.push({ vence: lote.validade, ideia: { chave: `sobra:${l.loja.id}:${itemId}`, montar: () => this.daSobra(c, l, itemId, sobra) } });
          break;
        }
      }
    }
    return achadas.sort((a, b) => (a.vence < b.vence ? -1 : a.vence > b.vence ? 1 : a.ideia.chave < b.ideia.chave ? -1 : 1)).map((a) => a.ideia);
  }

  private async daSobra(c: Contexto, l: DaLoja, itemId: string, sobra: PorqueDaSobra): Promise<Rascunho | null> {
    const limite = somarDias(sobra.vence, -1);
    const alvo = diaDaSobra(l.hoje, sobra.vence);
    const dia = !l.fechados.has(alvo) && alvo > l.hoje ? alvo : proximoDia(l.hoje, limite, (d) => !l.fechados.has(d));
    const produtoIds = await produtosComOItem(this.db, c.tenantId, itemId);
    if (!dia || !produtoIds.length) return null;
    const prato = await this.pratoDe(c, l.loja, new Set(produtoIds));
    if (!prato) return null;
    const publico: Publico = { produtoIds, nome: `Pediram ${sobra.item.toLowerCase()}`, dias: 60 };
    const { hora, horaDeCostume } = await this.hora(c, l.loja.id, publico);
    return propostaDaSobra({ unidadeId: l.loja.id, itemId, sobra, prato, dia, hora, horaDeCostume, publico });
  }

  private async osDiasFracos(c: Contexto, lojas: DaLoja[]): Promise<Ideia[]> {
    const achados: { l: DaLoja; fraco: DiaFraco }[] = [];
    for (const l of lojas) {
      const dias = await vendaDeCadaDia(this.db, c.tenantId, l.loja.sozinha ? null : l.loja.id, somarDias(l.hoje, -DIAS_DE_VENDA), somarDias(l.hoje, -1));
      const fraco = diaFraco(asUltimasSemanas(dias.filter((d) => !l.comEvento.has(d.dia) && !l.fechados.has(d.dia))));
      if (fraco) achados.push({ l, fraco });
    }
    return achados
      .sort((a, b) => b.fraco.queda - a.fraco.queda || (a.l.loja.id < b.l.loja.id ? -1 : 1))
      .map(({ l, fraco }) => ({ chave: `dia_fraco:${l.loja.id}:${fraco.diaDaSemana}`, montar: () => this.doDiaFraco(c, l, fraco) }));
  }

  private async doDiaFraco(c: Contexto, l: DaLoja, fraco: DiaFraco): Promise<Rascunho | null> {
    const dia = proximoDia(l.hoje, somarDias(l.hoje, 14), (d) => semanaDe(d) === fraco.diaDaSemana && !l.feriados.has(d) && !l.fechados.has(d));
    const prato = dia && (await this.pratoDe(c, l.loja));
    if (!dia || !prato) return null;
    const { hora, horaDeCostume } = await this.hora(c, l.loja.id, QUEM_PEDIU);
    return propostaDoDiaFraco({ unidadeId: l.loja.id, fraco, prato, dia, hora, horaDeCostume, publico: QUEM_PEDIU });
  }

  /** As datas que já fizeram a loja vender mais. A de quem ainda não mediu nenhuma vez não vira proposta por palpite. */
  private async asDatas(c: Contexto, lojas: DaLoja[]): Promise<Ideia[]> {
    const [primeira] = lojas;
    const sozinha = lojas.length === 1 ? primeira.loja.id : null;
    const itens = await this.calendario.listarComEfeito(c.tenantId, sozinha, somarDias(primeira.hoje, 2), somarDias(primeira.hoje, DIAS_ANTES_DA_DATA));
    const fechada = (dia: string) => lojas.some((l) => l.fechados.has(dia));
    return itens.flatMap((i): Ideia[] => {
      const tipo = i.tipo === 'comemorativa' ? 'comemorativa' : i.grupo === 'feriado' ? 'feriado' : null;
      const quando = tipo && quandoDaData(primeira.hoje, { dia: i.dia, tipo });
      const variacao = i.efeito?.variacao ?? null;
      if (!tipo || !quando || variacao === null || variacao < ALTA_DA_DATA || fechada(i.dia) || fechada(quando.dia)) return [];
      const montar = async () => {
        const prato = await this.pratoDe(c, sozinha ? primeira.loja : null);
        return prato && propostaDaData({
          unidadeId: sozinha, chaveDaData: i.chave, tipo, data: { nome: i.nome, dia: i.dia, variacao, vezes: i.efeito!.vezes }, prato, ...quando, publico: NO_ANO,
        });
      };
      return [{ chave: `data:${sozinha ?? 'todas'}:${i.chave}`, montar }];
    });
  }

  // ─── as peças ──────────────────────────────────────────────────────────

  private async hora(c: Contexto, unidadeId: string | null, publico: Publico): Promise<{ hora: string; horaDeCostume: boolean }> {
    const minuto = await this.quem.minutoDeCostume(c, unidadeId, publico);
    return { hora: horaDeSair(minuto), horaDeCostume: minuto !== null };
  }

  private async pratoDe(c: Contexto, loja: LojaDaEmpresa | null, so?: ReadonlySet<string>): Promise<PratoDaOferta | null> {
    const [quadro, avisos, foraDoAr] = await Promise.all([
      this.lucro.ler(c.tenantId, loja ? [loja] : c.lojas, dataNoFuso(new Date(c.agora))),
      lerAlergenosDoCardapio(this.db, c.tenantId, { sempre: true }),
      foraDoCardapio(this.db, c.tenantId, loja?.id ?? null),
    ]);
    const fora = new Set([...foraDoAr, ...[...avisos].filter(([, a]) => a.alcool === 'sim').map(([id]) => id)]);
    return escolherPrato(quadro.pratos, { comCusto: lucroDoPratoLigado(), lojaId: loja?.id ?? null, fora, so });
  }

  /**
   * A conta de um pedido do produto que alguém escreveu na campanha. Do produto com tamanhos, a do que tem o preço que o texto diz; se ele não diz
   * nenhum, a do mais vendido. Fora do cardápio digital, não há conta a mostrar.
   */
  async contaDoProduto(
    tenantId: string, lojaId: string | null, o: { produtoId: string; texto: string; variacaoId?: string | null }, agora: number,
  ): Promise<{ variacaoId: string | null; conta: ContaDoPedido } | null> {
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    const quadro = await this.lucro.ler(tenantId, lojas.filter((l) => !lojaId || l.id === lojaId), dataNoFuso(new Date(agora)));
    const [escolhida] = quadro.pratos
      .flatMap((p) => {
        const conta = p.linha.produtoId === o.produtoId ? contaDoPedido(p, lucroDoPratoLigado()) : null;
        const variacaoId = p.linha.variacaoId ?? null;
        return conta ? [{ conta, variacaoId, p, cita: citaOPreco(o.texto, conta.preco), aMesma: !!variacaoId && variacaoId === o.variacaoId }] : [];
      })
      .sort((a, b) => Number(b.cita) - Number(a.cita) || Number(b.aMesma) - Number(a.aMesma) || b.p.vendeu - a.p.vendeu || (a.p.id < b.p.id ? -1 : 1));
    return escolhida ? { variacaoId: escolhida.variacaoId, conta: escolhida.conta } : null;
  }

  /** Só vira proposta a que alcança gente bastante hoje. */
  private async guardar(c: Contexto, r: Rascunho): Promise<boolean> {
    const id = randomUUID();
    const fuso = (c.lojas.find((l) => l.id === r.unidadeId) ?? c.lojas[0]).fuso;
    const saiEm = instanteNaLoja(r.dia, r.hora, fuso).getTime();
    if ((await this.quem.contar(c, { id, unidadeId: r.unidadeId, publico: r.publico, soMaiores: false, saiEm })).recebem < GENTE_MINIMA) return false;
    return this.db.transaction(async (tx) => {
      const numero = await proximoNumero(tx, c.tenantId);
      const feitas = linhas(await tx.execute(sql`
        insert into campanha_proposta (id, tenant_id, unidade_id, numero, motivo, chave, nome, mensagem, sai_em, produto_id, variacao_id, publico, porque, conta, criada_em)
        values (${id}::uuid, ${c.tenantId}::uuid, ${r.unidadeId}::uuid, ${numero}, ${r.motivo}, ${r.chave}, ${r.nome}, ${r.mensagem}, ${instante(saiEm)}, ${r.produtoId}::uuid, ${r.variacaoId}::uuid,
                ${JSON.stringify(r.publico)}::jsonb, ${JSON.stringify(r.porque)}::jsonb, ${JSON.stringify(r.conta)}::jsonb, ${instante(c.agora)})
        on conflict (tenant_id, chave) where chave is not null and situacao = 'esperando' do nothing returning 1 as ok`));
      return feitas.length > 0;
    });
  }
}

/** De cada dia da semana, só as últimas semanas que contam. */
function asUltimasSemanas(dias: readonly DiaDeVenda[]): DiaDeVenda[] {
  const contados = new Map<number, number>();
  return [...dias].reverse().filter((d) => {
    const n = (contados.get(d.diaDaSemana) ?? 0) + 1;
    contados.set(d.diaDaSemana, n);
    return n <= SEMANAS_DO_DIA_FRACO;
  });
}
