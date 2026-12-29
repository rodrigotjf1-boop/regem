import { randomUUID } from 'node:crypto';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import * as d from './fiscalizacao.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PORTAS DO PAPEL DE FISCAL (QF1 e QF2; V100 e V158): cada uma lê só os campos que a tela manda, cada um com o valor exato. O que veio a mais, ou torto, volta 400 com
// o nome do campo, antes de qualquer leitura.

type Classe = new () => object;
const recusa = (C: Classe, corpo: unknown): string => {
  try {
    lerPelaPorta(C as any, corpo);
  } catch (e: any) {
    expect(e.getStatus()).toBe(400);
    expect(e.getResponse().code).toBe('CORPO_INVALIDO');
    return e.getResponse().message;
  }
  throw new Error(`passou: ${JSON.stringify(corpo)}`);
};

const ID = randomUUID();
/** Um corpo certo de cada porta, com tudo o que ela aceita. */
const CERTOS: [string, Classe, Record<string, unknown>][] = [
  ['a lista', d.ListarPapeisDto, { situacao: 'urgente', busca: 'etiqueta', lojaId: ID }],
  ['mandar o papel', d.MandarPapelDto, { recebidoDia: '2027-04-07', recebidoHora: '15:00', lojaId: ID, visitaId: ID, orgao: 'outro', orgaoNome: 'Agência de Águas' }],
  ['conferir e corrigir', d.CorrigirDto, {
    versao: 1, orgao: 'vigilancia', orgaoNome: 'Vigilância do estado', tipo: 'auto', responde: 'advogado', assunto: 'Etiqueta sem data', numero: '0112/2027', recebidoDia: '2027-04-07',
    recebidoHora: '15:00', caixaDia: '2027-03-22', prazoComo: 'dias', prazoQuantos: 15, prazoAte: '2027-04-22', multa: 520000,
  }],
  ['o protocolo', d.ProtocoloDto, { versao: '2', como: 'defesa', numero: '88/2027', semNumero: 'true', dia: '2027-04-08', quem: 'advogado' }],
  ['a decisão', d.DecisaoDto, { versao: '3', como: 'multa', dia: '2027-04-08', valor: '120000', prazoComo: 'dias_uteis', prazoQuantos: '10', prazoAte: '2027-04-22' }],
  ['desfazer e descartar', d.VersaoDto, { versao: 0 }],
  ['na lista da loja', d.NovosPontosDto, { chave: ID, texto: 'Fechar o ralo', ate: '2027-04-12' }],
  ['já fiz', d.FeitoDto, { dia: '2027-04-08' }],
  ['os papéis para mostrar', d.MostrarDto, { orgao: 'procon', lojaId: ID }],
  ['a visita que começa', d.ComecarVisitaDto, { chave: ID, orgao: 'vigilancia', lojaId: ID }],
  ['era outro órgão', d.CorrigirVisitaDto, { versao: 1, orgao: 'bombeiros' }],
  ['quem é o fiscal', d.FiscalDto, { versao: 1, nome: 'Fiscal de teste', matricula: '00-1' }],
  ['a pergunta dele', d.PerguntaDto, { chave: ID, texto: 'Quem limpa a coifa?' }],
  ['ele saiu', d.SaiuDto, { versao: 1, saiu: true }],
  ['não deixou papel', d.OrientouDto, { versao: 1, texto: 'Fechar o ralo', ate: '2027-05-08' }],
  ['os ajustes', d.SalvarAjustesDto, { versao: 1, advogado: 7, contadora: 2, avisarAdvogado: true, gerentePapeis: false, lembrarFotos: false, gerenteVisitas: false }],
];
/** O que cada porta aceita que falte. */
const OPCIONAIS: Record<string, string[]> = {
  'a lista': ['situacao', 'busca', 'lojaId'],
  'mandar o papel': ['recebidoHora', 'lojaId', 'visitaId', 'orgao', 'orgaoNome'],
  'conferir e corrigir': ['orgao', 'orgaoNome', 'tipo', 'responde', 'assunto', 'numero', 'recebidoDia', 'recebidoHora', 'caixaDia', 'prazoComo', 'prazoQuantos', 'prazoAte', 'multa'],
  'o protocolo': ['como', 'numero', 'semNumero', 'quem'],
  'a decisão': ['valor', 'prazoComo', 'prazoQuantos', 'prazoAte'],
  'na lista da loja': ['ate'],
  'os papéis para mostrar': ['lojaId'],
  'a visita que começa': ['lojaId'],
  'quem é o fiscal': ['nome', 'matricula'],
  'não deixou papel': ['texto', 'ate'],
  'os ajustes': ['advogado', 'contadora', 'avisarAdvogado', 'gerentePapeis', 'lembrarFotos', 'gerenteVisitas'],
};
/** Os que podem faltar, mas não podem vir vazios: ali não há o que apagar. */
const NAO_APAGAM: Record<string, string[]> = {
  'mandar o papel': ['orgao'],
  'conferir e corrigir': ['orgao', 'tipo', 'responde'],
  'o protocolo': ['como', 'quem'],
  'a decisão': ['prazoComo'],
  'não deixou papel': ['texto'],
  'os ajustes': ['advogado', 'contadora', 'avisarAdvogado', 'gerentePapeis', 'lembrarFotos', 'gerenteVisitas'],
};
const DIAS = ['08/04/2027', '2027-02-30', '2027-4-8', '', 20270408];
/** O que nenhum campo daquele nome aceita, em porta nenhuma. */
const TORTOS: Record<string, unknown[]> = {
  situacao: ['aberto', 1, ['urgente']], busca: ['x'.repeat(81), 5, {}], lojaId: ['centro', 7], visitaId: ['', 'x', 7], recebidoDia: DIAS, dia: [...DIAS, null], caixaDia: DIAS, prazoAte: DIAS, ate: DIAS,
  recebidoHora: ['24:00', '8:00', '15h', 1500, '15:60', '15:00:00'], orgao: ['policia', '', 5], orgaoNome: ['', 'x'.repeat(81), 5], tipo: ['multa', '', 5], responde: ['contador', '', 5], quem: ['gerente', '', 5],
  assunto: ['', 'x'.repeat(161), 5], numero: ['', 'x'.repeat(81), 5], prazoComo: ['semanas', '', 5], prazoQuantos: [0, -1, 1.5, 10000, 'quinze', true], multa: [-1, 1.5, 10_000_000_001, 'R$ 10', true],
  como: ['recurso', '', 5], valor: [-1, '-1', '1.5', '12,50', 'R$ 10', '10000000001', true], semNumero: ['sim', '1', 1], chave: ['', 'x', 12, `${ID}0`, null], texto: ['', 'x'.repeat(2201), 5],
  nome: ['', 'x'.repeat(121), 5], matricula: ['', 'x'.repeat(41), 5], saiu: ['true', 1, null],
  advogado: [4, '5', 0], contadora: [7, '3', -3], avisarAdvogado: ['true', 1], gerentePapeis: ['sim', 0], lembrarFotos: ['false'], gerenteVisitas: ['não', 1],
};
/** A versão vem como número no corpo, e como texto só no formulário com arquivo. */
const NO_FORMULARIO = ['o protocolo', 'a decisão'];

describe.each(CERTOS)('a porta: %s', (nome, C, certo) => {
  it('aceita o que a tela manda, e só com o obrigatório', () => {
    const lido = lerPelaPorta(C as any, certo) as Record<string, unknown>;
    expect(Object.keys(lido).sort()).toEqual(Object.keys(certo).sort());
    const so = Object.fromEntries(Object.entries(certo).filter(([k]) => !OPCIONAIS[nome]?.includes(k)));
    expect(Object.keys(lerPelaPorta(C as any, so) as object).sort()).toEqual(Object.keys(so).sort());
  });

  it('recusa o campo a mais pelo nome, e o corpo que não é um objeto', () => {
    expect(recusa(C, { ...certo, tenantId: ID })).toContain('Campo que a tela não manda: "tenantId".');
    for (const x of [null, undefined, 'oi', [certo], 5]) expect(recusa(C, x)).toBe('O pedido precisa vir num objeto JSON.');
  });

  it('recusa cada valor torto, dizendo o campo; e o obrigatório que faltou', () => {
    for (const campo of Object.keys(certo)) {
      const daVersao = NO_FORMULARIO.includes(nome) ? ['-1', '1.5', 'x', '', null] : nome === 'os ajustes' ? [0, -1, 1.5, '1', null] : [-1, 1.5, '1', 'x', null];
      const tortos = campo === 'versao' ? daVersao : TORTOS[campo];
      expect([campo, Array.isArray(tortos)]).toEqual([campo, true]);
      const vazio = NAO_APAGAM[nome]?.includes(campo) ? [null] : [];
      for (const v of [...tortos, ...vazio]) expect([campo, v, recusa(C, { ...certo, [campo]: v })]).toEqual([campo, v, expect.stringContaining(`${campo}: `)]);
      if (OPCIONAIS[nome]?.includes(campo)) continue;
      const { [campo]: _sem, ...resto } = certo;
      expect(recusa(C, resto)).toContain(`${campo}: `);
    }
  });
});

it('a pergunta cabe em 300 letras, e o que ele pediu, em 2.200; nenhuma vem vazia', () => {
  expect(lerPelaPorta(d.PerguntaDto, { chave: ID, texto: 'x'.repeat(300) })).toMatchObject({ texto: 'x'.repeat(300) });
  expect(recusa(d.PerguntaDto, { chave: ID, texto: 'x'.repeat(301) })).toContain('texto: ');
  expect(recusa(d.PerguntaDto, { chave: ID, texto: null })).toContain('texto: ');
  expect(recusa(d.NovosPontosDto, { chave: ID, texto: null })).toContain('texto: ');
  expect(lerPelaPorta(d.FiscalDto, { versao: 2, nome: null })).toEqual({ versao: 2, nome: null });
});

it('ao corrigir, o vazio chega como vazio: é ele que devolve o campo ao que o papel diz', () => {
  const apaga = { orgaoNome: null, assunto: null, numero: null, recebidoDia: null, recebidoHora: null, caixaDia: null, prazoComo: null, prazoQuantos: null, prazoAte: null, multa: null };
  expect(lerPelaPorta(d.CorrigirDto, { versao: 1, ...apaga })).toEqual({ versao: 1, ...apaga });
});

it('no formulário com arquivo, o número e o "sim" são lidos na forma exata, e o vazio não vira zero', () => {
  expect(lerPelaPorta(d.ProtocoloDto, { versao: '0', semNumero: 'true', dia: '2027-04-08', quem: 'loja' })).toEqual({ versao: 0, semNumero: true, dia: '2027-04-08', quem: 'loja' });
  expect(lerPelaPorta(d.DecisaoDto, { versao: '3', como: 'multa', dia: '2027-04-08', valor: '0' })).toEqual({ versao: 3, como: 'multa', dia: '2027-04-08', valor: 0 });
  expect(recusa(d.DecisaoDto, { versao: '3', como: 'multa', dia: '2027-04-08', valor: '' })).toContain('valor: ');
  expect(recusa(d.VersaoDto, { versao: '3' })).toContain('versao: ');
});

it('o prazo se diz de cinco jeitos, e quem responde é um dos três', () => {
  expect(d.COMO_VEM_O_PRAZO).toEqual(['dias', 'dias_uteis', 'horas', 'data', 'sem']);
  for (const prazoComo of d.COMO_VEM_O_PRAZO) expect(lerPelaPorta(d.CorrigirDto, { versao: 0, prazoComo })).toEqual({ versao: 0, prazoComo });
  for (const responde of ['advogado', 'contadora', 'loja']) expect(lerPelaPorta(d.CorrigirDto, { versao: 0, responde })).toEqual({ versao: 0, responde });
});
