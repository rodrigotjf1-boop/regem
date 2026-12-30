import { IDEIA_SEM_PRESSA, LEI_DA_PRESSA, PORQUE_NAO_PODE, prometePressa, promessasDePressa } from './texto-que-promete-pressa';

describe('o texto que promete pressa (Lei 12.436/2011, art. 1º)', () => {
  // O que a regra pega: algo em troca do atraso.
  it.each([
    'Passou de 40 minutos, o lanche é grátis!', // o do protótipo
    'Atrasou, é grátis',
    'ATRASOU? VOCÊ NÃO PAGA!',
    'Se atrasar, a pizza sai de graça.',
    'Entrega atrasada? 20% de desconto no próximo pedido.',
    'Entrega em 30 minutos ou é grátis',
    'Chega em até 40 min ou o seu dinheiro de volta.',
    'Em 45 minutos, senão a gente devolve o valor',
    'Demorou mais de 1 hora? Ganhe um refrigerante.',
    'Demorou? Não paga!',
    'Se demorar, é por nossa conta.',
    'Mais de 50 minutos e o frete é grátis',
    'Não chegou em 30 minutos? É grátis.',
    'Se não chegar no prazo, cupom de R$ 10 para você',
    'Seu lanche de graça se o pedido passar de 40 minutos',
    'O lanche é grátis se atrasar',
    'Você não paga se demorar',
    'Passou de meia hora, ganha outro lanche',
  ])('atraso: %s', (texto) => {
    expect(prometePressa(texto)).toMatchObject({ motivo: 'atraso' });
  });

  // E quem entrega posto para correr.
  it.each([
    'O entregador mais rápido da semana ganha R$ 100',
    'Prêmio para o motoboy mais rápido',
    'Ranking dos entregadores do mês',
    'Corrida entre os motoboys: participe',
    'Quem entregar mais ganha um bônus',
    'Bônus por número de entregas',
    'Motoboy: faça 100 entregas na semana e ganhe R$ 50',
    'Meta de entregas batida, prêmio na mão',
  ])('disputa: %s', (texto) => {
    expect(prometePressa(texto)).toMatchObject({ motivo: 'disputa' });
  });

  // Dizer quanto tempo leva pode, e promoção também.
  it.each([
    'Pronto em 40 minutos',
    'Seu lanche pronto em 40 minutos ou menos, com frete grátis!',
    'Entrega grátis em até 40 minutos',
    'Entrega grátis em pedidos acima de R$ 50',
    'Entrega em 30 minutos. Use o cupom BEMVINDO e ganhe 10% de desconto.',
    'Depois das 18h, chope com desconto',
    'Depois de 10 pedidos, o próximo é grátis',
    'Peça com mais de 30 minutos de antecedência e ganhe um brinde',
    'Presente atrasado? 10% de desconto no combo do Dia das Mães',
    'Sem atraso, sem fila: retire na loja com 5% de desconto',
    'Demorou, mas chegou: o novo combo, com 20% de desconto',
    'Retire em 20 minutos ou peça a entrega grátis',
    'Pão assado por mais de 30 minutos, que ganha sabor',
    'Ganhe 10% de cashback em todo pedido',
    'Quem fizer mais pontos ganha um lanche',
    'Já foram 5000 entregas, e o prêmio é seu: cupom de R$ 10',
    'A gente avisa quando o entregador sair',
    'Seu pedido chega mais rápido pelo nosso cardápio',
    'Meia hora de música ao vivo e chope por conta da casa',
    IDEIA_SEM_PRESSA,
    '',
  ])('pode: %s', (texto) => {
    expect(prometePressa(texto)).toBeNull();
  });

  it('devolve a frase como foi escrita, e só ela', () => {
    expect(prometePressa('Oi, {nome}! 🍔 Passou de 40 minutos, o lanche é grátis! Peça já.')).toEqual({ motivo: 'atraso', trecho: '🍔 Passou de 40 minutos, o lanche é grátis!' });
    expect(prometePressa('Sexta é dia de festa.\nAtrasou? É GRÁTIS.\nAté as 23h.')?.trecho).toBe('Atrasou? É GRÁTIS.');
    // Com o acento solto (um celular escreve "é" em dois pedaços), o trecho continua no lugar.
    expect(prometePressa('Promoção relâmpago. Atrasou, é grátis.'.normalize('NFD'))?.trecho).toBe('Atrasou, é grátis.');
  });

  it('olha cada texto por si: o título não emenda na frase do botão', () => {
    expect(prometePressa('Passou de 40 minutos', 'Lanche grátis na sexta')).toBeNull();
    expect(prometePressa(null, undefined, 'Sexta', 'Atrasou, não paga')).toEqual({ motivo: 'atraso', trecho: 'Atrasou, não paga' });
  });

  it('acha todas as frases que prometem, cada uma uma vez, sem juntar o que sobrou', () => {
    const texto = 'Atrasou, é grátis. Hoje tem combo. Passou de 40 minutos, o lanche é grátis! Peça já. Atrasou, é grátis.';
    expect(promessasDePressa(texto).map((p) => p.trecho)).toEqual(['Atrasou, é grátis.', 'Passou de 40 minutos, o lanche é grátis!']);
    // Sem a frase do meio, "Passou de 40 minutos" e "é grátis" ficam em linhas diferentes.
    expect(promessasDePressa('Passou de 40 minutos? Atrasou, é grátis. O frete é grátis.')).toHaveLength(1);
    expect(promessasDePressa('Pronto em 40 minutos.')).toEqual([]);
    expect(promessasDePressa(null)).toEqual([]);
  });

  it('um texto muito comprido não segura a tela', () => {
    const antes = Date.now();
    expect(prometePressa('se demorar mais de '.repeat(4000))).toBeNull();
    expect(prometePressa(`${'entrega em 30 minutos '.repeat(3000)}`)).toBeNull();
    expect(Date.now() - antes).toBeLessThan(5000);
  });

  it('traz a lei, o dia em que foi lida e o porquê', () => {
    expect(LEI_DA_PRESSA.lidaEm).toMatch(/^2026-12-\d\d$/);
    expect(LEI_DA_PRESSA.url).toContain('planalto.gov.br');
    expect(PORQUE_NAO_PODE.atraso).toContain('faz o entregador correr');
    expect(PORQUE_NAO_PODE.disputa).toContain('fazem o entregador correr');
  });
});
