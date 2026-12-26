import { CNPJ } from '../agenda-obrigacoes/agenda-pg.teste-spec';
import { codigo, contaDeConsumo, PIN } from '../contas-a-pagar/contas-pg.teste-spec';
import { as, montarAgendaNoMister, titulos, URL_PG, type CasaDaAgenda, type Dita } from './mister-agenda-pg.teste-spec';
import { botoesDoAvisoDaAgenda, marcaDaEmpresa } from './mister-avisos-agenda';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DA AGENDA COM O BANCO DE VERDADE (fase O3): o que sai em cada dia, para quem, e quando se fecha. A volta dos avisos, a agenda e
// as contas a pagar são os serviços de verdade; o WhatsApp só guarda o que sairia. As datas são as do protótipo: dezembro de 2026.

jest.setTimeout(120_000);

(URL_PG ? describe : describe.skip)('os avisos da agenda no Mister (Postgres)', () => {
  const m = montarAgendaNoMister('agenda_avisos');
  const { q } = m;
  const { base, caixa, contador, guias, obrigacoes, pedidos } = m.agenda;

  beforeAll(() => m.subir(), 240_000);
  afterAll(() => m.descer(), 60_000);
  afterEach(() => jest.restoreAllMocks());

  const DAS = 'das.2026-11.empresa';
  const doDas = <T extends { texto?: string; titulo?: string }>(x: readonly T[]): T[] => x.filter((d) => /DAS de novembro/.test(d.texto ?? d.titulo ?? ''));
  const cabecas = (x: readonly Dita[]): string[] => x.map((d) => d.texto.split('\n')[0]);
  const abertosDo = async (e: CasaDaAgenda): Promise<any[]> => doDas(await m.avisosDe(e.t));
  /** Os botões que o aviso aberto leva agora, como o "Para você" os mostra. */
  const botoesDe = (a: any): string[] => titulos({ botoes: botoesDoAvisoDaAgenda({ ...a, tenantId: '' }, 'presidente') });
  const mandarOBoleto = async (e: CasaDaAgenda): Promise<{ id: string; versao: string }> => {
    const r: any = await guias.registrar(e.paulo, null, {
      obrigacaoId: DAS, mes: '2026-11', documento: CNPJ, quemRecebe: 'Receita Federal', vencimento: '2026-12-20',
      linhaDigitavel: contaDeConsumo({ segmento: 5, empresa: '0328', centavos: 1_486_235 }).linhaDigitavel,
    });
    return r.guia;
  };

  it('a guia que não chegou: só ao presidente, uma vez, e depois o obrigatório, com a frase fixa', async () => {
    const e = await m.casaDaAgenda();
    const paulo = e.tel.get(e.paulo.colaboradorId)!;
    const marca = marcaDaEmpresa(e.t);
    const dia15 = await m.volta(e, as('2026-12-15', '09:05'));
    expect(doDas(dia15)).toEqual([
      {
        para: paulo,
        texto:
          '🧾 DAS de novembro: a guia não chegou.\n\nVence segunda, 21/12. O dia 20 cai no domingo, e a data vai para o dia útil seguinte. Ela costuma chegar até 15/12, e ainda não chegou.\n\nPergunto ao contador?',
        botoes: [{ id: `agd:pergunta:${DAS}@${marca}`, titulo: 'Pergunta ao contador' }, { id: `agd:cuido:${DAS}@${marca}`, titulo: 'Eu cuido' }],
      },
    ]);
    // Nem o gerente do Centro nem a da Praia recebem coisa alguma da agenda.
    expect(new Set(dia15.map((d) => d.para))).toEqual(new Set([paulo]));
    expect(await m.volta(e, as('2026-12-15', '09:06'))).toEqual([]);
    expect(doDas(await m.volta(e, as('2026-12-16', '09:05')))).toEqual([]);

    // Um dia com banco antes do último dia seguro, que é sexta: a guia ainda tem de chegar.
    expect(doDas(await m.volta(e, as('2026-12-17', '09:05')))).toEqual([
      {
        para: paulo,
        texto:
          '⚠️ DAS de novembro · a guia não chegou.\n\nVence segunda, 21/12. Último dia seguro: sexta, 18/12. De 19/12 a 20/12 não há banco.\n\nA guia precisa chegar até sexta, 18/12 para o pagamento sair a tempo. Pergunto ao contador?',
        botoes: [{ id: `agd:pergunta:${DAS}@${marca}`, titulo: 'Pergunta ao contador' }, { id: `agd:cuido:${DAS}:comigo@${marca}`, titulo: 'A guia está comigo' }],
      },
    ]);
    // O da guia se fechou calado, e o obrigatório é o único aberto. Ele não se repete; no dia em que vence, o lembrete sai uma vez.
    expect(doDas(await m.avisosDe(e.t, true)).map((a) => [a.tipo, a.situacao])).toEqual([['obrigacao_sem_guia', 'resolvido'], ['obrigacao_dia_seguro', 'aberto']]);
    expect(doDas(await m.volta(e, as('2026-12-18', '09:05')))).toEqual([]);
    expect(cabecas(doDas(await m.volta(e, as('2026-12-21', '09:05'))))).toEqual(['📅 DAS de novembro: é hoje (segunda, 21/12).']);
    expect(doDas(await m.volta(e, as('2026-12-22', '09:05')))).toEqual([]);
    expect(m.ditas.some((d) => d.texto.includes('Resolvido'))).toBe(false);
    expect((await abertosDo(e)).map((a) => [a.tipo, a.detalhe.split('\n')[0]])).toContainEqual(['obrigacao_dia_seguro', 'Venceu segunda, 21/12, e não consta o pagamento.']);
  });

  it('a guia que chega não fecha o obrigatório: falta lançar e falta pagar; paga em Contas a pagar, ele se fecha calado', async () => {
    const e = await m.casaDaAgenda({ umaLojaSo: true });
    await m.volta(e, as('2026-12-17', '09:05'));
    const guia = await mandarOBoleto(e);
    expect(doDas(await m.volta(e, as('2026-12-17', '09:06')))).toEqual([]);
    let [aviso] = await abertosDo(e);
    expect([aviso.tipo, aviso.titulo, aviso.dados.guia, botoesDe(aviso)]).toEqual([
      'obrigacao_dia_seguro', 'DAS de novembro · a guia chegou e falta pagar', { id: guia.id, versao: guia.versao }, ['Lançar', 'Ver na agenda'],
    ]);

    const { conta }: any = await guias.lancar(e.paulo, null, guia.id, { versao: guia.versao, pin: PIN });
    expect(doDas(await m.volta(e, as('2026-12-17', '09:07')))).toEqual([]);
    [aviso] = await abertosDo(e);
    expect([aviso.titulo, aviso.detalhe, botoesDe(aviso)]).toEqual(['DAS de novembro · falta pagar', expect.stringContaining('Lançar não paga: quem paga é você, no banco.'), ['Ver na agenda']]);

    // A baixa é de Contas a pagar, e a trilha da agenda não sabe dela: a volta seguinte à releitura, sim.
    const { versao }: any = await m.leitura.ver(e.paulo, null, conta.id);
    await m.contas.baixaComPin(e.paulo, null, conta.id, { chave: 'baixa-do-das-1', pagoEm: '2026-12-17', versao, pin: PIN } as any);
    expect(await m.volta(e, as('2026-12-17', '09:20'))).toEqual([]);
    expect(await abertosDo(e)).toEqual([]);
    expect(doDas(await m.avisosDe(e.t, true)).map((a) => a.situacao)).toEqual(['resolvido']);
  });

  it('o salário: avisa antes, com o total que o contador mandou, e a baixa com o PIN fecha o aviso na volta seguinte', async () => {
    const e = await m.casaDaAgenda();
    const salario = `salario.2026-12.${e.centro}`;
    const doSalario = (x: readonly Dita[]): Dita[] => x.filter((d) => /Salários de dezembro \(Centro\)/.test(d.texto));
    m.relogio(as('2026-12-28', '10:00'));
    const { obrigacao }: any = await obrigacoes.informarFolha(e.paulo, null, salario, { versao: '0', liquidaCentavos: 2_760_000, brutaCentavos: 3_400_000 });
    const [antes, ...resto] = doSalario(await m.volta(e, as('2027-01-02', '09:05')));
    expect(resto).toEqual([]);
    expect(antes.texto).toBe('📅 Salários de dezembro (Centro): faltam 5 dias (quinta, 07/01).\n\nVencem quinta, 07/01.\n\nO total da folha é R$ 27.600,00.');
    expect(cabecas(doSalario(await m.volta(e, as('2027-01-06', '09:05'))))).toEqual(['⚠️ Salários de dezembro (Centro) · falta pagar.']);
    await obrigacoes.darBaixa(e.paulo, null, salario, { versao: obrigacao.versao, pagoEm: '2027-01-06', pin: PIN });
    // Um minuto depois: a trilha da agenda diz que mudou.
    expect(doSalario(await m.volta(e, as('2027-01-06', '09:06')))).toEqual([]);
    expect((await m.avisosDe(e.t)).filter((a) => a.dados.obrigacaoId === salario)).toEqual([]);
  });

  it('ninguém abriu a agenda, nada sai, e a rotina não a começa', async () => {
    const e = await m.casaDaAgenda({ umaLojaSo: true, comecouEm: null });
    expect(await m.volta(e, as('2026-12-17', '09:05'))).toEqual([]);
    expect([await m.avisosDe(e.t, true), await m.eventos(e.t), await q(`select 1 from obrigacao_ajuste where tenant_id = $1`, [e.t])]).toEqual([[], [], []]);
  });

  it('o ajuste de avisar todo dia útil: o mesmo aviso lembra, e o que a pessoa respondeu não volta', async () => {
    const e = await m.casaDaAgenda({ umaLojaSo: true });
    m.relogio(as('2026-12-14', '10:00'));
    await contador.mudarAjustes(e.paulo, { versao: ((await contador.ajustes(e.paulo)) as any).versao, avisos: { semGuia: 1 } } as any);
    await m.volta(e, as('2026-12-15', '09:05'));
    expect(cabecas(doDas(await m.volta(e, as('2026-12-16', '09:05'))))).toEqual(['🔔 Lembrete: DAS de novembro: a guia não chegou.']);
    // "Eu cuido": fechada com a resposta, ela não reabre. O obrigatório é outro aviso, e sai.
    await q(`update mister_aviso set situacao = 'resolvido', resolvido_em = now(), dados = dados || '{"respondidoEm":"2026-12-16T13:00:00Z"}' where tenant_id = $1 and tipo = 'obrigacao_sem_guia' and chave = $2`, [e.t, DAS]);
    expect(doDas(await m.volta(e, as('2026-12-16', '09:30')))).toEqual([]);
    expect(await abertosDo(e)).toEqual([]);
    expect(cabecas(doDas(await m.volta(e, as('2026-12-17', '09:05'))))).toEqual(['⚠️ DAS de novembro · a guia não chegou.']);
  });

  it('a empresa desligou os avisos, ou a pessoa pausou: o obrigatório sai assim mesmo', async () => {
    const e = await m.casaDaAgenda({ umaLojaSo: true });
    await q(
      `insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) select $1, t, false, '{presidente}' from unnest(array['obrigacao_dia_seguro', 'obrigacao_sem_guia', 'obrigacao_vence', 'obrigacao_declaracao']) t`,
      [e.t],
    );
    expect(cabecas(await m.volta(e, as('2026-12-15', '09:05')))).toEqual(['⚠️ Salários de novembro (Centro) · falta pagar.']);
    expect(cabecas(await m.volta(e, as('2026-12-17', '09:05'))).sort()).toEqual([
      '⚠️ 13º salário, 2ª parcela (Centro) · falta pagar.', '⚠️ DAS de novembro · a guia não chegou.', '⚠️ FGTS de novembro · a guia não chegou.',
      '⚠️ INSS descontado do 13º de 2026 · a guia não chegou.', '⚠️ INSS e IR descontados de novembro · a guia não chegou.',
    ]);

    const p = await m.casaDaAgenda({ umaLojaSo: true });
    await q(`update mister_vinculo set pausado_em = now() where tenant_id = $1`, [p.t]);
    expect(await m.volta(p, as('2026-12-17', '09:05'))).toEqual([]);
    // Pausou o WhatsApp: ele vai à tela do Regem, só para o presidente, e ao suporte.
    const [aviso] = await abertosDo(p);
    expect(aviso.entregas).toEqual(expect.arrayContaining([expect.objectContaining({ destino: 'tela', ok: true, so: 'presidente', motivo: 'pausou_os_avisos' })]));
  });

  it('a agenda de uma empresa que não abre não para a das outras, e os avisos dela ficam como estavam', async () => {
    const [ruim, boa] = [await m.casaDaAgenda({ umaLojaSo: true }), await m.casaDaAgenda({ umaLojaSo: true })];
    const daVolta = async (agora: Date): Promise<string[]> => {
      m.relogio(agora);
      const de0 = m.ditas.length;
      await m.avisos.volta([ruim.t, boa.t], agora);
      return doDas(m.ditas.slice(de0)).map((d) => `${d.para === ruim.tel.get(ruim.paulo.colaboradorId) ? 'ruim' : 'boa'} ${d.texto.slice(0, 2).trim()}`).sort();
    };
    expect(await daVolta(as('2026-12-15', '09:05'))).toEqual(['boa 🧾', 'ruim 🧾']);
    const deVerdade = base.lerDaEmpresa.bind(base);
    const leituras = jest.spyOn(base, 'lerDaEmpresa').mockImplementation(async (t, ...x) => {
      if (t === ruim.t) throw new Error('a conexão caiu');
      return deVerdade(t, ...x);
    });
    expect(await daVolta(as('2026-12-17', '09:05'))).toEqual(['boa ⚠️']);
    expect((await abertosDo(ruim)).map((a) => [a.tipo, a.dados.marco])).toEqual([['obrigacao_sem_guia', '2026-12-15']]);
    // Ela espera a vez dela, como todas: dentro dos 10 minutos, ninguém é lido de novo.
    leituras.mockClear();
    expect(await daVolta(as('2026-12-17', '09:06'))).toEqual([]);
    expect(leituras).not.toHaveBeenCalled();
    leituras.mockRestore();
    expect(await daVolta(as('2026-12-17', '09:16'))).toEqual(['ruim ⚠️']);
  });

  it('a mesma leitura serve por 10 minutos; quem mexe na agenda muda a volta seguinte; o caixa vale por 6 horas', async () => {
    const e = await m.casaDaAgenda({ umaLojaSo: true });
    const leituras = jest.spyOn(base, 'lerDaEmpresa');
    const doCaixa = jest.spyOn(caixa, 'caixaDe');
    const lidas = (): number[] => [leituras.mock.calls.length, doCaixa.mock.calls.length];
    await m.volta(e, as('2026-12-15', '09:05'));
    expect(lidas()).toEqual([1, 1]);
    await m.volta(e, as('2026-12-15', '09:14'));
    expect(lidas()).toEqual([1, 1]);
    // A pergunta ao contador, feita pela tela: o aviso daquela guia se fecha já na volta seguinte.
    await obrigacoes.perguntar(e.paulo, null, DAS, { texto: 'Bom dia! A guia do DAS de novembro já saiu? Vence segunda, 21/12.' });
    expect(await m.volta(e, as('2026-12-15', '09:15'))).toEqual([]);
    expect(await abertosDo(e)).toEqual([]);
    expect(lidas()).toEqual([2, 2]);
    await m.volta(e, as('2026-12-15', '09:26'));
    expect(lidas()).toEqual([3, 2]);
    await m.volta(e, as('2026-12-15', '15:16'));
    expect(lidas()).toEqual([4, 3]);
  });

  it('o pedido do gerente chega ao presidente uma vez, dura dois dias, e sai quando a obrigação acaba', async () => {
    const e = await m.casaDaAgenda();
    const id = `salario.2026-12.${e.centro}`;
    m.relogio(as('2026-12-23', '10:00'));
    expect(await pedidos.avisar(e.gerson, e.centro, id)).toEqual({ avisado: true, frase: 'Combinado: aviso o presidente agora, com a data.' });
    await m.pedido(e, e.greta, `salario.2026-12.${e.praia}`, { nome: 'Salários de dezembro (Praia)', faixa: 'Vencem quinta, 07/01.', haDias: 3 });
    const doPedido = (x: readonly Dita[]): Dita[] => x.filter((d) => /pediu para você olhar/.test(d.texto));
    expect(doPedido(await m.volta(e, as('2026-12-23', '10:00')))).toEqual([
      { para: e.tel.get(e.paulo.colaboradorId), texto: '🙋 Salários de dezembro (Centro): Gerson pediu para você olhar.\n\nVencem quinta, 07/01.', botoes: [{ id: `agd:ver:${id}@${marcaDaEmpresa(e.t)}`, titulo: 'Ver na agenda' }] },
    ]);
    expect(doPedido(await m.volta(e, as('2026-12-23', '10:01')))).toEqual([]);
    const abertos = async (): Promise<number> => (await m.avisosDe(e.t)).filter((a) => a.tipo === 'obrigacao_pedido').length;
    expect(await abertos()).toBe(1);
    await obrigacoes.darBaixa(e.paulo, null, id, { versao: '0', pagoEm: '2026-12-23', pin: PIN });
    expect(await m.volta(e, as('2026-12-23', '10:02'))).toEqual([]);
    expect(await abertos()).toBe(0);
  });

  it('"Avisar o presidente": sem quem receba, nada se guarda, e o gerente sabe; dois toques são um pedido só; do que não é dele, ou já passou, não', async () => {
    const e = await m.casaDaAgenda();
    m.relogio(as('2026-12-23', '10:00'));
    const id = `salario.2026-12.${e.centro}`;
    const avisar = async (quem = e.gerson, loja: string | null = e.centro, qual = id): Promise<any> => pedidos.avisar(quem, loja, qual);
    const guardados = (): Promise<any[]> => q(`select chave, unidade_id::text as loja, situacao, dados from mister_aviso where tenant_id = $1 and tipo = 'obrigacao_pedido'`, [e.t]);
    const pausar = (quando: string): Promise<any> => q(`update mister_vinculo set pausado_em = ${quando} where tenant_id = $1 and colaborador_id = $2`, [e.t, e.paulo.colaboradorId]);
    await pausar('now()');
    expect(await avisar()).toEqual({ avisado: false, frase: 'O presidente não recebe este aviso pelo Mister. Conte a ele você mesmo.' });
    expect([await guardados(), await m.eventos(e.t)]).toEqual([[], []]);
    await pausar('null');

    const r = await m.juntos(...m.vez(e.t), [() => avisar(), () => avisar()]);
    expect(r.map((x: any) => x.value.frase).sort()).toEqual(['Combinado: aviso o presidente agora, com a data.', 'O presidente já foi avisado.']);
    expect(await guardados()).toEqual([
      { chave: `pediu:${id}`, loja: e.centro, situacao: 'resolvido', dados: { obrigacaoId: id, nome: 'Salários de dezembro (Centro)', faixa: 'Vencem quinta, 07/01.', quem: 'Gerson' } },
    ]);
    expect(await m.eventos(e.t)).toEqual(['avisou_o_presidente']);
    expect(m.auditados.filter((a) => a.tenantId === e.t).map((a) => [a.acao, a.atorPerfil, a.unidadeId])).toEqual([['agenda_avisou_o_presidente', 'gerente', e.centro]]);

    for (const [quem, loja, qual, recusa] of [
      [e.greta, e.praia, id, 'OBRIGACAO_NAO_ENCONTRADA'], [e.gerson, e.centro, 'das.2026-12.empresa', 'OBRIGACAO_NAO_ENCONTRADA'],
      [e.gerson, e.centro, `salario.2026-11.${e.centro}`, 'NAO_DA_AGORA'], [e.paulo, null, id, 'NAO_DA_AGORA'],
    ] as const)
      await expect(avisar(quem, loja, qual)).rejects.toMatchObject(codigo(recusa));
    expect(await guardados()).toHaveLength(1);
  });

  it('o lembrete do 13º: ligado de fábrica; a tela sabe se ele chega a alguém, e liga de novo pelo mesmo ajuste', async () => {
    const e = await m.casaDaAgenda();
    m.relogio(as('2026-12-23', '10:00'));
    const lembrete = async (): Promise<any> => ((await caixa.decimoTerceiro(e.paulo, null)) as any).lembrete;
    const deFabrica = await lembrete();
    expect(deFabrica).toEqual({ ligado: true, chega: true, versao: expect.any(String) });
    await q(`update mister_vinculo set pausado_em = now() where tenant_id = $1`, [e.t]);
    expect(await lembrete()).toEqual({ ...deFabrica, chega: false });
    await q(`update mister_vinculo set pausado_em = null where tenant_id = $1`, [e.t]);
    await contador.mudarAjustes(e.paulo, { versao: deFabrica.versao, avisos: { decimo: false } });
    const desligado = await lembrete();
    expect([desligado.ligado, desligado.chega, desligado.versao === deFabrica.versao]).toEqual([false, false, false]);
    await contador.mudarAjustes(e.paulo, { versao: desligado.versao, avisos: { decimo: true } });
    expect(await lembrete()).toMatchObject({ ligado: true, chega: true });
  });

  it('com a agenda desligada, nada sai, e o que estava aberto se fecha calado', async () => {
    const e = await m.casaDaAgenda({ umaLojaSo: true });
    await m.volta(e, as('2026-12-17', '09:05'));
    expect((await m.avisosDe(e.t)).length).toBeGreaterThan(0);
    process.env.AGENDA_OBRIGACOES = '';
    try {
      expect(await m.volta(e, as('2026-12-17', '09:20'))).toEqual([]);
      expect(await m.avisosDe(e.t)).toEqual([]);
    } finally {
      process.env.AGENDA_OBRIGACOES = '1';
    }
  });
});
