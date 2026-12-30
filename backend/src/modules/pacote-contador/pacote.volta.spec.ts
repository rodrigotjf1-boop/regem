import { deflateSync, inflateSync } from 'node:zlib';
import { jpegDe } from '../../common/abrir-pdf.teste-spec';
import { PdfMinimo } from '../vencimentos/leitor/pdf-minimo';
import { DEZEMBRO } from './pacote.exemplo.teste-spec';
import { fotoEmPdf } from './pacote.volta-pdf';
import {
  BYTES_POR_ARQUIVO, deVolta, guardarComoContracheque, naoCabeHoje, NO_DIA, nomeDaVolta, nomeParaBaixar, oQueSeEspera, pareceContracheque, podeMandar, resumoDaEntrega, saiEm, tamanhoEscrito, voltaParaConferir,
  type VoltaGuardada,
} from './pacote.volta';

// As guias que voltam, sem banco: o que se espera, o que cabe, o que cada lado lê, e a foto que vira PDF.

const HOJE = '2027-01-08';
const em = (dia: string, hora = '14:10'): Date => new Date(`${dia}T${hora}:00-03:00`);
const NADA = { link: { arquivos: 0, bytes: 0 }, empresa: { arquivos: 0, bytes: 0 } };
const volta = (x: Partial<VoltaGuardada> = {}): VoltaGuardada => ({ id: 'v1', pessoaId: 'p1', tipo: 'guia', nome: 'das-12-2026.pdf', bytes: 412_000, situacao: 'a_conferir', em: em('2027-01-08'), apagado: false, ...x });

describe('o que se espera de cada pessoa', () => {
  it('o fiscal ouve só do DAS, a folha só do que é dela, e quem cuida de tudo ouve os dois', () => {
    expect(oQueSeEspera(DEZEMBRO, 'fiscal')).toBe('O DAS de dezembro. Vence em 20/01.');
    expect(oQueSeEspera(DEZEMBRO, 'folha')).toBe('A guia do FGTS e a do INSS de dezembro, que vencem em 20/01, e os contracheques.');
    expect(oQueSeEspera(DEZEMBRO, 'tudo')).toBe('O DAS de dezembro. Vence em 20/01. A guia do FGTS e a do INSS de dezembro, que vencem em 20/01, e os contracheques.');
  });

  it('a data é a da agenda: em fevereiro o dia 20 é sábado, o FGTS antecipa e o DAS passa', () => {
    expect(oQueSeEspera('2027-01', 'fiscal')).toBe('O DAS de janeiro. Vence em 22/02.');
    expect(oQueSeEspera('2027-01', 'folha')).toContain('vencem em 19/02');
  });

  it('quem cuida só do fiscal não manda contracheque, nem fica sabendo que alguém manda', () => {
    expect([podeMandar('fiscal', 'guia'), podeMandar('fiscal', 'contracheques'), podeMandar('folha', 'contracheques'), podeMandar('tudo', 'contracheques')]).toEqual([true, false, true, true]);
    expect(JSON.stringify(deVolta(DEZEMBRO, 'fiscal', []))).not.toMatch(/contracheque|folha|FGTS|INSS/i);
  });

  it('o título do PDF diz que é contracheque, e o de uma guia nunca diz', () => {
    for (const t of ['RECIBO DE PAGAMENTO DE SALÁRIO  Burger da Praça', 'Demonstrativo de Pagamento Mensal', 'Holerite 12/2026', 'CONTRA-CHEQUE', 'Folha de pagamento analítica'])
      expect([t, pareceContracheque(t)]).toEqual([t, true]);
    for (const t of ['Documento de Arrecadação do Simples Nacional', 'GFD - Guia do FGTS Digital · folha de pagamento 12/2026', 'DARF Documento de Arrecadação de Receitas Federais', 'Recibo de entrega', ''])
      expect([t, pareceContracheque(t)]).toEqual([t, false]);
  });
});

describe('quanto cabe num dia', () => {
  it('conta por link e por empresa, em arquivos e em megas, até o último que cabe', () => {
    const { link, empresa } = NO_DIA;
    expect(naoCabeHoje(NADA, BYTES_POR_ARQUIVO)).toBeNull();
    expect(naoCabeHoje({ ...NADA, link: { arquivos: link.arquivos - 1, bytes: 0 } }, 1)).toBeNull();
    expect(naoCabeHoje({ ...NADA, link: { arquivos: link.arquivos, bytes: 0 } }, 1)).toContain('demais hoje');
    expect(naoCabeHoje({ ...NADA, link: { arquivos: 1, bytes: link.bytes - 10 } }, 10)).toBeNull();
    expect(naoCabeHoje({ ...NADA, link: { arquivos: 1, bytes: link.bytes - 10 } }, 11)).toContain('demais hoje');
    expect(naoCabeHoje({ ...NADA, empresa: { arquivos: empresa.arquivos, bytes: 0 } }, 1)).toContain('demais hoje');
  });
});

describe('o que cada lado lê', () => {
  it('a página diz que chegou, que a loja conferiu ou que devolveu; nunca lançada, paga nem o motivo', () => {
    const p = deVolta(DEZEMBRO, 'tudo', [
      volta({ em: em('2027-01-06') }), volta({ em: em('2027-01-07'), situacao: 'conferida', nome: 'fgts.pdf' }), volta({ em: em('2027-01-08'), situacao: 'recusada', nome: 'outra.pdf' }),
      volta({ em: em('2027-01-05'), tipo: 'contracheques', nome: 'holerites.pdf' }),
    ]);
    expect(p.jaChegou.map((v) => [v.nome, v.situacao, v.frase])).toEqual([
      ['outra.pdf', 'devolvida', 'A loja devolveu.'], ['fgts.pdf', 'conferida', 'A loja já conferiu.'], ['das-12-2026.pdf', 'chegou', 'Chegou. A loja confere antes de lançar.'],
      ['holerites.pdf', 'chegou', 'Chegou. Só a direção da empresa vê.'],
    ]);
    expect(JSON.stringify(p)).not.toMatch(/lançad|paga\b|pago/i);
    expect([p.porVez, p.megas]).toEqual([5, 10]);
  });

  it('o presidente lê quem mandou, quando, e até que dia o arquivo fica', () => {
    const daRita = { versao: 0, quem: 'Rita Moraes', mes: DEZEMBRO, motivo: null };
    expect(voltaParaConferir({ ...volta(), ...daRita }, '2027-01-15', HOJE)).toMatchObject({
      frase: 'Rita Moraes mandou em 08/01, às 14:10, pela página do pacote de dezembro.', tamanho: '402 KB', sai: { dia: '2027-02-07', perto: false, texto: 'Sai daqui em domingo, 07/02, se ninguém conferir.' },
    });
    expect(voltaParaConferir({ ...volta(), ...daRita }, '2027-01-15', '2027-02-02').sai).toMatchObject({ perto: true });
    expect(voltaParaConferir({ ...volta({ tipo: 'contracheques' }), ...daRita }, '2027-01-15', HOJE).sai).toEqual({ dia: '2027-01-15', perto: false, texto: 'Fica até sexta, 15/01, enquanto o link vale.' });
    expect(voltaParaConferir({ ...volta({ situacao: 'conferida' }), ...daRita }, null, HOJE).sai).toBeNull();
    expect(saiEm(em('2026-12-31', '23:50'))).toBe('2027-01-30');
  });

  it('antes de guardar com os da folha, ele lê até quando o arquivo fica: o prazo do link, ou hoje, se o link já venceu', () => {
    expect(guardarComoContracheque(DEZEMBRO, '2027-01-15', HOJE)).toBe('Vai para os contracheques de dezembro, que só você vê, e fica até sexta, 15/01, enquanto o link vale.');
    expect(guardarComoContracheque(DEZEMBRO, null, HOJE)).toContain('se apaga hoje: baixe antes');
  });

  it('o nome do arquivo é dado de fora: sem caminho, sem endereço e nunca vazio', () => {
    expect(nomeDaVolta('C:\\fakepath\\DAS dezembro.pdf')).toBe('DAS dezembro.pdf');
    expect(nomeDaVolta('../../etc/guia.pdf')).toBe('guia.pdf');
    expect(nomeDaVolta('pague em https://golpe.exemplo agora.pdf')).not.toContain('golpe');
    expect([nomeDaVolta(''), nomeDaVolta(undefined), nomeDaVolta('\u200b')]).toEqual(['arquivo', 'arquivo', 'arquivo']);
    expect([nomeParaBaixar('guia.JPG'), nomeParaBaixar('das.pdf'), nomeParaBaixar('das')]).toEqual(['guia.pdf', 'das.pdf', 'das.pdf']);
  });

  it('o resumo do envio conta o que chegou e o que não chegou', () => {
    const L = (...x: boolean[]) => resumoDaEntrega(x.map((chegou, i) => ({ nome: `${i}`, chegou, frase: '' })));
    expect([L(true), L(true, true), L(true, false, true), L(false), L(false, false)]).toEqual([
      'Chegou.', 'Chegaram os 2 arquivos.', 'Chegaram 2 de 3. Veja abaixo o que não chegou.', 'O arquivo não chegou.', 'Nenhum arquivo chegou.',
    ]);
    expect([tamanhoEscrito(300), tamanhoEscrito(2_600_000)]).toEqual(['1 KB', '2,5 MB']);
  });
});

// ─── A foto que vira PDF ─────────────────────────────────────────────────────────────────────────

const pedaco = (tipo: string, corpo: Buffer): Buffer => {
  const tam = Buffer.alloc(4);
  tam.writeUInt32BE(corpo.length);
  return Buffer.concat([tam, Buffer.from(tipo, 'latin1'), corpo, Buffer.alloc(4)]);
};
const cabecalho = (l: number, a: number, bits: number, cor: number, entrelacada = 0): Buffer => {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(l, 0);
  b.writeUInt32BE(a, 4);
  b.set([bits, cor, 0, 0, entrelacada], 8);
  return b;
};
const png = (cabeca: Buffer, cru: Buffer, paleta?: Buffer): Buffer =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pedaco('IHDR', cabeca), ...(paleta ? [pedaco('PLTE', paleta)] : []), pedaco('IDAT', deflateSync(cru)), pedaco('IEND', Buffer.alloc(0))]);
const imagemDe = (pdf: Buffer): string => pdf.toString('latin1').split('5 0 obj')[1];
const pontosDe = (pdf: Buffer): Buffer => {
  const t = imagemDe(pdf);
  return inflateSync(Buffer.from(t.slice(t.indexOf('stream\n') + 7, t.lastIndexOf('\nendstream')), 'latin1'));
};

describe('a foto vira um PDF de uma página', () => {
  it('a JPG e a PNG sem transparência entram como vieram', async () => {
    const jpg = await fotoEmPdf(jpegDe(900, 1600), 'image/jpeg');
    const cru = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 9, 9, 9]);
    const colorida = await fotoEmPdf(png(cabecalho(2, 2, 8, 2), cru), 'image/png');
    for (const pdf of [jpg, colorida]) expect(PdfMinimo.abrir(pdf!).paginas).toBe(1);
    expect(imagemDe(colorida!)).toContain('/Width 2/Height 2/ColorSpace /DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 3');
    expect(pontosDe(colorida!)).toEqual(cru);
    const daPaleta = await fotoEmPdf(png(cabecalho(8, 1, 1, 3), Buffer.from([0, 0b10101010]), Buffer.from([0, 0, 0, 255, 255, 255])), 'image/png');
    expect(imagemDe(daPaleta!)).toContain('/ColorSpace [/Indexed /DeviceRGB 1 <000000ffffff>]/BitsPerComponent 1');
  });

  it('a com transparência ganha fundo branco, com cada filtro de linha desfeito', async () => {
    // Cinco linhas de 2 pontos RGBA, uma de cada filtro, todas valendo (10,20,30) opaco e (200,100,0) meio transparente.
    const linha = [10, 20, 30, 255, 200, 100, 0, 128];
    const cru: number[] = [];
    let acima = new Array(8).fill(0);
    for (let f = 0; f <= 4; f++) {
      const paeth = (a: number, b: number, c: number) => { const p = a + b - c; const [x, y, z] = [p - a, p - b, p - c].map(Math.abs); return x <= y && x <= z ? a : y <= z ? b : c; };
      cru.push(f, ...linha.map((v, i) => {
        const [a, b, c] = [i >= 4 ? linha[i - 4] : 0, acima[i], i >= 4 ? acima[i - 4] : 0];
        return (v - [0, a, b, (a + b) >> 1, paeth(a, b, c)][f] + 512) % 256;
      }));
      acima = linha;
    }
    const pdf = await fotoEmPdf(png(cabecalho(2, 5, 8, 6), Buffer.from(cru)), 'image/png');
    expect([...pontosDe(pdf!)]).toEqual(Array.from({ length: 5 }, () => [10, 20, 30, 227, 177, 127]).flat());
  });

  it('a que mente no tamanho, a entrelaçada, a estragada e a enorme não passam', async () => {
    const ok = Buffer.alloc(18);
    // Diz 2×2 e abre um milhão de bytes: para no tamanho que ela disse ter.
    expect(await fotoEmPdf(png(cabecalho(2, 2, 8, 6), Buffer.alloc(1_000_000)), 'image/png')).toBeNull();
    expect(await fotoEmPdf(png(cabecalho(2, 2, 8, 6, 1), ok), 'image/png')).toBeNull();
    expect(await fotoEmPdf(png(cabecalho(2, 2, 8, 6), ok).subarray(0, 50), 'image/png')).toBeNull();
    expect(await fotoEmPdf(png(cabecalho(60_000, 60_000, 8, 2), ok), 'image/png')).toBeNull();
    expect(await fotoEmPdf(png(cabecalho(5000, 5000, 8, 6), ok), 'image/png')).toBeNull();
    expect(await fotoEmPdf(Buffer.from([0xff, 0xd8, 0xff, 0x00]), 'image/jpeg')).toBeNull();
  });
});
