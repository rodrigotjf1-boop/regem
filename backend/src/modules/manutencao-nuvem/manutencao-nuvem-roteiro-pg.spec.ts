// O QUE O SERVIDOR RESPONDE NAS TELAS DA NUVEM (os consertos e a conta, os orçamentos e "Queimou com a luz"), para o roteiro de tela
// (`frontend/roteiros/manutencao-nuvem.mjs`): as duas lojas do protótipo (`mockups/regem-manutencao-preventiva.html`), no dia dele, e cada chamada
// guardada em `manutencao-nuvem-respostas.json`. As da agenda e dos aparelhos vão junto ("da agenda · …"), com os mesmos ids: a tela junta as
// duas partes. Em toda rodada esta spec confere que os campos guardados continuam os de agora (V47, ERR-1919), e o
// `npm run check:manutencao-nuvem` compara o arquivo com as formas da tela. Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL.
import { randomUUID } from 'node:crypto';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { comoATelaManda } from '../compras-prontas/envio/envio.bancada.teste-spec';
import { PedidoManutencaoService } from '../pedido-manutencao/pedido-manutencao.service';
import { DO_DESENHO, PROTOCOLO } from './luz/caso.teste-spec';
import { abrirANuvem, ms, type NuvemDeTeste, PIN, recusa } from './manutencao-nuvem.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
jest.setTimeout(300_000);

const HOJE = '2027-01-28'; // quinta, o dia do protótipo
const NAO_LIGA = 'Não liga mais, e o visor ficou apagado';

descrever('as respostas que o roteiro de tela da manutenção na nuvem usa (Postgres)', () => {
  let n: NuvemDeTeste;
  const guardar = URL_PG ? respostasDoRoteiro('manutencao-nuvem-respostas.json') : () => undefined;

  beforeAll(async () => {
    n = await abrirANuvem(URL_PG!);
  });
  beforeEach(() => {
    process.env.COMPRAS_PRONTAS = '1';
  });
  afterAll(() => n?.fechar());

  it('a loja que começa, e a que não tem o envio pelo Regem ligado', async () => {
    const { t, centro, ana, marina, rafael } = await n.rede();
    n.agora(`${HOJE} 10:40`);
    guardar('pede · nada', await ana.nuvem.pede());
    guardar('consertos · nada', await ana.nuvem.lista());
    guardar('luz · nada', await marina.nuvem.luz());
    guardar('ajustes · primeira vez', await ana.nuvem.ajustes({ lojaId: centro }));
    guardar('recusa · sem acesso aos ajustes', await recusa(marina.nuvem.ajustes({})));

    const forno = await n.novoAparelho(marina, { nome: 'Forno', tipo: 'fogao' });
    guardar('conserto · nada ainda', await marina.nuvem.ficha(forno));
    guardar('conserto · nada ainda, da equipe', await rafael.nuvem.ficha(forno));
    guardar('da agenda · aparelho · forno', await marina.aparelho(forno));
    guardar('caso novo · sem queda nenhuma', await marina.nuvem.casoNovo(forno));

    process.env.COMPRAS_PRONTAS = '0';
    await n.fornecedor(t, 'Frio Total', { contato: 'Sandra' });
    guardar('orcamento novo · sem o envio', await marina.nuvem.novoOrcamento({ aparelhoId: forno }));
    const { id } = await marina.nuvem.pedirOrcamento({ aparelhoId: forno, oQue: 'conserto do forno', empresas: [{ nome: 'Zé dos Fornos' }] });
    guardar('orcamento · sem o envio', await marina.nuvem.orcamento(id));
  });

  it('as duas lojas: a luz, os consertos, os orçamentos, a conta, os ajustes, cada gravação e cada recusa', async () => {
    const r = await n.rede();
    const { t, centro, norte, ana, marina, rafael, paulo } = r;
    n.correio.noEmail = async () => n.correio.aceito();
    const daMidia = () => n.enderecoDaFoto(t);

    // ── o cadastro das duas lojas ──
    n.agora('2026-05-21 09:00');
    const coifa = await n.novoAparelho(marina, { nome: 'Coifa e duto', tipo: 'coifa', marcaModelo: 'Feita sob medida', compradoEm: '2019-05-10', garantiaMeses: 12 });
    const molhos = await n.novoAparelho(marina, { nome: 'Geladeira dos molhos', tipo: 'frio', marcaModelo: 'Frigobom GF-400', serie: 'GF4-00871', compradoEm: '2021-03-15', garantiaMeses: 12 });
    const batata = await n.novoAparelho(marina, { nome: 'Freezer da batata', tipo: 'gelo', marcaModelo: 'Frigobom FH-520', compradoEm: '2023-06-02', garantiaMeses: 12 });
    await n.novoAparelho(marina, { nome: 'Geladeira das carnes', tipo: 'frio', marcaModelo: 'Nevasul RS-600', compradoEm: '2026-02-20', garantiaMeses: 12 });
    const gn = await n.novoAparelho(paulo, { nome: 'Geladeira da cozinha', tipo: 'frio', marcaModelo: 'Nevasul RS-600', compradoEm: '2025-03-03', garantiaMeses: 12 });
    const duto = await n.novoServico(marina, { chave: 'duto', aparelhoId: coifa, empresa: true, empresaNome: 'Duto Limpo', folga: 20, origem: 'referencia', prazoN: 6, prazoUnidade: 'mes' });
    const gordura = await n.novoServico(marina, { chave: 'gordura', empresa: true, empresaNome: 'Esgoto Fácil', folga: 10, origem: 'loja', prazoN: 90, prazoUnidade: 'dia', ultimaEm: '2026-05-20' });
    n.agora('2026-08-10 16:20');
    await n.anotar(marina, 'feito', duto, { dia: '2026-08-10', valorCentavos: 105_000, fotoRef: daMidia() });
    n.agora('2026-10-24 10:15');
    await n.anotar(marina, 'feito', gordura, { dia: '2026-10-24', valorCentavos: 45_000 });
    const [limpo, exaustec, coifaECia, frio] = [
      await n.fornecedor(t, 'Duto Limpo', { contato: 'Caio' }),
      await n.fornecedor(t, 'Exaustec'),
      await n.fornecedor(t, 'Coifa & Cia', { vendeu: true }),
      await n.fornecedor(t, 'Frio Total', { contato: 'Sandra' }),
    ];
    await n.prontaParaMandar(ana);
    await n.prontaParaMandar(marina, { pin: false });

    // ── os consertos da geladeira dos molhos: dois anotados pela ficha, e um que veio de um pedido ──
    n.agora('2026-10-14 15:30');
    await ana.nuvem.conserto(molhos, { dia: '2025-08-18', valorCentavos: 38_000, peca: 'Carga de gás' });
    await ana.nuvem.conserto(molhos, { dia: '2026-03-09', valorCentavos: 62_000, peca: 'Ventilador' });
    const daBorracha = await n.pedidoDeConserto(t, centro, molhos, { titulo: 'A porta não fecha', em: '2026-10-14T15:20:00-03:00' });
    n.agora('2026-10-20 09:00');
    guardar('conserto · com um sem preço', await ana.nuvem.ficha(molhos));
    guardar('pede · falta o preço', await ana.nuvem.pede());
    await ana.nuvem.conserto(molhos, { dia: '2026-10-14', valorCentavos: 29_000, peca: 'Borracha da porta', pedidoId: daBorracha });
    n.agora('2027-01-20 11:00');
    await ana.nuvem.precoDeUmNovo(molhos, { dia: '2027-01-20', valorCentavos: 520_000 });
    await n.mudarOsAjustes(ana, { lojaId: centro, lembrar: true });
    for (const lojaId of [centro, norte]) await n.mudarOsDaNuvem(ana, { lojaId, perguntaQueda: true });

    // ── 26/01: a luz caiu às 21:32. A pergunta, na manhã seguinte ──
    await n.ligar(marina.naCozinha);
    await n.servidorDa(t, centro);
    n.agora('2027-01-26 17:00');
    await rafael.naCozinha.anotar({ equipamentoId: batata, valor: '-18,4' });
    n.agora('2027-01-26 23:10');
    await rafael.naCozinha.anotar({ equipamentoId: batata, valor: '-6,1' });
    const queda = await n.quedaDoServidor(t, centro, ms('2027-01-26 21:32'), ms('2027-01-26 21:51'));
    await n.quedaDoServidor(t, norte, ms('2027-01-26 20:05'), ms('2027-01-26 20:40'));
    for (const [nome, kg, porKg] of DO_DESENHO.COMIDA) await n.perda(t, centro, { dia: '2027-01-27', nome, kg, custo: porKg / 100, foto: daMidia() });
    n.agora('2027-01-27 09:10');
    guardar('luz · com a pergunta, da equipe', await rafael.nuvem.luz());
    guardar('luz · com a pergunta', await ana.nuvem.luz());
    guardar('pede · com a pergunta, da equipe', await rafael.nuvem.pede());
    guardar('pede · com a pergunta', await ana.nuvem.pede());
    guardar('caso novo · freezer da batata', await rafael.nuvem.casoNovo(batata));
    guardar('da agenda · agenda · na manhã da queda, da equipe', await rafael.agenda());
    guardar('da agenda · aparelhos · na manhã da queda, da equipe', await rafael.aparelhos());
    guardar('da agenda · aparelho · batata, na manhã da queda, da equipe', await rafael.aparelho(batata));
    guardar('conserto · batata, na manhã da queda, da equipe', await rafael.nuvem.ficha(batata));

    const aberto = await rafael.nuvem.abrirCaso({ aparelhoId: batata, quedaId: queda, oQueHouve: NAO_LIGA, guardaComida: true });
    guardar('gravado · caso aberto', aberto);
    const caso = aberto.id;
    guardar('gravado · parou', await rafael.parada(batata, { versao: await n.versaoDoAparelho(rafael, batata), tipo: 'parou', dia: '2027-01-27', nota: NAO_LIGA }));
    guardar('recusa · a queda foi respondida', await recusa(marina.nuvem.responderDaQueda(queda, { versao: 1, resposta: 'nada_parou' })));
    const [{ id: doNorte, versao }] = (await paulo.nuvem.luz()).perguntas;
    guardar('gravado · nada parou', await paulo.nuvem.responderDaQueda(doNorte, { versao, resposta: 'nada_parou' }));
    guardar('luz · falta pedir, da equipe', await rafael.nuvem.luz());
    guardar('luz · falta pedir', await ana.nuvem.luz());
    guardar('caso · falta pedir, da equipe', await rafael.nuvem.caso(caso));
    guardar('caso · falta pedir', await ana.nuvem.caso(caso));
    guardar('caso novo · já tem caso', await rafael.nuvem.casoNovo(batata));
    guardar('recusa · já há caso aberto', await recusa(marina.nuvem.abrirCaso({ aparelhoId: batata, quedaId: queda, oQueHouve: 'De novo', guardaComida: true })));

    n.agora('2027-01-27 09:55');
    guardar('gravado · pedido feito', await rafael.nuvem.passo(caso, { tipo: 'pedido', dia: '2027-01-27', hora: '09:50' }));
    guardar('caso · pedido feito, da equipe', await rafael.nuvem.caso(caso));
    const versaoAntiga = (await rafael.nuvem.caso(caso)).versao;
    guardar('gravado · protocolo', await rafael.nuvem.passo(caso, { tipo: 'protocolo', dia: '2027-01-27', numero: PROTOCOLO }));
    guardar('recusa · o caso mudou', await recusa(marina.nuvem.passo(caso, { versao: versaoAntiga, tipo: 'vistoria', dia: '2027-01-27', como: 'com_papel' })));
    guardar('recusa · passo que não cabe', await recusa(rafael.nuvem.passo(caso, { tipo: 'pedido', dia: '2027-01-27' })));
    for (const como of ['visor', 'etiqueta', 'comida']) guardar('gravado · foto', await rafael.nuvem.passo(caso, { tipo: 'foto', dia: '2027-01-27', como, fotoRef: daMidia() }));

    // ── os orçamentos: o conserto da geladeira e a limpeza do duto, com três empresas ──
    n.agora('2027-01-27 14:00');
    const { id: doMolhos } = await ana.nuvem.pedirOrcamento({
      aparelhoId: molhos, oQue: 'troca do compressor', empresas: [{ fornecedorId: frio, precoCentavos: 148_000, inclui: 'Compressor e gás' }],
    });
    guardar('orcamento novo · duto', await ana.nuvem.novoOrcamento({ servicoId: duto }));
    guardar('orcamento do servico · nenhum', await ana.nuvem.doServico(duto));
    guardar('empresas · tudo', await ana.nuvem.empresas());
    guardar('empresas · exa', await ana.nuvem.empresas('exa'));
    guardar('empresas · nada', await ana.nuvem.empresas('piscina'));
    const linha = { limpo: randomUUID(), exaustec: randomUUID(), coifa: randomUUID() };
    const pedido = await ana.nuvem.pedirOrcamento({
      servicoId: duto,
      oQue: 'limpeza do duto, com laudo (coifa e duto)',
      ate: '2027-02-10',
      empresas: [{ id: linha.limpo, fornecedorId: limpo }, { id: linha.exaustec, fornecedorId: exaustec }, { id: linha.coifa, fornecedorId: coifaECia }],
    });
    const doDuto = pedido.id;
    guardar('gravado · orçamento guardado', pedido);
    guardar('orcamento · duto, falta mandar', await ana.nuvem.orcamento(doDuto));
    guardar('orcamento · duto, falta mandar, da gerente', await marina.nuvem.orcamento(doDuto));
    guardar('orcamento do servico · duto, falta mandar', await ana.nuvem.doServico(duto));
    guardar('pin · criado', await ana.nuvem.pedir('pinDoOrcamento', {}));
    guardar('pin · sem', await marina.nuvem.pedir('pinDoOrcamento', {}));
    guardar('previa · uma, conhecida', await ana.nuvem.previa(doDuto, [linha.limpo]));
    const previa = await ana.nuvem.previa(doDuto, [linha.limpo, linha.exaustec, linha.coifa]);
    guardar('previa · as três, com o PIN', previa);
    guardar('recusa · falta o PIN', await recusa(ana.nuvem.mandar(doDuto, comoATelaManda(previa))));
    guardar('recusa · PIN errado', await recusa(ana.nuvem.mandar(doDuto, comoATelaManda(previa, { pin: '111222' }))));
    guardar('mandado · as três', await ana.nuvem.mandar(doDuto, comoATelaManda(previa, { pin: PIN })));
    guardar('orcamento · duto, mandado', await ana.nuvem.orcamento(doDuto));
    guardar('recusa · já mandado', await recusa(ana.nuvem.mandar(doDuto, comoATelaManda(previa, { pin: PIN }))));
    // A resposta que chegou pelo número da compra: o texto dela é dado, e o preço entra pela pessoa.
    await n.q(
      `update compra_envio set respondido_em = '2027-01-27T16:20:00-03:00', respostas = $2::jsonb where tenant_id = $1 and rascunho_id = (select rascunho_id from manutencao_orcamento_empresa where id = $3)`,
      [t, JSON.stringify([{ id: 'wamid.1', em: '2027-01-27T16:20:00-03:00', texto: 'Oi, Ana. Fica R$ 980,00, com laudo e fotos. Posso ir dia 09/02.', quem: null }]), linha.exaustec],
    );
    n.agora('2027-01-27 17:00');
    guardar('orcamento · duto, uma respondeu', await ana.nuvem.orcamento(doDuto));
    guardar('orcamento · duto, uma respondeu, da gerente', await marina.nuvem.orcamento(doDuto));
    guardar('gravado · resposta anotada', await ana.nuvem.responder(doDuto, { empresaId: linha.exaustec, precoCentavos: 98_000, vemEm: '2027-02-09', inclui: 'Duto, filtros e laudo com foto' }));
    await ana.nuvem.responder(doDuto, { empresaId: linha.limpo, precoCentavos: 115_000, vemEm: '2027-02-06', inclui: 'Duto, exaustor e laudo' });

    // ── 28/01, às 10:40: o que cada pessoa lê ──
    n.agora(`${HOJE} 10:40`);
    for (const [quem, p] of [['', ana], [', da gerente', marina], [', da equipe', rafael]] as const) {
      guardar(`pede · hoje${quem}`, await p.nuvem.pede());
      guardar(`consertos · hoje${quem}`, await p.nuvem.lista());
      guardar(`luz · hoje${quem}`, await p.nuvem.luz());
      guardar(`caso · vistoria hoje${quem}`, await p.nuvem.caso(caso));
      guardar(`conserto · molhos${quem}`, await p.nuvem.ficha(molhos));
      guardar(`conserto · batata${quem}`, await p.nuvem.ficha(batata));
      guardar(`orcamento do servico · duto${quem}`, await p.nuvem.doServico(duto));
      guardar(`orcamento do servico · gordura${quem}`, await p.nuvem.doServico(gordura));
      guardar(`orcamento · duto${quem}`, await p.nuvem.orcamento(doDuto));
      guardar(`orcamento · molhos${quem}`, await p.nuvem.orcamento(doMolhos));
      guardar(`da agenda · agenda · hoje${quem}`, await p.agenda());
      guardar(`da agenda · aparelhos · hoje${quem}`, await p.aparelhos());
      guardar(`da agenda · aparelho · molhos${quem}`, await p.aparelho(molhos));
      guardar(`da agenda · aparelho · batata${quem}`, await p.aparelho(batata));
      guardar(`da agenda · servico · duto${quem}`, await p.servico(duto));
      guardar(`da agenda · servico · gordura${quem}`, await p.servico(gordura));
    }
    guardar('da agenda · aparelho · geladeira da Loja Norte', await ana.aparelho(gn));
    guardar('conserto · geladeira da Loja Norte', await ana.nuvem.ficha(gn));
    guardar('da agenda · ajustes · Loja Centro', await ana.ajustes({ lojaId: centro }));
    guardar('da agenda · ajustes · Loja Norte', await ana.ajustes({ lojaId: norte }));
    guardar('ajustes · Loja Centro', await ana.nuvem.ajustes({ lojaId: centro }));
    guardar('ajustes · Loja Norte', await ana.nuvem.ajustes({ lojaId: norte }));
    guardar('orcamento novo · gordura', await ana.nuvem.novoOrcamento({ servicoId: gordura }));
    guardar('orcamento novo · duto, com um aberto', await ana.nuvem.novoOrcamento({ servicoId: duto }));
    guardar('orcamento novo · molhos', await ana.nuvem.novoOrcamento({ aparelhoId: molhos }));

    // ── escolher uma empresa, e desfazer ──
    const velha = (await ana.nuvem.orcamento(doDuto)).versao;
    guardar('gravado · empresa escolhida', await ana.nuvem.escolher(doDuto, { empresaId: linha.exaustec }));
    guardar('recusa · o orçamento mudou', await recusa(ana.nuvem.escolher(doDuto, { versao: velha, empresaId: linha.limpo })));
    guardar('orcamento · duto, escolhido', await ana.nuvem.orcamento(doDuto));
    guardar('orcamento do servico · duto, escolhido', await ana.nuvem.doServico(duto));
    guardar('gravado · escolha desfeita', await ana.nuvem.escolher(doDuto, { empresaId: null }));
    guardar('gravado · orçamento encerrado', await ana.nuvem.encerrar(doMolhos));
    guardar('orcamento · molhos, encerrado', await ana.nuvem.orcamento(doMolhos));
    await ana.nuvem.pedirOrcamento({ aparelhoId: molhos, oQue: 'troca do compressor', empresas: [{ fornecedorId: frio, precoCentavos: 148_000, inclui: 'Compressor e gás' }] });

    // ── o pedido da caixa de gordura, com a rede que não respondeu ──
    const daGordura = { id: randomUUID(), empresa: randomUUID() };
    await ana.nuvem.pedirOrcamento({ id: daGordura.id, servicoId: gordura, oQue: 'limpeza da caixa de gordura', empresas: [{ id: daGordura.empresa, fornecedorId: limpo }] });
    n.correio.noEmail = async () => {
      throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    };
    guardar('mandado · não sei', await ana.nuvem.mandar(daGordura.id, comoATelaManda(await ana.nuvem.previa(daGordura.id, [daGordura.empresa]))));
    n.correio.noEmail = async () => n.correio.aceito();
    const emDuvida = await ana.nuvem.orcamento(daGordura.id);
    guardar('orcamento · gordura, não sei se foi', emDuvida);
    guardar('mandado · ela recebeu', await ana.nuvem.resolver(daGordura.id, { envioId: emDuvida.empresas[0].envio.id, recebeu: true }));
    guardar('orcamento · gordura, ela recebeu', await ana.nuvem.orcamento(daGordura.id));

    // ── a conta: a decisão, o preço de um novo, mais um conserto e o desfazer ──
    const pct = (await ana.nuvem.ficha(molhos)).conta.pct;
    guardar('gravado · vou consertar', await ana.nuvem.decidir(molhos, { decisao: 'consertar', pct }));
    guardar('conserto · molhos, vai consertar', await ana.nuvem.ficha(molhos));
    guardar('gravado · preço de um novo', await ana.nuvem.precoDeUmNovo(molhos, { dia: HOJE, valorCentavos: 540_000 }));
    const semVersao = (await ana.nuvem.ficha(molhos)).versao;
    const doTermostato = await rafael.nuvem.conserto(molhos, { dia: HOJE, peca: 'Termostato' });
    guardar('gravado · conserto anotado', doTermostato);
    guardar('conserto · molhos, com o termostato', await ana.nuvem.ficha(molhos));
    guardar('conserto · molhos, com o termostato, da equipe', await rafael.nuvem.ficha(molhos));
    guardar('recusa · a ficha mudou', await recusa(ana.nuvem.conserto(molhos, { versao: semVersao, dia: HOJE })));
    guardar('gravado · anotação desfeita', await rafael.nuvem.desfazer(molhos, { anotacaoId: doTermostato.id }));

    // ── o pedido de conserto, e o caso que segue: vieram, e a resposta ──
    const pedidos = new PedidoManutencaoService(n.db, { emit: () => true } as any, { registrar: async () => undefined } as any);
    const { conserto } = await ana.nuvem.caso(caso);
    guardar('da agenda · pedido · aberto', await pedidos.criar(t, ana.u.colaboradorId!, conserto.pedido, centro));
    guardar('gravado · conserto antes da vistoria', await rafael.nuvem.passo(caso, { tipo: 'conserto_antes', dia: HOJE }));
    guardar('caso · com o conserto aberto', await ana.nuvem.caso(caso));
    guardar('gravado · vieram', await rafael.nuvem.passo(caso, { tipo: 'vistoria', dia: HOJE, como: 'com_papel', fotoRef: daMidia() }));
    guardar('caso · esperando a resposta', await ana.nuvem.caso(caso));
    guardar('caso · esperando a resposta, da equipe', await rafael.nuvem.caso(caso));
    guardar('gravado · dados do caso', await ana.nuvem.mudarCaso(caso, { instalacao: '4001234567' }));
    const perdidas = (await ana.nuvem.caso(caso)).comida.linhas.map((x: { id: string }) => x.id);
    guardar('gravado · comida escolhida', await ana.nuvem.mudarCaso(caso, { comida: perdidas }));
    guardar('caso · com a comida', await ana.nuvem.caso(caso));
    guardar('caso · com a comida, da equipe', await rafael.nuvem.caso(caso));
    n.agora('2027-02-12 11:00');
    guardar('caso · sem resposta no prazo', await ana.nuvem.caso(caso));
    guardar('gravado · disseram não', await ana.nuvem.passo(caso, { tipo: 'resposta', dia: '2027-02-12', como: 'nao', nota: 'Disseram que a rede não teve problema' }));
    guardar('caso · disseram não', await ana.nuvem.caso(caso));
    guardar('luz · disseram não', await ana.nuvem.luz());
    const [ultimo] = (await ana.nuvem.caso(caso)).historia;
    guardar('gravado · passo desfeito', await ana.nuvem.desfazerPasso(caso, { passoId: ultimo.id }));
    guardar('gravado · disseram sim', await ana.nuvem.passo(caso, { tipo: 'resposta', dia: '2027-02-12', como: 'sim' }));
    guardar('caso · disseram sim', await ana.nuvem.caso(caso));
    guardar('gravado · pago', await ana.nuvem.passo(caso, { tipo: 'pago', dia: '2027-02-12', como: 'pagaram', valorCentavos: 438_000 }));
    guardar('caso · acabou', await ana.nuvem.caso(caso));
    guardar('caso · acabou, da equipe', await rafael.nuvem.caso(caso));
    guardar('luz · acabou', await ana.nuvem.luz());

    // ── os ajustes salvos, e a tela que ficou para trás ──
    const { versao: dosAjustes } = (await ana.nuvem.ajustes({ lojaId: centro })).ajustes;
    guardar('ajustes · salvos', await ana.nuvem.mudarAjustes({ lojaId: centro, versao: dosAjustes, limitePct: 60, quemManda: 'presidente', perguntaQueda: true }));
    guardar('recusa · os ajustes mudaram', await recusa(ana.nuvem.mudarAjustes({ lojaId: centro, versao: dosAjustes, limitePct: 40 })));
  });
});
