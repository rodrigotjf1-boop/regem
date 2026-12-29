import { aparelhoDoDesenho, casoCom, COMIDA, DO_DESENHO, MOMENTOS, O_NUMERO, passo, PEDIDO, telaEm } from './caso.teste-spec';
import { somarPerdas } from './comida-perdida';
import { FALTA_O_TOTAL, type QualTexto } from './textos-prontos';

/** O texto pronto, com o "R$" como a pessoa copia (o espaço dele é o que não quebra a linha). */
const textoEm = (hoje: string, qual: QualTexto, passos = [PEDIDO, O_NUMERO], caso = {}, mais = {}) => {
  const t = telaEm(hoje, casoCom(passos, { comida: COMIDA.map((c) => c.id), ...caso }), mais).textos.find((x) => x.chave === qual);
  return t && { ...t, texto: t.texto.replace(/\u00a0/g, ' ') };
};

describe('os quatro textos do desenho', () => {
  it('o pedido: só o que alguém anotou, com o que falta entre colchetes e quem está com a tela aberta', () => {
    expect(textoEm('2027-01-27', 'pedido', [])!.texto).toBe(
      [
        'Peço o ressarcimento de um aparelho danificado por uma queda de energia.',
        '',
        'Número da instalação: [está na conta de luz]',
        'Quando: terça, 26/01, por volta das 21:32. A energia voltou às 21:51.',
        'O que aconteceu: não liga mais, e o visor ficou apagado.',
        'Aparelho: freezer da batata, marca e modelo Frigobom FH-520. Ele guarda alimento perecível.',
        'Contato: Marina, gerente, por este telefone.',
        '',
        'Peço o número do protocolo e a data da vistoria.',
      ].join('\n'),
    );
    const semEtiqueta = textoEm('2027-01-27', 'pedido', [], { instalacao: '0012345', guardaComida: false }, { aparelho: aparelhoDoDesenho('batata', { marcaModelo: null }), quem: { colaboradorId: 'ana', nome: 'Ana', categoria: 'presidente' } })!.texto;
    expect(semEtiqueta).toContain('Número da instalação: 0012345\n');
    expect(semEtiqueta).toContain('marca e modelo [estão na etiqueta].\nContato: Ana, por este telefone.');
  });

  it('a comida: cada item com o quilo e o valor, o total do desenho, e nunca no pedido do aparelho', () => {
    const { texto, dica } = textoEm('2027-01-29', 'comida')!;
    expect(texto).toBe(
      [
        'Na mesma queda de energia de terça, 26/01, às 21:32 (protocolo 2027.0127.4418), perdemos a comida que estava no aparelho (freezer da batata):',
        '',
        'Batata congelada: 24 kg, R$ 357,60',
        'Anéis de cebola: 6 kg, R$ 135,00',
        'Isca de frango: 5 kg, R$ 119,80',
        'Total: R$ 612,40',
        '',
        'Mando as fotos com a hora e as notas de compra. Peço o pagamento e a resposta por escrito.',
      ].join('\n'),
    );
    expect([somarPerdas(COMIDA).totalCentavos, DO_DESENHO.diz.comida, dica]).toEqual([61240, 61240, null]);
    expect(textoEm('2027-01-29', 'pedido')!.texto).not.toMatch(/batata congelada|R\$|cebola/i);
  });

  it('a comida de quem não vê valores: sem nenhum número em reais, e a tela diz quem copia com o total', () => {
    const semVer = textoEm('2027-01-29', 'comida', undefined, {}, { veValores: false })!;
    expect(semVer.texto).toContain('Batata congelada: 24 kg\nAnéis de cebola: 6 kg\nIsca de frango: 5 kg\n\nMando as fotos');
    expect([/R\$|Total/.test(semVer.texto), semVer.dica]).toEqual([false, FALTA_O_TOTAL]);
  });

  it('o item sem o custo no estoque sai "valor a confirmar" e fica fora do total; sem nenhum valor, não há total', () => {
    const [a, b, c] = COMIDA;
    const falta = { ...b, valorCentavos: null };
    const umSem = textoEm('2027-01-29', 'comida', undefined, {}, { perdas: { perdas: [a, falta, c], ate: '2027-01-29', mais: false } })!.texto;
    expect(umSem).toContain('Anéis de cebola: 6 kg, valor a confirmar\n');
    expect(umSem).toContain('Total: R$ 477,40, sem contar 1 item com o valor a confirmar');
    const nenhum = textoEm('2027-01-29', 'comida', undefined, {}, { perdas: { perdas: [{ ...falta, quantidade: null }], ate: '2027-01-29', mais: false } })!.texto;
    expect(nenhum).toContain('\nAnéis de cebola: valor a confirmar\n\nMando');
  });

  it('avisar que ninguém veio: a data da vistoria e a da resposta, contada do pedido', () => {
    expect(textoEm('2027-01-29', 'cobrar')!.texto).toBe(
      [
        'O pedido 2027.0127.4418, de quarta, 27/01, é de um aparelho que guarda comida (freezer da batata). O prazo da vistoria era de 1 dia útil, e ninguém veio até quinta, 28/01.',
        '',
        'Vamos consertar o aparelho e guardamos as fotos, o orçamento e as peças. Esperamos a resposta até quinta, 11/02.',
      ].join('\n'),
    );
    // Sem o número, o pedido sai pelo dia.
    expect(textoEm('2027-01-29', 'cobrar', [PEDIDO])!.texto).toMatch(/^O pedido de quarta, 27\/01, é de um aparelho/);
  });

  it('a Ouvidoria: depois do não, sem resposta e sem pagamento, cada uma com o que se pede', () => {
    const vieram = passo('vistoria', '2027-01-28', { como: 'com_papel' });
    expect(textoEm('2027-02-12', 'ouvidoria', [PEDIDO, O_NUMERO, vieram, passo('resposta', '2027-02-12', { como: 'nao' })])!.texto).toBe(
      [
        'Discordo da resposta ao pedido 2027.0127.4418.',
        '',
        'A energia caiu em terça, 26/01, das 21:32 às 21:51, e o aparelho parou na mesma hora. Mando o laudo do técnico, as fotos e o orçamento.',
        '',
        'Peço a cópia do processo e uma nova análise.',
      ].join('\n'),
    );
    expect(textoEm('2027-02-13', 'ouvidoria', [PEDIDO, O_NUMERO, vieram])!.texto).toMatch(/^Ainda não recebi a resposta sobre o pedido 2027\.0127\.4418\. O prazo era até sexta, 12\/02\./);
    expect(textoEm('2027-03-05', 'ouvidoria', [PEDIDO, O_NUMERO, vieram, passo('resposta', '2027-02-12', { como: 'sim' })])!.texto).toBe(
      'A resposta ao pedido 2027.0127.4418 saiu em sexta, 12/02, e o prazo para consertar, trocar ou pagar era até quinta, 04/03.\n\nPeço por escrito o dia em que isso será feito.',
    );
  });
});

describe('qual texto aparece em cada momento', () => {
  it('o pedido até o fim; a comida, quando alguém escolheu; os outros, só na hora deles', () => {
    const deCada = Object.fromEntries(MOMENTOS.map(([m, hoje, passos]) => [m, telaEm(hoje, casoCom(passos, { comida: [COMIDA[0].id] })).textos.map((t) => t.chave)]));
    expect(deCada).toEqual({
      pedir: ['pedido', 'comida'],
      vistoria: ['pedido', 'comida'],
      passou: ['pedido', 'comida', 'cobrar'],
      resposta: ['pedido', 'comida'],
      sem_resposta: ['pedido', 'comida', 'ouvidoria'],
      negou: ['pedido', 'comida', 'ouvidoria'],
      pagar: ['pedido', 'comida'],
      sem_pagamento: ['pedido', 'comida', 'ouvidoria'],
      fim: ['comida'],
    });
    expect(textoEm('2027-01-27', 'comida', [], { comida: [] })).toBeUndefined();
  });

  it('todo botão "Ver o texto" tem o texto dele', () => {
    for (const [momento, hoje, passos] of MOMENTOS) {
      const t = telaEm(hoje, casoCom(passos, { comida: [COMIDA[0].id] }));
      const pedidos = t.fazer.flatMap((f) => (f.botao?.faz.que === 'texto' ? [f.botao.faz.qual] : []));
      expect([momento, pedidos.filter((q) => !t.textos.some((x) => x.chave === q))]).toEqual([momento, []]);
    }
  });
});

