import { avaliar, contestarAte, type Linha, type Recebivel } from './conciliacao.regras';
import { CASOS, CONTEXTO, semOIfood } from './conciliacao.teste-spec';
import { deOndeVem, diaEscrito, faixaDaGaveta, fraseCurta, perguntaPronta, periodo, prazoEmTexto, provaPronta, reais, rotuloDaParte, taxaEmTexto, textoDaBusca } from './conciliacao.textos';

// As frases do protótipo, montadas da linha avaliada: nenhuma refaz conta e nenhuma diz um número que ninguém informou.

const linha = (id: string, x: Partial<Recebivel> = {}): Linha => avaliar({ ...CASOS.find((c) => c.id === id)!.r, ...x }, [], CONTEXTO);
const golpe = () => linha('med1187', { extra: { pedido: '1187', pagoEm: '2026-12-02', entregueEm: '2026-12-02', devolvidoEm: '2026-12-19', contestarAte: contestarAte('2026-12-19') } });
const QUEM = { empresa: 'Empresa Exemplo', loja: 'Loja Centro', cnpj: '12345678000199' };

it('datas, valores e taxas por extenso', () => {
  expect([periodo('2026-12-07', '2026-12-13'), periodo('2026-11-30', '2026-12-06'), periodo('2026-12-16', '2026-12-16')]).toEqual(['07 a 13/12', '30/11 a 06/12', '16/12']);
  expect(diaEscrito('2026-12-16')).toBe('quarta, 16/12');
  expect([reais(-12_000), reais(123_456), taxaEmTexto(249), taxaEmTexto(360), prazoEmTexto(0), prazoEmTexto(1), prazoEmTexto(30)]).toEqual(['−R$ 120,00', 'R$ 1.234,56', '2,49%', '3,6%', 'na hora', 'em 1 dia', 'em 30 dias']);
});

it('"O que pede você": uma frase por linha, como no protótipo', () => {
  expect(fraseCurta(linha('if16'))).toBe('−R$ 120,00 no repasse; falta entender R$ 35,00.');
  expect(fraseCurta(linha('if09ln'))).toBe('R$ 2.356,96 retido pelo iFood. Você reconhece o contrato?');
  expect(fraseCurta(golpe())).toBe('R$ 86,50 devolvido por suspeita de golpe. Contestar até 09/03/2027.');
  expect(fraseCurta(linha('n99ln09'))).toBe('R$ 1.206,89, previsto para quarta, 09/12, não caiu.');
  expect(fraseCurta(linha('maqcr'))).toBe('R$ 55,20 a mais na taxa (2,79% × 2,49%).');
  expect(fraseCurta(linha('vale'))).toBe('Caiu 4 dias depois do combinado.');
  expect(fraseCurta(linha('semvenda'))).toBe('R$ 250,00 em 21/12, sem venda.');
  for (const id of ['n99a', 'if23', 'n99ln02', 'dep']) expect(fraseCurta(linha(id))).toBe('');
});

it('a 99 também retém: a frase, a faixa, o texto e o rótulo do mês dizem o nome dela', () => {
  const da99 = linha('if09ln', { canal: '99' });
  expect(fraseCurta(da99)).toBe('R$ 2.356,96 retido pela 99. Você reconhece o contrato?');
  expect(faixaDaGaveta(da99, null)).toMatchObject({ titulo: 'A 99 reteve este repasse', texto: expect.stringContaining('fale com a 99 e com o seu banco') });
  expect(perguntaPronta(da99, QUEM)!.para).toBe('99');
  expect([rotuloDaParte('retido', [linha('if09ln')]), rotuloDaParte('retido', [da99, linha('n99a')])]).toEqual(['Retido pelo iFood', 'Retido pela 99']);
  expect([rotuloDaParte('retido', [linha('if09ln'), da99]), rotuloDaParte('golpe', [da99])]).toEqual(['Retido por quem paga', 'Devolvido por golpe']);
});

it('a faixa da gaveta existe para as dez situações, sem número que ninguém informou', () => {
  for (const c of CASOS) {
    const f = faixaDaGaveta(c.id === 'med1187' ? golpe() : linha(c.id), '2026-12-22');
    expect(f.titulo.length).toBeGreaterThan(3);
    expect(f.texto).not.toMatch(/undefined|null|NaN/);
  }
  const semPorta = avaliar(semOIfood(CASOS[0].r), [], CONTEXTO);
  expect(faixaDaGaveta(semPorta, '2026-12-22')).toMatchObject({ titulo: 'Falta o dado: o iFood não conta ao Regem o que paga', texto: expect.stringContaining('Não estima pela tabela') });
  // O que o iFood descontou não aparece como número em lugar nenhum: aparece como o que falta.
  expect(deOndeVem(semPorta)).toContainEqual({ numero: 'Comissão, taxas e promoções', origem: 'Falta: o iFood ainda não informa ao Regem.', falta: true });
  expect(deOndeVem(linha('maqln'))).toContainEqual(expect.objectContaining({ numero: 'Taxa cobrada', falta: true }));
});

it('o texto pronto leva a loja, os pedidos, os valores e as datas (CN-14)', () => {
  const t = (id: string, l = linha(id)) => perguntaPronta(l, QUEM)!;
  expect(t('if16')).toMatchObject({ para: 'iFood', texto: expect.stringContaining('Há desconto nos pedidos 4410 (R$ 47,00) e 4427 (R$ 38,00). Falta explicar R$ 35,00.') });
  expect(t('if16').texto).toContain('Empresa Exemplo, Loja Centro, CNPJ 12.345.678/0001-99.');
  expect(t('n99ln09').texto).toContain('R$ 1.206,89, previsto para 09/12/2026, não caiu na conta cadastrada');
  expect(t('maqcr').texto).toContain('A taxa combinada é 2,49% e foi cobrado 2,79%: R$ 55,20 a mais em R$ 18.400,00.');
  expect(t('vale').texto).toContain('19 dias depois; o combinado é de até 15 dias');
  expect(t('med1187', golpe()).texto).toContain('Pedido 1187, pago no Pix em 02/12/2026, R$ 86,50, entregue em 02/12/2026. Devolvido em 19/12/2026 por suspeita de golpe.');
  // A perda aceita ainda pode ser contestada, com o mesmo texto.
  const g = golpe();
  const aceita: Linha = { ...g, situacao: 'aceito', recebivel: { ...g.recebivel, chave: 'golpe:1187', debitos: [{ tipo: 'aceito', centavos: 8_650, texto: 'Conferi' }] } };
  expect(t('med1187', aceita)).toEqual(t('med1187', g));
  expect(t('if09ln').texto).toContain('Não reconheço esse contrato');
  // O que bateu, o que está a caminho e o depósito não têm a quem perguntar.
  for (const id of ['n99a', 'if23', 'dep', 'semvenda']) expect(perguntaPronta(linha(id), QUEM)).toBeNull();
  // Sem o CNPJ cadastrado, o texto sai sem ele.
  expect(perguntaPronta(linha('n99ln09'), { ...QUEM, cnpj: null })!.texto).not.toContain('CNPJ');
});

it('a prova e a busca saem da própria linha', () => {
  expect(provaPronta(linha('if16')).join(' ')).toContain('Os pedidos com desconto: 4410, 4427.');
  expect(provaPronta(linha('n99ln09'))).toContain('O extrato importado, sem o crédito.');
  expect(textoDaBusca(linha('if16'))).toContain('4427');
  expect(textoDaBusca(linha('maqcr'))).toContain('Acima do combinado');
});
