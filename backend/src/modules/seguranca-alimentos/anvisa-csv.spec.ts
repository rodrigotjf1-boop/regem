import { camposDoRegistro, chaveDoProduto, diaDaLista, LeitorDaAnvisa, ListaRecusada, textoLimpo, type ListaLida } from './anvisa-csv';
import { CABECALHO, linha, lista, remedio } from './lista-da-anvisa.teste-spec';

// A LEITURA DA LISTA PÚBLICA DA ANVISA, provada num recorte INVENTADO com tudo o que o arquivo de verdade tem de difícil. Nenhum produto,
// marca, empresa ou processo daqui existe. O "hoje" é passado à mão: nada depende do dia em que o teste roda.

const HOJE = '2027-01-19';

/** `emPedacos`: o tamanho de cada pedaço em bytes — a leitura não pode depender de onde o corte cai. */
function ler(texto: string, { emPedacos = 0, codificacao = 'latin1' as BufferEncoding, antes = null as number | null, teto = undefined as number | undefined } = {}): ListaLida {
  const b = Buffer.from(texto, codificacao);
  const leitor = new LeitorDaAnvisa(HOJE, teto);
  for (let i = 0; i < b.length; i += emPedacos || b.length) leitor.escrever(b.subarray(i, i + (emPedacos || b.length)));
  return leitor.terminar(antes);
}
const motivoDe = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ListaRecusada) return e.motivo;
    throw e;
  }
  return 'leu';
};

describe('A lista pública da Anvisa', () => {
  test('só o recolhimento de alimento dos últimos 24 meses, com o acento certo e a data do mês antes do dia', () => {
    const r = ler(
      lista(
        linha(),
        remedio(),
        linha({ processo: '25351000222202612', produto: 'ORÉGANO, MARCA CAMPO FINO', dia: '12/16/2026 00:00:00', empresa: '' }),
        linha({ produto: 'BISCOITO SEM RECOLHIMENTO', acao: 'Suspensão', medida: 'Suspensão: Fabricação.' }),
        linha({ produto: 'AZEITE DE TRÊS ANOS ATRÁS', dia: '01/18/2024 00:00:00' }),
        linha({ produto: 'AZEITE DO ÚLTIMO DIA GUARDADO', dia: '01/19/2025 00:00:00', processo: '25351000333202501' }),
        linha({ produto: 'AZEITE DA VÉSPERA', dia: '01/18/2025 00:00:00', processo: '25351000333202501' }),
      ),
    );
    expect(r.registros).toBe(7);
    expect(r.avisos.map((a) => [a.produto, a.publicadoEm])).toEqual([
      ['PIMENTA-DO-REINO MOÍDA, MARCA SABOR DA SERRA', '2027-01-18'],
      ['ORÉGANO, MARCA CAMPO FINO', '2026-12-16'],
      ['AZEITE DO ÚLTIMO DIA GUARDADO', '2025-01-19'],
    ]);
    expect(r.avisos[0]).toEqual({
      processo: '25351000111202701', produto: 'PIMENTA-DO-REINO MOÍDA, MARCA SABOR DA SERRA', chave: 'pimenta do reino moida marca sabor da serra',
      empresa: 'SABOR DA SERRA ALIMENTOS INVENTADOS', medida: 'Proibição: Recolhimento: Comercialização. Distribuição. Uso.', risco: 'Risco I', publicadoEm: '2027-01-18',
    });
    // Sem a empresa investigada, a do cadastro.
    expect(r.avisos[1].empresa).toBe('AGÊNCIA');
  });

  test('a medida em que o recolhimento só aparece na lista de ações também conta, e uma linha por ação e atividade vira um aviso só', () => {
    const r = ler(
      lista(
        linha({ acao: 'Proibição', atividade: 'Comercialização' }),
        linha({ acao: 'Proibição', atividade: 'Uso' }),
        linha({ acao: 'Recolhimento', atividade: 'Voluntário' }),
        // O mesmo produto escrito com outra caixa e outro sinal, no mesmo processo.
        linha({ produto: 'Pimenta do reino moida - marca Sabor da Serra' }),
        // O mesmo produto noutro processo é outro aviso.
        linha({ processo: '25351000444202701' }),
      ),
    );
    expect(r.avisos.map((a) => a.processo)).toEqual(['25351000111202701', '25351000444202701']);
  });

  test('publicada de novo no mesmo processo, vale a data mais nova', () => {
    const r = ler(lista(linha({ dia: '11/03/2026 00:00:00' }), linha({ dia: '01/12/2027 00:00:00' }), linha({ dia: '12/01/2026 00:00:00' })));
    expect(r.avisos.map((a) => a.publicadoEm)).toEqual(['2027-01-12']);
  });

  test('ponto e vírgula, aspas e quebra de linha dentro do texto, cortado em qualquer pedaço', () => {
    const texto = lista(
      linha({ produto: 'MOLHO "DA CASA"; PICANTE, MARCA TESTE UM', todos: 'MOLHO "DA CASA"; PICANTE, MARCA TESTE UM.\nSEGUNDA LINHA; COM "ASPAS".\r\nTERCEIRA' }),
      remedio(),
      linha({ processo: '25351000555202701', produto: 'QUEIJO &amp; CIA &#39;ESPECIAL&#39;,&nbsp;MARCA   TESTE DOIS' }),
    );
    const inteiro = ler(texto);
    expect(inteiro.avisos.map((a) => a.produto)).toEqual(['MOLHO "DA CASA"; PICANTE, MARCA TESTE UM', "QUEIJO & CIA 'ESPECIAL', MARCA TESTE DOIS"]);
    expect(inteiro.registros).toBe(3);
    for (const emPedacos of [1, 7, 64, 333]) expect(ler(texto, { emPedacos })).toEqual(inteiro);
  });

  test('o arquivo que passar a vir em UTF-8, com a marca do começo, é lido igual', () => {
    const texto = lista(linha(), linha({ processo: '25351000222202612', produto: 'ORÉGANO, MARCA CAMPO FINO' }));
    expect(ler(`\ufeff${texto}`, { codificacao: 'utf8' })).toEqual(ler(texto));
  });

  test('a aspa perdida estraga um registro, não os que vêm depois', () => {
    const boa = (n: number) => linha({ processo: `2535100060${n}202701`, produto: `PRODUTO ${n}, MARCA TESTE` });
    const estragada = linha({ processo: '25351000777202701' }).replace('"Alimento"', '"Alimento');
    const r = ler(lista(boa(1), boa(2), estragada, boa(3), boa(4), boa(5)));
    expect(r.avisos.map((a) => a.produto)).toEqual([1, 2, 3, 4, 5].map((n) => `PRODUTO ${n}, MARCA TESTE`));
    expect(r.registros).toBe(6);
  });

  test('o nome cortado na origem é completado, porque a marca vem no fim', () => {
    const longo = `SUPLEMENTO INVENTADO DE NOME MUITO COMPRIDO ${'COM MAIS UM PEDAÇO '.repeat(4)}MARCA NO FIM DO NOME`;
    const r = ler(lista(linha({ produto: longo.slice(0, 100), todos: `OUTRO PRODUTO. ${longo}. MAIS UM, MARCA OUTRA. ` }), linha({ produto: '', todos: 'SÓ NO CAMPO DE TODOS, MARCA X', processo: '25351000888202701' })));
    expect(r.avisos.map((a) => a.produto)).toEqual([longo, 'SÓ NO CAMPO DE TODOS, MARCA X']);
  });

  describe('a lista que não prova nada é recusada inteira', () => {
    const boa = lista(linha(), linha({ processo: '25351000222202612' }), remedio());

    test('vazia, só com o cabeçalho ou só com linhas em branco', () => {
      expect(motivoDe(() => ler(''))).toBe('vazio');
      expect(motivoDe(() => ler('\r\n\r\n'))).toBe('vazio');
      expect(motivoDe(() => ler(`${CABECALHO}\r\n`))).toBe('vazio');
    });

    test('a página de erro do site no lugar dela', () => {
      expect(motivoDe(() => ler('<!DOCTYPE html>\n<html><body>Serviço indisponível; tente "mais tarde".</body></html>\n'))).toBe('formato');
      expect(motivoDe(() => ler('<html lang="pt>'))).toBe('formato');
    });

    test('cortada no meio de um registro, com as aspas abertas ou fechadas, em alimento ou em remédio', () => {
      const inteira = lista(linha(), linha({ processo: '25351000222202612' }));
      const ultima = remedio();
      expect(motivoDe(() => ler(inteira + ultima))).toBe('leu');
      for (const ate of [ultima.length - 30, ultima.indexOf('"Medic') + 4, ultima.indexOf('"Medic') + 14]) expect(motivoDe(() => ler(inteira + ultima.slice(0, ate)))).toBe('cortado');
      const alimento = linha({ processo: '25351000888202701' });
      expect(motivoDe(() => ler(inteira + alimento.slice(0, alimento.length - 24)))).toBe('cortado');
    });

    test('muito menor que a última; um pouco menor ainda vale', () => {
      expect(motivoDe(() => ler(boa, { antes: 4 }))).toBe('encolheu');
      expect(motivoDe(() => ler(boa, { antes: 3 }))).toBe('leu');
      expect(motivoDe(() => ler(lista(...Array.from({ length: 9 }, () => linha())), { antes: 11 }))).toBe('leu');
    });

    test('sem a coluna que decide, sem nenhum alimento, sem nenhum recolhimento ou com a data de outro jeito', () => {
      expect(motivoDe(() => ler(boa.replace('ACAO_ATIVIDADE;', 'OUTRA_COISA;')))).toBe('formato');
      expect(motivoDe(() => ler(lista(remedio(), remedio())))).toBe('formato');
      expect(motivoDe(() => ler(lista(linha({ acao: 'Suspensão', medida: 'Suspensão: Uso.' }))))).toBe('formato');
      expect(motivoDe(() => ler(lista(linha({ dia: '2027-01-18' }), linha({ dia: '18/01/2027 00:00:00' }))))).toBe('formato');
    });

    test('maior que o teto', () => {
      expect(motivoDe(() => ler(boa, { teto: 500 }))).toBe('tamanho');
    });
  });
});

describe('Os campos', () => {
  test('o registro repartido: ponto e vírgula protegido, aspa dobrada, campo vazio e aspa que não fecha', () => {
    expect(camposDoRegistro('1;"a;b";"diz ""oi""";;fim')).toEqual(['1', 'a;b', 'diz "oi"', '', 'fim']);
    expect(camposDoRegistro('1;"a;b')).toEqual(['1']);
    expect(camposDoRegistro('')).toEqual(['']);
  });

  test('a data: o mês vem antes, e o dia tem de existir', () => {
    expect(diaDaLista('02/01/2027 00:00:00')).toBe('2027-02-01');
    for (const t of ['13/01/2027 00:00:00', '02/30/2027', '2027-02-01', '2/1/2027', '', undefined]) expect(diaDaLista(t)).toBeNull();
  });

  test('o texto limpo não carrega marca de página nem letra de controle, e a chave não tem acento, caixa nem sinal', () => {
    expect(textoLimpo('  A&amp;B\u0000\u202e  C &#8211; D &ordm; &naoexiste; ', 60)).toBe('A&B C – D º &naoexiste;');
    expect(textoLimpo('abc def', 4)).toBe('abc');
    expect(chaveDoProduto('PIMENTA-DO-REINO  MOÍDA, Marca "X"')).toBe('pimenta do reino moida marca x');
  });
});
