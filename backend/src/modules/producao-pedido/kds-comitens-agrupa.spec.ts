import { ProducaoPedidoService } from './producao-pedido.service';
import { vistoCobreAlteracao } from '../../common/visto-do-kds';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-06 (auditoria de Desempenho, rodada 1): a montagem dos cartões do KDS (`comItens`) filtrava a lista INTEIRA de itens
// para cada cartão — 300 cartões × 1.500 itens = 450.000 leituras de item a cada leitura da fila. Agora os itens se agrupam
// pelo pedido numa passada (≈ 1.500 leituras), com a MESMA ordem, os mesmos estados e o mesmo controle de vistos.
// Sem Postgres: o banco falso devolve os itens num Proxy que conta cada leitura de posição da lista.

/** Gerador determinístico (o teste nunca depende de sorte). */
function sorteador(semente: number) {
  let s = semente >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const ALTERADO_EM = '2026-12-05T20:00:00.000Z';
const ANTES = '2026-12-05T19:50:00.000Z';
const DEPOIS = '2026-12-05T20:05:00.000Z';

/** Cartões e itens com as bordas do auditor: cancelado, item removido, tirado visto e não visto, cartão sem item, repetido. */
function montarCenario(nCartoes: number, itensPorCartao: number) {
  const r = sorteador(20261205);
  const pedidos: any[] = [];
  for (let k = 0; k < nCartoes; k++) {
    const id = `p-${String(k).padStart(4, '0')}`;
    const tipo = k % 6;
    pedidos.push({
      id,
      tenantId: 'T',
      status: tipo === 0 ? 'cancelado' : tipo === 1 ? 'preparo' : 'recebido',
      // alterado e visto depois (cobre) × alterado sem visto × nunca alterado
      alteradoEm: tipo === 2 || tipo === 3 ? ALTERADO_EM : null,
      vistoEm: tipo === 3 ? DEPOIS : null,
      vistoEvento: null,
      vistoRevisao: null,
      numero: k + 1,
    });
  }
  const itens: any[] = [];
  let seq = 0;
  for (const p of pedidos) {
    if (p.numero % 50 === 0) continue; // cartão sem item nenhum
    for (let j = 0; j < itensPorCartao; j++) {
      const x = r();
      const removido = x < 0.3;
      itens.push({
        id: `i-${seq++}`,
        tenantId: 'T',
        pedidoId: p.id,
        nome: `Item ${j}`,
        quantidade: 1 + (j % 3),
        status: removido ? 'removido' : x < 0.6 ? 'pendente' : 'pronto',
        // o tirado numa alteração (com `mudouEm`) × o tirado pelo PDV (sem `mudouEm`)
        mudouEm: removido && x < 0.2 ? (x < 0.1 ? ANTES : DEPOIS) : null,
      });
    }
  }
  itens.push({ id: `i-${seq++}`, tenantId: 'T', pedidoId: 'p-fora', nome: 'De outro cartão', quantidade: 1, status: 'pendente', mudouEm: null });
  // O banco não promete ordem: embaralha (determinístico) — o cartão mantém a ordem relativa do resultado.
  for (let a = itens.length - 1; a > 0; a--) {
    const b = Math.floor(r() * (a + 1));
    [itens[a], itens[b]] = [itens[b], itens[a]];
  }
  return { pedidos, itens };
}

/** A regra de ANTES, copiada da revisão e2c1464b (filtro por cartão), para comparar a saída. */
function comItensDeAntes(pedidos: any[], itens: any[], opts: { tirados?: boolean } = {}) {
  const tiradoAindaNaoVisto = (p: any, i: any) =>
    i.status === 'removido' && i.mudouEm != null && p.alteradoEm != null && !vistoCobreAlteracao(p, i.mudouEm);
  return pedidos.map((p) => ({
    ...p,
    itens: itens.filter(
      (i) => i.pedidoId === p.id && (p.status === 'cancelado' || i.status !== 'removido' || (!!opts.tirados && tiradoAindaNaoVisto(p, i))),
    ),
  }));
}

/** Lista que conta as leituras de posição (`lista[3]`) — é o que o filtro por cartão repete n × m vezes. */
function listaContada(itens: any[]) {
  const contagem = { leituras: 0 };
  const proxy = new Proxy(itens, {
    get(alvo, chave, rec) {
      if (typeof chave === 'string' && /^\d+$/.test(chave)) contagem.leituras++;
      return Reflect.get(alvo, chave, rec);
    },
  });
  return { proxy, contagem };
}

function servicoCom(itensDoBanco: any[]) {
  const db = { select: () => ({ from: () => ({ where: async () => itensDoBanco }) }) };
  return new ProducaoPedidoService(db as any, {} as any, { emit() {} } as any);
}

describe('DES-R1-06: os itens do cartão do KDS se agrupam pelo pedido numa passada', () => {
  it('300 cartões × 5 itens: a montagem lê cada item ~uma vez (antes: 450.000 leituras)', async () => {
    const { pedidos, itens } = montarCenario(300, 5);
    const { proxy, contagem } = listaContada(itens);
    await (servicoCom(proxy) as any).comItens('T', pedidos, { tirados: true });
    // antes: cada cartão percorria a lista inteira → 300 × itens.length (≈ 441.300 com os cartões sem item)
    expect(contagem.leituras).toBeLessThanOrEqual(2 * itens.length);
  });

  it('a mesma saída da regra de antes — KDS (com os tirados) e painel (sem), cartão a cartão e na mesma ordem', async () => {
    const { pedidos, itens } = montarCenario(120, 5);
    // o mesmo cartão duas vezes na lista (duas estações) e um cartão que não tem item no banco
    const entrada = [...pedidos, pedidos[7], { id: 'p-vazio', tenantId: 'T', status: 'recebido', alteradoEm: null }];
    for (const opts of [{ tirados: true }, {}]) {
      const novo = await (servicoCom(itens) as any).comItens('T', entrada, opts);
      expect(novo).toEqual(comItensDeAntes(entrada, itens, opts));
    }
    // as bordas existem de fato no cenário (senão a comparação não prova nada)
    const kds = await (servicoCom(itens) as any).comItens('T', entrada, { tirados: true });
    const painel = await (servicoCom(itens) as any).comItens('T', entrada, {});
    const cancelado = kds.find((p: any) => p.status === 'cancelado' && p.itens.some((i: any) => i.status === 'removido'));
    expect(cancelado).toBeDefined(); // no cancelado o removido fica (riscado)
    const tiradoNaoVisto = kds.find((p: any) => p.status !== 'cancelado' && p.itens.some((i: any) => i.status === 'removido'));
    expect(tiradoNaoVisto).toBeDefined(); // no KDS o tirado ainda não visto fica
    expect(painel.filter((p: any) => p.status !== 'cancelado').every((p: any) => p.itens.every((i: any) => i.status !== 'removido'))).toBe(true);
    expect(kds.find((p: any) => p.id === 'p-vazio').itens).toEqual([]);
    expect(kds.some((p: any) => p.itens.some((i: any) => i.pedidoId === 'p-fora'))).toBe(false);
  });

  it('lista vazia de cartões não consulta o banco', async () => {
    let consultas = 0;
    const db = { select: () => (consultas++, { from: () => ({ where: async () => [] }) }) };
    const r = await (new ProducaoPedidoService(db as any, {} as any, { emit() {} } as any) as any).comItens('T', []);
    expect(r).toEqual([]);
    expect(consultas).toBe(0);
  });
});
