import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EnviarResumoMarketing } from './dto/marketing-resumo-integracao.dto';
import type { IntegracaoCtxData } from './integracao-token.guard';
import { RECUSA_PROPRIA_DO_ESCOPO } from './ligacao.regras';
import {
  bytesDoCorpo,
  DIAS_DEPOIS_DA_PERMISSAO,
  ESCOPO_DO_RESUMO,
  FORMATOS_DO_RESUMO,
  hashDoResumo,
  instanteNormalizado,
  MESES_GUARDADOS,
  problemasDoResumo,
  TAMANHO_MAXIMO_DO_RESUMO,
  type TipoDoResumo,
} from './marketing-resumo.regras';
import { ProblemaException } from './problema';
import { sqlIso } from './venda-integracao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RESUMO DO MARKETING que o Liame manda (`POST /integracao/marketing/resumo`; PC11a do `docs/plano-mister-marketing.md`;
// mig 541, só nuvem). A primeira escrita do Liame no Regem que não é cupom: o Regem GUARDA o resumo para o Mister ler (PC11b)
// e nunca chama o Liame no meio da conversa (D-PC-12).
//
// A porta é a das outras rotas (o guard: a ligação viva, o token da empresa da linha, a loja e a empresa vivas — V75), com a
// permissão `marketing.resumo.enviar` (sem ela, 403 `permissao-retirada`, D-PC-48). Depois:
//   • o tamanho (até 64 KB, 413 `corpo-grande`) e a versão do formato (422 `formato-nao-suportado`);
//   • o formato, campo a campo, pelo decorador do DTO, com o campo desconhecido RECUSADO (V100: o `whitelist` sozinho descarta
//     calado) — só números agregados, os links do Liame e as sugestões; nada de cliente, comentário, Direct, segredo ou token;
//   • a gravação idempotente pela loja ligada, o tipo e a referência (índice único, V24), vencendo o mais novo pela hora em
//     que o Liame gerou — numa instrução só (`on conflict … do update … where` a guardada é mais velha). A repetição igual
//     responde o que a primeira fez (com `Idempotent-Replayed: true`); a mais velha que a guardada, "ignorado"; a mesma hora
//     com outro conteúdo, 409 `resumo-em-conflito` (V149).
// A rotina diária apaga com 13 meses e 30 dias depois de a loja perder o acesso com a permissão (D-PC-49).

/** Resposta da rota: o resumo como ficou guardado. */
export type ResumoGuardado = {
  id: string;
  tipo: TipoDoResumo;
  referencia: string;
  gerado_em: string;
  recebido_em: string;
  situacao: 'gravado' | 'ignorado';
};

/** Quantos erros do formato vão na resposta (o resto some: a frase não vira um livro). */
const ERROS_NA_RESPOSTA = 12;
/** A rotina apaga em lotes (nunca uma instrução que trave a tabela inteira). */
const LOTE_DA_LIMPEZA = 5_000;
const LOTES_POR_RODADA = 40;
/** Profundidade máxima do corpo antes de conferir (o formato tem 5 níveis). */
const PROFUNDIDADE_MAXIMA = 12;
const CHAVES_PROIBIDAS = new Set(['__proto__', 'constructor', 'prototype']);

const semTabela = (e: any) => (e?.code ?? e?.cause?.code) === '42P01';

/** O caminho e a frase de cada erro do class-validator, achatados ("blocos.plano.formatos.0.formato: …"). */
export function errosDoFormato(erros: readonly ValidationError[], prefixo = ''): string[] {
  const fora: string[] = [];
  for (const e of erros) {
    const caminho = prefixo ? `${prefixo}.${e.property}` : e.property;
    for (const msg of Object.values(e.constraints ?? {})) fora.push(msg.startsWith(`${e.property}:`) ? `${caminho}${msg.slice(e.property.length)}` : `${caminho}: ${msg}`);
    if (e.children?.length) fora.push(...errosDoFormato(e.children, caminho));
  }
  return fora;
}

/** Chave que não pode existir em lugar nenhum do corpo, ou aninhamento fora do formato: a frase, ou nulo. */
function problemaDaForma(v: unknown, nivel = 0): string | null {
  if (nivel > PROFUNDIDADE_MAXIMA) return 'o corpo está aninhado demais';
  if (Array.isArray(v)) {
    for (const x of v) {
      const p = problemaDaForma(x, nivel + 1);
      if (p) return p;
    }
    return null;
  }
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) {
      if (CHAVES_PROIBIDAS.has(k)) return `o campo "${k}" não existe no formato`;
      const p = problemaDaForma((v as any)[k], nivel + 1);
      if (p) return p;
    }
  }
  return null;
}

/**
 * Confere o corpo pelo formato (o DTO, com TODOS os decoradores), recusando o campo desconhecido em qualquer nível. Devolve
 * as frases dos problemas — vazio = vale. Exportado para o teste do formato (sem banco).
 */
export async function conferirFormatoDoResumo(corpo: unknown): Promise<string[]> {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return ['o corpo precisa ser um objeto JSON'];
  const forma = problemaDaForma(corpo);
  if (forma) return [forma];
  const instancia = plainToInstance(EnviarResumoMarketing, corpo);
  const erros = await validate(instancia as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    validationError: { target: false, value: false },
  });
  return errosDoFormato(erros);
}

@Injectable()
export class MarketingResumoIntegracaoService {
  private readonly log = new Logger('IntegracaoMarketing');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  private rows(r: any): any[] {
    return r?.rows ?? r ?? [];
  }

  // ───────────────────────────── POST /integracao/marketing/resumo ─────────────────────────────

  /**
   * Grava (ou reconhece) o resumo. `cru` = o corpo como chegou (`req.rawBody`), para o tamanho. Devolve a resposta e se ela
   * é a repetição de um envio igual.
   */
  async gravar(ctx: IntegracaoCtxData, corpo: unknown, cru?: unknown): Promise<{ corpo: ResumoGuardado; repetido: boolean }> {
    // A permissão: o guard já confere (@Escopos); aqui de novo, para nenhum caminho novo pular a régua.
    const recusa = RECUSA_PROPRIA_DO_ESCOPO[ESCOPO_DO_RESUMO]!;
    if (!ctx.escopos.includes(ESCOPO_DO_RESUMO)) throw new ProblemaException(403, recusa.codigo, recusa.frase);
    // O resumo é por loja ligada (D-PC-42): o acesso da empresa inteira não grava.
    if (!ctx.unidadeId) {
      throw new ProblemaException(403, recusa.codigo, 'O resumo do marketing é por loja: esta credencial não é de uma loja.');
    }
    if (bytesDoCorpo(cru, corpo) > TAMANHO_MAXIMO_DO_RESUMO) {
      throw new ProblemaException(413, 'corpo-grande', `O resumo passa de ${TAMANHO_MAXIMO_DO_RESUMO / 1024} KB: mande só os números de cada bloco.`);
    }
    const formato = (corpo as any)?.formato;
    if (typeof formato === 'number' && Number.isInteger(formato) && !FORMATOS_DO_RESUMO.includes(formato)) {
      throw new ProblemaException(
        422,
        'formato-nao-suportado',
        `Este Regem entende o formato ${FORMATOS_DO_RESUMO.join(', ')} do resumo, não o ${formato}: mande no formato ${FORMATOS_DO_RESUMO[FORMATOS_DO_RESUMO.length - 1]}.`,
      );
    }
    const erros = await conferirFormatoDoResumo(corpo);
    if (erros.length) throw this.formatoInvalido(erros);
    const c = corpo as EnviarResumoMarketing & Record<string, any>;
    const geradoEm = instanteNormalizado(c.gerado_em) as string;
    const cruzados = problemasDoResumo(
      { tipo: c.tipo as TipoDoResumo, referencia: c.referencia, periodo: c.periodo ?? null, blocos: (c.blocos as any) ?? null, aviso: c.aviso ?? null },
      geradoEm,
    );
    if (cruzados.length) throw this.formatoInvalido(cruzados);

    const tipo = c.tipo as TipoDoResumo;
    const hash = hashDoResumo(corpo);
    const aviso = tipo === 'aviso';
    const blocos = aviso ? { aviso: c.aviso } : c.blocos;
    const situacaoAviso = aviso ? String((c.aviso as any).situacao) : null;

    const [g] = this.rows(
      await this.db.execute(sql`
        insert into marketing_resumo as r
          (tenant_id, unidade_id, cliente, ligacao_id, tipo, referencia, periodo_de, periodo_ate, formato, gerado_em, blocos,
           situacao_aviso, conteudo_hash)
        values (${ctx.tenantId}::uuid, ${ctx.unidadeId}::uuid, ${ctx.cliente}, ${ctx.tokenId}::uuid, ${tipo}, ${c.referencia},
                ${aviso ? null : c.periodo!.de}::date, ${aviso ? null : c.periodo!.ate}::date, ${c.formato}::smallint,
                ${geradoEm}::timestamptz, ${JSON.stringify(blocos)}::jsonb, ${situacaoAviso}, ${hash})
        on conflict (tenant_id, unidade_id, cliente, tipo, referencia) do update
           set ligacao_id = excluded.ligacao_id, periodo_de = excluded.periodo_de, periodo_ate = excluded.periodo_ate,
               formato = excluded.formato, gerado_em = excluded.gerado_em, recebido_em = clock_timestamp(),
               blocos = excluded.blocos, situacao_aviso = excluded.situacao_aviso, conteudo_hash = excluded.conteudo_hash,
               sem_permissao_desde = null
         where r.gerado_em < excluded.gerado_em
        returning r.id::text as id, r.tipo, r.referencia, ${sqlIso(sql`r.gerado_em`)} as gerado_em,
                  ${sqlIso(sql`r.recebido_em`)} as recebido_em, (r.xmax = 0) as novo`),
    );
    if (g) {
      await this.auditoria.registrar({
        tenantId: ctx.tenantId,
        unidadeId: ctx.unidadeId,
        atorTipo: 'integracao',
        tipo: 'integracao',
        acao: 'integracao.marketing_resumo_gravado',
        origem: 'integracao',
        entidadeTipo: 'marketing_resumo',
        entidadeId: g.id,
        detalhe: {
          cliente: ctx.cliente,
          prefixo: ctx.prefixo,
          tokenId: ctx.tokenId,
          tipo,
          referencia: c.referencia,
          geradoEm,
          novo: g.novo === true,
          ...(situacaoAviso ? { situacaoAviso } : {}),
        },
      });
      return { corpo: this.resposta(g, 'gravado'), repetido: false };
    }

    // Não gravou: a guardada é igual ou mais nova. Decide pela guardada, lida agora (a instrução acima esperou quem a gravava).
    const [x] = this.rows(
      await this.db.execute(sql`
        select r.id::text as id, r.tipo, r.referencia, ${sqlIso(sql`r.gerado_em`)} as gerado_em,
               ${sqlIso(sql`r.recebido_em`)} as recebido_em, r.conteudo_hash,
               (r.gerado_em = ${geradoEm}::timestamptz) as mesma_hora
          from marketing_resumo r
         where r.tenant_id = ${ctx.tenantId}::uuid and r.unidade_id = ${ctx.unidadeId}::uuid and r.cliente = ${ctx.cliente}
           and r.tipo = ${tipo} and r.referencia = ${c.referencia}`),
    );
    if (!x) throw new Error('marketing_resumo: o conflito não deixou a linha guardada à vista');
    if (x.mesma_hora === true) {
      if (x.conteudo_hash === hash) return { corpo: this.resposta(x, 'gravado'), repetido: true };
      throw new ProblemaException(
        409,
        'resumo-em-conflito',
        `O Regem já tem este resumo (${tipo} ${c.referencia}) gerado em ${x.gerado_em} com outro conteúdo. Gere de novo (a hora nova vence).`,
      );
    }
    return { corpo: this.resposta(x, 'ignorado'), repetido: false };
  }

  private resposta(l: any, situacao: ResumoGuardado['situacao']): ResumoGuardado {
    return { id: l.id, tipo: l.tipo, referencia: l.referencia, gerado_em: l.gerado_em, recebido_em: l.recebido_em, situacao };
  }

  private formatoInvalido(erros: readonly string[]): ProblemaException {
    const vistos = erros.slice(0, ERROS_NA_RESPOSTA);
    const resto = erros.length - vistos.length;
    return new ProblemaException(
      422,
      'formato-invalido',
      `O resumo não segue o formato — ${vistos.join('; ')}${resto > 0 ? ` (e mais ${resto})` : ''}. Nada foi gravado.`,
    );
  }

  // ───────────────────────────── a rotina da guarda (D-PC-49) ─────────────────────────────

  /**
   * Uma vez por dia, só na nuvem: (1) desmarca a loja que voltou a ter o acesso com a permissão; (2) marca a que perdeu
   * (revogou, tirou a permissão, a loja ou a empresa foi apagada) — `sem_permissao_desde`; (3) apaga, em lotes, o que passou
   * de 13 meses pela hora de geração e o que está marcado há mais de 30 dias. Cada passo tem a condição no `where`, com
   * índice (V84). Nunca rejeita (V3). `soDaEmpresa` é só do teste (V32: no CI os arquivos dividem o banco).
   */
  @Cron('0 50 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async limpar(soDaEmpresa?: string): Promise<{ desmarcadas: number; marcadas: number; apagadas: number }> {
    const vazio = { desmarcadas: 0, marcadas: 0, apagadas: 0 };
    if (ehServidorLocal()) return vazio;
    const daEmpresa = typeof soDaEmpresa === 'string' && soDaEmpresa ? sql`and r.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    // O acesso vivo da loja com a permissão: a MESMA régua da porta (V75) — o acesso não revogado nem vencido, a ligação dele
    // não revogada, a loja e a empresa vivas, o acesso da empresa da linha.
    const acessoVivo = sql`exists (
      select 1 from integracao_token_loja t
        join integracao_ligacao l on l.id = t.id and l.tenant_id = t.tenant_id and l.revogado_em is null
        join unidade u on u.id = t.unidade_id and u.tenant_id = t.tenant_id and u.deleted_at is null
        join empresa e on e.id = t.tenant_id and e.deleted_at is null
       where t.tenant_id = r.tenant_id and t.unidade_id = r.unidade_id and t.cliente = r.cliente
         and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
         and ${ESCOPO_DO_RESUMO} = any(t.escopos))`;
    try {
      const des: any = await this.db.execute(sql`
        update marketing_resumo r set sem_permissao_desde = null
         where r.sem_permissao_desde is not null ${daEmpresa} and ${acessoVivo}`);
      const mar: any = await this.db.execute(sql`
        update marketing_resumo r set sem_permissao_desde = clock_timestamp()
         where r.sem_permissao_desde is null ${daEmpresa} and not ${acessoVivo}`);
      let apagadas = 0;
      for (let lote = 0; lote < LOTES_POR_RODADA; lote++) {
        const r: any = await this.db.execute(sql`
          delete from marketing_resumo x
           where x.id in (
             select r.id from marketing_resumo r
              where (r.gerado_em < now() - make_interval(months => ${MESES_GUARDADOS})
                     or r.sem_permissao_desde < now() - make_interval(days => ${DIAS_DEPOIS_DA_PERMISSAO}))
                ${daEmpresa}
              limit ${LOTE_DA_LIMPEZA})`);
        const n = Number(r?.rowCount ?? 0);
        apagadas += n;
        if (n < LOTE_DA_LIMPEZA) break;
      }
      const feito = { desmarcadas: Number(des?.rowCount ?? 0), marcadas: Number(mar?.rowCount ?? 0), apagadas };
      if (feito.marcadas || feito.apagadas) this.log.log(`resumo do marketing: ${feito.marcadas} marcado(s) sem a permissão, ${feito.apagadas} apagado(s)`);
      return feito;
    } catch (e: any) {
      if (!semTabela(e)) this.log.warn(`a guarda do resumo do marketing não rodou: ${e?.code ?? ''} ${e?.message ?? e}`);
      return vazio;
    }
  }
}
