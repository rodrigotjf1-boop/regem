import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql, SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ModuloService } from '../modulo/modulo.service';
import { ehServidorLocal } from '../../common/modo';
import { hojeISO, somarDias } from '../../common/data';
import { FUSO_SQL } from '../../common/fuso-sql';
import { exigirBooleano } from '../../common/exigir';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { segundaDaSemana } from '../../common/regras-escala';
import { MODULO_VAGAS } from '../vagas/pagina-para-o-robo';
import {
  conferirVagaClt,
  horaCurta,
  problemaDaEntrada,
  textoDosDias,
  type ContextoDaVaga,
  type DiaDaSemana,
  type EntradaDaVaga,
} from './conferencia-da-vaga';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VAGA CLT QUE NASCE DA ESCALA (frente 1 da contratação, fase 2; mig 581; protótipo `regem-contratacao-intermitente.html`,
// aba "Vaga CLT"). Só NUVEM: as tabelas `vaga`, `turno_em_aberto`, `funcao_piso` e `acordo_coletivo` não descem à loja.
//  - a DETECÇÃO: o mesmo posto (etiqueta) no mesmo turno, sem pessoa, no mesmo dia da semana por 4 semanas seguidas ou
//    mais, terminando nesta semana ou na anterior, vira um `turno_em_aberto` (a faixa da Escala). Uma instrução por
//    empresa (set-based), na transação com a trava da empresa; o que deixou de repetir fecha como `resolvido`;
//  - a CONFERÊNCIA: `conferirVagaClt` (pura) com o piso e o acordo lidos do banco — a prévia e, de novo, a publicação;
//  - a PUBLICAÇÃO: grava a `vaga` com o salário em número, o divisor, a hora e a conferência, e o turno vira `virou_vaga`
//    na mesma transação. O duplo toque devolve a mesma vaga; outro conteúdo sobre o mesmo turno, 409 (V149).

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `text[]` para o Postgres (V31: a lista JS no `sql` vira lista de parâmetros). */
const arrTexto = (lista: string[]): SQL =>
  lista.length ? sql`array[${sql.join(lista.map((x) => sql`${x}`), sql`, `)}]::text[]` : sql`'{}'::text[]`;
const arrUuid = (lista: string[]): SQL => sql`array[${sql.join(lista.map((x) => sql`${x}::uuid`), sql`, `)}]::uuid[]`;
const reaisDoBanco = (centavos: number): string => (centavos / 100).toFixed(2);
const centavosDoBanco = (v: unknown): number | null => (v === null || v === undefined ? null : Math.round(Number(v) * 100));

/** "Se repete": 4 semanas seguidas no mesmo dia da semana (inferência do protótipo, "números de exemplo"). */
export const SEMANAS_PARA_VAGA = 4;
/** Até onde a detecção olha para trás: 26 semanas (a sequência mais longa que a faixa conta). */
export const JANELA_EM_SEMANAS = 26;
/** A faixa "Vaga CLT publicada" na Escala fica 7 dias depois da publicação. */
const DIAS_DA_FAIXA_PUBLICADA = 7;

/** Os campos do corpo do conferir e do publicar (a gaveta "Abrir vaga CLT"). */
export const CAMPOS_DA_VAGA = [
  'turnoEmAbertoId',
  'escala',
  'dias',
  'primeiroDia',
  'entrada',
  'saida',
  'intervaloMin',
  'intervaloPago',
  'salarioMes',
];

/** O salário que chega da tela: número, ou o texto de número com ponto e até 2 casas ("2100.00", o do `InputMoeda`). */
export function centavosDoSalario(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n =
    typeof v === 'number'
      ? v
      : typeof v === 'string' && /^\d{1,9}(\.\d{1,2})?$/.test(v.trim())
        ? Number(v.trim())
        : NaN;
  if (!Number.isFinite(n) || n <= 0 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) {
    throw new BadRequestException({ message: 'O salário do mês vai em número, como 2100.00.', code: 'VAGA_SALARIO_INVALIDO' });
  }
  return Math.round(n * 100);
}

/** A entrada da gaveta (o corpo do conferir e do publicar), lida campo a campo — o que não serve é 400 com o motivo. */
export function lerEntradaDaVaga(d: any): EntradaDaVaga {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new BadRequestException({ message: 'Mande a vaga.', code: 'VAGA_INVALIDA' });
  // Só os campos que a gaveta manda (V158): o resto é recusado com o nome, antes de conferir ou gravar.
  const fora = Object.keys(d).filter((k) => !CAMPOS_DA_VAGA.includes(k));
  if (fora.length) throw new BadRequestException({ message: `Campo que a vaga não usa: ${fora.join(', ')}.`, code: 'VAGA_INVALIDA' });
  const escala = d.escala;
  const dias: unknown = d.dias === undefined ? [] : d.dias;
  if (!Array.isArray(dias) || dias.length > 7 || dias.some((x) => typeof x !== 'string')) {
    throw new BadRequestException({ message: 'Os dias vão numa lista, como ["ter","qua"].', code: 'VAGA_INVALIDA' });
  }
  const primeiroDia = d.primeiroDia === undefined || d.primeiroDia === null || d.primeiroDia === '' ? null : d.primeiroDia;
  const intervaloMin = d.intervaloMin;
  const entrada: EntradaDaVaga = {
    escala,
    dias: dias as DiaDaSemana[],
    primeiroDia: typeof primeiroDia === 'string' ? primeiroDia : primeiroDia === null ? null : String(primeiroDia),
    entrada: typeof d.entrada === 'string' ? d.entrada.slice(0, 5) : '',
    saida: typeof d.saida === 'string' ? d.saida.slice(0, 5) : '',
    intervaloMin: typeof intervaloMin === 'number' && Number.isInteger(intervaloMin) ? intervaloMin : NaN,
    intervaloPago: d.intervaloPago === undefined ? false : exigirBooleano(d.intervaloPago, 'intervaloPago'),
    salarioCentavos: centavosDoSalario(d.salarioMes),
  };
  if (Number.isNaN(entrada.intervaloMin)) {
    throw new BadRequestException({ message: 'O intervalo vai em minutos (60, 90 ou 120).', code: 'VAGA_INVALIDA' });
  }
  const problema = problemaDaEntrada(entrada);
  if (problema) throw new BadRequestException({ message: problema, code: 'VAGA_INVALIDA' });
  return entrada;
}

/** "das 10h às 19h" / "dia sim, dia não" — os pedaços das frases da tela, montados aqui (a tela não calcula). */
function textosDaVaga(escala: string, dias: string[], entrada: string, saida: string) {
  return {
    diasTexto: escala === '12x36' ? 'dia sim, dia não' : textoDosDias(dias),
    horarioTexto: `das ${horaCurta(entrada)} às ${horaCurta(saida)}`,
  };
}

/** A mesma vaga? (o duplo toque manda o mesmo corpo — V149) */
function mesmaVaga(l: any, e: EntradaDaVaga): boolean {
  const dias = (Array.isArray(l.dias) ? [...l.dias] : []).sort().join(',');
  return (
    l.escala === e.escala &&
    dias === [...e.dias].sort().join(',') &&
    (l.primeiro_dia ?? null) === (e.primeiroDia ?? null) &&
    l.entrada === e.entrada &&
    l.saida === e.saida &&
    Number(l.intervalo_min) === e.intervaloMin &&
    !!l.intervalo_pago === e.intervaloPago &&
    centavosDoBanco(l.salario_mes) === e.salarioCentavos
  );
}

@Injectable()
export class VagaCltService {
  private readonly log = new Logger('VagaClt');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
  ) {}

  // ── as lojas em uso ─────────────────────────────────────────────────────────────────────────────────────────────
  /**
   * As lojas desta tela, com o módulo de vagas ligado: a loja em uso, ou todas da empresa (presidente na rede ou a
   * empresa de loja única — V86). Um id que não é da empresa devolve lista vazia (nunca a de outra empresa).
   */
  async lojasNoEscopo(tenantId: string, unidade: string | null, db: DrizzleDB = this.db): Promise<{ id: string; nome: string }[]> {
    if (unidade && !UUID.test(unidade)) return [];
    const lojas = linhas(
      await db.execute(sql`
        select id::text as id, nome from unidade
         where tenant_id = ${tenantId} and deleted_at is null ${unidade ? sql`and id = ${unidade}::uuid` : sql``}
         order by nome, id`),
    );
    if (!lojas.length) return [];
    const ativo = await this.modulos.ativoNasLojas(tenantId, lojas.map((l) => l.id), MODULO_VAGAS, db);
    return lojas.filter((l) => ativo.get(l.id));
  }

  // ── a detecção ──────────────────────────────────────────────────────────────────────────────────────────────────
  /**
   * Recalcula os turnos em aberto das lojas (todas de UMA empresa) numa instrução só, na transação com a trava da
   * empresa (duas rodadas da mesma empresa — a rotina e a tela — não se cruzam). Idempotente: o índice parcial
   * `uq_turno_em_aberto_ativo` segura um aberto por posto e turno (`on conflict`, V24/V135).
   */
  async detectar(tenantId: string, lojas: string[], hoje: string = hojeISO()): Promise<{ abertos: number; resolvidos: number }> {
    const ids = [...new Set(lojas)].filter((l) => UUID.test(l));
    if (!ids.length) return { abertos: 0, resolvidos: 0 };
    const seg = segundaDaSemana(hoje);
    const ini = somarDias(seg, -7 * (JANELA_EM_SEMANAS - 1));
    const fim = somarDias(seg, 6);
    const segAnterior = somarDias(seg, -7);
    const doEscopo = arrUuid(ids);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('turno_em_aberto'), hashtext(${tenantId}))`);
        const [r] = linhas(
          await tx.execute(sql`
            with base as (
              select distinct a.unidade_id, a.etiqueta_id, a.turno_id,
                     extract(isodow from a.data)::int as dow,
                     a.data - (extract(isodow from a.data)::int - 1) as semana
                from escala_alocacao a
                join etiqueta e on e.id = a.etiqueta_id and e.tenant_id = a.tenant_id and e.deleted_at is null
                join turno t on t.id = a.turno_id and t.tenant_id = a.tenant_id and t.deleted_at is null
               where a.tenant_id = ${tenantId} and a.unidade_id = any(${doEscopo})
                 and a.colaborador_id is null and a.status = 'ativa' and a.deleted_at is null
                 and a.data between ${ini}::date and ${fim}::date
            ), ilhas as (
              select unidade_id, etiqueta_id, turno_id, dow, semana,
                     semana - (7 * row_number() over (partition by unidade_id, etiqueta_id, turno_id, dow order by semana))::int as grupo
                from base
            ), sequencias as (
              select unidade_id, etiqueta_id, turno_id, dow, min(semana) as ini, max(semana) as fim, count(*)::int as n
                from ilhas
               group by unidade_id, etiqueta_id, turno_id, dow, grupo
            ), achados as (
              select s.unidade_id, s.etiqueta_id, s.turno_id,
                     array_agg((array['seg','ter','qua','qui','sex','sab','dom'])[s.dow] order by s.dow) as dias,
                     min(s.n)::smallint as semanas, max(s.ini) as aberto_desde
                from sequencias s
               where s.n >= ${SEMANAS_PARA_VAGA} and s.fim >= ${segAnterior}::date
                 -- A vaga aberta segura o posto; a PREENCHIDA (o "Contratar" CLT por ela) segura a mesma sequência — a que
                 -- começou antes do dia em que ela foi preenchida, enquanto a pessoa nova não entra na Escala. A sequência
                 -- que começa DEPOIS (a pessoa saiu e o turno ficou sem gente de novo) volta como turno em aberto.
                 and not exists (
                   select 1 from turno_em_aberto x
                     join vaga v on v.id = x.vaga_id and v.tenant_id = x.tenant_id
                    where x.tenant_id = ${tenantId} and x.unidade_id = s.unidade_id and x.etiqueta_id = s.etiqueta_id
                      and x.turno_id = s.turno_id and x.situacao = 'virou_vaga'
                      and (v.situacao = 'aberta'
                           or (v.situacao = 'preenchida' and s.ini <= (v.fechada_em at time zone ${FUSO_SQL})::date)))
               group by s.unidade_id, s.etiqueta_id, s.turno_id
            ), gravados as (
              insert into turno_em_aberto (tenant_id, unidade_id, etiqueta_id, turno_id, dias, aberto_desde, semanas, visto_em)
              select ${tenantId}, unidade_id, etiqueta_id, turno_id, dias, aberto_desde, semanas, ${hoje}::date from achados
              on conflict (tenant_id, unidade_id, etiqueta_id, turno_id) where situacao = 'aberto'
              do update set dias = excluded.dias, aberto_desde = excluded.aberto_desde, semanas = excluded.semanas,
                            visto_em = excluded.visto_em, atualizado_em = clock_timestamp()
              returning id
            ), resolvidos as (
              update turno_em_aberto x set situacao = 'resolvido', atualizado_em = clock_timestamp()
               where x.tenant_id = ${tenantId} and x.unidade_id = any(${doEscopo}) and x.situacao = 'aberto'
                 and not exists (select 1 from achados a
                                  where a.unidade_id = x.unidade_id and a.etiqueta_id = x.etiqueta_id and a.turno_id = x.turno_id)
              returning x.id
            )
            select (select count(*) from gravados)::int as abertos, (select count(*) from resolvidos)::int as resolvidos`),
        );
        return { abertos: Number(r?.abertos ?? 0), resolvidos: Number(r?.resolvidos ?? 0) };
      }),
    );
  }

  /** A rodada de uma empresa: as lojas com o módulo ligado e a detecção (3 consultas + a transação, qualquer tamanho). */
  async detectarNaEmpresa(tenantId: string, hoje: string = hojeISO()) {
    const lojas = await this.lojasNoEscopo(tenantId, null);
    return this.detectar(tenantId, lojas.map((l) => l.id), hoje);
  }

  // ONDE RODA: só na nuvem (as tabelas da vaga CLT são só nuvem; a guarda abaixo sai cedo no servidor da loja). Duas vezes
  // por dia no relógio (5h20 e 13h20): o relógio não recomeça a cada deploy (V104), e cada turno guarda a última vez que foi
  // visto (`visto_em`). A tela da Escala também recalcula a loja dela ao abrir.
  @Cron('0 20 5,13 * * *', { timeZone: 'America/Sao_Paulo' })
  async rodarDeteccao(soDaEmpresa?: string): Promise<{ empresas: number; abertos: number; resolvidos: number; falhas: number }> {
    const fim = { empresas: 0, abertos: 0, resolvidos: 0, falhas: 0 };
    if (ehServidorLocal() || this.rodando) return fim;
    this.rodando = true;
    try {
      const hoje = hojeISO();
      const seg = segundaDaSemana(hoje);
      const ini = somarDias(seg, -7 * (JANELA_EM_SEMANAS - 1));
      // As empresas com algum posto sem pessoa na janela, ou com turno em aberto para fechar: uma consulta.
      const empresas = linhas(
        await this.db.execute(sql`
          select tenant_id::text as id from escala_alocacao
           where colaborador_id is null and status = 'ativa' and deleted_at is null
             and data between ${ini}::date and ${somarDias(seg, 6)}::date
             ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
          union
          select tenant_id::text from turno_em_aberto
           where situacao = 'aberto' ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}`),
      ).map((l) => String(l.id));
      // Até 4 empresas ao mesmo tempo; a falha de uma não para as outras (com o log — V11).
      let proxima = 0;
      const trabalhar = async () => {
        while (proxima < empresas.length) {
          const t = empresas[proxima++];
          try {
            const r = await this.detectarNaEmpresa(t, hoje);
            fim.empresas++;
            fim.abertos += r.abertos;
            fim.resolvidos += r.resolvidos;
          } catch (e: any) {
            fim.falhas++;
            this.log.error(`turno em aberto: a detecção da empresa ${t} falhou: ${e?.message ?? e}`);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, empresas.length) }, trabalhar));
      return fim;
    } finally {
      this.rodando = false;
    }
  }

  // ── a tela da Escala ─────────────────────────────────────────────────────────────────────────────────────────────
  /**
   * Os turnos em aberto das lojas em uso (recalculados antes de ler) e as vagas publicadas da Escala nos últimos 7 dias —
   * a faixa da Escala.
   */
  async turnosEmAberto(tenantId: string, unidade: string | null) {
    const lojas = await this.lojasNoEscopo(tenantId, unidade);
    if (!lojas.length) return { turnos: [], publicadas: [] };
    const ids = lojas.map((l) => l.id);
    await this.detectar(tenantId, ids);
    const doEscopo = arrUuid(ids);
    const turnos = linhas(
      await this.db.execute(sql`
        select x.id::text as id, x.unidade_id::text as "unidadeId", u.nome as loja, x.dias, x.semanas,
               x.aberto_desde::text as "abertoDesde", x.visto_em::text as "vistoEm",
               coalesce(f.nome, e.sigla) as funcao, t.nome as turno,
               to_char(t.hora_inicio, 'HH24:MI') as entrada, to_char(t.hora_fim, 'HH24:MI') as saida,
               to_char(t.pausa_inicio, 'HH24:MI') as "pausaInicio", to_char(t.pausa_fim, 'HH24:MI') as "pausaFim"
          from turno_em_aberto x
          join unidade u on u.id = x.unidade_id and u.tenant_id = x.tenant_id
          join etiqueta e on e.id = x.etiqueta_id and e.tenant_id = x.tenant_id
          join turno t on t.id = x.turno_id and t.tenant_id = x.tenant_id
          left join funcao f on f.id = e.funcao_id and f.tenant_id = x.tenant_id
         where x.tenant_id = ${tenantId} and x.unidade_id = any(${doEscopo}) and x.situacao = 'aberto'
         order by x.semanas desc, x.aberto_desde, x.id
         limit 20`),
    ).map((l) => {
      const dias: string[] = Array.isArray(l.dias) ? l.dias : [];
      const semanas = Number(l.semanas);
      return {
        ...l,
        dias,
        semanas,
        ate: somarDias(l.abertoDesde, semanas * 7 - 1),
        ...textosDaVaga('5x2', dias, l.entrada, l.saida),
      };
    });
    const publicadas = linhas(
      await this.db.execute(sql`
        select ${this.colunasDaVaga()}
          from vaga v join unidade u on u.id = v.unidade_id and u.tenant_id = v.tenant_id
         where v.tenant_id = ${tenantId} and v.unidade_id = any(${doEscopo}) and v.origem = 'escala' and v.situacao = 'aberta'
           and v.publicada_em >= now() - make_interval(days => ${DIAS_DA_FAIXA_PUBLICADA})
         order by v.publicada_em desc, v.id
         limit 10`),
    ).map((l) => this.vagaParaTela(l));
    return { turnos, publicadas };
  }

  // ── a conferência e a publicação ────────────────────────────────────────────────────────────────────────────────
  /** O turno em aberto que a tela escolheu, das lojas que ela pode ver (senão 404). */
  private async turnoDaTela(db: any, tenantId: string, unidade: string | null, id: unknown, travar: boolean) {
    if (typeof id !== 'string' || !UUID.test(id)) {
      throw new BadRequestException({ message: 'Escolha o turno em aberto da Escala.', code: 'VAGA_SEM_TURNO' });
    }
    const lojas = await this.lojasNoEscopo(tenantId, unidade, db);
    if (!lojas.length) throw new NotFoundException('Turno em aberto não encontrado.');
    const [t] = linhas(
      await db.execute(sql`
        select x.id::text as id, x.unidade_id::text as unidade_id, x.etiqueta_id::text as etiqueta_id, x.turno_id::text as turno_id,
               x.situacao, x.vaga_id::text as vaga_id, e.funcao_id::text as funcao_id, coalesce(f.nome, e.sigla) as funcao_nome
          from turno_em_aberto x
          join etiqueta e on e.id = x.etiqueta_id and e.tenant_id = x.tenant_id
          left join funcao f on f.id = e.funcao_id and f.tenant_id = x.tenant_id
         where x.id = ${id}::uuid and x.tenant_id = ${tenantId} and x.unidade_id = any(${arrUuid(lojas.map((l) => l.id))})
         ${travar ? sql`for update of x` : sql``}`),
    );
    if (!t) throw new NotFoundException('Turno em aberto não encontrado.');
    return t;
  }

  /** O piso (o MAIOR vigente na data, da loja ou da empresa toda — V4) e o acordo da 12x36 (vigente, que a permite). */
  private async contexto(db: any, tenantId: string, unidadeId: string, funcaoId: string | null, hoje: string): Promise<ContextoDaVaga> {
    const [p] = funcaoId
      ? linhas(
          await db.execute(sql`
            select max(valor_mes) as valor from funcao_piso
             where tenant_id = ${tenantId} and funcao_id = ${funcaoId}::uuid and excluido_em is null
               and (unidade_id = ${unidadeId}::uuid or unidade_id is null) and vigencia_inicio <= ${hoje}::date`),
        )
      : [];
    const [a] = linhas(
      await db.execute(sql`
        select tipo, to_char(enviado_em at time zone ${FUSO_SQL}, 'YYYY-MM-DD') as "enviadoEm"
          from acordo_coletivo
         where tenant_id = ${tenantId} and (unidade_id = ${unidadeId}::uuid or unidade_id is null) and excluido_em is null
           and permite_12x36 and vigencia_inicio <= ${hoje}::date and (vigencia_fim is null or vigencia_fim >= ${hoje}::date)
         order by (unidade_id is not null) desc, enviado_em desc, id
         limit 1`),
    );
    const piso = centavosDoBanco(p?.valor);
    return {
      data: hoje,
      piso: piso !== null ? { centavos: piso } : null,
      acordo: a ? { tipo: a.tipo === 'convencao' ? 'convencao' : 'acordo', enviadoEm: a.enviadoEm } : null,
    };
  }

  /** A prévia da gaveta: a mesma conferência da publicação, sem gravar nada. */
  async conferir(tenantId: string, unidade: string | null, dto: any) {
    const entrada = lerEntradaDaVaga(dto);
    const t = await this.turnoDaTela(this.db, tenantId, unidade, dto?.turnoEmAbertoId, false);
    const hoje = hojeISO();
    const ctx = await this.contexto(this.db, tenantId, t.unidade_id, t.funcao_id, hoje);
    return conferirVagaClt(entrada, ctx);
  }

  /**
   * Publica a vaga: confere DE NOVO com o banco lido na transação (V74) e grava a vaga e o turno `virou_vaga` juntos. A
   * linha do turno travada é a chave da intenção (V149): o mesmo corpo de novo devolve a mesma vaga (`repetido`); outro
   * corpo sobre o turno que já virou vaga, 409 com a vaga gravada.
   */
  async publicar(user: AuthUser, unidade: string | null, dto: any) {
    const entrada = lerEntradaDaVaga(dto);
    const hoje = hojeISO();
    const r = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const t = await this.turnoDaTela(tx, user.tenantId, unidade, dto?.turnoEmAbertoId, true);
        if (t.situacao === 'virou_vaga' && t.vaga_id) {
          const [v] = linhas(
            await tx.execute(sql`
              select ${this.colunasDaVaga()}
                from vaga v join unidade u on u.id = v.unidade_id and u.tenant_id = v.tenant_id
               where v.id = ${t.vaga_id}::uuid and v.tenant_id = ${user.tenantId}`),
          );
          if (v && mesmaVaga(v, entrada)) return { vaga: this.vagaParaTela(v), repetido: true };
          throw new ConflictException({
            message: 'Este turno já virou uma vaga, com outros dados. Confira em Pessoas › Candidatos.',
            code: 'TURNO_JA_VIROU_VAGA',
            details: v ? { vaga: this.vagaParaTela(v) } : undefined,
          });
        }
        if (t.situacao !== 'aberto') {
          throw new ConflictException({ message: 'Este turno não está mais em aberto na Escala.', code: 'TURNO_NAO_ESTA_ABERTO' });
        }
        const ctx = await this.contexto(tx, user.tenantId, t.unidade_id, t.funcao_id, hoje);
        const c = conferirVagaClt(entrada, ctx);
        if (!c.publicavel) {
          throw new BadRequestException({
            message: `A vaga não é publicada: ${c.motivos.join(' ')}`,
            code: 'VAGA_NAO_PASSA',
            details: { itens: c.itens, motivos: c.motivos },
          });
        }
        const [v] = linhas(
          await tx.execute(sql`
            insert into vaga (tenant_id, unidade_id, funcao_id, funcao_nome, etiqueta_id, turno_id, escala, dias, primeiro_dia,
                              entrada, saida, intervalo_min, intervalo_pago, salario_mes, divisor, hora_valor, piso_mes,
                              conferencia, origem, turno_em_aberto_id, publicada_por, publicada_por_nome)
            values (${user.tenantId}, ${t.unidade_id}::uuid, ${t.funcao_id}::uuid, ${String(t.funcao_nome ?? 'Vaga')},
                    ${t.etiqueta_id}::uuid, ${t.turno_id}::uuid, ${entrada.escala}, ${arrTexto(entrada.dias)},
                    ${entrada.primeiroDia}::date, ${entrada.entrada}::time, ${entrada.saida}::time, ${entrada.intervaloMin},
                    ${entrada.intervaloPago}, ${reaisDoBanco(entrada.salarioCentavos as number)}::numeric, ${c.divisor},
                    ${reaisDoBanco(c.horaCentavos as number)}::numeric,
                    ${c.pisoCentavos !== null ? reaisDoBanco(c.pisoCentavos) : null}::numeric,
                    ${JSON.stringify(c.itens)}::jsonb, 'escala', ${t.id}::uuid, ${user.colaboradorId ?? null}::uuid,
                    ${user.nome ?? null})
            returning id`),
        );
        await tx.execute(sql`
          update turno_em_aberto set situacao = 'virou_vaga', vaga_id = ${v.id}::uuid, atualizado_em = clock_timestamp()
           where id = ${t.id}::uuid and tenant_id = ${user.tenantId}`);
        const [gravada] = linhas(
          await tx.execute(sql`
            select ${this.colunasDaVaga()}
              from vaga v join unidade u on u.id = v.unidade_id and u.tenant_id = v.tenant_id
             where v.id = ${v.id}::uuid and v.tenant_id = ${user.tenantId}`),
        );
        return { vaga: this.vagaParaTela(gravada), repetido: false };
      }),
    );
    if (!r.repetido) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        unidadeId: r.vaga.unidadeId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'pessoas',
        acao: 'vaga_clt.publicar',
        entidadeTipo: 'vaga',
        entidadeId: r.vaga.id,
        detalhe: { escala: r.vaga.escala, funcao: r.vaga.funcaoNome, salarioMes: r.vaga.salarioMes, divisor: r.vaga.divisor },
        origem: 'web',
      });
    }
    return r;
  }

  // ── as vagas abertas (a faixa de Candidatos) ────────────────────────────────────────────────────────────────────
  async lista(tenantId: string, unidade: string | null, situacao: unknown) {
    const s = situacao === undefined || situacao === '' ? 'aberta' : situacao;
    if (s !== 'aberta' && s !== 'preenchida' && s !== 'fechada') {
      throw new BadRequestException({ message: 'A situação é aberta, preenchida ou fechada.', code: 'VAGA_SITUACAO_INVALIDA' });
    }
    const lojas = await this.lojasNoEscopo(tenantId, unidade);
    if (!lojas.length) return { vagas: [] };
    const vagas = linhas(
      await this.db.execute(sql`
        select ${this.colunasDaVaga()},
               (select f->>'codigo'
                  from vaga_pagina vp, jsonb_array_elements(vp.funcoes) f
                 where vp.tenant_id = v.tenant_id and vp.unidade_id = v.unidade_id
                   and coalesce((f->>'aberta')::boolean, true)
                   and lower(btrim(f->>'nome')) = lower(btrim(v.funcao_nome))
                 limit 1) as "funcaoDaPagina"
          from vaga v join unidade u on u.id = v.unidade_id and u.tenant_id = v.tenant_id
         where v.tenant_id = ${tenantId} and v.unidade_id = any(${arrUuid(lojas.map((l) => l.id))}) and v.situacao = ${s}
         order by v.publicada_em desc, v.id
         limit 50`),
    ).map((l) => ({ ...this.vagaParaTela(l), funcaoDaPagina: l.funcaoDaPagina ?? null }));
    return { vagas };
  }

  private colunasDaVaga(): SQL {
    return sql`v.id::text as id, v.unidade_id::text as unidade_id, u.nome as loja, v.funcao_nome, v.escala, v.dias,
               v.primeiro_dia::text as primeiro_dia, to_char(v.entrada, 'HH24:MI') as entrada, to_char(v.saida, 'HH24:MI') as saida,
               v.intervalo_min, v.intervalo_pago, v.salario_mes::text as salario_mes, v.divisor, v.hora_valor::text as hora_valor,
               v.piso_mes::text as piso_mes, v.origem, v.situacao, v.publicada_por_nome,
               to_char(v.publicada_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as publicada_em,
               ((v.publicada_em at time zone ${FUSO_SQL})::date = ${hojeISO()}::date) as publicada_hoje`;
  }

  private vagaParaTela(l: any) {
    const dias: string[] = Array.isArray(l.dias) ? l.dias : [];
    return {
      id: String(l.id),
      unidadeId: String(l.unidade_id),
      loja: l.loja ?? null,
      funcaoNome: String(l.funcao_nome),
      escala: l.escala as '5x2' | '12x36',
      dias,
      primeiroDia: l.primeiro_dia ?? null,
      entrada: l.entrada,
      saida: l.saida,
      intervaloMin: Number(l.intervalo_min),
      intervaloPago: !!l.intervalo_pago,
      salarioMes: Number(l.salario_mes),
      divisor: Number(l.divisor),
      horaValor: Number(l.hora_valor),
      pisoMes: l.piso_mes === null || l.piso_mes === undefined ? null : Number(l.piso_mes),
      origem: l.origem,
      situacao: l.situacao,
      publicadaPorNome: l.publicada_por_nome ?? null,
      publicadaEm: l.publicada_em,
      publicadaHoje: l.publicada_hoje === true,
      ...textosDaVaga(l.escala, dias, l.entrada, l.saida),
    };
  }
}
