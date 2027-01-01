import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { lerAjuste, lerPrecos, type PrecoGuardado, type ServicoNaLoja } from './banco';
import { conflito, exigirGestao, exigirLigado, exigirLojas, linhas, naoAchei, recusa, type Loja } from './comum';
import { PrecosDto } from './dto/entregador-de-fora.dto';
import { esperaDaRecusa, ListaDoDeForaService, type NaLista } from './lista.service';
import { PortaDoIfoodService } from './porta.service';

/** Preços pedidos de uma vez, e quanto esperar para pedir de novo o do mesmo pedido. */
const DE_UMA_VEZ = 6;
const ENTRE_PEDIDOS_MS = 60_000;
/** Já tem um preço desta idade: a tela não pergunta outro sozinha. */
const PRECO_NOVO_MS = 4 * 60_000;
const DIAS_DO_PRECO = 30;

/** O preço de agora, ou por que não há. */
export type PrecoDeAgora = { ok: true; id: string; cotacaoId: string; centavos: number; valeAte: Date; chegaEm: Date } | { ok: false; frase: string; /** A recusa é da loja inteira: não adianta perguntar dos outros pedidos agora. */ daLoja: boolean };

/**
 * OS PREÇOS. Só se pergunta do pedido que ninguém da casa leva a tempo (EF-4), ou do que a pessoa pediu quando o Regem não sabe a hora de volta
 * dos da casa. Ao serviço vai o ponto do mapa, e nada mais: o nome e o telefone só vão no chamado.
 */
@Injectable()
export class PrecosDoDeForaService {
  private readonly log = new Logger('EntregadorDeFora');
  /** Duas telas abertas não perguntam duas vezes. Perdido num reinício, o que segura é a hora do último preço, no banco. */
  private readonly perguntando = new Map<string, Promise<PrecoDeAgora>>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly lista: ListaDoDeForaService,
    private readonly porta: PortaDoIfoodService,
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
      if (pedidoId) {
        const n = l.pedidos.find((x) => x.pedido.id === pedidoId);
        if (!n) continue;
        achou = true;
        this.conferir(n, l.servico);
        if (await this.faz(u.tenantId, n.pedido.id, agora)) continue; // perguntou agora há pouco: vale a resposta guardada
        await this.perguntar(u.tenantId, loja, n, agora);
        perguntou++;
        break;
      }
      if (!l.servico.ligado) continue;
      const ultimos = await lerPrecos(this.db, u.tenantId, l.pedidos.map((n) => n.pedido.id), new Date(agora.getTime() - 15 * 60_000));
      const daLoja = [...ultimos.values()].find((q) => q.recusa?.startsWith('loja:') && agora.getTime() - q.pedidoEm.getTime() < esperaDaRecusa(q));
      if (daLoja) continue;
      const faltam = l.pedidos.filter((n) => ['sem_preco', 'fora', 'teto', 'tarde'].includes(n.situacao) && !n.faltaDado.length && podePerguntar(ultimos.get(n.pedido.id), agora)).slice(0, DE_UMA_VEZ - perguntou);
      for (const n of faltam) {
        const r = await this.perguntar(u.tenantId, loja, n, agora);
        perguntou++;
        if (!r.ok && r.daLoja) break;
      }
    }
    if (pedidoId && !achou) throw naoAchei('Este pedido não está mais esperando entregador.', 'PEDIDO_SAIU');
    return { perguntou, lista: await this.lista.ver(u, unidade, agora) };
  }

  /** O que impede de perguntar o preço de um pedido, com o motivo. */
  private conferir(n: NaLista, servico: ServicoNaLoja): void {
    motivoDeNaoChamar(n);
    if (!servico.ligado) throw conflito('Nenhum serviço de entrega está ligado nesta loja.', 'SEM_SERVICO');
  }

  private async faz(tenantId: string, pedidoId: string, agora: Date): Promise<boolean> {
    const q = (await lerPrecos(this.db, tenantId, [pedidoId], new Date(agora.getTime() - ENTRE_PEDIDOS_MS))).get(pedidoId);
    return !!q;
  }

  /** Pergunta ao serviço e guarda a resposta, seja qual for. */
  perguntar(tenantId: string, loja: Pick<Loja, 'id'>, n: Pick<NaLista, 'pedido' | 'ponto'>, agora = new Date()): Promise<PrecoDeAgora> {
    const ja = this.perguntando.get(n.pedido.id);
    if (ja) return ja;
    const p = this.umPreco(tenantId, loja.id, n, agora).finally(() => this.perguntando.delete(n.pedido.id));
    this.perguntando.set(n.pedido.id, p);
    return p;
  }

  private async umPreco(tenantId: string, lojaId: string, n: Pick<NaLista, 'pedido' | 'ponto'>, agora: Date): Promise<PrecoDeAgora> {
    if (!n.ponto) return { ok: false, frase: 'O endereço deste pedido não foi achado no mapa.', daLoja: false };
    const r = await this.porta.preco(tenantId, lojaId, n.ponto);
    if (!r.ok) {
      await this.db.execute(sql`
        insert into entrega_fora_preco (tenant_id, unidade_id, servico, pedidos, recusa, motivo, pedido_em)
        values (${tenantId}::uuid, ${lojaId}::uuid, 'ifood', array[${n.pedido.id}::uuid], ${r.recusa ? `${r.recusa.da}:${r.recusa.codigo}` : 'loja:SEM_RESPOSTA'}, ${r.frase}, ${agora.toISOString()}::timestamptz)`);
      if (r.recusa && r.semServico) await this.anotarServico(tenantId, lojaId, 'sem_servico', r.frase);
      return { ok: false, frase: r.frase, daLoja: r.recusa?.da !== 'pedido' };
    }
    const c = r.cotacao;
    const chegaEm = new Date(agora.getTime() + c.entregaMaxS * 1000);
    const [l] = linhas(
      await this.db.execute(sql`
        insert into entrega_fora_preco (tenant_id, unidade_id, servico, pedidos, cotacao_id, centavos, vale_ate, chega_em, pedido_em)
        values (${tenantId}::uuid, ${lojaId}::uuid, 'ifood', array[${n.pedido.id}::uuid], ${c.cotacaoId}, ${c.centavos}::int, ${c.valeAte.toISOString()}::timestamptz,
                ${chegaEm.toISOString()}::timestamptz, ${agora.toISOString()}::timestamptz)
        returning id::text as id`),
    );
    await this.anotarServico(tenantId, lojaId, 'pronto', null);
    // O preço só serve enquanto o pedido espera: os de mais de um mês desta loja saem.
    await this.db
      .execute(sql`delete from entrega_fora_preco where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and pedido_em < ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DO_PRECO}::int)`)
      .catch(() => this.log.warn('os preços antigos não saíram agora'));
    return { ok: true, id: l.id, cotacaoId: c.cotacaoId, centavos: c.centavos, valeAte: c.valeAte, chegaEm };
  }

  /** O que o serviço respondeu por último nesta loja. Só na loja que o presidente ligou, e só quando mudou. */
  private async anotarServico(tenantId: string, lojaId: string, resposta: 'pronto' | 'sem_servico', motivo: string | null): Promise<void> {
    await this.db
      .execute(sql`
        update entrega_fora_servico set resposta = ${resposta}, motivo = ${motivo}, conferido_em = clock_timestamp(), updated_at = clock_timestamp()
         where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and servico = 'ifood' and ligado
           and (resposta is distinct from ${resposta} or motivo is distinct from ${motivo})`)
      .catch(() => this.log.warn('a resposta do serviço de entrega não foi anotada na loja'));
  }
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
