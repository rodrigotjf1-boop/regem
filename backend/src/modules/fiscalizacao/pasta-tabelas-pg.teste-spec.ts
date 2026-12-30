import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { abrirALoja, insere, type LojaDoFiscal } from './a-loja-do-fiscal.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS TABELAS DA PASTA (mig 644): entram duas vezes sem mudar nada, e o banco recusa o que a tela nunca poderia mandar.

const A_644 = readFileSync(join(__dirname, '../../../../database/migrations/644_pasta_da_fiscalizacao.sql'), 'utf8').replace(/\r\n/g, '\n');

export function provaDasTabelas(url: () => string): void {
  describe('as tabelas da pasta', () => {
    let l: LojaDoFiscal;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());

    const recusa = (tabela: string, v: Record<string, unknown>): Promise<string> => insere(l.pool, tabela, v).then(() => 'entrou', (e) => e.constraint ?? e.message);
    const resumo = 'a'.repeat(64);

    it('a migration não apaga nada, e aplicada de novo confere tudo', async () => {
      expect(A_644).toMatch(/^-- @cloud-only\n/);
      expect(A_644.toLowerCase()).not.toContain('drop');
      const c = new Client({ connectionString: url() });
      await c.connect();
      try {
        await c.query('begin');
        const r = (await c.query(A_644)) as unknown as { rows: { objeto: string; ok: boolean }[] }[];
        await c.query('commit');
        const conferencia = r[r.length - 1].rows;
        expect(conferencia.filter((x) => !x.ok)).toEqual([]);
        expect(conferencia).toHaveLength(11);
      } finally {
        await c.end();
      }
    });

    it('um número por papel em cada empresa, dias inteiros de no máximo um ano, e o texto só entra cifrado', async () => {
      const [um, outro] = [randomUUID(), randomUUID()];
      for (const id of [um, outro]) await insere(l.pool, 'fiscalizacao_caso', { id, tenant_id: l.T, unidade_id: l.CENTRO });
      await insere(l.pool, 'fiscalizacao_pasta', { caso_id: um, tenant_id: l.T, numero: 1 });
      const nova = (mais: Record<string, unknown>) => recusa('fiscalizacao_pasta', { caso_id: outro, tenant_id: l.T, numero: 2, ...mais });
      expect(await nova({ numero: 1 })).toBe('uq_fiscalizacao_pasta_numero');
      expect(await nova({ de: '2027-01-01' })).toBe('ck_fiscalizacao_pasta_dias');
      expect(await nova({ de: '2027-03-01', ate: '2027-01-01' })).toBe('ck_fiscalizacao_pasta_dias');
      expect(await nova({ de: '2026-01-01', ate: '2027-01-02' })).toBe('ck_fiscalizacao_pasta_dias');
      expect(await nova({ texto: 'escrito às claras', texto_de: resumo })).toContain('texto');
      expect(await nova({ texto: 'v1:abc' })).toBe('ck_fiscalizacao_pasta_texto');
      expect(await nova({ de: '2026-01-01', ate: '2027-01-01', texto: 'v1:abc', texto_de: resumo })).toBe('entrou');
    });

    it('a liberação do dado de cliente e a história não mudam depois de gravadas, e o campo é de lista fechada', async () => {
      const caso = randomUUID();
      await insere(l.pool, 'fiscalizacao_caso', { id: caso, tenant_id: l.T, unidade_id: l.CENTRO });
      const libera = (mais: Record<string, unknown> = {}) => ({ tenant_id: l.T, caso_id: caso, campos: ['nome'], de: '2027-04-06', ate: '2027-04-06', motivo: 'Relação de compradores', chave: randomUUID(), ...mais });
      expect(await recusa('fiscalizacao_pasta_cliente', libera({ campos: ['cpf'] }))).toContain('campos');
      expect(await recusa('fiscalizacao_pasta_cliente', libera({ campos: [] }))).toContain('campos');
      expect(await recusa('fiscalizacao_pasta_cliente', libera({ motivo: 'oi' }))).toContain('motivo');
      expect(await recusa('fiscalizacao_pasta_cliente', libera({ ate: '2027-05-08' }))).toBe('ck_fiscalizacao_pasta_cliente_dias');
      expect(await recusa('fiscalizacao_pasta_cliente', libera({ de: '2027-04-07' }))).toBe('ck_fiscalizacao_pasta_cliente_dias');
      await insere(l.pool, 'fiscalizacao_pasta_cliente', libera());
      await expect(l.q(`update fiscalizacao_pasta_cliente set campos = array['telefone'] where caso_id = $1`, [caso])).rejects.toThrow('não muda depois de gravado');
      await insere(l.pool, 'fiscalizacao_pasta_evento', { tenant_id: l.T, caso_id: caso, tipo: 'baixou' });
      await expect(l.q(`update fiscalizacao_pasta_evento set tipo = 'mandou' where caso_id = $1`, [caso])).rejects.toThrow('não muda depois de gravado');
    });

    it('o papel do advogado tem o resumo do contato e não tem pessoa do escritório; o arquivo apagado guarda o nome e o resumo', async () => {
      const papel = (mais: Record<string, unknown> = {}) => ({
        tenant_id: l.T, que: 'fiscalizacao', de_id: randomUUID(), nome: 'Dr. Reis', conteudo: 'v1:abc', link_hash: (randomUUID() + randomUUID()).replace(/-/g, '').slice(0, 64), vale_ate: '2027-04-20',
        vence_em: '2027-04-21T03:00:00Z', chave: randomUUID(), para: 'advogado', contato_hash: resumo, ...mais,
      });
      expect(await recusa('pacote_avulso', papel({ contato_hash: null }))).toBe('ck_pacote_avulso_para');
      expect(await recusa('pacote_avulso', papel({ para: 'escritorio' }))).toBe('ck_pacote_avulso_para');
      const de = randomUUID();
      const primeiro = await insere(l.pool, 'pacote_avulso', papel({ de_id: de }));
      expect(await recusa('pacote_avulso', papel({ de_id: de }))).toBe('uq_pacote_avulso_vivo_advogado');
      expect(await recusa('pacote_avulso', papel({ chave: primeiro.chave }))).toBe('uq_pacote_avulso_chave_advogado');
      const arquivo = { tenant_id: l.T, nome: 'pasta.zip', mime: 'application/zip', conteudo: Buffer.from('x'), bytes: 1, sha256: resumo };
      expect(await recusa('pacote_avulso_arquivo', { ...arquivo, conteudo: null })).toBe('ck_pacote_avulso_arquivo_apagado');
      const a = await insere(l.pool, 'pacote_avulso_arquivo', arquivo);
      await l.q(`update pacote_avulso_arquivo set conteudo = null, apagado_em = clock_timestamp() where id = $1`, [a.id]);
      expect((await l.q(`select nome, sha256 from pacote_avulso_arquivo where id = $1`, [a.id]))[0]).toEqual({ nome: 'pasta.zip', sha256: resumo });
    });
  });
}
