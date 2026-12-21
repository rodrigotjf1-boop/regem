import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { dataDaLoja } from '../../common/data-da-loja';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { diasDeContratoNoMes, PERCENTUAL_DO_VALE_DA_LEI, valeDoMes } from '../../common/vale-transporte';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { lojasDaLeitura } from '../convocacao/lojas-da-leitura';
import { APessoa } from '../convocacao/textos';
import { ModuloService } from '../modulo/modulo.service';
import { exigirQuemPaga } from './acesso-da-conta';
import { linhas, UUID } from './conta-lida';
import { ValeDoMesDto, ValorDoDiaDto } from './dto/conta-do-dia.dto';
import {
  contaDoCredito,
  contaDoDescontoDoMes,
  fimDoMes,
  mesAnterior,
  mesPorExtenso,
  mesSeguinte,
  notaDoValeDoMes,
  textoDaOrigem,
  type OrigemDoValorDoDia,
} from './textos-do-vale-do-mes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O VALE-TRANSPORTE DO MÊS DE QUEM É CLT (12x36 e 5x2; mig 600; pedido do dono de 21/12/2026: "adicione o cálculo de vale
// transporte logo"). O intermitente tem o vale por turno, na conta do dia (`vale-do-turno.service.ts`); quem é CLT tem o mês: os
// dias da Escala × o valor do dia = o crédito no cartão, menos as faltas do mês anterior; o desconto vai na folha, que a
// contabilidade fecha (CI-21, híbrido). A regra e a conta em `common/vale-transporte.ts`.
//
// Quem entra: a admissão do Regem CLT, pronta, que pediu o vale (`vt_quer`), começando até o fim do mês. Quem é CLT e não entrou
// pela admissão do Regem não tem o salário nem a declaração do vale aqui — fica de fora (a tela diz).

/** O teto da lista: uma loja com mais gente que isso pede a contabilidade, e a tela diz que cortou (V39). */
export const LIMITE_DO_VALE_DO_MES = 200;

const VINCULO: Record<string, string> = { clt_12x36: 'CLT 12x36', clt_5x2: 'CLT 5x2', intermitente: 'intermitente' };

/** O valor do dia: o que a loja informou vence; senão, o que a pessoa disse na ficha (a ida mais a volta, ou o gasto do dia). */
export function valorDoDiaDaAdmissao(x: {
  vt_valor_dia_centavos: unknown;
  valor_ida: unknown;
  valor_volta: unknown;
  gasto_dia: unknown;
}): { valorCentavos: number | null; origem: OrigemDoValorDoDia } {
  const daLoja = Number(x.vt_valor_dia_centavos);
  if (x.vt_valor_dia_centavos !== null && x.vt_valor_dia_centavos !== undefined && daLoja > 0) return { valorCentavos: Math.trunc(daLoja), origem: 'loja' };
  const cent = (v: unknown) => {
    const n = v === null || v === undefined ? NaN : Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
  };
  const ficha = cent(x.valor_ida) + cent(x.valor_volta) || cent(x.gasto_dia);
  return ficha > 0 ? { valorCentavos: ficha, origem: 'ficha' } : { valorCentavos: null, origem: null };
}

@Injectable()
export class ValeDoMesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
  ) {}

  protected agora(): Date {
    return new Date();
  }

  /** GET /contas-do-dia/vale-do-mes?mes=AAAA-MM — sem o mês, o que vem (o vale se credita antes: Lei 7.418/1985, art. 1º). */
  async listar(user: AuthUser, unidade: string | null, consulta: unknown) {
    exigirQuemPaga(user);
    const q = lerPelaPorta(ValeDoMesDto, consulta ?? {});
    const lojas = await lojasDaLeitura(this.db, this.modulos, user.tenantId, unidade);
    const hoje = await dataDaLoja(this.db, user.tenantId, unidade ?? lojas[0] ?? null, this.agora());
    const mes = q.mes ?? mesSeguinte(hoje.slice(0, 7));
    const base = {
      mes,
      titulo: `Vale-transporte de ${mesPorExtenso(mes)}`,
      anterior: mesAnterior(mes),
      seguinte: mesSeguinte(mes),
    };
    if (!lojas.length) return { ...base, linhas: [], totais: null, cortada: false, nota: notaDoValeDoMes([]) };
    const ini = `${mes}-01`;
    const fim = fimDoMes(mes);
    const antIni = `${mesAnterior(mes)}-01`;
    const antFim = fimDoMes(mesAnterior(mes));
    const asLojas = sql.join(lojas.map((id) => sql`${id}::uuid`), sql`, `);
    // As admissões primeiro (com o teto), e a Escala agregada uma vez para elas (V166: nunca uma consulta por pessoa).
    const r = linhas(
      await this.db.execute(sql`
        with adm as (
          select a.id, a.tenant_id, a.unidade_id, a.colaborador_id, a.vinculo, a.salario_mes_centavos, a.vt_valor_dia_centavos,
                 a.data_inicio, coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo,
                 cand.valor_ida::float8 as valor_ida, cand.valor_volta::float8 as valor_volta, cand.gasto_dia::float8 as gasto_dia,
                 coalesce(aj.vale_desconto_pct, ${PERCENTUAL_DO_VALE_DA_LEI}::smallint) as pct, u.nome as loja
            from admissao a
            join colaborador col on col.id = a.colaborador_id and col.tenant_id = a.tenant_id
            join unidade u on u.id = a.unidade_id and u.tenant_id = a.tenant_id
            left join colaborador_dados_pessoais dp on dp.colaborador_id = a.colaborador_id and dp.tenant_id = a.tenant_id
            left join candidato cand on cand.id = a.candidato_id and cand.tenant_id = a.tenant_id
            left join contratacao_ajuste aj on aj.tenant_id = a.tenant_id and aj.unidade_id = a.unidade_id
           where a.tenant_id = ${user.tenantId}::uuid and a.unidade_id in (${asLojas})
             and a.vinculo in ('clt_12x36', 'clt_5x2') and a.situacao = 'pronta' and a.vt_quer is true
             and (a.data_inicio is null or a.data_inicio <= ${fim}::date)
           order by coalesce(nullif(btrim(dp.nome_social), ''), col.nome), a.id
           limit ${LIMITE_DO_VALE_DO_MES + 1}),
        esc as (
          select e.colaborador_id,
                 count(distinct e.data) filter (where e.data between greatest(${ini}::date, coalesce(adm.data_inicio, ${ini}::date)) and ${fim}::date) as dias,
                 count(distinct e.data) filter (where e.data between ${antIni}::date and ${antFim}::date
                                                  and e.presenca in ('falta_justificada', 'falta_injustificada')) as faltas
            from escala_alocacao e
            join adm on adm.colaborador_id = e.colaborador_id and adm.tenant_id = e.tenant_id
           where e.tenant_id = ${user.tenantId}::uuid and e.data between ${antIni}::date and ${fim}::date
             and e.status = 'ativa' and e.deleted_at is null
           group by e.colaborador_id)
        select adm.id::text as admissao_id, adm.unidade_id::text as unidade_id, adm.vinculo, adm.salario_mes_centavos,
               adm.vt_valor_dia_centavos, to_char(adm.data_inicio, 'YYYY-MM-DD') as data_inicio, adm.nome, adm.sexo, adm.valor_ida,
               adm.valor_volta, adm.gasto_dia, adm.pct, adm.loja, coalesce(esc.dias, 0)::int as dias, coalesce(esc.faltas, 0)::int as faltas
          from adm left join esc on esc.colaborador_id = adm.colaborador_id
         order by adm.nome, adm.id`),
    );
    const cortada = r.length > LIMITE_DO_VALE_DO_MES;
    const vistas = r.slice(0, LIMITE_DO_VALE_DO_MES).map((x) => {
      const valor = valorDoDiaDaAdmissao(x);
      const salario = Number(x.salario_mes_centavos ?? 0);
      const diasDeContrato = diasDeContratoNoMes(mes, x.data_inicio ?? null);
      const v = valeDoMes({
        salarioMesCentavos: salario,
        valorDiaCentavos: valor.valorCentavos,
        diasEscalados: Number(x.dias),
        faltasAntes: Number(x.faltas),
        diasDeContrato,
        percentual: Number(x.pct),
      });
      return {
        admissaoId: String(x.admissao_id),
        nome: String(x.nome ?? '').trim(),
        sexo: x.sexo === 'F' || x.sexo === 'M' ? x.sexo : null,
        loja: unidade ? null : String(x.loja ?? ''),
        vinculo: VINCULO[String(x.vinculo)] ?? String(x.vinculo),
        ...v,
        valorDiaOrigem: valor.origem,
        valorDiaDaLojaCentavos: x.vt_valor_dia_centavos === null || x.vt_valor_dia_centavos === undefined ? null : Number(x.vt_valor_dia_centavos),
        salarioMesCentavos: salario,
        diasDeContrato,
        contaDoCredito: contaDoCredito(v, mes),
        contaDoDesconto: contaDoDescontoDoMes(v, { salarioMesCentavos: salario, diasDeContrato }),
        origem: textoDaOrigem(valor.origem),
        faltaOValor: valor.valorCentavos === null,
      };
    });
    const comConta = vistas.filter((l) => l.creditoCentavos !== null);
    const soma = (f: (l: (typeof vistas)[number]) => number | null) => comConta.reduce((s, l) => s + (f(l) ?? 0), 0);
    return {
      ...base,
      linhas: vistas,
      totais: {
        pessoas: vistas.length,
        creditoCentavos: soma((l) => l.creditoCentavos),
        descontoCentavos: soma((l) => l.descontoCentavos),
        lojaCentavos: soma((l) => l.lojaCentavos),
        semValor: vistas.length - comConta.length,
      },
      cortada,
      nota: notaDoValeDoMes([...new Set(vistas.map((l) => l.percentual))]),
    };
  }

  /** POST /contas-do-dia/vale-do-mes/:admissaoId — "Informar o valor do dia" (null volta à ficha). A mesma = `repetido` (V141). */
  async informarValorDoDia(user: AuthUser, unidade: string | null, admissaoId: string, corpo: unknown) {
    exigirQuemPaga(user);
    const { valorDiaCentavos } = lerPelaPorta(ValorDoDiaDto, corpo ?? {});
    const naoAchou = () => new NotFoundException('Admissão não encontrada.');
    if (!UUID.test(String(admissaoId))) throw naoAchou();
    const lojas = await lojasDaLeitura(this.db, this.modulos, user.tenantId, unidade);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [a] = linhas(
          await tx.execute(sql`
            select a.id::text as id, a.unidade_id::text as unidade_id, a.situacao, a.vt_quer, a.vt_valor_dia_centavos,
                   coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo
              from admissao a
              join colaborador col on col.id = a.colaborador_id and col.tenant_id = a.tenant_id
              left join colaborador_dados_pessoais dp on dp.colaborador_id = a.colaborador_id and dp.tenant_id = a.tenant_id
             where a.id = ${admissaoId}::uuid and a.tenant_id = ${user.tenantId}::uuid
             for update of a`),
        );
        if (!a || !lojas.includes(String(a.unidade_id))) throw naoAchou();
        if (a.situacao === 'encerrada')
          throw new ConflictException({ message: 'Esta admissão está encerrada.', code: 'VALE_ADMISSAO_ENCERRADA' });
        if (a.vt_quer !== true)
          throw new ConflictException({ message: `${APessoa(a.nome, a.sexo)} não pediu o vale-transporte na admissão.`, code: 'VALE_NAO_PEDIDO' });
        const antes = a.vt_valor_dia_centavos === null ? null : Number(a.vt_valor_dia_centavos);
        if (antes === valorDiaCentavos) return { valorDiaCentavos, repetido: true };
        await tx.execute(sql`
          update admissao set vt_valor_dia_centavos = ${valorDiaCentavos}::int, updated_at = clock_timestamp()
           where id = ${admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid`);
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: String(a.unidade_id),
          atorId: user.colaboradorId ?? null,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'vale_transporte.valor_do_dia',
          entidadeTipo: 'admissao',
          entidadeId: String(a.id),
          detalhe: { admissaoId: String(a.id), antes, depois: valorDiaCentavos },
          origem: 'web',
        });
        return { valorDiaCentavos, repetido: false };
      }),
    );
  }
}
