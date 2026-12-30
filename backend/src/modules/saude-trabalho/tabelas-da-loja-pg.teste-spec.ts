import { randomUUID } from 'node:crypto';
import type { BancoDaSaude } from './banco-da-saude.teste-spec';
import { PARTES_DO_CORPO } from './regras-da-saude';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS TABELAS DA LOJA E DO ACIDENTE (mig 642): o que o banco recusa mesmo que o código erre.

export function provaDasTabelasDaLoja(banco: BancoDaSaude): void {
  const { q, T } = banco;
  const recusa = (p: Promise<unknown>): Promise<string> => p.then(() => 'passou', (e: Error) => e.message);
  const base = () => ({ tenant_id: T, unidade_id: banco.centro.id, pedido: randomUUID(), anotado_por_nome: 'Paula Presidente' });
  const acidente = async (mais: Record<string, unknown> = {}): Promise<string> =>
    banco.novo('sst_acidente', { ...base(), colaborador_id: await banco.pessoa(T, 'Sofia', banco.centro), dia: '2027-02-22', hora: '21:40', ...mais });

  describe('a migration 642', () => {
    it('roda duas vezes, e a conferência dela dá certo em todas as linhas', () => {
      expect(banco.conferenciaDaLoja).toHaveLength(15);
      expect(banco.conferenciaDaLoja.filter((l) => l.ok !== true)).toEqual([]);
    });

    it('as partes do corpo do banco são as da tela, e nenhuma outra entra', async () => {
      for (const parte of Object.keys(PARTES_DO_CORPO)) expect([parte, await recusa(acidente({ parte }))]).toEqual([parte, 'passou']);
      expect(await recusa(acidente({ parte: 'queimadura de segundo grau' }))).toContain('ck_sst_acidente_parte');
    });

    it('o número da comunicação só entra com o dia em que ela saiu, e a ficha aponta para o afastamento do ponto', async () => {
      expect(await recusa(acidente({ numero: '2027.123' }))).toContain('ck_sst_acidente_numero');
      const id = await acidente({ numero: '2027.123', comunicado_em: '2027-02-23', numero_em: new Date() });
      const [{ pessoa }] = await q('select colaborador_id::text as pessoa from sst_acidente where id = $1', [id]);
      const fora = await banco.novo('ponto_afastamento', { tenant_id: T, colaborador_id: pessoa, primeiro_dia: '2027-02-23', dias: 5 });
      await q('update sst_acidente set afastamento_id = $2 where id = $1', [id, fora]);
      // O ponto desfez o afastamento: a ficha fica, sem ele.
      await q('delete from ponto_afastamento where id = $1', [fora]);
      expect(await q('select afastamento_id, numero from sst_acidente where id = $1', [id])).toEqual([{ afastamento_id: null, numero: '2027.123' }]);
    });

    it('de quem é o caso, de que loja e quem o abriu não mudam; o que se anotou de uma vez também não', async () => {
      const id = await acidente();
      expect(await recusa(q('update sst_acidente set unidade_id = $2 where id = $1', [id, banco.norte.id]))).toContain('não muda depois de gravado');
      expect(await recusa(q(`update sst_acidente set anotado_por_nome = 'Outro' where id = $1`, [id]))).toContain('não muda depois de gravado');
      const acao = await banco.novo('sst_acao', { ...base(), o_que: 'Barreira na porta', quem: 'Paula', ate: '2027-03-01' });
      expect(await recusa(q(`update sst_acao set ate = '2027-06-01' where id = $1`, [acao]))).toContain('não muda depois de gravado');
      await q(`update sst_acao set feita_em = '2027-02-23' where id = $1`, [acao]);
      expect(await recusa(q(`update sst_acao set feita_em = '2027-02-25' where id = $1`, [acao]))).toContain('o carimbo feita_em não muda');
    });

    it('a foto é de uma ação ou de um caso, nunca das duas nem de nenhuma', async () => {
      const foto = { tenant_id: T, arquivo: Buffer.from('uma foto'), arquivo_mime: 'image/png', arquivo_bytes: 8, arquivo_sha256: 'x' };
      expect(await recusa(banco.novo('sst_foto', foto))).toContain('ck_sst_foto_de_que');
      const acao_id = await banco.novo('sst_acao', { ...base(), o_que: 'Barreira na porta', quem: 'Paula', ate: '2027-03-01' });
      const acidente_id = await acidente();
      expect(await recusa(banco.novo('sst_foto', { ...foto, acao_id, acidente_id }))).toContain('ck_sst_foto_de_que');
      await banco.novo('sst_foto', { ...foto, acidente_id });
      expect(await recusa(banco.novo('sst_foto', { ...foto, acidente_id }))).toContain('uq_sst_foto_acidente');
    });

    it('o papel que vai ao escritório só entra cifrado, e um link vivo por pessoa', async () => {
      const pessoa_id = await banco.novo('pacote_pessoa', { tenant_id: T, nome: 'Carla do Escritório', cuida: 'folha', email: 'folha@escritorio.example', whatsapp: '5511900000001' });
      const papel = () => ({
        tenant_id: T, pessoa_id, que: 'acidente', de_id: '00000000-0000-4000-8000-000000000001', nome: 'Carla', conteudo: 'v1:abc', link_hash: randomUUID().replace(/-/g, '').repeat(2),
        vale_ate: '2027-03-25', vence_em: '2027-03-26T03:00:00Z', chave: randomUUID(),
      });
      expect(await recusa(banco.novo('pacote_avulso', { ...papel(), conteudo: 'Sofia caiu' }))).toContain('conteudo');
      await banco.novo('pacote_avulso', papel());
      expect(await recusa(banco.novo('pacote_avulso', papel()))).toContain('uq_pacote_avulso_vivo');
      // O tipo é livre na forma, e a lista fica no código. O do acidente é sempre de alguém do escritório.
      for (const que of ['', 'a', 'Acidente', 'de fora', 'x'.repeat(31)]) expect([que, await recusa(banco.novo('pacote_avulso', { ...papel(), que }))]).toEqual([que, expect.stringContaining('ck_pacote_avulso_que')]);
      expect(await recusa(banco.novo('pacote_avulso', { ...papel(), pessoa_id: null }))).toContain('ck_pacote_avulso_pessoa');
      await banco.novo('pacote_avulso', { ...papel(), que: 'outro_papel', pessoa_id: null });
    });
  });
}
