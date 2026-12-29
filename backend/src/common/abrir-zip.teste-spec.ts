import { inflateRawSync } from 'node:zlib';

// APOIO DE TESTE: abre um zip como um descompactador, conferindo cada cabeçalho, o tamanho e o CRC. Serve à planilha (.xlsx) e ao zip de arquivos.

const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const byte of b) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
};

/** Cada arquivo do zip, em bytes, na ordem em que foi gravado. */
export function abrirZipEmBytes(buf: Buffer): Record<string, Buffer> {
  const fim = buf.length - 22;
  expect(buf.readUInt32LE(fim)).toBe(0x06054b50);
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  expect(p + buf.readUInt32LE(fim + 12)).toBe(fim); // o diretório termina onde começa o fim
  const partes: Record<string, Buffer> = {};
  for (let n = 0; n < total; n++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const crc = buf.readUInt32LE(p + 16);
    const comprimido = buf.readUInt32LE(p + 20);
    const tamanho = buf.readUInt32LE(p + 24);
    const lenNome = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.toString('utf8', p + 46, p + 46 + lenNome);
    // o cabeçalho local repete nome, CRC e tamanhos
    expect(buf.readUInt32LE(local)).toBe(0x04034b50);
    expect(buf.readUInt32LE(local + 14)).toBe(crc);
    expect(buf.readUInt32LE(local + 18)).toBe(comprimido);
    expect(buf.readUInt32LE(local + 22)).toBe(tamanho);
    expect(buf.toString('utf8', local + 30, local + 30 + lenNome)).toBe(nome);
    const dados = inflateRawSync(buf.subarray(local + 30 + lenNome, local + 30 + lenNome + comprimido));
    expect(dados.length).toBe(tamanho);
    expect(crc32(dados)).toBe(crc);
    expect(partes[nome]).toBeUndefined(); // dois arquivos com o mesmo nome: quem abre fica com um só
    partes[nome] = dados;
    p += 46 + lenNome;
  }
  expect(p).toBe(fim);
  return partes;
}

/** O mesmo, com cada arquivo em texto. */
export const abrirZip = (buf: Buffer): Record<string, string> =>
  Object.fromEntries(Object.entries(abrirZipEmBytes(buf)).map(([nome, dados]) => [nome, dados.toString('utf8')]));

const semEscape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const posicao = (letras: string) => [...letras].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;

/** Todas as folhas de uma planilha do nosso escritor, pelo nome e na ordem. A célula que não foi escrita vem vazia. (O leitor do projeto, `lerXlsx`, só lê a primeira.) */
export function folhasDaPlanilha(buf: Buffer): Record<string, string[][]> {
  const partes = abrirZip(buf);
  const destino = new Map([...partes['xl/_rels/workbook.xml.rels'].matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2]]));
  return Object.fromEntries(
    [...partes['xl/workbook.xml'].matchAll(/<sheet name="([^"]*)" sheetId="\d+" r:id="(rId\d+)"\/>/g)].map((s) => [
      semEscape(s[1]),
      [...partes[`xl/${destino.get(s[2])}`].matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map((r) => {
        const linha: string[] = [];
        for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"[^>]*>(?:<v>([^<]*)<\/v>|<is><t[^>]*>([^<]*)<\/t><\/is>)<\/c>/g)) linha[posicao(c[1])] = semEscape(c[2] ?? c[3]);
        return Array.from(linha, (v) => v ?? '');
      }),
    ]),
  );
}
