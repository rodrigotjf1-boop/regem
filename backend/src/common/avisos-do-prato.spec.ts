import { ALERGENOS, alergenosParaORobo, type MarcacaoDeAlergenos } from './alergenos';
import {
  A_CONFERIR,
  ASTERISCO,
  avisosDoPrato,
  avisosParaOCardapio,
  avisosParaORobo,
  type FolhaDoPrato,
  lerAlcool,
  lerCru,
  NAO_INFORMADO,
  NENHUM_DA_LISTA,
  nomeNoCardapio,
  oQueFalta,
  type RespostaDoAlcool,
  textoCompletoDoAviso,
  textoDoAviso,
} from './avisos-do-prato';
import { doPrototipoDaSeguranca, type PratoDoPrototipo } from './prototipo-da-seguranca.teste-spec';

// OS AVISOS DO PRATO (mig 628; protótipo `regem-seguranca-dos-alimentos.html`). O script do protótipo roda aqui dentro: os mesmos pratos
// têm de dar a mesma situação e o mesmo texto.

const m = (contem: string[] = [], extra: Partial<MarcacaoDeAlergenos> = {}): MarcacaoDeAlergenos => ({ conferido: true, contem, podeConter: [], gluten: null, lactose: null, ...extra });
const folha = (nome: string, marcacao: MarcacaoDeAlergenos | null, extra: Partial<FolhaDoPrato> = {}): FolhaDoPrato => ({ nome, itemId: null, marcacao, troca: null, ...extra });
const alc = (nome: string, alcool: RespostaDoAlcool['alcool'], troca: RespostaDoAlcool['troca'] = null): RespostaDoAlcool => ({ nome, itemId: null, alcool, troca });
const prato = (folhas: FolhaDoPrato[], extra: Partial<Parameters<typeof avisosDoPrato>[0]> = {}) =>
  avisosDoPrato({ folhas, ajuste: null, respostasDoAlcool: folhas.map((f) => alc(f.nome, null, f.troca)), alcool: null, cru: null, ...extra });
const dia = (iso: string) => iso.slice(0, 10);

/** Os nomes depois de "CONTÉM:" como conjunto: o protótipo os escreve noutra ordem (aqui é a da lista da Anvisa). */
const semOrdem = (t: string) => t.replace(/CONTÉM: ([^.]+)\./, (_, nomes: string) => `CONTÉM: ${nomes.split(', ').sort().join(', ')}.`);

describe('os pratos do protótipo', () => {
  const P = doPrototipoDaSeguranca();
  const NOME_DA_FOLHA: Record<string, string> = { costela: 'Molho bourbon', brownie: 'Brownie pronto', xsalada: 'Pão', batata: 'Cheddar' };
  const TROCA: Record<string, string> = { xsalada: '2027-01-08T12:00:00.000Z', batata: '2027-01-07T12:00:00.000Z' };
  /** O cadastro que daria o prato do desenho: os insumos, a marca de álcool no insumo e a de cru no prato. */
  const montar = (p: PratoDoPrototipo) => {
    if (p.id === 'picante') return prato([]);
    const f = folha(NOME_DA_FOLHA[p.id] ?? 'Insumo', p.sit === 'sem' ? null : m(p.tem), { troca: TROCA[p.id] ? { oQue: 'marca', em: TROCA[p.id] } : null });
    return prato([f, ...(p.sit === 'sem' ? [folha('Sal', m())] : [])], {
      respostasDoAlcool: [alc(f.nome, p.alcool ? 'sim' : null)],
      cru: p.cru ? true : null,
    });
  };

  it('os dez pratos dão a mesma situação, as mesmas marcas e o mesmo texto', () => {
    expect(P.pratos).toHaveLength(10);
    for (const p of P.pratos) {
      const a = montar(p);
      expect([p.nome, a.aviso]).toEqual([p.nome, p.sit]);
      expect([p.nome, a.gluten === 'sim', a.lactose === 'sim', a.alcool === 'sim', a.cru === true]).toEqual([p.nome, !!p.glu, !!p.lac, !!p.alcool, !!p.cru]);
      // O que se sabe que contém nunca se esconde: a costelinha sem informação diz o álcool, que o desenho deixava só na lista.
      const esperado = p.id === 'costela' ? `${P.textoP(p)} Contém álcool.` : P.textoP(p);
      expect([p.nome, semOrdem(textoDoAviso(a))]).toEqual([p.nome, semOrdem(esperado)]);
    }
  });

  it('o que falta, numa linha, com o dia da troca', () => {
    const falta = (id: string) => {
      const p = P.pratos.find((x) => x.id === id)!;
      return oQueFalta(montar(p), { temFolhas: id !== 'picante', dia });
    };
    expect(falta('costela')).toBe('Falta informar: Molho bourbon');
    expect(falta('picante')).toBe('Sem ficha técnica: marque no próprio prato');
    expect(falta('xsalada')).toBe('Pão trocou de marca em 08/01');
    expect(falta('batata')).toBe('Cheddar trocou de marca em 07/01');
    expect(falta('suco')).toBeNull();
  });

  it('o asterisco e a frase do pé são os do protótipo', () => {
    expect(ASTERISCO).toBe(P.asterisco);
    const aoPonto = montar(P.pratos.find((p) => p.id === 'aoponto')!);
    expect(nomeNoCardapio('Hambúrguer ao ponto', aoPonto)).toBe('Hambúrguer ao ponto *');
    expect(nomeNoCardapio('X-bacon', montar(P.pratos.find((p) => p.id === 'xbacon')!))).toBe('X-bacon');
    expect(nomeNoCardapio('X', undefined)).toBe('X');
  });
});

describe('o álcool tem três respostas, e "não informado" nunca vira "não"', () => {
  const alcool = (respostas: RespostaDoAlcool[], doPrato: RespostaDoAlcool['alcool'] = null) => prato([], { respostasDoAlcool: respostas, alcool: doPrato }).alcool;

  it('um insumo com álcool responde pelo prato, mesmo com outro que ninguém marcou', () => {
    const a = prato([folha('Molho bourbon', null), folha('Costela', m())], { respostasDoAlcool: [alc('Molho bourbon', 'sim'), alc('Costela', null)] });
    expect([a.alcool, a.alcoolDe, a.alcoolFalta]).toEqual(['sim', ['Molho bourbon'], ['Costela']]);
    expect(textoDoAviso(a)).toBe(`${NAO_INFORMADO} Contém álcool.`);
  });

  it('só é "não" com TODOS os insumos marcados "não"; um sem marca deixa sem resposta', () => {
    expect(alcool([alc('A', 'nao'), alc('B', 'nao')])).toBe('nao');
    expect(alcool([alc('A', 'nao'), alc('B', null)])).toBeNull();
    expect(alcool([alc('A', null)])).toBeNull();
    expect(alcool([])).toBeNull();
  });

  it('o prato com ficha só soma: o "não" dele não responde pelos insumos; sem ficha, a marca dele vale', () => {
    expect(alcool([alc('A', null)], 'nao')).toBeNull();
    expect(alcool([alc('A', 'nao')], 'sim')).toBe('sim');
    expect(alcool([], 'nao')).toBe('nao');
    expect(alcool([], 'sim')).toBe('sim');
  });

  it('com o rótulo trocado, o "não" deixa de valer e o "sim" continua', () => {
    const troca = { oQue: 'marca', em: null } as const;
    expect(alcool([alc('A', 'nao', troca)])).toBeNull();
    expect(alcool([alc('A', 'sim', troca)])).toBe('sim');
  });

  it('o valor que não é da lista conta como "ninguém disse"', () => {
    expect([lerAlcool('sim'), lerAlcool('nao'), lerAlcool('não'), lerAlcool(''), lerAlcool(false), lerAlcool(undefined)]).toEqual(['sim', 'nao', null, null, null, null]);
    expect([lerCru(true), lerCru(false), lerCru('sim'), lerCru(null)]).toEqual([true, false, null, null]);
  });

  it('a falta de resposta sobre o álcool não aparece no texto do cliente como "sem álcool" nem "não contém"', () => {
    for (const a of [prato([folha('A', m(['Trigo']))]), prato([folha('A', null)]), prato([])]) {
      expect(a.alcool).toBeNull();
      expect(`${textoCompletoDoAviso(a)} ${avisosParaORobo(a, { usaAlcool: true })}`).not.toMatch(/sem álcool|não contém álcool/i);
    }
    expect(avisosParaORobo(prato([folha('A', m())]), { usaAlcool: true })).toContain('álcool: não informado pela loja');
  });
});

describe('o rótulo que trocou depois da conferência', () => {
  const troca = { oQue: 'marca', em: '2027-01-08T12:00:00.000Z' } as const;

  it('o que contém continua; o "não contém" deixa de valer; o prato vai para "falta conferir"', () => {
    const antes = prato([folha('Pão', m(['Trigo'], { lactose: 'nao' })), folha('Carne', m())]);
    const depois = prato([folha('Pão', m(['Trigo'], { lactose: 'nao' }), { troca }), folha('Carne', m())]);
    expect([antes.aviso, antes.lactose, antes.naoInformados]).toEqual(['ok', 'nao', []]);
    expect([depois.aviso, depois.gluten, depois.lactose, depois.origem]).toEqual(['conferir', 'sim', null, 'ficha']);
    expect(depois.naoInformados).toEqual(ALERGENOS.filter((a) => a !== 'Trigo'));
    expect(textoDoAviso(depois)).toBe('CONTÉM: TRIGO. Contém glúten.');
    expect(textoCompletoDoAviso(depois)).toBe(`CONTÉM: TRIGO. Contém glúten. ${A_CONFERIR}`);
    expect(avisosParaORobo(depois, { usaAlcool: false })).not.toMatch(/não contém/);
    expect(avisosParaORobo(depois, { usaAlcool: false })).toContain('a loja ainda não conferiu o rótulo novo');
  });

  it('o insumo que não tinha nada, com o rótulo trocado, vira "não informado", e não "nenhum alérgeno"', () => {
    const a = prato([folha('Carne', m(), { troca })]);
    expect(a.aviso).toBe('conferir');
    expect(textoDoAviso(a)).toBe(NAO_INFORMADO);
  });

  it('falta um insumo e outro trocou: o prato está sem informação, e a linha do que falta é a do que ninguém marcou', () => {
    const a = prato([folha('Pão', m(['Trigo']), { troca }), folha('Molho', null)]);
    expect(a.aviso).toBe('sem');
    expect(oQueFalta(a, { temFolhas: true, dia })).toBe('Falta informar: Molho');
    expect(textoDoAviso(a)).toBe('CONTÉM: TRIGO. Outros alérgenos: não informado. Contém glúten.');
  });

  it('a troca num insumo que ninguém tinha conferido não muda nada', () => {
    expect(prato([folha('Pão', null, { troca })]).aviso).toBe('sem');
    expect(prato([folha('Pão', null, { troca })]).trocas).toEqual([]);
  });
});

describe('o texto', () => {
  it('"pode conter", o nome sem o "(glúten)" e as castanhas sem o "(outras)"', () => {
    const a = prato([folha('A', m(['Trigo', 'Castanhas (outras)'], { podeConter: ['Amendoim', 'Látex natural'] }))]);
    expect(textoDoAviso(a)).toBe('CONTÉM: TRIGO, CASTANHAS. PODE CONTER: AMENDOIM, LÁTEX NATURAL. Contém glúten.');
  });

  it('nada na lista só com tudo conferido', () => {
    expect(textoDoAviso(prato([folha('A', m())]))).toBe(NENHUM_DA_LISTA);
    expect(textoDoAviso(prato([folha('A', m()), folha('B', null)]))).toBe(NAO_INFORMADO);
    expect(textoDoAviso(prato([]))).toBe(NAO_INFORMADO);
    // O "sem conferir o rótulo" que já disse o que contém: o que se sabe vale, e o resto é "não informado".
    expect(textoDoAviso(prato([folha('A', m(['Leite'], { conferido: false }))]))).toBe('CONTÉM: LEITE. Outros alérgenos: não informado. Contém lactose.');
  });

  it('o cru do combo vem dos produtos que ele leva', () => {
    expect(prato([], { cru: null, cruNoCombo: true }).cru).toBe(true);
    expect(prato([], { cru: false, cruNoCombo: true }).cru).toBe(true);
    expect([prato([], { cru: false }).cru, prato([]).cru]).toEqual([false, null]);
  });

  it('o que o cardápio digital recebe', () => {
    expect(avisosParaOCardapio(undefined)).toBeNull();
    expect(avisosParaOCardapio(prato([folha('A', m(['Leite']))], { cru: true }))).toEqual({ texto: 'CONTÉM: LEITE. Contém lactose.', aConferir: null, cru: true });
    expect(avisosParaOCardapio(prato([folha('A', m(['Leite']), { troca: { oQue: 'fornecedor', em: null } })]))).toEqual({
      texto: 'CONTÉM: LEITE. Contém lactose.',
      aConferir: A_CONFERIR,
      cru: false,
    });
  });
});

describe('o que o atendente recebe', () => {
  it('quem nunca usou as marcas novas recebe o campo letra por letra como antes', () => {
    for (const folhas of [[folha('A', m(['Trigo', 'Leite'], { podeConter: ['Soja'] }))], [folha('A', m())], [folha('A', null)], []]) {
      const a = prato(folhas);
      expect(avisosParaORobo(a, { usaAlcool: false })).toBe(alergenosParaORobo(a));
    }
    expect(avisosParaORobo(undefined, { usaAlcool: false })).toBe('não informado pela loja');
  });

  it('as marcas novas entram no fim do mesmo campo', () => {
    const a = prato([folha('Carne', m())], { respostasDoAlcool: [alc('Carne', 'nao')], cru: true });
    expect(avisosParaORobo(a, { usaAlcool: true })).toBe(
      'não contém nenhum alérgeno da lista; não contém glúten; não contém lactose; não contém álcool; é cru ou mal passado, ou leva ingrediente cru ou mal passado',
    );
    expect(avisosParaORobo(prato([folha('Cerveja', null)], { respostasDoAlcool: [alc('Cerveja', 'sim')] }), { usaAlcool: true })).toBe('não informado pela loja; contém álcool');
  });
});
