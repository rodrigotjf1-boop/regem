import { PgDialect } from 'drizzle-orm/pg-core';
import { abrirANuvem, ms, type NuvemDeTeste, recusa } from '../manutencao-nuvem.teste-spec';
import { QuedaRotina, type VoltaDaQueda } from './queda.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_DO_TESTE = process.env.TEST_PG_URL;
const comBanco = URL_DO_TESTE ? describe : describe.skip;
jest.setTimeout(120_000);

// A PERGUNTA DA QUEDA DE LUZ, no banco de verdade (M3; MT-8): a rotina que olha a batida dos servidores, vista minuto a minuto, e o que a loja lê
// e responde. A noite é a do protótipo, 26/01/2027, com a queda das 21:32 às 21:51.
comBanco('foi queda de luz? (Postgres)', () => {
  let n: NuvemDeTeste;
  beforeAll(async () => {
    n = await abrirANuvem(URL_DO_TESTE!);
  });
  beforeEach(() => n.agora('2027-01-26 12:00'));
  afterAll(() => n?.fechar());

  const NADA: VoltaDaQueda = { novas: 0, voltaram: 0, falharam: 0 };

  /** A Loja Centro com a pergunta ligada, aberta das 18:00 à 00:30, e o servidor dela. */
  async function comAPergunta(ajustes: any = {}) {
    const r = await n.rede();
    await n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, perguntaQueda: true, ...ajustes });
    await n.abreDas(r.t, r.centro, '18:00', '00:30');
    return { ...r, servidor: await n.servidorDa(r.t, r.centro) };
  }
  type Loja = Awaited<ReturnType<typeof comAPergunta>>;

  /** Um pedaço da noite, minuto a minuto: o servidor dá sinal, menos enquanto está fora, e cada rotina dá a volta dela. */
  async function passar(r: Pick<Loja, 't' | 'servidor'>, de: string, ate: string, fora: [string, string][] = [], rotinas = [n.novaRotina()]): Promise<VoltaDaQueda> {
    const conta = { ...NADA };
    for (let em = ms(de); em <= ms(ate); em += 60_000) {
      if (!fora.some(([caiu, voltou]) => em > ms(caiu) && em < ms(voltou))) await n.sinal(r.servidor, em);
      for (const v of await Promise.all(rotinas.map((x) => x.volta(em, r.t)))) for (const c of ['novas', 'voltaram', 'falharam'] as const) conta[c] += v[c];
    }
    return conta;
  }

  /** As quedas gravadas da empresa, da mais antiga para a mais nova, com as horas em milissegundos. */
  const gravadas = (t: string): Promise<any[]> =>
    n.q(
      `select (extract(epoch from caiu_em) * 1000)::float8 as caiu, (extract(epoch from voltou_em) * 1000)::float8 as voltou, servidor_id as servidor, pelo_caixa as "peloCaixa", resposta
         from queda_de_luz where tenant_id = $1 order by caiu_em`,
      [t],
    );

  it('duas quedas na mesma noite são duas perguntas; a mesma queda, lida de novo e por duas cópias do Regem, é uma; a de 4 minutos, nenhuma', async () => {
    const r = await comAPergunta();
    const fora: [string, string][] = [
      ['2027-01-26 21:10', '2027-01-26 21:17'],
      ['2027-01-26 21:20', '2027-01-26 21:24'],
      ['2027-01-26 21:32', '2027-01-26 21:51'],
    ];
    expect(await passar(r, '2027-01-26 21:05', '2027-01-26 21:55', fora, [n.novaRotina(), n.novaRotina()])).toEqual({ novas: 2, voltaram: 2, falharam: 0 });

    n.agora('2027-01-26 21:55');
    const luz = await r.rafael.nuvem.luz();
    expect(luz).toMatchObject({ pergunta: true, casos: [], encerrados: [] });
    expect(luz.perguntas.map((p: any) => p.texto)).toEqual([
      'O servidor da loja ficou sem sinal: terça, 26/01, das 21:32 às 21:51.',
      'O servidor da loja ficou sem sinal: terça, 26/01, das 21:10 às 21:17.',
    ]);
    // A internet que cai dá o mesmo sinal: é pergunta, e o texto diz por quê.
    for (const p of luz.perguntas)
      expect(p).toMatchObject({ titulo: 'Foi queda de luz? Algum aparelho não ligou de novo?', dica: 'A internet que cai também tira o servidor do ar. Por isso eu pergunto.' });
    expect((await r.rafael.nuvem.pede()).itens.map((x: any) => [x.que, x.antes, x.titulo, x.abre.id])).toEqual(
      luz.perguntas.map((p: any) => ['queda', true, 'Foi queda de luz? Algum aparelho não ligou de novo?', p.id]),
    );
    // Sem resposta em 3 dias, elas saem da tela.
    n.agora('2027-01-29 21:52');
    expect((await r.rafael.nuvem.luz()).perguntas).toEqual([]);
  });

  it('com a loja fechada, nenhuma: nem no fim da noite, nem no dia em que ela não abre; e o servidor parado há dias não é queda de agora', async () => {
    const r = await comAPergunta();
    // Fecha à 00:30: o computador desligado às 00:40 é o normal do fim da noite.
    expect(await passar(r, '2027-01-27 00:35', '2027-01-27 00:55', [['2027-01-27 00:40', '2027-01-27 17:00']])).toEqual(NADA);
    // A noite que vira o dia ainda é a loja aberta.
    expect(await passar(r, '2027-01-28 00:05', '2027-01-28 00:22', [['2027-01-28 00:10', '2027-01-28 00:20']])).toEqual({ novas: 1, voltaram: 1, falharam: 0 });
    await n.q(`insert into horario_especial (tenant_id, unidade_id, data, nome, funcionamento) values ($1, $2, '2027-01-29', 'Reforma', 'fechada')`, [r.t, r.centro]);
    expect(await passar(r, '2027-01-29 20:00', '2027-01-29 20:15', [['2027-01-29 20:01', '2027-01-29 20:14']])).toEqual(NADA);
    // Trocou de computador, ou fechou por uns dias: o último sinal era com a loja aberta, e já faz mais de um dia.
    await n.sinal(r.servidor, ms('2027-01-30 20:00'));
    expect(await n.novaRotina().volta(ms('2027-01-31 20:01'), r.t)).toEqual(NADA);
    expect((await n.linhasDe(r.t)).queda_de_luz).toBe(1);
  });

  it('fora do horário, só o caixa aberto sustenta a pergunta, e ela espera o servidor voltar para confirmar', async () => {
    const r = await comAPergunta();
    await n.caixa(r.t, r.centro, ms('2027-01-26 17:50'));
    expect(await passar(r, '2027-01-27 00:58', '2027-01-27 01:08', [['2027-01-27 01:00', '2027-01-27 09:00']])).toEqual({ novas: 1, voltaram: 0, falharam: 0 });
    // Duas horas depois, com o servidor ainda fora: ninguém vê a pergunta, porque ninguém sabe se o caixa tinha sido fechado.
    n.agora('2027-01-27 03:10');
    expect((await r.rafael.nuvem.luz()).perguntas).toEqual([]);
    // O servidor voltou, e o caixa seguia aberto na hora da queda.
    await n.sinal(r.servidor, ms('2027-01-27 09:00'));
    expect(await n.novaRotina().volta(ms('2027-01-27 09:00'), r.t)).toEqual({ novas: 0, voltaram: 1, falharam: 0 });
    n.agora('2027-01-27 09:05');
    expect((await r.rafael.nuvem.luz()).perguntas.map((p: any) => p.texto)).toEqual(['O servidor da loja ficou sem sinal: quarta, 27/01, das 01:00 às 09:00.']);
    await n.q(`update caixa_sessao set status = 'fechada', fechada_em = $2 where tenant_id = $1`, [r.t, new Date(ms('2027-01-27 09:10'))]);

    // Na noite seguinte, alguém fechou o caixa e desligou o computador: a nuvem só soube do fechamento quando ele voltou.
    const outro = await n.caixa(r.t, r.centro, ms('2027-01-27 17:50'));
    expect(await passar(r, '2027-01-28 01:28', '2027-01-28 01:38', [['2027-01-28 01:30', '2027-01-28 10:00']])).toMatchObject({ novas: 1 });
    await n.q(`update caixa_sessao set status = 'fechada', fechada_em = $2 where id = $1`, [outro, new Date(ms('2027-01-28 01:32'))]);
    await n.sinal(r.servidor, ms('2027-01-28 10:00'));
    expect(await n.novaRotina().volta(ms('2027-01-28 10:00'), r.t)).toEqual(NADA);
    expect((await n.linhasDe(r.t)).queda_de_luz).toBe(1);
  });

  it('o Regem que acabou de subir, ou que ficou parado, não dá ninguém como fora do ar', async () => {
    const r = await comAPergunta();
    await n.sinal(r.servidor, ms('2027-01-26 20:50'));
    n.agora('2027-01-26 21:00');
    const rotina = n.novaRotina();
    const as = (hora: string) => rotina.volta(ms(`2027-01-26 ${hora}`), r.t);
    for (const hora of ['21:00', '21:02', '21:05']) expect(await as(hora)).toEqual(NADA);
    // Quem estava de pé já teria dado sinal. Este não deu, e a hora da queda é a do último sinal.
    expect(await as('21:06')).toEqual({ novas: 1, voltaram: 0, falharam: 0 });
    // Agora foi o nosso lado: 14 minutos sem nenhuma volta. A hora em que ele voltou entra; queda nova, só depois da espera.
    await n.sinal(r.servidor, ms('2027-01-26 21:08'));
    expect(await as('21:20')).toEqual({ novas: 0, voltaram: 1, falharam: 0 });
    for (const hora of ['21:22', '21:25']) expect(await as(hora)).toEqual(NADA);
    expect(await as('21:26')).toEqual({ novas: 1, voltaram: 0, falharam: 0 });
    expect(await gravadas(r.t)).toEqual([
      { caiu: ms('2027-01-26 20:50'), voltou: ms('2027-01-26 21:08'), servidor: r.servidor, peloCaixa: false, resposta: null },
      { caiu: ms('2027-01-26 21:08'), voltou: null, servidor: r.servidor, peloCaixa: false, resposta: null },
    ]);
  });

  it('nasce desligada; ligada, vale o tempo que a loja escolheu; e desligar tira da tela as que estavam de pé', async () => {
    const r = await n.rede();
    await n.abreDas(r.t, r.centro, '18:00', '00:30');
    const servidor = await n.servidorDa(r.t, r.centro);
    const queda = (caiu: string, voltou: string) => passar({ t: r.t, servidor }, `2027-01-26 ${caiu}`, `2027-01-26 ${voltou}`, [[`2027-01-26 ${caiu}`, `2027-01-26 ${voltou}`]]);
    expect(await queda('19:00', '19:20')).toEqual(NADA);
    expect((await r.ana.nuvem.ajustes({ lojaId: r.centro })).ajustes).toMatchObject({ perguntaQueda: false, foraMinutos: 5 });

    await n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, perguntaQueda: true, foraMinutos: 15 });
    expect(await queda('20:00', '20:14')).toEqual(NADA);
    expect(await queda('21:00', '21:16')).toEqual({ novas: 1, voltaram: 1, falharam: 0 });
    n.agora('2027-01-26 21:20');
    expect((await r.marina.nuvem.luz()).perguntas).toHaveLength(1);

    await n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, perguntaQueda: false });
    expect(await r.marina.nuvem.luz()).toMatchObject({ perguntas: [], pergunta: false });
    expect(await r.marina.nuvem.pede()).toEqual({ itens: [], mais: 0 });
  });

  it('com dois servidores, a loja só está fora quando os dois estão; e a credencial de outro programa não é servidor de loja', async () => {
    const r = await comAPergunta();
    const reserva = await n.servidorDa(r.t, r.centro);
    const programa = await n.servidorDa(r.t, r.centro, 'outro-programa');
    const rotina = n.novaRotina();
    await n.sinal(r.servidor, ms('2027-01-26 21:32'));
    await n.sinal(reserva, ms('2027-01-26 21:39'));
    expect(await rotina.volta(ms('2027-01-26 21:42'), r.t)).toEqual(NADA);
    await n.sinal(programa, ms('2027-01-26 21:44'));
    expect(await rotina.volta(ms('2027-01-26 21:44'), r.t)).toMatchObject({ novas: 1 });
    expect(await gravadas(r.t)).toMatchObject([{ caiu: ms('2027-01-26 21:39'), servidor: reserva }]);
  });

  it('a loja que falha não segura a outra, e entra na volta seguinte; e o servidor da loja não roda isto', async () => {
    const r = await comAPergunta();
    await n.mudarOsDaNuvem(r.ana, { lojaId: r.norte, perguntaQueda: true });
    await n.abreDas(r.t, r.norte, '18:00', '00:30');
    const doNorte = await n.servidorDa(r.t, r.norte);
    for (const s of [r.servidor, doNorte]) await n.sinal(s, ms('2027-01-26 21:32'));

    n.noServidorDa(r.centro);
    n.agora('2027-01-26 21:40');
    await n.novaRotina().rodar();
    n.noServidorDa(null);
    expect((await n.linhasDe(r.t)).queda_de_luz).toBe(0);

    // As leituras do Norte caem na primeira volta.
    let cai = true;
    const dialeto = new PgDialect();
    const execute = (q: any) => (cai && dialeto.sqlToQuery(q.getSQL()).params.includes(r.norte) ? Promise.reject(new Error('a leitura caiu')) : n.db.execute(q));
    n.agora('2027-01-26 12:00');
    const rotina = new QuedaRotina({ execute } as any);
    expect(await rotina.volta(ms('2027-01-26 21:40'), r.t)).toEqual({ novas: 1, voltaram: 0, falharam: 1 });
    cai = false;
    expect(await rotina.volta(ms('2027-01-26 21:41'), r.t)).toEqual({ novas: 1, voltaram: 0, falharam: 0 });
    expect(await rotina.volta(ms('2027-01-26 21:42'), r.t)).toEqual(NADA);
  });

  it('responder: uma vez, com a versão que a tela viu; a hora da volta que chega no meio não atrapalha quem está respondendo', async () => {
    const r = await comAPergunta();
    const [batata, velho] = [await n.novoAparelho(r.marina, { nome: 'Freezer da batata', tipo: 'gelo' }), await n.novoAparelho(r.marina, { nome: 'Freezer velho', tipo: 'gelo' })];
    await r.marina.ficha(velho, { versao: await n.versaoDoAparelho(r.marina, velho), emUso: false });
    const id = await n.quedaDoServidor(r.t, r.centro, ms('2027-01-26 21:32'), null, r.servidor);

    // Mais de uma hora sem voltar: pergunta assim mesmo, porque o próprio servidor pode ter queimado.
    n.agora('2027-01-26 22:31');
    expect((await r.rafael.nuvem.luz()).perguntas).toEqual([]);
    n.agora('2027-01-26 22:32');
    const [p] = (await r.rafael.nuvem.luz()).perguntas;
    expect(p).toMatchObject({ id, texto: 'O servidor da loja está sem sinal desde terça, 26/01, às 21:32.', aparelhos: [{ id: batata, nome: 'Freezer da batata' }] });

    await n.sinal(r.servidor, ms('2027-01-26 22:33'));
    expect(await n.novaRotina().volta(ms('2027-01-26 22:33'), r.t)).toMatchObject({ voltaram: 1 });
    expect(await recusa(r.rafael.nuvem.responderDaQueda(id, { versao: p.versao + 1, resposta: 'nada_parou' }))).toMatchObject({ status: 409, code: 'QUEDA_MUDOU' });
    const antes = n.trilha.length;
    expect(await r.rafael.nuvem.responderDaQueda(id, { versao: p.versao, resposta: 'nada_parou' })).toEqual({ id, repetido: false, texto: 'Guardado: nenhum aparelho parou.' });
    expect(await r.rafael.nuvem.responderDaQueda(id, { versao: p.versao, resposta: 'nada_parou' })).toEqual({ id, repetido: true, texto: 'Guardado: nenhum aparelho parou.' });
    expect(await recusa(r.marina.nuvem.responderDaQueda(id, { versao: p.versao, resposta: 'nao_foi_luz' }))).toMatchObject({ status: 409, code: 'QUEDA_RESPONDIDA' });
    expect(n.trilha.slice(antes)).toEqual([
      expect.objectContaining({ naTransacao: true, acao: 'respondeu_sobre_a_queda_de_luz', detalhe: expect.objectContaining({ resposta: 'nada_parou', caiuEm: '2027-01-27T00:32:00.000Z' }) }),
    ]);
    expect((await r.rafael.nuvem.luz()).perguntas).toEqual([]);
    // Respondida, a volta dela continua entrando: o caso que se abrir depois mostra as duas horas.
    expect(await gravadas(r.t)).toMatchObject([{ resposta: 'nada_parou', voltou: ms('2027-01-26 22:33') }]);
  });

  it('cada loja vê a sua, e a resposta só leva o que a tela manda', async () => {
    const r = await comAPergunta();
    const outra = await n.rede();
    const id = await n.quedaDoServidor(r.t, r.centro, ms('2027-01-26 21:32'), ms('2027-01-26 21:51'));
    n.agora('2027-01-26 21:55');
    for (const p of [r.paulo, outra.ana]) {
      expect((await p.nuvem.luz()).perguntas).toEqual([]);
      expect(await recusa(p.nuvem.responderDaQueda(id, { versao: 1, resposta: 'nada_parou' }))).toMatchObject({ status: 404, code: 'QUEDA_NAO_ENCONTRADA' });
    }
    expect((await r.ana.nuvem.luz(r.norte)).perguntas).toEqual([]);
    expect((await r.ana.nuvem.luz()).perguntas).toMatchObject([{ id, loja: 'Loja Centro', lojaId: r.centro }]);
    // "Um não ligou" abre o caso: a rota da resposta não a aceita.
    for (const corpo of [{}, { versao: 1 }, { versao: 1, resposta: 'parou' }, { versao: '1', resposta: 'nada_parou' }, { versao: 1, resposta: 'nada_parou', lojaId: r.centro }])
      expect((await recusa(r.marina.nuvem.responderDaQueda(id, corpo))).status).toBe(400);
    expect((await recusa(r.marina.nuvem.responderDaQueda('qualquer', { versao: 1, resposta: 'nada_parou' }))).status).toBe(400);
    expect((await r.marina.nuvem.luz()).perguntas).toHaveLength(1);
  });
});
