import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { ManutencaoEtiquetaService } from '../../manutencao/manutencao-etiqueta.service';
import { PedidoManutencaoService } from '../../pedido-manutencao/pedido-manutencao.service';
import { PROTOCOLO } from '../luz/caso.teste-spec';
import { abrirANuvem, ms, type NuvemDeTeste, recusa } from '../manutencao-nuvem.teste-spec';
import { type AcaoDaManutencao, lerDitado, TEXTOS_DO_DITADO_DA_MANUTENCAO } from './ditado-da-manutencao';
import { A_MANHA, type Manha, montarAManha } from './manha.teste-spec';
import { type Feito, type FotosDaConversa, type RespostaDaManutencao, SEM_FOTOS } from './manutencao-pelo-mister.service';
import { lerPerguntaDaManutencao } from './na-conversa';
import type { ToqueNoAviso, VouFazer } from './vou-fazer';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_DO_TESTE = process.env.TEST_PG_URL;
const comBanco = URL_DO_TESTE ? describe : describe.skip;
jest.setTimeout(240_000);

// A MANUTENÇÃO NA CONVERSA COM O MISTER, no banco de verdade, na manhã do desenho (28/01/2027): o que cada pessoa lê e o que cada toque grava, pelos
// serviços das telas. A escolha das palavras está na `na-conversa.spec.ts`.
comBanco('a manutenção na conversa (Postgres)', () => {
  let n: NuvemDeTeste;
  let r: Manha;

  beforeAll(async () => {
    n = await abrirANuvem(URL_DO_TESTE!);
    n.correio.noEmail = async () => n.correio.aceito();
    r = await montarAManha(n);
  });
  beforeEach(() => n.agora(A_MANHA));
  afterAll(() => n?.fechar());

  const pergunta = (p: { u: AuthUser }, en: Record<string, unknown> = {}, loja: string | null = p.u.unidadeId ?? null): Promise<RespostaDaManutencao> => n.peloMister.consultar(p.u, loja, lerPerguntaDaManutencao(en));
  const inteiro = (x: unknown): string => JSON.stringify(x).replace(/\u00a0/g, ' ');
  const rotas = (x: RespostaDaManutencao): string[] => x.links.map((l) => l.rota);

  describe('a consulta', () => {
    it('sem dizer o quê: um pouco de cada, com a luz primeiro, e o link da agenda', async () => {
      const t = await pergunta(r.ana);
      expect(t.ok).toBe(true);
      expect(t.dados).toMatchObject({ quantos: '2 manutenções na agenda e 5 aparelhos', comoEsta: expect.stringMatching(/^1 manutenção atrasada/) });
      expect((t.dados.pedemVoce as string[])[0]).toBe('Freezer da batata: a vistoria é hoje (Loja Centro). A distribuidora tem até o fim do dia.');
      expect(rotas(t)).toEqual(['/manutencao?parte=agenda']);
    });

    it('"e a agenda?", "e os aparelhos?": as listas da tela, na loja da pessoa', async () => {
      const agenda = await pergunta(r.marina, { assuntoDaManutencao: 'agenda' });
      expect(agenda.dados.manutencoes).toEqual([expect.stringMatching(/^Caixa de gordura: limpeza\. Atrasada\./), expect.stringMatching(/^Coifa e duto: limpeza do duto, com laudo\. Chegou a hora\./)]);
      const doPaulo = await pergunta(r.paulo, { assuntoDaManutencao: 'aparelhos' });
      expect(doPaulo.dados.aparelhos).toEqual([expect.stringMatching(/^Geladeira da cozinha/)]);
      expect((await pergunta(r.ana, { assuntoDaManutencao: 'aparelhos' }, r.norte)).dados.aparelhos).toEqual([expect.stringMatching(/^Geladeira da cozinha/)]);
    });

    it('"e a luz?": com um caso só, ele vem inteiro, com cada data e o link dele', async () => {
      const t = await pergunta(r.marina, { assuntoDaManutencao: 'luz' });
      const [caso] = t.dados.casos as any[];
      expect(caso).toMatchObject({ aparelho: 'Freezer da batata', comoEsta: expect.stringMatching(new RegExp(`^Hoje é o último dia da vistoria\\. .*Protocolo ${PROTOCOLO}\\.$`)) });
      expect(caso.prazosDaDistribuidora[2]).toBe('Consertar, trocar ou pagar: Até quinta, 04/03, se responderem no último dia. São 20 dias depois da resposta. Faltam 35 dias.');
      expect(rotas(t)).toEqual([`/manutencao?parte=luz&abrir=${r.caso}`]);
      expect((await pergunta(r.paulo, { assuntoDaManutencao: 'luz' })).dados.nada).toMatch(/^Nenhum caso\./);
    });

    it('um aparelho pelo nome: a ficha, a conta e o orçamento, para quem vê valores; a gerente recebe a mesma ficha sem nenhum número', async () => {
      const t = await pergunta(r.ana, { assuntoDaManutencao: 'aparelhos', qualServicoOuAparelho: 'a geladeira de molhos' });
      expect(t).toMatchObject({ ok: true, dados: { aparelho: 'Geladeira dos molhos', consertarOuTrocar: { passouDoLimite: 'Sim, e ninguém decidiu ainda', leia: expect.stringMatching(/A decisão é sua\.$/) } } });
      expect(inteiro(t.dados)).toContain('É 53% do preço de um novo');
      expect(rotas(t)).toEqual([`/manutencao?parte=aparelhos&abrir=${r.molhos}`]);

      const dela = await pergunta(r.marina, { qualServicoOuAparelho: 'geladeira dos molhos' });
      expect(dela.dados).toMatchObject({ aparelho: 'Geladeira dos molhos', valores: expect.stringMatching(/presidente/) });
      expect(dela.dados).not.toHaveProperty('consertarOuTrocar');
    });

    it('nenhuma pergunta, em nenhum assunto, mostra reais a quem não vê valores', async () => {
      const nomes = ['', 'geladeira dos molhos', 'coifa', 'caixa de gordura', 'freezer da batata', 'forno'];
      for (const p of [r.marina, r.rafael])
        for (const assuntoDaManutencao of ['', 'agenda', 'aparelhos', 'luz'])
          for (const qualServicoOuAparelho of nomes) {
            const t = inteiro(await pergunta(p, { assuntoDaManutencao, qualServicoOuAparelho }));
            expect([p.u.nome, assuntoDaManutencao, qualServicoOuAparelho, t.match(/R\$\s*-?\d|\d\s?%/)?.[0] ?? null]).toEqual([p.u.nome, assuntoDaManutencao, qualServicoOuAparelho, null]);
          }
    });

    it('"a coifa": a limpeza na agenda e a ficha do aparelho, com os orçamentos lado a lado', async () => {
      const t = (await pergunta(r.ana, { qualServicoOuAparelho: 'a coifa' })) as any;
      expect(t.dados.doAparelho.aparelho).toBe('Coifa e duto');
      expect(t.dados.daManutencao).toMatchObject({ manutencao: 'Coifa e duto: limpeza do duto, com laudo', naoAtesto: expect.stringMatching(/não viu o serviço/) });
      expect(inteiro(t.dados.daManutencao.orcamento.empresas)).toContain('Exaustec: respondeu. Preço: R$ 980,00. Pode vir terça, 09/02.');
      // O laudo mora em Vencimentos: o link vai junto.
      expect(rotas(t)).toEqual([`/manutencao?parte=agenda&abrir=${r.duto}`, '/vencimentos', `/manutencao?parte=aparelhos&abrir=${r.coifa}`]);
    });

    it('um nome que serve a dois pergunta qual; o que não existe volta com os que existem; o da outra loja a gerente não acha', async () => {
      expect(await pergunta(r.ana, { qualServicoOuAparelho: 'geladeira' })).toEqual({
        ok: false, links: [], dados: { erro: 'Há mais de um: Geladeira da cozinha (Loja Norte); Geladeira dos molhos (Loja Centro). Pergunte qual, e chame de novo com o nome inteiro.' },
      });
      expect((await pergunta(r.ana, { qualServicoOuAparelho: 'geladeira da Loja Norte' })).dados.aparelho).toBe('Geladeira da cozinha');
      const nada = await pergunta(r.marina, { qualServicoOuAparelho: 'geladeira da cozinha' });
      expect(nada.ok).toBe(false);
      expect(nada.dados.erro).toMatch(/^Não achei "geladeira da cozinha"\. O que existe: .*Forno/);
      expect(nada.dados.erro).not.toMatch(/Geladeira da cozinha|Loja Norte/);
    });

    it('a luz pelo nome do aparelho: o caso; sem caso, a ficha com a frase', async () => {
      expect((await pergunta(r.ana, { assuntoDaManutencao: 'luz', qualServicoOuAparelho: 'freezer' })).dados).toMatchObject({ aparelho: 'Freezer da batata', textosProntos: expect.any(Array) });
      expect((await pergunta(r.ana, { assuntoDaManutencao: 'luz', qualServicoOuAparelho: 'forno' })).dados).toMatchObject({ aparelho: 'Forno', quedaDeLuz: 'Nenhum caso de queda de luz com este aparelho' });
    });

    it('o texto pronto sai inteiro numa mensagem dele, igual ao da tela, e a conversa guarda só que ele foi', async () => {
      const t = await pergunta(r.rafael, { textoProntoDaLuz: 'pedido' });
      const tela = await n.casos.ver(r.rafael.u, r.centro, r.caso);
      expect(t.textos).toEqual([{ texto: tela.textos.find((x) => x.chave === 'pedido')!.texto, memoria: '(mandei o texto pronto "O pedido à distribuidora", do caso do aparelho Freezer da batata)' }]);
      expect(t.textos![0].texto).toMatch(/^Peço o ressarcimento de um aparelho danificado por uma queda de energia\./);
      expect(inteiro(t.dados)).not.toMatch(/Peço o ressarcimento/);
      expect(t.dados.quemManda).toMatch(/pessoa/);

      const semEle = await pergunta(r.rafael, { textoProntoDaLuz: 'ouvidoria' });
      expect(semEle.ok).toBe(false);
      expect(semEle.dados.erro).toMatch(/^Este texto não cabe no caso agora\. Os que existem: O pedido à distribuidora/);
      expect((await pergunta(r.paulo, { textoProntoDaLuz: 'pedido' })).dados.erro).toBe('Nenhum caso de queda de luz aberto. O pedido, os prazos e os textos nascem com o caso.');
    });
  });

  // De onde vem cada palavra e cada valor está na `vou-fazer.spec.ts`: aqui, `falas` nulo é o que já foi conferido.
  describe('o toque', () => {
    type Pessoa = { u: AuthUser };
    const prepara = (p: Pessoa, acao: AcaoDaManutencao, campos: Record<string, unknown>, loja: string | null = p.u.unidadeId ?? null, fotos = SEM_FOTOS) =>
      n.peloMister.preparar(p.u, loja, acao, lerDitado(campos), { falas: null, semValores: false, fotos });
    const pronto = async (p: Pessoa, acao: AcaoDaManutencao, campos: Record<string, unknown>, loja?: string | null, fotos?: FotosDaConversa): Promise<VouFazer> => {
      const v = await prepara(p, acao, campos, loja, fotos);
      if ('erro' in v) throw new Error(`não preparou: ${v.erro}`);
      return v;
    };
    const toca = (p: Pessoa, v: VouFazer, chave: string = randomUUID(), fotos?: FotosDaConversa): Promise<Feito> => n.peloMister.executar(p.u, v.lojaId, v, chave, Date.now(), fotos);
    const lido = (f: Feito): string => f.texto.replace(/\u00a0/g, ' ');
    const conta = async (sql: string, valores: unknown[]): Promise<number> => (await n.q(`select count(*)::int as n from ${sql}`, valores))[0].n;

    it('a manutenção feita entra na agenda uma vez por toque; a mensagem velha não passa por cima do que alguém anotou', async () => {
      const campos = { qual: 'caixa de gordura', quantoCustou: '480', dia: '2027-01-27' };
      const v = await pronto(r.marina, 'manutencao_feita', campos);
      const velha = await pronto(r.marina, 'manutencao_feita', { ...campos, dia: '2027-01-28' });
      const chave = randomUUID();
      expect(await toca(r.marina, v, chave)).toEqual({ texto: 'Guardado, com a data e quem anotou.\nA próxima fica para terça, 27/04.', links: [{ rotulo: 'A manutenção', rota: `/manutencao?parte=agenda&abrir=${r.gordura}` }] });
      await toca(r.marina, v, chave);
      const [linha, ...outras] = await n.q(`select dia::text as dia, quem_fez, valor_centavos::int as valor, por from manutencao_registro where servico_id = $1 and dia >= '2027-01-01'`, [r.gordura]);
      expect([linha, outras]).toEqual([{ dia: '2027-01-27', quem_fez: 'Esgoto Fácil', valor: 48_000, por: r.marina.u.colaboradorId }, []]);
      expect(await recusa(toca(r.marina, velha))).toMatchObject({ status: 409, code: 'SERVICO_MUDOU' });
      expect(await prepara(r.marina, 'manutencao_feita', { qual: 'gordura', dia: '2027-01-27' })).toEqual({ erro: 'Já está anotado que foi feito em quarta, 27/01. Não proponha de novo.' });
    });

    it('o prazo que não está dando muda para o que a conta propõe, e o gerente não vê quanto custa a mais', async () => {
      n.agora('2027-01-19 10:40');
      const doNorte = await n.novoServico(r.paulo, { chave: 'gordura', empresa: true, origem: 'loja', prazoN: 90, prazoUnidade: 'dia', ultimaEm: '2026-05-12' });
      expect(await prepara(r.paulo, 'mudar_prazo_da_manutencao', { qual: 'gordura' })).toMatchObject({ erro: expect.stringMatching(/^Nada mostra que o prazo desta manutenção esteja curto/) });
      for (const dia of ['2026-08-01', '2026-10-14']) {
        await n.anotar(r.paulo, 'falha', doNorte, { dia });
        await n.anotar(r.paulo, 'feito', doNorte, { dia, valorCentavos: 28_000 });
      }
      const [dele, dela] = [await pronto(r.paulo, 'mudar_prazo_da_manutencao', { qual: 'caixa de gordura' }), await pronto(r.ana, 'mudar_prazo_da_manutencao', { qual: 'gordura da Loja Norte' })];
      expect(dele.linhas.join(' ')).toMatch(/com 81 e com 74 dias\. Hoje: a cada 90 dias, 4 limpezas por ano\. Fica: a cada 60 dias/);
      expect(dele.linhas.join(' ')).not.toMatch(/R\$|A mais/);
      expect(dela.linhas.at(-1)!.replace(/\u00a0/g, ' ')).toBe('A mais por ano: R$ 560,00 (pelo preço da última, R$ 280,00).');
      expect(lido(await toca(r.paulo, dele))).toBe('Prazo mudado.\nA próxima: já passou: seria em domingo, 13/12/2026.');
      expect((await r.paulo.servico(doNorte)).prazo.cada).toBe('A cada 60 dias');
      // A mesma proposta, na mão da presidente, já é velha.
      expect(await recusa(toca(r.ana, dela))).toMatchObject({ status: 409, code: 'SERVICO_MUDOU' });
    });

    it('o pedido de conserto nasce ligado ao aparelho, com quem pediu; com um aberto, não abre outro', async () => {
      const campos = { qual: 'geladeira dos molhos', contou: 'Não está gelando direito', prioridade: 'alta' };
      const v = await pronto(r.marina, 'abrir_conserto', campos);
      const chave = randomUUID();
      expect(await toca(r.marina, v, chave)).toEqual({ texto: 'Pedido aberto. Acompanhe em Tarefas › Manutenção, em Pedidos.', links: [{ rotulo: 'Os pedidos de manutenção', rota: '/manutencao' }] });
      await toca(r.marina, v, chave);
      expect(await n.q(`select id, titulo, equipamento_ref, prioridade, unidade_id, criado_por_id, status from pedido_manutencao where aparelho_id = $1`, [r.molhos])).toEqual([
        { id: chave, titulo: 'Geladeira dos molhos: não está gelando direito', equipamento_ref: 'Geladeira dos molhos', prioridade: 'alta', unidade_id: r.centro, criado_por_id: r.marina.u.colaboradorId, status: 'aberto' },
      ]);
      expect(await prepara(r.ana, 'abrir_conserto', { ...campos, qual: 'molhos' })).toMatchObject({ erro: expect.stringMatching(/^Já há um pedido aberto desde /) });
    });

    it('antes da vistoria, o conserto fica anotado no caso no mesmo toque; se o caso mudou no meio, nada é feito', async () => {
      const campos = { qual: 'freezer da batata', contou: 'Preciso dele hoje' };
      const velho = await pronto(r.marina, 'abrir_conserto', campos);
      expect(velho.linhas.at(-1)).toMatch(/^A vistoria ainda não aconteceu\. Se consertar antes de quinta, 28\/01, guarde dois orçamentos/);
      await r.rafael.nuvem.passo(r.caso, { tipo: 'protocolo', dia: '2027-01-28', numero: 'P-77' });
      expect(await recusa(toca(r.marina, velho))).toMatchObject({ status: 409, code: 'CASO_MUDOU' });
      expect(await conta(`pedido_manutencao where aparelho_id = $1`, [r.batata])).toBe(0);

      const chave = randomUUID();
      const novo = await pronto(r.marina, 'abrir_conserto', campos);
      const f = await toca(r.marina, novo, chave);
      expect(f.texto).toMatch(/^Pedido aberto\. Acompanhe em .*\nSe consertar antes de quinta, 28\/01, guarde/);
      await toca(r.marina, novo, chave);
      expect(await conta(`pedido_manutencao where aparelho_id = $1`, [r.batata])).toBe(1);
      expect(await conta(`caso_de_luz_passo where caso_id = $1 and tipo = 'conserto_antes'`, [r.caso])).toBe(1);
    });

    it('com a anotação já feita e o pedido que falha, a pessoa ouve o que ficou e o que faltou', async () => {
      const { id: caso } = await r.paulo.nuvem.abrirCaso({ aparelhoId: r.doNorte, caiuDia: '2027-01-27', caiuHora: '20:00', oQueHouve: 'Não liga', guardaComida: true });
      await r.paulo.nuvem.passo(caso, { tipo: 'pedido', dia: '2027-01-28', hora: '09:00' });
      const v = await pronto(r.paulo, 'abrir_conserto', { qual: 'geladeira da cozinha', contou: 'Não liga' });
      n.registros.length = 0;
      const deVerdade = n.deFora.get(PedidoManutencaoService);
      const caiu = Object.assign(new Error('Failed query: insert into pedido_manutencao params: Não liga'), { cause: Object.assign(new Error('terminating connection'), { code: '57P01' }) });
      n.deFora.set(PedidoManutencaoService, { criar: () => Promise.reject(caiu) });
      const f = await toca(r.paulo, v).finally(() => n.deFora.set(PedidoManutencaoService, deVerdade));
      expect(f.texto).toMatch(/^Ficou anotado no caso que o conserto é antes da vistoria, mas o pedido não foi aberto: abra em Tarefas › Manutenção\./);
      expect(await conta(`caso_de_luz_passo where caso_id = $1 and tipo = 'conserto_antes'`, [caso])).toBe(1);
      expect(n.registros).toEqual(['o segundo passo de um toque da manutenção falhou: [57P01] terminating connection']);
    });

    it('"o forno não ligou de novo": o caso com a queda dita, e a ficha dele como parado; a volta sem a hora fica sem a hora', async () => {
      const v = await pronto(r.marina, 'queda_de_luz', { aLuz: 'um_parou', qual: 'forno', contou: 'O visor não acende', dia: '2027-01-25', hora: '19:10' });
      const chave = randomUUID();
      const f = await toca(r.marina, v, chave);
      expect(f).toEqual({
        texto: 'Caso aberto. Peça hoje à distribuidora. O texto está pronto.\nQuem manda é uma pessoa da loja, pelo site ou pelo telefone deles. Eu guardo a cópia.',
        links: [{ rotulo: 'O caso da luz', rota: `/manutencao?parte=luz&abrir=${chave}` }],
      });
      await toca(r.marina, v, chave);
      expect((await r.marina.aparelho(r.forno)).parado).toBeTruthy();
      expect(await n.q(`select tipo, dia::text as dia from aparelho_parada where aparelho_id = $1`, [r.forno])).toEqual([{ tipo: 'parou', dia: '2027-01-25' }]);
      expect(await n.q(`select q.origem, q.resposta, q.voltou_em, c.o_que_houve from caso_de_luz c join queda_de_luz q on q.id = c.queda_id where c.id = $1`, [chave])).toEqual([
        { origem: 'pessoa', resposta: 'parou', voltou_em: null, o_que_houve: 'O visor não acende' },
      ]);
      expect(await prepara(r.marina, 'queda_de_luz', { aLuz: 'um_parou', qual: 'forno', contou: 'O visor não acende', dia: '2027-01-25', hora: '19:10' })).toMatchObject({ erro: expect.stringMatching(/^Já há um caso aberto deste aparelho/) });
    });

    it('com o aparelho mexido no meio, o caso abre do mesmo jeito, e a pessoa ouve que falta anotar na ficha', async () => {
      const v = await pronto(r.marina, 'queda_de_luz', { aLuz: 'um_parou', qual: 'coifa', contou: 'O motor não gira', dia: '2027-01-25', hora: '19:10' });
      await r.marina.ficha(r.coifa, { versao: await n.versaoDoAparelho(r.marina, r.coifa), serie: 'CX-1' });
      const f = await toca(r.marina, v);
      expect(f.texto).toMatch(/^Caso aberto\. .*\nNão consegui anotar na ficha que ele está parado: anote por lá\.\nQuem manda é uma pessoa/);
      expect(await conta(`aparelho_parada where aparelho_id = $1`, [r.coifa])).toBe(0);
    });

    it('"nada parou": responde à pergunta da loja, uma vez; em duas lojas, pergunta qual', async () => {
      const servidor = await n.servidorDa(r.t, r.centro);
      const [centro, norte] = [await n.quedaDoServidor(r.t, r.centro, Date.now() - 3_600_000, Date.now() - 3_000_000, servidor), await n.quedaDoServidor(r.t, r.norte, Date.now() - 3_600_000, null)];
      expect(await prepara(r.ana, 'queda_de_luz', { aLuz: 'nada_parou' })).toEqual({ erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.loja });
      const v = await pronto(r.marina, 'queda_de_luz', { aLuz: 'nada_parou' });
      expect(await toca(r.marina, v)).toEqual({ texto: 'Guardado: nenhum aparelho parou.', links: [] });
      expect(await n.q(`select id, resposta from queda_de_luz where id in ($1, $2) order by resposta nulls last`, [centro, norte])).toEqual([{ id: centro, resposta: 'nada_parou' }, { id: norte, resposta: null }]);
      expect(await prepara(r.marina, 'queda_de_luz', { aLuz: 'nao_foi_luz' })).toEqual({ erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.semPergunta });
      expect(await prepara(r.marina, 'queda_de_luz', {})).toEqual({ erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.aLuz });
    });

    it('"ninguém veio" entra no caso, e a resposta diz a próxima data; em dois casos abertos, pergunta de qual', async () => {
      expect(await prepara(r.marina, 'anotar_no_caso_da_luz', { passo: 'ninguem_veio' })).toMatchObject({ erro: expect.stringMatching(/^Há mais de um: .*Freezer da batata/) });
      const v = await pronto(r.marina, 'anotar_no_caso_da_luz', { qual: 'o freezer da batata', passo: 'ninguem_veio' });
      const f = await toca(r.marina, v);
      // O dia ainda não acabou.
      expect(f).toEqual({ texto: 'Guardado. Eles têm até quinta, 28/01 para vir olhar.', links: [{ rotulo: 'O caso da luz', rota: `/manutencao?parte=luz&abrir=${r.caso}` }] });
      expect(await prepara(r.marina, 'anotar_no_caso_da_luz', { qual: 'freezer', passo: 'ninguem_veio' })).toMatchObject({ erro: expect.stringMatching(/^Já está anotado que ninguém veio neste dia\./) });
      const vieram = await pronto(r.marina, 'anotar_no_caso_da_luz', { qual: 'freezer', passo: 'vieram', deixaramPapel: true });
      expect((await toca(r.marina, vieram)).texto).toBe('Guardado. Eles têm até sexta, 12/02 para responder.');
    });

    it('o aparelho novo entra na loja de quem pediu; quem vê duas lojas diz em qual', async () => {
      const campos = { qual: 'Estufa de pães', tipo: 'fogao' };
      expect(await prepara(r.ana, 'cadastrar_aparelho', campos)).toEqual({ erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.loja });
      const v = await pronto(r.ana, 'cadastrar_aparelho', campos, r.norte);
      const chave = randomUUID();
      expect(await toca(r.ana, v, chave)).toEqual({
        texto: 'Aparelho cadastrado.\nSem a data da compra: a garantia fica "sem data" até alguém achar a nota.',
        links: [{ rotulo: 'A ficha do aparelho', rota: `/manutencao?parte=aparelhos&abrir=${chave}` }],
      });
      expect(await n.q(`select nome, tipo, unidade_id, comprado_em from aparelho where id = $1`, [chave])).toEqual([{ nome: 'Estufa de pães', tipo: 'fogao', unidade_id: r.norte, comprado_em: null }]);
      expect(await prepara(r.paulo, 'cadastrar_aparelho', campos)).toMatchObject({ erro: expect.stringMatching(/^Já existe "Estufa de pães" nesta loja\./) });
      // A mesma proposta com outro id já não cabe: o nome é um por loja.
      expect(await recusa(toca(r.ana, v))).toMatchObject({ code: 'NOME_REPETIDO' });
    });

    /** As fotos que a pessoa mandou nesta manhã; `perdidas`: as que o WhatsApp não devolve mais. */
    const mandou = (horas: string[], perdidas: number[] = []): FotosDaConversa & { pegas: string[] } => {
      const pegas: string[] = [];
      const fotos = horas.map((h, i) => ({ numero: i + 1, midiaId: `70000${i + 1}`, sha256: String(i + 1).repeat(64), em: ms(`2027-01-28 ${h}`) }));
      const arquivo = { originalname: 'foto', buffer: Buffer.from('89504e470d0a1a0a', 'hex'), mimetype: 'image/png', size: 8 };
      return { pegas, mandadas: async () => fotos, deNovo: async ({ midiaId }) => (pegas.push(midiaId), perdidas.some((x) => midiaId === `70000${x}`) ? null : arquivo) };
    };
    const NO_CASO = { rotulo: 'O caso da luz', rota: '' };

    it('as fotos entram no caso, uma vez por toque, cada uma com o dia dela; a que o WhatsApp não devolve é pedida de novo', async () => {
      const link = { ...NO_CASO, rota: `/manutencao?parte=luz&abrir=${r.caso}` };
      const dela = mandou(['09:41', '09:41', '09:42'], [2]);
      const v = await pronto(r.marina, 'guardar_fotos_do_caso', { qual: 'freezer da batata', fotos: '1 etiqueta, 2 visor, 3 comida' }, undefined, dela);
      expect(v.linhas).toEqual(['Freezer da batata: 3 fotos.', 'A etiqueta: quinta, 28/01, às 09:41.', 'O visor: quinta, 28/01, às 09:41.', 'A comida: quinta, 28/01, às 09:42.']);
      expect(dela.pegas).toEqual([]);
      const chave = randomUUID();
      expect(await toca(r.marina, v, chave, dela)).toEqual({ texto: '2 fotos guardadas, com a hora. Uma não ficou: o visor. Mande de novo.', links: [link], guardadas: ['700001', '700003'] });
      // O mesmo toque de novo só busca a que faltou.
      dela.pegas.length = 0;
      expect((await toca(r.marina, v, chave, dela)).guardadas).toEqual(['700001', '700003']);
      expect(dela.pegas).toEqual(['700002']);
      expect(await n.q(`select como, dia::text as dia, por, foto_ref like '%' || $2 || '%' as da_empresa from caso_de_luz_passo where caso_id = $1 and tipo = 'foto' order by ordem`, [r.caso, r.t])).toEqual(
        ['etiqueta', 'comida'].map((como) => ({ como, dia: '2027-01-28', por: r.marina.u.colaboradorId, da_empresa: true })),
      );
    });

    it('nenhuma foto veio: a recusa sobe com o motivo; e o que cai no meio não vai para o registro com o que a pessoa disse', async () => {
      const dela = mandou(['09:50'], [1]);
      const v = await pronto(r.marina, 'guardar_fotos_do_caso', { qual: 'forno', fotos: 'etiqueta' }, undefined, dela);
      expect(await recusa(toca(r.marina, v, randomUUID(), dela))).toMatchObject({ status: 409, code: 'FOTO_NAO_VEIO', message: 'Não consegui pegar a foto de novo no WhatsApp: mande outra vez.' });
      n.registros.length = 0;
      const caiu = Object.assign(new Error('Failed query: select foto params: 700001'), { cause: Object.assign(new Error('terminating connection'), { code: '57P01' }) });
      await expect(toca(r.marina, v, randomUUID(), { ...dela, deNovo: () => Promise.reject(caiu) })).rejects.toBe(caiu);
      expect(n.registros).toEqual(['uma foto da conversa não entrou no caso: [57P01] terminating connection']);
      expect(await conta(`caso_de_luz_passo where tipo = 'foto' and caso_id = $1`, [(v.grava as { casoId: string }).casoId])).toBe(0);
      expect(await prepara(r.marina, 'guardar_fotos_do_caso', { qual: 'forno', fotos: 'etiqueta' })).toEqual({ erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.semFoto });
    });

    it('a foto da etiqueta é lida antes do toque e só entra na ficha com ele; se ela sumir, o aparelho entra do mesmo jeito', async () => {
      const lidas: unknown[] = [];
      const deVerdade = n.deFora.get(ManutencaoEtiquetaService);
      n.deFora.set(ManutencaoEtiquetaService, { paraALoja: async (onde: unknown) => (lidas.push(onde), { marcaModelo: 'Calorato FC-90', serie: '7734012', btu: null, motivo: 'lida' }) });
      try {
        const dela = mandou(['09:55']);
        const campos = { qual: 'Forno de lastro', tipo: 'fogao', fotos: 'etiqueta' };
        // O que falta se pergunta antes de gastar a leitura.
        expect(await prepara(r.marina, 'cadastrar_aparelho', { ...campos, tipo: '' }, undefined, dela)).toEqual({ erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.tipo });
        expect([lidas, dela.pegas]).toEqual([[], []]);
        expect(await prepara(r.marina, 'cadastrar_aparelho', campos, undefined, mandou(['09:55'], [1]))).toEqual({ erro: TEXTOS_DO_DITADO_DA_MANUTENCAO.fotoNaoVeio });

        const v = await pronto(r.marina, 'cadastrar_aparelho', campos, undefined, dela);
        expect(lidas).toEqual([{ tenantId: r.t, unidadeId: r.centro }]);
        expect(v.linhas).toEqual(expect.arrayContaining(['Marca e modelo: Calorato FC-90.', 'Número de série: 7734012.']));
        const chave = randomUUID();
        expect((await toca(r.marina, v, chave, dela)).texto).toBe('Aparelho cadastrado.\nSem a data da compra: a garantia fica "sem data" até alguém achar a nota.');
        const naFicha = (id: string) => n.q(`select marca_modelo, serie, etiqueta_ref like '%' || $2 || '%' as com_foto from aparelho where id = $1`, [id, r.t]);
        expect(await naFicha(chave)).toEqual([{ marca_modelo: 'Calorato FC-90', serie: '7734012', com_foto: true }]);

        const outro = await pronto(r.marina, 'cadastrar_aparelho', { ...campos, qual: 'Chapa lisa' }, undefined, dela);
        const semAFoto = randomUUID();
        expect((await toca(r.marina, outro, semAFoto, mandou(['09:55'], [1]))).texto).toContain('A foto da etiqueta não ficou na ficha: ponha por lá.');
        expect(await naFicha(semAFoto)).toEqual([{ marca_modelo: 'Calorato FC-90', serie: '7734012', com_foto: null }]);
      } finally {
        n.deFora.set(ManutencaoEtiquetaService, deVerdade);
      }
    });

    it('quais casos correm nas lojas de cada um', async () => {
      const [dela, dele] = [await n.peloMister.casosEmAndamento(r.marina.u, r.centro), await n.peloMister.casosEmAndamento(r.paulo.u, r.norte)];
      expect(dela).toEqual(expect.arrayContaining(['Freezer da batata', 'Forno']));
      expect(dela.join()).not.toMatch(/Geladeira da cozinha/);
      expect(dele).toEqual(['Geladeira da cozinha']);
      expect(await n.peloMister.casosEmAndamento(r.ana.u, null)).toEqual(expect.arrayContaining(['Freezer da batata (Loja Centro)', 'Geladeira da cozinha (Loja Norte)']));
    });

    it('o que alguém trocou na proposta guardada não passa pela porta', async () => {
      const v = await pronto(r.marina, 'cadastrar_aparelho', { qual: 'Seladora', tipo: 'outro' });
      const trocado = { ...v, grava: { ...v.grava, corpo: { ...(v.grava as any).corpo, emUso: false } } } as VouFazer;
      expect(await recusa(toca(r.marina, trocado))).toMatchObject({ status: 400 });
    });
  });

  describe('o toque num aviso', () => {
    type Rede = Awaited<ReturnType<NuvemDeTeste['rede']>>;
    const toca = (p: { u: AuthUser }, loja: string, t: ToqueNoAviso, chave: string = randomUUID()): Promise<Feito> => n.peloMister.peloAviso(p.u, loja, t, chave);
    /** O freezer da batata, com o pedido de ontem: hoje é o último dia da vistoria. */
    async function casoDaBatata(x: Rede): Promise<string> {
      const batata = await n.novoAparelho(x.marina, { nome: 'Freezer da batata', tipo: 'gelo' });
      const { id } = await x.marina.nuvem.abrirCaso({ aparelhoId: batata, caiuDia: '2027-01-26', caiuHora: '21:32', oQueHouve: 'Não liga mais', guardaComida: true });
      await x.marina.nuvem.passo(id, { tipo: 'pedido', dia: '2027-01-27', hora: '09:50', numero: PROTOCOLO });
      return id;
    }
    // Pelo tipo: com o relógio parado, a hora dos dois é a mesma.
    const passos = (caso: string) => n.q(`select tipo, dia::text as dia, como from caso_de_luz_passo where caso_id = $1 and tipo <> 'pedido' order by tipo`, [caso]);

    it('a queda: a resposta entra uma vez, e quem toca depois com outra ouve o que já foi dito', async () => {
      const x = await n.rede();
      const queda = await n.quedaDoServidor(x.t, x.centro, ms('2027-01-28 07:10'), ms('2027-01-28 07:22'));
      const nada: ToqueNoAviso = { que: 'queda', id: queda, resposta: 'nada_parou' };
      const chave = randomUUID();
      for (let i = 0; i < 2; i++) expect(await toca(x.marina, x.centro, nada, chave)).toEqual({ texto: 'Guardado: nenhum aparelho parou.', links: [] });
      expect(await recusa(toca(x.ana, x.centro, { ...nada, resposta: 'nao_foi_luz' }))).toMatchObject({ status: 409, code: 'QUEDA_RESPONDIDA' });
      expect(await recusa(toca(x.ana, x.centro, { ...nada, id: randomUUID() }))).toMatchObject({ status: 404, code: 'QUEDA_NAO_ENCONTRADA' });
      // A queda de uma loja não se responde por outra.
      expect(await recusa(toca(x.paulo, x.norte, nada))).toMatchObject({ status: 404, code: 'QUEDA_NAO_ENCONTRADA' });
      expect(await n.q(`select resposta, versao from queda_de_luz where id = $1`, [queda])).toEqual([{ resposta: 'nada_parou', versao: 2 }]);
    });

    it('"ninguém veio" no próprio dia avisa que eles ainda podem vir; a foto que entrou no meio não atrapalha', async () => {
      const x = await n.rede();
      const caso = await casoDaBatata(x);
      const toque: ToqueNoAviso = { que: 'vistoria', id: caso, veio: 'ninguem', dia: '2027-01-28' };
      await x.marina.nuvem.passo(caso, { tipo: 'foto', dia: '2027-01-28', como: 'visor', fotoRef: n.enderecoDaFoto(x.t) });
      const chave = randomUUID();
      const f = await toca(x.marina, x.centro, toque, chave);
      expect(f).toEqual({
        texto: 'Guardado. Eles têm até quinta, 28/01 para vir olhar.\nSe ninguém vier até o fim do dia, amanhã a loja já pode consertar, sem pedir autorização.',
        links: [{ rotulo: 'O caso da luz', rota: `/manutencao?parte=luz&abrir=${caso}` }],
      });
      expect(await toca(x.marina, x.centro, toque, chave)).toEqual(f);
      expect(await recusa(toca(x.ana, x.centro, toque))).toMatchObject({ status: 409, code: 'JA_ANOTADO' });
      expect(await passos(caso)).toEqual([{ tipo: 'foto', dia: '2027-01-28', como: 'visor' }, { tipo: 'ninguem_veio', dia: '2027-01-28', como: null }]);
    });

    it('no dia seguinte, a resposta é do dia que a mensagem disse; quem veio entra com o papel ou sem ele', async () => {
      const [x, y] = [await n.rede(), await n.rede()];
      const [caso, outro] = [await casoDaBatata(x), await casoDaBatata(y)];
      n.agora('2027-01-29 08:10');
      const f = await toca(x.ana, x.centro, { que: 'vistoria', id: caso, veio: 'ninguem', dia: '2027-01-28' });
      expect(f.texto).toBe('Guardado. O prazo era até quinta, 28/01. A loja já pode consertar.');
      expect(await passos(caso)).toEqual([{ tipo: 'ninguem_veio', dia: '2027-01-28', como: null }]);

      expect((await toca(y.marina, y.centro, { que: 'vistoria', id: outro, veio: 'sem_papel', dia: '2027-01-28' })).texto).toBe('Guardado. Eles têm até sexta, 12/02 para responder.');
      expect(await passos(outro)).toEqual([{ tipo: 'vistoria', dia: '2027-01-28', como: 'sem_papel' }]);
      expect(await recusa(toca(y.ana, y.centro, { que: 'vistoria', id: outro, veio: 'ninguem', dia: '2027-01-28' }))).toMatchObject({ status: 409, code: 'JA_ANOTADO' });
      // O caso da outra empresa não existe para esta.
      expect(await recusa(toca(y.ana, y.centro, { que: 'vistoria', id: caso, veio: 'com_papel', dia: '2027-01-28' }))).toMatchObject({ status: 404, code: 'CASO_NAO_ENCONTRADO' });
    });
  });
});
