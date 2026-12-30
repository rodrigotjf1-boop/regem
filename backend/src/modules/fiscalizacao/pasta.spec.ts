import { contaDaBebida, dosesDeTodas, fraseDaDiferenca, quantoEntrou } from './pasta.estoque';
import { osTresBlocos, quantosVao } from './pasta.itens';
import { aLojaResponde, falaDeCliente, mesesDo, oQuePapelPede, periodoDaPasta, periodoEscrito, quemRecebe } from './pasta.regras';
import { textoDaPasta } from './pasta.texto';
import { BEBIDAS, DOS, NOTAS, pastaDoDesenho } from './pasta-do-desenho.teste-spec';
import { daPastaNoDesenho, doDesenho } from './prototipo.teste-spec';

// AS CONTAS DA PASTA (QF3), provadas pelos números do próprio script do protótipo, no dia dele: 08/04/2027, às 10:20.

const semTags = (t: string): string => t.replace(/<span class="ref">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
type Linha = [string, string, string];
const doScript = (id: string) => {
  const p = daPastaNoDesenho<{ vai: Linha[]; so: Linha[]; fora: string[] }>(`pasta('${id}')`);
  const limpa = (l: Linha[]) => l.map(([nome, sub, lado]) => ({ nome: semTags(nome), sub: semTags(sub), lado: semTags(lado) }));
  return { vai: limpa(p.vai), so: limpa(p.so), fora: p.fora.map(semTags) };
};

describe('a conta que o fiscal faz', () => {
  it('é a do desenho, bebida a bebida: tinha, comprou com nota, vendeu, deveria ter e contou', () => {
    const daqui = BEBIDAS.map(contaDaBebida).map((c) => [c.nome, c.tinha, c.comNota, c.vendeu, c.deveria, c.contou, c.sobra]);
    expect(daqui).toEqual(daPastaNoDesenho('BEB.map(function (b, i) { return [b.n, b.ini, comprou(i) * porGarrafa(b), vendeu(b), deveria(i), b.cont, sobra(i)]; })'));
    expect(dosesDeTodas(BEBIDAS.map(contaDaBebida))).toBe(daPastaNoDesenho('dosesTot()'));
    expect(quantoEntrou(NOTAS.filter((n) => n.numero))).toBe(`${daPastaNoDesenho<number>('garrafasTot()')} garrafas`);
  });

  it('diz a diferença do gin e a compra sem nota, e a que cabe na medida do balcão fica só na tabela', () => {
    expect(BEBIDAS.map(contaDaBebida).map(fraseDaDiferenca)).toEqual([null, null, 'Gin: sobram 29 doses. É quase o que veio sem nota: 30 doses.']);
    expect(DOS.semNota.g * (DOS.beb[2].ml / DOS.dose)).toBe(30);
  });

  it('com drinques de tamanhos diferentes, a conta sai na unidade do estoque; sem contagem, não há sobra', () => {
    const c = contaDaBebida({ ...BEBIDAS[2], dose: null, contou: null });
    expect([c.emDoses, c.unidade, c.tinha, c.comNota, c.vendeu, c.deveria, c.contou, c.sobra]).toEqual([false, 'garrafa', 3, 14, 16.9333333333, 0.0666666667, null, null]);
    expect(fraseDaDiferenca(c)).toBeNull();
    // A que falta diz a perda anotada, sem explicar por ninguém.
    expect(fraseDaDiferenca(contaDaBebida({ ...BEBIDAS[0], perdas: 1, contou: { dia: '2027-03-31', quantidade: 5 } }))).toBe('Cachaça: faltam 49 doses. A loja anotou 20 doses de perda.');
  });
});

describe('o que cada papel pede', () => {
  it('sai das palavras dele; sem pista, o que o órgão costuma pedir', () => {
    expect(oQuePapelPede('vigilancia', 'Câmara fria e etiqueta de validade')).toEqual(['papel', 'temperaturas', 'arrumado', 'consertos', 'etiquetas', 'notas', 'curso', 'fotos']);
    expect(oQuePapelPede('procon', 'Destilados vendidos de janeiro a março')).toEqual(['papel', 'arrumado', 'vendas', 'notas', 'fornecedores', 'fotos']);
    expect(oQuePapelPede('trabalho', 'Os papéis de março')).toEqual(['papel', 'arrumado', 'ponto', 'escala', 'equipamento', 'exames', 'recibos', 'registro', 'fotos']);
    expect(oQuePapelPede('trabalho', 'Só o cartão de PONTO')).toEqual(['papel', 'arrumado', 'ponto', 'fotos']);
    expect(oQuePapelPede('vigilancia', '')).toEqual(['papel', 'temperaturas', 'procedimentos', 'arrumado', 'curso', 'licencas', 'fotos']);
    expect(oQuePapelPede('outro', 'Calçada')).toEqual(['papel', 'arrumado', 'fotos']);
    // "Engin" não é gin, e o dado de cliente nunca entra pelas palavras.
    expect(oQuePapelPede('procon', 'Engine e nome dos clientes')).not.toContain('vendas');
    expect(oQuePapelPede('procon', 'Nome dos clientes')).not.toContain('clientes');
  });

  it('o papel fala de cliente? O Código de Defesa do Consumidor não é cliente', () => {
    expect(['Nome dos clientes', 'Dados do consumidor reclamante'].map(falaDeCliente)).toEqual([true, true]);
    expect(['Código de Defesa do Consumidor à vista', 'Destilados vendidos', ''].map(falaDeCliente)).toEqual([false, false, false]);
  });

  it('os dias: os que o papel escreve, no último ano em que cabem; sem eles, os de costume', () => {
    expect(periodoEscrito('de janeiro a março', '2027-04-07')).toEqual({ de: '2027-01-01', ate: '2027-03-31' });
    expect(periodoEscrito('Os papéis de março', '2027-04-05')).toEqual({ de: '2027-03-01', ate: '2027-03-31' });
    expect(periodoEscrito('novembro a fevereiro', '2027-04-05')).toEqual({ de: '2026-11-01', ate: '2027-02-28' });
    expect(periodoEscrito('dezembro', '2027-01-10')).toEqual({ de: '2026-12-01', ate: '2026-12-31' });
    expect(periodoEscrito('fevereiro de 2028', '2028-03-10')).toEqual({ de: '2028-02-01', ate: '2028-02-29' });
    expect(periodoEscrito('de 05/01/2027 a 20/02/2027', '2027-04-05')).toEqual({ de: '2027-01-05', ate: '2027-02-20' });
    expect(periodoEscrito('de 31/02/2027 a 20/02/2027', '2027-04-05')).toBeNull();
    expect(periodoDaPasta('vigilancia', 'Câmara fria', '2027-04-06')).toEqual({ de: '2027-03-01', ate: '2027-04-06' });
    expect(periodoDaPasta('vigilancia', '', '2027-01-06')).toEqual({ de: '2026-12-01', ate: '2027-01-06' });
    expect(periodoDaPasta('trabalho', '', '2027-01-06')).toEqual({ de: '2026-12-01', ate: '2026-12-31' });
    expect(periodoDaPasta('procon', 'notas de compra', '2027-02-06')).toEqual({ de: '2026-11-01', ate: '2027-01-31' });
    expect(mesesDo({ de: '2026-11-15', ate: '2027-02-03' })).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('quem recebe é só o advogado ou a contadora; a advertência dos bombeiros, sem multa, é a loja que responde', () => {
    expect(['procon', 'vigi', 'trab', 'bomb'].map((id) => quemRecebe(doDesenho(id)))).toEqual(['advogado', 'advogado', 'contadora', null]);
    expect(quemRecebe(doDesenho('bomb', { multa: 120000 }))).toBe('advogado');
    expect(aLojaResponde(doDesenho('procon', { responde: 'loja' }))).toBe(true);
  });
});

describe('os três blocos, como no desenho', () => {
  it('Vigilância: os sete papéis, com os números de lá', () => {
    const b = osTresBlocos(pastaDoDesenho('vigi'));
    const d = doScript('vigi');
    expect(b.vai).toHaveLength(d.vai.length);
    expect(b.vai.map((i) => i.chave)).toEqual(['papel', 'temperaturas', 'arrumado:p1', 'etiquetas', 'notas', 'curso', 'fotos']);
    const sub = (chave: string) => b.vai.find((i) => i.chave === chave)!.sub;
    expect([b.vai[0].nome, sub('temperaturas'), sub('arrumado:p1'), sub('notas'), sub('curso'), sub('fotos')]).toEqual([d.vai[0].nome, d.vai[1].sub, d.vai[2].sub, d.vai[4].sub, d.vai[5].sub, d.vai[6].sub]);
    expect(sub('etiquetas')).toBe(`${d.vai[3].sub}: Picanha e Alcatra`);
    // Só para quem decide: o que falta, o que ajuda e o que atrapalha.
    expect(b.so.map((s) => [s.nome, s.rotulo])).toEqual([
      [d.so[0].nome, 'Falta'], ['Procedimento: temperatura', 'Falta'], ['Assinar o procedimento da temperatura', 'Falta'], [d.so[2].nome, 'A favor'], [d.so[3].nome, 'Contra'],
    ]);
    expect(b.so.slice(-2).map((s) => s.sub)).toEqual([d.so[2].sub, d.so[3].sub]);
    expect(b.so[0].sub).toBe('Todas de domingo, às 23:00');
    for (const f of d.fora.slice(1)) expect(b.fora).toContain(f);
  });

  it('Procon: as doses, as notas e os fornecedores; a compra sem nota e a conta ficam do lado de cá', () => {
    const b = osTresBlocos(pastaDoDesenho('procon'));
    const d = doScript('procon');
    expect(b.vai.map((i) => [i.nome, i.sub]).slice(1)).toEqual(d.vai.slice(1).map((i) => [i.nome, i.sub]));
    expect(b.vai[0].nome).toBe(d.vai[0].nome);
    expect(b.so.map((s) => [s.nome, s.rotulo])).toEqual([['A conta do estoque', 'Ver a conta'], [d.so[0].nome, 'Falta'], ['Achar a nota das 2 garrafas de gin', 'Falta']]);
    expect(b.so[1].sub).toBe('Compra lançada em sábado, 13/02, por Marina');
    for (const f of d.fora) expect(b.fora).toContain(f);
  });

  it('Trabalho: o ponto, a escala, a entrega e os exames saem daqui; os recibos e o registro são da contabilidade', () => {
    const b = osTresBlocos(pastaDoDesenho('trab'));
    const d = doScript('trab');
    expect(b.vai.map((i) => i.nome)).toEqual(d.vai.map((i) => i.nome));
    expect(quantosVao(b)).toBe(d.vai.filter((i) => i.lado !== 'Com a contadora').length);
    expect(b.vai.filter((i) => i.estado === 'contabilidade').map((i) => i.sub)).toEqual(['Com Rita', 'Com Rita']);
    expect(b.so.map((s) => [s.nome, s.sub, s.rotulo])).toEqual([
      ['Nilo conferir o ponto de março', 'Ainda não está feito. Até sexta, 09/04, com Marina', 'Falta'], [d.so[1].nome, d.so[1].sub, 'Bom saber'],
    ]);
    expect(b.fora).toEqual(expect.arrayContaining([d.fora[0], 'O papel do exame. Quem tem é Rita.', d.fora[2]]));
  });
});

describe('o que falta nunca some', () => {
  it('a fonte desligada, a que não respondeu e a que não tem registro aparecem do lado de cá, e nunca no que vai', () => {
    const b = osTresBlocos(pastaDoDesenho('vigi', {}, { temperaturas: { nao: 'desligado' }, curso: { nao: 'nao_li' }, etiquetas: { nao: 'nada' }, notas: undefined }));
    expect(b.so.filter((s) => ['temperaturas', 'curso', 'etiquetas', 'notas'].includes(s.chave)).map((s) => [s.nome, s.sub, s.rotulo])).toEqual([
      ['Temperaturas', 'Esta parte ainda não está ligada no Regem', 'Falta'],
      ['Etiquetas de validade', 'Não achei registro de 01/03 a 06/04', 'Falta'],
      ['Notas de compra', 'Não consegui ler agora. Atualize a tela', 'Falta'],
      ['Curso de quem mexe com comida', 'Não consegui ler agora. Atualize a tela', 'Falta'],
    ]);
    expect(b.vai.map((i) => i.chave)).toEqual(['papel', 'arrumado:p1', 'fotos']);
  });

  it('o que a pessoa tira sai da parte do fiscal e fica à vista de quem responde', () => {
    const b = osTresBlocos(pastaDoDesenho('procon', { tirados: ['notas'] }));
    expect(b.vai.map((i) => i.chave)).toEqual(['papel', 'vendas', 'fornecedores']);
    expect(b.tirados.map((i) => i.chave)).toEqual(['notas']);
    expect(b.so.find((s) => s.chave === 'tirado:notas')).toMatchObject({ rotulo: 'Você tirou', sub: '4 notas, 68 garrafas. Não vai na parte do fiscal' });
  });

  it('pedir para tirar a compra sem nota não tira: a linha fica, e vira pergunta', () => {
    const m = pastaDoDesenho('procon', { pediuTirar: ['sem'] });
    const b = osTresBlocos(m);
    expect(b.so.some((s) => s.chave === 'sem_nota:sem')).toBe(true);
    expect(textoDaPasta(m, b)).toContain('2. A loja perguntou se dá para tirar da conta 2 garrafas de gin sem nota. A compra continua na conta. O que fazer?');
  });

  it('duas pessoas ou dois aparelhos com o mesmo nome são duas linhas, cada uma com a sua chave (V102)', () => {
    const ponto = { v: { de: '2027-03-01', ate: '2027-03-31', pessoas: 8, incompletos: ['p1', 'p2'].map((id) => ({ id, nome: 'João Silva', dias: ['2027-03-05'] })) } };
    const licencas = { v: { itens: ['l1', 'l2'].map((id) => ({ id, nome: 'Alvará', venceEm: '2027-01-10', temArquivo: true })), faltam: [] } };
    const b = osTresBlocos({ ...pastaDoDesenho('trab', {}, { ponto, licencas }), chaves: ['ponto', 'licencas'] });
    expect(b.so.filter((s) => s.nome === 'O ponto de João Silva').map((s) => s.chave)).toEqual(['ponto:p1', 'ponto:p2']);
    for (const p of [b, ...(['vigi', 'procon', 'trab', 'bomb'] as const).map((id) => osTresBlocos(pastaDoDesenho(id)))]) {
      const chaves = [...p.vai, ...p.tirados, ...p.so].map((i) => i.chave);
      expect(chaves.filter((c, i) => chaves.indexOf(c) !== i)).toEqual([]);
    }
  });

  it('nenhuma linha de "Só para você" está também no que vai', () => {
    for (const id of ['vigi', 'procon', 'trab', 'bomb'] as const) {
      const b = osTresBlocos(pastaDoDesenho(id));
      const vao = new Set(b.vai.map((i) => i.chave));
      expect(b.so.filter((s) => vao.has(s.chave))).toEqual([]);
    }
  });
});

describe('o texto', () => {
  const texto = (id: 'vigi' | 'procon' | 'trab' | 'bomb') => {
    const m = pastaDoDesenho(id);
    return textoDaPasta(m, osTresBlocos(m));
  };
  it.each(['vigi', 'procon', 'trab'] as const)('%s: abre como o do desenho, com o papel, o dia e o último prazo', (id) => {
    const daqui = texto(id).split('\n\n').slice(0, 2);
    // O Regem guarda três tipos de papel; o do trabalho é um pedido de informação.
    expect(daqui).toEqual(daPastaNoDesenho<string>(`textoDe('${id}')`).replace('Pedido de documentos', 'Pedido de informação').split('\n\n').slice(0, 2));
  });

  it('Vigilância: o que está anotado tem a hora, e as perguntas são as do desenho', () => {
    const t = texto('vigi');
    expect(t).toContain('- terça, 06/04, às 14:10: câmara fria a 9 °C. Às 15:20, 4 °C.');
    expect(t).toContain('- Trocar a borracha da porta da câmara: feito em quarta, 07/04.');
    expect(t).toContain('- Etiquetas de picanha e alcatra: impressas em terça, 06/04, às 14:55.');
    expect(t).toContain('- 3 medidas em branco: todas de domingo, às 23:00');
    const perguntas = daPastaNoDesenho<string>(`textoDe('vigi')`).split('Perguntas:\n')[1];
    expect(t.split('Perguntas:\n')[1]).toBe(perguntas);
  });

  it('Procon: cada bebida, as notas, e o que falta', () => {
    const t = texto('procon');
    for (const linha of daPastaNoDesenho<string>(`textoDe('procon')`).split('\n').filter((l) => /doses$/.test(l))) expect(t).toContain(linha);
    expect(t).toContain('- Notas de compra: 4 notas, 68 garrafas');
    expect(t).toContain('- A nota de 2 garrafas de gin: compra lançada em sábado, 13/02, por Marina');
    expect(t.endsWith('Pergunta: Uma compra está sem nota. Como contar isso na resposta?')).toBe(true);
  });

  it('Trabalho: diz o que falta de quem recebe', () => {
    expect(texto('trab')).toContain('Faltam os seus: recibos de pagamento de março e registro dos empregados.');
  });

  it('Bombeiros: a resposta é para a pessoa assinar, só com o que foi feito', () => {
    expect(texto('bomb')).toBe(
      'Aos Bombeiros,\n\nAuto de infração 5520/2027, de que a loja soube em quarta, 10/03, na Loja Norte.\n\nO que foi feito:\n- Trocar a luz de emergência do corredor: sexta, 12/03\n\nSeguem as fotos e a nota.\n\n[Nome e assinatura de quem responde pela loja]',
    );
  });

  it('nenhum texto leva travessão, admite culpa, promete ou diz para pagar', () => {
    for (const id of ['vigi', 'procon', 'trab', 'bomb'] as const) {
      expect(texto(id)).not.toMatch(/[—–]|culpa|erramos|errou|falhamos|reconhec|admit|garant|pague|recorra|conteste/i);
    }
  });
});
