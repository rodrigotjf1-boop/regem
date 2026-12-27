import {
  contaDaLeitura, nomeAchado, nomeParaComparar, nomeServe, nomesParaProcurar, porQueApareceu, processoEscrito, proximaLeitura, publicacaoDaFonte, semHtml,
  semSociedade, TRECHO_MAX, trechoDaPublicacao, type EstadoDaLeitura, type PublicacaoDaFonte,
} from './diario.regras';

const RAZAO = 'Praça Exemplo Alimentos Ltda.';
const FANTASIA = 'Burger da Praça';

describe('o nome que se procura', () => {
  it('sai sem o tipo da sociedade, que cada publicação escreve de um jeito', () => {
    for (const n of [RAZAO, 'Praça Exemplo Alimentos LTDA', 'Praça Exemplo Alimentos Ltda. - ME', 'Praça Exemplo Alimentos EIRELI', 'Praça Exemplo Alimentos S/A', 'Praça Exemplo Alimentos S.A.', 'Praça Exemplo Alimentos, ME'])
      expect(semSociedade(n)).toBe('Praça Exemplo Alimentos');
    // O que só parece ser o tipo da sociedade fica; e um nome nunca vira vazio.
    expect(semSociedade('Padaria do Sá')).toBe('Padaria do Sá');
    expect(semSociedade('Mesa')).toBe('Mesa');
    expect(semSociedade('Ltda')).toBe('Ltda');
  });

  it('dois nomes que dão a mesma busca viram uma busca só; o curto demais não se procura', () => {
    expect(nomesParaProcurar({ razaoSocial: RAZAO, fantasia: 'PRACA EXEMPLO ALIMENTOS', outro: null })).toEqual([
      { qual: 'razao_social', nome: RAZAO, termo: 'Praça Exemplo Alimentos' },
    ]);
    expect(nomesParaProcurar({ razaoSocial: null, fantasia: FANTASIA, outro: 'Bar' })).toEqual([{ qual: 'fantasia', nome: FANTASIA, termo: FANTASIA }]);
    expect([nomeServe('Bar'), nomeServe('B a r'), nomeServe('Bar 21'), nomeServe('Ltda')]).toEqual([false, false, true, false]);
  });
});

describe('por que apareceu', () => {
  it('as quatro frases do protótipo', () => {
    expect(porQueApareceu(RAZAO, 'PRACA EXEMPLO ALIMENTOS', 'razao_social')).toEqual({ igual: false, frase: 'Parece a razão social: sem o "ç" e sem o "Ltda.".' });
    expect(porQueApareceu(FANTASIA, 'BURGER DA PRACA LANCHES', 'fantasia')).toEqual({ igual: false, frase: 'Parece o nome fantasia: sem o "ç" e com "Lanches" a mais.' });
    expect(porQueApareceu(RAZAO, 'PRAÇA EXEMPLO ALIMENTOS LTDA', 'razao_social')).toEqual({ igual: true, frase: 'Igual à razão social.' });
    expect(porQueApareceu(FANTASIA, 'Burger da Praça', 'fantasia')).toEqual({ igual: true, frase: 'Igual ao nome fantasia.' });
  });

  it('acento a menos, palavra antes e depois, e o tipo de sociedade a mais', () => {
    expect(porQueApareceu('Café São João', 'CAFE SAO JOAO', 'outro').frase).toBe('Parece o outro nome que você pediu: sem os acentos.');
    expect(porQueApareceu(FANTASIA, 'REDE BURGER DA PRAÇA LANCHES LTDA', 'fantasia').frase).toBe('Parece o nome fantasia: com "Rede", "Lanches" e "Ltda" a mais.');
    // "Ltdazinha" não é o "Ltda." do nome.
    expect(porQueApareceu(RAZAO, 'PRAÇA EXEMPLO ALIMENTOS LTDAZINHA', 'razao_social').frase).toBe('Parece a razão social: sem o "Ltda." e com "Ltdazinha" a mais.');
  });

  it('o pedaço de uma palavra não é o nome: a pessoa vê, com a frase que diz isso', () => {
    expect(porQueApareceu('Bar do Mar', 'BAR DO MARCELO', 'fantasia')).toEqual({ igual: false, frase: 'Parece o nome fantasia, escrito de outro jeito na publicação.' });
  });

  it('entre os destinatários, o igual vence o parecido', () => {
    const p = (destinatarios: string[]) => ({ ...(publicacaoDaFonte({ id: 1, data_disponibilizacao: '2026-12-22' }) as PublicacaoDaFonte), destinatarios });
    const [n] = nomesParaProcurar({ razaoSocial: null, fantasia: FANTASIA, outro: null });
    expect(nomeAchado(p(['FULANO DE TAL', 'BURGER DA PRACA LANCHES', 'BURGER DA PRAÇA']), n)).toMatchObject({ nome: 'BURGER DA PRAÇA', porque: { igual: true } });
    expect(nomeAchado(p(['FULANO DE TAL', 'BURGER DA PRACA LANCHES']), n)).toMatchObject({ nome: 'BURGER DA PRACA LANCHES', porque: { igual: false } });
    expect(nomeAchado(p(['FULANO DE TAL']), n)).toMatchObject({ nome: 'FULANO DE TAL', porque: { igual: false } });
    expect(nomeAchado(p([]), n).nome).toBe(FANTASIA);
  });
});

describe('o trecho: o texto de fora é dado', () => {
  it('sai sem marcação, sem script, sem endereço e sem o que não se vê', () => {
    const cru = '<html><style>p{color:red}</style><p>R&eacute;: PRA&Ccedil;A EXEMPLO&nbsp;ALIMENTOS</p><script>alert("x")</script>Veja https://golpe.exemplo/pix\u202E e *pague* agora</html>';
    expect(trechoDaPublicacao(cru, RAZAO)).toBe('Ré: PRAÇA EXEMPLO ALIMENTOS Veja [endereço tirado] e pague agora');
  });

  it('fica só o pedaço em volta do nome', () => {
    const texto = `${'Começo do edital. '.repeat(200)}Fica intimada a ré PRAÇA EXEMPLO ALIMENTOS LTDA para se manifestar. ${'Fim do edital. '.repeat(200)}`;
    const t = trechoDaPublicacao(texto, 'Praca Exemplo Alimentos');
    expect(t).toContain('PRAÇA EXEMPLO ALIMENTOS LTDA para se manifestar');
    expect(t.startsWith('…') && t.endsWith('…')).toBe(true);
    expect(t.length).toBeLessThanOrEqual(TRECHO_MAX + 2);
    // Sem o nome no texto, o começo.
    expect(trechoDaPublicacao('Edital. '.repeat(200), 'Outro Nome').startsWith('Edital.')).toBe(true);
    expect(trechoDaPublicacao(null, RAZAO)).toBe('');
  });

  it('o HTML quebrado não trava nem vaza a marca: cem mil "<script" sem fechar', () => {
    const antes = Date.now();
    expect(semHtml('<script '.repeat(100_000))).not.toContain('<script');
    expect(semHtml('valor < 100 e > 5')).toBe('valor < 100 e > 5');
    expect(semHtml('antes <b sem fim')).toBe('antes  ');
    expect(semHtml('A&#231;&#xE3;o &ordm; &#0;&xpto;fim')).toBe('Ação º   fim');
    expect(Date.now() - antes).toBeLessThan(2000);
  });
});

describe('a linha que a fonte devolve', () => {
  const cru = {
    id: 987654321, data_disponibilizacao: '2026-12-22', siglaTribunal: 'TRT2', tipoComunicacao: 'Lista de distribuição', nomeOrgao: '1ª Vara do Trabalho', nomeClasse: 'AÇÃO TRABALHISTA',
    numero_processo: '00000011120265020000', texto: 'Reclamada: BURGER DA PRACA LANCHES', hash: 'AbCdEf1234567890AbCdEf12345678', ativo: true, data_cancelamento: null,
    destinatarios: [{ nome: 'BURGER DA PRACA LANCHES', polo: 'P', comunicacao_id: 987654321 }, { polo: 'A' }, null],
  };

  it('vira o que se guarda, com o número do processo na forma de sempre', () => {
    expect(publicacaoDaFonte(cru)).toEqual({
      fonteId: 987654321, codigo: 'AbCdEf1234567890AbCdEf12345678', dia: '2026-12-22', tribunal: 'TRT2', orgao: '1ª Vara do Trabalho', tipo: 'Lista de distribuição',
      classe: 'AÇÃO TRABALHISTA', processo: '0000001-11.2026.5.02.0000', texto: 'Reclamada: BURGER DA PRACA LANCHES', destinatarios: ['BURGER DA PRACA LANCHES'],
    });
  });

  it('sem número ou sem dia, não dá para ler; a cancelada se reconhece; o código fora da forma não vira endereço', () => {
    expect(publicacaoDaFonte({ ...cru, id: 'x' })).toBeNull();
    expect(publicacaoDaFonte({ ...cru, data_disponibilizacao: '2026-02-30' })).toBeNull();
    expect(publicacaoDaFonte(null)).toBeNull();
    expect(publicacaoDaFonte({ ...cru, ativo: false })).toBe('cancelada');
    expect(publicacaoDaFonte({ ...cru, data_cancelamento: '2026-12-23' })).toBe('cancelada');
    expect(publicacaoDaFonte({ ...cru, hash: '../../outro' })).toMatchObject({ codigo: null });
    expect(processoEscrito('123')).toBeNull();
  });

  it('o nome para comparar ignora acento, pontuação e caixa', () => {
    expect(nomeParaComparar('  Burger-da  Praça, S/A ')).toBe('BURGER DA PRACA S A');
  });
});

describe('a leitura de todo dia', () => {
  const agora = new Date('2026-12-23T13:00:00Z'); // 10h de quarta, em Brasília
  const nomes = nomesParaProcurar({ razaoSocial: 'Praça Exemplo Alimentos Ltda.', fantasia: 'Burger da Praça', outro: null });
  const lido = (comum = false) => ({ ate: '2026-12-23', comum });
  const emDia: EstadoDaLeitura = {
    ligado: true, nomes, lidos: { 'PRACA EXEMPLO ALIMENTOS': lido(), 'BURGER DA PRACA': lido() }, falhou: false,
    tentativaEm: '2026-12-23T10:10:05.000Z', completaEm: '2026-12-23T10:10:30.000Z', proximaEm: '2026-12-24T10:10:00.000Z',
  };
  const ver = (muda: Partial<EstadoDaLeitura>) => contaDaLeitura({ ...emDia, ...muda }, agora);

  it('lida de madrugada, volta às 07h10 do mesmo dia; lida depois disso, no dia seguinte', () => {
    expect(proximaLeitura(new Date('2026-12-23T04:00:00Z')).toISOString()).toBe('2026-12-23T10:10:00.000Z');
    expect(proximaLeitura(agora).toISOString()).toBe('2026-12-24T10:10:00.000Z');
    // 22h de Brasília já é o dia seguinte em UTC, e aqui continua sendo quarta.
    expect(proximaLeitura(new Date('2026-12-24T01:00:00Z')).toISOString()).toBe('2026-12-24T10:10:00.000Z');
  });

  it('só a leitura completa, de todos os nomes, deixa a lista vazia querer dizer "nada achado"', () => {
    expect(ver({})).toEqual({ situacao: 'completa', nomesComuns: [], frase: 'Procurando 2 nomes todo dia. Última leitura completa: 23/12/2026, às 07h10.' });
    expect(ver({ ligado: false }).situacao).toBe('desligada');
    expect(ver({ nomes: [] }).situacao).toBe('sem_nomes');
    expect(ver({ lidos: { 'BURGER DA PRACA': lido() } })).toMatchObject({ situacao: 'nunca_li', frase: 'Procurando 2 nomes. A primeira leitura ainda não terminou.' });
    expect(ver({ lidos: { ...emDia.lidos, 'BURGER DA PRACA': lido(true) } })).toMatchObject({ situacao: 'nome_comum', nomesComuns: ['Burger da Praça'] });
  });

  it('a fonte que falhou, a leitura que caiu no meio e a hora que passou são "não li", com a última que terminou', () => {
    const naoLi = 'Última leitura completa: 23/12/2026, às 07h10. Depois disso, o Regem não conseguiu ler: pode haver publicação que ele não viu.';
    expect(ver({ falhou: true })).toMatchObject({ situacao: 'nao_li', frase: naoLi });
    expect(ver({ tentativaEm: '2026-12-23T12:40:00.000Z' }).situacao).toBe('nao_li');
    expect(ver({ tentativaEm: '2026-12-23T12:59:00.000Z' }).situacao).toBe('completa'); // em curso agora
    expect(ver({ proximaEm: '2026-12-23T10:10:00.000Z' }).situacao).toBe('nao_li');
    expect(ver({ falhou: true, completaEm: null }).frase).toBe('O Regem ainda não conseguiu ler o Diário: pode haver publicação que ele não viu.');
  });
});
