import { randomUUID } from 'node:crypto';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { AvisoDaContaController } from '../aviso-da-conta/aviso-da-conta.controller';
import { AvisoDaContaService } from '../aviso-da-conta/aviso-da-conta.service';
import { HOJE, onde, type BancoDoSalao, type QuemMexe } from './banco-do-salao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A TELA DE LANÇAR LÊ, nos dois lados: na nuvem com a chave, no servidor da loja só com a linha que desceu. Tudo o que falta responde "nada
// muda", e nunca um erro que trave a comanda. O motivo que a venda grava tem a prova dele em `vendas/total-da-venda-pg.spec.ts`.

const NADA = { ligado: false, regras: {}, produtos: {}, show: false, noite: null };

export function provaDoAvisoNaConta(banco: BancoDoSalao): void {
  const { q, T, T2 } = banco;

  describe('o aviso na hora de lançar', () => {
    let quem: QuemMexe;
    let aviso: AvisoDaContaService;
    let couvert: string;
    let minima: string;
    const ler = (loja: string | null = banco.centro.id, terminal: string | null = null, t = T) => aviso.ler(t, loja, terminal);
    /** Como no servidor da loja: sem a chave, que lá não existe. */
    async function naLoja<V>(f: () => Promise<V>): Promise<V> {
      const antes = [process.env.EDGE_MODE, process.env.REGRAS_DO_SALAO];
      process.env.EDGE_MODE = 'true';
      delete process.env.REGRAS_DO_SALAO;
      try {
        return await f();
      } finally {
        if (antes[0] === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = antes[0];
        process.env.REGRAS_DO_SALAO = antes[1];
      }
    }

    beforeEach(async () => {
      quem = await banco.quemMexe();
      aviso = new AvisoDaContaService(banco.db);
      await banco.contar(quem.gerente, banco.centro);
      couvert = await banco.novo('produto', { tenant_id: T, nome: 'Couvert artístico', tipo: 'produzido', preco_venda: 12 });
      minima = await banco.novo('produto', { tenant_id: T, nome: 'Consumação mínima', tipo: 'produzido', preco_venda: 60 });
      const { versao } = ((await banco.porta.asCobrancas(quem.gerente, onde(quem.gerente), {})) as any).lojas[0];
      await banco.porta.marcarItens(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id, versao, itens: [{ id: couvert, tipo: 'couvert' }, { id: minima, tipo: 'minima' }] });
    });

    it('é de quem lança: o Balcão ou as Mesas, e nada além da loja dela', () => {
      expect(Reflect.getMetadata(REQUIRE_PERM, AvisoDaContaController)).toEqual({ umaDe: ['pdv', 'mesas'] });
    });

    it('diz o que cada item é e a regra do lugar; com o show marcado, o couvert passa sem aviso', async () => {
      const a = await ler();
      expect(a).toEqual({
        ligado: true, produtos: { [couvert]: 'couvert', [minima]: 'minima' }, show: false, noite: HOJE,
        regras: {
          couvert: { titulo: 'Hoje não tem show marcado', texto: expect.any(String) }, minima: { titulo: 'Consumação mínima não pode ser cobrada', texto: expect.any(String) },
          multa: { titulo: 'Multa por comanda perdida não pode ser cobrada', texto: expect.any(String) }, balcao: { titulo: 'No balcão, os 10% não se cobram', texto: expect.any(String) },
        },
      });
      await banco.show(quem.gerente, banco.centro, HOJE);
      expect((await ler()).show).toBe(true);
      // Às 02:00 a noite ainda é a do show; depois das 05:00 é outra.
      jest.setSystemTime(new Date('2027-01-20T05:00:00Z'));
      expect(await ler()).toMatchObject({ show: true, noite: HOJE });
      jest.setSystemTime(new Date('2027-01-20T08:30:00Z'));
      expect(await ler()).toMatchObject({ show: false, noite: '2027-01-20' });
    });

    it('no servidor da loja vale a linha que desceu, sem a chave; a regra que passou do dia dela para sozinha', async () => {
      expect(await naLoja(() => ler())).toMatchObject({ ligado: true, produtos: { [couvert]: 'couvert', [minima]: 'minima' } });
      await q(`update salao_na_conta set regras = jsonb_set(regras, '{couvert,ate}', '"2027-01-18"') where unidade_id = $1`, [banco.centro.id]);
      const a = await naLoja(() => ler());
      expect([Object.keys(a.regras).sort(), a.produtos]).toEqual([['balcao', 'minima', 'multa'], { [minima]: 'minima' }]);
      await q(`update salao_na_conta set regras = '{}' where unidade_id = $1`, [banco.centro.id]);
      expect(await naLoja(() => ler())).toEqual(NADA);
    });

    it('desligado é nada, dos dois lados: a chave, o ajuste da loja, a linha que não veio e a tabela que a loja ainda não tem', async () => {
      delete process.env.REGRAS_DO_SALAO;
      try {
        expect(await ler()).toEqual(NADA);
        await banco.rotina.derivarTodas(T); // a volta da nuvem com a chave desligada
      } finally {
        process.env.REGRAS_DO_SALAO = '1';
      }
      expect(await naLoja(() => ler())).toEqual(NADA);
      expect(await ler(banco.norte.id)).toEqual(NADA);
      const semTabela = new AvisoDaContaService({ execute: async () => Promise.reject(Object.assign(new Error('relation does not exist'), { code: '42P01' })) } as any);
      expect(await naLoja(() => semTabela.ler(T, banco.centro.id))).toEqual(NADA);
      const fora = new AvisoDaContaService({ execute: async () => Promise.reject(new Error('banco fora')) } as any);
      await expect(fora.ler(T, banco.centro.id)).rejects.toThrow('banco fora');
    });

    it('a loja é a do caixa pareado, e não a de quem pede; a outra empresa não lê nada', async () => {
      const caixa = await banco.novo('equipamento', { tenant_id: T, unidade_id: banco.centro.id, tipo: 'pdv', nome: 'Caixa', token: randomUUID(), ativo: true });
      try {
        expect((await ler(banco.norte.id, caixa)).ligado).toBe(true);
        expect((await ler(null, caixa)).ligado).toBe(true);
        expect(await ler(null)).toEqual(NADA); // duas lojas e ninguém disse qual
        expect(await ler(banco.centro.id, null, T2)).toEqual(NADA);
        expect(await ler(null, caixa, T2)).toEqual(NADA);
        expect((await ler(banco.centro.id, 'isto-nao-e-um-id')).ligado).toBe(true);
      } finally {
        await q(`delete from equipamento where id = $1`, [caixa]);
      }
    });
  });
}
