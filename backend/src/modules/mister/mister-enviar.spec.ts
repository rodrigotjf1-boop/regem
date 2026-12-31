// O "ENVIAR 4" DIGITADO TEM QUATRO DONOS: o pedido de exame à clínica (SS4), a pergunta à operadora do vale (LP5), o pedido de orçamento da manutenção
// (M4) e as compras (F5); os três últimos numeram na mesma fila. Aqui, a quem a entrada pergunta primeiro e o que acontece com a frase que não é de
// nenhum; o que cada um responde está nas provas deles (a da clínica, em `mister-enviar-saude.spec.ts`; a da operadora, em `mister-lucro-pg.spec.ts`).
import { Logger } from '@nestjs/common';
import { MisterEntradaService } from './mister-entrada.service';
import { MisterLucroService } from './mister-lucro.service';
import { MisterOrcamentosService } from './mister-orcamentos.service';

type Entrada = Pick<MisterEntradaService, 'registrarEnviar'> & { enviou(texto: string, quem: unknown): Promise<boolean> };
const QUEM = { telefone: '552155550100', vinculos: [], wamid: null };

describe('o "enviar" digitado, entre a manutenção e as compras', () => {
  const nova = (): Entrada => new (MisterEntradaService as any)();
  /** Quem respondeu, na ordem em que a entrada perguntou. */
  const com = (e: Entrada, manutencao: boolean | Error, compras: boolean | Error): string[] => {
    const perguntou: string[] = [];
    const dono = (nome: string, r: boolean | Error) => (): Promise<boolean> => (perguntou.push(nome), r instanceof Error ? Promise.reject(r) : Promise.resolve(r));
    // Registradas ao contrário: a ordem é da entrada, e não de quem sobe primeiro.
    e.registrarEnviar('compras', dono('compras', compras));
    e.registrarEnviar('manutencao', dono('manutenção', manutencao));
    return perguntou;
  };

  it('a manutenção responde primeiro; o que não é dela vai às compras, e o que não é de ninguém segue como pergunta', async () => {
    const casos: Array<[boolean, boolean, boolean, string[]]> = [
      [true, true, true, ['manutenção']],
      [false, true, true, ['manutenção', 'compras']],
      [false, false, false, ['manutenção', 'compras']],
    ];
    for (const [manutencao, compras, tratou, quais] of casos) {
      const e = nova();
      const perguntou = com(e, manutencao, compras);
      expect([await e.enviou('enviar 9', QUEM), perguntou]).toEqual([tratou, quais]);
    }
  });

  it('com as quatro áreas, a saúde é a primeira: a frase que não é da clínica passa à operadora do vale, à manutenção e às compras', async () => {
    const casos: Array<[quem: string | null, perguntou: string[]]> = [
      ['saúde', ['saúde']],
      ['lucro', ['saúde', 'lucro']],
      ['manutenção', ['saúde', 'lucro', 'manutenção']],
      ['compras', ['saúde', 'lucro', 'manutenção', 'compras']],
      [null, ['saúde', 'lucro', 'manutenção', 'compras']],
    ];
    for (const [dono, quais] of casos) {
      const e = nova();
      const perguntou = com(e, dono === 'manutenção', dono === 'compras');
      e.registrarEnviar('lucro', async () => (perguntou.push('lucro'), dono === 'lucro'));
      e.registrarEnviar('saude', async () => (perguntou.push('saúde'), dono === 'saúde'));
      expect([dono, await e.enviou('enviar 9', QUEM), perguntou]).toEqual([dono, dono !== null, quais]);
    }
  });

  it('o pedido de orçamento chega à entrada como a manutenção', async () => {
    const e = nova();
    const perguntou = com(e, false, true);
    const porta = { registrarOrcamentos: () => undefined };
    const orcamentos: MisterOrcamentosService = new (MisterOrcamentosService as any)(undefined, porta, porta, undefined, undefined, undefined, e);
    const enviar = jest.spyOn(orcamentos, 'enviar').mockResolvedValue(true);
    orcamentos.onModuleInit();
    expect([await e.enviou('enviar 9', QUEM), perguntou]).toEqual([true, []]);
    expect(enviar).toHaveBeenCalledWith('enviar 9', QUEM);
  });

  it('a pergunta à operadora do vale chega à entrada como o lucro, antes da manutenção e das compras', async () => {
    const e = nova();
    const perguntou = com(e, true, true);
    const porta = { registrarLucro: () => undefined, registrarAndamento: () => undefined, registrarPergunta: () => undefined };
    const lucro: MisterLucroService = new (MisterLucroService as any)(undefined, porta, porta, undefined, undefined, undefined, e);
    const enviar = jest.spyOn(lucro, 'enviar').mockResolvedValue(true);
    lucro.onModuleInit();
    expect([await e.enviou('enviar 9', QUEM), perguntou]).toEqual([true, []]);
    expect(enviar).toHaveBeenCalledWith('enviar 9', QUEM);
  });

  it('a frase que não está sozinha não chega a ninguém, e sem dono nenhum ela é conversa', async () => {
    const e = nova();
    expect(await e.enviou('enviar 9', QUEM)).toBe(false);
    const perguntou = com(e, true, true);
    for (const texto of ['pode enviar 9', 'enviar 9 agora', 'enviar', '9']) expect([texto, await e.enviou(texto, QUEM)]).toEqual([texto, false]);
    expect(perguntou).toEqual([]);
  });

  it('a que falhou não segura a outra, e o registro não leva a mensagem do banco', async () => {
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const e = nova();
      const perguntou = com(e, Object.assign(new Error('Failed query: select nome from fornecedor'), { code: '57014' }), true);
      expect([await e.enviou('enviar 9', QUEM), perguntou]).toEqual([true, ['manutenção', 'compras']]);
      expect(erro.mock.calls.map(([m]) => String(m))).toEqual([expect.stringContaining('57014')]);
      expect(JSON.stringify(erro.mock.calls)).not.toContain('fornecedor');
    } finally {
      erro.mockRestore();
    }
  });
});
