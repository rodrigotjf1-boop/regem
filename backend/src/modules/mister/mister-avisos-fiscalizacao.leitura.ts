/* eslint-disable @typescript-eslint/no-explicit-any */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import type { DrizzleDB } from '../../db/drizzle.module';
import { iso, lerCasos, orgaoSemOPapel } from '../fiscalizacao/casos.leitura';
import { linhas, semTabela } from '../fiscalizacao/fiscalizacao.comum';
import { oQueSai } from '../fiscalizacao/fiscalizacao.frases';
import { DIAS_PARA_PERGUNTAR, type TipoDoCaso } from '../fiscalizacao/fiscalizacao.regras';
import { lerAjustes } from '../fiscalizacao/os-ajustes';
import { CORRECOES_DA_VISITA } from '../fiscalizacao/visitas.banco';
import { AJUSTES_PADRAO, AVISO_PERTO_DIAS, leitorLigado } from '../vencimentos/leitor/leitor.regras';
import { diaSeguro } from '../vencimentos/vencimentos.regras';
import {
  AVISOS_DA_FISCALIZACAO, AVISO_DA_VISITA, CHAVE_DA_DECISAO, CHAVE_DA_ESPERA, CHAVE_DA_VISITA, chaveDaVisita, situacaoDaDecisao, situacaoDaVisita, situacaoDoPapelQueEspera,
  type DecisaoQueFalta, type PapelQueEspera, type VisitaParaAvisar,
} from './mister-avisos-fiscalizacao';
import type { DataNoAviso, PapelComDatas } from './mister-avisos-vencimentos';
import type { Situacao } from './mister-avisos.regras';

// A FISCALIZAÇÃO NA VOLTA DOS AVISOS (QF1 e QF2; as regras e os textos estão em `mister-avisos-fiscalizacao.ts`). Uma consulta por assunto para todas as empresas. Com a
// chave desligada (`FISCALIZACAO`), ou no banco sem a 633, nada: o auto continua no aviso de Vencimentos, como sempre foi.
//
//  • O que não deu para ler continua como está: o aviso aberto volta igual, e a rotina não o fecha (V37). Cada assunto falha sozinho.
//  • As datas do papel saem por `papeisDeFiscal`, para o aviso que Vencimentos já tem: o mesmo papel nunca avisa por dois lados.

const logger = new Logger('MisterAvisosDaFiscalizacao');
type SoEmpresas = (col: string) => SQL;

/** O papel que a Fiscalização conta (alias `p`): o auto guardado em Vencimentos. O suspeito, que pede Pix para uma pessoa, não é de fiscal nenhum. */
const DO_FISCAL = `p.tipo = 'auto_infracao' and not exists (select 1 from vencimento_ficha fx where fx.papel_id = p.id and fx.suspeito)`;
/** Para as consultas de Vencimentos: o papel que sai por aqui não sai por lá também. */
export const SEM_OS_DO_FISCAL: SQL = sql.raw(`and not (${DO_FISCAL})`);

/** A empresa e a loja que continuam aqui, de uma linha com `tenant_id` e `unidade_id`. */
const daLojaViva = (t: string): SQL =>
  sql.raw(`join empresa emp on emp.id = ${t}.tenant_id and emp.deleted_at is null join unidade u on u.id = ${t}.unidade_id and u.tenant_id = ${t}.tenant_id and u.deleted_at is null`);

// ── as datas do papel, para o aviso de Vencimentos ─────────────────────────────────────────────────────────

/**
 * Os papéis de fiscal com alguma data perto, já com as duas datas da Fiscalização (`alinhar.ts` as mantém no papel). O entregue e o encerrado ficam de fora.
 * `null` = quem avisa é Vencimentos, como antes: a chave está desligada, ou o banco ainda não tem a 633.
 */
export async function papeisDeFiscal(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<PapelComDatas[] | null> {
  if (!fiscalizacaoLigada()) return null;
  // Um dia a mais, porque o "hoje" de cada loja é o dela: quem decide é `situacoesDasDatas`.
  const perto = somarDias(dataNoFuso(agora), 1 + AVISO_PERTO_DIAS);
  let lidos: any[];
  try {
    lidos = linhas(
      await db.execute(sql`
        select p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", p.id::text as "papelId", p.tipo, p.nome, p.categoria, p.quem_abre as "quemAbre", u.nome as loja, u.timezone as fuso,
               p.vence_em::text as "venceEm", p.folga_dias as "folgaDias", coalesce(c.tipo, 'auto') as "tipoDoCaso", coalesce(c.prazo_unidade = 'horas', false) as "emHoras",
               d.nome as "descontoNome", d.dia::text as "descontoDia", d.conta as "descontoConta"
          from vencimento_papel p
          ${daLojaViva('p')}
          left join fiscalizacao_caso c on c.papel_id = p.id and c.tenant_id = p.tenant_id
          -- Depois que o órgão pediu mais papéis, o desconto do primeiro papel não conta mais.
          left join vencimento_data d on d.papel_id = p.id and d.chave = 'desconto' and coalesce(c.rodada, 0) = 0
         where ${sql.raw(DO_FISCAL)} and p.situacao = 'guardado' and p.apagado_em is null and p.substituido_em is null and p.encerrado_em is null
           and p.vence_em is not null and (p.vence_em - coalesce(p.folga_dias, 0) <= ${perto}::date or d.dia <= ${perto}::date) ${so('p.tenant_id')}
         order by p.tenant_id, p.vence_em, p.id`),
    );
  } catch (e) {
    if (semTabela(e)) return null;
    throw e;
  }
  const fora: PapelComDatas[] = [];
  for (const l of lidos) {
    const folgaDias = Number(l.folgaDias) || 0;
    const { hora, horaSegura } = l.emHoras === true ? await asHoras(db, l, folgaDias, agora) : SEM_HORA;
    const sai = oQueSai(l.tipoDoCaso as TipoDoCaso);
    const datas: DataNoAviso[] = [{ chave: sai, nome: `Último ${hora ? 'momento' : 'dia'} da ${sai}`, dia: l.venceEm, conta: null, folgaDias, decide: true, hora, horaSegura }];
    if (l.descontoDia) datas.push({ chave: 'desconto', nome: l.descontoNome, dia: l.descontoDia, conta: l.descontoConta ?? null, folgaDias: null, decide: false });
    fora.push({
      tenantId: l.tenantId, unidadeId: l.unidadeId, papelId: l.papelId, tipo: l.tipo, nome: l.nome, categoria: l.categoria, quemAbre: l.quemAbre, loja: String(l.loja ?? ''), fuso: l.fuso ?? null, datas,
      fiscalizacao: true, avisoAluguelMeses: AJUSTES_PADRAO.avisoAluguelMeses, avisoSeguroDias: AJUSTES_PADRAO.avisoSeguroDias,
    });
  }
  return fora;
}

const SEM_HORA = { hora: null, horaSegura: null } as const;
/**
 * A hora do papel que dá o prazo em horas: Vencimentos só guarda o dia, e ela sai da conta do caso. Só vale quando o dia é o mesmo; sem conseguir ler, o aviso sai com o
 * dia, que já é a verdade.
 */
async function asHoras(db: DrizzleDB, l: any, folgaDias: number, agora: Date): Promise<{ hora: string | null; horaSegura: string | null }> {
  try {
    const loja = { id: l.unidadeId as string, nome: String(l.loja ?? ''), fuso: l.fuso ?? null };
    const [caso] = (await lerCasos(db, l.tenantId, { lojas: [loja], folga: await lerAjustes(db, l.tenantId), agora, id: l.papelId })).casos;
    if (!caso?.ultimo || caso.ultimo.dia !== l.venceEm) return SEM_HORA;
    return { hora: caso.ultimo.hora, horaSegura: caso.seguro?.dia === diaSeguro(l.venceEm, folgaDias) ? caso.seguro.hora : null };
  } catch (e: any) {
    logger.warn(`o prazo em horas de um papel de fiscal: não li, e o aviso sai só com o dia — ${e?.message ?? e}`);
    return SEM_HORA;
  }
}

// ── os avisos daqui ────────────────────────────────────────────────────────────────────────────────────────

export async function situacoesDaFiscalizacao(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<Situacao[]> {
  if (!fiscalizacaoLigada()) return [];
  const fora: Situacao[] = [];
  const ler = async (assunto: string, prefixo: string, f: () => Promise<Situacao[]>): Promise<void> => {
    try {
      fora.push(...(await f()));
    } catch (e: any) {
      if (semTabela(e)) return;
      logger.warn(`${assunto}: não consegui ler; os avisos abertos continuam como estão — ${e?.message ?? e}`);
      fora.push(...(await osAbertos(db, so, prefixo)));
    }
  };
  await ler('as visitas do fiscal', CHAVE_DA_VISITA, async () => (await visitasParaAvisar(db, so, agora)).map((v) => situacaoDaVisita(v, agora)));
  await ler('as decisões que faltam', CHAVE_DA_DECISAO, async () => (await decisoesQueFaltam(db, so, agora)).flatMap((d) => situacaoDaDecisao(d, agora) ?? []));
  // Com o leitor de documentos ligado, o papel que a loja manda tem o aviso dele (`papel_mandado`), com o que a leitura achou.
  if (!leitorLigado()) await ler('os papéis que esperam', CHAVE_DA_ESPERA, async () => (await papeisQueEsperam(db, so)).flatMap((p) => situacaoDoPapelQueEspera(p, agora) ?? []));
  return fora;
}

/** Os avisos abertos de um assunto, como estão. */
async function osAbertos(db: DrizzleDB, so: SoEmpresas, prefixo: string): Promise<Situacao[]> {
  return linhas(
    await db.execute(sql`
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
        from mister_aviso
       where situacao = 'aberto' and tipo in (${sql.join(AVISOS_DA_FISCALIZACAO.map((t) => sql`${t}`), sql`, `)}) and chave like ${`${prefixo}%`} ${so('tenant_id')}`),
  ).map((a) => ({ ...a, unidadeId: a.unidadeId ?? null })) as Situacao[];
}

/**
 * As visitas que ainda não acabaram, e a que acabou só com orientação sem ninguém ter sido avisado: ela pode abrir e fechar entre uma volta e outra, e o presidente
 * precisa saber que o fiscal esteve lá. A que acabou com papel tem o aviso do papel.
 */
async function visitasParaAvisar(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<VisitaParaAvisar[]> {
  const lidas = linhas(
    await db.execute(sql`
      select v.tenant_id::text as "tenantId", v.id::text as id, v.unidade_id::text as "lojaId", u.nome as loja, u.timezone as fuso, v.orgao, ${iso('v.comecou_em')} as "comecouEm",
             v.comecou_por_nome as "comecouPor", ${iso('v.saiu_em')} as "saiuEm", v.terminou_em is not null as "soOrientou", x.correcoes, y.chegaram
        from fiscalizacao_visita v
        ${daLojaViva('v')}
        cross join lateral (select ${CORRECOES_DA_VISITA} as correcoes) x
        -- As chaves dos avisos desta visita que chegaram a um presidente. Só se procura quando faz diferença.
        cross join lateral (
          select case when x.correcoes > 0 or v.terminou_em is not null
                      then array(select a.chave from mister_aviso a
                                  where a.tenant_id = v.tenant_id and a.tipo = ${AVISO_DA_VISITA} and a.chave like ${CHAVE_DA_VISITA} || v.id::text || '%'
                                    and a.entregas @> '[{"destino":"presidente","ok":true}]'::jsonb)
                      else '{}'::text[] end as chegaram) y
       where (v.terminou_em is null or (v.terminou_como = 'orientou' and v.terminou_em > ${agora.toISOString()}::timestamptz - interval '2 hours' and y.chegaram = '{}'::text[]))
         ${so('v.tenant_id')}
       order by v.tenant_id, v.comecou_em, v.id`),
  );
  return lidas.map(({ chegaram, ...l }) => {
    const correcoes = Number(l.correcoes);
    const jaAvisada = (chegaram as string[]).some((c) => c !== chaveDaVisita(l.id, correcoes));
    return { ...l, comecouEm: new Date(l.comecouEm), saiuEm: l.saiuEm ? new Date(l.saiuEm) : null, correcoes, soOrientou: l.soOrientou === true, jaAvisada } as VisitaParaAvisar;
  });
}

/** Os papéis com a defesa entregue há 30 dias ou mais, e sem a decisão. */
async function decisoesQueFaltam(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<DecisaoQueFalta[]> {
  const lidos = linhas(
    await db.execute(sql`
      select p.tenant_id::text as "tenantId", p.id::text as "papelId", p.unidade_id::text as "lojaId", u.nome as loja, u.timezone as fuso, p.encerrado_dia::text as "entregueDia",
             coalesce(c.tipo, 'auto') as tipo, c.orgao, c.orgao_nome as "orgaoNome", p.orgao as "orgaoNoPapel"
        from vencimento_papel p
        ${daLojaViva('p')}
        left join fiscalizacao_caso c on c.papel_id = p.id and c.tenant_id = p.tenant_id
       where ${sql.raw(DO_FISCAL)} and p.situacao = 'guardado' and p.apagado_em is null and p.substituido_em is null
         and p.encerrado_em is not null and p.encerrado_como = 'defesa' and c.decisao is null
         and p.encerrado_dia <= ${somarDias(dataNoFuso(agora), 1 - DIAS_PARA_PERGUNTAR)}::date ${so('p.tenant_id')}
       order by p.tenant_id, p.encerrado_dia, p.id`),
  );
  return lidos.map(({ orgaoNome, orgaoNoPapel, ...l }) => ({ ...l, orgao: orgaoSemOPapel({ orgao: l.orgao ?? null, orgaoNome: orgaoNome ?? null, orgaoNoPapel: orgaoNoPapel ?? null }) }) as DecisaoQueFalta);
}

/** O que a loja mandou ao presidente e ele ainda não conferiu. */
async function papeisQueEsperam(db: DrizzleDB, so: SoEmpresas): Promise<PapelQueEspera[]> {
  const lidos = linhas(
    await db.execute(sql`
      select w.tenant_id::text as "tenantId", w.id::text as id, w.unidade_id::text as "lojaId", u.nome as loja, u.timezone as fuso, ${iso('w.criado_em')} as "mandadoEm",
             w.mandado_por_nome as "mandadoPor", coalesce(a.nivel, f.categoria::text) as "mandadoPorNivel", c.dia, c.hora
        from vencimento_mandado w
        ${daLojaViva('w')}
        left join colaborador q on q.id = w.mandado_por and q.tenant_id = w.tenant_id
        left join funcao f on f.id = q.funcao_id and f.tenant_id = q.tenant_id
        left join perfil_acesso a on a.id = q.perfil_acesso_id and a.tenant_id = q.tenant_id
        -- O caso nasce junto do que a loja mandou; as fotos juntadas num PDF seguem o PDF.
        left join lateral (
          select k.id, k.recebido_dia::text as dia, to_char(k.recebido_hora, 'HH24:MI') as hora
            from fiscalizacao_caso k join vencimento_mandado x on x.id = k.mandado_id and x.tenant_id = k.tenant_id
           where k.tenant_id = w.tenant_id and (x.id = w.id or x.junto_de = w.id) order by k.criado_em, k.id limit 1) c on true
       where w.situacao = 'esperando' and (w.tipo = 'auto_infracao' or c.id is not null) ${so('w.tenant_id')}
       order by w.tenant_id, w.criado_em, w.id`),
  );
  return lidos.map(({ dia, hora, ...l }) => ({ ...l, mandadoEm: new Date(l.mandadoEm), recebido: dia ? { dia, hora: hora ?? null } : null }) as PapelQueEspera);
}
