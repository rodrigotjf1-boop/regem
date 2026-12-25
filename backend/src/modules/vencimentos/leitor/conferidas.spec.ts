import { oQueVale, semAPaginaDoAditivo } from './aditivo';
import { comALinhaMarcada, linhasDaGaveta, nomeDaLinha, oQueCadaUmPede, quemConferiu, LINHA_DO_SUSPEITO, type LinhaDaGaveta, type PapelConferido } from './conferidas';
import { datasDoPapel } from './contas';
import { campoPronto, perguntaDe, type CampoLido, type Partes } from './ficha';
import { ALUGUEL, AUTO, HOJE_DO_PROTOTIPO as HOJE, PRAGAS, fichaDe } from './papeis.teste-spec';
import { marcaDe, paraConferir } from './para-conferir';

// "JÁ CONFERI" (LD2). Duas contas têm de dizer sempre a mesma coisa: a gaveta (as linhas abertas) e a lista (`pede_por`, gravado
// em cada papel). Papel preso em "Para conferir" sem nada para marcar, ou linha aberta com o papel "Em dia", é o defeito que esta
// spec procura, em centenas de combinações de contrato, aditivos e marcas. A mesma régua com o banco está na `leitor-pg.spec.ts`.

const QUEM = { por: null, porNome: 'Dona Exemplo', em: '2026-12-23T12:00:00.000Z' };
const campo = (tipo: string, chave: string, partes: Partes): CampoLido =>
  campoPronto(tipo, chave, partes, { pagina: 1, clausula: null, trecho: null, duasVezes: false, origem: 'papel', noArquivo: true })!;

interface Opcoes {
  perguntas?: string[];
  suspeito?: boolean;
  temFicha?: boolean;
}
function papel(tipo: string, id: string, campos: CampoLido[], o: Opcoes = {}): PapelConferido {
  const datas = o.suspeito ? [] : datasDoPapel({ tipo, campos, hoje: HOJE });
  const decide = datas.find((d) => d.decide);
  return {
    id,
    nome: id,
    venceEm: decide?.dia ?? null,
    folgaDias: 30,
    campos,
    perguntas: (o.perguntas ?? []).map((k) => perguntaDe(tipo, k, 'nao_deu')!),
    pedePor: [],
    datas,
    temFicha: o.temFicha ?? true,
    suspeito: o.suspeito ?? false,
    conferidas: [],
  };
}
/** O que o serviço grava depois de cada mudança. */
const gravar = (tipo: string, conjunto: readonly PapelConferido[]): PapelConferido[] => {
  const novo = oQueCadaUmPede(tipo, conjunto, HOJE);
  return conjunto.map((p) => ({ ...p, ...(novo.get(p.id) ?? {}) }));
};
/** As linhas da gaveta do contrato, como o serviço as monta (sem o que o cadastro da loja traz, que só informa). */
function gaveta(tipo: string, conjunto: readonly PapelConferido[]): LinhaDaGaveta[] {
  if (conjunto[0].suspeito) return linhasDaGaveta([LINHA_DO_SUSPEITO], [], false);
  const v = oQueVale(tipo, conjunto);
  const conferir = paraConferir({ tipo, campos: semAPaginaDoAditivo(v), perguntas: v.perguntas.map((p) => p.chave), doAditivo: [...v.de.keys()], datas: v.datas, hoje: HOJE });
  return linhasDaGaveta(conferir, v.perguntas, !v.venceEm);
}
const abertas = (tipo: string, conjunto: readonly PapelConferido[]): LinhaDaGaveta[] => gaveta(tipo, conjunto).filter((l) => !quemConferiu(l, conjunto, 0));
const naLista = (tipo: string, conjunto: readonly PapelConferido[]): boolean => oQueVale(tipo, conjunto).quemPede.size > 0;
const marcar = (tipo: string, conjunto: readonly PapelConferido[], chave: string): PapelConferido[] => {
  const linha = gaveta(tipo, conjunto).find((l) => l.chave === chave);
  if (!linha) throw new Error(`a gaveta não tem a linha ${chave}`);
  return gravar(tipo, comALinhaMarcada(linha, tipo, conjunto, 0, QUEM));
};
const chaves = (l: readonly { chave: string }[]): string[] => l.map((x) => x.chave);

describe('as linhas da gaveta', () => {
  it('as da regra fixa, as perguntas e a data que falta, cada uma com o que ela segura', () => {
    const contrato = papel('aluguel', 'c', fichaDe(ALUGUEL), { perguntas: ['multa'] });
    const linhas = gaveta('aluguel', [contrato]);
    expect(linhas.map((l) => [l.chave, l.campo, l.pede.join()])).toEqual([
      ['garantias', 'garant', 'garant'],
      ['renovacao', 'renova', 'renova'],
      ['tres_anos', null, ''],
      ['pergunta_multa', 'multa', 'multa'],
    ]);
    const semData = papel('aluguel', 'c', [], { perguntas: ['prazo'] });
    expect(gaveta('aluguel', [semData]).map((l) => [l.chave, l.pede.join()])).toEqual([
      ['pergunta_prazo', 'prazo'],
      ['data', 'data'],
    ]);
  });

  it('a pergunta diz o que cada leitura achou, quando são duas diferentes', () => {
    const p = { ...perguntaDe('auto_infracao', 'prazo', 'duas_leituras')!, leituras: [{ texto: '15 dias', partes: { quantos: 15 } }, { texto: '10 dias', partes: { quantos: 10 } }] } as any;
    expect(linhasDaGaveta([], [p], false)[0].texto).toMatch(/ Uma leitura disse 15 dias; a outra, 10 dias\.$/);
    const iguais = { ...p, leituras: [p.leituras[0], p.leituras[0]] };
    expect(linhasDaGaveta([], [iguais], false)[0].texto).not.toContain('Uma leitura disse');
  });

  it('a trilha chama cada linha por um nome fixo, sem o valor que o título traz', () => {
    const comValor = papel('auto_infracao', 'a', fichaDe(AUTO));
    const desconto = gaveta('auto_infracao', [comValor]).find((l) => l.chave === 'desconto')!;
    expect(desconto.titulo).toContain('R$');
    expect(nomeDaLinha(desconto)).toBe('o desconto da multa');
    expect(nomeDaLinha({ chave: 'pergunta_multa', titulo: 'Multa' })).toBe('"Multa"');
    // Toda linha que existe tem o seu nome: "uma linha" não diz nada a quem lê a trilha.
    for (const p of [ALUGUEL, AUTO, PRAGAS]) for (const l of gaveta(p.tipo, [papel(p.tipo, 'x', fichaDe(p))])) expect([l.chave, nomeDaLinha(l)]).not.toEqual([l.chave, 'uma linha']);
  });
});

describe('a marca é do motivo', () => {
  it('não muda com a ordem das partes nem com o vazio que o banco não devolve', () => {
    expect(marcaDe('garantias', [{ fianca: true, caucao: true, cessao: null }])).toBe(marcaDe('garantias', [{ caucao: true, fianca: true }]));
    expect(marcaDe('garantias', [{ fianca: true, caucao: true }])).not.toBe(marcaDe('garantias', [{ fianca: true, seguroFianca: true }]));
    expect(marcaDe('garantias', [{ fianca: true }])).not.toBe(marcaDe('renovacao', [{ fianca: true }]));
  });

  it('marcada, a linha sai de "Para conferir" e o papel também; com outro motivo, ela volta', () => {
    let c = gravar('aluguel', [papel('aluguel', 'c', fichaDe(ALUGUEL))]);
    expect(c[0].pedePor).toEqual(['garant', 'renova']);
    c = marcar('aluguel', c, 'garantias');
    expect([c[0].pedePor, naLista('aluguel', c)]).toEqual([['renova'], true]);
    c = marcar('aluguel', c, 'renovacao');
    expect([c[0].pedePor, naLista('aluguel', c)]).toEqual([[], false]);

    // A mesma ficha lida de novo não pergunta outra vez.
    const deNovo = gravar('aluguel', [{ ...c[0], campos: fichaDe(ALUGUEL).map((x) => ({ ...x, pagina: 7 })) }]);
    expect(naLista('aluguel', deNovo)).toBe(false);
    // Outra combinação de garantias é outra pergunta, e a marca antiga não vale para ela.
    const outra = gravar('aluguel', [{ ...c[0], campos: c[0].campos.map((x) => (x.chave === 'garant' ? campo('aluguel', 'garant', { fianca: true, caucao: true, caucaoAlugueis: 3, seguroFianca: true, cessao: null }) : x)) }]);
    expect(outra[0].pedePor).toEqual(['garant']);
    expect(chaves(abertas('aluguel', outra))).toContain('garantias');
    // Marcada a nova, fica só ela: a de um motivo que não existe mais não se acumula.
    expect(marcar('aluguel', outra, 'garantias')[0].conferidas.filter((x) => x.chave === 'garantias')).toHaveLength(1);
  });

  it('desmarcada, volta a pedir, com quem tinha marcado fora da lista', () => {
    let c = marcar('aluguel', gravar('aluguel', [papel('aluguel', 'c', fichaDe(ALUGUEL))]), 'garantias');
    const linha = gaveta('aluguel', c).find((l) => l.chave === 'garantias')!;
    expect(quemConferiu(linha, c, 0)).toMatchObject({ porNome: 'Dona Exemplo' });
    c = gravar('aluguel', comALinhaMarcada(linha, 'aluguel', c, 0, null));
    expect([c[0].pedePor, c[0].conferidas]).toEqual([['garant', 'renova'], []]);
  });

  it('o que só informa pode ser marcado, e não segura o papel', () => {
    let c = gravar('auto_infracao', [papel('auto_infracao', 'a', fichaDe(AUTO))]);
    expect([c[0].pedePor, chaves(abertas('auto_infracao', c))]).toEqual([[], ['prazo_sem_uteis', 'desconto']]);
    c = marcar('auto_infracao', c, 'desconto');
    expect(chaves(abertas('auto_infracao', c))).toEqual(['prazo_sem_uteis']);
  });

  it('o papel suspeito tem uma linha só, e ela se marca', () => {
    let c = gravar('auto_infracao', [papel('auto_infracao', 's', [], { suspeito: true })]);
    expect([c[0].pedePor, chaves(abertas('auto_infracao', c))]).toEqual([['suspeito'], ['suspeito']]);
    c = marcar('auto_infracao', c, 'suspeito');
    expect([c[0].pedePor, naLista('auto_infracao', c)]).toEqual([[], false]);
  });
});

describe('o contrato com aditivos', () => {
  const garantiasDe = (id: string) => papel('aluguel', id, [campo('aluguel', 'garant', { fianca: true, caucao: true, caucaoAlugueis: 3, seguroFianca: null, cessao: null })]);

  it('o aditivo que repete a cláusula já conferida não a traz de volta, e apagado um dos dois a marca continua', () => {
    let c = marcar('aluguel', gravar('aluguel', [papel('aluguel', 'c', fichaDe(ALUGUEL))]), 'garantias');
    c = gravar('aluguel', [...c, garantiasDe('a1')]);
    expect(c.map((p) => p.pedePor)).toEqual([['renova'], []]);
    // Cada papel guarda a sua marca: some o contrato, o aditivo continua conferido; some o aditivo, o contrato também.
    expect(c.map((p) => p.conferidas.map((x) => x.chave))).toEqual([['garantias'], ['garantias']]);
    expect(naLista('aluguel', [{ ...c[1], venceEm: '2028-06-30' }])).toBe(false);
  });

  it('a mesma pergunta no contrato e no aditivo se marca nos dois de uma vez', () => {
    let c = gravar('aluguel', [papel('aluguel', 'c', fichaDe(ALUGUEL).filter((x) => !['multa', 'garant', 'renova'].includes(x.chave)), { perguntas: ['multa'] }), papel('aluguel', 'a1', [], { perguntas: ['multa'] })]);
    expect(c.map((p) => p.pedePor)).toEqual([['multa'], ['multa']]);
    c = marcar('aluguel', c, 'pergunta_multa');
    expect(c.map((p) => p.pedePor)).toEqual([[], []]);
    expect(naLista('aluguel', c)).toBe(false);
  });

  it('o papel que ninguém leu não ganha marca nem pedido', () => {
    const semLer = { ...papel('aluguel', 'c', [], { temFicha: false }), venceEm: '2028-06-30' };
    const novo = oQueCadaUmPede('aluguel', [semLer, garantiasDe('a1')], HOJE);
    expect([...novo.keys()]).toEqual(['a1']);
    expect(novo.get('a1')!.pedePor).toEqual(['garant']);
  });

  it('em qualquer combinação, há linha aberta que segura o papel se e só se a lista diz "Para conferir"', () => {
    // Sorteio com semente: a mesma lista de casos em toda rodada.
    let semente = 20261225;
    const sorteio = (n: number): number => {
      semente = (semente * 1103515245 + 12345) % 2147483648;
      return Math.floor((semente / 2147483648) * n);
    };
    const talvez = <T>(...x: T[]): T | null => (sorteio(3) ? x[sorteio(x.length)] : null);
    const GARANTIAS: Partes[] = [
      { fianca: true, caucao: true, caucaoAlugueis: 3, seguroFianca: null, cessao: null },
      { fianca: true, caucao: null, caucaoAlugueis: null, seguroFianca: null, cessao: null },
      { fianca: true, caucao: true, caucaoAlugueis: 3, seguroFianca: true, cessao: null },
    ];
    const PRAZOS: Partes[] = [
      { meses: 60, inicio: '2023-07-01', fim: '2028-06-30' },
      { meses: null, inicio: null, fim: '2029-06-30' },
    ];
    const RENOVA: Partes[] = [
      { abreMao: true, resumo: null },
      { abreMao: false, resumo: 'A renovação segue a lei' },
    ];
    const sortear = (id: string): PapelConferido => {
      const partes: Array<[string, Partes | null]> = [
        ['prazo', talvez(...PRAZOS)],
        ['garant', talvez(...GARANTIAS)],
        ['renova', talvez(...RENOVA)],
      ];
      const campos = partes.flatMap(([chave, p]) => (p ? [campo('aluguel', chave, p)] : []));
      const faltam = ['prazo', 'garant', 'multa'].filter((k) => !campos.some((c) => c.chave === k) && !sorteio(3));
      return papel('aluguel', id, campos, { perguntas: faltam });
    };
    const combina = (conjunto: readonly PapelConferido[], quando: string): void => {
      const pedem = abertas('aluguel', conjunto).filter((l) => l.pede.length);
      expect({ quando, aberta: pedem.length > 0 }).toEqual({ quando, aberta: naLista('aluguel', conjunto) });
    };
    let marcas = 0;
    for (let n = 0; n < 400; n++) {
      let c = gravar('aluguel', Array.from({ length: 1 + sorteio(4) }, (_, k) => sortear(k ? `a${k}` : 'c')));
      combina(c, `${n}: guardado`);
      for (let k = sorteio(4); k > 0; k--) {
        const [linha] = abertas('aluguel', c).filter((l) => l.pede.length);
        if (!linha) break;
        c = marcar('aluguel', c, linha.chave);
        marcas++;
        combina(c, `${n}: marcada ${linha.chave}`);
        expect(chaves(abertas('aluguel', c))).not.toContain(linha.chave);
      }
      // Um aditivo a mais: grava-se de novo o conjunto inteiro.
      c = gravar('aluguel', [...c, sortear('novo')]);
      combina(c, `${n}: com mais um aditivo`);
      // Um aditivo apagado: ninguém regrava os outros, e o que está gravado neles tem de bastar.
      if (c.length > 1) {
        const sai = 1 + sorteio(c.length - 1);
        combina(
          c.filter((_, k) => k !== sai),
          `${n}: sem o ${c[sai].id}`,
        );
      }
      // Marcar tudo o que segura tira o papel da lista.
      for (let volta = 0; volta < 12 && naLista('aluguel', c); volta++) c = marcar('aluguel', c, abertas('aluguel', c).find((l) => l.pede.length)!.chave);
      expect([n, naLista('aluguel', c)]).toEqual([n, false]);
    }
    expect(marcas).toBeGreaterThan(200);
  });
});
