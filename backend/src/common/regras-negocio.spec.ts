import {
  custoMedioPonderado,
  saldoLedger,
  proximaData,
  resolverColaboradorTarefa,
  comRetryUnico,
  escopoPermiteSetor,
  qtdBaixaExplosao,
  minutosNaFaixaNoturna,
  fatorHoraExtra,
  furoCmv,
  casarRegraBot,
  custoTotalFicha,
  fichaAlcancavel,
  sanitizeUiPrefs,
  mergeUiPrefs,
  venceLWW,
  deveAplicarRemoto,
} from './regras-negocio';

// helper: monta um timestamp UTC a partir da hora LOCAL do Brasil (UTC−3).
function brLocal(dataISO: string, hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return Date.parse(`${dataISO}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00-03:00`);
}

describe('custoMedioPonderado (CMP no recebimento)', () => {
  it('estoque zerado assume o custo da entrada', () => {
    expect(custoMedioPonderado(0, 0, 10, 5)).toBe(5);
  });
  it('saldo existente pondera custo antigo e novo', () => {
    // 10 un a R$4 + 10 un a R$6 → R$5
    expect(custoMedioPonderado(10, 4, 10, 6)).toBe(5);
    // 30 a R$2 + 10 a R$6 → (60+60)/40 = 3
    expect(custoMedioPonderado(30, 2, 10, 6)).toBe(3);
  });
  it('item sem custo informado não altera o custo médio', () => {
    expect(custoMedioPonderado(10, 4, 5, null)).toBe(4);
  });
  it('saldo negativo é tratado como base 0', () => {
    expect(custoMedioPonderado(-5, 9, 10, 7)).toBe(7);
  });
  // ERR-630: o estoque contado sem custo (a carga de 25/11) pesava como R$ 0 — 27 pacotes de blend + 40 a R$ 31,99 davam R$ 19,10.
  it('saldo com custo desconhecido (custo médio 0) assume o custo da entrada', () => {
    expect(custoMedioPonderado(27, 0, 40, 31.99)).toBe(31.99);
    expect(custoMedioPonderado(7, 0, 25, 23.49)).toBe(23.49);
    // A entrada de graça (custo 0 informado) num saldo sem custo continua 0; num saldo com custo, pondera como sempre.
    expect(custoMedioPonderado(10, 0, 5, 0)).toBe(0);
    expect(custoMedioPonderado(10, 4, 10, 0)).toBe(2);
  });
  // logica-negocio §7 caso 1: sequência de 3 entradas bate com o cálculo manual.
  it('sequência de 3 entradas confere', () => {
    let cm = 0;
    let saldo = 0;
    cm = custoMedioPonderado(saldo, cm, 10, 2); saldo += 10; // → 2
    cm = custoMedioPonderado(saldo, cm, 10, 4); saldo += 10; // → 3
    cm = custoMedioPonderado(saldo, cm, 20, 6); saldo += 20; // → 4,5
    expect(cm).toBeCloseTo(4.5, 6);
  });
});

// §7 caso 2 — explosão de ficha (a não-duplicação por refId é garantida pelo
// índice único no banco; ficha cíclica é N/A sem fichas aninhadas no schema).
describe('qtdBaixaExplosao (explosão de ficha)', () => {
  it('baixa qtd_liquida × fc × qtdProduzida ÷ rendimento', () => {
    expect(qtdBaixaExplosao(4.5, 1.15, 2, 10)).toBeCloseTo((4.5 * 1.15 * 2) / 10, 9);
  });
  it('produzir a ficha inteira (qtd=rendimento) consome a receita cheia', () => {
    expect(qtdBaixaExplosao(3, 1, 10, 10)).toBe(3);
  });
  it('rendimento inválido não divide por zero', () => {
    expect(qtdBaixaExplosao(2, 1, 1, 0)).toBe(2);
  });
});

// §7 caso 8 — estorno neutraliza saldo (e, por consequência, o CMV do período).
describe('minutosNaFaixaNoturna (jornada §3, hora local BR 22h–5h)', () => {
  it('turno 18h→23h tem 60 min noturnos (22h–23h)', () => {
    expect(
      minutosNaFaixaNoturna(brLocal('2026-07-01', '18:00'), brLocal('2026-07-01', '23:00')),
    ).toBe(60);
  });
  it('turno diurno 08h→17h não tem noturno', () => {
    expect(
      minutosNaFaixaNoturna(brLocal('2026-07-01', '08:00'), brLocal('2026-07-01', '17:00')),
    ).toBe(0);
  });
  it('vira a madrugada 21h→06h = 7h noturnas (22h→05h)', () => {
    expect(
      minutosNaFaixaNoturna(brLocal('2026-07-01', '21:00'), brLocal('2026-07-02', '06:00')),
    ).toBe(7 * 60);
  });
});

describe('fatorHoraExtra (50% dia útil, 100% domingo/feriado)', () => {
  it('dia útil → 0.5', () => expect(fatorHoraExtra(false)).toBe(0.5));
  it('domingo/feriado → 1.0', () => expect(fatorHoraExtra(true)).toBe(1.0));
});

describe('casarRegraBot (match por palavra-chave)', () => {
  const regras = [
    { id: 'r1', gatilhos: 'atraso, demorando', ativa: true },
    { id: 'r2', gatilhos: 'alergia, glúten', ativa: true },
    { id: 'r3', gatilhos: 'reserva, mesa', ativa: false },
  ];
  it('casa por palavra contida, ignorando caixa', () => {
    expect(casarRegraBot('Meu pedido está ATRASO', regras)?.id).toBe('r1');
  });
  it('casa ignorando acento (glúten ~ gluten)', () => {
    expect(casarRegraBot('tenho intolerancia a gluten', regras)?.id).toBe('r2');
  });
  it('ignora regra inativa', () => {
    expect(casarRegraBot('quero uma reserva de mesa', regras)).toBeNull();
  });
  it('sem gatilho → null', () => {
    expect(casarRegraBot('bom dia, tudo bem?', regras)).toBeNull();
  });
});

describe('custoTotalFicha (ficha aninhada, custo recursivo)', () => {
  // molho (rend 10) = 20 de tomate a 2 = 40 → custo/porção 4
  // lasanha (rend 1) = 3 porções de molho (sub) + 5 de massa a 1
  const mapa = {
    molho: {
      rendimento: 10,
      ingredientes: [{ quantidade: 20, fatorCorrecao: 1, custoUnitario: 2 }],
    },
    lasanha: {
      rendimento: 1,
      ingredientes: [
        { quantidade: 3, fatorCorrecao: 1, custoUnitario: 0, subFichaId: 'molho' },
        { quantidade: 5, fatorCorrecao: 1, custoUnitario: 1 },
      ],
    },
  };
  it('sub-ficha entra pelo custo/porção', () => {
    // 3 × (40/10) + 5 × 1 = 12 + 5 = 17
    expect(custoTotalFicha('lasanha', mapa)).toBe(17);
  });
  it('ficha simples soma direto', () => {
    expect(custoTotalFicha('molho', mapa)).toBe(40);
  });
  it('ciclo não trava (ramo repetido conta 0)', () => {
    const ciclico = {
      a: { rendimento: 1, ingredientes: [{ quantidade: 1, fatorCorrecao: 1, custoUnitario: 0, subFichaId: 'b' }] },
      b: { rendimento: 1, ingredientes: [{ quantidade: 1, fatorCorrecao: 1, custoUnitario: 0, subFichaId: 'a' }] },
    };
    expect(custoTotalFicha('a', ciclico)).toBe(0);
  });
  // Margem de perda (mig 318): somada ao custo INTEIRO da ficha, com a embalagem da venda (dono, 14/10/2026).
  it('margem de perda: soma a % sobre o custo inteiro, em cada venda; sem margem, igual a antes', () => {
    const ficha = (margemPerda?: number) => ({
      burger: {
        rendimento: 1,
        margemPerda,
        ingredientes: [
          { quantidade: 8, fatorCorrecao: 1, custoUnitario: 1 },
          { quantidade: 1, fatorCorrecao: 1, custoUnitario: 0.5, somenteBalcao: true },
          { quantidade: 1, fatorCorrecao: 1, custoUnitario: 1.5, somenteDelivery: true },
        ],
      },
    });
    expect(custoTotalFicha('burger', ficha(), 'balcao')).toBe(8.5);
    expect(custoTotalFicha('burger', ficha(0), 'balcao')).toBe(8.5);
    expect(custoTotalFicha('burger', ficha(10), 'balcao')).toBeCloseTo(9.35, 10); // (8 + 0,50) × 1,10
    expect(custoTotalFicha('burger', ficha(10), 'delivery')).toBeCloseTo(10.45, 10); // (8 + 1,50) × 1,10
    expect(custoTotalFicha('burger', ficha(10), 'nenhum')).toBeCloseTo(8.8, 10); // só os ingredientes, × 1,10
    expect(custoTotalFicha('burger', ficha(10), 'balcao', true)).toBeCloseTo(10.45, 10); // mesma embalagem
  });
  it('margem de perda: a sub-receita traz a dela; a da ficha vale sobre o total', () => {
    const mapa = {
      molho: { rendimento: 2, margemPerda: 25, ingredientes: [{ quantidade: 1, fatorCorrecao: 1, custoUnitario: 4 }] },
      prato: { rendimento: 1, margemPerda: 10, ingredientes: [{ quantidade: 1, fatorCorrecao: 1, custoUnitario: 0, subFichaId: 'molho' }] },
      feito: { rendimento: 1, ingredientes: [{ quantidade: 2, fatorCorrecao: 1, custoUnitario: 99, fichaDoItemId: 'molho' }] },
    };
    expect(custoTotalFicha('molho', mapa)).toBe(5); // 4 × 1,25
    expect(custoTotalFicha('prato', mapa)).toBeCloseTo(2.75, 10); // 5 ÷ 2 = 2,50 × 1,10
    expect(custoTotalFicha('feito', mapa)).toBe(5); // 2 × (5 ÷ 2), sem margem própria
  });
  it('custo delivery inclui a linha somenteDelivery; balcão a ignora', () => {
    // burger (rend 1) = 8 de carne a 1 (balcão) + 1 embalagem a 1,5 (só delivery)
    const comEmbalagem = {
      burger: {
        rendimento: 1,
        ingredientes: [
          { quantidade: 8, fatorCorrecao: 1, custoUnitario: 1 },
          { quantidade: 1, fatorCorrecao: 1, custoUnitario: 1.5, somenteDelivery: true },
        ],
      },
    };
    expect(custoTotalFicha('burger', comEmbalagem)).toBe(8); // só os ingredientes
    expect(custoTotalFicha('burger', comEmbalagem, 'balcao')).toBe(8); // balcão: ignora a embalagem do delivery
    expect(custoTotalFicha('burger', comEmbalagem, 'delivery')).toBe(9.5); // delivery: 8 + 1,5
  });
  // Embalagem do balcão (mig 317) e a chave da empresa "mesma embalagem no balcão e no delivery".
  describe('embalagem do balcão e do delivery', () => {
    // burger (rend 1) = 8 de carne + papel do balcão a 0,30 + caixa do delivery a 1,50
    const doisCadastros = {
      burger: {
        rendimento: 1,
        ingredientes: [
          { quantidade: 8, fatorCorrecao: 1, custoUnitario: 1 },
          { quantidade: 1, fatorCorrecao: 1, custoUnitario: 0.3, somenteBalcao: true },
          { quantidade: 1, fatorCorrecao: 1, custoUnitario: 1.5, somenteDelivery: true },
        ],
      },
    };
    it('dois cadastros: a venda de balcão soma a embalagem do balcão; a de delivery, a do delivery', () => {
      expect(custoTotalFicha('burger', doisCadastros, 'balcao')).toBeCloseTo(8.3, 10);
      expect(custoTotalFicha('burger', doisCadastros, 'delivery')).toBeCloseTo(9.5, 10);
      expect(custoTotalFicha('burger', doisCadastros)).toBe(8); // produção, feito na loja: nenhuma das duas
    });
    it('mesma embalagem: a do delivery vale para as duas vendas; a do balcão fica guardada e não conta', () => {
      expect(custoTotalFicha('burger', doisCadastros, 'balcao', true)).toBeCloseTo(9.5, 10);
      expect(custoTotalFicha('burger', doisCadastros, 'delivery', true)).toBeCloseTo(9.5, 10);
      expect(custoTotalFicha('burger', doisCadastros, 'nenhum', true)).toBe(8);
    });
    it('a sub-receita segue a mesma venda; o produto feito na loja entra só com os ingredientes', () => {
      const mapa = {
        ...doisCadastros,
        combo: { rendimento: 1, ingredientes: [{ quantidade: 2, fatorCorrecao: 1, custoUnitario: 0, subFichaId: 'burger' }] },
        prato: { rendimento: 1, ingredientes: [{ quantidade: 2, fatorCorrecao: 1, custoUnitario: 99, fichaDoItemId: 'burger' }] },
      };
      expect(custoTotalFicha('combo', mapa, 'balcao')).toBeCloseTo(16.6, 10); // 2 × 8,30
      expect(custoTotalFicha('combo', mapa, 'delivery')).toBeCloseTo(19, 10); // 2 × 9,50
      expect(custoTotalFicha('combo', mapa, 'balcao', true)).toBeCloseTo(19, 10);
      expect(custoTotalFicha('prato', mapa, 'balcao')).toBe(16); // 2 × 8: embalagem não é custo do insumo
      expect(custoTotalFicha('prato', mapa, 'delivery', true)).toBe(16);
    });
  });
});

describe('fichaAlcancavel (detecção de ciclo em sub-fichas)', () => {
  const arestas: Record<string, string[]> = { lasanha: ['molho'], molho: ['fundo'], fundo: [] };
  it('alcança transitivamente (lasanha → fundo)', () => {
    expect(fichaAlcancavel('lasanha', 'fundo', arestas)).toBe(true);
  });
  it('não alcança quando não há caminho (fundo → lasanha)', () => {
    expect(fichaAlcancavel('fundo', 'lasanha', arestas)).toBe(false);
  });
  it('origem = destino é alcançável (auto-referência)', () => {
    expect(fichaAlcancavel('molho', 'molho', arestas)).toBe(true);
  });
});

describe('ui prefs (sanitize + merge parcial)', () => {
  it('sanitize mantém só chaves válidas', () => {
    expect(sanitizeUiPrefs({ sidebar: 'collapsed', side: 'right', foo: 1 })).toEqual({
      sidebar: 'collapsed',
      side: 'right',
    });
  });
  it('sanitize ignora valores inválidos', () => {
    expect(sanitizeUiPrefs({ sidebar: 'xpto', side: 'up' })).toEqual({});
  });
  it('default vazio', () => expect(mergeUiPrefs(undefined, undefined)).toEqual({}));
  it('patch parcial preserva o resto', () => {
    expect(mergeUiPrefs({ sidebar: 'expanded', side: 'left' }, { side: 'right' })).toEqual({
      sidebar: 'expanded',
      side: 'right',
    });
  });
  it('patch inválido não altera o atual', () => {
    expect(mergeUiPrefs({ side: 'left' }, { side: 'diagonal' })).toEqual({ side: 'left' });
  });
});

describe('venceLWW (conflito de sync last-write-wins)', () => {
  const t1 = '2026-07-04T10:00:00Z';
  const t2 = '2026-07-04T10:05:00Z';
  it('remoto mais novo vence', () => {
    expect(venceLWW(t1, t2, 'a', 'b')).toBe('remoto');
  });
  it('local mais novo vence', () => {
    expect(venceLWW(t2, t1, 'a', 'b')).toBe('local');
  });
  it('empate no timestamp desempata por id (determinístico)', () => {
    expect(venceLWW(t1, t1, 'a', 'b')).toBe('remoto'); // 'b' > 'a'
    expect(venceLWW(t1, t1, 'b', 'a')).toBe('local');
  });
  it('deveAplicarRemoto reflete o vencedor', () => {
    expect(deveAplicarRemoto(t1, t2, 'a', 'b')).toBe(true);
    expect(deveAplicarRemoto(t2, t1, 'a', 'b')).toBe(false);
  });
});

describe('furoCmv (desvio − desperdício registrado)', () => {
  it('desvio 300, desperdício 120 → furo 180', () => {
    expect(furoCmv(300, 120)).toBe(180);
  });
  it('desperdício explica todo o desvio → furo 0', () => {
    expect(furoCmv(150, 150)).toBe(0);
  });
  it('desperdício maior que o desvio → furo negativo', () => {
    expect(furoCmv(100, 130)).toBe(-30);
  });
});

describe('estorno neutraliza o efeito líquido', () => {
  it('saída + entrada inversa de mesma qtd → saldo zero', () => {
    expect(
      saldoLedger([
        { tipo: 'saida', quantidade: 7 },
        { tipo: 'entrada', quantidade: 7 },
      ]),
    ).toBe(0);
  });
});

describe('saldoLedger (saldo derivado do ledger)', () => {
  it('soma entrada, subtrai saída, aplica ajuste sinalizado', () => {
    expect(
      saldoLedger([
        { tipo: 'entrada', quantidade: 10 },
        { tipo: 'saida', quantidade: 3 },
        { tipo: 'ajuste', quantidade: -2 },
        { tipo: 'entrada', quantidade: '5' },
      ]),
    ).toBe(10); // 10 -3 -2 +5
  });
  it('sem movimentos é zero', () => {
    expect(saldoLedger([])).toBe(0);
  });
});

describe('proximaData (recorrência de títulos)', () => {
  it('semanal soma 7 dias', () => {
    expect(proximaData('2026-07-03', 'semanal')).toBe('2026-07-10');
  });
  it('quinzenal soma 15 dias', () => {
    expect(proximaData('2026-07-03', 'quinzenal')).toBe('2026-07-18');
  });
  it('mensal soma 1 mês', () => {
    expect(proximaData('2026-07-03', 'mensal')).toBe('2026-08-03');
  });
  it('nenhuma ou sem base retorna null', () => {
    expect(proximaData('2026-07-03', 'nenhuma')).toBeNull();
    expect(proximaData(null, 'mensal')).toBeNull();
  });

  // FIN-R2-23 (auditoria de 29/11/2026): a data seguinte é a mesma em qualquer fuso do processo. Antes, o vencimento de
  // 01/02/2027 virava 04/03/2027 no servidor da loja (São Paulo) e 01/03/2027 na nuvem (UTC).
  it.each(['America/Sao_Paulo', 'UTC', 'Asia/Tokyo', 'Pacific/Honolulu'])('FIN-R2-23: a mesma data civil no fuso %s', (fuso) => {
    const antes = process.env.TZ;
    process.env.TZ = fuso;
    try {
      expect(proximaData('2027-02-01', 'mensal')).toBe('2027-03-01');
      expect(proximaData('2027-01-15', 'mensal')).toBe('2027-02-15');
      expect(proximaData('2026-12-10', 'mensal')).toBe('2027-01-10');
      expect(proximaData('2026-11-30', 'semanal')).toBe('2026-12-07');
      expect(proximaData('2026-12-25', 'semanal')).toBe('2027-01-01');
      expect(proximaData('2027-02-20', 'quinzenal')).toBe('2027-03-07');
      // Decisão recomendada (dono): o dia que o mês não tem vai para o último dia do mês, sem pular para o seguinte.
      expect(proximaData('2027-01-31', 'mensal')).toBe('2027-02-28');
      expect(proximaData('2028-01-31', 'mensal')).toBe('2028-02-29');
      expect(proximaData('2027-03-31', 'mensal')).toBe('2027-04-30');
      expect(proximaData('2027-08-31', 'mensal')).toBe('2027-09-30');
    } finally {
      if (antes === undefined) delete process.env.TZ;
      else process.env.TZ = antes;
    }
  });
});

describe('resolverColaboradorTarefa (late-binding tarefa→escala)', () => {
  it('override explícito vence a alocação', () => {
    expect(resolverColaboradorTarefa('c_override', 'c_escala')).toBe('c_override');
  });
  it('sem override usa quem está na escala', () => {
    expect(resolverColaboradorTarefa(null, 'c_escala')).toBe('c_escala');
  });
  it('sem override e sem alocação resolve para ninguém', () => {
    expect(resolverColaboradorTarefa(null, null)).toBeNull();
    expect(resolverColaboradorTarefa(undefined, undefined)).toBeNull();
  });
});

describe('escopoPermiteSetor (RBAC por setor)', () => {
  it('supervisor NÃO lê dados de outro setor', () => {
    expect(escopoPermiteSetor('supervisao', 'setor_A', 'setor_B')).toBe(false);
  });
  it('supervisor lê dados do próprio setor', () => {
    expect(escopoPermiteSetor('supervisao', 'setor_A', 'setor_A')).toBe(true);
  });
  it('supervisor sem setor definido não acessa recurso de setor', () => {
    expect(escopoPermiteSetor('supervisao', null, 'setor_A')).toBe(false);
  });
  it('gerente e presidente não têm restrição de setor', () => {
    expect(escopoPermiteSetor('gerente', null, 'setor_B')).toBe(true);
    expect(escopoPermiteSetor('presidente', 'setor_A', 'setor_B')).toBe(true);
  });
});

describe('comRetryUnico (retry do NSR na colisão de unique)', () => {
  it('repete na violação 23505 e depois conclui', async () => {
    let n = 0;
    const r = await comRetryUnico(async () => {
      n++;
      if (n < 3) throw { code: '23505' };
      return `ok-tentativa-${n}`;
    });
    expect(r).toBe('ok-tentativa-3');
    expect(n).toBe(3);
  });
  it('propaga erro que não é 23505', async () => {
    await expect(
      comRetryUnico(async () => {
        throw { code: '23502' };
      }),
    ).rejects.toMatchObject({ code: '23502' });
  });
  it('estoura as tentativas e propaga a última 23505', async () => {
    let n = 0;
    await expect(
      comRetryUnico(async () => {
        n++;
        throw { code: '23505' };
      }, 3),
    ).rejects.toMatchObject({ code: '23505' });
    expect(n).toBe(3);
  });
});
