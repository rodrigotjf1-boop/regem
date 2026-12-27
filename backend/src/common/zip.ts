import { setImmediate as soltarAVez } from 'node:timers/promises';
import { promisify } from 'node:util';
import { deflateRaw, deflateRawSync } from 'node:zlib';

// ESCRITOR DE ZIP, sem dependência externa: o que o .xlsx é por dentro (`escrever-planilha.ts`) e o que junta vários arquivos num só. O mesmo
// conteúdo gera o mesmo arquivo, byte a byte. O nome de cada arquivo leva a pasta dele: "centro/ponto-centro.pdf".

export type NoZip = { nome: string; conteudo: string | Buffer };
const emBytes = (a: NoZip): Buffer => (typeof a.conteudo === 'string' ? Buffer.from(a.conteudo, 'utf8') : a.conteudo);

// CRC-32 à mão: escrito quando a imagem era node:20, sem o `zlib.crc32` (só existe a partir do Node 20.15/22.2).
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function seguirCrc(c: number, buf: Buffer): number {
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return c;
}
const fecharCrc = (c: number): number => (c ^ 0xffffffff) >>> 0;
const crc32 = (buf: Buffer): number => fecharCrc(seguirCrc(0xffffffff, buf));

const DATA_DOS = 0x21; // 01/01/1980 — data fixa: o mesmo conteúdo gera o mesmo arquivo

/** Um arquivo: o que vai na vez dele (cabeçalho, nome e conteúdo comprimido) e a linha dele no índice do fim. */
type Pronto = { comprimido: Buffer; crc: number; tamanho: number };
function umArquivo(nomeDele: string, { comprimido, crc, tamanho }: Pronto, offset: number): { partes: Buffer[]; indice: Buffer[]; tamanho: number } {
  const nome = Buffer.from(nomeDele, 'utf8');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // versão para extrair
  local.writeUInt16LE(0x0800, 6); // nomes em UTF-8
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt16LE(DATA_DOS, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(comprimido.length, 18);
  local.writeUInt32LE(tamanho, 22);
  local.writeUInt16LE(nome.length, 26);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0);
  c.writeUInt16LE(20, 4);
  c.writeUInt16LE(20, 6);
  c.writeUInt16LE(0x0800, 8);
  c.writeUInt16LE(8, 10);
  c.writeUInt16LE(DATA_DOS, 14);
  c.writeUInt32LE(crc, 16);
  c.writeUInt32LE(comprimido.length, 20);
  c.writeUInt32LE(tamanho, 24);
  c.writeUInt16LE(nome.length, 28);
  c.writeUInt32LE(offset, 42);
  return { partes: [local, nome, comprimido], indice: [c, nome], tamanho: 30 + nome.length + comprimido.length };
}

const aprontar = (dados: Buffer): Pronto => ({ comprimido: deflateRawSync(dados), crc: crc32(dados), tamanho: dados.length });

/** O zip comum conta até 65.535 arquivos e 4 GB: passar disso daria um arquivo que não abre. A recusa vem antes do trabalho. */
function cabe(quantos: number, bytes: number): void {
  if (quantos > 0xffff || bytes > 0xffffffff) throw new Error(`zip grande demais: ${quantos} arquivos, ${bytes} bytes`);
}

/** O índice de tudo o que foi e o fim do arquivo. */
function oFim(quantos: number, indice: readonly Buffer[], offset: number): Buffer {
  const diretorio = Buffer.concat(indice);
  cabe(quantos, offset + diretorio.length);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(quantos, 8);
  fim.writeUInt16LE(quantos, 10);
  fim.writeUInt32LE(diretorio.length, 12);
  fim.writeUInt32LE(offset, 16);
  return Buffer.concat([diretorio, fim]);
}

/** Tudo de uma vez, para o que cabe na memória. */
export function zip(arquivos: readonly NoZip[]): Buffer {
  cabe(arquivos.length, 0);
  const [partes, indice]: [Buffer[], Buffer[]] = [[], []];
  let offset = 0;
  for (const a of arquivos) {
    const um = umArquivo(a.nome, aprontar(emBytes(a)), offset);
    partes.push(...um.partes);
    indice.push(...um.indice);
    offset += um.tamanho;
  }
  return Buffer.concat([...partes, oFim(arquivos.length, indice, offset)]);
}

/** De quantos em quantos arquivos o processo atende quem está esperando: uma nota leva 0,1 ms, e o mês de uma empresa tem milhares. */
const POR_VEZ = 50;
/** O arquivo maior que isto se comprime fora da linha principal do processo, e a conta dele vai em pedaços deste tamanho. */
const GRANDE = 2 * 1024 * 1024;
const comprimirFora = promisify(deflateRaw);

async function aprontarSemSegurar(dados: Buffer): Promise<Pronto> {
  if (dados.length <= GRANDE) return aprontar(dados);
  let c = 0xffffffff;
  for (let i = 0; i < dados.length; i += GRANDE) {
    c = seguirCrc(c, dados.subarray(i, i + GRANDE));
    await soltarAVez();
  }
  return { comprimido: await comprimirFora(dados), crc: fecharCrc(c), tamanho: dados.length };
}

/** O mesmo zip, um arquivo de cada vez: só o índice fica na memória, quem recebe já vai baixando, e o processo continua atendendo os outros. */
export async function* zipAosPoucos(arquivos: Iterable<NoZip> | AsyncIterable<NoZip>): AsyncGenerator<Buffer> {
  const indice: Buffer[] = [];
  let [quantos, offset] = [0, 0];
  for await (const a of arquivos) {
    const um = umArquivo(a.nome, await aprontarSemSegurar(emBytes(a)), offset);
    indice.push(...um.indice);
    offset += um.tamanho;
    quantos += 1;
    cabe(quantos, offset);
    yield Buffer.concat(um.partes);
    if (quantos % POR_VEZ === 0) await soltarAVez();
  }
  yield oFim(quantos, indice, offset);
}
