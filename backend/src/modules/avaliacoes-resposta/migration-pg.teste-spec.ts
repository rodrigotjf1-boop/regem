import { randomUUID } from 'node:crypto';
import type { BancoDasAvaliacoes } from './banco-das-avaliacoes.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS MIGRATIONS 647 e 662 no banco de verdade: aplicadas duas vezes, com a conferência delas, e o que o banco recusa sozinho.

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

  describe('a migration 662', () => {
    const { q } = banco;
    const desculpa = (o: Record<string, unknown> = {}) =>
      fim(banco.novo('avaliacao_desculpa', { tenant_id: T, unidade_id: banco.centro.id, pedido_id: randomUUID(), tentativa: randomUUID(), texto: 'Pedimos desculpa.', dia: '2027-01-14', situacao: 'mandada', ...o }));

    it('a conferência dela, rodada na segunda vez, dá certo em todas as linhas', () => {
      expect(banco.conferenciaDosProblemas.filter((l) => !l.ok)).toEqual([]);
      expect(banco.conferenciaDosProblemas).toHaveLength(8);
    });

    it('uma desculpa por pedido, por caso e por toque; a que falhou não segura a seguinte', async () => {
      const [pedido_id, caso_id, tentativa] = [randomUUID(), randomUUID(), randomUUID()];
      expect(await desculpa({ pedido_id, situacao: 'falhou' })).toBe('gravou');
      expect(await desculpa({ pedido_id, tentativa })).toBe('gravou');
      expect(await desculpa({ pedido_id })).toBe('uq_avaliacao_desculpa_pedido');
      expect(await desculpa({ pedido_id, situacao: 'falhou' })).toBe('gravou');
      expect(await desculpa({ tentativa })).toBe('uq_avaliacao_desculpa_tentativa');
      expect(await desculpa({ pedido_id: null, caso_id })).toBe('gravou');
      expect(await desculpa({ pedido_id: null, caso_id })).toBe('uq_avaliacao_desculpa_caso');
      // A mesma chave noutra empresa é outra coisa.
      expect(await desculpa({ tenant_id: T2, unidade_id: null, pedido_id, tentativa })).toBe('gravou');
    });

    it('o banco recusa a desculpa de ninguém, o valor sem o que foi junto e a situação inventada', async () => {
      expect(await desculpa({ pedido_id: null })).toBe('ck_avaliacao_desculpa_de_quem');
      expect(await desculpa({ valor_centavos: 990 })).toBe('ck_avaliacao_desculpa_compensacao');
      expect(await desculpa({ compensacao: 'cupom', valor_centavos: 990 })).toBe('ck_avaliacao_desculpa_compensacao');
      expect(await desculpa({ compensacao: 'dinheiro', brinde_nome: 'Pix', valor_centavos: 990 })).toBe('ck_avaliacao_desculpa_compensacao');
      expect(await desculpa({ situacao: 'talvez' })).toBe('ck_avaliacao_desculpa_situacao');
      expect(await desculpa({ via: 'email' })).toBe('ck_avaliacao_desculpa_via');
      expect(await desculpa({ compensacao: 'cupom', brinde_nome: 'Pudim da casa', valor_centavos: 990 })).toBe('gravou');
    });

    it('o limite nasce vazio, entra inteiro ou não entra, e o do mês nunca é menor que o do dia', async () => {
      await q('insert into avaliacao_ajuste (tenant_id) values ($1)', [T]);
      const [l] = await q('select limite_caso_centavos as caso, limite_mes_centavos as mes, avisar_ate, tom, quem_manda, so_conversa_aberta, resumo_semanal, ler_google from avaliacao_ajuste where tenant_id = $1', [T]);
      expect(l).toEqual({ caso: null, mes: null, avisar_ate: 2, tom: 'proximo', quem_manda: 'gerente', so_conversa_aberta: true, resumo_semanal: true, ler_google: true });
      const muda = (caso: number | null, dias: number | null, dia: number | null, mes: number | null) =>
        fim(q('update avaliacao_ajuste set limite_caso_centavos = $2, limite_cliente_dias = $3, limite_dia_centavos = $4, limite_mes_centavos = $5 where tenant_id = $1', [T, caso, dias, dia, mes]));
      expect(await muda(1500, null, null, null)).toBe('ck_avaliacao_ajuste_limite');
      expect(await muda(0, 60, 6000, 40000)).toBe('ck_avaliacao_ajuste_limite');
      expect(await muda(1500, 60, 1000, 40000)).toBe('ck_avaliacao_ajuste_limite');
      expect(await muda(1500, 60, 6000, 5000)).toBe('ck_avaliacao_ajuste_limite');
      expect(await muda(1500, 60, 6000, 40000)).toBe('gravou');
      expect(await muda(null, null, null, null)).toBe('gravou');
    });

    it('uma linha por pedido em quem teve problema; o lugar e o motivo só da lista; resolvida só com o que foi feito', async () => {
      const pedido_id = randomUUID();
      const problema = (o: Record<string, unknown>) => fim(banco.novo('avaliacao_problema', { tenant_id: T, unidade_id: banco.centro.id, pedido_id, ...o }));
      expect(await problema({ conferencia: 'saiu_sem' })).toBe('ck_avaliacao_problema_conferencia');
      expect(await problema({ dispensa: 'porque sim', dispensada_em: '2027-01-14T13:00:00Z' })).toBe('ck_avaliacao_problema_dispensa');
      expect(await problema({ conferencia: 'saiu_sem', conferida_em: '2027-01-14T13:00:00Z' })).toBe('gravou');
      expect(await problema({})).toBe('uq_avaliacao_problema_pedido');
      const reclamacao = (o: Record<string, unknown>) =>
        fim(banco.novo('avaliacao_reclamacao', { tenant_id: T, unidade_id: banco.centro.id, tentativa: randomUUID(), lugar: 'balcao', chegou_em: '2027-01-13T13:00:00Z', o_que: 'Esperou demais no balcão.', ...o }));
      expect(await reclamacao({ lugar: 'jornal' })).toBe('ck_avaliacao_reclamacao_lugar');
      expect(await reclamacao({ resolvida_dia: '2027-01-14' })).toBe('ck_avaliacao_reclamacao_resolvida');
      expect(await reclamacao({ resolvida_dia: '2027-01-14', feito: 'A equipe refez o prato.' })).toBe('gravou');
      const registro = (motivo: string, dia: string | null = null, como: string | null = null) =>
        fim(q('insert into avaliacao_registro (avaliacao_id, tenant_id, unidade_id, chegou_em, motivo, resolvida_dia, como) values ($1, $2, $3, now(), $4, $5, $6)', [randomUUID(), T, banco.centro.id, motivo, dia, como]));
      expect(await registro('texto livre')).toBe('ck_avaliacao_registro_motivo');
      expect(await registro('atraso', '2027-01-14')).toBe('ck_avaliacao_registro_como');
      expect(await registro('atraso', '2027-01-14', 'o que o cliente escreveu')).toBe('ck_avaliacao_registro_como');
      expect(await registro('atraso', '2027-01-14', 'falei')).toBe('gravou');
      expect(await registro('atraso')).toBe('gravou');
    });

    it('o registro do mês não tem onde guardar nome, telefone nem o texto do Google', async () => {
      const colunas = async (t: string) => (await q('select column_name as c from information_schema.columns where table_schema = current_schema() and table_name = $1', [t])).map((x) => x.c as string);
      expect((await colunas('avaliacao_registro')).sort()).toEqual(['avaliacao_id', 'chegou_em', 'como', 'guardada_em', 'motivo', 'resolvida_dia', 'tenant_id', 'unidade_id']);
      expect((await colunas('avaliacao_reclamacao')).filter((c) => /nome|cliente|telefone|email/.test(c)).sort()).toEqual(['criada_por_nome', 'mudada_por_nome']);
    });
  });
}
