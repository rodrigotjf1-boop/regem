// O ARQUIVO QUE VAI COM O PAPEL AVULSO (mig 644). Um só por papel, cifrado, com o resumo do que tem dentro. O conteúdo sai do banco quando nenhum link vale mais; o nome, o
// tamanho e os resumos ficam: é a cópia do que saiu.
import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { cifrar, decifrarBytes } from '../../common/cifra-segredo';
import { linhas, listaPg, type Executor } from '../governo/governo.comum';

/** Cada peça de dentro do arquivo, como ela foi. */
export type PecaDoArquivo = { nome: string; bytes: number; sha256: string };
export type ArquivoDoPapel = { nome: string; mime: 'application/zip' | 'application/pdf'; bytes: number; sha256: string; pecas: readonly PecaDoArquivo[]; conteudo: Buffer };

/** O que a tabela aceita, já cifrado. */
const CABE = 40 * 1024 * 1024;
export const resumoDosBytes = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** Cifra ANTES da transação de quem manda: um arquivo grande não segura a vez da empresa. Nulo: não cabe. */
export function fecharArquivo(a: Pick<ArquivoDoPapel, 'nome' | 'mime' | 'pecas'>, original: Buffer): ArquivoDoPapel | null {
  // Cifrado, ele cresce um terço: o que já não cabe em claro nem chega a ser cifrado.
  if (original.length > CABE) return null;
  const conteudo = Buffer.from(cifrar(original), 'utf8');
  return conteudo.length > CABE ? null : { nome: a.nome, mime: a.mime, pecas: a.pecas, bytes: original.length, sha256: resumoDosBytes(original), conteudo };
}

export async function gravarArquivoDoPapel(tx: Executor, tenantId: string, a: ArquivoDoPapel): Promise<string> {
  const [r] = linhas(await tx.execute(sql`
    insert into pacote_avulso_arquivo (tenant_id, nome, mime, conteudo, bytes, sha256, itens)
    values (${tenantId}::uuid, ${a.nome}, ${a.mime}, ${a.conteudo}, ${a.bytes}, ${a.sha256}, ${JSON.stringify(a.pecas)}::jsonb) returning id::text as id`));
  return r.id;
}

/** Nulo: não é desta empresa, ou já saiu do banco. */
export async function abrirArquivoDoPapel(ex: Executor, tenantId: string, id: string): Promise<Buffer | null> {
  const [r] = linhas(await ex.execute(sql`select conteudo from pacote_avulso_arquivo where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and conteudo is not null`));
  return r ? decifrarBytes(Buffer.from(r.conteudo).toString('utf8')) : null;
}

/**
 * O caso foi apagado do lado de quem mandou: nenhum link dele abre mais, e o recado que ainda não saiu a fila descarta. `deIds`: a consulta que diz quais. Quem só para o
 * papel e avisa quem o recebeu usa `PacoteAvulsoService.cancelar`.
 */
export async function pararOsLinks(tx: Executor, tenantId: string, que: readonly string[], deIds: SQL): Promise<void> {
  await tx.execute(sql`
    update pacote_avulso set parado_em = coalesce(parado_em, clock_timestamp()), parado_porque = 'desfeito', codigo_hash = null, codigo_vence_em = null, sessao_hash = null, sessao_vence_em = null
     where tenant_id = ${tenantId}::uuid and que = any(${listaPg(que)}::text[]) and de_id in (${deIds}) and parado_porque is distinct from 'desfeito'`);
}

/** De `pacote_avulso_arquivo a`. Devolve quantos perderam o conteúdo. */
export async function apagarArquivosDosPapeis(ex: Executor, dela: SQL): Promise<number> {
  const r = linhas(await ex.execute(sql`
    update pacote_avulso_arquivo a set conteudo = null, apagado_em = clock_timestamp()
     where a.conteudo is not null and not exists (select 1 from pacote_avulso v where v.arquivo_id = a.id and v.vence_em > clock_timestamp()) ${dela} returning a.id`));
  return r.length;
}
