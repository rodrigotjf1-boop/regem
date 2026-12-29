import { clienteEscreveEmIngles, ehFraseEmIngles, tirarOIngles } from './tirar-o-ingles';

describe('a fala em inglês que escapa na resposta', () => {
  it('a frase inteira em inglês sai, e o resto da resposta fica como veio', () => {
    // As duas falas reais: a da noite de 27/12/2026 e a da rodada da .f100.
    expect(tirarOIngles('Just tap "Pode alterar" to confirm.')).toBe('');
    expect(tirarOIngles('Mandei a conferência 👆 Just tap "Pode alterar" to confirm.')).toBe('Mandei a conferência 👆');
    expect(tirarOIngles('Já anotei aqui!\nYour order is ready now.\n\nQuer mais alguma coisa?')).toBe('Já anotei aqui!\n\nQuer mais alguma coisa?');
    expect(tirarOIngles('Fica R$ 20,00 na retirada na loja then.')).toBe('Fica R$ 20,00 na retirada na loja.');
    expect(tirarOIngles('Then, qual o tamanho da batata?')).toBe('Então, qual o tamanho da batata?');
  });

  it('nome de lanche, título de botão, negrito e link não contam', () => {
    for (const t of [
      'O *The Big Bacon and Cheese* sai por R$ 32,00.',
      'Bacon and Cheese — R$ 32,00',
      'Toque em "Order now and get it" para ver.',
      'O combo Double Cheddar Kids vem com batata.',
      'Aqui: https://exemplo.com.br/you/and/your/order',
      'OPCOES: The Best and You | Smash Burger',
      'Ok! Delivery ou retirada?',
      'Pickup',
    ])
      expect(tirarOIngles(t)).toBe(t);
    expect(ehFraseEmIngles('')).toBe(false);
    expect(ehFraseEmIngles('👍')).toBe(false);
  });

  it('quem escreve em inglês continua recebendo em inglês', () => {
    expect(clienteEscreveEmIngles(['Hi, what time do you open?'])).toBe(true);
    expect(clienteEscreveEmIngles(['ok', 'can you send it to my hotel?'])).toBe(true);
    expect(clienteEscreveEmIngles(['quero um big bacon and cheese', 'ok', 'delivery'])).toBe(false);
    expect(clienteEscreveEmIngles([undefined, null, ''])).toBe(false);
  });
});
