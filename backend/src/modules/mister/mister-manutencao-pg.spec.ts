// A MANUTENÇÃO NO MISTER, com o banco (fase M4): da ferramenta que a IA chama ao que a pessoa recebe, com as peças de verdade. Aqui vale o que a conversa
// acrescenta: a loja pelo nome, quem pode, o PIN da sessão e o que sai depois da resposta. As contas e as recusas da área estão na `pelo-mister-pg.spec.ts`.
import { PROTOCOLO } from '../manutencao-nuvem/luz/caso.teste-spec';
import type { AcaoDaManutencao } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { TEXTOS_DO_DITADO_DA_MANUTENCAO as D } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { A_MANHA, type Manha, montarAManha } from '../manutencao-nuvem/mister/manha.teste-spec';
import { ManutencaoEtiquetaService } from '../manutencao/manutencao-etiqueta.service';
import { PedidoManutencaoService } from '../pedido-manutencao/pedido-manutencao.service';
import { TEXTOS_DA_MANUTENCAO_NO_MISTER as T } from './mister-acoes-manutencao';
import { SESSAO_PEDE_PIN } from './mister-ferramentas.service';
import { aFotoDe, abrirOMister, type Mensagem, type MisterDeTeste } from './mister-manutencao.teste-spec';
import { TEXTOS_DA_PROPOSTA } from './mister-procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-manutencao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(240_000);

comBanco('a manutenção no Mister (Postgres)', () => {
  let b: MisterDeTeste;
  let r: Manha;

  beforeAll(async () => {
    b = await abrirOMister(URL_PG!);
    r = await montarAManha(b.n);
    for (const p of [r.ana, r.marina, r.rafael, r.paulo]) await b.ligar(p);
  });
  afterAll(() => b?.fechar());
  beforeEach(() => {
    b.n.agora(A_MANHA);
    Object.assign(b.conversa, { provedor: 'oficial', comAArea: true });
    b.ditas.length = 0;
    b.n.registros.length = 0;
  });

  const consulta = (p: Manha['ana'], en: Record<string, unknown> = {}): Promise<any> => b.chama(p, 'manutencao_da_loja', en);
  const inteiro = (x: unknown): string => JSON.stringify(x).replace(/\u00a0/g, ' ');
  type P = Manha['ana'];
  const propoe = (p: P, acao: AcaoDaManutencao, naManutencao: Record<string, unknown>, falas: string[] = []): Promise<any> => b.chama(p, 'propor_acao', { acao, naManutencao }, falas);
  const mostra = async (...pedido: Parameters<typeof propoe>): Promise<Mensagem> => {
    const t = await propoe(...pedido);
    if (!t.mensagens?.length) throw new Error(`não propôs: ${JSON.stringify(t.dados)}`);
    return t.mensagens[0];
  };
  const claro = (t: string): string => t.replace(/\u00a0/g, ' ');
  const textos = (ditas: Mensagem[]): string[] => ditas.map((x) => claro(x.texto));
  const conta = async (sql: string, valores: unknown[]): Promise<number> => (await b.n.q(`select count(*)::int as n from ${sql}`, valores))[0].n;
  const guardada = async (m: Mensagem): Promise<any> => (await b.n.q(`select id, situacao, resultado, parametros, unidade_id from mister_proposta where id::text = split_part($1, ':', 3) or $1 like '%' || id::text || '%'`, [m.botoes![0].id]))[0];

  describe('a consulta', () => {
    it('o presidente diz a loja pelo nome; o gerente só vê a dele, e sem nenhum valor', async () => {
      const doNorte = await consulta(r.ana, { assuntoDaManutencao: 'aparelhos', loja: 'loja norte' });
      expect(doNorte.dados.aparelhos).toEqual([expect.stringMatching(/^Geladeira da cozinha/)]);
      const doPaulo = await consulta(r.paulo, { assuntoDaManutencao: 'aparelhos' });
      expect(doPaulo.dados.aparelhos).toEqual([expect.stringMatching(/^Geladeira da cozinha/)]);
      const deOutra = await consulta(r.paulo, { assuntoDaManutencao: 'aparelhos', loja: 'Loja Centro' });
      expect(inteiro(deOutra)).not.toMatch(/molhos|batata|Forno/);

      expect(inteiro(await consulta(r.ana, { qualServicoOuAparelho: 'geladeira dos molhos' }))).toContain('É 53% do preço de um novo');
      const dela = inteiro(await consulta(r.marina, { qualServicoOuAparelho: 'geladeira dos molhos' }));
      expect(dela).toMatch(/Geladeira dos molhos/);
      expect(dela).not.toMatch(/R\$\s*-?\d|\d\s?%/);
    });

    it('o gráfico só leva o que a consulta trouxe: sai para a presidente, e não para a gerente, nem com "Ver valores em R$" no perfil', async () => {
      const antes = process.env.MISTER_MIDIA;
      process.env.MISTER_MIDIA = '1';
      const perfis: Record<string, boolean>[] = [{}, { ver_financeiro: true }];
      const grafico = async (p: P, medida: 'reais' | 'porcentagem', valores: number[]): Promise<any> => {
        const { dados } = await consulta(p, { qualServicoOuAparelho: 'geladeira dos molhos' });
        const itens = valores.map((valor, i) => ({ rotulo: ['Os consertos', 'O conserto de agora'][i], valor }));
        return b.chama(p, 'grafico_livre', { forma: 'colunas', titulo: 'Consertar a geladeira dos molhos', medida, itens }, [], [dados]);
      };
      try {
        expect(await grafico(r.ana, 'reais', [1290, 1480])).toMatchObject({ ok: true, graficos: [expect.anything()] });
        for (const perfil of perfis) {
          await b.comOPerfil(r.marina, { checklist: true, manutencao: true, ...perfil });
          for (const pedido of [['reais', [1290, 1480]], ['porcentagem', [53, 25]]] as const) {
            const t = await grafico(r.marina, pedido[0], [...pedido[1]]);
            expect([perfil, pedido[0], t.ok, t.graficos]).toEqual([perfil, pedido[0], false, undefined]);
          }
        }
      } finally {
        await b.comOPerfil(r.marina, { checklist: true, manutencao: true });
        if (antes === undefined) delete process.env.MISTER_MIDIA;
        else process.env.MISTER_MIDIA = antes;
      }
    });

    it('a tela que responde vai no fim da resposta, e o texto para copiar, inteiro, numa mensagem só dele', async () => {
      const t = await consulta(r.marina, { assuntoDaManutencao: 'luz', textoProntoDaLuz: 'pedido' });
      const tela = await b.n.casos.ver(r.marina.u, r.centro, r.caso);
      expect(t.abrir).toEqual([{ rotulo: 'O caso da luz', url: `https://app.exemplo/manutencao?parte=luz&abrir=${r.caso}` }]);
      expect(t.mensagens).toEqual([
        { texto: tela.textos.find((x) => x.chave === 'pedido')!.texto, memoria: '(mandei o texto pronto "O pedido à distribuidora", do caso do aparelho Freezer da batata)' },
      ]);
      expect(inteiro(t.dados)).not.toMatch(/Peço o ressarcimento/);
    });

    it('quem é da equipe não fala com o Mister; o gerente sem Manutenção no perfil ouve por quê e a quem pedir', async () => {
      await expect(consulta(r.rafael)).rejects.toThrow('não fala com o Mister');
      await b.comOPerfil(r.paulo, { checklist: true });
      const t = await consulta(r.paulo);
      expect(t.ok).toBe(false);
      expect(t.dados.erro).toBe(T.semPermissao);
      expect(inteiro(t.dados)).toMatch(/o presidente, ou quem tem \\"Manutenção\\" no perfil/);
      expect(inteiro(t.dados)).not.toMatch(/Geladeira/);
      await b.comOPerfil(r.paulo, { checklist: true, manutencao: true });
      expect((await consulta(r.paulo)).ok).toBe(true);
    });

    it('com o PIN da sessão por digitar, nada da manutenção aparece; com ele em dia, aparece', async () => {
      await b.n.q(`insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 12)`, [r.t]);
      expect(await consulta(r.ana)).toEqual({ ok: false, dados: { erro: SESSAO_PEDE_PIN } });
      await b.n.q(`update mister_vinculo set pin_ate = now() + interval '1 hour' where colaborador_id = $1`, [r.ana.u.colaboradorId]);
      expect((await consulta(r.ana)).ok).toBe(true);
      await b.n.q(`delete from mister_conversa_config where tenant_id = $1`, [r.t]);
    });

    it('sem a área neste servidor, ou com a leitura que cai, a conversa diz o que houve; o log fica sem nenhum dado', async () => {
      b.conversa.comAArea = false;
      expect(await consulta(r.ana)).toEqual({ ok: false, dados: { erro: T.indisponivel } });
      b.conversa.comAArea = true;
      expect(await b.n.semLer('manutencao_servico', () => consulta(r.ana, { qualServicoOuAparelho: 'geladeira dos molhos' }))).toEqual({ ok: false, dados: { erro: T.naoLi } });
      const log = b.n.registros.join('\n');
      expect(log).toMatch(/a manutenção não foi lida/);
      for (const dado of ['molhos', r.t, r.centro, 'Ana Prado']) expect(log).not.toContain(dado);
    });
  });

  // ─── As ações: a IA prepara, a mensagem mostra, e só o toque grava ───────────────────────────────────────────────

  describe('o toque', () => {
    it('a mensagem mostra o que vai ser gravado, com a loja da linha; a IA não repete, e nada muda antes do toque', async () => {
      const t = await propoe(r.marina, 'manutencao_feita', { qual: 'caixa de gordura', quantoCustou: '450' }, ['limparam a caixa de gordura hoje, paguei 450']);
      const [m] = t.mensagens as Mensagem[];
      expect(claro(m.texto)).toBe(
        [
          'Anotar a manutenção como feita.',
          'Caixa de gordura: limpeza, em quinta, 28/01.',
          'Quem fez: Esgoto Fácil.',
          'Custou R$ 450,00.',
          'A próxima fica para quarta, 28/04.',
          '',
          'Anoto assim? A pergunta vale por 10 minutos.',
        ].join('\n'),
      );
      expect(m.botoes?.map((x) => x.titulo)).toEqual(['Anotar', 'Agora não']);
      expect(t.dados.siga).toMatch(/não o repita\. Nada fica anotado antes do toque: não diga que anotou\.$/);
      expect(await conta(`manutencao_registro where servico_id = $1 and dia = '2027-01-28'`, [r.gordura])).toBe(0);
      const p = await guardada(m);
      expect(p).toMatchObject({ situacao: 'proposta', unidade_id: r.centro });
      // O que a pessoa disse na conversa não fica guardado na proposta.
      expect(JSON.stringify(p.parametros)).not.toMatch(/limparam|paguei/);
      // E o que a IA escreveu sem a pessoa dizer não vira anotação.
      expect((await propoe(r.marina, 'manutencao_feita', { qual: 'caixa de gordura', quantoCustou: '480' }, ['limparam a caixa de gordura hoje'])).dados).toEqual({ erro: D.valorDeFora });
    });

    it('o toque grava uma vez, com quem tocou; a resposta diz o que ficou e onde ver; a proposta e a trilha ficam sem o endereço', async () => {
      const m = await mostra(r.marina, 'manutencao_feita', { qual: 'caixa de gordura', quantoCustou: '450' }, ['limparam a caixa de gordura hoje, paguei 450']);
      b.n.trilha.length = 0;
      const [comecou, fim, ...mais] = textos(await b.toca(r.marina, b.botao(m, 'Anotar')));
      expect(comecou).toBe('Anotando agora…');
      expect(fim).toMatch(/^✅ Feito às \d{2}:\d{2}\. Guardado, com a data e quem anotou\.\nA próxima fica para quarta, 28\/04\.\n\nA manutenção: /);
      expect(fim.endsWith(`https://app.exemplo/manutencao?parte=agenda&abrir=${r.gordura}`)).toBe(true);
      expect(mais).toEqual([]);
      expect(await b.n.q(`select valor_centavos::int as valor, por from manutencao_registro where servico_id = $1 and dia = '2027-01-28'`, [r.gordura])).toEqual([{ valor: 45_000, por: r.marina.u.colaboradorId }]);

      const oQueFicou = 'Guardado, com a data e quem anotou.\nA próxima fica para quarta, 28/04.';
      expect(await guardada(m)).toMatchObject({ situacao: 'feita', resultado: oQueFicou });
      expect(b.n.trilha.find((e) => e.acao === 'mister_proposta_feita')?.detalhe).toEqual({ resultado: oQueFicou });

      expect(textos(await b.toca(r.marina, b.botao(m, 'Anotar')))).toEqual([TEXTOS_DA_PROPOSTA.jaRespondida]);
      expect(await conta(`manutencao_registro where servico_id = $1 and dia = '2027-01-28'`, [r.gordura])).toBe(1);
    });

    it('só o toque de quem pediu vale; "Agora não" não grava nada', async () => {
      const m = await mostra(r.marina, 'manutencao_feita', { qual: 'limpeza do duto' }, ['a limpeza do duto foi hoje']);
      expect(textos(await b.toca(r.ana, b.botao(m, 'Anotar')))[0]).not.toMatch(/Anotando/);
      expect(textos(await b.toca(r.marina, b.botao(m, 'Agora não')))).toEqual(['Certo, não anotei nada.']);
      expect(await conta(`manutencao_registro where servico_id = $1 and dia = '2027-01-28'`, [r.duto])).toBe(0);
    });

    it('a mensagem velha não passa por cima do que alguém anotou na tela: a resposta traz o motivo dela', async () => {
      const m = await mostra(r.marina, 'manutencao_feita', { qual: 'limpeza do duto' }, ['a limpeza do duto foi hoje']);
      await b.n.anotar(r.ana, 'feito', r.duto, { dia: '2027-01-26' });
      const [, fim] = textos(await b.toca(r.marina, b.botao(m, 'Anotar')));
      expect(fim).toMatch(/^Não deu: [a-zà-ú].* Nada foi feito\.$/);
      expect(await guardada(m)).toMatchObject({ situacao: 'nao_deu' });
      expect(await conta(`manutencao_registro where servico_id = $1 and dia = '2027-01-28'`, [r.duto])).toBe(0);
    });

    it('quem perdeu o acesso, ou mudou de loja, entre a pergunta e o toque não grava', async () => {
      const campos = ['Seladora', 'outro'] as const;
      const proposta = () => mostra(r.marina, 'cadastrar_aparelho', { qual: campos[0], tipo: campos[1] }, ['cadastra a seladora']);
      let m = await proposta();
      await b.comOPerfil(r.marina, { checklist: true });
      expect(textos(await b.toca(r.marina, b.botao(m, 'Está certo')))[1]).toBe(`Não deu: ${T.semAcesso}`);
      const semPerfil = await propoe(r.marina, 'cadastrar_aparelho', { qual: campos[0], tipo: campos[1] }, ['cadastra a seladora']);
      expect(semPerfil.dados.erro).toMatch(/Manutenção/);
      expect(semPerfil.mensagens).toBeUndefined();

      await b.comOPerfil(r.marina, { checklist: true, manutencao: true });
      m = await proposta();
      await b.n.q(`update colaborador set unidade_id = $2 where id = $1`, [r.marina.u.colaboradorId, r.norte]);
      expect(textos(await b.toca(r.marina, b.botao(m, 'Está certo')))[1]).toBe('Não deu: esta ação era de uma loja que não é mais a sua. Nada foi feito.');
      await b.n.q(`update colaborador set unidade_id = $2 where id = $1`, [r.marina.u.colaboradorId, r.centro]);
      expect(await conta(`aparelho where tenant_id = $1 and nome = 'Seladora'`, [r.t])).toBe(0);
    });

    it('o aparelho novo: "Corrigir" pede o que mudar; "Está certo" cadastra, sem inventar a data da compra', async () => {
      const campos = { qual: 'Forno de pizza', tipo: 'fogao', marcaModelo: 'Calorato FC-90', serie: '7734012' };
      const falas = ['cadastra o forno de pizza, é um calorato fc-90, série 7734012, não tenho a nota'];
      const m = await mostra(r.marina, 'cadastrar_aparelho', campos, falas);
      expect(claro(m.texto)).toMatch(/^Cadastrar o aparelho\.\nForno de pizza\.\nTipo: .*\nMarca e modelo: Calorato FC-90\.\nNúmero de série: 7734012\.\nSem a data da compra: a garantia fica "sem data" até alguém achar a nota\./);
      expect(textos(await b.toca(r.marina, b.botao(m, 'Corrigir')))).toEqual(['Me diga o que corrigir, e eu mostro de novo.']);
      expect(await conta(`aparelho where tenant_id = $1 and nome = 'Forno de pizza'`, [r.t])).toBe(0);

      const [, fim] = textos(await b.toca(r.marina, b.botao(await mostra(r.marina, 'cadastrar_aparelho', campos, falas), 'Está certo')));
      expect(fim).toMatch(/^✅ Feito às .* Aparelho cadastrado\.\nSem a data da compra: .*\n\nA ficha do aparelho: https:/);
      expect(await b.n.q(`select tipo, marca_modelo, serie, comprado_em, unidade_id from aparelho where tenant_id = $1 and nome = 'Forno de pizza'`, [r.t])).toEqual([
        { tipo: 'fogao', marca_modelo: 'Calorato FC-90', serie: '7734012', comprado_em: null, unidade_id: r.centro },
      ]);
    });

    it('depois da queda de luz: o caso do aparelho que não ligou, a visita que não veio e o conserto antes dela', async () => {
      const abrir = await mostra(r.marina, 'queda_de_luz', { aLuz: 'um_parou', qual: 'forno', contou: 'o visor não acende', dia: '2027-01-27', hora: '19:10' }, ['caiu a luz ontem 19:10 e o visor do forno não acende']);
      expect(claro(abrir.texto)).toMatch(/^Abrir o caso da queda de luz\.\nForno: o visor não acende\.\nA luz caiu quarta, 27\/01, às 19:10/);
      const [, aberto] = textos(await b.toca(r.marina, b.botao(abrir, 'Anotar')));
      expect(aberto).toMatch(/Caso aberto\. Peça hoje à distribuidora\. O texto está pronto\.\nQuem manda é uma pessoa da loja/);
      const [caso] = await b.n.q(`select id from caso_de_luz where aparelho_id = $1`, [r.forno]);
      expect(aberto).toContain(`https://app.exemplo/manutencao?parte=luz&abrir=${caso.id}`);

      const veio = await mostra(r.marina, 'anotar_no_caso_da_luz', { qual: 'freezer da batata', passo: 'ninguem_veio' }, ['ninguém veio olhar o freezer da batata hoje']);
      expect(textos(await b.toca(r.marina, b.botao(veio, 'Anotar')))[1]).toMatch(/Guardado\. Eles têm até quinta, 28\/01 para vir olhar\./);

      const conserto = await mostra(r.marina, 'abrir_conserto', { qual: 'freezer da batata', contou: 'não liga' }, ['abre o conserto do freezer da batata, ele não liga']);
      expect(claro(conserto.texto)).toMatch(/A vistoria ainda não aconteceu\. Se consertar antes de quinta, 28\/01, guarde dois orçamentos/);
      expect(conserto.botoes?.map((x) => x.titulo)).toEqual(['Abrir o pedido', 'Agora não']);
      expect(textos(await b.toca(r.marina, b.botao(conserto, 'Abrir o pedido')))[1]).toMatch(/Pedido aberto\. Acompanhe em Tarefas › Manutenção, em Pedidos\./);
      expect(await conta(`pedido_manutencao where aparelho_id = $1`, [r.batata])).toBe(1);
      expect(await b.n.q(`select tipo, numero from caso_de_luz_passo where caso_id = $1 order by criado_em`, [r.caso])).toEqual([
        { tipo: 'pedido', numero: PROTOCOLO },
        { tipo: 'ninguem_veio', numero: null },
        { tipo: 'conserto_antes', numero: null },
      ]);
    });

    it('o que cai no meio não vira "feito", e o log não traz nada do que a pessoa disse', async () => {
      const m = await mostra(r.marina, 'abrir_conserto', { qual: 'geladeira dos molhos', contou: 'faz um barulho estranho' }, ['a geladeira dos molhos faz um barulho estranho, abre o conserto']);
      const deVerdade = b.n.deFora.get(PedidoManutencaoService);
      const caiu = Object.assign(new Error('Failed query: insert into pedido_manutencao params: faz um barulho estranho'), { cause: Object.assign(new Error('terminating connection'), { code: '57P01' }) });
      b.n.deFora.set(PedidoManutencaoService, { criar: () => Promise.reject(caiu) });
      const [, fim] = textos(await b.toca(r.marina, b.botao(m, 'Abrir o pedido')).finally(() => b.n.deFora.set(PedidoManutencaoService, deVerdade)));
      expect(fim).toBe(`Não deu: ${T.falhou}`);
      const naoPreparou = await b.n.semLer('manutencao_servico', () => propoe(r.marina, 'manutencao_feita', { qual: 'caixa de gordura' }));
      expect(naoPreparou.dados).toEqual({ erro: T.naoPreparei });
      const log = b.n.registros.join('\n');
      expect(log).toMatch(/não foi executada \(57P01\)/);
      expect(log).toMatch(/não foi preparada \(57014\)/);
      for (const dado of ['barulho', 'molhos', 'gordura', r.t, r.centro, 'Marina']) expect(log).not.toContain(dado);
    });

    it('o cartão de Mister › Para você mostra o mesmo que a mensagem, com os mesmos botões', async () => {
      const m = await mostra(r.marina, 'manutencao_feita', { qual: 'limpeza do duto', dia: '2027-01-27' }, ['a limpeza do duto foi ontem']);
      const { tenantId, colaboradorId, categoria } = r.marina.u as any;
      const [cartao] = await b.propostas.daPessoa({ tenantId, colaboradorId, nivel: categoria, lojas: [r.centro], dias: 1, limite: 20 });
      expect(claro(cartao.titulo)).toMatch(/^Anotar a manutenção como feita\?\nCoifa e duto: limpeza do duto, com laudo, em quarta, 27\/01\./);
      expect(cartao.botoes).toEqual(m.botoes);
      await b.toca(r.marina, b.botao(m, 'Agora não'));
    });

    it('pela conexão por QR Code não há botão: a conversa diz a tela, e nada é proposto', async () => {
      b.conversa.provedor = 'evolution';
      const t = await propoe(r.marina, 'manutencao_feita', { qual: 'limpeza do duto' }, ['a limpeza do duto foi hoje']);
      expect(t.dados.erro).toBe(T.semBotao);
      expect(t.mensagens).toBeUndefined();
    });

    it('com o PIN da sessão por digitar, o toque espera por ele, e a mensagem do prazo sai sem o valor', async () => {
      await b.n.q(`insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 12)`, [r.t]);
      await b.n.q(`update mister_vinculo set pin_ate = null where colaborador_id = $1`, [r.marina.u.colaboradorId]);
      const m = await mostra(r.marina, 'cadastrar_aparelho', { qual: 'Balcão frio', tipo: 'frio' }, ['cadastra o balcão frio']);
      expect(textos(await b.toca(r.marina, b.botao(m, 'Está certo')))[0]).toMatch(/PIN/);
      expect(await guardada(m)).toMatchObject({ situacao: 'proposta' });
      await b.n.q(`update mister_vinculo set pin_ate = now() + interval '1 hour' where colaborador_id = $1`, [r.marina.u.colaboradorId]);
      expect(textos(await b.toca(r.marina, b.botao(m, 'Está certo')))[1]).toMatch(/Aparelho cadastrado\./);
      await b.n.q(`delete from mister_conversa_config where tenant_id = $1`, [r.t]);
    });
  });

  // ─── A foto: fica à mão por um dia, e só entra no caso ou na ficha com o toque ─────────────────────────────────────

  describe('a foto', () => {
    const numeros = async (p: P): Promise<number[]> => (await b.fotos.mandadas(p.u)).map((f) => f.numero);
    const noCaso = async (): Promise<string[]> => (await b.n.q(`select como from caso_de_luz_passo where caso_id = $1 and tipo = 'foto' order by ordem`, [r.caso])).map((x) => x.como);
    const AS_TRES = { qual: 'freezer da batata', fotos: '1 etiqueta, 2 visor, 3 comida' };

    it('três ao mesmo tempo ganham três números, e a mesma mensagem é a mesma foto; a nota diz quais esperam e de que casos', async () => {
      const [primeira] = await Promise.all(['a etiqueta', 'o visor apagado', 'a comida'].map((x, i) => b.mandaAFoto(r.marina, x, String(700_101 + i))));
      expect(await numeros(r.marina)).toEqual([1, 2, 3]);
      const { nota } = await b.mandaAFoto(r.marina, 'a etiqueta', primeira.id);
      expect(await numeros(r.marina)).toEqual([1, 2, 3]);
      expect(nota).toMatch(/^O Regem numerou esta foto: é a [123] \(sem guardar: 1, 2 e 3\)\. Correm 2 casos de queda de luz: /);
      expect(nota).toMatch(/Freezer da batata/);
      expect(nota).toMatch(/Forno/);
    });

    it('nada entra antes do toque; com ele, as três vão para o caso, e não esperam mais', async () => {
      const m = await mostra(r.marina, 'guardar_fotos_do_caso', AS_TRES);
      expect(claro(m.texto)).toMatch(/^Guardar no caso da luz\.\nFreezer da batata: 3 fotos\.\nA etiqueta: quinta, 28\/01, às 10:40\.\nO visor: quinta, 28\/01, às 10:40\.\nA comida: quinta, 28\/01, às 10:40\./);
      expect(m.botoes?.map((x) => x.titulo)).toEqual(['Guardar', 'Agora não']);
      expect(await noCaso()).toEqual([]);
      const [comecou, fim] = textos(await b.toca(r.marina, b.botao(m, 'Guardar')));
      expect(comecou).toBe('Guardando agora…');
      expect(fim).toMatch(/^✅ Feito às .* 3 fotos guardadas, com a hora\.\n\nO caso da luz: https:/);
      expect(await noCaso()).toEqual(['etiqueta', 'visor', 'comida']);
      expect(await numeros(r.marina)).toEqual([]);
      expect((await propoe(r.marina, 'guardar_fotos_do_caso', AS_TRES)).dados).toEqual({ erro: D.semFoto });
    });

    it('só vale a foto que a pessoa mandou: trocada no WhatsApp, ela não entra, e continua esperando', async () => {
      const { id } = await b.mandaAFoto(r.marina, 'o visor');
      const m = await mostra(r.marina, 'guardar_fotos_do_caso', { qual: 'freezer da batata', fotos: 'visor' });
      b.midias.set(id, aFotoDe('outra coisa'));
      expect(textos(await b.toca(r.marina, b.botao(m, 'Guardar')))[1]).toBe('Não deu: não consegui pegar a foto de novo no WhatsApp: mande outra vez. Nada foi feito.');
      expect(await noCaso()).toHaveLength(3);
      expect(await numeros(r.marina)).toEqual([1]);
    });

    it('passadas 24 horas a foto não vale mais, e a limpeza tira só as velhas, da empresa dela', async () => {
      const outra = await b.n.rede();
      await b.fotos.chegou(outra.ana.u, '700900', aFotoDe('de outra empresa'));
      b.n.agora('2027-01-29 10:41');
      await b.mandaAFoto(r.marina, 'a de hoje');
      expect(await numeros(r.marina)).toEqual([2]);
      expect(await b.fotos.limpar(Date.now(), r.t)).toBe(1);
      expect(await conta(`manutencao_foto_da_conversa where tenant_id = $1`, [r.t])).toBe(1);
      expect(await conta(`manutencao_foto_da_conversa where tenant_id = $1`, [outra.t])).toBe(1);
    });

    it('sem caso correndo não há nota; a foto da etiqueta entra na ficha do aparelho novo, com o que o Regem leu dela', async () => {
      const deVerdade = b.n.deFora.get(ManutencaoEtiquetaService);
      b.n.deFora.set(ManutencaoEtiquetaService, { paraALoja: async () => ({ marcaModelo: 'Calorato FC-90', serie: '7734012', btu: null, motivo: 'lida' }) });
      try {
        expect((await b.mandaAFoto(r.paulo, 'a etiqueta do forno')).nota).toBeNull();
        const m = await mostra(r.paulo, 'cadastrar_aparelho', { qual: 'Forno de lastro', tipo: 'fogao', fotos: 'etiqueta' }, ['cadastra o forno de lastro pela foto, não tenho a nota']);
        expect(claro(m.texto)).toMatch(/Marca e modelo: Calorato FC-90\.\nNúmero de série: 7734012\./);
        expect(textos(await b.toca(r.paulo, b.botao(m, 'Está certo')))[1]).toMatch(/Aparelho cadastrado\./);
        expect(await b.n.q(`select marca_modelo, serie, unidade_id, etiqueta_ref is not null as com_foto from aparelho where tenant_id = $1 and nome = 'Forno de lastro'`, [r.t])).toEqual([
          { marca_modelo: 'Calorato FC-90', serie: '7734012', unidade_id: r.norte, com_foto: true },
        ]);
      } finally {
        b.n.deFora.set(ManutencaoEtiquetaService, deVerdade);
      }
    });

    it('de quem não cuida da manutenção nada fica, nem o que não é foto; e a leitura que cai não segura a conversa nem conta nada ao registro', async () => {
      const antes = await numeros(r.paulo);
      await b.comOPerfil(r.paulo, { checklist: true });
      try {
        expect((await b.mandaAFoto(r.paulo, 'o freezer')).nota).toBeNull();
      } finally {
        await b.comOPerfil(r.paulo, { checklist: true, manutencao: true });
      }
      expect(await b.servico.daFoto(r.paulo.u, '700950', Buffer.from('%PDF-1.7 nota do conserto'))).toBeNull();
      expect(await numeros(r.paulo)).toEqual(antes);

      expect((await b.n.semLer('caso_de_luz', () => b.mandaAFoto(r.marina, 'o freezer da batata'))).nota).toBeNull();
      const log = b.n.registros.join('\n');
      expect(log).toMatch(/a manutenção não ficou sabendo da foto da conversa \(57014\)/);
      for (const dado of ['batata', r.t, r.centro, 'Marina', '7000']) expect(log).not.toContain(dado);
    });
  });

  // ─── O prazo que não está dando: quem decide pode ser o presidente ────────────────────────────────────────────────

  describe('o prazo que não está dando', () => {
    const antes = process.env.MISTER_PEDIR_AO_PRESIDENTE;
    afterAll(() => {
      if (antes === undefined) delete process.env.MISTER_PEDIR_AO_PRESIDENTE;
      else process.env.MISTER_PEDIR_AO_PRESIDENTE = antes;
    });
    // Quem tem duas lojas diz de qual; o gerente, que só tem uma, não.
    const mudar = (p: Manha['ana'], naManutencao: Record<string, unknown> = {}): Promise<any> =>
      b.chama(p, 'propor_acao', { acao: 'mudar_prazo_da_manutencao', naManutencao: { qual: p === r.ana ? 'caixa de gordura da Loja Norte' : 'caixa de gordura', ...naManutencao } });
    let gordura: string;

    beforeAll(async () => {
      b.n.agora('2027-01-19 10:40');
      gordura = await b.n.novoServico(r.paulo, { chave: 'gordura', empresa: true, origem: 'loja', prazoN: 90, prazoUnidade: 'dia', ultimaEm: '2026-05-12' });
      for (const dia of ['2026-08-01', '2026-10-14']) {
        await b.n.anotar(r.paulo, 'falha', gordura, { dia });
        await b.n.anotar(r.paulo, 'feito', gordura, { dia, valorCentavos: 28_000 });
      }
    });
    beforeEach(() => b.n.agora('2027-01-19 10:40'));
    const cada = async (): Promise<string> => (await r.paulo.servico(gordura)).prazo.cada;

    it('o gerente vê a conta sem quanto custa a mais, e o presidente vê o valor; "Deixar como está" não muda nada', async () => {
      const [dele, dela] = [(await mudar(r.paulo)).mensagens[0] as Mensagem, (await mudar(r.ana)).mensagens[0] as Mensagem];
      expect(claro(dele.texto)).toMatch(/com 81 e com 74 dias\.[\s\S]*Fica: a cada 60 dias, 6 limpezas por ano\./);
      expect(dele.texto).not.toMatch(/R\$|oculto|A mais/);
      expect(claro(dela.texto)).toContain('A mais por ano: R$ 560,00 (pelo preço da última, R$ 280,00).');
      expect(dele.botoes?.map((x) => x.titulo)).toEqual(['Mudar', 'Deixar como está']);
      expect((await b.toca(r.paulo, b.botao(dele, 'Deixar como está'))).map((x) => x.texto)).toEqual(['Combinado, o prazo fica como está.']);
      await b.toca(r.ana, b.botao(dela, 'Deixar como está'));
      expect(await cada()).toBe('A cada 90 dias');
    });

    it('"deixa eu ver com o dono", sem o pedido ao presidente ligado: nada muda, e a conversa não diz que perguntou', async () => {
      delete process.env.MISTER_PEDIR_AO_PRESIDENTE;
      expect(await mudar(r.paulo, { aoPresidente: 'sim' })).toEqual({ ok: true, dados: { siga: T.semLevarAoPresidente } });
      expect(await cada()).toBe('A cada 90 dias');
    });

    it('com o pedido ligado: o gerente toca, o presidente recebe e decide, e o gerente fica sabendo, sem nenhum valor', async () => {
      process.env.MISTER_PEDIR_AO_PRESIDENTE = '1';
      // Dentro das 24 horas de conversa, o presidente recebe o pedido inteiro.
      await b.n.q(`update mister_vinculo set ultima_entrada_em = '2027-01-19 09:00-03' where colaborador_id = $1`, [r.ana.u.colaboradorId]);
      const t = await mudar(r.paulo, { aoPresidente: 'sim' });
      expect(t.dados).toEqual({ siga: T.comOPresidente('Ana') });
      const oferta = t.mensagens[0] as Mensagem;
      expect(oferta.texto).not.toMatch(/R\$\s*\d/);

      const para = (p: Manha['ana'], ditas: (Mensagem & { para: string })[]): Mensagem[] => ditas.filter((x) => x.para === b.telefoneDe(p));
      const pedido = await b.toca(r.paulo, b.botao(oferta, 'Pedir ao presidente'));
      expect(para(r.paulo, pedido).at(-1)!.texto).toMatch(/pedi a Ana\. Te aviso quando ele responder\./);
      const [paraAna] = para(r.ana, pedido);
      expect(claro(paraAna.texto)).toMatch(/^📨 Pedido de Paulo \(gerente\)\. Só você autoriza:\nMudar o prazo da manutenção\.[\s\S]*A mais por ano: R\$ 560,00/);
      expect(await cada()).toBe('A cada 90 dias');

      const decidido = await b.toca(r.ana, b.botao(paraAna, 'Mudar'));
      expect(claro(para(r.ana, decidido).at(-1)!.texto)).toMatch(/^✅ Feito às .* Prazo mudado\.\nA próxima: /);
      expect(para(r.paulo, decidido).map((x) => x.texto)).toEqual([expect.stringMatching(/^✅ Ana autorizou o seu pedido: Prazo mudado\./)]);
      expect(await cada()).toBe('A cada 60 dias');
    });
  });
});
