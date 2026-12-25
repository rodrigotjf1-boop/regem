import { codigo, URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { CNPJ, HOJE, montarAgenda, type EmpresaDaAgendaDeTeste } from './agenda-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AGENDA COM O BANCO DE VERDADE (fase O1): o que cada pessoa vê, o que cada gravação muda, e o que acontece quando duas chegam juntas.
// "Hoje", para a agenda, é 23/12/2026; as contas a pagar usam o dia de verdade, e nenhuma prova depende dele.

(URL_PG ? describe : describe.skip)('a agenda de impostos e obrigações (Postgres)', () => {
  const m = montarAgenda('agenda');
  const { q, agenda } = m;
  const { leitura, base } = agenda;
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
