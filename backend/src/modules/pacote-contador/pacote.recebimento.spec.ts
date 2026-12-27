import { codigo } from '../conciliacao/conciliacao-pg.teste-spec';
import { comporMes, semLigarNaFrase, type Fatos } from './pacote.composicao';
import type { Composta } from './pacote.fatos';
import { asQueVao, conferirOEnviar, envioPrevisto, versaoDaCorrecao, versaoDoMes, type ParaPrever, type PessoaDoEnvio } from './pacote.envio';
import { CENTRO, DEZEMBRO, doPresidente, FATOS, NORTE } from './pacote.exemplo.teste-spec';
import {
  avisosDoMandado, cobradaNoDia, cobrancaPara, emQuePeEsta, faixasDoMandado, fraseDaResposta, fraseDoQueSaiu, linkNaTela, mudancaNaTela, naoCobra, oQueMudouNaParte, topoDaParte,
  type ParaOTopo,
} from './pacote.mandado';
import { partesDe, PARTES, situacaoDaParte, type Cuida, type ParteId } from './pacote.partes';
import { aMandar, noEnvio, partesDoLink, quemRecebeACorrecao, quemRecebeu, situacaoDoLink, situacaoDoMes, type Envio, type Historico, type Mudou } from './pacote.recebimento';

// QUEM RECEBEU, O QUE A TELA DIZ E O QUE O ENVIO MOSTRA ANTES DE SAIR, sem banco: o mês mandado do protótipo.

const em = (dia: string, hora = '11:21'): Date => new Date(`${dia}T${hora}:00-03:00`);
const HOJE = '2027-01-08';
const FISCAL = partesDe('fiscal', PARTES);
const FOLHA = partesDe('folha', PARTES);
const envio = (pessoaId: string, nome: string, cuida: Cuida, x: Partial<Envio> = {}): Envio => ({
  id: `envio-${pessoaId}`, pessoaId, tipo: 'mes', correcaoId: null, partes: partesDe(cuida, PARTES), em: em('2027-01-05'), valeAte: '2027-01-12', venceu: false, parado: null, paradoEm: null,
  aberturas: 0, abriuEm: null, pediuOutroEm: null, nome, cuida, naLista: true, ...x,
});
const PAULO = envio('paulo', 'Paulo Siqueira', 'folha', { aberturas: 3, abriuEm: em('2027-01-06', '08:58') });
const RITA = envio('rita', 'Rita Moraes', 'fiscal', { aberturas: 2, abriuEm: em('2027-01-05', '14:10') });
const mudou = (x: Partial<Mudou> = {}): Mudou => ({
  id: 'm1', parte: 'ponto', chave: 'helena|2026-12-21', lojaId: CENTRO.id, pessoaId: 'helena', quem: 'Helena Castro', oQue: 'segunda, 21/12', antes: 'Saída às 22:00', depois: 'Saída às 23:00',
  efeito: '1 hora extra a mais, no horário da noite', vistaEm: em('2027-01-07', '07:00'), correcaoId: null, ...x,
});
const CORRECAO = { id: 'c1', numero: 1, em: em('2027-01-07', '10:00') };
const RITA_HOJE = { id: 'rita', cuida: 'fiscal' as const };
const historia = (x: Partial<Historico> = {}): Historico => ({ envios: [PAULO, RITA], recibos: [{ pessoaId: 'paulo', correcaoId: null, em: em('2027-01-06', '09:02') }], correcoes: [], mudancas: [], ...x });
const situacao = (parte: ParteId, h: Historico, loja?: string): string => situacaoDaParte({ ligada: true, faltas: 0, ...noEnvio(parte, h, loja) });

describe('quem recebeu e quem confirmou', () => {
  it('uma linha por pessoa, com o que foi a ela e o que ainda falta', () => {
    const [paulo, rita] = quemRecebeu(historia());
    expect(paulo).toMatchObject({ id: 'paulo', cuida: 'folha', partes: FOLHA, recebeu: FOLHA, aberturas: 3, confirmouEm: em('2027-01-06', '09:02'), espera: null, correcoes: [] });
    expect(rita).toMatchObject({ id: 'rita', partes: FISCAL, aberturas: 2, abriuEm: em('2027-01-05', '14:10'), confirmouEm: null, espera: 'mes' });
  });
  it('a parte é recebida quando todos os que a recebem confirmam', () => {
    const h = historia();
    expect([...FISCAL.map((p) => situacao(p, h)), ...FOLHA.map((p) => situacao(p, h))]).toEqual([...FISCAL.map(() => 'mandada'), ...FOLHA.map(() => 'recebida')]);
    // Duas pessoas na mesma parte: falta a segunda.
    const duas = historia({ envios: [PAULO, envio('ivo', 'Ivo Braga', 'tudo')] });
    expect([situacao('ponto', duas), situacao('emitidas', duas)]).toEqual(['mandada', 'mandada']);
  });
  it('o próximo link leva o que a pessoa cuida hoje; o que ela não tinha pede o PIN, e o que ninguém tinha se lê de novo', () => {
    const [h, ligadas] = [historia(), PARTES.filter((p) => p !== 'gorjeta')];
    expect(partesDoLink(h, ligadas, RITA_HOJE)).toEqual({ partes: FISCAL, novas: [], nunca: [] });
    expect(partesDoLink(h, ligadas, { id: 'rita', cuida: 'tudo' })).toEqual({ partes: ligadas, novas: ['ponto', 'equipe', 'jornada'], nunca: [] });
    expect(partesDoLink(historia({ envios: [RITA] }), ligadas, { id: 'ivo', cuida: 'folha' })).toEqual({ partes: ['ponto', 'equipe', 'jornada'], novas: ['ponto', 'equipe', 'jornada'], nunca: ['ponto', 'equipe', 'jornada'] });
  });
  describe('a quem vai a correção', () => {
    const ligadas = PARTES.filter((p) => p !== 'gorjeta');
    const DA_FOLHA = FOLHA.filter((p) => p !== 'gorjeta');
    const [ritaHoje, pauloHoje, ivo] = [{ id: 'rita', cuida: 'fiscal' as Cuida }, { id: 'paulo', cuida: 'folha' as Cuida }, { id: 'ivo', cuida: 'tudo' as Cuida }];
    const vai = (h: Historico, pessoas: { id: string; cuida: Cuida }[], mudaram: ParteId[]) => quemRecebeACorrecao(h, ligadas, pessoas, mudaram).map((r) => [r.pessoa.id, r.partes, r.novas, r.tinha]);

    it('a quem já tinha recebido a parte, com o que já era dela; quem não tem parte que mudou fica de fora', () => {
      expect(vai(historia(), [ritaHoje, pauloHoje], ['ponto'])).toEqual([['paulo', FOLHA, [], true]]);
      expect(vai(historia(), [ritaHoje, pauloHoje], ['ponto', 'vendas'])).toEqual([['rita', FISCAL, [], true], ['paulo', FOLHA, [], true]]);
      // Quem cuida de tudo e ainda não recebeu nada não entra: a parte tem quem a receba.
      expect(vai(historia(), [ritaHoje, pauloHoje, ivo], ['ponto']).map((r) => r[0])).toEqual(['paulo']);
    });
    it('quem recebia saiu da lista: vai a quem cuida da parte agora, com o resto do que já foi ao escritório', () => {
      expect(vai(historia(), [ritaHoje, { id: 'carla', cuida: 'folha' }], ['ponto'])).toEqual([['carla', DA_FOLHA, DA_FOLHA, false]]);
      // A Rita passou a cuidar de tudo: o fiscal ela já tinha.
      expect(vai(historia(), [{ id: 'rita', cuida: 'tudo' }], ['ponto'])).toEqual([['rita', ligadas, DA_FOLHA, true]]);
    });
    it('o que nunca foi a ninguém não vai junto: dele não há o que corrigir', () => {
      expect(vai(historia({ envios: [RITA] }), [ivo], ['vendas'])).toEqual([['ivo', FISCAL, FISCAL, false]]);
    });
    it('ninguém cuida do que mudou: não vai a ninguém', () => {
      expect(vai(historia(), [ritaHoje], ['ponto'])).toEqual([]);
      expect(vai(historia(), [], ['ponto'])).toEqual([]);
    });
  });
  it('a parte que não foi a ninguém continua como antes do envio', () => {
    const so = historia({ envios: [PAULO] });
    expect(noEnvio('emitidas', so)).toEqual({ mandada: false, recebida: false, mudou: false });
  });
  it('mandada a correção, só a parte corrigida espera o recibo de novo', () => {
    const corrigida = { correcoes: [CORRECAO], mudancas: [mudou({ correcaoId: 'c1' })] };
    const h = historia(corrigida);
    expect(quemRecebeu(h).map((q) => [q.id, q.espera, q.correcoes.map((c) => c.confirmouEm)])).toEqual([['paulo', 'correcao', [null]], ['rita', 'mes', []]]);
    expect([situacao('ponto', h), situacao('equipe', h)]).toEqual(['mandada', 'recebida']);
    const sim = historia({ ...corrigida, recibos: [...historia().recibos, { pessoaId: 'paulo', correcaoId: 'c1', em: em('2027-01-07', '15:00') }] });
    expect([quemRecebeu(sim)[0].espera, situacao('ponto', sim)]).toEqual([null, 'recebida']);
  });
  it('o que mudou e ainda não foi pesa mais que o recibo; o gerente só vê o da loja dele', () => {
    const h = historia({ mudancas: [mudou(), mudou({ id: 'm0', correcaoId: 'c1' })] });
    expect([situacao('ponto', h), situacao('ponto', h, CENTRO.id), situacao('ponto', h, NORTE.id)]).toEqual(['mudou', 'mudou', 'recebida']);
    expect(aMandar(h).map((m) => m.id)).toEqual(['m1']);
    expect(aMandar(h, NORTE.id)).toEqual([]);
  });
  it('quem saiu da lista não deve mais nada, mas o silêncio dele não vira recibo', () => {
    const h = historia({ envios: [PAULO, { ...RITA, naLista: false }] });
    expect(quemRecebeu(h)[1]).toMatchObject({ espera: null, naLista: false });
    expect([situacao('emitidas', h), situacaoDoMes(true, h)]).toEqual(['mandada', 'recebido']);
    expect(situacaoDoMes(true, historia({ envios: [{ ...RITA, naLista: false }], recibos: [] }))).toBe('esperando');
  });
  it('quem passou a cuidar de menos só deve o que ainda é dele; o que já foi a ele continua dito', () => {
    const h = historia({ envios: [envio('ivo', 'Ivo Braga', 'fiscal', { partes: [...PARTES] })], recibos: [] });
    expect(quemRecebeu(h)[0]).toMatchObject({ partes: FISCAL, recebeu: [...PARTES], espera: 'mes' });
  });
  it('mais de um link para a mesma pessoa: vale o último, e as aberturas se somam', () => {
    const outro = envio('rita', 'Rita Moraes', 'fiscal', { id: 'envio-2', tipo: 'outro', em: em('2027-01-07'), valeAte: '2027-01-14', aberturas: 1, abriuEm: em('2027-01-07', '18:00') });
    const [, rita] = quemRecebeu(historia({ envios: [outro, PAULO, { ...RITA, parado: 'outro', paradoEm: em('2027-01-07') }] }));
    expect(rita).toMatchObject({ aberturas: 3, abriuEm: em('2027-01-07', '18:00'), desde: em('2027-01-05'), envio: { id: 'envio-2' } });
  });
  it('o mês inteiro, numa palavra', () => {
    const todos = historia({ recibos: [...historia().recibos, { pessoaId: 'rita', correcaoId: null, em: em('2027-01-08', '08:00') }] });
    expect([situacaoDoMes(false, historia({ envios: [], recibos: [] })), situacaoDoMes(true, historia()), situacaoDoMes(true, todos)]).toEqual(['a_mandar', 'esperando', 'recebido']);
  });
});

describe('o link', () => {
  it('vale, venceu, esgotou, parou pelos erros ou foi trocado', () => {
    const L: [Partial<Envio>, string, string][] = [
      [{}, 'vale', 'Vale até terça, 12/01'], [{ venceu: true }, 'venceu', 'Venceu em terça, 12/01'], [{ aberturas: 10 }, 'esgotou', 'Já foi aberto 10 vezes, e não abre mais'],
      [{ parado: 'erros', venceu: true }, 'parou', 'Parou: o código foi errado 5 vezes'], [{ parado: 'contato' }, 'trocado', 'Não abre mais: o contato ou o que a pessoa cuida mudou'],
    ];
    for (const [x, s, frase] of L) {
      const e = { ...RITA, ...x };
      expect([situacaoDoLink(e), linkNaTela(e, HOJE)]).toEqual([s, { situacao: s, valeAte: '2027-01-12', frase }]);
    }
  });
  it('a tela só pede alguém pelo link que parou, pelo que ela pediu e pelo que acabou sem o recibo', () => {
    const avisos = (x: Partial<Envio>, recibos = historia().recibos) => avisosDoMandado(quemRecebeu(historia({ envios: [PAULO, { ...RITA, ...x }], recibos })), HOJE);
    expect(avisos({})).toEqual([]);
    expect(avisos({ parado: 'erros', paradoEm: em('2027-01-06', '20:15') })).toEqual([
      { pessoaId: 'rita', tom: 'erro', titulo: 'O link de Rita parou', texto: 'O código foi errado 5 vezes, em quarta, 06/01, às 20:15. Fale com Rita antes de mandar outro.' },
    ]);
    expect(avisos({ venceu: true })).toEqual([{ pessoaId: 'rita', tom: 'aviso', titulo: 'O link de Rita não abre mais', texto: 'O de antes venceu em terça, 12/01.' }]);
    expect(avisos({ venceu: true, pediuOutroEm: em('2027-01-08', '08:30') })).toEqual([
      { pessoaId: 'rita', tom: 'aviso', titulo: 'Rita pediu outro link', texto: 'O de antes venceu em terça, 12/01. Rita pediu outro em sexta, 08/01, às 08:30.' },
    ]);
    // Venceu depois de confirmado: ninguém precisa fazer nada. Quem saiu da lista também não pede.
    expect(avisos({ venceu: true }, [...historia().recibos, { pessoaId: 'rita', correcaoId: null, em: em('2027-01-06') }])).toEqual([]);
    expect(avisos({ venceu: true, naLista: false })).toEqual([]);
  });
});

describe('o mês mandado, em palavras', () => {
  const quem = (x: Partial<Historico> = {}) => quemRecebeu(historia(x));
  const linhas = [mudou()].map((m) => mudancaNaTela(m, true));

  it('em que pé está cada pessoa: primeiro quem confirmou', () => {
    expect(emQuePeEsta([...quem()].reverse(), HOJE)).toBe('Paulo confirmou em quarta, 06/01. Rita abriu em terça, 05/01, e ainda não confirmou.');
    expect(emQuePeEsta(quem({ envios: [PAULO, { ...RITA, abriuEm: null }], correcoes: [CORRECAO], mudancas: [mudou({ correcaoId: 'c1' })] }), HOJE)).toBe(
      'Paulo confirmou em quarta, 06/01, e ainda não confirmou a correção. Rita ainda não abriu.');
    expect(emQuePeEsta(quem({ envios: [{ ...RITA, naLista: false }] }), HOJE)).toBe('Rita saiu da lista sem confirmar.');
    // Duas com o mesmo primeiro nome: o nome inteiro.
    expect(emQuePeEsta(quem({ envios: [RITA, envio('rita2', 'Rita Campos', 'folha')], recibos: [] }), HOJE)).toBe('Rita Moraes abriu em terça, 05/01, e ainda não confirmou. Rita Campos ainda não abriu.');
  });
  it('as faixas do alto: a do que mudou e a do envio', () => {
    const d = { mes: DEZEMBRO, hoje: HOJE, mandadoEm: em('2027-01-05'), quem: quem(), mudou: linhas, gerente: false };
    const mandado = { tom: 'info', titulo: 'Mandado em terça, 05/01, às 11:21', texto: 'Paulo confirmou em quarta, 06/01. Rita abriu em terça, 05/01, e ainda não confirmou.', lista: [] };
    expect(faixasDoMandado(d)).toEqual([
      { tom: 'aviso', titulo: 'O ponto mudou depois do envio', texto: 'Helena Castro, segunda, 21/12: 1 hora extra a mais, no horário da noite. Vai só essa linha.', lista: [] }, mandado,
    ]);
    expect(faixasDoMandado({ ...d, mudou: [] })).toEqual([mandado]);
    const varias = [linhas[0], mudancaNaTela(mudou({ id: 'm2', chave: 'x' }), true), mudancaNaTela(mudou({ id: 'm3', parte: 'vendas', quem: null, oQue: 'Loja Centro, iFood' }), true)];
    expect(faixasDoMandado({ ...d, mudou: varias })[0]).toMatchObject({ titulo: '2 partes mudaram depois do envio', texto: 'São 3 linhas. Vão só elas, com o antes e o depois.' });
  });
  it('ao gerente: o que mudou na loja dele, quem manda, e nada de quem recebeu', () => {
    const d = { mes: DEZEMBRO, hoje: HOJE, mandadoEm: em('2027-01-05'), quem: [], gerente: true };
    expect(faixasDoMandado({ ...d, mudou: linhas })).toEqual([
      { tom: 'aviso', titulo: 'O ponto mudou depois do envio', texto: 'Helena Castro, segunda, 21/12: 1 hora extra a mais, no horário da noite. O presidente manda a correção.', lista: [] },
    ]);
    expect(faixasDoMandado({ ...d, mudou: [] })).toEqual([{ tom: 'info', titulo: 'O pacote de dezembro já foi', texto: 'Se alguma coisa da sua loja mudar, ela aparece aqui.', lista: [] }]);
  });
  it('na contagem o gerente vê o item, sem o antes e o depois: eles são valores', () => {
    const m = mudou({ parte: 'estoque', quem: null, oQue: 'Queijo prato', antes: '2 kg, R$ 60,00', depois: '3 kg, R$ 90,00', efeito: 'R$ 30,00 a mais' });
    expect(mudancaNaTela(m, false)).toEqual({ parte: 'estoque', oQue: 'Queijo prato', antes: null, depois: null, efeito: null, em: '2027-01-07T10:00:00.000Z' });
    expect(mudancaNaTela(m, true)).toMatchObject({ antes: '2 kg, R$ 60,00', depois: '3 kg, R$ 90,00', efeito: 'R$ 30,00 a mais' });
    expect(mudancaNaTela(mudou(), false)).toMatchObject({ oQue: 'Helena Castro, segunda, 21/12', antes: 'Saída às 22:00' });
  });
  it('a linha da lista diz o que mudou, ou quantas', () =>
    expect([oQueMudouNaParte(linhas), oQueMudouNaParte([...linhas, ...linhas])]).toEqual(['Helena Castro, segunda, 21/12', '2 linhas']));

  it('cobra quem recebeu e não confirmou, uma vez por dia, e diz por que quando não dá', () => {
    const [paulo, rita] = [PAULO, RITA].map((e) => quem().find((q) => q.id === e.pessoaId)!);
    const pode = { conferida: true, cobradaHoje: false };
    expect(naoCobra(rita, pode)).toBeNull();
    expect(naoCobra(rita, { ...pode, cobradaHoje: true })).toEqual({ code: 'JA_COBROU_HOJE', frase: 'A cobrança de hoje já foi.' });
    expect(naoCobra(rita, { ...pode, conferida: false })).toEqual({ code: 'CONTATO_NAO_CONFERIDO', frase: 'O contato de Rita não está conferido.' });
    expect(naoCobra(paulo, pode)).toEqual({ code: 'NADA_A_COBRAR', frase: 'Paulo já confirmou.' });
    // O link que venceu ainda se cobra (a página tem o "Pedir outro link"); o que parou não abre mais, e a cobrança levaria a nada.
    const comO = (x: Partial<Envio>) => quem({ envios: [{ ...RITA, ...x }] })[0];
    expect(naoCobra(comO({ venceu: true }), pode)).toBeNull();
    expect(naoCobra(comO({ parado: 'erros', paradoEm: em('2027-01-06') }), pode)).toEqual({ code: 'LINK_PARADO', frase: 'O link de Rita parou. Mande outro antes de cobrar.' });
  });
  it('a cobrança de hoje conta pelo dia da loja, da tela ou da rotina; a que desistiu não conta', () => {
    const r = (x: object) => [{ tipo: 'cobranca' as const, pessoaId: 'rita', situacao: 'mandado' as const, em: em(HOJE, '00:10'), ...x }];
    expect(cobradaNoDia(r({}), 'rita', HOJE)).toBe(true);
    for (const x of [{ em: em('2027-01-07', '23:50') }, { pessoaId: 'paulo' }, { tipo: 'link' }, { situacao: 'desistiu' }]) expect(cobradaNoDia(r(x), 'rita', HOJE)).toBe(false);
  });
  it('o texto da cobrança é o do mês, ou o da correção que falta confirmar, com o dia de cada uma', () => {
    expect(cobrancaPara(quem().find((q) => q.id === 'rita')!, DEZEMBRO)).toBe(
      'Olá, Rita. O pacote de dezembro está na sua página desde 05/01. Pode conferir e tocar em "Recebi"? Se faltar algo, escreva por lá mesmo.');
    expect(cobrancaPara(quem({ correcoes: [CORRECAO], mudancas: [mudou({ correcaoId: 'c1' })] }).find((q) => q.id === 'paulo')!, DEZEMBRO)).toBe(
      'Olá, Paulo. A correção de dezembro está na sua página desde 07/01. Pode conferir e tocar em "Recebi a correção"? Se faltar algo, escreva por lá mesmo.');
  });
  it('depois de responder, a loja sabe se quem perguntou ainda abre a página', () => {
    const com = (x: Partial<Envio>) => fraseDaResposta(quem({ envios: [{ ...RITA, ...x }] })[0], HOJE);
    expect(com({})).toBe('Respondido. Rita lê na página, até terça, 12/01.');
    expect(com({ venceu: true })).toBe('Respondido. O link de Rita não abre mais: mande outro para a resposta chegar.');
    for (const frase of [com({ naLista: false }), fraseDaResposta(null, HOJE)]) expect(frase).toBe('Respondido. Quem perguntou saiu da lista e não abre mais a página.');
  });
});

describe('o topo da gaveta de cada parte', () => {
  const base: ParaOTopo = { parte: 'ponto', situacao: 'pronta', mandado: false, faltas: [], naoLigada: null, quem: [], mudou: [], hoje: HOJE, gerente: false };
  const quem = quemRecebeu(historia());
  const linha = mudancaNaTela(mudou(), true);

  it('antes de mandar', () => {
    expect(topoDaParte(base)).toEqual({ tom: 'ok', titulo: 'Pronta', texto: 'Nada falta nesta parte.' });
    const faltas = [{ chave: 'a', texto: 'Helena: sem a saída em 14 e 21/12', lojaId: CENTRO.id, onde: null }, { chave: 'b', texto: 'Igor: sem a entrada em 02/12', lojaId: CENTRO.id, onde: null }];
    expect(topoDaParte({ ...base, situacao: 'falta', faltas })).toEqual({ tom: 'ouro', titulo: 'Helena: sem a saída em 14 e 21/12, e mais 1 coisa', texto: 'O pacote pode ir assim. A página do contador diz o que falta.' });
    expect(topoDaParte({ ...base, parte: 'gorjeta', situacao: 'desligada', naoLigada: 'A divisão da gorjeta ainda não é feita no Regem' })).toEqual({
      tom: 'info', titulo: 'Ainda não ligada', texto: 'A divisão da gorjeta ainda não é feita no Regem.',
    });
  });
  it('depois de mandar, ao presidente', () => {
    const d = { ...base, mandado: true, quem };
    expect(topoDaParte({ ...d, situacao: 'recebida' })).toEqual({ tom: 'ok', titulo: 'Paulo confirmou', texto: 'Em quarta, 06/01, às 09:02.' });
    expect(topoDaParte({ ...d, parte: 'emitidas', situacao: 'mandada' })).toEqual({ tom: 'info', titulo: 'Mandada em terça, 05/01', texto: 'Rita abriu em terça, 05/01, e ainda não confirmou.' });
    expect(topoDaParte({ ...d, situacao: 'mudou', mudou: [linha] })).toEqual({ tom: 'aviso', titulo: 'Mudou em quinta, 07/01', texto: 'Helena Castro, segunda, 21/12: 1 hora extra a mais, no horário da noite.' });
    expect(topoDaParte({ ...d, situacao: 'mudou', mudou: [linha, linha] }).texto).toBe('2 linhas mudaram. A tabela mostra o antes e o depois.');
    expect(topoDaParte({ ...d, quem: [quem[1]], situacao: 'pronta' })).toEqual({ tom: 'aviso', titulo: 'Esta parte não foi', texto: 'Ninguém do escritório a recebe.' });
  });
  it('ao gerente, sem o nome de quem recebe', () => {
    const d = { ...base, mandado: true, quem, gerente: true };
    const textos = [topoDaParte({ ...d, situacao: 'recebida' }), topoDaParte({ ...d, situacao: 'mandada' })];
    expect(textos).toEqual([{ tom: 'ok', titulo: 'Recebida', texto: 'O escritório já confirmou.' }, { tom: 'info', titulo: 'Mandada em terça, 05/01', texto: 'O escritório ainda não confirmou.' }]);
    expect(JSON.stringify(textos)).not.toMatch(/Paulo|Rita/);
  });
});

describe('o que o envio mostra antes de sair', () => {
  const COMPOSTAS = comporMes(PARTES, FATOS, doPresidente);
  const pessoa = (id: string, nome: string, cuida: Cuida, x: Partial<PessoaDoEnvio> = {}): PessoaDoEnvio =>
    ({ id, nome, cuida, situacao: 'conferido', conferidoEm: '2026-11-24T13:00:00.000Z', versao: 1, ...x });
  const [rita, paulo] = [pessoa('rita', 'Rita Moraes', 'fiscal'), pessoa('paulo', 'Paulo Siqueira', 'folha')];
  const base: ParaPrever = { hoje: '2027-01-05', validade: 7, compostas: COMPOSTAS, fatos: FATOS, pessoas: [rita, paulo], primeiro: true, semCanal: null };
  const semGorjeta: Fatos = { ...FATOS, gorjeta: { ligada: false, porque: 'A divisão da gorjeta ainda não é feita no Regem', onde: null } };

  it('o do protótipo: quem recebe o quê, até quando, o que vai faltando e o que se digita', () => {
    const r = envioPrevisto(base);
    expect(r).toMatchObject({ quantas: 11, digite: 'enviar 11', valeAte: { dia: '2027-01-12', escrito: 'terça, 12/01' }, esperando: [], naoLigadas: [], semQuemReceba: [], impede: null });
    expect(r.pessoas.map((p) => [p.nome, p.frase])).toEqual([
      ['Rita Moraes', 'notas emitidas, notas de compra, vendas do mês, bebida de revenda, contagem de 31/12, vendido e não recebido e extrato do banco'],
      ['Paulo Siqueira', 'ponto do mês, gorjeta, mudanças da equipe e jornada nova'],
    ]);
    expect([r.falta!.titulo, r.falta!.lista.map((l) => l.parte)]).toEqual(['Vai faltando 4 coisas', ['extrato', 'ponto', 'gorjeta', 'equipe']]);
    expect(r.dica).toBe('Vai o CPF da equipe e o salário de quem entrou. 13 vendas vão sem nota.');
  });
  it('depois do primeiro, só o PIN: nada se digita', () => expect(envioPrevisto({ ...base, primeiro: false }).digite).toBeNull());
  it('a parte que não está ligada não conta, não se promete e vai dita', () => {
    const compostas = comporMes(PARTES, semGorjeta, doPresidente);
    const r = envioPrevisto({ ...base, compostas, fatos: semGorjeta });
    expect(r).toMatchObject({ quantas: 10, digite: 'enviar 10', naoLigadas: [{ parte: 'gorjeta', nome: 'Gorjeta', porque: 'A divisão da gorjeta ainda não é feita no Regem' }] });
    expect(r.pessoas[1]).toMatchObject({ partes: ['ponto', 'equipe', 'jornada'], frase: 'ponto do mês, mudanças da equipe e jornada nova' });
    expect(semLigarNaFrase(compostas)).toBe('Ainda não vai pelo Regem: gorjeta.');
    expect(semLigarNaFrase(COMPOSTAS)).toBe('');
  });
  it('sem ninguém para a folha: diz o que fica, e o aviso do CPF não aparece', () => {
    const r = envioPrevisto({ ...base, pessoas: [rita] });
    expect([r.quantas, r.semQuemReceba.map((s) => s.parte), r.dica]).toEqual([7, ['ponto', 'gorjeta', 'equipe', 'jornada'], '13 vendas vão sem nota.']);
    expect(asQueVao(COMPOSTAS, [rita])).toEqual(FISCAL);
  });
  it('quem não digitou os códigos não recebe; sem ninguém conferido, ou sem por onde mandar, o envio diz o que impede', () => {
    const espera = pessoa('paulo', 'Paulo Siqueira', 'folha', { situacao: 'esperando', conferidoEm: null });
    const r = envioPrevisto({ ...base, pessoas: [rita, espera] });
    expect([r.pessoas.map((p) => p.id), r.esperando]).toEqual([['rita'], [{ id: 'paulo', nome: 'Paulo Siqueira', situacao: 'esperando' }]]);
    expect(envioPrevisto({ ...base, pessoas: [espera] })).toMatchObject({ quantas: 0, semQuemReceba: [], impede: { code: 'SEM_QUEM_RECEBA', frase: expect.stringContaining('Ninguém da lista confirmou') } });
    expect(envioPrevisto({ ...base, pessoas: [] }).impede).toEqual({ code: 'SEM_QUEM_RECEBA', frase: 'Falta escolher quem recebe no escritório.' });
    const semCanal = { code: 'SEM_EMAIL' as const, frase: 'O Regem ainda não manda e-mail neste servidor. Fale com o suporte.' };
    expect(envioPrevisto({ ...base, semCanal }).impede).toEqual(semCanal);
  });

  it('no primeiro envio vale "enviar" e o número que a tela mostra', () => {
    for (const certo of ['enviar 11', ' ENVIAR   11 ']) expect(() => conferirOEnviar(certo, 11)).not.toThrow();
    for (const errado of [undefined, '', '11', 'enviar', 'mandar 11', 'enviar onze', 'enviar 11 partes']) expect(() => conferirOEnviar(errado, 11)).toThrow(expect.objectContaining(codigo('CONFIRMACAO_INVALIDA')));
    expect(() => conferirOEnviar('enviar 10', 11)).toThrow(expect.objectContaining(codigo('NUMERO_DIFERENTE', { total: 11 })));
  });

  it('depois de mandar, a frase diz a quem o e-mail foi e a quem ainda não foi', () => {
    const link = (nome: string, recado: string | null = null) => ({ pessoaId: nome, nome, recado });
    const [ESPERA, DESISTIU] = ['O e-mail ainda não saiu. O Regem tenta de novo sozinho.', 'O e-mail não saiu. Confira o endereço e mande de novo.'];
    const frase = (...L: ReturnType<typeof link>[]): string => fraseDoQueSaiu('Mandado.', L);
    expect(frase(link('Rita Moraes'), link('Paulo Siqueira'))).toBe('Mandado.');
    expect(frase(link('Rita Moraes'), link('Paulo Siqueira', ESPERA))).toBe('Mandado a Rita. Paulo: o e-mail ainda não saiu. O Regem tenta de novo sozinho.');
    expect(frase(link('Rita Moraes', ESPERA), link('Paulo Siqueira', ESPERA))).toBe('Rita e Paulo: o e-mail ainda não saiu. O Regem tenta de novo sozinho.');
    expect(frase(link('Rita Moraes', ESPERA), link('Paulo Siqueira', DESISTIU))).toBe(
      'Rita: o e-mail ainda não saiu. O Regem tenta de novo sozinho. Paulo: o e-mail não saiu. Confira o endereço e mande de novo.',
    );
  });

  it('a marca do que a tela mostrou muda com uma linha, com a validade e com quem recebe; com mais nada', () => {
    const d = { mes: DEZEMBRO, validade: 7, compostas: COMPOSTAS, pessoas: [rita, paulo] };
    const v = versaoDoMes(d);
    expect(v).toMatch(/^[0-9a-f]{32}$/);
    expect(versaoDoMes({ ...d, compostas: comporMes(PARTES, JSON.parse(JSON.stringify(FATOS)), doPresidente) })).toBe(v);
    expect(versaoDoMes({ ...d, pessoas: [rita, paulo, pessoa('ivo', 'Ivo Braga', 'tudo', { situacao: 'esperando' })] })).toBe(v);
    const umaLinha = COMPOSTAS.map((c): Composta => (c.id === 'vendas' ? { ...c, linhas: [{ ...c.linhas[0], v: 'R$ 0,01' }, ...c.linhas.slice(1)] } : c));
    const outras = [{ ...d, compostas: umaLinha }, { ...d, validade: 3 }, { ...d, pessoas: [rita] }, { ...d, pessoas: [{ ...rita, versao: 2 }, paulo] }, { ...d, mes: '2026-11' }].map(versaoDoMes);
    expect(new Set([v, ...outras]).size).toBe(6);
  });
  it('a da correção muda com o antes e o depois e com quem recebe o quê, e não com a ordem das linhas', () => {
    const [a, b] = [mudou(), mudou({ parte: 'vendas', chave: 'centro|ifood', antes: 'R$ 1,00', depois: 'R$ 2,00' })];
    const para = [{ pessoa: { id: 'paulo', versao: 1 }, partes: FOLHA }];
    const v = versaoDaCorrecao([a, b], para);
    expect(v).toMatch(/^[0-9a-f]{32}$/);
    expect(versaoDaCorrecao([b, a], para)).toBe(v);
    const outras = [
      versaoDaCorrecao([a], para), versaoDaCorrecao([a, { ...b, depois: 'R$ 3,00' }], para), versaoDaCorrecao([a, b], []), versaoDaCorrecao([a, b], [{ ...para[0], pessoa: { id: 'paulo', versao: 2 } }]),
      versaoDaCorrecao([a, b], [{ ...para[0], partes: ['ponto'] }]),
    ];
    expect(new Set([v, ...outras]).size).toBe(6);
  });
});
