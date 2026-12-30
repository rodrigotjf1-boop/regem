import { randomUUID } from 'node:crypto';
import { MOTIVO_NA_TRILHA } from '../../common/aviso-da-conta';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigos, HOJE, onde, recusou, SABADO_PASSADO, type BancoDoSalao, type Conta, type QuemMexe } from './banco-do-salao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS COBRANÇAS DA CONTA contra o Postgres de verdade: que contas entram, o que cada um vê, a decisão que vale até a conta que a pessoa viu e o
// que cada item do cardápio é. Todas as horas são escritas: nada aqui depende do dia em que a prova roda.


export function provaDasCobrancas(banco: BancoDoSalao): void {
  const { q, T, T2 } = banco;

  describe('as cobranças da conta', () => {
    let quem: QuemMexe;
    /** Os itens do cardápio da prova. */
    let item: Record<'couvert' | 'multa' | 'minima' | 'costela' | 'agua', string>;

    const conta = (o: Conta = {}): Promise<string> => banco.conta(o);
    const aba = (u = quem.presidente): Promise<any> => banco.porta.asCobrancas(u, onde(u), {}) as any;
    const marcar = async (itens: Record<string, string | null>, u = quem.gerente, o: object = {}): Promise<any> => {
      const versao = (await aba(u)).lojas[0].versao;
      return banco.porta.marcarItens(u, onde(u), { lojaId: u.unidadeId ?? banco.centro.id, versao, itens: Object.entries(itens).map(([id, tipo]) => ({ id, tipo })), ...o });
    };
    const decidir = (c: any, o: object = {}, u = quem.gerente): Promise<any> =>
      banco.porta.decidir(u, onde(u), { lojaId: c.lojaId, id: randomUUID(), tipo: c.tipo, chave: c.chave, ate: c.ate, situacao: 'resolvida', ...o }) as any;
    const casos = (a: any) => a.cobrancas.map((c: any) => [c.tipo, c.situacao, c.quantas, c.aMais]);
    const produto = (nome: string, preco: number, o: object = {}) => banco.novo('produto', { tenant_id: T, nome, tipo: 'produzido', preco_venda: preco, ...o });
    const seguiu = (comanda: string, motivo: string, cobranca = 'couvert') =>
      banco.auditoria.registrar({
        tenantId: T, atorId: null, atorPerfil: 'execucao', tipo: 'venda', acao: MOTIVO_NA_TRILHA, detalhe: { cobranca, motivo }, origem: 'edge', unidadeId: banco.centro.id, entidadeTipo: 'comanda', entidadeId: comanda,
      } as any);

    beforeEach(async () => {
      quem = await banco.quemMexe();
      item = {
        couvert: await produto('Couvert artístico', 12), multa: await produto('Multa comanda perdida', 100), minima: await produto('Consumação mínima', 50),
        costela: await produto('Costela no bafo', 89), agua: await produto('Água', 6),
      };
    });

    it('sem contar o que a loja faz, nada é lido; depois, o nome só pergunta, e a cobrança nasce do que a loja marcou', async () => {
      await conta({ mesa: '4', minutos: 90, linhas: [[item.couvert, 2, 12]] });
      expect(await aba(quem.gerente)).toMatchObject({ cobrancas: [], lojas: [{ nome: 'Loja Centro', contou: false, itens: [], parecem: [] }] });
      await banco.contar(quem.gerente, banco.centro);
      const a = await aba(quem.gerente);
      expect(a.cobrancas).toEqual([]);
      expect(a.lojas[0].parecem.map((p: any) => [p.nome, p.parece])).toEqual([['Consumação mínima', 'minima'], ['Couvert artístico', 'couvert'], ['Multa comanda perdida', 'multa']]);
      const b = await marcar({ [item.couvert]: 'couvert', [item.multa]: 'nada' });
      expect(b.lojas[0].itens.map((i: any) => [i.nome, i.tipo])).toEqual([['Couvert artístico', 'couvert'], ['Multa comanda perdida', 'nada']]);
      expect(b.lojas[0].parecem.map((p: any) => p.nome)).toEqual(['Consumação mínima']);
      expect(casos(b)).toEqual([['couvert', 'conferir', '1 conta', null]]);
      expect((await banco.desceu(banco.centro)).produtos).toEqual({ [item.couvert]: 'couvert' });
    });

    it('cada cobrança, com as contas dela: o valor só para o presidente, e cada gerente só vê a loja dele', async () => {
      await banco.contar(quem.presidente, banco.centro);
      await banco.contar(quem.presidente, banco.norte);
      await marcar({ [item.couvert]: 'couvert', [item.multa]: 'multa', [item.minima]: 'minima' });
      const [a, b] = [await conta({ mesa: '4', minutos: 90, linhas: [[item.couvert, 2, 12]] }), await conta({ em: '2027-01-17T03:10:00Z', mesa: '7', minutos: 90, linhas: [[item.couvert, 1, 12], [item.agua, 1, 6]] })];
      await conta({ taxa: 10, linhas: [[item.costela, 1, 89]] });
      await conta({ mesa: '9', minutos: 60, taxa: 10, linhas: [[item.costela, 1, 89]] });
      await conta({ mesa: '2', minutos: 60, linhas: [[item.multa, 1, 100]] });
      const p = await aba();
      expect(p.cobrancas.map((c: any) => [c.loja, c.tipo, c.quantas, c.aMais])).toEqual([
        ['Loja Centro', 'minima', 'Nenhuma conta', 0], ['Loja Centro', 'couvert', '2 contas', 3600], ['Loja Centro', 'balcao', '1 conta', 890], ['Loja Centro', 'multa', '1 conta', 10000],
      ]);
      expect(p.cobrancas[1]).toMatchObject({
        nome: 'Couvert em noite sem show', chave: SABADO_PASSADO, dia: SABADO_PASSADO, ate: '2027-01-17T03:10:00.000000Z', totalDeContas: 2,
        contas: [{ id: b, dia: '2027-01-17', hora: '00:10', mesa: '7' }, { id: a, dia: SABADO_PASSADO, hora: '23:40', mesa: '4' }],
        regra: { lei: expect.any(String), norma: expect.any(String) },
      });
      expect(p.lojas.map((l: any) => [l.nome, l.resumo])).toEqual([['Loja Centro', { casos: 4, contas: 4, aMais: 14490 }], ['Loja Norte', { casos: 0, contas: 0, aMais: 0 }]]);
      const g = await aba(quem.gerente);
      expect([g.presidente, g.lojas.length, g.lojas[0].resumo]).toEqual([false, 1, { casos: 4, contas: 4, aMais: null }]);
      expect(g.cobrancas.every((c: any) => c.aMais === null && c.precos === null)).toBe(true);
      expect(semSorteio(g)).not.toMatch(/3600|890|10000|14490/);
      expect(await aba(quem.gerenteDoNorte)).toMatchObject({ cobrancas: [], lojas: [{ nome: 'Loja Norte' }] });
      // Nada foi mexido nas contas.
      expect(await q(`select count(*)::int as n, sum(total)::text as total from comanda where tenant_id = $1`, [T])).toEqual([{ n: 5, total: '337.80' }]);
    });

    it('não entram a conta de aplicativo, a do totem, a de quem come no salão, a cancelada, a de outra empresa, a de antes dos 30 dias nem a que não tem loja', async () => {
      await banco.contar(quem.presidente, banco.centro);
      const linhas: Conta['linhas'] = [[item.costela, 1, 89]];
      const doApp = await conta({ taxa: 10, linhas });
      await banco.novo('pedido_externo', { tenant_id: T, unidade_id: banco.centro.id, comanda_id: doApp, canal: 'ifood', external_id: randomUUID(), status: 'novo' });
      await conta({ taxa: 10, linhas, totem: true });
      await conta({ taxa: 10, linhas, consumo: 'local' });
      await conta({ taxa: 10, linhas, status: 'cancelada' });
      await conta({ taxa: 10, linhas, em: '2026-12-20T07:59:59Z' });
      await conta({ taxa: 10, linhas, loja: null });
      await conta({ taxa: 10, linhas, minutos: 2 });
      await conta({ taxa: 10, linhas, t: T2, loja: null });
      expect((await aba()).cobrancas).toEqual([]);
      await conta({ taxa: 10, linhas, em: '2026-12-20T08:00:00Z' });
      expect(casos(await aba())).toEqual([['balcao', 'conferir', '1 conta', 890]]);
    });

    it('a noite com show não é erro; o show que não aconteceu volta a ser; e quem lançou dizendo que tinha show vira pergunta', async () => {
      await banco.contar(quem.gerente, banco.centro);
      await marcar({ [item.couvert]: 'couvert' });
      const c = await conta({ mesa: '4', minutos: 90, linhas: [[item.couvert, 2, 12]] });
      await seguiu(c, 'Tem show hoje');
      const pergunta = (await aba()).cobrancas;
      expect(pergunta).toMatchObject([{ situacao: 'perguntar', aMais: 0, oque: expect.stringContaining('disse que tinha show') }]);
      const { id } = await banco.show(quem.gerente, banco.centro, SABADO_PASSADO);
      expect((await aba()).cobrancas).toEqual([]);
      await banco.porta.desmarcar(quem.gerente, onde(quem.gerente), id, { lojaId: banco.centro.id, naoTeve: true, versao: 1 });
      expect((await aba()).cobrancas).toMatchObject([{ situacao: 'perguntar', oque: expect.stringContaining('O show não aconteceu') }]);
      // Outra mesa, sem motivo nenhum: a noite volta a ser para conferir.
      await conta({ em: '2027-01-17T03:10:00Z', mesa: '7', minutos: 90, linhas: [[item.couvert, 1, 12]] });
      expect(casos(await aba())).toEqual([['couvert', 'conferir', '2 contas', 3600]]);
    });

    it('decidida, a conta fechada com microssegundos não reabre o caso; a de um microssegundo depois abre outro, só com ela', async () => {
      await banco.contar(quem.gerente, banco.centro);
      await marcar({ [item.multa]: 'multa' });
      const linhas: Conta['linhas'] = [[item.multa, 1, 100]];
      await conta({ mesa: '4', minutos: 90, linhas });
      const [caso] = (await aba(quem.gerente)).cobrancas;
      expect(caso.ate).toBe('2027-01-17T02:40:12.345678Z');
      const depois = await decidir(caso);
      expect(depois.cobrancas.map((c: any) => [c.situacao, c.quantas, c.decisao?.porNome])).toEqual([['resolvida', '1 conta', 'Gil Gerente']]);
      const [{ ate, contas }] = await q(`select to_char(ate at time zone 'UTC', 'HH24:MI:SS.US') as ate, contas from salao_cobranca where tenant_id = $1`, [T]);
      expect([ate, contas]).toEqual(['02:40:12.345678', 1]);
      const nova = await conta({ em: '2027-01-17T02:40:12.345679Z', mesa: '5', minutos: 90, linhas });
      const a = await aba();
      expect(a.cobrancas.map((c: any) => [c.situacao, c.quantas, c.aMais])).toEqual([['conferir', '1 conta', 10000], ['resolvida', '1 conta', 10000]]);
      expect(a.cobrancas[0].contas.map((x: any) => x.id)).toEqual([nova]);
      expect(a.lojas[0].resumo).toEqual({ casos: 1, contas: 1, aMais: 10000 });
      // A conta reaberta e fechada de novo está num lugar só.
      await q(`update comanda set fechada_em = '2027-01-17T03:00:00Z' where id = $1`, [nova]);
      expect((await aba()).cobrancas.flatMap((c: any) => c.contas.map((x: any) => x.id)).filter((x: string) => x === nova)).toHaveLength(1);
    });

    it('a decisão: o motivo do "não era erro", a conta que entrou no meio, o mesmo toque duas vezes e desfazer', async () => {
      await banco.contar(quem.gerente, banco.centro);
      await marcar({ [item.couvert]: 'couvert' });
      const linhas: Conta['linhas'] = [[item.couvert, 2, 12]];
      await conta({ mesa: '4', minutos: 90, linhas });
      const [caso] = (await aba(quem.gerente)).cobrancas;
      expect((await recusou(decidir(caso, { situacao: 'naoera' })))[1]).toBe('FALTA_O_MOTIVO');
      await conta({ em: '2027-01-17T03:10:00Z', mesa: '7', minutos: 90, linhas });
      expect((await recusou(decidir(caso)))[1]).toBe('MUDOU_NO_MEIO');
      expect(await q(`select count(*)::int as n from salao_cobranca`)).toEqual([{ n: 0 }]);
      const [agora] = (await aba(quem.gerente)).cobrancas;
      const id = randomUUID();
      const r = await banco.juntasNoSalao(() => decidir(agora, { id, situacao: 'naoera', motivo: '  Era  aniversário, com música ' }), () => decidir(agora, { id, situacao: 'naoera', motivo: 'Era aniversário, com música' }));
      expect(codigos(r)).toEqual(['feito', 'feito']);
      const a = await aba();
      expect(a.cobrancas).toMatchObject([{ situacao: 'naoera', id, decisao: { motivo: 'Era aniversário, com música', porNome: 'Gil Gerente' } }]);
      expect((await recusou(decidir(agora, { id, situacao: 'resolvida' })))[1]).toBe('PEDIDO_USADO');
      expect((await recusou(decidir(agora)))[1]).toBe('MUDOU_NO_MEIO');
      expect((await banco.trilhaDaqui('cobranca'))[0]).toMatchObject({ de: id, loja: banco.centro.id, detalhe: { tipo: 'couvert', situacao: 'naoera', motivo: 'Era aniversário, com música', contas: 2 } });
      const desfazer = (qual: string, u = quem.gerente, loja = banco.centro): Promise<any> => banco.porta.desfazerDecisao(u, onde(u), qual, { lojaId: loja.id }) as any;
      expect((await recusou(desfazer(id, quem.gerenteDoNorte, banco.norte)))[1]).toBe('DECISAO_NAO_ENCONTRADA');
      expect(casos(await desfazer(id))).toEqual([['couvert', 'conferir', '2 contas', null]]);
      expect(casos(await desfazer(id))).toEqual([['couvert', 'conferir', '2 contas', null]]);
      expect((await banco.trilhaDaqui('cobranca_desfeita')).length).toBe(1);
      expect((await recusou(desfazer(randomUUID())))[1]).toBe('DECISAO_NAO_ENCONTRADA');
      // Sem a trilha, a decisão também não fica.
      const semTrilha = banco.semATrilha();
      await expect(semTrilha.decidir(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id, id: randomUUID(), tipo: agora.tipo, chave: agora.chave, ate: agora.ate, situacao: 'resolvida' })).rejects.toThrow();
      expect(await q(`select count(*)::int as n from salao_cobranca where desfeita_em is null`)).toEqual([{ n: 0 }]);
    });

    it('os dois preços: a lista da porta que valia na hora da conta, sem somar o que a pessoa escolheu a mais', async () => {
      await banco.contar(quem.gerente, banco.centro);
      const folha = (preco: number, em: string) =>
        banco.novo('cardapio_papel', { tenant_id: T, tipo: 'porta', chave: 'porta', opcoes: '{}', precos: JSON.stringify([{ c: `p:${item.costela}`, n: 'Costela no bafo', p: [preco] }]), criado_em: em });
      const naPorta = async (em: string) => {
        const id = await banco.foto(quem.gerente, banco.centro, 'preco');
        await q(`update salao_placa_foto set criado_em = $2 where id = $1`, [id, em]);
        return id;
      };
      // Sem foto da porta não há prova do que ela dizia.
      await conta({ mesa: '4', minutos: 90, linhas: [[item.costela, 1, 89]] });
      expect((await aba()).cobrancas).toEqual([]);
      await folha(7900, '2026-11-01T12:00:00Z');
      await naPorta('2026-11-02T12:00:00Z');
      await conta({ em: '2027-01-17T03:10:00Z', mesa: '7', minutos: 90, linhas: [[item.costela, 2, 91, 2]] });
      // A promoção cobra menos, e não é erro.
      await conta({ em: '2027-01-17T03:20:00Z', mesa: '8', minutos: 90, linhas: [[item.costela, 1, 70]] });
      const [c] = (await aba()).cobrancas;
      expect(c).toMatchObject({ tipo: 'precos', chave: `p:${item.costela}`, quantas: '2 contas', aMais: 1000 + 2000, precos: { porta: 7900, conta: 8900 } });
      expect((await aba(quem.gerente)).cobrancas).toMatchObject([{ tipo: 'precos', aMais: null, precos: null }]);
      // A foto nova, com o preço de agora: a conta de antes dela continua contra a lista de antes.
      await folha(8900, '2027-01-17T12:00:00Z');
      const nova = await naPorta('2027-01-17T12:30:00Z');
      await conta({ em: '2027-01-18T02:00:00Z', mesa: '4', minutos: 90, linhas: [[item.costela, 1, 89]] });
      expect(casos(await aba())).toEqual([['precos', 'conferir', '2 contas', 3000]]);
      // A foto que alguém tirou nunca valeu.
      await banco.porta.tirarFoto(quem.gerente, onde(quem.gerente), nova, { lojaId: banco.centro.id });
      expect(casos(await aba())).toEqual([['precos', 'conferir', '3 contas', 4000]]);
    });

    it('o que sai em quase toda mesa vira pergunta à equipe, e a resposta fica', async () => {
      await banco.contar(quem.gerente, banco.centro);
      for (let i = 1; i <= 20; i++) await conta({ em: `2027-01-17T01:${String(i).padStart(2, '0')}:00Z`, mesa: String(i), minutos: 60, linhas: i <= 18 ? [[item.agua, 1, 6], [item.costela, 1, 89]] : [[item.costela, 1, 89]] });
      const a = await aba(quem.gerente);
      expect(a.cobrancas.map((c: any) => [c.tipo, c.situacao, c.chave, c.quantas]).sort()).toEqual([['sem_pedir', 'perguntar', item.agua, '18 de 20 mesas'], ['sem_pedir', 'perguntar', item.costela, '20 de 20 mesas']].sort());
      expect(a.lojas[0].resumo).toEqual({ casos: 0, contas: 0, aMais: null });
      const agua = a.cobrancas.find((c: any) => c.chave === item.agua);
      const b = await decidir(agua, { situacao: 'naoera', motivo: 'Todo mundo pede' });
      expect(b.cobrancas.map((c: any) => c.situacao)).toEqual(['perguntar', 'naoera']);
    });

    it('a regra em conferência não acusa ninguém, e a de outro estado não vale aqui', async () => {
      await banco.contar(quem.gerente, banco.centro);
      await conta({ taxa: 10, linhas: [[item.costela, 1, 89]] });
      expect((await aba()).cobrancas).toHaveLength(1);
      await q(`update vencimento_regra set conferida_em = '2026-07-01' where tipo = 'cobranca_balcao'`);
      expect((await aba()).cobrancas).toEqual([]);
    });

    it('dizer o que é cada item: só o que a loja vende, com a versão que a pessoa viu, e tirar a marca vale até do item que saiu', async () => {
      const mexer = (o: object, u = quem.gerente) => banco.porta.marcarItens(u, onde(u), { lojaId: banco.centro.id, versao: 0, itens: [{ id: item.couvert, tipo: 'couvert' }], ...o });
      expect((await recusou(mexer({})))[1]).toBe('CONTE_PRIMEIRO');
      await banco.contar(quem.gerente, banco.centro);
      const daOutra = await banco.novo('produto', { tenant_id: T2, nome: 'Couvert', tipo: 'produzido', preco_venda: 1 });
      const doNorte = await produto('Couvert do Norte', 12, { unidade_id: banco.norte.id });
      for (const id of [daOutra, doNorte, randomUUID()]) expect((await recusou(mexer({ versao: 1, itens: [{ id, tipo: 'couvert' }] })))[1]).toBe('ITEM_NAO_ENCONTRADO');
      expect((await recusou(mexer({ versao: 1, itens: [{ id: item.couvert, tipo: 'gorjeta' }] })))[0]).toBe(400);
      expect((await recusou(mexer({ versao: 1 }, quem.gerenteDoNorte)))[0]).toBeGreaterThanOrEqual(400);
      const r = await banco.juntasNoSalao<any>(() => mexer({ versao: 1 }), () => mexer({ versao: 1, itens: [{ id: item.multa, tipo: 'multa' }] }));
      expect(codigos(r).sort()).toEqual(['MUDOU_NO_MEIO', 'feito']);
      const a = await aba(quem.gerente);
      expect(a.lojas[0].itens).toHaveLength(1);
      // Repetir o que já está gravado não é mudança, mesmo com a versão velha.
      const [ja] = a.lojas[0].itens;
      expect((await mexer({ versao: 1, itens: [{ id: ja.id, tipo: ja.tipo }] }) as any).lojas[0].versao).toBe(2);
      await q(`update produto set deleted_at = now() where id = $1`, [ja.id]);
      expect(((await marcar({ [ja.id]: null })) as any).lojas[0].itens).toEqual([]);
      expect((await banco.desceu(banco.centro)).produtos).toEqual({});
      expect(await banco.trilhaDaqui('itens')).toHaveLength(2);
    });

    it('o que a loja decidiu nos últimos 30 dias continua à vista quando não sobra conta', async () => {
      await banco.contar(quem.gerente, banco.centro);
      await marcar({ [item.minima]: 'minima' });
      const [caso] = (await aba(quem.gerente)).cobrancas;
      expect(caso).toMatchObject({ nome: 'Consumação mínima no cardápio', ate: null, dia: HOJE, item: { nome: 'Consumação mínima', aVenda: true } });
      await decidir(caso);
      await q(`update salao_cobranca set criado_em = '2027-01-18T15:00:00Z' where tenant_id = $1`, [T]);
      await q(`update produto set ativo = false where id = $1`, [item.minima]);
      expect((await aba()).cobrancas).toMatchObject([{ situacao: 'resolvida', oque: 'Nenhuma conta com isso nos últimos 30 dias.' }]);
      await q(`update salao_cobranca set criado_em = '2026-12-01T15:00:00Z' where tenant_id = $1`, [T]);
      expect((await aba()).cobrancas).toEqual([]);
    });
  });
}
