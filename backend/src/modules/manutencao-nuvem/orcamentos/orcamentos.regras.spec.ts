import { relogioDaLoja } from '../../cozinha/cozinha-contas';
import { HOJE_DO_DESENHO as HOJE } from '../prototipo.teste-spec';
import type { EmpresaLida } from './orcamentos.leitura';
import {
  aindaVale,
  conferirTextoDoOrcamento,
  oQueDoAparelho,
  oQueDoServico,
  orcamentoDeAgora,
  pedeOPin,
  porqueDoPin,
  porQueNaoPede,
  sugestaoDe,
  textoDoOrcamento,
} from './orcamentos.regras';

const relogio = relogioDaLoja('America/Sao_Paulo');
const em = (quando: string): number => Date.parse(`${quando.replace(' ', 'T')}:00-03:00`);
const empresa = (nome: string, mais: Partial<EmpresaLida> = {}): EmpresaLida => ({
  id: nome,
  fornecedorId: null,
  nome,
  rascunhoId: null,
  precoCentavos: null,
  vemEm: null,
  inclui: null,
  naoFaz: false,
  anotadoEm: mais.precoCentavos === undefined ? null : em('2027-01-27 10:00'),
  anotadoPor: null,
  anotadoPorNome: null,
  escolhidaEm: null,
  escolhidaPorNome: null,
  ...mais,
});

describe('a mensagem do orçamento', () => {
  it('é a do protótipo, com o serviço da agenda em letra comum e a data em que a loja precisa', () => {
    const oQue = oQueDoServico({ nome: 'Coifa e duto', que: 'Limpeza do duto, com laudo' });
    expect(textoDoOrcamento({ de: 'Loja Centro', oQue, ate: '2027-02-10', hoje: HOJE })).toBe(
      'Olá. Aqui é da Loja Centro. Queremos um orçamento.\n\nServiço: limpeza do duto, com laudo (coifa e duto)\nPrecisamos até: quarta, 10/02\n\nPor favor, mande o preço, o dia em que podem vir e a garantia do serviço.',
    );
    // A data que já passou, ou é hoje, não se pede: é o quanto antes.
    for (const ate of [null, '2027-01-28', '2027-01-20']) expect(textoDoOrcamento({ de: 'Loja', oQue, ate, hoje: HOJE })).toContain('Precisamos até: o quanto antes');
  });
  it('o conserto leva a marca e o modelo, quando a ficha os tem', () => {
    expect(oQueDoAparelho({ nome: 'Geladeira dos molhos', marcaModelo: 'Frigobom GF-400' })).toBe('conserto (geladeira dos molhos, Frigobom GF-400)');
    expect(oQueDoAparelho({ nome: 'Forno', marcaModelo: null })).toBe('conserto (forno)');
    expect(oQueDoAparelho({ nome: 'X'.repeat(300), marcaModelo: null })).toHaveLength(200);
    expect(oQueDoServico({ nome: 'Termômetro', que: '' })).toBe('termômetro');
  });
  it('a pessoa muda o que quiser, menos o serviço: sem ele, cada empresa orça uma coisa', () => {
    const certo = textoDoOrcamento({ de: 'Loja', oQue: 'limpeza  do duto', ate: null, hoje: HOJE });
    expect(conferirTextoDoOrcamento('limpeza do duto', certo)).toBeNull();
    expect(conferirTextoDoOrcamento('limpeza do duto', 'Oi!\nServiço:   limpeza do duto\nabraço')).toBeNull();
    expect(conferirTextoDoOrcamento('limpeza do duto', 'Oi, quanto custa limpar?')).toBe('Deixe "Serviço: limpeza do duto" no texto: com todas orçando a mesma coisa, dá para comparar.');
  });
});

describe('quem manda e quando o PIN entra', () => {
  it('o presidente sempre; o gerente, com o ajuste; mais ninguém', () => {
    expect([porQueNaoPede({ categoria: 'presidente' }, 'presidente'), porQueNaoPede({ categoria: 'gerente' }, 'gerente')]).toEqual([null, null]);
    expect(porQueNaoPede({ categoria: 'gerente' }, 'presidente')).toBe('O presidente deixou os pedidos de orçamento só com ele.');
    for (const categoria of ['supervisao', 'execucao'] as const) expect(porQueNaoPede({ categoria }, 'gerente')).toBe('Quem pede orçamento é o presidente ou o gerente da loja.');
  });
  it('uma empresa conhecida vai sem PIN; mais de uma, contato novo ou que mudou, com ele e com o porquê', () => {
    expect(pedeOPin({ quantas: 1, novos: [], mudaram: [] })).toBe(false);
    expect(porqueDoPin({ quantas: 1, novos: [], mudaram: [] })).toEqual([]);
    const casos: [Parameters<typeof porqueDoPin>[0], string[]][] = [
      [{ quantas: 2, novos: [], mudaram: [] }, ['O PIN entra porque sai para mais de uma empresa.']],
      [{ quantas: 1, novos: ['Polo'], mudaram: [] }, ['O PIN entra porque Polo é contato novo.']],
      [{ quantas: 2, novos: ['Polo'], mudaram: [] }, ['O PIN entra porque sai para mais de uma empresa, e uma é contato novo (Polo).']],
      [{ quantas: 3, novos: ['Polo', 'Exa'], mudaram: [] }, ['O PIN entra porque sai para mais de uma empresa, e 2 são contatos novos (Polo e Exa).']],
      [{ quantas: 1, novos: [], mudaram: ['Exa'] }, ['O contato de Exa mudou desde o último envio. Se a mudança chegou por mensagem, telefone antes, no número que você já tinha.']],
    ];
    for (const [p, frases] of casos) expect([pedeOPin(p), porqueDoPin(p)]).toEqual([true, frases]);
  });
});

describe('o orçamento de pé', () => {
  const o = { encerradoEm: null, criadoEm: em('2027-01-28 10:00') };
  it('acaba com o serviço feito do dia do pedido em diante, anotado depois dele', () => {
    expect(aindaVale(o, [], relogio)).toBe(true);
    expect(aindaVale(o, [{ dia: '2026-08-10', em: em('2026-08-10 12:00') }], relogio)).toBe(true);
    // Anotado agora, mas de um dia de antes do pedido: a loja só completou a história.
    expect(aindaVale(o, [{ dia: '2027-01-27', em: em('2027-01-29 09:00') }], relogio)).toBe(true);
    // Do mesmo dia, mas anotado antes de pedir: foi por isso que ela pediu outro.
    expect(aindaVale(o, [{ dia: HOJE, em: em('2027-01-28 09:00') }], relogio)).toBe(true);
    expect(aindaVale(o, [{ dia: HOJE, em: em('2027-01-28 18:00') }], relogio)).toBe(false);
    expect(aindaVale({ ...o, encerradoEm: em('2027-01-28 11:00') }, [], relogio)).toBe(false);
  });
  it('na conta entra o escolhido; sem escolha, o menor dos que deram preço, e o primeiro no empate', () => {
    const [cara, barata, igual, calada] = [empresa('Cara', { precoCentavos: 160_000 }), empresa('Barata', { precoCentavos: 148_000 }), empresa('Igual', { precoCentavos: 148_000 }), empresa('Calada')];
    expect(orcamentoDeAgora({ empresas: [cara, calada, barata, igual] }, relogio)).toEqual({ empresaId: 'Barata', nome: 'Barata', valorCentavos: 148_000, dia: '2027-01-27', escolhida: false });
    expect(orcamentoDeAgora({ empresas: [{ ...cara, escolhidaEm: em('2027-01-28 09:00') }, barata] }, relogio)).toMatchObject({ nome: 'Cara', escolhida: true });
    expect([orcamentoDeAgora({ empresas: [calada, empresa('Não faz', { naoFaz: true })] }, relogio), orcamentoDeAgora(null, relogio)]).toEqual([null, null]);
  });
});

describe('o que ela escreveu, lido por código', () => {
  const de = (...textos: string[]) => sugestaoDe(textos.map((texto) => ({ dia: HOJE, texto })), HOJE);
  it('um valor em reais e um dia certo viram sugestão; a pessoa confere', () => {
    expect(de('Bom dia! Fica R$ 1.150,00 e podemos ir 06/02.')).toEqual({ precoCentavos: 115_000, vemEm: '2027-02-06' });
    expect(de('sai por R$980')).toEqual({ precoCentavos: 98_000, vemEm: null });
    expect(de('R$ 1.150,5')).toMatchObject({ precoCentavos: 115_050 });
    // Duas mensagens com o mesmo valor são um valor só.
    expect(de('R$ 980,00', 'isso, R$ 980')).toMatchObject({ precoCentavos: 98_000 });
  });
  it('dois preços, preço sem R$, zero ou "a combinar" ficam para a pessoa', () => {
    for (const texto of ['R$ 980 à vista ou R$ 1.050 a prazo', 'uns 980', 'a combinar', 'R$ 0,00', '', 'mudamos de conta, o Pix agora é outro']) expect(de(texto)).toBeNull();
  });
});
