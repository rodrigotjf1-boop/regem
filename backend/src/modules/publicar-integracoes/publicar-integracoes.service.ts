import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { ifoodPeloOrzuniLigado } from '../../common/ifood-pelo-orzuni';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { produtosQueNaoFecham } from '../cardapio/etapas-sem-como-fechar';
import { lerRegistroDoGogem, registroDoGogem } from '../gogem/credencial-gogem';
import { GogemPublishService } from '../gogem/gogem-publish.service';
import { CLIENTE_DA_TV } from '../integracao-api/catalogo-integracao';
import { lerConfigOrzuni } from '../orzuni/orzuni.regras';
import { EdgeFlashSyncService } from '../sync/edge-flash-sync.service';
import {
  type CanaisDaLoja,
  ESCOPOS_DO_CARDAPIO,
  publicacaoNoTotem,
  type PublicacaoNoTotem,
  type FilaIfood,
  type LeitorDaPorta,
  type LinhaIntegracao,
  linhaDoGogem,
  linhaDoGogemPublicado,
  linhaDoIfood,
  linhaDoLeitor,
  linhaNaoLida,
  ordenarLinhas,
  oQueDoEnvio,
  podePublicar,
  type ProblemaIfood,
  resumoDoPublicar,
  type SituacaoIntegracoes,
} from './publicar-integracoes.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type ResultadoPublicar = SituacaoIntegracoes & { resumo: string };
export type Ator = { id: string | null; perfil: string; nome?: string | null };

const linhas = (r: any): any[] => (r?.rows ?? r) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Publicar nas integrações" (Cadastros › Cardápio). A situação e o envio moram na NUVEM — a fila do iFood, os
 * registros de aviso e a credencial do GoGeM só existem lá (ERR-108) —; o servidor da loja pede à nuvem com o token
 * de sync dele (V37) e diz "sem conexão" quando não alcança. A loja é a loja em uso (`@UnidadeAtual()`); sem loja
 * ("todas", ou a empresa de loja única), vale a empresa toda.
 */
@Injectable()
export class PublicarIntegracoesService {
  private readonly log = new Logger(PublicarIntegracoesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly gogem: GogemPublishService,
    private readonly auditoria: AuditoriaService,
    // O envio rápido do servidor da loja (módulo global): a pausa do totem sobe ANTES de pedir a publicação à nuvem.
    private readonly flash: EdgeFlashSyncService,
  ) {}

  // ── Portas da tela ──────────────────────────────────────────────────────────────────

  async situacaoDaTela(tenantId: string, unidadeId: string | null): Promise<SituacaoIntegracoes> {
    if (ehServidorLocal()) return this.pelaNuvem<SituacaoIntegracoes>(tenantId, unidadeId, 'GET');
    return this.situacao(tenantId, unidadeId);
  }

  async publicarDaTela(tenantId: string, unidadeId: string | null, ator: Ator): Promise<ResultadoPublicar> {
    const r = ehServidorLocal()
      ? await this.pelaNuvem<ResultadoPublicar>(tenantId, unidadeId, 'POST')
      : await this.publicar(tenantId, unidadeId);
    if (r.semConexao)
      throw new ServiceUnavailableException('Sem conexão com a nuvem agora: publique de novo quando a internet voltar.');
    // A auditoria fica onde a pessoa clicou (no servidor da loja, sobe pelo sincronismo).
    await this.auditoria.registrar({
      tenantId,
      unidadeId,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'integracao',
      acao: 'publicou_nas_integracoes',
      entidadeTipo: 'cardapio',
      entidadeId: null,
      // O que cada destino recebeu de fato (INT-R4-13): `publicacao` só nas linhas que o botão aciona.
      detalhe: { resultados: r.linhas.map((l) => ({ integracao: l.chave, tom: l.tom, ...(l.publicacao ? { publicacao: l.publicacao } : {}) })) },
    });
    return r;
  }

  // ── Na nuvem ────────────────────────────────────────────────────────────────────────

  /**
   * As três fontes, cada uma por si: a que falha vira uma linha "não deu para ler" (com o motivo no log) e as outras
   * seguem — a tela separa "não tem" de "não li" (V37).
   */
  private async fontes(tenantId: string, unidadeId: string | null) {
    const seguro = async <T>(nome: string, p: Promise<T>): Promise<T | 'erro'> => {
      try {
        return await p;
      } catch (e: any) {
        this.log.warn(`publicar nas integrações — ${nome} não lido (empresa ${tenantId}): ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
        return 'erro';
      }
    };
    const [ifood, gogem, leitores] = await Promise.all([
      seguro('iFood', this.filaDoIfood(tenantId, unidadeId)),
      seguro('GoGeM', this.gogemLigado(tenantId, unidadeId)),
      seguro('porta', this.leitoresDaPorta(tenantId, unidadeId)),
    ]);
    const ls: LinhaIntegracao[] = [];
    if (ifood === 'erro') ls.push(linhaNaoLida('ifood', 'iFood'));
    else if (ifood) ls.push(linhaDoIfood(ifood));
    if (gogem === 'erro') ls.push(linhaNaoLida('gogem-erro', 'GoGeM (totem)'));
    if (leitores === 'erro') ls.push(linhaNaoLida('porta-erro', 'Integrações pela porta'));
    return { ls, gogemLigado: gogem === true, leitores: leitores === 'erro' ? [] : leitores };
  }

  /** O que cada integração que usa o cardápio recebe, nesta loja. Só leitura. */
  async situacao(tenantId: string, unidadeId: string | null): Promise<SituacaoIntegracoes> {
    const { ls, gogemLigado, leitores } = await this.fontes(tenantId, unidadeId);
    if (gogemLigado) ls.push(linhaDoGogem());
    for (const l of leitores) ls.push(linhaDoLeitor(l));
    return { linhas: ordenarLinhas(ls), podePublicar: podePublicar(ls, leitores), semConexao: false };
  }

  /**
   * Publica: o GoGeM na hora, e quem lê pela porta recebe o pedido de ler de novo (a MESMA fila dos gatilhos da 316 —
   * o job carimba e avisa, respeitando o intervalo de 1 minuto). O iFood não muda: já vai sozinho.
   */
  async publicar(tenantId: string, unidadeId: string | null): Promise<ResultadoPublicar> {
    const { ls, gogemLigado, leitores } = await this.fontes(tenantId, unidadeId);
    // INT-R1-43: o destino do botão que nem deu para ler (o GoGeM, quem lê pela porta) não recebeu ESTE "Publicar" — é falha
    // dele, nunca "Publicado" nem "nada a fazer" (o aviso da tela sai como erro).
    for (const l of ls) if (l.chave === 'gogem-erro' || l.chave === 'porta-erro') l.publicacao = 'falhou';

    if (gogemLigado) {
      try {
        ls.push(linhaDoGogemPublicado(await this.gogem.publicar(tenantId, unidadeId)));
      } catch (e: any) {
        // O serviço do GoGeM já diz o motivo em palavras (e loga a causa de rede — ERR-239).
        const msg = e instanceof BadRequestException ? String((e.getResponse() as any)?.message ?? e.message) : 'Não foi possível publicar no GoGeM agora.';
        if (!(e instanceof BadRequestException)) this.log.warn(`publicar no GoGeM (empresa ${tenantId}): ${e?.message ?? e}`);
        ls.push(linhaDoGogemPublicado({ erro: msg }));
      }
    }

    // INT-R4-13 (auditoria de Integrações R4): o pedido de ler de novo é o que o "Publicar" faz por quem recebe aviso. Se a
    // gravação não entra, a linha de cada um diz que falhou (antes: verde, "Avisado sozinho…", e o resumo "Publicado nas
    // integrações." com zero marcas na fila).
    const comAviso = leitores.filter((l) => l.comAviso);
    let pedido: boolean | 'falhou' = false;
    if (comAviso.length) {
      try {
        await this.pedirLeituraDeNovo(tenantId, unidadeId);
        pedido = true;
      } catch (e: any) {
        pedido = 'falhou';
        this.log.warn(`pedido de leitura do cardápio (empresa ${tenantId}): ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
      }
    }
    for (const l of leitores) ls.push(linhaDoLeitor(l, l.comAviso ? pedido : false));

    const ordenadas = ordenarLinhas(ls);
    return { linhas: ordenadas, podePublicar: podePublicar(ordenadas, leitores), semConexao: false, resumo: resumoDoPublicar(ordenadas) };
  }

  /** A loja informada pelo servidor da loja é desta empresa (e viva)? Sem loja = a empresa toda. */
  async lojaDaEmpresa(tenantId: string, unidadeId: string | null): Promise<boolean> {
    if (unidadeId == null) return true;
    if (!UUID.test(unidadeId)) return false;
    const r: any = await this.db.execute(sql`
      select 1 from unidade where id = ${unidadeId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`);
    return linhas(r).length > 0;
  }

  // ── As três fontes ──────────────────────────────────────────────────────────────────

  /**
   * A fila do iFood desta loja — só com o envio ligado (`ORZUNI_LIGADO`), o direito da empresa e uma ligação viva.
   * Sem isso, `null` (a linha não aparece). Uma linha por item × tipo × loja (mig 370): a contagem é pequena, e o
   * filtro pela loja usa o índice dela.
   */
  async filaDoIfood(tenantId: string, unidadeId: string | null): Promise<FilaIfood | null> {
    if (!lerConfigOrzuni().envioLigado) return null;
    if (!(await ifoodPeloOrzuniLigado(this.db, tenantId))) return null;
    const lojas = sql`(select u.id from unidade u where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null
                         and (${unidadeId}::uuid is null or u.id = ${unidadeId}::uuid))`;
    const lig: any = await this.db.execute(sql`
      select 1 from orzuni_ligacao l
       where l.tenant_id = ${tenantId}::uuid and l.revogada_em is null and l.unidade_id in ${lojas}
       limit 1`);
    if (!linhas(lig).length) return null;
    // INT-R1-88 (auditoria de Integrações R1, 09/12/2026): o produto com o nome de 112 caracteres não foi ao iFood (a fila
    // dispensou: "encurte o nome") e a linha ficava verde, "Tudo em dia". A dispensa que pede a LOJA (`resposta.pedeAcao`,
    // gravada pelo despachante; as linhas de antes dela, pelo motivo) é problema enquanto o produto segue no cardápio do
    // iFood — corrigido e salvo, a mesma linha da fila volta a "pendente". A dispensa esperada (fora do iFood, sem código,
    // preço em branco) segue fora da conta (V37: bloqueado ≠ em dia).
    const dispensaQuePedeAcao = sql`(e.situacao = 'feito' and e.resultado = 'dispensado'
      and (e.resposta ->> 'pedeAcao' = 'true'
           or e.resposta ->> 'motivo' like '%: encurte o nome'
           or e.resposta ->> 'motivo' like '%: encurte a descrição'
           or e.resposta ->> 'motivo' in ('o iFood não aceita item com preço zero', 'produto sem nome'))
      and exists (select 1 from produto pa where pa.id = e.ref_id and pa.tenant_id = e.tenant_id and pa.deleted_at is null and pa.no_ifood))`;
    const problema = sql`(e.situacao = 'desistiu' or (e.situacao = 'feito' and e.resultado in ('nao_encontrado', 'recusado', 'parcial')) or ${dispensaQuePedeAcao})`;
    const [cont, probs]: any[] = await Promise.all([
      this.db.execute(sql`
        select count(*) filter (where e.situacao in ('pendente', 'enviando'))::int as a_caminho,
               count(*) filter (where ${problema})::int as com_problema
          from orzuni_envio e
         where e.tenant_id = ${tenantId}::uuid and e.unidade_id in ${lojas}`),
      this.db.execute(sql`
        select coalesce(p.nome, o.nome) as nome, e.situacao, e.resultado, e.tipo, e.resposta ->> 'motivo' as motivo
          from orzuni_envio e
          left join produto p on e.tipo in ('preco_item', 'status_item', 'cadastro_item', 'codigo_item') and p.id = e.ref_id
          left join opcao o on e.tipo in ('preco_opcao', 'status_opcao') and o.id = e.ref_id
         where e.tenant_id = ${tenantId}::uuid and e.unidade_id in ${lojas} and ${problema}
         order by coalesce(e.enviado_em, e.marcado_em) desc
         limit 5`),
    ]);
    const c = linhas(cont)[0] ?? {};
    const problemas: ProblemaIfood[] = linhas(probs).map((p) => ({
      nome: p.nome ?? null,
      situacao: p.situacao,
      resultado: p.resultado ?? null,
      // INT-R1-66: o rótulo pelo tipo da operação (cadastro e código não são "pausa").
      oQue: oQueDoEnvio(p.tipo),
      motivo: p.resultado === 'dispensado' && typeof p.motivo === 'string' ? p.motivo : null,
    }));
    return { aCaminho: Number(c.a_caminho ?? 0), comProblema: Number(c.com_problema ?? 0), problemas };
  }

  /**
   * O GoGeM registrou os avisos para esta loja. Desde a fase 4 (24/11/2026, P-7) o "Publicar" só sai assinado para esse
   * registro: o token antigo marcado sozinho não liga mais a linha (ela prometeria um envio que não sai).
   */
  async gogemLigado(tenantId: string, unidadeId: string | null): Promise<boolean> {
    return (await registroDoGogem(this.db, tenantId, unidadeId)) != null;
  }

  /**
   * Quem lê cardápio ou fichas pela porta, nesta loja: token vivo com um desses escopos (a mesma régua da porta — V75:
   * token não revogado nem vencido, empresa e loja vivas), com o registro de aviso dele, se houver. Um por cliente.
   */
  async leitoresDaPorta(tenantId: string, unidadeId: string | null): Promise<LeitorDaPorta[]> {
    const escopos = sql.join(ESCOPOS_DO_CARDAPIO.map((e) => sql`${e}`), sql`, `);
    const r: any = await this.db.execute(sql`
      select t.cliente,
             bool_or(w.token_id is not null and w.pausado_em is null) as com_aviso,
             bool_or(w.pausado_em is not null) as pausado,
             max(w.ultimo_envio_em) as ultimo_aviso
        from integracao_token_loja t
        left join integracao_webhook w on w.token_id = t.id
       where t.tenant_id = ${tenantId}::uuid
         and t.cliente <> 'gogem'
         and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
         and t.escopos && array[${escopos}]::text[]
         and exists (select 1 from empresa e where e.id = t.tenant_id and e.deleted_at is null)
         and (t.unidade_id is null
              or exists (select 1 from unidade u where u.id = t.unidade_id and u.tenant_id = t.tenant_id and u.deleted_at is null))
         and (${unidadeId}::uuid is null or t.unidade_id is null or t.unidade_id = ${unidadeId}::uuid)
       group by t.cliente
       order by t.cliente`);
    return linhas(r).map((l) => ({
      cliente: String(l.cliente),
      comAviso: l.com_aviso === true,
      pausado: l.pausado === true,
      ultimoAviso: l.ultimo_aviso ?? null,
    }));
  }

  /**
   * "Leia de novo": a mesma anotação que os gatilhos da 316 fazem; o job dos avisos carimba e manda. Só conta como feito
   * com as DUAS marcas devolvidas pela gravação (INT-R4-13) — senão rejeita, e a linha diz que não foi.
   */
  async pedirLeituraDeNovo(tenantId: string, unidadeId: string | null): Promise<void> {
    const r: any = await this.db.execute(sql`
      insert into integracao_retrato_mudanca (tenant_id, unidade_id, recurso)
      values (${tenantId}::uuid, ${unidadeId}::uuid, 'catalogo'), (${tenantId}::uuid, ${unidadeId}::uuid, 'fichas')
      returning recurso`);
    const gravadas = linhas(r).map((l) => String(l.recurso));
    if (!gravadas.includes('catalogo') || !gravadas.includes('fichas'))
      throw new Error(`o pedido de ler de novo gravou ${gravadas.length} de 2 marcas`);
  }

  // ── Servidor da loja → nuvem ────────────────────────────────────────────────────────

  /** Pede à nuvem (token de sync). Sem alcançar: `semConexao`, com o motivo no log — nunca "nenhuma integração". */
  async pelaNuvem<T extends SituacaoIntegracoes>(
    tenantId: string,
    unidadeId: string | null,
    metodo: 'GET' | 'POST',
    buscar: typeof fetch = fetch,
  ): Promise<T> {
    // O GoGeM tem até 15 s para responder; a nuvem, um pouco mais.
    const r = await this.chamarNuvem(tenantId, unidadeId, '', metodo, metodo === 'POST' ? 25_000 : 8_000, buscar);
    const motivo = !r.ok ? r.motivo : !Array.isArray(r.corpo?.linhas) ? 'a nuvem respondeu sem as linhas' : null;
    if (motivo != null) {
      this.log.warn(`publicar nas integrações sem a nuvem (${motivo})`);
      return { linhas: [], podePublicar: false, semConexao: true, resumo: '' } as unknown as T;
    }
    return { ...(r as { corpo: any }).corpo, semConexao: false } as T;
  }

  /**
   * A chamada do servidor da loja à nuvem (`/integracoes/loja/publicar<sufixo>`), com o token de sync. A resposta só vale se
   * for da MESMA empresa (a nuvem responde pela empresa do token); o `tenantId` sai do corpo devolvido. Nunca lança.
   */
  private async chamarNuvem(
    tenantId: string,
    unidadeId: string | null,
    sufixo: '' | '/canais' | '/totem',
    metodo: 'GET' | 'POST',
    prazoMs: number,
    buscar: typeof fetch = fetch,
  ): Promise<{ ok: true; corpo: any } | { ok: false; motivo: string }> {
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) return { ok: false, motivo: 'sem CLOUD_API/SYNC_TOKEN no servidor da loja' };
    const q = unidadeId ? `?unidade=${encodeURIComponent(unidadeId)}` : '';
    try {
      const res = await buscar(`${nuvem}/integracoes/loja/publicar${sufixo}${q}`, {
        method: metodo,
        headers: { 'x-sync-token': token, ...(metodo === 'POST' ? { 'content-type': 'application/json' } : {}) },
        ...(metodo === 'POST' ? { body: '{}' } : {}),
        signal: AbortSignal.timeout(prazoMs),
      });
      if (!res.ok) return { ok: false, motivo: `HTTP ${res.status}` };
      const j: any = await res.json();
      if (j?.tenantId !== tenantId) return { ok: false, motivo: 'a nuvem respondeu por outra empresa' };
      const corpo = { ...j };
      delete corpo.tenantId;
      return { ok: true, corpo };
    } catch (e: any) {
      return { ok: false, motivo: String(e?.cause?.code ?? e?.name ?? e?.message ?? e) };
    }
  }

  // ── O totem e a TV na Gestão do catálogo (protótipo `regem-catalogo-totem-tv.html`, TT-1 e TT-3) ──────────────────

  /** As colunas da Gestão: o totem e a TV estão ligados nesta loja? No servidor da loja, pergunta à nuvem (V37). */
  async canaisDaTela(tenantId: string, unidadeId: string | null, buscar: typeof fetch = fetch): Promise<CanaisDaLoja> {
    if (!ehServidorLocal()) return this.canais(tenantId, unidadeId);
    const r = await this.chamarNuvem(tenantId, unidadeId, '/canais', 'GET', 8_000, buscar);
    const ok = (v: unknown) => v === true || v === false || v === null;
    if (!r.ok || !ok(r.corpo?.totem) || !ok(r.corpo?.tv)) {
      this.log.warn(`canais da Gestão do catálogo sem a nuvem (${r.ok ? 'a nuvem respondeu sem o totem e a TV' : r.motivo})`);
      return { totem: null, tv: null, semConexao: true };
    }
    const { totem, tv, naoFecham } = r.corpo;
    return { totem, tv, semConexao: false, ...(naoFecham && typeof naoFecham === 'object' && !Array.isArray(naoFecham) ? { naoFecham } : {}) };
  }

  /** Na nuvem: o registro de avisos do GoGeM (o mesmo do "Publicar") e o token do RegeMBoard com a disponibilidade. */
  async canais(tenantId: string, unidadeId: string | null): Promise<CanaisDaLoja> {
    const [registro, tv] = await Promise.all([
      lerRegistroDoGogem(this.db, tenantId, unidadeId),
      this.tvLigada(tenantId, unidadeId).catch((e: any) => {
        this.log.warn(`a TV da Gestão do catálogo não lida (empresa ${tenantId}): ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
        return null;
      }),
    ]);
    const totem = registro === 'nao_lido' ? null : registro != null;
    if (!totem) return { totem, tv, semConexao: false };
    // O "Esgotado" do totem que não é pausa nem estoque: a etapa sem opções que bastem. A falha não derruba as colunas.
    const naoFecham = await produtosQueNaoFecham(this.db, tenantId, unidadeId).catch((e: any) => {
      this.log.warn(`as etapas sem como fechar não lidas (empresa ${tenantId}): ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
      return undefined;
    });
    return { totem, tv, semConexao: false, ...(naoFecham ? { naoFecham } : {}) };
  }

  /** O GoGeM ligado nesta loja? Nulo: não deu para ler agora. A leitura leve de quem só precisa disso (a segurança dos alimentos). */
  async totemLigado(tenantId: string, unidadeId: string | null): Promise<boolean | null> {
    const registro = await lerRegistroDoGogem(this.db, tenantId, unidadeId);
    return registro === 'nao_lido' ? null : registro != null;
  }

  /**
   * O RegeMBoard ligado nesta loja COM a permissão da disponibilidade (sem ela, a TV nem lê a pausa) — a mesma régua de
   * "acesso vale" da porta (V75): token vivo, empresa e loja vivas.
   */
  async tvLigada(tenantId: string, unidadeId: string | null): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      select exists (
        select 1 from integracao_token_loja t
         where t.tenant_id = ${tenantId}::uuid and t.cliente = ${CLIENTE_DA_TV}
           and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
           and t.escopos @> array['catalogo.disponibilidade.ler']::text[]
           and exists (select 1 from empresa e where e.id = t.tenant_id and e.deleted_at is null)
           and (t.unidade_id is null
                or exists (select 1 from unidade u where u.id = t.unidade_id and u.tenant_id = t.tenant_id and u.deleted_at is null))
           and (${unidadeId}::uuid is null or t.unidade_id is null or t.unidade_id = ${unidadeId}::uuid)
      ) as ligada`);
    return linhas(r)[0]?.ligada === true;
  }

  /**
   * A pausa (ou a edição) do totem vai na hora (TT-3): na nuvem, o mesmo envio do "Publicar" ao GoGeM; no servidor da loja,
   * primeiro sobe o produto (o GoGeM lê o cardápio da NUVEM) e só com a nuvem confirmando pede o envio a ela. O que não
   * chega fica guardado no Regem — o totem pega na leitura de 5 em 5 min — e a resposta diz isso (nunca "publicado").
   */
  async publicarNoTotemDaTela(tenantId: string, unidadeId: string | null, corpo: unknown, buscar: typeof fetch = fetch): Promise<PublicacaoNoTotem> {
    const ids = await this.produtosDoCorpo(tenantId, corpo);
    if (!ehServidorLocal()) return this.publicarNoTotem(tenantId, unidadeId);
    if (!this.flash.ligado) return publicacaoNoTotem('sem_nuvem');
    if (ids.length) {
      const subiu = await this.flash.enviarAgora('produto', ids, 'produto(s) do totem → nuvem');
      if (subiu !== 'enviado' && subiu !== 'nada') return publicacaoNoTotem('nao_subiu');
    }
    const r = await this.chamarNuvem(tenantId, unidadeId, '/totem', 'POST', 25_000, buscar);
    if (!r.ok || typeof r.corpo?.publicado !== 'boolean' || typeof r.corpo?.frase !== 'string') {
      this.log.warn(`publicar no totem sem a nuvem (${r.ok ? 'a nuvem respondeu sem o resultado' : r.motivo})`);
      return publicacaoNoTotem('sem_nuvem');
    }
    return { publicado: r.corpo.publicado, frase: r.corpo.frase, semConexao: false };
  }

  /** Na nuvem: o GoGeM ligado nesta loja recebe o "leia o cardápio agora". */
  async publicarNoTotem(tenantId: string, unidadeId: string | null): Promise<PublicacaoNoTotem> {
    const registro = await lerRegistroDoGogem(this.db, tenantId, unidadeId);
    if (registro === 'nao_lido') return publicacaoNoTotem({ erro: 'o registro do GoGeM não foi lido' });
    if (!registro) return publicacaoNoTotem('sem_totem');
    try {
      return publicacaoNoTotem(await this.gogem.publicar(tenantId, unidadeId));
    } catch (e: any) {
      // O serviço do GoGeM já diz o motivo em palavras (e loga a causa de rede — ERR-239).
      if (!(e instanceof BadRequestException)) this.log.warn(`publicar no totem (empresa ${tenantId}): ${e?.message ?? e}`);
      return publicacaoNoTotem({ erro: String(e?.message ?? e) });
    }
  }

  /**
   * O corpo do "publicar no totem": só `produtoIds` (V158), uma lista de 1 a 500 uuids; os que não são produtos desta
   * empresa saem (V130). A lista só serve ao servidor da loja (o que subir antes); a nuvem publica o cardápio inteiro.
   */
  private async produtosDoCorpo(tenantId: string, corpo: unknown): Promise<string[]> {
    const c = corpo == null ? {} : corpo;
    if (typeof c !== 'object' || Array.isArray(c)) throw new BadRequestException('Corpo inválido: mande { produtoIds: [...] }.');
    const sobra = Object.keys(c).filter((k) => k !== 'produtoIds');
    if (sobra.length) throw new BadRequestException(`Campo não aceito: ${sobra.join(', ')}.`);
    const lista = (c as { produtoIds?: unknown }).produtoIds;
    if (!Array.isArray(lista) || !lista.length || lista.length > 500)
      throw new BadRequestException('Informe os produtos (de 1 a 500) em produtoIds.');
    if (!lista.every((id) => typeof id === 'string' && UUID.test(id))) throw new BadRequestException('Produto inválido em produtoIds.');
    const unicos = [...new Set(lista as string[])];
    // A lista vai como UM literal de array (`{a,b}`): o drizzle abre um array JS em vários parâmetros, e
    // `any(($1, $2)::uuid[])` falha. Os ids já passaram pelo UUID acima: nada de aspas nem vírgula dentro.
    const r: any = await this.db.execute(sql`
      select p.id::text as id from produto p
       where p.tenant_id = ${tenantId}::uuid and p.id = any(${`{${unicos.join(',')}}`}::uuid[])`);
    return linhas(r).map((l) => String(l.id));
  }
}
