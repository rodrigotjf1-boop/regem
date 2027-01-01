import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { alertaKds } from '../../db/schema';
import { ehServidorLocal } from '../../common/modo';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { ehTipoDeAviso, prioridadeDoKds, type TipoDeAviso } from '../../common/avisos-do-kds';
import { avisoDaLinha, duracaoDoAviso, FOTO_CERTA, kdsDoAviso, PEDE_A_MEDIDA, soSaiComAMedida, type AvisoDaTela } from './alerta-kds';

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** De onde vem cada tipo, quando quem emite não diz (o histórico mostra). */
const ORIGEM_DO_TIPO: Record<string, string> = {
  loja: 'Alertas da loja',
  farol: 'Farol',
  pausa: 'Pausa dos canais',
  estoque: 'Estoque',
  chegou: 'Cliente chegou',
  gestao: 'Gestão',
  medida: 'Medidas da cozinha',
};

/** Quantas horas o histórico olha por padrão, e o máximo (os 90 dias guardados). */
export const HORAS_DO_HISTORICO = 24;
export const DIAS_GUARDADOS = 90;
/** Quantos avisos cada página do histórico traz (rodada 4, KDS-R4-10: a página vem DEPOIS do filtro, e há a seguinte). */
export const POR_PAGINA_DO_HISTORICO = 300;
/** Os filtros do histórico, os mesmos da tela (Todos, Urgentes, Sem ciente, Não mostrados). */
export const SITUACOES_DO_HISTORICO = ['todos', 'urg', 'sem', 'nao'] as const;
export type SituacaoDoHistorico = (typeof SITUACOES_DO_HISTORICO)[number];
/** O urgente que espera o "Ciente" volta à tela recarregada por até 12 horas (a janela da fila do KDS). */
export const HORAS_DO_PENDENTE = 12;
/** O servidor da loja mostra o aviso da nuvem que desceu há até 3 minutos (depois disso, só o pendente, pela tela). */
export const MINUTOS_PARA_MOSTRAR_NA_LOJA = 3;

/** O que chega para virar aviso (o evento `kds.alerta.sistema`, de qualquer módulo, ou o transporte do Farol). */
export type EntradaDoAviso = {
  tenantId: string;
  unidadeId?: string | null;
  id?: string;
  titulo: string;
  detalhe?: string | null;
  prioridade?: string;
  duracaoSeg?: number;
  tipo?: string;
  kds?: unknown;
  fica?: unknown;
  origem?: string | null;
  ref?: string | null;
  /** O aviso da NUVEM que o servidor da loja também mostra quando a linha desce (o Farol, o "Testar" feito na nuvem). */
  naLoja?: boolean;
  /**
   * O aviso com id pela chave (o agendado do minuto — KDS-R1-27): se a linha já existe, não vai às telas de novo (o
   * agendador reiniciado no mesmo minuto não repete).
   */
  soNovo?: boolean;
  /** Falso = vai à faixa sem bipe: a rodada que abre vários de uma vez toca uma vez só. */
  som?: boolean;
};

/** Um aviso guardado, como quem o abriu o acompanha (as medidas da cozinha). */
export interface AvisoGuardado {
  id: string;
  ref: string | null;
  /** O lado cujas telas o mostram. */
  lado: 'nuvem' | 'loja';
  /** Fica nas telas até alguém responder. */
  espera: boolean;
  respondido: boolean;
}
/** O fim de um aviso: quem respondeu e quando; sem `em`, ele só deixa de esperar (ninguém respondeu a tempo). */
export interface FimDoAviso {
  id: string;
  em: number | null;
  por: { id: string | null; nome: string | null } | null;
}

/** De quanto em quanto tempo a gravação do aviso que foi às telas SEM ficar guardado se repete (KDS-R1-47). */
export const REGRAVAR_A_CADA_MS = 15_000;
/**
 * Quantos avisos sem gravar ficam na memória esperando a gravação. É só a proteção da memória (o banco fora por horas): ao
 * passar, o mais antigo sai com o motivo no log — a janela de 12 h (`HORAS_DO_PENDENTE`) é o que vale no dia a dia.
 */
export const MAX_NAO_GUARDADOS = 1000;

/** A linha do aviso como `guardarEMostrar` a monta (o que se grava, e se grava de novo). */
type LinhaDoAviso = typeof alertaKds.$inferInsert & { id: string; tenantId: string };

/** Servidor da loja: onde fica o "já mostrei" dos avisos da nuvem (KDS-R2-10) — a `sync_state` local, que não sincroniza. */
const CHAVE_MOSTRADOS = 'kds_avisos_da_nuvem_mostrados';
/** Quanto o "já mostrei" é lembrado: bem mais que a janela de 3 min em que o aviso que desce ainda vai às telas. */
const LEMBRA_MOSTRADO_MS = 10 * 60_000;

/**
 * OS AVISOS DO KDS GUARDADOS (auditoria do KDS de 11/11/2026, onda 3 — mig 412). Todo aviso que vai ao rodapé das telas
 * passa por aqui: vira uma linha da `alerta_kds` e então vai às telas (`kds.alerta.mostrar` → o gateway → `kds:alerta`).
 *  • O "Ciente" de uma tela grava quem e quando, e tira o aviso das outras (`kds:aviso-ciente`).
 *  • A tela recarregada recupera o urgente que ainda espera o "Ciente" (`pendentes`).
 *  • O histórico de 90 dias (`historico`) é o do LADO da tela: os dois lados rodam o motor dos alertas cadastrados, e cada
 *    um guarda o seu — sem nada em dobro. No servidor da loja entram também os avisos que a nuvem marcou para a loja.
 *  • No servidor da loja, o aviso da nuvem marcado para a loja (o Farol) é mostrado quando a linha desce pelo sync.
 * Guardar nunca impede o aviso de aparecer: sem o banco, ele vai às telas do mesmo jeito (com o motivo no log), e a gravação
 * se repete — de tempo em tempo e no "Ciente", que só responde "feito" com a confirmação gravada (KDS-R1-47).
 */
@Injectable()
export class AlertaKdsService {
  private readonly logger = new Logger('AlertaKds');
  /**
   * Servidor da loja: os avisos da nuvem já mostrados aqui (id → quando), para não repetir a cada volta. Guardado também
   * na `sync_state` local (KDS-R2-10): reiniciar o serviço dentro da janela não manda de novo, com som, o que já foi.
   */
  private mostradosDaNuvem = new Map<string, number>();
  private leuMostrados = false;
  private avisouGravarMostrados = false;
  /** O "já mostrei" mudou e ainda não ficou no banco (a gravação falhou): a volta seguinte grava de novo (KDS-R2-10, rodada 3). */
  private gravacaoPendente = false;
  private conferindo = false;
  /**
   * Os avisos que foram às telas SEM ficar guardados (a gravação falhou — auditoria do KDS, rodada 1 de 03/12/2026,
   * KDS-R1-47): a gravação se repete de tempo em tempo (`regravarNaoGuardados`) e no "Ciente" (`ciente`) — antes o Ciente
   * respondia 404, uma tela dizia "Ciente" e as outras seguiam com o aviso, sem confirmação gravada. Só na memória deste
   * processo porque o que falhou foi justamente o banco; o reinício a perde, e aí o Ciente diz 404 (a tela avisa que não foi
   * registrado).
   */
  private naoGuardados = new Map<string, { linha: LinhaDoAviso; criadoEm: Date }>();
  private regravando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly events: EventEmitter2,
  ) {}

  /** O lado deste processo. */
  static lado(): 'nuvem' | 'loja' {
    return ehServidorLocal() ? 'loja' : 'nuvem';
  }

  /** As linhas que as telas DESTE lado viram (o histórico e os pendentes de cada lado). */
  private doLado() {
    return AlertaKdsService.lado() === 'loja'
      ? sql`(a.lado = 'loja' or (a.lado = 'nuvem' and a.entregar_na_loja))`
      : sql`a.lado = 'nuvem'`;
  }

  /** O aviso de qualquer módulo (o mesmo evento de sempre): guarda e mostra. */
  @OnEvent('kds.alerta.sistema')
  async aoAvisoDoSistema(p: EntradaDoAviso) {
    try {
      await this.guardarEMostrar(p, { soNovo: p?.soNovo === true });
    } catch (e: any) {
      this.logger.error(`aviso do KDS não foi às telas: ${e?.message ?? e}`);
    }
  }

  /**
   * Guarda e mostra. `soNovo` (o Farol, que reenvia o mesmo envio; o agendado do minuto): se a linha já existia, não
   * mostra de novo e devolve 'repetido'. Nunca rejeita por causa do banco: sem gravar, mostra mesmo assim — MENOS com
   * `soGravado` (o Farol, KDS-R1-31): quem reenvia mostra só o que ficou guardado, senão a 2ª entrega (a que guarda) ia
   * às telas outra vez. O efeito acontece quando a gravação diz "novo" (V79).
   */
  async guardarEMostrar(
    p: EntradaDoAviso,
    o: { soNovo?: boolean; soGravado?: boolean } = {},
  ): Promise<{ aviso: AvisoDaTela; situacao: 'novo' | 'repetido' | 'sem_gravar' }> {
    if (!p?.tenantId || !UUID_RE.test(String(p.tenantId))) throw new BadRequestException('Aviso sem empresa.');
    const lado = AlertaKdsService.lado();
    const tipo = ehTipoDeAviso(p.tipo) ? p.tipo : 'loja';
    const linha = {
      id: p.id && UUID_RE.test(p.id) ? p.id : randomUUID(),
      tenantId: p.tenantId,
      unidadeId: p.unidadeId && UUID_RE.test(String(p.unidadeId)) ? String(p.unidadeId) : null,
      tipo,
      origem: (p.origem ? String(p.origem) : ORIGEM_DO_TIPO[tipo]).slice(0, 120),
      titulo: String(p.titulo ?? 'Alerta').slice(0, 200) || 'Alerta',
      detalhe: p.detalhe ? String(p.detalhe).slice(0, 500) : null,
      prioridade: prioridadeDoKds(p.prioridade),
      duracaoSeg: duracaoDoAviso(p.duracaoSeg),
      fica: p.fica === true,
      kdsIds: kdsDoAviso(p.kds),
      // O endereço de uma foto não se corta: passa inteiro, até o tamanho que o envio dá a ele.
      ref: p.ref ? String(p.ref).slice(0, String(p.ref).startsWith(FOTO_CERTA) ? 500 : 120) : null,
      lado,
      entregarNaLoja: lado === 'nuvem' && p.naLoja === true,
    };
    let situacao: 'novo' | 'repetido' | 'sem_gravar' = 'novo';
    let criadoEm: Date = new Date();
    try {
      const [r] = await this.db.insert(alertaKds).values(linha).onConflictDoNothing().returning({ criadoEm: alertaKds.criadoEm });
      if (r) criadoEm = r.criadoEm;
      else situacao = 'repetido';
    } catch (e: any) {
      situacao = 'sem_gravar';
      this.logger.warn(
        `aviso do KDS "${linha.titulo}" vai às telas SEM ficar guardado — a gravação se repete a cada ${REGRAVAR_A_CADA_MS / 1000} s e no "Ciente": ${e?.message ?? e}`,
      );
    }
    const aviso = { ...avisoDaLinha({ ...linha, criadoEm }), ...(p.som === false ? { som: false } : {}) };
    if (situacao === 'repetido' && o.soNovo) return { aviso, situacao };
    if (situacao === 'sem_gravar' && o.soGravado) return { aviso, situacao };
    // KDS-R1-47: o aviso vai às telas mesmo sem o banco, e a gravação dele fica para depois (o "Ciente" só vale gravado).
    if (situacao === 'sem_gravar') this.guardarDepois(linha, criadoEm);
    this.mostrar(linha.tenantId, linha.unidadeId, aviso);
    return { aviso, situacao };
  }

  /** O aviso que foi às telas sem ficar guardado espera a gravação na memória (KDS-R1-47). */
  private guardarDepois(linha: LinhaDoAviso, criadoEm: Date) {
    this.naoGuardados.set(linha.id, { linha, criadoEm });
    while (this.naoGuardados.size > MAX_NAO_GUARDADOS) {
      const [maisAntigo] = this.naoGuardados.keys();
      this.naoGuardados.delete(maisAntigo);
      this.logger.warn(`aviso do KDS ${maisAntigo} saiu da espera da gravação (mais de ${MAX_NAO_GUARDADOS} sem gravar): o "Ciente" dele não vai valer`);
    }
  }

  /** Grava a linha de um aviso que foi às telas sem ficar guardado, com a hora em que ele foi (a janela e a ordem não mudam). */
  private async gravarAvisoNaoGuardado(linha: LinhaDoAviso, criadoEm: Date) {
    await this.db
      .insert(alertaKds)
      .values({ ...linha, criadoEm })
      .onConflictDoNothing(); // a gravação de antes entrou, mas a resposta se perdeu: já está lá
  }

  /**
   * A gravação dos avisos que foram às telas sem ficar guardados, de novo (KDS-R1-47): o aviso guardado volta à tela
   * recarregada (pendentes), entra no histórico e o "Ciente" dele grava e vale nas outras telas. Só deixa a espera quando o
   * banco CONFIRMOU (V142); o banco ainda fora → para a volta (os outros falhariam igual) e tenta na seguinte. Depois das 12 h
   * da janela dos pendentes, sai da espera.
   * ONDE RODA: nos dois lados de propósito — a espera é a memória DESTE processo: cada lado (a nuvem ou o servidor da loja)
   * regrava só os avisos que ELE mandou às telas dele sem conseguir gravar.
   */
  @Interval(REGRAVAR_A_CADA_MS)
  async regravarNaoGuardados() {
    if (this.regravando || !this.naoGuardados.size) return;
    this.regravando = true;
    try {
      const agora = Date.now();
      for (const [id, x] of this.naoGuardados) {
        if (agora - x.criadoEm.getTime() > HORAS_DO_PENDENTE * 3600_000) {
          this.naoGuardados.delete(id);
          continue;
        }
        try {
          await this.gravarAvisoNaoGuardado(x.linha, x.criadoEm);
          this.naoGuardados.delete(id);
        } catch (e: any) {
          this.logger.warn(`${this.naoGuardados.size} aviso(s) do KDS ainda sem ficar guardado(s) — tenta de novo: ${e?.message ?? e}`);
          return;
        }
      }
    } finally {
      this.regravando = false;
    }
  }

  /** Manda às telas da loja (ou da empresa, sem loja) pelo gateway. */
  mostrar(tenantId: string, unidadeId: string | null, aviso: AvisoDaTela) {
    this.events.emit('kds.alerta.mostrar', { tenantId, unidadeId, ...aviso });
  }

  /**
   * Os avisos de um tipo que esperam resposta numa loja, dos DOIS lados (a loja que perdeu ou recuperou o servidor troca de
   * lado com eles abertos), e os de `ids` que já existem, respondidos ou não. Quem abre avisos por chave usa os três métodos
   * daqui: vê o que está aberto, retoma o que continua valendo e encerra o que deixou de valer.
   */
  async doTipo(tenantId: string, unidadeId: string, tipo: TipoDeAviso, ids: readonly string[] = []): Promise<AvisoGuardado[]> {
    const colunas = sql`a.id::text as id, a.ref, a.lado, a.fica as espera, a.ciente_em is not null as respondido`;
    const r: any = await this.db.execute(sql`
      select ${colunas} from alerta_kds a
       where a.tenant_id = ${tenantId}::uuid and a.unidade_id = ${unidadeId}::uuid and a.tipo = ${tipo} and a.fica and a.ciente_em is null
      union
      select ${colunas} from alerta_kds a
       where a.id = any(${`{${ids.filter((id) => UUID_RE.test(id)).join(',')}}`}::uuid[]) and a.tenant_id = ${tenantId}::uuid`);
    return (r.rows ?? r).map((x: any) => ({
      id: String(x.id),
      ref: x.ref ?? null,
      lado: x.lado === 'loja' ? 'loja' : 'nuvem',
      espera: x.espera === true,
      respondido: x.respondido === true,
    }));
  }

  /** O aviso que continua valendo, mas esperava no outro lado (ou tinha saído sem resposta), passa às telas deste. Sem bipe: não é novidade. */
  async retomar(tenantId: string, ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    const lado = AlertaKdsService.lado();
    const r: any = await this.db.execute(sql`
      update alerta_kds a set lado = ${lado}, entregar_na_loja = false, fica = true
       where a.tenant_id = ${tenantId}::uuid and a.id = any(${`{${ids.join(',')}}`}::uuid[]) and a.ciente_em is null and (a.lado <> ${lado} or not a.fica)
       returning a.*`);
    for (const x of r.rows ?? r) this.mostrar(tenantId, x.unidade_id ?? null, { ...avisoDaLinha(x), som: false });
  }

  /** Tira avisos das telas, numa gravação só: o respondido guarda quem e quando, como no "Ciente"; o outro só deixa de esperar. */
  async encerrar(tenantId: string, fins: readonly FimDoAviso[]): Promise<void> {
    if (!fins.length) return;
    const valores = fins.map(
      (f) => sql`(${f.id}::uuid, ${f.em === null ? null : new Date(f.em).toISOString()}::timestamptz, ${f.por?.id ?? null}::uuid, ${f.por?.nome?.slice(0, 120) ?? null}::text)`,
    );
    const r: any = await this.db.execute(sql`
      update alerta_kds a
         set lado = ${AlertaKdsService.lado()}, entregar_na_loja = false, fica = x.em is not null, ciente_em = x.em, ciente_por_id = x.por_id, ciente_por_nome = x.por_nome
        from (values ${sql.join(valores, sql`, `)}) as x(id, em, por_id, por_nome)
       where a.id = x.id and a.tenant_id = ${tenantId}::uuid and a.ciente_em is null
       returning a.id::text as id, a.unidade_id::text as "unidadeId", a.ciente_por_nome as por`);
    for (const x of r.rows ?? r) this.events.emit('kds.alerta.ciente', { tenantId, unidadeId: x.unidadeId ?? null, id: x.id, por: x.por ?? null });
  }

  /**
   * "Ciente" numa tela: grava quem e quando e tira o aviso das outras telas. Idempotente — o segundo toque (outra tela, ou a
   * mesma de novo) responde quem deu o "Ciente" primeiro, sem gravar por cima.
   */
  async ciente(tenantId: string, id: string, ator: { id?: string | null; nome?: string | null }, kdsId?: unknown, unidadeId: string | null = null) {
    if (!UUID_RE.test(String(id))) throw new NotFoundException('Aviso não encontrado.');
    const kds = typeof kdsId === 'string' && UUID_RE.test(kdsId) ? kdsId : null;
    const nome = ator?.nome ? String(ator.nome).slice(0, 120) : null;
    // Rodada 7, MIS-I-14 (ERR-661): a tela de uma loja só dá "Ciente" no aviso dela ou no da empresa inteira.
    const daLoja = sqlUnidadeOuRede('unidade_id', unidadeId);
    const r: any = await this.db.execute(sql`
      update alerta_kds
         set ciente_em = now(), ciente_por_id = ${ator?.id && UUID_RE.test(String(ator.id)) ? String(ator.id) : null}::uuid,
             ciente_por_nome = ${nome}, ciente_kds_id = ${kds}::uuid
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and ciente_em is null ${daLoja}
         and not (tipo = 'medida' and coalesce(ref, '') like ${`${PEDE_A_MEDIDA}%`})
       returning unidade_id, ciente_em, ciente_por_nome`);
    const feito = (r.rows ?? r)[0];
    if (feito) {
      this.events.emit('kds.alerta.ciente', { tenantId, unidadeId: feito.unidade_id ?? null, id, por: feito.ciente_por_nome ?? null });
      return { ok: true, id, cienteEm: new Date(feito.ciente_em).toISOString(), por: feito.ciente_por_nome ?? null, jaEstava: false };
    }
    const j: any = await this.db.execute(sql`
      select ciente_em, ciente_por_nome, tipo, ref from alerta_kds where id = ${id}::uuid and tenant_id = ${tenantId}::uuid ${daLoja}`);
    const ja = (j.rows ?? j)[0];
    if (ja && !ja.ciente_em && soSaiComAMedida(ja))
      throw new ConflictException({ message: 'Este pedido sai da tela quando alguém anota a medida.', code: 'ANOTE_A_MEDIDA' });
    if (!ja) {
      // KDS-R1-47: o aviso foi às telas mas a gravação dele falhou — o Ciente grava o aviso AGORA e então registra a
      // confirmação pelo mesmo caminho (que avisa as outras telas). Antes respondia 404: uma tela dizia "Ciente", as outras
      // seguiam com o aviso e nada ficava gravado. O banco ainda fora → 503: nada foi registrado e a tela mantém o aviso.
      const pendente = this.naoGuardados.get(String(id));
      if (!pendente || pendente.linha.tenantId !== tenantId) throw new NotFoundException('Aviso não encontrado.');
      try {
        await this.gravarAvisoNaoGuardado(pendente.linha, pendente.criadoEm);
      } catch (e: any) {
        this.logger.warn(`"Ciente" no aviso do KDS ${id} não registrado: o aviso ainda não ficou guardado — ${e?.message ?? e}`);
        throw new ServiceUnavailableException('O aviso ainda não ficou guardado no servidor.');
      }
      this.naoGuardados.delete(String(id));
      return this.ciente(tenantId, id, ator, kdsId, unidadeId); // a linha existe agora: grava a confirmação e avisa as telas
    }
    return { ok: true, id, cienteEm: new Date(ja.ciente_em).toISOString(), por: ja.ciente_por_nome ?? null, jaEstava: true };
  }

  /**
   * O urgente que ainda espera o "Ciente" (a tela recarregada recupera): os do lado desta tela, das últimas 12 h.
   * KDS-R2-07: o filtro de QUAL KDS (`kdsId`: o aviso sem lista de KDS ou com este na lista) e dos TIPOS que a tela recebe
   * (`tipos`) vem ANTES do limite — antes a tela descartava depois, e 50 avisos da Fritadeira escondiam o da Chapa.
   * Sem `kdsId`/`tipos` (tela antiga, que não manda), vale o que valia.
   * O pedido de medida da cozinha não sai pela idade: quem o abriu o encerra (a medida, a hora que passou, a rotina desligada).
   */
  async pendentes(tenantId: string, unidadeId: string | null, o: { kdsId?: unknown; tipos?: unknown } = {}): Promise<AvisoDaTela[]> {
    const kds = typeof o.kdsId === 'string' && UUID_RE.test(o.kdsId) ? o.kdsId : null;
    const tipos = Array.isArray(o.tipos) ? [...new Set(o.tipos.filter((t) => ehTipoDeAviso(t)))] : null;
    if (tipos && !tipos.length) return []; // a tela não recebe nenhum tipo guardado
    const r: any = await this.db.execute(sql`
      select a.* from alerta_kds a
       where a.tenant_id = ${tenantId}::uuid
         ${unidadeId ? sql`and (a.unidade_id = ${unidadeId}::uuid or a.unidade_id is null)` : sql``}
         ${kds ? sql`and (a.kds_ids is null or cardinality(a.kds_ids) = 0 or ${kds}::uuid = any(a.kds_ids))` : sql``}
         ${tipos ? sql`and a.tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})` : sql``}
         and a.fica and a.ciente_em is null
         and (a.criado_em > now() - make_interval(hours => ${HORAS_DO_PENDENTE}) or a.tipo = 'medida')
         and ${this.doLado()}
       order by a.criado_em desc, a.id desc
       limit 50`);
    // Ordem ESTÁVEL (KDS-R2-07): com mais de 50 elegíveis e a mesma hora (gravada à mão ou igual vinda do sync), duas
    // leituras podiam devolver conjuntos diferentes — o `id` desempata.
    return (r.rows ?? r).map(avisoDaLinha);
  }

  /**
   * O histórico do lado desta tela: as últimas `horas` (24 por padrão, até os 90 dias guardados), 300 por página.
   * Rodada 4, KDS-R4-10: o filtro da tela (`situacao`: urgentes, sem Ciente, não mostrados) e as contagens vêm ANTES da
   * página, com a régua da tela (o KDS dela e os tipos que ela recebe — a mesma da `situacaoDoAviso` e dos `pendentes`).
   * Antes a página dos 300 mais novos vinha primeiro e a tela filtrava depois: 300 informativos mais novos zeravam o "sem
   * Ciente" com um urgente esperando. `antes` = o id do último aviso da página anterior (ordem estável: hora e id).
   * Sem `kdsId`/`tipos` (tela antiga), todo aviso conta como mostrado — o que valia.
   */
  async historico(
    tenantId: string,
    unidadeId: string | null,
    horas?: unknown,
    o: { kdsId?: unknown; tipos?: unknown; situacao?: unknown; antes?: unknown } = {},
  ) {
    const h = Math.max(1, Math.min(DIAS_GUARDADOS * 24, Math.round(Number(horas) || HORAS_DO_HISTORICO)));
    const kds = typeof o.kdsId === 'string' && UUID_RE.test(o.kdsId) ? o.kdsId : null;
    const tipos = Array.isArray(o.tipos) ? [...new Set(o.tipos.filter((t) => ehTipoDeAviso(t)))] : null;
    const situacao: SituacaoDoHistorico = (SITUACOES_DO_HISTORICO as readonly unknown[]).includes(o.situacao)
      ? (o.situacao as SituacaoDoHistorico)
      : 'todos';
    const antes = typeof o.antes === 'string' && UUID_RE.test(o.antes) ? o.antes : null;
    // O aviso que ESTA tela mostra: o tipo que ela recebe e o KDS dela (sem lista de KDS = todos).
    const recebe = tipos ? (tipos.length ? sql`a.tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})` : sql`false`) : sql`true`;
    const doKds = kds ? sql`(a.kds_ids is null or cardinality(a.kds_ids) = 0 or ${kds}::uuid = any(a.kds_ids))` : sql`true`;
    const mostrado = sql`(${recebe} and ${doKds})`;
    const filtroDa: Record<SituacaoDoHistorico, SQL> = {
      todos: sql`true`,
      // O pedido de medida da cozinha também espera na tela, mas é a rotina do dia: não entra nos urgentes.
      urg: sql`(a.prioridade = 'danger' or (a.fica and a.tipo <> 'medida'))`,
      sem: sql`(${mostrado} and a.fica and a.ciente_em is null)`,
      nao: sql`not ${mostrado}`,
    };
    const base = sql`a.tenant_id = ${tenantId}::uuid
         ${unidadeId ? sql`and (a.unidade_id = ${unidadeId}::uuid or a.unidade_id is null)` : sql``}
         and a.criado_em > now() - make_interval(hours => ${h})
         and ${this.doLado()}`;
    const [c, r]: any[] = await Promise.all([
      this.db.execute(sql`
        select count(*)::int as todos,
               count(*) filter (where ${filtroDa.urg})::int as urg,
               count(*) filter (where ${filtroDa.sem})::int as sem,
               count(*) filter (where ${filtroDa.nao})::int as nao
          from alerta_kds a
         where ${base}`),
      this.db.execute(sql`
        select a.* from alerta_kds a
         where ${base} and ${filtroDa[situacao]}
           ${antes ? sql`and (a.criado_em, a.id) < (select b.criado_em, b.id from alerta_kds b where b.id = ${antes}::uuid and b.tenant_id = ${tenantId}::uuid)` : sql``}
         order by a.criado_em desc, a.id desc
         limit ${POR_PAGINA_DO_HISTORICO + 1}`),
    ]);
    const linhas: any[] = r.rows ?? r;
    const pagina = linhas.slice(0, POR_PAGINA_DO_HISTORICO);
    const contagem = (c.rows ?? c)[0] ?? {};
    return {
      horas: h,
      situacao,
      contagem: { todos: Number(contagem.todos) || 0, urg: Number(contagem.urg) || 0, sem: Number(contagem.sem) || 0, nao: Number(contagem.nao) || 0 },
      // A próxima página: o id do último desta (null = acabou).
      proximo: linhas.length > POR_PAGINA_DO_HISTORICO ? String(pagina[pagina.length - 1].id) : null,
      avisos: pagina.map((x: any) => ({
        ...avisoDaLinha(x),
        ciente: x.ciente_em ? { em: new Date(x.ciente_em).toISOString(), por: x.ciente_por_nome ?? null, kdsId: x.ciente_kds_id ?? null } : null,
      })),
    };
  }

  /**
   * SERVIDOR DA LOJA: o aviso da nuvem marcado para a loja (o Farol, o "Testar" feito na nuvem) chega pela sincronização;
   * aqui ele vai às telas da loja, uma vez. Só os que desceram há até 3 minutos (o urgente mais velho a tela recupera
   * pelos pendentes). Na nuvem não roda.
   */
  @Interval(5000)
  async mostrarOsQueDesceram() {
    if (!ehServidorLocal() || this.conferindo) return;
    this.conferindo = true;
    try {
      // O "já mostrei" guardado PRECISA ter sido lido antes de mostrar (de passagem R2-10-a): com o banco ainda subindo, a
      // 1ª leitura falhava, o mapa ficava vazio para sempre e a volta seguinte mostrava de novo, com som, os avisos dos
      // últimos 3 min. Sem a leitura, esta volta não mostra nada e tenta de novo na próxima.
      if (!this.leuMostrados && !(await this.lerMostrados())) return;
      // A gravação do "já mostrei" que falhou numa volta anterior (rodada 3, KDS-R2-10): só se tentava de novo quando um aviso
      // NOVO descia — numa volta saudável sem novidade o recibo seguia vazio no banco, e o reinício dentro da janela mandava o
      // mesmo aviso outra vez, com som. Agora toda volta refaz a gravação pendente até ela entrar.
      if (this.gravacaoPendente) await this.gravarMostrados();
      const agora = Date.now();
      for (const [id, em] of this.mostradosDaNuvem) if (agora - em > LEMBRA_MOSTRADO_MS) this.mostradosDaNuvem.delete(id);
      // KDS-R1-12: os já mostrados ficam FORA da consulta (antes a volta lia os 50 mais antigos e pulava os mostrados —
      // com 51 na janela, o 51º nunca vinha). Os ids são uuid conferidos: vão como um literal de array, num parâmetro só.
      const ja = [...this.mostradosDaNuvem.keys()].filter((id) => UUID_RE.test(id));
      const r: any = await this.db.execute(sql`
        select a.* from alerta_kds a
         where a.lado = 'nuvem' and a.entregar_na_loja
           and a.criado_em > now() - make_interval(mins => ${MINUTOS_PARA_MOSTRAR_NA_LOJA})
           and a.ciente_em is null
           ${ja.length ? sql`and a.id <> all(${`{${ja.join(',')}}`}::uuid[])` : sql``}
         order by a.criado_em, a.id
         limit 50`);
      let mostrou = false;
      for (const x of r.rows ?? r) {
        const id = String(x.id);
        if (this.mostradosDaNuvem.has(id)) continue;
        this.mostradosDaNuvem.set(id, agora);
        this.mostrar(String(x.tenant_id), x.unidade_id ?? null, avisoDaLinha(x));
        mostrou = true;
      }
      if (mostrou) await this.gravarMostrados();
    } catch (e: any) {
      // Sem a tabela (o `.zip` ainda sem a mig 412) ou o banco fora: tenta na volta seguinte.
      this.logger.warn(`avisos que desceram da nuvem: a conferência falhou (tenta de novo) — ${e?.message ?? e}`);
    } finally {
      this.conferindo = false;
    }
  }

  /**
   * O "já mostrei" que sobreviveu ao reinício (KDS-R2-10). Na `sync_state` LOCAL (chave/valor, criada pelo sync-daemon; não
   * sincroniza): sem a tabela ou ilegível, começa vazio — o pior caso é o que valia antes (mostrar de novo uma vez).
   */
  // Devolve se a leitura TERMINOU (lida, vazia, sem a tabela ou ilegível): só aí `leuMostrados` vale. Erro de conexão (o
  // banco ainda subindo) → false: a volta não mostra nada e lê de novo na próxima (de passagem R2-10-a).
  private async lerMostrados(): Promise<boolean> {
    let r: any;
    try {
      r = await this.db.execute(sql`select valor from sync_state where chave = ${CHAVE_MOSTRADOS}`);
    } catch (e: any) {
      const semTabela = e?.code === '42P01' || e?.cause?.code === '42P01';
      if (!semTabela) return false; // tenta de novo na próxima volta
      this.leuMostrados = true; // sem a tabela (o sync-daemon ainda não a criou): começa vazio
      return true;
    }
    this.leuMostrados = true;
    try {
      const valor = (r.rows ?? r)[0]?.valor;
      const lidos = valor ? JSON.parse(String(valor)) : {};
      const agora = Date.now();
      for (const [id, em] of Object.entries(lidos ?? {})) {
        const quando = Number(em);
        if (UUID_RE.test(id) && Number.isFinite(quando) && agora - quando <= LEMBRA_MOSTRADO_MS) this.mostradosDaNuvem.set(id, quando);
      }
    } catch {
      /* valor ilegível: começa vazio */
    }
    return true;
  }

  // Só deixa de estar pendente quando o banco CONFIRMOU a gravação (a instrução voltou sem erro).
  private async gravarMostrados() {
    this.gravacaoPendente = true;
    try {
      const valor = JSON.stringify(Object.fromEntries(this.mostradosDaNuvem));
      await this.db.execute(sql`
        insert into sync_state (chave, valor) values (${CHAVE_MOSTRADOS}, ${valor})
        on conflict (chave) do update set valor = excluded.valor`);
      this.gravacaoPendente = false;
      this.avisouGravarMostrados = false;
    } catch (e: any) {
      if (!this.avisouGravarMostrados) {
        this.avisouGravarMostrados = true;
        this.logger.warn(`avisos que desceram da nuvem: o "já mostrei" não ficou guardado (um reinício pode mostrar de novo) — ${e?.message ?? e}`);
      }
    }
  }

  /** Guardados por 90 dias: a limpeza roda nos dois lados, em lotes (a exclusão sincroniza). */
  // ONDE RODA: nos DOIS lados (ERR-075) — em lotes; a exclusão sincroniza, e o segundo lado só não acha o que o primeiro apagou.
  @Interval(6 * 3600_000)
  async limpar() {
    try {
      const r: any = await this.db.execute(sql`
        delete from alerta_kds
         where id in (select id from alerta_kds where criado_em < now() - make_interval(days => ${DIAS_GUARDADOS}) limit 5000)`);
      const n = Number(r?.rowCount ?? 0);
      if (n) this.logger.log(`${n} avisos do KDS com mais de ${DIAS_GUARDADOS} dias apagados.`);
    } catch (e: any) {
      this.logger.warn(`limpeza dos avisos do KDS não rodou: ${e?.message ?? e}`);
    }
  }
}
