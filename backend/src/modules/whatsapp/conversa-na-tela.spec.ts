import { BadRequestException } from '@nestjs/common';
import {
  BUSCA_MAX,
  MIDIAS_DA_TELA,
  MIDIA_NA_TELA,
  MAX_MIDIA_NA_TELA,
  MIDIA_NAO_ABRE,
  casaComABusca,
  casaPelosOitoUltimos,
  entenderBusca,
  lerDataUrl,
  tetoDoBase64,
  midiaNaTela,
  previaNaLista,
  respostaDaMidia,
  semAcento,
  tipoParaATela,
  tipoPelosBytes,
} from './conversa-na-tela';

// A BUSCA E A MÍDIA DA CAIXA DE CONVERSAS (22/12/2026 — o dono: "o filtro não pega a pesquisa de um contato por número ou
// nome" e "mídias não estão aparecendo na conversa"). As regras puras; o banco, a Meta e a Evolution de mentira estão em
// `mensagens-do-robo-pg.spec.ts`.

const b = (...x: number[]) => Buffer.from(x);
const ascii = (s: string, resto = 8) => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.alloc(resto)]);
const JPG = b(0xff, 0xd8, 0xff, 0xe0);
const PNG = b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0);
const OGG = ascii('OggS');
const MP4 = Buffer.concat([b(0, 0, 0, 0x18), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(4)]);
const M4A = Buffer.concat([b(0, 0, 0, 0x18), Buffer.from('ftypM4A ', 'latin1'), Buffer.alloc(4)]);
const TRESGP = Buffer.concat([b(0, 0, 0, 0x18), Buffer.from('ftyp3gp4', 'latin1'), Buffer.alloc(4)]);
const PDF = ascii('%PDF-1.7');
const ZIP = ascii('PK\x03\x04');
const OLE = b(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0);
const HTML = ascii('<html><script>alert(1)</script>');

describe('o que a caixa de conversas mostra', () => {
  it('a fala com botão, o modelo e a lista são FALA (antes "[mídia] · Ver cardápio"); cada tipo da Meta tem o nome da tela', () => {
    for (const t of ['text', 'interactive', 'button', 'template', '', null]) expect(midiaNaTela(t, 'Ver cardápio')).toBeNull();
    expect(midiaNaTela('image', null)).toBe('imagem');
    expect(midiaNaTela('sticker', null)).toBe('figurinha');
    expect(midiaNaTela('audio', null)).toBe('audio');
    expect(midiaNaTela('video', 'legenda')).toBe('video');
    expect(midiaNaTela('document', 'Cardápio')).toBe('documento');
    expect(midiaNaTela('location', '[localização] -22.9,-43.1')).toBe('localizacao');
    expect(midiaNaTela('reaction', '👍')).toBe('reacao');
    expect(midiaNaTela('edit', null)).toBe('editada');
    expect(midiaNaTela('edit', '✏️ 3 x-bacon')).toBeNull(); // com o texto novo é fala (ERR-2051)
    expect(midiaNaTela('revoke', '🚫 (o cliente apagou uma mensagem)')).toBeNull();
    expect(midiaNaTela('unsupported', null)).toBe('nao_suportada');
    expect(midiaNaTela('contacts', null)).toBe('contato');
    // tipo que a tela não conhece: fala com texto, "outro" sem texto (nunca "[mídia]")
    expect(midiaNaTela('order', 'Pedido do catálogo')).toBeNull();
    expect(midiaNaTela('order', '  ')).toBe('outro');
    // todo nome que o servidor manda está na lista que a tela sabe mostrar (o check do front compara a lista com a tela)
    for (const nome of Object.values(MIDIA_NA_TELA)) expect(MIDIAS_DA_TELA).toContain(nome);
    expect(MIDIAS_DA_TELA).toContain('outro');
  });

  it('a última mensagem na lista: o rótulo do tipo, com a legenda quando há; a localização só com o rótulo', () => {
    expect(previaNaLista('text', 'Oi')).toBe('Oi');
    expect(previaNaLista('interactive', 'Ver cardápio')).toBe('Ver cardápio');
    expect(previaNaLista('text', '  ')).toBeNull();
    expect(previaNaLista('image', null)).toBe('📷 Foto');
    expect(previaNaLista('image', 'veio errado')).toBe('📷 Foto · veio errado');
    expect(previaNaLista('audio', '')).toBe('🎤 Áudio');
    expect(previaNaLista('unsupported', null)).toBe('⚠️ Mensagem que o WhatsApp não repassou');
    expect(previaNaLista('location', '[localização] -22.9,-43.1')).toBe('📍 Localização');
    expect(previaNaLista('edit', '✏️ 3 x-bacon')).toBe('✏️ 3 x-bacon');
    expect(previaNaLista('edit', null)).toBe('✏️ Mensagem editada');
    expect(previaNaLista('order', 'Pedido')).toBe('Pedido');
    expect(previaNaLista('order', null)).toBeNull();
  });
});

describe('a busca da caixa de conversas', () => {
  it('sem acento e em minúsculas — a mesma troca do translate do banco', () => {
    expect(semAcento('João CONCEIÇÃO Ñandú')).toBe('joao conceicao nandu');
    expect(semAcento('e\u0301')).toBe('e'); // o "é" escrito em duas partes vira um só antes da troca
    expect(semAcento(null)).toBe('');
  });

  it('com letra é NOME (sem os curingas do like); sem letra é NÚMERO com as formas; curta = null; longa = 400 antes de tudo', () => {
    expect(entenderBusca('')).toBeNull();
    expect(entenderBusca('   ')).toBeNull();
    expect(entenderBusca(undefined)).toBeNull();
    expect(entenderBusca('Zé')).toEqual({ tipo: 'nome', nome: 'ze' });
    expect(entenderBusca('  Maria   da  Silva ')).toEqual({ tipo: 'nome', nome: 'maria da silva' });
    expect(entenderBusca('50%_off\\')).toEqual({ tipo: 'nome', nome: '50 off' });
    expect(entenderBusca('a')).toBeNull();
    expect(entenderBusca('a%')).toBeNull(); // o curinga não conta como letra
    expect(entenderBusca('12')).toBeNull();
    expect(entenderBusca('(21) 9')).toEqual({ tipo: 'numero', digitos: '219', formas: [] });
    const cel = entenderBusca('+55 (21) 98765-4321');
    expect(cel).toEqual({ tipo: 'numero', digitos: '5521987654321', formas: expect.arrayContaining(['21987654321', '5521987654321', '2187654321', '552187654321']) });
    // sem o 9 também acha o número com o 9
    expect((entenderBusca('2187654321') as any).formas).toEqual(expect.arrayContaining(['5521987654321']));
    expect(entenderBusca('x'.repeat(BUSCA_MAX))).toEqual({ tipo: 'nome', nome: 'x'.repeat(BUSCA_MAX) });
    expect(() => entenderBusca('x'.repeat(BUSCA_MAX + 1))).toThrow(BadRequestException);
    expect(() => entenderBusca('9'.repeat(BUSCA_MAX + 1))).toThrow('A busca aceita até 60 letras.');
  });

  it('a conversa da lista inteira (Evolution) casa pelo nome, pelo nome do cadastro e pelo número com e sem o 9 e o 55', () => {
    const joao = { nome: 'João Paulo', telefone: '5521987654321' };
    const semNome = { nome: null, telefone: '5521912345678' };
    const nome = entenderBusca('joão')!;
    expect(casaComABusca(joao, nome, new Set())).toBe(true);
    expect(casaComABusca(semNome, nome, new Set())).toBe(false);
    // o nome do cliente no cadastro: a chave do telefone (sem o 55, com o 9)
    expect(casaComABusca(semNome, nome, new Set(['21912345678']))).toBe(true);
    expect(casaComABusca(joao, entenderBusca('(21) 98765-4321')!, new Set())).toBe(true);
    expect(casaComABusca(joao, entenderBusca('21 8765-4321')!, new Set())).toBe(true); // sem o 9: as formas do número
    expect(casaComABusca(joao, entenderBusca('98765')!, new Set())).toBe(true);
    expect(casaComABusca(semNome, entenderBusca('98765')!, new Set())).toBe(false);
    expect(casaComABusca({ nome: 'Sem número', telefone: '' }, entenderBusca('98765')!, new Set())).toBe(false);
  });

  it('com o DDD (10 algarismos ou mais), nunca os 8 últimos — casariam outro DDD; sem o DDD (8 ou 9), os 8 últimos valem', () => {
    const outroDdd = { nome: 'Paulo', telefone: '5511987654321' };
    const joao = { nome: 'João', telefone: '5521987654321' };
    expect(casaPelosOitoUltimos('87654321')).toBe(true);
    expect(casaPelosOitoUltimos('987654321')).toBe(true);
    expect(casaPelosOitoUltimos('2187654321')).toBe(false);
    expect(casaPelosOitoUltimos('21987654321')).toBe(false);
    expect(casaPelosOitoUltimos('8765432')).toBe(false);
    for (const t of ['(21) 98765-4321', '21 8765-4321', '+55 21 98765-4321']) {
      expect(casaComABusca(joao, entenderBusca(t)!, new Set())).toBe(true);
      expect(casaComABusca(outroDdd, entenderBusca(t)!, new Set())).toBe(false);
    }
    // sem o DDD: os dois (a pessoa não disse de onde é)
    expect(casaComABusca(outroDdd, entenderBusca('8765-4321')!, new Set())).toBe(true);
    expect(casaComABusca({ telefone: '552187654321' }, entenderBusca('98765-4321')!, new Set())).toBe(true); // a conversa sem o 9
  });
});

describe('a mídia aberta na tela', () => {
  it('o tipo pelos primeiros bytes, nunca pelo que o canal declarou', () => {
    expect(tipoPelosBytes(JPG)).toBe('image/jpeg');
    expect(tipoPelosBytes(PNG)).toBe('image/png');
    expect(tipoPelosBytes(ascii('GIF89a'))).toBe('image/gif');
    expect(tipoPelosBytes(Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WEBP', 'latin1')]))).toBe('image/webp');
    expect(tipoPelosBytes(Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WAVE', 'latin1')]))).toBe('audio/wav');
    expect(tipoPelosBytes(OGG)).toBe('audio/ogg');
    expect(tipoPelosBytes(ascii('#!AMR'))).toBe('audio/amr');
    expect(tipoPelosBytes(ascii('ID3'))).toBe('audio/mpeg');
    expect(tipoPelosBytes(b(0xff, 0xf1, 0x50))).toBe('audio/aac');
    expect(tipoPelosBytes(b(0xff, 0xfb, 0x90))).toBe('audio/mpeg');
    expect(tipoPelosBytes(MP4)).toBe('video/mp4');
    expect(tipoPelosBytes(M4A)).toBe('audio/mp4');
    expect(tipoPelosBytes(TRESGP)).toBe('video/3gpp');
    expect(tipoPelosBytes(b(0x1a, 0x45, 0xdf, 0xa3, 0))).toBe('video/webm');
    expect(tipoPelosBytes(PDF)).toBe('application/pdf');
    expect(tipoPelosBytes(ZIP)).toBe('application/zip');
    expect(tipoPelosBytes(OLE)).toBe('application/x-ole-storage');
    expect(tipoPelosBytes(HTML)).toBeNull();
    expect(tipoPelosBytes(b(1, 2))).toBeNull();
    expect(tipoPelosBytes(null)).toBeNull();
  });

  it('a foto só como imagem, o áudio só como áudio, o vídeo só como vídeo; o documento sempre com tipo seguro', () => {
    expect(tipoParaATela(JPG, 'imagem', 'image/jpeg')).toBe('image/jpeg');
    expect(tipoParaATela(PNG, 'figurinha', 'image/webp')).toBe('image/png'); // os bytes vencem
    expect(tipoParaATela(PDF, 'imagem', 'image/jpeg')).toBeNull();
    expect(tipoParaATela(HTML, 'imagem', 'image/jpeg')).toBeNull();
    expect(tipoParaATela(OGG, 'audio', 'audio/ogg; codecs=opus')).toBe('audio/ogg');
    expect(tipoParaATela(M4A, 'audio', 'audio/mp4')).toBe('audio/mp4');
    expect(tipoParaATela(MP4, 'audio', 'audio/mp4')).toBe('audio/mp4'); // o m4a que vem num contêiner mp4
    expect(tipoParaATela(TRESGP, 'audio', 'audio/3gpp')).toBe('audio/mp4');
    expect(tipoParaATela(b(0x1a, 0x45, 0xdf, 0xa3, 0), 'audio', 'audio/webm')).toBe('audio/webm');
    expect(tipoParaATela(JPG, 'audio', 'audio/ogg')).toBeNull();
    expect(tipoParaATela(MP4, 'video', 'video/mp4')).toBe('video/mp4');
    expect(tipoParaATela(OGG, 'video', 'video/mp4')).toBeNull();
    expect(tipoParaATela(PDF, 'documento', 'application/pdf')).toBe('application/pdf');
    expect(tipoParaATela(HTML, 'documento', 'application/pdf')).toBe('application/octet-stream'); // nunca abre um HTML
    expect(tipoParaATela(HTML, 'documento', 'text/html')).toBe('application/octet-stream');
    const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    expect(tipoParaATela(ZIP, 'documento', docx)).toBe(docx);
    expect(tipoParaATela(ZIP, 'documento', 'text/html')).toBe('application/zip');
    expect(tipoParaATela(OLE, 'documento', 'application/msword')).toBe('application/msword');
    expect(tipoParaATela(OLE, 'documento', 'application/x-msdownload')).toBe('application/octet-stream');
    expect(tipoParaATela(JPG, 'documento', 'application/pdf')).toBe('image/jpeg');
    // sem o tipo da mensagem (a Evolution): o que os bytes dizem
    expect(tipoParaATela(OGG, null, 'audio/ogg')).toBe('audio/ogg');
    expect(tipoParaATela(ZIP, null, docx)).toBe(docx);
    expect(tipoParaATela(OLE, null, 'application/vnd.ms-excel')).toBe('application/vnd.ms-excel');
    expect(tipoParaATela(HTML, null, 'image/png')).toBe('application/octet-stream');
  });

  it('o data URL da Evolution: o limite pelo tamanho do texto ANTES de montar o arquivo; sem conteúdo = 400', () => {
    const ok = lerDataUrl(`data:audio/ogg; codecs=opus;base64,${OGG.toString('base64')}`, 100);
    expect(ok.declarado).toBe('audio/ogg');
    expect(ok.buffer.equals(OGG)).toBe(true);
    expect(() => lerDataUrl(`data:audio/ogg;base64,${Buffer.alloc(200).toString('base64')}`, 100)).toThrow(/não abre aqui/);
    expect(() => lerDataUrl(`data:audio/ogg;base64,${Buffer.alloc(102).toString('base64')}`, 100)).toThrow(/não abre aqui/);
    expect(lerDataUrl(`data:audio/ogg;base64,${Buffer.alloc(100, 1).toString('base64')}`, 100).buffer.length).toBe(100);
    for (const ruim of ['', 'data:audio/ogg,texto', 'https://x/y.ogg', 'data:audio/ogg;base64,', null])
      expect(() => lerDataUrl(ruim, 100)).toThrow('Mídia sem conteúdo.');
    // As recusas são DEFINITIVAS: o código MIDIA_NAO_ABRE (a tela não oferece "tentar de novo").
    for (const ruim of ['', `data:audio/ogg;base64,${Buffer.alloc(200).toString('base64')}`]) {
      let e: any = null;
      try {
        lerDataUrl(ruim, 100);
      } catch (x) {
        e = x;
      }
      expect(e).toBeInstanceOf(BadRequestException);
      expect(e.getResponse()).toMatchObject({ code: MIDIA_NAO_ABRE });
    }
  });

  it('a leitura da Evolution para no base64 do teto mais o envelope: um arquivo de 16 MB cabe, 256 KB a mais não', () => {
    const t = tetoDoBase64(MAX_MIDIA_NA_TELA);
    const jsonDe = (bytes: number) => JSON.stringify({ mimetype: 'video/mp4', fileName: 'x'.repeat(200), base64: 'A'.repeat(Math.ceil(bytes / 3) * 4) }).length;
    expect(jsonDe(MAX_MIDIA_NA_TELA)).toBeLessThanOrEqual(t);
    expect(jsonDe(MAX_MIDIA_NA_TELA + 256 * 1024)).toBeGreaterThan(t);
  });

  it('a resposta à tela leva o arquivo, o tipo conferido e o tamanho', () => {
    expect(respostaDaMidia(JPG, 'image/jpeg')).toEqual({ dataUrl: `data:image/jpeg;base64,${JPG.toString('base64')}`, mime: 'image/jpeg', bytes: 4 });
  });
});
