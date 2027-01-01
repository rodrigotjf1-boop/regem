import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { fusoValido } from '../../common/dia-util';
import { entregadorDeForaLigado } from '../../common/entregador-de-fora';
import { prazoParaOAcompanhar } from '../../common/prazo-do-pedido';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerAjuste, lerCorridas, lerGasto, lerPrecos, lerRecados, lerServicos, MINUTOS_DO_PRECO, type Ajuste, type Corrida, type PrecoGuardado, type Recado, type ServicoNaLoja } from './banco';
import { diaDaLoja, ehPresidente, exigirGestao, exigirLigado, exigirLojas, NOME_DO_SERVICO, uuids, veValores, type Loja } from './comum';
import { doMinuto, NA_PORTA, noMinuto, ofertas, ondeVai, ORDEM, plano, RITMO_PADRAO, semOsDeFora, viagem, type Falta, type Oferta, type Plano, type Pronto, type Ritmo, type Situacao } from './contas';
import { oQueFalta, type DadoQueFalta } from './corpo-do-ifood';
import { DaCasaService, type Pessoa } from './da-casa.service';
import { MapaDaEntregaService, type Ponto } from './mapa.service';
import { lerPedidos, prontosDaLoja, type PedidoLido } from './pedidos.leitura';

/** Depois de uma recusa deste pedido, ou da loja inteira, quanto esperar antes de o Regem perguntar de novo sozinho. */
const MINUTOS_DA_RECUSA = { pedido: 5, loja: 2 } as const;

/** `chamada`: há uma corrida na rua com ele. As outras são as de `contas.ts`. */
export type SituacaoNaLista = Situacao | 'chamada';
const ONDE: Readonly<Record<SituacaoNaLista, number>> = { ...ORDEM, chamada: 5.5 };
/** O que pede uma pessoa primeiro, entre todas as lojas de quem vê; depois, a hora prometida. No empate fica a ordem da leitura, a de quem pediu antes (ERR-2162). */
const naOrdem = (x: NaLista, y: NaLista): number => ONDE[x.situacao] - ONDE[y.situacao] || (x.pronto.prometido ?? 1e12) - (y.pronto.prometido ?? 1e12) || x.pronto.pronto - y.pronto.pronto;

export type NaLista = {
  pedido: PedidoLido;
  pronto: Pronto;
  ponto: Ponto | null;
  situacao: SituacaoNaLista;
  falta: Falta | null;
  daCasa: Plano | null;
  ofertas: Oferta[];
  /** O serviço não deu preço, e o porquê. */
  semPreco: PrecoGuardado | null;
  /** O que falta no cadastro para o de fora levar. */
  faltaDado: DadoQueFalta[];
  recado: Recado | null;
  corrida: Corrida | null;
  /** A última corrida que acabou sem entregar: ninguém aceitou, voltou, foi cancelada ou recusada. */
  ultima: Corrida | null;
};
export type LojaLida = { loja: Loja; dia: string; pessoas: Pessoa[]; ritmo: Ritmo | null; temPonto: boolean; ajuste: Ajuste; servico: ServicoNaLoja; gasto: { centavos: number; corridas: number }; pedidos: NaLista[] };

/**
 * DELIVERY › PAINEL › QUEM LEVA? (EF1). Quem da casa chega a tempo em cada pedido pronto e, para o que ninguém chega, os preços que já
 * chegaram. Só lê: não pergunta preço a ninguém, não chama e não despacha.
 */
@Injectable()
export class ListaDoDeForaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly casa: DaCasaService,
    private readonly mapa: MapaDaEntregaService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar qualquer coisa daqui. */
  disponivel(u: Pick<AuthUser, 'categoria'>): { ligado: boolean; podeChamar: boolean } {
    const ligado = entregadorDeForaLigado() && (u.categoria === 'presidente' || u.categoria === 'gerente');
    return { ligado, podeChamar: ligado && ehPresidente(u) };
  }

  /** Uma loja, com tudo o que as outras peças precisam. Os valores em R$ saem na resposta só para quem os vê (`ver`). */
  async daLoja(tenantId: string, loja: Loja, agora: Date, ajuste?: Ajuste): Promise<LojaLida> {
    const dia = diaDaLoja(loja, agora);
    const minuto = noMinuto(agora);
    const a = ajuste ?? (await lerAjuste(this.db, tenantId));
    const [lidos, equipe, servicos, gasto] = await Promise.all([
      lerPedidos(this.db, prontosDaLoja(tenantId, loja, agora)),
      this.casa.equipe(tenantId, loja, agora),
      lerServicos(this.db, tenantId, [loja.id]),
      lerGasto(this.db, tenantId, loja, dia),
    ]);
    const ids = lidos.map((p) => p.id);
    const [prazos, precos, recados, corridas, pontos] = await Promise.all([
      prazoParaOAcompanhar(this.db, tenantId, lidos, agora),
      lerPrecos(this.db, tenantId, ids, new Date(agora.getTime() - MINUTOS_DO_PRECO * 60_000)),
      lerRecados(this.db, tenantId, ids),
      ids.length
        ? lerCorridas(this.db, sql`c.tenant_id = ${tenantId}::uuid and exists (select 1 from entrega_fora_corrida_pedido x where x.corrida_id = c.id and x.tenant_id = c.tenant_id and x.pedido_id in (${uuids(ids)}))`)
        : Promise.resolve([] as Corrida[]),
      this.mapa.pontos(tenantId, ids),
    ]);
    const km = equipe.loja ? await this.mapa.distancias([equipe.loja, ...pontos.values()]) : null;
    const ritmo = equipe.ritmo ?? RITMO_PADRAO;

    // Da mais nova à mais velha: a primeira de cada pedido é a que vale.
    const corridaDe = new Map<string, Corrida>();
    for (const c of corridas) for (const p of c.pedidos) if (!corridaDe.has(p.id)) corridaDe.set(p.id, c);

    const base = lidos.map((pedido) => {
      const ponto = pontos.get(pedido.id) ?? null;
      const ate = prazos.get(pedido.id)?.prometidoAte ?? null;
      const ultima = corridaDe.get(pedido.id) ?? null;
      const viva = ultima?.pedidos.some((p) => p.id === pedido.id && p.viva) ? ultima : null;
      const pronto: Pronto = {
        id: pedido.id, lojaId: loja.id, pronto: noMinuto(pedido.prontoEm ?? agora), prometido: ate ? noMinuto(ate) : null,
        km: km && equipe.loja && ponto ? km(equipe.loja, ponto) : null, receber: pedido.receber != null, deFora: !pedido.daCasa,
      };
      return { pedido, ponto, pronto, viva, ultima: viva ? null : ultima, recado: recados.get(pedido.id) ?? null };
    });

    // O que já tem dono ocupa o dono: quem leu o QR do pedido, e quem a loja resolveu esperar.
    const casa = equipe.pessoas.map((e) => ({ ...e }));
    const planos = new Map<string, Plano>();
    const donoDe = (b: (typeof base)[number]): string | null => b.pedido.entregador?.id ?? (b.recado?.tipo === 'esperar' ? b.recado.colaboradorId : null);
    const comDono = base.filter((b) => !b.viva && donoDe(b)).sort((x, y) => (x.pronto.prometido ?? 1e12) - (y.pronto.prometido ?? 1e12) || (x.pedido.id < y.pedido.id ? -1 : 1));
    for (const b of comDono) {
      const e = casa.find((x) => x.id === donoDe(b));
      if (!e || e.volta == null) continue;
      if (b.pronto.km == null) {
        e.volta = null; // leva um pedido sem distância: não dá para dizer quando fica livre
        continue;
      }
      const ida = viagem(b.pronto.km, ritmo);
      const sai = Math.max(minuto, e.volta);
      const atraso = b.pronto.prometido == null ? 0 : sai + ida - b.pronto.prometido;
      planos.set(b.pedido.id, { quem: e.id, sai, chega: sai + ida, ok: atraso <= 0, atraso });
      e.volta = sai + 2 * ida + NA_PORTA;
    }
    const livres = base.filter((b) => !b.viva && !donoDe(b));
    for (const [id, p] of plano(minuto, casa, livres.map((b) => b.pronto), ritmo)) planos.set(id, p);

    const pedidos = base.map((b): NaLista => {
      const { pedido, pronto, ponto, recado, ultima } = b;
      const daCasa = planos.get(pedido.id) ?? null;
      const so = (situacao: SituacaoNaLista, falta: Falta | null = null): NaLista => ({ pedido, pronto, ponto, situacao, falta, daCasa, ofertas: [], semPreco: null, faltaDado: [], recado, corrida: b.viva, ultima });
      if (b.viva) return { ...so('chamada'), daCasa: null };
      if (donoDe(b)) return so('casa');
      const antes = semOsDeFora(minuto, pronto, daCasa ?? undefined, casa, a.esperaMin);
      if (antes.situacao === 'casa' || antes.falta === 'hora' || antes.falta === 'distancia') return so(antes.situacao, antes.falta);
      const faltaDado = oQueFalta({ ...pedido.destino, lat: ponto?.lat ?? null, lng: ponto?.lng ?? null });
      const q = precos.get(pedido.id) ?? null;
      const vale = q && q.centavos != null && q.chegaEm && q.valeAte && q.valeAte > agora ? q : null;
      const of = vale
        ? ofertas(pronto, [{
            id: vale.id, servico: vale.servico, centavos: vale.centavos!,
            // O preço é de uns minutos atrás: a hora de chegar anda com o relógio.
            naLoja: vale.lojaEm ? minuto + Math.round((vale.lojaEm.getTime() - vale.pedidoEm.getTime()) / 60_000) : null,
            chega: minuto + Math.ceil((vale.chegaEm!.getTime() - vale.pedidoEm.getTime()) / 60_000),
          }], a.tetoPedido)
        : [];
      const s = ondeVai(antes, of);
      return { ...so(s.situacao, s.falta), ofertas: of, semPreco: q?.recusa && agora.getTime() - q.pedidoEm.getTime() < esperaDaRecusa(q) ? q : null, faltaDado };
    });
    pedidos.sort(naOrdem);
    return { loja, dia, pessoas: equipe.pessoas, ritmo: equipe.ritmo, temPonto: !!equipe.loja, ajuste: a, servico: servicos.get(loja.id)!, gasto, pedidos };
  }

  async ver(u: AuthUser, unidade: string | null, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const lojas = await exigirLojas(this.db, u, unidade);
    const ajuste = await lerAjuste(this.db, u.tenantId);
    const lidas: LojaLida[] = [];
    for (const loja of lojas) lidas.push(await this.daLoja(u.tenantId, loja, agora, ajuste));
    const valores = veValores(u);
    const reais = (c: number | null): number | null => (valores ? c : null);
    const hora = (m: number | null): string | null => (m == null ? null : doMinuto(m).toISOString());
    return {
      agora: agora.toISOString(),
      valores,
      podeChamar: ehPresidente(u),
      ajustes: { esperaMin: ajuste.esperaMin, oferecerPix: ajuste.oferecerPix, tetoPedido: reais(ajuste.tetoPedido), tetoDia: reais(ajuste.tetoDia) },
      lojas: lidas.map((l) => ({
        id: l.loja.id, nome: l.loja.nome, fuso: fusoValido(l.loja.fuso), temPonto: l.temPonto, gasto: reais(l.gasto.centavos), corridas: l.gasto.corridas, resta: reais(Math.max(0, ajuste.tetoDia - l.gasto.centavos)),
        servico: { id: l.servico.servico, nome: NOME_DO_SERVICO[l.servico.servico], ligado: l.servico.ligado, resposta: l.servico.resposta, motivo: l.servico.motivo },
      })),
      casa: lidas.flatMap((l) => l.pessoas.map((e) => ({ id: e.id, nome: e.nome, lojaId: e.lojaId, situacao: e.situacao, volta: e.situacao === 'volta' ? hora(e.volta) : null, como: e.como }))),
      pedidos: lidas.flatMap((l) => l.pedidos.map((n) => ({ l, n }))).sort((x, y) => naOrdem(x.n, y.n)).map(({ l, n }) => {
        const quem = l.pessoas.find((e) => e.id === (n.daCasa?.quem ?? n.pedido.entregador?.id ?? n.recado?.colaboradorId));
        return {
          id: n.pedido.id, numero: n.pedido.numero, bairro: n.pedido.bairro, canal: n.pedido.canal, lojaId: l.loja.id, voltou: n.pedido.status === 'despachado',
          prontoEm: n.pedido.prontoEm?.toISOString() ?? null, prometidoEm: hora(n.pronto.prometido), km: n.pronto.km == null ? null : Math.round(n.pronto.km * 10) / 10,
          situacao: n.situacao, falta: n.falta, deFora: n.pronto.deFora,
          receber: n.pedido.receber == null ? null : { centavos: n.pedido.receber, forma: n.pedido.forma }, taxa: reais(n.pedido.taxaCentavos),
          leva: n.pedido.entregador ? n.pedido.entregador.nome : null,
          daCasa: n.daCasa ? { id: n.daCasa.quem, nome: quem?.nome ?? '', sai: hora(n.daCasa.sai), chega: hora(n.daCasa.chega), ok: n.daCasa.ok, atrasoMin: Math.max(0, n.daCasa.atraso) } : null,
          ofertas: n.ofertas.map((o) => ({
            precoId: o.id, servico: NOME_DO_SERVICO[o.servico as keyof typeof NOME_DO_SERVICO] ?? o.servico, centavos: reais(o.centavos), naLoja: hora(o.naLoja), chega: hora(o.chega), ok: o.ok, cabe: o.cabe,
            atrasoMin: n.pronto.prometido == null ? 0 : Math.max(0, o.chega - n.pronto.prometido),
          })),
          semPreco: n.semPreco ? { motivo: n.semPreco.motivo, em: n.semPreco.pedidoEm.toISOString() } : null,
          faltaDado: n.faltaDado,
          recado: n.recado ? { tipo: n.recado.tipo, quem: n.recado.quem, em: n.recado.em, precoId: n.recado.precoId, centavos: reais(n.recado.centavos), colaborador: n.recado.colaborador, chega: n.recado.chegaEm } : null,
          corrida: n.corrida ? { id: n.corrida.id, situacao: n.corrida.situacao, entregador: n.corrida.entregador, chega: n.corrida.prevChegaEm.toISOString(), centavos: reais(n.corrida.centavos) } : null,
          ultimaCorrida: n.ultima ? { id: n.ultima.id, situacao: n.ultima.situacao, motivo: n.ultima.motivo } : null,
        };
      }),
    };
  }
}

/** Quanto vale uma recusa: a da loja inteira passa antes (a frota volta), a do pedido é do endereço dele. */
export function esperaDaRecusa(q: Pick<PrecoGuardado, 'recusa'>): number {
  return MINUTOS_DA_RECUSA[String(q.recusa).startsWith('loja:') ? 'loja' : 'pedido'] * 60_000;
}
