import { ASTERISCO } from '../../common/avisos-do-prato';
import { desenharFolha, paraAFonte, quebrarLinhas, repartir, type CabecalhoDaFolha, type MedidaDaPeca } from './pdf-da-folha';
import type { Folha, ItemDaFolha } from './folha';
import { paginasDoPdf } from './paginas-do-pdf.teste-spec';

// O PDF do cardápio de papel (PA-3, PA-4, PA-6 e PA-8): o que está escrito em cada página, e a divisão em colunas que nunca
// separa o nome do preço, nem o título do primeiro item.

const item = (nome: string, centavos: number | null, mais: Partial<ItemDaFolha> = {}): ItemDaFolha => ({
  id: nome,
  nome,
  descricao: null,
  centavos,
  aPartirDe: false,
  variacoes: [],
  grupos: [],
  alergenos: null,
  ...mais,
});
const folha = (secoes: Array<Partial<Folha['secoes'][number]> & { nome: string; itens: ItemDaFolha[] }>): Folha => ({
  secoes: secoes.map((s) => ({ id: s.nome, horario: null, grupos: [], ...s })),
  precos: [],
  produtos: secoes.reduce((n, s) => n + s.itens.length, 0),
});
const cab: CabecalhoDaFolha = { loja: 'Lanchonete Exemplo', titulo: 'Cardápio', logo: null, data: '24/12/2026', cautela: null, taxaServico: false };

describe('paraAFonte', () => {
  it('guarda o que a letra do PDF escreve; a letra que ela não tem perde o acento, e o resto sai', () => {
    expect(paraAFonte('Pão de queijo — R$ 4,50 · “da casa”')).toBe('Pão de queijo — R$ 4,50 · “da casa”');
    expect(paraAFonte('Kiełbasa ő Ždár')).toBe('Kiebasa o Ždár');
    expect(paraAFonte('寿司 Temaki ☕')).toBe('Temaki');
  });
});

describe('quebrarLinhas', () => {
  const medir = (t: string) => t.length;
  it('quebra na palavra e parte só a que não cabe sozinha', () => {
    expect(quebrarLinhas('pão carne queijo', 9, medir)).toEqual(['pão carne', 'queijo']);
    expect(quebrarLinhas('supercalifragilístico ok', 8, medir)).toEqual(['supercal', 'ifragilí', 'stico ok']);
    expect(quebrarLinhas('', 8, medir)).toEqual([]);
  });
});

describe('repartir', () => {
  const peca = (altura: number, presa = false, antes = 2): MedidaDaPeca => ({ altura, antes, presa });
  /** Nenhuma peça passa do pé, sobrepõe a de cima ou sai da ordem; as presas ficam na mesma coluna. */
  const conferir = (pecas: MedidaDaPeca[], colunas: number, altura: number) => {
    const { paginas, lugares } = repartir(pecas, colunas, () => altura);
    expect(lugares).toHaveLength(pecas.length);
    for (let i = 0; i < pecas.length; i++) {
      const l = lugares[i];
      expect(l.coluna).toBeLessThan(colunas);
      expect(l.pagina).toBeLessThan(paginas);
      if (pecas[i].altura <= altura) expect(l.y + pecas[i].altura).toBeLessThanOrEqual(altura + 1e-6);
      if (!i) continue;
      const a = lugares[i - 1];
      const depois = l.pagina > a.pagina || (l.pagina === a.pagina && (l.coluna > a.coluna || (l.coluna === a.coluna && l.y >= a.y + pecas[i - 1].altura + pecas[i].antes - 1e-6)));
      expect(depois).toBe(true);
      if (l.pagina !== a.pagina || l.coluna !== a.coluna) expect(l.y).toBe(0);
    }
    return { paginas, lugares };
  };

  it('a peça presa nunca se separa da próxima: o título desce junto com o primeiro item', () => {
    // O título (presa) caberia sozinho no fim da coluna; com o item não cabe, então os dois descem.
    const pecas = [peca(40), peca(40), peca(10, true), peca(30)];
    const { lugares } = conferir(pecas, 1, 100);
    expect(lugares[2]).toEqual({ pagina: 1, coluna: 0, y: 0 });
    expect(lugares[3].pagina).toBe(1);
  });

  it('na última página as colunas ficam parecidas; na de uma coluna só, tudo segue', () => {
    const pecas = Array.from({ length: 10 }, () => peca(10));
    const { paginas, lugares } = conferir(pecas, 2, 500);
    expect(paginas).toBe(1);
    expect(lugares.filter((l) => l.coluna === 0)).toHaveLength(5);
    expect(conferir(pecas, 1, 60).paginas).toBe(2);
  });

  it('o equilíbrio não solta o título do item, mesmo com um item bem maior que os outros', () => {
    const pecas = [peca(10, true), peca(80), peca(10, true), peca(12), peca(10, true), peca(12)];
    const { lugares } = conferir(pecas, 2, 400);
    for (const i of [0, 2, 4]) expect([lugares[i].pagina, lugares[i].coluna]).toEqual([lugares[i + 1].pagina, lugares[i + 1].coluna]);
  });

  it('o item maior que a página se parte, em vez de passar por cima do pé', () => {
    const pecas = [peca(60, true), peca(60, true), peca(60)];
    const { paginas } = conferir(pecas, 1, 100);
    expect(paginas).toBe(3);
  });

  it('sem nada para escrever há uma página', () => {
    expect(repartir([], 2, () => 100)).toEqual({ paginas: 1, lugares: [] });
  });

  it('vale para muitos cardápios diferentes', () => {
    // Tamanhos variados e fixos (sem sorteio): a mesma prova em toda rodada.
    for (let caso = 1; caso <= 60; caso++) {
      const pecas = Array.from({ length: 5 + ((caso * 7) % 40) }, (_, i) => peca(6 + ((caso * 13 + i * 29) % 47), (caso + i) % 3 === 0, (caso + i) % 5));
      if (pecas.length) pecas[pecas.length - 1].presa = false;
      conferir(pecas, 1 + (caso % 2), 150 + ((caso * 31) % 200));
    }
  });
});

describe('desenharFolha', () => {
  it('escreve a loja, o título, os itens, os preços e, no pé, a data', async () => {
    const pdf = await desenharFolha(
      folha([
        {
          nome: 'Lanches',
          horario: 'segunda a sexta, das 11:00 às 15:00',
          grupos: [{ nome: 'Adicionais', opcoes: [{ nome: 'Bacon', centavos: 500 }] }],
          itens: [
            item('X-Burger', 2000, { descricao: 'Pão, carne e queijo', alergenos: 'Contém trigo (glúten) e leite.' }),
            item('Açaí', null, { variacoes: [{ nome: '300 ml', centavos: 1500 }, { nome: '500 ml', centavos: 123450 }] }),
            item('Monte o seu', 1200, { aPartirDe: true }),
          ],
        },
      ]),
      { ...cab, cautela: 'Produto sem a linha dos alérgenos: pergunte à equipe.', taxaServico: true },
      'normal',
    );
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const [pagina, ...outras] = paginasDoPdf(pdf);
    expect(outras).toHaveLength(0);
    for (const t of [
      'Lanchonete Exemplo',
      'Cardápio',
      'LANCHES',
      'Horário: segunda a sexta, das 11:00 às 15:00',
      'Adicionais: Bacon + R$ 5,00',
      'X-Burger',
      'R$ 20,00',
      'Pão, carne e queijo',
      'Contém trigo (glúten) e leite.',
      '300 ml',
      'R$ 15,00',
      'R$ 1.234,50',
      'a partir de R$ 12,00',
      'Produto sem a linha dos alérgenos: pergunte à equipe.',
      'A taxa de serviço de 10% é opcional.',
      'Preços de 24/12/2026 · Lanchonete Exemplo · página 1 de 1',
    ]) {
      expect(pagina).toContain(t);
    }
  });

  it('cardápio grande vira várias páginas, todas com a data no pé e nenhum item perdido', async () => {
    const itens = Array.from({ length: 140 }, (_, i) => item(`Produto número ${i + 1}`, 1000 + i, { descricao: 'Descrição de duas linhas para ocupar espaço na folha, como no cardápio de verdade' }));
    const grande = folha([{ nome: 'Tudo', itens }]);
    const paginas = paginasDoPdf(await desenharFolha(grande, cab, 'normal'));
    expect(paginas.length).toBeGreaterThan(1);
    paginas.forEach((p, i) => expect(p).toContain(`Preços de 24/12/2026 · Lanchonete Exemplo · página ${i + 1} de ${paginas.length}`));
    const linhas = new Set(paginas.join('\n').split('\n'));
    expect(itens.filter((i) => !linhas.has(i.nome))).toEqual([]);
    // A letra grande gasta mais papel com o mesmo cardápio.
    expect(paginasDoPdf(await desenharFolha(grande, cab, 'grande')).length).toBeGreaterThan(paginas.length);
  }, 30_000);

  it('a frase do asterisco sai inteira no pé de toda página, na letra normal e na grande', async () => {
    const itens = Array.from({ length: 90 }, (_, i) => item(i ? `Produto ${i + 1}` : 'Hambúrguer ao ponto *', 1000 + i));
    for (const letra of ['normal', 'grande'] as const) {
      const paginas = paginasDoPdf(await desenharFolha(folha([{ nome: 'Tudo', itens }]), { ...cab, asterisco: `* ${ASTERISCO}` }, letra));
      expect(paginas.length).toBeGreaterThan(letra === 'normal' ? 0 : 1);
      expect(paginas[0]).toContain('Hambúrguer ao ponto *');
      for (const p of paginas) expect(p.replace(/\n/g, ' ')).toContain(`* ${ASTERISCO}`);
    }
  }, 30_000);

  it('nome que a letra não escreve e logotipo que o PDF não lê não impedem a folha', async () => {
    const pdf = await desenharFolha(folha([{ nome: '寿司', itens: [item('寿司', 900)] }]), { ...cab, loja: '寿司', logo: Buffer.from('isto não é imagem') }, 'grande');
    const [pagina] = paginasDoPdf(pdf);
    expect(pagina).toContain('CARDÁPIO');
    expect(pagina).toContain('Item');
    expect(pagina).toContain('R$ 9,00');
  });
});
