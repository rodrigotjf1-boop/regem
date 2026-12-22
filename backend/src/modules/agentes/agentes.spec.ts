import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ErroMcp, ErroPorta, LIMITES_DOS_AGENTES, problemaDoPedidoRegistrado, rastroValido, type PedidoRegistrado } from '../../dms/integracao-dms';
import { comColetorDaAvaliacao } from '../../common/avaliacao-do-atendente';
import { RECURSO_DO_RELATORIO } from '../mister/mister-relatorios.regras';
import { comoAgente, contandoRecusas } from './agentes.contexto';
import { AgentesController } from './agentes.controller';
import {
  AGENTES_DO_REGEM,
  AGENTE_ATENDENTE,
  AGENTE_DAS_FOTOS,
  AGENTE_DO_RECURSO,
  AGENTE_MISTER,
  RECURSOS_SEM_AGENTE,
  agenteDoRecurso,
  assinaturaDaChamada,
  desfechoDoErro,
  emOrdem,
  microDeDolar,
} from './agentes.regras';
import { AgentesService } from './agentes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AGENTES DO REGEM NO HUB (fase 3), sem banco: de qual agente é cada recurso da IA (com a varredura do código), o que a
// conta soma, o que para e o que NÃO para, a recusa de outro produto só dentro de uma ação do agente, e o que a tela recebe.

const EMPRESA = '4b324104-f283-4685-96c0-add58e362391';
const LOJA_A = '11111111-1111-4111-8111-111111111111';
const LOJA_B = '22222222-2222-4222-8222-222222222222';
const A = { tenantId: EMPRESA, unidadeId: LOJA_A };
const B = { tenantId: EMPRESA, unidadeId: LOJA_B };

const DUAS_LOJAS = [
  { empresa: 'Rede de teste', id: LOJA_A, nome: 'Loja A' },
  { empresa: 'Rede de teste', id: LOJA_B, nome: 'Loja B' },
];
/** O serviço com um banco de mentira que só sabe dizer as lojas da empresa. */
function montar(lojas: any[] | (() => any[]) = DUAS_LOJAS) {
  const leituras = { n: 0 };
  const db: any = { execute: async () => (leituras.n++, { rows: typeof lojas === 'function' ? lojas() : lojas }) };
  const s = new AgentesService(db);
  (s as any).log = { warn: () => undefined };
  return { s, leituras };
}
/** A lista de parada como o hub a manda. */
const parada = (itens: Array<{ alvo: string; loja?: string; causa?: string }>, limites?: any[]) =>
  ({ versao: 1, itens: itens.map((i) => ({ nivel: 'agente', produto: 'regem', ...i })), ...(limites ? { limites } : {}) }) as any;

const antes = { edge: process.env.EDGE_MODE, atendente: process.env.ATENDENTE_NO_REGEM };
afterEach(() => {
  for (const [nome, v] of [['EDGE_MODE', antes.edge], ['ATENDENTE_NO_REGEM', antes.atendente]] as const) {
    if (v === undefined) delete process.env[nome];
    else process.env[nome] = v;
  }
});
beforeEach(() => {
  delete process.env.EDGE_MODE;
});

describe('de qual agente é cada recurso da IA', () => {
  const RAIZ = join(__dirname, '..', '..');
  const fontes = (pasta: string): string[] =>
    readdirSync(pasta, { withFileTypes: true }).flatMap((e) => {
      const c = join(pasta, e.name);
      if (e.isDirectory()) return fontes(c);
      return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') && !e.name.endsWith('.teste-spec.ts') && !e.name.endsWith('.d.ts') ? [c] : [];
    });

  it('todo recurso que o código manda à IA está no mapa ou na lista dos que não são de agente, com o porquê', () => {
    const achados = new Map<string, string>();
    const foraDoJeito: string[] = [];
    for (const f of fontes(RAIZ)) {
      const t = readFileSync(f, 'utf8');
      const onde = relative(RAIZ, f).replace(/\\/g, '/');
      for (const m of t.matchAll(/\bRECURSO_[A-Z_]+\s*=\s*'([^']+)'/g)) achados.set(m[1], onde);
      // Quem fala com a IA diz o recurso por um texto ou por uma constante RECURSO_*: outro jeito a varredura não enxerga.
      if (!/\b(IaEmpresaService|PedidoDeIa)\b/.test(t)) continue;
      for (const m of t.matchAll(/^(?!\s*(?:\/\/|\/?\*)).*?\brecurso: ('([^']+)'|[^\s,;}]+)/gm)) {
        if (m[2]) achados.set(m[2], onde);
        else if (!/^(string|RECURSO_[A-Z_]+(\[tipo\])?|portas\.recurso|opcoes\.recurso|String\(l\.recurso\))$/.test(m[1])) foraDoJeito.push(`${onde}: ${m[1]}`);
      }
    }
    for (const r of Object.values(RECURSO_DO_RELATORIO)) achados.set(r, 'modules/mister/mister-relatorios.regras.ts');
    expect(foraDoJeito).toEqual([]);

    const conhecidos = new Set([...Object.keys(AGENTE_DO_RECURSO), ...Object.keys(RECURSOS_SEM_AGENTE)]);
    expect([...achados].filter(([r]) => !conhecidos.has(r))).toEqual([]);
    // E o contrário: linha de recurso que o código não usa mais sai do mapa.
    expect([...conhecidos].filter((r) => !achados.has(r))).toEqual([]);
    // Recurso do Mister ou do atendente só fica fora da conta quando é pago pela DMS (a chave da distribuição).
    expect(Object.entries(RECURSOS_SEM_AGENTE).filter(([r, porque]) => /^(mister|atendente)/.test(r) && !porque.includes('chave da distribuição'))).toEqual([]);
  });

  it('a conversa é do Mister, a foto e o documento são do leitor, a foto do cliente é do atendente; nome herdado não vira agente', () => {
    expect(agenteDoRecurso('mister_perguntas')).toBe(AGENTE_MISTER);
    expect(['mister_foto', 'mister_documento', 'mister_ligacao', 'mister_imagem_conferida'].map(agenteDoRecurso)).toEqual(Array(4).fill(AGENTE_DAS_FOTOS));
    expect(['atendente', 'foto_do_cliente'].map(agenteDoRecurso)).toEqual([AGENTE_ATENDENTE, AGENTE_ATENDENTE]);
    expect(['copiloto', 'mister_avaliacao', 'constructor', 'toString', ''].map(agenteDoRecurso)).toEqual(Array(5).fill(null));
  });

  it('os três agentes declarados, com o teto do dia aprovado; nenhum troca de modelo (nenhum passou na prova)', () => {
    expect(AGENTES_DO_REGEM.map((a) => [a.agente, a.tetoCentavos, a.baratoProvado])).toEqual([
      ['mister', 1200, false],
      ['mister-fotos', 300, false],
      ['atendente', 500, false],
    ]);
  });
});

describe('o que vai na conta', () => {
  it('o custo em milionésimos inteiros, nunca negativo nem quebrado', () => {
    expect([0.0000014, 0.0125, 0, -1, NaN, Infinity].map(microDeDolar)).toEqual([1, 12_500, 0, 0, 0, 0]);
  });

  it('a assinatura leva a conversa, a ferramenta e os argumentos; a ordem das chaves não muda nada', () => {
    expect(emOrdem({ b: [1, { d: 2, c: null }], a: 'x' })).toBe('{"a":"x","b":[1,{"c":null,"d":2}]}');
    expect(emOrdem(undefined)).toBe('null');
    const um = assinaturaDaChamada('c1', 'cardapio', { busca: 'coca', pagina: 1 });
    expect(assinaturaDaChamada('c1', 'cardapio', { pagina: 1, busca: 'coca' })).toBe(um);
    expect(assinaturaDaChamada('c2', 'cardapio', { busca: 'coca', pagina: 1 })).not.toBe(um);
    expect(assinaturaDaChamada('c1', 'loja', { busca: 'coca', pagina: 1 })).not.toBe(um);
    expect(assinaturaDaChamada('c1', 'cardapio', { busca: 'coca', pagina: 2 })).not.toBe(um);
  });

  it('o gasto soma na loja, com o nome comercial dela; ao limite do dia o agente para em TODAS as lojas, e o outro agente segue', async () => {
    const { s } = montar();
    await s.gasto(AGENTE_DAS_FOTOS, A, 2);
    await s.gasto(AGENTE_DAS_FOTOS, B, 0.99);
    expect(await s.pode(AGENTE_DAS_FOTOS, A)).toBe(true);
    await s.gasto(AGENTE_DAS_FOTOS, B, 0.01);
    expect(await s.pode(AGENTE_DAS_FOTOS, A)).toBe(false);
    expect(await s.pode(AGENTE_DAS_FOTOS, { tenantId: 'outra-empresa' })).toBe(false);
    expect(await s.pode(AGENTE_MISTER, A)).toBe(true);
    const r = s.doHub()!.relatorio();
    expect(r.numeros.map((n) => [n.agente, n.loja, n.loja_nome, n.gasto_micro])).toEqual([
      ['mister-fotos', LOJA_A, 'Loja A', 2_000_000],
      ['mister-fotos', LOJA_B, 'Loja B', 1_000_000],
    ]);
    expect(r.eventos.map((e) => e.tipo)).toEqual(['gasto_70', 'parou_gasto']);
  });

  it('sem saber a loja: a única da empresa; com mais de uma, a própria empresa', async () => {
    const uma = montar([DUAS_LOJAS[0]]);
    await uma.s.gasto(AGENTE_MISTER, { tenantId: EMPRESA, unidadeId: null }, 0.1);
    expect(uma.s.doHub()!.relatorio().numeros[0]).toMatchObject({ loja: LOJA_A, loja_nome: 'Loja A' });
    const duas = montar();
    await duas.s.gasto(AGENTE_MISTER, { tenantId: EMPRESA }, 0.1);
    expect(duas.s.doHub()!.relatorio().numeros[0]).toMatchObject({ loja: EMPRESA, loja_nome: 'Rede de teste' });
    // As lojas são lidas uma vez a cada 5 minutos, não a cada chamada da IA.
    await duas.s.gasto(AGENTE_MISTER, A, 0.1);
    expect(duas.leituras.n).toBe(1);
  });

  it('a conta nunca derruba quem chamou: o banco fora, o gasto ainda conta e a pergunta "pode?" responde sim', async () => {
    const { s } = montar(() => {
      throw new Error('sem banco');
    });
    await expect(s.gasto(AGENTE_MISTER, A, 1)).resolves.toBeUndefined();
    await expect(s.erro(AGENTE_MISTER, A)).resolves.toBeUndefined();
    expect(await s.pode(AGENTE_MISTER, A)).toBe(true);
    expect(s.doHub()!.relatorio().numeros).toEqual([expect.objectContaining({ gasto_micro: 1_000_000, erros: 1 })]);
    // Uma loja fora da forma (nunca deveria chegar) também não sobe.
    await expect(s.gasto(AGENTE_MISTER, { tenantId: 'com espaço no meio' }, 1)).resolves.toBeUndefined();
  });

  it('no servidor da loja não há agente: nada conta e nada para', async () => {
    process.env.EDGE_MODE = 'true';
    const { s } = montar();
    expect(s.doHub()).toBeNull();
    await s.gasto(AGENTE_MISTER, A, 999);
    expect(await s.pode(AGENTE_MISTER, A)).toBe(true);
    expect(await s.naTela(EMPRESA, LOJA_A)).toEqual({ mister: { parado: false, lojas: null }, atendente: { parado: false, lojas: null } });
  });
});

describe('a chamada repetida', () => {
  const pedir = (s: AgentesService, onde: any, conversa: string, resultado = 'Coca 2L R$ 12') => s.chamada(AGENTE_ATENDENTE, onde, conversa, 'buscar_no_cardapio', { busca: 'coca' }, resultado);
  const VEZES = LIMITES_DOS_AGENTES.repetida.para;

  it('no pico, muitos clientes pedindo a MESMA coisa não são um laço: nada para e nada é avisado', async () => {
    const { s } = montar();
    for (let cliente = 0; cliente < VEZES * 3; cliente++) await pedir(s, A, `${EMPRESA}:5521999990${100 + cliente}`);
    expect(await s.pode(AGENTE_ATENDENTE, A)).toBe(true);
    const r = s.doHub()!.relatorio();
    expect(r.eventos).toEqual([]);
    expect(r.numeros[0]).toMatchObject({ chamadas: VEZES * 3, repetidas: 0 });
  });

  it('a mesma chamada, na mesma conversa e com o mesmo resultado, para o agente SÓ naquela loja', async () => {
    const { s } = montar();
    for (let i = 0; i < VEZES - 1; i++) await pedir(s, A, 'conversa-1');
    expect(await s.pode(AGENTE_ATENDENTE, A)).toBe(true);
    await pedir(s, A, 'conversa-1');
    expect(await s.pode(AGENTE_ATENDENTE, A)).toBe(false);
    expect(await s.pode(AGENTE_ATENDENTE, B)).toBe(true);
    expect(await s.pode(AGENTE_MISTER, A)).toBe(true);
  });

  it('o resultado que muda é trabalho andando: não conta como repetida', async () => {
    const { s } = montar();
    for (let i = 0; i < VEZES * 2; i++) await pedir(s, A, 'conversa-1', `pedido com ${i} itens`);
    expect(await s.pode(AGENTE_ATENDENTE, A)).toBe(true);
  });
});

describe('a parada da DMS', () => {
  it('a de uma loja não atinge a outra; a da empresa vale em todas as lojas dela; a do agente, em todo lugar', async () => {
    const { s } = montar();
    const contas = s.doHub()!;
    contas.aoLerLista(parada([{ alvo: AGENTE_MISTER, loja: LOJA_A }]));
    expect([await s.pode(AGENTE_MISTER, A), await s.pode(AGENTE_MISTER, B)]).toEqual([false, true]);
    contas.aoLerLista(parada([{ alvo: AGENTE_MISTER, loja: EMPRESA }]));
    expect([await s.pode(AGENTE_MISTER, A), await s.pode(AGENTE_MISTER, B), await s.pode(AGENTE_MISTER, { tenantId: 'outra' })]).toEqual([false, false, true]);
    contas.aoLerLista(parada([{ alvo: AGENTE_MISTER }]));
    expect([await s.pode(AGENTE_MISTER, B), await s.pode(AGENTE_MISTER, { tenantId: 'outra' }), await s.pode(AGENTE_ATENDENTE, A)]).toEqual([false, false, true]);
    contas.aoLerLista(parada([]));
    expect(await s.pode(AGENTE_MISTER, A)).toBe(true);
  });

  it('o limite que a DMS escolheu vale no lugar do declarado', async () => {
    const { s } = montar();
    s.doHub()!.aoLerLista(parada([], [{ agente: AGENTE_ATENDENTE, teto_centavos: 100 }]));
    await s.gasto(AGENTE_ATENDENTE, A, 1);
    expect(await s.pode(AGENTE_ATENDENTE, A)).toBe(false);
  });
});

describe('a recusa da porta de outro produto', () => {
  const responder = (status: number) => contandoRecusas((async () => ({ status })) as any);

  it('403, 409 e 422 contam quando o pedido nasceu de uma ação do agente; limite, fora do ar e resposta boa, não', async () => {
    let n = 0;
    const statusDe = async (st: number) => comoAgente(() => void n++, async () => (await responder(st)('https://exemplo.com')).status);
    for (const st of [403, 409, 422]) expect(await statusDe(st)).toBe(st);
    expect(n).toBe(3);
    for (const st of [200, 400, 401, 404, 429, 500, 503]) expect(await statusDe(st)).toBe(st);
    expect(n).toBe(3);
  });

  it('o mesmo pedido feito por uma pessoa na tela não conta; duas ações ao mesmo tempo não se misturam', async () => {
    const contagem = { um: 0, dois: 0 };
    await responder(403)('https://exemplo.com');
    await Promise.all([
      comoAgente(() => void contagem.um++, async () => {
        await new Promise((r) => setImmediate(r));
        await responder(403)('https://exemplo.com');
      }),
      comoAgente(() => void contagem.dois++, async () => void (await responder(200)('https://exemplo.com'))),
    ]);
    expect(contagem).toEqual({ um: 1, dois: 0 });
  });

  it('`emNome` leva a recusa à conta do agente, na loja da ação', async () => {
    const { s } = montar();
    await s.emNome(AGENTE_MISTER, B, async () => void (await responder(409)('https://exemplo.com')));
    await new Promise((r) => setImmediate(r));
    expect(s.doHub()!.relatorio().numeros).toEqual([expect.objectContaining({ agente: 'mister', loja: LOJA_B, recusas: 1 })]);
  });
});

describe('quem pediu a quem (fase 4): o pedido a outro produto', () => {
  /** O serviço com a saída do hub ligada, anotando o que sai. */
  const ligado = () => {
    const m = montar();
    const saiu: PedidoRegistrado[] = [];
    m.s.ligarPedidos((p) => saiu.push(p));
    return { ...m, saiu };
  };
  const depois = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };

  it('dentro da ação do agente: o ator e o rastro vão na chamada, e o pedido sai com o caminho, a loja e o resultado — nunca o conteúdo', async () => {
    const { s, saiu } = ligado();
    let veio: any = null;
    const r = await s.emNome(AGENTE_DAS_FOTOS, B, () =>
      s.pedirAOutro({ destino: 'graph', pedido: 'graph.ler_foto' }, async (q) => ((veio = q), { texto: 'NOTA 123 do fornecedor' })),
    );
    expect(r).toEqual({ texto: 'NOTA 123 do fornecedor' });
    expect(veio.ator).toEqual({ produto: 'regem', agente: 'mister-fotos' });
    expect(rastroValido(veio.rastro)).toBe(true);
    await depois();
    expect(saiu).toHaveLength(1);
    expect(problemaDoPedidoRegistrado(saiu[0], 'regem')).toBeNull();
    expect(saiu[0]).toMatchObject({
      rastro: veio.rastro,
      caminho: ['regem/mister-fotos', 'regem', 'graph'],
      pedido: 'graph.ler_foto',
      comecou: 'pessoa',
      resultado: 'ok',
      loja: LOJA_B,
      loja_nome: 'Loja B',
    });
    expect(saiu[0].passos.map((x) => x.passo)).toEqual(['comecou', 'pediu', 'respondeu']);
    expect(JSON.stringify(saiu[0])).not.toContain('NOTA');
  });

  it('fora de um agente (a pessoa na tela), a chamada sai como antes: sem ator, sem rastro e sem registro', async () => {
    const { s, saiu } = ligado();
    let veio: any = null;
    await s.pedirAOutro({ destino: 'graph', pedido: 'graph.criar_imagem' }, async (q) => void (veio = q));
    await depois();
    expect(veio).toEqual({});
    expect(saiu).toEqual([]);
  });

  it('a rotina diz o agente: sem loja, "uma rotina", e o status da resposta decide o resultado e o problema dela vai no passo; o que não é pedido não conta', async () => {
    const { s, saiu, leituras } = ligado();
    const pulso = (status: number) =>
      s.pedirAOutro(
        { destino: 'pulso', pedido: 'pulso.clima', agente: AGENTE_MISTER, comecou: 'rotina', statusDe: (x: any) => x.status, problemaDe: (x: any) => x.problema, fora: (x: any) => x.status === 404 },
        async () => ({ status, problema: 'integracao-parada' }),
      );
    for (const st of [200, 404, 409, 503]) expect((await pulso(st)).status).toBe(st);
    await depois();
    expect(saiu.map((p) => [p.comecou, p.resultado, p.loja ?? null, p.caminho.join(' > ')])).toEqual([
      ['rotina', 'ok', null, 'regem/mister > regem > pulso'],
      ['rotina', 'recusa', null, 'regem/mister > regem > pulso'],
      ['rotina', 'falha', null, 'regem/mister > regem > pulso'],
    ]);
    // O problema do Padrão só vai no passo que não deu certo.
    expect(saiu.map((p) => p.passos.at(-1)?.problema ?? null)).toEqual([null, 'integracao-parada', 'integracao-parada']);
    expect(leituras.n).toBe(0); // a rotina não é de loja: nada foi lido do banco
  });

  it('o erro da porta (sem resposta, recusa da ferramenta, produto parado, falha antes de pedir) passa intacto a quem chamou e conta como tal', async () => {
    const { s, saiu } = ligado();
    const erros = [
      new ErroMcp({ tipo: 'sem-resposta', ferramenta: 'analisar_arquivo' }),
      new ErroMcp({ tipo: 'ferramenta', ferramenta: 'analisar_arquivo', status: 200, problema: 'franquia-esgotada' }),
      new ErroPorta(503, 'integracao-parada'),
      new Error('o token não veio'),
    ];
    for (const e of erros) {
      await expect(
        s.emNome(AGENTE_ATENDENTE, A, () =>
          s.pedirAOutro({ destino: 'graph', pedido: 'graph.ler_foto' }, async () => {
            throw e;
          }),
        ),
      ).rejects.toBe(e);
    }
    await depois();
    expect(saiu.map((p) => [p.resultado, p.passos.at(-1)])).toEqual([
      ['falha', expect.objectContaining({ passo: 'sem_resposta', de: 'graph' })],
      ['recusa', expect.objectContaining({ passo: 'recusou', de: 'graph', problema: 'franquia-esgotada' })],
      ['falha', expect.objectContaining({ passo: 'falhou', de: 'graph', problema: 'integracao-parada' })],
      ['falha', expect.objectContaining({ passo: 'falhou', de: 'regem' })],
    ]);
    expect(saiu.every((p) => p.caminho[0] === 'regem/atendente' && p.loja === LOJA_A)).toBe(true);
  });

  it('o hub desligado, a saída que lança, o servidor da loja e a avaliação do atendente não atrapalham o pedido nem viram registro', async () => {
    const { s } = montar();
    const pedir = (resposta: string) => s.emNome(AGENTE_MISTER, A, () => s.pedirAOutro({ destino: 'pulso', pedido: 'pulso.eventos' }, async () => resposta));
    expect(await pedir('sem o hub')).toBe('sem o hub');
    s.ligarPedidos(() => {
      throw new Error('a fila caiu');
    });
    expect(await pedir('a fila caiu')).toBe('a fila caiu');
    await depois();
    const saiu: PedidoRegistrado[] = [];
    s.ligarPedidos((p) => saiu.push(p));
    expect(await comColetorDaAvaliacao([], () => pedir('na avaliação'))).toBe('na avaliação');
    process.env.EDGE_MODE = 'true';
    expect(await pedir('na loja')).toBe('na loja');
    await depois();
    expect(saiu).toEqual([]);
  });

  it('o desfecho do erro: o status, a falta de resposta e o problema do Padrão', () => {
    expect(desfechoDoErro(new ErroMcp({ tipo: 'permissao', ferramenta: 'falar', status: 403, problema: 'sem-permissao' }))).toEqual({ status: 403, problema: 'sem-permissao' });
    expect(desfechoDoErro(new ErroMcp({ tipo: 'resposta-invalida', ferramenta: 'falar', status: 200 }))).toEqual({ status: null, problema: null });
    expect(desfechoDoErro(new ErroPorta(0, 'sem-resposta'))).toEqual({ status: null, semResposta: true, problema: 'sem-resposta' });
    expect(desfechoDoErro(new ErroPorta(429, 'limite-de-chamadas'))).toEqual({ status: 429, problema: 'limite-de-chamadas' });
    expect(desfechoDoErro('qualquer coisa')).toEqual({ status: null });
  });
});

describe('o que a tela da loja recebe', () => {
  it('a loja escolhida: a dela; em "todas as lojas": o nome das paradas, ou nenhum nome quando são todas', async () => {
    const { s } = montar();
    const contas = s.doHub()!;
    contas.aoLerLista(parada([{ alvo: AGENTE_MISTER, loja: LOJA_A }]));
    expect((await s.naTela(EMPRESA, LOJA_A)).mister).toEqual({ parado: true, lojas: null });
    expect((await s.naTela(EMPRESA, LOJA_B)).mister).toEqual({ parado: false, lojas: null });
    expect((await s.naTela(EMPRESA, null)).mister).toEqual({ parado: true, lojas: ['Loja A'] });
    contas.aoLerLista(parada([{ alvo: AGENTE_MISTER, loja: LOJA_A }, { alvo: AGENTE_MISTER, loja: LOJA_B }]));
    expect((await s.naTela(EMPRESA, null)).mister).toEqual({ parado: true, lojas: null });
    contas.aoLerLista(parada([{ alvo: AGENTE_ATENDENTE }]));
    expect(await s.naTela(EMPRESA, null)).toEqual({ mister: { parado: false, lojas: null }, atendente: { parado: true, lojas: null } });
  });

  it('sem conseguir ler as lojas, a rota falha em vez de dizer "não está parado"', async () => {
    const { s } = montar(() => {
      throw new Error('sem banco');
    });
    await expect(s.naTela(EMPRESA, null)).rejects.toMatchObject({ status: 503 });
  });

  it('a supervisão e a execução não recebem nada do Mister; a empresa que o atendente do Regem não atende não lê que ele parou', async () => {
    const { s } = montar();
    s.doHub()!.aoLerLista(parada([{ alvo: AGENTE_MISTER }, { alvo: AGENTE_ATENDENTE }]));
    const c = new AgentesController(s);
    const quem = (categoria: string) => ({ tenantId: EMPRESA, colaboradorId: 'x', categoria }) as any;
    const parou = { parado: true, lojas: null };
    process.env.ATENDENTE_NO_REGEM = EMPRESA;
    expect(await c.parados(quem('presidente'), LOJA_A)).toEqual({ mister: parou, atendente: parou });
    expect(await c.parados(quem('gerente'), LOJA_A)).toEqual({ mister: parou, atendente: parou });
    expect(await c.parados(quem('supervisao'), LOJA_A)).toEqual({ mister: null, atendente: parou });
    expect(await c.parados(quem('execucao'), LOJA_A)).toEqual({ mister: null, atendente: parou });
    delete process.env.ATENDENTE_NO_REGEM;
    expect((await c.parados(quem('gerente'), LOJA_A)).atendente).toEqual({ parado: false, lojas: null });
  });
});
