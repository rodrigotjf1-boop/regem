// O PEDIDO DA MEDIDA NAS TELAS DA COZINHA contra Postgres de verdade (fase S1 da Segurança dos alimentos): o que entra nas telas do KDS na
// hora de medir, o que sai quando alguém anota em qualquer lugar, o que muda quando o servidor da loja para e a nuvem assume, e a medida
// anotada na própria tela, dizendo quem mediu. O relógio de cada teste é parado (`agora`), e a volta de cada minuto é chamada à mão.
import { randomUUID } from 'node:crypto';
import { edgeAtivo, sqlEdgeAtivo } from '../../common/edge-ativo';
import { sql } from 'drizzle-orm';
import { abrirACozinha, type CozinhaDeTeste, recusa } from './cozinha.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cozinha-kds-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('as medidas nas telas do KDS (Postgres)', () => {
  let c: CozinhaDeTeste;
  let kds: ReturnType<CozinhaDeTeste['comOKds']>;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como a nuvem
    c = await abrirACozinha(URL_PG!);
    kds = c.comOKds();
  });
  afterAll(() => c?.fechar());
  beforeEach(async () => {
    c.noServidorDa(null);
    await kds.quieto();
    kds.tocou.length = 0;
    kds.saiu.length = 0;
  });

  /** Uma loja que mede a geladeira e o freezer às 10:00 e às 17:00, desde ontem. São 09:00. */
  async function medindo() {
    c.agora('2027-01-18 08:00');
    const e = await c.lojaNoRio();
    const molhos = await c.equipar(e.marina, 'Geladeira dos molhos', 'frio');
    const freezer = await c.equipar(e.marina, 'Freezer da batata', 'gelo');
    await c.ligar(e.marina);
    await kds.quieto();
    c.agora('2027-01-19 09:00');
    return { ...e, molhos, freezer, telas: () => kds.nasTelas(e.t, e.loja), girar: () => kds.girar(e.t) };
  }
  /** Todos medem a rodada das 10:00, e as telas ficam limpas. */
  async function mediramAs10(e: Awaited<ReturnType<typeof medindo>>, molhos = '3,8') {
    c.agora('2027-01-19 10:05');
    await e.rafael.anotar({ equipamentoId: e.freezer, valor: '-19' });
    const { id } = await e.rafael.anotar({ equipamentoId: e.molhos, valor: molhos });
    await kds.quieto();
    kds.tocou.length = 0;
    return id;
  }

  it('na hora de medir, um pedido por equipamento, tocando uma vez só; a volta seguinte não repete nada', async () => {
    const e = await medindo();
    await e.girar();
    expect(await e.telas()).toEqual([]);
    c.agora('2027-01-19 10:00');
    await e.girar();
    expect(await e.telas()).toEqual(['Medir: Freezer da batata', 'Medir: Geladeira dos molhos']);
    expect(kds.tocou).toEqual(['🔔 Medir: Freezer da batata', 'Medir: Geladeira dos molhos']);
    const [pedido] = (await kds.inteiro(e.t, e.loja)).filter((a) => a.titulo.includes('molhos'));
    expect(pedido).toMatchObject({ detalhe: 'Medida das 10:00. Tem de ficar: abaixo de 5 °C.', prioridade: 'info', tipo: 'medida', fica: true, origem: 'Medidas da cozinha' });
    expect(pedido.ref).toBe(`medir:aparelho:${e.molhos}:${Date.parse('2027-01-19T09:30:00-03:00')}`);
    c.agora('2027-01-19 11:30');
    await e.girar();
    expect(kds.tocou).toHaveLength(2);
    // Ninguém mediu até as 17:00: o pedido da manhã sai sem nome, e entra o da tarde.
    c.agora('2027-01-19 17:00');
    await e.girar();
    expect(await e.telas()).toHaveLength(2);
    expect(kds.saiu.map((x) => x.por)).toEqual([null, null]);
    expect(kds.tocou).toHaveLength(4);
    const historico = await kds.avisos.historico(e.t, e.loja, 24, { situacao: 'urg' });
    expect(historico.contagem).toMatchObject({ todos: 4, urg: 0, sem: 2 });
  });

  it('anotado em qualquer lugar, some das telas com o nome de quem mediu; o "Ciente" não tira o que ninguém mediu', async () => {
    const e = await medindo();
    c.agora('2027-01-19 10:00');
    await e.girar();
    const avisos = await kds.inteiro(e.t, e.loja);
    const doMolho = avisos.find((a) => a.titulo.includes('molhos'))!.id;
    expect(await recusa(kds.avisos.ciente(e.t, doMolho, { id: e.rafael.u.colaboradorId, nome: 'Rafael Souza' }, null, e.loja))).toMatchObject({ status: 409, code: 'ANOTE_A_MEDIDA' });
    // Pela aba "Cozinha", no celular.
    c.agora('2027-01-19 10:07');
    await e.rafael.anotar({ equipamentoId: e.molhos, valor: '3,8' });
    await kds.quieto();
    expect(await e.telas()).toEqual(['Medir: Freezer da batata']);
    expect(kds.saiu).toEqual([{ id: doMolho, por: 'Rafael Souza' }]);
    const [linha] = await c.q(`select ciente_por_nome as por, to_char(ciente_em at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as em, ciente_por_id::text as id from alerta_kds where id = $1`, [doMolho]);
    expect(linha).toEqual({ por: 'Rafael Souza', em: '2027-01-19 13:07', id: e.rafael.u.colaboradorId });
    // Pela própria tela do KDS, escolhendo quem mediu.
    const tela = kds.daPessoa(e.marina);
    const painel = await tela.painel('aparelho', e.freezer);
    expect(painel).toMatchObject({ alvo: 'aparelho', ligada: true, emUso: true, eu: e.marina.u.colaboradorId, equipamento: { nome: 'Freezer da batata', situacao: 'agora' }, comida: null });
    expect(painel.equipe.map((p: any) => p.nome).sort()).toEqual(['Marina L.', 'Rafael S.']);
    expect(await tela.anotar({ equipamentoId: e.freezer, valor: '-18,5', quemId: e.rafael.u.colaboradorId })).toMatchObject({ repetida: false, fora: false, grau: '\u221218,5 °C' });
    await kds.quieto();
    expect(await e.telas()).toEqual([]);
    const [m] = await c.q(`select por_nome as quem, origem, registrado_por::text as sessao from cozinha_medida where tenant_id = $1 and aparelho_id = $2`, [e.t, e.freezer]);
    expect(m).toEqual({ quem: 'Rafael Souza', origem: 'kds', sessao: e.marina.u.colaboradorId });
  });

  it('duas medidas seguidas: a segunda muda as telas na hora, sem esperar a volta do minuto', async () => {
    const e = await medindo();
    c.agora('2027-01-19 10:00');
    await e.girar();
    // A conferência da primeira já leu a cozinha, sem a segunda medida, e termina enquanto a da segunda procura a loja.
    const { pedidos, andando } = kds;
    const [ler, procurar] = [pedidos.retrato.bind(pedidos), pedidos.lojasDesteLado.bind(pedidos)];
    let aSegundaComecou = (): void => undefined;
    const comecou = new Promise<void>((ok) => (aSegundaComecou = ok));
    const segura = jest.spyOn(pedidos, 'retrato').mockImplementationOnce(async (...a: any[]) => {
      const lido = await ler(...a);
      await comecou;
      return lido;
    });
    await e.rafael.anotar({ equipamentoId: e.freezer, valor: '-19' });
    const daSegunda = jest.spyOn(pedidos, 'lojasDesteLado').mockImplementationOnce(async (so: any) => {
      aSegundaComecou();
      await andando[0];
      return procurar(so);
    });
    await e.rafael.anotar({ equipamentoId: e.molhos, valor: '8,4' });
    await kds.quieto();
    for (const espia of [segura, daSegunda]) espia.mockRestore();
    expect(await e.telas()).toEqual(['Fora da faixa: Geladeira dos molhos']);
  });

  it('saiu da faixa: avisa na hora, pergunta da comida e pede outra medida 30 minutos depois', async () => {
    const e = await medindo();
    const fora = await mediramAs10(e, '8,4');
    expect(await e.telas()).toEqual(['Fora da faixa: Geladeira dos molhos']);
    c.agora('2027-01-19 10:35');
    await e.girar();
    expect(await e.telas()).toEqual(['Fora da faixa: Geladeira dos molhos', 'Medir de novo: Geladeira dos molhos']);
    expect(kds.tocou).toEqual(['🔔 Medir de novo: Geladeira dos molhos']);

    // No aparelho só com o código, quem decidiu diz o nome.
    const aparelho = kds.doAparelho(e.t, e.loja);
    const painel = await aparelho.painel('aparelho', e.molhos);
    expect(painel).toMatchObject({ eu: null, comida: { medidaId: fora, feito: null }, topo: { tom: 'crit' } });
    expect(painel.conferir.length).toBeGreaterThan(0);
    expect(await recusa(aparelho.decidir({ medidaId: fora, destino: 'separei' }))).toMatchObject({ status: 400, code: 'FALTA_A_PESSOA' });
    await aparelho.decidir({ medidaId: fora, destino: 'separei', quemId: e.marina.u.colaboradorId });
    await kds.quieto();
    expect(await e.telas()).toEqual(['Medir de novo: Geladeira dos molhos']);
    expect(kds.saiu.at(-1)).toMatchObject({ por: 'Marina Lopes' });
    const [d] = await c.q(`select por_nome as por, registrado_por as sessao from cozinha_decisao where tenant_id = $1`, [e.t]);
    expect(d).toEqual({ por: 'Marina Lopes', sessao: null });

    // A segunda medida na faixa encerra tudo.
    c.agora('2027-01-19 10:50');
    expect(await recusa(aparelho.anotar({ equipamentoId: e.molhos, valor: '4,1' }))).toMatchObject({ status: 400, code: 'FALTA_A_PESSOA' });
    await aparelho.anotar({ equipamentoId: e.molhos, valor: '4,1', quemId: e.rafael.u.colaboradorId });
    await kds.quieto();
    expect(await e.telas()).toEqual([]);
  });

  it('o "Ciente" tira o "Fora da faixa" das telas, e ele não volta com a volta seguinte', async () => {
    const e = await medindo();
    await mediramAs10(e, '8,4');
    const [aviso] = await kds.inteiro(e.t, e.loja);
    expect(await kds.avisos.ciente(e.t, aviso.id, { id: e.marina.u.colaboradorId, nome: 'Marina Lopes' }, null, e.loja)).toMatchObject({ ok: true, jaEstava: false });
    await e.girar();
    expect(await e.telas()).toEqual([]);
    // Mediu de novo e continua fora: é outra medida, e o aviso volta.
    c.agora('2027-01-19 10:36');
    await e.rafael.anotar({ equipamentoId: e.molhos, valor: '9,1' });
    await kds.quieto();
    expect(await e.telas()).toEqual(['Fora da faixa: Geladeira dos molhos']);
  });

  it('a rotina desligada, o equipamento fora de uso e o KDS desligado tiram o pedido das telas', async () => {
    const e = await medindo();
    c.agora('2027-01-19 10:00');
    await e.girar();
    const { equipamentos } = await e.marina.ajustes();
    const versao = equipamentos.find((x: any) => x.id === e.freezer)!.versao;
    c.agora('2027-01-19 10:01');
    await e.marina.mudarEquipamento(e.freezer, { versao, emUso: false });
    await kds.quieto();
    expect(await e.telas()).toEqual(['Medir: Geladeira dos molhos']);
    c.agora('2027-01-19 10:02');
    await c.mudar(e.marina, { ligada: false });
    await kds.quieto();
    expect(await e.telas()).toEqual([]);

    const outra = await medindo();
    await c.q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, null, 'kds', false)`, [outra.t]);
    c.agora('2027-01-19 10:00');
    await outra.girar();
    expect(await outra.telas()).toEqual([]);
    await c.q(`update modulo_ativacao set ativo = true where tenant_id = $1`, [outra.t]);
    c.agora('2027-01-19 10:10');
    await outra.girar();
    expect(await outra.telas()).toHaveLength(2);
    await c.q(`update modulo_ativacao set ativo = false where tenant_id = $1`, [outra.t]);
    c.agora('2027-01-19 10:20');
    await outra.girar();
    expect(await outra.telas()).toEqual([]);
  });

  it('um lado só: com o servidor da loja ligado a nuvem não pede; quando ele para, ela assume os mesmos avisos sem tocar', async () => {
    const e = await medindo();
    await c.servidorDeuSinal(e.t, e.loja);
    c.agora('2027-01-19 10:00');
    await e.girar();
    expect(await e.telas()).toEqual([]);
    c.noServidorDa(e.loja);
    await e.girar();
    expect(await e.telas()).toHaveLength(2);
    const doServidor = await c.q(`select id::text as id, lado, criado_em from alerta_kds where tenant_id = $1 order by id`, [e.t]);
    expect(doServidor.map((a) => a.lado)).toEqual(['loja', 'loja']);
    expect(kds.tocou).toEqual(['🔔 Medir: Freezer da batata', 'Medir: Geladeira dos molhos']);

    // Alguém anota pelo celular, na nuvem: quem tira das telas da loja é o servidor dela, na volta seguinte.
    c.noServidorDa(null);
    c.agora('2027-01-19 10:06');
    await e.rafael.anotar({ equipamentoId: e.freezer, valor: '-19' });
    await kds.quieto();
    expect(kds.saiu).toEqual([]);
    c.noServidorDa(e.loja);
    await e.girar();
    expect(await e.telas()).toEqual(['Medir: Geladeira dos molhos']);
    expect(kds.saiu.map((x) => x.por)).toEqual(['Rafael Souza']);

    // O servidor parou de dar sinal: a nuvem mostra o mesmo pedido nas telas que foram para ela.
    c.noServidorDa(null);
    await c.servidorDeuSinal(e.t, e.loja, 10);
    c.agora('2027-01-19 10:12');
    await e.girar();
    expect(await e.telas()).toEqual(['Medir: Geladeira dos molhos']);
    expect(kds.tocou.slice(2)).toEqual(['Medir: Geladeira dos molhos']);
    const agora = await c.q(`select id::text as id, lado, criado_em from alerta_kds where tenant_id = $1 and ciente_em is null`, [e.t]);
    expect(agora).toEqual([{ ...doServidor.find((a) => a.id === agora[0].id), lado: 'nuvem' }]);
  });

  it('o servidor da loja cuida só da loja dele, e a nuvem não pede pela que tem servidor sem olhar a vizinha', async () => {
    c.agora('2027-01-18 08:00');
    const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }, { nome: 'Loja Norte', uf: 'SP' }]);
    const [centro, norte] = e.lojas;
    const gerentes = [await e.pessoa('Marina Lopes', 'gerente', centro), await e.pessoa('Paulo Reis', 'gerente', norte)];
    for (const g of gerentes) {
      await c.equipar(g, 'Geladeira da cozinha', 'frio');
      await c.ligar(g);
    }
    await kds.quieto();
    c.agora('2027-01-19 10:00');
    c.noServidorDa(centro);
    await kds.girar(e.t);
    expect([await kds.nasTelas(e.t, centro), await kds.nasTelas(e.t, norte)]).toEqual([['Medir: Geladeira da cozinha'], []]);
    c.noServidorDa(null);
    await c.servidorDeuSinal(e.t, centro);
    await kds.girar(e.t);
    expect(await kds.nasTelas(e.t, norte)).toEqual(['Medir: Geladeira da cozinha']);
    const linhas = await c.q(`select unidade_id::text as loja, lado from alerta_kds where tenant_id = $1`, [e.t]);
    expect(linhas).toEqual(expect.arrayContaining([{ loja: centro, lado: 'loja' }, { loja: norte, lado: 'nuvem' }]));
    expect(linhas).toHaveLength(2);
  });

  it('o KDS de uma loja não abre nem anota o equipamento de outra, e o corpo é lido campo a campo', async () => {
    const e = await medindo();
    const vizinha = await medindo();
    const aparelho = kds.doAparelho(vizinha.t, vizinha.loja);
    const quemId = vizinha.rafael.u.colaboradorId;
    const naoAchei = { status: 404, code: 'EQUIPAMENTO_NAO_ENCONTRADO' };
    c.agora('2027-01-19 10:00');
    expect(await recusa(aparelho.painel('aparelho', e.molhos))).toMatchObject(naoAchei);
    expect(await recusa(aparelho.anotar({ equipamentoId: e.molhos, valor: '3,8', quemId }))).toMatchObject(naoAchei);
    // Quem mediu tem de ser da equipe desta loja.
    expect(await recusa(aparelho.anotar({ equipamentoId: vizinha.molhos, valor: '3,8', quemId: e.rafael.u.colaboradorId }))).toMatchObject({ status: 400, code: 'PESSOA_INVALIDA' });
    for (const [corpo, porta] of [
      [{ equipamentoId: vizinha.molhos, valor: '3,8', quemId, loja: 'x' }, aparelho.anotar],
      [{ medidaId: randomUUID(), destino: 'separei', quemId, por: 'x' }, aparelho.decidir],
    ] as const)
      expect(await recusa(porta(corpo))).toMatchObject({ status: 400 });
    expect(await recusa(aparelho.painel('produto', vizinha.molhos))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
    // As medidas guardadas neste aparelho que ele mostra e manda: as da loja dele, e na tela da pessoa as da loja dela.
    expect(await aparelho.lojas()).toEqual([vizinha.loja]);
    expect(await kds.daPessoa(e.marina).lojas()).toEqual([e.loja]);
    expect(await recusa(aparelho.lojas({ lojaId: e.loja }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
    expect((await c.quantas(vizinha.t)).cozinha_medida).toBe(0);
  });

  it('a equipe da tela começa por quem está na escala de hoje', async () => {
    const e = await medindo();
    await e.pessoa('Ana Costa', 'execucao', e.loja);
    await c.q(`update colaborador set status = 'desligado' where id = $1`, [(await e.pessoa('Caio Dias', 'execucao', e.loja)).u.colaboradorId]);
    const turno = await c.id(`insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, 'Manhã', '08:00', '16:00') returning id`, [e.t, e.loja]);
    const setor = await c.id(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Cozinha') returning id`, [e.t, e.loja]);
    const funcao = await c.id(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Cozinheiro', 'execucao') returning id`, [e.t]);
    const etiqueta = await c.id(`insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'CZ', 1) returning id`, [e.t, e.loja, setor, funcao]);
    await c.q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, '2027-01-19', $3, $4, $5)`, [e.t, e.loja, turno, etiqueta, e.rafael.u.colaboradorId]);
    const { equipe } = await kds.doAparelho(e.t, e.loja).painel('aparelho', e.molhos);
    expect(equipe.map((p: any) => [p.nome, p.noTurno])).toEqual([
      ['Rafael S.', true],
      ['Ana C.', false],
      ['Marina L.', false],
    ]);
  });

  it('o que esfria: pede a medida antes do fim, e o que passou espera alguém dizer o que fez', async () => {
    const e = await medindo();
    await mediramAs10(e);
    c.agora('2027-01-19 11:00');
    const { id: molho } = await e.rafael.esfriar({ nome: 'Molho de tomate' });
    await kds.quieto();
    expect(await e.telas()).toEqual([]);
    c.agora('2027-01-19 12:30');
    await e.girar();
    expect(await e.telas()).toEqual(['Medir: Molho de tomate']);
    const aparelho = kds.doAparelho(e.t, e.loja);
    const painel = await aparelho.painel('esfriamento', molho);
    expect(painel).toMatchObject({ alvo: 'esfriamento', esfriamento: { id: molho, nome: 'Molho de tomate', situacao: 'esfriando' } });
    await aparelho.anotar({ esfriamentoId: molho, valor: '24', quemId: e.rafael.u.colaboradorId });
    await kds.quieto();
    expect(await e.telas()).toEqual([]);
    c.agora('2027-01-19 13:01');
    await e.girar();
    expect(await e.telas()).toEqual(['Passou do tempo de esfriar: Molho de tomate']);
    c.agora('2027-01-19 13:05');
    await aparelho.decidir({ esfriamentoId: molho, destino: 'descartei', quemId: e.rafael.u.colaboradorId });
    await kds.quieto();
    expect(await e.telas()).toEqual([]);
    expect(kds.saiu.at(-1)).toMatchObject({ por: 'Rafael Souza' });
  });

  it('o que ninguém respondeu ontem continua na tela de quem abre hoje, e toca de novo', async () => {
    const e = await medindo();
    await mediramAs10(e, '8,4');
    // As telas só mostram as últimas 12 horas dos outros avisos: o da medida fica até alguém responder.
    await c.q(`update alerta_kds set criado_em = now() - interval '20 hours' where tenant_id = $1`, [e.t]);
    expect(await e.telas()).toEqual(['Fora da faixa: Geladeira dos molhos']);
    c.agora('2027-01-20 08:00');
    await e.girar();
    expect(kds.tocou).toEqual(['🔔 Fora da faixa: Geladeira dos molhos', 'Medir de novo: Geladeira dos molhos']);
    expect(await e.telas()).toHaveLength(2);
  });

  it('o equipamento que ainda não tem a rotina gravada não ganha uma pela volta do minuto', async () => {
    const e = await medindo();
    await c.q(`delete from cozinha_rotina where tenant_id = $1 and aparelho_id = $2`, [e.t, e.freezer]);
    c.agora('2027-01-19 10:00');
    await e.girar();
    expect(await e.telas()).toEqual(['Medir: Geladeira dos molhos']);
    expect(await c.q(`select 1 from cozinha_rotina where tenant_id = $1 and aparelho_id = $2`, [e.t, e.freezer])).toHaveLength(0);
  });

  it('a pergunta "o servidor da loja está ligado?" é a mesma nas duas formas', async () => {
    const e = await c.empresa([{ nome: 'Loja Centro' }, { nome: 'Loja Norte' }]);
    const [centro, norte] = e.lojas;
    const asDuas = async (loja: string) => {
      const [{ vivo }] = (await c.db.execute(sql`select ${sqlEdgeAtivo(sql`${e.t}::uuid`, sql`${loja}::uuid`)} as vivo`)).rows;
      expect(vivo).toBe(await edgeAtivo(c.db, e.t, loja));
      return vivo;
    };
    expect([await asDuas(centro), await asDuas(norte)]).toEqual([false, false]);
    await c.servidorDeuSinal(e.t, centro);
    expect([await asDuas(centro), await asDuas(norte)]).toEqual([true, false]);
    await c.servidorDeuSinal(e.t, centro, 4);
    expect([await asDuas(centro), await asDuas(norte)]).toEqual([false, false]);
    // O servidor que ainda não diz a loja vale para a empresa inteira.
    await c.servidorDeuSinal(e.t, null);
    expect([await asDuas(centro), await asDuas(norte)]).toEqual([true, true]);
  });
});
