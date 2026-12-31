import { randomUUID } from 'node:crypto';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { somarDias } from '../../common/data';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { SO_O_PRESIDENTE_LE } from '../auditoria/auditoria.service';
import { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { Caixa90DiasController } from './caixa-90-dias.controller';
import { CaixaParaAvisarService } from './caixa-para-avisar.service';
import { montarCaixa } from './caixa-pg.teste-spec';
import { HOJE, SALDO, SEMANAS } from './desenho.teste-spec';
import { JurosDoBancoCentralRotina } from './juros.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

jest.setTimeout(60_000);

/** O código da recusa; nulo quando a porta aceitou. */
const codigo = (f: () => unknown): Promise<string | null> => Promise.resolve().then(f).then(() => null, (x: any) => x?.getResponse?.()?.code ?? String(x));

// O CAIXA PELAS PORTAS DA TELA (CX-1 a CX-9), com os serviços e o banco de verdade. A mudança de data vale só aqui: a conta em Contas a pagar fica
// onde estava. Toda gravação responde bem ao segundo toque, e nenhuma mexe no que é de outra empresa.

(URL_PG ? describe : describe.skip)('o caixa dos próximos dias, pelas rotas', () => {
  const caixa = montarCaixa('rotas_do_caixa');
  const { porta, q } = caixa;
  beforeAll(async () => {
    await caixa.subir();
    await caixa.juros();
  }, 180_000);
  afterAll(() => caixa.descer(), 60_000);
  afterEach(() => {
    process.env.CAIXA_90_DIAS = '1';
  });

  /** Uma loja que vende R$ 1.000 por dia no Pix, com o extrato de ontem. */
  const comum = async (o: { saldo?: number; semExtrato?: boolean } = {}) => {
    const e = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(e, e.centro, 'pix', Array<number>(7).fill(100_000));
    if (!o.semExtrato) await caixa.extrato(e, e.centro, { saldo: o.saldo ?? SALDO });
    return e;
  };
  const lido = async (u: any, consulta: unknown = {}): Promise<any> => porta.ler(u, consulta);
  /** Só com o começo que a listagem não entrega à gerência. */
  const auditadas = (t: string) =>
    caixa.auditados.filter((a: any) => a.tenantId === t && String(a.acao).startsWith(`${SO_O_PRESIDENTE_LE}caixa_`)).map((a: any) => ({ ...a, acao: String(a.acao).slice(SO_O_PRESIDENTE_LE.length) }));
  const mudancaDe = (r: any, chave: string) => {
    const m = r.conta.opcoes.find((o: any) => o.chave === chave)!.mudanca;
    return { id: randomUUID(), opcao: chave, chave: m.chave, para: m.para, centavos: m.centavos };
  };

  describe('ler', () => {
    it('o caixa do desenho, no centavo, com o que resolve e o custo pela taxa da semana; e com o "E se…"', async () => {
      const e = await caixa.doDesenho();
      const r = await lido(e.paulo);
      expect(r).toMatchObject({ ligada: true, hoje: HOJE, faltam: [], combinadas: [], saldo: { centavos: SALDO, texto: 'Extrato de quinta, 28/01' }, ajuste: { dias: 90, minimoCentavos: 300_000 } });
      expect(r.conta.semanas.map((s: any) => [s.id, s.menor.centavos, s.situacao])).toEqual(SEMANAS);
      expect(r.conta.opcoes.map((o: any) => [o.chave, o.resolve, o.oQueMuda[2].valor])).toEqual([
        ['compra-1', true, 'Nada'], ['retirada', false, 'Nada'], ['juntas', true, 'Nada'], ['cartao', true, 'R$ 12,92'], ['limite', false, 'R$ 16,40'],
      ]);
      const se = await lido(e.paulo, { se: 'compra-1' });
      expect(se.conta).toMatchObject({ se: 'compra-1', faixa: { tom: 'ok', titulo: 'Assim, o caixa não fica negativo' } });
      // Olhar o "E se…" não guarda nada.
      expect((await lido(e.paulo)).conta.faixa.tom).toBe('critico');
      expect(await codigo(() => porta.ler(e.paulo, { se: 'pagar' }))).toBe('CORPO_INVALIDO');
      expect(await codigo(() => porta.ler(e.paulo, { loja: e.praia }))).toBe('CORPO_INVALIDO');
      // A primeira abertura liga a previsão guardada e o aviso desta empresa, uma vez só.
      expect(await q(`select count(*)::int as n from caixa_dias_ajuste where tenant_id = $1`, [e.t])).toEqual([{ n: 1 }]);
    });

    it('a reserva e o Pronampe: a venda do ano inteiro, e o que falta dito', async () => {
      const e = await comum();
      const meses = (ano: number, f: (m: number) => number) => Array.from({ length: 12 }, (_, i) => ({ dia: `${ano}-${String(i + 1).padStart(2, '0')}-10`, forma: 'debito', centavos: f(i + 1) }));
      expect(await porta.credito(e.paulo)).toMatchObject({ pronampe: { linhas: [], falta: expect.stringContaining('Falta o ano de 2026 inteiro') } });
      await caixa.vendas(e, e.centro, meses(2026, () => 1_000_000));
      const c: any = await porta.credito(e.paulo);
      // As semanas da média também são venda do ano: o número é o dos Relatórios, com tudo.
      const [{ total }] = await q(`select round(sum(total) * 100)::bigint as total from comanda where tenant_id = $1 and status = 'fechada' and fechada_em < '2027-01-01T00:00:00-03:00'`, [e.t]);
      expect(c.pronampe.linhas[0]).toEqual({ titulo: 'Vendas de 2026 no Regem', centavos: Number(total) });
      const a: any = await porta.apoio(e.paulo);
      expect(a.reserva.linhas.map((l: any) => [l.titulo, l.centavos, !!l.falta])).toEqual([['O 13º da loja', null, true], ['Estoque maior em dezembro', null, true], ['Janeiro mais fraco', null, true]]);
      expect(a.reserva.linhas[0].falta).toContain('agenda de impostos');
    });
  });

  describe('dizer o saldo', () => {
    it('sem extrato, a conta parte do que a pessoa disse; o segundo toque não grava outra vez, e a mesma chave com outro valor recusa', async () => {
      const e = await comum({ semExtrato: true });
      expect(await lido(e.paulo)).toMatchObject({ conta: null, saldo: null, faltam: [{ oQue: 'saldo' }] });
      const id = randomUUID();
      expect(await porta.dizerSaldo(e.paulo, { id, centavos: 1_234_500 })).toEqual({ ok: true });
      expect(await porta.dizerSaldo(e.paulo, { id, centavos: 1_234_500 })).toEqual({ ok: true, repetido: true });
      expect(await codigo(() => porta.dizerSaldo(e.paulo, { id, centavos: 1 }))).toBe('CHAVE_USADA');
      const outra = await comum({ semExtrato: true });
      expect(await codigo(() => porta.dizerSaldo(outra.paulo, { id, centavos: 1_234_500 }))).toBe('CHAVE_USADA');
      const r = await lido(e.paulo);
      expect(r.saldo).toMatchObject({ de: 'digitado', centavos: 1_234_500, texto: expect.stringMatching(/^Dito por .+, hoje$/) });
      // O que já caiu hoje está no que ela disse: a conta só soma de amanhã em diante.
      expect(r.conta.semanas[0].dias.slice(0, 2).map((d: any) => [d.entraCentavos, d.ficaCentavos])).toEqual([[0, 1_234_500], [100_000, 1_334_500]]);
      // O último dito vale, também negativo. E o extrato que chega depois vale mais.
      await porta.dizerSaldo(e.paulo, { id: randomUUID(), centavos: -50_000 });
      expect((await lido(e.paulo)).saldo.centavos).toBe(-50_000);
      // O saldo dito leva a hora do banco, que não para com o relógio do teste: a do arquivo sai do mesmo lugar, um minuto depois (ERR-2070).
      const [{ depois }] = await q(`select (clock_timestamp() + interval '1 minute')::text as depois`);
      await caixa.extrato(e, e.centro, { quando: depois });
      expect((await lido(e.paulo)).saldo).toMatchObject({ de: 'extrato', centavos: SALDO });
      // Quem fez e o quê, sem nenhum valor.
      expect(auditadas(e.t).map((a: any) => [a.acao, a.atorId, a.detalhe])).toEqual([['caixa_saldo_dito', e.paulo.colaboradorId, {}], ['caixa_saldo_dito', e.paulo.colaboradorId, {}]]);
    });
  });

  describe('mudar a data', () => {
    it('a retirada pela metade: o caixa refaz a conta, a conta em Contas a pagar não muda, e desfazer volta tudo', async () => {
      const e = await caixa.doDesenho();
      const titulos = () => q(`select id, vencimento::text, valor, status from titulo_financeiro where tenant_id = $1 order by id`, [e.t]);
      const [antes, contas] = [await lido(e.paulo), await titulos()];
      const pedido = mudancaDe(antes, 'retirada');
      expect(pedido).toMatchObject({ para: '2027-02-19', centavos: 400_000 });
      expect(await porta.mudarData(e.paulo, pedido)).toEqual({ ok: true });
      expect(await porta.mudarData(e.paulo, pedido)).toEqual({ ok: true, repetido: true });
      expect(await codigo(() => porta.mudarData(e.paulo, { ...pedido, centavos: 1 }))).toBe('CHAVE_USADA');

      const depois = await lido(e.paulo);
      expect(depois.combinadas).toEqual([{ id: pedido.id, nome: 'Retirada dos sócios', texto: 'R$ 4.000,00 de R$ 8.000,00, de sexta, 05/02 para sexta, 19/02' }]);
      expect(depois.conta.faixa.titulo).toBe('Na terça, 09/02, vão faltar R$ 1.181,00');
      // A retirada que já mudou não se oferece de novo, nem com outra chave.
      expect(depois.conta.opcoes.map((o: any) => o.chave)).not.toContain('retirada');
      expect(await codigo(() => porta.mudarData(e.paulo, { ...pedido, id: randomUUID() }))).toBe('CAIXA_MUDOU');
      expect(await titulos()).toEqual(contas);

      expect(await porta.desfazerData(e.paulo, pedido.id)).toEqual({ ok: true });
      expect(await porta.desfazerData(e.paulo, pedido.id)).toEqual({ ok: true, repetido: true });
      const voltou = await lido(e.paulo);
      expect(voltou.conta).toEqual(antes.conta);
      expect(voltou.combinadas).toEqual([]);
      expect(auditadas(e.t).map((a: any) => a.acao)).toEqual(['caixa_data_combinada', 'caixa_data_desfeita']);
      expect(JSON.stringify(auditadas(e.t))).not.toMatch(/400000|centavos/i);
    });

    it('as duas, uma de cada vez, dão o mesmo que "As duas coisas"; e o recado leva o telefone do fornecedor', async () => {
      const e = await caixa.doDesenho();
      await q(`update fornecedor set telefone = '(11) 3000-0001' where tenant_id = $1 and nome = 'Carne'`, [e.t]);
      const antes = await lido(e.paulo);
      const juntas = (await lido(e.paulo, { se: 'juntas' })).conta.semanas.map((s: any) => [s.id, s.menor.centavos]);
      const carne = antes.conta.opcoes.find((o: any) => o.chave === 'compra-1');
      expect([carne.telefone, carne.recado]).toEqual(['551130000001', expect.stringContaining('dá para entregar na quinta, 11/02')]);
      expect(antes.conta.opcoes.find((o: any) => o.chave === 'cartao')).toMatchObject({ telefone: null, recado: null });
      // A mesma compra, com o mesmo texto, é a que os contratos escrevem pelo envio numerado; a que já não vale não vem, e ela é só do presidente.
      const { compraDeOutroDia } = { compraDeOutroDia: (quem: any, chave: any) => (porta as any).caixa.compraDeOutroDia(quem, chave) };
      const [forn] = await q(`select id::text as id from fornecedor where tenant_id = $1 and nome = 'Carne'`, [e.t]);
      expect(await compraDeOutroDia(e.paulo, 'compra-1')).toEqual({ nome: 'Carne', fornecedorId: forn.id, lojaId: e.centro, chave: carne.mudanca.chave, para: carne.mudanca.para, texto: carne.recado });
      expect(await codigo(() => compraDeOutroDia({ ...e.paulo, categoria: 'gerente' }, 'compra-1'))).toBe('SO_PRESIDENTE');
      await porta.mudarData(e.paulo, mudancaDe(antes, 'compra-1'));
      // Resolvido, não sobra saída para oferecer: a retirada se muda antes dela, ou não precisa mais.
      const depois = await lido(e.paulo);
      expect(depois.conta).toMatchObject({ faixa: { tom: 'ok' }, opcoes: [] });
      expect(await compraDeOutroDia(e.paulo, 'compra-1')).toBeNull();
      const [so] = depois.combinadas;
      await porta.desfazerData(e.paulo, so.id);
      await porta.mudarData(e.paulo, mudancaDe(await lido(e.paulo), 'retirada'));
      await porta.mudarData(e.paulo, mudancaDe(await lido(e.paulo), 'compra-1'));
      expect((await lido(e.paulo)).conta.semanas.map((s: any) => [s.id, s.menor.centavos])).toEqual(juntas);
    });

    it('a conta que mudou no meio, a saída que não tem data e a de outra empresa: recusa, e nada é gravado', async () => {
      const e = await caixa.doDesenho();
      const r = await lido(e.paulo);
      const carne = mudancaDe(r, 'compra-1');
      for (const errado of [{ centavos: carne.centavos - 1 }, { para: '2027-02-12' }, { chave: 'titulo:de-outra' }, { opcao: 'cartao' }, { opcao: 'juntas' }, { opcao: 'limite' }])
        expect([errado, await codigo(() => porta.mudarData(e.paulo, { ...carne, id: randomUUID(), ...errado }))]).toEqual([errado, 'CAIXA_MUDOU']);
      // Um depósito a mais no extrato: já não falta, e a saída que a tela mostrava não existe.
      await caixa.extrato(e, e.centro, { saldo: 9_000_000, quando: `${HOJE}T11:00:00-03:00` });
      expect(await codigo(() => porta.mudarData(e.paulo, carne))).toBe('CAIXA_MUDOU');
      expect(await q(`select count(*)::int as n from caixa_dias_data where tenant_id = $1`, [e.t])).toEqual([{ n: 0 }]);

      const outra = await caixa.doDesenho();
      const dela = mudancaDe(await lido(outra.paulo), 'compra-1');
      await porta.mudarData(outra.paulo, dela);
      expect(await codigo(() => porta.desfazerData(e.paulo, dela.id))).toBe('NAO_ENCONTRADO');
      expect(await codigo(() => porta.desfazerData(e.paulo, 'x'))).toBe('NAO_ENCONTRADO');
      expect((await lido(outra.paulo)).combinadas).toHaveLength(1);
    });

    it('dois presidentes ao mesmo tempo: fica uma data só', async () => {
      const e = await caixa.doDesenho();
      const r = await lido(e.paulo);
      const respostas = await Promise.all([e.paulo, e.pedro].map((u) => codigo(() => porta.mudarData(u, mudancaDe(r, 'compra-1')))));
      expect(respostas.filter((x) => x === 'CAIXA_MUDOU')).toHaveLength(1);
      expect(await q(`select count(*)::int as n from caixa_dias_data where tenant_id = $1 and desfeita_em is null`, [e.t])).toEqual([{ n: 1 }]);
    });
  });

  describe('as propostas', () => {
    const banco = { deQuem: 'Banco Exemplo', valorCentavos: 3_000_000, vezes: 12, juroMesMilesimos: 2300, seguroCentavos: 0, tarifaCentavos: 0, impostoCentavos: null };
    it('pôr, repetir, comparar pelo total e tirar; o que ela não disse volta como falta', async () => {
      const e = await comum();
      const [a, b] = [randomUUID(), randomUUID()];
      expect(await porta.porProposta(e.paulo, { ...banco, id: a, deQuem: '  Banco Exemplo ' })).toEqual({ ok: true });
      expect(await porta.porProposta(e.paulo, { ...banco, id: a })).toEqual({ ok: true, repetido: true });
      expect(await codigo(() => porta.porProposta(e.paulo, { ...banco, id: a, impostoCentavos: 0 }))).toBe('CHAVE_USADA');
      await porta.porProposta(e.paulo, { ...banco, id: b, deQuem: 'Cooperativa Exemplo', juroMesMilesimos: 1850, seguroCentavos: 78_000, tarifaCentavos: 45_000, impostoCentavos: 0 });
      const { propostas, bolso }: any = await porta.credito(e.paulo);
      expect(propostas.linhas.map((l: any) => [l.id, l.totalCentavos, !!l.falta])).toEqual([[a, 3_467_172, true], [b, 3_495_864, false]]);
      expect(bolso.contas.find((c: any) => c.valorCentavos === 1_000_000 && c.dias === 30).custos).toEqual([12_988, 24_347, 37_226, 99_469]);

      const outra = await comum();
      expect(((await porta.credito(outra.paulo)) as any).propostas.linhas).toEqual([]);
      expect(await codigo(() => porta.tirarProposta(outra.paulo, a))).toBe('NAO_ENCONTRADO');
      expect(await codigo(() => porta.porProposta(outra.paulo, { ...banco, id: a }))).toBe('CHAVE_USADA');
      expect([await porta.tirarProposta(e.paulo, a), await porta.tirarProposta(e.paulo, a)]).toEqual([{ ok: true }, { ok: true, repetido: true }]);
      // A tirada não volta com a mesma chave: ela já foi usada.
      expect(await porta.porProposta(e.paulo, { ...banco, id: a })).toEqual({ ok: true, repetido: true });
      expect(((await porta.credito(e.paulo)) as any).propostas.linhas.map((l: any) => l.id)).toEqual([b]);
      expect(auditadas(e.t).map((x: any) => [x.acao, x.detalhe])).toEqual([['caixa_proposta_posta', {}], ['caixa_proposta_posta', {}], ['caixa_proposta_tirada', {}]]);
    });
    it('até 12 de pé; sem o nome de quem emprestou, ou com um campo a menos, recusa', async () => {
      const e = await comum();
      for (let i = 0; i < 12; i++) await porta.porProposta(e.paulo, { ...banco, id: randomUUID() });
      expect(await codigo(() => porta.porProposta(e.paulo, { ...banco, id: randomUUID() }))).toBe('PROPOSTAS_DEMAIS');
      const { tarifaCentavos: _, ...semTarifa } = banco;
      for (const corpo of [{ ...banco, deQuem: '   ' }, semTarifa, { ...banco, vezes: 0 }, { ...banco, valorCentavos: 10.5 }, { ...banco, contratar: true }])
        expect(await codigo(() => porta.porProposta(e.paulo, { id: randomUUID(), ...corpo }))).toBe('CORPO_INVALIDO');
    });
  });

  describe('as retiradas dos sócios', () => {
    const comRetiradas = async () => {
      const e = await comum();
      await caixa.extrato(e, e.centro, { linhas: [
        { dia: '2027-01-05', centavos: -400_000, tipo: 'retirada_dono' }, { dia: '2027-01-18', centavos: -350_000, tipo: 'retirada_dono' }, { dia: '2027-01-19', centavos: -99_900, tipo: 'fornecedor' },
        { dia: '2027-01-20', centavos: 350_000, tipo: 'retirada_dono' }, { dia: '2027-01-21', centavos: -777_700, tipo: 'retirada_dono', situacao: 'esperado', fonte: 'ifood' },
      ] });
      const linha = async (centavos: number): Promise<string> => (await q(`select id::text as id from banco_lancamento where tenant_id = $1 and valor_centavos = $2`, [e.t, centavos]))[0].id;
      return { e, linha };
    };
    it('perguntar, dizer quem e o quê, corrigir, e somar por pessoa; o extrato fica como estava', async () => {
      const { e, linha } = await comRetiradas();
      const extrato = () => q(`select id, valor_centavos, tipo, situacao, descricao from banco_lancamento where tenant_id = $1 order by id`, [e.t]);
      const antes = await extrato();
      const socios = async (): Promise<any> => ((await porta.apoio(e.paulo)) as any).socios;
      // Só as saídas que o banco já mostrou, e só as marcadas como retirada.
      expect((await socios()).retiradas.map((r: any) => [r.centavos, r.anotada, r.versao])).toEqual([[350_000, false, 0], [400_000, false, 0]]);
      const [a, b] = [await linha(-350_000), await linha(-400_000)];
      expect(await porta.dizerRetirada(e.paulo, a, { oQueE: 'lucro', quem: ' Renato ', versao: 0 })).toEqual({ ok: true });
      expect(await porta.dizerRetirada(e.paulo, a, { oQueE: 'lucro', quem: 'Renato', versao: 0 })).toEqual({ ok: true, repetido: true });
      // Quem abriu antes e respondeu outra coisa vê como ficou; com a versão de agora, corrige.
      expect(await codigo(() => porta.dizerRetirada(e.pedro, a, { oQueE: 'adiantamento', quem: 'Renato', versao: 0 }))).toBe('RETIRADA_MUDOU');
      expect(await porta.dizerRetirada(e.pedro, a, { oQueE: 'adiantamento', quem: 'Renato', versao: 1 })).toEqual({ ok: true });
      await porta.dizerRetirada(e.paulo, b, { oQueE: 'pro_labore', quemId: e.paulo.colaboradorId, versao: 0 });
      const t = await socios();
      expect(t.retiradas.map((r: any) => [r.titulo, r.oQueE, r.versao])).toEqual([['Renato, R$ 3.500,00', 'adiantamento', 2], ['Você, R$ 4.000,00', 'pro_labore', 1]]);
      expect(t.resumo).toBe('Em janeiro: você, R$ 4.000,00; Renato, R$ 3.500,00.');
      expect(await extrato()).toEqual(antes);
      expect(auditadas(e.t).map((x: any) => [x.acao, x.detalhe])).toEqual([
        ['caixa_retirada_dita', { oQueE: 'lucro' }], ['caixa_retirada_dita', { oQueE: 'adiantamento' }], ['caixa_retirada_dita', { oQueE: 'pro_labore' }],
      ]);
    });
    it('a pessoa é um presidente da empresa ou um nome escrito; a linha é uma retirada desta empresa', async () => {
      const [{ e, linha }, outra] = [await comRetiradas(), await comRetiradas()];
      const a = await linha(-350_000);
      const dizer = (id: string, corpo: any) => codigo(() => porta.dizerRetirada(e.paulo, id, { oQueE: 'lucro', versao: 0, ...corpo }));
      expect(await dizer(a, {})).toBe('CORPO_INVALIDO');
      expect(await dizer(a, { quem: '  ' })).toBe('CORPO_INVALIDO');
      expect(await dizer(a, { quemId: e.gerson.colaboradorId })).toBe('CORPO_INVALIDO');
      expect(await dizer(a, { quemId: outra.e.paulo.colaboradorId })).toBe('CORPO_INVALIDO');
      expect(await dizer(a, { quem: 'Renato', oQueE: 'dividendo' })).toBe('CORPO_INVALIDO');
      for (const id of [await linha(-99_900), await linha(350_000), await outra.linha(-350_000), randomUUID()]) expect(await dizer(id, { quem: 'Renato' })).toBe('RETIRADA_NAO_ENCONTRADA');
      expect(await dizer('x', { quem: 'Renato' })).toBe('NAO_ENCONTRADO');
      expect(await q(`select count(*)::int as n from caixa_dias_retirada where tenant_id = any($1::uuid[])`, [[e.t, outra.e.t]])).toEqual([{ n: 0 }]);
    });
  });

  describe('os ajustes e os lembretes', () => {
    it('só o que veio muda; igual não grava; a versão velha recusa; e o caixa passa a usar o novo', async () => {
      const e = await comum();
      const a: any = await porta.ajustes(e.paulo);
      expect(a).toMatchObject({ versao: 0, dias: 90, avisarAntes: 10, minimoCentavos: 300_000, soSeFaltarCentavos: 300_000, costume: true, perguntarRetirada: true, avisarJuro: true, lembrarRegistrato: true });
      expect(a.opcoes).toEqual({ dias: [30, 60, 90], avisarAntes: [7, 10, 15], soSeFaltarCentavos: [300_000, 500_000, 1_000_000] });
      expect(await porta.mudarAjustes(e.paulo, { versao: 0, dias: 90 })).toEqual({ ok: true, repetido: true, versao: 0 });
      const m: any = await porta.mudarAjustes(e.paulo, { versao: 0, minimoCentavos: 5_000_000, dias: 60, perguntarRetirada: false });
      expect(m).toEqual({ ok: true, versao: expect.any(Number) });
      expect(await porta.ajustes(e.paulo)).toMatchObject({ versao: m.versao, dias: 60, minimoCentavos: 5_000_000, avisarAntes: 10, costume: true, perguntarRetirada: false });
      expect(await codigo(() => porta.mudarAjustes(e.pedro, { versao: 0, dias: 30 }))).toBe('AJUSTES_MUDARAM');
      expect(await porta.mudarAjustes(e.pedro, { versao: 0, dias: 60 })).toEqual({ ok: true, repetido: true, versao: m.versao });
      expect(await lido(e.paulo)).toMatchObject({ ajuste: { dias: 60, minimoCentavos: 5_000_000 }, conta: { semanas: expect.arrayContaining([expect.objectContaining({ situacao: 'aperta' })]) } });
      // Com a pergunta desligada, a tela nem mostra as retiradas.
      expect(((await porta.apoio(e.paulo)) as any).socios).toBeNull();
      for (const corpo of [{ versao: m.versao }, { versao: m.versao, dias: 45 }, { versao: m.versao, costume: 'sim' }, { dias: 30 }, { versao: m.versao, pegarEmprestimo: true }])
        expect([corpo, await codigo(() => porta.mudarAjustes(e.paulo, corpo))]).toEqual([corpo, 'CORPO_INVALIDO']);
      expect(auditadas(e.t).map((x: any) => x.detalhe)).toEqual([{ mudou: ['minimoCentavos', 'dias', 'perguntarRetirada'] }]);
    });
    it('"Já olhei" e "Já liguei": a data de hoje, uma vez', async () => {
      const e = await comum();
      const noNome = async () => ((await porta.credito(e.paulo)) as any).noNome.map((n: any) => [n.qual, n.feitoEm, n.estaNaHora]);
      expect(await noNome()).toEqual([['registrato', null, true], ['protege', null, false]]);
      expect([await porta.lembrete(e.paulo, { qual: 'registrato' }), await porta.lembrete(e.pedro, { qual: 'registrato' }), await porta.lembrete(e.paulo, { qual: 'protege' })]).toEqual([{ ok: true }, { ok: true, repetido: true }, { ok: true }]);
      expect(await noNome()).toEqual([['registrato', HOJE, false], ['protege', HOJE, false]]);
      expect(await porta.ajustes(e.paulo)).toMatchObject({ dias: 90, minimoCentavos: 300_000 });
      expect(await codigo(() => porta.lembrete(e.paulo, { qual: 'emprestimo' }))).toBe('CORPO_INVALIDO');
    });
    it('com as caixas do governo ligadas, o Registrato é um só: o que se olhou lá aparece aqui, aqui não se marca, e o aviso sai por lá', async () => {
      await caixa.outraVez('621_certidoes_e_caixas.sql');
      const e = await comum();
      await porta.lembrete(e.paulo, { qual: 'registrato' });
      const noNome = async () => ((await porta.credito(e.paulo)) as any).noNome.map((n: any) => [n.qual, n.feitoEm, n.estaNaHora, n.onde?.rota ?? null]);
      const avisar = async () => (await new CaixaParaAvisarService(caixa.db, caixa.base).ler([e.t], new Date()))!.empresas[0].registrato;
      expect([await avisar(), await noNome()]).toEqual(['2027-04-29', [['registrato', HOJE, false, null], ['protege', null, false, null]]]);
      process.env.CERTIDOES_E_CAIXAS = '1';
      try {
        const la = '/vencimentos?parte=caixas&abrir=banco_central';
        expect(await noNome()).toEqual([['registrato', null, true, la], ['protege', null, false, la]]);
        await q(`insert into governo_caixa_olhada (tenant_id, chave, caixa, olhada_em, resultado, quem) values ($1, $2, 'banco_central', '2026-12-10', 'nada', 'presidente')`, [e.t, randomUUID()]);
        await q(`insert into governo_ajuste (tenant_id, bc_protege_em) values ($1, '2026-12-11')`, [e.t]);
        expect(await noNome()).toEqual([['registrato', '2026-12-10', false, la], ['protege', '2026-12-11', false, la]]);
        for (const qual of ['registrato', 'protege']) expect([qual, await codigo(() => porta.lembrete(e.paulo, { qual }))]).toEqual([qual, 'VAI_PELO_GOVERNO']);
        expect([(await porta.ajustes(e.paulo) as any).registratoNoGoverno, await avisar()]).toEqual([true, null]);
      } finally {
        delete process.env.CERTIDOES_E_CAIXAS;
      }
      expect((await porta.ajustes(e.paulo) as any).registratoNoGoverno).toBe(false);
    });
  });

  describe('quem pode', () => {
    const PORTAS: [string, (u: any) => unknown][] = [
      ['ler', (u) => porta.ler(u, {})], ['apoio', (u) => porta.apoio(u)], ['credito', (u) => porta.credito(u)], ['previsao', (u) => porta.previsao(u)], ['ajustes', (u) => porta.ajustes(u)],
      ['mudarAjustes', (u) => porta.mudarAjustes(u, { versao: 0, dias: 30 })], ['dizerSaldo', (u) => porta.dizerSaldo(u, { id: randomUUID(), centavos: 1 })],
      ['mudarData', (u) => porta.mudarData(u, { id: randomUUID(), opcao: 'compra-1', chave: 'x', para: '2027-02-11', centavos: 1 })], ['desfazerData', (u) => porta.desfazerData(u, randomUUID())],
      ['porProposta', (u) => porta.porProposta(u, {})], ['tirarProposta', (u) => porta.tirarProposta(u, randomUUID())], ['dizerRetirada', (u) => porta.dizerRetirada(u, randomUUID(), {})],
      ['lembrete', (u) => porta.lembrete(u, { qual: 'protege' })],
    ];
    const recusa = (f: () => unknown) => Promise.resolve().then(f).then(() => null, (x: any) => ({ status: x?.getStatus?.(), corpo: x?.getResponse?.() }));

    it('o gerente, o que vê valores também, não recebe o saldo, a proposta nem a retirada: toda porta recusa, e a recusa não traz valor', async () => {
      const e = await caixa.doDesenho();
      await porta.porProposta(e.paulo, { id: randomUUID(), deQuem: 'Banco Exemplo', valorCentavos: 3_000_000, vezes: 12, juroMesMilesimos: 2300, seguroCentavos: 0, tarifaCentavos: 0, impostoCentavos: 0 });
      const antes = await q(`select (select count(*) from caixa_dias_saldo)::int as s, (select count(*) from caixa_dias_data)::int as d, (select versao from caixa_dias_ajuste where tenant_id = $1) as v`, [e.t]);
      for (const gerente of [e.gerson, e.greta])
        for (const [nome, abrir] of PORTAS) {
          const r = await recusa(() => abrir(gerente));
          expect([nome, r?.status]).toEqual([nome, 403]);
          expect(semSorteio(r!.corpo)).not.toMatch(/\d{3,}|R\$/);
        }
      expect(await q(`select (select count(*) from caixa_dias_saldo)::int as s, (select count(*) from caixa_dias_data)::int as d, (select versao from caixa_dias_ajuste where tenant_id = $1) as v`, [e.t])).toEqual(antes);
    });
    it('só a pergunta "está ligado?" passa do guarda com o gerente, e o serviço diz que é só do presidente; todo o resto para no guarda', async () => {
      const [daClasse, doMetodo] = [Reflect.getMetadata(ROLES_KEY, Caixa90DiasController), (nome: string) => Reflect.getMetadata(ROLES_KEY, (Caixa90DiasController.prototype as any)[nome])];
      expect(daClasse).toEqual(['presidente']);
      expect(PORTAS.map(([nome]) => [nome, doMetodo(nome) ?? daClasse])).toEqual(PORTAS.map(([nome]) => [nome, nome === 'ler' ? ['presidente', 'gerente'] : ['presidente']]));
      const e = await comum();
      const consultas = jest.spyOn(caixa.db, 'execute');
      expect((await recusa(() => porta.ler(e.gerson, {})))?.corpo).toMatchObject({ code: 'SO_PRESIDENTE' });
      expect(consultas).not.toHaveBeenCalled();
      consultas.mockRestore();
    });
    it('desligada, a leitura diz só isso, e toda outra porta recusa; nada é lido, nem fica guardado que a empresa abriu', async () => {
      const e = await comum();
      delete process.env.CAIXA_90_DIAS;
      const consultas = jest.spyOn(caixa.db, 'execute');
      // O gerente abre a mesma tela: para ele, também, tudo fica como sempre foi.
      for (const u of [e.paulo, e.gerson, e.greta]) expect(await porta.ler(u, { campo: 'de fora' })).toEqual({ ligada: false });
      for (const [nome, abrir] of PORTAS.filter(([n]) => n !== 'ler')) expect([nome, (await recusa(() => abrir(e.paulo)))?.corpo]).toEqual([nome, expect.objectContaining({ code: 'CAIXA_DESLIGADO' })]);
      expect(consultas).not.toHaveBeenCalled();
      consultas.mockRestore();
      expect(await q(`select 1 from caixa_dias_ajuste where tenant_id = $1`, [e.t])).toEqual([]);
    });
  });

  // Por último: daqui em diante os juros do desenho saem do banco de teste.
  describe('os juros do Banco Central, uma vez por dia para o Regem inteiro', () => {
    const rotina = new JurosDoBancoCentralRotina(caixa.db);
    const as = (dia: string, hora = '06:25:35') => new Date(`${dia}T${hora}-03:00`);
    const linha = (codigo: string, ano: number, ate: string) => ({ InicioPeriodo: somarDias(ate, -6), FimPeriodo: ate, codigoSegmento: '2', codigoModalidade: codigo, TaxaJurosAoAno: ano });
    const lista = (value: unknown[]) => new Response(JSON.stringify({ value }), { status: 200 });
    let pedidos: string[] = [];
    /** A rede de mentira: a resposta de cada tipo de crédito. */
    const responder = (resposta: (codigo: string) => Response | null, de = rotina) => {
      pedidos = [];
      de.buscar = async (url, init) => {
        const codigoPedido = /codigoModalidade eq '(\d+)'/.exec(new URL(url).searchParams.get('$filter')!)![1];
        pedidos.push(codigoPedido);
        // Só se lê, e nada das empresas vai no pedido.
        expect([init.method ?? 'GET', init.body, init.headers]).toEqual(['GET', undefined, { Accept: 'application/json' }]);
        return resposta(codigoPedido);
      };
    };
    const guardadas = () => q(`select tipo, ano_centesimos as ano, ate::text as ate, bancos, erro from bc_juro order by ano_centesimos, tipo`);
    const TODOS = ['303101', '210101', '217101', '216101'];
    beforeAll(() => q(`update bc_juro set de = null, ate = null, ano_centesimos = null, bancos = null, lida_em = null, tentou_em = null, erro = null`));

    it('sem nenhuma lida, a tela diz que falta; a primeira volta do dia lê os quatro, e as outras não pedem de novo', async () => {
      const e = await comum();
      expect(((await porta.credito(e.paulo)) as any).bolso).toMatchObject({ topo: 'Faltam as taxas da semana, do Banco Central', tipos: expect.arrayContaining([expect.objectContaining({ porAno: null })]) });
      const anos: Record<string, number> = { 303101: 17, 210101: 34, 217101: 56, 216101: 217 };
      responder((c) => lista([linha(c, anos[c] - 1, '2027-01-21'), linha(c, anos[c], '2027-01-21'), linha(c, anos[c] + 9, '2027-01-21'), linha(c, 1, '2027-01-14')]));
      expect(await rotina.volta(as(HOJE))).toEqual(['antecipar', 'giro', 'garantida', 'especial'].map((tipo) => ({ tipo, desfecho: 'leu' })));
      expect(pedidos).toEqual(TODOS);
      expect((await guardadas()).map((l: any) => [l.tipo, l.ano, l.ate, l.bancos, l.erro])).toEqual([
        ['antecipar', 1700, '2027-01-21', 3, null], ['giro', 3400, '2027-01-21', 3, null], ['garantida', 5600, '2027-01-21', 3, null], ['especial', 21_700, '2027-01-21', 3, null],
      ]);
      expect([await rotina.volta(as(HOJE, '07:25:35')), await rotina.volta(as(HOJE, '22:25:35')), pedidos.length]).toEqual([[], [], 4]);
      expect(((await porta.credito(e.paulo)) as any).bolso.topo).toBe('Taxas da semana de 15 a 21/01/2027, do Banco Central');
    });

    it('a que não veio, veio torta ou veio velha deixa a guardada como estava, e não tenta outra vez no mesmo dia', async () => {
      const antes = await guardadas();
      responder((c) => (c === '303101' ? null : c === '210101' ? new Response('fora do ar', { status: 503 }) : c === '217101' ? new Response('<html></html>', { status: 200 }) : lista([linha(c, 5, '2027-01-07')])));
      const amanha = somarDias(HOJE, 1);
      expect((await rotina.volta(as(amanha))).map((l) => l.desfecho)).toEqual(['falhou', 'falhou', 'falhou', 'leu']);
      expect((await guardadas()).map((l: any) => [l.tipo, l.ano, l.ate])).toEqual(antes.map((l: any) => [l.tipo, l.ano, l.ate]));
      expect((await guardadas()).map((l: any) => l.erro)).toEqual([expect.stringContaining('não é público'), 'o site respondeu 503', 'a resposta não é a lista de juros', null]);
      expect([await rotina.volta(as(amanha, '12:25:35')), pedidos.length]).toEqual([[], 4]);
    });

    it('dois processos ao mesmo tempo fazem os quatro pedidos uma vez só; desligada, ninguém pede nada', async () => {
      const outra = new JurosDoBancoCentralRotina(caixa.db);
      responder((c) => lista([linha(c, 20, '2027-01-28')]));
      const { buscar } = rotina;
      outra.buscar = buscar;
      const depois = as(somarDias(HOJE, 2));
      await Promise.all([rotina.volta(depois), outra.volta(depois)]);
      expect([...pedidos].sort()).toEqual([...TODOS].sort());
      expect((await guardadas()).map((l: any) => [l.ano, l.erro])).toEqual(Array(4).fill([2000, null]));

      delete process.env.CAIXA_90_DIAS;
      await q(`update bc_juro set tentou_em = null`);
      pedidos = [];
      await rotina.rodar();
      expect([pedidos, await q(`select count(*)::int as n from bc_juro where tentou_em is not null`)]).toEqual([[], [{ n: 0 }]]);
    });
  });
});
