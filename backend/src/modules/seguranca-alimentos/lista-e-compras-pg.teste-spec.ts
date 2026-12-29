import { AnvisaRotina, LENDO_ATE_MIN, MINUTOS_PELO_BOTAO } from './anvisa.rotina';
import { ENDERECO_DA_LISTA } from './anvisa-csv';
import { AGORA, HOJE, type BancoDosAlimentos } from './banco-dos-alimentos.teste-spec';
import { lerProdutosNaLoja } from './compras-da-loja.leitura';
import { comALista, DO_DESENHO, foraDoAr, linha, lista, paginaDeErro, semNovidade, SiteDaAnvisa } from './lista-da-anvisa.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LISTA DA ANVISA E AS COMPRAS no banco de verdade: a leitura uma vez por dia, a lista que não abre, o que a loja comprou e o que resta de cada
// compra. O site é de mentira, e nenhum produto, marca ou processo daqui existe.

const HORA = 3_600_000;
const DIA = 24 * HORA;

export function provaDaListaEDasCompras(banco: BancoDosAlimentos): void {
  const { q, T, T2 } = banco;
  const { pimenta, oregano, coco } = DO_DESENHO;

  /** Hoje, 05:50 em São Paulo. */
  const CEDO = AGORA.getTime() - 5 * HORA + 10 * 60_000;
  const avisos = (t = T): Promise<string[]> =>
    q(`select i.nome, u.nome as loja, r.marca, r.processo from alimentos_recolhido r join item_estoque i on i.id = r.item_id join unidade u on u.id = r.unidade_id
        where r.tenant_id = $1 order by i.nome, u.nome, r.processo`, [t]).then((l: any[]) => l.map((x) => `${x.nome} · ${x.marca} · ${x.loja} · ${x.processo.slice(5, 11)}`));
  const ms = (coluna: string) => `(extract(epoch from ${coluna}) * 1000)::float8`;
  const leitura = () => q(`select ${ms('tentou_em')} as tentou, ${ms('leu_em')} as leu, registros, avisos, erro, etag from anvisa_leitura where id = 1`).then((l: any[]) => l[0]);
  const comparada = (t = T) => q(`select ${ms('fez_em')} as fez, ${ms('lista_em')} as lista from alimentos_cruzamento where tenant_id = $1`, [t]).then((l: any[]) => l[0] ?? null);
  const doDesenho = () => banco.estoqueDoDesenho();

  describe('a lista da Anvisa, uma vez por dia', () => {
    let site: SiteDaAnvisa;
    let rotina: AnvisaRotina;
    let dito: string[] = [];
    const montar = (db: any = banco.db): AnvisaRotina => {
      const r = new AnvisaRotina(db);
      r.buscar = site.buscar;
      (r as any).log = { log: () => undefined, warn: (t: string) => dito.push(t), error: (t: string) => dito.push(t) };
      return r;
    };
    beforeEach(() => {
      dito = [];
      site = new SiteDaAnvisa([comALista(lista(pimenta, oregano, coco), { etag: '"um"', 'last-modified': 'Tue, 19 Jan 2027 06:00:00 GMT' })]);
      rotina = montar();
    });

    it('lê a lista, guarda só o recolhimento de alimento e acha os três produtos que a loja comprou', async () => {
      await doDesenho();
      expect([await rotina.volta(CEDO, T), dito]).toEqual([{ leitura: 'leu', comparadas: { empresas: 1, novos: 3, falharam: 0 } }, []]);
      expect(site.pedidos).toEqual([{ url: ENDERECO_DA_LISTA, cabecalhos: {} }]);
      expect(await avisos()).toEqual(['Leite de coco · Praia Mansa · Loja Centro · 000333', 'Orégano · Campo Fino · Loja Centro · 000222', 'Pimenta-do-reino moída · Sabor da Serra · Loja Centro · 000111']);
      expect(await leitura()).toMatchObject({ registros: 3, avisos: 3, erro: null, etag: '"um"', leu: CEDO, tentou: CEDO });
      expect(await comparada()).toEqual({ fez: CEDO, lista: CEDO });
      const [p] = await q(`select textos, empresa, medida, risco, to_char(publicado_em, 'YYYY-MM-DD') as dia from alimentos_recolhido where tenant_id = $1 and processo like '%111%'`, [T]);
      expect(p).toEqual({
        textos: ['PIMENTA-DO-REINO MOÍDA, MARCA SABOR DA SERRA'], empresa: 'SABOR DA SERRA ALIMENTOS INVENTADOS', medida: 'Proibição: Recolhimento: Comercialização. Distribuição. Uso.',
        risco: 'Risco I', dia: '2027-01-18',
      });
    });

    it('a mesma lista lida duas vezes não repete o aviso, e no mesmo dia ninguém pede de novo', async () => {
      await doDesenho();
      await rotina.volta(CEDO, T);
      const antes = await q(`select id, achado_em from alimentos_recolhido where tenant_id = $1 order by id`, [T]);
      expect(await rotina.volta(CEDO + HORA, T)).toEqual({ leitura: 'ja_tentou', comparadas: { empresas: 0, novos: 0, falharam: 0 } });
      expect(site.pedidos).toHaveLength(1);
      // No dia seguinte a lista é a mesma: o site só diz que nada mudou, e as compras de ontem para hoje se comparam assim mesmo.
      site.passaAResponder(semNovidade);
      const s = await banco.insumo('Pimenta moída Sabor da Serra');
      await banco.compra(s, HOJE);
      expect(await rotina.volta(CEDO + DIA, T)).toEqual({ leitura: 'nada_novo', comparadas: { empresas: 1, novos: 1, falharam: 0 } });
      expect(site.pedidos[1].cabecalhos).toEqual({ 'If-None-Match': '"um"', 'If-Modified-Since': 'Tue, 19 Jan 2027 06:00:00 GMT' });
      expect(await leitura()).toMatchObject({ registros: 3, leu: CEDO + DIA });
      expect((await q(`select id, achado_em from alimentos_recolhido where tenant_id = $1 order by id`, [T])).filter((x: any) => antes.some((a: any) => a.id === x.id))).toEqual(antes);
    });

    it('dois processos na mesma hora: um lê a lista, e o outro acha a vez dada', async () => {
      await doDesenho();
      let soltar = () => undefined as void;
      site.porta = new Promise((r) => (soltar = r));
      const primeiro = rotina.volta(CEDO, T);
      while (!site.pedidos.length) await new Promise((r) => setTimeout(r, 10));
      expect((await montar().volta(CEDO, T)).leitura).toBe('ja_tentou');
      soltar();
      expect((await primeiro).leitura).toBe('leu');
      expect(site.pedidos).toHaveLength(1);
    });

    it('a que não abriu, a cortada, a vazia, a página de erro e a que encolheu deixam tudo como estava, com o motivo; em três horas tenta de novo', async () => {
      await doDesenho();
      const boa = lista(pimenta, oregano, coco, ...Array.from({ length: 7 }, (_, i) => linha({ processo: `2535100044${i}202701`, produto: `BISCOITO ${'ABCDEFG'[i]} MARCA INVENTADA` })));
      site.passaAResponder(comALista(boa));
      await rotina.volta(CEDO, T);
      const casos: [() => Response, string][] = [
        [foraDoAr, 'o site respondeu 503'],
        [comALista(boa.slice(0, -30), { 'content-length': String(boa.length) }), 'a lista veio cortada'],
        [comALista(''), 'a lista veio vazia'],
        [paginaDeErro, 'a lista não veio no formato de sempre'],
        [comALista(lista(pimenta)), 'a lista veio muito menor que a última'],
      ];
      let em = CEDO + DIA;
      for (const [resposta, motivo] of casos) {
        site.passaAResponder(resposta);
        expect((await rotina.volta(em, T)).leitura).toBe('falhou');
        expect(await leitura()).toMatchObject({ erro: motivo, leu: CEDO, tentou: em, registros: 10, avisos: 10 });
        expect((await rotina.volta(em + HORA, T)).leitura).toBe('ja_tentou');
        em += 3 * HORA;
      }
      expect(await q(`select count(*)::int as n from anvisa_aviso`)).toEqual([{ n: 10 }]);
      expect(await avisos()).toHaveLength(3);
      // As compras se comparam de manhã com a lista que há, e o carimbo diz qual foi.
      expect(await comparada()).toEqual({ fez: CEDO + DIA, lista: CEDO });
      // Uma semana encolhida é a lista nova.
      expect((await rotina.volta(CEDO + 8 * DIA, T)).leitura).toBe('leu');
      expect(await leitura()).toMatchObject({ erro: null, registros: 1, avisos: 1 });
    });

    it('o aviso que a Anvisa tirou da lista sai dela, e o que a loja já viu fica', async () => {
      await doDesenho();
      await rotina.volta(CEDO, T);
      site.passaAResponder(comALista(lista(pimenta, oregano, linha({ processo: '25351000555202701', produto: 'BISCOITO MARCA INVENTADA' }))));
      await rotina.volta(CEDO + DIA, T);
      expect(await q(`select produto from anvisa_aviso order by produto`)).toEqual([{ produto: 'BISCOITO MARCA INVENTADA' }, { produto: 'ORÉGANO, MARCA CAMPO FINO' }, { produto: 'PIMENTA-DO-REINO MOÍDA, MARCA SABOR DA SERRA' }]);
      expect(await avisos()).toHaveLength(3);
    });

    it('publicada de novo no mesmo processo, o aviso é o mesmo, com a data nova e os dois textos', async () => {
      await doDesenho();
      await rotina.volta(CEDO, T);
      const [antes] = await q(`select id from alimentos_recolhido where tenant_id = $1 and processo like '%222%'`, [T]);
      site.passaAResponder(comALista(lista(pimenta, linha({ processo: '25351000222202612', produto: 'ORÉGANO 10 G, MARCA CAMPO FINO', dia: '01/19/2027 00:00:00', empresa: 'OUTRA RAZÃO' }), coco)));
      expect((await rotina.volta(CEDO + DIA, T)).comparadas.novos).toBe(0);
      const [depois] = await q(`select id, textos, empresa, to_char(publicado_em, 'YYYY-MM-DD') as dia from alimentos_recolhido where tenant_id = $1 and processo like '%222%'`, [T]);
      expect(depois).toEqual({ id: antes.id, textos: ['ORÉGANO 10 G, MARCA CAMPO FINO', 'ORÉGANO, MARCA CAMPO FINO'], empresa: 'OUTRA RAZÃO', dia: '2027-01-19' });
    });

    it('dois recolhimentos do mesmo produto são dois avisos', async () => {
      await doDesenho();
      site.passaAResponder(comALista(lista(pimenta, linha({ processo: '25351000777202701', dia: '01/10/2027 00:00:00' }))));
      await rotina.volta(CEDO, T);
      expect((await avisos()).map((a) => a.split(' · ')[3])).toEqual(['000111', '000777']);
    });

    it('cada empresa e cada loja só com o que comprou; a compra sem loja conta para todas, a não ser que o produto seja de uma', async () => {
      const d = await doDesenho();
      await banco.compra(d.pimenta, '2026-12-20', { loja: banco.norte });
      await banco.compra(d.coco, '2026-10-01', { loja: null });
      const soDoNorte = await banco.novo('item_estoque', { tenant_id: T, unidade_id: banco.norte.id, nome: 'Orégano Campo Fino', unidade_medida: 'UN' });
      await banco.compra(soDoNorte, '2026-12-10', { loja: null });
      const deOutra = await banco.insumo('Pimenta-do-reino moída', { t: T2, marcas: ['Outra Marca'] });
      await banco.compra(deOutra, '2026-12-08', { t: T2, loja: null });
      await rotina.volta(CEDO, T);
      await rotina.volta(CEDO, T2);
      expect(await avisos()).toEqual([
        'Leite de coco · Praia Mansa · Loja Centro · 000333', 'Leite de coco · Praia Mansa · Loja Norte · 000333', 'Orégano · Campo Fino · Loja Centro · 000222',
        'Orégano Campo Fino · CAMPO FINO · Loja Norte · 000222', 'Pimenta-do-reino moída · Sabor da Serra · Loja Centro · 000111', 'Pimenta-do-reino moída · Sabor da Serra · Loja Norte · 000111',
      ]);
      expect(await avisos(T2)).toEqual([]);
      expect(site.pedidos).toHaveLength(1);
    });

    it('a loja que desligou não recebe aviso; com todas desligadas a lista nem é baixada, e ligar compara na hora', async () => {
      await doDesenho();
      for (const l of [banco.centro, banco.norte]) await banco.novo('alimentos_config', { tenant_id: T, unidade_id: l.id, ler_anvisa: false });
      expect(await rotina.volta(CEDO, T)).toEqual({ leitura: 'ninguem_le', comparadas: { empresas: 0, novos: 0, falharam: 0 } });
      expect(site.pedidos).toEqual([]);
      await q(`update alimentos_config set ler_anvisa = true where unidade_id = $1`, [banco.norte.id]);
      await rotina.volta(CEDO, T);
      expect(await avisos()).toEqual([]);
      await q(`update alimentos_config set ler_anvisa = true where unidade_id = $1`, [banco.centro.id]);
      await q(`delete from alimentos_cruzamento where tenant_id = $1`, [T]);
      expect(await rotina.compararEmpresa(T, CEDO + HORA)).toEqual({ empresas: 1, novos: 3, falharam: 0 });
    });

    it('a empresa que falhou não para a outra e se refaz na volta seguinte, sem baixar a lista de novo', async () => {
      await doDesenho();
      await rotina.volta(CEDO, T2);
      const quebrada = montar(banco.queFalha('insert into alimentos_recolhido'));
      expect((await quebrada.volta(CEDO + HORA, T)).comparadas).toEqual({ empresas: 0, novos: 0, falharam: 1 });
      expect(await comparada()).toBeNull();
      expect(await avisos()).toEqual([]);
      expect(await rotina.volta(CEDO + 2 * HORA, T)).toEqual({ leitura: 'ja_tentou', comparadas: { empresas: 1, novos: 3, falharam: 0 } });
      expect(site.pedidos).toHaveLength(1);
    });

    it('o botão lê por trás, uma vez só, e diz para esperar quando a última tentativa foi há pouco', async () => {
      await doDesenho();
      site.passaAResponder(foraDoAr, comALista(lista(pimenta, oregano, coco)));
      await rotina.volta(CEDO, T);
      const MIN = 60_000;
      expect(await rotina.tentarDeNovo(T, CEDO + (MINUTOS_PELO_BOTAO - 1) * MIN)).toBe('espere');
      let soltar = () => undefined as void;
      site.porta = new Promise((r) => (soltar = r));
      const em = CEDO + MINUTOS_PELO_BOTAO * MIN;
      expect(await rotina.tentarDeNovo(T, em)).toBe('lendo');
      expect(await rotina.tentarDeNovo(T, em + MIN)).toBe('lendo');
      soltar();
      for (let i = 0; i < 400 && !(await comparada()); i++) await new Promise((r) => setTimeout(r, 25));
      expect(await avisos()).toHaveLength(3);
      expect(await rotina.tentarDeNovo(T, em + LENDO_ATE_MIN * MIN)).toBe('espere');
      expect(site.pedidos).toHaveLength(2);
    });

    it('desligada, a rotina não olha o banco nem a rede', async () => {
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      try {
        await montar({ execute: () => Promise.reject(new Error('leu o banco')) }).rodar();
      } finally {
        process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      }
      expect(site.pedidos).toEqual([]);
    });
  });

  describe('o que a loja comprou e o que resta', () => {
    const ler = async (item: string, loja = banco.centro, sozinha = false) => (await lerProdutosNaLoja(banco.db, T, { id: loja.id, sozinha }, [item], '2026-01-19')).get(item)!;

    it('a compra com o lote, a bonificação sem preço e o mesmo produto em duas linhas do recebimento, que é uma compra só', async () => {
      const { pimenta: p } = await doDesenho();
      expect(await ler(p)).toMatchObject({
        nome: 'Pimenta-do-reino moída', marcas: ['Sabor da Serra'], unidade: 'pote', vivo: true, saldo: 3,
        compras: [
          { dia: '2026-11-10', quantidade: 6, fornecedor: 'Distribuidora Boa Mesa', lotes: [{ codigo: null, sobra: 0 }] },
          { dia: '2026-12-08', quantidade: 6, fornecedor: 'Distribuidora Boa Mesa', lotes: [{ codigo: null, sobra: 3 }] },
        ],
      });
      const brinde = await banco.insumo('Orégano de brinde');
      await banco.compra(brinde, '2026-12-01', { custo: 0, quantidade: 1 });
      expect((await ler(brinde)).compras).toEqual([{ dia: '2026-12-01', quantidade: 1, marca: null, fornecedor: null, lotes: null }]);

      const fornecedor = await banco.novo('fornecedor', { tenant_id: T, nome: 'Atacado Central' });
      const nota = await banco.novo('recebimento', { tenant_id: T, unidade_id: banco.centro.id, fornecedor_id: fornecedor, data: '2026-12-05', status: 'conferido' });
      for (const n of [2, 3]) {
        const linhaDaNota = await banco.novo('recebimento_item', { tenant_id: T, recebimento_id: nota, item_id: brinde, qtd_recebida: n });
        await banco.novo('movimento_estoque', { tenant_id: T, unidade_id: banco.centro.id, item_id: brinde, tipo: 'entrada', motivo: 'recebimento', quantidade: n, data: '2026-12-05', ref_tipo: 'recebimento_item', ref_id: linhaDaNota });
        await banco.novo('lote', { tenant_id: T, unidade_id: banco.centro.id, item_id: brinde, recebimento_id: nota, quantidade: n, entrada: '2026-12-05', codigo: `L${n}` });
      }
      expect((await ler(brinde)).compras[1]).toEqual({ dia: '2026-12-05', quantidade: 5, marca: null, fornecedor: 'Atacado Central', lotes: [{ codigo: 'L2', sobra: 2 }, { codigo: 'L3', sobra: 3 }] });
    });

    it('a compra corrigida vale pela de agora, com a marca e o fornecedor da origem; a desfeita não conta', async () => {
      const item = await banco.insumo('Orégano');
      const c = await banco.compra(item, '2026-12-01', { quantidade: 24, marca: 'Campo Fino', fornecedor: 'Atacado Central' });
      const estorno = (entrada: string, quantidade: number) =>
        banco.novo('movimento_estoque', { tenant_id: T, unidade_id: banco.centro.id, item_id: item, tipo: 'entrada', motivo: 'correção', quantidade: -quantidade, data: '2026-12-01', ref_tipo: 'correcao_estorno', ref_id: entrada, corrige_id: c.entrada });
      await estorno(c.entrada, 24);
      expect((await ler(item)).compras).toEqual([]);
      const nova = await banco.novo('movimento_estoque', { tenant_id: T, unidade_id: banco.centro.id, item_id: item, tipo: 'entrada', motivo: 'embalagem errada', quantidade: 4, data: '2026-12-01', ref_tipo: 'correcao', ref_id: c.entrada, corrige_id: c.entrada });
      expect(await ler(item)).toMatchObject({ saldo: 4, compras: [{ dia: '2026-12-01', quantidade: 4, marca: 'Campo Fino', fornecedor: 'Atacado Central' }] });
      await estorno(nova, 4);
      expect((await ler(item)).compras).toEqual([]);
    });

    it('a compra sem loja aparece em cada loja, com o saldo sem loja junto; numa loja única, o que ficou sem loja é dela', async () => {
      const item = await banco.insumo('Orégano', { marcas: ['Campo Fino'] });
      await banco.compra(item, '2026-12-01', { loja: null, quantidade: 5 });
      expect(await ler(item)).toMatchObject({ saldo: 5, compras: [{ quantidade: 5 }] });
      expect(await ler(item, banco.norte)).toMatchObject({ saldo: 5, compras: [{ quantidade: 5 }] });
      const outro = await banco.insumo('Páprica');
      await banco.compra(outro, '2026-12-01', { quantidade: 5 });
      await banco.uso(outro, 2, { loja: null });
      expect((await ler(outro)).saldo).toBe(5);
      expect((await ler(outro, banco.centro, true)).saldo).toBe(3);
      expect((await ler(outro, banco.norte)).compras).toEqual([]);
    });

    it('o que não é compra, ou é de outra empresa, não entra', async () => {
      const item = await banco.insumo('Orégano');
      for (const motivo of ['producao', 'ajuste']) await banco.novo('movimento_estoque', { tenant_id: T, unidade_id: banco.centro.id, item_id: item, tipo: 'entrada', motivo, quantidade: 9, data: '2026-12-01' });
      await banco.compra(item, '2025-12-01', { quantidade: 1 });
      expect(await ler(item)).toMatchObject({ saldo: 19, compras: [] });
      const deOutra = await banco.insumo('Orégano', { t: T2 });
      await banco.compra(deOutra, '2026-12-01', { t: T2, loja: null });
      expect((await lerProdutosNaLoja(banco.db, T, { id: banco.centro.id, sozinha: true }, [deOutra], '2026-01-19')).size).toBe(0);
    });
  });
}
