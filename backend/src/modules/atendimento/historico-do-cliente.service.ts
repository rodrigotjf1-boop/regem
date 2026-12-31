import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { ehGestor } from '../../auth/niveis';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { ehServidorLocal } from '../../common/modo';
import { chaveTelefone, formasDaChaveTelefone } from '../../common/telefone-chave';
import { soDaGestaoSql } from '../cardapio/assuntos-do-atendente';
import { sqlEsperaOPagamentoOnline } from '../delivery/deve-materializar';
import { numeroParaOCliente } from '../whatsapp/pedidos-do-robo';
import { COLUNAS_DA_LINHA_DO_CASO } from './numeros.service';
import { nomeDoMotivo, oQueAconteceuNoCaso, reclamacaoDeFato, type LinhaDoCaso } from './numeros';
import { itensDoPedidoDoCaso } from './pedido-do-caso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O HISTÓRICO DO CLIENTE NO CASO (pedido do dono de 31/12/2026: "opção de puxar histórico de pedidos e reclamações do cliente caso tenha";
// protótipo `mockups/regem-atendimento-limpo.html`, AL-12): os pedidos e as reclamações de quem está neste atendimento, na tela e no app.
//
// QUEM é o cliente: o cadastro do pedido ligado (o iFood e a 99 dizem quem é pelo código deles) e, na conversa com telefone de verdade, os
// cadastros daquele número. O telefone do iFood é o 0800 da central e o da 99 é provisório: nunca servem para juntar pessoas (ERR-1868, V161).
// O servidor da loja só guarda os últimos dias (`empresa.mirror_dias`): lá, a resposta vem da nuvem; sem ela, o que a loja tem, dito como tal.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Quantos pedidos e quantas reclamações a lista mostra (os mais novos); o total vem à parte. */
const NA_LISTA = 20;
/** Quantos casos do mesmo cliente entram na conta, no máximo. */
const LIMITE_DE_CASOS = 200;
const LETRAS_DO_RELATO = 200;
/** O histórico é um apoio: a tela não espera a nuvem por muito tempo (a loja responde com o que tem). */
const PRAZO_DA_NUVEM_MS = 6000;
const SEM_TELEFONE_DE_VERDADE = new Set(['ifood', '99food']);

export type PedidoDoHistorico = {
  id: string;
  numero: string | null;
  canal: string;
  tipo: string;
  situacao: string;
  recebidoEm: string;
  total: number;
  /** "2× X-salada", um por linha do pedido, sem as escolhas. */
  itens: string[];
};

export type ReclamacaoDoHistorico = {
  id: string;
  em: string;
  canal: string | null;
  /** O número do pedido reclamado, quando há. */
  numero: string | null;
  tipo: string;
  /** "Faltou item", "Atraso"… (o que a equipe marcou ou a plataforma disse); null = ninguém marcou, vale o tipo do caso. */
  motivo: string | null;
  produtos: string[];
  /** O que o cliente disse (ou o resumo do robô), cortado. */
  texto: string | null;
  situacao: 'aberta' | 'resolvida';
  resolvidaEm: string | null;
};

export type HistoricoDoCliente = {
  /** Fora o pedido deste caso. */
  pedidos: { total: number; lista: PedidoDoHistorico[] };
  /** Fora este caso. */
  reclamacoes: { total: number; lista: ReclamacaoDoHistorico[] };
  /** Os outros atendimentos que não foram reclamação. */
  outrosAtendimentos: number;
  /** No servidor da loja sem a nuvem: só os pedidos dos últimos N dias (o que ele guarda). null = o histórico inteiro. */
  soDosUltimosDias: number | null;
};

/** Quem pergunta: a gestão vê tudo; os outros, sem o recado que é só do responsável (a régua da fila). */
type Quem = { gestao: boolean; colaboradorId: string | null };

const linhasDe = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const listaSql = (v: string[]): SQL => sql.join(v.map((x) => sql`${x}`), sql`, `);
const instante = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();
const cortado = (v: unknown): string | null => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > LETRAS_DO_RELATO ? `${s.slice(0, LETRAS_DO_RELATO - 1).trimEnd()}…` : s;
};
/** "2× X-salada": o nome sem as escolhas (elas vêm no fim, entre parênteses, só no item que as tem). */
const itensResumidos = (gravados: unknown): string[] =>
  itensDoPedidoDoCaso(gravados).map((i) => {
    const m = i.temOpcoes ? /^(.*\S)\s+\([^()]+\)$/.exec(i.descricao) : null;
    return `${String(i.quantidade).replace('.', ',')}× ${m ? m[1] : i.descricao}`;
  });

@Injectable()
export class HistoricoDoClienteService {
  private readonly logger = new Logger('HistoricoDoCliente');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** O histórico de quem está neste caso, na loja em uso (o presidente em "todas as lojas" vê todas). 404 como o caso que não existe. */
  async ler(user: AuthUser, unidade: string | null, id: string): Promise<HistoricoDoCliente> {
    const quem: Quem = { gestao: ehGestor(user.categoria), colaboradorId: user.colaboradorId ?? null };
    if (!ehServidorLocal()) return this.naEmpresa(user.tenantId, unidade, id, quem);
    const daNuvem = UUID_RE.test(String(id ?? '')) ? await this.daNuvem(unidade, id, quem) : null;
    if (daNuvem) return daNuvem;
    const daLoja = await this.naEmpresa(user.tenantId, unidade, id, quem);
    return { ...daLoja, soDosUltimosDias: await this.diasDaLoja(user.tenantId) };
  }

  /** A mesma leitura, já com quem pergunta conferido (o servidor da loja pergunta à nuvem por aqui). */
  async naEmpresa(tenantId: string, unidade: string | null, id: string, quem: Quem): Promise<HistoricoDoCliente> {
    if (!UUID_RE.test(String(id ?? ''))) throw new NotFoundException('Caso não encontrado.');
    const [caso] = linhasDe(
      await this.db.execute(sql`
        select c.telefone, c.canal, c.pedido_id as "pedidoId", p.canal as "pedidoCanal", p.cliente_id as "clienteId", p.cliente_telefone as "pedidoTelefone"
          from atendimento_chamado c
          left join pedido_externo p on p.id = c.pedido_id and p.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.id = ${id}::uuid ${this.foraDoPerfil('c', quem)}`),
    );
    if (!caso) throw new NotFoundException('Caso não encontrado.');

    const formas = this.telefonesDoCliente(caso);
    const clientes = await this.cadastros(tenantId, caso.clienteId ?? null, formas);
    const [pedidos, casos] = await Promise.all([
      this.pedidos(tenantId, unidade, clientes, caso.pedidoId ?? null),
      this.casos(tenantId, unidade, clientes, formas, id, quem),
    ]);
    return { pedidos, ...casos, soDosUltimosDias: null };
  }

  /** O telefone de verdade do cliente, nas formas em que pode estar guardado. Vazio = a conversa e o pedido são de quem não manda o telefone. */
  private telefonesDoCliente(c: { telefone?: unknown; canal?: string | null; pedidoCanal?: string | null; pedidoTelefone?: unknown }): string[] {
    const daConversa = SEM_TELEFONE_DE_VERDADE.has(String(c.canal ?? '')) ? null : c.telefone;
    const doPedido = !c.pedidoCanal || SEM_TELEFONE_DE_VERDADE.has(c.pedidoCanal) ? null : c.pedidoTelefone;
    const chave = chaveTelefone(daConversa) ?? chaveTelefone(doPedido);
    // Menos que um número com DDD não identifica ninguém.
    return chave && chave.length >= 10 ? formasDaChaveTelefone(chave) : [];
  }

  private async cadastros(tenantId: string, doPedido: string | null, formas: string[]): Promise<string[]> {
    const ids = new Set<string>(doPedido ? [String(doPedido)] : []);
    if (formas.length) {
      const r = await this.db.execute(sql`select id from cliente where tenant_id = ${tenantId}::uuid and telefone in (${listaSql(formas)})`);
      for (const l of linhasDe(r)) ids.add(String(l.id));
    }
    return [...ids];
  }

  private async pedidos(tenantId: string, unidade: string | null, clientes: string[], esteId: string | null): Promise<HistoricoDoCliente['pedidos']> {
    if (!clientes.length) return { total: 0, lista: [] };
    const r = linhasDe(
      await this.db.execute(sql`
        select p.id, p.canal, p.tipo, p.status, p.numero, p.display_id as "displayId", p.criado_em as "criadoEm", p.total, p.itens, count(*) over ()::int as "quantos"
          from pedido_externo p
         where p.tenant_id = ${tenantId}::uuid and p.cliente_id in (${listaSql(clientes)})
               ${esteId ? sql`and p.id <> ${esteId}::uuid` : sql``}
               and not ${sqlEsperaOPagamentoOnline('p')} -- o Pix que ninguém pagou nunca chegou à loja (V170)
               ${sqlUnidadeOuRede('p.unidade_id', unidade)}
         order by p.criado_em desc, p.id desc
         limit ${NA_LISTA}`),
    );
    return {
      total: Number(r[0]?.quantos ?? 0),
      lista: r.map((p) => ({
        id: p.id,
        numero: numeroParaOCliente(p),
        canal: p.canal,
        tipo: p.tipo,
        situacao: p.status,
        recebidoEm: instante(p.criadoEm),
        total: Math.round(Number(p.total ?? 0) * 100) / 100,
        itens: itensResumidos(p.itens),
      })),
    };
  }

  private async casos(
    tenantId: string,
    unidade: string | null,
    clientes: string[],
    formas: string[],
    esteId: string,
    quem: Quem,
  ): Promise<Pick<HistoricoDoCliente, 'reclamacoes' | 'outrosAtendimentos'>> {
    if (!clientes.length && !formas.length) return { reclamacoes: { total: 0, lista: [] }, outrosAtendimentos: 0 };
    const doPedido = clientes.length
      ? sql`ch.pedido_id in (select id from pedido_externo where tenant_id = ${tenantId}::uuid and cliente_id in (${listaSql(clientes)}))`
      : sql`false`;
    const doTelefone = formas.length ? sql`(ch.telefone in (${listaSql(formas)}) and coalesce(ch.canal, '') not in ('ifood', '99food'))` : sql`false`;
    const r = linhasDe(
      await this.db.execute(sql`
        select ${COLUNAS_DA_LINHA_DO_CASO}, ch.mensagem, pv.canal as "pedidoCanal", pv.numero as "pedidoSenha", pv.display_id as "pedidoCodigo"
          from atendimento_chamado ch
          left join pedido_externo pv on pv.id = ch.pedido_id and pv.tenant_id = ch.tenant_id
         where ch.tenant_id = ${tenantId}::uuid and ch.id <> ${esteId}::uuid and (${doPedido} or ${doTelefone})
               ${sqlUnidadeOuRede('ch.unidade_id', unidade)} ${this.foraDoPerfil('ch', quem)}
         order by ch.criado_em desc, ch.id desc
         limit ${LIMITE_DE_CASOS}`),
    ) as (LinhaDoCaso & { mensagem: string | null; pedidoCanal: string | null; pedidoSenha: unknown; pedidoCodigo: unknown })[];
    const reclamacoes = r.map((l) => ({ l, o: oQueAconteceuNoCaso(l) })).filter(({ l, o }) => reclamacaoDeFato(l, o));
    return {
      reclamacoes: {
        total: reclamacoes.length,
        lista: reclamacoes.slice(0, NA_LISTA).map(({ l, o }) => ({
          id: l.id,
          em: instante(l.criadoEm),
          canal: l.pedidoCanal ?? l.canal,
          numero: numeroParaOCliente({ displayId: l.pedidoCodigo ?? l.pedidoNumero, numero: l.pedidoSenha }),
          tipo: l.tipo,
          motivo: o.motivo ? nomeDoMotivo(o.motivo) : null,
          produtos: [...new Set(o.produtos.map((p) => p.nome))],
          texto: cortado(l.mensagem),
          situacao: l.status === 'aberto' ? ('aberta' as const) : ('resolvida' as const),
          resolvidaEm: l.resolvidoEm ? instante(l.resolvidoEm) : null,
        })),
      },
      outrosAtendimentos: r.length - reclamacoes.length,
    };
  }

  private foraDoPerfil(apelido: string, quem: Quem): SQL {
    return quem.gestao ? sql`` : sql`and not ${soDaGestaoSql(apelido, quem.colaboradorId)}`;
  }

  // ───────────────────────── o servidor da loja ─────────────────────────

  private async diasDaLoja(tenantId: string): Promise<number> {
    const [l] = linhasDe(await this.db.execute(sql`select mirror_dias as dias from empresa where id = ${tenantId}::uuid`));
    return Number(l?.dias) || 60;
  }

  /** O histórico inteiro, da nuvem. null = ela não respondeu (ou ainda não tem o caso): vale o que a loja guarda, e a resposta diz isso. */
  private async daNuvem(unidade: string | null, id: string, quem: Quem): Promise<HistoricoDoCliente | null> {
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) return null;
    const q = new URLSearchParams({ chamado: id, gestao: quem.gestao ? '1' : '0' });
    if (unidade && UUID_RE.test(unidade)) q.set('unidade', unidade);
    if (quem.colaboradorId) q.set('colaborador', quem.colaboradorId);
    try {
      const res = await fetch(`${nuvem}/atendimento/historico-da-loja?${q}`, {
        headers: { 'x-sync-token': token },
        signal: AbortSignal.timeout(PRAZO_DA_NUVEM_MS),
      });
      if (!res.ok) {
        this.logger.warn(`histórico do cliente: a nuvem respondeu HTTP ${res.status}; vai o que a loja guarda`);
        return null;
      }
      const j: any = await res.json();
      return j && Array.isArray(j.pedidos?.lista) && Array.isArray(j.reclamacoes?.lista) ? (j as HistoricoDoCliente) : null;
    } catch (e: any) {
      this.logger.warn(`histórico do cliente: a nuvem não respondeu (${e?.cause?.code ?? e?.name ?? e}); vai o que a loja guarda`);
      return null;
    }
  }
}
