import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { HOJE, LojaDeTeste, abrirALoja, codigo, comOMister, novo } from './a-loja-de-teste.teste-spec';
import { semearAsCameras } from './as-cameras-do-desenho.teste-spec';
import { comPerfil, ha, haPouco, oCelular, naHoraDoCaso, semCasos } from './caso-de-teste.teste-spec';
import type { Pronto } from './dados-pelo-mister.service';
import { CasoConferido, PedidoConferido, PerguntaDosDados, lerPerguntaDosDados } from './ditado-na-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DADOS E AS CÂMERAS NA CONVERSA COM O MISTER (CD4), com o banco: a mesma régua de loja e de papel da tela, nenhum nome em resposta nenhuma, e o pedido
// e o caso ditados que só nascem no toque, uma vez só. O que depende do dia usa um `agora` só, também na linha que o banco grava (ERR-2070).

const TELA = 'https://app.exemplo';
const link = (rota: string): string => `${TELA}${rota}`;
const pergunta = (en: Record<string, unknown> = {}): PerguntaDosDados => lerPerguntaDosDados(en);

export function provaDoQueOMisterLe(url: () => string): void {
  describe('na conversa com o Mister', () => {
    let l: LojaDeTeste;
    /** Quem usava o celular da Loja Norte. */
    let caio: string;
    beforeAll(async () => {
      l = await abrirALoja(url());
      caio = await l.equipe('Caio Brandão', l.NORTE);
    });
    afterAll(() => l?.fechar());
    beforeEach(async () => {
      await semCasos(l);
      for (const t of ['dados_pedido', 'cliente']) await l.q(`delete from ${t} where tenant_id in ($1, $2)`, [l.T, l.OUTRA]);
    });
    const perguntar = (u: AuthUser, unidade: string | null, en: Record<string, unknown> = {}, agora = HOJE) => l.peloMister.consultar(u, unidade, pergunta(en), agora);
    /** Pelo Mister, a pessoa chega como o acesso dela, com a marca de onde veio. */
    const peloMister = (u: AuthUser): AuthUser => ({ ...u, origem: 'mister' });
    const quantos = async (tabela: string): Promise<number> => (await l.q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [l.T]))[0].n;

    describe('o que ele responde', () => {
      /** Um caso, três pedidos e as câmeras do desenho, com gente em todo lugar em que cabe um nome. */
      async function aLojaCheia(): Promise<{ caso: string; pedidos: Record<'apagar' | 'copia' | 'gravacao', { id: string; numero: number }> }> {
        await l.cliente('Fabiana Luz', '11988887777');
        const pedidos = {
          apagar: await l.pedidos.criar(l.marina, l.CENTRO, novo({ nome: 'Fabiana Luz', dia: '2027-05-12' }), HOJE),
          copia: await l.pedidos.criar(l.marina, l.CENTRO, novo({ nome: 'Caio Brandão', quem: 'equipe', quer: 'copia', porOnde: 'loja', dia: '2027-05-06' }), HOJE),
          gravacao: await l.pedidos.criar(l.nilo, l.NORTE, novo({ nome: 'Gilda Paz', quer: 'gravacao', porOnde: 'loja', dia: '2027-05-16', gravadoDia: '2027-05-15', gravadoOnde: 'salão' }), HOJE),
        };
        const { id: caso } = await l.casos.abrir(l.nilo, l.NORTE, oCelular({ usavaId: caio, whatsappNele: true }), HOJE);
        await naHoraDoCaso(l, caso, HOJE);
        return { caso, pedidos };
      }
      beforeAll(() => semearAsCameras(l));

      it('nenhuma resposta traz o nome de alguém, para ninguém, em assunto nenhum', async () => {
        const { pedidos } = await aLojaCheia();
        const NOMES = /Fabiana|Caio|Brandão|Gilda|Marina|Nilo|Sônia|Prado|(?<!São )Paulo\b/;
        const perguntas = [
          {}, { assuntoDosDados: 'pedidos' }, { qualPedidoOuCaso: 'Caio Brandão' }, { assuntoDosDados: 'pedidos', qualPedidoOuCaso: String(pedidos.apagar.numero) }, { assuntoDosDados: 'cameras' },
          { lugarDaCamera: 'vestiário' }, { assuntoDosDados: 'vazou' }, { oQueHouve: 'celular' }, { assuntoDosDados: 'guarda' }, { assuntoDosDados: 'copia' },
        ];
        for (const [u, lojas] of [[l.paulo, [null, l.CENTRO, l.NORTE]], [l.sonia, [null]], [comPerfil(l.marina), [l.CENTRO]], [comPerfil(l.nilo), [l.NORTE]]] as const) {
          for (const loja of lojas) {
            for (const p of perguntas) {
              const r = await perguntar(u, loja, p);
              const soDoPresidente = u.categoria !== 'presidente' && ['guarda', 'copia'].includes((p as Record<string, string>).assuntoDosDados);
              expect([p, r.ok]).toEqual([p, !soDoPresidente]);
              expect(JSON.stringify(r.dados)).not.toMatch(NOMES);
              // Nem o telefone, nem o que existe no cadastro.
              expect(semSorteio(r)).not.toMatch(/8888|7777/);
            }
          }
        }
        // O nome serve para achar: a resposta diz o número.
        expect(await perguntar(l.paulo, null, { qualPedidoOuCaso: 'Caio' })).toMatchObject({ dados: { pedidos: [{ pedido: pedidos.copia.numero }] }, rota: `/dados-da-loja?pedido=${pedidos.copia.id}` });
      });

      it('"como estão as câmeras da Loja Norte?": a loja escolhida; sem dizer qual, as duas, e a que mais precisa', async () => {
        const norte = (await perguntar(l.paulo, l.NORTE, { assuntoDosDados: 'cameras' })).dados as any;
        expect(norte).toMatchObject({ daLoja: { loja: 'Loja Norte', comoEstao: 'Tem o que acertar' } });
        expect(norte.lojas).toBeUndefined();
        expect(norte.daLoja.ondeTem.join('\n')).toMatch(/Corredor: .+vestiário.*Tem de virar/);
        expect(norte.daLoja.paraAcertar.length).toBeGreaterThan(1);
        const todas = (await perguntar(l.paulo, null, { assuntoDosDados: 'cameras' })) as any;
        expect(todas.dados.lojas.map((x: any) => x.loja).sort()).toEqual(['Loja Centro', 'Loja Norte']);
        expect([todas.dados.daLoja.loja, todas.rota]).toEqual(['Loja Norte', '/dados-da-loja?parte=cameras']);
      });

      it('no vestiário, não: com o motivo e, na loja certa, a que já pega a porta', async () => {
        const r = (await perguntar(comPerfil(l.nilo), l.NORTE, { lugarDaCamera: 'no vestiário' })) as any;
        expect(r.dados).toMatchObject({ recusado: true, porQue: expect.stringContaining('A Justiça do Trabalho condena') });
        expect(r.dados.aLojaJaTem.join()).toMatch(/^Virar a câmera .*corredor/i);
        // Com as duas lojas, não dá para saber de qual se fala.
        expect((await perguntar(l.paulo, null, { lugarDaCamera: 'vestiário' })).dados).not.toHaveProperty('aLojaJaTem');
      });

      it('quando só o presidente cuida das câmeras, a gerência ouve isso, e o resto continua respondendo', async () => {
        await l.q(`insert into dados_ajuste (tenant_id, gerente_cameras) values ($1, false) on conflict (tenant_id) do update set gerente_cameras = false`, [l.T]);
        const nilo = comPerfil(l.nilo);
        const r = await perguntar(nilo, l.NORTE, { assuntoDosDados: 'cameras' });
        expect(r).toEqual({ ok: false, dados: { erro: expect.stringMatching(/presidente/) }, rota: null, quemPode: 'o presidente' });
        expect((await perguntar(nilo, l.NORTE, { lugarDaCamera: 'vestiário' })).dados).toMatchObject({ recusado: true });
        const resumo = await perguntar(nilo, l.NORTE);
        expect([resumo.ok, 'cameras' in resumo.dados]).toEqual([true, false]);
      });

      it('cada um vê o que vê na tela: a gerência, a parte dela da loja dela; outra empresa, nada; o suporte da DMS não entra', async () => {
        const { caso, pedidos } = await aLojaCheia();
        const numeros = async (u: AuthUser, loja: string | null, en: Record<string, unknown> = { assuntoDosDados: 'pedidos' }) => ((await perguntar(u, loja, en)).dados as any).pedidos.map((p: any) => p.pedido).sort();
        const { apagar, copia, gravacao } = pedidos;
        expect(await numeros(l.paulo, null)).toEqual([apagar.numero, copia.numero, gravacao.numero].sort());
        expect(await numeros(l.paulo, l.NORTE)).toEqual([gravacao.numero]);
        expect(await numeros(l.marina, l.CENTRO)).toEqual([apagar.numero, copia.numero].sort());
        expect(await numeros(l.marina, l.CENTRO, { assuntoDosDados: 'pedidos', qualPedidoOuCaso: String(gravacao.numero) })).toEqual([]);
        // O pedido de apagar já é do presidente: à gerência, nem o que a pessoa quer.
        const daMarina = (await perguntar(l.marina, l.CENTRO, { assuntoDosDados: 'pedidos', qualPedidoOuCaso: String(copia.numero) })) as any;
        expect(daMarina.dados.pedidos[0].aSuaParte).toMatch(/^Ver um documento com foto/);
        expect(daMarina.rota).toBe('/dados-da-loja?parte=pedidos');

        const doPresidente = (await perguntar(l.paulo, null, { assuntoDosDados: 'vazou' })) as any;
        expect(doPresidente).toMatchObject({ rota: `/dados-da-loja?caso=${caso}`, dados: { caso: { oQueHouve: 'Celular furtado, Loja Norte', decisao: 'Falta decidir' } } });
        expect(doPresidente.dados.caso).toHaveProperty('oQueEstavaNele');
        const doNilo = (await perguntar(l.nilo, l.NORTE, { assuntoDosDados: 'vazou' })) as any;
        expect(Object.keys(doNilo.dados.caso).sort()).toEqual(['aLojaSoube', 'caso', 'doPresidente', 'faltam', 'oQueHouve', 'passos']);
        expect((await perguntar(l.marina, l.CENTRO, { assuntoDosDados: 'vazou' })).dados).toMatchObject({ nenhum: 'Nenhum caso esperando.' });

        for (const u of [l.vizinho]) {
          expect(await numeros(u, null)).toEqual([]);
          expect((await perguntar(u, null, { assuntoDosDados: 'vazou' })).dados).toMatchObject({ nenhum: 'Nenhum caso esperando.' });
          expect(((await perguntar(u, null, { assuntoDosDados: 'cameras' })).dados as any).daLoja).toMatchObject({ loja: 'Loja da outra', comoEstao: 'Ninguém disse ainda se a loja tem câmera' });
        }
        for (const u of [l.suporte, { ...l.suporte, categoria: 'suporte' } as AuthUser]) {
          for (const p of [{}, { assuntoDosDados: 'pedidos' }, { assuntoDosDados: 'guarda' }]) expect(await perguntar(u, null, p)).toMatchObject({ ok: false, rota: null });
        }
      });

      it('a folha e a cópia de segurança são do presidente; o motivo e quem pode vão na recusa', async () => {
        for (const assuntoDosDados of ['guarda', 'copia']) {
          const r = await perguntar(comPerfil(l.marina), l.CENTRO, { assuntoDosDados });
          expect(r).toEqual({ ok: false, dados: { erro: expect.stringMatching(/é com o presidente/) }, rota: null, quemPode: 'o presidente' });
        }
        const folha = (await perguntar(l.paulo, null, { assuntoDosDados: 'guarda' })) as any;
        expect(folha.dados.aLojaGuarda.map((x: any) => x.dado)).toContain('Clientes');
        const copias = (await perguntar(l.paulo, null, { assuntoDosDados: 'copia' })) as any;
        expect(copias.dados.copias.map((c: any) => c.loja).sort()).toEqual(['Loja Centro', 'Loja Norte']);
        expect(((await perguntar(l.paulo, l.CENTRO, { assuntoDosDados: 'copia' })).dados as any).copias).toHaveLength(1);
      });

      it('o que acabou há mais de 30 dias só volta pelo número, e só para o presidente', async () => {
        const antigo = await l.pedidos.criar(l.marina, l.CENTRO, novo({ nome: 'Fabiana Luz', dia: '2027-03-01' }), HOJE);
        await l.semTravas(async (c) => void (await c.query(`update dados_pedido set feito_em = $2, feito_dia = '2027-03-05', desfecho = 'desistiu', feito_por_nome = 'Paulo Reis' where id = $1`, [antigo.id, HOJE])));
        const en = { assuntoDosDados: 'pedidos', qualPedidoOuCaso: String(antigo.numero) };
        expect((await perguntar(l.paulo, null, en)).dados).toMatchObject({ pedidos: [{ pedido: antigo.numero }] });
        expect((await perguntar(l.marina, l.CENTRO, en)).dados).toMatchObject({ pedidos: [] });
        expect((await perguntar(l.paulo, null, { assuntoDosDados: 'pedidos' })).dados).toMatchObject({ pedidos: [], nenhum: 'Nenhum pedido esperando.' });
      });

      it('com o banco separado por empresa, responde igual', async () => {
        await aLojaCheia();
        for (const p of [{}, { assuntoDosDados: 'pedidos' }, { assuntoDosDados: 'cameras' }, { assuntoDosDados: 'vazou' }, { assuntoDosDados: 'guarda' }, { assuntoDosDados: 'copia' }]) {
          const separado = await comEmpresaNoBanco(l.T, () => l.comBarreira.peloMister.consultar(l.paulo, null, pergunta(p), HOJE));
          expect(separado).toEqual(await perguntar(l.paulo, null, p));
        }
      });
    });

    describe('o pedido ditado', () => {
      const FALAS = ['a cliente Júlia Campos veio aqui no balcão pedir para apagar os dados dela', 'o telefone dela é (11) 95555-4444'];
      const DA_JULIA = { quem: 'cliente', quer: 'apagar', nome: 'Júlia Campos', porOnde: 'loja', telefone: '11955554444' };
      const preparar = (u: AuthUser, unidade: string | null, d: Record<string, unknown> = {}, falas = FALAS, agora = new Date()) => l.peloMister.prepararPedido(u, unidade, { ...DA_JULIA, ...d }, falas, agora);
      const pronto = async (u: AuthUser, unidade: string | null, d: Record<string, unknown> = {}): Promise<Pronto<PedidoConferido>> => {
        const r = await preparar(u, unidade, d);
        if ('erro' in r) throw new Error(r.erro);
        return r;
      };
      const anotar = (u: AuthUser, p: Pronto<PedidoConferido>, chave: string = randomUUID()) => l.peloMister.anotarPedido(peloMister(u), p.lojaId, p.ditado, chave, link);

      it('preparar não grava nada: mostra o que vai ser anotado, na loja certa', async () => {
        const p = await pronto(l.marina, l.CENTRO);
        expect(p).toMatchObject({ lojaId: l.CENTRO, titulo: 'Anotar um pedido sobre dados (Loja Centro)', ditado: { nome: 'Júlia Campos', quer: 'apagar' } });
        expect(p.linhas.join()).toContain('Júlia Campos');
        expect(p.semNome.join()).not.toMatch(/Júlia|Campos/);
        expect([await quantos('dados_pedido'), await quantos('dados_ajuste')]).toEqual([0, 0]);
      });

      it('falta alguma coisa: volta o que perguntar, com o motivo da tela', async () => {
        expect(await preparar(l.paulo, null)).toEqual({ erro: 'Falta saber de qual loja. Pergunte e mande o nome em loja.' });
        expect(await preparar(l.marina, l.CENTRO, { nome: 'Bruna Teles' })).toMatchObject({ erro: expect.stringContaining('o que foi dito nesta conversa') });
        const futuro = { dia: ha(-3 * 24 * 60).dia };
        expect(await preparar(l.marina, l.CENTRO, futuro)).toEqual({ erro: 'O dia do pedido vai de um ano atrás até hoje.' });
        expect(await preparar(l.marina, l.CENTRO, { telefone: '11955553333' })).toMatchObject({ erro: expect.stringContaining('o que foi dito nesta conversa') });
        expect(await preparar(l.suporte, l.CENTRO)).toMatchObject({ erro: expect.any(String) });
        expect(await quantos('dados_pedido')).toBe(0);
      });

      it('o toque anota uma vez só, pelo serviço da tela, e a auditoria diz que foi pelo Mister', async () => {
        const p = await pronto(l.marina, l.CENTRO);
        const chave = randomUUID();
        const texto = await anotar(l.marina, p, chave);
        const [pedido] = await l.q(`select * from dados_pedido where tenant_id = $1`, [l.T]);
        // Quem pediu está na loja: a parte da gerência é ver o documento.
        expect(texto).toMatch(new RegExp(`^Pedido nº ${pedido.numero} anotado\\. A sua parte: ver um documento com foto da pessoa\\. Na loja, sem tirar foto\\. Até .+\\. O resto é com o presidente\\.\\n\\n`));
        expect(texto.endsWith(`Está em Configurações › Dados e câmeras: ${TELA}/dados-da-loja?parte=pedidos`)).toBe(true);
        expect(texto).not.toMatch(/Júlia|Campos|5555/);
        expect(pedido).toMatchObject({ unidade_id: l.CENTRO, nome: 'Júlia Campos', quem: 'cliente', quer: 'apagar', por_onde: 'loja', criado_por: l.marina.colaboradorId, criado_por_nome: 'Marina Alves', chave });
        const trilha = await l.q(`select origem, actor_id from audit_log where tenant_id = $1 and entidade_id = $2`, [l.T, pedido.id]);
        expect(trilha).toEqual([{ origem: 'mister', actor_id: l.marina.colaboradorId }]);
        // O segundo toque do mesmo botão.
        expect(await anotar(l.marina, p, chave)).toBe(texto);
        expect(await quantos('dados_pedido')).toBe(1);
      });

      it('ao presidente, o que falta e o link que abre o pedido; ninguém ouve se a pessoa tem cadastro', async () => {
        await l.cliente('Júlia Campos', '11955554444');
        const texto = await anotar(l.paulo, await pronto(l.paulo, l.NORTE));
        const [pedido] = await l.q(`select id, numero, cliente_id from dados_pedido where tenant_id = $1`, [l.T]);
        expect(pedido.cliente_id).not.toBeNull();
        expect(texto).toMatch(new RegExp(`^Pedido nº ${pedido.numero} anotado\\. Falta conferir quem é\\.[^]*\\?pedido=${pedido.id}$`));
        expect(texto).not.toMatch(/cadastro|achei|cliente|Júlia/i);
      });

      it('a pessoa que já tem o mesmo pedido aberto: a recusa é a da tela, e nada nasce', async () => {
        await l.cliente('Júlia Campos', '11955554444');
        const p = await pronto(l.paulo, l.CENTRO);
        await anotar(l.paulo, p);
        await expect(anotar(l.paulo, p)).rejects.toMatchObject(codigo('JA_ABERTO'));
        expect(await quantos('dados_pedido')).toBe(1);
      });

      it('já gravado, se a leitura de depois falhar, a pessoa ouve o número, e nunca que "não deu"', async () => {
        const p = await pronto(l.paulo, l.CENTRO);
        const cai = { execute: async () => Promise.reject(Object.assign(new Error('conexão caiu'), { code: '57P01' })) };
        const s = l.peloMister;
        const semLer = Object.assign(Object.create(Object.getPrototypeOf(s)), s, { db: cai });
        const aviso = jest.spyOn(semLer.log, 'warn').mockImplementation(() => undefined);
        const texto = await semLer.anotarPedido(peloMister(l.paulo), p.lojaId, p.ditado, randomUUID(), link);
        const [pedido] = await l.q(`select id, numero from dados_pedido where tenant_id = $1`, [l.T]);
        expect(texto).toBe(`Pedido nº ${pedido.numero} anotado. Está em Configurações › Dados e câmeras: ${TELA}/dados-da-loja?pedido=${pedido.id}`);
        expect(aviso.mock.calls.flat().join()).toMatch(/57P01/);
        expect(aviso.mock.calls.flat().join()).not.toMatch(/Júlia|conexão caiu/);
        aviso.mockRestore();
      });
    });

    describe('o caso ditado', () => {
      const FALAS = ['roubaram o celular do caixa, quem usava era o Caio Brandão', 'foi agora há pouco'];
      const DO_CELULAR = { oQueHouve: 'celular', comoSumiu: 'furtado', quemUsava: 'Caio Brandão', whatsappNele: 'sim' };
      const preparar = (u: AuthUser, unidade: string | null, d: Record<string, unknown> = {}, falas = FALAS, agora = new Date()) => l.peloMister.prepararCaso(u, unidade, { ...DO_CELULAR, ...d }, falas, agora);
      const pronto = async (u: AuthUser, unidade: string | null, d: Record<string, unknown> = {}): Promise<Pronto<CasoConferido>> => {
        const r = await preparar(u, unidade, d);
        if ('erro' in r) throw new Error(r.erro);
        return r;
      };
      const abrir = (u: AuthUser, p: Pronto<CasoConferido>, chave: string = randomUUID()) => l.peloMister.abrirCaso(peloMister(u), p.lojaId, p.ditado, chave, link);

      it('preparar mostra os fatos e não grava nada; o toque abre o caso com quem usava e a hora em que a loja soube', async () => {
        const p = await pronto(l.nilo, l.NORTE);
        expect(p).toMatchObject({ lojaId: l.NORTE, titulo: 'Abrir o caso: celular furtado (Loja Norte)', ditado: { usava: { id: caio }, soubeAgora: true } });
        expect(p.semNome.join()).not.toMatch(/Caio|Brandão/);
        expect(await quantos('dados_caso')).toBe(0);

        const chave = randomUUID();
        const texto = await abrir(l.nilo, p, chave);
        const [c] = await l.q(`select * from dados_caso where tenant_id = $1`, [l.T]);
        expect(c).toMatchObject({ unidade_id: l.NORTE, o_que: 'aparelho', aparelho: 'celular', como: 'furtado', usava_id: caio, whatsapp_nele: true, descricao: null, criado_por: l.nilo.colaboradorId, chave });
        expect(texto).toMatch(new RegExp(`^Caso nº ${c.numero} aberto: celular furtado, Loja Norte\\.`));
        expect(texto).toMatch(new RegExp(`\\?caso=${c.id}$`));
        expect(texto).toContain('1. Tirar o Regem do aparelho (só quem usava o aparelho ou o presidente tira).');
        // Sem o Mister ligado na empresa, ninguém promete o aviso.
        expect(texto).toContain('O presidente não recebe este aviso pelo Mister. Fale com ele agora.');
        expect(texto).not.toMatch(/Caio|Brandão|dia seguro|advogado/);
        expect((await l.q(`select origem from audit_log where tenant_id = $1 and entidade_id = $2`, [l.T, c.id]))[0].origem).toBe('mister');

        // O segundo toque é o mesmo caso.
        expect(await abrir(l.nilo, p, chave)).toBe(texto);
        expect(await quantos('dados_caso')).toBe(1);
      });

      it('com o Mister ligado e o presidente nele, diz que ele é avisado', async () => {
        await comOMister(l, [l.paulo], '551199990010', async () => {
          expect(await abrir(l.nilo, await pronto(l.nilo, l.NORTE))).toContain('O Mister avisa o presidente.');
        });
        await l.q(`delete from modulo_ativacao where tenant_id = $1 and modulo = 'mister'`, [l.T]);
        await l.q(`delete from mister_vinculo where tenant_id = $1`, [l.T]);
      });

      it('ao presidente, também os dois dias e a DMS', async () => {
        const texto = await abrir(l.paulo, await pronto(l.paulo, l.NORTE));
        expect(texto).toMatch(/Se for avisar as pessoas, o dia seguro é .+, e o último é .+\. Quem decide é você, com o advogado\. Avise também a DMS/);
      });

      it('o mesmo sumiço contado de novo não vira dois casos: nem na proposta, nem no toque de outra pessoa', async () => {
        const [doNilo, doPaulo] = [await pronto(l.nilo, l.NORTE), await pronto(l.paulo, l.NORTE)];
        await abrir(l.nilo, doNilo);
        const [{ numero }] = await l.q(`select numero from dados_caso where tenant_id = $1`, [l.T]);
        expect(await preparar(l.nilo, l.NORTE)).toMatchObject({ erro: expect.stringContaining(`O caso nº ${numero}, desta loja, já está aberto`) });
        await expect(abrir(l.paulo, doPaulo)).rejects.toMatchObject(codigo('JA_ABERTO'));
        expect(await quantos('dados_caso')).toBe(1);
        // Outro aparelho, ou a outra loja, é outro caso.
        expect(await preparar(l.nilo, l.NORTE, { oQueHouve: 'tablet' })).toMatchObject({ titulo: 'Abrir o caso: tablet furtado (Loja Norte)' });
        expect(await preparar(l.paulo, l.CENTRO)).toMatchObject({ lojaId: l.CENTRO });
        // E o de três dias atrás já não é este.
        await l.semTravas(async (c) => void (await c.query(`update dados_caso set criado_em = now() - interval '3 days' where tenant_id = $1`, [l.T])));
        expect(await preparar(l.nilo, l.NORTE)).toMatchObject({ lojaId: l.NORTE });
      });

      it('falta alguma coisa, ou a hora não fecha: a recusa vem antes do botão', async () => {
        expect(await preparar(l.paulo, null)).toEqual({ erro: 'Falta saber de qual loja. Pergunte e mande o nome em loja.' });
        // Quem é de outra loja, a gerência não vê; o presidente escolhe qualquer um da empresa.
        expect(await preparar(l.marina, l.CENTRO)).toMatchObject({ erro: expect.stringContaining('Não achei essa pessoa') });
        expect(await preparar(l.paulo, l.CENTRO)).toMatchObject({ lojaId: l.CENTRO });
        const [foi, soube] = [ha(24 * 60), ha(26 * 60)];
        const antes = { aconteceuNoDia: foi.dia, aconteceuAsHoras: foi.hora, soubeNoDia: soube.dia, soubeAsHoras: soube.hora };
        const r = (await preparar(l.nilo, l.NORTE, antes)) as { erro: string };
        expect(r.erro).toBe('O que houve veio antes de a loja saber. Confira o dia e a hora.');
        expect(await quantos('dados_caso')).toBe(0);
      });

      it('o que aconteceu e quando a loja soube vão para o relógio dela', async () => {
        const [foi, soube] = [ha(26 * 60), ha(24 * 60)];
        await abrir(l.nilo, await pronto(l.nilo, l.NORTE, { aconteceuNoDia: foi.dia, aconteceuAsHoras: foi.hora, soubeNoDia: soube.dia, soubeAsHoras: soube.hora, quemUsava: 'nao_sei' }));
        const [c] = await l.q(`select foi_em, soube_em, usava_id from dados_caso where tenant_id = $1`, [l.T]);
        const horas = (new Date(c.soube_em).getTime() - new Date(c.foi_em).getTime()) / 3_600_000;
        expect([Math.round(horas), c.usava_id]).toEqual([2, null]);
      });

      it('a pergunta "e o celular?" acha o caso que acabou de nascer', async () => {
        const { id, numero } = await l.casos.abrir(l.nilo, l.NORTE, haPouco({ usavaId: caio }));
        const r = (await perguntar(l.nilo, l.NORTE, { oQueHouve: 'celular' }, new Date())) as any;
        expect([r.dados.caso.caso, r.rota]).toEqual([numero, `/dados-da-loja?caso=${id}`]);
        // De outra coisa, ainda não há caso: vão os passos de agora.
        expect((await perguntar(l.nilo, l.NORTE, { oQueHouve: 'whatsapp_clonado' }, new Date())).dados).toHaveProperty('facaAgora');
      });
    });

    it('o que não é dado de ninguém responde também antes do PIN da sessão; o resto, não', () => {
      expect(l.peloMister.semDados(pergunta({ oQueHouve: 'celular' }))).toMatchObject({ ok: true, dados: { facaAgora: expect.any(Array) }, rota: '/dados-da-loja?parte=vazou' });
      expect(l.peloMister.semDados(pergunta({ lugarDaCamera: 'banheiro' }))).toMatchObject({ dados: { recusado: true } });
      for (const p of [{}, { assuntoDosDados: 'pedidos' }, { assuntoDosDados: 'cameras' }, { assuntoDosDados: 'vazou' }, { assuntoDosDados: 'copia' }]) expect(l.peloMister.semDados(pergunta(p))).toBeNull();
    });
  });
}
