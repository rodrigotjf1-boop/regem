import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { hojeISO } from '../../../common/data';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { conferirProposta, ErroProblema, type Proposta } from '../../../dms/integracao-dms';
import { linhas, lojasDaEmpresa, semOsDados, type Executor } from '../../compras-prontas/compras-prontas.comum';
import type { IntegracaoCtxData } from '../../integracao-api/integracao-token.guard';
import { CABECALHO_LIGACAO_NO_NODE, LIGACAO_INVALIDA } from '../../integracao-api/ligacao.regras';
import { ProblemaException } from '../../integracao-api/problema';
import { envioAssinado } from './assinatura';
import { lerLinhas, type Linha } from './banco';
import { CATALOGO_DE_FORA, doTipo, ehSistemaDeFora, ehTipoDeFora, type SistemaDeFora, type TipoDeFora } from './catalogo';
import { lerProposta, oQueFazerCom, type Lido } from './contas';

// A PORTA DAS SUGESTÕES: o que os outros sistemas da DMS viram, conferido e guardado (`POST /integracao/mister/propostas` e `/encerrar`).
//
// A ordem das conferências: a chave do recurso (404, no middleware) → token, ligação, permissão e limite por minuto (o guarda) → a assinatura → 60 por hora → a
// forma, a empresa, o catálogo e o prazo (`conferirProposta`, do pacote comum) → os fatos do tipo → o produto do cardápio → gravar. Nenhuma recusa grava a
// sugestão, e a que o pacote manda anotar vira só uma contagem para a DMS. O que chega nunca avisa ninguém: quem decide é a conferência de cada minuto.

export const POR_HORA = 60;
export const ABERTAS_POR_LOJA = 20;

/** O que o guarda entrega, e o pedido como chegou. */
export interface Envio {
  cabecalhos: Record<string, unknown>;
  corpoCru: Buffer | string | undefined;
}
export type RespostaDoEnvio = { id: string; situacao: 'aberta' | 'fechada'; repetida: boolean };

const ASSINATURA = 'A assinatura não confere: assine o corpo como ele vai, com o segredo da ligação, e mande na hora (até 5 minutos).';
const SO_PELA_LIGACAO = 'Esta rota só aceita a ligação do DMS ID (o cabeçalho DMS-Ligacao): o token colado não assina o envio.';
const problema = (status: number, tipo: ConstructorParameters<typeof ProblemaException>[1], frase: string, espera?: number) => new ProblemaException(status, tipo, frase, espera);
const regra = (frase: string) => problema(422, 'regra-invalida', frase);

@Injectable()
export class PortaDasSugestoesService {
  private readonly logger = new Logger('SugestoesDeFora');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ─── Receber ───────────────────────────────────────────────────────────────

  async receber(ctx: IntegracaoCtxData, corpo: unknown, envio: Envio, agora = new Date()): Promise<RespostaDoEnvio> {
    const sistema = this.conferirEnvio(ctx, envio, agora);
    await this.contarDaHora(ctx);
    const lojas = ctx.unidadeId ? [ctx.unidadeId] : (await lojasDaEmpresa(this.db, ctx.tenantId)).map((l) => l.id);
    const c = conferirProposta(corpo, { catalogo: CATALOGO_DE_FORA, produto: sistema, empresa: ctx.tenantId, lojas, agora });
    if (!c.ok) {
      if (c.anotar) await this.anotar(sistema, corpo as Proposta, c.problema);
      throw c.problema;
    }
    const p = c.proposta;
    if (envio.cabecalhos['webhook-id'] !== p.numero) throw problema(400, 'parametro-invalido', 'O webhook-id é o numero da sugestão: os dois têm de ser iguais.');
    const tipo = p.tipo as TipoDeFora;
    const lojaId = p.loja ?? ctx.unidadeId ?? null;
    if (!lojaId && doTipo(tipo).pedeLoja) throw regra('Diga a loja: esta situação é sempre de uma loja.');
    const lido = lerProposta(tipo, p, lojaId, agora);
    if (!lido.ok) throw regra(lido.frase);
    const produtoId = tipo === 'cardapio.item_fora_do_ar' ? await this.oProduto(ctx.tenantId, lojaId!, String(lido.conteudo.fatos.produto_codigo)) : undefined;
    return repetirNoImpasse(() => this.db.transaction((tx) => this.guardar(tx, { ctx, sistema, tipo, lojaId, p, lido, produtoId, agora })));
  }

  /** A situação acabou do lado de lá. A chave que não existe, a de outra loja e a já fechada respondem igual. */
  async encerrar(ctx: IntegracaoCtxData, corpo: unknown, envio: Envio, agora = new Date()): Promise<{ encerrada: true }> {
    const sistema = this.conferirEnvio(ctx, envio, agora);
    const { chave, motivo } = lerEncerrar(corpo);
    await this.db.execute(sql`
      update sugestao_de_fora s set situacao = 'encerrada', motivo = ${motivo}, fechada_em = ${agora.toISOString()}::timestamptz, mexida_em = ${agora.toISOString()}::timestamptz
       where s.tenant_id = ${ctx.tenantId}::uuid and s.produto = ${sistema} and s.chave = ${chave} and s.situacao = 'aberta'
         and ${ctx.unidadeId ? sql`s.unidade_id = ${ctx.unidadeId}::uuid` : sql`true`}`);
    return { encerrada: true };
  }

  /** O sistema e a assinatura. O guarda já conferiu o token, a ligação e a permissão. */
  private conferirEnvio(ctx: IntegracaoCtxData, envio: Envio, agora: Date): SistemaDeFora {
    if (ctx.via !== 'ligacao') throw problema(401, 'ligacao-invalida', `${LIGACAO_INVALIDA} ${SO_PELA_LIGACAO}`);
    if (!ehSistemaDeFora(ctx.cliente)) throw problema(403, 'escopo-insuficiente', 'Este sistema não manda sugestões ao Mister.');
    const ligacao = envio.cabecalhos[CABECALHO_LIGACAO_NO_NODE];
    if (!envioAssinado(typeof ligacao === 'string' ? ligacao.trim() : null, envio.cabecalhos, envio.corpoCru, agora)) throw problema(401, 'token-invalido', ASSINATURA);
    return ctx.cliente;
  }

  /** 60 por hora em cada ligação, contadas no banco: vale entre os processos da API. */
  private async contarDaHora(ctx: IntegracaoCtxData): Promise<void> {
    const [l] = linhas(
      await this.db.execute(sql`
        insert into integracao_limite as lim (chave, inicio, chamadas) values (${`sug:${ctx.tokenId}`}, now(), 1)
        on conflict (chave) do update
          set inicio = case when lim.inicio <= now() - interval '1 hour' then now() else lim.inicio end,
              chamadas = case when lim.inicio <= now() - interval '1 hour' then 1 else lim.chamadas + 1 end
        returning lim.chamadas, greatest(1, ceil(extract(epoch from (lim.inicio + interval '1 hour' - now()))))::int as resta`),
    );
    if (Number(l.chamadas) > POR_HORA) throw problema(429, 'limite-de-chamadas', `São até ${POR_HORA} sugestões por hora em cada ligação. Junte as que mudaram e mande depois.`, Number(l.resta));
  }

  /** Só a contagem, sem nada do que veio. Não derruba a recusa. */
  private async anotar(sistema: SistemaDeFora, p: Proposta, e: ErroProblema): Promise<void> {
    const motivo =
      e.tipo === 'nao-encontrado' ? 'outra_empresa'
      : e.tipo === 'escopo-insuficiente' ? (p.origem.produto !== sistema ? 'outro_produto' : 'tipo_de_outro')
      : p.opcoes.every((o) => o.efeito === 'nenhum' || (ehTipoDeFora(p.tipo) && (doTipo(p.tipo).efeitos as readonly string[]).includes(o.efeito))) ? 'nivel_mais_fraco' : 'efeito_fora_do_tipo';
    try {
      await this.db.execute(sql`
        insert into sugestao_de_fora_recusa as r (dia, produto, tipo, motivo) values (${hojeISO()}::date, ${sistema}, ${ehTipoDeFora(p.tipo) ? p.tipo : 'desconhecido'}, ${motivo})
        on conflict (dia, produto, tipo, motivo) do update set quantas = r.quantas + 1, ultima_em = clock_timestamp()`);
    } catch (err) {
      this.logger.error(`a recusa não foi anotada (${semOsDados(err)})`);
    }
  }

  /** O produto do cardápio desta loja, pelo código PDV ou pelo código do Regem. */
  private async oProduto(tenantId: string, lojaId: string, codigo: string): Promise<string> {
    const achados = linhas(
      await this.db.execute(sql`
        select p.id::text as id from produto p
         where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and (p.unidade_id is null or p.unidade_id = ${lojaId}::uuid)
           and (p.id::text = lower(${codigo}) or btrim(p.codigo) = ${codigo})
         order by p.id limit 2`),
    );
    if (achados.length === 1) return achados[0].id;
    throw regra(achados.length ? 'Mais de um produto do Regem usa este código: a loja precisa acertar o código antes.' : 'Nenhum produto do Regem nesta loja tem este código.');
  }

  // ─── Guardar ───────────────────────────────────────────────────────────────

  private async guardar(
    tx: Executor,
    n: { ctx: IntegracaoCtxData; sistema: SistemaDeFora; tipo: TipoDeFora; lojaId: string | null; p: Proposta; lido: Extract<Lido, { ok: true }>; produtoId?: string; agora: Date },
  ): Promise<RespostaDoEnvio> {
    const { ctx, sistema, tipo, lojaId, p, lido, agora } = n;
    // Uma por vez em cada sistema e empresa: a mesma situação não entra duas vezes, e o teto de abertas vale também quando chegam juntas.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sugestao-de-fora:${ctx.tenantId}:${sistema}`}), 0)`);
    const [g] = await lerLinhas(tx, sql`s.tenant_id = ${ctx.tenantId}::uuid and s.produto = ${sistema} and s.chave = ${p.chave}`, true);
    if (g && g.tipo !== tipo) throw regra('Esta chave já é de uma situação de outro tipo. Use uma chave para cada situação.');
    if (g && g.lojaId !== lojaId) throw regra('Esta chave já é de uma situação de outra loja. Ponha o código do aparelho ou da loja na chave.');
    const conteudo: Linha['conteudo'] = { ...lido.conteudo, ...(n.produtoId ? { produtoId: n.produtoId } : {}) };
    const em = agora.toISOString();
    const nova = { conteudo, marca: lido.marca, lidoEm: lido.lidoEm, venceEm: lido.venceEm };

    if (!g) {
      await this.conferirTeto(tx, ctx, sistema, lojaId, em);
      const id = randomUUID();
      await tx.execute(sql`
        insert into sugestao_de_fora (id, tenant_id, unidade_id, produto, chave, tipo, versao, regra, numero, conteudo, marca, lido_em, recebida_em, criada_em, aberta_em, mexida_em, vence_em)
        values (${id}::uuid, ${ctx.tenantId}::uuid, ${lojaId}::uuid, ${sistema}, ${p.chave}, ${tipo}, ${p.versao_do_tipo}, ${p.origem.regra}, ${p.numero}, ${JSON.stringify(conteudo)}::jsonb,
                ${nova.marca}, ${nova.lidoEm}::timestamptz, ${em}::timestamptz, ${em}::timestamptz, ${em}::timestamptz, ${em}::timestamptz, ${nova.venceEm}::timestamptz)`);
      return { id, situacao: 'aberta', repetida: false };
    }

    const faz = oQueFazerCom(g, nova, agora);
    if (faz === 'atrasada' || faz === 'fica_fechada') {
      // A hora em que o sistema falou conta, também quando o que ele disse não muda nada.
      await tx.execute(sql`update sugestao_de_fora set recebida_em = ${em}::timestamptz where id = ${g.id}::uuid`);
      return { id: g.id, situacao: g.situacao === 'aberta' ? 'aberta' : 'fechada', repetida: true };
    }
    if (faz === 'igual') {
      await tx.execute(sql`
        update sugestao_de_fora set numero = ${p.numero}, lido_em = ${nova.lidoEm}::timestamptz, recebida_em = ${em}::timestamptz, vence_em = ${nova.venceEm}::timestamptz where id = ${g.id}::uuid`);
      return { id: g.id, situacao: 'aberta', repetida: true };
    }
    if (faz === 'reabre') await this.conferirTeto(tx, ctx, sistema, lojaId, em);
    await tx.execute(sql`
      update sugestao_de_fora set numero = ${p.numero}, regra = ${p.origem.regra}, versao = ${p.versao_do_tipo}, conteudo = ${JSON.stringify(conteudo)}::jsonb, marca = ${nova.marca},
             lido_em = ${nova.lidoEm}::timestamptz, recebida_em = ${em}::timestamptz, mexida_em = ${em}::timestamptz, vence_em = ${nova.venceEm}::timestamptz
             ${faz === 'reabre'
               ? sql`, situacao = 'aberta', motivo = null, aberta_em = ${em}::timestamptz, grupo = null, efeito = null, pedida_em = null, pedida_por = null,
                     decidida_em = null, decidida_por = null, fechada_em = null, mostrada_marca = null, mostrada_a = null, mostrada_em = null`
               : sql``}
       where id = ${g.id}::uuid`);
    return { id: g.id, situacao: 'aberta', repetida: false };
  }

  private async conferirTeto(tx: Executor, ctx: IntegracaoCtxData, sistema: SistemaDeFora, lojaId: string | null, em: string): Promise<void> {
    const [l] = linhas(
      await tx.execute(sql`
        select count(*)::int as n from sugestao_de_fora s
         where s.tenant_id = ${ctx.tenantId}::uuid and s.produto = ${sistema} and s.unidade_id is not distinct from ${lojaId}::uuid and s.situacao = 'aberta' and s.vence_em > ${em}::timestamptz`),
    );
    if (Number(l.n) >= ABERTAS_POR_LOJA) throw regra(`Esta loja já tem ${ABERTAS_POR_LOJA} situações abertas deste sistema. Encerre as que acabaram antes de mandar outra.`);
  }
}

const CHAVE = /^[a-z]{1,20}(\/[A-Za-z0-9_.:-]{1,64}){1,6}$/;
export function lerEncerrar(corpo: unknown): { chave: string; motivo: 'resolvido' | 'cancelado' } {
  const nao = (frase: string) => problema(400, 'parametro-invalido', frase);
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) throw nao('Mande um objeto com a chave e o motivo.');
  const c = corpo as Record<string, unknown>;
  const aMais = Object.keys(c).filter((k) => k !== 'chave' && k !== 'motivo');
  if (aMais.length) throw nao('Mande só a chave e o motivo.');
  if (typeof c.chave !== 'string' || !CHAVE.test(c.chave)) throw nao('A chave é a mesma que foi na sugestão.');
  if (c.motivo !== 'resolvido' && c.motivo !== 'cancelado') throw nao('O motivo é "resolvido" ou "cancelado".');
  return { chave: c.chave, motivo: c.motivo };
}

