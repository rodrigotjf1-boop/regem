import { randomUUID } from 'node:crypto';
import type { BancoDasAvaliacoes } from './banco-das-avaliacoes.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MIGRATION 647 no banco de verdade: aplicada duas vezes, com a conferência dela, e o que o banco recusa sozinho.

/** O fim de uma gravação: "gravou" ou o nome da trava que a recusou. */
const fim = (p: Promise<unknown>): Promise<string> => p.then(() => 'gravou', (e: any) => e.constraint ?? e.message);

export function provaDaMigration(banco: BancoDasAvaliacoes): void {
  const { T, T2 } = banco;

  describe('a migration 647', () => {
    it('a conferência dela, rodada na segunda vez, dá certo em todas as linhas', () => {
      expect(banco.conferenciaDaqui.filter((l) => !l.ok)).toEqual([]);
      expect(banco.conferenciaDaqui).toHaveLength(6);
    });

    it('a mesma avaliação é uma linha só em cada empresa, e o mesmo toque só publica uma', async () => {
      const externo_id = `av-${randomUUID()}`;
      const envio_pedido = randomUUID();
      const nova = (o: Record<string, unknown> = {}) => banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00'], o);
      expect(await fim(nova({ externo_id }))).toBe('gravou');
      expect(await fim(nova({ externo_id }))).toBe('uq_avaliacao_externa_no_lugar');
      expect(await fim(nova({ externo_id, t: T2, unidade_id: null }))).toBe('gravou');
      const mandada = { envio_pedido, envio_situacao: 'mandando', envio_texto: 'Desculpe pelo frio.', envio_em: '2027-01-14T13:00:00Z' };
      expect(await fim(nova(mandada))).toBe('gravou');
      expect(await fim(nova(mandada))).toBe('uq_avaliacao_externa_envio');
    });

    it('o banco recusa o que não existe: lugar, nota, envio sem o texto, motivo inventado e Google com pedido', async () => {
      const nova = (o: Record<string, unknown>, lugar: 'ifood' | 'google' = 'ifood') => fim(banco.deFora(lugar, banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00'], o));
      expect(await nova({ lugar: 'outro' })).toBe('ck_avaliacao_externa_lugar');
      expect(await nova({ nota: 6 })).toBe('ck_avaliacao_externa_nota');
      expect(await nova({ no_lugar: 'talvez' })).toBe('ck_avaliacao_externa_no_lugar');
      expect(await nova({ envio_situacao: 'conferindo' })).toBe('ck_avaliacao_externa_envio');
      expect(await nova({ dispensada_em: '2027-01-14T13:00:00Z', dispensada_motivo: 'porque sim' })).toBe('ck_avaliacao_externa_dispensada');
      expect(await nova({ dispensada_em: '2027-01-14T13:00:00Z' })).toBe('ck_avaliacao_externa_dispensada');
      expect(await nova({ pedido_id: randomUUID() }, 'google')).toBe('ck_avaliacao_externa_google');
      expect(await nova({ unidade_id: null }, 'google')).toBe('ck_avaliacao_externa_google');
    });

    it('o acesso do Google só entra cifrado, e o mesmo perfil não serve a duas lojas', async () => {
      const liga = (loja: string, o: Record<string, unknown> = {}) =>
        fim(banco.q(
          `insert into avaliacao_google (unidade_id, tenant_id, situacao, acesso_cifrado, perfil) values ($1, $2, $3, $4, $5)`,
          [loja, T, o.situacao ?? 'ligada', o.acesso ?? 'v1:cifrado', o.perfil === undefined ? 'accounts/1/locations/2' : o.perfil],
        ));
      expect(await liga(banco.centro.id, { acesso: 'em-claro' })).toBe('ck_avaliacao_google_acesso');
      expect(await liga(banco.centro.id, { perfil: null })).toBe('ck_avaliacao_google_perfil');
      expect(await liga(banco.centro.id)).toBe('gravou');
      expect(await liga(banco.norte.id)).toBe('uq_avaliacao_google_perfil');
      expect(await liga(banco.norte.id, { perfil: null, situacao: 'escolher' })).toBe('gravou');
    });

    it('nenhuma coluna guarda o nome de quem avaliou', async () => {
      const colunas = (await banco.q(`select column_name as c from information_schema.columns where table_schema = current_schema() and table_name = 'avaliacao_externa'`)).map((x) => x.c as string);
      expect(colunas.filter((c) => /nome|cliente|autor|reviewer|telefone|email/.test(c)).sort()).toEqual(['dispensada_por_nome', 'envio_por_nome', 'respondida_por_nome']);
    });
  });
}
