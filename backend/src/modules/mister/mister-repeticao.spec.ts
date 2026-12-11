import { RespostaDaIa } from '../ia/ia-empresa.service';
import { PortasDoLaco, responderComFerramentas } from './mister-laco';
import { FALHAS_IGUAIS_MAX, GuardaDaRepeticao, chaveDaChamada, respostaDaBarrada } from './mister-repeticao';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// H1 (estudo Hermes × Mister, 11/12/2026): a guarda da repetição dentro de uma pergunta — a consulta igual já pedida não
// roda de novo, a falha igual não roda a terceira vez, e a ação que dá certo zera as contas. Vem do `tool_loop_guardrails`
// do Hermes Agent 1.0.1, nos tetos do Mister.

const uso = { entrada: 1, saida: 1, cacheEscrita: 0, cacheLeitura: 0 };
const pede = (...ferramentas: Array<[nome: string, id: string, input?: Record<string, unknown>]>): RespostaDaIa =>
  ({ texto: '', recusou: false, origem: 'empresa', uso, parou: 'tool_use', conteudo: ferramentas.map(([name, id, input]) => ({ type: 'tool_use', id, name, input: input ?? {} })) }) as any;
const fala = (texto: string): RespostaDaIa => ({ texto, recusou: false, origem: 'empresa', uso, parou: 'end_turn', conteudo: [{ type: 'text', text: texto }] }) as any;

/** O laço com a IA de mentira (o roteiro em ordem) e as ferramentas que anotam o que rodou; `falha` decide quem falha. */
function montar(roteiro: RespostaDaIa[], falha: (nome: string) => boolean = () => false) {
  const pedidos: any[] = [];
  const rodou: string[] = [];
  const colhidos: unknown[] = [];
  const portas: PortasDoLaco = {
    modelo: 'claude-haiku-5-5',
    conversa: 'ESTA CONVERSA',
    pedir: async (p) => {
      pedidos.push(JSON.parse(JSON.stringify(p)));
      const passo = roteiro.shift();
      if (!passo) throw new Error('a IA de mentira ficou sem roteiro');
      return passo;
    },
    executar: async (nome, input: any) => {
      rodou.push(String(nome));
      return (falha(String(nome)) ? { ok: false, dados: { erro: 'não deu' } } : { ok: true, dados: { de: nome, dia: input?.dia ?? null } }) as ResultadoDaFerramenta;
    },
    colher: (r) => colhidos.push(r.dados),
  };
  return { portas, pedidos, rodou, colhidos };
}

/** Os `tool_result` que voltaram ao modelo na chamada `i`. */
const resultados = (pedidos: any[], i: number): any[] => pedidos[i].messages.at(-1).content;

describe('a identidade de uma chamada', () => {
  it('as mesmas chaves em outra ordem (também por dentro) são a mesma chamada; outro valor ou outro nome, não', () => {
    const a = chaveDaChamada('vendas_do_periodo', { periodo: 'hoje', loja: '1', filtro: { a: 1, b: [2, 3] } });
    expect(chaveDaChamada('vendas_do_periodo', { filtro: { b: [2, 3], a: 1 }, loja: '1', periodo: 'hoje' })).toBe(a);
    expect(chaveDaChamada('vendas_do_periodo', { periodo: 'ontem', loja: '1', filtro: { a: 1, b: [2, 3] } })).not.toBe(a);
    expect(chaveDaChamada('resumo_do_dia', { periodo: 'hoje', loja: '1', filtro: { a: 1, b: [2, 3] } })).not.toBe(a);
    // a ordem de uma LISTA conta (é outro pedido)
    expect(chaveDaChamada('vendas_do_periodo', { periodo: 'hoje', loja: '1', filtro: { a: 1, b: [3, 2] } })).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(chaveDaChamada('x', undefined)).toBe(chaveDaChamada('x', null));
  });
});

describe('a guarda sozinha', () => {
  it('a consulta igual é barrada; com outros campos, não', () => {
    const g = new GuardaDaRepeticao();
    expect(g.decidir('resumo_do_dia', { dia: 'hoje' }).barrada).toBeNull();
    expect(g.decidir('resumo_do_dia', { dia: 'hoje' }).barrada).toBe('consulta');
    expect(g.decidir('resumo_do_dia', { dia: 'ontem' }).barrada).toBeNull();
  });

  it(`a chamada que falhou ${FALHAS_IGUAIS_MAX} vezes não roda a seguinte; a consulta que falhou pode tentar de novo até lá`, () => {
    const g = new GuardaDaRepeticao();
    for (let i = 0; i < FALHAS_IGUAIS_MAX; i++) {
      const d = g.decidir('resumo_do_dia', { dia: 'hoje' });
      expect(d.barrada).toBeNull();
      g.registrar(d.chave, 'resumo_do_dia', false);
    }
    expect(g.decidir('resumo_do_dia', { dia: 'hoje' }).barrada).toBe('falha');
    // a AÇÃO igual que falhou também
    const p1 = g.decidir('propor_procedimento', { o: 1 });
    g.registrar(p1.chave, 'propor_procedimento', false);
    const p2 = g.decidir('propor_procedimento', { o: 1 });
    expect(p2.barrada).toBeNull();
    g.registrar(p2.chave, 'propor_procedimento', false);
    expect(g.decidir('propor_procedimento', { o: 1 }).barrada).toBe('falha');
  });

  it('a ação que dá certo é progresso: a consulta pode ser repetida e a falha recomeça a conta', () => {
    const g = new GuardaDaRepeticao();
    const c = g.decidir('resumo_do_dia', {});
    g.registrar(c.chave, 'resumo_do_dia', true);
    const f = g.decidir('vendas_do_periodo', { periodo: 'hoje' });
    g.registrar(f.chave, 'vendas_do_periodo', false);
    const f2 = g.decidir('vendas_do_periodo', { periodo: 'hoje' });
    g.registrar(f2.chave, 'vendas_do_periodo', false);
    const acao = g.decidir('propor_procedimento', {});
    g.registrar(acao.chave, 'propor_procedimento', true);
    expect(g.decidir('resumo_do_dia', {}).barrada).toBeNull();
    expect(g.decidir('vendas_do_periodo', { periodo: 'hoje' }).barrada).toBeNull();
  });

  it('a consulta que deu certo NÃO é progresso (só ler não muda nada)', () => {
    const g = new GuardaDaRepeticao();
    const a = g.decidir('resumo_do_dia', {});
    g.registrar(a.chave, 'resumo_do_dia', true);
    const b = g.decidir('vendas_do_periodo', {});
    g.registrar(b.chave, 'vendas_do_periodo', true);
    expect(g.decidir('resumo_do_dia', {}).barrada).toBe('consulta');
  });

  it('o que volta ao modelo: a consulta repetida como resultado com o aviso; a falha repetida como erro; nunca dado', () => {
    expect(respostaDaBarrada('consulta')).toMatchObject({ ok: true, dados: { repetida: true, aviso: expect.stringContaining('já foi pedida nesta pergunta') } });
    expect(respostaDaBarrada('falha')).toMatchObject({ ok: false, dados: { repetida: true, erro: expect.stringContaining(`já falhou ${FALHAS_IGUAIS_MAX} vezes`) } });
  });
});

describe('a guarda no laço do Mister', () => {
  it('a consulta igual na volta seguinte não roda: volta o aviso, entra na trilha como repetida e não soma nos resultados', async () => {
    const l = montar([pede(['resumo_do_dia', 'a', { dia: 'hoje' }]), pede(['resumo_do_dia', 'b', { dia: 'hoje' }]), fala('Pronto.')]);
    const fim = await responderComFerramentas(l.portas, [], 'como está hoje?');
    expect(fim.motivo).toBeNull();
    expect(l.rodou).toEqual(['resumo_do_dia']);
    expect(l.colhidos).toHaveLength(1);
    const [volta] = resultados(l.pedidos, 2);
    expect(volta.is_error).toBeUndefined();
    expect(JSON.parse(volta.content)).toMatchObject({ repetida: true });
    const [primeira, segunda] = fim.trilha.ferramentas!;
    expect(primeira).toMatchObject({ nome: 'resumo_do_dia', ok: true, chave: expect.stringMatching(/^[0-9a-f]{12}$/) });
    expect(primeira.repetida).toBeUndefined();
    expect(segunda).toMatchObject({ nome: 'resumo_do_dia', ok: true, ms: 0, chave: primeira.chave, repetida: true });
    expect(fim.motivo === null && fim.resultados).toHaveLength(1);
  });

  it('a repetida na MESMA vez é servida pela primeira (roda uma vez, os dois pedidos têm resposta, na ordem)', async () => {
    const l = montar([pede(['resumo_do_dia', 'a', { dia: 'hoje' }], ['vendas_do_periodo', 'b'], ['resumo_do_dia', 'c', { dia: 'hoje' }]), fala('Ok.')]);
    const fim = await responderComFerramentas(l.portas, [], 'tudo de hoje');
    expect(l.rodou.sort()).toEqual(['resumo_do_dia', 'vendas_do_periodo']);
    expect(resultados(l.pedidos, 1).map((r) => r.tool_use_id)).toEqual(['a', 'b', 'c']);
    expect(JSON.parse(resultados(l.pedidos, 1)[2].content)).toMatchObject({ repetida: true });
    expect(fim.trilha.ferramentas!.map((f) => !!f.repetida)).toEqual([false, false, true]);
  });

  it(`a falha igual roda ${FALHAS_IGUAIS_MAX} vezes; a seguinte volta como erro sem rodar`, async () => {
    const l = montar(
      [pede(['propor_procedimento', 'a', { o: 1 }]), pede(['propor_procedimento', 'b', { o: 1 }]), pede(['propor_procedimento', 'c', { o: 1 }]), fala('Não consegui.')],
      (n) => n === 'propor_procedimento',
    );
    const fim = await responderComFerramentas(l.portas, [], 'resolve');
    expect(l.rodou).toEqual(Array(FALHAS_IGUAIS_MAX).fill('propor_procedimento'));
    const [terceira] = resultados(l.pedidos, 3);
    expect(terceira.is_error).toBe(true);
    expect(JSON.parse(terceira.content).erro).toContain('não foi feita de novo');
    expect(fim.trilha.ferramentas!.map((f) => [f.ok, !!f.repetida])).toEqual([
      [false, false],
      [false, false],
      [false, true],
    ]);
  });

  it('a ação que deu certo no meio libera a mesma consulta depois (o que mudou pode mudar a resposta)', async () => {
    const l = montar([pede(['resumo_do_dia', 'a']), pede(['propor_procedimento', 'b']), pede(['resumo_do_dia', 'c']), fala('Feito.')]);
    await responderComFerramentas(l.portas, [], 'faz e confere');
    expect(l.rodou).toEqual(['resumo_do_dia', 'propor_procedimento', 'resumo_do_dia']);
  });

  it('a barrada conta no teto de ferramentas da pergunta (não abre espaço para repetir sem fim)', async () => {
    const roteiro: RespostaDaIa[] = [];
    for (let i = 0; i < 6; i++) roteiro.push(pede(['resumo_do_dia', `t${i}`, { dia: 'hoje' }], ['resumo_do_dia', `u${i}`, { dia: 'hoje' }]));
    const l = montar(roteiro);
    const fim = await responderComFerramentas(l.portas, [], 'de novo e de novo');
    expect(l.rodou).toEqual(['resumo_do_dia']);
    expect(fim.trilha.ferramentas!.length).toBeLessThanOrEqual(10);
    expect(fim.trilha.ferramentas!.filter((f) => f.repetida).length).toBe(fim.trilha.ferramentas!.length - 1);
  });
});
