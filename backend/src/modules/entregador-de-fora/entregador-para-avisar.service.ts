import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { entregadorDeForaLigado } from '../../common/entregador-de-fora';
import type { AreaQueAvisa, AvisoPeloMister, AvisosDaEmpresa } from '../../common/pelo-mister';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import type { Fato } from '../mister/autorizacoes/fatos';
import { lerAjuste, lerCorridas, lerPreco, type Ajuste, type Corrida, type PrecoGuardado } from './banco';
import { linhas, lojasDaEmpresa, semOsDados, uuids, type Loja } from './comum';
import { noMinuto } from './contas';
import { daCorridaViva, daLoja, esperaDesde, MINUTOS_DE_NOVIDADE } from './entregador-a-avisar';
import { aOferta, cabeNoDia, numeroDe, oPedidoDoGerente, quemPediu } from './entregador-proposto';
import { ListaDoDeForaService, type LojaLida } from './lista.service';
import { corridasDaFrase, type DoPedidoDeFora } from './para-a-frase';
import { HORAS_DO_PRONTO } from './pedidos.leitura';
import { PrecosDoDeForaService } from './precos.service';
import { aQuemPerguntar, perguntarOsPrecos } from './servico-na-conversa';

// O QUE O ENTREGADOR DE FORA TEM A AVISAR (EF4) — a leitura. As frases e os botões estão em `entregador-a-avisar.ts`; quem escolhe a quem e manda é o
// Mister. Não chama ninguém.
//
//  • Com a tela fechada ninguém pergunta preço: aqui se pergunta, só do pedido que ninguém da casa leva a tempo, na primeira hora dele, e nunca enquanto
//    vale uma recusa do serviço.
//  • A leitura é de agora: nada fica guardado de uma volta para a outra. Uma empresa que falhou fica como está, e não segura as outras.

const EMPRESAS_JUNTAS = 3;
/** Preços pedidos por loja em cada volta. */
const PRECOS_POR_VOLTA = 6;
/** A corrida que ninguém fechou num dia já não é de hoje. */
const HORAS_DA_CORRIDA_VIVA = 24;

@Injectable()
export class EntregadorParaAvisarService implements AreaQueAvisa {
  private readonly log = new Logger('EntregadorDeFora');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly lista: ListaDoDeForaService,
    private readonly precos: PrecosDoDeForaService,
  ) {}

  async ler(empresas: readonly string[] | null, agora: Date): Promise<{ empresas: AvisosDaEmpresa[]; naoLidas: string[] } | null> {
    if (!entregadorDeForaLigado()) return null;
    const lojas = await this.lojasComPedido(empresas, agora);
    const vivas = await lerCorridas(
      this.db,
      sql`c.fim_em is null and c.pediu_em > ${agora.toISOString()}::timestamptz - make_interval(hours => ${HORAS_DA_CORRIDA_VIVA}::int) ${empresas ? sql`and c.tenant_id in (${uuids(empresas)})` : sql``}`,
    );
    const quais = [...new Set([...lojas.keys(), ...vivas.map((c) => c.tenantId)])].sort();
    const fora = { empresas: [] as AvisosDaEmpresa[], naoLidas: [] as string[] };
    await porEmpresaComLimite(quais.map((tenantId) => ({ tenantId })), EMPRESAS_JUNTAS, async ({ tenantId }) => {
      try {
        fora.empresas.push({ tenantId, lidaEm: agora.getTime(), avisos: await this.daEmpresa(tenantId, lojas.get(tenantId) ?? [], vivas.filter((c) => c.tenantId === tenantId), agora) });
      } catch (e) {
        this.log.warn(`avisos do entregador de fora: não li uma empresa nesta volta (${semOsDados(e)})`);
        fora.naoLidas.push(tenantId);
      }
    });
    return fora;
  }

  async reler(tenantId: string, agora: Date): Promise<AvisosDaEmpresa | null> {
    const r = await this.ler([tenantId], agora);
    return r?.naoLidas.length ? null : (r?.empresas[0] ?? { tenantId, lidaEm: agora.getTime(), avisos: [] });
  }

  private async daEmpresa(tenantId: string, ids: readonly string[], vivas: readonly Corrida[], agora: Date): Promise<AvisoPeloMister[]> {
    const todas = await lojasDaEmpresa(this.db, tenantId);
    const avisos: AvisoPeloMister[] = [];
    if (ids.length) {
      const ajuste = await lerAjuste(this.db, tenantId);
      for (const loja of todas.filter((l) => ids.includes(l.id))) {
        const l = await this.comPreco(tenantId, loja, agora, ajuste);
        const recusadas = l.pedidos.flatMap((n) => (n.ultima?.situacao === 'recusada' ? [n.ultima.id] : []));
        avisos.push(...daLoja(l, { negados: await this.negados(tenantId, l), vistos: await this.vistos(tenantId, l), pelaFrase: await corridasDaFrase(this.db, tenantId, recusadas), agora }));
      }
    }
    return [...avisos, ...vivas.flatMap((c) => daCorridaViva({ loja: todas.find((l) => l.id === c.lojaId) ?? { id: c.lojaId, nome: '', fuso: null, sozinha: false } }, c, agora) ?? [])];
  }

  /**
   * Os pedidos que a frase assinada pode resolver: ninguém da casa chega a tempo, o de fora chega, e o preço de agora cabe nos tetos da loja. Do mais
   * antigo ao mais novo. O pedido em que alguém já disse "não", ou que já teve uma corrida, é de uma pessoa.
   */
  async fatosDaFrase(tenantId: string, lojas: readonly Loja[], agora: Date): Promise<Fato[]> {
    if (!entregadorDeForaLigado()) return [];
    const comPedido = (await this.lojasComPedido([tenantId], agora)).get(tenantId) ?? [];
    const fatos: Fato[] = [];
    for (const loja of lojas.filter((l) => comPedido.includes(l.id))) {
      try {
        const l = await this.comPreco(tenantId, loja, agora);
        const negados = await this.negados(tenantId, l);
        for (const n of l.pedidos) {
          const o = n.situacao === 'fora' && !n.ultima && !negados.has(n.pedido.id) && noMinuto(agora) - esperaDesde(n) <= MINUTOS_DE_NOVIDADE ? aOferta(l, n) : null;
          if (!o || !n.pedido.prontoEm || !cabeNoDia(l, o.centavos)) continue;
          const numero = numeroDe(n.pedido), r = oPedidoDoGerente(n);
          fatos.push({
            chave: `de_fora:${n.pedido.id}`, em: n.pedido.prontoEm.toISOString(), unidadeId: loja.id, oQue: `Pedido ${numero}`, aviso: { tipo: 'pedido_sem_quem_leve', chave: `fora:${n.pedido.id}` },
            dados: { pedidoId: n.pedido.id, precoId: o.id, servico: o.servico, centavos: o.centavos, numero, ...(r ? { recadoId: r.id } : {}), ...quemPediu(r, numero) } satisfies DoPedidoDeFora,
          });
        }
      } catch (e) {
        this.log.warn(`a frase do entregador de fora: não li uma loja nesta volta (${semOsDados(e)})`);
      }
    }
    return fatos;
  }

  /** A loja como a tela a vê, com o preço de agora do que ninguém da casa leva a tempo. */
  async comPreco(tenantId: string, loja: Loja, agora: Date, ajuste?: Ajuste): Promise<LojaLida> {
    const l = await this.lista.daLoja(tenantId, loja, agora, ajuste);
    const minuto = noMinuto(agora);
    const faltam = l.pedidos.filter((n) => minuto - esperaDesde(n) <= MINUTOS_DE_NOVIDADE && aQuemPerguntar(l, n).length).slice(0, PRECOS_POR_VOLTA);
    return (await perguntarOsPrecos(this.precos, tenantId, l, faltam, agora)) ? this.lista.daLoja(tenantId, loja, agora, ajuste) : l;
  }

  /** As lojas com um serviço de entrega ligado e pedido pronto agora: o resto da leitura é só delas. */
  async lojasComPedido(empresas: readonly string[] | null, agora: Date): Promise<Map<string, string[]>> {
    const lidas = linhas(
      await this.db.execute(sql`
        select distinct s.tenant_id::text as "tenantId", s.unidade_id::text as id
          from entrega_fora_servico s
          join empresa e on e.id = s.tenant_id and e.deleted_at is null
         where s.ligado ${empresas ? sql`and s.tenant_id in (${uuids(empresas)})` : sql``}
           and exists (select 1 from pedido_externo p
                        where p.tenant_id = s.tenant_id and (p.unidade_id = s.unidade_id or p.unidade_id is null) and p.deleted_at is null and p.tipo = 'entrega' and p.status in ('pronto', 'despachado')
                          and p.pronto_em > ${agora.toISOString()}::timestamptz - make_interval(hours => ${HORAS_DO_PRONTO}::int))
         order by 1, 2`),
    );
    const m = new Map<string, string[]>();
    for (const l of lidas) m.set(l.tenantId, [...(m.get(l.tenantId) ?? []), l.id]);
    return m;
  }

  /** Os pedidos em que o presidente já respondeu "agora não": não se pergunta de novo por eles. */
  private async negados(tenantId: string, l: LojaLida): Promise<ReadonlySet<string>> {
    if (!l.pedidos.length) return new Set();
    const lidos = linhas(
      await this.db.execute(sql`
        select distinct pedido_id::text as id from entrega_fora_recado
         where tenant_id = ${tenantId}::uuid and fim = 'nao' and pedido_id in (${uuids(l.pedidos.map((n) => n.pedido.id))})`),
    );
    return new Set(lidos.map((x) => String(x.id)));
  }

  /** O preço que o gerente viu quando pediu: vale enquanto não há o de agora, e diz se ele pediu um pedido ou os dois na mesma corrida. */
  private async vistos(tenantId: string, l: LojaLida): Promise<ReadonlyMap<string, PrecoGuardado>> {
    const m = new Map<string, PrecoGuardado>();
    for (const id of new Set(l.pedidos.flatMap((n) => oPedidoDoGerente(n)?.precoId ?? []))) {
      const q = await lerPreco(this.db, tenantId, id);
      if (q) m.set(q.id, q);
    }
    return m;
  }
}
