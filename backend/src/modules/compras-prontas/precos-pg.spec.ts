import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { ComprasAjustesService } from './compras-ajustes.service';
import { ComprasPinService } from './compras-pin.service';
import {
  abrirABancada, arquivosDaConab, inserir, inserirVarias, receberNota, semearALojaDoPrototipo, semearOsPratos, type Bancada, type LojaDoPrototipo,
} from './compras-prontas.semente.teste-spec';
import { AGORA, FORNECEDORES, HOJE, INSUMOS, MERCADO, NOTAS } from './compras-prontas.teste-spec';
import { ENDERECO, FONTES, SEMANAS_GUARDADAS, type Fonte } from './conab';
import { ConabRotina } from './conab.rotina';
import { PrecosService } from './precos.service';
import type { ListaDosPrecos } from './precos.telas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ESTOQUE › PREÇOS (F1) contra Postgres de verdade (mig 623, só nuvem). Os arquivos da Conab são inventados e entram pela rotina de
// verdade, com a rede simulada: uma leitura por dia para o Regem inteiro, só os estados das lojas, e o arquivo ruim que não muda nada.
// Depois, a tela: as situações do protótipo, o produto que a pessoa confirma, o prato que perdeu margem, quem vê o quê. Daqui saem
// também as respostas que o roteiro de tela usa. Tudo inventado.
const doRoteiro = respostasDoRoteiro('precos-respostas.json');
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('precos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const HORA = 3_600_000;
const depois = (horas: number) => new Date(AGORA.getTime() + horas * HORA);
const recusa = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ response: { code } });

descrever('o preço de cada insumo (Postgres)', () => {
  /** A empresa do protótipo (duas lojas, só o Centro tem estoque) e a vizinha, de uma loja só. */
  const [T, V] = [randomUUID(), randomUUID()];
  let bancada: Bancada;
  let p: LojaDoPrototipo;
  let vizinha: { loja: string; insumo: string };
  let [renata, bruna, lia, vera] = [] as unknown as AuthUser[];
  let precos: PrecosService;
  let conab: ConabRotina;
  let ajustes: ComprasAjustesService;

  const q = (texto: string, valores: unknown[] = []) => bancada.q(texto, valores);
  const esvaziarAConab = async () => {
    await q('delete from conab_preco');
    await q(`update conab_leitura set tentou_em = null, lido_em = null, erro = null, etag = null, modificado_em = null, ufs = '{}'`);
  };

  beforeAll(async () => {
    bancada = await abrirABancada('precos-pg');
    const auditoria = new AuditoriaService(bancada.db);
    precos = new PrecosService(bancada.db, auditoria);
    conab = new ConabRotina(bancada.db);
    ajustes = new ComprasAjustesService(bancada.db, auditoria, new ComprasPinService(bancada.db, auditoria));
    await esvaziarAConab();

    await q(`insert into empresa (id, nome) values ($1, 'Lanchonete de Teste'), ($2, 'Vizinha de Teste')`, [T, V]);
    p = await semearALojaDoPrototipo(q, T);
    await semearOsPratos(q, T, p.centro, p.item.mucarela);
    renata = await bancada.pessoa(T, 'Renata', 'presidente', null);
    bruna = await bancada.pessoa(T, 'Bruna', 'gerente', p.centro);
    lia = await bancada.pessoa(T, 'Lia', 'gerente', p.norte, true);
    const loja = await inserir(q, 'unidade', { tenant_id: V, nome: 'Única' });
    vizinha = { loja, insumo: await inserir(q, 'item_estoque', { tenant_id: V, nome: 'Tomate', unidade_medida: 'kg' }) };
    await receberNota(q, V, loja, { fornecedor: null, dia: '2027-01-08', itens: [{ item: vizinha.insumo, quantidade: 10, custo: 9 }] });
    vera = await bancada.pessoa(V, 'Vera', 'presidente', null);
  });
  afterAll(async () => {
    if (!bancada) return;
    await esvaziarAConab().catch(() => undefined);
    await bancada.fechar([T, V]);
  });

  let desfazer: (() => Promise<unknown>)[] = [];
  let marca = 0;
  beforeEach(async () => {
    marca = Number((await q('select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1', [T]))[0].seq);
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    process.env.COMPRAS_PRONTAS = '1';
    for (const volta of desfazer.reverse()) await volta();
    desfazer = [];
  });
  const trilha = async () => (await q('select acao, detalhe, entidade_id, unidade_id::text as loja from audit_log where tenant_id = $1 and seq > $2 order by seq', [T, marca])) as any[];
  /** Só até o fim do teste. */
  const porEnquanto = async (tabela: string, linha: Record<string, unknown>) => {
    const id = await inserir(q, tabela, linha);
    desfazer.push(() => q(`delete from ${tabela} where id = $1`, [id]));
    return id;
  };

  // ─── A rede simulada ─────────────────────────────────────────────────────

  type Pedido = { fonte: Fonte; cabecalhos: Record<string, string> };
  /** O site da Conab do teste: anota o que foi pedido e responde o que o teste disser. Nada vai à rede. */
  const rede = (responder: (fonte: Fonte) => Response | null | Promise<Response | null>): Pedido[] => {
    const pedidos: Pedido[] = [];
    conab.buscar = async (url, init) => {
      const fonte = FONTES.find((f) => ENDERECO[f] === url)!;
      pedidos.push({ fonte, cabecalhos: Object.fromEntries(new Headers(init.headers).entries()) });
      return responder(fonte);
    };
    return pedidos;
  };
  const arquivo = (texto: string, etag = '"a1"') => new Response(texto, { status: 200, headers: { etag, 'last-modified': 'Mon, 11 Jan 2027 09:00:00 GMT' } });
  const publicados = (arquivos = arquivosDaConab()) => rede((fonte) => arquivo(arquivos[fonte]));
  const guardados = async () => (await q(`select uf, fonte, chave, to_char(data, 'YYYY-MM-DD') as data, preco::float8 as preco from conab_preco order by uf, fonte, chave, semana`)) as any[];
  const leitura = async (fonte: Fonte) => (await q('select * from conab_leitura where fonte = $1', [fonte]))[0];

  // ─── A leitura do dia ────────────────────────────────────────────────────

  describe('a leitura da Conab', () => {
    beforeEach(esvaziarAConab);

    it('lê os dois arquivos uma vez por dia e guarda só os estados das lojas; no dia seguinte, pergunta se mudou', async () => {
      const pedidos = publicados();
      expect(await conab.volta(AGORA, T)).toEqual([{ fonte: 'semanal', desfecho: 'leu', precos: 8 }, { fonte: 'ceasa', desfecho: 'leu', precos: 4 }]);
      const lidos = await guardados();
      expect(new Set(lidos.map((l) => l.uf))).toEqual(new Set(['RJ']));
      expect(lidos.filter((l) => l.chave === 'queijo mussarela')).toEqual([
        { uf: 'RJ', fonte: 'semanal', chave: 'queijo mussarela', data: '2026-12-25', preco: 31.1 }, { uf: 'RJ', fonte: 'semanal', chave: 'queijo mussarela', data: '2027-01-08', preco: 32 },
      ]);
      expect(await leitura('semanal')).toMatchObject({ erro: null, etag: '"a1"', ufs: ['RJ'] });
      // Nada de quem pediu vai no pedido.
      expect(pedidos).toEqual([{ fonte: 'semanal', cabecalhos: {} }, { fonte: 'ceasa', cabecalhos: {} }]);

      expect(await conab.volta(depois(12), T)).toEqual([]);
      expect(pedidos).toHaveLength(2);

      const amanha = rede(() => new Response(null, { status: 304 }));
      expect(await conab.volta(depois(24), T)).toEqual([{ fonte: 'semanal', desfecho: 'nada_novo', precos: 0 }, { fonte: 'ceasa', desfecho: 'nada_novo', precos: 0 }]);
      expect(amanha[0].cabecalhos).toEqual({ 'if-none-match': '"a1"', 'if-modified-since': 'Mon, 11 Jan 2027 09:00:00 GMT' });
      expect(await guardados()).toEqual(lidos);
      expect(new Date((await leitura('semanal')).lido_em)).toEqual(depois(24));
    });

    it('dois processos ao mesmo tempo pedem cada arquivo uma vez só', async () => {
      const pedidos = publicados();
      const outro = new ConabRotina(bancada.db);
      outro.buscar = conab.buscar;
      const voltas = await Promise.all([conab.volta(AGORA, T), outro.volta(AGORA, T)]);
      expect(pedidos.map((x) => x.fonte).sort()).toEqual(['ceasa', 'semanal']);
      expect(voltas.flat()).toHaveLength(2);
    });

    it('o preço corrigido troca o guardado, e a semana de mais de meio ano sai', async () => {
      publicados();
      await conab.volta(AGORA, T);
      await inserirVarias(q, 'conab_preco', [
        { uf: 'RJ', fonte: 'semanal', nivel: 'atacado', chave: 'velho', semana: '2026-01-05', data: '2026-01-09', nome: 'Velho', unidade: 'kg', preco: 1 },
      ]);
      const novos = arquivosDaConab();
      novos.semanal = novos.semanal.replace(/;32,00/, ';33,50');
      rede((fonte) => arquivo(novos[fonte], '"a2"'));
      await conab.volta(depois(24), T);
      const lidos = await guardados();
      expect(lidos.find((l) => l.chave === 'queijo mussarela' && l.data === '2027-01-08').preco).toBe(33.5);
      expect(lidos.map((l) => l.chave)).not.toContain('velho');
      expect((await leitura('semanal')).etag).toBe('"a2"');
    });

    it('o arquivo ruim, o site fora do ar e o corte no meio não mudam nada: o motivo fica anotado, e a próxima tentativa é amanhã', async () => {
      publicados();
      await conab.volta(AGORA, T);
      const bons = await guardados();
      const avisos = jest.spyOn((conab as any).log, 'warn').mockImplementation(() => undefined);
      const cortado = () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(arquivosDaConab().semanal.replace(/;32,00/, ';99,00')));
            },
            pull(c) {
              c.error(new Error('a ligação caiu'));
            },
          }),
        );
      const casos: [string, () => Response | null | Promise<Response | null>, RegExp][] = [
        ['a página do site no lugar do arquivo', () => arquivo('<!doctype html>\n<title>Manutenção</title>'), /formato/],
        ['o site com erro', () => new Response('erro', { status: 503 }), /503/],
        ['a ligação que caiu', cortado, /caiu/],
        ['o prazo que acabou', () => Promise.reject(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })), /timeout/],
        ['o endereço que mudou de lugar', () => null, /endereço/],
        // Sem ter perguntado "mudou?", "não mudou" não é resposta.
        ['nada novo sem pergunta', () => new Response(null, { status: 304 }), /304/],
      ];
      let dia = 1;
      for (const [caso, responder, motivo] of casos) {
        if (caso === 'nada novo sem pergunta') await q(`update conab_leitura set etag = null, modificado_em = null, ufs = '{}'`);
        rede(responder);
        const agora = depois(24 * dia++);
        expect([caso, await conab.volta(agora, T)]).toEqual([caso, FONTES.map((fonte) => ({ fonte, desfecho: 'falhou', precos: 0 }))]);
        expect([caso, (await leitura('semanal')).erro]).toEqual([caso, expect.stringMatching(motivo)]);
        expect(await conab.volta(new Date(agora.getTime() + HORA), T)).toEqual([]);
        expect(await guardados()).toEqual(bons);
      }
      expect(new Date((await leitura('semanal')).lido_em)).toEqual(AGORA);
      expect(avisos).toHaveBeenCalledTimes(2 * casos.length);
      // Voltou: o motivo sai.
      publicados();
      await conab.volta(depois(24 * dia), T);
      expect(await leitura('semanal')).toMatchObject({ erro: null });
    });

    it('a loja nova noutro estado: o mesmo arquivo de ontem é lido inteiro de novo', async () => {
      publicados();
      await conab.volta(AGORA, T);
      await porEnquanto('cardapio_config', { tenant_id: T, unidade_id: p.norte, token: `t-${randomUUID()}`, end_estado: ' sp ' });
      const pedidos = publicados();
      await conab.volta(depois(24), T);
      expect(pedidos[0].cabecalhos).toEqual({});
      const lidos = await guardados();
      expect(lidos.find((l) => l.uf === 'SP' && l.chave === 'tomate')).toMatchObject({ data: '2027-01-08', preco: 14.4 });
      expect((await leitura('ceasa')).ufs).toEqual(['RJ', 'SP']);
    });

    it('sem loja com estado, ou com a chave desligada, ninguém pede nada', async () => {
      const pedidos = publicados();
      expect(await conab.volta(AGORA, V)).toEqual([]);
      const volta = jest.spyOn(conab, 'volta');
      delete process.env.COMPRAS_PRONTAS;
      await conab.rodar();
      expect(volta).not.toHaveBeenCalled();
      expect(pedidos).toEqual([]);
      expect((await leitura('semanal')).tentou_em).toBeNull();
    });
  });

  // ─── A tela ──────────────────────────────────────────────────────────────

  describe('a aba Preços', () => {
    const DO_MERCADO = Object.fromEntries(MERCADO.map((m) => [m.chave, { fonte: m.fonte, chave: m.produto.toLowerCase() }]));
    const linha = (l: ListaDosPrecos, chave: string) => l.precos.find((x) => x.itemId === p.item[chave])!;
    const ligar = (chave: string, corpo: unknown = DO_MERCADO[chave]) => precos.ligarAoMercado(renata, p.centro, p.item[chave], corpo, AGORA);
    /** Como o teste encontrou: nada confirmado, nada "de propósito". */
    const soltar = () => q('delete from compra_insumo where tenant_id = $1', [T]);

    beforeAll(async () => {
      await esvaziarAConab();
      publicados(arquivosDaConab({ RJ: 1, SP: 2 }));
      await conab.volta(AGORA, T);
    });
    beforeEach(async () => {
      await soltar();
      for (const { chave } of MERCADO) await ligar(chave);
      marca = Number((await q('select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1', [T]))[0].seq);
    });

    it('as situações do protótipo, a que mais pesa primeiro', async () => {
      const lista = await precos.listar(renata, p.centro, AGORA);
      expect(lista.precos).toHaveLength(NOTAS.length);
      expect(lista.precos.slice(0, 3).map((x) => [x.nome, x.situacoes, x.aviso])).toEqual([
        ['Muçarela', ['subiu', 'um_so'], 'subiu 12% em uma nota. 9 pontos acima do mercado.'],
        ['Óleo de fritura', ['aos_poucos'], 'subiu em 5 notas seguidas, 10% no total.'],
        ['Gin nacional', ['barato'], 'caiu 50% em uma nota. Metade do que a loja pagava.'],
      ]);
      expect(new Set(lista.precos.slice(3).map((x) => x.situacoes.join()))).toEqual(new Set(['sem_novidade']));
      expect(linha(lista, 'mucarela')).toMatchObject({
        fornecedor: 'Distribuidora Boa Mesa', ultima: { preco: 'R$ 39,90', de: 'o kg, 07/01' }, mudou: { texto: 'Subiu 12%', antes: 'R$ 35,60' }, mercado: { texto: 'Subiu 3%', de: 'preço de 08/01' },
      });
      expect(linha(lista, 'oleo').ultima).toEqual({ preco: 'R$ 132,50', de: 'o balde, 07/01' });
      expect(linha(lista, 'alface')).toMatchObject({ mercado: { texto: 'Subiu 14%' }, porQue: 'Subiu para todo mundo' });
      expect([lista.semPrecoNovo, lista.semMercado]).toEqual([null, null]);
    });

    it('a gaveta da muçarela: as notas, o mercado, os três pratos e o mês', async () => {
      const g = await precos.ver(renata, p.centro, p.item.mucarela, AGORA);
      expect(g.notas.map((n) => n.preco)).toEqual(['R$ 35,20', 'R$ 35,60', 'R$ 35,60', 'R$ 35,60', 'R$ 35,60', 'R$ 39,90']);
      expect(g.topo).toEqual({ tom: 'aviso', titulo: 'Subiu 12% em uma nota', texto: 'No mercado do Rio de Janeiro, subiu 3% no mesmo período. Diferença de 9 pontos.' });
      expect(g.mercado).toMatchObject({ ligado: { nome: 'Queijo mussarela', quem: 'Confirmado por Renata em 12/01.' }, antes: { preco: 'R$ 31,10 o kg', de: '25/12' }, agora: { preco: 'R$ 32,00 o kg', de: '08/01' } });
      expect(g.pratos?.linhas.map((l) => [l.nome, l.leva, l.custo.antes, l.custo.agora, l.sobra.antes, l.sobra.agora])).toEqual([
        ['Batata com queijo', '120 g', 'R$ 11,10', 'R$ 11,62', '65,3%', '63,7%'], ['X-bacon especial', '60 g', 'R$ 13,42', 'R$ 13,67', '63,6%', '62,9%'],
        ['X-salada', '30 g', 'R$ 9,84', 'R$ 9,97', '66,0%', '65,5%'],
      ]);
      expect(g.pratos).toMatchObject({ onde: 'Pelo preço e pela embalagem do balcão.', outros: null });
      expect(g.mes).toMatchObject({ aMais: { valor: 'R$ 541,80', conta: '4,2 kg por dia, 30 dias' }, peso: { valor: '16%' }, quemVende: 'Só Distribuidora Boa Mesa' });
      // O óleo sobe há cinco notas: a conta é contra o preço de antes disso.
      expect((await precos.ver(renata, p.centro, p.item.oleo, AGORA)).mes.aMais).toMatchObject({ valor: 'R$ 125,00', conta: '6 litros por dia, 30 dias, contra o preço de 03/12' });
    });

    it('os pontos e as notas seguidas do ajuste mudam o que se avisa', async () => {
      const { deFabrica } = await ajustes.ler(renata);
      desfazer.push(() => q('update compra_ajuste set avisar_acima_pontos = $2, altas_seguidas = $3 where tenant_id = $1', [T, deFabrica.avisarAcimaPontos, deFabrica.altasSeguidas]));
      await q('update compra_ajuste set avisar_acima_pontos = 10, altas_seguidas = 0 where tenant_id = $1', [T]);
      const lista = await precos.listar(renata, p.centro, AGORA);
      expect([linha(lista, 'mucarela').situacoes, linha(lista, 'oleo').situacoes]).toEqual([['um_so'], ['sem_novidade']]);
    });

    it('só quem vê valores em R$; e uma loja ou uma empresa não alcança a outra', async () => {
      const id = p.item.mucarela;
      for (const quem of [bruna, { ...bruna, categoria: 'supervisao' } as AuthUser]) {
        await recusa(precos.listar(quem, p.centro, AGORA), 'SEM_VALORES');
        await recusa(precos.ver(quem, p.centro, id, AGORA), 'SEM_VALORES');
        await recusa(precos.procurarNoMercado(quem, p.centro, id, {}, AGORA), 'SEM_VALORES');
        await recusa(precos.ligarAoMercado(quem, p.centro, id, { fonte: 'nenhum' }, AGORA), 'SEM_VALORES');
        // A recusa por falta de acesso vem antes da do corpo.
        await recusa(precos.dizerDeProposito(quem, p.centro, id, { inventado: 1 }, AGORA), 'SEM_VALORES');
      }
      expect((await precos.listar(lia, p.norte, AGORA)).precos).toEqual([]);
      for (const [quem, loja] of [[lia, p.norte], [vera, null], [vera, vizinha.loja]] as const) {
        await recusa(precos.ver(quem, loja, id, AGORA), 'INSUMO_NAO_ENCONTRADO');
        await recusa(precos.procurarNoMercado(quem, loja, id, {}, AGORA), 'INSUMO_NAO_ENCONTRADO');
        await recusa(precos.ligarAoMercado(quem, loja, id, { fonte: 'nenhum' }, AGORA), 'INSUMO_NAO_ENCONTRADO');
        await recusa(precos.dizerDeProposito(quem, loja, id, { vale: true }, AGORA), 'INSUMO_NAO_ENCONTRADO');
      }
      await recusa(precos.listar(vera, p.centro, AGORA), 'LOJA_NAO_ENCONTRADA');
      await recusa(precos.listar({ ...lia, unidadeId: null } as AuthUser, NIL_UUID, AGORA), 'SEM_LOJA');
      await recusa(precos.ver(renata, p.centro, 'nada', AGORA), 'INSUMO_NAO_ENCONTRADO');
      // O insumo que nunca veio numa nota com preço existe, e não tem o que mostrar.
      const novo = await porEnquanto('item_estoque', { tenant_id: T, unidade_id: p.centro, nome: 'Orégano', unidade_medida: 'kg' });
      await recusa(precos.ver(renata, p.centro, novo, AGORA), 'SEM_NOTA');
      expect(await trilha()).toEqual([]);
    });

    it('em todas as lojas, as notas são as da empresa, e o preço público só vale com todas no mesmo estado', async () => {
      const [nota] = await receberNota(q, T, p.norte, { fornecedor: p.fornecedor.mesa, dia: '2027-01-09', itens: [{ item: p.item.mucarela, quantidade: 4, custo: 41 }] });
      desfazer.push(() => q('delete from movimento_estoque where id = $1', [nota]));
      expect(linha(await precos.listar(renata, null, AGORA), 'mucarela').ultima).toEqual({ preco: 'R$ 41,00', de: 'o kg, 09/01' });
      expect(linha(await precos.listar(renata, p.centro, AGORA), 'mucarela').ultima.preco).toBe('R$ 39,90');

      await porEnquanto('cardapio_config', { tenant_id: T, unidade_id: p.norte, token: `t-${randomUUID()}`, end_estado: 'SP' });
      const lista = await precos.listar(renata, null, AGORA);
      expect(lista.semMercado).toBe('As lojas estão em estados diferentes, e o preço público é de cada estado. Escolha uma loja para comparar.');
      expect(linha(lista, 'mucarela').mercado).toEqual({ texto: 'Escolha uma loja', de: expect.any(String) });
      await recusa(precos.procurarNoMercado(renata, null, p.item.mucarela, {}, AGORA), 'SEM_ESTADO');
      expect(linha(await precos.listar(renata, p.centro, AGORA), 'mucarela').mercado.texto).toBe('Subiu 3%');
    });

    it('o estado da loja: a configuração fiscal, depois o endereço do cardápio; sem nenhum, a tela diz onde preencher', async () => {
      expect(await precos.listar(vera, null, AGORA)).toMatchObject({ semMercado: expect.stringContaining('Configurações › Loja'), precos: [{ mercado: { texto: 'Falta o estado' }, aConfirmar: false }] });
      await recusa(precos.ligarAoMercado(vera, null, vizinha.insumo, { fonte: 'ceasa', chave: 'tomate' }, AGORA), 'SEM_ESTADO');
      // Dizer que não tem preço público não depende do estado.
      desfazer.push(() => q('delete from compra_insumo where tenant_id = $1', [V]));
      expect((await precos.ligarAoMercado(vera, null, vizinha.insumo, { fonte: 'nenhum' }, AGORA)).mercado.dispensado).toContain('Marcado por Vera em 12/01.');
      await precos.ligarAoMercado(vera, null, vizinha.insumo, { fonte: null }, AGORA);
      // Empresa de uma loja só: o cadastro sem loja é dela.
      await porEnquanto('cardapio_config', { tenant_id: V, unidade_id: null, token: `t-${randomUUID()}`, end_estado: 'RJ' });
      expect(await precos.listar(vera, null, AGORA)).toMatchObject({ semMercado: null, precos: [{ mercado: { texto: 'Falta confirmar', de: 'Tomate?' }, aConfirmar: true }] });
    });

    it('sem a confirmação, o preço público só é proposto: a pessoa escolhe, procura ou diz que não tem', async () => {
      await soltar();
      const lista = await precos.listar(renata, p.centro, AGORA);
      // Sem o mercado, a alface que subiu para todo mundo vira um aviso.
      expect(linha(lista, 'alface')).toMatchObject({ situacoes: ['subiu'], mercado: { texto: 'Falta confirmar', de: 'Alface?' }, aConfirmar: true });
      expect(linha(lista, 'blend')).toMatchObject({ mercado: { texto: 'Sem preço público' }, aConfirmar: false });
      expect((await precos.ver(renata, p.centro, p.item.mucarela, AGORA)).mercado).toMatchObject({
        ligado: null, propostas: [{ fonte: 'semanal', chave: 'queijo mussarela', nome: 'Queijo mussarela', preco: 'R$ 32,00 o kg, 08/01' }],
      });

      // A busca: sem nada escrito, os parecidos; com o texto, o catálogo do estado.
      expect((await precos.procurarNoMercado(renata, p.centro, p.item.mucarela, {}, AGORA)).produtos.map((x) => x.nome)).toEqual(['Queijo mussarela']);
      expect(await precos.procurarNoMercado(renata, p.centro, p.item.blend, { busca: ' dianteiro ' }, AGORA)).toEqual({
        produtos: [{ fonte: 'semanal', chave: 'carne bovina dianteiro', nome: 'Carne bovina dianteiro', preco: 'R$ 30,10 o kg, 08/01' }], mais: false,
      });
      expect(await precos.procurarNoMercado(renata, p.centro, p.item.blend, { busca: 'caviar' }, AGORA)).toEqual({ produtos: [], mais: false });

      const g = await ligar('mucarela');
      expect([g.situacoes, g.mercado.propostas]).toEqual([['subiu', 'um_so'], []]);
      expect(await trilha()).toEqual([
        { acao: 'ligou_insumo_ao_preco_publico', detalhe: { insumo: 'Muçarela', de: null, para: 'Queijo mussarela' }, entidade_id: p.item.mucarela, loja: p.centro },
      ]);
      // A mesma escolha de novo não é novidade; dizer que não tem, e voltar atrás, são.
      await ligar('mucarela');
      expect((await ligar('mucarela', { fonte: 'nenhum' })).mercado).toMatchObject({ ligado: null, dispensado: expect.stringContaining('Marcado por Renata em 12/01.') });
      expect((await ligar('mucarela', { fonte: null })).mercado.propostas).toHaveLength(1);
      expect((await trilha()).map((t) => [t.detalhe.de, t.detalhe.para])).toEqual([[null, 'Queijo mussarela'], ['Queijo mussarela', 'sem preço público'], ['sem preço público', null]]);
    });

    it('o que não é da Conab daquele estado, e o corpo errado, são recusados sem gravar nada', async () => {
      const [antes] = await q('select mercado_fonte, mercado_chave from compra_insumo where item_id = $1', [p.item.mucarela]);
      await recusa(ligar('mucarela', { fonte: 'semanal', chave: 'inventado' }), 'PRODUTO_NAO_PUBLICADO');
      // O tomate é das Ceasas, e não do arquivo por semana.
      await recusa(ligar('mucarela', { fonte: 'semanal', chave: 'tomate' }), 'PRODUTO_NAO_PUBLICADO');
      for (const corpo of [{}, { fonte: 'ibge', chave: 'x' }, { fonte: 'semanal' }, { fonte: 'nenhum', chave: 'tomate' }, { fonte: null, chave: 'tomate' }, { fonte: 'ceasa', chave: 'tomate', preco: 1 }])
        await recusa(ligar('mucarela', corpo), 'CORPO_INVALIDO');
      for (const corpo of [{}, { vale: 'sim' }, { vale: true, ate: '2030-01-01' }]) await recusa(precos.dizerDeProposito(renata, p.centro, p.item.mucarela, corpo, AGORA), 'CORPO_INVALIDO');
      await recusa(precos.procurarNoMercado(renata, p.centro, p.item.mucarela, { busca: 'x'.repeat(81) }, AGORA), 'CORPO_INVALIDO');
      expect(await q('select mercado_fonte, mercado_chave from compra_insumo where item_id = $1', [p.item.mucarela])).toEqual([antes]);
      expect(await trilha()).toEqual([]);
    });

    it('"é de propósito": um fornecedor só deixa de ser aviso por seis meses, e o preço público escolhido fica', async () => {
      const g = await precos.dizerDeProposito(renata, p.centro, p.item.mucarela, { vale: true }, AGORA);
      expect([g.situacoes, g.umSo]).toEqual([['subiu'], 'Um fornecedor só, por escolha da loja. Anotado por Renata em 12/01. Volto a perguntar em 12/07.']);
      expect(g.mercado.ligado?.nome).toBe('Queijo mussarela');
      await precos.dizerDeProposito(renata, p.centro, p.item.mucarela, { vale: true }, AGORA);
      const volta = await precos.dizerDeProposito(renata, p.centro, p.item.mucarela, { vale: false }, AGORA);
      expect([volta.situacoes, volta.umSo]).toEqual([['subiu', 'um_so'], null]);
      expect((await trilha()).map((t) => [t.acao, t.detalhe])).toEqual([
        ['um_fornecedor_so_de_proposito', { insumo: 'Muçarela', ate: '2027-07-12' }], ['voltou_a_avisar_um_fornecedor_so', { insumo: 'Muçarela', ate: null }],
      ]);
    });

    /** Um mês depois, com uma nota nova da muçarela e nenhuma publicação da Conab. */
    const passarUmMes = async () => {
      const ids = await receberNota(q, T, p.centro, {
        fornecedor: p.fornecedor.mesa, dia: somarDias(HOJE, 31), itens: [{ item: p.item.mucarela, quantidade: 8, custo: 44.5 }],
      });
      desfazer.push(() => q('delete from movimento_estoque where id = any($1::uuid[])', [ids]));
      return depois(24 * 31);
    };

    it('a Conab sem publicar há um mês: a faixa diz de quando é o último, e a comparação fica com as notas', async () => {
      const umMes = await passarUmMes();
      const lista = await precos.listar(renata, p.centro, umMes);
      expect(lista.semPrecoNovo).toBe('O último é de 11/01. Até sair outro, comparo só com as suas notas e aviso a partir de 10%.');
      expect(linha(lista, 'mucarela')).toMatchObject({ mudou: { texto: 'Subiu 12%' }, mercado: { texto: 'Sem dado novo' } });
      expect((await precos.ver(renata, p.centro, p.item.mucarela, umMes)).mercado).toMatchObject({ agora: null, dica: expect.stringContaining('Sem dado novo. O último é de 08/01') });
    });

    it('as respostas de verdade que o roteiro de tela usa no lugar do servidor', async () => {
      const ver = (chave: string) => precos.ver(renata, p.centro, p.item[chave], AGORA);
      const procurar = (busca: string) => precos.procurarNoMercado(renata, p.centro, p.item.mucarela, { busca }, AGORA);
      const deProposito = (vale: boolean) => precos.dizerDeProposito(renata, p.centro, p.item.mucarela, { vale }, AGORA);
      doRoteiro('lista', await precos.listar(renata, p.centro, AGORA));
      for (const chave of ['mucarela', 'oleo', 'gin', 'alface', 'agua']) doRoteiro(`insumo · ${chave}`, await ver(chave));
      doRoteiro('insumo · de propósito', await deProposito(true));
      await deProposito(false);
      // Ainda sem a escolha da pessoa; o que ela diz que não tem preço público; e a procura.
      doRoteiro('insumo · sem preço público', await ligar('mucarela', { fonte: 'nenhum' }));
      doRoteiro('insumo · a confirmar', await ligar('mucarela', { fonte: null }));
      doRoteiro('lista · a confirmar', await precos.listar(renata, p.centro, AGORA));
      doRoteiro('procura', await procurar('carne'));
      doRoteiro('procura · nada', await procurar('caviar'));
      // A loja sem nenhuma nota com preço, a loja sem o estado e a Conab parada.
      doRoteiro('lista · vazia', await precos.listar(lia, p.norte, AGORA));
      doRoteiro('lista · sem estado', await precos.listar(vera, null, AGORA));
      doRoteiro('insumo · sem estado', await precos.ver(vera, null, vizinha.insumo, AGORA));
      doRoteiro('lista · sem preço novo', await precos.listar(renata, p.centro, await passarUmMes()));
    });

    it('a lista faz as mesmas consultas com um insumo ou com quinze (V166)', async () => {
      const consultas = async (fn: () => Promise<unknown>) => {
        const feitas = jest.spyOn(bancada.pool, 'query');
        await fn();
        const n = feitas.mock.calls.length;
        feitas.mockRestore();
        return n;
      };
      await soltar(); // dos dois lados, há produto sem resposta: o catálogo entra
      await porEnquanto('cardapio_config', { tenant_id: V, unidade_id: null, token: `t-${randomUUID()}`, end_estado: 'RJ' });
      const muitos = await consultas(() => precos.listar(renata, p.centro, AGORA));
      expect(INSUMOS.length).toBe(15);
      expect(muitos).toBe(await consultas(() => precos.listar(vera, null, AGORA)));
      expect(muitos).toBeLessThanOrEqual(10);
    });

    it('desligada (sem COMPRAS_PRONTAS), nada responde', async () => {
      delete process.env.COMPRAS_PRONTAS;
      const id = p.item.mucarela;
      for (const tentar of [
        () => precos.listar(renata, p.centro), () => precos.ver(renata, p.centro, id), () => precos.procurarNoMercado(renata, p.centro, id, {}),
        () => precos.ligarAoMercado(renata, p.centro, id, {}), () => precos.dizerDeProposito(renata, p.centro, id, {}),
      ])
        await recusa(tentar(), 'COMPRAS_DESLIGADAS');
    });
  });

  it('as semanas guardadas alcançam a nota anterior de quase todo insumo do protótipo', () => {
    const limite = somarDias(HOJE, -7 * SEMANAS_GUARDADAS);
    expect(NOTAS.flatMap((n) => n.notas).filter(([dia]) => dia < limite)).toEqual([]);
    expect(Object.keys(FORNECEDORES)).toContain('mesa');
  });
});
