import { abrirZip, abrirZipEmBytes } from './abrir-zip.teste-spec';
import { zip, zipAosPoucos, type NoZip } from './zip';

// O escritor de zip: o que sai abre num descompactador (tamanho e CRC de cada arquivo), com pasta, acento e arquivo binário; e o que vai aos
// poucos é o mesmo, byte a byte, do que vai de uma vez.

const FOTO = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 37) % 256));
const ARQUIVOS: NoZip[] = [
  { nome: 'centro/notas/3526.xml', conteudo: '<nfeProc>açúcar</nfeProc>' },
  { nome: 'centro/cupom.jpg', conteudo: FOTO },
  { nome: 'relação das notas.csv', conteudo: '' },
];
const juntar = async (pedacos: AsyncGenerator<Buffer>) => {
  const todos: Buffer[] = [];
  for await (const p of pedacos) todos.push(p);
  return { bytes: Buffer.concat(todos), quantos: todos.length };
};

describe('escrever zip', () => {
  it('abre de volta com a pasta, o acento e os bytes de cada arquivo', () => {
    const lido = abrirZipEmBytes(zip(ARQUIVOS));
    expect(Object.keys(lido)).toEqual(ARQUIVOS.map((a) => a.nome));
    expect(lido['centro/cupom.jpg'].equals(FOTO)).toBe(true);
    expect(abrirZip(zip(ARQUIVOS))['centro/notas/3526.xml']).toBe('<nfeProc>açúcar</nfeProc>');
    expect(lido['relação das notas.csv']).toHaveLength(0);
    expect(abrirZip(zip([]))).toEqual({});
  });

  it('aos poucos é o mesmo arquivo, e cada um sai assim que fica pronto', async () => {
    async function* chegando() {
      for (const a of ARQUIVOS) yield a;
    }
    const { bytes, quantos } = await juntar(zipAosPoucos(chegando()));
    expect(bytes.equals(zip(ARQUIVOS))).toBe(true);
    expect(quantos).toBe(ARQUIVOS.length + 1); // um pedaço por arquivo e o índice no fim
  });

  it('com milhares de notas ou um PDF grande, o processo continua atendendo os outros, e o arquivo é o mesmo', async () => {
    const muitos: NoZip[] = Array.from({ length: 1000 }, (_, i) => ({ nome: `centro/${i}.xml`, conteudo: `<nota numero="${i}"/>` }));
    const grande: NoZip = { nome: 'cupons.pdf', conteudo: Buffer.concat(Array.from({ length: 1500 }, () => FOTO)) }; // 4,5 MB
    let atendidos = 0;
    const atender = (): void => { atendidos += 1; vez = setImmediate(atender); };
    let vez = setImmediate(atender);
    const daVez = async (arquivos: NoZip[]): Promise<number> => {
      const antes = atendidos;
      const { bytes } = await juntar(zipAosPoucos(arquivos));
      expect(bytes.equals(zip(arquivos))).toBe(true);
      return atendidos - antes;
    };
    try {
      expect(await daVez(muitos)).toBeGreaterThanOrEqual(19); // um a cada 50
      expect(await daVez([grande])).toBeGreaterThanOrEqual(3); // um a cada 2 MB da conta, e a compressão fora da linha principal
    } finally {
      clearImmediate(vez);
    }
  });

  it('mais arquivos do que o zip comum conta é erro antes de começar, nunca um arquivo que não abre', () => {
    const muitos = Array.from({ length: 0x10000 }, (_, i) => ({
      nome: String(i),
      get conteudo(): string {
        throw new Error('não era para começar');
      },
    }));
    expect(() => zip(muitos)).toThrow('zip grande demais: 65536 arquivos');
    expect(() => zip(muitos.slice(1))).toThrow('não era para começar'); // 65.535 ainda cabem
  });
});
