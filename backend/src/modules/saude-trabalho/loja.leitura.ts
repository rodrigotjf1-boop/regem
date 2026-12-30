import { sql, type SQL } from 'drizzle-orm';
import { dataNoFusoDaLoja, FUSO_OPERACAO, somarDias } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { prometePressa } from '../../common/texto-que-promete-pressa';
import type { LojaDosPrazos } from '../prazos-pessoas/linhas-dos-prazos';
import type { AcaoDaLoja, LojaDaSaude, MaquinaDaLoja, MudouNaLoja } from './contas-da-loja';
import { refazerAte, treinosFeitos } from './contas-da-saude';
import { horaNaTela } from './frases-da-saude';
import { ehCamaraFria, falaDaSaida, PODE_SER_A_SAIDA } from './no-titulo';
import { LOJA, MAQUINAS } from './regras-da-saude';
import { linhas, listaPg, versaoDe, type Executor, type Visao } from './saude-trabalho.comum';
import { lerEquipeDaSaude, sqlDasNomeacoes, type ComoConfirmou, type EquipeDaSaude, type PessoaLida } from './saude-trabalho.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UMA LOJA COMO O BANCO A CONHECE (fase SS2), na forma que as contas pedem (`contas-da-loja.ts`). É a única leitura do que é da loja: a parte
// "Loja" da tela, a faixa, as gravações e o Mister leem por aqui (V74).
//
// O que já mora em outro lugar é LIDO de lá, nunca copiado: o papel do programa e o laudo, de Vencimentos; o aparelho, da Manutenção; a foto
// da saída, da tarefa que alguém concluiu; quem leu o aviso, do mural; quem está na equipe e os treinos, de `lerEquipeDaSaude`.

/** A tarefa que leva os três itens do vestiário à vistoria: uma por mês em cada loja. */
export const idDaVistoria = (tenantId: string, lojaId: string, hoje: string): string => uuidDeChave('saude-vistoria:', tenantId, ':', lojaId, ':', hoje.slice(0, 7));

/** A tarefa que pede a foto da saída livre todo dia: uma por loja. */
export const idDaSaidaTodoDia = (tenantId: string, lojaId: string): string => uuidDeChave('saude-saida-todo-dia:', tenantId, ':', lojaId);

/** A foto da tarefa some depois de 30 dias (a mesma retenção de Tarefas): antes disso não há o que procurar. */
export const FOTO_RECENTE = 30;
/** As ações já feitas que a tela ainda mostra. */
const FEITAS_NA_TELA = 30;

interface Quem {
  por: string | null;
  em: Date;
}
export interface ProgramaLido extends Quem {
  id: string;
  feitoEm: string;
  saudeMental: boolean | null;
  /** O papel em Vencimentos, enquanto estiver lá. */
  papel: { id: string; temArquivo: boolean } | null;
}
export interface NomeacaoLida extends Quem {
  id: string;
  colaboradorId: string;
  nome: string;
  funcao: string;
  de: string;
  treinoEm: string | null;
  documentoId: string | null;
  confirmadaEm: Date | null;
  confirmadaComo: ComoConfirmou | null;
}
export interface AcaoLida extends AcaoDaLoja, Quem {
  quemId: string | null;
  /** Nasceu de um acidente. Quem não vê os casos não fica sabendo disso. */
  acidenteId: string | null;
  fotoId: string | null;
  feitaPor: string | null;
}
export interface CamaraLida {
  id: string;
  quem: Array<{ id: string; nome: string }>;
  entrouEm: Date;
  lembradoEm: Date | null;
  saiuEm: Date | null;
}
export interface TextoSegurado {
  id: string;
  onde: OndeEsta;
  /** A campanha, o cupom ou o banner. Nulo: ainda não existia quando foi segurado. */
  deId: string | null;
  nome: string;
  texto: string;
  trecho: string;
  motivo: 'atraso' | 'disputa';
  por: string | null;
  dia: string;
}
export type OndeEsta = 'campanha' | 'cupom' | 'banner' | 'cardapio';
/** O que já estava no ar quando a regra olhou. */
export interface TextoNoAr {
  onde: OndeEsta;
  id: string;
  nome: string;
  trecho: string;
  motivo: 'atraso' | 'disputa';
}
export interface MuralLido {
  id: string;
  dia: string;
  comunicadoId: string;
  /** Quem da loja já leu. */
  leram: string[];
  lembradoEm: Date | null;
}
export interface FotoDaSaida {
  dia: string;
  hora: string;
  quem: string | null;
  /** O endereço da foto, o mesmo de Tarefas. */
  foto: string;
}

export interface LojaLida {
  /** O instante em que foi lida. */
  agora: number;
  conta: LojaDaSaude;
  loja: LojaDosPrazos;
  fuso: string;
  equipe: EquipeDaSaude;
  /** As pessoas DESTA loja. */
  pessoas: PessoaLida[];
  programa: ProgramaLido | null;
  nomeacao: NomeacaoLida | null;
  /** A pessoa nomeada não está mais nesta loja: a nomeação não vale, e a tela diz de quem era. */
  nomeadaSaiu: string | null;
  acoes: AcaoLida[];
  /** A última contagem e as que ainda não acabaram, da mais nova para a mais antiga. */
  camara: CamaraLida[];
  camaras: Array<{ id: string; nome: string }>;
  saida: FotoDaSaida | null;
  /** A foto de hoje já está na lista de tarefas, e ninguém a mandou ainda. */
  saidaPedida: boolean;
  /** A loja pediu a foto todo dia, daqui. */
  saidaTodoDia: boolean;
  /** Os três itens do vestiário já estão na lista de tarefas deste mês. */
  naVistoria: boolean;
  mural: MuralLido | null;
  textos: TextoSegurado[];
  noAr: TextoNoAr[];
  laudo: { id: string; venceEm: string | null; temArquivo: boolean } | null;
  temMoto: boolean;
  versao: string;
}

interface Linha { [coluna: string]: any }
const instante = (v: unknown): Date | null => (v == null ? null : new Date(v as string));
const quem = (l: Linha): Quem => ({ por: l.por ?? null, em: instante(l.em)! });
const dia = (coluna: SQL): SQL => sql`to_char(${coluna}, 'YYYY-MM-DD')`;

/** A primeira foto de uma tarefa concluída. */
const aFoto = (l: Linha): string | null => l.foto_ref || (Array.isArray(l.fotos) ? (l.fotos.find((x: unknown) => typeof x === 'string' && x) ?? null) : null);

/** De uma loja: o programa de riscos, o que mudou depois dele e a pessoa da prevenção. */
export interface BaseDaLoja {
  programa: ProgramaLido | null;
  /** Só o que é de depois do programa. Sem programa, tudo. */
  mudou: MudouNaLoja[];
  aparelhos: Linha[];
  /** A última nomeação, também a de quem não está mais na loja. */
  nomeacaoId: string | null;
  nomeacao: NomeacaoLida | null;
  nomeadaSaiu: string | null;
}
const NADA_LIDO: BaseDaLoja = { programa: null, mudou: [], aparelhos: [], nomeacaoId: null, nomeacao: null, nomeadaSaiu: null };

/** A tela lê uma loja, e o aviso lê todas de uma vez: a mesma leitura (V74). `equipe` diz quem está em cada uma. */
async function lerBases(ex: Executor, tenantId: string, lojaIds: readonly string[], equipe: EquipeDaSaude, veAcidentes: boolean): Promise<(lojaId: string) => BaseDaLoja> {
  if (!lojaIds.length) return () => NADA_LIDO;
  const t = sql`${tenantId}::uuid`;
  const nestas = sql`any(${listaPg(lojaIds)}::uuid[])`;
  const ler = async (c: SQL): Promise<Linha[]> => linhas(await ex.execute(c));
  const programas = new Map(
    (
      await ler(sql`
        select distinct on (x.unidade_id) x.unidade_id::text as loja, x.id::text as id, ${dia(sql`x.feito_em`)} as feito_em, x.saude_mental, x.anotado_por_nome as por, x.anotado_em as em,
               p.id::text as papel, (p.arquivo_sha256 is not null) as tem_arquivo
          from sst_programa x left join vencimento_papel p on p.id = x.papel_id and p.tenant_id = x.tenant_id and p.apagado_em is null
         where x.tenant_id = ${t} and x.unidade_id = ${nestas} and x.desfeito_em is null order by x.unidade_id, x.feito_em desc, x.ordem desc`)
    ).map((l): [string, ProgramaLido] => [
      l.loja, { ...quem(l), id: l.id, feitoEm: l.feito_em, saudeMental: l.saude_mental ?? null, papel: l.papel ? { id: l.papel, temArquivo: l.tem_arquivo } : null },
    ]),
  );
  // O aparelho que mudou de loja chegou aqui no dia em que entrou nesta lista, e não no da compra.
  const aparelhos = await ler(sql`
    select a.unidade_id::text as loja, a.id::text as id, a.nome, a.tipo, a.em_uso, a.created_at as em, case when a.veio_de is null then ${dia(sql`a.comprado_em`)} end as comprado_em
      from aparelho a where a.tenant_id = ${t} and a.unidade_id = ${nestas} and a.deleted_at is null order by a.created_at, a.id`);
  const desde = [...programas.values()].map((p) => p.feitoEm).sort()[0];
  const acidentes = desde && veAcidentes
    ? await ler(sql`
        select x.unidade_id::text as loja, ${dia(sql`x.dia`)} as dia from sst_acidente x
         where x.tenant_id = ${t} and x.unidade_id = ${nestas} and x.desfeito_em is null and x.dia > ${desde}::date order by x.dia, x.id`)
    : [];
  const nomeacoes = new Map((await ler(sqlDasNomeacoes(t, sql`= ${nestas}`))).map((n) => [n.loja as string, n]));

  return (lojaId) => {
    const daLoja = (l: Linha): boolean => l.loja === lojaId;
    const programa = programas.get(lojaId) ?? null;
    const fuso = equipe.lojas.fusoDe(lojaId) ?? FUSO_OPERACAO;
    const n = nomeacoes.get(lojaId);
    const nomeada = n ? equipe.pessoas.find((x) => x.p.id === n.pessoa && x.loja.id === lojaId) : undefined;
    return {
      programa, aparelhos: aparelhos.filter(daLoja), nomeacaoId: n?.id ?? null,
      mudou: [
        ...aparelhos.filter(daLoja).map((a): MudouNaLoja => ({ dia: a.comprado_em ?? dataNoFusoDaLoja(new Date(a.em), fuso), tipo: 'aparelho', texto: `aparelho novo: ${String(a.nome).trim()}` })),
        ...(programa ? acidentes.filter(daLoja) : []).map((a): MudouNaLoja => ({ dia: a.dia, tipo: 'acidente', texto: 'houve um acidente' })),
      ].filter((m) => !programa || m.dia > programa.feitoEm),
      nomeacao: n && nomeada
        ? {
            ...quem(n), id: n.id, colaboradorId: n.pessoa, nome: nomeada.p.nome, funcao: nomeada.p.funcao, de: n.de, treinoEm: n.treino_em ?? null, documentoId: n.documento ?? null,
            confirmadaEm: instante(n.confirmado_em), confirmadaComo: n.confirmado_como ?? null,
          }
        : null,
      nomeadaSaiu: n && !nomeada ? String(n.nome).trim() : null,
    };
  };
}

/** Uma loja como o aviso do Mister a lê. */
export interface LojaDoAviso extends Pick<BaseDaLoja, 'programa' | 'mudou' | 'nomeacao' | 'nomeadaSaiu'> {
  id: string;
  nome: string;
  hoje: string;
  fuso: string;
  /** Quantas pessoas estão na equipe dela. */
  pessoas: number;
  /** As ações que ninguém deu como feitas, da mais atrasada à mais longe. */
  acoes: AcaoDaLoja[];
}
/** Todas as lojas da empresa, para o aviso. O acidente só entra no "por que rever" se a gerência também vê os casos: a mensagem é uma só. */
export async function lerLojasDoAviso(ex: Executor, tenantId: string, equipe: EquipeDaSaude): Promise<LojaDoAviso[]> {
  const lojas = equipe.lojas.todas.flatMap((l) => (l.id ? [{ ...l, id: l.id }] : []));
  if (!lojas.length) return [];
  const base = await lerBases(ex, tenantId, lojas.map((l) => l.id), equipe, equipe.ajustes.gerenteVeAcidentes);
  const acoes = linhas(
    await ex.execute(sql`
      select x.unidade_id::text as loja, x.id::text as id, x.o_que, x.quem, ${dia(sql`x.ate`)} as ate from sst_acao x
       where x.tenant_id = ${tenantId}::uuid and x.desfeito_em is null and x.feita_em is null order by x.ate, x.ordem`),
  );
  return lojas.map(({ id, nome, hoje }) => {
    const { programa, mudou, nomeacao, nomeadaSaiu } = base(id);
    return {
      id, nome, hoje, fuso: equipe.lojas.fusoDe(id) ?? FUSO_OPERACAO, pessoas: equipe.pessoas.filter((x) => x.loja.id === id).length, programa, mudou, nomeacao, nomeadaSaiu,
      acoes: acoes.filter((a) => a.loja === id).map((a) => ({ id: a.id, oQue: a.o_que, quem: a.quem, ate: a.ate, feitaEm: null })),
    };
  });
}

/**
 * A loja que quem pede escolheu, com tudo o que as contas usam. Quem chama já conferiu que ela é da empresa e que a pessoa a vê. Os casos de
 * acidente só entram no "por que rever" para quem os vê.
 */
export async function lerLojaDaSaude(ex: Executor, v: Visao, lojaId: string, agora: Date): Promise<LojaLida> {
  const t = sql`${v.tenantId}::uuid`;
  const u = sql`${lojaId}::uuid`;
  const ler = async (c: SQL): Promise<Linha[]> => linhas(await ex.execute(c));
  const equipe = await lerEquipeDaSaude(ex, { ...v, unidade: lojaId }, agora);
  const loja = equipe.lojas.de(lojaId);
  const fuso = equipe.lojas.fusoDe(lojaId) ?? FUSO_OPERACAO;
  const { hoje } = loja;
  const { ajustes } = equipe;
  // Quem ainda não tem loja aparece para o gerente na lista da equipe, e não é contado em endereço nenhum.
  const pessoas = equipe.pessoas.filter((x) => x.loja.id === lojaId);
  const porId = new Map(pessoas.map((x) => [x.p.id, x]));
  const veAcidentes = v.presidente || ajustes.gerenteVeAcidentes;

  const { programa, aparelhos, mudou, nomeacaoId, nomeacao, nomeadaSaiu } = (await lerBases(ex, v.tenantId, [lojaId], equipe, veAcidentes))(lojaId);

  const acoes = (
    await ler(sql`
      select x.id::text as id, x.o_que, x.quem, x.quem_id::text as quem_id, ${dia(sql`x.ate`)} as ate, ${dia(sql`x.feita_em`)} as feita_em, x.feita_por_nome, x.acidente_id::text as acidente,
             f.id::text as foto, x.anotado_por_nome as por, x.anotado_em as em
        from sst_acao x left join sst_foto f on f.acao_id = x.id and f.tenant_id = x.tenant_id
       where x.tenant_id = ${t} and x.unidade_id = ${u} and x.desfeito_em is null
         and (x.feita_em is null or x.id in (
           select y.id from sst_acao y where y.tenant_id = ${t} and y.unidade_id = ${u} and y.desfeito_em is null and y.feita_em is not null
            order by y.feita_em desc, y.ordem desc limit ${FEITAS_NA_TELA}))`)
  ).map((l): AcaoLida => ({
    ...quem(l), id: l.id, oQue: l.o_que, quem: l.quem, quemId: l.quem_id ?? null, ate: l.ate, feitaEm: l.feita_em ?? null, feitaPor: l.feita_por_nome ?? null,
    acidenteId: veAcidentes ? (l.acidente ?? null) : null, fotoId: l.foto ?? null,
  }));

  const maquinas = MAQUINAS.flatMap((maquina): MaquinaDaLoja[] => {
    const treinados = pessoas.flatMap(({ p }) => {
      const feito = treinosFeitos(p).get(maquina);
      return feito ? [{ id: p.id, nome: p.nome, dia: feito.dia, ate: refazerAte(feito, ajustes) }] : [];
    });
    const usaram = pessoas.flatMap((x) => x.usos.filter((o) => o.treino === maquina).map((o) => ({ id: x.p.id, nome: x.p.nome, dia: o.dia })));
    // A ficha do aparelho não separa o moedor da serra fita e do amaciador: ela só conta para o moedor, que é o que quase toda cozinha tem.
    const tem = maquina === 'moedor' && aparelhos.some((a) => a.tipo === 'moedor' && a.em_uso) && !pessoas.some(({ p }) => treinosFeitos(p).has('serra_fita') || treinosFeitos(p).has('amaciador'));
    const pedem = pessoas.some(({ p }) => p.grupo !== null && equipe.pede[p.grupo].treinos.includes(maquina));
    return treinados.length || usaram.length || tem || pedem ? [{ maquina, treinados, usaram }] : [];
  });

  const [extras] = await ler(sql`
    select exists (
             select 1 from equipamento e where e.tenant_id = ${t} and e.unidade_id = ${u} and e.tipo = 'kds' and e.ativo) as tem_kds,
           exists (
             select 1 from entregador_cadastro e join colaborador c on c.id = e.colaborador_id and c.tenant_id = e.tenant_id
              where e.tenant_id = ${t} and c.unidade_id = ${u} and c.deleted_at is null and c.status = 'ativo' and e.veiculo = 'moto') as tem_moto,
           exists (
             select 1 from checklist k join checklist_item i on i.checklist_id = k.id and i.tenant_id = k.tenant_id
              where k.tenant_id = ${t} and k.unidade_id = ${u} and k.deleted_at is null and k.estado = 'vigente' and i.descricao ~* ${PODE_SER_A_SAIDA}) as pode_ter_item`);
  const camaras = aparelhos.filter((a) => a.em_uso && ['frio', 'gelo'].includes(a.tipo) && ehCamaraFria(a.nome)).map((a) => ({ id: a.id as string, nome: String(a.nome).trim() }));
  const contagens = camaras.length
    ? await ler(sql`
        select x.id::text as id, x.quem::text[] as quem, x.entrou_em, x.lembrado_em, x.saiu_em from sst_camara x
         where x.tenant_id = ${t} and x.unidade_id = ${u}
           and ((x.saiu_em is null and x.entrou_em > ${new Date(agora.getTime() - (LOJA.minutosNaCamara + LOJA.minutosDaPausa) * 60_000).toISOString()}::timestamptz)
             or x.id = (select y.id from sst_camara y where y.tenant_id = ${t} and y.unidade_id = ${u} order by y.entrou_em desc, y.ordem desc limit 1))
         order by x.entrou_em desc, x.ordem desc`)
    : [];
  const daCamara = [...new Set(contagens.flatMap((c) => c.quem as string[]))];
  const nomesDaCamara = new Map(
    (daCamara.length ? await ler(sql`select id::text as id, nome from colaborador where tenant_id = ${t} and id = any(${listaPg(daCamara)}::uuid[])`) : []).map((l) => [l.id, String(l.nome).trim()]),
  );
  const camara = contagens.map((c): CamaraLida => ({
    id: c.id, quem: (c.quem as string[]).map((id) => ({ id, nome: nomesDaCamara.get(id) ?? 'Alguém que saiu' })), entrouEm: instante(c.entrou_em)!, lembradoEm: instante(c.lembrado_em),
    saiuEm: instante(c.saiu_em),
  }));

  // A foto da saída é a da tarefa que alguém concluiu. A foto dura 30 dias, e antes disso não há o que ler.
  const daSaida = await ler(sql`
    select d.id::text as id, d.titulo, i.foto_ref, i.fotos, i.concluido_em, c.nome as quem, (i.id is not null) as concluida, (d.deleted_at is null) as viva,
           d.recorrencia_tipo as repete
      from tarefa_def d
      left join lateral (
        select x.id, x.foto_ref, x.fotos, x.concluido_em, x.concluido_por_id from tarefa_instancia x
         where x.tarefa_def_id = d.id and x.tenant_id = d.tenant_id and x.unidade_id = ${u} and x.data >= ${somarDias(hoje, -FOTO_RECENTE)}::date and x.estado in ('feita', 'parcial')
           and x.deleted_at is null and x.concluido_em is not null and (x.foto_ref is not null or jsonb_array_length(coalesce(x.fotos, '[]'::jsonb)) > 0)
         order by x.concluido_em desc limit 1) i on true
      left join colaborador c on c.id = i.concluido_por_id and c.tenant_id = d.tenant_id
     where d.tenant_id = ${t} and d.unidade_id = ${u} and d.titulo ~* ${PODE_SER_A_SAIDA} and (d.deleted_at is null or i.id is not null)
     order by i.concluido_em desc nulls last, d.id`);
  const itens = extras.pode_ter_item
    ? await ler(sql`
        select i.descricao from checklist k join checklist_item i on i.checklist_id = k.id and i.tenant_id = k.tenant_id
         where k.tenant_id = ${t} and k.unidade_id = ${u} and k.deleted_at is null and k.estado = 'vigente' and i.descricao ~* ${PODE_SER_A_SAIDA}`)
    : [];
  const saidas = daSaida.filter((l) => falaDaSaida(l.titulo));
  const comFoto = saidas.find((l) => l.concluida && aFoto(l));
  const saida: FotoDaSaida | null = comFoto
    ? {
        dia: dataNoFusoDaLoja(new Date(comFoto.concluido_em), fuso), hora: horaNaTela(new Date(comFoto.concluido_em), fuso), quem: comFoto.quem ? String(comFoto.quem).trim() : null,
        foto: aFoto(comFoto)!,
      }
    : null;

  const [pedidas] = await ler(sql`
    select exists (
             select 1 from tarefa_instancia x join tarefa_def d on d.id = x.tarefa_def_id and d.tenant_id = x.tenant_id
              where x.tenant_id = ${t} and x.unidade_id = ${u} and x.data = ${hoje}::date and x.deleted_at is null and x.estado not in ('feita', 'parcial')
                and x.tarefa_def_id = any(${listaPg(saidas.map((l) => l.id as string))}::uuid[])) as foto,
           exists (
             select 1 from tarefa_instancia x where x.tarefa_def_id = ${idDaVistoria(v.tenantId, lojaId, hoje)}::uuid and x.tenant_id = ${t} and x.deleted_at is null) as vistoria`);

  const [m] = await ler(sql`
    select x.id::text as id, ${dia(sql`x.dia`)} as dia, x.comunicado_id::text as comunicado, x.lembrado_em,
           array(select distinct l.colaborador_id::text from comunicado_leitura l where l.comunicado_id = x.comunicado_id and l.tenant_id = x.tenant_id) as leram
      from sst_mural x join comunicado k on k.id = x.comunicado_id and k.tenant_id = x.tenant_id and k.deleted_at is null
     where x.tenant_id = ${t} and x.unidade_id = ${u} order by x.dia desc, x.ordem desc limit 1`);
  const mural: MuralLido | null = m
    ? { id: m.id, dia: m.dia, comunicadoId: m.comunicado, leram: (m.leram as string[]).filter((id) => porId.has(id)), lembradoEm: instante(m.lembrado_em) }
    : null;

  const textos = (
    await ler(sql`
      select x.id::text as id, x.onde, x.de_id::text as de_id, x.nome, x.texto, x.trecho, x.que, x.anotado_por_nome as por, x.anotado_em as em
        from sst_texto x where x.tenant_id = ${t} and (x.unidade_id is null or x.unidade_id = ${u}) and x.decidido_em is null order by x.ordem`)
  ).map((l): TextoSegurado => ({
    id: l.id, onde: l.onde, deId: l.de_id ?? null, nome: l.nome, texto: l.texto, trecho: l.trecho, motivo: l.que, por: l.por ?? null, dia: dataNoFusoDaLoja(new Date(l.em), fuso),
  }));
  const temMoto = extras.tem_moto || pessoas.some(({ p }) => p.grupo === 'moto');
  const noAr = temMoto || textos.length ? await lerOQueEstaNoAr(ex, v.tenantId, lojaId, hoje) : [];
  const [papelDoLaudo] = temMoto
    ? await ler(sql`
        select p.id::text as id, ${dia(sql`p.vence_em`)} as vence_em, (p.arquivo_sha256 is not null) as tem_arquivo from vencimento_papel p
         where p.tenant_id = ${t} and p.unidade_id = ${u} and p.tipo = 'laudo_moto' and p.apagado_em is null and p.substituido_em is null and p.situacao <> 'faltando'
         order by p.vence_em desc nulls last, p.criado_em desc limit 1`)
    : [];

  const conta: LojaDaSaude = {
    hoje, pessoas: pessoas.length, programa, mudou, maquinas,
    nomeacao: nomeacao ? { nome: nomeacao.nome, de: nomeacao.de, treinoEm: nomeacao.treinoEm, confirmada: nomeacao.confirmadaEm !== null } : null,
    moto: temMoto || textos.length ? { segurados: textos.length, noAr: noAr.length } : null,
    frio: camaras.length ? { lembra: ajustes.lembrarPausa && extras.tem_kds } : null,
    saida: { temItem: itens.some((i) => falaDaSaida(i.descricao)) || saidas.some((l) => l.viva && l.repete !== 'avulsa'), ultima: saida && { dia: saida.dia, hora: saida.hora, quem: saida.quem } },
    mural: mural && { dia: mural.dia, leram: mural.leram.length },
  };
  return {
    agora: agora.getTime(), conta, loja, fuso, equipe, pessoas, programa, nomeacao, nomeadaSaiu, acoes, camara, camaras, saida, saidaPedida: pedidas.foto, saidaTodoDia: saidas.some((l) => l.viva && l.id === idDaSaidaTodoDia(v.tenantId, lojaId)), naVistoria: pedidas.vistoria, mural, textos, noAr, temMoto,
    laudo: papelDoLaudo ? { id: papelDoLaudo.id, venceEm: papelDoLaudo.vence_em ?? null, temArquivo: papelDoLaudo.tem_arquivo } : null,
    versao: versaoDe([lojaId, programa?.id ?? null, nomeacaoId, m?.id ?? null]),
  };
}

/**
 * O que já está no ar e promete pressa: a campanha que está saindo, o cupom e o banner que o cliente vê hoje e a frase do cardápio. Só para
 * avisar: nada é tirado do ar daqui.
 */
export async function lerOQueEstaNoAr(ex: Executor, tenantId: string, lojaId: string | null, hoje: string): Promise<TextoNoAr[]> {
  const t = sql`${tenantId}::uuid`;
  const daLoja = (coluna: string): SQL => (lojaId ? sql`and (${sql.raw(coluna)} is null or ${sql.raw(coluna)} = ${lojaId}::uuid)` : sql``);
  const lidos = linhas(
    await ex.execute(sql`
      select 'campanha' as onde, c.id::text as id, 'Campanha de ' || to_char(c.criado_em at time zone ${FUSO_OPERACAO}::text, 'DD/MM/YYYY') as nome, array[c.mensagem, c.mensagem_b] as textos
        from campanha c where c.tenant_id = ${t} and c.status = 'enviando'
      union all
      select 'cupom', c.id::text, 'Cupom ' || c.codigo, array[c.nome, c.codigo] from cupom c
       where c.tenant_id = ${t} and c.ativo and (c.validade is null or c.validade >= ${hoje}::date) ${daLoja('c.unidade_id')}
      union all
      select 'banner', b.id::text, coalesce(nullif(btrim(b.titulo), ''), 'Banner do cardápio'), array[b.titulo, b.texto_titulo, b.texto_chamada, b.descricao] from banner b
       where b.tenant_id = ${t} and b.ativo and (b.aparece_ate is null or b.aparece_ate >= ${hoje}::date) ${daLoja('b.unidade_id')}
      union all
      select 'cardapio', g.id::text, 'Frase do cardápio', array[g.subtitulo] from cardapio_config g where g.tenant_id = ${t} and g.ativo ${daLoja('g.unidade_id')}
      order by 1, 2`),
  );
  return lidos.flatMap((l): TextoNoAr[] => {
    const achou = prometePressa(...(l.textos as Array<string | null>));
    return achou ? [{ onde: l.onde, id: l.id, nome: l.nome, trecho: achou.trecho, motivo: achou.motivo }] : [];
  });
}
