import {
  codigosDasEscolhasDoCanal,
  adicionaisDoCanalPorItem,
  agruparEscolhas,
  escolhasDoCanalQueFaltam,
  escolhasDoTexto,
  etapaSemComoFechar,
  minimoDaEtapa,
  PREFIXO_CONFERIR,
  descricaoTrazEscolhas,
  linhasDasEscolhas,
  rotuloDaEscolha,
  separarEscolhas,
  textoDasEscolhas,
  textoDasEscolhasNoItem,
  vezesPorOpcao,
} from './adicionais';

describe('a etapa que ninguém consegue completar (o "Esgotado" do totem e do cardápio)', () => {
  const etapa = (o: { min?: number | null; obrigatorio?: boolean | null; regra?: string }) => ({ min: 0, obrigatorio: false, regra: 'varias_sem_repeticao', ...o });
  it('o mínimo: "obrigatório" pede ao menos uma, também com o mínimo em branco ou zero', () => {
    expect(minimoDaEtapa(etapa({}))).toBe(0);
    expect(minimoDaEtapa(etapa({ min: null }))).toBe(0);
    expect(minimoDaEtapa(etapa({ obrigatorio: true }))).toBe(1);
    expect(minimoDaEtapa(etapa({ obrigatorio: true, min: null }))).toBe(1);
    expect(minimoDaEtapa(etapa({ obrigatorio: true, min: 4 }))).toBe(4);
    expect(minimoDaEtapa(etapa({ min: 2 }))).toBe(2);
  });
  it('sem repetição precisa de tantas opções quantas pede; com repetição, de uma', () => {
    expect(etapaSemComoFechar(etapa({ min: 4 }), 3)).toEqual({ pede: 4, tem: 3 });
    expect(etapaSemComoFechar(etapa({ min: 4 }), 4)).toBeNull();
    expect(etapaSemComoFechar(etapa({ min: 4, regra: 'varias_com_repeticao' }), 1)).toBeNull();
    expect(etapaSemComoFechar(etapa({ min: 4, regra: 'varias_com_repeticao' }), 0)).toEqual({ pede: 4, tem: 0 });
    expect(etapaSemComoFechar(etapa({ obrigatorio: true, regra: 'uma' }), 0)).toEqual({ pede: 1, tem: 0 });
    // A etapa que se pode pular nunca trava.
    expect(etapaSemComoFechar(etapa({}), 0)).toBeNull();
  });
});

describe('adicionais — repetição e texto das escolhas', () => {
  describe('vezesPorOpcao', () => {
    it('conta a repetição onde a etapa permite e mantém a ordem da primeira escolha', () => {
      const vezes = vezesPorOpcao(['bacon', 'queijo', 'bacon', 'bacon'], () => true);
      expect([...vezes.entries()]).toEqual([
        ['bacon', 3],
        ['queijo', 1],
      ]);
    });

    it('onde a etapa não permite repetir, a opção conta uma vez', () => {
      const vezes = vezesPorOpcao(['bacon', 'bacon', 'queijo', 'queijo'], (id) => id === 'queijo');
      expect(vezes.get('bacon')).toBe(1);
      expect(vezes.get('queijo')).toBe(2);
    });

    it('ignora id vazio e lista ausente', () => {
      expect(vezesPorOpcao(['', null, undefined, 'a'], () => true).size).toBe(1);
      expect(vezesPorOpcao(undefined as any, () => true).size).toBe(0);
    });
  });

  it('rotuloDaEscolha escreve a quantidade só quando repete', () => {
    expect(rotuloDaEscolha('Bacon', 1)).toBe('Bacon');
    expect(rotuloDaEscolha('Bacon', 2)).toBe('2x Bacon');
  });

  it('agruparEscolhas junta a mesma escolha e separa "sem" de "+"', () => {
    expect(
      agruparEscolhas([
        { tipo: 'adicionar', nome: 'Bacon' },
        { tipo: 'remover', nome: 'Cebola' },
        { tipo: 'adicionar', nome: 'Bacon' },
        { tipo: 'escolha', nome: 'Refrigerante' },
      ]),
    ).toEqual([
      { tipo: 'adicionar', nome: 'Bacon', vezes: 2 },
      { tipo: 'remover', nome: 'Cebola', vezes: 1 },
      { tipo: 'adicionar', nome: 'Refrigerante', vezes: 1 },
    ]);
  });

  describe('textoDasEscolhas', () => {
    it('uma escolha de cada: o texto de sempre', () => {
      expect(
        textoDasEscolhas([
          { tipo: 'adicionar', nome: 'Bacon' },
          { tipo: 'remover', nome: 'Cebola' },
        ]),
      ).toBe('+ Bacon · sem Cebola');
    });

    it('repetida: "+ 2x Bacon" em vez de "+ Bacon · + Bacon"', () => {
      expect(
        textoDasEscolhas([
          { tipo: 'adicionar', nome: 'Bacon' },
          { tipo: 'adicionar', nome: 'Bacon' },
        ]),
      ).toBe('+ 2x Bacon');
    });

    it('sem escolha: null', () => {
      expect(textoDasEscolhas([])).toBeNull();
      expect(textoDasEscolhas([], 'Produto Fictício')).toBeNull();
    });

    it('pedido do nosso cardápio (escolhas na descrição): não repete o texto', () => {
      const comps = [
        { tipo: 'adicionar', nome: 'Sem cebola' },
        { tipo: 'adicionar', nome: 'Bacon' },
        { tipo: 'adicionar', nome: 'Bacon' },
      ];
      // O cardápio escreve na ordem da escolha; o banco devolve em qualquer ordem.
      expect(textoDasEscolhas(comps, 'Lanche Fictício · Grande (2x Bacon, Sem cebola)')).toBeNull();
      expect(textoDasEscolhas(comps, 'Lanche Fictício (Sem cebola, 2x Bacon)')).toBeNull();
    });

    it('venda do balcão (descrição é só o nome do produto): escreve o texto', () => {
      const comps = [{ tipo: 'adicionar', nome: 'Bacon' }];
      expect(textoDasEscolhas(comps, 'Lanche Fictício')).toBe('+ Bacon');
      // Produto cujo NOME termina em parênteses não engana a regra.
      expect(textoDasEscolhas(comps, 'Refrigerante Fictício (lata)')).toBe('+ Bacon');
    });
  });

  describe('descricaoTrazEscolhas', () => {
    const bacon2 = [
      { tipo: 'adicionar', nome: 'Bacon' },
      { tipo: 'adicionar', nome: 'Bacon' },
    ];

    it('só vale com a lista exata', () => {
      expect(descricaoTrazEscolhas('Lanche Fictício (2x Bacon)', bacon2)).toBe(true);
      // uma fatia a menos na descrição
      expect(descricaoTrazEscolhas('Lanche Fictício (Bacon)', bacon2)).toBe(false);
      // escolha a mais na descrição
      expect(descricaoTrazEscolhas('Lanche Fictício (2x Bacon, Queijo)', bacon2)).toBe(false);
      // parte do nome do produto não conta
      expect(descricaoTrazEscolhas('Lanche com 2x Bacon)', bacon2)).toBe(false);
    });

    it('sem escolha gravada, a descrição nunca "traz"', () => {
      expect(descricaoTrazEscolhas('Lanche Fictício (2x Bacon)', [])).toBe(false);
      expect(descricaoTrazEscolhas(null, bacon2)).toBe(false);
    });

    it('nome de opção com vírgula continua comparável', () => {
      const comps = [{ tipo: 'adicionar', nome: 'Alface, tomate' }, { tipo: 'adicionar', nome: 'Bacon' }];
      expect(descricaoTrazEscolhas('Lanche Fictício (Bacon, Alface, tomate)', comps)).toBe(true);
    });
  });

  // A via que destaca os adicionais (produção e delivery): a lista sai da descrição e vira linha própria.
  describe('separarEscolhas', () => {
    const comps = [
      { tipo: 'adicionar', nome: 'Bacon' },
      { tipo: 'adicionar', nome: 'Bacon' },
      { tipo: 'remover', nome: 'Cebola' },
    ];

    it('pedido do nosso cardápio: tira a lista do fim da descrição e devolve as escolhas à parte', () => {
      expect(separarEscolhas('Lanche Fictício (2x Bacon, Cebola)', comps)).toEqual({
        descricao: 'Lanche Fictício',
        escolhas: '+ 2x Bacon · sem Cebola',
      });
    });

    it('descrição sem a lista (balcão, canal): fica inteira, e as escolhas vêm à parte', () => {
      expect(separarEscolhas('Lanche Fictício', comps)).toEqual({ descricao: 'Lanche Fictício', escolhas: '+ 2x Bacon · sem Cebola' });
      // Lista diferente da gravada (uma fatia a menos): não mexe na descrição.
      expect(separarEscolhas('Lanche Fictício (Bacon, Cebola)', comps).descricao).toBe('Lanche Fictício (Bacon, Cebola)');
    });

    it('sem escolha: a descrição como veio e nada à parte', () => {
      expect(separarEscolhas('Refrigerante Fictício (lata)', [])).toEqual({ descricao: 'Refrigerante Fictício (lata)', escolhas: null });
      expect(separarEscolhas(null, [])).toEqual({ descricao: '', escolhas: null });
    });
  });

  // Pedido do dono (28/10/2026): no combo, a batata e a bebida cada uma na sua linha da via — numa linha só, a bebida
  // passava batida.
  describe('linhasDasEscolhas (via impressa)', () => {
    it('uma escolha por linha: o texto do nosso cardápio e o dos canais', () => {
      const nosso = textoDasEscolhas([{ nome: 'Batata média' }, { nome: 'Coca-Cola lata' }, { nome: 'Cebola', tipo: 'remover' }]);
      expect(linhasDasEscolhas(nosso)).toEqual(['+ Batata média', '+ Coca-Cola lata', 'sem Cebola']);
      // Os canais escrevem sem o sinal ("2x Coca-Cola · Batata grande"): ganha o "+".
      expect(linhasDasEscolhas('Batata grande · 2x Coca-Cola · Sem gelo')).toEqual(['+ Batata grande', '+ 2x Coca-Cola', 'Sem gelo']);
      expect(linhasDasEscolhas(null)).toEqual([]);
      expect(linhasDasEscolhas('')).toEqual([]);
    });

    // Pedido do dono (02/01/2027): "2x X-Salada" com "+ blend 150gr" não dizia se era um em cada lanche ou um só.
    it('o item com mais de uma unidade diz quantos são ao todo e quantos vão em cada uma', () => {
      expect(linhasDasEscolhas('+ blend 150gr · sem Cebola', 2)).toEqual(['+ 2x blend 150gr (1 em cada)', 'sem Cebola (nos 2)']);
      expect(linhasDasEscolhas('2x Bacon · - Picles', '3')).toEqual(['+ 6x Bacon (2 em cada)', '- Picles (nos 3)']);
      expect(textoDasEscolhasNoItem('+ 2x Bacon · sem Cebola', 2)).toBe('+ 4x Bacon (2 em cada) · sem Cebola (nos 2)');
    });
    it('um só, por peso, sem quantidade ou o aviso de conferir: fica como está', () => {
      for (const q of [1, 0.5, 1.5, 0, null, undefined, 'x']) expect(linhasDasEscolhas('+ 2x Bacon · sem Cebola', q)).toEqual(['+ 2x Bacon', 'sem Cebola']);
      expect(linhasDasEscolhas(`${PREFIXO_CONFERIR}Queijo A ou Molho B`, 2)).toEqual([`+ ${PREFIXO_CONFERIR}Queijo A ou Molho B`]);
    });
  });

  // IMP-R1-13: o texto do canal completa a via do caixa com o adicional sem vínculo, sem repetir o que já é escolha gravada.
  describe('escolhasDoCanalQueFaltam', () => {
    it('devolve só o que falta, no formato do canal; nada a completar → null', () => {
      expect(escolhasDoCanalQueFaltam('Bacon · Queijo extra', [{ tipo: 'adicionar', nome: 'Bacon' }])).toBe('Queijo extra');
      expect(escolhasDoCanalQueFaltam('2x Cebola · Queijo extra', [])).toBe('2x Cebola · Queijo extra');
      expect(escolhasDoCanalQueFaltam('Pão Australiano', [{ tipo: 'adicionar', nome: 'pao australiano' }])).toBeNull();
      expect(escolhasDoCanalQueFaltam(null, [])).toBeNull();
      expect(escolhasDoCanalQueFaltam('', [{ tipo: 'adicionar', nome: 'Bacon' }])).toBeNull();
    });

    // IMP-R2-06 / IMP-R1-13 (rodada 3, 30/11/2026): o combo do iFood com dois "Bacon" (um com código PDV, gravado; o outro sem) —
    // a via do aceite imprimia duas linhas e a via refeita da venda, uma: o "Bacon" gravado escondia os dois do canal. Agora conta
    // as ocorrências e as quantidades: cada escolha gravada (uma linha por vez) cobre uma vez do canal.
    it('IMP-R2-06: confronta ocorrências e quantidades — o 2º "Bacon" do combo (sem código) não some', () => {
      const bacon = { tipo: 'adicionar', nome: 'Bacon' };
      expect(escolhasDoCanalQueFaltam('Bacon · Bacon', [bacon])).toBe('Bacon');
      expect(escolhasDoCanalQueFaltam('Bacon · Bacon', [bacon, bacon])).toBeNull();
      expect(escolhasDoCanalQueFaltam('2x Bacon', [bacon, bacon])).toBeNull(); // "2x" gravado como duas linhas (linhasPorVez)
      expect(escolhasDoCanalQueFaltam('2x Bacon', [bacon])).toBe('Bacon'); // uma vez ficou sem vínculo
      expect(escolhasDoCanalQueFaltam('3x Bacon · Queijo', [bacon])).toBe('2x Bacon · Queijo');
      expect(escolhasDoCanalQueFaltam('Bacon · 2x Cebola', [])).toBe('Bacon · 2x Cebola'); // nada gravado: como o canal escreveu
    });

    // IMP-R2-06 + IMP-R1-13 (rodada 4, 30/11/2026): as opções "Sem cebola" (sem código) e "Cebola" (com código, gravada) — o "sem"
    // saía antes de comparar e o "Sem cebola" consumia a "Cebola" gravada: a via refeita saía "+ 2x Cebola". O sentido entra na chave.
    it('IMP-R4 (R2-06/R1-13): "Sem cebola" não cobre a "Cebola" gravada — nas duas ordens; e o tirar gravado cobre o "sem" do canal', () => {
      const cebola = { tipo: 'adicionar', nome: 'Cebola' };
      expect(escolhasDoCanalQueFaltam('Sem cebola · Cebola', [cebola])).toBe('Sem cebola');
      expect(escolhasDoCanalQueFaltam('Cebola · Sem cebola', [cebola])).toBe('Sem cebola');
      expect(escolhasDoCanalQueFaltam('Sem cebola · Cebola', [{ tipo: 'remover', nome: 'Cebola' }])).toBe('Cebola');
      // A opção do catálogo chamada "Sem cebola" (gravada como escolha) cobre o "Sem cebola" do canal, não a "Cebola".
      expect(escolhasDoCanalQueFaltam('Sem cebola · Cebola', [{ tipo: 'adicionar', nome: 'Sem cebola' }])).toBe('Cebola');
      expect(escolhasDoCanalQueFaltam('- Cebola · Cebola', [cebola, { tipo: 'remover', nome: 'cebola' }])).toBeNull();
      // "Semente" não é "sem".
      expect(escolhasDoCanalQueFaltam('Semente de gergelim', [{ tipo: 'adicionar', nome: 'Semente de gergelim' }])).toBeNull();
    });

    it('IMP-R4 (R2-06/R1-13): o que falta vira escolha com o sentido — "Sem cebola" é tirar, nunca "+ Sem cebola"', () => {
      expect(escolhasDoTexto('Sem cebola · Queijo extra · 2x Bacon · - Tomate')).toEqual([
        { tipo: 'remover', nome: 'cebola' },
        { tipo: 'adicionar', nome: 'Queijo extra' },
        { tipo: 'adicionar', nome: '2x Bacon' },
        { tipo: 'remover', nome: 'Tomate' },
      ]);
      expect(escolhasDoTexto(null)).toEqual([]);
      // Juntas às gravadas, a via sai com um de cada (antes: "+ 2x Cebola").
      const gravadas = [{ tipo: 'adicionar', nome: 'Cebola' }];
      for (const canal of ['Sem cebola · Cebola', 'Cebola · Sem cebola']) {
        const todas = [...gravadas, ...escolhasDoTexto(escolhasDoCanalQueFaltam(canal, gravadas))];
        expect(textoDasEscolhas(todas)).toBe('+ Cebola · sem cebola');
      }
    });
  });

  // ERR-2018 (26/12/2026): na via do entregador a bebida do combo saía duas vezes — com o nome do Regem ("Coca Cola - Lata") e com o
  // do app ("Coca cola"). O elo entre os dois é o código PDV, o mesmo que ligou a escolha no aceite.
  describe('escolhasDoCanalQueFaltam com o código PDV do canal (ERR-2018)', () => {
    const batata = { tipo: 'adicionar', nome: 'Batata Frita - Media', codigo: '5' };
    const coca = { tipo: 'adicionar', nome: 'Coca Cola - Lata', codigo: '10' };
    const pedido = (...complementosItens: any[]) => codigosDasEscolhasDoCanal([{ descricao: 'Trio', complementosItens }]);
    const doTrio = pedido({ nome: 'Média', codigo: '5' }, { nome: 'Coca cola', codigo: '10', quantidade: 2 });

    it('nomes diferentes, mesmo código: nada a completar', () => {
      expect(escolhasDoCanalQueFaltam('Média · Coca cola', [batata, coca], doTrio)).toBeNull();
      expect(escolhasDoCanalQueFaltam('Média · 2x Coca cola', [batata, coca, coca], doTrio)).toBeNull();
      expect(escolhasDoCanalQueFaltam('2x Coca cola', [coca], doTrio)).toBe('Coca cola'); // uma das duas não ligou: ela sai
      // Sem os códigos (o pedido antigo), a comparação é só pelo nome, como antes.
      expect(escolhasDoCanalQueFaltam('Média · Coca cola', [batata, coca])).toBe('Média · Coca cola');
    });

    it('a escolha que não ligou a nada continua saindo na via: sem código, ou com um código que o Regem não tem', () => {
      const canal = pedido({ nome: 'Coca cola', codigo: '10' }, { nome: 'Molho verde' }, { nome: 'Queijo extra', codigo: '99' });
      expect(escolhasDoCanalQueFaltam('Coca cola · Molho verde · Queijo extra', [coca], canal)).toBe('Molho verde · Queijo extra');
      // Dois "Bacon", só um ligado: o outro sai uma vez.
      const bacon = pedido({ nome: 'Bacon', codigo: '7' }, { nome: 'Bacon' });
      expect(escolhasDoCanalQueFaltam('Bacon · Bacon', [{ tipo: 'adicionar', nome: 'Bacon fatiado', codigo: '7' }], bacon)).toBe('Bacon');
    });

    it('a opção com personalização: a opção já gravada não repete, e a de dentro sai se não foi gravada', () => {
      const canal = pedido({ nome: 'Hambúrguer', codigo: '20' }, { nome: 'Bem passado', dentroDe: 'Hambúrguer' });
      const gravada = { tipo: 'adicionar', nome: 'Blend 150g', codigo: '20' };
      expect(escolhasDoCanalQueFaltam('Hambúrguer (Bem passado)', [gravada], canal)).toBe('Bem passado (Hambúrguer)');
    });
  });

  // IMP-R2-05 e IMP-R2-06 (conferência da rodada 2, 30/11/2026): dois itens de mesmo nome e MESMA quantidade — a edição da
  // observação de um deles trocava os adicionais (o outro tomava a 1ª linha do canal). Agora nunca troca: ou o mesmo par, ou
  // "conferir no pedido" nos dois.
  describe('adicionaisDoCanalPorItem', () => {
    const canal = [
      { descricao: 'Sanduiche', quantidade: 1, complementos: 'Queijo A' },
      { descricao: 'Sanduiche', quantidade: 1, complementos: 'Molho B' },
    ];
    const item = (observacao: string | null = null, quantidade = 1) => ({ descricao: 'Sanduiche', quantidade, observacao });
    const conferir = `${PREFIXO_CONFERIR}Queijo A ou Molho B`;

    it('itens iguais: cada um leva a sua linha, na ordem (no papel dá o mesmo)', () => {
      expect(adicionaisDoCanalPorItem([item(), item()], canal)).toEqual(['Queijo A', 'Molho B']);
    });

    it('a observação editada num dos dois: nunca o adicional do outro — os dois mandam conferir', () => {
      expect(adicionaisDoCanalPorItem([item('sem cebola'), item()], canal)).toEqual([conferir, conferir]);
      expect(adicionaisDoCanalPorItem([item(), item('sem cebola')], canal)).toEqual([conferir, conferir]);
    });

    it('o mesmo adicional nas duas linhas: cada item leva o seu, com ou sem a observação editada', () => {
      const igual = canal.map((c) => ({ ...c, complementos: 'Bacon' }));
      expect(adicionaisDoCanalPorItem([item('sem cebola'), item()], igual)).toEqual(['Bacon', 'Bacon']);
    });

    it('a observação do CANAL separa os itens (lidos em outra ordem): casa pela observação', () => {
      const comObs = [
        { ...canal[0], observacao: 'para o Joao' },
        { ...canal[1], observacao: 'para a Ana' },
      ];
      expect(adicionaisDoCanalPorItem([item('para a Ana'), item('para o Joao')], comObs)).toEqual(['Molho B', 'Queijo A']);
    });

    it('quantidades diferentes separam os itens mesmo com a observação editada (o caso da rodada 2)', () => {
      const qtd = [
        { descricao: 'Sanduiche', quantidade: 1, complementos: 'Queijo A', observacao: 'Embalar A' },
        { descricao: 'Sanduiche', quantidade: 2, complementos: 'Molho B', observacao: 'Embalar B' },
      ];
      expect(adicionaisDoCanalPorItem([item('Embalar A separado', 1), item('Embalar B', 2)], qtd)).toEqual(['Queijo A', 'Molho B']);
    });

    // IMP-R2-05 (rodada 3, 30/11/2026): mesma descrição, quantidade e observação, gravados juntos (o `created_at` empatado, a ordem
    // é a do id) — o de R$ 20 com Queijo A e o de R$ 29 com Molho B; com os ids em ordem contrária, a via trocava os adicionais.
    it('IMP-R2-05: o PREÇO da linha separa os itens — em qualquer ordem de leitura, cada um leva o seu adicional', () => {
      const comPreco = [
        { descricao: 'Sanduiche', quantidade: 1, precoUnitario: 20, complementos: 'Queijo A' },
        { descricao: 'Sanduiche', quantidade: 1, precoUnitario: 29, complementos: 'Molho B' },
      ];
      const de = (preco: unknown, observacao: string | null = null) => ({ descricao: 'Sanduiche', quantidade: 1, observacao, precoUnitario: preco });
      expect(adicionaisDoCanalPorItem([de('20'), de('29')], comPreco)).toEqual(['Queijo A', 'Molho B']);
      expect(adicionaisDoCanalPorItem([de('29'), de('20')], comPreco)).toEqual(['Molho B', 'Queijo A']); // ids ao contrário
      // A observação editada não muda nada (o preço ainda separa); o unitário com 6 casas casa pelos centavos.
      expect(adicionaisDoCanalPorItem([de('29.000000', 'sem cebola'), de(20)], comPreco)).toEqual(['Molho B', 'Queijo A']);
      // O canal sem preço (pedido antigo) e itens de preços diferentes: não são "iguais" — manda conferir, nunca troca.
      const semPreco = comPreco.map(({ precoUnitario: _p, ...c }) => c);
      expect(adicionaisDoCanalPorItem([de('29'), de('20')], semPreco)).toEqual([conferir, conferir]);
      // Iguais em tudo (mesmo preço): na ordem, como antes — no papel dá o mesmo.
      const mesmoPreco = comPreco.map((c) => ({ ...c, precoUnitario: 20 }));
      expect(adicionaisDoCanalPorItem([de('20'), de('20')], mesmoPreco)).toEqual(['Queijo A', 'Molho B']);
    });

    it('um item só e duas linhas diferentes (tiraram um da venda): manda conferir, com os dois textos', () => {
      expect(adicionaisDoCanalPorItem([item()], canal)).toEqual([conferir]);
      // O texto de conferir não tem o separador " · " (viraria duas linhas e o "faltam" o cortaria).
      const varias = [
        { descricao: 'X', quantidade: 1, complementos: 'Queijo · Bacon' },
        { descricao: 'X', quantidade: 1, complementos: null },
      ];
      expect(adicionaisDoCanalPorItem([{ descricao: 'X', quantidade: 1, observacao: 'nova' }, { descricao: 'X', quantidade: 1 }], varias)).toEqual([
        `${PREFIXO_CONFERIR}Queijo, Bacon ou nenhum`,
        `${PREFIXO_CONFERIR}Queijo, Bacon ou nenhum`,
      ]);
      expect(escolhasDoCanalQueFaltam(`${PREFIXO_CONFERIR}Queijo, Bacon ou nenhum`, [{ tipo: 'adicionar', nome: 'Queijo' }])).toBe(
        `${PREFIXO_CONFERIR}Queijo, Bacon ou nenhum`,
      );
    });
  });
});
