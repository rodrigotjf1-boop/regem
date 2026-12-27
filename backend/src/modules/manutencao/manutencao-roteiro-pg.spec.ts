// O QUE O SERVIDOR RESPONDE NAS TELAS DA MANUTENÇÃO, para o roteiro de tela (`frontend/roteiros/manutencao.mjs`): as duas lojas do protótipo
// (`mockups/regem-manutencao-preventiva.html`), no dia dele, e cada chamada guardada em `manutencao-respostas.json`. Em toda rodada esta spec
// confere que os campos guardados continuam os de agora (V47, ERR-1919), e o `npm run check:manutencao` compara o arquivo com as formas da
// tela. Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL.
import { randomUUID } from 'node:crypto';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { PedidoManutencaoService } from '../pedido-manutencao/pedido-manutencao.service';
import { ManutencaoEtiquetaService } from './manutencao-etiqueta.service';
import { abrirAManutencao, type ManutencaoDeTeste, type PessoaDaManutencao, recusa, regra } from './manutencao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('manutencao-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const HOJE = '2027-01-28'; // quinta, o dia do protótipo
const FOTO = { buffer: Buffer.from('uma foto de etiqueta'), mimetype: 'image/jpeg', originalname: 'etiqueta.jpg', size: 20 };
const LIDA = { resultados: [{ titulo: 'Etiqueta de uma geladeira', transcricao: 'MARCA: NEVASUL\nMODELO: RS-600\nNº DE SÉRIE: RS6-20417' }] };

descrever('as respostas que o roteiro de tela da manutenção usa (Postgres)', () => {
  let m: ManutencaoDeTeste;
  const guardar = URL_PG ? respostasDoRoteiro('manutencao-respostas.json') : () => undefined;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como a nuvem
    m = await abrirAManutencao(URL_PG!);
    await m.comOsPapeis();
  });
  afterAll(() => m?.fechar());

  it('a loja que começa: nada cadastrado, a foto da etiqueta e o primeiro aparelho', async () => {
    const { centro, ana, marina, rafael } = await m.rede();
    m.agora(`${HOJE} 10:40`);
    guardar('agenda · primeira vez', await marina.agenda());
    guardar('agenda · primeira vez, da equipe', await rafael.agenda());
    guardar('aparelhos · primeira vez', await marina.aparelhos());
    guardar('aparelhos · primeira vez, da equipe', await rafael.aparelhos());
    guardar('turno · nada', await rafael.turno());
    guardar('ajustes · primeira vez', await ana.ajustes({ lojaId: centro }));
    guardar('procurar · nada ainda', await ana.procurar({ lojaId: centro }));
    guardar('recusa · sem aparelho', await recusa(ana.mudarAjustes({ lojaId: centro, versao: '0', lembrar: true })));

    const graph: any = { ligacaoParaFoto: async () => ({ id: 'ligação de teste' }), analisar: async (...a: any[]) => a[4](LIDA) };
    const agentes: any = { parado: async () => false, emNome: async (_agente: string, _onde: unknown, f: () => unknown) => f() };
    const lida = await m.portasDe(marina.u, new ManutencaoEtiquetaService(m.db, m.midia, graph, agentes)).fotoDaEtiqueta(FOTO);
    guardar('etiqueta · lida', lida);
    guardar('etiqueta · sem leitura', await marina.fotoDaEtiqueta(FOTO));
    const id = randomUUID();
    const { marcaModelo, serie, etiquetaRef } = lida;
    guardar('gravado · o primeiro aparelho', await marina.cadastrar({ id, nome: 'Geladeira da cozinha', tipo: 'frio', marcaModelo, serie, etiquetaRef }));
    guardar('aparelho · o primeiro', await marina.aparelho(id));
    guardar('aparelhos · só o primeiro', await marina.aparelhos());
    guardar('agenda · só o aparelho', await marina.agenda());
    guardar('opcoes · só o aparelho', await marina.opcoes());
  });

  it('as duas lojas: a agenda, os aparelhos, as gavetas, os ajustes, Tarefas, cada gravação e cada recusa', async () => {
    const { t, centro, norte, ana, marina, rafael, paulo } = await m.rede();
    m.cidades.lugares.set(centro, { uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' });
    m.cidades.lugares.set(norte, { uf: 'SP', codigoMunicipio: 3509502, municipio: 'Campinas' });
    m.cidades.regras = [regra({ tipo: 'pmoc', abrangencia: 'estado', uf: 'RJ', norma: 'Lei estadual 4.192/2003, art. 1º', normaUrl: 'https://leis.exemplo/4192-2003' })];

    const ap: Record<string, string> = {};
    const aparelho = async (p: PessoaDaManutencao, chave: string, nome: string, tipo: string, ficha: any = {}) => {
      ap[chave] = await m.novoAparelho(p, { nome, tipo, ...ficha });
    };
    const servico: Record<string, string> = {};
    const manutencao = async (p: PessoaDaManutencao, chave: string, corpo: any) => {
      servico[chave] = await m.novoServico(p, corpo);
    };
    const mensal = { origem: 'manual', prazoN: 1, prazoUnidade: 'mes' };

    // ── 2026: a caixa de gordura que entope antes da hora, o duto com o recibo e a geladeira que parou e voltou ──
    m.agora('2026-05-21 09:00');
    await aparelho(marina, 'coifa', 'Coifa e duto', 'coifa', { marcaModelo: 'Feita sob medida', compradoEm: '2019-05-10', garantiaMeses: 12 });
    await aparelho(marina, 'molhos', 'Geladeira dos molhos', 'frio', { marcaModelo: 'Frigobom GF-400', serie: 'GF4-00871', compradoEm: '2021-03-15', garantiaMeses: 12, etiquetaRef: m.enderecoDaFoto(t) });
    await manutencao(marina, 'gordura', { chave: 'gordura', empresa: true, empresaNome: 'Esgoto Fácil', folga: 10, origem: 'referencia', prazoN: 90, prazoUnidade: 'dia', ultimaEm: '2026-05-20' });
    await manutencao(marina, 'duto', { chave: 'duto', aparelhoId: ap.coifa, empresa: true, empresaNome: 'Duto Limpo', folga: 20, origem: 'referencia', prazoN: 6, prazoUnidade: 'mes' });
    m.agora('2026-08-02 20:10');
    await m.anotar(rafael, 'falha', servico.gordura, { dia: '2026-08-02', nota: 'A água voltou pela pia da cozinha' });
    m.agora('2026-08-03 11:00');
    await m.anotar(marina, 'feito', servico.gordura, { dia: '2026-08-03', valorCentavos: 45_000 });
    m.agora('2026-08-10 16:20');
    await m.anotar(marina, 'feito', servico.duto, { dia: '2026-08-10', valorCentavos: 105_000, fotoRef: m.enderecoDaFoto(t) });
    const parada = async (p: PessoaDaManutencao, chave: string, corpo: any) => p.parada(ap[chave], { versao: await m.versaoDoAparelho(p, ap[chave]), ...corpo });
    m.agora('2026-10-12 08:05');
    await parada(rafael, 'molhos', { tipo: 'parou', dia: '2026-10-12', nota: 'O visor está apagado' });
    m.agora('2026-10-14 15:30');
    await parada(rafael, 'molhos', { tipo: 'voltou', dia: '2026-10-14' });
    m.agora('2026-10-23 19:30');
    await m.anotar(rafael, 'falha', servico.gordura, { dia: '2026-10-23' });
    m.agora('2026-10-24 10:15');
    await m.anotar(marina, 'feito', servico.gordura, { dia: '2026-10-24', valorCentavos: 45_000, fotoRef: m.enderecoDaFoto(t) });

    // ── janeiro: o resto do cadastro das duas lojas ──
    m.agora('2027-01-12 09:00');
    const DO_CENTRO: [string, string, string, any?][] = [
      ['batata', 'Freezer da batata', 'gelo', { marcaModelo: 'Frigobom FH-520', compradoEm: '2023-06-02', garantiaMeses: 12 }],
      ['carnes', 'Geladeira das carnes', 'frio', { marcaModelo: 'Nevasul RS-600', compradoEm: '2026-02-20', garantiaMeses: 12 }],
      ['burger', 'Freezer dos hambúrgueres', 'gelo', { marcaModelo: 'Nevasul FV-450', compradoEm: '2024-07-11', garantiaMeses: 12 }],
      ['frita', 'Fritadeira', 'fritadeira', { marcaModelo: 'Calorato FR-2', compradoEm: '2024-02-06', garantiaMeses: 6 }],
      ['ar1', 'Ar-condicionado da frente', 'ar', { marcaModelo: 'Brisa 36', btu: 36_000, compradoEm: '2022-12-01', garantiaMeses: 12 }],
      ['ar2', 'Ar-condicionado do fundo', 'ar', { marcaModelo: 'Brisa 36', btu: 36_000, compradoEm: '2022-12-01', garantiaMeses: 12 }],
      ['moedor', 'Moedor de carne', 'moedor', { marcaModelo: 'Talhão M-22', compradoEm: '2023-09-14', garantiaMeses: 12 }],
      ['forno', 'Forno', 'fogao'],
    ];
    for (const [chave, nome, tipo, ficha] of DO_CENTRO) await aparelho(marina, chave, nome, tipo, ficha);
    await aparelho(paulo, 'gn', 'Geladeira da cozinha', 'frio', { marcaModelo: 'Nevasul RS-600', compradoEm: '2025-03-03', garantiaMeses: 12 });
    await aparelho(paulo, 'arn', 'Ar-condicionado do salão', 'ar', { marcaModelo: 'Brisa 30', btu: 30_000, compradoEm: '2025-03-03', garantiaMeses: 12 });
    await aparelho(paulo, 'balcao', 'Balcão quente do almoço', 'quente');

    const DO_SALAO = 'Ar-condicionado do salão';
    await manutencao(marina, 'degelo', { chave: 'degelo', aparelhoId: ap.burger, ...mensal, ultimaEm: '2026-12-26' });
    await manutencao(marina, 'termometro', { chave: 'termometro', empresa: true, empresaNome: 'Metrocal', folga: 30, origem: 'loja', prazoN: 12, prazoUnidade: 'mes', ultimaEm: '2026-02-05' });
    await manutencao(marina, 'moedor', { chave: 'moedor', aparelhoId: ap.moedor, origem: 'loja', prazoN: 1, prazoUnidade: 'mes', ultimaEm: '2026-12-30' });
    await manutencao(marina, 'filtros', { chave: 'ar_filtro', nome: DO_SALAO, ...mensal, ultimaEm: '2027-01-04' });
    await manutencao(marina, 'geral', { chave: 'ar_limpeza', nome: DO_SALAO, empresa: true, empresaNome: 'Brisa Serviços', folga: 30, origem: 'cidade', prazoN: 12, prazoUnidade: 'mes', ultimaEm: '2026-03-12' });
    await manutencao(marina, 'revisao', { chave: 'revisao', aparelhoId: ap.molhos, empresa: true, empresaNome: 'Frio Total', folga: 15, origem: 'manual', prazoN: 6, prazoUnidade: 'mes', ultimaEm: '2026-10-14' });
    await manutencao(paulo, 'gnrev', { chave: 'revisao', aparelhoId: ap.gn, empresa: true, empresaNome: 'Clima Campinas', folga: 15, origem: 'manual', prazoN: 6, prazoUnidade: 'mes', ultimaEm: '2026-08-05' });
    await manutencao(paulo, 'filtrosn', { chave: 'ar_filtro', nome: DO_SALAO, ...mensal, ultimaEm: '2027-01-11' });
    await manutencao(paulo, 'gorduran', { chave: 'gordura', empresa: true, empresaNome: 'Limpa Já', folga: 10, origem: 'loja', prazoN: 90, prazoUnidade: 'dia', ultimaEm: '2026-12-09' });
    await manutencao(paulo, 'duton', { chave: 'duto', empresa: true, empresaNome: 'Duto Limpo', folga: 20, origem: 'loja', prazoN: 6, prazoUnidade: 'mes', ultimaEm: '2026-11-18' });
    await manutencao(paulo, 'termometron', { chave: 'termometro', empresa: true, empresaNome: 'Metrocal', folga: 30 });

    // O que é de todo dia nasce em Tarefas: três foram feitas, e uma ficou por fazer.
    const tarefa = async (titulo: string, data: string, feitaAs: string | null, por: string) => {
      const def = await m.id(`insert into tarefa_def (tenant_id, unidade_id, titulo) values ($1, $2, $3) returning id`, [t, centro, titulo]);
      await m.q(`insert into tarefa_instancia (tenant_id, unidade_id, tarefa_def_id, data, estado, concluido_em, concluido_por_id) values ($1, $2, $3, $4, $5, $6, $7)`, [
        t,
        centro,
        def,
        data,
        feitaAs ? 'feita' : 'pendente',
        feitaAs ? `${data}T${feitaAs}:00-03:00` : null,
        feitaAs ? por : null,
      ]);
    };
    const quem = rafael.u.colaboradorId!;
    for (const [titulo, data, feitaAs] of [
      ['Filtro e calha da coifa', '2027-01-19', '23:05'],
      ['Porta, borracha e gelo dos freezers', '2027-01-19', '23:12'],
      ['Proteção do moedor antes de ligar', '2027-01-19', '08:45'],
      ['Lavar a lixeira', '2027-01-19', '22:50'],
      ['Filtro e calha da coifa', '2027-01-26', '23:02'],
      ['Filtro e calha da coifa', '2027-01-27', '23:10'],
      ['Porta, borracha e gelo dos freezers', '2027-01-27', '23:18'],
      ['Proteção do moedor antes de ligar', HOJE, '08:50'],
      ['Lavar a lixeira', '2027-01-25', '22:40'],
      ['Lavar a lixeira', '2027-01-27', null],
      ['Conferir o estoque de gás', '2027-01-27', '09:15'],
    ] as const)
      await tarefa(titulo, data, feitaAs, quem);

    m.agora('2027-01-20 17:05');
    guardar('ajustes · antes de ligar', await ana.ajustes({ lojaId: centro }));
    const ligados = await ana.mudarAjustes({ lojaId: centro, versao: '0', lembrar: true, tarefas: ['Filtro e calha da coifa', 'Porta, borracha e gelo dos freezers', 'Proteção do moedor antes de ligar', 'Lavar a lixeira'] });
    guardar('ajustes · ligados', ligados);
    // A loja mede a temperatura: o cadastro é um só com a cozinha.
    await m.ligar(marina.naCozinha);

    // ── dois dias atrás o freezer parou, com o pedido de conserto aberto ──
    m.agora('2027-01-26 07:50');
    await parada(rafael, 'batata', { tipo: 'parou', dia: '2027-01-26', nota: 'A luz acabou, e ele não ligou mais' });
    const pedidos = new PedidoManutencaoService(m.db, { emit: () => true } as any, { registrar: async () => undefined } as any);
    const pedirConserto = async (id: string, quando: string) => {
      const { conserto } = await marina.aparelho(id);
      const aberto = await pedidos.criar(t, marina.u.colaboradorId!, { ...conserto.pedido, titulo: conserto.pedido.titulo || 'A porta não fecha direito' }, centro);
      await m.q(`update pedido_manutencao set created_at = $2 where id = $1`, [aberto.id, quando]);
      return aberto;
    };
    await pedirConserto(ap.batata, '2027-01-26T10:55:00Z');

    // ── hoje: o óleo que alguém viu, e os dois laudos do duto em Vencimentos ──
    m.agora(`${HOJE} 08:20`);
    await manutencao(marina, 'oleo', { chave: 'oleo', empresa: true, empresaNome: 'Recicla Óleo', folga: 7, cabe: 100, tem: 84, porDia: 3.2, ultimaEm: '2026-12-29' });
    for (const [nome, vence] of [['Laudo do duto da frente', '2027-02-10'], ['Laudo do duto dos fundos', '2027-08-10']])
      await m.q(`insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, vence_em, quem_abre, situacao) values ($1, $2, 'coifa', 'seguranca', $3, $4, 'loja', 'guardado')`, [t, centro, nome, vence]);

    // ── o que as telas leem às 10:40 ──
    m.agora(`${HOJE} 10:40`);
    guardar('agenda · das duas lojas', await ana.agenda());
    guardar('agenda · a loja do seletor', await ana.agenda(norte));
    guardar('agenda · da gerente', await marina.agenda());
    guardar('agenda · da equipe', await rafael.agenda());
    guardar('turno · da equipe', await rafael.turno());
    guardar('turno · da presidente', await ana.turno());
    guardar('aparelhos · das duas lojas', await ana.aparelhos());
    guardar('aparelhos · da gerente', await marina.aparelhos());
    guardar('aparelhos · da equipe', await rafael.aparelhos());
    guardar('opcoes · antes da loja', await ana.opcoes());
    guardar('opcoes · Loja Centro', await ana.opcoes({ lojaId: centro }));
    guardar('opcoes · Loja Norte', await ana.opcoes({ lojaId: norte }));
    guardar('opcoes · da gerente', await marina.opcoes());
    guardar('ajustes · Loja Centro', await ana.ajustes({ lojaId: centro }));
    guardar('ajustes · Loja Norte', await ana.ajustes({ lojaId: norte }));
    guardar('procurar · tudo', await ana.procurar({ lojaId: centro }));
    guardar('procurar · freezer', await ana.procurar({ lojaId: centro, busca: 'freezer' }));
    guardar('procurar · nada', await ana.procurar({ lojaId: centro, busca: 'piscina' }));
    guardar('pedidos · da loja', await pedidos.listar(t, centro));
    for (const nome of ['gordura', 'duto', 'degelo', 'termometro', 'oleo', 'geral', 'revisao']) guardar(`servico · ${nome}`, await marina.servico(servico[nome]));
    for (const nome of ['gordura', 'duto', 'termometron']) guardar(`servico · ${nome}, da presidente`, await ana.servico(servico[nome]));
    for (const nome of ['gordura', 'degelo', 'oleo']) guardar(`servico · ${nome}, da equipe`, await rafael.servico(servico[nome]));
    for (const nome of ['batata', 'molhos', 'carnes', 'ar1', 'forno']) guardar(`aparelho · ${nome}`, await marina.aparelho(ap[nome]));
    for (const nome of ['ar2', 'forno']) guardar(`aparelho · ${nome}, da presidente`, await ana.aparelho(ap[nome]));
    for (const nome of ['batata', 'molhos']) guardar(`aparelho · ${nome}, da equipe`, await rafael.aparelho(ap[nome]));
    m.noServidorDa(centro);
    guardar('servico · duto, no servidor da loja', await marina.servico(servico.duto));
    guardar('opcoes · no servidor da loja', await marina.opcoes());
    m.noServidorDa(null);

    // ── a equipe anota que foi feito, em cima do que outra pessoa vê; e desfaz ──
    const deAntes = await m.versaoDoServico(marina, servico.gordura);
    m.agora(`${HOJE} 10:42`);
    guardar('gravado · feito', await rafael.feito(servico.gordura, { versao: deAntes, dia: HOJE, fotoRef: m.enderecoDaFoto(t), nota: 'Saiu muita gordura' }));
    guardar('servico · gordura, feita, da equipe', await rafael.servico(servico.gordura));
    guardar('servico · gordura, feita', await marina.servico(servico.gordura));
    guardar('agenda · gordura feita, da equipe', await rafael.agenda());
    guardar('turno · gordura feita', await rafael.turno());
    guardar('recusa · a manutenção mudou', await recusa(marina.feito(servico.gordura, { versao: deAntes, dia: HOJE })));
    guardar('recusa · já anotado', await recusa(m.anotar(marina, 'feito', servico.gordura, { dia: HOJE })));
    const [ultima] = (await rafael.servico(servico.gordura)).antes;
    guardar('gravado · desfeito', await m.anotar(rafael, 'desfazer', servico.gordura, { registroId: ultima.id, motivo: 'A empresa não veio' }));
    guardar('servico · gordura, desfeita, da equipe', await rafael.servico(servico.gordura));

    // ── a gerente aceita o prazo menor, anota uma falha, diz quanto óleo tem, muda, tira da agenda e traz de volta ──
    const mudar = async (nome: string, corpo: any) => marina.mudar(servico[nome], { versao: await m.versaoDoServico(marina, servico[nome]), ...corpo });
    guardar('gravado · prazo mudado', await mudar('gordura', { origem: 'loja', prazoN: 60, prazoUnidade: 'dia' }));
    guardar('servico · gordura, com 60 dias', await marina.servico(servico.gordura));
    guardar('agenda · gordura com 60 dias', await marina.agenda());
    guardar('gravado · falha', await m.anotar(marina, 'falha', servico.degelo, { dia: HOJE }));
    guardar('servico · degelo, com a falha', await marina.servico(servico.degelo));
    guardar('gravado · guardado', await mudar('oleo', { tem: 90 }));
    guardar('servico · oleo, com 90 litros', await marina.servico(servico.oleo));
    guardar('gravado · fora da agenda', await mudar('termometro', { emUso: false }));
    guardar('servico · termometro, fora da agenda', await marina.servico(servico.termometro));
    guardar('agenda · termometro fora', await marina.agenda());
    guardar('recusa · fora da agenda', await recusa(m.anotar(marina, 'feito', servico.termometro, { dia: HOJE })));
    guardar('gravado · de volta à agenda', await mudar('termometro', { emUso: true }));
    guardar('servico · termometro, de volta', await marina.servico(servico.termometro));
    const novaRevisao = { chave: 'revisao', aparelhoId: ap.forno, empresa: false };
    guardar('gravado · na agenda', await marina.incluir(novaRevisao));
    guardar('agenda · com a revisão do forno', await marina.agenda());
    guardar('aparelho · forno, com a revisão', await marina.aparelho(ap.forno));
    guardar('recusa · a mesma manutenção', await recusa(marina.incluir(novaRevisao)));
    guardar('recusa · sem acesso', await recusa(rafael.opcoes()));

    // ── os aparelhos: parou e voltou, o conserto, a ficha, fora de uso e a outra loja ──
    guardar('gravado · parou', await parada(rafael, 'molhos', { tipo: 'parou', dia: HOJE }));
    guardar('aparelho · molhos parado, da equipe', await rafael.aparelho(ap.molhos));
    guardar('aparelhos · molhos parado, da equipe', await rafael.aparelhos());
    guardar('recusa · já está parado', await recusa(parada(rafael, 'molhos', { tipo: 'parou', dia: HOJE })));
    guardar('gravado · voltou', await parada(rafael, 'molhos', { tipo: 'voltou', dia: HOJE }));
    guardar('aparelho · molhos voltou, da equipe', await rafael.aparelho(ap.molhos));
    guardar('pedido · aberto', await pedirConserto(ap.molhos, `${HOJE}T13:44:00Z`));
    guardar('aparelho · molhos, com o pedido', await marina.aparelho(ap.molhos));
    const daFicha = async (p: PessoaDaManutencao, chave: string, corpo: any) => p.ficha(ap[chave], { versao: await m.versaoDoAparelho(p, ap[chave]), ...corpo });
    const versaoDoForno = await m.versaoDoAparelho(marina, ap.forno);
    guardar('gravado · a ficha', await daFicha(marina, 'forno', { marcaModelo: 'Calorato FN-4', compradoEm: '2026-11-03', garantiaMeses: 12 }));
    guardar('aparelho · forno, com a ficha', await marina.aparelho(ap.forno));
    guardar('recusa · a ficha mudou', await recusa(marina.ficha(ap.forno, { versao: versaoDoForno, serie: 'FN4-1' })));
    guardar('recusa · nome repetido', await recusa(marina.cadastrar({ nome: 'Forno', tipo: 'fogao' })));
    guardar('gravado · fora de uso', await daFicha(marina, 'forno', { emUso: false }));
    guardar('aparelho · forno, fora de uso', await marina.aparelho(ap.forno));
    guardar('aparelhos · forno fora de uso', await marina.aparelhos());
    guardar('gravado · de volta ao uso', await daFicha(marina, 'forno', { emUso: true }));
    guardar('gravado · mudou de loja', await ana.mudarDeLoja(ap.ar2, { versao: await m.versaoDoAparelho(ana, ap.ar2), lojaId: norte }));
    guardar('aparelhos · com o ar na Loja Norte', await ana.aparelhos());

    // ── os ajustes salvos, e a tela que ficou para trás ──
    m.agora(`${HOJE} 10:50`);
    const { versao } = (await ana.ajustes({ lojaId: centro })).ajustes;
    guardar('ajustes · salvos', await ana.mudarAjustes({ lojaId: centro, versao, folgaEquipe: 7, prazoCurto: 'avisar', gerenteVeValor: true }));
    guardar('recusa · os ajustes mudaram', await recusa(ana.mudarAjustes({ lojaId: centro, versao, folgaEquipe: 1 })));
    guardar('ajustes · sem as tarefas', await m.mudarOsAjustes(ana, { lojaId: centro, tarefas: [] }));
  });
});
