import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { BancoDaSaude } from './banco-da-saude.teste-spec';
import { SaudeTrabalhoRotina } from './saude-trabalho.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE É DE QUEM SAIU, PELO PRAZO DO AJUSTE: o que sai, o que fica e o que acontece quando uma empresa falha. Hoje é 23/02/2027.

const TABELAS = ['sst_exame', 'sst_mudanca', 'sst_treino', 'sst_entrega', 'sst_marcacao', 'sst_papel'];

export function provaDoExpurgo(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const rotina = (trilha: any = banco.auditoria) => new SaudeTrabalhoRotina(banco.db, trilha);
  /** Quem ainda tem alguma coisa anotada, e em quantas das cinco tabelas. */
  const deQuem = async (): Promise<Record<string, number>> => {
    const r: Array<{ nome: string; n: number }> = await q(
      `select c.nome, count(distinct x.t)::int as n from (${TABELAS.slice(0, 5).map((t) => `select colaborador_id, '${t}' as t from ${t}`).join(' union all ')}) x
         join colaborador c on c.id = x.colaborador_id group by c.nome order by c.nome`);
    return Object.fromEntries(r.map((l) => [l.nome, l.n]));
  };
  const fotos = async (): Promise<number> => (await q(`select count(*)::int as n from sst_papel`))[0].n;

  /** Uma pessoa com uma linha de cada coisa, e a foto de cada papel que ela assinou. */
  const comTudo = async (nome: string, t = T): Promise<string> => {
    const id = await banco.pessoa(t, nome, t === T ? banco.centro : null);
    await banco.exame(id, { dia: '2019-03-04' });
    await banco.mudanca(id, '2019-05-06', await banco.funcao(t, 'Chapeiro'));
    const papel = (deQue: Record<string, string>) =>
      banco.novo('sst_papel', { tenant_id: t, ...deQue, arquivo: Buffer.from('uma foto'), arquivo_mime: 'image/png', arquivo_bytes: 8, arquivo_sha256: randomUUID() });
    await papel({ treino_id: await banco.treino(id, { treino: 'moedor', dia: '2019-03-05' }) });
    await papel({ entrega_id: await banco.entrega(id, { peca: 'Luva de aço', dia: '2019-03-06' }) });
    await banco.novo('sst_marcacao', {
      tenant_id: t, numero: 1, unidade_id: banco.centro.id, colaborador_id: id, exame: 'rotina', para_o_dia: '2019-03-04', clinica: 'Clínica da Praça', por_onde: 'whatsapp', pedido: randomUUID(),
    });
    return id;
  };

  describe('o que é de quem saiu', () => {
    it('sai cinco anos depois da saída, com a foto do papel; de quem trabalha, de quem voltou e de quem não se sabe se saiu, nada sai', async () => {
      await banco.saiu(await comTudo('Saiu há mais'), '2022-02-22');
      await banco.saiu(await comTudo('Completa hoje'), '2022-02-23');
      await comTudo('Trabalha');
      const voltou = await comTudo('Voltou');
      await banco.saiu(voltou, '2020-01-10');
      await q(`update colaborador set deleted_at = null, status = 'ativo' where id = $1`, [voltou]);
      await q(`update colaborador set status = 'bloqueado' where id = $1`, [await comTudo('Bloqueada sem a data')]);
      // Excluída do cadastro sem o desligamento: vale o dia da exclusão, no fuso da loja.
      const excluida = async (nome: string, quando: string) => q(`update colaborador set deleted_at = $2 where id = $1`, [await comTudo(nome), quando]);
      await excluida('Excluída às 23h da véspera', '2022-02-23T02:00:00Z');
      await excluida('Excluída à 0h30 do dia', '2022-02-23T03:30:00Z');
      expect(await fotos()).toBe(14);

      expect(await rotina().tirarOsAntigos()).toEqual({ pessoas: 2, falharam: 0 });
      expect(await deQuem()).toEqual({ 'Bloqueada sem a data': 5, 'Completa hoje': 5, 'Excluída à 0h30 do dia': 5, Trabalha: 5, Voltou: 5 });
      expect(await fotos()).toBe(10);
      // A trilha diz quantas, e nenhum nome.
      expect((await banco.trilha('expurgo'))[0]).toEqual({ detalhe: { pessoas: 2, anos: 5 }, de: null, loja: null });
      expect((await q(`select actor_tipo, actor_id, origem from audit_log where tenant_id = $1 and acao = 'saude_trabalho_expurgo' order by seq desc limit 1`, [T]))[0]).toEqual({
        actor_tipo: 'sistema', actor_id: null, origem: 'rotina',
      });

      // A volta seguinte não acha nada e não escreve nada; no dia seguinte, sai quem completou o prazo.
      const antes = await banco.naTrilha('expurgo');
      expect(await rotina().tirarOsAntigos()).toEqual({ pessoas: 0, falharam: 0 });
      expect(await banco.naTrilha('expurgo')).toBe(antes);
      expect(await rotina().tirarOsAntigos(new Date('2027-02-24T07:10:00Z'))).toEqual({ pessoas: 2, falharam: 0 });
      expect(Object.keys(await deQuem())).toEqual(['Bloqueada sem a data', 'Trabalha', 'Voltou']);
    });

    it('o prazo é o que o presidente de cada empresa escolheu: 2, 5 ou 20 anos', async () => {
      for (const [nome, dia] of [['Há dois anos', '2025-02-22'], ['Há um ano', '2026-02-22']]) {
        await banco.saiu(await comTudo(nome), dia);
        await banco.saiu(await comTudo(`${nome}, na outra`, T2), dia);
      }
      await q(`insert into sst_ajuste (tenant_id, guardar_anos) values ($1, 2)`, [T]);
      // Só o de T: a outra empresa segue com os cinco anos.
      expect(await rotina().tirarOsAntigos()).toEqual({ pessoas: 1, falharam: 0 });
      expect(Object.keys(await deQuem())).toEqual(['Há dois anos, na outra', 'Há um ano', 'Há um ano, na outra']);
      expect((await banco.trilha('expurgo'))[0].detalhe).toEqual({ pessoas: 1, anos: 2 });
      // Com vinte anos, quem saiu há seis ainda fica.
      await q(`update sst_ajuste set guardar_anos = 20 where tenant_id = $1`, [T]);
      expect(await rotina().tirarOsAntigos(new Date('2032-03-01T07:10:00Z'), T)).toEqual({ pessoas: 0, falharam: 0 });
      expect(await rotina().tirarOsAntigos(new Date('2032-03-01T07:10:00Z'))).toEqual({ pessoas: 2, falharam: 0 });
      expect(Object.keys(await deQuem())).toEqual(['Há um ano']);
    });

    it('a empresa que falha não segura a outra, e sem a linha na trilha nada sai', async () => {
      await banco.saiu(await comTudo('Daqui'), '2020-01-10');
      await banco.saiu(await comTudo('Da outra', T2), '2020-01-10');
      const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const soADaqui = { registrarNaTransacao: (tx: any, e: any) => (e.tenantId === T ? banco.semTrilha : banco.auditoria).registrarNaTransacao(tx, e) };
        expect(await rotina(soADaqui).tirarOsAntigos()).toEqual({ pessoas: 1, falharam: 1 });
        expect(await deQuem()).toEqual({ Daqui: 5 });
        expect(await fotos()).toBe(2);
        expect(aviso.mock.calls).toEqual([['O expurgo da saúde e segurança não saiu numa empresa nesta volta (falha de propósito); fica para a próxima.']]);
      } finally {
        aviso.mockRestore();
      }
      expect(await rotina().tirarOsAntigos()).toEqual({ pessoas: 1, falharam: 0 });
      expect(await deQuem()).toEqual({});
    });
  });
}
