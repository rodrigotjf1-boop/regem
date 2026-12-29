import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { travaDaEmpresa } from './alimentos.comum';
import { AjustesDosAlimentosService } from './ajustes.service';
import { AnvisaRotina } from './anvisa.rotina';
import { AGORA, codigos, recusaDe, recusou, type BancoDosAlimentos, type QuemMexe } from './banco-dos-alimentos.teste-spec';
import { comALista, DO_DESENHO, foraDoAr, linha, lista, SiteDaAnvisa } from './lista-da-anvisa.teste-spec';
import { LEITURAS_DO_LOTE_POR_DIA, LoteDaFotoService } from './lote-foto.service';
import { ondeVai } from './onde-vai.leitura';
import { RecolhidosController } from './recolhidos.controller';
import { RecolhidosService } from './recolhidos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS RECOLHIDOS no banco de verdade: a lista, a gaveta, a conferência do lote, as etiquetas e quem alcança cada aviso. O site da Anvisa, a
// impressora, o envio da foto e quem lê a foto são de mentira; nenhum produto, marca ou processo daqui existe.

const DIA = 86_400_000;
const { pimenta, oregano, coco } = DO_DESENHO;

export function provaDosRecolhidos(banco: BancoDosAlimentos): void {
  const { q, T, T2 } = banco;

  describe('os recolhidos', () => {
    let quem: QuemMexe;
    let rotina: AnvisaRotina;
    let site: SiteDaAnvisa;
    let servico: RecolhidosService;
    let porta: RecolhidosController;
    let impressas: { loja: string; etiquetas: string[][] }[];
    let temImpressora: boolean;
    let itens: { pimenta: string; oregano: string; coco: string };

    /** A lista do dia chega e se compara com as compras da empresa. */
    const chegaALista = async (agora = Date.now(), ...linhas: string[]): Promise<void> => {
      site.passaAResponder(comALista(lista(...(linhas.length ? linhas : [pimenta, oregano, coco]))));
      await rotina.volta(agora, T);
    };
    const idDe = async (item: string): Promise<string> => (await q(`select id::text as id from alimentos_recolhido where tenant_id = $1 and item_id = $2 order by achado_em limit 1`, [T, item]))[0].id;
    const abrir = (u: AuthUser, id: string) => servico.abrir(u, u.unidadeId ?? null, id);
    const conferir = async (u: AuthUser, id: string, d: Partial<{ resposta: any; lote: string; fotoRef: string; versao: string; pedido: string }> = {}) =>
      servico.conferir(u, u.unidadeId ?? null, id, { resposta: 'outro', lote: 'CF-2211', pedido: randomUUID(), versao: d.versao ?? (await abrir(u, id)).versao, ...d });

    beforeEach(async () => {
      quem = await banco.quemMexe();
      site = new SiteDaAnvisa([foraDoAr]);
      rotina = new AnvisaRotina(banco.db);
      rotina.buscar = site.buscar;
      (rotina as any).log = { log: () => undefined, warn: () => undefined, error: () => undefined };
      impressas = [];
      temImpressora = true;
      const etiquetas = { imprimirAvulsas: async (t: string, loja: string, e: string[][]) => (temImpressora ? !!impressas.push({ loja, etiquetas: e }) : false) } as any;
      servico = new RecolhidosService(banco.db, banco.auditoria, rotina, etiquetas);
      porta = new RecolhidosController(servico, null as any);
      itens = await banco.estoqueDoDesenho();
    });

    it('sem leitura nenhuma, a lista vazia não diz que nada foi recolhido', async () => {
      const l = await servico.lista(quem.gerente, quem.gerente.unidadeId!);
      expect(l).toMatchObject({ itens: [], faixa: null, podeGravar: true, leitura: { emDia: false, titulo: 'A lista da Anvisa ainda não foi lida', podeTentar: true, lendo: false } });
      expect(JSON.stringify(l)).not.toMatch(/nada/i);
    });

    it('os três do desenho, o que pede alguém primeiro, com o que sobra e o dia de cada compra', async () => {
      await chegaALista();
      const l = await servico.lista(quem.gerente, quem.gerente.unidadeId!);
      expect(l.leitura).toMatchObject({ emDia: true, titulo: 'Li a lista da Anvisa hoje, às 10:40', texto: 'Volto a ler amanhã.', podeTentar: false });
      expect(l.itens.map((i) => [i.nome, i.marca, i.disse, i.publicado, i.naLoja, i.comprado, i.situacaoNome])).toEqual([
        ['Pimenta-do-reino moída', 'Sabor da Serra', 'Recolhimento', '18/01/2027', 'Sobram 3 potes', 'Comprado em 10/11 e 08/12', 'Confira o lote'],
        ['Orégano', 'Campo Fino', 'Recolhimento', '16/12/2026', 'Sobram 3 pacotes', 'Comprado em 01/12', 'Confira o lote'],
        ['Leite de coco', 'Praia Mansa', 'Recolhimento', '02/12/2026', 'Não sobrou', 'Comprado em 22/09', 'Já tinha acabado'],
      ]);
      expect(l.faixa).toEqual({ tom: 'crit', titulo: 'Separe 2 produtos', texto: 'Pimenta-do-reino moída Sabor da Serra e orégano Campo Fino. A lista da Anvisa não traz o lote: confira na embalagem.' });
    });

    it('a gaveta: o que a Anvisa disse, a compra, os pratos que levam e o que fazer', async () => {
      const ficha = async (nome: string, ...linhas: Record<string, unknown>[]): Promise<string> => {
        const id = await banco.novo('ficha_tecnica', { tenant_id: T, nome });
        for (const l of linhas) await banco.novo('ficha_ingrediente', { tenant_id: T, ficha_id: id, insumo_nome: 'x', quantidade: 1, ...l });
        return id;
      };
      const molho = await ficha('Molho picante', { item_id: itens.pimenta });
      const bacon = await ficha('X-bacon especial', { sub_ficha_id: molho });
      const batata = await ficha('Batata com queijo', { item_id: itens.pimenta });
      const xbacon = await banco.produto('X-bacon especial', { ficha: bacon });
      await banco.produto('Batata com queijo', { ficha: batata });
      await banco.produto('Sachê de pimenta', { item: itens.pimenta });
      const fora = await banco.produto('Prato apagado', { ficha: batata });
      await q(`update produto set deleted_at = now() where id = $1`, [fora]);
      await banco.produto('Suco', {});
      const grupo = await banco.novo('complemento_grupo', { tenant_id: T, produto_id: xbacon, nome: 'Extras', tipo: 'opcional' });
      await banco.novo('complemento_opcao', { tenant_id: T, grupo_id: grupo, nome: 'Pimenta extra', item_id: itens.pimenta });
      await banco.novo('produto_pausa_estoque', { id: randomUUID(), tenant_id: T, unidade_id: banco.centro.id, produto_id: xbacon, pausado: true, motivo: 'Tirado de venda: volta com o PIN' });
      await chegaALista();

      const g = await abrir(quem.gerente, await idDe(itens.pimenta));
      expect(g).toMatchObject({
        nome: 'Pimenta-do-reino moída', marca: 'Sabor da Serra', loja: { nome: 'Loja Centro' }, situacao: 'confira',
        topo: { tom: 'crit', titulo: 'Separe 3 potes e confira o lote', texto: 'Até lá, ninguém usa.' },
        anvisa: { quando: '18/01/2027', medida: 'Recolhimento', empresa: 'SABOR DA SERRA ALIMENTOS INVENTADOS', produtos: ['PIMENTA-DO-REINO MOÍDA, MARCA SABOR DA SERRA'] },
        compra: { de: 'Distribuidora Boa Mesa', em: '10/11/2026 (6 potes) e 08/12/2026 (6 potes)', sobra: '3 potes', lotes: null },
        onde: { pratos: [{ nome: 'Batata com queijo', fora: false }, { nome: 'Sachê de pimenta', fora: false }, { nome: 'X-bacon especial', fora: true }], complementos: ['Pimenta extra'] },
        conferencias: [], pode: { conferir: true, etiquetas: 3 },
      });
      expect(g.passos.map((p) => p.titulo)).toEqual(['Separar', 'Fotografar o lote', 'É o lote recolhido?', 'Não é?']);
      expect(g.anvisa.diario).toContain('publishFrom=18-01-2027&publishTo=18-01-2027');
      expect((await ondeVai(banco.db, T2, banco.centro.id, itens.pimenta)).pratos).toEqual([]);
    });

    it('conferir o lote: grava quem, quando e o código; o mesmo toque vale uma vez, e a tela velha volta com o de agora', async () => {
      await chegaALista();
      const id = await idDe(itens.oregano);
      const [pedido, versao] = [randomUUID(), (await abrir(quem.gerente, id)).versao];
      const r = await conferir(quem.gerente, id, { pedido, versao, lote: ' CF-2211 ', fotoRef: `https://exemplo.invalid/fotos/${T}/${randomUUID()}.jpg` });
      expect(r).toMatchObject({ feito: 'Guardado, com a hora e quem conferiu.', repetido: false, gaveta: { situacao: 'outro', topo: { titulo: 'O seu lote não está na lista' }, pode: { etiquetas: null }, passos: [] } });
      expect(r.gaveta.conferencias).toEqual([
        { id: expect.any(String), quando: '19/01/2027, às 10:40', quem: 'Gil Gerente', resposta: 'outro', respostaNome: 'Não está na resolução', lote: 'CF-2211', foto: expect.stringContaining(T) },
      ]);
      expect(await conferir(quem.gerente, id, { pedido, versao, lote: 'CF-2211' })).toMatchObject({ repetido: true });
      expect(await recusou(conferir(quem.gerente, id, { pedido, versao, lote: 'CF-9999' }))).toEqual([409, 'PEDIDO_USADO', expect.any(String)]);
      expect(await recusaDe(conferir(quem.gerente, id, { versao }), 'MUDOU')).toMatchObject({ details: { gaveta: { situacao: 'outro' } } });
      expect((await q(`select count(*)::int as n from alimentos_lote where tenant_id = $1`, [T]))[0].n).toBe(1);
      expect(await banco.trilhaDaqui('lote_conferido')).toEqual([{ detalhe: { lote: 'CF-2211', marca: 'Campo Fino', produto: 'Orégano', resposta: 'Não está na resolução' }, de: id, loja: banco.centro.id }]);
    });

    it('o lote recolhido fica separado, com o destino por conta do fabricante; o que não dá para ler, também', async () => {
      await chegaALista();
      const id = await idDe(itens.pimenta);
      expect(await recusou(conferir(quem.gerente, id, { resposta: 'recolhido', lote: undefined }))).toEqual([400, 'FALTA_O_LOTE', expect.any(String)]);
      expect(await recusou(conferir(quem.gerente, id, { lote: 'lote <b>' }))).toEqual([400, 'LOTE_INVALIDO', expect.any(String)]);
      const lido = await conferir(quem.gerente, id, { resposta: 'ilegivel', lote: undefined });
      expect(lido.gaveta).toMatchObject({ situacao: 'separado', topo: { titulo: 'Separado: não deu para ler o lote' }, pode: { conferir: true, etiquetas: 3 } });
      const r = await conferir(quem.presidente, id, { resposta: 'recolhido', lote: 'SS-10/26', versao: lido.gaveta.versao });
      expect(r.gaveta.topo).toMatchObject({ titulo: 'Separado: é um dos lotes recolhidos', texto: expect.stringMatching(/O destino quem diz é o fabricante\.$/) });
      expect(r.gaveta.conferencias.map((c) => c.lote)).toEqual(['SS-10/26', null]);
      // O estoque não mudou: nada sai sozinho.
      expect((await servico.lista(quem.gerente, quem.gerente.unidadeId!)).itens.find((i) => i.id === id)?.naLoja).toBe('Sobram 3 potes');
    });

    it('dois conferem ao mesmo tempo: um grava, e o outro recebe o que mudou', async () => {
      await chegaALista();
      const id = await idDe(itens.oregano);
      const { versao } = await abrir(quem.gerente, id);
      const r = await banco.aoMesmoTempo((c) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(T)]), [() => conferir(quem.gerente, id, { versao }), () => conferir(quem.presidente, id, { versao, resposta: 'recolhido', lote: 'CF-2309' })]);
      expect(codigos(r)).toEqual(['MUDOU', 'feito']);
      expect((await q(`select count(*)::int as n from alimentos_lote where tenant_id = $1`, [T]))[0].n).toBe(1);
    });

    it('a Anvisa publicou de novo, ou chegou mais do mesmo produto: o lote se confere outra vez', async () => {
      await chegaALista();
      const id = await idDe(itens.oregano);
      await conferir(quem.gerente, id);
      const amanha = AGORA.getTime() + DIA;
      jest.setSystemTime(new Date(amanha));
      await chegaALista(amanha, pimenta, coco, linha({ processo: '25351000222202612', produto: 'ORÉGANO, MARCA CAMPO FINO', dia: '01/20/2027 00:00:00', empresa: 'CAMPO FINO TEMPEROS INVENTADOS' }));
      const deNovo = await abrir(quem.gerente, id);
      expect(deNovo).toMatchObject({ situacao: 'confira', topo: { texto: 'A Anvisa publicou de novo depois da última conferência. Até lá, ninguém usa.' }, conferencias: [{ lote: 'CF-2211' }] });
      await conferir(quem.gerente, id, { versao: deNovo.versao });
      jest.setSystemTime(new Date(amanha + DIA));
      await banco.compra(itens.oregano, '2027-01-21', { quantidade: 2, marca: 'Campo Fino' });
      expect(await abrir(quem.gerente, id)).toMatchObject({ situacao: 'confira', topo: { texto: 'Chegou mais depois da última conferência. Até lá, ninguém usa.' } });
    });

    it('cada um vê o da loja dele: o de outra loja e o de outra empresa não existem para quem pede', async () => {
      await chegaALista();
      const id = await idDe(itens.pimenta);
      expect((await servico.lista(quem.gerenteDoNorte, quem.gerenteDoNorte.unidadeId!)).itens).toEqual([]);
      for (const fazer of [() => abrir(quem.gerenteDoNorte, id), () => conferir(quem.gerenteDoNorte, id, { versao: '0'.repeat(24) }), () => servico.imprimir(quem.gerenteDoNorte, quem.gerenteDoNorte.unidadeId!, id)])
        expect(await recusou(fazer())).toEqual([404, 'RECOLHIDO_NAO_ENCONTRADO', expect.any(String)]);
      expect(await recusou(servico.lista(quem.gerenteDoNorte, quem.gerenteDoNorte.unidadeId!, banco.centro.id))).toEqual([404, expect.any(String), expect.any(String)]);
      // O presidente alcança o aviso com outra loja no seletor.
      expect((await servico.abrir(quem.presidente, banco.norte.id, id)).loja.nome).toBe('Loja Centro');
      expect(await recusou(servico.abrir({ ...quem.presidente, tenantId: T2 } as AuthUser, null, id))).toEqual([expect.any(Number), expect.stringMatching(/RECOLHIDO_NAO_ENCONTRADO|SEM_LOJA/), expect.any(String)]);
      const suporte = { ...quem.gerente, categoria: 'suporte' } as unknown as AuthUser;
      expect((await abrir(suporte, id)).pode).toEqual({ conferir: false, etiquetas: null });
      for (const fazer of [() => conferir(suporte, id), () => servico.imprimir(suporte, suporte.unidadeId!, id), () => servico.lerAgora(suporte, suporte.unidadeId!)]) expect(await recusou(fazer())).toEqual([403, 'SO_LEITURA', expect.any(String)]);
    });

    it('as etiquetas "NÃO USAR": uma por pote que sobra, na impressora da loja; do que acabou, nenhuma', async () => {
      await chegaALista();
      const id = await idDe(itens.pimenta);
      expect(await servico.imprimir(quem.gerente, quem.gerente.unidadeId!, id)).toEqual({ feito: 'As 3 etiquetas foram para a impressora.', etiquetas: 3 });
      expect(impressas).toEqual([{ loja: banco.centro.id, etiquetas: Array(3).fill(['@BNÃO USAR', 'Pimenta-do-reino moída Sabor da Serra', 'Recolhido em 18/01/2027', 'Separado em 19/01/2027']) }]);
      expect(await porta.etiquetas(quem.gerente, quem.gerente.unidadeId!, id, { quantas: 1 })).toEqual({ feito: 'A etiqueta foi para a impressora.', etiquetas: 1 });
      temImpressora = false;
      expect(await recusou(servico.imprimir(quem.gerente, quem.gerente.unidadeId!, id))).toEqual([409, 'SEM_IMPRESSORA', 'Nenhuma impressora cadastrada nesta loja. O cadastro fica em Configurações › Impressoras e cupons.']);
      expect(await recusou(servico.imprimir(quem.gerente, quem.gerente.unidadeId!, await idDe(itens.coco)))).toEqual([409, 'NADA_SEPARADO', expect.any(String)]);
    });

    it('a lista não abriu hoje: a tela diz de quando é a última, e o botão lê de novo só quando pode', async () => {
      await chegaALista(AGORA.getTime() - DIA);
      site.passaAResponder(foraDoAr);
      await rotina.volta(Date.now(), T);
      const l = await servico.lista(quem.gerente, quem.gerente.unidadeId!);
      expect(l.leitura).toMatchObject({ emDia: false, titulo: 'A lista da Anvisa não abriu hoje', texto: 'A última leitura foi ontem, às 10:40, e tinha 3 avisos para você.', podeTentar: true });
      expect((await servico.lerAgora(quem.gerente, quem.gerente.unidadeId!)).feito).toBe('A última tentativa foi há pouco. Tente de novo daqui a 10 minutos.');
      site.passaAResponder(comALista(lista(pimenta, oregano, coco)));
      jest.setSystemTime(new Date(AGORA.getTime() + 11 * 60_000));
      const pedido = await servico.lerAgora(quem.gerente, quem.gerente.unidadeId!);
      expect(pedido.feito).toBe('Estou lendo a lista. Leva mais ou menos um minuto.');
      for (let n = 0; n < 100 && !(await servico.lista(quem.gerente, quem.gerente.unidadeId!)).leitura.emDia; n++) await new Promise((r) => setTimeout(r, 50));
      expect((await servico.lerAgora(quem.gerente, quem.gerente.unidadeId!)).feito).toBe('A lista de hoje já foi lida.');
      await q(`insert into alimentos_config (unidade_id, tenant_id, ler_anvisa) values ($1, $2, false)`, [banco.centro.id, T]);
      expect((await servico.lista(quem.gerente, quem.gerente.unidadeId!)).leitura).toMatchObject({ emDia: false, titulo: 'A leitura da lista da Anvisa está desligada', podeTentar: false });
      expect(await recusou(servico.lerAgora(quem.gerente, quem.gerente.unidadeId!))).toEqual([409, 'LEITURA_DESLIGADA', expect.any(String)]);
    });

    it('ligar a leitura numa loja: até comparar, a tela não diz que nada foi recolhido; e a lista se compara logo', async () => {
      await chegaALista(Date.now(), linha({ produto: 'FARINHA, MARCA NENHUMA DAQUI', processo: '25351000777202701', empresa: 'OUTRA INVENTADA' }));
      const pedidos: string[] = [];
      const ajustes = new AjustesDosAlimentosService(banco.db, banco.auditoria, { tentarDeNovo: async (t: string) => (pedidos.push(t), 'comparou') } as any);
      const mudar = async (lerAnvisa: boolean) =>
        ajustes.mudar(quem.presidente, null, { lojaId: banco.centro.id, versao: (await ajustes.ler(quem.presidente, null, banco.centro.id)).versao, lerAnvisa } as any);
      await mudar(false);
      expect([pedidos, (await q(`select count(*)::int as n from alimentos_cruzamento where tenant_id = $1`, [T]))[0].n]).toEqual([[], 1]);
      await mudar(true);
      expect(pedidos).toEqual([T]);
      expect((await servico.lista(quem.gerente, quem.gerente.unidadeId!)).leitura).toMatchObject({ emDia: false, titulo: 'A lista ainda não foi comparada com as suas compras' });
      await rotina.compararEmpresa(T);
      expect((await servico.lista(quem.gerente, quem.gerente.unidadeId!)).leitura).toMatchObject({ emDia: true, titulo: 'Nada do que a loja comprou foi recolhido', texto: 'Li a lista da Anvisa hoje, às 10:40. Volto a ler amanhã.' });
    });

    it('a foto do lote: guarda, propõe o código e a pessoa confirma; sem quem leia, no teto ou de outra loja', async () => {
      await chegaALista();
      const id = await idDe(itens.oregano);
      const [subiu, leu]: [string[], unknown[]] = [[], []];
      let escrito = 'ORÉGANO 10 g\nLOTE CF-2211 VAL 12/2027';
      let parado = false;
      const midia = { upload: async (t: string) => (subiu.push(t), { url: `https://exemplo.invalid/${t}/${randomUUID()}.jpg`, mime: 'image/jpeg' }) } as any;
      const graph = {
        ligacaoParaFoto: async () => ({ chave: 'inventada' }),
        analisar: async (_t: string, _l: unknown, _f: unknown, prazo: number, ler: (d: unknown) => unknown) => (leu.push(prazo), ler({ resultados: [{ transcricao: escrito }] })),
      } as any;
      const agentes = { parado: async () => parado, emNome: async (_a: string, _o: unknown, fn: () => unknown) => fn() } as any;
      const foto = { buffer: Buffer.from([0xff, 0xd8, 0xff]), mimetype: 'image/jpeg' } as any;
      const s = new LoteDaFotoService(servico, midia, graph, agentes);
      (s as any).log = { warn: () => undefined };
      expect(await s.ler(quem.gerente, quem.gerente.unidadeId!, id, foto)).toEqual({ fotoRef: expect.stringContaining(T), lote: 'CF-2211', texto: 'Li CF-2211. Confira na embalagem e compare com a resolução.' });
      expect((await q(`select count(*)::int as n from alimentos_lote where tenant_id = $1`, [T]))[0].n).toBe(0);
      escrito = 'INGREDIENTES: orégano';
      expect((await s.ler(quem.gerente, quem.gerente.unidadeId!, id, foto)).texto).toBe('A foto ficou guardada. Escreva o lote que está na embalagem.');
      parado = true;
      expect((await s.ler(quem.gerente, quem.gerente.unidadeId!, id, foto)).lote).toBeNull();
      expect((await new LoteDaFotoService(servico, midia).ler(quem.gerente, quem.gerente.unidadeId!, id, foto)).lote).toBeNull();
      expect([subiu.length, leu.length]).toEqual([4, 2]);
      parado = false;
      (s as any).hoje.set(T, { dia: '2027-01-19', lidas: LEITURAS_DO_LOTE_POR_DIA });
      expect((await s.ler(quem.gerente, quem.gerente.unidadeId!, id, foto)).lote).toBeNull();
      expect(leu).toHaveLength(2);
      expect(await recusou(s.ler(quem.gerenteDoNorte, quem.gerenteDoNorte.unidadeId!, id, foto))).toEqual([404, 'RECOLHIDO_NAO_ENCONTRADO', expect.any(String)]);
      expect(subiu).toHaveLength(5);
    });

    it('a porta confere campo a campo: o de fora volta com o nome, e nada é gravado', async () => {
      await chegaALista();
      const id = await idDe(itens.oregano);
      const bom = { resposta: 'outro', lote: 'CF-2211', versao: (await abrir(quem.gerente, id)).versao, pedido: randomUUID() };
      const recusados: [string, () => unknown][] = [
        ['motivo', () => porta.conferir(quem.gerente, quem.gerente.unidadeId!, id, { ...bom, motivo: 'x' })],
        ['resposta', () => porta.conferir(quem.gerente, quem.gerente.unidadeId!, id, { ...bom, resposta: 'talvez' })],
        ['lote', () => porta.conferir(quem.gerente, quem.gerente.unidadeId!, id, { ...bom, lote: 'x'.repeat(41) })],
        ['versao', () => porta.conferir(quem.gerente, quem.gerente.unidadeId!, id, { ...bom, versao: '' })],
        ['pedido', () => porta.conferir(quem.gerente, quem.gerente.unidadeId!, id, { ...bom, pedido: 'a' })],
        ['quantas', () => porta.etiquetas(quem.gerente, quem.gerente.unidadeId!, id, { quantas: 31 })],
        ['quantas', () => porta.etiquetas(quem.gerente, quem.gerente.unidadeId!, id, { quantas: '3' })],
        ['lojaId', () => porta.lista(quem.gerente, quem.gerente.unidadeId!, { lojaId: 'x' })],
        ['loja', () => porta.abrir(quem.gerente, quem.gerente.unidadeId!, id, { loja: 'x' })],
        ['dia', () => porta.lerAgora(quem.gerente, quem.gerente.unidadeId!, { dia: 'x' })],
      ];
      for (const [campo, fazer] of recusados) expect([campo, await recusou((async () => fazer())())]).toEqual([campo, [400, expect.any(String), expect.stringContaining(campo)]]);
      expect(await recusou((async () => porta.abrir(quem.gerente, quem.gerente.unidadeId!, 'nao-e-id', {}))())).toEqual([expect.any(Number), expect.any(String), expect.any(String)]);
      expect((await q(`select count(*)::int as n from alimentos_lote where tenant_id = $1`, [T]))[0].n).toBe(0);
      expect(await porta.conferir(quem.gerente, quem.gerente.unidadeId!, id, bom)).toMatchObject({ repetido: false });
    });

    it('quem só vê o Estoque abre a lista e a gaveta, sem nada para fazer nelas; com o "editar", ou com o checklist, confere', async () => {
      const com = (permissoes: object): AuthUser => ({ ...quem.gerente, permissoes }) as AuthUser;
      const [soVe, edita, faz] = [com({ estoque: { ver: true, criar: true } }), com({ estoque: { ver: true, editar: true } }), com({ checklist: true })];
      const daLoja = (u: AuthUser) => servico.lista(u, u.unidadeId!);
      expect([(await daLoja(soVe)).leitura.podeTentar, (await daLoja(edita)).leitura.podeTentar, (await daLoja(faz)).leitura.podeTentar]).toEqual([false, true, true]);
      await chegaALista();
      const id = await idDe(itens.pimenta);
      expect([(await daLoja(soVe)).podeGravar, (await abrir(soVe, id)).pode]).toEqual([false, { conferir: false, etiquetas: null }]);
      for (const u of [edita, faz]) expect([(await daLoja(u)).podeGravar, (await abrir(u, id)).pode]).toEqual([true, { conferir: true, etiquetas: 3 }]);
      for (const fazer of [
        () => conferir(soVe, id), () => servico.imprimir(soVe, soVe.unidadeId!, id), () => servico.lerAgora(soVe, soVe.unidadeId!),
        () => new LoteDaFotoService(servico, null as any).ler(soVe, soVe.unidadeId!, id, undefined),
      ])
        expect(await recusou(fazer())).toEqual([403, 'SO_LEITURA', expect.stringContaining('só vê os recolhidos')]);
      expect([(await q(`select count(*)::int as n from alimentos_lote where tenant_id = $1`, [T]))[0].n, impressas]).toEqual([0, []]);
      expect(await conferir(edita, id)).toMatchObject({ repetido: false });
    });

    it('com a peça desligada, nenhuma porta responde', async () => {
      await chegaALista();
      const id = await idDe(itens.pimenta);
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      try {
        for (const fazer of [
          () => servico.lista(quem.presidente, null), () => abrir(quem.presidente, id), () => conferir(quem.presidente, id, { versao: '0'.repeat(24) }), () => servico.imprimir(quem.presidente, null, id),
          () => servico.lerAgora(quem.presidente, null), () => new LoteDaFotoService(servico, null as any).ler(quem.presidente, null, id, undefined),
        ])
          expect(await recusou(fazer())).toEqual([409, 'ALIMENTOS_INDISPONIVEL', expect.any(String)]);
      } finally {
        process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      }
    });
  });
}
