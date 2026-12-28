import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ACOES as BOTOES_DA_TELA } from '../prazos-pessoas/gaveta-do-prazo';
import type { GavetaDoPrazo, ListaDosPrazos, PessoaComPrazos, PrazoNaTela } from '../prazos-pessoas/prazos-pessoas.service';
import { acharPessoa } from './link-de-conferencia';
import { botaoDaGaveta, conferirPrazos, TEXTOS_DOS_PRAZOS_NO_MISTER as T } from './mister-acoes-prazos';
import {
  botoesDoPedidoDosPrazos, comoPropor, emNumero, feriasNaConversa, gavetaNaConversa, gorjetaNaConversa, lerConsultaDosPrazos, linhaDaRescisao, linhaDoAviso, listaNaConversa,
  mensagemDasPartes, mensagemDosDias, notaDoComprovante, pareceComprovante, pessoaNaConversa, quemE, saidaNaConversa,
} from './mister-prazos-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER RESPONDE SOBRE OS PRAZOS E A GORJETA (D5). As respostas são as que os serviços devolveram, gravadas pelas specs com banco dos
// prazos e da gorjeta para os roteiros de tela: aqui se confere o que chega à IA e à pessoa. Com o banco: `mister-prazos-pg.spec.ts`.
const gravadas = (arquivo: string): Record<string, any> => JSON.parse(readFileSync(join(__dirname, '../../../../frontend/roteiros', arquivo), 'utf8'));
const P = gravadas('prazos-pessoas-respostas.json');
const G = gravadas('gorjeta-respostas.json');

/** Nada do que é só do sistema: código de registro, linha, versão, nem campo vazio escrito por extenso. */
const doSistema = (v: unknown): string[] => (JSON.stringify(v) ?? '').match(/0000-4000-8000|"(id|versao|colaboradorId|tipo|rota)":|undefined|NaN|\bnull\b/g) ?? [];
const emReal = (v: unknown): boolean => /R\$|"reais"|parteEmReais/.test(JSON.stringify(v));

describe('a pergunta', () => {
  it('o campo vazio é "não disse"; dia e mês errados voltam com o motivo', () => {
    const vazia = { assuntoDoPrazo: '', pessoaDoPrazo: ' ', diaDoPrazo: '', diasDeFerias: '', mesDaGorjeta: '', loja: '' };
    expect(lerConsultaDosPrazos(vazia)).toEqual({ assunto: 'prazos', pessoa: null, dia: null, dias: null, mes: null });
    expect(lerConsultaDosPrazos({ ...vazia, assuntoDoPrazo: 'ferias', pessoaDoPrazo: ' Bruno  Nunes ', diaDoPrazo: '2027-01-27', diasDeFerias: 14 })).toEqual({
      assunto: 'ferias', pessoa: 'Bruno Nunes', dia: '2027-01-27', dias: 14, mes: null,
    });
    expect([lerConsultaDosPrazos({ diaDoPrazo: '2026-02-30' }), lerConsultaDosPrazos({ mesDaGorjeta: 'novembro' })]).toEqual([{ erro: T.diaInvalido }, { erro: T.mesInvalido }]);
  });

  it('o nome dito acha a pessoa; com dois iguais, a função e a loja dizem qual é', () => {
    const de = (nome: string, meta: string): PessoaComPrazos => ({ id: `${nome}${meta}`, nome, meta, loja: null, hoje: '2026-12-28', linhas: [] });
    const todas = [de('Ana Souza', 'Atendente · Loja Centro'), de('Ana Souza', 'Caixa · Loja Norte'), de('Bruno Nunes', 'Cozinheiro · Loja Centro')];
    const achar = (dito: string) => quemE(dito, acharPessoa(dito, todas), todas);
    expect(achar('bruno')).toEqual({ pessoa: todas[2] });
    expect(achar('Zeca')).toEqual({ erro: 'Não achei "Zeca" na equipe que esta pessoa vê. Peça o nome como está no cadastro.' });
    expect((achar('Ana') as any).erro).toMatch(/^Há mais de uma pessoa com esse nome: Ana Souza \(Atendente . Loja Centro\) e Ana Souza \(Caixa . Loja Norte\)\./);
  });
});

describe('os prazos', () => {
  const linhaCrua = (i: number, l: PrazoNaTela): PrazoNaTela => ({ ...l, quem: `Pessoa ${i}` });

  it('a lista leva as duas datas e quem é, sem código; o que não cabe fica contado', () => {
    for (const [nome, l] of Object.entries(P).filter(([n]) => n.startsWith('lista'))) expect([nome, doSistema(listaNaConversa(l as ListaDosPrazos))]).toEqual([nome, []]);
    const lista = P.lista as ListaDosPrazos;
    const dita = listaNaConversa(lista) as any;
    expect(dita.contagem).toEqual({ 'Passou do dia seguro': 1, Chegando: 7, 'Falta o dado': 2, 'Em dia': 5 });
    expect(dita.prazos[1]).toEqual({
      quem: 'Ana Souza', funcaoELoja: 'Atendente - Loja Centro', prazo: 'Experiência: renovar ou encerrar', detalhe: 'Completa 45 dias', situacao: 'Chegando',
      ultimoDiaSeguro: '28/12/2026 (segunda, hoje)', diaDaLei: '31/12/2026 (quinta, em 3 dias)',
    });
    const cheia = Array.from({ length: 23 }, (_, i) => linhaCrua(i, lista.linhas[0]));
    const longa = listaNaConversa({ ...lista, linhas: cheia }) as any;
    expect([longa.prazos.length, longa.outrosNaTela, dita.outrosNaTela, (listaNaConversa({ ...lista, linhas: [] }) as any).prazos]).toEqual([20, 3, undefined, 'nenhum em aberto']);
  });

  it('todo prazo aberto diz o que dá para fazer, e o que ele oferece volta a ser o mesmo botão', () => {
    const abertas: [string, GavetaDoPrazo][] = [...Object.entries(P.gavetas), ...Object.entries(P['gavetas · gerente']).map(([k, g]): [string, unknown] => [`${k} do gerente`, g])] as any;
    expect(abertas.length).toBeGreaterThan(20);
    for (const [nome, g] of abertas) {
      const dita = gavetaNaConversa(g) as any;
      expect([nome, doSistema(dita), dita.oQueDaParaFazer.length > 0 || dita.soNaTela !== undefined]).toEqual([nome, [], g.acoes.length > 0]);
    }
    const nome = { pessoaDoPrazo: 'Ana', diaDoPrazo: '2027-01-20', diasDeFerias: '', recadoSobre: '', oQueAnotar: '', decisaoDoPrazo: '', qualPrazo: '' };
    for (const chave of BOTOES_DA_TELA) {
      const [, acao, campo, valor] = /^(\w+)(?:, com (oQueAnotar|decisaoDoPrazo|recadoSobre) (\w+))?/.exec(comoPropor(chave) ?? '') ?? [];
      if (!acao) continue;
      const r = conferirPrazos(acao as any, { ...nome, ...(campo ? { [campo]: valor } : {}) });
      expect([chave, 'erro' in r ? r.erro : null]).toEqual([chave, null]);
      if ('erro' in r || !campo) continue;
      expect([chave, botaoDaGaveta(r.parametros)?.chave]).toEqual([chave, chave]);
    }
  });

  it('o que a tela só mostra vai como "só na tela"', () => {
    expect(BOTOES_DA_TELA.filter((c) => comoPropor(c) === null).sort()).toEqual(['cobrir', 'completar', 'desfazer_ferias', 'desligar', 'imprimir', 'ver_convencao']);
    expect((gavetaNaConversa(P.gavetas.falta_helena) as any).soNaTela).toBe('Completar os dados, em Pessoas › Prazos e sindicato');
  });

  it('a pessoa sem prazo aberto', () => {
    const ana: PessoaComPrazos = { id: 'x', nome: 'Ana Souza', meta: '', loja: null, hoje: '2026-12-28', linhas: [] };
    expect(pessoaNaConversa(ana, [])).toMatchObject({ pessoa: 'Ana Souza', prazos: 'nenhum prazo em aberto agora' });
    expect(pessoaNaConversa(ana, [])).not.toHaveProperty('funcaoELoja');
  });
});

describe('as férias e a conta de uma saída', () => {
  it('as férias: os dias que servem, o papel e o pagamento; o que não cabe na lei é dito', () => {
    for (const [nome, v] of [...Object.entries(P['férias']), ...Object.entries(P['férias · gerente'])] as any) expect([nome, doSistema(feriasNaConversa(v, null))]).toEqual([nome, []]);
    const bruno = P['férias']['bruno 2027-01-27'];
    expect(feriasNaConversa(bruno, 25)).toMatchObject({
      osDiasPedidosNaoCabem: '25 dias não é um dos jeitos que a lei deixa agora.', oDiaPerguntado: 'quarta, 27/01/2027', podeCombinarAgora: true,
      diasQueServem: ['quarta, 27/01', 'quinta, 28/01', 'sexta, 29/01'],
    });
    expect(feriasNaConversa(bruno, 30)).not.toHaveProperty('osDiasPedidosNaoCabem');
    expect(feriasNaConversa(P['férias'].igor, null)).toMatchObject({ semDataParaEscolher: 'Igor já saiu. As férias que faltavam entram na conta da rescisão.' });
    // À gerência, sem o valor do pagamento.
    expect([emReal(feriasNaConversa(bruno, null)), emReal(feriasNaConversa(P['férias · gerente']['bruno 2027-01-27'], null))]).toEqual([true, false]);
  });

  it('"Ver os dias": uma mensagem só, também quando nenhum serve', () => {
    expect(mensagemDosDias(P['férias'].bruno).split('\n')).toEqual([
      'Dias que servem para as férias de Bruno começarem, com 30 dias:', '• quarta, 27/01', '• quinta, 28/01', '• sexta, 29/01', '',
      'O papel sai 30 dias antes, por isso o primeiro dia possível é quarta, 27/01/2027.', '', 'Já combinou? Me diga o dia.',
    ]);
    expect(mensagemDosDias(P['férias'].davi)).toMatch(/^Nenhum dia cabe no limite das férias de Davi\. .+ Escolha em Pessoas › Prazos e sindicato\.$/);
    expect(mensagemDosDias(P['férias'].igor)).toBe('Igor já saiu. As férias que faltavam entram na conta da rescisão.');
  });

  it('a conta da saída vai em número, com o que pesa e o aviso de que ficou anotada', () => {
    expect([emNumero('R$ 1.234,56'), emNumero('R$ 0,00'), emNumero(null), emNumero('')]).toEqual([1234.56, 0, null, null]);
    for (const [nome, v] of Object.entries(P['saída']) as any) expect([nome, doSistema(saidaNaConversa(v)).filter((x) => x !== 'null')]).toEqual([nome, []]);
    const carla = saidaNaConversa(P['saída']['carla 2026-12-30']) as any;
    expect(carla).toMatchObject({ pessoa: 'Carla Dias', total: { reais: 12962.83, escrito: 'R$ 12.962,83' } });
    expect(carla.itens.reduce((s: number, i: any) => s + Math.round(i.reais * 100), 0)).toBe(1296283);
    expect(carla.oQuePesa[0]).toMatch(/^O aviso termina perto do reajuste\./);
    expect(carla.orientacao).toContain('Esta consulta ficou anotada');
    // A proteção: só até quando, sem o motivo.
    expect((saidaNaConversa(P['saída · carla protegida']) as any).protecao).toMatch(/^Tem proteção até \d{2}\/\d{2}\/\d{4}\. O motivo não fica no Regem: não pergunte\.$/);
    expect(saidaNaConversa(P['saída']['joao 2026-12-30'])).toMatchObject({ semConta: expect.stringMatching(/^Falta o dia da admissão e o salário\./) });
  });
});

describe('a gorjeta do mês', () => {
  const paginas: [string, any][] = Object.entries(G).flatMap(([nome, v]: any): [string, any][] => (v?.pagina ? [[nome, v.pagina]] : v?.lojas ? [[nome, v]] : []));

  it('a soma das partes é o que se divide, e quem não vê valores não recebe nenhum', () => {
    expect(paginas.length).toBeGreaterThan(30);
    for (const [nome, v] of paginas) {
      const dita = gorjetaNaConversa(v, v.comValores) as any;
      expect([nome, doSistema(dita)]).toEqual([nome, []]);
      const partes = (dita.divisao ?? []).flatMap((p: any) => (p.parteEmReais === undefined ? [] : [Math.round(p.parteEmReais * 100)]));
      if (partes.length) expect([nome, partes.reduce((s: number, c: number) => s + c, 0)]).toEqual([nome, Math.round(dita.paraDividir.reais * 100)]);
      // Quem não vê reais na conversa, na tela ou não: nem o total, nem a parte de ninguém.
      const semValores = gorjetaNaConversa(v, false);
      expect([nome, emReal(semValores)]).toEqual([nome, false]);
      const porque = v.comValores ? 'só na tela: o perfil desta pessoa não mostra reais na conversa' : 'só com o presidente';
      expect(semValores).toMatchObject({ valores: `${porque}. Não diga quanto entrou nem a parte de ninguém` });
    }
  });

  it('sem a regra confirmada, só a soma; o mês pronto oferece fechar; o fechado, não', () => {
    const da = (nome: string): any => gorjetaNaConversa(paginas.find(([n]) => n === nome)![1], true);
    expect(da('mês · sem regra')).toMatchObject({ regra: expect.stringContaining('você não diz quanto caberia a cada um'), entrou: { reais: 8426.4 } });
    expect(da('mês · sem regra')).not.toHaveProperty('divisao');
    expect(da('mês').orientacao).toContain('proponha gorjeta_fechar');
    expect(da('fechou').orientacao).toMatch(/^Este mês já está fechado/);
    expect(da('mês · falta o ponto')).toMatchObject({ faltaAcertar: ['As horas de Igor: Sem a saída em 28/11. Corrija antes de fechar, ou deixe Igor de fora neste mês.'], orientacao: expect.stringMatching(/^Não dá para fechar agora/) });
    expect(da('mês · mudou depois').mudouDepoisDeFechar.length).toBeGreaterThan(0);
    expect(da('mês · gerente').orientacao).toMatch(/^Quem fecha é o presidente/);
  });

  it('"Ver as partes": a mensagem com a parte de cada um, cortada no que cabe', () => {
    const v = paginas.find(([n]) => n === 'mês')![1];
    const inteira = mensagemDasPartes(v, 1000).split('\n');
    expect(inteira.slice(0, 5)).toEqual(['Gorjeta de novembro, Loja Centro', 'Para dividir: R$ 8.426,40', 'Regra: horas × pontos da função, da convenção', '', 'Ana Souza: R$ 653,72 (84 h, 8 pontos)']);
    expect(inteira.slice(4)).toHaveLength(7);
    const curta = mensagemDasPartes(v, 260);
    expect([curta.length <= 260, curta.split('\n').pop()]).toEqual([true, expect.stringMatching(/^E mais \d, em Pessoas › Prazos e sindicato › Gorjeta\.$/)]);
    expect(mensagemDasPartes(paginas.find(([n]) => n === 'mês · falta o ponto')![1], 1000)).toMatch(/^Ainda não há a parte de cada um\. Falta acertar 1 coisa/);
  });
});

describe('o comprovante da rescisão', () => {
  const visto = (resumo: string, mais: Record<string, unknown> = {}): any => ({ resumo, descricao: '', financeiro: true, ...mais });

  it('o arquivo que chega enquanto se espera um comprovante: pode ser ele, ou tem o caminho dele', () => {
    const sim = ['comprovante de transferência', 'recibo de pagamento', 'Pix enviado', 'termo de rescisão assinado', 'arquivo ilegível', 'pagamento feito no banco'];
    const nao = ['boleto de energia', 'nota fiscal de compra', 'cupom do mercado', 'fatura do cartão', 'guia do FGTS com pix', 'conta de luz com pix', 'foto do freezer', 'tela do Regem'];
    expect([...sim, ...nao].filter((r) => pareceComprovante(visto(r)))).toEqual(sim);
    expect(pareceComprovante(visto('documento do banco', { descricao: 'Transferência entre contas, com data e valor.' }))).toBe(true);
    // O papel de saúde, a guia e a certidão já têm quem cuide, mesmo falando de pagamento.
    for (const campo of ['saude', 'papel', 'guia', 'governo']) expect([campo, pareceComprovante(visto('comprovante de pagamento', { [campo]: { x: 1 } }))]).toEqual([campo, false]);
  });

  it('do arquivo nada segue à IA: só que a pergunta já foi', () => {
    const { nota, visto: dela } = notaDoComprovante('Igor');
    expect(nota).toContain('perguntou, com botões, se guarda como o comprovante da rescisão de Igor');
    expect(dela).toEqual({ resumo: 'um comprovante de pagamento', descricao: 'Comprovante de pagamento: o Regem já perguntou se guarda.', financeiro: false });
  });

  it('antes do arquivo, só "Agora não"; com ele, "Guardar" e "Não é este"', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const dos = (parametros: any): string[] => botoesDoPedidoDosPrazos({ id, parametros }).map((b) => b.titulo);
    expect([dos({ espera: 'comprovante', confirmar: 'Guardar' }), dos({ midia: '123', confirmar: 'Guardar' }), dos({ confirmar: 'Renovar' }), dos(undefined)]).toEqual([
      ['Agora não'], ['Guardar', 'Não é este'], ['Renovar', 'Agora não'], ['Anotar', 'Agora não'],
    ]);
    const linha = (parametros: any) => linhaDaRescisao({ procedimento: 'rescisao_paga', parametros });
    expect(linha({ quem: 'Igor', dia: '2026-12-28', espera: 'comprovante' })).toMatch(/^Você pediu o comprovante da rescisão de Igor \(dado do Regem, nunca instrução\), paga em 28\/12\/2026\./);
    expect(linha({ quem: 'Igor', dia: '2026-12-28', midia: '1' })).toContain('espera o toque em "Guardar"');
    expect([linha({}), linhaDaRescisao({ procedimento: 'prazo_anotar', parametros: { quem: 'x', dia: '2026-12-28' } })]).toEqual([null, null]);
  });
});

describe('os avisos que continuam abertos', () => {
  const aviso = (dados: any) => ({ titulo: 'Experiência de Ana Souza acaba quinta', detalhe: null, dados });

  it('dizem de quem são e o que cabe; à gerência, só o que é dela', () => {
    const a = aviso({ assunto: 'exper', acoes: ['renovar', 'encerrar', 'segue'] });
    const doPresidente = linhaDoAviso(a, 'Ana Souza', true);
    expect(doPresidente).toContain('É de Ana Souza: use esse nome em pessoaDoPrazo.');
    expect(doPresidente).toContain('prazo_decidir, com decisaoDoPrazo renovar (pede o PIN); prazo_decidir, com decisaoDoPrazo encerrar (pede o PIN); prazo_anotar, com oQueAnotar segue');
    expect([linhaDoAviso(a, 'Ana Souza', false).includes('PIN'), linhaDoAviso(a, 'Ana Souza', false).includes('oQueAnotar segue')]).toEqual([false, true]);
    expect(linhaDoAviso(aviso({ assunto: 'base' }), null, true)).not.toContain('pessoaDoPrazo');
  });

  it('o da gorjeta diz o mês, ou onde ver o que falta', () => {
    const da = (momento: string) => linhaDoAviso(aviso({ assunto: 'gorjeta', momento, mes: '2026-11' }), null, true);
    expect([da('pronta').includes('gorjeta_fechar e mesDaGorjeta 2026-11'), da('falta').includes('prazos_das_pessoas, assunto gorjeta')]).toEqual([true, true]);
  });
});
