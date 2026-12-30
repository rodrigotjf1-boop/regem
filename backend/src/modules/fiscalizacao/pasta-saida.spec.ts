import { paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { abrirZipEmBytes } from '../../common/abrir-zip.teste-spec';
import { DOS, pastaDoDesenho } from './pasta-do-desenho.teste-spec';
import { comoSaiu } from './pasta-envio.service';
import { aGaveta } from './pasta.gavetas';
import { contarAPasta, dizerOLink, dizerPasso, NA_GAVETA } from './pasta.historia';
import { osTresBlocos } from './pasta.itens';
import { emNotas, numeroEChave } from './pasta.leitura.bebidas';
import type { ArquivoDaPasta } from './pasta.leitura.comum';
import type { PassoDaPasta } from './pasta.linha';
import { asPecas, CUIDADOS, emUmSo, nomeDaPasta, oQueMudou, osPedidosDeTirar, oVisto, resumoDosCuidados, TEXTO, textoNaPagina, umPapel, ZIP } from './pasta.saida';
import { textoDaPasta } from './pasta.texto';
import { daPastaNoDesenho } from './prototipo.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE SAI, sem banco (QF3): o arquivo com as duas pastas, o que é novo desde o envio, as gavetas, a história e o link de quem recebeu, com os números do desenho.

type Papel = 'vigi' | 'procon' | 'trab' | 'bomb';
const HOJE = '2027-04-08';
const doTexto = (b: Buffer): string => paginasDoPdf(b).join(' ').replace(/\s+/g, ' ');
const daFonte = (chave: string, nome: string): ArquivoDaPasta => ({ chave, nome, mime: 'application/pdf', bytes: Buffer.from(`o arquivo de ${chave}`) }) as ArquivoDaPasta;
const montada = (id: Papel, mudar = {}, fatos = {}) => {
  const m = pastaDoDesenho(id, mudar, fatos);
  return { m, b: osTresBlocos(m) };
};

describe('o arquivo que sai', () => {
  const abrir = async (id: Papel, mudar = {}, doFiscal: ArquivoDaPasta[] = [daFonte('papel', 'O papel do fiscal.pdf'), daFonte('vendas', 'Destilados vendidos.xlsx')]) => {
    const { m, b } = montada(id, mudar);
    return abrirZipEmBytes(emUmSo(await asPecas(m, b, textoDaPasta(m, b), doFiscal)));
  };

  it('são duas pastas num arquivo só: a do fiscal, só com os papéis, e a de quem responde, com o que falta e o texto', async () => {
    const z = await abrir('procon');
    expect(Object.keys(z)).toEqual(['Para o fiscal/01 O papel do fiscal.pdf', 'Para o fiscal/02 Destilados vendidos.xlsx', 'Só para quem responde/O que falta e os cuidados.pdf', 'Só para quem responde/O texto.pdf']);
    expect(z['Para o fiscal/02 Destilados vendidos.xlsx'].toString()).toBe('o arquivo de vendas');
    const cuidados = doTexto(z['Só para quem responde/O que falta e os cuidados.pdf']);
    expect(cuidados).toContain('Esta página é só para quem responde. Ela não vai na parte do fiscal.');
    for (const x of ['A nota de 2 garrafas de gin', 'Achar a nota das 2 garrafas de gin', 'Entrou sem nota 30 doses', 'Gin: sobram 29 doses', 'Quanto a loja ganha em cada dose.']) expect(cuidados).toContain(x);
    expect(doTexto(z['Só para quem responde/O texto.pdf'])).toContain('Dr. Reis, segue a pasta.');
  });

  it('a loja responde: a resposta vai primeiro, e o que falta fica só para a loja', async () => {
    const z = await abrir('bomb', {}, [daFonte('papel', 'O papel do fiscal.pdf')]);
    expect(Object.keys(z)).toEqual(['Para entregar/01 A resposta.pdf', 'Para entregar/02 O papel do fiscal.pdf', 'Só para a loja/O que falta e os cuidados.pdf']);
    const resposta = doTexto(z['Para entregar/01 A resposta.pdf']);
    expect(resposta).toContain('Aos Bombeiros,');
    expect(resposta).toContain('[Nome e assinatura de quem responde pela loja]');
    expect(doTexto(z['Só para a loja/O que falta e os cuidados.pdf'])).toContain('não vai junto da resposta');
  });

  it('sem nada em falta, a página diz isso; o que a pessoa tirou e o que pediu para tirar da conta aparecem nela', async () => {
    const semFalta = await abrir('bomb', { abertos: [] }, []);
    expect(doTexto(semFalta['Só para a loja/O que falta e os cuidados.pdf'])).toContain('O Regem não achou nada em falta no que ele guarda. Confira com o papel na mão.');
    const z = await abrir('procon', { tirados: ['fornecedores'], pediuTirar: ['sem'] });
    const cuidados = doTexto(z['Só para quem responde/O que falta e os cuidados.pdf']);
    expect(cuidados).toMatch(/Tirado da parte do fiscal Fornecedores/);
    expect(cuidados).toContain('2 garrafas de gin, de 13/02. A compra continua na conta.');
    expect(osPedidosDeTirar(pastaDoDesenho('procon', { pediuTirar: ['outra'] }))).toEqual([]);
  });

  it('o nome diz o papel, a loja e o dia; o papel de um arquivo só baixa como ele é, e o de vários, num arquivo só', () => {
    const { m } = montada('procon');
    expect([nomeDaPasta(m), nomeDaPasta(m, true)]).toEqual(['Pasta Procon, Loja Centro, 2027-04-08.zip', 'Pasta Procon, Loja Centro, o que é novo, 2027-04-08.zip']);
    const [um, outro] = [daFonte('notas', 'Notas de compra.pdf'), daFonte('notas', 'Nota 4512.png')];
    expect(umPapel([um], { nome: 'Notas de compra' })).toEqual({ bytes: um.bytes, nome: um.nome, mime: um.mime });
    const varios = umPapel([um, outro], { nome: 'Notas de compra' });
    expect([varios.nome, varios.mime, Object.keys(abrirZipEmBytes(varios.bytes))]).toEqual(['Notas de compra.zip', ZIP, ['Notas de compra.pdf', 'Nota 4512.png']]);
  });
});

describe('"mudou depois"', () => {
  const { b } = montada('vigi');
  const chaves = b.vai.map((i) => i.chave);
  const agora = { ...Object.fromEntries(chaves.map((k) => [k, `${k} 1`])), [CUIDADOS]: 'c1', [TEXTO]: 't1' };

  it('só o que quem recebe ainda não tem, contado sobre tudo o que já foi a ele', () => {
    expect(oQueMudou(b, agora, [agora])).toEqual([]);
    const { fotos: _f, ...semAsFotos } = agora as Record<string, string>;
    expect(oQueMudou(b, agora, [semAsFotos])).toEqual([{ chave: 'fotos', nome: 'Fotos da visita', como: 'novo' }]);
    // O segundo envio levou só as fotos: juntos, os dois já têm tudo.
    expect(oQueMudou(b, agora, [semAsFotos, { fotos: 'fotos 1' }])).toEqual([]);
    expect(oQueMudou(b, { ...agora, temperaturas: 'x', [CUIDADOS]: 'c2', [TEXTO]: 't2' }, [agora])).toEqual([
      { chave: 'temperaturas', nome: 'Temperaturas: câmara fria', como: 'mudou' }, { chave: CUIDADOS, nome: 'O que falta e os cuidados', como: 'mudou' },
    ]);
    expect(oQueMudou(b, { ...agora, [TEXTO]: 't2' }, [agora])).toEqual([{ chave: TEXTO, nome: 'O texto', como: 'mudou' }]);
  });

  it('o que é da contabilidade não conta como papel novo', () => {
    const t = montada('trab').b;
    const foi = { ...Object.fromEntries(t.vai.filter((i) => i.estado === 'vai').map((i) => [i.chave, 'x'])), [CUIDADOS]: 'c', [TEXTO]: 't' };
    expect(oQueMudou(t, foi, [foi])).toEqual([]);
  });

  it('o resumo da página separada não muda só porque o dia virou; muda com o que falta e com o pedido de tirar', () => {
    const de = (mudar = {}, fatos = {}) => { const p = montada('procon', mudar, fatos); return resumoDosCuidados(p.m, p.b); };
    const amanha = pastaDoDesenho('procon');
    amanha.caso = { ...amanha.caso, agora: { dia: '2027-04-09', hora: '08:00' } };
    expect(resumoDosCuidados(amanha, osTresBlocos(amanha))).toBe(de());
    expect(de({ pediuTirar: ['sem'] })).not.toBe(de());
    expect(de({ abertos: [] })).not.toBe(de());
  });

  it('o que a tela mostrou se confere inteiro: o papel, o que falta, o que fica de fora e o texto', () => {
    const { b: p } = montada('procon');
    const visto = oVisto(p, { vendas: 'a', notas: 'b' }, 'oi');
    expect(oVisto(p, { notas: 'b', vendas: 'a' }, 'oi')).toBe(visto);
    const outros = [oVisto(p, { vendas: 'a', notas: 'c' }, 'oi'), oVisto(p, { vendas: 'a', notas: 'b' }, 'olá'), oVisto({ ...p, fora: [] }, { vendas: 'a', notas: 'b' }, 'oi'), oVisto(montada('procon', { tirados: ['vendas'] }).b, { vendas: 'a', notas: 'b' }, 'oi')];
    expect(new Set([visto, ...outros]).size).toBe(5);
  });
});

describe('o texto que a página do link mostra', () => {
  it('vai como a pessoa o deixou; mandando só o que é novo, a primeira linha diz o quê', () => {
    expect(textoNaPagina('Segue a pasta.', null, 6000)).toBe('Segue a pasta.');
    const novos = [{ chave: 'fotos', nome: 'Fotos da visita', como: 'novo' }, { chave: CUIDADOS, nome: 'O que falta e os cuidados', como: 'mudou' }] as const;
    expect(textoNaPagina('Segue.', novos, 6000)).toBe('Desta vez vai só o que é novo: fotos da visita e o que falta e os cuidados.\n\nSegue.');
    expect(textoNaPagina('Segue.', [{ chave: TEXTO, nome: 'O texto', como: 'mudou' }], 6000)).toBe('Desta vez mudou só o texto.\n\nSegue.');
  });
  it('comprido demais, ele para numa linha inteira e diz onde continua', () => {
    const t = textoNaPagina(Array.from({ length: 400 }, (_, i) => `- Linha ${i + 1} do texto`).join('\n'), null, 1000);
    expect(t.length).toBeLessThanOrEqual(1000);
    expect(t).toMatch(/- Linha \d+ do texto\n\n\[Continua no arquivo, em "O texto"\.\]$/);
  });
});

describe('as gavetas da pasta, com os números do desenho', () => {
  const doDesenho = (k: 'temp' | 'bebidas' | 'compras') => daPastaNoDesenho<any>(`(function () { try { return gavI('${k}'); } catch (e) { return null; } })()`);
  const gaveta = (qual: 'temperaturas' | 'vendas' | 'notas', id: Papel = qual === 'temperaturas' ? 'vigi' : 'procon', mudar = {}, fatos = {}) => { const { m, b } = montada(id, mudar, fatos); return aGaveta(qual, m, b)!; };

  it('as temperaturas: quantas de quantas, os brancos com o dia, cada vez fora da faixa e quem mediu', () => {
    // O protótipo monta a gaveta com as peças da página: as frases dela estão escritas aqui, e os números saem do script dele.
    expect(doDesenho('temp')).toBeNull();
    const g = gaveta('temperaturas');
    expect(g).toMatchObject({ titulo: 'Temperaturas: câmara fria', sub: 'Loja Norte · de 01/03 a 06/04', topo: { tom: 'warn', titulo: '108 de 111 medidas' }, baixar: 'Baixar a planilha' });
    expect(g.partes.map((p) => p.titulo)).toEqual(['Em branco', 'Fora da faixa', 'Quem mediu']);
    expect(g.partes[0].linhas).toEqual([expect.objectContaining({ nome: 'Câmara fria, às 23:00', sub: `Em ${DOS.temp.brancos.map((d) => `${d.slice(8)}/${d.slice(5, 7)}`).join(', ').replace(/, ([^,]*)$/, ' e $1')}` })]);
    expect(g.partes[0].dica).toBe('Todas de domingo. Vale pôr a medida na tarefa de quem está na loja nessa hora.');
    expect(g.partes[1].linhas.map((l) => l.chip?.texto)).toEqual(DOS.temp.fora.map((f) => `${f[2]} °C`));
    expect(g.partes[1].linhas[1].sub).toContain('Às 15:20 marcava 4 °C');
    expect(g.partes[2].texto).toMatch(/^Sofia, Luana e Diego\./);
  });

  it('sem branco e sem nada fora da faixa, a gaveta diz isso; sem medida nenhuma pedida, não há o que baixar', () => {
    const t = (pastaDoDesenho('vigi').fatos.temperaturas as any).v;
    const g = gaveta('temperaturas', 'vigi', {}, { temperaturas: { v: { ...t, brancos: [], foras: [], pedidas: 0, feitas: 0, mediram: [] } } });
    expect([g.topo.tom, g.partes.map((p) => p.texto), g.baixar]).toEqual(['ok', ['Nenhuma medida ficou em branco.', 'Nenhuma medida ficou fora da faixa.', 'Ninguém mediu nestes dias.'], null]);
  });

  it('os destilados: cada mês e o total em doses, e como foi contado', () => {
    const g = gaveta('vendas');
    expect(g.topo).toMatchObject({ titulo: '1.266 doses em 3 meses', texto: 'Salão e entrega juntos. Sem nome de cliente e sem valor.' });
    const [tabela] = g.partes;
    expect(tabela.tabela!.colunas).toEqual(['Bebida', 'Janeiro', 'Fevereiro', 'Março', 'Total']);
    expect(tabela.tabela!.linhas.map((l) => l.celulas)).toEqual(DOS.beb.map((b) => [b.n, ...b.v.map(String), String(b.v.reduce((s, x) => s + x, 0))]));
    expect(g.partes[1].texto).toBe('Pelo que cada venda levou da garrafa, com a ficha técnica do dia. Cachaça: dose de 0,05 garrafa. Vodca: dose de 0,05 garrafa. Gin: dose de 0,067 garrafa. Pedido cancelado não entra.');
  });

  it('as notas: as quatro com nota, a compra sem nota com o que se perguntou, e a conta com a diferença do gin', () => {
    const g = gaveta('notas', 'procon', { pediuTirar: ['sem'] });
    expect(g.topo).toEqual({ tom: 'warn', titulo: '2 garrafas de gin sem nota', texto: 'As outras compras têm nota: 68 garrafas.' });
    const [notas, conta] = g.partes;
    expect(notas.linhas).toHaveLength(DOS.notas.length + 1);
    expect(notas.linhas.at(-1)).toMatchObject({ id: 'sem', nome: 'Sem nota, sábado, 13/02', pediu: true, chip: { tom: 'warn', texto: 'Falta' }, peca: null });
    expect(notas.linhas[0]).toMatchObject({ pediu: null, peca: expect.stringMatching(/^n\d+$/) });
    expect(conta.tabela!.colunas).toEqual(['Bebida', 'Tinha em 01/01', 'Comprou com nota', 'Vendeu', 'Deveria ter', 'Contou em 31/03']);
    expect(conta.tabela!.linhas.map((l) => l.celulas.slice(1).map((x) => Number(x.replace('.', ''))))).toEqual(
      daPastaNoDesenho('BEB.map(function (b, i) { return [b.ini, comprou(i) * porGarrafa(b), vendeu(b), deveria(i), b.cont]; })'),
    );
    expect(conta.frases).toEqual(['Gin: sobram 29 doses. É quase o que veio sem nota: 30 doses.']);
    // Todas com nota: a gaveta diz.
    const tudo = (pastaDoDesenho('procon').fatos.notas as any).v;
    expect(gaveta('notas', 'procon', {}, { notas: { v: { ...tudo, notas: tudo.notas.filter((n: any) => n.numero) } } }).topo).toEqual({ tom: 'ok', titulo: '4 notas, 68 garrafas', texto: 'Todas as compras destes dias têm nota.' });
  });

  it('a peça que não respondeu não tem gaveta', () => {
    const { m, b } = montada('vigi', {}, { temperaturas: { nao: 'nao_li' } });
    expect(aGaveta('temperaturas', m, b)).toBeNull();
    expect(aGaveta('vendas', m, b)).toBeNull();
  });
});

describe('o número da nota e o CNPJ com letras', () => {
  const COM_LETRAS = `35260412ABC34501DE3555001${'000004512'}1${'12345678'}0`;
  const SO_NUMEROS = `35260412345678000195550010000004511${'12345678'}0`.slice(0, 44);
  it('a chave colada no campo do número vira o número dela, com letra ou sem', () => {
    expect(COM_LETRAS).toHaveLength(44);
    expect(numeroEChave(COM_LETRAS, null)).toEqual({ numero: '4512', chave: COM_LETRAS });
    expect(numeroEChave(COM_LETRAS.toLowerCase().replace(/(.{4})/g, '$1 '), null)).toEqual({ numero: '4512', chave: COM_LETRAS });
    expect(numeroEChave(SO_NUMEROS, null)).toMatchObject({ chave: SO_NUMEROS });
    // Guardada na entrada do destilado, ela dá o número quando ninguém escreveu; e o escrito vence.
    expect(numeroEChave(null, COM_LETRAS)).toEqual({ numero: '4512', chave: COM_LETRAS });
    expect(numeroEChave('8812', COM_LETRAS)).toEqual({ numero: '8812', chave: COM_LETRAS });
    expect(numeroEChave(null, null)).toEqual({ numero: null, chave: null });
  });
  it('duas entradas da mesma nota se juntam', () => {
    const e = { id: 'm1', dia: '2027-02-01', itemId: 'i1', item: 'Gin', unidade: 'garrafa', destilado: true, quantidade: 2, doc: 'd1', nota: COM_LETRAS, chave: null, fornecedorId: 'f1', fornecedor: 'Bebidas do Porto', cnpj: '12ABC34501DE35', lancou: 'Marina', foto: null };
    const [n, ...resto] = emNotas([e, { ...e, id: 'm2', quantidade: 3 }]);
    expect(resto).toEqual([]);
    expect(n).toMatchObject({ numero: '4512', cnpj: '12ABC34501DE35', itens: [{ itemId: 'i1', quantidade: 5 }] });
  });
});

describe('a história da pasta', () => {
  const diz = (tipo: PassoDaPasta, detalhe: Record<string, unknown> = {}) => dizerPasso({ tipo, detalhe }, 'Você', HOJE);
  it('diz cada passo sem nome de cliente nem o que o papel escreve', () => {
    expect([
      diz('tirou', { chave: 'curso' }), diz('pos', { chave: 'licencas:abc' }), diz('pediu_tirar'), diz('pediu_tirar', { desistiu: true }), diz('dias', { de: '2027-01-01', ate: '2027-03-31' }), diz('dias'), diz('texto'),
      diz('texto', { voltou: true }), diz('liberou', { campos: ['nome', 'telefone'] }), diz('mandou', { nomes: 'Dr. Reis', papeis: 4 }), diz('mandou', { nomes: 'Dr. Reis', papeis: 1, soONovo: true }),
      diz('mandou', { nomes: 'Dr. Reis', papeis: 0, soONovo: true }), diz('baixou'), diz('baixou', { chave: 'clientes' }),
    ]).toEqual([
      'Você tirou da pasta: Curso de quem mexe com comida', 'Você pôs na pasta: uma linha de "Licenças e comprovantes"', 'Você perguntou se dá para tirar uma compra da conta. Ela continua, e a pergunta vai com a pasta',
      'Você desistiu da pergunta sobre uma compra', 'Você mudou os dias da pasta: janeiro a março', 'Você voltou aos dias que o papel pede', 'Você mudou o texto da pasta', 'Você voltou ao texto do Regem',
      'Você liberou dado de cliente só para este papel: nome e telefone', 'Você mandou a pasta, com 4 papéis, para Dr. Reis', 'Você mandou só o que é novo na pasta, 1 papel, para Dr. Reis',
      'Você mandou só o que mudou no texto e no que falta, para Dr. Reis', 'Você baixou a pasta', 'Você abriu na pasta: Dados de cliente',
    ]);
  });
  it('na gaveta do papel entram só a liberação, o envio e o que se baixou', () => {
    expect([...NA_GAVETA].sort()).toEqual(['baixou', 'liberou', 'mandou']);
    const em = new Date('2027-04-08T13:20:00Z');
    expect(contarAPasta([{ tipo: 'baixou', porId: 'eu', porNome: 'Sérgio Lima', detalhe: {}, em }, { tipo: 'texto', porId: 'ela', porNome: 'Sônia Prado', detalhe: {}, em }], { eu: 'eu', fuso: null, hoje: HOJE }))
      .toEqual([{ quando: '08/04, 10:20', texto: 'Você baixou a pasta' }, { quando: '08/04, 10:20', texto: 'Sônia mudou o texto da pasta' }]);
  });
});

describe('o link de quem recebeu', () => {
  const link = { id: 'v1', pessoaId: null, nome: 'Dr. Reis', situacao: 'mandado', frase: null, mandadoEm: '2027-04-08T13:20:00Z', em: '2027-04-08T13:20:00Z', porNome: 'Sérgio', valeAte: '2027-04-18', vale: true, parado: null, abriuEm: null, recebeuEm: null, pediuOutroEm: null } as const;
  const diz = (mudar: Record<string, unknown> = {}) => { const { tom, rotulo, texto } = dizerOLink({ ...link, ...mudar } as any, { fuso: null, hoje: HOJE }); return [tom, rotulo, texto]; };
  it('diz até onde ele chegou, e o que fazer quando parou', () => {
    const em = '2027-04-08T14:05:00Z';
    expect(diz()).toEqual(['info', 'Mandado', 'Em 08/04, 10:20. Ainda não abriu.']);
    expect(diz({ abriuEm: em })[1]).toBe('Abriu');
    expect(diz({ abriuEm: em, recebeuEm: em })[1]).toBe('Confirmou');
    expect(diz({ situacao: 'saindo', frase: null })).toEqual(['warn', 'Saindo', 'O e-mail ainda não saiu.']);
    expect(diz({ situacao: 'nao_saiu', frase: 'O e-mail não saiu: o endereço não existe.' })).toEqual(['crit', 'Não saiu', 'O e-mail não saiu: o endereço não existe.']);
    expect(diz({ pediuOutroEm: em })).toEqual(['warn', 'Pediu outro link', expect.stringContaining('Mande a pasta de novo.')]);
    expect(diz({ parado: 'erros', vale: false })[1]).toBe('O link parou');
    expect(diz({ vale: false })).toEqual(['warn', 'Não abre mais', 'Ninguém abriu a tempo. Mande a pasta de novo.']);
  });
  it('"mandado" só com a entrega registrada; o que ainda está saindo diz para quem', () => {
    const l = (nome: string, situacao: string, frase: string | null = null) => ({ nome, situacao, frase }) as any;
    expect(comoSaiu([l('Dr. Reis', 'mandado')], 'Dr. Reis', true)).toEqual({ feito: 'Mandado para Dr. Reis. A conta só para com o protocolo.', pendente: false });
    expect(comoSaiu([l('Dr. Reis', 'mandado')], 'Dr. Reis', false).feito).toBe('Mandado para Dr. Reis.');
    expect(comoSaiu([l('Dr. Reis', 'saindo')], 'Dr. Reis', true)).toEqual({ feito: 'O e-mail ainda não saiu.', pendente: true });
    expect(comoSaiu([l('Rita', 'mandado'), l('Ivo', 'nao_saiu', 'O e-mail não saiu.')], 'Rita e Ivo', true)).toEqual({ feito: 'Mandado para Rita. Falta Ivo: o e-mail não saiu.', pendente: true });
    expect(comoSaiu([], 'Dr. Reis', true)).toEqual({ feito: 'O e-mail ainda não saiu.', pendente: true });
  });
});
