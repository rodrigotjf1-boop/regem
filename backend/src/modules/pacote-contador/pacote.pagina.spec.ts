import { CENTRO, DEZEMBRO } from './pacote.exemplo.teste-spec';
import { linkNaPagina, paginaDoEscritorio, type ParaAPagina, type ParaOLink } from './pacote.pagina';
import { partesDe, PARTES } from './pacote.partes';
import type { Mudou } from './pacote.recebimento';

// O que a pessoa do escritório lê, sem banco: antes do código, com a página aberta, e quando o link não abre mais.

const HOJE = '2027-01-08';
const em = (dia: string, hora = '11:21'): Date => new Date(`${dia}T${hora}:00-03:00`);
const FOLHA = partesDe('folha', PARTES);

describe('antes do código', () => {
  const link = (x: Partial<ParaOLink> = {}) =>
    linkNaPagina({ empresa: 'Burger da Praça', mes: DEZEMBRO, nome: 'Rita Moraes', final: '42', valeAte: '2027-01-12', hoje: HOJE, situacao: 'vale', semMaisCodigos: false, maisNovo: null, pediuOutro: false, ...x });

  it('o link que abre pede o código e diz até quando vale', () => {
    expect(link()).toEqual({
      estado: 'codigo', empresa: 'Burger da Praça', mes: DEZEMBRO, topo: 'Dezembro de 2026 · Rita Moraes · vale até terça, 12/01', titulo: 'Digite o código',
      texto: 'Ele vai para o seu WhatsApp, de final 42, e vale por 10 minutos.', final: '42', outro: { pode: false, feito: false },
    });
  });

  it('o que não abre mais diz por quê, sem o final do WhatsApp, e deixa pedir outro', () => {
    const PECA = 'Peça outro à loja: ela manda com um toque.';
    const L: [Partial<ParaOLink>, string, string, string][] = [
      [{ situacao: 'venceu' }, 'venceu', 'Este link venceu', `Ele valia até terça, 12/01. ${PECA}`],
      [{ situacao: 'parou' }, 'parou', 'Este link parou', `O código foi errado 5 vezes, e a loja vê isso no Regem. ${PECA}`],
      [{ situacao: 'esgotou' }, 'esgotou', 'Este link já foi aberto 10 vezes', `Ele não abre mais. ${PECA}`],
      [{ semMaisCodigos: true }, 'esgotou', 'Este link já mandou códigos demais', PECA],
      [{ situacao: 'trocado' }, 'trocado', 'Este link não abre mais', `A loja mudou o que você recebe. ${PECA}`],
      [{ situacao: 'trocado', maisNovo: { em: em('2027-01-07', '18:00'), vale: false } }, 'trocado', 'Este link foi trocado por outro', `O mais novo foi para o seu e-mail em quinta, 07/01, às 18:00. Ele também não abre mais. ${PECA}`],
    ];
    for (const [x, estado, titulo, texto] of L) expect(link(x)).toMatchObject({ estado, titulo, texto, topo: 'Dezembro de 2026 · Rita Moraes', final: null, outro: { pode: true, feito: false } });
  });

  it('com um mais novo que abre, a pessoa é levada a ele, tenha este parado por que motivo for', () => {
    const maisNovo = { em: em('2027-01-07', '18:00'), vale: true };
    for (const situacao of ['trocado', 'parou'] as const)
      expect(link({ situacao, maisNovo, pediuOutro: true })).toMatchObject({
        estado: 'trocado', titulo: 'Este link foi trocado por outro', texto: 'O mais novo foi para o seu e-mail em quinta, 07/01, às 18:00.', outro: { pode: false, feito: false },
      });
  });

  it('depois de pedir outro, a página diz que o pedido já está com a loja', () => {
    expect(link({ situacao: 'venceu', pediuOutro: true })).toMatchObject({
      texto: 'Ele valia até terça, 12/01. O seu pedido já está com a loja, e o link novo chega no seu e-mail.', outro: { pode: true, feito: true },
    });
  });
});

describe('a página aberta', () => {
  const mudou = (x: Partial<Mudou> = {}): Mudou => ({
    id: 'm1', parte: 'ponto', chave: 'helena|2026-12-21', lojaId: CENTRO.id, pessoaId: 'helena', quem: 'Helena Castro', oQue: 'segunda, 21/12', antes: 'Saída às 22:00', depois: 'Saída às 23:00',
    efeito: '1 hora extra a mais, no horário da noite', vistaEm: em('2027-01-07', '07:00'), correcaoId: 'c1', ...x,
  });
  const CORRECAO = { id: 'c1', numero: 1, em: em('2027-01-07', '10:00'), confirmouEm: null };
  const PAULO: ParaAPagina['quem'] = { partes: FOLHA, confirmouEm: null, correcoes: [], espera: 'mes' };
  const pagina = (x: Partial<ParaAPagina> = {}) =>
    paginaDoEscritorio({
      empresa: 'Burger da Praça', mes: DEZEMBRO, nome: 'Paulo Siqueira', valeAte: '2027-01-12', hoje: HOJE, partes: FOLHA.map((id) => ({ id, faltas: [] })), semLigar: [], arquivos: [], avisos: [], quem: PAULO,
      mudancas: [], perguntas: [], deVolta: null, ...x,
    });
  const confirmado = { ...PAULO!, confirmouEm: em('2027-01-06', '09:02'), espera: null };

  it('diz quais são as partes dela, o que falta em cada uma e o que ainda não vai pelo Regem', () => {
    const p = pagina({
      partes: [{ id: 'ponto', faltas: [{ texto: 'Helena: sem a saída em 03/12' }] }, { id: 'equipe', faltas: [] }, { id: 'jornada', faltas: [] }], semLigar: ['gorjeta'],
      avisos: ['O ponto da Loja Norte está sem leitura desde 28/12.'],
    });
    expect(p).toMatchObject({
      topo: 'Dezembro de 2026 · Paulo Siqueira · vale até terça, 12/01', valeAte: '2027-01-12',
      faixas: [{ tom: 'info', titulo: 'Aqui está a sua parte de dezembro', texto: 'São 3 partes: ponto do mês, mudanças da equipe e jornada nova.' }],
      naoVao: 'Ainda não vai pelo Regem: gorjeta.', avisos: ['O ponto da Loja Norte está sem leitura desde 28/12.'], recibo: { rotulo: 'Recebi', confirmouEm: null }, correcoes: [], perguntas: [],
    });
    expect(p.partes[0]).toEqual({ id: 'ponto', nome: 'Ponto do mês', faltas: ['Helena: sem a saída em 03/12'] });
    expect([pagina().naoVao, pagina({ partes: [{ id: 'ponto', faltas: [] }] }).faixas[0].texto]).toEqual([null, 'É uma parte só: ponto do mês.']);
  });

  it('confirmado, o botão sai e a página diz quando foi', () => {
    expect(pagina({ quem: confirmado })).toMatchObject({
      faixas: [{ tom: 'ok', titulo: 'Você confirmou o recebimento', texto: 'Em quarta, 06/01, às 09:02. A loja já sabe. Se algo mudar, a correção chega no seu e-mail.' }],
      recibo: { rotulo: null, confirmouEm: em('2027-01-06', '09:02').toISOString() },
    });
  });

  it('com a correção, mostra só a linha que mudou, com o antes e o depois, e pede o recibo dela', () => {
    const quem = { ...confirmado, correcoes: [CORRECAO], espera: 'correcao' as const };
    const p = pagina({ quem, mudancas: [mudou()] });
    expect(p.faixas).toEqual([
      { tom: 'aviso', titulo: 'Uma linha mudou em quinta, 07/01', texto: 'O resto está como você recebeu.' },
      { tom: 'ok', titulo: 'Você confirmou o recebimento', texto: 'Em quarta, 06/01, às 09:02. A loja já sabe.' },
    ]);
    expect(p.correcoes).toEqual([{
      numero: 1, em: em('2027-01-07', '10:00').toISOString(), confirmouEm: null,
      linhas: [{ oQue: 'Helena Castro, segunda, 21/12', antes: 'Saída às 22:00', depois: 'Saída às 23:00', efeito: '1 hora extra a mais, no horário da noite' }],
    }]);
    expect(p.recibo.rotulo).toBe('Recebi a correção');
    // Quem ainda não confirmou o mês confirma as duas coisas com um toque.
    expect(pagina({ quem: { ...PAULO!, correcoes: [CORRECAO] }, mudancas: [mudou(), mudou({ id: 'm2' })] })).toMatchObject({
      faixas: [{ titulo: '2 linhas mudaram depois do envio' }, { titulo: 'Aqui está a sua parte de dezembro' }], recibo: { rotulo: 'Recebi' },
    });
    // Confirmada, ela continua na página, sem a faixa.
    const sim = pagina({ quem: { ...quem, correcoes: [{ ...CORRECAO, confirmouEm: em('2027-01-07', '15:00') }], espera: null }, mudancas: [mudou()] });
    expect([sim.faixas.length, sim.correcoes[0].confirmouEm, sim.recibo.rotulo]).toEqual([1, em('2027-01-07', '15:00').toISOString(), null]);
  });

  it('nunca mostra a linha de uma parte que não é dela, nem a que ainda não foi mandada', () => {
    const rita: ParaAPagina['quem'] = { partes: partesDe('fiscal', PARTES), confirmouEm: null, correcoes: [CORRECAO], espera: 'mes' };
    const p = pagina({ quem: rita, mudancas: [mudou({ id: 'm3', parte: 'vendas', pessoaId: null, quem: null, oQue: 'Dinheiro' }), mudou(), mudou({ id: 'm4', parte: 'vendas', correcaoId: null })] });
    expect(p.correcoes[0].linhas.map((l) => l.oQue)).toEqual(['Dinheiro']);
    expect(JSON.stringify(p)).not.toContain('Helena');
  });

  it('a parte sem o arquivo, porque ele se apagou, diz isso junto do que falta nela', () => {
    const p = pagina({ partes: [{ id: 'ponto', faltas: [{ texto: 'Helena: sem a saída em 03/12' }], seApagou: true }, { id: 'equipe', faltas: [], seApagou: false }] });
    const apagou = 'O arquivo desta parte se apagou quando os links venceram. Peça à loja.';
    expect(p.partes.map((x) => x.faltas)).toEqual([['Helena: sem a saída em 03/12', apagou], []]);
  });

  it('a pergunta volta com a resposta, sem o nome de quem é da loja', () => {
    const daLoja = { id: 'p1', pessoaId: 'paulo', nome: 'Paulo Siqueira', texto: 'E o dia 24?', em: 'x', resposta: 'Está na folha 2.', respondidaEm: 'y', respondidaPor: 'Ivo Braga', versao: 1 };
    expect(pagina({ perguntas: [daLoja] }).perguntas).toEqual([{ texto: 'E o dia 24?', em: 'x', resposta: 'Está na folha 2.', respondidaEm: 'y' }]);
  });

  it('a prévia de quem não tem nada a receber diz isso, em vez de uma página vazia', () => {
    expect(pagina({ quem: null, partes: [], semLigar: ['gorjeta'] })).toMatchObject({
      faixas: [{ tom: 'aviso', titulo: 'Nada de dezembro vai para esta pessoa', texto: 'As partes que ela cuida ainda não saem do Regem neste mês.' }], recibo: { rotulo: null, confirmouEm: null },
    });
  });
});
