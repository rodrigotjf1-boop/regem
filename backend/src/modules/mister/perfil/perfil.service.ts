import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso, hojeISO, somarDias } from '../../../common/data';
import { FUSO_SQL } from '../../../common/fuso-sql';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import type { NivelDoMister } from '../mister-agente.regras';
import { areaDoAviso, areaDoProcedimento, ehArea, type Area } from '../mister-areas';
import type { DestinoDaDecisao } from '../mister-decisao';
import { acharPeloTrecho } from '../mister-memoria';
import { fimDoComeco, lerComeco, ondeEstaNoComeco, type PerguntaDoComeco } from './perfil.comeco';
import { CONTA_DIAS, respostasDe, type EscolhaLida, type Resposta, type SinalLido } from './perfil.conta';
import { chaveDaPergunta, HORAS_DA_RESPOSTA, HORAS_ENTRE_PERGUNTAS, lerChaveDaPergunta, PERGUNTAS_POR_DIA, type OQuePerguntou } from './perfil.conversa';
import { assuntosDe, CHEIO, conferirLinha, DIAS_DO_DISSE, DIAS_DO_PERCEBI, VIVAS_MAX, type LinhaConferida, type LinhaDoPerfil, type SituacaoDaLinha } from './perfil.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER APRENDEU DE CADA PESSOA (fase PV2b, mig 657; as regras em `perfil.regras.ts`). Grava e lê as linhas, o que mudou e o começo, para a
// tela e para a conversa.
//  • Tudo é DA PESSOA: quem chama passa quem está logado, ou o telefone ligado, e nunca um id que veio no pedido. O presidente não lê o do gerente.
//  • Uma vez por pessoa de cada vez (a trava de transação): dois toques juntos não passam de 24 linhas nem desfazem a mesma mudança duas vezes.
//  • A linha não autoriza nada, não muda permissão e não cala aviso: a trava está nas regras, antes de gravar.
//  • Só na nuvem: sem a 657, a conversa segue sem perfil.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
export const semPerfil = (e: any): boolean => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);
const TRAVA_DO_PERFIL = 657;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const instanteISO = (c: string) => sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);

export type OndeFoi = 'tela' | 'conversa';
export interface DonoDoPerfil {
  tenantId: string;
  colaboradorId: string;
  nivel: NivelDoMister;
}
export type Acao = 'disse' | 'mudou' | 'apagou' | 'confirmou' | 'recusou' | 'venceu' | 'desfez' | 'comecou';
/** O que se desfaz: volta exatamente ao de antes. */
export const DESFAZIVEIS: readonly Acao[] = ['disse', 'mudou', 'apagou', 'confirmou', 'recusou'];

export interface LinhaGravada extends LinhaDoPerfil {
  situacao: SituacaoDaLinha;
  vezes: number | null;
  de: number | null;
  provaDesde: string | null;
  antes: string | null;
  reverEm: string;
}
export type Gravou = { ok: true; /** Nula: a resposta não gravou linha. */ linha: LinhaGravada | null; mudancaId: string | null } | { ok: false; erro: string; codigo: string };
const recusa = (codigo: string, erro: string): Gravou => ({ ok: false, codigo, erro });
const SUMIU = recusa('nao_achei', 'Isto não está mais aqui. Atualize a tela.');
const MUDOU = recusa('ja_mudou', 'Isto já mudou de outro jeito. Atualize a tela para ver como ficou.');

const LINHA = sql.raw(`id::text as id, assunto, sobre, ordem, limite_centavos::float8 as "limiteCentavos", origem, situacao, vezes, de, prova_desde::text as "provaDesde", antes, antes_de::text as "antesDe",
  rever_em::text as "reverEm", to_char(desde at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as desde`);
type Guardada = LinhaGravada & { antesDe: string | null };

@Injectable()
export class MisterPerfilService {
  private readonly logger = new Logger('MisterPerfil');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  // ───────────────────────────── ler ─────────────────────────────

  /**
   * As linhas que valem agora na conversa com esta pessoa e na escolha dos avisos: só as ativas, e só dos assuntos que ela ainda alcança (a rebaixada a
   * gerente guarda as outras sem uso). Sem ler, segue sem elas: o Mister conversa do jeito comum.
   */
  async ativas(p: DonoDoPerfil): Promise<LinhaGravada[]> {
    try {
      return await this.vivas(this.db, p, ['ativa']);
    } catch (e: any) {
      if (!semPerfil(e)) this.logger.error(`o perfil de uma pessoa da empresa ${p.tenantId} não foi lido (a conversa segue sem ele) — ${e?.message ?? e}`);
      return [];
    }
  }

  /**
   * As vivas, da mais antiga para a mais nova. A proposta que passou dos 90 dias já não é viva, mesmo antes da limpeza. A ordem leva a tabela no
   * nome: "order by desde" sozinho é a coluna de SAÍDA (o texto com milésimos), e duas do mesmo milésimo saíam pelo id sorteado (ERR-2147).
   */
  async vivas(db: any, p: DonoDoPerfil, situacoes: SituacaoDaLinha[] = ['ativa', 'proposta']): Promise<Guardada[]> {
    const l = linhas(
      await (db ?? this.db).execute(sql`
        select ${LINHA} from mister_perfil_linha
         where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and situacao in (${sql.join(situacoes.map((s) => sql`${s}`), sql`, `)})
           and (situacao <> 'proposta' or rever_em > ${hojeISO()}::date)
         order by mister_perfil_linha.desde, mister_perfil_linha.id`),
    ) as Guardada[];
    const dela = assuntosDe(p.nivel);
    return l.filter((x) => dela.includes(x.assunto));
  }

  /** Os últimos 90 dias, ou desde o "Apagar tudo" dela: o que ele aprendia com as respostas de antes não volta. */
  private readonly contaDesde = (p: Pick<DonoDoPerfil, 'tenantId' | 'colaboradorId'>, agora: Date) => sql`
    greatest(${new Date(agora.getTime() - CONTA_DIAS * 86_400_000).toISOString()}::timestamptz,
             (select conta_desde from mister_perfil where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid))`;

  /** O que a pessoa respondeu ao Mister, na tela e no WhatsApp, uma resposta por assunto que ele trouxe. */
  async respostas(p: Pick<DonoDoPerfil, 'tenantId' | 'colaboradorId'>, agora = new Date()): Promise<Resposta[]> {
    const desde = this.contaDesde(p, agora);
    // O toque em botão de autorização mora na proposta, e a mesma resposta dada na tela mora também no sinal: a referência das duas é o aviso. O que ela
    // mesma pediu na conversa não é resposta ao que o Mister trouxe.
    const lidos = linhas(
      await this.db.execute(sql`
        with r as (
          select s.sinal, s.assunto, s.em, case when s.ref ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then s.ref::uuid end as ref
            from mister_sinal s
           where s.tenant_id = ${p.tenantId}::uuid and s.colaborador_id = ${p.colaboradorId}::uuid and s.em > ${desde}
          union all
          select case when x.situacao = 'recusada' then 'recusou' else 'aceitou' end, x.procedimento, x.respondida_em, x.id
            from mister_proposta x
           where x.tenant_id = ${p.tenantId}::uuid and x.autorizada_por = ${p.colaboradorId}::uuid and x.respondida_em > ${desde}
             and x.situacao in ('recusada', 'autorizada', 'executando', 'feita', 'nao_deu'))
        select r.sinal, r.assunto, ${instanteISO('r.em')} as em, coalesce(x.aviso_id, r.ref)::text as ref, x.procedimento, a.tipo
          from r
          left join mister_proposta x on x.id = r.ref and x.tenant_id = ${p.tenantId}::uuid
          left join mister_aviso a on a.id = coalesce(x.aviso_id, r.ref) and a.tenant_id = ${p.tenantId}::uuid
         where x.id is null or x.parametros ->> 'colaboradorId' is distinct from ${p.colaboradorId}`),
    );
    return respostasDe(
      lidos.flatMap((l): SinalLido[] => {
        const area = areaDe(l.assunto) ?? areaDoProcedimento(l.procedimento) ?? areaDoAviso(l.tipo);
        return area ? [{ area, sinal: String(l.sinal), ref: l.ref ?? null, em: new Date(l.em) }] : [];
      }),
    );
  }

  /** As escolhas da IA (em teste) sobre o que chegou a esta pessoa, com o que ela fez depois. */
  async escolhas(p: Pick<DonoDoPerfil, 'tenantId' | 'colaboradorId'>, agora = new Date()): Promise<EscolhaLida[]> {
    return linhas(
      await this.db.execute(sql`
        select x.assunto, x.destino, ${instanteISO('x.em')} as em,
               (select coalesce(json_agg(distinct s.sinal), '[]'::json) from mister_sinal s
                 where s.tenant_id = x.tenant_id and s.colaborador_id = x.colaborador_id and s.ref = x.ref and s.em > x.em) as sinais
          from mister_decisao x
         where x.tenant_id = ${p.tenantId}::uuid and x.colaborador_id = ${p.colaboradorId}::uuid and x.situacao = 'decidida'
           and x.em > ${this.contaDesde(p, agora)}`),
    ).flatMap((l): EscolhaLida[] => {
      const area = areaDe(l.assunto);
      return area ? [{ area, destino: l.destino as DestinoDaDecisao, sinais: Array.isArray(l.sinais) ? l.sinais : [], em: new Date(l.em) }] : [];
    });
  }

  // ───────────────────────────── a pessoa diz, muda e apaga ─────────────────────────────

  /** Uma ordem nova. A mesma frase no mesmo assunto devolve a que já existe. */
  async dizer(p: DonoDoPerfil, dto: { assunto?: unknown; sobre?: unknown; ordem?: unknown }, onde: OndeFoi): Promise<Gravou> {
    const c = conferirLinha(dto, p.nivel);
    if ('erro' in c) return recusa(c.motivo, c.erro);
    return this.comVez(p, async (tx) => {
      const vivas = await this.vivas(tx, p);
      const igual = vivas.find((l) => l.situacao === 'ativa' && mesmaOrdem(l, c));
      if (igual) return { ok: true, linha: igual, mudancaId: null };
      if (vivas.filter((l) => l.situacao === 'ativa').length >= VIVAS_MAX) return recusa('cheio', CHEIO);
      const linha = await this.inserir(tx, p, c);
      const mudancaId = await this.anotarMudanca(tx, p, { onde, acao: 'disse', assunto: c.assunto, depois: c.ordem, linhaId: linha.id });
      return { ok: true, linha, mudancaId };
    }, onde, 'mister_perfil_dito');
  }

  /** Troca uma linha que vale. A velha fica guardada, para o "Desfazer". */
  async mudar(p: DonoDoPerfil, id: unknown, dto: { assunto?: unknown; sobre?: unknown; ordem?: unknown }, onde: OndeFoi): Promise<Gravou> {
    const c = conferirLinha(dto, p.nivel);
    if ('erro' in c) return recusa(c.motivo, c.erro);
    return this.comVez(p, async (tx) => {
      const velha = await this.uma(tx, p, id);
      if (!velha) return SUMIU;
      const vivas = await this.vivas(tx, p, ['ativa']);
      if (velha.situacao === 'trocada') {
        // O mesmo toque duas vezes: a troca já está feita.
        const feita = vivas.find((l) => l.antesDe === velha.id && mesmaOrdem(l, c));
        return feita ? { ok: true, linha: feita, mudancaId: null } : MUDOU;
      }
      if (velha.situacao !== 'ativa') return MUDOU;
      if (mesmaOrdem(velha, c) && velha.sobre === c.sobre) return { ok: true, linha: velha, mudancaId: null };
      if (vivas.some((l) => l.id !== velha.id && mesmaOrdem(l, c))) return recusa('repetida', 'Você já disse isto neste assunto.');
      await this.passarA(tx, velha.id, 'trocada');
      const linha = await this.inserir(tx, p, c, velha);
      const mudancaId = await this.anotarMudanca(tx, p, { onde, acao: 'mudou', assunto: c.assunto, antes: velha.ordem, depois: c.ordem, linhaId: linha.id });
      return { ok: true, linha, mudancaId };
    }, onde, 'mister_perfil_mudado');
  }

  async apagar(p: DonoDoPerfil, id: unknown, onde: OndeFoi): Promise<Gravou> {
    return this.comVez(p, async (tx) => {
      const l = await this.uma(tx, p, id);
      if (!l) return SUMIU;
      if (l.situacao === 'apagada') return { ok: true, linha: l, mudancaId: null };
      if (l.situacao !== 'ativa') return MUDOU;
      const linha = await this.passarA(tx, l.id, 'apagada');
      return { ok: true, linha, mudancaId: await this.anotarMudanca(tx, p, { onde, acao: 'apagou', assunto: l.assunto, antes: l.ordem, linhaId: l.id }) };
    }, onde, 'mister_perfil_apagado');
  }

  /** "É isso" e "Não é": a linha que ele percebeu só passa a valer depois do sim. */
  async responder(p: DonoDoPerfil, id: unknown, sim: boolean, onde: OndeFoi): Promise<Gravou> {
    return this.comVez(p, async (tx) => {
      const l = await this.uma(tx, p, id);
      if (!l) return SUMIU;
      if (l.situacao === (sim ? 'ativa' : 'recusada')) return { ok: true, linha: l, mudancaId: null };
      if (l.situacao !== 'proposta') return MUDOU;
      const ativas = await this.vivas(tx, p, ['ativa']);
      if (sim) {
        // Ela já tinha dito o mesmo com as palavras dela: a percebida sai, e a dita continua valendo.
        const igual = ativas.find((x) => mesmaOrdem(x, l));
        if (igual) return this.passarA(tx, l.id, 'apagada').then(() => ({ ok: true as const, linha: igual, mudancaId: null }));
        if (ativas.length >= VIVAS_MAX) return recusa('cheio', CHEIO);
      }
      const linha = await this.passarA(tx, l.id, sim ? 'ativa' : 'recusada', sim ? somarDias(hojeISO(), DIAS_DO_DISSE) : undefined);
      const mudancaId = await this.anotarMudanca(tx, p, { onde, acao: sim ? 'confirmou' : 'recusou', assunto: l.assunto, [sim ? 'depois' : 'antes']: l.ordem, linhaId: l.id });
      return { ok: true, linha, mudancaId };
    }, onde, sim ? 'mister_perfil_confirmado' : 'mister_perfil_recusado');
  }

  /** "Continua assim": a conferência de seis em seis meses. */
  async continua(p: DonoDoPerfil, id: unknown): Promise<Gravou> {
    return this.comVez(p, async (tx) => {
      const l = await this.uma(tx, p, id);
      if (!l) return SUMIU;
      if (l.situacao !== 'ativa') return MUDOU;
      return { ok: true, linha: await this.passarA(tx, l.id, 'ativa', somarDias(hojeISO(), DIAS_DO_DISSE)), mudancaId: null };
    });
  }

  /** Uma das três perguntas do primeiro dia. Responder de novo a mesma não grava outra vez. */
  async responderAoComeco(p: DonoDoPerfil, qual: PerguntaDoComeco, r: { como: 'respondeu' | 'pulou'; linha: LinhaConferida | null }, onde: OndeFoi): Promise<Gravou> {
    return this.comVez(p, async (tx) => {
      const [f] = linhas(
        await tx.execute(sql`
          select (select comeco from mister_perfil where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid) as comeco,
                 exists (select 1 from mister_preferencia where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and quieto_das is not null) as quieto`),
      );
      const antes = lerComeco(f?.comeco);
      if (antes[qual]) return { ok: true, linha: null, mudancaId: null };
      let linha: LinhaGravada | null = null;
      const c = r.linha;
      if (c) {
        const ativas = await this.vivas(tx, p, ['ativa']);
        linha = ativas.find((l) => mesmaOrdem(l, c)) ?? null;
        if (!linha && ativas.length >= VIVAS_MAX) return recusa('cheio', CHEIO);
        linha ??= await this.inserir(tx, p, c);
      }
      // Quem já tem horário de ficar quieto já respondeu à primeira.
      const novas = { ...(f?.quieto && !antes.hora ? { hora: 'respondeu' as const } : {}), [qual]: r.como };
      await tx.execute(sql`
        insert into mister_perfil (tenant_id, colaborador_id, comeco) values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, ${JSON.stringify(novas)}::jsonb)
        on conflict (tenant_id, colaborador_id) do update set comeco = mister_perfil.comeco || excluded.comeco, atualizado_em = clock_timestamp()`);
      const fim = fimDoComeco({ ...antes, ...novas });
      return { ok: true, linha, mudancaId: fim ? await this.anotarMudanca(tx, p, { onde, acao: 'comecou', assunto: 'Começo', depois: fim }) : null };
    });
  }

  /** Volta ao de antes, uma vez só. O que mudou de novo depois se desfaz primeiro. */
  async desfazer(p: DonoDoPerfil, mudancaId: unknown, onde: OndeFoi): Promise<Gravou> {
    if (!UUID.test(String(mudancaId ?? ''))) return SUMIU;
    return this.comVez(p, async (tx) => {
      const [m] = linhas(
        await tx.execute(sql`
          select m.id::text as id, m.acao, m.assunto, m.antes, m.depois, m.linha_id::text as "linhaId",
                 exists (select 1 from mister_perfil_mudanca d where d.desfaz_id = m.id) as desfeita
            from mister_perfil_mudanca m
           where m.id = ${String(mudancaId)}::uuid and m.tenant_id = ${p.tenantId}::uuid and m.colaborador_id = ${p.colaboradorId}::uuid`),
      );
      if (!m || !DESFAZIVEIS.includes(m.acao)) return SUMIU;
      if (m.desfeita) return recusa('ja_desfeita', 'Isto já foi desfeito.');
      const l = await this.uma(tx, p, m.linhaId);
      if (!l || l.situacao !== COMO_FICOU[m.acao as keyof typeof COMO_FICOU]) return recusa('ja_mudou', 'Isto mudou de novo depois. Desfaça primeiro a mudança mais nova.');
      const ativas = await this.vivas(tx, p, ['ativa']);
      const volta = m.acao === 'apagou' ? l : m.acao === 'mudou' ? await this.uma(tx, p, l.antesDe) : null;
      if (m.acao === 'mudou' && volta?.situacao !== 'trocada') return MUDOU;
      if (volta && ativas.some((x) => x.id !== l.id && mesmaOrdem(x, volta))) return recusa('repetida', 'Você já disse isto de novo neste assunto.');
      if (m.acao === 'apagou' && ativas.length >= VIVAS_MAX) return recusa('cheio', CHEIO);
      let linha: LinhaGravada;
      if (m.acao === 'disse') linha = await this.passarA(tx, l.id, 'apagada');
      else if (m.acao === 'confirmou' || m.acao === 'recusou') linha = await this.passarA(tx, l.id, 'proposta', somarDias(hojeISO(), DIAS_DO_PERCEBI));
      else {
        if (m.acao === 'mudou') await this.passarA(tx, l.id, 'apagada');
        linha = await this.passarA(tx, volta!.id, 'ativa');
      }
      await this.anotarMudanca(tx, p, { onde, acao: 'desfez', assunto: m.assunto, antes: m.depois, depois: m.antes, linhaId: linha.id, desfazId: m.id });
      return { ok: true, linha, mudancaId: null };
    }, onde, 'mister_perfil_desfeito');
  }

  /**
   * "Apagar tudo": as linhas, o retrato, o que mudou e o começo desta pessoa. O horário de ficar quieto, o que ela calou, a memória da conversa e os avisos
   * obrigatórios moram em outro lugar e não mudam.
   */
  async apagarTudo(p: Pick<DonoDoPerfil, 'tenantId' | 'colaboradorId'>, onde: OndeFoi): Promise<void> {
    await this.db.transaction(async (tx: any) => {
      await this.vez(tx, p);
      const dela = sql`tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid`;
      await tx.execute(sql`delete from mister_perfil_mudanca where ${dela}`);
      await tx.execute(sql`delete from mister_perfil_linha where ${dela}`);
      await tx.execute(sql`delete from mister_perfil where ${dela}`);
      // Sem isto, a madrugada seguinte releria as respostas antigas e traria de volta o que ela acabou de apagar.
      await tx.execute(sql`insert into mister_perfil (tenant_id, colaborador_id, conta_desde) values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, clock_timestamp())`);
    });
    await this.auditar(p, onde, 'mister_perfil_apagado_tudo');
  }

  // ───────────────────────────── pela conversa ─────────────────────────────

  /** A linha de que a pessoa falou, pelo pedaço do texto, entre as que valem. Só com o assunto, vale quando há uma linha só nele. */
  async acharDaPessoa(p: DonoDoPerfil, trecho: unknown, assunto?: string): Promise<LinhaGravada | { erro: string }> {
    const ativas = await this.vivas(this.db, p, ['ativa']);
    const doAssunto = assunto ? ativas.filter((x) => x.assunto === assunto) : [];
    if (doAssunto.length === 1 && !String(trecho ?? '').trim()) return doAssunto[0];
    const l = doAssunto.length ? doAssunto : ativas;
    const achada = acharPeloTrecho(l.map((x) => ({ texto: x.ordem, linha: x })), trecho);
    return 'erro' in achada ? achada : achada.linha;
  }
  /** A última mudança que ainda se desfaz ("desfaz"). Só a de hoje para ontem: depois disso, "desfaz" é sobre outra coisa. */
  async ultimaMudanca(p: DonoDoPerfil): Promise<string | null> {
    const [m] = linhas(
      await this.db.execute(sql`
        select m.id::text as id from mister_perfil_mudanca m
         where m.tenant_id = ${p.tenantId}::uuid and m.colaborador_id = ${p.colaboradorId}::uuid and m.acao in (${sql.join(DESFAZIVEIS.map((a) => sql`${a}`), sql`, `)})
           and m.em > clock_timestamp() - make_interval(hours => ${HORAS_DA_RESPOSTA}::int)
           and not exists (select 1 from mister_perfil_mudanca d where d.desfaz_id = m.id)
         order by m.ordem desc limit 1`),
    );
    return m?.id ?? null;
  }

  /** De quem é a linha, ou a mudança, entre as pessoas deste telefone. Nulo: não é de nenhuma. */
  async deQuem<V extends { tenantId: string; colaboradorId: string }>(tabela: 'linha' | 'mudanca', id: string, vinculos: readonly V[]): Promise<V | null> {
    if (!UUID.test(id) || !vinculos.length) return null;
    const [l] = linhas(
      await this.db.execute(sql`
        select tenant_id::text as t, colaborador_id::text as c from ${sql.raw(tabela === 'linha' ? 'mister_perfil_linha' : 'mister_perfil_mudanca')}
         where id = ${id}::uuid and (tenant_id, colaborador_id) in (${sql.join(vinculos.map((v) => sql`(${v.tenantId}::uuid, ${v.colaboradorId}::uuid)`), sql`, `)})`),
    );
    return (l && vinculos.find((v) => v.tenantId === l.t && v.colaboradorId === l.c)) || null;
  }

  /**
   * O que dá para perguntar agora, no fim de uma resposta: o que ele percebeu, depois o que ela disse há seis meses, depois o começo. Pega a vez na mesma
   * gravação que confere o limite (uma por conversa, duas por dia): duas respostas juntas não fazem duas perguntas. Nulo: nada a perguntar.
   */
  async pegarPergunta(p: DonoDoPerfil, o: { perceber: boolean; quieto: boolean }, agora = new Date()): Promise<{ oque: OQuePerguntou; linha: LinhaGravada | null } | null> {
    return this.db.transaction(async (tx: any) => {
      await this.vez(tx, p);
      const [f] = linhas(
        await tx.execute(sql`
          select comeco, perguntas_dia = ${dataNoFuso(agora)}::date and perguntas >= ${PERGUNTAS_POR_DIA}::int as cheio,
                 perguntou_em > ${agora.toISOString()}::timestamptz - make_interval(hours => ${HORAS_ENTRE_PERGUNTAS}::int) as faz_pouco
            from mister_perfil where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid`),
      );
      if (f?.cheio || f?.faz_pouco) return null;
      const vivas = await this.vivas(tx, p);
      const jaPerguntadas = new Set(
        linhas(
          await tx.execute(sql`
            select id::text as id from mister_perfil_linha
             where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and situacao in ('ativa', 'proposta')
               and perguntada_em is not null and (situacao = 'proposta' or perguntada_em >= (rever_em::timestamp at time zone ${FUSO_SQL}))`),
        ).map((l) => l.id),
      );
      const [percebidas, ditas] = [vivas.filter((l) => l.situacao === 'proposta'), vivas.filter((l) => l.situacao === 'ativa')];
      const linha = (o.perceber ? percebidas.find((l) => !jaPerguntadas.has(l.id)) : undefined) ?? ditas.find((l) => l.reverEm <= dataNoFuso(agora) && !jaPerguntadas.has(l.id)) ?? null;
      // Cada pergunta do começo se faz uma vez na conversa: sem resposta, ela continua na tela.
      const feitas = lerPerguntadas(f?.comeco);
      const comeco = linha || !o.perceber ? undefined : ondeEstaNoComeco(lerComeco(f?.comeco), { quieto: o.quieto, ditas: ditas.length > 0 }).faltam.find((x) => !feitas.includes(x));
      const oque: OQuePerguntou | null = linha ? { linha: linha.id } : comeco ? { comeco } : null;
      if (!oque) return null;
      if (linha) await tx.execute(sql`update mister_perfil_linha set perguntada_em = ${agora.toISOString()}::timestamptz where id = ${linha.id}::uuid`);
      const marca = comeco ? { perguntadas: [...feitas, comeco] } : {};
      await tx.execute(sql`
        insert into mister_perfil (tenant_id, colaborador_id, comeco, perguntas_dia, perguntas, perguntou_em, perguntou)
        values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, ${JSON.stringify(marca)}::jsonb, ${dataNoFuso(agora)}::date, 1, ${agora.toISOString()}::timestamptz, ${chaveDaPergunta(oque)})
        on conflict (tenant_id, colaborador_id) do update
          set comeco = mister_perfil.comeco || excluded.comeco, perguntas = case when mister_perfil.perguntas_dia = excluded.perguntas_dia then mister_perfil.perguntas + 1 else 1 end,
              perguntas_dia = excluded.perguntas_dia, perguntou_em = excluded.perguntou_em, perguntou = excluded.perguntou, atualizado_em = clock_timestamp()`);
      return { oque, linha };
    });
  }

  /** A pergunta não saiu: ela volta para a fila. */
  async soltarPergunta(p: Pick<DonoDoPerfil, 'tenantId' | 'colaboradorId'>, id: string): Promise<void> {
    await this.db.execute(sql`
      update mister_perfil_linha set perguntada_em = null where id = ${id}::uuid and tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid`);
  }

  /** A última pergunta feita na conversa, enquanto a resposta escrita ("é isso") ainda pode ser dela. */
  async perguntaAberta(p: Pick<DonoDoPerfil, 'tenantId' | 'colaboradorId'>, agora = new Date()): Promise<OQuePerguntou | null> {
    const [f] = linhas(
      await this.db.execute(sql`
        select perguntou from mister_perfil where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid
           and perguntou_em > ${agora.toISOString()}::timestamptz - make_interval(hours => ${HORAS_DA_RESPOSTA}::int)`),
    );
    return lerChaveDaPergunta(f?.perguntou);
  }

  // ───────────────────────────── por dentro ─────────────────────────────

  /** A vez desta pessoa: quem chega junto espera. */
  async vez(tx: any, p: Pick<DonoDoPerfil, 'tenantId' | 'colaboradorId'>): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${p.tenantId}:${p.colaboradorId}`}), ${TRAVA_DO_PERFIL})`);
  }

  private async comVez(p: DonoDoPerfil, fazer: (tx: any) => Promise<Gravou>, onde?: OndeFoi, acao?: string): Promise<Gravou> {
    const r = await this.db
      .transaction(async (tx: any) => {
        await this.vez(tx, p);
        return fazer(tx);
      })
      // O banco também recusa a mesma frase duas vezes no assunto: se escapar da conferência, é recusa, e não erro interno.
      .catch((e: any) => {
        if ((e?.code ?? e?.cause?.code) === '23505') return recusa('repetida', 'Você já disse isto neste assunto.');
        throw e;
      });
    if (r.ok && acao && onde && (r.mudancaId || acao === 'mister_perfil_desfeito')) await this.auditar(p, onde, acao);
    return r;
  }

  private async uma(tx: any, p: DonoDoPerfil, id: unknown): Promise<Guardada | null> {
    if (!UUID.test(String(id ?? ''))) return null;
    const [l] = linhas(await tx.execute(sql`select ${LINHA} from mister_perfil_linha where id = ${String(id)}::uuid and tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid`)) as Guardada[];
    return l && assuntosDe(p.nivel).includes(l.assunto) ? l : null;
  }

  /** O que a pessoa disse. `velha`: a linha que esta substitui. */
  async inserir(tx: any, p: DonoDoPerfil, c: LinhaConferida, velha?: { id: string; ordem: string }): Promise<LinhaGravada> {
    const [l] = linhas(
      await tx.execute(sql`
        insert into mister_perfil_linha (tenant_id, colaborador_id, assunto, sobre, ordem, limite_centavos, origem, situacao, antes, antes_de, rever_em)
        values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, ${c.assunto}, ${c.sobre}, ${c.ordem}, ${c.limiteCentavos}::bigint, 'disse', 'ativa', ${velha?.ordem ?? null}, ${velha?.id ?? null}::uuid,
                ${somarDias(hojeISO(), DIAS_DO_DISSE)}::date)
        returning ${LINHA}`),
    );
    return l;
  }

  private async passarA(tx: any, id: string, situacao: SituacaoDaLinha, reverEm?: string): Promise<LinhaGravada> {
    const [l] = linhas(
      await tx.execute(sql`
        update mister_perfil_linha set situacao = ${situacao}, decidida_em = clock_timestamp(), atualizado_em = clock_timestamp(), rever_em = coalesce(${reverEm ?? null}::date, rever_em)
         where id = ${id}::uuid returning ${LINHA}`),
    );
    return l;
  }

  async anotarMudanca(
    tx: any,
    p: Pick<DonoDoPerfil, 'tenantId' | 'colaboradorId'>,
    m: { onde: OndeFoi; acao: Acao; assunto: string; antes?: string | null; depois?: string | null; linhaId?: string; desfazId?: string },
  ): Promise<string> {
    const [l] = linhas(
      await tx.execute(sql`
        insert into mister_perfil_mudanca (tenant_id, colaborador_id, quem, onde, acao, assunto, antes, depois, linha_id, desfaz_id)
        values (${p.tenantId}::uuid, ${p.colaboradorId}::uuid, 'pessoa', ${m.onde}, ${m.acao}, ${m.assunto}, ${m.antes ?? null}, ${m.depois ?? null}, ${m.linhaId ?? null}::uuid, ${m.desfazId ?? null}::uuid)
        returning id::text as id`),
    );
    return l.id;
  }

  /** A trilha diz que mudou e por onde. Nunca o assunto nem a frase: a auditoria é lida pelo presidente, e o perfil é só da pessoa. */
  private async auditar(p: Pick<DonoDoPerfil, 'tenantId' | 'colaboradorId'> & { nivel?: NivelDoMister }, onde: OndeFoi, acao: string): Promise<void> {
    await this.auditoria
      ?.registrar({ tenantId: p.tenantId, atorId: p.colaboradorId, atorPerfil: p.nivel ?? 'gerente', tipo: 'config', acao, entidadeTipo: 'mister_perfil', entidadeId: p.colaboradorId, detalhe: {}, origem: onde === 'conversa' ? 'mister' : 'web' } as any)
      .catch((e: any) => this.logger.warn(`mister: a auditoria do perfil falhou — ${e?.message ?? e}`));
  }
}

/** Como a linha ficou depois de cada mudança: se já não está assim, outra mudança veio depois. */
const COMO_FICOU = { disse: 'ativa', mudou: 'ativa', apagou: 'apagada', confirmou: 'ativa', recusou: 'recusada' } as const;
const mesmaOrdem = (a: { assunto: string; ordem: string }, b: { assunto: string; ordem: string }): boolean => a.assunto === b.assunto && a.ordem.toLowerCase() === b.ordem.toLowerCase();
/** As perguntas do começo que já foram feitas na conversa, guardadas junto das respostas. */
const lerPerguntadas = (v: unknown): string[] => {
  const l = (v as { perguntadas?: unknown } | null)?.perguntadas;
  return Array.isArray(l) ? l.map(String) : [];
};
const areaDe = (assunto: unknown): Area | null => areaDoAviso(assunto) ?? areaDoProcedimento(assunto) ?? (ehArea(assunto) ? assunto : null);
