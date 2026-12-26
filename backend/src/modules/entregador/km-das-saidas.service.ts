import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql, type SQL } from 'drizzle-orm';
import { fusoValido } from '../../common/dia-util';
import { ehServidorLocal } from '../../common/modo';
import { pontoDaLoja } from '../../common/ponto-da-loja';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { linhas } from './acesso-ao-motofrete';
import { EntregadorService } from './entregador.service';
import { sqlLojasQueMedem } from './lojas-que-medem';
import {
  DISTANCIA_NAO_CONFERE,
  esperaDoKm,
  MAPA_SEM_RESPOSTA,
  METROS_NO_MAXIMO,
  metrosDaRota,
  SEM_PONTO_DA_LOJA,
  semEnderecoNoMapa,
} from './saidas-do-entregador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O KM DE CADA SAÍDA (frente 5 da contratação, CI-11; mig 594). A cada 5 minutos: (1) cada saída de moto que terminou — a saída do app
// ou os pedidos que a loja despachou juntos — ganha a sua linha; (2) as linhas na vez são medidas pelas ruas, no mapa próprio: da
// loja às paradas, na ordem, e de volta à loja. A medida que não sai fica pendente com o motivo e tenta de novo (`esperaDoKm`); nunca
// é estimada pela linha reta.
//
// Só nas lojas com a Contratação ligada agora, e só a saída que começou depois de ligar (`lojas-que-medem.ts`): com o módulo desligado
// não se junta a distância de ninguém.
//
// A rede nunca fica dentro de transação (V167): cada linha é reservada numa instrução, medida fora, e gravada noutra, conferindo que
// a reserva ainda é desta tentativa. A falha de uma não para as outras (V84). O "agora" é o do banco (V144).

/** Quantos dias para trás a rotina procura saída sem a linha do km: o mesmo alcance do pagamento em aberto. */
const DIAS_PARA_TRAS = 35;
/** A folga entre a criação do pedido e o despacho: a encomenda é feita dias antes de sair. */
const DIAS_DA_ENCOMENDA = 30;
/** Dois despachos da mesma pessoa com até este espaço são a mesma saída: o "despachar vários" grava um pedido depois do outro. */
const SEGUNDOS_DA_MESMA_SAIDA = 60;
/** A saída só se fecha este tempo depois do último despacho: o servidor da loja manda os pedidos em partes. */
const MINUTOS_PARA_FECHAR = 10;
/** Quanto antes do turno a pessoa pode sair, e quanto depois do fim, e a saída ainda é dele [proposta]. */
const HORAS_EM_VOLTA_DO_TURNO = 2;
const LOTE = 10;
/** A volta para de pegar saída nova depois disto; o resto fica para a volta seguinte. */
const LIMITE_DA_VOLTA_MS = 3 * 60_000;
/** Quanto a reserva de uma saída vale: mais que a medida do lote inteiro. */
const MINUTOS_DA_RESERVA = 10;
const PRAZO_DO_MAPA_MS = 8_000;

export interface VoltaDoKm {
  novas: number;
  medidas: number;
  semMedida: number;
}

type Medida = { metros: number } | { motivo: string };

@Injectable()
export class KmDasSaidasService {
  private readonly log = new Logger('KmDasSaidas');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly entregadores: EntregadorService,
  ) {}

  // ONDE RODA: só na nuvem (o km das saídas é @cloud-only, mig 594; o mapa também é da nuvem).
  @Cron('30 */5 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const r = await this.umaVolta();
      if (r.novas || r.medidas || r.semMedida)
        this.log.log(`Km das saídas: ${r.novas} novas, ${r.medidas} medidas${r.semMedida ? `, ${r.semMedida} ainda sem a medida` : ''}.`);
    } catch (e: any) {
      // Banco sem a 594 (a migration ainda não entrou): nada a fazer, sem barulho.
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return;
      this.log.error(`A rotina do km das saídas falhou: ${code ? `[${code}] ` : ''}${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta inteira (exposta para o teste). `soDaEmpresa` é só do teste (V32). */
  async umaVolta(soDaEmpresa?: string): Promise<VoltaDoKm> {
    const volta: VoltaDoKm = { novas: 0, medidas: 0, semMedida: 0 };
    if (ehServidorLocal()) return volta;
    volta.novas = await this.anotarSaidas(soDaEmpresa);
    const ate = Date.now() + LIMITE_DA_VOLTA_MS;
    while (Date.now() < ate) {
      const vez = await this.pegarAVez(soDaEmpresa);
      // Uma de cada vez: o mapa e o localizador de endereços são divididos com o rastreio do cliente.
      for (const s of vez) (await this.umaSaida(s)) ? volta.medidas++ : volta.semMedida++;
      if (vez.length < LOTE) break;
    }
    return volta;
  }

  /**
   * A linha de cada saída terminada, numa instrução só. O fuso gravado na loja é texto livre: só o conferido entra no SQL (o inválido
   * vale o da operação). A 2ª volta, ou outra réplica, não duplica (`uq_entregador_km_chave`).
   */
  private async anotarSaidas(soDaEmpresa?: string): Promise<number> {
    const fusos = ['', ...linhas(await this.db.execute(sql`select distinct timezone as fuso from unidade where timezone <> ''`)).map((x) => String(x.fuso))];
    const lista = (itens: string[]): SQL => sql.join(itens.map((f) => sql`${f}`), sql`, `);
    const r = linhas(
      await this.db.execute(sql`
        with lojas as materialized (${sqlLojasQueMedem(soDaEmpresa)}),
        pessoas as materialized (
          select c.tenant_id, c.id
            from colaborador c
            join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
            left join entregador_cadastro ec on ec.colaborador_id = c.id and ec.tenant_id = c.tenant_id
           where c.vinculo::text in ('intermitente', 'clt', 'horista') and f.nome ilike '%entregador%'
             and coalesce(ec.veiculo, 'moto') = 'moto' and c.tenant_id in (select l.tenant_id from lojas l)),
        medidos as materialized (
          select u.pedido
            from pessoas x
            join entregador_km k on k.tenant_id = x.tenant_id and k.colaborador_id = x.id
             and k.saiu_em >= now() - make_interval(days => ${DIAS_PARA_TRAS + 1}::int)
           cross join lateral unnest(k.pedidos) as u(pedido)),
        -- A saída de outra pessoa (o pedido trocou de entregador na rua) não é a dele: vale o despacho.
        alvo as materialized (
          select p.tenant_id, p.entregador_id as pessoa, p.id, p.unidade_id, p.status::text as status, p.despachado_em, p.entregue_em,
                 coalesce(p.entregue_em, p.concluido_em) as fim, p.ordem_parada, s.id as saida, s.concluida_em,
                 case when p.despachado_em - lag(p.despachado_em) over w > make_interval(secs => ${SEGUNDOS_DA_MESMA_SAIDA}::int)
                      then 1 else 0 end as virou
            from pessoas x
            join pedido_externo p on p.tenant_id = x.tenant_id and p.entregador_id = x.id
            join lojas l on l.tenant_id = p.tenant_id and l.id is not distinct from p.unidade_id and p.despachado_em >= l.desde
            left join entregador_saida s on s.id = p.saida_id and s.tenant_id = p.tenant_id and s.colaborador_id = p.entregador_id
           where p.despachado_em >= now() - make_interval(days => ${DIAS_PARA_TRAS}::int)
             and p.criado_em >= now() - make_interval(days => ${DIAS_PARA_TRAS + DIAS_DA_ENCOMENDA}::int)
             and p.tipo is distinct from 'retirada'
             and not exists (select 1 from medidos m where m.pedido = p.id)
          window w as (partition by p.tenant_id, p.entregador_id, p.unidade_id, s.id order by p.despachado_em, p.id)),
        ilhas as (
          select a.*, sum(a.virou) over (partition by a.tenant_id, a.pessoa, a.unidade_id, a.saida order by a.despachado_em, a.id) as ilha
            from alvo a),
        grupos as (
          select i.tenant_id, i.pessoa, i.saida, (array_agg(i.unidade_id order by i.despachado_em, i.id))[1] as unidade_id,
                 array_agg(i.id order by i.ordem_parada nulls last, i.fim, i.despachado_em, i.id)
                   filter (where i.status in ('entregue', 'concluido')) as pedidos,
                 (array_agg(i.id order by i.despachado_em, i.id) filter (where i.status in ('entregue', 'concluido')))[1] as primeiro,
                 min(i.despachado_em) as saiu_em, coalesce(max(i.concluida_em), max(i.entregue_em)) as voltou_em
            from ilhas i
           group by i.tenant_id, i.pessoa, i.saida, case when i.saida is null then i.unidade_id end, case when i.saida is null then i.ilha end
          having bool_and(i.status in ('entregue', 'concluido', 'cancelado'))
             and bool_or(i.status in ('entregue', 'concluido'))
             and max(i.despachado_em) <= now() - make_interval(mins => ${MINUTOS_PARA_FECHAR}::int)),
        no_dia as (
          select g.*, coalesce(t.data, (g.saiu_em at time zone z.fuso)::date) as data
            from grupos g
            left join unidade u on u.id = g.unidade_id and u.tenant_id = g.tenant_id
            join unnest(array[${lista(fusos)}]::text[], array[${lista(fusos.map(fusoValido))}]::text[]) as z(cru, fuso)
              on z.cru = coalesce(u.timezone, '')
            -- O dia do TURNO que cobre a saída: a entrega da 1h da manhã é do turno que começou na véspera, como na conta do dia.
            left join lateral (
              select c.data from convocacao c
               where c.tenant_id = g.tenant_id and c.colaborador_id = g.pessoa and c.situacao = 'aceita'
                 and c.data between (g.saiu_em at time zone z.fuso)::date - 1 and (g.saiu_em at time zone z.fuso)::date + 1
                 and g.saiu_em >= ((c.data + c.hora_inicio) at time zone z.fuso) - make_interval(hours => ${HORAS_EM_VOLTA_DO_TURNO}::int)
                 and g.saiu_em <= ((c.data + c.hora_fim + case when c.hora_fim <= c.hora_inicio then interval '1 day' else interval '0' end)
                                   at time zone z.fuso) + make_interval(hours => ${HORAS_EM_VOLTA_DO_TURNO}::int)
               order by c.data + c.hora_inicio desc, c.id limit 1) t on true)
        insert into entregador_km (tenant_id, unidade_id, colaborador_id, chave, data, pedidos, paradas, saiu_em, voltou_em, proxima_em)
        select d.tenant_id, d.unidade_id, d.pessoa, case when d.saida is null then 'pedido:' || d.primeiro else 'saida:' || d.saida end,
               d.data, d.pedidos, cardinality(d.pedidos), d.saiu_em, d.voltou_em, now()
          from no_dia d
         order by d.tenant_id, d.saiu_em
        on conflict (tenant_id, chave) do nothing
        returning id`),
    );
    return r.length;
  }

  /**
   * As saídas na vez, reservadas numa instrução: outra réplica pula estas, e a que cair no meio volta sozinha quando a reserva vence. A da
   * loja que desligou a Contratação espera sem ocupar a vez das outras (V84).
   */
  private async pegarAVez(soDaEmpresa?: string): Promise<any[]> {
    return linhas(
      await this.db.execute(sql`
        with lojas as materialized (${sqlLojasQueMedem(soDaEmpresa)})
        update entregador_km k set tentativas = k.tentativas + 1, proxima_em = now() + make_interval(mins => ${MINUTOS_DA_RESERVA}::int)
          from (select e.id from entregador_km e
                 where e.metros is null and e.proxima_em <= now()
                   and exists (select 1 from lojas l where l.tenant_id = e.tenant_id and l.id is not distinct from e.unidade_id)
                 order by e.proxima_em, e.id limit ${LOTE} for update skip locked) v
         where k.id = v.id
        returning k.id::text as id, k.tenant_id::text as tenant_id, k.unidade_id::text as unidade_id, k.tentativas,
                  k.pedidos::text[] as pedidos`),
    );
  }

  /** Uma saída da vez: a medida (fora de transação) e a gravação. Verdadeiro = medida. */
  private async umaSaida(s: any): Promise<boolean> {
    let r: Medida;
    try {
      r = await this.medir(String(s.tenant_id), s.unidade_id ?? null, s.pedidos as string[]);
    } catch (e: any) {
      this.log.warn(`a saída ${s.id} não foi medida: ${String(e?.code ?? '')} ${String(e?.message ?? e).slice(0, 200)}`);
      r = { motivo: MAPA_SEM_RESPOSTA };
    }
    try {
      await this.gravar(s, r);
    } catch (e: any) {
      // A reserva vence sozinha e a saída volta para a vez.
      this.log.warn(`o km da saída ${s.id} não foi gravado: ${String(e?.code ?? '')} ${String(e?.message ?? e).slice(0, 200)}`);
      return false;
    }
    return 'metros' in r;
  }

  private async gravar(s: any, r: Medida): Promise<void> {
    // Só a tentativa que reservou grava: outra réplica pode ter pegado a saída depois que a reserva venceu.
    const desta = sql`k.id = ${s.id}::uuid and k.metros is null and k.tentativas = ${Number(s.tentativas)}::int`;
    if ('metros' in r) {
      // O valor do km é o do cadastro na hora da medida: mudar o cadastro depois não muda a saída já medida.
      await this.db.execute(sql`
        update entregador_km k set metros = ${r.metros}::int, motivo = null, proxima_em = null,
               km_centavos = (select ec.km_centavos from entregador_cadastro ec
                               where ec.colaborador_id = k.colaborador_id and ec.tenant_id = k.tenant_id)
         where ${desta}`);
      return;
    }
    const espera = esperaDoKm(Number(s.tentativas));
    await this.db.execute(sql`
      update entregador_km k set motivo = ${r.motivo},
             proxima_em = ${espera === null ? sql`null` : sql`now() + make_interval(mins => ${espera}::int)`}
       where ${desta}`);
  }

  /** Da loja às paradas, na ordem, e de volta à loja, pelas ruas. */
  private async medir(tenantId: string, unidadeId: string | null, pedidos: string[]): Promise<Medida> {
    const loja = await pontoDaLoja(this.db, tenantId, unidadeId);
    if (!loja) return { motivo: SEM_PONTO_DA_LOJA };
    const base = (process.env.OSRM_URL || '').replace(/\/$/, '');
    if (!base) {
      this.log.warn('OSRM_URL não está configurada: o km das saídas fica pendente.');
      return { motivo: MAPA_SEM_RESPOSTA };
    }
    const dados = new Map(
      linhas(
        await this.db.execute(sql`
          select id::text as id, canal, raw, endereco_rua, endereco_numero, endereco_bairro, endereco, cliente_id::text as cliente_id
            from pedido_externo
           where tenant_id = ${tenantId}::uuid and id in (${sql.join(pedidos.map((p) => sql`${p}::uuid`), sql`, `)})`),
      ).map((p) => [String(p.id), p]),
    );
    const paradas: { lat: number; lng: number }[] = [];
    for (const id of pedidos) {
      const p = dados.get(id);
      const ponto = p ? await this.entregadores.coordenadaDaEntrega(tenantId, p) : null;
      if (ponto) paradas.push(ponto);
    }
    if (paradas.length < pedidos.length) return { motivo: semEnderecoNoMapa(pedidos.length - paradas.length) };
    const caminho = [loja, ...paradas, loja].map((c) => `${c.lng},${c.lat}`).join(';');
    const res = await fetch(`${base}/route/v1/driving/${caminho}?overview=false`, { signal: AbortSignal.timeout(PRAZO_DO_MAPA_MS) });
    const metros = res.ok ? metrosDaRota(await res.json()) : null;
    if (metros === null) {
      this.log.warn(`o mapa respondeu ${res.status} sem uma rota que sirva, para uma saída de ${pedidos.length} parada(s).`);
      return { motivo: MAPA_SEM_RESPOSTA };
    }
    return metros > METROS_NO_MAXIMO ? { motivo: DISTANCIA_NAO_CONFERE } : { metros };
  }
}
