import { nomeAchado, nomeParaComparar, nomeServe, nomesParaProcurar, porQueApareceu, processoEscrito, publicacaoDaFonte, semHtml, semSociedade, TRECHO_MAX, trechoDaPublicacao } from './diario.regras';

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
    const p = (destinatarios: string[]) => ({ ...publicacaoDaFonte({ id: 1, data_disponibilizacao: '2026-12-22' })!, destinatarios });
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

  it('sem número, sem dia ou cancelada, não entra; o código fora da forma não vira endereço', () => {
    expect(publicacaoDaFonte({ ...cru, id: 'x' })).toBeNull();
    expect(publicacaoDaFonte({ ...cru, data_disponibilizacao: '2026-02-30' })).toBeNull();
    expect(publicacaoDaFonte({ ...cru, ativo: false })).toBeNull();
    expect(publicacaoDaFonte({ ...cru, data_cancelamento: '2026-12-23' })).toBeNull();
    expect(publicacaoDaFonte(null)).toBeNull();
    expect(publicacaoDaFonte({ ...cru, hash: '../../outro' })!.codigo).toBeNull();
    expect(processoEscrito('123')).toBeNull();
  });

  it('o nome para comparar ignora acento, pontuação e caixa', () => {
    expect(nomeParaComparar('  Burger-da  Praça, S/A ')).toBe('BURGER DA PRACA S A');
  });
});
