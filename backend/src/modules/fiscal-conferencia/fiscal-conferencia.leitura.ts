import { eq, sql } from 'drizzle-orm';
import { codigosDoCadastro, type Codigos } from '../../common/codigos-fiscais';
import { dataNoFuso, FUSO_OPERACAO } from '../../common/data';
import type { DrizzleDB } from '../../db/drizzle.module';
import { fiscalConfig } from '../../db/schema';
import { linhas, listaPg, type Executor, type Loja } from './fiscal-conferencia.comum';
import type { BaseDoTeste, ConfigDaLoja, CredencialDaLoja, SituacaoDoTeste } from './fiscal-conferencia.prontidao';
import {
  avaliar, contextoDaLoja, contextosDasLojas, SEM_CONFIGURACAO, situacaoDoProduto, versaoDoProduto,
  type Achado, type Andamento, type Avaliacao, type Contexto, type EventoDoProduto, type ProdutoFiscal, type Situacao,
} from './fiscal-conferencia.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEITURA da conferência fiscal — a única: a lista, a contagem, o produto aberto, a planilha, o que cada loja precisa ter e as
// gravações leem por aqui. O resultado não é guardado: sai do cadastro de agora, com a regra da emissão.
//
// O cadastro inteiro vem em UMA consulta e a regra roda em cima dele (V39). Escrever a regra em SQL para filtrar no banco seria uma
// segunda conta, e ela é a da emissão, em TypeScript: por isso o filtro, a contagem e a ordem são sobre o conjunto inteiro, e a
// página é o último passo.

export type UltimoEvento = EventoDoProduto & {
  /** O que não conferia quando o evento foi gravado. */
  proposta: Achado[];
  motivo: string | null;
  contador: string | null;
  respondidoEm: string | null;
  loteId: string | null;
  /** O que a correção mudou: só os códigos trocados. */
  de: Partial<Codigos> | null;
  para: Partial<Codigos> | null;
};

/** O último registro do produto como veio do banco, valendo ou não, com a ordem dele. */
export type EventoLido = UltimoEvento & { ordem: string };

export type ProdutoConferido = Avaliacao & {
  id: string;
  codigo: string | null;
  nome: string;
  categoria: string | null;
  aVenda: boolean;
  /** Como está no banco — o que a regra lê. */
  cadastro: ProdutoFiscal;
  /** Os quatro códigos na forma de comparar. */
  codigos: Codigos;
  versao: string;
  situacao: Situacao;
  andamento: Andamento;
  /** O último registro do produto, só enquanto vale: mudou o produto ou a proposta, ele não conta mais. */
  ultimo: UltimoEvento | null;
  /** A ordem do último registro, valendo ou não ("0" = nenhum). Quem grava confere se ninguém passou na frente. */
  ordem: string;
};

export type ConferenciaLida = {
  /** O dia, no fuso da operação. */
  hoje: string;
  lojas: (Loja & { contexto: Contexto | null })[];
  /** As regras que valem: os estados e os regimes de todas as lojas da empresa. */
  contextos: Contexto[];
  produtos: ProdutoConferido[];
};

const texto = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** A linha que vale para a loja: a dela, senão a da empresa inteira — a mesma escolha da emissão (V4). */
export function daLojaOuDaEmpresa<T>(lidas: T[], loja: string, unidadeDe: (l: T) => string | null): T | null {
  return lidas.find((l) => unidadeDe(l) === loja) ?? lidas.find((l) => !unidadeDe(l)) ?? null;
}

const dataOuNada = (v: unknown): Date | null => (v ? new Date(v as string) : null);

/** A última nota de teste de uma loja, como está guardada (`nota` é o que `fiscal-conferencia.nota-teste.ts` escreve). */
export type TesteGravado = { situacao: SituacaoDoTeste | null; em: Date | null; base: BaseDoTeste | null; nota: unknown };
export type DadosDasLojas = {
  configs: (typeof fiscalConfig.$inferSelect)[];
  credenciais: (CredencialDaLoja & { unidadeId: string | null })[];
  canais: { unidadeId: string | null; canal: string }[];
  testes: Map<string, TesteGravado>;
};

/** O que a Configuração fiscal, o certificado, os aplicativos e a última nota de teste dizem. Do segredo, só se existe: nenhuma coluna
 *  cifrada é lida. */
export async function lerDadosDasLojas(db: DrizzleDB, tenantId: string): Promise<DadosDasLojas> {
  const configs = await db.select().from(fiscalConfig).where(eq(fiscalConfig.tenantId, tenantId)).orderBy(fiscalConfig.id);
  const credenciais = linhas(await db.execute(sql`
    select unidade_id::text as unidade_id, cert_cnpj, (cert_pfx_cifrado is not null) as tem_certificado, cert_valido_de, cert_valido_ate,
           (csc_prod_cifrado is not null) as tem_csc_prod, (csc_homolog_cifrado is not null) as tem_csc_teste
      from fiscal_credencial where tenant_id = ${tenantId}::uuid order by id`));
  const canais = linhas(await db.execute(sql`
    select unidade_id::text as unidade_id, canal from integracao where tenant_id = ${tenantId}::uuid and ativo order by canal, id`));
  const testes = linhas(await db.execute(sql`
    select unidade_id::text as unidade_id, nota_teste_situacao as situacao, nota_teste_em as em, nota_teste_base as base, nota_teste as nota
      from fiscal_conferencia_loja where tenant_id = ${tenantId}::uuid`));
  return {
    configs,
    credenciais: credenciais.map((c) => ({
      unidadeId: c.unidade_id ?? null, cnpj: c.cert_cnpj ?? null,
      validoDe: c.tem_certificado ? dataOuNada(c.cert_valido_de) : null, validoAte: c.tem_certificado ? dataOuNada(c.cert_valido_ate) : null,
      temCscDeProducao: !!c.tem_csc_prod, temCscDeTeste: !!c.tem_csc_teste,
    })),
    canais: canais.map((c) => ({ unidadeId: (c.unidade_id as string) ?? null, canal: String(c.canal) })),
    testes: new Map(
      testes.map((t): [string, TesteGravado] => [
        t.unidade_id, { situacao: t.situacao ?? null, em: dataOuNada(t.em), base: t.base ?? null, nota: t.nota ?? null },
      ]),
    ),
  };
}

/** O que vale para UMA loja. A nota de teste só conta quando chegou ao fim. */
export function dadosDaLoja(d: DadosDasLojas, loja: string) {
  const t = d.testes.get(loja) ?? null;
  return {
    config: daLojaOuDaEmpresa(d.configs, loja, (c) => c.unidadeId) as ConfigDaLoja | null,
    credencial: daLojaOuDaEmpresa(d.credenciais, loja, (c) => c.unidadeId) as CredencialDaLoja | null,
    canais: d.canais.filter((c) => !c.unidadeId || c.unidadeId === loja).map((c) => c.canal),
    teste: t?.situacao && t.em ? { situacao: t.situacao, em: t.em, base: t.base } : null,
    gravado: t,
  };
}

async function lerUltimosEventos(ex: Executor, tenantId: string, ids?: readonly string[]) {
  const lidos = linhas(await ex.execute(sql`
    select distinct on (e.produto_id) e.produto_id::text as produto_id, e.ordem::text as ordem, e.acao, e.versao, e.resposta,
           e.confirmado, e.proposta, e.motivo, e.contador, e.respondido_em::text as respondido_em, e.lote_id::text as lote_id, e.de, e.para,
           to_char(e.criado_em at time zone ${FUSO_OPERACAO}, 'YYYY-MM-DD') as dia
      from fiscal_conferencia_evento e
     where e.tenant_id = ${tenantId}::uuid ${ids ? sql`and e.produto_id = any(${listaPg(ids)}::uuid[])` : sql``}
     order by e.produto_id, e.ordem desc`));
  return new Map(
    lidos.map((e): [string, EventoLido] => [
      e.produto_id,
      {
        ordem: String(e.ordem), acao: e.acao, versao: e.versao, resposta: e.resposta ?? null, confirmado: e.confirmado ?? null, dia: e.dia,
        proposta: e.proposta ?? [], motivo: texto(e.motivo), contador: texto(e.contador), respondidoEm: texto(e.respondido_em),
        loteId: texto(e.lote_id), de: e.de ?? null, para: e.para ?? null,
      },
    ]),
  );
}

/** As lojas da empresa com o que muda a regra em cada uma, e os contextos diferentes entre elas. */
export async function lerContextos(ex: Executor, tenantId: string, agora: Date): Promise<Pick<ConferenciaLida, 'lojas' | 'contextos'>> {
  const lojas = linhas(await ex.execute(sql`
    select id::text as id, nome from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by nome, id`));
  const configs = linhas(await ex.execute(sql`
    select unidade_id::text as unidade_id, uf, crt, ambiente from fiscal_config where tenant_id = ${tenantId}::uuid order by id`));
  const daLoja = lojas.map((l) => ({ ...l, config: daLojaOuDaEmpresa(configs, l.id, (c) => c.unidade_id ?? null) }));
  return {
    lojas: daLoja.map((l) => ({ id: l.id, nome: String(l.nome ?? ''), contexto: l.config ? contextoDaLoja(l.config, agora) : null })),
    contextos: contextosDasLojas(daLoja.flatMap((l) => (l.config ? [l.config] : [])), agora),
  };
}

/** Um produto do cadastro, conferido: o que não combina, a versão e a situação de hoje. */
export function conferirProduto(
  p: Pick<ProdutoConferido, 'id' | 'codigo' | 'categoria' | 'aVenda' | 'cadastro'>, gravado: EventoLido | null, contextos: Contexto[], hoje: string,
): ProdutoConferido {
  const { nome } = p.cadastro;
  const codigos = codigosDoCadastro(p.cadastro);
  const avaliacao = avaliar(p.cadastro, contextos);
  const versao = versaoDoProduto(nome, codigos, avaliacao.achados);
  const ultimo = gravado?.versao === versao ? gravado : null;
  return {
    ...p, nome, codigos, ...avaliacao, versao, ...situacaoDoProduto({ ...avaliacao, versao }, ultimo, hoje),
    ultimo, ordem: gravado?.ordem ?? '0',
  };
}

/**
 * Os produtos conferidos. Sem `ids`, todos os ativos da empresa (os fora de venda vêm marcados); com `ids`, só eles, ativos ou não.
 * Dentro de uma transação, passe a transação.
 */
export async function lerConferencia(
  ex: Executor, tenantId: string, agora: Date, so: { ids?: readonly string[] } = {},
): Promise<ConferenciaLida> {
  const hoje = dataNoFuso(agora);
  const { lojas, contextos } = await lerContextos(ex, tenantId, agora);

  const lidos = so.ids && !so.ids.length ? [] : linhas(await ex.execute(sql`
    select p.id::text as id, p.codigo, p.nome, c.nome as categoria, p.ncm, p.cfop, p.csosn, p.ibscbs_cclass_trib as cclasstrib,
           p.ficha_id::text as ficha_id, p.item_id::text as item_id, (f.id is not null) as item_feito_na_loja,
           (p.ativo and (p.disponivel_balcao or p.disponivel_cardapio or p.no_ifood or p.na_99)) as a_venda
      from produto p
      left join categoria_produto c on c.id = p.categoria_id and c.tenant_id = p.tenant_id
      left join item_estoque i on i.id = p.item_id and i.tenant_id = p.tenant_id and i.deleted_at is null
      left join ficha_tecnica f on f.id = i.ficha_id and f.tenant_id = p.tenant_id and f.deleted_at is null
     where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null
       and ${so.ids ? sql`p.id = any(${listaPg(so.ids)}::uuid[])` : sql`p.ativo`}
     order by p.id`));
  const eventos = lidos.length ? await lerUltimosEventos(ex, tenantId, so.ids) : new Map<string, EventoLido>();

  return {
    hoje,
    contextos,
    lojas,
    produtos: lidos.map((p) => {
      const cadastro: ProdutoFiscal = {
        nome: String(p.nome ?? ''), ncm: texto(p.ncm), cfop: texto(p.cfop), csosn: texto(p.csosn), cClassTrib: texto(p.cclasstrib),
        fichaId: texto(p.ficha_id), itemId: texto(p.item_id), itemFeitoNaLoja: !!p.item_feito_na_loja,
      };
      const lido = { id: String(p.id), codigo: texto(p.codigo), categoria: texto(p.categoria), aVenda: !!p.a_venda, cadastro };
      return conferirProduto(lido, eventos.get(p.id) ?? null, contextos, hoje);
    }),
  };
}

/**
 * A mesma conferência, só com a regra de UMA loja: é o que o gerente vê ("o que falta na loja dele"). O código que só o outro estado
 * recusa não aparece. A versão continua a da empresa inteira: é com ela que a decisão de alguém foi guardada.
 */
export function naRegraDaLoja(c: ConferenciaLida, lojaId: string): ConferenciaLida {
  const contexto = c.lojas.find((l) => l.id === lojaId)?.contexto ?? SEM_CONFIGURACAO;
  if (c.contextos.length === 1 && JSON.stringify(c.contextos[0]) === JSON.stringify(contexto)) return c;
  return {
    ...c,
    contextos: [contexto],
    produtos: c.produtos.map((p) => {
      const avaliacao = avaliar(p.cadastro, [contexto]);
      return { ...p, ...avaliacao, ...situacaoDoProduto({ ...avaliacao, versao: p.versao }, p.ultimo, c.hoje) };
    }),
  };
}
