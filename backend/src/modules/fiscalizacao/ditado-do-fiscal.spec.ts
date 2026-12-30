import {
  acharPelasPalavras, anotacaoDitada, asCoisas, falaDaRelacao, falaDoFiscal, fotoDita, lerPerguntaDoFiscal, naoSeAnotaDoFiscal, orgaoDito, orientacaoDitada, tarefasDitadas, TEXTOS_DO_FISCAL_DITADO as T, visitaDitada,
} from './ditado-do-fiscal';

// O QUE A IA REPASSA DA CONVERSA (fase QF4): o formato de cada campo, o vazio que é "não disse" (V134), o que só entra se a PESSOA disse (V132) e o que não se anota de jeito
// nenhum: o que alguém acha do fiscal.

const HOJE = '2027-04-08';

describe('a pergunta', () => {
  it('sem o assunto, são os papéis; o órgão vem pela lista ou pelo nome, e o que não é órgão nenhum fica sem ele', () => {
    expect(lerPerguntaDoFiscal({})).toEqual({ assunto: 'papeis', orgao: null, papel: '' });
    expect(lerPerguntaDoFiscal({ assuntoDoFiscal: 'PAGAR', orgaoDoFiscal: 'procon', qualPapelDoFiscal: 'o da Loja Centro' })).toEqual({ assunto: 'pagar', orgao: 'procon', papel: 'o da Loja Centro' });
    expect(lerPerguntaDoFiscal({ assuntoDoFiscal: 'mandar', orgaoDoFiscal: 7, qualPapelDoFiscal: {} })).toEqual({ assunto: 'papeis', orgao: null, papel: '' });
    expect(['vigilancia', 'Vigilância Sanitária', 'Inmetro', 'bombeiros', 'outro', 'a dona da padaria', '', null].map(orgaoDito)).toEqual(['vigilancia', 'vigilancia', 'balanca', 'bombeiros', 'outro', null, null, null]);
  });
});

describe('de qual se fala', () => {
  const achar = (dito: string, l: string[]) => acharPelasPalavras(dito, l, (x) => x);
  const PONTOS = ['Etiquetar as 2 carnes', 'Trocar a borracha da porta da câmara', 'Assinar o procedimento da temperatura'];
  it('vale o que tem mais das palavras ditas; empatado, ele pergunta; sem palavra, só se for o único', () => {
    expect(achar('a etiqueta das carnes', PONTOS)).toEqual({ x: PONTOS[0] });
    expect(achar('o procedimento', PONTOS)).toEqual({ x: PONTOS[2] });
    expect(achar('', PONTOS)).toEqual({ varios: PONTOS });
    expect(achar('o papel do fiscal', [PONTOS[1]])).toEqual({ x: PONTOS[1] });
    expect(achar('a coifa', PONTOS)).toEqual({ nenhum: true });
    expect(achar('porta', ['Porta da câmara', 'Porta do estoque'])).toEqual({ varios: ['Porta da câmara', 'Porta do estoque'] });
    expect(achar('', [])).toEqual({ nenhum: true });
  });
});

describe('a visita', () => {
  const FALAS = ['tem uma fiscal da vigilância aqui, é a Ana Prado, matrícula VS 118'];
  it('o nome e a matrícula são os que a pessoa disse; o de um papel, ou inventado, é recusado', () => {
    expect(visitaDitada({ orgao: 'vigilancia', nomeDoFiscal: 'Ana Prado', matricula: 'vs-118' }, FALAS)).toEqual({ visita: { orgao: 'vigilancia', nome: 'Ana Prado', matricula: 'vs-118' } });
    expect(visitaDitada({ orgao: 'vigilancia', nomeDoFiscal: '', matricula: '' }, FALAS)).toEqual({ visita: { orgao: 'vigilancia', nome: null, matricula: null } });
    expect(visitaDitada({ orgao: 'vigilancia', nomeDoFiscal: 'Caio Dantas' }, FALAS)).toEqual({ erro: T.nomeDeFora });
    expect(visitaDitada({ orgao: 'vigilancia', matricula: '999' }, FALAS)).toEqual({ erro: T.matriculaDeFora });
    expect(visitaDitada({ orgao: 'vigilancia', matricula: '--' }, FALAS)).toEqual({ erro: T.matriculaDeFora });
    for (const nada of [null, undefined, 'x', [], {}]) expect(visitaDitada(nada, FALAS)).toEqual({ erro: T.orgao });
  });

  it('o que se anota: a pergunta dele e a saída; vazio não é nada, e "não" não é "foi embora"', () => {
    const falas = ['perguntou quem mede a câmara fria no domingo'];
    expect(anotacaoDitada({ perguntou: 'quem mede a câmara fria no domingo', foiEmbora: 'sim' }, falas)).toEqual({ anotacao: { nome: null, matricula: null, perguntou: 'quem mede a câmara fria no domingo', saiu: true } });
    expect(anotacaoDitada({ perguntou: '', foiEmbora: 'nao' }, falas)).toEqual({ erro: T.nada });
    expect(anotacaoDitada({ perguntou: 'se a coifa tem laudo de limpeza' }, falas)).toEqual({ erro: T.perguntouDeFora });
  });

  it('só olhou: sem pedido, sem data; com pedido, o dia dito ou os 30 de sempre', () => {
    const falas = ['pediu para tirar a mesa da calçada e pôr a placa do banheiro'];
    expect(orientacaoDitada({ orgao: 'prefeitura' }, falas, HOJE)).toEqual({ orientacao: { orgao: 'prefeitura', pediu: [], ate: null } });
    expect(orientacaoDitada({ pediu: '- tirar a mesa da calçada\n2. pôr a placa do banheiro' }, falas, HOJE)).toEqual({ orientacao: { orgao: null, pediu: ['tirar a mesa da calçada', 'pôr a placa do banheiro'], ate: '2027-05-08' } });
    expect(orientacaoDitada({ pediu: 'tirar a mesa da calçada', ate: '2027-02-30' }, falas, HOJE)).toEqual({ erro: T.dia });
    expect(orientacaoDitada({ pediu: 'tirar a mesa da calçada', ate: '2027-04-07' }, falas, HOJE)).toEqual({ erro: T.diaQuePassou });
  });
});

describe('o que é para arrumar', () => {
  const falas = ['passa para a loja: trocar a borracha da porta; etiquetar as carnes'];
  it('uma coisa por linha, até 10, cada uma dita pela pessoa', () => {
    expect(tarefasDitadas({ pediu: 'trocar a borracha da porta\netiquetar as carnes', ate: '2027-04-12' }, falas, HOJE)).toEqual({ pediu: ['trocar a borracha da porta', 'etiquetar as carnes'], ate: '2027-04-12' });
    expect(tarefasDitadas({ pediu: '' }, falas, HOJE)).toEqual({ erro: T.semPedido });
    expect(tarefasDitadas({ pediu: 'lavar o depósito' }, falas, HOJE)).toEqual({ erro: T.pediuDeFora });
    expect(tarefasDitadas({ pediu: Array(11).fill('etiquetar as carnes').join('\n') }, falas, HOJE)).toEqual({ erro: T.muitas });
    expect(tarefasDitadas({ pediu: 'etiquetar as carnes '.repeat(12) }, falas, HOJE)).toEqual({ erro: T.comprido });
    // Um item comprido não é cortado calado, nem perde o número que é dele.
    expect(asCoisas('• 2 carnes sem etiqueta;  1) pôr a placa ')).toEqual(['2 carnes sem etiqueta', 'pôr a placa']);
  });
  it('a foto pelo número, e nada quando ele não disse', () => {
    expect([fotoDita({ foto: '2' }), fotoDita({ foto: 'a foto 13' }), fotoDita({ foto: '' }), fotoDita({}), fotoDita(null)]).toEqual([2, 13, null, null, null]);
  });
});

describe('o que alguém acha do fiscal', () => {
  it('não entra na visita, na tarefa nem no nome, dito por quem for', () => {
    const falas = ['ele é amigo do dono', 'me pediu um cafezinho', 'é o primo do gerente'];
    expect(anotacaoDitada({ perguntou: 'ele é amigo do dono' }, falas)).toEqual({ erro: T.pessoal });
    expect(orientacaoDitada({ pediu: 'um cafezinho' }, falas, HOJE)).toEqual({ erro: T.pessoal });
    expect(visitaDitada({ orgao: 'procon', nomeDoFiscal: 'o primo do gerente' }, falas)).toEqual({ erro: T.pessoal });
    for (const t of [
      'quer propina', 'conhece o dono', 'é muito grosso', 'Conhecido da Marina', 'pediu por fora', 'chato demais', 'Ele é chato', 'o fiscal da vigilância foi bem grosseiro', 'ela estava muito grossa',
      'Foi grosseria dele', 'é mal-educado', 'é meu primo', 'a prima da dona', 'primo dele', 'me pediu um cafezinho', 'cafezinho', 'quer um cafezinho para resolver', 'quer um dinheiro por fora',
      'para acertar por fora', 'molhar a mão dele', 'dá para molhar a mão do fiscal?', 'cunhado do gerente', 'tentou subornar',
    ])
      expect([t, falaDaRelacao(t)]).toEqual([t, true]);
    // O que ele pede de verdade passa, também com as mesmas palavras.
    for (const t of [
      'quem conhece o procedimento?', 'trocar o ralo', 'a placa de alérgenos', 'onde fica o café', 'Guardar a matéria-prima longe do chão', 'a matéria prima da cozinha sem etiqueta', 'Etiquetar o sal grosso',
      'ele pediu para etiquetar o sal grosso', 'trocar o pano grosso', 'tirar a gordura grossa da coifa', 'limpar o freezer por fora', 'limpar a coifa por dentro e por fora', 'a garrafa do cafezinho sem data',
      'lavar a máquina de cafezinho', 'servir o cafezinho em copo limpo', 'não molhar o piso com produto', 'lavar a mão antes de molhar a massa', 'o moedor está com moagem grosseira', 'qual é a primeira porta?',
      'Trocar a tábua que está muito gasta', 'ele perguntou se a farinha é da grossa',
    ])
      expect([t, falaDaRelacao(t)]).toEqual([t, false]);
    // O sobrenome dele também.
    const nome = 'Carlos Grosso';
    expect(visitaDitada({ orgao: 'procon', nomeDoFiscal: nome }, ['é o Carlos Grosso, do Procon'])).toEqual({ visita: { orgao: 'procon', nome, matricula: null } });
  });

  it('na memória, que vai a toda conversa da empresa, não fica nada do fiscal nem da multa; a nota e o cupom fiscal, sim', () => {
    for (const t of [
      'O fiscal da Vigilância é amigo do dono', 'Os bombeiros voltam em maio', 'A multa do Procon é de 4 mil', 'O auto de infração vence na sexta', 'A defesa do auto está com o advogado', 'Ela é prima da dona', 'ele é amigo do gerente',
    ])
      expect([t, naoSeAnotaDoFiscal(t)]).toEqual([t, true]);
    for (const t of ['O cupom fiscal sai no balcão', 'O fiscal de caixa chega às 18h', 'A fiscal de loja confere a vitrine', 'A nota fiscal da carne vem na terça', 'O documento fiscal fica com a contabilidade', 'A multa do contrato do aluguel é de 3 meses', 'Os amigos da casa ganham desconto', ''])
      expect([t, naoSeAnotaDoFiscal(t)]).toEqual([t, false]);
    expect([falaDoFiscal(null), falaDoFiscal(undefined)]).toEqual([false, false]);
  });
});
