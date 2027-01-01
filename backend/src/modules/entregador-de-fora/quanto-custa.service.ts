import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { fusoValido } from '../../common/dia-util';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { EntregadorService } from '../entregador/entregador.service';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { diaDaLoja, exigirGestao, exigirLigado, exigirLojas, linhas, veValores, type Loja } from './comum';
import { SEMANAS_QUE_BASTAM, vira } from './contas';
import { QuantoCustaDto } from './dto/entregador-de-fora.dto';

/** O que saiu do banco para uma loja. Dinheiro em centavos. */
export type Lido = {
  /** As que levaram um pedido (entregues e voltadas), por dia de trabalho. `entregas`: dois pedidos na mesma corrida são duas. */
  corridas: { dia: string; centavos: number; entregas: number }[];
  /** A taxa de entrega dos pedidos delas, cada pedido uma vez. */
  taxa: number;
  /** Canceladas depois do aceite: o valor está para conferir no Portal. */
  aConferir: number;
  primeira: string | null;
  casa: { entregas: number; noites: number; custo: number; pagas: number };
  /** O que um a mais da casa ganha pela regra da loja: por noite e por entrega. */
  umAMais: { diaria: number; porEntrega: number };
};

const diaDaSemana = (dia: string): number => new Date(`${dia}T12:00:00Z`).getUTCDay();
/** Quantas vezes este dia da semana caiu de `de` até a véspera de `ate`. */
export function quantasNoites(dia: number, de: string, ate: string): number {
  const dias = Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);
  const primeiro = (dia - diaDaSemana(de) + 7) % 7;
  return dias > primeiro ? Math.floor((dias - 1 - primeiro) / 7) + 1 : 0;
}

/** A conta de uma loja. Com menos de 4 semanas de corridas, não compara: um mês ruim não decide uma contratação. */
export function contaDaLoja(l: Lido, hoje: string, semanas: number) {
  const n = l.corridas.length;
  const centavos = l.corridas.reduce((s, c) => s + c.centavos, 0);
  // Por entrega, como o da casa: dois pedidos na mesma corrida são duas entregas, na média e na conta de quantas a loja pede por noite.
  const entregas = l.corridas.reduce((s, c) => s + c.entregas, 0);
  const medio = entregas ? Math.round(centavos / entregas) : null;
  const dias = [0, 1, 2, 3, 4, 5, 6]
    .map((dia) => {
      const dele = l.corridas.filter((c) => diaDaSemana(c.dia) === dia);
      return { dia, corridas: dele.length, entregas: dele.reduce((s, c) => s + c.entregas, 0) };
    })
    .filter((d) => d.corridas)
    .sort((a, b) => b.entregas - a.entregas || a.dia - b.dia);
  const historia = l.primeira ? Math.floor((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${l.primeira}T12:00:00Z`)) / 604_800_000) : 0;
  const basta = historia >= SEMANAS_QUE_BASTAM && n > 0;
  const aPartirDe = basta && l.umAMais.diaria > 0 ? vira(l.umAMais.diaria, medio!, l.umAMais.porEntrega) : null;
  // Só as noites em que a loja já chamava um de fora: com 5 semanas de corridas, a conta de 12 semanas não divide por 12.
  const inicio = somarDias(hoje, -7 * semanas);
  const noites = basta ? quantasNoites(dias[0].dia, l.primeira! > inicio ? l.primeira! : inicio, hoje) : 0;
  const porNoite = basta ? Math.round((dias[0].entregas / noites) * 100) / 100 : null;
  return {
    deFora: { corridas: n, entregas, centavos, medio, taxa: l.taxa, pos: centavos - l.taxa, aConferir: l.aConferir },
    daCasa: { entregas: l.casa.entregas, noites: l.casa.noites, pagas: l.casa.pagas, porEntrega: l.casa.entregas ? Math.round(l.casa.custo / l.casa.entregas) : null },
    dias, semanasDeHistoria: historia, basta,
    // `nunca`: a corrida de fora sai por menos que o valor de uma entrega do da casa. `semDiaria`: falta o cadastro para comparar.
    umAMais: basta ? { ...l.umAMais, dia: dias[0].dia, porNoite: porNoite!, aPartirDe, vale: aPartirDe != null && porNoite! >= aPartirDe, motivo: l.umAMais.diaria <= 0 ? ('sem_diaria' as const) : aPartirDe == null ? ('nunca' as const) : null } : null,
  };
}

/**
 * DELIVERY › RELATÓRIOS DE ENTREGA › DE FORA (EF1). O de fora, pelo preço de cada corrida; o da casa, pelo que já foi pago a cada um em
 * Delivery › Entregadores e, no que ainda não foi, pela regra cadastrada lá: a conta é a do pagamento (`EntregadorService`), nunca outra.
 */
@Injectable()
export class QuantoCustaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly entregador: EntregadorService,
  ) {}

  async ver(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const semanas = Number(lerPelaPorta(QuantoCustaDto, consulta ?? {}).semanas ?? SEMANAS_QUE_BASTAM);
    const valores = veValores(u);
    const lojas = await exigirLojas(this.db, u, unidade);
    if (!valores) return { valores, semanas, desde: null, lojas: [] };
    const feitas: ({ id: string; nome: string; desde: string } & ReturnType<typeof contaDaLoja>)[] = [];
    for (const loja of lojas) {
      const hoje = diaDaLoja(loja, agora);
      // Até ontem: a noite de hoje ainda não acabou, e contá-la baixaria a média do dia da semana.
      const desde = somarDias(hoje, -7 * semanas);
      feitas.push({ id: loja.id, nome: loja.nome, desde, ...contaDaLoja(await this.ler(u.tenantId, loja, desde, hoje), hoje, semanas) });
    }
    return { valores, semanas, desde: feitas[0].desde, lojas: feitas };
  }

  private async ler(tenantId: string, loja: Loja, desde: string, hoje: string): Promise<Lido> {
    // O dia de trabalho vira às 6h da manhã, como no gasto do dia (`diaDaLoja`).
    const as6 = (dia: string) => sql`((${dia}::date + time '06:00') at time zone ${fusoValido(loja.fuso)})`;
    const daLoja = sql`c.tenant_id = ${tenantId}::uuid and c.unidade_id = ${loja.id}::uuid`;
    const noPeriodo = sql`c.dia >= ${desde}::date and c.dia < ${hoje}::date`;
    const [corridas, [resto], casa, padrao] = await Promise.all([
      this.db.execute(sql`
        select to_char(c.dia, 'YYYY-MM-DD') as dia, (c.centavos + c.taxa_centavos)::int as centavos,
               (select count(*)::int from entrega_fora_corrida_pedido cp where cp.corrida_id = c.id and cp.tenant_id = c.tenant_id) as entregas
          from entrega_fora_corrida c
         where ${daLoja} and ${noPeriodo} and (c.entregou_em is not null or c.voltou_em is not null) and c.cobranca <> 'nada'
         order by c.dia, c.id`).then(linhas),
      this.db.execute(sql`
        select (select to_char(min(c.dia), 'YYYY-MM-DD') from entrega_fora_corrida c where ${daLoja} and (c.entregou_em is not null or c.voltou_em is not null)) as primeira,
               (select count(*)::int from entrega_fora_corrida c where ${daLoja} and ${noPeriodo} and c.cobranca = 'a_conferir') as "aConferir",
               (select coalesce(sum(round(coalesce(p.taxa_entrega, 0) * 100)), 0)::bigint from pedido_externo p
                 where p.tenant_id = ${tenantId}::uuid and p.id in (
                   select cp.pedido_id from entrega_fora_corrida c join entrega_fora_corrida_pedido cp on cp.corrida_id = c.id and cp.tenant_id = c.tenant_id
                    where ${daLoja} and ${noPeriodo} and (c.entregou_em is not null or c.voltou_em is not null))) as taxa`).then(linhas),
      this.db.execute(sql`
        select p.entregador_id::text as quem, to_char(x.dia, 'YYYY-MM-DD') as dia,
               count(*) filter (where f.id is null)::int as entregas, coalesce(sum(round(coalesce(p.taxa_entrega, 0) * 100)) filter (where f.id is null), 0)::bigint as taxas,
               count(f.id)::int as pagas, coalesce(sum(f.total_centavos::numeric / nullif(f.entregas, 0)), 0)::float8 as pago,
               coalesce(sum(round(coalesce(p.taxa_entrega, 0) * 100)), 0)::bigint as "todasAsTaxas"
          from pedido_externo p
          cross join lateral (select ((coalesce(p.concluido_em, p.entregue_em) at time zone ${fusoValido(loja.fuso)}) - interval '6 hours')::date as dia) x
          left join entregador_fechamento f on f.id = p.entregador_fechamento_id and f.tenant_id = p.tenant_id
         where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.tipo = 'entrega' and p.entregador_id is not null and p.status in ('entregue', 'concluido')
           and (p.unidade_id = ${loja.id}::uuid or (p.unidade_id is null and ${loja.sozinha}))
           and p.criado_em >= ${as6(desde)} - interval '30 days' and coalesce(p.concluido_em, p.entregue_em) >= ${as6(desde)} and coalesce(p.concluido_em, p.entregue_em) < ${as6(hoje)}
         group by p.entregador_id, x.dia
         order by p.entregador_id, x.dia`).then(linhas),
      this.entregador.configPagamento(tenantId),
    ]);
    const semAcerto = casa.filter((c) => Number(c.entregas) > 0);
    const pelaRegra = await this.entregador.custoPelaRegra(tenantId, semAcerto.map((c) => ({ colaboradorId: String(c.quem), dia: String(c.dia), entregas: Number(c.entregas), taxasReaisCentavos: Number(c.taxas) })));
    const entregas = casa.reduce((s, c) => s + Number(c.entregas) + Number(c.pagas), 0);
    const taxaMedia = entregas ? Math.round(casa.reduce((s, c) => s + Number(c.todasAsTaxas), 0) / entregas) : 0;
    return {
      corridas: corridas.map((c) => ({ dia: String(c.dia), centavos: Number(c.centavos), entregas: Number(c.entregas) })),
      taxa: Number(resto?.taxa ?? 0), aConferir: Number(resto?.aConferir ?? 0), primeira: resto?.primeira ?? null,
      casa: { entregas, noites: casa.length, pagas: casa.reduce((s, c) => s + Number(c.pagas), 0), custo: casa.reduce((s, c) => s + Number(c.pago), 0) + pelaRegra },
      umAMais: umAMais(padrao, taxaMedia),
    };
  }
}

/** A diária e o valor de cada entrega de quem entrar pela regra padrão da loja (os modelos de `EntregadorService.calcular`). */
export function umAMais(
  c: { modelo: string; baseTaxa: string; diariaCentavos: number; taxaEntregaCentavos: number; taxaFixaCentavos: number },
  taxaMedia: number,
): { diaria: number; porEntrega: number } {
  const porTaxa = c.baseTaxa === 'fixa' ? c.taxaEntregaCentavos : taxaMedia;
  switch (c.modelo) {
    case 'so_diaria':
      return { diaria: c.diariaCentavos, porEntrega: 0 };
    case 'so_taxas':
      return { diaria: 0, porEntrega: porTaxa };
    case 'so_taxa_fixa':
      return { diaria: c.taxaFixaCentavos, porEntrega: 0 };
    case 'diaria_taxas_fixas':
      return { diaria: c.diariaCentavos, porEntrega: c.taxaFixaCentavos };
    default:
      return { diaria: c.diariaCentavos, porEntrega: porTaxa };
  }
}
