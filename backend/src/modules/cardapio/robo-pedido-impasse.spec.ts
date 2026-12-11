import 'reflect-metadata';
import { RoboPedidoService } from './robo-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CARRINHO DO ATENDENTE NO IMPASSE DO BANCO (achado do vigia de código, 10/12/2026): "ferramenta mexer_no_pedido falhou:
// deadlock detected". Duas mensagens do mesmo cliente ao mesmo tempo se cruzam nas travas da transação do carrinho (o
// `vencer`, o `insert … on conflict` e o `for update`) e o Postgres derruba uma com 40P01 — a transação dela volta inteira.
// Agora ela é refeita do começo (ERR-481: só grava no banco, com chave; a mudança é pura e recebe o carrinho de agora).
// Sem banco: a transação falsa reproduz a queda no `for update` da 1ª tentativa.

const CTX: any = {
  cfg: { tenantId: '00000000-0000-4000-8000-000000000001' },
  conversa: { telefone: '5532999990000', chave: '32999990000' },
};
const LINHA = {
  id: '00000000-0000-4000-8000-0000000000c1',
  tenant_id: CTX.cfg.tenantId,
  telefone: CTX.conversa.telefone,
  telefone_chave: CTX.conversa.chave,
  itens: [],
  entrega: null,
  pagamento: null,
  versao: 3,
  status: 'aberto',
  observacao: null,
};
const impasse = () => Object.assign(new Error('deadlock detected'), { code: '40P01' });

// O serviço só com o que o `mudar` usa: o banco (a transação falsa) e o log.
function montar(quedas: Array<() => Error>) {
  const svc: any = Object.create(RoboPedidoService.prototype);
  const gravados: any[] = [];
  let tentativas = 0;
  svc.db = {
    transaction: async (fn: (tx: any) => Promise<any>) => {
      tentativas++;
      const queda = quedas.shift();
      let chamadas = 0;
      const tx = {
        // 1ª = o `vencer`, 2ª = o `insert … on conflict`, 3ª = o `select … for update` (onde o impasse acontece).
        execute: async () => {
          chamadas++;
          if (queda && chamadas === 3) throw queda();
          return { rows: [LINHA] };
        },
        update: () => ({
          set: (v: any) => ({
            where: () => ({
              returning: async () => {
                gravados.push(v);
                return [{ ...LINHA, observacao: v.observacao, versao: LINHA.versao + 1 }];
              },
            }),
          }),
        }),
      };
      return fn(tx);
    },
  };
  svc.logger = { warn: jest.fn() };
  return { svc, gravados, tentativas: () => tentativas };
}

describe('carrinho do atendente: o impasse do banco refaz a transação (vigia, 10/12/2026)', () => {
  it('a 1ª tentativa cai no impasse (40P01): refaz, a mudança vale uma vez e o log diz o motivo', async () => {
    const { svc, gravados, tentativas } = montar([impasse]);
    const mudanca = jest.fn(() => ({ observacao: 'sem cebola' }));
    const r = await svc.mudar(CTX, mudanca);
    expect(tentativas()).toBe(2);
    expect(mudanca).toHaveBeenCalledTimes(1); // a 1ª caiu antes de ler o carrinho
    expect(gravados).toHaveLength(1);
    expect(gravados[0]).toMatchObject({ observacao: 'sem cebola' });
    expect(r).toMatchObject({ recusa: null, mudou: true });
    expect(r.carrinho).toMatchObject({ observacao: 'sem cebola', versao: 4 });
    expect(svc.logger.warn).toHaveBeenCalledTimes(1);
    expect(svc.logger.warn.mock.calls[0][0]).toMatch(/40P01 deadlock detected — refazendo \(tentativa 2\)/);
  });

  it('a falha de serialização (40001) também refaz; outro erro sobe na hora, sem refazer', async () => {
    const serializacao = () => Object.assign(new Error('could not serialize access'), { code: '40001' });
    const a = montar([serializacao]);
    await expect(a.svc.mudar(CTX, () => ({ observacao: 'x' }))).resolves.toMatchObject({ mudou: true });
    expect(a.tentativas()).toBe(2);

    const coluna = () => Object.assign(new Error('column "x" does not exist'), { code: '42703' });
    const b = montar([coluna]);
    await expect(b.svc.mudar(CTX, () => ({ observacao: 'x' }))).rejects.toMatchObject({ code: '42703' });
    expect(b.tentativas()).toBe(1);
    expect(b.gravados).toEqual([]);
  });

  it('três impasses seguidos: desiste e a falha sobe (a ferramenta responde que não deu)', async () => {
    const { svc, gravados, tentativas } = montar([impasse, impasse, impasse]);
    await expect(svc.mudar(CTX, () => ({ observacao: 'x' }))).rejects.toMatchObject({ code: '40P01' });
    expect(tentativas()).toBe(3);
    expect(gravados).toEqual([]);
  });

  it('a mudança que não muda nada não grava, também depois de refazer', async () => {
    const { svc, gravados, tentativas } = montar([impasse]);
    const r = await svc.mudar(CTX, () => ({ observacao: null }));
    expect(tentativas()).toBe(2);
    expect(gravados).toEqual([]);
    expect(r).toMatchObject({ recusa: null, mudou: false });
  });
});
