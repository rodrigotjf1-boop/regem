import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ClienteDmsId, ClienteMcp, ErroMcp, montarChaveIdempotencia } from '../../dms/integracao-dms';
import { ehServidorLocal } from '../../common/modo';
import { instanteDoCanal } from '../../common/hora-do-canal';
import { ligacaoDaLoja } from './ligacao-da-loja';
import { contandoRecusas } from '../agentes/agentes.contexto';
import { versaoNoAr } from '../integracao-api/hub.regras';
import { lerConfigOrzuni, type ConfigOrzuni } from './orzuni.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * As permissões da PAUSA DA LOJA no iFood (contrato 1.1.0 da porta do Orzuni). Pedidas num cliente PRÓPRIO: as
 * `PERMISSOES_ORZUNI` do preço e da situação dos itens ficam como estão (uma ligação sem `loja.escrever` não quebra o envio
 * de preço por causa da pausa).
 */
export const PERMISSOES_DA_PAUSA: readonly string[] = ['loja.ler', 'loja.escrever'];

/**
 * A pausa que já vale no iFood (a recusa `interrupcao_sobreposta` traz). `inicio` e `fim` são INSTANTES (ISO com Z), lidos por
 * `instanteDoCanal` (ERR-1939): o texto sem fuso é a hora da loja, nunca a do servidor. Nulo = não deu para ler.
 */
export type PausaNoIfood = { id: string; inicio: string | null; fim: string | null; descricao: string | null };

/**
 * O resultado de uma ida ao iFood: feito (com o id da pausa criada), ou a recusa — e se repetir mais tarde pode dar certo. Na
 * criação (ERR-1939), `inicio` e `fim` são os que ficaram GRAVADOS no iFood e `confere` diz se é o horário pedido: false = ficou
 * outro (a loja pode estar aberta); nulo = o Orzuni não leu de volta, ou é a versão de antes, que devolvia o próprio pedido.
 */
export type ResultadoNoIfood =
  | { ok: true; id: string | null; inicio: string | null; fim: string | null; confere: boolean | null }
  | { ok: false; repetir: boolean; erro: string; sobreposta?: PausaNoIfood };

/** A hora que a porta devolveu, como instante em ISO (com Z); o que não dá para ler é nulo (V37). */
const instanteIso = (texto: unknown): string | null => instanteDoCanal(texto)?.toISOString() ?? null;

/** A lista de `interrupcoes_listar`; nulo = a resposta não trouxe a lista ("não li", nunca "nenhuma pausa"). */
const listaDePausas = (v: any): any[] | null => (Array.isArray(v) ? v : Array.isArray(v?.interrupcoes) ? v.interrupcoes : null);

/**
 * A PAUSA DA LOJA NO iFOOD PELO ORZUNI (F5 da pausa por canal): `interrupcao_criar` e `interrupcao_remover` da porta MCP,
 * com a ligação da loja (`orzuni_ligacao`) e a régua de "acesso vale" (V75: empresa viva, loja viva e da empresa, o direito
 * `ifood_pelo_orzuni` ligado, a ligação viva). Só NUVEM. Quem decide QUANDO pausar e reabrir é a rotina da pausa nos canais
 * (`delivery/pausa-nos-canais.service.ts`); aqui só a ida à porta, que nunca rejeita.
 */
@Injectable()
export class OrzuniPausaService {
  private readonly log = new Logger('OrzuniPausa');
  /** O fetch das duas pontas (DMS ID e porta) — os testes trocam por um falso. */
  buscar: typeof fetch = fetch;
  private dmsId: { chave: string; cliente: ClienteDmsId } | null = null;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** O iFood pelo Orzuni pode ser usado nesta instalação (nuvem, `ORZUNI_LIGADO`, credencial do DMS ID completa). */
  ligadoNaInstalacao(): boolean {
    return !ehServidorLocal() && lerConfigOrzuni().envioLigado;
  }

  /** As lojas da empresa com a ligação viva e o direito ligado (as que podem pausar o iFood pelo Regem). */
  async lojasLigadas(tenantId: string): Promise<string[]> {
    if (!this.ligadoNaInstalacao()) return [];
    const r: any = await this.db.execute(sql`
      select l.unidade_id from orzuni_ligacao l
        join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id and u.deleted_at is null
       where l.tenant_id = ${tenantId}::uuid and l.revogada_em is null
         and exists (select 1 from entitlement e where e.tenant_id = l.tenant_id and e.modulo = 'ifood_pelo_orzuni' and e.ativo)
         and exists (select 1 from empresa emp where emp.id = l.tenant_id and emp.deleted_at is null)`);
    return ((r.rows ?? r) as any[]).map((x) => String(x.unidade_id));
  }

  /** A ligação viva da loja, lida NA HORA (V75); `null` com o motivo quando não vale. */
  private ligacao(tenantId: string, unidadeId: string): Promise<{ segredo: string } | { motivo: string }> {
    return ligacaoDaLoja(this.db, tenantId, unidadeId, this.log);
  }

  private cliente(
    cfg: ConfigOrzuni,
    segredo: string,
    o: { permissoes?: readonly string[]; tentativas?: number; tempoLimiteMs?: number } = {},
  ): ClienteMcp {
    const chave = `${cfg.emissor}|${cfg.aplicativo}`;
    if (!this.dmsId || this.dmsId.chave !== chave)
      this.dmsId = { chave, cliente: new ClienteDmsId({ emissor: cfg.emissor, aplicativo: cfg.aplicativo, segredo: cfg.segredo, buscar: this.buscar }) };
    return new ClienteMcp({
      endereco: cfg.endereco,
      recurso: cfg.recurso,
      permissoes: o.permissoes ?? PERMISSOES_DA_PAUSA,
      dmsId: this.dmsId.cliente,
      ligacao: segredo,
      cliente: { nome: 'regem', versao: versaoNoAr() },
      buscar: contandoRecusas(this.buscar),
      tentativas: o.tentativas ?? 2,
      ...(o.tempoLimiteMs ? { tempoLimiteMs: o.tempoLimiteMs } : {}),
    });
  }

  /**
   * A LOJA NO iFOOD AGORA (05/12/2026 — o `consultar_loja` com aplicativo = iFood, quando o cliente pergunta se a loja está
   * aberta no iFood): `loja_status_ler` (o painel: `status.aberta` é o `available` do iFood) e `interrupcoes_listar` (as pausas
   * com início e fim), juntas, com a ligação da loja lida na hora (V75) e só `loja.ler` no token. Tem gente esperando: uma
   * tentativa e 4 s por chamada (V106; o prazo total fica com quem chama). Nunca rejeita: sem ligação ou sem o painel → null;
   * as pausas que não vieram → `pausas: null` (a leitura fala só do aberta/fechada). O início e o fim de cada pausa saem como
   * instantes (ERR-1939). A conferência da pausa aplicada (`PausaNosCanaisService.conferirAplicadas`) lê a loja por aqui também.
   */
  async situacaoAgora(tenantId: string, unidadeId: string): Promise<{ painel: unknown; pausas: unknown[] | null } | null> {
    const cfg = lerConfigOrzuni();
    if (ehServidorLocal() || !cfg.envioLigado) return null;
    try {
      const lig = await this.ligacao(tenantId, unidadeId);
      if ('motivo' in lig) return null;
      const c = this.cliente(cfg, lig.segredo, { permissoes: ['loja.ler'], tentativas: 1, tempoLimiteMs: 4000 });
      const [painel, pausas] = await Promise.all([
        c.chamar('loja_status_ler', {}, { leitura: true }),
        c.chamar('interrupcoes_listar', {}, { leitura: true }).then(
          (v: any) => listaDePausas(v)?.map((p) => (p && typeof p === 'object' ? { ...p, inicio: instanteIso(p.inicio), fim: instanteIso(p.fim) } : p)) ?? null,
          () => null,
        ),
      ]);
      return painel && typeof painel === 'object' ? { painel, pausas } : null;
    } catch (e: any) {
      this.log.warn(`situação da loja no iFood (loja ${unidadeId}): ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * O HORÁRIO DA SEMANA da loja no iFood ("Arrumar nos aplicativos", mig 646): `loja_horarios_ler`, só com `loja.ler`. O Orzuni não tem
   * ferramenta para mudá-lo: quem muda é a loja, no Portal. Nunca rejeita: sem ligação ou sem resposta → null.
   */
  async horarioDaSemana(tenantId: string, unidadeId: string): Promise<unknown | null> {
    const cfg = lerConfigOrzuni();
    if (ehServidorLocal() || !cfg.envioLigado) return null;
    try {
      const lig = await this.ligacao(tenantId, unidadeId);
      if ('motivo' in lig) return null;
      return (await this.cliente(cfg, lig.segredo, { permissoes: ['loja.ler'], tentativas: 1, tempoLimiteMs: 8000 }).chamar('loja_horarios_ler', {}, { leitura: true })) ?? null;
    } catch (e: any) {
      this.log.warn(`horário da loja no iFood (loja ${unidadeId}): ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * Pausa a loja no iFood de `inicio` a `fim`. A chave de idempotência sai da pausa do Regem E do início: o Orzuni recusa a
   * mesma chave com outro pedido (`chave_reutilizada`), e cada tentativa nova começa "agora". A repetição da MESMA chamada
   * (o cliente MCP repete a queda) leva a mesma chave; a criação repetida de verdade cai em `interrupcao_sobreposta` com a
   * pausa que já é nossa (quem chama a reconhece pela descrição).
   *
   * O início e o fim vão como INSTANTES (ISO com Z): é o Orzuni que os converte para a hora da loja, a única que o iFood entende
   * (ERR-1939). Se o iFood recusar o "agora", o Orzuni repete com um minuto à frente: o início gravado pode ficar até ~1 min depois.
   */
  criar(tenantId: string, unidadeId: string, p: { inicio: Date; fim: Date; descricao: string; chave: readonly (string | number)[] }) {
    const inicio = p.inicio.toISOString();
    return this.chamar(tenantId, unidadeId, 'interrupcao_criar', {
      inicio,
      fim: p.fim.toISOString(),
      descricao: p.descricao.slice(0, 200),
      chaveIdempotencia: montarChaveIdempotencia('regem-pausa-ifood', ...p.chave, inicio),
    });
  }

  /**
   * As pausas da loja no iFood AGORA (INT-R1-72, auditoria de Integrações R1 d8e23ffe): `interrupcoes_listar` (`[{ id,
   * descricao, inicio, fim }]`) com a ligação da loja lida na hora (V75) — a reabertura confere por aqui se a pausa cuja
   * resposta se perdeu ficou no iFood. Nunca rejeita: a falha volta como as outras idas (`repetir`); a resposta sem a lista
   * é falha, nunca "nenhuma pausa" (V37).
   */
  async pausasDaLoja(tenantId: string, unidadeId: string): Promise<{ ok: true; pausas: PausaNoIfood[] } | { ok: false; repetir: boolean; erro: string }> {
    const cfg = lerConfigOrzuni();
    if (ehServidorLocal() || !cfg.envioLigado)
      return { ok: false, repetir: false, erro: 'O iFood pelo Orzuni não está ligado nesta instalação.' };
    const lig = await this.ligacao(tenantId, unidadeId);
    if ('motivo' in lig) return { ok: false, repetir: false, erro: lig.motivo };
    try {
      const v: any = await this.cliente(cfg, lig.segredo).chamar('interrupcoes_listar', {}, { leitura: true });
      const lista = listaDePausas(v);
      if (!lista) {
        this.log.warn(`interrupcoes_listar (loja ${unidadeId}): a resposta veio sem a lista`);
        return { ok: false, repetir: true, erro: 'O Orzuni respondeu sem a lista de pausas — o Regem confere de novo.' };
      }
      return {
        ok: true,
        pausas: lista
          .filter((i) => i && typeof i === 'object' && i.id != null)
          .map((i) => ({ id: String(i.id), inicio: instanteIso(i.inicio), fim: instanteIso(i.fim), descricao: i.descricao ?? null })),
      };
    } catch (e: any) {
      const r = this.recusa('interrupcoes_listar', e);
      return { ok: false, repetir: r.ok ? true : r.repetir, erro: r.ok ? 'O Orzuni não respondeu agora — o Regem tenta de novo.' : r.erro };
    }
  }

  /** Reabre: remove a pausa pelo id (já removida = sucesso, no contrato do Orzuni). */
  remover(tenantId: string, unidadeId: string, interrupcaoId: string) {
    return this.chamar(tenantId, unidadeId, 'interrupcao_remover', {
      interrupcao_id: interrupcaoId,
      chaveIdempotencia: montarChaveIdempotencia('regem-pausa-ifood-remover', interrupcaoId),
    });
  }

  private async chamar(tenantId: string, unidadeId: string, ferramenta: string, argumentos: Record<string, unknown>): Promise<ResultadoNoIfood> {
    const cfg = lerConfigOrzuni();
    if (ehServidorLocal() || !cfg.envioLigado)
      return { ok: false, repetir: false, erro: 'O iFood pelo Orzuni não está ligado nesta instalação.' };
    const lig = await this.ligacao(tenantId, unidadeId);
    if ('motivo' in lig) return { ok: false, repetir: false, erro: lig.motivo };
    try {
      const dados: any = await this.cliente(cfg, lig.segredo).chamar(ferramenta, argumentos);
      return {
        ok: true,
        id: dados?.interrupcao_id != null ? String(dados.interrupcao_id) : null,
        inicio: instanteIso(dados?.inicio),
        fim: instanteIso(dados?.fim),
        confere: typeof dados?.confere === 'boolean' ? dados.confere : null,
      };
    } catch (e: any) {
      return this.recusa(ferramenta, e);
    }
  }

  private recusa(ferramenta: string, e: any): ResultadoNoIfood {
    if (!(e instanceof ErroMcp)) {
      this.log.warn(`${ferramenta}: ${e?.message ?? e}`);
      return { ok: false, repetir: true, erro: 'O Orzuni não respondeu agora — o Regem tenta de novo.' };
    }
    const d: any = e.dados && typeof e.dados === 'object' ? e.dados : {};
    switch (e.tipo) {
      case 'ferramenta': {
        const codigo = String(d.codigo ?? '');
        if (codigo === 'interrupcao_sobreposta') {
          const i = d.interrupcao && typeof d.interrupcao === 'object' ? d.interrupcao : null;
          // Sem dizer QUAL pausa já vale lá, não se sabe se ela segura a loja: é incerto, e a rotina tenta de novo (ERR-1939).
          if (!i?.id) return { ok: false, repetir: true, erro: 'O iFood disse que já há uma pausa nesse horário, mas não mostrou qual — o Regem tenta de novo.' };
          return {
            ok: false,
            repetir: false,
            erro: 'O iFood já tem uma pausa nesse horário.',
            sobreposta: { id: String(i.id), inicio: instanteIso(i.inicio), fim: instanteIso(i.fim), descricao: i.descricao ?? null },
          };
        }
        if (codigo === 'interrupcao_duracao_invalida') return { ok: false, repetir: false, erro: 'O iFood pausa de 1 minuto a 7 dias.' };
        const frase = e.frase.trim().startsWith('{') ? '' : e.frase.trim();
        return { ok: false, repetir: d.pode_repetir === true || e.podeRepetir, erro: frase || `O iFood recusou (${codigo || 'sem código'}).` };
      }
      case 'permissao':
        // Sem `loja.escrever` a ferramenta nem aparece: "não encontrada" (contrato 1.1.0).
        return { ok: false, repetir: false, erro: 'A chave da loja no Orzuni não tem a permissão de pausar a loja (loja.escrever).' };
      case 'ligacao':
        return { ok: false, repetir: false, erro: 'O Orzuni não reconhece mais a ligação da loja — a distribuição registra a chave de novo.' };
      case 'recusada':
        return { ok: false, repetir: true, erro: 'A conta da loja no Orzuni está suspensa ou sem iFood agora.' };
      case 'limite':
      case 'indisponivel':
      case 'sem-resposta':
      case 'token':
        return { ok: false, repetir: true, erro: 'O Orzuni não respondeu agora — o Regem tenta de novo.' };
      default:
        this.log.error(`${ferramenta}: ${e.message}`);
        return { ok: false, repetir: false, erro: 'O Orzuni recusou o pedido de pausa.' };
    }
  }
}
