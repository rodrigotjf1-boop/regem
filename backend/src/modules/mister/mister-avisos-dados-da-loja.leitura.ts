/* eslint-disable @typescript-eslint/no-explicit-any */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { feriadosDeCada } from '../../common/dia-util';
import type { DrizzleDB } from '../../db/drizzle.module';
import { FOLGA_PADRAO, ultimoDia } from '../dados-da-loja/dados.regras';
import { paraAConta } from '../dados-da-loja/pedido-lido';
import { AVISOS_DOS_DADOS, CHAVE_DOS_DADOS, situacoesDoPedido, type PedidoParaAvisar } from './mister-avisos-dados-da-loja';
import type { Situacao } from './mister-avisos.regras';

// AS SITUAÇÕES DO PEDIDO DE DADOS para a volta dos avisos (CD1; as regras e os textos estão em `mister-avisos-dados-da-loja.ts`). Duas
// consultas para todas as empresas: os pedidos abertos e os feriados que cada loja marcou perto do prazo. Sem pedido aberto, nenhuma situação:
// nada sai. O nome de quem pediu nem é lido.
//
// O que não deu para ler continua como está: o aviso aberto volta igual, e a rotina não o fecha (V37).

const logger = new Logger('MisterAvisosDosDados');
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any): boolean => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);
/** O instante em ISO, no próprio SQL: pelo `db.execute` a data chega como texto, no formato da sessão. */
const iso = (col: string): SQL => sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);
/** O nível de quem fez: o do perfil de acesso, senão o da função (o mesmo da entrega dos avisos). */
const nivelDe = (col: string): SQL => sql`(
  select coalesce(a.nivel, f.categoria::text)
    from colaborador c
    left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
    left join perfil_acesso a on a.id = c.perfil_acesso_id and a.tenant_id = c.tenant_id
   where c.id = ${sql.raw(col)} and c.tenant_id = p.tenant_id)`;

type SoEmpresas = (col: string) => SQL;

export async function situacoesDosDados(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<Situacao[]> {
  try {
    const abertos = await pedidosAbertos(db, so);
    return abertos.flatMap((p) => situacoesDoPedido(p, agora));
  } catch (e: any) {
    if (semTabela(e)) return [];
    logger.warn(`pedidos de dados: não consegui ler; os avisos abertos continuam como estão — ${e?.message ?? e}`);
    return linhas(
      await db.execute(sql`
        select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
          from mister_aviso
         where situacao = 'aberto' and tipo in ('vencimento_da_lei', ${sql.join(AVISOS_DOS_DADOS.map((t) => sql`${t}`), sql`, `)})
           and chave like ${`${CHAVE_DOS_DADOS}%`} ${so('tenant_id')}`),
    ).map((a) => ({ ...a, unidadeId: a.unidadeId ?? null })) as Situacao[];
  }
}

/** Os pedidos que ainda esperam alguém, das empresas que continuam aqui. Loja fechada também: o prazo da lei não fecha com ela. */
async function pedidosAbertos(db: DrizzleDB, so: SoEmpresas): Promise<PedidoParaAvisar[]> {
  const lidos = linhas(
    await db.execute(sql`
      select p.tenant_id::text as "tenantId", p.id::text as id, p.numero, p.unidade_id::text as "lojaId", u.nome as loja, u.timezone as fuso, p.quem, p.quer,
             p.pediu_dia::text as "pediuDia", p.gravado_dia::text as "gravadoDia", to_char(p.gravado_de, 'HH24:MI') as "gravadoDe", to_char(p.gravado_ate, 'HH24:MI') as "gravadoAte",
             p.guarda_dias as "guardaDias", p.prova, p.separado_dia::text as "separadoDia", (p.cliente_id is not null or p.candidato_id is not null or p.colaborador_id is not null) as ligado,
             aj.folga_dias as folga, ${iso('p.lembrar_em')} as "lembrarEm", ${iso('p.criado_em')} as "criadoEm", ${iso('coalesce(p.separado_em, p.prova_em)')} as "terminouEm",
             ${nivelDe('p.criado_por')} as "criadoPorNivel", ${nivelDe('coalesce(p.separado_por, p.prova_por)')} as "terminouNivel"
        from dados_pedido p
        join empresa emp on emp.id = p.tenant_id and emp.deleted_at is null
        left join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id
        left join dados_ajuste aj on aj.tenant_id = p.tenant_id
       where p.feito_em is null ${so('p.tenant_id')}
       order by p.tenant_id, p.pediu_dia, p.id`),
  );
  const instante = (v: unknown): Date | null => (v == null ? null : new Date(String(v)));
  const pedidos = lidos.map((l): PedidoParaAvisar => ({
    ...l,
    numero: Number(l.numero),
    lojaId: l.lojaId ?? null,
    guardaDias: l.guardaDias == null ? null : Number(l.guardaDias),
    ligado: l.ligado === true,
    feitoDia: null,
    folga: Number(l.folga ?? FOLGA_PADRAO),
    feriados: [],
    lembrarEm: instante(l.lembrarEm),
    criadoEm: instante(l.criadoEm) as Date,
    terminouEm: instante(l.terminouEm),
  }));
  if (!pedidos.length) return [];
  // O dia seguro só anda para trás do último, até 40 dias: a mesma janela da tela (`feriadosDosPedidos`).
  const feriados = await feriadosDeCada(
    db,
    pedidos.map((p) => {
      const ultimo = ultimoDia(paraAConta(p));
      return { chave: p.id, tenantId: p.tenantId, unidadeId: p.lojaId, de: somarDias(ultimo, -60), ate: ultimo };
    }),
  );
  return pedidos.map((p) => ({ ...p, feriados: feriados.get(p.id) ?? [] }));
}
