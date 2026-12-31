// O QUE O SERVIDOR RESPONDE EM "VALE E MAQUININHA" E EM "CONTAS DE CONSUMO", para o roteiro de tela (`frontend/roteiros/taxas-e-consumo.mjs`): a
// loja do desenho (`mockups/regem-lucro-do-prato-e-taxas.html`, LP-9 a LP-13) em cada momento, e uma com nomes compridos e milhões. Cada chamada
// fica em `taxas-e-consumo-respostas.json`; em toda rodada esta spec confere que os campos guardados continuam os de agora (V47, ERR-1919). Para
// gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL. A recusa e a falha de dentro passam pelo filtro de verdade.
import { randomUUID } from 'node:crypto';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { abrirOConsumo, em, type OConsumo } from './consumo/consumo.bancada.teste-spec';
import { LUZ_DO_DESENHO, parte, RELOGIO_DO_DESENHO } from './desenho-das-taxas.teste-spec';
import { pelaPorta, PIN, PIN_ERRADO, recusaPelaPorta as recusa, URL_PG } from './lucro.semente.teste-spec';
import { abrirAsTaxas, AGORA, HOJE, type AsTaxas } from './taxas/taxas.bancada.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('taxas-e-consumo-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const DEZEMBRO = '2026-12';
const COM_REAIS = /R\$|entavos":\s*-?\d/;
const LONGAS = ['Loja Centro', 'Loja da Avenida das Palmeiras, esquina com a praça da estação'];
const guardar = URL_PG ? respostasDoRoteiro('taxas-e-consumo-respostas.json') : () => undefined;

descrever('as respostas que o roteiro do vale e da maquininha usa (Postgres)', () => {
  let b: AsTaxas;
  beforeAll(async () => {
    b = await abrirAsTaxas('lucro_vale_tela');
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(async () => {
    Object.assign(process.env, { CONCILIACAO: '1', COMPRAS_PRONTAS: '1', LUCRO_DO_PRATO: '1' });
    jest.setSystemTime(AGORA);
    b.rede.noEmail = async () => b.rede.aceito();
    await b.lerANorma(HOJE);
  });

  /** O corpo do "Mandar", como a tela o monta do diálogo que a pessoa viu. */
  const corpo = (previa: any, mais: Record<string, unknown> = {}) => {
    const [m] = previa.mensagens;
    return { enviar: previa.frase, itens: [{ id: m.rascunhoId, versao: m.versao, canal: m.canal, para: m.para, texto: m.texto }], tentativa: randomUUID(), pin: PIN, ...mais };
  };
  const doVale = (loja: string, operadora: string) => ({ loja, mes: DEZEMBRO, operadora });

  it('a loja do desenho: a lista, a prova e a mensagem à Vale Sol, da prévia ao que ela respondeu', async () => {
    const d = await b.semear();
    const eu = b.comoFaz(d.paulo);
    const [aSol, aVerde] = ['Vale Sol', 'Vale Verde'].map((nome) => doVale(d.centro, nome));
    const desenho = await eu.ler();
    guardar('vale', desenho);
    expect(desenho.vales.map((v: any) => v.situacao)).toEqual(['taxa', 'prazo', 'certo']);
    guardar('vale · do gerente', await b.comoFaz(d.gil).ler());
    guardar('prova · por lote', await eu.prova(aSol));
    guardar('pin', await b.perguntas.pagina(d.paulo));

    // ── sem a operadora no cadastro, o texto é para copiar ──
    guardar('prévia · para copiar', await eu.previa(aSol));
    guardar('vale · a mensagem vista', await eu.ler());

    // ── com ela no cadastro, sai daqui ──
    await b.cadastrar(d.casa, 'Vale Sol');
    const p = await eu.previa(aSol);
    guardar('prévia · para mandar', p);
    guardar('recusa · o PIN errado', await recusa(eu.enviar(p.id, corpo(p, { pin: PIN_ERRADO }))));
    const mandada = await eu.enviar(p.id, corpo(p));
    guardar('enviar · mandada', mandada);
    expect(mandada.pergunta).toMatchObject({ situacao: 'mandada', responderAte: '2027-01-12' });
    guardar('vale · mandada', await eu.ler());
    guardar('recusa · já mandada', await recusa(eu.enviar(p.id, corpo(p))));

    // ── a resposta que não veio até o dia, e o que a pessoa diz ──
    const depois: any = await b.taxas.ler(d.paulo, null, { mes: DEZEMBRO }, new Date('2027-01-13T12:00:00-03:00'));
    guardar('vale · sem resposta', depois);
    expect(depois.pede.map((x: any) => x.tipo)).toContain('resposta');
    guardar('desfecho · não resolveu', await eu.desfecho(p.id, { desfecho: 'nao_resolveu' }));
    guardar('vale · não resolveu', await eu.ler());
    guardar('desfecho · desfeito', await eu.desfecho(p.id, { desfecho: null }));
    guardar('desfecho · resolveu', await eu.desfecho(p.id, { desfecho: 'resolveu' }));
    guardar('vale · resolveu', await eu.ler());

    // ── sem a leitura do dia, a mensagem espera ──
    await b.lerANorma('2027-01-04');
    guardar('prévia · esperando a leitura', await eu.previa(aVerde));
    guardar('vale · esperando a leitura', await eu.ler());
  });

  it('os outros momentos da lista: sem a norma, sem a conferência, sem o relatório, sem a conciliação e a falha de dentro', async () => {
    const d = await b.semear();
    const eu = b.comoFaz(d.paulo);
    await b.lerANorma(null);
    guardar('vale · a norma sem leitura', await eu.ler());
    await b.lerANorma(HOJE, false);
    guardar('vale · a norma desligada', await eu.ler());
    await b.lerANorma(HOJE);
    guardar('vale · novembro', await eu.ler({ mes: '2026-11' }));
    guardar('vale · a Loja Norte', await eu.ler({ loja: d.norte }));
    await b.ajustes.salvar(d.paulo, { conferirVales: false });
    guardar('vale · a conferência desligada', await eu.ler());
    process.env.CONCILIACAO = '0';
    const sem = await eu.ler();
    guardar('vale · sem a conciliação', sem);
    expect(sem.falta).toBe('conciliacao');
    expect(JSON.stringify(sem)).not.toMatch(COM_REAIS);
    guardar('falha · de dentro', pelaPorta(new Error('caiu no meio')));
  });

  it('a mensagem que não se sabe se foi, a que não chegou, a mandada por fora e os números que mudaram no meio', async () => {
    const d = await b.semear();
    const eu = b.comoFaz(d.paulo);
    await b.cadastrar(d.casa, 'Vale Sol');
    const aSol = doVale(d.centro, 'Vale Sol');
    const velha = await eu.previa(aSol);
    await b.q('update conciliacao_informado set taxa_centesimos = 520, valor_centavos = valor_centavos - 842 where id = $1', [d.vales['Vale Sol']]);
    guardar('recusa · os números mudaram', await recusa(eu.enviar(velha.id, corpo(velha))));
    const p = await eu.previa(aSol);
    guardar('prévia · com os números de agora', p);
    expect(p.mensagens[0].versao).toBe(2);
    b.rede.noEmail = async () => {
      throw new Error('a rede caiu no meio');
    };
    const naoSei = await eu.enviar(p.id, corpo(p));
    guardar('enviar · não sei se foi', naoSei);
    guardar('vale · não sei se foi', await eu.ler());
    guardar('resolver · não chegou', await eu.resolver(p.id, { envioId: naoSei.envios[0].id, recebeu: false }));
    guardar('vale · não chegou', await eu.ler());

    const outra = await b.semear();
    const ela = b.comoFaz(outra.paulo);
    const verde = await ela.previa(doVale(outra.centro, 'Vale Verde'));
    guardar('prévia · Vale Verde, para copiar', verde);
    guardar('vale · a mensagem da Vale Verde vista', await ela.ler());
    guardar('por fora', await ela.porFora(verde.id));
    guardar('vale · mandada por fora', await ela.ler());
  });

  it('nomes compridos, milhões, duas lojas e as vendas uma a uma', async () => {
    const casa = await b.novaEmpresa(LONGAS);
    const [centro, palmeiras] = casa.lojas;
    const paulo = await casa.pessoa('Maximiliano Albuquerque de Vasconcelos', 'presidente', { pin: true });
    const eu = b.comoFaz(paulo);
    const OPERADORA = 'Vale Refeição e Alimentação do Interior Paulista, unidade de credenciamento';
    for (const loja of [centro, palmeiras])
      await b.lote(casa, loja, {
        quemCobra: OPERADORA, de: '2026-12-01', ate: '2026-12-20', previsto: '2027-01-28', vendas: 12_345, bruto: 1_123_456_789, taxa: 899,
        outras: [{ rotulo: 'Anuidade do credenciamento e da manutenção do terminal', centavos: 1_234_567 }, { rotulo: 'Tarifa por repasse', centavos: 45_600 }],
        itens: [{ dia: '2026-12-01', pedido: 'P-1001', bruto: 600_000, valor: 546_060 }, { dia: '2026-12-20', pedido: 'P-1002', bruto: 400_000, valor: 364_040 }],
      });
    await b.lote(casa, centro, { quemCobra: 'Vale Lua', de: '2026-12-01', ate: '2026-12-20', previsto: '2027-01-01', vendas: 1, bruto: 200_000_000, taxa: 350 });
    // O relatório que só diz o que descontou: nem a taxa escrita, nem quantas vendas, nem o dia em que paga.
    await b.lote(casa, palmeiras, { quemCobra: 'Vale Mar', de: '2026-12-01', ate: '2026-12-20', vendas: null, bruto: 150_000_000, taxa: 420, semTaxaEscrita: true });
    for (const loja of [centro, palmeiras])
      await b.lote(casa, loja, {
        canal: 'maq', modalidade: 'credito', quemCobra: 'Maquininha do teste', de: '2026-12-02', ate: '2026-12-02', previsto: '2026-12-04', bruto: 523_456_789, taxa: 579,
        outras: [{ chave: 'antecipacao', rotulo: 'Antecipação', centavos: parte(523_456_789, 310) }],
      });
    await casa.combinado(palmeiras, 'debito', 289);
    const grande = await eu.ler();
    guardar('vale · milhões', grande);
    expect([grande.vales.length, grande.antecipacoes.length, grande.maquininha.length > 2]).toEqual([4, 2, true]);
    guardar('prova · uma a uma', await eu.prova(doVale(centro, OPERADORA)));
    guardar('prévia · milhões, para copiar', await eu.previa(doVale(palmeiras, OPERADORA)));
  });
});

descrever('as respostas que o roteiro das contas de consumo usa (Postgres)', () => {
  let b: OConsumo;
  beforeAll(async () => {
    b = await abrirOConsumo('lucro_consumo_tela');
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(() => {
    Object.assign(process.env, { LUCRO_DO_PRATO: '1', LEITOR_DE_PAPEIS: '1', CONTAS_CONFERIDAS: '1' });
    b.contasAPagar.faltam = [];
    b.agora(AGORA);
  });
  const { fechou, abriu } = RELOGIO_DO_DESENHO;

  it('a rede do desenho: as contas, a iluminação da rua, o contrato da internet e a vista da gerente', async () => {
    const d = await b.rede();
    const [paulo, marina] = [b.comoFaz(d.paulo), b.comoFaz(d.marina)];
    guardar('consumo · disponível', await paulo.disponivel());
    await b.luzDoDesenho(d.casa, d.centro);
    await b.aguaDoDesenho(d.casa, d.centro);
    await b.internetDoDesenho(d.casa, d.norte);
    await b.queimou(d.casa, d.norte, 'Freezer horizontal');
    b.contasAPagar.faltam = [{ lojaId: d.norte, loja: 'Loja Norte', nome: 'Luz', esperada: '2026-12-28' }];
    await b.conta(d.casa, d.norte, { tipo: 'gas', mes: '2026-11', dias: 30, consumo: 210, centavos: 148_000, medida: 'kg' });
    await b.conta(d.casa, d.norte, { tipo: 'gas', mes: '2026-12', dias: 31, consumo: 180, centavos: 129_500, medida: 'kg' });

    const tela = await paulo.ler();
    guardar('consumo', tela);
    expect(tela.pede.map((p: any) => p.tipo).sort()).toEqual(['aparelho', 'fidelidade', 'nao_chegou']);
    guardar('consumo · a Loja Norte', await paulo.ler({ loja: d.norte }));
    const daGerente = await marina.ler();
    guardar('consumo · da gerente', daGerente);
    expect(JSON.stringify(daGerente)).not.toMatch(COM_REAIS);

    // ── a iluminação da rua, mês a mês: com as duas, o reajuste sai do consumo ──
    const [antes, agora] = [LUZ_DO_DESENHO.antes, LUZ_DO_DESENHO.agora].map((c) => ({ loja: d.centro, mes: c.mes.slice(0, 7), centavos: c.iluminacaoCentavos }));
    guardar('iluminação · a de antes', await paulo.iluminacao(antes));
    guardar('consumo · com a iluminação de antes', await paulo.ler());
    guardar('iluminação · a de agora', await paulo.iluminacao(agora));
    const com = await paulo.ler();
    guardar('consumo · com a iluminação', com);
    expect(com.contas.find((c: any) => c.tipo === 'luz').porQue.falta).toEqual([]);
    guardar('recusa · a iluminação maior que a conta', await recusa(paulo.iluminacao({ ...agora, centavos: 500_000 })));

    // ── o contrato da internet, e quem mudou no meio ──
    const contrato = { loja: d.norte, mensalCentavos: 20_990, fidelidadeAte: '2027-09-30', versao: 1 };
    guardar('internet · guardada', await paulo.internet(contrato));
    guardar('consumo · com o contrato novo', await paulo.ler());
    guardar('recusa · o contrato mudou', await recusa(paulo.internet({ ...contrato, mensalCentavos: 17_000 })));
  });

  it('as duas fotos do relógio: o pedido, a foto lida, a de amanhã, os 820 litros e o que foi resolvido', async () => {
    const d = await b.rede();
    const [paulo, marina] = [b.comoFaz(d.paulo), b.comoFaz(d.marina)];
    b.agora(fechou.em);
    await b.aguaDoDesenho(d.casa, d.centro);
    guardar('relógio · antes do pedido', await paulo.ler());
    const r = await paulo.pedir({ loja: d.centro });
    guardar('relógio · pedido', r);
    guardar('relógio · pedido de novo', await paulo.pedir({ loja: d.centro }));
    guardar('relógio · a tela com o pedido', await paulo.ler());
    guardar('relógio · a gerente com o pedido', await marina.ler());
    guardar('foto · lida', await marina.foto(r.id));
    b.graph.escrito = 'Porta do banheiro';
    guardar('foto · sem o número', await marina.foto(r.id));
    b.graph.escrito = '1284,60 m³';
    guardar('relógio · a primeira foto', await marina.fechou(r.id, { numero: '1.284,60', versao: r.versao }));
    guardar('relógio · a gerente à espera de amanhã', await marina.ler());
    b.agora(fechou.em.getTime() + 3_600_000);
    guardar('recusa · a segunda foto cedo', await recusa(marina.abriu(r.id, { numero: '1.285,42', versao: 2 })));
    b.agora(abriu.em);
    guardar('recusa · o número para trás', await recusa(marina.abriu(r.id, { numero: '1.284,10', versao: 2 })));
    const noite = await marina.abriu(r.id, { numero: '1.285,42', versao: 2 });
    guardar('relógio · a noite medida', noite);
    expect(noite.agua).toEqual({ litros: 820, oQue: 'correu' });
    guardar('relógio · a tela com a noite medida', await paulo.ler());
    guardar('relógio · resolvido', await paulo.resolver(r.id, { versao: noite.versao }));
    guardar('relógio · a tela depois de resolvido', await paulo.ler());

    // ── o pedido que ninguém precisa mais, na outra loja, e a primeira foto que passou da noite dela ──
    b.agora(fechou.em);
    const outro = await paulo.pedir({ loja: d.norte });
    guardar('relógio · cancelado', await paulo.cancelar(outro.id, { versao: outro.versao }));
    const gil = b.comoFaz(d.gil);
    const deNovo = await paulo.pedir({ loja: d.norte });
    await gil.fechou(deNovo.id, { numero: '77,10', versao: 1 });
    b.agora(fechou.em.getTime() + 21 * 3_600_000);
    const passou = await gil.ler();
    guardar('relógio · o gerente com a noite perdida', passou);
    expect(passou.relogios[0]).toMatchObject({ passo: 'fechar', refazer: true });
  });

  it('a empresa sem conta lida, a sem o leitor, e a dos nomes compridos e dos milhões', async () => {
    const vazia = await b.rede();
    guardar('consumo · nenhuma conta', await b.comoFaz(vazia.paulo).ler());
    delete process.env.LEITOR_DE_PAPEIS;
    guardar('consumo · sem o leitor', await b.comoFaz(vazia.paulo).ler());
    process.env.LEITOR_DE_PAPEIS = '1';

    const casa = await b.novaEmpresa(LONGAS);
    const [centro, palmeiras] = casa.lojas;
    const paulo = b.comoFaz(await casa.pessoa('Maximiliano Albuquerque de Vasconcelos', 'presidente'));
    for (const loja of [centro, palmeiras]) {
      await b.conta(casa, loja, { tipo: 'luz', mes: '2025-12', dias: 30, consumo: 1_046_100, centavos: 823_456_789, bandeira: { cor: 'verde', centavos: null } });
      await b.conta(casa, loja, { tipo: 'luz', mes: '2026-12', dias: 33, consumo: 1_948_200, centavos: 1_123_456_789, bandeira: { cor: 'vermelha_2', centavos: 98_765_432 } });
      await b.conta(casa, loja, { tipo: 'agua', mes: '2026-11', dias: 30, consumo: 12_345, centavos: 312_345_678 });
      await b.conta(casa, loja, { tipo: 'agua', mes: '2026-12', dias: 31, consumo: 23_456, centavos: null });
      await b.conta(casa, loja, { tipo: 'gas', mes: '2026-08', dias: 31, consumo: 9_800, centavos: 112_345_678 });
      await b.internetDoDesenho(casa, loja);
      await b.queda(casa, loja, em('2026-12-31', '23:50'), 1_430);
      await b.queda(casa, loja, em('2027-01-02', '10:00'), 60, 'computador');
      await b.queimou(casa, loja, 'Câmara fria de congelados da cozinha de produção, a do corredor');
      for (const mes of ['2025-12', '2026-12']) await paulo.iluminacao({ loja, mes, centavos: 1_234_567 });
    }
    b.agora(fechou.em);
    const r = await paulo.pedir({ loja: palmeiras });
    await paulo.fechou(r.id, { numero: '98.765,43', versao: 1 });
    b.agora(abriu.em);
    await paulo.abriu(r.id, { numero: '99.999,99', versao: 2 });
    b.agora(AGORA);
    const grande = await paulo.ler();
    guardar('consumo · milhões', grande);
    expect([grande.contas.length, grande.internet.length, grande.relogios.length]).toEqual([6, 2, 1]);
  });
});
