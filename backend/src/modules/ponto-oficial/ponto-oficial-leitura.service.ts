import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { cpfValido } from '../../common/validadores-br';
import type { PontoOficialLeitura, TipoDoRelogio } from '../../common/ponto-oficial-leitura';
import { fusoDe, hojeEOntem, linhas } from './dados';
import { batidasDoCartao, competenciaDe, ehDia, horasDoDia, situacaoDasHoras, TIPOS_DE_RELOGIO, type BatidaDoCartao, type HorasDoDia, type SituacaoDoCartao } from './regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE OUTROS MÓDULOS LEEM DO PONTO OFICIAL (fase P1, mig 588) — por FUNÇÃO, nunca pelas tabelas `secullum_*`. A contratação
// injeta `PONTO_OFICIAL_LEITURA` (o contrato em `common/ponto-oficial-leitura.ts`); o `cartaoDoDia` fica só aqui por enquanto
// (a fase 8 da contratação o acrescenta ao contrato). Só leitura do banco: nenhuma chamada à Secullum.
//
// Regras: a empresa em TODA consulta; a ligação viva ("Ligado" ou "Precisa religar" — os dados lidos continuam valendo
// enquanto a senha não é religada); "não li" (`nao_lido`) nunca vira "sem batida"; o CPF nunca sai daqui.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function exigirUuid(v: unknown, campo: string): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new BadRequestException(`"${campo}" inválido.`);
  return v;
}

export interface CartaoDoDia {
  situacao: SituacaoDoCartao;
  /** Quando a Secullum foi lida para este dia (o cartão ou o dia coberto); nulo = nunca lido. */
  lidoEm: Date | null;
  batidas: BatidaDoCartao[];
  /** As horas do dia pelo cálculo da Secullum, em minutos inteiros; nulo = sem o cálculo do mês, ou o cálculo é anterior ao cartão. */
  horas: HorasDoDia | null;
}

@Injectable()
export class PontoOficialLeituraService implements PontoOficialLeitura {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** A loja com o ponto oficial ligado (a ligação viva e a loja marcada) e o tipo do relógio; senão nulo. */
  async tipoDoRelogioDaLoja(tenantId: string, unidadeId: string): Promise<TipoDoRelogio> {
    exigirUuid(tenantId, 'tenantId');
    exigirUuid(unidadeId, 'unidadeId');
    const [r] = linhas(
      await this.db.execute(sql`
        select l.tipo_relogio as tipo
          from secullum_loja l
          join secullum_ligacao g on g.tenant_id = l.tenant_id and g.estado in ('ligado', 'precisa_religar')
          join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id and u.deleted_at is null
         where l.tenant_id = ${tenantId}::uuid and l.unidade_id = ${unidadeId}::uuid and l.usa_ponto_oficial`),
    );
    const tipo = r?.tipo ?? null;
    return (TIPOS_DE_RELOGIO as readonly string[]).includes(tipo) ? (tipo as TipoDoRelogio) : null;
  }

  /**
   * O CPF entre os funcionários da Secullum da empresa da loja, pela última lista lida: a pessoa da empresa da loja (ou a que
   * veio sem empresa), que não saiu antes de hoje (no fuso da loja). `lidoEm` = quando a lista foi lida; nulo = nunca.
   */
  async funcionarioNaSecullum(tenantId: string, unidadeId: string, cpf: string): Promise<{ existe: boolean; lidoEm: Date | null }> {
    exigirUuid(tenantId, 'tenantId');
    exigirUuid(unidadeId, 'unidadeId');
    if (!cpfValido(cpf)) throw new BadRequestException('CPF inválido.');
    const digitos = String(cpf).replace(/\D/g, '');
    const [loja] = linhas(
      await this.db.execute(sql`
        select g.banco_id::text as "bancoId", g.funcionarios_lidos_em as "lidoEm", l.empresa_documento as doc, u.timezone as fuso
          from secullum_loja l
          join secullum_ligacao g on g.tenant_id = l.tenant_id and g.estado in ('ligado', 'precisa_religar') and g.banco_id is not null
          join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id and u.deleted_at is null
         where l.tenant_id = ${tenantId}::uuid and l.unidade_id = ${unidadeId}::uuid and l.usa_ponto_oficial`),
    );
    if (!loja) return { existe: false, lidoEm: null };
    const lidoEm = loja.lidoEm ? new Date(loja.lidoEm) : null;
    if (!lidoEm) return { existe: false, lidoEm: null };
    const { hoje } = hojeEOntem(fusoDe(loja.fuso));
    const [p] = linhas(
      await this.db.execute(sql`
        select 1 as ok from secullum_pessoa
         where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and cpf = ${digitos}
           and (empresa_documento = ${loja.doc} or empresa_documento is null)
           and (demissao is null or demissao >= ${hoje}::date)
         limit 1`),
    );
    return { existe: !!p, lidoEm };
  }

  /**
   * O cartão TRATADO de um dia do turno (PS-12): `lido` (com a saída final), `incompleto` (a última batida é uma entrada),
   * `sem_batida` (a Secullum respondeu o dia e não há cartão) ou `nao_lido` (o dia não foi lido, a pessoa não está na
   * Secullum, ou a loja não tem o ponto oficial). As batidas com o instante no fuso da LOJA do colaborador; as horas pelo
   * cálculo do mês. Colaborador de outra empresa = 404.
   */
  async cartaoDoDia(tenantId: string, colaboradorId: string, dataDoTurno: string): Promise<CartaoDoDia> {
    exigirUuid(tenantId, 'tenantId');
    exigirUuid(colaboradorId, 'colaboradorId');
    if (!ehDia(dataDoTurno)) throw new BadRequestException('"dataDoTurno" inválido (AAAA-MM-DD).');
    const [c] = linhas(
      await this.db.execute(sql`
        select c.unidade_id::text as "unidadeId", u.timezone as fuso, dp.cpf
          from colaborador c
          left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.id = ${colaboradorId}::uuid and c.deleted_at is null`),
    );
    if (!c) throw new NotFoundException('Colaborador não encontrado.');
    const nada: CartaoDoDia = { situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null };
    if (!c.cpf || !c.unidadeId) return nada;
    const [loja] = linhas(
      await this.db.execute(sql`
        select g.banco_id::text as "bancoId", l.empresa_documento as doc
          from secullum_loja l
          join secullum_ligacao g on g.tenant_id = l.tenant_id and g.estado in ('ligado', 'precisa_religar') and g.banco_id is not null
         where l.tenant_id = ${tenantId}::uuid and l.unidade_id = ${c.unidadeId}::uuid and l.usa_ponto_oficial`),
    );
    if (!loja) return nada;
    // A pessoa da Secullum pelo CPF: a da empresa da loja primeiro, a ativa, a admissão mais nova.
    const [p] = linhas(
      await this.db.execute(sql`
        select funcionario_id::text as id, coalesce(empresa_documento, ${loja.doc}) as doc
          from secullum_pessoa
         where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and cpf = ${c.cpf}
         order by (empresa_documento = ${loja.doc}) desc nulls last, demissao nulls first, admissao desc nulls last, funcionario_id desc
         limit 1`),
    );
    if (!p) return nada;
    const fuso = fusoDe(c.fuso);
    const [cartao] = linhas(
      await this.db.execute(sql`
        select horas, lido_em as "lidoEm", mudou_em as "mudouEm" from secullum_cartao
         where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and funcionario_id = ${p.id}::bigint
           and data = ${dataDoTurno}::date`),
    );
    if (!cartao) {
      const [coberto] = linhas(
        await this.db.execute(sql`
          select lido_em as "lidoEm" from secullum_cartao_lido
           where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and empresa_documento = ${p.doc}
             and data = ${dataDoTurno}::date`),
      );
      if (!coberto) return nada;
      return { situacao: 'sem_batida', lidoEm: new Date(coberto.lidoEm), batidas: [], horas: await this.horas(tenantId, loja.bancoId, p.id, dataDoTurno, null) };
    }
    const horas = Array.isArray(cartao.horas) ? cartao.horas : [];
    return {
      situacao: situacaoDasHoras(horas),
      lidoEm: new Date(cartao.lidoEm),
      batidas: batidasDoCartao(horas, dataDoTurno, fuso),
      horas: await this.horas(tenantId, loja.bancoId, p.id, dataDoTurno, cartao.mudouEm ? new Date(cartao.mudouEm) : null),
    };
  }

  /** As horas do dia pelo cálculo do mês; nulo sem o cálculo, com o dia fora dele ou com o cálculo anterior à mudança do cartão. */
  private async horas(tenantId: string, bancoId: string, funcionarioId: string, data: string, cartaoMudouEm: Date | null): Promise<HorasDoDia | null> {
    const [calc] = linhas(
      await this.db.execute(sql`
        select colunas, linhas, ate::text as ate, calculado_em as "calculadoEm" from secullum_calculo
         where tenant_id = ${tenantId}::uuid and banco_id = ${bancoId}::bigint and funcionario_id = ${funcionarioId}::bigint
           and competencia = ${competenciaDe(data)}::date`),
    );
    if (!calc || calc.ate < data) return null;
    if (cartaoMudouEm && new Date(calc.calculadoEm).getTime() < cartaoMudouEm.getTime()) return null;
    return horasDoDia(Array.isArray(calc.colunas) ? calc.colunas : [], Array.isArray(calc.linhas) ? calc.linhas : [], data);
  }
}
