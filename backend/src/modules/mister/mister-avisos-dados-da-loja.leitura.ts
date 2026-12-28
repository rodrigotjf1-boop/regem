/* eslint-disable @typescript-eslint/no-explicit-any */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { feriadosDeCada } from '../../common/dia-util';
import type { DrizzleDB } from '../../db/drizzle.module';
import { uuids } from '../dados-da-loja/a-pessoa';
import { MESES_DE_NOVO } from '../dados-da-loja/cameras.regras';
import { avisouADms, casosInteiros, lerCasos } from '../dados-da-loja/caso-lido';
import { pedeADms, quantosFaltam } from '../dados-da-loja/caso.frases';
import { FOLGA_PADRAO, ultimoDia } from '../dados-da-loja/dados.regras';
import { MESES_DA_FOLHA } from '../dados-da-loja/folha.regras';
import { paraAConta } from '../dados-da-loja/pedido-lido';
import { CHAVE_DOS_DADOS, situacoesDoPedido, type PedidoParaAvisar } from './mister-avisos-dados-da-loja';
import { situacaoDaFolhaDaEmpresa, situacaoDasCamerasDaLoja, situacoesDoCaso, type CamerasParaAvisar } from './mister-avisos-dos-casos';
import type { Situacao } from './mister-avisos.regras';

// AS SITUAÇÕES DOS DADOS PESSOAIS DA LOJA para a volta dos avisos. As regras e os textos estão em `mister-avisos-dados-da-loja.ts` (o pedido, CD1) e em
// `mister-avisos-dos-casos.ts` (o caso de vazamento, as câmeras e a folha, CD2 e CD3).
//
// O pedido sai em duas consultas para todas as empresas: os abertos e os feriados que cada loja marcou perto do prazo. O caso é raro: cada empresa
// com um caso correndo é lida como a tela lê. Sem nada aberto, nenhuma situação: nada sai. O nome de quem pediu, e o de quem usava o aparelho, não vão.
//
// O que não deu para ler continua como está: o aviso aberto volta igual, e a rotina não o fecha (V37). Um assunto que falha não derruba os outros (V84).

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
  return [
    ...(await ouComoEstao(db, so, 'pedidos de dados', ['vencimento_da_lei', 'dados_parte_da_loja', 'dados_pedido_pronto'], async () => (await pedidosAbertos(db, so)).flatMap((p) => situacoesDoPedido(p, agora)))),
    ...(await ouComoEstao(db, so, 'casos de vazamento', ['dados_caso'], () => dosCasos(db, so, agora))),
    ...(await ouComoEstao(db, so, 'conferência das câmeras', ['dados_cameras'], () => dasCameras(db, so, agora))),
    ...(await ouComoEstao(db, so, 'conferência da folha', ['dados_folha'], () => dasFolhas(db, so, agora))),
  ];
}

/** A leitura, ou os avisos abertos destes tipos do jeito que estão. O banco sem a tabela (a migration ainda não rodou) não tem nenhum. */
async function ouComoEstao(db: DrizzleDB, so: SoEmpresas, oQue: string, tipos: readonly Situacao['tipo'][], ler: () => Promise<Situacao[]>): Promise<Situacao[]> {
  try {
    return await ler();
  } catch (e: any) {
    if (semTabela(e)) return [];
    logger.warn(`${oQue}: não consegui ler; os avisos abertos continuam como estão (${e?.code ?? e?.cause?.code ?? 'erro'})`);
    return linhas(
      await db.execute(sql`
        select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
          from mister_aviso
         where situacao = 'aberto' and tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)}) and chave like ${`${CHAVE_DOS_DADOS}%`} ${so('tenant_id')}`),
    ).map((a) => ({ ...a, unidadeId: a.unidadeId ?? null })) as Situacao[];
  }
}

// ── o caso de vazamento ───────────────────────────────────────────────────────
/** Quanto depois de avisar a ANPD um caso ainda pode ter o que completar: os 20 dias úteis cabem com folga. */
const AINDA_COMPLETA_DIAS = 60;

/** Os casos que ainda correm: sem decisão, com alguém por avisar, sem a declaração à ANPD, ou no prazo de completar. */
async function dosCasos(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<Situacao[]> {
  const correndo = sql`p.decisao is distinct from 'nao_avisar'
    and not (p.avisou_pessoas_dia is not null and p.declarou_dia is not null and (p.completou_dia is not null or p.avisou_anpd_dia < ${somarDias(dataNoFuso(agora), -AINDA_COMPLETA_DIAS)}::date))`;
  const empresas = linhas(
    await db.execute(sql`
      select p.tenant_id::text as id from dados_caso p join empresa emp on emp.id = p.tenant_id and emp.deleted_at is null
       where ${correndo} ${so('p.tenant_id')} group by p.tenant_id order by p.tenant_id`),
  ).map((l): string => l.id);
  const fora: Situacao[] = [];
  for (const id of empresas) {
    const soEla: SoEmpresas = (col) => sql`and ${sql.raw(col)} = ${id}::uuid`;
    fora.push(
      ...(await ouComoEstao(db, soEla, 'casos de uma empresa', ['dados_caso'], async () => {
        const casos = await casosInteiros(db, id, await lerCasos(db, id, correndo), agora);
        const niveis = linhas(await db.execute(sql`select p.id::text as id, ${nivelDe('p.criado_por')} as nivel from dados_caso p where p.tenant_id = ${id}::uuid and p.id = any(${uuids(casos.map((x) => x.c.id))})`));
        const nivel = new Map(niveis.map((l) => [l.id as string, (l.nivel ?? null) as string | null]));
        return casos.flatMap(({ c, feitos, envios }) =>
          situacoesDoCaso({ c, faltam: quantosFaltam(c, feitos), faltaADms: pedeADms(c.alcance) && !avisouADms(envios), abriuNivel: nivel.get(c.id) ?? null }, agora),
        );
      })),
    );
  }
  return fora;
}

// ── as câmeras e a folha a conferir ───────────────────────────────────────────
/** As lojas que já conferiram uma vez há mais tempo que o menor intervalo. O dia certo de cada uma quem diz é a regra. */
async function dasCameras(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<Situacao[]> {
  const ate = somarDias(dataNoFuso(agora), 1 - 28 * Math.min(...MESES_DE_NOVO));
  const lidas = linhas(
    await db.execute(sql`
      select p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", u.nome as loja, u.timezone as fuso, p.conferida_em::text as "conferidaEm", aj.perguntar_meses as meses,
             coalesce(aj.gerente_cameras, true) as gerente
        from dados_camera_loja p
        join empresa emp on emp.id = p.tenant_id and emp.deleted_at is null
        join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id and u.deleted_at is null
        left join dados_ajuste aj on aj.tenant_id = p.tenant_id
       where p.conferida_em <= ${ate}::date ${so('p.tenant_id')}
       order by p.tenant_id, p.unidade_id`),
  );
  return lidas.flatMap((l) => situacaoDasCamerasDaLoja({ ...l, fuso: l.fuso ?? null, gerente: l.gerente === true } as CamerasParaAvisar, agora) ?? []);
}

/** A última conferência de cada empresa que já passou de onze meses. */
async function dasFolhas(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<Situacao[]> {
  const ate = somarDias(dataNoFuso(agora), 1 - 28 * (MESES_DA_FOLHA - 1));
  const lidas = linhas(
    await db.execute(sql`
      select x."tenantId", x.dia::text as "conferidaDia"
        from (select distinct on (p.tenant_id) p.tenant_id::text as "tenantId", p.dia
                from dados_folha_conferida p join empresa emp on emp.id = p.tenant_id and emp.deleted_at is null
               where true ${so('p.tenant_id')}
               order by p.tenant_id, p.ordem desc) x
       where x.dia <= ${ate}::date order by 1`),
  );
  return lidas.flatMap((l) => situacaoDaFolhaDaEmpresa({ tenantId: l.tenantId, conferidaDia: l.conferidaDia }, agora) ?? []);
}

// ── os pedidos ────────────────────────────────────────────────────────────────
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
