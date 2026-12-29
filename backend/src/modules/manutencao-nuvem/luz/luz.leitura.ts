import { sql } from 'drizzle-orm';
import type { AparelhoLido } from '../../manutencao/manutencao-dados';
import { emMs, type Executor, instante, linhas } from '../../manutencao/manutencao.comum';
import type { LojaNaNuvem } from '../manutencao-nuvem.comum';
import { type CasoLido, type EstadoDoCaso, estadoDoCaso, feriadosDoCaso, lerAparelhosDosCasos, lerCasos, lerQuedas, type QuedaLida } from './casos.leitura';
import { PERGUNTA_VALE_MS, perguntaDePe } from './queda.regras';

// A LUZ DE UMA OU MAIS LOJAS, lida uma vez: as perguntas de pé e os casos, cada um com o momento e as datas de hoje. A lista, "O que pede você",
// o aviso e a conversa com o Mister saem daqui: a mesma leitura, a mesma conta.

export interface CasoComEstado {
  caso: CasoLido;
  estado: EstadoDoCaso;
  loja: LojaNaNuvem;
  aparelho: AparelhoLido;
}
export interface PerguntaDaQueda {
  queda: QuedaLida;
  loja: LojaNaNuvem;
}

/** Os casos com o estado de hoje, na loja de cada um. O do aparelho que saiu do cadastro fica de fora. */
export async function comOEstado(ex: Executor, tenantId: string, lojas: readonly LojaNaNuvem[], casos: readonly CasoLido[]): Promise<CasoComEstado[]> {
  if (!casos.length) return [];
  const aparelhos = await lerAparelhosDosCasos(ex, tenantId, [...new Set(casos.map((c) => c.aparelhoId))]);
  const prontos: CasoComEstado[] = [];
  for (const loja of lojas) {
    const dela = casos.filter((c) => c.lojaId === loja.id);
    if (!dela.length) continue;
    const feriados = await feriadosDoCaso(ex, tenantId, loja.id, loja.hoje, loja.relogio.dia(Math.min(...dela.map((c) => c.queda.caiuEm))));
    for (const caso of dela) {
      const aparelho = aparelhos.get(caso.aparelhoId);
      if (aparelho) prontos.push({ caso, aparelho, loja, estado: estadoDoCaso(caso, loja.relogio, loja.hoje, feriados) });
    }
  }
  return prontos.sort((a, b) => b.caso.queda.caiuEm - a.caso.queda.caiuEm || b.caso.criadoEm - a.caso.criadoEm);
}

/** As perguntas que esperam resposta, só das lojas que as ligaram: desligou o ajuste, elas saem. */
export async function lerPerguntas(ex: Executor, tenantId: string, lojas: readonly LojaNaNuvem[], agora: number): Promise<PerguntaDaQueda[]> {
  const ligadas = lojas.filter((l) => l.nuvem.perguntaQueda);
  const quedas = await lerQuedas(ex, tenantId, ligadas.map((l) => l.id), { perguntas: true, desde: agora - PERGUNTA_VALE_MS });
  return quedas.filter((q) => perguntaDePe(q, agora)).map((queda) => ({ queda, loja: ligadas.find((l) => l.id === queda.lojaId)! }));
}

export async function lerALuz(ex: Executor, tenantId: string, lojas: readonly LojaNaNuvem[], agora: number): Promise<{ perguntas: PerguntaDaQueda[]; casos: CasoComEstado[] }> {
  return {
    perguntas: await lerPerguntas(ex, tenantId, lojas, agora),
    casos: await comOEstado(ex, tenantId, lojas, await lerCasos(ex, tenantId, lojas.map((l) => l.id))),
  };
}

export interface HoraDaQueda {
  caiuEm: number;
  voltouEm: number | null;
}
/**
 * Quando o servidor da loja sumiu, segundo o vigia que já existe (mig 414): ele guarda o último sinal mesmo nas lojas que não ligaram a
 * pergunta. Serve de sugestão a quem abre o caso depois; quem confirma a hora é a pessoa.
 */
export async function lerSumicosDoVigia(ex: Executor, tenantId: string, lojaId: string, desde: number): Promise<HoraDaQueda[]> {
  return linhas(
    await ex.execute(sql`
      select ${emMs(sql`(v.evidencia ->> 'ultimoSinalEm')::timestamptz`)} as caiu, case when v.situacao = 'recuperado' then ${emMs(sql`v.fechado_em`)} end as voltou
        from vigia_incidente v
        left join equipamento e on e.id = v.equipamento_id and e.tenant_id = v.tenant_id
       where v.tenant_id = ${tenantId}::uuid and coalesce(v.unidade_id, e.unidade_id) = ${lojaId}::uuid and v.regra = 'servidor_sem_sinal'
         and v.primeira_em >= ${instante(desde)} and v.evidencia ->> 'ultimoSinalEm' is not null
       order by v.primeira_em desc, v.id limit 20`),
  ).map((v) => ({ caiuEm: Number(v.caiu), voltouEm: v.voltou === null || v.voltou === undefined ? null : Number(v.voltou) }));
}
