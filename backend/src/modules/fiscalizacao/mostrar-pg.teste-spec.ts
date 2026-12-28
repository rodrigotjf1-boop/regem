import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { AuthUser } from '../../auth/auth-user';
import { CardapioPapelService } from '../cardapio-papel/cardapio-papel.service';
import { LojaDoFiscal, abrirALoja, codigo, insere, pararORelogio, soltarORelogio } from './a-loja-do-fiscal.teste-spec';
import { ORGAOS, type Orgao } from './fiscalizacao.regras';
import { PapeisParaMostrarService } from './mostrar.service';
import { OQueALojaTem, semearOQueALojaTem } from './o-que-a-loja-tem.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS PAPÉIS PARA MOSTRAR com o banco (QF2): cada linha lida de onde o papel já mora. A Loja Norte é a do protótipo; a do Centro não tem nada guardado.

export function provaDoQueMostrar(url: () => string): void {
  describe('os papéis para mostrar', () => {
    let l: LojaDoFiscal;
    let alvara: string;
    let guardar: OQueALojaTem['guardar'];
    const doOrgao = (u: AuthUser, orgao: Orgao, lojaId?: string) => l.mostrar.listar(u, u.unidadeId ?? null, { orgao, ...(lojaId ? { lojaId } : {}) });
    const linhas = async (u: AuthUser, orgao: Orgao, lojaId?: string) => (await doOrgao(u, orgao, lojaId)).papeis.map((p) => [p.id, p.rotulo, p.sub]);

    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
      ({ alvara, guardar } = await semearOQueALojaTem(l));
      // Os que nunca se mostram: nem buscados eles são.
      for (const [tipo, nome] of [['seguro', 'SEGURO-DA-LOJA'], ['aluguel', 'CONTRATO-DO-PONTO'], ['socio', 'CONTRATO-SOCIAL'], ['auto_infracao', 'AUTO-DA-VIGILANCIA']]) await guardar(tipo, nome, '2027-12-01');
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });

    it('cada órgão lê de onde o papel já mora, e a planilha conta os brancos dos dois meses', async () => {
      const vigi = await doOrgao(l.paulo, 'vigilancia');
      expect([vigi.orgao, vigi.lojaId, vigi.loja, vigi.costuma, vigi.prontos, vigi.total, vigi.nota]).toEqual([
        'vigilancia', l.NORTE, 'Loja Norte', 'A Vigilância costuma pedir:', 2, 5, 'O que está incompleto aparece incompleto. Mostre como está.',
      ]);
      expect(await linhas(l.paulo, 'vigilancia')).toEqual([
        ['sanitaria', 'Pronto', 'Vale até 30/09/2027'], ['temperatura', 'Incompleta', '3 espaços em branco em março'], ['procedimentos', 'Confira na loja', 'Ainda não está no Regem'],
        ['curso', 'Confira na loja', 'Ainda não está no Regem'], ['pragas', 'Pronto', 'Os comprovantes estão em Vencimentos'],
      ]);
      expect(vigi.papeis[1].portas).toEqual([{ tipo: 'planilha', mes: '2027-03', lojaId: l.NORTE, nome: 'Março' }, { tipo: 'planilha', mes: '2027-04', lojaId: l.NORTE, nome: 'Abril' }]);
      expect(await linhas(l.paulo, 'procon')).toEqual([
        ['cardapio', 'Pronto', 'Impresso em 02/03/2027, com os preços de hoje'], ['codigo', 'Confira na loja', 'Um exemplar à vista do cliente'],
        ['taxa', 'Pronto', 'Escrita como opcional no cardápio e na conta'], ['notas', 'Pronto', 'Estão em Recebimento: 2 desde 01/03'],
      ]);
      expect((await linhas(l.paulo, 'trabalho'))[0]).toEqual(['ponto', 'Pronto', '2 pessoas com ponto desde 01/03']);
      expect((await linhas(l.paulo, 'bombeiros')).slice(0, 2)).toEqual([['bombeiros', 'Pronto', 'Vale até 12/11/2028'], ['extintores', 'Pronto', 'Vencem em 20/10/2027']]);
      expect([await linhas(l.paulo, 'prefeitura'), (await linhas(l.paulo, 'balanca')).length, (await linhas(l.paulo, 'outro')).map((x) => x[1])]).toEqual([
        [['alvara', 'Pronto', 'Vale até 10/12/2027']], 1, ['Pronto', 'Pronto', 'Pronto'],
      ]);
      // A loja que mede pelo Regem ganha o atalho "Medir" na visita.
      expect([(await l.visitas.ver(l.paulo, l.NORTE)).medir, (await l.visitas.ver(l.marina, l.CENTRO)).medir]).toEqual([[l.NORTE], []]);
    });

    it('contrato, seguro, papel de sócio e auto não saem para ninguém', async () => {
      for (const u of [l.paulo, l.sergio])
        for (const orgao of ORGAOS) expect(JSON.stringify(await doOrgao(u, orgao, u === l.sergio ? l.NORTE : undefined))).not.toMatch(/SEGURO-DA-LOJA|CONTRATO-DO-PONTO|CONTRATO-SOCIAL|AUTO-DA-VIGILANCIA/);
    });

    it('a loja que não guarda nada no Regem: a tela diz isso, linha por linha', async () => {
      expect(await linhas(l.marina, 'vigilancia')).toEqual([
        ['sanitaria', 'Falta', 'Não está guardado no Regem'], ['temperatura', 'Confira na loja', 'A loja não mede pelo Regem. Mostre a planilha de papel, como ela está'],
        ['procedimentos', 'Confira na loja', 'Ainda não está no Regem'], ['curso', 'Confira na loja', 'Ainda não está no Regem'],
        ['pragas', 'Falta', "Controle de pragas: não está guardado no Regem. Limpeza da caixa-d'água: não está guardado no Regem"],
      ]);
      // O cardápio de papel é um só para a empresa; a taxa, só da loja que cobra.
      expect((await linhas(l.marina, 'procon')).map((x) => [x[0], x[1]])).toEqual([['cardapio', 'Pronto'], ['codigo', 'Confira na loja'], ['notas', 'Pronto']]);
      expect((await linhas(l.marina, 'trabalho'))[0]).toEqual(['ponto', 'Confira na loja', 'Ninguém marcou o ponto pelo Regem desde 01/03']);
      await insere(l.pool, 'cozinha_config', { id: randomUUID(), tenant_id: l.T, unidade_id: l.CENTRO, ligada: true });
      expect((await linhas(l.marina, 'vigilancia'))[1]).toEqual(['temperatura', 'Confira na loja', 'Nenhuma medida anotada ainda no Regem']);
    });

    it('com o ajuste desligado, a gerente vê como está, sem abrir; o papel guardado só para o presidente, nem a data', async () => {
      const abre = async (u: AuthUser, loja?: string) => (await doOrgao(u, 'outro', loja)).papeis.map((p) => [p.rotulo, p.portas.length]);
      expect(await abre(l.paulo)).toEqual([['Pronto', 1], ['Pronto', 1], ['Pronto', 1]]);
      await l.q(`update vencimento_papel set quem_abre = 'presidente' where id = $1`, [alvara]);
      expect([await abre(l.paulo), await abre(l.sergio, l.NORTE)]).toEqual([[['Com o presidente', 0], ['Pronto', 1], ['Pronto', 1]], [['Pronto', 1], ['Pronto', 1], ['Pronto', 1]]]);
      expect(JSON.stringify(await doOrgao(l.paulo, 'outro'))).not.toMatch(/10\/12\/2027/);
      const { versao } = await l.ajustes.ver(l.sergio);
      await l.ajustes.salvar(l.sergio, { versao, gerentePapeis: false });
      const semAbrir = await doOrgao(l.paulo, 'vigilancia');
      expect([semAbrir.papeis.flatMap((p) => p.portas), semAbrir.nota]).toEqual([[], 'O que está incompleto aparece incompleto. Mostre como está. Para abrir um papel por aqui, peça ao presidente.']);
      expect((await doOrgao(l.sergio, 'vigilancia', l.NORTE)).papeis.flatMap((p) => p.portas).length).toBe(5);
      await l.ajustes.salvar(l.sergio, { versao: versao + 1, gerentePapeis: true });
      await l.q(`update vencimento_papel set quem_abre = 'loja' where id = $1`, [alvara]);
    });

    it('o papel suspeito, o apagado e o que já foi renovado ficam de fora', async () => {
      const outra = await guardar('alvara', 'Alvará falso', '2029-01-01');
      await insere(l.pool, 'vencimento_ficha', { papel_id: outra, tenant_id: l.T, versao: 1, suspeito: true });
      expect(await linhas(l.paulo, 'prefeitura')).toEqual([['alvara', 'Pronto', 'Vale até 10/12/2027']]);
      await l.q(`delete from vencimento_ficha where papel_id = $1`, [outra]);
      expect(await linhas(l.paulo, 'prefeitura')).toEqual([['alvara', 'Pronto', 'Vale até 01/01/2029']]);
      await l.vencimentos.apagar(l.sergio, null, outra);
      expect(await linhas(l.paulo, 'prefeitura')).toEqual([['alvara', 'Pronto', 'Vale até 10/12/2027']]);
    });

    it('o ponto da loja que usa a Secullum sai por lá', async () => {
      await insere(l.pool, 'secullum_loja', { tenant_id: l.T, unidade_id: l.NORTE, usa_ponto_oficial: true, empresa_documento: '12345678000195', tipo_relogio: 'rep_p' });
      expect((await linhas(l.paulo, 'trabalho'))[0]).toEqual(['ponto', 'Confira na loja', 'O ponto desta loja é na Secullum. O espelho sai por lá']);
      await l.q(`delete from secullum_loja where tenant_id = $1`, [l.T]);
    });

    it('cada um na sua loja: o presidente diz qual, a gerente é sempre a dela, e a outra empresa só vê a dela', async () => {
      await expect(doOrgao(l.sergio, 'procon')).rejects.toMatchObject(codigo('ESCOLHA_A_LOJA'));
      await expect(doOrgao(l.marina, 'procon', l.NORTE)).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
      await expect(doOrgao(l.vizinha, 'procon', l.NORTE)).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
      await expect(l.mostrar.listar(l.suporte, null, { orgao: 'procon', lojaId: l.NORTE })).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      expect((await linhas(l.vizinho, 'procon')).map((x) => [x[0], x[1]])).toEqual([['cardapio', 'Confira na loja'], ['codigo', 'Confira na loja'], ['notas', 'Confira na loja']]);
      expect((await linhas(l.vizinho, 'outro')).map((x) => x[1])).toEqual(['Falta', 'Falta', 'Falta']);
    });

    it('a leitura que falha vira uma linha que diz isso; as outras saem, e o log não leva o que foi lido', async () => {
      const dialeto = new PgDialect();
      const db: any = drizzle(l.pool);
      const comFalha = new Proxy(db, {
        get: (alvo: any, nome) =>
          nome !== 'execute'
            ? alvo[nome]
            : (c: any) => (/from (recebimento|ponto_marcacao)/.test(dialeto.sqlToQuery(c.getSQL()).sql) ? Promise.reject(Object.assign(new Error('canceling statement\ndetalhe: SEGREDO-LIDO'), { code: '57014' })) : alvo.execute(c)),
      });
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      try {
        const servico = new PapeisParaMostrarService(comFalha, new CardapioPapelService(db, l.auditoria));
        const naoLi = ['Confira na loja', 'Não consegui ler isto agora. Mostre o papel da loja'];
        const procon = await servico.listar(l.paulo, l.NORTE, { orgao: 'procon' });
        expect(procon.papeis.map((p) => [p.id, p.rotulo, p.sub]).filter((x) => x[0] !== 'codigo')).toEqual([
          ['cardapio', 'Pronto', 'Impresso em 02/03/2027, com os preços de hoje'], ['taxa', 'Pronto', 'Escrita como opcional no cardápio e na conta'], ['notas', ...naoLi],
        ]);
        expect((await servico.listar(l.paulo, l.NORTE, { orgao: 'trabalho' })).papeis.map((p) => [p.rotulo, p.sub])[0]).toEqual(naoLi);
        expect(log.mock.calls.map((c) => c[0])).toEqual(['notas', 'ponto'].map((f) => `Papéis para mostrar ao fiscal, ${f}: [57014] canceling statement`));
        expect(JSON.stringify(log.mock.calls)).not.toContain('SEGREDO-LIDO');
      } finally {
        log.mockRestore();
      }
    });
  });
}
