import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { cnpjLimpo, cnpjValido } from '../../common/cnpj';
import { somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { sqlUnidade, sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { periculosidadeDoTurno, veiculoQueVale } from '../../common/motofrete';
import { ehPrestador } from '../../common/prestador';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import {
  cnpjMascarado,
  daAuditoria,
  exigirMei,
  exigirVerValores,
  iso,
  linhas,
  pessoaDoMotofrete,
  podeEditar,
  podeVerValores,
} from './acesso-ao-motofrete';
import { AjustesDoMotofreteDto, CadastroDoEntregadorDto } from './dto/motofrete.dto';
import { EntregadorService } from './entregador.service';
import { lojasQueMedem } from './lojas-que-medem';
import { NfseDoPrestadorService } from './nfse-do-prestador.service';
import { PastaDoMotofreteService } from './pasta-do-motofrete.service';
import { diasDeSaidas, type SaidaMedida } from './saidas-do-entregador';
import { documentosTravam, situacaoDosEntregadores, type SituacaoDoEntregador } from './situacao-dos-entregadores';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DELIVERY › ENTREGADORES (frente 5 da contratação, fase 11; migs 594 e 596; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Entregadores"): a lista de quem entrega, com o vínculo, a pasta do motofrete, o último turno e a nota do MEI, e a gaveta de
// cada um. Só NUVEM. A conta a pagar, a situação da pasta e a periculosidade vêm das mesmas funções do fechamento, do despacho e da
// convocação (V74): aqui nada é recalculado.

/** Quantos dias com saída a gaveta mostra. */
const DIAS_NA_GAVETA = 5;

/** A periculosidade é de empregado: o MEI recebe por entrega, sem os 30%. */
const periculosidadeDe = (s: SituacaoDoEntregador): number => (ehPrestador(s.vinculo) ? 0 : periculosidadeDoTurno(s.funcao, s.veiculo));
const listaDeIds = (ids: string[]): SQL => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

@Injectable()
export class CadastroDoEntregadorService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly entregadores: EntregadorService,
    private readonly pastas: PastaDoMotofreteService,
    private readonly notas: NfseDoPrestadorService,
  ) {}

  // ── A lista ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** GET /entregador/motofrete — os ativos com função de entregador, desta loja ou sem loja, em ordem alfabética (sem ranking). */
  async listar(user: AuthUser, unidade: string | null) {
    const tenantId = user.tenantId;
    const verFin = podeVerValores(user);
    const hoje = await dataDaLoja(this.db, tenantId, unidade);
    const pessoas = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome, c.vinculo::text as vinculo, c.unidade_id::text as unidade_id
          from colaborador c
          join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.status = 'ativo' and c.deleted_at is null and f.nome ilike '%entregador%'
               ${sqlUnidadeOuRede('c.unidade_id', unidade)}`),
    ).map((x) => ({ id: String(x.id), nome: String(x.nome), vinculo: String(x.vinculo), unidadeId: (x.unidade_id ?? null) as string | null }));
    pessoas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || (a.id < b.id ? -1 : 1));
    const ids = pessoas.map((p) => p.id);
    const situacoes = await situacaoDosEntregadores(this.db, tenantId, ids, hoje);
    const horas = verFin ? await this.horaDoContrato(tenantId, ids) : new Map<string, number>();
    const turnos = await this.ultimosTurnos(tenantId, pessoas.filter((p) => !ehPrestador(p.vinculo)).map((p) => p.id));
    const notas = await this.notas.situacoes(tenantId, pessoas);
    const mede = await lojasQueMedem(this.db, tenantId);
    return {
      hoje,
      documentosTravam: await documentosTravam(this.db, tenantId),
      podeEditar: podeEditar(user),
      verFinanceiro: verFin,
      entregadores: pessoas.map((p) => {
        const s = situacoes.get(p.id)!;
        const kmMedido = mede(p.unidadeId ?? unidade);
        return {
          colaboradorId: p.id,
          nome: p.nome,
          vinculo: p.vinculo,
          veiculo: veiculoQueVale(s.veiculo),
          veiculoInformado: s.veiculo !== null,
          horaDiaCentavos: horas.get(p.id) ?? null,
          periculosidadePct: periculosidadeDe(s),
          pasta: { situacao: s.pasta.situacao, itens: s.pasta.itens },
          // Sem a medida (Contratação desligada), o último dia gravado é de antes de desligar: não é o último turno dele (V37).
          kmMedido,
          ultimoTurno: kmMedido ? (turnos.get(p.id) ?? null) : null,
          nfse: notas.get(p.id)!,
        };
      }),
    };
  }

  /** O valor da hora de dia do contrato de cada intermitente (a admissão que vale: no máximo uma por pessoa). */
  private async horaDoContrato(tenantId: string, ids: string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const r = linhas(
      await this.db.execute(sql`
        select colaborador_id::text as id, hora_dia_centavos from admissao
         where tenant_id = ${tenantId}::uuid and colaborador_id in (${listaDeIds(ids)}) and vinculo = 'intermitente'
           and situacao <> 'encerrada' and hora_dia_centavos is not null`),
    );
    return new Map(r.map((x) => [String(x.id), Number(x.hora_dia_centavos)]));
  }

  /**
   * O último dia de trabalho de cada um: o mais novo entre o da última saída gravada e o da última conta do dia com marcação. As
   * horas são as da convocação aceita daquele dia (a 1ª entrada e a última saída, se forem duas). Uma consulta para todos.
   */
  private async ultimosTurnos(tenantId: string, ids: string[]) {
    const mapa = new Map<string, { data: string; inicio: string | null; fim: string | null; saidas: number; metros: number | null; pendentes: number }>();
    if (!ids.length) return mapa;
    const dele = sql`tenant_id = ${tenantId}::uuid and colaborador_id in (${listaDeIds(ids)})`;
    const r = linhas(
      await this.db.execute(sql`
        with dia as (
          select colaborador_id, max(data) as data
            from (select colaborador_id, data from entregador_km where ${dele}
                  union all
                  select colaborador_id, data from conta_do_dia
                   where ${dele} and tipo = 'turno' and situacao <> 'esperando_ponto' and jsonb_array_length(marcacoes) > 0) x
           group by colaborador_id),
        km as (
          select k.colaborador_id, count(*)::int as saidas, sum(k.metros)::int as metros, (count(*) filter (where k.metros is null))::int as pendentes
            from entregador_km k join dia d on d.colaborador_id = k.colaborador_id and d.data = k.data
           where k.tenant_id = ${tenantId}::uuid
           group by k.colaborador_id),
        turno as (
          select c.colaborador_id, (array_agg(to_char(c.hora_inicio, 'HH24:MI') order by c.hora_inicio))[1] as inicio,
                 (array_agg(to_char(c.hora_fim, 'HH24:MI') order by c.hora_inicio desc))[1] as fim
            from convocacao c join dia d on d.colaborador_id = c.colaborador_id and d.data = c.data
           where c.tenant_id = ${tenantId}::uuid and c.situacao = 'aceita'
           group by c.colaborador_id)
        select d.colaborador_id::text as id, to_char(d.data, 'YYYY-MM-DD') as data, t.inicio, t.fim,
               coalesce(k.saidas, 0) as saidas, k.metros, coalesce(k.pendentes, 0) as pendentes
          from dia d
          left join km k on k.colaborador_id = d.colaborador_id
          left join turno t on t.colaborador_id = d.colaborador_id`),
    );
    for (const x of r)
      mapa.set(String(x.id), {
        data: String(x.data),
        inicio: x.inicio ?? null,
        fim: x.fim ?? null,
        saidas: Number(x.saidas),
        metros: x.metros == null ? null : Number(x.metros),
        pendentes: Number(x.pendentes),
      });
    return mapa;
  }

  // ── A gaveta ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** GET /entregador/motofrete/:colaboradorId. */
  async ver(user: AuthUser, unidade: string | null, colaboradorId: string) {
    const tenantId = user.tenantId;
    const verFin = podeVerValores(user);
    const p = await pessoaDoMotofrete(this.db, user, unidade, colaboradorId);
    const hoje = await dataDaLoja(this.db, tenantId, unidade ?? p.unidadeId);
    const s = (await situacaoDosEntregadores(this.db, tenantId, [p.id], hoje)).get(p.id)!;
    const mei = ehPrestador(p.vinculo);
    const { pasta, substituto } = await this.pastas.daGaveta(this.db, tenantId, p.id, s);
    const conta = (await this.entregadores.pagamentoEmAberto(this.db, tenantId, [p.id])).get(p.id)!;
    return {
      colaboradorId: p.id,
      nome: p.nome,
      sexo: p.sexo,
      funcao: p.funcao,
      vinculo: p.vinculo,
      veiculo: veiculoQueVale(s.veiculo),
      veiculoInformado: s.veiculo !== null,
      periculosidadePct: periculosidadeDe(s),
      hoje,
      documentosTravam: await documentosTravam(this.db, tenantId),
      horaDiaCentavos: verFin ? ((await this.horaDoContrato(tenantId, [p.id])).get(p.id) ?? null) : null,
      kmCentavos: verFin ? s.kmCentavos : null,
      cnpjMascarado: mei ? cnpjMascarado(s.cnpj) : null,
      modeloDePagamento: conta.cfg.modelo,
      pasta,
      substituto,
      diasComEntrega: await this.diasComEntrega(tenantId, unidade, p.id, hoje.slice(0, 7)),
      dias: await this.ultimosDias(tenantId, p.id, verFin),
      kmMedido: (await lojasQueMedem(this.db, tenantId))(p.unidadeId ?? unidade),
      nfse: mei ? await this.notas.daGaveta(this.db, tenantId, p.id, verFin) : null,
    };
  }

  /** Os dias do mês com entrega concluída: os mesmos de Relatórios de entrega › Por entregador (a mesma loja e o mesmo fuso — V74). */
  private async diasComEntrega(tenantId: string, unidade: string | null, colaboradorId: string, mes: string) {
    const primeiro = `${mes}-01`;
    const proximo = `${somarDias(primeiro, 31).slice(0, 7)}-01`;
    const r = linhas(
      await this.db.execute(sql`
        select distinct to_char(${noFuso('concluido_em')}, 'YYYY-MM-DD') as dia from pedido_externo
         where tenant_id = ${tenantId}::uuid and entregador_id = ${colaboradorId}::uuid and status = 'concluido'
               ${sqlUnidade('unidade_id', unidade)}
           and ${noPeriodoDeDias(sql`concluido_em`, primeiro, somarDias(proximo, -1))}
         order by 1`),
    );
    return { mes, dias: r.map((x) => String(x.dia)) };
  }

  /** Os últimos dias com saída, com o km de cada uma e a conta do dia do intermitente. */
  private async ultimosDias(tenantId: string, colaboradorId: string, verFin: boolean) {
    const saidas = linhas(
      await this.db.execute(sql`
        with ultimos as (
          select distinct data from entregador_km
           where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid
           order by data desc limit ${DIAS_NA_GAVETA})
        select k.id::text as id, to_char(k.data, 'YYYY-MM-DD') as data, ${iso('k.saiu_em')} as saiu_em, ${iso('k.voltou_em')} as voltou_em,
               k.paradas, k.metros, k.km_centavos, k.motivo
          from entregador_km k join ultimos u on u.data = k.data
         where k.tenant_id = ${tenantId}::uuid and k.colaborador_id = ${colaboradorId}::uuid
         order by k.data desc, k.saiu_em, k.id`),
    );
    if (!saidas.length) return [];
    const datas = [...new Set(saidas.map((x) => String(x.data)))];
    const contas = linhas(
      await this.db.execute(sql`
        select distinct on (data) to_char(data, 'YYYY-MM-DD') as data, convocacao_id::text as id from conta_do_dia
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and tipo = 'turno'
           and data in (${sql.join(datas.map((d) => sql`${d}::date`), sql`, `)})
         order by data, criado_em, id`),
    );
    const medidas = saidas.map(
      (x): SaidaMedida => ({
        data: String(x.data),
        id: String(x.id),
        saiuEm: x.saiu_em ?? null,
        voltouEm: x.voltou_em ?? null,
        paradas: Number(x.paradas),
        metros: x.metros == null ? null : Number(x.metros),
        kmCentavos: x.km_centavos == null ? null : Number(x.km_centavos),
        motivo: x.motivo ?? null,
      }),
    );
    return diasDeSaidas(medidas, new Map(contas.map((c) => [String(c.data), String(c.id)])), verFin);
  }

  // ── As gravações ───────────────────────────────────────────────────────────────────────────────────────────────────

  /** PUT /entregador/motofrete/:colaboradorId — com que entrega, o valor por km e o CNPJ do MEI. O campo ausente fica como está (V16). */
  async salvar(user: AuthUser, unidade: string | null, colaboradorId: string, corpo: unknown) {
    const d = lerPelaPorta(CadastroDoEntregadorDto, corpo);
    const muda = { veiculo: d.veiculo !== undefined, km: d.kmCentavos !== undefined, cnpj: d.cnpj !== undefined };
    if (!muda.veiculo && !muda.km && !muda.cnpj)
      throw new BadRequestException({ code: 'CORPO_INVALIDO', message: 'Diga o que mudar no cadastro.' });
    if (muda.km) exigirVerValores(user, 'O valor por km');
    const cnpj = d.cnpj ? cnpjLimpo(d.cnpj) : null;
    if (d.cnpj && !cnpjValido(cnpj)) throw new BadRequestException({ code: 'CORPO_INVALIDO', campo: 'cnpj', message: 'Confira o CNPJ: ele não fecha.' });
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const p = await pessoaDoMotofrete(tx, user, unidade, colaboradorId, true);
        if (cnpj) exigirMei(p, 'O CNPJ');
        const [antes] = linhas(
          await tx.execute(sql`
            select veiculo, km_centavos, cnpj from entregador_cadastro where colaborador_id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid`),
        );
        // A nota anexada é conferida contra o CNPJ do cadastro no pagamento: trocar o CNPJ com ela à espera travaria o pagamento.
        if (muda.cnpj && (antes?.cnpj ?? null) !== cnpj) {
          const [aberta] = linhas(
            await tx.execute(sql`
              select 1 from entregador_nfse
               where colaborador_id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid and fechamento_id is null and retirada_em is null`),
          );
          if (aberta)
            throw new ConflictException({ code: 'NFSE_JA_ANEXADA', message: 'Há uma NFS-e anexada com o CNPJ de agora. Tire a nota antes de mudar o CNPJ.' });
        }
        const [r] = linhas(
          await tx.execute(sql`
            insert into entregador_cadastro as e (colaborador_id, tenant_id, veiculo, km_centavos, cnpj, atualizado_por)
            values (${p.id}::uuid, ${user.tenantId}::uuid, ${d.veiculo ?? null}, ${d.kmCentavos ?? null}::int, ${cnpj}, ${user.colaboradorId ?? null}::uuid)
            on conflict (colaborador_id) do update set
              veiculo = case when ${muda.veiculo}::boolean then excluded.veiculo else e.veiculo end,
              km_centavos = case when ${muda.km}::boolean then excluded.km_centavos else e.km_centavos end,
              cnpj = case when ${muda.cnpj}::boolean then excluded.cnpj else e.cnpj end,
              atualizado_por = excluded.atualizado_por
            returning veiculo, km_centavos, cnpj`),
        );
        const mudou = [
          ...(muda.veiculo && (antes?.veiculo ?? null) !== r.veiculo ? ['veiculo'] : []),
          ...(muda.km && (antes?.km_centavos ?? null) !== r.km_centavos ? ['kmCentavos'] : []),
          ...(muda.cnpj && (antes?.cnpj ?? null) !== r.cnpj ? ['cnpj'] : []),
        ];
        if (mudou.length)
          await this.auditoria.registrarNaTransacao(
            tx,
            daAuditoria(user, p, 'motofrete.cadastro.salvar', { mudou, ...(mudou.includes('veiculo') ? { veiculo: r.veiculo } : {}) }),
          );
        return {
          veiculo: veiculoQueVale(r.veiculo),
          veiculoInformado: r.veiculo !== null,
          kmCentavos: podeVerValores(user) && r.km_centavos !== null ? Number(r.km_centavos) : null,
          cnpjMascarado: ehPrestador(p.vinculo) ? cnpjMascarado(r.cnpj) : null,
        };
      }),
    );
  }

  /** PUT /entregador/motofrete/ajustes — "Documento vencido ou faltando": só avisar, ou travar a convocação e a oferta de pedido. */
  async salvarAjustes(user: AuthUser, corpo: unknown): Promise<{ documentosTravam: boolean }> {
    const { documentosTravam: travam } = lerPelaPorta(AjustesDoMotofreteDto, corpo);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        // Só esta coluna: a empresa sem configuração nasce com os padrões da tabela, os mesmos que o código usa sem a linha.
        await tx.execute(sql`
          insert into entregador_config (tenant_id, documentos_travam) values (${user.tenantId}::uuid, ${travam}::boolean)
          on conflict (tenant_id) do update set documentos_travam = excluded.documentos_travam`);
        await this.auditoria.registrarNaTransacao(tx, {
          ...daAuditoria(user, { id: user.tenantId, unidadeId: null }, 'motofrete.ajuste.documentos', { documentosTravam: travam }),
          entidadeTipo: 'entregador_config',
        });
        return { documentosTravam: travam };
      }),
    );
  }
}
