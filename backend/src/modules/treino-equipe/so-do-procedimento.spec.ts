import { doPrototipoDoSalao } from '../regras-do-salao/prototipo-do-salao.teste-spec';
import { lerATexto, lerOProcedimento, oQueSobrou, oQueSobrouNaAula, passoQueResponde, raiz } from './so-do-procedimento';

// A AULA SAI SÓ DO PROCEDIMENTO: as seis aulas do desenho contra o procedimento de onde cada uma saiu, e o que a IA poderia inventar.

const P = doPrototipoDoSalao();
/** O texto do procedimento, como uma casa o escreveria: comprido, com outras palavras em volta. */
const PROCEDIMENTOS: Record<string, string> = {
  montar: `Para todos os lanches da chapa. O pão vai na chapa com o corte para baixo por 40 segundos. A carne é virada uma vez só; o queijo entra logo depois de virar.
Montar o Praça Duplo de baixo para cima: molho, salada e duas carnes. Limpar a chapa no fim do turno.`,
  dez: `Na mesa, avisar antes de fechar que os 10% são opcionais. No balcão a taxa fica desmarcada: quem pega o lanche e leva não paga, e ninguém cobra. Se o cliente não quiser pagar, tirar da conta e não perguntar o motivo.`,
  sacola: `Quem fecha a sacola lê a via em voz baixa, item por item. O molho e o talher entram por último. Só depois disso fechar e colar o lacre. Conferir antes de entregar ao entregador.`,
  oleo: `Trocar o óleo da fritadeira a cada 3 dias. Desligar e esperar 40 minutos antes de mexer. Tirar o óleo pela torneira, nunca virando o tacho. Anotar a troca no quadro da cozinha.`,
  documento: `Venda de bebida alcoólica. Na dúvida da idade, pedir o documento. Cliente sem documento: oferecer outra bebida. Se insistirem, chamar a gerente.`,
  cao: `O cão-guia entra na loja e fica com a pessoa: deixar entrar sem pedir nada. Oferecer uma mesa com espaço ao lado. Não tocar no cão nem oferecer comida.`,
};
const aulaDoDesenho = (id: string) => {
  const a = P.aulas.find((x) => x.id === id)!;
  return { de: a.de, texto: { nome: a.nome, passos: a.passos, pergunta: a.perg[0], certa: a.perg[1], erradas: a.perg.slice(2) } };
};
const LANCHE = lerOProcedimento('Montagem dos lanches', PROCEDIMENTOS.montar);

describe('as seis aulas do desenho saem todas do procedimento', () => {
  it.each(Object.keys(PROCEDIMENTOS))('%s: nada sobra', (id) => {
    const { de, texto } = aulaDoDesenho(id);
    expect(oQueSobrouNaAula(texto, lerOProcedimento(de, PROCEDIMENTOS[id]))).toEqual([]);
  });

  it('e nenhuma delas sai do procedimento de outra', () => {
    const { texto } = aulaDoDesenho('oleo');
    expect(oQueSobrouNaAula(texto, LANCHE).length).toBeGreaterThan(5);
  });
});

describe('o que a IA inventar cai, com a lista do que sobrou', () => {
  const casos: [string, string[]][] = [
    ['Pão na chapa por 40 segundos', []],
    ['Vire a carne uma vez só', []],
    ['Coloque o queijo logo depois', []],
    // O número que ele não tem, o número certo com a medida trocada, e o que ele tem escrito por extenso.
    ['Pão na chapa por 30 segundos', ['30 segundos']],
    ['Pão na chapa por 40 minutos', ['40 minutos']],
    ['Use 2 carnes', []],
    ['Use três carnes', ['três']],
    ['A chapa fica em 180 °C', ['180 °C']],
    // O produto e o passo que ele não tem.
    ['Molho, salada, bacon e duas carnes', ['bacon']],
    ['Lave as mãos com sabonete antes', ['lave', 'mãos', 'sabonete']],
    ['Tempere a carne com sal', ['tempere', 'sal']],
  ];
  it.each(casos)('"%s"', (frase, sobra) => {
    expect(oQueSobrou(frase, LANCHE)).toEqual(sobra);
  });

  it('o "nunca" do procedimento não vira ordem, e a ordem dele não vira "nunca"', () => {
    const oleo = lerOProcedimento('Óleo da fritadeira', PROCEDIMENTOS.oleo);
    expect(oQueSobrou('Tire o óleo virando o tacho', oleo)).toEqual(['virando (o procedimento diz que não)']);
    expect(oQueSobrou('Não desligue a fritadeira', oleo)).toEqual(['não desligue']);
    expect(oQueSobrou('Tire o óleo pela torneira, nunca virando o tacho', oleo)).toEqual([]);
  });

  it('a raiz junta o mesmo passo e separa o que só parece', () => {
    expect(['vire', 'virar', 'virada', 'virando'].map(raiz)).toEqual(['vir', 'vir', 'vir', 'vir']);
    expect(['desligue', 'toque', 'peça'].map((x) => raiz(x.replace('ç', 'c')))).toEqual(['desligar', 'tocar', 'pedir'].map(raiz));
    expect(raiz('queijo')).not.toBe(raiz('queimar'));
    expect(raiz('salada')).not.toBe(raiz('sal'));
    expect(raiz('carne')).not.toBe(raiz('carro'));
    expect(raiz('botoes')).toBe(raiz('botao'));
  });
});

describe('o texto que alguém escreveu, na forma certa', () => {
  const bom = { nome: 'Montar o Praça Duplo', passos: ['Vire a carne uma vez só. O queijo entra logo depois', 'Monte de baixo para cima'], pergunta: 'Quando entra o queijo?', certa: 'Depois de virar a carne', erradas: ['Na hora de montar', 'Junto com o molho'] };

  it('acha sozinho o passo que responde: é ele que a pessoa lê quando erra', () => {
    expect(lerATexto(bom)).toEqual({ texto: { ...bom, passoCerto: 0 } });
    expect(lerATexto({ ...bom, passoCerto: 1 })).toEqual({ texto: { ...bom, passoCerto: 1 } });
    expect(passoQueResponde(['Leia a via', 'Molho e talher por último'], 'Molho e talher')).toBe(1);
  });

  it('recusa com a frase do que arrumar', () => {
    const recusa = (mais: object) => (lerATexto({ ...bom, ...mais }) as { recusa: string }).recusa;
    expect([
      recusa({ nome: ' ' }), recusa({ passos: [] }), recusa({ passos: Array(6).fill('um passo') }), recusa({ passos: ['a'.repeat(161)] }), recusa({ pergunta: '' }), recusa({ certa: '' }),
      recusa({ erradas: ['só uma'] }), recusa({ erradas: ['depois de virar a carne!', 'Outra'] }), recusa({ certa: 'x'.repeat(61) }), recusa({ certa: 'Sirvo assim mesmo', pergunta: 'E então, como se faz?' }),
    ]).toEqual([
      'Dê um nome à aula.', 'Escreva pelo menos um passo.', 'São no máximo 5 passos: a aula tem 2 minutos.', 'O passo 1 passou de 160 letras.', 'Escreva a pergunta.', 'Escreva a resposta certa.',
      'Escreva as duas respostas erradas.', 'As três respostas têm de ser diferentes.', 'Cada resposta tem até 60 letras.', 'Diga qual passo responde a pergunta.',
    ]);
    expect(lerATexto(null)).toEqual({ recusa: 'Dê um nome à aula.' });
  });
});
