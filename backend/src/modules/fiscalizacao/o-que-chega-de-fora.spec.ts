import { LIMITE_DA_ADMISSAO } from '../admissao/arquivo-da-admissao';
import { jpegDeTeste, pdfDeTeste } from '../vencimentos/leitor/papeis.teste-spec';
import { LIMITE_DO_PAPEL } from '../vencimentos/vencimentos.regras';
import { fotoConferida } from './fotos.service';
import { pontosDoTexto } from './na-lista-da-loja';
import { umPapelSo } from './papeis.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE CHEGA DE FORA (QF1; V127): a lista que a pessoa digita e as fotos que o celular manda. O tipo do arquivo sai dos bytes, nunca do nome; o papel de saúde
// não entra; e o que está escrito no papel não vira ordem nenhuma: aqui só se mede e se guarda.

const codigo = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e: any) {
    return `${e.getStatus()} ${e.getResponse().code}`;
  }
  return 'passou';
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const pagina = (marca = 0, originalname = 'pagina.jpg') => ({ buffer: jpegDeTeste(900, 1200, 1, marca), originalname });

describe('o que o fiscal pediu para arrumar', () => {
  it('uma coisa por linha; o traço, a bolinha e o número da frente saem', () => {
    expect(pontosDoTexto('- Fechar o ralo\n•  Trocar   a borracha\r\n1. Pintar a parede\n2) Etiquetar\n\n   \n– Telar a janela')).toEqual(['Fechar o ralo', 'Trocar a borracha', 'Pintar a parede', 'Etiquetar', 'Telar a janela']);
    // O número que faz parte da frase fica.
    expect(pontosDoTexto('2 extintores vencidos\n1.500 lumens na cozinha')).toEqual(['2 extintores vencidos', '1.500 lumens na cozinha']);
    for (const nada of ['', '  \n \n', null, undefined]) expect(pontosDoTexto(nada)).toEqual([]);
  });

  it('até 10 por vez, cada uma com até 200 letras', () => {
    const linhas = (n: number) => Array.from({ length: n }, (_, i) => `coisa ${i}`).join('\n');
    expect(pontosDoTexto(linhas(10))).toHaveLength(10);
    expect(codigo(() => pontosDoTexto(linhas(11)))).toBe('400 MUITAS_COISAS');
    expect(pontosDoTexto('x'.repeat(200))).toHaveLength(1);
    expect(codigo(() => pontosDoTexto('x'.repeat(201)))).toBe('400 TEXTO_COMPRIDO');
  });
});

describe('a foto do papel', () => {
  it('uma foto vai como está; várias viram um PDF só, na ordem em que vieram', () => {
    const uma = umPapelSo([pagina(1, 'IMG_0001.JPG')]);
    expect([uma.mime, uma.bytes.equals(pagina(1).buffer)]).toEqual(['image/jpeg', true]);
    const juntas = umPapelSo([pagina(1), pagina(2)]);
    expect([juntas.mime, juntas.bytes.subarray(0, 5).toString('latin1')]).toEqual(['application/pdf', '%PDF-']);
    expect(juntas.bytes.indexOf(pagina(1).buffer)).toBeGreaterThan(0);
    expect(juntas.bytes.indexOf(pagina(2).buffer)).toBeGreaterThan(juntas.bytes.indexOf(pagina(1).buffer));
    // As mesmas páginas em outra ordem são outro papel; as mesmas na mesma ordem, o mesmo.
    expect(umPapelSo([pagina(1), pagina(2)]).hash).toBe(juntas.hash);
    expect(umPapelSo([pagina(2), pagina(1)]).hash).not.toBe(juntas.hash);
  });

  it('o PDF vai sozinho; sem foto, com arquivo que não é foto ou com páginas que não juntam, volta com o motivo', () => {
    const pdf = pdfDeTeste([['AUTO DE INFRAÇÃO', 'Prazo de 15 dias para defesa']]);
    expect(umPapelSo([{ buffer: pdf, originalname: 'auto.pdf' }]).mime).toBe('application/pdf');
    for (const nada of [undefined, [], [{}], [{ buffer: Buffer.alloc(0) }]]) expect(codigo(() => umPapelSo(nada as any))).toBe('400 SEM_FOTO');
    // O nome diz foto, e os bytes dizem outra coisa: valem os bytes.
    expect(codigo(() => umPapelSo([{ buffer: Buffer.from('<html><script>'), originalname: 'foto.jpg' }]))).toBe('400 NAO_E_FOTO');
    expect(codigo(() => umPapelSo([pagina(1), { buffer: Buffer.from('MZ....'), originalname: 'pagina.jpg' }]))).toBe('400 NAO_E_FOTO');
    expect(codigo(() => umPapelSo([pagina(1), { buffer: PNG, originalname: 'pagina.png' }]))).toBe('400 FOTOS_NAO_JUNTAM');
    expect(codigo(() => umPapelSo([{ buffer: Buffer.concat([pagina(1).buffer, Buffer.alloc(LIMITE_DO_PAPEL)]) }]))).toBe('413 ARQUIVO_GRANDE');
  });

  it('o papel de saúde não entra, nem com o nome de auto', () => {
    const atestado = pdfDeTeste([['ATESTADO MÉDICO', 'Atesto que o paciente precisa de 3 dias de afastamento. CID M54.5', 'CRM 00000']]);
    expect(codigo(() => umPapelSo([{ buffer: atestado, originalname: 'auto-de-infracao.pdf' }]))).toBe('400 PAPEL_DE_SAUDE');
  });
});

describe('a foto de um passo', () => {
  it('o tipo sai dos bytes, até 5 MB; sem foto, nada', () => {
    expect(fotoConferida(undefined)).toBeNull();
    expect(fotoConferida({})).toBeNull();
    expect(fotoConferida({ buffer: Buffer.alloc(0) })).toBeNull();
    expect(fotoConferida({ buffer: pagina().buffer })?.mime).toBe('image/jpeg');
    expect(fotoConferida({ buffer: PNG })?.mime).toBe('image/png');
    expect(codigo(() => fotoConferida({ buffer: Buffer.from('<svg onload=1>') }))).toBe('400 NAO_E_FOTO');
    expect(codigo(() => fotoConferida({ buffer: Buffer.concat([pagina().buffer, Buffer.alloc(LIMITE_DA_ADMISSAO)]) }))).toBe('413 FOTO_GRANDE');
  });
});
