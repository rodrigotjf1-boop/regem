import { randomUUID } from 'node:crypto';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { GRUPOS, PASSOS_DO_REGEM, PERGUNTAS } from '../vazamento.regras';
import * as c from './casos.dto';
import { Porta, provaDasPortas, recusa } from './portas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PORTAS DO CASO DE VAZAMENTO (CD3; V100 e V158). A prova de cada campo está em `portas.teste-spec.ts`; aqui, o que só elas têm.

const ID = randomUUID();
const FATOS = {
  foiDia: '2027-05-18', foiHora: '21:50', soubeDia: '2027-05-18', soubeHora: '22:05', descricao: 'Levaram da bancada', usavaId: ID, equipamentoId: ID, whatsappNele: true, dados: ['clientes', 'notas'],
  quantas: 12,
};
const AO_ADVOGADO = { versao: 2, porOnde: 'email', texto: 'Preciso da sua ajuda até amanhã.', escrito: 'enviar 52', pin: '730951' };
const AVISEI = { versao: '2', pessoas: 'true', anpd: 'false', dia: '2027-05-20', numero: '0001/2027', receberam: '1167', porOnde: 'whatsapp' };
const CERTOS: Porta[] = [
  ['as escolhas do caso', c.OpcoesDoCasoDto, { lojaId: ID }],
  ['abrir um caso', c.NovoCasoDto, { chave: ID, lojaId: ID, oQue: 'aparelho', aparelho: 'celular', como: 'furtado', ...FATOS }],
  ['já fiz', c.PassoFeitoDto, { versao: '2', passo: 'boletim', dia: '2027-05-19', hora: '09:40', numero: '1234/2027' }],
  ['desmarcar', c.DesmarcarPassoDto, { versao: 2, passo: 'chip' }],
  ['perdi o celular', c.SoAVersaoDto, { versao: 2 }],
  ['desligar', c.DesligarAparelhoDto, { versao: 2, nome: 'Servidor da loja' }],
  ['tinha foto', c.FotosDoAparelhoDto, { versao: 2, tem: false }],
  ['responder', c.ResponderDto, { versao: 2, respostas: { prejudicar: 'sim', saude: 'nao', idade: null } }],
  ['corrigir', c.CorrigirCasoDto, { versao: 2, ...FATOS }],
  ['mandar ao advogado', c.MandarAoAdvogadoDto, AO_ADVOGADO],
  ['já avisei', c.JaAviseiDto, AVISEI],
  ['não vou avisar', c.NaoAvisarDto, { versao: 2, motivo: 'O aparelho voltou, e ninguém abriu.', quemAjudou: 'Dr. Reis', pin: '730951' }],
  ['já disse à ANPD', c.DeclareiDto, { versao: '2', dia: '2027-05-21' }],
  ['já completei', c.CompleteiDto, { versao: 2, dia: '2027-06-02' }],
  ['o contato do advogado', c.SalvarAdvogadoDto, { escritorio: 'Dr. Reis', whatsapp: '(11) 97777-0000', email: 'reis@exemplo.com.br', visto: 'a'.repeat(32), pin: '730951' }],
];
const NO_FORMULARIO = ['0', '1.5', 'x', '', null];

provaDasPortas(
  CERTOS,
  {
    'as escolhas do caso': ['lojaId'],
    'abrir um caso': ['lojaId', 'aparelho', 'como', 'descricao', 'foiDia', 'foiHora', 'usavaId', 'equipamentoId', 'whatsappNele', 'dados', 'quantas'],
    'já fiz': ['numero'], desligar: ['nome'], 'já avisei': ['numero', 'receberam', 'porOnde'], 'não vou avisar': ['quemAjudou'],
  },
  {
    chave: ['x', '', 5, null], lojaId: ['norte', 3], versao: [0, -1, 1.5, '3', null], 'já fiz.versao': NO_FORMULARIO, 'já avisei.versao': NO_FORMULARIO, 'já disse à ANPD.versao': NO_FORMULARIO,
    oQue: ['roubo', 3, null], aparelho: ['relogio', 3], como: ['quebrado', 1], descricao: ['x', 'x'.repeat(401), 5],
    foiDia: ['18/05/2027', '2027-02-30', '', 5], foiHora: ['25:00', '9:20', '0920', ''], soubeDia: ['ontem', '2027-13-01', '', null], soubeHora: ['22h05', '22:60', '', null],
    usavaId: ['paulo', 3], equipamentoId: ['caixa', 3], whatsappNele: ['sim', 1, 'true'], dados: ['clientes', ['senhas'], ['clientes', 'clientes'], [null], {}], quantas: [0, -3, 1.5, '12', 10_000_000],
    'corrigir.dados': [null, 'clientes', ['senhas']],
    passo: ['faxina', '', 5, null], dia: ['19/05/2027', '2027-02-30', '', null], hora: ['24:00', '9:40', '', null], numero: ['12', 'x'.repeat(41), 5], nome: ['x'.repeat(121), 5], tem: ['sim', 0, 'true', null],
    respostas: [null, {}, [], 'sim', { prejudicar: 'talvez' }, { prejudicar: true }, { outra: 'sim' }],
    'mandar ao advogado.porOnde': ['telefone', '', null], 'já avisei.porOnde': ['carta', '', 5], texto: ['curto', 'x'.repeat(3001), 5, null], escrito: ['x'.repeat(41), 5, null],
    pin: ['1'.repeat(13), 730951, null], pessoas: ['sim', '1', 1, null], anpd: ['nao', '0', 0, null], receberam: ['-1', '1.5', 'muitas', '10000000'],
    motivo: ['Não quis', 'x'.repeat(1001), 5, null], quemAjudou: ['x', 'x'.repeat(81), 5],
    escritorio: ['x', 'x'.repeat(81), 5], whatsapp: ['119', '1'.repeat(31), 5], email: ['a@b', 'x'.repeat(161), 5], visto: ['a', 'A'.repeat(32), 5, null],
  },
);

describe('o que só o caso tem', () => {
  it('os passos que o Regem confere no banco não se marcam à mão', () => {
    for (const passo of PASSOS_DO_REGEM) expect(recusa(c.PassoFeitoDto, { versao: '2', passo, dia: '2027-05-19', hora: '09:40' })).toContain('passo: ');
    for (const passo of PASSOS_DO_REGEM) expect(recusa(c.DesmarcarPassoDto, { versao: 2, passo })).toContain('passo: ');
  });

  it('pelo WhatsApp não há frase nem PIN: quem manda é a pessoa, do aparelho dela', () => {
    const { escrito: _e, pin: _p, ...so } = { ...AO_ADVOGADO, porOnde: 'whatsapp' };
    expect(lerPelaPorta(c.MandarAoAdvogadoDto as any, so)).toEqual(so);
    for (const campo of ['escrito', 'pin'] as const) expect(recusa(c.MandarAoAdvogadoDto, { ...AO_ADVOGADO, [campo]: undefined })).toContain(`${campo}: `);
  });

  it('em "Corrigir", o nulo é "ninguém sabe": vale em cada fato que pode faltar, e o campo que não veio volta', () => {
    const vazio = { versao: 3, foiDia: null, foiHora: null, soubeDia: '2027-05-18', soubeHora: '22:05', descricao: null, usavaId: null, equipamentoId: null, whatsappNele: null, dados: [], quantas: null };
    expect(lerPelaPorta(c.CorrigirCasoDto as any, vazio)).toEqual(vazio);
    for (const campo of ['soubeDia', 'soubeHora'] as const) expect(recusa(c.CorrigirCasoDto, { ...vazio, [campo]: null })).toContain(`${campo}: `);
  });

  it('o contato do advogado aceita ficar com um campo só', () => {
    const so = { escritorio: null, whatsapp: null, email: 'reis@exemplo.com.br', visto: 'a'.repeat(32), pin: '730951' };
    expect(lerPelaPorta(c.SalvarAdvogadoDto as any, so)).toEqual(so);
  });

  it('no formulário com arquivo, o texto vira número e sim ou não', () => {
    expect(lerPelaPorta(c.JaAviseiDto as any, AVISEI)).toEqual({ versao: 2, pessoas: true, anpd: false, dia: '2027-05-20', numero: '0001/2027', receberam: 1167, porOnde: 'whatsapp' });
    expect(lerPelaPorta(c.JaAviseiDto as any, { ...AVISEI, pessoas: 'false', anpd: 'true', receberam: '0' })).toMatchObject({ pessoas: false, anpd: true, receberam: 0 });
  });

  it('cada pergunta da lei e cada grupo de dado entram pelo nome', () => {
    for (const p of PERGUNTAS) expect(lerPelaPorta(c.ResponderDto as any, { versao: 1, respostas: { [p]: 'sim' } })).toEqual({ versao: 1, respostas: { [p]: 'sim' } });
    expect(lerPelaPorta(c.NovoCasoDto as any, { chave: ID, oQue: 'outro', soubeDia: '2027-05-18', soubeHora: '22:05', dados: [...GRUPOS] })).toMatchObject({ dados: [...GRUPOS] });
    // A chave que viria do próprio objeto não é pergunta.
    expect(recusa(c.ResponderDto, { versao: 1, respostas: JSON.parse('{"__proto__":"sim"}') })).toContain('respostas: ');
  });
});
