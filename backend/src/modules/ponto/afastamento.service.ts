import { ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { idDoAutor, nomeDoAutor } from '../../common/autor-da-acao';
import { hojeISO, somarDias } from '../../common/data';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { pontoNaLoja } from '../../common/ponto-na-secullum';
import { CODIGO_PRESTADOR_FORA_DO_PONTO, ehPrestador, MSG_PRESTADOR_FORA_DO_PONTO, VINCULO_PRESTADOR } from '../../common/prestador';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PontoService } from './ponto.service';
import {
  abonosDoPeriodo,
  ALCANCE_PARA_TRAS,
  avisoDeAnotado,
  CODIGOS_DO_AFASTAMENTO,
  contaDoAfastamento,
  diaDaVolta,
  fraseDoPonto,
  FRASES_DO_AFASTAMENTO,
  JANELA_DA_SOMA,
  justificativaDoAfastamento,
  lerPedido,
  lerPeriodoDaLista,
  recusaPorCruzar,
  seCruzam,
  ultimoDia,
  type AbonosDoPeriodo,
  type ContaDoAfastamento,
  type PedidoDeAfastamento,
  type Periodo,
} from './afastamento';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
/** Quantos a lista traz por vez (o total vai junto). */
const NA_LISTA = 200;

interface Pessoa {
  id: string;
  nome: string;
  unidadeId: string | null;
  loja: string | null;
}
interface Anotado extends Periodo {
  id: string;
}

/** O que a tela mostra do afastamento, antes e depois de anotar. */
export interface AfastamentoNaTela extends ContaDoAfastamento {
  colaboradorId: string;
  nome: string;
  primeiroDia: string;
  dias: number;
  ponto: { escalados: string[]; abonar: string[]; jaAbonados: string[]; comMarcacao: string[]; naSecullum: boolean; texto: string };
}

// ANOTAR UM AFASTAMENTO (LD-9; mig 617, `ponto_afastamento`, só nuvem). Quem, o primeiro dia e quantos dias — nada do papel e
// nada do motivo. Os dias escalados saem abonados na MESMA transação em que o afastamento é gravado: ou tudo, ou nada. Uma
// trava por pessoa põe em fila dois envios ao mesmo tempo, e o segundo relê o que o primeiro gravou.
@Injectable()
export class AfastamentoService {
  private readonly logger = new Logger(AfastamentoService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ponto: PontoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O que vai acontecer, sem gravar: as datas, a soma dos 60 dias e os dias da escala. Muda a cada campo da tela. */
  async previa(user: AuthUser, atual: string | null, consulta: unknown): Promise<AfastamentoNaTela & { podeAnotar: boolean; motivo: string | null; jaAnotado: boolean }> {
    this.exigirDaLoja(user);
    const p = lerPedido(consulta, hojeISO(), true);
    const pessoa = await this.pessoaDaLoja(this.db, user.tenantId, atual, p.colaboradorId);
    const outros = await this.vizinhos(this.db, user.tenantId, p);
    const mesmo = outros.find((o) => o.primeiroDia === p.primeiroDia && o.dias === p.dias);
    const cruza = mesmo ? undefined : outros.find((o) => seCruzam(o, p));
    const { tela } = await this.naTela(this.db, user.tenantId, pessoa, p, outros);
    return {
      ...tela,
      podeAnotar: !cruza,
      motivo: cruza ? String((recusaPorCruzar(pessoa.nome, cruza).getResponse() as any).message) : null,
      jaAnotado: !!mesmo,
    };
  }

  /**
   * Anota e abona. O mesmo pedido de novo (o botão tocado duas vezes, a resposta perdida) não cria outro: devolve o que está
   * anotado e abona só o dia que entrou na escala depois. Outro período em cima de um já anotado: 409 com o que está lá.
   */
  async anotar(user: AuthUser, atual: string | null, corpo: unknown): Promise<AfastamentoNaTela & { id: string; jaAnotado: boolean; abonados: number; aviso: string }> {
    this.exigirDaLoja(user);
    const p = lerPedido(corpo, hojeISO());
    const feito = await repetirNoImpasse(
      () =>
        this.db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`afastamento:${user.tenantId}:${p.colaboradorId}`}))`);
          const pessoa = await this.pessoaDaLoja(tx, user.tenantId, atual, p.colaboradorId);
          const outros = await this.vizinhos(tx, user.tenantId, p);
          const mesmo = outros.find((o) => o.primeiroDia === p.primeiroDia && o.dias === p.dias);
          const cruza = mesmo ? undefined : outros.find((o) => seCruzam(o, p));
          if (cruza) throw recusaPorCruzar(pessoa.nome, cruza);
          const { tela, abonar } = await this.naTela(tx, user.tenantId, pessoa, p, outros);
          const id = mesmo?.id ?? (await this.gravar(tx, user, pessoa, p, abonar.length));
          if (abonar.length) {
            if (mesmo)
              await tx.execute(sql`
                update ponto_afastamento set dias_abonados = least(dias, dias_abonados + ${abonar.length}::int)
                 where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid`);
            await this.abonar(tx, user, p, abonar);
          }
          return { id, tela, unidadeId: pessoa.unidadeId, jaAnotado: !!mesmo, abonados: abonar.length };
        }),
      { aoRepetir: (n) => this.logger.warn(`impasse ao anotar o afastamento — tentativa ${n}`) },
    );
    // Nada mudou (o mesmo pedido de novo, sem dia novo na escala): não há o que anotar na trilha.
    if (!feito.jaAnotado || feito.abonados)
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        unidadeId: feito.unidadeId,
        atorId: idDoAutor(user),
        atorPerfil: user.categoria,
        tipo: 'ponto',
        acao: feito.jaAnotado ? 'afastamento_abonou_mais' : 'anotou_afastamento',
        entidadeTipo: 'ponto_afastamento',
        entidadeId: feito.id,
        detalhe: { colaboradorId: p.colaboradorId, primeiroDia: p.primeiroDia, dias: p.dias, abonados: feito.abonados },
      } as any);
    return { ...feito.tela, id: feito.id, jaAnotado: feito.jaAnotado, abonados: feito.abonados, aviso: avisoDeAnotado(p, feito.abonados, feito.jaAnotado) };
  }

  /** Quem a tela oferece em "Quem": as pessoas da loja em uso ou sem loja que ainda trabalham nela, menos o MEI prestador. */
  async pessoas(user: AuthUser, atual: string | null) {
    this.exigirDaLoja(user);
    const r = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome, f.nome as funcao, u.nome as loja
          from colaborador c
          left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
          left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
         where c.tenant_id = ${user.tenantId}::uuid and c.deleted_at is null and c.desligado_em is null
           and c.vinculo::text is distinct from ${VINCULO_PRESTADOR} ${this.daLoja(atual)}
         order by c.nome, c.id`),
    );
    return { pessoas: r.map((l) => ({ id: l.id as string, nome: l.nome as string, funcao: (l.funcao ?? null) as string | null, loja: (l.loja ?? null) as string | null })) };
  }

  /** Os afastamentos anotados da loja em uso (o presidente em "Todas": da empresa), do mais novo ao mais antigo. */
  async listar(user: AuthUser, atual: string | null, consulta: unknown) {
    this.exigirDaLoja(user);
    const hoje = hojeISO();
    const f = lerPeriodoDaLista(consulta, hoje);
    const r = linhas(
      await this.db.execute(sql`
        select a.id::text as id, a.colaborador_id::text as "colaboradorId", c.nome, u.nome as loja, a.primeiro_dia::text as "primeiroDia", a.dias,
               a.dias_abonados as "diasAbonados", a.anotado_por_nome as "anotadoPor", a.criado_em as "anotadoEm", count(*) over ()::int as total
          from ponto_afastamento a
          join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
          left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
         where a.tenant_id = ${user.tenantId}::uuid and c.deleted_at is null ${this.daLoja(atual)}
           and a.primeiro_dia + a.dias - 1 >= ${f.de}::date
           ${f.ate ? sql`and a.primeiro_dia <= ${f.ate}::date` : sql``}
           ${f.colaboradorId ? sql`and a.colaborador_id = ${f.colaboradorId}::uuid` : sql``}
         order by a.primeiro_dia desc, a.id
         limit ${NA_LISTA}`),
    );
    return {
      de: f.de,
      ate: f.ate,
      quantos: r.length ? Number(r[0].total) : 0,
      itens: r.map((l) => {
        const p: Periodo = { primeiroDia: String(l.primeiroDia), dias: Number(l.dias) };
        const fim = ultimoDia(p);
        return {
          id: l.id,
          colaboradorId: l.colaboradorId,
          nome: l.nome,
          loja: l.loja ?? null,
          ...p,
          ultimoDia: fim,
          volta: diaDaVolta(p),
          situacao: p.primeiroDia > hoje ? 'ainda_vai' : fim < hoje ? 'ja_voltou' : 'fora',
          diasAbonados: Number(l.diasAbonados),
          anotadoPor: l.anotadoPor ?? null,
          anotadoEm: new Date(l.anotadoEm).toISOString(),
        };
      }),
    };
  }

  // ── por dentro ──

  /**
   * Quem ficou fora, e por quantos dias, é dado da pessoa: o técnico da DMS só com o acesso total que o presidente libera, como
   * nas admissões e nas fichas de candidato (`PACOTE_SUPORTE`).
   */
  private exigirDaLoja(user: AuthUser): void {
    if (user.categoria === 'suporte' && !podeAcessar(user.permissoes, 'admissoes')) throw new ForbiddenException(FRASES_DO_AFASTAMENTO.suporte);
  }

  /** As pessoas da loja em uso ou sem loja; o perfil sem loja nenhuma (cadastro incompleto) não vê ninguém. */
  private daLoja(atual: string | null): SQL {
    return atual === NIL_UUID ? sql`and false` : sqlUnidadeOuRede('c.unidade_id', atual);
  }

  /** A pessoa, da empresa e da loja em uso. De outra loja, de outra empresa ou excluída: a mesma resposta, 404. */
  private async pessoaDaLoja(exec: any, tenantId: string, atual: string | null, id: string): Promise<Pessoa> {
    const [l] = linhas(
      await exec.execute(sql`
        select c.id::text as id, c.nome, c.unidade_id::text as "unidadeId", c.vinculo::text as vinculo, u.nome as loja
          from colaborador c left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
         where c.id = ${id}::uuid and c.tenant_id = ${tenantId}::uuid and c.deleted_at is null ${this.daLoja(atual)}`),
    );
    if (!l) throw new NotFoundException({ message: FRASES_DO_AFASTAMENTO.pessoa, code: CODIGOS_DO_AFASTAMENTO.pessoa });
    if (ehPrestador(l.vinculo)) throw new ConflictException({ statusCode: 409, code: CODIGO_PRESTADOR_FORA_DO_PONTO, message: MSG_PRESTADOR_FORA_DO_PONTO });
    return { id: l.id, nome: l.nome, unidadeId: l.unidadeId ?? null, loja: l.loja ?? null };
  }

  /** Os afastamentos da pessoa que podem encostar neste ou entrar na soma (dele ou de um anotado depois). */
  private async vizinhos(exec: any, tenantId: string, p: PedidoDeAfastamento): Promise<Anotado[]> {
    const r = linhas(
      await exec.execute(sql`
        select id::text as id, primeiro_dia::text as "primeiroDia", dias from ponto_afastamento
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid
           and primeiro_dia between ${somarDias(p.primeiroDia, -ALCANCE_PARA_TRAS)}::date and ${somarDias(ultimoDia(p), JANELA_DA_SOMA)}::date
         order by primeiro_dia`),
    );
    return r.map((l) => ({ id: l.id, primeiroDia: String(l.primeiroDia), dias: Number(l.dias) }));
  }

  /** O que a tela mostra e, à parte, os abonos a gravar: os minutos de cada dia não saem na resposta. */
  private async naTela(exec: any, tenantId: string, pessoa: Pessoa, p: PedidoDeAfastamento, outros: Anotado[]): Promise<{ tela: AfastamentoNaTela; abonar: AbonosDoPeriodo['abonar'] }> {
    const espelho = await this.ponto.espelho(tenantId, p.colaboradorId, p.primeiroDia, ultimoDia(p), null, exec);
    const abonos = abonosDoPeriodo(p, espelho.dias);
    const naSecullum = (await pontoNaLoja(exec, tenantId, pessoa.unidadeId)).estado === 'secullum';
    const periodo: Periodo = { primeiroDia: p.primeiroDia, dias: p.dias };
    const tela: AfastamentoNaTela = {
      colaboradorId: pessoa.id,
      nome: pessoa.nome,
      ...periodo,
      ...contaDoAfastamento(periodo, outros.filter((o) => !seCruzam(o, p))),
      ponto: {
        escalados: abonos.escalados,
        abonar: abonos.abonar.map((x) => x.data),
        jaAbonados: abonos.jaAbonados,
        comMarcacao: abonos.comMarcacao,
        naSecullum,
        texto: fraseDoPonto(abonos, naSecullum),
      },
    };
    return { tela, abonar: abonos.abonar };
  }

  private async gravar(tx: any, user: AuthUser, pessoa: Pessoa, p: PedidoDeAfastamento, abonados: number): Promise<string> {
    const [l] = linhas(
      await tx.execute(sql`
        insert into ponto_afastamento (tenant_id, unidade_id, colaborador_id, primeiro_dia, dias, dias_abonados, anotado_por, anotado_por_nome)
        values (${user.tenantId}::uuid, ${pessoa.unidadeId}::uuid, ${p.colaboradorId}::uuid, ${p.primeiroDia}::date, ${p.dias}::int, ${abonados}::int,
                ${idDoAutor(user)}::uuid,
                coalesce(${nomeDoAutor(user)}::text, (select nome from colaborador where id = ${idDoAutor(user)}::uuid and tenant_id = ${user.tenantId}::uuid)))
        returning id::text as id`),
    );
    return l.id;
  }

  /** Um ajuste por dia escalado, todos numa instrução. O ajuste sincroniza: o servidor da loja recebe os abonos como os de sempre. */
  private async abonar(tx: any, user: AuthUser, p: PedidoDeAfastamento, dias: AbonosDoPeriodo['abonar']): Promise<void> {
    await tx.execute(sql`
      insert into ponto_ajuste (tenant_id, colaborador_id, data, tipo, minutos, justificativa, autor_id, created_at)
      select ${user.tenantId}::uuid, ${p.colaboradorId}::uuid, d.data, 'abono', d.minutos, ${justificativaDoAfastamento(p)}::text, ${idDoAutor(user)}::uuid,
             clock_timestamp()
        from jsonb_to_recordset(${JSON.stringify(dias)}::jsonb) as d(data date, minutos integer)`);
  }
}
