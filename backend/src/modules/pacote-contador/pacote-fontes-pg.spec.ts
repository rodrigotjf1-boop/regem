import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { paraCentavos } from '../../util/dinheiro';
import { URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { DEZEMBRO, HOJE, montarPacote, SEGREDOS, type CasaDoPacote, type Dezembro } from './pacote-banco.teste-spec';
import { comporMes, somaDoMes, type Fatos } from './pacote.composicao';
import type { MesLido } from './pacote-fontes.service';
import { PARTE, PARTES, partesDoMes, O_QUE_VAI_DE_FABRICA, type ParteId } from './pacote.partes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As leituras do pacote contra o Postgres, com os serviços de verdade. A régua é uma só: o número do pacote é o da tela de onde ele sai.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(180_000);

comBanco('as leituras do pacote do mês (Postgres)', () => {
  const p = montarPacote('pacote_fontes');
  let casa: CasaDoPacote;
  let dez: Dezembro;
  let lido: MesLido;

  const ler = async (loja: string | null = null, partes: readonly ParteId[] = PARTES, x: { t?: string; mes?: string } = {}): Promise<MesLido> => {
    const recorte = await p.fontes.recorte({ tenantId: x.t ?? casa.t, mes: x.mes ?? DEZEMBRO, hoje: HOJE, loja });
    if (!recorte) throw new Error('a loja não é da empresa');
    return p.fontes.ler(recorte, partes, true);
  };
  const de = <P extends ParteId>(id: P, m: MesLido = lido): Extract<Fatos[P], { ligada: true }>['fatos'] => {
    const f = m.fatos[id];
    if (!f?.ligada) throw new Error(`${id} não está ligada: ${(f as any)?.porque}`);
    return f.fatos as any;
  };

  beforeAll(async () => {
    await p.subir();
    casa = await p.novaEmpresa();
    dez = await p.semearDezembro(casa);
    lido = await ler();
  });
  afterAll(() => p.descer());

  describe('as vendas', () => {
    it('são as de Relatórios, loja por loja e no total', async () => {
      const { porLoja } = de('vendas');
      expect(porLoja.map((l) => [l.loja.nome, l.venda])).toEqual([
        ['Loja Centro', { centavos: 30_400, quantos: 6 }], ['Loja Norte', { centavos: 4_500, quantos: 2 }], ['Sem loja', { centavos: 1_500, quantos: 1 }],
      ]);
      const naTela = async (loja: string | null) => {
        const [v, caixa, valores] = [
          await p.relatorios.vendasOficiais(casa.t, '2026-12-01', '2026-12-31', true, loja), await p.relatorios.operacoesCaixa(casa.t, '2026-12-01', '2026-12-31', true, loja),
          await p.relatorios.conferenciaValores(casa.t, '2026-12-01', '2026-12-31', true, loja),
        ];
        return {
          venda: { centavos: paraCentavos(v.resumo.faturado), quantos: v.resumo.vendas }, taxa: paraCentavos(v.resumo.gorjeta),
          formas: v.porForma.reduce((s: number, f: any) => s + paraCentavos(f.total), 0),
          cancelamentos: { centavos: paraCentavos(caixa.cancelamentosTotal.valor), quantos: caixa.cancelamentosTotal.qtd }, descontos: paraCentavos(valores.total.descontoLoja),
        };
      };
      const noPacote = (L: typeof porLoja) => ({
        venda: { centavos: L.reduce((s, l) => s + l.venda.centavos, 0), quantos: L.reduce((s, l) => s + l.venda.quantos, 0) }, taxa: L.reduce((s, l) => s + l.taxaDeServico, 0),
        formas: L.reduce((s, l) => s + l.formas.reduce((x, f) => x + f.centavos, 0), 0),
        cancelamentos: { centavos: L.reduce((s, l) => s + l.cancelamentos.centavos, 0), quantos: L.reduce((s, l) => s + l.cancelamentos.quantos, 0) }, descontos: L.reduce((s, l) => s + l.descontos, 0),
      });
      expect(noPacote(porLoja)).toEqual(await naTela(null));
      expect(noPacote([porLoja[0]])).toEqual(await naTela(casa.centro));
      expect(noPacote([porLoja[1]])).toEqual(await naTela(casa.norte));
      expect(noPacote(porLoja)).toEqual({ venda: { centavos: 36_400, quantos: 9 }, taxa: 1_000, formas: 33_100, cancelamentos: { centavos: 2_500, quantos: 1 }, descontos: 500 });
    });

    it('por forma e por canal, com a conta aberta à parte', () => {
      const [centro, norte] = de('vendas').porLoja;
      expect(centro.formas.map((f) => [f.nome, f.centavos])).toEqual([['Dinheiro', 5_800], ['Pix', 7_100], ['Cartão de crédito', 10_000], ['Cartão de débito', 2_000], ['Pago no iFood', 5_500]]);
      expect(norte.formas.map((f) => [f.nome, f.centavos])).toEqual([['Dinheiro', 1_200]]);
      expect([centro.abertas, norte.abertas]).toEqual([1, 0]);
      const canais = de('vendas').canais.map((c) => [c.lojaId === casa.centro ? 'Centro' : c.lojaId === casa.norte ? 'Norte' : 'Sem loja', c.nome, c.venda.centavos, c.recebido, c.notas.centavos, c.semNota.centavos]);
      expect(canais).toEqual([
        ['Centro', 'Balcão e salão', 19_800, 19_800, 6_800, 13_000], ['Centro', 'Cardápio digital', 5_100, 5_100, 0, 5_100], ['Centro', 'iFood', 5_500, 5_500, 5_500, 0],
        ['Norte', 'Balcão e salão', 1_200, 1_200, 0, 1_200], ['Norte', '99', 3_300, 0, 0, 3_300], ['Sem loja', 'Balcão e salão', 1_500, 1_500, 0, 1_500],
      ]);
    });

    it('a planilha, somada por dia, dá o mesmo total, e a venda da última hora do ano é de dezembro', () => {
      const { vendas, formas, cancelamentos, descontos } = lido.detalhes.vendas!;
      expect(vendas.reduce((s, v) => s + v.valor.centavos, 0)).toBe(36_400);
      expect(formas.reduce((s, f) => s + f.centavos, 0)).toBe(33_100);
      expect(vendas.filter((v) => v.dia === '2026-12-31').map((v) => v.valor)).toEqual([{ centavos: 2_000, quantos: 1 }]);
      expect(vendas.every((v) => v.dia.startsWith(DEZEMBRO))).toBe(true);
      expect(cancelamentos.map((c) => [c.dia, c.canal, c.valor.centavos])).toEqual([['2026-12-15', 'balcao', 2_500]]);
      expect(descontos.map((d) => [d.dia, d.canal, d.valor.centavos])).toEqual([['2026-12-13', 'ifood', 500]]);
    });
  });

  describe('as notas', () => {
    it('o mês é o da chave, e a de teste, a simulada e a de janeiro ficam fora', () => {
      const [centro, norte] = de('emitidas').porLoja;
      expect(centro).toMatchObject({ autorizadas: { centavos: 12_300, quantos: 3 }, canceladas: 1, inutilizadas: 2, esperando: 0, arquivos: 6, semArquivo: 0 });
      expect(norte).toMatchObject({ autorizadas: { centavos: 0, quantos: 0 }, canceladas: 0, inutilizadas: 0, arquivos: 0 });
      expect(lido.detalhes.notas!.relacao.map((n) => [n.numero, n.centavos, n.situacao, n.canal])).toEqual([
        [101, 4_800, 'Autorizada', 'Balcão e salão'], [102, 10_000, 'Recusada pela SEFAZ', 'Balcão e salão'], [103, 5_500, 'Autorizada', 'iFood'],
        [104, 5_100, 'Cancelada', 'Cardápio digital'], [105, 2_000, 'Autorizada', 'Balcão e salão'],
      ]);
      const { oficiais, inutilizados } = lido.detalhes.notas!;
      expect([oficiais.notas.length, oficiais.eventos.length, oficiais.inutilizacoes.length]).toEqual([3 + 1, 1, 1]); // os seis arquivos que a tela conta
      expect(inutilizados).toMatchObject([{ loja: { nome: 'Loja Centro' }, serie: 1, de: 106, ate: 107, protocolo: null }]);
    });

    it('cada venda sem nota tem o motivo dela, e a conta fecha', () => {
      const { semNota } = de('emitidas');
      expect(semNota.map((s) => [s.loja, s.motivo, s.vendas, s.centavos])).toEqual([
        ['Loja Centro', 'A SEFAZ não respondeu em 12/12', 1, 10_000], ['Loja Centro', 'A nota foi cancelada, e a venda ficou', 1, 5_100], ['Loja Centro', 'Produto sem o código fiscal', 1, 3_000],
        ['Loja Norte', 'A emissão de notas está desligada na loja', 1, 1_200], ['Loja Norte', 'O pedido não virou venda no caixa', 1, 3_300],
        ['Sem loja', 'A emissão de notas está desligada na loja', 1, 1_500],
      ]);
      const lista = lido.detalhes.notas!.semNota;
      expect(lista.map((v) => [v.centavos, v.canal, v.nota?.numero ?? null, v.nota?.codigo ?? null])).toEqual([
        [1_200, 'Balcão e salão', null, null], [3_000, 'Balcão e salão', null, null], [10_000, 'Balcão e salão', 102, '217'], [5_100, 'Cardápio digital', 104, null],
        [1_500, 'Balcão e salão', null, null], [3_300, '99', null, null],
      ]);
      expect(lista.map((v) => v.motivo).sort()).toEqual(semNota.flatMap((s) => Array(s.vendas).fill(s.motivo)).sort());
    });

    it('a soma do alto da tela sai dos mesmos números, e a diferença se mostra', () => {
      expect(somaDoMes(lido.fatos)).toMatchObject({
        venda: { centavos: 36_400, quantos: 9 }, notas: { centavos: 12_300, quantos: 3 }, semNota: { centavos: 24_100, quantos: 6 }, notaBate: true, diferencaDaNota: 0,
        // O pedido da 99 que não virou venda no caixa não tem forma de pagamento: é a diferença.
        formas: { centavos: 33_100, bate: false, diferenca: -3_300 }, taxaDeServico: 1_000,
      });
    });
  });

  it('as compras: as notas da SEFAZ e o cupom por foto', () => {
    const { porLoja, cupons, semFoto, semBusca } = de('compra');
    expect(porLoja).toEqual([
      { loja: { id: casa.centro, nome: 'Loja Centro' }, notas: { centavos: 40_050, quantos: 2 }, soResumo: 1, parada: null, fora: 1 },
      { loja: { id: casa.norte, nome: 'Loja Norte' }, notas: { centavos: 0, quantos: 0 }, soResumo: 0, parada: 'a busca das notas na SEFAZ não está ligada', fora: 0 },
    ]);
    expect([cupons, semFoto, semBusca]).toEqual([{ centavos: 12_345, quantos: 1 }, 0, false]);
    expect(lido.detalhes.compra!.oficiais).toHaveLength(1);
    expect(lido.detalhes.compra!.cupons).toMatchObject([{ dia: '2026-12-17', diaImpresso: true, quem: 'Atacarejo Sol', centavos: 12_345, loja: { nome: 'Loja Norte' } }]);
  });

  it('a bebida de revenda: a venda é a de Relatórios › Itens', async () => {
    const { itens, semCodigo } = de('bebida');
    expect(itens.map((i) => [i.loja, i.nome, i.quantidade, i.centavos])).toEqual([['Loja Centro', 'Refrigerante lata', 6, 4_800], ['Loja Norte', 'Cerveja long neck', 1, 1_200]]);
    expect(semCodigo).toBe(1);
    const naTela = (await p.relatorios.rankingProdutos(casa.t, '2026-12-01', '2026-12-31', true, null)).itens;
    for (const i of itens) expect(paraCentavos(naTela.find((x: any) => x.produtoId === i.produtoId)!.faturamento)).toBe(i.centavos);
  });

  it('a contagem volta para a virada, com o custo do dia 31', () => {
    const { ultimoDia, contaAte, porLoja } = de('estoque');
    expect([ultimoDia, contaAte]).toEqual(['2026-12-31', '2027-01-05']);
    const [centro, norte] = porLoja;
    expect(centro.itens.map((i) => [i.nome, i.contado, i.dia, i.quantidade, i.custo, i.centavos, i.deHoje])).toEqual([
      ['Farinha de trigo', 8, '2027-01-02', 10, 5, 5_000, false], ['Queijo prato', 3, '2027-01-02', 2, 30, 6_000, false],
    ]);
    expect(centro.semContar).toBe(1);
    expect(norte).toMatchObject({ itens: [], semContar: 0 });
  });

  it('o que ficou para receber na virada, pelo prazo combinado', () => {
    const { itens, fora } = de('areceber');
    expect(itens.map((i) => [i.loja, i.nome, i.centavos])).toEqual([['Loja Centro', 'Cartão de crédito', 10_000], ['Loja Centro', 'Cartão de débito', 2_000]]);
    expect(fora).toEqual([]);
  });

  it('o Pix transferido que o presidente marcou "Não caiu" entra no que ficou a receber; o confirmado, o devolvido no caixa e o de outra empresa, não', async () => {
    const outra = await p.novaEmpresa();
    const recebido = async (t: string, loja: string | null, dia: string, reais: number, caiu: boolean | null, estornar = false): Promise<void> => {
      const novo = `insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, data, categoria, forma, conferencia, estorno_de, comanda_id, created_at)
        values ($1, $2, $3, $4, $5::date, 'venda', 'Pix transferido', $6, $7, (select id from comanda where tenant_id = $1 order by id limit 1), ($5::date + time '20:00') at time zone 'America/Sao_Paulo') returning id::text as id`;
      const [{ id }] = await p.q(novo, [t, loja, 'entrada', reais, dia, JSON.stringify({ comprovante: true }), null]);
      if (caiu !== null) await p.q('insert into pix_transferido_resposta (lancamento_id, tenant_id, caiu) values ($1, $2, $3)', [id, t, caiu]);
      if (estornar) await p.q(novo, [t, loja, 'saida', reais, dia, null, id]);
    };
    await recebido(casa.t, casa.centro, '2026-12-12', 45, false);
    await recebido(casa.t, casa.centro, '2026-12-14', 5, false);
    await recebido(casa.t, casa.norte, '2026-12-14', 60, true);
    await recebido(casa.t, casa.norte, '2026-12-14', 61, null);
    await recebido(casa.t, casa.norte, '2026-12-15', 62, false, true);
    await recebido(casa.t, casa.norte, '2027-01-02', 63, false);
    await recebido(outra.t, outra.centro, '2026-12-14', 64, false);
    const { itens } = de('areceber', await ler(null, ['areceber']));
    for (const tabela of ['pix_transferido_resposta', "lancamento_caixa where forma = 'Pix transferido' and"]) await p.q(`delete from ${tabela}${tabela.endsWith('and') ? '' : ' where'} tenant_id = $1`, [casa.t]);
    expect(itens.filter((i) => i.grupo === 'pix_transferido').map((i) => [i.loja, i.nome, i.centavos, i.porque])).toEqual([
      ['Loja Centro', 'Pix transferido que não caiu', 5_000, 'Conferido, e não estava na conta: as vendas de 12 e 14/12'],
    ]);
  });

  it('o extrato, conta por conta, com os dias que faltam', () => {
    const { contas, conciliacao } = de('extrato');
    expect(contas.map((x) => [x.nome, x.ate, x.faltam, x.movimentos, x.foraDaLoja])).toEqual([
      ['Loja Centro', '2026-12-31', [], 2, 1], ['Loja Norte', '2026-12-28', ['2026-12-29', '2026-12-30', '2026-12-31'], 1, 0],
    ]);
    expect(conciliacao).toEqual({ fechada: false });
    expect(lido.detalhes.contas.map((x) => x.movimentos.map((m) => [m.dia, m.centavos]))).toEqual([[['2026-12-10', 7_100], ['2026-12-11', -31_040]], [['2026-12-15', 1_200]]]);
  });

  it('o ponto: as horas do espelho da tela, a batida que falta e o dia abonado sem o porquê', async () => {
    const { pessoas, naSecullum, semPonto, pelaMetade } = de('ponto');
    const resumo = Object.fromEntries(pessoas.map((x) => [x.nome, [x.loja.nome, x.faltas, x.atrasos, x.incompletos.map((i) => `${i.dia} ${i.falta}`)]]));
    expect(resumo).toEqual({
      'Carla Dias': ['Loja Norte', 0, 0, []],
      'Helena Castro': ['Loja Centro', 1, 1, ['2026-12-03 saida']],
      'Igor Martins': ['Loja Norte', 0, 0, ['2026-12-06 saida']],
      'Paula Ferraz': ['Loja Centro', 0, 0, ['2026-12-09 intervalo']],
    });
    expect([naSecullum, semPonto, pelaMetade]).toEqual([[], [], []]);
    const helena = pessoas.find((x) => x.nome === 'Helena Castro')!;
    const espelho = await new (await import('../ponto/ponto.service')).PontoService(p.db, p.auditoria, {} as any, {} as any, {} as any, {} as any)
      .espelho(casa.t, dez.helena, '2026-12-01', '2026-12-31', null);
    expect([helena.extraMin, helena.noiteMin]).toEqual([espelho.totalExtraMin, espelho.totalNoturnoMin]);
    expect(helena.extraMin).toBeGreaterThan(0);
    const carla = pessoas.find((x) => x.nome === 'Carla Dias')!;
    expect(carla.dias.map((d) => [d.dia, d.vale])).toEqual([
      ['2026-12-05', 'trabalhado'], ['2026-12-14', 'abonado'], ['2026-12-15', 'abonado'], ['2026-12-16', 'abonado'], ['2026-12-17', 'abonado'],
    ]);
  });

  it('a equipe: quem entrou, quem saiu e quem ficou fora, só com as datas', () => {
    expect(de('equipe').mudancas.map((m) => [m.nome, m.texto, m.detalhe, m.falta])).toEqual([
      ['Ana Souza', 'Entrou em 07/12/2026', 'Atendente, CLT 5x2, em experiência', null],
      ['Fábio Lima', 'Saiu em 19/12/2026', 'Cozinheiro. Pedido de demissão. Aviso trabalhado desde 19/11/2026', null],
      ['Carla Dias', 'Afastamento de 4 dias', 'De 14/12 a 17/12', null],
      ['Bruno Nunes', 'Férias de 14 dias', 'De 28/12 a 10/01/2027', null],
    ]);
  });

  it('a jornada: a regra da Escala, o tipo do cadastro e o que falta', () => {
    expect(de('jornada').pessoas.map((x) => [x.nome, x.horasPorSemana, x.horario, x.folgas, x.falta])).toEqual([
      ['Ana Souza', null, null, null, 'horario'], ['Carla Dias', 30, '10:00 às 16:00', '2 por semana, sem dia fixo', null],
      ['Helena Castro', 30, '17:00 às 23:00', 'segunda e terça', null], ['Igor Martins', null, null, null, 'horario'], ['Paula Ferraz', null, null, null, 'jornada'],
    ]);
  });

  it('a gorjeta ainda não está ligada, e a taxa de serviço continua dita nas vendas', () => {
    expect(lido.fatos.gorjeta).toEqual({ ligada: false, porque: 'A divisão da gorjeta ainda não é feita no Regem', onde: null });
    expect(de('vendas').porLoja.map((l) => l.taxaDeServico)).toEqual([1_000, 0, 0]);
  });

  describe('quem olha', () => {
    const doGerente = PARTES.filter((x) => PARTE[x].gerente);
    const contexto = (m: MesLido, valores: boolean) => ({ mes: m.recorte.mes, hoje: HOJE, lojas: m.recorte.lojas, valores });

    it('o gerente lê só a loja dele, sem valor nenhum', async () => {
      const norte = await ler(casa.norte, doGerente);
      expect(norte.recorte).toMatchObject({ loja: casa.norte, lojas: [{ id: casa.norte, nome: 'Loja Norte' }] });
      expect(de('ponto', norte).pessoas.map((x) => x.nome)).toEqual(['Carla Dias', 'Igor Martins']);
      expect(de('equipe', norte).mudancas.map((m) => m.nome)).toEqual(['Carla Dias', 'Bruno Nunes']);
      expect(de('jornada', norte).pessoas.map((x) => x.nome)).toEqual(['Carla Dias', 'Igor Martins']);
      expect(de('estoque', norte).porLoja.map((l) => l.loja.nome)).toEqual(['Loja Norte']);
      const centro = await ler(casa.centro, doGerente);
      expect(de('estoque', centro).porLoja[0].itens).toHaveLength(2);
      for (const m of [norte, centro]) {
        const naTela = comporMes(doGerente, m.fatos, contexto(m, false)).map(({ linhas: _linhas, ...c }) => c);
        expect(naTela.map((c) => c.id)).toEqual(doGerente);
        expect(JSON.stringify(naTela)).not.toContain('R$');
        expect(naTela.flatMap((c) => c.secoes.flatMap((s) => s.linhas.map((l) => l.centavos))).filter((v) => v !== null)).toEqual([]);
      }
    });

    it('a loja de outra empresa não abre, e outra empresa não vê nada desta', async () => {
      const outra = await p.novaEmpresa();
      expect(await p.fontes.recorte({ tenantId: outra.t, mes: DEZEMBRO, hoje: HOJE, loja: casa.centro })).toBeNull();
      const m = await ler(null, PARTES, { t: outra.t });
      expect(somaDoMes(m.fatos)).toMatchObject({ venda: { centavos: 0, quantos: 0 }, notas: null, semNota: null });
      expect(PARTES.filter((x) => m.fatos[x]?.ligada)).toEqual(['vendas', 'bebida', 'estoque', 'areceber', 'equipe', 'jornada']);
      expect(m.detalhes).toMatchObject({ notas: null, compra: null, contas: [], espelhos: [] });
      expect(m.detalhes.cadastro.size).toBe(0);
      for (const nome of ['Helena', 'Igor', 'Farinha', 'Refrigerante', 'Atacarejo', '4821']) expect(semSorteio(m)).not.toContain(nome);
    });

    it('o motivo de um dia, de uma saída ou de um cancelamento não sai em lugar nenhum', () => {
      const partes = partesDoMes(DEZEMBRO, O_QUE_VAI_DE_FABRICA);
      const tudo = JSON.stringify([lido, comporMes(partes, lido.fatos, contexto(lido, true))]);
      for (const segredo of Object.values(SEGREDOS)) for (const palavra of segredo.split(' ').filter((x) => x.length > 5)) expect(tudo).not.toContain(palavra);
      // Nem que o dia abonado foi por atestado: na tela a palavra só aparece na frase do que nunca vai.
      expect(JSON.stringify(lido)).not.toMatch(/atestado/i);
    });
  });

  describe('a loja que bate o ponto na Secullum', () => {
    const dia = (data: string, situacao: string, batidas: [string, string][], horas: any = null) =>
      ({ data, situacao, escala: { inicio: '17:00', fim: '23:00' }, batidas: batidas.map(([tipo, hora]) => ({ tipo, instante: `${data}T${hora}:00-03:00` })), horas });
    const cartao = [
      dia('2026-12-10', 'lido', [['entrada', '17:20'], ['saida', '23:00']], { normais: 340, noturnas: 60, extras: 0 }), dia('2026-12-11', 'incompleto', [['entrada', '17:00']]),
      dia('2026-12-12', 'sem_batida', []), dia('2026-12-13', 'nao_lido', []),
    ];
    /** Uma empresa com a Loja Centro na Secullum desde `desde`: uma pessoa ligada ao cadastro de lá e outra não. */
    const naSecullum = async (desde: string, horas: any) => {
      const c = await p.novaEmpresa();
      const noite = await c.por('turno', { unidade_id: c.centro, nome: 'Noite', hora_inicio: '17:00', hora_fim: '23:00' });
      const [helena, igor] = [await c.daEquipe('Helena Castro', c.centro, 'Atendente'), await c.daEquipe('Igor Martins', c.centro, 'Atendente')];
      for (const d of cartao) await c.naEscala(helena, c.centro, noite, d.data);
      await c.naEscala(igor, c.centro, noite, '2026-12-14');
      await p.q(`insert into secullum_loja_periodo (tenant_id, unidade_id, de) values ($1, $2, $3)`, [c.t, c.centro, `${desde} 00:00-03`]);
      const base = { unidadeId: c.centro, calculadoEm: null, atrasos: 0, faltas: 1, atrasoMin: 0, diasTrabalhados: 2, doCalculo: null };
      p.secullum.mes = (async (_quem: unknown, _loja: unknown, { colaboradorId }: any) => ({
        competencia: DEZEMBRO, estado: 'ligado',
        pessoas: [
          { ...base, colaboradorId: helena, nome: 'Helena Castro', situacao: 'ligado', horas, dias: colaboradorId ? cartao : undefined },
          ...(colaboradorId ? [] : [{ ...base, colaboradorId: igor, nome: 'Igor Martins', situacao: 'sem_ligacao', horas: null, faltas: 0, diasTrabalhados: 0 }]),
        ],
      })) as any;
      return { ...c, helena, igor };
    };
    afterEach(() => { p.secullum.mes = null; });

    it('as horas são as do cálculo dela, e o dia que ainda não chegou não vira falta', async () => {
      const c = await naSecullum('2026-11-20', { normais: 340, noturnas: 60, extras: 45 });
      const m = await ler(null, ['ponto'], { t: c.t });
      const { pessoas, naSecullum: lojas, pelaMetade } = de('ponto', m);
      expect(pessoas).toMatchObject([{ nome: 'Helena Castro', noRegem: false, semHoras: false, extraMin: 45, noiteMin: 60, faltas: 1, atrasos: 1, incompletos: [{ dia: '2026-12-11', falta: 'saida' }] }]);
      expect(lojas).toEqual([{ loja: { id: c.centro, nome: 'Loja Centro' }, semLigacao: 1, semLeitura: ['2026-12-13'] }]);
      expect(m.detalhes.espelhos).toEqual([]);
      // Da Helena falta o dia 13; o Igor não está ligado lá.
      expect(pelaMetade).toEqual([c.helena, c.igor]);
    });

    it('a loja que saiu da Secullum não responde mais pelo mês: quem bateu o ponto lá fica pela metade, com ou sem turno na Escala', async () => {
      const c = await naSecullum('2026-11-20', { normais: 340, noturnas: 60, extras: 45 });
      await p.q('delete from escala_alocacao where tenant_id = $1 and colaborador_id = $2', [c.t, c.helena]);
      await c.bateu(c.helena, c.centro, '2026-12-01', [['17:00', 'entrada'], ['23:00', 'saida']]);
      const inteira = await ler(null, ['ponto'], { t: c.t });
      expect(de('ponto', inteira).pelaMetade).toEqual([c.igor]);
      p.secullum.mes = (async () => ({ competencia: DEZEMBRO, estado: 'nao_ligado', pessoas: [] })) as any;
      const m = await ler(null, ['ponto'], { t: c.t });
      expect(de('ponto', m).pelaMetade).toEqual([c.helena, c.igor]);
    });

    it('no mês da troca, cada dia vem de quem o guardou', async () => {
      const c = await naSecullum('2026-12-11', { normais: 0, noturnas: 0, extras: 0 });
      await c.bateu(c.helena, c.centro, '2026-12-10', [['17:00', 'entrada'], ['23:30', 'saida']]);
      const m = await ler(null, ['ponto'], { t: c.t });
      const [helena] = de('ponto', m).pessoas;
      // O dia 10 é do espelho do Regem, com a meia hora a mais; o cartão da Secullum só vale do dia 11 em diante.
      expect(helena).toMatchObject({ noRegem: true, semHoras: true, extraMin: 30, faltas: 1, atrasos: 0 });
      expect(helena.dias.map((d) => [d.dia, d.batidas.map((b) => b[1])])).toEqual([['2026-12-10', ['17:00', '23:30']], ['2026-12-11', ['17:00']], ['2026-12-12', []]]);
      expect(m.detalhes.espelhos).toHaveLength(1);
      expect(m.detalhes.espelhos[0].espelho.dias.every((d) => d.data < '2026-12-11')).toBe(true);
    });
  });

  it('na empresa de uma loja só, a venda gravada sem loja é dela; a loja excluída no meio do mês continua no pacote', async () => {
    const c = await p.novaEmpresa();
    await c.noBalcao(c.centro, '2026-12-10', '12:00', 10, 'pix');
    await c.noBalcao(null, '2026-12-11', '12:00', 7, 'pix');
    await c.noBalcao(c.norte, '2026-12-05', '12:00', 3, 'pix');
    const lojasDe = async (loja: string | null = null) => {
      const m = await ler(loja, ['vendas'], { t: c.t });
      return { loja: m.recorte.loja, vendas: de('vendas', m).porLoja.map((l) => [l.loja.nome, l.venda.centavos]) };
    };
    await p.q(`update unidade set deleted_at = '2026-12-20 12:00-03' where id = $1`, [c.norte]);
    expect(await lojasDe()).toEqual({ loja: null, vendas: [['Loja Centro', 1_000], ['Loja Norte', 300], ['Sem loja', 700]] });
    await p.q(`update unidade set deleted_at = '2026-11-20 12:00-03' where id = $1`, [c.norte]);
    await p.q(`delete from comanda where unidade_id = $1`, [c.norte]);
    expect(await lojasDe()).toEqual({ loja: null, vendas: [['Loja Centro', 1_700]] });
    // O gerente da única loja lê o recorte da empresa: a linha sem loja também é da loja dele.
    expect(await lojasDe(c.centro)).toEqual({ loja: null, vendas: [['Loja Centro', 1_700]] });
    expect(await p.fontes.recorte({ tenantId: c.t, mes: DEZEMBRO, hoje: HOJE, loja: c.norte })).toBeNull();
  });

  it('lê num instante só, e a leitura não grava nada', async () => {
    const contar = async () => (await p.q(`select (select count(*) from pacote_mes)::int as meses, (select count(*) from pacote_parte)::int as partes, (select count(*) from comanda where tenant_id = $1)::int as comandas`, [casa.t]))[0];
    const antes = await contar();
    const m = await ler();
    expect(m.lidoEm).toBeInstanceOf(Date);
    expect(m.fatos).toEqual(lido.fatos);
    expect(await contar()).toEqual(antes);
  });

  it('o mês sem nada diz que está vazio, sem quebrar', async () => {
    const m = await ler(null, PARTES, { mes: '2026-09' });
    expect(somaDoMes(m.fatos)).toMatchObject({ venda: { centavos: 0, quantos: 0 } });
    expect(m.fatos.ponto).toMatchObject({ ligada: false, porque: 'Ninguém bateu o ponto no Regem em setembro' });
    expect(comporMes(PARTES, m.fatos, { mes: m.recorte.mes, hoje: HOJE, lojas: m.recorte.lojas, valores: true })).toHaveLength(PARTES.length);
  });
});
