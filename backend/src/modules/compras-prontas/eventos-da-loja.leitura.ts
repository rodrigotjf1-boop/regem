import { sql } from 'drizzle-orm';
import { especiaisDoTipo, especialDaData } from '../../common/horario-da-data';
import type { DrizzleDB } from '../../db/drizzle.module';
import { lerDiasEspeciais } from '../cardapio/dias-especiais';
import { alcanceDoEvento, diaDoEvento } from '../mister/mister-clima-eventos';
import { lerCalendarioDaLoja, lerCidadeDaLoja } from '../mister/mister-clima-eventos.leitura';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { REFERENCIA } from '../perfil-cliente/efeito-do-evento';
import { linhas, semTabela, type Loja } from './compras-prontas.comum';
import { HORIZONTE, type Evento } from './quanto-pedir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O JOGO E O FERIADO QUE VÊM AÍ, E OS QUE JÁ PASSARAM (CF-5). Duas fontes que já existem: a base de eventos do Pulso (os jogos) e o
// calendário da loja (os feriados por lei, os da Escala e o que a loja cadastrou). Aqui só se escolhe o que mexe no pedido; quanto cada
// um soma é conta de `quanto-pedir.ts`, pelo que a própria loja vendeu nos dias parecidos.
//
//  • JOGO: o que alcança a cidade da loja, ou o país inteiro (a seleção), e o "jogo do time" que a loja cadastrou. O de outra cidade e o
//    do estado ficam de fora. Parecido = o do mesmo alcance;
//  • FERIADO: o de lei, o ponto facultativo, o municipal cadastrado e o da Escala. Parecido = qualquer outro feriado: o mesmo só volta
//    em um ano.

/** Até onde se procura um dia parecido: meio ano. Mais que isso, a loja já era outra. */
const SEMANAS_DE_PARECIDOS = 26;
/** O pedido de quem entrega uma vez por semana cobre duas semanas; uma de folga. */
const DIAS_A_FRENTE = 21;

export type EventosDaLoja = {
  /** Os que vêm aí, de hoje em diante, na ordem do dia. */
  proximos: Evento[];
  /** Todos os dias de jogo e de feriado que já passaram: ficam fora da média do dia comum. */
  passados: ReadonlySet<string>;
};
export const SEM_EVENTOS: EventosDaLoja = { proximos: [], passados: new Set() };

export type Achado = { dia: string; nome: string; tipo: Evento['tipo']; grupo: 'jogo_da_cidade' | 'jogo_do_pais' | 'feriado' };

/** Os parecidos de cada um são os do mesmo grupo. Função pura. */
export function montarEventos(achados: readonly Achado[], hoje: string): EventosDaLoja {
  const passados = achados.filter((a) => a.dia < hoje);
  const doGrupo = (g: Achado['grupo']) => [...new Set(passados.filter((p) => p.grupo === g).map((p) => p.dia))].sort();
  const vistos = new Set<string>();
  const proximos: Evento[] = [];
  for (const a of [...achados].sort((x, y) => (x.dia === y.dia ? 0 : x.dia < y.dia ? -1 : 1))) {
    // Dois jogos da cidade no mesmo dia são um dia de jogo; o feriado que a loja repetiu na Escala também é um só.
    const chave = `${a.dia}:${a.grupo}`;
    if (a.dia < hoje || vistos.has(chave)) continue;
    vistos.add(chave);
    proximos.push({ dia: a.dia, nome: a.nome, tipo: a.tipo, parecidos: doGrupo(a.grupo) });
  }
  return { proximos, passados: new Set(passados.map((p) => p.dia)) };
}

export async function lerEventosDaLoja(db: DrizzleDB, tenantId: string, loja: Pick<Loja, 'id'>, hoje: string): Promise<EventosDaLoja> {
  const de = somarDias(hoje, -7 * (SEMANAS_DE_PARECIDOS + REFERENCIA.semanas));
  const ate = somarDias(hoje, DIAS_A_FRENTE);
  const [calendario, jogos] = await Promise.all([lerCalendario(db, tenantId, loja.id, de, ate), lerJogos(db, tenantId, loja.id, de, ate)]);
  return montarEventos([...calendario, ...jogos], hoje);
}

/**
 * Os dias especiais em que a loja não abre, nem para entrega nem para retirada (Delivery › Configurações › Horários). Valem também com os
 * jogos e feriados desligados nos ajustes: não é previsão, é a loja que disse que não abre. `ate`: o caixa de 90 dias olha mais longe que o pedido.
 */
export async function lerDiasFechados(db: DrizzleDB, tenantId: string, loja: Pick<Loja, 'id'>, hoje: string, ate = somarDias(hoje, HORIZONTE)): Promise<ReadonlySet<string>> {
  const de = somarDias(hoje, -7 * (SEMANAS_DE_PARECIDOS + REFERENCIA.semanas));
  const especiais = await lerDiasEspeciais(db, tenantId, loja.id, de, ate);
  const conjuntos = [especiaisDoTipo(especiais, 'entrega'), especiaisDoTipo(especiais, 'retirada')];
  const fechados = new Set<string>();
  if (!especiais.length) return fechados;
  for (let dia = de; dia <= ate; dia = somarDias(dia, 1)) if (conjuntos.every((c) => especialDaData(c, dia)?.funcionamento === 'fechada')) fechados.add(dia);
  return fechados;
}

async function lerCalendario(db: DrizzleDB, tenantId: string, lojaId: string, de: string, ate: string): Promise<Achado[]> {
  const itens = await lerCalendarioDaLoja(db, tenantId, lojaId, de, ate);
  return itens.flatMap((i): Achado[] => {
    if (i.tipo === 'jogo_time') return [{ dia: i.dia, nome: i.nome, tipo: 'jogo', grupo: 'jogo_da_cidade' }];
    if (i.grupo === 'feriado' || i.tipo === 'feriado_municipal') return [{ dia: i.dia, nome: i.nome, tipo: 'feriado', grupo: 'feriado' }];
    return [];
  });
}

/** Os jogos da base do Pulso que alcançam a loja. Pelo índice `(tipo, inicio)`; sem a base, ou sem a cidade da loja, nenhum. */
export async function lerJogos(db: DrizzleDB, tenantId: string, lojaId: string, de: string, ate: string): Promise<Achado[]> {
  try {
    const { municipio, uf } = await lerCidadeDaLoja(db, tenantId, lojaId);
    // O início vem em UTC: o jogo das 21h30 cai no dia seguinte de lá. Lê um dia a mais e confere pelo dia do evento.
    const lidos = linhas(
      await db.execute(sql`
        select nome, dia_inteiro, inicio, fuso, abrangencia from pulso_evento
         where tipo = 'jogo' and situacao <> 'retirado' and situacao <> 'cancelado'
           and inicio >= ${de} and inicio < ${somarDias(ate, 2)}
           and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(abrangencia) = 'array' then abrangencia else '[]'::jsonb end) a
                        where lower(a->>'nivel') = 'nacional'
                           or (lower(a->>'nivel') = 'municipio' and a->>'valor' = ${municipio == null ? '' : String(municipio)}))
         order by inicio`),
    );
    return lidos.flatMap((e: any): Achado[] => {
      const quando = diaDoEvento(e);
      if (!quando || quando.dia < de || quando.dia > ate) return [];
      const alcance = alcanceDoEvento(e.abrangencia, municipio, uf);
      if (alcance !== 'cidade' && alcance !== 'nacional') return [];
      return [{ dia: quando.dia, nome: String(e.nome ?? 'Jogo'), tipo: 'jogo', grupo: alcance === 'cidade' ? 'jogo_da_cidade' : 'jogo_do_pais' }];
    });
  } catch (e) {
    if (semTabela(e)) return [];
    throw e;
  }
}
