import { ServiceUnavailableException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { chaveSegredosDisponivel, cifrar, decifrar } from '../../common/cifra-segredo';
import type { PecaDoArquivo } from '../pacote-contador/pacote.arquivo-do-papel';
import { type Autor, linhas, listaPg, nomeDoAutor, type Executor } from './fiscalizacao.comum';
import type { Chave, Periodo } from './pasta.fatos';
import type { Liberado } from './pasta.leitura.comum';
import type { EscolhasDaPasta } from './pasta.material.service';
import { QUE_DA_PASTA } from './pasta.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A PESSOA DECIDIU SOBRE A PASTA (mig 644): os dias, o que pôs e tirou, o texto, a liberação do dado de cliente, o que já saiu e a história. Nada do que os
// registros dizem mora aqui: isso é lido na hora, da peça que o guarda.

export interface LinhaDaPasta {
  /** O que se escreve para mandar: "enviar 4". Nulo: ninguém pediu para mandar nem mexeu. */
  numero: number | null;
  /** Sobe a cada mudança. Zero: ninguém mexeu. */
  versao: number;
  dias: Periodo | null;
  postos: Chave[];
  tirados: string[];
  pediuTirar: string[];
  /** Como a pessoa o deixou, e o resumo do que o Regem tinha escrito quando ela editou. */
  texto: string | null;
  textoDe: string | null;
}
const SEM_LINHA: LinhaDaPasta = { numero: null, versao: 0, dias: null, postos: [], tirados: [], pediuTirar: [], texto: null, textoDe: null };

/** O texto só mora aqui cifrado. Sem a chave do servidor, a recusa diz o motivo: nem se guarda aberto, nem se mostra o do Regem no lugar do que a pessoa escreveu. */
export function exigirQueCifre(): void {
  if (!chaveSegredosDisponivel()) throw new ServiceUnavailableException({ message: 'Este servidor está sem a chave que guarda o texto da pasta. Fale com o suporte do Regem.', code: 'SEM_CHAVE' });
}
function oTextoAberto(t: string): string {
  exigirQueCifre();
  return decifrar(t);
}

const doCaso = (tenantId: string, casoId: string): SQL => sql`tenant_id = ${tenantId}::uuid and caso_id = ${casoId}::uuid`;

export async function lerLinha(ex: Executor, tenantId: string, casoId: string): Promise<LinhaDaPasta> {
  const [l] = linhas(await ex.execute(sql`select numero, versao, de::text as de, ate::text as ate, postos, tirados, pediu_tirar as "pediuTirar", texto, texto_de as "textoDe" from fiscalizacao_pasta where ${doCaso(tenantId, casoId)}`));
  if (!l) return SEM_LINHA;
  return { numero: Number(l.numero), versao: Number(l.versao), dias: l.de ? { de: l.de, ate: l.ate } : null, postos: l.postos, tirados: l.tirados, pediuTirar: l.pediuTirar, texto: l.texto && oTextoAberto(l.texto), textoDe: l.textoDe };
}

/** A linha da pasta, com o número dela, nesta transação. O número é o seguinte da empresa: a vez é tomada antes de olhar o maior (V24). */
export async function garantirLinha(tx: Executor, quem: Autor, casoId: string): Promise<LinhaDaPasta> {
  const { tenantId } = quem;
  const [tem] = linhas(await tx.execute(sql`select 1 from fiscalizacao_pasta where ${doCaso(tenantId, casoId)} for update`));
  if (!tem) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`fiscalizacao_pasta:${tenantId}`}), 0)`);
    await tx.execute(sql`
      insert into fiscalizacao_pasta (caso_id, tenant_id, numero, versao, quem_id, quem_nome)
      select ${casoId}::uuid, ${tenantId}::uuid, coalesce(max(p.numero), 0) + 1, 0, ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)} from fiscalizacao_pasta p where p.tenant_id = ${tenantId}::uuid
      on conflict (caso_id) do nothing`);
  }
  return lerLinha(tx, tenantId, casoId);
}

export type MudancaDaLinha = Partial<Pick<LinhaDaPasta, 'dias' | 'postos' | 'tirados' | 'pediuTirar'>> & { texto?: { texto: string; de: string } | null };
/** Muda o que veio e sobe a versão. A linha já está segura por esta transação. */
export async function mudarLinha(tx: Executor, quem: Autor, casoId: string, m: MudancaDaLinha): Promise<number> {
  const lista = (l: readonly string[]): SQL => sql`${listaPg(l)}::text[]`;
  const campos: SQL[] = [
    ...(m.dias !== undefined ? [sql`de = ${m.dias?.de ?? null}::date`, sql`ate = ${m.dias?.ate ?? null}::date`] : []),
    ...(m.postos ? [sql`postos = ${lista(m.postos)}`] : []), ...(m.tirados ? [sql`tirados = ${lista(m.tirados)}`] : []), ...(m.pediuTirar ? [sql`pediu_tirar = ${lista(m.pediuTirar)}`] : []),
    ...(m.texto !== undefined ? [sql`texto = ${m.texto && cifrar(m.texto.texto)}`, sql`texto_de = ${m.texto?.de ?? null}`] : []),
  ];
  const [l] = linhas(await tx.execute(sql`
    update fiscalizacao_pasta set ${sql.join([...campos, sql`versao = versao + 1`, sql`atualizado_em = clock_timestamp()`, sql`quem_id = ${quem.colaboradorId}::uuid`, sql`quem_nome = ${nomeDoAutor(quem)}`], sql`, `)}
     where ${doCaso(quem.tenantId, casoId)} returning versao`));
  return Number(l.versao);
}

// ── o dado de cliente ──────────────────────────────────────────────────────────────────────────

/** A liberação que vale: a última. Tirada a linha da pasta, ela deixa de valer, e voltar pede liberar de novo. */
export async function lerLiberado(ex: Executor, tenantId: string, casoId: string, l: Pick<LinhaDaPasta, 'tirados'>): Promise<(Liberado & { motivo: string }) | null> {
  if (l.tirados.includes('clientes')) return null;
  const [r] = linhas(await ex.execute(sql`select campos, de::text as de, ate::text as ate, pedidos, motivo from fiscalizacao_pasta_cliente where ${doCaso(tenantId, casoId)} order by ordem desc limit 1`));
  return r ? { campos: r.campos, de: r.de, ate: r.ate, pedidos: r.pedidos, motivo: r.motivo } : null;
}
export const escolhasDe = (l: LinhaDaPasta, liberado: Liberado | null): EscolhasDaPasta => ({ dias: l.dias, postos: l.postos, tirados: l.tirados, pediuTirar: l.pediuTirar, liberado });

// ── o que já saiu ──────────────────────────────────────────────────────────────────────────────

export interface EnvioLido {
  id: string;
  para: 'advogado' | 'contadora';
  nomes: string;
  soONovo: boolean;
  papeis: number;
  retrato: Record<string, string>;
  porId: string | null;
  porNome: string | null;
  em: Date;
  arquivo: { id: string; nome: string; bytes: number; sha256: string; pecas: PecaDoArquivo[]; temConteudo: boolean } | null;
  /** Quem recebeu, pelo contato do dia: a pessoa do escritório, ou o resumo do contato do advogado. */
  contatos: string[];
}
/** Do mais antigo ao mais novo. */
export async function lerEnvios(ex: Executor, tenantId: string, casoId: string): Promise<EnvioLido[]> {
  const r = linhas(await ex.execute(sql`
    select e.id::text as id, e.para, e.nomes, e.so_o_novo as "soONovo", e.papeis, e.retrato, e.mandado_por::text as "porId", e.mandado_por_nome as "porNome", e.criado_em as em,
           a.nome, a.bytes, a.sha256, a.itens, a.conteudo is not null as "temConteudo", a.id::text as "arquivoId",
           (select coalesce(array_agg(distinct coalesce(v.pessoa_id::text, v.contato_hash)), '{}') from pacote_avulso v where v.tenant_id = e.tenant_id and v.de_id = e.id and v.que = any(${listaPg(QUE_DA_PASTA)}::text[])) as contatos
      from fiscalizacao_pasta_envio e left join pacote_avulso_arquivo a on a.id = e.arquivo_id and a.tenant_id = e.tenant_id
     where e.tenant_id = ${tenantId}::uuid and e.caso_id = ${casoId}::uuid order by e.ordem`));
  return r.map((l) => ({
    id: l.id, para: l.para, nomes: l.nomes, soONovo: l.soONovo, papeis: Number(l.papeis), retrato: l.retrato, porId: l.porId, porNome: l.porNome, em: new Date(l.em), contatos: l.contatos,
    arquivo: l.arquivoId ? { id: l.arquivoId, nome: l.nome, bytes: Number(l.bytes), sha256: l.sha256, pecas: l.itens, temConteudo: l.temConteudo } : null,
  }));
}
/** O envio deste toque, de qualquer papel da empresa: a repetição responde o que já foi feito. */
export async function doToque(ex: Executor, tenantId: string, chave: string): Promise<{ id: string; casoId: string; soONovo: boolean } | null> {
  const [r] = linhas(await ex.execute(sql`select id::text as id, caso_id::text as "casoId", so_o_novo as "soONovo" from fiscalizacao_pasta_envio where tenant_id = ${tenantId}::uuid and chave = ${chave}::uuid`));
  return r ?? null;
}
export async function gravarEnvio(
  tx: Executor, quem: Autor, casoId: string,
  e: { id: string; para: EnvioLido['para']; nomes: string; soONovo: boolean; papeis: number; texto: string; retrato: Record<string, string>; chave: string },
): Promise<void> {
  await tx.execute(sql`
    insert into fiscalizacao_pasta_envio (id, tenant_id, caso_id, para, nomes, so_o_novo, papeis, texto, retrato, arquivo_id, chave, mandado_por, mandado_por_nome)
    values (${e.id}::uuid, ${quem.tenantId}::uuid, ${casoId}::uuid, ${e.para}, ${e.nomes}, ${e.soONovo}, ${e.papeis}, ${cifrar(e.texto)}, ${JSON.stringify(e.retrato)}::jsonb,
            (select v.arquivo_id from pacote_avulso v where v.tenant_id = ${quem.tenantId}::uuid and v.de_id = ${e.id}::uuid limit 1), ${e.chave}::uuid, ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)})`);
}
/** O texto inteiro que foi, como estava no dia. */
export async function oTextoQueFoi(ex: Executor, tenantId: string, casoId: string, envio: string): Promise<string | null> {
  const [r] = linhas(await ex.execute(sql`select texto from fiscalizacao_pasta_envio where ${doCaso(tenantId, casoId)} and id = ${envio}::uuid`));
  return r ? oTextoAberto(r.texto) : null;
}

// ── a história ───────────────────────────────────────────────────────────────────────────────

export type PassoDaPasta = 'tirou' | 'pos' | 'pediu_tirar' | 'dias' | 'texto' | 'liberou' | 'mandou' | 'baixou';
export interface EventoDaPasta { tipo: PassoDaPasta; porId: string | null; porNome: string | null; detalhe: Record<string, any>; em: Date }
/** Só escolha fechada, número e dia: nunca o que o papel escreve nem o nome de um cliente. */
export async function anotarNaPasta(tx: Executor, quem: Autor, casoId: string, tipo: PassoDaPasta, detalhe: Record<string, unknown> = {}): Promise<void> {
  await tx.execute(sql`
    insert into fiscalizacao_pasta_evento (tenant_id, caso_id, tipo, por_id, por_nome, detalhe)
    values (${quem.tenantId}::uuid, ${casoId}::uuid, ${tipo}, ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)}, ${JSON.stringify(detalhe)}::jsonb)`);
}
export async function lerPassos(ex: Executor, tenantId: string, casoId: string): Promise<EventoDaPasta[]> {
  const r = linhas(await ex.execute(sql`select tipo, por_id::text as "porId", por_nome as "porNome", detalhe, criado_em as em from fiscalizacao_pasta_evento where ${doCaso(tenantId, casoId)} order by ordem`));
  return r.map((l) => ({ ...l, detalhe: l.detalhe ?? {}, em: new Date(l.em) }));
}
