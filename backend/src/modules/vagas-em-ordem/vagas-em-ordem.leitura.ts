import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { ORIGEM_DA_PRE_ENTREVISTA, paginaDaLinha } from '../vagas/vagas';
import { temFraseParaAIa } from './frase-para-ia';
import { LUGARES, type Lugar } from './texto-da-vaga';
import { diaDe, emMs, horaDe, instante, linhas, listaPg, NA_ORDEM, DE_DA_RESPOSTA, type Executor, type Loja } from './vagas-em-ordem.comum';
import {
  andamentoDaFicha, caminhoDaVaga, contaDaFicha, naOrdem, type AndamentoDaFicha, type CaminhoDaVaga, type ContaDaFicha, type HorarioDaVaga, type Peso, type RespostasDaFicha,
} from './vagas.contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE AS VAGAS EM ORDEM LEEM (fase CV4). Só leitura: a tela, a ficha, o Mister, a rotina e o aviso usam as mesmas funções, e nenhuma delas
// grava. A ordem é refeita a cada leitura pela conta de `vagas.contas.ts`; aqui se busca cada resposta, sem mais nada da pessoa.

export interface VagaViva extends HorarioDaVaga {
  id: string;
  loja: Loja;
  funcao: string;
  nome: string;
  texto: string | null;
  beneficios: string[];
  /** O dia, na loja. */
  abertaEm: string;
  versao: number;
  /** O código da Página de vagas; nulo com a página desligada, porque o link não abriria. */
  pagina: string | null;
}
export interface VagaSemHorario {
  loja: Loja;
  funcao: string;
  nome: string;
}
export interface FuncaoFechada {
  lojaId: string;
  funcao: string;
  nome: string;
}

/** As funções abertas na Página de vagas de cada loja: as que já têm os dias e o horário, as que ainda não têm, e as que dá para abrir. */
export async function vagasDas(ex: Executor, tenantId: string, lojas: readonly Loja[]): Promise<{ vagas: VagaViva[]; semHorario: VagaSemHorario[]; fechadas: FuncaoFechada[] }> {
  const vagas: VagaViva[] = [];
  const semHorario: VagaSemHorario[] = [];
  const fechadas: FuncaoFechada[] = [];
  if (!lojas.length) return { vagas, semHorario, fechadas };
  const ids = listaPg(lojas.map((l) => l.id));
  const paginas = linhas(await ex.execute(sql`select * from vaga_pagina where tenant_id = ${tenantId}::uuid and unidade_id = any(${ids}::uuid[])`));
  const vivas = linhas(await ex.execute(sql`
    select id::text as id, unidade_id::text as loja, funcao, dias, entrada, saida, texto, versao, ${emMs(sql`aberta_em`)} as "abertaEm"
      from vaga_aberta where tenant_id = ${tenantId}::uuid and unidade_id = any(${ids}::uuid[]) and fechada_em is null`));
  for (const loja of lojas) {
    const linha = paginas.find((p) => p.unidade_id === loja.id);
    if (!linha) continue;
    const pagina = paginaDaLinha(linha);
    for (const f of pagina.funcoes) {
      // Quem diz se a função está aberta é a página: a linha daqui sem ela não vale.
      if (!f.aberta) {
        fechadas.push({ lojaId: loja.id, funcao: f.codigo, nome: f.nome });
        continue;
      }
      const v = vivas.find((x) => x.loja === loja.id && x.funcao === f.codigo);
      if (!v) semHorario.push({ loja, funcao: f.codigo, nome: f.nome });
      else
        vagas.push({
          id: v.id, loja, funcao: f.codigo, nome: f.nome, dias: v.dias, entrada: v.entrada, saida: v.saida, idadeMinima: pagina.idadeMinima, texto: v.texto ?? null,
          beneficios: pagina.beneficios.map(String), abertaEm: diaDe(v.abertaEm, loja.fuso), versao: v.versao, pagina: pagina.ligada ? String(linha.codigo) : null,
        });
    }
  }
  vagas.sort((a, b) => (a.abertaEm < b.abertaEm ? -1 : a.abertaEm > b.abertaEm ? 1 : a.id < b.id ? -1 : 1));
  return { vagas, semHorario, fechadas };
}

// ─── as fichas ───────────────────────────────────────────────────────────

/** Uma ficha com o que a tela mostra dela. As respostas da conta vêm separadas: nada do resto chega à ordem. */
export interface FichaLida {
  respostas: RespostasDaFicha;
  id: string;
  loja: Loja;
  nome: string;
  funcoes: string[];
  situacao: string;
  origem: string | null;
  andamento: AndamentoDaFicha;
  dias: number;
  onde: string;
  entrevista: { dia: string; hora: string } | null;
  /** O convite que ainda vale: a tela oferece o link dele de novo. */
  convite: { id: string; porMandar: boolean; lembreteAMao: boolean } | null;
  /** Tem um texto escrito para a IA. Só marca: a conta não sabe disto. */
  marcada: boolean;
  escreveu: Array<{ onde: string; texto: string }>;
  /** Pediu para falar com uma pessoa, e ninguém respondeu ainda. */
  pediuPessoa: boolean;
  /** Pediu para não receber mensagens. */
  saiuDasMensagens: boolean;
}

/** O que a pessoa escreveu com as palavras dela. A saúde e a adaptação nunca vêm. */
function oQueEscreveu(l: any): FichaLida['escreveu'] {
  const partes: Array<[string, unknown]> = [
    ['Sobre ela', l.sobre], ['Nos horários', l.obs], ['Na conversa, sobre a experiência', l.preExperiencia], ['Na conversa, sobre os dias', l.preDias],
    ...((l.trabalhos ?? []) as any[]).map((t): [string, unknown] => [`No trabalho: ${[t.funcao, t.empresa].filter(Boolean).join(', ')}`, t.descricao]),
  ];
  return partes.map(([onde, texto]) => ({ onde, texto: String(texto ?? '').trim() })).filter((p) => p.texto);
}

/** As fichas destas lojas que entram na ordem, ou só uma. */
export async function fichasDas(ex: Executor, tenantId: string, lojas: readonly Loja[], hoje: string, diasSemResposta: number, id?: string): Promise<FichaLida[]> {
  if (!lojas.length) return [];
  const trabalhos: SQL = sql`
    select x.tempo, x.empresa, x.funcao, x.descricao, x.ordem from candidato_experiencia x where x.candidato_id = c.id and x.tenant_id = c.tenant_id and x.tipo = 'trabalho'`;
  const lidas = linhas(await ex.execute(sql`
    select c.id::text as id, c.unidade_id::text as loja, c.nome, c.funcoes, c.situacao, c.origem, c.maior_de_18 as "maiorDe18", c.experiencia, c.tipo_vaga as "tipoVaga", c.dias,
           c.turno, c.comeca, ${emMs(sql`coalesce(c.pre_concluida_em, c.recebido_em)`)} as "chegouEm", ${emMs(sql`c.entrevista_em`)} as "entrevistaEm",
           c.obs_horarios as obs, c.respostas->>'sobre' as sobre, c.pre_respostas->>'experiencia' as "preExperiencia", c.pre_respostas->>'dias' as "preDias",
           c.comunicacao_cancelada_em is not null as "saiuDasMensagens",
           c.pessoa_pedida_em is not null and (c.pessoa_respondida_em is null or c.pessoa_respondida_em < c.pessoa_pedida_em) as "pediuPessoa",
           coalesce((select jsonb_agg(t order by t.ordem) from (${trabalhos}) t), '[]'::jsonb) as trabalhos,
           ${emMs(sql`greatest(c.pessoa_respondida_em, (select max(e.criado_em) from candidato_evento e where e.candidato_id = c.id and e.tipo = 'comunicacao' and e.de = ${DE_DA_RESPOSTA}))`)} as "respondidaEm",
           k.id::text as "conviteId", k.vivo, k."saiuPor", k."criadoEm" as "conviteEm", k."escolheuEm", k."naoPodeEm", k."lembreteAMao"
      from candidato c
      left join lateral (
        select k.id, k.encerrado_em is null as vivo, k.saiu_por as "saiuPor", ${emMs(sql`k.criado_em`)} as "criadoEm", ${emMs(sql`k.escolheu_em`)} as "escolheuEm",
               ${emMs(sql`k.nao_pode_em`)} as "naoPodeEm", k.lembrete_a_mao as "lembreteAMao"
          from entrevista_convite k where k.candidato_id = c.id and k.tenant_id = c.tenant_id order by k.criado_em desc, k.id desc limit 1) k on true
     where c.tenant_id = ${tenantId}::uuid and c.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and c.situacao = any(${listaPg(NA_ORDEM)}::text[])
       ${id ? sql`and c.id = ${id}::uuid` : sql``}`));
  return lidas.map((l) => {
    const loja = lojas.find((x) => x.id === l.loja)!;
    const dia = (ms: number | null): string | null => (ms == null ? null : diaDe(ms, loja.fuso));
    const entrevista = l.entrevistaEm == null ? null : { dia: diaDe(l.entrevistaEm, loja.fuso), hora: horaDe(l.entrevistaEm, loja.fuso) };
    const a = andamentoDaFicha(
      {
        chegou: dia(l.chegouEm)!, respondida: dia(l.respondidaEm), convidada: l.vivo && !l.escolheuEm ? dia(l.conviteEm) : null, porMandar: !l.saiuPor,
        naoPode: dia(l.naoPodeEm), entrevista: entrevista && { ...entrevista, loja: loja.nome },
      },
      hoje, diasSemResposta,
    );
    const escreveu = oQueEscreveu(l);
    return {
      respostas: {
        id: l.id, maiorDe18: l.maiorDe18, experiencia: l.experiencia, tempos: (l.trabalhos as any[]).map((t) => String(t.tempo)), tipoVaga: l.tipoVaga, dias: l.dias ?? [], turno: l.turno,
        comeca: l.comeca, chegouEm: Number(l.chegouEm),
      },
      id: l.id, loja, nome: String(l.nome ?? '').trim() || 'Sem o nome', funcoes: l.funcoes ?? [], situacao: l.situacao, origem: l.origem ?? null, andamento: a.andamento, dias: a.dias, onde: a.texto,
      entrevista, convite: l.vivo ? { id: l.conviteId, porMandar: !l.saiuPor, lembreteAMao: !!l.lembreteAMao } : null,
      marcada: temFraseParaAIa(l.nome, ...(l.trabalhos as any[]).flatMap((t) => [t.empresa, t.funcao]), ...escreveu.map((p) => p.texto)),
      escreveu, pediuPessoa: !!l.pediuPessoa, saiuDasMensagens: !!l.saiuDasMensagens,
    };
  });
}

export type NaOrdem = { ficha: FichaLida; conta: ContaDaFicha };

/** As fichas de uma vaga, na ordem de olhar. */
export function asDaVaga(fichas: readonly FichaLida[], vaga: VagaViva, peso: Peso): NaOrdem[] {
  const dela = fichas.filter((f) => f.loja.id === vaga.loja.id && f.funcoes.includes(vaga.funcao));
  const porId = new Map(dela.map((f) => [f.id, f]));
  return naOrdem(dela.map((f) => f.respostas), vaga, peso).map(({ ficha, conta }) => ({ ficha: porId.get(ficha.id)!, conta }));
}
export const aConta = (f: FichaLida, vaga: VagaViva, peso: Peso): ContaDaFicha => contaDaFicha(f.respostas, vaga, peso);

/** Quem tem experiência, pode no horário inteiro e ainda não foi chamado. */
export const paraChamar = (ordem: readonly NaOrdem[]): NaOrdem[] =>
  ordem.filter(({ ficha, conta }) => conta.situacao === 'ver' && !ficha.entrevista && (!ficha.convite || ficha.convite.porMandar) && !ficha.saiuDasMensagens);

// ─── de onde vieram ──────────────────────────────────────────────────────

/** Quantas fichas vieram de cada lugar. O que não é um dos três sites, nem a conversa, chegou pela página da loja. */
export function deOndeVieram(ordem: readonly NaOrdem[]): { pagina: number; conversa: number; lugares: Record<Lugar, number> } {
  const lugares = Object.fromEntries(LUGARES.map((l) => [l.codigo, 0])) as Record<Lugar, number>;
  const r = { pagina: 0, conversa: 0, lugares };
  for (const { ficha } of ordem) {
    if (ficha.origem && ficha.origem in lugares) lugares[ficha.origem as Lugar]++;
    else if (ficha.origem === ORIGEM_DA_PRE_ENTREVISTA) r.conversa++;
    else r.pagina++;
  }
  return r;
}

// ─── os horários de entrevista ───────────────────────────────────────────

export interface HorarioLido {
  id: string;
  lojaId: string;
  inicio: number;
  dia: string;
  hora: string;
  quem: { id: string; nome: string } | null;
}

/** As conversas que ainda não começaram. */
export async function horariosDas(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date): Promise<HorarioLido[]> {
  if (!lojas.length) return [];
  return linhas(await ex.execute(sql`
    select h.id::text as id, h.unidade_id::text as loja, ${emMs(sql`h.inicio`)} as inicio, c.id::text as "candidatoId", c.nome
      from entrevista_horario h
      left join entrevista_convite k on k.id = h.convite_id and k.tenant_id = h.tenant_id
      left join candidato c on c.id = k.candidato_id and c.tenant_id = h.tenant_id
     where h.tenant_id = ${tenantId}::uuid and h.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and h.cancelado_em is null and h.inicio > ${instante(agora.getTime())}
     order by h.inicio, h.id`)).map((l) => {
    const fuso = lojas.find((x) => x.id === l.loja)!.fuso;
    return { id: l.id, lojaId: l.loja, inicio: l.inicio, dia: diaDe(l.inicio, fuso), hora: horaDe(l.inicio, fuso), quem: l.candidatoId ? { id: l.candidatoId, nome: String(l.nome ?? '') } : null };
  });
}

// ─── onde as pessoas desistem ────────────────────────────────────────────

export const DIAS_DO_CAMINHO = 30;

/** Da página à contratação, nos últimos 30 dias, das lojas pedidas. */
export async function caminhoDas(ex: Executor, tenantId: string, lojas: readonly Loja[], hoje: string, agora: Date): Promise<CaminhoDaVaga> {
  const desde = somarDias(hoje, -(DIAS_DO_CAMINHO - 1));
  const de = instanteDe(desde);
  const ate = instanteDe(somarDias(hoje, 1));
  const nas = (t: SQL): SQL => sql`${t}.tenant_id = ${tenantId}::uuid and ${t}.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[])`;
  const noPeriodo = (col: SQL): SQL => sql`${col} >= ${de} and ${col} < ${ate}`;
  const [n] = linhas(await ex.execute(sql`
    select (select coalesce(sum(a.aberturas), 0)::int from vaga_abertura a where ${nas(sql`a`)} and a.dia >= ${desde}::date and a.dia <= ${hoje}::date) as abriram,
           (select count(*)::int from pre_entrevista p where ${nas(sql`p`)} and ${noPeriodo(sql`p.iniciada_em`)}) as conversas,
           (select count(*)::int from pre_entrevista p where ${nas(sql`p`)} and ${noPeriodo(sql`p.iniciada_em`)} and p.situacao = 'concluida') as "conversasInteiras",
           (select count(*)::int from candidato c where ${nas(sql`c`)} and ${noPeriodo(sql`c.recebido_em`)} and c.situacao <> 'pre_entrevista'
               and not exists (select 1 from pre_entrevista p where p.candidato_id = c.id and p.tenant_id = c.tenant_id)) as "pelaPagina",
           (select count(*)::int from candidato c where ${nas(sql`c`)} and c.entrevista_em >= ${de} and c.entrevista_em <= ${instante(agora.getTime())}) as entrevistas,
           (select count(distinct e.candidato_id)::int from candidato_evento e join candidato c on c.id = e.candidato_id and c.tenant_id = e.tenant_id
             where ${nas(sql`c`)} and e.tipo = 'situacao' and e.para = 'contratado' and ${noPeriodo(sql`e.criado_em`)}) as contratadas`));
  const paradas = linhas(await ex.execute(sql`
    select regexp_replace(p.passo, '^[a-z]+:', '') as passo, count(*)::int as n from pre_entrevista p
     where ${nas(sql`p`)} and ${noPeriodo(sql`p.iniciada_em`)} and p.situacao <> 'concluida' group by 1`));
  return caminhoDaVaga({
    abriram: n.abriram, comecaram: n.conversas + n.pelaPagina, terminaram: n.conversasInteiras + n.pelaPagina, entrevistas: n.entrevistas, contratadas: n.contratadas,
    paradas: paradas.map((p) => ({ passo: String(p.passo), n: Number(p.n) })),
  });
}
