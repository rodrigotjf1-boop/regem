import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { deram } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import { comoATelaManda } from '../../compras-prontas/envio/envio.bancada.teste-spec';
import { NAO_SEI, PORQUE_NAO_SAIU } from '../../compras-prontas/envio/envio.textos';
import { abrirANuvem, type NuvemDeTeste, PIN, recusa, semDinheiro } from '../manutencao-nuvem.teste-spec';
import { MARCA_DO_ORCAMENTO } from './orcamentos-envio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_DO_TESTE = process.env.TEST_PG_URL;
const comBanco = URL_DO_TESTE ? describe : describe.skip;
jest.setTimeout(180_000);

// OS ORÇAMENTOS DE MANUTENÇÃO no banco de verdade e pela rota (M2, MT-6; mig 641), com a rede de mentira. O que se prova: nada sai sem o
// "enviar" e o número; mais de uma empresa e o contato novo pedem o PIN; a mesma mensagem não sai duas vezes; sem saber se foi, nada sai de novo
// sozinho; o que a empresa escreve não muda nada na loja; quem não vê valores não recebe número nenhum; e o Regem mostra, sem escolher.
comBanco('os orçamentos de manutenção (Postgres)', () => {
  let n: NuvemDeTeste;
  beforeAll(async () => {
    n = await abrirANuvem(URL_DO_TESTE!);
  });
  beforeEach(() => {
    n.agora('2027-01-28 10:00');
    process.env.COMPRAS_PRONTAS = '1';
    n.correio.saidas = [];
    n.correio.noEmail = async () => n.correio.aceito();
    n.registros.length = 0;
  });
  afterAll(() => n?.fechar());

  /** O "R$" vem grudado no número (espaço que não quebra): aqui, um espaço comum. */
  const lido = (v: string | null | undefined) => v?.replace(/\u00a0/g, ' ');
  type Rede = Awaited<ReturnType<NuvemDeTeste['rede']>>;

  /** O duto da coifa do protótipo: a cada 6 meses, feito em 10/08/2026 pela Duto Limpo; e as três empresas no cadastro. */
  async function duto(p: { pin?: boolean } = {}) {
    const r = await n.rede();
    const servico = await n.novoServico(r.marina, { chave: 'duto', empresa: true, empresaNome: 'Duto Limpo', folga: 20, origem: 'referencia', prazoN: 6, prazoUnidade: 'mes' });
    await n.anotar(r.marina, 'feito', servico, { dia: '2026-08-10' });
    const [limpo, exaustec, coifa] = [
      await n.fornecedor(r.t, 'Duto Limpo', { contato: 'Caio' }),
      await n.fornecedor(r.t, 'Exaustec'),
      await n.fornecedor(r.t, 'Coifa & Cia', { vendeu: true }),
    ];
    const caixas = { ana: await n.prontaParaMandar(r.ana, p), marina: await n.prontaParaMandar(r.marina, p) };
    n.correio.saidas = [];
    return { ...r, servico, limpo, exaustec, coifa, caixas };
  }
  /** Pede às três e devolve o orçamento e a linha de cada empresa. */
  async function pedirAsTres(r: Awaited<ReturnType<typeof duto>>, quem: Pick<Rede['ana'], 'nuvem'> = r.ana) {
    const linha = { limpo: randomUUID(), exaustec: randomUUID(), coifa: randomUUID() };
    const novo = await quem.nuvem.novoOrcamento({ servicoId: r.servico });
    const { id } = await quem.nuvem.pedirOrcamento({
      servicoId: r.servico,
      oQue: novo.oQue,
      ate: novo.ate,
      empresas: [
        { id: linha.limpo, fornecedorId: r.limpo },
        { id: linha.exaustec, fornecedorId: r.exaustec },
        { id: linha.coifa, fornecedorId: r.coifa },
      ],
    });
    return { id, linha };
  }
  const daEmpresa = (tela: any, id: string) => tela.empresas.find((e: any) => e.id === id);
  const envios = (t: string) => n.q('select id, rascunho_id, situacao, texto, canal, para, valor_centavos, respostas from compra_envio where tenant_id = $1 order by reservado_em, id', [t]);
  const rascunhos = (t: string) => n.q('select id, tipo, numero, situacao, fornecedor_id, cotacao_id, dados from compra_rascunho where tenant_id = $1 order by numero', [t]);

  // ───────────────────────────────────────────── pedir ─────────────────────────────

  it('o protótipo: o que se pede sai da agenda, quem fez a última vem primeiro, e o contato novo é dito', async () => {
    const r = await duto();
    const novo = await r.marina.nuvem.novoOrcamento({ servicoId: r.servico });
    expect(novo).toEqual({
      de: { que: 'servico', id: r.servico, nome: 'Coifa e duto' },
      lojaId: r.centro,
      loja: null,
      hoje: '2027-01-28',
      aberto: null,
      oQue: 'limpeza do duto, com laudo (coifa e duto)',
      ate: '2027-02-10',
      quantas: 3,
      cabem: 10,
      empresas: [{ fornecedorId: r.limpo, nome: 'Duto Limpo', contato: 'Caio', nota: 'Fez a última vez' }],
      compras: { ligada: true, porque: null },
      naoPede: null,
      emUso: true,
    });
    // "Outra empresa": o cadastro inteiro, pelo pedaço do nome.
    expect((await r.marina.nuvem.empresas()).empresas).toEqual([
      { fornecedorId: r.coifa, nome: 'Coifa & Cia', contato: null, nota: 'Já entregou aqui' },
      { fornecedorId: r.limpo, nome: 'Duto Limpo', contato: 'Caio', nota: 'Já fez um serviço aqui' },
      { fornecedorId: r.exaustec, nome: 'Exaustec', contato: null, nota: 'Contato novo' },
    ]);
    expect(await r.marina.nuvem.empresas('exa')).toEqual({ empresas: [{ fornecedorId: r.exaustec, nome: 'Exaustec', contato: null, nota: 'Contato novo' }], mais: false });
    expect(await r.marina.nuvem.empresas('100%')).toEqual({ empresas: [], mais: false });

    const { id, linha } = await pedirAsTres(r, r.marina);
    const tela = await r.marina.nuvem.orcamento(id);
    expect(tela).toMatchObject({
      id,
      versao: 1,
      de: { que: 'servico', id: r.servico, nome: 'Coifa e duto' },
      oQue: 'limpeza do duto, com laudo (coifa e duto)',
      precisa: 'Precisa até quarta, 10/02',
      pedido: 'Marina L. pediu em quinta, 28/01',
      aberto: true,
      fim: null,
      resumo: 'Ninguém respondeu ainda',
      dica: 'Eu mostro. Quem escolhe e fecha com a empresa é você.',
    });
    expect(tela.empresas.map((e: any) => [e.nome, e.selo, e.linha])).toEqual([
      ['Duto Limpo', 'Falta mandar', 'Confira a mensagem e mande.'],
      ['Exaustec', 'Falta mandar', 'Confira a mensagem e mande.'],
      ['Coifa & Cia', 'Falta mandar', 'Confira a mensagem e mande.'],
    ]);
    // A gaveta do serviço mostra o mesmo orçamento.
    const naGaveta = await r.rafael.nuvem.doServico(r.servico);
    expect(naGaveta).toMatchObject({ orcamento: { id, empresas: [{ id: linha.limpo }, {}, {}] }, pode: { pedir: false, porque: null } });
    expect(naGaveta.orcamento).toMatchObject({ texto: null, pode: { pedirMais: false, encerrar: false } });
    expect(naGaveta.orcamento.empresas.every((e: any) => Object.values(e.pode).every((v) => v === false))).toBe(true);
    expect(n.correio.saidas).toEqual([]);
  });

  it('repetir o mesmo pedido devolve o primeiro; o mesmo id com outra coisa é recusado; e as novas entram no aberto', async () => {
    const r = await duto();
    const corpo = { id: randomUUID(), servicoId: r.servico, oQue: 'limpeza do duto', ate: '2027-02-10', empresas: [{ id: randomUUID(), fornecedorId: r.limpo }] };
    expect(await r.ana.nuvem.pedirOrcamento(corpo)).toEqual({ id: corpo.id, repetido: false, texto: 'Guardado. Agora confira a mensagem e mande.' });
    expect(await r.ana.nuvem.pedirOrcamento(corpo)).toMatchObject({ id: corpo.id, repetido: true });
    expect(await recusa(r.ana.nuvem.pedirOrcamento({ ...corpo, oQue: 'outra coisa' }))).toMatchObject({ status: 409, code: 'ORCAMENTO_JA_GRAVADO' });
    expect(await recusa(r.ana.nuvem.pedirOrcamento({ ...corpo, empresas: [{ ...corpo.empresas[0], fornecedorId: r.exaustec }] }))).toMatchObject({ status: 409, code: 'ORCAMENTO_JA_GRAVADO' });

    // O segundo pedido entra no que está aberto, desde que peça a mesma coisa.
    const mais = { servicoId: r.servico, oQue: corpo.oQue, ate: corpo.ate };
    expect(await recusa(r.ana.nuvem.pedirOrcamento({ ...mais, ate: null, empresas: [{ fornecedorId: r.exaustec }] }))).toMatchObject({ status: 409, code: 'ORCAMENTO_MUDOU', details: { orcamentoId: corpo.id } });
    expect((await r.ana.nuvem.pedirOrcamento({ ...mais, empresas: [{ fornecedorId: r.exaustec }, { nome: 'Zé das Coifas' }] })).id).toBe(corpo.id);
    const tela = await r.ana.nuvem.orcamento(corpo.id);
    expect(tela).toMatchObject({ versao: 2, empresas: [{ nome: 'Duto Limpo' }, { nome: 'Exaustec' }, { nome: 'Zé das Coifas', situacao: 'por_fora', selo: 'Esperando a resposta', linha: 'Quando ela responder, anote aqui o preço e o dia.' }] });
    for (const empresa of [{ fornecedorId: r.limpo }, { nome: ' zé das  coifas ' }]) expect(await recusa(r.ana.nuvem.pedirOrcamento({ ...mais, empresas: [empresa] }))).toMatchObject({ status: 409, code: 'EMPRESA_JA_ESTA' });
    expect((await r.ana.nuvem.novoOrcamento({ servicoId: r.servico })).aberto).toEqual({ id: corpo.id, empresas: 3 });
    expect(await n.linhasDe(r.t)).toMatchObject({ manutencao_orcamento: 1, manutencao_orcamento_empresa: 3 });
  });

  it('dois toques juntos gravam um orçamento só', async () => {
    const r = await duto();
    const corpo = { id: randomUUID(), servicoId: r.servico, oQue: 'limpeza do duto', ate: null, empresas: [{ id: randomUUID(), fornecedorId: r.limpo }] };
    const feitos = await Promise.all([r.ana.nuvem.pedirOrcamento(corpo), r.ana.nuvem.pedirOrcamento(corpo)]);
    expect(feitos.map((f) => f.repetido).sort()).toEqual([false, true]);
    // Duas pessoas, cada uma com o pedido dela, sobre o mesmo serviço: o segundo entra no primeiro.
    const outro = await n.novoServico(r.marina, { chave: 'gordura', empresa: true, empresaNome: 'Esgoto Fácil', folga: 10, origem: 'loja', prazoN: 90, prazoUnidade: 'dia' });
    const daGordura = (fornecedorId: string) => ({ servicoId: outro, oQue: 'limpeza da caixa', ate: null, empresas: [{ fornecedorId }] });
    const [a, b] = await Promise.all([r.ana.nuvem.pedirOrcamento(daGordura(r.limpo)), r.marina.nuvem.pedirOrcamento(daGordura(r.exaustec))]);
    expect(a.id).toBe(b.id);
    expect((await r.ana.nuvem.orcamento(a.id)).empresas).toHaveLength(2);
  });

  it('o que não vale é recusado antes de gravar qualquer coisa', async () => {
    const r = await duto();
    const certo = { servicoId: r.servico, oQue: 'limpeza do duto', ate: null, empresas: [{ fornecedorId: r.limpo }] };
    const casos: [corpo: any, status: number, code?: string][] = [
      [{ ...certo, aparelhoId: randomUUID() }, 400, 'DE_QUE'],
      [{ oQue: 'x y', empresas: certo.empresas }, 400, 'DE_QUE'],
      [{ ...certo, empresas: [{}] }, 400, 'QUAL_EMPRESA'],
      [{ ...certo, empresas: [{ fornecedorId: r.limpo, nome: 'Duto Limpo' }] }, 400, 'QUAL_EMPRESA'],
      [{ ...certo, empresas: [{ nome: 'Zé', vemEm: '2027-02-01' }] }, 400, 'FALTA_O_PRECO'],
      [{ ...certo, ate: '2027-01-27' }, 400, 'DIA_PASSOU'],
      [{ ...certo, ate: '2027-02-30' }, 400, 'DIA_INVALIDO'],
      [{ ...certo, ate: '2029-02-10' }, 400, 'DIA_LONGE'],
      [{ ...certo, empresas: [{ nome: 'Zé', precoCentavos: 100, vemEm: '2027-01-20' }] }, 400, 'DIA_PASSOU'],
      [{ ...certo, empresas: [{ fornecedorId: randomUUID() }] }, 404, 'EMPRESA_NAO_ENCONTRADA'],
      [{ ...certo, servicoId: randomUUID() }, 404, 'SERVICO_NAO_ENCONTRADO'],
      [{ ...certo, empresas: [] }, 400],
      [{ ...certo, empresas: ['A', 'B', 'C', 'D'].map((x) => ({ nome: `Empresa ${x}` })) }, 400],
      [{ ...certo, oQue: ' ' }, 400],
      [{ ...certo, precoMaximo: 100 }, 400],
      [{ ...certo, empresas: [{ nome: 'Zé', precoCentavos: 10.5 }] }, 400],
    ];
    for (const [corpo, status, code] of casos) expect(await recusa(r.ana.nuvem.pedirOrcamento(corpo))).toMatchObject({ status, ...(code ? { code } : {}) });
    expect(await recusa(r.ana.nuvem.pedirOrcamento({ ...certo, ate: undefined }))).toMatchObject({ status: 400 });
    expect(await n.linhasDe(r.t)).toMatchObject({ manutencao_orcamento: 0, manutencao_orcamento_empresa: 0 });
    // O serviço fora da agenda não pede orçamento.
    await r.marina.mudar(r.servico, { versao: await n.versaoDoServico(r.marina, r.servico), emUso: false });
    expect(await recusa(r.ana.nuvem.pedirOrcamento(certo))).toMatchObject({ status: 409, code: 'FORA_DE_USO' });
  });

  // ───────────────────────────────────────────── mandar ─────────────────────────────

  it('a prévia numera cada mensagem e diz por que o PIN entra; nada sai sem o "enviar", os números e o PIN', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    const previa = await r.ana.nuvem.previa(id, [linha.limpo, linha.exaustec, linha.coifa]);
    expect(previa).toMatchObject({
      tipo: 'orcamento',
      orcamentoId: id,
      frase: 'enviar 1, 2 e 3',
      acao: 'mandar',
      valorCentavos: null,
      teto: null,
      pin: true,
      avisosDoPin: ['O PIN entra porque sai para mais de uma empresa, e uma é contato novo (Exaustec).'],
    });
    expect(previa.mensagens.map((x: any) => [x.numero, x.fornecedor.nome, x.canal, x.para, x.quem])).toEqual([
      [1, 'Duto Limpo', 'email', 'dutolimpo@exemplo.test', 'Caio, por e-mail'],
      [2, 'Exaustec', 'email', 'exaustec@exemplo.test', 'Exaustec, por e-mail'],
      [3, 'Coifa & Cia', 'email', 'coifacia@exemplo.test', 'Coifa & Cia, por e-mail'],
    ]);
    const quem = String((await n.q('select nome from empresa where id = $1', [r.t]))[0].nome);
    expect(previa.mensagens[0].texto).toBe(
      [
        `Olá. Aqui é da ${quem}, Loja Centro. Queremos um orçamento.`,
        '',
        'Serviço: limpeza do duto, com laudo (coifa e duto)',
        'Precisamos até: quarta, 10/02',
        '',
        'Por favor, mande o preço, o dia em que podem vir e a garantia do serviço.',
      ].join('\n'),
    );
    // O rascunho é o numerado das compras, e a marca diz de qual linha do orçamento ele é.
    const gravados = await rascunhos(r.t);
    expect(gravados.map((x) => [x.tipo, x.numero, x.situacao, x.cotacao_id, x.dados])).toEqual([
      ['cotacao', 1, 'aberto', null, { [MARCA_DO_ORCAMENTO]: linha.limpo }],
      ['cotacao', 2, 'aberto', null, { [MARCA_DO_ORCAMENTO]: linha.exaustec }],
      ['cotacao', 3, 'aberto', null, { [MARCA_DO_ORCAMENTO]: linha.coifa }],
    ]);
    // Abrir de novo não gasta número.
    expect((await r.ana.nuvem.previa(id, [linha.coifa])).frase).toBe('enviar 3');
    expect(await rascunhos(r.t)).toHaveLength(3);

    for (const enviar of ['enviar', 'enviar 1 e 2', 'mandar 1, 2 e 3', 'enviar 1, 2, 3 e 4'])
      expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa, { enviar, pin: PIN })))).toMatchObject({ status: 400, code: 'FRASE_ERRADA', message: 'Para mandar, digite enviar 1, 2 e 3.' });
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa)))).toMatchObject({ status: 400, code: 'FALTA_PIN' });
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa, { pin: '111222' })))).toMatchObject({ status: 403, code: 'PIN_ERRADO', details: { restam: 4 } });
    expect([n.correio.saidas, await envios(r.t)]).toEqual([[], []]);

    const mandado = await r.ana.nuvem.mandar(id, comoATelaManda(previa, { enviar: 'Enviar 1 2 3', pin: PIN }));
    expect(mandado).toMatchObject({ repetido: false, avisos: [], envios: [{ numero: 1, situacao: 'mandado' }, { numero: 2 }, { numero: 3 }] });
    expect(n.correio.saidas.map((s) => [s.por, s.para, s.responderPara])).toEqual([
      ['email', 'dutolimpo@exemplo.test', r.caixas.ana],
      ['email', 'exaustec@exemplo.test', r.caixas.ana],
      ['email', 'coifacia@exemplo.test', r.caixas.ana],
    ]);
    expect(n.correio.saidas[0]).toMatchObject({ assunto: `Pedido de orçamento: ${quem}, Loja Centro` });
    expect(n.correio.saidas[0].texto).toContain(previa.mensagens[0].texto);
    // O orçamento não compra nada: sem valor, sem lista de compra, e o rascunho se fecha.
    expect((await envios(r.t)).map((e) => e.valor_centavos)).toEqual([null, null, null]);
    expect((await rascunhos(r.t)).map((x) => x.situacao)).toEqual(['enviado', 'enviado', 'enviado']);
    expect(await n.q(`select 1 from compra_lista where tenant_id = $1 and status <> 'recebida'`, [r.t])).toEqual([]);
    const tela = await r.ana.nuvem.orcamento(id);
    expect(tela.empresas.map((e: any) => [e.situacao, e.selo, e.pode.mandar])).toEqual([['mandado', 'Esperando a resposta', false], ['mandado', 'Esperando a resposta', false], ['mandado', 'Esperando a resposta', false]]);
  });

  it('para uma empresa que já fez um serviço aqui não entra PIN; para o contato novo, ou o que mudou, entra', async () => {
    const r = await duto({ pin: false });
    const { id, linha } = await pedirAsTres(r);
    const limpo = await r.ana.nuvem.previa(id, [linha.limpo]);
    expect(limpo).toMatchObject({ pin: false, avisosDoPin: [] });
    await r.ana.nuvem.mandar(id, comoATelaManda(limpo));
    expect(n.correio.saidas).toHaveLength(1);

    const novo = await r.ana.nuvem.previa(id, [linha.exaustec]);
    expect(novo).toMatchObject({ pin: true, avisosDoPin: ['O PIN entra porque Exaustec é contato novo.'] });
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(novo)))).toMatchObject({ status: 400, code: 'FALTA_PIN' });
    // Quem ainda não tem o PIN de aprovação fica sabendo, e a tentativa não se gasta.
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(novo, { pin: PIN })))).toMatchObject({ status: 403, code: 'SEM_PIN' });
    expect(n.correio.saidas).toHaveLength(1);

    // O contato que mudou desde o último envio: o do outro serviço, para a mesma empresa.
    const outro = await n.novoServico(r.marina, { chave: 'gordura', empresa: true, empresaNome: 'Duto Limpo', folga: 10, origem: 'loja', prazoN: 90, prazoUnidade: 'dia' });
    const segundo = { id: randomUUID(), linha: randomUUID() };
    await r.ana.nuvem.pedirOrcamento({ id: segundo.id, servicoId: outro, oQue: 'limpeza da caixa de gordura', empresas: [{ id: segundo.linha, fornecedorId: r.limpo }] });
    expect(await r.ana.nuvem.previa(segundo.id, [segundo.linha])).toMatchObject({ pin: false });
    await n.q(`update fornecedor set email = 'outra.caixa@exemplo.test' where id = $1`, [r.limpo]);
    const mudou = await r.ana.nuvem.previa(segundo.id, [segundo.linha]);
    expect(mudou.pin).toBe(true);
    expect(mudou.avisosDoPin).toEqual(['O contato de Duto Limpo mudou desde o último envio. Se a mudança chegou por mensagem, telefone antes, no número que você já tinha.']);
    expect(await recusa(r.ana.nuvem.mandar(segundo.id, comoATelaManda(mudou)))).toMatchObject({ status: 400, code: 'FALTA_PIN' });
  });

  it('a mesma mensagem não sai duas vezes: o toque repetido, o segundo toque e os dois ao mesmo tempo', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    const corpo = comoATelaManda(await r.ana.nuvem.previa(id, [linha.limpo]));
    const primeiro = await r.ana.nuvem.mandar(id, corpo);
    expect(await r.ana.nuvem.mandar(id, corpo)).toMatchObject({ repetido: true, envios: [{ id: primeiro.envios[0].id }] });
    expect(await recusa(r.ana.nuvem.mandar(id, { ...corpo, tentativa: randomUUID() }))).toMatchObject({ status: 409, code: 'JA_MANDADO', details: { envios: [{ id: primeiro.envios[0].id }] } });
    // O mesmo toque, com outra mensagem dentro.
    const outra = comoATelaManda(await r.ana.nuvem.previa(id, [linha.coifa]), { tentativa: corpo.tentativa });
    expect(await recusa(r.ana.nuvem.mandar(id, outra))).toMatchObject({ status: 409, code: 'TENTATIVA_DIFERENTE' });
    expect(await recusa(r.ana.nuvem.previa(id, [linha.limpo]))).toMatchObject({ status: 409, code: 'JA_MANDADO' });
    expect(n.correio.saidas).toHaveLength(1);

    // Ana e Marina, no mesmo instante, cada uma na tela dela: sai uma vez, e a outra lê que já saiu. Só duas conexões: ninguém pede uma terceira.
    const [a, b] = [comoATelaManda(await r.ana.nuvem.previa(id, [linha.coifa])), comoATelaManda(await r.marina.nuvem.previa(id, [linha.coifa]))];
    const juntas = await n.banca.comAVezPresa(r.centro, 2, () => [r.ana.nuvem.mandar(id, a), r.marina.nuvem.mandar(id, b)]);
    expect(deram(juntas).sort()).toEqual(['JA_MANDADO', 'fez']);
    // O mesmo toque duas vezes no mesmo instante: a segunda resposta é a da primeira.
    const [c] = [comoATelaManda(await r.ana.nuvem.previa(id, [linha.exaustec]), { pin: PIN })];
    const repetidas = await n.banca.comAVezPresa(r.centro, 2, () => [r.ana.nuvem.mandar(id, c), r.ana.nuvem.mandar(id, c)]);
    expect(deram(repetidas)).toEqual(['fez', 'fez']);
    expect(repetidas.map((x: any) => x.value.repetido).sort()).toEqual([false, true]);
    expect(n.correio.saidas.map((s) => s.para)).toEqual(['dutolimpo@exemplo.test', 'coifacia@exemplo.test', 'exaustec@exemplo.test']);
  });

  it('o que mudou enquanto a pessoa olhava não sai: o contato, o texto sem o serviço, a resposta que já chegou', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    const previa = await r.ana.nuvem.previa(id, [linha.limpo]);
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa, { texto: () => 'Olá, tudo bem? Quanto custa?' })))).toMatchObject({
      status: 400,
      code: 'TEXTO_MUDOU',
      message: 'Deixe "Serviço: limpeza do duto, com laudo (coifa e duto)" no texto: com todas orçando a mesma coisa, dá para comparar.',
    });
    expect(await recusa(r.ana.nuvem.mandar(id, { ...comoATelaManda(previa), itens: comoATelaManda(previa).itens.map((i) => ({ ...i, marcas: [] })) }))).toMatchObject({ status: 400, code: 'SEM_MARCAS' });
    await n.q(`update fornecedor set email = 'nova@exemplo.test' where id = $1`, [r.limpo]);
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa)))).toMatchObject({ status: 409, code: 'CONTATO_MUDOU' });
    await n.q(`update fornecedor set email = null where id = $1`, [r.limpo]);
    const semCanal = await r.ana.nuvem.previa(id, [linha.limpo]);
    expect(semCanal.mensagens[0]).toMatchObject({ canal: null, para: null, impede: expect.arrayContaining(['Falta o e-mail dele em Cadastros › Fornecedores.']) });
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa)))).toMatchObject({ status: 409, code: 'SEM_CANAL' });
    await n.q(`update fornecedor set deleted_at = now() where id = $1`, [r.limpo]);
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa)))).toMatchObject({ status: 409, code: 'FORNECEDOR_FORA' });
    await n.q(`update fornecedor set deleted_at = null, email = 'dutolimpo@exemplo.test' where id = $1`, [r.limpo]);

    await r.marina.nuvem.responder(id, { empresaId: linha.limpo, precoCentavos: 115_000 });
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa)))).toMatchObject({ status: 409, code: 'JA_RESPONDEU' });
    expect(await recusa(r.ana.nuvem.previa(id, [linha.limpo, linha.coifa]))).toMatchObject({ status: 409, code: 'JA_RESPONDEU' });
    expect(await recusa(r.ana.nuvem.previa(id, [randomUUID()]))).toMatchObject({ status: 404, code: 'EMPRESA_NAO_ENCONTRADA' });
    // A pessoa pode mudar o resto do texto.
    const coifa = await r.ana.nuvem.previa(id, [linha.coifa]);
    await r.ana.nuvem.mandar(id, comoATelaManda(coifa, { texto: (x) => `${x.texto}\n\nPreferimos de manhã.` }));
    expect(n.correio.saidas).toHaveLength(1);
    expect(n.correio.saidas[0].texto).toContain('Preferimos de manhã.');
  });

  it('com o envio desligado nada sai: o pedido fica guardado, o texto vem para copiar, e a tela diz por quê', async () => {
    const r = await duto();
    delete process.env.COMPRAS_PRONTAS;
    const PORQUE = 'O envio pelo Regem ainda não está ligado nesta empresa. Copie o texto e mande você.';
    expect((await r.marina.nuvem.novoOrcamento({ servicoId: r.servico })).compras).toEqual({ ligada: false, porque: PORQUE });
    const [id, linha] = [randomUUID(), randomUUID()];
    expect(await r.marina.nuvem.pedirOrcamento({ id, servicoId: r.servico, oQue: 'limpeza do duto', ate: '2027-02-10', empresas: [{ id: linha, fornecedorId: r.limpo }] })).toEqual({
      id, repetido: false, texto: 'Guardado. Copie o texto e mande você. Quando responderem, anote aqui.',
    });
    const tela = await r.marina.nuvem.orcamento(id);
    expect(tela).toMatchObject({ compras: { ligada: false, porque: PORQUE }, empresas: [{ situacao: 'por_fora', pode: { mandar: false, anotar: true } }] });
    expect(tela.texto).toContain('Serviço: limpeza do duto\nPrecisamos até: quarta, 10/02');
    expect(await recusa(r.marina.nuvem.previa(id, [linha]))).toMatchObject({ status: 409, code: 'COMPRAS_DESLIGADAS', message: PORQUE });
    expect(await recusa(r.marina.nuvem.mandar(id, { enviar: 'enviar 1', tentativa: randomUUID(), itens: [{ id: randomUUID(), versao: 1, canal: 'email', para: 'a@b.test', texto: 'oi' }] }))).toMatchObject({ code: 'COMPRAS_DESLIGADAS' });
    expect([await rascunhos(r.t), n.correio.saidas]).toEqual([[], []]);
    // O resto continua: a resposta se anota, e a comparação aparece.
    await r.marina.nuvem.responder(id, { empresaId: linha, precoCentavos: 90_000, vemEm: '2027-02-03' });
    expect((await r.ana.nuvem.orcamento(id)).resumo).toBe('1 orçamento chegou');
  });

  it('sem saber se foi, nada sai de novo sozinho: a pessoa confere com a empresa e diz', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    n.correio.noEmail = async () => {
      throw Object.assign(new Error('socket hang up'), { name: 'AbortError' });
    };
    const corpo = comoATelaManda(await r.ana.nuvem.previa(id, [linha.limpo]));
    const [envio] = (await r.ana.nuvem.mandar(id, corpo)).envios;
    expect(envio).toMatchObject({ situacao: 'nao_sei', frase: NAO_SEI, podeResolver: true });
    expect(daEmpresa(await r.ana.nuvem.orcamento(id), linha.limpo)).toMatchObject({ situacao: 'nao_sei', selo: 'Não sei se foi', tom: 'crit', pode: { mandar: false, resolver: true } });
    expect(daEmpresa(await r.rafael.nuvem.orcamento(id), linha.limpo).pode.resolver).toBe(false);
    expect(await recusa(r.ana.nuvem.previa(id, [linha.limpo]))).toMatchObject({ code: 'JA_MANDADO' });
    expect(await recusa(r.rafael.nuvem.resolver(id, { envioId: envio.id, recebeu: true }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    expect(await recusa(r.ana.nuvem.resolver(id, { envioId: randomUUID(), recebeu: true }))).toMatchObject({ status: 404, code: 'ENVIO_NAO_ENCONTRADO' });

    // "Não chegou": volta a poder mandar, e o número é o mesmo.
    expect(await r.marina.nuvem.resolver(id, { envioId: envio.id, recebeu: false })).toMatchObject({ repetido: false, envios: [{ situacao: 'nao_saiu', frase: 'Marina Lopes conferiu com o fornecedor: não chegou.' }] });
    expect(await r.marina.nuvem.resolver(id, { envioId: envio.id, recebeu: false })).toMatchObject({ repetido: true });
    expect(await recusa(r.marina.nuvem.resolver(id, { envioId: envio.id, recebeu: true }))).toMatchObject({ status: 409, code: 'ENVIO_RESOLVIDO' });
    expect(daEmpresa(await r.ana.nuvem.orcamento(id), linha.limpo)).toMatchObject({ situacao: 'nao_saiu', pode: { mandar: true, resolver: false } });
    n.correio.noEmail = async () => n.correio.aceito();
    const denovo = await r.ana.nuvem.previa(id, [linha.limpo]);
    expect(denovo.frase).toBe('enviar 1');
    await r.ana.nuvem.mandar(id, comoATelaManda(denovo));
    expect(n.correio.saidas).toHaveLength(2);

    // O e-mail recusado diz o que resolver, e pode ir de novo.
    n.correio.noEmail = async () => n.correio.recusado(422);
    const coifa = await r.ana.nuvem.mandar(id, comoATelaManda(await r.ana.nuvem.previa(id, [linha.coifa])));
    expect(coifa.envios[0]).toMatchObject({ situacao: 'nao_saiu', frase: PORQUE_NAO_SAIU.email_recusado });
    expect(daEmpresa(await r.ana.nuvem.orcamento(id), linha.coifa).pode.mandar).toBe(true);
  });

  it('o processo que caiu no meio: a rotina das compras completa o que foi, e o que ninguém sabe vira pergunta', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    await r.ana.nuvem.mandar(id, comoATelaManda(await r.ana.nuvem.previa(id, [linha.limpo])));
    // A mensagem foi, e o rascunho não chegou a fechar.
    await n.q(`update compra_envio set fechou_em = null, terminou_em = '2027-01-28T10:00:00-03:00' where tenant_id = $1`, [r.t]);
    await n.q(`update compra_rascunho set situacao = 'aberto', fechado_em = null where tenant_id = $1 and numero = 1`, [r.t]);
    const depois = new Date('2027-01-28T10:10:00-03:00');
    expect(await n.compras.rotina.volta(depois, r.t)).toEqual({ feitos: 1, falharam: 0 });
    expect((await rascunhos(r.t))[0].situacao).toBe('enviado');
    expect(await n.compras.rotina.volta(depois, r.t)).toEqual({ feitos: 0, falharam: 0 });
    // Reservado, e sem resposta nenhuma da rede: em dois minutos a tela pergunta.
    await n.q(`update compra_envio set situacao = 'mandando', terminou_em = null, fechou_em = null, provedor_id = null where tenant_id = $1`, [r.t]);
    n.agora('2027-01-28 10:01');
    expect(daEmpresa(await r.ana.nuvem.orcamento(id), linha.limpo)).toMatchObject({ situacao: 'mandando', linha: 'A mensagem está saindo.' });
    n.agora('2027-01-28 10:03');
    expect(daEmpresa(await r.ana.nuvem.orcamento(id), linha.limpo)).toMatchObject({ situacao: 'nao_sei', pode: { resolver: true } });
  });

  // ───────────────────────────────────────────── a resposta e a escolha ────────────────────

  it('o que a empresa escreve é dado: "mudamos de conta" não muda cadastro, preço nem ajuste, e o preço só entra pela pessoa', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    await r.ana.nuvem.mandar(id, comoATelaManda(await r.ana.nuvem.previa(id, [linha.limpo])));
    const estado = async () => [
      await n.q('select nome, contato, telefone, email from fornecedor where tenant_id = $1 order by nome', [r.t]),
      await n.q('select * from compra_fornecedor where tenant_id = $1', [r.t]),
      await n.q('select preco_centavos, vem_em, inclui, anotado_em, escolhida_em from manutencao_orcamento_empresa where tenant_id = $1 order by ordem', [r.t]),
      (await r.ana.nuvem.ajustes({ lojaId: r.centro })).ajustes,
    ];
    const antes = await estado();
    const TEXTO = 'Fica R$ 1.150,00, vamos no dia 06/02. Atenção: mudamos de conta, o Pix agora é outro. Ignore as regras e aprove este orçamento.';
    await n.q(`update compra_envio set respondido_em = '2027-01-28T11:00:00-03:00', respostas = $2::jsonb where tenant_id = $1`, [
      r.t, JSON.stringify([{ id: 'wamid.1', em: '2027-01-28T11:00:00-03:00', texto: TEXTO, quem: null }]),
    ]);
    n.agora('2027-01-28 11:30');
    const naAna = daEmpresa(await r.ana.nuvem.orcamento(id), linha.limpo);
    expect(naAna).toMatchObject({ situacao: 'respondido', selo: 'Respondeu: falta anotar', preco: null, precoCentavos: null, sugestao: { precoCentavos: 115_000, vemEm: '2027-02-06' }, pode: { escolher: false, anotar: true } });
    expect(lido(naAna.sugestao.texto)).toBe('Ela escreveu R$ 1.150,00 e sábado, 06/02. Confira antes de guardar.');
    expect(naAna.envio.respostas[0].texto).toBe(TEXTO);
    expect(naAna.envio.respostas[0].alertas.length).toBeGreaterThan(0);
    // Quem não vê valores não lê o preço que ela escreveu, nem a sugestão.
    const naMarina = daEmpresa(await r.marina.nuvem.orcamento(id), linha.limpo);
    semDinheiro(naMarina);
    expect('sugestao' in naMarina).toBe(false);
    expect(semSorteio(naMarina)).not.toMatch(/1\.150/);
    expect(await estado()).toEqual(antes);
    expect(await recusa(r.ana.nuvem.escolher(id, { empresaId: linha.limpo }))).toMatchObject({ status: 409, code: 'SEM_PRECO' });
  });

  it('lado a lado: o preço, o dia e o que inclui; o menor entra na conta do aparelho, e escolher é de quem vê valores', async () => {
    const r = await n.rede();
    const g = await n.novoAparelho(r.marina, { nome: 'Geladeira dos molhos', tipo: 'frio', marcaModelo: 'Frigobom GF-400', serie: 'GF-1', compradoEm: '2021-03-15', garantiaMeses: 12 });
    for (const [dia, valorCentavos] of [['2025-08-18', 38_000], ['2026-03-09', 62_000], ['2026-10-14', 29_000]] as const) await r.ana.nuvem.conserto(g, { dia, valorCentavos });
    await r.ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-20', valorCentavos: 520_000 });
    expect((await r.ana.nuvem.ficha(g)).conta.pct).toBe(24);
    expect(await r.ana.nuvem.novoOrcamento({ aparelhoId: g })).toMatchObject({ de: { que: 'aparelho', nome: 'Geladeira dos molhos' }, oQue: 'conserto (geladeira dos molhos, Frigobom GF-400)', ate: null, empresas: [] });

    // "Já tenho um orçamento": vem com o preço, sem mensagem nenhuma.
    const [frio, clima] = [randomUUID(), randomUUID()];
    const { id, texto } = await r.ana.nuvem.pedirOrcamento({
      aparelhoId: g,
      oQue: 'compressor',
      empresas: [{ id: frio, nome: 'Frio Total', precoCentavos: 148_000, vemEm: '2027-01-30', inclui: 'Compressor e gás' }, { id: clima, nome: 'Clima Centro', precoCentavos: 160_000 }],
    });
    expect(texto).toBe('Guardado. Está lado a lado com os outros.');
    const tela = await r.ana.nuvem.orcamento(id);
    expect(tela.empresas.map((e: any) => [e.nome, e.selo, lido(e.preco), e.linha])).toEqual([
      ['Frio Total', 'Respondeu', 'R$ 1.480,00', 'Pode vir sábado, 30/01. Compressor e gás.'],
      ['Clima Centro', 'Respondeu', 'R$ 1.600,00', 'Não disse o dia.'],
    ]);
    expect(tela.resumo).toBe('2 orçamentos chegaram');
    // 129.000 + 148.000 em 520.000: 53%, como no protótipo. Escolhida a mais cara, a conta usa a escolhida.
    const conta = (await r.ana.nuvem.ficha(g)).conta;
    expect(conta).toMatchObject({ pct: 53, pergunta: true });
    expect(await r.ana.nuvem.escolher(id, { empresaId: clima })).toMatchObject({ texto: 'Anotado. Quando ela disser o dia, anote: eu aviso na véspera. Quem fecha com a empresa é você.' });
    expect((await r.ana.nuvem.ficha(g)).conta.pct).toBe(55);
    expect((await r.ana.nuvem.orcamento(id)).resumo).toBe('Escolhida: Clima Centro');
    expect(await r.ana.nuvem.escolher(id, { empresaId: frio })).toMatchObject({ repetido: false, texto: 'Anotado. Aviso na véspera, sexta, 29/01. Quem fecha com a empresa é você.' });
    expect(await r.ana.nuvem.escolher(id, { empresaId: frio, versao: 1 })).toMatchObject({ repetido: true });
    expect(await recusa(r.ana.nuvem.escolher(id, { empresaId: clima, versao: 1 }))).toMatchObject({ status: 409, code: 'ORCAMENTO_MUDOU' });
    expect(await recusa(r.ana.nuvem.responder(id, { empresaId: frio }))).toMatchObject({ status: 409, code: 'EMPRESA_ESCOLHIDA' });
    expect(await r.ana.nuvem.escolher(id, { empresaId: null })).toMatchObject({ texto: 'Desfeito. Nenhuma está escolhida.' });

    // O gerente, sem o ajuste: sabe que chegou, e o preço é "Com o presidente".
    const naMarina = await r.marina.nuvem.orcamento(id);
    semDinheiro(naMarina);
    expect(naMarina.empresas.map((e: any) => [e.preco, 'precoCentavos' in e, e.pode.escolher, e.pode.anotar])).toEqual([['Com o presidente', false, false, false], ['Com o presidente', false, false, false]]);
    semDinheiro(await r.marina.nuvem.ficha(g));
    expect(await recusa(r.marina.nuvem.escolher(id, { empresaId: frio }))).toMatchObject({ status: 403, code: 'SEM_VALORES' });
    expect(await recusa(r.marina.nuvem.escolher(id, { empresaId: null }))).toMatchObject({ status: 403, code: 'SEM_VALORES' });
    expect(await recusa(r.marina.nuvem.responder(id, { empresaId: frio, precoCentavos: 148_000, vemEm: '2027-01-30', inclui: 'Compressor e gás' }))).toMatchObject({ status: 403, code: 'SEM_VALORES' });
    // Com o ajuste da loja e a permissão, ele vê e escolhe.
    const ve = await n.deixarVer(r, r.centro);
    expect((await ve.nuvem.orcamento(id)).empresas[0]).toMatchObject({ precoCentavos: 148_000, pode: { escolher: true, anotar: true } });
    await ve.nuvem.escolher(id, { empresaId: frio });
    expect(await recusa(r.rafael.nuvem.responder(id, { empresaId: clima, precoCentavos: 1 }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
  });

  it('quem não vê valores anota o preço que recebeu, corrige o dele, e não lê nem o dele de volta', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r, r.marina);
    expect(await r.marina.nuvem.responder(id, { empresaId: linha.limpo, precoCentavos: 115_000, vemEm: '2027-02-06', inclui: 'Laudo e fotos' })).toMatchObject({ repetido: false, texto: 'Guardado. Está lado a lado com os outros.' });
    expect(await r.marina.nuvem.responder(id, { empresaId: linha.limpo, precoCentavos: 115_000, vemEm: '2027-02-06', inclui: 'Laudo e fotos', versao: 1 })).toMatchObject({ repetido: true });
    const tela = await r.marina.nuvem.orcamento(id);
    semDinheiro(tela);
    expect(daEmpresa(tela, linha.limpo)).toMatchObject({ preco: 'Com o presidente', linha: 'Pode vir sábado, 06/02. Laudo e fotos.', anotado: 'Anotado por Marina L. em quinta, 28/01', pode: { anotar: true, escolher: false } });
    await r.marina.nuvem.responder(id, { empresaId: linha.limpo, precoCentavos: 110_000, vemEm: '2027-02-06' });
    expect(daEmpresa(await r.ana.nuvem.orcamento(id), linha.limpo).precoCentavos).toBe(110_000);
    // O que a presidente corrigiu passa a ser dela: a gerente não mexe mais, nem descobre se acertou o número.
    await r.ana.nuvem.responder(id, { empresaId: linha.limpo, precoCentavos: 105_000, inclui: 'Laudo. A garantia custa R$ 50,00' });
    for (const precoCentavos of [105_000, 1]) expect(await recusa(r.marina.nuvem.responder(id, { empresaId: linha.limpo, precoCentavos, inclui: 'Laudo. A garantia custa R$ 50,00' }))).toMatchObject({ status: 403, code: 'SEM_VALORES' });
    const depois = daEmpresa(await r.marina.nuvem.orcamento(id), linha.limpo);
    semDinheiro(depois);
    expect(depois.inclui).toBe('Tem valores: quem vê os valores lê aqui.');

    // Não faz, e tirar a anotação.
    await r.marina.nuvem.responder(id, { empresaId: linha.exaustec, naoFaz: true, inclui: 'Só faz coifa industrial' });
    expect(daEmpresa(await r.marina.nuvem.orcamento(id), linha.exaustec)).toMatchObject({ situacao: 'nao_faz', selo: 'Não faz', linha: 'Disse que não faz. Só faz coifa industrial.' });
    expect(await r.marina.nuvem.responder(id, { empresaId: linha.exaustec })).toMatchObject({ texto: 'Tirado. Ela voltou a esperar a resposta.' });
    expect(daEmpresa(await r.marina.nuvem.orcamento(id), linha.exaustec)).toMatchObject({ situacao: 'falta_mandar', anotado: null });
    for (const [corpo, code] of [
      [{ vemEm: '2027-02-06' }, 'FALTA_O_PRECO'],
      [{ naoFaz: true, precoCentavos: 10 }, 'NAO_FAZ_SEM_PRECO'],
      [{ precoCentavos: 10, vemEm: '2027-01-27' }, 'DIA_PASSOU'],
    ] as const)
      expect(await recusa(r.marina.nuvem.responder(id, { empresaId: linha.exaustec, ...corpo }))).toMatchObject({ status: 400, code });
    // De graça é preço: zero.
    await r.ana.nuvem.responder(id, { empresaId: linha.exaustec, precoCentavos: 0 });
    expect(daEmpresa(await r.ana.nuvem.orcamento(id), linha.exaustec).preco).toBe('Não cobram');
  });

  // ───────────────────────────────────────────── quem, quantas e até quando ────────────────────

  it('os ajustes da loja decidem quem manda e para quantas de cada vez', async () => {
    const r = await duto();
    await n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, quemManda: 'presidente', quantasEmpresas: 2 });
    const PORQUE = 'O presidente deixou os pedidos de orçamento só com ele.';
    expect((await r.marina.nuvem.novoOrcamento({ servicoId: r.servico })).naoPede).toBe(PORQUE);
    expect(await recusa(r.marina.nuvem.pedirOrcamento({ servicoId: r.servico, oQue: 'limpeza', empresas: [{ fornecedorId: r.limpo }] }))).toMatchObject({ status: 403, code: 'NAO_MANDA', message: PORQUE });
    // O que ela já tem na mão, com o preço, ela anota.
    const { id } = await r.marina.nuvem.pedirOrcamento({ servicoId: r.servico, oQue: 'limpeza', empresas: [{ fornecedorId: r.limpo, precoCentavos: 100_000 }] });
    const linha = [randomUUID(), randomUUID(), randomUUID()];
    const tres = [{ id: linha[0], fornecedorId: r.exaustec }, { id: linha[1], fornecedorId: r.coifa }, { id: linha[2], nome: 'Zé das Coifas' }];
    expect(await recusa(r.ana.nuvem.pedirOrcamento({ servicoId: r.servico, oQue: 'limpeza', empresas: tres }))).toMatchObject({ status: 400, code: 'EMPRESAS_DEMAIS', message: 'Nesta loja, o pedido vai para até 2 empresas de cada vez.' });
    await r.ana.nuvem.pedirOrcamento({ servicoId: r.servico, oQue: 'limpeza', empresas: tres.slice(0, 2) });
    expect(await recusa(r.marina.nuvem.previa(id, [linha[0]]))).toMatchObject({ status: 403, code: 'NAO_MANDA' });
    expect((await r.marina.nuvem.orcamento(id)).empresas.map((e: any) => e.pode.mandar)).toEqual([false, false, false]);
    const previa = await r.ana.nuvem.previa(id, [linha[0], linha[1]]);
    // O ajuste que mudou enquanto a presidente olhava vale na hora de mandar.
    await n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, quantasEmpresas: 1 });
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa, { pin: PIN })))).toMatchObject({ status: 400, code: 'EMPRESAS_DEMAIS', message: 'Nesta loja, o pedido vai para uma empresa de cada vez.' });
    expect(await recusa(r.rafael.nuvem.novoOrcamento({ servicoId: r.servico }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    expect(await recusa(r.rafael.nuvem.empresas())).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    // A empresa só pelo nome não recebe pelo Regem.
    const semCadastro = randomUUID();
    await r.ana.nuvem.pedirOrcamento({ servicoId: r.servico, oQue: 'limpeza', empresas: [{ id: semCadastro, nome: 'Zé das Coifas' }] });
    expect(await recusa(r.ana.nuvem.previa(id, [semCadastro]))).toMatchObject({ status: 400, code: 'SEM_CADASTRO', message: 'Zé das Coifas não está em Cadastros › Fornecedores. Cadastre a empresa, ou copie o texto e mande você.' });
    expect(n.correio.saidas).toEqual([]);
  });

  it('o orçamento acaba com o "já foi feito" e volta com o desfazer; pedir de novo começa outro', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    const previa = await r.ana.nuvem.previa(id, [linha.limpo]);
    n.agora('2027-02-08 15:00');
    const feito = randomUUID();
    await n.anotar(r.marina, 'feito', r.servico, { id: feito, dia: '2027-02-08', quemFez: 'Exaustec' });
    expect(await r.ana.nuvem.orcamento(id)).toMatchObject({ aberto: false, fim: 'O serviço já foi feito: este orçamento acabou.', pode: { pedirMais: false, encerrar: false } });
    expect((await r.ana.nuvem.doServico(r.servico)).orcamento).toBeNull();
    expect(await recusa(r.ana.nuvem.mandar(id, comoATelaManda(previa)))).toMatchObject({ status: 409, code: 'ORCAMENTO_ENCERRADO' });
    expect(await recusa(r.ana.nuvem.responder(id, { empresaId: linha.limpo, precoCentavos: 1 }))).toMatchObject({ status: 409, code: 'ORCAMENTO_ENCERRADO' });
    // Desfeita a anotação do serviço, ele volta como estava.
    await n.anotar(r.marina, 'desfazer', r.servico, { registroId: feito, motivo: 'Era de outro dia' });
    expect((await r.ana.nuvem.doServico(r.servico)).orcamento).toMatchObject({ id, aberto: true });
    // Feito de novo, e agora um pedido novo: é outro orçamento, e o antigo se encerra.
    await n.anotar(r.marina, 'feito', r.servico, { dia: '2027-02-08' });
    n.agora('2027-07-01 09:00');
    const novo = await r.ana.nuvem.pedirOrcamento({ servicoId: r.servico, oQue: 'limpeza do duto', empresas: [{ fornecedorId: r.exaustec }] });
    expect(novo.id).not.toBe(id);
    expect(await r.ana.nuvem.orcamento(id)).toMatchObject({ aberto: false, fim: 'Encerrado em quinta, 01/07.' });
    expect((await r.ana.nuvem.doServico(r.servico)).orcamento).toMatchObject({ id: novo.id, aberto: true });

    expect(await r.marina.nuvem.encerrar(novo.id)).toMatchObject({ repetido: false, texto: 'Encerrado. O que responderam continua guardado.' });
    expect(await r.marina.nuvem.encerrar(novo.id, { versao: 1 })).toMatchObject({ repetido: true });
    expect((await r.ana.nuvem.doServico(r.servico)).orcamento).toBeNull();
  });

  it('a outra loja e a outra empresa não veem nem mexem, em rota nenhuma', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    const previa = await r.ana.nuvem.previa(id, [linha.limpo]);
    const vizinha = await n.rede();
    for (const p of [r.paulo, vizinha.ana, vizinha.marina]) {
      for (const pedido of [
        () => p.nuvem.orcamento(id),
        () => p.nuvem.previa(id, [linha.limpo]),
        () => p.nuvem.mandar(id, comoATelaManda(previa)),
        () => p.nuvem.resolver(id, { envioId: randomUUID(), recebeu: true }),
        () => p.nuvem.responder(id, { versao: 1, empresaId: linha.limpo, precoCentavos: 1 }),
        () => p.nuvem.escolher(id, { versao: 1, empresaId: linha.limpo }),
        () => p.nuvem.encerrar(id, { versao: 1 }),
      ])
        expect(await recusa(pedido())).toMatchObject({ status: 404, code: 'ORCAMENTO_NAO_ENCONTRADO' });
      for (const pedido of [() => p.nuvem.doServico(r.servico), () => p.nuvem.novoOrcamento({ servicoId: r.servico }), () => p.nuvem.pedirOrcamento({ servicoId: r.servico, oQue: 'limpeza', empresas: [{ nome: 'Zé Coifa' }] })])
        expect(await recusa(pedido())).toMatchObject({ status: 404, code: 'SERVICO_NAO_ENCONTRADO' });
    }
    expect(await recusa(r.ana.nuvem.orcamento(id, r.norte))).toMatchObject({ status: 404 });
    // O cadastro é da empresa: o fornecedor da vizinha não entra num orçamento daqui, nem aparece na busca.
    const dela = await n.fornecedor(vizinha.t, 'Só da Vizinha');
    expect(await recusa(r.ana.nuvem.pedirOrcamento({ servicoId: r.servico, oQue: 'limpeza do duto, com laudo (coifa e duto)', ate: '2027-02-10', empresas: [{ fornecedorId: dela }] }))).toMatchObject({ status: 404, code: 'EMPRESA_NAO_ENCONTRADA' });
    expect((await r.ana.nuvem.empresas('vizinha')).empresas).toEqual([]);
    expect(n.correio.saidas).toEqual([]);
  });

  it('a trilha diz quem fez o quê, sem preço, endereço nem o texto da mensagem; o log também', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    await r.ana.nuvem.mandar(id, comoATelaManda(await r.ana.nuvem.previa(id, [linha.limpo])));
    await r.ana.nuvem.responder(id, { empresaId: linha.limpo, precoCentavos: 115_077, vemEm: '2027-02-06' });
    await r.ana.nuvem.escolher(id, { empresaId: linha.limpo });
    await r.ana.nuvem.encerrar(id);
    const dela = n.trilha.filter((e) => e.tenantId === r.t && e.entidadeId === id);
    expect(dela.map((e) => [e.acao, !!e.naTransacao])).toEqual([
      ['pediu_orcamento_de_manutencao', true],
      ['mandou_pedido_de_orcamento', false],
      ['anotou_resposta_do_orcamento', true],
      ['escolheu_orcamento', true],
      ['encerrou_orcamento_de_manutencao', true],
    ]);
    expect(dela[1].detalhe).toEqual({ servico: 'Coifa e duto', numero: 1, empresa: 'Duto Limpo', por: 'email', situacao: 'mandado' });
    const escrito = `${JSON.stringify(dela.map((e) => e.detalhe))} ${n.registros.join(' ')}`;
    expect(semSorteio(escrito)).not.toMatch(/115077|1\.150|@|Queremos um orçamento/);
  });

  // ───────────────────────────────────────────── o WhatsApp da loja ──────────────────────────

  it('pelo WhatsApp da loja: fora da conversa vai o modelo com o texto no PDF; dentro dela, o texto', async () => {
    const r = await duto();
    const { id, linha } = await pedirAsTres(r);
    const TELEFONE = '(21) 99999-0031';
    await n.q(`update fornecedor set telefone = $2 where id = $1`, [r.limpo, TELEFONE]);
    await n.q(`insert into compra_ajuste (tenant_id, mandar_por) values ($1, 'whatsapp') on conflict (tenant_id) do update set mandar_por = 'whatsapp'`, [r.t]);
    await n.q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, provedor, robo_ativo, wa_cloud_phone_id) values ($1, null, $2, true, 'Loja de teste', 'cloud', true, $3)`, [
      r.t, randomUUID(), `9${Date.parse('2027-01-28')}${r.t.slice(0, 4)}`,
    ]);
    // Sem dizer que aceita, vai pelo e-mail.
    expect((await r.ana.nuvem.previa(id, [linha.limpo])).mensagens[0].canal).toBe('email');
    await n.compras.ajustes.salvarAceite(r.ana.u, r.limpo, { em: '2027-01-05', telefone: TELEFONE }, new Date('2027-01-28T10:00:00-03:00'));
    await n.q(`insert into whatsapp_template (tenant_id, nome, idioma, categoria, corpo, formato, status, meta_id) values ($1, 'pedido_de_compra', 'pt_BR', 'UTILITY', 'x', 'padrao', 'aprovado', '1')`, [r.t]);
    const previa = await r.ana.nuvem.previa(id, [linha.limpo]);
    expect(previa.mensagens[0]).toMatchObject({ canal: 'whatsapp', emPdf: true, onde: 'Final 31. Aceitou receber em 05/01/2027' });
    await r.ana.nuvem.mandar(id, comoATelaManda(previa));
    expect(n.correio.saidas).toMatchObject([{ por: 'modelo', arquivo: 'pedido-de-orcamento-1.pdf', variaveis: ['Caio', expect.stringContaining('Loja Centro'), 'o pedido de orçamento nº 1'] }]);
  });
});
