import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { DRIZZLE, DrizzleDB, resolverSsl } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ClienteDmsId, ClienteMcp, ErroMcp } from '../../dms/integracao-dms';
import { decifrar } from '../../common/cifra-segredo';
import { ehServidorLocal } from '../../common/modo';
import { contandoRecusas } from '../agentes/agentes.contexto';
import { versaoNoAr } from '../integracao-api/hub.regras';
import {
  ConfigOrzuni,
  DESISTIR_DEPOIS_HORAS,
  Desfecho,
  LIMITE_DESCRICAO_IFOOD,
  LIMITE_NOME_IFOOD,
  PERMISSOES_DO_CATALOGO,
  PERMISSOES_ORZUNI,
  RESERVA_MINUTOS,
  TIPOS_DO_CADASTRO,
  chaveDoEnvio,
  desfechoDaRecusa,
  desfechoDoResultado,
  lerConfigOrzuni,
  recuoMinutos,
} from './orzuni.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Uma linha da fila `orzuni_envio` já reservada para este processo. */
type Envio = {
  id: string;
  tenant_id: string;
  unidade_id: string;
  tipo: 'preco_item' | 'status_item' | 'preco_opcao' | 'status_opcao' | 'cadastro_item' | 'codigo_item';
  ref_id: string;
  versao: number;
  tentativas: number;
  /** cadastro_item: os campos que mudaram ({nome, descricao}); codigo_item: o código que o iFood tem ({de}) — mig 400. */
  dados: Record<string, unknown> | null;
};

/**
 * O que mandar à porta (ou por que não mandar). `pedeAcao`: a dispensa é um IMPEDIMENTO que só a loja resolve (o nome acima
 * do limite, o preço zero…) — o iFood fica com o de antes até ela corrigir; o resumo da publicação conta como problema
 * (INT-R1-88). Sem a marca, a dispensa é a esperada (fora do cardápio do iFood, sem código, preço em branco…).
 */
type Chamada = { ferramenta: string; argumentos: Record<string, unknown> } | { dispensar: string; pedeAcao?: true };

export type ResumoDoDespacho = { enviados: number; dispensados: number; adiados: number; desistidos: number };

const LOTE = 50;

/**
 * O ENVIO ao iFood pela porta MCP do Orzuni (R2a; mig 370). A fila é gravada pelos gatilhos do banco na MESMA transação
 * da mudança (a tela da nuvem e o sincronismo da loja entram iguais); aqui ela sai:
 *  • na hora, acordada pelo `pg_notify('orzuni_envio')` (um LISTEN por processo, como `impressao-sinal.service.ts`);
 *  • e pela rotina de 15 s, que pega o que o aviso não acordou (sem LISTEN: pooler, queda) e as novas tentativas.
 * Não é consulta ao iFood: só a fila local, por índice, e só o que pode sair (V84).
 *
 * Cada envio lê o valor NA HORA (edições seguidas viram um envio, com o mais novo) e passa pela régua de "acesso vale"
 * (V75): empresa e loja vivas, ligação viva da loja e o direito `ifood_pelo_orzuni` ligado — senão é DISPENSADO com o
 * motivo, sem chamar a porta. A chave de idempotência é a linha + a versão (`chaveDoEnvio`).
 *
 * Só NUVEM (o servidor da loja não tem as tabelas; a `@Cron` também sobe lá e volta na primeira linha). Desligado sem
 * `ORZUNI_LIGADO=true`: a fila espera, nada se perde. Uma empresa com problema não segura as outras (V25): só a porta
 * fora para DUAS empresas encerra a volta.
 */
@Injectable()
export class OrzuniEnvioService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('OrzuniEnvio');
  /** O fetch das duas pontas (DMS ID e porta) — os testes trocam por um falso. */
  buscar: typeof fetch = fetch;
  private dmsId: { chave: string; cliente: ClienteDmsId } | null = null;
  private ouvinte: Client | null = null;
  private parado = false;
  private falhas = 0;
  private rodando = false;
  private deNovo = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || ehServidorLocal()) return;
    const c = lerConfigOrzuni();
    if (!c.envioLigado) {
      if (process.env.ORZUNI_LIGADO === 'true' && c.motivo) this.log.error(`envio ao Orzuni desligado: ${c.motivo}`);
      return;
    }
    void this.ouvir();
  }

  async onModuleDestroy() {
    this.parado = true;
    await this.ouvinte?.end().catch(() => {});
  }

  // A rotina: pega o que o aviso não acordou e as tentativas adiadas. Também sobe no servidor da loja: volta já.
  @Cron('*/15 * * * * *')
  rotina() {
    if (ehServidorLocal()) return;
    void this.acordar();
  }

  /** Despacha a fila agora. Nunca rejeita (V3). Se já está rodando, roda de novo ao terminar. */
  async acordar(): Promise<void> {
    if (this.rodando) {
      this.deNovo = true;
      return;
    }
    this.rodando = true;
    try {
      // Lote cheio = pode haver mais na fila: segue até esvaziar (com teto, para não prender o processo).
      for (let voltas = 0; voltas < 40 && !this.parado; voltas++) {
        this.deNovo = false;
        const r = await this.processar();
        const vistos = r.enviados + r.dispensados + r.adiados + r.desistidos;
        if (vistos < LOTE && !this.deNovo) break;
      }
    } catch (e: any) {
      this.log.error(`despacho do Orzuni falhou: ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  /**
   * Uma volta do despacho. `tenantIds` restringe às empresas dadas (testes: o CI divide o banco — V32).
   * Devolve quantos foram enviados, dispensados, adiados e desistidos.
   */
  async processar(o: { tenantIds?: string[]; limite?: number } = {}): Promise<ResumoDoDespacho> {
    const resumo: ResumoDoDespacho = { enviados: 0, dispensados: 0, adiados: 0, desistidos: 0 };
    if (ehServidorLocal()) return resumo;
    const cfg = lerConfigOrzuni();
    if (!cfg.envioLigado) return resumo;
    const lote = await this.reservar(o.tenantIds, o.limite ?? LOTE);
    if (!lote.length) return resumo;

    const foraPor = new Set<string>(); // empresas cuja chamada não teve resposta da porta (ou do DMS ID)
    const noLimite = new Map<string, number>(); // ligação → minutos até poder de novo
    for (let i = 0; i < lote.length; i++) {
      const envio = lote[i];
      if (foraPor.size >= 2) {
        // A porta (ou o DMS ID) está fora para duas empresas: devolve o resto à fila, sem gastar tentativa.
        await this.devolver(lote.slice(i));
        resumo.adiados += lote.length - i;
        break;
      }
      try {
        const r = await this.enviarUm(envio, cfg, noLimite);
        resumo[r]++;
        if (r === 'adiados' && this.ultimoFora) foraPor.add(envio.tenant_id);
      } catch (e: any) {
        // Erro do próprio Regem nesta linha (banco, segredo): registra e segue com as outras empresas.
        this.log.error(`envio ${envio.id} (${envio.tipo}): ${e?.message ?? e}`);
        await this.adiar(envio, recuoMinutos(envio.tentativas), `erro no Regem: ${String(e?.message ?? e).slice(0, 200)}`);
        resumo.adiados++;
      }
    }
    return resumo;
  }

  // ── reserva e desfecho na fila ────────────────────────────────────────────────────────────────────────────────

  private async reservar(tenantIds: string[] | undefined, limite: number): Promise<Envio[]> {
    // Lista em SQL: `sql.join` (V31) — o `${lista}` cru vira um parâmetro por item.
    const escopo = tenantIds?.length
      ? sql`and tenant_id in (${sql.join(tenantIds.map((t) => sql`${t}::uuid`), sql`, `)})`
      : sql``;
    const r: any = await this.db.execute(sql`
      update orzuni_envio e
         set situacao = 'enviando',
             reservado_ate = now() + make_interval(mins => ${RESERVA_MINUTOS}),
             tentativas = e.tentativas + 1
       where e.id in (
         select f.id from orzuni_envio f
          where f.situacao in ('pendente', 'enviando')
            and (f.situacao = 'pendente' or f.reservado_ate < now())
            and f.proxima_em <= now() ${escopo}
            -- A troca de código do item vai ANTES do resto do mesmo produto na mesma loja (o preço, a situação e o nome
            -- vão pelo código novo): enquanto ela não sai, eles esperam na fila (a condição no where — V84).
            and (f.tipo = 'codigo_item' or not exists (
                  select 1 from orzuni_envio c
                   where c.unidade_id = f.unidade_id and c.tipo = 'codigo_item' and c.ref_id = f.ref_id
                     and c.situacao in ('pendente', 'enviando')))
          order by f.proxima_em, f.id
          limit ${limite}
          for update of f skip locked)
      returning e.id, e.tenant_id, e.unidade_id, e.tipo, e.ref_id, e.versao, e.tentativas, e.dados`);
    return ((r.rows ?? r) as any[]).map((x) => ({
      ...x,
      versao: Number(x.versao),
      tentativas: Number(x.tentativas),
      dados: x.dados && typeof x.dados === 'object' ? x.dados : null,
    }));
  }

  /** Termina o envio. Se a mudança andou enquanto ele saía (versão nova), volta à fila para mandar o valor novo. */
  private async finalizar(envio: Envio, d: Desfecho) {
    await this.db.execute(sql`
      update orzuni_envio
         set situacao = case when versao = ${envio.versao} then 'feito' else 'pendente' end,
             proxima_em = case when versao = ${envio.versao} then proxima_em else now() end,
             reservado_ate = null,
             enviado_em = now(),
             resultado = ${d.resultado},
             resposta = ${JSON.stringify(d.resposta)}::jsonb,
             ultimo_erro = ${d.erro}
       where id = ${envio.id}`);
  }

  /**
   * O que este envio levava e o iFood NÃO confirmou (INT-R4-06, auditoria de Integrações R4). Com a linha "enviando", o
   * gatilho da 400 troca os `dados` pelos da mudança nova (`excluded.dados`): o nome mudou, o envio do nome recebeu 503,
   * a descrição mudou durante a nova tentativa — e a versão 2 levava SÓ a descrição; o Regem dizia "aplicado" e o iFood
   * ficava com o nome antigo. Ao passar o trabalho para a versão nova SEM a confirmação desta, o que ela levava volta
   * para a linha: no cadastro, os campos (a linha antiga sem a lista = só o nome) SE SOMAM aos da mudança nova; na troca
   * do código, o `de` volta a ser o que o iFood ainda tem (12 → 20 sem confirmação e 20 → 21 no meio = 12 → 21). Só a
   * confirmação (`finalizar` com a mesma versão) limpa os campos. `null` = nada a devolver (preço, situação).
   */
  private emVooSemConfirmacao(envio: Envio): Record<string, unknown> | null {
    if (envio.tipo === 'cadastro_item') {
      const d = envio.dados ?? {};
      return Object.keys(d).length ? d : { nome: true };
    }
    if (envio.tipo === 'codigo_item') {
      const de = String(envio.dados?.de ?? '').trim();
      return de ? { de } : null;
    }
    return null;
  }

  /** Os `dados` da linha ao voltar à fila sem a confirmação desta versão (veja `emVooSemConfirmacao`), em SQL. */
  private dadosSemConfirmacao(versao: unknown, emVoo: unknown) {
    return sql`case
      when orzuni_envio.versao = ${versao} or ${emVoo}::jsonb is null then orzuni_envio.dados
      when orzuni_envio.tipo = 'codigo_item' then ${emVoo}::jsonb
      else (case when orzuni_envio.dados is null or orzuni_envio.dados = '{}'::jsonb then '{"nome": true}'::jsonb
                 else orzuni_envio.dados end) || ${emVoo}::jsonb end`;
  }

  /** Tenta de novo mais tarde (a MESMA chave). Passou do prazo desde a mudança: desiste, com o motivo. */
  private async adiar(envio: Envio, minutos: number, erro: string): Promise<'adiados' | 'desistidos'> {
    const emVoo = this.emVooSemConfirmacao(envio);
    const r: any = await this.db.execute(sql`
      update orzuni_envio
         set situacao = case
               when versao <> ${envio.versao} then 'pendente'
               when marcado_em < now() - make_interval(hours => ${DESISTIR_DEPOIS_HORAS}) then 'desistiu'
               else 'pendente' end,
             proxima_em = case when versao <> ${envio.versao} then now()
                               else now() + make_interval(mins => ${Math.max(1, Math.ceil(minutos))}) end,
             resultado = case when versao = ${envio.versao}
                                and marcado_em < now() - make_interval(hours => ${DESISTIR_DEPOIS_HORAS})
                              then 'erro' else resultado end,
             -- INT-R4-06: sem a confirmação desta versão, o que ela levava não se perde na versão nova.
             dados = ${this.dadosSemConfirmacao(envio.versao, emVoo ? JSON.stringify(emVoo) : null)},
             reservado_ate = null,
             ultimo_erro = ${erro.slice(0, 300)}
       where id = ${envio.id}
      returning situacao`);
    return (r.rows ?? r)[0]?.situacao === 'desistiu' ? 'desistidos' : 'adiados';
  }

  /** Devolve à fila sem gastar a tentativa (a volta parou antes de chegar neles). Sem confirmação: INT-R4-06 também. */
  private async devolver(lote: Envio[]) {
    if (!lote.length) return;
    const linhasDoLote = lote.map((e) => {
      const emVoo = this.emVooSemConfirmacao(e);
      return sql`(${e.id}::uuid, ${e.versao}::int, ${emVoo ? JSON.stringify(emVoo) : null}::jsonb)`;
    });
    await this.db.execute(sql`
      update orzuni_envio
         set situacao = 'pendente', reservado_ate = null, tentativas = greatest(0, orzuni_envio.tentativas - 1),
             proxima_em = now() + make_interval(mins => 1),
             dados = ${this.dadosSemConfirmacao(sql`v.versao`, sql`v.em_voo`)}
        from (values ${sql.join(linhasDoLote, sql`, `)}) as v(id, versao, em_voo)
       where orzuni_envio.id = v.id and orzuni_envio.situacao = 'enviando'`);
  }

  // ── um envio ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** A última falha foi "porta/DMS ID sem resposta" (conta para encerrar a volta). */
  private ultimoFora = false;

  private async enviarUm(
    envio: Envio,
    cfg: ConfigOrzuni,
    noLimite: Map<string, number>,
  ): Promise<keyof ResumoDoDespacho> {
    this.ultimoFora = false;
    // Régua de "acesso vale" (V75), lida NA HORA de mandar.
    const ctx = await this.contexto(envio);
    if (!ctx.empresaViva) return this.dispensar(envio, 'empresa excluída');
    if (!ctx.lojaViva) return this.dispensar(envio, 'loja excluída ou de outra empresa');
    if (!ctx.liberado) return this.dispensar(envio, 'o iFood pelo Orzuni está desligado nesta empresa');
    if (!ctx.ligacao) return this.dispensar(envio, 'a loja não tem ligação viva com o Orzuni');
    const doCadastro = TIPOS_DO_CADASTRO.includes(envio.tipo);
    // O nome, a descrição e o código pedem `catalogo.escrever` na chave da loja no Orzuni (a ligação guarda o que ela
    // deu na troca). Sem ela, nem chama: a porta recusaria todo envio desse tipo.
    if (doCadastro && !ctx.ligacao.permissoes.includes('catalogo.escrever'))
      return this.dispensar(envio, 'a ligação da loja com o Orzuni não tem a permissão de editar o cardápio do iFood (catalogo.escrever): a distribuição registra a chave de novo com ela');
    const espera = noLimite.get(ctx.ligacao.id);
    if (espera !== undefined) return this.adiar(envio, espera, 'limite de chamadas da ligação');

    const chamada = await this.montarChamada(envio);
    if ('dispensar' in chamada) return this.dispensar(envio, chamada.dispensar, chamada.pedeAcao === true);

    let segredo: string;
    try {
      segredo = decifrar(ctx.ligacao.segredo);
    } catch {
      this.log.error(`ligação ${ctx.ligacao.id}: o segredo não abre com a SEGREDOS_CHAVE desta máquina`);
      return this.dispensar(envio, 'o segredo da ligação não abre (registre a chave de novo no console)');
    }

    const mcp = new ClienteMcp({
      endereco: cfg.endereco,
      recurso: cfg.recurso,
      permissoes: doCadastro ? PERMISSOES_DO_CATALOGO : PERMISSOES_ORZUNI,
      dmsId: this.clienteDmsId(cfg),
      ligacao: segredo,
      cliente: { nome: 'regem', versao: versaoNoAr() },
      buscar: contandoRecusas(this.buscar),
      tentativas: 2,
    });
    const argumentos = { ...chamada.argumentos, chaveIdempotencia: chaveDoEnvio(envio) };
    try {
      const dados = await mcp.chamar(chamada.ferramenta, argumentos);
      const d = desfechoDoResultado(dados);
      // Resposta sem a situação: o iFood não confirmou nada — tenta de novo com a mesma chave (INT-R1-18).
      if (d.repetir) {
        await this.anotarUso(ctx.ligacao.id);
        return this.adiar(envio, recuoMinutos(envio.tentativas), d.erro ?? 'resposta sem a situação');
      }
      await this.finalizar(envio, d);
      await this.anotarUso(ctx.ligacao.id);
      await this.auditar(envio, chamada, d);
      return 'enviados';
    } catch (e: any) {
      return this.tratarFalha(envio, chamada, e, ctx.ligacao.id, noLimite);
    }
  }

  private async tratarFalha(
    envio: Envio,
    chamada: { ferramenta: string; argumentos: Record<string, unknown> },
    e: any,
    ligacaoId: string,
    noLimite: Map<string, number>,
  ): Promise<keyof ResumoDoDespacho> {
    if (e instanceof ErroMcp) {
      switch (e.tipo) {
        case 'ferramenta': {
          const d = desfechoDaRecusa(e);
          if (d.repetir) return this.adiar(envio, recuoMinutos(envio.tentativas), d.erro ?? 'recusa temporária');
          await this.finalizar(envio, d);
          await this.auditar(envio, chamada, d);
          return 'enviados';
        }
        case 'ligacao':
          // A loja desfez a ligação no Orzuni: outro token não ajuda. Revoga aqui; só uma chave nova religa.
          await this.db.execute(sql`
            update orzuni_ligacao set revogada_em = now(), revogada_por = 'orzuni', revogada_motivo = 'ligacao-invalida'
             where id = ${ligacaoId} and revogada_em is null`);
          this.log.warn(`ligação ${ligacaoId} recusada pelo Orzuni (ligacao-invalida): revogada aqui`);
          return this.dispensar(envio, 'o Orzuni não reconhece mais a ligação da loja (registre a chave de novo)');
        case 'limite': {
          const seg = Number(e.retryAfter);
          const min = Number.isFinite(seg) && seg > 0 ? seg / 60 : 1;
          noLimite.set(ligacaoId, min);
          return this.adiar(envio, min, 'limite de chamadas do Orzuni');
        }
        case 'indisponivel':
        case 'sem-resposta':
        case 'token':
          this.ultimoFora = true;
          return this.adiar(envio, recuoMinutos(envio.tentativas), `${e.tipo}${e.problema ? ` (${e.problema})` : ''}`);
        case 'recusada':
          // conta-bloqueada, ligacao-suspensa: pode voltar quando a loja religar no Orzuni.
          return this.adiar(envio, Math.max(30, recuoMinutos(envio.tentativas)), `recusada (${e.problema || e.status})`);
        default: {
          // permissão, protocolo, resposta inválida: repetir não resolve — fica registrado.
          this.log.error(`envio ${envio.id}: ${e.message}`);
          const d: Desfecho = { resultado: 'recusado', repetir: false, resposta: { tipo: e.tipo, problema: e.problema || null }, erro: e.message.slice(0, 300) };
          await this.finalizar(envio, d);
          return 'enviados';
        }
      }
    }
    // Falha do DMS ID (ErroDmsId) ou de rede antes da porta.
    this.ultimoFora = true;
    this.log.warn(`envio ${envio.id}: ${e?.message ?? e}`);
    return this.adiar(envio, recuoMinutos(envio.tentativas), String(e?.message ?? e).slice(0, 200));
  }

  private async dispensar(envio: Envio, motivo: string, pedeAcao = false): Promise<'dispensados'> {
    await this.finalizar(envio, { resultado: 'dispensado', repetir: false, resposta: pedeAcao ? { motivo, pedeAcao: true } : { motivo }, erro: null });
    return 'dispensados';
  }

  /** A régua: empresa viva, loja viva e da empresa, direito ligado e a ligação viva da loja. */
  private async contexto(envio: Envio) {
    const r: any = await this.db.execute(sql`
      select (select emp.deleted_at is null from empresa emp where emp.id = ${envio.tenant_id}) as empresa_viva,
             exists (select 1 from unidade u where u.id = ${envio.unidade_id} and u.tenant_id = ${envio.tenant_id}
                       and u.deleted_at is null) as loja_viva,
             exists (select 1 from entitlement e where e.tenant_id = ${envio.tenant_id}
                       and e.modulo = 'ifood_pelo_orzuni' and e.ativo) as liberado,
             (select json_build_object('id', l.id, 'segredo', l.segredo_cifrado, 'permissoes', l.permissoes)
                from orzuni_ligacao l
               where l.unidade_id = ${envio.unidade_id} and l.tenant_id = ${envio.tenant_id} and l.revogada_em is null
               limit 1) as ligacao`);
    const x = (r.rows ?? r)[0] ?? {};
    const lig = typeof x.ligacao === 'string' ? JSON.parse(x.ligacao) : x.ligacao;
    return {
      empresaViva: x.empresa_viva === true,
      lojaViva: x.loja_viva === true,
      liberado: x.liberado === true,
      ligacao: lig?.id
        ? { id: String(lig.id), segredo: String(lig.segredo), permissoes: Array.isArray(lig.permissoes) ? lig.permissoes.map(String) : [] }
        : null,
    };
  }

  /** O que mandar, lido NA HORA (o valor mais novo). Fora das condições: dispensa, com o motivo. */
  private async montarChamada(envio: Envio): Promise<Chamada> {
    if (envio.tipo === 'cadastro_item' || envio.tipo === 'codigo_item') return this.chamadaDoCadastro(envio);
    if (envio.tipo === 'preco_item' || envio.tipo === 'status_item') {
      const r: any = await this.db.execute(sql`
        select p.codigo, p.preco_ifood::text as preco, p.no_ifood, p.deleted_at, p.unidade_id,
               coalesce(jsonb_exists(p.canais_pausados, 'ifood'), false) as pausado_no_ifood,
               p.pausado_estoque,
               exists (select 1 from produto_pausa_estoque pe
                        where pe.produto_id = p.id and pe.unidade_id = ${envio.unidade_id}
                          and pe.pausado and pe.deleted_at is null) as esgotado_na_loja
          from produto p where p.id = ${envio.ref_id} and p.tenant_id = ${envio.tenant_id}`);
      const p = (r.rows ?? r)[0];
      if (!p || p.deleted_at) return { dispensar: 'produto excluído' };
      if (p.unidade_id && String(p.unidade_id) !== envio.unidade_id) return { dispensar: 'produto de outra loja' };
      const codigo = String(p.codigo ?? '').trim();
      if (!codigo) return { dispensar: 'produto sem código PDV' };
      if (!p.no_ifood) {
        if (envio.tipo === 'preco_item') return { dispensar: 'produto marcado fora do cardápio do iFood' };
        // Fora do cardápio do iFood ("Onde vende", mig 399): o item de lá fica PAUSADO — o Regem não apaga item do iFood.
        return { ferramenta: 'item_pausar', argumentos: { codigo_pdv: codigo } };
      }
      if (envio.tipo === 'preco_item') {
        if (p.preco == null) return { dispensar: 'sem preço no iFood (em branco: o Regem não mexe no preço de lá)' };
        const valor = Number(p.preco);
        if (!(valor > 0)) return { dispensar: 'o iFood não aceita item com preço zero', pedeAcao: true };
        return { ferramenta: 'preco_definir', argumentos: { codigo_pdv: codigo, valor } };
      }
      // Pausado no iFood se QUALQUER pausa DO iFood vale: o "Pausado no iFood" (canais_pausados) ou o esgotado do estoque
      // (todas as lojas ou esta). Desde a 399 (R3, "Onde vende"), tirar do balcão e do cardápio digital NÃO pausa no
      // iFood: cada canal se pausa no seu botão (a regra "Ocultar = pausa no iFood" da 371 foi aposentada pelo dono).
      const pausar = p.pausado_no_ifood === true || p.pausado_estoque === true || p.esgotado_na_loja === true;
      return { ferramenta: pausar ? 'item_pausar' : 'item_reativar', argumentos: { codigo_pdv: codigo } };
    }
    const r: any = await this.db.execute(sql`
      select o.codigo_pdv, o.preco_ifood::text as preco, o.esgotado, o.deleted_at,
             coalesce(jsonb_exists(o.canais_pausados, 'ifood'), false) as pausado_no_ifood
        from opcao o where o.id = ${envio.ref_id} and o.tenant_id = ${envio.tenant_id}`);
    const op = (r.rows ?? r)[0];
    if (!op || op.deleted_at) return { dispensar: 'opção excluída' };
    const codigo = String(op.codigo_pdv ?? '').trim();
    if (!codigo) return { dispensar: 'opção sem código PDV' };
    if (envio.tipo === 'preco_opcao') {
      if (op.preco == null) return { dispensar: 'sem preço no iFood (em branco: o Regem não mexe no preço de lá)' };
      return { ferramenta: 'complemento_preco_definir', argumentos: { codigo_pdv: codigo, valor: Number(op.preco) } };
    }
    // Pausado no iFood: o "Em falta" (todos os canais) ou a pausa só do iFood (R3 F3a, mig 403). A pausa só do Regem ou
    // só da 99 não mexe no iFood.
    const pausar = op.esgotado === true || op.pausado_no_ifood === true;
    return { ferramenta: pausar ? 'complemento_pausar' : 'complemento_reativar', argumentos: { codigo_pdv: codigo } };
  }

  /**
   * O nome/descrição (`item_editar`) e a troca do código (`item_codigo_pdv_definir`) — R3 F1b, mig 400. Lidos NA HORA; só
   * produto que está no cardápio do iFood. No nome e na descrição vão SÓ os campos que mudaram (`dados`): a descrição que o
   * Regem nunca teve não apaga a de lá. Acima do limite do iFood não vai (o motivo fica para a tela).
   */
  private async chamadaDoCadastro(envio: Envio): Promise<Chamada> {
    const r: any = await this.db.execute(sql`
      select p.codigo, p.nome, p.descricao, p.no_ifood, p.deleted_at, p.unidade_id
        from produto p where p.id = ${envio.ref_id} and p.tenant_id = ${envio.tenant_id}`);
    const p = (r.rows ?? r)[0];
    if (!p || p.deleted_at) return { dispensar: 'produto excluído' };
    if (p.unidade_id && String(p.unidade_id) !== envio.unidade_id) return { dispensar: 'produto de outra loja' };
    const codigo = String(p.codigo ?? '').trim();
    if (!codigo) return { dispensar: 'produto sem código PDV' };
    if (!p.no_ifood) return { dispensar: 'produto marcado fora do cardápio do iFood' };
    const dados = envio.dados ?? {};
    if (envio.tipo === 'codigo_item') {
      const de = String(dados.de ?? '').trim();
      if (!de) return { dispensar: 'sem o código que o iFood tem' };
      if (de === codigo) return { dispensar: 'o código voltou ao que o iFood já tem' };
      return { ferramenta: 'item_codigo_pdv_definir', argumentos: { codigo_pdv: de, codigo_pdv_novo: codigo } };
    }
    const argumentos: Record<string, unknown> = { codigo_pdv: codigo };
    // Sem a lista dos campos (linha antiga): só o nome — nunca apagar a descrição de lá por engano.
    const vaiNome = dados.nome === true || !Object.keys(dados).length;
    if (vaiNome) {
      const nome = String(p.nome ?? '').trim();
      if (!nome) return { dispensar: 'produto sem nome', pedeAcao: true };
      if (nome.length > LIMITE_NOME_IFOOD)
        return { dispensar: `o nome tem ${nome.length} caracteres e o iFood aceita até ${LIMITE_NOME_IFOOD}: encurte o nome`, pedeAcao: true };
      argumentos.nome = nome;
    }
    if (dados.descricao === true) {
      const descricao = String(p.descricao ?? '').trim();
      if (descricao.length > LIMITE_DESCRICAO_IFOOD)
        return { dispensar: `a descrição tem ${descricao.length} caracteres e o iFood aceita até ${LIMITE_DESCRICAO_IFOOD}: encurte a descrição`, pedeAcao: true };
      argumentos.descricao = descricao;
    }
    return { ferramenta: 'item_editar', argumentos };
  }

  private async anotarUso(ligacaoId: string) {
    await this.db.execute(sql`update orzuni_ligacao set ultimo_uso_em = now() where id = ${ligacaoId}`);
  }

  /** O que foi ao iFood fica no registro da empresa (quem: o sistema; o que a porta respondeu). */
  private async auditar(envio: Envio, chamada: { ferramenta: string; argumentos: Record<string, unknown> }, d: Desfecho) {
    await this.auditoria.registrar({
      tenantId: envio.tenant_id,
      unidadeId: envio.unidade_id,
      atorId: null,
      atorPerfil: 'sistema',
      tipo: 'integracao',
      acao: 'enviou_ao_ifood_pelo_orzuni',
      entidadeTipo: envio.tipo.endsWith('_opcao') ? 'opcao' : 'produto',
      entidadeId: envio.ref_id,
      origem: 'orzuni',
      detalhe: {
        ferramenta: chamada.ferramenta,
        codigoPdv: chamada.argumentos.codigo_pdv,
        valor: chamada.argumentos.valor ?? null,
        ...(chamada.argumentos.codigo_pdv_novo !== undefined ? { codigoNovo: chamada.argumentos.codigo_pdv_novo } : {}),
        ...(chamada.argumentos.nome !== undefined ? { nome: chamada.argumentos.nome } : {}),
        ...(chamada.argumentos.descricao !== undefined ? { descricao: true } : {}),
        resultado: d.resultado,
        antes: d.resposta.antes ?? null,
        depois: d.resposta.depois ?? null,
        codigo: d.resposta.codigo ?? null,
      },
    });
  }

  private clienteDmsId(cfg: ConfigOrzuni): ClienteDmsId {
    const chave = `${cfg.emissor}|${cfg.aplicativo}`;
    if (!this.dmsId || this.dmsId.chave !== chave) {
      this.dmsId = {
        chave,
        cliente: new ClienteDmsId({ emissor: cfg.emissor, aplicativo: cfg.aplicativo, segredo: cfg.segredo, buscar: this.buscar }),
      };
    }
    return this.dmsId.cliente;
  }

  // ── o aviso do banco (LISTEN) ─────────────────────────────────────────────────────────────────────────────────

  private async ouvir() {
    if (this.parado) return;
    const connectionString = process.env.DATABASE_URL;
    const ssl = resolverSsl(connectionString);
    const c = new Client({ connectionString, ...(ssl ? { ssl } : {}) });
    const cair = (motivo: string) => {
      if (this.ouvinte !== c) return;
      this.ouvinte = null;
      c.end().catch(() => {});
      this.reouvir(motivo);
    };
    c.on('error', (e: any) => cair(e?.code ?? e?.message ?? String(e)));
    c.on('end', () => cair('conexão encerrada'));
    c.on('notification', () => void this.acordar());
    try {
      await c.connect();
      await c.query('LISTEN orzuni_envio');
      this.ouvinte = c;
      if (this.falhas) this.log.log('LISTEN orzuni_envio restabelecido');
      this.falhas = 0;
      void this.acordar(); // o que entrou enquanto não ouvíamos
    } catch (e: any) {
      c.end().catch(() => {});
      this.reouvir(e?.message ?? String(e));
    }
  }

  private reouvir(motivo: string) {
    if (this.parado) return;
    this.falhas++;
    const espera = Math.min(60_000, 2_000 * 2 ** Math.min(this.falhas - 1, 5));
    if (this.falhas === 1 || this.falhas % 10 === 0)
      this.log.warn(`LISTEN orzuni_envio indisponível (${motivo}) — a rotina de 15 s segue; nova tentativa em ${espera / 1000}s`);
    setTimeout(() => void this.ouvir(), espera);
  }
}
