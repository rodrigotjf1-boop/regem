import { randomUUID } from 'node:crypto';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import * as c from './cameras.dto';
import { Porta, provaDasPortas, recusa } from './portas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PORTAS DAS CÂMERAS (CD2; V100 e V158). A prova de cada campo está em `portas.teste-spec.ts`; aqui, o que é das listas.

const [ID, OUTRO] = [randomUUID(), randomUUID()];
const CAMERA = { id: ID, lugar: 'salao', nome: 'Salão de cima', mostra: 'Mesas e entrada', pegaPorta: false };
const TECNICO = { id: ID, papel: 'instalou', nome: 'Beto' };
const PLACA = { lugar: 'entrada', postaEm: '2027-01-20' };
const MUDAR = {
  lojaId: ID, versao: 0, tem: true, cameras: [CAMERA, { lugar: 'caixa', pegaPorta: true }], quem: [TECNICO, { papel: 'equipe', colaboradorId: OUTRO }], placas: [PLACA], guardaDias: 90, som: true,
  avisoDocumentoId: ID,
};
const CERTOS: Porta[] = [
  ['ver as câmeras', c.VerCamerasDto, { lojaId: ID }],
  ['está tudo certo', c.ConferiCamerasDto, { lojaId: ID, versao: 3 }],
  ['mudar as câmeras', c.MudarCamerasDto, MUDAR],
  ['um acerto', c.AcertarCameraDto, { lojaId: ID, tipo: 'gravador', alvo: 'entrada', feitoEm: '2027-05-19', dias: '30' }],
];
const muitas = (n: number, x: object) => Array.from({ length: n }, () => x);

provaDasPortas(
  CERTOS,
  { 'ver as câmeras': ['lojaId'], 'está tudo certo': ['lojaId'], 'mudar as câmeras': ['lojaId'], 'um acerto': ['lojaId', 'alvo', 'dias'] },
  {
    lojaId: ['centro', 3], versao: [-1, 1.5, '3', null], tem: ['sim', 1, 'true', null],
    cameras: [null, 'salao', { ...CAMERA }, [null], ['salao'], [[CAMERA]], [CAMERA, CAMERA], muitas(c.MAX_CAMERAS + 1, { lugar: 'salao', pegaPorta: false })],
    quem: [null, 'Beto', [null], ['Beto'], [TECNICO, TECNICO], [{ papel: 'equipe', colaboradorId: ID }, { papel: 'equipe', colaboradorId: ID }], muitas(c.MAX_DE_QUEM_VE + 1, { papel: 'empresa' })],
    placas: [null, 'entrada', [null], ['entrada'], [PLACA, { ...PLACA, postaEm: '2027-02-02' }]],
    guardaDias: [0, 366, 7.5, '30'], som: ['sim', 0, 'false'], avisoDocumentoId: ['aviso', 3],
    tipo: ['dizer_onde', 'senha', null], alvo: ['x', 'x'.repeat(41), 5], feitoEm: ['19/05/2027', '2027-02-30', '', null], dias: ['20', 'x', 31],
  },
);

describe('o que vem dentro das listas', () => {
  it.each([
    ['cameras', { lugar: 'banheiro', pegaPorta: false }, 'lugar: '], ['cameras', { lugar: 'salao' }, 'pegaPorta: '], ['cameras', { ...CAMERA, pegaPorta: 'sim' }, 'pegaPorta: '],
    ['cameras', { ...CAMERA, nome: 'x' }, 'nome: '], ['cameras', { ...CAMERA, mostra: 'x'.repeat(81) }, 'mostra: '], ['cameras', { ...CAMERA, id: 'a1' }, 'cameras: '],
    ['cameras', { ...CAMERA, endereco: 'rtsp://192.0.2.7' }, 'Campo que a tela não manda: "endereco".'],
    ['quem', { ...TECNICO, papel: 'dono' }, 'papel: '], ['quem', { ...TECNICO, senha: 'x' }, 'Campo que a tela não manda: "senha".'], ['quem', { papel: 'equipe', colaboradorId: 'caio' }, 'colaboradorId: '],
    ['placas', { ...PLACA, lugar: 'outro' }, 'lugar: '], ['placas', { lugar: 'entrada' }, 'postaEm: '], ['placas', { ...PLACA, postaEm: '2027-02-30' }, 'postaEm: '],
  ])('%s: %j volta com o motivo', (lista, item, motivo) => {
    expect(recusa(c.MudarCamerasDto, { ...MUDAR, [lista]: [item] })).toContain(motivo);
  });

  it('o mesmo engano em vários itens é dito uma vez só', () => {
    const r = recusa(c.MudarCamerasDto, { ...MUDAR, cameras: muitas(5, { lugar: 'salao' }) });
    expect(r.match(/pegaPorta: /g)).toHaveLength(1);
  });

  it('nulo é "ninguém disse": vale nos dias, no som e no aviso, e as listas podem vir vazias', () => {
    const vazio = { versao: 4, tem: false, cameras: [], quem: [], placas: [], guardaDias: null, som: null, avisoDocumentoId: null };
    expect(lerPelaPorta(c.MudarCamerasDto as any, vazio)).toEqual(vazio);
  });

  it('no formulário, os dias chegam como texto e saem como número', () => {
    expect((lerPelaPorta(c.AcertarCameraDto as any, { tipo: 'gravador', feitoEm: '2027-05-19', dias: '15' }) as c.AcertarCameraDto).dias).toBe(15);
  });
});
