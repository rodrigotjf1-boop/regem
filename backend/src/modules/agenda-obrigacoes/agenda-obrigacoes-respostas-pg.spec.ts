import { somarDias } from '../../common/data';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { contaDeConsumo, PIN, PIN_ERRADO, URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { CNPJ, HOJE, montarAgenda, pixDeCobranca, type EmpresaDaAgendaDeTeste } from './agenda-pg.teste-spec';
import { ArquivosDaAgendaService } from './arquivos-da-agenda.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS DE VERDADE DO ROTEIRO DE TELA (`frontend/roteiros/agenda-obrigacoes.mjs`): cada chamada que a tela faz, com o corpo que ela
// manda e o que o serviço devolve, numa empresa inventada com "hoje" em 23/12/2026. Toda rodada confere que os campos continuam os mesmos
// (ERR-1919); para gravar de novo, esta spec inteira com GRAVAR_RESPOSTAS=1. A IA é de mentira: o que ela "leu" está aqui.

jest.setTimeout(400_000);
jest.mock('../../common/leituras-de-midia', () => ({ ...jest.requireActual('../../common/leituras-de-midia'), leiturasDeMidiaHoje: async () => 0 }));

(URL_PG ? describe : describe.skip)('as respostas do roteiro de tela da agenda (Postgres)', () => {
  const m = montarAgenda('respostas');
  const { q, agenda } = m;
  const { leitura, base, obrigacoes, guias, contador, caixa, conta, perguntas, pedidos } = agenda;
  const guardar = respostasDoRoteiro('agenda-obrigacoes-respostas.json');
  const fiscalDeAntes = process.env.FISCAL_CONFERENCIA;
  let e: EmpresaDaAgendaDeTeste;

  beforeAll(async () => {
    await m.subir();
    await m.aplicar(['417_mister_numero_e_entrada.sql', '418_mister_perguntas.sql', '419_mister_avisos.sql', '446_mister_aviso_valores.sql']);
    process.env.FISCAL_CONFERENCIA = '1';
    e = await m.empresaDaAgenda();
  }, 120_000);
  afterAll(async () => {
    if (fiscalDeAntes === undefined) delete process.env.FISCAL_CONFERENCIA;
    else process.env.FISCAL_CONFERENCIA = fiscalDeAntes;
    await m.descer();
  }, 60_000);

  const recusa = (err: any): unknown => {
    if (!err?.getStatus) throw err;
    return { status: err.getStatus(), ...err.getResponse() };
  };
  /** Uma leitura. */
  const ler = async (nome: string, f: () => Promise<unknown>): Promise<any> => {
    const resposta = await f().catch(recusa);
    guardar(nome, resposta);
    return resposta;
  };
  /** Um envio: o corpo que a tela tem de mandar, e o que voltou. */
  const enviar = async (nome: string, corpo: object, f: (corpo: any) => Promise<unknown>): Promise<any> => {
    const resposta = await f(corpo).catch(recusa);
    guardar(nome, { corpo, resposta });
    return resposta;
  };
  /** Com um presidente que recebe os avisos do Mister. Sem isto, nesta empresa ninguém está ligado a ele. */
  const comQuemReceba = async (f: () => Promise<unknown>): Promise<void> => {
    const recebe = jest.spyOn(m.aviso, 'recebe').mockResolvedValue(true);
    await f();
    recebe.mockRestore();
  };
  const listar = (nome: string, quem: any, unidade: string | null = null, consulta: object = {}) => ler(nome, () => leitura.listar(quem, unidade, consulta));
  const abrir = (nome: string, id: string, quem: any = e.paulo, unidade: string | null = null) => ler(nome, () => leitura.abrir(quem, unidade, id));
  const ajustes = (nome: string) => ler(nome, () => contador.ajustes(e.paulo));

  const DAS = 'das.2026-11.empresa';
  const INSS = 'inss_ir.2026-11.empresa';
  const FGTS = 'fgts.2026-11.empresa';
  const codigoDoDas = (centavos: number): string => contaDeConsumo({ segmento: 5, empresa: '0328', centavos }).linhaDigitavel;
  const doContador = { nome: 'Contábil de Teste', quem: '', whatsapp: '(11) 90000-0000', email: '' };

  it('a agenda como ela começa: o que falta, o contato que ninguém confirmou e o que o gerente recebe', async () => {
    guardar('hoje', HOJE);
    guardar('lojas', [{ id: e.centro, nome: 'Centro', ativo: true }, { id: e.praia, nome: 'Praia', ativo: true }]);
    await listar('lista · começo', e.paulo);
    await listar('lista · nada', e.paulo, null, { busca: 'nada com este nome' });
    await ler('13º · falta', () => caixa.decimoTerceiro(e.paulo, null));
    await ler('caixa · falta', () => caixa.caixa(e.paulo));
    await ler('pin', async () => obrigacoes.paginaDoPin(e.paulo));
    await ler('pin · criar', async () => obrigacoes.paginaDoPin(e.pia));
    await ajustes('ajustes · começo');
    await abrir('das · sem a guia', DAS);
    await ler('mês · começo', () => contador.mes(e.paulo, '2026-12'));

    await listar('lista · gerente', e.gerson, e.centro);
    await listar('lista · gerente com valores', e.greta, e.praia);
    await abrir('salário · gerente', `salario.2026-12.${e.centro}`, e.gerson, e.centro);
    await abrir('taxa · gerente', `taxa_prefeitura.2027.${e.centro}`, e.gerson, e.centro);
    await abrir('recusa · obrigação de outro', DAS, e.gerson, e.centro);
    await ler('recusa · só o presidente', () => contador.ajustes(e.gerson));
    const avisar = (nome: string) => ler(nome, () => pedidos.avisar(e.gerson, e.centro, `salario.2026-12.${e.centro}`));
    await avisar('avisar · ninguém recebe');
    await comQuemReceba(async () => {
      await avisar('avisar · combinado');
      await avisar('avisar · já avisado');
    });
    await abrir('salário · gerente depois de avisar', `salario.2026-12.${e.centro}`, e.gerson, e.centro);
  });

  it('o contato do contador, os ajustes e o que a empresa responde uma vez só', async () => {
    const a = (await contador.ajustes(e.paulo)) as any;
    const mudar = (c: any): Promise<unknown> => contador.mudarContador(e.paulo, c);
    const versao = a.contador.versao;
    await enviar('recusa · falta o PIN', { ...doContador, versao }, mudar);
    await enviar('recusa · PIN errado', { ...doContador, versao, pin: PIN_ERRADO }, mudar);
    const confirmado = await enviar('contador · confirmar', { ...doContador, versao, pin: PIN }, mudar);
    const v2 = confirmado.ajustes.contador.versao;
    const comRita = await enviar('contador · com a Rita', { ...doContador, quem: 'Rita', email: 'fiscal@escritorio.exemplo', versao: v2, pin: PIN }, mudar);
    const dosAjustes = (c: any): Promise<unknown> => contador.mudarAjustes(e.paulo, c);
    await enviar('recusa · ajustes mudaram', { versao: '1', diaDaGuia: 10 }, dosAjustes);
    await enviar('ajustes · salvar', { versao: comRita.ajustes.versao, diaDaGuia: 10, avisos: { das: '15-18', caixa: false } }, dosAjustes);

    // O contato que alguém trocou fora da agenda: nada sai até o presidente dizer qual vale.
    await q(`update contador set whatsapp = '11922222222', updated_at = clock_timestamp() where id = $1`, [e.contador]);
    const mudou = await ajustes('ajustes · contato mudou');
    await abrir('das · contato mudou', DAS);
    await ler('mês · contato mudou', () => contador.mes(e.paulo, '2026-12'));
    await ler('recusa · contato mudou', () => contador.mandei(e.paulo, '2026-12'));
    await enviar('contador · voltar ao de antes', { ...doContador, quem: 'Rita', email: 'fiscal@escritorio.exemplo', versao: mudou.contador.versao }, mudar);

    const responder = (c: any): Promise<unknown> => contador.responder(e.paulo, c);
    const sobre = (pergunta: string, resposta: string, contadorConfirmou = false) => ({ lugar: 'empresa', pergunta, resposta, contadorConfirmou });
    await enviar('pergunta · consignado', sobre('consignado', 'sim'), responder);
    await listar('lista · consignado respondido', e.paulo);
    await enviar('pergunta · DeSTDA', sobre('destda', 'sim', true), responder);
    await enviar('pergunta · regime', sobre('regime', 'simples', true), responder);
  });

  it('o mês que vai ao contador e volta conferido', async () => {
    const lido = await ler('mês', () => contador.mes(e.paulo, '2026-12'));
    await ler('mês · mandado', () => contador.mandei(e.paulo, '2026-12'));
    const conferir = (c: any): Promise<unknown> => contador.conferir(e.paulo, '2026-12', c);
    const id = (tipo: string): string => lido.itens.find((i: any) => i.id.startsWith(`${tipo}.`)).id;
    await enviar('recusa · data longe', { versao: lido.versao, itens: [{ id: id('das'), disse: 'outra_data', data: '2027-03-30' }] }, conferir);
    await enviar('recusa · mês mudou', { versao: '1', itens: [{ id: id('das'), disse: 'confere' }] }, conferir);
    await enviar('mês · conferir', { versao: lido.versao, itens: [{ id: id('das'), disse: 'confere' }, { id: id('fgts'), disse: 'outra_data', data: '2026-12-17' }, { id: id('dctfweb_13'), disse: 'nao_tem' }] }, conferir);
    await ajustes('ajustes');
  });

  it('a guia: lida, conferida com a agenda, lançada com o PIN; e a que não bate', async () => {
    /** O que a IA de mentira lê em cada arquivo. */
    const guia = (o: object) => ({ especie: 'guia', tipo: 'das', mes: '2026-11', documento: '12.345.678/0001-95', quemRecebe: 'Receita Federal do Brasil', vencimento: '2026-12-21', valor: '', linhaDigitavel: '', pixCopiaECola: '', ...o });
    const lida: { agora: object | null } = { agora: null };
    const ia = { temAcesso: async () => lida.agora !== null, pedir: async () => ({ texto: JSON.stringify(lida.agora), parou: 'end_turn', recusou: false }) };
    const midia = { uploadDocumento: async (t: string) => ({ url: `https://fotos.exemplo/m/${t}/00000000-0000-4000-8000-000000000901.pdf` }) };
    const arquivos = new ArquivosDaAgendaService({} as never, base, midia as never, ia as never);
    const PDF = { originalname: 'guia.pdf', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'), size: 50 } as never;
    const lerArquivo = (nome: string, oQueLeu: object | null, obrigacaoId?: string): Promise<any> => {
      lida.agora = oQueLeu;
      return ler(`ler · ${nome}`, () => arquivos.paraATela(e.paulo, null, obrigacaoId ? { obrigacaoId } : {}, PDF));
    };
    const { ref } = await ler('arquivo', () => arquivos.guardar(e.paulo, PDF));
    /** O corpo da tela: o que foi lido e a pessoa não mudou, com o arquivo já guardado. */
    const daLeitura = (l: any, obrigacaoId: string = l.obrigacao.id) => ({
      obrigacaoId, ...Object.fromEntries(Object.entries(l.campos).filter(([, v]) => v !== null && v !== '')), fotoRef: ref,
    });
    const registrar = (nome: string, corpo: object) => enviar(nome, corpo, (c) => guias.registrar(e.paulo, null, c));
    const lancar = (nome: string, g: any, mais: object = {}) =>
      enviar(nome, { versao: g.versao, pin: PIN, ...mais }, (c) => guias.lancar(e.paulo, null, g.id, c));

    const vazia = { especie: 'outro', tipo: 'outra', mes: '', documento: '', quemRecebe: '', vencimento: '', valor: '', linhaDigitavel: '', pixCopiaECola: '' };
    for (const [nome, especie] of [['exame', 'saude'], ['recibo', 'recibo'], ['comprovante', 'comprovante'], ['outro papel', 'outro']]) await lerArquivo(nome, { ...vazia, especie });
    await lerArquivo('sem a IA', null);

    // A que bate: vira conta a pagar.
    const doDas = await lerArquivo('DAS', guia({ valor: '14.862,35', linhaDigitavel: codigoDoDas(1_486_235) }), DAS);
    await enviar('recusa · código', { ...daLeitura(doDas), linhaDigitavel: doDas.campos.linhaDigitavel.replace(/\d(?=\D*$)/, (n: string) => String((Number(n) + 1) % 10)) }, (c) => guias.registrar(e.paulo, null, c));
    const certa = await registrar('guia · bate', daLeitura(doDas));
    await abrir('das · guia para lançar', DAS);
    const lancada = await lancar('guia · lançar', certa.guia);
    await registrar('guia · já lançada', daLeitura(doDas));

    // A de outro mês, com e sem o lugar dela na agenda.
    const deDezembro = await lerArquivo('DAS de dezembro', guia({ mes: '2026-12', vencimento: '2027-01-20', linhaDigitavel: codigoDoDas(2_145_000) }), INSS);
    const errada = await registrar('guia · de outra obrigação', { ...daLeitura(deDezembro, 'das.2026-12.empresa'), obrigacaoId: INSS });
    guardar('obrigação errada', errada.obrigacao);
    await registrar('guia · na certa', daLeitura(deDezembro, 'das.2026-12.empresa'));
    const deOutubro = await lerArquivo('DAS de outubro', guia({ mes: '2026-10', vencimento: '2026-11-20', linhaDigitavel: codigoDoDas(1_312_090) }), INSS);
    const velha = await registrar('guia · outro mês', daLeitura(deOutubro, INSS));
    await abrir('inss · guia de outro mês', INSS);
    await enviar('guia · descartar', { versao: velha.guia.versao }, (c) => guias.descartar(e.paulo, null, velha.guia.id, c));

    // A que só vai com o contador confirmando.
    const semCnpj = await lerArquivo('DARF sem o CNPJ', guia({ tipo: 'inss_ir', documento: '', quemRecebe: 'Receita Federal', vencimento: '2026-12-28', linhaDigitavel: codigoDoDas(98_765) }), INSS);
    const segurada = await registrar('guia · segurada', daLeitura(semCnpj, INSS));
    await abrir('inss · guia segurada', INSS);
    await lancar('guia · lançar com o contador', segurada.guia, { contadorConfirmou: true });

    // O FGTS, que só se paga por Pix; e a cobrança que Contas a pagar segura.
    const doFgts = await lerArquivo('FGTS', guia({ tipo: 'fgts', quemRecebe: 'CAIXA ECONOMICA FEDERAL', vencimento: '2026-12-18', valor: '700,00', pixCopiaECola: pixDeCobranca('pix.exemplo.gov.br/cobranca/7', 70_000, 'CAIXA ECONOMICA FEDERAL') }), FGTS);
    const porPix = await registrar('guia · FGTS', daLeitura(doFgts));
    const pagaPorPix = await lancar('guia · lançar o FGTS', porPix.guia);
    await abrir('fgts · lançado', FGTS);
    await m.contas.desfazerLancamento(e.paulo, null, pagaPorPix.conta.id, { versao: await m.versao(e.paulo, pagaPorPix.conta.id) });
    await q(`update conta_pagar set situacao = 'descartada', saiu_motivo = 'golpe' where id = $1`, [pagaPorPix.conta.id]);
    const denovo = ((await leitura.abrir(e.paulo, null, FGTS)) as any).guia.guias[0];
    await lancar('recusa · segurada nas contas', denovo);
    await abrir('fgts · segurado nas contas', FGTS);
    guardar('conta do DAS', lancada.conta.id);
  });

  it('a folha, a baixa, o recibo e a pergunta', async () => {
    const [centro, praia] = [e.centro, e.praia].map((loja) => `salario.2026-12.${loja}`);
    const doSalario = await abrir('salário · sem a folha', centro);
    const folha = (nome: string, id: string, corpo: object) => enviar(nome, corpo, (c) => obrigacoes.informarFolha(e.paulo, null, id, c));
    await folha('recusa · folha não fecha', centro, { versao: doSalario.versao, liquidaCentavos: 4_000_000, brutaCentavos: 3_750_000 });
    await folha('folha · informar', centro, { versao: doSalario.versao, liquidaCentavos: 3_000_000, brutaCentavos: 3_750_000 });
    await obrigacoes.informarFolha(e.paulo, null, praia, { versao: '0', liquidaCentavos: 2_000_000, brutaCentavos: 2_500_000 });

    const atrasado = `salario.2026-11.${e.centro}`;
    const velho = await abrir('salário · atrasado', atrasado);
    const baixa = (nome: string, id: string, corpo: object) => enviar(nome, corpo, (c) => obrigacoes.darBaixa(e.paulo, null, id, c));
    const paga = await baixa('baixa · dar', atrasado, { versao: velho.versao, pagoEm: '2026-12-07', valorCentavos: 2_900_000, pin: PIN });
    await enviar('baixa · desfazer', { versao: paga.obrigacao.versao }, (c) => obrigacoes.desfazerBaixa(e.paulo, null, atrasado, c));

    const esocial = 'esocial.2026-11.empresa';
    const declaracao = await abrir('esocial · atrasado', esocial);
    const recibo = (nome: string, corpo: object) => enviar(nome, corpo, (c) => obrigacoes.juntarRecibo(e.paulo, null, esocial, c));
    const entregue = await recibo('recibo · juntar', { versao: declaracao.versao, entregueEm: '2026-12-15', recibo: '1.2.202611.0000001' });
    await enviar('recibo · desfazer', { versao: entregue.obrigacao.versao }, (c) => obrigacoes.desfazerRecibo(e.paulo, null, esocial, c));
    const dctf = await abrir('dctfweb · do contador', 'dctfweb.2026-11.empresa');
    await enviar('pergunta · mandar', { texto: dctf.pergunta.texto }, (c) => obrigacoes.perguntar(e.paulo, null, 'dctfweb.2026-11.empresa', c));
    // A mesma pergunta pelo WhatsApp da loja: o segundo toque não manda outra, e o contato que mudou com a tela aberta não recebe.
    const peloRegem = (nome: string, contato: string) =>
      enviar(nome, { texto: dctf.pergunta.texto, contato }, (c) => perguntas.pelaTela(e.paulo, null, 'dctfweb.2026-11.empresa', c));
    await peloRegem('pergunta · pelo Regem', dctf.pergunta.marca);
    await peloRegem('pergunta · pelo Regem, de novo', dctf.pergunta.marca);
    await peloRegem('recusa · confira o contato', '0'.repeat(12));
  });

  it('a gaveta de cada tipo, com as janelas e a conta do Fiscal', async () => {
    for (const [nome, id] of [
      ['13º · 2ª parcela', `decimo_2.2026.${e.centro}`], ['inss do 13º', 'inss_13.2026.empresa'], ['destda', 'destda.2026-11.empresa'], ['defis', 'defis.2026.empresa'],
      ['taxa', `taxa_prefeitura.2027.${e.centro}`], ['janela · IBS e CBS', 'janela_ibs_cbs.2027.empresa'], ['janela · Simples', 'janela_simples.2028.empresa'],
    ])
      await abrir(nome, id);
    await ler('conta · falta a receita', () => conta.ler(e.paulo, null, 'janela_ibs_cbs.2027.empresa'));
    await m.aliquota(e.t);
    await m.venda(e, e.centro, '2026-12-01', 40_000);
    await m.venda(e, e.praia, '2026-12-08', 20_000);
    await ler('conta · pronta', () => conta.ler(e.paulo, null, 'janela_ibs_cbs.2027.empresa'));
    await ler('conta · não é janela', () => conta.ler(e.paulo, null, DAS));
  });

  it('o 13º, o dia em que o caixa não cobre a folha e a lista depois de tudo', async () => {
    const tercas = Array.from({ length: 8 }, (_, i) => ({ dia: somarDias('2026-12-22', -7 * i), centavos: 800_000 }));
    await q(
      `with c as (insert into banco_conta (tenant_id, unidade_id, final) values ($1::uuid, $2::uuid, '0000') returning id),
            i as (insert into banco_importacao (tenant_id, unidade_id, conta_id, arquivo_hash, periodo_de, periodo_ate, saldo_centavos, saldo_em)
                  select $1::uuid, $2::uuid, c.id, 'x', '2026-10-01', '2026-12-22', 1000000, '2026-12-22' from c returning id, conta_id)
       insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, valor_centavos, descricao, descricao_hash, situacao)
       select $1::uuid, $2::uuid, i.conta_id, i.id, gen_random_uuid()::text, x.dia, x.centavos, 'linha de teste', 'x', 'so_no_banco'
         from i, jsonb_to_recordset($3::jsonb) as x(dia date, centavos bigint)`,
      [e.t, e.centro, JSON.stringify(tercas)],
    );
    const pagar = async (id: string, pagoEm: string, valorCentavos: number) =>
      obrigacoes.darBaixa(e.paulo, null, id, { versao: ((await leitura.abrir(e.paulo, null, id)) as any).versao, pagoEm, valorCentavos, pin: PIN });
    for (const loja of [e.centro, e.praia]) {
      await pagar(`salario.2026-11.${loja}`, '2026-12-04', 1_900_000);
      await pagar(`decimo_2.2026.${loja}`, '2026-12-18', 1_000_000);
    }
    await pagar('inss_13.2026.empresa', '2026-12-18', 100_000);
    const titulo = (nome: string, dia: string | null, centavos: number) =>
      q(`insert into titulo_financeiro (tenant_id, unidade_id, tipo, descricao, valor, vencimento) values ($1, $2, 'pagar', $3, $4, $5)`, [e.t, e.centro, nome, centavos / 100, dia]);
    await titulo('Internet', '2026-12-15', 10_000);
    await titulo('Aluguel', '2027-01-10', 300_000);
    await titulo('Reforma', null, 700_000);
    const decimo = (nome: string) => ler(nome, () => caixa.decimoTerceiro(e.paulo, null));
    const { versao } = (await decimo('13º')).lembrete;
    await comQuemReceba(() => decimo('13º · com o lembrete'));
    await contador.mudarAjustes(e.paulo, { versao, avisos: { decimo: false } });
    const { lembrete } = await decimo('13º · sem o lembrete');
    await enviar('lembrete · ligar', { versao: lembrete.versao, avisos: { decimo: true } }, (c) => contador.mudarAjustes(e.paulo, c));
    await ler('caixa', () => caixa.caixa(e.paulo));
    await listar('lista', e.paulo);
    await listar('lista · pagas', e.paulo, null, { situacao: 'paga' });
    await abrir('salário · o caixa não cobre', `salario.2026-12.${e.centro}`);
    await abrir('salário · pago', `salario.2026-11.${e.centro}`);
    // O app abre sempre com uma loja escolhida no alto. A guia da empresa toda é uma conta da matriz, o Centro: da Praia, a gaveta diz isso.
    await listar('lista · uma loja no seletor', e.paulo, e.praia);
    await abrir('das · com outra loja no seletor', DAS, e.paulo, e.praia);

    const antes = base.relogio;
    base.relogio = new Date('2027-01-18T13:00:00Z');
    await listar('lista · janeiro', e.paulo);
    await abrir('fgts · a guia não chegou', 'fgts.2026-12.empresa');
    base.relogio = antes;
  });

  it('as outras empresas: a que começa vazia, a de outro regime, e a agenda desligada', async () => {
    const nova = await m.empresaDaAgenda({ umaLojaSo: true, crt: null, semContador: true });
    await q(`update colaborador set vinculo = 'pj' where tenant_id = $1`, [nova.t]);
    await listar('lista · vazia', nova.paulo);
    await listar('lista · vazia do gerente', nova.gerson, nova.centro);
    const normal = await m.empresaDaAgenda({ umaLojaSo: true, crt: 3, semContador: true });
    await listar('lista · outro regime', normal.paulo);
    await ler('ajustes · sem contador', () => contador.ajustes(normal.paulo));
    delete process.env.AGENDA_OBRIGACOES;
    await listar('lista · desligada', e.paulo);
    process.env.AGENDA_OBRIGACOES = '1';
  });
});
