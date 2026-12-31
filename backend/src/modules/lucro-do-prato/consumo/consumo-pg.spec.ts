import { ModuloService } from '../../modulo/modulo.service';
import { INTERNET_DO_DESENHO, LUZ_DO_DESENHO } from '../desenho-das-taxas.teste-spec';
import { recusado, URL_PG } from '../lucro.semente.teste-spec';
import { abrirOConsumo, AGORA, em, HOJE, type OConsumo } from './consumo.bancada.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "CONTAS DE CONSUMO" num Postgres de verdade (LP4): a conta que o leitor guardou explica a diferença no centavo, o gerente recebe a loja dele sem
// nenhum valor, e a iluminação da rua e o contrato da internet só o presidente muda.

const pg = URL_PG ? describe : describe.skip;
const nbsp = (s: string) => s.replace(/\u00a0/g, ' ');
const COM_REAIS = /R\$|entavos":\s*-?\d/;

pg('contas de consumo', () => {
  let b: OConsumo;
  let d: Awaited<ReturnType<OConsumo['rede']>>;
  beforeAll(async () => {
    b = await abrirOConsumo('lucro_consumo');
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(async () => {
    Object.assign(process.env, { LUCRO_DO_PRATO: '1', LEITOR_DE_PAPEIS: '1' });
    delete process.env.CONTAS_CONFERIDAS;
    Object.assign(b.contasAPagar, { faltam: [], chamadas: 0 });
    b.agora(AGORA);
    d = await b.rede();
  });

  const { antes, agora } = LUZ_DO_DESENHO;
  const aConta = (t: any, tipo: string, loja = 'Loja Centro') => t.contas.find((c: any) => c.tipo === tipo && c.loja === loja);
  const aNet = (t: any, loja = 'Loja Norte') => t.internet.find((i: any) => i.loja === loja);
  const dizerAIluminacao = async () => {
    const paulo = b.comoFaz(d.paulo);
    await paulo.iluminacao({ loja: d.centro, mes: antes.mes.slice(0, 7), centavos: antes.iluminacaoCentavos });
    await paulo.iluminacao({ loja: d.centro, mes: agora.mes.slice(0, 7), centavos: agora.iluminacaoCentavos });
  };

  describe('por que a conta mudou', () => {
    it('com a iluminação da rua dita, as partes do desenho somam a diferença no centavo', async () => {
      await b.luzDoDesenho(d.casa, d.centro);
      const sem = aConta(await b.comoFaz(d.paulo).ler(), 'luz');
      expect(sem.porQue).toMatchObject({ diferencaCentavos: 59_108, falta: ['iluminacao'], partes: [{ chave: 'bandeira', centavos: 12_822 }, { chave: 'separar', centavos: 46_286 }] });
      await dizerAIluminacao();
      const c = aConta(await b.comoFaz(d.paulo).ler(), 'luz');
      expect(c.porQue).toEqual({
        diferencaCentavos: 59_108, falta: [],
        partes: [{ chave: 'reajuste', centavos: 26_510 }, { chave: 'consumo', centavos: 19_278 }, { chave: 'bandeira', centavos: 12_822 }, { chave: 'iluminacao', centavos: 498 }],
      });
      expect(c).toMatchObject({ situacao: 'normal', mudouDecimos: 12, papelId: expect.any(String), agora: { nome: 'Dezembro de 2026', centavos: 497_998 }, luz: { agora: { bandeiraCor: 'vermelha_1' } } });
      expect(c.branca).toMatchObject({ hojeCentavos: 468_986 });
    });

    it('a água do desenho subiu 43,6% por dia: a conta separa o consumo pelo preço de antes e diz o que não separou', async () => {
      await b.aguaDoDesenho(d.casa, d.centro);
      const t = await b.comoFaz(d.paulo).ler();
      const c = aConta(t, 'agua');
      expect(c).toMatchObject({ situacao: 'subiu', mudouDecimos: 436, porQue: { diferencaCentavos: 51_830, falta: ['faixas'] } });
      expect(c.porQue.partes.reduce((s: number, p: any) => s + p.centavos, 0)).toBe(51_830);
      expect(t.faixa).toMatchObject({ tom: 'warn', titulo: 'A água gastou 43,6% a mais por dia, Loja Centro' });
    });

    it('ao lado da conta que subiu, a venda por dia do mesmo tempo; só nela, e só para o presidente', async () => {
      const prato = await d.casa.prato({ nome: 'Prato', venda: 10 });
      for (const [mes, dias, porDia] of [['2026-11', 30, 100], ['2026-12', 31, 104]] as const)
        for (let dia = 1; dia <= dias; dia++) await d.casa.venda(d.centro, `${mes}-${String(dia).padStart(2, '0')}`, [{ prato, quantidade: porDia / 4, preco: 4 }]);
      await b.aguaDoDesenho(d.casa, d.centro);
      expect(aConta(await b.comoFaz(d.paulo).ler(), 'agua').vendaPct).toBe(4);
      expect(aConta(await b.comoFaz(d.marina).ler(), 'agua').vendaPct).toBeNull();
      await b.luzDoDesenho(d.casa, d.centro);
      expect(aConta(await b.comoFaz(d.paulo).ler(), 'luz')).toMatchObject({ situacao: 'normal', vendaPct: null });
    });

    it('a bandeira verde sem valor é zero; a cor sem valor não é zero, e fica para separar', async () => {
      await b.conta(d.casa, d.centro, { tipo: 'luz', mes: '2025-12', dias: 30, consumo: 1000, centavos: 90_000, bandeira: { cor: 'verde', centavos: null } });
      await b.conta(d.casa, d.centro, { tipo: 'luz', mes: '2026-12', dias: 30, consumo: 1000, centavos: 95_000, bandeira: { cor: 'amarela', centavos: null } });
      expect(aConta(await b.comoFaz(d.paulo).ler(), 'luz')).toMatchObject({ porQue: { diferencaCentavos: 5_000, falta: ['bandeira', 'iluminacao'], partes: [{ chave: 'separar', centavos: 5_000 }] }, luz: { antes: { bandeiraCentavos: 0 }, agora: { bandeiraCentavos: null } } });
    });

    it('o mês sem conta não entra, e a conta lida sem valor não vale zero', async () => {
      await b.conta(d.casa, d.centro, { tipo: 'gas', mes: '2026-09', dias: 30, consumo: 90, centavos: 50_000, medida: 'kg' });
      await b.conta(d.casa, d.centro, { tipo: 'gas', mes: '2026-12', dias: 30, consumo: 135, centavos: null, medida: 'kg' });
      expect(aConta(await b.comoFaz(d.paulo).ler(), 'gas')).toMatchObject({ situacao: 'subiu', mudouDecimos: 500, porQue: null, antes: { nome: 'Setembro de 2026' }, agora: { centavos: null }, texto: 'Por dia, 50% a mais que em setembro de 2026.' });
    });
  });

  describe('quem vê o quê', () => {
    it('o gerente recebe só a loja dele, e nenhum valor em reais em lugar nenhum da resposta', async () => {
      for (const loja of [d.centro, d.norte]) {
        await b.luzDoDesenho(d.casa, loja);
        await b.aguaDoDesenho(d.casa, loja);
        await b.internetDoDesenho(d.casa, loja);
      }
      await b.queimou(d.casa, d.norte, 'Freezer');
      const t = await b.comoFaz(d.gil).ler();
      expect(t).toMatchObject({ vista: 'gerente', lojas: [{ nome: 'Loja Norte' }], ajuste: null, aparelhos: [{ aparelho: 'Freezer', loja: 'Loja Norte' }] });
      expect(new Set([...t.contas, ...t.internet].map((x: any) => x.loja))).toEqual(new Set(['Loja Norte']));
      expect(JSON.stringify(t)).not.toMatch(COM_REAIS);
      expect(aNet(t)).toMatchObject({ contrato: null, proposta: null });
      expect(t.pede.map((p: any) => p.tipo)).toEqual(['olhar', 'aparelho']);
      expect((await recusado(b.comoFaz(d.gil).ler({ loja: d.centro }))).status).toBe(404);
      // O presidente, na mesma hora, com os valores das duas.
      const p = await b.comoFaz(d.paulo).ler();
      expect(p.contas).toHaveLength(4);
      expect(JSON.stringify(p)).toMatch(COM_REAIS);
      expect((await b.comoFaz(d.paulo).ler({ loja: d.norte })).contas.map((c: any) => c.loja)).toEqual(['Loja Norte', 'Loja Norte']);
      expect((await b.comoFaz(d.paulo, d.centro).ler()).contas.map((c: any) => c.loja)).toEqual(['Loja Centro', 'Loja Centro']);
    });

    it('a conta guardada como "só presidente" não chega ao gerente nem pelo consumo', async () => {
      await b.conta(d.casa, d.centro, { tipo: 'agua', mes: '2026-11', dias: 30, consumo: 31, centavos: 86_820 });
      await b.conta(d.casa, d.centro, { tipo: 'agua', mes: '2026-12', dias: 31, consumo: 46, centavos: 138_650, quemAbre: 'presidente' });
      expect(aConta(await b.comoFaz(d.marina).ler(), 'agua')).toMatchObject({ agora: { mes: '2026-11' }, situacao: 'sem_comparar' });
      expect(aConta(await b.comoFaz(d.paulo).ler(), 'agua')).toMatchObject({ agora: { mes: '2026-12' }, situacao: 'subiu' });
    });

    it('a execução e a supervisão não entram; a empresa vizinha não aparece; e sem a chave nada responde', async () => {
      const vizinha = await b.rede();
      await b.aguaDoDesenho(vizinha.casa, vizinha.centro);
      expect((await b.comoFaz(d.paulo).ler()).contas).toEqual([]);
      const ana = await d.casa.pessoa('Ana', 'supervisao', { unidade: d.centro });
      expect(await recusado(b.comoFaz({ ...ana, unidadeId: d.centro } as any).ler())).toMatchObject({ status: 403, code: 'SO_GESTAO' });
      delete process.env.LUCRO_DO_PRATO;
      expect(await recusado(b.comoFaz(d.paulo).ler())).toMatchObject({ status: 409, code: 'LUCRO_DESLIGADO' });
    });
  });

  describe('a iluminação da rua', () => {
    it('grava uma vez, corrige, apaga, e fica na trilha com o antes e o depois', async () => {
      await b.luzDoDesenho(d.casa, d.centro);
      const paulo = b.comoFaz(d.paulo);
      const dizer = (centavos: number | null) => paulo.iluminacao({ loja: d.centro, mes: '2026-12', centavos });
      expect(await dizer(7_500)).toEqual({ loja: d.centro, mes: '2026-12', centavos: 7_500 });
      await dizer(7_500);
      await dizer(7_600);
      await dizer(null);
      await dizer(null);
      expect((await b.trilha(d.t, 'so_presidente_iluminacao_da_rua')).map((l) => [l.detalhe.de, l.detalhe.para])).toEqual([[null, 7_500], [7_500, 7_600], [7_600, null]]);
      expect(await b.q('select 1 from lucro_iluminacao where tenant_id = $1', [d.t])).toEqual([]);
    });

    it('recusa a conta que não existe, o valor maior que a conta, o corpo torto e quem não é o presidente', async () => {
      await b.luzDoDesenho(d.casa, d.centro);
      const paulo = b.comoFaz(d.paulo);
      expect(await recusado(paulo.iluminacao({ loja: d.centro, mes: '2026-10', centavos: 100 }))).toMatchObject({ status: 404, code: 'CONTA_NAO_ENCONTRADA' });
      expect(await recusado(paulo.iluminacao({ loja: d.norte, mes: '2026-12', centavos: 100 }))).toMatchObject({ status: 404 });
      expect(await recusado(paulo.iluminacao({ loja: d.centro, mes: '2026-12', centavos: 497_998 - 21_512 + 1 }))).toMatchObject({ status: 400, code: 'VALOR_MAIOR_QUE_A_CONTA' });
      await paulo.iluminacao({ loja: d.centro, mes: '2026-12', centavos: 497_998 - 21_512 });
      for (const corpo of [{ loja: d.centro, mes: '2026-13', centavos: 1 }, { loja: d.centro, mes: '2026-12', centavos: -1 }, { loja: d.centro, mes: '2026-12', centavos: 1.5 }, { loja: d.centro, mes: '2026-12' }, { loja: d.centro, mes: '2026-12', centavos: 1, valor: 2 }])
        expect(await recusado(paulo.iluminacao(corpo))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
      expect((await recusado(b.comoFaz(d.marina).iluminacao({ loja: d.centro, mes: '2026-12', centavos: 1 }))).status).toBe(403);
      expect(await b.trilha(d.t, 'so_presidente_iluminacao_da_rua')).toHaveLength(1);
    });
  });

  describe('a internet', () => {
    it('a Loja Norte do desenho: três quedas, 6h40, o desconto e a decisão que vence hoje', async () => {
      await b.internetDoDesenho(d.casa, d.norte);
      const t = await b.comoFaz(d.paulo).ler();
      expect(aNet(t)).toMatchObject({
        temServidor: true, semSinalDesde: null, contrato: { mensalCentavos: 18_990, fidelidadeAte: '2027-03-06', avisarEm: HOJE, acabando: true, versao: 1 },
        meses: [{ mes: '2027-01', minutos: 0 }, { mes: '2026-12', minutos: 400, total: '6h40', descontoCentavos: 170 }],
      });
      expect(aNet(t).meses[1].quedas.map((q: any) => q.caiuEm)).toEqual(INTERNET_DO_DESENHO.quedas.map((q) => q.caiuEm.toISOString()));
      expect(aNet(t, 'Loja Centro')).toMatchObject({ temServidor: false, meses: [{ minutos: 0 }, { minutos: 0 }] });
      expect(t.pede.map((p: any) => [p.tipo, p.titulo])).toEqual([['fidelidade', 'Decidir sobre a internet, Loja Norte']]);
      // Só no ajuste ligado; e a credencial de outro programa não é servidor de loja.
      await b.q('insert into lucro_ajuste (tenant_id, somar_quedas) values ($1, false)', [d.t]);
      expect(aNet(await b.comoFaz(d.paulo).ler())).toMatchObject({ meses: [], contrato: { mensalCentavos: 18_990 } });
      await b.sinal(await b.servidorDa(d.casa, d.centro, 'outro-programa'), AGORA.getTime(), { ligadoHaS: 10 });
      expect(aNet(await b.comoFaz(d.paulo).ler(), 'Loja Centro').temServidor).toBe(false);
    });

    it('a queda da noite do dia 31 é do mês dela, na hora da loja', async () => {
      await b.queda(d.casa, d.norte, em('2026-12-31', '23:50'), 30);
      await b.queda(d.casa, d.norte, em('2026-11-30', '23:50'), 30);
      await b.queda(d.casa, d.norte, em('2026-12-10', '12:00'), 60, 'computador');
      expect(aNet(await b.comoFaz(d.paulo).ler()).meses).toMatchObject([{ mes: '2027-01', minutos: 0 }, { mes: '2026-12', minutos: 30, foraDaConta: 1 }]);
    });

    it('o contrato: a versão vista, a repetição do mesmo toque e quem mudou no meio', async () => {
      const paulo = b.comoFaz(d.paulo);
      const novo = { loja: d.norte, mensalCentavos: 18_990, fidelidadeAte: '2027-03-06', versao: 0 };
      expect(await paulo.internet(novo)).toMatchObject({ versao: 1, mensalCentavos: 18_990 });
      expect(await paulo.internet(novo)).toMatchObject({ versao: 1 });
      expect(await recusado(paulo.internet({ ...novo, mensalCentavos: 20_000 }))).toMatchObject({ status: 409, code: 'INTERNET_MUDOU' });
      expect(await paulo.internet({ ...novo, mensalCentavos: null, fidelidadeAte: null, versao: 1 })).toMatchObject({ versao: 2, mensalCentavos: null, fidelidadeAte: null });
      expect((await b.trilha(d.t, 'so_presidente_internet_da_loja')).map((l) => [l.detalhe.de, l.detalhe.para.mensalCentavos])).toEqual([[null, 18_990], [{ mensalCentavos: 18_990, fidelidadeAte: '2027-03-06' }, null]]);
      expect(await recusado(paulo.internet({ ...novo, fidelidadeAte: '2027-02-30', versao: 2 }))).toMatchObject({ status: 400, code: 'DIA_INVALIDO' });
      for (const corpo of [{ ...novo, mensalCentavos: 0 }, { ...novo, versao: -1 }, { ...novo, fidelidadeAte: 'amanhã' }, { ...novo, extra: 1 }]) expect(await recusado(paulo.internet(corpo))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
      expect((await recusado(b.comoFaz(d.gil).internet(novo))).status).toBe(403);
    });

    it('dois presidentes gravam ao mesmo tempo: um vale, e o outro fica sabendo', async () => {
      const [x, y] = await b.comTudoNaFila(b.vezDaEmpresa(d.t), 2, () => [18_990, 20_000].map((mensalCentavos) => b.comoFaz(d.paulo).internet({ loja: d.norte, mensalCentavos, fidelidadeAte: null, versao: 0 })));
      expect([x.status, y.status].sort()).toEqual(['fulfilled', 'rejected']);
      expect((([x, y].find((r) => r.status === 'rejected') as any).reason as any).getResponse()).toMatchObject({ code: 'INTERNET_MUDOU' });
      expect(await b.q('select versao from lucro_internet where tenant_id = $1', [d.t])).toEqual([{ versao: 1 }]);
    });
  });

  it('o item do menu é só do gerente que não chega à aba por Contas a pagar, e só com a peça ligada', async () => {
    const marca = async (u: any) => (await new ModuloService(b.db, { registrar: async () => undefined } as any).meus(u)).contas_consumo;
    const [sem, com] = [false, true].map((financeiro) => ({ ...d.marina, permissoes: { financeiro } }));
    expect([await marca(sem), await marca(com), await marca({ ...sem, categoria: 'supervisao' }), await marca(d.paulo)]).toEqual([true, undefined, undefined, undefined]);
    process.env.LUCRO_DO_PRATO = '0';
    expect(await marca(sem)).toBeUndefined();
  });

  describe('o que não chegou e o que queimou', () => {
    const faltam = () => [
      { lojaId: d.norte, loja: 'Loja Norte', nome: 'Luz', esperada: '2026-12-28' }, { lojaId: d.norte, loja: 'Loja Norte', nome: 'Aluguel', esperada: '2026-12-30' },
      { lojaId: d.norte, loja: 'Loja Norte', nome: 'Internet', esperada: '2026-12-29' },
    ];

    it('a conta que não chegou vem de Contas a pagar, só a de consumo e a da internet; sem ele ligado, ninguém pergunta', async () => {
      b.contasAPagar.faltam = faltam();
      expect((await b.comoFaz(d.paulo).ler()).naoChegaram).toEqual([]);
      expect(b.contasAPagar.chamadas).toBe(0);
      process.env.CONTAS_CONFERIDAS = '1';
      const t = await b.comoFaz(d.paulo).ler();
      expect(t.naoChegaram.map((n: any) => n.nome)).toEqual(['Luz', 'Internet']);
      expect(t.pede[0]).toMatchObject({ tipo: 'nao_chegou', titulo: 'A conta de luz não chegou, Loja Norte', texto: 'Costuma chegar até 28/12/2026. Peça a segunda via: quem demora paga multa.' });
    });

    it('o aparelho sai da lista quando o caso dele acaba, e volta quando o fim foi desfeito', async () => {
      const caso = await b.queimou(d.casa, d.norte, 'Freezer');
      const lista = async () => (await b.comoFaz(d.paulo).ler()).aparelhos.map((a: any) => a.casoId);
      expect(await lista()).toEqual([caso]);
      const fim = await b.passoDoCaso(d.casa, d.norte, caso, 'fim', 'resolvido');
      expect(await lista()).toEqual([]);
      await b.q(`insert into caso_de_luz_passo (id, tenant_id, unidade_id, caso_id, tipo, desfaz_id) values (gen_random_uuid(), $1, $2, $3, 'desfez', $4)`, [d.t, d.norte, caso, fim]);
      expect(await lista()).toEqual([caso]);
    });

    it('sem o leitor ligado e sem conta lida, a tela diz o que falta em vez de dizer que está tudo certo', async () => {
      delete process.env.LEITOR_DE_PAPEIS;
      expect(await b.comoFaz(d.paulo).ler()).toMatchObject({ leitorLigado: false, contas: [], pede: [], faixa: { tom: 'info', titulo: 'Falta ligar o leitor de documentos' }, ajuste: { consumoAcima: 20, aguaSemanal: false, somarQuedas: true } });
      expect(nbsp((await b.comoFaz(d.paulo).ler()).faixa.texto)).toMatch(/lê o consumo/);
    });
  });
});
