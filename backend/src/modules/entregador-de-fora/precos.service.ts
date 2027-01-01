import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { chaveDosDois, lerAjuste, lerPrecos, lerPrecosDosDois, type PrecoGuardado } from './banco';
import { conflito, exigirGestao, exigirLigado, exigirLojas, LEVA_DOIS, linhas, naoAchei, recusa, type Servico } from './comum';
import { chegadas, minutosAteALoja, RITMO_PADRAO } from './contas';
import { PrecosDto } from './dto/entregador-de-fora.dto';
import { esperaDaRecusa, ListaDoDeForaService, type LojaLida, type NaLista } from './lista.service';
import { PortasDeEntregaService } from './portas.service';

/** Preços pedidos de uma vez, e quanto esperar para pedir de novo o do mesmo pedido. */
const DE_UMA_VEZ = 6;
const ENTRE_PEDIDOS_MS = 60_000;
/** Já tem um preço desta idade: a tela não pergunta outro sozinha. */
const PRECO_NOVO_MS = 4 * 60_000;
const DIAS_DO_PRECO = 30;

/** Um preço inteiro, de um serviço. `lojaEm`: só quando a hora é conta do Regem. */
export type PrecoInteiro = { id: string; servico: Servico; cotacaoId: string; paradas: string[]; centavos: number; valeAte: Date; lojaEm: Date | null; chegaEm: Date };
/** O preço de agora, ou por que não há. */
export type PrecoDeAgora = ({ ok: true } & PrecoInteiro) | { ok: false; frase: string; /** A recusa é da loja inteira: não adianta perguntar dos outros pedidos agora. */ daLoja: boolean };

/**
 * OS PREÇOS. Só se pergunta do pedido que ninguém da casa leva a tempo (EF-4), ou do que a pessoa pediu quando o Regem não sabe a hora de volta
 * dos da casa. A pergunta vai a cada serviço ligado na loja, e com ela só o endereço: o nome e o telefone só vão no chamado.
 */
@Injectable()
export class PrecosDoDeForaService {
  private readonly log = new Logger('EntregadorDeFora');
  /** Duas telas abertas não perguntam duas vezes. Perdido num reinício, o que segura é a hora do último preço, no banco. */
  private readonly perguntando = new Map<string, Promise<PrecoDeAgora>>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly lista: ListaDoDeForaService,
    private readonly portas: PortasDeEntregaService,
  ) {}

  async pedir(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const { pedidoId } = lerPelaPorta(PrecosDto, corpo ?? {});
    const lojas = await exigirLojas(this.db, u, unidade);
    const ajuste = await lerAjuste(this.db, u.tenantId);
    let perguntou = 0;
    let achou = false;
    for (const loja of lojas) {
      const l = await this.lista.daLoja(u.tenantId, loja, agora, ajuste);
      const ligados = l.servicos.filter((s) => s.ligado).map((s) => s.servico);
      if (pedidoId) {
        const n = l.pedidos.find((x) => x.pedido.id === pedidoId);
        if (!n) continue;
        achou = true;
        motivoDeNaoChamar(n);
        if (!ligados.length) throw conflito('Nenhum serviço de entrega está ligado nesta loja.', 'SEM_SERVICO');
        // O que já respondeu agora há pouco não é perguntado de novo: vale a resposta guardada.
        const ha = (await lerPrecos(this.db, u.tenantId, [pedidoId], new Date(agora.getTime() - ENTRE_PEDIDOS_MS))).get(pedidoId) ?? [];
        const quem = ligados.filter((s) => !ha.some((q) => q.servico === s));
        await Promise.all(quem.map((s) => this.perguntar(u.tenantId, l, [n], s, agora)));
        if (quem.length) perguntou++;
        await this.dosDois(u.tenantId, quem.length ? await this.lista.daLoja(u.tenantId, loja, agora, ajuste) : l, agora, 1, pedidoId);
        break;
      }
      if (!ligados.length) continue;
      const ultimos = await lerPrecos(this.db, u.tenantId, l.pedidos.map((n) => n.pedido.id), new Date(agora.getTime() - 15 * 60_000));
      const recusaramALoja = [...ultimos.values()].flat().filter((q) => q.recusa?.startsWith('loja:') && agora.getTime() - q.pedidoEm.getTime() < esperaDaRecusa(q));
      const parados = new Set(recusaramALoja.map((q) => q.servico));
      const aQuem = (n: NaLista): Servico[] => ligados.filter((s) => !parados.has(s) && podePerguntar(ultimos.get(n.pedido.id)?.find((q) => q.servico === s), agora));
      const faltam = l.pedidos.filter((n) => ['sem_preco', 'fora', 'teto', 'tarde'].includes(n.situacao) && !n.faltaDado.length && aQuem(n).length).slice(0, DE_UMA_VEZ - perguntou);
      for (const n of faltam) {
        const quem = aQuem(n);
        if (!quem.length) break; // todos recusaram a loja inteira
        const r = await Promise.all(quem.map((s) => this.perguntar(u.tenantId, l, [n], s, agora)));
        r.forEach((x, i) => !x.ok && x.daLoja && parados.add(quem[i]));
        perguntou++;
      }
      // Os do mesmo bairro, depois dos preços de cada um: o dos dois só interessa quando os dois já chegam a tempo e cabem no teto.
      if (ajuste.juntar && l.pedidos.length > 1 && ligados.includes(LEVA_DOIS) && perguntou < DE_UMA_VEZ)
        perguntou += await this.dosDois(u.tenantId, faltam.length ? await this.lista.daLoja(u.tenantId, loja, agora, ajuste) : l, agora, DE_UMA_VEZ - perguntou);
    }
    if (pedidoId && !achou) throw naoAchei('Este pedido não está mais esperando entregador.', 'PEDIDO_SAIU');
    return { perguntou, lista: await this.lista.ver(u, unidade, agora) };
  }

  /** Pergunta quanto custa levar os dois de cada par numa corrida só. Devolve quantas perguntas fez. */
  private async dosDois(tenantId: string, l: LojaLida, agora: Date, noMaximo: number, soDoPedido?: string): Promise<number> {
    const pares = l.pares.filter((p) => !soDoPedido || p.ids.includes(soDoPedido));
    const ultimos = await lerPrecosDosDois(this.db, tenantId, pares.map((p) => p.ids), new Date(agora.getTime() - 15 * 60_000));
    const faltam = pares.filter((p) => podePerguntar(ultimos.get(chaveDosDois(p.ids)), agora)).slice(0, noMaximo);
    for (const p of faltam) await this.perguntar(tenantId, l, p.ids.map((id) => l.pedidos.find((n) => n.pedido.id === id)!), LEVA_DOIS, agora);
    return faltam.length;
  }

  /** Pergunta a um serviço quanto custa levar estes pedidos, na ordem das portas, e guarda a resposta, seja qual for. */
  perguntar(tenantId: string, l: Pick<LojaLida, 'loja' | 'ritmo' | 'km'>, ns: readonly NaLista[], servico: Servico, agora = new Date()): Promise<PrecoDeAgora> {
    const qual = `${servico}:${ns.map((n) => n.pedido.id).join(',')}`;
    const ja = this.perguntando.get(qual);
    if (ja) return ja;
    const p = this.umPreco(tenantId, l, ns, servico, agora).finally(() => this.perguntando.delete(qual));
    this.perguntando.set(qual, p);
    return p;
  }

  private async umPreco(tenantId: string, l: Pick<LojaLida, 'loja' | 'ritmo' | 'km'>, ns: readonly NaLista[], servico: Servico, agora: Date): Promise<PrecoDeAgora> {
    const lojaId = l.loja.id;
    const caminho = oCaminho(l, ns);
    if (!caminho) return { ok: false, frase: 'O endereço deste pedido não foi achado no mapa.', daLoja: false };
    const pedidos = sql`array[${sql.join(ns.map((n) => sql`${n.pedido.id}::uuid`), sql`, `)}]`;
    const r = await this.portas.preco(servico, tenantId, lojaId, ns.map((n) => ({ ...n.pedido.destino, lat: n.ponto!.lat, lng: n.ponto!.lng })));
    if (!r.ok) {
      await this.db.execute(sql`
        insert into entrega_fora_preco (tenant_id, unidade_id, servico, pedidos, recusa, motivo, pedido_em)
        values (${tenantId}::uuid, ${lojaId}::uuid, ${servico}, ${pedidos}, ${r.recusa ? `${r.recusa.da}:${r.recusa.codigo}` : 'loja:SEM_RESPOSTA'}, ${r.frase}, ${agora.toISOString()}::timestamptz)`);
      if (r.recusa && r.semServico) await this.anotarServico(tenantId, lojaId, servico, 'sem_servico', r.frase);
      // A carteira vazia não é falta do serviço: ele continua ligado, e os ajustes dizem o que fazer.
      if (r.recusa?.codigo === 'ERR_INSUFFICIENT_CREDIT') await this.anotarServico(tenantId, lojaId, servico, 'pronto', r.frase);
      return { ok: false, frase: r.frase, daLoja: r.recusa?.da !== 'pedido' };
    }
    const c = r.cotacao;
    let lojaEm: Date | null = null;
    let chegaEm = new Date(agora.getTime() + (c.entregaMaxS ?? 0) * 1000);
    if (c.entregaMaxS == null) {
      // O serviço não diz a hora: quanto ele leva até esta loja, mais o caminho, no ritmo dela.
      const ate = await this.ateALoja(tenantId, lojaId, servico);
      const portas = chegadas(ate, caminho.daLoja, caminho.entre, l.ritmo ?? RITMO_PADRAO);
      lojaEm = new Date(agora.getTime() + ate * 60_000);
      chegaEm = new Date(agora.getTime() + portas[portas.length - 1] * 60_000);
    }
    const [q] = linhas(
      await this.db.execute(sql`
        insert into entrega_fora_preco (tenant_id, unidade_id, servico, pedidos, paradas, cotacao_id, centavos, vale_ate, loja_em, chega_em, pedido_em)
        values (${tenantId}::uuid, ${lojaId}::uuid, ${servico}, ${pedidos}, ${c.paradas.length ? sql`array[${sql.join(c.paradas.map((x) => sql`${x}`), sql`, `)}]::text[]` : sql`'{}'::text[]`},
                ${c.cotacaoId}, ${c.centavos}::int, ${c.valeAte.toISOString()}::timestamptz, ${lojaEm?.toISOString() ?? null}::timestamptz, ${chegaEm.toISOString()}::timestamptz,
                ${agora.toISOString()}::timestamptz)
        returning id::text as id`),
    );
    await this.anotarServico(tenantId, lojaId, servico, 'pronto', null);
    // O preço só serve enquanto o pedido espera: os de mais de um mês desta loja saem.
    await this.db
      .execute(sql`delete from entrega_fora_preco where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and pedido_em < ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DO_PRECO}::int)`)
      .catch(() => this.log.warn('os preços antigos não saíram agora'));
    return { ok: true, id: q.id, servico, cotacaoId: c.cotacaoId, paradas: c.paradas, centavos: c.centavos, valeAte: c.valeAte, lojaEm, chegaEm };
  }

  /** Quantos minutos do chamado até o entregador pegar o pedido, pelas últimas corridas deste serviço nesta loja. */
  private async ateALoja(tenantId: string, lojaId: string, servico: Servico): Promise<number> {
    const medidas = linhas(
      await this.db.execute(sql`
        select (extract(epoch from c.pegou_em - c.pediu_em) / 60)::float8 as min from entrega_fora_corrida c
         where c.tenant_id = ${tenantId}::uuid and c.unidade_id = ${lojaId}::uuid and c.servico = ${servico} and c.pegou_em is not null
         order by c.pediu_em desc, c.id limit 20`),
    );
    return minutosAteALoja(medidas.map((m) => Number(m.min)));
  }

  /** O que o serviço respondeu por último nesta loja. Só na loja que o presidente ligou, e só quando mudou. */
  private async anotarServico(tenantId: string, lojaId: string, servico: Servico, resposta: 'pronto' | 'sem_servico', motivo: string | null): Promise<void> {
    await this.db
      .execute(sql`
        update entrega_fora_servico set resposta = ${resposta}, motivo = ${motivo}, conferido_em = clock_timestamp(), updated_at = clock_timestamp()
         where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and servico = ${servico} and ligado
           and (resposta is distinct from ${resposta} or motivo is distinct from ${motivo})`)
      .catch(() => this.log.warn('a resposta do serviço de entrega não foi anotada na loja'));
  }
}

/** Da loja até a primeira porta, e de uma porta à seguinte. Nulo: um dos lugares não foi achado no mapa. */
function oCaminho(l: Pick<LojaLida, 'km'>, ns: readonly NaLista[]): { daLoja: number; entre: number[] } | null {
  const daLoja = ns[0].pronto.km;
  const entre: number[] = [];
  for (let i = 1; i < ns.length; i++) {
    const [de, ate] = [ns[i - 1].ponto, ns[i].ponto];
    const km = de && ate ? l.km?.(de, ate) ?? null : null;
    if (km == null) return null;
    entre.push(km);
  }
  return daLoja == null || ns.some((n) => !n.ponto) ? null : { daLoja, entre };
}

/** A hora de cada porta, contada para trás da última, que é a do preço. */
export function horasDasPortas(l: Pick<LojaLida, 'km' | 'ritmo'>, ns: readonly NaLista[], q: Pick<PrecoInteiro, 'chegaEm'>): Date[] {
  const caminho = ns.length > 1 ? oCaminho(l, ns) : null;
  if (!caminho) return ns.map(() => q.chegaEm);
  const portas = chegadas(0, caminho.daLoja, caminho.entre, l.ritmo ?? RITMO_PADRAO);
  return portas.map((m) => new Date(q.chegaEm.getTime() - (portas[portas.length - 1] - m) * 60_000));
}

/** O pedido que nunca vai com o de fora, com o motivo que a pessoa lê. A mesma régua no preço, no pedido do gerente, no chamado e no "Esperar". */
export function motivoDeNaoChamar(n: NaLista): void {
  const { pedido: p, pronto } = n;
  if (n.situacao === 'chamada') throw conflito('Já tem um entregador de fora com este pedido.', 'JA_TEM_CORRIDA');
  if (pronto.receber) throw conflito('O cliente paga na porta. Este pedido só vai com os da casa.', 'A_RECEBER');
  if (pronto.deFora) throw conflito('Pedido de outro aplicativo não vai com o entregador de fora.', 'PEDIDO_DE_FORA');
  if (p.entregador) throw conflito(`O pedido já está com ${p.entregador.nome ?? 'um entregador da casa'}.`, 'JA_TEM_QUEM_LEVA');
  if (n.situacao === 'casa' && n.daCasa?.ok) throw conflito('Um entregador da casa chega a tempo neste pedido.', 'TEM_DA_CASA');
  if (n.falta === 'hora') throw conflito('Este pedido não tem hora prometida. Informe o tempo de entrega em Delivery › Configurações.', 'SEM_HORA');
  if (n.falta === 'distancia' || !n.ponto) throw conflito('O endereço deste pedido não foi achado no mapa.', 'SEM_PONTO');
  if (n.faltaDado.length) throw recusa(`Para um de fora levar, falta ${n.faltaDado.join(', ')}.`, 'FALTA_DADO', { falta: n.faltaDado });
}

function podePerguntar(q: PrecoGuardado | undefined, agora: Date): boolean {
  if (!q) return true;
  const idade = agora.getTime() - q.pedidoEm.getTime();
  return q.recusa ? idade >= Math.max(ENTRE_PEDIDOS_MS, esperaDaRecusa(q)) : idade >= PRECO_NOVO_MS;
}
