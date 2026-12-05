import { ehServidorLocal } from '../../common/modo';
import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { campanha, campanhaEnvio, cardapioConfig, cliente, cupom } from '../../db/schema';
import { registrarEvento, registrarSaida } from '../../common/consentimento-marketing';
import { chaveTelefone, sqlChaveTelefone, sqlDigitosTelefone, sqlPodeTerAChave } from '../../common/telefone-chave';
import { AJUSTES_PADRAO } from '../relacionamento/relacionamento';
import { saiuDoMarketing, sqlRecebeMarketing } from '../../common/marketing-quem-recebe';
import {
  conferirEnvioHabitual,
  conferirSegmentoDoPerfil,
  sqlAceiteClicado,
  sqlSegmentoDoPerfil,
  sqlTemAceiteClicado,
} from '../../common/segmentos-do-perfil';
import {
  agoraDaOperacao,
  limitesDoEnvio,
  sqlJuntasDoAlvo,
  sqlPicoDaLoja,
  sqlProximoNaHoraHabitual,
} from '../perfil-cliente/hora-habitual';
import { sqlNoGrupoDeControle } from '../../common/grupo-de-controle';
import { semanaDe, sqlAniversarioEntre } from '../../common/aniversario';
import { hojeISO, somarDias } from '../../common/data';
import {
  dentroDaJanelaDaCampanha,
  lerDiasDeRecuperacao,
  lerDuracaoDoCupom,
  lerHorarioDaCampanha,
  validadeDoCupom,
} from './regras-da-campanha';
import { inicioDoPeriodo } from '../../common/fuso-sql';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { WhatsappNumeroService } from '../whatsapp/whatsapp-numero.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { ClubeService } from '../clube/clube.service';
import { ClubeSurpresaService } from '../clube/clube-surpresa.service';
import { conferirCupomDoGestor } from '../cardapio/regras-do-cupom';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Base pública p/ o link rastreado do clique (redireciona pro link real da campanha).
const PUB = (process.env.PUBLIC_API_BASE || 'https://api.dmsregem.com/api/v1').replace(/\/+$/, '');

// Campanhas de WhatsApp por segmento (épico 2 provedores). USO INTERNO do lojista,
// sempre por tenant. Envio pelo NÚMERO DE MARKETING (ou principal), resolvido pelo
// modelo novo (whatsapp_numero), PAUSADO (anti-ban), respeitando opt-out + lista de
// exclusão + agendamento (dias/horários/tetos). Worker resiliente (retoma pendentes).
@Injectable()
export class CampanhaService {
  private readonly logger = new Logger('Campanha');
  private rodando = false;
  /** Campanhas por volta do `worker` (o teste diminui para provar o rodízio). */
  loteDoWorker = 20;
  /** O rodízio do `worker`: a última campanha vista — a volta seguinte continua dali; a página curta recomeça. */
  private workerDepoisDe = '00000000-0000-0000-0000-000000000000';
  /** O relógio da hora habitual (o teste fixa o "agora"). */
  relogio: () => Date = () => new Date();
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly whatsapp: WhatsappService,
    private readonly numeros: WhatsappNumeroService,
    private readonly cloud: WhatsappCloudService,
    // O Clube (A1d, mig 477): o prêmio surpresa na campanha. O módulo do Clube é global e só da nuvem — opcional aqui.
    @Optional() private readonly clube?: ClubeService,
    @Optional() private readonly surpresa?: ClubeSurpresaService,
  ) {}

  /** O segmento "pelo perfil" (F7 parte 1): recusa fora das regras (nuvem, papel, módulo) antes de qualquer consulta. */
  conferirSegmentoDoPerfil(user: { tenantId: string; categoria?: string | null }, segmento: unknown) {
    return conferirSegmentoDoPerfil(this.db, user, segmento);
  }

  /** "Na hora habitual de cada cliente" (F7 parte 4b): as mesmas regras do perfil. Devolve se a campanha vai na hora habitual. */
  conferirEnvioHabitual(user: { tenantId: string; categoria?: string | null }, valor: unknown): Promise<boolean> {
    return conferirEnvioHabitual(this.db, user, valor);
  }

  // Fragmento SQL do segmento (mesma lógica do CRM; alias da tabela = `c`).
  // `recuperacaoDias` permite recência customizada ("não pede há N dias").
  private segFrag(segmento?: string, recuperacaoDias?: number) {
    // "Pelo perfil" (F7 parte 1, D4/D15): o segmento do perfil E o aceite de marketing CLICADO pelo cliente (a caixa que já
    // vinha marcada no checkout não conta). Papel, módulo e nuvem já conferidos na prévia e no criar.
    const doPerfil = sqlSegmentoDoPerfil(segmento);
    if (doPerfil) return sql`${doPerfil} ${sqlAceiteClicado()}`;
    // PROMO-R1-18: a Recuperação SEM os dias (−1, 0, vazio) não vira "todos" — `lerDiasDeRecuperacao` recusa na entrada; aqui
    // é a última guarda (nunca o filtro vazio).
    if (segmento === 'recuperacao') {
      if (!Number.isInteger(recuperacaoDias) || Number(recuperacaoDias) < 1)
        throw new BadRequestException('Recuperação de clientes: informe os dias sem pedir como um número inteiro, a partir de 1.');
      return sql`and c.ultimo_pedido_em < now() - make_interval(days => ${recuperacaoDias}::int)`;
    }
    // Aniversariantes (Onda 3, mig 357): a MESMA regra do presente automático e do cupom "só aniversariantes" — a data
    // valendo (informada 30 dias ou mais antes do aniversário), na semana (domingo a sábado) ou no mês de hoje.
    if (segmento === 'aniversario_semana') {
      const { inicio, fim } = semanaDe(hojeISO());
      return sqlAniversarioEntre(inicio, fim);
    }
    if (segmento === 'aniversario_mes') {
      const hoje = hojeISO();
      const inicio = `${hoje.slice(0, 8)}01`;
      return sqlAniversarioEntre(inicio, somarDias(somarDias(inicio, 31).slice(0, 8) + '01', -1));
    }
    const m: Record<string, any> = {
      mes: sql`and c.ultimo_pedido_em >= ${inicioDoPeriodo('month')}`,
      '30d': sql`and c.ultimo_pedido_em >= now() - interval '30 days'`,
      sem_30: sql`and c.ultimo_pedido_em < now() - interval '30 days'`,
      sem_60: sql`and c.ultimo_pedido_em < now() - interval '60 days'`,
      campeoes: sql`and (select count(*) from pedido_externo p where p.cliente_id = c.id and p.status <> 'cancelado' and p.criado_em >= now() - interval '30 days') >= 3`,
      // Base importada (mig 271) — ex.: clientes exportados da Anota Aí, por segmento de lá.
      importados: sql`and c.importacao is not null`,
      anotaai_ativo: sql`and c.importacao->>'fonte' = 'anotaai' and c.importacao->>'segmento' = 'ativo'`,
      anotaai_inativo: sql`and c.importacao->>'fonte' = 'anotaai' and c.importacao->>'segmento' = 'inativo'`,
      anotaai_potencial: sql`and c.importacao->>'fonte' = 'anotaai' and c.importacao->>'segmento' = 'potencial'`,
    };
    return m[String(segmento ?? '')] ?? sql``;
  }

  // Filtro de exclusão: sem opt-out de cliente E fora da lista de exclusão por telefone.
  // Compara pela CHAVE do telefone (sem 55, sem formatação e com o nono dígito): o "SAIR" do
  // WhatsApp chega com o 55 e, em muitos celulares, SEM o 9 — comparando só sem o 55, quem pediu
  // para sair continuava recebendo (ERR-134). O marcador `S/N-…` (cliente sem telefone da
  // mig 073) não é número.
  // A regra mora em `common/marketing-quem-recebe.ts` (a mesma das automáticas da Onda 3).
  private excluidos() {
    return sqlRecebeMarketing();
  }

  private automaticasExistem: boolean | null = null;
  /** As automáticas (Onda 3, mig 356) moram só na nuvem; no banco de loja do CI a tabela não existe. */
  private async temAutomaticas(): Promise<boolean> {
    if (this.automaticasExistem === null) {
      const r: any = await this.db.execute(sql`select to_regclass('relacionamento_envio') is not null as ok`);
      this.automaticasExistem = !!(r.rows ?? r)[0]?.ok;
    }
    return this.automaticasExistem;
  }

  /** "Uma oferta a cada N dias": o N das Automáticas (Delivery › Marketing › Automáticas; padrão 7). */
  private async intervaloOfertas(tenantId: string): Promise<number> {
    const r: any = await this.db.execute(sql`select intervalo_ofertas_dias from relacionamento_config where tenant_id = ${tenantId}::uuid`);
    return Number((r.rows ?? r)[0]?.intervalo_ofertas_dias) || AJUSTES_PADRAO.intervaloOfertasDias;
  }

  /**
   * A campanha pula quem recebeu uma oferta AUTOMÁTICA (aniversário, "sentimos sua falta", o cashback quando a Meta o
   * classificou como marketing) nos últimos N dias — o intervalo das Automáticas (decisão do dono 3B, 03/11/2026; antes,
   * só a automática pulava quem recebeu campanha). Devolve a expressão sobre `cliente c` e o N, ou `null` quando ninguém
   * recebeu oferta no intervalo — a consulta fica como antes, sem custo. O filtro barato vem antes da chave (ERR-353).
   */
  private async ofertaAutomaticaRecente(tenantId: string): Promise<{ expr: SQL; dias: number } | null> {
    if (!(await this.temAutomaticas())) return null;
    const dias = await this.intervaloOfertas(tenantId);
    const recentes = sql`from relacionamento_envio e
       where e.tenant_id = ${tenantId}::uuid and e.oferta and e.status = 'enviado'
         and e.enviado_em > now() - make_interval(days => ${dias}::int)`;
    const tem: any = await this.db.execute(sql`select 1 ${recentes} limit 1`);
    if (!(tem.rows ?? tem).length) return null;
    // `coalesce`: telefone sem dígito nenhum (chave nula) não é "recebeu oferta" — fica como antes.
    const expr = sql`coalesce((${sqlPodeTerAChave(sqlDigitosTelefone(sql`c.telefone`), sql`select right(e.chave_telefone, 8) ${recentes}`)}
      and ${sqlChaveTelefone(sql`c.telefone`)} in (select e.chave_telefone ${recentes})), false)`;
    return { expr, dias };
  }

  /** Na hora de mandar (o estado muda entre montar a lista e mandar — LIC-514): recebeu oferta automática no intervalo? */
  private async recebeuOfertaAutomatica(tenantId: string, telefone: string): Promise<boolean> {
    if (!(await this.temAutomaticas())) return false;
    const chave = chaveTelefone(telefone);
    if (!chave) return false;
    const dias = await this.intervaloOfertas(tenantId);
    const r: any = await this.db.execute(sql`
      select 1 from relacionamento_envio e
       where e.tenant_id = ${tenantId}::uuid and e.chave_telefone = ${chave} and e.oferta and e.status = 'enviado'
         and e.enviado_em > now() - make_interval(days => ${dias}::int)
       limit 1`);
    return (r.rows ?? r).length > 0;
  }

  /**
   * O grupo de controle das campanhas ligado (F7 parte 3, mig 465 — Delivery › Marketing › Automáticas › "Para todas")?
   * Lido pelo jsonb da linha: sem a coluna (banco antes da 465) ou sem as automáticas (banco de loja), desligado.
   */
  private async controleLigado(tenantId: string): Promise<boolean> {
    if (!(await this.temAutomaticas())) return false;
    const r: any = await this.db.execute(sql`
      select (to_jsonb(rc) ->> 'grupo_controle') = 'true' as ok from relacionamento_config rc where rc.tenant_id = ${tenantId}::uuid`);
    return !!(r.rows ?? r)[0]?.ok;
  }

  // Público estimado (quem receberia): do segmento, com telefone, exceto excluídos e quem recebeu oferta automática no
  // intervalo — esses voltam à parte (`foraPorOferta`), para a tela dizer quantos ficaram de fora e por quê. Com o grupo de
  // controle ligado, os do controle também (`foraPorControle` — só aparece com ele ligado).
  async previa(
    tenantId: string,
    segmento: string,
    diasDaRecuperacao?: unknown,
    habitual?: { horaInicio?: string | null; horaFim?: string | null } | null,
  ) {
    // PROMO-R1-18: na Recuperação, os dias são um inteiro de 1 em diante — o mesmo critério do criar (400 antes de consultar).
    const recuperacaoDias = lerDiasDeRecuperacao(segmento, diasDaRecuperacao);
    if (habitual) return this.previaNaHoraHabitual(tenantId, segmento, recuperacaoDias, habitual);
    const oferta = await this.ofertaAutomaticaRecente(tenantId);
    const controle = await this.controleLigado(tenantId);
    const r: any = await this.db.execute(sql`
      select count(*) filter (where not x.recente and not x.controle)::int as total,
             count(*) filter (where x.recente and not x.controle)::int as fora,
             count(*) filter (where x.controle)::int as fora_controle
        from (select ${oferta ? oferta.expr : sql`false`} as recente, ${controle ? sqlNoGrupoDeControle() : sql`false`} as controle
                from cliente c
               where c.tenant_id = ${tenantId} ${this.excluidos()} ${this.segFrag(segmento, recuperacaoDias)}) x`);
    const l = (r.rows ?? r)[0] ?? {};
    return {
      total: l.total ?? 0,
      foraPorOferta: l.fora ?? 0,
      intervaloOfertasDias: oferta?.dias ?? null,
      ...(controle ? { foraPorControle: l.fora_controle ?? 0 } : {}),
    };
  }

  /**
   * A prévia "na hora habitual de cada cliente" (F7 parte 4b): o mesmo público com o aceite de marketing CLICADO (a campanha
   * usa o perfil — D4/D15; quem não tem esse aceite volta à parte, `foraPorAceite`) e como os envios se espalham pelas horas
   * num dia como hoje (`porHora`: hora do relógio → quantos), já dentro da janela da campanha (ou 8h–23h).
   */
  private async previaNaHoraHabitual(
    tenantId: string,
    segmento: string,
    recuperacaoDias: number | undefined,
    janela: { horaInicio?: string | null; horaFim?: string | null },
  ) {
    const oferta = await this.ofertaAutomaticaRecente(tenantId);
    const controle = await this.controleLigado(tenantId);
    const { dia } = agoraDaOperacao(this.relogio());
    const r: any = await this.db.execute(sql`${sqlPicoDaLoja(tenantId)},
      x as (
        select ${oferta ? oferta.expr : sql`false`} as recente, ${controle ? sqlNoGrupoDeControle() : sql`false`} as controle,
               ${sqlTemAceiteClicado()} as aceite, alvo.minutos[${dia}::int] as hoje
          from cliente c ${sqlJuntasDoAlvo(limitesDoEnvio(janela.horaInicio, janela.horaFim))}
         where c.tenant_id = ${tenantId} ${this.excluidos()} ${this.segFrag(segmento, recuperacaoDias)}
      )
      select count(*) filter (where aceite and not recente and not controle)::int as total,
             count(*) filter (where aceite and recente and not controle)::int as fora,
             count(*) filter (where aceite and controle)::int as fora_controle,
             count(*) filter (where not aceite)::int as fora_aceite,
             (select coalesce(jsonb_object_agg(z.h, z.n), '{}'::jsonb)
                from (select (hoje / 60) % 24 as h, count(*)::int as n from x
                       where aceite and not recente and not controle group by 1) z) as por_hora
        from x`);
    const l = (r.rows ?? r)[0] ?? {};
    return {
      total: l.total ?? 0,
      foraPorOferta: l.fora ?? 0,
      intervaloOfertasDias: oferta?.dias ?? null,
      ...(controle ? { foraPorControle: l.fora_controle ?? 0 } : {}),
      habitual: { foraPorAceite: l.fora_aceite ?? 0, porHora: (l.por_hora ?? {}) as Record<string, number>, dia },
    };
  }

  async listar(tenantId: string) {
    const r: any = await this.db.execute(sql`
      select id, segmento, tipo, mensagem, link, imagem_ref, intervalo_seg, teto_dia, teto_semana,
             teto_mes, agendada, dias_semana, hora_inicio, hora_fim, inicia_em, termina_em, cupom_codigo,
             total, enviados, falhas, status, criado_em, clube_premio_id,
             (to_jsonb(campanha) ->> 'envio_habitual') = 'true' as envio_habitual
      from campanha where tenant_id = ${tenantId} order by criado_em desc limit 50`);
    const rows = (r.rows ?? r) as any[];
    // `estado` = status amigável para a lista. 'aguardando' = agendada e fora da janela
    // agora (janela/dia/horário) — o worker só dispara quando a janela abre.
    return rows.map((c) => ({
      ...c,
      estado:
        c.status === 'concluida' ? 'concluida'
        : c.status === 'pausada' ? 'pausada'
        : c.status === 'enviando' ? (this.dentroDaJanela(c) ? 'ativa' : 'aguardando')
        : c.status,
    }));
  }

  /**
   * A campanha guardada como o "repetir" do Mister precisa (etapa 8 de 24/11): o que o `criar` recebe e o que decide se ela se
   * repete pela conversa (Clube, hora habitual, agendada, cupom, público). A tabela é só da nuvem: o Mister lê por aqui.
   */
  async paraRepetir(tenantId: string, id: string) {
    const r: any = await this.db.execute(sql`
      select segmento, tipo, mensagem, mensagem_b, link, imagem_ref, intervalo_seg, teto_dia, teto_semana, teto_mes, instancia_tipo,
             template_nome, template_idioma, template_vars, cupom_codigo, clube_premio_id, agendada,
             (to_jsonb(campanha) ->> 'envio_habitual') = 'true' as envio_habitual
        from campanha where id = ${id} and tenant_id = ${tenantId} limit 1`);
    return ((r.rows ?? r)[0] ?? null) as Record<string, any> | null;
  }

  // Pausa/retoma o disparo de uma campanha. Pausada = o worker não a pega (só 'enviando').
  // Não mexe em campanha concluída. Presidente/gerência (RBAC no controller).
  async pausar(tenantId: string, id: string, pausar: boolean) {
    const r: any = await this.db.execute(sql`
      select status from campanha where id = ${id} and tenant_id = ${tenantId} limit 1`);
    const atual = (r.rows ?? r)[0];
    if (!atual) throw new BadRequestException('Campanha não encontrada.');
    if (atual.status === 'concluida') throw new BadRequestException('Campanha já concluída.');
    const novo = pausar ? 'pausada' : 'enviando';
    await this.db.execute(sql`update campanha set status = ${novo}, atualizado_em = now() where id = ${id} and tenant_id = ${tenantId}`);
    return { ok: true, status: novo };
  }

  // Exclui a campanha PERMANENTEMENTE (e os envios). Não desfaz mensagens já enviadas.
  // Permissão no controller (presidente por padrão; gerência se o presidente conceder).
  async excluir(tenantId: string, id: string) {
    const r: any = await this.db.execute(sql`
      select id from campanha where id = ${id} and tenant_id = ${tenantId} limit 1`);
    if (!(r.rows ?? r)[0]) throw new BadRequestException('Campanha não encontrada.');
    await this.db.execute(sql`delete from campanha_envio where campanha_id = ${id} and tenant_id = ${tenantId}`);
    await this.db.execute(sql`delete from campanha where id = ${id} and tenant_id = ${tenantId}`);
    return { ok: true };
  }

  // Métricas/ROI de uma campanha (Fase 5): enviados/falhas + cupons resgatados (se a
  // campanha vinculou cupom) + PEDIDOS ATRIBUÍDOS (quem recebeu e pediu até 7 dias depois
  // do envio) com valor. Atribuição por cliente_id + janela de tempo. Sem migration.
  async metricas(tenantId: string, campId: string) {
    const r: any = await this.db.execute(sql`
      select id, cupom_codigo, criado_em, total, enviados, falhas, status, cliques, mensagem_b
      from campanha where id = ${campId} and tenant_id = ${tenantId} limit 1`);
    const camp = (r.rows ?? r)[0];
    if (!camp) throw new BadRequestException('Campanha não encontrada.');

    let cupomResgates = 0;
    if (camp.cupom_codigo) {
      const cr: any = await this.db.execute(sql`
        select count(*)::int as n from cupom_uso cu
          join cupom c on c.id = cu.cupom_id
         where c.tenant_id = ${tenantId} and upper(c.codigo) = upper(${camp.cupom_codigo})
           and cu.usado_em >= ${camp.criado_em}`);
      cupomResgates = (cr.rows ?? cr)[0]?.n ?? 0;
    }

    // Cada pedido conta UMA vez (o valor também): os pedidos distintos de quem recebeu um envio que SAIU, até 7 dias depois
    // dele. O mesmo critério da quebra por variante abaixo (PROMO-R1-19, V55).
    const pa: any = await this.db.execute(sql`
      select count(*)::int as pedidos, coalesce(sum(x.total), 0)::float as valor
        from (select distinct p.id, p.total
                from campanha_envio e
                join pedido_externo p on p.tenant_id = e.tenant_id and p.cliente_id = e.cliente_id
               where e.campanha_id = ${campId} and e.tenant_id = ${tenantId} and e.status = 'enviado' and e.cliente_id is not null
                 and p.criado_em >= e.enviado_em and p.criado_em <= e.enviado_em + interval '7 days'
                 and p.status <> 'cancelado') x`);
    const row = (pa.rows ?? pa)[0] ?? {};

    // O GRUPO DE CONTROLE (F7 parte 3): a taxa de quem pediu em até 7 dias — quem recebeu (desde o envio de cada um) × o
    // controle (desde o primeiro envio da campanha). A diferença em pontos é o efeito da campanha; com menos de 100 no
    // controle, o número ainda varia muito (a tela avisa).
    const gc: any = await this.db.execute(sql`
      with ref as (
        select coalesce(min(enviado_em), ${camp.criado_em}::timestamptz) as em from campanha_envio
         where campanha_id = ${campId} and status = 'enviado')
      select count(*) filter (where e.status = 'controle')::int as controle_base,
             count(*) filter (where e.status = 'controle' and exists (
               select 1 from pedido_externo p, ref where p.tenant_id = e.tenant_id and p.cliente_id = e.cliente_id
                  and p.status <> 'cancelado' and p.criado_em >= ref.em and p.criado_em <= ref.em + interval '7 days'))::int as controle_pediram,
             count(*) filter (where e.status = 'enviado')::int as recebeu_base,
             count(*) filter (where e.status = 'enviado' and exists (
               select 1 from pedido_externo p where p.tenant_id = e.tenant_id and p.cliente_id = e.cliente_id
                  and p.status <> 'cancelado' and p.criado_em >= e.enviado_em and p.criado_em <= e.enviado_em + interval '7 days'))::int as recebeu_pediram
        from campanha_envio e
       where e.campanha_id = ${campId} and e.cliente_id is not null and e.status in ('controle', 'enviado')`);
    const g = (gc.rows ?? gc)[0] ?? {};
    const taxa = (p: number, b: number) => (b > 0 ? Math.round((1000 * p) / b) / 10 : null);
    const controle =
      Number(g.controle_base) > 0
        ? {
            recebeu: { base: Number(g.recebeu_base), pediram: Number(g.recebeu_pediram), taxa: taxa(Number(g.recebeu_pediram), Number(g.recebeu_base)) },
            controle: { base: Number(g.controle_base), pediram: Number(g.controle_pediram), taxa: taxa(Number(g.controle_pediram), Number(g.controle_base)) },
            pouco: Number(g.controle_base) < 100,
          }
        : null;

    // Se houve teste A/B, quebra enviados/cliques/pedidos por variante.
    // PROMO-R1-19: envios e cliques contam POR ENVIO, antes de juntar os pedidos — a junção direta repetia o envio a cada
    // pedido (1 envio com 2 pedidos aparecia como 2 envios e 2 cliques); e o pedido só conta para envio que SAIU (a
    // tentativa que falhou não leva o pedido de quem nem recebeu). Cliques como o contador da campanha (um por envio).
    let ab: any = null;
    if (camp.mensagem_b) {
      const abr: any = await this.db.execute(sql`
        with envios as (
          select e.variante,
                 count(*) filter (where e.status = 'enviado')::int as enviados,
                 count(*) filter (where e.clicou)::int as cliques
            from campanha_envio e
           where e.campanha_id = ${campId} and e.tenant_id = ${tenantId} and e.variante is not null
           group by e.variante),
        pedidos as (
          select x.variante, count(*)::int as pedidos
            from (select distinct e.variante, p.id
                    from campanha_envio e
                    join pedido_externo p on p.tenant_id = e.tenant_id and p.cliente_id = e.cliente_id
                   where e.campanha_id = ${campId} and e.tenant_id = ${tenantId} and e.variante is not null
                     and e.status = 'enviado' and e.cliente_id is not null
                     and p.status <> 'cancelado'
                     and p.criado_em >= e.enviado_em and p.criado_em <= e.enviado_em + interval '7 days') x
           group by x.variante)
        select en.variante, en.enviados, en.cliques, coalesce(pe.pedidos, 0)::int as pedidos
          from envios en left join pedidos pe on pe.variante = en.variante
         order by en.variante`);
      ab = (abr.rows ?? abr);
    }

    return {
      total: camp.total,
      enviados: camp.enviados,
      falhas: camp.falhas,
      status: camp.status,
      cupomCodigo: camp.cupom_codigo ?? null,
      cupomResgates,
      pedidos: row.pedidos ?? 0,
      valor: row.valor ?? 0,
      cliques: camp.cliques ?? 0,
      ab,
      // O grupo de controle (F7 parte 3): quem recebeu × quem ficou no controle; null sem controle nesta campanha.
      controle,
    };
  }

  // Registra o CLIQUE no link rastreado (uma vez por envio) e devolve o link real p/
  // o redirect público fazer o 302. Best-effort — não quebra o redirect se algo falhar.
  // URL pública do cardápio digital da loja (fallback do botão "Peça agora").
  private async cardapioUrl(tenantId: string): Promise<string | null> {
    const [cfg] = await this.db
      .select({ token: cardapioConfig.token })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    if (!cfg?.token) return null;
    const base = (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/+$/, '');
    return `${base}/c/${cfg.token}`;
  }

  async registrarClique(envioId: string): Promise<string | null> {
    const cur: any = await this.db.execute(sql`
      select e.campanha_id, e.clicou, c.link, c.tenant_id
      from campanha_envio e join campanha c on c.id = e.campanha_id
      where e.id = ${envioId} limit 1`);
    const row = (cur.rows ?? cur)[0];
    if (row) {
      if (!row.clicou) {
        await this.db.execute(sql`update campanha_envio set clicou = true, clicado_em = now() where id = ${envioId}`);
        await this.db.execute(sql`update campanha set cliques = cliques + 1, atualizado_em = now() where id = ${row.campanha_id}`);
      }
      // A campanha com prêmio surpresa (A1d): o clique leva ao link pessoal do prêmio deste destinatário.
      const doPremio = await this.surpresa?.linkDaCampanha(envioId, String(row.tenant_id)).catch(() => null);
      if (doPremio) return doPremio;
      // Link vazio → manda pro cardápio digital da loja (nunca pro site genérico).
      return row.link || (await this.cardapioUrl(row.tenant_id));
    }
    // Não é um envio real (ex.: TESTE) — o id é o TOKEN do cardápio: leva direto ao cardápio.
    const [cfg] = await this.db
      .select({ token: cardapioConfig.token })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.token, envioId));
    if (cfg?.token) {
      const base = (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/+$/, '');
      return `${base}/c/${cfg.token}`;
    }
    return null;
  }

  /** O prêmio surpresa da campanha (A1d): o Clube confere (ligado, da empresa, sem produto grátis). Sem o Clube, recusa. */
  private async premioDaCampanha(tenantId: string, premioId: unknown): Promise<string> {
    if (!this.clube) throw new BadRequestException('O Clube não está disponível agora: crie a campanha sem o prêmio surpresa.');
    return this.clube.conferirPremioDaCampanha(tenantId, premioId);
  }

  // Cria (ou agenda) uma campanha e MATERIALIZA os destinatários numa única query
  // (set-based — nunca loop N), excluindo opt-out + lista de exclusão.
  async criar(
    tenantId: string,
    criadoPor: string | null,
    unidadeId: string | null,
    dto: {
      segmento?: string;
      recuperacaoDias?: number;
      tipo?: string;
      mensagem?: string;
      mensagemB?: string | null;
      link?: string | null;
      imagemRef?: string | null;
      intervaloSeg?: number;
      tetoDia?: number | null;
      tetoSemana?: number | null;
      tetoMes?: number | null;
      instanciaTipo?: string;
      agendada?: boolean;
      diasSemana?: number[] | null;
      horaInicio?: string | null;
      horaFim?: string | null;
      iniciaEm?: string | null;
      terminaEm?: string | null;
      // cupom automático
      criarCupom?: boolean;
      cupomCodigo?: string | null;
      /** O prêmio surpresa do Clube (A1d, mig 477): todos os destinatários ganham. */
      clubePremioId?: string | null;
      cupomTipo?: string; // percentual | valor | fretegratis
      cupomValor?: number;
      cupomDuracaoDias?: number | null;
      cupomValidade?: string | null;
      cupomMaxPorCliente?: number | null;
      // API oficial (cloud): template aprovado + mapa de variáveis {{n}} -> campo/literal.
      templateNome?: string | null;
      templateIdioma?: string | null;
      templateVars?: Record<string, string> | null;
      /** Na hora habitual de cada cliente (F7 parte 4b, mig 480) — quem chama já conferiu (`conferirEnvioHabitual`). */
      envioHabitual?: boolean;
    },
  ) {
    const habitual = dto.envioHabitual === true;
    const mensagem = String(dto.mensagem ?? '').trim();
    if (mensagem.length < 3) throw new BadRequestException('Mensagem muito curta.');
    if (mensagem.length > 900) throw new BadRequestException('Mensagem muito longa (máx. 900 caracteres).');
    const segmento = String(dto.segmento ?? 'todos');
    // As recusas do cadastro ANTES de qualquer gravação (o cupom automático é a primeira — V86):
    // PROMO-R1-18 — os dias da Recuperação, o mesmo critério da prévia; PROMO-R1-17 — só o início ou só o fim é recusado.
    const recuperacaoDias = lerDiasDeRecuperacao(segmento, dto.recuperacaoDias);
    const horario = lerHorarioDaCampanha(dto.horaInicio, dto.horaFim);
    const tipo = String(dto.tipo ?? 'avulsa');
    const intervaloSeg = Math.min(Math.max(Number(dto.intervaloSeg) || 7, 3), 120);
    let tetoDia = dto.tetoDia != null && Number(dto.tetoDia) > 0 ? Number(dto.tetoDia) : null;
    const tetoSemana = dto.tetoSemana != null && Number(dto.tetoSemana) > 0 ? Number(dto.tetoSemana) : null;
    const tetoMes = dto.tetoMes != null && Number(dto.tetoMes) > 0 ? Number(dto.tetoMes) : null;
    // Os tetos têm que ser CRESCENTES (dia ≤ semana ≤ mês). Senão o menor trava o maior e o
    // teto maior nunca é atingido — config sem sentido. Valida só os que foram informados.
    if (tetoDia && tetoSemana && tetoDia > tetoSemana)
      throw new BadRequestException('O teto por dia não pode ser maior que o teto por semana.');
    if (tetoSemana && tetoMes && tetoSemana > tetoMes)
      throw new BadRequestException('O teto por semana não pode ser maior que o teto por mês.');
    if (tetoDia && tetoMes && tetoDia > tetoMes)
      throw new BadRequestException('O teto por dia não pode ser maior que o teto por mês.');
    // Nunca deixa o teto/dia passar do LIMITE da Meta (conversas iniciadas/24h). Assim a
    // campanha é PARCELADA automaticamente e não estoura o tier (250 no início). Best-effort.
    try {
      const lim = await this.cloud.limiteEnvio(tenantId);
      if (lim?.limite) tetoDia = tetoDia ? Math.min(tetoDia, lim.limite) : lim.limite;
    } catch {
      /* sem o limite, segue com o que o lojista definiu */
    }
    const instanciaTipo = dto.instanciaTipo === 'marketing' ? 'marketing' : 'loja';
    const papel = instanciaTipo === 'marketing' ? 'marketing' : 'principal';

    // Resolve o NÚMERO por papel no modelo novo. Cloud (oficial) SÓ dispara via MODELO
    // aprovado (a Meta não aceita texto livre p/ iniciar). Evolution exige nº conectado.
    const num = await this.numeros.resolver(tenantId, papel);
    if (num.provedor === 'cloud') {
      if (!dto.templateNome)
        throw new BadRequestException(
          'Este número usa a API oficial da Meta: a campanha exige um MODELO (template) aprovado. ' +
            'Crie/selecione um modelo em Marketing · Modelos.',
        );
    } else if (!num.instancia) {
      throw new BadRequestException(
        instanciaTipo === 'marketing'
          ? 'Número de marketing não conectado. Conecte antes de enviar por ele.'
          : 'WhatsApp da loja não conectado.',
      );
    }

    // Cupom automático (frete grátis / cupom): cria se não existir e o lojista pediu.
    // O prêmio surpresa do Clube (A1d, mig 477): conferido ANTES de gravar qualquer coisa (V86).
    const clubePremioId = dto.clubePremioId ? await this.premioDaCampanha(tenantId, dto.clubePremioId) : null;
    const cupomCodigo = await this.garantirCupom(tenantId, unidadeId, tipo, dto);

    // Link do botão "Peça agora": o que o lojista informou OU, se vazio, o cardápio digital
    // da loja (nunca deixa cair no site genérico).
    const link = dto.link?.trim() || (await this.cardapioUrl(tenantId));

    const [camp] = await this.db
      .insert(campanha)
      .values({
        tenantId,
        criadoPor: criadoPor ?? null,
        segmento,
        tipo,
        mensagem,
        mensagemB: dto.mensagemB?.trim() || null,
        link: link || null,
        imagemRef: dto.imagemRef?.trim() || null,
        intervaloSeg,
        tetoDia,
        tetoSemana,
        tetoMes,
        instanciaTipo,
        agendada: !!dto.agendada,
        diasSemana: dto.diasSemana && dto.diasSemana.length ? dto.diasSemana : null,
        horaInicio: horario.horaInicio,
        horaFim: horario.horaFim,
        iniciaEm: dto.iniciaEm ? new Date(dto.iniciaEm) : null,
        terminaEm: dto.terminaEm ? new Date(dto.terminaEm) : null,
        cupomCodigo,
        clubePremioId,
        templateNome: dto.templateNome || null,
        templateIdioma: dto.templateIdioma || 'pt_BR',
        templateVars: dto.templateVars ?? null,
      })
      .returning();
    // Na hora habitual: a marca ANTES dos destinatários (a fila nunca vê um destinatário desta campanha sem ela).
    if (habitual) await this.db.execute(sql`update campanha set envio_habitual = true where id = ${camp.id}`);

    // A/B: se tem mensagem B, sorteia a variante de cada destinatário (~50/50); senão, 'A'.
    const temAB = !!(dto.mensagemB && dto.mensagemB.trim());
    const varFrag = temAB ? sql`case when random() < 0.5 then 'B' else 'A' end` : sql`'A'`;
    // Quem recebeu oferta automática no intervalo fica fora (3B) — a mesma conta da prévia.
    const oferta = await this.ofertaAutomaticaRecente(tenantId);
    // O grupo de controle (F7 parte 3): fora do envio; guardado com status 'controle' (nunca enviado, sem variante) para o
    // resultado comparar quem recebeu × quem ficou de fora — do MESMO público, na mesma hora.
    const controle = await this.controleLigado(tenantId);
    // Na hora habitual (F7 parte 4b): os 7 momentos de envio de cada destinatário saem na MESMA consulta (o pico da loja
    // no começo `with`, o perfil de cada um nas junções), dentro da janela de horário da campanha — ou 8h–23h; e, por usar
    // o perfil, só o aceite de marketing CLICADO (D4/D15).
    const com = habitual ? sqlPicoDaLoja(tenantId) : sql``;
    const juntas = habitual
      ? sqlJuntasDoAlvo(limitesDoEnvio(dto.agendada ? horario.horaInicio : null, dto.agendada ? horario.horaFim : null))
      : sql``;
    const publico = sql`from cliente c ${juntas}
      where c.tenant_id = ${tenantId} ${this.excluidos()} ${this.segFrag(segmento, recuperacaoDias)}
        ${habitual ? sqlAceiteClicado() : sql``}
        ${oferta ? sql`and not ${oferta.expr}` : sql``}`;
    const ins: any = await this.db.execute(sql`${com}
      insert into campanha_envio (campanha_id, tenant_id, cliente_id, telefone, variante${habitual ? sql`, minutos_alvo` : sql``})
      select ${camp.id}, c.tenant_id, c.id, c.telefone, ${varFrag}${habitual ? sql`, alvo.minutos` : sql``}
      ${publico} ${controle ? sql`and not ${sqlNoGrupoDeControle()}` : sql``}`);
    if (controle)
      await this.db.execute(sql`${com}
        insert into campanha_envio (campanha_id, tenant_id, cliente_id, telefone, variante, status)
        select ${camp.id}, c.tenant_id, c.id, c.telefone, null, 'controle'
        ${publico} and ${sqlNoGrupoDeControle()}`);
    const total = ins.rowCount ?? 0;
    await this.db
      .update(campanha)
      .set({ total, status: total > 0 ? 'enviando' : 'concluida', atualizadoEm: new Date() })
      .where(eq(campanha.id, camp.id));
    return { id: camp.id, total, cupomCodigo };
  }

  // Cria o cupom da campanha se não existir (frete grátis vira 'fretegratis'). Duração
  // por dias (validade = hoje + N, o hoje da OPERAÇÃO — PROMO-R1-16) ou data fixa. Se não pediu criar, só referencia o código.
  private async garantirCupom(tenantId: string, unidadeId: string | null, tipoCampanha: string, dto: any) {
    const codigo = String(dto.cupomCodigo ?? '').trim().toUpperCase();
    if (!codigo) return null;
    const [ja] = await this.db
      .select({ id: cupom.id })
      .from(cupom)
      .where(and(eq(cupom.tenantId, tenantId), sql`upper(codigo) = ${codigo}`));
    if (ja || !dto.criarCupom) return codigo;
    const tipo =
      tipoCampanha === 'frete_gratis'
        ? 'fretegratis'
        : ['valor', 'fretegratis'].includes(dto.cupomTipo)
          ? dto.cupomTipo
          : 'percentual';
    // A conta era em UTC: às 22h de São Paulo já é o dia seguinte lá, e o cupom de 1 dia ganhava um dia a mais.
    const duracao = lerDuracaoDoCupom(dto.cupomDuracaoDias);
    const validade = duracao ? validadeDoCupom(this.relogio(), duracao) : dto.cupomValidade || null;
    // O cupom da campanha passa pela MESMA conferência do cadastro de cupons (PROMO-R1-05, V109): percentual de 0 a 100,
    // valor maior que zero, limite inteiro — o −10% gravado aumentava o pedido.
    const c = conferirCupomDoGestor({ tipo, valor: dto.cupomValor, validade, maxPorCliente: dto.cupomMaxPorCliente });
    await this.db.insert(cupom).values({
      tenantId,
      unidadeId: unidadeId ?? null,
      codigo,
      tipo: c.tipo,
      valor: c.valor,
      validade: c.validade,
      maxPorCliente: c.maxPorCliente,
      ativo: true,
    });
    return codigo;
  }

  // Cliente opta por não receber campanhas (LGPD). Escopo por tenant. A mudança vai também para
  // o histórico do consentimento (mig 300), com quem da loja registrou.
  async toggleOptOut(tenantId: string, clienteId: string, optOut: boolean, autorId?: string | null) {
    if (!clienteId) throw new BadRequestException('Cliente inválido.');
    const [c] = await this.db
      .update(cliente)
      .set({ optOutMarketing: !!optOut, atualizadoEm: new Date() })
      .where(and(eq(cliente.tenantId, tenantId), eq(cliente.id, clienteId)))
      .returning({ telefone: cliente.telefone });
    if (c?.telefone) {
      await registrarEvento(
        this.db,
        { tenantId, telefone: c.telefone, clienteId, origem: 'painel', autorId: autorId ?? null },
        optOut ? 'saida' : 'volta',
      ).catch((e: any) => this.logger.warn(`histórico do opt-out do cliente ${clienteId} não gravado: ${e?.message ?? e}`));
    }
    return { ok: true, optOut: !!optOut };
  }

  // Adiciona um TELEFONE à lista de exclusão (opt-out). Cobre quem não é cliente
  // cadastrado (ex.: veio de "SAIR" numa conversa, ou de um link de descadastro). O cadastro
  // com o MESMO número (em qualquer forma: com/sem 55, com/sem o nono dígito) também é marcado.
  async optOutPorTelefone(tenantId: string, telefone: string, motivo = 'manual') {
    const chave = chaveTelefone(telefone);
    if (!chave) throw new BadRequestException('Telefone inválido.');
    await registrarSaida(this.db, { tenantId, telefone, origem: 'whatsapp', motivo });
    await this.db.execute(sql`
      update cliente set opt_out_marketing = true, atualizado_em = now()
      where tenant_id = ${tenantId} and opt_out_marketing = false
        and ${sqlChaveTelefone(sql`telefone`)} = ${chave}`);
    return { ok: true };
  }

  // Lista de exclusão (opt-out) para VISIBILIDADE do lojista — só leitura. A lista
  // cresce sozinha (cliente clica "sair"); o lojista não adiciona nem edita. Junta o
  // nome do cliente cadastrado quando o telefone casa (pela chave do telefone).
  async listarOptout(tenantId: string) {
    const r: any = await this.db.execute(sql`
      select mo.telefone, mo.motivo, mo.criado_em,
        (select c.nome from cliente c where c.tenant_id = mo.tenant_id
          and ${sqlChaveTelefone(sql`c.telefone`)} = ${sqlChaveTelefone(sql`mo.telefone`)} limit 1) as nome
      from marketing_optout mo
      where mo.tenant_id = ${tenantId}
      order by mo.criado_em desc
      limit 500`);
    return (r.rows ?? r) as any[];
  }

  /**
   * A pessoa saiu da campanha DEPOIS de ela ser montada? Confere a lista de exclusão pela CHAVE
   * do telefone (com/sem 55, com/sem o nono dígito) E a marca do cadastro. Antes só a lista, e
   * só sem o 55: quem saiu pelo painel, ou pelo WhatsApp sem o 9, recebia a campanha já montada
   * (ERR-134).
   */
  private async saiuAntesDoEnvio(tenantId: string, telefone: string, clienteId: string | null): Promise<boolean> {
    return saiuDoMarketing(this.db, tenantId, telefone, clienteId);
  }

  // A campanha pode disparar AGORA? (só as agendadas têm janela; as demais mandam sempre.) A regra — com a madrugada da faixa
  // que passa da meia-noite contando para o dia em que ela começou (PROMO-R1-17) — mora em `regras-da-campanha.ts`.
  private dentroDaJanela(camp: any): boolean {
    return dentroDaJanelaDaCampanha(camp, this.relogio());
  }

  /** A campanha ainda tem destinatário esperando? (na hora habitual, a fila sem ninguém na hora não conclui a campanha) */
  private async temPendente(campId: string): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      select exists (select 1 from campanha_envio where campanha_id = ${campId}::uuid and status = 'pendente') as ok`);
    return !!(r.rows ?? r)[0]?.ok;
  }

  // Conta enviados de uma campanha num período (dia/semana/mês, fuso SP) p/ os tetos.
  private async enviadosNoPeriodo(campId: string, trunc: 'day' | 'week' | 'month'): Promise<number> {
    const r: any = await this.db.execute(sql`
      select count(*)::int as n from campanha_envio
      where campanha_id = ${campId} and status = 'enviado'
        and enviado_em >= ${inicioDoPeriodo(trunc)}`);
    return (r.rows ?? r)[0]?.n ?? 0;
  }

  // Monta os params ({{1}},{{2}}…) do template pela campanha: cada índice mapeia p/ um
  // campo do cliente ('nome') ou um literal. Só o 'nome' é lido do banco (sem PII extra).
  private async paramsTemplate(camp: any, clienteId: string | null): Promise<string[]> {
    const vars = (camp.template_vars ?? {}) as Record<string, string>;
    const idxs = Object.keys(vars)
      .map(Number)
      .filter((n) => !Number.isNaN(n))
      .sort((a, b) => a - b);
    if (!idxs.length) return [];
    let primeiro = 'cliente';
    if (clienteId && idxs.some((i) => String(vars[String(i)]) === 'nome')) {
      const r: any = await this.db.execute(sql`select nome from cliente where id = ${clienteId} limit 1`);
      const nome = String((r.rows ?? r)[0]?.nome ?? '').trim();
      if (nome) primeiro = nome.split(/\s+/)[0];
    }
    return idxs.map((i) => {
      const campo = String(vars[String(i)] ?? '');
      return campo === 'nome' ? primeiro : campo || primeiro;
    });
  }

  // Envia a MESMA mensagem/modelo da campanha para UM número (teste do gestor). Não cria
  // campanha, não grava envios, não checa opt-out (é um número do próprio lojista). Usa o
  // MESMO número de disparo (papel) que a campanha usaria, então reflete o envio real.
  async enviarTeste(
    tenantId: string,
    dto: {
      telefone?: string;
      mensagem?: string;
      link?: string | null;
      imagemRef?: string | null;
      instanciaTipo?: string;
      cupomCodigo?: string | null;
      templateNome?: string | null;
      templateIdioma?: string | null;
      templateVars?: Record<string, string> | null;
    },
  ): Promise<{ ok: true; provedor: string; numero: string }> {
    const tel = String(dto.telefone ?? '').replace(/\D/g, '');
    if (tel.length < 10) throw new BadRequestException('Informe um número de WhatsApp válido para o teste (com DDD).');
    const numero = tel.length === 10 || tel.length === 11 ? '55' + tel : tel;

    const papel = dto.instanciaTipo === 'marketing' ? 'marketing' : dto.instanciaTipo === 'loja' ? 'principal' : 'marketing';
    const num = await this.numeros.resolver(tenantId, papel);

    if (num.provedor === 'cloud') {
      if (!dto.templateNome)
        throw new BadRequestException('Número oficial: o teste exige um MODELO (template) aprovado selecionado.');
      // Preenche as variáveis do corpo do modelo (para teste, o nome vira "Cliente").
      const vars = (dto.templateVars ?? {}) as Record<string, string>;
      const idxs = Object.keys(vars).map(Number).filter((n) => !Number.isNaN(n)).sort((a, b) => a - b);
      const params = idxs.map((i) => {
        const campo = String(vars[String(i)] ?? '');
        return campo === 'nome' ? 'Cliente' : campo || 'Cliente';
      });
      // Botão "Peça agora" do teste → cardápio digital da loja (o redirect resolve o TOKEN).
      const [cfgT] = await this.db
        .select({ token: cardapioConfig.token })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.tenantId, tenantId));
      await this.cloud.enviarTemplate(tenantId, numero, dto.templateNome, dto.templateIdioma || 'pt_BR', params, {
        envioId: cfgT?.token || undefined,
        cupom: dto.cupomCodigo ?? null,
        phoneId: num.phoneId || undefined,
      });
    } else {
      if (!num.instancia)
        throw new BadRequestException('Número de disparo não conectado. Conecte antes de enviar o teste.');
      const msg = String(dto.mensagem ?? '').trim();
      if (msg.length < 3) throw new BadRequestException('Mensagem muito curta.');
      const caption = [msg, dto.link ? String(dto.link) : ''].filter(Boolean).join('\n');
      if (dto.imagemRef) await this.whatsapp.enviarMidiaPorInstancia(tenantId, num.instancia, numero, dto.imagemRef, caption);
      else await this.whatsapp.enviarPorInstancia(tenantId, num.instancia, numero, caption);
    }
    return { ok: true, provedor: num.provedor, numero };
  }

  // Worker: a cada tick, envia 1 mensagem por campanha PRONTA (pacing por intervalo_seg),
  // respeitando janela de agendamento + tetos dia/semana/mês. Só na nuvem; nunca sobrepõe.
  //
  // O LOTE ANDA EM RODÍZIO (V84, ERR-491). A leitura é de TODAS as empresas e a campanha fora da janela de agendamento ou
  // com o teto do dia/semana/mês batido é pulada sem sair de "enviando" (é o certo: ela volta quando puder). Com o lote
  // sem ordem e sempre do começo, 20 campanhas nessa situação — de qualquer empresa — tomavam o lote inteiro e as das
  // outras lojas paravam de sair. Agora a volta seguinte continua depois da última vista; a página curta recomeça.
  // O `cupom_codigo` entra na leitura: sem ele o botão "copiar cupom" do modelo oficial saía com o texto fixo "CUPOM".
  @Interval(3000)
  async worker() {
    if (ehServidorLocal()) return;
    if (this.rodando) return;
    this.rodando = true;
    try {
      const prontas: any = await this.db.execute(sql`
        select id, tenant_id, mensagem, mensagem_b, link, imagem_ref, intervalo_seg, teto_dia,
               teto_semana, teto_mes, instancia_tipo, agendada, dias_semana, hora_inicio, hora_fim,
               inicia_em, termina_em, template_nome, template_idioma, template_vars, cupom_codigo, clube_premio_id,
               (to_jsonb(campanha) ->> 'envio_habitual') = 'true' as envio_habitual
        from campanha
        where status = 'enviando'
          and (select coalesce(max(enviado_em), to_timestamp(0)) from campanha_envio e
               where e.campanha_id = campanha.id and e.status = 'enviado')
              < now() - (intervalo_seg || ' seconds')::interval
          and id > ${this.workerDepoisDe}::uuid
        order by id
        limit ${this.loteDoWorker}`);
      const lista: any[] = prontas.rows ?? prontas;
      this.workerDepoisDe = lista.length < this.loteDoWorker ? '00000000-0000-0000-0000-000000000000' : String(lista[lista.length - 1].id);
      for (const camp of lista) {
        // Fora da janela de agendamento → não envia agora (fica 'enviando' p/ o próximo tick).
        if (!this.dentroDaJanela(camp)) continue;
        // Tetos por período.
        if (camp.teto_dia && (await this.enviadosNoPeriodo(camp.id, 'day')) >= camp.teto_dia) continue;
        if (camp.teto_semana && (await this.enviadosNoPeriodo(camp.id, 'week')) >= camp.teto_semana) continue;
        if (camp.teto_mes && (await this.enviadosNoPeriodo(camp.id, 'month')) >= camp.teto_mes) continue;

        // Na hora habitual (F7 parte 4b): só quem chegou no momento dele hoje (e não passou da janela).
        const habitual = camp.envio_habitual === true;
        const prox: any = await this.db.execute(
          habitual
            ? sqlProximoNaHoraHabitual(String(camp.id), agoraDaOperacao(this.relogio()))
            : sql`
          select id, telefone, cliente_id, variante from campanha_envio
          where campanha_id = ${camp.id} and status = 'pendente' order by id limit 1`,
        );
        const envio = (prox.rows ?? prox)[0];
        if (!envio) {
          // Ninguém na hora agora não é o fim: os pendentes esperam o momento de cada um.
          if (habitual && (await this.temPendente(String(camp.id)))) continue;
          await this.db
            .update(campanha)
            .set({ status: 'concluida', atualizadoEm: new Date() })
            .where(eq(campanha.id, camp.id));
          continue;
        }
        const tel = String(envio.telefone).replace(/\D/g, '');
        // Reverifica o opt-out no MOMENTO do envio: o cliente pode ter saído DEPOIS da
        // criação da campanha. Sem isso, o envio pendente ainda seria disparado.
        if (await this.saiuAntesDoEnvio(camp.tenant_id, tel, envio.cliente_id ?? null)) {
          await this.db
            .update(campanhaEnvio)
            .set({ status: 'excluido' })
            .where(eq(campanhaEnvio.id, envio.id));
          continue;
        }
        // E a oferta automática que saiu depois de a campanha ser montada (3B; LIC-514).
        if (await this.recebeuOfertaAutomatica(camp.tenant_id, tel)) {
          await this.db
            .update(campanhaEnvio)
            .set({ status: 'excluido', erro: 'recebeu uma oferta automática no intervalo das Automáticas' })
            .where(eq(campanhaEnvio.id, envio.id));
          continue;
        }
        const numero = tel.length === 10 || tel.length === 11 ? '55' + tel : tel;
        // A/B: usa a mensagem da variante do destinatário. Link vai RASTREADO (redirect
        // por envio) p/ medir cliques; sem link, nada é anexado.
        const msgVar =
          envio.variante === 'B' && camp.mensagem_b ? String(camp.mensagem_b) : String(camp.mensagem ?? '');
        // Com prêmio surpresa (A1d), o link vai sempre: é por ele que o destinatário revela o prêmio.
        const linkTrack = camp.link || camp.clube_premio_id ? `${PUB}/publico/campanha/r/${envio.id}` : '';
        const caption = [msgVar, linkTrack].filter(Boolean).join('\n');
        try {
          const papel = camp.instancia_tipo === 'marketing' ? 'marketing' : 'principal';
          // O prêmio surpresa deste destinatário nasce ANTES de a mensagem sair: sem o prêmio, nada sai (o envio fica em falha).
          if (camp.clube_premio_id) {
            if (!this.surpresa) throw new Error('o Clube não está disponível para criar o prêmio');
            await this.surpresa.darPelaCampanha({ tenantId: String(camp.tenant_id), envioId: String(envio.id), clienteId: envio.cliente_id ?? null, telefone: tel, premioId: String(camp.clube_premio_id) });
          }
          const num = await this.numeros.resolver(camp.tenant_id, papel);
          if (num.provedor === 'cloud') {
            // API oficial: dispara o MODELO aprovado, preenchendo as variáveis.
            if (!camp.template_nome) throw new Error('Campanha oficial sem modelo.');
            const params = await this.paramsTemplate(camp, envio.cliente_id);
            await this.cloud.enviarTemplate(camp.tenant_id, numero, camp.template_nome, camp.template_idioma || 'pt_BR', params, {
              envioId: envio.id, // botão URL rastreado (.../r/:envioId) → clique medido
              cupom: camp.cupom_codigo, // botão "copiar cupom"
              phoneId: num.phoneId || undefined, // dispara pelo número do papel (marketing na Oficial)
            });
          } else {
            if (!num.instancia) throw new Error('Número não conectado.');
            if (camp.imagem_ref)
              await this.whatsapp.enviarMidiaPorInstancia(camp.tenant_id, num.instancia, numero, camp.imagem_ref, caption);
            else await this.whatsapp.enviarPorInstancia(camp.tenant_id, num.instancia, numero, caption);
          }
          await this.db
            .update(campanhaEnvio)
            .set({ status: 'enviado', enviadoEm: new Date() })
            .where(eq(campanhaEnvio.id, envio.id));
          await this.db.execute(sql`update campanha set enviados = enviados + 1, atualizado_em = now() where id = ${camp.id}`);
        } catch (e: any) {
          await this.db
            .update(campanhaEnvio)
            .set({ status: 'falha', erro: String(e?.message ?? e).slice(0, 300), enviadoEm: new Date() })
            .where(eq(campanhaEnvio.id, envio.id));
          await this.db.execute(sql`update campanha set falhas = falhas + 1, atualizado_em = now() where id = ${camp.id}`);
        }
      }
    } catch (e: any) {
      this.logger.warn(`worker: ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }
}
