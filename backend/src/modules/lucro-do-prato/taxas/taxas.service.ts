import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { cnpjComMascara } from '../../../common/cnpj';
import { dataNoFuso, somarDias } from '../../../common/data';
import { feriadosDaLoja } from '../../../common/dia-util';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { lerUltimos } from '../../compras-prontas/envio/envio.banco';
import { lerQuemPede } from '../../compras-prontas/envio/mensagens';
import { noRetrato } from '../../conciliacao/conciliacao.comum';
import { abrirMes, mesPedido } from '../../conciliacao/conciliacao.mes';
import { conciliacaoDisponivel, mesAnterior, mesDe } from '../../conciliacao/conciliacao.regras';
import { taxasDoMes } from '../../conciliacao/conciliacao.taxas';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import type { AvisarDasTaxas } from '../contas-para-avisar';
import { lerTaxasDoDesconto, type TaxasDoDesconto } from '../desconto-no-pix.leitura';
import { ConsultaDasTaxasDto, DaOperadoraDto } from '../dto/taxas.dto';
import { lerAjuste } from '../lucro-ajustes.service';
import { ehPresidente, exigirLigado, exigirLojas, exigirPresidente, naoAchei, proibido, type Executor, type Loja } from '../lucro.comum';
import { antecipacao, ANTECIPACAO_NO_MERCADO, contraAMedia, desligaAte, MEDIA_DO_MERCADO } from '../maquininha-e-mercado';
import { nomeIgual, valesDoMes, type RegraDoVale } from '../vale-da-lei';
import { lerNormaDoVale } from './norma-do-vale';
import { lerCnpj, lerPerguntas } from './perguntas.leitura';
import {
  chaveDoVale, envioDaPergunta, faixaDosVales, foiPorFora, oQuePede, perguntaNaTela, situacaoDaPergunta, textoDaProposta, textoParaDesligar, valeNaTela,
  type AntecipacaoNaTela, type MaquininhaNaTela, type TaxasDoGerente, type TelaDasTaxas, type ValeNaTela,
} from './tela-das-taxas';
import { lerAntecipacoes, lerLotesDoVale, lerProvaDoVale, ultimoMesComVale, type AntecipadoNoMes, type Prova } from './vales.leitura';

/** Sem o limite lido, a conta se faz do mesmo jeito e nada do que compara vai para a tela (`valeNaTela`). */
const SEM_LIMITE: RegraDoVale = { tetoCentesimos: 10_000, prazoDias: 3_650 };

/** A loja do filtro da tela, entre as que a pessoa vê. */
export function daEscolhida(lojas: readonly Loja[], loja: string | undefined): Loja[] {
  if (!loja) return [...lojas];
  const achada = lojas.find((l) => l.id === loja.toLowerCase());
  if (!achada) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
  return [achada];
}

/**
 * "VALE E MAQUININHA" (LP3): o que cada operadora cobrou e quando pagou, ao lado do limite que a DMS leu na norma; a antecipação que a
 * maquininha cobrou; e a taxa dela ao lado da média do mercado. Tudo sai do que a conciliação já guarda (mig 619) e do combinado em Formas de
 * pagamento: aqui nenhuma taxa é gravada. Só leitura, e só do presidente. Sem a conciliação, a tela diz o que falta ligar, sem número nenhum.
 */
@Injectable()
export class TaxasService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async ler(u: AuthUser, unidade: string | null, consulta: unknown, agora: Date = new Date()): Promise<TelaDasTaxas | TaxasDoGerente> {
    exigirLigado();
    if (!ehPresidente(u) && u.categoria !== 'gerente') throw proibido('As taxas são do presidente.', 'SO_GESTAO');
    const pedido = lerPelaPorta(ConsultaDasTaxasDto, consulta);
    const visiveis = await exigirLojas(this.db, u, unidade);
    const hoje = dataNoFuso(agora);
    if (!ehPresidente(u)) return { vista: 'gerente', hoje };
    const lojas = daEscolhida(visiveis, pedido.loja);
    return this.dasLojas(u.tenantId, lojas, mesPedido(pedido.mes ?? mesAnterior(mesDe(hoje)), hoje), agora);
  }

  /** A mesma tela para quem lê sem a pessoa (o aviso do Mister): quem chama confere a quem ela vai. */
  async dasLojas(tenantId: string, lojas: readonly Loja[], mes: string, agora: Date): Promise<TelaDasTaxas> {
    const hoje = dataNoFuso(agora);
    const base: TelaDasTaxas = {
      vista: 'presidente', hoje, mes, falta: null, norma: null, vales: [], semVales: null, ultimoMes: null, faixa: null, pede: [], antecipacoes: [], maquininha: [], proposta: null,
      mercado: { media: MEDIA_DO_MERCADO.fonte, antecipacao: { ...ANTECIPACAO_NO_MERCADO.fonte, menor: ANTECIPACAO_NO_MERCADO.menor, meio: ANTECIPACAO_NO_MERCADO.meio, maior: ANTECIPACAO_NO_MERCADO.maior } },
    };
    if (!conciliacaoDisponivel()) return { ...base, falta: 'conciliacao', mercado: null };

    const ids = lojas.map((l) => l.id);
    const nome = new Map(lojas.map((l) => [l.id, l.nome]));
    const varias = lojas.length > 1;
    return noRetrato(this.db, async (ex) => {
      const ajuste = await lerAjuste(ex, tenantId);
      const norma = await lerNormaDoVale(ex, hoje);
      const vales = ajuste.conferirVales ? await this.lerVales(ex, tenantId, lojas, mes, { hoje, agora, norma, reclamarDesde: ajuste.reclamarDesde }) : [];
      const maquininha = await this.lerMaquininha(ex, tenantId, nome, mes, hoje);
      const antecipacoes: AntecipacaoNaTela[] = [];
      for (const a of ajuste.avisarAntecipacao ? await lerAntecipacoes(ex, tenantId, ids, mes) : []) antecipacoes.push(await this.aAntecipacao(ex, tenantId, a, nome.get(a.unidadeId)!, hoje));
      const credito = maquininha.filter((m) => m.forma === 'credito').reduce((s, m) => s + m.baseCentavos, 0);
      return {
        ...base,
        norma,
        vales,
        semVales: !ajuste.conferirVales ? ('desligado' as const) : vales.length ? null : ('sem_relatorio' as const),
        ultimoMes: ajuste.conferirVales && !vales.length ? await ultimoMesComVale(ex, tenantId, ids, mesDe(hoje)) : null,
        faixa: faixaDosVales(vales, norma, mes, varias),
        pede: oQuePede(vales, antecipacoes, mes, varias),
        antecipacoes,
        maquininha,
        proposta: maquininha.length ? textoDaProposta(credito) : null,
      };
    });
  }

  /**
   * O que o Mister avisa: os vales dos dois últimos meses fechados (o repasse do mais antigo pode ter caído só agora) e a antecipação do último. Sem
   * abrir a conciliação do mês inteiro. Nulo: a conciliação está desligada, e não há o que dizer. Quem chama confere a quem vai.
   */
  async paraAvisar(tenantId: string, lojas: readonly Loja[], agora: Date): Promise<AvisarDasTaxas | null> {
    if (!conciliacaoDisponivel()) return null;
    const hoje = dataNoFuso(agora);
    const ultimo = mesAnterior(mesDe(hoje));
    const nome = new Map(lojas.map((l) => [l.id, l.nome]));
    return noRetrato(this.db, async (ex) => {
      const ajuste = await lerAjuste(ex, tenantId);
      const norma = await lerNormaDoVale(ex, hoje);
      const meses: { mes: string; vales: ValeNaTela[] }[] = [];
      for (const mes of [ultimo, mesAnterior(ultimo)])
        meses.push({ mes, vales: ajuste.conferirVales ? await this.lerVales(ex, tenantId, lojas, mes, { hoje, agora, norma, reclamarDesde: ajuste.reclamarDesde }) : [] });
      const antecipacoes: AntecipacaoNaTela[] = [];
      for (const a of ajuste.avisarAntecipacao ? await lerAntecipacoes(ex, tenantId, [...nome.keys()], ultimo) : [])
        antecipacoes.push(await this.aAntecipacao(ex, tenantId, a, nome.get(a.unidadeId)!, hoje));
      return { norma, meses, antecipacoes };
    });
  }

  /** A taxa do crédito à vista e a do Pix de cada loja, para a conta do desconto. Nulo: a conciliação está desligada, e não há taxa nenhuma. */
  async doDesconto(u: AuthUser, unidade: string | null, agora: Date = new Date()): Promise<TaxasDoDesconto[] | null> {
    exigirLigado();
    exigirPresidente(u);
    if (!conciliacaoDisponivel()) return null;
    const lojas = await exigirLojas(this.db, u, unidade);
    return noRetrato(this.db, (ex) => lerTaxasDoDesconto(ex, u.tenantId, lojas, dataNoFuso(agora)));
  }

  /** As vendas de uma operadora no mês, para a planilha que vai de prova. O arquivo quem monta é a tela, no formato comum do Regem. */
  async prova(u: AuthUser, unidade: string | null, consulta: unknown): Promise<Prova & { loja: string; operadora: string; mes: string }> {
    exigirLigado();
    exigirPresidente(u);
    if (!conciliacaoDisponivel()) throw naoAchei('A conciliação está desligada, e é ela que lê o relatório da operadora.', 'CONCILIACAO_DESLIGADA');
    const { loja, mes, operadora } = lerPelaPorta(DaOperadoraDto, consulta);
    const [l] = daEscolhida(await exigirLojas(this.db, u, unidade), loja);
    const lotes = (await lerLotesDoVale(this.db, u.tenantId, [l.id], mes)).filter((x) => nomeIgual(x.quemCobra) === nomeIgual(operadora));
    if (!lotes.length) throw naoAchei('Não há relatório desta operadora neste mês.', 'VALE_NAO_ENCONTRADO');
    return { loja: l.nome, operadora: lotes[0].quemCobra, mes, ...(await lerProvaDoVale(this.db, u.tenantId, lotes)) };
  }

  // ───────────────────────────────────────────── as peças ───────────────────────────────

  private async lerVales(
    ex: Executor,
    tenantId: string,
    lojas: readonly Loja[],
    mes: string,
    x: { hoje: string; agora: Date; norma: Awaited<ReturnType<typeof lerNormaDoVale>>; reclamarDesde: number },
  ): Promise<ValeNaTela[]> {
    const ids = lojas.map((l) => l.id);
    const lotes = await lerLotesDoVale(ex, tenantId, ids, mes);
    if (!lotes.length) return [];
    const perguntas = new Map((await lerPerguntas(ex, tenantId, ids, mes)).map((p) => [chaveDoVale(p.unidadeId, p.operadora), p]));
    const envios = await lerUltimos(ex, tenantId, [...perguntas.values()].flatMap((p) => p.rascunhoId ?? []));
    return valesDoMes(lotes, mes, x.norma.limite ?? SEM_LIMITE, x.hoje).map((v) => {
      const loja = lojas.find((l) => l.id === v.unidadeId)!;
      const p = perguntas.get(chaveDoVale(v.unidadeId, v.operadora)) ?? null;
      const envio = (p?.rascunhoId && envios.get(p.rascunhoId)) || null;
      const naTela = envio && envioDaPergunta(envio, loja, x.agora);
      return valeNaTela(v, loja.nome, x.norma, x.reclamarDesde, perguntaNaTela(p, situacaoDaPergunta(p, envio, x.norma.situacao, x.hoje, x.agora), naTela, foiPorFora(p, envio)));
    });
  }

  /** O crédito à vista e o débito de cada loja: a taxa que o relatório cobrou no mês ou, sem ele, a combinada em Formas de pagamento. */
  private async lerMaquininha(ex: Executor, tenantId: string, nome: ReadonlyMap<string, string>, mes: string, hoje: string): Promise<MaquininhaNaTela[]> {
    const m = await abrirMes(ex, tenantId, mes, hoje);
    const lidas: MaquininhaNaTela[] = [];
    for (const t of m.fechamento ? m.fechamento.taxas : taxasDoMes(m.calc, mes, hoje)) {
      if ((t.forma !== 'credito' && t.forma !== 'debito') || !nome.has(t.unidadeId)) continue;
      const cobrada = t.cobrado?.centesimos ?? null;
      const taxaCentesimos = cobrada ?? t.combinado?.centesimos ?? null;
      if (taxaCentesimos === null) continue;
      const { mediaCentesimos, diferencaCentavos, situacao } = contraAMedia(t.forma, t.baseCentavos, taxaCentesimos);
      lidas.push({
        unidadeId: t.unidadeId, loja: nome.get(t.unidadeId)!, forma: t.forma, taxaCentesimos, deOnde: cobrada === null ? 'combinada' : 'cobrada', mediaCentesimos,
        baseCentavos: t.baseCentavos, diferencaCentavos, situacao,
      });
    }
    return lidas.sort((a, b) => a.loja.localeCompare(b.loja, 'pt-BR') || (a.unidadeId < b.unidadeId ? -1 : a.unidadeId > b.unidadeId ? 1 : 0) || (a.forma < b.forma ? -1 : 1));
  }

  private async aAntecipacao(ex: Executor, tenantId: string, a: AntecipadoNoMes, loja: string, hoje: string): Promise<AntecipacaoNaTela> {
    const { taxaCentesimos } = antecipacao(a.unidadeId, a.valorCentavos, a.custoCentavos);
    const feriados = await feriadosDaLoja(ex, tenantId, a.unidadeId, hoje, somarDias(hoje, 20));
    const cnpj = cnpjComMascara(await lerCnpj(ex, tenantId, a.unidadeId)) || null;
    return { ...a, loja, taxaCentesimos, desligaAte: desligaAte(hoje, feriados), texto: textoParaDesligar(await lerQuemPede(ex, tenantId, loja), cnpj) };
  }
}
