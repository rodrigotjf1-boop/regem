import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO, somarDias } from '../../common/data';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { abrirALoja, insere, type LojaDeTeste } from '../dados-da-loja/a-loja-de-teste.teste-spec';
import { semCasos } from '../dados-da-loja/caso-de-teste.teste-spec';
import { DadosPeloMisterService } from '../dados-da-loja/dados-pelo-mister.service';
import type { MudarCamerasDto } from '../dados-da-loja/dto/cameras.dto';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import { NA_AUDITORIA_DOS_DADOS, TEXTOS_DOS_DADOS_NO_MISTER as T } from './mister-acoes-dados';
import { MisterAcoesService } from './mister-acoes.service';
import { MisterDadosService } from './mister-dados.service';
import type { QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, SESSAO_PEDE_PIN } from './mister-ferramentas.service';
import { TEXTOS_DA_PROPOSTA, TEXTOS_DA_SESSAO } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DADOS E AS CÂMERAS NO MISTER, COM O BANCO (fase CD4): da ferramenta que a IA chama ao toque no botão, com as propostas, as ações e a área de verdade.
// De mentira, só o WhatsApp: guarda o que sairia. Quem roda é a `dados-da-loja-pg.spec.ts`, que já tem o banco da nuvem montado (ERR-451).
//
// Aqui vale o que a conversa acrescenta: a loja pelo nome, o PIN da sessão, quem pode apertar o botão, e o nome que só aparece na mensagem com os botões e
// sai da proposta quando ela acaba. As contas e as recusas da área estão em `pelo-mister-pg.teste-spec.ts`. O relógio é o de verdade (ERR-2070).

const TELA = 'https://app.exemplo';
const NOMES = /Júlia|Campos|Bruna|Teles|Caio|Brandão|Marina|Nilo|(?<!São )Paulo\b/;

type Botao = { id: string; titulo: string };
interface Mensagem { texto: string; botoes?: Botao[]; memoria?: string; link?: { url: string } }
const textos = (l: readonly Mensagem[]): string[] => l.map((d) => d.texto);

export function provaDosDadosNoMister(url: () => string): void {
  describe('do pedido ditado ao botão do Mister', () => {
    let l: LojaDeTeste;
    let ferramentas: MisterFerramentasService;
    let propostas: MisterPropostasService;
    let acoes: MisterAcoesService;
    let dados: MisterDadosService;
    let appDeAntes: string | undefined;
    const ditas: (Mensagem & { para: string })[] = [];
    const telefones = new Map<string, string>();
    const donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
    const executando = new Set<Promise<unknown>>();
    /** Como a conversa está: a conexão do número do Mister e se a área responde neste servidor. */
    const agora = { provedor: 'oficial', comAArea: true };

    const telefoneDe = (u: AuthUser): string => telefones.get(u.colaboradorId)!;
    const ligarAoMister = async (u: AuthUser): Promise<void> => {
      telefones.set(u.colaboradorId, `5500011122${String(telefones.size).padStart(3, '0')}`);
      await insere(l.pool, 'mister_vinculo', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, telefone: telefoneDe(u), ligado_em: new Date(Date.now() - 60_000) });
    };

    beforeAll(async () => {
      appDeAntes = process.env.APP_URL;
      process.env.APP_URL = TELA;
      l = await abrirALoja(url());
      const numero: any = {
        semJanela: async () => false,
        ler: async () => ({ ligado: true, provedor: agora.provedor }),
        enviar: async (para: string, m: Mensagem) => void ditas.push({ para, ...m }),
        enviarModelo: async () => undefined,
      };
      const entrada: any = {
        registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void donos.set(prefixo, f),
        registrarDocumento: () => undefined, registrarMidia: () => undefined, registrarToque: () => undefined, dizerFotosParadas: async () => undefined, misterParado: async () => false,
      };
      const modulos: any = { ativo: async () => true };
      const moduleRef: any = {
        get: (peca: unknown) => {
          if (peca !== DadosPeloMisterService || !agora.comAArea) throw new Error('não está neste servidor');
          return l.peloMister;
        },
      };
      const auditoria = new AuditoriaService(l.db);
      ferramentas = new (MisterFerramentasService as any)(l.db, modulos, ...Array(9).fill({}));
      propostas = new MisterPropostasService(l.db, numero, entrada, undefined, auditoria, modulos);
      // A execução corre depois da resposta ao toque: o teste espera por ela.
      const executar = propostas.executar.bind(propostas);
      propostas.executar = (id) => {
        const tarefa = executar(id);
        executando.add(tarefa);
        void tarefa.catch(() => undefined).finally(() => executando.delete(tarefa));
        return tarefa;
      };
      dados = new MisterDadosService(l.db, ferramentas, moduleRef);
      // As ações têm 28 peças, e a dos dados é a última; aqui, só as que esta parte usa.
      acoes = new (MisterAcoesService as any)(l.db, ferramentas, propostas, numero, undefined, undefined, auditoria, ...Array(20).fill(undefined), dados);
      for (const s of [propostas, dados, acoes]) s.onModuleInit();

      for (const u of [l.paulo, l.marina, l.nilo, l.vizinho]) await ligarAoMister(u);
      await l.equipe('Caio Brandão', l.NORTE);
      const daLoja = (lojaId: string, d: Partial<MudarCamerasDto> = {}): MudarCamerasDto => ({
        lojaId, versao: 0, tem: true, cameras: [{ lugar: 'salao', mostra: 'Mesas', pegaPorta: false }], quem: [{ papel: 'equipe', colaboradorId: l.marina.colaboradorId }],
        placas: [{ lugar: 'entrada', postaEm: somarDias(hojeISO(), -30) }], guardaDias: 30, som: false, avisoDocumentoId: null, ...d,
      });
      await l.cameras.mudar(l.paulo, null, daLoja(l.CENTRO));
      await l.cameras.mudar(l.paulo, null, daLoja(l.NORTE, { cameras: [{ lugar: 'corredor', mostra: 'Pega a porta do vestiário', pegaPorta: false }] }));
    });
    afterAll(async () => {
      if (appDeAntes === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = appDeAntes;
      await l?.fechar();
    });
    beforeEach(async () => {
      Object.assign(agora, { provedor: 'oficial', comAArea: true });
      ditas.length = 0;
      await semCasos(l);
      for (const t of ['mister_proposta', 'mister_conversa_config', 'dados_pedido', 'cliente']) await l.q(`delete from ${t} where tenant_id in ($1, $2)`, [l.T, l.OUTRA]);
      await l.q(`update mister_vinculo set pin_ate = null where tenant_id = $1`, [l.T]);
    });
    afterEach(() => jest.restoreAllMocks());

    // ── o que a IA e a pessoa fazem ──
    const chama = async (u: AuthUser, ferramenta: string, en: Record<string, unknown>, falas: string[] = []): Promise<any> =>
      ferramentas.executar((await ferramentas.escopo(u.tenantId, u.colaboradorId, telefoneDe(u)))!, ferramenta, { loja: '', ...en, __origem: { resultados: [], falas } });
    const consulta = (u: AuthUser, en: Record<string, unknown>): Promise<any> => chama(u, 'dados_e_cameras', en);
    const botao = (m: Mensagem, titulo: string): string => {
      const achado = m.botoes?.find((b) => b.titulo === titulo);
      if (!achado) throw new Error(`sem o botão "${titulo}": ${(m.botoes ?? []).map((b) => b.titulo).join(', ') || 'nenhum'}`);
      return achado.id;
    };
    /** O que o Mister diz depois do toque, até acabar o que começou. */
    const toca = async (u: AuthUser, id: string): Promise<Mensagem[]> => {
      const antes = ditas.length;
      const dono = [...donos.entries()].find(([prefixo]) => id.startsWith(prefixo))?.[1];
      const quem: QuemTocou = {
        telefone: telefoneDe(u), wamid: `wamid.${randomUUID()}`, vinculos: [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId, unidadeId: u.unidadeId ?? null, nivel: u.categoria as any, empresa: 'Teste dados' }],
      };
      if (!(await dono?.(id, quem))) throw new Error('ninguém cuidou do botão');
      while (executando.size) await Promise.allSettled([...executando]);
      return ditas.slice(antes);
    };

    const FALAS = ['a cliente Júlia Campos veio aqui pedir para apagar os dados dela', 'o telefone dela é (11) 95555-4444, e o novo é (11) 95555-3333', 'a Bruna Teles pediu a mesma coisa'];
    const DA_JULIA = { quem: 'cliente', quer: 'apagar', nome: 'Júlia Campos', porOnde: 'loja', telefone: '11955554444' };
    const pede = (u: AuthUser, d: Record<string, unknown> = {}, loja = '', falas = FALAS): Promise<any> =>
      chama(u, 'propor_acao', { acao: 'abrir_pedido_de_dados', loja, pedidoDeDados: { ...DA_JULIA, ...d } }, falas);
    const DO_CELULAR = { oQueHouve: 'celular', comoSumiu: 'furtado', quemUsava: 'Caio Brandão', whatsappNele: 'sim' };
    const conta = (u: AuthUser, d: Record<string, unknown> = {}, loja = ''): Promise<any> =>
      chama(u, 'propor_acao', { acao: 'abrir_caso_de_vazamento', loja, casoDeVazamento: { ...DO_CELULAR, ...d } }, ['roubaram o celular do caixa, era o do Caio Brandão', 'foi agora há pouco']);
    const mensagem = (r: any): Mensagem => {
      if (!r.ok) throw new Error(JSON.stringify(r.dados));
      return r.mensagens[0];
    };

    // ── o que ficou no banco ──
    const daEmpresa = (tabela: string, campos = '*', ordem = '1'): Promise<any[]> => l.q(`select ${campos} from ${tabela} where tenant_id = $1 order by ${ordem}`, [l.T]);
    const propostasDe = (): Promise<any[]> => daEmpresa('mister_proposta', 'id::text as id, procedimento, situacao, parametros, resultado, unidade_id::text as loja', 'criada_em, id');
    const naTela = (u: AuthUser): Promise<any[]> =>
      propostas.daPessoa({ tenantId: u.tenantId, colaboradorId: u.colaboradorId, nivel: u.categoria as string, lojas: u.unidadeId ? [u.unidadeId] : [l.CENTRO, l.NORTE], dias: 1, limite: 20 });
    /** O que foi ao log dos serviços daqui. */
    const espiarOLog = (): (() => string) => {
      const espioes = [dados, acoes, propostas].flatMap((s) => (['error', 'warn'] as const).map((n) => jest.spyOn((s as any).logger, n).mockImplementation(() => undefined)));
      return () => JSON.stringify(espioes.flatMap((e) => e.mock.calls));
    };

    describe('a consulta', () => {
      it('"como estão as câmeras da Loja Norte?": a loja pelo nome, com o link da parte certa; a gerente só pergunta pela dela', async () => {
        const norte = await consulta(l.paulo, { assuntoDosDados: 'cameras', loja: 'loja norte' });
        expect(norte).toMatchObject({ ok: true, dados: { daLoja: { loja: 'Loja Norte', comoEstao: 'Tem o que acertar' } }, abrir: [{ rotulo: 'Dados e câmeras', url: `${TELA}/dados-da-loja?parte=cameras` }] });
        expect(JSON.stringify(norte.dados.daLoja.paraAcertar)).toMatch(/vestiário/);
        expect((await consulta(l.paulo, { assuntoDosDados: 'cameras' })).dados.lojas.map((x: any) => x.loja)).toEqual(expect.arrayContaining(['Loja Centro', 'Loja Norte']));
        expect(await consulta(l.paulo, { assuntoDosDados: 'cameras', loja: 'Loja Sul' })).toEqual({ ok: false, dados: { erro: expect.stringMatching(/^Não achei essa loja\. As lojas são: 1\. Loja Centro; 2\. Loja Norte\.$/) } });

        expect((await consulta(l.marina, { assuntoDosDados: 'cameras' })).dados.daLoja).toMatchObject({ loja: 'Loja Centro' });
        expect(await consulta(l.marina, { assuntoDosDados: 'cameras', loja: 'Loja Norte' })).toEqual({ ok: false, dados: { erro: 'Esta pessoa só consulta a loja Loja Centro.' } });
        for (const u of [l.paulo, l.marina, l.nilo]) for (const assuntoDosDados of ['cameras', 'guarda', 'copia', 'pedidos', 'vazou', '']) expect(JSON.stringify(await consulta(u, { assuntoDosDados }))).not.toMatch(NOMES);
      });

      it('o que é só do presidente volta à gerência com o motivo e o caminho, sem o link', async () => {
        for (const assuntoDosDados of ['guarda', 'copia']) {
          const r = await consulta(l.marina, { assuntoDosDados });
          expect(r).toMatchObject({ ok: false, dados: { erro: expect.stringMatching(/é com o presidente/), motivo: 'perfil', quemPode: 'o presidente', caminhos: ['perguntar ao presidente'] } });
          expect(r).not.toHaveProperty('abrir');
          expect((await consulta(l.paulo, { assuntoDosDados })).ok).toBe(true);
        }
      });

      it('sem a área neste servidor, ou com a leitura que cai, ele diz isso; o log não leva dado nenhum', async () => {
        agora.comAArea = false;
        expect(await consulta(l.paulo, {})).toEqual({ ok: false, dados: { erro: T.indisponivel } });
        expect(await pede(l.paulo, {}, 'Loja Centro')).toEqual({ ok: false, dados: { erro: T.indisponivel } });
        agora.comAArea = true;
        const log = espiarOLog();
        jest.spyOn(l.peloMister, 'consultar').mockRejectedValue(Object.assign(new Error('Failed query: select … params: Júlia Campos'), { cause: { code: '57014' } }));
        expect(await consulta(l.paulo, {})).toEqual({ ok: false, dados: { erro: T.naoLi } });
        expect(log()).toMatch(/57014/);
        expect(log()).not.toMatch(NOMES);
      });

      it('com o PIN da sessão vencido: os passos de quem perdeu o aparelho saem, e o que é da loja espera', async () => {
        await insere(l.pool, 'mister_conversa_config', { tenant_id: l.T, pin_a_cada_h: 12 });
        expect((await consulta(l.nilo, { oQueHouve: 'celular' })).dados.facaAgora.length).toBeGreaterThan(2);
        expect((await consulta(l.nilo, { lugarDaCamera: 'vestiário' })).dados).toMatchObject({ recusado: true });
        for (const en of [{}, { assuntoDosDados: 'pedidos' }, { assuntoDosDados: 'cameras' }, { assuntoDosDados: 'vazou' }]) expect(await consulta(l.nilo, en)).toEqual({ ok: false, dados: { erro: SESSAO_PEDE_PIN } });
        await l.q(`update mister_vinculo set pin_ate = now() + interval '1 hour' where tenant_id = $1`, [l.T]);
        expect((await consulta(l.nilo, { assuntoDosDados: 'cameras' })).ok).toBe(true);
      });
    });

    describe('o pedido de quem fala dos próprios dados', () => {
      it('o nome só aparece na mensagem com os botões; o toque anota uma vez, e o que ela contou sai da proposta', async () => {
        const r = await pede(l.marina);
        const m = mensagem(r);
        expect(m.texto).toMatch(/^Anotar um pedido sobre dados \(Loja Centro\)\.\n[^]*Júlia Campos[^]*\n\nAnoto assim\? A pergunta vale por 10 minutos\.$/);
        expect(m.botoes!.map((b) => b.titulo)).toEqual(['Anotar', 'Agora não']);
        // À IA, à memória da conversa e ao que fica na proposta, a versão sem nome.
        expect(semSorteio([r.dados, m.memoria])).not.toMatch(/Júlia|Campos|95555|4444/);
        const [antes] = await propostasDe();
        const { pessoal, ...resto } = antes.parametros;
        expect(antes).toMatchObject({ procedimento: 'abrir_pedido_de_dados', situacao: 'proposta', loja: l.CENTRO });
        expect(pessoal.ditado).toMatchObject({ nome: 'Júlia Campos', telefone: expect.stringContaining('955554444') });
        expect(semSorteio(resto)).not.toMatch(/Júlia|Campos|95555|4444|veio aqui/);
        expect((await naTela(l.marina))[0]).toMatchObject({ titulo: expect.stringContaining('Júlia Campos'), situacao: 'proposta' });
        expect(await naTela(l.nilo)).toEqual([]);
        expect(await daEmpresa('dados_pedido')).toEqual([]);

        const [comecou, feito, ...mais] = textos(await toca(l.marina, botao(m, 'Anotar')));
        const [pedido] = await daEmpresa('dados_pedido');
        expect([comecou, mais]).toEqual(['Anotando agora…', []]);
        expect(feito).toMatch(new RegExp(`^✅ Feito às \\d\\d:\\d\\d\\. Pedido nº ${pedido.numero} anotado\\. A sua parte: `));
        expect(feito).toContain(`${TELA}/dados-da-loja?parte=pedidos`);
        expect(feito).not.toMatch(/Júlia|Campos|95555/);
        expect(pedido).toMatchObject({ nome: 'Júlia Campos', unidade_id: l.CENTRO, criado_por: l.marina.colaboradorId });

        const [depois] = await propostasDe();
        expect([depois.situacao, 'pessoal' in depois.parametros]).toEqual(['feita', false]);
        expect(depois.resultado).toMatch(new RegExp(`^Pedido nº ${pedido.numero} anotado\\.[^]*Está em Configurações › Dados e câmeras\\.$`));
        expect(depois.resultado).not.toMatch(/https?:|Júlia/);
        expect((await naTela(l.marina))[0].titulo).not.toMatch(/Júlia|Campos/);
        const trilha = await l.q(`select acao, detalhe from audit_log where tenant_id = $1 and entidade_id = $2 order by seq`, [l.T, depois.id]);
        expect(trilha.map((t) => t.acao)).toEqual(['mister_proposta_autorizada', 'mister_proposta_executada', 'mister_proposta_feita']);
        expect(trilha[2].detalhe).toEqual({ resultado: NA_AUDITORIA_DOS_DADOS });
        expect(semSorteio(trilha)).not.toMatch(/Júlia|Campos|95555/);

        expect(textos(await toca(l.marina, botao(m, 'Anotar')))).toEqual([TEXTOS_DA_PROPOSTA.jaRespondida]);
        expect(await daEmpresa('dados_pedido')).toHaveLength(1);
      });

      it('"Agora não": nada nasce, e a faxina tira o que ela contou', async () => {
        const m = mensagem(await pede(l.marina));
        expect(textos(await toca(l.marina, botao(m, 'Agora não')))).toEqual(['Certo, não anotei nada.']);
        expect((await propostasDe())[0]).toMatchObject({ situacao: 'recusada', parametros: { pessoal: expect.anything() } });
        expect([await dados.limpar(l.T), await dados.limpar(l.T)]).toEqual([1, 0]);
        expect((await propostasDe())[0].parametros).not.toHaveProperty('pessoal');
        expect(await daEmpresa('dados_pedido')).toEqual([]);
      });

      it('cada botão só anota o que a mensagem dele mostrou: o pedido corrigido troca o de antes, e o de outra pessoa é outro', async () => {
        const [primeira, repetida] = [mensagem(await pede(l.marina)), mensagem(await pede(l.marina))];
        expect(botao(repetida, 'Anotar')).toBe(botao(primeira, 'Anotar'));
        const outra = mensagem(await pede(l.marina, { nome: 'Bruna Teles', telefone: '' }));
        const corrigida = mensagem(await pede(l.marina, { telefone: '11955553333' }));
        expect((await propostasDe()).map((p) => p.situacao).sort()).toEqual(['proposta', 'proposta', 'vencida']);

        expect(textos(await toca(l.marina, botao(primeira, 'Anotar')))).toEqual([expect.stringMatching(/^Essa pergunta valeu até as \d\d:\d\d\./)]);
        expect(await daEmpresa('dados_pedido')).toEqual([]);
        await toca(l.marina, botao(corrigida, 'Anotar'));
        await toca(l.marina, botao(outra, 'Anotar'));
        expect(await daEmpresa('dados_pedido', 'nome', 'numero')).toEqual([{ nome: 'Júlia Campos' }, { nome: 'Bruna Teles' }]);
        // Pedido de novo depois de feito, é outra proposta: a de antes já não tem o que ela contou.
        const denovo = mensagem(await pede(l.marina, { telefone: '11955553333' }));
        expect(botao(denovo, 'Anotar')).not.toBe(botao(corrigida, 'Anotar'));
      });

      it('o botão é de quem pediu: outra pessoa da empresa ouve que não é dela, e outra empresa não o acha', async () => {
        const id = botao(mensagem(await pede(l.marina)), 'Anotar');
        for (const u of [l.nilo, l.paulo]) expect(textos(await toca(u, id))).toEqual([TEXTOS_DAS_ACOES.naoDisponivel]);
        await expect(toca(l.vizinho, id)).rejects.toThrow('ninguém cuidou do botão');
        expect((await propostasDe())[0].situacao).toBe('proposta');
        expect(await daEmpresa('dados_pedido')).toEqual([]);
      });

      it('quem já tem o mesmo pedido aberto: o motivo da tela, com o número só para quem pode ver', async () => {
        await l.cliente('Júlia Campos', '11955554444');
        const [daMarina, doPaulo] = [mensagem(await pede(l.marina)), mensagem(await pede(l.paulo, {}, 'Loja Centro'))];
        await toca(l.marina, botao(mensagem(await pede(l.marina)), 'Anotar'));
        const [{ numero }] = await daEmpresa('dados_pedido');
        expect(botao(daMarina, 'Anotar')).toEqual(expect.any(String));
        const [, recusado] = textos(await toca(l.paulo, botao(doPaulo, 'Anotar')));
        expect(recusado).toMatch(new RegExp(`^Não deu: [a-záéíóúç][^]*É o nº ${numero}\\. Está em Configurações › Dados e câmeras\\.$`));
        const [, aGerente] = textos(await toca(l.marina, botao(mensagem(await pede(l.marina)), 'Anotar')));
        expect(aGerente).toMatch(/^Não deu: /);
        expect(aGerente).not.toMatch(/nº/);
        for (const t of [recusado, aGerente]) expect(t).not.toMatch(/Júlia|Campos|cadastro/);
        expect(await daEmpresa('dados_pedido')).toHaveLength(1);
        expect((await propostasDe()).filter((p) => p.situacao !== 'proposta' && 'pessoal' in p.parametros)).toEqual([]);
      });

      it('o que ninguém disse nesta conversa não vira pedido, e a loja que falta se pergunta', async () => {
        expect(await pede(l.marina, {}, '', ['uma cliente veio pedir para apagar os dados dela'])).toEqual({ ok: false, dados: { erro: expect.stringContaining('o que foi dito nesta conversa') } });
        expect(await pede(l.paulo)).toEqual({ ok: false, dados: { erro: 'Falta saber de qual loja. Pergunte e mande o nome em loja.' } });
        expect(await pede(l.marina, {}, 'Loja Norte')).toMatchObject({ ok: false });
        expect(await propostasDe()).toEqual([]);
      });

      it('quem deixou de ser gerente antes do toque não anota nada, e a faxina tira o que ela contou', async () => {
        const id = botao(mensagem(await pede(l.marina)), 'Anotar');
        const perfil = await insere(l.pool, 'perfil_acesso', { tenant_id: l.T, nome: 'Supervisão', nivel: 'supervisao', permissoes: '{}' });
        await l.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [l.marina.colaboradorId, perfil.id]);
        try {
          expect(await ferramentas.escopo(l.T, l.marina.colaboradorId, telefoneDe(l.marina))).toBeNull();
          expect(textos(await toca(l.marina, id))).toEqual(['Anotando agora…', 'Não deu: quem autorizou não fala mais com o Mister. Nada foi feito.']);
          expect(await daEmpresa('dados_pedido')).toEqual([]);
          expect(await dados.limpar(l.T)).toBe(1);
        } finally {
          await l.q(`update colaborador set perfil_acesso_id = null where id = $1`, [l.marina.colaboradorId]);
          await l.q(`delete from perfil_acesso where id = $1`, [perfil.id]);
        }
      });

      it('a gravação que falha não leva o nome ao log: nem a da proposta, nem a do pedido', async () => {
        const log = espiarOLog();
        await l.q(`alter table mister_proposta drop constraint if exists zz_nao_grava, add constraint zz_nao_grava check (procedimento <> 'abrir_pedido_de_dados') not valid`);
        try {
          // O erro que o banco devolve traz o que ia ser gravado.
          await expect(propostas.gravarDaConversa(l.T, null, randomUUID(), 'abrir_pedido_de_dados', 'botao', { nome: 'Júlia Campos' }, 10)).rejects.toMatchObject({ detail: expect.stringContaining('Júlia Campos') });
          expect(await pede(l.marina)).toEqual({ ok: false, dados: { erro: 'Não consegui preparar a ação agora.' } });
        } finally {
          await l.q(`alter table mister_proposta drop constraint zz_nao_grava`);
        }
        expect(log()).toMatch(/23514/);

        const m = mensagem(await pede(l.marina));
        jest.spyOn(l.peloMister, 'anotarPedido').mockRejectedValue(Object.assign(new Error('Failed query: insert … params: Júlia Campos, 11955554444'), { cause: { code: '40001' } }));
        expect(textos(await toca(l.marina, botao(m, 'Anotar')))).toEqual(['Anotando agora…', `Não deu: ${T.falhou}`]);
        expect(log()).toMatch(/40001/);
        expect(semSorteio(log())).not.toMatch(/Júlia|Campos|95555/);
        expect((await propostasDe())[0].parametros).not.toHaveProperty('pessoal');
      });
    });

    describe('o caso do que sumiu', () => {
      it('o gerente conta, toca e recebe os passos; o mesmo sumiço contado de novo não vira outro caso', async () => {
        const doPaulo = mensagem(await conta(l.paulo, {}, 'Loja Norte'));
        const r = await conta(l.nilo);
        const m = mensagem(r);
        expect(m.texto).toMatch(/^Abrir o caso: celular furtado \(Loja Norte\)\.\n[^]*Caio Brandão[^]*\n\nAbro o caso assim\? A pergunta vale por 10 minutos\.$/);
        expect(m.botoes!.map((b) => b.titulo)).toEqual(['Abrir o caso', 'Agora não']);
        expect(JSON.stringify([r.dados, m.memoria])).not.toMatch(/Caio|Brandão/);
        expect(await daEmpresa('dados_caso')).toEqual([]);

        const [comecou, feito, ...mais] = textos(await toca(l.nilo, botao(m, 'Abrir o caso')));
        const [caso] = await daEmpresa('dados_caso');
        expect([comecou, mais]).toEqual(['Abrindo o caso agora…', []]);
        expect(feito).toMatch(new RegExp(`^✅ Feito às \\d\\d:\\d\\d\\. Caso nº ${caso.numero} aberto: celular furtado, Loja Norte\\.`));
        expect(feito).toContain('1. Tirar o Regem do aparelho');
        expect(feito).toContain(`${TELA}/dados-da-loja?caso=${caso.id}`);
        expect(feito).not.toMatch(/Caio|Brandão/);
        expect((await l.q(`select origem, actor_id from audit_log where tenant_id = $1 and entidade_id = $2`, [l.T, caso.id]))[0]).toEqual({ origem: 'mister', actor_id: l.nilo.colaboradorId });
        const dele = (await propostasDe()).find((p) => p.situacao === 'feita');
        expect(dele.resultado).toBe(`Caso nº ${caso.numero} aberto: celular furtado, Loja Norte. Está em Configurações › Dados e câmeras.`);
        expect(dele.parametros).not.toHaveProperty('pessoal');

        expect(await conta(l.nilo)).toEqual({ ok: false, dados: { erro: expect.stringContaining(`O caso nº ${caso.numero}, desta loja, já está aberto`) } });
        expect(textos(await toca(l.paulo, botao(doPaulo, 'Abrir o caso')))).toEqual(['Abrindo o caso agora…', expect.stringMatching(new RegExp(`^Não deu: o caso nº ${caso.numero}, desta loja, já está aberto`))]);
        expect(await daEmpresa('dados_caso')).toHaveLength(1);
      });

      it('"Agora não": o caso não abre, e ele lembra que os passos valem do mesmo jeito', async () => {
        const [dito] = textos(await toca(l.nilo, botao(mensagem(await conta(l.nilo)), 'Agora não')));
        expect(dito).toBe('Certo, não abri o caso. Os passos valem do mesmo jeito, e o caso se abre também em Configurações › Dados e câmeras.');
        expect(await daEmpresa('dados_caso')).toEqual([]);
      });

      it('com o PIN da sessão vencido, a proposta sai e o toque espera o PIN', async () => {
        await insere(l.pool, 'mister_conversa_config', { tenant_id: l.T, pin_a_cada_h: 12 });
        const id = botao(mensagem(await conta(l.nilo)), 'Abrir o caso');
        const [pede1, link] = await toca(l.nilo, id);
        expect([pede1.texto, link.link?.url]).toEqual([TEXTOS_DA_SESSAO.botaoPedePin, expect.stringContaining(`${TELA}/m/`)]);
        expect(await daEmpresa('dados_caso')).toEqual([]);
        await l.q(`update mister_vinculo set pin_ate = now() + interval '1 hour' where tenant_id = $1`, [l.T]);
        expect(textos(await toca(l.nilo, id))[1]).toMatch(/^✅ Feito às/);
        expect(await daEmpresa('dados_caso')).toHaveLength(1);
      });

      it('pela conexão por QR Code não há botão: ele manda à tela, e os passos saem do mesmo jeito', async () => {
        agora.provedor = 'evolution';
        for (const r of [await conta(l.nilo), await pede(l.marina)]) expect(r).toMatchObject({ ok: false, dados: { erro: T.semBotao } });
        expect((await consulta(l.nilo, { oQueHouve: 'celular' })).dados.facaAgora.length).toBeGreaterThan(2);
        expect(await propostasDe()).toEqual([]);
      });
    });

    describe('a faxina do que foi ditado', () => {
      const semeia = (d: Record<string, unknown> = {}): Promise<any> =>
        insere(l.pool, 'mister_proposta', {
          tenant_id: l.T, aviso_id: randomUUID(), procedimento: 'abrir_pedido_de_dados', nivel: 'botao', situacao: 'proposta', vence_em: new Date(Date.now() + 600_000),
          parametros: JSON.stringify({ acao: 'x', pessoal: { ditado: {} } }), ...d,
        });
      const comPessoal = async (ids: string[]): Promise<boolean[]> =>
        (await l.q(`select parametros ? 'pessoal' as tem from mister_proposta where id = any($1::uuid[]) order by array_position($1::uuid[], id)`, [ids])).map((x) => x.tem);

      it('tira das que acabaram e das que passaram da hora; as que esperam, as de outro assunto e as de outra empresa ficam', async () => {
        const passada = new Date(Date.now() - 2 * 3_600_000);
        const sai: string[] = [];
        for (const d of [{ situacao: 'vencida' }, { situacao: 'recusada' }, { situacao: 'nao_deu' }, { situacao: 'feita', procedimento: 'abrir_caso_de_vazamento' }, { vence_em: passada }, { situacao: 'executando', vence_em: passada }]) sai.push((await semeia(d)).id);
        const fica: string[] = [];
        for (const d of [{}, { situacao: 'autorizada' }, { situacao: 'executando' }, { vence_em: new Date(Date.now() - 1_800_000) }, { situacao: 'feita', procedimento: 'pausar_pedidos' }, { situacao: 'feita', tenant_id: l.OUTRA }]) fica.push((await semeia(d)).id);
        expect(await dados.limpar(l.T)).toBe(sai.length);
        expect([await comPessoal(sai), await comPessoal(fica)]).toEqual([sai.map(() => false), fica.map(() => true)]);
        // O resto da proposta fica: é o histórico dela.
        expect((await l.q(`select parametros from mister_proposta where id = $1`, [sai[0]]))[0].parametros).toEqual({ acao: 'x' });
      });

      it('na rotina: a falha fica no log sem dado nenhum, e no servidor da loja ela não roda', async () => {
        const log = espiarOLog();
        const limpar = jest.spyOn(dados, 'limpar').mockRejectedValue(Object.assign(new Error('Failed query: update … params: Júlia Campos'), { cause: { code: '57P01' } }));
        await dados.faxina();
        expect(log()).toMatch(/57P01/);
        expect(log()).not.toMatch(NOMES);
        process.env.EDGE_MODE = 'true';
        try {
          await dados.faxina();
        } finally {
          delete process.env.EDGE_MODE;
        }
        expect(limpar).toHaveBeenCalledTimes(1);
      });
    });
  });
}
