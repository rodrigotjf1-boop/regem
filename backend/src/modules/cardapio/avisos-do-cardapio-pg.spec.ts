import { randomUUID } from 'node:crypto';
import { ALERGENOS } from '../../common/alergenos';
import { ASTERISCO, NAO_INFORMADO } from '../../common/avisos-do-prato';
import { doPrototipoDaSeguranca, semMarcas } from '../../common/prototipo-da-seguranca.teste-spec';
import { lerPelaPorta } from '../cozinha/dto/cozinha.dto';
import { ConferirRotuloDto } from '../estoque/dto/conferir-rotulo.dto';
import { SyncService } from '../sync/sync.service';
import { CardapioPapelService } from '../cardapio-papel/cardapio-papel.service';
import { lerOpcoesDaFolha, montarFolha, peDoAsterisco, peDosAlergenos, textoParaBraile } from '../cardapio-papel/folha';
import { lerAlergenosDoCardapio } from './alergenos-do-cardapio';
import { abrirOCardapio, conferido, recusa } from './avisos-do-cardapio.teste-spec';
import { procurarNoCardapio } from './robo-busca';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DO PRATO CONTRA POSTGRES (mig 628; TEST_PG_URL): a marca nasce no insumo, passa pela ficha e chega à tela "Avisos ao cliente",
// nas duas lojas do protótipo; o álcool com as três respostas; o rótulo que troca; quem pode mudar o quê; e a ida e volta com o servidor
// da loja.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('avisos-do-cardapio-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

/** Os nomes depois de "CONTÉM:" como conjunto: o protótipo os escreve noutra ordem (aqui é a da lista da Anvisa). */
const semOrdem = (t: string) => t.replace(/CONTÉM: ([^.]+)\./, (_, nomes: string) => `CONTÉM: ${nomes.split(', ').sort().join(', ')}.`);

descrever('os avisos do prato (Postgres)', () => {
  let c: ReturnType<typeof abrirOCardapio>;
  beforeAll(() => {
    c = abrirOCardapio(URL_PG!);
  });
  afterAll(() => c.fechar());
  beforeEach(() => {
    c.trilha.length = 0;
    c.agora('2027-01-19 10:40');
  });

  describe('os dez pratos do protótipo, nas duas lojas', () => {
    const P = doPrototipoDaSeguranca();

    it('a mesma situação, as mesmas marcas, o mesmo texto e a mesma faixa', async () => {
      const r = await c.redeDoPrototipo();
      for (const loja of ['centro', 'norte'] as const) {
        const tela = await r.conferencia(r[loja]);
        for (const p of P.pratos) {
          const l = tela.de(p.nome);
          expect([p.nome, l.aviso]).toEqual([p.nome, p.sit]);
          expect([p.nome, l.gluten === 'sim', l.lactose === 'sim', l.alcool.resposta === 'sim', l.cru.resposta === 'sim']).toEqual([p.nome, !!p.glu, !!p.lac, !!p.alcool, !!p.cru]);
          // A costelinha diz o álcool que se sabe, que o desenho deixava só na lista.
          const esperado = p.id === 'costela' ? `${P.textoP(p)} Contém álcool.` : P.textoP(p);
          expect([p.nome, semOrdem(l.texto)]).toEqual([p.nome, semOrdem(esperado)]);
        }
        expect(`${tela.faixa.titulo} ${tela.faixa.texto}`).toBe(semMarcas(P.tela(loja).faixa));
        expect(tela.asterisco.texto).toBe(P.asterisco);
      }
    });

    it('o que falta, quem conferiu, de onde vem o álcool e o que a regra de cada estado pede', async () => {
      const r = await c.redeDoPrototipo();
      const centro = await r.conferencia(r.centro);
      expect([centro.de('Costelinha ao bourbon').falta, centro.de('Molho picante').falta, centro.de('X-salada').falta, centro.de('Suco de laranja').falta]).toEqual([
        'Falta informar: Molho bourbon',
        'Sem ficha técnica: marque no próprio prato',
        'Pão com gergelim trocou de marca em 08/01',
        null,
      ]);
      expect(centro.de('Costelinha ao bourbon').alcool).toMatchObject({ resposta: 'sim', de: ['Molho bourbon'], falta: ['Costela suína'], respondePorSi: false });
      expect(centro.de('X-bacon especial')).toMatchObject({ conferidoPor: 'Marina Lopes', falta: null, aConferir: null, asterisco: null });
      expect(centro.de('Hambúrguer ao ponto')).toMatchObject({ asterisco: ASTERISCO, cru: { resposta: 'sim', proprio: 'sim' } });
      expect(centro.de('X-salada').aConferir).toBe('A conferir: um ingrediente trocou de marca ou de fornecedor.');
      // No Rio a regra não pede: não há fonte nem a parte dos aplicativos. Em São Paulo, a página da portaria.
      expect([centro.asterisco.fonte, centro.nosAplicativos, centro.faixa.fontes]).toEqual([null, null, []]);
      const norte = await r.conferencia(r.norte);
      expect(norte.asterisco.fonte).toMatch(/^Portaria CVS 3\/2026.*art\. 65/);
      expect(norte.nosAplicativos).toContain('iFood e a 99');
      expect(norte.faixa.fontes).toHaveLength(3);
      // Em "Todas as lojas", a regra mais próxima: a de São Paulo, mesmo com a do Rio na frente.
      expect((await r.conferencia(null)).faixa).toEqual(norte.faixa);
    });

    it('a gaveta de um prato lê só ele, sem a contagem da lista', async () => {
      const r = await c.redeDoPrototipo();
      const um: any = await c.produtos.alergenosDoCardapio(r.t, r.centro, r.pratos.xsalada);
      expect(um.produtos.map((p: any) => p.nome)).toEqual(['X-salada']);
      expect(um.faixa).toBeNull();
      expect(um.produtos[0]).toEqual((await r.conferencia(r.centro)).de('X-salada'));
    });
  });

  describe('o cliente lê o mesmo texto em todo lugar', () => {
    const A_CONFERIR = 'A conferir: um ingrediente trocou de marca ou de fornecedor.';
    /** A folha impressa, sem guardar o registro dela (a tabela é só da nuvem): o texto do braile leva tudo o que a da mesa leva. */
    const papel = async (t: string) => {
      const svc: any = new CardapioPapelService(c.db, c.auditoria);
      const opcoes = lerOpcoesDaFolha({ tipo: 'braile', letra: 'normal', descricao: true, adicionais: true, alergenos: true, taxaServico: false, pausados: false, categorias: null });
      const folha = montarFolha(await svc.lerCadastro(t), opcoes, await svc.avisosDosProdutos(t));
      const pe = { cautela: peDosAlergenos(folha, 'Avise a equipe.'), asterisco: peDoAsterisco(folha) };
      return { folha, texto: textoParaBraile(folha, { loja: 'Loja', data: '19/01/2027', ...pe, taxaServico: false }) };
    };

    it('na tela de conferência, no cardápio digital e no de papel; e o atendente recebe os mesmos fatos', async () => {
      const r = await c.redeDoPrototipo();
      const token = await r.publicar();
      const tela = await r.conferencia(r.norte);
      const menu: any = await c.cardapio.menu(token);
      const { folha, texto } = await papel(r.t);
      const noPapel = new Map(folha.secoes.flatMap((s) => s.itens).map((i) => [i.id, i]));
      const dados = await c.cardapio.dadosDaBuscaDoRobo(token);
      expect(menu.produtos).toHaveLength(10);
      for (const p of menu.produtos) {
        const l = tela.de(p.nome);
        expect([p.nome, p.avisos]).toEqual([p.nome, { texto: l.texto, aConferir: l.aConferir, cru: l.cru.resposta === 'sim' }]);
        const i = noPapel.get(p.id)!;
        expect([i.nome, i.alergenos]).toEqual([l.asterisco ? `${p.nome} *` : p.nome, l.aConferir ? `${l.texto} ${l.aConferir}` : l.texto]);
        const achado = procurarNoCardapio(menu, p.nome, dados).levam.find((x: any) => x.id === p.id) as any;
        const doRobo: string = achado.alergenos;
        if (l.aviso === 'sem') expect([p.nome, doRobo]).toEqual([p.nome, expect.stringContaining('não informado')]);
        for (const a of l.contem) expect([p.nome, doRobo.toLowerCase()]).toEqual([p.nome, expect.stringContaining(a.toLowerCase())]);
        expect([p.nome, /contém álcool/.test(doRobo.replace('não contém álcool', ''))]).toEqual([p.nome, l.alcool.resposta === 'sim']);
        expect([p.nome, /cru ou mal passado/.test(doRobo)]).toEqual([p.nome, l.cru.resposta === 'sim']);
        expect([p.nome, /ainda não conferiu o rótulo novo/.test(doRobo)]).toEqual([p.nome, l.aviso === 'conferir']);
      }
      // O pé: a frase do asterisco uma vez, e a pergunta onde há dúvida.
      expect(menu.loja.asterisco).toBe(ASTERISCO);
      expect(menu.loja.fraseDeCautela).toBeTruthy();
      expect(texto.split(ASTERISCO)).toHaveLength(2);
      expect(texto).toContain('Onde está "não informado" ou "a conferir", pergunte à equipe.');
      // Alguns por extenso, para quem lê a prova.
      const de = (nome: string) => menu.produtos.find((p: any) => p.nome === nome).avisos;
      expect(de('Molho picante')).toEqual({ texto: NAO_INFORMADO, aConferir: null, cru: false });
      expect(de('X-salada')).toEqual({ texto: expect.stringMatching(/^CONTÉM: /), aConferir: A_CONFERIR, cru: false });
      expect(de('Hambúrguer ao ponto').cru).toBe(true);
      // Em nenhum dos lugares alguém lê "sem álcool", e só o atendente diz "não contém", e só do que foi conferido.
      expect(JSON.stringify(menu.produtos.map((p: any) => p.avisos)) + texto).not.toMatch(/sem álcool|não contém/i);
    });

    it('a empresa que não marcou nada: cardápio, papel e busca como sempre, sem uma chave nem uma palavra nova', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'SP' }]);
      const pao = await e.insumo('Pão', { marcas: ['Casa do Pão'] });
      await e.prato('X-salada', { ficha: await e.ficha('X-salada', [pao]) });
      await e.prato('Cerveja lata', { ncm: '22030000' });
      const token = await e.publicar();
      const menu: any = await c.cardapio.menu(token);
      expect(menu.loja).not.toHaveProperty('asterisco');
      expect(menu.loja.fraseDeCautela).toBeNull();
      for (const p of menu.produtos) {
        expect(p).not.toHaveProperty('avisos');
        expect(p.alergenos).toBeNull();
      }
      const dados = await c.cardapio.dadosDaBuscaDoRobo(token);
      const { levam } = procurarNoCardapio(menu, 'cerveja', dados);
      expect(levam.map((x) => x.nome)).toEqual(['Cerveja lata']);
      expect(levam[0]).not.toHaveProperty('alergenos');
      const { texto } = await papel(e.t);
      expect(texto).toContain('X-salada. R$ 20,00.');
      expect(texto).not.toMatch(/alérgeno|não informado|álcool|\*/i);
    });

    it('quem marcou só o álcool, ou só o prato cru, também passa a dizer o que não sabe dos alérgenos', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      const vinho = await e.insumo('Vinho', { alcool: 'sim' });
      await e.prato('Taça de vinho', { item: vinho });
      await e.prato('Suco');
      const menu: any = await c.cardapio.menu(await e.publicar());
      const de = (nome: string) => menu.produtos.find((p: any) => p.nome === nome).avisos;
      expect(de('Taça de vinho').texto).toBe(`${NAO_INFORMADO} Contém álcool.`);
      expect(de('Suco').texto).toBe(NAO_INFORMADO);
      // Sem nenhum prato cru, o cardápio não leva a frase do asterisco.
      expect(menu.loja).not.toHaveProperty('asterisco');
    });
  });

  it('o estado que o Regem não sabe: a tela diz que não sabe, e não que ali a regra não pede', async () => {
    const e = await c.empresa([{ nome: 'Loja sem cadastro' }]);
    await e.prato('Suco');
    const tela = await e.conferencia(e.lojas[0]);
    expect(tela.faixa).toMatchObject({ tom: 'info', titulo: '1 prato sem informação', fontes: [] });
    expect(tela.faixa.texto).toMatch(/^Não sei o estado desta loja, e a regra do cardápio muda com ele\./);
    expect(tela.nosAplicativos).toBeNull();
    // A empresa sem loja nenhuma também responde.
    const vazia = await c.empresa([]);
    expect((await vazia.conferencia(null)).faixa).toMatchObject({ tom: 'ok', titulo: 'Nenhum prato em aberto' });
  });

  describe('o álcool chega pela ficha, e o que ninguém marcou nunca vira "não"', () => {
    async function comBebidas() {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      const limpo = await e.insumo('Carne', { alergenos: conferido(), alcool: 'nao' });
      const semMarca = await e.insumo('Tempero da casa', { alergenos: conferido() });
      const bourbon = await e.insumo('Bourbon', { alergenos: conferido(), alcool: 'sim' });
      const cerveja = await e.insumo('Cerveja lata', { alergenos: conferido(['Cevada']) });
      const lenco = await e.insumo('Lenço umedecido', { alcool: 'sim' });
      return { ...e, limpo, semMarca, bourbon, cerveja, lenco };
    }

    it('o insumo sem marca dentro de uma ficha com álcool: contém, e o que falta aparece', async () => {
      const e = await comBebidas();
      await e.prato('Costelinha', { ficha: await e.ficha('Costelinha', [e.limpo, e.semMarca, e.bourbon]) });
      await e.prato('Bife', { ficha: await e.ficha('Bife', [e.limpo, e.semMarca]) });
      await e.prato('Bife puro', { ficha: await e.ficha('Bife puro', [e.limpo]) });
      const t = await e.conferencia();
      expect(t.de('Costelinha').alcool).toMatchObject({ resposta: 'sim', de: ['Bourbon'], falta: ['Tempero da casa'] });
      expect(t.de('Bife').alcool).toMatchObject({ resposta: 'nao_informado', de: [], falta: ['Tempero da casa'] });
      expect(t.de('Bife puro').alcool).toMatchObject({ resposta: 'nao', de: [], falta: [] });
      // Nenhum texto do cliente fala do álcool que ninguém respondeu, nem do "não".
      expect([t.de('Bife').texto, t.de('Bife puro').texto].join(' ')).not.toMatch(/álcool/i);
    });

    it('a sub-receita com bourbon, e o molho feito na loja que só respondeu pelos alérgenos', async () => {
      const e = await comBebidas();
      const receita = await e.ficha('Molho da casa', [e.limpo, e.bourbon]);
      await e.prato('Com sub-receita', { ficha: await e.ficha('Com sub-receita', [e.limpo, { sub: receita }]) });
      // O molho feito na loja: os alérgenos marcados nele encerram a conta deles; a do álcool continua descendo.
      const molho = await e.insumo('Molho pronto da casa', { alergenos: conferido(['Soja']) });
      await e.feitoNaLoja(molho, receita);
      await e.prato('Com o molho', { ficha: await e.ficha('Com o molho', [e.limpo, molho]) });
      await e.prato('Só o molho', { item: molho }); // vendido sozinho: a mesma conta
      const t = await e.conferencia();
      expect(t.de('Com sub-receita').alcool).toMatchObject({ resposta: 'sim', de: ['Bourbon'] });
      expect(t.de('Com o molho')).toMatchObject({ aviso: 'ok', contem: ['Soja'], alcool: { resposta: 'sim', de: ['Bourbon'] } });
      expect(t.de('Com o molho').folhas.map((f: any) => f.nome).sort()).toEqual(['Carne', 'Molho pronto da casa']);
      expect(t.de('Só o molho')).toMatchObject({ aviso: 'ok', contem: ['Soja'], alcool: { resposta: 'sim', de: ['Bourbon'], respondePorSi: false } });
      expect(t.de('Só o molho').folhas.map((f: any) => f.nome)).toEqual(['Molho pronto da casa']);
    });

    it('o "não" do molho feito na loja vale até a receita dele o desmentir', async () => {
      const e = await comBebidas();
      const rum = await e.insumo('Rum envelhecido', { alergenos: conferido() });
      /** O molho feito na loja, marcado "não", com esta receita; e o prato que o leva. */
      const comReceita = async (nome: string, linhas: Parameters<typeof e.ficha>[1]) => {
        const molho = await e.insumo(`Molho ${nome}`, { alergenos: conferido(['Soja']), alcool: 'nao' });
        await e.feitoNaLoja(molho, await e.ficha(`Molho ${nome}`, linhas));
        await e.prato(`Prato ${nome}`, { ficha: await e.ficha(`Prato ${nome}`, [e.limpo, molho]) });
        await e.prato(`Pote ${nome}`, { item: molho });
      };
      await comReceita('simples', [e.limpo, e.semMarca]);
      await comReceita('com bourbon', [e.limpo, e.bourbon]);
      await comReceita('com bourbon por dentro', [e.limpo, { sub: await e.ficha('Base do molho', [e.bourbon]) }]);
      await comReceita('com rum', [e.limpo, rum]);
      let t = await e.conferencia();
      const alcool = (nome: string) => t.de(`Prato ${nome}`).alcool;
      // Uma pessoa respondeu pelo molho: o tempero sem marca, dentro dele, não reabre a pergunta.
      expect(alcool('simples')).toMatchObject({ resposta: 'nao', de: [], falta: [] });
      // No prato que o leva ou vendido sozinho, a resposta é a mesma.
      const nosPotes = () => ['simples', 'com bourbon', 'com bourbon por dentro', 'com rum'].map((n) => [t.de(`Pote ${n}`).alcool.resposta, alcool(n).resposta]);
      expect(nosPotes()).toEqual([['nao', 'nao'], ['sim', 'sim'], ['sim', 'sim'], ['nao_informado', 'nao_informado']]);
      // O ingrediente marcado "contém" vence, também o que está numa sub-receita do molho.
      expect(alcool('com bourbon')).toMatchObject({ resposta: 'sim', de: ['Bourbon'], falta: [] });
      expect(alcool('com bourbon por dentro')).toMatchObject({ resposta: 'sim', de: ['Bourbon'], falta: [] });
      expect(t.de('Prato com bourbon').texto).toBe('CONTÉM: SOJA. Contém álcool.');
      // O nome de bebida que ninguém respondeu volta a ser pergunta, e o prato para de dizer "não".
      expect(alcool('com rum')).toMatchObject({ resposta: 'nao_informado', de: [], falta: ['Rum envelhecido'], parece: ['Rum envelhecido'] });
      expect(t.de('Prato com rum')).toMatchObject({ aviso: 'conferir', falta: 'Rum envelhecido parece ter álcool: confirme' });
      await e.mudarInsumo(rum, { alcool: 'nao' });
      t = await e.conferencia();
      expect(alcool('com rum')).toMatchObject({ resposta: 'nao', falta: [], parece: [] });
      expect(nosPotes()[3]).toEqual(['nao', 'nao']);
    });

    it('a revenda se marca no insumo, a embalagem fica fora, e o combo junta o que leva', async () => {
      const e = await comBebidas();
      const cerveja = await e.prato('Cerveja lata', { item: e.cerveja });
      const suco = await e.prato('Suco', { alcool: 'nao', ajuste: conferido() });
      const bife = await e.prato('Bife', { ficha: await e.ficha('Bife', [e.limpo, { embalagem: e.lenco }]) });
      await e.prato('Combo do bife', { leva: [bife, suco] });
      const comCerveja = await e.prato('Combo da cerveja', { leva: [bife, cerveja] });
      await e.prato('Combo do combo', { leva: [comCerveja] });
      let t = await e.conferencia();
      expect(t.de('Bife').alcool).toMatchObject({ resposta: 'nao', de: [] }); // o lenço com álcool vai no saco, e não no prato
      expect(t.de('Combo do bife').alcool.resposta).toBe('nao');
      expect(t.de('Cerveja lata').alcool).toMatchObject({ resposta: 'nao_informado', parece: ['Cerveja lata'], falta: ['Cerveja lata'] });
      expect(t.de('Combo da cerveja').alcool).toMatchObject({ resposta: 'nao_informado', falta: ['Cerveja lata'] });
      // A cara de álcool pede uma resposta, e só isso: a marca continua "não informado", e o cliente não lê nada sobre ela.
      expect(t.de('Cerveja lata')).toMatchObject({ aviso: 'conferir', falta: 'Cerveja lata parece ter álcool: confirme', aConferir: null });
      expect(t.de('Cerveja lata').texto).toBe('CONTÉM: CEVADA. Contém glúten.');

      await e.mudarInsumo(e.cerveja, { alcool: 'sim' });
      t = await e.conferencia();
      expect(t.de('Cerveja lata')).toMatchObject({ aviso: 'ok', falta: null, alcool: { resposta: 'sim', parece: [] } });
      expect(t.de('Combo da cerveja').alcool).toMatchObject({ resposta: 'sim', de: ['Cerveja lata'] });
      expect(t.de('Combo do combo').alcool).toMatchObject({ resposta: 'nao_informado', falta: ['Combo da cerveja'] });
    });

    it('o prato sem ficha responde por si; o que tem ficha só soma', async () => {
      const e = await comBebidas();
      const caipirinha = await e.prato('Caipirinha');
      const bife = await e.prato('Bife', { ficha: await e.ficha('Bife', [e.semMarca]) });
      let t = await e.conferencia();
      expect(t.de('Caipirinha')).toMatchObject({ aviso: 'sem', alcool: { resposta: 'nao_informado', parece: ['Caipirinha'], respondePorSi: true } });

      await e.mudarPrato(caipirinha, { alcool: 'sim' });
      await e.mudarPrato(bife, { alcool: 'sim', cru: true });
      t = await e.conferencia();
      expect(t.de('Caipirinha').alcool).toMatchObject({ resposta: 'sim', proprio: 'sim', parece: [] });
      expect(t.de('Bife')).toMatchObject({ alcool: { resposta: 'sim', de: [], falta: ['Tempero da casa'] }, cru: { resposta: 'sim' } });

      // O "não" no prato com ficha é recusado antes de gravar; no sem ficha, vale. Apagar volta para "ninguém disse".
      expect(await recusa(e.mudarPrato(bife, { alcool: 'nao', cru: false }))).toMatchObject({ status: 400, code: 'ALCOOL_PELOS_INSUMOS' });
      expect((await e.conferencia()).de('Bife').cru.resposta).toBe('sim');
      await e.mudarPrato(caipirinha, { alcool: 'nao' });
      expect((await e.conferencia()).de('Caipirinha').alcool.resposta).toBe('nao');
      await e.mudarPrato(caipirinha, { alcool: null });
      expect((await e.conferencia()).de('Caipirinha').alcool.resposta).toBe('nao_informado');
      // Na mesma edição que tira a ficha, o prato passa a responder por si.
      await e.mudarPrato(bife, { alcool: 'nao', fichaId: null });
      expect((await e.conferencia()).de('Bife').alcool.resposta).toBe('nao');
    });

    it('a trilha diz quem mudou o quê, e só quando mudou', async () => {
      const e = await comBebidas();
      const p = await e.prato('Caipirinha');
      c.trilha.length = 0;
      await e.mudarPrato(p, { alcool: 'sim', cru: true });
      await e.mudarPrato(p, { alcool: 'sim', cru: true });
      await e.mudarPrato(p, { nome: 'Caipirinha de limão' });
      const avisos = c.trilha.filter((x) => x.acao === 'mudou_avisos_do_prato');
      expect(avisos).toHaveLength(1);
      expect(avisos[0]).toMatchObject({ atorId: e.marina.colaboradorId, entidadeId: p, detalhe: { nome: 'Caipirinha', alcool: { de: null, para: 'sim' }, cru: { de: null, para: true } } });
    });
  });

  describe('o rótulo que troca pede outra conferência', () => {
    it('a marca nova derruba o "não", guarda o "contém" e volta com "conferi com o rótulo novo"', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      c.agora('2027-01-05 09:00');
      const pao = await e.insumo('Pão', { alergenos: conferido(['Trigo'], { lactose: 'nao' }), alcool: 'nao', marcas: ['Casa do Pão'] });
      await e.prato('Lanche', { ficha: await e.ficha('Lanche', [pao]) });
      expect((await e.conferencia()).de('Lanche')).toMatchObject({ aviso: 'ok', lactose: 'nao', alcool: { resposta: 'nao' }, conferidoPor: 'Marina Lopes' });

      // Salvar o preço do insumo (a tela manda a marcação inteira de novo) não muda nada.
      c.agora('2027-01-08 09:00');
      await e.mudarInsumo(pao, { alergenos: conferido(['Trigo'], { lactose: 'nao' }), alcool: 'nao', marcas: ['casa do pao'], estoqueMinimo: 3 });
      expect((await e.conferencia()).de('Lanche').aviso).toBe('ok');

      c.trilha.length = 0;
      await e.mudarInsumo(pao, { alergenos: conferido(['Trigo'], { lactose: 'nao' }), alcool: 'nao', marcas: ['Pão da Vila'] });
      let l = (await e.conferencia()).de('Lanche');
      expect(l).toMatchObject({ aviso: 'conferir', contem: ['Trigo'], lactose: null, falta: 'Pão trocou de marca em 08/01', alcool: { resposta: 'nao_informado', falta: ['Pão'] } });
      expect(l.naoInformados).toEqual(ALERGENOS.filter((a) => a !== 'Trigo'));
      expect(l.folhas[0]).toMatchObject({ troca: { oQue: 'marca', dia: '2027-01-08' }, conferidoPor: 'Marina Lopes', conferidoEm: '2027-01-05' });
      expect(c.trilha[0]).toMatchObject({ acao: 'item_editado', detalhe: { nome: 'Pão', avisos: { rotulo: 'trocou_de_marca' } } });

      // Salvar de novo a mesma marcação não confere nada: é preciso dizer que conferiu com o rótulo novo.
      c.agora('2027-01-11 09:00');
      await e.mudarInsumo(pao, { alergenos: conferido(['Trigo'], { lactose: 'nao' }), alcool: 'nao' });
      expect((await e.conferencia()).de('Lanche').aviso).toBe('conferir');
      const rafael = await e.pessoa('Rafael Souza', 'gerente', e.lojas[0]);
      await e.mudarInsumo(pao, { rotuloConferido: true }, rafael);
      l = (await e.conferencia()).de('Lanche');
      expect(l).toMatchObject({ aviso: 'ok', lactose: 'nao', alcool: { resposta: 'nao' }, conferidoPor: 'Rafael Souza', falta: null });
      expect(l.folhas[0]).toMatchObject({ troca: null, conferidoEm: '2027-01-11' });
    });

    it('o fornecedor novo também; a marca que saiu, não; e tirar a que entrou por engano desfaz', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      const [a, b] = [await e.fornecedor('Distribuidora A'), await e.fornecedor('Distribuidora B')];
      const queijo = await e.insumo('Queijo', { alergenos: conferido(['Leite']), marcas: ['Serra Clara', 'Campo Belo'], fornecedorIds: [a] });
      await e.prato('Misto', { ficha: await e.ficha('Misto', [queijo]) });
      const aviso = async () => (await e.conferencia()).de('Misto');
      await e.mudarInsumo(queijo, { marcas: ['Serra Clara'] });
      expect((await aviso()).aviso).toBe('ok');
      await e.mudarInsumo(queijo, { fornecedorIds: [a, b] });
      expect(await aviso()).toMatchObject({ aviso: 'conferir', falta: 'Queijo trocou de fornecedor em 19/01' });
      await e.mudarInsumo(queijo, { fornecedorIds: [a] });
      expect((await aviso()).aviso).toBe('ok');
      // A lista do Estoque diz o mesmo, sem entregar o retrato cru.
      await e.mudarInsumo(queijo, { fornecedorIds: [b] });
      const linha: any = (await c.estoque.listItens(e.t)).find((i: any) => i.id === queijo);
      expect(linha).toMatchObject({ alcool: null, pareceAlcool: false, trocaDoRotulo: { oQue: 'fornecedor' }, rotuloConferido: { porNome: 'Marina Lopes' } });
      expect(linha).not.toHaveProperty('rotulo');
    });

    it('"conferi com o rótulo novo" no insumo que só diz "contém álcool" não tem o que recusar', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      const vinho = await e.insumo('Vinho tinto', { alcool: 'sim', marcas: ['Adega Um'] });
      await e.mudarInsumo(vinho, { marcas: ['Adega Dois'], rotuloConferido: true });
      expect(await c.q('select alergenos, alcool, rotulo, marcas from item_estoque where id = $1', [vinho])).toEqual([
        { alergenos: null, alcool: 'sim', rotulo: null, marcas: ['Adega Dois'] },
      ]);
    });

    it('"conferi" sem resposta nenhuma é recusado, e quem não marca nada não ganha retrato', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      const sal = await e.insumo('Sal', { marcas: ['Um'] });
      expect(await recusa(e.mudarInsumo(sal, { rotuloConferido: true }))).toMatchObject({ status: 400 });
      await e.mudarInsumo(sal, { marcas: ['Outro'] });
      expect(await c.q('select alergenos, alcool, rotulo from item_estoque where id = $1', [sal])).toEqual([{ alergenos: null, alcool: null, rotulo: null }]);
    });
  });

  describe('"Conferi o rótulo", da tela dos avisos', () => {
    it('grava só os avisos, também no insumo da rede com uma loja escolhida, e diz quem conferiu', async () => {
      const e = await c.empresa([
        { nome: 'Loja Centro', uf: 'RJ' },
        { nome: 'Loja Norte', uf: 'SP' },
      ]);
      const [centro, norte] = e.lojas;
      const pao = await e.insumo('Pão', { alergenos: conferido(['Trigo']), marcas: ['Casa do Pão'], categoria: 'Padaria' });
      await e.prato('Lanche', { ficha: await e.ficha('Lanche', [pao]) });
      await e.mudarInsumo(pao, { marcas: ['Pão da Vila'] });
      expect((await e.conferencia(norte)).de('Lanche').aviso).toBe('conferir');

      // Com a loja escolhida, o cadastro da rede não se edita por ela; o rótulo, sim: a embalagem está na mão dela.
      const sol = await e.pessoa('Sol Ferreira', 'gerente', norte);
      expect(await recusa(c.estoque.updateItem(e.t, pao, { nome: 'Outro nome' } as any, norte, sol as any))).toMatchObject({ status: 404 });
      const antes = (await c.q('select * from item_estoque where id = $1', [pao]))[0];
      expect(antes.unidade_id).toBeNull();
      c.trilha.length = 0;
      expect(await c.estoque.conferirRotulo(e.t, pao, { alergenos: conferido(['Trigo', 'Leite']), alcool: 'nao' }, norte, sol)).toEqual({ id: pao, nome: 'Pão' });

      const l = (await e.conferencia(norte)).de('Lanche');
      expect(l).toMatchObject({ aviso: 'ok', contem: ['Trigo', 'Leite'], conferidoPor: 'Sol Ferreira', alcool: { resposta: 'nao' } });
      expect(l.folhas[0].troca).toBeNull();
      const depois = (await c.q('select * from item_estoque where id = $1', [pao]))[0];
      const mudou = Object.keys(antes).filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(depois[k]));
      expect(mudou.sort()).toEqual(['alcool', 'alergenos', 'rotulo', 'updated_at']);
      expect(c.trilha).toEqual([
        expect.objectContaining({ acao: 'rotulo_conferido', atorId: sol.colaboradorId, entidadeId: pao, detalhe: { nome: 'Pão', avisos: { alcool: { de: null, para: 'nao' }, rotulo: 'conferido' } } }),
      ]);

      // A resposta que não veio fica como estava, e o "não" do álcool sozinho também é uma conferência.
      await c.estoque.conferirRotulo(e.t, pao, { alergenos: conferido(['Trigo']) }, norte, sol);
      expect((await e.conferencia(centro)).de('Lanche')).toMatchObject({ aviso: 'ok', contem: ['Trigo'], alcool: { resposta: 'nao' } });
    });

    it('só o "sim" do álcool já é uma resposta: a garrafa não traz lista de alérgenos', async () => {
      const e = await c.empresa([
        { nome: 'Loja Centro', uf: 'RJ' },
        { nome: 'Loja Norte', uf: 'SP' },
      ]);
      const norte = e.lojas[1];
      const sol = await e.pessoa('Sol Ferreira', 'gerente', norte);
      const bourbon = await e.insumo('Bourbon');
      await e.prato('Costelinha ao bourbon', { ficha: await e.ficha('Costelinha', [bourbon]) });
      expect((await e.conferencia(norte)).de('Costelinha ao bourbon').alcool).toMatchObject({ resposta: 'nao_informado', parece: ['Bourbon'] });
      // O insumo é da rede, e a loja está escolhida: o cadastro dele não abre por ela, e a resposta entra por aqui.
      c.trilha.length = 0;
      expect(await c.estoque.conferirRotulo(e.t, bourbon, { alcool: 'sim' }, norte, sol)).toEqual({ id: bourbon, nome: 'Bourbon' });
      expect(await c.q('select alergenos, alcool, rotulo from item_estoque where id = $1', [bourbon])).toEqual([{ alergenos: null, alcool: 'sim', rotulo: null }]);
      expect(c.trilha).toEqual([
        expect.objectContaining({ acao: 'rotulo_conferido', atorId: sol.colaboradorId, detalhe: { nome: 'Bourbon', avisos: { alcool: { de: null, para: 'sim' } } } }),
      ]);
      expect((await e.conferencia(norte)).de('Costelinha ao bourbon')).toMatchObject({
        texto: 'Alérgenos: não informado. Contém álcool.',
        alcool: { resposta: 'sim', de: ['Bourbon'], parece: [] },
      });
    });

    it('no cadastro aberto de dentro de uma loja, o que o rótulo diz vai junto com o mínimo dela', async () => {
      const e = await c.empresa([
        { nome: 'Loja Centro', uf: 'RJ' },
        { nome: 'Loja Norte', uf: 'SP' },
      ]);
      const [centro, norte] = e.lojas;
      const sol = await e.pessoa('Sol Ferreira', 'supervisao', norte);
      const [um, dois] = [await e.fornecedor('Distribuidora Um'), await e.fornecedor('Distribuidora Dois')];
      const molho = await e.insumo('Molho inglês', { alergenos: conferido(['Trigo']), alcool: 'nao', marcas: ['Marca A'], fornecedorIds: [um] });
      await e.prato('Lanche', { ficha: await e.ficha('Lanche', [molho]) });
      /** O "Salvar alterações" da gaveta: o cadastro inteiro, com o mínimo desta loja. */
      const salvar = (corpo: Record<string, unknown>) =>
        c.estoque.updateItem(e.t, molho, { nome: 'Outro nome', marcas: ['Marca A'], fornecedorIds: [um], ...corpo } as any, norte, sol as any);
      const doBanco = async () => (await c.q('select nome, marcas, fornecedor_id, alergenos, alcool, rotulo, updated_at from item_estoque where id = $1', [molho]))[0];
      const minimo = async () => Number((await c.q('select estoque_minimo from item_estoque_unidade where item_id = $1 and unidade_id = $2', [molho, norte]))[0]?.estoque_minimo);

      // Sem resposta do rótulo, é como sempre foi: do cadastro de todas as lojas, a loja só grava o mínimo dela.
      const antes = await doBanco();
      await salvar({ estoqueMinimo: 4 });
      await salvar({ estoqueMinimo: 5, marcas: ['Marca A', 'Marca B'] });
      expect([await doBanco(), await minimo()]).toEqual([antes, 5]);

      c.trilha.length = 0;
      await salvar({ estoqueMinimo: 6, alergenos: conferido(['Trigo', 'Soja']), alcool: 'sim' });
      const depois = await doBanco();
      expect(Object.keys(antes).filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(depois[k])).sort()).toEqual(['alcool', 'alergenos', 'rotulo', 'updated_at']);
      expect(depois.rotulo).toMatchObject({ marcas: ['Marca A'], fornecedores: [um], porNome: 'Sol Ferreira', mudou: null });
      expect(await minimo()).toBe(6);
      expect(c.trilha).toEqual([
        expect.objectContaining({
          acao: 'item_minimo_loja',
          atorId: sol.colaboradorId,
          detalhe: { unidadeId: norte, estoqueMinimo: 6, nome: 'Molho inglês', avisos: { alcool: { de: 'nao', para: 'sim' }, rotulo: 'conferido' } },
        }),
      ]);
      expect((await e.conferencia(centro)).de('Lanche')).toMatchObject({ aviso: 'ok', contem: ['Trigo', 'Soja'], alcool: { resposta: 'sim' } });

      // A marca e o fornecedor não mudam por aqui: a resposta que vem com um deles novo é de uma embalagem que o cadastro não tem, e nada é
      // gravado, nem o mínimo.
      for (const novo of [{ marcas: ['Marca A', 'Marca B'] }, { fornecedorIds: [um, dois] }])
        for (const resposta of [{ alergenos: conferido() }, { alcool: 'nao' }, { rotuloConferido: true }])
          expect(await recusa(salvar({ estoqueMinimo: 7, ...novo, ...resposta }))).toMatchObject({ status: 409, code: 'CADASTRO_DE_TODAS_AS_LOJAS' });
      expect([await doBanco(), await minimo()]).toEqual([depois, 6]);

      // A troca feita por quem vê todas as lojas, conferida por quem está com a embalagem na mão.
      await e.mudarInsumo(molho, { marcas: ['Marca A', 'Marca B'] });
      expect((await e.conferencia(norte)).de('Lanche').aviso).toBe('conferir');
      await salvar({ estoqueMinimo: 7, marcas: ['Marca A', 'Marca B'], alergenos: conferido(['Trigo', 'Soja']), alcool: 'sim', rotuloConferido: true });
      expect((await e.conferencia(norte)).de('Lanche')).toMatchObject({ aviso: 'ok', conferidoPor: 'Sol Ferreira' });
      expect((await doBanco()).rotulo).toMatchObject({ marcas: ['Marca A', 'Marca B'], mudou: null });
    });

    it('a marca que entrou no cadastro enquanto a pessoa respondia continua pedindo conferência', async () => {
      const e = await c.empresa([
        { nome: 'Loja Centro', uf: 'RJ' },
        { nome: 'Loja Norte', uf: 'SP' },
      ]);
      const norte = e.lojas[1];
      const sol = await e.pessoa('Sol Ferreira', 'gerente', norte);
      const resposta = { alergenos: conferido(['Trigo']), alcool: 'nao' };
      const conferir = (id: string, corpo: Record<string, unknown>) => c.estoque.conferirRotulo(e.t, id, lerPelaPorta(ConferirRotuloDto, corpo), norte, sol);
      const comoFicou = async (nome: string, id: string) => {
        const l = (await e.conferencia(norte)).de(`Lanche ${nome}`);
        const [g] = await c.q('select marcas, alcool, rotulo from item_estoque where id = $1', [id]);
        return [l.aviso, l.falta, l.alcool.resposta, g.alcool, g.marcas, g.rotulo.marcas, g.rotulo.porNome];
      };
      /** A tela abre com a Marca A, a Marca B entra pelo cadastro, e só então a pessoa guarda. */
      const abrirEGuardar = async (nome: string, guardar: (id: string, marcas: string[]) => Promise<unknown>) => {
        const molho = await e.insumo(nome, { marcas: ['Marca A'] });
        await e.prato(`Lanche ${nome}`, { ficha: await e.ficha(`Lanche ${nome}`, [molho]) });
        const daTela = () => e.conferencia(norte).then((l) => l.de(`Lanche ${nome}`));
        const vistas = (await daTela()).folhas[0].marcas;
        await e.mudarInsumo(molho, { marcas: ['Marca A', 'Marca B'] });
        await guardar(molho, vistas);
        expect(await comoFicou(nome, molho)).toEqual(['conferir', `${nome} trocou de marca`, 'nao_informado', 'nao', ['Marca A', 'Marca B'], ['Marca A'], 'Sol Ferreira']);
        // Aberta de novo, com as duas marcas à vista, a mesma resposta vale para as duas.
        const agora = await daTela();
        expect([agora.folhas[0].marcas, agora.alcool.insumos[0].marcas]).toEqual([['Marca A', 'Marca B'], ['Marca A', 'Marca B']]);
        await guardar(molho, agora.folhas[0].marcas);
        expect(await comoFicou(nome, molho)).toEqual(['ok', null, 'nao', 'nao', ['Marca A', 'Marca B'], ['Marca A', 'Marca B'], 'Sol Ferreira']);
      };
      await abrirEGuardar('Molho dos avisos', (id, marcas) => conferir(id, { ...resposta, marcas }));
      await abrirEGuardar('Molho do cadastro', (id, marcas) =>
        c.estoque.updateItem(e.t, id, { nome: 'Molho do cadastro', estoqueMinimo: 1, marcas, ...resposta, rotuloConferido: true } as any, norte, sol as any),
      );
      // Só o "não" do álcool também é uma conferência, e vale do mesmo jeito.
      const extrato = await e.insumo('Extrato', { marcas: ['Marca A', 'Marca B'] });
      await e.prato('Lanche Extrato', { ficha: await e.ficha('Lanche Extrato', [extrato]) });
      await conferir(extrato, { alcool: 'nao', marcas: ['MARCA A', 'Marca que saiu'] });
      expect((await comoFicou('Extrato', extrato)).slice(2)).toEqual(['nao_informado', 'nao', ['Marca A', 'Marca B'], ['Marca A'], 'Sol Ferreira']);
    });

    it('responder só do álcool não confere os alérgenos: a troca de marca continua esperando', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      const molho = await e.insumo('Molho inglês', { alergenos: conferido(['Trigo']), marcas: ['Marca A'] });
      await e.prato('Lanche', { ficha: await e.ficha('Lanche', [molho]) });
      await e.mudarInsumo(molho, { marcas: ['Marca B'] });
      const doBanco = async () => (await c.q('select alergenos, rotulo from item_estoque where id = $1', [molho]))[0];
      const antes = await doBanco();
      expect(antes.rotulo).toMatchObject({ marcas: ['Marca A'], porNome: 'Marina Lopes', mudou: { oQue: 'marca' } });
      const rafael = await e.pessoa('Rafael Souza', 'gerente', null);
      for (const alcool of ['sim', 'nao'] as const) {
        await c.estoque.conferirRotulo(e.t, molho, { alcool }, null, rafael);
        expect([alcool, await doBanco()]).toEqual([alcool, antes]);
        expect((await e.conferencia()).de('Lanche')).toMatchObject({ aviso: 'conferir', conferidoPor: 'Marina Lopes', falta: 'Molho inglês trocou de marca em 19/01' });
      }
      // O "não" foi dito com o rótulo novo ainda por conferir: para o cliente, continua "não informado".
      expect((await e.conferencia()).de('Lanche').alcool.resposta).toBe('nao_informado');
      await c.estoque.conferirRotulo(e.t, molho, { alergenos: conferido(['Trigo']), alcool: 'nao' }, null, rafael);
      expect((await e.conferencia()).de('Lanche')).toMatchObject({ aviso: 'ok', conferidoPor: 'Rafael Souza', alcool: { resposta: 'nao' } });
    });

    it('conferir só os alérgenos do rótulo novo não faz valer o "não contém álcool" do antigo', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      const conferir = async (alcool: 'sim' | 'nao', troca: 'carimbada' | 'sem carimbo') => {
        const nome = `${alcool}, ${troca}`;
        const molho = await e.insumo(`Molho ${nome}`, { alergenos: conferido(['Trigo']), alcool, marcas: ['Marca A'] });
        await e.prato(`Lanche ${nome}`, { ficha: await e.ficha(`Lanche ${nome}`, [molho]) });
        const resposta = async () => (await e.conferencia()).de(`Lanche ${nome}`).alcool.resposta;
        const antes = await resposta();
        // A troca que o cadastro carimba, e a que chegou por um caminho que não a carimba (a loja na versão anterior).
        if (troca === 'carimbada') await e.mudarInsumo(molho, { marcas: ['Marca B'] });
        else await c.q(`update item_estoque set marcas = '["Marca B"]'::jsonb where id = $1`, [molho]);
        c.trilha.length = 0;
        await c.estoque.conferirRotulo(e.t, molho, { alergenos: conferido(['Trigo']) }, null, e.marina);
        const [gravado] = await c.q('select alcool, rotulo from item_estoque where id = $1', [molho]);
        return [antes, gravado.alcool, gravado.rotulo.marcas, gravado.rotulo.mudou, await resposta(), (c.trilha[0] as any).detalhe.avisos];
      };
      const semOAlcool = { rotulo: 'conferido', alcool: { de: 'nao', para: null } };
      expect(await conferir('nao', 'carimbada')).toEqual(['nao', null, ['Marca B'], null, 'nao_informado', semOAlcool]);
      expect(await conferir('nao', 'sem carimbo')).toEqual(['nao', null, ['Marca B'], null, 'nao_informado', semOAlcool]);
      // O "contém" nunca sai sozinho.
      expect(await conferir('sim', 'carimbada')).toEqual(['sim', 'sim', ['Marca B'], null, 'sim', { rotulo: 'conferido' }]);
    });

    it('marcar os alérgenos de novo pelo cadastro segue a mesma regra, também com a marca que entra no mesmo salvar', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      let vez = 0;
      const salvar = async (antes: { marcas: string[] } | null, corpo: Record<string, unknown>) => {
        const molho = await e.insumo(`Molho ${(vez += 1)}`, { alergenos: conferido(['Trigo']), alcool: 'nao', marcas: ['Marca A'] });
        if (antes) await e.mudarInsumo(molho, antes);
        await e.mudarInsumo(molho, { alergenos: conferido(['Trigo', 'Leite']), ...corpo });
        const [g] = await c.q('select alcool, rotulo from item_estoque where id = $1', [molho]);
        return [g.alcool, g.rotulo.marcas, g.rotulo.mudou];
      };
      expect(await salvar({ marcas: ['Marca B'] }, {})).toEqual([null, ['Marca B'], null]);
      expect(await salvar(null, { marcas: ['Marca B'] })).toEqual([null, ['Marca B'], null]);
      // Quem respondeu do álcool no mesmo salvar respondeu do rótulo que está na mão.
      expect(await salvar({ marcas: ['Marca B'] }, { alcool: 'nao' })).toEqual(['nao', ['Marca B'], null]);
      expect(await salvar(null, { marcas: ['Marca B'], alcool: 'nao' })).toEqual(['nao', ['Marca B'], null]);
      // Sem rótulo novo, a resposta do álcool continua sendo a que era.
      expect(await salvar(null, {})).toEqual(['nao', ['Marca A'], null]);
      expect(await salvar(null, { marcas: [] })).toEqual(['nao', [], null]);
    });

    it('o "não" que é a única resposta se confere de novo pela mesma pergunta', async () => {
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      const extrato = await e.insumo('Extrato de baunilha', { alcool: 'nao', marcas: ['Marca A'] });
      await e.prato('Pudim', { ficha: await e.ficha('Pudim', [extrato]) });
      const alcool = async () => (await e.conferencia()).de('Pudim').alcool.resposta;
      expect(await alcool()).toBe('nao');
      await e.mudarInsumo(extrato, { marcas: ['Marca B'] });
      expect(await alcool()).toBe('nao_informado');
      await c.estoque.conferirRotulo(e.t, extrato, { alcool: 'nao' }, null, e.marina);
      expect(await alcool()).toBe('nao');
      expect((await c.q('select rotulo from item_estoque where id = $1', [extrato]))[0].rotulo).toMatchObject({ marcas: ['Marca B'], mudou: null });
    });

    it('sem resposta é recusado, e o insumo de outra loja ou de outra empresa não existe', async () => {
      const e = await c.empresa([
        { nome: 'Loja Centro', uf: 'RJ' },
        { nome: 'Loja Norte', uf: 'SP' },
      ]);
      const [centro, norte] = e.lojas;
      const outra = await c.empresa([{ nome: 'Outra loja', uf: 'SP' }]);
      const doCentro = ((await c.estoque.createItem(e.t, { nome: 'Molho da casa', unidadeMedida: 'litro' } as any, centro, e.marina as any)) as any).id;
      const conferir = (t: string, loja: string | null, dto: any, quem: any) => recusa(c.estoque.conferirRotulo(t, doCentro, dto, loja, quem));
      const tudo = { alergenos: conferido(['Soja']), alcool: 'nao' };
      expect(await conferir(e.t, norte, tudo, e.marina)).toMatchObject({ status: 404 });
      expect(await conferir(outra.t, null, tudo, outra.marina)).toMatchObject({ status: 404 });
      const semResposta = [{}, { alcool: null }, { alergenos: null, alcool: null }, { alergenos: { ...conferido(['Soja']), conferido: false } }];
      const doBanco = async () => (await c.q('select alergenos, alcool, rotulo, updated_at from item_estoque where id = $1', [doCentro]))[0];
      for (const vazio of semResposta) expect([vazio, (await conferir(e.t, centro, vazio, e.marina)).status]).toEqual([vazio, 400]);
      expect(await doBanco()).toMatchObject({ alergenos: null, alcool: null, rotulo: null });
      await c.estoque.conferirRotulo(e.t, doCentro, tudo as any, centro, e.marina);
      const respondido = await doBanco();
      expect(respondido).toMatchObject({ alcool: 'nao', rotulo: { porNome: 'Marina Lopes' } });
      // Com a resposta de outra pessoa já gravada, o pedido vazio também não confere nada: nem renova a data, nem troca quem conferiu.
      const rafael = await e.pessoa('Rafael Souza', 'gerente', centro);
      c.trilha.length = 0;
      for (const vazio of semResposta) expect([vazio, (await conferir(e.t, centro, vazio, rafael)).status]).toEqual([vazio, 400]);
      expect([await doBanco(), c.trilha]).toEqual([respondido, []]);
    });
  });

  describe('cada empresa vê e muda só o que é dela', () => {
    it('o prato, o insumo e a gaveta de outra empresa não existem para esta', async () => {
      const r = await c.redeDoPrototipo();
      const outra = await c.empresa([{ nome: 'Outra loja', uf: 'SP' }]);
      expect((await outra.conferencia(null)).produtos).toEqual([]);
      expect(((await c.produtos.alergenosDoCardapio(outra.t, null, r.pratos.costela)) as any).produtos).toEqual([]);
      expect((await lerAlergenosDoCardapio(c.db, outra.t, { produtoIds: [r.pratos.costela], sempre: true })).size).toBe(0);
      expect(await recusa(outra.mudarPrato(r.pratos.costela, { alcool: null }))).toMatchObject({ status: 404 });
      expect(await recusa(outra.mudarInsumo(r.insumos.bourbon, { alcool: 'nao' }))).toMatchObject({ status: 404 });
      expect((await r.conferencia()).de('Costelinha ao bourbon').alcool.resposta).toBe('sim');
    });

    it('a loja do seletor que é de outra empresa não empresta o estado dela', async () => {
      const outra = await c.empresa([{ nome: 'Outra loja', uf: 'SP' }]);
      const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
      await e.prato('Suco');
      expect((await e.conferencia(outra.lojas[0])).faixa.texto).toMatch(/^Não sei o estado/);
    });
  });

  describe('a nuvem e o servidor da loja ficam com as mesmas marcas', () => {
    async function comServidor() {
      const r = await c.redeDoPrototipo();
      const servidor = randomUUID();
      await c.q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor', $3)`, [servidor, r.t, `tok-${servidor}`]);
      const sync = new SyncService(c.db);
      const viaja = (x: unknown) => JSON.parse(JSON.stringify(x));
      const linha = async (tabela: string, qual: string) => viaja((await c.q(`select * from ${tabela} where id = $1`, [qual]))[0]);
      return {
        ...r,
        linha,
        descer: async (tabela: string, qual: string) => viaja(await sync.pull(r.t, '1970-01-01T00:00:00Z', {}, r.centro, null)).tabelas[tabela].find((x: any) => x.id === qual),
        subir: async (tabela: string, linhas: any[]) =>
          (await sync.push({ tenantId: r.t, unidadeId: r.centro, equipamentoId: servidor, token: `tok-${servidor}` } as any, [{ tabela, linhas }] as any)).resultado,
      };
    }

    it('a marca feita na nuvem desce inteira: no insumo, com o retrato do rótulo, e no prato', async () => {
      const r = await comServidor();
      await r.mudarPrato(r.pratos.picante, { alcool: 'nao', cru: true });
      expect(await r.descer('item_estoque', r.insumos.bourbon)).toMatchObject({ alcool: 'sim', rotulo: null });
      expect((await r.descer('item_estoque', r.insumos.paoGergelim)).rotulo).toMatchObject({ marcas: ['Vale do Trigo'], porNome: 'Marina Lopes', mudou: { oQue: 'marca', em: '2027-01-08T14:00:00.000Z' } });
      expect(await r.descer('produto', r.pratos.picante)).toMatchObject({ alcool: 'nao', cru: true });
    });

    it('a marca feita na loja sobe, e a tela da nuvem passa a dizer o mesmo', async () => {
      const r = await comServidor();
      const depois = (l: any, mais: any) => ({ ...l, ...mais, updated_at: new Date(Date.parse(l.updated_at) + 60_000).toISOString() });
      const brownie = depois(await r.linha('item_estoque', r.insumos.brownie), {
        alcool: 'nao',
        alergenos: conferido(['Trigo', 'Nozes']),
        rotulo: { marcas: [], fornecedores: [], em: '2027-01-19T13:00:00.000Z', por: r.marina.colaboradorId, porNome: 'Marina Lopes', mudou: null },
      });
      expect(await r.subir('item_estoque', [brownie])).toMatchObject({ item_estoque: { aplicadas: 1, ignoradas: 0 } });
      expect(await r.subir('produto', [depois(await r.linha('produto', r.pratos.suco), { cru: true })])).toMatchObject({ produto: { aplicadas: 1, ignoradas: 0 } });
      const t = await r.conferencia();
      expect(t.de('Brownie de nozes')).toMatchObject({ aviso: 'ok', conferidoPor: 'Marina Lopes', alcool: { resposta: 'nao' } });
      expect(t.de('Brownie de nozes').texto).toMatch(/^CONTÉM: TRIGO, .*NOZES/);
      expect(t.de('Suco de laranja').cru.resposta).toBe('sim');
    });

    it('a loja na versão anterior sobe a linha sem as colunas novas: nada do que está na nuvem se perde', async () => {
      const r = await comServidor();
      const l = await r.linha('item_estoque', r.insumos.paoGergelim);
      const { alcool: _a, rotulo: _r, ...antiga } = l;
      await r.subir('item_estoque', [{ ...antiga, nome: 'Pão com gergelim 70 g', updated_at: new Date(Date.parse(l.updated_at) + 60_000).toISOString() }]);
      expect(await r.linha('item_estoque', r.insumos.paoGergelim)).toMatchObject({ nome: 'Pão com gergelim 70 g', rotulo: l.rotulo });
      expect((await r.conferencia()).de('X-salada').aviso).toBe('conferir');
    });
  });

  it('a empresa que não marcou nada: a leitura volta vazia, e cada prato diz "não informado"', async () => {
    const e = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
    const pao = await e.insumo('Pão');
    await e.prato('Lanche', { ficha: await e.ficha('Lanche', [pao]) });
    expect((await lerAlergenosDoCardapio(c.db, e.t)).size).toBe(0);
    expect((await e.conferencia()).de('Lanche')).toMatchObject({ aviso: 'sem', texto: NAO_INFORMADO, alcool: { resposta: 'nao_informado' }, cru: { resposta: 'nao_informado' } });
    expect(semMarcas('<b>x</b>')).toBe('x');
  });
});
