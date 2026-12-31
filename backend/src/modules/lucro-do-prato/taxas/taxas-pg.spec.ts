import { randomUUID } from 'node:crypto';
import { inserir } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import { lerPelosNumeros } from '../../compras-prontas/envio/envio.banco';
import { VencimentoRegrasService } from '../../vencimento-regras/vencimento-regras.service';
import { MAQUININHA_DO_DESENHO, parte, VALES_DO_DESENHO } from '../desenho-das-taxas.teste-spec';
import { PIN, PIN_ERRADO, recusado, URL_PG } from '../lucro.semente.teste-spec';
import { abrirAsTaxas, AGORA, HOJE, type AsTaxas } from './taxas.bancada.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "VALE E MAQUININHA" num Postgres de verdade (LP3): os números do desenho saem do que a conciliação guarda, e a pergunta à operadora só sai com a
// norma lida no dia, "enviar" e o número digitados pelo presidente, uma vez só.

const pg = URL_PG ? describe : describe.skip;
const DEZEMBRO = '2026-12';
const semDatas = (v: unknown) => JSON.stringify(v).replace(/\d{4}-\d{2}(-\d{2})?/g, '');

pg('vale e maquininha', () => {
  let b: AsTaxas;
  let d: Awaited<ReturnType<AsTaxas['semear']>>;
  beforeAll(async () => {
    b = await abrirAsTaxas('lucro_taxas');
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(async () => {
    Object.assign(process.env, { CONCILIACAO: '1', COMPRAS_PRONTAS: '1', LUCRO_DO_PRATO: '1' });
    jest.setSystemTime(AGORA);
    b.rede.saidas = [];
    b.rede.noEmail = async () => b.rede.aceito();
    await b.lerANorma(HOJE);
    d = await b.semear();
  });

  const doDesenho = (nome: string) => VALES_DO_DESENHO.find((v) => v.nome === nome)!;
  const oVale = (t: any, nome: string) => t.vales.find((v: any) => v.operadora === nome);
  const doVale = (operadora = 'Vale Sol') => ({ loja: d.centro, mes: DEZEMBRO, operadora });
  /** O corpo do "Mandar", como a tela o monta do diálogo que a pessoa viu. */
  const corpo = (previa: any, mais: Record<string, unknown> = {}) => {
    const [m] = previa.mensagens;
    const { texto = m.texto, ...resto } = mais;
    return { enviar: previa.frase, itens: [{ id: m.rascunhoId, versao: m.versao, canal: m.canal, para: m.para, texto }], tentativa: randomUUID(), pin: PIN, ...resto };
  };

  describe('a tela', () => {
    it('traz os números do desenho: o que cada operadora cobrou, em quantos dias pagou e o que passou do limite', async () => {
      const t = await b.comoFaz(d.paulo).ler();
      expect(t).toMatchObject({ vista: 'presidente', hoje: HOJE, mes: DEZEMBRO, falta: null, semVales: null, ultimoMes: null });
      expect(t.norma).toMatchObject({ situacao: 'hoje', limite: { tetoCentesimos: 360, prazoDias: 15 }, lidaEm: HOJE });
      expect(t.vales.map((v: any) => v.operadora)).toEqual(['Vale Sol', 'Vale Verde', 'Vale Lua']);
      for (const v of VALES_DO_DESENHO)
        expect(oVale(t, v.nome)).toMatchObject({
          loja: 'Loja Centro', vendas: v.vendas, vendeuCentavos: v.vendeu, taxaCentesimos: v.taxa, cobrouCentavos: parte(v.vendeu, v.taxa), podiaCentavos: parte(v.vendeu, 360),
          aMaisCentavos: v.aMais, situacao: v.situacao, naoPede: v.situacao === 'certo' ? 'certo' : null, demora: { dias: v.dias, pagoEm: v.previsto }, passouDoPrazo: v.dias > 15,
          pergunta: { id: null, situacao: 'aberta', frase: null },
        });
      expect(oVale(t, 'Vale Sol').outras).toEqual([{ rotulo: 'Anuidade', centavos: 2_990 }]);
      expect(t.faixa).toMatchObject({ tom: 'crit', titulo: expect.stringMatching(/^A Vale Sol cobrou R\$\s156,20 a mais em dezembro, Loja Centro$/) });
      expect(t.pede.map((p: any) => [p.tipo, p.titulo])).toEqual([
        ['pergunta', 'Reclamar com a Vale Sol, Loja Centro'], ['pergunta', 'Reclamar com a Vale Verde, Loja Centro'], ['antecipacao', 'Ver a antecipação da Loja Norte'],
      ]);
    });

    it('a antecipação diz quanto custou e até quando desliga, e a maquininha fica ao lado da média, com a fonte', async () => {
      const t = await b.comoFaz(d.paulo).ler();
      const m = MAQUININHA_DO_DESENHO;
      expect(t.antecipacoes).toHaveLength(1);
      expect(t.antecipacoes[0]).toMatchObject({ loja: 'Loja Norte', valorCentavos: m.antecipado, custoCentavos: parte(m.antecipado, 210), taxaCentesimos: 210, desligaAte: '2027-01-11' });
      expect(t.antecipacoes[0].texto).toContain('desligar a antecipação automática');
      const naTela = t.maquininha.map(({ loja, forma, taxaCentesimos, deOnde, mediaCentesimos, situacao }: any) => [loja, forma, taxaCentesimos, deOnde, mediaCentesimos, situacao]);
      expect(naTela).toEqual([['Loja Centro', 'debito', 100, 'combinada', 103, 'na_media'], ['Loja Norte', 'credito', 290, 'cobrada', 192, 'acima']]);
      expect(t.maquininha[1].diferencaCentavos).toBe(parte(m.antecipado, 98));
      expect(t.mercado).toMatchObject({ media: { nome: expect.stringContaining('Banco Central'), periodo: expect.any(String) }, antecipacao: { menor: 53, meio: 131, maior: 269, periodo: expect.any(String) } });
      expect(t.proposta).toContain('sem aluguel do aparelho');
    });

    it('com a conciliação desligada, diz o que falta ligar, e nenhum número aparece', async () => {
      delete process.env.CONCILIACAO;
      const t = await b.comoFaz(d.paulo).ler();
      expect(t).toMatchObject({ falta: 'conciliacao', norma: null, vales: [], antecipacoes: [], maquininha: [], mercado: null, faixa: null, pede: [], proposta: null });
      expect(semDatas(t)).not.toMatch(/\d/);
    });

    it('sem a chave ninguém lê; o gerente abre a mesma aba sem nenhum número, e os outros perfis nem isso', async () => {
      expect(await b.comoFaz(d.gil).ler()).toEqual({ vista: 'gerente', hoje: HOJE });
      expect(await recusado(b.comoFaz({ ...d.gil, categoria: 'supervisao' } as any).ler())).toMatchObject({ status: 403 });
      for (const [quem, metodo] of [['prova', () => b.comoFaz(d.gil).prova(doVale())], ['previa', () => b.comoFaz(d.gil).previa(doVale())]] as const)
        expect([quem, (await recusado(metodo())).code]).toEqual([quem, 'SO_PRESIDENTE']);
      delete process.env.LUCRO_DO_PRATO;
      expect(await recusado(b.comoFaz(d.paulo).ler())).toMatchObject({ status: 409, code: 'LUCRO_DESLIGADO' });
    });

    it('sem a norma lida nada se compara; com a leitura de outro dia, compara e diz de quando ela é', async () => {
      await b.lerANorma(null);
      const semLeitura = await b.comoFaz(d.paulo).ler();
      expect(semLeitura.norma).toMatchObject({ situacao: 'sem_leitura', limite: null, lidaEm: null });
      for (const v of semLeitura.vales) expect(v).toMatchObject({ situacao: 'sem_norma', aMaisCentavos: null, podiaCentavos: null, passouDoPrazo: null });
      expect(semLeitura.vales).toHaveLength(3);
      expect(semLeitura.pede.map((p: any) => p.tipo)).toEqual(['antecipacao']);

      await b.lerANorma('2027-01-04');
      const deOntem = await b.comoFaz(d.paulo).ler();
      expect(deOntem.norma).toMatchObject({ situacao: 'outro_dia', lidaEm: '2027-01-04' });
      expect(oVale(deOntem, 'Vale Sol').aMaisCentavos).toBe(doDesenho('Vale Sol').aMais);

      await b.lerANorma(HOJE, false);
      const desligada = await b.comoFaz(d.paulo).ler();
      expect(desligada).toMatchObject({ norma: { situacao: 'desligada', limite: null }, faixa: { titulo: 'A comparação com o limite está desligada' } });
    });

    it('os ajustes valem: sem conferir os vales, sem avisar da antecipação, e o mínimo para reclamar', async () => {
      await b.ajustes.salvar(d.paulo, { reclamarDesde: 5_000, avisarAntecipacao: false });
      const t = await b.comoFaz(d.paulo).ler();
      expect(t.antecipacoes).toEqual([]);
      expect(t.pede.map((p: any) => p.titulo)).toEqual(['Reclamar com a Vale Sol, Loja Centro', 'Reclamar com a Vale Verde, Loja Centro']);
      // Uma cobrança pequena, dentro do mês: some do que pede, e continua na lista com o valor.
      await b.lote(d.casa, d.norte, { quemCobra: 'Vale Mar', de: '2026-12-01', ate: '2026-12-10', previsto: '2026-12-20', vendas: 4, bruto: 20_000, taxa: 400 });
      const comMais = await b.comoFaz(d.paulo).ler();
      expect(oVale(comMais, 'Vale Mar')).toMatchObject({ aMaisCentavos: 80, situacao: 'taxa', naoPede: 'pouco' });
      expect(comMais.pede.map((p: any) => p.titulo).join()).not.toContain('Vale Mar');

      await b.ajustes.salvar(d.paulo, { conferirVales: false });
      expect(await b.comoFaz(d.paulo).ler()).toMatchObject({ vales: [], semVales: 'desligado', faixa: null });
    });

    it('o mês sem relatório oferece o último que tem; o futuro e a loja de outra empresa são recusados', async () => {
      const novembro = await b.comoFaz(d.paulo).ler({ mes: '2026-11' });
      expect(novembro).toMatchObject({ mes: '2026-11', vales: [], semVales: 'sem_relatorio', ultimoMes: DEZEMBRO });
      expect(await recusado(b.comoFaz(d.paulo).ler({ mes: '2027-02' }))).toMatchObject({ code: 'MES_FUTURO' });
      expect(await recusado(b.comoFaz(d.paulo).ler({ mes: 'dezembro' }))).toMatchObject({ status: 400 });
      expect(await recusado(b.comoFaz(d.paulo).ler({ lojas: d.centro }))).toMatchObject({ status: 400 });
      const outra = await b.semear();
      expect(await recusado(b.comoFaz(d.paulo).ler({ loja: outra.centro }))).toMatchObject({ code: 'LOJA_NAO_ENCONTRADA' });
      expect((await b.comoFaz(d.paulo).ler({ loja: d.norte })).vales).toEqual([]);
      expect((await b.comoFaz(d.paulo, d.centro).ler()).antecipacoes).toEqual([]);
      // Uma loja só na tela: o nome dela não se repete em cada linha.
      expect((await b.comoFaz(d.paulo, d.centro).ler()).faixa.titulo).toMatch(/em dezembro$/);
    });

    it('o dia em que caiu é o do crédito ligado ao lote no extrato, e as vendas uma a uma contam da mais antiga', async () => {
      const conta = await inserir(b.q, 'banco_conta', { tenant_id: d.t, unidade_id: d.centro, banco: '341', final: '4821', criado_em: AGORA.toISOString() });
      const importacao = await inserir(b.q, 'banco_importacao', { tenant_id: d.t, unidade_id: d.centro, conta_id: conta, arquivo_hash: randomUUID(), periodo_de: '2026-12-01', periodo_ate: HOJE, criado_em: AGORA.toISOString() });
      const [{ id: credito }] = await b.q(
        `insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, valor_centavos, descricao, descricao_hash, fonte, situacao)
         values ($1, $2, $3, $4, 'k1', '2027-01-05', 798068, 'TED RECEBIDA', 'h', 'banco', 'so_no_banco') returning id::text as id`,
        [d.t, d.centro, conta, importacao],
      );
      await b.q('insert into conciliacao_casamento (tenant_id, unidade_id, chave, lancamento_id, valor_centavos) values ($1, $2, $3, $4, 798068)', [d.t, d.centro, `inf:${d.vales['Vale Sol']}`, credito]);
      const t = await b.comoFaz(d.paulo).ler();
      expect(oVale(t, 'Vale Sol')).toMatchObject({ demora: { dias: 18, vendaEm: '2026-12-18', pagoEm: '2027-01-05', marcado: false }, passouDoPrazo: true });

      await b.lote(d.casa, d.norte, {
        quemCobra: 'Vale Sol', de: '2026-12-05', ate: '2026-12-06', previsto: '2026-12-10', vendas: 2, bruto: 10_000, taxa: 360,
        itens: [{ dia: '2026-12-05', pedido: 'P-1', bruto: 6_000, valor: 5_784 }, { dia: '2026-12-06', pedido: 'P-2', bruto: 4_000, valor: 3_856 }],
      });
      const naNorte = (await b.comoFaz(d.paulo).ler({ loja: d.norte })).vales[0];
      expect(naNorte).toMatchObject({ cobrouCentavos: 360, situacao: 'certo', demora: { dias: 5, vendaEm: '2026-12-05' } });
      expect(await b.comoFaz(d.paulo).prova({ loja: d.norte, mes: DEZEMBRO, operadora: 'vale sol' })).toEqual({
        loja: 'Loja Norte', operadora: 'Vale Sol', mes: DEZEMBRO, porLote: false, temMais: false,
        linhas: [
          { dia: '2026-12-05', ate: null, pedido: 'P-1', valorCentavos: 6_000, taxaCentavos: 216, caiuEm: '2026-12-10' },
          { dia: '2026-12-06', ate: null, pedido: 'P-2', valorCentavos: 4_000, taxaCentavos: 144, caiuEm: '2026-12-10' },
        ],
      });
      // O relatório que só traz os lotes: a prova é o lote, dito assim.
      expect(await b.comoFaz(d.paulo).prova(doVale())).toMatchObject({ porLote: true, linhas: [{ dia: '2026-12-01', ate: '2026-12-18', valorCentavos: 842_000, taxaCentavos: 42_942, caiuEm: '2027-01-05' }] });
      expect(await recusado(b.comoFaz(d.paulo).prova(doVale('Vale Que Não Há')))).toMatchObject({ code: 'VALE_NAO_ENCONTRADO' });
    });

    it('nenhuma leitura daqui escreve em taxa nenhuma', async () => {
      const ler = () => b.q('select id, taxa_centesimos, substituida_em from taxa_combinada where tenant_id = $1 order by id', [d.t]);
      const antes = await ler();
      expect(antes).toHaveLength(1);
      await b.comoFaz(d.paulo).ler();
      expect(await ler()).toEqual(antes);
    });
  });

  describe('a pergunta à operadora', () => {
    it('sem a leitura da norma no dia, não fica pronta: anota a espera, o Console conta a empresa, e nenhum número nasce', async () => {
      await b.lerANorma('2027-01-04');
      await b.cadastrar(d.casa, 'Vale Sol');
      const p = await b.comoFaz(d.paulo).previa(doVale());
      expect(p).toMatchObject({ tipo: 'espera', norma: 'Decreto 12.712/2025', lidaEm: '2027-01-04', frase: expect.stringContaining('04/01/2027') });
      expect(JSON.stringify(p)).not.toMatch(/R\$|enviar/);
      expect((await b.comoFaz(d.paulo).ler()).pede[0]).toMatchObject({ tipo: 'pergunta', texto: expect.stringContaining('A DMS precisa ler a norma hoje') });
      const [{ rascunho_id, espera_leitura_em }] = await b.q('select rascunho_id, espera_leitura_em from lucro_reclamacao where tenant_id = $1', [d.t]);
      expect([rascunho_id, new Date(espera_leitura_em).toISOString()]).toEqual([null, AGORA.toISOString()]);
      const noConsole = ((await new VencimentoRegrasService(b.db).painel()) as any).itens.find((r: any) => r.tipo === 'vale_limite');
      expect(noConsole).toMatchObject({ doDia: true });
      expect(noConsole.esperam).toBeGreaterThan(0);

      await b.lerANorma(HOJE);
      expect(await b.comoFaz(d.paulo).previa(doVale())).toMatchObject({ tipo: 'mandar', frase: 'enviar 1' });
    });

    it('a mensagem traz os números e pergunta: o limite com a norma, o CNPJ da loja, e nunca acusa', async () => {
      await inserir(b.q, 'fiscal_config', { tenant_id: d.t, unidade_id: d.centro, cnpj: '11222333000181' });
      await b.cadastrar(d.casa, 'Vale Sol');
      const p = await b.comoFaz(d.paulo).previa(doVale());
      const [m] = p.mensagens;
      expect(p).toMatchObject({ tipo: 'mandar', frase: 'enviar 1', pin: true, valorCentavos: null, teto: null });
      expect(m).toMatchObject({ canal: 'email', para: 'valesol@operadora.test', versao: 1 });
      const texto = m.texto.replace(/\u00a0/g, ' ');
      for (const trecho of ['CNPJ 11.222.333/0001-81', 'R$ 8.420,00', '96 vendas', '5,1%', 'R$ 29,90', 'Decreto 12.712/2025', '3,6%', 'R$ 156,20', 'Podem nos explicar']) expect(texto).toContain(trecho);
      expect(texto).not.toMatch(/ilegal|infra|descumpr|viola|não permite|indevid/i);
      // A que só atrasou pergunta do prazo, e não fala de dinheiro a mais.
      await b.cadastrar(d.casa, 'Vale Verde');
      const verde = (await b.comoFaz(d.paulo).previa(doVale('Vale Verde'))).mensagens[0].texto;
      expect(verde).toMatch(/22 dias[^]*15 dias corridos/);
      expect(verde).not.toContain('diferença');
      expect(await recusado(b.comoFaz(d.paulo).previa(doVale('Vale Lua')))).toMatchObject({ status: 409, code: 'NADA_A_PERGUNTAR' });
    });

    it('sem a operadora no cadastro, ou com o envio desligado, o texto é para copiar', async () => {
      const semCadastro = await b.comoFaz(d.paulo).previa(doVale());
      expect(semCadastro).toMatchObject({ tipo: 'copiar', porque: 'SEM_CADASTRO', frase: expect.stringContaining('Cadastros › Fornecedores'), texto: expect.stringMatching(/R\$\s156,20/) });
      await b.cadastrar(d.casa, 'Vale Sol');
      delete process.env.COMPRAS_PRONTAS;
      expect(await b.comoFaz(d.paulo).previa(doVale())).toMatchObject({ tipo: 'copiar', porque: 'COMPRAS_DESLIGADAS', texto: semCadastro.texto });
      expect(await b.q('select 1 from compra_rascunho where tenant_id = $1', [d.t])).toEqual([]);
    });

    it('sai uma vez, com "enviar", o número e o PIN; o mesmo toque devolve o que foi, e a segunda pergunta é recusada', async () => {
      await b.cadastrar(d.casa, 'Vale Sol');
      const eu = b.comoFaz(d.paulo);
      const p = await eu.previa(doVale());
      expect(await recusado(eu.enviar(p.id, corpo(p, { enviar: 'enviar 9' })))).toMatchObject({ code: 'FRASE_ERRADA' });
      expect(await recusado(eu.enviar(p.id, corpo(p, { enviar: 'ok' })))).toMatchObject({ code: 'FRASE_ERRADA' });
      expect(await recusado(eu.enviar(p.id, corpo(p, { pin: undefined })))).toMatchObject({ code: 'FALTA_PIN' });
      expect(await recusado(eu.enviar(p.id, corpo(p, { pin: PIN_ERRADO })))).toMatchObject({ status: 403 });
      expect(b.rede.saidas).toEqual([]);

      const toque = corpo(p);
      const foi = await eu.enviar(p.id, toque);
      // Cinco dias úteis depois de 05/01: 12/01.
      expect(foi).toMatchObject({ repetido: false, envios: [{ situacao: 'mandado' }], pergunta: { situacao: 'mandada', responderAte: '2027-01-12', porFora: false } });
      expect(b.rede.saidas).toHaveLength(1);
      expect(b.rede.saidas[0]).toMatchObject({ por: 'email', para: 'valesol@operadora.test', texto: expect.stringContaining(p.mensagens[0].texto) });
      expect(await eu.enviar(p.id, toque)).toMatchObject({ repetido: true, pergunta: { situacao: 'mandada' } });
      expect(await recusado(eu.enviar(p.id, { ...toque, itens: [{ ...toque.itens[0], texto: `${toque.itens[0].texto} Até logo.` }] }))).toMatchObject({ code: 'TENTATIVA_DIFERENTE' });
      expect(await recusado(eu.enviar(p.id, corpo(p)))).toMatchObject({ code: 'JA_MANDADO' });
      expect(await recusado(eu.previa(doVale()))).toMatchObject({ code: 'JA_MANDADO', details: { pergunta: { situacao: 'mandada' } } });
      expect(b.rede.saidas).toHaveLength(1);

      const t = await eu.ler();
      expect(oVale(t, 'Vale Sol').pergunta).toMatchObject({ situacao: 'mandada', frase: 'Mandada por Paulo. Espere a resposta até 12/01/2027.' });
      expect(t.pede.map((x: any) => x.titulo)).not.toContain('Reclamar com a Vale Sol, Loja Centro');
      const trilha = await b.trilha(d.t, 'perguntou_a_operadora_do_vale');
      expect(trilha.map((x) => x.detalhe)).toEqual([{ operadora: 'Vale Sol', mes: DEZEMBRO, numero: 1, por: 'email', situacao: 'mandado' }]);

      // A resposta que não veio até o dia pede uma decisão; e a pessoa diz no que deu.
      const depois = await b.taxas.ler(d.paulo, null, { mes: DEZEMBRO }, new Date('2027-01-13T12:00:00-03:00'));
      expect((depois as any).pede.map((x: any) => [x.tipo, x.titulo])).toContainEqual(['resposta', 'Ver a resposta da Vale Sol, Loja Centro']);
      expect(await eu.desfecho(p.id, { desfecho: 'nao_resolveu' })).toMatchObject({ situacao: 'nao_resolveu', frase: expect.stringContaining('Ministério do Trabalho') });
      expect(await eu.desfecho(p.id, { desfecho: 'nao_resolveu' })).toMatchObject({ situacao: 'nao_resolveu' });
      expect(await eu.desfecho(p.id, { desfecho: null })).toMatchObject({ situacao: 'mandada' });
      expect(await b.trilha(d.t, 'disse_no_que_deu_a_operadora')).toHaveLength(2);
    });

    it('dois toques ao mesmo tempo: só uma mensagem sai', async () => {
      await b.cadastrar(d.casa, 'Vale Sol');
      const p = await b.comoFaz(d.paulo).previa(doVale());
      const vez = (c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pedido-pronto:${d.centro}`]);
      const deram = await b.comTudoNaFila(vez, 2, () => [b.comoFaz(d.paulo).enviar(p.id, corpo(p)), b.comoFaz(d.paulo).enviar(p.id, corpo(p))]);
      expect(deram.map((x: any) => (x.status === 'fulfilled' ? 'saiu' : x.reason?.response?.code)).sort()).toEqual(['JA_MANDADO', 'saiu']);
      expect(b.rede.saidas).toHaveLength(1);
    });

    it('o que mudou enquanto a pessoa lia volta para ela conferir: os números, o texto, o contato e a leitura da norma', async () => {
      const operadora = await b.cadastrar(d.casa, 'Vale Sol');
      const eu = b.comoFaz(d.paulo);
      const p = await eu.previa(doVale());
      const texto: string = p.mensagens[0].texto;
      expect(await recusado(eu.enviar(p.id, corpo(p, { texto: texto.replace(/R\$\s156,20/, 'um valor') })))).toMatchObject({ code: 'TEXTO_MUDOU', message: expect.stringContaining('156,20') });
      expect(await recusado(eu.enviar(p.id, corpo(p, { texto: `${texto}\n\nIsto é ilegal.` })))).toMatchObject({ code: 'TEXTO_MUDOU', message: expect.stringContaining('"ilegal"') });

      await b.lerANorma('2027-01-04');
      expect(await recusado(eu.enviar(p.id, corpo(p)))).toMatchObject({ status: 409, code: 'NORMA_SEM_LEITURA' });
      await b.lerANorma(HOJE, false);
      expect(await recusado(eu.enviar(p.id, corpo(p)))).toMatchObject({ status: 409, code: 'NORMA_DESLIGADA' });
      await b.lerANorma(HOJE);

      await b.q('update fornecedor set email = $2 where id = $1', [operadora, 'outro@operadora.test']);
      expect(await recusado(eu.enviar(p.id, corpo(p)))).toMatchObject({ status: 409, code: 'CONTATO_MUDOU' });

      await b.q('update conciliacao_informado set taxa_centesimos = 520, valor_centavos = valor_centavos - 842 where id = $1', [d.vales['Vale Sol']]);
      expect(await recusado(eu.enviar(p.id, corpo(p)))).toMatchObject({ status: 409, code: 'NUMEROS_MUDARAM' });
      const nova = await eu.previa(doVale());
      expect([nova.mensagens[0].versao, nova.frase]).toEqual([2, 'enviar 1']);
      expect(await recusado(eu.enviar(p.id, corpo(p)))).toMatchObject({ code: 'NUMEROS_MUDARAM' });
      expect(b.rede.saidas).toEqual([]);
      await eu.enviar(nova.id, corpo(nova, { texto: nova.mensagens[0].texto.replace('Olá', 'Bom dia') }));
      expect(b.rede.saidas[0]).toMatchObject({ para: 'outro@operadora.test', texto: expect.stringContaining('Bom dia') });
    });

    it('a que ficou em dúvida não sai de novo sozinha: a pessoa diz se chegou, e a que não chegou volta a poder sair', async () => {
      await b.cadastrar(d.casa, 'Vale Sol');
      const eu = b.comoFaz(d.paulo);
      const p = await eu.previa(doVale());
      b.rede.noEmail = async () => {
        throw new Error('a rede caiu no meio');
      };
      const foi = await eu.enviar(p.id, corpo(p));
      expect(foi).toMatchObject({ envios: [{ situacao: 'nao_sei' }], pergunta: { situacao: 'nao_sei' } });
      expect(await recusado(eu.previa(doVale()))).toMatchObject({ code: 'JA_MANDADO' });
      const { id: envioId } = foi.envios[0];
      expect(await recusado(eu.resolver(p.id, { envioId: randomUUID(), recebeu: false }))).toMatchObject({ code: 'ENVIO_NAO_ENCONTRADO' });
      expect(await eu.resolver(p.id, { envioId, recebeu: false })).toMatchObject({ situacao: 'nao_saiu', responderAte: null });
      expect(await recusado(eu.resolver(p.id, { envioId, recebeu: true }))).toMatchObject({ code: 'ENVIO_RESOLVIDO' });
      expect(await recusado(eu.desfecho(p.id, { desfecho: 'resolveu' }))).toMatchObject({ code: 'NAO_MANDADA' });

      // O último envio é o que manda: com o relógio parado, os dois sairiam no mesmo instante, e o desempate seria por sorteio.
      jest.setSystemTime(AGORA.getTime() + 60_000);
      b.rede.noEmail = async () => b.rede.aceito();
      const outra = await eu.previa(doVale());
      expect(await eu.enviar(outra.id, corpo(outra))).toMatchObject({ pergunta: { situacao: 'mandada' } });
    });

    it('"já mandei por fora" conta o prazo da resposta, uma vez só, e exige a mensagem vista', async () => {
      await b.lerANorma('2027-01-04');
      const eu = b.comoFaz(d.paulo);
      const espera = await eu.previa(doVale());
      expect(await recusado(eu.porFora(espera.id))).toMatchObject({ code: 'SEM_A_MENSAGEM' });
      await b.lerANorma(HOJE);
      const p = await eu.previa(doVale());
      expect(await recusado(eu.porFora(p.id, { texto: 'oi' }))).toMatchObject({ status: 400 });
      expect(await eu.porFora(p.id)).toMatchObject({ situacao: 'mandada', porFora: true, responderAte: '2027-01-12' });
      expect(await eu.porFora(p.id)).toMatchObject({ situacao: 'mandada', porFora: true });
      expect((await b.trilha(d.t, 'perguntou_a_operadora_do_vale')).map((x) => x.detalhe.por)).toEqual(['fora']);
      expect(await eu.desfecho(p.id, { desfecho: 'resolveu' })).toMatchObject({ situacao: 'resolveu', frase: 'Resolveu, segundo Paulo.' });
    });

    it('de outra empresa, de quem não é presidente e com campo a mais: nada anda', async () => {
      await b.cadastrar(d.casa, 'Vale Sol');
      const p = await b.comoFaz(d.paulo).previa(doVale());
      const outra = await b.semear();
      for (const [quem, code] of [[outra.paulo, 'PERGUNTA_NAO_ENCONTRADA'], [d.gil, 'SO_PRESIDENTE']] as const) {
        const eu = b.comoFaz(quem);
        for (const f of [() => eu.enviar(p.id, corpo(p)), () => eu.porFora(p.id), () => eu.desfecho(p.id, { desfecho: null }), () => eu.resolver(p.id, { envioId: randomUUID(), recebeu: true })])
          expect((await recusado(f())).code).toBe(code);
      }
      expect(await recusado(b.comoFaz(d.paulo).previa({ ...doVale(), valor: 1 }))).toMatchObject({ status: 400 });
      expect(await recusado(b.comoFaz(d.paulo).enviar(p.id, { ...corpo(p), itens: [] }))).toMatchObject({ status: 400 });
      expect(await recusado(b.comoFaz(d.paulo).desfecho(p.id, {}))).toMatchObject({ status: 400 });
      expect(await recusado(b.comoFaz(d.paulo).desfecho('nada', { desfecho: null }))).toMatchObject({ status: 400 });
      expect(b.rede.saidas).toEqual([]);
    });

    it('o número é um só na empresa, e as compras não mostram a pergunta como pedido delas', async () => {
      await b.cadastrar(d.casa, 'Vale Sol');
      const p = await b.comoFaz(d.paulo).previa(doVale());
      expect(p.frase).toBe('enviar 1');
      expect(await lerPelosNumeros(b.db, d.t, d.casa.lojas, [1])).toEqual([]);
      await b.cadastrar(d.casa, 'Vale Verde');
      expect((await b.comoFaz(d.paulo).previa(doVale('Vale Verde'))).frase).toBe('enviar 2');
      // Abrir de novo não gasta outro número.
      expect((await b.comoFaz(d.paulo).previa(doVale())).frase).toBe('enviar 1');
    });
  });
});
