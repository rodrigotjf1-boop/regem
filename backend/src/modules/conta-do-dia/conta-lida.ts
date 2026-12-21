import { sql } from 'drizzle-orm';
import type { BatidaLocal, Falta, TurnoConvocado } from '../../common/horas-das-batidas';
import { PERCENTUAL_DO_VALE_DA_LEI } from '../../common/vale-transporte';
import type { FonteDaConta, MotivoDaEspera, NumerosDaConta, SituacaoDaConta, TipoDaConta } from './textos-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONTA COMO O BANCO GUARDA (frente 3 da contratação, fase 8; mig 591), numa leitura só para a gaveta, a prévia, o pagamento,
// a rotina e a página da pessoa (V74). O `id` das rotas é o da CONVOCAÇÃO (no máximo uma conta por convocação). Leva a empresa em
// toda consulta; a loja quem confere é quem chama. A chave Pix não vem aqui: só o pagamento a lê.

export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O instante como texto ISO, sem depender do fuso da sessão (o `db.execute` devolve o timestamptz em texto — ERR-524). */
export const iso = (col: string) => sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);
export const dataDe = (v: unknown): Date | null => (v ? new Date(String(v)) : null);
const numero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const texto = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

export interface ContaLida {
  /** O id da conta; nulo = a convocação ainda não tem conta (o turno por vir). */
  id: string | null;
  tenantId: string;
  unidadeId: string;
  convocacaoId: string;
  colaboradorId: string;
  alocacaoId: string | null;
  admissaoId: string | null;
  convocacaoSituacao: string;
  tipo: TipoDaConta;
  situacao: SituacaoDaConta;
  motivoEspera: MotivoDaEspera | null;
  fonte: FonteDaConta | null;
  // O turno (a cópia da convocação).
  data: string;
  inicio: string;
  fim: string;
  pausaInicio: string | null;
  pausaFim: string | null;
  funcao: string | null;
  horaDiaCentavos: number | null;
  horaNoiteCentavos: number | null;
  /** A periculosidade do turno, gravada na convocação (30 para o entregador de moto). */
  periculosidadePct: number;
  aceitaEm: Date | null;
  desmarcadaEm: Date | null;
  multaBaseCentavos: number | null;
  // A pessoa.
  nome: string;
  sexo: 'F' | 'M' | null;
  cpf: string | null;
  telefone: string;
  lojaDaPessoa: string | null;
  vtQuer: boolean;
  fuso: string | null;
  // A conta.
  marcacoes: BatidaLocal[];
  falta: Falta | null;
  avisos: Array<{ codigo: string; texto: string }>;
  numeros: NumerosDaConta | null;
  noturnasSecullum: number | null;
  multaCentavos: number | null;
  brutoCentavos: number | null;
  fgtsCentavos: number | null;
  versao: string | null;
  calculadaEm: Date | null;
  conferidaEm: Date | null;
  conferidaPorNome: string | null;
  conferidaVersao: string | null;
  competencia: string | null;
  tabelaInss: string | null;
  brutoMesCentavos: number | null;
  inssMesCentavos: number | null;
  retidoAntesCentavos: number | null;
  inssCentavos: number | null;
  liquidoCentavos: number | null;
  irAConfirmar: boolean | null;
  pagaEm: Date | null;
  reciboConfirmadoEm: Date | null;
  duvidaAbertaEm: Date | null;
  mudouDepoisDePagaEm: Date | null;
  pagarAte: string | null;
  // O vale-transporte (mig 600; `vale-da-conta.ts`).
  /** O vale do turno marcado como creditado AGORA (o que a prévia desconta). */
  valeDoTurnoCentavos: number | null;
  /** O percentual da loja (Contratação › Ajustes; 6 sem ajuste). */
  valePctDaLoja: number;
  /** Os congelados no lançamento do pagamento. */
  valeCentavos: number | null;
  valeDescontoPct: number | null;
  valeDescontoCentavos: number | null;
}

/** O horário convocado, para as funções das batidas. */
export function turnoDa(c: Pick<ContaLida, 'data' | 'inicio' | 'fim' | 'pausaInicio' | 'pausaFim'>): TurnoConvocado {
  return { data: c.data, inicio: c.inicio, fim: c.fim, pausaInicio: c.pausaInicio, pausaFim: c.pausaFim };
}

/** Os estados em que o pagamento já foi lançado. */
export const estaPaga = (s: SituacaoDaConta): boolean => s === 'paga' || s === 'recibo_confirmado';

/** A conta (ou a convocação ainda sem conta) pelo id da convocação, na empresa; nulo = não existe. */
export async function lerConta(exec: any, tenantId: string, convocacaoId: string): Promise<ContaLida | null> {
  const [x] = linhas(
    await exec.execute(sql`
      select c.id::text as convocacao_id, c.tenant_id::text as tenant_id, c.unidade_id::text as unidade_id,
             c.colaborador_id::text as colaborador_id, c.escala_alocacao_id::text as alocacao_id, c.admissao_id::text as admissao_id,
             c.situacao as convocacao_situacao, to_char(c.data, 'YYYY-MM-DD') as data,
             to_char(c.hora_inicio, 'HH24:MI') as inicio, to_char(c.hora_fim, 'HH24:MI') as fim,
             to_char(c.pausa_inicio, 'HH24:MI') as pausa_inicio, to_char(c.pausa_fim, 'HH24:MI') as pausa_fim,
             c.funcao_nome, c.hora_dia_centavos as conv_hora_dia, c.hora_noite_centavos as conv_hora_noite,
             c.periculosidade_pct as conv_periculosidade,
             ${iso('c.respondida_em')} as aceita_em, ${iso('c.desmarcada_em')} as desmarcada_em, c.multa_base_centavos,
             coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo, dp.cpf, coalesce(col.telefone, '') as telefone,
             col.unidade_id::text as loja_da_pessoa, coalesce(a.vt_quer, false) as vt_quer, u.timezone as fuso,
             cd.id::text as id, cd.tipo, cd.situacao, cd.motivo_espera, cd.fonte, cd.marcacoes, cd.falta, cd.avisos,
             cd.min_dia, cd.min_noite, cd.min_extra_dia, cd.min_extra_noite, cd.noturnas_secullum,
             cd.hora_dia_centavos, cd.hora_noite_centavos, cd.horas_centavos, cd.adicional_centavos, cd.extra_centavos,
             cd.periculosidade_pct, cd.periculosidade_centavos,
             cd.dsr_centavos, cd.ferias_centavos, cd.terco_centavos, cd.decimo_centavos, cd.multa_centavos, cd.bruto_centavos,
             cd.fgts_centavos, cd.versao, ${iso('cd.calculada_em')} as calculada_em, ${iso('cd.conferida_em')} as conferida_em,
             cd.conferida_por_nome, cd.conferida_versao, to_char(cd.competencia_inss, 'YYYY-MM-DD') as competencia,
             cd.tabela_inss, cd.bruto_mes_centavos, cd.inss_mes_centavos, cd.inss_retido_antes_centavos, cd.inss_centavos,
             cd.liquido_centavos, cd.ir_a_confirmar, ${iso('cd.paga_em')} as paga_em,
             ${iso('cd.recibo_confirmado_em')} as recibo_confirmado_em, ${iso('cd.duvida_aberta_em')} as duvida_aberta_em,
             ${iso('cd.mudou_depois_de_paga_em')} as mudou_depois_de_paga_em, to_char(cd.pagar_ate, 'YYYY-MM-DD') as pagar_ate,
             cd.vale_centavos, cd.vale_desconto_pct, cd.vale_desconto_centavos, vt.valor_centavos as vale_do_turno,
             coalesce(aj.vale_desconto_pct, ${PERCENTUAL_DO_VALE_DA_LEI}::smallint) as vale_pct_da_loja
        from convocacao c
        join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
        join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id
        left join colaborador_dados_pessoais dp on dp.colaborador_id = c.colaborador_id and dp.tenant_id = c.tenant_id
        left join admissao a on a.id = c.admissao_id and a.tenant_id = c.tenant_id
        left join conta_do_dia cd on cd.convocacao_id = c.id and cd.tenant_id = c.tenant_id
        left join vale_transporte_do_turno vt on vt.convocacao_id = c.id and vt.tenant_id = c.tenant_id
        left join contratacao_ajuste aj on aj.tenant_id = c.tenant_id and aj.unidade_id = c.unidade_id
       where c.id = ${convocacaoId}::uuid and c.tenant_id = ${tenantId}::uuid`),
  );
  return x ? contaDaLinha(x) : null;
}

function contaDaLinha(x: any): ContaLida {
  const calculada = x.horas_centavos !== null && x.horas_centavos !== undefined;
  return {
    id: texto(x.id),
    tenantId: String(x.tenant_id),
    unidadeId: String(x.unidade_id),
    convocacaoId: String(x.convocacao_id),
    colaboradorId: String(x.colaborador_id),
    alocacaoId: texto(x.alocacao_id),
    admissaoId: texto(x.admissao_id),
    convocacaoSituacao: String(x.convocacao_situacao),
    tipo: x.tipo === 'multa' ? 'multa' : 'turno',
    situacao: (texto(x.situacao) ?? 'esperando_ponto') as SituacaoDaConta,
    motivoEspera: texto(x.motivo_espera) as MotivoDaEspera | null,
    fonte: texto(x.fonte) as FonteDaConta | null,
    data: String(x.data),
    inicio: String(x.inicio),
    fim: String(x.fim),
    pausaInicio: texto(x.pausa_inicio),
    pausaFim: texto(x.pausa_fim),
    funcao: texto(x.funcao_nome),
    horaDiaCentavos: numero(x.conv_hora_dia),
    horaNoiteCentavos: numero(x.conv_hora_noite),
    periculosidadePct: Number(x.conv_periculosidade ?? 0),
    aceitaEm: dataDe(x.aceita_em),
    desmarcadaEm: dataDe(x.desmarcada_em),
    multaBaseCentavos: numero(x.multa_base_centavos),
    nome: String(x.nome ?? '').trim(),
    sexo: x.sexo === 'F' || x.sexo === 'M' ? x.sexo : null,
    cpf: texto(x.cpf),
    telefone: String(x.telefone ?? ''),
    lojaDaPessoa: texto(x.loja_da_pessoa),
    vtQuer: x.vt_quer === true,
    fuso: texto(x.fuso),
    marcacoes: Array.isArray(x.marcacoes) ? x.marcacoes : [],
    falta: x.falta && typeof x.falta === 'object' ? (x.falta as Falta) : null,
    avisos: Array.isArray(x.avisos) ? x.avisos : [],
    numeros: calculada
      ? {
          minDia: Number(x.min_dia ?? 0),
          minNoite: Number(x.min_noite ?? 0),
          minExtraDia: Number(x.min_extra_dia ?? 0),
          minExtraNoite: Number(x.min_extra_noite ?? 0),
          horaDiaCentavos: Number(x.hora_dia_centavos ?? 0),
          horaNoiteCentavos: numero(x.hora_noite_centavos),
          horas: Number(x.horas_centavos),
          periculosidadePct: Number(x.periculosidade_pct ?? 0),
          periculosidade: Number(x.periculosidade_centavos ?? 0),
          adicional: Number(x.adicional_centavos ?? 0),
          extra: Number(x.extra_centavos ?? 0),
          dsr: Number(x.dsr_centavos ?? 0),
          ferias: Number(x.ferias_centavos ?? 0),
          terco: Number(x.terco_centavos ?? 0),
          decimo: Number(x.decimo_centavos ?? 0),
          bruto: Number(x.bruto_centavos ?? 0),
          fgts: Number(x.fgts_centavos ?? 0),
        }
      : null,
    noturnasSecullum: numero(x.noturnas_secullum),
    multaCentavos: numero(x.multa_centavos),
    brutoCentavos: numero(x.bruto_centavos),
    fgtsCentavos: numero(x.fgts_centavos),
    versao: texto(x.versao),
    calculadaEm: dataDe(x.calculada_em),
    conferidaEm: dataDe(x.conferida_em),
    conferidaPorNome: texto(x.conferida_por_nome),
    conferidaVersao: texto(x.conferida_versao),
    competencia: texto(x.competencia),
    tabelaInss: texto(x.tabela_inss),
    brutoMesCentavos: numero(x.bruto_mes_centavos),
    inssMesCentavos: numero(x.inss_mes_centavos),
    retidoAntesCentavos: numero(x.inss_retido_antes_centavos),
    inssCentavos: numero(x.inss_centavos),
    liquidoCentavos: numero(x.liquido_centavos),
    irAConfirmar: x.ir_a_confirmar === null || x.ir_a_confirmar === undefined ? null : x.ir_a_confirmar === true,
    pagaEm: dataDe(x.paga_em),
    reciboConfirmadoEm: dataDe(x.recibo_confirmado_em),
    duvidaAbertaEm: dataDe(x.duvida_aberta_em),
    mudouDepoisDePagaEm: dataDe(x.mudou_depois_de_paga_em),
    pagarAte: texto(x.pagar_ate),
    valeDoTurnoCentavos: numero(x.vale_do_turno),
    valePctDaLoja: Number(x.vale_pct_da_loja ?? PERCENTUAL_DO_VALE_DA_LEI),
    valeCentavos: numero(x.vale_centavos),
    valeDescontoPct: numero(x.vale_desconto_pct),
    valeDescontoCentavos: numero(x.vale_desconto_centavos),
  };
}

/** Trava a linha da conta até o fim da transação. `pular`: a conta em uso por outra fica para a próxima volta. */
export async function travarConta(tx: any, tenantId: string, convocacaoId: string, pular = false): Promise<boolean> {
  const r = linhas(
    await tx.execute(sql`
      select id from conta_do_dia
       where convocacao_id = ${convocacaoId}::uuid and tenant_id = ${tenantId}::uuid
       for update ${pular ? sql`skip locked` : sql``}`),
  );
  return r.length > 0;
}

/** Um evento do histórico (só acrescenta), na transação do efeito (V128). */
export async function gravarEvento(
  tx: any,
  e: { tenantId: string; contaId: string; tipo: string; quem?: string | null; quemNome?: string | null; detalhe: string | null },
): Promise<string> {
  const [r] = linhas(
    await tx.execute(sql`
      insert into conta_do_dia_evento (tenant_id, conta_id, tipo, quem, quem_nome, detalhe)
      values (${e.tenantId}::uuid, ${e.contaId}::uuid, ${e.tipo}, ${e.quem ?? null}::uuid, ${e.quemNome?.trim() || null},
              ${e.detalhe === null ? null : e.detalhe.slice(0, 500)})
      returning id::text as id`),
  );
  return String(r.id);
}

export interface EventoLido {
  id: string;
  tipo: string;
  quemNome: string | null;
  detalhe: string;
  em: Date;
}

export async function lerEventos(exec: any, tenantId: string, contaId: string): Promise<EventoLido[]> {
  return linhas(
    await exec.execute(sql`
      select id::text as id, tipo, quem_nome, detalhe, ${iso('criado_em')} as em
        from conta_do_dia_evento
       where conta_id = ${contaId}::uuid and tenant_id = ${tenantId}::uuid
       order by criado_em, id`),
  ).map((e) => ({ id: String(e.id), tipo: String(e.tipo), quemNome: texto(e.quem_nome), detalhe: String(e.detalhe ?? ''), em: new Date(String(e.em)) }));
}

export interface LancamentoLido {
  id: string;
  tipo: 'pagamento' | 'correcao';
  valorCentavos: number;
  pagoEm: Date;
  chavePixMascarada: string;
  comprovante: { mime: string; bytes: number; sha256: string };
  reciboArquivo: string;
  /** O resultado do envio do recibo; `incerto` = a vez foi reservada e não voltou (o processo caiu no meio). */
  reciboEnvio: string;
  reciboEnviadoEm: Date | null;
  lancadoEm: Date;
}

/** Depois disto, a reserva do envio do recibo sem resultado é dada como interrompida (V80/V151). */
export const RESERVA_DO_RECIBO_MIN = 2;
/** O envio que vale para quem lê: a reserva velha vira "incerto" (a entrega incerta nunca é dita como feita nem como não feita). */
export const sqlEnvioDoRecibo = (l: string) =>
  sql.raw(
    `(case when ${l}.recibo_envio = 'reservado' and ${l}.recibo_reservado_em < now() - interval '${RESERVA_DO_RECIBO_MIN} minutes' ` +
      `then 'incerto' else ${l}.recibo_envio end)`,
  );

/** O lançamento que vale: sempre o mais novo da conta (o pagamento ou a última correção), sem os arquivos. */
export async function lancamentoQueVale(exec: any, tenantId: string, contaId: string): Promise<LancamentoLido | null> {
  const [l] = linhas(
    await exec.execute(sql`
      select l.id::text as id, l.tipo, l.valor_centavos, ${iso('l.pago_em')} as pago_em, l.chave_pix_mascarada, l.comprovante_mime,
             l.comprovante_bytes, l.comprovante_sha256, l.recibo_arquivo, ${sqlEnvioDoRecibo('l')} as recibo_envio,
             ${iso('l.recibo_enviado_em')} as recibo_enviado_em, ${iso('l.lancado_em')} as lancado_em
        from conta_do_dia_lancamento l
       where l.conta_id = ${contaId}::uuid and l.tenant_id = ${tenantId}::uuid
       order by l.lancado_em desc, l.id desc
       limit 1`),
  );
  if (!l) return null;
  return {
    id: String(l.id),
    tipo: l.tipo,
    valorCentavos: Number(l.valor_centavos),
    pagoEm: new Date(String(l.pago_em)),
    chavePixMascarada: String(l.chave_pix_mascarada),
    comprovante: { mime: String(l.comprovante_mime), bytes: Number(l.comprovante_bytes), sha256: String(l.comprovante_sha256) },
    reciboArquivo: String(l.recibo_arquivo),
    reciboEnvio: String(l.recibo_envio),
    reciboEnviadoEm: dataDe(l.recibo_enviado_em),
    lancadoEm: new Date(String(l.lancado_em)),
  };
}
