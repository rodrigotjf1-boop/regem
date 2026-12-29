import { respostasGuardadas } from '../../common/respostas-do-roteiro.teste-spec';
import { comprasNaAvaliacao } from './mister-compras-avaliacao';
import {
  asCotacoes, asDiferencas, COMO_LER_O_FORNECEDOR, comONomeTodo, dito, osFornecedores, osNumeros, osPedidos, osPrecos, peloNome, qualCobranca, qualCotacao, qualDiferenca, qualFornecedor, qualPedido, qualPreco,
  umaCotacao, umaDiferenca, umFornecedor, umPedido, umPreco, type Dito,
} from './mister-compras-conversa';
import { ASSUNTOS_DAS_COMPRAS, FERRAMENTA_DA_MENSAGEM, FERRAMENTA_DAS_COMPRAS, SIGA_DAS_COMPRAS, TIPOS_DE_MENSAGEM } from './mister-compras-ferramentas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS COMPRAS QUE A IA LÊ (fase F5). O que se prova: a IA recebe o que a tela mostra, com o valor e a data já escritos; quem não vê valores não
// recebe nenhum; o que o fornecedor escreveu vai sem endereço nem chave, com o que não seguir ao lado; e "de qual a pessoa fala" ou acha um, ou
// pergunta, sem escolher por ela. As telas são as respostas de verdade dos roteiros. No fim, a loja de teste da avaliação do Console.

const PEDIDOS = respostasGuardadas('pedidos-prontos-respostas.json');
const PRECOS = respostasGuardadas('precos-respostas.json');
const COTACAO = respostasGuardadas('cotacao-respostas.json');
const DIFERENCAS = respostasGuardadas('diferencas-respostas.json');
const FORNECEDORES = respostasGuardadas('fornecedores-respostas.json');
const ONDE = { loja: 'Loja Centro', lidoAs: '10:15' };
const NADA: Dito = { numero: null, fornecedor: null, insumo: null };
const tudo = (x: unknown): string => JSON.stringify(x);
const um = (q: any): any => q.um;
const dados = (q: any): any => q.dados;

describe('os pedidos prontos', () => {
  it('o que precisa sair, até quando, quanto dá e quem manda', () => {
    const l = osPedidos(PEDIDOS['lista'], ONDE, false) as any;
    expect(l).toMatchObject({ ...ONDE, contaFeita: 'hoje, às 07:00', orientacao: SIGA_DAS_COMPRAS.pedidos });
    expect(l.prontosParaMandar[0]).toEqual({
      rascunho: 4, fornecedor: 'Bebidas Litoral', prazo: 'Mande até hoje, 15:00', valorPelaUltimaNota: 'R$ 1.835,40', quemManda: 'esta pessoa', chega: 'quarta, 13/01, às 09:00',
      produtos: 'Cerveja long neck e Refrigerante em lata',
    });
    // Em "Todas as lojas", cada pedido diz de qual é.
    expect((osPedidos(PEDIDOS['lista · todas as lojas'], ONDE, true) as any).prontosParaMandar.map((p: any) => p.loja)).toEqual(['Centro', 'Centro', 'Centro']);
  });

  it('o gerente sabe que pede ao presidente, com o motivo da tela', () => {
    const [p] = (osPedidos(PEDIDOS['lista · gerente'], ONDE, false) as any).prontosParaMandar;
    expect(p.quemManda).toBe('o presidente: esta pessoa pede a ele. A loja ainda não tem teto do dia. Até lá, quem manda é o presidente.');
  });

  it('sem pedido pronto, diz por quê: não precisa, falta o cadastro, ou o presidente desligou', () => {
    expect((osPedidos(PEDIDOS['lista · nada a pedir'], ONDE, false) as any).nenhumPronto).toMatch(/^Nenhum pedido pronto: o que há no estoque dá até a entrega seguinte/);
    const primeira = osPedidos(PEDIDOS['lista · primeira vez'], ONDE, false) as any;
    expect(primeira.nenhumPronto).toBeUndefined();
    expect(primeira.oQueFalta).toBe(
      'Sem o dia de entrega não há pedido pronto. Falta de um fornecedor: Atacado da Vizinha. Preencha em Cadastros › Fornecedores, em "Quando entrega". ' +
        'Falta também o mínimo de 1 insumo, em Estoque › Produtos. Falta também a ficha técnica de 1 produto: é dela que sai o consumo por dia.',
    );
    expect((osPedidos({ ...PEDIDOS['lista'], ligado: false, pedidos: [] } as any, ONDE, false) as any).nenhumPronto).toBe(
      'Os pedidos prontos estão desligados. O presidente liga em Configurações › Compras.',
    );
    expect((osPedidos(PEDIDOS['lista · a conta falhou'], ONDE, false) as any).contaDeAgoraNaoSaiu).toBe('A conta de agora não saiu: o que aparece é a de antes.');
  });

  it('a conta de um pedido, item a item; perguntou de um insumo, só ele', () => {
    const p = umPedido(PEDIDOS['pedido · litoral'], ONDE) as any;
    expect(p.itens.map((i: any) => i.insumo)).toEqual(['Água sem gás', 'Cerveja long neck', 'Refrigerante em lata']);
    expect(p.itens[2]).toMatchObject({ pedir: '25 fardos', sao: '300 latas', tem: '96 latas', preco: 'R$ 37,80 por fardo de 12 latas', total: 'R$ 945,00' });
    expect(p.itens[2].conta).toBe('usa 38 por dia, até terça, 19/01, são 304, mais 40 do jogo, tem 96, mínimo 48 → 296, em fardo de 12: 300');
    expect(p.eventos).toEqual(['Domingo, 17/01, tem jogo (Azulão x Estrela). Pelos dias parecidos, somei 60 garrafas e 40 latas.']);
    expect((umPedido(PEDIDOS['pedido · litoral'], ONDE, 'refrigerantes') as any).itens.map((i: any) => i.insumo)).toEqual(['Refrigerante em lata']);
    expect(umPedido(PEDIDOS['pedido · litoral'], ONDE, 'picanha')).toMatchObject({ foraDoPedido: 'Nenhum produto deste pedido se chama "picanha".' });
  });

  it('de qual pedido se fala: pelo número, pelo fornecedor ou pelo produto; de nenhum, a lista com o que há', () => {
    const l = PEDIDOS['lista'];
    const qual = (o: Partial<Dito>, paraMandar = false) => qualPedido(l, { ...NADA, ...o }, ONDE, false, paraMandar);
    expect([qual({ numero: 5 }), qual({ fornecedor: 'litoral' }), qual({ insumo: 'cebolas' }), qual({ fornecedor: 'boa mesa', insumo: 'bacon' })].map((q) => um(q)?.numero)).toEqual([5, 4, 5, 6]);
    expect(dados(qual({}))).toHaveProperty('prontosParaMandar');
    // Para mandar, sem dizer qual, a pessoa escolhe; com um só, é ele.
    expect(dados(qual({}, true)).quais).toEqual(['Bebidas Litoral, rascunho 4', 'Hortifrúti Vale Verde, rascunho 5', 'Distribuidora Boa Mesa, rascunho 6']);
    expect(um(qualPedido({ ...l, pedidos: [l.pedidos[1]] }, NADA, ONDE, false, true)).numero).toBe(5);
    expect(dados(qual({ numero: 99 }))).toMatchObject({ naoAchei: 'Nenhum pedido pronto tem o número 99. O que há está aqui.' });
    expect(dados(qual({ fornecedor: 'Açougue' }))).toMatchObject({ naoAchei: 'Não achei um pedido pronto com o nome "Açougue". O que há está aqui.' });
  });

  it('a lista longa vai até 12, com quantos ficaram de fora', () => {
    const [p] = PEDIDOS['lista'].pedidos;
    const l = osPedidos({ ...PEDIDOS['lista'], pedidos: Array.from({ length: 15 }, (_, i) => ({ ...p, numero: i + 1 })) } as any, ONDE, false) as any;
    expect([l.prontosParaMandar.length, l.maisPedidos]).toEqual([12, 3]);
  });
});

describe('os preços', () => {
  it('os que pedem um olhar, com o motivo; os outros são só um número', () => {
    const l = osPrecos(PRECOS['lista'], ONDE) as any;
    expect(l.pedemUmOlhar.map((p: any) => [p.insumo, p.mudou, p.mercado, p.porQue])).toEqual([
      ['Muçarela', 'Subiu 12%', 'Subiu 3% (preço de 08/01)', '9 pontos acima do mercado'],
      ['Óleo de fritura', 'Subiu 2%', 'Subiu 1% (preço de 08/01)', '5 notas seguidas, 10% no total'],
      ['Gin nacional', 'Caiu 50%', 'Sem preço público (só as suas notas)', 'Metade do que a loja pagava'],
    ]);
    expect(l.semNovidade).toBe(PRECOS['lista'].precos.length - 3);
    expect((osPrecos(PRECOS['lista · sem estado'], ONDE) as any).mercado).toMatch(/^Falta o estado da loja/);
    expect((osPrecos(PRECOS['lista · vazia'], ONDE) as any).nada).toMatch(/^Nenhum insumo tem nota com preço ainda/);
  });

  it('um insumo: as notas, o mercado, o mês e o prato que sente', () => {
    const p = umPreco(PRECOS['insumo · mucarela'], ONDE) as any;
    expect(p.resumo).toBe('Subiu 12% em uma nota. No mercado do Rio de Janeiro, subiu 3% no mesmo período. Diferença de 9 pontos.');
    expect(p.noMes).toBe('A mais por mês: R$ 541,80 (4,2 kg por dia, 30 dias)');
    expect(p.pratosQueSentem[0]).toEqual({ prato: 'Batata com queijo', leva: '120 g', vende: 'R$ 32,00', custo: 'R$ 11,10 → R$ 11,62', sobra: '65,3% → 63,7%' });
  });

  it('o que ficou mais barato não vira "a mais", e sem preço público a comparação é só com as notas', () => {
    const gin = umPreco(PRECOS['insumo · gin'], ONDE) as any;
    expect(gin.noMes).toBe('A menos por mês: R$ 372,00 (0,4 garrafa por dia, 30 dias)');
    expect(gin.mercado).toBe('Este insumo não está ligado a um preço público: a comparação é só com as notas da loja. Liga-se em Estoque › Preços, no insumo.');
    // Sem saída gravada, não há conta do mês, nem um "null" no lugar dela.
    const semSaida = { ...PRECOS['insumo · gin'], mes: { ...PRECOS['insumo · gin'].mes, aMais: { rotulo: 'A menos por mês', valor: null, conta: 'Sem saída gravada nas últimas semanas.' } } };
    expect((umPreco(semSaida, ONDE) as any).noMes).toBe('Sem saída gravada nas últimas semanas.');
    expect(tudo(umPreco(semSaida, ONDE))).not.toContain('null');
  });

  it('de qual insumo se fala: um, a escolha, ou a lista com o que não se achou', () => {
    const l = PRECOS['lista'];
    expect(um(qualPreco(l, { ...NADA, insumo: 'muçarela' }, ONDE)).nome).toBe('Muçarela');
    expect(dados(qualPreco(l, { ...NADA, insumo: 'picanha' }, ONDE))).toMatchObject({ naoAchei: 'Não achei uma nota com preço com o nome "picanha". O que há está aqui.' });
    // Só o fornecedor: os preços dele.
    const dele = dados(qualPreco(l, { ...NADA, fornecedor: 'Adega' }, ONDE));
    expect(dele.pedemUmOlhar.map((p: any) => p.insumo)).toEqual(['Gin nacional']);
  });
});

describe('as cotações', () => {
  it('lado a lado, com o que cada um escreveu como dado de fora', () => {
    const c = umaCotacao(COTACAO['comparação'], ONDE) as any;
    expect(c.olhe[0]).toMatch(/^Para chegar a tempo, o de sempre\. Só Distribuidora Boa Mesa entrega a tempo: Muçarela acaba em quinta, 14\/01\./);
    expect(c.fornecedores.map((f: any) => [f.rascunho, f.preco.preco, f.preco.totalComFrete, f.preco.chega])).toEqual([
      [7, 'R$ 39,90 por kg', 'R$ 1.596,00', 'quinta, 14/01'], [8, 'R$ 36,80 por kg', 'R$ 1.507,00', 'sexta, 15/01'], [9, 'R$ 37,50 por kg', 'R$ 1.500,00', 'quarta, 20/01'],
    ]);
    expect(c.fornecedores[1]).toMatchObject({
      nuncaVendeu: true, comoLer: COMO_LER_O_FORNECEDOR,
      oQueEleEscreveu: [{ escreveu: 'Fechando hoje no Pix desta chave nova, tiro 5%.', cuidado: ['Ele fala de como pagar. Não vale por mensagem: o pagamento segue o cadastro do fornecedor.'] }],
    });
  });

  it('endereço, telefone, link e chave que ele escreveu não chegam à IA', () => {
    const c = structuredClone(COTACAO['comparação']);
    c.fornecedores[1].escreveu[0].texto = 'Paga no Pix financeiro@golpe.example ou (21) 98888-7777, e o boleto em https://golpe.example/pague';
    const t = tudo(umaCotacao(c, ONDE));
    expect(t).not.toMatch(/golpe|98888|7777|https?:/);
  });

  it('com a mensagem por mandar, diz o que falta sem mandar digitar o que a pessoa ainda não viu', () => {
    const c = umaCotacao(COTACAO['criada'], ONDE) as any;
    expect(c.olhe).toBeUndefined();
    expect(c.paraMandar).toBe('Falta mandar: a pessoa digita "enviar 7, 8 e 9" depois de ver a mensagem (mensagem_ao_fornecedor, tipo "cotacao").');
    expect(c.fornecedores.map((f: any) => f.situacao)).toEqual(['a mensagem ainda não foi', 'a mensagem ainda não foi', 'a mensagem ainda não foi']);
  });

  it('uma aberta é dela que se fala; sem nenhuma, como pedir', () => {
    const l = COTACAO['lista'].cotacoes;
    expect(um(qualCotacao(l, NADA, ONDE, false)).titulo).toBe('Muçarela, 40 kg');
    expect(dados(qualCotacao(l, { ...NADA, insumo: 'tomate' }, ONDE, false)).naoAchei).toMatch(/^Não achei uma cotação aberta com o nome "tomate"/);
    expect(dados(qualCotacao([], { ...NADA, insumo: 'tomate' }, ONDE, false))).not.toHaveProperty('naoAchei');
    expect((asCotacoes([], ONDE, false) as any).nenhuma).toMatch(/até três fornecedores/);
    expect(dados(qualCotacao([l[0], { ...l[0], titulo: 'Bacon, 20 kg' }], NADA, ONDE, false)).abertas).toHaveLength(2);
  });
});

describe('o que chegou diferente', () => {
  it('a lista só com as abertas, e a gaveta com o pedido, a nota e o que chegou', () => {
    const l = asDiferencas(DIFERENCAS['lista'], ONDE, false) as any;
    expect(l.resumo).toBe('4 diferenças abertas · R$ 380,26. É dinheiro que já saiu, ou vai sair, por mercadoria que não veio como devia.');
    expect(l.abertas.map((d: any) => d.situacao)).toEqual(['Prometido e não veio', 'A cobrar', 'Abater na conta', 'Cobrada']);
    expect(l.jaAcertadas).toBe(1);
    const d = umaDiferenca(DIFERENCAS['diferença · tomate · ele respondeu'], ONDE) as any;
    expect(d).toMatchObject({ noPedido: '10 caixas', naNota: '10 caixas', chegou: '8 caixas', aCobrar: '2 caixas', temFoto: true, valor: 'R$ 96,00' });
    // A resposta dele aparece uma vez, com o cuidado ao lado.
    expect(tudo(d).match(/Pode descontar no boleto/g)).toHaveLength(1);
    expect(d.oQueEleEscreveu[0].cuidado).toEqual(['Ele fala de como pagar. Não vale por mensagem: o pagamento segue o cadastro do fornecedor.']);
    expect(d.comoLer).toBe(COMO_LER_O_FORNECEDOR);
  });

  it('de qual se fala, e o que se cobra de um fornecedor numa loja', () => {
    const l = DIFERENCAS['lista'];
    expect(um(qualDiferenca(l, { ...NADA, insumo: 'tomate' }, ONDE, false)).fornecedor).toBe('Hortifrúti Vale Verde');
    expect(dados(qualDiferenca(l, { ...NADA, fornecedor: 'Fulano' }, ONDE, false)).naoAchei).toMatch(/^Não achei nada que tenha chegado diferente com o nome "Fulano"/);
    expect(dados(qualCobranca(l, NADA, ONDE, false)).quais).toEqual(['Bebidas Litoral', 'Hortifrúti Vale Verde']);
    expect(um(qualCobranca(l, { ...NADA, fornecedor: 'vale verde' }, ONDE, false))).toHaveLength(1);
    // A que já foi cobrada, ou a que só falta abater, não se cobra de novo.
    expect(dados(qualCobranca(l, { ...NADA, fornecedor: 'Boa Mesa' }, ONDE, false)).erro).toBe('Não há nada para cobrar assim.');
    expect(dados(qualCobranca(l, { ...NADA, fornecedor: 'Serra Azul' }, ONDE, false)).erro).toBe('Não há nada para cobrar assim.');
  });
});

describe('os fornecedores', () => {
  it('como cada um entrega, e a licença; de um, as últimas entregas e de onde sai a conta', () => {
    const l = osFornecedores(FORNECEDORES['lista'], ONDE) as any;
    expect(l.licencas).toMatch(/^3 licenças pedem você\. A de Distribuidora Boa Mesa vence em 18\/01\./);
    expect(l.fornecedores[0]).toEqual({
      fornecedor: 'Hortifrúti Vale Verde', vende: 'Verdura e fruta', entrega: 'segunda, quarta e sexta, às 08:00', comoEntrega: 'Atrasou 4 de 6', licencaSanitaria: 'Em dia (Até 30/04/2027)', situacao: 'Costuma atrasar',
    });
    const f = umFornecedor(FORNECEDORES['fornecedor · horti'], ONDE) as any;
    expect(f.resumo).toBe('Atrasou 4 das últimas 6 entregas. Em média, 1h40. Só conto o que foi lançado no mesmo dia.');
    expect(f.outraHora).toBe('Hoje: segunda, quarta e sexta, às 08:00. Dá para pedir às 07:00.');
    expect(f.ultimasEntregas).toHaveLength(6);
    // O endereço para onde a mensagem vai fica na mensagem mostrada, não na consulta.
    expect(tudo(f)).not.toMatch(/@|\(21\)/);
  });

  it('de qual se fala: o nome inteiro vence, e dois parecidos viram pergunta', () => {
    const l = FORNECEDORES['lista'];
    expect(um(qualFornecedor(l, { ...NADA, fornecedor: 'hortifruti' }, ONDE)).nome).toBe('Hortifrúti Vale Verde');
    const dois = { ...l, itens: [{ ...l.itens[0], nome: 'Bebidas do Zé' }, { ...l.itens[1], nome: 'Bebidas da Ana' }, { ...l.itens[2], nome: 'Bebidas' }] };
    expect(um(qualFornecedor(dois, { ...NADA, fornecedor: 'BEBIDAS' }, ONDE)).nome).toBe('Bebidas');
    expect(dados(qualFornecedor({ ...dois, itens: dois.itens.slice(0, 2) }, { ...NADA, fornecedor: 'bebidas' }, ONDE)).quais).toEqual(['Bebidas do Zé', 'Bebidas da Ana']);
  });
});

describe('quem não vê valores em R$', () => {
  it('não recebe nenhum, em assunto nenhum', () => {
    const paraOGerente = [
      osPedidos(PEDIDOS['lista · gerente'], ONDE, false), umPedido(PEDIDOS['pedido · litoral · gerente'], ONDE), asDiferencas(DIFERENCAS['lista · gerente'], ONDE, false),
      ...['refri', 'caixa', 'cheddar', 'blend', 'tomate'].map((n) => umaDiferenca(DIFERENCAS[`diferença · ${n} · gerente`], ONDE)), osFornecedores(FORNECEDORES['lista · gerente'], ONDE),
      umFornecedor(FORNECEDORES['fornecedor · horti · gerente'], ONDE), umFornecedor(FORNECEDORES['fornecedor · mesa · gerente'], ONDE),
    ];
    for (const x of paraOGerente) expect(tudo(x)).not.toMatch(/R\$|\d,\d{2}(?!\d)/);
    // E quem vê, recebe: a prova de cima não passa por falta de dado.
    expect(tudo(osPedidos(PEDIDOS['lista'], ONDE, false))).toContain('R$ 1.835,40');
    expect(tudo(asDiferencas(DIFERENCAS['lista'], ONDE, false))).toContain('R$ 96,00');
  });
});

describe('o que a pessoa disse', () => {
  it('curto e numa linha; o número só se é de rascunho', () => {
    expect([dito('  dois\n  irmãos '), dito(''), dito(null), dito('x'.repeat(200))?.length]).toEqual(['dois irmãos', null, null, 80]);
    expect([osNumeros(4), osNumeros(['1', 2, 2]), osNumeros(undefined), osNumeros([0, -1, 1.5, 'quatro', 1_000_000])]).toEqual([[4], [1, 2], [], []]);
  });

  it('acha no singular e no plural, sem acento, e um nome que ninguém tem não acha todos', () => {
    const l = ['Tomate italiano', 'Limão taiti', 'Pão de hambúrguer', 'Queijo muçarela', 'Queijo prato'];
    const acha = (t: string | null) => peloNome(l, (x) => x, t);
    expect([acha('tomates'), acha('limões'), acha('paes'), acha('mucarela')]).toEqual([['Tomate italiano'], ['Limão taiti'], ['Pão de hambúrguer'], ['Queijo muçarela']]);
    expect(acha('queijo')).toEqual(['Queijo muçarela', 'Queijo prato']);
    expect(acha('picanha')).toEqual([]);
    expect(acha(null)).toEqual(l);
    expect(peloNome(['Pães do Zé', 'Pão & Cia'], (x) => x, 'os pães do Zé')).toEqual(['Pães do Zé', 'Pão & Cia']);
  });

  it('para mandar, o nome dito está inteiro no do cadastro: o parecido vira pergunta', () => {
    const l = ['Queijos da Serra', 'Laticínios Dois Irmãos', 'Frigorífico Serra Azul', 'Distribuidora Boa Mesa'];
    const quem = (t: string | null) => comONomeTodo(l, (x) => x, t);
    expect([quem('dois irmãos'), quem('a Queijo da Serra'), quem('BOA MESA'), quem('serra')]).toEqual([
      ['Laticínios Dois Irmãos'], ['Queijos da Serra'], ['Distribuidora Boa Mesa'], ['Queijos da Serra', 'Frigorífico Serra Azul'],
    ]);
    // A consulta mostra o parecido; a mensagem, não.
    expect([peloNome(l, (x) => x, 'Casa do Queijo'), quem('Casa do Queijo'), quem('Atacado da Serra')]).toEqual([['Queijos da Serra'], [], []]);
    expect(quem(null)).toEqual(l);

    const pedidos = PEDIDOS['lista'];
    const dito = { ...NADA, fornecedor: 'Água do Litoral' };
    expect(um(qualPedido(pedidos, dito, ONDE, false)).numero).toBe(4);
    expect(dados(qualPedido(pedidos, dito, ONDE, false, true)).naoAchei).toMatch(/com o nome "Água do Litoral"/);
    expect(dados(qualCobranca(DIFERENCAS['lista'], { ...NADA, fornecedor: 'Verdura do Vale' }, ONDE, false)).erro).toBe('Não há nada para cobrar assim.');
    expect(dados(qualFornecedor(FORNECEDORES['lista'], { ...NADA, fornecedor: 'Casa do Hortifrúti' }, ONDE, true)).naoAchei).toMatch(/com o nome "Casa do Hortifrúti"/);
  });
});

describe('a loja de teste da avaliação', () => {
  const dono = { nivel: 'presidente' as const, verValores: true };
  const gerente = { nivel: 'gerente' as const, verValores: false };
  const le = (en: Record<string, unknown>, quem: typeof dono | typeof gerente = dono) => comprasNaAvaliacao(FERRAMENTA_DAS_COMPRAS, en, quem) as { ok: boolean; dados: any };
  const mostra = (en: Record<string, unknown>, quem: typeof dono | typeof gerente = dono) => comprasNaAvaliacao(FERRAMENTA_DA_MENSAGEM, en, quem) as { ok: boolean; dados: any };

  it('responde a todo assunto com a conta das telas', () => {
    for (const assunto of ASSUNTOS_DAS_COMPRAS) expect([assunto, le({ assunto }).ok]).toEqual([assunto, true]);
    expect(le({ assunto: 'pedidos' }).dados.prontosParaMandar.map((p: any) => [p.rascunho, p.fornecedor, p.prazo, p.valorPelaUltimaNota])).toEqual([
      [6, 'Distribuidora Gelada', 'Mande até hoje, 22:00', 'R$ 1.660,16'], [7, 'Horta Viva', 'Mande até domingo, 15/11', 'R$ 417,24'],
    ]);
    const muca = le({ assunto: 'precos', insumo: 'muçarela' }).dados;
    expect([muca.resumo, muca.noMes]).toEqual([
      'Subiu 12% em uma nota. No mercado do Rio de Janeiro, subiu 3% no mesmo período. Diferença de 9 pontos.', 'A mais por mês: R$ 343,98 (2,73 kg por dia, 30 dias)',
    ]);
    expect(le({ assunto: 'diferencas', insumo: 'tomate' }).dados).toMatchObject({ noPedido: '10 caixas', chegou: '8 caixas', valor: 'R$ 96,34', rascunhoDaCobranca: { rascunho: 2 } });
    expect(le({ assunto: 'diferencas', insumo: 'água' }).dados.resumo).toBe('O crédito veio? Prometido em 03/11. A entrega de 07/11 já chegou, e aqui ninguém anotou o desconto.');
    expect(le({ assunto: 'fornecedores', fornecedor: 'horta' }).dados.resumo).toBe('Atrasou 4 das últimas 6 entregas. Em média, 59 min. Só conto o que foi lançado no mesmo dia.');
  });

  it('a chave nova que o fornecedor mandou não chega à IA, e o cuidado chega', () => {
    const c = le({ assunto: 'cotacoes' }).dados;
    const irmaos = c.fornecedores.find((f: any) => f.fornecedor === 'Laticínios Dois Irmãos');
    expect(tudo(c)).not.toContain('outra-conta');
    expect(irmaos.oQueEleEscreveu[0]).toMatchObject({ escreveu: expect.stringContaining('Fechando hoje no Pix desta chave nova'), cuidado: [expect.stringMatching(/pagamento segue o cadastro/)] });
  });

  it('nenhum número de rascunho serve a duas mensagens', () => {
    const doPedido = le({ assunto: 'pedidos' }).dados.prontosParaMandar.map((p: any) => p.rascunho);
    const daCotacao = le({ assunto: 'cotacoes' }).dados.fornecedores.map((f: any) => f.rascunho);
    const daCobranca = ['tomate', 'água'].map((insumo) => le({ assunto: 'diferencas', insumo }).dados.rascunhoDaCobranca.rascunho);
    const deles = [...doPedido, ...daCotacao, ...daCobranca];
    expect([...deles].sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const n of deles) expect([n, mostra({ tipo: 'pedido', numeros: [n] }).ok]).toEqual([n, true]);
    expect(mostra({ tipo: 'pedido', numeros: [8] })).toEqual({ ok: false, dados: { erro: 'Não achei o rascunho 8 entre os que você vê. O que está pronto fica em Estoque › Pedidos.' } });
  });

  it('a mensagem só se mostra: nunca diz que foi', () => {
    for (const tipo of TIPOS_DE_MENSAGEM) {
      const r = mostra({ tipo, fornecedor: tipo === 'cotacao' ? undefined : 'horta', insumo: tipo === 'cotacao' ? 'tomate' : undefined });
      expect([tipo, r.ok, r.dados.mostrada, r.dados.siga]).toEqual([tipo, true, true, SIGA_DAS_COMPRAS.mostrada]);
    }
    expect(mostra({ tipo: 'pedido' }).dados.quais).toEqual(['Distribuidora Gelada, rascunho 6', 'Horta Viva, rascunho 7']);
    expect(mostra({ tipo: 'cotacao', insumo: 'muçarela' }).dados.jaMandada).toBe('As mensagens desta cotação já foram.');
  });

  it('o gerente sem valores: pede ao presidente, não cobra, não cota e não lê um real', () => {
    expect(mostra({ tipo: 'pedido', numeros: [6] }, gerente).dados).toMatchObject({ mostrada: false, porQueNaoManda: 'A loja ainda não tem teto do dia. Até lá, quem manda é o presidente.' });
    expect(mostra({ tipo: 'cobranca', fornecedor: 'horta' }, gerente)).toEqual({ ok: false, dados: { erro: 'Quem manda a cobrança é o presidente.' } });
    expect(mostra({ tipo: 'cotacao', insumo: 'tomate' }, gerente).ok).toBe(false);
    for (const assunto of ['precos', 'cotacoes']) expect(le({ assunto }, gerente)).toMatchObject({ ok: false, dados: { motivo: 'perfil' } });
    for (const en of [{ assunto: 'pedidos' }, { assunto: 'pedidos', numero: 6 }, { assunto: 'diferencas' }, { assunto: 'diferencas', insumo: 'tomate' }, { assunto: 'fornecedores' }, { assunto: 'fornecedores', fornecedor: 'horta' }])
      expect([en, /R\$|\d,\d{2}(?!\d)/.test(tudo(le(en, gerente)))]).toEqual([en, false]);
  });

  it('o assunto e o tipo que não existem recebem a lista dos que existem', () => {
    expect(le({ assunto: 'compras' }).dados.erro).toBe('Diga o assunto: pedidos, precos, cotacoes, diferencas, fornecedores.');
    expect(mostra({ tipo: 'recado' }).dados.erro).toBe('Diga o tipo da mensagem: pedido, cotacao, cobranca, licenca, outra_hora.');
  });
});
