import { abaixoDeZero, comValor, leituraQueVale, naVirada, totalDaContagem, type Leitura, type Movimento } from './pacote.contagem';
import { comACorrecao, efeitoDe, oQueMudou, type LinhaGuardada } from './pacote.correcao';
import { filtrarPartes, O_QUE_VAI_DE_FABRICA, partesDe, partesDoMes, PARTES, semQuemReceba, situacaoDaParte, type LinhaDaLista } from './pacote.partes';
import { aindaCompara, cobrancaDevida, dasVence, diaDeCobrar, diaDoAviso, folhaFecha, janelaDaContagem, jaNaoCompara, mesAMontar, mesFechado, ultimoDiaDoMes, valeAte } from './pacote.prazos';
import { aSoma, type DoCanal } from './pacote.soma';
import { comoChamarCada, diasJuntos, emQueDias, mesComAno, nomesDeArquivo, quandoFoi, quantos } from './pacote.textos';
import { CANAIS, CENTRO, NORTE, SEM_NOTA } from './pacote.exemplo.teste-spec';

describe('as 11 partes: dezembro contra os outros meses', () => {
  const fabrica = { ...O_QUE_VAI_DE_FABRICA };
  it('dezembro de 2026 leva as onze', () => expect(partesDoMes('2026-12', fabrica)).toEqual([...PARTES]));
  it('novembro não leva a contagem, o que não caiu nem a jornada', () =>
    expect(partesDoMes('2026-11', fabrica)).toEqual(['emitidas', 'compra', 'vendas', 'bebida', 'extrato', 'ponto', 'gorjeta', 'equipe']));
  it('a partir de janeiro de 2027 a bebida separada acaba junto com o PIS e a Cofins', () =>
    expect(partesDoMes('2027-01', fabrica)).toEqual(['emitidas', 'compra', 'vendas', 'extrato', 'ponto', 'gorjeta', 'equipe']));
  it('dezembro de 2027 tem a contagem, e o regime de caixa já não existe', () =>
    expect(partesDoMes('2027-12', fabrica)).toEqual(['emitidas', 'compra', 'vendas', 'estoque', 'extrato', 'ponto', 'gorjeta', 'equipe']));
  it('quem apura pela competência não manda o que não caiu; quem não disse, manda', () => {
    expect(partesDoMes('2026-12', { ...fabrica, regime: 'competencia' })).not.toContain('areceber');
    expect(partesDoMes('2026-12', { ...fabrica, regime: 'caixa' })).toContain('areceber');
    expect(partesDoMes('2026-12', { ...fabrica, regime: 'nao_sei' })).toContain('areceber');
  });
  it('o que o presidente desligou não vai; as outras vão sempre', () =>
    expect(partesDoMes('2026-11', { compra: false, bebida: false, extrato: false, ponto: false, regime: 'nao_sei' })).toEqual(['emitidas', 'vendas', 'gorjeta', 'equipe']));

  it('quem cuida só do fiscal não recebe a folha, e o contrário também', () => {
    expect(partesDe('fiscal', PARTES)).toEqual(['emitidas', 'compra', 'vendas', 'bebida', 'estoque', 'areceber', 'extrato']);
    expect(partesDe('folha', PARTES)).toEqual(['ponto', 'gorjeta', 'equipe', 'jornada']);
    expect(partesDe('tudo', PARTES)).toEqual([...PARTES]);
    expect(semQuemReceba(PARTES, [{ cuida: 'fiscal' }])).toEqual(['ponto', 'gorjeta', 'equipe', 'jornada']);
    expect(semQuemReceba(PARTES, [{ cuida: 'fiscal' }, { cuida: 'folha' }])).toEqual([]);
  });

  it('a situação sai de uma função só', () => {
    const antes = { ligada: true, faltas: 0, mandada: false, recebida: false, mudou: false };
    expect(situacaoDaParte(antes)).toBe('pronta');
    expect(situacaoDaParte({ ...antes, faltas: 1 })).toBe('falta');
    expect(situacaoDaParte({ ...antes, ligada: false })).toBe('desligada');
    expect(situacaoDaParte({ ...antes, mandada: true })).toBe('mandada');
    // Depois de mandada, o que faltava já não conta: foi dito ao contador.
    expect(situacaoDaParte({ ...antes, mandada: true, faltas: 2, recebida: true })).toBe('recebida');
    expect(situacaoDaParte({ ...antes, mandada: true, recebida: true, mudou: true })).toBe('mudou');
  });

  it('a lista: o que pede alguém vem primeiro, e a contagem é a da busca, sem o filtro de situação', () => {
    const L: LinhaDaLista[] = PARTES.map((id) => ({ id, vai: id === 'compra' ? ['64 notas', 'Cupons de atacarejo'] : ['', ''], situacao: ['extrato', 'ponto'].includes(id) ? 'falta' : 'pronta' }));
    const tudo = filtrarPartes(L, { situacao: 'todas', busca: '', lado: null });
    expect(tudo.linhas.slice(0, 3).map((l) => l.id)).toEqual(['extrato', 'ponto', 'emitidas']);
    expect(tudo.contagens).toMatchObject({ todas: 11, falta: 2, pronta: 9, mandada: 0 });
    const falta = filtrarPartes(L, { situacao: 'falta', busca: '', lado: 'folha' });
    expect(falta.linhas.map((l) => l.id)).toEqual(['ponto']);
    expect(falta.contagens).toMatchObject({ todas: 4, falta: 1, pronta: 3 });
    expect(filtrarPartes(L, { situacao: 'todas', busca: 'ATACAREJO', lado: null }).linhas.map((l) => l.id)).toEqual(['compra']);
    expect(filtrarPartes(L, { situacao: 'todas', busca: 'não recebido', lado: null }).linhas.map((l) => l.id)).toEqual(['areceber']);
  });
});

describe('os dias do pacote', () => {
  it('monta no dia escolhido, às 7:00, e continua devendo até o mês virar', () => {
    expect(mesAMontar({ dia: '2027-01-01', hora: '06:59' }, 1)).toBeNull();
    expect(mesAMontar({ dia: '2027-01-01', hora: '07:00' }, 1)).toBe('2026-12');
    expect(mesAMontar({ dia: '2027-01-02', hora: '23:00' }, 3)).toBeNull();
    expect(mesAMontar({ dia: '2027-01-19', hora: '00:10' }, 3)).toBe('2026-12');
    expect(mesFechado('2027-03-01')).toBe('2027-02');
    expect(ultimoDiaDoMes('2027-02')).toBe('2027-02-28');
  });
  it('o aviso espera o primeiro dia com expediente: 01/01/2027 é feriado e cai na sexta', () => {
    expect(diaDoAviso('2027-01-01')).toBe('2027-01-04');
    expect(diaDoAviso('2027-02-02')).toBe('2027-02-02');
  });
  it('a folha e o DAS são os da agenda de impostos', () => {
    expect(folhaFecha('2026-12')).toBe('2027-01-15');
    expect(dasVence('2026-12')).toBe('2027-01-20');
  });
  it('o link vale até o dia escolhido, e a comparação para no dia 20', () => {
    expect(valeAte('2027-01-05', 7)).toBe('2027-01-12');
    expect(aindaCompara('2026-12', '2027-01-20')).toBe(true);
    expect(aindaCompara('2026-12', '2027-01-21')).toBe(false);
    expect(['2026-12-31', '2027-01-01', '2027-01-20', '2027-01-21', '2027-02-01'].map(jaNaoCompara)).toEqual(['2026-11', '2026-11', '2026-11', '2026-12', '2026-12']);
    expect(janelaDaContagem('2026-12')).toEqual({ de: '2026-12-31', ate: '2027-01-05' });
  });
  it('cobra em 3 e em 7 dias, uma vez cada; a que ficou para trás não se junta à de hoje', () => {
    const base = { mandadoEm: '2027-01-05', cobranca: '3_e_7' as const, feitas: [] as number[] };
    expect(cobrancaDevida({ ...base, hoje: '2027-01-07' })).toBeNull();
    expect(cobrancaDevida({ ...base, hoje: '2027-01-08' })).toBe(3);
    expect(cobrancaDevida({ ...base, hoje: '2027-01-09', feitas: [3] })).toBeNull();
    expect(cobrancaDevida({ ...base, hoje: '2027-01-12', feitas: [3] })).toBe(7);
    expect(cobrancaDevida({ ...base, hoje: '2027-01-14' })).toBe(7);
    expect(cobrancaDevida({ ...base, hoje: '2027-01-30', feitas: [7] })).toBeNull();
    expect(cobrancaDevida({ ...base, hoje: '2027-01-10', cobranca: '5' })).toBe(5);
    expect(cobrancaDevida({ ...base, hoje: '2027-02-10', cobranca: 'nunca' })).toBeNull();
    expect([diaDeCobrar('2027-01-08'), diaDeCobrar('2027-01-09'), diaDeCobrar('2027-01-10')]).toEqual([true, false, false]);
  });
});

describe('as palavras', () => {
  it('números, meses e dias', () => {
    expect(quantos(8403, 'autorizada', 'autorizadas')).toBe('8.403 autorizadas');
    expect(quantos(1, 'nota', 'notas')).toBe('1 nota');
    expect(mesComAno('2026-12')).toBe('Dezembro de 2026');
    expect(quandoFoi(new Date('2027-01-05T14:21:00Z'), '2027-01-07')).toBe('terça, 05/01, às 11:21');
    expect(diasJuntos(['2026-12-31', '2026-12-30'])).toBe('30 e 31/12');
    expect(diasJuntos(['2026-12-14', '2026-12-21', '2026-12-14'])).toBe('14 e 21/12');
    expect(diasJuntos(['2026-12-31', '2027-01-02'])).toBe('31/12 e 02/01');
    expect(diasJuntos(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])).toBe('01, 02, 03/12 e mais 3 dias');
    expect(emQueDias(['2027-01-02', '2027-01-02'], '2027-01-04')).toBe('em sábado, 02/01');
    expect(emQueDias(['2027-01-03', '2027-01-02'], '2027-01-04')).toBe('de 02/01 a 03/01');
  });
  it('duas pessoas com o mesmo primeiro nome vão com o nome inteiro', () => {
    const chamar = comoChamarCada([{ id: 'a', nome: 'Ana Souza' }, { id: 'b', nome: 'ána Lima' }, { id: 'c', nome: 'Rita Moraes' }]);
    expect([chamar('a'), chamar('b'), chamar('c')]).toEqual(['Ana Souza', 'ána Lima', 'Rita']);
  });
  it('o nome de cada loja no arquivo, sem repetir', () => {
    const m = nomesDeArquivo([{ id: '1', nome: 'Loja Centro' }, { id: '2', nome: 'Centro' }, { id: '3', nome: 'Praça São João / 2' }, { id: '4', nome: 'Loja' }]);
    expect([...m.values()]).toEqual(['centro', 'centro-2', 'praca-sao-joao-2', 'loja']);
  });
  it('o nome da loja nunca vira caminho, nome que o Windows recusa nem a pasta de outra loja', () => {
    const nomes = ['../../etc', 'C:\\Windows', 'Loja Con', 'aux', 'Centro 2', 'CENTRO', 'Centro.', ' centro ', 'Loja LPT1', '...', '寿司', 'x'.repeat(80), 'x'.repeat(90)];
    const L = [...nomesDeArquivo(nomes.map((nome, i) => ({ id: String(i), nome }))).values()];
    expect(L).toEqual([
      'etc', 'c-windows', 'loja-con', 'loja-aux', 'centro-2', 'centro', 'centro-3', 'centro-4', 'loja-lpt1', 'loja', 'loja-2', 'x'.repeat(40), `${'x'.repeat(40)}-2`,
    ]);
    expect(L.every((x) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(x))).toBe(true);
    expect(new Set(L).size).toBe(L.length);
  });
});

describe('a soma bate?', () => {
  const formas = [{ forma: 'x', nome: 'Todas', centavos: 34368170 }];
  const mes = { venda: { centavos: 34368170, quantos: 8416 }, canais: CANAIS, formas, taxaDeServico: 931820, notas: { autorizadas: { centavos: 34313390, quantos: 8403 }, semNota: SEM_NOTA } };

  it('dá os números do protótipo, e bate', () => {
    const s = aSoma(mes);
    expect(s).toMatchObject({
      venda: { centavos: 34368170, quantos: 8416 }, notas: { centavos: 34313390, quantos: 8403 }, semNota: { centavos: 54780, quantos: 13 },
      formas: { centavos: 34368170, bate: true, diferenca: 0 }, notaBate: true, diferencaDaNota: 0, taxaDeServico: 931820,
    });
    expect(s.canais.map((c) => [c.nome, c.venda.centavos, c.venda.quantos])).toEqual([
      ['Balcão e salão', 16946750, 5052], ['Cardápio digital', 4992560, 988], ['iFood', 10221350, 1921], ['99', 2207510, 455],
    ]);
    expect(s.canais.every((c) => c.diferencaDaNota === 0 && c.diferencaDoRecebido === 0)).toBe(true);
    // Os canais explicam a venda inteira.
    expect(s.canais.reduce((t, c) => t + c.venda.centavos, 0)).toBe(s.venda.centavos);
  });

  it('a diferença se mostra no canal dela, e nada se arruma', () => {
    const canais = CANAIS.map((c): DoCanal => (c.lojaId === 'centro' && c.canal === 'ifood' ? { ...c, notas: { ...c.notas, centavos: c.notas.centavos - 1500 }, recebido: c.recebido - 2000 } : c));
    const s = aSoma({ ...mes, canais, formas: [{ ...formas[0], centavos: 34366170 }], notas: { ...mes.notas, autorizadas: { centavos: 34311890, quantos: 8403 } } });
    expect(s.venda.centavos).toBe(34368170);
    expect(s.formas).toEqual({ centavos: 34366170, bate: false, diferenca: -2000 });
    expect([s.notaBate, s.diferencaDaNota]).toEqual([false, 1500]);
    expect(s.canais.filter((c) => c.diferencaDaNota || c.diferencaDoRecebido).map((c) => [c.canal, c.diferencaDaNota, c.diferencaDoRecebido])).toEqual([['ifood', 1500, -2000]]);
  });

  it('sem a emissão ligada não há nota para comparar, e nada vira zero', () =>
    expect(aSoma({ ...mes, notas: null })).toMatchObject({ notas: null, semNota: null, notaBate: null, diferencaDaNota: null }));
});

describe('a contagem de 31/12 feita depois da virada', () => {
  const em = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);
  const virada = em('2027-01-01', '00:00');
  const leitura = (dia: string, hora: string, contado: number): Leitura => ({ itemId: 'x', contado, dia, em: em(dia, hora) });
  const mov = (tipo: Movimento['tipo'], quantidade: number, dia: string, hora = '12:00', itemId = 'x'): Movimento => ({ itemId, tipo, quantidade, dia, em: em(dia, hora) });

  it('contado no dia 2: devolve o que saiu e tira o que entrou desde a virada', () => {
    const r = naVirada(leitura('2027-01-02', '10:00', 30), [mov('entrada', 20, '2027-01-01'), mov('saida', 6, '2027-01-01'), mov('saida', 1.5, '2027-01-02', '09:00')], '2026-12-31');
    expect(r).toEqual({ quantidade: 17.5, entrou: 20, saiu: 7.5 });
  });
  it('o que aconteceu depois da hora da contagem não conta, nem o que é de antes da virada, nem o de outro item', () => {
    const r = naVirada(leitura('2027-01-02', '10:00', 30), [
      mov('saida', 5, '2027-01-02', '10:01'), mov('entrada', 9, '2027-01-03'), mov('entrada', 7, '2026-12-31', '23:00'), mov('saida', 4, '2027-01-01', '12:00', 'outro'),
    ], '2026-12-31');
    expect(r).toEqual({ quantidade: 30, entrou: 0, saiu: 0 });
  });
  it('a nota do dia 1º digitada no dia 3 já estava na prateleira contada no dia 2', () => {
    const tarde: Movimento = { itemId: 'x', tipo: 'entrada', quantidade: 12, dia: '2027-01-01', em: em('2027-01-03', '09:00') };
    // A nota de 31/12 digitada depois também estava, e é de antes da virada: não sai.
    const deAntes: Movimento = { ...tarde, dia: '2026-12-31', quantidade: 8 };
    expect(naVirada(leitura('2027-01-02', '10:00', 30), [tarde, deAntes], '2026-12-31').quantidade).toBe(18);
  });
  it('contado ainda no dia 31: soma o que entrou e tira o que saiu até a virada', () => {
    const r = naVirada(leitura('2026-12-31', '18:00', 30), [mov('saida', 4, '2026-12-31', '21:00'), mov('entrada', 2, '2026-12-31', '19:00'), mov('saida', 3, '2026-12-31', '10:00'), mov('saida', 9, '2027-01-01', '00:30')], '2026-12-31');
    expect(r).toEqual({ quantidade: 28, entrou: 2, saiu: 4 });
  });
  it('a conta de décimos não deixa sobra', () => expect(naVirada(leitura('2027-01-02', '10:00', 0.3), [mov('entrada', 0.1, '2027-01-01')], '2026-12-31').quantidade).toBe(0.2));

  it('de várias leituras vale a mais perto da virada, só dentro da janela', () => {
    const janela = { de: '2026-12-31', ate: '2027-01-05' };
    const L = [leitura('2026-12-30', '23:00', 1), leitura('2027-01-05', '10:00', 2), leitura('2027-01-02', '10:00', 3), leitura('2027-01-06', '10:00', 4)];
    expect(leituraQueVale(L, janela, virada)?.contado).toBe(3);
    expect(leituraQueVale([L[0], L[3]], janela, virada)).toBeNull();
    // Contada de novo no mesmo instante: vale a última da lista só quando é mais nova; iguais, fica a primeira.
    expect(leituraQueVale([leitura('2026-12-31', '22:00', 5), leitura('2027-01-01', '02:00', 6)], janela, virada)?.contado).toBe(6);
  });
  it('o que deu menos que zero vai dito e fica fora do total', () => {
    const base = { itemId: 'x', nome: 'Item', unidade: 'un', contado: 1, dia: '2027-01-02', entrou: 0, saiu: 0, deHoje: false };
    const itens = [comValor({ ...base, quantidade: 2.5, custo: 10.33 }), comValor({ ...base, itemId: 'y', quantidade: -1, custo: 50 })];
    expect(itens.map((i) => i.centavos)).toEqual([2583, null]);
    expect([totalDaContagem(itens), abaixoDeZero(itens)]).toEqual([2583, 1]);
  });
});

describe('a correção: só a linha que mudou, com o antes, o depois e o efeito', () => {
  const dia = (p: string, d: string, o: string, saida: string | null, n: LinhaGuardada['n'] = {}, v = 'Dia trabalhado'): LinhaGuardada =>
    ({ c: `${p}|${d}`, p, l: CENTRO.id, o, v, n, b: [['entrada', '13:58'], ...(saida ? [['saida', saida] as [string, string]] : [])] });

  it('a saída da Helena: 22:00 virou 23:00, 1 hora extra a mais, no horário da noite', () => {
    const foi = [dia('helena', '2026-12-20', 'domingo, 20/12', '22:00'), dia('helena', '2026-12-21', 'segunda, 21/12', '22:00', { extra: 0, noite: 0 })];
    const agora = [foi[0], dia('helena', '2026-12-21', 'segunda, 21/12', '23:00', { extra: 60, noite: 60 })];
    expect(oQueMudou('ponto', foi, agora)).toEqual([{
      parte: 'ponto', chave: 'helena|2026-12-21', lojaId: 'centro', pessoaId: 'helena',
      oQue: 'segunda, 21/12', antes: 'Saída às 22:00', depois: 'Saída às 23:00', efeito: '1 hora extra a mais, no horário da noite',
    }]);
  });
  it('a do Bruno, em novembro: 1 hora extra a menos', () => {
    const [m] = oQueMudou('ponto', [dia('bruno', '2026-11-28', 'sábado, 28/11', '23:10', { extra: 60 })], [dia('bruno', '2026-11-28', 'sábado, 28/11', '22:10', { extra: 0 })]);
    expect([m.pessoaId, m.oQue, m.antes, m.depois, m.efeito]).toEqual(['bruno', 'sábado, 28/11', 'Saída às 23:10', 'Saída às 22:10', '1 hora extra a menos']);
  });
  it('a batida que faltava, o dia que não tinha marcação e a falta abonada', () => {
    const foi = [dia('helena', '2026-12-14', 'segunda, 14/12', null, { falta: 0 }), { ...dia('helena', '2026-12-15', 'terça, 15/12', null, { falta: 1 }, 'Falta'), b: [] }];
    const agora = [dia('helena', '2026-12-14', 'segunda, 14/12', '22:00', { extra: 30 }), { ...foi[1], v: 'Dia abonado', n: { falta: 0 } }, dia('bruno', '2026-12-16', 'quarta, 16/12', '20:00', {})];
    expect(oQueMudou('ponto', foi, agora).map((m) => [m.antes, m.depois, m.efeito])).toEqual([
      ['Sem a saída', 'Saída às 22:00', '30 min extras a mais'],
      ['Falta', 'Dia abonado', '1 falta a menos'],
      ['Sem marcação', 'Entrada às 13:58 e Saída às 20:00', null],
    ]);
  });
  it('a linha que entrou, a que saiu e o dinheiro que mudou', () => {
    const foi: LinhaGuardada[] = [{ c: 'a', o: 'Loja Centro, iFood', v: 'R$ 10,00', n: { centavos: 1000 } }, { c: 'b', o: 'Loja Norte, iFood', v: 'R$ 5,00', n: { centavos: 500 } }];
    const agora: LinhaGuardada[] = [{ c: 'a', o: 'Loja Centro, iFood', v: 'R$ 12,50', n: { centavos: 1250 } }, { c: 'z', o: 'Loja Norte, 99', v: 'R$ 1,00', n: { centavos: 100 } }];
    expect(oQueMudou('vendas', foi, agora).map((m) => [m.oQue, m.antes, m.depois, m.efeito])).toEqual([
      ['Loja Centro, iFood', 'R$ 10,00', 'R$ 12,50', 'R$ 2,50 a mais'],
      ['Loja Norte, 99', 'Não estava no pacote', 'R$ 1,00', 'R$ 1,00 a mais'],
      ['Loja Norte, iFood', 'R$ 5,00', 'Não está mais', 'R$ 5,00 a menos'],
    ]);
  });
  it('nada mudou: nenhuma linha', () => {
    const L = [dia('helena', '2026-12-21', 'segunda, 21/12', '22:00', { extra: 10 })];
    expect(oQueMudou('ponto', L, [{ ...L[0], n: { extra: 10, noite: 0 } }])).toEqual([]);
  });
  it('os efeitos juntos e os que não mexem na conta', () => {
    expect(efeitoDe({ extra: 0, noite: 0 }, { extra: 90, noite: 30 })).toBe('1 h 30 min extras a mais e 30 min da noite a mais');
    expect(efeitoDe({ atraso: 1 }, { atraso: 0, falta: 2 })).toBe('2 faltas a mais e 1 atraso a menos');
    expect(efeitoDe({ quantos: 4736 }, { quantos: 4737 })).toBe('1 a mais');
    expect(efeitoDe({ extra: 5 }, { extra: 5 })).toBe('A conta do mês não muda');
    expect(efeitoDe(undefined, undefined)).toBeNull();
  });
  it('depois da correção só a linha corrigida passa a valer; o resto do pacote continua o que foi', () => {
    const foi: LinhaGuardada[] = [{ c: 'a', o: 'A', v: '1' }, { c: 'b', o: 'B', v: '1' }, { c: 's', o: 'S', v: '1' }];
    const agora: LinhaGuardada[] = [{ c: 'a', o: 'A', v: '2' }, { c: 'b', o: 'B', v: '2' }, { c: 'n', o: 'N', v: '1' }];
    expect(comACorrecao(foi, agora, ['a', 's', 'n']).map((l) => `${l.c}${l.v}`)).toEqual(['a2', 'b1', 'n1']);
    expect(oQueMudou('vendas', comACorrecao(foi, agora, ['a', 's', 'n']), agora).map((m) => m.chave)).toEqual(['b']);
  });
  it('a pessoa vai só pelo id: a linha guardada não tem o nome', () => {
    const L = [dia('helena', '2026-12-21', 'segunda, 21/12', '22:00')];
    expect(JSON.stringify(L)).not.toMatch(/Helena|Castro/);
    expect(NORTE.nome).toBe('Loja Norte');
  });
});
