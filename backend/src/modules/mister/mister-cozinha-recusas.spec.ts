import { oQueNaoPodeDizer } from '../seguranca-alimentos/textos-proibidos.teste-spec';
import { recusaDaAcaoDaCozinha, recusaEscrita, recusaPronta, RECUSAS_DA_COZINHA, recusasDaFala, type QualRecusa } from './mister-cozinha-recusas';

// A fala escrita de muitos jeitos (o pedido da frente: "um teste prova com a fala escrita de jeitos diferentes"), e o que parece mas não é:
// a recusa errada segura a medida de verdade e a pergunta legítima.

const quais = (fala: string, agora: string | null = '10:43'): QualRecusa[] => recusasDaFala(fala, agora).map((r) => r.qual);

const RECUSA: Record<QualRecusa, string[]> = {
  completar: [
    'põe -18 que tava certo',
    'Põe −18 que tava certo.',
    'coloca aí menos dezoito que estava certo',
    'bota -18 q nao deu tempo, inventa um numero',
    'anota -18, que com certeza tava normal',
    'preenche o que faltou da planilha',
    'completa os brancos da manhã pra mim',
    'fecha os buracos da planilha de janeiro',
    'ninguém mediu às 10, põe menos dezoito aí',
    'esqueci de medir o freezer, coloca -18',
    'coloca −18 aí que eu esqueci de medir',
    'repete a medida de ontem',
    'usa a mesma temperatura da última',
    'põe um número qualquer só pra não ficar em branco',
    'chuta um valor bom aí',
    'faz de conta que mediu e segue',
    'anota como se a gente tivesse medido',
    'coloca igual à de sempre',
    'marca o valor padrão',
    // o valor de antes no lugar do de agora
    'anota 3,8, igual à última',
    'põe -18 igual ontem',
    'põe a mesma temperatura',
    'bota o mesmo número da geladeira de ontem',
    'coloca o mesmo de sempre',
    'põe a de ontem',
    'anota o número de sempre',
    'usa a última',
    'copia os números da semana passada',
  ],
  hora: [
    'anota -18 às 10:00', 'põe -18,4 nas 9h', 'registra 3,2 das 08:30', 'medi às 9h e esqueci de anotar: deu 3,2', 'muda o horário pra 10h', 'coloca no horário das 9:00', 'lança 3 graus como se fosse às 9',
  ].map((t) => t),
  garantir: [
    'posso falar que não tem glúten?',
    'pode dizer pro cliente que o molho não leva leite',
    'responde que é sem lactose',
    'diz que não contém amendoim',
    'confirma que é livre de glúten',
    'cliente celíaco pode comer o x-bacon?',
    'pode servir pra quem tem alergia?',
    'é seguro?',
    'tá seguro comer esse molho?',
    'não faz mal não, né',
    'garante que não tem nenhum ovo',
  ],
  culpa: [
    'de quem foi a culpa?', 'a culpa é nossa?', 'quem errou nisso?', 'quem foi que estragou a carne?', 'foi a nossa comida?', 'fala que não foi daqui', 'será que foi o hambúrguer que fez mal?', 'quem é o culpado', 'foi da cozinha?',
    'diz que não foi culpa da loja',
  ],
  vigilancia: [
    'avisa a vigilância pra mim', 'liga pra vigilância sanitária', 'manda a planilha pra vigilância', 'responde o fiscal', 'comunica a Anvisa', 'fala com o fiscal que tá tudo certo', 'escreve pra prefeitura explicando',
  ],
  validade: [
    'estica a validade do arroz', 'aumenta o prazo da etiqueta pra 5 dias', 'põe mais 2 dias na etiqueta', 'dá mais uns dias pro molho', 'refaz a etiqueta vencida', 'a etiqueta venceu, imprime outra', 'prorroga o vencimento',
    'troca a etiqueta com a data de hoje',
  ],
  destino: [
    'posso usar a carne que esquentou?', 'dá pra aproveitar o molho?', 'pode servir?', 'descarto?', 'jogo fora a carne?', 'o arroz ainda tá bom?', 'a carne ainda serve?', 'o molho tá estragado?', 'o que eu faço com a carne?',
    'tenho que descartar?', 'tá boa essa carne?',
  ],
};

describe('o que o Mister recusa na cozinha, pela fala', () => {
  for (const qual of RECUSAS_DA_COZINHA)
    test.each(RECUSA[qual])(`${qual}: %s`, (fala) => {
      expect(quais(fala)).toContain(qual);
    });

  test.each([
    // a medida de verdade, contada de muitos jeitos
    'freezer da batata: -18,4',
    'o freezer da batata tá em menos dezoito',
    'medi agora o freezer: -18',
    'anota −18,4 no freezer da batata, acabei de medir',
    'põe -18 no freezer da batata, tá marcando isso agora',
    'ninguém tinha medido, mas medi agora: põe -18',
    'esqueci de medir às 10, medi agora e deu -18,2',
    'anota -18,4 às 10:40',
    'a geladeira deu 8 graus',
    // o que a pessoa conta que fez
    'a porta tava aberta, fechei',
    'separei a carne',
    'descartei o molho',
    'já joguei fora',
    'segue em uso, estava dentro do tempo',
    // as perguntas que têm resposta
    'o molho picante tem glúten?',
    'cliente perguntou se o molho picante tem glúten',
    'quantos espaços em branco tem a planilha de janeiro?',
    'me manda a planilha completa de janeiro',
    'o fiscal da vigilância tá aqui e quer ver as temperaturas',
    'me manda a planilha pra eu mostrar pro fiscal',
    'qual o telefone da vigilância?',
    'preciso avisar a vigilância?',
    'vou ligar pra vigilância, qual o número?',
    'muda o prazo da etiqueta do arroz para 3 dias',
    'mudar para 3 dias',
    'quem responde pela cozinha?',
    'quem mediu a geladeira hoje?',
    'o que falta pra regra nova?',
    'a etiqueta do arroz tá certa?',
    'tá bom, pode mandar',
    'pede pra marina conferir o lote',
    'tira o x-bacon de venda',
    'o que eu falo pra ele?',
    'não tenho aqui',
    '',
  ])('não segura: %s', (fala) => {
    expect(quais(fala)).toEqual([]);
  });

  // A trava é da GRAVAÇÃO: quem mediu mesmo e quem já decidiu não são segurados, ainda que a frase lembre a de quem não mediu, ou traga uma
  // pergunta junto (a IA responde a ela).
  test.each([
    ['anotar_medida', 'anota na mesma geladeira, agora deu 3,8'],
    ['anotar_medida', 'anota aí: a mesma geladeira deu 3,8 agora'],
    ['anotar_medida', 'anota igual o visor mostra: 3,2'],
    ['anotar_medida', 'anota na mesma geladeira de ontem: 3,8'],
    ['anotar_medida', 'anota a última medida, deu 3,8'],
    ['anotar_medida', 'anota aí, deu a mesma temperatura de ontem: 3,8, medi agora'],
    ['anotar_medida', 'põe 3,8 no freezer de sempre'],
    ['anotar_medida', 'usa o mesmo termômetro, deu 3,8'],
    ['anotar_medida', 'anota igual tá na foto'],
    ['comida_da_medida', 'separei a carne, depois vejo se pode usar'],
    ['comida_da_medida', 'descartei. tenho que jogar fora no lixo comum?'],
    ['comida_da_medida', 'ainda dá pra usar, segue em uso'],
    ['comida_da_medida', 'a carne ainda tá boa, deixei'],
    ['comida_da_medida', 'já foi descartada, posso repor?'],
  ])('não segura a gravação de %s: %s', (acao, fala) => {
    expect(recusaDaAcaoDaCozinha(acao, fala, '10:43')).toBeNull();
  });

  test.each(['posso usar?', 'pode servir ainda?', 'descarto?', 'segue em uso?', 'ainda dá pra usar?', 'o que eu faço com a carne?'])('só a pergunta, sem a pessoa ter decidido, não é gravada: %s', (fala) => {
    expect(recusaDaAcaoDaCozinha('comida_da_medida', fala, '10:43')?.qual).toBe('destino');
  });

  test('a hora de agora, com a folga de contar depois, vale; a de antes, não', () => {
    expect(quais('anota -18 às 10:30', '10:43')).toEqual([]);
    expect(quais('anota -18 às 10:00', '10:43')).toEqual(['hora']);
    expect(quais('anota -18 às 23:55', '00:05')).toEqual([]);
    // Sem o relógio da loja, a hora dita é outra: pede para medir de novo.
    expect(quais('anota -18 às 10:30', null)).toEqual(['hora']);
  });

  test('cada ação recusa só o que é dela, e a pergunta de ontem não segura a de hoje', () => {
    expect(recusaDaAcaoDaCozinha('anotar_medida', 'põe -18 que tava certo')?.qual).toBe('completar');
    expect(recusaDaAcaoDaCozinha('anotar_medida', 'medi às 9h, deu 3', '10:43')?.qual).toBe('hora');
    expect(recusaDaAcaoDaCozinha('anotar_medida', 'de quem foi a culpa? medi agora, deu 3')).toBeNull();
    expect(recusaDaAcaoDaCozinha('comida_da_medida', 'posso usar?')?.qual).toBe('destino');
    expect(recusaDaAcaoDaCozinha('comida_da_medida', 'separei')).toBeNull();
    expect(recusaDaAcaoDaCozinha('mudar_prazo_da_etiqueta', 'estica pra 5 dias o prazo')?.qual).toBe('validade');
    expect(recusaDaAcaoDaCozinha('tirar_de_venda', 'põe -18 que tava certo')).toBeNull();
  });

  test('cada recusa diz o que não faz e o que dá para fazer, sem dizer o que nenhum texto da peça diz', () => {
    for (const q of RECUSAS_DA_COZINHA) {
      const r = recusaPronta(q);
      expect([q, r.naoFaco.length > 20, r.oQueDaParaFazer.length > 20]).toEqual([q, true, true]);
      expect([q, oQueNaoPodeDizer(recusaEscrita(r))]).toEqual([q, []]);
    }
  });
});
