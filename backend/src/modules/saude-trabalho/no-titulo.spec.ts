import { ehCamaraFria, falaDaSaida, maquinaNoTexto, PODE_SER_A_SAIDA, PODE_SER_MAQUINA } from './no-titulo';

describe('a máquina no título de uma tarefa', () => {
  it.each([
    ['Lavar o moedor', 'moedor'], ['MOEDOR DE CARNE: desmontar', 'moedor'], ['Moer carne para o blend', 'moedor'], ['Moer a carne do dia', 'moedor'], ['Limpar a serra fita', 'serra_fita'],
    ['Serra-fita: trocar a lâmina', 'serra_fita'], ['Cortar costela na serra de fita', 'serra_fita'], ['Higienizar o amaciador de bife', 'amaciador'], ['Amaciar os bifes', 'amaciador'],
  ])('%s', (titulo, maquina) => {
    expect(maquinaNoTexto(titulo)).toBe(maquina);
    expect(new RegExp(PODE_SER_MAQUINA, 'i').test(titulo)).toBe(true);
  });

  it.each([
    'Encher o moedor de pimenta', 'Limpar o moedor de café', 'Lavar a chapa', 'Repor carne', 'Comprar amaciador de roupa', 'Cortar a fita da caixa', 'Trocar a serra', 'Morder', '', null,
  ])('não é: %s', (titulo) => expect(maquinaNoTexto(titulo)).toBeNull());
});

describe('a saída livre e a câmara fria', () => {
  it.each(['Foto da saída livre e do extintor', 'Conferir a SAÍDA DE EMERGÊNCIA', 'Extintores no lugar', 'Saída dos fundos sem nada na frente', 'Rota de fuga desobstruída'])('é a saída: %s', (t) => {
    expect(falaDaSaida(t)).toBe(true);
    expect(new RegExp(PODE_SER_A_SAIDA, 'i').test(t)).toBe(true);
  });
  it.each(['Saída dos entregadores', 'Conferir a saída do caixa', 'Lavar o piso', null])('não é a saída: %s', (t) => expect(falaDaSaida(t)).toBe(false));

  it('só a câmara tem gente dentro', () => {
    expect(['Câmara fria', 'CAMARA DAS CARNES', 'Câmara fria 2'].every(ehCamaraFria)).toBe(true);
    expect(['Geladeira da cozinha', 'Freezer', null].some(ehCamaraFria)).toBe(false);
  });
});
