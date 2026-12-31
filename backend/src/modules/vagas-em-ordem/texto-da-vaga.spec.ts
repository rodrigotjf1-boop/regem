import { doCadastro, linkDoLugar, oQueNaoPodeNaVaga, textoDoLugar, textoPronto, type DadosDaVaga } from './texto-da-vaga';

const CHAPA: DadosDaVaga = {
  funcao: 'Chapa', empresa: 'Burger da Praça', loja: 'Loja Centro', dias: ['sex', 'sab', 'dom'], entrada: '18:00', saida: '02:00',
  beneficios: ['Comida no turno', 'Vale-transporte'], texto: null,
};
const regras = (t: string) => oQueNaoPodeNaVaga(t).map((a) => a.regra);

describe('o texto pronto da vaga', () => {
  it('sai como no desenho, com o que está no cadastro', () => {
    expect(textoDoLugar(CHAPA, linkDoLugar('https://app.exemplo.com.br/v/burger-da-praca', 'catho'))).toBe(
      'Chapa, na Burger da Praça, Loja Centro.\nSexta a domingo, das 18:00 às 02:00.\nCarteira assinada, comida no turno e vale-transporte.\nExperiência ajuda, mas não é obrigatória.\n' +
        'Mande a sua ficha pela nossa página de vagas: https://app.exemplo.com.br/v/burger-da-praca?o=catho',
    );
  });
  it('sem benefício no cadastro não promete nenhum, e não repete a carteira nem o nome da loja', () => {
    const t = textoPronto({ ...CHAPA, loja: 'Burger da Praça', beneficios: ['Carteira assinada desde o primeiro dia.'] });
    expect(t).toContain('Chapa, na Burger da Praça.\n');
    expect(t).toContain('\nCarteira assinada.\n');
    expect(textoPronto({ ...CHAPA, beneficios: ['VR de R$ 20 por dia'] })).toContain('Carteira assinada e VR de R$ 20 por dia.');
  });
  it('o texto que a loja guardou entra no lugar do pronto', () => {
    const t = textoDoLugar({ ...CHAPA, texto: 'Atender mesa de sexta a domingo.' }, null);
    expect(t).toBe('Chapa, na Burger da Praça, Loja Centro.\nAtender mesa de sexta a domingo.');
  });
  it('o texto pronto nunca cai na própria regra', () => {
    expect(regras(textoDoLugar(CHAPA, 'https://x'))).toEqual([]);
    expect(regras('Atender mesa de sexta a domingo, das 17:00 às 23:00. Gostar de lidar com gente. Experiência ajuda, mas não é obrigatória.')).toEqual([]);
  });
});

describe('o que a lei não deixa na vaga', () => {
  it('acha os três do desenho, com o trecho e a norma', () => {
    const a = oQueNaoPodeNaVaga('abre vaga pro salão, quero rapaz até 30 anos com boa aparência');
    expect(a.map((x) => [x.regra, x.trecho])).toEqual([['sexo', 'rapaz'], ['idade', 'até 30 anos'], ['aparencia', 'boa aparência']]);
    for (const x of a) expect(x.lei).toMatchObject({ nome: 'Lei 9.029/1995, art. 1º', lidaEm: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
  });
  it.each([
    ['Procuro moça para o caixa', 'sexo'],
    ['Vaga para homem forte', 'sexo'],
    ['Vaga de cozinha, sexo masculino', 'sexo'],
    ['Preferencialmente feminino', 'sexo'],
    ['De 18 a 35 anos', 'idade'],
    ['Entre 20 e 30 anos', 'idade'],
    ['Idade máxima 40', 'idade'],
    ['Buscamos jovens com energia', 'idade'],
    ['Não aceitamos idosos', 'idade'],
    ['Boa apresentação pessoal', 'aparencia'],
    ['Mandar currículo com foto', 'aparencia'],
    ['Sem tatuagem aparente', 'aparencia'],
    ['Solteiro e sem filhos', 'familia'],
    ['Que não tenha filhos pequenos', 'familia'],
    ['Não pode estar grávida', 'familia'],
    ['Informar o estado civil', 'familia'],
    ['Somente brasileiros', 'origem'],
    ['Só pessoas brancas', 'origem'],
    ['Preferência por evangélicos', 'origem'],
    ['Sem deficiência', 'saude'],
    ['Não ter problemas de saúde', 'saude'],
    ['Exigimos 1 ano de experiência', 'experiencia'],
    ['Experiência mínima de 2 anos', 'experiencia'],
    ['Com no mínimo 8 meses de experiência', 'experiencia'],
    ['Experiência de dois anos na chapa', 'experiencia'],
    ['Pessoa bonita e simpática', 'aparencia'],
    ['Procuro alguém bonito para o balcão', 'aparencia'],
    ['Precisa ser magra', 'aparencia'],
    ['Corpo em forma', 'aparencia'],
    ['Gente em boa forma', 'aparencia'],
    ['Mandar foto de perfil', 'aparencia'],
    ['Candidata separada e sem filhos', 'familia'],
    ['Separada e sem filhos', 'familia'],
    ['Pessoa separada ou viúva', 'familia'],
    ['Preferência por cristãos', 'origem'],
    ['Só cristã, por favor', 'origem'],
    ['Quem for espírita não serve', 'origem'],
    ['Rua Homem de Melo, 120. Procuro rapaz para a chapa', 'sexo'],
    ['Loja na Praça da Sé. Moça para o caixa', 'sexo'],
    ['Na Avenida Brasil procuro homem forte', 'sexo'],
    ['Vaga para menores de 18 anos', 'idade'],
    ['Com 2 anos de experiência', 'experiencia'],
  ])('segura: %s (%s)', (t, regra) => {
    expect(regras(t)).toContain(regra);
  });
  it.each([
    'Maior de 18 anos, porque o turno passa das 22h',
    'Ter 18 anos ou mais',
    'A partir de 18 anos',
    'Homens e mulheres são bem-vindos',
    'Vaga para mulheres ou homens',
    'Limpar o banheiro feminino e o masculino',
    'Atender bem as senhoras e as crianças',
    'Casa com 30 anos de história no bairro',
    'Estamos há mais de 12 anos no mercado',
    'Experiência ajuda, mas não é obrigatória',
    'Até 6 meses de experiência já ajuda',
    'Contrato de experiência de 45 dias',
    'Montar o hambúrguer com pão branco',
    'Chapa de sexta a domingo, das 18:00 às 02:00',
    'Boa vontade e gosto por lidar com gente',
    'Entregar em 30 minutos',
    'Preparar a massa dos bolos casados',
    'Também contratamos pessoas com deficiência',
    'Vaga aberta a todas as idades',
    'Vale-transporte e comida no turno',
    'Folga em dois domingos por mês',
    'Jovem aprendiz, pelo programa da prefeitura',
    // Nome de lugar.
    'Rua Nossa Senhora de Copacabana, 500',
    'A loja fica na Rua Homem de Melo, 120, perto do metrô',
    'Avenida Barão Homem de Melo, em Belo Horizonte',
    'rua viúva lacerda, 30',
    'Vila Velha, Espírito Santo',
    'Loja perto do Cristo Redentor',
    'Ao lado do Colégio Cristão e da igreja católica',
    // Palavra comum, falando do trabalho ou da loja.
    'Gostar de equipe e ter espírito de equipe',
    'Conferir os pedidos separados',
    'Os pedidos devem ser separados por mesa',
    'O lixo tem de ser separado',
    'Vestiário separado e armário com chave',
    'Colocar o molho em embalagem separada',
    'Escala em forma de rodízio',
    'Montar o prato de forma rápida e em boa forma de apresentação',
    'Ambiente bonito e bem cuidado',
    'Deixar a loja bonita para abrir',
    'Montar pratos que sejam bonitos',
    'Cortar carne magra e limpar o bacon',
    'Em frente ao corpo de bombeiros',
    'Mandar foto da bancada limpa no fim do turno',
    'Uniforme: camisa branca e calça de cor preta',
    'Atender idosos, gestantes e crianças',
    'Movimento forte no Dia da Mulher',
    'Preparar café moca e capuccino',
    'Auxílio-creche para filhos pequenos',
    'Somos uma casa com 10 anos de experiência',
    'O turno passa das 22h, por isso não contratamos menores de 18 anos',
    'Ambiente jovem e animado',
  ])('deixa passar: %s', (t) => {
    expect(regras(t)).toEqual([]);
  });
  it('o nome da empresa e o da loja, como estão no cadastro, não contam; o resto do texto, sim', () => {
    const santa: DadosDaVaga = { ...CHAPA, empresa: 'Lanches da Moça', loja: 'Beco dos Solteiros' };
    const pronto = textoPronto(santa);
    expect(pronto).toContain('Chapa, na Lanches da Moça, Beco dos Solteiros.');
    expect(oQueNaoPodeNaVaga(pronto)).not.toEqual([]);
    expect(oQueNaoPodeNaVaga(`${pronto}\nVenha para a Lanches da Moça.`, doCadastro(santa))).toEqual([]);
    expect(oQueNaoPodeNaVaga(`${pronto}\nProcuro moça.`, doCadastro(santa)).map((a) => a.trecho)).toEqual(['moça']);
  });
});
