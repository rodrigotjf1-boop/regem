import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { abrirOConsumo, tabelasDoConsumo, type OConsumo } from './consumo/consumo.bancada.teste-spec';
import { ContasParaAvisarService } from './contas-para-avisar.service';
import { SEM_CONCILIACAO, type NaConversa } from './lucro-na-conversa';
import { LucroPeloMisterService } from './lucro-pelo-mister.service';
import { PIN, recusado, semearODesenho, servicosDo, URL_PG, type Desenho } from './lucro.semente.teste-spec';
import type { Gravacao } from './mudanca-de-preco';
import { PROCEDIMENTO_DA_PERGUNTA } from './taxas/proposta-da-pergunta';
import { abrirAsTaxas, AGORA, HOJE, type AsTaxas } from './taxas/taxas.bancada.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LUCRO DE CADA PRATO, AS TAXAS E O CONSUMO PELA CONVERSA COM O MISTER (LP5), no banco: as respostas com os números das telas, a pergunta à operadora
// confirmada na conversa, e o portão da fase: dez preços mudados e voltados, e um mês de vale conferido à mão.

const pg = URL_PG ? describe : describe.skip;
const DEZEMBRO = '2026-12';
const limpo = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v)).replace(/\u00a0/g, ' ');

pg('pela conversa com o Mister', () => {
  let b: AsTaxas;
  let c: OConsumo;
  let s: ReturnType<typeof servicosDo>;
  let m: LucroPeloMisterService;
  beforeAll(async () => {
    b = await abrirAsTaxas('lucro_mister', { migrations: ['428_mister_proposta.sql'], textos: [tabelasDoConsumo()] });
    c = await abrirOConsumo('', b);
    s = servicosDo(b);
    m = new LucroPeloMisterService(s.tela, b.taxas, c.consumo, b.perguntas);
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(async () => {
    Object.assign(process.env, { CONCILIACAO: '1', COMPRAS_PRONTAS: '1', LUCRO_DO_PRATO: '1' });
    b.rede.saidas = [];
    await b.lerANorma(HOJE);
  });

  type Gente = Desenho & { u: AuthUser; gerente: AuthUser };
  const loja = async (): Promise<Gente> => {
    const d = await semearODesenho(b);
    return { ...d, u: await d.casa.pessoa('Paulo', 'presidente', { pin: true, valores: true }), gerente: { ...(await d.casa.pessoa('Marina', 'gerente', { unidade: d.loja, valores: true })), unidadeId: d.loja } };
  };

  describe('as respostas', () => {
    it('os pratos: o que pede uma decisão, com o prejuízo na frente e o preço que a tela poria; e um prato pelo nome', async () => {
      const d = await loja();
      const r = await m.consultar(d.u, null, { assunto: 'pratos', prato: '' }, AGORA);
      const tela: any = await s.tela.ler(d.u, null, HOJE);
      expect(r).toMatchObject({ ok: true, link: { rota: '/catalogo?aba=lucro' }, dados: { sobrouEmReais: tela.totais.sobrou / 100, vendeuEmReais: tela.totais.vendas / 100 } });
      expect((r.dados.pedeUmaDecisao as any[])[0]).toMatchObject({ prato: 'Escondidinho', oQue: 'dá prejuízo', onde: 'iFood', sobraEmCadaUm: -0.62, precoQueEuPoria: { onde: 'iFood', de: 28.9 } });
      const um = await m.consultar(d.u, null, { assunto: 'pratos', prato: 'escondidinho' }, AGORA);
      expect(um).toMatchObject({ ok: true, link: { rota: `/catalogo?aba=lucro&prato=${d.id.escond}` }, dados: { prato: 'Escondidinho' } });
      expect((um.dados.contaDeCadaLugar as any[]).find((l) => l.onde === 'iFood')).toMatchObject({ preco: 28.9, custoDaFicha: 21.5, sobraEmCadaUm: -0.62 });
      expect((await m.consultar(d.u, null, { assunto: 'pratos', prato: 'nhoque' }, AGORA)).dados.erro).toMatch(/Não achei "nhoque"/);
      expect((await m.consultar(d.u, null, { assunto: 'pratos', prato: 'caldo' }, AGORA)).dados).toMatchObject({ falta: expect.stringMatching(/ficha técnica está incompleta/) });
    });

    it('ao gerente, só o que falta na loja dele: nem custo, nem sobra, nem preço; com o ajuste ligado, ele vê como na tela', async () => {
      const d = await loja();
      const r = await m.consultar(d.gerente, d.loja, { assunto: 'pratos', prato: 'escondidinho' }, AGORA);
      expect(r.dados).toMatchObject({ loja: 'Loja Centro', fichasSemOCusto: { lista: ['Caldo do dia'] } });
      expect(limpo(r.dados)).not.toMatch(/\d+\.\d{2}|R\$|preju|sobraEm/);
      for (const q of [{ assunto: 'taxas', mes: null }, { assunto: 'desconto_no_pix', descontoCentesimos: 500, valorCentavos: 4_000 }] as const)
        expect(await recusado(m.consultar(d.gerente, d.loja, q, AGORA))).toMatchObject({ status: 403 });
      await b.q('insert into lucro_ajuste (tenant_id, gerente_ve) values ($1, true)', [d.t]);
      expect((await m.consultar(d.gerente, d.loja, { assunto: 'pratos', prato: 'escondidinho' }, AGORA)).dados).toMatchObject({ prato: 'Escondidinho' });
    });

    it('as taxas são as da tela, com o limite, a norma e o dia da leitura; com a conciliação desligada, só o que ligar', async () => {
      const d = await b.semear();
      const r = await m.consultar(d.paulo, null, { assunto: 'taxas', mes: null }, AGORA);
      expect(r.dados).toMatchObject({ mes: 'Dezembro de 2026', limiteDoVale: { taxaAte: '3,6%', pagarEmAteDias: 15, norma: 'Decreto 12.712/2025', lidoHoje: 'sim' } });
      expect((r.dados.vales as any[]).map((v) => [v.operadora, v.taxa, v.aMaisEmReais ?? null, v.situacao])).toEqual([
        ['Vale Sol', '5,1%', 156.2, 'cobrou acima do limite'], ['Vale Verde', '3,6%', null, 'pagou depois do prazo'], ['Vale Lua', '3,5%', null, 'dentro do limite'],
      ]);
      expect(limpo(r.dados)).not.toMatch(/ilegal|infra|descumpr|não permite/i);
      delete process.env.CONCILIACAO;
      for (const q of [{ assunto: 'taxas', mes: null }, { assunto: 'desconto_no_pix', descontoCentesimos: 500, valorCentavos: 4_000 }] as const)
        expect((await m.consultar(d.paulo, null, q, AGORA)).dados).toEqual({ falta: SEM_CONCILIACAO });
    });

    it('5% de desconto no Pix: as taxas combinadas da loja, e a cobrada no relatório vence a combinada', async () => {
      const d = await loja();
      const q = { assunto: 'desconto_no_pix', descontoCentesimos: 500, valorCentavos: 4_000 } as const;
      expect(((await m.consultar(d.u, null, q, AGORA)).dados.contas as any[])[0]).toMatchObject({
        credito: '2,9%, a combinada', pix: '1%, a combinada (pix do cardápio)', pelaTaxaValeAPena: 'não', numaVendaDe: { economizaEmReais: 0.76, daDeDescontoEmReais: 2 }, maiorDescontoQueAindaSobra: '1,5%',
      });
      await b.lote(d.casa, d.loja, { canal: 'maq', modalidade: 'credito', quemCobra: 'Maquininha do teste', de: '2026-12-02', ate: '2026-12-02', previsto: '2026-12-04', bruto: 100_000, taxa: 350 });
      expect(((await m.consultar(d.u, null, q, AGORA)).dados.contas as any[])[0]).toMatchObject({ credito: '3,5%, cobrada em dezembro', trocarUmPeloOutroEconomiza: '2,5%' });
    });

    it('por que a luz subiu: as partes da tela, que somam a diferença; ao gerente, o consumo sem nenhum valor', async () => {
      const r = await c.rede();
      await c.luzDoDesenho(r.casa, r.centro);
      await c.comoFaz(r.paulo).iluminacao({ loja: r.centro, mes: '2025-12', centavos: 7_002 });
      await c.comoFaz(r.paulo).iluminacao({ loja: r.centro, mes: DEZEMBRO, centavos: 7_500 });
      const luz = await m.consultar(r.paulo, null, { assunto: 'consumo', conta: 'luz' }, AGORA);
      const [x] = luz.dados.contas as any[];
      expect(x).toMatchObject({ conta: 'Luz', porQueMudou: { diferencaEmReais: 591.08 }, foraDoNormal: expect.stringMatching(/^não: /) });
      expect(Math.round(x.porQueMudou.partes.reduce((n: number, p: any) => n + p.reais * 100, 0))).toBe(59_108);
      const doGerente: NaConversa = await m.consultar(r.marina, r.centro, { assunto: 'consumo', conta: null }, AGORA);
      expect(doGerente.dados).toMatchObject({ oQueEDaGerencia: expect.stringContaining('O valor das contas é com o presidente') });
      expect(limpo(doGerente.dados)).not.toMatch(/emReais|EmReais|R\$|reais/);
      expect((await m.consultar(r.paulo, null, { assunto: 'consumo', conta: 'gas' }, AGORA)).dados).toMatchObject({ semEstaConta: expect.stringMatching(/nenhuma conta de gás foi lida/) });
    });
  });

  describe('o aviso do prato', () => {
    it('traz o preço que a tela poria agora, e "deixar assim" vale 7 dias em cada um', async () => {
      const d = await loja();
      const [escond, caldo, ...mais] = await m.precosSugeridos(d.u, d.loja, [d.id.escond, d.id.caldo, randomUUID()], AGORA);
      const daTela: any = ((await s.tela.ler(d.u, null, HOJE)) as any).pratos.find((p: any) => p.id === d.id.escond).sugestao;
      expect([escond, caldo.preco, mais]).toEqual([{ prato: d.id.escond, produtoId: d.id.escond, nome: 'Escondidinho', preco: { lugar: 'ifood', de: daTela.de, para: daTela.para } }, null, []]);
      expect(await m.deixarAssim(d.u, [d.id.escond, d.id.exec], AGORA)).toBe('2027-01-12');
      expect(await b.q('select count(*)::int as n from lucro_adiado where tenant_id = $1', [d.t])).toEqual([{ n: 2 }]);
    });
  });

  // ─── A pergunta à operadora, confirmada na conversa ─────────────────────────

  describe('a pergunta à operadora', () => {
    type Rede = Awaited<ReturnType<AsTaxas['semear']>>;
    /** A proposta como o Mister a grava, já confirmada por quem digitou. */
    const confirmada = async (d: Rede, pronta: any, o: { nivel?: string; por?: string; situacao?: string; itens?: unknown[] } = {}): Promise<string> => {
      const [msg] = pronta.previa.mensagens;
      const itens = o.itens ?? [{ id: msg.rascunhoId, versao: msg.versao, canal: msg.canal, para: msg.para, texto: msg.texto }];
      return inserir(b.q, 'mister_proposta', {
        tenant_id: d.t, unidade_id: d.centro, aviso_id: randomUUID(), procedimento: PROCEDIMENTO_DA_PERGUNTA, nivel: o.nivel ?? 'pin', situacao: o.situacao ?? 'executando', vence_em: '2099-01-01T00:00:00Z',
        respondida_em: AGORA.toISOString(), autorizada_por: o.por ?? d.paulo.colaboradorId,
        parametros: { colaboradorId: d.paulo.colaboradorId, nivel: o.nivel ?? 'pin', loja: d.centro, perguntaId: pronta.perguntaId, numeros: [msg.numero], frase: pronta.previa.frase, itens, resumo: 'a pergunta do teste' },
      });
    };

    it('mostra a mensagem numerada, sai uma vez com a confirmação, e a mesma confirmação não manda de novo', async () => {
      const d = await b.semear();
      await b.cadastrar(d.casa, 'Vale Sol');
      const p: any = await m.prepararPergunta(d.paulo, null, { operadora: 'vale sol', mes: null }, AGORA.getTime());
      expect(p).toMatchObject({ que: 'mostrar', pronta: { operadora: 'Vale Sol', mes: DEZEMBRO, lojaId: d.centro, previa: { frase: 'enviar 1' } } });
      expect(await m.deQualPergunta(d.paulo, null, [1])).toEqual({ que: 'desta', perguntaId: p.pronta.perguntaId, loja: d.centro, mes: DEZEMBRO, operadora: 'Vale Sol' });
      expect(await m.deQualPergunta(d.paulo, null, [7])).toEqual({ que: 'nao_achei' });
      // Achada pelo número, é a mesma mensagem: é por ela que se confere se algo mudou antes de mandar.
      expect(await m.mostrarPergunta(d.paulo, (await m.deQualPergunta(d.paulo, null, [1])) as any, AGORA.getTime())).toEqual(p);

      const id = await confirmada(d, p.pronta);
      expect(await m.mandarPergunta(d.paulo, id, 'Vale Sol', AGORA.getTime())).toEqual({ feita: true, texto: expect.stringMatching(/^Mandada à Vale Sol, para .*Se não responderem até 12\/01\/2027, eu lembro você\.$/) });
      expect((await m.mandarPergunta(d.paulo, id, 'Vale Sol', AGORA.getTime())).feita).toBe(true);
      expect(b.rede.saidas).toHaveLength(1);
      expect((await m.prepararPergunta(d.paulo, null, { operadora: 'Vale Sol', mes: null }, AGORA.getTime())) as any).toMatchObject({ que: 'erro', dados: { erro: expect.stringMatching(/Mandada por Paulo/) } });
    });

    it('sem a confirmação desta pessoa nada sai: a proposta parada, a de outra pessoa, e a que só tinha a frase num contato novo', async () => {
      const d = await b.semear();
      await b.cadastrar(d.casa, 'Vale Sol');
      const { pronta }: any = await m.prepararPergunta(d.paulo, null, { operadora: 'Vale Sol', mes: null }, AGORA.getTime());
      const outra = await d.casa.pessoa('Outra', 'presidente', { pin: true });
      for (const id of [randomUUID(), await confirmada(d, pronta, { situacao: 'proposta' }), await confirmada(d, pronta, { por: outra.colaboradorId })])
        expect(await recusado(m.mandarPergunta(d.paulo, id, 'Vale Sol', AGORA.getTime()))).toMatchObject({ status: 409, code: 'NAO_CONFIRMADA' });
      expect(await recusado(m.mandarPergunta(d.paulo, await confirmada(d, pronta, { nivel: 'botao' }), 'Vale Sol', AGORA.getTime()))).toMatchObject({ code: 'FALTA_PIN' });
      expect(await recusado(m.mandarPergunta(d.gil, await confirmada(d, pronta), 'Vale Sol', AGORA.getTime()))).toMatchObject({ status: 403 });
      // O texto que a pessoa não viu não vai, nem com a confirmação.
      const [msg] = pronta.previa.mensagens;
      const trocado = await confirmada(d, pronta, { itens: [{ id: msg.rascunhoId, versao: msg.versao, canal: msg.canal, para: 'outra@fora.test', texto: msg.texto }] });
      expect(await recusado(m.mandarPergunta(d.paulo, trocado, 'Vale Sol', AGORA.getTime()))).toMatchObject({ status: 409, code: 'CONTATO_MUDOU' });
      expect(b.rede.saidas).toEqual([]);
    });

    it('sem a leitura do dia não fica pronta, sem o cadastro é para copiar, e a dentro do limite não tem o que perguntar', async () => {
      const d = await b.semear();
      const pedir = (operadora: string): Promise<any> => m.prepararPergunta(d.paulo, null, { operadora, mes: null }, AGORA.getTime());
      expect(await pedir('Vale Sol')).toMatchObject({ que: 'copiar', texto: { texto: expect.stringMatching(/Podem nos explicar/) }, dados: { naoSaiDaqui: expect.stringContaining('Cadastros › Fornecedores') } });
      expect(await pedir('')).toMatchObject({ que: 'erro', dados: { quais: ['Vale Sol', 'Vale Verde'] } });
      expect(await pedir('Vale Lua')).toMatchObject({ que: 'erro', dados: { erro: expect.stringMatching(/dentro do limite/) } });
      await b.lerANorma('2027-01-04');
      await b.cadastrar(d.casa, 'Vale Sol');
      const espera = await pedir('Vale Sol');
      expect(espera).toMatchObject({ que: 'erro', dados: { erro: expect.stringMatching(/alguém da DMS lê a norma/) } });
      expect(await b.q('select 1 from compra_rascunho where tenant_id = $1', [d.t])).toEqual([]);
      expect(await m.prepararPergunta(d.gil, d.centro, { operadora: 'Vale Sol', mes: null }, AGORA.getTime())).toMatchObject({ que: 'erro', dados: { erro: expect.stringMatching(/presidente/) } });
    });
  });

  // ─── O portão ───────────────────────────────────────────────────────────────

  describe('o portão da fase', () => {
    it('dez preços mudados pela conversa e voltados: cada um muda só o que foi autorizado, e no fim o cardápio é o de antes, centavo por centavo', async () => {
      const d = await loja();
      const precos = async () => b.q('select id::text as id, preco_venda::text as v, preco_cardapio::text as c, preco_ifood::text as i, preco_99::text as n from produto where tenant_id = $1 order by id', [d.t]);
      const antes = await precos();
      const DEZ: [prato: string, lugar: Gravacao['lugar'], de: number | null, para: number][] = [
        ['escond', 'ifood', 2_890, 3_190], ['exec', '99food', 3_690, 3_990], ['parmeg', 'balcao', 4_290, 4_490], ['salada', 'cardapio', null, 3_290], ['burger', 'ifood', 3_190, 3_390],
        ['batata', 'balcao', 2_200, 2_350], ['pernil', 'ifood', 2_690, 2_890], ['suco', 'cardapio', null, 1_290], ['refri', '99food', 790, 850], ['pudim', 'balcao', 1_400, 1_450],
      ];
      const COLUNA = { balcao: 'v', cardapio: 'c', ifood: 'i', '99food': 'n' } as const;
      const feitas: string[] = [];
      for (const [qual, lugar, de, para] of DEZ) {
        const chave = randomUUID();
        const gravar: Gravacao[] = [{ prato: d.id[qual], lugar, de, para }];
        expect(await s.preco.pelaConversa(d.u, chave, gravar)).toEqual({ voltaAte: expect.stringMatching(/^2\d{3}-\d{2}-\d{2}$/) });
        // O mesmo toque de novo não muda duas vezes.
        await s.preco.pelaConversa(d.u, chave, gravar);
        feitas.push((await b.q('select id::text as id from lucro_mudanca where tenant_id = $1 and chave = $2', [d.t, chave]))[0].id);
      }
      expect(new Set(feitas).size).toBe(10);
      const esperado = antes.map((l) => {
        const x = DEZ.find(([qual]) => d.id[qual] === l.id);
        return x ? { ...l, [COLUNA[x[1]]]: (x[3] / 100).toFixed(2) } : l;
      });
      const doisCentavos = (linhas: any[]) => linhas.map((l) => ({ ...l, ...Object.fromEntries(['v', 'c', 'i', 'n'].map((k) => [k, l[k] === null ? null : Number(l[k]).toFixed(2)])) }));
      expect(doisCentavos(await precos())).toEqual(doisCentavos(esperado));

      for (const id of feitas) {
        const previa: any = await s.preco.previaDaVolta(d.u, null, id, {});
        await s.preco.voltar(d.u, null, id, { chave: randomUUID(), mudancas: previa.pratos.flatMap((p: any) => p.gravar), pin: PIN });
      }
      expect(doisCentavos(await precos())).toEqual(doisCentavos(antes));
      expect(await b.trilha(d.t, 'mudou_preco_do_canal').then((l) => l.filter((x) => x.detalhe.origem === 'lucro_do_prato').length)).toBe(20);
    });

    it('o preço que mudou no meio, o gerente e a chave desligada: nada é gravado', async () => {
      const d = await loja();
      const gravar: Gravacao[] = [{ prato: d.id.escond, lugar: 'ifood', de: 2_790, para: 3_190 }];
      expect(await recusado(s.preco.pelaConversa(d.u, randomUUID(), gravar))).toMatchObject({ status: 409, code: 'PRECO_MUDOU' });
      expect(await recusado(s.preco.pelaConversa(d.gerente, randomUUID(), [{ ...gravar[0], de: 2_890 }]))).toMatchObject({ status: 403 });
      delete process.env.LUCRO_DO_PRATO;
      expect((await recusado(s.preco.pelaConversa(d.u, randomUUID(), [{ ...gravar[0], de: 2_890 }]))).status).toBeGreaterThanOrEqual(400);
      expect(await b.q('select preco_ifood::float8 as i from produto where id = $1', [d.id.escond])).toEqual([{ i: 28.9 }]);
    });

    /**
     * Feito à mão, com o relatório da operadora do lado:
     *   1º repasse: 480,00 + 365,00 + 729,00 + 256,00 + 1.010,00 + 660,00 = 3.500,00. A 5,1%: 178,50. Mais a anuidade: 10,00.
     *   2º repasse: 700,00 + 500,00 = 1.200,00. A 5,1%: 61,20.
     *   No mês: vendeu 4.700,00 em 8 vendas; a taxa foi 239,70; a 3,6% seriam 169,20. A mais: 70,50 da taxa e 10,00 da anuidade = 80,50.
     *   A venda mais antiga do 1º repasse é de 02/12, e ele caiu em 20/12: 18 dias. A do 2º, de 10/12 a 22/12: 12 dias.
     */
    it('um mês de vale conferido à mão: a tela, a conversa, o aviso, a mensagem e a prova dizem os mesmos números', async () => {
      const casa = await b.novaEmpresa(['Loja Centro']);
      const [centro] = casa.lojas;
      const paulo = await casa.pessoa('Paulo', 'presidente', { pin: true });
      await b.q('update colaborador set email = $2 where id = $1', [paulo.colaboradorId, `paulo.${randomUUID()}@loja.test`]);
      await b.cadastrar(casa, 'Vale Sol');
      const venda = (dia: string, pedido: string, bruto: number, valor: number) => ({ dia: `2026-12-${dia}`, pedido, bruto, valor });
      await b.lote(casa, centro, {
        quemCobra: 'Vale Sol', de: '2026-12-02', ate: '2026-12-09', previsto: '2026-12-20', vendas: 6, bruto: 350_000, taxa: 510, outras: [{ rotulo: 'Anuidade', centavos: 1_000 }],
        itens: [venda('02', '101', 48_000, 45_552), venda('03', '102', 36_500, 34_639), venda('04', '103', 72_900, 69_182), venda('05', '104', 25_600, 24_294), venda('08', '105', 101_000, 95_849), venda('09', '106', 66_000, 62_634)],
      });
      await b.lote(casa, centro, {
        quemCobra: 'Vale Sol', de: '2026-12-10', ate: '2026-12-11', previsto: '2026-12-22', vendas: 2, bruto: 120_000, taxa: 510, itens: [venda('10', '107', 70_000, 66_430), venda('11', '108', 50_000, 47_450)],
      });
      const eu = b.comoFaz(paulo);

      const [v] = (await eu.ler()).vales;
      expect(v).toMatchObject({
        operadora: 'Vale Sol', vendas: 8, vendeuCentavos: 470_000, taxaCentesimos: 510, cobrouCentavos: 23_970, podiaCentavos: 16_920, aMaisCentavos: 8_050, outras: [{ rotulo: 'Anuidade', centavos: 1_000 }],
        demora: { dias: 18, vendaEm: '2026-12-02', pagoEm: '2026-12-20' }, passouDoPrazo: true, situacao: 'taxa',
      });
      expect(((await m.consultar(paulo, null, { assunto: 'taxas', mes: DEZEMBRO }, AGORA)).dados.vales as any[])[0]).toMatchObject({
        vendeuEmReais: 4_700, vendas: 8, taxa: '5,1%', cobrouEmReais: 239.7, oLimiteDaEmReais: 169.2, aMaisEmReais: 80.5,
      });
      const aviso = (await new ContasParaAvisarService(b.db, b.taxas, c.consumo).ler([casa.t], AGORA))!.taxas!.itens[0];
      expect(limpo(aviso.detalhe)).toMatch(/^A Vale Sol cobrou 5,1%, e o limite é 3,6%\. Veio também: Anuidade, R\$ 10,00\. Deu R\$ 80,50 a mais\. Ela levou 18 dias para pagar, e o limite é de 15\./);
      const previa = await eu.previa({ loja: centro, mes: DEZEMBRO, operadora: 'Vale Sol' });
      for (const trecho of ['R$ 4.700,00', '8 vendas', '5,1%', 'R$ 10,00', '3,6%', 'R$ 80,50', '18 dias']) expect(limpo(previa.mensagens[0].texto)).toContain(trecho);
      const prova = await eu.prova({ loja: centro, mes: DEZEMBRO, operadora: 'Vale Sol' });
      const soma = (campo: string): number => prova.linhas.reduce((n: number, x: any) => n + Number(x[campo]), 0);
      expect([prova.linhas.length, soma('valorCentavos'), soma('taxaCentavos')]).toEqual([8, 470_000, 23_970]);
    });
  });
});
