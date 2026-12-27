import { sql } from 'drizzle-orm';
import { cnpjLimpo, cnpjValido, raizDoCnpj } from '../../common/cnpj';
import { dataNoFusoDaLoja } from '../../common/data';
import type { DrizzleDB } from '../../db/drizzle.module';
import { VINCULOS_DE_EMPREGADO } from '../colaborador/vinculo';
import { micros } from '../contas-a-pagar/conta-agora';
import { inteiro, linhas, listaPg, type Executor, type QuemFaz } from '../contas-a-pagar/contas.comum';
import { dadosDaLoja, lerDadosDasLojas } from '../fiscal-conferencia/fiscal-conferencia.leitura';
import { feriadosDaCidade } from '../perfil-cliente/feriados-da-cidade';
import { FRASE_SEM_REGRA, proximaData, regraDoLugar, type RegraEscolhida } from '../vencimento-regras/vencimento-regras';
import type { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { nomeDeQuem } from './agenda.comum';
import { EMPRESA, EMPRESA_TODA, regimeDaEmpresa, type Regime } from './agenda.regras';
import { lojasEscritas } from './agenda.textos';
import { OBRIGACOES, TEXTO_DA_PERGUNTA, type Pergunta, type Tipo } from './obrigacoes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A EMPRESA É, para a agenda: as lojas e de que CNPJ é cada uma, o regime, quem está na folha, os feriados da cidade, a data da taxa da
// prefeitura, os ajustes e o que se perguntou uma vez. Nada disto é digitado aqui: vem da configuração fiscal, dos colaboradores, das
// admissões e de Vencimentos, pelas mesmas leituras das outras telas.


export type LojaLida = { id: string; nome: string; fuso: string | null; hoje: string; saiu: boolean };
export type LojaDaAgenda = {
  id: string;
  nome: string;
  fuso: string | null;
  /** O dia de hoje no fuso dela. */
  hoje: string;
  /** De que empresa ela é: `empresa` ou a raiz do CNPJ. */
  empresa: string;
  cnpj: string | null;
  /** Quem recebe pela folha do mês. */
  pessoas: number;
  /** Quem tem carteira assinada, com o intermitente, que recebe a cada turno: é por ele que há FGTS e eSocial. */
  empregados: number;
  /** A soma dos salários das admissões feitas pelo Regem, só quando cobre a folha inteira da loja. */
  folhaDasAdmissoes: number | null;
  feriados: string[];
  taxa: DatasDaTaxa;
};
export type EmpresaDaAgenda = {
  lugar: string;
  /** "Empresa toda" ou, com mais de uma empresa na conta, "Empresa de Centro e Praia". */
  escopo: string;
  cnpj: string | null;
  regime: Regime;
  /** O dela é o da loja mais antiga. */
  fuso: string | null;
  hoje: string;
  /** Com quem não está em loja nenhuma. */
  empregados: number;
  lojas: LojaDaAgenda[];
  /** A loja da matriz ou, sem ela aberta, a mais antiga: é por ela que a guia da empresa toda entra em Contas a pagar. */
  matriz: string;
};
export type Cadastro = { lojas: LojaDaAgenda[]; empresas: EmpresaDaAgenda[] };

/** Na ordem em que nasceram: a mais antiga primeiro. A que já saiu conta só para dizer qual é a empresa principal. */
export async function lerLojas(ex: Executor, tenantId: string, agora: Date): Promise<LojaLida[]> {
  return linhas(
    await ex.execute(sql`
      select id::text as id, nome, timezone as fuso, deleted_at is not null as saiu from unidade where tenant_id = ${tenantId}::uuid order by created_at, id`),
  ).map((l) => ({ id: l.id, nome: String(l.nome ?? ''), fuso: l.fuso ?? null, hoje: dataNoFusoDaLoja(agora, l.fuso), saiu: !!l.saiu }));
}

/**
 * De que empresa é cada loja. A principal é a da loja mais antiga com CNPJ, também a que já saiu: a empresa não troca de lugar quando uma
 * loja fecha. A loja sem CNPJ fica com a principal.
 */
export function empresaDeCadaLoja(lojas: readonly { id: string; cnpj: string | null }[]): Map<string, string> {
  const principal = raizDoCnpj(lojas.find((l) => l.cnpj)?.cnpj);
  return new Map(lojas.map((l) => [l.id, l.cnpj && raizDoCnpj(l.cnpj) !== principal ? raizDoCnpj(l.cnpj) : EMPRESA]));
}

export type DatasDaTaxa = {
  datas: string[];
  /** A data escrita no papel guardado em Vencimentos; as outras são da regra da cidade. */
  papel: string | null;
  /** Por que não há data nenhuma. Nulo: há, ou a loja não paga esta taxa. */
  falta: string | null;
};
/**
 * AO-13: o papel da loja em Vencimentos diz a data do ano dele, e quem o renovou já resolveu os anos de antes. Os anos seguintes, e a loja
 * sem o papel, seguem a regra da cidade.
 */
export function datasDaTaxa(papel: { situacao: string; vence: string | null } | null, escolhida: RegraEscolhida, de: string, ate: string): DatasDaTaxa {
  if (papel?.situacao === 'nao_se_aplica') return { datas: [], papel: null, falta: null };
  const doPapel = papel?.situacao === 'guardado' ? papel.vence : null;
  const { regra } = escolhida;
  const datas = doPapel ? [doPapel] : [];
  if (regra && (regra.prazoTipo === 'dia_fixo' || regra.prazoTipo === 'ultimo_dia_util'))
    for (let ano = Number((doPapel ?? de).slice(0, 4)) + (doPapel ? 1 : 0); ano <= Number(ate.slice(0, 4)); ano++) {
      const dia = proximaData(regra, `${ano - 1}-12-31`);
      if (dia) datas.push(dia);
    }
  return { datas, papel: doPapel, falta: datas.length ? null : FRASE_SEM_REGRA[escolhida.motivo ?? 'sem_regra'] };
}

type Equipe = { loja: string | null; pessoas: number; empregados: number; admissoes: number | null };
/** Quem está na folha de cada loja. O dono nasce "CLT" no cadastro e não recebe salário: quem é presidente fica fora. */
async function lerEquipe(ex: Executor, tenantId: string): Promise<Equipe[]> {
  return linhas(
    await ex.execute(sql`
      with gente as (
        select c.unidade_id, c.vinculo::text <> 'intermitente' as na_folha, a.salario
          from colaborador c
          left join perfil_acesso p on p.id = c.perfil_acesso_id and p.tenant_id = c.tenant_id
          left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
          left join lateral (
            select x.salario_mes_centavos as salario from admissao x
             where x.tenant_id = c.tenant_id and x.colaborador_id = c.id and x.situacao = 'pronta' order by x.pronta_em desc nulls last, x.id limit 1) a on true
         where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status <> 'desligado' and c.vinculo::text = any(${listaPg(VINCULOS_DE_EMPREGADO)}::text[])
           and coalesce(p.nivel, f.categoria::text) is distinct from 'presidente'
      )
      select unidade_id::text as loja, count(*) filter (where na_folha)::int as pessoas, count(*)::int as empregados,
             case when count(*) filter (where na_folha and salario is null) = 0 then sum(salario) filter (where na_folha) end::bigint as admissoes
        from gente group by unidade_id`),
  ).map((l) => ({ loja: l.loja ?? null, pessoas: Number(l.pessoas), empregados: Number(l.empregados), admissoes: inteiro(l.admissoes) }));
}

/** Entre `de` e `ate` (os meses inteiros: o feriado do dia 30 muda a parcela que vence dia 27). */
export async function lerCadastro(
  db: DrizzleDB, regrasDaCidade: Pick<VencimentoRegrasService, 'ligadas' | 'lugaresDasLojas'>, tenantId: string, lidas: readonly LojaLida[], de: string, ate: string,
): Promise<Cadastro> {
  const abertas = lidas.filter((l) => !l.saiu);
  const dados = await lerDadosDasLojas(db, tenantId);
  const fiscal = new Map(lidas.map((l) => {
    const c = dadosDaLoja(dados, l.id).config;
    return [l.id, { cnpj: cnpjValido(c?.cnpj) ? cnpjLimpo(c?.cnpj) : null, crt: inteiro(c?.crt) }];
  }));
  const empresaDe = empresaDeCadaLoja(lidas.map((l) => ({ id: l.id, cnpj: fiscal.get(l.id)?.cnpj ?? null })));
  const equipe = await lerEquipe(db, tenantId);
  const feriados = await feriadosDaCidade(db, tenantId, de, ate);
  const papeis = linhas(
    await db.execute(sql`
      select unidade_id::text as loja, situacao, to_char(vence_em, 'YYYY-MM-DD') as vence from vencimento_papel
       where tenant_id = ${tenantId}::uuid and tipo = 'taxa_prefeitura' and apagado_em is null and substituido_em is null order by vence_em desc nulls last, id`),
  );
  const regras = await regrasDaCidade.ligadas();
  const lugares = await regrasDaCidade.lugaresDasLojas(tenantId, abertas.map((l) => l.id), regras);

  // Quem não está em loja nenhuma: na empresa de uma loja só, é dela; com mais de uma, só a empresa o conta.
  const unica = abertas.length === 1 ? abertas[0].id : null;
  const daLoja = (id: string): Equipe[] => equipe.filter((e) => (e.loja ?? unica) === id);
  const lojas = abertas.map((l): LojaDaAgenda => {
    const gente = daLoja(l.id);
    const somar = (k: 'pessoas' | 'empregados'): number => gente.reduce((s, e) => s + e[k], 0);
    const comFolha = gente.filter((e) => e.pessoas);
    return {
      id: l.id,
      nome: l.nome,
      fuso: l.fuso,
      hoje: l.hoje,
      empresa: empresaDe.get(l.id) ?? EMPRESA,
      cnpj: fiscal.get(l.id)?.cnpj ?? null,
      pessoas: somar('pessoas'),
      empregados: somar('empregados'),
      folhaDasAdmissoes: comFolha.length && comFolha.every((e) => e.admissoes !== null) ? comFolha.reduce((s, e) => s + (e.admissoes as number), 0) : null,
      feriados: feriados(l.id),
      taxa: datasDaTaxa(papeis.find((p) => p.loja === l.id) ?? null, regraDoLugar(regras, 'taxa_prefeitura', lugares.get(l.id)?.lugar ?? null, l.hoje), de, ate),
    };
  });
  const lugaresDaEmpresa = [...new Set(lojas.map((l) => l.empresa))];
  const semLoja = equipe.filter((e) => !(e.loja ?? unica)).reduce((s, e) => s + e.empregados, 0);
  return {
    lojas,
    empresas: lugaresDaEmpresa.map((lugar) => {
      const dela = lojas.filter((l) => l.empresa === lugar);
      return {
        lugar,
        escopo: lugaresDaEmpresa.length === 1 ? EMPRESA_TODA : `Empresa de ${lojasEscritas(dela.map((l) => l.nome))}`,
        cnpj: dela.find((l) => l.cnpj)?.cnpj ?? null,
        regime: regimeDaEmpresa(dela.map((l) => fiscal.get(l.id)?.crt ?? null)),
        fuso: dela[0].fuso,
        hoje: dela[0].hoje,
        empregados: dela.reduce((s, l) => s + l.empregados, 0) + (lugar === EMPRESA ? semLoja : 0),
        lojas: dela,
        // No CNPJ, as quatro posições depois da raiz dizem o estabelecimento: 0001 é a matriz.
        matriz: (dela.find((l) => l.cnpj?.slice(8, 12) === '0001') ?? dela[0]).id,
      };
    }),
  };
}

// ─── O que ela tem de verdade ─────────────────────────────────────────────────────────────────────

/** O que se respondeu uma vez, pelo lugar e pela pergunta. */
export type Resposta = { resposta: string; em: string; contadorEm: string | null };
export type Respostas = ReadonlyMap<string, Resposta>;
export const chaveDaPergunta = (lugar: string, pergunta: Pergunta | 'regime'): string => `${lugar}.${pergunta}`;

export async function lerRespostas(ex: Executor, tenantId: string): Promise<Map<string, Resposta>> {
  return new Map(
    linhas(
      await ex.execute(sql`
        select lugar, pergunta, resposta, respondida_em as em, contador_em as "contadorEm" from obrigacao_pergunta where tenant_id = ${tenantId}::uuid`),
    ).map((l) => [chaveDaPergunta(l.lugar, l.pergunta), {
      resposta: l.resposta, em: new Date(l.em).toISOString(), contadorEm: l.contadorEm ? new Date(l.contadorEm).toISOString() : null,
    }]),
  );
}

export const disseSim = (r: Respostas, lugar: string, pergunta: Pergunta): boolean => r.get(chaveDaPergunta(lugar, pergunta))?.resposta === 'sim';

/** O que só existe para quem tem alguém de carteira assinada. */
const DA_FOLHA: ReadonlySet<Tipo> = new Set<Tipo>(['esocial', 'fgts', 'inss_ir', 'dctfweb', 'dctfweb_13', 'inss_13']);
/** O imposto só aparece no regime que a agenda cobre: em outro, a data dele seria a de quem está no Simples. */
export function aEmpresaTem(tipo: Tipo, e: EmpresaDaAgenda, r: Respostas): boolean {
  const { pergunta } = OBRIGACOES[tipo];
  return e.regime.cobre && (!pergunta || disseSim(r, e.lugar, pergunta)) && (!DA_FOLHA.has(tipo) || e.empregados > 0);
}
export function aLojaTem(tipo: Tipo, l: LojaDaAgenda, r: Respostas): boolean {
  const { pergunta } = OBRIGACOES[tipo];
  return tipo === 'taxa_prefeitura' ? l.taxa.datas.length > 0 : l.pessoas > 0 && (!pergunta || disseSim(r, l.id, pergunta));
}

export type PerguntaDaAgenda = {
  lugar: string;
  escopo: string;
  pergunta: Pergunta | 'regime';
  texto: string;
  /** Como ela vai na mensagem ao contador. */
  aoContador: string;
  explica: string;
  /** As respostas que valem. No regime é uma só, a de agora: quem discorda muda a configuração fiscal. */
  opcoes: { valor: string; nome: string }[];
  /** Nula: ninguém respondeu ainda. */
  resposta: string | null;
  contadorConfirmou: boolean;
};
const SIM_OU_NAO = [{ valor: 'sim', nome: 'Sim' }, { valor: 'nao', nome: 'Não' }];
/** As perguntas que cabem a esta empresa, respondidas ou não. A confirmação do regime vale para o regime de agora: se ele mudar, volta. */
export function perguntasDaAgenda(c: Cadastro, r: Respostas): PerguntaDaAgenda[] {
  const L: PerguntaDaAgenda[] = [];
  const por = (lugar: string, escopo: string, pergunta: Pergunta): void => {
    const dita = r.get(chaveDaPergunta(lugar, pergunta));
    const { pergunta: texto, explica } = TEXTO_DA_PERGUNTA[pergunta];
    L.push({ lugar, escopo, pergunta, texto, aoContador: texto, explica, opcoes: SIM_OU_NAO, resposta: dita?.resposta ?? null, contadorConfirmou: !!dita?.contadorEm });
  };
  for (const e of c.empresas) {
    if (!e.regime.cobre) continue;
    const dita = r.get(chaveDaPergunta(e.lugar, 'regime'));
    const vale = dita?.resposta === e.regime.codigo;
    L.push({
      lugar: e.lugar, escopo: e.escopo, pergunta: 'regime', texto: `O contador confirma? ${e.regime.frase}.`,
      aoContador: `${e.regime.frase}: está certo?`,
      explica: 'É do regime que saem as datas dos impostos. Ele fica em Financeiro › Configuração.',
      opcoes: [{ valor: e.regime.codigo, nome: 'Está certo' }], resposta: vale ? e.regime.codigo : null, contadorConfirmou: vale && !!dita?.contadorEm,
    });
    por(e.lugar, e.escopo, 'destda');
    por(e.lugar, e.escopo, 'parcelamento');
    if (e.empregados) por(e.lugar, e.escopo, 'consignado');
  }
  for (const l of c.lojas) if (l.pessoas) por(l.id, l.nome, 'parte_variavel');
  return L;
}

// ─── Os ajustes ──────────────────────────────────────────────────────────────────────────────────

export type Ajuste = {
  comecouEm: string;
  diaDaGuia: number;
  misterPergunta: boolean;
  conferirComContador: boolean;
  avisos: Record<string, unknown>;
  /** O contato do contador que o presidente confirmou com o PIN. */
  contador: { quem: string | null; id: string | null; whatsapp: string | null; email: string | null; em: string | null; por: string | null };
  versao: string;
};

export async function lerAjuste(ex: Executor, tenantId: string): Promise<Ajuste | null> {
  const [l] = linhas(
    await ex.execute(sql`
      select to_char(a.comecou_em, 'YYYY-MM-DD') as comecou, a.dia_da_guia as dia, a.mister_pergunta as pergunta, a.conferir_com_contador as confere, a.avisos,
             a.contador_quem as quem, a.contador_id::text as contador, a.contador_whatsapp as whatsapp, a.contador_email as email,
             a.contador_confirmado_em as em, a.contador_confirmado_por_nome as por, ${micros(sql`a.updated_at`)} as versao
        from obrigacao_ajuste a where a.tenant_id = ${tenantId}::uuid`),
  );
  return l
    ? {
        comecouEm: l.comecou, diaDaGuia: Number(l.dia), misterPergunta: !!l.pergunta, conferirComContador: !!l.confere, avisos: l.avisos ?? {},
        contador: { quem: l.quem ?? null, id: l.contador ?? null, whatsapp: l.whatsapp ?? null, email: l.email ?? null, em: l.em ? new Date(l.em).toISOString() : null, por: l.por ?? null },
        versao: String(l.versao),
      }
    : null;
}

/** O dia em que a agenda foi aberta pela primeira vez: o que venceu antes não é cobrado. Uma instrução só: dois acessos juntos gravam um. */
export async function comecar(ex: Executor, quem: QuemFaz, hoje: string): Promise<void> {
  await ex.execute(sql`
    with novo as (
      insert into obrigacao_ajuste (tenant_id, comecou_em) values (${quem.tenantId}::uuid, ${hoje}::date) on conflict (tenant_id) do nothing returning tenant_id
    )
    insert into obrigacao_evento (tenant_id, acao, quem_id, quem_nome, perfil)
    select novo.tenant_id, 'comecou', ${quem.colaboradorId}::uuid, ${nomeDeQuem(quem)}, ${quem.categoria} from novo`);
}
