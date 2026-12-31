import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { abrirALoja, insere, type LojaDoFiscal } from '../fiscalizacao/a-loja-do-fiscal.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS TABELAS DOS CONTRATOS (mig 660): entram duas vezes sem mudar nada, e o banco recusa o que a tela nunca poderia mandar.

const A_660 = readFileSync(join(__dirname, '../../../../database/migrations/660_contratos_da_loja.sql'), 'utf8').replace(/\r\n/g, '\n');

export function provaDasTabelas(url: () => string): void {
  describe('as tabelas dos contratos', () => {
    let l: LojaDoFiscal;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());

    const recusa = (tabela: string, v: Record<string, unknown>): Promise<string> => insere(l.pool, tabela, v).then(() => 'entrou', (e) => e.constraint ?? e.message);
    const contrato = (mais: Record<string, unknown> = {}) => ({ id: randomUUID(), tenant_id: l.T, unidade_id: l.CENTRO, tipo: 'aluguel', nome: 'Aluguel da Loja Centro', ...mais });

    it('a migration não apaga nada, e aplicada de novo confere tudo', async () => {
      expect(A_660).toMatch(/^-- @cloud-only\n/);
      expect(A_660.toLowerCase()).not.toMatch(/\bdrop\b/);
      const c = new Client({ connectionString: url() });
      await c.connect();
      try {
        await c.query('begin');
        const r = (await c.query(A_660)) as unknown as { rows: { objeto: string; ok: boolean }[] }[];
        await c.query('commit');
        const conferencia = r[r.length - 1].rows;
        expect(conferencia.filter((x) => !x.ok)).toEqual([]);
        expect(conferencia).toHaveLength(11);
      } finally {
        await c.end();
      }
    });

    it('nenhuma das oito abre porta para a API pública do banco', async () => {
      const abertas = await l.q(`select p.tablename from pg_policies p where p.tablename like 'contrato\\_loja%' and not ('regem_rls' = any(p.roles))`);
      expect(abertas).toEqual([]);
    });

    it('o ramo é só do serviço, o certificado é só da segurança, e a data conferida existe', async () => {
      expect(await recusa('contrato_loja', contrato({ ramo: 'internet' }))).toBe('ck_contrato_loja_ramo');
      expect(await recusa('contrato_loja', contrato({ tipo: 'servico' }))).toBe('ck_contrato_loja_ramo');
      expect(await recusa('contrato_loja', contrato({ tipo: 'servico', ramo: 'internet', certificado_ate: '2027-05-01' }))).toBe('ck_contrato_loja_certificado');
      expect(await recusa('contrato_loja', contrato({ conferido_em: new Date() }))).toBe('ck_contrato_loja_conferido');
      expect(await recusa('contrato_loja', contrato({ valor_centavos: 0 }))).toContain('valor_centavos');
      expect(await recusa('contrato_loja', contrato({ tipo: 'servico', ramo: 'seguranca', certificado_ate: '2027-05-01' }))).toBe('entrou');
    });

    it('um papel é de um contrato só, até ele ser encerrado', async () => {
      const papelId = randomUUID();
      await insere(l.pool, 'vencimento_papel', { id: papelId, tenant_id: l.T, unidade_id: l.CENTRO, tipo: 'aluguel', categoria: 'contrato_seguro', nome: 'Contrato do aluguel', quem_abre: 'presidente' });
      const um = contrato({ papel_id: papelId });
      expect(await recusa('contrato_loja', um)).toBe('entrou');
      expect(await recusa('contrato_loja', contrato({ papel_id: papelId }))).toBe('uq_contrato_loja_papel');
      await l.q(`update contrato_loja set encerrado_em = now() where id = $1`, [um.id]);
      expect(await recusa('contrato_loja', contrato({ papel_id: papelId }))).toBe('entrou');
    });

    it('um boleto por mês, uma queda por hora, e o índice diz o mês e a fonte', async () => {
      const c = contrato();
      await insere(l.pool, 'contrato_loja', c);
      const boleto = (mais: Record<string, unknown> = {}) => ({
        id: randomUUID(), tenant_id: l.T, contrato_id: c.id, mes: '2027-01-01', base_centavos: 885_000, veio_centavos: 974_000, certo_centavos: 940_401, indice: 'IGP-M',
        indice_centesimos: 626, indice_mes: '2026-11-01', fonte: 'Site do instituto', ...mais,
      });
      expect(await recusa('contrato_loja_reajuste', boleto({ mes: '2027-01-15' }))).toContain('mes');
      expect(await recusa('contrato_loja_reajuste', boleto({ fonte: '' }))).toContain('fonte');
      const primeiro = boleto();
      expect(await recusa('contrato_loja_reajuste', primeiro)).toBe('entrou');
      expect(await recusa('contrato_loja_reajuste', boleto())).toBe('uq_contrato_loja_reajuste_mes');
      await l.q(`update contrato_loja_reajuste set desfeito_em = now() where id = $1`, [primeiro.id]);
      expect(await recusa('contrato_loja_reajuste', boleto())).toBe('entrou');
      const queda = (mais: Record<string, unknown> = {}) => ({ id: randomUUID(), tenant_id: l.T, contrato_id: c.id, dia: '2027-01-08', das: '20:10', ate: '22:25', ...mais });
      expect(await recusa('contrato_loja_queda', queda({ ate: '20:10' }))).toBe('ck_contrato_loja_queda_horas');
      expect(await recusa('contrato_loja_queda', queda())).toBe('entrou');
      expect(await recusa('contrato_loja_queda', queda({ ate: '23:00' }))).toBe('uq_contrato_loja_queda_hora');
    });

    it('a história e a pasta que saiu não mudam depois de gravadas', async () => {
      const c = contrato();
      await insere(l.pool, 'contrato_loja', c);
      await insere(l.pool, 'contrato_loja_evento', { tenant_id: l.T, contrato_id: c.id, acao: 'guardou' });
      await insere(l.pool, 'contrato_loja_pasta', { tenant_id: l.T, contrato_id: c.id, itens: ['contrato'], nomes: 'Dr. Reis', chave: randomUUID() });
      expect(await recusa('contrato_loja_pasta', { tenant_id: l.T, contrato_id: c.id, itens: [], nomes: 'Dr. Reis', chave: randomUUID() })).toContain('itens');
      expect(await recusa('contrato_loja_evento', { tenant_id: l.T, contrato_id: c.id, acao: 'assinou' })).toContain('acao');
      for (const tabela of ['contrato_loja_evento', 'contrato_loja_pasta'])
        await expect(l.q(`update ${tabela} set criado_em = now() where contrato_id = $1`, [c.id])).rejects.toThrow('não muda depois de gravado');
    });
  });
}
