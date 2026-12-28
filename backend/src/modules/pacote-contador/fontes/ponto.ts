// PONTO DO MÊS: as horas, as faltas e os atrasos de cada pessoa, e a batida que falta. Cada dia de uma fonte só, a regra do ponto oficial: até
// a loja ligar a Secullum, o espelho do Regem, o mesmo da tela; dali em diante, o cartão e o cálculo dela.
//
// O motivo de um dia abonado não sai daqui: do ajuste, só que houve um, sem a justificativa e sem o atestado.
import { sql } from 'drizzle-orm';
import { horaNoFuso } from '../../../common/data';
import { noPeriodoAte } from '../../../common/fuso-sql';
import { diaDoRegem, diasDaSecullumNoMes, lojasComOMesInteiroNaSecullum } from '../../../common/ponto-na-secullum';
import { VINCULO_PRESTADOR } from '../../../common/prestador';
import type { PontoService } from '../../ponto/ponto.service';
import type { PontoOficialConsultaService } from '../../ponto-oficial/ponto-oficial-consulta.service';
import type { Batida } from '../pacote.correcao';
import type { FatosPonto, Loja, LojaNaSecullum, PessoaNoPonto } from '../pacote.fatos';
import { EM_PONTO } from '../pacote.folha';
import { mesDaPessoa, type DiaLido, type MesDaPessoa } from '../pacote.ponto';
import { primeiroDiaDoMes, ultimoDiaDoMes } from '../pacote.prazos';
import { mesEscrito } from '../pacote.textos';
import { agrupar, daLoja, ligada, linhas, lojaDe, naoLigada, noMes, SEM_LOJA, texto, type Executor, type Lida, type Recorte } from './comum';

// ─── O que a Secullum já trouxe ──────────────────────────────────────────────────────────────────────────────────────────

type HorasDela = { normais: number; noturnas: number; extras: number };
type DiaDoCartao = {
  data: string;
  escala: { inicio: string; fim: string } | null;
  situacao: 'lido' | 'incompleto' | 'sem_batida' | 'nao_lido';
  batidas: { tipo: string; instante: string }[];
  horas: HorasDela | null;
};
type NoCartao = {
  horas: HorasDela | null;
  /** Os minutos trabalhados do mês, quando o cálculo da loja tem essa coluna. */
  trabalhadas: number | null;
  dias: DiaLido[];
  /** Os minutos trabalhados de cada dia com o cálculo pronto. */
  minutos: Map<string, number>;
  semHoras: Set<string>;
};
/** A hora da noite do cálculo é o adicional sobre as mesmas horas: não soma de novo. */
const trabalhadasDe = (h: HorasDela): number => h.normais + h.extras;
export type CartoesDoMes = {
  /** Os dias do mês em que cada loja bateu o ponto na Secullum. */
  dias: Map<string, Set<string>>;
  pessoas: Map<string, NoCartao>;
  semLigacao: Set<string>;
  /** De quem ela respondeu, com ou sem batida no mês. A loja que saiu da Secullum e quem saiu do cadastro não vêm mais. */
  vieram: Set<string>;
};

const NO_REGEM: Readonly<Record<string, string>> = { entrada: 'entrada', saida_intervalo: 'intervalo_inicio', volta: 'intervalo_fim', saida: 'saida' };

/** O dia do cartão tratado, como o ponto do Regem o escreve. A hora já vem no fuso da loja. */
const doCartao = (d: DiaDoCartao): DiaLido => ({
  dia: d.data, escala: d.escala, dito: null,
  batidas: d.batidas.map((b): Batida => [NO_REGEM[b.tipo] ?? b.tipo, b.instante.slice(11, 16)]),
  extraMin: d.horas?.extras ?? 0, noiteMin: d.horas?.noturnas ?? 0,
});

/** Os cartões e o cálculo do mês, pela mesma consulta da tela do ponto. Lê pelo próprio banco dela: roda fora da transação (V136). */
export async function lerCartoes(db: Executor, oficial: Pick<PontoOficialConsultaService, 'mes'>, r: Recorte): Promise<CartoesDoMes> {
  const dias = await diasDaSecullumNoMes(db, r.tenantId, primeiroDiaDoMes(r.mes));
  const lido: CartoesDoMes = { dias, pessoas: new Map(), semLigacao: new Set(), vieram: new Set() };
  if (!r.lojas.some((l) => dias.has(l.id.toLowerCase()))) return lido;
  const quem = { tenantId: r.tenantId } as Parameters<typeof oficial.mes>[0];
  const { pessoas } = await oficial.mes(quem, r.loja, { competencia: r.mes });
  for (const p of pessoas) {
    if (!p.unidadeId || !dias.has(p.unidadeId.toLowerCase())) continue;
    if (p.situacao !== 'ligado') { lido.semLigacao.add(p.colaboradorId); continue; }
    lido.vieram.add(p.colaboradorId);
    if (!p.horas && !p.diasTrabalhados && !p.faltas) continue;
    const dela = (await oficial.mes(quem, r.loja, { competencia: r.mes, colaboradorId: p.colaboradorId })).pessoas[0];
    const cartao = ((dela?.dias ?? []) as DiaDoCartao[]).filter((d) => d.situacao !== 'nao_lido');
    lido.pessoas.set(p.colaboradorId, {
      horas: p.horas, trabalhadas: p.doCalculo?.trabalhadas ?? null, dias: cartao.map(doCartao),
      minutos: new Map(cartao.flatMap((d) => (d.horas ? [[d.data, trabalhadasDe(d.horas)] as const] : []))),
      semHoras: new Set(cartao.filter((d) => d.batidas.length && !d.horas).map((d) => d.data)),
    });
  }
  return lido;
}

// ─── A escala e as pessoas do mês ────────────────────────────────────────────────────────────────────────────────────────

type NaEscala = { inicio: string; fim: string; dito: DiaLido['dito'] };
/** O que a Escala diz do dia: basta um turno com a pessoa presente. */
const ditoNaEscala = (presencas: readonly string[]): DiaLido['dito'] =>
  presencas.includes('presente') ? 'presente' : presencas.includes('falta_justificada') ? 'abonado' : presencas.includes('falta_injustificada') ? 'falta' : null;

async function lerEscala(ex: Executor, r: Recorte): Promise<Map<string, Map<string, NaEscala>>> {
  const lidas = linhas(await ex.execute(sql`
    select ea.colaborador_id::text as pessoa, ea.data::text as dia, ea.presenca::text as presenca,
           to_char(coalesce(ea.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
           to_char(coalesce(ea.hora_fim_override, t.hora_fim), 'HH24:MI') as fim
      from escala_alocacao ea join turno t on t.id = ea.turno_id and t.tenant_id = ea.tenant_id
     where ea.tenant_id = ${r.tenantId}::uuid and ea.colaborador_id is not null and ea.deleted_at is null and ea.status = 'ativa'
       and ea.data between ${primeiroDiaDoMes(r.mes)}::date and ${ultimoDiaDoMes(r.mes)}::date
     order by ea.data, inicio, ea.id`));
  const escala = new Map<string, Map<string, NaEscala>>();
  for (const L of agrupar(lidas, (l) => `${l.pessoa}|${l.dia}`, () => [] as typeof lidas, (g, l) => g.push(l))) {
    const { pessoa, dia } = L[0];
    if (!escala.has(pessoa)) escala.set(pessoa, new Map());
    escala.get(pessoa)!.set(dia, { inicio: L[0].inicio, fim: L[L.length - 1].fim, dito: ditoNaEscala(L.map((l) => String(l.presenca))) });
  }
  return escala;
}

type NoCadastro = {
  id: string; nome: string; matricula: string | null; funcaoId: string | null; funcao: string | null; loja: string | null;
  vinculo: string;
  /** A categoria da função, e o nível que vale: o do perfil de acesso, senão o dela. */
  categoria: string | null; nivel: string;
};
/** Quem teve turno, batida ou ajuste no mês, com quem saiu do cadastro no meio dele. O prestador MEI não marca ponto: só vem a quem o pede. */
async function lerPessoas(ex: Executor, r: Recorte, comPrestador: boolean): Promise<NoCadastro[]> {
  const [de, ate] = [primeiroDiaDoMes(r.mes), ultimoDiaDoMes(r.mes)];
  const lidas = linhas(await ex.execute(sql`
    select c.id::text as id, c.nome, c.matricula, f.id::text as funcao_id, f.nome as funcao, c.unidade_id::text as loja, c.vinculo::text as vinculo,
           f.categoria::text as categoria, coalesce(pa.nivel::text, f.categoria::text, 'execucao') as nivel
      from colaborador c left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
      left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
     where c.tenant_id = ${r.tenantId}::uuid ${comPrestador ? sql`` : sql`and c.vinculo::text is distinct from ${VINCULO_PRESTADOR}`}
       and (c.deleted_at is null or ${noPeriodoAte('c.deleted_at', `${de} 00:00:00`, null)}) ${daLoja('c.unidade_id', r)}
       and (exists (select 1 from escala_alocacao ea where ea.tenant_id = c.tenant_id and ea.colaborador_id = c.id and ea.deleted_at is null
                       and ea.status = 'ativa' and ea.data between ${de}::date and ${ate}::date)
         or exists (select 1 from ponto_marcacao m where m.tenant_id = c.tenant_id and m.colaborador_id = c.id and ${noMes('m.marcado_em', r.mes)})
         or exists (select 1 from ponto_ajuste a where a.tenant_id = c.tenant_id and a.colaborador_id = c.id and a.data between ${de}::date and ${ate}::date))
     order by c.nome, c.id`));
  return lidas.map((l) => ({
    id: l.id, nome: String(l.nome).trim(), matricula: texto(l.matricula), funcaoId: l.funcao_id ?? null, funcao: texto(l.funcao), loja: l.loja ?? null,
    vinculo: String(l.vinculo ?? ''), categoria: texto(l.categoria), nivel: String(l.nivel),
  }));
}

// ─── O espelho do Regem ──────────────────────────────────────────────────────────────────────────────────────────────────

type Espelho = Awaited<ReturnType<PontoService['espelho']>>;
type DiaDoEspelho = Espelho['dias'][number];
/** O espelho de uma pessoa para o PDF: os dias do Regem, sem o motivo de nada. */
export type EspelhoDaPessoa = { id: string; nome: string; matricula: string | null; funcao: string | null; loja: Loja; espelho: ReturnType<typeof semOMotivo> };

const ABONA = ['abono', 'atestado', 'justificativa'];

/** Do ajuste, só que houve um. Os totais são a soma dos dias que ficaram: no mês da troca, o resto é da Secullum. */
function semOMotivo(dias: readonly DiaDoEspelho[]) {
  const soma = (k: 'efetivoMin' | 'esperadoMin' | 'extraMin' | 'noturnoMin'): number => dias.reduce((s, d) => s + d[k], 0);
  return {
    dias: dias.map((d) => ({
      data: d.data, esperadoMin: d.esperadoMin, trabalhadoMin: d.trabalhadoMin, saldoMin: d.saldoMin,
      marcacoes: d.marcacoes.map((m) => ({ tipo: String(m.tipo), hora: m.hora, desconsiderada: Boolean(m.desconsiderada), diaSeguinte: m.diaSeguinte })),
      ajustes: d.ajustes.filter((a) => ABONA.includes(a.tipo)).map((a) => ({ tipo: a.tipo === 'justificativa' ? 'justificado' : 'abono' })),
    })),
    totalTrabalhadoMin: soma('efetivoMin'), totalEsperadoMin: soma('esperadoMin'), totalExtraMin: soma('extraMin'), totalNoturnoMin: soma('noturnoMin'),
    saldoMin: soma('efetivoMin') - soma('esperadoMin'),
  };
}

const doEspelho = (d: DiaDoEspelho, e: NaEscala | undefined): DiaLido => ({
  dia: d.data, escala: e ? { inicio: e.inicio, fim: e.fim } : null, extraMin: d.extraMin, noiteMin: d.noturnoMin,
  batidas: d.marcacoes.filter((m) => !m.desconsiderada).map((m): Batida => [String(m.tipo), horaNoFuso(new Date(m.hora))]),
  dito: d.ajustes.some((a) => ABONA.includes(a.tipo)) ? 'abonado' : (e?.dito ?? null),
});

// ─── O mês ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O mês de uma pessoa como o ponto o conta, antes da forma de cada tela: o pacote e a divisão da gorjeta leem por aqui (V74). */
export type PontoDaPessoa = Omit<NoCadastro, 'loja'> & {
  loja: Loja;
  mes: MesDaPessoa;
  /** Os dias do ponto do Regem. */
  espelho: DiaDoEspelho[];
  /** Só a hora trabalhada: o dia abonado não entra. */
  trabalhadoMin: number;
  extraMin: number;
  noiteMin: number;
  /** O cálculo da Secullum ainda não trouxe as horas dela: não é zero. */
  semHoras: boolean;
  /** Os dias com batida em que esse cálculo ainda não chegou, ou ficou velho. */
  diasSemHoras: string[];
  /** A loja bateu o ponto na Secullum em algum dia do mês: o que ainda não chegou dela. Nulo: tudo no Regem. */
  naSecullum: {
    /** Os dias de turno que a leitura ainda não trouxe. */
    faltam: string[];
    semLigacao: boolean;
    /** Ela respondeu desta pessoa. */
    veio: boolean;
  } | null;
};

/** Uma volta por pessoa, pelo mesmo espelho da tela; `cartoes` veio antes, de fora da transação. Quem não teve dia nenhum vem com o mês vazio. */
export async function lerCadaPessoa(
  ex: Executor, r: Recorte, ponto: Pick<PontoService, 'espelho'>, cartoes: CartoesDoMes, o: { comPrestador?: boolean } = {},
): Promise<PontoDaPessoa[]> {
  const [de, ate] = [primeiroDiaDoMes(r.mes), ultimoDiaDoMes(r.mes)];
  const escala = await lerEscala(ex, r);
  const inteiras = new Set(lojasComOMesInteiroNaSecullum(cartoes.dias, de));
  const lidas: PontoDaPessoa[] = [];
  for (const p of await lerPessoas(ex, r, o.comPrestador === true)) {
    const chave = p.loja?.toLowerCase() ?? '';
    const turnos = escala.get(p.id) ?? new Map<string, NaEscala>();
    const espelho = inteiras.has(chave) ? [] : (await ponto.espelho(r.tenantId, p.id, de, ate, null, ex)).dias.filter((d) => diaDoRegem(cartoes.dias, p.loja, d.data));

    const cartao = cartoes.pessoas.get(p.id);
    const daSecullum = (cartao?.dias ?? []).filter((d) => !diaDoRegem(cartoes.dias, p.loja, d.dia));
    const lidos = new Set(daSecullum.map((d) => d.dia));
    const mes = mesDaPessoa([...espelho.map((d) => doEspelho(d, turnos.get(d.data))), ...daSecullum].sort((a, b) => a.dia.localeCompare(b.dia)));
    // O mês inteiro na Secullum: as horas são o total do cálculo dela. No mês da troca, a soma dos dias de cada fonte.
    const inteiro = inteiras.has(chave);
    const doMes = inteiro ? (cartao?.horas ?? null) : null;
    const soma = (k: 'extraMin' | 'noiteMin'): number => mes.dias.reduce((s, d) => s + d[k], 0);
    lidas.push({
      ...p, loja: lojaDe(r, p.loja), mes, espelho,
      trabalhadoMin: doMes
        ? (cartao!.trabalhadas ?? trabalhadasDe(doMes))
        : espelho.reduce((s, d) => s + d.trabalhadoMin, 0) + daSecullum.reduce((s, d) => s + (cartao!.minutos.get(d.dia) ?? 0), 0),
      extraMin: doMes ? doMes.extras : soma('extraMin'), noiteMin: doMes ? doMes.noturnas : soma('noiteMin'),
      semHoras: inteiro ? !cartao?.horas : daSecullum.some((d) => cartao!.semHoras.has(d.dia)),
      diasSemHoras: daSecullum.filter((d) => cartao!.semHoras.has(d.dia)).map((d) => d.dia),
      naSecullum: cartoes.dias.has(chave)
        ? {
            faltam: [...turnos.keys()].filter((d) => !diaDoRegem(cartoes.dias, p.loja, d) && !lidos.has(d)),
            semLigacao: cartoes.semLigacao.has(p.id), veio: cartoes.vieram.has(p.id),
          }
        : null,
    });
  }
  return lidas;
}

/** O ponto do mês para o pacote do contador. */
export async function lerPonto(ex: Executor, r: Recorte, ponto: Pick<PontoService, 'espelho'>, cartoes: CartoesDoMes): Promise<Lida<FatosPonto, EspelhoDaPessoa[]>> {
  const lidas: { pessoa: PessoaNoPonto; bateu: boolean; espelho: EspelhoDaPessoa | null }[] = [];
  const pendentes = new Map<string, { semLigacao: Set<string>; semLeitura: Set<string> }>();
  const pelaMetade: string[] = [];

  for (const p of await lerCadaPessoa(ex, r, ponto, cartoes)) {
    const { loja, mes, espelho, naSecullum: la } = p;
    if (la) {
      const da = pendentes.get(loja.id) ?? { semLigacao: new Set<string>(), semLeitura: new Set<string>() };
      pendentes.set(loja.id, da);
      if (la.faltam.length || !la.veio) pelaMetade.push(p.id);
      if (la.semLigacao) { if (la.faltam.length) da.semLigacao.add(p.id); } else la.faltam.forEach((d) => da.semLeitura.add(d));
    }
    if (!mes.dias.length && !mes.semBatida) continue;
    lidas.push({
      bateu: mes.bateu,
      pessoa: {
        id: p.id, nome: p.nome, loja, noRegem: espelho.length > 0, semBatida: mes.semBatida, incompletos: mes.incompletos, dias: mes.dias,
        semHoras: p.semHoras, extraMin: p.extraMin, noiteMin: p.noiteMin,
        faltas: mes.dias.filter((d) => d.vale === 'falta').length, atrasos: mes.dias.filter((d) => d.atraso).length,
      },
      espelho: espelho.length ? { id: p.id, nome: p.nome, matricula: p.matricula, funcao: p.funcao, loja, espelho: semOMotivo(espelho) } : null,
    });
  }

  // A loja em que ninguém bateu não usa o ponto do Regem: as pessoas dela saem da conta, e a loja é dita uma vez.
  const semPonto = r.lojas.filter((l) => !cartoes.dias.has(l.id.toLowerCase()) && lidas.some((x) => x.pessoa.loja.id === l.id && x.pessoa.semBatida)
    && !lidas.some((x) => x.pessoa.loja.id === l.id && x.bateu));
  const contam = lidas.filter((x) => !semPonto.some((l) => l.id === x.pessoa.loja.id));
  const naSecullum = r.lojas.filter((l) => l.id !== SEM_LOJA.id && cartoes.dias.has(l.id.toLowerCase())).map((loja): LojaNaSecullum => ({
    loja, semLigacao: pendentes.get(loja.id)?.semLigacao.size ?? 0, semLeitura: [...(pendentes.get(loja.id)?.semLeitura ?? [])].sort(),
  }));
  if (!contam.length && !naSecullum.length) return naoLigada(`Ninguém bateu o ponto no Regem em ${mesEscrito(r.mes)}`, EM_PONTO);
  return ligada({ pessoas: contam.map((x) => x.pessoa), naSecullum, semPonto, pelaMetade }, contam.flatMap((x) => (x.espelho ? [x.espelho] : [])));
}
