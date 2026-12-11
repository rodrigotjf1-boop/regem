import { ValidationPipe } from '@nestjs/common';
import {
  EnviarFotoDto,
  FOTO_GRANDE_DEMAIS,
  MAX_BASE64_DA_FOTO,
  MAX_LEGENDA_DA_FOTO,
  NAO_E_FOTO,
  conferirFoto,
  legendaDaFoto,
  tipoDaFotoPelosBytes,
} from './foto-para-mandar';

// A foto que a equipe manda ao cliente (Fase 2 do protótipo `regem-foto-na-conversa.html`): o tipo pelos BYTES, o tamanho
// antes de decodificar, a legenda da Meta e o corpo da rota pelo MESMO ValidationPipe da API (V100: `whitelist: true`).
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('IHDR')]);

describe('foto-para-mandar', () => {
  it('o tipo sai dos bytes: JPG e PNG; PDF, GIF, WebP e vazio não', () => {
    expect(tipoDaFotoPelosBytes(JPG)).toEqual({ mime: 'image/jpeg', extensao: 'jpg' });
    expect(tipoDaFotoPelosBytes(PNG)).toEqual({ mime: 'image/png', extensao: 'png' });
    expect(tipoDaFotoPelosBytes(Buffer.from('%PDF-1.4'))).toBeNull();
    expect(tipoDaFotoPelosBytes(Buffer.from('GIF89a'))).toBeNull();
    expect(tipoDaFotoPelosBytes(Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '))).toBeNull();
    expect(tipoDaFotoPelosBytes(Buffer.alloc(0))).toBeNull();
  });

  it('conferirFoto: com ou sem o "data:", o tipo é o dos bytes (não o que o corpo diz)', () => {
    expect(conferirFoto(JPG.toString('base64'))).toEqual({ buffer: JPG, mime: 'image/jpeg', extensao: 'jpg' });
    expect(conferirFoto(`data:image/jpeg;base64,${PNG.toString('base64')}`)).toEqual({ buffer: PNG, mime: 'image/png', extensao: 'png' });
    expect(conferirFoto(`  data:image/png;base64,${JPG.toString('base64')}\n`).mime).toBe('image/jpeg');
  });

  it('conferirFoto recusa com o motivo: não é foto, base64 quebrado, vazio, grande demais (antes de decodificar)', () => {
    const recusa = (v: unknown) => {
      try {
        conferirFoto(v);
        return null;
      } catch (e: any) {
        return { status: e.getStatus(), message: e.message };
      }
    };
    expect(recusa(Buffer.from('%PDF-1.4 o cardápio').toString('base64'))).toEqual({ status: 400, message: NAO_E_FOTO });
    expect(recusa('isto não é base64!')).toEqual({ status: 400, message: NAO_E_FOTO });
    expect(recusa('/9j/4A')).toEqual({ status: 400, message: NAO_E_FOTO }); // sem o "=" que fecha o grupo de 4
    expect(recusa('')).toEqual({ status: 400, message: NAO_E_FOTO });
    expect(recusa(undefined)).toEqual({ status: 400, message: NAO_E_FOTO });
    expect(recusa(12345)).toEqual({ status: 400, message: NAO_E_FOTO });
    // 5 MB é o teto: o base64 maior que isso nem chega a virar bytes.
    expect(recusa('A'.repeat(MAX_BASE64_DA_FOTO + 4))).toEqual({ status: 400, message: FOTO_GRANDE_DEMAIS });
    // No teto do base64, os bytes passam de 5 MB por 1 (o grupo de 4 letras guarda 3 bytes): a conferência dos bytes pega.
    expect(recusa('A'.repeat(MAX_BASE64_DA_FOTO))).toEqual({ status: 400, message: FOTO_GRANDE_DEMAIS });
    // Logo abaixo, passa das duas conferências de tamanho e cai na do tipo (são zeros, não uma foto).
    expect(recusa('A'.repeat(MAX_BASE64_DA_FOTO - 4))).toEqual({ status: 400, message: NAO_E_FOTO });
  });

  it('a legenda: sem espaço nas pontas, até 1024 letras sem partir o emoji do fim; o que não é texto vira vazio', () => {
    expect(legendaDaFoto('  Saindo agora 🍔  ')).toBe('Saindo agora 🍔');
    expect(legendaDaFoto(undefined)).toBe('');
    expect(legendaDaFoto(42)).toBe('');
    const longa = `${'a'.repeat(MAX_LEGENDA_DA_FOTO - 1)}🍔🍔`;
    expect(Array.from(legendaDaFoto(longa))).toHaveLength(MAX_LEGENDA_DA_FOTO);
    expect(legendaDaFoto(longa).endsWith('🍔')).toBe(true);
  });

  it('o corpo da rota pelo ValidationPipe da API: os quatro campos passam, o resto cai; legenda longa e foto ausente recusam', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const meta = { type: 'body' as const, metatype: EnviarFotoDto };
    const foto = `data:image/jpeg;base64,${JPG.toString('base64')}`;
    const ok: any = await pipe.transform({ numero: '5521988880385', jid: '5521988880385@s.whatsapp.net', foto, legenda: 'oi', extra: 'x' }, meta);
    expect({ ...ok }).toEqual({ numero: '5521988880385', jid: '5521988880385@s.whatsapp.net', foto, legenda: 'oi' });
    await expect(pipe.transform({ numero: '5521988880385', foto, legenda: 'a'.repeat(MAX_LEGENDA_DA_FOTO + 1) }, meta)).rejects.toMatchObject({ status: 400 });
    await expect(pipe.transform({ numero: '5521988880385' }, meta)).rejects.toMatchObject({ status: 400 });
    await expect(pipe.transform({ numero: '5521988880385', foto: 123 }, meta)).rejects.toMatchObject({ status: 400 });
  });
});
