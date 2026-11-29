import { mesmosBotoes, titulosDoMenuGravado } from './botoes-repetidos';

// OS BOTÕES REPETIDOS (teste do dono, 29/11/2026): o resumo para conferir sai com "Pode registrar / Pôr observação / Quero
// mudar algo" pelo Regem, e a resposta do atendente vinha com os mesmos três botões de novo.
describe('botões repetidos na mesma vez', () => {
  const RESUMO = 'Confere o pedido:\n1x Numero 07\nTotal R$ 24,00\n1) Pode registrar\n2) Pôr observação\n3) Quero mudar algo';

  it('lê os títulos do menu gravado com a mensagem de botões, na ordem e sem acento', () => {
    expect(titulosDoMenuGravado(RESUMO)).toEqual(['pode registrar', 'por observacao', 'quero mudar algo']);
    expect(titulosDoMenuGravado('Escolha uma opção\n1) Hoje 22:00\n2) Amanhã 19:30')).toEqual(['hoje 22:00', 'amanha 19:30']);
  });

  it('sem menu no fim, ou com números fora da sequência, não há títulos', () => {
    expect(titulosDoMenuGravado('Só texto, sem opções')).toEqual([]);
    expect(titulosDoMenuGravado(null)).toEqual([]);
    expect(titulosDoMenuGravado('Lista\n2) uma coisa\n3) outra')).toEqual([]);
  });

  it('os mesmos botões: mesmos títulos, na mesma ordem, sem diferença de acento, maiúsculas e espaços', () => {
    const gravados = titulosDoMenuGravado(RESUMO);
    expect(mesmosBotoes(['Pode registrar', 'Pôr observação', 'Quero mudar algo'], gravados)).toBe(true);
    expect(mesmosBotoes(['pode  registrar', 'POR OBSERVACAO', 'Quero mudar algo'], gravados)).toBe(true);
  });

  it('botões diferentes, em outra ordem, a mais ou a menos não contam como repetidos', () => {
    const gravados = titulosDoMenuGravado(RESUMO);
    expect(mesmosBotoes(['Pode registrar', 'Quero mudar algo', 'Pôr observação'], gravados)).toBe(false);
    expect(mesmosBotoes(['Pode registrar', 'Pôr observação'], gravados)).toBe(false);
    expect(mesmosBotoes(['Sim', 'Não'], gravados)).toBe(false);
    expect(mesmosBotoes([], gravados)).toBe(false);
    expect(mesmosBotoes(['Pode registrar'], [])).toBe(false);
  });
});
