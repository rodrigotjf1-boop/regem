import { sql } from 'drizzle-orm';
import { dataNoFusoDaLoja, FUSO_OPERACAO, somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import type { CartaoDoDia, PontoOficialLeitura, TipoDaBatida } from '../../common/ponto-oficial-leitura';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { instantesDoTurno, servidorSemContatoDesde } from '../conta-do-dia/batidas-do-regem';
import { cartaoDoDiaDaConta, fonteDoDiaDaConta } from '../conta-do-dia/fonte-do-ponto';
import { MARGEM_DE_DIAS, type MarcacaoDaJornada, type TurnoPrevisto } from '../ponto/jornadas';
import { horasTrabalhadas, type HorasTrabalhadas } from './contas-do-acidente';
import { linhas, type Executor } from './saude-trabalho.comum';

// QUANTO TEMPO A PESSOA JÁ TINHA TRABALHADO QUANDO SE MACHUCOU, lido do ponto: o do Regem ou o da Secullum, pela mesma regra que diz de onde
// vem cada dia de cada loja (`fonteDoDia`). Nada é copiado para a ficha: a conta se refaz a cada vez que ela abre.
//
// As batidas são da PESSOA: quem trabalhou em duas lojas no mesmo turno tem as duas contadas. E o que não chegou inteiro aqui não vira
// número (V37): a leitura que falhou, o dia que a Secullum ainda não leu depois do acidente e o servidor da loja sem contato respondem "não
// sei", porque faltando o intervalo a conta sairia maior.
//
// Chamar FORA da transação: a Secullum é lida pela conexão dela (V136).

const TIPO_NO_REGEM: Record<TipoDaBatida, string> = { entrada: 'entrada', saida_intervalo: 'intervalo_inicio', volta: 'intervalo_fim', saida: 'saida' };

export interface QuandoFoi {
  tenantId: string;
  pessoaId: string;
  /** A loja do cadastro da pessoa: é por ela que a Secullum acha o cartão. */
  lojaDoCadastro: string | null;
  /** A loja onde aconteceu, e o relógio dela. */
  lojaId: string;
  fuso: string | null;
  dia: string;
  hora: string | null;
}

export async function lerHorasTrabalhadas(ex: Executor, ponto: PontoOficialLeitura, q: QuandoFoi): Promise<HorasTrabalhadas> {
  if (!q.hora) return { sabe: false, porque: 'sem_hora' };
  const quando = instanteDoRelogio(`${q.dia}T${q.hora}`, fusoValido(q.fuso));
  if (!quando) return { sabe: false, porque: 'sem_hora' };
  const naSecullum: string[] = [];
  for (const id of new Set([q.lojaId, ...(q.lojaDoCadastro ? [q.lojaDoCadastro] : [])])) {
    const fonte = await fonteDoDiaDaConta(ponto, q.tenantId, id, q.dia);
    if (fonte === null || (fonte === 'regem' && (await servidorSemContatoDesde(ex, q.tenantId, id, quando)))) return NAO_LIDO;
    if (fonte === 'secullum') naSecullum.push(id);
  }

  const batidas: MarcacaoDaJornada[] = [];
  const semCartao = new Set<string>();
  // O turno da noite é do dia em que a pessoa entrou. Só serve o cartão lido DEPOIS do acidente: o de antes pode estar sem o intervalo.
  for (const dia of naSecullum.length ? [somarDias(q.dia, -1), q.dia] : []) {
    const c: CartaoDoDia = await cartaoDoDiaDaConta(ponto, q.tenantId, q.pessoaId, dia);
    if (c.situacao === 'nao_lido' || !c.lidoEm || c.lidoEm < quando) semCartao.add(dia);
    else batidas.push(...c.batidas.map((b, i) => ({ id: `${dia}:${i}`, tipo: TIPO_NO_REGEM[b.tipo], marcadoEm: b.instante, dataLocal: dia })));
  }
  batidas.push(...(await doRegem(ex, q, quando, naSecullum)));

  const horas = horasTrabalhadas(batidas, await turnosDela(ex, q), quando.getTime());
  // O cartão que falta é o do dia em que ela entrou: a conta que sairia é de um pedaço do turno.
  const falta = horas.sabe ? semCartao.has(dataNoFusoDaLoja(new Date(horas.entrouEm), q.fuso ?? FUSO_OPERACAO)) : semCartao.size > 0;
  return falta ? NAO_LIDO : horas;
}
const NAO_LIDO: HorasTrabalhadas = { sabe: false, porque: 'nao_lido' };

/** As marcações do ponto do Regem perto do dia, de todas as lojas em que ele vale. A loja que está na Secullum não conta duas vezes. */
async function doRegem(ex: Executor, q: QuandoFoi, quando: Date, naSecullum: readonly string[]): Promise<MarcacaoDaJornada[]> {
  const desde = instanteDoRelogio(`${somarDias(q.dia, -MARGEM_DE_DIAS)}T00:00`, fusoValido(q.fuso))!;
  const r = linhas(
    await ex.execute(sql`
      select m.id::text as id, m.tipo, m.marcado_em as em, m.unidade_id::text as loja, u.timezone as fuso,
             exists (select 1 from ponto_ajuste a where a.marcacao_id = m.id and a.tenant_id = m.tenant_id and a.colaborador_id = m.colaborador_id and a.tipo = 'desconsideracao') as fora
        from ponto_marcacao m left join unidade u on u.id = m.unidade_id and u.tenant_id = m.tenant_id
       where m.tenant_id = ${q.tenantId}::uuid and m.colaborador_id = ${q.pessoaId}::uuid
         and m.marcado_em >= ${desde.toISOString()}::timestamptz and m.marcado_em <= ${quando.toISOString()}::timestamptz
       order by m.marcado_em, m.nsr, m.id`),
  );
  return r
    .filter((m) => !naSecullum.includes(m.loja))
    .map((m) => ({ id: m.id, tipo: m.tipo, marcadoEm: new Date(m.em), dataLocal: dataNoFusoDaLoja(new Date(m.em), m.fuso ?? q.fuso ?? FUSO_OPERACAO), desconsiderada: m.fora }));
}

/** Os turnos da Escala da pessoa perto do dia: a hora ajustada no dia vence a do turno, como no espelho do ponto. */
async function turnosDela(ex: Executor, q: QuandoFoi): Promise<TurnoPrevisto[]> {
  const r = linhas(
    await ex.execute(sql`
      select to_char(ea.data, 'YYYY-MM-DD') as data, to_char(coalesce(ea.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
             to_char(coalesce(ea.hora_fim_override, t.hora_fim), 'HH24:MI') as fim, u.timezone as fuso
        from escala_alocacao ea join turno t on t.id = ea.turno_id left join unidade u on u.id = ea.unidade_id and u.tenant_id = ea.tenant_id
       where ea.tenant_id = ${q.tenantId}::uuid and ea.colaborador_id = ${q.pessoaId}::uuid and ea.deleted_at is null
         and ea.data between ${somarDias(q.dia, -MARGEM_DE_DIAS)}::date and ${somarDias(q.dia, MARGEM_DE_DIAS)}::date
       order by ea.data, 2, 3`),
  );
  return r.filter((t) => t.inicio && t.fim).map((t) => {
    const { inicio, fim } = instantesDoTurno({ data: t.data, inicio: t.inicio, fim: t.fim }, t.fuso ?? q.fuso);
    return { data: t.data, inicioEm: inicio, fimEm: fim };
  });
}
