import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { refazerAte, treinosFeitos } from './contas-da-saude';
import { diaBr, nomes, ONDE_FICA } from './frases-da-saude';
import { maquinaNoTexto, type Maquina } from './no-titulo';
import { PALAVRAS_DO_TREINO } from './regras-da-saude';
import type { TarefaSemTreino } from './saude-na-conversa';
import { linhas, listaPg, oErro, saudeESegurancaDisponivel, type Executor } from './saude-trabalho.comum';
import { lerAjustes, lerEquipeDaSaude } from './saude-trabalho.leitura';

// A TAREFA DA MÁQUINA não cai para quem não tem o treino dela (SST-8, NR-12). Quem cria, quem muda e a lista do dia perguntam aqui: a máquina
// sai do título, o treino é o da gaveta "As máquinas" (a mesma conta, com o prazo) e o turno é o da Escala, que aqui só é lida.
//
// A tarefa nunca some e o Regem nunca escolhe alguém: sem quem possa recebê-la, ela fica sem dono, com o motivo, e uma pessoa decide. Quem já a
// fez não é impedido de dar como feita: aparece em "usou sem o treino". Sem a peça ligada, no servidor da loja, com o ajuste desligado ou num
// título que não fala de máquina, nada muda. Só funções: o módulo das tarefas não importa o da saúde (ERR-321).

export interface PessoaDaTarefa {
  id: string;
  nome: string;
}
export interface TreinoDaTarefa {
  maquina: Maquina;
  /** Por que ela não vai para quem foi escolhido, e quem pode: "Téo não tem o treino do moedor. Quem tem e está no turno: Ana." */
  porque: string;
  /** Quem tem o treino em dia, da loja ou escalado nela. */
  treinaram: PessoaDaTarefa[];
  /** Desses, quem está no turno: a quem dá para passar. */
  quem: PessoaDaTarefa[];
}
export interface TarefaParaConferir {
  lojaId: string;
  titulo: string | null | undefined;
  /** AAAA-MM-DD. */
  dia: string;
  /** Sem a hora, vale quem está na escala do dia. */
  horario: string | null | undefined;
  /** Nulo: em aberto. */
  donoId: string | null | undefined;
}

const log = new Logger('TarefaDaMaquina');

interface NoTurno {
  id: string;
  de: string;
  ate: string;
}
/** O turno da noite passa da meia-noite: das 18:00 às 02:00 cobre a 01:00. */
export const cobreAHora = (t: Pick<NoTurno, 'de' | 'ate'>, hora: string): boolean => (t.de < t.ate ? t.de <= hora && hora < t.ate : hora >= t.de || hora < t.ate);

/** O treino de cada um, como a gaveta das máquinas mostra. Nula: a pessoa não está na lista da saúde e segurança. */
type Treinos = ReadonlyMap<Maquina, { dia: string; ate: string | null }> | null;
export interface QuemHa {
  nomes: ReadonlyMap<string, string>;
  treinos: (id: string) => Treinos;
  /** A gente da loja e quem está escalado nela no dia, em ordem de nome. */
  daLoja: readonly string[];
  turno: readonly NoTurno[];
}

/** Os que entram na conta: a equipe da loja, quem está escalado nela no dia, mesmo sendo de outra, e os donos de agora. */
async function lerQuemHa(ex: Executor, tenantId: string, lojaId: string, dia: string, donos: readonly string[], agora: Date): Promise<QuemHa> {
  const t = sql`${tenantId}::uuid`;
  const turno = linhas(
    await ex.execute(sql`
      select e.colaborador_id::text as id, to_char(coalesce(e.hora_inicio_override, t.hora_inicio), 'HH24:MI') as de, to_char(coalesce(e.hora_fim_override, t.hora_fim), 'HH24:MI') as ate
        from escala_alocacao e join turno t on t.id = e.turno_id and t.tenant_id = e.tenant_id
       where e.tenant_id = ${t} and e.unidade_id = ${lojaId}::uuid and e.data = ${dia}::date and e.colaborador_id is not null
         and e.status = 'ativa' and e.deleted_at is null and e.presenca not like 'falta%'`),
  ) as unknown as NoTurno[];
  const deFora = [...new Set([...turno.map((x) => x.id), ...donos])];
  const gente = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.nome, (c.unidade_id = ${lojaId}::uuid or c.id = any(${listaPg(turno.map((x) => x.id))}::uuid[])) as da_loja
        from colaborador c
       where c.tenant_id = ${t} and ((c.unidade_id = ${lojaId}::uuid and c.deleted_at is null) or c.id = any(${listaPg(deFora)}::uuid[]))
       order by lower(c.nome) collate "C", c.id`),
  );
  const equipe = await lerEquipeDaSaude(ex, { tenantId, unidade: null, presidente: true }, agora, gente.map((l) => l.id as string));
  const treinos = new Map(
    equipe.pessoas.map(({ p }) => [
      p.id,
      new Map([...treinosFeitos(p).values()].flatMap((f) => (f.treino === 'extintor' ? [] : [[f.treino, { dia: f.dia, ate: refazerAte(f, equipe.ajustes) }] as const]))),
    ]),
  );
  return {
    nomes: new Map(gente.map((l) => [l.id, String(l.nome ?? '').trim()])),
    treinos: (id) => treinos.get(id) ?? null,
    daLoja: gente.filter((l) => l.da_loja === true).map((l) => l.id as string),
    turno,
  };
}

/** O que a régua diz de uma tarefa. Nulo: quem está com ela tem o treino. */
export function conferir(ha: QuemHa, maquina: Maquina, { dia, horario, donoId }: TarefaParaConferir): TreinoDaTarefa | null {
  const { de } = PALAVRAS_DO_TREINO[maquina];
  const pode = (id: string): boolean => {
    const x = ha.treinos(id)?.get(maquina);
    return x !== undefined && (x.ate === null || x.ate >= dia);
  };
  if (donoId && pode(donoId)) return null;
  const hora = horario?.slice(0, 5) || null;
  const noTurno = new Set(ha.turno.filter((x) => hora === null || cobreAHora(x, hora)).map((x) => x.id));
  const treinaram = ha.daLoja.filter(pode).map((id) => ({ id, nome: ha.nomes.get(id)! }));
  const quem = treinaram.filter((x) => noTurno.has(x.id));

  const frases: string[] = [];
  if (donoId) {
    const nome = ha.nomes.get(donoId) ?? 'Quem foi escolhido';
    const dele = ha.treinos(donoId);
    const feito = dele?.get(maquina);
    frases.push(
      feito ? `${nome} fez o treino ${de} em ${diaBr(feito.dia)}, e ele valeu até ${diaBr(feito.ate!)}.`
      : dele ? `${nome} não tem o treino ${de}.`
      : `${nome} não está em ${ONDE_FICA.equipe.texto}, onde o treino ${de} fica anotado.`,
    );
  }
  const oTreino = donoId ? 'o treino' : `o treino ${de}`;
  const lista = nomes((quem.length ? quem : treinaram).map((x) => x.nome));
  frases.push(
    quem.length ? `Quem tem ${oTreino} e está no turno: ${lista}.`
    : treinaram.length ? `${lista} ${treinaram.length === 1 ? 'tem' : 'têm'} ${oTreino} e não ${treinaram.length === 1 ? 'está' : 'estão'} no turno.`
    : `Ninguém da loja tem ${donoId ? 'esse treino' : oTreino}.`,
  );
  return { maquina, porque: frases.join(' '), treinaram, quem };
}

/** A régua vale aqui? O ajuste nasce ligado. */
const vale = async (ex: Executor, tenantId: string): Promise<boolean> => (await lerAjustes(ex, tenantId)).maquinaSoTreinado;

/**
 * Antes de dar a tarefa a alguém. Nulo: pode ir para quem foi escolhido, ou ela não é de máquina. Senão, ela fica sem dono, e a resposta diz
 * por quê e quem pode recebê-la.
 */
export async function treinoDaTarefa(ex: Executor, tenantId: string, tarefa: TarefaParaConferir, agora = new Date()): Promise<TreinoDaTarefa | null> {
  const maquina = maquinaNoTexto(tarefa.titulo);
  if (!maquina || !saudeESegurancaDisponivel() || !(await vale(ex, tenantId))) return null;
  const dia = tarefa.dia.slice(0, 10);
  return conferir(await lerQuemHa(ex, tenantId, tarefa.lojaId, dia, tarefa.donoId ? [tarefa.donoId] : [], agora), maquina, { ...tarefa, dia });
}

/** O que a lista do dia precisa de cada tarefa. */
export interface TarefaDaLista {
  unidadeId: string;
  data: string;
  titulo: string | null;
  horario: string | null;
  estado: string;
  colaboradorId: string | null;
}
/**
 * A lista de quem distribui as tarefas: a da máquina que ainda não foi feita e está sem dono, ou com quem não tem o treino, leva `treino`. Se a
 * leitura falhar, a lista sai como está: ela é a operação do dia inteiro.
 */
export async function comOTreino<L extends TarefaDaLista>(ex: Executor, tenantId: string, tarefas: readonly L[], agora = new Date()): Promise<Array<L & { treino?: TreinoDaTarefa }>> {
  const deMaquina = new Map<L, Maquina>();
  if (saudeESegurancaDisponivel())
    for (const x of tarefas) {
      const maquina = ['pendente', 'em_execucao'].includes(x.estado) ? maquinaNoTexto(x.titulo) : null;
      if (maquina) deMaquina.set(x, maquina);
    }
  if (!deMaquina.size) return [...tarefas];
  try {
    if (!(await vale(ex, tenantId))) return [...tarefas];
    const lidas = new Map<string, QuemHa>();
    const treino = new Map<L, TreinoDaTarefa>();
    for (const [x, maquina] of deMaquina) {
      const chave = `${x.unidadeId} ${x.data}`;
      if (!lidas.has(chave)) {
        const donos = [...deMaquina.keys()].flatMap((o) => (o.unidadeId === x.unidadeId && o.data === x.data && o.colaboradorId ? [o.colaboradorId] : []));
        lidas.set(chave, await lerQuemHa(ex, tenantId, x.unidadeId, x.data, donos, agora));
      }
      const r = conferir(lidas.get(chave)!, maquina, { lojaId: x.unidadeId, titulo: x.titulo, dia: x.data, horario: x.horario, donoId: x.colaboradorId });
      if (r) treino.set(x, r);
    }
    return tarefas.map((x) => (treino.has(x) ? { ...x, treino: treino.get(x)! } : x));
  } catch (e) {
    log.warn(`a lista do dia saiu sem o treino das máquinas: ${oErro(e)}`);
    return [...tarefas];
  }
}

/** As de hoje, no dia de cada loja, que esperam alguém com o treino. */
export async function lerTarefasSemTreino(
  ex: Executor, tenantId: string, lojas: ReadonlyArray<{ id: string; nome: string; hoje: string }>, agora = new Date(),
): Promise<TarefaSemTreino[]> {
  if (!lojas.length) return [];
  const lidas = linhas(
    await ex.execute(sql`
      select i.id::text as id, i.unidade_id::text as loja, to_char(i.data, 'YYYY-MM-DD') as data, d.titulo, to_char(d.horario, 'HH24:MI') as horario, i.estado, c.id::text as dono, c.nome as dono_nome
        from unnest(${listaPg(lojas.map((l) => l.id))}::uuid[], ${listaPg(lojas.map((l) => l.hoje))}::date[]) as l(id, hoje)
        join tarefa_instancia i on i.unidade_id = l.id and i.data = l.hoje and i.tenant_id = ${tenantId}::uuid and i.deleted_at is null and i.estado in ('pendente', 'em_execucao')
        join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id and d.deleted_at is null
        left join colaborador c on c.id = i.colaborador_resolvido_id and c.tenant_id = i.tenant_id
       order by d.horario nulls last, lower(d.titulo) collate "C", i.id`),
  );
  const tarefas = lidas.map((x) => ({
    id: String(x.id), unidadeId: String(x.loja), data: String(x.data), titulo: String(x.titulo), horario: (x.horario as string) ?? null, estado: String(x.estado),
    colaboradorId: (x.dono as string) ?? null, donoNome: String(x.dono_nome ?? '').trim(),
  }));
  return (await comOTreino(ex, tenantId, tarefas, agora)).flatMap((x): TarefaSemTreino[] => {
    if (!x.treino) return [];
    const { id, nome } = lojas.find((l) => l.id === x.unidadeId)!;
    return [{ id: x.id, titulo: x.titulo, horario: x.horario, loja: { id, nome }, dono: x.colaboradorId ? { id: x.colaboradorId, nome: x.donoNome } : null, ...x.treino }];
  });
}
