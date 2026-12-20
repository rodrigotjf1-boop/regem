import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { parcelasDoDia } from '../../common/conta-do-turno';
import { hojeISO } from '../../common/data';
import { horasDasBatidas, minutosReduzidos, type BatidaLocal, type Falta } from '../../common/horas-das-batidas';
import { fgts } from '../../common/inss-do-mes';
import { pontoNaLoja } from '../../common/ponto-na-secullum';
import type { PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { batidasDoRegem, instantesDoTurno, servidorSemContatoDesde } from './batidas-do-regem';
import { estaPaga, gravarEvento, lerConta, linhas, travarConta, turnoDa, type ContaLida } from './conta-lida';
import { lerPontoDoDia, type LeituraDoPonto } from './fonte-do-ponto';
import {
  EVENTO_MUDOU_DEPOIS_DE_PAGA,
  EVENTO_REFEITA,
  textoDasNoturnas,
  textoDoAviso,
  type FonteDaConta,
  type MotivoDaEspera,
  type NumerosDaConta,
} from './textos-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CÁLCULO DA CONTA DO DIA (frente 3 da contratação, fase 8): das batidas do turno às cinco parcelas, e a gravação. Chamado pela
// rotina (a cada 5 minutos) e ao abrir a gaveta (a marcação incluída agora aparece na hora). Nada sai por estimativa: sem
// marcação, não há conta; "não li" (a Secullum, o servidor da loja sem contato) nunca vira "sem batida" nem falta (V37, V153).
//
// A conta que já tem marcações nunca volta atrás por uma leitura que falhou; a conferida só se refaz quando as ENTRADAS do bruto
// mudam (a `versao`, o sha256 delas); e a paga nunca muda: só fica marcada que as marcações mudaram depois.

const log = new Logger('ContaDoDia');
/** A versão da regra entra na `versao`: se a conta mudar de fórmula, a conta ainda não paga se refaz e pede conferência. */
export const VERSAO_DA_REGRA_DA_CONTA = 1;
/**
 * Até quantos dias depois do turno a conta relê as marcações no ritmo do dia [proposta]. Depois disso a paga para de conferir, e a
 * que não foi paga (quem faltou ao turno, a marcação que ninguém incluiu) passa a uma leitura por dia: sem isso a fila cresceria para
 * sempre. Abrir a gaveta relê na hora, em qualquer dia.
 */
export const DIAS_RELENDO = 35;
/** A diferença aceita entre as horas da noite da Secullum e as das batidas, em minutos (o arredondamento da coluna). */
const FOLGA_DAS_NOTURNAS_MIN = 1;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface CalculoDaConta {
  situacao: 'esperando_ponto' | 'marcacao_faltando' | 'para_conferir';
  motivoEspera: MotivoDaEspera | null;
  fonte: FonteDaConta | null;
  marcacoes: BatidaLocal[];
  falta: Falta | null;
  avisos: Array<{ codigo: string; texto: string }>;
  numeros: NumerosDaConta | null;
  noturnasSecullum: number | null;
  versao: string;
}

function versaoDaConta(c: ContaLida, fonte: FonteDaConta | null, marcacoes: BatidaLocal[]): string {
  return sha256(
    JSON.stringify({
      regra: VERSAO_DA_REGRA_DA_CONTA,
      fonte,
      marcacoes: marcacoes.map((m) => ({ tipo: m.tipo, local: m.local })),
      horaDia: c.horaDiaCentavos,
      horaNoite: c.horaNoiteCentavos,
      inicio: c.inicio,
      fim: c.fim,
      pausaInicio: c.pausaInicio,
      pausaFim: c.pausaFim,
      // Só quando há: a conta sem periculosidade guarda a mesma versão de antes (a conferida não se refaz à toa).
      ...(c.periculosidadePct > 0 ? { periculosidade: c.periculosidadePct } : {}),
    }),
  );
}

/** As horas da noite da Secullum batem com as batidas? (A coluna da loja pode vir em relógio ou já reduzida.) */
export function noturnasBatem(daSecullum: number, minNoite: number): boolean {
  return (
    Math.abs(daSecullum - minNoite) <= FOLGA_DAS_NOTURNAS_MIN || Math.abs(daSecullum - minutosReduzidos(minNoite)) <= FOLGA_DAS_NOTURNAS_MIN
  );
}

/** A conta do turno pelas batidas do dia (banco sim, rede não). `leitura`: o que o ponto oficial respondeu, antes da transação. */
export async function calcularConta(exec: any, leitura: LeituraDoPonto, c: ContaLida): Promise<CalculoDaConta> {
  const espera = (motivoEspera: MotivoDaEspera): CalculoDaConta => ({
    situacao: 'esperando_ponto',
    motivoEspera,
    fonte: leitura.fonte,
    marcacoes: [],
    falta: null,
    avisos: [],
    numeros: null,
    noturnasSecullum: null,
    versao: versaoDaConta(c, leitura.fonte, []),
  });
  if (!c.horaDiaCentavos || c.horaDiaCentavos <= 0) {
    log.warn(`a convocação ${c.convocacaoId} não tem o valor da hora: a conta espera (nunca calcula com zero).`);
    return espera('sem_valor_da_hora');
  }
  if (leitura.fonte === null) return espera('nao_lido');

  const turno = turnoDa(c);
  let batidas: BatidaLocal[];
  let noturnasSecullum: number | null = null;
  if (leitura.fonte === 'secullum') {
    if (leitura.cartao.situacao === 'nao_lido') return espera(leitura.fora ? 'fora_da_secullum' : 'nao_lido');
    // O instante já vem na parede da loja, com o deslocamento.
    batidas = leitura.cartao.batidas.map((b) => ({ tipo: b.tipo, local: b.instante.slice(0, 16) }));
    noturnasSecullum = leitura.cartao.horas ? Math.max(0, leitura.cartao.horas.noturnas) : null;
  } else {
    const { fim } = instantesDoTurno(turno, c.fuso);
    if (await servidorSemContatoDesde(exec, c.tenantId, c.unidadeId, fim)) return espera('servidor_sem_contato');
    batidas = await batidasDoRegem(exec, {
      tenantId: c.tenantId,
      unidadeId: c.unidadeId,
      colaboradorId: c.colaboradorId,
      alocacaoId: c.alocacaoId,
      turno,
      fuso: c.fuso,
    });
    // O ponto do Regem desligado na loja: sem marcação nenhuma não há o que conferir. As que já existem (feitas antes de
    // desligar, ou incluídas pela gestão) valem — a loja que desligou depois não perde a conta do turno.
    if (!batidas.length && (await pontoNaLoja(exec, c.tenantId, c.unidadeId)).estado === 'desligado') return espera('ponto_desligado');
  }

  const fonte = leitura.fonte;
  const h = horasDasBatidas(batidas, turno);
  const versao = versaoDaConta(c, fonte, h.marcacoes);
  if (!h.completa)
    return {
      situacao: 'marcacao_faltando',
      motivoEspera: null,
      fonte,
      marcacoes: h.marcacoes,
      falta: h.falta,
      avisos: [],
      numeros: null,
      noturnasSecullum,
      versao,
    };

  const p = parcelasDoDia({
    horaDiaCentavos: c.horaDiaCentavos,
    horaNoiteCentavos: c.horaNoiteCentavos,
    periculosidadePct: c.periculosidadePct,
    ...h,
  });
  const avisos = h.avisos.map((a) => ({
    codigo: a.codigo as string,
    texto: textoDoAviso(a, { turno, fonte, primeiraEntrada: h.pares[0].de, ultimaSaida: h.pares[h.pares.length - 1].ate }),
  }));
  if (noturnasSecullum !== null && !noturnasBatem(noturnasSecullum, h.minNoite))
    avisos.push({ codigo: 'noturnas_nao_batem', texto: textoDasNoturnas(noturnasSecullum, h.minNoite, minutosReduzidos(h.minNoite)) });
  return {
    situacao: 'para_conferir',
    motivoEspera: null,
    fonte,
    marcacoes: h.marcacoes,
    falta: null,
    avisos,
    numeros: {
      minDia: h.minDia,
      minNoite: h.minNoite,
      minExtraDia: h.minExtraDia,
      minExtraNoite: h.minExtraNoite,
      horaDiaCentavos: c.horaDiaCentavos,
      horaNoiteCentavos: c.horaNoiteCentavos,
      horas: p.horas,
      periculosidadePct: c.periculosidadePct,
      periculosidade: p.periculosidade,
      adicional: p.adicional,
      extra: p.extra,
      dsr: p.dsr,
      ferias: p.ferias,
      terco: p.terco,
      decimo: p.decimo,
      bruto: p.bruto,
      fgts: fgts(p.bruto),
    },
    noturnasSecullum,
    versao,
  };
}

/** Os mesmos avisos, campo a campo (o jsonb devolve as chaves em outra ordem: comparar o JSON inteiro daria sempre diferente). */
const osMesmosAvisos = (a: ContaLida['avisos'], b: ContaLida['avisos']): boolean =>
  a.length === b.length && a.every((x, i) => x.codigo === b[i]?.codigo && x.texto === b[i]?.texto);

/** As mesmas marcações, campo a campo. */
const asMesmasMarcacoes = (a: BatidaLocal[], b: BatidaLocal[]): boolean =>
  a.length === b.length && a.every((x, i) => x.tipo === b[i]?.tipo && x.local === b[i]?.local);

/** Grava os valores calculados (tudo menos a situação do pagamento). */
async function gravarValores(tx: any, c: ContaLida, k: CalculoDaConta, desfazConferencia: boolean): Promise<void> {
  const n = k.numeros;
  await tx.execute(sql`
    update conta_do_dia
       set situacao = ${k.situacao}, motivo_espera = ${k.motivoEspera}, fonte = ${k.fonte},
           marcacoes = ${JSON.stringify(k.marcacoes)}::jsonb, falta = ${k.falta ? JSON.stringify(k.falta) : null}::jsonb,
           avisos = ${JSON.stringify(k.avisos)}::jsonb, noturnas_secullum = ${k.noturnasSecullum}::int,
           min_dia = ${n?.minDia ?? null}::int, min_noite = ${n?.minNoite ?? null}::int,
           min_extra_dia = ${n?.minExtraDia ?? null}::int, min_extra_noite = ${n?.minExtraNoite ?? null}::int,
           hora_dia_centavos = ${n?.horaDiaCentavos ?? null}::int, hora_noite_centavos = ${n?.horaNoiteCentavos ?? null}::int,
           periculosidade_pct = ${n?.periculosidadePct ?? null}::smallint, periculosidade_centavos = ${n?.periculosidade ?? null}::int,
           horas_centavos = ${n?.horas ?? null}::int, adicional_centavos = ${n?.adicional ?? null}::int,
           extra_centavos = ${n?.extra ?? null}::int, dsr_centavos = ${n?.dsr ?? null}::int,
           ferias_centavos = ${n?.ferias ?? null}::int, terco_centavos = ${n?.terco ?? null}::int,
           decimo_centavos = ${n?.decimo ?? null}::int, bruto_centavos = ${n?.bruto ?? null}::int,
           fgts_centavos = ${n?.fgts ?? null}::int, versao = ${k.versao}, calculada_em = clock_timestamp()
           ${desfazConferencia ? sql`, conferida_em = null, conferida_por = null, conferida_por_nome = null, conferida_versao = null` : sql``}
     where id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid`);
}

/**
 * O que a conta faz com o cálculo novo, pela situação gravada (a linha já travada). Devolve se gravou algum valor.
 *  - esperando o ponto, marcação faltando, para conferir: os valores e a situação novos;
 *  - conferida: só se as entradas mudaram — volta a "para conferir" (ou à marcação que falta) e perde a conferência;
 *  - paga ou confirmada: os valores pagos NÃO mudam; fica marcado, uma vez, que as marcações mudaram depois (compara as próprias
 *    marcações, e não a `versao`: a regra da conta que muda de número não é marcação que mudou).
 */
export async function gravarCalculo(tx: any, c: ContaLida, k: CalculoDaConta): Promise<boolean> {
  if (!c.id || c.tipo !== 'turno') return false;
  const espera = k.situacao === 'esperando_ponto';
  if (estaPaga(c.situacao)) {
    if (espera || c.mudouDepoisDePagaEm || asMesmasMarcacoes(k.marcacoes, c.marcacoes)) return false;
    await tx.execute(sql`
      update conta_do_dia set mudou_depois_de_paga_em = clock_timestamp(), bruto_refeito_centavos = ${k.numeros?.bruto ?? null}::int
       where id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid and mudou_depois_de_paga_em is null`);
    await gravarEvento(tx, { tenantId: c.tenantId, contaId: c.id, tipo: 'mudou_depois_de_paga', detalhe: EVENTO_MUDOU_DEPOIS_DE_PAGA });
    return true;
  }
  // A leitura que falhou não desfaz o que já foi lido (V37).
  if (espera && c.situacao !== 'esperando_ponto') return false;
  const conferida = c.situacao === 'conferida';
  const mesmasEntradas = k.versao === c.versao;
  if (mesmasEntradas && (conferida || (k.situacao === c.situacao && k.motivoEspera === c.motivoEspera))) {
    // As horas da noite da Secullum chegam depois do cartão: só a conferência delas muda.
    if (espera || (k.noturnasSecullum === c.noturnasSecullum && osMesmosAvisos(k.avisos, c.avisos))) return false;
    await tx.execute(sql`
      update conta_do_dia set avisos = ${JSON.stringify(k.avisos)}::jsonb, noturnas_secullum = ${k.noturnasSecullum}::int
       where id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid`);
    return true;
  }
  await gravarValores(tx, c, k, conferida);
  if (conferida) await gravarEvento(tx, { tenantId: c.tenantId, contaId: c.id, tipo: 'refeita', detalhe: EVENTO_REFEITA });
  else if (k.situacao === 'para_conferir')
    await tx.execute(sql`
      insert into conta_do_dia_evento (tenant_id, conta_id, tipo, detalhe)
      select ${c.tenantId}::uuid, ${c.id}::uuid, 'calculada', 'Conta feita pelas marcações do ponto'
       where not exists (select 1 from conta_do_dia_evento where conta_id = ${c.id}::uuid and tipo = 'calculada')`);
  return true;
}

/** Quando a rotina volta a esta conta (V84: sempre regravada, também quando não deu para calcular). */
export async function marcarProximaLeitura(tx: any, tenantId: string, convocacaoId: string): Promise<void> {
  await tx.execute(sql`
    update conta_do_dia
       set proxima_leitura_em = case
             when tipo <> 'turno' then null
             when data + ${DIAS_RELENDO}::int < ${hojeISO()}::date then
               case when situacao not in ('paga', 'recibo_confirmado') then now() + interval '1 day' end
             when situacao = 'esperando_ponto' then now() + interval '5 minutes'
             when situacao in ('paga', 'recibo_confirmado') then now() + interval '60 minutes'
             else now() + interval '15 minutes' end
     where convocacao_id = ${convocacaoId}::uuid and tenant_id = ${tenantId}::uuid`);
}

/**
 * Refaz a conta de uma convocação: lê o ponto oficial ANTES (o contrato usa a conexão dele — V136), trava a linha, relê, calcula
 * e grava numa transação curta. `pular` (a rotina): a conta em uso fica para a próxima volta, e a próxima leitura é marcada.
 */
export async function refazerConta(
  db: any,
  ponto: PontoOficialLeitura,
  tenantId: string,
  convocacaoId: string,
  o: { daRotina?: boolean } = {},
): Promise<'gravou' | 'igual' | 'em_uso' | 'sem_conta'> {
  const antes = await lerConta(db, tenantId, convocacaoId);
  if (!antes?.id || antes.tipo !== 'turno') return 'sem_conta';
  const [{ agora }] = linhas(await db.execute(sql`select extract(epoch from clock_timestamp()) * 1000 as agora`));
  const leitura = await lerPontoDoDia(ponto, antes);
  return repetirNoImpasse(() =>
    db.transaction(async (tx: any) => {
      if (!(await travarConta(tx, tenantId, convocacaoId, o.daRotina === true))) return 'em_uso' as const;
      const c = await lerConta(tx, tenantId, convocacaoId);
      if (!c?.id) return 'sem_conta' as const;
      // Outra volta gravou depois que esta começou a ler a Secullum: a leitura mais nova vale (V64).
      const atrasada = leitura.fonte === 'secullum' && c.calculadaEm !== null && c.calculadaEm.getTime() > Number(agora);
      const gravou = atrasada ? false : await gravarCalculo(tx, c, await calcularConta(tx, leitura, c));
      if (o.daRotina) await marcarProximaLeitura(tx, tenantId, convocacaoId);
      return gravou ? ('gravou' as const) : ('igual' as const);
    }),
  );
}
