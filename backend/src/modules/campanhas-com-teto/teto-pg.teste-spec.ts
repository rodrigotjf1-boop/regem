import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { AGORA, MES, naLoja, recusaDe, type BancoDasCampanhas } from './banco-das-campanhas.teste-spec';
import { OFERTAS_POR_MES, podeTerSaido, type Licenca } from './teto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TETO DO MÊS no banco de verdade: nada muda sem ele, ele nunca é passado, e cada mensagem conta uma vez só.

/** O fim de uma gravação: "gravou" ou o nome da trava que a recusou. */
const fim = (p: Promise<unknown>): Promise<string> => p.then(() => 'gravou', (e: any) => e.constraint ?? e.message);
const UMA = 3217;
const TETO = { pode: false, motivo: 'teto' };

export function provaDaMigration(banco: BancoDasCampanhas): void {
  const { T, T2 } = banco;
  describe('a migration 650', () => {
    it('a conferência dela, rodada na segunda vez, dá certo em todas as linhas', () => {
      expect(banco.conferenciaDaqui.filter((l) => !l.ok)).toEqual([]);
      expect(banco.conferenciaDaqui).toHaveLength(9);
    });

    it('o banco recusa o que não existe: teto fora da faixa, mês que não é dia 1º, valor negativo e segurada sem o motivo', async () => {
      const teto = (o: Record<string, unknown>) => fim(banco.novo('campanha_teto', { tenant_id: T, ...o }));
      expect(await teto({ teto_centavos: 500 })).toBe('ck_campanha_teto_valor');
      expect(await teto({ propostas_por_semana: 4 })).toBe('ck_campanha_teto_propostas');
      expect(await teto({ pct_sem_receber: 0 })).toBe('ck_campanha_teto_pct');
      const mes = (o: Record<string, unknown>) => fim(banco.novo('campanha_teto_mes', { tenant_id: T, mes: MES, teto_dm: 100, ...o }));
      expect(await mes({ mes: '2027-04-02' })).toBe('ck_campanha_teto_mes_dia');
      expect(await mes({ usado_dm: -1 })).toBe('ck_campanha_teto_mes_valores');
      expect(await fim(proposta(1, { situacao: 'segurada' }))).toBe('ck_campanha_proposta_segurada');
      expect(await fim(proposta(1, { motivo: 'palpite' }))).toBe('ck_campanha_proposta_motivo');
    });

    const proposta = (numero: number, o: Record<string, unknown> = {}) =>
      banco.novo('campanha_proposta', { tenant_id: T, numero, motivo: 'dia_fraco', nome: 'Terça', mensagem: 'Terça tem batata.', sai_em: naLoja('2027-04-13', '17:30'), publico: '{}', ...o });

    it('a mesma ideia não espera duas vezes, e o número e o toque são únicos na empresa', async () => {
      expect(await fim(proposta(1, { chave: 'dia_fraco:x:2' }))).toBe('gravou');
      expect(await fim(proposta(2, { chave: 'dia_fraco:x:2' }))).toBe('uq_campanha_proposta_chave');
      expect(await fim(proposta(2, { chave: 'dia_fraco:x:2', situacao: 'dispensada' }))).toBe('gravou');
      expect(await fim(proposta(2))).toBe('uq_campanha_proposta_numero');
      expect(await fim(proposta(2, { tenant_id: T2 }))).toBe('gravou');
      const envio_pedido = randomUUID();
      expect(await fim(proposta(3, { envio_pedido }))).toBe('gravou');
      expect(await fim(proposta(4, { envio_pedido }))).toBe('uq_campanha_proposta_envio');
    });
  });
}

export function provaDoTeto(banco: BancoDasCampanhas): void {
  const { T, T2 } = banco;
  const teto = () => banco.teto();
  const livro = () => banco.q(`select count(*)::int as n from campanha_gasto where tenant_id = $1 and devolvido_em is null`, [T]).then((r) => r[0].n);

  describe('sem o teto, nada muda', () => {
    it('ninguém escolheu o teto: a mensagem pode sair e nada fica gravado', async () => {
      expect(await teto().gastar(banco.mensagem(), AGORA)).toEqual({ pode: true });
      expect([await livro(), await banco.mes()]).toEqual([0, null]);
    });
    it('a chave desligada: nem o banco é lido', async () => {
      await banco.comTeto(30000);
      process.env.CAMPANHAS_COM_TETO = '0';
      try {
        const surdo = new (teto().constructor as any)({ execute: () => { throw new Error('leu o banco'); }, transaction: () => { throw new Error('leu o banco'); } });
        expect(await surdo.gastar(banco.mensagem(), AGORA)).toEqual({ pode: true });
        await surdo.devolver(T, 'automatica', randomUUID());
        await surdo.soltar(T, randomUUID());
      } finally {
        process.env.CAMPANHAS_COM_TETO = '1';
      }
    });
    it('o teto tirado volta ao de antes', async () => {
      await banco.comTeto(1000);
      await banco.q(`update campanha_teto set teto_centavos = null where tenant_id = $1`, [T]);
      for (let i = 0; i < 40; i++) expect(await teto().gastar(banco.mensagem(), AGORA)).toEqual({ pode: true });
      expect(await livro()).toBe(0);
    });
  });

  describe('o teto nunca é passado', () => {
    it('com R$ 10,00, saem 31 mensagens de R$ 0,3217 e a 32ª fica: R$ 9,97', async () => {
      await banco.comTeto(1000);
      const saidas: Licenca[] = [];
      for (let i = 0; i < 33; i++) saidas.push(await teto().gastar(banco.mensagem(), AGORA));
      expect(saidas.filter((s) => s.pode)).toHaveLength(31);
      expect(saidas.slice(31)).toEqual([TETO, TETO]);
      expect(await banco.mes()).toEqual({ usado: 31 * UMA, marcado: 0, ajuste: 0, teto: 100000, chegou: true });
    });

    it('a automática e a campanha disputam os últimos reais ao mesmo tempo: uma sai e a outra para', async () => {
      await banco.comTeto(1000);
      for (let i = 0; i < 30; i++) await teto().gastar(banco.mensagem(), AGORA);
      const c = await banco.campanha([banco.telefone()]);
      const r = await banco.cruzando(`select 1 from campanha_teto_mes where tenant_id = $1 and mes = $2 for update`, [T, MES], [
        () => teto().gastar(banco.mensagem(), AGORA),
        () => teto().gastar(banco.mensagem({ origem: 'campanha', campanhaId: c.id, envioId: c.envios[0], tipo: 'campanha' }), AGORA),
      ]);
      const licencas = r.map((x) => (x as PromiseFulfilledResult<Licenca>).value);
      expect(licencas.filter((l) => l.pode)).toHaveLength(1);
      expect(licencas.filter((l) => !l.pode)).toEqual([TETO]);
      expect((await banco.mes())!.usado).toBe(31 * UMA);
    });

    it('oito ao mesmo tempo com lugar para três: saem três', async () => {
      await banco.comTeto(1000);
      for (let i = 0; i < 28; i++) await teto().gastar(banco.mensagem(), AGORA);
      const r = await Promise.all(Array.from({ length: 8 }, () => teto().gastar(banco.mensagem(), AGORA)));
      expect(r.filter((l) => l.pode)).toHaveLength(3);
      expect((await banco.mes())!.usado).toBe(31 * UMA);
    });

    it('o que está marcado para uma campanha não é gasto pela automática, e a campanha gasta o que é dela', async () => {
      await banco.comTeto(1000);
      const c = await banco.campanha(Array.from({ length: 30 }, () => banco.telefone()));
      await banco.db.transaction((tx: any) => teto().reservar(tx, { tenantId: T, campanhaId: c.id, mes: MES, mensagens: 30, cobranca: 'marketing', verOTeto: true }));
      expect(await teto().gastar(banco.mensagem(), AGORA)).toEqual({ pode: true });
      expect(await teto().gastar(banco.mensagem(), AGORA)).toEqual(TETO);
      for (const envioId of c.envios) expect(await teto().gastar(banco.mensagem({ origem: 'campanha', campanhaId: c.id, envioId, tipo: 'campanha' }), AGORA)).toEqual({ pode: true });
      expect(await banco.mes()).toEqual({ usado: 31 * UMA, marcado: 0, ajuste: 0, teto: 100000, chegou: true });
    });

    it('o teto diminuído com a campanha marcada: nem a marcada passa dele', async () => {
      await banco.comTeto(1000);
      const c = await banco.campanha(Array.from({ length: 30 }, () => banco.telefone()));
      await banco.db.transaction((tx: any) => teto().reservar(tx, { tenantId: T, campanhaId: c.id, mes: MES, mensagens: 30, cobranca: 'marketing', verOTeto: true }));
      await banco.q(`update campanha_teto_mes set teto_dm = $2 where tenant_id = $1`, [T, 2 * UMA]);
      const r: Licenca[] = [];
      for (const envioId of c.envios.slice(0, 3)) r.push(await teto().gastar(banco.mensagem({ origem: 'campanha', campanhaId: c.id, envioId, tipo: 'campanha' }), AGORA));
      expect(r).toEqual([{ pode: true }, { pode: true }, TETO]);
    });

    it('a mensagem do QR Code não custa nada: segue com o teto cheio, e conta nas ofertas da pessoa', async () => {
      await banco.comTeto(1000);
      await banco.q(`update campanha_teto_mes set usado_dm = teto_dm where tenant_id = $1`, [T]);
      const telefone = banco.telefone();
      expect(await teto().gastar(banco.mensagem({ telefone, cobranca: 'nada' }), AGORA)).toEqual({ pode: true });
      expect(await livro()).toBe(1);
    });

    it('a campanha que não cabe é recusada inteira, com os números só para quem vê o teto', async () => {
      await banco.comTeto(1000);
      const c = await banco.campanha([banco.telefone()]);
      const marca = (verOTeto: boolean) =>
        recusaDe(banco.db.transaction((tx: any) => teto().reservar(tx, { tenantId: T, campanhaId: c.id, mes: MES, mensagens: 200, cobranca: 'marketing', verOTeto })), 'TETO_DO_MES');
      const doPresidente: any = await marca(true);
      expect([doPresidente.code, doPresidente.details]).toEqual(['TETO_DO_MES', { custo: 6434, cabe: 1000 }]);
      const doGerente: any = await marca(false);
      expect([doGerente.code, doGerente.details]).toEqual(['TETO_DO_MES', undefined]);
      expect(semSorteio(doGerente)).not.toMatch(/R\$|\d{3}/);
      expect((await banco.mes())!.marcado).toBe(0);
    });
  });

  describe('cada mensagem conta uma vez', () => {
    it('a mesma pedida de novo segue sem contar, e a que não saiu volta uma vez só', async () => {
      await banco.comTeto(1000);
      const m = banco.mensagem();
      await teto().gastar(m, AGORA);
      expect(await teto().gastar(m, AGORA)).toEqual({ pode: true });
      expect((await banco.mes())!.usado).toBe(UMA);
      await teto().devolver(T, 'automatica', m.envioId);
      await teto().devolver(T, 'automatica', m.envioId);
      expect([(await banco.mes())!.usado, await livro()]).toEqual([0, 0]);
      expect(await teto().gastar(m, AGORA)).toEqual({ pode: true });
      expect([(await banco.mes())!.usado, await livro()]).toEqual([UMA, 1]);
    });

    it('a recusa da Meta devolve; a queda sem resposta e o erro dela ficam contados', () => {
      expect(podeTerSaido(new Error('Falha ao enviar o modelo (400): {"error"}'))).toBe(false);
      expect(podeTerSaido(new Error('Número não conectado.'))).toBe(false);
      expect(podeTerSaido(new Error('Falha ao enviar o modelo (sem resposta): '))).toBe(true);
      expect(podeTerSaido(new Error('Falha ao enviar o modelo (503): '))).toBe(true);
    });

    it('no máximo 2 ofertas por pessoa no mês, com o 9 ou sem ele, e o aviso de cashback não é oferta', async () => {
      await banco.comTeto(30000);
      const comNove = banco.telefone();
      const semNove = `55${comNove.slice(0, 2)}${comNove.slice(3)}`;
      expect(OFERTAS_POR_MES).toBe(2);
      expect(await teto().gastar(banco.mensagem({ telefone: comNove }), AGORA)).toEqual({ pode: true });
      expect(await teto().gastar(banco.mensagem({ telefone: semNove }), AGORA)).toEqual({ pode: true });
      expect(await teto().gastar(banco.mensagem({ telefone: comNove }), AGORA)).toEqual({ pode: false, motivo: 'muitas_ofertas' });
      expect(await teto().gastar(banco.mensagem({ telefone: comNove, tipo: 'cashback', oferta: false, cobranca: 'utilidade' }), AGORA)).toEqual({ pode: true });
      // No mês seguinte, a conta da pessoa recomeça.
      expect(await teto().gastar(banco.mensagem({ telefone: comNove }), new Date(naLoja('2027-05-01', '09:00')))).toEqual({ pode: true });
    });

    it('as duas ofertas da mesma pessoa ao mesmo tempo, com a segunda já no limite: uma sai', async () => {
      await banco.comTeto(30000);
      const telefone = banco.telefone();
      await teto().gastar(banco.mensagem({ telefone }), AGORA);
      const r = await banco.cruzando(`select 1 from campanha_teto_mes where tenant_id = $1 and mes = $2 for update`, [T, MES], [
        () => teto().gastar(banco.mensagem({ telefone }), AGORA), () => teto().gastar(banco.mensagem({ telefone }), AGORA),
      ]);
      expect(r.map((x) => (x as any).value.pode).sort()).toEqual([false, true]);
    });

    it('outra empresa tem o teto dela', async () => {
      await banco.comTeto(1000);
      await banco.comTeto(1000, { t: T2 });
      await banco.q(`update campanha_teto_mes set usado_dm = teto_dm where tenant_id = $1`, [T]);
      expect(await teto().gastar(banco.mensagem(), AGORA)).toEqual(TETO);
      expect(await teto().gastar(banco.mensagem({ tenantId: T2 }), AGORA)).toEqual({ pode: true });
      expect(await teto().lerMes(banco.db, T2, MES)).toMatchObject({ quadro: { saiu: 32 }, saiu: [{ nome: 'Aniversário', mensagens: 1 }] });
    });
  });

  describe('o mês', () => {
    it('vira à meia-noite da loja, e não à do relógio do servidor', async () => {
      await banco.comTeto(1000);
      await teto().gastar(banco.mensagem(), new Date(naLoja('2027-04-30', '23:30')));
      await teto().gastar(banco.mensagem(), new Date(naLoja('2027-05-01', '00:10')));
      expect([(await banco.mes())!.usado, (await banco.mes('2027-05-01'))!.usado]).toEqual([UMA, UMA]);
    });

    it('a campanha que atravessa o mês leva para o novo o que falta mandar', async () => {
      await banco.comTeto(1000);
      const c = await banco.campanha([banco.telefone(), banco.telefone(), banco.telefone()]);
      await banco.db.transaction((tx: any) => teto().reservar(tx, { tenantId: T, campanhaId: c.id, mes: MES, mensagens: 3, cobranca: 'marketing', verOTeto: true }));
      const daCampanha = (i: number) => banco.mensagem({ origem: 'campanha', campanhaId: c.id, envioId: c.envios[i], tipo: 'campanha' });
      await teto().gastar(daCampanha(0), AGORA);
      await teto().gastar(daCampanha(1), new Date(naLoja('2027-05-01', '10:00')));
      expect(await banco.mes()).toMatchObject({ usado: UMA, marcado: 0 });
      expect(await banco.mes('2027-05-01')).toMatchObject({ usado: UMA, marcado: UMA });
      // Acabou ou desistiram dela: o que faltava volta a caber, uma vez só.
      await teto().soltar(T, c.id);
      await teto().soltar(T, c.id);
      expect(await banco.mes('2027-05-01')).toMatchObject({ usado: UMA, marcado: 0 });
    });

    it('o teto escolhido no meio do mês conta o que já saiu e o que está na fila', async () => {
      await banco.novo('whatsapp_numero', { tenant_id: T, papel: 'marketing', provedor: 'cloud', phone_id: 'fone', numero: '5521999990000' });
      const c = await banco.campanha([banco.telefone(), banco.telefone(), banco.telefone()], { template_nome: 'oferta_da_semana' });
      const semana = naLoja('2027-04-05', '18:00');
      await banco.q(`update campanha_envio set status = 'enviado', enviado_em = $2 where id = $1`, [c.envios[0], semana]);
      const pelaQr = await banco.campanha([banco.telefone()]);
      await banco.q(`update campanha_envio set status = 'enviado', enviado_em = $2 where id = $1`, [pelaQr.envios[0], semana]);
      await banco.automatica('cashback', banco.telefone(), { status: 'enviado', enviado_em: semana });
      await banco.automatica('aniversario', banco.telefone(), { status: 'enviado', enviado_em: semana });
      await banco.automatica('aniversario', banco.telefone(), { status: 'enviado', enviado_em: naLoja('2027-03-31', '22:00') });
      await banco.comTeto(30000);
      expect(await banco.mes()).toMatchObject({ usado: 2 * UMA + 350, marcado: 2 * UMA });
      // Contar de novo não muda nada.
      await banco.db.transaction((tx: any) => teto().contarOQueJaExiste(tx, T, MES));
      expect(await banco.mes()).toMatchObject({ usado: 2 * UMA + 350, marcado: 2 * UMA });
      const m = (await teto().lerMes(banco.db, T, MES))!;
      expect(m.saiu.map((p) => [p.nome, p.mensagens, p.centavos]).sort()).toEqual([
        ['Aniversário', 1, 32], ['Campanha de ' + m.saiu.find((p) => p.campanhaId === c.id)!.nome.slice(-5), 1, 32],
        ['Campanha de ' + m.saiu.find((p) => p.campanhaId === pelaQr.id)!.nome.slice(-5), 1, 0], ['Cashback vencendo', 1, 4],
      ].sort());
      expect(m.quadro).toEqual({ teto: 30000, saiu: 68, marcado: 64, cabe: 29868, chegou: false });
    });

    it('quem saiu da fila antes de receber não fica guardando lugar', async () => {
      await banco.comTeto(1000);
      const c = await banco.campanha([banco.telefone(), banco.telefone()]);
      await banco.db.transaction((tx: any) => teto().reservar(tx, { tenantId: T, campanhaId: c.id, mes: MES, mensagens: 2, cobranca: 'marketing', verOTeto: true }));
      await banco.q(`update campanha_envio set status = 'excluido' where id = $1`, [c.envios[0]]);
      await banco.db.transaction((tx: any) => teto().refazerOsTotais(tx, T, MES));
      expect(await banco.mes()).toMatchObject({ usado: 0, marcado: UMA });
    });
  });

  describe('o que a Meta informa', () => {
    const informou = async (custo: number, lidoEm: string, dia = '2027-04-10') => {
      await banco.q(`delete from whatsapp_gasto where tenant_id = $1`, [T]);
      await banco.q(`delete from whatsapp_gasto_leitura where tenant_id = $1`, [T]);
      await banco.novo('whatsapp_gasto_leitura', { tenant_id: T, waba_id: 'conta', lido_em: lidoEm, moeda: 'BRL' });
      for (const [categoria, tipo, valor] of [['MARKETING', 'REGULAR', custo], ['UTILITY', 'REGULAR', 9], ['MARKETING', 'FREE_ENTRY_POINT', 0]] as const)
        await banco.novo('whatsapp_gasto', { tenant_id: T, waba_id: 'conta', numero: '', dia, categoria, tipo, mensagens: 1, custo: valor });
      await teto().acertarComAMeta(T, AGORA);
    };
    it('cobrou mais do que saiu daqui: a diferença entra na conta, e some quando a conta fecha', async () => {
      await banco.comTeto(1000);
      const cedo = new Date(naLoja('2027-04-10', '12:00'));
      for (let i = 0; i < 10; i++) await teto().gastar(banco.mensagem(), cedo);
      await informou(9.8, naLoja('2027-04-11', '08:00'));
      expect(await banco.mes()).toMatchObject({ usado: 10 * UMA, ajuste: 98000 - 10 * UMA });
      expect(await teto().gastar(banco.mensagem(), AGORA)).toEqual(TETO);
      expect((await teto().lerMes(banco.db, T, MES))!.saiu.at(-1)).toMatchObject({ nome: 'O que a Meta informou a mais', centavos: 658 });
      await informou(3.217, naLoja('2027-04-11', '08:00'));
      expect((await banco.mes())!.ajuste).toBe(0);
    });
    it('cobrou menos: a mensagem ainda pode chegar, e nada volta', async () => {
      await banco.comTeto(1000);
      for (let i = 0; i < 10; i++) await teto().gastar(banco.mensagem(), new Date(naLoja('2027-04-10', '12:00')));
      await informou(1, naLoja('2027-04-11', '08:00'));
      expect(await banco.mes()).toMatchObject({ usado: 10 * UMA, ajuste: 0 });
    });
    it('o que saiu depois da leitura não vira diferença', async () => {
      await banco.comTeto(1000);
      await teto().gastar(banco.mensagem(), new Date(naLoja('2027-04-10', '12:00')));
      await teto().gastar(banco.mensagem(), new Date(naLoja('2027-04-11', '20:00')));
      await informou(0.3217, naLoja('2027-04-11', '08:00'));
      expect(await banco.mes()).toMatchObject({ usado: 2 * UMA, ajuste: 0 });
    });
  });
}
