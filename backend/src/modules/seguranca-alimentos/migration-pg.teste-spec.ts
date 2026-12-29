import { randomUUID } from 'node:crypto';
import type { BancoDosAlimentos } from './banco-dos-alimentos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MIGRATION 637 no banco de verdade: aplicada duas vezes, com a conferência dela, e o que o banco recusa sozinho.

/** O fim de uma gravação: "gravou" ou o nome da trava que a recusou. */
const fim = (p: Promise<unknown>): Promise<string> => p.then(() => 'gravou', (e: any) => e.constraint ?? e.message);

export function provaDaMigration(banco: BancoDosAlimentos): void {
  const { q, T } = banco;

  describe('a migration 637', () => {
    it('a conferência dela, rodada na segunda vez, dá certo em todas as linhas', () => {
      expect(banco.conferenciaDosAlimentos.filter((l) => !l.ok)).toEqual([]);
      expect(banco.conferenciaDosAlimentos).toHaveLength(19);
    });

    it('o que foi anotado não muda: só o carimbo de desfeito entra, uma vez, sobre o vazio', async () => {
      const pessoa = await banco.pessoa(T, 'Bia', banco.centro, { funcao: 'Cozinheira' });
      const id = await banco.novo('sst_curso', { tenant_id: T, colaborador_id: pessoa, dia: '2026-08-12', horas: 8, certificado: true, pedido: randomUUID() });
      expect(await fim(q(`update sst_curso set horas = 40 where id = $1`, [id]))).not.toBe('gravou');
      expect(await fim(q(`update sst_curso set desfeito_em = now(), desfeito_por_nome = 'Paula' where id = $1`, [id]))).toBe('gravou');
      expect(await fim(q(`update sst_curso set desfeito_em = null where id = $1`, [id]))).not.toBe('gravou');
      // Desfeito, o mesmo curso entra de novo; valendo, não entra duas vezes.
      const outro = () => banco.novo('sst_curso', { tenant_id: T, colaborador_id: pessoa, dia: '2026-08-12', horas: 8, certificado: true, pedido: randomUUID() });
      expect(await fim(outro())).toBe('gravou');
      expect(await fim(outro())).toBe('uq_sst_curso_igual');
    });

    it('o banco recusa o que não existe: horas zero, peça com nome livre, origem sem o caso e a foto sem a data', async () => {
      const pessoa = await banco.pessoa(T, 'Davi', banco.centro, { funcao: 'Chapeiro' });
      const produto = await banco.produto('Costela na brasa');
      const daqui = { tenant_id: T, unidade_id: banco.centro.id };
      expect(await fim(banco.novo('sst_curso', { tenant_id: T, colaborador_id: pessoa, dia: '2026-08-12', horas: 0, certificado: true, pedido: randomUUID() }))).toBe('ck_sst_curso_horas');
      expect(await fim(banco.novo('alimentos_config', { ...daqui, curso_onde: 'javascript:alert(1)' }))).toBe('ck_alimentos_config_onde');
      expect(await fim(banco.novo('alimentos_pia', { ...daqui, nome: 'Cozinha', foto_ref: 'x' }))).toBe('ck_alimentos_pia_foto');
      expect(await fim(banco.novo('alimentos_fora_de_venda', { ...daqui, produto_id: produto, origem: 'caso', pedido: randomUUID() }))).toBe('ck_alimentos_fora_de_venda_origem');
      expect(await fim(banco.novo('alimentos_mandado', { ...daqui, colaborador_id: pessoa, o_que: 'curso', versao: 2, para_o_dia: '2027-01-20', pedido: randomUUID() }))).toBe('ck_alimentos_mandado_versao');
      expect(await fim(banco.novo('alimentos_procedimento', { ...daqui, peca: 'higiene', texto: '[]' }))).toBe('ck_alimentos_procedimento_regra');
    });

    it('o mesmo prato não fica fora de venda duas vezes na mesma loja, nem em todas; depois que volta, pode sair de novo', async () => {
      const produto = await banco.produto('Costela na brasa');
      const tirar = (loja: string | null) => banco.novo('alimentos_fora_de_venda', { tenant_id: T, unidade_id: loja, produto_id: produto, origem: 'a_mao', pedido: randomUUID() });
      expect(await fim(tirar(banco.centro.id))).toBe('gravou');
      expect(await fim(tirar(banco.centro.id))).toBe('uq_alimentos_fora_de_venda_aberto');
      expect(await fim(tirar(banco.norte.id))).toBe('gravou');
      expect(await fim(tirar(null))).toBe('gravou');
      expect(await fim(tirar(null))).toBe('uq_alimentos_fora_de_venda_aberto');
      await q(`update alimentos_fora_de_venda set voltou_em = now() where produto_id = $1`, [produto]);
      expect(await fim(tirar(null))).toBe('gravou');
    });
  });
}
