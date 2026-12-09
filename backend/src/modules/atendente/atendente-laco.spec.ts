import { FalhaDaIa, PedidoDeIa, RespostaDaIa } from '../ia/ia-empresa.service';
import { USO_ZERO } from '../ia/ia.regras';
import { AVISO_DO_QUE_CHEGOU, comMarcaNaUltima, responderNoLaco } from './atendente-laco';
import { FERRAMENTAS_DO_ATENDENTE, FERRAMENTAS_DO_CHAT } from './atendente-ferramentas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O laço do atendente (A1 do `docs/plano-atendente-no-regem.md`) com uma IA de mentira: as voltas, as ferramentas, o cache, o
// prazo total e os motivos de não haver texto.

const resposta = (conteudo: any[], parou: string, uso = { ...USO_ZERO, entrada: 100, saida: 10 }): RespostaDaIa => ({
  texto: conteudo
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n'),
  recusou: parou === 'refusal',
  origem: 'lojista',
  uso,
  conteudo,
  parou,
});
const usar = (...pedidos: Array<[string, any]>) =>
  resposta(
    pedidos.map(([name, input], i) => ({ type: 'tool_use', id: `t${i}-${name}`, name, input })),
    'tool_use',
  );
const texto = (t: string) => resposta([{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: t }], 'end_turn');

function portas(respostas: Array<RespostaDaIa | Error>, executar?: (nome: string, entrada: unknown) => Promise<any>, extra: Partial<any> = {}) {
  const pedidos: PedidoDeIa[] = [];
  let i = 0;
  let relogio = 1_000_000;
  return {
    pedidos,
    portas: {
      pedir: async (p: PedidoDeIa) => {
        pedidos.push(JSON.parse(JSON.stringify(p)));
        const r = respostas[i++];
        relogio += 1000;
        if (r instanceof Error) throw r;
        return r;
      },
      executar: executar ?? (async (nome: string) => ({ ok: true, dados: { de: nome } })),
      modelo: 'claude-haiku-5-5',
      esforco: 'low' as const,
      recurso: 'atendente',
      fimDoPrazo: relogio + 75_000,
      agora: () => relogio,
      chegou: undefined as undefined | (() => { textos: string[]; ids: string[] } | null),
      ...extra,
    },
  };
}

describe('o laço do atendente', () => {
  it('sem ferramenta: a resposta direta, com as instruções em cache e a conversa depois da marca', async () => {
    const { portas: p, pedidos } = portas([texto('Oi, tudo bem?')]);
    const r = await responderNoLaco(p, 'INSTRUCOES', 'O cliente se chama Ana.', [{ role: 'user', content: 'antes' }, { role: 'assistant', content: 'resposta antes' }], 'oi');
    expect(r).toMatchObject({ texto: 'Oi, tudo bem?', usouFerramenta: false, consultas: [], motivo: null });
    const [pedido] = pedidos;
    expect(pedido.system).toEqual([
      { type: 'text', text: 'INSTRUCOES', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'O cliente se chama Ana.' },
    ]);
    expect(pedido.tools).toHaveLength(FERRAMENTAS_DO_ATENDENTE.length);
    expect(pedido.esforco).toBe('low');
    expect(pedido.recurso).toBe('atendente');
    // Só a última mensagem leva a marca (a pergunta de agora).
    const marcas = pedido.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).filter((b: any) => b.cache_control);
    expect(marcas).toHaveLength(1);
    expect(pedido.messages[2].content[0]).toEqual({ type: 'text', text: 'oi', cache_control: { type: 'ephemeral' } });
  });

  it('Q9: a lista de ferramentas do canal vale no pedido à IA (o chat do iFood e da 99 recebe só as dele)', async () => {
    const { portas: p, pedidos } = portas([texto('Avisei.')], undefined, { ferramentas: FERRAMENTAS_DO_CHAT });
    await responderNoLaco(p, 'INSTRUCOES', '', [], 'moro nos fundos');
    const nomes = (pedidos[0].tools ?? []).map((t: any) => t.name);
    expect(nomes).toEqual(FERRAMENTAS_DO_CHAT.map((f) => f.name));
    expect(nomes).not.toContain('registrar_pedido');
  });

  it('Q9: ferramenta fora da lista do canal fica "desconhecida" na trilha (quem recusa é o executor das ferramentas)', async () => {
    const { portas: p } = portas([usar(['registrar_pedido', {}]), texto('Certo.')], async () => ({ ok: false, dados: { erro: 'não serve' } }), {
      ferramentas: FERRAMENTAS_DO_CHAT,
    });
    const r = await responderNoLaco(p, 'INSTRUCOES', '', [], 'fecha o pedido');
    expect(r.consultas).toEqual(['desconhecida']);
  });

  it('consultas que só leem rodam juntas; os resultados voltam numa mensagem só, na ordem pedida', async () => {
    const ordem: string[] = [];
    let juntas = 0;
    let maximo = 0;
    const exec = async (nome: string) => {
      juntas++;
      maximo = Math.max(maximo, juntas);
      await new Promise((r) => setTimeout(r, nome === 'consultar_loja' ? 20 : 1));
      juntas--;
      ordem.push(nome);
      return { ok: true, dados: { de: nome } };
    };
    const { portas: p, pedidos } = portas([usar(['consultar_loja', {}], ['buscar_no_cardapio', { busca: 'coca' }]), texto('Tem sim')], exec);
    const r = await responderNoLaco(p, 'I', 'C', [], 'tá aberto? tem coca?');
    expect(maximo).toBe(2);
    expect(ordem).toEqual(['buscar_no_cardapio', 'consultar_loja']);
    expect(r).toMatchObject({ texto: 'Tem sim', usouFerramenta: true, consultas: ['consultar_loja', 'buscar_no_cardapio'] });
    const resultados = pedidos[1].messages[pedidos[1].messages.length - 1].content;
    expect(resultados.map((b: any) => b.tool_use_id)).toEqual(['t0-consultar_loja', 't1-buscar_no_cardapio']);
    expect(JSON.parse(resultados[0].content)).toEqual({ de: 'consultar_loja' });
    // A marca vai no último resultado; o pedido da IA (com o raciocínio) volta inteiro, sem marca.
    expect(resultados[1].cache_control).toEqual({ type: 'ephemeral' });
    expect(resultados[0].cache_control).toBeUndefined();
  });

  it('com uma ação na volta, tudo roda uma de cada vez, na ordem', async () => {
    let juntas = 0;
    let maximo = 0;
    const exec = async (nome: string) => {
      juntas++;
      maximo = Math.max(maximo, juntas);
      await new Promise((r) => setTimeout(r, 2));
      juntas--;
      return { ok: true, dados: { de: nome } };
    };
    const { portas: p } = portas([usar(['ver_pedido', {}], ['mexer_no_pedido', { acao: 'adicionar' }]), texto('Anotado')], exec);
    const r = await responderNoLaco(p, 'I', 'C', [], 'quero um x-bacon');
    expect(maximo).toBe(1);
    expect(r.consultas).toEqual(['ver_pedido', 'mexer_no_pedido']);
  });

  it('a recusa da ferramenta volta ao modelo como erro (is_error) e o laço segue', async () => {
    const { portas: p, pedidos } = portas([usar(['registrar_pedido', { versao: 3 }]), texto('Ops, falta confirmar')], async () => ({ ok: false, dados: { erro: 'Confirme o resumo' } }));
    const r = await responderNoLaco(p, 'I', 'C', [], 'pode registrar');
    expect(r.motivo).toBeNull();
    const ultimo = pedidos[1].messages[pedidos[1].messages.length - 1].content[0];
    expect(ultimo).toMatchObject({ type: 'tool_result', is_error: true });
    expect(r.trilha.ferramentas).toEqual([{ nome: 'registrar_pedido', ms: expect.any(Number), ok: false }]);
  });

  it('a falha da IA não lança: vira o motivo (o caminho de falha decide)', async () => {
    const { portas: p } = portas([new FalhaDaIa('limite_por_minuto', 'lojista')]);
    expect((await responderNoLaco(p, 'I', 'C', [], 'oi')).motivo).toBe('falha_da_ia');
  });

  it('erro de programação sobe (não é falha da IA)', async () => {
    const { portas: p } = portas([new TypeError('quebrou')]);
    await expect(responderNoLaco(p, 'I', 'C', [], 'oi')).rejects.toThrow('quebrou');
  });

  it('cortada pelo tamanho = sem texto ("cortada": a conferência trata como vazia); recusa idem', async () => {
    expect((await responderNoLaco(portas([resposta([{ type: 'text', text: 'pela met' }], 'max_tokens')]).portas, 'I', 'C', [], 'oi')).motivo).toBe('cortada');
    expect((await responderNoLaco(portas([resposta([], 'refusal')]).portas, 'I', 'C', [], 'oi')).motivo).toBe('recusou');
  });

  it('as voltas acabam: nao_fechou; o prazo acabou antes da 1ª chamada: sem_prazo', async () => {
    const muitas = Array.from({ length: 12 }, () => usar(['consultar_loja', {}]));
    const r = await responderNoLaco(portas(muitas).portas, 'I', 'C', [], 'oi');
    expect(r.motivo).toBe('nao_fechou');
    expect(r.trilha.chamadas).toBe(10);
    const semPrazo = portas([texto('x')]);
    semPrazo.portas.fimDoPrazo = semPrazo.portas.agora() + 1000;
    expect((await responderNoLaco(semPrazo.portas, 'I', 'C', [], 'oi')).motivo).toBe('sem_prazo');
  });

  it('cada chamada recebe só o que sobrou do prazo total (V106)', async () => {
    const { portas: p, pedidos } = portas([usar(['consultar_loja', {}]), texto('ok')]);
    p.fimDoPrazo = p.agora() + 20_000;
    await responderNoLaco(p, 'I', 'C', [], 'oi');
    expect(pedidos[0].prazoMs).toBe(20_000);
    expect(pedidos[1].prazoMs).toBeLessThan(20_000);
  });

  it('soma os tokens (cache escrito e lido) na trilha', async () => {
    const uso1 = { entrada: 50, cacheEscrita: 9000, cacheLeitura: 0, saida: 20 };
    const uso2 = { entrada: 30, cacheEscrita: 200, cacheLeitura: 9000, saida: 40 };
    const r = await responderNoLaco(
      portas([{ ...usar(['consultar_loja', {}]), uso: uso1 }, { ...texto('ok'), uso: uso2 }]).portas,
      'I',
      'C',
      [],
      'oi',
    );
    expect(r.trilha).toMatchObject({ chamadas: 2, tokensEntrada: 80, tokensCacheEscrita: 9200, tokensCacheLeitura: 9000, tokensSaida: 60 });
  });
});

describe('A3: o que o cliente escreve no meio da resposta', () => {
  it('chegou enquanto as ferramentas rodavam: vai junto dos resultados (os resultados primeiro) e volta em `chegaram`', async () => {
    let vezes = 0;
    const { portas: p, pedidos } = portas([usar(['consultar_loja', {}]), texto('Abertos e temos coca!')]);
    p.chegou = () => (vezes++ === 0 ? { textos: ['e tem coca?'], ids: ['w9'] } : null);
    const r = await responderNoLaco(p, 'I', 'C', [], 'tá aberto?');
    const conteudo = pedidos[1].messages[pedidos[1].messages.length - 1].content;
    expect(conteudo[0].type).toBe('tool_result');
    expect(conteudo[1]).toMatchObject({ type: 'text' });
    expect(conteudo[1].text).toContain(AVISO_DO_QUE_CHEGOU);
    expect(conteudo[1].text).toContain('e tem coca?');
    expect(r.chegaram).toEqual({ textos: ['e tem coca?'], ids: ['w9'] });
  });

  it('chegou depois da resposta pronta: mais uma volta com a resposta de antes no histórico', async () => {
    let vezes = 0;
    const { portas: p, pedidos } = portas([texto('Oi!'), texto('Oi! Temos coca sim.')]);
    p.chegou = () => (vezes++ === 0 ? { textos: ['tem coca?'], ids: ['w2'] } : null);
    const r = await responderNoLaco(p, 'I', 'C', [], 'oi');
    expect(r).toMatchObject({ texto: 'Oi! Temos coca sim.', motivo: null });
    const ms = pedidos[1].messages;
    expect(ms[ms.length - 2]).toMatchObject({ role: 'assistant' });
    expect(ms[ms.length - 1].content[0].text).toContain('tem coca?');
  });

  it('sem prazo para mais uma volta, não tira nada da fila (o caminho de sempre manda depois)', async () => {
    const chegou = jest.fn(() => ({ textos: ['x'], ids: ['y'] }));
    const { portas: p } = portas([texto('Oi!')]);
    p.chegou = chegou;
    p.fimDoPrazo = p.agora() + 6_000;
    const r = await responderNoLaco(p, 'I', 'C', [], 'oi');
    expect(r.texto).toBe('Oi!');
    expect(chegou).not.toHaveBeenCalled();
  });
});

describe('a marca de cache na última mensagem', () => {
  it('tira as marcas antigas, não marca raciocínio e não muda o resto dos blocos', () => {
    const pensar = { type: 'thinking', thinking: '', signature: 'abc' };
    const fora = comMarcaNaUltima([
      { role: 'user', content: [{ type: 'text', text: 'a', cache_control: { type: 'ephemeral' } }] },
      { role: 'assistant', content: [pensar, { type: 'tool_use', id: '1', name: 'x', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: '1', content: '{}' }] },
    ]);
    expect(fora[0].content[0]).toEqual({ type: 'text', text: 'a' });
    expect(fora[1].content[0]).toBe(pensar);
    expect(fora[2].content[0].cache_control).toEqual({ type: 'ephemeral' });
  });
});
