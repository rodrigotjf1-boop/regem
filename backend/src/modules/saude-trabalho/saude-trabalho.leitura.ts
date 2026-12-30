import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso, dataNoFusoDaLoja, somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { VINCULOS_DE_EMPREGADO } from '../colaborador/vinculo';
import type { Periodo } from '../ponto/afastamento';
import type { LojaDosPrazos } from '../prazos-pessoas/linhas-dos-prazos';
import { lerLojas, type Lojas } from '../prazos-pessoas/prazos-pessoas.leitura';
import { contaDaPessoa, desteContrato, type ContaDaPessoa, type Exame, type OQueVale, type PessoaDaSaude } from './contas-da-saude';
import { minuscula } from './frases-da-saude';
import { maquinaNoTexto, PODE_SER_MAQUINA, type Maquina } from './no-titulo';
import { comoEstaNaEquipe, type NaEquipe } from './quem-esta-na-equipe';
import {
  AJUSTES_DE_FABRICA, DE_FABRICA, GRUPOS, TREINOS, type AjustesDaSaude, type Grupo, type MotivoDaTroca, type OQueOGrupoPede, type TipoDeExame, type Treino,
} from './regras-da-saude';
import { linhas, listaPg, versaoDe, type Executor, type Visao } from './saude-trabalho.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A EQUIPE COMO O BANCO A CONHECE, na forma que as contas pedem: uma consulta por assunto para a empresa (ou a loja) inteira, nunca uma por
// pessoa. É a única leitura das datas da equipe (SST-2): a lista, a gaveta, as gravações e o aviso leem por aqui, e quem precisar do treino
// do moedor ou do exame de alguém em outra peça também (`lerEquipeDaSaude` recebe o banco, e a loja no recorte de quem pede).
//
// O que já mora em outro lugar é LIDO de lá, nunca copiado: o exame de entrada, da admissão (só o dia e se pode trabalhar na função: o
// arquivo e o CPF não saem do dossiê); o de saída, da rescisão nos prazos das pessoas; e quem ficou fora, do ponto.

/** Até quantos dias depois da saída o exame de saída ainda é cobrado: o prazo é de 10, e depois de 60 ele é história. */
export const SAIDA_RECENTE = 60;
/** Até quantos dias atrás a loja quer saber quem usou uma máquina sem o treino dela. */
export const USO_RECENTE = 90;

// ─── O que vale para a empresa ───────────────────────────────────────────────

/** Os ajustes da empresa. Sem a linha dela, os de fábrica. */
export async function lerAjustes(ex: Executor, tenantId: string): Promise<AjustesDaSaude> {
  const [l] = linhas(await ex.execute(sql`
    select lembrar, avisar, exames, maquinas, confirma, guardar_anos, maquina_so_treinado, lembrar_pausa, gerente_ve_acidentes, segurar_pressa, canal_denuncia
      from sst_ajuste where tenant_id = ${tenantId}::uuid`));
  if (!l) return { ...AJUSTES_DE_FABRICA };
  return {
    lembrar: l.lembrar, avisar: l.avisar, exames: l.exames, maquinas: l.maquinas, confirma: l.confirma, guardarAnos: Number(l.guardar_anos) as AjustesDaSaude['guardarAnos'],
    maquinaSoTreinado: l.maquina_so_treinado, lembrarPausa: l.lembrar_pausa, gerenteVeAcidentes: l.gerente_ve_acidentes, segurarPressa: l.segurar_pressa,
    canalDenuncia: l.canal_denuncia ?? null,
  };
}

/** O que cada grupo de funções pede: o que o presidente mudou ou, sem isso, o de fábrica. */
export async function lerOQuePede(ex: Executor, tenantId: string): Promise<Record<Grupo, OQueOGrupoPede>> {
  const mudados = new Map(
    linhas(await ex.execute(sql`select grupo, meses, origem, maquinas, equipamento from sst_grupo where tenant_id = ${tenantId}::uuid`)).map((l) => [l.grupo as Grupo, l]),
  );
  const pede = {} as Record<Grupo, OQueOGrupoPede>;
  for (const g of GRUPOS) {
    const l = mudados.get(g);
    pede[g] = l
      ? { nome: DE_FABRICA[g].nome, meses: Number(l.meses), origem: l.origem, treinos: TREINOS.filter((t) => t === 'extintor' || l.maquinas.includes(t)), equipamento: l.equipamento }
      : DE_FABRICA[g];
  }
  return pede;
}

export interface FuncaoLida {
  id: string;
  nome: string;
  /** Nulo: ninguém disse. */
  grupo: Grupo | null;
  /** Foi excluída do cadastro: só serve para dizer de que função era um exame. */
  excluida: boolean;
}
export async function lerFuncoes(ex: Executor, tenantId: string): Promise<Map<string, FuncaoLida>> {
  const lidas = linhas(
    await ex.execute(sql`
      select f.id::text as id, f.nome, g.grupo, (f.deleted_at is not null) as excluida
        from funcao f left join sst_funcao_grupo g on g.funcao_id = f.id and g.tenant_id = f.tenant_id
       where f.tenant_id = ${tenantId}::uuid order by f.nome, f.id`),
  );
  return new Map(lidas.map((l) => [l.id, { id: l.id, nome: String(l.nome ?? '').trim(), grupo: l.grupo ?? null, excluida: l.excluida }]));
}

// ─── O que está anotado de cada pessoa ───────────────────────────────────────

/** Quem anotou e quando. */
interface Anotado {
  por: string | null;
  em: Date;
}
export interface ExameLido extends Exame {
  /** Nulo: não foi anotado aqui, e por isso não se desfaz aqui. */
  id: string | null;
  deOnde: 'aqui' | 'contratacao' | 'rescisao';
  por: string | null;
  em: Date | null;
}
export type ComoConfirmou = 'celular' | 'pagina' | 'papel';
interface Confirmado {
  confirmadoEm: Date | null;
  confirmadoComo: ComoConfirmou | null;
  /** O id da foto do papel assinado, quando há uma. */
  papel: string | null;
}
export interface TreinoLido extends Anotado, Confirmado {
  id: string;
  treino: Treino;
  como: 'leitura' | 'pratica';
  /** Nulo: mandado, e a pessoa ainda não leu. */
  dia: string | null;
  ensinou: string | null;
  licao: number | null;
  ordem: number;
}
export interface EntregaLida extends Anotado, Confirmado {
  id: string;
  peca: string;
  chave: string;
  protecao: boolean;
  ca: string | null;
  dia: string;
  quantidade: number;
  trocaMotivo: MotivoDaTroca | null;
  trocar: { desde: string; motivo: MotivoDaTroca } | null;
}
export interface MudancaLida extends Anotado {
  id: string;
  dia: string;
  funcaoId: string;
}
/** Ela é a pessoa da prevenção de uma loja: a nomeação de agora. */
export interface NomeadaLida {
  id: string;
  de: string;
  documentoId: string | null;
  confirmadoEm: Date | null;
}
/** O último pedido de horário à clínica. */
export interface MarcacaoLida {
  numero: number;
  exame: 'rotina' | 'volta' | 'mudanca';
  paraODia: string;
  clinica: string;
  em: Date;
}

export interface PessoaLida {
  p: PessoaDaSaude;
  conta: ContaDaPessoa;
  loja: LojaDosPrazos;
  /** A loja do cadastro, também a que fechou: é por ela que a tela, e o aviso, decidem qual gerente vê. Nula: todos. */
  lojaDoCadastro: string | null;
  fuso: string;
  /** O nível que vale: o do perfil de acesso, senão o da função. */
  nivel: string;
  funcaoId: string | null;
  temTelefone: boolean;
  /** O fim do contrato anterior, de quem saiu e voltou: o que é de antes não conta mais. */
  voltouDe: string | null;
  /** O último dia já marcado. */
  sai: string | null;
  exames: ExameLido[];
  treinos: TreinoLido[];
  entregas: EntregaLida[];
  mudanca: MudancaLida | null;
  marcacao: MarcacaoLida | null;
  /** As máquinas que ela usou sem o treino, e continua sem: a última vez de cada uma, da mais nova à mais antiga. */
  usos: Array<{ treino: Maquina; dia: string }>;
  nomeada: NomeadaLida | null;
  /** O que a pessoa viu: mudou uma destas, ela confere de novo antes de gravar (V141). */
  versao: string;
}
export interface QuemSaiu {
  id: string;
  nome: string;
  nivel: string;
  loja: LojaDosPrazos;
  lojaDoCadastro: string | null;
  fuso: string;
  saiuEm: string;
  exames: ExameLido[];
  versao: string;
}
export interface EquipeDaSaude {
  ajustes: AjustesDaSaude;
  pede: Record<Grupo, OQueOGrupoPede>;
  funcoes: Map<string, FuncaoLida>;
  lojas: Lojas;
  /** Quem trabalha hoje, com vínculo de empregado, em ordem de nome. */
  pessoas: PessoaLida[];
  /** Quem saiu há pouco: só por causa do exame de saída. */
  sairam: QuemSaiu[];
  /** Com o acesso bloqueado e sem desligamento registrado: fora da lista, com o nome. */
  bloqueados: string[];
  /** No cadastro como empregado e com o acesso de presidente. Só o presidente fica sabendo. */
  presidentes: string[];
}

/** O que vale para as contas de uma loja. */
export const oQueVale = (e: Pick<EquipeDaSaude, 'ajustes' | 'pede'>, loja: Pick<LojaDosPrazos, 'hoje'>): OQueVale => ({ hoje: loja.hoje, ajuste: e.ajustes, pede: e.pede });

/**
 * Os exames destas pessoas, do mais antigo ao mais novo, de onde quer que o dia tenha sido anotado: aqui, na admissão (o de entrada) ou na
 * rescisão (o de saída).
 */
export const sqlDosExames = (t: SQL, pessoas: SQL): SQL => sql`
  select x.colaborador_id::text as pessoa, x.id::text as id, 'aqui' as de_onde, to_char(x.dia, 'YYYY-MM-DD') as dia, x.tipo, x.pode, x.funcao_id::text as funcao, x.ordem,
         x.anotado_por_nome as por, x.anotado_em as em
    from sst_exame x where x.tenant_id = ${t} and x.colaborador_id = ${pessoas} and x.desfeito_em is null
  union all
  select a.colaborador_id::text, null, 'contratacao', to_char(a.aso_data, 'YYYY-MM-DD'), 'entrada', (a.aso_resultado = 'apto'), a.funcao_id::text, 0, null, null
    from admissao a where a.tenant_id = ${t} and a.colaborador_id = ${pessoas} and a.situacao <> 'encerrada' and a.aso_data is not null
  union all
  select e.colaborador_id::text, null, 'rescisao', to_char(e.dia, 'YYYY-MM-DD'), 'saida', null, null, 0, e.quem_nome, e.criado_em
    from prazo_pessoa_evento e
   where e.tenant_id = ${t} and e.colaborador_id = ${pessoas} and e.tipo = 'rescisao' and e.acao = 'exame' and e.dia is not null
     and not exists (select 1 from prazo_pessoa_evento d where d.desfaz = e.id)
   order by 1, dia, ordem`;

/**
 * A nomeação de agora de cada loja: a última que ninguém desfez. Quem deu ciência do papel em Documentos também confirmou que leu.
 * `lojas`: a coluna da loja recebe o filtro de quem lê.
 */
export const sqlDasNomeacoes = (t: SQL, lojas: SQL): SQL => sql`
  select distinct on (x.unidade_id) x.unidade_id::text as loja, x.id::text as id, x.colaborador_id::text as pessoa, c.nome, to_char(x.de, 'YYYY-MM-DD') as de,
         to_char(x.treino_em, 'YYYY-MM-DD') as treino_em, d.id::text as documento, coalesce(x.confirmado_em, s.data) as confirmado_em,
         coalesce(x.confirmado_como, case when s.data is not null then 'celular' end) as confirmado_como, x.anotado_por_nome as por, x.anotado_em as em
    from sst_nomeacao x join colaborador c on c.id = x.colaborador_id and c.tenant_id = x.tenant_id
    left join documento_controlado d on d.id = x.documento_id and d.tenant_id = x.tenant_id and d.deleted_at is null
    left join ciencia s on s.documento_id = d.id and s.colaborador_id = x.colaborador_id and s.versao = d.versao and s.tenant_id = x.tenant_id
   where x.tenant_id = ${t} and x.unidade_id ${lojas} and x.desfeito_em is null
   order by x.unidade_id, x.de desc, x.ordem desc`;

export interface Linha { [coluna: string]: any }
const instante = (v: unknown): Date | null => (v == null ? null : new Date(v as string));
const anotado = (l: Linha): Anotado => ({ por: l.por ?? null, em: instante(l.em)! });
const confirmado = (l: Linha): Confirmado => ({ confirmadoEm: instante(l.confirmado_em), confirmadoComo: l.confirmado_como ?? null, papel: l.papel ?? null });

function porPessoa<T>(lidas: Linha[], fazer: (l: Linha) => T): (id: string) => T[] {
  const r = new Map<string, T[]>();
  for (const l of lidas) r.set(l.pessoa, [...(r.get(l.pessoa) ?? []), fazer(l)]);
  return (id) => r.get(id) ?? [];
}

/** A linha sem o tipo veio de "preencher as datas". Se o mesmo exame foi anotado depois com o tipo, é ela que sobra. */
export const semRepetir = <T extends Pick<Exame, 'dia' | 'tipo'>>(exames: readonly T[]): T[] =>
  exames.filter((e) => e.tipo !== null || !exames.some((o) => o.tipo !== null && o.dia === e.dia));

const dia = (coluna: SQL): SQL => sql`to_char(${coluna}, 'YYYY-MM-DD')`;

/** Uma pessoa do cadastro, e como ela está na equipe no dia de hoje da loja dela. */
export interface NoCadastro {
  l: Linha;
  loja: LojaDosPrazos;
  estado: NaEquipe;
}
/** Até quando para trás uma saída ainda conta, no dia de hoje. */
export const saiuDesde = (agora: Date): string => somarDias(dataNoFuso(agora), -SAIDA_RECENTE);

/**
 * Quem está no cadastro como empregado, em ordem de nome, e como cada um está hoje. É a única régua de quem é da equipe: a lista daqui e a de
 * quem pode ter se machucado saem dela. `quais`: o recorte de quem pede, sobre `c` (o cadastro).
 */
export async function lerCadastro(ex: Executor, v: Pick<Visao, 'tenantId' | 'presidente'>, lojas: Lojas, desde: string, quais: SQL): Promise<NoCadastro[]> {
  const t = sql`${v.tenantId}::uuid`;
  const cadastro = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.nome, c.unidade_id::text as loja_id, un.timezone as fuso, c.status, (c.deleted_at is not null) as excluida,
             (c.desligado_em is not null) as encerrou_o_acesso, ${dia(sql`c.desligamento_data`)} as saiu_em, c.funcao_id::text as funcao_id,
             coalesce(pa.nivel, f.categoria::text, 'execucao') as nivel, (length(regexp_replace(coalesce(c.telefone, ''), '[^0-9]', '', 'g')) >= 10) as tem_telefone,
             (a.id is not null) as tem_admissao, ${dia(sql`a.data_inicio`)} as a_inicio, coalesce(a.situacao = 'pronta', false) as a_pronta, (d.admissao is not null) as d_admissao
        from colaborador c
        left join unidade un on un.id = c.unidade_id and un.tenant_id = c.tenant_id
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
        left join prazo_pessoa_dados d on d.colaborador_id = c.id and d.tenant_id = c.tenant_id
        left join lateral (
          select x.id, x.data_inicio, x.situacao from admissao x where x.tenant_id = c.tenant_id and x.colaborador_id = c.id and x.situacao <> 'encerrada'
           order by x.data_inicio desc nulls last, x.id limit 1) a on true
       where c.tenant_id = ${t} ${quais}
         and c.vinculo::text = any(${listaPg(VINCULOS_DE_EMPREGADO)}::text[])
         ${v.presidente ? sql`` : sql`and coalesce(pa.nivel, f.categoria::text, 'execucao') <> 'presidente'`}
         and (c.deleted_at is null or c.desligamento_data >= ${desde}::date)
       order by c.nome, c.id`),
  );
  return cadastro.map((l) => {
    const loja = lojas.de(l.loja_id);
    const estado = comoEstaNaEquipe(
      {
        status: l.status, excluida: l.excluida, saiuEm: l.saiu_em ?? null, encerrouOAcesso: l.encerrou_o_acesso,
        admissao: l.tem_admissao ? { inicio: l.a_inicio ?? null, pronta: l.a_pronta } : null, admissaoInformada: l.d_admissao,
      },
      loja.hoje,
    );
    return { l, loja, estado };
  });
}

/**
 * A equipe que quem pede vê, com tudo o que as contas usam. `pessoas`: só destas. O sócio (nível presidente) não tem exame a cobrar aqui, mas
 * quem está no cadastro como empregado não some calado: vai em `presidentes`.
 */
export async function lerEquipeDaSaude(ex: Executor, v: Visao, agora: Date, pessoas?: readonly string[]): Promise<EquipeDaSaude> {
  const t = sql`${v.tenantId}::uuid`;
  const recente = saiuDesde(agora);
  const lojas = await lerLojas(ex, v.tenantId, agora);
  const ajustes = await lerAjustes(ex, v.tenantId);
  const pede = await lerOQuePede(ex, v.tenantId);
  const funcoes = await lerFuncoes(ex, v.tenantId);
  const cadastro = await lerCadastro(
    ex, v, lojas, recente, sql`${sqlUnidadeOuRede('c.unidade_id', v.unidade)} ${pessoas ? sql`and c.id = any(${listaPg(pessoas)}::uuid[])` : sql``}`,
  );

  const bloqueados: string[] = [];
  const presidentes: string[] = [];
  const trabalham: Array<{ l: Linha; loja: LojaDosPrazos; voltouDe: string | null; sai: string | null }> = [];
  const foram: Array<{ l: Linha; loja: LojaDosPrazos; saiuEm: string }> = [];
  for (const { l, loja, estado: x } of cadastro) {
    const nome = String(l.nome ?? '').trim();
    if (x.estado === 'bloqueada') bloqueados.push(nome);
    else if (l.nivel === 'presidente') {
      if (x.estado === 'trabalha') presidentes.push(nome);
    } else if (x.estado === 'trabalha') trabalham.push({ l, loja, voltouDe: x.voltouDe, sai: x.sai });
    else if (x.estado === 'saiu' && x.saiuEm >= recente) foram.push({ l, loja, saiuEm: x.saiuEm });
  }
  const equipe = { ajustes, pede, funcoes, lojas, bloqueados, presidentes };
  if (!trabalham.length && !foram.length) return { ...equipe, pessoas: [], sairam: [] };

  const ids = sql`any(${listaPg([...trabalham, ...foram].map((x) => x.l.id))}::uuid[])`;
  const grupoDe = (funcao: string | null): Grupo | null => (funcao ? (funcoes.get(funcao)?.grupo ?? null) : null);

  const exames = porPessoa(
    linhas(await ex.execute(sqlDosExames(t, ids))),
    (l): ExameLido => ({
      id: l.id ?? null, deOnde: l.de_onde, dia: l.dia, tipo: (l.tipo as TipoDeExame) ?? null, pode: l.pode ?? null, grupo: grupoDe(l.funcao), ordem: Number(l.ordem),
      por: l.por ?? null, em: instante(l.em),
    }),
  );
  const afastamentos = porPessoa(
    linhas(
      await ex.execute(sql`
        select a.colaborador_id::text as pessoa, ${dia(sql`a.primeiro_dia`)} as primeiro_dia, a.dias
          from ponto_afastamento a where a.tenant_id = ${t} and a.colaborador_id = ${ids} order by a.primeiro_dia, a.id`),
    ),
    (l): Periodo => ({ primeiroDia: l.primeiro_dia, dias: Number(l.dias) }),
  );
  const mudancas = porPessoa(
    linhas(
      await ex.execute(sql`
        select distinct on (x.colaborador_id) x.colaborador_id::text as pessoa, x.id::text as id, ${dia(sql`x.dia`)} as dia, x.funcao_id::text as funcao,
               x.anotado_por_nome as por, x.anotado_em as em
          from sst_mudanca x where x.tenant_id = ${t} and x.colaborador_id = ${ids} and x.desfeito_em is null
         order by x.colaborador_id, x.ordem desc`),
    ),
    (l): MudancaLida => ({ ...anotado(l), id: l.id, dia: l.dia, funcaoId: l.funcao }),
  );
  const treinos = porPessoa(
    linhas(
      await ex.execute(sql`
        select x.colaborador_id::text as pessoa, x.id::text as id, x.treino, x.como, ${dia(sql`x.dia`)} as dia, x.ensinou, x.licao, x.ordem, x.confirmado_em, x.confirmado_como,
               p.id::text as papel, x.anotado_por_nome as por, x.anotado_em as em
          from sst_treino x left join sst_papel p on p.treino_id = x.id and p.tenant_id = x.tenant_id
         where x.tenant_id = ${t} and x.colaborador_id = ${ids} and x.desfeito_em is null
         order by x.dia nulls last, x.ordem`),
    ),
    (l): TreinoLido => ({
      ...anotado(l), ...confirmado(l), id: l.id, treino: l.treino, como: l.como, dia: l.dia ?? null, ensinou: l.ensinou ?? null, licao: l.licao === null ? null : Number(l.licao),
      ordem: Number(l.ordem),
    }),
  );
  // De cada peça, só a última entrega: é a que a pessoa tem com ela.
  const entregas = porPessoa(
    linhas(
      await ex.execute(sql`
        select distinct on (x.colaborador_id, x.peca_chave) x.colaborador_id::text as pessoa, x.id::text as id, x.peca, x.peca_chave, x.protecao, x.ca, ${dia(sql`x.dia`)} as dia,
               x.quantidade, x.troca_motivo, x.confirmado_em, x.confirmado_como, ${dia(sql`x.trocar_desde`)} as trocar_desde, x.trocar_motivo, p.id::text as papel,
               x.anotado_por_nome as por, x.anotado_em as em
          from sst_entrega x left join sst_papel p on p.entrega_id = x.id and p.tenant_id = x.tenant_id
         where x.tenant_id = ${t} and x.colaborador_id = ${ids} and x.desfeito_em is null
         order by x.colaborador_id, x.peca_chave, x.dia desc, x.ordem desc`),
    ),
    (l): EntregaLida => ({
      ...anotado(l), ...confirmado(l), id: l.id, peca: l.peca, chave: l.peca_chave, protecao: l.protecao, ca: l.ca ?? null, dia: l.dia, quantidade: Number(l.quantidade),
      trocaMotivo: l.troca_motivo ?? null, trocar: l.trocar_desde ? { desde: l.trocar_desde, motivo: l.trocar_motivo } : null,
    }),
  );
  // Quem usou uma máquina, pela tarefa que a própria pessoa deu como feita. A conclusão de várias de uma vez não diz quem fez cada uma.
  const usos = porPessoa(
    linhas(
      await ex.execute(sql`
        select i.concluido_por_id::text as pessoa, d.titulo, ${dia(sql`max(i.data)`)} as dia
          from tarefa_instancia i join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id
         where i.tenant_id = ${t} and i.concluido_por_id = ${ids} and i.data >= ${somarDias(dataNoFuso(agora), -USO_RECENTE)}::date and i.estado in ('feita', 'parcial')
           and i.deleted_at is null and not i.conclusao_em_massa and d.titulo ~* ${PODE_SER_MAQUINA}
         group by i.concluido_por_id, d.titulo order by max(i.data) desc, d.titulo collate "C"`),
    ),
    (l) => ({ treino: maquinaNoTexto(l.titulo), dia: l.dia as string }),
  );
  const marcacoes = porPessoa(
    linhas(
      await ex.execute(sql`
        select distinct on (x.colaborador_id) x.colaborador_id::text as pessoa, x.numero, x.exame, ${dia(sql`x.para_o_dia`)} as para_o_dia, x.clinica, x.mandado_em as em
          from sst_marcacao x where x.tenant_id = ${t} and x.colaborador_id = ${ids} order by x.colaborador_id, x.ordem desc`),
    ),
    (l): MarcacaoLida => ({ numero: Number(l.numero), exame: l.exame, paraODia: l.para_o_dia, clinica: l.clinica, em: instante(l.em)! }),
  );

  const nomeadas = new Map(linhas(await ex.execute(sqlDasNomeacoes(t, sql`is not null`))).map((l) => [`${l.loja} ${l.pessoa}`, l]));

  const lida = ({ l, loja, voltouDe, sai }: (typeof trabalham)[number]): PessoaLida => {
    const fuso = fusoValido(l.fuso);
    // Para quem saiu e voltou, o que é de antes da saída é do outro contrato.
    const doContrato = (d: string): boolean => voltouDe === null || d > voltouDe;
    const anotadoNoContrato = (x: { em: Date }): boolean => doContrato(dataNoFusoDaLoja(x.em, fuso));
    const funcao = l.funcao_id ? (funcoes.get(l.funcao_id) ?? null) : null;
    const osExames = semRepetir(desteContrato(exames(l.id), voltouDe));
    const osTreinos = treinos(l.id).filter((x) => (x.dia ? doContrato(x.dia) : anotadoNoContrato(x)));
    const asEntregas = entregas(l.id).filter((x) => doContrato(x.dia));
    // Já está na função nova: a mudança aconteceu, e quem conta agora é o exame.
    const [mudanca = null] = mudancas(l.id).filter((x) => doContrato(x.dia) && x.funcaoId !== l.funcao_id);
    const [marcacao = null] = marcacoes(l.id).filter(anotadoNoContrato);
    // Com o treino feito, mesmo que depois, o que falta já foi feito.
    const semTreino = usos(l.id)
      .flatMap(({ treino, dia }) => (treino && doContrato(dia) && !osTreinos.some((x) => x.treino === treino && x.dia) ? [{ treino, dia }] : []))
      .filter((x, i, todos) => todos.findIndex((o) => o.treino === x.treino) === i);
    const n = nomeadas.get(`${l.loja_id} ${l.id}`);
    const nova = mudanca ? (funcoes.get(mudanca.funcaoId) ?? null) : null;
    const p: PessoaDaSaude = {
      id: l.id, nome: String(l.nome ?? '').trim(), funcao: funcao?.nome ?? '', grupo: funcao?.grupo ?? null,
      exames: osExames, afastamentos: afastamentos(l.id).filter((x) => doContrato(x.primeiroDia)),
      mudanca: mudanca ? { dia: mudanca.dia, para: minuscula(nova?.nome || 'outra função'), grupo: nova?.grupo ?? null } : null,
      treinos: osTreinos.flatMap((x) => (x.dia ? [{ treino: x.treino, dia: x.dia, confirmado: x.confirmadoEm !== null, ordem: x.ordem }] : [])),
      pecas: asEntregas.map((x) => ({ peca: x.peca, dia: x.dia, confirmada: x.confirmadoEm !== null, trocar: x.trocar })),
      usou: semTreino[0] ?? null,
    };
    return {
      p, conta: contaDaPessoa(p, oQueVale(equipe, loja)), loja, lojaDoCadastro: l.loja_id ?? null, fuso, nivel: String(l.nivel), funcaoId: l.funcao_id ?? null, temTelefone: l.tem_telefone, voltouDe, sai,
      exames: osExames, treinos: osTreinos, entregas: asEntregas, mudanca, marcacao, usos: semTreino,
      nomeada: n && doContrato(n.de) ? { id: n.id, de: n.de, documentoId: n.documento ?? null, confirmadoEm: instante(n.confirmado_em) } : null,
      versao: versaoDe([
        l.id, l.funcao_id, osExames.map((x) => [x.id, x.dia, x.tipo, x.pode]), osTreinos.map((x) => [x.id, x.dia, x.confirmadoEm, x.papel]),
        asEntregas.map((x) => [x.id, x.confirmadoEm, x.trocar, x.papel]), mudanca?.id ?? null,
      ]),
    };
  };
  return {
    ...equipe,
    pessoas: trabalham.map(lida),
    sairam: foram.map(({ l, loja, saiuEm }) => {
      const osExames = semRepetir(exames(l.id));
      return {
        id: l.id, nome: String(l.nome ?? '').trim(), nivel: String(l.nivel), loja, lojaDoCadastro: l.loja_id ?? null, fuso: fusoValido(l.fuso), saiuEm, exames: osExames,
        versao: versaoDe([l.id, saiuEm, osExames.map((x) => [x.id, x.dia, x.tipo])]),
      };
    }),
  };
}
