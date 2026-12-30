import { avisoDaLoja, avisoDaPergunta, avisoDoLink, avisoDoMes, avisoDoQueMudou, avisoDoRecibo, avisosDoQueChegou, ROTA_DO_MES, type Chegou, type MesMontado, type SemRecibo } from './pacote.avisos';
import type { Composta, Falta } from './pacote.fatos';
import type { ParteId } from './pacote.partes';
import type { Envio, Mudou, QuemRecebeu } from './pacote.recebimento';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DO PACOTE (fase P5): quando cada um existe, o que diz e o que nunca diz. O calendário é o do desenho: dezembro de 2026, visto em janeiro de 2027.

const CENTRO = { id: 'l-centro', nome: 'Loja Centro' };
const falta = (texto: string, x: Partial<Falta> = {}): Falta => ({ chave: texto, texto, lojaId: CENTRO.id, onde: null, ...x }) as Falta;
const parte = (id: ParteId, ...faltas: Falta[]): Composta => ({ id, ligada: true, vai: [], faltas, secoes: [], arquivos: [], acao: null, linhas: [] }) as any;
const PONTO = falta('A saída da Helena nos dias 14 e 21');
const dezembro = (x: Partial<MesMontado> = {}): MesMontado => ({
  mes: '2026-12', hoje: '2027-01-04', compostas: [parte('vendas'), parte('extrato', falta('Loja Norte: o extrato vai só até 28/12')), parte('ponto', PONTO)],
  semNota: { centavos: 234_000, quantos: 57 }, vao: ['Rita', 'Paulo'], primeiro: false, avisarAoFechar: false, ...x,
});
const em = (dia: string, hora = '10:00'): Date => new Date(`${dia}T${hora}:00-03:00`);
const link = (x: Partial<Envio> = {}): Envio => ({
  id: 'e-1', pessoaId: 'p-rita', nome: 'Rita Moraes', cuida: 'fiscal', naLista: true, tipo: 'mes', partes: ['vendas'], em: em('2027-01-05'), valeAte: '2027-02-04', parado: null, venceu: false,
  aberturas: 1, abriuEm: em('2027-01-06'), pediuOutroEm: null, paradoEm: null, ...x,
}) as Envio;
const rita = (x: Partial<QuemRecebeu> = {}, e: Partial<Envio> = {}): QuemRecebeu => ({
  id: 'p-rita', nome: 'Rita Moraes', cuida: 'fiscal', naLista: true, partes: ['vendas'], recebeu: ['vendas'], envio: link(e), desde: em('2027-01-05'), aberturas: 1, abriuEm: em('2027-01-06'),
  confirmouEm: null, correcoes: [], espera: 'mes', ...x,
});

describe('o mês montado', () => {
  it('falta alguma coisa: diz quantas partes, o que falta, a quem vai e que dá para mandar assim', () => {
    const a = avisoDoMes(dezembro());
    expect(a).toMatchObject({ tipo: 'pacote_do_mes', chave: 'mes:2026-12', lojaId: null, de: 'montado', passo: 1, dia: '2027-01-15', rota: ROTA_DO_MES });
    expect(a.titulo).toBe('O pacote de dezembro para a contabilidade está montado');
    expect(a.detalhe).toBe(
      'São 3 partes. Faltam 2 coisas:\n• Extrato do banco: Loja Norte: o extrato vai só até 28/12.\n• Ponto do mês: A saída da Helena nos dias 14 e 21.\n' +
        'Dá para mandar assim: a página do contador diz o que falta. Vai para Rita e Paulo, com o seu PIN.',
    );
    expect(a.dados).toEqual({ completo: false, primeiro: false, semQuemReceba: false, avisar: false });
  });

  it('está completo: diz a venda sem nota antes, e só manda outra mensagem a quem pediu para saber', () => {
    const fechado = dezembro({ compostas: [parte('vendas')], hoje: '2027-01-05' });
    const a = avisoDoMes(fechado);
    expect([a.titulo, a.passo]).toEqual(['O pacote de dezembro para a contabilidade está completo', 1]);
    expect(a.detalhe).toBe('Para você ver antes: 57 vendas ficaram sem nota, R$ 2.340,00. Vai para Rita e Paulo, com o seu PIN. A folha fecha no governo em sexta, 15/01.');
    expect(avisoDoMes({ ...fechado, avisarAoFechar: true }).passo).toBe(2);
    expect(avisoDoMes(dezembro({ avisarAoFechar: true })).passo).toBe(1);
  });

  it('o primeiro envio da vida e a lista sem ninguém conferido mandam à tela', () => {
    expect(avisoDoMes(dezembro({ primeiro: true })).detalhe).toMatch(/O primeiro envio é na tela: lá você confere quem recebe, digita a confirmação e usa o PIN\.$/);
    const sem = avisoDoMes(dezembro({ vao: [] }));
    expect([sem.detalhe.endsWith('Falta alguém do escritório com o contato conferido, e isso é na tela.'), sem.dados.semQuemReceba]).toEqual([true, true]);
  });

  it('passou o fechamento da folha: o prazo é o do DAS, e depois dele não há prazo', () => {
    expect(avisoDoMes(dezembro({ hoje: '2027-01-18' })).dia).toBe('2027-01-20');
    expect(avisoDoMes(dezembro({ hoje: '2027-01-21' })).dia).toBeNull();
  });
});

it('ao gerente: o que falta da loja dele, sem valor; cada pedido do presidente anda um passo', () => {
  const faltas = [{ ...PONTO, parte: 'ponto' as const }, { ...falta('O dia da volta da Carla'), parte: 'equipe' as const }];
  const a = avisoDaLoja({ mes: '2026-12', hoje: '2027-01-04', loja: CENTRO, faltas, pedidos: 0, unica: false });
  expect(a).toMatchObject({ tipo: 'pacote_da_loja', chave: 'loja:2026-12:l-centro', lojaId: 'l-centro', passo: 1, dia: '2027-01-15', titulo: 'Para fechar dezembro, faltam 2 coisas da Loja Centro', dados: { ponto: true, unica: false } });
  expect(a.detalhe).toBe('• A saída da Helena nos dias 14 e 21.\n• O dia da volta da Carla.\nA batida que falta você corrige na tela, ou me diz a hora aqui.');
  const pedido = avisoDaLoja({ mes: '2026-12', hoje: '2027-01-04', loja: CENTRO, faltas: faltas.slice(1), pedidos: 2, unica: true });
  expect([pedido.passo, pedido.titulo, pedido.detalhe]).toEqual([3, 'Para fechar dezembro, falta 1 coisa da Loja Centro', 'O presidente pediu. O dia da volta da Carla.']);
  expect(pedido.dados).toEqual({ ponto: false, unica: true });
});

describe('depois do envio', () => {
  const mudou = (x: Partial<Mudou> = {}): Mudou => ({
    id: 'm-1', parte: 'ponto', chave: 'x', lojaId: CENTRO.id, pessoaId: 'c-helena', quem: 'Helena Castro', oQue: 'segunda, 21/12', antes: 'Saída às 22:00', depois: 'Saída às 23:00',
    efeito: '1 hora extra a mais', vistaEm: em('2027-01-07'), correcaoId: null, ...x,
  });

  it('uma linha que mudou se conta; várias, só quantas; e a quem vai', () => {
    const a = avisoDoQueMudou({ mes: '2026-12', mudancas: [mudou()], recebem: ['Paulo'], numero: 1 })!;
    expect([a.chave, a.titulo, a.de]).toEqual(['mudou:2026-12:1', 'Dezembro mudou depois que o pacote foi', 'mudou']);
    expect(a.detalhe).toBe('Helena Castro, segunda, 21/12: 1 hora extra a mais. A correção vai para Paulo, só com essa linha, o antes e o depois.');
    const muitas = avisoDoQueMudou({ mes: '2026-12', mudancas: [mudou(), mudou({ chave: 'y' })], recebem: [], numero: 2 })!;
    expect(muitas.detalhe).toBe('O ponto mudou depois do envio, em 2 linhas. Falta alguém do escritório que cuide disso, com o contato conferido.');
    expect(muitas.dados.semQuemReceba).toBe(true);
    expect(avisoDoQueMudou({ mes: '2026-12', mudancas: [], recebem: [], numero: 1 })).toBeNull();
  });

  const semRecibo = (x: Partial<SemRecibo> = {}): SemRecibo => ({
    mes: '2026-12', hoje: '2027-01-13', q: rita(), cobranca: '3_e_7', mandadoEm: '2027-01-05', cobradas: ['2027-01-08', '2027-01-12'], ...x,
  });
  it('o recibo que não veio: no dia útil depois da última cobrança, com o que vence', () => {
    const a = avisoDoRecibo(semRecibo())!;
    expect([a.chave, a.titulo, a.dia]).toEqual(['recibo:e-1', 'Rita, da contabilidade, ainda não confirmou o pacote de dezembro', '2027-01-20']);
    expect(a.detalhe).toBe('Abriu em quarta, 06/01. Cobrei duas vezes pelo e-mail. O DAS de dezembro vence em quarta, 20/01. Vale uma ligação sua.');
    expect(a.dados).toEqual({ pessoa: 'p-rita', envio: 'e-1', cobra: true });
  });
  it.each<[string, Partial<SemRecibo>]>([
    ['ainda no dia da última cobrança', { hoje: '2027-01-12' }],
    ['a última cobrança ainda não foi', { cobradas: ['2027-01-08'], hoje: '2027-01-11' }],
    ['a cobrança desligada', { cobranca: 'nunca' }],
    ['num domingo', { hoje: '2027-01-17' }],
    ['ela já confirmou', { q: rita({ espera: null }) }],
    ['o link parou: é outro aviso', { q: rita({}, { parado: 'erros', paradoEm: em('2027-01-12') }) }],
  ])('%s: não avisa', (_, x) => expect(avisoDoRecibo(semRecibo(x))).toBeNull());
  it('o link que venceu não se cobra: manda à tela', () => {
    const a = avisoDoRecibo(semRecibo({ q: rita({ abriuEm: null }, { venceu: true }) }))!;
    expect([a.detalhe.startsWith('Ainda não abriu.'), a.detalhe.includes('O link não abre mais: mande outro na tela.'), a.dados.cobra]).toEqual([true, true, false]);
  });

  it('o link que parou por código errado avisa; quando ela pede outro, avisa de novo; quem saiu da lista, não', () => {
    const parou = rita({}, { parado: 'erros', paradoEm: em('2027-01-08', '15:00') });
    const a = avisoDoLink({ mes: '2026-12', hoje: '2027-01-08', q: parou })!;
    expect([a.titulo, a.passo, a.de]).toEqual(['O link de Rita parou', 1, 'link']);
    expect(a.detalhe).toMatch(/^O código foi errado 5 vezes, em sexta, 08\/01, às 15:00\. Fale com Rita antes de mandar outro\..* É do pacote de dezembro\.$/);
    expect(avisoDoLink({ mes: '2026-12', hoje: '2027-01-08', q: rita({}, { ...parou.envio, pediuOutroEm: em('2027-01-08', '16:00') }) })!.passo).toBe(2);
    expect(avisoDoLink({ mes: '2026-12', hoje: '2027-01-08', q: rita() })).toBeNull();
    expect(avisoDoLink({ mes: '2026-12', hoje: '2027-01-08', q: { ...parou, naLista: false } })).toBeNull();
  });

  it('a pergunta vai entre aspas, cortada quando não cabe', () => {
    const p = { id: 'q-1', pessoaId: 'p-paulo', nome: 'Paulo Siqueira', cuida: 'folha' as const, mes: '2026-12' };
    const a = avisoDaPergunta({ ...p, texto: 'Faltou dizer quantas horas por semana a Paula faz.' });
    expect([a.tipo, a.titulo, a.detalhe]).toEqual(['pacote_escritorio', 'Paulo, que cuida da folha, escreveu sobre o pacote de dezembro', '"Faltou dizer quantas horas por semana a Paula faz."']);
    const longa = avisoDaPergunta({ ...p, texto: 'a'.repeat(900) });
    expect(longa.detalhe).toMatch(/^"a{400}…" O resto está na tela\.$/);
  });
});

describe('o que o escritório mandou de volta', () => {
  const veio = (id: string, x: Partial<Chegou> = {}): Chegou => ({ id, tipo: 'guia', pessoaId: 'p-rita', quem: 'Rita Moraes', mes: '2026-12', em: em('2027-01-08'), situacao: 'a_conferir', valeAte: null, ...x });
  it('os arquivos do mesmo dia são um aviso só, e nada foi lançado nem pago', () => {
    const L = avisosDoQueChegou([veio('v-1'), veio('v-2'), veio('v-3', { em: em('2027-01-11') }), veio('v-4', { situacao: 'conferida' })], '2027-01-11');
    expect(L.map((a) => [a.chave, a.titulo, a.rota])).toEqual([
      ['guia:p-rita:2027-01-08', 'Rita, da contabilidade, mandou 2 guias, pelo pacote de dezembro', '/financeiro?chegou=v-1'],
      ['guia:p-rita:2027-01-11', 'Rita, da contabilidade, mandou uma guia, pelo pacote de dezembro', '/financeiro?chegou=v-3'],
    ]);
    expect(L[1].detalhe).toBe('Nada foi lançado nem pago: confira em Impostos e obrigações.');
  });
  it('com a agenda de impostos desligada, a guia só se abre na tela do pacote', () => {
    const [a] = avisosDoQueChegou([veio('v-1')], '2027-01-08', false);
    expect([a.rota, a.detalhe]).toEqual([ROTA_DO_MES, 'Nada foi lançado nem pago: o arquivo se abre na tela do pacote.']);
  });
  it('perto de sair, avisa de novo com o dia', () => {
    const [a] = avisosDoQueChegou([veio('v-1')], '2027-02-06');
    expect([a.passo, a.titulo]).toEqual([2, 'A guia que Rita mandou sai daqui em domingo, 07/02']);
    expect(a.detalhe).toMatch(/^Ninguém a conferiu em 30 dias\. Nada foi lançado nem pago/);
  });
  it('o contracheque é da folha do mês: abre na tela do pacote, por três dias, e nunca em Impostos e obrigações', () => {
    const c = veio('v-9', { tipo: 'contracheques', quem: 'Paulo Siqueira', pessoaId: 'p-paulo', valeAte: '2027-02-04' });
    const [a] = avisosDoQueChegou([c], '2027-01-09');
    expect([a.titulo, a.detalhe, a.rota, a.dados]).toEqual(['Paulo, da contabilidade, mandou os contracheques de dezembro', 'Só você baixa, na tela. Fica até quinta, 04/02.', ROTA_DO_MES, {}]);
    expect(avisosDoQueChegou([c], '2027-01-12')).toEqual([]);
  });
});

it('nenhum aviso leva contato do escritório', () => {
  const L = [avisoDoMes(dezembro()), avisoDaPergunta({ id: 'q', pessoaId: 'p', nome: 'Rita', cuida: 'tudo', mes: '2026-12', texto: 'oi' })];
  expect(JSON.stringify(L)).not.toMatch(/@|\+55|whatsapp/i);
});
