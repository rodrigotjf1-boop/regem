import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { noFuso } from '../../common/fuso-sql';
import { diaCurto } from '../../common/horario-da-data';
import { iaDoDonoAberta } from '../../common/ia-do-dono';
import type { DrizzleDB } from '../../db/drizzle.module';
import { linhas, listaPg, semOsDados, semTabela } from '../compras-prontas/compras-prontas.comum';
import { ondeVale } from '../mister/autorizacoes/catalogo';
import { emLista } from '../mister/mister-analises';
import { comoEsta } from '../mister/mister-avisos-fiscal';
import { naHoraDeAvisar } from '../mister/mister-avisos-saude';
import type { Situacao } from '../mister/mister-avisos.regras';
import { avisosVistos, type VistoDaEmpresa } from '../mister/mister-fiscal-avisos.service';
import { acessosDaEmpresa, alcanceDaLigacao, type Alcance } from './acesso';
import { TIPOS_DAS_IAS, type TipoDasIas } from './aviso';
import { AVISA_ANTES, deQuem, situacaoDaLigacao, type Assunto, type Ia } from './ligacao.contas';

// Os dois avisos da IA ligada, para a volta do Mister. Só leitura. O aviso leva só o que o Regem sabe (a IA, de quem ela é, a hora, os números): o que a
// IA buscou fica na tela. O que não deu para ler agora fica como está: não fecha nem lembra (V37).

const logger = new Logger('MisterAvisos');
/** Passou uma semana e ninguém a quis de volta: o aviso sai, e a tela continua mostrando. */
const DIAS_AVISANDO = 7;
const ONDE = 'Configurações › Aplicativos conectados';
const O_QUE: Record<Assunto, string> = { vendas: 'as vendas', pedidos: 'os pedidos', estoque: 'o estoque', contas: 'as contas a pagar' };

export interface LigacaoParaAvisar {
  id: string; tenantId: string; unidadeId: string | null; ia: Ia; dono: string; ate: string;
  parou: { por: 'limite' | 'codigo'; dia: string; hora: string; consultas: number | null; limite: number | null } | null;
}

const situacao = (l: LigacaoParaAvisar, tipo: TipoDasIas, chave: string, titulo: string, detalhe: string, dados: Record<string, unknown> = {}): Situacao => ({
  tenantId: l.tenantId, unidadeId: l.unidadeId, tipo, chave, titulo, detalhe, dados: { marco: chave, soPresidente: true, semResolvido: true, ...dados },
});
const dela = (l: LigacaoParaAvisar): string => deQuem(l.ia, l.dono);

/** O aviso desta ligação, com o que ela alcança agora. Nulo: nada a dizer. */
export function situacaoDaIa(l: LigacaoParaAvisar, alcance: Alcance | null, hoje: string): Situacao | null {
  const em = situacaoDaLigacao({ parou: !!l.parou, ate: l.ate, temAcesso: !!alcance }, hoje);
  if (em === 'parada' && l.parou) {
    const p = l.parou, quando = `Parei em ${diaCurto(p.dia)}, às ${p.hora}`;
    const porque = p.por === 'limite'
      ? `${quando}: ${p.consultas ?? 'muitas'} consultas em uma hora${p.limite === null ? '' : `, e o limite é ${p.limite}`}.`
      : `${quando}: um código de entrada dela apareceu duas vezes, e isso pode ser outra pessoa.`;
    return situacao(l, 'ia_ligada_parou', `ia:${l.id}:parou:${p.dia}T${p.hora}`, `Parei a ligação do ${dela(l)}`,
      `${porque} Ela só leu: nada mudou na loja.\n\nSe foi alguém da loja, religue com o seu PIN. Se ninguém reconhece, desligue. É em ${ONDE}.`);
  }
  if (em === 'vencendo' && alcance)
    return situacao(l, 'ia_ligada_vencendo', `ia:${l.id}:vence:${l.ate}`, `A ligação do ${dela(l)} vale só até ${diaCurto(l.ate)}`,
      `Ela vê ${emLista(alcance.assuntos.map((a) => O_QUE[a]))} ${ondeVale(alcance.lojas)}. Depois desse dia, não lê mais nada.\n\nPara renovar, só com o seu PIN, em ${ONDE}.`, { ate: l.ate });
  return null;
}

export async function situacoesDasIas(db: DrizzleDB, soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
  if (!iaDoDonoAberta()) return []; // fechada: o que estava aberto fecha calado
  const hoje = dataNoFuso(agora);
  let vistos: VistoDaEmpresa[] = [];
  try {
    vistos = await avisosVistos(db, TIPOS_DAS_IAS, soEmpresas);
    const lidas = linhas(
      await db.execute(sql`
        select l.id::text as id, l.tenant_id::text as "tenantId", l.unidade_id::text as "unidadeId", l.colaborador_id::text as "colaboradorId", l.ia, l.assuntos, l.ate::text as ate, c.nome as dono,
               l.parou_por as por, to_char(${noFuso('l.parou_em')}, 'YYYY-MM-DD') as dia, to_char(${noFuso('l.parou_em')}, 'HH24:MI') as hora, l.parou_com as consultas, l.parou_limite as limite,
               (select u.timezone from unidade u where u.tenant_id = l.tenant_id and u.deleted_at is null and (l.unidade_id is null or u.id = l.unidade_id) order by u.nome, u.id limit 1) as fuso
          from ia_dono_ligacao l
          join empresa e on e.id = l.tenant_id and e.deleted_at is null
          join colaborador c on c.id = l.colaborador_id and c.tenant_id = l.tenant_id
         where l.desligada_em is null ${soEmpresas?.length ? sql`and l.tenant_id = any(${listaPg(soEmpresas)}::uuid[])` : sql``}
           and (l.parou_em > ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_AVISANDO}::int)
                or (l.parou_em is null and l.ate between ${hoje}::date and ${somarDias(hoje, AVISA_ANTES)}::date))
         order by l.tenant_id, l.ligada_em, l.id limit 500`),
    );
    const porEmpresa = new Map<string, typeof lidas>();
    for (const l of lidas) porEmpresa.set(l.tenantId, [...(porEmpresa.get(l.tenantId) ?? []), l]);
    const fora: Situacao[] = [];
    for (const [tenantId, dasDela] of porEmpresa) {
      const acesso = new Map((await acessosDaEmpresa(db, tenantId)).map((a) => [a.colaboradorId, a]));
      for (const r of dasDela) {
        const l: LigacaoParaAvisar = {
          id: r.id, tenantId, unidadeId: r.unidadeId ?? null, ia: r.ia, dono: String(r.dono ?? ''), ate: r.ate,
          parou: r.por ? { por: r.por, dia: r.dia, hora: r.hora, consultas: r.consultas === null ? null : Number(r.consultas), limite: r.limite === null ? null : Number(r.limite) } : null,
        };
        const s = situacaoDaIa(l, alcanceDaLigacao({ unidadeId: l.unidadeId, assuntos: r.assuntos }, acesso.get(r.colaboradorId) ?? null), hoje);
        // De madrugada nada se abre: a que parou à noite fala de manhã. O que já está aberto continua.
        if (s && (naHoraDeAvisar(agora, r.fuso ?? null) || vistos.some((v) => v.tenantId === tenantId && v.aberto && v.chave === s.chave))) fora.push(s);
      }
    }
    return fora;
  } catch (e) {
    if (semTabela(e)) return []; // o banco sem a 655 ainda
    logger.warn(`as IAs ligadas: não li nesta volta — ${semOsDados(e)}`);
    return vistos.filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v));
  }
}
