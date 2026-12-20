import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomBytes, timingSafeEqual } from 'crypto';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { enviarEmail } from '../../common/mailer';
import { inserirAuditoriaDaDistribuicao } from '../distribuicao/distribuicao-auditoria';
import {
  AchadoEntregue,
  DECISOES_DO_ACHADO,
  DecisaoDoAchado,
  FORMATO_DA_CHAVE,
  GRAVIDADES,
  SITUACOES_DO_ACHADO,
  SituacaoDoAchado,
  TIPOS_DE_ACHADO,
  conferirEntregaDoVigia,
  destinoDaDecisao,
  letrasDe,
  linkDaDecisao,
  resumoDaChave,
  rotaParaOVigia,
  textoDoErroParaOVigia,
} from './vigia-codigo-entrega';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O VIGIA DE CÓDIGO NO CONSOLE (protótipo `mockups/regem-vigia-de-codigo.html`, aprovado em 09/12/2026, VG-1 a VG-10; mig
// 572 `@cloud-only`). Só na nuvem, da distribuição:
//  • a ENTREGA (`POST /api/v1/vigia/voltas`): a chave do vigia no cabeçalho (só o resumo fica guardado), o corpo conferido
//    pela lista (V158), a mesma sessão não duplica (V149), cada achado pela impressão (VG-5);
//  • o CONSOLE (aba "Vigia de código", Diretoria e Técnico): a situação, os achados, as voltas, as decisões (a situação que a
//    tela mostrou vai junto — 409 se mudou, V141) e a chave (só a Diretoria gera; aparece uma vez);
//  • o AVISO: e-mail à Diretoria depois do commit (V167), com dono na gravação (V129); o episódio "sem volta" (mais de 4 h)
//    abre e fecha uma vez cada. Sem volta, nunca "em dia" (V153).
//  • a FILA DO HUB (mig 597, `vigia-no-hub.service.ts`): depois que a lista foi para lá, decidir é só lá — aqui ficam a prova,
//    as voltas, a chave e a memória do vigia, com o que foi decidido na fila.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';

/** Mais que isto sem entrega abre o episódio "sem volta" (o vigia roda a cada 3 horas). */
export const HORAS_SEM_VOLTA = 4;
/** O vigia roda a cada 3 horas: a próxima volta prevista. */
const HORAS_ENTRE_VOLTAS = 3;
/** Quantas tentativas de e-mail por volta (e por episódio). */
const TENTATIVAS_DE_EMAIL = 3;
/** Quanto guardar a volta sem achado (VG-9). */
const DIAS_DA_VOLTA_SEM_ACHADO = 90;

const ROTULO_DA_GRAVIDADE: Record<string, string> = { critica: 'Crítica', alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const ORDEM_DA_GRAVIDADE = sql`case gravidade when 'critica' then 0 when 'alta' then 1 when 'media' then 2 else 3 end`;
const escaparHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dataHora = (iso: string | Date | null | undefined) =>
  iso ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '—';
const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios);
const juntar = (partes: string[]) => (partes.length <= 1 ? partes.join('') : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`);

type ItemDoAviso = { id: string; titulo: string; gravidade: string; arquivo: string; motivo: 'novo' | 'voltou'; corrigidoEm: string | null };
type ResultadoDoEnvio = 'enviado' | 'parcial' | 'falhou' | 'sem_chave';

/** O endereço da aba no console (o e-mail leva só o link; a prova fica atrás do login com MFA). */
export function enderecoDoConsole(): string {
  const base = String(process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/+$/, '');
  return `${base}/distribuicao`;
}

@Injectable()
export class VigiaCodigoService {
  private readonly logger = new Logger('VigiaDeCodigo');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ─────────────────────────────── o envio (os testes trocam) ───────────────────────────────

  /** O e-mail está ligado neste servidor? (sem `RESEND_API_KEY`, o aviso fica só no console). */
  protected emailLigado(): boolean {
    return !!process.env.RESEND_API_KEY?.trim();
  }

  protected mandarEmail(para: string, assunto: string, html: string, texto: string): Promise<boolean> {
    return enviarEmail(para, assunto, html, texto);
  }

  /** Manda a cada pessoa da Diretoria ativa no console. Nunca lança. */
  private async mandarADiretoria(assunto: string, html: string, texto: string): Promise<{ resultado: ResultadoDoEnvio; pessoas: number }> {
    if (!this.emailLigado()) return { resultado: 'sem_chave', pessoas: 0 };
    let destinos: Array<{ email: string }> = [];
    try {
      destinos = linhas(await this.db.execute(sql`select email from usuario_distribuicao where ativo = true and perfil = 'diretoria' and email is not null order by email`));
    } catch (e: any) {
      this.logger.warn(`vigia de código: não li a Diretoria para o e-mail: ${String(e?.message ?? e).slice(0, 200)}`);
      return { resultado: 'falhou', pessoas: 0 };
    }
    let ok = 0;
    for (const d of destinos) {
      try {
        if (await this.mandarEmail(d.email, assunto, html, texto)) ok++;
      } catch {
        /* conta como não enviado */
      }
    }
    if (!destinos.length || !ok) return { resultado: 'falhou', pessoas: 0 };
    return { resultado: ok === destinos.length ? 'enviado' : 'parcial', pessoas: ok };
  }

  // ─────────────────────────────── a entrega do vigia ───────────────────────────────

  /** A chave que veio confere com a ligada? Devolve o id dela, ou null. Comparação dos resumos em tempo constante. */
  private async chaveDaEntrega(token: unknown): Promise<string | null> {
    if (typeof token !== 'string' || !FORMATO_DA_CHAVE.test(token.trim())) return null;
    const veio = Buffer.from(resumoDaChave(token.trim()), 'utf8');
    const [ligada] = linhas(await this.db.execute(sql`select id, resumo from vigia_codigo_chave where revogada_em is null`));
    if (!ligada) return null;
    const guardada = Buffer.from(String(ligada.resumo), 'utf8');
    return guardada.length === veio.length && timingSafeEqual(guardada, veio) ? String(ligada.id) : null;
  }

  async entregar(token: unknown, corpo: unknown) {
    const chaveId = await this.chaveDaEntrega(token);
    if (!chaveId) throw new UnauthorizedException('Chave do vigia ausente ou inválida.');
    const c = conferirEntregaDoVigia(corpo);
    if (!c.ok) throw new BadRequestException(`Entrega recusada: ${c.motivo}`);
    const e = c.entrega;

    const r = await this.db.transaction(async (tx: any) => {
      // A chave ainda ligada (a troca no meio desliga esta: recusa). `for share` segura a troca até o fim desta entrega.
      const [viva] = linhas(await tx.execute(sql`select id from vigia_codigo_chave where id = ${chaveId} and revogada_em is null for share`));
      if (!viva) throw new UnauthorizedException('Chave do vigia ausente ou inválida.');
      // Uma entrega por vez (e a rotina "sem volta" espera esta terminar).
      const [sinal] = linhas(await tx.execute(sql`select sem_volta_desde, sem_volta_email, sem_volta_avisado_em, hub_avisa_ate > now() as hub_avisa from vigia_codigo_sinal where id = 1 for update`));

      const [nova] = linhas(
        await tx.execute(sql`
          insert into vigia_codigo_volta (sessao, resumo_corpo, tipo, iniciada_em, sem_commits, commits, testes, ambiente, frontend,
                                          regras_v, falhas_do_vigia, relatorio, link_da_sessao, chave_id)
          values (${e.sessao}, ${e.resumo}, ${e.tipo}, ${e.iniciadaEm}::timestamptz, ${e.semCommits}, ${JSON.stringify(e.commits)}::jsonb,
                  ${e.testes ? JSON.stringify(e.testes) : null}::jsonb, ${e.ambiente}, ${e.frontend}, ${e.regrasV},
                  ${JSON.stringify(e.falhasDoVigia)}::jsonb, ${e.relatorio}, ${e.linkDaSessao}, ${chaveId})
          on conflict (sessao) do nothing
          returning id, recebida_em`),
      );
      if (!nova) {
        // A mesma volta de novo: igual = o que a primeira fez; diferente = 409 (V149).
        const [ja] = linhas(await tx.execute(sql`select id, resumo_corpo, achados_novos, achados_repetidos, achados_voltaram, email_situacao from vigia_codigo_volta where sessao = ${e.sessao}`));
        if (!ja || ja.resumo_corpo !== e.resumo) throw new ConflictException('Esta sessão do vigia já foi entregue com outro conteúdo.');
        return { repetida: true as const, voltaId: String(ja.id), novos: Number(ja.achados_novos), repetidos: Number(ja.achados_repetidos), voltaram: Number(ja.achados_voltaram), email: String(ja.email_situacao), aviso: [] as ItemDoAviso[], fechou: null, quando: '' };
      }
      const voltaId = String(nova.id);
      const quando = new Date(nova.recebida_em).toISOString();

      let novos = 0;
      let repetidos = 0;
      let voltaram = 0;
      const aviso: ItemDoAviso[] = [];
      for (const a of e.achados) {
        const r1 = await this.gravarAchado(tx, a, voltaId, quando);
        if (r1.como === 'novo') novos++;
        else if (r1.como === 'voltou') voltaram++;
        else repetidos++;
        // VG-6: e-mail só do achado novo COM PROVA crítico ou alto, ou do corrigido que voltou; a suspeita fica no console.
        if ((r1.como === 'novo' && a.tipo === 'prova' && (a.gravidade === 'critica' || a.gravidade === 'alta')) || r1.como === 'voltou') {
          aviso.push({ id: r1.id, titulo: a.titulo, gravidade: a.gravidade, arquivo: a.arquivo, motivo: r1.como, corrigidoEm: r1.corrigidoEm });
        }
      }
      // O hub avisa a DMS do que chega na fila dele (mig 597): dois e-mails do mesmo achado, não. Se ele não receber a volta em
      // uma hora, a rotina manda o daqui.
      const peloHub = aviso.length > 0 && sinal?.hub_avisa === true;
      const email = aviso.length && !peloHub ? 'pendente' : 'nao_precisa';
      await tx.execute(sql`
        update vigia_codigo_volta set achados_novos = ${novos}, achados_repetidos = ${repetidos}, achados_voltaram = ${voltaram},
               aviso = ${JSON.stringify(aviso)}::jsonb, email_situacao = ${email}, hub_avisa = ${peloHub}
         where id = ${voltaId}`);
      await tx.execute(sql`update vigia_codigo_chave set ultima_entrega_em = clock_timestamp() where id = ${chaveId}`);

      // A volta fecha o episódio "sem volta" (se estava aberto). Só quem foi avisado recebe o "voltou a entregar".
      let fechou: { desde: string; avisado: boolean } | null = null;
      if (sinal?.sem_volta_desde) {
        fechou = { desde: new Date(sinal.sem_volta_desde).toISOString(), avisado: !!sinal.sem_volta_avisado_em && ['enviado', 'parcial'].includes(String(sinal.sem_volta_email)) };
        await tx.execute(sql`
          update vigia_codigo_sinal set sem_volta_desde = null, sem_volta_aberto_em = null, sem_volta_email = null, sem_volta_tentativas = 0,
                 sem_volta_pego_em = null, sem_volta_avisado_em = null, atualizado_em = clock_timestamp()
           where id = 1`);
      }
      return { repetida: false as const, voltaId, novos, repetidos, voltaram, email, aviso, fechou, quando };
    });

    // Depois do commit (V167): o e-mail nunca segura a transação, e a falha dele não desfaz a entrega (a rotina tenta de novo).
    let email = r.email;
    try {
      if (!r.repetida && r.email === 'pendente') email = await this.enviarAvisoDaVolta(r.voltaId);
      if (!r.repetida && r.fechou?.avisado) await this.avisarQueVoltou(r.fechou.desde, r.quando, r.novos);
    } catch (e: any) {
      this.logger.warn(`vigia de código: o aviso da volta ${r.voltaId} falhou depois de gravada: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    return { voltaId: r.voltaId, repetida: r.repetida, achadosNovos: r.novos, achadosRepetidos: r.repetidos, achadosVoltaram: r.voltaram, email };
  }

  /**
   * A MEMÓRIA do vigia (`GET /api/v1/vigia/memoria`, a mesma chave da entrega; só leitura). O vigia não guarda nada entre as
   * voltas: aqui ele lê (1) a última volta ENTREGUE — revisa os commits desde ela, não "3 horas atrás", e uma volta que caiu
   * não deixa buraco; (2) os achados que já conhecemos, para repetir o MESMO título (a impressão casa e não avisa duas vezes)
   * e para a volta funda conferir se o "Corrigido" ficou corrigido. Vão o título, o arquivo, a regra e a situação — a prova,
   * o cenário e a correção ficam no console. Os que pedem atenção e os que viraram tarefa vão todos (até 200); os
   * "Corrigido" e "Não se aplica" decididos nos últimos 30 dias, até 100 de cada; as contagens dizem se faltou algum.
   */
  async memoria(token: unknown) {
    const chaveId = await this.chaveDaEntrega(token);
    if (!chaveId) throw new UnauthorizedException('Chave do vigia ausente ou inválida.');
    const [u] = linhas(
      await this.db.execute(sql`
        select sessao, tipo, iniciada_em, recebida_em, sem_commits, commits
          from vigia_codigo_volta order by recebida_em desc, id desc limit 1`),
    );
    const colunas = sql`titulo, arquivo, linha, regra, gravidade, tipo, situacao, vezes, ultimo_em, decidido_em, decisao_motivo`;
    const achados = linhas(
      await this.db.execute(sql`
        (select ${colunas}, 0 as bloco, ${ORDEM_DA_GRAVIDADE} as ordem from vigia_codigo_achado
          where situacao in ('novo', 'voltou', 'tarefa')
          order by ${ORDEM_DA_GRAVIDADE}, ultimo_em desc, id limit 200)
        union all
        (select ${colunas}, 1 as bloco, 0 as ordem from vigia_codigo_achado
          where situacao = 'corrigido' and decidido_em > now() - interval '30 days'
          order by decidido_em desc, id limit 100)
        union all
        (select ${colunas}, 2 as bloco, 0 as ordem from vigia_codigo_achado
          where situacao = 'nao_se_aplica' and decidido_em > now() - interval '30 days'
          order by decidido_em desc, id limit 100)
        order by bloco, ordem, ultimo_em desc`),
    );
    const [c] = linhas(
      await this.db.execute(sql`
        select count(*) filter (where situacao in ('novo', 'voltou', 'tarefa'))::int as abertos,
               count(*) filter (where situacao = 'corrigido' and decidido_em > now() - interval '30 days')::int as corrigidos_30d,
               count(*) filter (where situacao = 'nao_se_aplica' and decidido_em > now() - interval '30 days')::int as nao_se_aplica_30d
          from vigia_codigo_achado`),
    );
    return {
      ultimaVolta: u
        ? {
            sessao: String(u.sessao),
            tipo: u.tipo,
            iniciadaEm: new Date(u.iniciada_em).toISOString(),
            recebidaEm: new Date(u.recebida_em).toISOString(),
            semCommits: !!u.sem_commits,
            commits: Array.isArray(u.commits) ? u.commits : [],
          }
        : null,
      contagens: { abertos: Number(c?.abertos ?? 0), corrigidos30d: Number(c?.corrigidos_30d ?? 0), naoSeAplica30d: Number(c?.nao_se_aplica_30d ?? 0) },
      achados: achados.map((a) => ({
        titulo: a.titulo,
        arquivo: a.arquivo,
        linha: a.linha ?? null,
        regra: a.regra ?? null,
        gravidade: a.gravidade,
        tipo: a.tipo,
        situacao: a.situacao,
        vezes: Number(a.vezes ?? 1),
        ultimoEm: new Date(a.ultimo_em).toISOString(),
        decididoEm: a.decidido_em ? new Date(a.decidido_em).toISOString() : null,
        motivo: a.situacao === 'nao_se_aplica' ? (a.decisao_motivo ?? null) : null,
      })),
    };
  }

  /**
   * Os ERROS DA PRODUÇÃO para o vigia (`GET /api/v1/vigia/erros`, a mesma chave da entrega; só leitura). A telemetria
   * (`telemetria_evento`, só nuvem) junta o mesmo erro pela impressão (`hash` = origem + tipo + mensagem); aqui o mesmo erro
   * de várias empresas vira UMA linha, com quantas empresas e quantas vezes — o vigia procura a causa no código, não a loja.
   * Vão os abertos (`resolvido = false`) vistos nos últimos 30 dias, sem o `logdump` (despejo de log da loja, não é erro), os
   * mais graves e mais recentes primeiro, até 60. NÃO vão: nome de loja ou empresa, ids, `requestId`, navegador, `fingerprint`
   * — e a mensagem, a pilha e a rota passam pela limpeza de `textoDoErroParaOVigia` e `rotaParaOVigia` (o vigia roda fora).
   */
  async erros(token: unknown) {
    const chaveId = await this.chaveDaEntrega(token);
    if (!chaveId) throw new UnauthorizedException('Chave do vigia ausente ou inválida.');
    const abertos = sql`resolvido = false and origem <> 'logdump' and ultimo_em > now() - interval '30 days'`;
    const lista = linhas(
      await this.db.execute(sql`
        with abertos as (
          select hash, origem, nivel, tipo, mensagem, stack, contexto, versao, tenant_id, ocorrencias, primeiro_em, ultimo_em,
                 -- A linha que representa o grupo: a mais recente COM pilha (é o que leva à causa), senão a mais recente.
                 row_number() over (partition by hash order by (stack is null), ultimo_em desc, id) as ordem
            from telemetria_evento
           where ${abertos}
        ), grupos as (
          select hash,
                 sum(ocorrencias)::int as ocorrencias,
                 count(distinct tenant_id)::int as empresas,
                 bool_or(tenant_id is null) as da_nuvem,
                 min(primeiro_em) as primeiro_em,
                 max(ultimo_em) as ultimo_em,
                 max(case nivel when 'fatal' then 3 when 'error' then 2 else 1 end) as peso,
                 array_agg(distinct versao) filter (where versao is not null) as versoes
            from abertos
           group by hash
        )
        select g.hash, g.ocorrencias, g.empresas, g.da_nuvem, g.primeiro_em, g.ultimo_em, g.peso, g.versoes,
               a.origem, a.tipo, left(a.mensagem, 2000) as mensagem, left(a.stack, 8000) as stack, a.contexto
          from grupos g
          join abertos a on a.hash = g.hash and a.ordem = 1
         order by g.peso desc, g.ultimo_em desc, g.hash collate "C"
         limit 60`),
    );
    const [c] = linhas(await this.db.execute(sql`select count(distinct hash)::int as abertos from telemetria_evento where ${abertos}`));
    const NIVEL = ['', 'warn', 'error', 'fatal'] as const;
    const curto = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    return {
      janelaDias: 30,
      contagens: { abertos: Number(c?.abertos ?? 0), naLista: lista.length },
      erros: lista.map((e) => {
        const ctx = e.contexto && typeof e.contexto === 'object' ? e.contexto : {};
        const versoes = (Array.isArray(e.versoes) ? e.versoes : [])
          .map((v: unknown) => curto(v, 40))
          .filter((v: string | null): v is string => !!v)
          .sort((a: string, b: string) => b.localeCompare(a, 'en', { numeric: true }))
          .slice(0, 5);
        return {
          chave: String(e.hash).slice(0, 12),
          origem: curto(e.origem, 40),
          nivel: NIVEL[Number(e.peso)] || 'error',
          tipo: curto(e.tipo, 80),
          mensagem: textoDoErroParaOVigia(e.mensagem, 600),
          pilha: textoDoErroParaOVigia(e.stack, 3000),
          rota: rotaParaOVigia(ctx.rota ?? ctx.url),
          metodo: curto(ctx.metodo, 10),
          modulo: curto(ctx.context, 80),
          versoes,
          ocorrencias: Number(e.ocorrencias ?? 0),
          empresas: Number(e.empresas ?? 0),
          daNuvem: !!e.da_nuvem,
          primeiroEm: new Date(e.primeiro_em).toISOString(),
          ultimoEm: new Date(e.ultimo_em).toISOString(),
        };
      }),
    };
  }

  /** Grava um achado pela impressão: novo, repetido (soma a vez) ou "voltou" (o corrigido que reapareceu). */
  private async gravarAchado(tx: any, a: AchadoEntregue, voltaId: string, quando: string): Promise<{ id: string; como: 'novo' | 'repetido' | 'voltou'; corrigidoEm: string | null }> {
    const [ja] = linhas(await tx.execute(sql`select id, situacao, decidido_em from vigia_codigo_achado where impressao = ${a.impressao} for update`));
    let id: string;
    let como: 'novo' | 'repetido' | 'voltou';
    let corrigidoEm: string | null = null;
    if (!ja) {
      const [n] = linhas(
        await tx.execute(sql`
          insert into vigia_codigo_achado (impressao, tipo, gravidade, titulo, arquivo, linha, regra, cenario, prova, correcao,
                                           primeira_volta_id, ultima_volta_id, historico)
          values (${a.impressao}, ${a.tipo}, ${a.gravidade}, ${a.titulo}, ${a.arquivo}, ${a.linha}, ${a.regra}, ${a.cenario}, ${a.prova},
                  ${a.correcao}, ${voltaId}, ${voltaId}, jsonb_build_array(jsonb_build_object('em', ${quando}::text, 'oque', 'chegou', 'volta', ${voltaId}::text)))
          returning id`),
      );
      id = String(n.id);
      como = 'novo';
    } else {
      id = String(ja.id);
      como = ja.situacao === 'corrigido' ? 'voltou' : 'repetido';
      if (como === 'voltou') corrigidoEm = ja.decidido_em ? new Date(ja.decidido_em).toISOString() : null;
      // O que a volta mais nova viu vale (a linha, o cenário, a prova, a gravidade); a decisão fica — salvo o corrigido que voltou.
      await tx.execute(sql`
        update vigia_codigo_achado set
               vezes = vezes + 1, ultima_volta_id = ${voltaId}, ultimo_em = clock_timestamp(),
               tipo = ${a.tipo}, gravidade = ${a.gravidade}, titulo = ${a.titulo}, linha = ${a.linha}, regra = ${a.regra},
               cenario = coalesce(${a.cenario}, cenario), prova = coalesce(${a.prova}, prova), correcao = coalesce(${a.correcao}, correcao),
               situacao = case when situacao = 'corrigido' then 'voltou' else situacao end,
               situacao_anterior = case when situacao = 'corrigido' then null else situacao_anterior end,
               historico = case when situacao = 'corrigido'
                             then (case when jsonb_array_length(historico) >= 100 then historico - 0 else historico end)
                                  || jsonb_build_array(jsonb_build_object('em', ${quando}::text, 'oque', 'voltou', 'volta', ${voltaId}::text))
                             else historico end,
               atualizado_em = clock_timestamp()
         where id = ${id}`);
    }
    await tx.execute(sql`insert into vigia_codigo_achado_volta (achado_id, volta_id) values (${id}, ${voltaId}) on conflict do nothing`);
    return { id, como, corrigidoEm };
  }

  // ─────────────────────────────── o e-mail ───────────────────────────────

  /** Pega a vez de mandar o e-mail da volta (gravação condicional, V129/V151), manda e grava o resultado. */
  async enviarAvisoDaVolta(voltaId: string): Promise<string> {
    let pega: any;
    try {
      [pega] = linhas(
        await this.db.execute(sql`
          update vigia_codigo_volta set email_situacao = 'enviando', email_pego_em = clock_timestamp(), email_tentativas = email_tentativas + 1
           where id = ${voltaId} and email_tentativas < ${TENTATIVAS_DE_EMAIL}
             and (email_situacao in ('pendente', 'falhou') or (email_situacao = 'enviando' and email_pego_em < now() - interval '10 minutes'))
          returning email_pego_em, aviso, iniciada_em`),
      );
    } catch (e: any) {
      this.logger.warn(`vigia de código: não peguei a vez do e-mail da volta ${voltaId}: ${String(e?.message ?? e).slice(0, 200)}`);
      return 'pendente';
    }
    if (!pega) {
      const [agora] = linhas(await this.db.execute(sql`select email_situacao from vigia_codigo_volta where id = ${voltaId}`));
      return String(agora?.email_situacao ?? 'pendente');
    }
    const itens = (Array.isArray(pega.aviso) ? pega.aviso : []) as ItemDoAviso[];
    const { assunto, html, texto } = emailDosAchados(itens, String(pega.iniciada_em ? new Date(pega.iniciada_em).toISOString() : ''));
    const { resultado, pessoas } = await this.mandarADiretoria(assunto, html, texto);
    try {
      // Só quem pegou a vez grava o resultado (a vez vencida pega por outro não sobrescreve).
      await this.db.execute(sql`
        update vigia_codigo_volta set email_situacao = ${resultado}, email_em = clock_timestamp()
         where id = ${voltaId} and email_situacao = 'enviando' and email_pego_em = ${pega.email_pego_em}`);
      if (pessoas > 0 && itens.length) {
        // A lista vai como o texto do array do Postgres: lista do JavaScript no `sql` do Drizzle não vira array (ERR-104).
        const ids = `{${itens.map((i) => i.id).filter((i) => /^[0-9a-f-]{36}$/i.test(i)).join(',')}}`;
        await this.db.execute(sql`
          update vigia_codigo_achado set
                 historico = (case when jsonb_array_length(historico) >= 100 then historico - 0 else historico end)
                             || jsonb_build_array(jsonb_build_object('em', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'oque', 'email', 'pessoas', ${pessoas}::int))
           where id = any(${ids}::uuid[])`);
      }
    } catch (e: any) {
      this.logger.warn(`vigia de código: não gravei o resultado do e-mail da volta ${voltaId}: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    return resultado;
  }

  /** O "voltou a entregar" (VG-4): só sai se o "sem volta" saiu. Uma tentativa; a falha fica no log. */
  private async avisarQueVoltou(desde: string, voltouEm: string, novos: number): Promise<void> {
    const horas = Math.max(1, Math.round((new Date(voltouEm).getTime() - new Date(desde).getTime()) / 3_600_000));
    const assunto = 'Vigia de código voltou a entregar';
    const frase = `O vigia ficou sem entregar de ${dataHora(desde)} até ${dataHora(voltouEm)} (${horas} ${plural(horas, 'hora', 'horas')}). A volta chegou${novos ? ` com ${novos} ${plural(novos, 'achado novo', 'achados novos')}` : ' sem achado novo'}.`;
    const link = enderecoDoConsole();
    const html = `<p>${escaparHtml(frase)}</p><p><a href="${escaparHtml(link)}">Abrir o Vigia de código no console</a></p>`;
    const { resultado } = await this.mandarADiretoria(assunto, html, `${frase}\n\nAbrir o Vigia de código no console: ${link}`);
    if (resultado !== 'enviado') this.logger.warn(`vigia de código: o e-mail "voltou a entregar" saiu como ${resultado}`);
  }

  // ─────────────────────────────── a rotina ───────────────────────────────

  // ONDE RODA: só na nuvem — o vigia entrega na nuvem e as tabelas são só dela (mig 572 `@cloud-only`); no servidor da loja
  // a guarda sai na hora. A cada 15 min: o episódio "sem volta", as novas tentativas de e-mail e a limpeza das voltas velhas.
  @Cron('*/15 * * * *')
  async rotinaDoVigia(): Promise<void> {
    if (ehServidorLocal()) return;
    for (const [nome, passo] of [
      ['sem volta', () => this.conferirSemVolta()],
      ['novas tentativas de e-mail', () => this.tentarDeNovoOsAvisos()],
      ['limpeza das voltas', () => this.limparVoltasVelhas()],
    ] as const) {
      try {
        await passo();
      } catch (e: any) {
        if (semTabela(e)) return; // a mig 572 ainda não entrou: nada a fazer
        this.logger.warn(`vigia de código: ${nome} falhou: ${String(e?.message ?? e).slice(0, 200)}`);
      }
    }
  }

  /**
   * O episódio "sem volta" (VG-4): mais de 4 h desde a última entrega (ou desde a chave nova, se ainda não entregou com ela)
   * abre o episódio UMA vez; o e-mail sai depois do commit, com dono. `agora` só nos testes (a hora do banco nos demais, V144).
   */
  async conferirSemVolta(agora?: string): Promise<{ abriu: boolean; email: string | null }> {
    const aberto = await this.db.transaction(async (tx: any) => {
      // A trava primeiro: a entrega em curso termina antes (e a leitura abaixo já a vê).
      await tx.execute(sql`select 1 from vigia_codigo_sinal where id = 1 for update`);
      const [r] = linhas(
        await tx.execute(sql`
          with ref as (
            select greatest((select max(recebida_em) from vigia_codigo_volta),
                            (select gerada_em from vigia_codigo_chave where revogada_em is null)) as desde,
                   exists (select 1 from vigia_codigo_chave where revogada_em is null) as tem_chave
          )
          update vigia_codigo_sinal s
             set sem_volta_desde = ref.desde, sem_volta_aberto_em = coalesce(${agora ?? null}::timestamptz, now()),
                 sem_volta_email = 'pendente', sem_volta_tentativas = 0, sem_volta_pego_em = null, sem_volta_avisado_em = null,
                 atualizado_em = clock_timestamp()
            from ref
           where s.id = 1 and s.sem_volta_desde is null and ref.tem_chave and ref.desde is not null
             and ref.desde < coalesce(${agora ?? null}::timestamptz, now()) - make_interval(hours => ${HORAS_SEM_VOLTA}::int)
          returning s.sem_volta_desde`),
      );
      return !!r;
    });
    const email = await this.enviarAvisoSemVolta();
    return { abriu: aberto, email };
  }

  /** Pega a vez do e-mail "sem volta" do episódio aberto e manda. Devolve o resultado (null = nada a mandar). */
  async enviarAvisoSemVolta(): Promise<string | null> {
    const [pega] = linhas(
      await this.db.execute(sql`
        update vigia_codigo_sinal set sem_volta_email = 'enviando', sem_volta_pego_em = clock_timestamp(), sem_volta_tentativas = sem_volta_tentativas + 1
         where id = 1 and sem_volta_desde is not null and sem_volta_tentativas < ${TENTATIVAS_DE_EMAIL}
           and (sem_volta_email in ('pendente', 'falhou') or (sem_volta_email = 'enviando' and sem_volta_pego_em < now() - interval '10 minutes'))
        returning sem_volta_desde, sem_volta_pego_em`),
    );
    if (!pega) return null;
    const desde = new Date(pega.sem_volta_desde).toISOString();
    const quando = dataHora(desde);
    const assunto = `Vigia de código sem volta desde ${quando}`;
    const corpo = [
      `O vigia roda a cada ${HORAS_ENTRE_VOLTAS} horas e a última entrega foi em ${quando}. Já são mais de ${HORAS_SEM_VOLTA} horas sem entrega. Isso não quer dizer que o código está bem: quer dizer que ninguém conferiu.`,
      'O que olhar:',
      '• Em claude.ai/code › Rotinas › "Vigia de código do Regem": se a rotina está ligada e o que a última volta disse.',
      '• No console, em Vigia de código › Chave do vigia: se a chave foi trocada sem colar a nova na nuvem.',
      'Sai um e-mail por episódio. Quando o vigia voltar a entregar, você recebe outro avisando.',
    ];
    const link = enderecoDoConsole();
    const html = `${corpo.map((p) => `<p>${escaparHtml(p)}</p>`).join('')}<p><a href="${escaparHtml(link)}">Abrir o Vigia de código no console</a></p>`;
    const { resultado } = await this.mandarADiretoria(assunto, html, `${corpo.join('\n\n')}\n\nAbrir o Vigia de código no console: ${link}`);
    await this.db.execute(sql`
      update vigia_codigo_sinal set sem_volta_email = ${resultado},
             sem_volta_avisado_em = case when ${resultado} in ('enviado', 'parcial') then clock_timestamp() else sem_volta_avisado_em end,
             atualizado_em = clock_timestamp()
       where id = 1 and sem_volta_email = 'enviando' and sem_volta_pego_em = ${pega.sem_volta_pego_em}`);
    return resultado;
  }

  /**
   * As voltas cujo e-mail ficou pendente ou falhou nas últimas 24 h ganham outra tentativa (até 3). Antes, o aviso que seria do
   * hub e cuja volta ele não recebeu em uma hora (fora do ar, ou recusou o formato) volta a ser daqui: achado grave não fica mudo.
   */
  async tentarDeNovoOsAvisos(): Promise<number> {
    await this.db.execute(sql`
      update vigia_codigo_volta set hub_avisa = false, email_situacao = 'pendente'
       where hub_avisa and hub_em is null and recebida_em < now() - interval '1 hour' and recebida_em > now() - interval '24 hours'`);
    const ids = linhas(
      await this.db.execute(sql`
        select id from vigia_codigo_volta
         where email_tentativas < ${TENTATIVAS_DE_EMAIL} and recebida_em > now() - interval '24 hours'
           and (email_situacao in ('pendente', 'falhou') or (email_situacao = 'enviando' and email_pego_em < now() - interval '10 minutes'))
         order by recebida_em limit 10`),
    ).map((x) => String(x.id));
    for (const id of ids) await this.enviarAvisoDaVolta(id);
    return ids.length;
  }

  /** VG-9: a volta sem achado sai depois de 90 dias (as com achado ficam, com os achados). */
  async limparVoltasVelhas(): Promise<number> {
    const r = linhas(
      await this.db.execute(sql`
        delete from vigia_codigo_volta v
         where v.id in (select x.id from vigia_codigo_volta x
                         where x.recebida_em < now() - make_interval(days => ${DIAS_DA_VOLTA_SEM_ACHADO}::int)
                           and not exists (select 1 from vigia_codigo_achado_volta av where av.volta_id = x.id)
                         order by x.recebida_em limit 500)
        returning v.id`),
    );
    return r.length;
  }

  // ─────────────────────────────── o console ───────────────────────────────

  /** A situação do vigia, as contagens dos achados e a última volta. Sem volta, nunca "entregando" (V153). */
  async estado() {
    let r: any;
    try {
      [r] = linhas(
        await this.db.execute(sql`
          select (select row_to_json(u) from (
                    select id, tipo, iniciada_em, recebida_em, sem_commits, commits, testes, achados_novos, achados_repetidos,
                           achados_voltaram, jsonb_array_length(falhas_do_vigia) as falhas, email_situacao, hub_avisa
                      from vigia_codigo_volta order by recebida_em desc, id desc limit 1) u) as ultima,
                 exists (select 1 from vigia_codigo_chave where revogada_em is null) as tem_chave,
                 s.sem_volta_desde, s.sem_volta_aberto_em, s.sem_volta_email, s.sem_volta_avisado_em,
                 (select count(*) from vigia_codigo_achado where situacao in ('novo', 'voltou'))::int as atencao,
                 (select count(*) from vigia_codigo_achado where situacao = 'tarefa')::int as tarefa,
                 (select count(*) from vigia_codigo_achado where situacao = 'corrigido')::int as corrigido,
                 (select count(*) from vigia_codigo_achado where situacao = 'nao_se_aplica')::int as nao_se_aplica,
                 (select count(*) from vigia_codigo_achado)::int as todos,
                 s.hub_historia_em, s.hub_lido_em, s.hub_endereco, s.hub_erro, s.hub_avisa_ate > now() as hub_avisa,
                 (select count(*) from vigia_codigo_volta where hub_em is null)::int as hub_pendentes,
                 now() as agora
            from vigia_codigo_sinal s where s.id = 1`),
      );
    } catch (e: any) {
      if (semTabela(e)) return { semMigration: true as const };
      throw e;
    }
    const ultima = r?.ultima ?? null;
    const agora = new Date(r?.agora ?? Date.now()).getTime();
    let situacao: 'entregando' | 'sem_volta' | 'nunca';
    let semVoltaDesde: string | null = r?.sem_volta_desde ? new Date(r.sem_volta_desde).toISOString() : null;
    if (semVoltaDesde) situacao = 'sem_volta';
    else if (!ultima) situacao = 'nunca';
    else if (agora - new Date(ultima.recebida_em).getTime() > HORAS_SEM_VOLTA * 3_600_000) {
      // A rotina ainda não abriu o episódio, mas já passou do prazo: a tela não diz "entregando".
      situacao = 'sem_volta';
      semVoltaDesde = new Date(ultima.recebida_em).toISOString();
    } else situacao = 'entregando';
    const proxima = ultima ? new Date(new Date(ultima.iniciada_em).getTime() + HORAS_ENTRE_VOLTAS * 3_600_000).toISOString() : null;
    return {
      semMigration: false as const,
      situacao,
      temChave: !!r?.tem_chave,
      semVoltaDesde,
      semVoltaAvisadoEm: r?.sem_volta_avisado_em ? new Date(r.sem_volta_avisado_em).toISOString() : null,
      semVoltaEmail: r?.sem_volta_email ?? null,
      ultimaVolta: ultima ? voltaDaLista(ultima) : null,
      proximaPrevista: proxima,
      // A fila de achados do hub: `historiaEm` preenchida = as decisões são lá. O erro é o da última tentativa.
      hub: {
        historiaEm: r?.hub_historia_em ? new Date(r.hub_historia_em).toISOString() : null,
        lidoEm: r?.hub_lido_em ? new Date(r.hub_lido_em).toISOString() : null,
        endereco: r?.hub_endereco ?? null,
        erro: r?.hub_erro ?? null,
        avisa: r?.hub_avisa === true,
        pendentes: r?.hub_historia_em ? Number(r?.hub_pendentes ?? 0) : 0,
      },
      contagens: { atencao: r?.atencao ?? 0, tarefa: r?.tarefa ?? 0, corrigido: r?.corrigido ?? 0, nao_se_aplica: r?.nao_se_aplica ?? 0, todos: r?.todos ?? 0 },
    };
  }

  /** Os achados, filtrados no servidor (V39: filtro e contagem no `where`). */
  async achados(f: { situacao?: unknown; tipo?: unknown; gravidade?: unknown; busca?: unknown }) {
    const situacao = f.situacao === undefined || f.situacao === '' ? 'atencao' : String(f.situacao);
    if (!['atencao', 'tarefa', 'corrigido', 'nao_se_aplica', 'todos'].includes(situacao)) throw new BadRequestException('situacao: atencao, tarefa, corrigido, nao_se_aplica ou todos');
    const tipo = f.tipo ? String(f.tipo) : null;
    if (tipo && !TIPOS_DE_ACHADO.includes(tipo as any)) throw new BadRequestException('tipo: prova ou suspeita');
    const gravidade = f.gravidade ? String(f.gravidade) : null;
    if (gravidade && !GRAVIDADES.includes(gravidade as any)) throw new BadRequestException('gravidade: critica, alta, media ou baixa');
    const busca = typeof f.busca === 'string' ? f.busca.trim().slice(0, 100) : '';
    const partes = [sql`true`];
    if (situacao === 'atencao') partes.push(sql`situacao in ('novo', 'voltou')`);
    else if (situacao !== 'todos') partes.push(sql`situacao = ${situacao}`);
    if (tipo) partes.push(sql`tipo = ${tipo}`);
    if (gravidade) partes.push(sql`gravidade = ${gravidade}`);
    if (busca) {
      const termo = `%${busca.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      partes.push(sql`(titulo ilike ${termo} or arquivo ilike ${termo} or coalesce(regra, '') ilike ${termo})`);
    }
    const onde = sql.join(partes, sql` and `);
    const itens = linhas(
      await this.db.execute(sql`
        select id, tipo, gravidade, titulo, arquivo, linha, regra, situacao, vezes, primeiro_em, ultimo_em, decidido_em, decisao_link, hub_codigo,
               (select v.tipo from vigia_codigo_volta v where v.id = a.ultima_volta_id) as ultima_volta_tipo
          from vigia_codigo_achado a
         where ${onde}
         order by case when situacao in ('novo', 'voltou') then 0 else 1 end, ${ORDEM_DA_GRAVIDADE}, ultimo_em desc, id
         limit 200`),
    );
    const [t] = linhas(await this.db.execute(sql`select count(*)::int as n from vigia_codigo_achado a where ${onde}`));
    return { total: Number(t?.n ?? 0), itens: itens.map(achadoDaLista) };
  }

  async achado(id: string) {
    const [a] = linhas(await this.db.execute(sql`select * from vigia_codigo_achado where id = ${id}`));
    if (!a) throw new NotFoundException('Achado não encontrado.');
    const voltas = linhas(
      await this.db.execute(sql`
        select v.id, v.tipo, v.iniciada_em, v.recebida_em, v.commits, v.link_da_sessao
          from vigia_codigo_achado_volta av join vigia_codigo_volta v on v.id = av.volta_id
         where av.achado_id = ${id}
         order by v.recebida_em desc limit 20`),
    );
    return {
      ...achadoDaLista(a),
      cenario: a.cenario ?? null,
      prova: a.prova ?? null,
      correcao: a.correcao ?? null,
      decisaoMotivo: a.decisao_motivo ?? null,
      decididoPor: a.decidido_por ?? null,
      historico: Array.isArray(a.historico) ? a.historico : [],
      voltas: voltas.map((v) => ({
        id: String(v.id),
        tipo: v.tipo,
        iniciadaEm: new Date(v.iniciada_em).toISOString(),
        recebidaEm: new Date(v.recebida_em).toISOString(),
        commits: (Array.isArray(v.commits) ? v.commits : []).slice(0, 3),
        linkDaSessao: v.link_da_sessao ?? null,
      })),
    };
  }

  /** A decisão sobre um achado (VG-7): leva a situação que a tela mostrou (`de`); mudou no meio = 409. Auditoria na transação. */
  async decidir(id: string, dto: unknown, u: { sub: string; nome: string; perfil: string }) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('O corpo tem de ser um objeto.');
    const d = dto as Record<string, unknown>;
    const sobra = Object.keys(d).filter((k) => !['decisao', 'de', 'link', 'motivo'].includes(k));
    if (sobra.length) throw new BadRequestException(`Campo fora da lista: ${sobra.join(', ')}. Aceitos: decisao, de, link, motivo.`);
    const decisao = d.decisao as DecisaoDoAchado;
    if (!DECISOES_DO_ACHADO.includes(decisao)) throw new BadRequestException('decisao: tarefa, corrigido, nao_se_aplica ou desfazer');
    const de = d.de as SituacaoDoAchado;
    if (!SITUACOES_DO_ACHADO.includes(de)) throw new BadRequestException('de: a situação que a tela mostrou');
    let link: string | null = null;
    if (d.link !== undefined && d.link !== null && d.link !== '') {
      if (decisao !== 'tarefa' && decisao !== 'corrigido') throw new BadRequestException('link: só em "Virou tarefa" ou "Corrigido".');
      const l = linkDaDecisao(d.link);
      if (!l.ok) throw new BadRequestException(l.motivo);
      link = l.link;
    }
    let motivo: string | null = null;
    if (decisao === 'nao_se_aplica') {
      if (typeof d.motivo !== 'string' || letrasDe(d.motivo.trim()) < 10) throw new BadRequestException('motivo: obrigatório em "Não se aplica", com no mínimo 10 letras.');
      motivo = d.motivo.trim();
      if (motivo.length > 1000) throw new BadRequestException('motivo: no máximo 1000 caracteres.');
    } else if (d.motivo !== undefined && d.motivo !== null && d.motivo !== '') {
      throw new BadRequestException('motivo: só em "Não se aplica".');
    }

    return this.db.transaction(async (tx: any) => {
      // A lista foi para a fila do hub, ou está indo agora: decidir aqui se perderia. `for share` segura a ida até o fim desta
      // decisão (e a ida em curso a segura até decidir quem vale).
      const [s] = linhas(
        await tx.execute(sql`
          select hub_historia_em is not null as foi, coalesce(hub_pego_em > now() - interval '10 minutes', false) as indo
            from vigia_codigo_sinal where id = 1 for share`),
      );
      if (s?.foi) throw new ConflictException({ message: 'As decisões dos achados agora são na fila de achados do hub da DMS. O que for decidido lá aparece aqui em até 5 minutos.', noHub: true });
      if (s?.indo) throw new ConflictException({ message: 'A lista está indo agora para a fila de achados do hub da DMS. Abra de novo em alguns minutos.', noHub: true });
      const [a] = linhas(await tx.execute(sql`select situacao, situacao_anterior from vigia_codigo_achado where id = ${id} for update`));
      if (!a) throw new NotFoundException('Achado não encontrado.');
      if (a.situacao !== de) throw new ConflictException({ message: 'O achado mudou enquanto a tela estava aberta. Abra de novo para ver como está.', atual: a.situacao });
      const destino = destinoDaDecisao(de, decisao, a.situacao_anterior ?? null);
      if (!destino) throw new BadRequestException(`Essa decisão não cabe na situação "${de}".`);
      const desfaz = decisao === 'desfazer';
      const evento = desfaz
        ? sql`jsonb_build_object('em', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'oque', 'desfez', 'quem', ${u.nome}::text, 'para', ${destino.para}::text)`
        : sql`jsonb_strip_nulls(jsonb_build_object('em', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'oque', 'decisao', 'quem', ${u.nome}::text, 'para', ${destino.para}::text, 'link', ${link}::text, 'motivo', ${motivo}::text))`;
      const [n] = linhas(
        await tx.execute(sql`
          update vigia_codigo_achado set
                 situacao = ${destino.para}, situacao_anterior = ${destino.anterior},
                 decisao_link = ${desfaz ? null : link}, decisao_motivo = ${desfaz ? null : motivo},
                 decidido_em = ${desfaz ? sql`null` : sql`clock_timestamp()`}, decidido_por = ${desfaz ? null : u.nome},
                 historico = (case when jsonb_array_length(historico) >= 100 then historico - 0 else historico end) || jsonb_build_array(${evento}),
                 atualizado_em = clock_timestamp()
           where id = ${id} and situacao = ${de}
          returning *`),
      );
      if (!n) throw new ConflictException({ message: 'O achado mudou enquanto a tela estava aberta. Abra de novo para ver como está.' });
      await inserirAuditoriaDaDistribuicao(tx, u, desfaz ? 'vigia_desfez_decisao' : 'vigia_decidiu_achado', id, { de, para: destino.para, decisao, ...(link ? { link } : {}) });
      return achadoDaLista(n);
    });
  }

  /** As voltas, da mais nova para a mais velha, em páginas de 50 (o cursor leva o instante com o µs do banco, V66). */
  async voltas(antes?: unknown) {
    let cursor: { t: string; id: string } | null = null;
    if (typeof antes === 'string' && antes) {
      const m = antes.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f-]{36})$/);
      if (!m) throw new BadRequestException('antes: cursor inválido');
      cursor = { t: m[1], id: m[2] };
    }
    const r = linhas(
      await this.db.execute(sql`
        select id, tipo, iniciada_em, recebida_em, sem_commits, commits, testes, achados_novos, achados_repetidos, achados_voltaram,
               jsonb_array_length(falhas_do_vigia) as falhas, email_situacao, hub_avisa,
               to_char(recebida_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as recebida_txt
          from vigia_codigo_volta
         where ${cursor ? sql`(recebida_em, id) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)` : sql`true`}
         order by recebida_em desc, id desc limit 51`),
    );
    const pagina = r.slice(0, 50);
    const ultimo = pagina[pagina.length - 1];
    return { itens: pagina.map(voltaDaLista), proxima: r.length > 50 && ultimo ? `${ultimo.recebida_txt}|${ultimo.id}` : null };
  }

  async volta(id: string) {
    const [v] = linhas(await this.db.execute(sql`select * from vigia_codigo_volta where id = ${id}`));
    if (!v) throw new NotFoundException('Volta não encontrada.');
    const achados = linhas(
      await this.db.execute(sql`
        select a.id, a.titulo, a.gravidade, a.tipo, a.situacao, a.arquivo
          from vigia_codigo_achado_volta av join vigia_codigo_achado a on a.id = av.achado_id
         where av.volta_id = ${id}
         order by ${ORDEM_DA_GRAVIDADE}, a.titulo`),
    );
    return {
      ...voltaDaLista({ ...v, falhas: Array.isArray(v.falhas_do_vigia) ? v.falhas_do_vigia.length : 0 }),
      ambiente: v.ambiente ?? null,
      frontend: v.frontend ?? null,
      regrasV: v.regras_v ?? null,
      falhasDoVigia: Array.isArray(v.falhas_do_vigia) ? v.falhas_do_vigia : [],
      relatorio: v.relatorio ?? null,
      linkDaSessao: v.link_da_sessao ?? null,
      emailEm: v.email_em ? new Date(v.email_em).toISOString() : null,
      achados: achados.map((a) => ({ id: String(a.id), titulo: a.titulo, gravidade: a.gravidade, tipo: a.tipo, situacao: a.situacao, arquivo: a.arquivo })),
    };
  }

  /** A chave do vigia: a situação (nunca a chave). */
  async chave() {
    const [k] = linhas(await this.db.execute(sql`select id, gerada_em, gerada_por, ultima_entrega_em from vigia_codigo_chave where revogada_em is null`));
    if (!k) return { situacao: 'sem' as const, id: null, geradaEm: null, geradaPor: null, ultimaEntregaEm: null };
    return {
      situacao: k.ultima_entrega_em ? ('ligada' as const) : ('esperando' as const),
      id: String(k.id),
      geradaEm: new Date(k.gerada_em).toISOString(),
      geradaPor: k.gerada_por,
      ultimaEntregaEm: k.ultima_entrega_em ? new Date(k.ultima_entrega_em).toISOString() : null,
    };
  }

  /**
   * Gera a chave (ou troca: a anterior para na hora). `atual` = o id da chave que a tela mostrou (null = "sem chave"); outro
   * id = 409 (V128). A chave volta só nesta resposta; fica guardado o resumo. Auditoria na transação (sem a chave).
   */
  async gerarChave(dto: unknown, u: { sub: string; nome: string; perfil: string }) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('O corpo tem de ser um objeto.');
    const d = dto as Record<string, unknown>;
    const sobra = Object.keys(d).filter((k) => k !== 'atual');
    if (sobra.length) throw new BadRequestException(`Campo fora da lista: ${sobra.join(', ')}. Aceito: atual.`);
    if (!('atual' in d)) throw new BadRequestException('atual: o id da chave que a tela mostrou (ou null, sem chave).');
    const atual = d.atual === null ? null : typeof d.atual === 'string' && /^[0-9a-f-]{36}$/i.test(d.atual) ? d.atual.toLowerCase() : undefined;
    if (atual === undefined) throw new BadRequestException('atual: o id da chave que a tela mostrou (ou null, sem chave).');
    const chave = `rvg_${randomBytes(32).toString('base64url')}`;
    return this.db.transaction(async (tx: any) => {
      const [ligada] = linhas(await tx.execute(sql`select id from vigia_codigo_chave where revogada_em is null for update`));
      const idLigada = ligada ? String(ligada.id) : null;
      if (idLigada !== atual) throw new ConflictException({ message: 'A chave do vigia mudou enquanto a tela estava aberta. Abra de novo para ver como está.', atual: idLigada });
      if (idLigada) await tx.execute(sql`update vigia_codigo_chave set revogada_em = clock_timestamp() where id = ${idLigada}`);
      let n: any;
      try {
        [n] = linhas(
          await tx.execute(sql`
            insert into vigia_codigo_chave (resumo, gerada_por, gerada_por_id) values (${resumoDaChave(chave)}, ${u.nome}, ${u.sub}::uuid)
            returning id, gerada_em`),
        );
      } catch (e: any) {
        // Duas telas gerando ao mesmo tempo a partir de "sem chave": o índice de "uma só ligada" segura a segunda (V24).
        if (e?.code === '23505' || e?.cause?.code === '23505') throw new ConflictException({ message: 'A chave do vigia mudou enquanto a tela estava aberta. Abra de novo para ver como está.' });
        throw e;
      }
      await inserirAuditoriaDaDistribuicao(tx, u, idLigada ? 'vigia_trocou_chave' : 'vigia_gerou_chave', String(n.id), idLigada ? { anterior: idLigada } : {});
      return { id: String(n.id), chave, geradaEm: new Date(n.gerada_em).toISOString() };
    });
  }
}

/** Uma volta como a lista da tela usa. */
function voltaDaLista(v: any) {
  const commits = Array.isArray(v.commits) ? v.commits : [];
  return {
    id: String(v.id),
    tipo: v.tipo,
    iniciadaEm: new Date(v.iniciada_em).toISOString(),
    recebidaEm: new Date(v.recebida_em).toISOString(),
    semCommits: !!v.sem_commits,
    commits,
    testes: v.testes ?? null,
    achadosNovos: Number(v.achados_novos ?? 0),
    achadosRepetidos: Number(v.achados_repetidos ?? 0),
    achadosVoltaram: Number(v.achados_voltaram ?? 0),
    falhas: Number(v.falhas ?? 0),
    email: v.hub_avisa ? 'pelo_hub' : (v.email_situacao ?? 'nao_precisa'),
  };
}

/** Um achado como a lista da tela usa. */
function achadoDaLista(a: any) {
  return {
    id: String(a.id),
    tipo: a.tipo,
    gravidade: a.gravidade,
    titulo: a.titulo,
    arquivo: a.arquivo,
    linha: a.linha ?? null,
    regra: a.regra ?? null,
    situacao: a.situacao,
    vezes: Number(a.vezes ?? 1),
    primeiroEm: new Date(a.primeiro_em).toISOString(),
    ultimoEm: new Date(a.ultimo_em).toISOString(),
    ultimaVoltaTipo: a.ultima_volta_tipo ?? null,
    decididoEm: a.decidido_em ? new Date(a.decidido_em).toISOString() : null,
    decisaoLink: a.decisao_link ?? null,
    hubCodigo: a.hub_codigo ?? null,
  };
}

/** O e-mail da volta (VG-6): o título, a gravidade e o arquivo — a prova fica no console. */
export function emailDosAchados(itens: ItemDoAviso[], iniciadaEm: string): { assunto: string; html: string; texto: string } {
  const crit = itens.filter((i) => i.motivo === 'novo' && i.gravidade === 'critica').length;
  const alta = itens.filter((i) => i.motivo === 'novo' && i.gravidade === 'alta').length;
  const voltou = itens.filter((i) => i.motivo === 'voltou').length;
  const partes: string[] = [];
  if (crit) partes.push(`${crit} ${plural(crit, 'achado crítico novo', 'achados críticos novos')}`);
  if (alta) partes.push(`${alta} ${plural(alta, 'achado de gravidade alta novo', 'achados de gravidade alta novos')}`);
  if (voltou) partes.push(`${voltou} ${plural(voltou, 'achado que voltou', 'achados que voltaram')}`);
  const assunto = `Vigia de código: ${juntar(partes) || 'achados novos'}`;
  const arquivoCurto = (a: string) => a.split('/').pop() || a;
  const linhaDe = (i: ItemDoAviso) =>
    `${ROTULO_DA_GRAVIDADE[i.gravidade] ?? i.gravidade} · ${i.motivo === 'voltou' ? 'Voltou' : 'Novo'} — ${i.titulo} — ${arquivoCurto(i.arquivo)}${i.motivo === 'voltou' && i.corrigidoEm ? ` (estava corrigido desde ${dataHora(i.corrigidoEm).slice(0, 5)})` : ''}`;
  const abre = `A volta de ${dataHora(iniciadaEm)} trouxe:`;
  const pe = 'A prova, o cenário e a correção sugerida estão no console. Por segurança, não vão por e-mail.';
  const rodape = 'Você recebe este e-mail porque é da Diretoria no console da distribuição. Sai um e-mail por volta, só quando há achado novo crítico ou alto, ou um corrigido que voltou. Achados de gravidade média e baixa e as suspeitas ficam só no console.';
  const link = enderecoDoConsole();
  const html =
    `<p>${escaparHtml(abre)}</p><ul>${itens.map((i) => `<li>${escaparHtml(linhaDe(i))}</li>`).join('')}</ul>` +
    `<p>${escaparHtml(pe)}</p><p><a href="${escaparHtml(link)}">Abrir o Vigia de código no console</a></p><p style="color:#5b6b78;font-size:12px">${escaparHtml(rodape)}</p>`;
  const texto = `${abre}\n${itens.map((i) => `• ${linhaDe(i)}`).join('\n')}\n\n${pe}\n\nAbrir o Vigia de código no console: ${link}\n\n${rodape}`;
  return { assunto, html, texto };
}
