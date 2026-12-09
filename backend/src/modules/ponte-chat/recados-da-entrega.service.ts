// O RECADO DO CLIENTE À ENTREGA NA TELA DA LOJA (F2b da Q9 do `docs/plano-atendente-qualidade.md` — protótipo
// `mockups/regem-chat-ponte-como-whatsapp.html`, vista "Na loja", CH-2 e CH-3, aprovado pelo dono em 09/12/2026 com as
// recomendadas). O atendente do chat do iFood e da 99 grava em `entrega_recado` (mig 571, só nuvem) o recado que não tem
// entregador marcado para receber — hoje é sempre assim no iFood e na 99: a loja despacha pela Eclética (CH-4). O Painel do
// Delivery mostra o recado no pedido, com o som e o "Visto"; o "Quem leva?" mostra o recado dos pedidos escolhidos.
//
//  • A leitura NUNCA rejeita no servidor da loja: a falha da nuvem vira `lido: false` com o motivo, e a tela guarda a última
//    lista lida (V37 — "vazio" não é "não li").
//  • A loja da tela pela MESMA régua da lista do Painel (`sqlUnidadeOuRede` — o pedido do iFood e da 99 pode vir sem loja).
//  • "Visto" é idempotente: o segundo toque (outra tela, a mesma pessoa de novo) devolve quem marcou antes, sem gravar.
//  • O servidor da loja pede à nuvem pela política de rede dele (`chamarANuvem`, V121); a nuvem confere a empresa do
//    colaborador logado lá (`x-regem-empresa`) e quem agiu (colaborador da empresa, pelo id — o nome vem do cadastro).
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { ehServidorLocal } from '../../common/modo';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { chamarANuvem, type Transporte } from '../edge/chamada-a-nuvem';
// A empresa do colaborador logado no servidor da loja (a MESMA conferência da caixa do WhatsApp — `EmpresaDaLojaGuard`).
import { CABECALHO_EMPRESA_DA_LOJA } from '../whatsapp/whatsapp-da-loja.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O recado da madrugada não fica na tela do dia seguinte (o pedido já saiu da tela também). */
export const HORAS_DO_RECADO = 12;
/** Os recados abertos que a tela recebe — a loja vê um punhado por vez; o teto só protege a resposta. */
export const MAX_RECADOS = 50;
const PRAZO_DA_LEITURA_MS = 8_000;
const PRAZO_DO_VISTO_MS = 15_000;

export type RecadoNaLoja = {
  id: string;
  pedidoId: string;
  /** O número do pedido no app (o `display_id`). */
  numero: string | null;
  canal: string;
  texto: string;
  querFalar: boolean;
  criadoEm: string;
};

export type LeituraDosRecados = { lido: true; recados: RecadoNaLoja[] } | { lido: false; recados: RecadoNaLoja[]; motivo: string };

export type RespostaDoVisto = { ok: true; id: string; jaEstava: boolean; vistoEm: string; vistoPor: string | null };

const linhas = (r: any): any[] => (Array.isArray(r) ? r : r?.rows ?? []);
const instante = (v: unknown): string => {
  const d = v instanceof Date ? v : new Date(String(v ?? ''));
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
};

/** Uma linha do banco → o recado que a tela recebe (o instante como instante — V46). */
export function recadoDaLinha(r: any): RecadoNaLoja {
  return {
    id: String(r.id),
    pedidoId: String(r.pedidoId),
    numero: r.numero == null || r.numero === '' ? null : String(r.numero),
    canal: String(r.canal ?? ''),
    texto: String(r.texto ?? ''),
    querFalar: r.querFalar === true,
    criadoEm: instante(r.criadoEm),
  };
}

/** A loja da sessão: a conta sem loja (NIL) não vê recado nenhum — nem os sem loja (fail-closed, como a lista vazia). */
const semLoja = (unidade: string | null) => unidade === NIL_UUID;

/** O corpo do "Visto" na tela: vazio (V158 — o recado vem na rota). */
export function conferirCorpoDoVisto(dto: unknown): void {
  if (dto == null) return;
  if (typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Corpo do "Visto" inválido.');
  const extras = Object.keys(dto);
  if (extras.length) throw new BadRequestException(`Campos que o "Visto" não aceita: ${extras.join(', ')}.`);
}

/** O corpo que o servidor da loja manda à nuvem: `{ id, unidade, atorId, atorPerfil }` e nada mais (V158). */
export function conferirCorpoDoVistoDaLoja(dto: unknown): { id: string; unidade: string | null; atorId: string | null; atorPerfil: string } {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Corpo do "Visto" inválido.');
  const permitidos = new Set(['id', 'unidade', 'atorId', 'atorPerfil']);
  const extras = Object.keys(dto).filter((k) => !permitidos.has(k));
  if (extras.length) throw new BadRequestException(`Campos que o "Visto" não aceita: ${extras.join(', ')}.`);
  const d = dto as Record<string, unknown>;
  if (typeof d.id !== 'string' || !UUID.test(d.id)) throw new NotFoundException('Recado não encontrado.');
  if (d.unidade != null && (typeof d.unidade !== 'string' || !UUID.test(d.unidade))) throw new BadRequestException('Loja inválida.');
  if (d.atorId != null && (typeof d.atorId !== 'string' || !UUID.test(d.atorId))) throw new BadRequestException('Quem marcou é inválido.');
  if (d.atorPerfil != null && typeof d.atorPerfil !== 'string') throw new BadRequestException('O perfil de quem marcou é inválido.');
  return {
    id: d.id,
    unidade: (d.unidade as string | null | undefined) ?? null,
    atorId: (d.atorId as string | null | undefined) ?? null,
    atorPerfil: typeof d.atorPerfil === 'string' ? d.atorPerfil.slice(0, 20) : 'execucao',
  };
}

/** A loja que o servidor da loja pede na leitura: um id válido, ou nenhuma (= todas as do presidente lá). */
export function unidadeDaConsulta(u: unknown): string | null {
  const v = Array.isArray(u) ? u[0] : u;
  return typeof v === 'string' && UUID.test(v) ? v : null;
}

@Injectable()
export class RecadosDaEntregaService {
  private readonly logger = new Logger('RecadosDaEntrega');
  /** Quem leva o pedido à nuvem (o spec troca por um falso). */
  protected transporteDaNuvem: Transporte | undefined;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly auditoria?: AuditoriaService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  // ───────────────────────── a tela ─────────────────────────

  /** Os recados abertos da loja em uso, para o Painel do Delivery. No servidor da loja, pela nuvem — nunca rejeita lá. */
  async abertos(user: AuthUser, unidade: string | null): Promise<LeituraDosRecados> {
    if (semLoja(unidade)) return { lido: true, recados: [] };
    if (unidade && !UUID.test(unidade)) throw new BadRequestException('Loja inválida.');
    if (!ehServidorLocal()) return this.abertosNaEmpresa(user.tenantId, unidade);
    const q = unidade ? `?unidade=${encodeURIComponent(unidade)}` : '';
    const r = await this.naNuvem('GET', `/delivery/recados-da-entrega-da-loja${q}`, user.tenantId, undefined, PRAZO_DA_LEITURA_MS);
    if ('j' in r && r.j && Array.isArray(r.j.recados)) return { lido: true, recados: r.j.recados.map(recadoDaLinha) };
    const motivo = 'j' in r ? 'a nuvem respondeu sem a lista' : r.mensagem ?? r.motivo;
    this.logger.warn(`recados da entrega (empresa ${user.tenantId.slice(0, 8)}): não lidos na nuvem — ${motivo}`);
    return { lido: false, recados: [], motivo: 'Os recados do cliente não foram lidos agora (sem conexão com a nuvem).' };
  }

  /** "Visto" na tela: o recado sai da faixa do pedido. No servidor da loja, pela nuvem. */
  async visto(user: AuthUser, unidade: string | null, id: string, dto: unknown): Promise<RespostaDoVisto> {
    conferirCorpoDoVisto(dto);
    if (typeof id !== 'string' || !UUID.test(id)) throw new NotFoundException('Recado não encontrado.');
    if (semLoja(unidade)) throw new BadRequestException('Sua conta não tem loja: peça ao presidente para ligar você a uma loja.');
    if (unidade && !UUID.test(unidade)) throw new BadRequestException('Loja inválida.');
    if (!ehServidorLocal()) {
      const nome = await this.nomeDe(user.tenantId, user.colaboradorId);
      return this.vistoNaEmpresa(user.tenantId, unidade, id, { id: user.colaboradorId ?? null, nome, perfil: user.categoria }, 'web');
    }
    const corpo = { id, unidade, atorId: UUID.test(String(user.colaboradorId ?? '')) ? user.colaboradorId : null, atorPerfil: user.categoria };
    const r = await this.naNuvem('POST', '/delivery/recados-da-entrega-da-loja/visto', user.tenantId, corpo, PRAZO_DO_VISTO_MS);
    if ('j' in r) return r.j as RespostaDoVisto;
    if (r.status === 404) throw new NotFoundException(r.mensagem ?? 'Recado não encontrado.');
    if (r.status === 400) throw new BadRequestException(r.mensagem ?? 'Pedido inválido.');
    if (r.status === 403) throw new ForbiddenException(r.mensagem ?? 'Sem acesso.');
    if (r.status === 409) throw new ConflictException(r.mensagem ?? 'O recado mudou: atualize a tela.');
    this.logger.warn(`"Visto" do recado ${id.slice(0, 8)}: a nuvem não respondeu — ${r.mensagem ?? r.motivo}`);
    throw new BadGatewayException('A nuvem não respondeu agora. Tente de novo em instantes.');
  }

  // ───────────────────────── na nuvem ─────────────────────────

  /** Os recados abertos da empresa, na loja pedida (a régua da lista do Painel: a loja ou o pedido sem loja). */
  async abertosNaEmpresa(tenantId: string, unidade: string | null): Promise<LeituraDosRecados> {
    if (semLoja(unidade)) return { lido: true, recados: [] };
    const rs = linhas(
      await this.db.execute(sql`
        select r.id, r.pedido_id as "pedidoId", pe.display_id as numero, r.canal, r.texto, r.quer_falar as "querFalar",
               r.criado_em as "criadoEm"
          from entrega_recado r
          join pedido_externo pe on pe.id = r.pedido_id and pe.tenant_id = r.tenant_id
         where r.tenant_id = ${tenantId}::uuid
           and r.visto_em is null
           and r.criado_em > now() - make_interval(hours => ${HORAS_DO_RECADO})
           and pe.status not in ('cancelado', 'concluido')
           ${sqlUnidadeOuRede('pe.unidade_id', unidade)}
         order by r.criado_em desc, r.id
         limit ${MAX_RECADOS}`),
    );
    return { lido: true, recados: rs.map(recadoDaLinha) };
  }

  /**
   * Marca o recado como visto (gravação condicional: só o aberto). O recado de outra empresa, de outra loja ou que não existe
   * = 404; o que já estava visto devolve quem marcou, sem gravar. O sinal de tempo real faz as outras telas relerem.
   */
  async vistoNaEmpresa(
    tenantId: string,
    unidade: string | null,
    id: string,
    ator: { id: string | null; nome: string | null; perfil: string },
    origem: 'web' | 'servidor_loja',
  ): Promise<RespostaDoVisto> {
    if (!UUID.test(id)) throw new NotFoundException('Recado não encontrado.');
    if (semLoja(unidade)) throw new BadRequestException('Sua conta não tem loja: peça ao presidente para ligar você a uma loja.');
    const atorId = ator.id && UUID.test(ator.id) ? ator.id : null;
    const [feito] = linhas(
      await this.db.execute(sql`
        update entrega_recado r
           set visto_em = clock_timestamp(), visto_por = ${atorId}::uuid, visto_por_nome = ${ator.nome}
         where r.id = ${id}::uuid and r.tenant_id = ${tenantId}::uuid and r.visto_em is null
           and exists (select 1 from pedido_externo pe
                        where pe.id = r.pedido_id and pe.tenant_id = r.tenant_id ${sqlUnidadeOuRede('pe.unidade_id', unidade)})
        returning r.id, r.pedido_id as "pedidoId", r.unidade_id as "unidadeId", r.canal, r.visto_em as "vistoEm"`),
    );
    if (!feito) {
      const [antes] = linhas(
        await this.db.execute(sql`
          select r.visto_em as "vistoEm", r.visto_por_nome as "vistoPor"
            from entrega_recado r
            join pedido_externo pe on pe.id = r.pedido_id and pe.tenant_id = r.tenant_id
           where r.id = ${id}::uuid and r.tenant_id = ${tenantId}::uuid ${sqlUnidadeOuRede('pe.unidade_id', unidade)}`),
      );
      if (!antes?.vistoEm) throw new NotFoundException('Recado não encontrado.');
      return { ok: true, id, jaEstava: true, vistoEm: instante(antes.vistoEm), vistoPor: antes.vistoPor ?? null };
    }
    await this.auditoria
      ?.registrar({
        tenantId,
        atorId,
        atorPerfil: ator.perfil,
        tipo: 'delivery',
        acao: 'recado_da_entrega_visto',
        origem,
        unidadeId: feito.unidadeId ?? null,
        entidadeTipo: 'entrega_recado',
        entidadeId: id,
        detalhe: { pedidoId: String(feito.pedidoId), canal: feito.canal },
      })
      .catch((e: any) => this.logger.warn(`auditoria do "Visto" do recado ${id.slice(0, 8)}: ${e?.message ?? e}`));
    // O sinal só (ERR-495): as outras telas da empresa relêem os recados.
    this.events?.emit('entrega.recado', { tenantId, unidadeId: feito.unidadeId ?? null, pedidoId: String(feito.pedidoId), id });
    return { ok: true, id, jaEstava: false, vistoEm: instante(feito.vistoEm), vistoPor: ator.nome };
  }

  /** O "Visto" vindo do servidor da loja: quem marcou é conferido AQUI (colaborador da empresa, ativo); o nome, do cadastro. */
  async vistoVindoDaLoja(tenantId: string, dto: unknown): Promise<RespostaDoVisto> {
    const d = conferirCorpoDoVistoDaLoja(dto);
    let atorId: string | null = d.atorId;
    let nome: string | null = null;
    if (atorId) {
      const [c] = linhas(
        await this.db.execute(
          sql`select nome from colaborador where id = ${atorId}::uuid and tenant_id = ${tenantId}::uuid and status = 'ativo'`,
        ),
      );
      if (c) nome = String(c.nome ?? '') || null;
      else atorId = null;
    }
    return this.vistoNaEmpresa(tenantId, d.unidade, d.id, { id: atorId, nome, perfil: d.atorPerfil }, 'servidor_loja');
  }

  // ───────────────────────── apoio ─────────────────────────

  private async nomeDe(tenantId: string, colaboradorId: string | null | undefined): Promise<string | null> {
    if (!colaboradorId || !UUID.test(colaboradorId)) return null;
    const [c] = linhas(
      await this.db.execute(sql`select nome from colaborador where id = ${colaboradorId}::uuid and tenant_id = ${tenantId}::uuid`),
    );
    return c ? String(c.nome ?? '') || null : null;
  }

  /** Pela política de rede do servidor da loja (V121). Nunca rejeita: a falha vira o motivo. */
  protected async naNuvem(
    metodo: 'GET' | 'POST',
    caminho: string,
    empresa: string,
    corpo: unknown,
    prazoTotalMs: number,
  ): Promise<{ j: any } | { motivo: string; status?: number; mensagem?: string }> {
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) return { motivo: 'sem CLOUD_API/SYNC_TOKEN no servidor da loja' };
    try {
      const { resposta } = await chamarANuvem(`${nuvem}${caminho}`, {
        metodo,
        headers: {
          'x-sync-token': token,
          [CABECALHO_EMPRESA_DA_LOJA]: empresa,
          ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        corpo: corpo !== undefined ? JSON.stringify(corpo) : undefined,
        prazoTotalMs,
        transporte: this.transporteDaNuvem,
      });
      if (!resposta.ok) {
        let mensagem: string | undefined;
        try {
          const j = await resposta.json();
          mensagem = typeof j?.message === 'string' ? j.message.slice(0, 300) : undefined;
        } catch {
          /* sem corpo */
        }
        return { motivo: `HTTP ${resposta.status}`, status: resposta.status, mensagem };
      }
      return { j: await resposta.json() };
    } catch (e: any) {
      return { motivo: e?.message ?? String(e) };
    }
  }
}
