import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { relogioDaLoja, type RelogioDaLoja } from '../cozinha/cozinha-contas';
import type { PontoOficialConsultaService } from '../ponto-oficial/ponto-oficial-consulta.service';
import type { PontoService } from '../ponto/ponto.service';
import type { CasoDoBanco, PontoLido } from './casos.leitura';
import type { Executor, Loja } from './fiscalizacao.comum';
import type { Chave, Periodo, Porque } from './pasta.fatos';

// O QUE A LEITURA DE CADA PAPEL DIVIDE (QF3): de quem se lê, e o que cada leitor devolve. Cada papel é lido da peça que o guarda, com a conta da tela dela (V74), e
// o arquivo só nasce na hora de baixar ou de mandar.

/** O presidente liberou estes dados de cliente, só para este papel e só destes dias. `pedidos`: o papel cita o pedido, e só ele vai. */
export interface Liberado extends Periodo { campos: readonly string[]; pedidos: readonly string[] }

/** O que só o serviço da outra peça sabe responder. Nulo: ela não subiu aqui. */
export interface Pecas {
  ponto: Pick<PontoService, 'espelho'> | null;
  oficial: Pick<PontoOficialConsultaService, 'mes'> | null;
  /** O papel do fiscal como ele deixou. Abrir fica anotado em Vencimentos. */
  oPapel: () => Promise<{ bytes: Buffer; nome: string; mime: string }>;
  /** Um papel de Vencimentos, pelo id. */
  licenca: (id: string) => Promise<{ bytes: Buffer; nome: string; mime: string }>;
}
/** Um arquivo que a linha promete e que não abriu agora. */
export class NaoAbriu extends Error {
  constructor(readonly oQue: string, causa?: unknown) {
    super(`não abriu: ${oQue}`);
    if (causa !== undefined) Object.assign(this, { cause: causa });
  }
}

/** O que a pasta junta num arquivo, em claro. Cifrado ele cresce um terço, e a tabela aceita até 40 MB. */
export const MAXIMO_DA_PASTA = 28 * 1024 * 1024;
export class PastaGrande extends Error {
  constructor() {
    super('a pasta passa do tamanho que o link leva');
  }
}

/** De quem é a pasta, e de que dias. */
export interface Alvo {
  ex: Executor;
  u: AuthUser;
  /** O nome de quem monta: a planilha da cozinha diz quem a baixou. */
  quem: string | null;
  tenantId: string;
  loja: Loja;
  /** Empresa de uma loja só: a linha gravada sem loja é dela. */
  sozinha: boolean;
  caso: CasoDoBanco;
  pontos: readonly PontoLido[];
  periodo: Periodo;
  chaves: readonly Chave[];
  /** O que o papel escreve: é por aqui que se sabe de que aparelho ou de que licença ele fala. */
  palavras: string;
  agora: Date;
  hoje: string;
  liberado: Liberado | null;
  /** Uma foto que outra peça guarda na mídia. Não abriu: `NaoAbriu`, e a pasta não sai dizendo que ela vai. */
  abrir: (ref: string, oQue: string) => Promise<{ bytes: Buffer; mime: string }>;
  pecas: Pecas;
  /** O que dois papéis leem igual (a equipe, as notas) é lido uma vez só. */
  guardado: Map<string, Promise<unknown>>;
}

/** `chave`: a da linha da tela (`arrumado:<id>`), para sair junto com ela quando a pessoa a tira. `peca`: a compra de que esta foto é, para abrir só ela. */
export interface ArquivoDaPasta { chave: string; nome: string; mime: string; bytes: Buffer; peca?: string }
export type Quer = (chave: string) => boolean;
/**
 * O que um leitor devolve. `marca` é o que muda no registro sem mudar a linha da tela (a medida corrigida dentro da faixa): entra no retrato do que saiu, e é por
 * ela que "mudou depois" aparece.
 */
export type Colhido<F> = { v: F; marca?: unknown; arquivos: (quer: Quer) => Promise<ArquivoDaPasta[]> } | { nao: Porque };

export const DIA_MS = 24 * 60 * 60_000;
export const PDF = 'application/pdf';
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const relogioDe = (a: Pick<Alvo, 'loja'>): RelogioDaLoja => relogioDaLoja(a.loja.fuso);
/** A linha é desta loja, ou não diz a loja e a empresa só tem esta. */
export const daLoja = (a: Pick<Alvo, 'loja' | 'sozinha'>, coluna: SQL): SQL => (a.sozinha ? sql`(${coluna} = ${a.loja.id}::uuid or ${coluna} is null)` : sql`${coluna} = ${a.loja.id}::uuid`);
export function umaVez<T>(a: Pick<Alvo, 'guardado'>, qual: string, ler: () => Promise<T>): Promise<T> {
  let p = a.guardado.get(qual) as Promise<T> | undefined;
  if (!p) a.guardado.set(qual, (p = ler()));
  return p;
}

/** Um nome que o Windows aceita, curto o bastante para abrir numa pasta comprida. */
export const nomeLimpo = (t: string): string => t.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90).trim();
const EXTENSAO: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const extensaoDe = (mime: string): string => EXTENSAO[mime] ?? 'bin';
/** Um arquivo só, com o nome da própria linha. */
export const umArquivo = (a: Omit<ArquivoDaPasta, 'nome'>, nome: string, extensao: string): ArquivoDaPasta => ({ ...a, nome: `${nomeLimpo(nome)}.${extensao}` });
