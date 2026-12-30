import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { googleDasAvaliacoes } from '../../common/avaliacoes-com-resposta';
import { LETRAS_MAXIMAS, LETRAS_MINIMAS, type LugarPublico } from '../../common/resposta-publica';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import {
  asLojasDe, conflito, diaDe, ehPresidente, exigirDisponivel, exigirQuePublique, horaDe, instante, linhas, listaPg, naoAchei, naTrilha, podePublicar, quemFaz, veASemLoja,
  type Loja,
} from './avaliacoes.comum';
import { lerAvaliacoes, venceEm, type DispensadaPor, type Lida } from './avaliacoes.leitura';
import { mediaDasNotas, motivosRepetidos, ordemDaLista, porPrazo, SITUACOES, type Lugar, type Situacao } from './avaliacoes.regras';
import { googlePronto, type SituacaoDoGoogle } from './google/google-config';
import { fatosDoPedido, NOME_DO_MOTIVO, porQue } from './motivo-da-nota';
import { TENTATIVAS_DA_ROTINA } from './proposta';
import { chamadaDe, daFalaDelicada, NOME_DA_SITUACAO, oQueHouveComOEnvio, textosDoMotivo, topoDe } from './textos-da-avaliacao';

export type FiltroDaNota = 'baixa' | 'media' | 'alta';
export interface Filtros {
  sit?: Situacao;
  lugar?: Lugar;
  nota?: FiltroDaNota;
  busca?: string;
  limite?: number;
}
export const LINHAS_DA_LISTA = 50;
export const LINHAS_NO_MAXIMO = 500;
const PARA_PEDIR = 4;
/** Sem ler há mais que isto, a tela diz. A rotina lê de 30 em 30 minutos. */
const LEITURA_VELHA_MS = 3 * 3_600_000;
/** Quanto o pedido demora para contar como "esperou muito", ao lado de uma nota do Google. */
const ESPERA_LONGA_MIN = 40;
const HORAS_ANTES_DO_GOOGLE = 4;

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const daNota = (a: Lida, f: FiltroDaNota): boolean => a.nota !== null && (f === 'baixa' ? a.nota < 3 : f === 'media' ? a.nota >= 3 && a.nota < 5 : a.nota >= 5);

/** Delivery › Avaliações com as três fontes (RC1): a lista, o que pede a pessoa, a nota de cada lugar e a gaveta. Só lê, fora o "Não responder". */
@Injectable()
export class AvaliacoesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly events: EventEmitter2,
    private readonly ia: IaEmpresaService,
  ) {}

  async tela(u: AuthUser, unidade: string | null, f: Filtros = {}) {
    exigirDisponivel();
    const agora = Date.now();
    const lojas = await asLojasDe(this.db, u, unidade);
    const [todas, leituras] = await Promise.all([
      lerAvaliacoes(this.db, { tenantId: u.tenantId, lojas, semLoja: veASemLoja(u, unidade), agora }),
      this.leituras(u.tenantId, lojas, agora),
    ]);
    const busca = semAcento((f.busca ?? '').trim());
    const vistas = todas.filter(
      (a) => (!f.lugar || a.lugar === f.lugar) && (!f.nota || daNota(a, f.nota))
        && (!busca || semAcento(`${a.texto ?? ''} ${a.pedido ?? ''} ${NOME_DO_MOTIVO[a.motivo]}`).includes(busca)),
    );
    const contagem = { todas: vistas.length, ...Object.fromEntries(SITUACOES.map((s) => [s, vistas.filter((a) => a.sit === s).length])) } as Record<Situacao | 'todas', number>;
    const lista = (f.sit ? vistas.filter((a) => a.sit === f.sit) : vistas).sort(ordemDaLista);
    const limite = Math.min(Math.max(f.limite ?? LINHAS_DA_LISTA, 1), LINHAS_NO_MAXIMO);
    const abertas = todas.filter((a) => a.sit === 'responder').sort(porPrazo);
    const linha = (a: Lida) => this.linha(a, agora);
    return {
      hoje: diaDe(agora, null),
      lojas: lojas.map(({ id, nome }) => ({ id, nome })),
      todasAsLojas: lojas.length > 1,
      podePublicar: podePublicar(u),
      podeLigarGoogle: ehPresidente(u),
      leituras,
      // A que vence antes, quando alguma vence.
      faixa: abertas.length && abertas[0].prazo ? linha(abertas[0]) : null,
      pedem: abertas.slice(0, PARA_PEDIR).map((a) => ({ ...linha(a), chamada: chamadaDe(a) })),
      motivos: this.motivos(todas, agora),
      medias: { regem: this.media(todas, 'regem'), ifood: this.media(todas, 'ifood') },
      contagem,
      total: lista.length,
      itens: lista.slice(0, limite).map(linha),
      mais: lista.length > limite,
    };
  }

  async detalhe(u: AuthUser, unidade: string | null, id: string) {
    exigirDisponivel();
    const agora = Date.now();
    const a = await this.uma(u, unidade, id, agora);
    const responde = a.sit === 'responder' || a.sit === 'conferindo';
    const delicada = a.delicada ? { tipo: a.delicada, ...daFalaDelicada(a.delicada) } : null;
    return {
      ...this.linha(a, agora),
      topo: topoDe(a, agora),
      pesou: a.pesou,
      fatos: a.lugar === 'google' ? await this.fatosDoGoogle(u.tenantId, a) : a.passos ? fatosDoPedido(a.passos, (ms) => horaDe(ms, a.fuso)) : [],
      porQue: a.passos ? porQue(a.motivo, a.passos) : '',
      delicada: responde ? delicada : null,
      casoId: a.casoId,
      resposta: a.sit === 'respondida' ? { texto: a.resposta, dia: a.respondidaEm ? diaDe(a.respondidaEm, a.fuso) : null, por: a.lugar === 'regem' ? null : (a.respondidaPor ?? null) } : null,
      envio: responde && a.envio ? { situacao: a.envio, texto: a.envioTexto, diz: oQueHouveComOEnvio(a) } : null,
      proposta: a.sit === 'responder' ? await this.aProposta(u.tenantId, a) : null,
      letras: a.lugar === 'regem' ? null : { min: LETRAS_MINIMAS, max: LETRAS_MAXIMAS[a.lugar as LugarPublico] },
      versao: a.versao,
      podePublicar: podePublicar(u),
    };
  }

  /** Uma avaliação que esta pessoa alcança. A de outra empresa ou de outra loja não existe para ela. */
  async uma(u: AuthUser, unidade: string | null, id: string, agora = Date.now()): Promise<Lida> {
    const lojas = await asLojasDe(this.db, u, unidade);
    const [a] = await lerAvaliacoes(this.db, { tenantId: u.tenantId, lojas, semLoja: veASemLoja(u, unidade), agora, id });
    if (!a) throw naoAchei('Não achei esta avaliação. Ela pode ser de outra loja, ou ter mais de 90 dias.', 'AVALIACAO_NAO_ENCONTRADA');
    return a;
  }

  /** "Não responder": a loja escolheu, com o motivo. No iFood, o caso da Central se fecha junto, para não pedir de novo lá. */
  async naoResponder(u: AuthUser, unidade: string | null, id: string, d: { versao: number; motivo: DispensadaPor }) {
    exigirDisponivel();
    exigirQuePublique(u);
    const a = await this.uma(u, unidade, id);
    if (a.dispensadaPor === d.motivo && a.versao === d.versao + 1) return this.detalhe(u, unidade, id);
    if (a.versao !== d.versao) throw await this.mudou(u, unidade, id);
    if (a.sit !== 'responder') throw conflito('Esta avaliação não está esperando resposta.', 'NAO_ESPERA_RESPOSTA', { avaliacao: await this.detalhe(u, unidade, id) });
    const quem = quemFaz(u);
    const feito = await repetirNoImpasse(() => this.db.transaction(async (tx) => {
      const [l] = linhas(await tx.execute(sql`
        update avaliacao_externa
           set dispensada_em = ${instante(Date.now())}, dispensada_motivo = ${d.motivo}, dispensada_por = ${quem.id}::uuid, dispensada_por_nome = ${quem.nome}, versao = versao + 1
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and versao = ${d.versao} and no_lugar = 'aberta' and (envio_situacao is null or envio_situacao = 'recusada')
        returning id`));
      if (!l) return null;
      const [caso] = a.lugar !== 'ifood' ? [] : linhas(await tx.execute(sql`
        update atendimento_chamado set status = 'resolvido', decisao = 'sem_resposta', resolvido_por_id = ${quem.id}::uuid, resolvido_em = now(), aguardando_desde = null
         where tenant_id = ${u.tenantId}::uuid and canal = 'ifood' and externo_id = ${`avaliacao:${a.externoId}`} and status <> 'resolvido'
        returning id::text as id`));
      return { caso: caso?.id ?? null };
    }));
    if (!feito) throw await this.mudou(u, unidade, id);
    await naTrilha(this.auditoria, u, 'sem_resposta', { lugar: a.lugar, nota: a.nota, motivo: d.motivo }, { unidadeId: a.lojaId, tipo: 'avaliacao_externa', id });
    if (feito.caso) this.events.emit('atendimento.mudou', { tenantId: u.tenantId, id: feito.caso, motivo: 'avaliacao_sem_resposta' });
    return this.detalhe(u, unidade, id);
  }

  /** "Tentar de novo", ao lado do lugar que não respondeu: a rotina lê na próxima volta, sem esperar a meia hora dela. */
  async lerDeNovo(u: AuthUser, unidade: string | null, lugar: 'ifood' | 'google'): Promise<{ vaiLer: boolean }> {
    exigirDisponivel();
    exigirQuePublique(u);
    const lojas = await asLojasDe(this.db, u, unidade);
    const r = linhas(await this.db.execute(lugar === 'ifood'
      ? sql`update integracao set config = config - 'avaliacoesUltimaVolta'
             where tenant_id = ${u.tenantId}::uuid and canal = 'ifood' and ativo and config #>> '{avaliacoesLeitura,falha}' is not null returning id`
      : sql`update avaliacao_google set tentada_em = null
             where tenant_id = ${u.tenantId}::uuid and unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and situacao = 'ligada' and falha is not null returning unidade_id`));
    return { vaiLer: r.length > 0 };
  }

  /** Mudou enquanto a pessoa lia: a recusa leva como a avaliação está agora. */
  async mudou(u: AuthUser, unidade: string | null, id: string) {
    return conflito('Esta avaliação mudou enquanto você lia. Veja como ela está agora.', 'AVALIACAO_MUDOU', { avaliacao: await this.detalhe(u, unidade, id) });
  }

  // ─── as peças ───────────────────────────────────────────────────

  private linha(a: Lida, agora: number) {
    return {
      id: a.id, lugar: a.lugar, lojaId: a.lojaId, loja: a.loja, nota: a.nota, texto: a.texto, dia: a.dia, hora: a.hora, pedido: a.pedido,
      motivo: a.motivo, motivoNome: NOME_DO_MOTIVO[a.motivo], sit: a.sit, situacao: NOME_DA_SITUACAO[a.sit], por: a.por, prazo: a.prazo, vence: venceEm(a, agora),
      respondidaDia: a.sit === 'respondida' && a.respondidaEm ? diaDe(a.respondidaEm, a.fuso) : null, naoSaiu: a.sit === 'responder' && a.envio === 'recusada', pronta: a.sit === 'responder' && !a.delicada && !!a.proposta,
    };
  }

  private media(todas: readonly Lida[], lugar: Lugar) {
    const notas = todas.filter((a) => a.lugar === lugar && a.nota !== null).map((a) => a.nota!);
    return { avaliacoes: notas.length, media: mediaDasNotas([{ soma: notas.reduce((t, n) => t + n, 0), n: notas.length }]) };
  }

  /** O mesmo motivo repetido. A nota do Google fica de fora: a regra dele não deixa somar com a dos outros lugares. */
  private motivos(todas: readonly Lida[], agora: number) {
    const porId = new Map(todas.map((a) => [a.id, a]));
    return motivosRepetidos(todas.filter((a) => a.lugar !== 'google'), diaDe(agora, null)).map((m) => ({
      motivo: m.motivo, nome: NOME_DO_MOTIVO[m.motivo], loja: m.loja, notas: m.notas, ...textosDoMotivo(m),
      pedidos: m.ids.map((id) => porId.get(id)!).sort((x, y) => y.emMs - x.emMs || (x.id < y.id ? -1 : 1))
        .map((a) => ({ id: a.id, lugar: a.lugar, pedido: a.pedido, dia: a.dia, hora: a.hora, espera: a.espera })),
    }));
  }

  /** O Google não diz qual foi o pedido, e o Regem não dá palpite: só conta os da loja nas horas de antes. */
  private async fatosDoGoogle(tenantId: string, a: Lida): Promise<[string, string][]> {
    const fatos: [string, string][] = [['Pedido', 'O Google não diz qual foi']];
    const de = a.emMs - HORAS_ANTES_DO_GOOGLE * 3_600_000;
    const [n] = linhas(await this.db.execute(sql`
      select count(*)::int as todos,
             count(*) filter (where coalesce(despachado_em, entregue_em) - criado_em >= make_interval(mins => ${ESPERA_LONGA_MIN}))::int as demoraram
        from pedido_externo
       where tenant_id = ${tenantId}::uuid and unidade_id = ${a.lojaId}::uuid and criado_em >= ${instante(de)} and criado_em < ${instante(a.emMs)}
         and cancelado_em is null and agendamento is null`));
    if (Number(n?.todos ?? 0) > 0)
      fatos.push([
        `Das ${horaDe(de, a.fuso)} às ${horaDe(a.emMs, a.fuso)}`,
        Number(n.demoraram) ? `${n.demoraram} de ${n.todos} pedidos levaram ${ESPERA_LONGA_MIN} minutos ou mais para sair` : `Nenhum dos ${n.todos} pedidos levou ${ESPERA_LONGA_MIN} minutos para sair`,
      ]);
    return fatos;
  }

  /** O texto para a pessoa ler antes, ou por que ele não está ali. O que não saiu volta como a pessoa escreveu. */
  private async aProposta(tenantId: string, a: Lida): Promise<{ texto: string | null; falta: 'delicada' | 'sem_ia' | 'escrevendo' | 'nao_deu' | null }> {
    if (a.envio === 'recusada' && a.envioTexto) return { texto: a.envioTexto, falta: null };
    if (a.delicada) return { texto: null, falta: 'delicada' };
    if (a.proposta) return { texto: a.proposta, falta: null };
    if (a.texto && !(await this.ia.temAcesso(tenantId))) return { texto: null, falta: 'sem_ia' };
    return { texto: null, falta: a.tentativas >= TENTATIVAS_DA_ROTINA ? 'nao_deu' : 'escrevendo' };
  }

  /** De quando é a leitura de cada lugar, e o que impede. Lugar fora do ar aparece como tal: a lista continua com o que já se leu. */
  private async leituras(tenantId: string, lojas: readonly Loja[], agora: number) {
    const ifoods = linhas(await this.db.execute(sql`
      select config #> '{atendimentoIfood,avaliacoes}' as ligado, config -> 'avaliacoesLeitura' as leitura from integracao
       where tenant_id = ${tenantId}::uuid and canal = 'ifood' and ativo order by created_at, id limit 1`));
    const [i] = ifoods;
    const ok = Date.parse(String(i?.leitura?.ok ?? ''));
    const falha = i?.leitura?.falha;
    const lidaEm = Number.isFinite(ok) ? ok : null;
    const quando = (ms: number | null) => (ms === null ? null : { dia: diaDe(ms, lojas[0]?.fuso ?? null), hora: horaDe(ms, lojas[0]?.fuso ?? null) });
    const ifood = {
      situacao: !i ? ('sem_ifood' as const) : i.ligado !== true ? ('desligado' as const) : falha != null ? ([401, 403, 404].includes(Number(falha)) ? ('acesso' as const) : ('fora' as const))
        : lidaEm === null ? ('esperando' as const) : agora - lidaEm > LEITURA_VELHA_MS ? ('fora' as const) : ('ok' as const),
      lida: quando(lidaEm),
    };
    if (!googleDasAvaliacoes() || !googlePronto()) return { ifood, google: { situacao: 'esperando' as SituacaoDoGoogle, lojas: [] } };
    const ligacoes = new Map(linhas(await this.db.execute(sql`
      select unidade_id::text as loja, situacao, perfil_nome as perfil, falha, floor(extract(epoch from lida_em) * 1000)::float8 as lida from avaliacao_google where tenant_id = ${tenantId}::uuid`,
    )).map((x) => [x.loja, x]));
    const daLoja = lojas.map((l) => {
      const g = ligacoes.get(l.id);
      return { lojaId: l.id, loja: l.nome, situacao: (g?.situacao ?? 'desligado') as 'desligado' | 'escolher' | 'ligada' | 'caiu', perfil: (g?.perfil ?? null) as string | null, falha: (g?.falha ?? null) as string | null, lida: quando(g?.lida ?? null) };
    });
    const situacao: SituacaoDoGoogle = daLoja.some((g) => g.falha === 'esperando') ? 'esperando' : 'liberado';
    return { ifood, google: { situacao, lojas: daLoja } };
  }
}
