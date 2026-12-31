import { randomUUID } from 'node:crypto';
import { somarDias } from '../../common/data';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { AGORA, montarCaixa } from './caixa-pg.teste-spec';
import { HOJE, SALDO } from './desenho.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS DE VERDADE DO ROTEIRO DE TELA (`frontend/roteiros/caixa-dos-dias.mjs`): cada chamada que a tela faz, com o corpo que ela manda e o
// que o serviço devolve, na empresa inventada do desenho, com "hoje" em 29/01/2027. Toda rodada confere que os campos continuam os mesmos
// (ERR-1919); para gravar de novo, esta spec inteira com GRAVAR_RESPOSTAS=1.

jest.setTimeout(120_000);

(URL_PG ? describe : describe.skip)('as respostas do roteiro de tela do caixa (Postgres)', () => {
  const caixa = montarCaixa('respostas_do_caixa');
  const { porta, q } = caixa;
  const guardar = respostasDoRoteiro('caixa-dos-dias-respostas.json');
  let e: Awaited<ReturnType<typeof caixa.doDesenho>>;

  const recusa = (err: any): unknown => {
    if (!err?.getStatus) throw err;
    return { status: err.getStatus(), ...err.getResponse() };
  };
  /** Uma leitura. */
  const ler = async (nome: string, f: () => unknown): Promise<any> => {
    const resposta = await Promise.resolve().then(f).catch(recusa);
    guardar(nome, resposta);
    return resposta;
  };
  /** Um envio: o corpo que a tela tem de mandar, e o que voltou. */
  const enviar = async (nome: string, corpo: object, f: (corpo: any) => unknown): Promise<any> => {
    const resposta = await Promise.resolve().then(() => f(corpo)).catch(recusa);
    guardar(nome, { corpo, resposta });
    return resposta;
  };
  /** Uma linha a mais no extrato que já está lá. */
  const noExtrato = (t: string, dia: string, centavos: number, descricao: string, tipo: string | null) =>
    q(
      `insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, valor_centavos, descricao, descricao_hash, fonte, situacao, tipo)
       select tenant_id, unidade_id, conta_id, importacao_id, $2, $3::date, $4::bigint, $5, 'h', 'banco', 'so_no_banco', $6 from banco_lancamento where tenant_id = $1 limit 1`,
      [t, randomUUID(), dia, centavos, descricao, tipo],
    );

  beforeAll(async () => {
    await caixa.subir();
    await caixa.juros();
    e = await caixa.doDesenho();
  }, 240_000);
  afterAll(() => caixa.descer(), 60_000);

  it('o caixa do desenho, como está e com cada "E se…"; o gerente; e o caixa desligado', async () => {
    guardar('hoje', HOJE);
    guardar('lojas', [{ id: e.centro, nome: 'Loja Centro', ativo: true }, { id: e.praia, nome: 'Loja Norte', ativo: true }]);
    const { conta } = await ler('caixa', () => porta.ler(e.paulo, {}));
    for (const o of conta.opcoes.filter((x: any) => x.noESe)) await ler(`caixa · e se ${o.chave}`, () => porta.ler(e.paulo, { se: o.chave }));
    await ler('recusa · só o presidente', () => porta.ler(e.gerson, {}));
    delete process.env.CAIXA_90_DIAS;
    await ler('caixa · desligado', () => porta.ler(e.paulo, {}));
    await ler('recusa · desligado', () => porta.apoio(e.paulo));
    process.env.CAIXA_90_DIAS = '1';
  });

  it('o que falta para a conta começar: sem extrato, com o extrato velho e com o saldo que a pessoa disse', async () => {
    const nova = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(nova, nova.centro, 'pix', Array<number>(7).fill(100_000));
    await ler('caixa · sem extrato', () => porta.ler(nova.paulo, {}));
    await ler('apoio · nada no extrato', () => porta.apoio(nova.paulo));
    await caixa.extrato(nova, nova.centro, { em: '2027-01-15', quando: '2027-01-16T08:00:00-03:00' });
    await ler('caixa · extrato velho', () => porta.ler(nova.paulo, {}));
    await enviar('saldo · dizer', { id: randomUUID(), centavos: 1_234_500 }, (c) => porta.dizerSaldo(nova.paulo, c));
    await ler('caixa · saldo dito', () => porta.ler(nova.paulo, {}));
    // O saldo já está dito, e a conta ainda não começa por outro motivo: a empresa sem as semanas de venda.
    const semVenda = await caixa.empresa({ umaLojaSo: true });
    await porta.dizerSaldo(semVenda.paulo, { id: randomUUID(), centavos: 1_234_500 });
    await ler('caixa · saldo dito, sem a venda', () => porta.ler(semVenda.paulo, {}));
  });

  it('as retiradas dos sócios e a reserva: a pergunta, a resposta e quem respondeu antes', async () => {
    await noExtrato(e.t, '2027-01-05', -400_000, 'PIX ENVIADO', 'retirada_dono');
    await noExtrato(e.t, '2027-01-18', -350_000, 'PIX ENVIADO', 'retirada_dono');
    const { socios } = await ler('apoio', () => porta.apoio(e.paulo));
    const [a, b] = socios.retiradas;
    const outro = { oQueE: 'adiantamento', versao: 0, quem: 'Renato' };
    await enviar('retirada · dizer', outro, (c) => porta.dizerRetirada(e.paulo, a.id, c));
    await enviar('recusa · retirada mudou', { ...outro, oQueE: 'lucro' }, (c) => porta.dizerRetirada(e.pedro, a.id, c));
    await enviar('retirada · dizer a do presidente', { oQueE: 'pro_labore', versao: 0, quemId: e.paulo.colaboradorId }, (c) => porta.dizerRetirada(e.paulo, b.id, c));
    await ler('apoio · as duas anotadas', () => porta.apoio(e.paulo));
  });

  it('quanto custa o dinheiro: sem proposta, com duas, o que sai sem ninguém ver e os dois lembretes', async () => {
    await ler('dinheiro', () => porta.credito(e.paulo));
    await noExtrato(e.t, '2027-01-11', -4_760, 'JUROS LIMITE DA CONTA', null);
    await noExtrato(e.t, '2027-01-12', 1_364_000, 'CREDITO ANTECIPACAO DE RECEBIVEIS', null);
    const banco = { id: randomUUID(), deQuem: 'Cooperativa Exemplo', valorCentavos: 3_000_000, vezes: 12, juroMesMilesimos: 1_850, seguroCentavos: 78_000, tarifaCentavos: 45_000, impostoCentavos: 0 };
    await enviar('proposta · pôr', banco, (c) => porta.porProposta(e.paulo, c));
    await enviar('proposta · pôr a outra', { ...banco, id: randomUUID(), deQuem: 'Banco Exemplo', juroMesMilesimos: 2_300, seguroCentavos: 0, tarifaCentavos: 0, impostoCentavos: null }, (c) => porta.porProposta(e.paulo, c));
    await enviar('recusa · chave usada', { ...banco, deQuem: 'Outro nome' }, (c) => porta.porProposta(e.paulo, c));
    const { propostas } = await ler('dinheiro · com propostas', () => porta.credito(e.paulo));
    await enviar('lembrete · registrato', { qual: 'registrato' }, (c) => porta.lembrete(e.paulo, c));
    await enviar('lembrete · protege', { qual: 'protege' }, (c) => porta.lembrete(e.paulo, c));
    await ler('proposta · tirar', () => porta.tirarProposta(e.paulo, propostas.linhas[0].id));
    await ler('dinheiro · tirada e lembretes', () => porta.credito(e.paulo));
    // Com o ano inteiro de venda no Regem, o Pronampe tem conta.
    await caixa.vendas(e, e.centro, Array.from({ length: 12 }, (_, i) => ({ dia: `2026-${String(i + 1).padStart(2, '0')}-10`, forma: 'debito', centavos: 9_000_000 })));
    await ler('dinheiro · com o Pronampe', () => porta.credito(e.paulo));
    // Por último: com tantas, a comparação já não aceita mais nenhuma.
    for (let i = propostas.linhas.length - 1; i < 12; i++) await porta.porProposta(e.paulo, { ...banco, id: randomUUID() });
    await enviar('recusa · propostas demais', { ...banco, id: randomUUID() }, (c) => porta.porProposta(e.paulo, c));
  });

  it('a data combinada: mudar, a conta de outra hora, e voltar', async () => {
    const d = await caixa.doDesenho();
    const { conta } = (await porta.ler(d.paulo, {})) as any;
    const m = conta.opcoes.find((o: any) => o.chave === 'compra-1').mudanca;
    const corpo = { id: randomUUID(), opcao: 'compra-1', chave: m.chave, para: m.para, centavos: m.centavos };
    await enviar('recusa · o caixa mudou', { ...corpo, centavos: m.centavos + 1 }, (c) => porta.mudarData(d.paulo, c));
    await enviar('data · mudar', corpo, (c) => porta.mudarData(d.paulo, c));
    const { combinadas } = await ler('caixa · com a data mudada', () => porta.ler(d.paulo, {}));
    await ler('data · voltar', () => porta.desfazerData(d.paulo, combinadas[0].id));
  });

  it('a prova: nada para comparar, o mês pela metade e o mês inteiro contra o extrato', async () => {
    const p = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(p, p.centro, 'pix', Array<number>(7).fill(100_000));
    await caixa.extrato(p, p.centro, {});
    await caixa.titulo(p, p.centro, 'Reforma', 4_000_000, '2027-02-10');
    await ler('previsao', () => porta.previsao(p.paulo));
    await caixa.guardada.guardar(p.t, new Date(AGORA));
    const ate = (fim: string, quando: string) => {
      const dias = Array.from({ length: 30 }, (_, i) => somarDias(HOJE, i)).filter((d) => d <= fim);
      const reforma = fim >= '2027-02-10' ? 4_000_000 : 0;
      return caixa.extrato(p, p.centro, {
        saldo: SALDO + dias.length * 90_000 - reforma, em: fim, de: HOJE, ate: fim, quando,
        linhas: [...dias.map((dia) => ({ dia, centavos: 90_000 })), ...(reforma ? [{ dia: '2027-02-10', centavos: -reforma }] : [])],
      });
    };
    await ate('2027-02-03', '2027-02-04T09:00:00-03:00');
    await ler('previsao · pela metade', () => porta.previsao(p.paulo));
    await q('delete from banco_lancamento where tenant_id = $1 and data >= $2::date', [p.t, HOJE]);
    await ate('2027-02-27', '2027-02-28T09:00:00-03:00');
    await ler('previsao · o mês inteiro', () => porta.previsao(p.paulo));
  });

  it('os ajustes: como estão, só o que mudou, e a versão de quem abriu antes', async () => {
    const { versao } = await ler('ajustes', () => porta.ajustes(e.paulo));
    await enviar('ajustes · salvar', { versao, dias: 30, minimoCentavos: 500_000, costume: false }, (c) => porta.mudarAjustes(e.paulo, c));
    await enviar('recusa · os ajustes mudaram', { versao, dias: 60 }, (c) => porta.mudarAjustes(e.paulo, c));
    await ler('ajustes · salvos', () => porta.ajustes(e.paulo));
    await ler('caixa · em 30 dias', () => porta.ler(e.paulo, {}));
  });
});
