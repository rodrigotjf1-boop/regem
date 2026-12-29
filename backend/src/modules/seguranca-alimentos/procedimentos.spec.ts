import {
  DA_REGRA, lerRespostas, lerTextoMudado, mesmoTexto, nomeDaPeca, PECAS, perguntasAbertas, perguntasDe, rascunhoDe, regraEscrita, SECOES, TETO, type DadosDaLoja, type Peca, type Respostas,
} from './procedimentos';

const HOJE = '2027-01-19';
const loja = (uf: string, mais: Partial<DadosDaLoja> = {}): DadosDaLoja => ({
  loja: 'Loja Norte',
  uf,
  hoje: HOJE,
  responde: 'Paulo',
  equipamentos: [
    { nome: 'Geladeira dos molhos', faixa: 'Até 4 °C', horas: ['10:00', '17:00'] },
    { nome: 'Freezer', faixa: '−18 °C ou menos', horas: ['10:00', '17:00'] },
  ],
  manutencao: ['Coifa: limpar os filtros, todo mês'],
  agua: 'Água Limpa Serviços',
  pragas: 'Sem Praga Ltda',
  repetir: 12,
  mesesDoExame: 12,
  guardarDias: 365,
  ...mais,
});
/** Uma resposta para cada pergunta da peça, reconhecível no texto. */
const respondidas = (p: Peca, d: DadosDaLoja): Respostas => Object.fromEntries(perguntasDe(p, d).map((q) => [q.chave, `resposta ${p} ${q.chave}`]));
const tudo = (p: Peca, d: DadosDaLoja): string => rascunhoDe(p, d, respondidas(p, d))!.flatMap((s) => [s.titulo, ...s.itens]).join('\n');

describe('os procedimentos: o que cada regra pede', () => {
  it('4 na regra nacional, 9 em São Paulo, com os nomes do desenho', () => {
    expect(regraEscrita('RJ', HOJE)).toBe('br');
    expect(regraEscrita(null, HOJE)).toBe('br');
    // A de São Paulo ainda vai começar, e já é ela que a loja prepara.
    expect(regraEscrita('SP', HOJE)).toBe('sp');
    expect(DA_REGRA.br.map((p) => nomeDaPeca(p, 'br'))).toEqual(['Limpeza da cozinha e dos equipamentos', 'Higiene e saúde da equipe', 'Controle de pragas', "Limpeza da caixa-d'água"]);
    expect(DA_REGRA.sp.map((p) => nomeDaPeca(p, 'sp'))).toEqual([
      'Higiene e saúde da equipe', 'Limpeza da cozinha e dos equipamentos', "Caixa-d'água e água potável", 'Controle de pragas', 'Treino da equipe', 'Chegada da mercadoria',
      'Manutenção e termômetros', 'Lixo e resíduos', 'Transporte da comida',
    ]);
  });

  it('o transporte da comida tem as três perguntas do desenho', () => {
    expect(perguntasDe('transporte', loja('SP')).map((q) => q.texto)).toEqual([
      'Quem leva a comida pronta: a loja, o aplicativo ou os dois?',
      'Em bolsa térmica? Quem limpa, e quando?',
      'Quanto tempo leva o pedido mais longe?',
    ]);
  });
});

describe('o rascunho: nunca escreve o que a loja não disse', () => {
  it.each(['RJ', 'SP'])('sem a resposta não há rascunho, e com ela a resposta sai no texto (%s)', (uf) => {
    const d = loja(uf, { agua: null, pragas: null, manutencao: [], responde: null });
    for (const p of PECAS) {
      if (uf === 'RJ' && p !== 'manual' && !DA_REGRA.br.includes(p)) continue;
      const perguntas = perguntasDe(p, d);
      const respostas = respondidas(p, d);
      for (const q of perguntas) {
        const menosUma = Object.fromEntries(Object.entries(respostas).filter(([k]) => k !== q.chave));
        expect(rascunhoDe(p, d, menosUma)).toBeNull();
        expect(rascunhoDe(p, d, { ...menosUma, [q.chave]: '   ' })).toBeNull();
        expect(perguntasAbertas(p, d, menosUma).map((x) => x.chave)).toEqual([q.chave]);
        expect(tudo(p, d)).toContain(`resposta ${p} ${q.chave}`);
      }
      expect(rascunhoDe(p, d, respostas)!.map((s) => s.titulo)).toEqual([...SECOES]);
    }
  });

  it('o que o Regem já sabe não vira pergunta: a empresa de Vencimentos, a revisão e quem responde pela cozinha', () => {
    const d = loja('SP');
    expect(['agua', 'pragas', 'treino', 'chegada'].flatMap((p) => perguntasDe(p as Peca, d))).toEqual([]);
    expect(tudo('agua', d)).toContain('Água Limpa Serviços');
    expect(tudo('pragas', d)).toContain('Sem Praga Ltda');
    expect(tudo('treino', d)).toContain('Quem organiza: Paulo.');
    expect(tudo('manutencao', d)).toContain('Geladeira dos molhos: até 4 °C, medida às 10:00 e 17:00.');
    expect(tudo('manutencao', d)).toContain('Coifa: limpar os filtros, todo mês.');
    expect(perguntasDe('manutencao', d).map((q) => q.chave)).toEqual(['termometro']);
  });

  it('os números da regra saem da tabela, e o texto assinado não leva data que muda sozinha', () => {
    const sp = PECAS.map((p) => tudo(p, loja('SP'))).join('\n');
    expect(sp).toContain('por 40 segundos ou mais');
    expect(sp).toContain('de 8 horas ou mais');
    expect(sp).toContain('Congelado: −12 °C ou menos');
    expect(sp).toContain('a cada 6 meses, no máximo');
    expect(sp).toContain('Portaria CVS 3/2026, de São Paulo, art. 172.');
    const br = ['manual', ...DA_REGRA.br].map((p) => tudo(p as Peca, loja('RJ'))).join('\n');
    expect(br).toContain('RDC 216/2004, da Anvisa, item 4.11.8.');
    expect(br).not.toMatch(/São Paulo|40 segundos|coprocultura/);
    expect(`${sp}\n${br}`).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
  });

  it('o nome da loja entra sem repetir a palavra', () => {
    expect(tudo('limpeza', loja('SP'))).toContain('utensílios da Loja Norte.');
    expect(tudo('limpeza', loja('SP', { loja: 'Shopping Sul' }))).toContain('utensílios da loja Shopping Sul.');
  });
});

describe('o que a pessoa escreve', () => {
  const texto = () => rascunhoDe('chegada', loja('SP'), {})!;

  it('aceita o texto mudado com as mesmas partes, e recusa o que veio pela metade', () => {
    const mudado = texto().map((s, i) => (i === 2 ? { ...s, itens: ['  Receba   na porta dos fundos. ', ''] } : s));
    const lido = lerTextoMudado(mudado);
    expect('texto' in lido && lido.texto[2].itens).toEqual(['Receba na porta dos fundos.']);
    expect('texto' in lido && mesmoTexto(lido.texto, texto())).toBe(false);
    for (const ruim of [null, 'texto', [], texto().slice(1), texto().map((s) => ({ ...s, titulo: 'Outra' })), texto().map((s) => ({ ...s, itens: [1] }))])
      expect(lerTextoMudado(ruim)).toHaveProperty('recusa');
    expect(lerTextoMudado(texto().map((s, i) => (i === 3 ? { ...s, itens: ['  '] } : s)))).toEqual({ recusa: 'Falta escrever "Quem faz e quem confere".' });
    expect(lerTextoMudado(texto().map((s, i) => (i === 2 ? { ...s, itens: ['x'.repeat(TETO.linha + 1)] } : s)))).toHaveProperty('recusa');
    expect(lerTextoMudado(texto().map((s, i) => (i === 2 ? { ...s, itens: Array(TETO.linhas + 1).fill('Lave.') } : s)))).toHaveProperty('recusa');
  });

  it('das respostas, só entram as perguntas da peça', () => {
    expect(lerRespostas('transporte', loja('SP'), { quem: ' A loja ', bolsa: 'Sim' })).toEqual({ respostas: { quem: 'A loja', bolsa: 'Sim' } });
    expect(lerRespostas('transporte', loja('SP'), { quem: 'A loja', outra: 'x' })).toHaveProperty('recusa');
    expect(lerRespostas('transporte', loja('SP'), { quem: 'x'.repeat(TETO.resposta + 1) })).toHaveProperty('recusa');
    expect(lerRespostas('transporte', loja('SP'), { quem: 3 })).toHaveProperty('recusa');
    expect(lerRespostas('transporte', loja('SP'), ['a'])).toHaveProperty('recusa');
  });
});
