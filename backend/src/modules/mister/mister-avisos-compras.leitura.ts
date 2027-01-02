import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { ComprasParaAvisar, Lidos } from '../compras-prontas/compras-para-avisar';
import type { ComprasParaAvisarService } from '../compras-prontas/compras-para-avisar.service';
import { linhas, listaPg, semOsDados, semTabela } from '../compras-prontas/compras-prontas.comum';
import type { LucroParaAvisarService } from '../lucro-do-prato/lucro-para-avisar.service';
import { situacoesDasCompras, TIPOS_DAS_COMPRAS, type DaEmpresa, type DoLucro } from './mister-avisos-compras';
import type { MisterAvisosConfigService } from './mister-avisos-config.service';
import { comoEsta } from './mister-avisos-fiscal';
import type { Situacao, TipoDeAviso } from './mister-avisos.regras';
import { areaDoAviso } from './mister-areas';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';
import { pessoaVale } from './mister-vinculo.service';

// AS COMPRAS, E O PRATO QUE A NOTA APERTOU, para a volta dos avisos (as regras estão em `mister-avisos-compras.ts`). Os fatos vêm da área de cada um
// (`ComprasParaAvisarService` e `LucroParaAvisarService`), que não conhecem o Mister. O que não deu para ler agora fica como está: não fecha nem
// lembra (V37). Um funciona sem o outro: cada um tem a sua chave.

const logger = new Logger('MisterAvisos');
/** Nenhum aviso das compras depende de um mais velho do que isto, a não ser o que continua aberto. */
const DIAS_QUE_CONTAM = 10;

type Regras = Pick<MisterAvisosConfigService, 'regrasDe'>;
const NADA = { itens: [], naoLidas: [] };
const SEM_AS_COMPRAS: ComprasParaAvisar = { pedidos: NADA, precos: NADA, cobrancas: NADA, creditos: NADA, mandadas: NADA, atrasos: NADA, licencas: NADA };

export async function situacoesDasComprasNaVolta(
  db: DrizzleDB,
  compras: ComprasParaAvisarService | undefined,
  soEmpresas: readonly string[] | undefined,
  agora: Date,
  lucro?: LucroParaAvisarService,
  regras?: Regras,
): Promise<Situacao[]> {
  if (!compras && !lucro) return [];
  const so = soEmpresas?.length ? soEmpresas : null;
  try {
    // A nota que mudou o custo de um prato faz o preço dela ser lido de novo já nesta volta, e os dois saem numa mensagem só. O que mudar depois
    // desta linha espera a volta seguinte: as compras ainda não olharam com ele à vista.
    const guardadas = (await lucro?.jaGuardadas(so, agora)) ?? new Map<string, ReadonlySet<string>>();
    const lidas = (await compras?.ler(so, agora, new Map([...guardadas].map(([t, ids]) => [t, [...ids].join(',')])))) ?? null;
    const doLucro = (await lucro?.ler(so, agora)) ?? null;
    if (!lidas && !doLucro) return []; // os dois estão desligados: o que estava aberto fecha, sem mensagem

    const pratos = doLucro ? doLucro.pratos : NADA;
    const juntam = lidas && pratos ? await quemJunta(db, [...new Set(pratos.itens.map((p) => p.tenantId))], regras) : new Set<string>();
    const noLucro = (t: string): DoLucro => ({
      pratos: !pratos || pratos.naoLidas.includes(t) ? null : pratos.itens.filter((p) => p.tenantId === t),
      junta: juntam.has(t),
      naoEspera: (p) => !lidas || p.velho || (!!lidas.precos && !lidas.precos.naoLidas.includes(t) && !!guardadas.get(t)?.has(p.id)),
    });
    const vistos = await jaAvisados(db, so, agora);
    const comItem = [...Object.values(lidas ?? {}), pratos].flatMap((l: Lidos<{ tenantId: string }> | null) => l?.itens.map((x) => x.tenantId) ?? []);
    return [...new Set([...comItem, ...vistos.map((a) => a.tenantId)])].flatMap((t) =>
      situacoesDasCompras(t, daEmpresa(lidas ?? SEM_AS_COMPRAS, t), vistos.filter((a) => a.tenantId === t), agora, noLucro(t)));
  } catch (e) {
    if (!semTabela(e)) logger.warn(`as compras: não li nesta volta — ${semOsDados(e)}`);
    return (await jaAvisados(db, so, agora)).filter((a) => a.aberto).map((a) => comoEsta(a.tenantId, a));
  }
}

const OS_DOIS: readonly TipoDeAviso[] = ['compra_preco', 'prato_custo'];
/**
 * Em que empresas o preço do insumo e o prato saem na mesma mensagem: os dois ligados e indo ao presidente, e nenhum presidente calou um deles. Com
 * um dos dois calado, cada um segue sozinho, e a ordem da pessoa vale para o que ela calou.
 */
async function quemJunta(db: DrizzleDB, empresas: string[], regras: Regras | undefined): Promise<Set<string>> {
  if (!empresas.length || !regras) return new Set();
  try {
    const daEmpresaToda = await regras.regrasDe(empresas);
    const vao = empresas.filter((t) => OS_DOIS.every((tipo) => {
      const r = daEmpresaToda.get(t)?.get(tipo);
      return !!r?.ligado && r.destinos.includes('presidente');
    }));
    if (!vao.length) return new Set();
    const lista = (xs: readonly unknown[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `);
    const caladas = linhas(
      await db.execute(sql`
        select distinct s.tenant_id::text as empresa
          from mister_calado s
          join empresa emp on emp.id = s.tenant_id
          join colaborador c on c.id = s.colaborador_id and c.tenant_id = s.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
         where s.tenant_id = any(${listaPg(vao)}::uuid[]) and s.desfeito_em is null and s.voltou_em is null and (s.ate is null or s.ate > clock_timestamp())
           and coalesce(p.nivel, f.categoria::text) = 'presidente' and ${pessoaVale()}
           and ((s.escopo = 'tipo' and s.alvo in (${lista(OS_DOIS)})) or (s.escopo = 'area' and s.alvo in (${lista(OS_DOIS.map(areaDoAviso))})))`),
    ).map((l) => String(l.empresa));
    return new Set(vao.filter((t) => !caladas.includes(t)));
  } catch (e) {
    logger.warn(`o preço e o prato: não li se saem juntos, e cada um sai no seu aviso — ${semOsDados(e)}`);
    return new Set();
  }
}

function daEmpresa(c: ComprasParaAvisar, t: string): DaEmpresa {
  const de = <T extends { tenantId: string }>(l: Lidos<T> | null): T[] | null => (!l || l.naoLidas.includes(t) ? null : l.itens.filter((x) => x.tenantId === t));
  return {
    pedidos: de(c.pedidos), precos: de(c.precos), cobrancas: de(c.cobrancas), creditos: de(c.creditos), mandadas: de(c.mandadas), atrasos: de(c.atrasos), licencas: de(c.licencas),
  };
}

/** Os abertos, por mais antigos que sejam, e os destes dias. Do fechado só interessa de que assunto era, onde se conta, os pratos que ele disse e se alguém respondeu. */
async function jaAvisados(db: DrizzleDB, empresas: readonly string[] | null, agora: Date): Promise<VistoDaEmpresa[]> {
  return linhas(
    await db.execute(sql`
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, detalhe,
             case when situacao = 'aberto' then coalesce(dados, '{}'::jsonb)
                  else jsonb_strip_nulls(jsonb_build_object('assunto', dados -> 'assunto', 'grupo', dados -> 'grupo', 'respondidoEm', dados -> 'respondidoEm', 'pratos', dados -> 'pratos')) end as dados,
             to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
        from mister_aviso
       where tipo in (${sql.join(TIPOS_DAS_COMPRAS.map((t) => sql`${t}`), sql`, `)}) ${empresas ? sql`and tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
         and (situacao = 'aberto' or aberto_em > ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_QUE_CONTAM}::int))`),
  );
}
