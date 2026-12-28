// O QUE A AGENDA DIZ AO MISTER contra Postgres de verdade (fase M1): é o que a tela mostra no mesmo instante, só das lojas que ligaram o
// lembrete, sem valor em reais e sem reler a venda a cada minuto. A mensagem, a hora e o limite são provados do lado do Mister.
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { diaDito } from '../cozinha/cozinha-textos';
import { type ManutencaoNaHora, ManutencaoParaAvisarService } from './manutencao-para-avisar.service';
import { maiuscula } from './manutencao-textos';
import { abrirAManutencao, type ManutencaoDeTeste, type PessoaDaManutencao } from './manutencao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('manutencao-para-avisar-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const GORDURA = { chave: 'gordura', empresa: true, origem: 'referencia', prazoN: 90, prazoUnidade: 'dia' };

descrever('o que a agenda da manutenção diz ao Mister (Postgres)', () => {
  let m: ManutencaoDeTeste;
  let paraAvisar: ManutencaoParaAvisarService;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como a nuvem
    m = await abrirAManutencao(URL_PG!);
    await m.comOsPapeis();
  });
  afterAll(() => m?.fechar());
  beforeEach(() => {
    m.noServidorDa(null);
    m.agora('2027-01-19 10:40'); // terça
    paraAvisar = new ManutencaoParaAvisarService(m.db);
  });

  const naHora = async (empresas: string[] | null): Promise<ManutencaoNaHora[]> => (await paraAvisar.ler(empresas, Date.now())).naHora;
  const quais = (l: readonly ManutencaoNaHora[]): string[] => l.map((s) => `${s.loja}: ${s.nome}, ${s.situacao}, ${s.proxima}`).sort();
  const lembrar = (p: PessoaDaManutencao, lojaId: string, mais: any = {}) => m.mudarOsAjustes(p, { lojaId, lembrar: true, ...mais });

  it('é o que a agenda e Tarefas mostram, no mesmo instante: a situação, a data, o prazo e a origem', async () => {
    const { t, centro, norte, ana, marina, paulo, rafael } = await m.rede();
    const ultimas = ['2026-07-31', '2026-08-31', '2026-11-30', '2026-12-31', '2027-01-05', '2027-01-18'];
    let n = 0;
    for (const p of [marina, paulo])
      for (const [prazoN, prazoUnidade] of [[1, 'dia'], [7, 'dia'], [15, 'dia'], [90, 'dia'], [1, 'mes'], [6, 'mes'], [12, 'mes']] as const)
        for (const quem of [{ empresa: false }, { empresa: true }, { empresa: true, folga: 1 }, { empresa: true, folga: 90 }]) {
          const id = await m.novoServico(p, { chave: 'outro', nome: `Serviço ${++n}`, que: 'Revisar', origem: n % 3 ? 'manual' : 'loja', prazoN, prazoUnidade, ultimaEm: ultimas[n % ultimas.length], ...quem });
          // Em parte deles, a última vez é uma anotação; em outra, a anotação foi desfeita e vale o que o cadastro dizia.
          if (n % 4 > 1) {
            const { id: registroId } = await m.anotar(p, 'feito', id, { dia: n % 5 ? '2027-01-19' : '2027-01-12' });
            if (n % 4 === 3) await m.anotar(p, 'desfazer', id, { registroId, motivo: 'Engano' });
          }
        }
    await lembrar(ana, centro, { folgaEquipe: 7 });
    await lembrar(ana, norte, { folgaEquipe: 1 });
    const vistas = { hora: 0, atrasada: 0, dia: 0 } as Record<string, number>;
    for (const quando of ['2027-01-19 23:50', '2027-01-20 00:05', '2027-01-31 09:00', '2027-02-28 12:00', '2027-03-01 12:00', '2027-04-18 10:00', '2027-06-30 10:00', '2027-07-31 22:00', '2027-12-31 23:59', '2028-02-29 08:00']) {
      m.agora(quando);
      const { servicos } = await ana.agenda();
      for (const s of servicos) vistas[s.situacao]++;
      const daTela = servicos.filter((s: any) => ['hora', 'atrasada'].includes(s.situacao)).map((s: any) => [s.id, s.loja, s.nome, s.que, s.situacao, s.proxima, s.cada, s.origem].join('|'));
      const doAviso = (await naHora([t])).map((s) => [s.servicoId, s.loja, s.nome, s.que, s.situacao, maiuscula(diaDito(s.proxima, s.hoje)), s.cada, s.origem].join('|'));
      expect([quando, doAviso.sort()]).toEqual([quando, daTela.sort()]);
      const doTurno = (await rafael.turno()).itens.map((i: any) => `${i.nome}|${i.situacao}`);
      expect([quando, (await naHora([t])).filter((s) => s.lojaId === centro).map((s) => `${s.nome}|${s.situacao}`).sort()]).toEqual([quando, doTurno.sort()]);
    }
    // Os três casos apareceram, e bastante: a comparação não passou por falta de caso.
    expect(Math.min(vistas.hora, vistas.atrasada, vistas.dia)).toBeGreaterThan(20);
  });

  it('só da loja que ligou o lembrete, e só o que está em uso, na loja e na empresa que existem', async () => {
    const { t, centro, norte, ana, marina, paulo } = await m.rede();
    const outra = await m.rede();
    for (const p of [marina, paulo, outra.marina]) await m.novoServico(p, { ...GORDURA, ultimaEm: '2026-10-24' });
    const freezer = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
    await m.novoServico(marina, { chave: 'degelo', aparelhoId: freezer, origem: 'manual', prazoN: 1, prazoUnidade: 'mes', ultimaEm: '2026-12-10' });
    expect(await naHora([t, outra.t])).toEqual([]);

    await lembrar(ana, centro);
    await lembrar(outra.ana, outra.centro);
    const doCentro = ['Loja Centro: Caixa de gordura, hora, 2027-01-22', 'Loja Centro: Freezer, atrasada, 2027-01-10'];
    expect(quais(await naHora([t]))).toEqual(doCentro);
    // Sem as empresas, de todas: cada linha com a empresa e a loja dela.
    const deTodas = (await naHora(null)).filter((s) => [t, outra.t].includes(s.tenantId));
    expect(deTodas.map((s) => [s.tenantId, s.lojaId, s.nome].join()).sort()).toEqual([[t, centro, 'Caixa de gordura'].join(), [t, centro, 'Freezer'].join(), [outra.t, outra.centro, 'Caixa de gordura'].join()].sort());

    // O aparelho fora de uso leva as dele; o serviço tirado da agenda sai; voltando, volta.
    await marina.ficha(freezer, { versao: await m.versaoDoAparelho(marina, freezer), emUso: false });
    expect(quais(await naHora([t]))).toEqual([doCentro[0]]);
    await marina.ficha(freezer, { versao: await m.versaoDoAparelho(marina, freezer), emUso: true });
    const [gordura] = (await naHora([t])).filter((s) => s.nome === 'Caixa de gordura');
    await marina.mudar(gordura.servicoId, { versao: await m.versaoDoServico(marina, gordura.servicoId), emUso: false });
    expect(quais(await naHora([t]))).toEqual([doCentro[1]]);

    await lembrar(ana, norte);
    expect(quais(await naHora([t]))).toEqual([doCentro[1], 'Loja Norte: Caixa de gordura, hora, 2027-01-22']);
    await m.q(`update unidade set deleted_at = now() where id = $1`, [norte]);
    expect(quais(await naHora([t]))).toEqual([doCentro[1]]);
    await m.q(`update empresa set deleted_at = now() where id = $1`, [t]);
    expect(await naHora([t])).toEqual([]);
    expect(quais(await naHora([outra.t]))).toEqual([doCentro[0]]);
  });

  it('feito, sai; desfeito, volta com a mesma identidade; feito de novo, é outro episódio', async () => {
    const { t, centro, ana, marina } = await m.rede();
    const id = await m.novoServico(marina, { ...GORDURA, ultimaEm: '2026-10-24' });
    await lembrar(ana, centro);
    const [antes] = await naHora([t]);
    expect(antes).toEqual({
      tenantId: t, lojaId: centro, loja: 'Loja Centro', fuso: 'America/Sao_Paulo', servicoId: id, nome: 'Caixa de gordura', que: 'Limpeza', situacao: 'hora',
      proxima: '2027-01-22', hoje: '2027-01-19', empresa: true, quandoEncher: false, cada: 'A cada 90 dias', origem: 'Referência dos bombeiros do Rio',
      ciclo: '2026-10-24', episodio: '2027-01-22',
    });
    const { id: registroId } = await m.anotar(marina, 'feito', id, { dia: '2027-01-19', valorCentavos: 98_765_432 });
    expect(await naHora([t])).toEqual([]);
    await m.anotar(marina, 'desfazer', id, { registroId, motivo: 'Não vieram' });
    expect(await naHora([t])).toEqual([antes]);
    await m.anotar(marina, 'feito', id, { dia: '2027-01-18', valorCentavos: 98_765_432 });
    m.agora('2027-04-10 10:00');
    const [depois] = await naHora([t]);
    expect([depois.ciclo, depois.episodio, depois.situacao]).toEqual(['2027-01-18', '2027-04-18', 'hora']);
    // Quanto custou não sai daqui, nem para quem vê (MT-13).
    expect(semSorteio(JSON.stringify([antes, depois]))).not.toMatch(/987|654|valor|R\$/i);
  });

  it('o dia é o de cada loja: a mais a leste já virou, a mais a oeste ainda não', async () => {
    const { t, centro, norte, ana, marina, paulo } = await m.rede();
    await m.q(`update unidade set timezone = 'America/Noronha' where id = $1`, [centro]);
    await m.q(`update unidade set timezone = 'America/Rio_Branco' where id = $1`, [norte]);
    for (const p of [marina, paulo]) {
      await m.novoServico(p, { chave: 'outro', nome: 'Forno', que: 'Revisar', empresa: false, origem: 'loja', prazoN: 15, prazoUnidade: 'dia', ultimaEm: '2027-01-04' });
      await m.novoServico(p, { chave: 'outro', nome: 'Coifa', que: 'Revisar', empresa: true, folga: 1, origem: 'loja', prazoN: 15, prazoUnidade: 'dia', ultimaEm: '2027-01-06' });
    }
    for (const loja of [centro, norte]) await lembrar(ana, loja, { folgaEquipe: 1 });
    // 23:30 de terça, 19/01, em Brasília: 00:30 de quarta em Noronha, 21:30 de terça no Acre.
    m.agora('2027-01-19 23:30');
    expect(quais(await naHora([t]))).toEqual(['Loja Centro: Coifa, hora, 2027-01-21', 'Loja Centro: Forno, atrasada, 2027-01-19', 'Loja Norte: Forno, hora, 2027-01-19']);
  });

  describe('o que enche pela venda', () => {
    /** Uma loja que mede o óleo da fritadeira: 0,05 litro por porção, e 280 porções nos 14 dias até 18/01, 1 litro por dia. */
    async function comAVenda() {
      const rede = await m.rede();
      const { t, centro, ana, marina, rafael } = rede;
      const produto = await m.id(`insert into produto (tenant_id, unidade_id, nome) values ($1, null, 'Batata frita') returning id`, [t]);
      const insumo = await m.id(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, null, 'Óleo de soja', 'L') returning id`, [t]);
      const vender = async (dia: string, quantidade: number) => {
        const comanda = await m.id(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', 50, $3) returning id`, [t, centro, `${dia}T20:00:00-03:00`]);
        await m.q(`insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, 'X', $4, 10)`, [t, comanda, produto, quantidade]);
      };
      m.agora('2027-01-02 09:00');
      const oleo = await m.novoServico(marina, { chave: 'oleo', empresa: true, cabe: 50, tem: 28 });
      await m.equipar(marina.naCozinha, 'Geladeira', 'frio');
      await m.ligar(marina.naCozinha);
      await m.mudar(marina.naCozinha, { oleoProdutos: [produto], oleoInsumoId: insumo });
      await rafael.naCozinha.oleo({ tipo: 'trocou' });
      await vender('2027-01-04', 100);
      m.agora('2027-01-05 09:00');
      await rafael.naCozinha.oleo({ tipo: 'trocou', quantidade: 5, unidade: 'L' });
      await vender('2027-01-10', 180);
      m.agora('2027-01-18 12:00');
      await lembrar(ana, centro);
      return { ...rede, oleo, vender };
    }

    it('a data é a da tela e muda com a venda; o que identifica o episódio é o que a loja informou', async () => {
      const { t, marina, oleo } = await comAVenda();
      // Tinha 28 em 02/01 e cabem 50, a 1 litro por dia: 24/01, com 7 dias de folga.
      const [s] = await naHora([t]);
      expect(s).toMatchObject({ servicoId: oleo, situacao: 'hora', proxima: '2027-01-24', cada: 'Quando encher', origem: 'Pela venda de fritura', ciclo: '', episodio: '2027-01-02-28-50-venda' });
      expect((await marina.agenda()).servicos[0]).toMatchObject({ situacao: 'hora', proxima: 'Domingo, 24/01', origem: 'Pela venda de fritura' });
      // No dia seguinte os 14 dias andam: a venda de 04/01 sai, o litro por dia vira 0,64, e a data vai para a frente. O episódio é o mesmo.
      m.agora('2027-01-19 12:00');
      expect(await naHora([t])).toEqual([]);
      expect((await marina.agenda()).servicos[0]).toMatchObject({ situacao: 'dia', proxima: 'Sexta, 05/02' });
      m.agora('2027-01-27 12:00');
      await marina.mudar(oleo, { versao: await m.versaoDoServico(marina, oleo), porDia: 2 });
      expect((await naHora([t])).map((x) => [x.situacao, x.proxima, x.origem, x.episodio])).toEqual([['atrasada', '2027-01-13', 'Pelo que a loja informou', '2027-01-02-28-50-2']]);
      // A coleta esvazia: 25 dias até encher de novo, e outro episódio.
      await m.anotar(marina, 'feito', oleo, { dia: '2027-01-27' });
      expect(await naHora([t])).toEqual([]);
      m.agora('2027-02-15 12:00');
      expect((await naHora([t])).map((x) => [x.situacao, x.proxima, x.ciclo, x.episodio])).toEqual([['hora', '2027-02-21', '2027-01-27', '2027-01-27-0-50-2']]);
    });

    it('a média vale por uma hora e no mesmo dia: de minuto em minuto, uma consulta só', async () => {
      const { t, vender } = await comAVenda();
      const consultas = (quando: string): Promise<number> => {
        m.agora(quando);
        return m.contar(() => naHora([t]));
      };
      const primeira = await consultas('2027-01-18 12:00');
      expect(primeira).toBeGreaterThan(1);
      expect([await consultas('2027-01-18 12:01'), await consultas('2027-01-18 12:59')]).toEqual([1, 1]);
      expect([await consultas('2027-01-18 13:00'), await consultas('2027-01-18 23:58')]).toEqual([primeira, primeira]);
      // Virou o dia: a média de ontem não serve, mesmo com menos de uma hora. Vendeu tanto no dia 18 que já encheu.
      await vender('2027-01-18', 1_400);
      expect(await consultas('2027-01-19 00:02')).toBe(primeira);
      expect((await naHora([t]))[0]).toMatchObject({ situacao: 'atrasada' });
    });

    it('sem conseguir ler a venda, diz que não sabe daquele, e os outros seguem', async () => {
      const { t, centro, marina, oleo } = await comAVenda();
      await m.novoServico(marina, { ...GORDURA, ultimaEm: '2026-10-24' });
      const caiu = await m.semLer('comanda_item', () => paraAvisar.ler([t], Date.now()));
      expect([quais(caiu.naHora), caiu.naoLidos]).toEqual([['Loja Centro: Caixa de gordura, hora, 2027-01-22'], [{ tenantId: t, lojaId: centro, servicoId: oleo }]]);
      // Na volta seguinte, com o banco de volta, ele está lá: o que falhou não fica guardado.
      const { naHora: todos, naoLidos } = await paraAvisar.ler([t], Date.now());
      expect([quais(todos), naoLidos]).toEqual([['Loja Centro: Caixa de gordura, hora, 2027-01-22', 'Loja Centro: Óleo usado, hora, 2027-01-24'], []]);
    });
  });
});
