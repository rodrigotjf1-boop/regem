import { sql, type SQL } from 'drizzle-orm';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import type { PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import { lerAjuste } from '../agenda-obrigacoes/cadastro-da-agenda';
import { estadoDoContato, lerContador, numeroEscrito } from '../agenda-obrigacoes/contador-e-mes';
import type { PacoteAvulsoService, PapelMandado, ParaQuem } from '../pacote-contador/pacote-avulso.service';
import type { Periodo } from '../ponto/afastamento';
import { lerLojas, type Lojas } from '../prazos-pessoas/prazos-pessoas.leitura';
import type { AcaoDaLoja } from './contas-da-loja';
import { prazosDoAcidente, quandoPergunto, type Caso, type HorasTrabalhadas, type PrazosDoAcidente } from './contas-do-acidente';
import { lerHorasTrabalhadas } from './horas-do-acidente';
import { lerLojaDaSaude, type LojaLida } from './loja.leitura';
import { pecaDaParte, type PecaDoCaso } from './peca-do-corpo';
import { linhas, versaoDe, type Executor, type Visao } from './saude-trabalho.comum';
import { lerCadastro, lerFuncoes, lerOQuePede, saiuDesde, type Linha } from './saude-trabalho.leitura';

// OS ACIDENTES COMO O BANCO OS CONHECE (fase SS3). É a única leitura deles (V74): a lista, o caso aberto, as gravações, o aviso do prazo e o
// Mister leem por aqui, sempre no recorte de quem pede. Quem chama já conferiu que a pessoa vê os acidentes (`quemVeOsAcidentes`).
//
// O caso é da loja ONDE ACONTECEU, mesmo que a pessoa seja de outra. E o que já mora em outro lugar é lido de lá: os dias parados, do
// afastamento do ponto; as horas trabalhadas, das batidas; o equipamento, das entregas; se o contador recebeu, do papel que foi.

interface Carimbo {
  em: Date;
  por: string | null;
}
export interface CasoLido {
  id: string;
  caso: Caso;
  /** `loja`: a do cadastro dela, que pode ser outra. */
  pessoa: { id: string; nome: string; funcao: string | null; funcaoId: string | null; loja: string | null };
  /** `aberta`: a loja continua no cadastro. */
  loja: { id: string; nome: string; fuso: string; hoje: string; aberta: boolean };
  prazos: PrazosDoAcidente;
  /** Quando o Regem pergunta ao contador pelo número. Nulo: ele não recebeu, ou o link não abre mais. */
  pergunto: { dia: string; em: Date } | null;
  /** O do ponto, que alguém disse que é deste acidente. */
  afastamento: (Periodo & { id: string }) | null;
  aberto: Carimbo;
  /** Quem abriu, pelo cadastro. */
  abriu: string | null;
  /** A última vez em que mudou algo que vai no texto do contador: o papel que foi antes disso está velho. */
  mudouEm: Date;
  numeroAnotado: Carimbo | null;
  entendido: Carimbo | null;
  desfeito: Carimbo | null;
  /** O que já saiu para o contador, do mais novo ao mais antigo. Na lista, só dos que ainda não têm o número. */
  papeis: PapelMandado[];
  /** O que a pessoa viu da ficha e do envio: mudou uma resposta, ou alguém mandou ao contador, ela confere de novo antes de gravar (V141). */
  versao: string;
}

const dia = (coluna: SQL): SQL => sql`to_char(${coluna}, 'YYYY-MM-DD')`;
const hora = (coluna: SQL): SQL => sql`to_char(${coluna}, 'HH24:MI')`;
const carimbo = (em: unknown, por: unknown): Carimbo | null => (em == null ? null : { em: new Date(em as string), por: (por as string) ?? null });

/** Quando o texto chegou ao contador: a entrega registrada mais nova. O link trocado por outro também foi entregue; o cancelado não conta. */
const chegouEm = (papeis: readonly PapelMandado[]): Date | null => {
  const p = papeis.find((x) => x.mandadoEm !== null && x.parado !== 'desfeito');
  return p ? new Date(p.mandadoEm!) : null;
};

/** Quais ler: só um, ou os que ainda pedem alguma coisa (sem o número da comunicação e sem ter saído da lista). Sem dizer, todos. */
export interface QuaisCasos {
  id?: string;
  abertos?: true;
}
/** Os casos de quem pede. O que alguém abriu por engano só o presidente continua vendo. */
export async function lerCasos(ex: Executor, avulso: Pick<PacoteAvulsoService, 'doCaso'>, v: Visao, agora: Date, { id, abertos }: QuaisCasos = {}): Promise<CasoLido[]> {
  if (!v.presidente && !v.unidade) return [];
  const lidas = linhas(
    await ex.execute(sql`
      select x.id::text as id, ${dia(sql`x.dia`)} as dia, ${hora(sql`x.hora`)} as hora, x.onde, x.fazia, x.viu, x.parte, x.atendida, x.atendida_onde, ${hora(sql`x.atendida_hora`)} as atendida_hora,
             x.equipamento, x.numero, ${dia(sql`x.comunicado_em`)} as comunicado_em, x.numero_em, x.numero_por_nome, x.o_que_falhou, x.entendido_em, x.entendido_por_nome,
             x.anotado_em, x.anotado_por::text as anotado_por, x.anotado_por_nome, x.atualizado_em, x.desfeito_em, x.desfeito_por_nome,
             c.id::text as pessoa, c.nome, c.unidade_id::text as loja_dela, f.id::text as funcao_id, f.nome as funcao, un.id::text as loja, un.nome as loja_nome, un.timezone as fuso, un.deleted_at is null as aberta,
             a.id::text as afastamento, ${dia(sql`a.primeiro_dia`)} as primeiro_dia, a.dias
        from sst_acidente x
        join colaborador c on c.id = x.colaborador_id and c.tenant_id = x.tenant_id
        join unidade un on un.id = x.unidade_id and un.tenant_id = x.tenant_id
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join ponto_afastamento a on a.id = x.afastamento_id and a.tenant_id = x.tenant_id and a.colaborador_id = x.colaborador_id
       where x.tenant_id = ${v.tenantId}::uuid ${v.unidade ? sql`and x.unidade_id = ${v.unidade}::uuid` : sql``} ${id ? sql`and x.id = ${id}::uuid` : sql``}
         ${v.presidente && !abertos ? sql`` : sql`and x.desfeito_em is null`} ${abertos ? sql`and x.numero is null` : sql``}
       order by x.dia desc, x.ordem desc`),
  );
  if (!lidas.length) return [];
  const lojas = await lerLojas(ex, v.tenantId, agora, lidas[lidas.length - 1].dia);
  const papeis = await avulso.doCaso(ex, v.tenantId, 'acidente', lidas.filter((l) => id || (!l.numero && !l.desfeito_em)).map((l) => l.id));
  return lidas.map((l): CasoLido => {
    const fuso = fusoValido(l.fuso);
    const afastamento = l.afastamento ? { id: l.afastamento as string, primeiroDia: l.primeiro_dia as string, dias: Number(l.dias) } : null;
    const osPapeis = papeis.get(l.id) ?? [];
    const caso: Caso = {
      dia: l.dia, hora: l.hora ?? null, onde: l.onde ?? null, fazia: l.fazia ?? null, viu: l.viu ?? null, parte: l.parte ?? null, atendida: l.atendida ?? null,
      atendidaOnde: l.atendida_onde ?? null, atendidaHora: l.atendida_hora ?? null, equipamento: l.equipamento ?? null, mandadoEm: chegouEm(osPapeis),
      numero: l.numero ?? null, numeroEm: l.comunicado_em ?? null, oQueFalhou: l.o_que_falhou ?? null,
    };
    const { mandadoEm, ...daFicha } = caso;
    const { feriadosDaCidade } = lojas.de(l.loja);
    const prazos = prazosDoAcidente(l.dia, afastamento, feriadosDaCidade);
    const espera = mandadoEm !== null && !caso.numero && !l.desfeito_em && osPapeis.some((p) => p.vale && p.mandadoEm);
    return {
      id: l.id, caso,
      pessoa: { id: l.pessoa, nome: String(l.nome ?? '').trim(), funcao: String(l.funcao ?? '').trim() || null, funcaoId: l.funcao_id ?? null, loja: l.loja_dela ?? null },
      loja: { id: l.loja, nome: String(l.loja_nome ?? ''), fuso, hoje: dataNoFusoDaLoja(agora, fuso), aberta: l.aberta },
      prazos, pergunto: espera ? quandoPergunto(mandadoEm, prazos.comunicar, feriadosDaCidade, fuso) : null, afastamento,
      aberto: carimbo(l.anotado_em, l.anotado_por_nome)!, abriu: l.anotado_por ?? null, mudouEm: new Date(l.atualizado_em), numeroAnotado: carimbo(l.numero_em, l.numero_por_nome),
      entendido: carimbo(l.entendido_em, l.entendido_por_nome), desfeito: carimbo(l.desfeito_em, l.desfeito_por_nome), papeis: osPapeis,
      versao: versaoDe([l.id, daFicha, l.afastamento ?? null, l.desfeito_em !== null, osPapeis[0]?.id ?? null]),
    };
  });
}

// ─── Quem pode ter se machucado ──────────────────────────────────────────────

export interface QuemPodeSer {
  id: string;
  nome: string;
  funcao: string | null;
  /** A do cadastro. Nula: ninguém disse. */
  loja: { id: string; nome: string } | null;
  /** O último dia de trabalho de quem já saiu. */
  saiuEm: string | null;
}
/**
 * O presidente escolhe entre todos os empregados da empresa. O gerente, entre os da loja dele, os que ainda não têm loja e quem foi escalado
 * nela no período. Quem está com o acesso bloqueado também entra (pode estar fora por causa do acidente), e quem saiu há pouco, com o dia em
 * que saiu: o acidente pode ter sido antes.
 */
export async function lerQuemPodeSer(ex: Executor, v: Visao, lojas: Lojas, loja: string, periodo: { de: string; ate: string }, agora: Date): Promise<QuemPodeSer[]> {
  const quais = v.presidente
    ? sql``
    : sql`and (c.unidade_id = ${loja}::uuid or c.unidade_id is null or exists (
        select 1 from escala_alocacao ea where ea.tenant_id = c.tenant_id and ea.colaborador_id = c.id and ea.unidade_id = ${loja}::uuid and ea.deleted_at is null
           and ea.data between ${periodo.de}::date and ${periodo.ate}::date))`;
  const funcoes = await lerFuncoes(ex, v.tenantId);
  const recente = saiuDesde(agora);
  return (await lerCadastro(ex, v, lojas, periodo.de < recente ? periodo.de : recente, quais)).flatMap(({ l, estado: x }): QuemPodeSer[] => {
    if (x.estado === 'fora') return [];
    const dela = lojas.todas.find((y) => y.id === l.loja_id);
    return [{
      id: l.id, nome: String(l.nome ?? '').trim(), funcao: funcoes.get(l.funcao_id)?.nome || null, loja: dela ? { id: dela.id!, nome: dela.nome } : null, saiuEm: x.estado === 'saiu' ? x.saiuEm : null,
    }];
  });
}

// ─── O caso aberto, com tudo o que a tela mostra ─────────────────────────────

export interface FotoDoCaso {
  id: string;
  em: Date;
  por: string | null;
}
/** Até quantos dias depois do acidente um afastamento do ponto pode ser dele. */
export const DIAS_PARA_O_AFASTAMENTO = 60;
/** Este afastamento pode ser de um acidente daquele dia? */
export const podeSerDele = (primeiroDia: string, dia: string): boolean => primeiroDia >= dia && primeiroDia <= somarDias(dia, DIAS_PARA_O_AFASTAMENTO);

/** Os afastamentos do ponto que podem ser deste acidente, e o que alguém já disse que é. */
export async function lerAfastamentos(ex: Executor, tenantId: string, x: Pick<CasoLido, 'caso' | 'pessoa' | 'afastamento'>): Promise<Array<Periodo & { id: string }>> {
  return linhas(
    await ex.execute(sql`
      select a.id::text as id, ${dia(sql`a.primeiro_dia`)} as primeiro_dia, a.dias from ponto_afastamento a
       where a.tenant_id = ${tenantId}::uuid and a.colaborador_id = ${x.pessoa.id}::uuid
         and (a.primeiro_dia between ${x.caso.dia}::date and ${somarDias(x.caso.dia, DIAS_PARA_O_AFASTAMENTO)}::date or a.id = ${x.afastamento?.id ?? null}::uuid)
       order by a.primeiro_dia, a.id`),
  ).map((a) => ({ id: a.id, primeiroDia: a.primeiro_dia, dias: Number(a.dias) }));
}

export interface OCaso {
  x: CasoLido;
  horas: HorasTrabalhadas;
  peca: PecaDoCaso | null;
  fotos: FotoDoCaso[];
  /** O que ficou de mudar por causa dele. */
  acoes: AcaoDaLoja[];
  /** Os do ponto que podem ser dele: quem diz qual é, é a pessoa. */
  afastamentos: Array<Periodo & { id: string }>;
  quemRecebe: ParaQuem;
  telefoneDoContador: string | null;
  /** A loja inteira, só depois de comunicado: é quando o programa de riscos e o treino da cozinha entram na conta. */
  loja: LojaLida | null;
}
export interface DeOndeLer {
  avulso: Pick<PacoteAvulsoService, 'doCaso' | 'paraQuem'>;
  ponto: PontoOficialLeitura;
}

/** Fora da transação: o ponto oficial e o canal do escritório são lidos pela conexão deles (V136). */
export async function lerOCaso(ex: Executor, { avulso, ponto }: DeOndeLer, v: Visao, x: CasoLido, agora: Date): Promise<OCaso> {
  const { tenantId } = v;
  const t = sql`${tenantId}::uuid`;
  const doCaso = sql`${x.id}::uuid`;
  const pessoa = sql`${x.pessoa.id}::uuid`;
  const ler = async (c: SQL): Promise<Linha[]> => linhas(await ex.execute(c));
  const entregues = await ler(sql`
    select distinct on (e.peca_chave) e.peca, ${dia(sql`e.dia`)} as dia from sst_entrega e
     where e.tenant_id = ${t} and e.colaborador_id = ${pessoa} and e.desfeito_em is null and e.protecao and e.dia <= ${x.caso.dia}::date order by e.peca_chave, e.dia desc, e.ordem desc`);
  const grupo = x.pessoa.funcaoId ? (await lerFuncoes(ex, tenantId)).get(x.pessoa.funcaoId)?.grupo : null;
  const pedidas = grupo ? (await lerOQuePede(ex, tenantId))[grupo].equipamento : [];
  const comunicado = x.caso.numero !== null;
  return {
    x,
    horas: await lerHorasTrabalhadas(ex, ponto, { tenantId, pessoaId: x.pessoa.id, lojaDoCadastro: x.pessoa.loja, lojaId: x.loja.id, fuso: x.loja.fuso, dia: x.caso.dia, hora: x.caso.hora }),
    peca: pecaDaParte(x.caso.parte, entregues.map((e) => ({ peca: e.peca, dia: e.dia })), pedidas),
    fotos: (await ler(sql`select f.id::text as id, f.enviado_em, f.enviado_por_nome from sst_foto f where f.tenant_id = ${t} and f.acidente_id = ${doCaso} order by f.enviado_em, f.id`)).map((f) => ({
      id: f.id, em: new Date(f.enviado_em), por: f.enviado_por_nome ?? null,
    })),
    acoes: (await ler(sql`
      select a.id::text as id, a.o_que, a.quem, ${dia(sql`a.ate`)} as ate, ${dia(sql`a.feita_em`)} as feita_em from sst_acao a
       where a.tenant_id = ${t} and a.acidente_id = ${doCaso} and a.desfeito_em is null order by a.ordem`)).map((a) => ({ id: a.id, oQue: a.o_que, quem: a.quem, ate: a.ate, feitaEm: a.feita_em ?? null })),
    afastamentos: await lerAfastamentos(ex, tenantId, x),
    quemRecebe: comunicado || x.desfeito ? { pessoas: [], impede: null } : await avulso.paraQuem(tenantId, 'acidente'),
    telefoneDoContador: await lerTelefoneDoContador(ex, tenantId),
    loja: comunicado && !x.desfeito && x.loja.aberta ? await lerLojaDaSaude(ex, v, x.loja.id, agora) : null,
  };
}

/**
 * O número do contador, para o recado à pessoa. Nulo: ninguém o cadastrou, ou ele mudou depois de o presidente confirmar, que é o golpe do
 * contato novo: o papel do médico não vai para um número que ninguém conferiu.
 */
export async function lerTelefoneDoContador(ex: Executor, tenantId: string): Promise<string | null> {
  const c = await lerContador(ex, tenantId);
  if (!c.whatsapp) return null;
  const ajuste = await lerAjuste(ex, tenantId);
  return ajuste && estadoDoContato(c, ajuste.contador) === 'mudou' ? null : numeroEscrito(c.whatsapp);
}
