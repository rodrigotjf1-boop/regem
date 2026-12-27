/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from 'drizzle-orm';
import {
  agoraEmSaoPaulo,
  diaCurto,
  diaDaSemanaDe,
  especiaisDoTipo,
  especialDaData,
  somarDias,
  type ConjuntoEspecial,
  type DiaEspecialDoHorario,
  type FuncionamentoEspecial,
} from '../../common/horario-da-data';

// OS DIAS ESPECIAIS DA LOJA (fase H1; mig 512; protótipo `mockups/regem-dias-especiais.html`, aprovado em 27/11/2026).
// A leitura (para o cardápio, o agendado e o atendente), a conferência do que a tela manda e os textos ao cliente. A regra
// do horário de uma data mora em `common/horario-da-data.ts`.

export const LIMITE_DO_NOME = 40;
/** Até quantos dias à frente o cardápio e o atendente olham (o atendente fala dos próximos 30 dias; o agendado, de menos). */
export const DIAS_A_FRENTE = 60;
/** O aviso no cardápio, quando ligado no dia especial: este número de dias antes (decisão 6). */
export const DIAS_DO_AVISO = 3;
/** Até esta hora, a noite de ontem ainda é assunto: a loja que fecha de madrugada e quem escreve logo depois. */
export const MANHA_SEGUINTE = '12:00';
/** O período mais longo de um dia especial (férias coletivas, reforma). */
export const PERIODO_MAXIMO = 60;

const NOME_LONGO = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const FUNCIONAMENTOS = ['fechada', 'horario', 'normal'] as const;
const CONJUNTOS = ['todos', 'entrega', 'retirada'] as const;

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/** A linha do banco no formato da regra. */
export function deLinha(r: any): DiaEspecialDoHorario {
  return {
    id: String(r.id),
    data: String(r.data),
    dataFim: r.data_fim ? String(r.data_fim) : null,
    nome: String(r.nome ?? ''),
    funcionamento: (FUNCIONAMENTOS as readonly string[]).includes(r.funcionamento) ? r.funcionamento : 'normal',
    abre: r.abre ?? null,
    fecha: r.fecha ?? null,
    conjunto: (CONJUNTOS as readonly string[]).includes(r.conjunto) ? r.conjunto : 'todos',
    avisoAntes: r.aviso_antes !== false,
    pausarCanais: r.pausar_canais !== false,
  };
}

/**
 * Os dias especiais da loja que tocam a faixa [de, ate] (só os que valem). A loja de um cardápio com loja vê os dela e os
 * da empresa toda (V4); o cardápio sem loja, os da empresa. Sem a tabela (o servidor da loja antes da mig 512): nenhum —
 * vale o horário da semana, como antes.
 *
 * A ORDEM decide o empate: a tabela sincroniza nos dois sentidos e não tem índice único (ERR-640, mig 515) — o mesmo dia
 * criado na loja e na nuvem vira um par. No mesmo dia, o alterado por último vem primeiro (o `updated_at` viaja com a
 * linha), e `especialDaData` (e o espelho da tela, `especialDoDia`) fica com o primeiro: as duas pontas escolhem o mesmo.
 */
export async function lerDiasEspeciais(db: any, tenantId: string, unidadeId: string | null, de: string, ate: string): Promise<DiaEspecialDoHorario[]> {
  try {
    const r = await db.execute(sql`
      select id, to_char(data, 'YYYY-MM-DD') as data, to_char(data_fim, 'YYYY-MM-DD') as data_fim, nome, funcionamento, abre,
             fecha, conjunto, aviso_antes, pausar_canais
        from horario_especial
       where tenant_id = ${tenantId}::uuid
         and (unidade_id is not distinct from ${unidadeId}::uuid or unidade_id is null)
         and deleted_at is null
         and data <= ${ate}::date and coalesce(data_fim, data) >= ${de}::date
       order by data, updated_at desc, id desc`);
    return linhas(r).map(deLinha);
  } catch (e: any) {
    if (e?.code === '42P01' || e?.cause?.code === '42P01') return [];
    throw e;
  }
}

/** A faixa que o cardápio lê: de ontem (a madrugada que vira a meia-noite) até `DIAS_A_FRENTE` dias. */
export function faixaDoCardapio(agora: Date = new Date()): { de: string; ate: string } {
  const { dia } = agoraEmSaoPaulo(agora);
  return { de: somarDias(dia, -1), ate: somarDias(dia, DIAS_A_FRENTE) };
}

/** "Sexta, 25/12". */
export const diaPorExtenso = (dia: string) => `${NOME_LONGO[diaDaSemanaDe(dia)]}, ${diaCurto(dia)}`;

/** "das 18:00 às 21:00" (o que vira a meia-noite: "das 18:00 às 02:00 do dia seguinte"). */
export const faixaDeHoras = (abre: string, fecha: string) => `das ${abre} às ${fecha}${fecha <= abre ? ' do dia seguinte' : ''}`;

/** O que muda no dia, dito ao cliente. O dia especial de um horário só diz qual: a loja que só não entrega não está fechada. */
function oQueMuda(e: DiaEspecialDoHorario): string {
  const horas = e.funcionamento === 'fechada' ? null : faixaDeHoras(String(e.abre), String(e.fecha));
  if (e.conjunto === 'entrega') return horas ? `entregaremos ${horas}` : 'não teremos entrega';
  if (e.conjunto === 'retirada') return horas ? `a retirada na loja será ${horas}` : 'não teremos retirada na loja';
  return horas ? `abriremos ${horas}` : 'estaremos fechados';
}

/**
 * O aviso ao cliente sobre um dia especial que vem aí (decisão 6: 3 dias antes): "Sexta, 25/12, estaremos fechados
 * (Natal)." ou "Quinta, 24/12, abriremos das 18:00 às 21:00 (Véspera de Natal)." O período: "De 12/01 a 14/01, estaremos
 * fechados (Reforma da cozinha)." `outro` = o da retirada na mesma data, quando a loja salvou um para cada: "Sexta, 25/12,
 * não teremos entrega e a retirada na loja será das 18:00 às 21:00 (Natal)."
 */
export function textoDoAviso(e: DiaEspecialDoHorario, outro: DiaEspecialDoHorario | null = null): string {
  const quando = e.dataFim && e.dataFim !== e.data ? `De ${diaCurto(e.data)} a ${diaCurto(e.dataFim)}` : diaPorExtenso(e.data);
  return `${quando}, ${[e, outro].filter((x) => !!x).map((x) => oQueMuda(x!)).join(' e ')} (${e.nome}).`;
}

const mesmoEfeito = (a: DiaEspecialDoHorario, b: DiaEspecialDoHorario) =>
  a.funcionamento === b.funcionamento && (a.funcionamento === 'fechada' || (a.abre === b.abre && a.fecha === b.fecha));

/**
 * O dia especial como o cliente o vê, a partir do da entrega e do da retirada da mesma data: um só para os dois (ou dois
 * iguais) vale para a loja toda; diferentes, o da entrega vai na frente e o da retirada junto; só um, o dele.
 */
function juntos(entrega: DiaEspecialDoHorario | null, retirada: DiaEspecialDoHorario | null): { e: DiaEspecialDoHorario; outro: DiaEspecialDoHorario | null } | null {
  if (entrega && retirada) {
    if (mesmoEfeito(entrega, retirada)) return { e: { ...entrega, conjunto: 'todos' }, outro: null };
    return { e: { ...entrega, conjunto: 'entrega' }, outro: { ...retirada, conjunto: 'retirada' } };
  }
  const e = entrega ?? retirada;
  return e ? { e, outro: null } : null;
}

/** O que a loja oferece: o dia especial da entrega numa loja que só entrega é o da loja toda. */
export type OQueALojaOferece = { entrega: boolean; retirada: boolean };
type DiaEspecialDeHoje = { nome: string; funcionamento: FuncionamentoEspecial; abre: string | null; fecha: string | null };

export type SituacaoDosDiasEspeciais = {
  /**
   * O dia especial de hoje e a que horário ele vale: a loja toda (`todos`), só a entrega ou só a retirada. `retirada` = o dela,
   * quando a loja salvou um para cada na mesma data.
   */
  hoje: (DiaEspecialDeHoje & { conjunto: ConjuntoEspecial; retirada?: DiaEspecialDeHoje }) | null;
  /** O aviso dos próximos `DIAS_DO_AVISO` dias (o primeiro com o aviso ligado), já com o texto. */
  aviso: { data: string; nome: string; texto: string } | null;
  /** Os próximos 30 dias, para o atendente e o "Para quando?". O "horário normal" não entra: não muda nada para o cliente. */
  proximos: DiaEspecialNaLista[];
  /**
   * O dia especial de ONTEM, só até o meio-dia (`MANHA_SEGUINTE`) e só quando houve um: à meia-noite ele saía de `hoje` e de
   * `proximos`, e às 00:50 da madrugada do Natal o atendente passava a responder pelo horário das sextas comuns.
   */
  ontem?: DiaEspecialNaLista[];
};
type DiaEspecialNaLista = {
  data: string;
  dataFim: string | null;
  nome: string;
  funcionamento: FuncionamentoEspecial;
  abre: string | null;
  fecha: string | null;
  conjunto: string;
};

/** O que o cardápio público e o atendente recebem dos dias especiais da loja. */
export function situacaoDosDiasEspeciais(
  especiais: readonly DiaEspecialDoHorario[],
  agora: Date = new Date(),
  oferece: OQueALojaOferece = { entrega: true, retirada: true },
): SituacaoDosDiasEspeciais {
  const { dia, hhmm } = agoraEmSaoPaulo(agora);
  // A loja de um jeito só (só entrega, ou só retirada): o dia especial desse jeito é o da loja toda ("Fechado hoje"), e o do
  // jeito que ela não oferece não muda nada para o cliente.
  const deUmSo = oferece.entrega !== oferece.retirada ? (oferece.entrega ? 'entrega' : 'retirada') : null;
  const valem = especiais
    .filter((e) => e.funcionamento !== 'normal' && (!deUmSo || e.conjunto === 'todos' || e.conjunto === deUmSo))
    .map((e) => (deUmSo ? { ...e, conjunto: 'todos' as const } : e));
  const daEntrega = especiaisDoTipo(valem, 'entrega');
  const daRetirada = especiaisDoTipo(valem, 'retirada');
  const campos = (e: DiaEspecialDoHorario): DiaEspecialDeHoje => ({ nome: e.nome, funcionamento: e.funcionamento, abre: e.abre, fecha: e.fecha });
  const hoje = juntos(especialDaData(daEntrega, dia), especialDaData(daRetirada, dia));
  const limite = somarDias(dia, DIAS_DO_AVISO);
  const comAviso = valem.filter((e) => e.avisoAntes !== false && e.data > dia && e.data <= limite);
  const primeiro = comAviso[0] ?? null;
  // Um para cada na mesma data (e período): um aviso só, com os dois.
  const doPar = (c: 'entrega' | 'retirada') =>
    comAviso.find((e) => e.data === primeiro!.data && e.dataFim === primeiro!.dataFim && (e.conjunto === 'todos' || e.conjunto === c)) ?? null;
  const aviso = primeiro ? juntos(doPar('entrega'), doPar('retirada')) : null;
  const ate30 = somarDias(dia, 30);
  const naLista = (e: DiaEspecialDoHorario): DiaEspecialNaLista => ({
    data: e.data,
    dataFim: e.dataFim,
    nome: e.nome,
    funcionamento: e.funcionamento,
    abre: e.abre,
    fecha: e.fecha,
    conjunto: e.conjunto,
  });
  const diaDeOntem = somarDias(dia, -1);
  // O período que ainda vale hoje já está em `proximos`: só o que terminou ontem.
  const ontem = hhmm < MANHA_SEGUINTE ? valem.filter((e) => (e.dataFim ?? e.data) === diaDeOntem).map(naLista) : [];
  return {
    hoje: hoje ? { ...campos(hoje.e), conjunto: hoje.e.conjunto, ...(hoje.outro ? { retirada: campos(hoje.outro) } : {}) } : null,
    aviso: aviso ? { data: aviso.e.data, nome: aviso.e.nome, texto: textoDoAviso(aviso.e, aviso.outro) } : null,
    proximos: valem
      .filter((e) => (e.dataFim ?? e.data) >= dia && e.data <= ate30)
      .map(naLista),
    ...(ontem.length ? { ontem } : {}),
  };
}

/**
 * O dia especial de HOJE para o atendente: a loja toda ("a loja não abre hoje") ou só um dos horários ("hoje não há entrega; a
 * retirada segue o horário dela") — sem isso, ele dizia "a loja não abre hoje" a quem ia retirar (ERR-1981).
 */
export function comoFicaHoje(h: NonNullable<SituacaoDosDiasEspeciais['hoje']>): string {
  const horas = (x: DiaEspecialDeHoje) => faixaDeHoras(String(x.abre), String(x.fecha));
  const de = (qual: 'entrega' | 'retirada', x: DiaEspecialDeHoje) => (x.funcionamento === 'fechada' ? `hoje não há ${qual}` : `a ${qual} hoje é ${horas(x)}`);
  if (h.conjunto === 'entrega') return `${de('entrega', h)}; ${h.retirada ? de('retirada', h.retirada) : 'a retirada segue o horário dela'}`;
  if (h.conjunto === 'retirada') return `${de('retirada', h)}; a entrega segue o horário dela`;
  return h.funcionamento === 'fechada' ? 'a loja não abre hoje' : `a loja abre ${horas(h)}`;
}

/** Uma linha do atendente: "sex 25/12 (Natal) — fechada" ou "qui 24/12 (Véspera de Natal) — das 18:00 às 21:00". */
export function linhaDoAtendente(e: DiaEspecialNaLista): string {
  const quando = e.dataFim && e.dataFim !== e.data ? `de ${diaPorExtenso(e.data)} a ${diaPorExtenso(e.dataFim)}` : diaPorExtenso(e.data);
  const como = e.funcionamento === 'fechada' ? 'fechada' : faixaDeHoras(String(e.abre), String(e.fecha));
  const so = e.conjunto === 'entrega' ? ' (só a entrega)' : e.conjunto === 'retirada' ? ' (só a retirada)' : '';
  return `${quando} (${e.nome}) — ${como}${so}`;
}

/** As horas da retirada quando o "outro horário" vale para os dois e cada um tem a sua (26/12/2026). */
export type HorasDaRetirada = { abre: string; fecha: string };

export type DiaEspecialConferido = {
  data: string;
  dataFim: string | null;
  nome: string;
  funcionamento: FuncionamentoEspecial;
  abre: string | null;
  fecha: string | null;
  conjunto: 'todos' | 'entrega' | 'retirada';
  avisoAntes: boolean;
  pausarCanais: boolean;
  feriadoChave: string | null;
  /** Só com `conjunto: 'todos'` e outro horário, e só quando é diferente do delivery (`abre`/`fecha` são as do delivery). */
  retirada?: HorasDaRetirada;
};

/**
 * O que um dia especial grava (26/12/2026, pedido do dono: "não dá para cadastrar uma hora para delivery e uma para retirada pela
 * caixa"): uma linha ou, quando cada um tem a sua hora, a do delivery e a da retirada na mesma data. Quem lê o horário já escolhe a
 * linha pelo tipo do pedido (`especiaisDoTipo`), aqui e no servidor da loja.
 */
export function linhasDoDia(v: DiaEspecialConferido): Omit<DiaEspecialConferido, 'retirada'>[] {
  const { retirada, ...dia } = v;
  if (!retirada) return [dia];
  return [
    { ...dia, conjunto: 'entrega' },
    { ...dia, conjunto: 'retirada', abre: retirada.abre, fecha: retirada.fecha },
  ];
}

/** As duas linhas são UM dia na tela: a mesma data (e período), o mesmo nome, outro horário nos dois, uma para cada. */
const saoOPar = (entrega: DiaEspecialDoHorario, retirada: DiaEspecialDoHorario) =>
  entrega.conjunto === 'entrega' && retirada.conjunto === 'retirada' && entrega.funcionamento === 'horario' && retirada.funcionamento === 'horario' &&
  entrega.data === retirada.data && (entrega.dataFim ?? null) === (retirada.dataFim ?? null) && entrega.nome === retirada.nome;

/** A lista da tela com o par junto: o dia do delivery vira o dia dos dois, com as horas da retirada em `retirada`. */
export function juntarOsPares<T extends DiaEspecialDoHorario>(itens: readonly T[]): (T & { retirada?: HorasDaRetirada })[] {
  const usadas = new Set<T>();
  const juntos = new Map<T, T>();
  for (const e of itens) {
    const r = itens.find((x) => !usadas.has(x) && saoOPar(e, x));
    if (!r) continue;
    usadas.add(r);
    juntos.set(e, r);
  }
  return itens
    .filter((e) => !usadas.has(e))
    .map((e) => {
      const r = juntos.get(e);
      return r ? { ...e, conjunto: 'todos' as const, retirada: { abre: String(r.abre), fecha: String(r.fecha) } } : e;
    });
}

const dataValida = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DATA.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/**
 * Confere o que a tela (ou o Mister) manda. Toda recusa diz o porquê. `hoje` = a data de hoje em São Paulo: dia especial no
 * passado não se cria (editar um passado também não).
 */
export function conferirDiaEspecial(dto: any, hoje: string): { ok: true; v: DiaEspecialConferido } | { ok: false; erro: string } {
  const nao = (erro: string) => ({ ok: false as const, erro });
  if (!dataValida(dto?.data)) return nao('Escolha o dia.');
  if (dto.data < hoje) return nao('Escolha hoje ou um dia à frente.');
  const fim = dto?.dataFim == null || dto.dataFim === '' ? null : dto.dataFim;
  if (fim != null && !dataValida(fim)) return nao('O "até" não é uma data válida.');
  if (fim != null && fim < dto.data) return nao('O "até" vem antes do dia: escolha uma data depois.');
  const dataFim = fim === dto.data ? null : fim;
  if (dataFim && somarDias(dto.data, PERIODO_MAXIMO) < dataFim) return nao(`O período pode ter até ${PERIODO_MAXIMO} dias.`);
  const nome = String(dto?.nome ?? '').replace(/\s+/g, ' ').trim();
  if (!nome) return nao('Escreva o nome que o cliente vê (ex.: Natal).');
  if (nome.length > LIMITE_DO_NOME) return nao(`O nome pode ter até ${LIMITE_DO_NOME} letras.`);
  const funcionamento = dto?.funcionamento;
  if (!(FUNCIONAMENTOS as readonly string[]).includes(funcionamento)) return nao('Escolha como a loja fica: fechada, outro horário ou horário normal.');
  let abre: string | null = null;
  let fecha: string | null = null;
  if (funcionamento === 'horario') {
    if (!HORA.test(String(dto?.abre ?? '')) || !HORA.test(String(dto?.fecha ?? ''))) return nao('Escolha a hora em que abre e a hora em que fecha.');
    if (dto.abre === dto.fecha) return nao('A hora de abrir e a de fechar são iguais.');
    abre = dto.abre;
    fecha = dto.fecha;
  }
  const conjunto = dto?.conjunto == null || dto.conjunto === '' ? 'todos' : dto.conjunto;
  if (!(CONJUNTOS as readonly string[]).includes(conjunto)) return nao('Escolha a que horário vale: os dois, a entrega ou a retirada.');
  // A hora própria da retirada: só no "outro horário" que vale para os dois. A que não veio é a do delivery (só "a retirada fecha às
  // 02:00" basta); as duas iguais às do delivery = um horário só.
  let retirada: HorasDaRetirada | null = null;
  const dita = (v: unknown) => v != null && v !== '';
  if (funcionamento === 'horario' && conjunto === 'todos' && (dita(dto?.abreRetirada) || dita(dto?.fechaRetirada))) {
    const r = { abre: dita(dto.abreRetirada) ? dto.abreRetirada : abre, fecha: dita(dto.fechaRetirada) ? dto.fechaRetirada : fecha };
    if (!HORA.test(String(r.abre)) || !HORA.test(String(r.fecha))) return nao('Escolha a hora em que a retirada abre e a hora em que ela fecha.');
    if (r.abre === r.fecha) return nao('A hora de abrir e a de fechar da retirada são iguais.');
    if (r.abre !== abre || r.fecha !== fecha) retirada = r;
  }
  // Liga/desliga (V15): ausente = o padrão da decisão 6 (o aviso ligado no dia fechado, desligado no de outro horário) e o
  // da decisão 5 (pausar ligado); presente, só true ou false.
  const bool = (v: unknown, padrao: boolean, campo: string): boolean | string => {
    if (v === undefined || v === null) return padrao;
    if (v === true || v === 'true') return true;
    if (v === false || v === 'false') return false;
    return `Informe "${campo}" (ligado ou desligado).`;
  };
  const avisoAntes = bool(dto?.avisoAntes, funcionamento === 'fechada', 'Avisar no cardápio');
  if (typeof avisoAntes === 'string') return nao(avisoAntes);
  const pausarCanais = bool(dto?.pausarCanais, funcionamento !== 'normal', 'Pausar o iFood e a 99');
  if (typeof pausarCanais === 'string') return nao(pausarCanais);
  const feriadoChave = typeof dto?.feriadoChave === 'string' && dto.feriadoChave.trim() ? dto.feriadoChave.trim().slice(0, 80) : null;
  return {
    ok: true,
    v: {
      data: dto.data, dataFim, nome, funcionamento, abre, fecha, conjunto,
      avisoAntes: funcionamento === 'normal' ? false : avisoAntes,
      pausarCanais: funcionamento === 'normal' ? false : pausarCanais,
      feriadoChave,
      ...(retirada ? { retirada } : {}),
    },
  };
}
