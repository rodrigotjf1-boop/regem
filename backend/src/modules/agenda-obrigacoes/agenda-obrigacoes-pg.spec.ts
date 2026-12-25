import { codigo, PIN, PIN_DO_GERENTE, PIN_ERRADO, URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { CNPJ, HOJE, montarAgenda, type EmpresaDaAgendaDeTeste } from './agenda-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AGENDA COM O BANCO DE VERDADE (fase O1): o que cada pessoa vê, o que cada gravação muda, e o que acontece quando duas chegam juntas.
// "Hoje", para a agenda, é 23/12/2026; as contas a pagar usam o dia de verdade, e nenhuma prova depende dele.

(URL_PG ? describe : describe.skip)('a agenda de impostos e obrigações (Postgres)', () => {
  const m = montarAgenda('agenda');
  const { q, agenda } = m;
  const { leitura, base, obrigacoes } = agenda;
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
