import { randomUUID } from 'node:crypto';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { CONTAGEM_VAZIA } from '../o-que-tem';
import * as d from './dados-da-loja.dto';
import { Porta, provaDasPortas, recusa } from './portas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PORTAS DO PEDIDO DE DADOS (CD1; V100 e V158) e a dos ajustes. A prova de cada uma está em `portas.teste-spec.ts`.

const ID = randomUUID();
const CONTAGEM = { ...CONTAGEM_VAZIA, cadastros: 1, cashback: 840 };
/** Um corpo certo de cada porta, com tudo o que ela aceita. */
const CERTOS: Porta[] = [
  ['a lista', d.ListarPedidosDto, { situacao: 'passou', busca: 'bruna', unidadeId: ID, pagina: '2' }],
  ['a busca da equipe', d.BuscarEquipeDto, { busca: 'caio' }],
  ['alguém pediu', d.NovoPedidoDto, {
    chave: ID, nome: 'Fabiana Luz', quem: 'cliente', quer: 'gravacao', porOnde: 'loja', dia: '2027-05-16', lojaId: ID, telefone: '11 98765-4321', colaboradorId: ID,
    gravadoDia: '2027-05-15', gravadoDe: '20:00', gravadoAte: '21:00', gravadoOnde: 'salão', guardaDias: 30,
  }],
  ['achar o cadastro', d.LigarCadastroDto, { versao: 1, telefone: '(11) 98765-4321', colaboradorId: ID }],
  ['mandar o código e lembrar', d.VersaoDoPedidoDto, { versao: 3 }],
  ['conferir o código', d.ConferirCodigoDto, { codigo: '012345' }],
  ['o documento', d.DocumentoVistoDto, { versao: 1, ehEla: false, dia: '2027-05-18' }],
  ['já separei', d.SepareiDto, { versao: 1, onde: 'pendrive', dia: '2027-05-18' }],
  ['fechar', d.FecharPedidoDto, { versao: 1, como: 'corrigido', nome: 'Bruna Telles' }],
  ['o cashback', d.AvisarDoCashbackDto, { versao: 1, texto: 'Oi, Bruna! Você tem cashback.', escrito: 'enviar 51' }],
  ['apagar', d.ApagarDadosDto, { versao: 1, visto: CONTAGEM, escrito: 'apagar 51', pin: '482913' }],
  ['a cópia', d.EntregarCopiaDto, { versao: 1, como: 'link', escrito: 'entregar 51', pin: '482913' }],
  ['a gravação', d.EntregarGravacaoDto, { versao: '4', a: 'policia', papel: 'BO 1234/2027', recebeu: 'Marcos Lima', dia: '2027-05-19', pin: '482913' }],
  ['os ajustes', d.SalvarAjustesDto, {
    versao: 1, porOnde: 'dois', email: 'contato@loja.exemplo', oferecerCardapio: false, folgaDias: 7, guardaImagemDias: 60, perguntarMeses: 3, gerenteCameras: false,
  }],
  ['a página da cópia', d.AbrirCopiaDto, { codigo: '7KQ2-MWXP' }],
];
/** O que cada porta aceita que falte. */
const OPCIONAIS: Record<string, string[]> = {
  'a lista': ['situacao', 'busca', 'unidadeId', 'pagina'],
  'a busca da equipe': ['busca'],
  'alguém pediu': ['lojaId', 'telefone', 'colaboradorId', 'gravadoDia', 'gravadoDe', 'gravadoAte', 'gravadoOnde', 'guardaDias'],
  'achar o cadastro': ['telefone', 'colaboradorId'],
  fechar: ['nome'],
  'os ajustes': ['porOnde', 'email', 'oferecerCardapio', 'folgaDias', 'guardaImagemDias', 'perguntarMeses', 'gerenteCameras'],
};
/** O que nenhum campo daquele nome aceita, em porta nenhuma. */
const TORTOS: Record<string, unknown[]> = {
  // Na gravação, a versão vem num formulário, como texto: `@Type` a lê como número.
  versao: [0, -1, 1.5, 'x', null], guardaImagemDias: [45, '30', 0, true], perguntarMeses: [5, '6', 0], gerenteCameras: ['sim', 1, 'false'],
  situacao: ['aberto', 1, ['passou']], busca: ['x'.repeat(81), 5, {}], unidadeId: ['centro', 7], pagina: ['0', '-1', '1.5', '10000', 'dois', 2],
  chave: ['', 'x', 12, `${ID}0`], nome: ['', 'A', 'x'.repeat(121), 5, null], quem: ['funcionario', '', null], quer: ['promocao', 'ver', null], porOnde: ['instagram', 'x', 3],
  dia: ['19/05/2027', '2027-02-30', '2027-5-1', '', null, 20270519], lojaId: ['centro', 3], telefone: ['123', 'abc', 11987654321], colaboradorId: ['caio', 3],
  gravadoDia: ['2027-13-01', 'ontem'], gravadoDe: ['24:00', '8:00', '20h', 20], gravadoAte: ['21:60', '9:5'], gravadoOnde: ['x', 'x'.repeat(61), 4], guardaDias: [0, 366, 7.5, '30'],
  codigo: [12345, null], ehEla: ['sim', 1, 'true', null], onde: ['nuvem', null], como: ['apagado', 'email', null], escrito: ['x'.repeat(41), 51, null], pin: ['1'.repeat(13), 482913, null],
  texto: ['curto', 'x'.repeat(701), null], a: ['advogado', null], papel: ['x', 'x'.repeat(61), null], recebeu: ['x', 'x'.repeat(81), null],
  email: ['contato', 'a@b', 'a b@loja.exemplo', `${'x'.repeat(120)}@loja.exemplo`, 5, null], oferecerCardapio: ['sim', 1, 'false'], folgaDias: [4, '5', 0, -3],
  visto: [null, [], 'tudo', { ...CONTAGEM, cadastros: '1' }, { ...CONTAGEM, cadastros: -1 }, { ...CONTAGEM, cadastros: 1.5 }, { ...CONTAGEM, cpf: 1 }, { cadastros: 1 }],
};

provaDasPortas(CERTOS, OPCIONAIS, TORTOS);

it('a versão é um número no corpo; só o formulário da gravação a traz como texto', () => {
  expect(recusa(d.VersaoDoPedidoDto, { versao: '3' })).toContain('versao: ');
  expect((lerPelaPorta(d.EntregarGravacaoDto, { versao: '4', a: 'justica', papel: '12', recebeu: 'Ana Reis', dia: '2027-05-19', pin: '482913' }) as d.EntregarGravacaoDto).versao).toBe(4);
});

it('o código do telefone tem 6 números, e o da cópia não tem os que se confundem', () => {
  for (const x of ['12345', '1234567', '12 345', 'abcdef']) expect(recusa(d.ConferirCodigoDto, { codigo: x })).toContain('codigo: ');
  expect(['7KQ2MWXP', '23456789'].every((c) => d.CODIGO_DA_COPIA.test(c))).toBe(true);
  expect(['7KQ2MWX', '7KQ2MWXO', '7KQ2MWX0', '7KQ2MWX1', '7KQ2MWXI', '7KQ2MWXL', '7kq2mwxp'].some((c) => d.CODIGO_DA_COPIA.test(c))).toBe(false);
});
