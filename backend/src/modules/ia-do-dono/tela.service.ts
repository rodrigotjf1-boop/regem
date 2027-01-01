import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { acessosDaEmpresa, alcanceDaLigacao, type AcessoDaPessoa } from './acesso';
import { ehPresidente, exigirAberta, exigirPresidente, lerCorpo, linhas, listaPg, proibido, recusa, UUID } from './comum';
import type { DeFora, LinhaQueSaiu, Motivo, SituacaoDaConsulta } from './consulta.contas';
import { porOrdem, situacaoDaLigacao, veOnde, type Assunto, type Ia, type SituacaoDaLigacao } from './ligacao.contas';
import type { LeituraDela } from './ligacoes-na-conversa';
import { ajusteDaEmpresa, CAMPOS_DA_LIGACAO, comoLigacao, type Ajuste } from './ligacoes.service';
import { IaDoDonoPinService } from './pin.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A TELA MOSTRA DA PORTA (fase VI3): as ligações, com a semana de cada uma, e "O que ela leu". Só o presidente. O gerente recebe uma linha: a loja
// dele e o que ele já pediu.

export interface Momento { dia: string; hora: string }
export interface LigacaoNaTela {
  id: string; ia: Ia;
  /** É a de quem está olhando? Senão, o nome da pessoa. */
  eu: boolean; dono: string;
  onde: string; assuntos: Assunto[];
  /** O que a pessoa dela vê no Regem: a tela só oferece isto em "O que ela pode ver". */
  podeVer: Assunto[];
  situacao: SituacaoDaLigacao;
  desde: string; ate: string; valeDias: number; limiteHora: number;
  ligadaPor: { eu: boolean; nome: string };
  /** A IA já entrou por ela alguma vez? */
  entrou: boolean;
  parou: (Momento & { por: 'limite' | 'codigo'; consultas: number | null; limite: number | null }) | null;
  semana: { consultas: number; recusadas: number; ultima: Momento | null };
  versao: number;
}
export interface QuadroDoPresidente {
  presidente: true; hoje: string; ajuste: Ajuste;
  pessoas: { id: string; nome: string; eu: boolean; onde: string; assuntos: Assunto[] }[];
  ligacoes: LigacaoNaTela[];
  pedidos: { id: string; ia: Ia; pessoaId: string; nome: string; loja: string; em: Momento }[];
  pin: Awaited<ReturnType<IaDoDonoPinService['pagina']>>;
}
export interface QuadroDoGerente { presidente: false; loja: string | null; pedidas: Ia[] }

const SITUACOES: readonly SituacaoDaConsulta[] = ['ok', 'parte', 'nao', 'parada', 'falhou'];
const POR_PAGINA = 30;
/** A mesma regra de `situacaoDaConsulta`, no banco: a contagem e o filtro saem do conjunto inteiro (V39). */
const SITUACAO = sql`(case when c.desfecho = 'parada' then 'parada' when c.desfecho = 'nao' then 'nao' when c.desfecho in ('falhou', 'lendo') then 'falhou' when cardinality(c.fora) > 0 then 'parte' else 'ok' end)`;
const momento = (coluna: string): SQL => sql`(case when ${sql.raw(coluna)} is null then null else json_build_object('dia', to_char(${noFuso(coluna)}, 'YYYY-MM-DD'), 'hora', to_char(${noFuso(coluna)}, 'HH24:MI')) end)`;
const semAcento = (c: SQL): SQL => sql`translate(lower(${c}), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;

@Injectable()
export class TelaDaIaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pin: IaDoDonoPinService,
  ) {}

  async quadro(u: AuthUser): Promise<QuadroDoPresidente | QuadroDoGerente> {
    exigirAberta();
    if (!ehPresidente(u)) return this.doGerente(u);
    const t = u.tenantId, hoje = hojeISO();
    const [ajuste, pessoas, ligadas, pedidos, pin] = await Promise.all([
      ajusteDaEmpresa(this.db, t),
      acessosDaEmpresa(this.db, t),
      this.db.execute(sql`
        select ${CAMPOS_DA_LIGACAO}, c.nome as dono, ql.nome as "ligadaPor", l.ligada_por::text as "ligadaPorId", l.entrou_em is not null as entrou,
               ${momento('l.parou_em')} as "parouEm", l.parou_com as "parouCom", l.parou_limite as "parouLimite",
               coalesce(s.consultas, 0) as consultas, coalesce(s.recusadas, 0) as recusadas, ${momento('s.ultima')} as ultima
          from ia_dono_ligacao l
          left join colaborador c on c.id = l.colaborador_id and c.tenant_id = l.tenant_id
          left join colaborador ql on ql.id = l.ligada_por and ql.tenant_id = l.tenant_id
          left join lateral (
            select count(*)::int as consultas, (count(*) filter (where q.desfecho = 'nao'))::int as recusadas, max(q.em) as ultima
              from ia_dono_consulta q where q.ligacao_id = l.id and q.desfecho <> 'parada' and q.em > clock_timestamp() - interval '7 days') s on true
         where l.tenant_id = ${t}::uuid and l.desligada_porque is distinct from 'pessoa' order by l.ligada_em desc, l.id`),
      this.db.execute(sql`
        select a.id::text as id, a.alvo as ia, a.pedido_por::text as "pessoaId", c.nome, u.nome as loja, ${momento('a.criado_em')} as em
          from assistente_pedido a
          join colaborador c on c.id = a.pedido_por and c.tenant_id = a.tenant_id and c.deleted_at is null
          join unidade u on u.id = a.unidade_id and u.tenant_id = a.tenant_id and u.deleted_at is null
         where a.tenant_id = ${t}::uuid and a.tipo = 'ligacao' and a.situacao = 'aberto' order by a.criado_em, a.id`),
      this.pin.pagina(u),
    ]);
    const acesso = new Map(pessoas.map((p) => [p.colaboradorId, p]));
    const nomeDaLoja = new Map(pessoas.flatMap((p) => p.lojas).map((l) => [l.id, l.nome]));
    return {
      presidente: true, hoje, ajuste,
      pessoas: pessoas.filter((p) => p.lojas.length && p.assuntos.length).map((p) => ({ id: p.colaboradorId, nome: p.nome, eu: p.colaboradorId === u.colaboradorId, onde: onde(p), assuntos: p.assuntos })),
      ligacoes: porOrdem(
        linhas(ligadas).map((r): LigacaoNaTela => {
          const l = comoLigacao(r), dela = acesso.get(l.colaboradorId) ?? null, alcance = l.desligadaPorque ? null : alcanceDaLigacao(l, dela);
          return {
            id: l.id, ia: l.ia, eu: l.colaboradorId === u.colaboradorId, dono: String(r.dono ?? ''),
            onde: veOnde(l.unidadeId ? (nomeDaLoja.get(l.unidadeId) ?? 'loja de antes') : null, (alcance?.lojas ?? dela?.lojas ?? []).map((x) => x.nome)),
            assuntos: l.assuntos, podeVer: dela?.assuntos ?? [], situacao: situacaoDaLigacao({ parou: !!l.parouPor, ate: l.ate, temAcesso: !!alcance }, hoje),
            desde: l.desde, ate: l.ate, valeDias: l.valeDias, limiteHora: ajuste.limiteHora,
            ligadaPor: { eu: r.ligadaPorId === u.colaboradorId, nome: String(r.ligadaPor ?? '') }, entrou: r.entrou === true,
            parou: l.parouPor ? { ...(r.parouEm as Momento), por: l.parouPor, consultas: r.parouCom === null ? null : Number(r.parouCom), limite: r.parouLimite === null ? null : Number(r.parouLimite) } : null,
            semana: { consultas: Number(r.consultas), recusadas: Number(r.recusadas), ultima: r.ultima ?? null }, versao: l.versao,
          };
        }),
      ),
      pedidos: linhas(pedidos) as QuadroDoPresidente['pedidos'],
      pin,
    };
  }

  private async doGerente(u: AuthUser): Promise<QuadroDoGerente> {
    const [a] = await acessosDaEmpresa(this.db, u.tenantId, u.colaboradorId);
    if (!a || a.nivel !== 'gerente') throw proibido('Esta parte é do presidente e do gerente.', 'SO_PRESIDENTE');
    const pedidas = linhas(await this.db.execute(sql`
      select distinct alvo from assistente_pedido where tenant_id = ${u.tenantId}::uuid and tipo = 'ligacao' and pedido_por = ${u.colaboradorId}::uuid and situacao = 'aberto' order by alvo`));
    return { presidente: false, loja: a.lojas[0]?.nome ?? null, pedidas: pedidas.map((p) => p.alvo as Ia) };
  }

  /** "O que ela leu": os últimos 90 dias, a mais nova primeiro. O filtro, a contagem e a página são do banco. */
  async consultas(u: AuthUser, consulta: unknown): Promise<{
    semana: { consultas: number; paradas: number; por: Record<SituacaoDaConsulta, number> };
    contagem: Record<SituacaoDaConsulta, number>; total: number; pagina: number; porPagina: number;
    ligacoes: { id: string; ia: Ia; eu: boolean; dono: string }[];
    itens: {
      id: string; ligacaoId: string; ia: Ia; eu: boolean; dono: string; loja: string | null; naLista: boolean; assunto: Assunto | 'outro'; titulo: string; situacao: SituacaoDaConsulta; motivo: Motivo | null; em: Momento;
      saiu: LinhaQueSaiu[]; linhas: number; fora: DeFora[]; quantas: number | null; limite: number | null;
    }[];
  }> {
    exigirAberta();
    exigirPresidente(u);
    const c = lerCorpo(consulta, ['situacao', 'ligacao', 'busca', 'pagina']);
    if (c.situacao !== undefined && !(SITUACOES as readonly unknown[]).includes(c.situacao)) throw recusa('Esta situação não existe.', 'SITUACAO_INVALIDA');
    if (c.ligacao !== undefined && (typeof c.ligacao !== 'string' || !UUID.test(c.ligacao))) throw recusa('Esta ligação não existe.', 'LIGACAO_INVALIDA');
    if (c.busca !== undefined && (typeof c.busca !== 'string' || c.busca.length > 100)) throw recusa('Busque com menos letras.', 'BUSCA_INVALIDA');
    const pagina = c.pagina === undefined ? 1 : Number(c.pagina);
    if (!Number.isInteger(pagina) || pagina < 1 || pagina > 10_000) throw recusa('Esta página não existe.', 'PAGINA_INVALIDA');
    const t = u.tenantId, procura = String(c.busca ?? '').replace(/\s+/g, ' ').trim();
    const base = sql`from ia_dono_consulta c join ia_dono_ligacao l on l.id = c.ligacao_id and l.tenant_id = c.tenant_id left join colaborador p on p.id = l.colaborador_id and p.tenant_id = l.tenant_id`;
    const quais = sql`c.tenant_id = ${t}::uuid
      ${c.ligacao ? sql`and c.ligacao_id = ${c.ligacao}::uuid` : sql``}
      ${procura ? sql`and strpos(${semAcento(sql`c.titulo || ' ' || l.ia || ' ' || coalesce(p.nome, '')`)}, ${semAcento(sql`${procura}::text`)}) > 0` : sql``}`;
    const [conta, semana, itens, ligacoes] = await Promise.all([
      this.db.execute(sql`select ${SITUACAO} as situacao, count(*)::int as n ${base} where ${quais} group by 1`),
      this.db.execute(sql`select ${SITUACAO} as situacao, count(*)::int as n from ia_dono_consulta c where c.tenant_id = ${t}::uuid and c.em > clock_timestamp() - interval '7 days' group by 1`),
      this.db.execute(sql`
        select c.id::text as id, c.ligacao_id::text as "ligacaoId", l.ia, l.colaborador_id = ${u.colaboradorId}::uuid as eu, coalesce(p.nome, '') as dono, un.nome as loja,
               l.desligada_porque is distinct from 'pessoa' as "naLista", c.assunto, c.titulo, ${SITUACAO} as situacao, c.motivo, ${momento('c.em')} as em, c.saiu, c.linhas, c.fora, c.quantas, c.limite
          ${base} left join unidade un on un.id = l.unidade_id and un.tenant_id = l.tenant_id
         where ${quais} ${c.situacao ? sql`and ${SITUACAO} = ${c.situacao}` : sql``}
         order by c.em desc, c.ordem desc limit ${POR_PAGINA} offset ${(pagina - 1) * POR_PAGINA}`),
      this.db.execute(sql`
        select l.id::text as id, l.ia, l.colaborador_id = ${u.colaboradorId}::uuid as eu, coalesce(p.nome, '') as dono
          from ia_dono_ligacao l left join colaborador p on p.id = l.colaborador_id and p.tenant_id = l.tenant_id
         where l.tenant_id = ${t}::uuid and exists (select 1 from ia_dono_consulta c where c.ligacao_id = l.id) order by l.ligada_em desc, l.id`),
    ]);
    const contagem = porSituacao(linhas(conta)), daSemana = porSituacao(linhas(semana));
    return {
      semana: { consultas: SITUACOES.reduce((s, x) => s + (x === 'parada' ? 0 : daSemana[x]), 0), paradas: daSemana.parada, por: daSemana },
      contagem, total: c.situacao ? contagem[c.situacao as SituacaoDaConsulta] : SITUACOES.reduce((s, x) => s + contagem[x], 0), pagina, porPagina: POR_PAGINA,
      ligacoes: linhas(ligacoes) as any, itens: linhas(itens) as any,
    };
  }

  /** O que foi lido num dia da loja, a mais nova primeiro (VI4: "o que a minha IA leu ontem?"). `quais`: só estas ligações; nulo, todas. */
  async lidasNoDia(u: AuthUser, dia: string, quais: readonly string[] | null, quantas: number): Promise<{ total: number; itens: LeituraDela[] }> {
    exigirAberta();
    exigirPresidente(u);
    const lidas = linhas(
      await this.db.execute(sql`
        select l.ia, l.colaborador_id = ${u.colaboradorId}::uuid as eu, coalesce(p.nome, '') as dono, un.nome as loja, c.assunto, c.titulo, ${SITUACAO} as situacao, c.motivo, ${momento('c.em')} as em,
               c.saiu, c.linhas, c.fora, count(*) over ()::int as total
          from ia_dono_consulta c
          join ia_dono_ligacao l on l.id = c.ligacao_id and l.tenant_id = c.tenant_id
          left join colaborador p on p.id = l.colaborador_id and p.tenant_id = l.tenant_id
          left join unidade un on un.id = l.unidade_id and un.tenant_id = l.tenant_id
         where c.tenant_id = ${u.tenantId}::uuid and ${noPeriodoDeDias(sql`c.em`, dia, dia)} ${quais ? sql`and c.ligacao_id = any(${listaPg(quais)}::uuid[])` : sql``}
         order by c.em desc, c.ordem desc limit ${quantas}`),
    );
    return { total: lidas[0]?.total ?? 0, itens: lidas.map(({ total: _, ...i }) => ({ ...i, saiu: i.saiu ?? [], fora: i.fora ?? [], linhas: Number(i.linhas ?? 0) }) as LeituraDela) };
  }
}

const porSituacao = (L: any[]): Record<SituacaoDaConsulta, number> => Object.fromEntries(SITUACOES.map((s) => [s, Number(L.find((x) => x.situacao === s)?.n ?? 0)])) as Record<SituacaoDaConsulta, number>;
const onde = (p: AcessoDaPessoa): string => veOnde(p.presa && !p.lojaUnica ? p.lojas[0].nome : null, p.lojas.map((l) => l.nome));
