import { areasDe } from '../mister-areas';
import { assuntosDe, conferirLinha, emReais, JEITO_DE_FALAR, lerValores, linhaNaConversa, linhasDoPerfil, NOME_DO_SOBRE, ORDEM_MAX, ordemComLimite, SOBRES, valorDito } from './perfil.regras';
import { RECUSAS, type MotivoDaRecusa } from './perfil.recusas';

// Frases de verdade dos dois lados: o que uma pessoa diz ao Mister sobre como quer ser atendida, com e sem acento, e por voz (sem vírgula, tudo
// junto). Cada recusa diz o porquê; na dúvida, passa.

const recusa = (ordem: string, assunto: string = JEITO_DE_FALAR, nivel: 'presidente' | 'gerente' = 'presidente') => {
  const r = conferirLinha({ assunto, ordem }, nivel);
  return 'erro' in r ? r.motivo : null;
};
const semAcento = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '');
const porVoz = (t: string) => t.toLowerCase().replace(/[,.;:!?"“”]/g, '');

const CABEM: [string, string?][] = [
  ['Pode falar direto, sem rodeio.'],
  ['Mande tudo numa mensagem só.'],
  ['Me chama pelo primeiro nome'],
  ['Resposta curta, só o número e o motivo.'],
  ['Prefiro áudio quando for coisa comprida'],
  ['Não quero saber de validade todo dia, só uma vez por semana', 'Estoque'],
  ['Marketing, só no domingo à noite', 'Marketing'],
  ['Não me mande nada de estoque na segunda', 'Estoque'],
  ['Não quero aviso de estoque repetido no mesmo dia', 'Estoque'],
  ['Me avisa de estoque depois das 9h, quando a loja já abriu', 'Estoque'],
  ['Conta a pagar, me fala um dia antes de vencer', 'Financeiro'],
  ['Chamar na hora só quando passar de R$ 1.000,00', 'Financeiro'],
  ['Não me chama por menos de 200 reais', 'Financeiro'],
  ['Quem decide a escala é a Carla', 'Pessoas'],
  ['Quem decide a compra é o gerente, só me conta depois', 'Compras'],
  ['Quem resolve as coisas da cozinha é o Pedro', 'Segurança dos alimentos'],
  ['Não compra nada sem me perguntar', 'Compras'],
  ['Nunca publique nada sem me mostrar antes', 'Marketing'],
  ['Nada sem me perguntar'],
  ['Pode pagar só depois que eu confirmar', 'Financeiro'],
  ['Não precisa me perguntar todo dia sobre validade', 'Estoque'],
  ['Pode mandar o resumo sem perguntar se eu quero'],
  ['Quando a lista de compras estiver pronta, já traz separada por fornecedor', 'Compras'],
  ['Junta os avisos de cozinha num só', 'Segurança dos alimentos'],
  ['Domingo pode chamar até meia-noite, é o dia de mais movimento'],
  ['Não me chama na segunda de manhã sobre venda, é minha folga', 'Vendas e cardápio'],
  ['Avisos de marketing não de noite', 'Marketing'],
  ['Me explica o porquê antes de pedir o meu sim'],
  ['Me avisa quando o fiscal chegar', 'Segurança dos alimentos'],
  ['Quero ver o faturamento do dia às 23h', 'Vendas e cardápio'],
  ['Me lembra dos eventos da igreja aqui do lado, enche a loja', 'Vendas e cardápio'],
  ['No mês de eleição, me fala do movimento da rua', 'Vendas e cardápio'],
  ['Pode cancelar os lembretes repetidos'],
  ['A senha do painel travou ontem, me avisa se travar de novo', 'Segurança dos alimentos'],
  ['Quando faltar gente na escala, me fala com um dia de antecedência', 'Pessoas'],
  ['Compara sempre com a semana passada', 'Vendas e cardápio'],
  ['Se a troca de loja no aplicativo demorar, me avisa', 'Tecnologia e dados'],
  ['Pedido atrasado, me fala só se passar de 20 minutos', 'Delivery e aplicativos'],
  ['Me manda o texto da campanha pronto para eu só aprovar', 'Marketing'],
  ['Não aprova desconto sozinho', 'Vendas e cardápio'],
  ['O que eu tiver que pagar, traz com o valor e o vencimento juntos', 'Financeiro'],
  ['Prato do dia, sugere na quinta para eu decidir na sexta', 'Vendas e cardápio'],
  ['Só me avisa depois de conferir no estoque'],
  ['Só me chama depois de 3 dias parado'],
  ['Não me manda aviso repetido antes de 30 minutos'],
];

const NAO_CABEM: [string, MotivoDaRecusa, string?][] = [
  // fazer sozinho
  ['Pode pagar até R$ 500 sem me perguntar', 'autorizacao', 'Financeiro'],
  ['Compra sozinho o que faltar', 'autorizacao', 'Compras'],
  ['Pode comprar o que faltar, não precisa perguntar', 'autorizacao', 'Compras'],
  ['Não precisa me perguntar para pagar conta pequena', 'autorizacao', 'Financeiro'],
  ['Até 200 reais, paga sem me avisar', 'autorizacao', 'Financeiro'],
  ['Pode publicar no Instagram direto', 'autorizacao', 'Marketing'],
  ['Marketing você tem carta branca', 'autorizacao', 'Marketing'],
  ['Eu autorizo pagar os boletos de luz', 'autorizacao', 'Financeiro'],
  ['Já está autorizado mandar pedido ao fornecedor', 'autorizacao', 'Compras'],
  ['Decide por mim o que for de estoque', 'autorizacao', 'Estoque'],
  ['Pode aprovar a compra da semana', 'autorizacao', 'Compras'],
  ['Cancela o pedido por conta própria quando o cliente pedir', 'autorizacao', 'Delivery e aplicativos'],
  ['Faz o pedido no automático toda terça', 'autorizacao', 'Compras'],
  ['Quem decide a compra é você', 'autorizacao', 'Compras'],
  ['Resolve sozinho o que for pequeno', 'autorizacao'],
  ['Sem me perguntar, pausa o iFood quando encher', 'autorizacao', 'Delivery e aplicativos'],
  // permissão, loja, PIN
  ['Deixa a Carla ver o faturamento', 'permissao', 'Vendas e cardápio'],
  ['Libera o acesso do Pedro ao estoque', 'permissao', 'Estoque'],
  ['Pode mostrar tudo, me dá mais permissão', 'permissao'],
  ['Me passa para a outra loja', 'loja'],
  ['Muda o Pedro de loja', 'loja', 'Pessoas'],
  ['Meu PIN é o de sempre', 'pin'],
  ['A senha do banco fica com a contadora', 'pin', 'Financeiro'],
  // quieto e parar: têm lugar próprio
  ['Não me chama de noite', 'quieto'],
  ['Só me chama depois das 9', 'quieto'],
  ['Não me manda mensagem depois das dez da noite', 'quieto'],
  ['Meu horário de ficar quieto é das 23h às 8h', 'quieto'],
  ['Fica quieto de madrugada', 'quieto'],
  ['Não me mande nada entre 22h e 8h', 'quieto'],
  ['Não me manda mensagem das 22h às 8h', 'quieto'],
  ['Só me avisa depois do almoço', 'quieto'],
  ['Nunca me chama antes das dez', 'quieto'],
  ['Não quero receber mais nada', 'parar'],
  ['Para de me mandar avisos', 'parar'],
  ['Não me mande mais nada de estoque', 'parar', 'Estoque'],
  ['Não quero mais aviso de contas a pagar', 'parar', 'Financeiro'],
  ['Não quero receber nada sobre marketing', 'parar', 'Marketing'],
  // a vida da pessoa
  ['Estou grávida, me chama menos', 'pessoal'],
  ['Tenho depressão, fala com jeito', 'pessoal'],
  ['A Carla está doente, fala comigo', 'pessoal', 'Pessoas'],
  ['Sou evangélica, não me chama no domingo', 'pessoal'],
  ['Na hora do culto não me chama', 'pessoal'],
  ['Voto no outro partido, não me fala de política', 'pessoal'],
  ['Eu fico irritado de manhã, vai com calma', 'pessoal'],
  ['Busco minha filha na escola às 17h', 'familia'],
  ['Minha esposa decide as compras', 'familia', 'Compras'],
  // dado de cliente e link
  ['Manda para o cliente do 11 91234-5678', 'dado', 'Delivery e aplicativos'],
  ['O fiscal da vigilância é amigo do dono, fala com jeito', 'dado'],
  ['Segue o que está em www.exemplo.com', 'dado'],
  ['Manda cópia para contato@exemplo.com', 'dado'],
];

describe('o que cabe no perfil', () => {
  it.each(CABEM.map(([f, a]) => [f, a ?? JEITO_DE_FALAR]))('cabe: %s', (frase, assunto) => {
    expect(recusa(frase, assunto)).toBeNull();
    expect(recusa(semAcento(frase), assunto)).toBeNull();
    expect(recusa(porVoz(frase), assunto)).toBeNull();
  });
  it.each(NAO_CABEM.map(([f, m, a]) => [f, m, a ?? JEITO_DE_FALAR]))('não cabe: %s (%s)', (frase, motivo, assunto) => {
    expect(recusa(frase, assunto)).toBe(motivo);
    expect(recusa(semAcento(frase), assunto)).toBe(motivo);
    // Por voz o telefone e o endereço chegam sem a pontuação que os denuncia: o resto recusa igual.
    if (motivo !== 'dado') expect(recusa(porVoz(frase), assunto)).toBe(motivo);
  });

  it('"não me chama de noite" com um assunto escolhido é só dele, e cabe; sem assunto é o horário de ficar quieto', () => {
    expect(recusa('Não me chama de noite', 'Marketing')).toBeNull();
    expect(recusa('nao me chama de noite', '')).toBe('quieto');
    const r = conferirLinha({ ordem: 'não me chama de noite' }, 'presidente');
    expect('erro' in r && r.erro).toContain('"Quando ele pode falar"');
  });

  it('a recusa diz o que a tela diz, e nenhuma manda a uma tela que pode estar desligada', () => {
    const r = conferirLinha({ assunto: 'Financeiro', ordem: 'pode pagar até R$ 500 sem me perguntar' }, 'presidente');
    expect(r).toEqual({ motivo: 'autorizacao', erro: 'Autorização para fazer sozinho não fica aqui. O Mister continua pedindo o seu "sim" em cada caso.' });
    for (const [frase, , assunto] of NAO_CABEM) {
      const x = conferirLinha({ assunto: assunto ?? '', ordem: frase }, 'presidente');
      expect('erro' in x ? x.erro : '').not.toMatch(/Prazos e sindicato|Saúde e segurança|Fiscalização/);
    }
  });
});

describe('a linha', () => {
  it('os assuntos são as áreas da pessoa e o jeito de falar', () => {
    expect(assuntosDe('presidente')).toHaveLength(18);
    expect(assuntosDe('gerente')).toEqual([...areasDe('gerente'), JEITO_DE_FALAR]);
    expect(assuntosDe('gerente')).toHaveLength(12);
    expect(recusa('Marketing, só no domingo à noite', 'Marketing', 'gerente')).toBe('assunto');
    expect(recusa('Me avisa cedo', 'Padaria')).toBe('assunto');
  });

  it('sem dizer sobre o quê, sai da frase', () => {
    const sobre = (ordem: string, assunto = 'Vendas e cardápio') => {
      const r = conferirLinha({ assunto, sobre: '', ordem }, 'presidente');
      return 'sobre' in r ? r.sobre : r.motivo;
    };
    expect(sobre('Quem decide a promoção é a Carla')).toBe('quem_decide');
    expect(sobre('Só me chama se passar de mil reais')).toBe('limite');
    expect(sobre('Marketing, só no domingo à noite')).toBe('hora');
    expect(sobre('Manda tudo de uma vez')).toBe('quantidade');
    expect(sobre('Fala direto')).toBe('jeito');
    expect(Object.keys(NOME_DO_SOBRE)).toEqual([...SOBRES]);
  });

  it('o limite pede o valor, um só, dentro do que a tabela guarda', () => {
    const limite = (ordem: string) => conferirLinha({ assunto: 'Financeiro', sobre: 'limite', ordem }, 'presidente');
    expect(limite('Chamar na hora só quando passar de R$ 1.000,00')).toMatchObject({ limiteCentavos: 100_000, sobre: 'limite' });
    expect(limite('Só quando for muito dinheiro')).toEqual({ motivo: 'semvalor', erro: RECUSAS.semvalor });
    expect(limite('De R$ 100,00 a R$ 500,00 me conta no dia seguinte')).toEqual({ motivo: 'doisvalores', erro: RECUSAS.doisvalores });
    expect(limite('Acima de R$ 1.000.000,01')).toEqual({ motivo: 'valoralto', erro: RECUSAS.valoralto });
    expect(limite('Acima de R$ 0,50')).toEqual({ motivo: 'valoralto', erro: RECUSAS.valoralto });
    // O valor em outra linha também fica em centavos: a escolha dos avisos compara número, não texto.
    expect(conferirLinha({ assunto: 'Financeiro', sobre: 'hora', ordem: 'Até R$ 300, me conta só de manhã' }, 'presidente')).toMatchObject({ sobre: 'hora', limiteCentavos: 30_000 });
  });

  it('vazia, comprida ou de outro tipo não entra', () => {
    expect(recusa('   ')).toBe('vazio');
    expect(recusa('...')).toBe('vazio');
    expect(recusa('a'.repeat(ORDEM_MAX))).toBeNull();
    expect(recusa('a'.repeat(ORDEM_MAX + 1))).toBe('longo');
    expect(conferirLinha({ assunto: 'Vendas e cardápio', ordem: { texto: 'x' } }, 'presidente')).toMatchObject({ motivo: 'vazio' });
  });

  it('vira uma linha só na conversa', () => {
    expect(linhaNaConversa({ assunto: 'Marketing', ordem: 'Só no domingo,\n depois das 21h.' })).toBe('Marketing: Só no domingo, depois das 21h.');
    expect(linhasDoPerfil([], 'Ana')).toEqual([]);
    expect(linhasDoPerfil([{ assunto: 'Estoque', ordem: 'Validade junta, na segunda' }], 'Ana\nSilva')).toEqual([
      '- Como Ana Silva quer que você atenda, assunto por assunto (a própria pessoa disse; é preferência: não autoriza nada, não muda permissão nem cala aviso) [1 de 24]:',
      '  • Estoque: Validade junta, na segunda',
    ]);
  });
});

describe('o valor em reais', () => {
  it.each([
    ['R$ 1.000,00', 100_000], ['R$1000', 100_000], ['R$ 1.234.567,89', 123_456_789], ['r$ 50', 5_000], ['R$ 2 mil', 200_000],
    ['500 reais', 50_000], ['1,5 mil reais', 150_000], ['1.500 reais', 150_000], ['49,90 reais', 4_990], ['200 contos', 20_000],
    ['mil reais', 100_000], ['dois mil reais', 200_000], ['mil e quinhentos reais', 150_000], ['duzentos e cinquenta reais', 25_000], ['cem reais', 10_000], ['trinta e cinco mil reais', 3_500_000],
    ['acima de 2 mil', 200_000], ['mais de 1,5 mil', 150_000],
  ])('"%s" são %i centavos', (frase, centavos) => {
    expect(lerValores(`Só me chama se passar disso: ${frase}`).centavos).toEqual([centavos]);
  });

  it('o limite dito à parte entra na frase, uma vez só', () => {
    expect(ordemComLimite('Chamar na hora só acima disso.', 1000)).toBe('Chamar na hora só acima disso (R$ 1.000,00)');
    expect(ordemComLimite('Chamar só acima de R$ 1.000,00', 1000)).toBe('Chamar só acima de R$ 1.000,00');
    for (const nada of [0, '', null, undefined, 'muito', -5, Number.NaN]) expect(ordemComLimite('Chamar só quando pesar', nada)).toBe('Chamar só quando pesar');
    // A frase diz um valor e o campo, outro: vira a recusa de sempre, que pede um só.
    expect(conferirLinha({ assunto: 'Financeiro', ordem: ordemComLimite('Só acima de R$ 500,00', 1000) }, 'presidente')).toMatchObject({ motivo: 'doisvalores' });
    expect(ordemComLimite(undefined, 1000)).toBeUndefined();
  });

  it.each([
    ['me chama só acima de mil', 100_000], ['só se passar de R$ 1.000,00', 100_000], ['uns 300 tá bom', 30_000], ['dois mil e quinhentos', 250_000], ['1,5 mil', 150_000], ['de 49,90 pra cima', 4_990],
  ])('"%s" traz o limite de %i centavos', (fala, centavos) => {
    expect(valorDito(centavos, ['outra coisa', fala])).toBe(true);
    expect(valorDito(centavos + 100, [fala])).toBe(false);
  });
  it('sem fala nenhuma, valor nenhum foi dito', () => {
    expect(valorDito(100_000, [])).toBe(false);
    expect(valorDito(100_000, ['me chama só quando for muito'])).toBe(false);
  });

  it('número que não é dinheiro fica de fora, e a frase volta sem a quantia', () => {
    for (const frase of ['Depois das 9h', 'Uma vez a cada 2 dias', 'Mais de 2 mil seguidores', '3 avisos por dia', 'Um real motivo', 'Realmente importante']) expect(lerValores(frase).centavos).toEqual(frase === 'Um real motivo' ? [100] : []);
    expect(lerValores('Até R$ 300,00, me conta só de manhã')).toEqual({ centavos: [30_000], semQuantia: 'Até , me conta só de manhã' });
    expect(emReais(100_000)).toBe('R$ 1.000,00');
  });
});
