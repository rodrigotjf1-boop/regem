import { boletoDeTeste, codigo, contaDeConsumo, PIN, PIN_DO_GERENTE, PIN_ERRADO, URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { CNPJ, HOJE, montarAgenda, pixDeCobranca, type EmpresaDaAgendaDeTeste } from './agenda-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AGENDA COM O BANCO DE VERDADE (fase O1): o que cada pessoa vê, o que cada gravação muda, e o que acontece quando duas chegam juntas.
// "Hoje", para a agenda, é 23/12/2026; as contas a pagar usam o dia de verdade, e nenhuma prova depende dele.

(URL_PG ? describe : describe.skip)('a agenda de impostos e obrigações (Postgres)', () => {
  const m = montarAgenda('agenda');
  const { q, agenda } = m;
  const { leitura, base, obrigacoes, guias, contador } = agenda;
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
    });

    it('a gaveta diz a regra, a data desta vez, as fontes e o que fazer', async () => {
      const g: any = await leitura.abrir(e.paulo, null, 'das.2026-11.empresa');
      expect(g).toMatchObject({
        nome: 'DAS de novembro', situacao: 'atrasada', vence: '2026-12-21', versao: '0', semValor: 'falta', acoes: ['enviar_guia', 'dar_baixa', 'perguntar'], oQueAconteceu: [],
        faixa: { tom: 'critico', titulo: 'Venceu segunda, 21/12 e não foi paga' }, guia: { texto: 'O contador costuma mandar até 15/12/2026. Ainda não chegou.', guias: [] },
      });
      expect(g.data.destaVez).toBe('O dia 20 cai no domingo: passa para segunda, 21/12.');
      expect(g.pergunta).toMatchObject({ para: 'Contábil de Teste', contato: 'nao_confirmado', texto: expect.stringContaining('Sobre: DAS de novembro, que venceu segunda, 21/12. Foi paga? Se não, pode mandar a guia atualizada?') });
      const doGerente: any = await leitura.abrir(e.gerson, e.centro, `salario.2026-12.${e.centro}`);
      expect(doGerente).toMatchObject({ acoes: [], pergunta: null, folha: null, quemCurto: 'O presidente paga', quanto: { semValor: 'oculto', valorCentavos: null } });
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

    it('a foto do comprovante e a do recibo só entram se vieram pelo Regem, desta empresa', async () => {
      const daOutra = `https://fotos.exemplo/m/${e.t}/00000000-0000-4000-8000-000000000001.jpg`;
      await expect(obrigacoes.darBaixa(n.paulo, null, atrasado, { versao: '0', pagoEm: '2026-12-07', pin: PIN, comprovanteRef: daOutra })).rejects.toMatchObject(codigo('FOTO_INVALIDA'));
      await expect(obrigacoes.juntarRecibo(n.paulo, null, 'esocial.2026-11.empresa', { versao: '0', entregueEm: '2026-12-15', reciboRef: 'javascript:1' })).rejects.toMatchObject(codigo('FOTO_INVALIDA'));
      const daqui = daOutra.replace(e.t, n.t);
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
      // O dia que o contador confirmou é o da guia.
      expect(await m.titulos(n.t)).toMatchObject([{ vencimento: '2026-12-28' }]);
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
        expect(titulo).toMatchObject({ status: 'aberto', valor: '14862.35', vencimento: '2027-01-20', categoria: 'imposto da empresa', unidade_id: null });
        expect(feito).toMatchObject({ conta: { id: titulo.id, jaEstava: false }, obrigacao: { guia: { guias: [{ situacao: 'lancada', contaId: titulo.id }] } } });
        expect(await m.contaDoTitulo(titulo.id)).toBeUndefined();
      } finally {
        process.env.CONTAS_CONFERIDAS = '1';
      }
    });

    it('com duas empresas na conta, a guia da empresa vai sem loja, e o nome diz de qual é; a taxa da prefeitura é da loja', async () => {
      const d = await m.empresaDaAgenda();
      await q(`update fiscal_config set cnpj = '11222333000181' where tenant_id = $1 and unidade_id = $2`, [d.t, d.praia]);
      const r: any = await leitura.listar(d.paulo, null, { periodo: '2026-12' });
      const daPraia = r.itens.find((i: any) => i.nome === 'DAS de novembro' && i.escopo === 'Empresa de Praia');
      const { guia }: any = await guias.registrar(d.paulo, null, doDas({ obrigacaoId: daPraia.id, documento: '11222333000181' }));
      expect(await guias.lancar(d.paulo, null, guia.id, { versao: guia.versao, pin: PIN })).toMatchObject({ ok: true, obrigacao: { id: daPraia.id } });
      expect(await m.titulos(d.t)).toMatchObject([{ descricao: 'DAS de novembro de 2026 (Empresa de Praia)', unidade_id: null }]);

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
      expect(JSON.stringify(m.auditados.filter((a) => a.tenantId === n.t))).not.toMatch(/9111|escritorio/i);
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

  describe('desligada, como nasce', () => {
    afterEach(() => {
      process.env.AGENDA_OBRIGACOES = '1';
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
