import { somarDias } from '../../common/data';
import { boletoDeTeste, codigo, contaDeConsumo, PIN, PIN_DO_GERENTE, PIN_ERRADO, URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { CNPJ, FILIAL, HOJE, montarAgenda, pixDeCobranca, type EmpresaDaAgendaDeTeste } from './agenda-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AGENDA COM O BANCO DE VERDADE (fase O1): o que cada pessoa vê, o que cada gravação muda, e o que acontece quando duas chegam juntas.
// "Hoje", para a agenda, é 23/12/2026; as contas a pagar usam o dia de verdade, e nenhuma prova depende dele.

jest.setTimeout(60_000);

(URL_PG ? describe : describe.skip)('a agenda de impostos e obrigações (Postgres)', () => {
  const m = montarAgenda('agenda');
  const { q, agenda } = m;
  const { leitura, base, obrigacoes, guias, contador, caixa, conta, fiscal, perguntas, pedidos } = agenda;
  let e: EmpresaDaAgendaDeTeste;

  beforeAll(async () => {
    await m.subir();
    e = await m.empresaDaAgenda();
  }, 120_000);
  afterAll(() => m.descer(), 60_000);

  const lista = async (user: any, unidade: string | null = null, consulta: object = {}): Promise<any> => leitura.listar(user, unidade, consulta);
  const nomes = (r: any): string[] => r.itens.map((i: any) => i.id.replace(e.centro, 'CENTRO').replace(e.praia, 'PRAIA'));

  describe('o que cada pessoa vê', () => {
    it('o presidente vê a empresa toda e as lojas, com a situação de cada uma', async () => {
      const r = await lista(e.paulo);
      expect(r).toMatchObject({ ligada: true, hoje: HOJE, comecouEm: '2026-12-01', presidente: true, veValores: true });
      expect(r.cabecalho).toEqual(['Empresa no Simples Nacional', 'datas lidas nas fontes oficiais em 14/12/2026', 'dezembro ainda não conferido com o contador', 'consulta oficial desligada']);
      expect(nomes(r).sort()).toEqual([
        'das.2026-11.empresa', 'das.2026-12.empresa', 'dctfweb.2026-11.empresa', 'dctfweb.2026-12.empresa', 'dctfweb_13.2026.empresa', 'decimo_2.2026.CENTRO', 'decimo_2.2026.PRAIA', 'defis.2026.empresa',
        'esocial.2026-11.empresa', 'esocial.2026-12.empresa', 'fgts.2026-11.empresa', 'fgts.2026-12.empresa', 'inss_13.2026.empresa', 'inss_ir.2026-11.empresa', 'inss_ir.2026-12.empresa',
        'janela_ibs_cbs.2027.empresa', 'janela_simples.2028.empresa', 'salario.2026-11.CENTRO', 'salario.2026-11.PRAIA', 'salario.2026-12.CENTRO', 'salario.2026-12.PRAIA',
        'taxa_prefeitura.2027.CENTRO', 'taxa_prefeitura.2027.PRAIA',
      ]);
      expect(Object.fromEntries(r.filtros.map((f: any) => [f.situacao, f.n]))).toMatchObject({ todas: 23, atrasada: 10, lancada: 0, paga: 0 });
      expect(r.total).toBe(23);
      expect(r.lojas.map((l: any) => l.nome)).toEqual(['Empresa toda', 'Centro', 'Praia']);
      expect(r.perguntas.map((p: any) => p.pergunta)).toEqual(['destda', 'parcelamento', 'consignado', 'parte_variavel', 'parte_variavel']);
      expect(r.faltam).toEqual([]);
    });

    it('o gerente vê o salário, o 13º e a taxa da loja dele; o imposto não sai nem na contagem, na busca, nem em "O que pede você"', async () => {
      const r = await lista(e.gerson, e.centro);
      expect(r).toMatchObject({ presidente: false, veValores: false, quem: [], lojas: [], perguntas: [], faltam: [] });
      expect(nomes(r).sort()).toEqual(['decimo_2.2026.CENTRO', 'salario.2026-11.CENTRO', 'salario.2026-12.CENTRO', 'taxa_prefeitura.2027.CENTRO']);
      expect(r.filtros.find((f: any) => f.situacao === 'todas').n).toBe(4);
      expect(r.pede.itens.map((i: any) => i.id.split('.')[0]).sort()).toEqual(['decimo_2', 'salario']);
      expect(r.cabecalho).toEqual([expect.stringMatching(/^Você vê as datas da Centro .*Imposto da empresa fica com o presidente/)]);
      for (const busca of ['FGTS', 'DAS', 'INSS', 'Simples']) expect((await lista(e.gerson, e.centro, { busca })).total).toBe(0);
      expect(JSON.stringify(r)).not.toMatch(/FGTS|DARF|eSocial|DCTF|Receita|Declara/);
      expect(r.filtros.map((f: any) => f.situacao)).toEqual(['todas', 'atrasada', 'semguia', 'lancada', 'vencelogo', 'prevista', 'paga']);
    });

    it('"De qual obrigação é": as que esperam uma guia, com qualquer filtro na lista; o gerente não recebe nenhuma', async () => {
      const { comGuia } = await lista(e.paulo);
      expect(comGuia.map((o: any) => [o.id.replace(e.centro, 'CENTRO').replace(e.praia, 'PRAIA'), o.nome, o.escopo]).sort()).toEqual([
        ['das.2026-11.empresa', 'DAS de novembro de 2026', 'Empresa toda'], ['das.2026-12.empresa', 'DAS de dezembro de 2026', 'Empresa toda'],
        ['fgts.2026-11.empresa', 'FGTS de novembro de 2026', 'Empresa toda'], ['fgts.2026-12.empresa', 'FGTS de dezembro e do 13º de 2026', 'Empresa toda'],
        ['inss_13.2026.empresa', 'INSS descontado do 13º de 2026', 'Empresa toda'],
        ['inss_ir.2026-11.empresa', 'INSS e IR descontados de novembro de 2026', 'Empresa toda'], ['inss_ir.2026-12.empresa', 'INSS e IR descontados de dezembro de 2026', 'Empresa toda'],
        ['taxa_prefeitura.2027.CENTRO', 'Taxa da prefeitura de 2027', 'Centro'], ['taxa_prefeitura.2027.PRAIA', 'Taxa da prefeitura de 2027', 'Praia'],
      ]);
      const filtrada = await lista(e.paulo, null, { situacao: 'paga', busca: 'nada disto' });
      expect([filtrada.total, filtrada.comGuia]).toEqual([0, comGuia]);
      expect((await lista(e.gerson, e.centro)).comGuia).toEqual([]);
    });

    it('a gaveta do que a pessoa não vê responde como a que não existe', async () => {
      const naoAchei = codigo('OBRIGACAO_NAO_ENCONTRADA');
      await expect(leitura.abrir(e.gerson, e.centro, 'das.2026-11.empresa')).rejects.toMatchObject(naoAchei);
      await expect(leitura.abrir(e.gerson, e.centro, `salario.2026-12.${e.praia}`)).rejects.toMatchObject(naoAchei);
      await expect(leitura.abrir(e.paulo, null, 'das.2026-01.empresa')).rejects.toMatchObject(naoAchei);
      await expect(leitura.abrir(e.paulo, null, "das.2026-11.empresa' or 1=1")).rejects.toMatchObject(naoAchei);
      const outra = await m.empresaDaAgenda();
      await expect(leitura.abrir(outra.paulo, null, `salario.2026-12.${e.centro}`)).rejects.toMatchObject(naoAchei);
      expect((await lista(outra.paulo)).itens.some((i: any) => i.id.includes(e.centro))).toBe(false);
    });

    it('com uma loja no seletor, o presidente vê a dela e a da empresa dela', async () => {
      const r = await lista(e.paulo, e.praia);
      expect(r.itens.filter((i: any) => i.lojaId).every((i: any) => i.lojaId === e.praia)).toBe(true);
      expect(r.itens.some((i: any) => i.id === 'das.2026-11.empresa')).toBe(true);
      expect(r.cabecalho.at(-1)).toBe('só o que é da Praia e da empresa dela; para ver outra loja, escolha no alto da página');
      const so = await m.empresaDaAgenda({ umaLojaSo: true });
      expect((await lista(so.paulo, so.centro)).cabecalho.at(-1)).toBe('consulta oficial desligada');
      // A lista é a da loja escolhida; o link de um aviso abre a obrigação de qualquer loja do presidente. A do gerente é sempre a dele.
      expect(r.itens.some((i: any) => i.id === `salario.2026-12.${e.centro}`)).toBe(false);
      expect(await leitura.abrir(e.paulo, e.praia, `salario.2026-12.${e.centro}`)).toMatchObject({ lojaId: e.centro, escopo: 'Centro', contaEm: null });
      await expect(leitura.abrir(e.greta, e.praia, `salario.2026-12.${e.centro}`)).rejects.toMatchObject(codigo('OBRIGACAO_NAO_ENCONTRADA'));
    });

    it('a gaveta diz a regra, a data desta vez, as fontes e o que fazer', async () => {
      const g: any = await leitura.abrir(e.paulo, null, 'das.2026-11.empresa');
      expect(g).toMatchObject({
        nome: 'DAS de novembro', situacao: 'atrasada', vence: '2026-12-21', versao: '0', semValor: 'falta', acoes: ['enviar_guia', 'dar_baixa', 'perguntar'], oQueAconteceu: [],
        faixa: { tom: 'critico', titulo: 'Venceu segunda, 21/12, e não foi paga' }, guia: { texto: 'O contador costuma mandar até 15/12/2026. Ainda não chegou.', guias: [] },
      });
      expect(g.data.destaVez).toBe('O dia 20 cai no domingo: passa para segunda, 21/12.');
      expect(g.pergunta).toMatchObject({ para: 'Contábil de Teste', contato: 'nao_confirmado', texto: expect.stringContaining('Sobre: DAS de novembro, que venceu segunda, 21/12. Já consta o pagamento? Se não, pode mandar a guia atualizada?') });
      const doGerente: any = await leitura.abrir(e.gerson, e.centro, `salario.2026-12.${e.centro}`);
      expect(doGerente).toMatchObject({ acoes: ['avisar_presidente'], pergunta: null, folha: null, quemCurto: 'O presidente paga', quanto: { semValor: 'oculto', valorCentavos: null } });
      // Nenhuma frase manda o gerente fazer o que só o presidente faz.
      expect([doGerente.pagamento[1].detalhe, doGerente.deOnde.contador.detalhe]).toEqual(['Quem dá a baixa é o presidente, com o PIN', 'O presidente manda o mês para ele conferir data por data']);
    });
  });

  describe('de onde vem o cadastro', () => {
    it('a agenda começa no dia em que alguém a abre, uma vez só', async () => {
      const nova = await m.empresaDaAgenda({ comecouEm: null, umaLojaSo: true });
      const [a, b] = await Promise.all([lista(nova.paulo), lista(nova.gerson)]);
      expect([a.comecouEm, b.comecouEm]).toEqual([HOJE, HOJE]);
      expect(await m.eventos(nova.t)).toEqual(['comecou']);
      // O que venceu antes não é cobrado.
      expect(a.itens.every((i: any) => i.vence >= HOJE)).toBe(true);
    });

    it('fora do Simples nenhuma data de imposto aparece, e a tela diz por quê; sem o regime, diz onde pôr', async () => {
      const normal = await m.empresaDaAgenda({ crt: 3, umaLojaSo: true, semContador: true });
      const r = await lista(normal.paulo);
      expect([...new Set(r.itens.map((i: any) => i.id.split('.')[0]))].sort()).toEqual(['decimo_2', 'salario', 'taxa_prefeitura']);
      expect(r.faltam.map((f: any) => [f.oQue, f.onde?.rota ?? null])).toEqual([['regime', null], ['contador', null]]);
      expect(r.faltam[0].texto).toMatch(/^Empresa fora do Simples Nacional\. A agenda ainda não tem as datas deste regime/);
      const semNada = await m.empresaDaAgenda({ crt: null, umaLojaSo: true });
      expect((await lista(semNada.paulo)).faltam[0]).toMatchObject({ oQue: 'regime', onde: { rota: '/fiscal-config' } });
    });

    it('o CNPJ e o regime vêm da mesma configuração fiscal das outras telas: a da loja, ou a da empresa inteira', async () => {
      const daEmpresa = await m.empresaDaAgenda({ umaLojaSo: true });
      await q(`update fiscal_config set unidade_id = null where tenant_id = $1`, [daEmpresa.t]);
      const { cadastro } = await base.ler(daEmpresa.paulo);
      expect(cadastro.empresas).toMatchObject([{ lugar: 'empresa', cnpj: CNPJ, regime: { codigo: 'simples' } }]);
    });

    it('quem saiu, o intermitente e o dono não contam na folha do mês', async () => {
      const nova = await m.empresaDaAgenda({ umaLojaSo: true });
      const pessoa = (vinculo: string, status: string) =>
        q(`insert into colaborador (tenant_id, nome, unidade_id, vinculo, status) values ($1, 'Teste', $2, $3, $4)`, [nova.t, nova.centro, vinculo, status]);
      await pessoa('intermitente', 'ativo');
      await pessoa('clt', 'desligado');
      await pessoa('clt', 'ativo');
      const { cadastro } = await base.ler(nova.paulo);
      // Os dois gerentes e o CLT que segue; o intermitente entra só em quem tem carteira assinada.
      expect(cadastro.lojas.map((l) => [l.pessoas, l.empregados])).toEqual([[3, 4]]);
    });

    it('a data da taxa é a do papel guardado em Vencimentos; sem ele, a da regra da cidade', async () => {
      const id = (ano: number): string => `taxa_prefeitura.${ano}.${e.centro}`;
      const regra: any = await leitura.abrir(e.paulo, null, id(2027));
      expect(regra).toMatchObject({ vence: '2027-07-10', deOnde: { texto: 'Da regra da cidade, em Vencimentos.' } });
      await q(`insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, vence_em) values ($1, $2, 'taxa_prefeitura', 'taxa', 'Taxa da prefeitura', '2027-07-12')`, [e.t, e.centro]);
      const papel: any = await leitura.abrir(e.paulo, null, id(2027));
      expect(papel).toMatchObject({ vence: '2027-07-12', deOnde: { texto: 'Do papel da loja, em Vencimentos.' } });
    });

    it('a regra da cidade que a DMS ainda não conferiu não vira data: a agenda diz o que falta, também ao gerente', async () => {
      const nova = await m.empresaDaAgenda({ umaLojaSo: true });
      await q(`update vencimento_regra set conferida_em = null where tipo = 'taxa_prefeitura' and uf = 'SP'`);
      try {
        for (const r of [await lista(nova.paulo), await lista(nova.gerson)]) {
          expect(r.itens.some((i: any) => i.id.startsWith('taxa_prefeitura'))).toBe(false);
          expect(r.faltam).toEqual([{ oQue: 'taxa', texto: expect.stringMatching(/^Falta a data da taxa da prefeitura da Centro\. .* Guarde o papel em Vencimentos/), onde: { texto: 'Vencimentos', rota: '/vencimentos' } }]);
        }
      } finally {
        await q(`update vencimento_regra set conferida_em = '2026-12-14' where tipo = 'taxa_prefeitura' and uf = 'SP'`);
      }
    });
  });

  describe('a folha, a baixa, o recibo e a pergunta', () => {
    let n: EmpresaDaAgendaDeTeste;
    let salario: string;
    let atrasado: string;
    beforeEach(async () => {
      n = await m.empresaDaAgenda({ umaLojaSo: true });
      salario = `salario.2026-12.${n.centro}`;
      atrasado = `salario.2026-11.${n.centro}`;
    });
    const abrir = async (id: string): Promise<any> => leitura.abrir(n.paulo, null, id);
    const DAS = 'das.2026-11.empresa';

    it('o total da folha: o que veio muda, o ausente fica, o nulo tira, e o mesmo pedido outra vez não grava de novo', async () => {
      expect(await abrir(salario)).toMatchObject({
        versao: '0', semValor: 'falta', folha: { liquidaCentavos: null, brutaCentavos: null, soOTotal: false }, acoes: ['informar_folha', 'dar_baixa', 'perguntar'],
      });
      const um: any = await obrigacoes.informarFolha(n.paulo, null, salario, { versao: '0', liquidaCentavos: 320_000, brutaCentavos: 400_000 });
      expect(um).toMatchObject({ ok: true, obrigacao: { valorCentavos: 320_000, estimado: false, quanto: { de: 'Da folha que o contador mandou.' }, folha: { liquidaCentavos: 320_000, brutaCentavos: 400_000 } } });
      expect(um.repetido).toBeUndefined();
      expect(await obrigacoes.informarFolha(n.pedro, null, salario, { versao: '0', liquidaCentavos: 320_000, brutaCentavos: 400_000 })).toMatchObject({ repetido: true });
      await expect(obrigacoes.informarFolha(n.pedro, null, salario, { versao: '0', liquidaCentavos: 1 })).rejects.toMatchObject(codigo('OBRIGACAO_MUDOU'));
      const dois: any = await obrigacoes.informarFolha(n.paulo, null, salario, { versao: um.obrigacao.versao, liquidaCentavos: 330_000 });
      expect(dois.obrigacao.folha).toMatchObject({ liquidaCentavos: 330_000, brutaCentavos: 400_000 });
      const tres: any = await obrigacoes.informarFolha(n.paulo, null, salario, { versao: dois.obrigacao.versao, liquidaCentavos: null, brutaCentavos: null });
      expect(tres.obrigacao).toMatchObject({ semValor: 'falta', folha: { liquidaCentavos: null, brutaCentavos: null } });
      expect(tres.obrigacao.oQueAconteceu.map((x: any) => x.texto.replace(/^[\d/]+: /, ''))).toEqual([
        'o total da folha chegou, R$ 3.200,00 (você).', 'o total da folha chegou, R$ 3.300,00 (você).', 'o total da folha foi tirado (você).',
      ]);
    });

    it('a folha que não fecha é recusada antes de gravar', async () => {
      const recusas: [string, object, string][] = [
        [salario, { versao: '0' }, 'CORPO_INVALIDO'],
        [salario, { versao: '0', liquidaCentavos: 10.5 }, 'CORPO_INVALIDO'],
        [salario, { versao: '0', liquidaCentavos: 100, valor: 1 }, 'CORPO_INVALIDO'],
        [salario, { versao: '0', liquidaCentavos: 500, brutaCentavos: 400 }, 'FOLHA_NAO_FECHA'],
        [`decimo_2.2026.${n.centro}`, { versao: '0', brutaCentavos: 400 }, 'SO_O_TOTAL'],
        [DAS, { versao: '0', liquidaCentavos: 400 }, 'NAO_DA_AGORA'],
        [`salario.2026-12.${e.centro}`, { versao: '0', liquidaCentavos: 400 }, 'OBRIGACAO_NAO_ENCONTRADA'],
      ];
      for (const [id, corpo, code] of recusas) await expect(obrigacoes.informarFolha(n.paulo, null, id, corpo)).rejects.toMatchObject(codigo(code));
      expect(await q(`select 1 from obrigacao where tenant_id = $1`, [n.t])).toEqual([]);
    });

    it('a baixa: o PIN errado conta a tentativa e não grava; o certo grava uma vez, com quem declarou', async () => {
      const corpo = { versao: '0', pagoEm: '2026-12-07' };
      const erros = async (): Promise<number[]> => (await q(`select erros from conta_pagar_pin where tenant_id = $1 and alvo = $2`, [n.t, `obrigacao:${atrasado}`])).map((l) => l.erros);
      await expect(obrigacoes.darBaixa(n.paulo, null, atrasado, { ...corpo, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
      expect([await erros(), await m.eventos(n.t), await q(`select 1 from obrigacao where tenant_id = $1`, [n.t])]).toEqual([[1], [], []]);
      const r: any = await obrigacoes.darBaixa(n.paulo, null, atrasado, { ...corpo, pin: PIN });
      expect(r.obrigacao).toMatchObject({
        situacao: 'paga', acoes: ['desfazer_baixa'], valorCentavos: null, quanto: { de: 'A baixa foi dada sem o valor.' }, faixa: { titulo: 'Paga em 07/12/2026', texto: 'Baixa com o PIN por Paulo.' },
      });
      // O mesmo pedido outra vez devolve o que está feito, sem pedir nem gastar PIN; outro dia é outro pedido.
      expect(await obrigacoes.darBaixa(n.pedro, null, atrasado, { ...corpo, pin: PIN_ERRADO })).toMatchObject({ repetido: true });
      await expect(obrigacoes.darBaixa(n.pedro, null, atrasado, { ...corpo, pagoEm: '2026-12-08', pin: PIN })).rejects.toMatchObject(codigo('JA_PAGA'));
      expect([await erros(), await m.eventos(n.t)]).toEqual([[1], ['baixa']]);
    });

    it('a baixa sem o valor leva o da folha que se sabe; o dia que não pode ser é recusado sem gastar o PIN', async () => {
      const { obrigacao }: any = await obrigacoes.informarFolha(n.paulo, null, atrasado, { versao: '0', liquidaCentavos: 250_000 });
      for (const pagoEm of ['2026-12-24', '2025-12-07']) await expect(obrigacoes.darBaixa(n.paulo, null, atrasado, { versao: obrigacao.versao, pagoEm, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('DIA_INVALIDO'));
      await expect(obrigacoes.darBaixa(n.paulo, null, atrasado, { versao: obrigacao.versao, pagoEm: '2026-02-30', pin: PIN })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
      expect(await q(`select 1 from conta_pagar_pin where tenant_id = $1`, [n.t])).toEqual([]);
      const r: any = await obrigacoes.darBaixa(n.paulo, null, atrasado, { versao: obrigacao.versao, pagoEm: '2026-12-05', pin: PIN });
      expect(r.obrigacao).toMatchObject({ situacao: 'paga', valorCentavos: 250_000, estimado: false });
    });

    it('dois presidentes dão a mesma baixa juntos: uma grava, a outra recebe o que está feito', async () => {
      const corpo = { versao: '0', pagoEm: '2026-12-07', pin: PIN };
      const r = await m.juntos(...m.vez(n.t), [() => obrigacoes.darBaixa(n.paulo, null, atrasado, corpo), () => obrigacoes.darBaixa(n.pedro, null, atrasado, corpo)]);
      expect(r.map((x: any) => x.value?.repetido ?? false).sort()).toEqual([false, true]);
      expect(await m.eventos(n.t)).toEqual(['baixa']);
    });

    it('desfeita a baixa, a obrigação volta a cobrar, e o que aconteceu continua escrito', async () => {
      const paga: any = await obrigacoes.darBaixa(n.paulo, null, atrasado, { versao: '0', pagoEm: '2026-12-07', valorCentavos: 9_900, pin: PIN });
      await expect(obrigacoes.desfazerBaixa(n.paulo, null, atrasado, { versao: '0' })).rejects.toMatchObject(codigo('OBRIGACAO_MUDOU'));
      const r: any = await obrigacoes.desfazerBaixa(n.paulo, null, atrasado, { versao: paga.obrigacao.versao });
      expect(r.obrigacao).toMatchObject({ situacao: 'atrasada', valorCentavos: null, comprovanteRef: null, acoes: ['informar_folha', 'dar_baixa', 'perguntar'] });
      expect(await obrigacoes.desfazerBaixa(n.paulo, null, atrasado, { versao: paga.obrigacao.versao })).toMatchObject({ repetido: true });
      expect(await m.eventos(n.t)).toEqual(['baixa', 'baixa_desfeita']);
      await expect(q(`update obrigacao_evento set acao = 'recibo' where tenant_id = $1`, [n.t])).rejects.toThrow(/a trilha não muda/);
    });

    it('o recibo fecha a declaração, e tirá-lo a abre de novo; a declaração não se paga, e o que se paga não tem recibo', async () => {
      const esocial = 'esocial.2026-11.empresa';
      await expect(obrigacoes.darBaixa(n.paulo, null, esocial, { versao: '0', pagoEm: '2026-12-15', pin: PIN })).rejects.toMatchObject(codigo('NAO_DA_AGORA'));
      await expect(obrigacoes.juntarRecibo(n.paulo, null, DAS, { versao: '0', entregueEm: '2026-12-15', recibo: '1' })).rejects.toMatchObject(codigo('NAO_DA_AGORA'));
      const r: any = await obrigacoes.juntarRecibo(n.paulo, null, esocial, { versao: '0', entregueEm: '2026-12-15', recibo: ' 1.2.202611.0000001 ' });
      expect(r.obrigacao).toMatchObject({ situacao: 'entregue', faixa: { titulo: 'Entregue pelo contador em 15/12/2026', texto: 'Recibo 1.2.202611.0000001.' }, acoes: ['desfazer_recibo'] });
      await expect(obrigacoes.juntarRecibo(n.paulo, null, esocial, { versao: r.obrigacao.versao, entregueEm: '2026-12-16', recibo: '2' })).rejects.toMatchObject(codigo('JA_ENTREGUE'));
      const volta: any = await obrigacoes.desfazerRecibo(n.paulo, null, esocial, { versao: r.obrigacao.versao });
      expect(volta.obrigacao).toMatchObject({ situacao: 'atrasada', acoes: ['juntar_recibo', 'perguntar'] });
      expect(await m.eventos(n.t)).toEqual(['recibo', 'recibo_desfeito']);
    });

    it('sem o número e sem a foto não há recibo, e a declaração segue aberta; a foto sozinha serve', async () => {
      const esocial = 'esocial.2026-11.empresa';
      for (const semProva of [{}, { recibo: '   ' }])
        await expect(obrigacoes.juntarRecibo(n.paulo, null, esocial, { versao: '0', entregueEm: '2026-12-15', ...semProva })).rejects.toMatchObject(codigo('FALTA_O_RECIBO'));
      expect([(await abrir(esocial)).situacao, await q(`select 1 from obrigacao where tenant_id = $1`, [n.t])]).toEqual(['atrasada', []]);
      const reciboRef = `https://fotos.exemplo/m/${n.t}/00000000-0000-4000-8000-000000000002.png`;
      expect(await obrigacoes.juntarRecibo(n.paulo, null, esocial, { versao: '0', entregueEm: '2026-12-15', reciboRef })).toMatchObject({ obrigacao: { situacao: 'entregue', reciboRef } });
    });

    it('o comprovante e o recibo, em foto ou em PDF, só entram se vieram pelo Regem, desta empresa', async () => {
      const daOutra = `https://fotos.exemplo/m/${e.t}/00000000-0000-4000-8000-000000000001.pdf`;
      const daqui = daOutra.replace(e.t, n.t);
      const esocial = 'esocial.2026-11.empresa';
      for (const comprovanteRef of [daOutra, daqui.replace('.pdf', '.html')])
        await expect(obrigacoes.darBaixa(n.paulo, null, atrasado, { versao: '0', pagoEm: '2026-12-07', pin: PIN, comprovanteRef })).rejects.toMatchObject(codigo('FOTO_INVALIDA'));
      await expect(obrigacoes.juntarRecibo(n.paulo, null, esocial, { versao: '0', entregueEm: '2026-12-15', reciboRef: 'javascript:1' })).rejects.toMatchObject(codigo('FOTO_INVALIDA'));
      expect(await obrigacoes.juntarRecibo(n.paulo, null, esocial, { versao: '0', entregueEm: '2026-12-15', reciboRef: daqui })).toMatchObject({ obrigacao: { situacao: 'entregue', reciboRef: daqui } });
      const r: any = await obrigacoes.darBaixa(n.paulo, null, atrasado, { versao: '0', pagoEm: '2026-12-07', pin: PIN, comprovanteRef: daqui });
      expect(r.obrigacao.comprovanteRef).toBe(daqui);
      expect(((await leitura.abrir(n.gerson, n.centro, atrasado)) as any).comprovanteRef).toBeNull();
    });

    it('a pergunta abre o WhatsApp do contador com o texto da pessoa, que lê antes para quem vai; o segundo toque não vira outro evento', async () => {
      // O contato que ninguém confirmou ainda também recebe: o nome e o número vêm escritos.
      const vai = { para: 'Contábil de Teste', numero: '(11) 90000-0000', contato: 'nao_confirmado' };
      expect((await abrir(DAS)).pergunta).toMatchObject(vai);
      const r: any = await obrigacoes.perguntar(n.paulo, null, DAS, { texto: ' O DAS já saiu? ' });
      expect(r).toMatchObject({ ok: true, ...vai, link: 'https://wa.me/5511900000000?text=O%20DAS%20j%C3%A1%20saiu%3F' });
      expect(r.obrigacao.versao).toBe('0');
      expect(await obrigacoes.perguntar(n.paulo, null, DAS, { texto: 'O DAS já saiu?' })).toMatchObject({ repetido: true, link: expect.stringContaining('wa.me/5511900000000') });
      await obrigacoes.perguntar(n.pedro, null, DAS, { texto: 'E então?' });
      expect(await m.eventos(n.t)).toEqual(['perguntou', 'perguntou']);
      await expect(obrigacoes.perguntar(n.paulo, null, DAS, { texto: '   ' })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
    });

    it('o contato que mudou depois de confirmado não recebe nada', async () => {
      await q(`update obrigacao_ajuste set contador_id = $2, contador_whatsapp = '5511900000000', contador_confirmado_em = now() where tenant_id = $1`, [n.t, n.contador]);
      expect(await obrigacoes.perguntar(n.paulo, null, DAS, { texto: 'O DAS já saiu?' })).toMatchObject({ contato: 'confirmado' });
      await q(`update contador set whatsapp = '11911111111' where id = $1`, [n.contador]);
      await expect(obrigacoes.perguntar(n.pedro, null, DAS, { texto: 'O DAS já saiu?' })).rejects.toMatchObject(codigo('CONTATO_MUDOU'));
      expect(await abrir(DAS)).toMatchObject({ pergunta: { contato: 'mudou' } });
      expect(await m.eventos(n.t)).toEqual(['perguntou']);
    });

    it('nada disto é do gerente, nem dentro da loja dele', async () => {
      const portas: (() => Promise<unknown>)[] = [
        () => obrigacoes.informarFolha(n.gerson, n.centro, salario, { versao: '0', liquidaCentavos: 100 }),
        () => obrigacoes.darBaixa(n.gerson, n.centro, atrasado, { versao: '0', pagoEm: '2026-12-07', pin: PIN_DO_GERENTE }),
        () => obrigacoes.desfazerBaixa(n.gerson, n.centro, atrasado, { versao: '0' }),
        () => obrigacoes.juntarRecibo(n.gerson, n.centro, 'esocial.2026-11.empresa', { versao: '0', entregueEm: '2026-12-15', recibo: '1' }),
        () => obrigacoes.desfazerRecibo(n.gerson, n.centro, 'esocial.2026-11.empresa', { versao: '0' }),
        () => obrigacoes.perguntar(n.gerson, n.centro, salario, { texto: 'Oi' }),
        async () => obrigacoes.paginaDoPin(n.gerson),
      ];
      for (const porta of portas) await expect(porta()).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect(await q(`select 1 from obrigacao where tenant_id = $1`, [n.t])).toEqual([]);
    });
  });

  describe('a guia: chega, confere com a agenda e vira conta a pagar com o PIN', () => {
    let n: EmpresaDaAgendaDeTeste;
    beforeEach(async () => {
      n = await m.empresaDaAgenda({ umaLojaSo: true });
    });
    const DAS = 'das.2026-11.empresa';
    const DEZEMBRO = 'das.2026-12.empresa';
    const abrir = async (id: string): Promise<any> => leitura.abrir(n.paulo, null, id);
    const codigoDoDas = (centavos: number): string => contaDeConsumo({ segmento: 5, empresa: '0328', centavos }).linhaDigitavel;
    /** A guia do DAS de novembro como sai do site: o vencimento escrito é o domingo da regra. */
    const doDas = (mais: object = {}) => ({ obrigacaoId: DAS, mes: '2026-11', documento: CNPJ, quemRecebe: 'Receita Federal', vencimento: '2026-12-20', linhaDigitavel: codigoDoDas(1_486_235), ...mais });
    const mandar = async (corpo: object, quem = n.paulo): Promise<any> => guias.registrar(quem, null, corpo);
    const lancar = async (g: any, mais: object = {}, quem = n.paulo): Promise<any> => guias.lancar(quem, null, g.id, { versao: g.versao, pin: PIN, ...mais });
    const daAgenda = () => q(`select id::text as id, situacao from obrigacao_guia where tenant_id = $1 order by mandada_em`, [n.t]);
    /** Os PINs errados que contam para a trava. */
    const erros = async (): Promise<number> => (await q(`select coalesce(sum(erros), 0)::int as n from conta_pagar_pin where tenant_id = $1`, [n.t]))[0].n;

    it('a que bate entra conferida; o PIN errado conta a tentativa e não lança; o certo faz dela uma conta, e uma só', async () => {
      const corpo = doDas();
      const { guia, ...r } = await mandar(corpo);
      expect(r).toMatchObject({ ok: true, guardada: true, jaEstava: false, pertenceA: null, obrigacao: { situacao: 'atrasada', valorCentavos: 1_486_235, estimado: false, chips: [{ tipo: 'guia_para_lancar' }] } });
      expect(guia).toMatchObject({ situacao: 'chegou', confere: 'confere', titulo: 'Bate com a agenda', motivos: [], temCodigo: true, temPix: false, paraPagar: null, acoes: ['lancar', 'descartar'] });
      // Hoje é 23/12: a guia do dia 21 bate com a agenda, mas não se paga mais com ela.
      expect(r.obrigacao.faixa.texto).toBe('A guia chegou, mas o dia dela passou. Se já foi paga, dê baixa com o PIN. Se não, peça a guia atualizada ao contador.');
      await expect(lancar(guia, { pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
      expect([await m.titulos(n.t), await erros()]).toEqual([[], 1]);

      const feito = await lancar(guia);
      // O domingo da guia vira a segunda, o dia que vale no banco; o nome diz o ano.
      expect(await m.titulos(n.t)).toMatchObject([
        { status: 'aberto', valor: '14862.35', vencimento: '2026-12-21', descricao: 'DAS de novembro de 2026', categoria: 'imposto da empresa', unidade_id: n.centro, fornecedor_id: null },
      ]);
      expect(feito).toMatchObject({ ok: true, conta: { jaEstava: false }, obrigacao: { acoes: ['ver_em_contas', 'perguntar'], valorCentavos: 1_486_235 } });
      expect(feito.obrigacao.guia.guias).toMatchObject([
        { id: guia.id, situacao: 'lancada', titulo: 'Em Contas a pagar', contaId: feito.conta.id, acoes: ['ver_em_contas'], paraPagar: { linhaDigitavel: expect.stringMatching(/^8/), pixCopiaECola: null } },
      ]);
      // Outra vez, com a versão velha e o PIN errado: devolve o que está feito, sem gastar tentativa.
      expect(await lancar(guia, { pin: PIN_ERRADO }, n.pedro)).toMatchObject({ repetido: true, conta: { id: feito.conta.id, jaEstava: true } });
      expect([(await m.titulos(n.t)).length, await m.caixa(n.t), await m.eventos(n.t), await erros()]).toEqual([1, [], ['guia_chegou', 'guia_lancada'], 1]);
      // A mesma guia mandada de novo mostra a conta que já existe.
      expect(await mandar(corpo)).toMatchObject({ jaEstava: true, guia: { id: guia.id, situacao: 'lancada' } });
    });

    it('dois presidentes mandam e lançam juntos: uma guia, uma conta', async () => {
      const corpo = doDas();
      const mandadas = await m.juntos(...m.vez(n.t), [() => mandar(corpo), () => mandar(corpo, n.pedro)]);
      expect(mandadas.map((x: any) => x.value?.jaEstava).sort()).toEqual([false, true]);
      const guia = (await abrir(DAS)).guia.guias[0];
      const lancadas = await m.juntos(...m.vez(n.t), [() => lancar(guia), () => lancar(guia, {}, n.pedro)]);
      expect(lancadas.map((x: any) => x.value?.repetido ?? false).sort()).toEqual([false, true]);
      expect([(await daAgenda()).length, (await m.titulos(n.t)).length, await m.eventos(n.t)]).toEqual([1, 1, ['guia_chegou', 'guia_lancada']]);
    });

    it('a mesma guia por dois caminhos é uma linha: a segunda leitura completa a primeira, e nada se grava à toa', async () => {
      const digitada = { obrigacaoId: DAS, mes: '2026-11', vencimento: '2026-12-21', valorCentavos: 1_486_235 };
      const um = await mandar(digitada);
      expect(um.guia).toMatchObject({ confere: 'segurada', motivos: ['sem_empresa'], temCodigo: false });
      const pelaFoto = doDas({ mes: undefined, vencimento: '2026-12-21' });
      const dois = await mandar(pelaFoto);
      expect(dois).toMatchObject({ jaEstava: true, guia: { id: um.guia.id, confere: 'confere', temCodigo: true } });
      expect(await mandar(pelaFoto)).toMatchObject({ jaEstava: true, guia: { versao: dois.guia.versao } });
      const fotoRef = `https://fotos.exemplo/m/${n.t}/00000000-0000-4000-8000-000000000003.jpg`;
      const tres = await mandar({ ...digitada, fotoRef });
      expect(tres.guia).toMatchObject({ id: um.guia.id, fotoRef, temCodigo: true, confere: 'confere' });
      expect(tres.obrigacao.oQueAconteceu.map((x: any) => x.texto.replace(/^[\d/]+: /, ''))).toEqual([
        'a guia chegou, R$ 14.862,35, e ficou segurada (você).', 'a guia foi corrigida, e bate com a agenda (você).', 'a foto da guia foi guardada (você).',
      ]);
      // Um Pix que chega depois não entra na guia que já tinha como pagar.
      const comPix = await mandar({ ...digitada, pixCopiaECola: pixDeCobranca('pix.exemplo.com.br/cobranca/9', 1_486_235, 'OUTRO NOME') });
      expect(comPix.guia).toMatchObject({ id: um.guia.id, temPix: false, quemRecebe: 'Receita Federal', versao: tres.guia.versao });
      expect((await daAgenda()).length).toBe(1);
    });

    it('de onde ela veio sai do arquivo guardado, e o PDF segue com ela para Contas a pagar', async () => {
      const arquivo = (nome: string): string => `https://fotos.exemplo/m/${n.t}/00000000-0000-4000-8000-00000000000${nome}`;
      const digitada = await mandar({ obrigacaoId: DEZEMBRO, mes: '2026-12', valorCentavos: 100 });
      const daFoto = await mandar(doDas({ obrigacaoId: DEZEMBRO, mes: '2026-12', vencimento: '2027-01-20', fotoRef: arquivo('4.jpg') }));
      const doPdf = await mandar(doDas({ linhaDigitavel: codigoDoDas(1_486_236), fotoRef: arquivo('5.pdf') }));
      expect([digitada, daFoto, doPdf].map((r) => r.guia.origem)).toEqual(['digitada', 'foto', 'arquivo']);
      expect(doPdf.guia).toMatchObject({ confere: 'confere', fotoRef: arquivo('5.pdf') });
      const { conta } = await lancar(doPdf.guia);
      expect(await m.contaDoTitulo((await m.titulos(n.t))[0].id)).toMatchObject({ id: conta.id, foto_ref: arquivo('5.pdf'), origem: 'foto' });
    });

    it('a descartada não aparece mais, e mandada de novo reabre a mesma linha', async () => {
      const corpo = doDas();
      const { guia } = await mandar(corpo);
      await expect(guias.descartar(n.paulo, null, guia.id, { versao: '1' })).rejects.toMatchObject(codigo('GUIA_MUDOU'));
      const fora: any = await guias.descartar(n.paulo, null, guia.id, { versao: guia.versao });
      expect(fora.obrigacao).toMatchObject({ guia: { guias: [] }, chips: [] });
      expect(await guias.descartar(n.pedro, null, guia.id, { versao: guia.versao })).toMatchObject({ repetido: true });
      await expect(lancar(guia)).rejects.toMatchObject(codigo('GUIA_MUDOU'));
      const volta = await mandar(corpo, n.pedro);
      expect(volta).toMatchObject({ guardada: true, jaEstava: false, guia: { id: guia.id, confere: 'confere', mandada: { nome: 'Pedro' }, acoes: ['lancar', 'descartar'] } });
      expect([await daAgenda(), await m.eventos(n.t)]).toEqual([[{ id: guia.id, situacao: 'aberta' }], ['guia_chegou', 'guia_descartada', 'guia_voltou']]);
      await lancar(volta.guia);
      expect((await m.titulos(n.t)).length).toBe(1);
    });

    it('a de outro mês não vira conta nem com o contador confirmando, e diz de quem é; mandada para a certa, muda de lugar', async () => {
      const deDezembro = doDas({ mes: '2026-12', vencimento: '2027-01-20' });
      const errada = await mandar(deDezembro);
      expect(errada).toMatchObject({ guardada: true, pertenceA: { id: DEZEMBRO, nome: 'DAS de dezembro' }, guia: { confere: 'nunca', titulo: 'Não lancei: esta guia é de dezembro de 2026', acoes: ['descartar'] } });
      // A guia que não é dela não faz a obrigação parecer resolvida, nem dá um valor a ela.
      expect(errada.obrigacao).toMatchObject({ situacao: 'atrasada', semValor: 'falta', chips: [{ tipo: 'guia_segurada' }] });
      await expect(lancar(errada.guia, { contadorConfirmou: true })).rejects.toMatchObject({ response: { code: 'GUIA_SEGURADA', details: { confere: 'nunca', motivos: ['outro_mes', 'outro_vencimento'] } } });
      const certa = await mandar({ ...deDezembro, obrigacaoId: DEZEMBRO });
      expect(certa).toMatchObject({ guardada: true, pertenceA: null, guia: { id: errada.guia.id, confere: 'confere' }, obrigacao: { id: DEZEMBRO } });
      expect([(await abrir(DAS)).guia.guias, (await daAgenda()).length, await m.eventos(n.t)]).toEqual([[], 1, ['guia_segurada', 'guia_mudou', 'guia_chegou']]);
      await lancar(certa.guia);
      expect(await m.titulos(n.t)).toMatchObject([{ descricao: 'DAS de dezembro de 2026', vencimento: '2027-01-20' }]);
      await expect(mandar(deDezembro)).rejects.toMatchObject({ response: { code: 'GUIA_DE_OUTRA', details: { obrigacaoId: DEZEMBRO } } });
      expect(await erros()).toBe(0);
    });

    it('a que a agenda segura só vai com o contador tendo confirmado, e isso fica escrito', async () => {
      const { guia } = await mandar(doDas({ documento: undefined, vencimento: '2026-12-28' }));
      expect(guia).toMatchObject({ confere: 'segurada', motivos: ['sem_empresa', 'outro_vencimento'], acoes: ['lancar_com_o_contador', 'descartar'] });
      for (const semEle of [{}, { contadorConfirmou: false }])
        await expect(lancar(guia, { ...semEle, pin: PIN_ERRADO })).rejects.toMatchObject({ response: { code: 'GUIA_SEGURADA', details: { confere: 'segurada' } } });
      const feito = await lancar(guia, { contadorConfirmou: true });
      expect(feito.obrigacao.guia.guias[0]).toMatchObject({ situacao: 'lancada', confirmada: { nome: 'Paulo' }, texto: expect.stringContaining('depois que o contador confirmou') });
      expect(feito.obrigacao.oQueAconteceu[1].texto).toContain('com o PIN, com a confirmação do contador (você).');
      // O dia que o contador confirmou é o da guia, e a agenda diz qual é: na dela, a obrigação já venceu.
      expect(await m.titulos(n.t)).toMatchObject([{ vencimento: '2026-12-28' }]);
      expect(feito.obrigacao).toMatchObject({ vence: '2026-12-21', faixa: { texto: 'A guia está em Contas a pagar, e vence segunda, 28/12. Se já foi paga, a baixa se dá lá.' } });
      expect((await lista(n.paulo)).pede.itens.find((i: any) => i.id === DAS).porque).toBe('Venceu segunda, 21/12 · a guia está em Contas a pagar, e vence segunda, 28/12');
      expect(feito.obrigacao.pergunta.texto).toContain('A guia que está com a gente vence segunda, 28/12. Falta mais alguma coisa?');
      expect(await erros()).toBe(0);
    });

    it('de outra empresa, em boleto de banco ou repetida: nunca vira conta; da obrigação já paga, nem se guarda', async () => {
      const deOutra = await mandar(doDas({ documento: '11222333000181' }));
      const boleto = await mandar(doDas({ linhaDigitavel: boletoDeTeste({ centavos: 1_500_000, vencimento: '2026-12-21' }).linhaDigitavel, vencimento: '2026-12-21' }));
      expect([deOutra.guia.motivos, boleto.guia.motivos]).toEqual([['outra_empresa'], ['outro_codigo']]);
      for (const { guia } of [deOutra, boleto]) await expect(lancar(guia, { contadorConfirmou: true })).rejects.toMatchObject(codigo('GUIA_SEGURADA'));
      // As duas que nunca poderiam valer não fazem a certa parecer repetida; a segunda que poderia, sim.
      const certa = await mandar(doDas());
      const segunda = await mandar(doDas({ linhaDigitavel: codigoDoDas(1_499_000) }));
      expect([certa.guia.confere, segunda.guia.motivos]).toEqual(['confere', ['outra_guia']]);
      expect(await m.titulos(n.t)).toEqual([]);

      const { obrigacao } = await mandar({ obrigacaoId: DEZEMBRO, mes: '2026-12', valorCentavos: 100 });
      await obrigacoes.darBaixa(n.paulo, null, DEZEMBRO, { versao: obrigacao.versao, pagoEm: '2026-12-22', pin: PIN });
      const antes = await daAgenda();
      const tarde = await mandar(doDas({ obrigacaoId: DEZEMBRO, mes: '2026-12', vencimento: '2027-01-20' }));
      expect(tarde).toMatchObject({ guardada: false, jaEstava: false, guia: { id: null, versao: null, confere: 'nunca', titulo: 'Não lancei: esta já foi paga', acoes: [] }, obrigacao: { situacao: 'paga' } });
      expect(await daAgenda()).toEqual(antes);
    });

    it('o FGTS é só por Pix: o copia e cola fica cifrado, e só aparece inteiro depois do PIN', async () => {
      const pixCopiaECola = pixDeCobranca('pix.exemplo.gov.br/cobranca/7', 70_000);
      const doFgts = { obrigacaoId: 'fgts.2026-11.empresa', mes: '2026-11', documento: CNPJ, vencimento: '2026-12-18', pixCopiaECola };
      const chave = process.env.SEGREDOS_CHAVE;
      try {
        delete process.env.SEGREDOS_CHAVE;
        await expect(mandar(doFgts)).rejects.toMatchObject({ status: 503, ...codigo('SEM_CHAVE_DOS_SEGREDOS') });
      } finally {
        process.env.SEGREDOS_CHAVE = chave;
      }
      const r = await mandar(doFgts);
      expect(r.guia).toMatchObject({ confere: 'confere', temPix: true, temCodigo: false, paraPagar: null, quemRecebe: 'RECEITA FEDERAL' });
      expect(JSON.stringify(r)).not.toContain('br.gov.bcb.pix');
      const [gravada] = await q(`select pix, pix_nome from obrigacao_guia where tenant_id = $1`, [n.t]);
      expect([gravada.pix.startsWith('v1:'), gravada.pix_nome]).toEqual([true, 'RECEITA FEDERAL']);
      const feito = await lancar(r.guia);
      expect(feito.obrigacao.guia.guias[0].paraPagar).toEqual({ linhaDigitavel: null, pixCopiaECola });
      expect(await m.titulos(n.t)).toMatchObject([{ descricao: 'FGTS de novembro de 2026', vencimento: '2026-12-18', valor: '700.00' }]);
    });

    it('segurada em Contas a pagar: liberada lá, aparece lançada sozinha; descartada lá, volta para a agenda', async () => {
      // A mesma cobrança já tinha sido descartada como golpe.
      const ateSegurar = async (obrigacaoId: string, corpo: object): Promise<{ guia: any; contaId: string }> => {
        const { guia } = await mandar({ ...corpo, obrigacaoId });
        const { conta } = await lancar(guia);
        await m.contas.desfazerLancamento(n.paulo, null, conta.id, { versao: await m.versao(n.paulo, conta.id) });
        const voltou = (await abrir(obrigacaoId)).guia.guias[0];
        expect(voltou).toMatchObject({ id: guia.id, situacao: 'chegou', acoes: ['lancar', 'descartar'], paraPagar: null });
        await q(`update conta_pagar set situacao = 'descartada', saiu_motivo = 'golpe' where id = $1`, [conta.id]);
        await expect(lancar(voltou)).rejects.toMatchObject({ response: { code: 'CONTA_SEGURADA', details: { contaId: conta.id, motivos: [expect.stringContaining('golpe')] } } });
        const segurada = await abrir(obrigacaoId);
        expect(segurada).toMatchObject({ acoes: expect.arrayContaining(['ver_em_contas']), guia: { guias: [{ situacao: 'segurada_nas_contas', contaId: conta.id, acoes: ['ver_em_contas'], paraPagar: null }] } });
        const g = segurada.guia.guias[0];
        await expect(lancar(g)).rejects.toMatchObject(codigo('CONTA_SEGURADA'));
        await expect(guias.descartar(n.paulo, null, g.id, { versao: g.versao })).rejects.toMatchObject(codigo('NAS_CONTAS'));
        return { guia: g, contaId: conta.id };
      };

      const um = await ateSegurar(DAS, doDas());
      await m.contas.liberar(n.paulo, null, um.contaId, { versao: await m.versao(n.paulo, um.contaId), motivo: 'Liguei no escritório e confirmei.', liguei: true, pin: PIN });
      expect((await abrir(DAS)).guia.guias).toMatchObject([{ id: um.guia.id, situacao: 'lancada', contaId: um.contaId, paraPagar: { linhaDigitavel: expect.stringMatching(/^8/) } }]);

      const dois = await ateSegurar(DEZEMBRO, doDas({ mes: '2026-12', vencimento: '2027-01-20' }));
      await m.contas.descartar(n.paulo, null, dois.contaId, { versao: await m.versao(n.paulo, dois.contaId), motivo: 'repetida' });
      expect(await abrir(DEZEMBRO)).toMatchObject({ chips: [{ tipo: 'guia_para_lancar' }], guia: { guias: [{ id: dois.guia.id, situacao: 'chegou', acoes: ['lancar', 'descartar'] }] } });
      expect((await m.titulos(n.t)).filter((t) => t.status === 'aberto').length).toBe(1);
    });

    it('a cobrança que já era conta a pagar só é ligada à agenda; e sem a conferência das contas, nasce pelo Financeiro de sempre', async () => {
      const corpo = doDas({ vencimento: '2026-12-21' });
      const ja: any = await m.lancar(n.paulo, null, { descricao: 'DAS', categoria: 'taxa', valor: 14_862.35, vencimento: '2026-12-21', linhaDigitavel: corpo.linhaDigitavel, lojaId: n.centro });
      const { guia } = await mandar(corpo);
      expect(await lancar(guia)).toMatchObject({ conta: { id: ja.id, jaEstava: true }, obrigacao: { oQueAconteceu: [{}, { texto: expect.stringContaining('a guia já estava em Contas a pagar') }] } });
      expect((await m.titulos(n.t)).length).toBe(1);

      delete process.env.CONTAS_CONFERIDAS;
      try {
        const outra = (await mandar(doDas({ obrigacaoId: DEZEMBRO, mes: '2026-12', vencimento: '2027-01-20' }))).guia;
        const feito = await lancar(outra);
        const titulo = (await m.titulos(n.t)).find((t) => t.descricao === 'DAS de dezembro de 2026');
        expect(titulo).toMatchObject({ status: 'aberto', valor: '14862.35', vencimento: '2027-01-20', categoria: 'imposto da empresa', unidade_id: n.centro });
        expect(feito).toMatchObject({ conta: { id: titulo.id, jaEstava: false }, obrigacao: { guia: { guias: [{ situacao: 'lancada', contaId: titulo.id }] } } });
        expect(await m.contaDoTitulo(titulo.id)).toBeUndefined();
      } finally {
        process.env.CONTAS_CONFERIDAS = '1';
      }
    });

    it('a guia da empresa toda entra em Contas a pagar pela loja da matriz: o presidente a acha lá, e de outra loja a agenda diz qual escolher', async () => {
      const d = await m.empresaDaAgenda();
      // A mais antiga virou filial: quem manda é o CNPJ, não a ordem em que as lojas nasceram.
      await q(`update fiscal_config set cnpj = case when unidade_id = $2 then $3 else $4 end where tenant_id = $1`, [d.t, d.centro, FILIAL, CNPJ]);
      const { guia }: any = await guias.registrar(d.paulo, d.centro, doDas());
      const { conta }: any = await guias.lancar(d.paulo, d.centro, guia.id, { versao: guia.versao, pin: PIN });
      expect(await m.titulos(d.t)).toMatchObject([{ descricao: 'DAS de novembro de 2026', unidade_id: d.praia }]);
      const daGaveta = async (loja: string | null): Promise<any> => ((await leitura.abrir(d.paulo, loja, DAS)) as any).contaEm;
      expect([await daGaveta(d.centro), await daGaveta(d.praia), await daGaveta(null)]).toEqual([{ loja: 'Praia' }, null, null]);
      expect(await m.leitura.ver(d.paulo, d.praia, conta.id)).toMatchObject({ id: conta.id });
      await expect(m.leitura.ver(d.paulo, d.centro, conta.id)).rejects.toBeDefined();
      // O imposto é do presidente: a gerente da matriz não o vê.
      await expect(m.leitura.ver(d.greta, d.praia, conta.id)).rejects.toBeDefined();
      // A que o Mister lançou antes sem saber a loja não é de lista nenhuma: a gaveta diz isso, em vez de mandar a um lugar vazio.
      await q(`update titulo_financeiro set unidade_id = null where tenant_id = $1`, [d.t]);
      await q(`update conta_pagar set unidade_id = null where tenant_id = $1`, [d.t]);
      expect(await daGaveta(d.praia)).toEqual({ loja: null });
    });

    it('com duas empresas na conta, a guia vai pela loja de cada uma, e o nome diz de qual é; a taxa da prefeitura é da loja', async () => {
      const d = await m.empresaDaAgenda();
      await q(`update fiscal_config set cnpj = '11222333000181' where tenant_id = $1 and unidade_id = $2`, [d.t, d.praia]);
      const r: any = await leitura.listar(d.paulo, null, { periodo: '2026-12' });
      const daPraia = r.itens.find((i: any) => i.nome === 'DAS de novembro' && i.escopo === 'Empresa de Praia');
      const { guia }: any = await guias.registrar(d.paulo, null, doDas({ obrigacaoId: daPraia.id, documento: '11222333000181' }));
      expect(await guias.lancar(d.paulo, null, guia.id, { versao: guia.versao, pin: PIN })).toMatchObject({ ok: true, obrigacao: { id: daPraia.id } });
      expect(await m.titulos(d.t)).toMatchObject([{ descricao: 'DAS de novembro de 2026 (Empresa de Praia)', unidade_id: d.praia }]);

      const taxa = `taxa_prefeitura.2027.${d.praia}`;
      const { data }: any = await leitura.abrir(d.paulo, null, taxa);
      const daTaxa: any = await guias.registrar(d.paulo, null, {
        obrigacaoId: taxa, mes: '2027', documento: '11222333000181', vencimento: '2027-07-10', linhaDigitavel: contaDeConsumo({ segmento: 1, empresa: '3550', centavos: 52_340 }).linhaDigitavel,
      });
      expect([data.regra.length > 0, daTaxa.guia]).toMatchObject([true, { confere: 'confere', acoes: ['lancar', 'descartar'] }]);
      await guias.lancar(d.paulo, d.praia, daTaxa.guia.id, { versao: daTaxa.guia.versao, pin: PIN });
      expect((await m.titulos(d.t)).find((x) => x.categoria === 'taxa')).toMatchObject({ descricao: 'Taxa da prefeitura de 2027', valor: '523.40', unidade_id: d.praia });
    });

    it('o que não é desta pessoa, desta empresa ou desta obrigação não entra, e nada fica gravado', async () => {
      const recusas: [object, string][] = [
        [doDas({ obrigacaoId: `salario.2026-12.${n.centro}` }), 'SEM_GUIA'],
        [doDas({ obrigacaoId: 'esocial.2026-11.empresa' }), 'SEM_GUIA'],
        [doDas({ obrigacaoId: 'das.2020-01.empresa' }), 'OBRIGACAO_NAO_ENCONTRADA'],
        [doDas({ mes: '2026-13' }), 'CORPO_INVALIDO'],
        [doDas({ valor: 1 }), 'CORPO_INVALIDO'],
        [doDas({ linhaDigitavel: `${codigoDoDas(100).slice(0, -1)}${(Number(codigoDoDas(100).slice(-1)) + 1) % 10}` }), 'CODIGO_NAO_CONFERE'],
        [doDas({ linhaDigitavel: undefined }), 'GUIA_SEM_VALOR'],
        [doDas({ linhaDigitavel: undefined, pixCopiaECola: pixDeCobranca('pix.exemplo.gov.br/cobranca/7', 70_000).slice(0, -2) }), 'PIX_NAO_CONFERE'],
        [doDas({ fotoRef: `https://fotos.exemplo/m/${e.t}/00000000-0000-4000-8000-000000000001.jpg` }), 'FOTO_INVALIDA'],
      ];
      for (const [corpo, code] of recusas) await expect(mandar(corpo)).rejects.toMatchObject(codigo(code));
      expect([await q(`select 1 from obrigacao where tenant_id = $1`, [n.t]), await daAgenda()]).toEqual([[], []]);

      const { guia } = await mandar(doDas());
      const deOutraEmpresa = (id: string) => [() => guias.lancar(e.paulo, null, id, { versao: guia.versao, pin: PIN }), () => guias.descartar(e.paulo, null, id, { versao: guia.versao })];
      for (const porta of [...deOutraEmpresa(guia.id), ...deOutraEmpresa('nao-e-um-id')]) await expect(porta()).rejects.toMatchObject(codigo('GUIA_NAO_ENCONTRADA'));
      const doGerente = [
        () => guias.registrar(n.gerson, n.centro, doDas()),
        () => guias.lancar(n.gerson, n.centro, guia.id, { versao: guia.versao, pin: PIN_DO_GERENTE }),
        () => guias.descartar(n.gerson, n.centro, guia.id, { versao: guia.versao }),
      ];
      for (const porta of doGerente) await expect(porta()).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(lancar(guia, { versao: '1' })).rejects.toMatchObject(codigo('GUIA_MUDOU'));
      await expect(lancar(guia, { pin: undefined })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
      expect([await m.titulos(n.t), await q(`select 1 from conta_pagar_pin where tenant_id = $1`, [n.t])]).toEqual([[], []]);
    });
  });

  describe('o contador, os ajustes, as perguntas e o mês que ele confere', () => {
    let n: EmpresaDaAgendaDeTeste;
    beforeEach(async () => {
      n = await m.empresaDaAgenda({ umaLojaSo: true });
    });
    const ajustes = async (): Promise<any> => contador.ajustes(n.paulo);
    const noCadastro = () => q(`select id::text as id, nome, whatsapp, email from contador where tenant_id = $1 order by created_at`, [n.t]);
    const erros = async (): Promise<number> => (await q(`select coalesce(sum(erros), 0)::int as n from conta_pagar_pin where tenant_id = $1 and alvo = 'contador'`, [n.t]))[0].n;
    const ESCRITORIO = { nome: 'Contábil de Teste', whatsapp: '(11) 90000-0000' };
    /** O contato confirmado com o PIN, como nos ajustes. */
    const confirmar = async (mais: object = {}): Promise<any> => contador.mudarContador(n.paulo, { ...ESCRITORIO, versao: (await ajustes()).contador.versao, pin: PIN, ...mais });

    it('o telefone e o e-mail do contador só mudam com o PIN; quem atende muda sem ele, e o mesmo pedido outra vez não gasta nada', async () => {
      const antes = await ajustes();
      expect(antes.contador).toMatchObject({ nome: 'Contábil de Teste', quem: null, numero: '(11) 90000-0000', email: null, contato: 'nao_confirmado', antes: null });
      const novo = { nome: ' Contábil  de Teste ', quem: 'Rita', whatsapp: '11 91111-1111', email: 'Fiscal@Escritorio.exemplo', versao: antes.contador.versao };
      await expect(contador.mudarContador(n.paulo, novo)).rejects.toMatchObject(codigo('FALTA_O_PIN'));
      await expect(contador.mudarContador(n.paulo, { ...novo, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO'));
      expect([await noCadastro(), await erros(), await m.eventos(n.t)]).toEqual([[{ id: n.contador, nome: 'Contábil de Teste', whatsapp: '11900000000', email: null }], 1, []]);

      const feito: any = await contador.mudarContador(n.paulo, { ...novo, pin: PIN });
      expect(feito).toMatchObject({
        ok: true,
        ajustes: { contador: { nome: 'Contábil de Teste', quem: 'Rita', numero: '(11) 91111-1111', email: 'fiscal@escritorio.exemplo', contato: 'confirmado', texto: expect.stringMatching(/^Confirmado com o PIN em .*, por Paulo\.$/) } },
      });
      expect(feito.repetido).toBeUndefined();
      // A mesma linha do cadastro, com o telefone como a outra tela o guarda.
      expect(await noCadastro()).toEqual([{ id: n.contador, nome: 'Contábil de Teste', whatsapp: '11911111111', email: 'fiscal@escritorio.exemplo' }]);

      expect(await contador.mudarContador(n.pedro, { ...novo, pin: PIN_ERRADO })).toMatchObject({ repetido: true });
      await expect(contador.mudarContador(n.pedro, { ...novo, quem: 'Bia', pin: PIN_ERRADO })).rejects.toMatchObject(codigo('AJUSTES_MUDARAM'));
      const semPin: any = await contador.mudarContador(n.pedro, { ...novo, quem: 'Bia', versao: feito.ajustes.contador.versao });
      expect(semPin.ajustes.contador).toMatchObject({ quem: 'Bia', contato: 'confirmado' });
      expect([await erros(), await m.eventos(n.t)]).toEqual([1, ['contador_mudou', 'ajustes_mudaram']]);
      expect(semPin.ajustes.oQueAconteceu.map((x: any) => x.texto.replace(/^[\d/]+: /, ''))).toEqual(['o contato do contador foi confirmado com o PIN (Paulo).', 'os dados do contador foram acertados (você).']);
      // Os oito algarismos, em qualquer das formas do telefone: quatro cairiam por sorte num id.
      expect(JSON.stringify(m.auditados.filter((a) => a.tenantId === n.t))).not.toMatch(/1111-?1111|escritorio/i);
    });

    it('o contato trocado fora da agenda aparece com o de antes; voltar ao confirmado não pede PIN, ficar com o novo pede', async () => {
      await confirmar();
      await q(`update contador set whatsapp = '11922222222', updated_at = clock_timestamp() where id = $1`, [n.contador]);
      const trocado = (await ajustes()).contador;
      expect(trocado).toMatchObject({ contato: 'mudou', numero: '(11) 92222-2222', antes: { numero: '(11) 90000-0000', email: null } });
      await expect(contador.mandei(n.paulo, '2027-01')).rejects.toMatchObject(codigo('CONTATO_MUDOU'));
      expect(await contador.mes(n.paulo, '2027-01')).toMatchObject({ contato: 'mudou', link: null });
      await expect(contador.mudarContador(n.paulo, { ...ESCRITORIO, whatsapp: '11922222222', versao: trocado.versao })).rejects.toMatchObject(codigo('FALTA_O_PIN'));
      const volta: any = await contador.mudarContador(n.paulo, { ...ESCRITORIO, versao: trocado.versao });
      expect(volta.ajustes.contador).toMatchObject({ contato: 'confirmado', numero: '(11) 90000-0000', antes: null });
      expect((await noCadastro())[0].whatsapp).toBe('11900000000');
    });

    it('sem contador no cadastro, ele nasce daqui; com outro mais novo, o confirmado deixa de valer', async () => {
      await q(`delete from contador where tenant_id = $1`, [n.t]);
      expect((await ajustes()).contador).toMatchObject({ nome: null, numero: null, contato: 'falta', versao: expect.stringMatching(/^0\.\d+$/) });
      expect(await confirmar({ email: '' })).toMatchObject({ ajustes: { contador: { contato: 'confirmado', nome: 'Contábil de Teste' } } });
      expect(await noCadastro()).toMatchObject([{ nome: 'Contábil de Teste', whatsapp: '11900000000', email: null }]);
      await q(`insert into contador (tenant_id, nome, whatsapp) values ($1, 'Outro escritório', '11933333333')`, [n.t]);
      expect((await ajustes()).contador).toMatchObject({ nome: 'Outro escritório', contato: 'mudou', antes: { numero: '(11) 90000-0000' } });
    });

    it('dois presidentes confirmam contatos diferentes juntos: um grava, o outro relê', async () => {
      const { versao } = (await ajustes()).contador;
      const com = (whatsapp: string, quem = n.paulo) => () => contador.mudarContador(quem, { nome: 'Contábil de Teste', whatsapp, versao, pin: PIN });
      const r = await m.juntos(...m.vez(n.t), [com('11911111111'), com('11922222222', n.pedro)]);
      expect(r.map((x: any) => x.reason?.response?.code ?? 'gravou').sort()).toEqual(['AJUSTES_MUDARAM', 'gravou']);
      expect([(await noCadastro()).length, await m.eventos(n.t)]).toEqual([1, ['contador_mudou']]);
    });

    it('os ajustes: só o que veio muda, os avisos se juntam aos de antes, e o valor de fora da lista não entra', async () => {
      const um = await ajustes();
      expect(um).toMatchObject({
        hoje: HOJE, diaDaGuia: 15, conferirComContador: true, misterPergunta: true, regime: [{ frase: 'Empresa no Simples Nacional', cobre: true, confirmadoEm: null }],
        meses: [{ mes: '2026-12', texto: 'ainda não foi mandado' }, { mes: '2027-01', texto: 'ainda não foi mandado' }], taxa: { onde: { rota: '/vencimentos' }, lojas: [{ datas: ['2027-07-10'], papel: null, falta: null }] },
      });
      const valores = (a: any) => Object.fromEntries(a.avisos.map((x: any) => [x.chave, x.valor]));
      expect(valores(um)).toEqual({ das: '10-15-18', fgtsInss: 5, salario: 5, semGuia: 2, janelas: 'antes', decimo: true, caixa: true });

      const dois: any = await contador.mudarAjustes(n.paulo, { versao: um.versao, avisos: { das: '18' } });
      const tres: any = await contador.mudarAjustes(n.paulo, { versao: dois.ajustes.versao, diaDaGuia: 10, avisos: { caixa: false } });
      expect(tres.ajustes).toMatchObject({ diaDaGuia: 10, conferirComContador: true, misterPergunta: true });
      expect(valores(tres.ajustes)).toMatchObject({ das: '18', caixa: false, salario: 5 });
      // O dia em que a guia era esperada mudou na mesma hora.
      expect(((await leitura.abrir(n.paulo, null, 'das.2026-12.empresa')) as any).guia.texto).toBe('Esperada até 10/01/2027.');

      expect(await contador.mudarAjustes(n.pedro, { versao: um.versao, diaDaGuia: 10, avisos: { das: '18' } })).toMatchObject({ repetido: true });
      await expect(contador.mudarAjustes(n.pedro, { versao: um.versao, diaDaGuia: 18 })).rejects.toMatchObject(codigo('AJUSTES_MUDARAM'));
      const { versao } = tres.ajustes;
      for (const corpo of [{ versao }, { versao, avisos: {} }, { versao, diaDaGuia: 12 }, { versao, avisos: { das: 'nunca' } }, { versao, avisos: { ferias: true } }, { versao, conferirComContador: 'false' }])
        await expect(contador.mudarAjustes(n.paulo, corpo)).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
      expect((await ajustes()).versao).toBe(versao);
      expect(await m.eventos(n.t)).toEqual(['ajustes_mudaram', 'ajustes_mudaram']);
    });

    it('a resposta põe e tira a obrigação na hora; a que já tem movimento fica, e mudar a resposta tira a confirmação do contador', async () => {
      const parcelas = async (): Promise<string[]> => (await lista(n.paulo)).itens.map((i: any) => i.id).filter((id: string) => id.startsWith('parcelamento')).sort();
      const dizer = async (resposta: string, contadorConfirmou = false): Promise<any> => contador.responder(n.paulo, { lugar: 'empresa', pergunta: 'parcelamento', resposta, contadorConfirmou });
      const dita = (r: any) => r.perguntas.find((p: any) => p.pergunta === 'parcelamento');
      expect(await parcelas()).toEqual([]);
      expect(dita(await dizer('sim', true))).toMatchObject({ resposta: 'sim', contadorConfirmou: true, opcoes: [{ valor: 'sim', nome: 'Sim' }, { valor: 'nao', nome: 'Não' }] });
      expect(await dizer('sim', true)).toMatchObject({ repetido: true });
      const [dezembro, ...resto] = await parcelas();
      expect([dezembro, resto.length > 0]).toEqual(['parcelamento.2026-12.empresa', true]);
      const paga: any = await obrigacoes.darBaixa(n.paulo, null, dezembro, { versao: '0', pagoEm: '2026-12-22', valorCentavos: 45_000, pin: PIN });
      expect(dita(await dizer('nao'))).toMatchObject({ resposta: 'nao', contadorConfirmou: false });
      expect(await parcelas()).toEqual([dezembro]);
      // Desfeita a baixa, não sobra nada que a segure na agenda.
      expect(await obrigacoes.desfazerBaixa(n.paulo, null, dezembro, { versao: paga.obrigacao.versao })).toEqual({ ok: true, obrigacao: null });
      expect(await parcelas()).toEqual([]);
      expect((await ajustes()).oQueAconteceu.map((x: any) => x.texto.replace(/^[\d/]+: /, ''))).toEqual([
        'a resposta sobre o parcelamento ficou "sim", confirmada pelo contador (você).', 'a resposta sobre o parcelamento ficou "não" (você).',
      ]);
    });

    it('o regime se confirma com o contador, e a confirmação vale só para o regime de agora; a pergunta que não cabe é recusada', async () => {
      const regime = (await ajustes()).perguntas.find((p: any) => p.pergunta === 'regime');
      expect(regime).toMatchObject({ lugar: 'empresa', opcoes: [{ valor: 'simples', nome: 'Está certo' }], contadorConfirmou: false });
      await contador.responder(n.paulo, { lugar: 'empresa', pergunta: 'regime', resposta: 'simples', contadorConfirmou: true });
      expect((await ajustes()).regime).toMatchObject([{ confirmadoEm: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
      await q(`update fiscal_config set crt = 2 where tenant_id = $1`, [n.t]);
      expect((await ajustes()).regime).toMatchObject([{ confirmadoEm: null }]);
      const recusas: [object, string][] = [
        [{ lugar: 'empresa', pergunta: 'regime', resposta: 'normal' }, 'CORPO_INVALIDO'],
        [{ lugar: 'empresa', pergunta: 'destda', resposta: 'talvez' }, 'CORPO_INVALIDO'],
        [{ lugar: 'empresa', pergunta: 'parte_variavel', resposta: 'sim' }, 'PERGUNTA_NAO_ENCONTRADA'],
        [{ lugar: e.centro, pergunta: 'parte_variavel', resposta: 'sim' }, 'PERGUNTA_NAO_ENCONTRADA'],
      ];
      for (const [corpo, code] of recusas) await expect(contador.responder(n.paulo, { ...corpo, contadorConfirmou: false })).rejects.toMatchObject(codigo(code));
    });

    it('o mês vai ao contador com o texto pronto e sem nenhum valor; o segundo toque não vira outro evento, e a versão não muda', async () => {
      await obrigacoes.informarFolha(n.paulo, null, `salario.2026-12.${n.centro}`, { versao: '0', liquidaCentavos: 320_000 });
      const r: any = await contador.mes(n.paulo, '2027-01');
      expect(r).toMatchObject({ nome: 'janeiro de 2027', versao: '0', mandada: null, conferida: null, texto: 'ainda não foi mandado', para: 'Contábil de Teste', numero: '(11) 90000-0000', contato: 'nao_confirmado' });
      expect(r.itens.map((i: any) => [i.id.split('.')[0], i.vence])).toEqual([
        ['salario', '2027-01-07'], ['esocial', '2027-01-15'], ['das', '2027-01-20'], ['fgts', '2027-01-20'], ['inss_ir', '2027-01-20'], ['dctfweb', '2027-01-29'],
      ]);
      expect(r.faltam).toBe(r.itens.length);
      expect(r.mensagem.split('\n')).toEqual([
        expect.stringMatching(/^Olá, Contábil de Teste! Aqui é da teste contas .*\. Esta é a nossa agenda de janeiro de 2027\. Confere data por data\?$/),
        ...r.itens.map((i: any, k: number) => `${k + 1}. ${i.nome} (${i.escopo}): ${i.quando}`),
        'E me confirma, por favor:', ...['Empresa no Simples Nacional: está certo?', 'A empresa entrega a DeSTDA?', 'A empresa tem parcelamento do Simples?'].map((p) => `- ${p}`), expect.stringMatching(/^- .*consignado/),
      ]);
      expect(r.mensagem).not.toMatch(/R\$|3\.200/);
      expect(r.link).toBe(`https://wa.me/5511900000000?text=${encodeURIComponent(r.mensagem)}`);

      const mandado: any = await contador.mandei(n.paulo, '2027-01');
      expect(mandado).toMatchObject({ ok: true, versao: '0', mandada: { nome: 'Paulo' }, texto: expect.stringMatching(/^espera a resposta desde /) });
      expect(await contador.mandei(n.paulo, '2027-01')).toMatchObject({ repetido: true });
      expect(await m.eventos(n.t)).toEqual(['folha', 'mes_mandado']);
    });

    it('ele responde em partes: cada resposta já muda a agenda, e o mês só fica conferido quando não falta nenhuma', async () => {
      const um: any = await contador.mes(n.paulo, '2027-01');
      const id = (tipo: string): string => um.itens.find((i: any) => i.id.startsWith(`${tipo}.`)).id;
      const partes: any = await contador.conferir(n.paulo, '2027-01', {
        versao: um.versao, itens: [{ id: id('salario'), disse: 'outra_data', data: '2027-01-06' }, { id: id('esocial'), disse: 'nao_tem' }, { id: id('das'), disse: 'outra_data', data: '2027-01-20' }],
      });
      expect(partes).toMatchObject({ ok: true, concluida: false, faltam: um.itens.length - 3, conferida: null, texto: `faltam ${um.itens.length - 3} respostas` });
      // A mesma data da regra é "confere", por qualquer botão que venha.
      expect(partes.itens.filter((i: any) => i.disse).map((i: any) => [i.id.split('.')[0], i.disse, i.data]).sort()).toEqual([['das', 'confere', null], ['esocial', 'nao_tem', null], ['salario', 'outra_data', '2027-01-06']]);
      expect(partes.mensagem).toContain('quarta, 06/01');
      expect(partes.mensagem).not.toContain('eSocial');
      const agenda = await lista(n.paulo);
      expect(agenda.itens.find((i: any) => i.id === id('salario')).vence).toBe('2027-01-06');
      expect(agenda.itens.some((i: any) => i.id === id('esocial'))).toBe(false);
      expect(await leitura.abrir(n.paulo, null, id('salario'))).toMatchObject({ data: { contadorDisse: expect.stringContaining('quarta, 06/01') }, deOnde: { contador: { texto: expect.stringContaining('corrigiu para 06/01/2027') } } });

      const resto = partes.itens.filter((i: any) => !i.disse).map((i: any) => ({ id: i.id, disse: 'confere' }));
      await expect(contador.conferir(n.pedro, '2027-01', { versao: um.versao, itens: resto })).rejects.toMatchObject(codigo('MES_MUDOU'));
      const todo: any = await contador.conferir(n.pedro, '2027-01', { versao: partes.versao, itens: resto });
      expect(todo).toMatchObject({ concluida: true, faltam: 0, conferida: { nome: 'Pedro' }, texto: expect.stringMatching(/^conferido em /) });
      expect(await contador.conferir(n.paulo, '2027-01', { versao: '0', itens: resto })).toMatchObject({ repetido: true, concluida: true });
      // Ele muda de ideia: a obrigação volta, e o mês segue conferido, sem outro evento de conferência.
      const volta: any = await contador.conferir(n.paulo, '2027-01', { versao: todo.versao, itens: [{ id: id('esocial'), disse: 'confere' }] });
      expect([volta.concluida, volta.conferida.nome, (await lista(n.paulo)).itens.some((i: any) => i.id === id('esocial'))]).toEqual([true, 'Pedro', true]);
      expect((await m.eventos(n.t)).filter((a) => a === 'mes_conferido')).toHaveLength(1);
    });

    it('o mês de agora conferido ganha a marca no alto da agenda', async () => {
      const r: any = await contador.mes(n.paulo, '2026-12');
      await contador.conferir(n.paulo, '2026-12', { versao: r.versao, itens: r.itens.map((i: any) => ({ id: i.id, disse: 'confere' })) });
      expect((await lista(n.paulo)).cabecalho[2]).toMatch(/^dezembro conferido com o contador em \d{2}\/\d{2}\/\d{4}$/);
    });

    it('o mês que vai ao contador é o de agora; conferido, o seguinte; o gerente e quem não confere com ele não recebem nenhum', async () => {
      const oMes = async (quem: any, loja: string | null = null): Promise<any> => (await lista(quem, loja)).mesParaOContador;
      expect([await oMes(n.paulo), await oMes(n.gerson, n.centro)]).toEqual([{ mes: '2026-12', nome: 'dezembro' }, null]);
      const r: any = await contador.mes(n.paulo, '2026-12');
      await contador.conferir(n.paulo, '2026-12', { versao: r.versao, itens: r.itens.map((i: any) => ({ id: i.id, disse: 'confere' })) });
      const depois = await oMes(n.paulo);
      expect(depois).toEqual({ mes: '2027-01', nome: 'janeiro' });
      // É um mês que a porta aceita.
      expect(await contador.mes(n.paulo, depois.mes)).toMatchObject({ mes: '2027-01', mandada: null, conferida: null });
      await contador.mudarAjustes(n.paulo, { versao: (await ajustes()).versao, conferirComContador: false });
      expect(await oMes(n.paulo)).toBeNull();
    });

    it('o que não pode ser é recusado inteiro, antes de gravar: outro mês, data longe, a que já foi paga, linha repetida', async () => {
      const dezembro: any = await contador.mes(n.paulo, '2026-12');
      const das = 'das.2026-11.empresa';
      await obrigacoes.darBaixa(n.paulo, null, das, { versao: '0', pagoEm: '2026-12-21', pin: PIN });
      const certo = { id: 'fgts.2026-11.empresa', disse: 'confere' };
      const recusas: [string, unknown[], string, string?][] = [
        ['2026-12', [certo, { id: das, disse: 'nao_tem' }], 'TEM_MOVIMENTO'],
        ['2026-12', [certo, { id: das, disse: 'outra_data', data: '2027-03-01' }], 'DATA_LONGE'],
        ['2026-12', [certo, { id: das, disse: 'outra_data' }], 'CORPO_INVALIDO'],
        ['2026-12', [certo, { id: das, disse: 'confere', data: '2026-12-21' }], 'CORPO_INVALIDO'],
        ['2026-12', [certo, certo], 'CORPO_INVALIDO'],
        ['2026-12', [], 'CORPO_INVALIDO'],
        ['2026-12', [certo, { id: 'das.2026-12.empresa', disse: 'confere' }], 'MES_MUDOU'],
        ['2026-12', [certo], 'MES_MUDOU', '123'],
        ['2026-11', [certo], 'MES_FORA'],
        ['2027-02', [certo], 'MES_FORA'],
        ['2026-13', [certo], 'MES_FORA'],
      ];
      for (const [mes, itens, code, versao] of recusas) await expect(contador.conferir(n.paulo, mes, { versao: versao ?? dezembro.versao, itens })).rejects.toMatchObject(codigo(code));
      expect([await m.eventos(n.t), await q(`select 1 from obrigacao_mes where tenant_id = $1`, [n.t])]).toEqual([['baixa'], []]);
    });

    it('dois presidentes anotam o mesmo mês juntos: a mesma resposta é uma só, e a diferente relê', async () => {
      const r: any = await contador.mes(n.paulo, '2027-01');
      const das = r.itens.find((i: any) => i.id.startsWith('das.')).id;
      const anotar = (quem: any, item: object) => () => contador.conferir(quem, '2027-01', { versao: r.versao, itens: [{ id: das, ...item }] });
      const iguais = await m.juntos(...m.vez(n.t), [anotar(n.paulo, { disse: 'confere' }), anotar(n.pedro, { disse: 'confere' })]);
      expect(iguais.map((x: any) => x.value?.repetido ?? false).sort()).toEqual([false, true]);
      await expect(anotar(n.pedro, { disse: 'nao_tem' })()).rejects.toMatchObject(codigo('MES_MUDOU'));
      expect(await m.eventos(n.t)).toEqual(['contador_confere']);
    });

    it('nada disto é do gerente, nem de quem é de outra empresa', async () => {
      const portas: ((u: any) => Promise<unknown>)[] = [
        (u) => contador.ajustes(u), (u) => contador.mudarAjustes(u, { versao: '0', diaDaGuia: 10 }), (u) => contador.mudarContador(u, { ...ESCRITORIO, versao: '0.0', pin: PIN_DO_GERENTE }),
        (u) => contador.responder(u, { lugar: 'empresa', pergunta: 'destda', resposta: 'sim', contadorConfirmou: false }), (u) => contador.mes(u, '2027-01'), (u) => contador.mandei(u, '2027-01'),
        (u) => contador.conferir(u, '2027-01', { versao: '0', itens: [{ id: 'das.2026-12.empresa', disse: 'confere' }] }),
      ];
      for (const porta of portas) await expect(porta(n.gerson)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await contador.responder(n.paulo, { lugar: n.centro, pergunta: 'parte_variavel', resposta: 'sim', contadorConfirmou: false });
      await expect(contador.responder(e.paulo, { lugar: n.centro, pergunta: 'parte_variavel', resposta: 'nao', contadorConfirmou: false })).rejects.toMatchObject(codigo('PERGUNTA_NAO_ENCONTRADA'));
      expect(await q(`select lugar, resposta from obrigacao_pergunta where tenant_id = any($1::uuid[])`, [[n.t, e.t]])).toEqual([{ lugar: n.centro, resposta: 'sim' }]);
    });
  });

  describe('quanto guardar para o 13º e o caixa dia a dia', () => {
    let n: EmpresaDaAgendaDeTeste;
    let salario: string;
    beforeEach(async () => {
      n = await m.empresaDaAgenda({ umaLojaSo: true });
      salario = `salario.2026-12.${n.centro}`;
    });
    type DoBanco = { dia: string; centavos: number; situacao?: string; tipo?: string };
    /** O extrato de uma loja, de outubro até 22/12, com o saldo do arquivo. */
    const extrato = (t: string, loja: string, saldo: number, dele: DoBanco[]) =>
      q(
        `with c as (insert into banco_conta (tenant_id, unidade_id, final) values ($1::uuid, $2::uuid, '0000') returning id),
              i as (insert into banco_importacao (tenant_id, unidade_id, conta_id, arquivo_hash, periodo_de, periodo_ate, saldo_centavos, saldo_em)
                    select $1::uuid, $2::uuid, c.id, 'x', '2026-10-01', '2026-12-22', $3::bigint, '2026-12-22' from c returning id, conta_id)
         insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, valor_centavos, descricao, descricao_hash, situacao, tipo)
         select $1::uuid, $2::uuid, i.conta_id, i.id, gen_random_uuid()::text, x.dia, x.centavos, 'linha de teste', 'x', coalesce(x.situacao, 'so_no_banco'), x.tipo
           from i, jsonb_to_recordset($4::jsonb) as x(dia date, centavos bigint, situacao text, tipo text)`,
        [t, loja, saldo, JSON.stringify(dele)],
      );
    /** R$ 8.000,00 em cada terça, nas 8 semanas até 22/12. */
    const TERCAS: DoBanco[] = Array.from({ length: 8 }, (_, i) => ({ dia: somarDias('2026-12-22', -7 * i), centavos: 800_000 }));
    const titulo = async (nome: string, dia: string | null, centavos: number, o: { repete?: string; tipo?: string; status?: string; de?: EmpresaDaAgendaDeTeste } = {}): Promise<string> =>
      (await q(
        `insert into titulo_financeiro (tenant_id, unidade_id, tipo, descricao, valor, vencimento, recorrencia, status) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id::text as id`,
        [(o.de ?? n).t, (o.de ?? n).centro, o.tipo ?? 'pagar', nome, centavos / 100, dia, o.repete ?? 'nenhuma', o.status ?? 'aberto'],
      ))[0].id;
    const pago = async (nome: string, dia: string, centavos: number, forma: string): Promise<void> => {
      const id = await titulo(nome, dia, centavos, { status: 'pago' });
      await q(`insert into lancamento_caixa (tenant_id, unidade_id, titulo_id, tipo, valor, data, forma) values ($1, $2, $3, 'saida', $4, $5, $6)`, [n.t, n.centro, id, centavos / 100, dia, forma]);
    };
    const baixa = (id: string, pagoEm: string, valorCentavos: number) => obrigacoes.darBaixa(n.paulo, null, id, { versao: '0', pagoEm, valorCentavos, pin: PIN });
    /** O que era de novembro já foi pago: antes do dia do extrato, menos o DAS, que saiu hoje. */
    const novembroPago = async (): Promise<void> => {
      await baixa(`salario.2026-11.${n.centro}`, '2026-12-04', 1_900_000);
      await baixa(`decimo_2.2026.${n.centro}`, '2026-12-18', 1_000_000);
      for (const id of ['fgts.2026-11.empresa', 'inss_ir.2026-11.empresa', 'inss_13.2026.empresa']) await baixa(id, '2026-12-18', 100_000);
      await baixa('das.2026-11.empresa', HOJE, 150_000);
    };
    const linhas = (r: any): unknown[] => r.conta.dias.map((d: any) => [d.quando, d.entraCentavos, d.saldoCentavos, d.saem.map((s: any) => `${s.nome} ${s.centavos}`)]);

    it('sem o extrato e sem a folha não há conta: a resposta diz o que falta, e onde se resolve', async () => {
      const r: any = await caixa.caixa(n.paulo);
      expect(r).toMatchObject({ hoje: HOJE, ate: '2027-01-20', conta: null });
      expect(r.faltam.map((f: any) => [f.oQue, f.onde?.rota ?? null, f.obrigacaoId ?? null])).toEqual([
        ['extrato', '/financeiro/banco', null], ['folha', null, `salario.2026-11.${n.centro}`], ['folha', null, `decimo_2.2026.${n.centro}`], ['folha', null, salario],
      ]);
      expect(r.faltam[3].texto).toBe('Falta o valor: Salários de dezembro, para quinta, 07/01. Informe o total da folha que o contador mandou.');
    });

    it('o dia em que o caixa não cobre a folha, com cada coisa uma vez só', async () => {
      // Transferência entre contas, dinheiro que não é da loja e o repasse que ainda não caiu não são o que costuma entrar.
      await extrato(n.t, n.centro, 1_000_000, [
        ...TERCAS, { dia: '2026-12-15', centavos: 5_000_000, tipo: 'transferencia_contas' }, { dia: '2026-12-08', centavos: 3_000_000, situacao: 'nao_e_da_loja' }, { dia: '2026-12-01', centavos: 900_000, situacao: 'esperado' },
      ]);
      await novembroPago();
      await obrigacoes.informarFolha(n.paulo, null, salario, { versao: '0', liquidaCentavos: 3_000_000, brutaCentavos: 3_750_000 });
      await titulo('Internet', '2026-12-15', 10_000);
      await titulo('Gás', '2026-12-28', 20_000, { repete: 'semanal' });
      await titulo('Folha de pagamento', '2027-01-07', 2_950_000);
      await titulo('Aluguel', '2027-01-10', 300_000);
      await titulo('Reforma', null, 700_000);
      await titulo('Venda a prazo', '2027-01-05', 9_000_000, { tipo: 'receber' });
      await titulo('Depois do fim', '2027-01-21', 9_000_000);
      await pago('Compra no Pix', HOJE, 50_000, 'pix');
      // O dinheiro vivo não sai do banco; o que saiu até o dia do extrato já está no saldo; e o desfeito voltou a ser conta.
      await pago('Feira', HOJE, 30_000, 'dinheiro');
      await pago('Compra de ontem', '2026-12-22', 40_000, 'pix');
      const desfeita = await titulo('Contabilidade', '2026-12-30', 5_000);
      await q(
        `with b as (insert into lancamento_caixa (tenant_id, unidade_id, titulo_id, tipo, valor, data, forma) values ($1::uuid, $2::uuid, $3::uuid, 'saida', 50, $4::date, 'pix') returning id)
         insert into lancamento_caixa (tenant_id, unidade_id, titulo_id, tipo, valor, data, forma, estorno_de) select $1::uuid, $2::uuid, $3::uuid, 'entrada', 50, $4::date, 'pix', b.id from b`,
        [n.t, n.centro, desfeita, HOJE],
      );
      // Nada da outra empresa entra.
      await extrato(e.t, e.centro, 9_999_999, TERCAS);
      await titulo('Conta de outra empresa', '2026-12-28', 9_000_000, { de: e });

      const r: any = await caixa.caixa(n.paulo);
      expect(r.faltam).toEqual([]);
      expect(linhas(r)).toEqual([
        ['Hoje, 23/12', 0, 790_000, ['Internet 10000', 'DAS de novembro 150000', 'Compra no Pix 50000']],
        ['segunda, 28/12', 0, 770_000, ['Gás 20000']],
        ['quarta, 30/12', 800_000, 1_565_000, ['Contabilidade 5000']],
        ['segunda, 04/01', 0, 1_545_000, ['Gás 20000']],
        ['quinta, 07/01', 800_000, -655_000, ['Salários de dezembro 3000000']],
        ['domingo, 10/01', 0, -955_000, ['Aluguel 300000']],
        ['segunda, 11/01', 0, -975_000, ['Gás 20000']],
        ['segunda, 18/01', 800_000, -195_000, ['Gás 20000']],
        ['quarta, 20/01', 800_000, -95_000, ['FGTS de dezembro e do 13º 450000', 'INSS e IR descontados de dezembro 100000', 'DAS de dezembro 150000']],
      ]);
      expect(r.conta).toMatchObject({
        faixa: { tom: 'critico', titulo: 'Janeiro: na quinta, 07/01, faltam R$ 6.550,00 para os salários', texto: 'O saldo não volta a ficar positivo até 20/01. O que pagar primeiro é com você.' },
        saldo: { centavos: 1_000_000, texto: 'Saldo do extrato importado até 22/12', contas: [{ lojaId: n.centro, centavos: 1_000_000, em: '2026-12-22' }] },
        menor: { dia: '2027-01-11', centavos: -975_000 }, falta: { dia: '2027-01-07', centavos: 655_000, folha: true },
        naoCobre: [salario, 'fgts.2026-12.empresa', 'inss_ir.2026-12.empresa', 'das.2026-12.empresa'], semValor: [],
      });
      expect(r.conta.dias[0].saem.map((s: any) => s.detalhe)).toEqual(['Venceu em 15/12', 'Pago em 23/12, depois do dia do extrato', 'Pago em 23/12, depois do dia do extrato']);
      expect(r.conta.dias.flatMap((d: any) => d.saem).filter((s: any) => s.estimado).map((s: any) => s.nome)).toEqual(['Gás', 'Gás', 'Gás', 'FGTS de dezembro e do 13º', 'INSS e IR descontados de dezembro', 'DAS de dezembro']);
      expect(r.conta.avisos).toEqual([
        'A conta "Folha de pagamento" parece ser Salários de dezembro: contei uma vez só, pelo valor desta agenda.',
        'Já venceu, e a conta tira hoje: Internet. Se já foi pago, dê baixa, e sai daqui.',
        'Sem vencimento em Contas a pagar, e fora da conta: "Reforma".',
      ]);
      expect(r.dica).toContain('a média das últimas 8 semanas');

      // A guia lançada sai pela conta a pagar dela, uma vez só, e deixa de ser estimativa.
      const { guia }: any = await guias.registrar(n.paulo, null, {
        obrigacaoId: 'das.2026-12.empresa', mes: '2026-12', documento: CNPJ, quemRecebe: 'Receita Federal', vencimento: '2027-01-20',
        linhaDigitavel: contaDeConsumo({ segmento: 5, empresa: '0328', centavos: 140_000 }).linhaDigitavel,
      });
      await guias.lancar(n.paulo, null, guia.id, { versao: guia.versao, pin: PIN, ...(guia.confere === 'confere' ? {} : { contadorConfirmou: true }) });
      const depois: any = await caixa.caixa(n.paulo);
      const doDas = depois.conta.dias[8].saem.filter((s: any) => /DAS/.test(s.nome));
      expect(doDas).toEqual([{ nome: 'DAS de dezembro', centavos: 140_000, estimado: false, ids: ['das.2026-12.empresa'], folha: false, detalhe: null }]);
      expect(depois.conta.dias[8].saldoCentavos).toBe(-85_000);
      expect(depois.conta.avisos).toEqual(r.conta.avisos);
    });

    it('o 13º: sem a folha bruta, diz em que obrigação informar; com ela, quanto separar por mês até a 1ª parcela', async () => {
      const antes: any = await caixa.decimoTerceiro(n.paulo, null);
      expect(antes).toMatchObject({ hoje: HOJE, ano: 2027, conta: null, folhas: [], faltam: [{ oQue: 'folha', texto: 'Falta a folha bruta da Centro. Informe o total que o contador mandou em "Salários de novembro".', obrigacaoId: `salario.2026-11.${n.centro}` }] });
      await obrigacoes.informarFolha(n.paulo, null, salario, { versao: '0', brutaCentavos: 3_750_000 });
      const r: any = await caixa.decimoTerceiro(n.paulo, null);
      expect(r).toMatchObject({ faltam: [], folhas: [{ loja: 'Centro', centavos: 3_750_000, de: 'da folha bruta de dezembro' }] });
      expect(r.conta).toEqual({
        frase: 'Separando R$ 3.681,82 por mês, de janeiro a novembro, o dinheiro está lá em 30/11/2027, quando vence a 1ª parcela.',
        ano: 2027, folhaCentavos: 3_750_000, fgtsCentavos: 300_000, totalCentavos: 4_050_000, porMesCentavos: 368_182, de: '2027-01', ate: '2027-11', refeita: false,
        linhas: [
          { titulo: 'As duas parcelas', centavos: 3_750_000, detalhe: 'Da folha bruta de dezembro. Sem o reajuste da convenção.' },
          { titulo: 'O FGTS do 13º', centavos: 300_000, detalhe: '8% da folha.' },
          { titulo: 'Total', centavos: 4_050_000, detalhe: null },
          { titulo: 'Por mês', centavos: 368_182, detalhe: 'Em setembro, a conta é refeita com a folha de agosto.' },
        ],
      });
    });

    it('com duas lojas, a conta é da empresa inteira ou da loja do seletor; sem ninguém na folha, diz onde pôr', async () => {
      const duas = await m.empresaDaAgenda();
      await obrigacoes.informarFolha(duas.paulo, null, `salario.2026-12.${duas.centro}`, { versao: '0', brutaCentavos: 1_000_000 });
      const todas: any = await caixa.decimoTerceiro(duas.paulo, null);
      expect([todas.conta, todas.faltam.map((f: any) => f.obrigacaoId)]).toEqual([null, [`salario.2026-11.${duas.praia}`]]);
      expect(await caixa.decimoTerceiro(duas.paulo, duas.centro)).toMatchObject({ faltam: [], conta: { totalCentavos: 1_080_000 } });
      await q(`update colaborador set vinculo = 'pj' where tenant_id = $1`, [n.t]);
      expect(await caixa.decimoTerceiro(n.paulo, null)).toMatchObject({ conta: null, faltam: [{ oQue: 'equipe', onde: { rota: '/cadastros' } }] });
    });

    it('nada disto é do gerente, nem do que vê valores', async () => {
      for (const quem of [e.gerson, e.greta]) {
        await expect(caixa.caixa(quem)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
        await expect(caixa.decimoTerceiro(quem, quem === e.greta ? e.praia : e.centro)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      }
    });
  });

  describe('a janela de escolha, com a conta por dentro × por fora do Fiscal', () => {
    const [IBS_CBS, SIMPLES] = ['janela_ibs_cbs.2027.empresa', 'janela_simples.2028.empresa'];
    const antes = process.env.FISCAL_CONFERENCIA;
    beforeEach(() => {
      process.env.FISCAL_CONFERENCIA = '1';
    });
    afterEach(() => {
      base.relogio = new Date(`${HOJE}T13:00:00Z`);
      if (antes === undefined) delete process.env.FISCAL_CONFERENCIA;
      else process.env.FISCAL_CONFERENCIA = antes;
    });
    const ler = async (quem: any, id: string, loja: string | null = null): Promise<any> => (await conta.ler(quem, loja, id)).conta;
    /** Vendeu nas duas lojas, e a alíquota do mês está no cadastro. */
    const comVenda = async (): Promise<EmpresaDaAgendaDeTeste> => {
      const c = await m.empresaDaAgenda();
      await m.aliquota(c.t);
      await m.venda(c, c.centro, '2026-12-01', 40_000);
      await m.venda(c, c.praia, '2026-12-08', 20_000);
      return c;
    };

    it('os números são os do Fiscal, com o que a conta não sabe e onde está a conta inteira; a agenda não faz outra', async () => {
      const c = await comVenda();
      const doFiscal: any = await fiscal.ler(c.paulo, null, base.agora());
      expect(doFiscal.situacao).toBe('pronta');
      const r = await ler(c.paulo, IBS_CBS);
      expect(r).toEqual({
        situacao: 'pronta', quem: doFiscal.quem, periodo: doFiscal.periodo, dentroCentavos: doFiscal.dentro.totalCentavos,
        fora: [
          { credito: 'nenhuma', nome: 'Se nenhuma compra der crédito', centavos: doFiscal.fora.nenhuma.totalCentavos },
          { credito: 'metade', nome: 'Se metade das compras der crédito', centavos: doFiscal.fora.metade.totalCentavos },
          { credito: 'todas', nome: 'Se todas as compras derem crédito (o máximo)', centavos: doFiscal.fora.todas.totalCentavos },
        ],
        titulo: doFiscal.fora.todas.titulo, texto: doFiscal.fora.todas.texto, naoSabe: doFiscal.naoSabe, fontes: doFiscal.fontes,
        onde: { texto: 'Financeiro › Notas fiscais › Por dentro × por fora', rota: '/notas?aba=conta' },
      });
      expect([r.quem, r.dentroCentavos > 0, r.naoSabe.length > 0, r.fontes.length > 0]).toEqual(['As duas lojas', true, true, true]);
      // A do Simples decide o mesmo, e com a loja no seletor a conta continua sendo a da empresa.
      expect([await ler(c.paulo, SIMPLES), await ler(c.paulo, IBS_CBS, c.centro)]).toEqual([r, r]);
      // A mensagem pronta e o contato são da tela do Fiscal, que manda a planilha junto: aqui não vão.
      expect(JSON.stringify(r)).not.toMatch(/wa\.me|mensagem/);
    });

    it('sem a receita dos 12 meses ou sem venda, diz o que falta e onde pôr, e nenhum número', async () => {
      const c = await m.empresaDaAgenda();
      expect(await ler(c.paulo, IBS_CBS)).toEqual({
        situacao: 'falta_receita', titulo: 'Falta a receita dos 12 meses', texto: expect.stringContaining('PGDAS-D'), onde: { texto: 'Financeiro › Configuração', rota: '/fiscal-config' },
      });
      await m.aliquota(c.t);
      expect(await ler(c.paulo, IBS_CBS)).toMatchObject({ situacao: 'sem_venda', onde: null });
    });

    it('com duas empresas na conta, cada janela mostra a conta da empresa dela', async () => {
      const c = await comVenda();
      await q(`update fiscal_config set cnpj = '11222333000181' where tenant_id = $1 and unidade_id = $2`, [c.t, c.praia]);
      const daPraia = 'janela_ibs_cbs.2027.11222333';
      const [uma, outra] = [await ler(c.paulo, IBS_CBS), await ler(c.paulo, daPraia)];
      expect([uma.quem, outra.quem]).toEqual(['Centro', 'Praia']);
      expect(uma.dentroCentavos).toBeGreaterThan(outra.dentroCentavos);
    });

    it('com a conferência fiscal desligada, na janela que fechou e no que não é janela, não há conta: ficam as perguntas', async () => {
      const c = await comVenda();
      expect(await ler(c.paulo, 'das.2026-12.empresa')).toBeNull();
      delete process.env.FISCAL_CONFERENCIA;
      expect(await ler(c.paulo, IBS_CBS)).toBeNull();
      const { pergunta }: any = await leitura.abrir(c.paulo, null, IBS_CBS);
      expect(pergunta.texto).toMatch(/\?/);
      process.env.FISCAL_CONFERENCIA = '1';
      base.relogio = new Date('2027-04-03T13:00:00Z');
      expect([(await leitura.abrir(c.paulo, null, IBS_CBS)).situacao, await ler(c.paulo, IBS_CBS)]).toEqual(['fechada', null]);
    });

    it('a conta é só do presidente, e a de outra empresa responde como a que não existe', async () => {
      const c = await comVenda();
      for (const quem of [c.gerson, c.greta]) await expect(conta.ler(quem, quem === c.greta ? c.praia : c.centro, IBS_CBS)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(conta.ler(c.paulo, null, 'janela_ibs_cbs.2027.99888777')).rejects.toMatchObject(codigo('OBRIGACAO_NAO_ENCONTRADA'));
    });
  });

  describe('a migration', () => {
    it('roda outra vez sem mudar o que já está gravado', async () => {
      const n = await m.empresaDaAgenda({ umaLojaSo: true });
      const id = `salario.2026-11.${n.centro}`;
      await obrigacoes.darBaixa(n.paulo, null, id, { versao: '0', pagoEm: '2026-12-04', pin: PIN });
      const antes = await leitura.abrir(n.paulo, null, id);
      await m.aplicar(['620_agenda_obrigacoes.sql']);
      expect(await leitura.abrir(n.paulo, null, id)).toEqual(antes);
    });

    it('a linha da loja só entra no lugar dela, e uma vez; a da empresa, sem loja', async () => {
      const n = await m.empresaDaAgenda();
      const por = (unidade: string | null, lugar: string) => q(`insert into obrigacao (tenant_id, unidade_id, tipo, competencia, lugar) values ($1, $2, 'salario', '2026-12', $3)`, [n.t, unidade, lugar]);
      for (const [unidade, lugar] of [[n.centro, n.praia], [n.centro, 'empresa'], [null, n.centro], [null, 'filial']] as const) await expect(por(unidade, lugar)).rejects.toMatchObject({ constraint: 'ck_obrigacao_lugar' });
      for (const [unidade, lugar] of [[n.centro, n.centro], [null, 'empresa'], [null, CNPJ.slice(0, 8)]] as const) await por(unidade, lugar);
      await expect(por(n.centro, n.centro)).rejects.toMatchObject({ constraint: 'uq_obrigacao' });
    });
  });

  describe('desligada, como nasce', () => {
    afterEach(() => {
      process.env.AGENDA_OBRIGACOES = '1';
    });
    it('toda porta responde que não está disponível, antes de ler o corpo, e nenhum PIN se gasta', async () => {
      const nova = await m.empresaDaAgenda({ comecouEm: null, umaLojaSo: true });
      const [u, das, corpo] = [nova.paulo, 'das.2026-12.empresa', { campoDeFora: 1, pin: PIN_ERRADO }];
      const portas: (() => Promise<unknown>)[] = [
        () => leitura.abrir(u, null, das), () => obrigacoes.paginaDoPin(u), () => obrigacoes.informarFolha(u, null, das, corpo), () => obrigacoes.darBaixa(u, null, das, corpo),
        () => obrigacoes.desfazerBaixa(u, null, das, corpo), () => obrigacoes.juntarRecibo(u, null, das, corpo), () => obrigacoes.desfazerRecibo(u, null, das, corpo), () => obrigacoes.perguntar(u, null, das, corpo),
        () => guias.registrar(u, null, corpo), () => guias.lancar(u, null, nova.t, corpo), () => guias.descartar(u, null, nova.t, corpo),
        () => contador.ajustes(u), () => contador.mudarAjustes(u, corpo), () => contador.mudarContador(u, corpo), () => contador.responder(u, corpo), () => contador.mes(u, '2026-12'),
        () => contador.mandei(u, '2026-12'), () => contador.conferir(u, '2026-12', corpo), () => caixa.caixa(u), () => caixa.decimoTerceiro(u, null), () => conta.ler(u, null, das),
        () => perguntas.pelaTela(u, null, das, corpo), () => pedidos.avisar(u, null, das),
      ];
      delete process.env.AGENDA_OBRIGACOES;
      for (const porta of portas) await expect((async () => porta())()).rejects.toMatchObject(codigo('AGENDA_DESLIGADA'));
      expect(await q(`select 1 from obrigacao_ajuste where tenant_id = $1 union all select 1 from conta_pagar_pin where tenant_id = $1`, [nova.t])).toEqual([]);
    });
    it('a lista diz que não está disponível, e nada é lido nem gravado', async () => {
      const nova = await m.empresaDaAgenda({ comecouEm: null, umaLojaSo: true });
      delete process.env.AGENDA_OBRIGACOES;
      expect(await lista(nova.paulo, null, { campoDeFora: 1 })).toEqual({ ligada: false });
      await expect(leitura.abrir(nova.paulo, null, 'das.2026-12.empresa')).rejects.toMatchObject(codigo('AGENDA_DESLIGADA'));
      expect(await q(`select 1 from obrigacao_ajuste where tenant_id = $1`, [nova.t])).toEqual([]);
    });
  });
});
