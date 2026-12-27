import { createHash } from 'node:crypto';
import { SQL, sql } from 'drizzle-orm';
import { perfilPadrao, podeAcessar } from '../../auth/permissoes';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { NIVEL, quemPodeVer, todaAEquipe } from './cameras-lidas';
import { TEXTOS, UUID, ehPresidente, linhas, naoAchei, type Executor } from './dados.comum';
import { diaCurto, naLoja } from './dados.frases';
import { NOTA_EMITIDA } from './o-que-tem';
import { Alcance, GRUPOS, GrupoDeDado, OQueHouve, SEM_ALCANCE, alcancaPeloAparelho, alcancaPeloPerfil } from './vazamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O ACESSO MOSTRAVA (CD3): quem usava, qual era o aparelho e QUANTOS de cada dado eles alcançavam, contados na hora em que o caso nasce (ou se
// corrige) e gravados nele. Só número: nenhum nome e nenhuma conversa saem daqui. Sempre FORA da transação que grava: contar a base não pode segurar
// a fila de ninguém.

/** O resumo do PIN de agora: diz se ele mudou, e não diz qual é. */
export const resumoDoPin = (hash: string | null): string | null => (hash ? createHash('sha256').update(hash).digest('hex') : null);

export interface QuemUsava {
  id: string;
  nome: string;
  grupos: GrupoDeDado[];
  /** Vê a empresa inteira, ou só a loja dele. */
  tudo: boolean;
  pin: string | null;
}
/** Quem usava o Regem no aparelho: alguém que a pessoa logada pode escolher na lista. `jaEstava`: é quem o caso já tem, e pode ter saído da loja. */
export async function quemUsava(ex: Executor, u: { tenantId: string; categoria: string }, lojaId: string | null, id: string, jaEstava = false): Promise<QuemUsava> {
  const daLista = jaEstava ? todaAEquipe(u.tenantId) : quemPodeVer(u, lojaId);
  const [l] = linhas(await ex.execute(sql`select c.id::text as id, c.nome, c.pin_hash, ${NIVEL} as nivel, p.permissoes from ${daLista} and c.id = ${id}::uuid`));
  if (!l) throw naoAchei(TEXTOS.quemUsavaNaoAchei, 'PESSOA_NAO_ENCONTRADA');
  const nivel = l.nivel ?? 'execucao';
  return { id: l.id, nome: l.nome, tudo: nivel === 'presidente', grupos: alcancaPeloPerfil(nivel, l.permissoes ?? perfilPadrao(nivel).permissoes), pin: resumoDoPin(l.pin_hash) };
}

export interface AparelhoDaLoja { id: string; nome: string; tipo: string; detalhe: string }
/** O mesmo nome da tela de aparelhos (`components/equipamentos/equipamento.ts`). */
const NOME_DO_TIPO: Record<string, string> = {
  pdv: 'Terminal de PDV', salao: 'Sub-PDV Salão', terminal_ponto: 'Terminal de Ponto', kds: 'KDS', tela_senhas: 'Tela de senhas', atendimento: 'App de atendimento', ponte_chat: 'Ponte do chat',
  estacao_impressao: 'Estação de impressão', servidor_local: 'Servidor local', ponto_baixa: 'Ponto de baixa', totem: 'Totem',
};
/** Por quantos dias o aparelho já desligado segue na lista: quem desligou antes de abrir o caso ainda o acha. */
const DIAS_DO_DESLIGADO = 7;
/**
 * Os aparelhos da loja, e os que servem à empresa inteira. A impressora fica de fora (não guarda nem mostra dado), e a ligação de outro programa
 * também (a do totem do GoGeM não é um aparelho que se leva).
 */
const daLoja = (tenantId: string, lojaId: string | null): SQL => sql`
  e.tenant_id = ${tenantId}::uuid and (e.unidade_id = ${lojaId}::uuid or e.unidade_id is null) and e.tipo <> 'impressora' and e.integrador is null`;
/** Só para quem abre "Servidor local": é a permissão da lista de aparelhos, e a de desligar um deles. */
export const abreOsAparelhos = (u: { categoria: string; permissoes?: any }): boolean => ehPresidente(u) || podeAcessar(u.permissoes, 'servidor');

export async function osAparelhos(ex: Executor, tenantId: string, loja: { id: string; fuso: string | null }, hoje: string): Promise<AparelhoDaLoja[]> {
  const r = linhas(
    await ex.execute(sql`
      select e.id::text as id, e.nome, e.tipo, e.revogado_em from equipamento e
       where ${daLoja(tenantId, loja.id)} and ((e.ativo and e.revogado_em is null) or e.revogado_em >= now() - ${`${DIAS_DO_DESLIGADO} days`}::interval)
       order by (e.revogado_em is not null), lower(e.nome) collate "C", e.id`),
  );
  return r.map((l) => ({
    id: l.id, nome: l.nome, tipo: l.tipo,
    detalhe: [NOME_DO_TIPO[l.tipo] ?? 'Aparelho', l.revogado_em ? `desligado em ${diaCurto(naLoja(new Date(l.revogado_em), loja.fuso).dia, hoje)}` : ''].filter(Boolean).join(' · '),
  }));
}
export async function umAparelho(ex: Executor, tenantId: string, lojaId: string | null, id: string): Promise<{ id: string; nome: string; tipo: string }> {
  const [l] = UUID.test(id) ? linhas(await ex.execute(sql`select e.id::text as id, e.nome, e.tipo from equipamento e where ${daLoja(tenantId, lojaId)} and e.id = ${id}::uuid`)) : [];
  if (!l) throw naoAchei(TEXTOS.aparelhoNaoAchei, 'APARELHO_NAO_ENCONTRADO');
  return { id: l.id, nome: l.nome, tipo: l.tipo };
}

export interface OQueMedir {
  oQue: OQueHouve;
  lojaId: string | null;
  quem: Pick<QuemUsava, 'grupos' | 'tudo'> | null;
  aparelho: { tipo: string } | null;
  whatsappNele: boolean | null;
  /** Que dado era e quantas pessoas: quem conta é quem abriu, quando não há acesso para o Regem medir. */
  dados: readonly GrupoDeDado[];
  quantas: number | null;
}
/** Os grupos que se sabe que dava para ver. O WhatsApp sem resposta não entra: a tela pede que alguém diga. */
function osGrupos(m: OQueMedir): GrupoDeDado[] {
  if (m.oQue === 'whatsapp') return ['conversas'];
  if (m.oQue !== 'aparelho') return GRUPOS.filter((g) => m.dados.includes(g));
  const l = new Set<GrupoDeDado>([...(m.quem?.grupos ?? []), ...(m.aparelho ? alcancaPeloAparelho(m.aparelho.tipo) : []), ...(m.whatsappNele ? (['conversas'] as const) : [])]);
  return GRUPOS.filter((g) => l.has(g));
}

export async function medirAlcance(ex: Executor, tenantId: string, m: OQueMedir, hoje: string): Promise<Alcance> {
  const grupos = osGrupos(m);
  // O que foi mandado à pessoa errada é uma parte da base, e só a loja sabe qual: o número da base inteira enganaria.
  if (m.oQue === 'pessoa_errada' || m.oQue === 'outro') return { ...SEM_ALCANCE, grupos, dito: m.quantas };
  if (!grupos.length) return SEM_ALCANCE;
  const t = sql`${tenantId}::uuid`;
  const tudo = m.quem?.tudo === true;
  const loja = (coluna: SQL): SQL => (tudo ? sql`true` : sql`(${coluna} = ${m.lojaId}::uuid or ${coluna} is null)`);
  const conta = (g: GrupoDeDado, de: SQL): SQL => (grupos.includes(g) ? sql`(select count(*) from ${de})::int` : sql`null::int`);
  const [jovem, idoso] = [somarMeses(hoje, -18 * 12), somarMeses(hoje, -60 * 12)];
  const daIdade = (dia: SQL): SQL => sql`(${dia} > ${jovem}::date or ${dia} <= ${idoso}::date)`;
  const equipe = sql`colaborador c left join colaborador_dados_pessoais d on d.colaborador_id = c.id and d.tenant_id = c.tenant_id
                     where c.tenant_id = ${t} and c.deleted_at is null and ${loja(sql`c.unidade_id`)}`;
  // Quem já foi contratado está na equipe: contar também a ficha somaria a pessoa duas vezes.
  const candidatos = sql`candidato k where k.tenant_id = ${t} and ${loja(sql`k.unidade_id`)} and ${grupos.includes('equipe') ? sql`k.colaborador_id is null` : sql`true`}`;
  const [l] = linhas(
    await ex.execute(sql`
      select ${conta('clientes', sql`cliente where tenant_id = ${t} and (nome is not null or telefone is not null)`)} as clientes,
             ${conta('conversas', sql`(select distinct telefone from whatsapp_mensagem where tenant_id = ${t}) w`)} as conversas,
             ${conta('conversas', sql`(select distinct telefone from whatsapp_mensagem where tenant_id = ${t} and direcao = 'entrada' and texto ~* 'al[eéEÉ]rg') w`)} as saude,
             ${conta('equipe', equipe)} as equipe,
             ${conta('candidatos', candidatos)} as candidatos,
             ${conta('notas', sql`(select unidade_id, comanda_id, tenant_id from nota_fiscal where tenant_id = ${t} and ${NOTA_EMITIDA}) n
                                  join comanda c on c.id = n.comanda_id and c.tenant_id = n.tenant_id where nullif(trim(c.cpf), '') is not null and ${loja(sql`n.unidade_id`)}`)} as notas,
             ${conta('equipe', sql`${equipe} and ${daIdade(sql`d.data_nascimento`)}`)} as idade_equipe,
             ${conta('candidatos', sql`${candidatos} and ${daIdade(sql`k.nascimento`)}`)} as idade_candidatos`),
  );
  const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  const idade = [n(l.idade_equipe), n(l.idade_candidatos)].filter((x): x is number => x !== null);
  return {
    grupos, clientes: n(l.clientes), conversas: n(l.conversas), saude: n(l.saude), equipe: n(l.equipe), candidatos: n(l.candidatos), notas: n(l.notas),
    idade: idade.length ? idade.reduce((s, x) => s + x, 0) : null, dito: null,
  };
}

/** Quantas coisas mudaram no Regem com o acesso de quem usava, entre dois instantes. O entrar, o sair e o próprio caso não contam. */
export async function mudouNoMeio(ex: Executor, tenantId: string, quem: string, de: Date, ate: Date): Promise<number> {
  const [l] = linhas(
    await ex.execute(sql`
      select count(*)::int as n from audit_log
       where tenant_id = ${tenantId}::uuid and actor_id = ${quem}::uuid and created_at >= ${de.toISOString()}::timestamptz and created_at <= ${ate.toISOString()}::timestamptz
         and coalesce(tipo, '') not in ('auth', 'lgpd')`),
  );
  return Number(l?.n ?? 0);
}
