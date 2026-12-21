import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { lojasDaLeitura } from '../convocacao/lojas-da-leitura';
import { APessoa, diaCurto, horarioCurto } from '../convocacao/textos';
import { ModuloService } from '../modulo/modulo.service';
import { exigirQuemPaga } from './acesso-da-conta';
import { iso, linhas, UUID } from './conta-lida';
import { CreditarValeDto } from './dto/conta-do-dia.dto';
import { estimativaDoVale, textoDoValeACreditar, textoDoValeCreditado } from './textos-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O VALE-TRANSPORTE DO TURNO (frente 3 da contratação, fase 8, CI-5; protótipo, aba "Conta do dia", C:26–30; mig 591). Quem pediu o
// vale na admissão tem o crédito no cartão de transporte ANTES do turno aceito; a loja credita fora do Regem e marca aqui. Nunca no
// Pix nem no líquido. O valor é estimado pelo que a pessoa informou na ficha do candidato (a declaração da admissão diz se quer e
// os meios, não o valor); sem ele, a loja informa quanto creditou.

/** Quantos dias à frente a faixa mostra [proposta]. */
export const DIAS_DA_FAIXA_DO_VALE = 7;
const LIMITE_DA_FAIXA = 50;

const reaisDe = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const estimar = (x: any) =>
  estimativaDoVale({
    valorIda: reaisDe(x.valor_ida),
    valorVolta: reaisDe(x.valor_volta),
    gastoDia: reaisDe(x.gasto_dia),
    meios: Array.isArray(x.vt_meios) ? x.vt_meios.map(String) : [],
    fim: String(x.fim),
    valorDiaCentavos: x.vt_valor_dia_centavos === null || x.vt_valor_dia_centavos === undefined ? null : Number(x.vt_valor_dia_centavos),
  });

/** A convocação com o pedido de vale da admissão e o que a ficha diz da condução. */
const COLUNAS = sql`
  c.id::text as convocacao_id, c.unidade_id::text as unidade_id, c.colaborador_id::text as colaborador_id, c.situacao,
  coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo, to_char(c.data, 'YYYY-MM-DD') as data,
  to_char(c.hora_inicio, 'HH24:MI') as inicio, to_char(c.hora_fim, 'HH24:MI') as fim, u.timezone as fuso,
  coalesce(a.vt_quer, false) as vt_quer, a.vt_meios, cand.valor_ida::float8 as valor_ida, cand.valor_volta::float8 as valor_volta,
  cand.gasto_dia::float8 as gasto_dia, a.vt_valor_dia_centavos`;
const TABELAS = sql`
  convocacao c
  join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
  join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id
  left join colaborador_dados_pessoais dp on dp.colaborador_id = c.colaborador_id and dp.tenant_id = c.tenant_id
  left join admissao a on a.id = c.admissao_id and a.tenant_id = c.tenant_id
  left join candidato cand on cand.id = a.candidato_id and cand.tenant_id = a.tenant_id`;

@Injectable()
export class ValeDoTurnoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
  ) {}

  protected agora(): Date {
    return new Date();
  }

  /** GET /contas-do-dia/vales — os turnos aceitos de hoje a 7 dias com o vale a creditar, e os já creditados. */
  async listar(user: AuthUser, unidade: string | null) {
    exigirQuemPaga(user);
    const lojas = await lojasDaLeitura(this.db, this.modulos, user.tenantId, unidade);
    if (!lojas.length) return { aCreditar: [], creditados: [] };
    const hoje = await dataDaLoja(this.db, user.tenantId, unidade, this.agora());
    const asLojas = sql.join(lojas.map((id) => sql`${id}::uuid`), sql`, `);
    const faltam = linhas(
      await this.db.execute(sql`
        select ${COLUNAS} from ${TABELAS}
         where c.tenant_id = ${user.tenantId}::uuid and c.unidade_id in (${asLojas}) and c.situacao = 'aceita'
           and c.data between ${hoje}::date and ${somarDias(hoje, DIAS_DA_FAIXA_DO_VALE)}::date and a.vt_quer
           and not exists (select 1 from vale_transporte_do_turno v where v.convocacao_id = c.id)
         order by c.data, c.hora_inicio, c.id
         limit ${LIMITE_DA_FAIXA}`),
    );
    const feitos = linhas(
      await this.db.execute(sql`
        select ${COLUNAS}, v.valor_centavos, v.creditado_por_nome, ${iso('v.creditado_em')} as creditado_em
          from ${TABELAS}
          join vale_transporte_do_turno v on v.convocacao_id = c.id and v.tenant_id = c.tenant_id
         where c.tenant_id = ${user.tenantId}::uuid and c.unidade_id in (${asLojas}) and c.situacao = 'aceita' and c.data >= ${hoje}::date
         order by c.data, c.hora_inicio, c.id
         limit ${LIMITE_DA_FAIXA}`),
    );
    return {
      aCreditar: faltam.map((x) => {
        const e = estimar(x);
        const ate = somarDias(String(x.data), -1);
        const p = { nome: x.nome, data: String(x.data), inicio: String(x.inicio), fim: String(x.fim) };
        return {
          convocacaoId: String(x.convocacao_id),
          nome: String(x.nome ?? '').trim(),
          sexo: x.sexo === 'F' || x.sexo === 'M' ? x.sexo : null,
          dia: diaCurto(p.data),
          horario: horarioCurto(p.inicio, p.fim),
          valorCentavos: e.valorCentavos,
          descricao: e.descricao,
          ate: diaCurto(ate),
          texto: textoDoValeACreditar({ ...p, ...e, ate }),
        };
      }),
      creditados: feitos.map((x) => ({
        convocacaoId: String(x.convocacao_id),
        creditadoPorNome: x.creditado_por_nome ?? null,
        creditadoEm: String(x.creditado_em),
        texto: textoDoValeCreditado({
          nome: x.nome,
          data: String(x.data),
          valorCentavos: Number(x.valor_centavos),
          porNome: x.creditado_por_nome ?? null,
          em: new Date(String(x.creditado_em)),
          fuso: x.fuso ? String(x.fuso) : null,
        }),
      })),
    };
  }

  /** POST /contas-do-dia/vales/:id — "Marcar como creditado". A 2ª marcação devolve a 1ª (V141). */
  async creditar(user: AuthUser, unidade: string | null, id: string, corpo: unknown) {
    exigirQuemPaga(user);
    const { valorCentavos } = lerPelaPorta(CreditarValeDto, corpo ?? {});
    const naoAchou = () => new NotFoundException('Convocação não encontrada.');
    if (!UUID.test(String(id))) throw naoAchou();
    const lojas = await lojasDaLeitura(this.db, this.modulos, user.tenantId, unidade);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [x] = linhas(
          await tx.execute(sql`
            select ${COLUNAS} from ${TABELAS}
             where c.id = ${id}::uuid and c.tenant_id = ${user.tenantId}::uuid
             for share of c`),
        );
        if (!x || !lojas.includes(String(x.unidade_id))) throw naoAchou();
        const marcado = async () => {
          const [v] = linhas(
            await tx.execute(sql`
              select ${iso('creditado_em')} as em, creditado_por_nome, valor_centavos, descricao, estimado from vale_transporte_do_turno
               where convocacao_id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid`),
          );
          return v
            ? {
                creditadoEm: String(v.em),
                creditadoPorNome: v.creditado_por_nome ?? null,
                valorCentavos: Number(v.valor_centavos),
                descricao: v.descricao ?? null,
                estimado: v.estimado === true,
              }
            : null;
        };
        const ja = await marcado();
        if (ja) return { ...ja, repetido: true };
        if (x.situacao !== 'aceita') throw new ConflictException({ message: 'Esta convocação não está aceita.', code: 'VALE_SEM_TURNO_ACEITO' });
        if (x.vt_quer !== true)
          throw new ConflictException({ message: `${APessoa(x.nome, x.sexo)} não pediu o vale-transporte na admissão.`, code: 'VALE_NAO_PEDIDO' });
        const e = estimar(x);
        const valor = valorCentavos ?? e.valorCentavos;
        if (!valor) throw new BadRequestException({ message: 'Informe o valor creditado.', code: 'VALE_SEM_VALOR' });
        const estimado = valor === e.valorCentavos;
        const r = linhas(
          await tx.execute(sql`
            insert into vale_transporte_do_turno (tenant_id, unidade_id, convocacao_id, colaborador_id, valor_centavos, descricao, estimado,
                                                  creditado_por, creditado_por_nome)
            values (${user.tenantId}::uuid, ${x.unidade_id}::uuid, ${id}::uuid, ${x.colaborador_id}::uuid, ${valor}::int,
                    ${e.descricao.slice(0, 120)}, ${estimado}::boolean, ${user.colaboradorId ?? null}::uuid,
                    ${String(user.nome ?? '').trim() || null})
            on conflict (convocacao_id) do nothing
            returning id`),
        );
        if (r.length)
          await this.auditoria.registrarNaTransacao(tx, {
            tenantId: user.tenantId,
            unidadeId: String(x.unidade_id),
            atorId: user.colaboradorId ?? null,
            atorPerfil: user.categoria,
            tipo: 'pessoas',
            acao: 'vale_transporte.creditar',
            entidadeTipo: 'convocacao',
            entidadeId: String(x.convocacao_id),
            detalhe: { convocacaoId: String(x.convocacao_id), valorCentavos: valor, estimado },
            origem: 'web',
          });
        // Outra marcação ao mesmo tempo ganhou a corrida: devolve a dela.
        return { ...(await marcado())!, repetido: !r.length };
      }),
    );
  }
}
