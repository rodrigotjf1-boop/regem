import { sql, type SQL } from 'drizzle-orm';
import { dataNoFusoDaLoja } from '../../common/data';
import { VINCULOS_DE_EMPREGADO } from '../colaborador/vinculo';
import { mesesDoExame, ultimoExame } from '../saude-trabalho/contas-da-saude';
import { comoEstaNaEquipe } from '../saude-trabalho/quem-esta-na-equipe';
import { EXAME } from '../saude-trabalho/regras-da-saude';
import { lerEquipeDaSaude } from '../saude-trabalho/saude-trabalho.leitura';
import { emMs, linhas, listaPg, ufDaLoja, versaoDoQueViu, type Executor, type LojaDaCozinha } from './alimentos.comum';
import { QUEM_CHAMA, type QuemChama } from './caso-contas';
import { contaDaPessoa, MESES_DO_TREINO, regraDaEquipe, type ContaDaPessoa, type Curso, type MesesDoTreino, type RegraDaEquipe } from './equipe-contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A EQUIPE DA COZINHA COMO O BANCO A CONHECE (fase S3), numa loja só e na forma que as contas pedem. É a única leitura dela: a aba, a gaveta,
// as gravações, a pasta do fiscal e o Mister leem por aqui.
//
// QUEM ENTRA: quem trabalha hoje numa função que a loja disse que mexe com a comida, e quem responde pela cozinha, seja qual for a função. O
// curso é de todos eles, também de quem presta serviço. A data do exame é a da Saúde e segurança (SST-2), que só a guarda de quem é
// empregado: de quem não é, a coluna diz isso em vez de cobrar uma data que não tem onde entrar.
//
// FUNÇÃO QUE NINGUÉM RESPONDEU não vira palpite: vai em `semResposta`, com o nome de quem está nela.

// ─── Os ajustes da loja ──────────────────────────────────────────────────────

export interface AjustesDaLoja {
  /** Quem responde pela cozinha. */
  responsavelId: string | null;
  repetir: MesesDoTreino;
  cursoOnde: string | null;
  lerAnvisa: boolean;
  quemChama: QuemChama;
  /** A versão vista; '0' = a loja ainda não salvou nada. */
  versao: string;
}
export const AJUSTES_DE_FABRICA: AjustesDaLoja = { responsavelId: null, repetir: 12, cursoOnde: null, lerAnvisa: true, quemChama: 'gerente', versao: '0' };

export async function lerAjustesDaLoja(ex: Executor, tenantId: string, lojaId: string): Promise<AjustesDaLoja> {
  const [l] = linhas(
    await ex.execute(sql`
      select responsavel_id::text as responsavel, repetir_meses as repetir, curso_onde as onde, ler_anvisa as ler, quem_chama as quem, ${emMs(sql`atualizado_em`)} as em
        from alimentos_config where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid`),
  );
  if (!l) return { ...AJUSTES_DE_FABRICA };
  const repetir = Number(l.repetir) as MesesDoTreino;
  return {
    responsavelId: l.responsavel ?? null, repetir: MESES_DO_TREINO.includes(repetir) ? repetir : 12, cursoOnde: l.onde ?? null, lerAnvisa: l.ler !== false,
    quemChama: QUEM_CHAMA.includes(l.quem) ? l.quem : 'gerente', versao: String(l.em),
  };
}

/** Quem pode responder pela cozinha: quem trabalha hoje na loja, quem ainda não tem loja no cadastro e os presidentes. */
export interface Candidato {
  id: string;
  nome: string;
  funcao: string;
}
export async function lerCandidatos(ex: Executor, tenantId: string, lojaId: string, hoje: string): Promise<Candidato[]> {
  return linhas(
    await ex.execute(sql`
      select c.id::text as id, btrim(c.nome) as nome, coalesce(btrim(f.nome), '') as funcao, c.status, to_char(c.desligamento_data, 'YYYY-MM-DD') as "saiuEm", (c.desligado_em is not null) as encerrou
        from colaborador c
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null
         and (c.unidade_id = ${lojaId}::uuid or c.unidade_id is null or coalesce(pa.nivel, f.categoria::text, 'execucao') = 'presidente')`),
  )
    .filter((l) => trabalhaHoje(l, hoje))
    .map((l) => ({ id: String(l.id), nome: String(l.nome ?? ''), funcao: String(l.funcao) }))
    .sort((a, b) => alfabetica.compare(a.nome, b.nome) || (a.id < b.id ? -1 : 1));
}
const trabalhaHoje = (l: any, hoje: string): boolean =>
  comoEstaNaEquipe({ status: l.status, excluida: false, saiuEm: l.saiuEm ?? null, encerrouOAcesso: l.encerrou, admissao: null, admissaoInformada: false }, hoje).estado === 'trabalha';

// ─── A equipe ────────────────────────────────────────────────────────────────

export interface CursoLido extends Curso {
  id: string;
  escola: string | null;
  por: string | null;
  em: number;
}
/** A última vez que o curso foi mandado para Tarefas, e ainda não chegou nenhum. */
export interface CursoMandado {
  onde: string | null;
  prazo: string | null;
  paraODia: string;
  em: number;
  por: string | null;
}
export interface PessoaDaAba {
  id: string;
  nome: string;
  funcao: string;
  funcaoId: string | null;
  nivel: string;
  empregado: boolean;
  responde: boolean;
  /** Do mais antigo ao mais novo. */
  cursos: CursoLido[];
  exame: string | null;
  mesesDoExame: number;
  conta: ContaDaPessoa;
  /** Está fora da comida hoje. */
  fora: { id: string; desde: number; quem: string | null } | null;
  mandado: CursoMandado | null;
  /** O que a pessoa viu do curso e do dia: mudou, ela confere de novo antes de gravar (V141). */
  versao: string;
  /** A versão que a rota do exame da Saúde e segurança confere. Nula: a data do exame dela não entra lá. */
  versaoNaSaude: string | null;
}
/** Uma função que ninguém disse se mexe com a comida, com quem está nela. Sem id: a pessoa está sem função no cadastro. */
export interface FuncaoSemResposta {
  id: string | null;
  nome: string;
  pessoas: string[];
}
export interface EquipeDaLoja {
  loja: LojaDaCozinha;
  uf: string | null;
  hoje: string;
  regra: RegraDaEquipe;
  ajustes: AjustesDaLoja;
  /** Em ordem de nome. */
  pessoas: PessoaDaAba[];
  semResposta: FuncaoSemResposta[];
  /** Alguma função já foi respondida: sem isso, a tela começa pela pergunta. */
  jaDisse: boolean;
}

interface Cru {
  id: string;
  nome: string;
  funcaoId: string | null;
  funcao: string;
  nivel: string;
  empregado: boolean;
  exame: string | null;
  mesesDoExame: number;
  versaoNaSaude: string | null;
}
export interface QuemVe {
  tenantId: string;
  presidente: boolean;
}

const alfabetica = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

/** `pessoa`: só esta, para a gaveta e as gravações. */
export async function lerEquipeDaLoja(ex: Executor, v: QuemVe, loja: LojaDaCozinha, agora: Date, pessoa?: string): Promise<EquipeDaLoja> {
  const T = sql`${v.tenantId}::uuid`;
  const hoje = dataNoFusoDaLoja(agora, loja.fuso);
  const uf = await ufDaLoja(ex, v.tenantId, loja.id);
  const ajustes = await lerAjustesDaLoja(ex, v.tenantId, loja.id);
  const regra = regraDaEquipe(uf, hoje, ajustes.repetir);
  const mexem = new Map(linhas(await ex.execute(sql`select funcao_id::text as id, mexe from alimentos_funcao where tenant_id = ${T}`)).map((l) => [String(l.id), l.mexe === true]));

  const daSaude = async (unidade: string | null, ids?: string[]): Promise<Cru[]> => {
    const e = await lerEquipeDaSaude(ex, { tenantId: v.tenantId, unidade, presidente: v.presidente }, agora, ids);
    return e.pessoas.map((x) => ({
      id: x.p.id, nome: x.p.nome, funcaoId: x.funcaoId, funcao: x.p.funcao, nivel: x.nivel, empregado: true, exame: ultimoExame(x.p)?.dia ?? null,
      mesesDoExame: x.p.grupo ? mesesDoExame(x.p.grupo, { ajuste: e.ajustes, pede: e.pede }) : EXAME.mesesComRisco, versaoNaSaude: x.versao,
    }));
  };
  /** Quem não é empregado (presta serviço, ou é o dono): o cadastro diz se trabalha hoje. O dono só entra se responde pela cozinha. */
  const deFora = async (onde: SQL): Promise<Cru[]> =>
    linhas(
      await ex.execute(sql`
        select c.id::text as id, c.nome, c.funcao_id::text as "funcaoId", coalesce(f.nome, '') as funcao, coalesce(pa.nivel, f.categoria::text, 'execucao') as nivel, c.status,
               to_char(c.desligamento_data, 'YYYY-MM-DD') as "saiuEm", (c.desligado_em is not null) as encerrou
          from colaborador c
          left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
          left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
         where c.tenant_id = ${T} and c.deleted_at is null and ${onde}
           and (c.vinculo is null or c.vinculo::text <> all(${listaPg(VINCULOS_DE_EMPREGADO)}::text[]) or coalesce(pa.nivel, f.categoria::text, 'execucao') = 'presidente')`),
    )
      .filter((l) => trabalhaHoje(l, hoje))
      .filter((l) => l.nivel !== 'presidente' || l.id === ajustes.responsavelId)
      .map((l) => ({
        id: String(l.id), nome: String(l.nome ?? '').trim(), funcaoId: l.funcaoId ?? null, funcao: String(l.funcao).trim(), nivel: String(l.nivel), empregado: false, exame: null,
        mesesDoExame: EXAME.mesesComRisco, versaoNaSaude: null,
      }));

  const so = pessoa ? sql`c.id = ${pessoa}::uuid and ` : sql``;
  const todos = [...(await daSaude(loja.id, pessoa ? [pessoa] : undefined)), ...(await deFora(sql`${so}(c.unidade_id = ${loja.id}::uuid or c.unidade_id is null)`))];
  // Quem responde pode estar no cadastro de outra loja: responde por esta do mesmo jeito.
  const { responsavelId } = ajustes;
  if (responsavelId && !todos.some((x) => x.id === responsavelId) && (!pessoa || pessoa === responsavelId))
    todos.push(...(await daSaude(null, [responsavelId])), ...(await deFora(sql`c.id = ${responsavelId}::uuid`)));

  const responde = (x: Cru): boolean => x.id === responsavelId;
  const daComida = todos.filter((x) => responde(x) || (x.funcaoId !== null && mexem.get(x.funcaoId) === true));
  const mudas = new Map<string, FuncaoSemResposta>();
  for (const x of todos) {
    if (responde(x) || (x.funcaoId !== null && mexem.has(x.funcaoId))) continue;
    const f = mudas.get(x.funcaoId ?? '') ?? { id: x.funcaoId, nome: x.funcao || 'Sem função no cadastro', pessoas: [] };
    f.pessoas.push(x.nome);
    mudas.set(x.funcaoId ?? '', f);
  }

  const ids = sql`any(${listaPg(daComida.map((x) => x.id))}::uuid[])`;
  const [cursos, fora, mandados] = daComida.length
    ? [
        porPessoa(
          linhas(
            await ex.execute(sql`
              select id::text as id, colaborador_id::text as pessoa, to_char(dia, 'YYYY-MM-DD') as dia, horas::float8 as horas, certificado, escola, anotado_por_nome as por, ${emMs(sql`anotado_em`)} as em
                from sst_curso where tenant_id = ${T} and colaborador_id = ${ids} and desfeito_em is null order by dia, ordem`),
          ),
          (l): CursoLido => ({ id: l.id, dia: l.dia, horas: Number(l.horas), certificado: l.certificado === true, escola: l.escola ?? null, por: l.por ?? null, em: Number(l.em) }),
        ),
        porPessoa(
          linhas(
            await ex.execute(sql`
              select id::text as id, colaborador_id::text as pessoa, tirado_por_nome as quem, ${emMs(sql`tirado_em`)} as desde
                from alimentos_fora_da_comida where tenant_id = ${T} and colaborador_id = ${ids} and dia = ${hoje}::date and voltou_em is null`),
          ),
          (l) => ({ id: String(l.id), desde: Number(l.desde), quem: (l.quem ?? null) as string | null }),
        ),
        porPessoa(
          linhas(
            await ex.execute(sql`
              select distinct on (m.colaborador_id) m.colaborador_id::text as pessoa, m.onde, to_char(m.prazo, 'YYYY-MM-DD') as prazo, to_char(m.para_o_dia, 'YYYY-MM-DD') as para,
                     ${emMs(sql`m.mandado_em`)} as em, m.mandado_por_nome as por
                from alimentos_mandado m
               where m.tenant_id = ${T} and m.colaborador_id = ${ids} and m.o_que = 'curso'
                 and not exists (select 1 from sst_curso k where k.tenant_id = m.tenant_id and k.colaborador_id = m.colaborador_id and k.desfeito_em is null and k.anotado_em >= m.mandado_em)
               order by m.colaborador_id, m.ordem desc`),
          ),
          (l): CursoMandado => ({ onde: l.onde ?? null, prazo: l.prazo ?? null, paraODia: l.para, em: Number(l.em), por: l.por ?? null }),
        ),
      ]
    : [ninguem<CursoLido>, ninguem<{ id: string; desde: number; quem: string | null }>, ninguem<CursoMandado>];

  const pessoas = daComida.map((x): PessoaDaAba => {
    const os = cursos(x.id);
    const [saiu = null] = fora(x.id);
    const [mandado = null] = mandados(x.id);
    return {
      ...x, responde: responde(x), cursos: os, fora: saiu, mandado,
      conta: contaDaPessoa({ responde: responde(x), cursos: os, exame: x.exame, mesesDoExame: x.mesesDoExame, empregado: x.empregado }, regra, hoje),
      versao: versaoDoQueViu([x.id, os.map((c) => [c.id, c.certificado]), saiu?.id ?? null]),
    };
  });
  return {
    loja, uf, hoje, regra, ajustes, jaDisse: mexem.size > 0,
    pessoas: pessoas.sort((a, b) => alfabetica.compare(a.nome, b.nome) || (a.id < b.id ? -1 : 1)),
    semResposta: [...mudas.values()].sort((a, b) => alfabetica.compare(a.nome, b.nome)).map((f) => ({ ...f, pessoas: f.pessoas.sort(alfabetica.compare) })),
  };
}

const ninguem = <T>(_id: string): T[] => [];
function porPessoa<T>(lidas: any[], fazer: (l: any) => T): (id: string) => T[] {
  const r = new Map<string, T[]>();
  for (const l of lidas) r.set(String(l.pessoa), [...(r.get(String(l.pessoa)) ?? []), fazer(l)]);
  return (id) => r.get(id) ?? [];
}
