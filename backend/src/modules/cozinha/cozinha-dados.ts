import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { aberturasDoDia, type DiaEspecialDoHorario, especiaisDoTipo, especialDaData } from '../../common/horario-da-data';
import { comandasQueContam } from '../../common/vendas-que-contam';
import {
  costumeDoOleo,
  type DiasDiferentes,
  ehHora,
  ehTipoDeEquipamento,
  esfriamento,
  type LinhaDaMedida,
  type Medida,
  medidasQueValem,
  mesSeguinte,
  naOrdemDoTurno,
  type RelogioDaLoja,
  relogioDaLoja,
  TIPOS_DE_EQUIPAMENTO,
  type TipoDeEquipamento,
  type VersaoDaRotina,
} from './cozinha-contas';
import { ehDestino, type OQueFoiFeito } from './cozinha-textos';
import { emMs, type Executor, instante, linhas, listaPg, type LojaDaCozinha, ufDaLoja, UUID, versaoDe } from './cozinha.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A COZINHA LÊ DO BANCO, uma vez só para a lista, a gaveta, a planilha, o PDF, Tarefas e o KDS. Nenhuma conta aqui: as linhas viram
// os tipos de `cozinha-contas.ts`. Toda consulta leva a empresa e a loja, e roda igual na nuvem e no servidor da loja.

const DIA = 24 * 60 * 60_000;
/** As medidas que a lista e a gaveta leem: o mês inteiro, com folga dos dois lados. */
export const JANELA_DAS_MEDIDAS = 35 * DIA;

// ───────────────────────────────────────────── os ajustes da loja ─────────────────────────────

export interface AjustesDaCozinha {
  ligada: boolean;
  /** As horas de medir a geladeira e o freezer. */
  horasFrio: string[];
  /** De quanto em quanto tempo se mede a comida exposta. */
  expostoMinutos: number;
  /** Saiu da faixa: medir de novo em tantos minutos. */
  deNovoMinutos: number;
  /** A faixa da geladeira que a loja escolheu; nula = a da regra. */
  frioMax: number | null;
  guardarDias: number;
  /** Os produtos do cardápio que usam a fritadeira. */
  oleoProdutos: string[];
  /** O óleo no estoque; nulo = a troca não baixa nada. */
  oleoInsumoId: string | null;
  /** A loja serve por quilo, self-service ou bufê. */
  amostra: boolean;
  /** Avisar na hora de imprimir a etiqueta quando o prazo passa do máximo do estado (nunca trava a impressão). */
  avisarEtiqueta: boolean;
  /** O que o pacote da entrega contém e as frases do consumo imediato e do lacre. */
  frasePacote: boolean;
  /** A impressora da etiqueta do pacote; nula = o bloco sai na via do pedido. */
  pacoteImpressoraId: string | null;
  mudadoPor: string | null;
  mudadoEm: number | null;
  /** A versão vista; '0' = a loja ainda não salvou nada. */
  versao: string;
}

export const AJUSTES_DE_FABRICA: AjustesDaCozinha = {
  ligada: false,
  horasFrio: ['10:00', '17:00'],
  expostoMinutos: 120,
  deNovoMinutos: 30,
  frioMax: null,
  guardarDias: 180,
  oleoProdutos: [],
  oleoInsumoId: null,
  amostra: false,
  avisarEtiqueta: true,
  frasePacote: false,
  pacoteImpressoraId: null,
  mudadoPor: null,
  mudadoEm: null,
  versao: '0',
};

const horasDe = (v: unknown): string[] => (Array.isArray(v) ? naOrdemDoTurno([...new Set(v.filter(ehHora))]) : []);
const numeroOuNulo = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Os ajustes da loja; sem linha, os de fábrica (desligada). `travar` segura a linha até o fim da transação. */
export async function lerAjustes(ex: Executor, tenantId: string, lojaId: string, travar = false): Promise<AjustesDaCozinha> {
  const [l] = linhas(
    await ex.execute(sql`
      select c.ligada, c.horas_frio as "horasFrio", c.exposto_minutos as "expostoMinutos", c.de_novo_minutos as "deNovoMinutos",
             c.frio_max::float8 as "frioMax", c.guardar_dias as "guardarDias", c.oleo_produtos as "oleoProdutos",
             c.oleo_insumo_id::text as "oleoInsumoId", c.amostra, c.avisar_etiqueta as "avisarEtiqueta", c.frase_pacote as "frasePacote",
             c.pacote_impressora_id::text as "pacoteImpressoraId", c.mudado_por_nome as "mudadoPor", ${emMs(sql`c.updated_at`)} as "mudadoEm",
             ${versaoDe(sql`c.updated_at`)} as versao
        from cozinha_config c where c.tenant_id = ${tenantId}::uuid and c.unidade_id = ${lojaId}::uuid ${travar ? sql`for update` : sql``}`),
  );
  if (!l) return { ...AJUSTES_DE_FABRICA };
  return {
    ligada: l.ligada === true,
    horasFrio: horasDe(l.horasFrio),
    expostoMinutos: Number(l.expostoMinutos),
    deNovoMinutos: Number(l.deNovoMinutos),
    frioMax: numeroOuNulo(l.frioMax),
    guardarDias: Number(l.guardarDias),
    oleoProdutos: Array.isArray(l.oleoProdutos) ? l.oleoProdutos.filter((x: unknown) => typeof x === 'string' && UUID.test(x)) : [],
    oleoInsumoId: l.oleoInsumoId ?? null,
    amostra: l.amostra === true,
    avisarEtiqueta: l.avisarEtiqueta !== false,
    frasePacote: l.frasePacote === true,
    pacoteImpressoraId: l.pacoteImpressoraId ?? null,
    mudadoPor: l.mudadoPor ?? null,
    mudadoEm: Number(l.mudadoEm),
    versao: String(l.versao),
  };
}

// ───────────────────────────────────────────── os equipamentos e a rotina deles ───────────────────────

export interface Aparelho {
  id: string;
  nome: string;
  tipo: TipoDeEquipamento;
  emUso: boolean;
  versao: string;
}

/**
 * Os equipamentos da loja que a cozinha mede. Vêm também os que saíram de uso e os excluídos (`emUso` falso): a planilha de um mês
 * mostra o que se media naquele mês. O cadastro guarda outros tipos (os da Manutenção), que não passam por aqui.
 */
export async function lerAparelhos(ex: Executor, tenantId: string, lojaId: string): Promise<Aparelho[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select a.id::text as id, a.nome, a.tipo, (a.em_uso and a.deleted_at is null) as "emUso", ${versaoDe(sql`a.updated_at`)} as versao
        from aparelho a
       where a.tenant_id = ${tenantId}::uuid and a.unidade_id = ${lojaId}::uuid and a.tipo = any(${listaPg(TIPOS_DE_EQUIPAMENTO)}::text[])
       order by lower(a.nome) collate "C", a.id`),
  );
  return lidos.filter((l) => ehTipoDeEquipamento(l.tipo)).map((l) => ({ id: String(l.id), nome: String(l.nome), tipo: l.tipo, emUso: l.emUso === true, versao: String(l.versao) }));
}

/** O que a loja escolheu para um equipamento; nulo em cada campo = o da loja (ou o da regra). */
export interface ProprioDoEquipamento {
  horasProprias: string[] | null;
  limiteProprio: number | null;
  /** O começo e o fim do serviço, na comida exposta. */
  servicoDe: string | null;
  servicoAte: string | null;
}
export interface RotinaGravada extends VersaoDaRotina, ProprioDoEquipamento {
  aparelhoId: string;
}

const daRotina = (l: any): RotinaGravada => ({
  id: String(l.id),
  aparelhoId: String(l.aparelhoId),
  desde: Number(l.desde),
  horas: horasDe(l.horas),
  limite: numeroOuNulo(l.limite),
  folgas: Array.isArray(l.folgas) ? l.folgas.map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6) : [],
  horasProprias: Array.isArray(l.horasProprias) ? horasDe(l.horasProprias) : null,
  limiteProprio: numeroOuNulo(l.limiteProprio),
  servicoDe: ehHora(l.servicoDe) ? l.servicoDe : null,
  servicoAte: ehHora(l.servicoAte) ? l.servicoAte : null,
});

/**
 * As versões da rotina que valeram de `de` em diante: as que começaram depois e a que já valia em cada equipamento. O empate (as duas
 * pontas gravando no mesmo instante) segue a ordem do id, como em `versoesEmOrdem`.
 */
export async function lerRotinas(ex: Executor, tenantId: string, lojaId: string, de: number): Promise<RotinaGravada[]> {
  return linhas(
    await ex.execute(sql`
      select r.id::text as id, r.aparelho_id::text as "aparelhoId", ${emMs(sql`r.desde`)} as desde, r.horas, r.limite::float8 as limite, r.folgas,
             r.horas_proprias as "horasProprias", r.limite_proprio::float8 as "limiteProprio", r.servico_de as "servicoDe", r.servico_ate as "servicoAte"
        from cozinha_rotina r
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${lojaId}::uuid
         and (r.desde >= ${instante(de)}
              or r.id in (select distinct on (v.aparelho_id) v.id from cozinha_rotina v
                           where v.tenant_id = ${tenantId}::uuid and v.unidade_id = ${lojaId}::uuid and v.desde < ${instante(de)}
                           order by v.aparelho_id, v.desde desc, v.id desc))
       order by r.desde, r.id`),
  ).map(daRotina);
}

/** A última versão de cada equipamento da loja: a que vale, com as escolhas próprias dele. */
export async function lerUltimasRotinas(ex: Executor, tenantId: string, lojaId: string): Promise<Map<string, RotinaGravada>> {
  const lidas = linhas(
    await ex.execute(sql`
      select distinct on (r.aparelho_id) r.id::text as id, r.aparelho_id::text as "aparelhoId", ${emMs(sql`r.desde`)} as desde, r.horas, r.limite::float8 as limite,
             r.folgas, r.horas_proprias as "horasProprias", r.limite_proprio::float8 as "limiteProprio", r.servico_de as "servicoDe", r.servico_ate as "servicoAte"
        from cozinha_rotina r
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${lojaId}::uuid
       order by r.aparelho_id, r.desde desc, r.id desc`),
  ).map(daRotina);
  return new Map(lidas.map((r) => [r.aparelhoId, r]));
}

// ───────────────────────────────────────────── as medidas ───────────────────────────────

export interface MedidaGravada extends LinhaDaMedida {
  aparelhoId: string | null;
  esfriamentoId: string | null;
}

const COLUNAS_DA_MEDIDA = sql`m.id::text as id, m.aparelho_id::text as "aparelhoId", m.esfriamento_id::text as "esfriamentoId", ${emMs(sql`m.medido_em`)} as em,
  ${emMs(sql`m.created_at`)} as "gravadaEm", m.valor::float8 as valor, m.lido::float8 as lido, m.limite::float8 as limite, m.limite_exclui as "limiteExclui",
  m.fora, m.por::text as "quemId", m.por_nome as quem, m.origem, m.foto_ref as foto, m.corrige_id::text as "corrigeId", m.motivo,
  m.hora_do_aparelho as "horaDoAparelho"`;

const daMedida = (l: any): MedidaGravada => ({
  id: String(l.id),
  aparelhoId: l.aparelhoId ?? null,
  esfriamentoId: l.esfriamentoId ?? null,
  em: Number(l.em),
  gravadaEm: Number(l.gravadaEm),
  valor: Number(l.valor),
  lido: numeroOuNulo(l.lido),
  limite: l.limite === null || l.limite === undefined ? null : { valor: Number(l.limite), exclui: l.limiteExclui === true },
  fora: l.fora === true,
  quemId: l.quemId ?? null,
  quem: l.quem ?? null,
  origem: l.origem ?? null,
  foto: l.foto ?? null,
  corrigeId: l.corrigeId ?? null,
  motivo: l.motivo ?? null,
  horaDoAparelho: l.horaDoAparelho === true,
});

/** As medidas dos equipamentos da loja, de `de` (inclusive) a `ate` (exclusive), as corrigidas também. */
export async function lerMedidas(ex: Executor, tenantId: string, lojaId: string, de: number, ate: number): Promise<MedidaGravada[]> {
  return linhas(
    await ex.execute(sql`
      select ${COLUNAS_DA_MEDIDA} from cozinha_medida m
       where m.tenant_id = ${tenantId}::uuid and m.unidade_id = ${lojaId}::uuid and m.aparelho_id is not null
         and m.medido_em >= ${instante(de)} and m.medido_em < ${instante(ate)}
       order by m.medido_em, m.created_at, m.id`),
  ).map(daMedida);
}

/** A última medida de cada equipamento antes de `de`: o que saiu da faixa e ninguém mediu mais continua fora. */
export async function lerUltimasAntesDe(ex: Executor, tenantId: string, lojaId: string, aparelhos: readonly string[], de: number): Promise<MedidaGravada[]> {
  if (!aparelhos.length) return [];
  return linhas(
    await ex.execute(sql`
      select u.* from unnest(${listaPg(aparelhos)}::uuid[]) as a(id)
       cross join lateral (
         select ${COLUNAS_DA_MEDIDA} from cozinha_medida m
          where m.aparelho_id = a.id and m.tenant_id = ${tenantId}::uuid and m.unidade_id = ${lojaId}::uuid and m.medido_em < ${instante(de)}
          order by m.medido_em desc, m.created_at desc, m.id desc limit 1) u`),
  ).map(daMedida);
}

/** Uma medida da empresa pelo id; `travar` segura a linha até o fim da transação. */
export async function lerMedida(ex: Executor, tenantId: string, id: string, travar = false): Promise<(MedidaGravada & { lojaId: string }) | null> {
  const [l] = linhas(
    await ex.execute(sql`
      select ${COLUNAS_DA_MEDIDA}, m.unidade_id::text as "lojaId" from cozinha_medida m
       where m.id = ${id}::uuid and m.tenant_id = ${tenantId}::uuid ${travar ? sql`for update` : sql``}`),
  );
  return l ? { ...daMedida(l), lojaId: String(l.lojaId) } : null;
}

/** O que a pessoa decidiu da comida (ou anotou) numa vez fora da faixa. */
export interface DecisaoGravada extends OQueFoiFeito {
  id: string;
  aparelhoId: string | null;
  esfriamentoId: string | null;
  medidaId: string | null;
  quemId: string | null;
}

export async function lerDecisoes(ex: Executor, tenantId: string, lojaId: string, de: number, filtro: SQL = sql``): Promise<DecisaoGravada[]> {
  return linhas(
    await ex.execute(sql`
      select d.id::text as id, d.aparelho_id::text as "aparelhoId", d.esfriamento_id::text as "esfriamentoId", d.medida_id::text as "medidaId",
             d.destino, d.nota, d.por::text as "quemId", d.por_nome as quem, ${emMs(sql`d.em`)} as em
        from cozinha_decisao d
       where d.tenant_id = ${tenantId}::uuid and d.unidade_id = ${lojaId}::uuid and d.em >= ${instante(de)} ${filtro}
       order by d.em, d.created_at, d.id`),
  ).map((l) => ({
    id: String(l.id),
    aparelhoId: l.aparelhoId ?? null,
    esfriamentoId: l.esfriamentoId ?? null,
    medidaId: l.medidaId ?? null,
    destino: ehDestino(l.destino) ? l.destino : null,
    nota: l.nota ?? null,
    quemId: l.quemId ?? null,
    quem: l.quem ?? null,
    em: Number(l.em),
  }));
}

/**
 * Desde quando há um pedido de manutenção aberto para este equipamento (o mais antigo), ou nulo. O que liga um ao outro é o aparelho (mig 627);
 * no pedido que não diz qual é, o nome. A loja é a mesma da lista de Tarefas › Manutenção: na empresa de uma loja só, o pedido
 * aberto pela lista nasce sem ela.
 */
export async function lerPedidoAberto(ex: Executor, tenantId: string, lojaId: string, e: { id: string; nome: string }): Promise<number | null> {
  const [l] = linhas(
    await ex.execute(sql`
      select ${emMs(sql`p.created_at`)} as desde
        from pedido_manutencao p
       where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.status not in ('concluido', 'cancelado')
         and (p.aparelho_id = ${e.id}::uuid
              or (p.aparelho_id is null and lower(btrim(p.equipamento_ref)) = lower(btrim(${e.nome}::text))))
         and (p.unidade_id = ${lojaId}::uuid
              or (p.unidade_id is null
                  and not exists (select 1 from unidade u where u.tenant_id = ${tenantId}::uuid and u.id <> ${lojaId}::uuid and u.deleted_at is null)))
       order by p.created_at, p.id
       limit 1`),
  );
  return l ? Number(l.desde) : null;
}

// ───────────────────────────────────────────── quando a loja abre ─────────────────────────────

/** O horário da semana no cadastro da loja: o da entrega e o da retirada (que só é outro com "horário único" desligado). */
export interface SemanaDaLoja {
  entrega: any[];
  retirada: any[];
}

export async function lerSemana(ex: Executor, tenantId: string, lojaId: string): Promise<SemanaDaLoja> {
  const [c] = linhas(
    await ex.execute(sql`
      select horarios, horarios_retirada as retirada, horario_unico as unico from cardapio_config
       where tenant_id = ${tenantId}::uuid and (unidade_id = ${lojaId}::uuid or unidade_id is null)
       order by (unidade_id is null), updated_at desc, id limit 1`),
  );
  const entrega = Array.isArray(c?.horarios) ? c.horarios : [];
  return { entrega, retirada: c?.unico === false && Array.isArray(c.retirada) ? c.retirada : entrega };
}

const TIPOS_DO_HORARIO = ['entrega', 'retirada'] as const;
const abreNoDia = (semana: SemanaDaLoja, especiais: readonly DiaEspecialDoHorario[], dia: string): boolean =>
  TIPOS_DO_HORARIO.some((t) => {
    const a = aberturasDoDia(semana[t], especiaisDoTipo(especiais, t), dia);
    return a === 'dia_inteiro' || a.length > 0;
  });

/** Os dias da semana em que a loja não abre, nem para entregar nem para receber (0 = domingo). Sem horário cadastrado: nenhum. */
export function folgasDaSemana(semana: SemanaDaLoja): number[] {
  // 03/01/2027 é um domingo: a semana de referência para perguntar cada dia.
  return [0, 1, 2, 3, 4, 5, 6].filter((d) => !abreNoDia(semana, [], somarDias('2027-01-03', d)));
}

/**
 * Os dias que fogem da semana (feriado, férias coletivas, a folga em que a loja abriu), pelos Dias especiais do cadastro. Um dia só
 * conta como estava ANTES de acabar: o dia especial criado depois não apaga um branco, e o excluído depois não cria um.
 */
export async function lerDias(ex: Executor, tenantId: string, lojaId: string, de: string, ate: string, relogio: RelogioDaLoja, semana: SemanaDaLoja): Promise<DiasDiferentes> {
  const lidos = linhas(
    await ex.execute(sql`
      select to_char(h.data, 'YYYY-MM-DD') as data, to_char(h.data_fim, 'YYYY-MM-DD') as "dataFim", h.funcionamento, h.abre, h.fecha, h.conjunto,
             ${emMs(sql`h.created_at`)} as criado, ${emMs(sql`h.deleted_at`)} as excluido
        from horario_especial h
       where h.tenant_id = ${tenantId}::uuid and (h.unidade_id = ${lojaId}::uuid or h.unidade_id is null)
         and h.data <= ${ate}::date and coalesce(h.data_fim, h.data) >= ${de}::date
       order by h.data, h.updated_at desc, h.id desc`),
  );
  const dias = new Map<string, 'fechada' | 'aberta'>();
  if (!lidos.length) return dias;
  for (let dia = de; dia <= ate; dia = somarDias(dia, 1)) {
    const tocam = lidos.filter((e) => e.data <= dia && (e.dataFim ?? e.data) >= dia);
    if (!tocam.length) continue;
    const fim = relogio.instante(somarDias(dia, 1), '00:00');
    const valiam = tocam.filter((e) => Number(e.criado) < fim && (e.excluido === null || Number(e.excluido) >= fim)).map((e) => ({ ...e, nome: '' }) as DiaEspecialDoHorario);
    const mudou = TIPOS_DO_HORARIO.some((t) => (especialDaData(especiaisDoTipo(valiam, t), dia)?.funcionamento ?? 'normal') !== 'normal');
    if (mudou) dias.set(dia, abreNoDia(semana, valiam, dia) ? 'aberta' : 'fechada');
  }
  return dias;
}

// ───────────────────────────────────────────── o que está na cozinha agora ─────────────────────────

/** A comida que está esfriando (ou já esfriou), com as medidas e o que se decidiu dela. */
export interface Esfriamento {
  id: string;
  nome: string;
  saiuEm: number;
  /** A quanto tem de chegar (°C) e em quantos minutos: os da regra no dia em que começou. */
  alvo: number;
  minutos: number;
  porId: string | null;
  por: string | null;
  medidas: Medida[];
  decisoes: DecisaoGravada[];
}

/** Os esfriamentos que começaram de `de` (inclusive) a `ate` (exclusive). O cancelado foi anotado por engano: não vem. */
export async function lerEsfriamentos(ex: Executor, tenantId: string, lojaId: string, de: number, ate: number, soEste: string | null = null): Promise<Esfriamento[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select e.id::text as id, e.nome, ${emMs(sql`e.saiu_em`)} as "saiuEm", e.alvo::float8 as alvo, e.minutos, e.por::text as "porId", e.por_nome as por
        from cozinha_esfriamento e
       where e.tenant_id = ${tenantId}::uuid and e.unidade_id = ${lojaId}::uuid and e.cancelado_em is null
         and e.saiu_em >= ${instante(de)} and e.saiu_em < ${instante(ate)} ${soEste ? sql`and e.id = ${soEste}::uuid` : sql``}
       order by e.saiu_em, e.id`),
  );
  if (!lidos.length) return [];
  const ids = listaPg(lidos.map((l) => String(l.id)));
  const medidas = linhas(
    await ex.execute(sql`
      select ${COLUNAS_DA_MEDIDA} from cozinha_medida m
       where m.esfriamento_id = any(${ids}::uuid[]) and m.tenant_id = ${tenantId}::uuid and m.unidade_id = ${lojaId}::uuid
       order by m.medido_em, m.created_at, m.id`),
  ).map(daMedida);
  const decisoes = await lerDecisoes(ex, tenantId, lojaId, de, sql`and d.esfriamento_id = any(${ids}::uuid[])`);
  return lidos.map((l) => ({
    id: String(l.id),
    nome: String(l.nome),
    saiuEm: Number(l.saiuEm),
    alvo: Number(l.alvo),
    minutos: Number(l.minutos),
    porId: l.porId ?? null,
    por: l.por ?? null,
    medidas: medidasQueValem(medidas.filter((m) => m.esfriamentoId === l.id)),
    decisoes: decisoes.filter((d) => d.esfriamentoId === l.id),
  }));
}

/** Quem não decidiu na hora decide depois: a comida que passou do tempo espera por até 7 dias (a loja que fecha amanhã também a vê). */
const ESPERA_A_DECISAO = 7 * DIA;

/** Continua na lista até chegar ao alvo a tempo, ou até alguém dizer o que fez com a comida. */
export const esfriamentoAberto = (x: Pick<Esfriamento, 'saiuEm' | 'minutos' | 'alvo' | 'medidas' | 'decisoes'>, agora: number): boolean =>
  !x.decisoes.some((d) => d.destino) && esfriamento(x.saiuEm, x.minutos, x.alvo, x.medidas, agora).situacao !== 'chegou';

/** Os de até 7 dias, os que já se resolveram também: o KDS procura neles quem respondeu ao aviso. */
export const lerEsfriamentosRecentes = (ex: Executor, tenantId: string, lojaId: string, agora: number): Promise<Esfriamento[]> =>
  lerEsfriamentos(ex, tenantId, lojaId, agora - ESPERA_A_DECISAO, agora + 1);

/** O que está esfriando e o que passou do tempo sem decisão: a mesma lista na aba, em Tarefas, na faixa do alto e no KDS. */
export const lerEsfriamentosAbertos = async (ex: Executor, tenantId: string, lojaId: string, agora: number): Promise<Esfriamento[]> =>
  (await lerEsfriamentosRecentes(ex, tenantId, lojaId, agora)).filter((x) => esfriamentoAberto(x, agora));

/** Alguém que pode dizer "fui eu" numa tela que é de todos. */
export interface PessoaDaEquipe {
  id: string;
  nome: string;
  /** Está na escala do dia. */
  noTurno: boolean;
}

/** A equipe da loja e quem é da empresa inteira, só o id e o nome: quem está na escala do dia vem primeiro. */
export async function lerEquipe(ex: Executor, tenantId: string, lojaId: string, dia: string): Promise<PessoaDaEquipe[]> {
  return linhas(
    await ex.execute(sql`
      select c.id::text as id, c.nome,
             exists (select 1 from escala_alocacao e
                      where e.unidade_id = ${lojaId}::uuid and e.data = ${dia}::date and e.tenant_id = c.tenant_id and e.colaborador_id = c.id
                        and e.status = 'ativa' and e.deleted_at is null and e.presenca not like 'falta%') as "noTurno"
        from colaborador c
       where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status = 'ativo' and (c.unidade_id = ${lojaId}::uuid or c.unidade_id is null)
       order by 3 desc, lower(c.nome) collate "C", c.id
       limit 300`),
  ).map((l) => ({ id: String(l.id), nome: String(l.nome ?? ''), noTurno: l.noTurno === true }));
}

export interface InsumoDoOleo {
  id: string;
  nome: string;
  unidade: string;
}

/** O insumo escolhido, se ainda está no estoque da loja (ou é do cadastro da rede). */
export async function lerInsumo(ex: Executor, tenantId: string, lojaId: string, insumoId: string | null): Promise<InsumoDoOleo | null> {
  if (!insumoId) return null;
  const [l] = linhas(
    await ex.execute(sql`
      select i.id::text as id, i.nome, i.unidade_medida as unidade from item_estoque i
       where i.id = ${insumoId}::uuid and i.tenant_id = ${tenantId}::uuid and i.deleted_at is null
         and (i.unidade_id = ${lojaId}::uuid or i.unidade_id is null)`),
  );
  return l ? { id: String(l.id), nome: String(l.nome), unidade: String(l.unidade ?? 'un') } : null;
}

/** Quantas porções fritas saíram de `de` a `ate`: os produtos que a loja marcou, nas vendas que contam. */
export async function lerPorcoesFritas(ex: Executor, tenantId: string, lojaId: string, produtos: readonly string[], de: number, ate: number): Promise<number> {
  if (!produtos.length || ate <= de) return 0;
  const vendas = comandasQueContam({
    tenantId,
    unidade: lojaId,
    periodo: (coluna) => sql`${sql.raw(coluna)} >= ${instante(de)} and ${sql.raw(coluna)} < ${instante(ate)}`,
  });
  const [l] = linhas(
    await ex.execute(sql`
      select coalesce(sum(ci.quantidade), 0)::float8 as n
        from (${vendas}) x
        join comanda_item ci on ci.comanda_id = x.comanda_id and ci.tenant_id = ${tenantId}::uuid
       where ci.produto_id = any(${listaPg(produtos)}::uuid[])`),
  );
  return Math.round(Number(l?.n ?? 0));
}

/** O óleo da fritadeira. */
export interface OleoDaLoja {
  /** Quando foi a última troca anotada. */
  trocadoEm: number | null;
  /** Quantas porções fritas desde ela; nula sem troca anotada ou sem produto marcado. */
  porcoes: number | null;
  /** De quantas em quantas porções a loja costuma trocar; nulo = ainda não dá para saber. */
  costume: number | null;
  /** A troca baixa este insumo do estoque; nulo = não baixa nada. */
  insumo: InsumoDoOleo | null;
}

/** Nulo = a loja não marcou produto que usa a fritadeira e nunca anotou uma troca: o óleo não aparece. */
export async function lerOleo(ex: Executor, tenantId: string, lojaId: string, ajustes: Pick<AjustesDaCozinha, 'oleoProdutos' | 'oleoInsumoId'>, agora: number): Promise<OleoDaLoja | null> {
  const trocas = linhas(
    await ex.execute(sql`
      select ${emMs(sql`o.em`)} as em, o.porcoes::float8 as porcoes from cozinha_oleo o
       where o.tenant_id = ${tenantId}::uuid and o.unidade_id = ${lojaId}::uuid and o.tipo = 'trocou' and o.em <= ${instante(agora)}
       order by o.em desc, o.id desc limit 6`),
  );
  if (!ajustes.oleoProdutos.length && !trocas.length) return null;
  const trocadoEm = trocas.length ? Number(trocas[0].em) : null;
  return {
    trocadoEm,
    porcoes: trocadoEm !== null && ajustes.oleoProdutos.length ? await lerPorcoesFritas(ex, tenantId, lojaId, ajustes.oleoProdutos, trocadoEm, agora + 1) : null,
    costume: costumeDoOleo(trocas.flatMap((t) => (t.porcoes === null || t.porcoes === undefined ? [] : [Number(t.porcoes)])).reverse()),
    insumo: await lerInsumo(ex, tenantId, lojaId, ajustes.oleoInsumoId),
  };
}

/** O que se anotou do óleo de `de` a `ate`, para a planilha do mês. */
export async function lerOleoDoPeriodo(ex: Executor, tenantId: string, lojaId: string, de: number, ate: number): Promise<{ id: string; tipo: string; em: number; porcoes: number | null; por: string | null }[]> {
  return linhas(
    await ex.execute(sql`
      select o.id::text as id, o.tipo, ${emMs(sql`o.em`)} as em, o.porcoes::float8 as porcoes, o.por_nome as por from cozinha_oleo o
       where o.tenant_id = ${tenantId}::uuid and o.unidade_id = ${lojaId}::uuid and o.em >= ${instante(de)} and o.em < ${instante(ate)}
       order by o.em desc, o.id desc`),
  ).map((l) => ({ id: String(l.id), tipo: String(l.tipo), em: Number(l.em), porcoes: numeroOuNulo(l.porcoes), por: l.por ?? null }));
}

/** A amostra do almoço por quilo. */
export interface Amostra {
  id: string;
  colhidaEm: number;
  guardarAte: number;
  gramas: number;
  pratos: string[];
  por: string | null;
  descartadaEm: number | null;
  descartadaPor: string | null;
}

export async function lerAmostras(ex: Executor, tenantId: string, lojaId: string, filtro: SQL): Promise<Amostra[]> {
  return linhas(
    await ex.execute(sql`
      select a.id::text as id, ${emMs(sql`a.colhida_em`)} as "colhidaEm", ${emMs(sql`a.guardar_ate`)} as "guardarAte", a.gramas, a.pratos, a.por_nome as por,
             ${emMs(sql`a.descartada_em`)} as "descartadaEm", a.descartada_por_nome as "descartadaPor"
        from cozinha_amostra a
       where a.tenant_id = ${tenantId}::uuid and a.unidade_id = ${lojaId}::uuid ${filtro}
       order by a.colhida_em desc, a.id desc`),
  ).map((l) => ({
    id: String(l.id),
    colhidaEm: Number(l.colhidaEm),
    guardarAte: Number(l.guardarAte),
    gramas: Number(l.gramas),
    pratos: Array.isArray(l.pratos) ? l.pratos.map(String) : [],
    por: l.por ?? null,
    descartadaEm: numeroOuNulo(l.descartadaEm),
    descartadaPor: l.descartadaPor ?? null,
  }));
}

/** As que ainda estão guardadas. As de mais de 35 dias que ninguém anotou ficam só na planilha do mês delas. */
export const lerAmostrasGuardadas = (ex: Executor, tenantId: string, lojaId: string, agora: number): Promise<Amostra[]> =>
  lerAmostras(ex, tenantId, lojaId, sql`and a.descartada_em is null and a.colhida_em >= ${instante(agora - JANELA_DAS_MEDIDAS)}`);

/** Cinco anos e o mês de agora: o prazo mais comprido que a loja escolhe para guardar. */
const MESES_NA_LISTA = 61;
/** Os meses que têm planilha: do primeiro em que havia hora de medir (ou medida) ao de agora, o mais novo primeiro. */
export async function lerMeses(ex: Executor, tenantId: string, lojaId: string, relogio: RelogioDaLoja, agora: number): Promise<string[]> {
  const [l] = linhas(
    await ex.execute(sql`
      select ${emMs(sql`least(
               (select min(r.desde) from cozinha_rotina r where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${lojaId}::uuid and r.horas <> '[]'::jsonb),
               (select min(m.medido_em) from cozinha_medida m where m.tenant_id = ${tenantId}::uuid and m.unidade_id = ${lojaId}::uuid))`)} as de`),
  );
  if (l?.de === null || l?.de === undefined) return [];
  const ultimo = relogio.dia(agora).slice(0, 7);
  const meses: string[] = [];
  for (let mes = relogio.dia(Number(l.de)).slice(0, 7); mes <= ultimo; mes = mesSeguinte(mes)) meses.push(mes);
  return meses.reverse().slice(0, MESES_NA_LISTA);
}

// ───────────────────────────────────────────── a loja inteira, de uma vez ─────────────────────────

export interface EquipamentoDaLoja extends Aparelho {
  /** As versões da rotina, em ordem. */
  versoes: RotinaGravada[];
  /** A que vale agora (e as escolhas próprias do equipamento). */
  rotina: RotinaGravada | null;
  /** As medidas que valem, em ordem. */
  medidas: Medida[];
}

/** Tudo o que as contas precisam para dizer como a cozinha está. */
export interface RetratoDaCozinha {
  loja: LojaDaCozinha;
  uf: string | null;
  relogio: RelogioDaLoja;
  agora: number;
  hoje: string;
  ajustes: AjustesDaCozinha;
  semana: SemanaDaLoja;
  dias: DiasDiferentes;
  /** De quando a quando as medidas foram lidas. */
  de: number;
  ate: number;
  equipamentos: EquipamentoDaLoja[];
}

/**
 * A cozinha de uma loja. Sem `janela`: os últimos 35 dias e a última medida de cada equipamento que não foi medido neles. Com ela (a
 * planilha de um mês): só as medidas dali. `comAsUltimas`: numa janela que acaba agora (a dos avisos), as últimas de antes também.
 */
export async function lerRetrato(
  ex: Executor,
  tenantId: string,
  loja: LojaDaCozinha,
  agora: number,
  janela?: { de: number; ate: number; comAsUltimas?: boolean },
): Promise<RetratoDaCozinha> {
  const relogio = relogioDaLoja(loja.fuso);
  const { de, ate } = janela ?? { de: agora - JANELA_DAS_MEDIDAS, ate: agora + 1 };
  const uf = await ufDaLoja(ex, tenantId, loja.id);
  const ajustes = await lerAjustes(ex, tenantId, loja.id);
  const aparelhos = await lerAparelhos(ex, tenantId, loja.id);
  const semana = await lerSemana(ex, tenantId, loja.id);
  const base = { loja, uf, relogio, agora, hoje: relogio.dia(agora), ajustes, semana, de, ate };
  if (!aparelhos.length) return { ...base, dias: new Map(), equipamentos: [] };
  const rotinas = await lerRotinas(ex, tenantId, loja.id, de);
  // Três semanas à frente: é até onde se procura a próxima hora de medir.
  const dias = await lerDias(ex, tenantId, loja.id, somarDias(relogio.dia(de), -1), somarDias(relogio.dia(Math.max(ate, agora)), 22), relogio, semana);
  const medidas = await lerMedidas(ex, tenantId, loja.id, de, ate);
  if (!janela || janela.comAsUltimas) {
    const comMedida = new Set(medidas.map((m) => m.aparelhoId));
    medidas.unshift(...(await lerUltimasAntesDe(ex, tenantId, loja.id, aparelhos.filter((a) => a.emUso && !comMedida.has(a.id)).map((a) => a.id), de)));
  }
  return {
    ...base,
    dias,
    equipamentos: aparelhos.map((a) => {
      const versoes = rotinas.filter((r) => r.aparelhoId === a.id);
      return { ...a, versoes, rotina: versoes[versoes.length - 1] ?? null, medidas: medidasQueValem(medidas.filter((m) => m.aparelhoId === a.id)) };
    }),
  };
}
