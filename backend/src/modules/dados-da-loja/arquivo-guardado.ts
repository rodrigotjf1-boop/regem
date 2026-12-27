import { createHash } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import { ChaveSegredosAusente, cifrar, decifrarBytes, derivar } from '../../common/cifra-segredo';
import { hashDoCodigo } from '../admissao/link-da-admissao';
import { baseDoApp } from '../vagas/pagina-para-o-robo';
import { Autor, TEXTOS, linhas, nomeDoAutor, type Executor } from './dados.comum';
import type { PedidoLido } from './pedido-lido';

// O ARQUIVO GUARDADO (CD1): a cópia dos dados e o pedido assinado da polícia ou da Justiça. Os dois ficam cifrados com a chave da nuvem (o banco
// sozinho não os abre), e a cópia sai no vencimento. Do endereço e do código do link, o banco guarda só o resumo.

export type MimeGuardado = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
export interface Cifrado { conteudo: Buffer; mime: MimeGuardado; bytes: number; sha256: string }

/** Sem a chave da nuvem nada se guarda, e a recusa vem antes de qualquer efeito. */
export function comAChave<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ChaveSegredosAusente) throw new ServiceUnavailableException({ message: TEXTOS.semChave, code: 'SEM_CHAVE' });
    throw e;
  }
}

/** Cifra fora da transação: é conta de processador, e a linha do pedido não espera por ela. */
export const cifrarArquivo = (bytes: Buffer, mime: MimeGuardado): Cifrado =>
  comAChave(() => ({ conteudo: Buffer.from(cifrar(bytes), 'utf8'), mime, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }));

// ── o link com código ────────────────────────────────────────────────────────────────────────────
/** Sem 0, 1, I, L e O: as letras que se confundem quando alguém dita o código. */
const LETRAS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export interface EnderecoECodigo { endereco: string; codigo: string }

/** O endereço (32 letras) e o código (8) de um arquivo. Saem da chave da nuvem e do id dele: o mesmo toque de novo devolve o mesmo link (V149). */
export function oLinkDoArquivo(arquivoId: string): EnderecoECodigo {
  return comAChave(() => {
    const sorte = derivar(`dados-copia:codigo:${arquivoId}`);
    return {
      endereco: derivar(`dados-copia:endereco:${arquivoId}`).subarray(0, 24).toString('base64url'),
      codigo: Array.from({ length: 8 }, (_, i) => LETRAS[sorte.readUInt32BE(i * 4) % LETRAS.length]).join(''),
    };
  });
}
export const linkDaCopia = (endereco: string): string => `${baseDoApp()}/d/${endereco}`;
/** "K7PX-9MTR": em dois grupos, para ditar. A página aceita com ou sem o traço. */
export const emDoisGrupos = (codigo: string): string => `${codigo.slice(0, 4)}-${codigo.slice(4)}`;
export const semTraco = (codigo: string): string => codigo.toUpperCase().replace(/[\s-]+/g, '');
/** O resumo do código leva o endereço junto: o mesmo código em outro link não vale nada. */
export const resumoDoCodigo = (endereco: string, codigo: string): string => hashDoCodigo(`${endereco}:${codigo}`);

// ── gravar e ler ─────────────────────────────────────────────────────────────────────────────────
/** Grava o arquivo já cifrado. A cópia leva o cadastro de quem é: quando a pessoa pede para apagar, a cópia dela sai junto. */
export async function guardarArquivo(
  tx: Executor, p: PedidoLido, quem: Autor, id: string, a: Cifrado, o: { tipo: 'pedido_assinado' } | { tipo: 'copia'; horas: number; link: EnderecoECodigo | null },
): Promise<Date | null> {
  const copia = o.tipo === 'copia' ? o : null;
  const de = copia ? p : { clienteId: null, candidatoId: null, colaboradorId: null };
  const link = copia?.link ?? null;
  const [l] = linhas(
    await tx.execute(sql`
      insert into dados_arquivo (id, tenant_id, pedido_id, tipo, cliente_id, candidato_id, colaborador_id, conteudo, mime, bytes, sha256, endereco_hash, codigo_hash, vence_em, criado_por, criado_por_nome)
      values (${id}::uuid, ${p.tenantId}::uuid, ${p.id}::uuid, ${o.tipo}, ${de.clienteId}::uuid, ${de.candidatoId}::uuid, ${de.colaboradorId}::uuid, ${a.conteudo}, ${a.mime}, ${a.bytes}, ${a.sha256},
              ${link ? hashDoCodigo(link.endereco) : null}, ${link ? resumoDoCodigo(link.endereco, link.codigo) : null}, now() + make_interval(hours => ${copia?.horas ?? null}::int),
              ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)})
      returning vence_em`),
  );
  return l.vence_em ? new Date(l.vence_em) : null;
}

export const abrirArquivo = (conteudo: Buffer): Buffer => comAChave(() => decifrarBytes(conteudo.toString('utf8')));

/** O arquivo mais novo do pedido que atende `onde`, já aberto. Sem ele, ou se já saiu: `null`. */
export async function lerArquivo(ex: Executor, p: PedidoLido, onde: SQL): Promise<{ bytes: Buffer; mime: string } | null> {
  const [l] = linhas(
    await ex.execute(sql`
      select conteudo, mime from dados_arquivo where tenant_id = ${p.tenantId}::uuid and pedido_id = ${p.id}::uuid and conteudo is not null and ${onde}
       order by criado_em desc, id limit 1`),
  );
  return l ? { bytes: abrirArquivo(l.conteudo), mime: String(l.mime) } : null;
}
