import { randomInt } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { SQL, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { horaNoFuso } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { sqlEAVezDesteGestor } from '../../common/passou-mal';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { AtendimentoService } from './atendimento.service';
import { DisputaIfoodService } from './disputa-ifood.service';
import { Pedido99Service } from './pedido-99.service';
import {
  AJUSTE_GESTOR_WA_PADRAO,
  AjusteGestorWa,
  CODIGO_VALE_MIN,
  CasoDoAviso,
  JANELA_HORAS,
  MODELO_DO_GESTOR,
  NIVEIS_DO_GESTOR_WA,
  finalDoNumero,
  linkDoCaso,
  linkParaLigar,
  novoCodigo,
  resumoDoModelo,
  textoDeQuemPegou,
  textoDoAviso,
} from './gestor-whatsapp';
import {
  CasoDaDecisao,
  Rascunho,
  aplicarEscolha,
  brl,
  escolhaPeloTitulo,
  escolhaPossivel,
  idDoBotao,
  lerIdDoBotao,
  lerLimite,
  lerRascunho,
  lerVotoDaEnquete,
  nomeNaEnquete,
  passoAtual,
  podeAceitar,
  textoDoFeito,
  valorDoAceite,
} from './gestor-whatsapp-decisao';
import { EVENTO_RESPOSTA_DO_GESTOR, RespostaDoGestor } from './gestor-whatsapp-entrada';
import { SQL_DO_CASO_QUE_ESPERA, SQL_DO_TIPO_DO_AVISO, sqlOCasoPedeUmGestor, sqlOGestorRecebeOCaso } from './gestor-whatsapp-regua';
import { aVozFala, sqlAVozFala, type OndeAVozFala, type SaidaPelaVoz, type TipoDoAvisoDaCentral, type VozDoGestor } from './gestor-whatsapp-voz';

/* eslint-disable @typescript-eslint/no-explicit-any */

// GERENTE NO WHATSAPP (item 5 do checkpoint da Central, mig 375; protótipo `mockups/regem-central-atendimento.html`,
// versão 4, parte 5a): o que pede uma decisão (disputa do iFood, cancelamento e reembolso da 99, cancelamento do
// cardápio) e o caso que ninguém pegou chegam ao WhatsApp de cada gestor ligado, pelo WhatsApp principal da loja, com o
// link do caso. Os botões para decidir ali mesmo, o limite de valor e a confirmação são a parte 5b.
//  • LIGAR: o gestor pede o código aqui; o número que manda "REGEM 123456" à loja fica ligado a ele
//    (`gestor-whatsapp-entrada.ts`). Cada um liga o próprio — o número não vem do cadastro.
//  • A ROTINA (só na nuvem, de 15 em 15 s, e na hora do aviso de caso novo): escolhe, numa consulta, os pares (caso,
//    gestor) que ainda não têm aviso e GRAVA o aviso antes de mandar (id pela chave de negócio — V42): duas réplicas não
//    mandam em dobro. Quem recebe: gestor ligado, sem PARAR AVISOS, ativo, gerente ou presidente NA HORA (V75 — a mesma
//    régua da senha: excluído, bloqueado ou rebaixado não recebe), empresa e loja vivas; gerente só o da loja dele (ou
//    sem loja), presidente de todas.
//  • A VIA: na API oficial, texto dentro da janela de 24 h (a última mensagem dele) e o modelo "Atendimento" fora dela;
//    na Evolution, texto. Falha passageira tenta de novo, até 3 vezes, enquanto o caso vale.
//  • PELO MISTER (PV2c): a empresa que ligou estes avisos em Mister › Avisos e relatórios recebe pelo número dele, e quem não pode ouvir o Mister
//    segue recebendo por aqui. A marca é uma só (`gestor-whatsapp-voz.ts`), e a régua também (`gestor-whatsapp-regua.ts`).

/** Até quantos avisos novos por volta (todas as lojas juntas); o resto fica para a próxima. */
const AVISOS_POR_VOLTA = 40;
const TENTATIVAS = 3;

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const niveis = sql.join(NIVEIS_DO_GESTOR_WA.map((n) => sql`${n}`), sql`, `);
const semColuna = (e: any) => e?.code === '42703' || e?.code === '42P01'; // banco sem a 375
/** O total do pedido do caso, em centavos (o valor do aceite de um cancelamento). */
const DO_PEDIDO = sql`(select round(pe.total * 100)::int from pedido_externo pe where pe.id = ch.pedido_id and pe.tenant_id = ch.tenant_id)`;
/** O nível de agora de quem recebe o aviso `a`. */
const NIVEL_DA_PESSOA = sql`(select coalesce(p9.nivel, f9.categoria::text) from colaborador c9 left join funcao f9 on f9.id = c9.funcao_id
                  left join perfil_acesso p9 on p9.id = c9.perfil_acesso_id where c9.id = a.colaborador_id and c9.tenant_id = a.tenant_id)`;
/** A via do WhatsApp principal da empresa (uma linha de cardápio só — a da empresa antes da de uma loja). */
const PROVEDOR = sql`(select cc.provedor from cardapio_config cc where cc.tenant_id = a.tenant_id order by cc.unidade_id nulls first limit 1)`;

/** O ajuste da loja deixa este aviso sair pelo número dela? (`rc`, com o tipo do aviso em `tipo`) */
const aLojaAvisa = (tipo: SQL) =>
  sql`coalesce(rc.gestor_wa_ligado and case ${tipo} when 'decisao' then rc.gestor_wa_decisoes else rc.gestor_wa_ninguem_pegou end, false)`;
/** Um caso para o Mister mostrar: `encerrado` é a frase para quem ainda ia responder (quem respondeu, ou o prazo que acabou). */
export type CasoParaAVoz = {
  tenantId: string;
  unidadeId: string | null;
  /** O nome da loja (ou da empresa, no caso sem loja). */
  loja: string;
  caso: CasoDaDecisao;
  tipo: TipoDoAvisoDaCentral;
  limite: number | null;
  encerrado: string | null;
};
/** Como terminou uma decisão confirmada. */
export type DesfechoDaDecisao =
  | { como: 'feito'; texto: string }
  | { como: 'acima_do_limite' }
  | { como: 'outra_vez' }
  | { como: 'conflito'; motivo: string }
  | { como: 'falhou'; motivo: string };

export type PessoaDoWhatsapp = {
  id: string;
  nome: string;
  nivel: string;
  loja: string | null;
  voce: boolean;
  ligado: boolean;
  final: string | null;
  desde: string | null;
  pausado: boolean;
};

@Injectable()
export class GestorWhatsappService {
  private readonly logger = new Logger('GestorWhatsapp');
  private rodando = false;
  private readonly agoraPorEmpresa = new Set<string>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly cloud: WhatsappCloudService,
    private readonly evolution: WhatsappService,
    @Optional() private readonly auditoria?: AuditoriaService,
    // A decisão pelo WhatsApp (parte 5b) vai pelos MESMOS serviços da tela (V43).
    @Optional() private readonly disputa?: DisputaIfoodService,
    @Optional() private readonly pedido99?: Pedido99Service,
    @Optional() private readonly atendimento?: AtendimentoService,
  ) {}

  private voz: VozDoGestor | null = null;
  /** O Mister se apresenta aqui quando o servidor sobe. */
  registrarVoz(voz: VozDoGestor): void {
    this.voz = voz;
  }
  private async ondeAVozFala(soEmpresas?: string[]): Promise<OndeAVozFala[]> {
    return (await this.voz?.ondeFala(soEmpresas).catch(() => [])) ?? [];
  }

  // ---------------------------------------------------------------- ajustes

  /** O ajuste da empresa (sem linha, ou banco sem a 375: o padrão — desligado). */
  async ajuste(tenantId: string): Promise<AjusteGestorWa> {
    try {
      const [r] = linhas(
        await this.db.execute(sql`
          select gestor_wa_ligado as ligado, gestor_wa_decisoes as decisoes, gestor_wa_ninguem_pegou as "ninguemPegou",
                 gestor_wa_limite_centavos as limite
            from robo_config where tenant_id = ${tenantId}::uuid`),
      );
      return r
        ? { ligado: r.ligado === true, decisoes: r.decisoes !== false, ninguemPegou: r.ninguemPegou !== false, limiteCentavos: lerLimite(r.limite, true) }
        : { ...AJUSTE_GESTOR_WA_PADRAO };
    } catch (e: any) {
      if (semColuna(e)) return { ...AJUSTE_GESTOR_WA_PADRAO };
      throw e;
    }
  }

  /** O grupo inteiro da tela: o ajuste, a via da loja, o modelo da Meta e quem recebe. */
  async grupo(user: AuthUser) {
    const [ajuste, via, pessoas] = await Promise.all([this.ajuste(user.tenantId), this.viaDaLoja(user.tenantId), this.pessoas(user)]);
    return { ...ajuste, via: via.provedor, numeroDaLoja: !!via.numero, modelo: via.provedor === 'cloud' ? await this.situacaoDoModelo(user.tenantId) : null, pessoas };
  }

  /** Grava SÓ as colunas dele (V82), cada mudança na auditoria. Ligado na API oficial: pede o modelo à Meta. */
  async salvar(user: AuthUser, parcial: Partial<AjusteGestorWa>): Promise<void> {
    const antes = await this.ajuste(user.tenantId);
    const depois = { ...antes, ...parcial };
    const mudou = (Object.keys(parcial) as (keyof AjusteGestorWa)[]).filter((k) => antes[k] !== depois[k]);
    if (!mudou.length) return;
    await this.db.execute(sql`
      insert into robo_config (tenant_id, gestor_wa_ligado, gestor_wa_decisoes, gestor_wa_ninguem_pegou, gestor_wa_limite_centavos,
                               atualizado_por)
      values (${user.tenantId}::uuid, ${depois.ligado}, ${depois.decisoes}, ${depois.ninguemPegou}, ${depois.limiteCentavos}::int,
              ${user.colaboradorId}::uuid)
      on conflict (tenant_id) do update
         set gestor_wa_ligado = excluded.gestor_wa_ligado, gestor_wa_decisoes = excluded.gestor_wa_decisoes,
             gestor_wa_ninguem_pegou = excluded.gestor_wa_ninguem_pegou,
             gestor_wa_limite_centavos = excluded.gestor_wa_limite_centavos, atualizado_por = excluded.atualizado_por,
             atualizado_em = now()`);
    for (const k of mudou)
      await this.auditoria?.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'config',
        acao: 'gestor_whatsapp_ajuste',
        entidadeTipo: 'robo_config',
        entidadeId: user.tenantId,
        detalhe: { ajuste: k, de: antes[k], para: depois[k] },
      });
    if (depois.ligado && !antes.ligado) await this.pedirModelo(user.tenantId);
  }

  /** O WhatsApp principal da loja: a via (API oficial ou QR) e o número para o link de ligar. */
  private async viaDaLoja(tenantId: string): Promise<{ provedor: 'cloud' | 'evolution' | null; numero: string | null }> {
    const [c] = linhas(
      await this.db.execute(sql`
        select provedor, wa_cloud_phone_id as "phoneId", wa_cloud_numero as "numeroCloud",
               evolution_instancia as instancia, evolution_numero as "numeroEvolution"
          from cardapio_config where tenant_id = ${tenantId}::uuid order by unidade_id nulls first limit 1`),
    );
    if (!c) return { provedor: null, numero: null };
    if (c.provedor === 'cloud') return { provedor: c.phoneId ? 'cloud' : null, numero: c.phoneId ? String(c.numeroCloud ?? '') || null : null };
    return { provedor: c.instancia ? 'evolution' : null, numero: c.instancia ? String(c.numeroEvolution ?? '') || null : null };
  }

  private async situacaoDoModelo(tenantId: string): Promise<string | null> {
    try {
      const [m] = linhas(
        await this.db.execute(sql`
          select status from whatsapp_template where tenant_id = ${tenantId}::uuid and nome = ${MODELO_DO_GESTOR} and idioma = 'pt_BR' limit 1`),
      );
      return m ? String(m.status) : null;
    } catch (e: any) {
      if (semColuna(e)) return null;
      throw e;
    }
  }

  /** Pede à Meta o modelo "Atendimento" (só API oficial; o que já foi pedido não é reenviado). Nunca derruba o salvar. */
  private async pedirModelo(tenantId: string): Promise<void> {
    try {
      if ((await this.viaDaLoja(tenantId)).provedor !== 'cloud') return;
      await this.cloud.garantirModeloRelacionamento(tenantId, MODELO_DO_GESTOR);
    } catch (e: any) {
      this.logger.warn(`modelo "${MODELO_DO_GESTOR}" não pedido à Meta (loja ${tenantId}): ${e?.message ?? e}`);
    }
  }

  /** Gerentes e presidente da empresa (ativos), com o WhatsApp de cada um — só o final do número. */
  private async pessoas(user: AuthUser): Promise<PessoaDoWhatsapp[]> {
    try {
      const r = linhas(
        await this.db.execute(sql`
          select c.id, c.nome, coalesce(p.nivel, f.categoria::text) as nivel, u.nome as loja,
                 g.telefone, g.ligado_em as "ligadoEm", g.pausado_em as "pausadoEm"
            from colaborador c
            left join funcao f on f.id = c.funcao_id
            left join perfil_acesso p on p.id = c.perfil_acesso_id
            left join unidade u on u.id = c.unidade_id
            left join gestor_whatsapp g on g.tenant_id = c.tenant_id and g.colaborador_id = c.id
           where c.tenant_id = ${user.tenantId}::uuid and c.deleted_at is null and c.status = 'ativo'
             and coalesce(p.nivel, f.categoria::text) in (${niveis})
           order by (c.id = ${user.colaboradorId}::uuid) desc, coalesce(p.nivel, f.categoria::text) = 'presidente' desc, c.nome
           limit 200`),
      );
      return r.map((x) => {
        const ligado = !!x.ligadoEm && !!x.telefone;
        return {
          id: x.id,
          nome: x.nome,
          nivel: x.nivel,
          loja: x.loja ?? null,
          voce: x.id === user.colaboradorId,
          ligado,
          final: ligado ? finalDoNumero(x.telefone) : null,
          desde: ligado ? new Date(x.ligadoEm).toISOString() : null,
          pausado: ligado && !!x.pausadoEm,
        };
      });
    } catch (e: any) {
      if (semColuna(e)) return [];
      throw e;
    }
  }

  // ---------------------------------------------------------------- ligar e desligar

  /**
   * O código para o gestor ligar o PRÓPRIO WhatsApp (vale 10 min, uma vez). Só quem é gerente ou presidente agora; a
   * loja precisa do WhatsApp conectado (é para ele que o gestor manda a mensagem).
   */
  async ligar(user: AuthUser): Promise<{ codigo: string; link: string; expiraEm: string; numeroDaLoja: string }> {
    const [eu] = linhas(
      await this.db.execute(sql`
        select c.id from colaborador c
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
         where c.id = ${user.colaboradorId}::uuid and c.tenant_id = ${user.tenantId}::uuid and c.deleted_at is null
           and c.status = 'ativo' and coalesce(p.nivel, f.categoria::text) in (${niveis})`),
    );
    if (!eu) throw new ForbiddenException('Só gerente e presidente ligam o WhatsApp para os avisos do atendimento.');
    const via = await this.viaDaLoja(user.tenantId);
    if (!via.provedor || !via.numero)
      throw new BadRequestException('O WhatsApp da loja não está conectado. Conecte em Delivery › WhatsApp e tente de novo.');
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const codigo = novoCodigo();
      try {
        const [r] = linhas(
          await this.db.execute(sql`
            insert into gestor_whatsapp (tenant_id, colaborador_id, codigo, codigo_expira_em)
            values (${user.tenantId}::uuid, ${user.colaboradorId}::uuid, ${codigo}, now() + make_interval(mins => ${CODIGO_VALE_MIN}))
            on conflict (tenant_id, colaborador_id) do update
               set codigo = excluded.codigo, codigo_expira_em = excluded.codigo_expira_em, atualizado_em = now()
            returning codigo_expira_em as "expiraEm"`),
        );
        await this.auditoria?.registrar({
          tenantId: user.tenantId,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'config',
          acao: 'gestor_whatsapp_codigo',
          entidadeTipo: 'gestor_whatsapp',
          entidadeId: user.colaboradorId,
          detalhe: {},
        });
        return { codigo, link: linkParaLigar(via.numero, codigo), expiraEm: new Date(r.expiraEm).toISOString(), numeroDaLoja: via.numero };
      } catch (e: any) {
        if (e?.code !== '23505') throw e; // o mesmo código aberto noutra pessoa: sorteia outro
      }
    }
    throw new BadRequestException('Não deu para gerar o código agora. Tente de novo.');
  }

  /** Desliga o WhatsApp de alguém (o próprio ou de outro gestor): para na hora, e o que esperava o toque não vale mais. */
  async desligar(user: AuthUser, colaboradorId: string): Promise<void> {
    const [g] = linhas(
      await this.db.execute(sql`
        update gestor_whatsapp
           set telefone = null, ligado_em = null, pausado_em = null, codigo = null, codigo_expira_em = null, atualizado_em = now()
         where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid
           and (telefone is not null or codigo is not null)
        returning id`),
    );
    if (!g) throw new NotFoundException('Este WhatsApp já não estava ligado.');
    await this.db.execute(sql`
      update aviso_gestor_whatsapp set situacao = 'expirado', atualizado_em = now()
       where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid
         and situacao in ('enviando', 'modelo', 'falhou')`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: 'gestor_whatsapp_desligado',
      entidadeTipo: 'gestor_whatsapp',
      entidadeId: colaboradorId,
      detalhe: { proprio: colaboradorId === user.colaboradorId },
    });
  }

  // ---------------------------------------------------------------- a rotina

  @Interval(15_000)
  async tick() {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.enviarPendentes();
      // TR-13 (mig 538): de reserva — o caso pego entre um evento e outro também ganha a linha.
      await this.avisarQuemPegou();
    } catch (e: any) {
      if (!semColuna(e)) this.logger.warn(`avisos ao gestor no WhatsApp: ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Caso novo, ou o que acabou de escalar: manda na hora, sem esperar a volta (nunca rejeita — V3). */
  @OnEvent('atendimento.novo')
  aoCasoNovo(p: { tenantId?: string }) {
    this.agora(p?.tenantId);
  }

  @OnEvent('atendimento.mudou')
  aoCasoMudar(p: { tenantId?: string; motivo?: string }) {
    if (p?.motivo === 'escalou') this.agora(p.tenantId);
    // TR-13: alguém ficou com o caso (pegou, recebeu pelo "Passar" ou marcou "Aguardando") — a linha a quem foi avisado, na hora.
    else if (p?.tenantId && !ehServidorLocal() && (p.motivo === 'pegou' || p.motivo === 'passou' || p.motivo === 'aguardando'))
      void this.avisarQuemPegou([p.tenantId]);
  }

  private agora(tenantId?: string) {
    if (!tenantId || ehServidorLocal() || this.agoraPorEmpresa.has(tenantId)) return;
    this.agoraPorEmpresa.add(tenantId);
    void this.enviarPendentes([tenantId])
      .catch((e: any) => {
        if (!semColuna(e)) this.logger.warn(`aviso ao gestor na hora (loja ${tenantId}): ${e?.message ?? e}`);
      })
      .finally(() => this.agoraPorEmpresa.delete(tenantId));
  }

  /**
   * Grava e manda os avisos que faltam. `soEmpresas`: só estas (o aviso na hora, e o teste — no CI as specs dividem o
   * banco). Devolve quantos saíram (texto ou modelo).
   */
  async enviarPendentes(soEmpresas?: string[], limite: number = AVISOS_POR_VOLTA): Promise<number> {
    const empresas = soEmpresas?.length ? sql`and ch.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    // PV2c: onde o Mister leva estes avisos. Em nenhum lugar, a consulta é a de sempre, só com quem ligou o número da loja.
    const onde = await this.ondeAVozFala(soEmpresas);
    const categoria = sql`coalesce(p.nivel, f.categoria::text)`;
    const doMister = (nivel: SQL) => sqlAVozFala(onde, sql`ch.tenant_id`, sql`t.tipo`, nivel);
    const ajuste = onde.length ? sql`left join robo_config rc on rc.tenant_id = ch.tenant_id` : sql`join robo_config rc on rc.tenant_id = ch.tenant_id and rc.gestor_wa_ligado`;
    const quem = onde.length
      ? sql`join lateral (
              -- Cada pessoa uma vez, com o número da loja (se vale ali) e o do Mister. Quem pausou o Mister também entra: o aviso dela fica guardado.
              select x.colaborador_id, max(x.da_loja) as da_loja, max(x.do_mister) as do_mister, coalesce(max(x.da_loja), max(x.do_mister)) as telefone
                from (select g0.colaborador_id, g0.telefone as da_loja, null::text as do_mister from gestor_whatsapp g0
                       where g0.tenant_id = ch.tenant_id and g0.ligado_em is not null and g0.telefone is not null and g0.pausado_em is null and ${aLojaAvisa(sql`t.tipo`)}
                      union all
                      select v0.colaborador_id, null::text, v0.telefone from mister_vinculo v0
                       where v0.tenant_id = ch.tenant_id and v0.ligado_em is not null and v0.telefone is not null) x
               group by x.colaborador_id) g on true`
      : sql`join gestor_whatsapp g on g.tenant_id = ch.tenant_id and g.ligado_em is not null and g.telefone is not null
                                  and g.pausado_em is null`;
    // Os pares (caso, gestor) que valem AGORA e ainda não têm aviso — as condições dentro da seleção (V84: o limite só
    // pega quem vale). Gravar antes de mandar: a réplica que gravou é a que manda.
    const novos = linhas(
      await this.db.execute(sql`
        with alvo as (
          select ch.id as chamado_id, ch.tenant_id, ch.unidade_id, g.colaborador_id, g.telefone, t.tipo, t.nivel
            from atendimento_chamado ch
            ${ajuste}
            join empresa emp on emp.id = ch.tenant_id and emp.deleted_at is null
            ${SQL_DO_TIPO_DO_AVISO}
            ${quem}
            join colaborador c on c.id = g.colaborador_id and c.deleted_at is null and c.status = 'ativo'
            left join funcao f on f.id = c.funcao_id
            left join perfil_acesso p on p.id = c.perfil_acesso_id
           where ${sqlOCasoPedeUmGestor({
             // Com o Mister no caminho, o ajuste da loja já foi conferido em `g.da_loja`.
             decisoes: onde.length ? sql`true` : sql`rc.gestor_wa_decisoes`,
             semDono: onde.length ? sql`true` : sql`rc.gestor_wa_ninguem_pegou`,
             vez: sqlEAVezDesteGestor(categoria, onde.length ? { aLojaAvisa: aLojaAvisa(sql`t.tipo`), oMisterAvisa: doMister } : undefined),
           })}
             and ${sqlOGestorRecebeOCaso(categoria)}
             ${onde.length ? sql`and (coalesce(rc.gestor_wa_ligado, false) or ch.tenant_id in (${sql.join([...new Set(onde.map((o) => o.tenantId))].map((t) => sql`${t}::uuid`), sql`, `)}))
             and (g.da_loja is not null or ${doMister(categoria)})` : sql``}
             and not exists (select 1 from aviso_gestor_whatsapp a
                              where a.chamado_id = ch.id and a.colaborador_id = g.colaborador_id and a.tipo = t.tipo
                                and a.nivel is not distinct from t.nivel)
             ${empresas}
           order by ch.prazo_em nulls last, ch.criado_em
           limit ${limite}
        )
        insert into aviso_gestor_whatsapp (id, tenant_id, unidade_id, chamado_id, colaborador_id, telefone, tipo, nivel)
        select md5(chamado_id::text || ':' || colaborador_id::text || ':' || tipo || coalesce(':' || nivel::text, ''))::uuid,
               tenant_id, unidade_id, chamado_id, colaborador_id, telefone, tipo, nivel
          from alvo
        on conflict (id) do nothing
        returning id`),
    );
    // As falhas passageiras (e o "enviando" de uma réplica que caiu no meio): de novo, até 3 vezes, enquanto valem.
    const deNovo = linhas(
      await this.db.execute(sql`
        update aviso_gestor_whatsapp a set situacao = 'enviando', tentativas = a.tentativas + 1, atualizado_em = now()
         where a.id in (
           select a2.id from aviso_gestor_whatsapp a2
            where a2.tentativas < ${TENTATIVAS}
              and ((a2.situacao = 'falhou' and a2.atualizado_em < now() - interval '1 minute')
                or (a2.situacao = 'enviando' and a2.atualizado_em < now() - interval '2 minutes'))
              ${soEmpresas?.length ? sql`and a2.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``}
            order by a2.atualizado_em
            limit ${limite})
           and a.situacao in ('falhou', 'enviando')
        returning a.id`),
    );
    const ids = [...novos, ...deNovo].map((r) => r.id);
    if (!ids.length) return 0;
    let saiu = 0;
    for (const aviso of await this.paraMandar(ids, onde.length > 0)) if (await this.mandar(aviso, onde)) saiu++;
    return saiu;
  }

  /**
   * TR-13 da triagem (mig 538): quando alguém PEGA um caso de que o gestor foi avisado ("ninguém pegou", enviado ou em modelo),
   * uma linha no mesmo canal — "Bruno pegou o caso de Joana às 20:17. Não precisa fazer nada." — para o gerente não ligar à
   * toa. Vai só a quem recebeu o aviso daquele caso, ainda ligado e sem PARAR AVISOS, e nunca a quem pegou. MARCA antes de
   * mandar (`pegou_avisado_em`, gravação condicional — a réplica que marcou é a que manda; uma linha só por aviso). Fora da
   * janela de 24 h da API oficial só sai modelo: a marca fica e a linha não vai (o gestor vê no Regem). Informativa: a falha
   * fica no log, sem nova tentativa. Devolve quantas saíram. Nunca rejeita.
   */
  async avisarQuemPegou(soEmpresas?: string[], limite: number = AVISOS_POR_VOLTA): Promise<number> {
    try {
      const empresas = soEmpresas?.length ? sql`and a2.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
      const marcados = linhas(
        await this.db.execute(sql`
          update aviso_gestor_whatsapp a set pegou_avisado_em = now(), atualizado_em = now()
           where a.id in (
             select a2.id from aviso_gestor_whatsapp a2
               join atendimento_chamado c2 on c2.id = a2.chamado_id and c2.tenant_id = a2.tenant_id
              where a2.tipo = 'ninguem_pegou' and a2.pegou_avisado_em is null and a2.situacao in ('enviado', 'modelo')
                and c2.responsavel_id is not null and c2.pego_em is not null
                and a2.enviado_em > now() - make_interval(hours => 12)
                ${empresas}
              order by a2.enviado_em
              limit ${limite})
             and a.pegou_avisado_em is null
          returning a.id`),
      );
      if (!marcados.length) return 0;
      const onde = await this.ondeAVozFala(soEmpresas);
      const ids = marcados.map((m) => sql`${m.id}::uuid`);
      const prontos = linhas(
        await this.db.execute(sql`
          select a.id, a.tenant_id as "tenantId", a.unidade_id as "unidadeId", a.telefone, a.tipo, a.chamado_id as "chamadoId", a.colaborador_id as "colaboradorId",
                 ch.cliente, ch.pego_em as "pegoEm", (a.colaborador_id is distinct from ch.responsavel_id) as "foiOutro",
                 ${NIVEL_DA_PESSOA} as "nivelDaPessoa",
                 (select r.nome from colaborador r where r.id = ch.responsavel_id and r.tenant_id = ch.tenant_id) as quem,
                 (g.telefone = a.telefone and g.pausado_em is null and g.ligado_em is not null
                   and a.colaborador_id <> ch.responsavel_id and coalesce(rc.gestor_wa_ligado, false)) as vale,
                 (g.ultima_entrada_em > now() - make_interval(mins => ${Math.round(JANELA_HORAS * 60)})
                   or exists (select 1 from whatsapp_mensagem wm
                               where wm.tenant_id = a.tenant_id and wm.telefone = a.telefone and wm.direcao = 'entrada'
                                 and wm.criado_em > now() - make_interval(mins => ${Math.round(JANELA_HORAS * 60)}))) as "naJanela",
                 ${PROVEDOR} as provedor
            from aviso_gestor_whatsapp a
            join atendimento_chamado ch on ch.id = a.chamado_id and ch.tenant_id = a.tenant_id
            left join gestor_whatsapp g on g.tenant_id = a.tenant_id and g.colaborador_id = a.colaborador_id
            left join robo_config rc on rc.tenant_id = a.tenant_id
           where a.id in (${sql.join(ids, sql`, `)})`),
      );
      let saiu = 0;
      // O gestor avisado em mais de um nível do mesmo caso (o caso subiu) recebe UMA linha.
      const vistos = new Set<string>();
      for (const p of prontos) {
        const par = `${p.chamadoId}:${p.colaboradorId}`;
        if (vistos.has(par)) continue;
        vistos.add(par);
        const texto = textoDeQuemPegou(p.quem ?? null, p.cliente ?? null, p.pegoEm);
        // PV2c: quem soube pelo Mister fica sabendo por ele.
        if (p.foiOutro === true && aVozFala(onde, { tenantId: p.tenantId, tipo: p.tipo, nivel: p.nivelDaPessoa })) {
          const pelo = await this.pelaVoz((v) => v.pegou({ tenantId: p.tenantId, unidadeId: p.unidadeId ?? null, colaboradorId: p.colaboradorId, chamadoId: p.chamadoId, texto }));
          if (pelo === 'saiu') saiu++;
          if (pelo !== 'nao_pode') continue;
        }
        if (p.vale !== true || (p.provedor === 'cloud' && p.naJanela !== true)) continue;
        try {
          await this.enviarTexto(p.tenantId, p.provedor, p.telefone, texto);
          saiu++;
        } catch (e: any) {
          this.logger.warn(`"pegou o caso" ao gestor (aviso ${p.id}) não saiu: ${String(e?.message ?? e).slice(0, 200)}`);
        }
      }
      return saiu;
    } catch (e: any) {
      if (!semColuna(e)) this.logger.warn(`"pegou o caso" aos gestores: ${e?.message ?? e}`);
      return 0;
    }
  }

  /** O que o Mister fez deste aviso. Sem resposta, ou com erro, é "não pode": sai pelo número da loja. */
  private async pelaVoz(fazer: (v: VozDoGestor) => Promise<SaidaPelaVoz>): Promise<SaidaPelaVoz> {
    if (!this.voz) return 'nao_pode';
    try {
      return await fazer(this.voz);
    } catch (e: any) {
      this.logger.warn(`o aviso ao gestor pelo Mister não foi tratado: ${e?.code ?? e?.name ?? 'erro'}`);
      return 'nao_pode';
    }
  }

  /**
   * O aviso com o caso, o gestor e a via — e se ainda vale (o caso pode ter mudado entre gravar e mandar): `casoVale` é do caso; `lojaVale`, do
   * número da loja para esta pessoa. `comVoz`: a pessoa pode ter entrado só pelo Mister, e aí o ajuste da loja também se confere.
   */
  private async paraMandar(ids: string[], comVoz = false): Promise<any[]> {
    return linhas(
      await this.db.execute(sql`
        select a.id, a.tenant_id as "tenantId", a.unidade_id as "unidadeId", a.colaborador_id as "colaboradorId", a.telefone, a.tipo as "tipoDoAviso", a.nivel,
               ${NIVEL_DA_PESSOA} as "nivelDaPessoa",
               ch.id as "chamadoId", ch.tipo, ch.canal, ch.cliente, ch.pedido_numero as "pedidoNumero", ch.mensagem,
               ch.prazo_em as "prazoEm", ch.criado_em as "criadoEm", ch.detalhe,
               ch.sinais, ch.nivel_ia_motivo as "nivelIaMotivo",
               (ch.status = 'aberto' and ch.decisao is null and (ch.prazo_em is null or ch.prazo_em > now())
                 and (a.tipo <> 'ninguem_pegou' or ch.responsavel_id is null)) as "casoVale",
               (g.telefone = a.telefone and g.pausado_em is null ${comVoz ? sql`and g.ligado_em is not null and ${aLojaAvisa(sql`a.tipo`)}` : sql``}) as "lojaVale",
               (g.ultima_entrada_em > now() - make_interval(mins => ${Math.round(JANELA_HORAS * 60)})
                 or exists (select 1 from whatsapp_mensagem wm
                             where wm.tenant_id = a.tenant_id and wm.telefone = a.telefone and wm.direcao = 'entrada'
                               and wm.criado_em > now() - make_interval(mins => ${Math.round(JANELA_HORAS * 60)}))) as "naJanela",
               ${PROVEDOR} as provedor, a.codigo, a.escolha,
               ${DO_PEDIDO} as "totalCentavos",
               rc.gestor_wa_limite_centavos as limite, (rc.tenant_id is not null) as "temAjuste"
          from aviso_gestor_whatsapp a
          join atendimento_chamado ch on ch.id = a.chamado_id
          left join gestor_whatsapp g on g.tenant_id = a.tenant_id and g.colaborador_id = a.colaborador_id
          left join robo_config rc on rc.tenant_id = a.tenant_id
         where a.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}) and a.situacao = 'enviando'`),
    );
  }

  /** Manda UM aviso, pelo Mister ou pela via da loja, e grava como ficou. `true` = saiu. Nunca lança. */
  private async mandar(a: any, onde: readonly OndeAVozFala[] = []): Promise<boolean> {
    const caso: CasoDoAviso = { ...a, id: a.chamadoId };
    try {
      const peloMister = a.casoVale === true && aVozFala(onde, { tenantId: a.tenantId, tipo: a.tipoDoAviso, nivel: a.nivelDaPessoa });
      if (peloMister) {
        const pelo = await this.pelaVoz((v) =>
          v.avisar({
            marca: a.id,
            tenantId: a.tenantId,
            unidadeId: a.unidadeId ?? null,
            colaboradorId: a.colaboradorId,
            tipo: a.tipoDoAviso,
            caso: { ...this.casoDe(a), nivel: a.nivel ?? null },
            limite: lerLimite(a.limite, a.temAjuste === true),
          }),
        );
        if (pelo !== 'nao_pode') {
          // Guardado: a pessoa pediu ao Mister para não ser chamada agora, e o caso está em Mister › Para você.
          await this.marcar(a.id, pelo === 'saiu' ? 'enviado' : 'expirado', pelo === 'saiu' ? null : 'guardado pelo Mister');
          return pelo === 'saiu';
        }
        if (a.lojaVale !== true) throw new Error('o Mister não conseguiu falar com esta pessoa, e ela não tem o número da loja ligado');
      }
      if (a.casoVale !== true || a.lojaVale !== true) {
        await this.marcar(a.id, 'expirado', null);
        return false;
      }
      let situacao: 'enviado' | 'modelo' = 'enviado';
      if (a.provedor === 'cloud' && a.naJanela !== true) {
        // Fora da janela de 24 h: o modelo "Atendimento"; o toque em "Ver por aqui" manda o texto e os botões.
        await this.cloud.enviarInterno(a.tenantId, a.telefone, { modelo: MODELO_DO_GESTOR, variaveis: [resumoDoModelo(caso, a.tipoDoAviso)] });
        situacao = 'modelo';
      } else if (a.tipoDoAviso === 'decisao') {
        await this.mandarDecisao(a, true);
      } else {
        await this.enviarTexto(a.tenantId, a.provedor, a.telefone, textoDoAviso(caso, a.tipoDoAviso));
      }
      await this.marcar(a.id, situacao, null);
      return true;
    } catch (e: any) {
      const motivo = String(e?.message ?? e).slice(0, 300);
      // Falha passageira (sem resposta, Meta fora): aviso no log, e a rotina tenta de novo (até 3 vezes).
      this.logger.warn(`aviso ${a.id} ao gestor (loja ${a.tenantId}) não saiu: ${motivo}`);
      await this.marcar(a.id, 'falhou', motivo).catch(() => undefined);
      return false;
    }
  }

  private async marcar(id: string, situacao: string, erro: string | null) {
    await this.db.execute(sql`
      update aviso_gestor_whatsapp
         set situacao = ${situacao}::text, erro = ${erro}::text,
             enviado_em = case when ${situacao}::text in ('enviado', 'modelo') then now() else enviado_em end,
             atualizado_em = now()
       where id = ${id}::uuid and situacao = 'enviando'`);
  }

  // ---------------------------------------------------------------- a decisão pelo WhatsApp (parte 5b)

  /** Texto livre ao gestor pela via da loja (sem entrar na caixa de conversas). */
  private async enviarTexto(tenantId: string, provedor: string | null, telefone: string, texto: string) {
    if (provedor === 'cloud') await this.cloud.enviarInterno(tenantId, telefone, { texto });
    else await this.evolution.enviar(tenantId, telefone, texto);
  }

  private casoDe(a: any): CasoDaDecisao {
    return {
      id: a.chamadoId,
      tipo: a.tipo,
      canal: a.canal,
      cliente: a.cliente,
      pedidoNumero: a.pedidoNumero,
      mensagem: a.mensagem,
      prazoEm: a.prazoEm,
      criadoEm: a.criadoEm,
      detalhe: a.detalhe,
      totalCentavos: a.totalCentavos == null ? null : Number(a.totalCentavos),
      // a triagem (mig 538): o "Ver por aqui" do aviso por nível manda o mesmo texto do aviso
      nivel: a.nivelDoAviso ?? null,
      sinais: a.sinais ?? null,
      nivelIaMotivo: a.nivelIaMotivo ?? null,
    };
  }

  /** O número curto do caso na enquete (4 dígitos, sem repetir entre as decisões abertas deste número). */
  private async darCodigo(avisoId: string, tenantId: string, telefone: string): Promise<string> {
    for (let i = 0; i < 8; i++) {
      const c = String(randomInt(1000, 10000));
      const [r] = linhas(
        await this.db.execute(sql`
          update aviso_gestor_whatsapp set codigo = ${c}
           where id = ${avisoId}::uuid and codigo is null
             and not exists (select 1 from aviso_gestor_whatsapp o
                              where o.tenant_id = ${tenantId}::uuid and o.telefone = ${telefone} and o.codigo = ${c}
                                and o.situacao in ('enviando', 'enviado', 'modelo') and o.id <> ${avisoId}::uuid)
          returning codigo`),
      );
      if (r) return String(r.codigo);
      const [ja] = linhas(await this.db.execute(sql`select codigo from aviso_gestor_whatsapp where id = ${avisoId}::uuid`));
      if (ja?.codigo) return String(ja.codigo);
    }
    throw new Error('sem número livre para a enquete');
  }

  /**
   * A decisão no passo em que está: na API oficial, o texto com os botões (ou a lista dos motivos); na conexão por QR, o
   * texto e a enquete com o número do caso em cada opção. `comAviso` = a primeira vez (com o texto do caso). Sem nada a
   * decidir por aqui (nem aceitar nem recusar), vai só o texto com o link.
   */
  private async mandarDecisao(a: any, comAviso: boolean): Promise<void> {
    const caso = this.casoDe(a);
    const limite = lerLimite(a.limite, a.temAjuste === true);
    const passo = passoAtual(caso, lerRascunho(a.escolha), limite);
    const texto = comAviso ? textoDoAviso(caso, 'decisao', new Date(), !!passo) : null;
    if (!passo) {
      if (texto) await this.enviarTexto(a.tenantId, a.provedor, a.telefone, texto);
      return;
    }
    if (a.provedor === 'cloud') {
      const corpo = [texto, passo.aviso, passo.pergunta].filter(Boolean).join('\n\n');
      const opcoes = passo.opcoes.map((o) => ({ id: idDoBotao(a.id, passo.passo, o.valor), titulo: o.titulo }));
      await this.cloud.enviarOpcoes(a.tenantId, a.telefone, corpo, opcoes, passo.passo === 'motivo' ? 'Ver os motivos' : 'Ver as opções', true);
      return;
    }
    const codigo = a.codigo ?? (await this.darCodigo(a.id, a.tenantId, a.telefone));
    a.codigo = codigo;
    const antes = [texto, passo.aviso].filter(Boolean).join('\n\n');
    if (antes) await this.evolution.enviar(a.tenantId, a.telefone, antes);
    await this.evolution.enviarEnquete(a.tenantId, a.telefone, passo.pergunta, passo.opcoes.map((o) => nomeNaEnquete(o.titulo, codigo)));
  }

  /**
   * Os avisos com o caso, o gestor e a régua de "pode decidir AGORA" (V75: ativo, nível, o número ainda ligado a ele, a
   * loja dele, empresa e loja vivas) e o ajuste (ligado, decisões ligadas, o limite).
   */
  private async carregarAvisos(onde: SQL, depois: SQL = sql``): Promise<any[]> {
    // A pessoa, a empresa e a loja, com o perfil de agora: vale para as duas vozes. O que é do número da loja se soma em `acessoVale`.
    const pessoaVale = sql`(c.deleted_at is null and c.status = 'ativo' and coalesce(p.nivel, f.categoria::text) in (${niveis})
                 and (coalesce(p.nivel, f.categoria::text) = 'presidente' or c.unidade_id is null or ch.unidade_id is null
                      or c.unidade_id = ch.unidade_id)
                 and emp.deleted_at is null
                 and (ch.unidade_id is null or exists (select 1 from unidade u where u.id = ch.unidade_id
                                                         and u.tenant_id = ch.tenant_id and u.deleted_at is null)))`;
    return linhas(
      await this.db.execute(sql`
        select a.id, a.tenant_id as "tenantId", a.telefone, a.tipo as "tipoDoAviso", a.situacao, a.codigo, a.escolha,
               a.decisao as "decisaoDoAviso", a.colaborador_id as "colaboradorId",
               a.nivel as "nivelDoAviso", ch.sinais, ch.nivel_ia_motivo as "nivelIaMotivo",
               ch.id as "chamadoId", ch.tipo, ch.canal, ch.cliente, ch.pedido_numero as "pedidoNumero", ch.mensagem,
               ch.prazo_em as "prazoEm", ch.criado_em as "criadoEm", ch.detalhe, ch.status as "statusDoCaso",
               ch.decisao as "decisaoDoCaso", ch.resolvido_em as "resolvidoEm", ch.responsavel_id as "responsavelId",
               (select r.nome from colaborador r where r.id = ch.resolvido_por_id) as "resolvidoPor",
               ${DO_PEDIDO} as "totalCentavos",
               c.nome, coalesce(p.nivel, f.categoria::text) as nivel,
               ${pessoaVale} as "pessoaVale",
               (${pessoaVale} and g.ligado_em is not null and g.telefone = a.telefone and coalesce(rc.gestor_wa_ligado, false)) as "acessoVale",
               coalesce(rc.gestor_wa_decisoes, true) as "decisoesLigadas",
               rc.gestor_wa_limite_centavos as limite, (rc.tenant_id is not null) as "temAjuste",
               ${PROVEDOR} as provedor
          from aviso_gestor_whatsapp a
          join atendimento_chamado ch on ch.id = a.chamado_id
          join colaborador c on c.id = a.colaborador_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          left join gestor_whatsapp g on g.tenant_id = a.tenant_id and g.colaborador_id = a.colaborador_id
          left join robo_config rc on rc.tenant_id = a.tenant_id
          join empresa emp on emp.id = a.tenant_id
         where ${onde}
         ${depois}`),
    );
  }

  /** O caso já não espera esta resposta? A frase para o gestor (quem respondeu e quando), ou `null`. */
  private jaEncerrado(a: any): string | null {
    if (a.statusDoCaso !== 'aberto' || a.decisaoDoCaso) {
      const quando = a.resolvidoEm ? ` às ${horaNoFuso(new Date(a.resolvidoEm))}` : '';
      const via = a.detalhe?.resposta?.via === 'whatsapp' ? 'pelo WhatsApp' : 'no Regem';
      const verbo: Record<string, string> = { aceito: 'aceitou', recusado: 'recusou', proposta: 'fez uma proposta' };
      if (a.resolvidoPor)
        return `${a.resolvidoPor} já respondeu${quando}, ${via}: ${verbo[String(a.decisaoDoCaso)] ?? 'resolveu o caso'}. Nada foi enviado de novo.`;
      return `Este caso já foi encerrado${quando}. Nada foi enviado.`;
    }
    if (a.prazoEm && new Date(a.prazoEm).getTime() <= Date.now())
      return `O prazo acabou às ${horaNoFuso(new Date(a.prazoEm))}: a plataforma já decidiu sozinha. Nada foi enviado.`;
    return null;
  }

  private async expirar(id: string) {
    await this.db.execute(sql`
      update aviso_gestor_whatsapp set situacao = 'expirado', atualizado_em = now()
       where id = ${id}::uuid and situacao in ('enviando', 'enviado', 'modelo', 'falhou')`);
  }

  /** Grava o passo escolhido — com condição: o mesmo botão tocado duas vezes (ou em duas réplicas) grava uma vez. */
  private async gravarEscolha(id: string, antes: string | null, depois: Rascunho): Promise<boolean> {
    const [r] = linhas(
      await this.db.execute(sql`
        update aviso_gestor_whatsapp set escolha = ${JSON.stringify(depois)}::text, escolha_em = now(), atualizado_em = now()
         where id = ${id}::uuid and decisao is null and situacao = 'enviado' and escolha is not distinct from ${antes ?? null}::text
        returning id`),
    );
    return !!r;
  }

  /** O "Ver por aqui" e o toque numa decisão — vindos da entrada do WhatsApp (nunca rejeita: V3). */
  @OnEvent(EVENTO_RESPOSTA_DO_GESTOR)
  aoResponder(p: RespostaDoGestor) {
    void this.responder(p).catch((e: any) => this.logger.warn(`resposta do gestor (loja ${p?.tenantId}) não tratada: ${e?.message ?? e}`));
  }

  async responder(p: RespostaDoGestor): Promise<void> {
    const provedor = (await this.viaDaLoja(p.tenantId)).provedor;
    const dizer = (t: string) => this.enviarTexto(p.tenantId, provedor, p.telefone, t);
    if (p.tipo === 'ver') return this.verPorAqui(p, dizer);

    const botao = lerIdDoBotao(p.opcaoId);
    const voto = botao ? null : lerVotoDaEnquete(p.texto);
    if (!botao && !voto) return;
    // O aviso é o do botão — e só vale do MESMO número para onde saiu.
    const [a] = botao
      ? await this.carregarAvisos(sql`a.id = ${botao.avisoId}::uuid and a.tenant_id = ${p.tenantId}::uuid and a.telefone = ${p.telefone} and a.tipo = 'decisao'`)
      : await this.carregarAvisos(
          sql`a.tenant_id = ${p.tenantId}::uuid and a.telefone = ${p.telefone} and a.codigo = ${voto!.codigo} and a.tipo = 'decisao'`,
          sql`order by a.criado_em desc limit 1`,
        );
    if (!a) return dizer('Não achei a decisão deste botão. Abra o caso no Regem.');
    const link = linkDoCaso(a.chamadoId);
    if (a.acessoVale !== true || a.decisoesLigadas !== true)
      return dizer(`Este WhatsApp não decide mais por aqui: o acesso ou o ajuste mudou. Abra o caso no Regem: ${link}`);
    const encerrado = this.jaEncerrado(a);
    if (encerrado) {
      await this.expirar(a.id);
      return dizer(encerrado);
    }
    if (a.decisaoDoAviso === 'enviando') return dizer('Já estou enviando a sua resposta. Um instante.');
    if (a.situacao !== 'enviado') return dizer(`Esta decisão não vale mais por aqui. Abra o caso no Regem: ${link}`);

    const caso = this.casoDe(a);
    const limite = lerLimite(a.limite, a.temAjuste === true);
    const r = lerRascunho(a.escolha);
    const esc = botao ? { passo: botao.passo, valor: botao.valor } : escolhaPeloTitulo(caso, r, limite, voto!.titulo);
    const res = esc ? aplicarEscolha(caso, r, limite, esc.passo, esc.valor) : null;
    if (!res) {
      // Botão de uma mensagem anterior (ou o limite mudou): manda o passo de agora.
      await dizer('Esse botão é de uma mensagem anterior. Use o da mensagem abaixo.');
      return this.mandarDecisao(a, false);
    }
    if (res.tipo === 'confirmar') return this.executar(a, caso, r, limite, dizer);
    const novo: Rascunho = res.tipo === 'voltar' ? {} : res.rascunho;
    if (!(await this.gravarEscolha(a.id, a.escolha ?? null, novo))) return; // o mesmo toque já foi gravado
    a.escolha = JSON.stringify(novo);
    return this.mandarDecisao(a, false);
  }

  /** O "Confirmar" tocado no número da loja: executa e diz como ficou. */
  private async executar(a: any, caso: CasoDaDecisao, r: Rascunho, limite: number | null, dizer: (t: string) => Promise<void>) {
    const link = linkDoCaso(a.chamadoId);
    const d = await this.decidir(a, caso, r, limite, null);
    if (d.como === 'outra_vez') return;
    if (d.como === 'acima_do_limite') {
      await this.gravarEscolha(a.id, a.escolha ?? null, {});
      return dizer(`Acima do seu limite pelo WhatsApp: para aceitar, abra no Regem e confirme com a sua senha: ${link}`);
    }
    if (d.como === 'conflito') return dizer(`${d.motivo} Nada foi enviado de novo.`);
    if (d.como === 'falhou') return dizer(`Não deu: ${d.motivo} Toque em Confirmar de novo ou responda pelo Regem: ${link}`);
    return dizer(`✅ Feito: ${d.texto}`);
  }

  /**
   * Confirmado: executa pelo MESMO serviço da tela (V43), com quem decidiu já conferido — no lugar da senha. Uma vez só:
   * a vez é gravada antes (dois toques ou duas réplicas não mandam em dobro); falhou, a vez volta e o gestor pode tocar
   * de novo. O limite é conferido de novo aqui, com o valor de agora (V74). `pelo`: 'mister' quando a decisão veio dele, com o PIN.
   */
  private async decidir(a: any, caso: CasoDaDecisao, r: Rascunho, limite: number | null, pelo: 'mister' | null): Promise<DesfechoDaDecisao> {
    const valor = valorDoAceite(caso);
    if (r.acao === 'aceitar' && !podeAceitar(valor, limite)) return { como: 'acima_do_limite' };
    const [vez] = linhas(
      await this.db.execute(sql`
        update aviso_gestor_whatsapp set decisao = 'enviando', atualizado_em = now()
         where id = ${a.id}::uuid and decisao is null and situacao = 'enviado' and escolha is not distinct from ${a.escolha ?? null}::text
        returning id`),
    );
    if (!vez) return { como: 'outra_vez' };
    const quem = { id: a.colaboradorId as string, nome: a.nome as string, nivel: a.nivel as string };
    try {
      if (caso.tipo === 'disputa') {
        if (!this.disputa) throw new Error('a resposta ao iFood não está disponível neste servidor');
        await this.disputa.responderComo(a.tenantId, a.chamadoId, { acao: r.acao, motivo: r.motivo }, quem);
      } else if (caso.tipo === 'cancelamento_99' || caso.tipo === 'reembolso_99') {
        if (!this.pedido99) throw new Error('a resposta à 99 não está disponível neste servidor');
        const motivo = caso.tipo === 'cancelamento_99' ? { motivo: r.motivo } : { motivoId: r.motivo };
        await this.pedido99.responderComo(a.tenantId, a.chamadoId, { aceita: r.acao === 'aceitar', ...motivo }, quem);
      } else {
        if (!this.atendimento) throw new Error('o cancelamento não está disponível neste servidor');
        await this.atendimento.decidirCancelamento(
          { tenantId: a.tenantId, colaboradorId: quem.id, categoria: quem.nivel } as AuthUser,
          a.chamadoId,
          { aceita: r.acao === 'aceitar', reaproveitado: r.reaproveitado !== false },
          null,
          { id: quem.id, nome: quem.nome },
        );
      }
    } catch (e: any) {
      const motivo = String(e?.message ?? e).slice(0, 300);
      await this.db.execute(sql`
        update aviso_gestor_whatsapp set decisao = null, erro = ${motivo}::text, atualizado_em = now()
         where id = ${a.id}::uuid and decisao = 'enviando'`);
      this.logger.warn(`decisão pelo WhatsApp (aviso ${a.id}, loja ${a.tenantId}) não saiu: ${motivo}`);
      if (e instanceof ConflictException) {
        await this.expirar(a.id);
        return { como: 'conflito', motivo: e.message };
      }
      // Ao Mister, só a recusa escrita para gente: o erro do banco ou da rede fica no log.
      return { como: 'falhou', motivo: pelo && !(e instanceof HttpException) ? 'não tive a confirmação de que a resposta saiu.' : motivo };
    }
    await this.db.execute(sql`
      update aviso_gestor_whatsapp
         set situacao = 'respondido', decisao = ${r.acao === 'aceitar' ? 'aceito' : 'recusado'}::text, respondido_em = now(),
             erro = null, atualizado_em = now()
       where id = ${a.id}::uuid`);
    // Os outros gestores que receberam o mesmo caso: o botão deles fica sabendo quem respondeu (pelo caso encerrado).
    await this.db.execute(sql`
      update aviso_gestor_whatsapp set situacao = 'expirado', atualizado_em = now()
       where chamado_id = ${a.chamadoId}::uuid and id <> ${a.id}::uuid and situacao in ('enviando', 'enviado', 'modelo', 'falhou')`);
    await this.auditoria?.registrar({
      tenantId: a.tenantId,
      atorId: quem.id,
      atorPerfil: quem.nivel,
      tipo: 'atendimento',
      acao: 'decidiu_pelo_whatsapp',
      entidadeTipo: 'atendimento_chamado',
      entidadeId: a.chamadoId,
      origem: 'whatsapp',
      detalhe: {
        aviso: a.id,
        tipo: caso.tipo,
        acao: r.acao,
        motivo: r.motivo ?? null,
        reaproveitado: r.reaproveitado ?? null,
        valorCentavos: valor,
        limiteCentavos: limite,
        final: finalDoNumero(a.telefone),
        ...(pelo ? { pelo } : {}),
      },
    });
    return { como: 'feito', texto: `${textoDoFeito(caso, r, valor)}. No histórico do caso: ${a.nome}, pelo WhatsApp, ${horaNoFuso(new Date())}.` };
  }

  // ---------------------------------------------------------------- a decisão pelo Mister (PV2c)

  /** O caso como está agora, para quem o Mister vai mostrar ou perguntar: a decisão, o limite da loja e, se já acabou, a frase do porquê. */
  async casoParaAVoz(p: { tenantId: string; chamadoId: string }): Promise<CasoParaAVoz | null> {
    const [caso] = await this.lerCasos(sql`ch.id = ${p.chamadoId}::uuid and ch.tenant_id = ${p.tenantId}::uuid`);
    return caso ?? null;
  }

  /**
   * Os casos que pedem um gestor AGORA nas empresas em que o Mister leva este aviso, pela mesma régua da rotina daqui. `comAviso`: os casos de que
   * o Mister já falou e que ainda esperam. Eles continuam na lista depois que passa a hora de avisar alguém novo.
   */
  async casosQuePedemGestor(p: { onde: { tenantId: string; tipo: TipoDoAvisoDaCentral }[]; comAviso: { tenantId: string; chamadoId: string }[] }): Promise<CasoParaAVoz[]> {
    if (!p.onde.length) return [];
    const pares = sql.join(p.onde.map((o) => sql`(${o.tenantId}::uuid, ${o.tipo}::text)`), sql`, `);
    const jaAvisados = p.comAviso.length
      ? sql`or ((ch.tenant_id, ch.id) in (${sql.join(p.comAviso.map((c) => sql`(${c.tenantId}::uuid, ${c.chamadoId}::uuid)`), sql`, `)}) and ${SQL_DO_CASO_QUE_ESPERA})`
      : sql``;
    return this.lerCasos(sql`ch.status = 'aberto' and (ch.tenant_id, t.tipo) in (${pares})
      and ((${sqlOCasoPedeUmGestor({ decisoes: sql`true`, semDono: sql`true` })}) ${jaAvisados})`);
  }

  private async lerCasos(quais: SQL): Promise<CasoParaAVoz[]> {
    const lidos = linhas(
      await this.db.execute(sql`
        select ch.id as "chamadoId", ch.tenant_id::text as "tenantId", coalesce(un.nome, emp.nome) as loja, ch.unidade_id::text as "unidadeId", ch.tipo, ch.canal, ch.cliente, ch.pedido_numero as "pedidoNumero", ch.mensagem,
               ch.prazo_em as "prazoEm", ch.criado_em as "criadoEm", ch.detalhe, ch.status as "statusDoCaso", ch.decisao as "decisaoDoCaso",
               ch.resolvido_em as "resolvidoEm", ch.responsavel_id as "responsavelId", t.tipo as "tipoDoAviso", t.nivel as "nivelDoAviso", ch.sinais, ch.nivel_ia_motivo as "nivelIaMotivo",
               ch.pego_em as "pegoEm", (select r.nome from colaborador r where r.id = ch.responsavel_id and r.tenant_id = ch.tenant_id) as "pegouNome",
               (select r.nome from colaborador r where r.id = ch.resolvido_por_id) as "resolvidoPor",
               ${DO_PEDIDO} as "totalCentavos", rc.gestor_wa_limite_centavos as limite, (rc.tenant_id is not null) as "temAjuste"
          from atendimento_chamado ch
          join empresa emp on emp.id = ch.tenant_id and emp.deleted_at is null
          left join unidade un on un.id = ch.unidade_id and un.tenant_id = ch.tenant_id
          ${SQL_DO_TIPO_DO_AVISO}
          left join robo_config rc on rc.tenant_id = ch.tenant_id
         where ${quais}
         order by ch.prazo_em nulls last, ch.criado_em, ch.id`),
    );
    return lidos.map((a) => {
      const pegou = a.tipoDoAviso === 'ninguem_pegou' && a.responsavelId ? textoDeQuemPegou(a.pegouNome ?? null, a.cliente ?? null, a.pegoEm ?? new Date()) : null;
      return {
        tenantId: a.tenantId,
        unidadeId: a.unidadeId ?? null,
        loja: String(a.loja ?? ''),
        caso: this.casoDe(a),
        tipo: a.tipoDoAviso,
        limite: lerLimite(a.limite, a.temAjuste === true),
        encerrado: this.jaEncerrado(a) ?? pegou,
      };
    });
  }

  /**
   * A decisão confirmada com o PIN no Mister, pelo mesmo núcleo do número da loja. Quem chama já conferiu a pessoa e o ajuste do Mister; aqui se
   * confere de novo o caso, a pessoa, a escolha e o valor que a mensagem mostrou.
   */
  async decidirPelaVoz(p: { tenantId: string; chamadoId: string; colaboradorId: string; telefone: string; rascunho: Rascunho; valorVisto: number | null }): Promise<DesfechoDaDecisao> {
    const chave = `${p.chamadoId}:${p.colaboradorId}:decisao`;
    // A marca desta pessoa neste caso (a mesma do aviso), pronta para receber a escolha. A que já foi respondida, ou está sendo enviada, não volta.
    await this.db.execute(sql`
      insert into aviso_gestor_whatsapp (id, tenant_id, unidade_id, chamado_id, colaborador_id, telefone, tipo, situacao, enviado_em)
      select md5(${chave})::uuid, ch.tenant_id, ch.unidade_id, ch.id, ${p.colaboradorId}::uuid, ${p.telefone}, 'decisao', 'enviado', now()
        from atendimento_chamado ch where ch.id = ${p.chamadoId}::uuid and ch.tenant_id = ${p.tenantId}::uuid
      on conflict (id) do nothing`);
    const [a] = await this.carregarAvisos(sql`a.id = md5(${chave})::uuid and a.tenant_id = ${p.tenantId}::uuid`);
    if (!a) return { como: 'falhou', motivo: 'não achei este caso.' };
    if (a.pessoaVale !== true) return { como: 'conflito', motivo: 'O seu acesso a este caso mudou.' };
    const encerrado = this.jaEncerrado(a);
    if (encerrado) {
      await this.expirar(a.id);
      return { como: 'conflito', motivo: encerrado };
    }
    const caso = this.casoDe(a);
    const limite = lerLimite(a.limite, a.temAjuste === true);
    // A escolha inteira ainda é possível neste caso (o motivo na lista, os insumos), e o valor é o que a pessoa leu.
    if (!escolhaPossivel(caso, p.rascunho, limite)) {
      if (p.rascunho.acao === 'aceitar' && !podeAceitar(valorDoAceite(caso), limite)) return { como: 'acima_do_limite' };
      return { como: 'conflito', motivo: 'As respostas possíveis deste caso mudaram depois da mensagem.' };
    }
    const valor = valorDoAceite(caso);
    if (p.rascunho.acao === 'aceitar' && valor !== p.valorVisto)
      return { como: 'conflito', motivo: `O valor mudou depois da mensagem: era ${p.valorVisto === null ? 'desconhecido' : brl(p.valorVisto)} e agora é ${valor === null ? 'desconhecido' : brl(valor)}.` };
    const escolha = JSON.stringify(p.rascunho);
    const [vez] = linhas(
      await this.db.execute(sql`
        update aviso_gestor_whatsapp set situacao = 'enviado', escolha = ${escolha}::text, escolha_em = now(), atualizado_em = now()
         where id = ${a.id}::uuid and decisao is null and situacao <> 'respondido' returning id`),
    );
    if (!vez) return { como: 'outra_vez' };
    // A marca pode ter o número da loja: na trilha vai o de onde a pessoa respondeu.
    return this.decidir({ ...a, escolha, telefone: p.telefone }, caso, p.rascunho, limite, 'mister');
  }

  /** "Ver por aqui" (o botão do modelo): manda o texto — e os botões da decisão — do que ainda vale; o resto expira. */
  private async verPorAqui(p: RespostaDoGestor, dizer: (t: string) => Promise<void>) {
    const pendentes = await this.carregarAvisos(
      sql`a.tenant_id = ${p.tenantId}::uuid and a.colaborador_id = ${p.colaboradorId}::uuid and a.telefone = ${p.telefone} and a.situacao = 'modelo'`,
      sql`order by ch.prazo_em nulls last, ch.criado_em limit 10`,
    );
    const vale = (a: any) =>
      a.acessoVale === true &&
      !this.jaEncerrado(a) &&
      (a.tipoDoAviso !== 'ninguem_pegou' || !a.responsavelId) &&
      (a.tipoDoAviso !== 'decisao' || a.decisoesLigadas === true);
    for (const a of pendentes.filter((x) => !vale(x))) await this.expirar(a.id);
    const validos = pendentes.filter(vale);
    if (!validos.length) {
      await dizer('Nada esperando por você agora: o caso já foi respondido ou pegou alguém. O que chegar de novo aparece aqui.');
      return;
    }
    for (const a of validos) {
      // A vez de mandar (o "Ver por aqui" tocado duas vezes manda uma).
      const [vez] = linhas(
        await this.db.execute(sql`
          update aviso_gestor_whatsapp set situacao = 'enviado', enviado_em = now(), atualizado_em = now()
           where id = ${a.id}::uuid and situacao = 'modelo' returning id`),
      );
      if (!vez) continue;
      if (a.tipoDoAviso === 'decisao') await this.mandarDecisao({ ...a, situacao: 'enviado' }, true);
      else await dizer(textoDoAviso(this.casoDe(a), 'ninguem_pegou'));
    }
  }
}
