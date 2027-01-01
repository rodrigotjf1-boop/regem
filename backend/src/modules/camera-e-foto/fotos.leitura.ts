import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { relogioDaLoja, type RelogioDaLoja } from '../cozinha/cozinha-contas';
import { TURNO_QUE_VALE } from '../regras-do-salao/equipe-e-turnos';
import { RESPOSTAS, situacaoDaFoto, type FotoConferida, type FranquiaDoMes, type Resposta, type SituacaoDaFoto, type TipoDaFoto } from './contas-das-fotos';
import { emMs, linhas, listaPg, type Executor, type LojaVista } from './foto.comum';
import { foiPedida } from './marcas-da-tarefa';

// O QUE ESTÁ GRAVADO das fotos, lido num lugar só: a tela, a gaveta, os botões e a rotina olham as mesmas linhas. Daqui não sai quem tirou a foto:
// isso está no checklist, e nenhuma consulta desta peça lê a pessoa.

/** A foto sai do checklist em 30 dias, e a comparação dela junto. */
export const DIAS_DA_FOTO = 30;

export interface LojaNaFoto {
  id: string;
  nome: string;
  fuso: string | null;
  relogio: RelogioDaLoja;
  /** O dia do calendário dela. */
  hoje: string;
}
export const naHoraDela = (lojas: readonly LojaVista[], agora: number): LojaNaFoto[] =>
  lojas.map((l) => {
    const relogio = relogioDaLoja(l.fuso);
    return { id: l.id, nome: l.nome, fuso: l.fuso, relogio, hoje: relogio.dia(agora) };
  });

export interface FotoCerta {
  id: string;
  lojaId: string;
  /** A tarefa da primeira versão: é a mesma em todas. O título é o que diz qual tarefa de cada dia é ela. */
  tarefaId: string;
  tarefa: string;
  nome: string;
  tipo: TipoDaFoto;
  url: string;
  pontos: string[];
  versao: number;
  /** Desde quando ela vale (ms), e se ainda vale. */
  desde: number;
  vale: boolean;
}
const daCerta = (l: any): FotoCerta => ({
  id: String(l.id), lojaId: String(l.lojaId), tarefaId: String(l.tarefaId), tarefa: String(l.tarefa ?? ''), nome: String(l.nome), tipo: l.tipo, url: String(l.url),
  pontos: Array.isArray(l.pontos) ? l.pontos.map(String) : [], versao: Number(l.versao), desde: Number(l.desde), vale: l.vale === true,
});
/** As fotos certas destas lojas: só as que valem, a não ser que se peça uma pelo id. O mesmo nome em duas lojas sai na ordem das lojas, que não muda com a versão. */
export async function lerCertas(ex: Executor, tenantId: string, lojaIds: readonly string[], so?: { id?: string; tarefaId?: string }): Promise<FotoCerta[]> {
  const lidas = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.unidade_id::text as "lojaId", c.tarefa_def_id::text as "tarefaId", c.tarefa, c.nome, c.tipo, c.url, c.pontos, c.versao, ${emMs(sql`c.vale_desde`)} as desde,
             (c.saiu_em is null) as vale
        from foto_certa c
       where c.tenant_id = ${tenantId}::uuid and c.unidade_id = any(${listaPg(lojaIds)}::uuid[])
         ${so?.id ? sql`and c.id = ${so.id}::uuid` : sql`and c.saiu_em is null`} ${so?.tarefaId ? sql`and c.tarefa_def_id = ${so.tarefaId}::uuid` : sql``}
       order by lower(c.nome) collate "C", array_position(${listaPg(lojaIds)}::uuid[], c.unidade_id), c.tarefa_def_id, c.versao`),
  );
  return lidas.map(daCerta);
}

export interface FotoLida extends FotoConferida {
  id: string;
  lojaId: string;
  /** A tarefa da foto certa: a foto pedida no lugar de outra conta com as dela. */
  tarefaId: string;
  tarefa: string;
  certaId: string;
  nome: string;
  tipo: TipoDaFoto;
  /** Quando foi tirada (ms), e o dia da tarefa. */
  em: number;
  dia: string;
  situacao: SituacaoDaFoto;
  motivo: string | null;
  /** Nulo: ninguém leu ainda se tem gente nela. */
  gente: boolean | null;
  url: string;
  /** Veio de um "Pedir outra". */
  pedida: boolean;
  /** Já pediram outra no lugar dela, e ela chegou ou não. */
  outra: { veio: boolean } | null;
}
const asRespostas = (v: unknown): Resposta[] | null => (Array.isArray(v) && v.every((x) => RESPOSTAS.includes(x)) ? v : null);
const daFoto = (l: any): FotoLida => {
  const f: FotoConferida = {
    pontos: Array.isArray(l.pontos) ? l.pontos.map(String) : [], respostas: asRespostas(l.respostas), repetida: l.gravada === 'repetida' ? String(l.repetidaDe) : null,
    desistiu: l.gravada === 'sem_leitura', estaCerta: !!l.decidido,
  };
  return {
    ...f, id: String(l.id), lojaId: String(l.lojaId), tarefaId: String(l.tarefaId), tarefa: String(l.tarefa ?? ''), certaId: String(l.certaId), nome: String(l.nome), tipo: l.tipo, em: Number(l.em),
    dia: String(l.dia), situacao: situacaoDaFoto(f), motivo: l.motivo ?? null, gente: typeof l.gente === 'boolean' ? l.gente : null, url: String(l.url), pedida: l.pedida === true,
    outra: l.outra ? { veio: l.veio === true } : null,
  };
};
/** As fotos conferidas destas lojas, da mais nova para a mais antiga. Só as que ainda estão na tarefa: a que alguém trocou, ou que saiu com o prazo, não aparece. */
export async function lerFotos(ex: Executor, tenantId: string, lojas: readonly Pick<LojaNaFoto, 'id' | 'hoje'>[], id?: string): Promise<FotoLida[]> {
  if (!lojas.length) return [];
  const lidas = linhas(
    await ex.execute(sql`
      select f.id::text as id, f.unidade_id::text as "lojaId", c.tarefa_def_id::text as "tarefaId", c.tarefa, c.id::text as "certaId", c.nome, c.tipo, c.pontos, ${emMs(sql`f.tirada_em`)} as em,
             f.dia::text as dia, f.situacao as gravada, f.respostas, f.repetida_de::text as "repetidaDe", f.motivo, f.tem_gente as gente, f.decidido, f.foto as url,
             ${foiPedida(sql`di`)} as pedida, f.outra_tarefa_id::text as outra,
             exists (select 1 from tarefa_instancia o where o.tarefa_def_id = f.outra_tarefa_id and o.unidade_id = f.unidade_id and o.tenant_id = f.tenant_id and o.concluido_em is not null
                        and o.deleted_at is null and o.data >= f.dia) as veio
        from jsonb_to_recordset(${JSON.stringify(lojas.map((l) => ({ loja: l.id, de: somarDias(l.hoje, -DIAS_DA_FOTO) })))}::jsonb) as l(loja uuid, de date)
        join foto_conferida f on f.tenant_id = ${tenantId}::uuid and f.unidade_id = l.loja and f.dia >= l.de
        join foto_certa c on c.id = f.foto_certa_id and c.tenant_id = f.tenant_id
        join tarefa_instancia i on i.id = f.tarefa_instancia_id and i.tenant_id = f.tenant_id and i.deleted_at is null and i.fotos @> to_jsonb(f.foto)
        left join tarefa_def di on di.id = i.tarefa_def_id and di.tenant_id = f.tenant_id
       where ${id ? sql`f.id = ${id}::uuid` : sql`true`}
       order by f.tirada_em desc, f.id`),
  );
  return lidas.map(daFoto);
}

/**
 * A repetida não passa pela leitura, e por isso ninguém sabe se tem gente nela. Quando a outra, do mesmo arquivo, já foi lida e não tinha gente, esta
 * também não tem: é a mesma imagem.
 */
export async function aRepetidaNaoTemGente(ex: Executor, tenantId: string, fotoId: string): Promise<boolean> {
  const [l] = linhas(
    await ex.execute(sql`
      select exists (select 1 from foto_conferida f join foto_conferida o on o.tenant_id = f.tenant_id and o.unidade_id = f.unidade_id and o.arquivo = f.arquivo and o.tem_gente = false
                      where f.id = ${fotoId}::uuid and f.tenant_id = ${tenantId}::uuid and f.arquivo is not null) as sim`),
  );
  return l?.sim === true;
}

/** Quando a certa foi mandada para a cozinha pela última vez, por tarefa (ms). */
export async function ultimosRecados(ex: Executor, tenantId: string, lojaIds: readonly string[]): Promise<Map<string, number>> {
  const lidos = linhas(
    await ex.execute(sql`
      select c.tarefa_def_id::text as tarefa, ${emMs(sql`max(r.criado_em)`)} as em from foto_recado r join foto_certa c on c.id = r.foto_certa_id and c.tenant_id = r.tenant_id
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = any(${listaPg(lojaIds)}::uuid[]) group by 1`),
  );
  return new Map(lidos.map((l) => [String(l.tarefa), Number(l.em)]));
}
/** A mesma conta, para uma foto só: quando a certa desta tarefa foi mandada por último. Zero: nunca. */
export async function mandadaAte(ex: Executor, tenantId: string, certaId: string): Promise<number> {
  const [l] = linhas(
    await ex.execute(sql`
      select ${emMs(sql`max(r.criado_em)`)} as em from foto_certa esta
        join foto_certa c on c.tenant_id = esta.tenant_id and c.unidade_id = esta.unidade_id and c.tarefa_def_id = esta.tarefa_def_id
        join foto_recado r on r.foto_certa_id = c.id and r.tenant_id = c.tenant_id
       where esta.id = ${certaId}::uuid and esta.tenant_id = ${tenantId}::uuid`),
  );
  return Number(l?.em ?? 0);
}

/** As fotos do mês, como o DMS Graph as contou por último: a mesma conta do atendente e do Mister. Nula: sem ligação, ou ainda sem número. */
export async function lerFranquia(ex: Executor, tenantId: string): Promise<(FranquiaDoMes & { em: number }) | null> {
  const [l] = linhas(
    await ex.execute(sql`
      select franquia_mes as mes, franquia_usados as usados, franquia_total as total, ${emMs(sql`franquia_em`)} as em from graph_ligacao where tenant_id = ${tenantId}::uuid and revogada_em is null limit 1`),
  );
  return l?.mes && l.usados !== null && l.total !== null ? { mes: String(l.mes), usados: Number(l.usados), total: Number(l.total), em: Number(l.em ?? 0) } : null;
}

/** Com quanta antecedência a foto certa aparece na cozinha. */
export const MINUTOS_ANTES_DO_TURNO = 15;
/** O começo do próximo turno de cada loja, pela Escala (ms). Sem ninguém escalado até amanhã, não há como dizer. */
export async function proximosTurnos(ex: Executor, tenantId: string, lojas: readonly LojaNaFoto[], agora: number): Promise<Map<string, number>> {
  const dias: SQL = sql`jsonb_to_recordset(${JSON.stringify(lojas.map((l) => ({ loja: l.id, de: l.hoje, ate: somarDias(l.hoje, 1) })))}::jsonb) as l(loja uuid, de date, ate date)`;
  const lidos = linhas(
    await ex.execute(sql`
      select distinct e.unidade_id::text as loja, e.data::text as dia, to_char(coalesce(e.hora_inicio_override, t.hora_inicio), 'HH24:MI') as hora
        from ${dias} join escala_alocacao e on e.tenant_id = ${tenantId}::uuid and e.unidade_id = l.loja and e.data between l.de and l.ate and e.colaborador_id is not null and ${TURNO_QUE_VALE}
        join turno t on t.id = e.turno_id and t.tenant_id = e.tenant_id`),
  );
  const saida = new Map<string, number>();
  for (const l of lojas) {
    const depois = lidos.filter((x) => x.loja === l.id && x.hora).map((x) => l.relogio.instante(String(x.dia), String(x.hora))).filter((ms) => ms - MINUTOS_ANTES_DO_TURNO * 60_000 > agora);
    if (depois.length) saida.set(l.id, Math.min(...depois));
  }
  return saida;
}
