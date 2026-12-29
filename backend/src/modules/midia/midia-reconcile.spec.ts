import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { MidiaService } from './midia.service';
import { MidiaReconcileProcessor, PADRAO_DA_MIDIA_LOCAL } from './midia-reconcile.processor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FILA DA RÉPLICA DAS IMAGENS DO CATÁLOGO NÃO TRANCA (V84). O servidor da loja guarda a foto no disco e este processo a
// sobe para a nuvem. O lote eram 25 linhas QUAISQUER que não fossem do storage, e o que não era arquivo local era pulado
// no laço: a imagem com endereço de fora (catálogo importado — 68 produtos na nuvem em 16/11/2026) ocupava o lote todo a
// cada ciclo, e a foto enviada pela loja nunca subia. Postgres real.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('midia-reconcile.spec: sem TEST_PG_URL — PULADO');

const STORAGE = 'https://x.supabase.co/storage/v1/object/public/midia';
const local = (t: string, arq = randomUUID()) => `http://localhost:4000/api/v1/publico/midia/${t}/${arq}.jpg`;
const deFora = (n: number) => `https://storage.googleapis.com/catalogo-de-outro-sistema/produtos/foto-${n}.jpg`;

descrever('a réplica das imagens do catálogo (Postgres)', () => {
  jest.setTimeout(60_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  const antes = process.env.EDGE_MODE;

  /** Uma empresa nova, o serviço de mídia com a réplica de mentira e o processo como se fosse o servidor da loja. */
  async function montar(replicar: (ref: string) => Promise<string | null>, comoLoja = true) {
    const T = randomUUID();
    empresas.push(T);
    await q(`insert into empresa (id, nome) values ($1, 'teste réplica da mídia')`, [T]);
    const midia = new MidiaService();
    const pedidos: string[] = [];
    (midia as any).temCloud = () => true;
    (midia as any).replicarViaNuvem = async (ref: string) => {
      pedidos.push(ref);
      return replicar(ref);
    };
    if (comoLoja) process.env.EDGE_MODE = 'true';
    else delete process.env.EDGE_MODE;
    const proc = new MidiaReconcileProcessor(db, midia);
    (proc as any).logger = { log: () => undefined, warn: () => undefined };
    const produto = async (id: string, nome: string, ref: string | null) =>
      q(`insert into produto (id, tenant_id, nome, imagem_ref) values ($1, $2, $3, $4)`, [id, T, nome, ref]);
    const refs = async () => (await q(`select nome, imagem_ref from produto where tenant_id = $1 order by id`, [T])).map((x) => [x.nome, x.imagem_ref]);
    return { T, proc, pedidos, produto, refs };
  }

  afterAll(async () => {
    for (const T of empresas) {
      for (const tab of ['produto', 'categoria_produto', 'opcao', 'cardapio_config', 'cozinha_medida', 'manutencao_registro', 'aparelho', 'destilado_entrada', 'recebimento_item', 'recebimento', 'compra_item', 'compra_lista', 'item_estoque']) await q(`delete from ${tab} where tenant_id = $1`, [T]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    }
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    await pool.end();
  });

  it('30 imagens com endereço de fora na frente não seguram as fotos locais: sobem no MESMO ciclo', async () => {
    const m = await montar(async (ref) => `${STORAGE}/t/${ref.split('/').pop()}`);
    const ids = Array.from({ length: 36 }, () => randomUUID()).sort();
    for (let i = 0; i < 30; i++) await m.produto(ids[i], `fora ${i}`, deFora(i));
    const locais = [local(m.T), local(m.T), local(m.T)];
    for (let i = 0; i < 3; i++) await m.produto(ids[30 + i], `local ${i}`, locais[i]);
    await m.produto(ids[33], 'já na nuvem', `${STORAGE}/t/ja.jpg`);
    await m.produto(ids[34], 'sem imagem', null);
    await m.produto(ids[35], 'vazio', '');
    await m.proc.reconciliar([m.T]);
    // Só as três locais foram pedidas — as de fora, a da nuvem e as vazias nem entram no lote.
    expect(m.pedidos.sort()).toEqual([...locais].sort());
    const depois = await m.refs();
    expect(depois.filter(([n]) => String(n).startsWith('local')).every(([, r]) => String(r).startsWith(STORAGE))).toBe(true);
    expect(depois.filter(([n]) => String(n).startsWith('fora')).map(([, r]) => r)).toEqual(Array.from({ length: 30 }, (_, i) => deFora(i)));
  });

  it('o arquivo que sumiu não fica na frente da fila: o lote anda em rodízio e volta nele depois', async () => {
    const sumidos = new Set<string>();
    const m = await montar(async (ref) => (sumidos.has(ref) ? null : `${STORAGE}/t/${ref.split('/').pop()}`));
    const ids = Array.from({ length: 5 }, () => randomUUID()).sort();
    const refsLocais = ids.map(() => local(m.T));
    sumidos.add(refsLocais[0]);
    sumidos.add(refsLocais[1]);
    for (let i = 0; i < 5; i++) await m.produto(ids[i], `p${i}`, refsLocais[i]);
    m.proc.lote = 2;
    await m.proc.reconciliar([m.T]); // p0 e p1: sumiram
    await m.proc.reconciliar([m.T]); // p2 e p3: sobem
    await m.proc.reconciliar([m.T]); // p4: sobe; a página curta recomeça
    expect(m.pedidos).toEqual(refsLocais);
    expect((await m.refs()).map(([, r]) => String(r).startsWith(STORAGE))).toEqual([false, false, true, true, true]);
    // O rodízio volta nos dois que faltam (a internet pode ter voltado, o arquivo pode ter reaparecido).
    sumidos.delete(refsLocais[0]);
    m.pedidos.length = 0;
    await m.proc.reconciliar([m.T]);
    expect(m.pedidos).toEqual([refsLocais[0], refsLocais[1]]);
    expect((await m.refs()).map(([, r]) => String(r).startsWith(STORAGE))).toEqual([true, false, true, true, true]);
  });

  it('quem trocou a foto enquanto a antiga subia não perde a nova', async () => {
    const id = randomUUID();
    let T = '';
    const m = await montar(async (ref) => {
      await q(`update produto set imagem_ref = $2 where id = $1`, [id, `${STORAGE}/t/foto-nova.jpg`]);
      return `${STORAGE}/t/${ref.split('/').pop()}`;
    });
    T = m.T;
    await m.produto(id, 'trocado', local(T));
    await m.proc.reconciliar([T]);
    expect(await m.refs()).toEqual([['trocado', `${STORAGE}/t/foto-nova.jpg`]]);
  });

  it('a foto do visor de uma medida da cozinha também sobe: muda só o endereço dela, com o carimbo que a leva à nuvem', async () => {
    const m = await montar(async (ref) => `${STORAGE}/t/${ref.split('/').pop()}`);
    const [comFoto, semFoto] = [randomUUID(), randomUUID()].sort();
    const foto = local(m.T);
    for (const [id, ref] of [[comFoto, foto], [semFoto, null]])
      await q(
        `insert into cozinha_medida (id, tenant_id, unidade_id, valor, medido_em, foto_ref, updated_at) values ($1, $2, $3, 3.8, '2027-01-19T13:40:00Z', $4, '2027-01-19T13:40:00Z')`,
        [id, m.T, randomUUID(), ref],
      );
    await m.proc.reconciliar([m.T]);
    expect(m.pedidos).toEqual([foto]);
    expect(await q(`select id, valor::float8 as valor, foto_ref, updated_at <> '2027-01-19T13:40:00Z' as carimbada from cozinha_medida where tenant_id = $1 order by id`, [m.T])).toEqual([
      { id: comFoto, valor: 3.8, foto_ref: `${STORAGE}/t/${foto.split('/').pop()}`, carimbada: true },
      { id: semFoto, valor: 3.8, foto_ref: null, carimbada: false },
    ]);
  });

  it('as fotos da manutenção também sobem: a do que foi feito e a da etiqueta do aparelho, e mais nada da linha muda', async () => {
    const m = await montar(async (ref) => `${STORAGE}/t/${ref.split('/').pop()}`);
    const [feito, aparelho, loja] = [randomUUID(), randomUUID(), randomUUID()];
    const [doFeito, daEtiqueta] = [local(m.T), local(m.T)];
    await q(
      `insert into manutencao_registro (id, tenant_id, unidade_id, servico_id, tipo, dia, quem_fez, valor_centavos, foto_ref, em, updated_at)
       values ($1, $2, $3, $4, 'feito', '2027-01-19', 'Duto Limpo', 28000, $5, '2027-01-19T13:40:00Z', '2027-01-19T13:40:00Z')`,
      [feito, m.T, loja, randomUUID(), doFeito],
    );
    await q(`insert into aparelho (id, tenant_id, unidade_id, nome, tipo, etiqueta_ref, updated_at) values ($1, $2, $3, 'Geladeira', 'refrigerado', $4, '2027-01-19T13:40:00Z')`, [aparelho, m.T, loja, daEtiqueta]);
    await m.proc.reconciliar([m.T]);
    expect(m.pedidos).toEqual([doFeito, daEtiqueta]);
    const naNuvem = (ref: string) => `${STORAGE}/t/${ref.split('/').pop()}`;
    expect(await q(`select tipo, dia::text as dia, quem_fez, valor_centavos, foto_ref, em = '2027-01-19T13:40:00Z' as na_hora, updated_at <> em as carimbada from manutencao_registro where id = $1`, [feito])).toEqual([
      { tipo: 'feito', dia: '2027-01-19', quem_fez: 'Duto Limpo', valor_centavos: 28000, foto_ref: naNuvem(doFeito), na_hora: true, carimbada: true },
    ]);
    expect(await q(`select nome, tipo, etiqueta_ref from aparelho where id = $1`, [aparelho])).toEqual([{ nome: 'Geladeira', tipo: 'refrigerado', etiqueta_ref: naNuvem(daEtiqueta) }]);
  });

  it('as fotos da mercadoria também sobem: o que veio diferente, no pedido e na nota avulsa, e o lacre e o rótulo do destilado, cada uma na sua vez', async () => {
    const m = await montar(async (ref) => `${STORAGE}/t/${ref.split('/').pop()}`);
    const [item, lista, nota] = [randomUUID(), randomUUID(), randomUUID()];
    const [doPedido, daNota] = [local(m.T), local(m.T)];
    await q(`insert into item_estoque (id, tenant_id, nome, unidade_medida, destilado, alcool) values ($1, $2, 'Gin', 'un', 'sim', 'sim')`, [item, m.T]);
    await q(`insert into compra_lista (id, tenant_id, nome) values ($1, $2, 'Pedido da adega')`, [lista, m.T]);
    await q(`insert into compra_item (id, tenant_id, lista_id, item_id, quantidade, divergencia, foto_ref) values ($1, $2, $3, $4, 12, 'danificado', $5)`, [randomUUID(), m.T, lista, item, doPedido]);
    await q(`insert into recebimento (id, tenant_id, data) values ($1, $2, '2027-01-19')`, [nota, m.T]);
    await q(`insert into recebimento_item (id, tenant_id, recebimento_id, item_id, qtd_esperada, qtd_recebida, divergencia, foto_ref) values ($1, $2, $3, $4, 12, 10, 'parcial', $5)`, [randomUUID(), m.T, nota, item, daNota]);
    // Duas fotos na MESMA linha, e um lote de uma linha por vez: o rodízio de uma não pode andar o da outra.
    const provas = [randomUUID(), randomUUID()].sort().map((id) => ({ id, lacre: local(m.T), rotulo: local(m.T) }));
    for (const p of provas)
      await q(
        `insert into destilado_entrada (id, tenant_id, item_id, movimento_id, origem, origem_id, linha_id, chave, lote, foto_lacre_ref, foto_rotulo_ref, pessoa1_id, pessoa2_id)
         values ($1, $2, $3, $4, 'compra', $5, $6, 'chave', 'L-1', $7, $8, $9, $10)`,
        [p.id, m.T, item, randomUUID(), lista, randomUUID(), p.lacre, p.rotulo, randomUUID(), randomUUID()],
      );
    m.proc.lote = 1;
    await m.proc.reconciliar([m.T]);
    expect(m.pedidos).toEqual([doPedido, daNota, provas[0].lacre, provas[0].rotulo]);
    await m.proc.reconciliar([m.T]);
    expect(m.pedidos.slice(4)).toEqual([provas[1].lacre, provas[1].rotulo]);
    const naNuvem = (ref: string) => `${STORAGE}/t/${ref.split('/').pop()}`;
    expect(await q(`select foto_lacre_ref as lacre, foto_rotulo_ref as rotulo, lote from destilado_entrada where tenant_id = $1 order by id`, [m.T]))
      .toEqual(provas.map((p) => ({ lacre: naNuvem(p.lacre), rotulo: naNuvem(p.rotulo), lote: 'L-1' })));
    expect(await q(`select foto_ref from compra_item where tenant_id = $1 union all select foto_ref from recebimento_item where tenant_id = $1`, [m.T]))
      .toEqual([{ foto_ref: naNuvem(doPedido) }, { foto_ref: naNuvem(daNota) }]);
  });

  it('só a empresa pedida é tocada; e fora do servidor da loja o processo não faz nada', async () => {
    const outra = await montar(async () => `${STORAGE}/t/x.jpg`);
    const refDaOutra = local(outra.T);
    await outra.produto(randomUUID(), 'da outra', refDaOutra);
    const m = await montar(async (ref) => `${STORAGE}/t/${ref.split('/').pop()}`);
    await m.produto(randomUUID(), 'meu', local(m.T));
    await m.proc.reconciliar([m.T]);
    expect(await outra.refs()).toEqual([['da outra', refDaOutra]]);
    const nuvem = await montar(async () => `${STORAGE}/t/x.jpg`, false);
    const refNaNuvem = local(nuvem.T);
    await nuvem.produto(randomUUID(), 'na nuvem', refNaNuvem);
    await nuvem.proc.reconciliar([nuvem.T]);
    expect(nuvem.pedidos).toEqual([]);
    expect(await nuvem.refs()).toEqual([['na nuvem', refNaNuvem]]);
  });

  it('o `where` e o `ehUrlLocal` respondem igual para os mesmos endereços', async () => {
    const midia = new MidiaService();
    const T = randomUUID();
    const A = randomUUID();
    const casos = [
      `http://localhost:4000/api/v1/publico/midia/${T}/${A}.jpg`,
      `https://regem.local:4000/api/v1/publico/midia/${T}/${A}.png`,
      `http://192.168.0.10:4000/api/v1/publico/midia/${T}/${A}.webp?v=3`,
      `http://localhost:4000/api/v1/publico/midia/${T}/${A}.gif/`,
      `https://outra-base.exemplo/${T}/${A}.jpg`,
      `${STORAGE}/${T}/${A}.jpg`,
      deFora(1),
      `http://localhost:4000/api/v1/publico/midia/${T}/foto.jpg`,
      `http://localhost:4000/api/v1/publico/midia/${T}/${A}.bmp`,
      `http://localhost:4000/api/v1/publico/midia/${A}.jpg`,
      '/caminho/relativo.jpg',
      'data:image/png;base64,AAAA',
    ];
    for (const u of casos) {
      const [{ sim }] = await q(`select ($1::text ~ $2 and $1::text not like '%/storage/v1/object/public/%') as sim`, [u, PADRAO_DA_MIDIA_LOCAL]);
      expect([u, sim]).toEqual([u, !!midia.ehUrlLocal(u)]);
    }
  });
});
