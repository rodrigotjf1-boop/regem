import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { AuthUser } from '../../auth/auth-user';
import { PIN_INVALIDO } from '../../common/autorizacao-gestor';
import { somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import {
  naoCabeDaMontagem,
  planoDaPublicacao,
  previaDaMontagem,
  resumoDaEscala,
  resumoDoResto,
  type LinhaDaEscala,
  type MudancaDaEscala,
  type NaoCabe,
  type PreviaDaMontagem,
  type RegraLida,
} from '../../common/escala-montagem';
import { idEscalaAlocacao } from '../../common/id-deterministico';
import { MODOS_DA_MONTAGEM, type EntradaDoMontador, type ModoDaMontagem, type PessoaDaMontagem, type TurnoDoMontador, type TurnoMontado } from '../../common/montador-da-escala';
import { montarNaOutraLinha, PRAZO_DA_MONTAGEM_MS } from '../../common/montador-na-outra-linha';
import { ehDia } from '../../common/regras-escala';
import {
  comOsFatos,
  forcaDoTipo,
  MAX_DIAS_DA_CONFERENCIA,
  NOMES_DOS_TIPOS,
  REGRAS_DA_LEI,
  resumoDaRegra,
  TIPOS_DE_REGRA_DA_LOJA,
  type DiaNaConferencia,
  type NomesDaLoja,
} from '../../common/regras-da-loja';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehPinDeAprovacao, TEXTOS_DA_APROVACAO, type PinDaPagina } from '../mister/mister-aprovacao';
import { ACAO_PIN_ERRADO_NA_ESCALA, conferirPinDoMister, pinDaPagina, pinTravadoNoDia } from '../mister/mister-aprovacao.service';
import { EscalaRegrasDaLojaService, paraAConferencia } from './escala-regras-da-loja.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const lista = (ids: Iterable<string>) => `{${[...ids].join(',')}}`;
const codigoDoPg = (e: any): string | undefined => e?.code ?? e?.cause?.code;
const hhmm = (h: unknown): string | null => (h ? String(h).slice(0, 5) : null);

/** A montagem que passou disto sem terminar morreu com o processo (a API reiniciou): a fila espera até 40 s e monta em até 23 s. */
const MONTANDO_VENCE_S = 90;
/** Quanto tempo uma montagem pronta espera para ser publicada. */
const PRONTA_VENCE_H = 24;
const GUARDAR_DIAS = 7;
const PIN_TENTATIVAS = 5;
/** "Em cima da hora" (EC-7): os próximos 7 dias só mudam se não houver outro jeito. */
const DIAS_EM_CIMA_DA_HORA = 7;
const MAX_PESSOAS = 60;

export const TEXTOS_DA_MONTAGEM = {
  sem_tempo: `Não deu para montar agora (o servidor demorou mais de ${PRAZO_DA_MONTAGEM_MS / 1000} segundos). Nada foi gravado; a escala continua como está.`,
  sem_pessoas: 'Nenhuma das pessoas escolhidas pode ser escalada neste período. Nada foi gravado; a escala continua como está.',
  defeito: 'Não deu para montar agora: a conferência da lei não aceitou o resultado. Nada foi gravado; a escala continua como está.',
  erro: 'Não deu para montar agora. Nada foi gravado; a escala continua como está.',
  escalaMudou: 'A escala deste período mudou depois desta montagem, e publicar agora desfaria o que mudou. Monte de novo.',
  regrasMudaram: 'As regras da loja, os dias fechados ou o cadastro de alguém mudaram depois desta montagem. Monte de novo.',
  venceu: 'Esta montagem é de outro dia. Monte de novo antes de publicar.',
  bloqueada: `Foram ${PIN_TENTATIVAS} PIN errados nesta montagem. Monte de novo para tentar outra vez.`,
  travadoNoDia: 'Foram PIN errados demais nas últimas 24 horas: o seu PIN de aprovação fica travado até amanhã. Nada foi publicado.',
} as const;

type MotivoDoErro = 'sem_tempo' | 'sem_pessoas' | 'defeito' | 'erro';

type PessoaLida = PessoaDaMontagem & { funcao: string; intermitente: boolean; motivo: string | null };

type Lido = {
  loja: { id: string; nome: string };
  nomes: NomesDaLoja;
  gente: PessoaLida[];
  regras: RegraLida[];
  deOutraVersao: number;
  horarios: Map<string, TurnoDoMontador>;
  postos: Map<string, string[]>;
  fechados: Set<string>;
  linhas: LinhaDaEscala[];
  antes: LinhaDaEscala[];
  vagos: LinhaDaEscala[];
  ocupados: Set<string>;
  entrada: EntradaDoMontador;
  lidoEscala: string;
  lidoRegras: string;
};

/** O que fica gravado de uma montagem: o cru (para publicar) e o que a tela mostra. */
type Resultado = {
  turnos?: TurnoMontado[];
  semGente?: { regraId: string; data: string; pede: number; tem: number }[];
  previa?: PreviaDaMontagem;
  naoCabe?: NaoCabe;
  fora?: { p: string; nome: string; inteiro: boolean; motivos: string[] }[];
};

function recusar(message: string, code: string): never {
  throw new BadRequestException({ message, code });
}
const conflito = (message: string, code: string, details?: Record<string, unknown>) => new ConflictException({ message, code, ...(details ? { details } : {}) });

/**
 * MONTAR A ESCALA (fase E2 de `docs/plano-escala-pela-conversa.md`): a leitura do período, o montador numa linha à parte, a prévia
 * e o publicar com o PIN de aprovação. Só nuvem (mig 606); o servidor da loja recebe as alocações pelo caminho de sempre.
 */
@Injectable()
export class EscalaMontagemService {
  private readonly log = new Logger(EscalaMontagemService.name);
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly regrasDaLoja: EscalaRegrasDaLojaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ── A leitura ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * As pessoas da loja e a vaga de cada uma: o posto (com a função) e o turno que ela mais usa na escala desta loja, dos últimos 60
   * dias em diante; sem nenhum, os da última "Gerar escala". `motivo`: por que não entra na montagem.
   */
  async genteDaLoja(tenantId: string, lojaId: string, hoje: string, exec: any): Promise<PessoaLida[]> {
    const r = linhas(
      await exec.execute(sql`
        with usada as (
          select a.colaborador_id, a.etiqueta_id, a.turno_id, count(*) as n, max(a.data) as ultima
            from escala_alocacao a
            join etiqueta e on e.id = a.etiqueta_id and e.tenant_id = a.tenant_id and e.deleted_at is null
            join turno t on t.id = a.turno_id and t.tenant_id = a.tenant_id and t.deleted_at is null
           where a.tenant_id = ${tenantId}::uuid and a.unidade_id = ${lojaId}::uuid and a.deleted_at is null
             and a.colaborador_id is not null and a.data >= ${somarDias(hoje, -60)}::date
           group by 1, 2, 3
        ), vaga as (
          select distinct on (u.colaborador_id) u.colaborador_id, u.etiqueta_id, u.turno_id
            from usada u order by u.colaborador_id, u.n desc, u.ultima desc, u.etiqueta_id, u.turno_id
        ), gerada as (
          select distinct on (g.colaborador_id) g.colaborador_id, g.etiqueta_id, g.turno_id
            from escala_regra g
            join etiqueta e on e.id = g.etiqueta_id and e.tenant_id = g.tenant_id and e.deleted_at is null
            join turno t on t.id = g.turno_id and t.tenant_id = g.tenant_id and t.deleted_at is null
           where g.tenant_id = ${tenantId}::uuid and g.unidade_id = ${lojaId}::uuid and g.deleted_at is null and g.ativo
           order by g.colaborador_id, g.data_fim desc, g.created_at desc, g.id
        )
        select c.id::text as id, c.nome, c.jornada_tipo, c.vinculo::text as vinculo, c.status,
               (c.aviso_fim is not null or c.desligamento_data is not null) as saindo,
               coalesce(v.etiqueta_id, g.etiqueta_id)::text as etiqueta_id, coalesce(v.turno_id, g.turno_id)::text as turno_id,
               e.funcao_id::text as funcao_id, f.nome as funcao,
               coalesce(rt.domingo_quinzenal, false) as domingo_quinzenal, coalesce(rt.menor_18, false) as menor_18,
               coalesce(rt.admissao_pendente, false) as admissao_pendente
          from colaborador c
          left join vaga v on v.colaborador_id = c.id
          left join gerada g on g.colaborador_id = c.id
          left join etiqueta e on e.id = coalesce(v.etiqueta_id, g.etiqueta_id) and e.tenant_id = c.tenant_id
          left join funcao f on f.id = e.funcao_id and f.tenant_id = c.tenant_id
          left join colaborador_regra_trabalho rt on rt.id = c.id and rt.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.desligado_em is null
           -- O MEI prestador escolhe os pedidos que leva: nunca entra na Escala (mig 596).
           and c.vinculo::text is distinct from 'mei'
           and (c.unidade_id = ${lojaId}::uuid or v.colaborador_id is not null)
         order by c.nome collate "C", c.id`),
    );
    return r.map((c) => ({
      id: String(c.id),
      nome: String(c.nome),
      jornadaTipo: c.jornada_tipo ?? null,
      etiquetaId: String(c.etiqueta_id ?? ''),
      funcaoId: String(c.funcao_id ?? ''),
      funcao: String(c.funcao ?? ''),
      turnoId: String(c.turno_id ?? ''),
      domingoQuinzenal: c.domingo_quinzenal === true,
      menor18: c.menor_18 === true,
      admissaoPendente: c.admissao_pendente === true,
      intermitente: c.vinculo === 'intermitente',
      motivo:
        c.vinculo === 'intermitente'
          ? 'Intermitente: entra pelo turno oferecido, não pela montagem.'
          : c.saindo === true
            ? 'Em desligamento: a escala dela segue o aviso.'
            : c.status !== 'ativo'
              ? 'Cadastro bloqueado.'
              : c.admissao_pendente === true
                ? 'Admissão pendente: falta o contrato, o exame ou o registro.'
                : !c.etiqueta_id || !c.funcao_id || !c.turno_id
                  ? 'Ainda sem função e turno na escala desta loja: coloque a pessoa na Escala uma vez.'
                  : null,
    }));
  }

  /** As regras da loja desta versão, com a frase e a versão de cada uma, e as férias do calendário. */
  private async regrasParaMontar(tenantId: string, lojaId: string, de: string, ate: string, nomes: NomesDaLoja, exec: any) {
    const lidas = await this.regrasDaLoja.regrasVivas(tenantId, lojaId, exec);
    await this.regrasDaLoja.nomearQuemSaiu(tenantId, lidas, nomes, exec);
    const conhecidas = lidas.filter((r) => (TIPOS_DE_REGRA_DA_LOJA as readonly string[]).includes(String(r.tipo)));
    const ferias = await this.regrasDaLoja.feriasDoCalendario(tenantId, de, ate, exec);
    const regras: RegraLida[] = [
      ...conhecidas.map((r) => ({ ...paraAConferencia(r), frase: r.frase ?? null, versao: String(r.versao) })),
      ...ferias.map((r) => ({ ...r, frase: null, versao: null })),
    ];
    return { regras, deOutraVersao: lidas.length - conhecidas.length };
  }

  /**
   * Tudo o que a montagem lê, do banco ou da transação do publicar (em sequência: a transação tem uma conexão só — V136). Com
   * `travar`, as linhas da escala lidas ficam presas até o fim da transação.
   */
  private async ler(
    tenantId: string,
    loja: { id: string; nome: string },
    { de, ate, pessoas: pessoasIds, modo }: { de: string; ate: string; pessoas: string[]; modo: ModoDaMontagem },
    exec: any,
    travar = false,
  ): Promise<Lido> {
    const janelaDe = somarDias(de, -42);
    const janelaAte = somarDias(ate, 21);
    const hoje = await dataDaLoja(exec, tenantId, loja.id);
    const { nomes } = await this.regrasDaLoja.cadastroDaLoja(tenantId, loja.id, exec);
    const { regras, deOutraVersao } = await this.regrasParaMontar(tenantId, loja.id, janelaDe, janelaAte, nomes, exec);
    const fechados = await this.regrasDaLoja.diasFechados(tenantId, loja.id, janelaDe, janelaAte, exec);
    const gente = await this.genteDaLoja(tenantId, loja.id, hoje, exec);
    for (const g of gente) if (!nomes.pessoas.has(g.id)) nomes.pessoas.set(g.id, g.nome);

    const horarios = new Map<string, TurnoDoMontador>();
    for (const t of linhas(
      await exec.execute(sql`
        select t.id::text as id, t.hora_inicio::text as hi, t.hora_fim::text as hf, t.pausa_inicio::text as pi, t.pausa_fim::text as pf
          from turno t where t.tenant_id = ${tenantId}::uuid and t.unidade_id = ${loja.id}::uuid and t.deleted_at is null
         order by t.id`),
    ))
      horarios.set(String(t.id), { horaInicio: hhmm(t.hi) as string, horaFim: hhmm(t.hf) as string, pausaInicio: hhmm(t.pi), pausaFim: hhmm(t.pf) });

    const postos = new Map<string, string[]>();
    for (const e of linhas(
      await exec.execute(sql`
        select e.id::text as id, e.funcao_id::text as funcao_id from etiqueta e
         where e.tenant_id = ${tenantId}::uuid and e.unidade_id = ${loja.id}::uuid and e.deleted_at is null
         order by e.sigla collate "C", e.contador, e.id`),
    ))
      postos.set(String(e.funcao_id), [...(postos.get(String(e.funcao_id)) ?? []), String(e.id)]);

    // A escala: os dias de quem entra e de quem já está nesta loja no período (na janela inteira, em todas as lojas) e as vagas.
    const lidas: LinhaDaEscala[] = linhas(
      await exec.execute(sql`
        with gente as (
          select unnest(${lista(pessoasIds)}::uuid[]) as id
          union
          select x.colaborador_id from escala_alocacao x
           where x.tenant_id = ${tenantId}::uuid and x.unidade_id = ${loja.id}::uuid and x.deleted_at is null
             and x.colaborador_id is not null and x.data between ${de}::date and ${ate}::date
        )
        select a.id::text as id, a.colaborador_id::text as colaborador_id, a.data::text as data, (a.unidade_id = ${loja.id}::uuid) as da_loja,
               a.etiqueta_id::text as etiqueta_id, e.funcao_id::text as funcao_id, a.turno_id::text as turno_id,
               coalesce(a.hora_inicio_override, t.hora_inicio)::text as hi, coalesce(a.hora_fim_override, t.hora_fim)::text as hf,
               coalesce(a.pausa_inicio_override, t.pausa_inicio)::text as pi, coalesce(a.pausa_fim_override, t.pausa_fim)::text as pf,
               a.presenca, (o.id is not null) as oferecida
          from escala_alocacao a
          join turno t on t.id = a.turno_id and t.tenant_id = a.tenant_id
          left join etiqueta e on e.id = a.etiqueta_id and e.tenant_id = a.tenant_id
          left join turno_oferecido o on o.escala_alocacao_id = a.id and o.tenant_id = a.tenant_id
         where a.tenant_id = ${tenantId}::uuid and a.deleted_at is null
           and ((a.colaborador_id in (select id from gente) and a.data between ${janelaDe}::date and ${janelaAte}::date)
             or (a.colaborador_id is null and a.unidade_id = ${loja.id}::uuid and a.data between ${de}::date and ${ate}::date))
         order by a.data, a.id
         ${travar ? sql`for update of a` : sql``}`),
    ).map((a) => ({
      id: String(a.id),
      colaboradorId: a.colaborador_id ?? null,
      data: String(a.data),
      daLoja: a.da_loja === true,
      etiquetaId: String(a.etiqueta_id),
      funcaoId: a.funcao_id ?? null,
      turnoId: String(a.turno_id),
      horaInicio: hhmm(a.hi) as string,
      horaFim: hhmm(a.hf) as string,
      pausaInicio: hhmm(a.pi),
      pausaFim: hhmm(a.pf),
      presenca: String(a.presenca),
      oferecida: a.oferecida === true,
    }));

    const entram = new Set(pessoasIds);
    const doPeriodo = (l: LinhaDaEscala) => l.daLoja && l.data >= de && l.data <= ate;
    // O que a montagem refaz: os turnos desta loja, no período, de quem entrou nela — menos os que já têm a presença marcada.
    const antes = lidas.filter((l) => doPeriodo(l) && l.colaboradorId !== null && entram.has(l.colaboradorId) && l.presenca === 'prevista');
    const vagos = lidas.filter((l) => l.colaboradorId === null && !l.oferecida);
    const saem = new Set([...antes, ...vagos].map((l) => l.id));
    const ocupados = new Set(lidas.filter((l) => doPeriodo(l) && !saem.has(l.id)).map((l) => `${l.etiquetaId}|${l.data}|${l.turnoId}`));
    const horarioDaLinha = (l: LinhaDaEscala) => ({ horaInicio: l.horaInicio, horaFim: l.horaFim, pausaInicio: l.pausaInicio, pausaFim: l.pausaFim });
    // O que já aconteceu vence a escala escrita: "a Rosa folgou ontem" conta como folga daqui para a frente.
    const fixos: DiaNaConferencia[] = comOsFatos(
      lidas
        .filter((l) => l.colaboradorId !== null && !saem.has(l.id))
        .map((l) => ({ colaboradorId: l.colaboradorId as string, data: l.data, daLoja: l.daLoja, funcaoId: l.funcaoId, turnoId: l.turnoId, ...horarioDaLinha(l) })),
      regras,
      hoje,
    );
    const pessoas = gente.filter((g) => entram.has(g.id) && !g.motivo);
    const paraOMontador: PessoaDaMontagem[] = pessoas.map((p) => ({
      id: p.id,
      nome: p.nome,
      jornadaTipo: p.jornadaTipo,
      etiquetaId: p.etiquetaId,
      funcaoId: p.funcaoId,
      turnoId: p.turnoId,
      domingoQuinzenal: p.domingoQuinzenal,
      menor18: p.menor18,
      admissaoPendente: p.admissaoPendente,
    }));

    // Quem está nesta loja no período e veio de outra: só o nome.
    const semNome = [...new Set(lidas.map((l) => l.colaboradorId).filter((id): id is string => id !== null && !nomes.pessoas.has(id)))];
    if (semNome.length)
      for (const c of linhas(await exec.execute(sql`select c.id::text as id, c.nome from colaborador c where c.tenant_id = ${tenantId}::uuid and c.id = any(${lista(semNome)}::uuid[])`)))
        nomes.pessoas.set(String(c.id), String(c.nome));

    return {
      loja,
      nomes,
      gente,
      regras,
      deOutraVersao,
      horarios,
      postos,
      fechados,
      linhas: lidas,
      antes,
      vagos,
      ocupados,
      entrada: {
        de,
        ate,
        janelaDe,
        janelaAte,
        pessoas: paraOMontador,
        turnos: horarios,
        fixos,
        regras: regras.map(({ frase: _f, versao: _v, ...r }) => r),
        nomes,
        fechados,
        postos: { daFuncao: postos, ocupados },
        modo,
        atual: antes.map((l) => ({ colaboradorId: l.colaboradorId as string, data: l.data, etiquetaId: l.etiquetaId, funcaoId: l.funcaoId, turnoId: l.turnoId, ...horarioDaLinha(l) })),
        perto: somarDias(hoje, DIAS_EM_CIMA_DA_HORA),
        prazoMs: PRAZO_DA_MONTAGEM_MS,
      },
      lidoEscala: resumoDaEscala(lidas, de, ate),
      lidoRegras: resumoDoResto([
        regras.map((r) => [r.id, r.versao, r.params, r.forca, r.situacao, r.valeDe, r.valeAte]),
        [...fechados].sort(),
        paraOMontador.map(({ nome: _n, ...p }) => p),
        [...horarios],
        [...postos],
      ]),
    };
  }

  // ── Antes de montar ─────────────────────────────────────────────────────────────────────────────────────────────────

  /** GET /escala/montar — quem entra (e quem não, com o motivo), as regras que valem, os turnos e a última montagem da loja. */
  async preparo(tenantId: string, unidadeId: string | null | undefined) {
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    const hoje = await dataDaLoja(this.db, tenantId, loja.id);
    const gente = await this.genteDaLoja(tenantId, loja.id, hoje, this.db);
    const { nomes } = await this.regrasDaLoja.cadastroDaLoja(tenantId, loja.id);
    const { regras, deOutraVersao } = await this.regrasParaMontar(tenantId, loja.id, hoje, somarDias(hoje, MAX_DIAS_DA_CONFERENCIA + 60), nomes, this.db);
    const daLoja = regras.filter((r) => r.situacao === 'valendo' && !r.id.startsWith('ferias:') && (!r.valeAte || r.valeAte > hoje));
    const [ultima] = linhas(
      await this.db.execute(sql`
        select m.id::text as id, m.de::text as de, m.ate::text as ate, m.criado_por_nome, m.criado_em,
               case when m.situacao = 'montando' and m.criado_em < clock_timestamp() - make_interval(secs => ${MONTANDO_VENCE_S}) then 'erro' else m.situacao end as situacao
          from escala_montagem m
         where m.tenant_id = ${tenantId}::uuid and m.unidade_id = ${loja.id}::uuid
         order by m.criado_em desc, m.id limit 1`),
    );
    // Até que dia alguém já está escalado: a montagem que passa por esses dias mexe numa escala que existe.
    const [escalada] = linhas(
      await this.db.execute(sql`
        select max(a.data)::text as ate from escala_alocacao a
         where a.tenant_id = ${tenantId}::uuid and a.unidade_id = ${loja.id}::uuid and a.deleted_at is null
           and a.colaborador_id is not null and a.data > ${hoje}::date`),
    );
    return {
      loja,
      amanha: somarDias(hoje, 1),
      escaladoAte: (escalada?.ate as string | null) ?? null,
      maxDias: MAX_DIAS_DA_CONFERENCIA,
      pessoas: gente.filter((g) => !g.motivo).map((g) => ({ id: g.id, nome: g.nome, funcao: g.funcao, jornadaTipo: g.jornadaTipo })),
      fora: gente.filter((g) => g.motivo).map((g) => ({ id: g.id, nome: g.nome, motivo: g.motivo as string })),
      regras: daLoja.map((r) => ({
        id: r.id,
        nomeDoTipo: NOMES_DOS_TIPOS[r.tipo],
        resumo: resumoDaRegra(r.tipo, r.params as never, nomes),
        forca: r.forca,
        valeDe: r.valeDe,
        valeAte: r.valeAte,
      })),
      regrasDeOutraVersao: deOutraVersao,
      lei: REGRAS_DA_LEI,
      ultima: ultima
        ? { id: String(ultima.id), de: String(ultima.de), ate: String(ultima.ate), situacao: String(ultima.situacao), criadoPorNome: ultima.criado_por_nome ?? null, criadoEm: ultima.criado_em }
        : null,
    };
  }

  private lerPedido(corpo: any): { de: string; ate: string; pessoas: string[]; modo: ModoDaMontagem; chave: string; lojaId?: string } {
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) recusar('Mande o período e as pessoas.', 'PEDIDO_INVALIDO');
    const sobra = Object.keys(corpo).filter((k) => !['de', 'ate', 'pessoas', 'modo', 'chave', 'lojaId'].includes(k));
    if (sobra.length) recusar(`Campo que esta rota não tem: ${sobra.join(', ')}.`, 'PEDIDO_INVALIDO');
    const { de, ate, pessoas, modo = 'menor_mudanca', chave, lojaId } = corpo;
    if (!ehDia(de) || !ehDia(ate)) recusar('Escolha o período: o primeiro e o último dia.', 'PERIODO_INVALIDO');
    if (ate < de) recusar('O último dia vem antes do primeiro.', 'PERIODO_INVALIDO');
    if (somarDias(de, MAX_DIAS_DA_CONFERENCIA - 1) < ate) recusar(`Monte até ${MAX_DIAS_DA_CONFERENCIA} dias de cada vez.`, 'PERIODO_LONGO');
    if (!Array.isArray(pessoas) || !pessoas.length) recusar('Escolha quem entra na montagem.', 'SEM_PESSOAS');
    if (pessoas.length > MAX_PESSOAS) recusar(`Uma montagem vai até ${MAX_PESSOAS} pessoas.`, 'PESSOAS_DEMAIS');
    if (!pessoas.every((p: unknown) => typeof p === 'string' && UUID.test(p))) recusar('Pessoa inválida na lista.', 'PESSOA_INVALIDA');
    if (!(MODOS_DA_MONTAGEM as readonly unknown[]).includes(modo)) recusar('Escolha o que fazer com a escala que já existe.', 'MODO_INVALIDO');
    if (typeof chave !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(chave)) recusar('Mande a chave do pedido.', 'SEM_CHAVE');
    if (lojaId !== undefined && typeof lojaId !== 'string') recusar('Loja inválida.', 'PEDIDO_INVALIDO');
    return { de, ate, pessoas: [...new Set((pessoas as string[]).map((p) => p.toLowerCase()))].sort(), modo, chave, lojaId };
  }

  /** POST /escala/montar — lê o período, abre a montagem e deixa o montador rodando; a tela acompanha pelo id. */
  async montar(user: AuthUser, unidadeId: string | null | undefined, corpo: unknown) {
    const tenantId = user.tenantId;
    const p = this.lerPedido(corpo);
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    if (p.lojaId !== undefined && p.lojaId !== loja.id)
      throw conflito(`A loja escolhida mudou para ${loja.nome} em outra aba. Abra "Montar escala" de novo.`, 'LOJA_MUDOU');

    // A repetição do mesmo pedido (a resposta se perdeu) devolve a mesma montagem; a chave com outro pedido, 409.
    const mesma = async () => {
      const [m] = linhas(
        await this.db.execute(sql`
          select m.id::text as id, m.unidade_id::text as unidade_id, m.de::text as de, m.ate::text as ate, m.pessoas::text[] as pessoas, m.modo, m.situacao
            from escala_montagem m where m.tenant_id = ${tenantId}::uuid and m.chave = ${p.chave}`),
      );
      if (!m) return null;
      if (m.unidade_id !== loja.id || m.de !== p.de || m.ate !== p.ate || m.modo !== p.modo || [...(m.pessoas as string[])].sort().join() !== p.pessoas.join())
        throw conflito('Este pedido já foi usado para outra montagem. Tente de novo.', 'CHAVE_USADA');
      return { id: String(m.id), situacao: String(m.situacao), repetido: true };
    };
    const ja = await mesma();
    if (ja) return ja;

    const hoje = await dataDaLoja(this.db, tenantId, loja.id);
    if (p.de <= hoje) recusar('A montagem começa de amanhã em diante: o dia de hoje e os que passaram não mudam por aqui.', 'PERIODO_PASSADO');

    const lido = await this.ler(tenantId, loja, p, this.db);
    const gente = new Map(lido.gente.map((g) => [g.id, g]));
    const naoEntram = p.pessoas.filter((id) => !gente.has(id) || gente.get(id)?.motivo);
    if (naoEntram.length)
      throw conflito('Alguém da lista não pode mais entrar na montagem. Confira as pessoas.', 'PESSOAS_MUDARAM', {
        pessoas: naoEntram.map((id) => ({ id, nome: gente.get(id)?.nome ?? null, motivo: gente.get(id)?.motivo ?? 'Não está mais nesta loja.' })),
      });

    let id: string;
    try {
      id = await this.db.transaction(async (tx: any) => {
        // A que ficou "montando" quando a API reiniciou deixa a loja livre; as antigas não publicadas saem.
        await tx.execute(sql`
          update escala_montagem set situacao = 'erro', motivo = 'sem_tempo', updated_at = clock_timestamp()
           where tenant_id = ${tenantId}::uuid and unidade_id = ${loja.id}::uuid and situacao = 'montando'
             and criado_em < clock_timestamp() - make_interval(secs => ${MONTANDO_VENCE_S})`);
        await tx.execute(sql`
          delete from escala_montagem
           where tenant_id = ${tenantId}::uuid and unidade_id = ${loja.id}::uuid and situacao not in ('publicada', 'montando')
             and criado_em < clock_timestamp() - make_interval(days => ${GUARDAR_DIAS})`);
        const [n] = linhas(
          await tx.execute(sql`
            insert into escala_montagem (tenant_id, unidade_id, chave, de, ate, pessoas, modo, lido_escala, lido_regras, criado_por, criado_por_nome)
            values (${tenantId}::uuid, ${loja.id}::uuid, ${p.chave}, ${p.de}::date, ${p.ate}::date, ${lista(p.pessoas)}::uuid[], ${p.modo},
                    ${lido.lidoEscala}, ${lido.lidoRegras}, ${user.colaboradorId ?? null}, ${user.nome ?? null})
            returning id::text as id`),
        );
        return String(n.id);
      });
    } catch (e) {
      if (codigoDoPg(e) !== '23505') throw e;
      const repetida = await mesma();
      if (repetida) return repetida;
      const [m] = linhas(
        await this.db.execute(sql`
          select m.id::text as id, m.de::text as de, m.ate::text as ate, m.criado_por_nome from escala_montagem m
           where m.tenant_id = ${tenantId}::uuid and m.unidade_id = ${loja.id}::uuid and m.situacao = 'montando'`),
      );
      throw conflito(`${m?.criado_por_nome ?? 'Outra pessoa'} está montando a escala desta loja agora. Espere alguns segundos.`, 'JA_MONTANDO', { montagemId: m?.id ?? null });
    }
    // Segue sem segurar a resposta. `rodar` nunca rejeita (V3).
    void this.rodar(tenantId, id, lido);
    return { id, situacao: 'montando', repetido: false };
  }

  /** O montador e a gravação do que ele devolveu. Toda falha vira a situação "erro", com o motivo; nunca rejeita. */
  private async rodar(tenantId: string, id: string, lido: Lido): Promise<void> {
    let situacao: 'pronta' | 'nao_cabe' | 'erro' = 'erro';
    let motivo: MotivoDoErro | null = 'erro';
    let resultado: Resultado | null = null;
    try {
      const resposta = await montarNaOutraLinha(lido.entrada);
      if ('erro' in resposta) this.log.error(`montagem ${id}: ${resposta.erro}`);
      else {
        const r = resposta.resultado;
        if (r.situacao === 'pronta') {
          situacao = 'pronta';
          motivo = null;
          resultado = {
            turnos: r.turnos,
            semGente: r.semGente.map(({ regraId, data, pede, tem }) => ({ regraId, data, pede, tem })),
            previa: previaDaMontagem(
              {
                de: lido.entrada.de,
                ate: lido.entrada.ate,
                linhas: lido.linhas,
                antes: lido.antes,
                regras: lido.regras,
                nomes: lido.nomes,
                pessoas: new Map(lido.gente.map((g) => [g.id, { funcaoId: g.funcaoId || null, jornadaTipo: g.jornadaTipo }])),
                naMontagem: new Set(lido.entrada.pessoas.map((p) => p.id)),
                horarios: lido.horarios,
                fechados: [...lido.fechados, ...diasDasRegrasFechadas(lido.regras)],
                modo: lido.entrada.modo as ModoDaMontagem,
                perto: lido.entrada.perto as string,
              },
              r,
            ),
          };
        } else if (r.situacao === 'nao_cabe') {
          situacao = 'nao_cabe';
          motivo = null;
          resultado = { naoCabe: naoCabeDaMontagem(lido.regras, lido.nomes, r, (t) => forcaDoTipo(t, 'preferencia') === 'preferencia') };
        } else if (r.situacao === 'sem_pessoas') {
          motivo = 'sem_pessoas';
          resultado = { fora: r.fora.map((f) => ({ p: f.colaboradorId, nome: lido.nomes.pessoas.get(f.colaboradorId) ?? 'Pessoa sem nome', inteiro: f.inteiro, motivos: f.motivos })) };
        } else if (r.situacao === 'sem_tempo') {
          motivo = 'sem_tempo';
          this.log.warn(`montagem ${id}: o prazo acabou (${lido.entrada.pessoas.length} pessoas, ${lido.entrada.de} a ${lido.entrada.ate})`);
        } else {
          motivo = 'defeito';
          this.log.error(`montagem ${id}: a régua da lei recusou o resultado — ${JSON.stringify(r.detalhe)}`);
        }
      }
    } catch (e: any) {
      situacao = 'erro';
      motivo = 'erro';
      resultado = null;
      this.log.error(`montagem ${id}: ${e?.stack ?? e}`);
    }
    try {
      await this.db.execute(sql`
        update escala_montagem
           set situacao = ${situacao}, motivo = ${motivo}, resultado = ${resultado ? JSON.stringify(resultado) : null}::jsonb,
               montada_em = clock_timestamp(), updated_at = clock_timestamp()
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'montando'`);
    } catch (e: any) {
      // A linha segue "montando" e vence sozinha (a leitura já a mostra como erro depois de 90 s).
      this.log.error(`montagem ${id}: o resultado não foi gravado — ${e?.message ?? e}`);
    }
  }

  // ── Acompanhar e conferir ───────────────────────────────────────────────────────────────────────────────────────────

  private async linhaDaMontagem(tenantId: string, lojaId: string, idBruto: string, exec: any = this.db, travar = false): Promise<any> {
    const id = String(idBruto ?? '').toLowerCase();
    const [m] = UUID.test(id)
      ? linhas(
          await exec.execute(sql`
            select m.id::text as id, m.de::text as de, m.ate::text as ate, m.pessoas::text[] as pessoas, m.modo, m.motivo, m.lido_escala, m.lido_regras, m.resultado,
                   m.publicacao, m.publicada_em, m.publicada_por_nome, m.criado_por_nome, m.criado_em, m.montada_em, m.pin_erros,
                   case when m.situacao = 'montando' and m.criado_em < clock_timestamp() - make_interval(secs => ${MONTANDO_VENCE_S}) then 'erro' else m.situacao end as situacao,
                   (m.criado_em < clock_timestamp() - make_interval(hours => ${PRONTA_VENCE_H})) as vencida
              from escala_montagem m
             where m.id = ${id}::uuid and m.tenant_id = ${tenantId}::uuid and m.unidade_id = ${lojaId}::uuid
             ${travar ? sql`for update` : sql``}`),
        )
      : [];
    if (!m) throw new NotFoundException({ message: 'Montagem não encontrada nesta loja. Monte de novo.', code: 'MONTAGEM_NAO_ENCONTRADA' });
    return m;
  }

  /** GET /escala/montagens/:id — a situação e, pronta, a prévia; `mudou` diz se a escala ou as regras mudaram depois dela. */
  async ver(tenantId: string, unidadeId: string | null | undefined, id: string) {
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    const m = await this.linhaDaMontagem(tenantId, loja.id, id);
    const r = (m.resultado ?? {}) as Resultado;
    let mudou: 'escala' | 'regras' | 'venceu' | null = null;
    if (m.situacao === 'pronta') {
      const hoje = await dataDaLoja(this.db, tenantId, loja.id);
      if (m.vencida === true || m.de <= hoje) mudou = 'venceu';
      else {
        const agora = await this.ler(tenantId, loja, m, this.db);
        mudou = agora.lidoEscala !== m.lido_escala ? 'escala' : agora.lidoRegras !== m.lido_regras ? 'regras' : null;
      }
    }
    const motivo = (m.motivo ?? 'sem_tempo') as MotivoDoErro;
    return {
      id: m.id as string,
      loja,
      de: m.de as string,
      ate: m.ate as string,
      pessoas: m.pessoas as string[],
      modo: m.modo as ModoDaMontagem,
      situacao: m.situacao as 'montando' | 'pronta' | 'nao_cabe' | 'erro' | 'publicada',
      criadoPorNome: m.criado_por_nome ?? null,
      criadoEm: m.criado_em,
      montadaEm: m.montada_em ?? null,
      mudou,
      textoDoMudou: mudou === 'escala' ? TEXTOS_DA_MONTAGEM.escalaMudou : mudou === 'regras' ? TEXTOS_DA_MONTAGEM.regrasMudaram : mudou === 'venceu' ? TEXTOS_DA_MONTAGEM.venceu : null,
      motivo: m.situacao === 'erro' ? motivo : null,
      texto: m.situacao === 'erro' ? (TEXTOS_DA_MONTAGEM[motivo] ?? TEXTOS_DA_MONTAGEM.erro) : null,
      fora: r.fora ?? null,
      previa: r.previa ?? null,
      naoCabe: r.naoCabe ?? null,
      publicacao: m.publicacao ?? null,
      publicadaEm: m.publicada_em ?? null,
      publicadaPorNome: m.publicada_por_nome ?? null,
    };
  }

  /** GET /escala/montagens/:id/pin — qual PIN o diálogo pede e a frase secreta de quem está logado (só na hora de publicar). */
  async pinParaPublicar(user: AuthUser, unidadeId: string | null | undefined, id: string): Promise<PinDaPagina> {
    const loja = await this.regrasDaLoja.lojaDasRegras(user.tenantId, unidadeId);
    await this.linhaDaMontagem(user.tenantId, loja.id, id);
    return pinDaPagina(this.db, user.tenantId, user.colaboradorId, 'tela');
  }

  // ── Publicar ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** O PIN, antes de qualquer gravação: o teto do dia, a tentativa reservada na mesma instrução que confere o teto (V98) e o PIN. */
  private async conferirPin(user: AuthUser, lojaId: string, id: string, pin: unknown): Promise<void> {
    const { tenantId, colaboradorId } = user;
    if (!ehPinDeAprovacao(pin)) recusar(TEXTOS_DA_APROVACAO.digite, 'PIN_FORMATO');
    if (await pinTravadoNoDia(this.db, tenantId, colaboradorId)) throw new ForbiddenException({ message: TEXTOS_DA_MONTAGEM.travadoNoDia, code: 'PIN_TRAVADO' });
    const [reservada] = linhas(
      await this.db.execute(sql`
        update escala_montagem set pin_erros = pin_erros + 1, updated_at = clock_timestamp()
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'pronta' and pin_erros < ${PIN_TENTATIVAS}
        returning pin_erros`),
    );
    if (!reservada) throw conflito(TEXTOS_DA_MONTAGEM.bloqueada, 'PIN_BLOQUEADO');
    const devolver = () => this.db.execute(sql`update escala_montagem set pin_erros = greatest(pin_erros - 1, 0) where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
    try {
      await conferirPinDoMister(this.db, tenantId, colaboradorId, pin, ['presidente', 'gerente'], 'tela');
    } catch (e: any) {
      if (e?.message !== PIN_INVALIDO) {
        await devolver();
        if (e?.message === TEXTOS_DA_APROVACAO.crieAntes) throw new ForbiddenException({ message: 'Crie antes o seu PIN de aprovação.', code: 'SEM_PIN' });
        throw e;
      }
      const restam = Math.max(PIN_TENTATIVAS - Number(reservada.pin_erros), 0);
      await this.auditoria.registrar({
        tenantId,
        atorId: colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'escala',
        acao: ACAO_PIN_ERRADO_NA_ESCALA,
        unidadeId: lojaId,
        entidadeTipo: 'escala_montagem',
        entidadeId: id,
        detalhe: { restam },
      });
      throw new ForbiddenException({
        message: restam ? `PIN incorreto. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`} nesta montagem.` : TEXTOS_DA_MONTAGEM.bloqueada,
        code: restam ? 'PIN_ERRADO' : 'PIN_BLOQUEADO',
        details: { restam },
      });
    }
    await devolver();
  }

  /**
   * POST /escala/montagens/:id/publicar — com o PIN de aprovação. Numa transação: a montagem travada, o período lido de novo (com as
   * linhas presas) e comparado com o que ela leu; igual, sai o que mudou e entram os turnos novos, de uma vez. A repetição devolve o
   * que a primeira gravou.
   */
  async publicar(user: AuthUser, unidadeId: string | null | undefined, idBruto: string, corpo: unknown) {
    const tenantId = user.tenantId;
    const c = (corpo ?? {}) as { pin?: unknown; criarVagas?: unknown };
    if (typeof c !== 'object' || Array.isArray(c)) recusar('Mande o PIN.', 'PEDIDO_INVALIDO');
    const sobra = Object.keys(c).filter((k) => !['pin', 'criarVagas'].includes(k));
    if (sobra.length) recusar(`Campo que esta rota não tem: ${sobra.join(', ')}.`, 'PEDIDO_INVALIDO');
    if (c.criarVagas !== undefined && typeof c.criarVagas !== 'boolean') recusar('"criarVagas" é sim ou não.', 'PEDIDO_INVALIDO');
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    const m = await this.linhaDaMontagem(tenantId, loja.id, idBruto);
    if (m.situacao === 'publicada') return { ...(m.publicacao as Publicacao), repetido: true };
    if (m.situacao !== 'pronta') throw conflito('Esta montagem não está pronta para publicar.', 'NAO_PRONTA');
    await this.conferirPin(user, loja.id, m.id, c.pin);
    return this.gravarDeUmaVez(user, loja, m.id, c.criarVagas === true);
  }

  /**
   * Publicar pelo Mister (fase E5): o PIN de aprovação já foi conferido na página dele ("Abrir para confirmar"), com as tentativas e
   * a trava de lá. Daqui em diante é a mesma gravação da tela, com as mesmas conferências.
   */
  async publicarComOPinConferido(user: AuthUser, unidadeId: string | null | undefined, idBruto: string, criarVagas: boolean) {
    const loja = await this.regrasDaLoja.lojaDasRegras(user.tenantId, unidadeId);
    const m = await this.linhaDaMontagem(user.tenantId, loja.id, idBruto);
    if (m.situacao === 'publicada') return { ...(m.publicacao as Publicacao), repetido: true };
    if (m.situacao !== 'pronta') throw conflito('Esta montagem não está pronta para publicar.', 'NAO_PRONTA');
    return this.gravarDeUmaVez(user, loja, m.id, criarVagas);
  }

  /** A última montagem que esta pessoa fez nesta loja e que ainda não foi publicada (nas últimas 24 horas), ou nulo. */
  async ultimaDaPessoa(tenantId: string, unidadeId: string | null | undefined, colaboradorId: string): Promise<string | null> {
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    const [m] = linhas(
      await this.db.execute(sql`
        select m.id::text as id, m.situacao from escala_montagem m
         where m.tenant_id = ${tenantId}::uuid and m.unidade_id = ${loja.id}::uuid and m.criado_por = ${colaboradorId}::uuid
           and m.criado_em >= clock_timestamp() - make_interval(hours => ${PRONTA_VENCE_H})
         order by m.criado_em desc, m.id limit 1`),
    );
    return m && m.situacao !== 'publicada' ? String(m.id) : null;
  }

  private async gravarDeUmaVez(user: AuthUser, loja: { id: string; nome: string }, id: string, criarVagas: boolean): Promise<Publicacao & { repetido: boolean }> {
    try {
      return await repetirNoImpasse(() => this.db.transaction((tx: any) => this.gravar(tx, user, loja, id, criarVagas)));
    } catch (e) {
      // Outra gravação ocupou o posto no meio (o índice da escala): a montagem não vale mais.
      if (codigoDoPg(e) === '23505') throw conflito(TEXTOS_DA_MONTAGEM.escalaMudou, 'ESCALA_MUDOU');
      throw e;
    }
  }

  private async gravar(tx: any, user: AuthUser, loja: { id: string; nome: string }, id: string, criarVagas: boolean): Promise<Publicacao & { repetido: boolean }> {
    const tenantId = user.tenantId;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`escala_montagem|${tenantId}|${loja.id}`}, 0))`);
    const m = await this.linhaDaMontagem(tenantId, loja.id, id, tx, true);
    if (m.situacao === 'publicada') return { ...(m.publicacao as Publicacao), repetido: true };
    if (m.situacao !== 'pronta') throw conflito('Esta montagem não está pronta para publicar.', 'NAO_PRONTA');
    const hoje = await dataDaLoja(tx, tenantId, loja.id);
    if (m.vencida === true || m.de <= hoje) throw conflito(TEXTOS_DA_MONTAGEM.venceu, 'MONTAGEM_VENCEU');
    const agora = await this.ler(tenantId, loja, m, tx, true);
    if (agora.lidoEscala !== m.lido_escala) throw conflito(TEXTOS_DA_MONTAGEM.escalaMudou, 'ESCALA_MUDOU');
    if (agora.lidoRegras !== m.lido_regras) throw conflito(TEXTOS_DA_MONTAGEM.regrasMudaram, 'REGRAS_MUDARAM');

    const r = m.resultado as Resultado;
    const plano = planoDaPublicacao(
      { antes: agora.antes, vagos: agora.vagos, ocupados: agora.ocupados, postos: agora.postos, horarios: agora.horarios },
      { turnos: r.turnos ?? [], semGente: r.semGente ?? [] },
      new Map(agora.regras.filter((x) => x.tipo === 'minimo_do_dia').map((x) => [x.id, (x.params as { funcaoIds: string[] }).funcaoIds])),
      criarVagas,
    );

    if (plano.tirar.length) {
      const saiu = linhas(
        await tx.execute(sql`
          update escala_alocacao set deleted_at = now(), updated_at = now()
           where tenant_id = ${tenantId}::uuid and unidade_id = ${loja.id}::uuid and deleted_at is null and id = any(${lista(plano.tirar)}::uuid[])
          returning id`),
      );
      if (saiu.length !== plano.tirar.length) throw conflito(TEXTOS_DA_MONTAGEM.escalaMudou, 'ESCALA_MUDOU');
    }
    // O id é o da chave de negócio (loja, dia, turno e pessoa), o mesmo que a loja faria (mig 277). A troca de pessoa pela tela
    // mantém o id antigo na linha: se ele está vivo com outra pessoa, este turno ganha um id novo.
    const ids = plano.por.map((t) => idEscalaAlocacao(loja.id, t.data, t.turnoId, t.colaboradorId));
    const vivos = ids.length
      ? new Set(linhas(await tx.execute(sql`select id::text as id from escala_alocacao where id = any(${lista(ids)}::uuid[]) and deleted_at is null`)).map((x) => String(x.id)))
      : new Set<string>();
    const vagasNovas = plano.vagas.map((v) => ({ id: randomUUID() as string, ...v }));
    const gravar = [
      ...plano.por.map((t, i) => ({ id: vivos.has(ids[i]) ? randomUUID() : ids[i], d: t.data, t: t.turnoId, e: t.etiquetaId, c: t.colaboradorId as string | null, hi: t.horaInicio, hf: t.horaFim, pi: t.pausaInicio, pf: t.pausaFim })),
      ...vagasNovas.map((v) => ({ id: v.id, d: v.data, t: v.turnoId, e: v.etiquetaId, c: null as string | null, hi: null as string | null, hf: null as string | null, pi: null as string | null, pf: null as string | null })),
    ];
    if (gravar.length) {
      const entrou = linhas(
        await tx.execute(sql`
          insert into escala_alocacao as a
                 (id, tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id, tipo, hora_inicio_override, hora_fim_override, pausa_inicio_override, pausa_fim_override)
          select x.id, ${tenantId}::uuid, ${loja.id}::uuid, x.d, x.t, x.e, x.c, 'titular', x.hi, x.hf, x.pi, x.pf
            from jsonb_to_recordset(${JSON.stringify(gravar)}::jsonb) as x(id uuid, d date, t uuid, e uuid, c uuid, hi time, hf time, pi time, pf time)
           order by x.id
          on conflict (id) do update
             set deleted_at = null, status = 'ativa', tipo = 'titular', observacao = null, regra_id = null,
                 etiqueta_id = excluded.etiqueta_id, colaborador_id = excluded.colaborador_id,
                 hora_inicio_override = excluded.hora_inicio_override, hora_fim_override = excluded.hora_fim_override,
                 pausa_inicio_override = excluded.pausa_inicio_override, pausa_fim_override = excluded.pausa_fim_override,
                 presenca = 'prevista', comprovante_ref = null, presenca_obs = null, presenca_em = null, updated_at = now()
           where a.tenant_id = excluded.tenant_id and a.deleted_at is not null
          returning a.id`),
      );
      if (entrou.length !== gravar.length) throw conflito(TEXTOS_DA_MONTAGEM.escalaMudou, 'ESCALA_MUDOU');
    }

    const mudancas = r.previa?.mudancas ?? [];
    const publicacao: Publicacao = {
      id,
      de: m.de,
      ate: m.ate,
      turnos: (r.turnos ?? []).length,
      novos: plano.por.length,
      mantidos: plano.manter.length,
      tirados: plano.tirar.length,
      vagas: plano.vagas.length,
      vagasSemPosto: plano.vagasSemPosto,
      vagasAbertas: [...plano.vagasDeAntes, ...vagasNovas]
        .map((v) => {
          const h = agora.horarios.get(v.turnoId);
          return { id: v.id, d: v.data, funcao: agora.nomes.funcoes.get(v.funcaoId as string) ?? '', horario: h ? `${h.horaInicio}–${h.horaFim}` : '' };
        })
        .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.id < b.id ? -1 : 1)),
      quemPrecisaSaber: quemPrecisaSaber(mudancas, agora.nomes),
    };
    await tx.execute(sql`
      update escala_montagem
         set situacao = 'publicada', publicacao = ${JSON.stringify(publicacao)}::jsonb, publicada_em = clock_timestamp(),
             publicada_por = ${user.colaboradorId}::uuid, publicada_por_nome = ${user.nome ?? null}, updated_at = clock_timestamp()
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
    await this.auditoria.registrarNaTransacao(tx, {
      tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'escala',
      acao: 'publicou_escala_montada',
      unidadeId: loja.id,
      entidadeTipo: 'escala_montagem',
      entidadeId: id,
      detalhe: { de: m.de, ate: m.ate, modo: m.modo, pessoas: (m.pessoas as string[]).length, turnos: publicacao.turnos, novos: publicacao.novos, tirados: publicacao.tirados, vagas: publicacao.vagas, semGente: (r.semGente ?? []).length },
    });
    return { ...publicacao, repetido: false };
  }
}

export type Publicacao = {
  id: string;
  de: string;
  ate: string;
  turnos: number;
  novos: number;
  mantidos: number;
  tirados: number;
  vagas: number;
  vagasSemPosto: number;
  /** As vagas dos turnos sem gente, para oferecer o turno dali mesmo. */
  vagasAbertas: { id: string; d: string; funcao: string; horario: string }[];
  quemPrecisaSaber: { p: string; nome: string; dias: { d: string; antes: string | null; depois: string | null }[] }[];
};

/** Quem mudou, com cada dia de antes para depois: a lista para a loja avisar. */
function quemPrecisaSaber(mudancas: MudancaDaEscala[], nomes: NomesDaLoja): Publicacao['quemPrecisaSaber'] {
  const por = new Map<string, Publicacao['quemPrecisaSaber'][number]>();
  for (const m of mudancas) {
    const g = por.get(m.p) ?? { p: m.p, nome: nomes.pessoas.get(m.p) ?? 'Pessoa sem nome', dias: [] };
    g.dias.push({ d: m.d, antes: m.antes, depois: m.depois });
    por.set(m.p, g);
  }
  return [...por.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || (a.p < b.p ? -1 : 1));
}

/** Os dias que uma regra "dia fechado" da loja fecha (somam aos dias especiais). */
function diasDasRegrasFechadas(regras: RegraLida[]): string[] {
  const out: string[] = [];
  for (const r of regras) {
    if (r.tipo !== 'dia_fechado' || r.situacao !== 'valendo') continue;
    const p = r.params as { de: string; ate: string | null };
    for (let d = p.de, i = 0; d <= (p.ate ?? p.de) && i < 200; d = somarDias(d, 1), i++) out.push(d);
  }
  return out;
}
