import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso, dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { VINCULOS_DE_EMPREGADO } from '../colaborador/vinculo';
import { experienciaQueVale, prazosDaExperiencia, SQL_JA_ADMITIDA_ANTES } from '../contrato/experiencia';
import { feriadosNacionais, ocorrencias } from '../perfil-cliente/calendario-regra';
import type { Periodo } from '../ponto/afastamento';
import { diasEntre, somarDias } from './contas-dos-prazos';
import { estadoDosPrazos, QUE_DIZEM_COMO_ESTA, type EstadoDosPrazos } from './eventos-dos-prazos';
import { folgasPelaEscala } from './ferias';
import type { FeriasNaEscala } from './ferias-em-aberto';
import {
  chaveDaExperiencia, chaveDaRescisao, NADA_FEITO, type Contrato, type ExperienciaDela, type LojaDosPrazos, type PassosDaRescisao, type PessoaDosPrazos,
} from './linhas-dos-prazos';
import { linhas, listaPg, versaoDe, type Executor, type Visao } from './prazos-pessoas.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A EQUIPE COMO O BANCO A CONHECE, na forma que as contas dos prazos pedem: uma consulta por assunto para a empresa inteira, nunca uma
// por pessoa. É a única leitura da equipe: a lista, a gaveta, os dados, as férias, a conta da saída e o aviso leem por aqui (V74).
//
// O que quem pede não pode ver NÃO É LIDO: sem `comValores`, o salário, o piso e a proteção nem saem do banco (DP-4).

/** Até quantos dias depois da saída a rescisão de quem ninguém mexeu ainda é lida: o prazo (10) mais os 30 que ela fica na lista, com folga. */
const SAIDA_RECENTE = 60;
/** Até aqui atrás um afastamento ainda pode entrar na soma dos 60 dias. */
const AFASTAMENTO_RECENTE = 120;
/** Com tantos dias de casa a experiência já acabou, com ou sem papel (CLT, art. 445, parágrafo único). */
const FIM_DE_TODA_EXPERIENCIA = 90;

// ─── As lojas, com o dia e os feriados de cada uma ────────────────────────────────────────

export interface Lojas {
  /** Em ordem de nome. */
  todas: LojaDosPrazos[];
  /** A loja de uma pessoa. Quem não tem (ou tem uma que fechou) fica com a única da empresa, ou com os feriados que valem em todas. */
  de(id: string | null): LojaDosPrazos;
  /** O fuso da loja, para a hora de avisar. Nulo: o da operação. */
  fusoDe(id: string | null): string | null;
}

/** Como as frases chamam os feriados do país: "há o feriado de São Jorge no dia seguinte". */
const CURTO: Record<string, string> = {
  'ano-novo': 'Ano-Novo', paixao: 'Sexta-feira Santa', independencia: 'Independência', republica: 'República', 'consciencia-negra': 'Consciência Negra',
};
/** "Feriado municipal de São Jorge" → "São Jorge". */
const semFeriadoDe = (nome: string): string => nome.trim().replace(/^feriado(\s+(municipal|estadual|local|da cidade))?(\s+(de|do|da))?\s+/i, '') || nome.trim();

/** `desde`: o dia mais antigo que quem lê vai olhar, quando ele é de antes dos últimos 90. Os feriados da cidade vêm a partir dele. */
export async function lerLojas(ex: Executor, tenantId: string, agora: Date, desde?: string): Promise<Lojas> {
  const lidas = linhas(
    await ex.execute(sql`select id::text as id, nome, timezone from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by nome, id`),
  );
  const hoje = dataNoFuso(agora);
  const recente = somarDias(hoje, -90);
  const de = desde && desde < recente ? desde : recente;
  const ate = somarDias(hoje, 800);
  const doPais = new Map<string, string>();
  for (let ano = Number(de.slice(0, 4)); ano <= Number(ate.slice(0, 4)); ano++)
    for (const f of feriadosNacionais(ano)) doPais.set(f.dia, CURTO[f.chave.split(':')[2]] ?? f.nome);

  // Os dois cadastros em que a loja diz o que é feriado na cidade dela: Escalas › Feriado / evento e o calendário de eventos.
  const locais = linhas(
    await ex.execute(sql`
      select x.unidade_id::text as loja, x.nome, to_char(x.data, 'YYYY-MM-DD') as de, to_char(coalesce(x.data_fim, x.data), 'YYYY-MM-DD') as ate, 'nao' as repete
        from dia_especial x
       where x.tenant_id = ${tenantId}::uuid and x.tipo = 'feriado' and x.deleted_at is null and x.colaborador_id is null
         and x.data <= ${ate}::date and coalesce(x.data_fim, x.data) >= ${de}::date
      union all
      select x.unidade_id::text, x.nome, to_char(x.dia, 'YYYY-MM-DD'), to_char(x.dia, 'YYYY-MM-DD'), x.repete
        from evento_loja x
       where x.tenant_id = ${tenantId}::uuid and x.tipo = 'feriado_municipal' and x.excluido_em is null
         and x.dia <= ${ate}::date and (x.repete <> 'nao' or x.dia >= ${de}::date)`),
  ).flatMap((x) => {
    const dias: string[] = x.repete === 'nao' ? [] : ocorrencias(x.de, x.repete, de, ate);
    if (x.repete === 'nao') for (let d = x.de > de ? x.de : de; d <= x.ate && d <= ate; d = somarDias(d, 1)) dias.push(d);
    return dias.map((dia) => ({ loja: x.loja as string | null, dia, nome: semFeriadoDe(String(x.nome ?? '')) }));
  });

  // A empresa de uma loja só não separa: o feriado dela é o de todas.
  const soUma = lidas.length === 1;
  const montar = (id: string | null, nome: string, fuso: string | null): LojaDosPrazos => {
    const dela = locais.filter((f) => soUma || !f.loja || f.loja === id);
    return {
      id, nome, hoje: fuso ? dataNoFusoDaLoja(agora, fusoValido(fuso)) : hoje,
      feriados: new Map([...dela.map((f) => [f.dia, f.nome] as const), ...doPais]),
      feriadosDaCidade: [...new Set(dela.map((f) => f.dia))].sort(),
    };
  };
  const todas = lidas.map((l) => montar(l.id, String(l.nome ?? ''), l.timezone ?? null));
  const porId = new Map(todas.map((l) => [l.id, l]));
  const semLoja = soUma ? todas[0] : montar(null, '', null);
  const de_ = (id: string | null): LojaDosPrazos => (id ? porId.get(id) : undefined) ?? semLoja;
  const fusos = new Map(lidas.map((l) => [l.id as string, l.timezone ? fusoValido(l.timezone) : null]));
  return { todas, de: de_, fusoDe: (id) => fusos.get(de_(id).id ?? '') ?? null };
}

// ─── Os dados de cada um ──────────────────────────────────────────────────────

/** De onde veio: do contrato feito no Regem, do cadastro do colaborador, digitado aqui ou da planilha da contabilidade. */
export type OrigemDoDado = 'contratacao' | 'cadastro' | 'informado' | 'planilha';
export interface Dado<T> {
  valor: T | null;
  origem: OrigemDoDado | null;
}
export interface DadosDaPessoa {
  admissao: Dado<string>;
  contrato: Dado<Contrato>;
  /** Nulo: quem pede não vê valores, nem fica sabendo se ele foi dito. */
  salario: Dado<number> | null;
  ferias: { ultimas: string | null; nuncaTirou: boolean; origem: OrigemDoDado | null };
}
const dado = <T>(valor: T | null | undefined, origem: OrigemDoDado | null): Dado<T> => (valor == null ? { valor: null, origem: null } : { valor, origem });

/** A versão dos dados como este papel os vê: a do gerente não muda quando o presidente mexe no salário. */
export const versaoDosDados = (id: string, d: DadosDaPessoa): string => versaoDe([id, d.admissao, d.contrato, d.salario, d.ferias]);

export interface PessoaLida {
  p: PessoaDosPrazos;
  loja: LojaDosPrazos;
  /** O nível que vale: o do perfil de acesso, senão o da função. */
  nivel: string;
  funcaoId: string | null;
  dados: DadosDaPessoa;
}

export interface EquipeLida {
  pessoas: PessoaLida[];
  estado: EstadoDosPrazos;
  /** Quem está com o acesso bloqueado e sem desligamento registrado: não dá para saber se ainda trabalha, e fica fora. */
  bloqueados: string[];
  /** Quem tem vínculo de empregado no cadastro e o acesso de presidente: fica fora, como o sócio. Só o presidente fica sabendo. */
  presidentes: string[];
}

/** O contrato de hoje. Nulo: a loja ainda não disse, e pelo tempo de casa ainda pode ser experiência. */
export function contratoDeHoje(dito: Contrato | null, vinculo: string, admissao: string | null, hoje: string): Contrato | null {
  const acabou = admissao !== null && diasEntre(admissao, hoje) >= FIM_DE_TODA_EXPERIENCIA;
  if (dito === 'experiencia') return acabou ? 'clt' : 'experiencia';
  return dito ?? (vinculo === 'intermitente' ? 'intermitente' : acabou ? 'clt' : null);
}

interface Linha { [coluna: string]: any }

function montarPessoa(l: Linha, loja: LojaDosPrazos, comValores: boolean): { p: PessoaDosPrazos; dados: DadosDaPessoa; saiu: boolean } | null {
  // Voltou: o acesso foi encerrado no fim do contrato e a loja o liberou de novo, ou há uma admissão mais nova que a saída.
  const saida: string | null = l.saiu_em ?? null;
  const vivo = !l.excluida && l.status === 'ativo';
  const voltou = saida !== null && vivo && (l.encerrou_o_acesso === true || (l.a_inicio ?? '') > saida);
  const saiu = saida !== null && !voltou;
  if (!saiu && !vivo) return null;
  // Para quem voltou, nada de antes da saída vale: nem o contrato feito no Regem, nem o que a loja disse aqui.
  const deAntes = voltou && l.d_admissao !== null && l.d_admissao <= saida!;
  const vinculoDaAdmissao: string | null = l.a_vinculo && !(voltou && (l.a_inicio ?? '') <= saida!) ? l.a_vinculo : null;
  const inicio: string | null = vinculoDaAdmissao ? (l.a_inicio ?? null) : null;
  // Uma admissão que ainda não chegou ao primeiro dia é da Contratação.
  if (!saiu && vinculoDaAdmissao && l.a_situacao !== 'pronta' && !(inicio && inicio <= loja.hoje) && !l.d_admissao) return null;
  const origem = (o: unknown): OrigemDoDado => (o === 'planilha' ? 'planilha' : 'informado');
  const admissao = inicio ? dado<string>(inicio, 'contratacao') : deAntes ? dado<string>(null, null) : dado<string>(l.d_admissao, origem(l.d_admissao_origem));

  // Quem era intermitente e passou a CLT por aditivo: o cadastro já diz o contrato novo, e o antigo não vale mais.
  const doContrato = vinculoDaAdmissao !== null && !(vinculoDaAdmissao === 'intermitente' && l.vinculo !== 'intermitente');
  const dito: Contrato | null = deAntes ? null : (l.d_contrato ?? null);
  const e = doContrato && vinculoDaAdmissao !== 'intermitente' ? experienciaQueVale(vinculoDaAdmissao!, l.ja_admitida === true, inicio, envelopeDe(l)) : null;
  const contrato: Contrato | null = doContrato
    ? vinculoDaAdmissao === 'intermitente' ? 'intermitente' : e && loja.hoje <= e.fimProrrogado ? 'experiencia' : 'clt'
    : contratoDeHoje(dito, l.vinculo, admissao.valor, loja.hoje);
  const origemDoContrato: OrigemDoDado = doContrato ? 'contratacao' : dito ? origem(l.d_contrato_origem) : 'cadastro';
  const salario = !comValores
    ? null
    : doContrato
      ? dado<number>(l.a_salario === null ? null : Number(l.a_salario), 'contratacao')
      : dado<number>(deAntes || l.d_salario === null ? null : Number(l.d_salario), origem(l.d_salario_origem));

  const feriasDeAntes = deAntes || (l.d_ferias !== null && admissao.valor !== null && l.d_ferias < admissao.valor);
  const ultimas: string | null = feriasDeAntes ? null : (l.d_ferias ?? null);
  const nuncaTirou = !deAntes && l.d_nunca_tirou === true;
  const licenca = l.d_licenca_certa ?? l.d_licenca_prevista ?? null;
  return {
    saiu,
    dados: { admissao, contrato: dado(contrato, origemDoContrato), salario, ferias: { ultimas, nuncaTirou, origem: ultimas || nuncaTirou ? origem(l.d_ferias_origem) : null } },
    p: {
      id: l.id, nome: String(l.nome ?? '').trim(), funcao: String(l.funcao ?? '').trim(), contrato, admissao: admissao.valor, salario: salario?.valor ?? null,
      experiencia: e
        ? { fim1: e.fimPrimeiro, fim2: e.fimProrrogado, renovaSozinha: true, renovada: false, encerraEm: null, ficaDepoisDe: null }
        : !doContrato && dito === 'experiencia' && admissao.valor
          ? { ...fimDeCadaParte(admissao.valor), renovaSozinha: false, renovada: false, encerraEm: null, ficaDepoisDe: null }
          : null,
      ultimasFerias: ultimas, nuncaTirou, naEscala: [], saiuEm: saiu ? saida : null, rescisao: NADA_FEITO, folgas: null, afastamentos: [],
      licenca: licenca ? { dia: licenca, certa: l.d_licenca_certa !== null, anotadaEm: l.d_licenca_anotada } : null,
      protegidaAte: l.d_protegida ?? null, piso: null,
    },
  };
}
const envelopeDe = (l: Linha): Record<string, unknown> | undefined =>
  l.env_existe !== true ? undefined : l.env_tem_chave === true ? { experiencia: l.env_experiencia ?? null } : {};
const fimDeCadaParte = (admissao: string): Pick<ExperienciaDela, 'fim1' | 'fim2'> => {
  const e = prazosDaExperiencia(admissao);
  return { fim1: e.fimPrimeiro, fim2: e.fimProrrogado };
};

/** A experiência com o que a loja já respondeu. A pessoa informada depois do 45º dia está na segunda parte. */
function comAsRespostas(id: string, x: ExperienciaDela, estado: EstadoDosPrazos): ExperienciaDela {
  const no1 = estado.experiencia.get(chaveDaExperiencia(id, x.fim1));
  const no2 = estado.experiencia.get(chaveDaExperiencia(id, x.fim2));
  const ditoEm = estado.contratoDitoEm.get(id);
  return {
    ...x,
    renovada: no1 === 'renovou' || (!x.renovaSozinha && ditoEm !== undefined && ditoEm > x.fim1 && no1 !== 'normal'),
    encerraEm: no2 === 'encerra' ? x.fim2 : no1 === 'encerra' ? x.fim1 : null,
    ficaDepoisDe: no2 === 'fica' ? x.fim2 : no1 === 'segue' || no1 === 'normal' ? x.fim1 : null,
  };
}

// ─── O piso de cada função ─────────────────────────────────────────────────────

/** O piso anotado em Pessoas › Contratação › Ajustes: é o único lugar dele. */
export interface PisoAnotado {
  funcao: string;
  /** Nula: vale em todas. */
  loja: string | null;
  centavos: number;
  desde: string;
}
/** Todos, com os que ainda vão começar, do maior ao menor. Só para quem vê valores. */
export async function lerPisos(ex: Executor, tenantId: string): Promise<PisoAnotado[]> {
  return linhas(
    await ex.execute(sql`
      select funcao_id::text as funcao, unidade_id::text as loja, valor_mes, to_char(vigencia_inicio, 'YYYY-MM-DD') as desde
        from funcao_piso where tenant_id = ${tenantId}::uuid and excluido_em is null
       order by valor_mes desc, vigencia_inicio desc, id`),
  ).map((x): PisoAnotado => ({ funcao: x.funcao, loja: x.loja ?? null, centavos: Math.round(Number(x.valor_mes) * 100), desde: x.desde }));
}
/** O maior que vale neste dia para a função naquela loja: a mesma escolha de `maiorPisoNaData`, da Contratação. */
export const pisoDaFuncao = (pisos: readonly PisoAnotado[], funcao: string | null, loja: string | null, dia: string): PisoAnotado | null =>
  (funcao && pisos.find((x) => x.funcao === funcao && x.desde <= dia && (!x.loja || x.loja === loja))) || null;

/**
 * A equipe que quem pede vê: quem trabalha hoje, com vínculo de empregado, e quem saiu e ainda tem a rescisão. O sócio (nível
 * presidente) não tem prazo nenhum aqui, mas quem está no cadastro como empregado não some calado: vai em `presidentes`. `pessoas`: só estas.
 */
export async function lerEquipe(ex: Executor, v: Visao, lojas: Lojas, agora: Date, pessoas?: readonly string[]): Promise<EquipeLida> {
  const hoje = dataNoFuso(agora);
  const t = sql`${v.tenantId}::uuid`;
  const soComValores = (coluna: SQL): SQL => (v.comValores ? coluna : sql`null`);
  const dia = (coluna: SQL): SQL => sql`to_char(${coluna}, 'YYYY-MM-DD')`;
  const lidas = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.nome, c.unidade_id::text as loja_id, c.vinculo::text as vinculo, c.status, (c.deleted_at is not null) as excluida,
             (c.desligado_em is not null) as encerrou_o_acesso, ${dia(sql`c.desligamento_data`)} as saiu_em,
             c.funcao_id::text as funcao_id, f.nome as funcao, coalesce(pa.nivel, f.categoria::text, 'execucao') as nivel,
             ${dia(sql`d.admissao`)} as d_admissao, d.admissao_origem as d_admissao_origem, d.contrato as d_contrato, d.contrato_origem as d_contrato_origem,
             ${soComValores(sql`d.salario_centavos`)} as d_salario, ${soComValores(sql`d.salario_origem`)} as d_salario_origem,
             ${dia(sql`d.ultimas_ferias`)} as d_ferias, d.nunca_tirou as d_nunca_tirou, d.ferias_origem as d_ferias_origem,
             ${soComValores(dia(sql`d.protegida_ate`))} as d_protegida, ${dia(sql`d.licenca_prevista`)} as d_licenca_prevista,
             ${dia(sql`d.licenca_certa`)} as d_licenca_certa, ${dia(sql`d.licenca_anotada_em`)} as d_licenca_anotada,
             a.vinculo as a_vinculo, a.situacao as a_situacao, ${dia(sql`a.data_inicio`)} as a_inicio, ${soComValores(sql`a.salario_mes_centavos`)} as a_salario,
             ${SQL_JA_ADMITIDA_ANTES} as ja_admitida,
             (env.id is not null) as env_existe, coalesce(env.tem_chave, false) as env_tem_chave, env.experiencia as env_experiencia
        from colaborador c
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
        left join prazo_pessoa_dados d on d.colaborador_id = c.id and d.tenant_id = c.tenant_id
        left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
        left join lateral (
          select x.* from admissao x where x.tenant_id = c.tenant_id and x.colaborador_id = c.id and x.situacao <> 'encerrada'
           order by x.data_inicio desc nulls last, x.id limit 1) a on true
        left join lateral (
          select ce.id, (ce.conteudo ? 'experiencia') as tem_chave, ce.conteudo -> 'experiencia' as experiencia
            from contrato_envelope ce
           where ce.admissao_id = a.id and ce.tenant_id = c.tenant_id and ce.tipo = 'admissao' and ce.situacao not in ('cancelado', 'vencido')
           order by ce.created_at desc, ce.id limit 1) env on true
       where c.tenant_id = ${t} ${sqlUnidadeOuRede('c.unidade_id', v.unidade)}
         ${pessoas ? sql`and c.id = any(${listaPg(pessoas)}::uuid[])` : sql``}
         and c.vinculo::text = any(${listaPg(VINCULOS_DE_EMPREGADO)}::text[])
         ${v.comValores ? sql`` : sql`and coalesce(pa.nivel, f.categoria::text, 'execucao') <> 'presidente'`}
         and (c.deleted_at is null
              or (c.desligamento_data is not null
                  and (c.desligamento_data >= ${somarDias(hoje, -SAIDA_RECENTE)}::date
                       or exists (select 1 from prazo_pessoa_evento e where e.tenant_id = c.tenant_id and e.colaborador_id = c.id and e.tipo = 'rescisao'))))
       order by c.nome, c.id`),
  );

  const bloqueados: string[] = [];
  const presidentes: string[] = [];
  const achadas: PessoaLida[] = [];
  for (const l of lidas) {
    const loja = lojas.de(l.loja_id);
    const x = montarPessoa(l, loja, v.comValores);
    if (l.nivel === 'presidente') {
      if (x && !x.saiu) presidentes.push(x.p.nome);
    } else if (x) achadas.push({ p: x.p, loja, nivel: String(l.nivel), funcaoId: l.funcao_id, dados: x.dados });
    else if (!l.excluida && l.status !== 'ativo') bloqueados.push(String(l.nome ?? '').trim());
  }
  const ids = sql`any(${listaPg(achadas.map((x) => x.p.id))}::uuid[])`;
  // Os eventos da convenção são da empresa: valem também quando não há ninguém na equipe.
  const estado = await lerEstado(ex, v.tenantId, ids);
  if (!achadas.length) return { pessoas: [], estado, bloqueados, presidentes };

  const escalas = porPessoa(
    linhas(
      await ex.execute(sql`
        select distinct on (r.colaborador_id) r.colaborador_id::text as pessoa, r.jornada_tipo, r.folgas_semana, ${dia(sql`r.data_inicio`)} as inicio
          from escala_regra r
         where r.tenant_id = ${t} and r.colaborador_id = ${ids} and r.deleted_at is null and r.ativo
         -- A de hoje; sem ela, a próxima; sem ela, a última.
         order by r.colaborador_id, (r.data_inicio <= ${hoje}::date and coalesce(r.data_fim, ${hoje}::date) >= ${hoje}::date) desc,
                  (r.data_inicio > ${hoje}::date) desc, case when r.data_inicio > ${hoje}::date then r.data_inicio end, r.data_inicio desc, r.id`),
    ),
  );
  const ferias = porPessoa(
    linhas(
      await ex.execute(sql`
        select x.colaborador_id::text as pessoa, x.id::text as id, ${dia(sql`x.data`)} as comeca, ${dia(sql`coalesce(x.data_fim, x.data)`)} as termina,
               f.id::text as combinada, f.periodo
          from dia_especial x
          left join prazo_pessoa_ferias f on f.dia_especial_id = x.id and f.tenant_id = x.tenant_id and f.desfeita_em is null
         where x.tenant_id = ${t} and x.colaborador_id = ${ids} and x.tipo = 'ferias' and x.deleted_at is null
         order by x.data, x.id`),
    ),
  );
  const afastamentos = porPessoa(
    linhas(
      await ex.execute(sql`
        select a.colaborador_id::text as pessoa, ${dia(sql`a.primeiro_dia`)} as primeiro_dia, a.dias
          from ponto_afastamento a
         where a.tenant_id = ${t} and a.colaborador_id = ${ids} and a.primeiro_dia + a.dias >= ${somarDias(hoje, -AFASTAMENTO_RECENTE)}::date
         order by a.primeiro_dia, a.id`),
    ),
  );
  const comprovantes = new Set(
    linhas(await ex.execute(sql`select chave from prazo_pessoa_comprovante where tenant_id = ${t} and colaborador_id = ${ids}`)).map((x) => String(x.chave)),
  );
  const pisos = v.comValores ? await lerPisos(ex, v.tenantId) : [];

  for (const x of achadas) {
    const { p } = x;
    const r = escalas.get(p.id)?.[0];
    const piso = pisoDaFuncao(pisos, x.funcaoId, x.loja.id, hoje);
    x.p = {
      ...p,
      experiencia: p.experiencia && comAsRespostas(p.id, p.experiencia, estado),
      naEscala: (ferias.get(p.id) ?? []).map(
        (f): FeriasNaEscala => ({ id: f.id, comeca: f.comeca, termina: f.termina, combinada: f.combinada ? { id: f.combinada, periodo: Number(f.periodo) } : null }),
      ),
      folgas: r ? folgasPelaEscala({ jornadaTipo: String(r.jornada_tipo), folgasSemana: diasDaSemana(r.folgas_semana), dataInicio: r.inicio }) : null,
      afastamentos: (afastamentos.get(p.id) ?? []).map((a): Periodo => ({ primeiroDia: a.primeiro_dia, dias: Number(a.dias) })),
      rescisao: p.saiuEm ? passosDaRescisao(chaveDaRescisao(p.id, p.saiuEm), estado, comprovantes) : NADA_FEITO,
      piso: piso ? { centavos: piso.centavos, desde: piso.desde } : null,
    };
  }
  return { pessoas: achadas, estado, bloqueados, presidentes };
}

const diasDaSemana = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number) : []);
const passosDaRescisao = (chave: string, estado: EstadoDosPrazos, comprovantes: ReadonlySet<string>): PassosDaRescisao => ({
  ...NADA_FEITO, ...estado.rescisao.get(chave), comComprovante: comprovantes.has(chave),
});
function porPessoa(lidas: Linha[]): Map<string, Linha[]> {
  const r = new Map<string, Linha[]>();
  for (const l of lidas) r.set(l.pessoa, [...(r.get(l.pessoa) ?? []), l]);
  return r;
}

/** O que já foi respondido, dos eventos que ninguém desfez. */
async function lerEstado(ex: Executor, tenantId: string, ids: SQL): Promise<EstadoDosPrazos> {
  const lidos = linhas(
    await ex.execute(sql`
      select e.colaborador_id::text as pessoa, e.chave, e.acao, to_char(e.dia, 'YYYY-MM-DD') as dia, to_char(e.ate, 'YYYY-MM-DD') as ate, e.criado_em
        from prazo_pessoa_evento e
       where e.tenant_id = ${tenantId}::uuid and (e.colaborador_id = ${ids} or e.convencao_id is not null)
         and (e.acao = any(${listaPg(QUE_DIZEM_COMO_ESTA)}::text[]) or (e.acao = 'dados' and 'contrato' = any(e.campos)))
         and not exists (select 1 from prazo_pessoa_evento d where d.desfaz = e.id)
       order by e.ordem`),
  );
  return estadoDosPrazos(
    lidos.map((x) => ({ colaboradorId: x.pessoa, chave: x.chave, acao: x.acao, dia: x.dia, ate: x.ate, em: dataNoFuso(new Date(x.criado_em)) })),
  );
}
