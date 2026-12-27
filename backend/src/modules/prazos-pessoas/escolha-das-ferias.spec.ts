import { somarDias } from '../../common/data';
import { CENTRO, daqui, EQUIPE, HOJE, NORTE, pessoa } from './equipe-do-prototipo.teste-spec';
import { avisoDeFeriasJuntas, dialogoDeCombinar, escolherAsFerias, jeitosDeTirar, semEscolha, type EscolhaDasFerias, type QuemEscolhe } from './escolha-das-ferias';
import { folgasPelaEscala, porqueNao } from './ferias';
import { impedimentosDe } from './gaveta-do-prazo';
import type { FeriasNaEscala } from './ferias-em-aberto';
import type { LojaDosPrazos, PessoaDosPrazos } from './linhas-dos-prazos';
import { janelaDoMovimento, mesesDeMovimento, type VendaDosMeses } from './movimento-dos-meses';

// ESCOLHER A DATA das férias, com a equipe e os números do protótipo (28/12/2026, no Rio). Sem banco.

const PRESIDENTE: QuemEscolhe = { comValores: true, ehPresidente: true, mexe: true };
const GERENTE: QuemEscolhe = { comValores: false, ehPresidente: false, mexe: true };
const escolher = (p: PessoaDosPrazos, comeca: string | null, dias: number | null = null, quem = PRESIDENTE, loja: LojaDosPrazos = CENTRO): EscolhaDasFerias => {
  expect(semEscolha(p, loja)).toBeNull();
  return escolherAsFerias(p, loja, { comeca, dias }, quem);
};
const marcada = (comeca: string, termina: string, combinada: FeriasNaEscala['combinada'] = null): FeriasNaEscala => ({ id: `de-${comeca}`, comeca, termina, combinada });

describe('escolher a data das férias', () => {
  it('antes do dia: os que servem, o primeiro possível e os jeitos de dividir', () => {
    const e = escolher(pessoa('bruno'), null);
    // As folgas dele são segunda e terça: férias começam de quarta a sexta... e nunca nos dois dias antes de um feriado.
    expect(e.servem.map((x) => x.nome)).toEqual(['quarta, 27/01', 'quinta, 28/01', 'sexta, 29/01']);
    expect(e.sobreOsDias).toBe('O papel sai 30 dias antes, por isso o primeiro dia possível é quarta, 27/01/2027.');
    expect(e.jeitos).toEqual([
      { dias: 30, nome: '30 dias de uma vez' }, { dias: 20, nome: '20 agora e 10 depois' }, { dias: 15, nome: '15 agora e 15 depois' },
      { dias: 14, nome: '14 agora e 16 depois' }, { dias: 10, nome: '10 agora e 20 depois' },
    ]);
    expect(e).toMatchObject({ dias: 30, comeca: null, pode: false, datas: [], campo: { min: '2027-01-27', max: '2028-12-27' }, resultado: { tom: 'info', titulo: 'Escolha o dia', texto: 'Toque em um dos dias que servem.' } });
  });

  it('o dia que serve traz as quatro datas e o valor; o gerente, sem o valor', () => {
    const e = escolher(pessoa('bruno'), '2027-01-27');
    expect(e.resultado).toEqual({ tom: 'ok', titulo: 'Pode começar neste dia', texto: 'Os 30 dias cabem no limite, que é 03/03/2027.' });
    expect(e.datas).toEqual([
      { nome: 'Entregar o papel', dia: '2026-12-28', nota: 'Em duas vias, com a assinatura', quando: 'hoje', tom: null },
      { nome: 'Pagar', dia: '2027-01-25', nota: 'Até 2 dias antes, em dia de banco. Cerca de R$ 2.866,67', quando: 'em 28 dias', tom: null },
      { nome: 'Primeiro dia', dia: '2027-01-27', nota: 'quarta', quando: 'em 30 dias', tom: null },
      { nome: 'Volta ao trabalho', dia: '2027-02-26', nota: 'Ou no primeiro dia escalado depois dele', quando: 'em 60 dias', tom: null },
    ]);
    expect([e.pode, e.emDobro]).toEqual([true, 0]);
    const doGerente = escolher({ ...pessoa('bruno'), salario: null }, '2027-01-27', null, GERENTE);
    expect(doGerente.pode).toBe(true);
    expect(JSON.stringify(doGerente)).not.toMatch(/R\$|2\.866/);
  });

  it('o que não serve diz por quê e qual é o próximo: a folga, o feriado, o aviso em cima da hora e o que já está na Escala', () => {
    const bruno = pessoa('bruno');
    expect(escolher(bruno, '2027-01-30').resultado).toEqual({
      tom: 'crit', titulo: 'Sábado, 30/01/2027, não pode', texto: 'Nesse dia, há folga de Bruno dois dias depois. O próximo que serve é quarta, 03/02/2027.',
    });
    expect(escolher(pessoa('elisa'), '2027-04-22').resultado).toMatchObject({ tom: 'crit', titulo: 'Quinta, 22/04/2027, não pode' });
    // Hoje mesmo serviria pela folga, mas o papel sai 30 dias antes.
    expect(escolher(bruno, '2027-01-13').resultado).toEqual({
      tom: 'crit', titulo: 'Não dá tempo do aviso', texto: 'O papel é entregue 30 dias antes. O primeiro dia possível é quarta, 27/01/2027.',
    });
    const com = { ...bruno, naEscala: [marcada('2027-01-28', '2027-02-10', { id: 'f1', periodo: 1 })] };
    expect(escolher(com, '2027-01-27', 10).resultado).toEqual({
      tom: 'crit', titulo: 'Bruno já tem férias nesses dias', texto: 'De 28/01/2027 a 10/02/2027, elas já estão na Escala. O próximo dia que serve é quinta, 11/02/2027.',
    });
    expect(escolher(bruno, '2029-02-07').resultado).toEqual({ tom: 'crit', titulo: 'Esse dia está longe demais', texto: 'Escolha um dia até 27/12/2028.' });
    for (const dia of ['2027-01-30', '2027-01-13', '2029-02-07']) expect(escolher(bruno, dia)).toMatchObject({ pode: false, datas: [], emDobro: 0 });
  });

  it('passou do limite: quantos dias em dobro, e quem combina é o presidente', () => {
    // O papel de Davi já devia ter saído: qualquer data passa do limite.
    const davi = pessoa('davi');
    const antes = escolher(davi, null, null, PRESIDENTE, NORTE);
    expect([antes.servem, antes.sobreOsDias, antes.resultado.texto]).toEqual([
      [], 'O papel tem de sair 30 dias antes. O primeiro dia possível é quarta, 27/01/2027, e uma parte já passa do limite.',
      'Nenhum dia cabe no limite. Escolha no calendário quando elas começam.',
    ]);
    const e = escolher(davi, '2027-01-27', null, PRESIDENTE, NORTE);
    expect(e.resultado).toEqual({ tom: 'warn', titulo: '16 dias passam do limite', texto: 'Eles são pagos em dobro: cerca de R$ 1.294,22 a mais. O limite é 09/02/2027.' });
    expect([e.pode, e.emDobro, e.datas[1].nota]).toEqual([true, 16, 'Até 2 dias antes, em dia de banco. Cerca de R$ 3.720,89']);
    const doGerente = escolher({ ...davi, salario: null }, '2027-01-27', null, GERENTE, NORTE);
    expect(doGerente.resultado.texto).toBe('Eles são pagos em dobro. O limite é 09/02/2027. Com dia em dobro, quem combina é o presidente.');
    expect(doGerente.pode).toBe(false);
  });

  it('em partes: o que sobra ainda tem de caber, e a frase diz quando não cabe', () => {
    expect(escolher(pessoa('elisa'), '2027-01-28', 14).resultado).toEqual({ tom: 'ok', titulo: 'Pode começar neste dia', texto: 'Os outros 16 dias também têm de terminar até 11/05/2027.' });
    expect(escolher(pessoa('davi'), '2027-01-27', 14, PRESIDENTE, NORTE).resultado).toEqual({
      tom: 'warn', titulo: 'Pode começar neste dia', texto: 'Os outros 16 dias já não cabem inteiros até 09/02/2027: uma parte sai em dobro.',
    });
    // No fim do limite, os outros ainda cabem antes destes.
    expect(escolher(pessoa('elisa'), '2027-04-24', 14).resultado.texto).toBe('Os outros 16 dias também têm de terminar até 11/05/2027.');
  });

  it('a segunda parte segue a divisão da lei, com o que já tem data', () => {
    const com = (dias: number) => ({ ...pessoa('elisa'), naEscala: [marcada('2027-02-04', somarDias('2027-02-04', dias - 1), { id: 'f1', periodo: 0 })] });
    expect(escolher(com(14), null).jeitos).toEqual([{ dias: 16, nome: 'Os 16 dias que faltam' }, { dias: 10, nome: '10 agora e 6 depois' }]);
    expect(escolher(com(10), null).jeitos.map((j) => j.dias)).toEqual([20, 15, 14]);
    // Marcadas direto na Escala com 28 dias: sobram 2, e a lei não aceita uma parte tão pequena.
    expect(semEscolha(com(28), CENTRO)).toEqual({
      titulo: 'Faltam 2 dias, e eles não cabem na divisão da lei',
      texto: 'São no máximo 3 partes, uma de 14 dias ou mais, nenhuma menor que 5. A contabilidade diz como fechar.', onde: null,
    });
    expect(jeitosDeTirar({ semData: 5, partes: [marcada('2027-02-04', '2027-02-14'), marcada('2027-03-04', '2027-03-17')] })).toEqual([{ dias: 5, nome: 'Os 5 dias que faltam' }]);
  });

  it('quem não tem o que escolher recebe o porquê e onde se resolve', () => {
    const t = (p: PessoaDosPrazos) => semEscolha(p, CENTRO)?.titulo;
    expect([t(pessoa('igor')), t(pessoa('joao')), t({ ...pessoa('bruno'), contrato: 'intermitente' }), t(pessoa('ana')), t({ ...pessoa('bruno'), ultimasFerias: null, admissao: '2020-03-04' })]).toEqual([
      'Igor já saiu', 'Falta o dia da admissão de João', 'Não há data para escolher aqui', 'Ana não tem férias para marcar agora', 'Falta o dia das últimas férias de Bruno',
    ]);
    expect(semEscolha({ ...pessoa('bruno'), folgas: null }, CENTRO)).toEqual({
      titulo: 'Falta a folga na Escala', texto: 'Férias não começam na folga nem nos 2 dias antes. Marque a folga de Bruno na Escala e volte aqui.', onde: { texto: 'Escalas', rota: '/escala' },
    });
  });

  it('todo dia oferecido pode ser combinado, em qualquer dia do ano, com qualquer folga', () => {
    const gente = [pessoa('bruno'), pessoa('carla'), pessoa('davi'), pessoa('elisa'), { ...pessoa('fabio'), folgas: folgasPelaEscala({ jornadaTipo: '12x36', folgasSemana: [], dataInicio: '2026-01-02' }) }];
    let vistos = 0;
    for (let n = 0; n <= 330; n += 7) {
      const loja = { ...CENTRO, hoje: daqui(n) };
      for (const p of gente) {
        if (semEscolha(p, loja)) continue;
        for (const { dias } of escolherAsFerias(p, loja, { comeca: null, dias: null }, PRESIDENTE).jeitos) {
          const e = escolherAsFerias(p, loja, { comeca: null, dias }, PRESIDENTE);
          expect([e.cabem.de <= e.cabem.ate, porqueNao(e.cabem.de, impedimentosDe(p, loja)!)]).toEqual([true, '']);
          for (const { dia } of e.servem) {
            const r = escolherAsFerias(p, loja, { comeca: dia, dias }, GERENTE);
            expect([loja.hoje, p.id, dias, dia, r.pode, r.emDobro]).toEqual([loja.hoje, p.id, dias, dia, true, 0]);
            vistos++;
          }
        }
      }
    }
    expect(vistos).toBeGreaterThan(400);
  });

  it('quem não mexe nesta pessoa vê a conta e não combina', () => {
    expect(escolher(pessoa('bruno'), '2027-01-27', null, { ...GERENTE, mexe: false })).toMatchObject({ pode: false, resultado: { tom: 'ok' } });
  });
});

describe('quem mais está de férias', () => {
  const carla = { nome: 'Carla', comeca: '2027-02-01', termina: '2027-02-10' };
  const elisa = { nome: 'Elisa', comeca: '2027-02-10', termina: '2027-02-20' };
  it('avisa quando, num mesmo dia, passa do que a loja escolheu', () => {
    const aviso = (maximo: number, ...outras: Array<typeof carla>) => avisoDeFeriasJuntas('2027-01-27', 30, outras, maximo);
    expect(aviso(1)).toBeNull();
    expect(aviso(1, carla)).toBe('Nesses dias, Carla também está de férias. Nos ajustes, a loja deixa 1 pessoa por vez.');
    expect(aviso(2, carla)).toBeNull();
    expect(aviso(2, carla, elisa)).toBe('Nesses dias, Carla e Elisa também estão de férias. Nos ajustes, a loja deixa 2 pessoas por vez.');
    // As duas caem no período, mas nunca no mesmo dia.
    expect(aviso(2, carla, { ...elisa, comeca: '2027-02-11' })).toBeNull();
    // Sem limite, não avisa.
    expect(aviso(0, carla, elisa)).toBeNull();
    expect(avisoDeFeriasJuntas('2027-02-11', 10, [carla], 1)).toBeNull();
  });

  it('o diálogo diz as datas, o que sai da Escala e o aviso', () => {
    const p = pessoa('bruno');
    const e = escolher(p, '2027-01-27', 14);
    expect(dialogoDeCombinar(p, CENTRO, e, 9, 'Um aviso.')).toEqual({
      titulo: 'Já combinou com Bruno?', confirmar: 'Combinei com Bruno', dia: null,
      pares: [
        { nome: 'Primeiro dia', valor: 'quarta, 27/01/2027', nota: null }, { nome: 'Último dia', valor: 'terça, 09/02/2027', nota: null },
        { nome: 'Do período', valor: '04/03/2025 a 03/03/2026', nota: null }, { nome: 'Entregar o papel até', valor: 'segunda, 28/12', nota: null },
        { nome: 'Pagar até', valor: 'segunda, 25/01/2027', nota: null },
      ],
      textos: ['Bruno sai da Escala nesses dias. 9 turnos já marcados ficam sem gente.', 'O papel do aviso fica pronto aqui para imprimir, em duas vias. Depois, avise a contabilidade.', 'Um aviso.'],
    });
    expect(dialogoDeCombinar(p, CENTRO, e, 0, null).textos[0]).toBe('Bruno sai da Escala nesses dias. Ainda não há turno marcado neles.');
  });
});

describe('os meses de menos movimento', () => {
  // A venda de cada mês, do desenho: janeiro 92, fevereiro 88... com o mês médio valendo 100.
  const DO_DESENHO = [92, 88, 101, 97, 104, 99, 95, 93, 100, 103, 114, 114];
  const janela = janelaDoMovimento(HOJE);
  const vendas = (de = DO_DESENHO): VendaDosMeses => ({
    primeiroDia: janela.de,
    // A janela vai de dezembro a novembro.
    porMes: new Map(Array.from({ length: 12 }, (_, n) => [somarMes(janela.de, n), de[(n + 11) % 12] * 1000] as const)),
  });
  const somarMes = (dia: string, n: number): string => {
    const t = Number(dia.slice(0, 4)) * 12 + Number(dia.slice(5, 7)) - 1 + n;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  };

  it('a janela são os 12 meses inteiros antes deste', () => {
    expect(janela).toEqual({ de: '2025-12-01', ate: '2026-11-30' });
    expect(janelaDoMovimento('2027-03-31')).toEqual({ de: '2026-03-01', ate: '2027-02-28' });
  });

  it('só os meses em que elas ainda podem começar, com o número e o de menos movimento', () => {
    const r = mesesDeMovimento(vendas(), janela, { de: '2027-01-27', ate: '2027-04-07' });
    expect(r).toEqual({
      mostrar: true, sobre: '100 é o mês médio da loja, pela venda dos últimos 12 meses.', semDado: null,
      meses: [
        { mes: '2027-01', nome: 'janeiro', indice: 92, largura: 81, nota: null }, { mes: '2027-02', nome: 'fevereiro', indice: 88, largura: 77, nota: 'O de menos movimento' },
        { mes: '2027-03', nome: 'março', indice: 101, largura: 89, nota: null }, { mes: '2027-04', nome: 'abril', indice: 97, largura: 85, nota: null },
      ],
    });
    // Um mês só não é "o de menos movimento" de nada. Dois anos na lista: o ano entra no nome.
    expect(mesesDeMovimento(vendas(), janela, { de: '2027-01-27', ate: '2027-01-27' }).meses.map((m) => m.nota)).toEqual([null]);
    expect(mesesDeMovimento(vendas(), janela, { de: '2027-12-01', ate: '2028-01-10' }).meses.map((m) => m.nome)).toEqual(['dezembro de 2027', 'janeiro de 2028']);
  });

  it('sem os 12 meses inteiros não há número: a tela diz o que falta', () => {
    const cabem = { de: '2027-01-27', ate: '2027-04-07' };
    const falta = (v: VendaDosMeses) => mesesDeMovimento(v, janela, cabem);
    const semUm = vendas();
    (semUm.porMes as Map<string, number>).delete('2026-05');
    for (const v of [{ primeiroDia: null, porMes: new Map<string, number>() }, semUm, { ...vendas(), primeiroDia: '2025-12-16' }])
      expect(falta(v)).toMatchObject({ mostrar: true, meses: [], semDado: expect.stringMatching(/ainda não tem os últimos 12 meses de venda/) });
    // Uma loja que fecha às segundas começa a vender no dia 2.
    expect(falta({ ...vendas(), primeiroDia: '2025-12-02' }).meses).toHaveLength(4);
  });
});

it('ninguém da equipe do desenho fica sem resposta', () => {
  for (const { loja, p } of EQUIPE) expect(semEscolha(p, loja) !== null || escolherAsFerias(p, loja, { comeca: null, dias: null }, PRESIDENTE).jeitos.length > 0).toBe(true);
});
